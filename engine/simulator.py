"""Pure, I/O-free backtesting simulator implementing Docs/CONTRACT.md §3-§7.

All strategy signals are computed from closes up to and including bar ``t``,
and every generated order is filled at bar ``t+1`` open.  This module never
touches the filesystem or network.
"""

from __future__ import annotations

import bisect
import math
from typing import Any

TIMEFRAME_HOURS: dict[str, float] = {
    "15m": 0.25,
    "1h": 1.0,
    "4h": 4.0,
    "1d": 24.0,
}

STRATEGIES: tuple[str, ...] = ("dca", "dual_ma", "bollinger", "funding_arb")

DEFAULT_TOP_LEVEL: dict[str, float] = {
    "initial_capital": 10000.0,
    "fee_bps": 10.0,
    "slippage_bps": 5.0,
}

TOP_LEVEL_LIMITS: dict[str, tuple[float, float]] = {
    "initial_capital": (100.0, 1_000_000_000.0),
    "fee_bps": (0.0, 100.0),
    "slippage_bps": (0.0, 100.0),
}

DEFAULT_PARAMS: dict[str, dict[str, Any]] = {
    "dca": {
        "interval_bars": 24,
        "amount_per_buy": 100.0,
    },
    "dual_ma": {
        "fast": 20,
        "slow": 50,
        "cooldown_bars": 0,
        "split_ratio": 0.0,
    },
    "bollinger": {
        "window": 20,
        "std_mult": 2.0,
        "stop_loss_pct": 5.0,
        "split_ratio": 0.0,
    },
    "funding_arb": {
        "perp_leverage": 2.0,
        "funding_shift": 0.0,
        "exit_at_end": True,
    },
}

# Parameter definitions: (kind, min, max).  Kinds are "int", "float", "bool".
PARAM_RANGES: dict[str, dict[str, tuple[str, float, float]]] = {
    "dca": {
        "interval_bars": ("int", 1, 500),
        "amount_per_buy": ("float", 1.0, 1_000_000.0),
    },
    "dual_ma": {
        "fast": ("int", 2, 200),
        "slow": ("int", 3, 400),
        "cooldown_bars": ("int", 0, 100),
        "split_ratio": ("float", 0.0, 0.9),
    },
    "bollinger": {
        "window": ("int", 5, 200),
        "std_mult": ("float", 0.5, 4.0),
        "stop_loss_pct": ("float", 0.0, 50.0),
        "split_ratio": ("float", 0.0, 0.9),
    },
    "funding_arb": {
        "perp_leverage": ("float", 1.0, 20.0),
        "funding_shift": ("float", -0.005, 0.005),
        "exit_at_end": ("bool", 0, 0),
    },
}


class ValidationError(ValueError):
    """Raised when a simulation request or strategy parameter is invalid."""


# ---------------------------------------------------------------------------
# Indicator helpers (exposed for reuse and parity testing)
# ---------------------------------------------------------------------------


def sma(values: list[float], window: int) -> list[float | None]:
    """Rolling arithmetic mean; ``None`` while the window is not filled."""
    out: list[float | None] = []
    running = 0.0
    for i, value in enumerate(values):
        running += float(value)
        if i >= window:
            running -= float(values[i - window])
        if i >= window - 1:
            out.append(running / window)
        else:
            out.append(None)
    return out


def pop_std(values: list[float], window: int) -> list[float | None]:
    """Rolling population standard deviation (ddof=0) per contract §4."""
    out: list[float | None] = []
    for i in range(len(values)):
        if i < window - 1:
            out.append(None)
            continue
        chunk = [float(v) for v in values[i - window + 1 : i + 1]]
        mean = sum(chunk) / window
        mean_sq = sum(v * v for v in chunk) / window
        variance = max(0.0, mean_sq - mean * mean)
        out.append(math.sqrt(variance))
    return out


def bollinger_bands(
    values: list[float], window: int, std_mult: float
) -> tuple[list[float | None], list[float | None], list[float | None]]:
    """Return ``(mid, upper, lower)`` rolling Bollinger bands."""
    mid = sma(values, window)
    sd = pop_std(values, window)
    upper: list[float | None] = []
    lower: list[float | None] = []
    for m, s in zip(mid, sd):
        if m is None or s is None:
            upper.append(None)
            lower.append(None)
        else:
            upper.append(m + std_mult * s)
            lower.append(m - std_mult * s)
    return mid, upper, lower


# ---------------------------------------------------------------------------
# Request validation
# ---------------------------------------------------------------------------


def _is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _validate_float(name: str, value: Any, lo: float, hi: float) -> float:
    if not _is_number(value):
        raise ValidationError(f"parameter '{name}' must be a finite number")
    number = float(value)
    if number < lo or number > hi:
        raise ValidationError(
            f"parameter '{name}' must be between {lo:g} and {hi:g} (got {number:g})"
        )
    return number


def _validate_int(name: str, value: Any, lo: int, hi: int) -> int:
    if isinstance(value, bool):
        raise ValidationError(f"parameter '{name}' must be an integer")
    if isinstance(value, int):
        number = value
    elif isinstance(value, float) and math.isfinite(value) and value.is_integer():
        number = int(value)
    else:
        raise ValidationError(f"parameter '{name}' must be an integer")
    if number < lo or number > hi:
        raise ValidationError(
            f"parameter '{name}' must be between {lo} and {hi} (got {number})"
        )
    return number


