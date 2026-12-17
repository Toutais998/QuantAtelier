// QuantAtelier — bridge between the UI and either the local Python engine
// (/api/*) or the built-in offline teaching sample.
// No import throws when window.QUANT_ATELIER_SAMPLE is absent.

import { simulate } from './simulator.js';

const HEALTH_TIMEOUT_MS = 800;
const TF_ORDER = { '15m': 0, '1h': 1, '4h': 2, '1d': 3 };

let modeState = {
  mode: 'offline',
  checked: false,
  reason: 'initial',
  health: null,
};
const listeners = new Set();
const datasetCache = new Map();

const OFFLINE_PAPER_STATUS = {
  phase: 'phase_2_planned',
  running: false,
  host: 'Toutais-Linux',
  last_heartbeat: null,
  positions: [],
  equity: null,
  note: '离线教学模式：展示 Phase 2 规划状态，未连接本地守护进程。',
};

/** Resolve the Tauri 2 invoke bridge when running inside the desktop shell. */
function getTauriInvoke() {
  if (typeof window === 'undefined') return null;
  try {
    const tauri = window.__TAURI__;
    if (tauri && tauri.core && typeof tauri.core.invoke === 'function') {
      return tauri.core.invoke.bind(tauri.core);
    }
    const internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === 'function') {
      return internals.invoke.bind(internals);
    }
  } catch {
    /* access to Tauri globals must never throw */
  }
  return null;
}

/** Normalize a Tauri rejection ({error:{code,message}} or string) into an API-style Error. */
function normalizeTauriError(err, depth = 0) {
  let source = err;
  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (trimmed.startsWith('{') && depth < 2) {
      try {
        source = JSON.parse(trimmed);
      } catch {
        /* keep original string */
      }
    }
  }
  let code = 'tauri_error';
  let message = '';
  let status;
  if (source && typeof source === 'object') {
    const envelope =
      source.error && typeof source.error === 'object' ? source.error : source;
    if (typeof envelope.code === 'string' && envelope.code) code = envelope.code;
    if (typeof envelope.message === 'string' && envelope.message) {
      message = envelope.message;
    } else if (typeof source.message === 'string' && source.message) {
      message = source.message;
    } else if (typeof source.error === 'string' && source.error) {
      message = source.error;
    }
    if (typeof source.status === 'number') status = source.status;
    if (typeof envelope.status === 'number') status = envelope.status;
  } else if (typeof source === 'string' && source) {
    message = source;
  }
  if (!message) message = '桌面引擎调用失败，请稍后重试。';
  const normalized = new Error(message);
  normalized.code = code;
  if (status !== undefined) normalized.status = status;
  normalized.isApiError = true;
  normalized.cause = err;
  return normalized;
}

function notifyMode() {
  const info = getModeInfo();
  for (const fn of listeners) {
    try {
      fn(info);
    } catch {
      /* listener errors must not break the bridge */
    }
  }
}

function setMode(mode, health = null, reason = '') {
  modeState = { mode, checked: true, reason, health };
  notifyMode();
}

export function getMode() {
  return modeState.mode;
}

export function isEngineConnected() {
  return modeState.mode === 'tauri' || modeState.mode === 'connected';
}

export function getModeInfo() {
  return { ...modeState };
}

export function onModeChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Safely read the optional classic-script bundle. */
export function getSample() {
  try {
    if (typeof window === 'undefined') return null;
    const sample = window.QUANT_ATELIER_SAMPLE;
    if (!sample || typeof sample !== 'object') return null;
    if (!sample.datasets || typeof sample.datasets !== 'object') return null;
    return sample;
  } catch {
    return null;
  }
}

function sampleDatasetsMap() {
  const sample = getSample();
  if (!sample) return {};
  const raw = sample.datasets;
  if (Array.isArray(raw)) {
    const out = {};
    for (const ds of raw) {
      if (ds && ds.dataset_id) out[ds.dataset_id] = ds;
    }
    return out;
  }
  return raw;
}

