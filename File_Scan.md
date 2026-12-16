# File Scan — QuantAtelier Architecture Index

Read this before grepping the repo: it lists the directory tree, entry points and a line-number index for the
main symbols. Line numbers drift as code changes; when a row looks stale, re-grep with `grep -n "<symbol>" <file>`.
Collaboration rules live in `AGENTS.md`; numeric definitions live in `Docs/CONTRACT.md`.

## 1. Architecture Overview

```
                 (offline / deterministic)                (optional, public REST)
            engine/fixture.py  ──►  data/fixtures/*.json  ◄── engine/data_fetcher.py ──► data/cache/*.json
                    │                        │
                    │                        ├─► GET /api/datasets, /api/dataset/<id>, /api/simulate
                    │                        │      (engine/server.py, stdlib ThreadingHTTPServer)
                    ▼                        ▼
        web/data/sample_market_data.js   engine/simulator.py (pure, anti-cheat next-bar-open fills)
        (window.QUANT_ATELIER_SAMPLE)            │
                    │                            ▼
                    ▼                    JSON {metrics, equity, drawdown, fills, trades, extras, warnings}
        web/js/simulator.js  (JS mirror, identical formulas/validation)
                    │
                    ▼
        web/js/bridge.js  ── mode detection: 离线教学模式 (offline) vs 本地引擎已连接 (engine)
                    │        + invokeTauri() stub for future Tauri 2 IPC
                    ▼
        web/app.js → web/js/stages.js (Stage 1–4) + web/js/charts.js + web/js/ui.js + web/js/pedagogy.js
                    └─ Stage 0 drawer: web/js/basics.js
```

Data flow rules: in engine mode `/api/simulate` (Python) is authoritative; in offline mode
`web/js/simulator.js` reproduces the same numbers (verified to 1e-4 relative/absolute tolerance across 16
configs, 3 edge cases and 11 validation cases).

## 2. Directory Tree

```
QuantAtelier/
├── README.md                        # Brief Simplified Chinese overview + quick start
├── AGENTS.md                        # Engineering/collaboration contract (English)
├── File_Scan.md                     # This file (English architecture + line index)
├── Docs/
│   ├── 量化交易入门.md               # Chinese beginner textbook (7 sections, ~8.8k chars)
│   ├── CONTRACT.md                  # Authoritative dataset/simulation/metrics/API contract
│   ├── UI_SPEC.md                   # "Swiss Quant Ledger" UI spec (from agy T01)
│   ├── HANDOFF_SUMMARY.md           # Chinese handoff + circuit-breaker audit
│   ├── CHANGED_FILES.md             # Chinese changed-file inventory
│   └── Next_Step.md                 # Chinese follow-up backlog
├── data/
│   ├── .gitkeep
│   └── fixtures/                    # 12 tracked fixtures (BTC/ETH/SOL × 15m/1h/4h/1d), 6,150 bars total
├── engine/
│   ├── __init__.py                  # __version__ = "0.1.0"
│   ├── fixture.py                   # Seeded synthetic market data + JS bundle generator
│   ├── data_fetcher.py              # Binance/OKX public REST, proxy inheritance, caching, gap detection
│   ├── simulator.py                 # Pure 4-strategy vectorized simulator (Python reference)
│   └── server.py                    # stdlib HTTP bridge: static web/ + /api/*
├── tests/
│   ├── test_simulator.py            # 25 test functions (anti-cheat, accounting, metrics, regressions)
│   └── test_server.py               # 13 test functions (endpoints, CORS, errors, static)
├── web/
│   ├── index.html                   # App shell: header badge, stepper, 4 stage panels, drawer root
│   ├── styles.css                   # CSS tokens/layout/components/breakpoints
│   ├── app.js                       # Entry module: mode badge, stepper, stage mounting, footer
│   ├── js/
│   │   ├── bridge.js                # Engine detection, dataset loading, simulate/fetch, Tauri stub
│   │   ├── simulator.js             # JS mirror of engine/simulator.py
│   │   ├── indicators.js            # sma / popStd(ddof=0) / bollinger / sampleStd(ddof=1)
│   │   ├── charts.js                # Canvas charts: Price / Equity / Drawdown / Funding / Basis
│   │   ├── basics.js                # Stage 0 drawer: 4 interactive mini-labs
│   │   ├── ui.js                    # Formatters + metric/slider/callout/table/term-tooltip builders
│   │   ├── pedagogy.js              # Chinese glossary + dynamic "为什么" callout generators
│   │   └── stages.js                # Stage 1–4 controllers
│   └── data/
│       └── sample_market_data.js    # Generated bundle: window.QUANT_ATELIER_SAMPLE (12 datasets)
├── pyproject.toml                   # uv project: zero runtime deps, dev pytest>=8, 3 console scripts
├── uv.lock
├── .env.example                     # Placeholder env (QA_HOST/QA_PORT/QA_DATA_DIR/QA_DATA_SOURCE)
├── .gitattributes                   # LF for all text (CRLF for *.ps1)
├── .gitignore                       # .env, data/*, .ai_handoff/, .venv/, caches
└── .ai_handoff/                     # Git-ignored English handoff sheets + INDEX.md telemetry
```