def _resolve_params(strategy: str, raw_params: Any) -> dict[str, Any]:
    if raw_params is None:
        raw_params = {}
    if not isinstance(raw_params, dict):
        raise ValidationError("params must be an object")

    resolved: dict[str, Any] = {}
    for key, (kind, lo, hi) in PARAM_RANGES[strategy].items():
        value = raw_params.get(key, DEFAULT_PARAMS[strategy][key])
        if kind == "int":
            resolved[key] = _validate_int(key, value, int(lo), int(hi))
        elif kind == "float":
            resolved[key] = _validate_float(key, value, float(lo), float(hi))
        else:
            if not isinstance(value, bool):
                raise ValidationError(f"parameter '{key}' must be a boolean")
            resolved[key] = value

    if strategy == "dual_ma" and resolved["fast"] >= resolved["slow"]:
        raise ValidationError("dual_ma requires fast < slow")

    return resolved


def _resolve_request(
    request: Any,
) -> tuple[str, float, float, float, dict[str, Any]]:
    if not isinstance(request, dict):
        raise ValidationError("request must be an object")

    strategy = request.get("strategy")
    if not isinstance(strategy, str) or strategy not in STRATEGIES:
        raise ValidationError(
            "unknown strategy: expected one of " + ", ".join(STRATEGIES)
        )

    top: dict[str, float] = {}
    for key, (lo, hi) in TOP_LEVEL_LIMITS.items():
        value = request.get(key, DEFAULT_TOP_LEVEL[key])
        if value is None:
            value = DEFAULT_TOP_LEVEL[key]
        top[key] = _validate_float(key, value, lo, hi)

    params = _resolve_params(strategy, request.get("params"))
    return (
        strategy,
        top["initial_capital"],
        top["fee_bps"],
        top["slippage_bps"],
        params,
    )


# ---------------------------------------------------------------------------
# Shared sim helpers
# ---------------------------------------------------------------------------


