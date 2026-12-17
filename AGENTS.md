# QuantAtelier — Agent & Engineering Contract

Scope: this repository (`QuantAtelier`) is a zero-real-money crypto quant **illustrated textbook + 4-stage web
workbench + animated Trade Replay Theater + Tauri 2 desktop shell** backed by a lightweight stdlib-only Python
engine and a pure-Rust Tauri 2 command layer. Authoritative numeric/API definitions live in `Docs/CONTRACT.md`
(including §11 Tauri 2 IPC); base UI tokens in `Docs/UI_SPEC.md`; Iteration-2 UI architecture (logo, Overview,
`Toutais` profile, Theater, Guided Tour) in `Docs/UI_SPEC_ITER2.md`. Iteration 3 adds Windows localization,
the 4-bucket Capital Allocation donut, and the native desktop build (`src-tauri/`).

## 1. Repository Documentation Hygiene

- Project root keeps **exactly three** markdown docs with zero overlap: `README.md` (brief Simplified Chinese),
  `AGENTS.md` (this file, English), `File_Scan.md` (English architecture + tree + line index).
- Everything else lives under `Docs/`: `量化交易入门.pdf` (tracked, 27 pages), `tex/量化交易入门.tex`,
  `tex/generate_figures.py`, `tex/assets/` (6 PDF figures + 2 GIFs), archived plain-text
  `量化交易入门.md` (header blockquote says it is no longer maintained — do not extend it),
  `CONTRACT.md`, `UI_SPEC.md`, `UI_SPEC_ITER2.md`, `HANDOFF_SUMMARY.md`, `CHANGED_FILES.md`, `Next_Step.md`,
  and `概率教程/` (probability/finance tutorial: `probability_finance_tutorial.html` + `.tex`).
- LaTeX intermediates (`.aux .log .toc .out .fdb_latexmk .fls .synctex.gz .xdv`) are git-ignored: build in a
  temp dir (`cd Docs/tex && xelatex -output-directory=/tmp/... 量化交易入门.tex`) and only copy the final PDF.
- `.ai_handoff/` is git-ignored, 100% English, and holds only `INDEX.md` plus lightweight `T*.md` sheets
  (< 400 words prompt sections). Delete rendered images/PDFs/logs/large JSON there after verification passes.
- Language split: Simplified Chinese for user-facing docs (`README.md`, `Docs/tex/*.tex`, `Docs/*.pdf`,
  `Docs/HANDOFF_SUMMARY.md`, `Docs/CHANGED_FILES.md`, `Docs/Next_Step.md`) and visible UI copy in `web/`;
  **100% English** for `AGENTS.md`, `File_Scan.md`, code comments/docstrings/CLI logs, and `.ai_handoff/**`.

## 2. Multi-Machine Topology & Build Split

Reference machines strictly by logical hostname (`Toutais-Mac`, `Toutais-PC`, `Toutais-Linux`). Real IP
addresses, Tailscale addresses, API keys and credentials belong only in git-ignored `.env` files — never in
tracked files, handoff sheets, docs or commit messages.

| Host | Hardware | Role | Guardrails |
|---|---|---|---|
| `Toutais-Mac` | MacBook Air M1, 256 GB SSD (macOS, Homebrew coreutils `gtimeout`, MacTeX `xelatex`, Chrome) | Primary dev machine; macOS Tauri 2 `.app` builds, LaTeX PDF compilation, live-fetch verification | Keep the local market-data cache compact: BTC/ETH/SOL × `15m`/`1h`/`4h`/`1d` only |
| `Toutais-PC` | Windows 11, Ryzen 5800X + RTX 3070; repo `D:\Code\Project\HTML_EPUB\QuantAtelier`, sibling `Ali_Linux` `D:\Code\Project\HTML_EPUB\Ali_Linux` | Synced via Git; **Windows Tauri 2 release builds** (`src-tauri\target\release\QuantAtelier.exe`), Windows/Linux packaging, heavy compute, live-fetch verification | Run every PowerShell session with UTF-8 pinned (see §2.1); keep external CLI concurrency ≤ 1 inside this repo (other projects may run concurrently on the same host) |
| `Toutais-Linux` | Alibaba Cloud Simple Application Server, Alibaba Cloud Linux 3 — 2 vCPU, 2 GiB RAM (~1.5 GiB free), 40 GiB system disk (~32.5 GiB free), 200 Mbps peak | Phase 2 only: lightweight 24/7 paper-trading daemon + scheduled data collector | **NEVER compile Rust** (no `cargo`, no Tauri build) and **never run heavy ML / grid-search / matplotlib figure builds** on this host |

