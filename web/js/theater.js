// QuantAtelier — Trade Replay Theater: progressive candlestick replay of real
// simulator output (postSimulate offline/connected) with synchronized equity.

import { postSimulate, getDataset } from './bridge.js';
import {
  getProfile,
  subscribeProfile,
  recordSimRun,
  recordReplayDone,
} from './profile.js';
import { createSegmented } from './ui.js';

const DATASET_ID = 'BTCUSDT_1h';
const INITIAL_CAPITAL = 10000;
const VIEW_BARS = 80;
const ANIM_MS = 900;
const SPEEDS = { 1: 2.5, 2: 5, 4: 10, 8: 20 };

const PRESETS = [
  {
    id: 'dual_ma',
    label: '双均线 CTA',
    strategy: 'dual_ma',
    params: { fast: 20, slow: 50, cooldown_bars: 0 },
    stage: 2,
    indicatorLegend: 'MA 20 / MA 50',
  },
  {
    id: 'bollinger',
    label: '布林带',
    strategy: 'bollinger',
    params: { window: 20, std_mult: 2.0, stop_loss_pct: 5.0 },
    stage: 2,
    indicatorLegend: 'BOLL 20 / 2σ',
  },
  {
    id: 'dca',
    label: '定投',
    strategy: 'dca',
    params: { interval_bars: 24, amount_per_buy: 100 },
    stage: 1,
    indicatorLegend: '定投买点',
  },
];

const COLORS = {
  surface: '#FFFFFF',
  border: '#D9DDD6',
  grid: '#E4E7E1',
  text: '#161A1D',
  muted: '#5C6670',
  accent: '#1C5D99',
  up: '#157F56',
  down: '#C73E3A',
  warn: '#B86B14',
  benchmark: '#6E7781',
};

const FONT_MONO = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const FONT_SANS =
  '13px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

