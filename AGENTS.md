# QuantAtelier — Agent & Engineering Contract

Scope: this repository (`QuantAtelier`) is a zero-real-money crypto quant **learning guide + 4-stage web
simulation workbench** with a lightweight stdlib-only Python engine. Authoritative numeric definitions live in
`Docs/CONTRACT.md`; UI tokens live in `Docs/UI_SPEC.md`. Read both before touching engine or web code.

## 1. Repository Documentation Hygiene

- Project root keeps **exactly three** markdown docs with zero overlap: `README.md` (brief Simplified Chinese),
  `AGENTS.md` (this file, English), `File_Scan.md` (English architecture + line index).
- Every other document lives under `Docs/` (`量化交易入门.md`, `CONTRACT.md`, `UI_SPEC.md`,
  `HANDOFF_SUMMARY.md`, `CHANGED_FILES.md`, `Next_Step.md`).
- `.ai_handoff/` is git-ignored, 100% English, and holds only `INDEX.md` plus lightweight `T*.md` handoff sheets
  (< 400 words). Delete rendered images, PDFs and bulky JSON/log dumps there after the verification gate passes.
- Language split: Simplified Chinese for user-facing docs (`README.md`, `Docs/量化交易入门.md`,
  `Docs/HANDOFF_SUMMARY.md`, `Docs/CHANGED_FILES.md`, `Docs/Next_Step.md`) and visible UI copy in `web/`;
  **100% English** for `AGENTS.md`, `File_Scan.md`, code comments/docstrings/CLI logs, and `.ai_handoff/**`.

## 2. Multi-Machine Topology & Build Split

Reference machines strictly by logical hostname (`Toutais-Mac`, `Toutais-PC`, `Toutais-Linux`). Real IP
addresses, Tailscale addresses, API keys and credentials belong only in git-ignored `.env` files — never in
tracked files, handoff sheets, docs or commit messages.

| Host | Hardware | Role | Guardrails |
|---|---|---|---|
| `Toutais-Mac` | MacBook Air M1, 256 GB SSD | Primary dev machine; macOS execution; **macOS-only build/packaging** (future Tauri 2 `.app`) | Keep the local market-data cache compact: major pairs (BTC/ETH/SOL) × `15m`/`1h`/`4h`/`1d` only |
| `Toutais-PC` | Windows 11, Ryzen 5800X + RTX 3070 | Synced via Git; **Windows and Linux packaging/builds**; future heavy compute (multi-coin parameter sweeps, ML training) | Run every PowerShell session with UTF-8 pinned (see below) |
| `Toutais-Linux` | Alibaba Cloud Simple Application Server, Alibaba Cloud Linux 3 — 2 vCPU, 2 GiB RAM (~1.5 GiB free), 40 GiB system disk (~32.5 GiB free), 200 Mbps peak | Phase 2 only: lightweight 24/7 paper-trading daemon + scheduled data collector | **NEVER compile Rust** (no `cargo`, no Tauri build) and **never run heavy ML / grid-search** workloads on this host |

Connectivity across all three hosts uses Tailscale. Host names resolve through Tailscale MagicDNS or the local
git-ignored `.env`; never hardcode addresses.

### 2.1 Windows PowerShell UTF-8 Session Prefix (`Toutais-PC`)

```powershell
chcp 65001 | Out-Null; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $env:PYTHONUTF8 = "1"
```

### 2.2 `Ali_Linux` Cloud Deployment Contract (for future Phase 2 work)

All cloud deployment artifacts for `Toutais-Linux` MUST reuse the sibling IaC repository
`/Users/toutais/Desktop/Code/HTML/Ali_Linux` (read-only reference from this repo; never modify it from here):

- Copy `stacks/_template/` → `stacks/<service>/`; never invent a new layout. Each stack carries
  `docker-compose.yml` (top-level `name:` equals the stack dir; regex `^[a-z0-9][a-z0-9-]*$`; `restart: always`;
  `json-file` logs capped `max-size: "10m"` / `max-file: "3"`; pinned image tag or digest; required env
  `SERVICE_IMAGE`, `SERVICE_PORT`, `SERVICE_DATA_DIR`), `.env.example`, and a live `.env` that is never committed.
