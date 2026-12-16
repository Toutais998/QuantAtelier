// QuantAtelier — Stage 0 "基础概念" slide-over drawer with four mini-labs:
// ① K-line anatomy, ② order-book spread, ③ Maker/Taker fees, ④ slippage.

import { fmtUsd, fmtBps, fmtNum, createSliderRow, createTable } from './ui.js';
import { recordBasicsVisit } from './profile.js';

function labShell(index, title, intro) {
  const section = document.createElement('section');
  section.className = 'lab';
  const head = document.createElement('div');
  head.className = 'lab-head';
  const h = document.createElement('h3');
  h.className = 'lab-title';
  h.innerHTML = `<span class="lab-num">${index}</span>${title}`;
  head.appendChild(h);
  const p = document.createElement('p');
  p.className = 'lab-intro';
  p.textContent = intro;
  section.appendChild(head);
  section.appendChild(p);
  return section;
}

function buildCandleLab() {
  const section = labShell(
    '①',
    'K线解剖',
    '一根 K 线记录一段时间内的开盘、最高、最低、收盘四个价格。把鼠标移到右侧任意蜡烛上（或用 Tab 聚焦），观察 OHLC 的变化。',
  );

  const grid = document.createElement('div');
  grid.className = 'candle-lab-grid';

  const figure = document.createElement('div');
  figure.className = 'anatomy-figure';
  figure.innerHTML = `
    <svg viewBox="0 0 200 210" role="img" aria-label="K线解剖示意图：最高价、最低价、开盘价、收盘价、上影线、下影线和实体">
      <line x1="100" y1="22" x2="100" y2="188" stroke="#157F56" stroke-width="2" />
      <rect x="84" y="62" width="32" height="78" rx="1" fill="#157F56" />
      <line x1="100" y1="22" x2="136" y2="32" stroke="#5C6670" stroke-width="1" stroke-dasharray="3 3" />
      <text x="140" y="36" font-size="11" fill="#5C6670">最高价 High</text>
      <line x1="100" y1="188" x2="136" y2="180" stroke="#5C6670" stroke-width="1" stroke-dasharray="3 3" />
      <text x="140" y="184" font-size="11" fill="#5C6670">最低价 Low</text>
      <line x1="84" y1="62" x2="64" y2="52" stroke="#5C6670" stroke-width="1" />
      <text x="4" y="48" font-size="11" fill="#157F56">收盘价 Close</text>
      <line x1="84" y1="140" x2="64" y2="152" stroke="#5C6670" stroke-width="1" />
      <text x="4" y="158" font-size="11" fill="#157F56">开盘价 Open</text>
      <line x1="80" y1="46" x2="52" y2="66" stroke="#5C6670" stroke-width="1" stroke-dasharray="2 2" />
      <text x="4" y="78" font-size="11" fill="#5C6670">上影线</text>
      <line x1="80" y1="168" x2="52" y2="150" stroke="#5C6670" stroke-width="1" stroke-dasharray="2 2" />
      <text x="4" y="142" font-size="11" fill="#5C6670">下影线</text>
      <text x="84" y="204" font-size="11" fill="#5C6670">实体</text>
    </svg>
  `;
  grid.appendChild(figure);

  const interactive = document.createElement('div');
  interactive.className = 'candle-interactive';

  const candles = [
    { o: 100, h: 108, l: 97, c: 105 },
    { o: 105, h: 110, l: 101, c: 102 },
    { o: 102, h: 104, l: 94, c: 96 },
    { o: 96, h: 103, l: 95, c: 101 },
    { o: 101, h: 112, l: 100, c: 110 },
    { o: 110, h: 113, l: 103, c: 105 },
  ];
  const minP = Math.min(...candles.map((c) => c.l));
  const maxP = Math.max(...candles.map((c) => c.h));
  const span = maxP - minP || 1;

  const row = document.createElement('div');
  row.className = 'mini-candles';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', '可悬停的示例 K 线');

  const readout = document.createElement('div');
  readout.className = 'candle-readout';
  readout.setAttribute('aria-live', 'polite');

  const buttons = [];
  const renderReadout = (c, idx) => {
    const up = c.c >= c.o;
    const body = Math.abs(c.c - c.o);
    const range = c.h - c.l;
    readout.innerHTML = `
      <div class="readout-title">第 ${idx + 1} 根 · ${up ? '阳线（收 ≥ 开）' : '阴线（收 < 开）'}</div>
      <div class="readout-grid">
        <span>开盘 Open</span><strong>${c.o.toFixed(2)}</strong>
        <span>最高 High</span><strong>${c.h.toFixed(2)}</strong>
        <span>最低 Low</span><strong>${c.l.toFixed(2)}</strong>
        <span>收盘 Close</span><strong>${c.c.toFixed(2)}</strong>
        <span>实体幅度</span><strong>${body.toFixed(2)}</strong>
        <span>全幅振幅</span><strong>${range.toFixed(2)}</strong>
      </div>
      <p class="readout-note">${up ? '阳线：收盘高于开盘，实体涂绿（本工坊配色）。' : '阴线：收盘低于开盘，实体涂红（本工坊配色）。'} 上下影线分别记录盘中最高与最低价。</p>
    `;
  };

  candles.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-candle';
    btn.setAttribute('aria-label', `第 ${idx + 1} 根 K 线，开盘 ${c.o}，最高 ${c.h}，最低 ${c.l}，收盘 ${c.c}`);
    const up = c.c >= c.o;
    const bodyTop = ((maxP - Math.max(c.o, c.c)) / span) * 100;
    const bodyHeight = Math.max(4, (Math.abs(c.c - c.o) / span) * 100);
    const wickTop = ((maxP - c.h) / span) * 100;
    const wickHeight = Math.max(6, ((c.h - c.l) / span) * 100);
    btn.innerHTML = `
      <span class="mc-wick ${up ? 'up' : 'down'}" style="top:${wickTop}%;height:${wickHeight}%"></span>
      <span class="mc-body ${up ? 'up' : 'down'}" style="top:${bodyTop}%;height:${bodyHeight}%"></span>
    `;
    btn.setAttribute('aria-pressed', idx === 0 ? 'true' : 'false');
    const activate = () => {
      buttons.forEach((b) => {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      btn.classList.add('is-active');
      renderReadout(c, idx);
    };
    btn.addEventListener('mouseenter', activate);
    btn.addEventListener('focus', activate);
    btn.addEventListener('click', activate);
    buttons.push(btn);
    row.appendChild(btn);
  });

  interactive.appendChild(row);
  interactive.appendChild(readout);
  grid.appendChild(interactive);
  section.appendChild(grid);
  renderReadout(candles[0], 0);
  buttons[0].classList.add('is-active');
  return section;
}

