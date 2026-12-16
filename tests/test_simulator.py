"""Contract tests for engine.simulator (Docs/CONTRACT.md §3-§7)."""

from __future__ import annotations

import json
import math

import pytest

from engine.simulator import (
    DEFAULT_PARAMS,
    ValidationError,
    bollinger_bands,
    pop_std,
    simulate,
    sma,
)

BASE_TS = 1_704_067_200_000
BAR_MS = 3_600_000


def make_bars(rows, start=BASE_TS, step_ms=BAR_MS):
    """Build bars from rows of (open, close) or (o,h,l,c[,v])."""
    bars = []
    for i, row in enumerate(rows):
        if len(row) == 2:
            o, c = row
            h = max(o, c) * 1.001
            low = min(o, c) * 0.999
            v = 1000.0
        elif len(row) == 4:
            o, h, low, c = row
            v = 1000.0
        else:
            o, h, low, c, v = row
        bars.append(
            [
                start + i * step_ms,
                float(o),
                float(h),
                float(low),
                float(c),
                float(v),
            ]
        )
    return bars


def make_dataset(
    bars,
    *,
    timeframe="1h",
    symbol="TESTUSDT",
    dataset_id=None,
    funding=None,
    basis_bps=None,
):
    return {
        "dataset_id": dataset_id or f"{symbol}_{timeframe}",
        "symbol": symbol,
        "timeframe": timeframe,
        "source": "test",
        "start": bars[0][0] if bars else 0,
        "end": bars[-1][0] if bars else 0,
        "bars": bars,
        "funding": funding,
        "basis_bps": basis_bps,
    }


def req(strategy, **overrides):
    payload = {
        "strategy": strategy,
        "dataset_id": "TESTUSDT_1h",
        "initial_capital": 10000,
        "fee_bps": 10,
        "slippage_bps": 5,
    }
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------------------
# (a) Zero look-ahead bias + next-bar-open execution
# ---------------------------------------------------------------------------


def test_zero_lookahead_dual_ma_future_mutation_does_not_change_past_fills():
    # fast=2, slow=3 => first possible signal at t=2, first fill at bar 3 open.
    rows = [
        (100, 100),
        (100, 101),
        (101, 102),
        (103, 103),
        (104, 104),
        (105, 103),
        (103, 102),
        (102, 101),
        (101, 100),
        (100, 99),
    ]
    bars = make_bars(rows)
    dataset = make_dataset(bars)
    request = req("dual_ma", params={"fast": 2, "slow": 3}, fee_bps=0, slippage_bps=10)
    base = simulate(dataset, request)

    first_fill = base["fills"][0]
    assert first_fill["side"] == "buy"
    assert first_fill["t"] == bars[3][0]  # signal at t=2 executed at t+1=3 open
    assert first_fill["price"] == pytest.approx(bars[3][1] * (1 + 0.001), abs=0.0)

    # Mutate everything after the fill bar (indices >= 4) drastically.
    mutated_bars = [list(bar) for bar in bars]
    for i in range(4, len(mutated_bars)):
        mutated_bars[i] = [
            mutated_bars[i][0],
            mutated_bars[i][1] * 9.0,
            mutated_bars[i][2] * 9.0,
            mutated_bars[i][3] * 9.0,
            mutated_bars[i][4] * 9.0,
            mutated_bars[i][5] * 3.0,
        ]
    mutated = simulate(make_dataset(mutated_bars), request)

    fills_before = [f for f in base["fills"] if f["t"] <= bars[3][0]]
    mutated_before = [f for f in mutated["fills"] if f["t"] <= bars[3][0]]
    assert fills_before == mutated_before
    assert base["equity"][:4] == mutated["equity"][:4]

    # Changing bar 3's close (but not its open) must not move the fill price.
    close_mutated = [list(bar) for bar in bars]
    close_mutated[3][4] *= 7.0
    result2 = simulate(make_dataset(close_mutated), request)
    assert result2["fills"][0]["t"] == first_fill["t"]
    assert result2["fills"][0]["price"] == pytest.approx(first_fill["price"], abs=0.0)


def test_signal_at_t_executes_at_next_bar_open_with_slippage():
    # DCA interval=1: signal at bar 0 close -> executes at bar 1 open.
    bars = make_bars(
        [
            (100, 101, 99, 100.5),
            (200, 205, 195, 201),
            (300, 305, 295, 302),
            (400, 405, 395, 401),
        ]
    )
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req("dca", params={"interval_bars": 1, "amount_per_buy": 500}, fee_bps=0, slippage_bps=10),
    )
    first = result["fills"][0]
    assert first["t"] == bars[1][0]
    assert first["price"] == pytest.approx(200 * 1.001, abs=1e-12)
    assert first["qty"] == pytest.approx(500 / (200 * 1.001), abs=1e-12)
    assert result["fills"][1]["t"] == bars[2][0]
    assert result["fills"][1]["price"] == pytest.approx(300 * 1.001, abs=1e-12)
    assert result["fills"][2]["t"] == bars[3][0]
    assert result["fills"][2]["price"] == pytest.approx(400 * 1.001, abs=1e-12)


def test_bollinger_entry_executes_next_open():
    rows = [(100, 100, 100, 100) for _ in range(6)]
    rows.append((70, 72, 69, 70))  # close below lower band at t=6 (window=6)
    rows.append((60, 65, 59, 62))  # execution bar open = 60
    rows.append((62, 63, 61, 62))
    bars = make_bars(rows)
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req(
            "bollinger",
            params={"window": 6, "std_mult": 2.0, "stop_loss_pct": 0},
            fee_bps=0,
            slippage_bps=5,
        ),
    )
    assert len(result["fills"]) >= 1
    entry = result["fills"][0]
    assert entry["side"] == "buy"
    assert entry["t"] == bars[7][0]
    assert entry["price"] == pytest.approx(bars[7][1] * (1 + 0.0005), abs=1e-12)


# ---------------------------------------------------------------------------
# (b) Exact fee / slippage accounting
# ---------------------------------------------------------------------------