- Deploy only through stack-scoped `scripts/deploy.sh <stack> [--dry-run] [--use-reverse-proxy]`
  (PowerShell twin `deploy.ps1`), which packages the stack to `/opt/ops/stacks/<service>` and runs
  `docker compose up -d --remove-orphans` for that stack only.
- Inspect only through read-only `scripts/healthcheck.sh` (SSH reachability, container status, ports, Tailscale
  state, remote disk usage with a warning at ≥ 85% root filesystem usage). Non-zero exit on failure.
- **Do not touch other stacks**: never restart or `docker compose down` another project, never run
  `docker system prune` / `volume prune` / `image prune -a`, never delete `/opt/ops`, and never mount or modify
  the `derper` stack or `/var/run/tailscale/tailscaled.sock`. Every `ssh`/`scp` call redirects stdin
  (`< /dev/null` or `ssh -n`).
- Bootstrap only via idempotent `scripts/remote/bootstrap-docker.sh`; never expose Docker 2375/2376.

## 3. Secret & Environment Boundary

- Never write to `~/.pi/agent/auth.json`, `~/.pi/agent/models.json`, `~/.claude/settings.json`,
  `~/.codex/config.toml`, `~/.ssh/config`, or override local proxy/auth configs (`ccswitch`).
- Never inject custom `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL` in subshells; inherit exported proxy variables
  (`http_proxy`, `https_proxy`, `ALL_PROXY`) as-is. Non-interactive agent CLIs always get `< /dev/null`.
- `.env` is git-ignored; `.env.example` holds placeholders only (`<UPPER_SNAKE_CASE>` style). Never `git add -f .env`.
- Market-data cache under `data/cache/` is git-ignored; only the curated small fixtures in `data/fixtures/` are
  tracked (`data/*` ignored, `!data/fixtures/` re-included).

## 4. Encoding & Line Endings

- All text files: UTF-8 without BOM, LF line endings (enforced by `.gitattributes`, `* text=auto eol=lf`
  except `*.ps1` which is CRLF).
- Verify before commit: `grep -rlI $'\r' --include='*.md' --include='*.py' --include='*.js' --include='*.css' --include='*.html' . | grep -v '.venv'`.

## 5. Data, Engine & Web Contracts (summary — `Docs/CONTRACT.md` is authoritative)

### 5.1 Dataset schema

`{dataset_id, symbol, timeframe, start, end, bars:[[t,o,h,l,c,v],...], funding:[[t,rate],...]|null, basis_bps:[[t,bps],...]|null}`.
`t` = bar **open** time in Unix milliseconds UTC, strictly ascending. `funding` holds 8-hour settlement rates
(decimal per 8h, UTC 00/08/16). Fixtures: `{BTCUSDT,ETHUSDT,SOLUSDT} × {15m:480, 1h:720, 4h:450, 1d:400}`;
`1h` and `4h` datasets carry funding + basis. Python reads `data/fixtures/<id>.json` (fallback `data/cache/`),
the browser reads `window.QUANT_ATELIER_SAMPLE` from `web/data/sample_market_data.js` (generated by
`engine/fixture.py`; never hand-edit).

### 5.2 Anti-cheat execution rule (non-negotiable)

1. Signals use bars `0..t` closes only — no bar `> t` may be read.
2. Orders from a signal at bar `t` close fill at **bar `t+1` open**: buy `open*(1+slip)`, sell `open*(1-slip)`.
3. Fee: `|qty| * fill * fee_rate`, `fee_rate = fee_bps/10000`; equity is marked to market at every bar close and
   `equity[0] = initial_capital`.
4. `dual_ma`: long-only all-in, warm-up `t >= slow-1`, `sma_fast > sma_slow` target long, cooldown after exit
   (`t >= last_exit_bar + cooldown_bars`).
5. `bollinger`: long-only all-in, population std (`ddof=0`), entry when `close < lower`, exit when
   `close > mid` or close-based stop `close <= entry_fill*(1 - stop_loss_pct/100)`.