## 3. Entry Points

| Command | Purpose |
|---|---|
| `uv run python -m engine.server [--host 127.0.0.1] [--port 8787]` | Start the local engine + static web bridge |
| `uv run quantatelier-server` | Same as above via console script |
| `uv run python -m engine.fixture [--out data/fixtures] [--js web/data/sample_market_data.js] [--seed N]` | Regenerate deterministic fixtures + JS bundle |
| `uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source binance\|okx\|fixture` | Fetch public klines/funding and cache under `data/cache/` |
| `uv run pytest -v` | Full test suite (76 tests) |
| `python3 -m http.server 8000 -d web` | Serve the offline-only web app without the engine |

## 4. Symbol & Line Index

### 4.1 `engine/simulator.py` (pure, no I/O)

| Symbol | Line |
|---|---|
| `DEFAULT_PARAMS` | 35 |
| `PARAM_RANGES` | 58 |
| `class ValidationError` | 81 |
| `sma()` | 90 |
| `pop_std()` | 105 |
| `bollinger_bands()` | 120 |
| `_resolve_params()` | 178 |
| `_resolve_basis()` | 244 |
| `_drawdown_series()` | 269 |
| `_compute_metrics()` | 288 |
| `_simulate_dca()` | 418 |
| `_simulate_dual_ma()` | 573 |
| `_simulate_bollinger()` | 717 |
| `_empty_funding_extras()` | 870 |
| `_simulate_funding_arb()` | 908 |
| `simulate() — public entry` | 1139 |

### 4.2 `engine/server.py` (stdlib HTTP bridge)

| Symbol | Line |
|---|---|
| `SERVICE_NAME / MAX_BODY_BYTES` | 35 |
| `class ApiError` | 62 |
| `round_floats()` | 72 |
| `class QuantAtelierServer` | 113 |
| `create_server()` | 136 |
| `class QuantAtelierHandler` | 161 |
| `_send_json() / _send_error()` | 189 |
| `_handle_health()` | 237 |
| `_handle_datasets()` | 251 |
| `_handle_dataset()` | 254 |
| `_handle_simulate()` | 282 |
| `_handle_fetch()` | 298 |
| `_handle_paper_status()` | 265 |
| `_route_get() / _route_post()` | 390 |
| `main() — CLI` | 442 |

### 4.3 `engine/fixture.py` (deterministic sample data)

| Symbol | Line |
|---|---|
| `DEFAULT_SEED / BASE_TIME_MS` | 23 |
| `SYMBOL_META` | 28 |
| `TIMEFRAME_META` | 52 |
| `generate_bars()` | 72 |
| `generate_funding()` | 171 |
| `generate_basis()` | 214 |
| `generate_dataset()` | 238 |
| `generate_all()` | 262 |
| `main() — CLI` | 309 |

### 4.4 `engine/data_fetcher.py` (public market data + cache)

| Symbol | Line |
|---|---|
| `TIMEFRAME_MS / SUPPORTED_SOURCES` | 33 |
| `BINANCE_KLINES_URL` | 44 |
| `OKX_CANDLES_URL` | 46 |
| `class UpstreamError` | 50 |
| `_build_opener() — proxy inheritance` | 97 |
| `_http_get_json() — retry/backoff` | 127 |
| `_normalize_bars()` | 195 |
| `detect_missing_bars()` | 229 |
| `gap_report()` | 260 |
| `_fetch_binance_klines()` | 341 |
| `_fetch_binance_funding()` | 387 |
| `_fetch_okx_klines()` | 450 |
| `fetch_klines()` | 566 |
| `fetch_funding()` | 595 |
| `load_dataset()` | 633 |
| `list_datasets()` | 654 |
| `fetch_and_cache()` | 709 |
| `main() — CLI` | 775 |

### 4.5 `web/index.html` landmarks

| Element | Line |
|---|---|
| `#mode-badge` connection badge | 24 |
| `#open-basics` drawer button | 30 |
| Stepper tabs `#tab-stage-1..4` | 44 |
| `#stage-body` + `#stage-1..4` panels | 96 |
| `#basics-root` / `#toast-root` | 139 |
| Classic sample script + module entry | 147 |

### 4.6 `web/app.js`

| Symbol | Line |
|---|---|
| `STAGE_COUNT / STAGE_LABELS` | 22 |
| `updateModeBadge()` | 38 |
| `updateFooter()` | 52 |
| `selectInitialDataset()` | 74 |
| `setActiveStage()` | 90 |
| `wireStepper()` | 112 |
| `mountStages()` | 126 |
| `bootstrap()` | 154 |

### 4.7 `web/js/bridge.js`

