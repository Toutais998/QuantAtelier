"""Deterministic seeded market-data fixture generator.

Produces the 12 datasets mandated by Docs/CONTRACT.md §1:
``{BTCUSDT, ETHUSDT, SOLUSDT} × {15m:480, 1h:720, 4h:450, 1d:400}``.

The generator uses regime-switching drift, GARCH-style volatility clustering,
realistic 8h funding rates, and mean-reverting perpetual basis.  It writes one
JSON file per dataset under ``data/fixtures/`` and a classic-script JS bundle to
``web/data/sample_market_data.js``.  No network access is used.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_SEED = 20240101
BASE_TIME_MS = 1_704_067_200_000  # 2024-01-01T00:00:00Z
HOUR_MS = 3_600_000
FUNDING_INTERVAL_MS = 8 * HOUR_MS

SYMBOL_META: dict[str, dict[str, Any]] = {
    "BTCUSDT": {
        "start_price": 42000.0,
        "base_vol": 0.0060,
        "volume_per_hour": 120.0,
        "decimals": 2,
        "basis_mu": 5.0,
    },
    "ETHUSDT": {
        "start_price": 2300.0,
        "base_vol": 0.0070,
        "volume_per_hour": 1500.0,
        "decimals": 2,
        "basis_mu": 6.5,
    },
    "SOLUSDT": {
        "start_price": 105.0,
        "base_vol": 0.0100,
        "volume_per_hour": 30000.0,
        "decimals": 3,
        "basis_mu": 8.0,
    },
}

TIMEFRAME_META: dict[str, dict[str, Any]] = {
    "15m": {"count": 480, "bar_ms": 15 * 60 * 1000, "vol_scale": 0.55},
    "1h": {"count": 720, "bar_ms": 1 * HOUR_MS, "vol_scale": 1.0},
    "4h": {"count": 450, "bar_ms": 4 * HOUR_MS, "vol_scale": 1.7},
    "1d": {"count": 400, "bar_ms": 24 * HOUR_MS, "vol_scale": 2.8},
}

SYMBOLS: tuple[str, ...] = ("BTCUSDT", "ETHUSDT", "SOLUSDT")
TIMEFRAMES: tuple[str, ...] = ("15m", "1h", "4h", "1d")


def _rng(seed: int, key: str) -> random.Random:
    digest = hashlib.sha256(f"{seed}:{key}".encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def _round_price(value: float, decimals: int) -> float:
    return round(value, decimals)


def generate_bars(symbol: str, timeframe: str, seed: int = DEFAULT_SEED) -> list[list[Any]]:
    """Generate deterministic OHLCV bars with regimes and vol clustering."""
    meta = SYMBOL_META[symbol]
    tf = TIMEFRAME_META[timeframe]
    rng = _rng(seed, f"{symbol}:{timeframe}:bars")
    n = int(tf["count"])
    bar_ms = int(tf["bar_ms"])
    base_vol = float(meta["base_vol"]) * float(tf["vol_scale"])
    decimals = int(meta["decimals"])
    bar_hours = bar_ms / HOUR_MS

    # Deterministic regime cycle guaranteeing trend and chop segments.
    regimes: list[str] = []
    cycle = ("trend_up", "chop", "trend_down", "chop")
    idx = 0
    min_block = max(12, n // 16)
    max_block = max(min_block + 1, n // 5)
    while len(regimes) < n:
        length = rng.randint(min_block, max_block)
        regime = cycle[idx % len(cycle)]
        idx += 1
        regimes.extend([regime] * min(length, n - len(regimes)))

    drift_map = {
        "trend_up": 0.38 * base_vol,
        "trend_down": -0.46 * base_vol,
        "chop": 0.0,
    }
    vol_mult = {"trend_up": 1.15, "trend_down": 1.35, "chop": 0.85}

    # GARCH(1,1)-style variance clustering.
    alpha = 0.12
    beta = 0.78
    omega = (1.0 - alpha - beta) * base_vol * base_vol
    sigma = base_vol
    eps_prev = 0.0

    bars: list[list[Any]] = []
    price = float(meta["start_price"])
    prev_close: float | None = None
    min_price = 10 ** (-decimals)

    for i in range(n):
        t = BASE_TIME_MS + i * bar_ms
        if prev_close is None:
            open_px = price * (1.0 + rng.gauss(0.0, 0.001))
        else:
            open_px = prev_close * (1.0 + rng.gauss(0.0, 0.0008))
        open_px = max(open_px, min_price)

        sigma = math.sqrt(
            max(1e-12, omega + alpha * eps_prev * eps_prev + beta * sigma * sigma)
        )
        regime = regimes[i]
        sigma_i = max(1e-6, sigma * vol_mult[regime])
        shock = rng.gauss(0.0, 1.0)
        ret = drift_map[regime] + sigma_i * shock
        if rng.random() < 0.01:
            ret += rng.gauss(0.0, sigma_i * 1.5)
        close_px = open_px * math.exp(ret)
        if not math.isfinite(close_px) or close_px <= 0:
            close_px = open_px * 0.99
        eps_prev = ret - drift_map[regime]

        wick_scale = sigma_i * 0.65
        high_px = max(open_px, close_px) * (
            1.0 + abs(rng.gauss(0.0, 1.0)) * wick_scale
        )
        low_px = min(open_px, close_px) * (
            1.0 - abs(rng.gauss(0.0, 1.0)) * wick_scale
        )
        high_px = max(high_px, open_px, close_px)
        low_px = max(min(low_px, open_px, close_px), min_price)

        open_r = _round_price(open_px, decimals)
        close_r = _round_price(close_px, decimals)
        high_r = _round_price(high_px, decimals)
        low_r = _round_price(low_px, decimals)
        high_r = max(high_r, open_r, close_r)
        low_r = min(low_r, open_r, close_r)
        if low_r <= 0:
            low_r = min(max(open_r, min_price), max(close_r, min_price))

        variance_ratio = (sigma / base_vol) ** 2
        volume = (
            float(meta["volume_per_hour"])
            * bar_hours
            * (0.55 + 0.9 * rng.random())
            * (1.0 + 2.0 * min(4.0, variance_ratio))
            * (1.0 + 0.5 * abs(shock))
        )
        volume_r = round(max(volume, 0.01), 2)

        bars.append([t, open_r, high_r, low_r, close_r, volume_r])
        prev_close = close_r

    return bars


def generate_funding(
    symbol: str, timeframe: str, bars: list[list[Any]], seed: int = DEFAULT_SEED
) -> list[list[Any]] | None:
    """Generate 8h funding settlements for funded datasets (1h and 4h)."""
    if timeframe not in ("1h", "4h"):
        return None
    rng = _rng(seed, f"{symbol}:{timeframe}:funding")
    timestamps: list[int] = []
    rates: list[float] = []
    phase = rng.uniform(0.0, 2.0 * math.pi)
    noise = 0.0
    for bar in bars:
        t = int(bar[0])
        if (t - BASE_TIME_MS) % FUNDING_INTERVAL_MS != 0:
            continue
        k = len(rates)
        noise = 0.55 * noise + rng.gauss(0.0, 0.00004)
        rate = (
            0.0001
            + 0.00005 * math.sin(2.0 * math.pi * k / 24.0 + phase)
            + noise
        )
        # Occasional negative-fear settlements.
        if rng.random() < 0.07:
            rate -= rng.uniform(0.00018, 0.00045)
        # Occasional crowded-long spikes.
        if rng.random() < 0.04:
            rate += rng.uniform(0.00012, 0.0004)
        rate = max(-0.0015, min(0.0025, rate))
        timestamps.append(t)
        rates.append(rate)
    if not rates:
        return []
    # Center each dataset on the realistic +1 bp/8h mean while preserving the
    # occasional negative and spike excursions.
    offset = 0.0001 - (sum(rates) / len(rates))
    events = [
        [t, round(max(-0.002, min(0.003, r + offset)), 8)]
        for t, r in zip(timestamps, rates)
    ]
    return events


def generate_basis(
    symbol: str, timeframe: str, bars: list[list[Any]], seed: int = DEFAULT_SEED
) -> list[list[Any]] | None:
    """Generate mean-reverting perp basis in bps for 1h and 4h datasets."""
    if timeframe not in ("1h", "4h"):
        return None
    meta = SYMBOL_META[symbol]
    rng = _rng(seed, f"{symbol}:{timeframe}:basis")
    mu = float(meta["basis_mu"]) * (1.1 if timeframe == "4h" else 1.0)
    events: list[list[Any]] = []
    bps = mu
    for idx, bar in enumerate(bars):
        target = mu + 1.3 * math.sin(idx * 0.045) + rng.gauss(0.0, 0.5)
        bps = bps + 0.15 * (target - bps) + rng.gauss(0.0, 0.55)
        # Occasional negative basis dips (spot premium / stress).
        if rng.random() < 0.03:
            bps -= rng.uniform(7.0, 12.0)
        if rng.random() < 0.02:
            bps += rng.uniform(3.0, 7.0)
        bps = max(-15.0, min(30.0, bps))
        events.append([int(bar[0]), round(bps, 4)])
    return events


def generate_dataset(
    symbol: str, timeframe: str, seed: int = DEFAULT_SEED
) -> dict[str, Any]:
    """Build one complete dataset dictionary for the given symbol/timeframe."""
    if symbol not in SYMBOL_META:
        raise ValueError(f"unknown symbol: {symbol}")
    if timeframe not in TIMEFRAME_META:
        raise ValueError(f"unknown timeframe: {timeframe}")
    bars = generate_bars(symbol, timeframe, seed)
    funding = generate_funding(symbol, timeframe, bars, seed)
    basis = generate_basis(symbol, timeframe, bars, seed)
    return {
        "dataset_id": f"{symbol}_{timeframe}",
        "symbol": symbol,
        "timeframe": timeframe,
        "source": "fixture",
        "start": bars[0][0],
        "end": bars[-1][0],
        "bars": bars,
        "funding": funding,
        "basis_bps": basis,
    }


def generate_all(
    out_dir: str | Path = "data/fixtures",
    js_path: str | Path = "web/data/sample_market_data.js",
    seed: int = DEFAULT_SEED,
    verbose: bool = False,
) -> dict[str, dict[str, Any]]:
    """Generate all 12 datasets and write JSON files plus the JS bundle."""
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    js_file = Path(js_path)
    js_file.parent.mkdir(parents=True, exist_ok=True)

    datasets: dict[str, dict[str, Any]] = {}
    for symbol in SYMBOLS:
        for timeframe in TIMEFRAMES:
            dataset = generate_dataset(symbol, timeframe, seed)
            dataset_id = dataset["dataset_id"]
            datasets[dataset_id] = dataset
            target = out_path / f"{dataset_id}.json"
            payload = json.dumps(
                dataset, ensure_ascii=False, separators=(",", ":"), allow_nan=False
            )
            target.write_text(payload + "\n", encoding="utf-8", newline="\n")
            if verbose:
                funding_count = len(dataset["funding"]) if dataset["funding"] else 0
                basis_count = len(dataset["basis_bps"]) if dataset["basis_bps"] else 0
                print(
                    f"[fixture] wrote {dataset_id}: {len(dataset['bars'])} bars, "
                    f"funding={funding_count}, basis={basis_count} -> {target}"
                )

    bundle = {
        "schema_version": "1.0",
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "datasets": datasets,
    }
    js_payload = (
        "window.QUANT_ATELIER_SAMPLE = "
        + json.dumps(bundle, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        + ";\n"
    )
    js_file.write_text(js_payload, encoding="utf-8", newline="\n")
    if verbose:
        print(f"[fixture] wrote JS bundle with {len(datasets)} datasets -> {js_file}")
    return datasets


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="quantatelier-fixture",
        description="Generate deterministic QuantAtelier market-data fixtures.",
    )
    parser.add_argument(
        "--out",
        default="data/fixtures",
        help="Output directory for per-dataset JSON files (default: data/fixtures)",
    )
    parser.add_argument(
        "--js",
        default="web/data/sample_market_data.js",
        help="Output path for the offline JS bundle",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_SEED,
        help=f"Deterministic seed (default: {DEFAULT_SEED})",
    )
    args = parser.parse_args(argv)

    print(f"[fixture] generating 12 datasets with seed={args.seed}")
    datasets = generate_all(args.out, args.js, args.seed, verbose=True)
    total_bars = sum(len(ds["bars"]) for ds in datasets.values())
    print(f"[fixture] done: {len(datasets)} datasets, {total_bars} total bars")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