function buildSpreadLab() {
  const section = labShell(
    '②',
    '盘口买卖价差',
    '买一价与卖一价之间的差距就是价差。价差越宽，立即成交的成本越高；拖动价差滑块观察盘口与 bps 的变化。',
  );

  const midPrice = 68000;
  const state = { spreadBps: 8 };

  const readout = document.createElement('div');
  readout.className = 'spread-readout';
  const ladder = document.createElement('div');
  ladder.className = 'orderbook';

  const slider = createSliderRow({
    id: 'basics-spread-bps',
    label: '买卖价差（bps）',
    min: 1,
    max: 50,
    step: 1,
    value: state.spreadBps,
    format: (v) => `${v.toFixed(0)} bps`,
    onInput: (v) => {
      state.spreadBps = v;
      render();
    },
  });

  const depthSeq = [0.9, 1.4, 0.65, 1.1, 0.8];
  const render = () => {
    const half = state.spreadBps / 2;
    const bestAsk = midPrice * (1 + half / 10000);
    const bestBid = midPrice * (1 - half / 10000);
    const actualSpread = bestAsk - bestBid;
    const actualBps = (actualSpread / midPrice) * 10000;
    readout.innerHTML = `
      <div class="spread-big">${actualBps.toFixed(1)} <span>bps</span></div>
      <div class="spread-sub">中间价 ${fmtUsd(midPrice, 0)} · 价差 ${fmtUsd(actualSpread, 2)}</div>
    `;
    ladder.innerHTML = '';
    const makeRow = (side, price, depth, label) => {
      const row = document.createElement('div');
      row.className = `ob-row ob-${side}`;
      const lab = document.createElement('span');
      lab.className = 'ob-label';
      lab.textContent = label;
      const priceEl = document.createElement('span');
      priceEl.className = 'ob-price';
      priceEl.textContent = price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const sizeWrap = document.createElement('span');
      sizeWrap.className = 'ob-size-wrap';
      const bar = document.createElement('span');
      bar.className = 'ob-bar';
      bar.style.width = `${Math.round((depth / 1.4) * 100)}%`;
      const size = document.createElement('span');
      size.className = 'ob-size';
      size.textContent = `${depth.toFixed(2)} BTC`;
      sizeWrap.appendChild(bar);
      sizeWrap.appendChild(size);
      row.appendChild(lab);
      row.appendChild(priceEl);
      row.appendChild(sizeWrap);
      return row;
    };
    // asks: level 5 down to 1 (higher price at top)
    for (let i = 5; i >= 1; i -= 1) {
      const price = bestAsk * (1 + ((i - 1) * 2) / 10000);
      ladder.appendChild(makeRow('ask', price, depthSeq[i - 1], `卖 ${i}`));
    }
    const midRow = document.createElement('div');
    midRow.className = 'ob-mid';
    midRow.innerHTML = `<span>中间价</span><strong>${fmtUsd(midPrice, 0)}</strong><span>价差 ${actualBps.toFixed(1)} bps</span>`;
    ladder.appendChild(midRow);
    for (let i = 1; i <= 5; i += 1) {
      const price = bestBid * (1 - ((i - 1) * 2) / 10000);
      ladder.appendChild(makeRow('bid', price, depthSeq[i - 1], `买 ${i}`));
    }
  };

  section.appendChild(slider.el);
  const content = document.createElement('div');
  content.className = 'spread-grid';
  content.appendChild(readout);
  content.appendChild(ladder);
  section.appendChild(content);
  render();
  return section;
}

