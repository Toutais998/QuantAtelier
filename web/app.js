// QuantAtelier — application entry: two-zone nav routing (0..4), Overview
// dashboard, profile drawer, guided tour, Basics drawer, bridge datasets and
// stage mounting.

import {
  detectMode,
  listDatasets,
  getDataset,
  getMode,
  getModeInfo,
  isEngineConnected,
  onModeChange,
  getSampleMeta,
} from './js/bridge.js';
import { initTermTooltips, showToast } from './js/ui.js';
import { initBasics } from './js/basics.js';
import {
  initProfile,
  recordVisitStage,
  recordDataset,
  touchActive,
  subscribeProfile,
  subscribeTelemetry,
} from './js/profile.js';
import { initOverview } from './js/overview.js';
import { initTour } from './js/tour.js';
import {
  createStage1,
  createStage2,
  createStage3,
  createStage4,
} from './js/stages.js';

const STAGE_COUNT = 4;
const LAST_STAGE = 4;
const STAGE_LABELS = {
  0: '0 总览',
  1: '1 定投基准',
  2: '2 趋势与均值回归',
  3: '3 期现资金费率套利',
  4: '4 模拟盘与部署架构',
};

const appState = {
  mode: 'offline',
  datasets: [],
  initialDataset: null,
  activeStage: 0,
  controllers: {},
  overview: null,
  profile: null,
  tour: null,
  basics: null,
  booted: false,
};

function updateModeBadge() {
  const badge = document.getElementById('mode-badge');
  const mode = getMode();
  const connected = isEngineConnected();
  if (badge) {
    const info = getModeInfo();
    const version = info.health?.version ? ` v${info.health.version}` : '';
    if (mode === 'tauri') {
      badge.textContent = '桌面引擎已连接';
      badge.className = 'badge badge-connected';
      badge.title = `已连接桌面引擎（Tauri 2 · Rust） ${
        info.health?.service || 'quantatelier-engine'
      }${version}`;
    } else if (mode === 'connected') {
      badge.textContent = '本地引擎已连接';
      badge.className = 'badge badge-connected';
      badge.title = `已连接本地引擎 ${info.health?.service || 'quantatelier-engine'}${version}`;
    } else {
      badge.textContent = '离线教学模式';
      badge.className = 'badge badge-offline';
      badge.title = '使用内置教学样本，在本地完成所有计算';
    }
  }
  updateFooter();
}

function updateFooter() {
  const footer = document.getElementById('footer-data');
  if (!footer) return;
  const mode = getMode();
  const connected = isEngineConnected();
  const meta = getSampleMeta();
  const count = appState.datasets.length;
  const ds = appState.initialDataset;
  let stateText = '';
  if (mode === 'tauri') {
    stateText = `引擎状态：桌面引擎已连接 · ${count} 个数据集`;
  } else if (connected) {
    stateText = `引擎状态：本地引擎已连接 · ${count} 个数据集`;
  } else if (count > 0) {
    stateText = `引擎状态：离线教学模式（内置样本） · ${count} 个数据集${
      meta?.generated_at ? ` · 生成于 ${meta.generated_at.slice(0, 10)}` : ''
    }`;
  } else {
    stateText = '引擎状态：离线教学模式 · 未找到内置教学样本（web/data/sample_market_data.js）';
  }
  if (ds) {
    const label = ds.symbol && ds.timeframe ? `${ds.symbol} ${ds.timeframe}` : ds.dataset_id || '';
    if (label) stateText += ` · 当前 ${label}`;
  }
  footer.textContent = stateText;
  footer.title =
    mode === 'tauri'
      ? '数据由 Tauri 2 Rust 桌面引擎提供，模拟计算由本地 JS 引擎完成'
      : connected
        ? '数值来自本地 Python 引擎'
        : '数值由浏览器离线 JS 引擎计算';
}

function handleActiveDataset(dataset) {
  if (!dataset || !dataset.dataset_id) return;
  appState.initialDataset = dataset;
  recordDataset(dataset.dataset_id);
  updateFooter();
}

function selectInitialDataset(datasets) {
  const map = new Map(datasets.map((d) => [d.dataset_id, d]));
  const preferred =
    map.get('BTCUSDT_1h') ||
    datasets.find((d) => d.timeframe === '1h' && d.symbol === 'BTCUSDT') ||
    datasets.find((d) => d.timeframe === '1h') ||
    datasets[0] ||
    null;
  if (!preferred) return null;
  const ds = getDataset(preferred.dataset_id);
  if (ds) return ds;
  // The dataset body may be absent even though the summary exists; return null
  // so every stage falls back to a friendly empty state instead of throwing.
  return null;
}

function setActiveStage(stage, { focus = false } = {}) {
  const n = Number(stage);
  const next = Number.isFinite(n)
    ? Math.max(0, Math.min(LAST_STAGE, Math.trunc(n)))
    : 0;
  const prev = appState.activeStage;
  if (prev === 0 && next !== 0) {
    appState.overview?.onLeave?.();
  }
  appState.activeStage = next;

  document.querySelectorAll('.stepper-tab').forEach((btn) => {
    const active = Number(btn.dataset.stage) === next;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    if (active && focus) btn.focus();
  });
  document.querySelectorAll('.stage-panel').forEach((panel) => {
    const active = Number(panel.dataset.stage) === next;
    panel.hidden = !active;
  });

  if (next === 0 && prev !== 0) {
    appState.overview?.onEnter?.();
  }
  if (next >= 1 && prev !== next) {
    recordVisitStage(next);
  }

  // Give chart ResizeObservers a nudge after the panel becomes visible.
  setTimeout(() => {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('resize'));
    }
  }, 30);
}

