# File Scan — QuantAtelier Architecture Index

Read this before grepping the repo: directory tree, entry points, symbol/line index. Line numbers drift as code
changes; when a row looks stale, re-grep with `grep -n "<symbol>" <file>`. Rules live in `AGENTS.md`; numeric
definitions in `Docs/CONTRACT.md` (including §11 Tauri 2 IPC); Iteration-2 UI architecture in
`Docs/UI_SPEC_ITER2.md`.

## 1. Architecture Overview

```
                 (offline / deterministic)                (live public REST: binance | okx)
            engine/fixture.py  ──►  data/fixtures/*.json  ◄── engine/data_fetcher.py ──► data/cache/*.json
                    │                        │                        ▲
                    │                        ├─► HTTP API /api/*      │ (same cache schema)
                    │                        │   (engine/server.py)   │
                    ▼                        ▼                        │
        web/data/sample_market_data.js   engine/simulator.py    src-tauri/ (Tauri 2, pure Rust)
        (window.QUANT_ATELIER_SAMPLE)            │             ├─ commands.rs (qa_health, qa_list_datasets,
                    │                            │             │   qa_get_dataset, qa_fetch_market, qa_paper_status)
                    │                            │             ├─ storage.rs (data dir, path safety, atomic cache)
                    │                            │             └─ fetcher.rs (reqwest Binance/OKX + funding)
                    ▼                            ▼                        │
        web/js/simulator.js  (JS mirror: identical formulas, validation, OOS split)
                    │
                    ▼
        web/js/bridge.js  ── three modes: 'tauri' (桌面引擎已连接) | 'connected' (本地引擎已连接) | 'offline' (离线教学模式)
                    │
                    ├── Tauri IPC: invoke qa_* commands; postSimulate runs local JS simulator (zero Python runtime)
                    ├── HTTP: /api/health, /api/datasets, /api/dataset/<id>, /api/simulate, /api/fetch, /api/paper/status
                    └── Offline: bundled sample + JS mirror
                    ▼
        web/app.js  ── stage 0 Overview (overview.js + theater.js Trade Replay Theater + capital mirror donut)
                    ├── profile drawer (profile.js: identity, 资金配置 donut, mastery, risk, telemetry)
                    ├── capital logic + SVG donut (capital.js) + shared in-memory paper store (paper.js)
                    ├── guided tour (tour.js)
                    ├── stages 1–4 (stages.js + charts.js + ui.js + pedagogy.js); Stage 4 reserve guardrail
                    └── basics drawer (basics.js)
   Docs/tex/generate_figures.py ──► Docs/tex/assets/fig01..06*.pdf + anim_*.gif ──► xelatex ──► Docs/量化交易入门.pdf
   (Docs/tex/量化交易入门.tex and Docs/量化交易入门.pdf contain manual user edits — strictly read-only.)
```

## 2. Directory Tree