function buildFeeLab() {
  const section = labShell(
    '③',
    'Maker/Taker 费率对比',
    '同一个成交额，挂单（Maker）与吃单（Taker）的费率不同。输入单笔名义金额与成交次数，看看累计费用差距会放大多少。',
  );

  const state = { notional: 10000, turnover: 50 };
  const form = document.createElement('div');
  form.className = 'lab-form';

  const mkInput = (id, label, value, min, max, step) => {
    const wrap = document.createElement('label');
    wrap.className = 'field';
    wrap.htmlFor = id;
    const span = document.createElement('span');
    span.textContent = label;
    const input = document.createElement('input');
    input.type = 'number';
    input.id = id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    wrap.appendChild(span);
    wrap.appendChild(input);
    return { wrap, input };
  };

  const notionalField = mkInput('basics-fee-notional', '单笔名义金额（USD）', state.notional, 100, 10000000, 100);
  const turnoverField = mkInput('basics-fee-turnover', '累计成交次数（换手）', state.turnover, 1, 5000, 1);
  form.appendChild(notionalField.wrap);
  form.appendChild(turnoverField.wrap);

  const tableSlot = document.createElement('div');
  const note = document.createElement('div');
  note.className = 'lab-note';

  const makerBps = 2;
  const takerBps = 5;
  const render = () => {
    const notional = Math.max(0, Number(notionalField.input.value) || 0);
    const turnover = Math.max(0, Math.trunc(Number(turnoverField.input.value) || 0));
    state.notional = notional;
    state.turnover = turnover;
    const rows = [
      { name: 'Maker（挂单）', bps: makerBps },
      { name: 'Taker（吃单）', bps: takerBps },
    ].map((r) => {
      const rate = r.bps / 10000;
      const per = notional * rate;
      const total = per * turnover;
      return {
        name: r.name,
        bps: fmtBps(r.bps, 0),
        per: fmtUsd(per),
        total: fmtUsd(total),
        share: `${(total / (notional || 1) * 100).toFixed(2)}%`,
      };
    });
    const diff = notional * ((takerBps - makerBps) / 10000) * turnover;
    tableSlot.innerHTML = '';
    tableSlot.appendChild(
      createTable({
        columns: [
          { key: 'name', label: '订单类型' },
          { key: 'bps', label: '单边费率', align: 'right' },
          { key: 'per', label: '单次费用', align: 'right' },
          { key: 'total', label: '累计费用', align: 'right' },
          { key: 'share', label: '占单笔名义', align: 'right' },
        ],
        rows,
      }),
    );
    note.innerHTML = `示例费率：Maker ${makerBps} bps / Taker ${takerBps} bps。在单笔 ${fmtUsd(notional)}、成交 ${turnover} 次的假设下，吃单比挂单多付 <strong>${fmtUsd(diff)}</strong>。`;
  };

  notionalField.input.addEventListener('input', render);
  turnoverField.input.addEventListener('input', render);

  section.appendChild(form);
  section.appendChild(tableSlot);
  section.appendChild(note);
  render();
  return section;
}

