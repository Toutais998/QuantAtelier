// QuantAtelier — pure technical indicators and small statistics helpers.
// Definitions mirror Docs/CONTRACT.md §4 exactly.

const BAR_HOURS = {
  '15m': 0.25,
  '1h': 1,
  '4h': 4,
  '1d': 24,
};

/** Hours per bar for a supported timeframe string. */
export function barHours(timeframe) {
  return Object.prototype.hasOwnProperty.call(BAR_HOURS, timeframe) ? BAR_HOURS[timeframe] : 1;
}

/**
 * Simple moving average. Returns an array aligned with `values`;
 * entries are `null` until the window is fully populated.
 */
export function sma(values, window) {
  const n = Array.isArray(values) ? values.length : 0;
  const out = new Array(n).fill(null);
  if (!Number.isInteger(window) || window <= 0) return out;
  for (let i = window - 1; i < n; i += 1) {
    let sum = 0;
    for (let j = i - window + 1; j <= i; j += 1) sum += values[j];
    out[i] = sum / window;
  }
  return out;
}

/**
 * Rolling population standard deviation (ddof = 0):
 * sqrt(mean(x^2) - mean(x)^2) on the same window.
 */
export function popStd(values, window) {
  const n = Array.isArray(values) ? values.length : 0;
  const out = new Array(n).fill(null);
  if (!Number.isInteger(window) || window <= 0) return out;
  for (let i = window - 1; i < n; i += 1) {
    let sum = 0;
    let sumSq = 0;
    for (let j = i - window + 1; j <= i; j += 1) {
      const x = values[j];
      sum += x;
      sumSq += x * x;
    }
    const mean = sum / window;
    const variance = sumSq / window - mean * mean;
    out[i] = Math.sqrt(Math.max(0, variance));
  }
  return out;
}

/** Bollinger Bands: mid = SMA, upper/lower = mid ± stdMult * popStd. */
export function bollinger(values, window, stdMult = 2) {
  const mid = sma(values, window);
  const sd = popStd(values, window);
  const n = mid.length;
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  for (let i = 0; i < n; i += 1) {
    if (mid[i] === null || sd[i] === null) continue;
    upper[i] = mid[i] + stdMult * sd[i];
    lower[i] = mid[i] - stdMult * sd[i];
  }
  return { mid, upper, lower };
}

/**
 * Maximum drawdown as a positive percentage. The running peak is seeded
 * with `initialCapital` when supplied, otherwise the first value.
 */
export function maxDrawdown(values, initialCapital) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let peak = Number.isFinite(initialCapital) ? initialCapital : values[0];
  let worst = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value > peak) peak = value;
    if (peak > 0) {
      const dd = ((peak - value) / peak) * 100;
      if (dd > worst) worst = dd;
    }
  }
  return worst;
}

/** Sample standard deviation (ddof = 1). Returns 0 when n < 2. */
export function sampleStd(values) {
  if (!Array.isArray(values) || values.length < 2) return 0;
  const n = values.length;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += values[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i += 1) {
    const d = values[i] - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / (n - 1));
}