export function getSampleMeta() {
  const sample = getSample();
  if (!sample) return null;
  return {
    schema_version: sample.schema_version || null,
    generated_at: sample.generated_at || null,
    count: Object.keys(sampleDatasetsMap()).length,
  };
}

function summarizeDataset(ds, fallbackId) {
  const bars = Array.isArray(ds?.bars) ? ds.bars : [];
  const first = bars.length > 0 ? bars[0] : null;
  const last = bars.length > 0 ? bars[bars.length - 1] : null;
  return {
    dataset_id: ds?.dataset_id || fallbackId || '',
    symbol: ds?.symbol || '',
    timeframe: ds?.timeframe || '',
    start: ds?.start ?? (first ? first[0] : null),
    end: ds?.end ?? (last ? last[0] : null),
    bars: bars.length,
    has_funding: Array.isArray(ds?.funding) && ds.funding.length > 0,
    source: ds?.source || 'sample',
  };
}

export function listOfflineDatasets() {
  const map = sampleDatasetsMap();
  const list = [];
  for (const [id, ds] of Object.entries(map)) {
    if (!ds || typeof ds !== 'object') continue;
    if (!Array.isArray(ds.bars) || ds.bars.length === 0) continue;
    list.push(summarizeDataset({ ...ds, dataset_id: ds.dataset_id || id }, id));
  }
  list.sort((a, b) => {
    const sym = a.symbol.localeCompare(b.symbol);
    if (sym !== 0) return sym;
    return (TF_ORDER[a.timeframe] ?? 99) - (TF_ORDER[b.timeframe] ?? 99);
  });
  return list;
}

async function parseHttpError(res) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* ignore non-JSON error body */
  }
  const code = payload?.error?.code || (res.status === 404 ? 'not_found' : 'http_error');
  const message =
    payload?.error?.message ||
    payload?.message ||
    `本地引擎返回错误（HTTP ${res.status}）`;
  const err = new Error(message);
  err.code = code;
  err.status = res.status;
  err.isApiError = true;
  return err;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  if (typeof fetch !== 'function') throw new Error('当前环境不支持 fetch');
  let controller = null;
  let timer = null;
  if (typeof AbortController === 'function') {
    controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    return await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Probe /api/health with an ~800 ms AbortController timeout.
 * file:// or any probe failure => offline. Never throws.
 */
export async function detectMode() {
  // Desktop shell first: Tauri 2 Rust IPC exposes the same contract as /api/*.
  try {
    const invoke = getTauriInvoke();
    if (invoke) {
      try {
        const health = await invoke('qa_health', {});
        if (health && health.status === 'ok') {
          setMode('tauri', health, 'tauri_ipc');
          return getModeInfo();
        }
      } catch {
        /* health failure falls through to the browser probe unchanged */
      }
    }
  } catch {
    /* ignore Tauri detection errors and fall through */
  }
  try {
    const loc = typeof window !== 'undefined' ? window.location : null;
    if (loc && loc.protocol === 'file:') {
      setMode('offline', null, 'file_protocol');
      return getModeInfo();
    }
    if (typeof fetch !== 'function') {
      setMode('offline', null, 'no_fetch');
      return getModeInfo();
    }
    const controller =
      typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (controller) controller.abort();
    }, HEALTH_TIMEOUT_MS);
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`health HTTP ${res.status}`);
      const health = await res.json();
      if (!health || health.status !== 'ok') throw new Error('health payload invalid');
      setMode('connected', health, 'probe_ok');
    } catch (err) {
      clearTimeout(timer);
      setMode('offline', null, err?.name === 'AbortError' ? 'timeout' : 'probe_failed');
    }
  } catch {
    setMode('offline', null, 'probe_failed');
  }
  return getModeInfo();
}