```
QuantAtelier/
├── README.md                         # Brief Simplified Chinese overview + quick start (Python/HTTP/Tauri 2)
├── AGENTS.md                         # English engineering/collaboration contract
├── File_Scan.md                      # This file (English architecture + line index)
├── Docs/
│   ├── 量化交易入门.pdf               # Compiled illustrated textbook (27 pages, user-edited, protected)
│   ├── 量化交易入门.md                 # Archived plain-text backup (banner at line 1, unmaintained)
│   ├── tex/
│   │   ├── 量化交易入门.tex            # XeLaTeX source (user manual edits — DO NOT touch/recompile)
│   │   ├── generate_figures.py       # matplotlib + pillow figure/GIF generator (macOS + Windows CJK fonts)
│   │   └── assets/                   # fig01..fig06 PDFs + anim_trade_replay.gif + anim_fee_drag.gif
│   ├── CONTRACT.md                   # Dataset/formula/OOS/metrics/API contract (§8 HTTP, §11 Tauri IPC)
│   ├── UI_SPEC.md                    # Base "Swiss Quant Ledger" UI spec (agy T01)
│   ├── UI_SPEC_ITER2.md              # Logo / Overview / Profile / Theater / Tour spec (agy T04)
│   ├── HANDOFF_SUMMARY.md            # Chinese handoff summary (current task: probability tutorial) + circuit-breaker audit
│   ├── CHANGED_FILES.md              # Chinese changed-file inventory
│   ├── Next_Step.md                  # Chinese follow-up backlog
│   └── 概率教程/
│       ├── probability_finance_tutorial.html  # Single-file interactive tutorial (5 modules, 20 topics, 28 problems,
│       │                                      #   3 Canvas demos, 10 inline SVG figures, KaTeX CDN + offline fallback)
│       └── probability_finance_tutorial.tex   # XeLaTeX twin (ctexart + tikz, 46 pages, 20 TikZ figures)
├── scripts/
│   ├── check_parity.py               # Cross-platform (Win/macOS/Linux) JS ↔ Python parity harness (36 cases)
│   └── check_parity.sh               # Unix twin of scripts/check_parity.py (36 cases, tolerance 2e-4)
├── src-tauri/                        # Tauri 2 pure-Rust desktop shell (embeds ../web, zero Python runtime)
│   ├── Cargo.toml / Cargo.lock       # package quantatelier, lib quantatelier_lib, bin QuantAtelier
│   ├── build.rs                      # tauri_build::build()
│   ├── tauri.conf.json               # productName QuantAtelier, identifier com.toutais.quantatelier, 1360x860
│   ├── capabilities/default.json     # minimal capability: core:default for window "main"
│   ├── icons/                        # generated from web/assets/favicon.svg (icon.ico, icon.icns, PNGs, mobile)
│   ├── src/
│   │   ├── main.rs                   # windows_subsystem release + quantatelier_lib::run()
│   │   ├── lib.rs                    # Tauri builder + generate_handler![qa_* commands]
│   │   ├── commands.rs               # qa_health, qa_list_datasets, qa_get_dataset, qa_fetch_market, qa_paper_status
│   │   ├── storage.rs                # data dir resolution, path safety, list/load, atomic cache, gap detection
│   │   └── fetcher.rs                # validation, bar normalization, Binance/OKX klines/funding, proxy/retry
│   └── target/                       # git-ignored Cargo build output (release exe: target/release/QuantAtelier.exe)
├── data/
│   ├── .gitkeep
│   ├── fixtures/                     # 12 tracked fixtures (BTC/ETH/SOL × 15m/1h/4h/1d), 6,150 bars
│   └── cache/                        # Git-ignored live fetch cache (Python + Rust both write here)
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
│   ├── styles.css                    # Tokens, layouts, theater, profile drawer, capital donut, tour, responsive
│   ├── app.js                        # Entry: stage routing 0..4, triple-mode badge/footer, tour wiring
│   ├── assets/favicon.svg            # Standalone favicon + Tauri icon source
│   ├── js/
│   │   ├── bridge.js                 # Triple-mode detection + dataset preload + simulate/fetch/paper/Tauri IPC
│   │   ├── simulator.js              # JS mirror of engine/simulator.py (incl. OOS split)
│   │   ├── indicators.js             # sma / popStd(ddof=0) / bollinger / sampleStd(ddof=1)
│   │   ├── charts.js                 # Price/Equity/Drawdown/Funding/Basis Canvas charts
│   │   ├── basics.js                 # Stage 0 drawer: candle/spread/fees/slippage labs
│   │   ├── ui.js                     # Formatters + builders + term popovers
│   │   ├── pedagogy.js               # Glossary + dynamic "为什么" callouts (Stage 4 triple-mode/risk aware)
│   │   ├── capital.js                # 4-bucket capital math + interactive SVG donut component
│   │   ├── paper.js                  # Shared in-memory Stage 4 paper position store (margin locked)
│   │   ├── profile.js                # Toutais Quant Profile drawer + capital settings/mastery/telemetry
│   │   ├── overview.js               # Stage 0 Overview dashboard (hero theater, KPIs, capital mirror, path)
│   │   ├── theater.js                # Trade Replay Theater engine (Canvas price + equity, rAF)
│   │   ├── tour.js                   # 4-step spotlight guided tour
│   │   └── stages.js                 # Stage 1–4 controllers (Stage 4 paper trading + reserve guardrail)
│   └── data/sample_market_data.js    # Generated bundle: window.QUANT_ATELIER_SAMPLE (12 datasets)
├── pyproject.toml                    # uv project: zero runtime deps, dev pytest>=8, 3 console scripts
├── uv.lock
├── .env.example / .gitattributes / .gitignore
└── .ai_handoff/                      # Git-ignored English handoff sheets + INDEX.md telemetry
```