Connectivity across all three hosts uses Tailscale. Host names resolve through MagicDNS or git-ignored `.env`.

### 2.1 Windows PowerShell UTF-8 Session Prefix (`Toutais-PC`)

```powershell
chcp 65001 | Out-Null; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $env:PYTHONUTF8 = "1"
```

Use this prefix before every PowerShell session that invokes `agy-lock.py`, `codex`, `claude`, Python scripts,
or `cargo` outputting Chinese text. Always read Chinese-bearing repo files as UTF-8 (`Get-Content -Encoding UTF8`
or Python `encoding="utf-8"`) to prevent CP936 mojibake loops. On `Toutais-PC` the repo lives at
`D:\Code\Project\HTML_EPUB\QuantAtelier`; `uv` is installed at `C:\Python314\Scripts\uv.exe`.

### 2.2 `Ali_Linux` Cloud Deployment Contract (future Phase 2 work)

All cloud deployment artifacts for `Toutais-Linux` MUST reuse the sibling IaC repository
`Ali_Linux` (on `Toutais-PC`: `D:\Code\Project\HTML_EPUB\Ali_Linux`; on `Toutais-Mac`:
`/Users/toutais/Desktop/Code/HTML/Ali_Linux`). Read-only reference from this repo; never modify it from here:

- Copy `stacks/_template/` → `stacks/<service>/`; never invent a new layout. Each stack carries
  `docker-compose.yml` (top-level `name:` equals the stack dir; regex `^[a-z0-9][a-z0-9-]*$`; `restart: always`;
  `json-file` logs capped `max-size: "10m"` / `max-file: "3"`; pinned image tag or digest; required env
  `SERVICE_IMAGE`, `SERVICE_PORT`, `SERVICE_DATA_DIR`), `.env.example`, and a live `.env` that is never committed.
- Deploy only through stack-scoped `scripts/deploy.sh <stack> [--dry-run] [--use-reverse-proxy]`
  (PowerShell twin `deploy.ps1`), which packages the stack to `/opt/ops/stacks/<service>` and runs
  `docker compose up -d --remove-orphans` for that stack only.
- Inspect only through read-only `scripts/healthcheck.sh` (SSH reachability, container status, ports, Tailscale
  state, remote disk usage warning at ≥ 85% root filesystem usage; non-zero exit on failure).
- **Do not touch other stacks**: never restart or `docker compose down` another project, never run
  `docker system prune` / `volume prune` / `image prune -a`, never delete `/opt/ops`, and never mount or modify
  the `derper` stack or `/var/run/tailscale/tailscaled.sock`. Every `ssh`/`scp` call redirects stdin
  (`< /dev/null` or `ssh -n`).
- Bootstrap only via idempotent `scripts/remote/bootstrap-docker.sh`; never expose Docker 2375/2376.

## 3. Secret & Environment Boundary

- Never write to `~/.pi/agent/auth.json`, `~/.pi/agent/models.json`, `~/.claude/settings.json`,
  `~/.codex/config.toml`, `~/.ssh/config`, or override local proxy/auth configs (`ccswitch`).
- Never inject custom `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL`; inherit exported proxy variables
  (`http_proxy`, `https_proxy`, `ALL_PROXY`) as-is. External agent CLIs always get `< /dev/null`.
- Browser-side profile/telemetry data lives only in `localStorage` (`qa.profile.v1`, `qa.telemetry.v1`,
  `qa.tour.v1`) — usernames/avatar colors/mastery/risk settings/capital settings (`{total, reservePct}`) are
  non-secret and never exported to the repo.
