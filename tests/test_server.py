"""HTTP API contract tests for engine.server (Docs/CONTRACT.md §8)."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request

import pytest

from engine import __version__
from engine.data_fetcher import UpstreamError
from engine.fixture import generate_all
from engine.server import create_server


@pytest.fixture(scope="session")
def server_env(tmp_path_factory):
    root = tmp_path_factory.mktemp("quantatelier_server")
    data_dir = root / "data"
    js_path = root / "sample_market_data.js"
    datasets = generate_all(
        out_dir=data_dir / "fixtures", js_path=js_path, seed=12345, verbose=False
    )
    assert len(datasets) == 12

    web_dir = root / "web"
    web_dir.mkdir(parents=True, exist_ok=True)
    (web_dir / "index.html").write_text(
        "<!doctype html><html><body>QuantAtelier test shell</body></html>",
        encoding="utf-8",
    )
    web_dir.mkdir(exist_ok=True)
    (web_dir / "app.js").write_text("console.log('app');\n", encoding="utf-8")
    (root / "secret.txt").write_text("TOP-SECRET-CONTENT", encoding="utf-8")

    server = create_server(
        "127.0.0.1",
        0,
        data_dir=data_dir,
        web_dir=web_dir,
        source="fixture",
        quiet=True,
    )
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
    )
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        yield {
            "base": base,
            "server": server,
            "data_dir": data_dir,
            "web_dir": web_dir,
            "js_path": js_path,
        }
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def http_request(base, path, method="GET", payload=None, raw_body=None, headers=None):
    data = raw_body
    if data is None and payload is not None:
        data = json.dumps(payload).encode("utf-8")
    request_headers = dict(headers or {})
    if data is not None:
        request_headers.setdefault("Content-Type", "application/json")
    request = urllib.request.Request(
        base + path, data=data, method=method, headers=request_headers
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            text = response.read().decode("utf-8", "replace")
            status = response.status
            response_headers = {k.lower(): v for k, v in response.headers.items()}
    except urllib.error.HTTPError as exc:
        text = exc.read().decode("utf-8", "replace")
        status = exc.code
        response_headers = {k.lower(): v for k, v in exc.headers.items()}
    content_type = response_headers.get("content-type", "")
    if "application/json" in content_type and text.strip():
        body = json.loads(text)
    else:
        body = None
    return status, response_headers, body, text


def assert_rounded_floats(value):
    if isinstance(value, bool) or value is None:
        return
    if isinstance(value, float):
        assert value == round(value, 6)
    elif isinstance(value, dict):
        for item in value.values():
            assert_rounded_floats(item)
    elif isinstance(value, list):
        for item in value:
            assert_rounded_floats(item)


def test_health_endpoint(server_env):
    status, headers, body, text = http_request(server_env["base"], "/api/health")
    assert status == 200
    assert headers.get("access-control-allow-origin") == "*"
    assert body["status"] == "ok"
    assert body["service"] == "quantatelier-engine"
    assert body["version"] == "0.1.0"
    assert body["version"] == __version__
    assert body["datasets"] == 12
    assert isinstance(body["data_dir"], str)
    assert body["source"] == "fixture"
    assert "NaN" not in text and "Infinity" not in text


def test_datasets_endpoint_lists_all_fixtures(server_env):
    status, _, body, _ = http_request(server_env["base"], "/api/datasets")
    assert status == 200
    datasets = body["datasets"]
    assert len(datasets) == 12
    expected_counts = {"15m": 480, "1h": 720, "4h": 450, "1d": 400}
    by_id = {item["dataset_id"]: item for item in datasets}
    for symbol in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        for timeframe, count in expected_counts.items():
            dataset_id = f"{symbol}_{timeframe}"
            assert dataset_id in by_id
            item = by_id[dataset_id]
            assert item["symbol"] == symbol
            assert item["timeframe"] == timeframe
            assert item["bars"] == count
            assert item["source"] == "fixture"
            assert isinstance(item["start"], int) and isinstance(item["end"], int)
            assert item["start"] < item["end"]
            assert item["has_funding"] is (timeframe in ("1h", "4h"))


@pytest.mark.parametrize(
    "strategy,params",
    [
        ("dca", {}),
        ("dual_ma", {}),
        ("bollinger", {}),
        ("funding_arb", {}),
    ],
)
def test_simulate_all_four_strategies(server_env, strategy, params):
    payload = {
        "strategy": strategy,
        "dataset_id": "BTCUSDT_1h",
        "params": params,
        "initial_capital": 10000,
        "fee_bps": 10,
        "slippage_bps": 5,
    }
    status, headers, body, text = http_request(
        server_env["base"], "/api/simulate", method="POST", payload=payload
    )
    assert status == 200
    assert headers.get("access-control-allow-origin") == "*"
    assert body["strategy"] == strategy
    assert body["dataset_id"] == "BTCUSDT_1h"
    assert body["symbol"] == "BTCUSDT"
    assert body["timeframe"] == "1h"
    assert body["initial_capital"] == 10000.0
    assert body["fee_bps"] == 10.0
    assert body["slippage_bps"] == 5.0
    assert isinstance(body["params"], dict)
    assert isinstance(body["warnings"], list)

    metrics = body["metrics"]
    for key in (
        "total_return_pct",
        "cagr_pct",
        "max_drawdown_pct",
        "sharpe",
        "win_rate_pct",
        "profit_factor",
        "total_fees",
        "fee_drag_pct",
        "turnover_ratio",
        "num_trades",
        "final_equity",
    ):
        assert key in metrics
    assert len(body["equity"]) == 720
    assert len(body["drawdown"]) == 720
    assert all(point[1] <= 0 for point in body["drawdown"])
    assert metrics["max_drawdown_pct"] >= 0
    assert metrics["final_equity"] == pytest.approx(body["equity"][-1][1], abs=1e-5)
    assert body["equity"][0][1] == pytest.approx(10000.0, abs=1e-6)
    assert isinstance(body["fills"], list) and isinstance(body["trades"], list)
    assert isinstance(body["extras"], dict)
    assert_rounded_floats(body)
    assert "NaN" not in text and "Infinity" not in text


def test_simulate_unknown_dataset_404(server_env):
    status, _, body, _ = http_request(
        server_env["base"],
        "/api/simulate",
        method="POST",
        payload={"strategy": "dca", "dataset_id": "DOGEUSDT_1h"},
    )
    assert status == 404
    assert body["error"]["code"] == "dataset_not_found"
    assert "DOGEUSDT_1h" in body["error"]["message"]


def test_simulate_bad_params_and_unknown_strategy_400(server_env):
    bad_param_payloads = [
        {
            "strategy": "dual_ma",
            "dataset_id": "BTCUSDT_1h",
            "params": {"fast": 50, "slow": 50},
        },
        {"strategy": "dca", "dataset_id": "BTCUSDT_1h", "fee_bps": 999},
        {"strategy": "not_a_strategy", "dataset_id": "BTCUSDT_1h"},
        {"strategy": "dca"},
    ]
    for payload in bad_param_payloads:
        status, _, body, _ = http_request(
            server_env["base"], "/api/simulate", method="POST", payload=payload
        )
        assert status == 400, payload
        assert body["error"]["code"] == "invalid_params"
        assert isinstance(body["error"]["message"], str) and body["error"]["message"]


def test_simulate_malformed_json_400(server_env):
    status, _, body, _ = http_request(
        server_env["base"],
        "/api/simulate",
        method="POST",
        raw_body=b"{not valid json",
    )
    assert status == 400
    assert body["error"]["code"] == "invalid_request"


def test_fetch_fixture_endpoint_caches_dataset(server_env):
    status, _, body, text = http_request(
        server_env["base"],
        "/api/fetch",
        method="POST",
        payload={
            "symbol": "BTCUSDT",
            "timeframe": "1h",
            "source": "fixture",
            "limit": 120,
        },
    )
    assert status == 200, text
    assert body["dataset_id"] == "BTCUSDT_1h"
    assert body["symbol"] == "BTCUSDT"
    assert body["timeframe"] == "1h"
    assert body["source"] == "fixture"
    assert body["bars"] == 120
    dataset = body["dataset"]
    assert len(dataset["bars"]) == 120
    assert dataset["dataset_id"] == "BTCUSDT_1h"
    assert dataset["funding"] is not None
    assert dataset["basis_bps"] is not None
    assert body["start"] == dataset["bars"][0][0]
    assert body["end"] == dataset["bars"][-1][0]
    cache_file = server_env["data_dir"] / "cache" / "BTCUSDT_1h.json"
    assert cache_file.is_file()
    cached = json.loads(cache_file.read_text(encoding="utf-8"))
    assert len(cached["bars"]) == 120
    assert_rounded_floats(body)


def test_fetch_validation_errors_400(server_env):
    for payload in (
        {"symbol": "BTCUSDT", "timeframe": "1h", "source": "yahoo", "limit": 10},
        {"symbol": "BAD SYMBOL!", "timeframe": "1h", "source": "fixture", "limit": 10},
        {"symbol": "BTCUSDT", "timeframe": "2h", "source": "fixture", "limit": 10},
        {"symbol": "BTCUSDT", "timeframe": "1h", "source": "fixture", "limit": 0},
    ):
        status, _, body, _ = http_request(
            server_env["base"], "/api/fetch", method="POST", payload=payload
        )
        assert status == 400, payload
        assert body["error"]["code"] == "invalid_params"


def test_fetch_upstream_failure_returns_502(server_env, monkeypatch):
    def boom(*args, **kwargs):
        raise UpstreamError("simulated upstream outage")

    monkeypatch.setattr("engine.server.fetch_and_cache", boom)
    status, _, body, _ = http_request(
        server_env["base"],
        "/api/fetch",
        method="POST",
        payload={
            "symbol": "BTCUSDT",
            "timeframe": "1h",
            "source": "binance",
            "limit": 10,
        },
    )
    assert status == 502
    assert body["error"]["code"] == "upstream_unavailable"
    assert "simulated upstream outage" in body["error"]["message"]


def test_paper_status_endpoint(server_env):
    status, _, body, _ = http_request(server_env["base"], "/api/paper/status")
    assert status == 200
    assert body["phase"] == "phase_2_planned"
    assert body["running"] is False
    assert body["host"] == "Toutais-Linux"
    assert body["last_heartbeat"] is None
    assert body["positions"] == []
    assert body["equity"] is None
    assert isinstance(body["note"], str) and body["note"]


def test_static_serving_and_path_traversal(server_env):
    base = server_env["base"]
    status, headers, _, text = http_request(base, "/")
    assert status == 200
    assert headers["content-type"].startswith("text/html")
    assert "QuantAtelier test shell" in text
    assert headers.get("access-control-allow-origin") == "*"

    status, headers, _, text = http_request(base, "/app.js")
    assert status == 200
    assert "javascript" in headers["content-type"]
    assert "console.log('app')" in text

    status, _, body, text = http_request(base, "/%2e%2e%2fsecret.txt")
    assert status == 404
    assert "TOP-SECRET-CONTENT" not in text
    assert body["error"]["code"] == "not_found"

    status, _, body, _ = http_request(base, "/missing-file.js")
    assert status == 404
    assert body["error"]["code"] == "not_found"


def test_options_preflight_cors(server_env):
    status, headers, body, text = http_request(
        server_env["base"], "/api/simulate", method="OPTIONS"
    )
    assert status == 204
    assert text == ""
    assert headers.get("access-control-allow-origin") == "*"
    methods = headers.get("access-control-allow-methods", "")
    assert "GET" in methods and "POST" in methods and "OPTIONS" in methods
    assert "Access-Control-Allow-Headers" in headers or "access-control-allow-headers" in headers


def test_unknown_api_route_and_method_errors(server_env):
    status, _, body, _ = http_request(server_env["base"], "/api/unknown")
    assert status == 404
    assert body["error"]["code"] == "not_found"

    status, _, body, _ = http_request(
        server_env["base"], "/api/health", method="POST", payload={}
    )
    assert status == 404
    assert body["error"]["code"] == "not_found"