## 3. Entry Points

| Command | Purpose |
|---|---|
| `uv run python -m engine.server [--host 127.0.0.1] [--port 8787]` | Start local Python engine + static web bridge |
| `uv run quantatelier-server` | Same via console script |
| `uv run python -m engine.fixture [--out data/fixtures] [--js web/data/sample_market_data.js] [--seed N]` | Regenerate deterministic fixtures + JS bundle |
| `uv run python -m engine.data_fetcher --symbol ETHUSDT --timeframe 4h --limit 500 --source binance\|okx\|fixture` | Fetch live public klines/funding into `data/cache/` |
| `uv run pytest -v` | Full Python test suite (96 tests) |
| `uv run python scripts/check_parity.py` | Cross-platform JS ↔ Python parity (36 cases; non-zero exit on mismatch) |
| `bash scripts/check_parity.sh` | Unix twin of parity harness |
| `python3 -m http.server 8000 -d web` | Offline-only web app without the engine |
| `cd src-tauri && cargo test` | Rust unit tests (29 pass, 2 live network tests ignored by default) |
| `cd src-tauri && cargo test live_fetch_binance_smoke -- --ignored --nocapture` | Live Binance fetch smoke via Rust reqwest |
| `cd src-tauri && cargo test live_fetch_okx_smoke -- --ignored --nocapture` | Live OKX fetch smoke via Rust reqwest |
| `cd src-tauri && cargo tauri build --no-bundle` | Build release exe with embedded `web/` assets (`src-tauri/target/release/QuantAtelier.exe`) |
| `src-tauri/target/release/QuantAtelier.exe` | Desktop app (or Windows shortcut `%USERPROFILE%\\Desktop\\QuantAtelier.lnk`) |
| `uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py` | Regenerate figures + GIFs (only when explicitly requested; existing assets protected) |
| `cd Docs/tex && /Library/TeX/texbin/xelatex 量化交易入门.tex` | Compile illustrated PDF (manual `.tex`/`.pdf` currently protected — do not run) |

## 4. Symbol & Line Index

### 4.1 `engine/simulator.py` (pure, no I/O — unchanged since Iteration 2)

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

### 4.2 `engine/server.py` (stdlib HTTP bridge — unchanged)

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

### 4.3 `engine/fixture.py` (unchanged)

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

### 4.4 `engine/data_fetcher.py` (unchanged)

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

| File | Symbols / lines |
|---|---|
| `scripts/check_parity.py` (659 lines) | `load_fixture` 66, `make_bars` 73, `make_dataset` 90, `request` 112, `build_payload` 133, `run_python_cases` 418, `run_node_cases` 438, `compare` 469, `compare_results` 525, `main` 605 |
| `scripts/check_parity.sh` (606 lines) | Unix twin: same 36 cases (main 16 / edge 3 / validation 11 / OOS 6) |

### 4.6 `src-tauri/` (Tauri 2 pure-Rust backend)

