# File Scan — QuantAtelier Architecture Index

Read this before grepping the repo: directory tree, entry points, symbol/line index. Line numbers drift as code
changes; when a row looks stale, re-grep with `grep -n "<symbol>" <file>`. Rules live in `AGENTS.md`; numeric
definitions in `Docs/CONTRACT.md`; Iteration-2 UI architecture in `Docs/UI_SPEC_ITER2.md`.

## 1. Architecture Overview

```
                 (offline / deterministic)                (live public REST: binance | okx)
            engine/fixture.py  ──►  data/fixtures/*.json  ◄── engine/data_fetcher.py ──► data/cache/*.json
                    │                        │
                    │                        ├─► GET /api/datasets, /api/dataset/<id>, /api/simulate, /api/fetch
                    │                        │      (engine/server.py, stdlib ThreadingHTTPServer)
                    ▼                        ▼
        web/data/sample_market_data.js   engine/simulator.py (pure, next-bar-open fills + OOS split §4.5)
        (window.QUANT_ATELIER_SAMPLE)            │
                    │                            ▼
                    │                    JSON {metrics, equity, drawdown, fills, trades, extras, warnings}
                    ▼
        web/js/simulator.js  (JS mirror: identical formulas, validation, OOS split)
                    │
                    ▼
        web/js/bridge.js  ── detection: 离线教学模式 (offline) vs 本地引擎已连接 (engine) + Tauri 2 stubs
                    │
                    ▼
        web/app.js  ── stage 0 Overview (web/js/overview.js + web/js/theater.js Trade Replay Theater)
                    ├── profile drawer (web/js/profile.js, localStorage qa.profile/telemetry/tour v1)
                    ├── guided tour (web/js/tour.js)
                    ├── stages 1–4 (web/js/stages.js + charts.js + ui.js + pedagogy.js)
                    └── basics drawer (web/js/basics.js)
   Docs/tex/generate_figures.py ──► Docs/tex/assets/fig01..06*.pdf + anim_*.gif ──► xelatex ──► Docs/量化交易入门.pdf
```

## 2. Directory Tree