- `.env` is git-ignored; `.env.example` holds placeholders only. Never `git add -f .env` or `.ai_handoff/`.
- `data/cache/` is git-ignored; only `data/fixtures/` is tracked (`data/*` ignored, `!data/fixtures/`). The
  Tauri backend writes the same cache files (or `<app_data>/com.toutais.quantatelier/data/cache` when run outside
  the repo); never commit cache files, `src-tauri/target/`, or `src-tauri/gen/`.

## 4. Encoding & Line Endings

- All text files: UTF-8 without BOM, LF line endings (enforced by `.gitattributes`: `* text=auto eol=lf`,
  `*.ps1` CRLF, binaries marked).
- Pre-commit check: `grep -rlI $'\r' --include='*.md' --include='*.py' --include='*.js' --include='*.css' --include='*.html' --include='*.tex' . | grep -v '.venv'`.

## 5. Data, Engine & Web Contracts (summary — `Docs/CONTRACT.md` is authoritative)

### 5.1 Dataset schema & sources

`{dataset_id, symbol, timeframe, start, end, bars:[[t,o,h,l,c,v],...], funding:[[t,rate],...]|null, basis_bps:[[t,bps],...]|null}`.
`t` = bar **open** time in Unix ms UTC, strictly ascending; `funding` = 8-hour settlements (decimal per 8h, UTC
00/08/16). Fixtures: `{BTCUSDT,ETHUSDT,SOLUSDT} × {15m:480, 1h:720, 4h:450, 1d:400}`; `1h`+`4h` carry funding +
basis. Python reads `data/fixtures/<id>.json` then `data/cache/<id>.json`; browser reads
`window.QUANT_ATELIER_SAMPLE` from generated `web/data/sample_market_data.js` (never hand-edit). Live fetch
(`source=binance|okx`) verified working from `Toutais-Mac` (see CONTRACT §10.1); when a fetched dataset shares an
id with a fixture, `list_datasets` prefers the fixture and cache write still overwrites `data/cache/<id>.json`.

### 5.2 Anti-cheat execution rule (non-negotiable)

1. Signals use bars `0..t` closes only — no bar `> t` may be read.
2. Orders from a signal at bar `t` close fill at **bar `t+1` open**: buy `open*(1+slip)`, sell `open*(1-slip)`.
3. Fee: `|qty| * fill * fee_rate`, `fee_rate = fee_bps/10000`; equity marked at every close;
   `equity[0] = initial_capital`.
4. `dual_ma`: long-only all-in, warm-up `t >= slow-1`, `sma_fast > sma_slow` target long, cooldown after exit
   (`t >= last_exit_bar + cooldown_bars`).
5. `bollinger`: long-only all-in, population std (`ddof=0`), entry when `close < lower`, exit when
   `close > mid` or close-based stop `close <= entry_fill*(1 - stop_loss_pct/100)`.
6. `dca`: buys every `interval_bars` bars at `t+1` open; `extras.benchmarks` carries `buy_hold` + `frictionless`.
7. `funding_arb`: `notional = capital/(1 + 1/perp_leverage)`, `perp_qty = spot_qty` (exact base delta
   neutrality), perp fee on its own filled notional, funding cashflow `perp_qty * perp_price[i] * (rate + funding_shift)`
   at the last bar with `t <= event_t` (`i >= 1`), margin bucket `notional/lev - perp_fee`,
   `margin_ratio_pct = (margin_bucket + funding_cum + perp_unreal)/notional*100`, exit at final close.
8. **In-Sample / Out-of-Sample split** (`split_ratio` 0.0..0.9, default 0.0 on `dual_ma` + `bollinger`, §4.5):
   `split_idx = floor(n*(1-ratio))`; reporting-only partition over the same run; window returns seeded with the
   preceding window's closing equity; drawdown peak seeded per window; Sharpe uses the window's per-bar returns
   with `ddof=1`; trades partition by `entry_t`; `degradation_pct = is_ret - oos_ret`;
   `overfit_flag = (is>0 and oos<0) or degradation >= 20`; warnings `insufficient_split_data` /
   `overfit_suspected`; `extras.split` is ALWAYS present (`null` for `dca`/`funding_arb`/disabled).
