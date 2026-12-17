// QuantAtelier — Stage 1–4 controllers (controls, charts, tables, live recompute).

import {
  postSimulate,
  postFetch,
  getPaperStatus,
  getDataset,
  listDatasets,
  getMode,
  isEngineConnected,
  onModeChange,
} from './bridge.js';
import {
  fmtPct,
  fmtUsd,
  fmtBps,
  fmtNum,
  createMetricCard,
  createSliderRow,
  createCallout,
  renderCallouts,
  createTable,
  createBadge,
  createSegmented,
  createSwitch,
  showToast,
  debounce,
  fmtDateTime,
} from './ui.js';
import {
  createPriceChart,
  createEquityChart,
  createDrawdownChart,
  createFundingChart,
  createBasisChart,
  renderLegend,
} from './charts.js';
import {
  stage1Callouts,
  stage2Callouts,
  stage3Callouts,
  stage4Callouts,
  trendStrength,
} from './pedagogy.js';
import {
  getProfile,
  subscribeProfile,
  recordSimRun,
  markStageMastery,
} from './profile.js';
import { computeCapitalAllocation } from './capital.js';
import {
  getPaperPositions,
  getMarginLocked,
  addPaperPosition,
  removePaperPosition,
  nextPaperPositionId,
  subscribePaper,
} from './paper.js';

const CAPITAL = 10000;
const DEFAULT_FEE = 10;
const DEFAULT_SLIP = 5;
const DISCLAIMER =
  '教学模拟提示：本工具仅用于量化机制与数学直觉演示，不构成任何投资建议；历史回测与模拟盘表现不代表未来真实收益。';

function makePanel(title, className = '') {
  const el = document.createElement('div');
  el.className = className ? `panel ${className}` : 'panel';
  const head = document.createElement('div');
  head.className = 'panel-head';
  const h = document.createElement('h2');
  h.className = 'panel-title';
  h.textContent = title;
  head.appendChild(h);
  el.appendChild(head);
  const body = document.createElement('div');
  body.className = 'panel-body';
  el.appendChild(body);
  return { el, body, head };
}

function makeChartCard({ title, subtitle = '', height = 240, ariaLabel = title }) {
  const card = document.createElement('div');
  card.className = 'chart-card';
  const head = document.createElement('div');
  head.className = 'chart-head';
  const titleWrap = document.createElement('div');
  const h = document.createElement('h3');
  h.className = 'chart-title';
  h.textContent = title;
  titleWrap.appendChild(h);
  if (subtitle) {
    const p = document.createElement('p');
    p.className = 'chart-subtitle';
    p.textContent = subtitle;
    titleWrap.appendChild(p);
  }
  head.appendChild(titleWrap);
  const legend = document.createElement('div');
  legend.className = 'chart-legend';
  legend.setAttribute('aria-label', '图例');
  head.appendChild(legend);
  card.appendChild(head);

  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';
  const canvas = document.createElement('canvas');
  canvas.className = 'chart-canvas';
  canvas.style.height = `${height}px`;
  canvas.setAttribute('aria-label', ariaLabel);
  wrap.appendChild(canvas);
  card.appendChild(wrap);

  return {
    card,
    canvas,
    legend,
    setLegend(items) {
      renderLegend(legend, items);
    },
  };
}

function makeField(labelText, control, id) {
  const labelable = ['INPUT', 'SELECT', 'TEXTAREA'].includes(control.tagName);
  const wrap = document.createElement(labelable ? 'label' : 'div');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = labelText;
  if (labelable) {
    wrap.htmlFor = id;
  } else {
    span.id = `${id}-label`;
    control.setAttribute('aria-labelledby', span.id);
  }
  wrap.appendChild(span);
  wrap.appendChild(control);
  return wrap;
}

function makeSelect(id, options, value) {
  const select = document.createElement('select');
  select.id = id;
  select.className = 'select-input';
  for (const opt of options) {
    const o = document.createElement('option');
    o.value = String(opt.value);
    o.textContent = opt.label;
    if (String(opt.value) === String(value)) o.selected = true;
    select.appendChild(o);
  }
  return select;
}

function makeToolbarSelect(id, labelText, options, value, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'toolbar-group';
  const select = makeSelect(id, options, value);
  const label = document.createElement('label');
  label.className = 'toolbar-label';
  label.htmlFor = id;
  label.textContent = labelText;
  select.addEventListener('change', () => onChange(select.value));
  wrap.append(label, select);
  return { wrap, select };
}

function ensureSelectOption(select, value, label) {
  if (!select || value === null || value === undefined) return;
  const str = String(value);
  if (![...select.options].some((o) => o.value === str)) {
    const o = document.createElement('option');
    o.value = str;
    o.textContent = label || str;
    select.appendChild(o);
  }
  select.value = str;
}

function symbolOptions(ctx, currentSymbol = null) {
  const set = new Set();
  for (const d of ctx?.datasets || []) {
    if (d && d.symbol) set.add(d.symbol);
  }
  if (currentSymbol) set.add(currentSymbol);
  if (set.size === 0) set.add('BTCUSDT');
  return [...set].sort().map((sym) => ({ value: sym, label: sym }));
}

function notifyActiveDataset(ctx, dataset) {
  if (!dataset || typeof ctx?.onActiveDataset !== 'function') return;
  try {
    ctx.onActiveDataset(dataset);
  } catch {
    /* footer sync errors must not break stages */
  }
}

function timeIndexMap(dataset) {
  const map = new Map();
  if (dataset && Array.isArray(dataset.bars)) {
    dataset.bars.forEach((b, i) => map.set(b[0], i));
  }
  return map;
}