def _num(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if math.isfinite(number) else default


def _resolve_basis(dataset: dict[str, Any], bars: list[list[Any]]) -> list[float]:
    """Map ``[[t, bps], ...]`` onto bar indices; missing entries are 0."""
    n = len(bars)
    basis = [0.0] * n
    raw = dataset.get("basis_bps")
    if not isinstance(raw, list):
        return basis
    mapping: dict[Any, float] = {}
    for item in raw:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            bps = _num(item[1], 0.0)
            mapping[item[0]] = bps
    for i, bar in enumerate(bars):
        t = bar[0]
        if t in mapping:
            basis[i] = mapping[t]
        else:
            # Tolerate int/float timestamp equality differences.
            try:
                basis[i] = mapping.get(int(t), 0.0)
            except (TypeError, ValueError):
                basis[i] = 0.0
    return basis


def _drawdown_series(equity: list[float], initial: float) -> tuple[list[float], float]:
    peak = initial
    dd_values: list[float] = []
    max_dd = 0.0
    for eq in equity:
        if eq > peak:
            peak = eq
        if peak > 0:
            dd = (eq / peak - 1.0) * 100.0
            loss = (peak - eq) / peak * 100.0
        else:
            dd = 0.0
            loss = 0.0
        dd_values.append(dd)
        if loss > max_dd:
            max_dd = loss
    return dd_values, max_dd


def _compute_metrics(
    equity: list[float],
    bars: list[list[Any]],
    timeframe: str,
    initial_capital: float,
    fills: list[dict[str, Any]],
    trades: list[dict[str, Any]],
) -> dict[str, float | int]:
    n = len(equity)
    final_equity = equity[-1] if n else initial_capital
    total_return_pct = (final_equity / initial_capital - 1.0) * 100.0

    if n >= 2:
        years = (float(bars[-1][0]) - float(bars[0][0])) / (
            365.25 * 86400.0 * 1000.0
        )
    else:
        years = 0.0
    if years <= 0:
        cagr_pct = 0.0
    elif final_equity <= 0:
        cagr_pct = -100.0
    else:
        ratio = final_equity / initial_capital
        if ratio <= 0:
            cagr_pct = -100.0
        else:
            try:
                cagr_pct = (math.exp(math.log(ratio) / years) - 1.0) * 100.0
            except (OverflowError, ValueError):
                cagr_pct = -100.0 if ratio < 1 else 0.0

    dd_values, max_drawdown_pct = _drawdown_series(equity, initial_capital)

    # Sharpe: per-bar simple returns, sample std (ddof=1).
    sharpe = 0.0
    if n >= 3:
        returns: list[float] = []
        for i in range(1, n):
            prev = equity[i - 1]
            if prev == 0:
                returns.append(0.0)
            else:
                returns.append(equity[i] / prev - 1.0)
        count = len(returns)
        if count >= 2:
            mean = sum(returns) / count
            variance = sum((r - mean) ** 2 for r in returns) / (count - 1)
            if variance > 0 and math.isfinite(variance):
                std = math.sqrt(variance)
                if std > 0:
                    bars_per_year = 365.25 * 24.0 / TIMEFRAME_HOURS[timeframe]
                    sharpe = mean / std * math.sqrt(bars_per_year)

    net_pnls = [_num(t.get("net_pnl"), 0.0) for t in trades]
    wins = [p for p in net_pnls if p > 0]
    losses = [p for p in net_pnls if p < 0]
    win_rate_pct = (len(wins) / len(trades) * 100.0) if trades else 0.0

    if not trades:
        profit_factor = 0.0
    elif losses:
        profit_factor = sum(wins) / abs(sum(losses))
    elif wins:
        profit_factor = 99.9
    else:
        profit_factor = 0.0

    total_fees = sum(_num(fill.get("fee"), 0.0) for fill in fills)
    fee_drag_pct = total_fees / initial_capital * 100.0
    turnover_ratio = (
        sum(abs(_num(fill.get("notional"), 0.0)) for fill in fills)
        / initial_capital
    )

    return {
        "total_return_pct": total_return_pct,
        "cagr_pct": cagr_pct,
        "max_drawdown_pct": max_drawdown_pct,
        "sharpe": sharpe,
        "win_rate_pct": win_rate_pct,
        "profit_factor": profit_factor,
        "total_fees": total_fees,
        "fee_drag_pct": fee_drag_pct,
        "turnover_ratio": turnover_ratio,
        "num_trades": len(trades),
        "final_equity": final_equity,
    }


def _close_trade_record(
    *,
    entry_idx: int,
    entry_t: Any,
    entry_price: float,
    qty: float,
    entry_fee: float,
    exit_idx: int,
    exit_t: Any,
    exit_price: float,
    exit_fee: float,
    exit_fee_charged: bool,
    is_open: bool,
) -> dict[str, Any]:
    gross_pnl = qty * (exit_price - entry_price)
    fees = entry_fee + (exit_fee if exit_fee_charged else 0.0)
    net_pnl = gross_pnl - fees
    base = qty * entry_price
    return_pct = (net_pnl / base * 100.0) if base > 0 else 0.0
    return {
        "entry_t": entry_t,
        "exit_t": exit_t,
        "entry_price": entry_price,
        "exit_price": exit_price,
        "qty": qty,
        "gross_pnl": gross_pnl,
        "fees": fees,
        "net_pnl": net_pnl,
        "return_pct": return_pct,
        "bars_held": max(0, exit_idx - entry_idx),
        "side": "long",
        "open": is_open,
    }


# ---------------------------------------------------------------------------
# Strategy 4.1: DCA
# ---------------------------------------------------------------------------


def _simulate_dca(
    bars: list[list[Any]],
    initial_capital: float,
    fee_rate: float,
    slip: float,
    params: dict[str, Any],
) -> tuple[list[float], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    interval_bars = int(params["interval_bars"])
    amount_per_buy = float(params["amount_per_buy"])
    n = len(bars)
    times = [bar[0] for bar in bars]
    opens = [_num(bar[1]) for bar in bars]
    closes = [_num(bar[4]) for bar in bars]

    equity = [initial_capital] * n
    cash = initial_capital
    qty_total = 0.0
    fills: list[dict[str, Any]] = []
    lots: list[dict[str, Any]] = []
    total_invested = 0.0
    pending_spend: float | None = None

    for i in range(n):
        if i > 0 and pending_spend is not None:
            spend = pending_spend
            pending_spend = None
            fill = opens[i] * (1.0 + slip)
            if fill > 0 and spend > 0:
                qty = spend / (fill * (1.0 + fee_rate))
                fee = qty * fill * fee_rate
                cash -= spend
                if abs(cash) < 1e-12:
                    cash = 0.0
                qty_total += qty
                total_invested += spend
                fills.append(
                    {
                        "t": times[i],
                        "side": "buy",
                        "price": fill,
                        "qty": qty,
                        "notional": qty * fill,
                        "fee": fee,
                        "cash_after": cash,
                        "position_after": qty_total,
                    }
                )
                lots.append(
                    {
                        "entry_idx": i,
                        "entry_t": times[i],
                        "entry_price": fill,
                        "qty": qty,
                        "fees": fee,
                        "spend": spend,
                    }
                )

        if i == 0:
            equity[i] = initial_capital
        else:
            equity[i] = cash + qty_total * closes[i]

        if i + 1 < n and i % interval_bars == 0:
            spend = min(amount_per_buy, cash)
            if spend >= 1.0:
                pending_spend = spend

    trades: list[dict[str, Any]] = []
    if n > 0:
        last_idx = n - 1
        last_t = times[last_idx]
        last_close = closes[last_idx]
        for lot in lots:
            qty = lot["qty"]
            entry_price = lot["entry_price"]
            exit_price = last_close
            gross_pnl = qty * (exit_price - entry_price)
            fees = lot["fees"]
            # Contract §4.1: open DCA lot marked at final close, no exit fee.
            net_pnl = qty * last_close - lot["spend"]
            base = qty * entry_price
            trades.append(
                {
                    "entry_t": lot["entry_t"],
                    "exit_t": last_t,
                    "entry_price": entry_price,
                    "exit_price": exit_price,
                    "qty": qty,
                    "gross_pnl": gross_pnl,
                    "fees": fees,
                    "net_pnl": net_pnl,
                    "return_pct": (net_pnl / base * 100.0) if base > 0 else 0.0,
                    "bars_held": max(0, last_idx - lot["entry_idx"]),
                    "side": "long",
                    "open": True,
                }
            )

    # Benchmark 1: buy & hold all capital at bar 1 open.
    buy_hold: list[list[Any]] = []
    if n > 0:
        qty_bh = 0.0
        if n > 1 and opens[1] > 0:
            fill1 = opens[1] * (1.0 + slip)
            if fill1 > 0:
                qty_bh = initial_capital / (fill1 * (1.0 + fee_rate))
        for i in range(n):
            if i == 0:
                buy_hold.append([times[i], initial_capital])
            else:
                buy_hold.append([times[i], qty_bh * closes[i]])

    # Benchmark 2: identical DCA schedule with zero fees and zero slippage.
    eq_frictionless = [initial_capital] * n
    if n > 0:
        cash_f = initial_capital
        qty_f = 0.0
        pending_f: float | None = None
        for i in range(n):
            if i > 0 and pending_f is not None:
                spend = pending_f
                pending_f = None
                fill = opens[i]
                if fill > 0 and spend > 0:
                    qty = spend / fill
                    cash_f -= spend
                    if abs(cash_f) < 1e-12:
                        cash_f = 0.0
                    qty_f += qty
            if i == 0:
                eq_frictionless[i] = initial_capital
            else:
                eq_frictionless[i] = cash_f + qty_f * closes[i]
            if i + 1 < n and i % interval_bars == 0:
                spend = min(amount_per_buy, cash_f)
                if spend >= 1.0:
                    pending_f = spend

    frictionless = [[times[i], eq_frictionless[i]] for i in range(n)]
    extras = {
        "benchmarks": {
            "buy_hold": buy_hold,
            "frictionless": frictionless,
            "total_invested": total_invested,
        }
    }
    return equity, fills, trades, extras


# ---------------------------------------------------------------------------
# Strategy 4.2: Dual moving average
# ---------------------------------------------------------------------------


def _simulate_dual_ma(
    bars: list[list[Any]],
    initial_capital: float,
    fee_rate: float,
    slip: float,
    params: dict[str, Any],
) -> tuple[list[float], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    fast = int(params["fast"])
    slow = int(params["slow"])
    cooldown_bars = int(params["cooldown_bars"])
    n = len(bars)
    times = [bar[0] for bar in bars]
    opens = [_num(bar[1]) for bar in bars]
    closes = [_num(bar[4]) for bar in bars]
    ma_fast = sma(closes, fast)
    ma_slow = sma(closes, slow)

    equity = [initial_capital] * n
    cash = initial_capital
    qty = 0.0
    position = False
    entry_state: dict[str, Any] | None = None
    last_exit_bar: int | None = None
    pending: str | None = None
    fills: list[dict[str, Any]] = []
    trades: list[dict[str, Any]] = []

    for i in range(n):
        if i > 0 and pending is not None:
            order = pending
            pending = None
            if order == "buy" and not position:
                fill = opens[i] * (1.0 + slip)
                if fill > 0 and cash > 0:
                    buy_qty = cash / (fill * (1.0 + fee_rate))
                    fee = buy_qty * fill * fee_rate
                    cash = 0.0
                    qty = buy_qty
                    position = True
                    fills.append(
                        {
                            "t": times[i],
                            "side": "buy",
                            "price": fill,
                            "qty": buy_qty,
                            "notional": buy_qty * fill,
                            "fee": fee,
                            "cash_after": 0.0,
                            "position_after": buy_qty,
                        }
                    )
                    entry_state = {
                        "entry_idx": i,
                        "entry_t": times[i],
                        "entry_price": fill,
                        "qty": buy_qty,
                        "entry_fee": fee,
                    }
            elif order == "sell" and position:
                fill = opens[i] * (1.0 - slip)
                if fill > 0:
                    sell_qty = qty
                    fee = sell_qty * fill * fee_rate
                    cash = sell_qty * fill * (1.0 - fee_rate)
                    if abs(cash) < 1e-12:
                        cash = 0.0
                    qty = 0.0
                    position = False
                    fills.append(
                        {
                            "t": times[i],
                            "side": "sell",
                            "price": fill,
                            "qty": sell_qty,
                            "notional": sell_qty * fill,
                            "fee": fee,
                            "cash_after": cash,
                            "position_after": 0.0,
                        }
                    )
                    if entry_state is not None:
                        trades.append(
                            _close_trade_record(
                                entry_idx=entry_state["entry_idx"],
                                entry_t=entry_state["entry_t"],
                                entry_price=entry_state["entry_price"],
                                qty=sell_qty,
                                entry_fee=entry_state["entry_fee"],
                                exit_idx=i,
                                exit_t=times[i],
                                exit_price=fill,
                                exit_fee=fee,
                                exit_fee_charged=True,
                                is_open=False,
                            )
                        )
                        entry_state = None
                    last_exit_bar = i

        if i == 0:
            equity[i] = initial_capital
        else:
            equity[i] = cash + qty * closes[i]

        if i + 1 < n and i >= slow - 1:
            target_long = bool(ma_fast[i] > ma_slow[i])  # type: ignore[operator]
            if not position and target_long:
                if last_exit_bar is None or i >= last_exit_bar + cooldown_bars:
                    pending = "buy"
            elif position and not target_long:
                pending = "sell"

    if position and entry_state is not None and n > 0:
        last_idx = n - 1
        trades.append(
            _close_trade_record(
                entry_idx=entry_state["entry_idx"],
                entry_t=entry_state["entry_t"],
                entry_price=entry_state["entry_price"],
                qty=entry_state["qty"],
                entry_fee=entry_state["entry_fee"],
                exit_idx=last_idx,
                exit_t=times[last_idx],
                exit_price=closes[last_idx],
                exit_fee=0.0,
                exit_fee_charged=False,
                is_open=True,
            )
        )

    extras = {
        "indicators": {
            "ma_fast": [[times[i], ma_fast[i]] for i in range(n)],
            "ma_slow": [[times[i], ma_slow[i]] for i in range(n)],
        }
    }
    return equity, fills, trades, extras


# ---------------------------------------------------------------------------
# Strategy 4.3: Bollinger mean reversion
# ---------------------------------------------------------------------------


def _simulate_bollinger(
    bars: list[list[Any]],
    initial_capital: float,
    fee_rate: float,
    slip: float,
    params: dict[str, Any],
) -> tuple[list[float], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    window = int(params["window"])
    std_mult = float(params["std_mult"])
    stop_loss_pct = float(params["stop_loss_pct"])
    n = len(bars)
    times = [bar[0] for bar in bars]
    opens = [_num(bar[1]) for bar in bars]
    closes = [_num(bar[4]) for bar in bars]
    mid, upper, lower = bollinger_bands(closes, window, std_mult)

    equity = [initial_capital] * n
    cash = initial_capital
    qty = 0.0
    position = False
    entry_state: dict[str, Any] | None = None
    pending: str | None = None
    fills: list[dict[str, Any]] = []
    trades: list[dict[str, Any]] = []

    for i in range(n):
        if i > 0 and pending is not None:
            order = pending
            pending = None
            if order == "buy" and not position:
                fill = opens[i] * (1.0 + slip)
                if fill > 0 and cash > 0:
                    buy_qty = cash / (fill * (1.0 + fee_rate))
                    fee = buy_qty * fill * fee_rate
                    cash = 0.0
                    qty = buy_qty
                    position = True
                    fills.append(
                        {
                            "t": times[i],
                            "side": "buy",
                            "price": fill,
                            "qty": buy_qty,
                            "notional": buy_qty * fill,
                            "fee": fee,
                            "cash_after": 0.0,
                            "position_after": buy_qty,
                        }
                    )
                    entry_state = {
                        "entry_idx": i,
                        "entry_t": times[i],
                        "entry_price": fill,
                        "qty": buy_qty,
                        "entry_fee": fee,
                    }
            elif order == "sell" and position:
                fill = opens[i] * (1.0 - slip)
                if fill > 0:
                    sell_qty = qty
                    fee = sell_qty * fill * fee_rate
                    cash = sell_qty * fill * (1.0 - fee_rate)
                    if abs(cash) < 1e-12:
                        cash = 0.0
                    qty = 0.0
                    position = False
                    fills.append(
                        {
                            "t": times[i],
                            "side": "sell",
                            "price": fill,
                            "qty": sell_qty,
                            "notional": sell_qty * fill,
                            "fee": fee,
                            "cash_after": cash,
                            "position_after": 0.0,
                        }
                    )
                    if entry_state is not None:
                        trades.append(
                            _close_trade_record(
                                entry_idx=entry_state["entry_idx"],
                                entry_t=entry_state["entry_t"],
                                entry_price=entry_state["entry_price"],
                                qty=sell_qty,
                                entry_fee=entry_state["entry_fee"],
                                exit_idx=i,
                                exit_t=times[i],
                                exit_price=fill,
                                exit_fee=fee,
                                exit_fee_charged=True,
                                is_open=False,
                            )
                        )
                        entry_state = None

        if i == 0:
            equity[i] = initial_capital
        else:
            equity[i] = cash + qty * closes[i]

        if i + 1 < n and i >= window - 1:
            if not position:
                low = lower[i]
                if low is not None and closes[i] < low:
                    pending = "buy"
            elif entry_state is not None:
                exit_signal = False
                m = mid[i]
                if m is not None and closes[i] > m:
                    exit_signal = True
                if stop_loss_pct > 0:
                    stop_price = entry_state["entry_price"] * (
                        1.0 - stop_loss_pct / 100.0
                    )
                    if closes[i] <= stop_price:
                        exit_signal = True
                if exit_signal:
                    pending = "sell"

    if position and entry_state is not None and n > 0:
        last_idx = n - 1
        trades.append(
            _close_trade_record(
                entry_idx=entry_state["entry_idx"],
                entry_t=entry_state["entry_t"],
                entry_price=entry_state["entry_price"],
                qty=entry_state["qty"],
                entry_fee=entry_state["entry_fee"],
                exit_idx=last_idx,
                exit_t=times[last_idx],
                exit_price=closes[last_idx],
                exit_fee=0.0,
                exit_fee_charged=False,
                is_open=True,
            )
        )

    extras = {
        "indicators": {
            "mid": [[times[i], mid[i]] for i in range(n)],
            "upper": [[times[i], upper[i]] for i in range(n)],
            "lower": [[times[i], lower[i]] for i in range(n)],
        }
    }
    return equity, fills, trades, extras


# ---------------------------------------------------------------------------
# Strategy 4.4: Funding arbitrage (spot long + perp short)
# ---------------------------------------------------------------------------


def _empty_funding_extras(
    times: list[Any],
    basis: list[float],
    leverage: float,
    n: int,
    equity_value: float,
) -> dict[str, Any]:
    ledger = []
    for i in range(1, n):
        ledger.append(
            {
                "t": times[i],
                "spot_value": 0.0,
                "spot_pnl": 0.0,
                "perp_pnl": 0.0,
                "funding_cum": 0.0,
                "basis_bps": basis[i],
                "equity": equity_value,
                "margin_ratio_pct": None,
            }
        )
    return {
        "ledger": ledger,
        "funding_series": [],
        "basis_curve": [[times[i], basis[i]] for i in range(1, n)],
        "margin_safety": {
            "min_margin_ratio_pct": None,
            "liquidated": False,
            "maintenance_pct": 0.5,
        },
        "total_funding": 0.0,
        "notional": 0.0,
        "spot_qty": 0.0,
        "perp_qty": 0.0,
        "perp_leverage": leverage,
    }


def _simulate_funding_arb(
    dataset: dict[str, Any],
    bars: list[list[Any]],
    initial_capital: float,
    fee_rate: float,
    slip: float,
    params: dict[str, Any],
    warnings: list[str],
) -> tuple[list[float], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    leverage = float(params["perp_leverage"])
    funding_shift = float(params["funding_shift"])
    exit_at_end = bool(params["exit_at_end"])
    if leverage > 5.0 and "high_leverage" not in warnings:
        warnings.append("high_leverage")

    n = len(bars)
    times = [bar[0] for bar in bars]
    opens = [_num(bar[1]) for bar in bars]
    closes = [_num(bar[4]) for bar in bars]
    basis = _resolve_basis(dataset, bars)
    perp_prices = [
        closes[i] * (1.0 + basis[i] / 10000.0) for i in range(n)
    ]
    equity = [initial_capital] * n

    if n < 2:
        return (
            equity,
            [],
            [],
            _empty_funding_extras(times, basis, leverage, n, initial_capital),
        )

    open1 = opens[1]
    basis1 = basis[1]
    spot_fill = open1 * (1.0 + slip)
    perp_open = open1 * (1.0 + basis1 / 10000.0)
    perp_fill = perp_open * (1.0 - slip)

    if open1 <= 0 or spot_fill <= 0 or perp_fill <= 0:
        if "invalid_entry_price" not in warnings:
            warnings.append("invalid_entry_price")
        return (
            equity,
            [],
            [],
            _empty_funding_extras(times, basis, leverage, n, initial_capital),
        )

    notional = initial_capital / (1.0 + 1.0 / leverage)
    spot_fee = notional * fee_rate
    spot_qty = (notional - spot_fee) / spot_fill
    # Exact base-asset delta neutrality: the perp short matches the spot quantity
    # (contract §4.4); the perp fee is charged on its own filled notional.
    perp_qty = spot_qty
    perp_fee = perp_qty * perp_fill * fee_rate
    margin_bucket = notional / leverage - perp_fee
    cash = initial_capital - notional - notional / leverage
    if abs(cash) < 1e-12:
        cash = 0.0

    fills: list[dict[str, Any]] = [
        {
            "t": times[1],
            "leg": "spot",
            "side": "buy",
            "price": spot_fill,
            "qty": spot_qty,
            "notional": spot_qty * spot_fill,
            "fee": spot_fee,
        },
        {
            "t": times[1],
            "leg": "perp",
            "side": "short",
            "price": perp_fill,
            "qty": perp_qty,
            "notional": perp_qty * perp_fill,
            "fee": perp_fee,
        },
    ]

    # Funding settlements mapped onto bars.
    funding_by_bar = [0.0] * n
    funding_series: list[dict[str, Any]] = []
    raw_funding = dataset.get("funding")
    if isinstance(raw_funding, list):
        events: list[tuple[Any, float]] = []
        for item in raw_funding:
            if isinstance(item, (list, tuple)) and len(item) >= 2:
                try:
                    events.append((item[0], _num(item[1])))
                except (TypeError, ValueError):
                    continue
        events.sort(key=lambda ev: ev[0])
        for t_f, rate in events:
            try:
                i = bisect.bisect_right(times, t_f) - 1
            except TypeError:
                continue
            if i < 1 or i > n - 1:
                continue
            effective_rate = rate + funding_shift
            cashflow = perp_qty * perp_prices[i] * effective_rate
            funding_by_bar[i] += cashflow
            funding_series.append(
                {
                    "t": t_f,
                    "rate": float(rate),
                    "effective_rate": float(effective_rate),
                    "cashflow": float(cashflow),
                }
            )

    funding_cum = [0.0] * n
    running = 0.0
    for i in range(n):
        running += funding_by_bar[i]
        funding_cum[i] = running
    total_funding = running

    ledger: list[dict[str, Any]] = []
    margin_ratios: list[float] = []
    for i in range(1, n):
        spot_value = spot_qty * closes[i]
        spot_pnl = spot_value - (notional - spot_fee)
        perp_unreal = perp_qty * (perp_fill - perp_prices[i])
        perp_pnl = perp_unreal - perp_fee
        eq = margin_bucket + funding_cum[i] + spot_value + perp_unreal
        equity[i] = eq
        margin_ratio_pct = (
            (margin_bucket + funding_cum[i] + perp_unreal) / notional * 100.0
            if notional > 0
            else 0.0
        )
        margin_ratios.append(margin_ratio_pct)
        ledger.append(
            {
                "t": times[i],
                "spot_value": spot_value,
                "spot_pnl": spot_pnl,
                "perp_pnl": perp_pnl,
                "funding_cum": funding_cum[i],
                "basis_bps": basis[i],
                "equity": eq,
                "margin_ratio_pct": margin_ratio_pct,
            }
        )

    last_idx = n - 1
    if exit_at_end:
        spot_exit_fill = closes[last_idx] * (1.0 - slip)
        spot_exit_fee = spot_qty * spot_exit_fill * fee_rate
        spot_proceeds = spot_qty * spot_exit_fill - spot_exit_fee
        perp_exit_fill = perp_prices[last_idx] * (1.0 + slip)
        perp_exit_fee = perp_qty * perp_exit_fill * fee_rate
        perp_exit_pnl = (
            perp_qty * (perp_fill - perp_exit_fill) - perp_exit_fee
        )
        final_equity = (
            margin_bucket
            + funding_cum[last_idx]
            + spot_proceeds
            + perp_exit_pnl
        )
        equity[last_idx] = final_equity
        if ledger:
            ledger[-1]["equity"] = final_equity
        fills.append(
            {
                "t": times[last_idx],
                "leg": "spot",
                "side": "sell",
                "price": spot_exit_fill,
                "qty": spot_qty,
                "notional": spot_qty * spot_exit_fill,
                "fee": spot_exit_fee,
            }
        )
        fills.append(
            {
                "t": times[last_idx],
                "leg": "perp",
                "side": "cover",
                "price": perp_exit_fill,
                "qty": perp_qty,
                "notional": perp_qty * perp_exit_fill,
                "fee": perp_exit_fee,
            }
        )

    total_fees = sum(fill["fee"] for fill in fills)
    net_pnl = equity[-1] - initial_capital
    trades: list[dict[str, Any]] = [
        {
            "side": "delta-neutral",
            "net_pnl": net_pnl,
            "fees": total_fees,
            "return_pct": (net_pnl / initial_capital * 100.0),
            "open": not exit_at_end,
        }
    ]

    min_margin_ratio = min(margin_ratios) if margin_ratios else 0.0
    liquidated = bool(margin_ratios and min_margin_ratio <= 0.5)
    if liquidated and "margin_call" not in warnings:
        warnings.append("margin_call")

    extras = {
        "ledger": ledger,
        "funding_series": funding_series,
        "basis_curve": [[times[i], basis[i]] for i in range(1, n)],
        "margin_safety": {
            "min_margin_ratio_pct": min_margin_ratio,
            "liquidated": liquidated,
            "maintenance_pct": 0.5,
        },
        "total_funding": total_funding,
        "notional": notional,
        "spot_qty": spot_qty,
        "perp_qty": perp_qty,
        "perp_leverage": leverage,
    }
    return equity, fills, trades, extras


# ---------------------------------------------------------------------------
# In-sample / out-of-sample split reporting (§4.5)
# ---------------------------------------------------------------------------


def _window_total_return_pct(
    final_equity: float, start_equity: float
) -> float:
    if start_equity <= 0:
        return 0.0
    return (final_equity / start_equity - 1.0) * 100.0


def _window_cagr_pct(
    final_equity: float,
    start_equity: float,
    t_start: Any,
    t_end: Any,
) -> float:
    years = (float(t_end) - float(t_start)) / (365.25 * 86400.0 * 1000.0)
    if years <= 0:
        return 0.0
    if final_equity <= 0:
        return -100.0
    if start_equity <= 0:
        return 0.0
    ratio = final_equity / start_equity
    if ratio <= 0:
        return -100.0
    try:
        return (math.exp(math.log(ratio) / years) - 1.0) * 100.0
    except (OverflowError, ValueError):
        return -100.0 if ratio < 1 else 0.0


def _window_max_drawdown_pct(
    window_equity: list[float], start_equity: float
) -> float:
    """Max drawdown within a window, peak seeded with window start equity."""
    if start_equity <= 0:
        return 0.0
    peak = start_equity
    max_dd = 0.0
    for eq in window_equity:
        if eq > peak:
            peak = eq
        if peak > 0:
            loss = (peak - eq) / peak * 100.0
            if loss > max_dd:
                max_dd = loss
    return max_dd


def _window_sharpe(
    returns: list[float], timeframe: str, start_equity: float
) -> float:
    """Mean / sample std (ddof=1) * sqrt(bars_per_year) for a window."""
    if start_equity <= 0:
        return 0.0
    count = len(returns)
    if count < 2:
        return 0.0
    mean = sum(returns) / count
    variance = sum((r - mean) ** 2 for r in returns) / (count - 1)
    if variance <= 0 or not math.isfinite(variance):
        return 0.0
    std = math.sqrt(variance)
    if std == 0:
        return 0.0
    bars_per_year = 365.25 * 24.0 / TIMEFRAME_HOURS[timeframe]
    return mean / std * math.sqrt(bars_per_year)


def _equity_returns(
    equity: list[float], start_index: int, end_index: int
) -> list[float]:
    """Per-bar simple returns for ``i`` in ``[start_index, end_index)``."""
    out: list[float] = []
    for i in range(start_index, end_index):
        prev = equity[i - 1]
        out.append(0.0 if prev == 0 else equity[i] / prev - 1.0)
    return out


def _build_split(
    bars: list[list[Any]],
    equity: list[float],
    trades: list[dict[str, Any]],
    timeframe: str,
    initial_capital: float,
    split_ratio: float,
    warnings: list[str],
) -> dict[str, Any] | None:
    """Build the §4.5 reporting partition, or ``None`` when disabled/degenerate."""
    if split_ratio == 0.0:
        return None
    n = len(bars)
    split_idx = math.floor(n * (1.0 - split_ratio))
    if split_idx < 2 or n - split_idx < 2:
        if "insufficient_split_data" not in warnings:
            warnings.append("insufficient_split_data")
        return None

    times = [bar[0] for bar in bars]
    in_sample_start_t = times[0]
    in_sample_end_t = times[split_idx - 1]
    out_of_sample_start_t = times[split_idx]
    out_of_sample_end_t = times[n - 1]

    in_start_equity = initial_capital
    in_final_equity = equity[split_idx - 1]
    in_total = _window_total_return_pct(in_final_equity, in_start_equity)
    in_cagr = _window_cagr_pct(
        in_final_equity, in_start_equity, in_sample_start_t, in_sample_end_t
    )
    in_dd = _window_max_drawdown_pct(
        equity[:split_idx], in_start_equity
    )
    in_returns = _equity_returns(equity, 1, split_idx)
    in_sharpe = _window_sharpe(in_returns, timeframe, in_start_equity)

    out_start_equity = equity[split_idx - 1]
    out_final_equity = equity[n - 1]
    out_total = _window_total_return_pct(out_final_equity, out_start_equity)
    out_cagr = _window_cagr_pct(
        out_final_equity,
        out_start_equity,
        out_of_sample_start_t,
        out_of_sample_end_t,
    )
    out_dd = _window_max_drawdown_pct(
        equity[split_idx:], out_start_equity
    )
    out_returns = _equity_returns(equity, split_idx, n)
    out_sharpe = _window_sharpe(out_returns, timeframe, out_start_equity)

    in_num_trades = 0
    out_num_trades = 0
    for trade in trades:
        entry_t = trade.get("entry_t")
        if entry_t is None:
            continue
        if entry_t <= in_sample_end_t:
            in_num_trades += 1
        if entry_t >= out_of_sample_start_t:
            out_num_trades += 1

    degradation_pct = in_total - out_total
    overfit_flag = bool(
        (in_total > 0.0 and out_total < 0.0) or degradation_pct >= 20.0
    )
    if overfit_flag and "overfit_suspected" not in warnings:
        warnings.append("overfit_suspected")

    return {
        "split_ratio": split_ratio,
        "split_index": split_idx,
        "in_sample_start_t": in_sample_start_t,
        "in_sample_end_t": in_sample_end_t,
        "out_of_sample_start_t": out_of_sample_start_t,
        "out_of_sample_end_t": out_of_sample_end_t,
        "degradation_pct": degradation_pct,
        "overfit_flag": overfit_flag,
        "in_sample": {
            "total_return_pct": in_total,
            "cagr_pct": in_cagr,
            "max_drawdown_pct": in_dd,
            "sharpe": in_sharpe,
            "num_trades": in_num_trades,
            "bar_count": split_idx,
        },
        "out_of_sample": {
            "total_return_pct": out_total,
            "cagr_pct": out_cagr,
            "max_drawdown_pct": out_dd,
            "sharpe": out_sharpe,
            "num_trades": out_num_trades,
            "bar_count": n - split_idx,
        },
    }


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


def simulate(dataset: dict[str, Any], request: dict[str, Any]) -> dict[str, Any]:
    """Run a deterministic backtest for one dataset and request.

    Raises:
        ValidationError: for unknown strategies, malformed requests, or
            out-of-range parameters.
    """
    if not isinstance(dataset, dict):
        raise ValidationError("dataset must be an object")
    bars = dataset.get("bars")
    if not isinstance(bars, list):
        raise ValidationError("dataset.bars must be a list")
    for bar in bars:
        if not isinstance(bar, (list, tuple)) or len(bar) < 6:
            raise ValidationError("each bar must be [t, open, high, low, close, volume]")
        if not _is_number(bar[0]) or not _is_number(bar[1]) or not _is_number(bar[4]):
            raise ValidationError("bar fields must be finite numbers")

    strategy, initial_capital, fee_bps, slippage_bps, params = _resolve_request(
        request
    )
    timeframe = str(dataset.get("timeframe", "1h"))
    if timeframe not in TIMEFRAME_HOURS:
        raise ValidationError(f"invalid dataset timeframe: {timeframe!r}")

    fee_rate = fee_bps / 10000.0
    slip = slippage_bps / 10000.0
    warnings: list[str] = []
    if len(bars) < 2:
        warnings.append("insufficient_data")

    if strategy == "dca":
        equity, fills, trades, extras = _simulate_dca(
            bars, initial_capital, fee_rate, slip, params
        )
    elif strategy == "dual_ma":
        equity, fills, trades, extras = _simulate_dual_ma(
            bars, initial_capital, fee_rate, slip, params
        )
    elif strategy == "bollinger":
        equity, fills, trades, extras = _simulate_bollinger(
            bars, initial_capital, fee_rate, slip, params
        )
    else:
        equity, fills, trades, extras = _simulate_funding_arb(
            dataset, bars, initial_capital, fee_rate, slip, params, warnings
        )

    dd_values, _ = _drawdown_series(equity, initial_capital)
    metrics = _compute_metrics(
        equity, bars, timeframe, initial_capital, fills, trades
    )
    if strategy in ("dual_ma", "bollinger"):
        extras["split"] = _build_split(
            bars,
            equity,
            trades,
            timeframe,
            initial_capital,
            float(params["split_ratio"]),
            warnings,
        )
    else:
        extras["split"] = None

    times = [bar[0] for bar in bars]
    equity_series = [[times[i], equity[i]] for i in range(len(bars))]
    drawdown_series = [[times[i], dd_values[i]] for i in range(len(bars))]

    symbol = dataset.get("symbol", "")
    timeframe_out = timeframe
    dataset_id = dataset.get("dataset_id") or request.get("dataset_id") or (
        f"{symbol}_{timeframe_out}"
    )

    return {
        "strategy": strategy,
        "dataset_id": dataset_id,
        "symbol": symbol,
        "timeframe": timeframe_out,
        "initial_capital": initial_capital,
        "fee_bps": fee_bps,
        "slippage_bps": slippage_bps,
        "params": params,
        "metrics": metrics,
        "equity": equity_series,
        "drawdown": drawdown_series,
        "fills": fills,
        "trades": trades,
        "extras": extras,
        "warnings": warnings,
    }