9. Metrics (both languages): `total_return_pct`, `cagr_pct`, `max_drawdown_pct`, `sharpe` (`ddof=1`, annualized
   `sqrt(bars_per_year)`), `win_rate_pct`, `profit_factor` (cap `99.9`), `total_fees`, `fee_drag_pct`,
   `turnover_ratio`, `num_trades`, `final_equity`.
10. **JS/Python parity is mandatory** and checked by cross-platform `uv run python scripts/check_parity.py`
    (Windows/macOS/Linux; Unix twin `bash scripts/check_parity.sh`; 36 cases, tolerance 2e-4):
    any formula/validation/metric change lands in *both* `engine/simulator.py` and `web/js/simulator.js` with
    matching validation errors (no numeric strings, integral int params, JSON booleans, `params` object, bars
    need ≥ 6 fields with finite `t/open/close`, timeframe ∈ {15m,1h,4h,1d}).

### 5.3 HTTP API (`engine/server.py`, default `127.0.0.1:8787`)

- `GET /` + static `web/`; `GET /api/health`; `GET /api/datasets`; `GET /api/dataset/<dataset_id>`
- `POST /api/simulate` → `{strategy, dataset_id, params, initial_capital, fee_bps, slippage_bps}` → `metrics`,
  `equity`, `drawdown`, `fills`, `trades`, `extras`, `warnings` (floats rounded to 6 dp)
- `POST /api/fetch` → `{symbol, timeframe, source: "binance"|"okx"|"fixture", limit}`; upstream failure → 502
- `GET /api/paper/status` → Phase 2 placeholder (`phase: "phase_2_planned"`) that the `Toutais-Linux` daemon must
  later serve with the same schema.
- Errors: `{"error":{"code","message"}}`; CORS `*` for GET/POST/OPTIONS.

### 5.4 Web & Tauri 2 desktop rules

- `web/` stays a zero-bundler, zero-CDN site: relative ES modules, no `node_modules`, no build step, no external
  fonts; Tauri 2 packages `web/` directly via `src-tauri/tauri.conf.json` (`frontendDist: "../web"`, 1360x860,
  min 1024x680, `decorations: true`, `withGlobalTauri: true`). Icons under `src-tauri/icons/` are generated from
  `web/assets/favicon.svg`; never hand-edit generated icons.
- **Triple-mode bridge** (`web/js/bridge.js`): `detectMode()` selects `'tauri'` (badge `桌面引擎已连接`),
  `'connected'` (badge `本地引擎已连接`) or `'offline'` (badge `离线教学模式`). Export `isEngineConnected()` and
  treat `tauri` as engine-connected everywhere (fetch enabled, mode copy). Tauri detection uses
  `window.__TAURI__.core.invoke` (fallback `window.__TAURI_INTERNALS__.invoke`) with snake_case arguments;
  `qa_health`, `qa_list_datasets`, `qa_get_dataset`, `qa_fetch_market`, `qa_paper_status` mirror `/api/*` shapes
  verbatim (CONTRACT §11). Tauri mode runs simulations locally through parity-verified `web/js/simulator.js`
  (zero Python dependency). Keep HTTP paths, envelopes and errors identical across all three modes.
- **Tauri Rust backend** (`src-tauri/src/{lib,main,commands,storage,fetcher}.rs`): capabilities are minimal
  (`core:default` only, no fs/shell/http plugins). All command errors serialize as `{"error":{"code","message"}}`.
  Data directory priority: `QA_DATA_DIR` → ancestor search of cwd/exe for `data/fixtures` → app-data fallback.
  Dataset IDs and symbols are validated before any filesystem access (`^[A-Za-z0-9_-]{1,128}$`, no traversal);
  cache writes canonicalize the cache dir (must stay inside the data root) and replace files atomically via an
  exclusively created temp file.
- **Fixture vs cache precedence**: fixtures always win on duplicate `dataset_id` for `qa_get_dataset`, list
  dedupe and simulation resolution; `qa_list_datasets` lists fixtures with `origin:"fixture"`, marks a colliding
  cache copy with `cached_copy:true` (no duplicate entry), and appends cache-only datasets with `origin:"cache"`.
  The Tauri bridge must never overwrite the canonical fixture body in `datasetCache` after fetching a colliding
  id; Stage 4 surfaces the canonical fixture and logs the precedence note while the live cache file is kept.
