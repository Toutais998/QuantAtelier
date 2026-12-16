// QuantAtelier — hand-rendered Canvas charts (zero dependencies).
// HiDPI-aware, ResizeObserver-driven, right-side Y axis, bottom X timestamps,
// dashed gridlines, snapped crosshair + tooltip, and an offline empty state.

import { fmtUsd, fmtPct, fmtBps, fmtNum } from './ui.js';

export const EMPTY_MESSAGE = '暂无数据 — 已切换至内置教学样本';

const PAD = { top: 12, right: 68, bottom: 26, left: 12 };

const COLORS = {
  text: '#161A1D',
  muted: '#5C6670',
  accent: '#1C5D99',
  up: '#157F56',
  down: '#C73E3A',
  warn: '#B86B14',
  benchmark: '#6E7781',
  grid: '#E4E7E1',
  border: '#D9DDD6',
  tooltipBg: '#161A1D',
  bandFill: 'rgba(28,93,153,0.08)',
  ddFill: 'rgba(199,62,58,0.14)',
};

const FONT_MONO = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const FONT_SANS =
  '13px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function finiteExtent(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return null;
  if (min === max) {
    const d = Math.abs(min) * 0.01 || 1;
    min -= d;
    max += d;
  }
  return { min, max };
}

function niceNum(range, round) {
  if (!(range > 0)) return 1;
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  let nf;
  if (round) {
    if (f < 1.5) nf = 1;
    else if (f < 3) nf = 2;
    else if (f < 7) nf = 5;
    else nf = 10;
  } else if (f <= 1) nf = 1;
  else if (f <= 2) nf = 2;
  else if (f <= 5) nf = 5;
  else nf = 10;
  return nf * 10 ** exp;
}

function niceScale(min, max, maxTicks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (min === max) {
    const d = Math.abs(min) * 0.02 || 1;
    min -= d;
    max += d;
  }
  const range = niceNum(max - min, false);
  const step = niceNum(range / Math.max(1, maxTicks - 1), true);
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = niceMin; v <= niceMax + step * 1e-9; v += step) {
    ticks.push(Number(v.toPrecision(12)));
  }
  return { min: niceMin, max: niceMax, ticks };
}