/** Load dataset bodies the engine knows about but the offline sample does not hold. */
async function preloadEngineDatasets(summaries) {
  const sample = sampleDatasetsMap();
  for (const summary of summaries) {
    const id = summary && summary.dataset_id;
    if (!id || datasetCache.has(id)) continue;
    const local = sample[id];
    if (local && Array.isArray(local.bars) && local.bars.length > 0) continue;
    try {
      const res = await fetchWithTimeout(
        `/api/dataset/${encodeURIComponent(id)}`,
        { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' },
        5000,
      );
      if (!res.ok) continue;
      const body = await res.json();
      if (body && Array.isArray(body.bars) && body.bars.length > 0) {
        datasetCache.set(id, body);
      }
    } catch {
      /* a single missing dataset must not break the dataset list */
    }
  }
}

/** Preload Tauri dataset bodies that are not already present in sample/cache. */
async function preloadTauriDatasets(summaries, invoke) {
  const sample = sampleDatasetsMap();
  for (const summary of summaries) {
    const id = summary && summary.dataset_id;
    if (!id || datasetCache.has(id)) continue;
    const local = sample[id];
    if (local && Array.isArray(local.bars) && local.bars.length > 0) continue;
    try {
      const body = await invoke('qa_get_dataset', { dataset_id: id });
      if (body && Array.isArray(body.bars) && body.bars.length > 0) {
        datasetCache.set(id, body);
      }
    } catch {
      /* a single missing dataset must not break the dataset list */
    }
  }
}

/** List datasets from the engine when connected, otherwise from the sample. */
export async function listDatasets() {
  if (modeState.mode === 'tauri') {
    try {
      const invoke = getTauriInvoke();
      if (!invoke) throw new Error('tauri invoke unavailable');
      const payload = await invoke('qa_list_datasets', {});
      if (!Array.isArray(payload?.datasets)) throw new Error('dataset list invalid');
      await preloadTauriDatasets(payload.datasets, invoke);
      return payload.datasets;
    } catch {
      // Desktop engine vanished mid-session: transparently fall back to offline sample.
      setMode('offline', null, 'list_fallback');
      return listOfflineDatasets();
    }
  }
  if (modeState.mode === 'connected') {
    try {
      const res = await fetchWithTimeout(
        '/api/datasets',
        { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' },
        4000,
      );
      if (!res.ok) throw new Error('dataset list failed');
      const payload = await res.json();
      if (Array.isArray(payload?.datasets)) {
        await preloadEngineDatasets(payload.datasets);
        return payload.datasets;
      }
    } catch {
      // Engine vanished mid-session: transparently fall back to offline sample.
      setMode('offline', null, 'list_fallback');
    }
  }
  return listOfflineDatasets();
}

/** Retrieve a dataset body for charting (offline sample or cached fetch result). */
export function getDataset(datasetId) {
  if (!datasetId) return null;
  if (datasetCache.has(datasetId)) return datasetCache.get(datasetId);
  const map = sampleDatasetsMap();
  const ds = map[datasetId];
  if (ds && Array.isArray(ds.bars) && ds.bars.length > 0) {
    datasetCache.set(datasetId, ds);
    return ds;
  }
  return null;
}

/** Return the offline dataset object when present, without throwing. */
function resolveOfflineDataset(datasetId) {
  const cached = getDataset(datasetId);
  if (cached && Array.isArray(cached.bars) && cached.bars.length > 0) return cached;
  return null;
}

function offlineSimulate(request) {
  const datasetId = request?.dataset_id;
  const ds = resolveOfflineDataset(datasetId);
  if (!ds) {
    const err = new Error(
      `离线教学模式缺少数据集 ${datasetId || '(未指定)'}，请确认内置教学样本已就绪。`,
    );
    err.code = 'dataset_not_found';
    throw err;
  }
  return simulate(ds, request);
}

/** POST /api/simulate when connected, otherwise run the local JS simulator. */
export async function postSimulate(request) {
  if (modeState.mode === 'tauri') {
    // Parity-verified JS simulator runs locally with zero IPC latency.
    return offlineSimulate(request);
  }
  if (modeState.mode === 'connected') {
    try {
      const res = await fetchWithTimeout(
        '/api/simulate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(request),
        },
        15000,
      );
      if (!res.ok) throw await parseHttpError(res);
      return await res.json();
    } catch (err) {
      if (err && err.isApiError) throw err;
      // Network failure: fall back to local simulation if the dataset is available.
      try {
        const result = offlineSimulate(request);
        setMode('offline', null, 'simulate_fallback');
        return result;
      } catch {
        throw err;
      }
    }
  }
  return offlineSimulate(request);
}

/** POST /api/fetch — available with the local Python engine or Tauri desktop shell. */
export async function postFetch(request) {
  if (modeState.mode === 'tauri') {
    const invoke = getTauriInvoke();
    if (!invoke) {
      throw normalizeTauriError({
        code: 'tauri_unavailable',
        message: '桌面引擎 IPC 不可用，请重新启动 QuantAtelier 桌面端。',
      });
    }
    const req = request && typeof request === 'object' ? request : {};
    let data;
    try {
      data = await invoke('qa_fetch_market', {
        symbol: req.symbol,
        timeframe: req.timeframe,
        source: req.source,
        limit: req.limit,
      });
    } catch (err) {
      throw normalizeTauriError(err);
    }
    if (data && data.dataset && data.dataset.dataset_id) {
      const fetchedId = data.dataset.dataset_id;
      // Contract §11.2: fixtures win on duplicate dataset_id. Keep the canonical
      // fixture body for simulation/reload resolution; only cache cache-only bodies.
      const fixture = sampleDatasetsMap()[fetchedId];
      const collidesWithFixture = Boolean(
        fixture && Array.isArray(fixture.bars) && fixture.bars.length > 0,
      );
      if (!collidesWithFixture) {
        datasetCache.set(fetchedId, data.dataset);
      } else if (!datasetCache.has(fetchedId)) {
        datasetCache.set(fetchedId, fixture);
      }
    }
    return data;
  }
  if (modeState.mode !== 'connected') {
    const err = new Error(
      '离线教学模式无法获取最新数据：请先启动本地 Python 引擎（如 uv run python -m engine.server）并刷新页面，或使用已连接桌面引擎的 Tauri 桌面端。',
    );
    err.code = 'offline_mode';
    throw err;
  }
  const res = await fetchWithTimeout(
    '/api/fetch',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(request),
    },
    20000,
  );
  if (!res.ok) throw await parseHttpError(res);
  const data = await res.json();
  if (data && data.dataset && data.dataset.dataset_id) {
    datasetCache.set(data.dataset.dataset_id, data.dataset);
  }
  return data;
}

