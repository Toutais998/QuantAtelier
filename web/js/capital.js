// QuantAtelier — 4-bucket capital allocation math + interactive SVG donut.
// Pure math is DOM-free at import time; the donut component is created on demand.

import { fmtUsd } from './ui.js';

export const DEFAULT_CAPITAL = Object.freeze({ total: 10000, reservePct: 20 });

export const CAPITAL_LIMITS = Object.freeze({
  total: Object.freeze({ min: 100, max: 10000000, fallback: 10000 }),
  reservePct: Object.freeze({ min: 0, max: 80, fallback: 20 }),
});

export const CAPITAL_SLICES = Object.freeze([
  { key: 'reserve', label: '备用金', color: '#B86B14' },
  { key: 'margin', label: '保证金 / 持仓占用', color: '#1C5D99' },
  { key: 'available', label: '可动用资金', color: '#157F56' },
]);

export const CAPITAL_LEGEND_ROWS = Object.freeze([
  { key: 'total', label: '总资金', color: '#161A1D' },
  ...CAPITAL_SLICES,
]);

export const DONUT_VIEWBOX_SIZE = 180;
export const DONUT_CENTER = 90;
export const DONUT_RADIUS = 58;
export const DONUT_STROKE_WIDTH = 22;

const SVG_NS = 'http://www.w3.org/2000/svg';

function clampCapitalNumber(value, { min, max, fallback }) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** Clamp total to [100, 10_000_000] and reservePct to [0, 80] with safe fallbacks. */
export function normalizeCapital(input) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    total: clampCapitalNumber(src.total, CAPITAL_LIMITS.total),
    reservePct: clampCapitalNumber(src.reservePct, CAPITAL_LIMITS.reservePct),
  };
}