function axisPrice(v) {
  const abs = Math.abs(v);
  if (abs >= 10000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (abs >= 100) return v.toFixed(1);
  if (abs >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

function axisUsd(v) {
  const abs = Math.abs(v);
  if (abs >= 1e6) return `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1e6).toFixed(2)}M`;
  if (abs >= 10000) return `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1000).toFixed(1)}k`;
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(0)}`;
}

function axisPct(v) {
  if (Math.abs(v) < 0.005) return '0%';
  return `${v.toFixed(Math.abs(v) < 1 ? 2 : 1)}%`;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function axisTime(t, timeframe) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getUTCFullYear();
  const mo = pad2(d.getUTCMonth() + 1);
  const da = pad2(d.getUTCDate());
  if (timeframe === '1d') return `${y}-${mo}-${da}`;
  return `${mo}-${da} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function fullTime(t) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(
    d.getUTCHours(),
  )}:${pad2(d.getUTCMinutes())} UTC`;
}

function seriesToValues(data, n) {
  const out = new Array(n).fill(null);
  if (!Array.isArray(data)) return out;
  for (let i = 0; i < Math.min(n, data.length); i += 1) {
    const item = data[i];
    if (Array.isArray(item)) {
      const raw = item[1];
      if (raw === null || raw === undefined) {
        out[i] = null;
      } else {
        const v = Number(raw);
        out[i] = Number.isFinite(v) ? v : null;
      }
    } else if (typeof item === 'number') {
      out[i] = Number.isFinite(item) ? item : null;
    }
  }
  return out;
}

function extractTimes(data) {
  if (!data || !Array.isArray(data.times)) return [];
  return data.times.filter(Number.isFinite);
}

function drawGridAndAxes(ctx, plot, scale, yFormatter) {
  ctx.save();
  ctx.font = FONT_MONO;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (const tick of scale.ticks) {
    const y = plot.y + plot.h - ((tick - scale.min) / (scale.max - scale.min)) * plot.h;
    if (y < plot.y - 1 || y > plot.y + plot.h + 1) continue;
    ctx.strokeStyle = COLORS.grid;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.x, y + 0.5);
    ctx.lineTo(plot.x + plot.w, y + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(yFormatter(tick), plot.x + plot.w + 8, y);
  }
  ctx.restore();
}

function drawXAxis(ctx, plot, times, timeframe) {
  if (!times.length) return;
  const n = times.length;
  const maxLabels = clamp(Math.floor(plot.w / 125), 2, 6);
  const indices = [];
  if (n === 1) indices.push(0);
  else {
    for (let k = 0; k < maxLabels; k += 1) {
      indices.push(Math.round((k * (n - 1)) / (maxLabels - 1)));
    }
  }
  const unique = [...new Set(indices)];
  ctx.save();
  ctx.font = FONT_MONO;
  ctx.fillStyle = COLORS.muted;
  ctx.textBaseline = 'top';
  unique.forEach((idx, pos) => {
    const x = n > 1 ? plot.x + (idx / (n - 1)) * plot.w : plot.x + plot.w / 2;
    const label = axisTime(times[idx], timeframe);
    let align = 'center';
    if (unique.length > 1 && idx === unique[0]) align = 'left';
    if (unique.length > 1 && idx === unique[unique.length - 1]) align = 'right';
    ctx.textAlign = align;
    ctx.fillText(label, x, plot.y + plot.h + 8);
  });
  ctx.restore();
}

function drawPlotFrame(ctx, plot) {
  ctx.save();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(plot.x + 0.5, plot.y);
  ctx.lineTo(plot.x + 0.5, plot.y + plot.h + 0.5);
  ctx.lineTo(plot.x + plot.w, plot.y + plot.h + 0.5);
  ctx.stroke();
  ctx.restore();
}

function drawVerticalMarker(ctx, plot, x, label = 'IS | OOS') {
  if (!Number.isFinite(x)) return;
  const px = clamp(x, plot.x + 2, plot.x + plot.w - 2);
  ctx.save();
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(Math.round(px) + 0.5, plot.y);
  ctx.lineTo(Math.round(px) + 0.5, plot.y + plot.h);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = FONT_MONO;
  ctx.fillStyle = COLORS.accent;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  const tw = ctx.measureText(label).width;
  let tx = px + 4;
  if (tx + tw > plot.x + plot.w - 2) tx = px - tw - 4;
  ctx.fillText(label, clamp(tx, plot.x + 2, plot.x + plot.w - tw - 2), plot.y + 3);
  ctx.restore();
}

function swatchHtml(color, dashed = false) {
  if (dashed) {
    return `<span class="tt-swatch" style="background:none;border-top:2px dashed ${color};height:0"></span>`;
  }
  return `<span class="tt-swatch" style="background:${color}"></span>`;
}

function tooltipRow(label, value, color = null, dashed = false) {
  const sw = color ? swatchHtml(color, dashed) : '';
  return `<div class="tt-row"><span class="tt-label">${sw}${label}</span><span class="tt-val">${value}</span></div>`;
}

function drawEmptyCanvas(ctx, w, h) {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  const left = 12;
  const top = 12;
  const width = Math.max(1, w - 24);
  const height = Math.max(1, h - 24);
  ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.muted;
  ctx.font = FONT_SANS;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(EMPTY_MESSAGE, w / 2, h / 2);
  ctx.restore();
}

class BaseChart {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = options;
    this.data = null;
    this.times = [];
    this.plot = null;
    this.hoverIndex = -1;
    this.external = false;
    this.mouseY = 30;
    this.width = 0;
    this.height = 0;
    this._raf = 0;
    this._destroyed = false;

    if (options.height) this.canvas.style.height = `${options.height}px`;

    const parent = canvas.parentElement;
    if (parent) parent.classList.add('chart-wrap');
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tooltip';
    this.tooltip.hidden = true;
    this.tooltip.setAttribute('role', 'status');
    (parent || canvas).appendChild(this.tooltip);

    this._onMove = this.handleMove.bind(this);
    this._onLeave = this.handleLeave.bind(this);
    this._onMouseLeave = (e) => {
      if (this._touchPinned) return;
      this.handleLeave(e);
    };
    this._onPointerDown = this.handlePointerDown.bind(this);
    this._onPointerMove = this.handlePointerMove.bind(this);
    this._onPointerUp = this.handlePointerUp.bind(this);
    this._onDocPointerDown = (e) => {
      if (!this._touchPinned) return;
      if (e.target === this.canvas || this.canvas.contains(e.target)) return;
      this._touchPinned = false;
      this.handleLeave();
    };
    this._pointerActive = false;
    this._touchPinned = false;
    canvas.addEventListener('mousemove', this._onMove);
    canvas.addEventListener('mouseleave', this._onMouseLeave);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointercancel', this._onPointerUp);
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', this._onDocPointerDown, true);
    }

    this._onResize = () => this.scheduleDraw();
    if (typeof ResizeObserver !== 'undefined') {
      this._observer = new ResizeObserver(this._onResize);
      this._observer.observe(parent || canvas);
    }
    window.addEventListener('resize', this._onResize);
  }

  setData(data) {
    this.data = data || null;
    this.hoverIndex = -1;
    this._touchPinned = false;
    if (this.tooltip) this.tooltip.hidden = true;
    this.draw();
  }

  scheduleDraw() {
    if (this._destroyed) return;
    if (this._raf) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
    this._raf = raf(() => {
      this._raf = 0;
      this.draw();
    });
  }

  draw() {
    if (this._destroyed || !this.ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = rect.width;
    const cssH = rect.height;
    if (cssW < 2 || cssH < 2) return;
    this.width = cssW;
    this.height = cssH;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const data = this.data;
    if (!data || !this.hasData(data)) {
      this.plot = null;
      this.times = [];
      if (this.tooltip) this.tooltip.hidden = true;
      drawEmptyCanvas(ctx, cssW, cssH);
      return;
    }

    const plot = {
      x: PAD.left,
      y: PAD.top,
      w: Math.max(1, cssW - PAD.left - PAD.right),
      h: Math.max(1, cssH - PAD.top - PAD.bottom),
    };
    this.plot = plot;
    this.times = this.getTimes(data);
    this.drawChart(ctx, cssW, cssH, plot, data);
    if (this.hoverIndex >= 0 && this.hoverIndex < this.times.length) {
      this.drawCrosshair(ctx, plot);
    } else if (this.tooltip) {
      this.tooltip.hidden = true;
    }
  }

  hasData() {
    return true;
  }

  getTimes() {
    return extractTimes(this.data);
  }

  drawChart() {}

  getTooltip() {
    return '';
  }

  xForIndex(idx) {
    const plot = this.plot;
    const n = this.times.length;
    if (!plot) return 0;
    if (n <= 1) return plot.x + plot.w / 2;
    return plot.x + (idx / (n - 1)) * plot.w;
  }

  drawCrosshair(ctx, plot) {
    const idx = this.hoverIndex;
    const x = this.xForIndex(idx);
    ctx.save();
    ctx.strokeStyle = COLORS.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, plot.y);
    ctx.lineTo(Math.round(x) + 0.5, plot.y + plot.h);
    ctx.stroke();
    ctx.restore();

    if (!this.tooltip) return;
    if (this.external || this.options.showTooltip === false) {
      this.tooltip.hidden = true;
      return;
    }
    const html = this.getTooltip(idx);
    if (!html) {
      this.tooltip.hidden = true;
      return;
    }
    this.tooltip.innerHTML = html;
    this.tooltip.hidden = false;
    const tw = this.tooltip.offsetWidth;
    const th = this.tooltip.offsetHeight;
    let left = x + 14;
    if (left + tw > this.width - 4) left = x - tw - 14;
    left = clamp(left, 4, Math.max(4, this.width - tw - 4));
    let top = clamp(this.mouseY - th / 2, 4, Math.max(4, this.height - th - 4));
    this.tooltip.style.left = `${Math.round(left)}px`;
    this.tooltip.style.top = `${Math.round(top)}px`;
  }

  handlePointerDown(e) {
    if (e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0) return;
    this._pointerActive = true;
    try {
      if (typeof this.canvas.setPointerCapture === 'function' && e.pointerId !== undefined) {
        this.canvas.setPointerCapture(e.pointerId);
      }
    } catch {
      /* pointer capture can fail on detached canvases */
    }
    this.handleMove(e);
  }

  handlePointerMove(e) {
    if (e.pointerType === 'mouse') return;
    if (e.pointerType === 'touch' && !this._pointerActive) return;
    this.handleMove(e);
  }

  handlePointerUp(e) {
    if (e.pointerType === 'mouse') {
      this._pointerActive = false;
      return;
    }
    this._pointerActive = false;
    try {
      if (typeof this.canvas.releasePointerCapture === 'function' && e.pointerId !== undefined) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore capture release errors */
    }
    if (e.type === 'pointercancel') {
      this._touchPinned = false;
      this.handleLeave();
      return;
    }
    // Touch/pen: keep the snapped crosshair and tooltip until an outside tap
    // or pointercancel; only mouseleave clears the mouse crosshair.
    this._touchPinned = true;
  }

  handleMove(e) {
    if (!this.plot || !this.times.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plot = this.plot;
    const n = this.times.length;
    let idx;
    if (n <= 1) idx = 0;
    else {
      const t = clamp((x - plot.x) / plot.w, 0, 1);
      idx = Math.round(t * (n - 1));
    }
    const changed = idx !== this.hoverIndex;
    this.hoverIndex = idx;
    this.external = false;
    this.mouseY = y;
    this.draw();
    if (changed && typeof this.options.onHover === 'function') {
      this.options.onHover(idx);
    }
  }

  handleLeave() {
    if (this.hoverIndex === -1 && !this.external) return;
    this.hoverIndex = -1;
    this.external = false;
    if (this.tooltip) this.tooltip.hidden = true;
    this.draw();
    if (typeof this.options.onHover === 'function') this.options.onHover(null);
  }

  highlight(idx) {
    this.external = idx !== null && idx !== undefined;
    if (idx === null || idx === undefined) {
      if (this.hoverIndex === -1) return;
      this.hoverIndex = -1;
    } else {
      this.hoverIndex = idx;
      this.mouseY = 36;
    }
    this.draw();
  }

  destroy() {
    this._destroyed = true;
    this.canvas.removeEventListener('mousemove', this._onMove);
    this.canvas.removeEventListener('mouseleave', this._onMouseLeave);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    }
    window.removeEventListener('resize', this._onResize);
    if (this._observer) this._observer.disconnect();
    if (this.tooltip) this.tooltip.remove();
  }
}

// ---------------------------------------------------------------------------
// Price + overlays + markers (+ candlesticks)
// ---------------------------------------------------------------------------
class PriceChart extends BaseChart {
  hasData(data) {
    return Array.isArray(data.bars) && data.bars.length > 0;
  }

  getTimes(data) {
    return data.bars.map((b) => b[0]);
  }

  xForIndex(idx) {
    const plot = this.plot;
    if (!plot) return 0;
    const n = this.times.length;
    if (n <= 1) return plot.x + plot.w / 2;
    const barW = plot.w / Math.max(1, n);
    const x0 = plot.x + barW / 2;
    const x1 = plot.x + plot.w - barW / 2;
    return x0 + (idx / (n - 1)) * (x1 - x0);
  }

  drawChart(ctx, cssW, cssH, plot, data) {
    const bars = data.bars;
    const n = bars.length;
    const closes = bars.map((b) => b[4]);
    const overlays = Array.isArray(data.overlays) ? data.overlays : [];
    const bands = Array.isArray(data.bands) ? data.bands : [];
    const markers = Array.isArray(data.markers) ? data.markers : [];
    const timeframe = data.timeframe || this.options.timeframe || '1h';

    const overlayVals = overlays.map((ov) => seriesToValues(ov.data, n));
    const bandVals = bands.map((b) => ({
      ...b,
      upper: seriesToValues(b.upper, n),
      lower: seriesToValues(b.lower, n),
    }));

    const allValues = [];
    for (const b of bars) {
      allValues.push(b[2], b[3]);
    }
    for (const vals of overlayVals) {
      for (const v of vals) if (v !== null) allValues.push(v);
    }
    for (const b of bandVals) {
      for (const v of [...b.upper, ...b.lower]) if (v !== null) allValues.push(v);
    }
    for (const m of markers) if (Number.isFinite(m.price)) allValues.push(m.price);

    const ext = finiteExtent(allValues) || { min: 0, max: 1 };
    const pad = (ext.max - ext.min) * 0.05;
    const scale = niceScale(ext.min - pad, ext.max + pad, 5);
    this._scale = scale;
    const yFor = (v) => plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, axisPrice);
    drawXAxis(ctx, plot, this.times, timeframe);
    drawPlotFrame(ctx, plot);

    const stepX = n > 1 ? plot.w / (n - 1) : plot.w;

    // Bollinger-style band fills first (under candles/lines)
    for (const band of bandVals) {
      ctx.save();
      ctx.fillStyle = band.fill || COLORS.bandFill;
      let segStart = -1;
      for (let i = 0; i <= n; i += 1) {
        const valid =
          i < n &&
          band.upper[i] !== null &&
          band.lower[i] !== null &&
          Number.isFinite(band.upper[i]) &&
          Number.isFinite(band.lower[i]);
        if (valid && segStart === -1) segStart = i;
        if ((!valid || i === n) && segStart !== -1) {
          const segEnd = i - 1;
          if (segEnd > segStart) {
            ctx.beginPath();
            for (let j = segStart; j <= segEnd; j += 1) {
              const x = this.xForIndex(j);
              const y = yFor(band.upper[j]);
              if (j === segStart) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            for (let j = segEnd; j >= segStart; j -= 1) {
              const x = this.xForIndex(j);
              ctx.lineTo(x, yFor(band.lower[j]));
            }
            ctx.closePath();
            ctx.fill();
          }
          segStart = -1;
        }
      }
      ctx.restore();
    }

    const mode = data.mode || 'candles';
    if (mode === 'line') {
      this.drawLineSeries(ctx, plot, closes, COLORS.accent, 2, []);
    } else {
      const barW = plot.w / Math.max(1, n);
      const bodyW = Math.max(1, Math.min(11, barW * 0.62));
      ctx.save();
      for (let i = 0; i < n; i += 1) {
        const [, o, h, l, c] = bars[i];
        const x = this.xForIndex(i);
        const up = c >= o;
        const color = up ? COLORS.up : COLORS.down;
        const yH = yFor(h);
        const yL = yFor(l);
        const yO = yFor(o);
        const yC = yFor(c);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, yH);
        ctx.lineTo(Math.round(x) + 0.5, yL);
        ctx.stroke();
        const bodyTop = Math.min(yO, yC);
        const bodyH = Math.max(1, Math.abs(yO - yC));
        ctx.fillRect(Math.round(x - bodyW / 2), Math.round(bodyTop), Math.max(1, Math.round(bodyW)), Math.round(bodyH));
      }
      ctx.restore();
    }

    // Overlay lines (MAs / Bollinger edges)
    overlays.forEach((ov, idx) => {
      this.drawLineSeries(
        ctx,
        plot,
        overlayVals[idx],
        ov.color || COLORS.accent,
        ov.width || 1.5,
        ov.dash || [],
      );
    });

    // Trade / DCA markers
    ctx.save();
    for (const m of markers) {
      if (!Number.isFinite(m.index) || m.index < 0 || m.index >= n) continue;
      if (!Number.isFinite(m.price)) continue;
      const x = this.xForIndex(m.index);
      const y = yFor(m.price);
      const type = m.type || 'buy';
      if (type === 'sell') {
        // Downward triangle above the bar: base on top, apex pointing down.
        ctx.fillStyle = COLORS.down;
        ctx.beginPath();
        ctx.moveTo(x - 4.5, y - 13);
        ctx.lineTo(x + 4.5, y - 13);
        ctx.lineTo(x, y - 7);
        ctx.closePath();
        ctx.fill();
      } else if (type === 'dca') {
        ctx.fillStyle = COLORS.accent;
        ctx.beginPath();
        ctx.arc(x, y, 3.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        // Upward triangle below the bar: apex on top, base at the bottom.
        ctx.fillStyle = COLORS.up;
        ctx.beginPath();
        ctx.moveTo(x, y + 7);
        ctx.lineTo(x - 4.5, y + 13);
        ctx.lineTo(x + 4.5, y + 13);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    if (Number.isFinite(data.splitIndex) && data.splitIndex > 0 && data.splitIndex < n) {
      const splitX =
        (this.xForIndex(data.splitIndex - 1) + this.xForIndex(data.splitIndex)) / 2;
      drawVerticalMarker(ctx, plot, splitX, 'IS | OOS');
    }
  }

  drawLineSeries(ctx, plot, values, color, width, dash) {
    const n = values.length;
    if (!n) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash || []);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i += 1) {
      const v = values[i];
      if (v === null || !Number.isFinite(v)) {
        started = false;
        continue;
      }
      const x = this.xForIndex(i);
      const y = plot.y + plot.h - ((v - this._scale.min) / (this._scale.max - this._scale.min)) * plot.h;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  getTooltip(idx) {
    const data = this.data;
    if (!data || !data.bars || !data.bars[idx]) return '';
    const bar = data.bars[idx];
    const [, o, h, l, c] = bar;
    const n = data.bars.length;
    const overlays = Array.isArray(data.overlays) ? data.overlays : [];
    const markers = Array.isArray(data.markers) ? data.markers : [];
    const rows = [
      tooltipRow('开', axisPrice(o)),
      tooltipRow('高', axisPrice(h)),
      tooltipRow('低', axisPrice(l)),
      tooltipRow('收', axisPrice(c)),
    ];
    for (const ov of overlays) {
      const vals = seriesToValues(ov.data, n);
      if (vals[idx] !== null && vals[idx] !== undefined) {
        rows.push(tooltipRow(ov.name || '指标', axisPrice(vals[idx]), ov.color || COLORS.accent, Boolean(ov.dash && ov.dash.length)));
      }
    }
    const active = markers.filter((m) => m.index === idx);
    const signalHtml = active.length
      ? `<div class="tt-signal">${active
          .map((m) => (m.type === 'sell' ? '▼ 卖出' : m.type === 'dca' ? '● 定投买入' : '▲ 买入'))
          .join(' · ')}</div>`
      : '';
    return `<div class="tt-time">${fullTime(bar[0])}</div>${rows.join('')}${signalHtml}`;
  }
}

// ---------------------------------------------------------------------------
// Equity curve (+ optional benchmarks)
// ---------------------------------------------------------------------------
class EquityChart extends BaseChart {
  hasData(data) {
    const series = Array.isArray(data.series) ? data.series : [];
    return series.some((s) => Array.isArray(s.data) && s.data.length > 0);
  }

  getTimes(data) {
    const series = Array.isArray(data.series) ? data.series : [];
    for (const s of series) {
      if (Array.isArray(s.data) && s.data.length > 0) return s.data.map((p) => p[0]);
    }
    return [];
  }

  drawChart(ctx, cssW, cssH, plot, data) {
    const series = (Array.isArray(data.series) ? data.series : []).map((s) => {
      const map = new Map();
      for (const p of s.data || []) {
        if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) map.set(p[0], p[1]);
      }
      const values = this.times.map((t) => (map.has(t) ? map.get(t) : null));
      return { ...s, values };
    });
    const timeframe = data.timeframe || this.options.timeframe || '1h';

    const all = [];
    for (const s of series) for (const v of s.values) if (v !== null) all.push(v);
    if (Number.isFinite(data.baseline)) all.push(data.baseline);
    const ext = finiteExtent(all) || { min: 0, max: 1 };
    const pad = (ext.max - ext.min) * 0.06;
    const scale = niceScale(ext.min - pad, ext.max + pad, 5);
    const yFor = (v) => plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, axisUsd);
    drawXAxis(ctx, plot, this.times, timeframe);
    drawPlotFrame(ctx, plot);

    const n = this.times.length;

    if (Number.isFinite(data.baseline)) {
      const y = yFor(data.baseline);
      ctx.save();
      ctx.strokeStyle = COLORS.border;
      ctx.setLineDash([2, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
      ctx.stroke();
      ctx.restore();
    }

    for (const s of series) {
      ctx.save();
      ctx.strokeStyle = s.color || COLORS.accent;
      ctx.lineWidth = s.width || 2;
      ctx.setLineDash(s.dashed ? [5, 4] : []);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i += 1) {
        const v = s.values[i];
        if (v === null || v === undefined) {
          started = false;
          continue;
        }
        const x = plot.x + (n > 1 ? (i / (n - 1)) * plot.w : plot.w / 2);
        const y = yFor(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    if (Number.isFinite(data.splitIndex) && data.splitIndex > 0 && data.splitIndex < n) {
      drawVerticalMarker(ctx, plot, this.xForIndex(data.splitIndex), 'IS | OOS');
    }
  }

  getTooltip(idx) {
    const data = this.data;
    if (!data) return '';
    const t = this.times[idx];
    const series = Array.isArray(data.series) ? data.series : [];
    const values = series.map((s) => {
      const found = (s.data || []).find((p) => p[0] === t);
      return found && Number.isFinite(found[1]) ? found[1] : null;
    });
    const rows = series.map((s, i) =>
      values[i] === null
        ? ''
        : tooltipRow(
            s.name || '权益',
            fmtUsd(values[i]),
            s.color || COLORS.accent,
            Boolean(s.dashed),
          ),
    );
    let diffHtml = '';
    if (series.length > 1 && values[0] !== null && values[1] !== null) {
      const diff = values[0] - values[1];
      const retDiff = values[1] > 0 ? (values[0] / values[1] - 1) * 100 : NaN;
      diffHtml = `<div class="tt-divider"></div>${tooltipRow(
        '策略 − 基准',
        Number.isFinite(retDiff)
          ? `${fmtUsd(diff)} (${fmtPct(retDiff, 2, true)})`
          : fmtUsd(diff),
      )}`;
    }
    return `<div class="tt-time">${fullTime(t)}</div>${rows.join('')}${diffHtml}`;
  }
}

// ---------------------------------------------------------------------------
// Drawdown area
// ---------------------------------------------------------------------------
class DrawdownChart extends BaseChart {
  hasData(data) {
    return Array.isArray(data.data) && data.data.length > 0;
  }

  getTimes(data) {
    return data.data.map((p) => p[0]);
  }

  drawChart(ctx, cssW, cssH, plot, data) {
    const values = data.data.map((p) => (Number.isFinite(p[1]) ? p[1] : 0));
    const timeframe = data.timeframe || this.options.timeframe || '1h';
    const minVal = Math.min(0, ...values);
    const maxVal = 0;
    const padMin = minVal < 0 ? minVal * 1.08 : -1;
    const scale = niceScale(padMin, maxVal, 4);
    // Ensure zero stays visible.
    scale.min = Math.min(scale.min, padMin);
    scale.max = Math.max(scale.max, 0);
    const yFor = (v) => plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, axisPct);
    drawXAxis(ctx, plot, this.times, timeframe);
    drawPlotFrame(ctx, plot);

    const n = values.length;
    const yZero = yFor(0);

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = plot.x + (n > 1 ? (i / (n - 1)) * plot.w : plot.w / 2);
      const y = yFor(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (n > 1) {
      ctx.lineTo(plot.x + plot.w, yZero);
      ctx.lineTo(plot.x, yZero);
    } else {
      ctx.lineTo(plot.x + plot.w / 2, yZero);
      ctx.lineTo(plot.x, yZero);
    }
    ctx.closePath();
    ctx.fillStyle = COLORS.ddFill;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = COLORS.down;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = plot.x + (n > 1 ? (i / (n - 1)) * plot.w : plot.w / 2);
      const y = yFor(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    if (Number.isFinite(data.splitIndex) && data.splitIndex > 0 && data.splitIndex < n) {
      const sx =
        n > 1 ? plot.x + ((data.splitIndex - 0.5) / (n - 1)) * plot.w : plot.x + plot.w / 2;
      drawVerticalMarker(ctx, plot, sx, 'IS | OOS');
    }
  }

  getTooltip(idx) {
    const p = this.data?.data?.[idx];
    if (!p) return '';
    return `<div class="tt-time">${fullTime(p[0])}</div>${tooltipRow(
      '回撤',
      fmtPct(p[1], 2),
      COLORS.down,
    )}`;
  }
}

// ---------------------------------------------------------------------------
// Funding cashflow bars (positive / negative)
// ---------------------------------------------------------------------------
class FundingChart extends BaseChart {
  hasData(data) {
    return Array.isArray(data.points) && data.points.length > 0;
  }

  getTimes(data) {
    return data.points.map((p) => p[0]);
  }

  xForIndex(idx) {
    const plot = this.plot;
    if (!plot) return 0;
    const slot = plot.w / Math.max(1, this.times.length);
    return plot.x + (idx + 0.5) * slot;
  }

  drawChart(ctx, cssW, cssH, plot, data) {
    const points = data.points;
    const values = points.map((p) => (Number.isFinite(p[1]) ? p[1] : 0));
    const timeframe = data.timeframe || this.options.timeframe || '1h';
    let minVal = Math.min(0, ...values);
    let maxVal = Math.max(0, ...values);
    if (minVal === 0 && maxVal === 0) {
      minVal = -1;
      maxVal = 1;
    }
    const span = maxVal - minVal || 1;
    const scale = niceScale(minVal - span * 0.05, maxVal + span * 0.05, 5);
    const yFor = (v) => plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, axisUsd);
    drawXAxis(ctx, plot, this.times, timeframe);
    drawPlotFrame(ctx, plot);

    const n = values.length;
    const yZero = yFor(0);
    ctx.save();
    ctx.strokeStyle = COLORS.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.x, yZero + 0.5);
    ctx.lineTo(plot.x + plot.w, yZero + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const slot = plot.w / Math.max(1, n);
    const barW = Math.max(1, Math.min(14, slot * 0.72));
    for (let i = 0; i < n; i += 1) {
      const v = values[i];
      const x = plot.x + (i + 0.5) * slot;
      const y = yFor(v);
      const top = Math.min(y, yZero);
      const h = Math.max(1, Math.abs(y - yZero));
      ctx.fillStyle = v >= 0 ? COLORS.up : COLORS.down;
      ctx.fillRect(x - barW / 2, top, barW, h);
    }
    ctx.restore();
  }

  getTooltip(idx) {
    const data = this.data;
    if (!data || !data.points || !data.points[idx]) return '';
    const [t, value] = data.points[idx];
    const rows = [
      tooltipRow('累计资金费', fmtUsd(value), value >= 0 ? COLORS.up : COLORS.down),
    ];
    const event = data.eventsByIndex ? data.eventsByIndex.get(idx) : null;
    if (event) {
      rows.push(tooltipRow('有效费率', `${(event.effective_rate * 10000).toFixed(2)} bps`));
      rows.push(tooltipRow('本次现金流', fmtUsd(event.cashflow)));
    }
    return `<div class="tt-time">${fullTime(t)}</div>${rows.join('')}`;
  }
}

// ---------------------------------------------------------------------------
// Spot-perp basis curve (bps)
// ---------------------------------------------------------------------------
class BasisChart extends BaseChart {
  hasData(data) {
    return Array.isArray(data.data) && data.data.length > 0;
  }

  getTimes(data) {
    return data.data.map((p) => p[0]);
  }

  drawChart(ctx, cssW, cssH, plot, data) {
    const values = data.data.map((p) => (Number.isFinite(p[1]) ? p[1] : 0));
    const timeframe = data.timeframe || this.options.timeframe || '1h';
    let minVal = Math.min(0, ...values);
    let maxVal = Math.max(0, ...values);
    if (minVal === 0 && maxVal === 0) {
      minVal = -1;
      maxVal = 1;
    }
    const span = maxVal - minVal || 1;
    const scale = niceScale(minVal - span * 0.08, maxVal + span * 0.08, 5);
    const yFor = (v) => plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, (v) => `${v.toFixed(1)} bps`);
    drawXAxis(ctx, plot, this.times, timeframe);
    drawPlotFrame(ctx, plot);

    const n = values.length;
    const yZero = yFor(0);
    ctx.save();
    ctx.strokeStyle = COLORS.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.x, yZero + 0.5);
    ctx.lineTo(plot.x + plot.w, yZero + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = COLORS.warn;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = plot.x + (n > 1 ? (i / (n - 1)) * plot.w : plot.w / 2);
      const y = yFor(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  getTooltip(idx) {
    const p = this.data?.data?.[idx];
    if (!p) return '';
    return `<div class="tt-time">${fullTime(p[0])}</div>${tooltipRow(
      '基差',
      fmtBps(p[1], 2, true),
      COLORS.warn,
    )}`;
  }
}

// ---------------------------------------------------------------------------
// Public factories + legend helper
// ---------------------------------------------------------------------------
export function createPriceChart(canvas, options = {}) {
  return new PriceChart(canvas, options);
}
export function createEquityChart(canvas, options = {}) {
  return new EquityChart(canvas, options);
}
export function createDrawdownChart(canvas, options = {}) {
  return new DrawdownChart(canvas, options);
}
export function createFundingChart(canvas, options = {}) {
  return new FundingChart(canvas, options);
}
export function createBasisChart(canvas, options = {}) {
  return new BasisChart(canvas, options);
}

export function renderLegend(container, items) {
  if (!container) return;
  container.innerHTML = '';
  for (const item of items || []) {
    const span = document.createElement('span');
    span.className = 'legend-item';
    const sw = document.createElement('span');
    sw.className = 'legend-swatch';
    if (item.dashed) {
      sw.style.background = 'none';
      sw.style.borderTop = `2px dashed ${item.color || COLORS.accent}`;
      sw.style.height = '0';
    } else {
      sw.style.background = item.color || COLORS.accent;
    }
    span.appendChild(sw);
    const label = document.createElement('span');
    label.textContent = item.name;
    span.appendChild(label);
    container.appendChild(span);
  }
}