| File | Symbols / lines |
|---|---|
| `tauri.conf.json` | `productName: QuantAtelier`, `identifier: com.toutais.quantatelier`, `frontendDist: "../web"`, `withGlobalTauri: true`, window 1360x860 / min 1024x680 / decorations true / title `QuantAtelier 量化工坊` |
| `capabilities/default.json` | capability `default`, window `main`, permissions `["core:default"]` |
| `Cargo.toml` | lib `quantatelier_lib`, bin `QuantAtelier`; deps tauri 2, reqwest 0.12 (rustls native roots), tokio time, serde/serde_json |
| `src/main.rs` (5) | release `windows_subsystem`, calls `quantatelier_lib::run()` |
| `src/lib.rs` (22) | `run()` L11 registers 5 commands |
| `src/commands.rs` (252) | `qa_health` 54, `qa_list_datasets` 77, `qa_get_dataset` 86, `parse_string_arg` 93, `qa_fetch_market` 110, `qa_paper_status` 126 |
| `src/storage.rs` (1204) | `timeframe_ms` 35, `timeframe_rank` 43, `detect_missing_bars` 200, `gap_report` 235, `validate_dataset_id` 244, `resolve_data_dir_impl` 308, `resolve_data_dir` 337, `load_dataset` 366, `list_datasets` 482, `write_cache_json` (atomic, symlink-safe) 541 |
| `src/fetcher.rs` (1422) | `normalize_symbol` 65, `validate_timeframe` 81, `validate_source` 92, `validate_limit` 103, `parse_limit_value` 114, `normalize_bars` 152, `bars_to_values` 206, `fetch_fixture` 264, `env_proxy_url` 332, `build_client` 351, `http_get_json` 382, `fetch_binance_klines` 446, `fetch_binance_funding` 529, `fetch_okx_klines` 627, `fetch_okx_funding` 739, `fetch_and_cache` 857, tests 927 (live tests: `live_fetch_binance_smoke`, `live_fetch_okx_smoke`, both `#[ignore]`) |

### 4.7 `web/index.html` landmarks (213 lines, unchanged)

| Element | Line |
|---|---|
| `#open-profile` | 21 |
| `#brand-home` | 34 |
| `#mode-badge` | 57 |
| `#open-tour` | 63 |
| `#open-basics` | 69 |
| `#tab-stage-0`..`#tab-stage-4` | 84 / 97 / 110 / 123 / 138 |
| `#stage-body` / `#app-error` | 151 / 152 |
| `#stage-0`..`#stage-4` | 155 / 162 / 170 / 178 / 186 |
| `#footer-data` | 199 |
| `#profile-root` / `#basics-root` / `#tour-root` / `#toast-root` | 203 / 204 / 205 / 206 |
| inline SVG logo (`svg.brand-logo`) | 39 |
| favicon link | 11 |
| classic sample script | 213 |
| app module entry | 214 |

### 4.8 `web/app.js` (329 lines)

| Symbol | Line |
|---|---|
| `updateModeBadge()` (tauri/connected/offline) | 57 |
| `updateFooter()` | 83 |
| `handleActiveDataset()` | 116 |
| `selectInitialDataset()` | 123 |
| `setActiveStage()` | 139 |
| `wireNav()` | 177 |
| `mountStages()` | 195 |
| `showStartupError()` | 225 |
| `bootstrap()` | 251 |

### 4.9 `web/js/bridge.js` (573 lines — triple-mode bridge)

| Symbol | Line |
|---|---|
| `getTauriInvoke()` | 30 |
| `normalizeTauriError()` | 48 |
| `getMode()` / `isEngineConnected()` / `getModeInfo()` | 104 / 108 / 112 |
| `onModeChange()` | 116 |
| `getSample()` / `getSampleMeta()` / `listOfflineDatasets()` | 123 / 149 / 175 |
| `detectMode()` (Tauri-first, then `/api/health` probe) | 232 |
| `preloadEngineDatasets()` / `preloadTauriDatasets()` | 288 / 313 |
| `listDatasets()` | 332 |
| `getDataset()` | 369 |
| `postSimulate()` (Tauri → local JS simulator) | 402 |
| `postFetch()` (Tauri `qa_fetch_market`; fixture-collision guard) | 436 |
| `getPaperStatus()` | 498 |
| `invokeTauri()` / `saveToTauri()` | 539 / 554 |