- **Capital Allocation (4 buckets + donut)**: `web/js/capital.js` pure math (`normalizeCapital`,
  `computeCapitalAllocation`, `buildDonutSlices`) and interactive SVG donut (`createCapitalDonut`). Settings persist
  in `qa.profile.v1.capital = { total (100..10_000_000, default 10000), reservePct (0..80, default 20) }`;
  `reserve = total*reservePct/100`, `marginLocked = sum of Stage 4 open position notionals` (shared in-memory
  store `web/js/paper.js`), `available = max(0, total - reserve - marginLocked)`, `overReserve` + `shortfall` when
  `marginLocked > total - reserve`. Chart slices always sum to 100% (capped on breach) while legends show actual
  values; over-reserve shows red warning + red encroachment arc + `超限` tag; edge cases (`0%` reserve, `100%`
  locked, breach) never produce NaN/negative arcs. Profile drawer and Overview mirror widget update live via
  `subscribeProfile` + `subscribePaper`; Stage 4 `applyPaperOrder` blocks orders exceeding `available` with a
  reserve-protection guardrail log, and `checkReserveRisk` maintains a keyed `reserve-risk` guardrail.
- All engine access goes through `web/js/bridge.js`; when adding IPC commands keep HTTP paths and JSON envelopes
  identical so offline, browser-engine and Tauri modes stay interchangeable.
- Offline mode must always work: if `/api/health` fails (or `file://`), fall back to the bundled sample + JS
  mirror; never throw uncaught when `window.QUANT_ATELIER_SAMPLE` is absent. The Trade Replay Theater and Stage 2
  OOS split must produce identical numbers in both modes.
- **Trade Replay Theater timeline rule**: the replay must show at bar `i` only data from bars `<= i` and fills
  whose execution bar `k <= i`; every fill at bar `k` is attributed to signal bar `T = k - 1` and must render the
  `信号 T` pulse on bar `T` *before* the `T+1` fill marker. Never increment the bar counter ahead of fees/position.
- Profile state (`web/js/profile.js`) keys: `qa.profile.v1` (name, avatarColor, mastery, risk, capital),
  `qa.telemetry.v1` (simRuns, replaysDone, visitedStages, lastActiveAt), `qa.tour.v1` (dismissed, version).
  Mastery is only marked by manual toggle or explicit user interaction; simply visiting a tab only records
  `visitedStages`.
- Desktop packaging split: macOS `.app` builds on `Toutais-Mac`; Windows/Linux builds and `cargo tauri build`
  release builds on `Toutais-PC` (`src-tauri\target\release\QuantAtelier.exe`, embedded `web/` assets; rebuild
  after any `web/` change); never compile Rust on `Toutais-Linux`.

### 5.5 Illustrated textbook pipeline (`Docs/tex/`)

- `uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py` regenerates `Docs/tex/assets/fig01..06*.pdf`
  and the two GIFs (< 2 MB each) from real fixtures + `engine.simulator.simulate`; keep core `engine/` deps lean.
  Its `CJK_CANDIDATES` font probe lists macOS fonts (Hiragino Sans GB / STHeiti / Songti SC / PingFang SC) first
  and Windows fallbacks (Microsoft YaHei / SimHei / SimSun / KaiTi) after, with missing-glyph assertions.
- Compile with `/Library/TeX/texbin/xelatex` from `Docs/tex` (`cd Docs/tex && xelatex ... 量化交易入门.tex`, ≥ 2
  passes for TOC/refs) into a temp output dir and copy the result to `Docs/量化交易入门.pdf`; never leave `.aux/.log/.toc/.out`.
- **Strict read-only rule**: `Docs/tex/量化交易入门.tex` and `Docs/量化交易入门.pdf` contain manual user edits
  (commented sections). Never edit, overwrite, uncomment, or recompile them, and never run `generate_figures.py`
  implicitly during unrelated work; keep their git diff at zero unless the user explicitly asks to edit the textbook.

### 5.6 Probability & Finance tutorial (`Docs/概率教程/`)