def test_dual_ma_exact_fee_and_slippage_accounting():
    rows = [
        (99, 100),
        (100, 101),
        (100, 102),
        (100, 103),
        (106, 100),
        (110, 109),
    ]
    bars = make_bars(rows)
    dataset = make_dataset(bars)
    initial = 10000.0
    fee_bps = 10.0
    slippage_bps = 5.0
    fee_rate = fee_bps / 10000.0
    slip = slippage_bps / 10000.0
    result = simulate(
        dataset,
        req(
            "dual_ma",
            initial_capital=initial,
            fee_bps=fee_bps,
            slippage_bps=slippage_bps,
            params={"fast": 2, "slow": 3, "cooldown_bars": 0},
        ),
    )

    buy_fill = 100.0 * (1 + slip)
    qty = initial / (buy_fill * (1 + fee_rate))
    entry_fee = qty * buy_fill * fee_rate
    sell_fill = 110.0 * (1 - slip)
    exit_fee = qty * sell_fill * fee_rate
    final_cash = qty * sell_fill * (1 - fee_rate)

    assert len(result["fills"]) == 2
    buy, sell = result["fills"]
    assert buy["t"] == bars[3][0]
    assert buy["side"] == "buy"
    assert buy["price"] == pytest.approx(buy_fill, abs=1e-12)
    assert buy["qty"] == pytest.approx(qty, abs=1e-12)
    assert buy["notional"] == pytest.approx(qty * buy_fill, abs=1e-12)
    assert buy["fee"] == pytest.approx(entry_fee, abs=1e-12)
    assert buy["cash_after"] == pytest.approx(0.0, abs=1e-12)
    assert buy["position_after"] == pytest.approx(qty, abs=1e-12)

    assert sell["t"] == bars[5][0]
    assert sell["side"] == "sell"
    assert sell["price"] == pytest.approx(sell_fill, abs=1e-12)
    assert sell["qty"] == pytest.approx(qty, abs=1e-12)
    assert sell["notional"] == pytest.approx(qty * sell_fill, abs=1e-12)
    assert sell["fee"] == pytest.approx(exit_fee, abs=1e-12)
    assert sell["cash_after"] == pytest.approx(final_cash, abs=1e-9)
    assert sell["position_after"] == 0.0

    assert result["equity"][0][1] == pytest.approx(initial, abs=1e-12)
    assert result["equity"][2][1] == pytest.approx(initial, abs=1e-12)
    assert result["equity"][3][1] == pytest.approx(qty * 103.0, abs=1e-9)
    assert result["equity"][4][1] == pytest.approx(qty * 100.0, abs=1e-9)
    assert result["equity"][5][1] == pytest.approx(final_cash, abs=1e-9)

    assert len(result["trades"]) == 1
    trade = result["trades"][0]
    gross = qty * (sell_fill - buy_fill)
    fees = entry_fee + exit_fee
    net = gross - fees
    assert trade["entry_t"] == bars[3][0]
    assert trade["exit_t"] == bars[5][0]
    assert trade["entry_price"] == pytest.approx(buy_fill, abs=1e-12)
    assert trade["exit_price"] == pytest.approx(sell_fill, abs=1e-12)
    assert trade["qty"] == pytest.approx(qty, abs=1e-12)
    assert trade["gross_pnl"] == pytest.approx(gross, abs=1e-9)
    assert trade["fees"] == pytest.approx(fees, abs=1e-9)
    assert trade["net_pnl"] == pytest.approx(net, abs=1e-9)
    assert trade["return_pct"] == pytest.approx(net / (qty * buy_fill) * 100, abs=1e-9)
    assert trade["bars_held"] == 2
    assert trade["side"] == "long"
    assert trade["open"] is False

    metrics = result["metrics"]
    assert metrics["total_fees"] == pytest.approx(fees, abs=1e-9)
    assert metrics["final_equity"] == pytest.approx(final_cash, abs=1e-9)
    assert metrics["fee_drag_pct"] == pytest.approx(fees / initial * 100, abs=1e-9)
    assert metrics["turnover_ratio"] == pytest.approx(
        (qty * buy_fill + qty * sell_fill) / initial, abs=1e-9
    )
    assert metrics["num_trades"] == 1
    assert metrics["total_return_pct"] == pytest.approx(
        (final_cash / initial - 1) * 100, abs=1e-9
    )


def test_dca_exact_fee_slippage_and_benchmarks():
    bars = make_bars(
        [
            (100, 105),
            (110, 115),
            (120, 125),
            (130, 135),
        ]
    )
    dataset = make_dataset(bars)
    initial = 10000.0
    amount = 1000.0
    fee_rate = 0.001
    slip = 0.0005
    result = simulate(
        dataset,
        req(
            "dca",
            initial_capital=initial,
            fee_bps=10,
            slippage_bps=5,
            params={"interval_bars": 2, "amount_per_buy": amount},
        ),
    )

    fill1 = 110.0 * (1 + slip)
    qty1 = amount / (fill1 * (1 + fee_rate))
    fee1 = qty1 * fill1 * fee_rate
    fill2 = 130.0 * (1 + slip)
    qty2 = amount / (fill2 * (1 + fee_rate))
    fee2 = qty2 * fill2 * fee_rate
    cash_last = initial - 2 * amount
    equity_last = cash_last + (qty1 + qty2) * 135.0

    assert len(result["fills"]) == 2
    f1, f2 = result["fills"]
    assert f1["t"] == bars[1][0] and f1["price"] == pytest.approx(fill1, abs=1e-12)
    assert f1["qty"] == pytest.approx(qty1, abs=1e-12)
    assert f1["fee"] == pytest.approx(fee1, abs=1e-12)
    assert f1["cash_after"] == pytest.approx(initial - amount, abs=1e-9)
    assert f2["t"] == bars[3][0] and f2["price"] == pytest.approx(fill2, abs=1e-12)
    assert f2["qty"] == pytest.approx(qty2, abs=1e-12)
    assert f2["fee"] == pytest.approx(fee2, abs=1e-12)
    assert f2["cash_after"] == pytest.approx(cash_last, abs=1e-9)
    assert result["equity"][-1][1] == pytest.approx(equity_last, abs=1e-9)

    assert len(result["trades"]) == 2
    for trade, qty, spend in (
        (result["trades"][0], qty1, amount),
        (result["trades"][1], qty2, amount),
    ):
        assert trade["open"] is True
        assert trade["exit_t"] == bars[-1][0]
        assert trade["exit_price"] == pytest.approx(135.0, abs=1e-12)
        assert trade["gross_pnl"] == pytest.approx(qty * (135.0 - trade["entry_price"]), abs=1e-9)
        assert trade["net_pnl"] == pytest.approx(qty * 135.0 - spend, abs=1e-9)
        assert trade["side"] == "long"

    benchmarks = result["extras"]["benchmarks"]
    assert benchmarks["total_invested"] == pytest.approx(2 * amount, abs=1e-9)
    assert len(benchmarks["buy_hold"]) == len(bars)
    bh_qty = initial / (bars[1][1] * (1 + slip) * (1 + fee_rate))
    assert benchmarks["buy_hold"][0][1] == pytest.approx(initial, abs=1e-12)
    for i in range(1, len(bars)):
        assert benchmarks["buy_hold"][i][1] == pytest.approx(
            bh_qty * bars[i][4], abs=1e-9
        )
    fl = benchmarks["frictionless"]
    assert len(fl) == len(bars)
    # Recompute frictionless precisely bar by bar:
    cash_f = initial
    qty_f = 0.0
    expected = []
    pending = None
    for i in range(len(bars)):
        if i > 0 and pending is not None:
            qty_f += pending / bars[i][1]
            cash_f -= pending
            pending = None
        expected.append(cash_f + qty_f * bars[i][4])
        if i + 1 < len(bars) and i % 2 == 0:
            pending = amount
    for i in range(len(bars)):
        assert fl[i][1] == pytest.approx(expected[i], abs=1e-9)


