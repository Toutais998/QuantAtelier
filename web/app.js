// QuantAtelier — application entry: state, stepper routing, mode badge,
// Basics drawer wiring, dataset bootstrap through bridge, and stage mounting.

import {
  detectMode,
  listDatasets,
  getDataset,
  getMode,
  getModeInfo,
  onModeChange,
  getSampleMeta,
} from './js/bridge.js';
import { initTermTooltips, showToast } from './js/ui.js';
import { initBasics } from './js/basics.js';
import {
  createStage1,
  createStage2,
  createStage3,
  createStage4,
} from './js/stages.js';

const STAGE_COUNT = 4;
const STAGE_LABELS = {
  1: '1 定投基准',
  2: '2 趋势与均值回归',
  3: '3 期现资金费率套利',
  4: '4 模拟盘与部署架构',
};

const appState = {
  mode: 'offline',
  datasets: [],
  initialDataset: null,
  activeStage: 1,
  controllers: {},
};

function updateModeBadge() {
  const badge = document.getElementById('mode-badge');
  const connected = getMode() === 'connected';
  if (badge) {
    badge.textContent = connected ? '本地引擎已连接' : '离线教学模式';
    badge.className = connected ? 'badge badge-connected' : 'badge badge-offline';
    const info = getModeInfo();
    badge.title = connected
      ? `已连接本地引擎 ${info.health?.service || 'quantatelier-engine'} v${info.health?.version || ''}`
      : '使用内置教学样本，在浏览器本地完成所有计算';
  }
  updateFooter();
}

function updateFooter() {
  const footer = document.getElementById('footer-data');
  if (!footer) return;
  const connected = getMode() === 'connected';
  const meta = getSampleMeta();
  const count = appState.datasets.length;
  const ds = appState.initialDataset;
  let stateText = '';
  if (connected) {
    stateText = `本地引擎已连接 · ${count} 个数据集`;
  } else if (count > 0) {
    stateText = `数据状态：内置教学样本 · ${count} 个数据集${
      meta?.generated_at ? ` · 生成于 ${meta.generated_at.slice(0, 10)}` : ''
    }`;
  } else {
    stateText = '数据状态：未找到内置教学样本（web/data/sample_market_data.js）';
  }
  if (ds) stateText += ` · 当前 ${ds.dataset_id || ds.symbol || ''}`;
  footer.textContent = stateText;
  footer.title = connected ? '数值来自本地 Python 引擎' : '数值由浏览器离线 JS 引擎计算';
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
  const next = Math.max(1, Math.min(STAGE_COUNT, Number(stage) || 1));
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
  // Give chart ResizeObservers a nudge after the panel becomes visible.
  setTimeout(() => {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('resize'));
    }
  }, 30);
}

function wireStepper() {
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
}

function mountStages() {
  const ctx = {
    datasets: appState.datasets,
    initialDataset: appState.initialDataset,
    mode: getMode(),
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

async function bootstrap() {
  initTermTooltips();

  const openBasicsBtn = document.getElementById('open-basics');
  initBasics({ openButton: openBasicsBtn });

  wireStepper();
  setActiveStage(1);

  // Render the offline shell immediately while the health probe runs.
  updateModeBadge();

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
  updateFooter();

  const saved = getModeInfo();
  if (!appState.initialDataset && saved.mode === 'offline') {
    const meta = getSampleMeta();
    if (!meta) {
      showToast('未找到内置教学样本，界面将以空状态展示。', 'warn');
    }
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bootstrap().catch((err) => {
        const badge = document.getElementById('mode-badge');
        if (badge) badge.textContent = '离线教学模式';
        const panel = document.getElementById('stage-1');
        if (panel) {
          const p = document.createElement('div');
          p.className = 'callout callout-danger';
          p.textContent = `应用初始化失败：${err?.message || '未知错误'}`;
          panel.appendChild(p);
        }
      });
    });
  } else {
    bootstrap().catch(() => {});
  }
}

export { appState, setActiveStage, STAGE_LABELS };