### 4.10 `web/js/capital.js` (622 lines) & `web/js/paper.js` (68 lines)

| Symbol | Line |
|---|---|
| `DEFAULT_CAPITAL` / `CAPITAL_LIMITS` / `CAPITAL_SLICES` | 6 / 8 / 13 |
| `normalizeCapital()` | 39 |
| `computeCapitalAllocation()` | 59 |
| `buildDonutSlices()` | 122 |
| `createCapitalDonut()` (SVG donut, legend buttons, breach arc, a11y) | 213 |
| `paper.js`: `getPaperPositions` / `getMarginLocked` | 20 / 25 |
| `paper.js`: `nextPaperPositionId` / `addPaperPosition` / `removePaperPosition` / `subscribePaper` | 33 / 39 / 54 / 64 |

### 4.11 `web/js/simulator.js` (1143 lines — unchanged formulas)

| Symbol | Line |
|---|---|
| `STRATEGIES / DEFAULT_PARAMS` | 7 |
| `normalizeConfig()` | 46 |
| `computeMetrics()` | 125 |
| `extractBars()` | 261 |
| `finishResponse()` | 297 |
| `windowTotalReturnPct()` / `windowCagrPct()` | 328 / 333 |
| `windowMaxDrawdownPct()` / `windowSharpe()` | 349 / 363 |
| `equityReturns()` / `buildSplit()` | 383 / 392 |
| `simulateDca()` / `simulateDualMa()` / `simulateBollinger()` | 470 / 603 / 711 |
| `emptyFundingExtras()` / `simulateFundingArb()` | 833 / 863 |
| `simulate() — public entry` | 1099 |

### 4.12 `web/js/indicators.js` / `charts.js` (unchanged)

| Symbol | Line |
|---|---|
| `indicators.js`: `barHours` / `sma` / `popStd` / `bollinger` / `maxDrawdown` / `sampleStd` | 12 / 20 / 36 / 56 / 74 / 90 |
| `charts.js`: `PAD / COLORS` 9, `niceScale` 68, `seriesToValues` 128, `BaseChart` 271, `PriceChart` 558, `EquityChart` 803, `DrawdownChart` 924, `FundingChart` 1007, `BasisChart` 1086, factories 1152 |

### 4.13 `web/js/stages.js` (2873 lines)

| Symbol | Line |
|---|---|
| `CAPITAL / DEFAULT_FEE / DEFAULT_SLIP` | 61 |
| `makePanel()` / `makeChartCard()` / `makeField()` / `makeToolbarSelect()` | 67 / 83 / 125 / 156 |
| `createStage1()` | 239 |
| `createStage2()` — dual-MA / Bollinger + OOS split UI | 586 |
| `createStage3()` — funding arb | 1398 |
| `createStage4()` — paper trading, shared `paper.js` store, reserve guardrail | 1956 |
| `updateTicketCapital()` (`#s4-available-capital`) | 2309 |
| `checkReserveRisk()` (`reserve-risk` keyed guardrail) | 2569 |
| `applyPaperOrder()` (exposure + reserve interception, guidance log) | 2594 |
| `updateFetchAvailability()` / `renderLessons()` | 2685 / 2705 |

### 4.14 `web/js/overview.js` (385 lines — Stage 0)

| Symbol | Line |
|---|---|
| `initOverview()` | 66 |
| Capital mirror panel (`#overview-capital-donut`, `#overview-capital-edit`, status/rules side) | 154 |
| `renderCapital()` | 306 |

