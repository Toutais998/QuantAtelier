// QuantAtelier — local-only profile, risk discipline, mastery and telemetry.
// Storage keys: qa.profile.v1, qa.telemetry.v1, qa.tour.v1 (all JSON, guarded).

import { fmtUsd, fmtBps, createBadge, showToast } from './ui.js';
import {
  DEFAULT_CAPITAL,
  normalizeCapital,
  computeCapitalAllocation,
  createCapitalDonut,
} from './capital.js';
import { getMarginLocked, subscribePaper } from './paper.js';

export const PROFILE_KEY = 'qa.profile.v1';
export const TELEMETRY_KEY = 'qa.telemetry.v1';
export const TOUR_KEY = 'qa.tour.v1';

export const AVATAR_COLORS = ['#161A1D', '#1C5D99', '#157F56', '#B86B14'];

export const MASTERY_ITEMS = [
  { key: 'basics', label: '基础概念', detail: 'K 线、盘口价差、Maker/Taker 与滑点' },
  { key: 's1', label: 'Stage 1 · 定投基准', detail: '定投摊薄成本与 Fee Drag' },
  { key: 's2', label: 'Stage 2 · 趋势与均值回归', detail: '双均线与布林带、样本外切分' },
  { key: 's3', label: 'Stage 3 · 期现资金费率套利', detail: 'Delta 中性、基差与保证金安全' },
  { key: 's4', label: 'Stage 4 · 模拟盘与部署架构', detail: '风控护栏、纸面持仓与路线图' },
];

export const RISK_FIELDS = [
  {
    key: 'maxPosPct',
    label: '单笔最大仓位（%）',
    min: 5,
    max: 100,
    step: 1,
    unit: '%',
  },
  {
    key: 'maxDdPct',
    label: '回撤警戒线（%）',
    min: 1,
    max: 100,
    step: 1,
    unit: '%',
  },
  {
    key: 'feeBps',
    label: '默认手续费（bps）',
    min: 0,
    max: 100,
    step: 1,
    unit: ' bps',
  },
  {
    key: 'slipBps',
    label: '默认滑点（bps）',
    min: 0,
    max: 100,
    step: 1,
    unit: ' bps',
  },
];

const DEFAULT_PROFILE = {
  name: 'Toutais',
  avatarColor: AVATAR_COLORS[0],
  mastery: { basics: false, s1: false, s2: false, s3: false, s4: false },
  risk: { maxPosPct: 25, maxDdPct: 15, feeBps: 10, slipBps: 5 },
  capital: { ...DEFAULT_CAPITAL },
};

const DEFAULT_TELEMETRY = {
  simRuns: 0,
  replaysDone: 0,
  visitedStages: [],
  lastDatasetId: null,
  lastActiveAt: null,
};

const DEFAULT_TOUR = { dismissed: false, version: 1 };

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readJson(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be unavailable/blocked; state still lives in memory */
  }
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeName(value) {
  if (typeof value !== 'string') return DEFAULT_PROFILE.name;
  const trimmed = value.trim().slice(0, 24);
  return trimmed || DEFAULT_PROFILE.name;
}

function normalizeProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const masterSrc = src.mastery && typeof src.mastery === 'object' ? src.mastery : {};
  const riskSrc = src.risk && typeof src.risk === 'object' ? src.risk : {};
  const capitalSrc = src.capital && typeof src.capital === 'object' ? src.capital : {};
  const color =
    typeof src.avatarColor === 'string' && AVATAR_COLORS.includes(src.avatarColor)
      ? src.avatarColor
      : DEFAULT_PROFILE.avatarColor;
  return {
    name: normalizeName(src.name),
    avatarColor: color,
    mastery: {
      basics: Boolean(masterSrc.basics),
      s1: Boolean(masterSrc.s1),
      s2: Boolean(masterSrc.s2),
      s3: Boolean(masterSrc.s3),
      s4: Boolean(masterSrc.s4),
    },
    risk: {
      maxPosPct: clampNumber(riskSrc.maxPosPct, 5, 100, DEFAULT_PROFILE.risk.maxPosPct),
      maxDdPct: clampNumber(riskSrc.maxDdPct, 1, 100, DEFAULT_PROFILE.risk.maxDdPct),
      feeBps: clampNumber(riskSrc.feeBps, 0, 100, DEFAULT_PROFILE.risk.feeBps),
      slipBps: clampNumber(riskSrc.slipBps, 0, 100, DEFAULT_PROFILE.risk.slipBps),
    },
    capital: normalizeCapital(capitalSrc),
  };
}