# ---------------------------------------------------------------------------
# (c) DCA benchmark math + fee drag monotonicity
# ---------------------------------------------------------------------------


def test_dca_frictionless_equals_zero_fee_run_and_buy_hold():
    bars = make_bars([(100 + i, 101 + i) for i in range(12)])
    dataset = make_dataset(bars)
    zero_fee_request = req(
        "dca",
        fee_bps=0,
        slippage_bps=0,
        params={"interval_bars": 2, "amount_per_buy": 500},
    )
    result = simulate(dataset, zero_fee_request)
    benchmarks = result["extras"]["benchmarks"]
    actual = [point[1] for point in result["equity"]]
    fl = [point[1] for point in benchmarks["frictionless"]]
    for a, b in zip(actual, fl):
        assert a == pytest.approx(b, abs=1e-9)

    assert benchmarks["total_invested"] == pytest.approx(
        sum(f["notional"] for f in result["fills"]), abs=1e-9
    )
    assert benchmarks["total_invested"] == pytest.approx(500 * 6, abs=1e-9)

    # With fee/slippage, buy_hold spends all initial capital at bar 1 open.
    paid = simulate(
        dataset,
        req(
            "dca",
            fee_bps=10,
            slippage_bps=5,
            params={"interval_bars": 2, "amount_per_buy": 500},
        ),
    )
    bh_qty = 10000.0 / (bars[1][1] * 1.0005 * 1.001)
    paid_bh = paid["extras"]["benchmarks"]["buy_hold"]
    assert paid_bh[0][1] == pytest.approx(10000.0, abs=1e-12)
    assert paid_bh[-1][1] == pytest.approx(bh_qty * bars[-1][4], abs=1e-9)


def test_dca_fee_drag_monotonicity():
    bars = make_bars([(100 + i * 0.02, 100.01 + i * 0.02) for i in range(20)])
    dataset = make_dataset(bars)
    fees = [0, 1, 5, 10, 25, 50, 100]
    finals = []
    totals = []
    for fee_bps in fees:
        result = simulate(
            dataset,
            req(
                "dca",
                fee_bps=fee_bps,
                slippage_bps=0,
                params={"interval_bars": 1, "amount_per_buy": 1000},
            ),
        )
        finals.append(result["metrics"]["final_equity"])
        totals.append(result["metrics"]["total_fees"])
    assert finals[0] > 10000.0
    for higher, lower in zip(finals, finals[1:]):
        assert higher > lower
    for higher, lower in zip(totals, totals[1:]):
        assert lower > higher


# ---------------------------------------------------------------------------
# (d) funding_arb cashflow conservation
# ---------------------------------------------------------------------------


def _flat_funding_dataset(
    n=12,
    price=100.0,
    funding_indices=(2, 5, 8, 10),
    rate=0.0002,
    basis_bps=0.0,
):
    bars = make_bars([(price, price) for _ in range(n)])
    funding = [[bars[i][0], rate] for i in funding_indices]
    basis = [[bar[0], basis_bps] for bar in bars]
    return make_dataset(bars, funding=funding, basis_bps=basis), bars


def test_funding_arb_conservation_flat_positive_funding():
    dataset, bars = _flat_funding_dataset()
    initial = 10000.0
    fee_rate = 0.001
    result = simulate(
        dataset,
        req(
            "funding_arb",
            initial_capital=initial,
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 3.0, "funding_shift": 0.0, "exit_at_end": True},
        ),
    )

    notional = initial / (1 + 1 / 3.0)
    spot_fee = notional * fee_rate
    spot_qty = (notional - spot_fee) / 100.0
    # Exact base-asset delta neutrality: perp quantity equals spot quantity.
    perp_qty = spot_qty
    perp_fee = perp_qty * 100.0 * fee_rate
    margin_bucket = notional / 3.0 - perp_fee
    cashflows = [perp_qty * 100.0 * 0.0002 for _ in range(4)]
    total_funding = sum(cashflows)
    spot_exit_fee = spot_qty * 100.0 * fee_rate
    spot_proceeds = spot_qty * 100.0 - spot_exit_fee
    perp_exit_fee = perp_qty * 100.0 * fee_rate
    perp_exit_pnl = -perp_exit_fee
    final_equity = (
        margin_bucket + total_funding + spot_proceeds + perp_exit_pnl
    )
    total_fees = spot_fee + perp_fee + spot_exit_fee + perp_exit_fee

    assert final_equity == pytest.approx(
        initial - total_fees + sum(cashflows), abs=1e-9
    )
    assert result["equity"][0][1] == pytest.approx(initial, abs=1e-12)
    assert result["equity"][-1][1] == pytest.approx(final_equity, abs=1e-6)
    assert result["metrics"]["final_equity"] == pytest.approx(final_equity, abs=1e-6)
    assert result["metrics"]["total_fees"] == pytest.approx(total_fees, abs=1e-6)

    fills = result["fills"]
    assert len(fills) == 4
    assert [(f["leg"], f["side"]) for f in fills] == [
        ("spot", "buy"),
        ("perp", "short"),
        ("spot", "sell"),
        ("perp", "cover"),
    ]
    assert fills[0]["t"] == bars[1][0]
    assert fills[2]["t"] == bars[-1][0]
    assert fills[0]["fee"] == pytest.approx(spot_fee, abs=1e-9)
    assert fills[1]["fee"] == pytest.approx(perp_fee, abs=1e-9)
    assert fills[2]["fee"] == pytest.approx(spot_exit_fee, abs=1e-9)
    assert fills[3]["fee"] == pytest.approx(perp_exit_fee, abs=1e-9)

    assert len(result["trades"]) == 1
    trade = result["trades"][0]
    assert trade["side"] == "delta-neutral"
    assert trade["net_pnl"] == pytest.approx(final_equity - initial, abs=1e-6)
    assert trade["fees"] == pytest.approx(total_fees, abs=1e-6)
    assert trade["open"] is False
    assert trade["return_pct"] == pytest.approx(
        (final_equity - initial) / initial * 100, abs=1e-6
    )

    extras = result["extras"]
    assert len(extras["funding_series"]) == 4
    for event, expected_cf in zip(extras["funding_series"], cashflows):
        assert event["rate"] == pytest.approx(0.0002, abs=1e-12)
        assert event["effective_rate"] == pytest.approx(0.0002, abs=1e-12)
        assert event["cashflow"] == pytest.approx(expected_cf, abs=1e-9)
    assert extras["total_funding"] == pytest.approx(total_funding, abs=1e-9)
    assert extras["notional"] == pytest.approx(notional, abs=1e-9)
    assert extras["spot_qty"] == pytest.approx(spot_qty, abs=1e-9)
    assert extras["perp_qty"] == pytest.approx(perp_qty, abs=1e-9)
    assert extras["perp_leverage"] == 3.0
    assert extras["margin_safety"]["maintenance_pct"] == 0.5
    assert extras["margin_safety"]["liquidated"] is False
    assert len(extras["ledger"]) == len(bars) - 1
    assert len(extras["basis_curve"]) == len(bars) - 1
    assert extras["ledger"][-1]["equity"] == pytest.approx(final_equity, abs=1e-6)
    assert "high_leverage" not in result["warnings"]
    assert "margin_call" not in result["warnings"]