### 4.15 `web/js/profile.js` (985 lines — `Toutais` Quant Profile)

| Symbol | Line |
|---|---|
| Storage keys / `AVATAR_COLORS` / `MASTERY_ITEMS` / `RISK_FIELDS` | 13 / 17 / 19 / 27 |
| `DEFAULT_PROFILE` (includes `capital: {total:10000, reservePct:20}`) | 62 |
| `getProfile()` / `getTelemetry()` | 196 / 200 |
| `getCapitalSettings()` / `setCapitalTotal()` / `setReservePct()` | 204 / 208 / 221 |
| `subscribeProfile()` / `subscribeTelemetry()` | 234 / 240 |
| `setProfileName()` / `setAvatarColor()` / `setMastery()` / `setRisk()` | 246 / 254 / 263 / 272 |
| `resetProfile()` / `resetTelemetry()` | 287 / 293 |
| `recordSimRun()` / `recordReplayDone()` / `recordDataset()` / `recordVisitStage()` / `markStageMastery()` | 304 / 319 / 325 / 332 / 344 |
| `masteryCount()` / `levelForCount()` | 374 / 379 |
| `initProfile()` | 423 |
| `资金配置` drawer section (`#profile-capital-total`, `#profile-reserve-pct`, `#profile-capital-donut`) | 509 |
| `renderCapitalUI()` / `syncProfileUI()` | 777 / 817 |

### 4.16 `web/js/theater.js` / `web/js/tour.js` / `web/js/pedagogy.js` / `web/js/ui.js` / `web/js/basics.js`

| File | Key symbols / lines |
|---|---|
| `theater.js` (1713) | `createTheater` 417, `updateUI` 794, `syncTriggers` 821, `narrateForPosition` 896, `render` 1214, `frame` 1265, `play/pause/step/resetReplay` 1331/1323/1348, wiring 1586 |
| `tour.js` (509) | `STEPS` 6, `initTour` 51 |
| `pedagogy.js` (330) | `GLOSSARY` 4, `stage1Callouts` 70, `stage2Callouts` 106, `stage3Callouts` 170, `stage4Callouts` 245 (triple-mode aware) |
| `ui.js` (543) | `fmtPct` 8, `fmtUsd` 14, `fmtBps` 24, `fmtNum` 30, `termButton` 67, `initTermTooltips` 157, `createMetricCard` 219, `createSliderRow` 262, `createCallout` 344, `createTable` 370, `createSegmented` 435, `createSwitch` 479, `showToast` 519 |
| `basics.js` (576) | `initBasics` 453, labs: candle 24 / spread 139 / fee 229 / slippage 316 |

### 4.17 `web/styles.css` sections (3709 lines)

| Section | Line |
|---|---|
| Header / Stage 4 paper & guardrails | 114 / 1202 |
| Iteration 2 — SVG brand, profile chip, two-zone nav | 2185 |
| Overview dashboard / Trade Replay Theater | 2318 / 2446 |
| Profile slide-over drawer (left) / Guided Tour | 2614 / 2861 |
| Stage 2 split comparison / Startup error / Iteration 2 responsive | 2962 / 3067 / 3100 |
| **Capital allocation donut + profile/overview/ticket integration (Iteration 3)** | 3219 |
| Capital responsive + reduced-motion rules | 3646–3709 |

### 4.18 Textbook pipeline (`Docs/tex/generate_figures.py`, 1802+ lines)

