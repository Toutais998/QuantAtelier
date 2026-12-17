// QuantAtelier — Overview dashboard (Stage 0): Trade Replay Theater hero,
// telemetry KPI strip, four-stage learning path and quick rail.

import { createTheater } from './theater.js';
import {
  getProfile,
  getTelemetry,
  subscribeProfile,
  subscribeTelemetry,
  masteryCount,
  levelForCount,
} from './profile.js';
import { createMetricCard, createCallout, createBadge, fmtUsd } from './ui.js';
import { computeCapitalAllocation, createCapitalDonut } from './capital.js';
import { getMarginLocked, subscribePaper } from './paper.js';

const STAGE_CARDS = [
  {
    stage: 1,
    title: '定投基准',
    summary: '固定周期与金额买入，摊薄持仓成本，并与一次性买入、无摩擦基准并排对比。',
    masteryKey: 's1',
    label: '定投基准',
  },
  {
    stage: 2,
    title: '趋势与均值回归',
    summary: '双均线 CTA 与布林带均值回归，支持样本内/样本外切分与过拟合检验。',
    masteryKey: 's2',
    label: '趋势与均值回归',
  },
  {
    stage: 3,
    title: '期现资金费率套利',
    summary: '现货多头 + 永续空头保持 Delta 中性，收取资金费率并监控基差与保证金安全。',
    masteryKey: 's3',
    label: '期现资金费率套利',
  },
  {
    stage: 4,
    title: '模拟盘与部署架构',
    summary: '纸面下单、动态执行风险护栏日志，以及 Tauri 2 → Linux 守护进程路线图。',
    masteryKey: 's4',
    label: '模拟盘与部署架构',
  },
];

function createPanelHead(title, subtitle = '') {
  const head = document.createElement('div');
  head.className = 'panel-head';
  const wrap = document.createElement('div');
  const h = document.createElement('h2');
  h.className = 'panel-title';
  h.textContent = title;
  wrap.appendChild(h);
  if (subtitle) {
    const p = document.createElement('p');
    p.className = 'panel-sub';
    p.textContent = subtitle;
    wrap.appendChild(p);
  }
  head.appendChild(wrap);
  return { head, wrap };
}