```
QuantAtelier/
├── README.md                         # Brief Simplified Chinese overview + quick start
├── AGENTS.md                         # English engineering/collaboration contract
├── File_Scan.md                      # This file (English architecture + line index)
├── Docs/
│   ├── 量化交易入门.pdf               # Compiled illustrated textbook (27 pages, second edition)
│   ├── 量化交易入门.md                 # Archived plain-text backup (banner at line 1, unmaintained)
│   ├── tex/
│   │   ├── 量化交易入门.tex            # XeLaTeX (ctexart + tcolorbox) source, 7 chapters
│   │   ├── generate_figures.py       # matplotlib + pillow figure/GIF generator (reads real fixtures)
│   │   └── assets/                   # fig01..fig06 PDFs + anim_trade_replay.gif + anim_fee_drag.gif
│   ├── CONTRACT.md                   # Authoritative dataset/formula/OOS/metrics/API contract + §10.1 live fetch
│   ├── UI_SPEC.md                    # Base "Swiss Quant Ledger" UI spec (agy T01)
│   ├── UI_SPEC_ITER2.md              # Logo / Overview / Profile / Theater / Tour spec (agy T04)
│   ├── HANDOFF_SUMMARY.md            # Chinese handoff summary + circuit-breaker audit
│   ├── CHANGED_FILES.md              # Chinese changed-file inventory
│   └── Next_Step.md                  # Chinese follow-up backlog
├── scripts/
│   └── check_parity.sh               # JS ↔ Python parity harness (36 cases, tolerance 2e-4)
├── data/
│   ├── .gitkeep
│   ├── fixtures/                     # 12 tracked fixtures (BTC/ETH/SOL × 15m/1h/4h/1d), 6,150 bars
│   └── cache/                        # Git-ignored live fetch cache (data/cache/<dataset_id>.json)
├── engine/
│   ├── __init__.py                   # __version__ = "0.1.0"
│   ├── fixture.py                    # Seeded synthetic market data + JS bundle generator
│   ├── data_fetcher.py               # Binance/OKX REST, proxy inheritance, retries, caching, gap detection
│   ├── simulator.py                  # Pure 4-strategy simulator incl. OOS split reporting
│   └── server.py                     # stdlib HTTP bridge: static web/ + /api/*
├── tests/
│   ├── test_simulator.py             # 34 test functions (incl. OOS split regressions)
│   └── test_server.py                # 13 test functions
├── web/
│   ├── index.html                    # Shell: profile chip, SVG logo, two-zone nav, stage-0..4 panels
│   ├── styles.css                    # Tokens, layouts, theater, profile drawer, tour, responsive
│   ├── app.js                        # Entry: stage routing 0..4, footer sync, tour wiring, error fallback
│   ├── assets/favicon.svg            # Standalone favicon / future Tauri icon source
│   ├── js/
│   │   ├── bridge.js                 # Mode detection, dataset preload, simulate/fetch, Tauri stubs
│   │   ├── simulator.js              # JS mirror of engine/simulator.py (incl. OOS split)
│   │   ├── indicators.js             # sma / popStd(ddof=0) / bollinger / sampleStd(ddof=1)
│   │   ├── charts.js                 # Price/Equity/Drawdown/Funding/Basis Canvas charts
│   │   ├── basics.js                 # Stage 0 drawer: candle/spread/fees/slippage labs
│   │   ├── ui.js                     # Formatters + builders + term popovers
│   │   ├── pedagogy.js               # Glossary + dynamic "为什么" callouts (Stage 4 risk-aware)
│   │   ├── profile.js                # Toutais Quant Profile drawer + mastery + telemetry (localStorage)
│   │   ├── overview.js               # Stage 0 Overview dashboard (hero theater, KPIs, path cards)
│   │   ├── theater.js                # Trade Replay Theater engine (Canvas price + equity, rAF)
│   │   ├── tour.js                   # 4-step spotlight guided tour
│   │   └── stages.js                 # Stage 1–4 controllers
│   └── data/sample_market_data.js    # Generated bundle: window.QUANT_ATELIER_SAMPLE (12 datasets)
├── pyproject.toml                    # uv project: zero runtime deps, dev pytest>=8, 3 console scripts
├── uv.lock
├── .env.example / .gitattributes / .gitignore
└── .ai_handoff/                      # Git-ignored English handoff sheets + INDEX.md telemetry
```

## 3. Entry Points

| Command | Purpose |
|---|---|
| `uv run python -m engine.server [--host 127.0.0.1] [--port 8787]` | Start local engine + static web bridge |
| `uv run quantatelier-server` | Same via console script |
| `uv run python -m engine.fixture [--out data/fixtures] [--js web/data/sample_market_data.js] [--seed N]` | Regenerate deterministic fixtures + JS bundle |
| `uv run python -m engine.data_fetcher --symbol ETHUSDT --timeframe 4h --limit 500 --source binance\|okx\|fixture` | Fetch live public klines/funding into `data/cache/` |
| `uv run pytest -v` | Full test suite (96 tests) |
| `bash scripts/check_parity.sh` | JS ↔ Python parity (36 cases; non-zero exit on mismatch) |
| `python3 -m http.server 8000 -d web` | Offline-only web app without the engine |
| `uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py` | Regenerate figures + GIFs |
| `cd Docs/tex && /Library/TeX/texbin/xelatex 量化交易入门.tex` | Compile the illustrated PDF (≥ 2 passes) |

## 4. Symbol & Line Index

### 4.1 `engine/simulator.py` (pure, no I/O)