def test_funding_arb_negative_shift_produces_losses_and_leverage_warning():
    dataset, _ = _flat_funding_dataset()
    normal = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 3.0, "funding_shift": 0.0, "exit_at_end": True},
        ),
    )
    shifted = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 3.0, "funding_shift": -0.005, "exit_at_end": True},
        ),
    )
    assert shifted["metrics"]["final_equity"] < normal["metrics"]["final_equity"]
    assert shifted["metrics"]["final_equity"] < 10000.0
    assert shifted["extras"]["total_funding"] < 0.0
    for event in shifted["extras"]["funding_series"]:
        assert event["effective_rate"] == pytest.approx(0.0002 - 0.005, abs=1e-12)
        assert event["cashflow"] < 0

    leveraged = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 6.0, "funding_shift": 0.0, "exit_at_end": True},
        ),
    )
    assert "high_leverage" in leveraged["warnings"]


def test_funding_arb_margin_call_and_exit_toggle():
    # Long series of strongly negative funding drains the margin bucket.
    n = 80
    bars = make_bars([(100.0, 100.0) for _ in range(n)])
    funding = [[bars[i][0], 0.0] for i in range(1, n)]
    basis = [[bar[0], 0.0] for bar in bars]
    dataset = make_dataset(bars, funding=funding, basis_bps=basis)
    liquidated = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 3.0, "funding_shift": -0.005, "exit_at_end": True},
        ),
    )
    assert liquidated["extras"]["margin_safety"]["liquidated"] is True
    assert liquidated["extras"]["margin_safety"]["min_margin_ratio_pct"] <= 0.5
    assert "margin_call" in liquidated["warnings"]

    no_exit = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=0,
            params={"perp_leverage": 3.0, "funding_shift": 0.0, "exit_at_end": False},
        ),
    )
    assert len(no_exit["fills"]) == 2
    assert no_exit["trades"][0]["open"] is True
    assert no_exit["metrics"]["total_fees"] == pytest.approx(
        no_exit["fills"][0]["fee"] + no_exit["fills"][1]["fee"], abs=1e-9
    )


def test_funding_arb_missing_basis_defaults_to_zero():
    bars = make_bars([(100.0, 100.0) for _ in range(8)])
    funding = [[bars[2][0], 0.0001]]
    dataset = make_dataset(bars, funding=funding, basis_bps=None)
    result = simulate(
        dataset,
        req("funding_arb", fee_bps=0, slippage_bps=0, params={"perp_leverage": 2.0}),
    )
    assert result["extras"]["basis_curve"] == [[bars[i][0], 0.0] for i in range(1, 8)]
    for entry in result["extras"]["ledger"]:
        assert entry["basis_bps"] == 0.0


# ---------------------------------------------------------------------------
# (e) Edge cases
# ---------------------------------------------------------------------------


def test_all_zero_prices_graceful_all_strategies():
    bars = [[BASE_TS + i * BAR_MS, 0.0, 0.0, 0.0, 0.0, 0.0] for i in range(10)]
    dataset = make_dataset(
        bars,
        funding=[[bars[3][0], 0.0001]],
        basis_bps=[[bar[0], 0.0] for bar in bars],
    )
    for strategy in ("dca", "dual_ma", "bollinger", "funding_arb"):
        params = {"fast": 2, "slow": 3} if strategy == "dual_ma" else {}
        result = simulate(
            dataset, req(strategy, params=params, initial_capital=10000, fee_bps=10, slippage_bps=5)
        )
        assert len(result["equity"]) == 10
        assert result["fills"] == []
        assert result["trades"] == []
        assert result["equity"][0][1] == pytest.approx(10000.0, abs=1e-12)
        for key, value in result["metrics"].items():
            if isinstance(value, (int, float)):
                assert math.isfinite(value), (strategy, key, value)


def test_constant_price_dual_ma_and_bollinger_make_zero_trades():
    bars = make_bars([(100.0, 100.0) for _ in range(30)])
    dataset = make_dataset(bars)
    dual = simulate(
        dataset,
        req("dual_ma", fee_bps=0, slippage_bps=0, params={"fast": 2, "slow": 3}),
    )
    assert dual["trades"] == []
    assert dual["fills"] == []
    assert all(point[1] == pytest.approx(10000.0, abs=1e-12) for point in dual["equity"])

    boll = simulate(
        dataset,
        req("bollinger", fee_bps=0, slippage_bps=0, params={"window": 5, "std_mult": 2.0}),
    )
    assert boll["trades"] == []
    assert boll["fills"] == []
    assert all(point[1] == pytest.approx(10000.0, abs=1e-12) for point in boll["equity"])


def test_high_fees_turn_positive_gross_pnl_negative():
    bars = make_bars([(100 + i * 0.02, 100.01 + i * 0.02) for i in range(20)])
    dataset = make_dataset(bars)
    params = {"interval_bars": 1, "amount_per_buy": 1000}
    free = simulate(
        dataset,
        req("dca", fee_bps=0, slippage_bps=0, params=params),
    )
    expensive = simulate(
        dataset,
        req("dca", fee_bps=100, slippage_bps=0, params=params),
    )
    assert free["metrics"]["final_equity"] > 10000.0
    assert expensive["metrics"]["final_equity"] < 10000.0
    assert expensive["metrics"]["final_equity"] < free["metrics"]["final_equity"]