function normalizeTelemetry(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const stages = Array.isArray(src.visitedStages)
    ? [...new Set(src.visitedStages.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 4))]
    : [];
  stages.sort((a, b) => a - b);
  return {
    simRuns: Math.max(0, Math.trunc(clampNumber(src.simRuns, 0, 1e9, 0))),
    replaysDone: Math.max(0, Math.trunc(clampNumber(src.replaysDone, 0, 1e9, 0))),
    visitedStages: stages,
    lastDatasetId: typeof src.lastDatasetId === 'string' ? src.lastDatasetId : null,
    lastActiveAt: typeof src.lastActiveAt === 'string' ? src.lastActiveAt : null,
  };
}

function normalizeTour(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return { dismissed: Boolean(src.dismissed), version: 1 };
}

let profileState = normalizeProfile(readJson(PROFILE_KEY, DEFAULT_PROFILE));
let telemetryState = normalizeTelemetry(readJson(TELEMETRY_KEY, DEFAULT_TELEMETRY));
const profileListeners = new Set();
const telemetryListeners = new Set();

function notifyProfile() {
  writeJson(PROFILE_KEY, profileState);
  const snapshot = getProfile();
  for (const fn of profileListeners) {
    try {
      fn(snapshot);
    } catch {
      /* listener failures must not break persistence */
    }
  }
}

function notifyTelemetry() {
  writeJson(TELEMETRY_KEY, telemetryState);
  const snapshot = getTelemetry();
  for (const fn of telemetryListeners) {
    try {
      fn(snapshot);
    } catch {
      /* listener failures must not break persistence */
    }
  }
}

export function getProfile() {
  return clone(profileState);
}

export function getTelemetry() {
  return clone(telemetryState);
}

export function getCapitalSettings() {
  return normalizeCapital(profileState.capital);
}

export function setCapitalTotal(value) {
  const next = normalizeCapital({ ...profileState.capital, total: value });
  if (
    next.total === profileState.capital.total &&
    next.reservePct === profileState.capital.reservePct
  ) {
    return getProfile();
  }
  profileState.capital = next;
  notifyProfile();
  return getProfile();
}

export function setReservePct(value) {
  const next = normalizeCapital({ ...profileState.capital, reservePct: value });
  if (
    next.total === profileState.capital.total &&
    next.reservePct === profileState.capital.reservePct
  ) {
    return getProfile();
  }
  profileState.capital = next;
  notifyProfile();
  return getProfile();
}

export function subscribeProfile(fn) {
  if (typeof fn !== 'function') return () => {};
  profileListeners.add(fn);
  return () => profileListeners.delete(fn);
}

export function subscribeTelemetry(fn) {
  if (typeof fn !== 'function') return () => {};
  telemetryListeners.add(fn);
  return () => telemetryListeners.delete(fn);
}

export function setProfileName(name) {
  const next = normalizeName(name);
  if (next === profileState.name) return getProfile();
  profileState.name = next;
  notifyProfile();
  return getProfile();
}

export function setAvatarColor(color) {
  if (!AVATAR_COLORS.includes(color) || color === profileState.avatarColor) {
    return getProfile();
  }
  profileState.avatarColor = color;
  notifyProfile();
  return getProfile();
}