function wireNav() {
  const buttons = Array.from(document.querySelectorAll('.stepper-tab'));
  buttons.forEach((btn, idx) => {
    btn.addEventListener('click', () => setActiveStage(Number(btn.dataset.stage)));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const target = buttons[(idx + dir + buttons.length) % buttons.length];
      if (target) setActiveStage(Number(target.dataset.stage), { focus: true });
    });
  });
  const brandBtn = document.getElementById('brand-home');
  if (brandBtn) {
    brandBtn.addEventListener('click', () => setActiveStage(0));
  }
}

function mountStages() {
  const ctx = {
    datasets: appState.datasets,
    initialDataset: appState.initialDataset,
    mode: getMode(),
    onActiveDataset: handleActiveDataset,
    onOpenProfile: () => appState.profile?.open?.(),
  };
  const factories = {
    1: createStage1,
    2: createStage2,
    3: createStage3,
    4: createStage4,
  };
  for (let stage = 1; stage <= STAGE_COUNT; stage += 1) {
    const panel = document.getElementById(`stage-${stage}`);
    if (!panel) continue;
    try {
      appState.controllers[stage] = factories[stage](panel, ctx);
    } catch (err) {
      const p = document.createElement('div');
      p.className = 'callout callout-danger';
      p.textContent = `阶段 ${stage} 初始化失败：${err?.message || '未知错误'}`;
      panel.appendChild(p);
      // eslint-disable-next-line no-console
      console.error(`Stage ${stage} init failed`, err);
    }
  }
}

function showStartupError(err) {
  const box = document.getElementById('app-error');
  const message = err?.message || String(err || '未知错误');
  if (box) {
    box.hidden = false;
    box.innerHTML = '';
    const title = document.createElement('strong');
    title.textContent = '应用启动失败：';
    const detail = document.createElement('span');
    detail.textContent = `${message}。请确认 web/data/sample_market_data.js 与 js/ 模块完整，或刷新页面重试。`;
    box.append(title, detail);
  }
  const badge = document.getElementById('mode-badge');
  if (badge) {
    badge.textContent = '启动异常';
    badge.className = 'badge badge-down';
  }
  const activePanel = document.getElementById(`stage-${appState.activeStage}`);
  if (activePanel && activePanel.childElementCount === 0) {
    const p = document.createElement('div');
    p.className = 'callout callout-danger';
    p.textContent = `应用初始化失败：${message}`;
    activePanel.appendChild(p);
  }
}

async function bootstrap() {
  window.__QA_READY__ = true;
  initTermTooltips();

  const basics = initBasics({ openButton: document.getElementById('open-basics') });
  appState.basics = basics;
  appState.profile = initProfile({ openButton: document.getElementById('open-profile') });
  wireNav();

  appState.overview = initOverview(document.getElementById('stage-0'), {
    onNavigateStage: (stage) => setActiveStage(stage),
    openBasics: () => basics.open(),
    openProfile: () => appState.profile?.open?.(),
    openTour: (trigger) =>
      appState.tour?.open({ trigger: trigger || document.getElementById('open-tour') }),
  });

  // Render the offline shell immediately while the health probe runs.
  updateModeBadge();
  setActiveStage(0);

  try {
    await detectMode();
  } catch {
    /* detectMode never throws, but keep the shell resilient */
  }
  updateModeBadge();
  onModeChange(() => {
    updateModeBadge();
  });

  try {
    appState.datasets = await listDatasets();
  } catch (err) {
    appState.datasets = [];
    showToast(`读取数据集列表失败：${err?.message || '未知错误'}`, 'danger');
  }
  appState.initialDataset = selectInitialDataset(appState.datasets);
  updateFooter();
  mountStages();
  appState.overview?.theater?.reload?.();
  touchActive();
  updateFooter();

  // Tour is wired after Overview/Stage panels exist so every spotlight target
  // resolves; it auto-opens once if qa.tour.v1.dismissed is false.
  appState.tour = initTour({
    ensureOverview: () => setActiveStage(0),
  });

  const saved = getModeInfo();
  if (!appState.initialDataset && saved.mode === 'offline') {
    const meta = getSampleMeta();
    if (!meta) {
      showToast('未找到内置教学样本，界面将以空状态展示。', 'warn');
    }
  }
  appState.booted = true;
}

// Keep footer/profile telemetry labels reactive if profile resets elsewhere.
subscribeProfile(() => updateFooter());
subscribeTelemetry(() => updateFooter());

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bootstrap().catch((err) => {
        showStartupError(err);
      });
    });
  } else {
    bootstrap().catch((err) => {
      showStartupError(err);
    });
  }
}

export { appState, setActiveStage, STAGE_LABELS };