@pytest.mark.parametrize("strategy", ["dca", "dual_ma", "bollinger", "funding_arb"])
def test_short_datasets_under_two_bars_are_graceful(strategy):
    empty = make_dataset([], funding=[], basis_bps=[])
    result0 = simulate(empty, req(strategy))
    assert result0["equity"] == []
    assert result0["drawdown"] == []
    assert result0["metrics"]["final_equity"] == pytest.approx(10000.0, abs=1e-12)
    assert result0["metrics"]["num_trades"] == 0
    assert "insufficient_data" in result0["warnings"]

    one_bar = make_dataset(make_bars([(100.0, 101.0)]))
    result1 = simulate(one_bar, req(strategy))
    assert len(result1["equity"]) == 1
    assert result1["equity"][0][1] == pytest.approx(10000.0, abs=1e-12)
    assert result1["fills"] == []
    assert result1["trades"] == []
    assert result1["metrics"]["final_equity"] == pytest.approx(10000.0, abs=1e-12)
    assert "insufficient_data" in result1["warnings"]


@pytest.mark.parametrize(
    "strategy,overrides",
    [
        ("martingale", {}),
        ("dca", {"initial_capital": 99.99}),
        ("dca", {"initial_capital": 1_000_000_001}),
        ("dca", {"fee_bps": -0.1}),
        ("dca", {"fee_bps": 100.1}),
        ("dca", {"slippage_bps": -1}),
        ("dca", {"slippage_bps": 100.1}),
        ("dca", {"params": {"interval_bars": 0}}),
        ("dca", {"params": {"interval_bars": 501}}),
        ("dca", {"params": {"interval_bars": 1.5}}),
        ("dca", {"params": {"amount_per_buy": 0.5}}),
        ("dca", {"params": {"amount_per_buy": 1_000_001}}),
        ("dual_ma", {"params": {"fast": 1}}),
        ("dual_ma", {"params": {"fast": 201}}),
        ("dual_ma", {"params": {"slow": 2}}),
        ("dual_ma", {"params": {"slow": 401}}),
        ("dual_ma", {"params": {"cooldown_bars": -1}}),
        ("dual_ma", {"params": {"cooldown_bars": 101}}),
        ("dual_ma", {"params": {"fast": 3, "slow": 3}}),
        ("dual_ma", {"params": {"fast": 5, "slow": 4}}),
        ("bollinger", {"params": {"window": 4}}),
        ("bollinger", {"params": {"window": 201}}),
        ("bollinger", {"params": {"std_mult": 0.4}}),
        ("bollinger", {"params": {"std_mult": 4.1}}),
        ("bollinger", {"params": {"stop_loss_pct": -0.1}}),
        ("bollinger", {"params": {"stop_loss_pct": 50.1}}),
        ("funding_arb", {"params": {"perp_leverage": 0.9}}),
        ("funding_arb", {"params": {"perp_leverage": 20.1}}),
        ("funding_arb", {"params": {"funding_shift": -0.0051}}),
        ("funding_arb", {"params": {"funding_shift": 0.0051}}),
        ("funding_arb", {"params": {"exit_at_end": "yes"}}),
        ("dca", {"params": []}),
        ("dca", {"initial_capital": "10000"}),
    ],
)
def test_invalid_params_raise_validation_error(strategy, overrides):
    bars = make_bars([(100.0, 101.0) for _ in range(10)])
    dataset = make_dataset(bars)
    request = req(strategy)
    request.update(overrides)
    with pytest.raises(ValidationError):
        simulate(dataset, request)


def test_fast_greater_or_equal_slow_rejected():
    bars = make_bars([(100.0, 101.0) for _ in range(10)])
    dataset = make_dataset(bars)
    for params in ({"fast": 3, "slow": 3}, {"fast": 10, "slow": 5}):
        with pytest.raises(ValidationError, match="fast < slow"):
            simulate(dataset, req("dual_ma", params=params))


def test_request_must_be_object_and_dataset_malformed_rejected():
    bars = make_bars([(100.0, 101.0)])
    dataset = make_dataset(bars)
    with pytest.raises(ValidationError):
        simulate(dataset, [])  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        simulate({"bars": [[1, 2, 3]]}, req("dca"))
    with pytest.raises(ValidationError):
        simulate({"bars": "nope"}, req("dca"))


# ---------------------------------------------------------------------------
# (f) Metrics sanity
# ---------------------------------------------------------------------------


def test_metrics_drawdown_profit_factor_cap_and_flat_sharpe():
    # Strictly rising prices: every DCA lot has positive net_pnl, no losses.
    rising_bars = make_bars([(100 + i, 100.5 + i) for i in range(12)])
    rising = simulate(
        make_dataset(rising_bars),
        req("dca", fee_bps=0, slippage_bps=0, params={"interval_bars": 2, "amount_per_buy": 500}),
    )
    metrics = rising["metrics"]
    drawdowns = [point[1] for point in rising["drawdown"]]
    assert drawdowns[0] == pytest.approx(0.0, abs=1e-12)
    assert all(dd <= 0 for dd in drawdowns)
    assert metrics["max_drawdown_pct"] >= 0
    assert metrics["max_drawdown_pct"] == pytest.approx(0.0, abs=1e-9)
    assert metrics["profit_factor"] == 99.9
    assert metrics["win_rate_pct"] == pytest.approx(100.0, abs=1e-9)
    assert metrics["num_trades"] == len(rising["trades"]) > 0
    assert metrics["final_equity"] == pytest.approx(rising["equity"][-1][1], abs=1e-9)
    assert metrics["total_return_pct"] == pytest.approx(
        (metrics["final_equity"] / 10000.0 - 1) * 100, abs=1e-9
    )
    assert metrics["fee_drag_pct"] == pytest.approx(
        metrics["total_fees"] / 10000.0 * 100, abs=1e-9
    )
    assert metrics["turnover_ratio"] == pytest.approx(
        sum(abs(f["notional"]) for f in rising["fills"]) / 10000.0, abs=1e-9
    )

    # Falling prices produce a real drawdown; max_drawdown_pct matches series.
    falling_bars = make_bars([(100 - i, 100.5 - i) for i in range(12)])
    falling = simulate(
        make_dataset(falling_bars),
        req("dca", fee_bps=0, slippage_bps=0, params={"interval_bars": 2, "amount_per_buy": 500}),
    )
    dd_series = [point[1] for point in falling["drawdown"]]
    assert all(dd <= 0 for dd in dd_series)
    assert falling["metrics"]["max_drawdown_pct"] > 0
    assert falling["metrics"]["max_drawdown_pct"] == pytest.approx(
        -min(dd_series), abs=1e-9
    )

    # Flat equity => zero Sharpe, zero return, zero drawdown.
    flat_bars = make_bars([(100.0, 100.0) for _ in range(20)])
    flat = simulate(
        make_dataset(flat_bars),
        req("dual_ma", fee_bps=0, slippage_bps=0, params={"fast": 2, "slow": 3}),
    )
    assert flat["metrics"]["sharpe"] == 0.0
    assert flat["metrics"]["total_return_pct"] == pytest.approx(0.0, abs=1e-12)
    assert flat["metrics"]["max_drawdown_pct"] == pytest.approx(0.0, abs=1e-12)
    assert flat["metrics"]["profit_factor"] == 0.0
    assert flat["metrics"]["win_rate_pct"] == 0.0


