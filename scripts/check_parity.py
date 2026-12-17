#!/usr/bin/env python3
"""Cross-platform Python <-> JS simulator parity check.

Port of ``scripts/check_parity.sh`` that runs on Windows, macOS, and Linux
without Bash/WSL.  Covers Docs/CONTRACT.md sections 3-7, including the
section 4.5 OOS split.  Exits non-zero if any case mismatches beyond 2e-4
relative or absolute.
"""

from __future__ import annotations

import json
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from engine.fixture import generate_dataset  # noqa: E402
from engine.simulator import simulate  # noqa: E402

TOL = 2e-4
BAR_MS = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "4h": 4 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
}
BASE_TS = 1_704_067_200_000

NODE_RUNNER = r"""import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, casesPath, outPath] = process.argv.slice(2);
const moduleUrl = pathToFileURL(path.join(root, 'web', 'js', 'simulator.js')).href;
const { simulate } = await import(moduleUrl);
const payload = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
const datasets = payload.datasets;
const results = [];
for (const testCase of payload.cases) {
  const dataset = datasets[testCase.dataset_id];
  try {
    const result = simulate(dataset, testCase.request);
    results.push({ name: testCase.name, ok: true, result });
  } catch (err) {
    results.push({
      name: testCase.name,
      ok: false,
      error_type: err && err.code ? err.code : (err && err.name) || 'Error',
      message: String(err && err.message ? err.message : err),
    });
  }
}
fs.writeFileSync(outPath, JSON.stringify(results));
console.log(`[parity] node cases executed: ${results.length}`);
"""


def load_fixture(symbol: str, timeframe: str) -> dict[str, Any]:
    path = REPO_ROOT / "data" / "fixtures" / f"{symbol}_{timeframe}.json"
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    return generate_dataset(symbol, timeframe)


def make_bars(
    rows: list[Any], timeframe: str = "1h", start: int = BASE_TS
) -> list[list[Any]]:
    step = BAR_MS[timeframe]
    bars: list[list[Any]] = []
    for i, row in enumerate(rows):
        if len(row) == 2:
            o, c = float(row[0]), float(row[1])
            h = max(o, c) * 1.001
            low = min(o, c) * 0.999
            v = 1000.0
        else:
            o, h, low, c, v = [float(x) for x in row[:5]]
        bars.append([start + i * step, o, h, low, c, v])
    return bars


def make_dataset(
    ds_id: str,
    bars: list[list[Any]],
    *,
    symbol: str = "TESTUSDT",
    timeframe: str = "1h",
    funding: Any = None,
    basis_bps: Any = None,
) -> dict[str, Any]:
    return {
        "dataset_id": ds_id,
        "symbol": symbol,
        "timeframe": timeframe,
        "source": "parity",
        "start": bars[0][0] if bars else 0,
        "end": bars[-1][0] if bars else 0,
        "bars": bars,
        "funding": funding,
        "basis_bps": basis_bps,
    }


def request(
    dataset_id: str,
    strategy: str,
    params: Any = None,
    *,
    initial_capital: int | float = 10000,
    fee_bps: int | float | str = 10,
    slippage_bps: int | float = 5,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "strategy": strategy,
        "dataset_id": dataset_id,
        "initial_capital": initial_capital,
        "fee_bps": fee_bps,
        "slippage_bps": slippage_bps,
    }
    if params is not None:
        payload["params"] = params
    return payload


