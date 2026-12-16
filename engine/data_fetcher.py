"""Public market-data fetcher with proxy inheritance, retries, and caching.

Implements the data-access side of Docs/CONTRACT.md §1 and §10:
- Binance REST ``/api/v3/klines`` + ``/fapi/v1/fundingRate`` primaries.
- OKX public ``/api/v5/market/candles`` + funding-rate history fallback.
- Deterministic fixture source (no network).
- Automatic proxy inheritance from ``http_proxy`` / ``https_proxy`` / ``ALL_PROXY``.
- Rate-limit aware retries with exponential backoff.
- UTC timestamp alignment, missing-bar detection, and compact JSON caching to
  ``data/cache/<dataset_id>.json``.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

USER_AGENT = "QuantAtelier/0.1.0 (local research engine)"
DEFAULT_TIMEOUT = 10.0
MAX_ATTEMPTS = 4
MAX_LIMIT = 10_000

TIMEFRAME_MS: dict[str, int] = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "4h": 4 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
}
SUPPORTED_SOURCES: tuple[str, ...] = ("fixture", "binance", "okx")
FUNDED_TIMEFRAMES: tuple[str, ...] = ("1h", "4h")
_SYMBOL_RE = re.compile(r"^[A-Z0-9]{4,20}$")
_DATASET_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")

BINANCE_KLINES_URL = "https://api.binance.com/api/v3/klines"
BINANCE_FUNDING_URL = "https://fapi.binance.com/fapi/v1/fundingRate"
OKX_CANDLES_URL = "https://www.okx.com/api/v5/market/candles"
OKX_FUNDING_URL = "https://www.okx.com/api/v5/public/funding-rate-history"


class UpstreamError(RuntimeError):
    """Raised when a public data upstream is unreachable or returns bad data."""


# ---------------------------------------------------------------------------
# Validation and HTTP plumbing
# ---------------------------------------------------------------------------


def _normalize_symbol(symbol: Any) -> str:
    if not isinstance(symbol, str):
        raise ValueError("symbol must be a string")
    normalized = symbol.strip().upper()
    if not _SYMBOL_RE.match(normalized):
        raise ValueError(f"invalid symbol: {symbol!r}")
    return normalized


def _validate_timeframe(timeframe: Any) -> str:
    if not isinstance(timeframe, str) or timeframe not in TIMEFRAME_MS:
        raise ValueError(
            "unsupported timeframe: expected one of "
            + ", ".join(TIMEFRAME_MS.keys())
        )
    return timeframe


def _validate_source(source: Any) -> str:
    if not isinstance(source, str) or source not in SUPPORTED_SOURCES:
        raise ValueError(
            "unsupported source: expected one of " + ", ".join(SUPPORTED_SOURCES)
        )
    return source


def _validate_limit(limit: Any) -> int:
    if isinstance(limit, bool):
        raise ValueError("limit must be an integer")
    if isinstance(limit, float) and limit.is_integer():
        limit = int(limit)
    if not isinstance(limit, int):
        raise ValueError("limit must be an integer")
    if limit < 1 or limit > MAX_LIMIT:
        raise ValueError(f"limit must be between 1 and {MAX_LIMIT}")
    return limit


def _build_opener() -> urllib.request.OpenerDirector:
    """Build an opener that inherits shell proxy env vars automatically."""
    proxies = urllib.request.getproxies()
    all_proxy = os.environ.get("ALL_PROXY") or os.environ.get("all_proxy")
    if all_proxy:
        proxies.setdefault("http", all_proxy)
        proxies.setdefault("https", all_proxy)
    handler = urllib.request.ProxyHandler(proxies)
    opener = urllib.request.build_opener(handler)
    opener.addheaders = [
        ("User-Agent", USER_AGENT),
        ("Accept", "application/json"),
    ]
    return opener


def _retry_after_seconds(value: str | None) -> float | None:
    if not value:
        return None
    try:
        seconds = float(value.strip())
        return max(0.0, seconds)
    except (TypeError, ValueError):
        return None


def _backoff_seconds(attempt: int) -> float:
    return min(8.0, 0.5 * (2 ** attempt))


def _http_get_json(url: str, params: dict[str, Any] | None = None) -> Any:
    """GET a URL and parse JSON with retry/backoff and rate-limit awareness."""
    full_url = url
    if params:
        clean = {k: v for k, v in params.items() if v is not None}
        if clean:
            query = urllib.parse.urlencode(clean)
            full_url = f"{url}?{query}"

    request = urllib.request.Request(full_url, method="GET")
    opener = _build_opener()
    last_error = f"failed to fetch {full_url}"

    for attempt in range(MAX_ATTEMPTS):
        try:
            with opener.open(request, timeout=DEFAULT_TIMEOUT) as response:
                raw = response.read()
            try:
                return json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise UpstreamError(
                    f"invalid JSON from upstream {url}: {exc}"
                ) from exc
        except urllib.error.HTTPError as exc:
            status = int(exc.code)
            body = ""
            try:
                body = exc.read().decode("utf-8", "replace")[:300].strip()
            except Exception:  # pragma: no cover - defensive body read
                body = ""
            detail = f"HTTP {status} from upstream {url}"
            if body:
                detail += f": {body}"
            last_error = detail
            retryable = status in (408, 418, 425, 429) or 500 <= status < 600
            if retryable and attempt < MAX_ATTEMPTS - 1:
                retry_after = _retry_after_seconds(
                    exc.headers.get("Retry-After") if exc.headers else None
                )
                delay = (
                    retry_after
                    if retry_after is not None
                    else _backoff_seconds(attempt)
                )
                time.sleep(min(delay, 15.0))
                continue
            raise UpstreamError(detail) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            last_error = f"network error calling {url}: {reason}"
            if attempt < MAX_ATTEMPTS - 1:
                time.sleep(_backoff_seconds(attempt))
                continue
            raise UpstreamError(last_error) from exc

    raise UpstreamError(last_error)


# ---------------------------------------------------------------------------
# Normalization / gap detection
# ---------------------------------------------------------------------------


def _align_timestamp(timestamp_ms: int, timeframe: str) -> int:
    bar_ms = TIMEFRAME_MS[timeframe]
    return (int(timestamp_ms) // bar_ms) * bar_ms


def _normalize_bars(
    raw_bars: list[list[Any]], timeframe: str, limit: int | None = None
) -> list[list[Any]]:
    """Align timestamps to UTC boundaries, sort, dedupe, and compact."""
    bar_ms = TIMEFRAME_MS[timeframe]
    by_time: dict[int, list[Any]] = {}
    for row in raw_bars:
        if not isinstance(row, (list, tuple)) or len(row) < 6:
            continue
        try:
            t = _align_timestamp(int(row[0]), timeframe)
            o = float(row[1])
            h = float(row[2])
            low = float(row[3])
            c = float(row[4])
            v = float(row[5])
        except (TypeError, ValueError):
            continue
        if not all(math.isfinite(x) for x in (o, h, low, c, v)):
            continue
        by_time[t] = [
            t,
            round(o, 10),
            round(h, 10),
            round(low, 10),
            round(c, 10),
            round(v, 10),
        ]
    ordered = [by_time[t] for t in sorted(by_time)]
    if limit is not None and len(ordered) > limit:
        ordered = ordered[-limit:]
    return ordered


def detect_missing_bars(
    bars: list[list[Any]], timeframe: str
) -> list[dict[str, Any]]:
    """Return gaps between consecutive bars (more than one interval apart)."""
    _validate_timeframe(timeframe)
    bar_ms = TIMEFRAME_MS[timeframe]
    gaps: list[dict[str, Any]] = []
    if not isinstance(bars, list) or len(bars) < 2:
        return gaps
    for i in range(1, len(bars)):
        try:
            prev_t = int(bars[i - 1][0])
            cur_t = int(bars[i][0])
        except (TypeError, ValueError, IndexError):
            continue
        diff = cur_t - prev_t
        if diff > bar_ms:
            missing = diff // bar_ms - 1
            if missing > 0:
                gaps.append(
                    {
                        "after": prev_t,
                        "before": cur_t,
                        "missing_bars": int(missing),
                        "from": prev_t + bar_ms,
                        "to": cur_t - bar_ms,
                    }
                )
    return gaps


def gap_report(bars: list[list[Any]], timeframe: str) -> dict[str, Any]:
    """Summarize missing bars for logging / diagnostics."""
    gaps = detect_missing_bars(bars, timeframe)
    return {
        "has_gaps": bool(gaps),
        "missing_bars": sum(g["missing_bars"] for g in gaps),
        "gaps": gaps,
    }


# ---------------------------------------------------------------------------
# Fixture loading (no network)
# ---------------------------------------------------------------------------


def _fixture_path(symbol: str, timeframe: str, data_dir: str | Path) -> Path:
    return Path(data_dir) / "fixtures" / f"{symbol}_{timeframe}.json"


def _load_fixture_dataset(
    symbol: str, timeframe: str, data_dir: str | Path = "data"
) -> dict[str, Any]:
    """Load a fixture dataset; generate deterministically if files are absent."""
    path = _fixture_path(symbol, timeframe, data_dir)
    if path.is_file():
        try:
            with path.open("r", encoding="utf-8") as handle:
                payload = json.load(handle)
            if isinstance(payload, dict) and isinstance(payload.get("bars"), list):
                return payload
        except (OSError, json.JSONDecodeError):
            pass
    # Lazy import avoids any import cycle concerns.
    from engine.fixture import generate_dataset

    return generate_dataset(symbol, timeframe)


def _slice_dataset(dataset: dict[str, Any], limit: int) -> dict[str, Any]:
    """Return the most recent ``limit`` bars with aligned funding/basis."""
    bars = dataset.get("bars") or []
    if limit >= len(bars):
        return dict(dataset)
    timeframe = str(dataset.get("timeframe", "1h"))
    bar_ms = TIMEFRAME_MS.get(timeframe, 3_600_000)
    kept = bars[-limit:]
    first_t = kept[0][0]
    last_t = kept[-1][0]
    funding = dataset.get("funding")
    if isinstance(funding, list):
        funding = [
            event
            for event in funding
            if isinstance(event, (list, tuple))
            and len(event) >= 2
            and first_t <= event[0] <= last_t + bar_ms
        ]
    basis = dataset.get("basis_bps")
    if isinstance(basis, list):
        kept_times = {bar[0] for bar in kept}
        basis = [
            item
            for item in basis
            if isinstance(item, (list, tuple))
            and len(item) >= 2
            and item[0] in kept_times
        ]
    sliced = dict(dataset)
    sliced["bars"] = kept
    sliced["start"] = first_t
    sliced["end"] = last_t
    sliced["funding"] = funding
    sliced["basis_bps"] = basis
    return sliced


# ---------------------------------------------------------------------------
# Binance public endpoints
# ---------------------------------------------------------------------------


def _fetch_binance_klines(symbol: str, timeframe: str, limit: int) -> list[list[Any]]:
    collected: list[list[Any]] = []
    end_time: int | None = None
    while len(collected) < limit:
        remaining = limit - len(collected)
        params: dict[str, Any] = {
            "symbol": symbol,
            "interval": timeframe,
            "limit": min(1000, remaining),
        }
        if end_time is not None:
            params["endTime"] = end_time
        payload = _http_get_json(BINANCE_KLINES_URL, params)
        if not isinstance(payload, list):
            raise UpstreamError("Binance klines returned a non-list payload")
        if not payload:
            break
        batch: list[list[Any]] = []
        for row in payload:
            if isinstance(row, (list, tuple)) and len(row) >= 6:
                batch.append(
                    [
                        int(row[0]),
                        float(row[1]),
                        float(row[2]),
                        float(row[3]),
                        float(row[4]),
                        float(row[5]),
                    ]
                )
        if not batch:
            break
        collected = batch + collected
        if len(batch) < int(params["limit"]):
            break
        oldest = min(int(item[0]) for item in batch)
        next_end = oldest - 1
        if end_time is not None and next_end >= end_time:
            break
        end_time = next_end
        if end_time <= 0:
            break
    normalized = _normalize_bars(collected, timeframe, limit)
    return normalized


def _fetch_binance_funding(
    symbol: str, start: int | None, end: int | None
) -> list[list[Any]]:
    collected: dict[int, float] = {}
    cursor = int(start) if start is not None else None
    for _ in range(40):
        params: dict[str, Any] = {"symbol": symbol, "limit": 1000}
        if cursor is not None:
            params["startTime"] = cursor
        if end is not None:
            params["endTime"] = int(end)
        payload = _http_get_json(BINANCE_FUNDING_URL, params)
        if not isinstance(payload, list):
            raise UpstreamError("Binance funding returned a non-list payload")
        if not payload:
            break
        max_time: int | None = None
        for row in payload:
            if not isinstance(row, dict):
                continue
            try:
                t = int(row.get("fundingTime"))
                rate = float(row.get("fundingRate"))
            except (TypeError, ValueError):
                continue
            if not math.isfinite(rate):
                continue
            collected[t] = round(rate, 10)
            if max_time is None or t > max_time:
                max_time = t
        if len(payload) < 1000 or max_time is None:
            break
        next_cursor = max_time + 1
        if end is not None and next_cursor > end:
            break
        if cursor is not None and next_cursor <= cursor:
            break
        cursor = next_cursor
    events = [[t, collected[t]] for t in sorted(collected)]
    if start is not None:
        events = [event for event in events if event[0] >= start]
    if end is not None:
        events = [event for event in events if event[0] <= end]
    return events


# ---------------------------------------------------------------------------
# OKX public endpoints
# ---------------------------------------------------------------------------


def _okx_spot_inst(symbol: str) -> str:
    if symbol.endswith("USDT"):
        return f"{symbol[:-4]}-USDT"
    return symbol


def _okx_swap_inst(symbol: str) -> str:
    if symbol.endswith("USDT"):
        return f"{symbol[:-4]}-USDT-SWAP"
    return f"{symbol}-SWAP"


def _fetch_okx_klines(symbol: str, timeframe: str, limit: int) -> list[list[Any]]:
    bar_map = {"15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D"}
    inst_id = _okx_spot_inst(symbol)
    bar = bar_map[timeframe]
    collected: list[list[Any]] = []
    after: int | None = None
    for _ in range(50):
        remaining = limit - len(collected)
        if remaining <= 0:
            break
        params: dict[str, Any] = {
            "instId": inst_id,
            "bar": bar,
            "limit": min(300, remaining),
        }
        if after is not None:
            params["after"] = str(after)
        payload = _http_get_json(OKX_CANDLES_URL, params)
        if not isinstance(payload, dict):
            raise UpstreamError("OKX candles returned an unexpected payload")
        if str(payload.get("code", "0")) != "0":
            raise UpstreamError(
                f"OKX candles error code {payload.get('code')}: {payload.get('msg', '')}"
            )
        rows = payload.get("data") or []
        if not isinstance(rows, list) or not rows:
            break
        batch: list[list[Any]] = []
        oldest: int | None = None
        for row in rows:
            if not isinstance(row, (list, tuple)) or len(row) < 6:
                continue
            try:
                t = int(row[0])
                batch.append(
                    [
                        t,
                        float(row[1]),
                        float(row[2]),
                        float(row[3]),
                        float(row[4]),
                        float(row[5]),
                    ]
                )
                if oldest is None or t < oldest:
                    oldest = t
            except (TypeError, ValueError):
                continue
        if not batch:
            break
        batch.reverse()  # OKX returns newest first
        collected = batch + collected
        if len(batch) < int(params["limit"]) or oldest is None:
            break
        if after is not None and oldest >= after:
            break
        after = oldest - 1
        if after <= 0:
            break
    return _normalize_bars(collected, timeframe, limit)


def _fetch_okx_funding(
    symbol: str, start: int | None, end: int | None
) -> list[list[Any]]:
    inst_id = _okx_swap_inst(symbol)
    collected: dict[int, float] = {}
    after: int | None = None
    for _ in range(40):
        params: dict[str, Any] = {"instId": inst_id, "limit": 100}
        if after is not None:
            params["after"] = str(after)
        payload = _http_get_json(OKX_FUNDING_URL, params)
        if not isinstance(payload, dict):
            raise UpstreamError("OKX funding returned an unexpected payload")
        if str(payload.get("code", "0")) != "0":
            raise UpstreamError(
                f"OKX funding error code {payload.get('code')}: {payload.get('msg', '')}"
            )
        rows = payload.get("data") or []
        if not isinstance(rows, list) or not rows:
            break
        oldest: int | None = None
        for row in rows:
            if not isinstance(row, dict):
                continue
            try:
                t = int(row.get("fundingTime"))
                rate = float(row.get("fundingRate"))
            except (TypeError, ValueError):
                continue
            if not math.isfinite(rate):
                continue
            collected[t] = round(rate, 10)
            if oldest is None or t < oldest:
                oldest = t
        if len(rows) < 100 or oldest is None:
            break
        if start is not None and oldest <= start:
            break
        after = oldest - 1
        if after <= 0:
            break
    events = [[t, collected[t]] for t in sorted(collected)]
    if start is not None:
        events = [event for event in events if event[0] >= start]
    if end is not None:
        events = [event for event in events if event[0] <= end]
    return events


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def fetch_klines(
    symbol: str,
    timeframe: str,
    limit: int = 500,
    source: str = "binance",
    data_dir: str | Path = "data",
) -> list[list[Any]]:
    """Fetch normalized OHLCV bars ``[t, o, h, l, c, v]`` ascending by UTC time."""
    sym = _normalize_symbol(symbol)
    tf = _validate_timeframe(timeframe)
    count = _validate_limit(limit)
    src = _validate_source(source)

    if src == "fixture":
        dataset = _load_fixture_dataset(sym, tf, data_dir)
        sliced = _slice_dataset(dataset, count)
        return sliced.get("bars") or []

    if src == "binance":
        bars = _fetch_binance_klines(sym, tf, count)
    else:
        bars = _fetch_okx_klines(sym, tf, count)
    if not bars:
        raise UpstreamError(
            f"no klines returned for {sym} {tf} from {src}"
        )
    return bars


def fetch_funding(
    symbol: str,
    start: int | None,
    end: int | None,
    source: str = "binance",
    timeframe: str = "1h",
    data_dir: str | Path = "data",
) -> list[list[Any]]:
    """Fetch 8h funding settlements ``[t, rate]`` between start and end (ms)."""
    sym = _normalize_symbol(symbol)
    tf = _validate_timeframe(timeframe)
    src = _validate_source(source)
    start_i = int(start) if start is not None else None
    end_i = int(end) if end is not None else None
    if start_i is not None and end_i is not None and end_i < start_i:
        raise ValueError("end must be greater than or equal to start")

    if src == "fixture":
        dataset = _load_fixture_dataset(sym, tf, data_dir)
        funding = dataset.get("funding")
        if not isinstance(funding, list):
            return []
        events = [
            [int(item[0]), float(item[1])]
            for item in funding
            if isinstance(item, (list, tuple)) and len(item) >= 2
        ]
        if start_i is not None:
            events = [event for event in events if event[0] >= start_i]
        if end_i is not None:
            events = [event for event in events if event[0] <= end_i]
        return sorted(events, key=lambda event: event[0])

    if src == "binance":
        return _fetch_binance_funding(sym, start_i, end_i)
    return _fetch_okx_funding(sym, start_i, end_i)


def load_dataset(
    dataset_id: str, data_dir: str | Path = "data"
) -> dict[str, Any] | None:
    """Load a dataset JSON, searching ``data/fixtures`` then ``data/cache``."""
    if not isinstance(dataset_id, str) or not _DATASET_ID_RE.match(dataset_id):
        return None
    base = Path(data_dir)
    for subdir in ("fixtures", "cache"):
        path = base / subdir / f"{dataset_id}.json"
        if not path.is_file():
            continue
        try:
            with path.open("r", encoding="utf-8") as handle:
                payload = json.load(handle)
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict):
            return payload
    return None


def list_datasets(data_dir: str | Path = "data") -> list[dict[str, Any]]:
    """List compact dataset summaries, preferring fixtures over cache duplicates."""
    base = Path(data_dir)
    summaries: dict[str, dict[str, Any]] = {}
    for subdir in ("fixtures", "cache"):
        directory = base / subdir
        if not directory.is_dir():
            continue
        for path in sorted(directory.glob("*.json")):
            fallback_id = path.stem
            if fallback_id in summaries:
                continue
            try:
                with path.open("r", encoding="utf-8") as handle:
                    payload = json.load(handle)
            except (OSError, json.JSONDecodeError):
                continue
            if not isinstance(payload, dict):
                continue
            bars = payload.get("bars")
            bars_list = bars if isinstance(bars, list) else []
            dataset_id = payload.get("dataset_id") or fallback_id
            if dataset_id in summaries:
                continue
            start = payload.get("start")
            end = payload.get("end")
            if start is None and bars_list:
                start = bars_list[0][0]
            if end is None and bars_list:
                end = bars_list[-1][0]
            funding = payload.get("funding")
            summaries[dataset_id] = {
                "dataset_id": dataset_id,
                "symbol": payload.get("symbol", ""),
                "timeframe": payload.get("timeframe", ""),
                "start": start,
                "end": end,
                "bars": len(bars_list),
                "has_funding": bool(funding),
                "source": payload.get("source", "unknown"),
            }
    return [summaries[key] for key in sorted(summaries)]


def _write_cache(dataset: dict[str, Any], data_dir: str | Path) -> Path:
    cache_dir = Path(data_dir) / "cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / f"{dataset['dataset_id']}.json"
    payload = json.dumps(
        dataset, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    )
    target.write_text(payload + "\n", encoding="utf-8", newline="\n")
    return target


def fetch_and_cache(
    symbol: str,
    timeframe: str,
    limit: int = 500,
    source: str = "binance",
    data_dir: str | Path = "data",
) -> dict[str, Any]:
    """Fetch/build a dataset and store it compactly under ``data/cache``."""
    sym = _normalize_symbol(symbol)
    tf = _validate_timeframe(timeframe)
    count = _validate_limit(limit)
    src = _validate_source(source)
    dataset_id = f"{sym}_{tf}"

    if src == "fixture":
        full = _load_fixture_dataset(sym, tf, data_dir)
        dataset = _slice_dataset(full, count)
        dataset["dataset_id"] = dataset_id
        dataset["symbol"] = sym
        dataset["timeframe"] = tf
        dataset["source"] = "fixture"
        dataset["bars"] = _normalize_bars(dataset.get("bars") or [], tf, count)
        if dataset["bars"]:
            dataset["start"] = dataset["bars"][0][0]
            dataset["end"] = dataset["bars"][-1][0]
    else:
        bars = fetch_klines(sym, tf, count, src, data_dir=data_dir)
        if not bars:
            raise UpstreamError(f"no klines returned for {sym} {tf} from {src}")
        start = bars[0][0]
        end = bars[-1][0]
        bar_ms = TIMEFRAME_MS[tf]
        funding: list[list[Any]] | None = None
        if tf in FUNDED_TIMEFRAMES:
            funding_events = fetch_funding(
                sym,
                start,
                end + bar_ms - 1,
                src,
                timeframe=tf,
                data_dir=data_dir,
            )
            funding = funding_events or None
        dataset = {
            "dataset_id": dataset_id,
            "symbol": sym,
            "timeframe": tf,
            "source": src,
            "start": start,
            "end": end,
            "bars": bars,
            "funding": funding,
            "basis_bps": None,
        }

    report = gap_report(dataset.get("bars") or [], tf)
    if report["has_gaps"]:
        print(
            f"[fetch] warning: {dataset_id} has {report['missing_bars']} missing bars "
            f"across {len(report['gaps'])} gap(s)",
            file=sys.stderr,
        )
    _write_cache(dataset, data_dir)
    return dataset


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="quantatelier-fetch",
        description="Fetch public market data and cache it locally.",
    )
    parser.add_argument("--symbol", default="BTCUSDT", help="Trading symbol")
    parser.add_argument(
        "--timeframe",
        default="1h",
        choices=sorted(TIMEFRAME_MS.keys()),
        help="Bar timeframe",
    )
    parser.add_argument("--limit", type=int, default=500, help="Number of bars")
    parser.add_argument(
        "--source",
        default="binance",
        choices=list(SUPPORTED_SOURCES),
        help="Data source",
    )
    parser.add_argument(
        "--data-dir",
        default="data",
        help="Data root containing fixtures/ and cache/ (default: data)",
    )
    args = parser.parse_args(argv)

    try:
        dataset = fetch_and_cache(
            args.symbol, args.timeframe, args.limit, args.source, args.data_dir
        )
    except (ValueError, UpstreamError) as exc:
        print(f"[fetch] error: {exc}", file=sys.stderr)
        return 1

    report = gap_report(dataset["bars"], args.timeframe)
    cache_path = Path(args.data_dir) / "cache" / f"{dataset['dataset_id']}.json"
    print(
        f"[fetch] source={dataset['source']} symbol={dataset['symbol']} "
        f"timeframe={dataset['timeframe']} bars={len(dataset['bars'])} "
        f"start={dataset['start']} end={dataset['end']} -> {cache_path}"
    )
    if report["has_gaps"]:
        print(
            f"[fetch] gaps={len(report['gaps'])} missing_bars={report['missing_bars']}"
        )
    else:
        print("[fetch] gaps=0 (contiguous UTC bars)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