| Function | Line |
|---|---|
| `CJK_CANDIDATES` (macOS fonts then Windows YaHei/SimHei/SimSun/KaiTi) | 74 |
| `configure_fonts()` / `assert_no_missing_glyphs()` / `save_pdf()` | 91 / 166 / 190 |
| `load_dataset()` / `run_sim()` / `utc_naive()` / `date_nums()` / `equity_array()` / `fill_fee_by_bar()` / `apply_date_axis()` | 220 / 225 / 245 / 249 / 253 / 259 / 268 |
| `plot_candles()` / `legend_line()` | 279 / 331 |
| OOS helpers `_window_max_drawdown_pct` 341, `_window_sharpe` 352, `_window_cagr_pct` 379, `compute_split_summary` 396 | — |
| `make_fig01()`..`make_fig06()` | 478 / 700 / 818 / 926 / 1090 / 1273 |
| `signal_close_of` / `_rgba_frame` / `_save_gif` | 1524 / 1533 / 1539 |
| `make_anim_trade_replay()` / `make_anim_fee_drag()` / `main()` | 1572 / 1713 / 1802 |

`Docs/tex/量化交易入门.tex` sections (protected manual edit source): `前言与免责声明` 171, `加密市场微观结构` 189,
`订单簿与买卖价差` 218, `Maker 与 Taker 手续费` 238, `滑点` 250, `资金费率` 281, `保证金、杠杆与强平机制` 299,
`期望值、净收益与摩擦成本` 332, `四阶段渐进策略课程` 404, `DCA` 419, `双均线 / 布林带` 444, `资金费率套利` 484,
`模拟盘` 527, `回测五大陷阱` 593, `学习路线图` 663, `附录` 702.

### 4.19 `Docs/CONTRACT.md` sections (419 lines)

| Section | Line |
|---|---|
| §1 Dataset Schema / §2 Simulation Request / §3 Anti-Cheat / §4 Strategy Formulas | 6 / 35 / 71 / 80 |
| §5 Trades & Fills / §6 Metrics / §7 Simulation Response | 205 / 216 / 232 |
| §8 HTTP API | 258 |
| §9 `web/js/` Module Layout | 271 |
| §10 Python Package Layout / §10.1 Live Fetch Verification | 290 / 307 |
| **§11 Tauri 2 Desktop IPC Contract** (11.1 modes / 11.2 commands / 11.3 data dir & path safety / 11.4 parity tooling) | 358 (365 / 376 / 399 / 411) |

### 4.20 Tests

| File | Focus | Line count |
|---|---|---|
| `tests/test_simulator.py` | 34 test functions: anti-cheat, fees, DCA benchmarks, funding conservation, delta neutrality, margin edge cases, metrics, validation, **OOS split math/flags/partition** | 1337 |
| `tests/test_server.py` | 13 test functions: endpoints (incl. `/api/dataset/<id>`), `/api/fetch`, CORS, errors, static traversal guard | 366 |

### 4.21 Probability tutorial (`Docs/概率教程/`)

Twin deliverables built from one curriculum; no build step, no runtime dependency. HTML sections in document
order: `#sec-intro` (hero + 5 stats) → `#sec-demos` (`#demo-lln`, `#demo-tail`, `#demo-kelly` with `#demoKelly` /
`#demoKellyRuin` canvases) → `#sec-toc-map` (BUPT textbook TOC map, 11 chapters) → `#m1`..`#m4` (20 topic cards,
ids `m11`..`m46`) → `#m5` (28 problem cards `p01`..`p28`) → `#sec-traps` (16-row trap table) → `#sec-refs`.