export function setMastery(key, value) {
  if (!Object.prototype.hasOwnProperty.call(profileState.mastery, key)) return getProfile();
  const next = Boolean(value);
  if (profileState.mastery[key] === next) return getProfile();
  profileState.mastery[key] = next;
  notifyProfile();
  return getProfile();
}

export function setRisk(patch) {
  if (!patch || typeof patch !== 'object') return getProfile();
  let changed = false;
  for (const field of RISK_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, field.key)) continue;
    const next = clampNumber(patch[field.key], field.min, field.max, profileState.risk[field.key]);
    if (next !== profileState.risk[field.key]) {
      profileState.risk[field.key] = next;
      changed = true;
    }
  }
  if (changed) notifyProfile();
  return getProfile();
}

export function resetProfile() {
  profileState = clone(DEFAULT_PROFILE);
  notifyProfile();
  return getProfile();
}

export function resetTelemetry() {
  telemetryState = clone(DEFAULT_TELEMETRY);
  notifyTelemetry();
  return getTelemetry();
}

export function touchActive() {
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

export function recordSimRun(datasetId = null, options = {}) {
  let id = datasetId;
  let countRun = true;
  if (id && typeof id === 'object') {
    const opts = id;
    id = opts.datasetId ?? null;
    if (opts.countRun === false) countRun = false;
  }
  if (options && options.countRun === false) countRun = false;
  if (countRun) telemetryState.simRuns += 1;
  if (typeof id === 'string' && id) telemetryState.lastDatasetId = id;
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

export function recordReplayDone() {
  telemetryState.replaysDone += 1;
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

export function recordDataset(datasetId) {
  if (typeof datasetId !== 'string' || !datasetId) return;
  telemetryState.lastDatasetId = datasetId;
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

export function recordVisitStage(stage) {
  const n = Number(stage);
  if (!Number.isInteger(n) || n < 1 || n > 4) return;
  if (!telemetryState.visitedStages.includes(n)) {
    telemetryState.visitedStages.push(n);
    telemetryState.visitedStages.sort((a, b) => a - b);
  }
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

// Mark a stage as mastered only after a real user interaction (never on mount).
export function markStageMastery(stage) {
  const n = Number(stage);
  if (!Number.isInteger(n) || n < 1 || n > 4) return getProfile();
  const key = `s${n}`;
  if (!profileState.mastery[key]) {
    profileState.mastery[key] = true;
    notifyProfile();
  }
  return getProfile();
}

export function recordBasicsVisit() {
  if (!profileState.mastery.basics) {
    profileState.mastery.basics = true;
    notifyProfile();
  }
  telemetryState.lastActiveAt = new Date().toISOString();
  notifyTelemetry();
}

export function loadTourState() {
  return normalizeTour(readJson(TOUR_KEY, DEFAULT_TOUR));
}

export function saveTourState(next) {
  const normalized = normalizeTour({ ...loadTourState(), ...(next || {}) });
  writeJson(TOUR_KEY, normalized);
  return normalized;
}

export function masteryCount(profile = null) {
  const p = profile || profileState;
  return MASTERY_ITEMS.reduce((count, item) => count + (p.mastery[item.key] ? 1 : 0), 0);
}

export function levelForCount(count) {
  if (count >= 5) return { level: 5, label: 'Lv.5 量化坊主' };
  if (count >= 3) return { level: 4, label: 'Lv.4 实盘预备' };
  if (count >= 2) return { level: 3, label: 'Lv.3 风控学徒' };
  if (count >= 1) return { level: 2, label: 'Lv.2 策略学徒' };
  return { level: 1, label: 'Lv.1 入门学徒' };
}

function backgroundLandmarks() {
  if (typeof document === 'undefined') return [];
  return Array.from(
    document.querySelectorAll('.app-header, .stepper, #stage-body, .app-footer'),
  );
}

function setBackgroundInert(active) {
  for (const el of backgroundLandmarks()) {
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

function formatActiveAt(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function avatarLetter(name) {
  const normalized = normalizeName(name);
  return normalized.slice(0, 1).toUpperCase();
}

export function initProfile({ root = null, openButton = null } = {}) {
  const mount = root || document.getElementById('profile-root') || document.body;
  const trigger = openButton || document.getElementById('open-profile');

  const backdrop = document.createElement('div');
  backdrop.className = 'profile-backdrop';
  backdrop.hidden = true;

  const drawer = document.createElement('aside');
  drawer.id = 'profile-drawer';
  drawer.className = 'profile-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-labelledby', 'profile-title');
  drawer.setAttribute('aria-hidden', 'true');
  drawer.tabIndex = -1;

  // ---- Header ----
  const header = document.createElement('div');
  header.className = 'drawer-header profile-header';
  const headerMain = document.createElement('div');
  headerMain.className = 'profile-header-main';
  const drawerAvatar = document.createElement('span');
  drawerAvatar.className = 'profile-avatar profile-avatar-lg';
  drawerAvatar.setAttribute('aria-hidden', 'true');
  const titleWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.id = 'profile-title';
  title.className = 'drawer-title';
  title.textContent = '量化档案';
  const subtitle = document.createElement('p');
  subtitle.className = 'drawer-subtitle';
  subtitle.append('本地学习进度与风险纪律 ');
  const localBadge = createBadge('仅本地存储', 'offline');
  subtitle.appendChild(localBadge);
  titleWrap.append(title, subtitle);
  headerMain.append(drawerAvatar, titleWrap);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-secondary drawer-close';
  closeBtn.setAttribute('aria-label', '关闭量化档案');
  closeBtn.textContent = '关闭';
  header.append(headerMain, closeBtn);

  const body = document.createElement('div');
  body.className = 'drawer-body profile-body';

  // ---- Identity ----
  const identitySection = document.createElement('section');
  identitySection.className = 'profile-section';
  const identityTitle = document.createElement('h3');
  identityTitle.className = 'profile-section-title';
  identityTitle.textContent = '身份标识';
  const nameField = document.createElement('label');
  nameField.className = 'field profile-name-field';
  const nameLabel = document.createElement('span');
  nameLabel.textContent = '显示名称';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'profile-name';
  nameInput.maxLength = 24;
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameField.append(nameLabel, nameInput);

  const swatchRow = document.createElement('div');
  swatchRow.className = 'profile-swatches';
  swatchRow.setAttribute('role', 'group');
  swatchRow.setAttribute('aria-label', '头像颜色');
  const swatches = AVATAR_COLORS.map((color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'avatar-swatch';
    btn.style.background = color;
    btn.dataset.color = color;
    btn.setAttribute('aria-label', `头像颜色 ${color}`);
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      setAvatarColor(color);
    });
    swatchRow.appendChild(btn);
    return btn;
  });
  identitySection.append(identityTitle, nameField, swatchRow);

  // ---- Capital allocation ----
  const capitalSection = document.createElement('section');
  capitalSection.className = 'profile-section profile-capital-section';
  const capitalHead = document.createElement('div');
  capitalHead.className = 'profile-section-head';
  const capitalTitle = document.createElement('h3');
  capitalTitle.className = 'profile-section-title';
  capitalTitle.textContent = '资金配置';
  const capitalBadge = createBadge('Stage 4 护栏共用', 'offline');
  capitalHead.append(capitalTitle, capitalBadge);
  const capitalHint = document.createElement('p');
  capitalHint.className = 'profile-hint';
  capitalHint.textContent =
    '备用金是应对黑天鹅与回撤的干火药（dry powder），正常交易不应动用或侵占；Stage 4 会按「可动用资金」拦截会触碰备用金红线的新单。';

  const capitalTotalField = document.createElement('label');
  capitalTotalField.className = 'field profile-capital-total-field';
  const capitalTotalLabel = document.createElement('span');
  capitalTotalLabel.textContent = '总资金（USD）';
  const capitalTotalInput = document.createElement('input');
  capitalTotalInput.type = 'number';
  capitalTotalInput.id = 'profile-capital-total';
  capitalTotalInput.className = 'number-input';
  capitalTotalInput.min = '100';
  capitalTotalInput.max = '10000000';
  capitalTotalInput.step = '100';
  capitalTotalInput.inputMode = 'decimal';
  capitalTotalInput.autocomplete = 'off';
  capitalTotalField.append(capitalTotalLabel, capitalTotalInput);
  const capitalRangeHint = document.createElement('p');
  capitalRangeHint.className = 'profile-hint profile-capital-range-hint';
  capitalRangeHint.textContent = '支持范围 $100 – $10,000,000（默认 $10,000）';

  const reserveRow = document.createElement('div');
  reserveRow.className = 'slider-row profile-risk-row profile-capital-reserve-row';
  const reserveHead = document.createElement('div');
  reserveHead.className = 'slider-head';
  const reserveLabel = document.createElement('label');
  reserveLabel.className = 'slider-label';
  reserveLabel.htmlFor = 'profile-reserve-pct';
  reserveLabel.textContent = '备用金比例';
  const reserveReadout = document.createElement('output');
  reserveReadout.className = 'slider-readout';
  reserveReadout.id = 'profile-reserve-readout';
  reserveReadout.htmlFor = 'profile-reserve-pct';
  reserveHead.append(reserveLabel, reserveReadout);
  const reserveInput = document.createElement('input');
  reserveInput.type = 'range';
  reserveInput.id = 'profile-reserve-pct';
  reserveInput.min = '0';
  reserveInput.max = '80';
  reserveInput.step = '1';
  reserveInput.setAttribute('aria-label', '备用金比例');
  reserveRow.append(reserveHead, reserveInput);

  const capitalDonutMount = document.createElement('div');
  capitalDonutMount.id = 'profile-capital-donut';
  capitalDonutMount.className = 'capital-donut-mount';
  const capitalDonut = createCapitalDonut(capitalDonutMount, {
    idPrefix: 'profile-capital',
    warningId: 'profile-reserve-warning',
  });

  capitalSection.append(
    capitalHead,
    capitalHint,
    capitalTotalField,
    capitalRangeHint,
    reserveRow,
    capitalDonutMount,
  );

  // ---- Mastery ----
  const masterySection = document.createElement('section');
  masterySection.className = 'profile-section';
  const masteryHead = document.createElement('div');
  masteryHead.className = 'profile-section-head';
  const masteryTitle = document.createElement('h3');
  masteryTitle.className = 'profile-section-title';
  masteryTitle.textContent = '掌握进度';
  const levelBadge = createBadge('Lv.1 入门学徒', 'offline');
  levelBadge.id = 'profile-level-badge';
  masteryHead.append(masteryTitle, levelBadge);
  const progress = document.createElement('div');
  progress.className = 'profile-progress';
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-label', '掌握进度');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '5');
  const progressFill = document.createElement('div');
  progressFill.className = 'profile-progress-fill';
  progress.appendChild(progressFill);
  const progressText = document.createElement('div');
  progressText.className = 'profile-progress-text';
  const masteryList = document.createElement('div');
  masteryList.className = 'mastery-list';
  const masteryInputs = new Map();
  for (const item of MASTERY_ITEMS) {
    const label = document.createElement('label');
    label.className = 'mastery-item';
    label.htmlFor = `profile-mastery-${item.key}`;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = `profile-mastery-${item.key}`;
    checkbox.addEventListener('change', () => setMastery(item.key, checkbox.checked));
    const textWrap = document.createElement('span');
    textWrap.className = 'mastery-text';
    const name = document.createElement('span');
    name.className = 'mastery-name';
    name.textContent = item.label;
    const detail = document.createElement('span');
    detail.className = 'mastery-detail';
    detail.textContent = item.detail;
    textWrap.append(name, detail);
    label.append(checkbox, textWrap);
    masteryList.appendChild(label);
    masteryInputs.set(item.key, checkbox);
  }
  masterySection.append(masteryHead, progress, progressText, masteryList);

  // ---- Risk discipline ----
  const riskSection = document.createElement('section');
  riskSection.className = 'profile-section';
  const riskHead = document.createElement('div');
  riskHead.className = 'profile-section-head';
  const riskTitle = document.createElement('h3');
  riskTitle.className = 'profile-section-title';
  riskTitle.textContent = '风险纪律';
  const riskBadge = createBadge('Stage 4 / 剧场共用', 'offline');
  riskHead.append(riskTitle, riskBadge);
  const riskHint = document.createElement('p');
  riskHint.className = 'profile-hint';
  riskHint.textContent = '修改后立即作用于 Stage 4 护栏与回放剧场的成本假设。';
  const riskFieldsWrap = document.createElement('div');
  riskFieldsWrap.className = 'profile-risk-fields';
  riskSection.append(riskHead, riskHint, riskFieldsWrap);

  // ---- Telemetry ----
  const telemetrySection = document.createElement('section');
  telemetrySection.className = 'profile-section';
  const telemetryHead = document.createElement('div');
  telemetryHead.className = 'profile-section-head';
  const telemetryTitle = document.createElement('h3');
  telemetryTitle.className = 'profile-section-title';
  telemetryTitle.textContent = '本地统计';
  const telemetryBadge = createBadge('遥测计数', 'offline');
  telemetryHead.append(telemetryTitle, telemetryBadge);
  const telemetryGrid = document.createElement('div');
  telemetryGrid.className = 'telemetry-grid';
  const telemetryValues = {};
  const telemetryDefs = [
    ['simRuns', '累计回测次数'],
    ['replaysDone', '已完播回放'],
    ['visited', '已访问阶段'],
    ['lastActiveAt', '最近活跃'],
  ];
  for (const [key, label] of telemetryDefs) {
    const cell = document.createElement('div');
    cell.className = 'telemetry-cell';
    const lab = document.createElement('span');
    lab.className = 'telemetry-label';
    lab.textContent = label;
    const val = document.createElement('strong');
    val.className = 'telemetry-value';
    val.textContent = '—';
    cell.append(lab, val);
    telemetryGrid.appendChild(cell);
    telemetryValues[key] = val;
  }
  const telemetryFoot = document.createElement('div');
  telemetryFoot.className = 'profile-telemetry-foot';
  const lastDataset = document.createElement('span');
  lastDataset.className = 'profile-last-dataset';
  lastDataset.textContent = '最近数据集：—';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'profile-reset';
  resetBtn.className = 'btn btn-secondary btn-xs';
  const RESET_LABEL = '重置档案';
  const RESET_CONFIRM_LABEL = '确认重置？';
  let resetArmed = false;
  let resetTimer = null;
  const disarmReset = () => {
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
    resetArmed = false;
    resetBtn.textContent = RESET_LABEL;
    resetBtn.classList.remove('is-confirming');
  };
  resetBtn.textContent = RESET_LABEL;
  resetBtn.addEventListener('click', () => {
    if (!resetArmed) {
      resetArmed = true;
      resetBtn.textContent = RESET_CONFIRM_LABEL;
      resetBtn.classList.add('is-confirming');
      resetTimer = setTimeout(disarmReset, 4000);
      return;
    }
    disarmReset();
    resetProfile();
    resetTelemetry();
    showToast('本地档案与统计已重置', 'info');
  });
  resetBtn.addEventListener('blur', () => {
    if (resetArmed) disarmReset();
  });
  telemetryFoot.append(lastDataset, resetBtn);
  telemetrySection.append(telemetryHead, telemetryGrid, telemetryFoot);

  body.append(identitySection, capitalSection, masterySection, riskSection, telemetrySection);
  drawer.append(header, body);
  mount.appendChild(backdrop);
  mount.appendChild(drawer);

  let isOpen = false;
  let lastFocus = null;

  const riskControls = RISK_FIELDS.map((field) => {
    const row = document.createElement('div');
    row.className = 'slider-row profile-risk-row';
    const head = document.createElement('div');
    head.className = 'slider-head';
    const label = document.createElement('label');
    label.className = 'slider-label';
    label.htmlFor = `profile-risk-${field.key}`;
    label.textContent = field.label;
    const readout = document.createElement('output');
    readout.className = 'slider-readout';
    readout.htmlFor = label.htmlFor;
    head.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = label.htmlFor;
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = String(field.step);
    input.setAttribute('aria-label', field.label);
    input.addEventListener('input', () => {
      setRisk({ [field.key]: Number(input.value) });
    });
    row.append(head, input);
    riskFieldsWrap.appendChild(row);
    return { field, input, readout };
  });

  capitalTotalInput.addEventListener('input', () => {
    const raw = capitalTotalInput.value;
    if (raw === '' || raw === null) return;
    const n = Number(raw);
    // Only live-update within the valid range; clamping happens on change/blur so
    // partial typing (e.g. "5" while entering 50000) never flashes false breaches.
    if (!Number.isFinite(n) || n < 100 || n > 10000000) return;
    setCapitalTotal(n);
  });
  const commitCapitalTotal = () => {
    const raw = capitalTotalInput.value.trim();
    if (raw !== '' && Number.isFinite(Number(raw))) {
      setCapitalTotal(Number(raw));
    }
    capitalTotalInput.value = String(getProfile().capital.total);
  };
  capitalTotalInput.addEventListener('change', commitCapitalTotal);
  capitalTotalInput.addEventListener('blur', commitCapitalTotal);
  reserveInput.addEventListener('input', () => {
    setReservePct(Number(reserveInput.value));
  });

  function renderCapitalUI(profile) {
    const capital = normalizeCapital(profile.capital);
    if (document.activeElement !== capitalTotalInput) {
      const shown = capitalTotalInput.value;
      if (shown === '' || Number(shown) !== capital.total) {
        capitalTotalInput.value = String(capital.total);
      }
    }
    if (Number(reserveInput.value) !== capital.reservePct) {
      reserveInput.value = String(capital.reservePct);
    }
    const allocation = computeCapitalAllocation({
      total: capital.total,
      reservePct: capital.reservePct,
      marginLocked: getMarginLocked(),
    });
    reserveReadout.textContent = `${capital.reservePct}% · ${fmtUsd(allocation.reserve, 0)}`;
    reserveReadout.title = `备用金 ${fmtUsd(allocation.reserve, 0)}（总资金 ${fmtUsd(
      allocation.total,
      0,
    )} 的 ${capital.reservePct}%）`;
    reserveInput.setAttribute('aria-valuetext', reserveReadout.textContent);
    capitalDonut.update(allocation);
  }

  function syncChip(profile) {
    const letter = avatarLetter(profile.name);
    for (const avatar of [trigger?.querySelector('.profile-avatar'), drawerAvatar]) {
      if (!avatar) continue;
      avatar.textContent = letter;
      avatar.style.background = profile.avatarColor;
    }
    const chipName = trigger?.querySelector('.profile-chip-name');
    if (chipName) chipName.textContent = profile.name;
    if (trigger) {
      trigger.setAttribute('aria-label', `打开 ${profile.name} 的量化档案`);
      trigger.title = `${profile.name} 的量化档案`;
    }
  }

  function syncProfileUI(profile) {
    if (document.activeElement !== nameInput) nameInput.value = profile.name;
    syncChip(profile);
    for (const sw of swatches) {
      const active = sw.dataset.color === profile.avatarColor;
      sw.classList.toggle('is-active', active);
      sw.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    for (const item of MASTERY_ITEMS) {
      const input = masteryInputs.get(item.key);
      if (input) input.checked = Boolean(profile.mastery[item.key]);
    }
    const count = masteryCount(profile);
    const level = levelForCount(count);
    levelBadge.textContent = level.label;
    levelBadge.className = 'badge badge-offline profile-level-badge';
    progress.setAttribute('aria-valuenow', String(count));
    progress.setAttribute('aria-valuetext', `已掌握 ${count} / ${MASTERY_ITEMS.length} 项`);
    progressFill.style.width = `${(count / MASTERY_ITEMS.length) * 100}%`;
    progressText.textContent = `已掌握 ${count} / ${MASTERY_ITEMS.length} 项`;
    for (const ctrl of riskControls) {
      const value = profile.risk[ctrl.field.key];
      if (Number(ctrl.input.value) !== value) ctrl.input.value = String(value);
      ctrl.readout.textContent = `${value}${ctrl.field.unit}`;
      ctrl.input.setAttribute('aria-valuetext', ctrl.readout.textContent);
    }
    renderCapitalUI(profile);
  }

  function syncTelemetryUI(telemetry) {
    telemetryValues.simRuns.textContent = String(telemetry.simRuns);
    telemetryValues.replaysDone.textContent = String(telemetry.replaysDone);
    telemetryValues.visited.textContent = `${telemetry.visitedStages.length} / 4`;
    telemetryValues.lastActiveAt.textContent = formatActiveAt(telemetry.lastActiveAt);
    lastDataset.textContent = `最近数据集：${telemetry.lastDatasetId || '—'}`;
  }

  const unsubProfile = subscribeProfile(syncProfileUI);
  const unsubTelemetry = subscribeTelemetry(syncTelemetryUI);
  const unsubPaper = subscribePaper(() => {
    renderCapitalUI(getProfile());
  });

  const focusables = () =>
    Array.from(
      drawer.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.disabled && el.offsetParent !== null);

  function focusDrawerTarget(focusId) {
    if (!focusId) {
      closeBtn.focus();
      return;
    }
    const target = drawer.querySelector(`#${focusId}`) || document.getElementById(focusId);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center' });
    }
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    } else {
      closeBtn.focus();
    }
  }

  const open = (options = {}) => {
    const focusId = typeof options === 'string' ? options : options?.focusId;
    if (isOpen) {
      if (focusId) focusDrawerTarget(focusId);
      return;
    }
    isOpen = true;
    lastFocus = document.activeElement;
    backdrop.hidden = false;
    requestAnimationFrame(() => backdrop.classList.add('is-open'));
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    setBackgroundInert(true);
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    setTimeout(() => {
      if (!isOpen) return;
      focusDrawerTarget(focusId);
    }, 30);
  };

  const close = () => {
    if (!isOpen) return;
    if (resetArmed) disarmReset();
    isOpen = false;
    backdrop.classList.remove('is-open');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    setBackgroundInert(false);
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    setTimeout(() => {
      if (!isOpen) backdrop.hidden = true;
    }, 220);
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  };

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  nameInput.addEventListener('input', () => {
    const next = nameInput.value.trim().slice(0, 24);
    if (next) setProfileName(next);
  });
  nameInput.addEventListener('blur', () => {
    if (!nameInput.value.trim()) {
      setProfileName(DEFAULT_PROFILE.name);
      nameInput.value = DEFAULT_PROFILE.name;
    } else {
      nameInput.value = normalizeName(nameInput.value);
    }
  });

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

  if (trigger) {
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', 'profile-drawer');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', () => open());
  }

  // Seed localStorage with normalized defaults so the three documented keys
  // exist immediately and survive reloads even before the first edit.
  writeJson(PROFILE_KEY, profileState);
  writeJson(TELEMETRY_KEY, telemetryState);
  syncProfileUI(getProfile());
  syncTelemetryUI(getTelemetry());

  return {
    open,
    close,
    isOpen: () => isOpen,
    el: drawer,
    destroy: () => {
      if (resetTimer) clearTimeout(resetTimer);
      unsubProfile();
      unsubTelemetry();
      unsubPaper();
    },
  };
}

export { DEFAULT_PROFILE, DEFAULT_TELEMETRY, fmtUsd, fmtBps };