function buildSlippageLab() {
  const section = labShell(
    '④',
    '滑点计算器',
    '订单会逐档吃掉盘口深度，档位越深价格越差。调整下单金额与每档深度，估算实际成交均价与滑点成本（bps）。',
  );

  const midPrice = 68000;
  const offsetsBps = [0, 1, 2, 3, 4];
  const state = { orderSize: 25000, depthPerLevel: 15000 };

  const readout = document.createElement('div');
  readout.className = 'slippage-readout';
  const bars = document.createElement('div');
  bars.className = 'slippage-levels';

  const orderSlider = createSliderRow({
    id: 'basics-slip-size',
    label: '下单金额（USD）',
    min: 1000,
    max: 500000,
    step: 1000,
    value: state.orderSize,
    format: (v) => fmtUsd(v, 0),
    onInput: (v) => {
      state.orderSize = v;
      render();
    },
  });
  const depthSlider = createSliderRow({
    id: 'basics-slip-depth',
    label: '每档盘口深度（USD）',
    min: 1000,
    max: 100000,
    step: 1000,
    value: state.depthPerLevel,
    format: (v) => fmtUsd(v, 0),
    onInput: (v) => {
      state.depthPerLevel = v;
      render();
    },
  });

  const render = () => {
    const orderSize = state.orderSize;
    const depth = state.depthPerLevel;
    let remaining = orderSize;
    let filled = 0;
    let baseQty = 0;
    const levelFills = [];
    for (const off of offsetsBps) {
      const take = Math.min(remaining, depth);
      const price = midPrice * (1 + off / 10000);
      if (take > 0) {
        filled += take;
        baseQty += take / price;
        levelFills.push({ off, take, price });
        remaining -= take;
      } else {
        levelFills.push({ off, take: 0, price });
      }
      if (remaining <= 0) break;
    }
    while (levelFills.length < offsetsBps.length) {
      const off = offsetsBps[levelFills.length];
      levelFills.push({ off, take: 0, price: midPrice * (1 + off / 10000) });
    }
    const avgPrice = baseQty > 0 ? filled / baseQty : midPrice;
    const slipBps = (avgPrice / midPrice - 1) * 10000;
    // Extra USD paid versus filling the whole order at the mid price.
    const slipCost = filled * (avgPrice / midPrice - 1);
    const partial = remaining > 0.01;

    readout.innerHTML = `
      <div class="slip-metrics">
        <div><span>预估成交均价</span><strong>${fmtUsd(avgPrice, 2)}</strong></div>
        <div><span>滑点成本</span><strong class="${slipBps > 3 ? 'tone-down' : 'tone-warn'}">${fmtBps(slipBps, 2)}</strong></div>
        <div><span>滑点金额</span><strong>${fmtUsd(slipCost, 2)}</strong></div>
        <div><span>已成交 / 下单</span><strong>${fmtUsd(filled, 0)} / ${fmtUsd(orderSize, 0)}</strong></div>
      </div>
      ${
        partial
          ? `<div class="callout callout-warn"><div class="callout-body">盘口 5 档总深度只有 ${fmtUsd(depth * offsetsBps.length, 0)}，仍有 ${fmtUsd(remaining, 0)} 未成交。真实市场中大单会继续吃更深的档位，滑点进一步上升。</div></div>`
          : `<div class="lab-note">参考中间价 ${fmtUsd(midPrice, 0)}；买入方向逐档吃单，档位偏移 0 / 1 / 2 / 3 / 4 bps，每档深度 ${fmtUsd(depth, 0)}。</div>`
      }
    `;

    bars.innerHTML = '';
    levelFills.forEach((lv, idx) => {
      const row = document.createElement('div');
      row.className = 'slip-level-row';
      const label = document.createElement('span');
      label.className = 'slip-level-label';
      label.textContent = `档 ${idx + 1} · +${lv.off} bps`;
      const track = document.createElement('span');
      track.className = 'slip-track';
      const fill = document.createElement('span');
      fill.className = 'slip-fill';
      const pct = depth > 0 ? Math.round((lv.take / depth) * 100) : 0;
      fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      track.appendChild(fill);
      const val = document.createElement('span');
      val.className = 'slip-level-val';
      val.textContent = `${fmtUsd(lv.take, 0)} @ ${fmtUsd(lv.price, 2)}`;
      row.appendChild(label);
      row.appendChild(track);
      row.appendChild(val);
      bars.appendChild(row);
    });
  };

  section.appendChild(orderSlider.el);
  section.appendChild(depthSlider.el);
  section.appendChild(readout);
  section.appendChild(bars);
  render();
  return section;
}