| Part | Where | Notes |
|---|---|---|
| Theme / layout tokens | HTML `<style>` block (inline) | `:root` + `[data-theme="dark"]`, 2-column grid, sticky TOC, print rules |
| App logic + demos | HTML inline `<script>` (bottom) | `QA_MATH` pure helpers (`normTwoTail`, `tTwoTail` via incomplete beta, `kellyGrowth/Optimal/Zero`, `mulberry32`), theme, filters, TOC spy, 3 Canvas demos |
| Math rendering | KaTeX 0.16.11 CDN (`defer`) + `renderMathInElement` | `.math-inline` / `.math-block` wrappers; `.no-katex` monospace fallback |
| Diagrams (10 unique) | `bayes_tree`, `fat_tail`, `option_payoff`, `kelly` (topic cards) + `markov`, `table_symmetry`, `bayes_tree`, `bid_ask`, `ruin`, `dice`, `game_tree` (problem cards) | agy T09 produced 7 SVG/TikZ pairs; `ruin`/`dice`/`game_tree` hand-coded; SVG marker ids uniquified per figure |
| TeX structure | `probability_finance_tutorial.tex` | `ctexart` + `xeCJK`, `PREAMBLE` macros `\blk`, `\modhead`, `\topichead`, `\trapbox`, `\figph`; 20 `tikzpicture` figures; `longtable` syllabus map + trap table |
| Compile | `cd Docs/概率教程 && xelatex -interaction=nonstopmode -output-directory=<tmp> probability_finance_tutorial.tex` (2 passes) | 46 pages, 0 errors, 0 missing chars, 1 harmless overfull hbox |
| Key numeric anchors | 16.10% Bayes, E(HT)=4 / E(HH)=6, ruin 0.3 & 21, Kelly f*=20% / zero 38.9%, liq 90.45/109.45, pirates (97,0,1,0,2), dice V=4 / 4.25 | codex read-only audit T10c 13/13 PASS |

## 5. Fast Lookup by Task

| If you need to… | Open |
|---|---|
| Change a strategy formula, metric or OOS rule | `Docs/CONTRACT.md` §3–§7 → `engine/simulator.py` → `web/js/simulator.js` → `tests/test_simulator.py` → `uv run python scripts/check_parity.py` |
| Add a fixture or timeframe | `engine/fixture.py` → regenerate → `Docs/CONTRACT.md` §1 |
| Add an HTTP API endpoint | `engine/server.py` (`_route_get`/`_route_post`) → `tests/test_server.py` → `web/js/bridge.js` → CONTRACT §8 |
| Add or change a Tauri IPC command | `src-tauri/src/commands.rs` + `lib.rs` → `commands.rs`/`fetcher.rs`/`storage.rs` tests → `web/js/bridge.js` → CONTRACT §11 |
| Change Windows data-dir / cache safety | `src-tauri/src/storage.rs` (`resolve_data_dir`, `validate_dataset_id`, `write_cache_json`) |
| Change Binance/OKX live fetch | Python: `engine/data_fetcher.py`; Rust: `src-tauri/src/fetcher.rs` (keep payload/validation parity) |
| Change Capital Allocation / donut / reserve guardrail | `web/js/capital.js` → `web/js/paper.js` → `web/js/profile.js` → `web/js/overview.js` → `web/js/stages.js` (`applyPaperOrder`, `checkReserveRisk`) → `web/styles.css` §3219 |
| Change Overview / Profile / Tour / Theater | `Docs/UI_SPEC_ITER2.md` → `web/js/{overview,profile,tour,theater}.js` → `web/styles.css` §2185+ |
| Change replay animation or captions | `web/js/theater.js` (`syncTriggers`, `narrateForPosition`, `render`, `frame`) |
| Change Stage 1–4 copy/sliders | `web/js/stages.js` + `web/js/pedagogy.js` |
| Restyle base workbench | `Docs/UI_SPEC.md` → `web/styles.css` → `web/index.html` |
| Edit textbook prose or figures | `Docs/量化交易入门.md` is archived → only when explicitly asked: `Docs/tex/量化交易入门.tex` + `Docs/tex/generate_figures.py`, recompile PDF (currently protected manual edits) |
| Edit the probability tutorial | `Docs/概率教程/probability_finance_tutorial.html` (CSS inline, JS at bottom, `QA_MATH` helpers) and its twin `probability_finance_tutorial.tex`; keep 20 topics / 28 problems / 10 diagrams in sync; recompile TeX twice, `node --check` the inline JS |
| Rebuild desktop exe after web changes | `cd src-tauri && cargo tauri build --no-bundle` → `src-tauri/target/release/QuantAtelier.exe` |