| Symbol | Line |
|---|---|
| `DEFAULT_PARAMS` | 35 |
| `PARAM_RANGES` | 60 |
| `class ValidationError` | 85 |
| `sma()` | 94 |
| `pop_std()` | 109 |
| `bollinger_bands()` | 124 |
| `_resolve_params()` | 182 |
| `_resolve_basis()` | 248 |
| `_drawdown_series()` | 273 |
| `_compute_metrics()` | 292 |
| `_close_trade_record()` | 382 |
| `_simulate_dca()` | 422 |
| `_simulate_dual_ma()` | 577 |
| `_simulate_bollinger()` | 721 |
| `_empty_funding_extras()` | 874 |
| `_simulate_funding_arb()` | 912 |
| `_window_total_return_pct()` | 1143 |
| `_window_cagr_pct()` | 1151 |
| `_window_max_drawdown_pct()` | 1173 |
| `_window_sharpe()` | 1191 |
| `_equity_returns()` | 1211 |
| `_build_split() — OOS split (§4.5)` | 1222 |
| `simulate() — public entry` | 1325 |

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

### 4.3 `engine/fixture.py`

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

### 4.4 `engine/data_fetcher.py`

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

### 4.5 `scripts/`

| File | Lines |
|---|---|
| `scripts/check_parity.sh` | 606 |

### 4.6 `web/index.html` landmarks

| Element | Line |
|---|---|
| `#open-profile` | 21 |
| `#brand-home` | 34 |
| `#mode-badge` | 57 |
| `#open-tour` | 63 |
| `#open-basics` | 69 |
| `#tab-stage-0` | 84 |
| `#tab-stage-1` | 97 |
| `#tab-stage-2` | 110 |
| `#tab-stage-3` | 123 |
| `#tab-stage-4` | 138 |
| `#stage-body` | 151 |
| `#app-error` | 152 |
| `#stage-0` | 155 |
| `#stage-1` | 162 |
| `#stage-2` | 170 |
| `#stage-3` | 178 |
| `#stage-4` | 186 |
| `#footer-data` | 199 |
| `#profile-root` | 203 |
| `#basics-root` | 204 |
| `#tour-root` | 205 |
| `#toast-root` | 206 |
| inline SVG logo (`svg.brand-logo`) | 39 |
| favicon link | 11 |
| classic sample script | 213 |
| app module entry | 214 |

### 4.7 `web/app.js`

| Symbol | Line |
|---|---|
| `updateModeBadge()` | 56 |
| `updateFooter()` | 70 |
| `handleActiveDataset()` | 95 |
| `selectInitialDataset()` | 102 |
| `setActiveStage()` | 118 |
| `wireNav()` | 156 |
| `mountStages()` | 174 |
| `showStartupError()` | 204 |
| `bootstrap()` | 230 |

### 4.8 `web/js/bridge.js`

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

### 4.9 `web/js/simulator.js`

| Symbol | Line |
|---|---|
| `STRATEGIES / DEFAULT_PARAMS` | 7 |
| `normalizeConfig()` | 46 |
| `computeMetrics()` | 125 |
| `extractBars()` | 261 |
| `finishResponse()` | 297 |
| `windowTotalReturnPct()` | 328 |
| `windowCagrPct()` | 333 |
| `windowMaxDrawdownPct()` | 349 |
| `windowSharpe()` | 363 |
| `equityReturns()` | 383 |
| `buildSplit() — OOS split (§4.5)` | 392 |
| `simulateDca()` | 470 |
| `simulateDualMa()` | 603 |
| `simulateBollinger()` | 711 |
| `emptyFundingExtras()` | 833 |
| `simulateFundingArb()` | 863 |
| `simulate() — public entry` | 1099 |

### 4.10 `web/js/indicators.js`

| Symbol | Line |
|---|---|
| `barHours()` | 12 |
| `sma()` | 20 |
| `popStd()` | 36 |
| `bollinger()` | 56 |
| `maxDrawdown()` | 74 |
| `sampleStd()` | 90 |

### 4.11 `web/js/charts.js`

