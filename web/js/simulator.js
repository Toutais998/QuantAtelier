// QuantAtelier — offline deterministic simulator.
// Implements Docs/CONTRACT.md §3–§7 for dca, dual_ma, bollinger and funding_arb.
// Every signal is derived from closes 0..t only and executes at bar t+1 open.

import { bollinger, maxDrawdown, sampleStd, barHours, sma as smaArray } from './indicators.js';

const STRATEGIES = ['dca', 'dual_ma', 'bollinger', 'funding_arb'];

const DEFAULT_PARAMS = {
  dca: { interval_bars: 24, amount_per_buy: 100 },
  dual_ma: { fast: 20, slow: 50, cooldown_bars: 0, split_ratio: 0.0 },
  bollinger: { window: 20, std_mult: 2.0, stop_loss_pct: 5.0, split_ratio: 0.0 },
  funding_arb: { perp_leverage: 2.0, funding_shift: 0.0, exit_at_end: true },
};

function invalid(message) {
  const err = new Error(message);
  err.code = 'invalid_params';
  return err;
}

function asNumber(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number') return NaN;
  return Number.isFinite(value) ? value : NaN;
}

function asInt(value, fallback) {
  const n = asNumber(value, fallback);
  return Number.isInteger(n) ? n : NaN;
}

function asBool(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  throw invalid('exit_at_end 必须是布尔值');
}

function checkRange(name, value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw invalid(`${name} 必须在 ${min}..${max} 范围内`);
  }
}

/** Validate and fill defaults for a simulation request. */
export function normalizeConfig(config = {}) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw invalid('request 必须是对象');
  }
  const strategy = typeof config.strategy === 'string' ? config.strategy.trim() : '';
  if (!STRATEGIES.includes(strategy)) {
    throw invalid(`未知策略：${strategy || '(空)'}`);
  }
  const initial_capital = asNumber(config.initial_capital, 10000);
  checkRange('initial_capital', initial_capital, 100, 1e9);
  const fee_bps = asNumber(config.fee_bps, 10);
  checkRange('fee_bps', fee_bps, 0, 100);
  const slippage_bps = asNumber(config.slippage_bps, 5);
  checkRange('slippage_bps', slippage_bps, 0, 100);

  const rawParams = config.params;
  if (
    rawParams !== undefined &&
    rawParams !== null &&
    (typeof rawParams !== 'object' || Array.isArray(rawParams))
  ) {
    throw invalid('params 必须是对象');
  }
  const raw = rawParams || {};
  let params;
  if (strategy === 'dca') {
    const interval_bars = asInt(raw.interval_bars, 24);
    const amount_per_buy = asNumber(raw.amount_per_buy, 100);
    checkRange('interval_bars', interval_bars, 1, 500);
    checkRange('amount_per_buy', amount_per_buy, 1, 1e6);
    params = { interval_bars, amount_per_buy };
  } else if (strategy === 'dual_ma') {
    const fast = asInt(raw.fast, 20);
    const slow = asInt(raw.slow, 50);
    const cooldown_bars = asInt(raw.cooldown_bars, 0);
    const split_ratio = Object.prototype.hasOwnProperty.call(raw, 'split_ratio')
      ? asNumber(raw.split_ratio, NaN)
      : 0.0;
    checkRange('fast', fast, 2, 200);
    checkRange('slow', slow, 3, 400);
    if (!(fast < slow)) throw invalid('fast 必须小于 slow');
    checkRange('cooldown_bars', cooldown_bars, 0, 100);
    checkRange('split_ratio', split_ratio, 0.0, 0.9);
    params = { fast, slow, cooldown_bars, split_ratio };
  } else if (strategy === 'bollinger') {
    const window = asInt(raw.window, 20);
    const std_mult = asNumber(raw.std_mult, 2.0);
    const stop_loss_pct = asNumber(raw.stop_loss_pct, 5.0);
    const split_ratio = Object.prototype.hasOwnProperty.call(raw, 'split_ratio')
      ? asNumber(raw.split_ratio, NaN)
      : 0.0;
    checkRange('window', window, 5, 200);
    checkRange('std_mult', std_mult, 0.5, 4);
    checkRange('stop_loss_pct', stop_loss_pct, 0, 50);
    checkRange('split_ratio', split_ratio, 0.0, 0.9);
    params = { window, std_mult, stop_loss_pct, split_ratio };
  } else {
    const perp_leverage = asNumber(raw.perp_leverage, 2.0);
    const funding_shift = asNumber(raw.funding_shift, 0.0);
    const exit_at_end = asBool(raw.exit_at_end, true);
    checkRange('perp_leverage', perp_leverage, 1, 20);
    checkRange('funding_shift', funding_shift, -0.005, 0.005);
    params = { perp_leverage, funding_shift, exit_at_end };
  }

  return { strategy, params, initial_capital, fee_bps, slippage_bps };
}