| Symbol | Line |
|---|---|
| `HEALTH_TIMEOUT_MS` | 7 |
| `setMode()` | 40 |
| `sampleDatasetsMap()` | 72 |
| `listOfflineDatasets()` | 112 |
| `detectMode()` | 169 |
| `preloadEngineDatasets()` | 208 |
| `listDatasets()` | 233 |
| `getDataset()` | 256 |
| `offlineSimulate()` | 275 |
| `postSimulate()` | 289 |
| `postFetch()` | 319 |
| `getPaperStatus()` | 345 |
| `invokeTauri() — Tauri 2 stub` | 375 |
| `saveToTauri()` | 397 |

### 4.8 `web/js/simulator.js`

| Symbol | Line |
|---|---|
| `STRATEGIES / DEFAULT_PARAMS` | 7 |
| `normalizeConfig()` | 46 |
| `computeMetrics()` | 117 |
| `extractBars()` | 253 |
| `finishResponse()` | 289 |
| `simulateDca()` | 320 |
| `simulateDualMa()` | 452 |
| `simulateBollinger()` | 560 |
| `emptyFundingExtras()` | 682 |
| `simulateFundingArb()` | 711 |
| `simulate() — public entry` | 946 |

### 4.9 `web/js/indicators.js`

| Symbol | Line |
|---|---|
| `barHours()` | 12 |
| `sma()` | 20 |
| `popStd()` | 36 |
| `bollinger()` | 56 |
| `maxDrawdown()` | 74 |
| `sampleStd()` | 90 |

### 4.10 `web/js/charts.js`

| Symbol | Line |
|---|---|
| `PAD / COLORS` | 9 |
| `niceScale()` | 68 |
| `seriesToValues() — null-safe` | 128 |
| `drawGridAndAxes()` | 153 |
| `class BaseChart` | 248 |
| `class PriceChart` | 463 |
| `class EquityChart` | 691 |
| `class DrawdownChart` | 808 |
| `class FundingChart` | 885 |
| `class BasisChart` | 957 |
| `createPriceChart() + factory exports` | 1023 |

### 4.11 `web/js/stages.js`

| Symbol | Line |
|---|---|
| `CAPITAL / DEFAULT_FEE / DEFAULT_SLIP` | 45 |
| `makePanel()` | 51 |
| `makeChartCard()` | 67 |
| `makeField()` | 109 |
| `createStage1()` | 179 |
| `createStage2()` | 456 |
| `createStage3()` | 1044 |
| `createStage4()` | 1598 |

### 4.12 `web/js/ui.js`

| Symbol | Line |
|---|---|
| `fmtPct() / fmtUsd() / fmtBps() / fmtNum()` | 8 |
| `fmtDateTime()` | 38 |
| `termButton() / richText()` | 67 |
| `initTermTooltips()` | 157 |
| `createBadge()` | 212 |
| `createMetricCard()` | 219 |
| `createSliderRow()` | 262 |
| `createCallout()` | 344 |
| `createTable()` | 370 |
| `createSegmented()` | 435 |
| `createSwitch()` | 479 |
| `showToast()` | 519 |

### 4.13 `web/js/basics.js`

| Symbol | Line |
|---|---|
| `buildCandleLab()` | 23 |
| `buildSpreadLab()` | 134 |
| `buildFeeLab()` | 224 |
| `buildSlippageLab()` | 311 |
| `initBasics()` | 430 |

### 4.14 `web/js/pedagogy.js`

| Symbol | Line |
|---|---|
| `GLOSSARY` | 4 |
| `trendStrength()` | 60 |
| `stage1Callouts()` | 70 |
| `stage2Callouts()` | 106 |
| `stage3Callouts()` | 170 |
| `stage4Callouts()` | 238 |

### 4.15 Tests

| File | Focus | Line count |
|---|---|---|
| `tests/test_simulator.py` | Anti-cheat next-bar fills, fee/slippage accounting, DCA benchmarks, funding-arb conservation, delta-neutrality regression, empty margin history, invalid entry price, metrics sanity, parameter validation | 962 |
| `tests/test_server.py` | `/api/health`, `/api/datasets`, `/api/dataset/<id>`, `/api/simulate` (all 4 strategies), `/api/fetch`, `/api/paper/status`, CORS, 404/400 envelopes, static serving + traversal guard | 366 |

## 5. Fast Lookup by Task

| If you need to… | Open |
|---|---|
| Change a strategy formula or metric | `Docs/CONTRACT.md` → `engine/simulator.py` → `web/js/simulator.js` → `uv run pytest -v` |
| Add a fixture or timeframe | `engine/fixture.py` → regenerate → `Docs/CONTRACT.md` §1 |
| Add an API endpoint | `engine/server.py` (`_route_get`/`_route_post`) → `tests/test_server.py` → `web/js/bridge.js` → `Docs/CONTRACT.md` §8 |
| Restyle or re-layout the workbench | `Docs/UI_SPEC.md` → `web/styles.css` → `web/index.html` |
| Change Stage copy/callouts/glossary | `web/js/pedagogy.js` (long-form text: `Docs/量化交易入门.md`) |
| Change charts | `web/js/charts.js` (the base class handles HiDPI, tooltip, empty state) |
| Add a desktop IPC command | `web/js/bridge.js` (`invokeTauri`) + `AGENTS.md` §5.4 |