| Symbol | Line |
|---|---|
| `PAD / COLORS` | 9 |
| `niceScale()` | 68 |
| `seriesToValues() — null-safe` | 128 |
| `drawGridAndAxes()` | 153 |
| `class BaseChart` | 271 |
| `BaseChart.handlePointerDown/Up — touch crosshair` | 303 |
| `class PriceChart` | 558 |
| `class EquityChart` | 803 |
| `class DrawdownChart` | 924 |
| `class FundingChart` | 1007 |
| `class BasisChart` | 1086 |
| `factory exports (create*Chart, renderLegend)` | 1152 |

### 4.12 `web/js/stages.js`

| Symbol | Line |
|---|---|
| `CAPITAL / DEFAULT_FEE / DEFAULT_SLIP` | 51 |
| `makePanel()` | 57 |
| `makeChartCard()` | 73 |
| `makeField()` | 115 |
| `makeToolbarSelect()` | 146 |
| `createStage1() — DCA + symbol/timeframe selectors` | 229 |
| `createStage2() — dual-MA / Bollinger + OOS split UI` | 576 |
| `createStage3() — funding arb` | 1388 |
| `createStage4() — paper trading + guardrails` | 1946 |

### 4.13 `web/js/overview.js` (Stage 0)

| Symbol | Line |
|---|---|
| `createPanelHead()` | 46 |
| `initOverview()` | 64 |

### 4.14 `web/js/theater.js` (Trade Replay Theater)

| Symbol | Line |
|---|---|
| `DATASET_ID / VIEW_BARS / SPEEDS` | 13 |
| `PRESETS` | 19 |
| `drawGridAndAxes()` | 262 |
| `drawXAxis() — collision filter` | 296 |
| `drawCandle()` | 325 |
| `drawTag() / drawAnnotation() clamping` | 362 |
| `export function createTheater()` | 417 |
| `updateUI() — HUD readouts` | 794 |
| `syncTriggers() — T signal + T+1 fill animations` | 821 |
| `narrateForPosition() — Chinese captions` | 896 |
| `render() — price + equity canvases` | 1214 |
| `frame() — rAF loop` | 1265 |
| `play() / pause() / step() / resetReplay()` | 1331 |
| `event wiring + visibility observer` | 1586 |
| `play()` | 1302 |
| `pause()` | 1323 |
| `step()` | 1348 |

### 4.15 `web/js/profile.js` (`Toutais` Quant Profile)

| Symbol | Line |
|---|---|
| `clone()` | 72 |
| `readJson()` | 76 |
| `writeJson()` | 89 |
| `clampNumber()` | 98 |
| `normalizeName()` | 104 |
| `normalizeProfile()` | 110 |
| `normalizeTelemetry()` | 137 |
| `normalizeTour()` | 152 |
| `notifyProfile()` | 162 |
| `notifyTelemetry()` | 174 |
| `getProfile()` | 186 |
| `getTelemetry()` | 190 |
| `subscribeProfile()` | 194 |
| `subscribeTelemetry()` | 200 |
| `setProfileName()` | 206 |
| `setAvatarColor()` | 214 |
| `setMastery()` | 223 |
| `setRisk()` | 232 |
| `resetProfile()` | 247 |
| `resetTelemetry()` | 253 |
| `touchActive()` | 259 |
| `recordSimRun()` | 264 |
| `recordReplayDone()` | 279 |
| `recordDataset()` | 285 |
| `recordVisitStage()` | 292 |
| `markStageMastery()` | 304 |
| `recordBasicsVisit()` | 315 |
| `loadTourState()` | 324 |
| `saveTourState()` | 328 |
| `masteryCount()` | 334 |
| `levelForCount()` | 339 |
| `backgroundLandmarks()` | 347 |
| `setBackgroundInert()` | 354 |
| `formatActiveAt()` | 368 |
| `avatarLetter()` | 378 |
| `initProfile()` | 383 |

### 4.16 `web/js/tour.js` (Guided Tour)

| Symbol | Line |
|---|---|
| `clamp()` | 29 |
| `setBackgroundInert()` | 33 |
| `initTour()` | 51 |
| `STEPS (4-step copy)` | 6 |
| `export function initTour()` | 51 |