- Two twin deliverables built from one curriculum: `probability_finance_tutorial.html` (single-file interactive
  tutorial, zero build step) and `probability_finance_tutorial.tex` (XeLaTeX `ctexart` archive source, compiled
  with 2 passes into a temp dir — never leave `.aux/.log/.toc` in `Docs/概率教程/`).
- Curriculum contract: 5 modules (M1 conditional probability & Bayes traps, M2 distributions/moments/quant
  metrics, M3 limit theorems/statistics/market game structure, M4 stochastic processes + classic finance models,
  M5 top-quant interview brainteasers); 20 topic cards in M1–M4, each strictly "3-sentence core intuition + 1 key
  formula + 1 finance mapping + 1 trap"; 28-problem bank in M5 with tags `Kaoyan-Trap` / `Quant-Prob` /
  `Brainteaser-NonProb` / `Finance-Model`, each with Trap Alert, collapsible Hint and collapsible Step-by-Step
  solution; 10 diagrams (7 agy-generated + 3 hand-coded: ruin, dice, game_tree) in both SVG and TikZ.
- HTML rules: light/dark tokens, left sticky TOC, search + module select + 4 tag chips, KaTeX via CDN with a
  `.no-katex` monospace fallback, 3 Canvas demos (LLN coin convergence, Normal vs Student-t, Kelly growth + ruin
  curve, seeded PRNG), SVG marker `id`s made unique per figure (`mk-<key>-<color>-<n>`) and no SVG2
  `context-stroke` (older-browser safe).
- Textbook syllabus reference: only the bookmark TOC of `概率论与随机过程_北京邮电大学数学系概率教学组.pdf` (321
  pages, 11 chapters) is referenced; never dump the whole PDF or copy it into the repo.
- Known numeric anchors (codex-verified, keep HTML/TeX/demos in sync): Bayes 95/(95+495)=16.10%, E(HT)=4 /
  E(HH)=6, gambler's ruin i/N=0.3 and i(N-i)=21, Kelly f*=20% / zero 38.9% / g(40%)=-0.24%, liquidation
  90.45/109.45 (approx 90.50/109.50), pirate equilibrium (97,0,1,0,2), dice V=4 (one free reroll 4.25).

## 6. Verification Gate (run before every commit)

```bash
uv run pytest -v                                                     # 96 tests expected
uv run python -m py_compile engine/*.py tests/*.py Docs/tex/generate_figures.py scripts/check_parity.py
uv run python scripts/check_parity.py                                # 36/36 cases, tolerance 2e-4 (cross-platform)
# Probability tutorial (Docs/概率教程/): HTML/JS + TeX gate
mkdir -p /tmp/qa_tex && cd Docs/概率教程 && xelatex -interaction=nonstopmode -output-directory=/tmp/qa_tex probability_finance_tutorial.tex
# (run twice for TOC; expect exit 0, 0 errors, 0 missing characters; HTML inline JS must pass `node --check`)
git status --porcelain -- Docs/概率教程/                            # only the two twin deliverables
bash scripts/check_parity.sh                                         # Unix twin (optional on Windows)
for f in web/app.js web/js/*.js; do node --check "$f"; done
# Rust / Tauri 2 backend
(cd src-tauri && cargo test)                                         # 29 unit tests + 2 ignored live tests
(cd src-tauri && cargo test live_fetch_binance_smoke -- --ignored --nocapture)  # live Binance smoke
(cd src-tauri && cargo test live_fetch_okx_smoke -- --ignored --nocapture)      # live OKX smoke
(cd src-tauri && cargo tauri build --no-bundle)                      # release exe: src-tauri/target/release/QuantAtelier.exe
# HTTP smoke
uv run python -m engine.server --port 8787 & sleep 2
curl -sS http://127.0.0.1:8787/api/health
curl -sS -X POST http://127.0.0.1:8787/api/simulate -H 'Content-Type: application/json' \
  -d '{"strategy":"dual_ma","dataset_id":"BTCUSDT_1h","params":{"split_ratio":0.7}}'
curl -sS -X POST http://127.0.0.1:8787/api/fetch -H 'Content-Type: application/json' \
  -d '{"symbol":"ETHUSDT","timeframe":"4h","source":"binance","limit":500}'
# Headless Chrome (connected + offline + Tauri-mock), watch for Uncaught/CONSOLE errors
# macOS: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# Windows: "/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
#   --remote-debugging-port=9333 --remote-allow-origins=* --user-data-dir=/tmp/qa_chrome http://127.0.0.1:8787/
# Desktop smoke: launch src-tauri/target/release/QuantAtelier.exe, verify process alive/responding + WebView2 child,
# close main window cleanly.
# Protected textbook files must stay untouched:
git status --porcelain -- Docs/tex/量化交易入门.tex Docs/量化交易入门.pdf  # must be empty
# Hygiene / encoding / secrets
ls *.md                                                              # README.md AGENTS.md File_Scan.md only
git check-ignore -v src-tauri/target/ src-tauri/gen/ data/cache/x.json # exit 0 ignored
grep -rlI $'\r' --include='*.md' --include='*.py' --include='*.js' --include='*.css' --include='*.html' --include='*.tex' --include='*.rs' --include='*.toml' --include='*.json' . | grep -v -E '.venv|src-tauri/target|src-tauri/gen'
grep -rnE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' --include='*.md' --include='*.py' --include='*.js' --include='*.rs' . | grep -v -E '127\.0\.0\.1|src-tauri/target'
```