function buildDrawdown(equitySeries, initialCapital) {
  let peak = initialCapital;
  const out = [];
  for (const [t, eq] of equitySeries) {
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? (eq / peak - 1) * 100 : 0;
    out.push([t, dd]);
  }
  return out;
}

function computeMetrics({ equitySeries, trades, fills, initialCapital, timeframe }) {
  const n = equitySeries.length;
  const finalEquity = n > 0 ? equitySeries[n - 1][1] : initialCapital;
  const t0 = n > 0 ? equitySeries[0][0] : 0;
  const tLast = n > 0 ? equitySeries[n - 1][0] : 0;

  const totalReturn = (finalEquity / initialCapital - 1) * 100;

  const years = (tLast - t0) / (365.25 * 86400 * 1000);
  let cagr = 0;
  if (years <= 0) {
    cagr = 0;
  } else if (finalEquity <= 0) {
    cagr = -100;
  } else {
    cagr = (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100;
  }

  const equityValues = equitySeries.map(([, eq]) => eq);
  const maxDd = maxDrawdown(equityValues, initialCapital);

  const returns = [];
  for (let i = 1; i < n; i += 1) {
    const prev = equitySeries[i - 1][1];
    returns.push(prev === 0 ? 0 : equitySeries[i][1] / prev - 1);
  }
  const sd = sampleStd(returns);
  let sharpe = 0;
  if (returns.length >= 2 && sd !== 0) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const barsPerYear = (365.25 * 24) / barHours(timeframe);
    sharpe = (mean / sd) * Math.sqrt(barsPerYear);
  }

  const wins = trades.filter((t) => t.net_pnl > 0);
  const winRate = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;

  let profitFactor = 0;
  if (trades.length > 0) {
    let winSum = 0;
    let lossSum = 0;
    let winCount = 0;
    for (const t of trades) {
      if (t.net_pnl > 0) {
        winSum += t.net_pnl;
        winCount += 1;
      } else if (t.net_pnl < 0) {
        lossSum += Math.abs(t.net_pnl);
      }
    }
    if (lossSum === 0) {
      profitFactor = winCount > 0 ? 99.9 : 0;
    } else {
      profitFactor = winSum / lossSum;
    }
  }

  let totalFees = 0;
  let turnoverNotional = 0;
  for (const fill of fills) {
    totalFees += Number.isFinite(fill.fee) ? fill.fee : 0;
    turnoverNotional += Math.abs(Number.isFinite(fill.notional) ? fill.notional : 0);
  }

  return {
    total_return_pct: totalReturn,
    cagr_pct: cagr,
    max_drawdown_pct: maxDd,
    sharpe,
    win_rate_pct: winRate,
    profit_factor: profitFactor,
    total_fees: totalFees,
    fee_drag_pct: (totalFees / initialCapital) * 100,
    turnover_ratio: turnoverNotional / initialCapital,
    num_trades: trades.length,
    final_equity: finalEquity,
  };
}

function makeTrade(entry, exitIdx, exitPrice, exitT, qty, fees, isOpen) {
  const gross = qty * (exitPrice - entry.entry_price);
  const net = gross - fees;
  const denom = qty * entry.entry_price;
  return {
    entry_t: entry.entry_t,
    exit_t: exitT,
    entry_price: entry.entry_price,
    exit_price: exitPrice,
    qty,
    gross_pnl: gross,
    fees,
    net_pnl: net,
    return_pct: denom !== 0 ? (net / denom) * 100 : 0,
    bars_held: exitIdx - entry.entry_idx,
    side: 'long',
    open: isOpen,
  };
}

function emptyResult(dataset, config, prices) {
  const times = prices.times || [];
  const initial = config.initial_capital;
  const equity = times.length > 0 ? [[times[0], initial]] : [];
  const drawdown = buildDrawdown(equity, initial);
  return {
    strategy: config.strategy,
    dataset_id: config.dataset_id || dataset.dataset_id || '',
    symbol: dataset.symbol || '',
    timeframe: dataset.timeframe || '1h',
    initial_capital: initial,
    fee_bps: config.fee_bps,
    slippage_bps: config.slippage_bps,
    params: config.params,
    metrics: computeMetrics({
      equitySeries: equity,
      trades: [],
      fills: [],
      initialCapital: initial,
      timeframe: dataset.timeframe || '1h',
    }),
    equity,
    drawdown,
    fills: [],
    trades: [],
    extras: { split: null },
    warnings: [],
  };
}

const VALID_TIMEFRAMES = new Set(['15m', '1h', '4h', '1d']);

function finiteOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function extractBars(dataset) {
  const rawBars = dataset && dataset.bars;
  if (!Array.isArray(rawBars)) throw invalid('dataset.bars 必须是数组');
  const timeframe = dataset.timeframe === undefined || dataset.timeframe === null ? '1h' : String(dataset.timeframe);
  if (!VALID_TIMEFRAMES.has(timeframe)) throw invalid(`未知的时间周期：${timeframe}`);
  const times = [];
  const opens = [];
  const highs = [];
  const lows = [];
  const closes = [];
  const volumes = [];
  for (const b of rawBars) {
    if (!Array.isArray(b) || b.length < 6) {
      throw invalid('每根 K 线必须是 [t, open, high, low, close, volume]');
    }
    const { 0: t, 1: o, 4: c } = b;
    if (
      typeof t !== 'number' ||
      !Number.isFinite(t) ||
      typeof o !== 'number' ||
      !Number.isFinite(o) ||
      typeof c !== 'number' ||
      !Number.isFinite(c)
    ) {
      throw invalid('K 线的 t/open/close 必须是有限数字');
    }
    times.push(t);
    opens.push(o);
    highs.push(finiteOrZero(b[2]));
    lows.push(finiteOrZero(b[3]));
    closes.push(c);
    volumes.push(finiteOrZero(b[5]));
  }
  return { times, opens, highs, lows, closes, volumes, n: times.length };
}