### 4.17 `web/js/ui.js`

| Symbol | Line |
|---|---|
| `fmtPct()` | 8 |
| `fmtUsd()` | 14 |
| `fmtBps()` | 24 |
| `fmtNum()` | 30 |
| `fmtDateTime()` | 38 |
| `debounce()` | 48 |
| `termButton()` | 67 |
| `escapeRegExp()` | 77 |
| `richText()` | 82 |
| `ensureTermPopover()` | 108 |
| `positionTermPopover()` | 119 |
| `showTerm()` | 138 |
| `hideTerm()` | 148 |
| `initTermTooltips()` | 157 |
| `createBadge()` | 212 |
| `createMetricCard()` | 219 |
| `createSliderRow()` | 262 |
| `createCallout()` | 344 |
| `renderCallouts()` | 364 |
| `createTable()` | 370 |
| `createSegmented()` | 435 |
| `createSwitch()` | 479 |
| `showToast()` | 519 |
| `createEmptyState()` | 538 |

### 4.18 `web/js/basics.js`

| Symbol | Line |
|---|---|
| `labShell()` | 7 |
| `buildCandleLab()` | 24 |
| `buildSpreadLab()` | 139 |
| `buildFeeLab()` | 229 |
| `buildSlippageLab()` | 316 |
| `setBackgroundInert()` | 435 |
| `initBasics()` | 453 |

### 4.19 `web/js/pedagogy.js`

| Symbol | Line |
|---|---|
| `GLOSSARY` | 4 |
| `trendStrength()` | 60 |
| `stage1Callouts()` | 70 |
| `stage2Callouts()` | 106 |
| `stage3Callouts()` | 170 |
| `stage4Callouts() — profile risk aware` | 245 |

### 4.20 `web/styles.css` sections

| Section | Line |
|---|---|
| Header | 115 |
| Badges & buttons | 182 |
| Stepper | 283 |
| Stage shell & grid | 353 |
| KPI cards | 405 |
| Panels & cards | 500 |
| Slider rows | 563 |
| Callouts | 662 |
| Tables | 714 |
| Toolbar & segmented controls | 802 |
| Charts | 866 |
| Risk header (Stage 3) | 985 |
| Switch | 1060 |
| Forms (Stage 4) | 1120 |
| Stage 4 paper / guardrails / roadmap | 1203 |
| Terminology tooltips | 1401 |
| Footer | 1441 |
| Basics drawer | 1477 |
| Lab 1 — candle anatomy | 1611 |
| Lab 2 — order book | 1726 |
| Lab 4 — slippage | 1848 |
| Empty state, toast, noscript | 1923 |
| Responsive breakpoints | 1988 |
| Audit refinements (T03) | 2142 |
| Iteration 2 — SVG brand, profile chip, two-zone nav | 2186 |
| Overview dashboard | 2319 |
| Trade Replay Theater | 2447 |
| Profile slide-over drawer (left) | 2615 |
| Guided Tour | 2862 |
| Stage 2 split comparison | 2963 |
| Startup error fallback | 3068 |
| Pointer / touch chart interaction + reduced motion | 3083 |
| Iteration 2 responsive | 3101 |

### 4.21 Textbook pipeline (`Docs/tex/`)

`Docs/tex/量化交易入门.tex` sections:

| Section | Line |
|---|---|
| `前言与免责声明` | 171 |
| `加密市场微观结构` | 189 |
| `现货与永续合约` | 192 |
| `订单簿与买卖价差` | 218 |
| `Maker 与 Taker 手续费` | 238 |
| `滑点` | 250 |
| `资金费率` | 281 |
| `保证金、杠杆与强平机制` | 299 |
| `量化如何赚钱：期望值、净收益与摩擦成本` | 332 |
| `期望值公式` | 335 |
| `毛收益与净收益` | 349 |
| `摩擦成本如何吞噬短周期策略` | 355 |
| `保护边际优势的三种方法` | 395 |
| `四阶段渐进策略课程` | 404 |
| `阶段一——基准与摩擦：定投（DCA Benchmark）` | 419 |
| `阶段二——趋势 vs 震荡：双均线 CTA 与布林带均值回归` | 444 |
| `阶段三——期现资金费率套利：Spot Long + Perp Short` | 484 |
| `阶段四——从本地回测到模拟盘` | 527 |
| `回测五大陷阱` | 593 |
| `未来函数（Look-Ahead Bias）` | 598 |
| `生存者偏差（Survivorship Bias）` | 613 |
| `手续费与滑点低估` | 621 |
| `参数过拟合（Overfitting）` | 629 |
| `市场非平稳性（Non-Stationarity）` | 654 |
| `学习路线图与资源` | 663 |
| `推荐书籍` | 666 |
| `课程与工具` | 674 |
| `社区与数据源` | 683 |
| `反诈骗提醒（再次强调）` | 691 |
| `附录` | 702 |

`Docs/tex/generate_figures.py` functions:

| Function | Line |
|---|---|
| `configure_fonts()` | 87 |
| `assert_no_missing_glyphs()` | 162 |
| `save_pdf()` | 186 |
| `load_dataset()` | 216 |
| `run_sim()` | 221 |
| `utc_naive()` | 241 |
| `date_nums()` | 245 |
| `equity_array()` | 249 |
| `fill_fee_by_bar()` | 255 |
| `apply_date_axis()` | 264 |
| `plot_candles()` | 275 |
| `legend_line()` | 327 |
| `_window_max_drawdown_pct()` | 337 |
| `_window_sharpe()` | 348 |
| `_window_cagr_pct()` | 375 |
| `compute_split_summary()` | 392 |
| `make_fig01()` | 474 |
| `make_fig02()` | 696 |
| `make_fig03()` | 814 |
| `make_fig04()` | 922 |
| `make_fig05()` | 1086 |
| `make_fig06()` | 1269 |
| `signal_close_of()` | 1520 |
| `_rgba_frame()` | 1529 |
| `_save_gif()` | 1535 |

### 4.22 Tests

| File | Focus | Line count |
|---|---|---|
| `tests/test_simulator.py` | 34 test functions: anti-cheat, fees, DCA benchmarks, funding conservation, delta neutrality, margin edge cases, metrics, validation, **OOS split math/flags/partition** | 1337 |
| `tests/test_server.py` | 13 test functions: endpoints (incl. `/api/dataset/<id>`), `/api/fetch`, CORS, errors, static traversal guard | 366 |

## 5. Fast Lookup by Task

| If you need to… | Open |
|---|---|
| Change a strategy formula, metric or OOS rule | `Docs/CONTRACT.md` → `engine/simulator.py` → `web/js/simulator.js` → `tests/test_simulator.py` → `bash scripts/check_parity.sh` |
| Add a fixture or timeframe | `engine/fixture.py` → regenerate → `Docs/CONTRACT.md` §1 |
| Add an API endpoint | `engine/server.py` (`_route_get`/`_route_post`) → `tests/test_server.py` → `web/js/bridge.js` → CONTRACT §8 |
| Change Overview / Profile / Tour / Theater | `Docs/UI_SPEC_ITER2.md` → `web/js/{overview,profile,tour,theater}.js` → `web/styles.css` §Iteration 2 (line ~2185+) |
| Change replay animation or captions | `web/js/theater.js` (`syncTriggers`, `narrateForPosition`, `render`, `frame`) |
| Change Stage 1–4 copy/sliders | `web/js/stages.js` + `web/js/pedagogy.js` |
| Restyle base workbench | `Docs/UI_SPEC.md` → `web/styles.css` → `web/index.html` |
| Edit textbook prose or figures | `Docs/量化交易入门.md` is archived → edit `Docs/tex/量化交易入门.tex` + `Docs/tex/generate_figures.py`, recompile PDF |
| Add a desktop IPC command | `web/js/bridge.js` (`invokeTauri`) + `AGENTS.md` §5.4 |