function fmtPct1(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

/**
 * Pure 4-bucket allocation:
 *   reserve = total * reservePct / 100
 *   available = max(0, total - reserve - marginLocked)
 * Chart slices are always capped so they sum to total (no negative/overflow arcs),
 * while the legend keeps the actual margin amount/percentage.
 */
export function computeCapitalAllocation({ total, reservePct, marginLocked } = {}) {
  const normalized = normalizeCapital({ total, reservePct });
  const safeTotal = normalized.total;
  const safeReservePct = normalized.reservePct;

  const rawMargin = Number(marginLocked);
  const locked = Number.isFinite(rawMargin) && rawMargin > 0 ? rawMargin : 0;

  const reserve = (safeTotal * safeReservePct) / 100;
  const reserveHeadroom = safeTotal - reserve;
  const overReserve = locked > reserveHeadroom + 1e-9;
  const shortfall = overReserve ? locked - reserveHeadroom : 0;
  const available = Math.max(0, safeTotal - reserve - locked);

  const pct = {
    total: 100,
    totalPct: 100,
    reserve: safeTotal > 0 ? (reserve / safeTotal) * 100 : 0,
    margin: safeTotal > 0 ? (locked / safeTotal) * 100 : 0,
    available: safeTotal > 0 ? (available / safeTotal) * 100 : 0,
  };

  // Chart values always sum to total even when margin locked overruns reserve.
  const chartReserve = reserve;
  const chartMargin = overReserve ? Math.max(0, reserveHeadroom) : locked;
  const chartAvailable = available;

  const chartPct = {
    reserve: safeTotal > 0 ? (chartReserve / safeTotal) * 100 : 0,
    margin: safeTotal > 0 ? (chartMargin / safeTotal) * 100 : 0,
    available: 0,
  };
  chartPct.reserve = Math.max(0, Math.min(100, chartPct.reserve));
  chartPct.margin = Math.max(0, Math.min(100, chartPct.margin));
  if (chartPct.reserve + chartPct.margin > 100) {
    chartPct.margin = Math.max(0, 100 - chartPct.reserve);
  }
  chartPct.available = Math.max(0, 100 - chartPct.reserve - chartPct.margin);

  return {
    total: safeTotal,
    reservePct: safeReservePct,
    reserve,
    marginLocked: locked,
    available,
    overReserve,
    shortfall,
    warning: overReserve
      ? `已侵占备用金红线 · 缺口 ${fmtUsd(shortfall, 0)}`
      : null,
    pct,
    chartReserve,
    chartMargin,
    chartAvailable,
    chartPct,
  };
}

/**
 * Build SVG circle/path dash + arc geometry for the three chart slices.
 * Handles zero-value slices (visible=false) and full-circle slices cleanly.
 * Returned pct/dash values are also suitable for circles using pathLength="100".
 */
export function buildDonutSlices(allocation, radius = DONUT_RADIUS) {
  const alloc =
    allocation && typeof allocation === 'object' && allocation.chartPct
      ? allocation
      : computeCapitalAllocation(allocation || {});
  const r =
    Number.isFinite(Number(radius)) && Number(radius) > 0 ? Number(radius) : DONUT_RADIUS;
  const circumference = 2 * Math.PI * r;
  const chartAmounts = {
    reserve: alloc.chartReserve,
    margin: alloc.chartMargin,
    available: alloc.chartAvailable,
  };
  const actualAmounts = {
    reserve: alloc.reserve,
    margin: alloc.marginLocked,
    available: alloc.available,
  };

  const positiveCount = CAPITAL_SLICES.filter(
    (def) => Number(alloc.chartPct?.[def.key]) > 1e-9,
  ).length;

  let cursorPct = 0;
  return CAPITAL_SLICES.map((def) => {
    const rawPct = Number(alloc.chartPct?.[def.key]);
    const chartPct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : 0;
    const safePct = cursorPct + chartPct > 100 ? Math.max(0, 100 - cursorPct) : chartPct;
    const fullCircle = safePct >= 100 - 1e-9;
    // Leave a small visible separator gap between adjacent slices (zero-width for a
    // single full-circle slice or tiny slivers) so amber/green remain distinguishable.
    const drawGapPct =
      positiveCount > 1 && !fullCircle && safePct > 0.8 ? 0.6 : 0;
    const drawPct = Math.max(0, safePct - drawGapPct);
    const length = (circumference * drawPct) / 100;
    const gap = Math.max(0, circumference - length);
    const visible = safePct > 1e-9 && length > 1e-9;
    const startAngle = (cursorPct / 100) * 360;
    const endAngle = ((cursorPct + safePct) / 100) * 360;
    const dashOffsetPct = fullCircle ? 0 : -(cursorPct + drawGapPct / 2);
    const dashOffset = fullCircle ? 0 : -(circumference * (cursorPct + drawGapPct / 2)) / 100;
    const dashArray = `${length} ${gap}`;
    const dashArrayPct = `${drawPct} ${Math.max(0, 100 - drawPct)}`;
    const chartAmountRaw = Number(chartAmounts[def.key]);
    const actualAmountRaw = Number(actualAmounts[def.key]);
    const slice = {
      key: def.key,
      label: def.label,
      color: def.color,
      chartAmount: Number.isFinite(chartAmountRaw) ? chartAmountRaw : 0,
      actualAmount: Number.isFinite(actualAmountRaw) ? actualAmountRaw : 0,
      chartPct: safePct,
      pct: safePct,
      radius: r,
      circumference,
      length,
      gap,
      dashArray,
      dashOffset,
      dashArrayPct,
      dashOffsetPct,
      startAngle,
      endAngle,
      sweepAngle: safePct * 3.6,
      visible,
      fullCircle,
      arc: {
        radius: r,
        circumference,
        length,
        gap,
        startAngle,
        endAngle,
        sweepAngle: safePct * 3.6,
        dashArray,
        dashOffset,
        dashArrayPct,
        dashOffsetPct,
        visible,
        fullCircle,
      },
    };
    cursorPct += safePct;
    return slice;
  });
}

/**
 * Interactive SVG donut + numeric 4-row legend.
 * Returns { el, update(allocation), destroy() }.
 */
export function createCapitalDonut(
  container,
  { idPrefix = 'capital', compact = false, warningId = null } = {},
) {
  if (!container || typeof document === 'undefined') {
    return { el: null, update: () => {}, destroy: () => {} };
  }

  const root = document.createElement('div');
  root.className = compact ? 'capital-donut-card is-compact' : 'capital-donut-card';
  if (idPrefix) root.dataset.capitalId = idPrefix;

  const body = document.createElement('div');
  body.className = 'capital-donut-body';
  const layout = document.createElement('div');
  layout.className = 'capital-donut-layout';

  // ---- Figure (SVG + center readout) ----
  const figure = document.createElement('div');
  figure.className = 'capital-donut-figure';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute(
    'class',
    compact ? 'capital-donut-svg is-compact' : 'capital-donut-svg',
  );
  svg.setAttribute('viewBox', `0 0 ${DONUT_VIEWBOX_SIZE} ${DONUT_VIEWBOX_SIZE}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', '资金配置');
  if (idPrefix) svg.id = `${idPrefix}-donut-svg`;

  const track = document.createElementNS(SVG_NS, 'circle');
  track.setAttribute('class', 'capital-track');
  track.setAttribute('cx', String(DONUT_CENTER));
  track.setAttribute('cy', String(DONUT_CENTER));
  track.setAttribute('r', String(DONUT_RADIUS));
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke-width', String(DONUT_STROKE_WIDTH));
  svg.appendChild(track);

  const slices = new Map();
  let pinned = null;
  let hovered = null;
  let currentAllocation = null;

  function sliceIsInteractive(key) {
    const pct = Number(currentAllocation?.chartPct?.[key]);
    return Number.isFinite(pct) && pct > 1e-9;
  }

  function applyActive() {
    const activeKey = hovered || pinned;
    root.classList.toggle('has-active', Boolean(activeKey));
    if (activeKey) root.dataset.activeSlice = activeKey;
    else delete root.dataset.activeSlice;
    if (pinned) root.dataset.pinnedSlice = pinned;
    else delete root.dataset.pinnedSlice;

    for (const [key, circle] of slices.entries()) {
      const on = activeKey === key;
      circle.classList.toggle('is-active', on);
      if (on) circle.setAttribute('data-active', 'true');
      else circle.removeAttribute('data-active');
      circle.setAttribute('aria-pressed', pinned === key ? 'true' : 'false');
      if (pinned === key) circle.setAttribute('data-pinned', 'true');
      else circle.removeAttribute('data-pinned');
    }
    for (const [key, refs] of rows.entries()) {
      const on = activeKey === key;
      refs.row.classList.toggle('is-active', on);
      if (on) refs.row.setAttribute('data-active', 'true');
      else refs.row.removeAttribute('data-active');
      if (refs.btn) {
        refs.btn.setAttribute('aria-pressed', pinned === key ? 'true' : 'false');
        if (pinned === key) refs.btn.setAttribute('data-pinned', 'true');
        else refs.btn.removeAttribute('data-pinned');
      }
    }
  }

  function setHover(key) {
    if (key && !sliceIsInteractive(key)) {
      hovered = null;
      applyActive();
      return;
    }
    hovered = key;
    applyActive();
  }

  function togglePin(key) {
    if (!sliceIsInteractive(key)) return;
    pinned = pinned === key ? null : key;
    applyActive();
  }

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (pinned || hovered)) {
      event.stopPropagation();
      pinned = null;
      hovered = null;
      applyActive();
    }
  });

  for (const def of CAPITAL_SLICES) {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('class', `capital-slice capital-slice-${def.key}`);
    circle.setAttribute('cx', String(DONUT_CENTER));
    circle.setAttribute('cy', String(DONUT_CENTER));
    circle.setAttribute('r', String(DONUT_RADIUS));
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', def.color);
    circle.setAttribute('stroke-width', String(DONUT_STROKE_WIDTH));
    circle.setAttribute('pathLength', '100');
    circle.setAttribute('transform', `rotate(-90 ${DONUT_CENTER} ${DONUT_CENTER})`);
    circle.setAttribute('tabindex', '0');
    circle.setAttribute('role', 'button');
    circle.setAttribute('aria-pressed', 'false');
    circle.setAttribute('aria-label', def.label);
    circle.dataset.slice = def.key;
    circle.addEventListener('pointerenter', () => setHover(def.key));
    circle.addEventListener('pointerleave', () => {
      if (hovered === def.key) setHover(null);
    });
    circle.addEventListener('focus', () => setHover(def.key));
    circle.addEventListener('blur', () => {
      if (hovered === def.key) setHover(null);
    });
    circle.addEventListener('click', (event) => {
      event.preventDefault();
      togglePin(def.key);
    });
    circle.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        togglePin(def.key);
      } else if (event.key === 'Escape') {
        pinned = null;
        applyActive();
      }
    });
    svg.appendChild(circle);
    slices.set(def.key, circle);
  }

  // Red encroachment arc marking the shortfall when margin locked invades reserve.
  const encroachCircle = document.createElementNS(SVG_NS, 'circle');
  encroachCircle.setAttribute('class', 'capital-slice capital-encroach');
  encroachCircle.setAttribute('cx', String(DONUT_CENTER));
  encroachCircle.setAttribute('cy', String(DONUT_CENTER));
  encroachCircle.setAttribute('r', String(DONUT_RADIUS));
  encroachCircle.setAttribute('fill', 'none');
  encroachCircle.setAttribute('stroke', '#C73E3A');
  encroachCircle.setAttribute('stroke-width', String(DONUT_STROKE_WIDTH));
  encroachCircle.setAttribute('pathLength', '100');
  encroachCircle.setAttribute('transform', `rotate(-90 ${DONUT_CENTER} ${DONUT_CENTER})`);
  encroachCircle.setAttribute('pointer-events', 'none');
  encroachCircle.setAttribute('aria-hidden', 'true');
  encroachCircle.dataset.slice = 'breach';
  encroachCircle.style.display = 'none';
  svg.appendChild(encroachCircle);

  const center = document.createElement('div');
  center.className = 'capital-donut-center';
  center.setAttribute('aria-hidden', 'true');
  const centerLabel = document.createElement('span');
  centerLabel.className = 'capital-donut-center-label';
  centerLabel.textContent = '总资金';
  const centerValue = document.createElement('strong');
  centerValue.className = 'capital-donut-center-value';
  centerValue.textContent = fmtUsd(DEFAULT_CAPITAL.total, 0);
  center.append(centerLabel, centerValue);
  figure.append(svg, center);

  // ---- 4-row numeric legend ----
  const legend = document.createElement('div');
  legend.className = 'capital-legend';
  legend.setAttribute('role', 'list');
  legend.setAttribute('aria-label', '资金分桶明细');
  const rows = new Map();

  for (const def of CAPITAL_LEGEND_ROWS) {
    const interactive = def.key !== 'total';
    const item = document.createElement('div');
    if (interactive) {
      item.className = 'capital-legend-item';
      item.setAttribute('role', 'listitem');
    }
    const row = document.createElement(interactive ? 'button' : 'div');
    row.className = `capital-legend-row capital-legend-${def.key}`;
    row.dataset.slice = def.key;
    if (interactive) {
      row.type = 'button';
      row.setAttribute('aria-pressed', 'false');
    } else {
      row.setAttribute('role', 'listitem');
    }

    const swatch = document.createElement('span');
    swatch.className = 'capital-legend-swatch';
    swatch.style.background = def.color;
    swatch.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'capital-legend-label';
    label.textContent = def.label;

    const value = document.createElement('span');
    value.className = 'capital-legend-value';
    const tag = document.createElement('span');
    tag.className = 'capital-legend-tag';
    tag.textContent = '超限';
    tag.hidden = true;
    const usd = document.createElement('span');
    usd.className = 'capital-legend-usd';
    const pct = document.createElement('span');
    pct.className = 'capital-legend-pct';
    value.append(tag, usd, pct);
    row.append(swatch, label, value);
    if (interactive) item.appendChild(row);
    legend.appendChild(interactive ? item : row);
    rows.set(def.key, { row, btn: interactive ? row : null, usd, pct, tag });

    if (interactive) {
      row.addEventListener('pointerenter', () => setHover(def.key));
      row.addEventListener('pointerleave', () => {
        if (hovered === def.key) setHover(null);
      });
      row.addEventListener('focus', () => setHover(def.key));
      row.addEventListener('blur', () => {
        if (hovered === def.key) setHover(null);
      });
      row.addEventListener('click', (event) => {
        event.preventDefault();
        togglePin(def.key);
      });
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          togglePin(def.key);
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          pinned = null;
          applyActive();
        }
      });
    }
  }

  const warning = document.createElement('div');
  warning.className = 'capital-warning';
  warning.setAttribute('role', 'status');
  warning.setAttribute('aria-live', 'polite');
  if (warningId) warning.id = warningId;
  warning.hidden = true;

  layout.append(figure, legend);
  body.append(layout, warning);
  root.appendChild(body);
  container.appendChild(root);

  function update(input) {
    const alloc =
      input && typeof input === 'object' && input.chartPct
        ? input
        : computeCapitalAllocation(input || {});
    currentAllocation = alloc;

    const donutSlices = buildDonutSlices(alloc);
    const donutByKey = new Map(donutSlices.map((slice) => [slice.key, slice]));
    const actualByKey = {
      reserve: alloc.reserve,
      margin: alloc.marginLocked,
      available: alloc.available,
    };
    for (const slice of donutSlices) {
      const circle = slices.get(slice.key);
      if (!circle) continue;
      circle.style.strokeDasharray = slice.dashArrayPct;
      circle.style.strokeDashoffset = String(slice.dashOffsetPct);
      circle.classList.toggle('is-empty', !slice.visible);
      circle.setAttribute('data-visible', slice.visible ? 'true' : 'false');
      circle.setAttribute('data-chart-pct', String(Number(slice.pct.toFixed(4))));
      circle.setAttribute('data-chart-amount', String(Number(slice.chartAmount.toFixed(2))));
      if (slice.visible) {
        circle.setAttribute('tabindex', '0');
      } else {
        circle.setAttribute('tabindex', '-1');
      }
      const actualAmount = Number(actualByKey[slice.key]);
      const actualPctRaw = Number(alloc.pct?.[slice.key]);
      const actualPct = Number.isFinite(actualPctRaw) ? actualPctRaw : slice.pct;
      let ariaLabel = `${slice.label} ${fmtUsd(
        Number.isFinite(actualAmount) ? actualAmount : slice.chartAmount,
        0,
      )}（${fmtPct1(actualPct)}）`;
      if (alloc.overReserve && slice.key === 'margin') {
        ariaLabel += `，已侵占备用金红线，缺口 ${fmtUsd(alloc.shortfall, 0)}`;
      }
      circle.setAttribute('aria-label', ariaLabel);
    }

    // Red breach arc over the encroached portion of the reserve slice.
    const reservePct = donutByKey.get('reserve')?.pct || 0;
    const breachPct =
      alloc.overReserve && alloc.total > 0
        ? Math.min((alloc.shortfall / alloc.total) * 100, reservePct)
        : 0;
    if (breachPct > 1e-9 && reservePct > 1e-9) {
      const startPct = Math.max(0, reservePct - breachPct);
      encroachCircle.style.display = '';
      encroachCircle.style.strokeDasharray = `${breachPct} ${Math.max(0, 100 - breachPct)}`;
      encroachCircle.style.strokeDashoffset = String(-startPct);
      encroachCircle.setAttribute('data-breach-pct', String(Number(breachPct.toFixed(4))));
    } else {
      encroachCircle.style.display = 'none';
      encroachCircle.removeAttribute('data-breach-pct');
    }

    const setRow = (key, amount, pctValue) => {
      const refs = rows.get(key);
      if (!refs) return;
      refs.usd.textContent = fmtUsd(amount, 0);
      refs.pct.textContent = fmtPct1(pctValue);
      refs.row.dataset.amount = String(Number(Number(amount).toFixed(2)));
      refs.row.dataset.pct = String(Number(Number(pctValue).toFixed(4)));
      const labelText = `${defLabel(key)} ${fmtUsd(amount, 0)}（${fmtPct1(pctValue)}）`;
      if (refs.btn) refs.btn.setAttribute('aria-label', labelText);
      else refs.row.setAttribute('aria-label', labelText);
    };

    for (const [key, refs] of rows.entries()) {
      if (key === 'total') continue;
      const slice = donutByKey.get(key);
      const empty = !slice || !slice.visible;
      refs.row.classList.toggle('is-empty', empty);
      if (refs.btn) {
        refs.btn.setAttribute('aria-disabled', empty ? 'true' : 'false');
        refs.btn.tabIndex = empty ? -1 : 0;
      }
      if (refs.tag) refs.tag.hidden = !(key === 'margin' && alloc.overReserve);
    }

    const totalText = fmtUsd(alloc.total, 0);
    centerValue.textContent = totalText;
    centerValue.title = totalText;
    centerValue.classList.toggle('is-long', totalText.length >= 8);
    setRow('total', alloc.total, alloc.pct.total);
    setRow('reserve', alloc.reserve, alloc.pct.reserve);
    setRow('margin', alloc.marginLocked, alloc.pct.margin);
    setRow('available', alloc.available, alloc.pct.available);

    const summary = `资金配置：总资金 ${fmtUsd(alloc.total, 0)}，备用金 ${fmtUsd(
      alloc.reserve,
      0,
    )}（${fmtPct1(alloc.pct.reserve)}），保证金/持仓占用 ${fmtUsd(
      alloc.marginLocked,
      0,
    )}（${fmtPct1(alloc.pct.margin)}），可动用资金 ${fmtUsd(
      alloc.available,
      0,
    )}（${fmtPct1(alloc.pct.available)}）${
      alloc.overReserve ? `，已侵占备用金红线，缺口 ${fmtUsd(alloc.shortfall, 0)}` : ''
    }`;
    svg.setAttribute('aria-label', summary);

    if (alloc.overReserve) {
      warning.hidden = false;
      warning.textContent = `已侵占备用金红线 · 缺口 ${fmtUsd(alloc.shortfall, 0)}`;
      warning.dataset.shortfall = String(Number(Number(alloc.shortfall).toFixed(2)));
    } else {
      warning.hidden = true;
      warning.textContent = '';
      delete warning.dataset.shortfall;
    }

    root.dataset.overReserve = alloc.overReserve ? 'true' : 'false';
    root.dataset.total = String(Number(Number(alloc.total).toFixed(2)));
    root.dataset.reserve = String(Number(Number(alloc.reserve).toFixed(2)));
    root.dataset.marginLocked = String(Number(Number(alloc.marginLocked).toFixed(2)));
    root.dataset.available = String(Number(Number(alloc.available).toFixed(2)));

    // Keep highlight state clean if an active slice becomes empty.
    if (pinned && !sliceIsInteractive(pinned)) pinned = null;
    if (hovered && !sliceIsInteractive(hovered)) hovered = null;
    applyActive();
  }

  function defLabel(key) {
    const def = CAPITAL_LEGEND_ROWS.find((item) => item.key === key);
    return def ? def.label : key;
  }

  update(computeCapitalAllocation(DEFAULT_CAPITAL));

  return {
    el: root,
    update,
    get allocation() {
      return currentAllocation;
    },
    destroy() {
      root.remove();
      slices.clear();
      rows.clear();
    },
  };
}