def test_metrics_sharpe_matches_sample_std_definition():
    bars = make_bars([(100 + i * 0.5, 100.3 + i * 0.5) for i in range(10)])
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req(
            "dca",
            fee_bps=10,
            slippage_bps=5,
            params={"interval_bars": 1, "amount_per_buy": 300},
        ),
    )
    equity = [point[1] for point in result["equity"]]
    returns = [equity[i] / equity[i - 1] - 1 for i in range(1, len(equity))]
    mean = sum(returns) / len(returns)
    sample_var = sum((r - mean) ** 2 for r in returns) / (len(returns) - 1)
    bars_per_year = 365.25 * 24 / 1.0
    expected = mean / math.sqrt(sample_var) * math.sqrt(bars_per_year)
    assert result["metrics"]["sharpe"] == pytest.approx(expected, abs=1e-9)
    # CAGR sanity: finite and consistent with the elapsed timestamps.
    assert math.isfinite(result["metrics"]["cagr_pct"])


def test_indicators_and_defaults_exposed():
    assert DEFAULT_PARAMS["dual_ma"]["fast"] == 20
    values = [1.0, 2.0, 3.0, 4.0]
    ma = sma(values, 2)
    assert ma[0] is None
    assert ma[1:] == pytest.approx([1.5, 2.5, 3.5])
    sd = pop_std(values, 2)
    assert sd[0] is None
    assert sd[1:] == pytest.approx([0.5, 0.5, 0.5])
    mid, upper, lower = bollinger_bands(values, 3, 2.0)
    assert mid[0] is None and mid[1] is None
    assert mid[2] == pytest.approx(2.0)
    sd3 = pop_std(values, 3)[2]
    assert sd3 is not None
    assert upper[2] == pytest.approx(2.0 + 2.0 * sd3)
    assert lower[2] == pytest.approx(2.0 - 2.0 * sd3)


# ---------------------------------------------------------------------------
# Fixture smoke (determinism and contract bar counts)
# ---------------------------------------------------------------------------


def test_fixture_generator_is_deterministic_and_matches_contract_counts():
    from engine.fixture import generate_dataset

    a = generate_dataset("BTCUSDT", "1h", seed=777)
    b = generate_dataset("BTCUSDT", "1h", seed=777)
    assert a == b
    assert a["dataset_id"] == "BTCUSDT_1h"
    assert len(a["bars"]) == 720
    assert a["funding"] is not None and len(a["funding"]) == 90
    assert a["basis_bps"] is not None and len(a["basis_bps"]) == 720
    assert a["start"] == a["bars"][0][0] and a["end"] == a["bars"][-1][0]
    # Deterministic seed changes data.
    c = generate_dataset("BTCUSDT", "1h", seed=778)
    assert c["bars"][1][4] != a["bars"][1][4]

    day = generate_dataset("ETHUSDT", "1d", seed=777)
    assert len(day["bars"]) == 400
    assert day["funding"] is None and day["basis_bps"] is None
    q = generate_dataset("SOLUSDT", "15m", seed=777)
    assert len(q["bars"]) == 480
    h4 = generate_dataset("SOLUSDT", "4h", seed=777)
    assert len(h4["bars"]) == 450
    # Funding is realistic: mean near +0.0001 with occasional negatives.
    rates = [r for _, r in h4["funding"]]
    assert abs(sum(rates) / len(rates) - 0.0001) < 1e-6
    assert any(r < 0 for r in rates)
    basis = [b for _, b in h4["basis_bps"]]
    assert 2.0 <= sum(basis) / len(basis) <= 10.0
    assert any(b < 0 for b in basis)


# ---------------------------------------------------------------------------
# Audit regressions (T02): delta neutrality, empty margin history, bad entry
# ---------------------------------------------------------------------------