let theaterSeq = 0;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(t) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtPrice(value) {
  if (!Number.isFinite(value)) return '—';
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtUsd(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function fmtSignedUsd(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function fmtNum(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtPct(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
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
  if (abs >= 1e6) return `${v < 0 ? '-' : ''}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 10000) return `${v < 0 ? '-' : ''}$${(abs / 1000).toFixed(1)}k`;
  return `${v < 0 ? '-' : ''}$${abs.toFixed(0)}`;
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
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1, ticks: [0, 1] };
  }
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

function measureCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxW = Math.round(rect.width * dpr);
  const pxH = Math.round(rect.height * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  return { ctx, w: rect.width, h: rect.height };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawFrameMessage(ctx, w, h, message) {
  ctx.save();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(10.5, 10.5, Math.max(1, w - 21), Math.max(1, h - 21));
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.muted;
  ctx.font = FONT_SANS;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const maxWidth = Math.max(10, w - 36);
  const text = String(message || '');
  const approx = Math.max(1, Math.ceil((ctx.measureText(text).width || 1) / maxWidth));
  if (approx <= 1) {
    ctx.fillText(text, w / 2, h / 2, maxWidth);
  } else {
    const charsPerLine = Math.max(8, Math.floor(text.length / approx) + 1);
    const lines = [];
    for (let i = 0; i < text.length; i += charsPerLine) {
      lines.push(text.slice(i, i + charsPerLine));
    }
    const lineH = 18;
    const startY = h / 2 - ((lines.length - 1) * lineH) / 2;
    lines.forEach((line, i) => ctx.fillText(line, w / 2, startY + i * lineH, maxWidth));
  }
  ctx.restore();
}

function drawGridAndAxes(ctx, plot, scale, formatY) {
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
    ctx.fillText(formatY(tick), plot.x + plot.w + 8, y);
  }
  ctx.restore();
}

function drawPlotFrame(ctx, plot) {
  ctx.save();
  ctx.strokeStyle = COLORS.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plot.x + 0.5, plot.y);
  ctx.lineTo(plot.x + 0.5, plot.y + plot.h + 0.5);
  ctx.lineTo(plot.x + plot.w, plot.y + plot.h + 0.5);
  ctx.stroke();
  ctx.restore();
}

function drawXAxis(ctx, plot, labels) {
  if (!labels.length) return;
  // Drop labels that would collide horizontally (e.g. the first few bars of a
  // replay sit inside a single slot at the left edge before the viewport fills).
  const minGap = 92;
  const kept = [];
  for (const item of labels) {
    const x = clamp(item.x, plot.x, plot.x + plot.w);
    if (kept.length === 0 || x - kept[kept.length - 1].x >= minGap) {
      kept.push({ x, label: item.label });
    } else if (item.x + minGap > plot.x + plot.w) {
      kept[kept.length - 1] = { x, label: item.label };
    }
  }
  if (!kept.length) return;
  ctx.save();
  ctx.font = FONT_MONO;
  ctx.fillStyle = COLORS.muted;
  ctx.textBaseline = 'top';
  kept.forEach((item, idx) => {
    let align = 'center';
    if (kept.length > 1 && idx === 0) align = 'left';
    if (kept.length > 1 && idx === kept.length - 1) align = 'right';
    ctx.textAlign = align;
    ctx.fillText(item.label, item.x, plot.y + plot.h + 8);
  });
  ctx.restore();
}

function drawCandle(ctx, x, open, high, low, close, bodyW, yFor) {
  const up = close >= open;
  const color = up ? COLORS.up : COLORS.down;
  const yH = yFor(high);
  const yL = yFor(low);
  const yO = yFor(open);
  const yC = yFor(close);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, yH);
  ctx.lineTo(Math.round(x) + 0.5, yL);
  ctx.stroke();
  const top = Math.min(yO, yC);
  const height = Math.max(1, Math.abs(yO - yC));
  const bw = Math.max(1, Math.min(11, bodyW));
  ctx.fillRect(
    Math.round(x - bw / 2),
    Math.round(top),
    Math.max(1, Math.round(bw)),
    Math.max(1, Math.round(height)),
  );
}

function drawPulseRing(ctx, x, y, radius, alpha, color) {
  if (alpha <= 0 || radius <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawTag(ctx, text, x, y, color, plot = null) {
  ctx.save();
  ctx.font = FONT_MONO;
  const tw = ctx.measureText(text).width;
  const padX = 5;
  const w = tw + padX * 2;
  const h = 16;
  const minLeft = plot ? plot.x + 4 : 4;
  const maxLeft = plot ? Math.max(minLeft, plot.x + plot.w - w - 4) : Number.MAX_SAFE_INTEGER;
  const left = clamp(x - w / 2, minLeft, maxLeft);
  const minTop = plot ? plot.y + 4 : 2;
  const maxTop = plot ? Math.max(minTop, plot.y + plot.h - h - 4) : Number.MAX_SAFE_INTEGER;
  const top = clamp(y, minTop, maxTop);
  drawRoundedRect(ctx, left, top, w, h, 3);
  ctx.fillStyle = COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, top + h / 2 + 0.5);
  ctx.restore();
}

function drawAnnotation(ctx, text, x, y, alpha, plot = null) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = FONT_MONO;
  const tw = ctx.measureText(text).width;
  const padX = 6;
  const w = tw + padX * 2;
  const h = 18;
  const minLeft = plot ? plot.x + 4 : 4;
  const maxLeft = plot ? Math.max(minLeft, plot.x + plot.w - w - 4) : Number.MAX_SAFE_INTEGER;
  const left = clamp(x - w / 2, minLeft, maxLeft);
  const minTop = plot ? plot.y + 4 : 0;
  const maxTop = plot ? Math.max(minTop, plot.y + plot.h - h - 4) : Number.MAX_SAFE_INTEGER;
  const top = clamp(y - h, minTop, maxTop);
  drawRoundedRect(ctx, left, top, w, h, 4);
  ctx.fillStyle = '#161A1D';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, top + h / 2 + 0.5);
  ctx.restore();
}

function buildFillKey(fill, order) {
  return `${fill.index}-${fill.side}-${order}`;
}

export function createTheater(options = {}) {
  const datasetId = options.datasetId || DATASET_ID;
  const uid = ++theaterSeq;
  const el = document.createElement('div');
  el.className = 'theater';
  el.setAttribute('aria-label', '交易回放剧场');
  el.dataset.state = 'idle';
  el.dataset.preset = options.initialPreset || 'dual_ma';

  // ---- Head: presets + HUD ----
  const head = document.createElement('div');
  head.className = 'theater-head';

  const presetWrap = document.createElement('div');
  presetWrap.className = 'theater-presets-wrap';
  const presetLabel = document.createElement('span');
  presetLabel.className = 'theater-section-label';
  presetLabel.textContent = '回放预设 · BTCUSDT_1h';
  const presetGroup = document.createElement('div');
  presetGroup.className = 'segmented theater-presets';
  presetGroup.setAttribute('role', 'group');
  presetGroup.setAttribute('aria-label', '回放策略预设');
  const presetButtons = new Map();
  for (const preset of PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    btn.dataset.preset = preset.id;
    btn.textContent = preset.label;
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      if (state.presetId === preset.id && !state.loading) {
        // Clicking the active preset replays it from the start.
        resetReplay({ autoPlay: false });
        return;
      }
      loadPreset(preset.id, { countRun: true });
    });
    presetButtons.set(preset.id, btn);
    presetGroup.appendChild(btn);
  }
  presetWrap.append(presetLabel, presetGroup);
  head.appendChild(presetWrap);

  const hud = document.createElement('div');
  hud.className = 'theater-hud';
  const hudDefs = [
    ['bar', 'K线 i/N'],
    ['equity', '当前净值'],
    ['fees', '累计费用'],
    ['position', '当前持仓 / 浮盈'],
  ];
  const hudValues = {};
  for (const [key, label] of hudDefs) {
    const item = document.createElement('div');
    item.className = 'hud-item';
    const lab = document.createElement('span');
    lab.className = 'hud-label';
    lab.textContent = label;
    const val = document.createElement('span');
    val.className = 'hud-value';
    val.textContent = '—';
    item.append(lab, val);
    hud.appendChild(item);
    hudValues[key] = val;
  }
  head.appendChild(hud);

  // ---- Stage: two canvases ----
  const stage = document.createElement('div');
  stage.className = 'theater-stage';
  const priceWrap = document.createElement('div');
  priceWrap.className = 'chart-wrap theater-price-wrap';
  const priceCanvas = document.createElement('canvas');
  priceCanvas.className = 'chart-canvas theater-price-canvas';
  priceCanvas.style.height = '260px';
  priceCanvas.setAttribute('aria-label', `${uid} 价格与信号回放`);
  priceWrap.appendChild(priceCanvas);
  const equityWrap = document.createElement('div');
  equityWrap.className = 'chart-wrap theater-equity-wrap';
  const equityCanvas = document.createElement('canvas');
  equityCanvas.className = 'chart-canvas theater-equity-canvas';
  equityCanvas.style.height = '110px';
  equityCanvas.setAttribute('aria-label', '同步权益曲线回放');
  equityWrap.appendChild(equityCanvas);
  stage.append(priceWrap, equityWrap);

  // ---- Narrator ----
  const narrator = document.createElement('div');
  narrator.className = 'theater-narrator';
  narrator.setAttribute('role', 'status');
  narrator.setAttribute('aria-live', 'polite');
  narrator.dataset.tone = 'info';
  const narratorDot = document.createElement('span');
  narratorDot.className = 'narrator-dot';
  narratorDot.setAttribute('aria-hidden', 'true');
  const narratorText = document.createElement('span');
  narratorText.className = 'narrator-text';
  narratorText.textContent = '准备回放…';
  narrator.append(narratorDot, narratorText);

  // ---- Controls ----
  const controls = document.createElement('div');
  controls.className = 'theater-controls';
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'btn btn-primary btn-sm theater-play';
  playBtn.textContent = '播放';
  playBtn.setAttribute('aria-label', '播放交易回放');

  const stepBackBtn = document.createElement('button');
  stepBackBtn.type = 'button';
  stepBackBtn.className = 'btn btn-secondary btn-sm theater-step';
  stepBackBtn.textContent = '−1';
  stepBackBtn.setAttribute('aria-label', '后退一根 K 线');
  stepBackBtn.title = '后退一根 K 线';

  const stepFwdBtn = document.createElement('button');
  stepFwdBtn.type = 'button';
  stepFwdBtn.className = 'btn btn-secondary btn-sm theater-step';
  stepFwdBtn.textContent = '+1';
  stepFwdBtn.setAttribute('aria-label', '前进一根 K 线');
  stepFwdBtn.title = '前进一根 K 线';

  const speedSeg = createSegmented({
    options: [
      { value: '1', label: '1x' },
      { value: '2', label: '2x' },
      { value: '4', label: '4x' },
      { value: '8', label: '8x' },
    ],
    value: '1',
    ariaLabel: '回放速度',
    onChange: (value) => {
      state.speed = Number(value) || 1;
    },
  });
  speedSeg.el.classList.add('theater-speed');

  const scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.className = 'theater-scrub';
  scrub.min = '0';
  scrub.max = '0';
  scrub.step = '1';
  scrub.value = '0';
  scrub.setAttribute('aria-label', '回放进度');
  scrub.addEventListener('input', () => {
    if (!state.n || state.loading) return;
    stopLoop();
    const v = Math.round(Number(scrub.value));
    const last = state.n - 1;
    state.progress = v >= last ? state.n : v + 1 - 1e-6;
    state.dataState = 'paused';
    state.endedCounted = true; // manual scrubbing never counts as a completed replay
    const now = performance.now();
    syncTriggers(now);
    narrateForPosition();
    render(now);
    updateUI();
    ensureOverlayLoop();
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn-secondary btn-sm theater-reset';
  resetBtn.textContent = '重置';
  resetBtn.setAttribute('aria-label', '回到回放起点');
  resetBtn.title = '回到起点';
  resetBtn.addEventListener('click', () => resetReplay({ autoPlay: false }));

  controls.append(
    playBtn,
    stepBackBtn,
    stepFwdBtn,
    speedSeg.el,
    scrub,
    resetBtn,
  );

  el.append(head, stage, narrator, controls);

  const state = {
    presetId: PRESETS.some((p) => p.id === options.initialPreset)
      ? options.initialPreset
      : 'dual_ma',
    dataState: 'idle',
    loading: true,
    visible: true,
    progress: 0,
    speed: 1,
    n: 0,
    bars: [],
    dataset: null,
    result: null,
    fills: [],
    fillEvents: new Map(),
    signalEvents: new Map(),
    tradeByExitT: new Map(),
    indicators: [],
    equityValues: [],
    times: [],
    triggeredFills: new Set(),
    triggeredSignals: new Set(),
    animations: [],
    rafId: 0,
    overlayRafId: 0,
    prevTs: null,
    loadSeq: 0,
    endedCounted: false,
    reducedMotion: false,
    lastNarratorToken: '',
    lastNarratorText: '',
    message: '正在载入交易回放…',
    modelMessage: '正在载入交易回放…',
    lastHud: {},
    riskKey: '',
  };

  let resizeObserver = null;
  let mediaQuery = null;

  function presetById(id) {
    return PRESETS.find((p) => p.id === id) || PRESETS[0];
  }

  function profileRisk() {
    return getProfile().risk;
  }

  function setControlsDisabled(disabled) {
    const nodes = controls.querySelectorAll('button, input');
    for (const node of nodes) {
      node.disabled = disabled;
    }
  }

  function syncPresetButtons() {
    for (const preset of PRESETS) {
      const btn = presetButtons.get(preset.id);
      if (!btn) continue;
      const active = preset.id === state.presetId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    el.dataset.preset = state.presetId;
    if (typeof options.onPresetChange === 'function') {
      try {
        options.onPresetChange(presetById(state.presetId));
      } catch {
        /* callback errors must not break theater */
      }
    }
  }

  function setNarrator(tone, text) {
    if (!narrator || !narratorText) return;
    if (text === state.lastNarratorText) return;
    state.lastNarratorText = text;
    narrator.hidden = false;
    narrator.dataset.tone = tone || 'info';
    narratorText.textContent = text;
  }

  function clearNarrator() {
    narrator.hidden = true;
    state.lastNarratorToken = '';
    state.lastNarratorText = '';
  }

  function dataReady() {
    return Boolean(state.result && state.n >= 2 && !state.loading);
  }

  function barInfo(progress = state.progress) {
    const n = state.n;
    if (n <= 0) return { idx: 0, subP: 0 };
    if (progress >= n) return { idx: n - 1, subP: 1 };
    const p = Math.max(0, progress);
    const idx = clamp(Math.floor(p), 0, n - 1);
    const subP = clamp(p - idx, 0, 1);
    return { idx, subP };
  }

  function interpolatedClose(idx, subP) {
    const bar = state.bars[idx];
    if (!bar) return 0;
    const open = bar[1];
    const close = bar[4];
    if (state.reducedMotion) {
      const e = subP >= 0.999 ? 1 : 0;
      return open + (close - open) * e;
    }
    return open + (close - open) * easeOutCubic(subP);
  }

  function currentEquity(idx, subP) {
    const arr = state.equityValues;
    if (!arr.length) return state.result?.initial_capital ?? INITIAL_CAPITAL;
    const i = clamp(idx, 0, arr.length - 1);
    const target = Number.isFinite(arr[i]) ? arr[i] : arr[0];
    if (i === 0) return target;
    const prev = Number.isFinite(arr[i - 1]) ? arr[i - 1] : arr[0];
    const e = state.reducedMotion
      ? subP >= 0.999
        ? 1
        : 0
      : easeOutCubic(subP);
    return prev + (target - prev) * e;
  }

  function feesUpTo(activeIdx) {
    let total = 0;
    for (const fill of state.fills) {
      if (fill.index <= activeIdx && Number.isFinite(fill.fee)) total += fill.fee;
    }
    return total;
  }

  function positionAt(activeIdx, currentPrice) {
    let qty = 0;
    let cost = 0;
    for (const fill of state.fills) {
      if (fill.index > activeIdx) break;
      if (fill.side === 'buy') {
        qty += fill.qty;
        cost += fill.qty * fill.price + (fill.fee || 0);
      } else if (fill.side === 'sell') {
        const prevQty = qty;
        qty = Math.max(0, qty - fill.qty);
        if (prevQty > 0) cost *= qty / prevQty;
      }
    }
    if (qty > 1e-10) {
      const unrealized = qty * currentPrice - cost;
      return { qty, unrealized, hasPosition: true };
    }
    return { qty: 0, unrealized: 0, hasPosition: false };
  }

  function updateHud() {
    if (!dataReady()) {
      const blank = {
        bar: '—',
        equity: '—',
        fees: '—',
        position: '—',
      };
      for (const [key, value] of Object.entries(blank)) {
        if (state.lastHud[key] !== value) {
          hudValues[key].textContent = value;
          state.lastHud[key] = value;
        }
      }
      return;
    }
    const { idx, subP } = barInfo();
    const curEq = currentEquity(idx, subP);
    const fees = feesUpTo(idx);
    const price = interpolatedClose(idx, subP);
    const pos = positionAt(idx, price);
    const next = {
      bar: `${idx + 1} / ${state.n}`,
      equity: fmtUsd(curEq, 2),
      fees: fmtUsd(fees, 2),
      position: pos.hasPosition
        ? `多 ${fmtNum(pos.qty, 4)} · ${fmtSignedUsd(pos.unrealized)}`
        : '空仓',
    };
    for (const [key, value] of Object.entries(next)) {
      if (state.lastHud[key] !== value) {
        hudValues[key].textContent = value;
        state.lastHud[key] = value;
      }
    }
  }

  function updateUI() {
    el.dataset.state = state.dataState;
    updateHud();
    const blocked = state.loading || state.dataState === 'empty' || state.dataState === 'error';
    setControlsDisabled(blocked);
    if (blocked) {
      playBtn.textContent = '播放';
      return;
    }
    if (state.dataState === 'playing') {
      playBtn.textContent = '暂停';
      playBtn.setAttribute('aria-label', '暂停交易回放');
    } else if (state.dataState === 'ended') {
      playBtn.textContent = '重播';
      playBtn.setAttribute('aria-label', '从头重播交易回放');
    } else {
      playBtn.textContent = '播放';
      playBtn.setAttribute('aria-label', '播放交易回放');
    }
    const max = Math.max(0, state.n - 1);
    scrub.max = String(max);
    const { idx } = barInfo();
    if (document.activeElement !== scrub || state.dataState !== 'paused') {
      if (scrub.value !== String(idx)) scrub.value = String(idx);
    }
  }

  function syncTriggers(now) {
    if (state.reducedMotion) {
      state.animations = [];
      return;
    }
    const { idx } = barInfo();
    // Drop triggers/animations that belong to bars ahead of the current frame
    // (e.g. after stepping or scrubbing backward).
    for (const fill of state.fills) {
      if (fill.index > idx) {
        state.triggeredFills.delete(fill.key);
      }
    }
    for (const sigIdx of state.signalEvents.keys()) {
      if (sigIdx > idx) state.triggeredSignals.delete(sigIdx);
    }
    if (state.animations.length) {
      state.animations = state.animations.filter((a) => {
        const isCurrent = a.index <= idx;
        const isFresh = now - a.start <= ANIM_MS;
        return isCurrent && isFresh;
      });
    }
    // Signal bar T pulses as soon as the playhead enters T (before the T+1 fill).
    for (const [sigIdx, fill] of state.signalEvents.entries()) {
      if (sigIdx > idx) continue;
      if (state.triggeredSignals.has(sigIdx)) continue;
      state.triggeredSignals.add(sigIdx);
      state.animations.push({ kind: 'signal', sigIdx, fill, index: sigIdx, start: now });
    }
    for (const fill of state.fills) {
      if (fill.index > idx) break;
      if (state.triggeredFills.has(fill.key)) continue;
      state.triggeredFills.add(fill.key);
      state.animations.push({ kind: 'fill', fill, index: fill.index, start: now });
    }
    if (state.animations.length > 8) {
      state.animations = state.animations.slice(-8);
    }
  }

  function narrateFill(fill) {
    const slip = state.result?.slippage_bps ?? 0;
    if (fill.side === 'sell') {
      const trade = state.tradeByExitT.get(fill.t);
      const net = trade && Number.isFinite(trade.net_pnl) ? trade.net_pnl : 0;
      setNarrator(
        'down',
        `平仓成交 (T+1)：卖出 @ ${fmtPrice(fill.price)}，净盈亏 ${fmtSignedUsd(
          net,
        )}，手续费 ${fmtUsd(fill.fee)}。`,
      );
    } else {
      setNarrator(
        'up',
        `开盘成交 (T+1)：买入 ${fmtNum(fill.qty, 4)} @ ${fmtPrice(fill.price)}，手续费 ${fmtUsd(
          fill.fee,
        )}（含 ${slip} bps 滑点）。`,
      );
    }
  }

  function endCaption() {
    const m = state.result?.metrics;
    if (!m) return '回放结束。';
    return `回放结束：终值 ${fmtUsd(m.final_equity)}，总收益 ${fmtPct(
      m.total_return_pct,
      2,
      true,
    )}，最大回撤 ${fmtPct(m.max_drawdown_pct, 2)}，费率拖累 ${fmtPct(
      m.fee_drag_pct,
      2,
    )}。`;
  }

  function narrateForPosition() {
    if (!dataReady()) return;
    if (state.progress >= state.n) {
      const token = 'end';
      if (state.lastNarratorToken === token) return;
      state.lastNarratorToken = token;
      setNarrator('info', endCaption());
      return;
    }
    const { idx } = barInfo();
    const token = `bar:${idx}`;
    if (state.lastNarratorToken === token) return;
    state.lastNarratorToken = token;

    const fillsHere = state.fillEvents.get(idx);
    if (fillsHere && fillsHere.length) {
      narrateFill(fillsHere[fillsHere.length - 1]);
      return;
    }
    if (state.signalEvents.has(idx)) {
      setNarrator(
        'info',
        '信号触发 (T 收盘)：条件满足，挂单将在下一根 K 线开盘执行（防未来函数）。',
      );
      return;
    }
    const bar = state.bars[idx];
    if (!bar) return;
    setNarrator(
      'info',
      `第 ${idx + 1}/${state.n} 根 K 线 · 收盘 ${fmtPrice(bar[4])} · 观察价格与指标演变…`,
    );
  }

  // ------------------------------------------------------------------
  // Canvas drawing
  // ------------------------------------------------------------------
  function displayMessage() {
    if (state.dataState === 'error') return state.modelMessage || '回放加载失败';
    if (state.dataState === 'empty') return state.modelMessage || '暂无回放数据';
    return state.message || '正在载入交易回放…';
  }

  function drawPriceFrame(now) {
    const surface = measureCanvas(priceCanvas);
    if (!surface) return;
    const { ctx, w, h } = surface;
    if (!dataReady() || state.dataState === 'empty' || state.dataState === 'error') {
      drawFrameMessage(ctx, w, h, displayMessage());
      return;
    }
    const plot = {
      x: 10,
      y: 12,
      w: Math.max(1, w - 10 - 62),
      h: Math.max(1, h - 12 - 24),
    };
    const bars = state.bars;
    const n = state.n;
    const preset = presetById(state.presetId);
    const timeframe = state.dataset?.timeframe || '1h';
    const { idx: activeIdx, subP } = barInfo();

    const start = Math.max(0, activeIdx - (VIEW_BARS - 1));
    const end = activeIdx;
    const slotW = plot.w / VIEW_BARS;
    const xFor = (i) => plot.x + (i - start + 0.5) * slotW;
    const bodyW = Math.max(1, Math.min(10, slotW * 0.62));

    const values = [];
    for (let i = start; i <= end; i += 1) {
      const bar = bars[i];
      if (bar) values.push(bar[2], bar[3]);
    }
    for (const ind of state.indicators) {
      for (let i = start; i <= end; i += 1) {
        const v = ind.values[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) values.push(v);
      }
    }
    const ext = finiteExtent(values) || { min: 0, max: 1 };
    const pad = (ext.max - ext.min) * 0.05;
    const scale = niceScale(ext.min - pad, ext.max + pad, 5);
    const yFor = (v) =>
      plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;

    drawGridAndAxes(ctx, plot, scale, axisPrice);
    const xLabels = [];
    if (end >= start) {
      const count = Math.min(4, end - start + 1);
      const seen = new Set();
      for (let k = 0; k < count; k += 1) {
        const idx = count === 1 ? start : Math.round(start + (k * (end - start)) / (count - 1));
        if (seen.has(idx)) continue;
        seen.add(idx);
        xLabels.push({ x: xFor(idx), label: axisTime(bars[idx][0], timeframe) });
      }
      xLabels.sort((a, b) => a.x - b.x);
    }
    drawXAxis(ctx, plot, xLabels);
    drawPlotFrame(ctx, plot);

    // Indicator lines
    for (const ind of state.indicators) {
      ctx.save();
      ctx.strokeStyle = ind.color || COLORS.accent;
      ctx.lineWidth = ind.width || 1.5;
      ctx.setLineDash(ind.dash || []);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = start; i <= end; i += 1) {
        const v = ind.values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = xFor(i);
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

    // Candles: completed bars plus interpolated active bar.
    for (let i = start; i <= end; i += 1) {
      const bar = bars[i];
      if (!bar) continue;
      const x = xFor(i);
      if (i < activeIdx) {
        drawCandle(ctx, x, bar[1], bar[2], bar[3], bar[4], bodyW, yFor);
      } else {
        const e = state.reducedMotion
          ? subP >= 0.999
            ? 1
            : 0
          : easeOutCubic(subP);
        const open = bar[1];
        const curHigh = open + (bar[2] - open) * e;
        const curLow = open + (bar[3] - open) * e;
        const curClose = open + (bar[4] - open) * e;
        drawCandle(ctx, x, open, curHigh, curLow, curClose, bodyW, yFor);
      }
    }

    // Persistent fill markers at T+1.
    for (const fill of state.fills) {
      if (fill.index < start || fill.index > end || fill.index > activeIdx) continue;
      const x = xFor(fill.index);
      const y = yFor(fill.price);
      const isSell = fill.side === 'sell';
      ctx.save();
      ctx.fillStyle = isSell ? COLORS.down : COLORS.up;
      if (isSell) {
        ctx.beginPath();
        ctx.moveTo(x - 4.5, y - 13);
        ctx.lineTo(x + 4.5, y - 13);
        ctx.lineTo(x, y - 7);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(x, y + 7);
        ctx.lineTo(x - 4.5, y + 13);
        ctx.lineTo(x + 4.5, y + 13);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Animated pulses and floating fee/slippage annotations.
    if (!state.reducedMotion && state.animations.length) {
      const active = state.animations.filter((a) => now - a.start <= ANIM_MS);
      state.animations = active;
      for (const anim of active) {
        const t = clamp((now - anim.start) / ANIM_MS, 0, 1);
        if (anim.kind === 'signal') {
          const sigIdx = anim.sigIdx;
          if (sigIdx >= start && sigIdx <= end) {
            const sigBar = bars[sigIdx];
            if (sigBar) {
              const sx = xFor(sigIdx);
              const sy = yFor(sigBar[4]);
              drawPulseRing(ctx, sx, sy, 4 + 12 * t, 0.9 * (1 - t), COLORS.accent);
              drawTag(ctx, '信号 T', sx, sy - 22, COLORS.accent, plot);
            }
          }
          continue;
        }
        const fill = anim.fill;
        if (fill.index >= start && fill.index <= end) {
          const fx = xFor(fill.index);
          const fy = yFor(fill.price);
          const ringColor = fill.side === 'sell' ? COLORS.down : COLORS.up;
          drawPulseRing(ctx, fx, fy, 4 + 12 * t, 0.9 * (1 - t), ringColor);
          const slip = state.result?.slippage_bps ?? 0;
          drawAnnotation(
            ctx,
            `-费 ${fmtUsd(fill.fee)} · 滑点 ${slip} bps`,
            fx,
            fy - 14 - 22 * t,
            1 - t,
            plot,
          );
        }
      }
    }

    // Bottom-left compact indicator/status label.
    ctx.save();
    ctx.font = FONT_MONO;
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${preset.label} · ${preset.indicatorLegend}`, plot.x + 4, plot.y + 4);
    ctx.restore();
  }

  function drawEquityFrame(now) {
    const surface = measureCanvas(equityCanvas);
    if (!surface) return;
    const { ctx, w, h } = surface;
    if (!dataReady() || state.dataState === 'empty' || state.dataState === 'error') {
      drawFrameMessage(ctx, w, h, displayMessage());
      return;
    }
    const plot = {
      x: 10,
      y: 10,
      w: Math.max(1, w - 10 - 62),
      h: Math.max(1, h - 10 - 22),
    };
    const arr = state.equityValues;
    const n = state.n;
    const baseline = state.result.initial_capital;
    const timeframe = state.dataset?.timeframe || '1h';
    const values = arr.slice();
    values.push(baseline);
    const ext = finiteExtent(values) || { min: 0, max: 1 };
    const pad = (ext.max - ext.min) * 0.08;
    const scale = niceScale(ext.min - pad, ext.max + pad, 4);
    const yFor = (v) =>
      plot.y + plot.h - ((v - scale.min) / (scale.max - scale.min)) * plot.h;
    const xFor = (i) =>
      n > 1 ? plot.x + (i / (n - 1)) * plot.w : plot.x + plot.w / 2;

    drawGridAndAxes(ctx, plot, scale, axisUsd);
    const xLabels = [];
    if (state.times.length) {
      const picks = [0, Math.floor((n - 1) / 2), n - 1];
      const seen = new Set();
      picks.forEach((idx) => {
        if (idx < 0 || idx >= n || seen.has(idx)) return;
        seen.add(idx);
        xLabels.push({ x: xFor(idx), label: axisTime(state.times[idx], timeframe) });
      });
    }
    drawXAxis(ctx, plot, xLabels);
    drawPlotFrame(ctx, plot);

    // Baseline dashed line.
    if (Number.isFinite(baseline)) {
      const y = yFor(baseline);
      ctx.save();
      ctx.strokeStyle = COLORS.border;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(plot.x, y + 0.5);
      ctx.lineTo(plot.x + plot.w, y + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    const { idx: activeIdx, subP } = barInfo();
    const tipEq = currentEquity(activeIdx, subP);
    ctx.save();
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(xFor(0), yFor(arr[0]));
    for (let i = 1; i < activeIdx; i += 1) {
      ctx.lineTo(xFor(i), yFor(arr[i]));
    }
    ctx.lineTo(xFor(activeIdx), yFor(tipEq));
    ctx.stroke();
    ctx.restore();

    // Synced vertical playhead + tip dot.
    const px = xFor(activeIdx);
    ctx.save();
    ctx.strokeStyle = COLORS.accent;
    ctx.globalAlpha = 0.35;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, plot.y);
    ctx.lineTo(Math.round(px) + 0.5, plot.y + plot.h);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.fillStyle = COLORS.surface;
    ctx.strokeStyle = COLORS.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, yFor(tipEq), 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function render(now = performance.now()) {
    drawPriceFrame(now);
    drawEquityFrame(now);
    updateHud();
  }

  // ------------------------------------------------------------------
  // Playback loop
  // ------------------------------------------------------------------
  function shouldAnimate() {
    if (typeof document !== 'undefined' && document.hidden) return false;
    return state.visible;
  }

  function stopOverlayLoop() {
    if (state.overlayRafId) {
      cancelAnimationFrame(state.overlayRafId);
      state.overlayRafId = 0;
    }
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    stopOverlayLoop();
    state.prevTs = null;
  }

  function overlayFrame(now) {
    state.overlayRafId = 0;
    if (state.dataState === 'playing' || state.reducedMotion) return;
    if (!state.visible) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    syncTriggers(now);
    render(now);
    if (state.animations.length > 0) {
      state.overlayRafId = requestAnimationFrame(overlayFrame);
    }
  }

  function ensureOverlayLoop() {
    if (state.reducedMotion || state.dataState === 'playing') return;
    if (!state.visible) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (state.overlayRafId) return;
    if (state.animations.length === 0) return;
    state.overlayRafId = requestAnimationFrame(overlayFrame);
  }

  function frame(now) {
    state.rafId = 0;
    if (state.dataState !== 'playing') return;
    if (!shouldAnimate()) return;
    if (state.prevTs === null) state.prevTs = now;
    const dt = Math.min(Math.max(0, now - state.prevTs), 100);
    state.prevTs = now;
    const bps = SPEEDS[state.speed] || SPEEDS[1];
    state.progress += (dt / 1000) * bps;
    if (state.progress >= state.n) {
      state.progress = state.n;
      state.dataState = 'ended';
      if (!state.endedCounted) {
        state.endedCounted = true;
        recordReplayDone();
      }
      syncTriggers(now);
      narrateForPosition();
      render(now);
      updateUI();
      stopLoop();
      return;
    }
    syncTriggers(now);
    narrateForPosition();
    render(now);
    updateUI();
    state.rafId = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (state.rafId || state.dataState !== 'playing') return;
    if (!shouldAnimate()) return;
    state.prevTs = null;
    state.rafId = requestAnimationFrame(frame);
  }

  function play() {
    if (!dataReady() || state.dataState === 'empty' || state.dataState === 'error') return;
    if (state.dataState === 'playing') return;
    if (state.progress >= state.n) {
      state.progress = 0;
      state.triggeredFills.clear();
      state.triggeredSignals.clear();
      state.animations = [];
      state.lastNarratorToken = '';
    }
    stopOverlayLoop();
    state.endedCounted = false;
    state.dataState = 'playing';
    const now = performance.now();
    syncTriggers(now);
    narrateForPosition();
    render(now);
    updateUI();
    startLoop();
  }

  function pause() {
    if (state.dataState !== 'playing') return;
    stopLoop();
    state.dataState = 'paused';
    render(performance.now());
    updateUI();
  }

  function resetReplay({ autoPlay = false } = {}) {
    if (!dataReady()) return;
    stopLoop();
    state.progress = 0;
    state.endedCounted = false;
    state.triggeredFills.clear();
    state.triggeredSignals.clear();
    state.animations = [];
    state.lastNarratorToken = '';
    state.dataState = 'idle';
    const now = performance.now();
    narrateForPosition();
    render(now);
    updateUI();
    if (autoPlay) play();
  }

  function step(delta) {
    if (!dataReady()) return;
    stopLoop();
    const n = state.n;
    const { idx, subP } = barInfo();
    const complete = state.progress >= n || subP >= 0.999;
    let next = state.progress;
    if (delta > 0) {
      if (state.progress >= n) {
        next = n;
      } else if (!complete) {
        next = idx + 1 - 1e-6; // complete the active bar
      } else if (idx >= n - 1) {
        next = n; // complete the final bar
      } else {
        next = idx + 2 - 1e-6;
      }
    } else {
      if (state.progress <= 0) {
        next = 0;
      } else if (!complete) {
        next = idx === 0 ? 0 : idx - 1e-6; // previous completed bar
      } else if (idx <= 0) {
        next = 0;
      } else {
        next = idx - 1e-6;
      }
    }
    state.progress = clamp(next, 0, n);
    state.dataState = 'paused';
    state.endedCounted = true;
    const now = performance.now();
    syncTriggers(now);
    narrateForPosition();
    render(now);
    updateUI();
    ensureOverlayLoop();
  }

  // ------------------------------------------------------------------
  // Loading and data preparation
  // ------------------------------------------------------------------
  function resetLoadedData() {
    state.result = null;
    state.dataset = null;
    state.n = 0;
    state.bars = [];
    state.fills = [];
    state.fillEvents = new Map();
    state.signalEvents = new Map();
    state.tradeByExitT = new Map();
    state.indicators = [];
    state.equityValues = [];
    state.times = [];
    state.triggeredFills.clear();
    state.triggeredSignals.clear();
    state.animations = [];
    state.progress = 0;
    state.endedCounted = false;
    state.lastNarratorToken = '';
    state.lastNarratorText = '';
    state.lastHud = {};
  }

  function prepareResult(dataset, res, preset) {
    resetLoadedData();
    state.dataset = dataset;
    state.result = res;
    const bars = Array.isArray(dataset.bars) ? dataset.bars : [];
    state.bars = bars;
    state.n = bars.length;
    state.times = bars.map((b) => b[0]);
    state.equityValues = (res.equity || []).map((p) => p[1]);

    const timeIndex = new Map();
    bars.forEach((b, i) => timeIndex.set(b[0], i));

    const fills = [];
    (res.fills || []).forEach((f, order) => {
      if (!f || !Number.isFinite(f.price)) return;
      let index = timeIndex.has(f.t) ? timeIndex.get(f.t) : -1;
      if (index < 0) {
        // Fallback: nearest bar at or before fill time.
        let lo = 0;
        let hi = bars.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (bars[mid][0] <= f.t) {
            index = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
      }
      if (index < 1) return;
      const enriched = {
        ...f,
        index,
        key: buildFillKey({ index, side: f.side }, order),
      };
      fills.push(enriched);
      if (!state.fillEvents.has(index)) state.fillEvents.set(index, []);
      state.fillEvents.get(index).push(enriched);
      if (index > 0 && !state.signalEvents.has(index - 1)) {
        state.signalEvents.set(index - 1, enriched);
      }
    });
    fills.sort((a, b) => a.index - b.index || a.t - b.t);
    state.fills = fills;

    for (const trade of res.trades || []) {
      if (trade && Number.isFinite(trade.exit_t)) {
        state.tradeByExitT.set(trade.exit_t, trade);
      }
    }

    // Indicator series mapped onto bar indices.
    const ind = res.extras?.indicators || {};
    const mapSeries = (arr) => {
      const out = new Array(state.n).fill(null);
      if (!Array.isArray(arr)) return out;
      for (const point of arr) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const v = point[1];
        if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
        const idx = timeIndex.get(point[0]);
        if (idx !== undefined && idx >= 0 && idx < state.n) out[idx] = Number(v);
      }
      return out;
    };
    if (preset.strategy === 'dual_ma') {
      state.indicators = [
        { name: 'MA 快线', values: mapSeries(ind.ma_fast), color: COLORS.accent, width: 1.6 },
        { name: 'MA 慢线', values: mapSeries(ind.ma_slow), color: COLORS.warn, width: 1.6 },
      ];
    } else if (preset.strategy === 'bollinger') {
      state.indicators = [
        { name: '中轨', values: mapSeries(ind.mid), color: COLORS.accent, width: 1.5 },
        {
          name: '上轨',
          values: mapSeries(ind.upper),
          color: COLORS.benchmark,
          width: 1.1,
          dash: [4, 3],
        },
        {
          name: '下轨',
          values: mapSeries(ind.lower),
          color: COLORS.benchmark,
          width: 1.1,
          dash: [4, 3],
        },
      ];
    } else {
      state.indicators = [];
    }
  }

  function showEmpty(message, mode = 'empty') {
    stopLoop();
    resetLoadedData();
    state.loading = false;
    state.dataState = mode;
    state.modelMessage = message;
    el.dataset.state = mode;
    clearNarrator();
    updateUI();
    render(performance.now());
  }

  function showLoading(message) {
    stopLoop();
    resetLoadedData();
    state.loading = true;
    state.dataState = 'idle';
    state.message = message;
    el.dataset.state = 'idle';
    clearNarrator();
    updateUI();
    render(performance.now());
  }

  async function loadPreset(presetId, { countRun = true } = {}) {
    const preset = presetById(presetId);
    state.presetId = preset.id;
    syncPresetButtons();
    const seq = ++state.loadSeq;
    showLoading('正在载入交易回放…');

    const dataset = getDataset(datasetId);
    if (!dataset || !Array.isArray(dataset.bars) || dataset.bars.length < 2) {
      if (seq !== state.loadSeq) return;
      showEmpty('暂无可用回放数据 — 需要内置 BTCUSDT_1h 数据集（至少 2 根 K 线）', 'empty');
      return;
    }

    const risk = profileRisk();
    state.riskKey = `${risk.feeBps}-${risk.slipBps}`;
    const request = {
      strategy: preset.strategy,
      dataset_id: datasetId,
      params: { ...preset.params },
      initial_capital: INITIAL_CAPITAL,
      fee_bps: risk.feeBps,
      slippage_bps: risk.slipBps,
    };

    try {
      const res = await postSimulate(request);
      if (seq !== state.loadSeq) return;
      if (!res || !Array.isArray(res.equity) || res.equity.length < 2) {
        showEmpty('回放数据不足：模拟结果少于 2 根 K 线', 'empty');
        return;
      }
      prepareResult(dataset, res, preset);
      state.loading = false;
      state.endedCounted = false;
      if (state.reducedMotion) {
        state.progress = state.n;
        state.dataState = 'paused';
      } else {
        state.progress = 0;
        state.dataState = 'idle';
      }
      if (countRun) recordSimRun(datasetId);
      narrateForPosition();
      render(performance.now());
      updateUI();
    } catch (err) {
      if (seq !== state.loadSeq) return;
      showEmpty(`回放加载失败：${err?.message || '未知错误'}`, 'error');
    }
  }

  // ------------------------------------------------------------------
  // Events, observers, reduced motion
  // ------------------------------------------------------------------
  playBtn.addEventListener('click', () => {
    if (state.dataState === 'playing') pause();
    else play();
  });
  stepBackBtn.addEventListener('click', () => step(-1));
  stepFwdBtn.addEventListener('click', () => step(1));

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopLoop();
    } else if (state.dataState === 'playing') {
      startLoop();
    } else if (state.visible) {
      render(performance.now());
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onResize = () => {
    if (state.visible) render(performance.now());
  };
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (state.visible) render(performance.now());
    });
    resizeObserver.observe(stage);
  }

  if (typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    state.reducedMotion = Boolean(mediaQuery.matches);
  }
  const onReducedChange = (event) => {
    state.reducedMotion = Boolean(event.matches);
    if (state.reducedMotion) {
      stopOverlayLoop();
      if (state.dataState === 'playing') {
        stopLoop();
        state.dataState = 'paused';
      }
      if (dataReady()) {
        state.progress = state.n;
        state.animations = [];
        state.lastNarratorToken = '';
        narrateForPosition();
        render(performance.now());
        updateUI();
      }
    } else if (dataReady()) {
      state.lastNarratorToken = '';
      narrateForPosition();
      render(performance.now());
      updateUI();
    }
  };
  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onReducedChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(onReducedChange);
    }
  }

  const unsubProfile = subscribeProfile((profile) => {
    const key = `${profile.risk.feeBps}-${profile.risk.slipBps}`;
    if (key === state.riskKey) return;
    state.riskKey = key;
    if (!state.loading && state.presetId) {
      loadPreset(state.presetId, { countRun: false });
    }
  });

  function setVisible(visible) {
    const next = Boolean(visible);
    if (state.visible === next) return;
    state.visible = next;
    if (!next) {
      stopLoop();
    } else {
      // Re-layout after the panel becomes visible again.
      requestAnimationFrame(() => {
        if (state.dataState === 'playing') startLoop();
        render(performance.now());
      });
    }
  }

  function destroy() {
    stopLoop();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('resize', onResize);
    if (resizeObserver) resizeObserver.disconnect();
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', onReducedChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(onReducedChange);
      }
    }
    unsubProfile();
  }

  syncPresetButtons();

  return {
    el,
    setVisible,
    play,
    pause,
    reset: () => resetReplay({ autoPlay: false }),
    reload: () => loadPreset(state.presetId, { countRun: false }),
    loadPreset,
    getState: () => ({
      preset: state.presetId,
      dataState: state.dataState,
      progress: state.progress,
      n: state.n,
      speed: state.speed,
    }),
    destroy,
    _start: () => loadPreset(state.presetId, { countRun: false }),
    _presetById: presetById,
    formatTime: fullTime,
  };
}

export { PRESETS };