## 7. Known Pitfalls

- **Change both simulators together.** `engine/simulator.py` and `web/js/simulator.js` are parity-checked;
  update BOTH `scripts/check_parity.py` and `scripts/check_parity.sh` when adding new parameters (e.g. OOS
  split cases) and rerun the cross-platform script.
- **Tauri embedded assets**: `src-tauri/tauri.conf.json` embeds `../web` at compile time via `frontendDist`.
  After ANY change to `web/`, rerun `cargo tauri build --no-bundle` (or `cargo build --release`) before smoke
  testing `src-tauri\target\release\QuantAtelier.exe`; otherwise the exe serves stale assets.
- **Windows Tauri build**: needs MSVC toolchain (VS Build Tools/Community), WebView2 Runtime, and `cargo tauri`
  (Tauri CLI 2.x). `Cargo.lock` is tracked; `src-tauri/target/` and `src-tauri/gen/` are ignored. The release
  binary name is `QuantAtelier.exe` (`[[bin]] name = "QuantAtelier"`).
- **Fixture/cache precedence in Tauri**: `qa_get_dataset` and list dedupe prefer `data/fixtures/` over
  `data/cache/` for identical `dataset_id`; `qa_fetch_market` still overwrites the cache file. The bridge must
  not overwrite the canonical fixture body in memory after fetching a colliding id (Stage 4 logs the precedence
  note and keeps canonical fixture data for simulation).
- **Capital allocation edge cases**: `reservePct` is clamped 0–80, `total` 100–10,000,000; chart slice
  percentages must sum to 100% even when `marginLocked > total - reserve` (chart caps margin, legend shows actual
  margin % and shortfall); never produce NaN/negative arcs or activate `$0` legend rows. `paper.js` is the
  single source of truth for open Stage 4 position notionals; resetting profile resets capital settings.
- **Indicator warm-up nulls**: `ma_fast`/`ma_slow`/`mid`/`upper`/`lower` are `null` before warm-up; charts must
  skip `null` (never `Number(null) === 0`) or y-axes collapse.
- **Nullable margin fields**: `margin_safety.min_margin_ratio_pct` / ledger `margin_ratio_pct` are `null` when
  there is no marked bar (short dataset or invalid bar-1 price); guard with `Number.isFinite`.
- **Funding datasets**: only `1h`/`4h` fixtures carry `funding` + `basis_bps`; Stage 3 must reject others.
- **Fixture character**: BTCUSDT_1h has a synthetic strong uptrend, so `dual_ma` looks very profitable and
  `bollinger` loses — intentional teaching contrast. Default `perp_leverage` is 2.0 (3x triggers `margin_call`
  on the default view). Both are documented in `Docs/量化交易入门.tex`/`.md`.
- **Live fetch vs fixture id collision**: `list_datasets` (Python and Rust) prefers `data/fixtures/<id>.json`
  over `data/cache/<id>.json` (CONTRACT §10.1/§11); use a different symbol/timeframe (e.g. `ETHUSDT 4h` or
  `DOGEUSDT 1h`) to see a distinct live dataset in `list_datasets` (`origin:"cache"`).