function setBackgroundInert(active) {
  if (typeof document === 'undefined') return;
  const landmarks = document.querySelectorAll(
    '.app-header, .stepper, #stage-body, .app-footer',
  );
  for (const el of landmarks) {
    if (active) {
      el.setAttribute('inert', '');
      el.inert = true;
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.inert = false;
      el.removeAttribute('aria-hidden');
    }
  }
}

export function initBasics({ openButton = null } = {}) {
  const root = document.getElementById('basics-root') || document.body;
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.hidden = true;

  const drawer = document.createElement('aside');
  drawer.className = 'drawer';
  drawer.id = 'basics-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-labelledby', 'basics-title');
  drawer.setAttribute('aria-hidden', 'true');
  drawer.tabIndex = -1;

  const header = document.createElement('div');
  header.className = 'drawer-header';
  const titleWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.id = 'basics-title';
  title.className = 'drawer-title';
  title.textContent = '基础概念';
  const subtitle = document.createElement('p');
  subtitle.className = 'drawer-subtitle';
  subtitle.textContent = '四个 2 分钟小实验：K线、盘口价差、Maker/Taker 与滑点';
  titleWrap.appendChild(title);
  titleWrap.appendChild(subtitle);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-secondary drawer-close';
  closeBtn.setAttribute('aria-label', '关闭基础概念');
  closeBtn.textContent = '关闭';
  header.appendChild(titleWrap);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'drawer-body';
  body.appendChild(buildCandleLab());
  body.appendChild(buildSpreadLab());
  body.appendChild(buildFeeLab());
  body.appendChild(buildSlippageLab());

  drawer.appendChild(header);
  drawer.appendChild(body);
  root.appendChild(backdrop);
  root.appendChild(drawer);

  let lastFocus = null;
  let isOpen = false;

  const focusables = () =>
    Array.from(
      drawer.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.disabled && el.offsetParent !== null);

  const open = () => {
    if (isOpen) return;
    isOpen = true;
    lastFocus = document.activeElement;
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add('is-open'));
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    setBackgroundInert(true);
    recordBasicsVisit();
    if (openButton) openButton.setAttribute('aria-expanded', 'true');
    setTimeout(() => {
      const first = drawer.querySelector('.drawer-close');
      if (first) first.focus();
    }, 30);
  };

  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    backdrop.classList.remove('is-open');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    setBackgroundInert(false);
    if (openButton) openButton.setAttribute('aria-expanded', 'false');
    setTimeout(() => {
      if (!isOpen) backdrop.hidden = true;
    }, 220);
    if (lastFocus && typeof lastFocus.focus === 'function') {
      lastFocus.focus();
    }
  };

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  if (openButton) {
    openButton.setAttribute('aria-expanded', 'false');
    openButton.setAttribute('aria-controls', 'basics-drawer');
    openButton.addEventListener('click', open);
  }

  return { open, close, isOpen: () => isOpen, el: drawer };
}
