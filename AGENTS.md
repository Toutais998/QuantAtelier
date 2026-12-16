# QuantAtelier — Agent & Engineering Contract

Scope: this repository (`QuantAtelier`) is a zero-real-money crypto quant **illustrated textbook + 4-stage web
workbench + animated Trade Replay Theater** backed by a lightweight stdlib-only Python engine. Authoritative
numeric/API definitions live in `Docs/CONTRACT.md`; base UI tokens in `Docs/UI_SPEC.md`; Iteration-2 UI
architecture (logo, Overview, `Toutais` profile, Theater, Guided Tour) in `Docs/UI_SPEC_ITER2.md`.

## 1. Repository Documentation Hygiene

- Project root keeps **exactly three** markdown docs with zero overlap: `README.md` (brief Simplified Chinese),
  `AGENTS.md` (this file, English), `File_Scan.md` (English architecture + tree + line index).
- Everything else lives under `Docs/`: `量化交易入门.pdf` (tracked, 27 pages), `tex/量化交易入门.tex`,
  `tex/generate_figures.py`, `tex/assets/` (6 PDF figures + 2 GIFs), archived plain-text
  `量化交易入门.md` (header blockquote says it is no longer maintained — do not extend it),
  `CONTRACT.md`, `UI_SPEC.md`, `UI_SPEC_ITER2.md`, `HANDOFF_SUMMARY.md`, `CHANGED_FILES.md`, `Next_Step.md`.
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
| `Toutais-Mac` | MacBook Air M1, 256 GB SSD (macOS, Homebrew coreutils `gtimeout`, MacTeX `xelatex`, Chrome) | Primary dev machine; macOS builds (**future Tauri 2 `.app`**), LaTeX PDF compilation, live-fetch verification | Keep the local market-data cache compact: BTC/ETH/SOL × `15m`/`1h`/`4h`/`1d` only |
| `Toutais-PC` | Windows 11, Ryzen 5800X + RTX 3070 | Synced via Git; **Windows and Linux packaging/builds**; heavy compute (parameter sweeps, ML) | Run every PowerShell session with UTF-8 pinned (see §2.1) |
| `Toutais-Linux` | Alibaba Cloud Simple Application Server, Alibaba Cloud Linux 3 — 2 vCPU, 2 GiB RAM (~1.5 GiB free), 40 GiB system disk (~32.5 GiB free), 200 Mbps peak | Phase 2 only: lightweight 24/7 paper-trading daemon + scheduled data collector | **NEVER compile Rust** (no `cargo`, no Tauri build) and **never run heavy ML / grid-search / matplotlib figure builds** on this host |

Connectivity across all three hosts uses Tailscale. Host names resolve through MagicDNS or git-ignored `.env`.

### 2.1 Windows PowerShell UTF-8 Session Prefix (`Toutais-PC`)

```powershell
chcp 65001 | Out-Null; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $env:PYTHONUTF8 = "1"
```

### 2.2 `Ali_Linux` Cloud Deployment Contract (future Phase 2 work)

All cloud deployment artifacts for `Toutais-Linux` MUST reuse the sibling IaC repository
`/Users/toutais/Desktop/Code/HTML/Ali_Linux` (read-only reference from here; never modify it from this repo):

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
  `qa.tour.v1`) — usernames/avatar colors/mastery/risk settings are non-secret, never exported to the repo.
- `.env` is git-ignored; `.env.example` holds placeholders only. Never `git add -f .env` or `.ai_handoff/`.
- `data/cache/` is git-ignored; only `data/fixtures/` is tracked (`data/*` ignored, `!data/fixtures/`).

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
10. **JS/Python parity is mandatory** and checked by `bash scripts/check_parity.sh` (36 cases, tolerance 2e-4):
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

### 5.4 Web & Tauri 2 readiness rules

- `web/` stays a zero-bundler, zero-CDN site: relative ES modules, no `node_modules`, no build step, no external
  fonts; Tauri 2 will package `web/` directly as `frontendDist`. Icons: `web/assets/favicon.svg` plus inline
  header logo are the source assets for future desktop icons.
- All engine access goes through `web/js/bridge.js` (`detectMode`, `listDatasets`, `getDataset`, `postSimulate`,
  `postFetch`, `getPaperStatus`, `invokeTauri()`, `saveToTauri()`). When adding IPC commands keep the HTTP paths
  and JSON envelopes identical so offline, browser-engine and Tauri modes stay interchangeable.
- Offline mode must always work: if `/api/health` fails (or `file://`), fall back to the bundled sample + JS
  mirror; never throw uncaught when `window.QUANT_ATELIER_SAMPLE` is absent. The Trade Replay Theater and Stage 2
  OOS split must produce identical numbers in both modes.
- **Trade Replay Theater timeline rule**: the replay must show at bar `i` only data from bars `<= i` and fills
  whose execution bar `k <= i`; every fill at bar `k` is attributed to signal bar `T = k - 1` and must render the
  `信号 T` pulse on bar `T` *before* the `T+1` fill marker. Never increment the bar counter ahead of fees/position.
- Profile state (`web/js/profile.js`) keys: `qa.profile.v1` (name, avatarColor, mastery, risk), `qa.telemetry.v1`
  (simRuns, replaysDone, visitedStages, lastActiveAt), `qa.tour.v1` (dismissed, version). Mastery is only marked
  by manual toggle or explicit user interaction; simply visiting a tab only records `visitedStages`.
- Desktop packaging split: macOS builds on `Toutais-Mac`; Windows/Linux bundles on `Toutais-PC`; never Rust on
  `Toutais-Linux`.

### 5.5 Illustrated textbook pipeline (`Docs/tex/`)