def test_funding_arb_is_base_delta_neutral():
    dataset, _ = _flat_funding_dataset()
    result = simulate(
        dataset,
        req(
            "funding_arb",
            fee_bps=10,
            slippage_bps=5,
            params={"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True},
        ),
    )
    extras = result["extras"]
    assert extras["spot_qty"] == pytest.approx(extras["perp_qty"], abs=1e-12)
    spot_qty = extras["spot_qty"]
    perp_qty = extras["perp_qty"]
    assert spot_qty - perp_qty == pytest.approx(0.0, abs=1e-15)
    # Perp entry fee is charged on the perp leg's own filled notional.
    fills = result["fills"]
    perp_fill = fills[1]
    assert perp_fill["fee"] == pytest.approx(
        perp_fill["qty"] * perp_fill["price"] * 0.001, abs=1e-9
    )


def test_single_bar_funding_arb_reports_no_margin_observation():
    bars = make_bars([(100.0, 100.0)])
    dataset = make_dataset(bars, funding=[[bars[0][0], 0.0001]], basis_bps=[[bars[0][0], 0.0]])
    result = simulate(dataset, req("funding_arb", params={"perp_leverage": 2.0}))
    safety = result["extras"]["margin_safety"]
    assert safety["min_margin_ratio_pct"] is None
    assert safety["liquidated"] is False
    assert "margin_call" not in result["warnings"]
    assert "insufficient_data" in result["warnings"]
    assert result["metrics"]["final_equity"] == pytest.approx(10000.0, abs=1e-9)


def test_funding_arb_non_positive_entry_price_warns_and_holds_cash():
    bars = make_bars([(100.0, 100.0), (0.0, 100.0), (100.0, 100.0)])
    dataset = make_dataset(bars, funding=[[bars[2][0], 0.0002]], basis_bps=[[b[0], 0.0] for b in bars])
    result = simulate(dataset, req("funding_arb", params={"perp_leverage": 2.0}))
    assert "invalid_entry_price" in result["warnings"]
    assert result["fills"] == []
    assert result["extras"]["margin_safety"]["min_margin_ratio_pct"] is None
    assert result["metrics"]["final_equity"] == pytest.approx(10000.0, abs=1e-9)
    for row in result["extras"]["ledger"]:
        assert row["margin_ratio_pct"] is None


# ---------------------------------------------------------------------------
# In-sample / out-of-sample split (§4.5)
# ---------------------------------------------------------------------------


def _expected_window_sharpe(returns, bar_hours=1.0):
    """Independent sample-std Sharpe implementation for hand-checked tests."""
    count = len(returns)
    if count < 2:
        return 0.0
    mean = sum(returns) / count
    variance = sum((r - mean) ** 2 for r in returns) / (count - 1)
    if variance <= 0:
        return 0.0
    return mean / math.sqrt(variance) * math.sqrt(365.25 * 24.0 / bar_hours)



def _hand_checked_split_dataset():
    """Dual-MA series with one trade entered in-sample and one in OOS.

    With o == c for every bar and fast=2, slow=3, zero fees/slippage:
    signal at bar 3 -> buy bar 4 open (=102), sell bar 8 open (=106),
    re-enter bar 9 open (=109), remain long through bar 11 close (=111).
    split_idx = floor(12 * 0.5) = 6, so the OOS window starts at bar 6.
    """
    closes = [100, 100, 100, 101, 102, 104, 103, 105, 106, 109, 110, 111]
    bars = make_bars([(c, c) for c in closes])
    return make_dataset(bars), bars


def test_split_window_math_hand_checked_dual_ma():
    dataset, bars = _hand_checked_split_dataset()
    initial = 10000.0
    result = simulate(
        dataset,
        req(
            "dual_ma",
            initial_capital=initial,
            fee_bps=0,
            slippage_bps=0,
            params={
                "fast": 2,
                "slow": 3,
                "cooldown_bars": 0,
                "split_ratio": 0.5,
            },
        ),
    )

    # Hand-derived equity path from the two fills.
    qty1 = initial / 102.0
    cash1 = qty1 * 106.0
    qty2 = cash1 / 109.0
    expected_equity = [
        initial,
        initial,
        initial,
        initial,
        initial,
        qty1 * 104.0,
        qty1 * 103.0,
        qty1 * 105.0,
        cash1,
        cash1,
        qty2 * 110.0,
        qty2 * 111.0,
    ]
    for (_, eq), expected in zip(result["equity"], expected_equity):
        assert eq == pytest.approx(expected, abs=1e-9)

    assert len(result["trades"]) == 2
    first, second = result["trades"]
    assert first["entry_t"] == bars[4][0] and first["exit_t"] == bars[8][0]
    assert first["open"] is False
    assert second["entry_t"] == bars[9][0] and second["open"] is True

    split = result["extras"]["split"]
    assert split is not None
    assert split["split_ratio"] == 0.5
    assert split["split_index"] == 6
    assert split["in_sample_start_t"] == bars[0][0]
    assert split["in_sample_end_t"] == bars[5][0]
    assert split["out_of_sample_start_t"] == bars[6][0]
    assert split["out_of_sample_end_t"] == bars[11][0]

    in_window = split["in_sample"]
    out_window = split["out_of_sample"]
    assert in_window["bar_count"] == 6
    assert out_window["bar_count"] == 6

    # total_return_pct: IS starts at initial; OOS starts at equity[5].
    expected_in_total = (104.0 / 102.0 - 1.0) * 100.0
    expected_out_total = ((106.0 * 111.0) / (104.0 * 109.0) - 1.0) * 100.0
    assert in_window["total_return_pct"] == pytest.approx(
        expected_in_total, abs=1e-9
    )
    assert out_window["total_return_pct"] == pytest.approx(
        expected_out_total, abs=1e-9
    )
    assert split["degradation_pct"] == pytest.approx(
        expected_in_total - expected_out_total, abs=1e-9
    )

    # cagr_pct: years spans first-to-last bar open time of each window.
    ms_per_year = 365.25 * 86400.0 * 1000.0
    is_years = (bars[5][0] - bars[0][0]) / ms_per_year
    oos_years = (bars[11][0] - bars[6][0]) / ms_per_year
    expected_in_cagr = (
        math.exp(math.log(104.0 / 102.0) / is_years) - 1.0
    ) * 100.0
    expected_out_cagr = (
        math.exp(
            math.log((106.0 * 111.0) / (104.0 * 109.0)) / oos_years
        )
        - 1.0
    ) * 100.0
    assert in_window["cagr_pct"] == pytest.approx(expected_in_cagr, rel=1e-9)
    assert out_window["cagr_pct"] == pytest.approx(expected_out_cagr, rel=1e-9)

    # max_drawdown_pct: OOS peak seeded with equity[5]; bar 6 drops 1/104.
    assert in_window["max_drawdown_pct"] == pytest.approx(0.0, abs=1e-12)
    assert out_window["max_drawdown_pct"] == pytest.approx(
        (1.0 / 104.0) * 100.0, abs=1e-9
    )

    # sharpe: OOS includes return from equity[5] to equity[6] (-1/104).
    in_returns = [0.0, 0.0, 0.0, 0.0, 2.0 / 102.0]
    out_returns = [
        -1.0 / 104.0,
        2.0 / 103.0,
        1.0 / 105.0,
        0.0,
        1.0 / 109.0,
        1.0 / 110.0,
    ]
    assert in_window["sharpe"] == pytest.approx(
        _expected_window_sharpe(in_returns), abs=1e-9
    )
    assert out_window["sharpe"] == pytest.approx(
        _expected_window_sharpe(out_returns), abs=1e-9
    )

    # Trade counts partition by entry_t, even though trade 1 exits in OOS.
    assert in_window["num_trades"] == 1
    assert out_window["num_trades"] == 1
    assert (
        in_window["num_trades"] + out_window["num_trades"]
        == result["metrics"]["num_trades"]
        == 2
    )

    assert split["overfit_flag"] is False
    assert "overfit_suspected" not in result["warnings"]
    assert "insufficient_split_data" not in result["warnings"]


def test_split_fills_and_equity_identical_with_split_on_and_off():
    dataset, bars = _hand_checked_split_dataset()
    cases = [
        (
            "dual_ma",
            {"fast": 2, "slow": 3, "cooldown_bars": 0},
        ),
        (
            "bollinger",
            {"window": 5, "std_mult": 1.5, "stop_loss_pct": 0},
        ),
    ]
    for strategy, base_params in cases:
        off = simulate(
            dataset,
            req(
                strategy,
                params={**base_params, "split_ratio": 0.0},
            ),
        )
        on = simulate(
            dataset,
            req(
                strategy,
                params={**base_params, "split_ratio": 0.5},
            ),
        )
        assert off["extras"]["split"] is None
        assert on["extras"]["split"] is not None
        assert on["fills"] == off["fills"]
        assert on["equity"] == off["equity"]
        assert on["drawdown"] == off["drawdown"]
        assert on["trades"] == off["trades"]
        assert on["metrics"] == off["metrics"]
        # Sanity: split only reports, it never alters the simulated series.
        assert len(on["equity"]) == len(bars)


def test_split_overfit_flag_true_first_clause_is_positive_then_negative():
    # Same entry timing as the hand-checked series, then a drop that exits in
    # OOS at loss. IS return > 0, OOS return < 0, degradation < 20.
    closes = [100, 100, 100, 101, 102, 104, 103, 100, 99, 98, 97, 96]
    bars = make_bars([(c, c) for c in closes])
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req(
            "dual_ma",
            fee_bps=0,
            slippage_bps=0,
            params={
                "fast": 2,
                "slow": 3,
                "cooldown_bars": 0,
                "split_ratio": 0.5,
            },
        ),
    )
    split = result["extras"]["split"]
    assert split is not None
    assert split["in_sample"]["total_return_pct"] > 0
    assert split["out_of_sample"]["total_return_pct"] < 0
    assert split["degradation_pct"] < 20.0
    assert split["overfit_flag"] is True
    assert "overfit_suspected" in result["warnings"]