- **TeX compile paths**: figure includes are relative (`assets/fig*.pdf`) — compile from `Docs/tex` and pass
  `-output-directory` to a temp folder, otherwise `xdvipdfmx` cannot find `assets/`.
- **Chinese font for matplotlib**: `Docs/tex/generate_figures.py` selects macOS CJK fonts first (Hiragino Sans GB /
  STHeiti / Songti SC / PingFang SC) and falls back to Windows fonts (Microsoft YaHei / SimHei / SimSun / KaiTi)
  with glyph validation (`axes.unicode_minus=False`); Linux hosts need a system CJK font. Do not run it or touch
  `Docs/tex/量化交易入门.tex` / `Docs/量化交易入门.pdf` unless explicitly requested (manual user edits).
- **Theater canvas labels**: clamp annotation/tag positions inside `plot` and drop colliding X-axis labels
  (`drawXAxis` min-gap filter); early bars sit inside one slot so unfiltered labels overlap.
- **macOS timeout**: `gtimeout` (coreutils) IS installed here; wrap external CLIs.
- **`agy` cross-session lock**: global `~/.pi/agent/AGENTS.md` requires invoking `agy` via the lock wrapper — on
  `Toutais-Mac`: `python3 ~/.local/bin/agy-lock.py --wait-timeout 60 --exec-timeout 180 -- -p "..."`; on
  `Toutais-PC`: `python "$env:USERPROFILE\.local\bin\agy-lock.py" --wait-timeout 60 --exec-timeout 180 -- -p "..."`
  (msvcrt cross-session lock; exit 75 = LOCK_TIMEOUT, 124 = EXEC_TIMEOUT; do not retry, fall back). Never pass
  `--mode plan`. `codex`/`claude` external concurrency inside this repo stays ≤ 1 (global cap ≤ 2) because other
  projects may run concurrently on `Toutais-PC`.
- **`engine/server.py` is stdlib-only**; do not add FastAPI/uvicorn without updating `pyproject.toml`,
  `uv.lock` and CONTRACT.
- **`web/data/sample_market_data.js` is generated** by `uv run python -m engine.fixture`; regenerate if fixture
  generation changes and keep `data/fixtures/*.json` in sync.

## 8. Multi-Agent Handoff Protocol (summary)

1. Create `.ai_handoff/T0N_<topic>.md` (< 400 words prompt sections, English) with exact paths + line ranges;
   register `PENDING` in `.ai_handoff/INDEX.md` using header
   `| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |`.
2. External CLIs: `agy` strictly serial via `agy-lock.py` (60 s wait + 180 s exec + 255 s outer on Windows,
   never `--mode plan`); `codex`/`claude` concurrency ≤ 1 inside this repo (global cap ≤ 2) and always
   `< /dev/null`; timeouts: 180 s read-only, 240 s `gpt-6.2-sol` write, 300 s `gpt-6.3-astra`; `T04` UI design
   was granted 360 s exec. Prefix Windows PowerShell calls with the §2.1 UTF-8 setup.
3. Escalate to `codex --model gpt-6.3-astra` once after two consecutive failed fix rounds on the same bug;
   fall back from `agy` to `claude-sonnet-5-5` only for UI specs. Never use `--resume`.
4. Transcribe stdout into Section 4 of the handoff sheet, log telemetry (`Breaker`, `Reason`
   `LOCK_TIMEOUT`/`TIMEOUT`/`RATE_LIMIT`/`API_ERROR`/`CMD_REJECT`/`NONE`), and mirror the table in
   `Docs/HANDOFF_SUMMARY.md` with 100% parity.

## 9. Git Policy

- Local commits only; **never `git push`** without an explicit user request.
- Commit messages: concise Simplified Chinese with a prefix (`feat:`, `fix:`, `docs:`, `refactor:`).
- Stage only files touched by the task (exclude `.ai_handoff/`, `.venv/`, `data/cache/`, LaTeX intermediates,
  caches). After committing, report the commit hash and unpushed count and wait for a manual push.