function lastIndexAtOrBefore(sortedTimes, target) {
  let lo = 0;
  let hi = sortedTimes.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedTimes[mid] <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function deltaSpan(text, tone = 'neutral') {
  const span = document.createElement('span');
  span.className = `tone-${tone}`;
  span.textContent = text;
  return span;
}

function fillKpi(kpiEl, cards) {
  kpiEl.innerHTML = '';
  for (const c of cards) kpiEl.appendChild(createMetricCard(c));
}

// ===========================================================================
// Stage 1 — DCA baseline vs buy & hold
// ===========================================================================
export function createStage1(container, ctx = {}) {
  let dataset = ctx.initialDataset || getDataset('BTCUSDT_1h') || null;
  let symbol = dataset?.symbol || 'BTCUSDT';
  let timeframe = dataset?.timeframe || '1h';
  let lastResult = null;
  let runId = 0;
  let loadSeq = 0;

  const state = {
    interval_bars: 24,
    amount_per_buy: 100,
    fee_bps: DEFAULT_FEE,
    slippage_bps: DEFAULT_SLIP,
  };

  const grid = document.createElement('div');
  grid.className = 'stage-grid';
  const main = document.createElement('div');
  main.className = 'stage-main';
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar stage-toolbar';
  const symbolCtrl = makeToolbarSelect(
    's1-symbol',
    '标的',
    symbolOptions(ctx, symbol),
    symbol,
    (value) => {
      symbol = value;
      reloadDataset();
    },
  );
  const tfCtrl = makeToolbarSelect(
    's1-timeframe',
    '时间周期',
    ['15m', '1h', '4h', '1d'].map((t) => ({ value: t, label: t })),
    timeframe,
    (value) => {
      timeframe = value;
      reloadDataset();
    },
  );
  toolbar.append(symbolCtrl.wrap, tfCtrl.wrap);

  const kpi = document.createElement('div');
  kpi.className = 'kpi-grid kpi-grid--5 stage-kpi';

  const charts = document.createElement('div');
  charts.className = 'stage-charts chart-stack';
  const priceCard = makeChartCard({
    title: '价格与定投买点',
    subtitle: '价格曲线与每次定投成交点（●）',
    height: 290,
  });
  const equityCard = makeChartCard({
    title: '定投权益 vs 基准',
    subtitle: '定投策略 / 一次性买入 / 无摩擦定投',
    height: 260,
  });
  charts.appendChild(priceCard.card);
  charts.appendChild(equityCard.card);
  main.appendChild(toolbar);
  main.appendChild(kpi);
  main.appendChild(charts);

  const rail = document.createElement('aside');
  rail.className = 'stage-rail';
  const controls = makePanel('参数面板', 'rail-controls');
  const controlsHint = document.createElement('p');
  controlsHint.className = 'panel-sub';
  controlsHint.textContent = '拖动任意滑块，所有 KPI 与图表都会在约 80ms 内用同一套公式实时重算。';
  controls.body.appendChild(controlsHint);

  const schedule = debounce(() => run(), 80);

  const intervalCtrl = createSliderRow({
    id: 's1-interval',
    label: '定投周期（K 线根数）',
    min: 1,
    max: 168,
    step: 1,
    value: state.interval_bars,
    format: (v) => `${v.toFixed(0)} 根`,
    hint: '每 N 根 K 线在收盘产生一次买入信号，并于下一根开盘成交。',
    onInput: (v) => {
      state.interval_bars = Math.round(v);
      schedule();
    },
  });
  const amountCtrl = createSliderRow({
    id: 's1-amount',
    label: '每期投入（USD）',
    min: 10,
    max: 5000,
    step: 10,
    value: state.amount_per_buy,
    format: (v) => fmtUsd(v, 0),
    onInput: (v) => {
      state.amount_per_buy = v;
      schedule();
    },
  });
  const feeCtrl = createSliderRow({
    id: 's1-fee',
    label: '手续费（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.fee_bps,
    format: (v) => fmtBps(v, 0),
    term: 'Maker/Taker',
    onInput: (v) => {
      state.fee_bps = v;
      schedule();
    },
  });
  const slipCtrl = createSliderRow({
    id: 's1-slip',
    label: '滑点（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.slippage_bps,
    format: (v) => fmtBps(v, 0),
    term: '滑点',
    onInput: (v) => {
      state.slippage_bps = v;
      schedule();
    },
  });
  controls.body.append(intervalCtrl.el, amountCtrl.el, feeCtrl.el, slipCtrl.el);

  const lessons = makePanel('为什么', 'rail-lessons');
  lessons.body.className = 'panel-body lesson-list';

  rail.appendChild(controls.el);
  rail.appendChild(lessons.el);
  grid.appendChild(main);
  grid.appendChild(rail);
  container.appendChild(grid);

  const priceChart = createPriceChart(priceCard.canvas, { height: 290 });
  const equityChart = createEquityChart(equityCard.canvas, { height: 260 });

  function renderEmpty(message) {
    fillKpi(kpi, [
      { label: '总投入', value: '—' },
      { label: '终值', value: '—' },
      { label: '收益率', value: '—' },
      { label: '最大回撤', value: '—', term: '最大回撤' },
      { label: '累计费率拖累', value: '—', term: 'Fee Drag' },
    ]);
    priceChart.setData(null);
    equityChart.setData(null);
    priceCard.setLegend([]);
    equityCard.setLegend([]);
    renderCallouts(lessons.body, [
      { tone: 'warn', title: '尚未加载数据集', text: message },
    ]);
  }

  function renderError(err) {
    fillKpi(kpi, [
      { label: '总投入', value: '—' },
      { label: '终值', value: '—' },
      { label: '收益率', value: '—' },
      { label: '最大回撤', value: '—', term: '最大回撤' },
      { label: '累计费率拖累', value: '—', term: 'Fee Drag' },
    ]);
    priceChart.setData(null);
    equityChart.setData(null);
    priceCard.setLegend([]);
    equityCard.setLegend([]);
    renderCallouts(lessons.body, [
      {
        tone: 'danger',
        title: '计算未完成',
        text: `无法完成定投回测：${err?.message || '未知错误'}`,
      },
    ]);
  }

  function renderResult(res) {
    lastResult = res;
    const m = res.metrics;
    const b = res.extras?.benchmarks || {};
    const totalInvested = Number.isFinite(b.total_invested) ? b.total_invested : 0;

    fillKpi(kpi, [
      {
        label: '总投入',
        value: fmtUsd(totalInvested),
        sub: `累计买入 ${res.fills.length} 次 · 周期 ${res.params.interval_bars} 根`,
      },
      {
        label: '终值',
        value: fmtUsd(m.final_equity),
        sub: `初始本金 ${fmtUsd(res.initial_capital, 0)}`,
      },
      {
        label: '收益率',
        value: fmtPct(m.total_return_pct, 2, true),
        sub: `年化 ${fmtPct(m.cagr_pct, 2, true)} · 夏普 ${fmtNum(m.sharpe, 2)}`,
      },
      {
        label: '最大回撤',
        value: fmtPct(m.max_drawdown_pct, 2),
        term: '最大回撤',
        sub: `峰谷最大跌幅（正数表示）`,
      },
      {
        label: '累计费率拖累',
        value: fmtPct(m.fee_drag_pct, 2),
        term: 'Fee Drag',
        sub: `手续费 ${fmtUsd(m.total_fees)} · 换手 ${m.turnover_ratio.toFixed(2)}x`,
      },
    ]);

    const tIndex = timeIndexMap(dataset);
    const markers = (res.fills || []).map((f) => ({
      index: tIndex.get(f.t),
      price: f.price,
      type: 'dca',
    }));
    priceChart.setData({
      bars: dataset.bars,
      timeframe: dataset.timeframe,
      mode: 'line',
      markers,
    });
    priceCard.setLegend([
      { name: '价格', color: '#1C5D99' },
      { name: 'DCA 买入点 ●', color: '#1C5D99' },
    ]);

    equityChart.setData({
      timeframe: dataset.timeframe,
      baseline: res.initial_capital,
      series: [
        { name: '定投策略', data: res.equity, color: '#1C5D99', width: 2 },
        {
          name: '一次性买入',
          data: b.buy_hold || [],
          color: '#6E7781',
          width: 1.5,
          dashed: true,
        },
        {
          name: '无摩擦定投',
          data: b.frictionless || [],
          color: '#157F56',
          width: 1.5,
          dashed: true,
        },
      ],
    });
    equityCard.setLegend([
      { name: '定投策略', color: '#1C5D99' },
      { name: '一次性买入', color: '#6E7781', dashed: true },
      { name: '无摩擦定投', color: '#157F56', dashed: true },
    ]);

    renderCallouts(lessons.body, stage1Callouts({ result: res }));
  }

  async function run({ countRun = true } = {}) {
    const id = ++runId;
    if (!dataset) {
      renderEmpty(
        '尚未找到内置教学样本（优先 BTCUSDT_1h），请确认 web/data/sample_market_data.js 已生成；离线模式不会发起任何外部网络请求。',
      );
      return;
    }
    const request = {
      strategy: 'dca',
      dataset_id: dataset.dataset_id || 'BTCUSDT_1h',
      params: {
        interval_bars: state.interval_bars,
        amount_per_buy: state.amount_per_buy,
      },
      initial_capital: CAPITAL,
      fee_bps: state.fee_bps,
      slippage_bps: state.slippage_bps,
    };
    try {
      const res = await postSimulate(request);
      if (id !== runId) return;
      recordSimRun(dataset.dataset_id || request.dataset_id, { countRun });
      if (countRun) markStageMastery(1);
      renderResult(res);
    } catch (err) {
      if (id !== runId) return;
      renderError(err);
    }
  }

  async function resolveDataset(sym, tf) {
    const candidates = [`${sym}_${tf}`, `${String(sym).toUpperCase()}_${tf}`];
    for (const id of candidates) {
      const ds = getDataset(id);
      if (ds) return ds;
    }
    try {
      const list = await listDatasets();
      const found =
        list.find((d) => d.symbol === sym && d.timeframe === tf) ||
        list.find((d) => d.dataset_id === `${sym}_${tf}`);
      if (found) return getDataset(found.dataset_id);
    } catch {
      /* bridge handles offline fallback */
    }
    return null;
  }

  async function reloadDataset() {
    const seq = ++loadSeq;
    const ds = await resolveDataset(symbol, timeframe);
    if (seq !== loadSeq) return;
    dataset = ds || null;
    if (dataset) {
      symbol = dataset.symbol || symbol;
      timeframe = dataset.timeframe || timeframe;
      ensureSelectOption(symbolCtrl.select, symbol, symbol);
      ensureSelectOption(tfCtrl.select, timeframe, timeframe);
      notifyActiveDataset(ctx, dataset);
    }
    run();
  }

  function setDataset(ds) {
    dataset = ds || null;
    if (dataset) {
      symbol = dataset.symbol || symbol;
      timeframe = dataset.timeframe || timeframe;
      ensureSelectOption(symbolCtrl.select, symbol, symbol);
      ensureSelectOption(tfCtrl.select, timeframe, timeframe);
      notifyActiveDataset(ctx, dataset);
    }
    run();
  }

  run({ countRun: false });
  return { setDataset, getResult: () => lastResult, refresh: run };
}

// ===========================================================================
// Stage 2 — Trend CTA vs Bollinger mean reversion (vs DCA benchmark)
// ===========================================================================
export function createStage2(container, ctx = {}) {
  let dataset = ctx.initialDataset || getDataset('BTCUSDT_1h') || null;
  let symbol = dataset?.symbol || 'BTCUSDT';
  let timeframe = dataset?.timeframe || '1h';
  let runId = 0;
  let loadSeq = 0;
  let paramCtrls = {};

  const state = {
    strategy: 'dual_ma',
    fee_bps: DEFAULT_FEE,
    slippage_bps: DEFAULT_SLIP,
    splitRatio: 0,
    dual_ma: { fast: 20, slow: 50, cooldown_bars: 0 },
    bollinger: { window: 20, std_mult: 2.0, stop_loss_pct: 5.0 },
  };

  const grid = document.createElement('div');
  grid.className = 'stage-grid';
  const main = document.createElement('div');
  main.className = 'stage-main';
  const rail = document.createElement('aside');
  rail.className = 'stage-rail';

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar stage-toolbar';
  const symbolSel = makeSelect('s2-symbol', symbolOptions(ctx, symbol), symbol);
  symbolSel.addEventListener('change', () => {
    symbol = symbolSel.value;
    reloadDataset();
  });
  const symWrap = document.createElement('div');
  symWrap.className = 'toolbar-group';
  const symLabel = document.createElement('label');
  symLabel.className = 'toolbar-label';
  symLabel.htmlFor = 's2-symbol';
  symLabel.textContent = '标的';
  symWrap.append(symLabel, symbolSel);
  const tfSeg = createSegmented({
    options: [
      { value: '15m', label: '15m' },
      { value: '1h', label: '1h' },
      { value: '4h', label: '4h' },
      { value: '1d', label: '1d' },
    ],
    value: timeframe,
    ariaLabel: '时间周期',
    onChange: (v) => {
      timeframe = v;
      reloadDataset();
    },
  });
  const stratSeg = createSegmented({
    options: [
      { value: 'dual_ma', label: '双均线 CTA' },
      { value: 'bollinger', label: '布林带均值回归' },
    ],
    value: state.strategy,
    ariaLabel: '策略切换',
    onChange: (v) => {
      state.strategy = v;
      buildStrategyParams();
      schedule();
    },
  });
  const tfWrap = document.createElement('div');
  tfWrap.className = 'toolbar-group';
  const tfLabel = document.createElement('span');
  tfLabel.className = 'toolbar-label';
  tfLabel.textContent = '时间周期';
  tfWrap.append(tfLabel, tfSeg.el);
  const stratWrap = document.createElement('div');
  stratWrap.className = 'toolbar-group';
  const stratLabel = document.createElement('span');
  stratLabel.className = 'toolbar-label';
  stratLabel.textContent = '策略';
  stratWrap.append(stratLabel, stratSeg.el);
  toolbar.append(symWrap, tfWrap, stratWrap);

  const kpi = document.createElement('div');
  kpi.className = 'kpi-grid stage-kpi';

  const charts = document.createElement('div');
  charts.className = 'stage-charts chart-stack';
  const priceCard = makeChartCard({
    title: '价格、指标与交易信号',
    subtitle: 'K 线 / 均线或布林带 / 买入 ▲ 卖出 ▼',
    height: 300,
  });
  const equityCard = makeChartCard({
    title: '权益曲线与回撤',
    subtitle: '策略权益 vs 定投基准，下方为同步回撤区域',
    height: 230,
  });
  // Extra drawdown canvas inside the equity card.
  const ddWrap = document.createElement('div');
  ddWrap.className = 'subchart-block';
  const ddLabel = document.createElement('div');
  ddLabel.className = 'subchart-label';
  ddLabel.textContent = '回撤（%）';
  const ddCanvasWrap = document.createElement('div');
  ddCanvasWrap.className = 'chart-wrap';
  const ddCanvas = document.createElement('canvas');
  ddCanvas.className = 'chart-canvas';
  ddCanvas.style.height = '120px';
  ddCanvas.setAttribute('aria-label', '回撤区域图');
  ddCanvasWrap.appendChild(ddCanvas);
  ddWrap.append(ddLabel, ddCanvasWrap);
  equityCard.card.appendChild(ddWrap);

  charts.appendChild(priceCard.card);
  charts.appendChild(equityCard.card);

  const splitPanel = document.createElement('div');
  splitPanel.className = 'panel stage-split';
  const splitHead = document.createElement('div');
  splitHead.className = 'panel-head';
  const splitTitleWrap = document.createElement('div');
  const splitTitle = document.createElement('h2');
  splitTitle.className = 'panel-title';
  splitTitle.textContent = '样本内 / 样本外切分检验';
  const splitSub = document.createElement('p');
  splitSub.className = 'panel-sub';
  splitSub.textContent =
    '按时间比例切分样本内（IS）与样本外（OOS）仅做报告统计：成交、手续费与 T+1 开盘执行全程不变。';
  splitTitleWrap.append(splitTitle, splitSub);
  splitHead.appendChild(splitTitleWrap);
  const splitBody = document.createElement('div');
  splitBody.className = 'panel-body split-body';
  splitPanel.append(splitHead, splitBody);

  const tablePanel = document.createElement('div');
  tablePanel.className = 'panel stage-table';
  const tableHead = document.createElement('div');
  tableHead.className = 'panel-head';
  const tableTitle = document.createElement('h2');
  tableTitle.className = 'panel-title';
  tableTitle.textContent = '与定投基准并排对比';
  const tableSub = document.createElement('p');
  tableSub.className = 'panel-sub';
  tableSub.textContent = '同一数据集、同一手续费/滑点；定投基准按每 24 根买入、把本金均匀分期投入。';
  const tableHeadWrap = document.createElement('div');
  tableHeadWrap.append(tableTitle, tableSub);
  tableHead.appendChild(tableHeadWrap);
  const tableBody = document.createElement('div');
  tableBody.className = 'panel-body';
  tablePanel.append(tableHead, tableBody);

  main.append(toolbar, kpi, charts, splitPanel, tablePanel);

  const controls = makePanel('参数面板', 'rail-controls');
  const controlsHint = document.createElement('p');
  controlsHint.className = 'panel-sub';
  controlsHint.textContent = '先切周期与策略，再拖动参数；信号在 t 收盘生成，t+1 开盘成交。';
  controls.body.appendChild(controlsHint);
  const strategyParamsWrap = document.createElement('div');
  strategyParamsWrap.className = 'strategy-params';
  controls.body.appendChild(strategyParamsWrap);
  const divider = document.createElement('div');
  divider.className = 'rail-divider';
  divider.textContent = '交易成本';
  controls.body.appendChild(divider);

  const schedule = debounce(() => run(), 80);

  const feeCtrl = createSliderRow({
    id: 's2-fee',
    label: '手续费（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.fee_bps,
    format: (v) => fmtBps(v, 0),
    term: 'Maker/Taker',
    onInput: (v) => {
      state.fee_bps = v;
      schedule();
    },
  });
  const slipCtrl = createSliderRow({
    id: 's2-slip',
    label: '滑点（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.slippage_bps,
    format: (v) => fmtBps(v, 0),
    term: '滑点',
    onInput: (v) => {
      state.slippage_bps = v;
      schedule();
    },
  });
  const splitDivider = document.createElement('div');
  splitDivider.className = 'rail-divider';
  splitDivider.textContent = '样本内 / 样本外切分';
  const splitCtrl = createSliderRow({
    id: 's2-split-ratio',
    label: '样本外比例（split_ratio）',
    min: 0,
    max: 0.9,
    step: 0.05,
    value: state.splitRatio,
    format: (v) => (v <= 0 ? '关闭' : `${Math.round(v * 100)}%`),
    hint: '0 = 关闭切分；>0 时按时间切分内部训练/验证区间（0.3 / 0.5 / 0.7 预设）。',
    onInput: (v) => {
      state.splitRatio = Math.round(v * 100) / 100;
      syncSplitPresets();
      schedule();
    },
  });
  const splitPresetSeg = createSegmented({
    options: [
      { value: '0', label: '关闭' },
      { value: '0.3', label: '30%' },
      { value: '0.5', label: '50%' },
      { value: '0.7', label: '70%' },
    ],
    value: '0',
    ariaLabel: '样本外比例预设',
    onChange: (value) => {
      state.splitRatio = Number(value);
      splitCtrl.setValue(state.splitRatio);
      schedule();
    },
  });
  splitPresetSeg.el.classList.add('split-presets');
  function syncSplitPresets() {
    const match = [0, 0.3, 0.5, 0.7].find((v) => Math.abs(v - state.splitRatio) < 1e-9);
    splitPresetSeg.setValue(match !== undefined ? String(match) : '');
  }
  controls.body.append(
    feeCtrl.el,
    slipCtrl.el,
    splitDivider,
    splitCtrl.el,
    splitPresetSeg.el,
  );

  const lessons = makePanel('为什么', 'rail-lessons');
  lessons.body.className = 'panel-body lesson-list';
  rail.append(controls.el, lessons.el);
  grid.append(main, rail);
  container.appendChild(grid);

  const priceChart = createPriceChart(priceCard.canvas, { height: 300 });
  const equityChart = createEquityChart(equityCard.canvas, {
    height: 230,
    onHover: (idx) => ddChart.highlight(idx),
  });
  const ddChart = createDrawdownChart(ddCanvas, {
    height: 120,
    onHover: (idx) => equityChart.highlight(idx),
  });

  function buildStrategyParams() {
    strategyParamsWrap.innerHTML = '';
    paramCtrls = {};
    if (state.strategy === 'dual_ma') {
      const st = state.dual_ma;
      const fast = createSliderRow({
        id: 's2-fast',
        label: '快线窗口（K 线）',
        min: 2,
        max: 200,
        step: 1,
        value: st.fast,
        format: (v) => `${v.toFixed(0)} 根`,
        onInput: (v) => {
          st.fast = Math.round(v);
          if (st.fast >= st.slow) {
            st.slow = Math.min(400, st.fast + 1);
            if (paramCtrls.slow) paramCtrls.slow.setValue(st.slow);
          }
          schedule();
        },
      });
      const slow = createSliderRow({
        id: 's2-slow',
        label: '慢线窗口（K 线）',
        min: 3,
        max: 400,
        step: 1,
        value: st.slow,
        format: (v) => `${v.toFixed(0)} 根`,
        hint: '必须满足 fast < slow。',
        onInput: (v) => {
          st.slow = Math.round(v);
          if (st.slow <= st.fast) {
            st.fast = Math.max(2, st.slow - 1);
            if (paramCtrls.fast) paramCtrls.fast.setValue(st.fast);
          }
          schedule();
        },
      });
      const cooldown = createSliderRow({
        id: 's2-cooldown',
        label: '冷却期（K 线）',
        min: 0,
        max: 100,
        step: 1,
        value: st.cooldown_bars,
        format: (v) => `${v.toFixed(0)} 根`,
        term: '冷却期',
        onInput: (v) => {
          st.cooldown_bars = Math.round(v);
          schedule();
        },
      });
      paramCtrls = { fast, slow, cooldown };
      strategyParamsWrap.append(fast.el, slow.el, cooldown.el);
    } else {
      const st = state.bollinger;
      const windowCtrl = createSliderRow({
        id: 's2-window',
        label: '布林窗口（K 线）',
        min: 5,
        max: 200,
        step: 1,
        value: st.window,
        format: (v) => `${v.toFixed(0)} 根`,
        onInput: (v) => {
          st.window = Math.round(v);
          schedule();
        },
      });
      const stdCtrl = createSliderRow({
        id: 's2-std',
        label: '标准差倍数（σ）',
        min: 0.5,
        max: 4,
        step: 0.1,
        value: st.std_mult,
        format: (v) => `${v.toFixed(1)} σ`,
        onInput: (v) => {
          st.std_mult = v;
          schedule();
        },
      });
      const stopCtrl = createSliderRow({
        id: 's2-stop',
        label: '收盘价止损（%）',
        min: 0,
        max: 50,
        step: 0.5,
        value: st.stop_loss_pct,
        format: (v) => (v <= 0 ? '关闭' : `${v.toFixed(1)}%`),
        hint: '止损只在收盘价确认、下一根开盘执行，不触发盘中假跌破。',
        onInput: (v) => {
          st.stop_loss_pct = v;
          schedule();
        },
      });
      paramCtrls = { window: windowCtrl, std: stdCtrl, stop: stopCtrl };
      strategyParamsWrap.append(windowCtrl.el, stdCtrl.el, stopCtrl.el);
    }
  }

  function renderSplit(res, request) {
    splitBody.innerHTML = '';
    if (!res) {
      splitBody.appendChild(
        createCallout({
          tone: 'info',
          title: '等待回测结果',
          text: '加载带足够 K 线的数据集后，可设置 split_ratio 查看样本内 / 样本外对比。',
        }),
      );
      return;
    }
    const split = res.extras?.split || null;
    const ratio = Number(request?.params?.split_ratio ?? 0);
    if (!split) {
      if (ratio > 0 && (res.warnings || []).includes('insufficient_split_data')) {
        splitBody.appendChild(
          createCallout({
            tone: 'warn',
            title: '切分样本不足（insufficient_split_data）',
            text: `当前 split_ratio = ${ratio}，但切点任一侧不足 2 根 K 线，未生成样本外统计；请更换周期或降低切分比例。`,
          }),
        );
      } else {
        splitBody.appendChild(
          createCallout({
            tone: 'info',
            title: '样本外切分已关闭',
            text: '将右侧 split_ratio 滑块从 0 调高（或点击 30% / 50% / 70% 预设），即可在不改变交易执行的前提下生成样本内 / 样本外对比。',
          }),
        );
      }
      return;
    }

    const head = document.createElement('div');
    head.className = 'split-summary';
    const badges = document.createElement('div');
    badges.className = 'split-badges';
    badges.append(
      createBadge(`切分 ${Math.round(split.split_ratio * 100)}%`, 'offline'),
      createBadge(`切点 第 ${split.split_index} 根`, 'offline'),
      createBadge(
        split.overfit_flag ? '过拟合预警' : '样本外通过检查',
        split.overfit_flag ? 'down' : 'connected',
      ),
    );
    const degradation = document.createElement('span');
    degradation.className = `split-degradation tone-${
      split.degradation_pct >= 20 ? 'down' : split.degradation_pct >= 0 ? 'warn' : 'up'
    }`;
    degradation.textContent = `收益衰减 ${fmtPct(split.degradation_pct, 2, true)}`;
    head.append(badges, degradation);

    const grid = document.createElement('div');
    grid.className = 'split-compare';
    const sides = [
      {
        title: '样本内 (IS)',
        data: split.in_sample,
        range: `${fmtDateTime(split.in_sample_start_t, dataset.timeframe)} → ${fmtDateTime(
          split.in_sample_end_t,
          dataset.timeframe,
        )}`,
      },
      {
        title: '样本外 (OOS)',
        data: split.out_of_sample,
        range: `${fmtDateTime(split.out_of_sample_start_t, dataset.timeframe)} → ${fmtDateTime(
          split.out_of_sample_end_t,
          dataset.timeframe,
        )}`,
      },
    ];
    for (const side of sides) {
      const card = document.createElement('article');
      card.className = 'split-card';
      const cardHead = document.createElement('div');
      cardHead.className = 'split-card-head';
      const titleEl = document.createElement('h3');
      titleEl.className = 'split-card-title';
      titleEl.textContent = side.title;
      const bars = document.createElement('span');
      bars.className = 'split-card-bars';
      bars.textContent = `${side.data.bar_count} 根 K 线`;
      cardHead.append(titleEl, bars);
      const rangeEl = document.createElement('div');
      rangeEl.className = 'split-card-range';
      rangeEl.textContent = side.range;
      const metrics = document.createElement('dl');
      metrics.className = 'split-metrics';
      const rows = [
        {
          label: '收益率',
          value: fmtPct(side.data.total_return_pct, 2, true),
          tone: side.data.total_return_pct >= 0 ? 'up' : 'down',
        },
        { label: '夏普比率', value: fmtNum(side.data.sharpe, 2), tone: 'neutral' },
        { label: '最大回撤', value: fmtPct(side.data.max_drawdown_pct, 2), tone: 'neutral' },
        { label: '交易数', value: String(side.data.num_trades), tone: 'neutral' },
      ];
      for (const row of rows) {
        const dt = document.createElement('dt');
        dt.textContent = row.label;
        const dd = document.createElement('dd');
        dd.className = `tone-${row.tone}`;
        dd.textContent = row.value;
        metrics.append(dt, dd);
      }
      card.append(cardHead, rangeEl, metrics);
      grid.appendChild(card);
    }

    const callout = createCallout({
      tone: split.overfit_flag ? 'danger' : 'info',
      title: split.overfit_flag
        ? '过拟合预警（overfit_suspected）'
        : '样本外一致性检查',
      text: `样本内收益 ${fmtPct(split.in_sample.total_return_pct, 2, true)}，样本外收益 ${fmtPct(
        split.out_of_sample.total_return_pct,
        2,
        true,
      )}，衰减 ${fmtPct(
        split.degradation_pct,
        2,
        true,
      )}。当“样本内为正且样本外转负”或“衰减 ≥ 20%”时判定过拟合；当前${
        split.overfit_flag ? '已触发预警，请谨慎外推样本内结论。' : '未触发阈值。'
      }`,
    });
    splitBody.append(head, grid, callout);
  }

  function renderEmpty(message) {
    fillKpi(kpi, [
      { label: '策略收益率', value: '—' },
      { label: '最终权益', value: '—' },
      { label: '最大回撤', value: '—', term: '最大回撤' },
      { label: '夏普比率', value: '—', term: '夏普比率' },
    ]);
    priceChart.setData(null);
    equityChart.setData(null);
    ddChart.setData(null);
    priceCard.setLegend([]);
    equityCard.setLegend([]);
    tableBody.innerHTML = '';
    tableBody.appendChild(createCallout({ tone: 'warn', title: '暂无数据', text: message }));
    renderSplit(null, null);
    renderCallouts(lessons.body, [{ tone: 'warn', title: '尚未加载数据集', text: message }]);
  }

  function renderError(err) {
    renderEmpty(`无法完成回测：${err?.message || '未知错误'}`);
  }

  function renderResult(res, dcaRes, request) {
    const m = res.metrics;
    const dm = dcaRes.metrics;
    const vsDca = m.total_return_pct - dm.total_return_pct;
    const stratName = state.strategy === 'dual_ma' ? '双均线 CTA' : '布林带均值回归';

    fillKpi(kpi, [
      {
        label: '策略收益率',
        value: fmtPct(m.total_return_pct, 2, true),
        delta: `vs 定投 ${fmtPct(vsDca, 2, true)}`,
        deltaTone: vsDca >= 0 ? 'up' : 'down',
        sub: `换手 ${fmtNum(m.turnover_ratio, 2)} 倍 · 交易 ${m.num_trades} 笔`,
      },
      {
        label: '最终权益',
        value: fmtUsd(m.final_equity),
        sub: `初始本金 ${fmtUsd(res.initial_capital, 0)} · 定投基准 ${fmtUsd(dm.final_equity)}`,
      },
      {
        label: '最大回撤',
        value: fmtPct(m.max_drawdown_pct, 2),
        term: '最大回撤',
        sub: `定投基准 ${fmtPct(dm.max_drawdown_pct, 2)}`,
      },
      {
        label: '夏普比率',
        value: fmtNum(m.sharpe, 2),
        term: '夏普比率',
        sub: `胜率 ${fmtPct(m.win_rate_pct, 1)} · 盈亏比 ${fmtNum(m.profit_factor, 2)}`,
      },
    ]);

    const ind = res.extras?.indicators || {};
    const tIndex = timeIndexMap(dataset);
    const markers = (res.fills || []).map((f) => ({
      index: tIndex.get(f.t),
      price: f.price,
      type: f.side === 'buy' ? 'buy' : 'sell',
    }));

    let overlays = [];
    let bands = [];
    let legendItems = [];
    if (state.strategy === 'dual_ma') {
      overlays = [
        { name: 'MA 快线', data: ind.ma_fast || [], color: '#1C5D99', width: 1.6 },
        { name: 'MA 慢线', data: ind.ma_slow || [], color: '#B86B14', width: 1.6 },
      ];
      legendItems = [
        { name: 'K线', color: '#157F56' },
        { name: 'MA 快线', color: '#1C5D99' },
        { name: 'MA 慢线', color: '#B86B14' },
        { name: '买入 ▲', color: '#157F56' },
        { name: '卖出 ▼', color: '#C73E3A' },
      ];
    } else {
      overlays = [
        { name: '中轨', data: ind.mid || [], color: '#1C5D99', width: 1.6 },
        { name: '上轨', data: ind.upper || [], color: '#6E7781', width: 1.2, dash: [4, 3] },
        { name: '下轨', data: ind.lower || [], color: '#6E7781', width: 1.2, dash: [4, 3] },
      ];
      bands = [{ upper: ind.upper || [], lower: ind.lower || [] }];
      legendItems = [
        { name: 'K线', color: '#157F56' },
        { name: '布林中轨', color: '#1C5D99' },
        { name: '布林上下轨', color: '#6E7781', dashed: true },
        { name: '买入 ▲', color: '#157F56' },
        { name: '卖出 ▼', color: '#C73E3A' },
      ];
    }

    const splitMarker = res.extras?.split?.split_index ?? null;
    priceChart.setData({
      bars: dataset.bars,
      timeframe: dataset.timeframe,
      mode: 'candles',
      overlays,
      bands,
      markers,
      splitIndex: splitMarker,
    });
    priceCard.setLegend(legendItems);

    equityChart.setData({
      timeframe: dataset.timeframe,
      baseline: res.initial_capital,
      splitIndex: splitMarker,
      series: [
        { name: stratName, data: res.equity, color: '#1C5D99', width: 2 },
        { name: '定投基准', data: dcaRes.equity, color: '#6E7781', width: 1.5, dashed: true },
      ],
    });
    equityCard.setLegend([
      { name: stratName, color: '#1C5D99' },
      { name: '定投基准', color: '#6E7781', dashed: true },
    ]);

    ddChart.setData({
      data: res.drawdown,
      timeframe: dataset.timeframe,
      splitIndex: splitMarker,
    });

    const diff = (a, b) => a - b;
    const rows = [
      {
        metric: '总收益率',
        cur: fmtPct(m.total_return_pct, 2, true),
        base: fmtPct(dm.total_return_pct, 2, true),
        diff: fmtPct(diff(m.total_return_pct, dm.total_return_pct), 2, true),
        tone: m.total_return_pct >= dm.total_return_pct ? 'up' : 'down',
      },
      {
        metric: '最终权益',
        cur: fmtUsd(m.final_equity),
        base: fmtUsd(dm.final_equity),
        diff: fmtUsd(diff(m.final_equity, dm.final_equity)),
        tone: m.final_equity >= dm.final_equity ? 'up' : 'down',
      },
      {
        metric: '最大回撤',
        cur: fmtPct(m.max_drawdown_pct, 2),
        base: fmtPct(dm.max_drawdown_pct, 2),
        diff: fmtPct(diff(m.max_drawdown_pct, dm.max_drawdown_pct), 2, true),
        tone: m.max_drawdown_pct <= dm.max_drawdown_pct ? 'up' : 'down',
      },
      {
        metric: '夏普比率',
        cur: fmtNum(m.sharpe, 2),
        base: fmtNum(dm.sharpe, 2),
        diff: fmtNum(diff(m.sharpe, dm.sharpe), 2),
        tone: m.sharpe >= dm.sharpe ? 'up' : 'down',
      },
      {
        metric: '累计手续费',
        cur: fmtUsd(m.total_fees),
        base: fmtUsd(dm.total_fees),
        diff: fmtUsd(diff(m.total_fees, dm.total_fees)),
        tone: m.total_fees <= dm.total_fees ? 'up' : 'down',
      },
      {
        metric: '费率拖累',
        cur: fmtPct(m.fee_drag_pct, 2),
        base: fmtPct(dm.fee_drag_pct, 2),
        diff: fmtPct(diff(m.fee_drag_pct, dm.fee_drag_pct), 2, true),
        tone: m.fee_drag_pct <= dm.fee_drag_pct ? 'up' : 'down',
      },
      {
        metric: '换手率',
        cur: `${m.turnover_ratio.toFixed(2)}x`,
        base: `${dm.turnover_ratio.toFixed(2)}x`,
        diff: `${diff(m.turnover_ratio, dm.turnover_ratio).toFixed(2)}x`,
        tone: m.turnover_ratio <= dm.turnover_ratio ? 'up' : 'down',
      },
      {
        metric: '交易笔数',
        cur: String(m.num_trades),
        base: String(dm.num_trades),
        diff: String(diff(m.num_trades, dm.num_trades)),
        tone: 'neutral',
      },
      {
        metric: '胜率',
        cur: fmtPct(m.win_rate_pct, 1),
        base: fmtPct(dm.win_rate_pct, 1),
        diff: fmtPct(diff(m.win_rate_pct, dm.win_rate_pct), 1, true),
        tone: m.win_rate_pct >= dm.win_rate_pct ? 'up' : 'down',
      },
      {
        metric: '盈亏比',
        cur: fmtNum(m.profit_factor, 2),
        base: fmtNum(dm.profit_factor, 2),
        diff: fmtNum(diff(m.profit_factor, dm.profit_factor), 2),
        tone: m.profit_factor >= dm.profit_factor ? 'up' : 'down',
      },
    ];
    tableBody.innerHTML = '';
    tableBody.appendChild(
      createTable({
        columns: [
          { key: 'metric', label: '指标' },
          { key: 'cur', label: '当前策略', align: 'right', mono: true },
          { key: 'base', label: '定投基准', align: 'right', mono: true },
          {
            key: 'diff',
            label: '差异',
            align: 'right',
            mono: true,
            render: (row) => deltaSpan(row.diff, row.tone),
          },
        ],
        rows,
      }),
    );

    renderSplit(res, request);
    renderCallouts(
      lessons.body,
      stage2Callouts({
        result: res,
        dcaResult: dcaRes,
        strategy: state.strategy,
        config: request,
        trendRatio: trendStrength(dataset.bars),
      }),
    );
  }

  async function run({ countRun = true } = {}) {
    const id = ++runId;
    if (!dataset) {
      renderEmpty('当前周期没有可用数据集；请确认内置教学样本已加载。');
      return;
    }
    const n = dataset.bars.length;
    const buys = Math.max(1, Math.floor((n - 1) / 24));
    const dcaAmount = Math.max(1, CAPITAL / buys);
    const req = {
      strategy: state.strategy,
      dataset_id: dataset.dataset_id || `${symbol}_${timeframe}`,
      params: { ...state[state.strategy], split_ratio: state.splitRatio },
      initial_capital: CAPITAL,
      fee_bps: state.fee_bps,
      slippage_bps: state.slippage_bps,
    };
    const dcaReq = {
      strategy: 'dca',
      dataset_id: req.dataset_id,
      params: { interval_bars: 24, amount_per_buy: dcaAmount },
      initial_capital: CAPITAL,
      fee_bps: state.fee_bps,
      slippage_bps: state.slippage_bps,
    };
    try {
      const [res, dcaRes] = await Promise.all([postSimulate(req), postSimulate(dcaReq)]);
      if (id !== runId) return;
      recordSimRun(req.dataset_id, { countRun });
      if (countRun) markStageMastery(2);
      renderResult(res, dcaRes, req);
    } catch (err) {
      if (id !== runId) return;
      renderError(err);
    }
  }

  async function resolveDataset(tf) {
    const candidates = [`${symbol}_${tf}`, `${symbol.toUpperCase()}_${tf}`];
    for (const id of candidates) {
      const ds = getDataset(id);
      if (ds) return ds;
    }
    try {
      const list = await listDatasets();
      const found =
        list.find((d) => d.symbol === symbol && d.timeframe === tf) ||
        list.find((d) => d.timeframe === tf);
      if (found) return getDataset(found.dataset_id);
    } catch {
      /* offline list already handled by bridge */
    }
    return null;
  }

  async function reloadDataset() {
    const seq = ++loadSeq;
    const ds = await resolveDataset(timeframe);
    if (seq !== loadSeq) return;
    dataset = ds || null;
    if (dataset) {
      symbol = dataset.symbol || symbol;
      timeframe = dataset.timeframe || timeframe;
      ensureSelectOption(symbolSel, symbol, symbol);
      tfSeg.setValue(timeframe);
      notifyActiveDataset(ctx, dataset);
    }
    run();
  }

  function setDataset(ds) {
    dataset = ds || null;
    if (dataset) {
      symbol = dataset.symbol || symbol;
      timeframe = dataset.timeframe || timeframe;
      ensureSelectOption(symbolSel, symbol, symbol);
      tfSeg.setValue(timeframe);
      notifyActiveDataset(ctx, dataset);
    }
    run();
  }

  buildStrategyParams();
  run({ countRun: false });
  return { setDataset, refresh: run };
}

// ===========================================================================
// Stage 3 — Spot long + perp short funding-rate arbitrage
// ===========================================================================
export function createStage3(container, ctx = {}) {
  const allFunding = [];
  const seen = new Set();
  for (const d of ctx.datasets || []) {
    if (d.has_funding && (d.timeframe === '1h' || d.timeframe === '4h') && !seen.has(d.dataset_id)) {
      allFunding.push(d);
      seen.add(d.dataset_id);
    }
  }
  let dataset =
    ctx.initialDataset && Array.isArray(ctx.initialDataset.funding) && ctx.initialDataset.funding.length > 0
      ? ctx.initialDataset
      : allFunding.length > 0
        ? getDataset(allFunding[0].dataset_id)
        : null;

  if (dataset && Array.isArray(dataset.funding) && dataset.funding.length > 0) {
    const id = dataset.dataset_id;
    if (id && !seen.has(id)) {
      seen.add(id);
      allFunding.unshift({
        dataset_id: id,
        symbol: dataset.symbol,
        timeframe: dataset.timeframe,
        bars: dataset.bars?.length || 0,
        has_funding: true,
      });
    }
  }
  allFunding.sort((a, b) => {
    const s = (a.symbol || '').localeCompare(b.symbol || '');
    if (s !== 0) return s;
    const order = { '1h': 0, '4h': 1 };
    return (order[a.timeframe] ?? 9) - (order[b.timeframe] ?? 9);
  });

  const state = {
    perp_leverage: 2.0,
    fee_bps: DEFAULT_FEE,
    slippage_bps: DEFAULT_SLIP,
    stressOn: false,
  };
  let runId = 0;
  let lastData = null;

  const grid = document.createElement('div');
  grid.className = 'stage-grid';
  const main = document.createElement('div');
  main.className = 'stage-main';
  const rail = document.createElement('aside');
  rail.className = 'stage-rail';

  const riskBanner = createCallout({
    tone: 'warn',
    title: '风险提示',
    text: DISCLAIMER,
  });
  riskBanner.classList.add('stage-risk-banner');

  const riskPanel = document.createElement('div');
  riskPanel.className = 'panel stage-risk';
  const riskHead = document.createElement('div');
  riskHead.className = 'panel-head risk-head';
  const riskTitleWrap = document.createElement('div');
  const riskTitle = document.createElement('h2');
  riskTitle.className = 'panel-title';
  riskTitle.textContent = '杠杆与保证金安全';
  const riskReadout = document.createElement('p');
  riskReadout.className = 'panel-sub';
  riskReadout.textContent = '拖动杠杆滑块或切换负费率压力测试，实时观察最低保证金率与资金费现金流。';
  riskTitleWrap.append(riskTitle, riskReadout);
  const riskMeta = document.createElement('div');
  riskMeta.className = 'risk-meta';
  riskHead.append(riskTitleWrap, riskMeta);

  const riskBody = document.createElement('div');
  riskBody.className = 'panel-body';
  const gaugeTrack = document.createElement('div');
  gaugeTrack.className = 'gauge-track';
  gaugeTrack.setAttribute('role', 'meter');
  gaugeTrack.setAttribute('aria-label', '最低保证金率');
  gaugeTrack.setAttribute('aria-valuemin', '0');
  gaugeTrack.setAttribute('aria-valuemax', '50');
  gaugeTrack.setAttribute('aria-valuenow', '0');
  const gaugeFill = document.createElement('div');
  gaugeFill.className = 'gauge-fill tone-up';
  gaugeTrack.appendChild(gaugeFill);
  const gaugeScale = document.createElement('div');
  gaugeScale.className = 'gauge-scale';
  gaugeScale.innerHTML = '<span>0%</span><span>3% 危险线</span><span>10% 警戒线</span><span>≥50%</span>';
  const riskText = document.createElement('div');
  riskText.className = 'risk-text';
  riskText.textContent = '最低保证金率 —';

  const stressSwitch = createSwitch({
    id: 's3-stress',
    label: '负资金费率压力测试（每 8 小时 −3 bps）',
    checked: false,
    onChange: (checked) => {
      state.stressOn = checked;
      schedule();
    },
  });
  const riskBottom = document.createElement('div');
  riskBottom.className = 'risk-bottom';
  riskBottom.appendChild(riskText);
  riskBottom.appendChild(stressSwitch.el);
  riskBody.append(gaugeTrack, gaugeScale, riskBottom);
  riskPanel.append(riskHead, riskBody);

  const kpi = document.createElement('div');
  kpi.className = 'kpi-grid stage-kpi';

  const charts = document.createElement('div');
  charts.className = 'stage-charts dual-charts';
  const fundingCard = makeChartCard({
    title: '累计资金费现金流',
    subtitle: '正值为空头收取（绿），负值为空头支付（红）',
    height: 220,
  });
  const basisCard = makeChartCard({
    title: '现货-永续基差曲线',
    subtitle: '永续减现货，单位 bps',
    height: 220,
  });
  charts.append(fundingCard.card, basisCard.card);

  const tablePanel = document.createElement('div');
  tablePanel.className = 'panel stage-table';
  const tableHead = document.createElement('div');
  tableHead.className = 'panel-head';
  const tableTitle = document.createElement('h2');
  tableTitle.className = 'panel-title';
  tableTitle.textContent = '双腿账本（现货多头 vs 永续空头）';
  const tableSub = document.createElement('p');
  tableSub.className = 'panel-sub';
  tableSub.textContent = '两腿名义价值大致相等以实现 Delta中性；资金费计入永续空头腿，最后一行汇总净 Delta 与权益。';
  const tableTitleWrap = document.createElement('div');
  tableTitleWrap.append(tableTitle, tableSub);
  tableHead.appendChild(tableTitleWrap);
  const tableBody = document.createElement('div');
  tableBody.className = 'panel-body';
  tablePanel.append(tableHead, tableBody);

  main.append(riskBanner, riskPanel, kpi, charts, tablePanel);

  const controls = makePanel('参数面板', 'rail-controls');
  const controlsHint = document.createElement('p');
  controlsHint.className = 'panel-sub';
  controlsHint.textContent = '仅支持 1h / 4h 且带 funding 字段的数据集；本金与杠杆会同步改变保证金占用。';
  controls.body.appendChild(controlsHint);

  const datasetSelect = makeSelect(
    's3-dataset',
    allFunding.length > 0
      ? allFunding.map((d) => ({
          value: d.dataset_id,
          label: `${d.symbol} · ${d.timeframe}${d.has_funding ? ' · 含资金费' : ''}`,
        }))
      : [{ value: '', label: '暂无含资金费的 1h/4h 数据集' }],
    dataset?.dataset_id || allFunding[0]?.dataset_id || '',
  );
  datasetSelect.addEventListener('change', () => {
    const next = getDataset(datasetSelect.value);
    dataset = next || null;
    notifyActiveDataset(ctx, dataset);
    run();
  });
  controls.body.appendChild(makeField('数据集（需含资金费）', datasetSelect, 's3-dataset'));

  const divider = document.createElement('div');
  divider.className = 'rail-divider';
  divider.textContent = '仓位与成本';
  controls.body.appendChild(divider);

  const schedule = debounce(() => run(), 80);

  const capitalCtrl = createSliderRow({
    id: 's3-capital',
    label: '初始本金（USD）',
    min: 1000,
    max: 100000,
    step: 500,
    value: CAPITAL,
    format: (v) => fmtUsd(v, 0),
    onInput: () => schedule(),
  });
  const levCtrl = createSliderRow({
    id: 's3-leverage',
    label: '永续杠杆（x）',
    min: 1,
    max: 20,
    step: 0.5,
    value: state.perp_leverage,
    format: (v) => `${v.toFixed(1)}x`,
    hint: '杠杆 > 5x 会触发高杠杆警告；> 10x 时保证金缓冲明显变薄。',
    onInput: (v) => {
      state.perp_leverage = v;
      schedule();
    },
  });
  const feeCtrl = createSliderRow({
    id: 's3-fee',
    label: '手续费（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.fee_bps,
    format: (v) => fmtBps(v, 0),
    term: 'Maker/Taker',
    onInput: (v) => {
      state.fee_bps = v;
      schedule();
    },
  });
  const slipCtrl = createSliderRow({
    id: 's3-slip',
    label: '滑点（bps）',
    min: 0,
    max: 100,
    step: 1,
    value: state.slippage_bps,
    format: (v) => fmtBps(v, 0),
    term: '滑点',
    onInput: (v) => {
      state.slippage_bps = v;
      schedule();
    },
  });
  controls.body.append(capitalCtrl.el, levCtrl.el, feeCtrl.el, slipCtrl.el);

  const lessons = makePanel('为什么', 'rail-lessons');
  lessons.body.className = 'panel-body lesson-list';
  rail.append(controls.el, lessons.el);
  grid.append(main, rail);
  container.appendChild(grid);

  const fundingChart = createFundingChart(fundingCard.canvas, { height: 220 });
  const basisChart = createBasisChart(basisCard.canvas, { height: 220 });
  fundingCard.setLegend([
    { name: '正资金费', color: '#157F56' },
    { name: '负资金费', color: '#C73E3A' },
  ]);
  basisCard.setLegend([{ name: '基差 (bps)', color: '#B86B14' }]);

  function updateRiskNeutral() {
    gaugeFill.className = 'gauge-fill tone-neutral';
    gaugeFill.style.width = '0%';
    riskText.textContent = '最低保证金率 —';
    riskMeta.innerHTML = '';
    riskMeta.appendChild(createBadge('等待数据', 'offline'));
  }

  function renderEmpty(message) {
    updateRiskNeutral();
    fillKpi(kpi, [
      { label: '净年化', value: '—' },
      { label: '累计资金费', value: '—', term: '资金费率' },
      { label: '基差敞口', value: '—', term: '基差' },
      { label: '保证金占用', value: '—' },
    ]);
    fundingChart.setData(null);
    basisChart.setData(null);
    tableBody.innerHTML = '';
    tableBody.appendChild(createCallout({ tone: 'warn', title: '暂无可用的资金费数据集', text: message }));
    renderCallouts(lessons.body, [{ tone: 'warn', title: '尚未加载数据集', text: message }]);
  }

  function renderResult(res, request) {
    const m = res.metrics;
    const ex = res.extras || {};
    const safety = ex.margin_safety || {
      min_margin_ratio_pct: null,
      liquidated: false,
      maintenance_pct: 0.5,
    };
    const minRatio = safety.min_margin_ratio_pct;
    const hasMargin = typeof minRatio === 'number' && Number.isFinite(minRatio);
    const minRatioText = hasMargin ? `${minRatio.toFixed(2)}%` : '—（样本不足）';
    const lever = request.params.perp_leverage;

    let tone = 'up';
    let statusText = '安全';
    if (safety.liquidated || (hasMargin && (minRatio <= safety.maintenance_pct || minRatio <= 3))) {
      tone = 'danger';
      statusText = '危险';
    } else if (!hasMargin) {
      tone = 'up';
      statusText = '样本不足';
    } else if (minRatio < 10 || lever > 5) {
      tone = 'warn';
      statusText = '警戒';
    }

    gaugeFill.className = `gauge-fill tone-${tone}`;
    gaugeFill.style.width = `${hasMargin ? Math.max(0, Math.min(100, (Math.max(0, minRatio) / 50) * 100)) : 0}%`;
    riskText.textContent = `最低保证金率 ${minRatioText} · 维持线 ${safety.maintenance_pct}% · 杠杆 ${lever.toFixed(1)}x`;

    gaugeTrack.setAttribute(
      'aria-valuenow',
      hasMargin ? String(Math.max(0, Math.min(50, minRatio)).toFixed(2)) : '0',
    );
    riskMeta.innerHTML = '';
    riskMeta.appendChild(
      createBadge(
        statusText,
        !hasMargin ? 'offline' : tone === 'up' ? 'connected' : tone === 'warn' ? 'warn' : 'down',
      ),
    );
    if (safety.liquidated) riskMeta.appendChild(createBadge('触及强平线', 'down'));
    for (const w of res.warnings || []) {
      if (w === 'high_leverage') riskMeta.appendChild(createBadge('高杠杆 >5x', 'warn'));
      if (w === 'invalid_entry_price') riskMeta.appendChild(createBadge('开仓价无效', 'warn'));
    }

    const notional = ex.notional || 0;
    const marginUsedPct = ((notional / lever) / res.initial_capital) * 100;
    const basisCurve = ex.basis_curve || [];
    const lastBasis = basisCurve.length ? basisCurve[basisCurve.length - 1][1] : 0;
    let minBasis = lastBasis;
    let maxBasis = lastBasis;
    for (const [, bp] of basisCurve) {
      if (bp < minBasis) minBasis = bp;
      if (bp > maxBasis) maxBasis = bp;
    }

    fillKpi(kpi, [
      {
        label: '净年化',
        value: fmtPct(m.cagr_pct, 2, true),
        sub: `总收益 ${fmtPct(m.total_return_pct, 2, true)} · 夏普 ${fmtNum(m.sharpe, 2)}`,
      },
      {
        label: '累计资金费',
        value: fmtUsd(ex.total_funding || 0),
        term: '资金费率',
        sub: `共 ${(ex.funding_series || []).length} 次结算 · 手续费 ${fmtUsd(m.total_fees)}`,
      },
      {
        label: '基差敞口',
        value: fmtBps(lastBasis, 1, true),
        term: '基差',
        sub: `区间 ${fmtBps(minBasis, 1, true)} ~ ${fmtBps(maxBasis, 1, true)}`,
      },
      {
        label: '保证金占用',
        value: fmtPct(marginUsedPct, 1),
        sub: `最低保证金率 ${minRatioText}`,
      },
    ]);

    const barTimes = (dataset.bars || []).map((b) => b[0]);
    const ledger = ex.ledger || [];
    const points = ledger.map((row) => [row.t, row.funding_cum]);
    const eventsByIndex = new Map();
    for (const ev of ex.funding_series || []) {
      const idx = lastIndexAtOrBefore(barTimes, ev.t);
      if (idx < 1 || idx > barTimes.length - 1) continue;
      // `points` comes from `ledger`, which starts at bar index 1.
      const pointIdx = idx - 1;
      const prev = eventsByIndex.get(pointIdx);
      if (prev) {
        eventsByIndex.set(pointIdx, {
          t: ev.t,
          effective_rate: ev.effective_rate,
          cashflow: prev.cashflow + ev.cashflow,
        });
      } else {
        eventsByIndex.set(pointIdx, ev);
      }
    }
    fundingChart.setData({
      points,
      eventsByIndex,
      timeframe: dataset.timeframe,
    });
    basisChart.setData({
      data: basisCurve,
      timeframe: dataset.timeframe,
    });

    // Dual-leg summary table
    const fills = res.fills || [];
    const spotBuy = fills.find((f) => f.leg === 'spot' && f.side === 'buy');
    const perpShort = fills.find((f) => f.leg === 'perp' && f.side === 'short');
    const spotFees = fills.filter((f) => f.leg === 'spot').reduce((a, f) => a + f.fee, 0);
    const perpFees = fills.filter((f) => f.leg === 'perp').reduce((a, f) => a + f.fee, 0);
    const lastLedger = ledger.length ? ledger[ledger.length - 1] : null;
    const lastClose = Array.isArray(dataset.bars) && dataset.bars.length
      ? dataset.bars[dataset.bars.length - 1][4]
      : 0;
    const basisEntry = ledger.length ? ledger[0].basis_bps : 0;
    const basisLast = lastLedger ? lastLedger.basis_bps : 0;
    const spotValueLast = lastLedger ? lastLedger.spot_value : (ex.spot_qty || 0) * lastClose;
    const perpValueLast =
      (ex.perp_qty || 0) * lastClose * (1 + (basisLast || 0) / 10000);
    const netDeltaUsd = spotValueLast - perpValueLast;
    const netQty = (ex.spot_qty || 0) - (ex.perp_qty || 0);
    const spotPnlLast = lastLedger ? lastLedger.spot_pnl : 0;
    const perpPnlLast = lastLedger ? lastLedger.perp_pnl : 0;
    const fundingLast = lastLedger ? lastLedger.funding_cum : 0;

    const summaryRows = [
      {
        item: '方向 / 杠杆',
        spot: '现货多头（1x）',
        perp: `永续空头（${lever.toFixed(1)}x）`,
        net: 'Delta中性',
      },
      {
        item: '数量',
        spot: fmtNum(ex.spot_qty || 0, 5),
        perp: fmtNum(ex.perp_qty || 0, 5),
        net: `${fmtNum(netQty, 5)}（币本位差）`,
      },
      {
        item: '开仓价',
        spot: fmtUsd(spotBuy?.price || 0, 2),
        perp: fmtUsd(perpShort?.price || 0, 2),
        net: `开仓基差 ${fmtBps(basisEntry, 2, true)}`,
      },
      {
        item: '名义本金（敞口）',
        spot: fmtUsd(spotValueLast, 2),
        perp: fmtUsd(perpValueLast, 2),
        net: `净Delta ${fmtUsd(netDeltaUsd, 2)}`,
      },
      {
        item: '手续费',
        spot: fmtUsd(spotFees, 2),
        perp: fmtUsd(perpFees, 2),
        net: fmtUsd(spotFees + perpFees, 2),
      },
      {
        item: '浮动盈亏',
        spot: fmtUsd(spotPnlLast, 2),
        perp: fmtUsd(perpPnlLast, 2),
        net: fmtUsd(spotPnlLast + perpPnlLast, 2),
      },
      {
        item: '累计资金费',
        spot: '—',
        perp: fmtUsd(fundingLast, 2),
        net: fmtUsd(fundingLast, 2),
      },
      {
        item: '当前权益',
        spot: '—',
        perp: '—',
        net: fmtUsd(m.final_equity, 2),
      },
    ];

    tableBody.innerHTML = '';
    tableBody.appendChild(
      createTable({
        columns: [
          { key: 'item', label: '项目' },
          { key: 'spot', label: '现货多头', align: 'right', mono: true },
          { key: 'perp', label: '永续空头', align: 'right', mono: true },
          { key: 'net', label: '净 Delta / 合计', align: 'right', mono: true },
        ],
        rows: summaryRows,
      }),
    );

    const detail = document.createElement('details');
    detail.className = 'ledger-details';
    const summary = document.createElement('summary');
    summary.textContent = `逐根 K 线账本明细（末尾 ${Math.min(12, ledger.length)} 行）`;
    detail.appendChild(summary);
    const detailRows = ledger.slice(-12).map((row) => ({
      t: fmtDateTime(row.t, dataset.timeframe),
      spot_value: fmtUsd(row.spot_value),
      spot_pnl: fmtUsd(row.spot_pnl),
      perp_pnl: fmtUsd(row.perp_pnl),
      funding_cum: fmtUsd(row.funding_cum),
      margin: row.margin_ratio_pct === null || row.margin_ratio_pct === undefined ? '—' : fmtPct(row.margin_ratio_pct, 2),
      equity: fmtUsd(row.equity),
    }));
    detail.appendChild(
      createTable({
        columns: [
          { key: 't', label: '时间（UTC）' },
          { key: 'spot_value', label: '现货价值', align: 'right', mono: true },
          { key: 'spot_pnl', label: '现货盈亏', align: 'right', mono: true },
          { key: 'perp_pnl', label: '永续盈亏', align: 'right', mono: true },
          { key: 'funding_cum', label: '累计资金费', align: 'right', mono: true },
          { key: 'margin', label: '保证金率', align: 'right', mono: true },
          { key: 'equity', label: '权益', align: 'right', mono: true },
        ],
        rows: detailRows,
        emptyText: '暂无逐根 K 线账本',
      }),
    );
    tableBody.appendChild(detail);

    renderCallouts(
      lessons.body,
      stage3Callouts({ result: res, config: request, stressOn: state.stressOn }),
    );
  }

  async function run({ countRun = true } = {}) {
    const id = ++runId;
    if (!dataset) {
      renderEmpty(
        '当前没有带 funding 字段的 1h / 4h 数据集。请确认内置样本已生成，Stage 3 需要每 8 小时资金费结算数据。',
      );
      return;
    }
    const request = {
      strategy: 'funding_arb',
      dataset_id: dataset.dataset_id || datasetSelect.value,
      params: {
        perp_leverage: state.perp_leverage,
        funding_shift: state.stressOn ? -0.0003 : 0.0,
        exit_at_end: true,
      },
      initial_capital: Number(capitalCtrl.getValue()) || CAPITAL,
      fee_bps: state.fee_bps,
      slippage_bps: state.slippage_bps,
    };
    try {
      const res = await postSimulate(request);
      if (id !== runId) return;
      recordSimRun(dataset.dataset_id || request.dataset_id, { countRun });
      if (countRun) markStageMastery(3);
      lastData = { res, request };
      renderResult(res, request);
    } catch (err) {
      if (id !== runId) return;
      renderEmpty(`无法完成资金费率套利回测：${err?.message || '未知错误'}`);
    }
  }

  function setDataset(ds) {
    dataset = ds || null;
    if (dataset && dataset.dataset_id) {
      if (![...datasetSelect.options].some((o) => o.value === dataset.dataset_id)) {
        const o = document.createElement('option');
        o.value = dataset.dataset_id;
        o.textContent = `${dataset.symbol} · ${dataset.timeframe}`;
        datasetSelect.appendChild(o);
      }
      datasetSelect.value = dataset.dataset_id;
    }
    notifyActiveDataset(ctx, dataset);
    run();
  }

  run({ countRun: false });
  return { setDataset, getData: () => lastData, refresh: run };
}

// ===========================================================================
// Stage 4 — Paper trading preview + guardrails + deployment roadmap
// ===========================================================================
export function createStage4(container, ctx = {}) {
  let datasetList = (ctx.datasets || []).map((d) => ({ ...d }));
  let selectedId =
    (ctx.initialDataset && ctx.initialDataset.dataset_id) ||
    datasetList.find((d) => d.dataset_id === 'BTCUSDT_1h')?.dataset_id ||
    datasetList[0]?.dataset_id ||
    '';
  let currentDataset = getDataset(selectedId) || null;
  if (!currentDataset && ctx.initialDataset) currentDataset = ctx.initialDataset;
  if (!selectedId && currentDataset) selectedId = currentDataset.dataset_id || '';

  const state = {
    side: 'buy',
    paperStatus: {
      phase: 'phase_2_planned',
      running: false,
      host: 'Toutais-Linux',
      last_heartbeat: null,
      positions: [],
      equity: null,
      note: '正在读取模拟盘状态…',
    },
  };
  // Positions live in the shared web/js/paper.js store; expose them on state for compatibility.
  Object.defineProperty(state, 'positions', {
    enumerable: true,
    configurable: true,
    get: () => getPaperPositions(),
  });
  let logSeq = 0;
  let guardrailSeq = 0;
  const logs = [];
  const logIndexByKey = new Map();

  function baseCapital() {
    const cap = Number(getProfile()?.capital?.total);
    return Number.isFinite(cap) && cap > 0 ? cap : CAPITAL;
  }

  function riskKeyOf(risk) {
    return `${risk.maxPosPct}|${risk.maxDdPct}|${risk.feeBps}|${risk.slipBps}`;
  }

  function capitalKeyOf(capital) {
    const total = Number(capital?.total);
    const reservePct = Number(capital?.reservePct);
    return `${Number.isFinite(total) ? total : ''}|${
      Number.isFinite(reservePct) ? reservePct : ''
    }`;
  }

  function riskSummaryText(risk = getProfile().risk) {
    const capital = baseCapital();
    const maxExposure = (capital * risk.maxPosPct) / 100;
    return `风险护栏已启用：单笔/累计模拟名义 ≤ 本金 ${fmtUsd(capital, 0)} 的 ${risk.maxPosPct}%（${fmtUsd(
      maxExposure,
      0,
    )}）；最大回撤警戒线 ${risk.maxDdPct}%；默认手续费/滑点 ${risk.feeBps}/${risk.slipBps} bps。`;
  }

  function updatePaperCopy() {
    const risk = getProfile().risk;
    const capital = baseCapital();
    paperSub.textContent = `纸面模拟：参考当前数据集最新收盘价，按 ${risk.feeBps} bps 手续费与 ${risk.slipBps} bps 滑点估算；单笔/累计仓位上限为本金的 ${risk.maxPosPct}%（${fmtUsd(
      capital,
      0,
    )}）、回撤警戒线 ${risk.maxDdPct}%。仅保存在浏览器内存。`;
  }

  const grid = document.createElement('div');
  grid.className = 'stage-grid';
  const main = document.createElement('div');
  main.className = 'stage-main';
  const rail = document.createElement('aside');
  rail.className = 'stage-rail';

  const banner = createCallout({ tone: 'warn', title: '风险提示', text: DISCLAIMER });
  banner.classList.add('stage-risk-banner');

  // ---- Paper trading card ----
  const paperPanel = document.createElement('div');
  paperPanel.className = 'panel stage-paper';
  const paperHead = document.createElement('div');
  paperHead.className = 'panel-head';
  const paperTitleWrap = document.createElement('div');
  const paperTitle = document.createElement('h2');
  paperTitle.className = 'panel-title';
  paperTitle.textContent = '模拟盘下单与持仓预览';
  const paperSub = document.createElement('p');
  paperSub.className = 'panel-sub';
  paperSub.textContent = '纸面模拟：参考当前数据集最新收盘价，按档案风险阈值估算；仅保存在浏览器内存。';
  paperTitleWrap.append(paperTitle, paperSub);
  paperHead.appendChild(paperTitleWrap);
  const paperStatusWrap = document.createElement('div');
  paperStatusWrap.className = 'paper-status';
  paperHead.appendChild(paperStatusWrap);
  const paperBody = document.createElement('div');
  paperBody.className = 'panel-body';

  const ticket = document.createElement('div');
  ticket.className = 'order-ticket';
  const sideSeg = createSegmented({
    options: [
      { value: 'buy', label: '买入开仓' },
      { value: 'sell', label: '卖出开仓' },
    ],
    value: state.side,
    ariaLabel: '模拟单方向',
    onChange: (v) => {
      state.side = v;
      markStageMastery(4);
    },
  });
  sideSeg.el.id = 's4-side';
  const notionalInput = document.createElement('input');
  notionalInput.type = 'number';
  notionalInput.id = 's4-notional';
  notionalInput.className = 'number-input';
  notionalInput.min = '100';
  notionalInput.step = '100';
  notionalInput.value = '2000';
  notionalInput.setAttribute('aria-label', '模拟单名义金额（USD）');
  const refPrice = document.createElement('div');
  refPrice.className = 'ticket-ref';
  refPrice.textContent = '参考价：—';
  const ticketAvailable = document.createElement('div');
  ticketAvailable.id = 's4-available-capital';
  ticketAvailable.className = 'ticket-available';
  ticketAvailable.setAttribute('role', 'status');
  ticketAvailable.setAttribute('aria-live', 'polite');
  ticketAvailable.textContent = '可动用资金 —';
  notionalInput.setAttribute('aria-describedby', 's4-available-capital');
  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'btn btn-primary';
  submitBtn.textContent = '提交模拟单';
  ticket.append(
    makeField('方向', sideSeg.el, 's4-side'),
    makeField('名义金额（USD）', notionalInput, 's4-notional'),
    refPrice,
    ticketAvailable,
    submitBtn,
  );
  paperBody.appendChild(ticket);

  const positionSummary = document.createElement('div');
  positionSummary.className = 'position-summary';
  positionSummary.textContent = '本地模拟持仓 0 笔';
  const positionTableSlot = document.createElement('div');
  paperBody.append(positionSummary, positionTableSlot);
  paperPanel.append(paperHead, paperBody);

  // ---- Guardrail log card ----
  const guardrailPanel = document.createElement('div');
  guardrailPanel.className = 'panel stage-guardrail';
  const guardrailHead = document.createElement('div');
  guardrailHead.className = 'panel-head';
  const guardrailTitleWrap = document.createElement('div');
  const guardrailTitle = document.createElement('h2');
  guardrailTitle.className = 'panel-title';
  guardrailTitle.textContent = '风险护栏日志';
  const guardrailSub = document.createElement('p');
  guardrailSub.className = 'panel-sub';
  guardrailSub.textContent = '记录基准策略最大回撤检查（按档案警戒线）与模拟下单仓位拦截结果。';
  guardrailTitleWrap.append(guardrailTitle, guardrailSub);
  guardrailHead.appendChild(guardrailTitleWrap);
  const guardrailBody = document.createElement('div');
  guardrailBody.className = 'panel-body';
  const guardrailList = document.createElement('ul');
  guardrailList.className = 'log-list';
  guardrailList.setAttribute('aria-live', 'polite');
  guardrailBody.appendChild(guardrailList);
  guardrailPanel.append(guardrailHead, guardrailBody);

  // ---- Roadmap card ----
  const roadmapPanel = document.createElement('div');
  roadmapPanel.className = 'panel stage-roadmap';
  const roadmapHead = document.createElement('div');
  roadmapHead.className = 'panel-head';
  const roadmapTitleWrap = document.createElement('div');
  const roadmapTitle = document.createElement('h2');
  roadmapTitle.className = 'panel-title';
  roadmapTitle.textContent = '两阶段部署路线图';
  const roadmapSub = document.createElement('p');
  roadmapSub.className = 'panel-sub';
  roadmapSub.textContent = '先在桌面端获得完整体验，再把轻量模拟盘守护进程放到 Linux；服务器不承担 Rust 编译。';
  roadmapTitleWrap.append(roadmapTitle, roadmapSub);
  roadmapHead.appendChild(roadmapTitleWrap);
  const roadmapBody = document.createElement('div');
  roadmapBody.className = 'panel-body';
  const roadmapGrid = document.createElement('div');
  roadmapGrid.className = 'roadmap-grid';
  roadmapGrid.innerHTML = `
    <article class="roadmap-card">
      <div class="roadmap-top"><span class="roadmap-phase">Phase 1</span><span class="badge badge-warn">下一阶段</span></div>
      <h3 class="roadmap-title">Tauri 2 桌面端</h3>
      <div class="host-chips"><span class="host-chip">Toutais-Mac</span><span class="host-chip">Toutais-PC</span></div>
      <ul class="roadmap-list">
        <li>复用当前零打包 HTML/CSS/ES 模块前端，不引入额外构建链。</li>
        <li>通过 Tauri 2 原生 <code>invoke()</code> IPC 对齐 <code>bridge.js</code> 的 Tauri 命令（<code>qa_health</code> / <code>qa_list_datasets</code> / <code>qa_fetch_market</code>）。</li>
        <li>本地数据缓存、离线启动与桌面文件读写。</li>
        <li>交付 macOS 与 Windows 桌面安装包。</li>
      </ul>
    </article>
    <div class="roadmap-arrow" aria-hidden="true">→</div>
    <article class="roadmap-card">
      <div class="roadmap-top"><span class="roadmap-phase">Phase 2</span><span class="badge badge-offline">规划中</span></div>
      <h3 class="roadmap-title">轻量 Linux 守护进程</h3>
      <div class="host-chips"><span class="host-chip">Toutais-Linux</span></div>
      <ul class="roadmap-list">
        <li>低频模拟盘守护进程，持续输出 <code>/api/paper/status</code> 心跳与持仓。</li>
        <li>资源护栏：严格限制在 <strong>2 vCPU / 2 GiB</strong> 以内。</li>
        <li>服务器不编译 Rust：仅运行预构建产物与 Python 标准库引擎。</li>
        <li>适合 24/7 常驻，集中记录风控日志与告警。</li>
      </ul>
    </article>
  `;
  roadmapBody.appendChild(roadmapGrid);
  roadmapPanel.append(roadmapHead, roadmapBody);

  main.append(banner, paperPanel, guardrailPanel, roadmapPanel);

  // ---- Rail controls: dataset picker + fetch form + data summary ----
  const controls = makePanel('数据源与获取', 'rail-controls');
  const controlsHint = document.createElement('p');
  controlsHint.className = 'panel-sub';
  controlsHint.textContent = '选择教学样本数据集，或在连接本地引擎时抓取最新 K 线。';
  controls.body.appendChild(controlsHint);

  function rebuildDatasetSelect() {
    if (!datasetList.length) {
      datasetSelect.innerHTML = '<option value="">暂无可用数据集</option>';
      datasetSelect.value = '';
      return;
    }
    datasetSelect.innerHTML = '';
    for (const d of datasetList) {
      const o = document.createElement('option');
      o.value = d.dataset_id;
      o.textContent = `${d.symbol} · ${d.timeframe} · ${d.bars ?? '?'} 根${d.has_funding ? ' · 含资金费' : ''}`;
      if (d.dataset_id === selectedId) o.selected = true;
      datasetSelect.appendChild(o);
    }
    datasetSelect.value = selectedId;
  }

  const datasetSelect = document.createElement('select');
  datasetSelect.id = 's4-dataset';
  datasetSelect.className = 'select-input';
  datasetSelect.addEventListener('change', () => {
    markStageMastery(4);
    selectedId = datasetSelect.value;
    currentDataset = getDataset(selectedId) || (ctx.initialDataset?.dataset_id === selectedId ? ctx.initialDataset : null);
    notifyActiveDataset(ctx, currentDataset);
    updateTicketReference();
    renderPositions();
    updateDataSummary();
    refreshGuardrails();
  });
  controls.body.appendChild(makeField('数据集 / 标的', datasetSelect, 's4-dataset'));
  rebuildDatasetSelect();

  const dataSummary = document.createElement('div');
  dataSummary.className = 'data-summary';
  controls.body.appendChild(dataSummary);

  const fetchDivider = document.createElement('div');
  fetchDivider.className = 'rail-divider';
  fetchDivider.textContent = '获取最新数据（POST /api/fetch · Tauri qa_fetch_market）';
  controls.body.appendChild(fetchDivider);

  const symbols = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  for (const d of datasetList) if (d.symbol) symbols.add(d.symbol);
  const symSelect = makeSelect(
    's4-fetch-symbol',
    [...symbols].sort().map((s) => ({ value: s, label: s })),
    'BTCUSDT',
  );
  const tfSelect = makeSelect(
    's4-fetch-tf',
    ['15m', '1h', '4h', '1d'].map((t) => ({ value: t, label: t })),
    currentDataset?.timeframe || '1h',
  );
  const srcSelect = makeSelect(
    's4-fetch-source',
    [
      { value: 'binance', label: 'Binance' },
      { value: 'okx', label: 'OKX' },
      { value: 'fixture', label: '内置 fixture（重放）' },
    ],
    'binance',
  );
  const limitInput = document.createElement('input');
  limitInput.type = 'number';
  limitInput.id = 's4-fetch-limit';
  limitInput.className = 'number-input';
  limitInput.min = '50';
  limitInput.max = '1500';
  limitInput.step = '50';
  limitInput.value = '500';
  limitInput.setAttribute('aria-label', '获取 K 线数量上限');

  const fetchForm = document.createElement('div');
  fetchForm.className = 'fetch-form';
  fetchForm.append(
    makeField('交易对', symSelect, 's4-fetch-symbol'),
    makeField('时间周期', tfSelect, 's4-fetch-tf'),
    makeField('数据源', srcSelect, 's4-fetch-source'),
    makeField('K 线数量（limit）', limitInput, 's4-fetch-limit'),
  );
  const fetchBtn = document.createElement('button');
  fetchBtn.type = 'button';
  fetchBtn.id = 's4-fetch-btn';
  fetchBtn.className = 'btn btn-primary';
  fetchBtn.textContent = '获取最新数据';
  const fetchNote = document.createElement('div');
  fetchNote.id = 's4-fetch-note';
  fetchNote.className = 'fetch-note';
  fetchForm.appendChild(fetchBtn);
  fetchNote.textContent = '';
  controls.body.append(fetchForm, fetchNote);

  const controlsLessons = makePanel('为什么', 'rail-lessons');
  controlsLessons.body.className = 'panel-body lesson-list';

  rail.append(controls.el, controlsLessons.el);
  grid.append(main, rail);
  container.appendChild(grid);

  // ---- Helper renderers ----
  function updateDataSummary() {
    const d = currentDataset;
    if (!d || !Array.isArray(d.bars) || d.bars.length === 0) {
      dataSummary.textContent = '当前数据集为空：请确认内置教学样本文件已生成。';
      return;
    }
    const start = new Date(d.bars[0][0]).toISOString().slice(0, 10);
    const end = new Date(d.bars[d.bars.length - 1][0]).toISOString().slice(0, 10);
    dataSummary.textContent = `${d.symbol || selectedId} · ${d.timeframe || ''} · ${d.bars.length} 根 K 线 · ${start} → ${end}${
      Array.isArray(d.funding) && d.funding.length ? ` · ${d.funding.length} 次资金费结算` : ''
    }`;
  }

  function updateTicketReference() {
    const closes = currentDataset?.bars;
    if (closes && closes.length > 0) {
      const lastClose = closes[closes.length - 1][4];
      refPrice.textContent = `参考价（最新收盘）：${fmtUsd(lastClose, 2)} · ${currentDataset.symbol || ''} ${currentDataset.timeframe || ''}`;
    } else {
      refPrice.textContent = '参考价：—（暂无数据集）';
    }
  }

  function updateTicketCapital() {
    const profile = getProfile();
    const allocation = computeCapitalAllocation({
      total: baseCapital(),
      reservePct: profile.capital?.reservePct,
      marginLocked: getMarginLocked(),
    });
    const breachPrefix = allocation.overReserve
      ? `已侵占备用金（缺口 ${fmtUsd(allocation.shortfall, 0)}） · `
      : '';
    ticketAvailable.textContent = `${breachPrefix}可动用资金 ${fmtUsd(
      allocation.available,
      0,
    )} · 总资金 ${fmtUsd(allocation.total, 0)} · 备用金 ${fmtUsd(
      allocation.reserve,
      0,
    )} · 持仓占用 ${fmtUsd(allocation.marginLocked, 0)}`;
    ticketAvailable.dataset.available = String(Number(allocation.available.toFixed(2)));
    ticketAvailable.dataset.total = String(Number(allocation.total.toFixed(2)));
    ticketAvailable.dataset.reserve = String(Number(allocation.reserve.toFixed(2)));
    ticketAvailable.dataset.marginLocked = String(
      Number(allocation.marginLocked.toFixed(2)),
    );
    ticketAvailable.classList.toggle('is-over-reserve', allocation.overReserve);
  }

  function renderPaperStatus() {
    const ps = state.paperStatus || {};
    paperStatusWrap.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'status-row';
    row.appendChild(createBadge(ps.phase || 'phase_2_planned', 'offline'));
    row.appendChild(createBadge(ps.running ? '运行中' : '未运行', ps.running ? 'connected' : 'offline'));
    const host = document.createElement('span');
    host.className = 'status-host';
    host.textContent = `主机：${ps.host || 'Toutais-Linux'} · 心跳：${ps.last_heartbeat || '—'}`;
    row.appendChild(host);
    const note = document.createElement('div');
    note.className = 'status-note';
    note.textContent = ps.note || '模拟盘状态由本地引擎 /api/paper/status 提供；离线时展示 Phase 2 规划状态。';
    paperStatusWrap.append(row, note);
  }

  function addGuardrail(tone, text, key = null) {
    if (key && logIndexByKey.has(key)) {
      const idx = logIndexByKey.get(key);
      if (logs[idx]) {
        logs[idx].tone = tone;
        logs[idx].text = text;
        logs[idx].time = new Date();
      }
    } else {
      const entry = {
        id: ++logSeq,
        tone,
        text,
        time: new Date(),
        key,
      };
      logs.push(entry);
      if (key) logIndexByKey.set(key, logs.length - 1);
      if (logs.length > 40) {
        const removed = logs.shift();
        if (removed?.key) logIndexByKey.delete(removed.key);
        for (const [k, v] of logIndexByKey.entries()) logIndexByKey.set(k, v - 1);
      }
    }
    renderGuardrailLog();
  }

  function removeGuardrailKey(key) {
    if (!key || !logIndexByKey.has(key)) return;
    const idx = logIndexByKey.get(key);
    logs.splice(idx, 1);
    logIndexByKey.delete(key);
    for (const [k, v] of logIndexByKey.entries()) {
      if (v > idx) logIndexByKey.set(k, v - 1);
    }
    renderGuardrailLog();
  }

  function renderGuardrailLog() {
    guardrailList.innerHTML = '';
    if (logs.length === 0) {
      const li = document.createElement('li');
      li.className = 'log-empty';
      li.textContent = '暂无护栏记录';
      guardrailList.appendChild(li);
      renderLessons();
      return;
    }
    for (const entry of logs) {
      const li = document.createElement('li');
      li.className = `log-item log-${entry.tone}`;
      const time = document.createElement('span');
      time.className = 'log-time';
      time.textContent = entry.time.toLocaleTimeString('zh-CN', { hour12: false });
      const badge = createBadge(
        entry.tone === 'danger' ? '拦截' : entry.tone === 'warn' ? '警告' : entry.tone === 'up' ? '通过' : '记录',
        entry.tone === 'danger' ? 'down' : entry.tone === 'warn' ? 'warn' : entry.tone === 'up' ? 'connected' : 'offline',
      );
      const text = document.createElement('span');
      text.className = 'log-text';
      text.textContent = entry.text;
      li.append(time, badge, text);
      guardrailList.appendChild(li);
    }
    renderLessons();
  }

  function baseAssetOf(symbol) {
    return (symbol || '').replace(/USDT$/i, '') || 'BASE';
  }

  function renderPositions() {
    const ds = currentDataset;
    const positions = getPaperPositions();
    const rows = [];
    let totalPnl = 0;
    let totalFees = 0;

    for (const p of positions) {
      // Each position is marked against the dataset it was opened on.
      const pds = getDataset(p.datasetId) || ds;
      const mark = pds?.bars?.length ? pds.bars[pds.bars.length - 1][4] : NaN;
      const symbol = p.symbol || pds?.symbol || selectedId;
      const asset = baseAssetOf(symbol);
      const pnl = Number.isFinite(mark)
        ? (p.side === 'buy' ? (mark - p.entry) * p.qty : (p.entry - mark) * p.qty)
        : 0;
      totalPnl += pnl;
      totalFees += p.fee;
      const sideNode = deltaSpan(p.side === 'buy' ? '买入' : '卖出', p.side === 'buy' ? 'up' : 'down');
      const pnlNode = deltaSpan(fmtUsd(pnl), pnl >= 0 ? 'up' : 'down');
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'btn btn-secondary btn-xs';
      actionBtn.textContent = '移除';
      actionBtn.setAttribute('aria-label', `移除模拟持仓 ${p.id}`);
      actionBtn.addEventListener('click', () => {
        const removed = removePaperPosition(p.id);
        if (!removed) return;
        addGuardrail('info', `已移除模拟持仓 #${p.id}（${p.side === 'buy' ? '买入' : '卖出'} ${fmtNum(p.qty, 5)} ${asset}）。`);
        checkExposureRisk();
        checkReserveRisk();
        renderLessons();
      });
      rows.push({
        symbol,
        side: sideNode,
        qty: `${fmtNum(p.qty, 5)} ${asset}`,
        entry: fmtUsd(p.entry, 2),
        mark: fmtUsd(mark, 2),
        notional: fmtUsd(p.notional, 2),
        fee: fmtUsd(p.fee, 2),
        pnl: pnlNode,
        action: actionBtn,
      });
    }

    // Surface any positions reported by the (future) engine paper daemon.
    for (const sp of state.paperStatus.positions || []) {
      if (!sp || typeof sp !== 'object') continue;
      rows.push({
        symbol: String(sp.symbol || sp.dataset_id || '—'),
        side: String(sp.side || '—'),
        qty: String(sp.qty ?? '—'),
        entry: sp.entry_price != null ? fmtUsd(Number(sp.entry_price), 2) : '—',
        mark: sp.mark_price != null ? fmtUsd(Number(sp.mark_price), 2) : '—',
        notional: sp.notional != null ? fmtUsd(Number(sp.notional), 2) : '—',
        fee: sp.fee != null ? fmtUsd(Number(sp.fee), 2) : '—',
        pnl: sp.pnl != null ? fmtUsd(Number(sp.pnl), 2) : '—',
        action: '—',
      });
    }

    positionSummary.textContent = `本地模拟持仓 ${positions.length} 笔 · 浮动盈亏 ${fmtUsd(totalPnl)} · 累计手续费 ${fmtUsd(totalFees)}`;
    positionTableSlot.innerHTML = '';
    positionTableSlot.appendChild(
      createTable({
        columns: [
          { key: 'symbol', label: '标的' },
          { key: 'side', label: '方向' },
          { key: 'qty', label: '数量', align: 'right', mono: true },
          { key: 'entry', label: '开仓价', align: 'right', mono: true },
          { key: 'mark', label: '现价', align: 'right', mono: true },
          { key: 'notional', label: '名义', align: 'right', mono: true },
          { key: 'fee', label: '手续费', align: 'right', mono: true },
          { key: 'pnl', label: '浮动盈亏', align: 'right', mono: true },
          { key: 'action', label: '操作', align: 'center' },
        ],
        rows,
        emptyText: '暂无模拟持仓：提交一笔模拟单开始观察纸面盈亏。',
      }),
    );
  }

  async function refreshGuardrails() {
    const ds = currentDataset;
    if (!ds || !Array.isArray(ds.bars) || ds.bars.length < 5) return;
    const seq = ++guardrailSeq;
    const risk = getProfile().risk;
    const threshold = risk.maxDdPct;
    const hasFunding = Array.isArray(ds.funding) && ds.funding.length > 0;
    const strategy = hasFunding ? 'funding_arb' : 'dual_ma';
    const params = hasFunding
      ? { perp_leverage: 2, funding_shift: 0, exit_at_end: true }
      : { fast: 20, slow: 50, cooldown_bars: 0 };
    const key = `baseline-${selectedId}`;
    addGuardrail(
      'info',
      `正在检查 ${ds.symbol || selectedId} 基准策略最大回撤（档案警戒线 ${threshold}%）…`,
      key,
    );
    try {
      const res = await postSimulate({
        strategy,
        dataset_id: ds.dataset_id || selectedId,
        params,
        initial_capital: baseCapital(),
        fee_bps: risk.feeBps,
        slippage_bps: risk.slipBps,
      });
      if (seq !== guardrailSeq) return;
      const dd = res.metrics.max_drawdown_pct;
      const over = dd > threshold;
      addGuardrail(
        over ? 'danger' : 'up',
        `基准策略（${hasFunding ? `资金费率套利 ${params.perp_leverage}x` : `双均线 ${params.fast}/${params.slow}`}）最大回撤 ${dd.toFixed(2)}% ${
          over ? '超过' : '低于'
        } ${threshold}% 警戒线 → ${over ? '建议降低仓位' : '护栏通过'}。`,
        key,
      );
    } catch (err) {
      if (seq !== guardrailSeq) return;
      addGuardrail('warn', `无法计算基准护栏：${err?.message || '未知错误'}`, key);
    }
  }

  function checkExposureRisk() {
    const risk = getProfile().risk;
    const capital = baseCapital();
    const cap = (capital * risk.maxPosPct) / 100;
    const openExposure = getMarginLocked();
    const positions = getPaperPositions();
    const key = 'exposure-risk';
    if (positions.length > 0 && openExposure > cap + 1e-9) {
      addGuardrail(
        'danger',
        `存量模拟持仓累计名义 ${fmtUsd(openExposure)} 超过当前仓位上限 ${fmtUsd(
          cap,
          0,
        )}（本金 ${fmtUsd(capital, 0)} 的 ${risk.maxPosPct}%），请减仓或移除持仓。`,
        key,
      );
    } else {
      removeGuardrailKey(key);
    }
  }

  function checkReserveRisk() {
    const profile = getProfile();
    const allocation = computeCapitalAllocation({
      total: baseCapital(),
      reservePct: profile.capital?.reservePct,
      marginLocked: getMarginLocked(),
    });
    const key = 'reserve-risk';
    if (allocation.overReserve) {
      addGuardrail(
        'danger',
        `已侵占备用金红线：持仓占用 ${fmtUsd(allocation.marginLocked, 0)} 超过总资金 ${fmtUsd(
          allocation.total,
          0,
        )} − 备用金 ${fmtUsd(allocation.reserve, 0)}，缺口 ${fmtUsd(
          allocation.shortfall,
          0,
        )}；请平掉部分模拟持仓、提高总资金，或适度调低备用金比例以恢复可动用资金。`,
        key,
      );
    } else {
      removeGuardrailKey(key);
    }
  }

  function applyPaperOrder() {
    const ds = currentDataset;
    if (!ds || !Array.isArray(ds.bars) || ds.bars.length === 0) {
      showToast('暂无数据集，无法估算模拟成交价', 'danger');
      return;
    }
    markStageMastery(4);
    const notional = Number(notionalInput.value);
    if (!Number.isFinite(notional) || notional <= 0) {
      showToast('请输入大于 0 的名义金额', 'warn');
      return;
    }
    const close = ds.bars[ds.bars.length - 1][4];
    const symbol = ds.symbol || selectedId;
    const baseAsset = baseAssetOf(symbol);
    const datasetId = ds.dataset_id || selectedId;
    const profile = getProfile();
    const risk = profile.risk;
    const capital = baseCapital();
    const maxExposure = (capital * risk.maxPosPct) / 100;
    const openExposure = getMarginLocked();
    const totalExposure = openExposure + notional;
    if (notional > maxExposure || totalExposure > maxExposure) {
      const detail =
        notional > maxExposure
          ? `单笔名义 ${fmtUsd(notional)}`
          : `现有敞口 ${fmtUsd(openExposure)} + 新单 ${fmtUsd(notional)} = ${fmtUsd(totalExposure)}`;
      addGuardrail(
        'danger',
        `仓位拦截：${detail} 超过本金 ${fmtUsd(capital, 0)} 的 ${risk.maxPosPct}% 单笔/累计仓位上限（${fmtUsd(
          maxExposure,
          0,
        )}），模拟单被拒绝。`,
      );
      showToast(`仓位拦截：单笔与累计名义合计不得超过 ${fmtUsd(maxExposure, 0)}`, 'danger');
      return;
    }
    const allocation = computeCapitalAllocation({
      total: capital,
      reservePct: profile.capital?.reservePct,
      marginLocked: getMarginLocked(),
    });
    if (notional > allocation.available + 1e-9) {
      addGuardrail(
        'danger',
        `备用金保护拦截：新单名义 ${fmtUsd(notional, 0)} 超过可动用资金 ${fmtUsd(
          allocation.available,
          0,
        )}（总资金 ${fmtUsd(allocation.total, 0)} − 备用金 ${fmtUsd(
          allocation.reserve,
          0,
        )} − 持仓占用 ${fmtUsd(
          allocation.marginLocked,
          0,
        )}），将侵占备用金红线，模拟单被拒绝。建议：将下单名义金额调至 ≤ ${fmtUsd(
          allocation.available,
          0,
        )}，或先平掉部分持仓，或在右上角「${profile.name || 'Toutais'}」档案中提高总资金或调低备用金比例。`,
      );
      showToast(`备用金保护：新单不得超过可动用资金 ${fmtUsd(allocation.available, 0)}`, 'danger');
      return;
    }
    const feeRate = risk.feeBps / 10000;
    const slip = risk.slipBps / 10000;
    const fill = state.side === 'buy' ? close * (1 + slip) : close * (1 - slip);
    const qty = notional / fill;
    const fee = notional * feeRate;
    const pos = {
      id: nextPaperPositionId(),
      side: state.side,
      qty,
      entry: fill,
      notional,
      fee,
      openedAt: Date.now(),
      symbol,
      datasetId,
    };
    addPaperPosition(pos);
    addGuardrail(
      'up',
      `模拟单通过：${state.side === 'buy' ? '买入' : '卖出'} ${fmtUsd(notional)} @ ${fmtUsd(fill)}，数量 ${fmtNum(qty, 5)} ${baseAsset}（${symbol}），手续费 ${fmtUsd(fee)}（${risk.feeBps} bps + ${risk.slipBps} bps 滑点）；当前累计敞口 ${fmtUsd(totalExposure)}，未超过 ${risk.maxPosPct}% 仓位上限。`,
    );
    checkExposureRisk();
    checkReserveRisk();
    renderPositions();
    updateTicketCapital();
    renderLessons();
    showToast('模拟单已记录到本地持仓账本', 'up');
  }

  function updateFetchAvailability() {
    const mode = getMode();
    const offline = !isEngineConnected();
    fetchBtn.disabled = offline;
    fetchBtn.title = offline ? '离线教学模式不可用' : '';
    if (offline) {
      fetchNote.textContent =
        '离线教学模式：需启动本地引擎（如 uv run python -m engine.server）并刷新页面后，才能调用 POST /api/fetch 获取最新数据；按钮已自动禁用。';
      fetchNote.className = 'fetch-note is-offline';
    } else if (mode === 'tauri') {
      fetchNote.textContent =
        '桌面引擎已连接：点击后将通过 Tauri 原生 qa_fetch_market 抓取最新 K 线，并自动加入数据集列表。';
      fetchNote.className = 'fetch-note is-connected';
    } else {
      fetchNote.textContent =
        '本地引擎已连接：点击后将调用 POST /api/fetch 获取最新 K 线，并自动加入数据集列表。';
      fetchNote.className = 'fetch-note is-connected';
    }
  }

  function renderLessons() {
    const profile = getProfile();
    renderCallouts(
      controlsLessons.body,
      stage4Callouts({
        mode: getMode(),
        paperStatus: state.paperStatus,
        risk: profile.risk,
        profileName: profile.name,
        positions: getPaperPositions(),
        guardrails: logs,
        capital: baseCapital(),
      }),
    );
  }

  fetchBtn.addEventListener('click', async () => {
    if (!isEngineConnected() || fetchBtn.disabled) return;
    const symbol = symSelect.value;
    const timeframe = tfSelect.value;
    const source = srcSelect.value;
    const limit = Math.max(1, Math.trunc(Number(limitInput.value) || 500));
    fetchBtn.disabled = true;
    fetchBtn.textContent = '获取中…';
    try {
      const data = await postFetch({ symbol, timeframe, source, limit });
      const fetchedDataset = data.dataset || null;
      const fetchedBars = data.bars ?? fetchedDataset?.bars?.length ?? 0;
      markStageMastery(4);
      const canonicalDataset = data.dataset_id ? getDataset(data.dataset_id) : null;
      // In Tauri mode a fixture-colliding cache keeps fixture precedence for list/simulation;
      // surface the canonical fixture while logging that live data was cached.
      const fixturePrecedence =
        getMode() === 'tauri' &&
        canonicalDataset &&
        fetchedDataset &&
        canonicalDataset !== fetchedDataset;
      const effectiveDataset = canonicalDataset || fetchedDataset || null;
      const effectiveBars = Array.isArray(effectiveDataset?.bars)
        ? effectiveDataset.bars.length
        : fetchedBars;
      showToast(
        fixturePrecedence
          ? `已获取 ${data.symbol || symbol} ${data.timeframe || timeframe} · ${fetchedBars} 根（已写入缓存；同名内置样本优先）`
          : `已获取 ${data.symbol || symbol} ${data.timeframe || timeframe} · ${fetchedBars} 根`,
        'up',
      );
      const summary = {
        dataset_id: data.dataset_id,
        symbol: effectiveDataset?.symbol || data.symbol || symbol,
        timeframe: effectiveDataset?.timeframe || data.timeframe || timeframe,
        start: effectiveDataset?.start ?? data.start,
        end: effectiveDataset?.end ?? data.end,
        bars: effectiveBars,
        has_funding:
          Array.isArray(effectiveDataset?.funding) && effectiveDataset.funding.length > 0,
        source: effectiveDataset?.source || data.source || source,
      };
      const idx = datasetList.findIndex((d) => d.dataset_id === summary.dataset_id);
      if (idx >= 0) datasetList[idx] = summary;
      else datasetList.push(summary);
      selectedId = summary.dataset_id;
      currentDataset = effectiveDataset || data.dataset || null;
      notifyActiveDataset(ctx, currentDataset);
      rebuildDatasetSelect();
      updateDataSummary();
      updateTicketReference();
      renderPositions();
      addGuardrail(
        'info',
        fixturePrecedence
          ? `数据拉取成功：${data.symbol || symbol} ${data.timeframe || timeframe} · ${fetchedBars} 根（source=${data.source || source}）；实时数据已写入本地缓存，但列表与模拟优先使用同名内置样本 ${summary.dataset_id}（${effectiveBars} 根）。`
          : `数据拉取成功：${summary.symbol} ${summary.timeframe} · ${fetchedBars} 根（source=${summary.source}）。`,
      );
      refreshGuardrails();
    } catch (err) {
      const msg = err?.message || '未知错误';
      showToast(`获取失败：${msg}`, 'danger');
      addGuardrail('warn', `获取最新数据失败：${msg}`);
    } finally {
      fetchBtn.textContent = '获取最新数据';
      updateFetchAvailability();
    }
  });

  submitBtn.addEventListener('click', applyPaperOrder);
  notionalInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyPaperOrder();
  });

  function syncPaperDependentUI() {
    updateTicketCapital();
    renderPositions();
    checkExposureRisk();
    checkReserveRisk();
    renderLessons();
  }

  const unsubMode = onModeChange(() => {
    updateFetchAvailability();
    renderLessons();
  });

  // ---- Initial wiring ----
  updateFetchAvailability();
  updateTicketReference();
  updateDataSummary();
  updatePaperCopy();
  updateTicketCapital();
  addGuardrail('info', riskSummaryText(), 'risk-summary');
  renderPaperStatus();
  renderPositions();
  checkExposureRisk();
  checkReserveRisk();
  renderLessons();
  refreshGuardrails();

  const unsubPaper = subscribePaper(() => {
    syncPaperDependentUI();
  });

  let lastRiskKey = riskKeyOf(getProfile().risk);
  let lastCapitalKey = capitalKeyOf(getProfile().capital);
  let lastProfileName = getProfile().name;
  const unsubProfile = subscribeProfile((profile) => {
    const nameChanged = profile.name !== lastProfileName;
    const nextRiskKey = riskKeyOf(profile.risk);
    const nextCapitalKey = capitalKeyOf(profile.capital);
    const capitalChanged = nextCapitalKey !== lastCapitalKey;
    const riskChanged = nextRiskKey !== lastRiskKey;
    if (nameChanged) {
      lastProfileName = profile.name;
    }
    if (!riskChanged && !capitalChanged) {
      if (nameChanged) renderLessons();
      return;
    }
    lastRiskKey = nextRiskKey;
    lastCapitalKey = nextCapitalKey;
    updatePaperCopy();
    addGuardrail('info', riskSummaryText(profile.risk), 'risk-summary');
    updateTicketCapital();
    checkExposureRisk();
    checkReserveRisk();
    renderLessons();
    refreshGuardrails();
  });

  getPaperStatus()
    .then((ps) => {
      if (!ps || typeof ps !== 'object') return;
      state.paperStatus = ps;
      renderPaperStatus();
      renderPositions();
      renderLessons();
    })
    .catch(() => {
      /* offline preview already rendered */
    });

  return {
    getState: () => state,
    destroy: () => {
      unsubMode?.();
      unsubProfile?.();
      unsubPaper?.();
    },
  };
}