def build_payload() -> dict[str, Any]:
    """Build the deterministic 36-case parity payload shared by both runtimes."""
    datasets: dict[str, Any] = {}
    for symbol, timeframe in [
        ("BTCUSDT", "15m"),
        ("BTCUSDT", "1h"),
        ("BTCUSDT", "1d"),
        ("ETHUSDT", "1h"),
        ("ETHUSDT", "4h"),
        ("ETHUSDT", "1d"),
        ("SOLUSDT", "4h"),
        ("SOLUSDT", "15m"),
    ]:
        ds = load_fixture(symbol, timeframe)
        datasets[ds["dataset_id"]] = ds

    cases: list[dict[str, Any]] = []

    def add_case(
        name: str,
        group: str,
        dataset_id: str,
        req: Any,
        expect: str | None = None,
    ) -> None:
        entry: dict[str, Any] = {
            "name": name,
            "group": group,
            "dataset_id": dataset_id,
            "request": req,
        }
        if expect is not None:
            entry["expect"] = expect
        cases.append(entry)

    # (a) 16 main configs: all 4 strategies across 15m/1h/4h/1d, varied params.
    main_specs = [
        ("dca_15m", "BTCUSDT_15m", "dca",
         {"interval_bars": 8, "amount_per_buy": 250}, 50000, 5, 2),
        ("dca_1h", "ETHUSDT_1h", "dca",
         {"interval_bars": 24, "amount_per_buy": 500}, 25000, 10, 5),
        ("dca_4h", "SOLUSDT_4h", "dca",
         {"interval_bars": 3, "amount_per_buy": 1000}, 15000, 0, 0),
        ("dca_1d", "BTCUSDT_1d", "dca",
         {"interval_bars": 2, "amount_per_buy": 100}, 100000, 25, 10),
        ("dual_ma_15m", "BTCUSDT_15m", "dual_ma",
         {"fast": 5, "slow": 20, "cooldown_bars": 3}, 20000, 10, 5),
        ("dual_ma_1h", "ETHUSDT_1h", "dual_ma",
         {"fast": 10, "slow": 30, "cooldown_bars": 5}, 50000, 5, 1),
        ("dual_ma_4h", "SOLUSDT_4h", "dual_ma",
         {"fast": 4, "slow": 12, "cooldown_bars": 0}, 10000, 0, 0),
        ("dual_ma_1d", "BTCUSDT_1d", "dual_ma",
         {"fast": 3, "slow": 10, "cooldown_bars": 2}, 30000, 20, 8),
        ("bollinger_15m", "SOLUSDT_15m", "bollinger",
         {"window": 20, "std_mult": 2.5, "stop_loss_pct": 8}, 20000, 8, 4),
        ("bollinger_1h", "BTCUSDT_1h", "bollinger",
         {"window": 30, "std_mult": 1.5, "stop_loss_pct": 0}, 50000, 10, 5),
        ("bollinger_4h", "ETHUSDT_4h", "bollinger",
         {"window": 10, "std_mult": 3.0, "stop_loss_pct": 5}, 12000, 0, 2),
        ("bollinger_1d", "ETHUSDT_1d", "bollinger",
         {"window": 14, "std_mult": 2.0, "stop_loss_pct": 10}, 80000, 15, 6),
        ("funding_arb_15m", "BTCUSDT_15m", "funding_arb",
         {"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True},
         20000, 10, 5),
        ("funding_arb_1h", "BTCUSDT_1h", "funding_arb",
         {"perp_leverage": 3.0, "funding_shift": 0.0001, "exit_at_end": True},
         50000, 5, 2),
        ("funding_arb_4h", "SOLUSDT_4h", "funding_arb",
         {"perp_leverage": 6.0, "funding_shift": -0.0002, "exit_at_end": False},
         10000, 20, 5),
        ("funding_arb_1h_eth", "ETHUSDT_1h", "funding_arb",
         {"perp_leverage": 4.0, "funding_shift": 0.0, "exit_at_end": True},
         30000, 0, 0),
    ]
    for name, ds_id, strategy, params, cap, fee, slip in main_specs:
        add_case(
            f"main_{name}",
            "main",
            ds_id,
            request(ds_id, strategy, params, initial_capital=cap,
                    fee_bps=fee, slippage_bps=slip),
        )

    # (b) Edge cases: 1-bar funding_arb, non-positive bar-1 entry, string basis keys.
    one_bar = make_dataset(
        "EDGE_ONE_BAR",
        [[BASE_TS, 100.0, 100.0, 100.0, 100.0, 1000.0]],
        funding=[[BASE_TS, 0.0001]],
        basis_bps=[[BASE_TS, 0.0]],
    )
    datasets["EDGE_ONE_BAR"] = one_bar
    add_case(
        "edge_one_bar_funding_arb",
        "edge",
        "EDGE_ONE_BAR",
        request("EDGE_ONE_BAR", "funding_arb",
                {"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True}),
    )

    bad_price_bars = make_bars(
        [
            (100.0, 100.0),
            (0.0, 100.0),
            (100.0, 100.0),
        ]
    )
    bad_price = make_dataset(
        "EDGE_BAD_ENTRY",
        bad_price_bars,
        funding=[[bad_price_bars[2][0], 0.0002]],
        basis_bps=[[bar[0], 0.0] for bar in bad_price_bars],
    )
    datasets["EDGE_BAD_ENTRY"] = bad_price
    add_case(
        "edge_non_positive_bar1_entry_price",
        "edge",
        "EDGE_BAD_ENTRY",
        request("EDGE_BAD_ENTRY", "funding_arb",
                {"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True}),
    )

    basis_bars = make_bars([(100.0, 100.0) for _ in range(8)])
    string_basis = make_dataset(
        "EDGE_STRING_BASIS",
        basis_bars,
        funding=[[basis_bars[i][0], 0.0002] for i in (2, 5)],
        # Contract datasets use numeric timestamps; verify both sides treat
        # non-numeric string keys as missing basis (fallback to 0).
        basis_bps=[[str(bar[0]), 7.5] for bar in basis_bars],
    )
    datasets["EDGE_STRING_BASIS"] = string_basis
    add_case(
        "edge_string_basis_keys",
        "edge",
        "EDGE_STRING_BASIS",
        request("EDGE_STRING_BASIS", "funding_arb",
                {"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True}),
    )

    # (c) 11 validation cases: both sides must reject or accept identically.
    val_bars = make_bars(
        [(100.0 + i * 0.5, 100.5 + i * 0.5) for i in range(30)]
    )
    val_ds = make_dataset("VAL_DS", val_bars)
    datasets["VAL_DS"] = val_ds

    add_case(
        "val_01_unknown_strategy",
        "validation",
        "VAL_DS",
        request("VAL_DS", "martingale", {}),
        expect="reject",
    )
    add_case(
        "val_02_fee_bps_numeric_string",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dca", {}, fee_bps="10"),
        expect="reject",
    )
    add_case(
        "val_03_fractional_int_param",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dual_ma", {"fast": 20.5, "slow": 50}),
        expect="reject",
    )
    add_case(
        "val_04_fast_ge_slow",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dual_ma", {"fast": 10, "slow": 10}),
        expect="reject",
    )
    add_case(
        "val_05_bollinger_window_below_min",
        "validation",
        "VAL_DS",
        request("VAL_DS", "bollinger", {"window": 4}),
        expect="reject",
    )
    add_case(
        "val_06_funding_exit_at_end_string",
        "validation",
        "VAL_DS",
        request("VAL_DS", "funding_arb", {"exit_at_end": "yes"}),
        expect="reject",
    )
    add_case(
        "val_07_request_array",
        "validation",
        "VAL_DS",
        [],
        expect="reject",
    )
    add_case(
        "val_08_initial_capital_below_min",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dca", {}, initial_capital=99.99),
        expect="reject",
    )
    add_case(
        "val_09_split_ratio_out_of_range",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dual_ma", {"fast": 2, "slow": 3, "split_ratio": 0.95}),
        expect="reject",
    )
    add_case(
        "val_10_valid_dca_min_bounds",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dca", {"interval_bars": 1, "amount_per_buy": 1},
                initial_capital=100, fee_bps=0, slippage_bps=0),
        expect="accept",
    )
    add_case(
        "val_11_valid_dual_ma_split_bounds",
        "validation",
        "VAL_DS",
        request("VAL_DS", "dual_ma",
                {"fast": 2, "slow": 3, "cooldown_bars": 0, "split_ratio": 0.9}),
        expect="accept",
    )

    # (d) 6 OOS split cases (>= 6 required).
    add_case(
        "oos_dual_ma_split_0.5_1h",
        "oos",
        "BTCUSDT_1h",
        request("BTCUSDT_1h", "dual_ma",
                {"fast": 10, "slow": 30, "cooldown_bars": 1, "split_ratio": 0.5},
                initial_capital=20000, fee_bps=10, slippage_bps=5),
    )
    add_case(
        "oos_dual_ma_split_0.7_4h",
        "oos",
        "SOLUSDT_4h",
        request("SOLUSDT_4h", "dual_ma",
                {"fast": 4, "slow": 12, "cooldown_bars": 0, "split_ratio": 0.7},
                initial_capital=15000, fee_bps=5, slippage_bps=2),
    )
    add_case(
        "oos_dual_ma_split_0.8_1d",
        "oos",
        "BTCUSDT_1d",
        request("BTCUSDT_1d", "dual_ma",
                {"fast": 3, "slow": 10, "cooldown_bars": 2, "split_ratio": 0.8},
                initial_capital=30000, fee_bps=0, slippage_bps=0),
    )
    add_case(
        "oos_bollinger_split_0.6_1h",
        "oos",
        "ETHUSDT_1h",
        request("ETHUSDT_1h", "bollinger",
                {"window": 20, "std_mult": 2.0, "stop_loss_pct": 5,
                 "split_ratio": 0.6},
                initial_capital=25000, fee_bps=10, slippage_bps=5),
    )
    small_bars = make_bars(
        [(100.0, 100.0), (101.0, 102.0), (102.0, 103.0)]
    )
    small_ds = make_dataset("OOS_SMALL_SLICE", small_bars)
    datasets["OOS_SMALL_SLICE"] = small_ds
    add_case(
        "oos_insufficient_split_small_slice",
        "oos",
        "OOS_SMALL_SLICE",
        request("OOS_SMALL_SLICE", "dual_ma",
                {"fast": 2, "slow": 3, "cooldown_bars": 0, "split_ratio": 0.7},
                fee_bps=0, slippage_bps=0),
    )
    add_case(
        "oos_dca_split_ratio_ignored",
        "oos",
        "BTCUSDT_15m",
        request("BTCUSDT_15m", "dca",
                {"interval_bars": 4, "amount_per_buy": 500, "split_ratio": 0.5},
                initial_capital=10000, fee_bps=10, slippage_bps=5),
    )

    return {"datasets": datasets, "cases": cases}


def run_python_cases(payload: dict[str, Any]) -> list[dict[str, Any]]:
    datasets = payload["datasets"]
    results: list[dict[str, Any]] = []
    for case in payload["cases"]:
        dataset = datasets[case["dataset_id"]]
        try:
            result = simulate(dataset, case["request"])
            results.append({"name": case["name"], "ok": True, "result": result})
        except Exception as exc:  # noqa: BLE001 - verdict capture for parity
            results.append(
                {
                    "name": case["name"],
                    "ok": False,
                    "error_type": type(exc).__name__,
                    "message": str(exc),
                }
            )
    return results


def run_node_cases(
    node: str, root: Path, cases_path: Path, js_results_path: Path, runner_path: Path
) -> bool:
    runner_path.write_text(NODE_RUNNER, encoding="utf-8", newline="\n")
    try:
        completed = subprocess.run(
            [node, str(runner_path), str(root), str(cases_path), str(js_results_path)],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as exc:
        print(f"[parity] FAILED: cannot launch Node.js: {exc}", file=sys.stderr)
        return False
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        print(
            f"[parity] FAILED: Node runner exited with status "
            f"{completed.returncode}{': ' + detail if detail else ''}",
            file=sys.stderr,
        )
        return False
    if not js_results_path.is_file():
        print(
            "[parity] FAILED: Node runner produced no results file",
            file=sys.stderr,
        )
        return False
    return True


def compare(path: str, a: Any, b: Any, diffs: list[str]) -> None:
    if isinstance(a, dict) and isinstance(b, dict):
        keys_a = set(a.keys())
        keys_b = set(b.keys())
        for key in sorted(keys_a - keys_b):
            diffs.append(
                f"{path}.{key}: missing in JS" if path else f"{key}: missing in JS"
            )
        for key in sorted(keys_b - keys_a):
            diffs.append(
                f"{path}.{key}: extra in JS" if path else f"{key}: extra in JS"
            )
        for key in sorted(keys_a & keys_b):
            child = f"{path}.{key}" if path else str(key)
            if (
                key == "warnings"
                and isinstance(a[key], list)
                and isinstance(b[key], list)
            ):
                left = sorted(str(item) for item in a[key])
                right = sorted(str(item) for item in b[key])
                if left != right:
                    diffs.append(f"{path}.warnings: Python={left} JS={right}")
            else:
                compare(child, a[key], b[key], diffs)
        return
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            diffs.append(f"{path}: length Python={len(a)} JS={len(b)}")
            return
        for index, (left, right) in enumerate(zip(a, b)):
            compare(f"{path}[{index}]", left, right, diffs)
        return
    if isinstance(a, bool) or isinstance(b, bool):
        if a is not b:
            diffs.append(f"{path}: Python={a!r} JS={b!r}")
        return
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        fa = float(a)
        fb = float(b)
        if not (math.isfinite(fa) and math.isfinite(fb)):
            if not (math.isnan(fa) and math.isnan(fb)) and fa != fb:
                diffs.append(f"{path}: Python={a!r} JS={b!r}")
            return
        diff = abs(fa - fb)
        scale = max(abs(fa), abs(fb))
        if diff > TOL and diff > TOL * scale:
            diffs.append(
                f"{path}: Python={a!r} JS={b!r} diff={diff:.6g} "
                f"(tol abs/rel {TOL:g})"
            )
        return
    if a != b:
        diffs.append(f"{path}: Python={a!r} JS={b!r}")


def compare_results(
    payload: dict[str, Any],
    py_results: list[dict[str, Any]],
    js_results: list[dict[str, Any]],
) -> int:
    cases = payload["cases"]
    py_by_name = {item["name"]: item for item in py_results}
    js_by_name = {item["name"]: item for item in js_results}

    counts: dict[str, dict[str, int]] = {}
    failed = 0
    for case in cases:
        name = case["name"]
        group = case["group"]
        counts.setdefault(group, {"pass": 0, "fail": 0})
        py = py_by_name.get(name)
        js = js_by_name.get(name)
        diffs: list[str] = []
        if py is None:
            diffs.append("Python runner produced no result")
        if js is None:
            diffs.append("Node runner produced no result")
        if not diffs:
            assert py is not None and js is not None
            if group == "validation":
                if py["ok"] != js["ok"]:
                    diffs.append(
                        f"verdict mismatch: Python ok={py['ok']} JS ok={js['ok']}"
                    )
                expect = case.get("expect")
                if expect == "reject" and py["ok"]:
                    diffs.append("expected reject but Python accepted")
                if expect == "reject" and js["ok"]:
                    diffs.append("expected reject but JS accepted")
                if expect == "accept" and not py["ok"]:
                    diffs.append("expected accept but Python rejected")
                if expect == "accept" and not js["ok"]:
                    diffs.append("expected accept but JS rejected")
                if py["ok"] and js["ok"]:
                    compare("", py["result"], js["result"], diffs)
            else:
                if not py["ok"]:
                    diffs.append(
                        f"Python raised {py.get('error_type')}: {py.get('message')}"
                    )
                if not js["ok"]:
                    diffs.append(
                        f"JS threw {js.get('error_type')}: {js.get('message')}"
                    )
                if py["ok"] and js["ok"]:
                    compare("", py["result"], js["result"], diffs)

        if diffs:
            failed += 1
            counts[group]["fail"] += 1
            print(f"[parity] FAIL [{group}] {name}")
            for diff in diffs[:8]:
                print(f"    - {diff}")
            if len(diffs) > 8:
                print(f"    - ... {len(diffs) - 8} additional mismatch(es)")
        else:
            counts[group]["pass"] += 1
            print(f"[parity] PASS [{group}] {name}")

    total_pass = sum(item["pass"] for item in counts.values())
    print(
        "[parity] summary: "
        + ", ".join(
            f"{group} {item['pass']}/{item['pass'] + item['fail']}"
            for group, item in sorted(counts.items())
        )
        + f" | total {total_pass}/{len(cases)} passed"
    )
    if failed:
        print(f"[parity] FAILED: {failed} case(s) mismatched")
        return 1
    print("[parity] OK: all cases match within tolerance")
    return 0


def main() -> int:
    root = REPO_ROOT
    node = shutil.which("node")
    if not node:
        print(
            "[parity] FAILED: Node.js executable not found on PATH; "
            "install Node.js to run the parity check",
            file=sys.stderr,
        )
        return 1

    payload = build_payload()
    with tempfile.TemporaryDirectory(prefix="qa-parity-") as tmp:
        tmp_dir = Path(tmp)
        cases_path = tmp_dir / "cases.json"
        py_results_path = tmp_dir / "python_results.json"
        js_results_path = tmp_dir / "js_results.json"
        runner_path = tmp_dir / "run_node.mjs"

        cases_path.write_text(
            json.dumps(
                payload, ensure_ascii=False, separators=(",", ":")
            ),
            encoding="utf-8",
            newline="\n",
        )
        loaded_payload = json.loads(cases_path.read_text(encoding="utf-8"))

        py_results = run_python_cases(loaded_payload)
        py_results_path.write_text(
            json.dumps(py_results, ensure_ascii=False, allow_nan=False),
            encoding="utf-8",
            newline="\n",
        )
        py_results = json.loads(py_results_path.read_text(encoding="utf-8"))

        if not run_node_cases(
            node, root, cases_path, js_results_path, runner_path
        ):
            return 1

        try:
            js_results = json.loads(js_results_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            print(
                f"[parity] FAILED: cannot read Node results: {exc}",
                file=sys.stderr,
            )
            return 1

    return compare_results(loaded_payload, py_results, js_results)


if __name__ == "__main__":
    raise SystemExit(main())