function finishResponse(dataset, config, prices, { equity, fills, trades, extras, warnings }) {
  const drawdown = buildDrawdown(equity, config.initial_capital);
  const metrics = computeMetrics({
    equitySeries: equity,
    trades,
    fills,
    initialCapital: config.initial_capital,
    timeframe: dataset.timeframe || '1h',
  });
  return {
    strategy: config.strategy,
    dataset_id: config.dataset_id || dataset.dataset_id || '',
    symbol: dataset.symbol || '',
    timeframe: dataset.timeframe || '1h',
    initial_capital: config.initial_capital,
    fee_bps: config.fee_bps,
    slippage_bps: config.slippage_bps,
    params: config.params,
    metrics,
    equity,
    drawdown,
    fills,
    trades,
    extras,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 4.5 In-sample / out-of-sample split reporting (reporting partition only)
// ---------------------------------------------------------------------------
function windowTotalReturnPct(finalEquity, startEquity) {
  if (!(startEquity > 0)) return 0;
  return (finalEquity / startEquity - 1) * 100;
}

function windowCagrPct(finalEquity, startEquity, tStart, tEnd) {
  const years = (Number(tEnd) - Number(tStart)) / (365.25 * 86400 * 1000);
  if (!(years > 0)) return 0;
  if (!(finalEquity > 0)) return -100;
  if (!(startEquity > 0)) return 0;
  const ratio = finalEquity / startEquity;
  if (!(ratio > 0)) return -100;
  try {
    const growth = Math.exp(Math.log(ratio) / years);
    if (!Number.isFinite(growth)) return ratio < 1 ? -100 : 0;
    return (growth - 1) * 100;
  } catch {
    return ratio < 1 ? -100 : 0;
  }
}

function windowMaxDrawdownPct(windowEquity, startEquity) {
  if (!(startEquity > 0)) return 0;
  let peak = startEquity;
  let maxDd = 0;
  for (const eq of windowEquity) {
    if (eq > peak) peak = eq;
    if (peak > 0) {
      const loss = ((peak - eq) / peak) * 100;
      if (loss > maxDd) maxDd = loss;
    }
  }
  return maxDd;
}

function windowSharpe(returns, timeframe, startEquity) {
  if (!(startEquity > 0)) return 0;
  const count = returns.length;
  if (count < 2) return 0;
  let mean = 0;
  for (const r of returns) mean += r;
  mean /= count;
  let variance = 0;
  for (const r of returns) {
    const d = r - mean;
    variance += d * d;
  }
  variance /= count - 1;
  if (!(variance > 0) || !Number.isFinite(variance)) return 0;
  const std = Math.sqrt(variance);
  if (std === 0) return 0;
  const barsPerYear = (365.25 * 24) / barHours(timeframe);
  return (mean / std) * Math.sqrt(barsPerYear);
}

function equityReturns(equity, startIndex, endIndex) {
  const out = [];
  for (let i = startIndex; i < endIndex; i += 1) {
    const prev = equity[i - 1];
    out.push(prev === 0 ? 0 : equity[i] / prev - 1);
  }
  return out;
}

function buildSplit(equitySeries, trades, timeframe, initialCapital, splitRatio) {
  if (splitRatio === 0.0) return { split: null, warning: null };
  const n = equitySeries.length;
  const splitIdx = Math.floor(n * (1 - splitRatio));
  if (splitIdx < 2 || n - splitIdx < 2) {
    return { split: null, warning: 'insufficient_split_data' };
  }
  const times = equitySeries.map((p) => p[0]);
  const equity = equitySeries.map((p) => p[1]);

  const inStartT = times[0];
  const inEndT = times[splitIdx - 1];
  const outStartT = times[splitIdx];
  const outEndT = times[n - 1];

  const inStartEquity = initialCapital;
  const inFinalEquity = equity[splitIdx - 1];
  const inTotal = windowTotalReturnPct(inFinalEquity, inStartEquity);
  const inCagr = windowCagrPct(inFinalEquity, inStartEquity, inStartT, inEndT);
  const inDd = windowMaxDrawdownPct(equity.slice(0, splitIdx), inStartEquity);
  const inReturns = equityReturns(equity, 1, splitIdx);
  const inSharpe = windowSharpe(inReturns, timeframe, inStartEquity);

  const outStartEquity = equity[splitIdx - 1];
  const outFinalEquity = equity[n - 1];
  const outTotal = windowTotalReturnPct(outFinalEquity, outStartEquity);
  const outCagr = windowCagrPct(outFinalEquity, outStartEquity, outStartT, outEndT);
  const outDd = windowMaxDrawdownPct(equity.slice(splitIdx), outStartEquity);
  const outReturns = equityReturns(equity, splitIdx, n);
  const outSharpe = windowSharpe(outReturns, timeframe, outStartEquity);

  let inNumTrades = 0;
  let outNumTrades = 0;
  for (const trade of trades || []) {
    const entryT = trade ? trade.entry_t : null;
    if (entryT === null || entryT === undefined) continue;
    if (entryT <= inEndT) inNumTrades += 1;
    if (entryT >= outStartT) outNumTrades += 1;
  }

  const degradationPct = inTotal - outTotal;
  const overfitFlag = Boolean(
    (inTotal > 0 && outTotal < 0) || degradationPct >= 20.0,
  );
  return {
    split: {
      split_ratio: splitRatio,
      split_index: splitIdx,
      in_sample_start_t: inStartT,
      in_sample_end_t: inEndT,
      out_of_sample_start_t: outStartT,
      out_of_sample_end_t: outEndT,
      degradation_pct: degradationPct,
      overfit_flag: overfitFlag,
      in_sample: {
        total_return_pct: inTotal,
        cagr_pct: inCagr,
        max_drawdown_pct: inDd,
        sharpe: inSharpe,
        num_trades: inNumTrades,
        bar_count: splitIdx,
      },
      out_of_sample: {
        total_return_pct: outTotal,
        cagr_pct: outCagr,
        max_drawdown_pct: outDd,
        sharpe: outSharpe,
        num_trades: outNumTrades,
        bar_count: n - splitIdx,
      },
    },
    warning: overfitFlag ? 'overfit_suspected' : null,
  };
}

// ---------------------------------------------------------------------------
// 4.1 DCA
// ---------------------------------------------------------------------------
function simulateDca(dataset, config, prices) {
  const { times, opens, closes, n } = prices;
  const { interval_bars, amount_per_buy } = config.params;
  const initial = config.initial_capital;
  const fee_rate = config.fee_bps / 10000;
  const slip = config.slippage_bps / 10000;

  const equity = [];
  const fills = [];
  const lots = [];
  let cash = initial;
  let qtyTotal = 0;
  let totalInvested = 0;
  let pendingSpend = null;

  for (let i = 0; i < n; i += 1) {
    if (i > 0 && pendingSpend !== null) {
      const spend = pendingSpend;
      pendingSpend = null;
      const fill = opens[i] * (1 + slip);
      const qty = spend / (fill * (1 + fee_rate));
      const fee = qty * fill * fee_rate;
      const notional = qty * fill;
      cash -= spend;
      qtyTotal += qty;
      totalInvested += spend;
      fills.push({
        t: times[i],
        side: 'buy',
        price: fill,
        qty,
        notional,
        fee,
        cash_after: cash,
        position_after: qtyTotal,
      });
      lots.push({
        entry_idx: i,
        entry_t: times[i],
        entry_price: fill,
        qty,
        fee,
        spend,
      });
    }

    equity.push([times[i], i === 0 ? initial : cash + qtyTotal * closes[i]]);

    if (i < n - 1 && i % interval_bars === 0) {
      const spend = Math.min(amount_per_buy, cash);
      if (spend >= 1.0) pendingSpend = spend;
    }
  }

  const closeLast = closes[n - 1];
  const lastT = times[n - 1];
  const trades = lots.map((lot) => {
    const gross = lot.qty * (closeLast - lot.entry_price);
    const net = lot.qty * closeLast - lot.spend;
    const denom = lot.qty * lot.entry_price;
    return {
      entry_t: lot.entry_t,
      exit_t: lastT,
      entry_price: lot.entry_price,
      exit_price: closeLast,
      qty: lot.qty,
      gross_pnl: gross,
      fees: lot.fee,
      net_pnl: net,
      return_pct: denom !== 0 ? (net / denom) * 100 : 0,
      bars_held: n - 1 - lot.entry_idx,
      side: 'long',
      open: true,
    };
  });

  // buy_hold benchmark: all initial capital at bar 1 open, same fee + slippage.
  const buyHold = [];
  if (n > 0) {
    if (n === 1) {
      buyHold.push([times[0], initial]);
    } else {
      buyHold.push([times[0], initial]);
      const bhFill = opens[1] * (1 + slip);
      const bhQty = initial / (bhFill * (1 + fee_rate));
      for (let i = 1; i < n; i += 1) {
        buyHold.push([times[i], bhQty * closes[i]]);
      }
    }
  }

  // frictionless benchmark: identical schedule with fee_rate = 0, slip = 0.
  const frictionless = [];
  {
    let fCash = initial;
    let fQty = 0;
    let fPending = null;
    for (let i = 0; i < n; i += 1) {
      if (i > 0 && fPending !== null) {
        const spend = fPending;
        fPending = null;
        const fill = opens[i];
        const qty = spend / fill;
        fCash -= spend;
        fQty += qty;
      }
      frictionless.push([times[i], i === 0 ? initial : fCash + fQty * closes[i]]);
      if (i < n - 1 && i % interval_bars === 0) {
        const spend = Math.min(amount_per_buy, fCash);
        if (spend >= 1.0) fPending = spend;
      }
    }
  }

  return finishResponse(dataset, config, prices, {
    equity,
    fills,
    trades,
    extras: {
      benchmarks: {
        buy_hold: buyHold,
        frictionless,
        total_invested: totalInvested,
      },
      split: null,
    },
    warnings: [],
  });
}

// ---------------------------------------------------------------------------
// 4.2 Dual MA trend CTA
// ---------------------------------------------------------------------------
function simulateDualMa(dataset, config, prices) {
  const { times, opens, closes, n } = prices;
  const { fast, slow, cooldown_bars } = config.params;
  const initial = config.initial_capital;
  const fee_rate = config.fee_bps / 10000;
  const slip = config.slippage_bps / 10000;

  const maFast = smaArray(closes, fast);
  const maSlow = smaArray(closes, slow);

  const equity = [];
  const fills = [];
  const trades = [];
  let cash = initial;
  let qty = 0;
  let entry = null;
  let pending = null;
  let lastExitBar = null;

  for (let i = 0; i < n; i += 1) {
    if (i > 0 && pending !== null) {
      if (pending === 'buy') {
        const fill = opens[i] * (1 + slip);
        const buyQty = cash / (fill * (1 + fee_rate));
        const fee = buyQty * fill * fee_rate;
        const notional = buyQty * fill;
        cash = 0;
        qty = buyQty;
        fills.push({
          t: times[i],
          side: 'buy',
          price: fill,
          qty: buyQty,
          notional,
          fee,
          cash_after: cash,
          position_after: qty,
        });
        entry = {
          entry_idx: i,
          entry_t: times[i],
          entry_price: fill,
          qty: buyQty,
          fee,
        };
      } else if (pending === 'sell') {
        const fill = opens[i] * (1 - slip);
        const fee = qty * fill * fee_rate;
        const notional = qty * fill;
        cash = qty * fill * (1 - fee_rate);
        fills.push({
          t: times[i],
          side: 'sell',
          price: fill,
          qty,
          notional,
          fee,
          cash_after: cash,
          position_after: 0,
        });
        lastExitBar = i;
        if (entry) {
          trades.push(makeTrade(entry, i, fill, times[i], qty, entry.fee + fee, false));
          entry = null;
        }
        qty = 0;
      }
    }
    pending = null;

    equity.push([times[i], i === 0 ? initial : cash + qty * closes[i]]);

    if (i < n - 1 && i >= slow - 1) {
      const f = maFast[i];
      const s = maSlow[i];
      const targetLong = f !== null && s !== null && f > s;
      if (qty > 0) {
        if (!targetLong) pending = 'sell';
      } else if (targetLong) {
        if (lastExitBar === null || i >= lastExitBar + cooldown_bars) pending = 'buy';
      }
    }
  }

  if (qty > 0 && entry) {
    const closeLast = closes[n - 1];
    trades.push(
      makeTrade(entry, n - 1, closeLast, times[n - 1], qty, entry.fee, true),
    );
  }

  return finishResponse(dataset, config, prices, {
    equity,
    fills,
    trades,
    extras: {
      indicators: {
        ma_fast: times.map((t, i) => [t, maFast[i] === null ? null : maFast[i]]),
        ma_slow: times.map((t, i) => [t, maSlow[i] === null ? null : maSlow[i]]),
      },
    },
    warnings: [],
  });
}

// ---------------------------------------------------------------------------
// 4.3 Bollinger mean reversion
// ---------------------------------------------------------------------------
function simulateBollinger(dataset, config, prices) {
  const { times, opens, closes, n } = prices;
  const { window, std_mult, stop_loss_pct } = config.params;
  const initial = config.initial_capital;
  const fee_rate = config.fee_bps / 10000;
  const slip = config.slippage_bps / 10000;

  const bands = bollinger(closes, window, std_mult);
  const { mid, upper, lower } = bands;

  const equity = [];
  const fills = [];
  const trades = [];
  let cash = initial;
  let qty = 0;
  let entry = null;
  let pending = null;

  for (let i = 0; i < n; i += 1) {
    if (i > 0 && pending !== null) {
      if (pending === 'buy') {
        const fill = opens[i] * (1 + slip);
        const buyQty = cash / (fill * (1 + fee_rate));
        const fee = buyQty * fill * fee_rate;
        const notional = buyQty * fill;
        cash = 0;
        qty = buyQty;
        fills.push({
          t: times[i],
          side: 'buy',
          price: fill,
          qty: buyQty,
          notional,
          fee,
          cash_after: cash,
          position_after: qty,
        });
        entry = {
          entry_idx: i,
          entry_t: times[i],
          entry_price: fill,
          qty: buyQty,
          fee,
        };
      } else if (pending === 'sell') {
        const fill = opens[i] * (1 - slip);
        const fee = qty * fill * fee_rate;
        const notional = qty * fill;
        cash = qty * fill * (1 - fee_rate);
        fills.push({
          t: times[i],
          side: 'sell',
          price: fill,
          qty,
          notional,
          fee,
          cash_after: cash,
          position_after: 0,
        });
        if (entry) {
          trades.push(makeTrade(entry, i, fill, times[i], qty, entry.fee + fee, false));
          entry = null;
        }
        qty = 0;
      }
    }
    pending = null;

    equity.push([times[i], i === 0 ? initial : cash + qty * closes[i]]);

    if (i < n - 1 && i >= window - 1 && mid[i] !== null && lower[i] !== null) {
      if (qty > 0 && entry) {
        const stopHit =
          stop_loss_pct > 0 && closes[i] <= entry.entry_price * (1 - stop_loss_pct / 100);
        if (closes[i] > mid[i] || stopHit) pending = 'sell';
      } else if (qty === 0) {
        if (closes[i] < lower[i]) pending = 'buy';
      }
    }
  }

  if (qty > 0 && entry) {
    const closeLast = closes[n - 1];
    trades.push(
      makeTrade(entry, n - 1, closeLast, times[n - 1], qty, entry.fee, true),
    );
  }

  return finishResponse(dataset, config, prices, {
    equity,
    fills,
    trades,
    extras: {
      indicators: {
        mid: times.map((t, i) => [t, mid[i] === null ? null : mid[i]]),
        upper: times.map((t, i) => [t, upper[i] === null ? null : upper[i]]),
        lower: times.map((t, i) => [t, lower[i] === null ? null : lower[i]]),
      },
    },
    warnings: [],
  });
}

// ---------------------------------------------------------------------------
// 4.4 Funding-rate arbitrage (spot long + perp short, delta-neutral)
// ---------------------------------------------------------------------------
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

function emptyFundingExtras(times, basis, leverage, n, equityValue) {
  const ledger = [];
  const basisCurve = [];
  for (let i = 1; i < n; i += 1) {
    ledger.push({
      t: times[i],
      spot_value: 0,
      spot_pnl: 0,
      perp_pnl: 0,
      funding_cum: 0,
      basis_bps: basis[i],
      equity: equityValue,
      margin_ratio_pct: null,
    });
    basisCurve.push([times[i], basis[i]]);
  }
  return {
    ledger,
    funding_series: [],
    basis_curve: basisCurve,
    margin_safety: { min_margin_ratio_pct: null, liquidated: false, maintenance_pct: 0.5 },
    total_funding: 0,
    notional: 0,
    spot_qty: 0,
    perp_qty: 0,
    perp_leverage: leverage,
    split: null,
  };
}

function simulateFundingArb(dataset, config, prices) {
  const { times, opens, closes, n } = prices;
  const { perp_leverage, funding_shift, exit_at_end } = config.params;
  const initial = config.initial_capital;
  const fee_rate = config.fee_bps / 10000;
  const slip = config.slippage_bps / 10000;

  // Map timestamp -> basis bps; bars without an entry default to 0.
  const basisByT = new Map();
  if (Array.isArray(dataset.basis_bps)) {
    for (const item of dataset.basis_bps) {
      if (!Array.isArray(item) || item.length < 2) continue;
      const bp = Number(item[1]);
      if (typeof item[0] === 'boolean' || item[0] === null || item[0] === undefined) continue;
      if (Number.isFinite(bp)) basisByT.set(item[0], bp);
    }
  }
  const basis = times.map((t) => (basisByT.has(t) ? basisByT.get(t) : 0));

  if (n < 2) {
    return finishResponse(dataset, config, prices, {
      equity: times.map((t) => [t, initial]),
      fills: [],
      trades: [],
      extras: emptyFundingExtras(times, basis, perp_leverage, n, initial),
      warnings: [],
    });
  }

  const perpPrice = times.map((t, i) => closes[i] * (1 + basis[i] / 10000));

  const notional = initial / (1 + 1 / perp_leverage);
  const spotFill = opens[1] * (1 + slip);
  const perpOpen = opens[1] * (1 + basis[1] / 10000);
  const perpFill = perpOpen * (1 - slip);

  if (!(opens[1] > 0) || !(spotFill > 0) || !(perpFill > 0)) {
    return finishResponse(dataset, config, prices, {
      equity: times.map((t) => [t, initial]),
      fills: [],
      trades: [],
      extras: emptyFundingExtras(times, basis, perp_leverage, n, initial),
      warnings: ['invalid_entry_price'],
    });
  }

  const spotFee = notional * fee_rate;
  const spotQty = (notional - spotFee) / spotFill;
  // Exact base-asset delta neutrality: the perp short matches the spot quantity
  // (contract §4.4); the perp fee is charged on its own filled notional.
  const perpQty = spotQty;
  const perpFee = perpQty * perpFill * fee_rate;

  const marginBucket = notional / perp_leverage - perpFee;
  const cash = initial - notional - notional / perp_leverage; // identically 0

  const fills = [
    {
      t: times[1],
      leg: 'spot',
      side: 'buy',
      price: spotFill,
      qty: spotQty,
      notional: spotQty * spotFill,
      fee: spotFee,
    },
    {
      t: times[1],
      leg: 'perp',
      side: 'short',
      price: perpFill,
      qty: perpQty,
      notional: perpQty * perpFill,
      fee: perpFee,
    },
  ];

  // Funding settlements applied to the bar whose timestamp is the last <= t_f.
  const fundingAtBar = new Array(n).fill(0);
  const fundingSeries = [];
  const rawFunding = Array.isArray(dataset.funding) ? dataset.funding : [];
  const events = [];
  for (const item of rawFunding) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const tf = Number(item[0]);
    const rate = Number(item[1]);
    if (!Number.isFinite(tf) || !Number.isFinite(rate)) continue;
    events.push([tf, rate]);
  }
  events.sort((a, b) => a[0] - b[0]);
  for (const [tf, rate] of events) {
    const i = lastIndexAtOrBefore(times, tf);
    if (i < 1 || i > n - 1) continue;
    const effectiveRate = rate + funding_shift;
    const cashflow = perpQty * perpPrice[i] * effectiveRate;
    fundingAtBar[i] += cashflow;
    fundingSeries.push({
      t: tf,
      rate,
      effective_rate: effectiveRate,
      cashflow,
    });
  }

  const fundingCum = new Array(n).fill(0);
  let runningFunding = 0;
  for (let i = 1; i < n; i += 1) {
    runningFunding += fundingAtBar[i];
    fundingCum[i] = runningFunding;
  }

  const equity = new Array(n).fill(initial);
  equity[0] = initial;
  const marginRatio = new Array(n).fill(0);
  const spotValues = new Array(n).fill(0);
  const spotPnls = new Array(n).fill(0);
  const perpPnls = new Array(n).fill(0);

  for (let i = 1; i < n; i += 1) {
    const spotValue = spotQty * closes[i];
    const spotPnl = spotValue - (notional - spotFee);
    const perpUnreal = perpQty * (perpFill - perpPrice[i]);
    const perpPnl = perpUnreal - perpFee;
    equity[i] = marginBucket + fundingCum[i] + spotValue + perpUnreal;
    marginRatio[i] = ((marginBucket + fundingCum[i] + perpUnreal) / notional) * 100;
    spotValues[i] = spotValue;
    spotPnls[i] = spotPnl;
    perpPnls[i] = perpPnl;
  }

  const last = n - 1;
  if (exit_at_end) {
    const spotExitFill = closes[last] * (1 - slip);
    const spotExitFee = spotQty * spotExitFill * fee_rate;
    const spotProceeds = spotQty * spotExitFill - spotExitFee;

    const perpExitFill = perpPrice[last] * (1 + slip);
    const perpExitFee = perpQty * perpExitFill * fee_rate;
    const perpExitPnl = perpQty * (perpFill - perpExitFill) - perpExitFee;

    equity[last] = marginBucket + fundingCum[last] + spotProceeds + perpExitPnl;

    fills.push({
      t: times[last],
      leg: 'spot',
      side: 'sell',
      price: spotExitFill,
      qty: spotQty,
      notional: spotQty * spotExitFill,
      fee: spotExitFee,
    });
    fills.push({
      t: times[last],
      leg: 'perp',
      side: 'cover',
      price: perpExitFill,
      qty: perpQty,
      notional: perpQty * perpExitFill,
      fee: perpExitFee,
    });
  }

  const ledger = [];
  const basisCurve = [];
  for (let i = 1; i < n; i += 1) {
    ledger.push({
      t: times[i],
      spot_value: spotValues[i],
      spot_pnl: spotPnls[i],
      perp_pnl: perpPnls[i],
      funding_cum: fundingCum[i],
      basis_bps: basis[i],
      equity: equity[i],
      margin_ratio_pct: marginRatio[i],
    });
    basisCurve.push([times[i], basis[i]]);
  }

  let minMarginRatio = marginRatio[1];
  for (let i = 2; i < n; i += 1) {
    if (marginRatio[i] < minMarginRatio) minMarginRatio = marginRatio[i];
  }
  if (!Number.isFinite(minMarginRatio)) minMarginRatio = 0;
  const maintenancePct = 0.5;
  const liquidated = minMarginRatio <= maintenancePct;

  const totalFunding = fundingCum[last];
  let totalFees = 0;
  for (const fill of fills) totalFees += fill.fee;
  const netPnl = equity[last] - initial;

  const trades = [
    {
      side: 'delta-neutral',
      net_pnl: netPnl,
      fees: totalFees,
      return_pct: (netPnl / initial) * 100,
      open: !exit_at_end,
    },
  ];

  const warnings = [];
  if (perp_leverage > 5) warnings.push('high_leverage');
  if (liquidated) warnings.push('margin_call');

  const equitySeries = times.map((t, i) => [t, equity[i]]);

  return finishResponse(dataset, config, prices, {
    equity: equitySeries,
    fills,
    trades,
    extras: {
      ledger,
      funding_series: fundingSeries,
      basis_curve: basisCurve,
      margin_safety: {
        min_margin_ratio_pct: minMarginRatio,
        liquidated,
        maintenance_pct: maintenancePct,
      },
      total_funding: totalFunding,
      notional,
      spot_qty: spotQty,
      perp_qty: perpQty,
      perp_leverage,
      split: null,
    },
    warnings,
  });
}

/**
 * Run a deterministic backtest/simulation per CONTRACT §3–§7.
 * @param {object} dataset Dataset per CONTRACT §1.
 * @param {object} rawConfig Simulation request per CONTRACT §2.
 */
export function simulate(dataset, rawConfig = {}) {
  if (dataset === null || typeof dataset !== 'object' || Array.isArray(dataset)) {
    throw invalid('dataset 必须是对象');
  }
  const ds = dataset;
  const config = normalizeConfig(rawConfig);
  const prices = extractBars(ds);
  let result;
  if (prices.n === 0) {
    result = emptyResult(ds, config, prices);
  } else if (config.strategy === 'dca') {
    result = simulateDca(ds, config, prices);
  } else if (config.strategy === 'dual_ma') {
    result = simulateDualMa(ds, config, prices);
  } else if (config.strategy === 'bollinger') {
    result = simulateBollinger(ds, config, prices);
  } else {
    result = simulateFundingArb(ds, config, prices);
  }
  const warnings = result.warnings || (result.warnings = []);
  if (config.strategy === 'dual_ma' || config.strategy === 'bollinger') {
    if (prices.n < 2 && !warnings.includes('insufficient_data')) {
      warnings.push('insufficient_data');
    }
    const splitOutcome = buildSplit(
      result.equity || [],
      result.trades || [],
      result.timeframe || dataset.timeframe || '1h',
      config.initial_capital,
      config.params.split_ratio,
    );
    result.extras = { ...(result.extras || {}), split: splitOutcome.split };
    if (splitOutcome.warning && !warnings.includes(splitOutcome.warning)) {
      warnings.push(splitOutcome.warning);
    }
  } else {
    result.extras = { ...(result.extras || {}), split: null };
    if (prices.n < 2 && !warnings.includes('insufficient_data')) {
      warnings.push('insufficient_data');
    }
  }
  return result;
}

export default simulate;