- `uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py` regenerates `Docs/tex/assets/fig01..06*.pdf`
  and the two GIFs (< 2 MB each) from real fixtures + `engine.simulator.simulate`; keep core `engine/` deps lean.
- Compile with `/Library/TeX/texbin/xelatex` from `Docs/tex` (`cd Docs/tex && xelatex ... 量化交易入门.tex`, ≥ 2
  passes for TOC/refs) into a temp output dir and copy the result to `Docs/量化交易入门.pdf`; never leave `.aux/.log/.toc/.out`.

## 6. Verification Gate (run before every commit)

```bash
uv run pytest -v                                                     # 96 tests expected
uv run python -m py_compile engine/*.py tests/*.py Docs/tex/generate_figures.py
bash scripts/check_parity.sh                                         # 36/36 cases, tolerance 2e-4
for f in web/app.js web/js/*.js; do node --check "$f"; done
# HTTP smoke
uv run python -m engine.server --port 8787 & sleep 2
curl -sS http://127.0.0.1:8787/api/health
curl -sS -X POST http://127.0.0.1:8787/api/simulate -H 'Content-Type: application/json' \
  -d '{"strategy":"dual_ma","dataset_id":"BTCUSDT_1h","params":{"split_ratio":0.7}}'
curl -sS -X POST http://127.0.0.1:8787/api/fetch -H 'Content-Type: application/json' \
  -d '{"symbol":"ETHUSDT","timeframe":"4h","source":"binance","limit":500}'
# Headless Chrome (connected + offline), watch for Uncaught/CONSOLE errors
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --user-data-dir=/tmp/qa_chrome --virtual-time-budget=8000 --dump-dom http://127.0.0.1:8787/ > /tmp/dom.html
# Hygiene / encoding / secrets
ls *.md                                                              # README.md AGENTS.md File_Scan.md only
grep -rlI $'\r' --include='*.md' --include='*.py' --include='*.js' --include='*.tex' . | grep -v .venv
grep -rnE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' --include='*.md' --include='*.py' --include='*.js' . | grep -v 127.0.0.1
```

## 7. Known Pitfalls

- **Change both simulators together.** `engine/simulator.py` and `web/js/simulator.js` are parity-checked;
  update `scripts/check_parity.sh` when adding new parameters (e.g. OOS split cases) and rerun it.
- **Indicator warm-up nulls**: `ma_fast`/`ma_slow`/`mid`/`upper`/`lower` are `null` before warm-up; charts must
  skip `null` (never `Number(null) === 0`) or y-axes collapse.
- **Nullable margin fields**: `margin_safety.min_margin_ratio_pct` / ledger `margin_ratio_pct` are `null` when
  there is no marked bar (short dataset or invalid bar-1 price); guard with `Number.isFinite`.
- **Funding datasets**: only `1h`/`4h` fixtures carry `funding` + `basis_bps`; Stage 3 must reject others.
- **Fixture character**: BTCUSDT_1h has a synthetic strong uptrend, so `dual_ma` looks very profitable and
  `bollinger` loses — intentional teaching contrast. Default `perp_leverage` is 2.0 (3x triggers `margin_call`
  on the default view). Both are documented in `Docs/量化交易入门.tex`/`.md`.
- **Live fetch vs fixture id collision**: `list_datasets` prefers `data/fixtures/<id>.json` over
  `data/cache/<id>.json` (CONTRACT §10.1); use a different symbol/timeframe (e.g. `ETHUSDT 4h`) to see a
  distinct live dataset in `/api/datasets`.
- **TeX compile paths**: figure includes are relative (`assets/fig*.pdf`) — compile from `Docs/tex` and pass
  `-output-directory` to a temp folder, otherwise `xdvipdfmx` cannot find `assets/`.
- **Chinese font for matplotlib**: `Docs/tex/generate_figures.py` selects macOS CJK fonts (Hiragino Sans GB /
  STHeiti / Songti SC / PingFang SC) and sets `axes.unicode_minus=False`; on Windows/Linux fonts must be
  re-detected or figure text shows tofu boxes.
- **Theater canvas labels**: clamp annotation/tag positions inside `plot` and drop colliding X-axis labels
  (`drawXAxis` min-gap filter); early bars sit inside one slot so unfiltered labels overlap.
- **macOS timeout**: `gtimeout` (coreutils) IS installed here (missing in Iteration 1); wrap external CLIs.
- **`agy` cross-session lock**: global `~/.pi/agent/AGENTS.md` requires invoking `agy` via
  `python3 ~/.local/bin/agy-lock.py --wait-timeout 60 --exec-timeout 180 -- -p "..."` (exit 75 = LOCK_TIMEOUT,
  124 = TIMEOUT; do not retry, fall back). Never pass `--mode plan`.
- **`engine/server.py` is stdlib-only**; do not add FastAPI/uvicorn without updating `pyproject.toml`,
  `uv.lock` and CONTRACT.
- **`web/data/sample_market_data.js` is generated** by `uv run python -m engine.fixture`; regenerate if fixture
  generation changes and keep `data/fixtures/*.json` in sync.

## 8. Multi-Agent Handoff Protocol (summary)

1. Create `.ai_handoff/T0N_<topic>.md` (< 400 words prompt sections, English) with exact paths + line ranges;
   register `PENDING` in `.ai_handoff/INDEX.md` using header
   `| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |`.
2. External CLIs: `agy` strictly serial via `agy-lock.py` (never `--mode plan`), `codex` concurrency ≤ 2, always
   `< /dev/null`; timeouts: 180 s read-only, 240 s `gpt-6.2-sol` write, 300 s `gpt-6.3-astra`; `T04` UI design
   was granted 360 s exec.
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
