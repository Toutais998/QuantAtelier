// QuantAtelier — formatters and small accessible DOM component builders.

import { GLOSSARY } from './pedagogy.js';

// ---------------------------------------------------------------------------
// Formatters (all return an em dash for missing/non-finite input)
// ---------------------------------------------------------------------------
export function fmtPct(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

export function fmtUsd(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtBps(value, digits = 1, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)} bps`;
}

export function fmtNum(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtDateTime(t, timeframe = '1h') {
  if (!Number.isFinite(t)) return '—';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (timeframe === '1d') return date;
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

export function debounce(fn, wait = 80) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}

// ---------------------------------------------------------------------------
// Terminology tooltip buttons + rich text
// ---------------------------------------------------------------------------
export function termButton(term, label = term) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'term';
  btn.dataset.term = term;
  btn.textContent = label;
  if (GLOSSARY[term]) btn.setAttribute('aria-label', `${label}：${GLOSSARY[term]}`);
  return btn;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Turn plain text into a fragment wrapping glossary terms in `.term` buttons. */
export function richText(text) {
  const frag = document.createDocumentFragment();
  const source = String(text ?? '');
  if (!source) return frag;
  const terms = Object.keys(GLOSSARY).sort((a, b) => b.length - a.length);
  if (terms.length === 0) {
    frag.appendChild(document.createTextNode(source));
    return frag;
  }
  const re = new RegExp(terms.map(escapeRegExp).join('|'), 'g');
  let last = 0;
  let m;
  while ((m = re.exec(source)) !== null) {
    if (m.index > last) frag.appendChild(document.createTextNode(source.slice(last, m.index)));
    frag.appendChild(termButton(m[0]));
    last = m.index + m[0].length;
  }
  if (last < source.length) frag.appendChild(document.createTextNode(source.slice(last)));
  return frag;
}

let termPopover = null;
let termPopoverOwner = null;
let termPopoverBound = false;
let termFocusStamp = 0;

function ensureTermPopover() {
  if (termPopover) return termPopover;
  termPopover = document.createElement('div');
  termPopover.className = 'term-popover';
  termPopover.id = 'term-popover';
  termPopover.setAttribute('role', 'tooltip');
  termPopover.hidden = true;
  document.body.appendChild(termPopover);
  return termPopover;
}

function positionTermPopover(btn) {
  const pop = ensureTermPopover();
  const rect = btn.getBoundingClientRect();
  const margin = 10;
  pop.hidden = false;
  pop.style.left = '0px';
  pop.style.top = '0px';
  const popRect = pop.getBoundingClientRect();
  let left = rect.left + rect.width / 2 - popRect.width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - popRect.width - margin));
  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin) {
    top = rect.top - popRect.height - 8;
  }
  top = Math.max(margin, top);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function showTerm(btn) {
  const term = btn.dataset.term;
  if (!term || !GLOSSARY[term]) return;
  const pop = ensureTermPopover();
  termPopoverOwner = btn;
  pop.textContent = GLOSSARY[term];
  btn.setAttribute('aria-describedby', pop.id);
  positionTermPopover(btn);
}

function hideTerm(btn) {
  if (!termPopover) return;
  if (btn && termPopoverOwner && termPopoverOwner !== btn) return;
  if (termPopoverOwner) termPopoverOwner.removeAttribute('aria-describedby');
  termPopoverOwner = null;
  termPopover.hidden = true;
}

/** Install delegated hover/focus listeners for `.term` buttons (idempotent). */
export function initTermTooltips() {
  if (termPopoverBound || typeof document === 'undefined') return;
  termPopoverBound = true;
  ensureTermPopover();

  const closestTerm = (target) =>
    target && typeof target.closest === 'function' ? target.closest('.term') : null;

  document.addEventListener('mouseover', (e) => {
    const btn = closestTerm(e.target);
    if (btn) showTerm(btn);
  });
  document.addEventListener('mouseout', (e) => {
    const btn = closestTerm(e.target);
    if (!btn) return;
    const to = e.relatedTarget;
    if (to && btn.contains(to)) return;
    hideTerm(btn);
  });
  document.addEventListener('focusin', (e) => {
    const btn = closestTerm(e.target);
    if (btn) {
      termFocusStamp = Date.now();
      showTerm(btn);
    }
  });
  document.addEventListener('focusout', (e) => {
    const btn = closestTerm(e.target);
    if (btn) hideTerm(btn);
  });
  document.addEventListener('click', (e) => {
    const btn = closestTerm(e.target);
    if (!btn) {
      if (termPopover && !termPopover.hidden) hideTerm();
      return;
    }
    // A pointer click focuses the button right before `click`; keep it open in
    // that case, but let a second keyboard/touch activation toggle it closed.
    const isOpen = termPopoverOwner === btn && termPopover && !termPopover.hidden;
    if (isOpen && Date.now() - termFocusStamp > 250) {
      hideTerm(btn);
    } else {
      showTerm(btn);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTerm();
  });
  window.addEventListener('scroll', () => hideTerm(), true);
  window.addEventListener('resize', () => hideTerm());
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------
export function createBadge(text, tone = 'offline') {
  const span = document.createElement('span');
  span.className = `badge badge-${tone}`;
  span.textContent = text;
  return span;
}

export function createMetricCard({
  label,
  value,
  delta = null,
  deltaTone = 'neutral',
  sub = null,
  term = null,
}) {
  const card = document.createElement('div');
  card.className = 'metric-card';

  const labelEl = document.createElement('div');
  labelEl.className = 'metric-label';
  if (term && GLOSSARY[term]) {
    labelEl.appendChild(termButton(term, label));
  } else {
    labelEl.textContent = label;
  }
  card.appendChild(labelEl);

  const valueRow = document.createElement('div');
  valueRow.className = 'metric-value-row';
  const valueEl = document.createElement('div');
  valueEl.className = 'metric-value';
  valueEl.textContent = value ?? '—';
  valueRow.appendChild(valueEl);
  if (delta) {
    const pill = document.createElement('span');
    pill.className = `metric-delta tone-${deltaTone}`;
    pill.textContent = delta;
    valueRow.appendChild(pill);
  }
  card.appendChild(valueRow);

  if (sub) {
    const subEl = document.createElement('div');
    subEl.className = 'metric-sub';
    subEl.textContent = sub;
    card.appendChild(subEl);
  }
  return card;
}

export function createSliderRow({
  id,
  label,
  min,
  max,
  step = 1,
  value,
  format = (v) => fmtNum(v, 2),
  onInput = () => {},
  term = null,
  hint = null,
}) {
  const wrap = document.createElement('div');
  wrap.className = 'slider-row';

  const head = document.createElement('div');
  head.className = 'slider-head';
  const labelEl = document.createElement('label');
  labelEl.className = 'slider-label';
  labelEl.htmlFor = id;
  labelEl.textContent = label;
  if (term && GLOSSARY[term]) {
    // Keep the interactive term button outside the <label> so clicking it does
    // not forward focus to the range input.
    const labelWrap = document.createElement('span');
    labelWrap.className = 'slider-label-wrap';
    labelWrap.append(labelEl, termButton(term));
    head.appendChild(labelWrap);
  } else {
    head.appendChild(labelEl);
  }

  const readout = document.createElement('output');
  readout.className = 'slider-readout';
  readout.htmlFor = id;
  readout.textContent = format(Number(value));
  head.appendChild(readout);
  wrap.appendChild(head);

  const input = document.createElement('input');
  input.type = 'range';
  input.id = id;
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.setAttribute('aria-label', label);
  wrap.appendChild(input);

  if (hint) {
    const hintEl = document.createElement('div');
    hintEl.className = 'slider-hint';
    hintEl.textContent = hint;
    wrap.appendChild(hintEl);
  }

  const sync = () => {
    const v = Number(input.value);
    readout.textContent = format(v);
    input.setAttribute('aria-valuetext', readout.textContent);
  };
  input.addEventListener('input', () => {
    sync();
    onInput(Number(input.value));
  });
  sync();

  return {
    el: wrap,
    input,
    readout,
    getValue: () => Number(input.value),
    setValue: (v) => {
      input.value = String(v);
      sync();
    },
    setReadout: (text) => {
      readout.textContent = text;
    },
  };
}

export function createCallout({ tone = 'info', title = '', text = '', html = '' }) {
  const div = document.createElement('div');
  div.className = `callout callout-${tone}`;
  if (title) {
    const titleEl = document.createElement('div');
    titleEl.className = 'callout-title';
    titleEl.textContent = title;
    div.appendChild(titleEl);
  }
  const body = document.createElement('div');
  body.className = 'callout-body';
  if (html) {
    body.innerHTML = html;
  } else {
    body.appendChild(richText(text));
  }
  div.appendChild(body);
  return div;
}

export function renderCallouts(container, callouts) {
  if (!container) return;
  container.innerHTML = '';
  for (const c of callouts || []) container.appendChild(createCallout(c));
}

export function createTable({ columns, rows, caption = null, emptyText = '暂无数据' }) {
  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  const table = document.createElement('table');
  table.className = 'data-table';
  if (caption) {
    const cap = document.createElement('caption');
    cap.className = 'table-caption';
    cap.textContent = caption;
    table.appendChild(cap);
  }

  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  for (const col of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = col.label;
    if (col.align === 'right') th.className = 'num';
    else if (col.align === 'center') th.className = 'center';
    trHead.appendChild(th);
  }
  thead.appendChild(trHead);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  if (!rows || rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = columns.length;
    td.className = 'table-empty';
    td.textContent = emptyText;
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    rows.forEach((row, idx) => {
      const tr = document.createElement('tr');
      if (row && row._tone) tr.className = `row-${row._tone}`;
      columns.forEach((col) => {
        const td = document.createElement('td');
        if (col.align === 'right') td.className = 'num';
        else if (col.align === 'center') td.className = 'center';
        if (col.mono) td.classList.add('mono');
        const raw = Array.isArray(row) ? row[columns.indexOf(col)] : row?.[col.key];
        if (col.render) {
          const rendered = col.render(row, idx);
          if (rendered instanceof Node) td.appendChild(rendered);
          else if (col.html) td.innerHTML = String(rendered ?? '');
          else td.textContent = String(rendered ?? '—');
        } else if (typeof Node !== 'undefined' && raw instanceof Node) {
          td.appendChild(raw);
        } else {
          td.textContent = raw === null || raw === undefined || raw === '' ? '—' : String(raw);
        }
        if (col.cellClass) td.classList.add(...col.cellClass(row, idx));
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

export function createSegmented({ options, value, onChange = () => {}, ariaLabel = '' }) {
  const wrap = document.createElement('div');
  wrap.className = 'segmented';
  wrap.setAttribute('role', 'group');
  if (ariaLabel) wrap.setAttribute('aria-label', ariaLabel);
  const buttons = [];

  const select = (v, notify = true) => {
    for (const b of buttons) {
      const active = b.dataset.value === String(v);
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (notify) onChange(v);
  };

  options.forEach((opt, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    btn.dataset.value = String(opt.value);
    btn.textContent = opt.label;
    btn.setAttribute('aria-pressed', String(opt.value) === String(value) ? 'true' : 'false');
    if (String(opt.value) === String(value)) btn.classList.add('is-active');
    btn.addEventListener('click', () => select(opt.value));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const next = buttons[(idx + dir + buttons.length) % buttons.length];
      next.focus();
      select(next.dataset.value);
    });
    buttons.push(btn);
    wrap.appendChild(btn);
  });

  return {
    el: wrap,
    setValue: (v) => select(v, false),
    getValue: () => buttons.find((b) => b.classList.contains('is-active'))?.dataset.value ?? String(value),
  };
}

export function createSwitch({ id, label, checked = false, onChange = () => {}, term = null }) {
  const labelEl = document.createElement('label');
  labelEl.className = 'switch-row';
  labelEl.htmlFor = id;
  const wrapEl = document.createElement('span');
  wrapEl.className = 'switch-row-wrap';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id;
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));

  const track = document.createElement('span');
  track.className = 'switch-track';
  track.setAttribute('aria-hidden', 'true');
  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  track.appendChild(thumb);

  const text = document.createElement('span');
  text.className = 'switch-label';
  text.textContent = label;

  labelEl.appendChild(input);
  labelEl.appendChild(track);
  labelEl.appendChild(text);
  wrapEl.appendChild(labelEl);
  if (term && GLOSSARY[term]) wrapEl.appendChild(termButton(term));

  return {
    el: wrapEl,
    input,
    getChecked: () => input.checked,
    setChecked: (v) => {
      input.checked = Boolean(v);
    },
  };
}

export function showToast(message, tone = 'info') {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'toast-root';
    document.body.appendChild(root);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  root.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 260);
  }, 3200);
}

export function createEmptyState(text = '暂无数据 — 已切换至内置教学样本') {
  const div = document.createElement('div');
  div.className = 'empty-state';
  div.textContent = text;
  return div;
}