export function initOverview(panel, ctx = {}) {
  if (!panel) return null;
  panel.innerHTML = '';

  const grid = document.createElement('div');
  grid.className = 'overview-grid';

  // ------------------------------------------------------------------
  // Row 1 — Hero: Trade Replay Theater
  // ------------------------------------------------------------------
  const hero = document.createElement('section');
  hero.className = 'panel overview-hero';
  const heroHead = createPanelHead(
    '交易执行回放剧场',
    '逐根观看 T 收盘信号与 T+1 开盘成交，直观看见滑点与手续费的影响。',
  );
  const gotoBtn = document.createElement('button');
  gotoBtn.type = 'button';
  gotoBtn.className = 'btn btn-secondary btn-sm overview-goto';
  gotoBtn.id = 'overview-goto-stage';
  let gotoStage = 2;
  const syncGotoButton = (stage) => {
    const n = Number(stage) || 2;
    gotoStage = n;
    gotoBtn.textContent = `前往 Stage ${n} 调参 →`;
    gotoBtn.title = `前往 Stage ${n} 调参`;
  };
  syncGotoButton(2);
  gotoBtn.addEventListener('click', () => {
    if (typeof ctx.onNavigateStage === 'function') ctx.onNavigateStage(gotoStage);
  });
  heroHead.head.appendChild(gotoBtn);
  const heroBody = document.createElement('div');
  heroBody.className = 'panel-body overview-hero-body';
  const theater = createTheater({
    datasetId: 'BTCUSDT_1h',
    initialPreset: 'dual_ma',
    onPresetChange: (preset) => {
      syncGotoButton(preset.stage);
    },
  });
  heroBody.appendChild(theater.el);
  hero.append(heroHead.head, heroBody);

  // ------------------------------------------------------------------
  // Row 2 — 4-up Telemetry KPI Grid
  // ------------------------------------------------------------------
  const kpiSection = document.createElement('section');
  kpiSection.className = 'overview-kpis';
  const kpi = document.createElement('div');
  kpi.className = 'kpi-grid';
  kpiSection.appendChild(kpi);

  function renderKpis() {
    const profile = getProfile();
    const telemetry = getTelemetry();
    const count = masteryCount(profile);
    const level = levelForCount(count);
    const risk = profile.risk;
    const cards = [
      {
        label: '掌握进度',
        value: `${count} / 5`,
        sub: `当前等级 ${level.label}`,
      },
      {
        label: '累计回测次数',
        value: String(telemetry.simRuns),
        sub: '本地浏览器统计',
      },
      {
        label: '已完播回放',
        value: String(telemetry.replaysDone),
        sub: '回放剧场完整播放次数',
      },
      {
        label: '风控阈值',
        value: `${risk.maxDdPct}% / ${risk.maxPosPct}%`,
        sub: `最大回撤警戒 / 单笔仓位上限 · 成本 ${risk.feeBps}/${risk.slipBps} bps`,
      },
    ];
    kpi.innerHTML = '';
    for (const card of cards) kpi.appendChild(createMetricCard(card));
  }

  // ------------------------------------------------------------------
  // Capital allocation mirror (compact donut + 4-bucket numeric legend)
  // ------------------------------------------------------------------
  const capitalPanel = document.createElement('section');
  capitalPanel.className = 'panel overview-capital';
  const capitalHead = createPanelHead(
    '资金配置',
    '按备用金、保证金 / 持仓占用与可动用资金分桶；Stage 4 模拟持仓会实时同步。',
  );
  const capitalEditBtn = document.createElement('button');
  capitalEditBtn.type = 'button';
  capitalEditBtn.className = 'btn btn-secondary btn-sm';
  capitalEditBtn.id = 'overview-capital-edit';
  capitalEditBtn.textContent = '编辑资金配置';
  capitalEditBtn.addEventListener('click', () => {
    if (typeof ctx.openProfile === 'function') {
      ctx.openProfile({ focusId: 'profile-capital-total' });
    } else {
      document.getElementById('open-profile')?.click();
    }
  });
  capitalHead.head.appendChild(capitalEditBtn);
  const capitalBody = document.createElement('div');
  capitalBody.className = 'panel-body overview-capital-body';
  const overviewCapitalMount = document.createElement('div');
  overviewCapitalMount.id = 'overview-capital-donut';
  overviewCapitalMount.className = 'capital-donut-mount';
  const capitalDonut = createCapitalDonut(overviewCapitalMount, {
    idPrefix: 'overview-capital',
    compact: true,
    warningId: 'overview-reserve-warning',
  });
  const capitalSide = document.createElement('div');
  capitalSide.className = 'overview-capital-side';
  const capitalStatus = document.createElement('p');
  capitalStatus.id = 'overview-capital-status';
  capitalStatus.className = 'overview-capital-status';
  capitalStatus.setAttribute('role', 'status');
  capitalStatus.setAttribute('aria-live', 'polite');
  const capitalRules = document.createElement('ul');
  capitalRules.className = 'overview-capital-rules';
  capitalRules.innerHTML = `
    <li><strong>备用金</strong> = 总资金 × 备用金比例（默认 20%），作为黑天鹅缓冲不参与主动交易。</li>
    <li><strong>保证金 / 持仓占用</strong> = Stage 4 未平模拟持仓名义合计，移除持仓后实时释放。</li>
    <li><strong>可动用资金</strong> = max(0, 总资金 − 备用金 − 持仓占用)，Stage 4 新单不得超过该额度。</li>
  `;
  capitalSide.append(capitalStatus, capitalRules);
  capitalBody.append(overviewCapitalMount, capitalSide);
  capitalPanel.append(capitalHead.head, capitalBody);

  // ------------------------------------------------------------------
  // Row 3 (col 1–8) — 4-Stage Learning Path
  // ------------------------------------------------------------------
  const pathPanel = document.createElement('section');
  pathPanel.className = 'panel overview-path';
  const pathHead = createPanelHead(
    '四阶段学习路径',
    '按顺序理解基准、趋势与套利，再进入模拟实盘与部署演练。',
  );
  const pathBody = document.createElement('div');
  pathBody.className = 'panel-body';
  const pathGrid = document.createElement('div');
  pathGrid.className = 'stage-path-grid';
  const pathCards = new Map();

  for (const item of STAGE_CARDS) {
    const card = document.createElement('article');
    card.className = 'stage-summary-card';
    card.dataset.stage = String(item.stage);

    const top = document.createElement('div');
    top.className = 'stage-summary-top';
    const num = document.createElement('span');
    num.className = 'stage-summary-num';
    num.setAttribute('aria-hidden', 'true');
    num.textContent = String(item.stage);
    const title = document.createElement('h3');
    title.className = 'stage-summary-title';
    title.textContent = item.title;
    const badgeSlot = document.createElement('span');
    badgeSlot.className = 'stage-summary-badge';
    top.append(num, title, badgeSlot);

    const summary = document.createElement('p');
    summary.className = 'stage-summary-text';
    summary.textContent = item.summary;

    const actionRow = document.createElement('div');
    actionRow.className = 'stage-summary-actions';
    const enterBtn = document.createElement('button');
    enterBtn.type = 'button';
    enterBtn.className = 'btn btn-secondary btn-sm';
    enterBtn.textContent = '进入';
    enterBtn.setAttribute('aria-label', `进入 Stage ${item.stage} ${item.title}`);
    enterBtn.addEventListener('click', () => {
      if (typeof ctx.onNavigateStage === 'function') ctx.onNavigateStage(item.stage);
    });
    actionRow.appendChild(enterBtn);

    card.append(top, summary, actionRow);
    pathGrid.appendChild(card);
    pathCards.set(item.stage, { card, badgeSlot });
  }

  pathBody.appendChild(pathGrid);
  pathPanel.append(pathHead.head, pathBody);

  // ------------------------------------------------------------------
  // Row 3 (col 9–12) — Quick Rail
  // ------------------------------------------------------------------
  const rail = document.createElement('aside');
  rail.className = 'panel overview-rail';
  const railHead = createPanelHead('快捷入口', '随时打开微实验、重播引导或查看风险纪律。');
  const railBody = document.createElement('div');
  railBody.className = 'panel-body overview-rail-body';

  const basicsBtn = document.createElement('button');
  basicsBtn.type = 'button';
  basicsBtn.className = 'btn btn-secondary overview-quick-btn';
  basicsBtn.id = 'overview-open-basics';
  basicsBtn.textContent = '基础概念微实验';
  basicsBtn.addEventListener('click', () => {
    if (typeof ctx.openBasics === 'function') ctx.openBasics();
    else document.getElementById('open-basics')?.click();
  });

  const tourBtn = document.createElement('button');
  tourBtn.type = 'button';
  tourBtn.className = 'btn btn-secondary overview-quick-btn';
  tourBtn.id = 'overview-replay-tour';
  tourBtn.textContent = '重播 4 步引导';
  tourBtn.addEventListener('click', () => {
    if (typeof ctx.openTour === 'function') ctx.openTour(tourBtn);
    else document.getElementById('open-tour')?.click();
  });

  const riskSlot = document.createElement('div');
  riskSlot.className = 'overview-risk-slot';

  const editRiskBtn = document.createElement('button');
  editRiskBtn.type = 'button';
  editRiskBtn.className = 'btn btn-secondary btn-sm overview-edit-risk';
  editRiskBtn.id = 'overview-edit-profile';
  editRiskBtn.textContent = '编辑风控档案';
  editRiskBtn.addEventListener('click', () => {
    if (typeof ctx.openProfile === 'function') ctx.openProfile();
    else document.getElementById('open-profile')?.click();
  });

  railBody.append(basicsBtn, tourBtn, riskSlot, editRiskBtn);
  rail.append(railHead.head, railBody);

  grid.append(hero, kpiSection, capitalPanel, pathPanel, rail);
  panel.appendChild(grid);

  function renderCapital() {
    const profile = getProfile();
    const allocation = computeCapitalAllocation({
      total: profile.capital.total,
      reservePct: profile.capital.reservePct,
      marginLocked: getMarginLocked(),
    });
    capitalDonut.update(allocation);
    capitalStatus.classList.toggle('is-over-reserve', allocation.overReserve);
    capitalStatus.textContent = allocation.overReserve
      ? `${allocation.warning}。请平掉部分模拟持仓、提高总资金，或适度调低备用金比例以恢复可动用资金。`
      : `备用金缓冲完好：可动用资金 ${fmtUsd(
          allocation.available,
          0,
        )}，Stage 4 新单不得超过该额度；当前持仓占用 ${fmtUsd(
          allocation.marginLocked,
          0,
        )}。`;
  }

  function renderProfileDependent() {
    const profile = getProfile();
    const telemetry = getTelemetry();
    const risk = profile.risk;
    renderKpis();
    for (const item of STAGE_CARDS) {
      const refs = pathCards.get(item.stage);
      if (!refs) continue;
      const mastered = Boolean(profile.mastery[item.masteryKey]);
      const visited = telemetry.visitedStages.includes(item.stage);
      refs.card.classList.toggle('is-mastered', mastered);
      refs.card.classList.toggle('is-visited', visited && !mastered);
      refs.badgeSlot.innerHTML = '';
      if (mastered) {
        refs.badgeSlot.appendChild(createBadge('已掌握', 'connected'));
      } else if (visited) {
        refs.badgeSlot.appendChild(createBadge('已访问', 'warn'));
      } else {
        refs.badgeSlot.appendChild(createBadge('未开始', 'offline'));
      }
    }
    riskSlot.innerHTML = '';
    riskSlot.appendChild(
      createCallout({
        tone: 'warn',
        title: `风控纪律 · ${profile.name}`,
        text: `回撤警戒线 ${risk.maxDdPct}% · 单笔最大仓位 ${risk.maxPosPct}% · 默认手续费/滑点 ${risk.feeBps}/${risk.slipBps} bps。阈值仅保存在浏览器本地，Stage 4 护栏与回放剧场会实时读取。`,
      }),
    );
    renderCapital();
  }

  const unsubProfile = subscribeProfile(renderProfileDependent);
  const unsubTelemetry = subscribeTelemetry(renderProfileDependent);
  const unsubPaper = subscribePaper(renderCapital);

  renderProfileDependent();

  const onEnter = () => {
    theater.setVisible(true);
  };
  const onLeave = () => {
    theater.setVisible(false);
  };

  return {
    el: panel,
    theater,
    onEnter,
    onLeave,
    refresh: renderProfileDependent,
    destroy: () => {
      unsubProfile();
      unsubTelemetry();
      unsubPaper();
      capitalDonut.destroy();
      theater.destroy();
    },
  };
}