/** GET /api/paper/status with offline preview fallback. Never throws. */
export async function getPaperStatus() {
  if (modeState.mode === 'tauri') {
    try {
      const invoke = getTauriInvoke();
      if (invoke) {
        const payload = await invoke('qa_paper_status', {});
        if (payload && typeof payload === 'object') return payload;
      }
    } catch {
      /* fall through to offline preview */
    }
    return { ...OFFLINE_PAPER_STATUS };
  }
  if (modeState.mode === 'connected') {
    try {
      const res = await fetchWithTimeout(
        '/api/paper/status',
        { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' },
        4000,
      );
      if (res.ok) {
        const payload = await res.json();
        if (payload && typeof payload === 'object') return payload;
      }
    } catch {
      /* fall through to offline preview */
    }
  }
  return { ...OFFLINE_PAPER_STATUS };
}

/**
 * ============================================================================
 * TAURI 2 IPC
 * ----------------------------------------------------------------------------
 * Inside the desktop shell (window.__TAURI__.core.invoke or
 * window.__TAURI_INTERNALS__.invoke) invoke the real command and return its raw
 * result; errors propagate to the caller. In a plain browser the legacy stub
 * object is returned so callers never crash.
 * ============================================================================
 */
export async function invokeTauri(command, args = {}) {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke(command, args);
  }
  return {
    ok: false,
    stub: true,
    command,
    args,
    reason: 'tauri_not_available',
  };
}

/** Parity helper for saving a session from the future desktop shell. */
export async function saveToTauri(payload) {
  return invokeTauri('save_session', { payload });
}

export default {
  detectMode,
  listDatasets,
  postSimulate,
  postFetch,
  getPaperStatus,
  getDataset,
  getMode,
  getModeInfo,
  isEngineConnected,
  onModeChange,
  getSample,
  getSampleMeta,
  invokeTauri,
  saveToTauri,
};