6. `dca`: buys every `interval_bars` bars at `t+1` open; `extras.benchmarks` carries `buy_hold` + `frictionless`.
7. `funding_arb`: `notional = capital/(1 + 1/perp_leverage)`, `perp_qty = spot_qty` (exact base delta
   neutrality), perp fee on its own filled notional, funding cashflow `perp_qty * perp_price[i] * (rate + funding_shift)`
   assigned to the last bar with `t <= event_t` (only `i >= 1`), margin bucket `notional/lev - perp_fee`,
   `margin_ratio_pct = (margin_bucket + funding_cum + perp_unreal)/notional*100`, exit at final close.
8. Metrics (both languages): `total_return_pct`, `cagr_pct`, `max_drawdown_pct`, `sharpe`
   (`ddof=1`, annualized by `sqrt(bars_per_year)`), `win_rate_pct`, `profit_factor` (cap `99.9` with no losses),
   `total_fees`, `fee_drag_pct`, `turnover_ratio`, `num_trades`, `final_equity`.
9. **JS/Python parity is mandatory**: any formula, validation or metric change lands in *both*
   `engine/simulator.py` and `web/js/simulator.js` in the same change, with matching validation errors
   (numeric strings rejected, integral check for int params, JSON booleans only, `params` must be an object,
   bars need ≥ 6 fields with finite `t/open/close`, timeframe ∈ {15m,1h,4h,1d}).

### 5.3 HTTP API (`engine/server.py`, default `127.0.0.1:8787`)

- `GET /` + static files from `web/`
- `GET /api/health` → `{status, service, version, datasets, data_dir, source}`
- `GET /api/datasets` → `{datasets:[{dataset_id, symbol, timeframe, start, end, bars, has_funding, source}]}`
- `GET /api/dataset/<dataset_id>` → full dataset body (404 if missing)
- `POST /api/simulate` → `{strategy, dataset_id, params, initial_capital, fee_bps, slippage_bps}` → response with
  `metrics`, `equity`, `drawdown`, `fills`, `trades`, `extras`, `warnings` (floats rounded to 6 dp)
- `POST /api/fetch` → `{symbol, timeframe, source: "binance"|"okx"|"fixture", limit}`; upstream failure → 502
  `upstream_unavailable` (never crashes the server)
- `GET /api/paper/status` → Phase 2 placeholder (`phase: "phase_2_planned"`); same schema the future
  `Toutais-Linux` daemon must serve.
- Errors: `{"error":{"code","message"}}`. CORS `*` for GET/POST/OPTIONS.

### 5.4 Tauri 2 readiness rules

- `web/` stays a zero-bundler, zero-CDN site: browser-ready ES modules loaded relatively (`./js/...`), no
  `node_modules`, no build step, no external fonts. Tauri 2 will package `web/` directly as `frontendDist`.
- All engine access goes through `web/js/bridge.js` (`detectMode`, `listDatasets`, `getDataset`, `postSimulate`,
  `postFetch`, `getPaperStatus`, plus the `invokeTauri()` / `saveToTauri()` stubs). When adding IPC commands,
  keep the HTTP paths and JSON envelopes identical so offline, browser-engine and Tauri modes stay
  interchangeable.
- Offline mode must always work: if `/api/health` fails (or `file://`), the app falls back to the bundled sample
  and the JS mirror simulator; never throw uncaught when `window.QUANT_ATELIER_SAMPLE` is absent.
- Future desktop packaging: macOS builds on `Toutais-Mac`, Windows/Linux bundles on `Toutais-PC`; never compile
  Rust on `Toutais-Linux`.

## 6. Verification Gate (run before every commit)

```bash
uv run pytest -v                                   # 76 tests expected, 100% pass
uv run python -m py_compile engine/*.py tests/*.py
for f in web/app.js web/js/*.js; do node --check "$f"; done
# HTTP smoke test
uv run python -m engine.server --port 8787 &        # run from repo root
curl -sS http://127.0.0.1:8787/api/health
curl -sS http://127.0.0.1:8787/api/datasets | head -c 300
for s in dca dual_ma bollinger funding_arb; do
  curl -sS -X POST http://127.0.0.1:8787/api/simulate -H 'Content-Type: application/json' \
    -d "{\"strategy\":\"$s\",\"dataset_id\":\"BTCUSDT_1h\",\"params\":{}}"
done
# Hygiene / encoding / secrets
ls *.md                                             # only README.md AGENTS.md File_Scan.md
grep -rnE '([0-9]{1,3}\.){3}[0-9]{1,3}' --include='*.md' --include='*.py' --include='*.js' --include='*.json' .
```