def test_split_overfit_flag_true_second_clause_is_large_degradation():
    # Price spikes in-sample; OOS exits slightly above the split close so both
    # windows are positive, but degradation >= 20 triggers overfit on its own.
    closes = [100, 100, 100, 101, 102, 150, 130, 100, 100, 100, 100, 100]
    opens = list(closes)
    opens[8] = 156.0  # exit fill on bar 8 open after bar 7 sell signal
    bars = make_bars([(o, c) for o, c in zip(opens, closes)])
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req(
            "dual_ma",
            fee_bps=0,
            slippage_bps=0,
            params={
                "fast": 2,
                "slow": 3,
                "cooldown_bars": 0,
                "split_ratio": 0.5,
            },
        ),
    )
    split = result["extras"]["split"]
    assert split is not None
    assert split["in_sample"]["total_return_pct"] > 0
    assert split["out_of_sample"]["total_return_pct"] > 0
    assert split["degradation_pct"] >= 20.0
    assert split["overfit_flag"] is True
    assert "overfit_suspected" in result["warnings"]


@pytest.mark.parametrize(
    "n_bars,split_ratio",
    [
        (3, 0.5),  # split_idx = 1 -> in-sample side < 2 bars
        (100, 0.005),  # split_idx = 99 -> out-of-sample side has 1 bar
    ],
)
def test_split_insufficient_data_returns_null_and_warns(n_bars, split_ratio):
    bars = make_bars([(100.0, 100.0) for _ in range(n_bars)])
    dataset = make_dataset(bars)
    result = simulate(
        dataset,
        req(
            "dual_ma",
            params={
                "fast": 2,
                "slow": 3,
                "split_ratio": split_ratio,
            },
        ),
    )
    assert result["extras"]["split"] is None
    assert "insufficient_split_data" in result["warnings"]
    assert "overfit_suspected" not in result["warnings"]


def test_split_null_for_non_split_strategies_and_disabled():
    bars = make_bars([(100.0 + i * 0.1, 100.5 + i * 0.1) for i in range(30)])
    dataset = make_dataset(
        bars,
        funding=[[bars[i][0], 0.0001] for i in (8, 16, 24)],
        basis_bps=[[bar[0], 3.0] for bar in bars],
    )

    dca = simulate(
        dataset,
        req(
            "dca",
            params={"interval_bars": 5, "amount_per_buy": 500, "split_ratio": 0.5},
        ),
    )
    assert "split" in dca["extras"] and dca["extras"]["split"] is None
    assert "split_ratio" not in dca["params"]

    funding = simulate(
        dataset,
        req(
            "funding_arb",
            params={"perp_leverage": 2.0, "split_ratio": 0.5},
        ),
    )
    assert "split" in funding["extras"] and funding["extras"]["split"] is None
    assert "split_ratio" not in funding["params"]

    for strategy, params in (
        ("dual_ma", {"fast": 2, "slow": 3, "split_ratio": 0.0}),
        ("bollinger", {"window": 5, "std_mult": 2.0, "split_ratio": 0.0}),
    ):
        disabled = simulate(dataset, req(strategy, params=params))
        assert "split" in disabled["extras"]
        assert disabled["extras"]["split"] is None
        assert disabled["params"]["split_ratio"] == 0.0
        assert "insufficient_split_data" not in disabled["warnings"]


def test_split_bollinger_active_reports_partition():
    dataset, bars = _hand_checked_split_dataset()
    result = simulate(
        dataset,
        req(
            "bollinger",
            params={
                "window": 5,
                "std_mult": 1.5,
                "stop_loss_pct": 0,
                "split_ratio": 0.6,
            },
        ),
    )
    split = result["extras"]["split"]
    assert split is not None
    assert split["split_ratio"] == 0.6
    assert split["split_index"] == 4  # floor(12 * 0.4)
    assert split["in_sample"]["bar_count"] == 4
    assert split["out_of_sample"]["bar_count"] == 8
    assert split["in_sample_start_t"] == bars[0][0]
    assert split["in_sample_end_t"] == bars[3][0]
    assert split["out_of_sample_start_t"] == bars[4][0]
    assert split["out_of_sample_end_t"] == bars[11][0]
    assert (
        split["in_sample"]["num_trades"] + split["out_of_sample"]["num_trades"]
        == result["metrics"]["num_trades"]
    )


@pytest.mark.parametrize("strategy", ["dual_ma", "bollinger"])
@pytest.mark.parametrize("bad_value", [-0.1, 0.95, 1.0, "0.5", True])
def test_split_ratio_out_of_range_or_non_numeric_rejected(strategy, bad_value):
    bars = make_bars([(100.0, 101.0) for _ in range(30)])
    dataset = make_dataset(bars)
    with pytest.raises(ValidationError):
        simulate(dataset, req(strategy, params={"split_ratio": bad_value}))


@pytest.mark.parametrize("strategy", ["dual_ma", "bollinger"])
def test_split_ratio_bounds_accepted(strategy):
    bars = make_bars([(100.0 + i, 100.5 + i) for i in range(30)])
    dataset = make_dataset(bars)
    for value in (0.0, 0.9):
        result = simulate(dataset, req(strategy, params={"split_ratio": value}))
        assert result["params"]["split_ratio"] == value
    accepted = simulate(dataset, req(strategy, params={"split_ratio": 0.9}))
    split = accepted["extras"]["split"]
    assert split is not None
    expected_index = math.floor(30 * (1.0 - 0.9))
    assert split["split_index"] == expected_index
    assert split["in_sample"]["bar_count"] == expected_index
    assert split["out_of_sample"]["bar_count"] == 30 - expected_index