Headless browser sanity check (optional, macOS Chrome is installed):

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --user-data-dir=/tmp/qa_chrome --virtual-time-budget=8000 --dump-dom http://127.0.0.1:8787/ > /tmp/dom.html
```

## 7. Known Pitfalls

- **Do not edit one simulator only.** `engine/simulator.py` and `web/js/simulator.js` must change together; the
  parity harness compares all metrics, fills, trades and extras across 16 configs + edge cases.
- **Indicator warm-up nulls**: `ma_fast`/`ma_slow`/`mid`/`upper`/`lower` are `null` before warm-up. Charts must
  skip `null` (never `Number(null) === 0`) or the y-axis collapses.
- **Nullable margin fields**: `margin_safety.min_margin_ratio_pct` and ledger `margin_ratio_pct` are `null` when
  there is no marked bar (`len(bars) < 2` or invalid bar-1 price). UI must guard `Number.isFinite`.
- **Funding datasets**: only `1h`/`4h` fixtures carry `funding` + `basis_bps`; Stage 3 must refuse datasets
  without funding. `15m`/`1d` datasets intentionally have `funding: null`.
- **Fixture character**: fixtures are synthetic and deterministic (seeded); `BTCUSDT_1h` has a strong up-trend, so
  `dual_ma` looks very profitable and `bollinger` loses — that contrast is intentional for teaching, not a bug.
- **Default `perp_leverage` is 2.0** (not 3.0): at 3x the 30-day fixture rally triggers `margin_call` on the
  default view, which is correct math but poor first-run UX; learners raise leverage manually.
- **macOS has no `timeout` / `gtimeout` binary**; rely on the tool-call timeout instead of wrapping agent CLIs.
- **Node treats `web/js/*.js` as ESM automatically** (Node ≥ 22 syntax detection): `node --check` and dynamic
  `import()` work without a `package.json`.
- **`engine/server.py` is stdlib-only** (`ThreadingHTTPServer`); do not add FastAPI/uvicorn without updating
  `pyproject.toml`, `uv.lock` and `Docs/CONTRACT.md`.
- **`web/data/sample_market_data.js` is generated** by `uv run python -m engine.fixture`; regenerate it whenever
  fixture generation changes and keep `data/fixtures/*.json` in sync.
- **`.ai_handoff/` is git-ignored**; never commit it and never write non-English content there.

## 8. Multi-Agent Handoff Protocol (summary)

1. Create `.ai_handoff/T0N_<topic>.md` (< 400 words, English) with exact paths + line ranges; register `PENDING`
   in `.ai_handoff/INDEX.md` using header
   `| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |`.
2. External CLIs: `agy` strictly serial (never `--mode plan`), `codex` concurrency ≤ 2, always `< /dev/null`,
   timeouts 180 s (read-only) / 240 s (`gpt-6.2-sol` write) / 300 s (`gpt-6.3-astra`).
3. Escalate to `codex --model gpt-6.3-astra` once after two consecutive failed fix rounds on the same bug;
   fall back from `agy` to `claude-sonnet-5-5` only for UI specs. Never use `--resume`.
4. Transcribe stdout into Section 4 of the handoff sheet, log telemetry (`Breaker`, `Reason`
   `TIMEOUT`/`RATE_LIMIT`/`API_ERROR`/`CMD_REJECT`/`NONE`), and mirror the table in
   `Docs/HANDOFF_SUMMARY.md` with 100% parity.

## 9. Git Policy

- Local commits only; **never `git push`** without an explicit user request.
- Commit messages: concise Simplified Chinese with a prefix (`feat:`, `fix:`, `docs:`, `refactor:`).
- Stage only files touched by the task (exclude `.ai_handoff/`, `.venv/`, `data/cache/`, caches). After
  committing, report the commit hash and unpushed count and wait for a manual push.
