# QuantAtelier UI Spec — Iteration 2 (from agy, T04)

## 1. SVG Logo

Complete inline mark (`48×48`, 11 primitives ≤ 12, zero external refs, `currentColor`-friendly with Swiss Quant Ledger accents):

```html
<svg class="brand-logo" viewBox="0 0 48 48" width="30" height="30" role="img" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <rect x="3" y="3" width="42" height="42" rx="8" fill="none" stroke="currentColor" stroke-width="2"/>
  <line x1="3" y1="24" x2="45" y2="24" stroke="currentColor" stroke-width="1" stroke-dasharray="2 3" opacity="0.28"/>
  <line x1="24" y1="3" x2="24" y2="45" stroke="currentColor" stroke-width="1" stroke-dasharray="2 3" opacity="0.28"/>
  <path d="M12 35 L24 10 L36 35" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" opacity="0.42"/>
  <circle cx="24" cy="10" r="2.2" fill="currentColor"/>
  <line x1="16" y1="20" x2="16" y2="34" stroke="currentColor" stroke-width="1.6"/>
  <rect x="13.5" y="24" width="5" height="6" rx="1" fill="currentColor" opacity="0.45"/>
  <line x1="24" y1="15" x2="24" y2="33" stroke="var(--accent, #1C5D99)" stroke-width="1.8"/>
  <rect x="21" y="19" width="6" height="9" rx="1" fill="var(--accent, #1C5D99)"/>
  <line x1="32" y1="13" x2="32" y2="29" stroke="var(--up, #157F56)" stroke-width="1.6"/>
  <rect x="29.5" y="16" width="5" height="8" rx="1" fill="var(--up, #157F56)"/>
</svg>
```

- **Favicon variant**: inline data-URI `<link rel="icon" type="image/svg+xml" ...>` (or `web/assets/favicon.svg`); fill outer `<rect>` with `#FFFFFF`, hardcode `#161A1D` for `currentColor`, and omit the two dashed grid lines (9 primitives) for 16×16 clarity.
- **Header lockup**: replace `.brand-mark` (`28×28` `QA` box) with `.brand-logo` (`30×30px`, `color: var(--text)`), `gap: 10px` to `.brand-name` (`16px 600`), wrapped in a reset-styled button returning to Overview (`stage 0`). `<768px` keeps `.brand-cn` hidden.

---

## 2. Overview Dashboard + Two-Zone Nav + Profile

- **App Shell & Header (`56px` sticky)**:
  - **Left**: `#open-profile` chip (`26×26` monogram avatar `T` + `Toutais`, `<768px` avatar-only) followed by `1px` divider and clickable `.brand`.
  - **Right**: `#mode-badge`, `#open-tour` (`引导`, `.btn-ghost`), `#open-basics` (`基础概念`, `.btn-secondary`).
- **Two-Zone Nav** (replaces flat `.stepper` inside `.stepper-inner`, `role="tablist"`):
  - **Zone 1 (`教学工坊`)**: `0 总览` (`data-stage="0"`, default active), `1 定投基准`, `2 趋势与均值回归`, `3 期现资金费率套利`.
  - **Divider**: `.nav-divider` (`1px × 20px`, `var(--border)`).
  - **Zone 2 (`模拟实盘`)**: `4 模拟盘与部署架构`.
  - `appState.activeStage` defaults to `0` (`#stage-0` visible, `#stage-1..4` `hidden`).
- **Overview Dashboard (`#stage-0`, 12-col grid, `gap: 16px`, `<1024px` 1-col)**:
  1. **Row 1 (col 1–12) — Hero: Trade Replay Theater** (`.overview-hero.panel`): header (`交易执行回放剧场`), preset switcher (`双均线 CTA` / `布林带` / `定投` on `BTCUSDT_1h`), embedded Theater widget, and `前往该阶段调参 →` link.
  2. **Row 2 (col 1–12) — 4-up Telemetry KPI Grid** (`.kpi-grid`): `掌握进度 (X/5)`, `累计回测次数`, `已完播回放`, `风控阈值 (最大回撤 / 单笔仓位)`.
  3. **Row 3 (col 1–8) — 4-Stage Learning Path** (2×2 grid of `.stage-summary-card`): Stage 1–4 cards with visited/mastered badge, 1-line mechanism summary, and `进入` action calling `setActiveStage(n)`.
  4. **Row 3 (col 9–12) — Quick Rail**: `基础概念微实验` button, `重播 4 步引导` button, and persistent `warn` risk-discipline callout.
- **`Toutais` Profile Drawer** (`#profile-drawer`, left slide-over `380px`, `100vw` on `<768px`, flat `border-right: 1px solid var(--border)` + `--shadow-float`):
  1. **Identity**: editable display name (`Toutais`), 4-swatch avatar color picker (`#161A1D`, `#1C5D99`, `#157F56`, `#B86B14`), `仅本地存储` badge.
  2. **Mastery Checklist**: 5 items (`基础概念`, `Stage 1–4`), auto-checked on interaction or manual toggle, with progress bar.
  3. **Risk-Discipline Settings**: `单笔最大仓位 %` (default `25`), `回撤警戒线 %` (default `15`), `默认手续费/滑点 bps` (`10 / 5`) — read by Stage 4 guardrails & Theater.
  4. **Telemetry Counters**: `simRuns`, `replaysDone`, `visitedStages.length`, `lastActiveAt` + `重置档案` button.
  - **`localStorage` keys** (JSON, `try/catch` guarded):
    - `qa.profile.v1`: `{name, avatarColor, mastery:{basics,s1,s2,s3,s4}, risk:{maxPosPct,maxDdPct,feeBps,slipBps}}`
    - `qa.telemetry.v1`: `{simRuns, replaysDone, visitedStages, lastDatasetId, lastActiveAt}`
    - `qa.tour.v1`: `{dismissed, version:1}`

---

## 3. Trade Replay Theater

- **HTML Structure** (`.theater[data-state]`):
  - `.theater-head`: preset tabs + `.theater-hud` (4 mono readouts: `K线 i/N`, `当前净值`, `累计费用`, `当前持仓`).
  - `.theater-stage`: two stacked `.chart-wrap` canvases — `<canvas class="theater-price-canvas" height="260">` and `<canvas class="theater-equity-canvas" height="110">`.
  - `.theater-narrator` (`role="status" aria-live="polite"`): tone dot + single-line caption.
  - `.theater-controls`: Play/Pause, Step `-1`/`+1`, speed group (`1x`/`2x`/`4x`/`8x`), `<input type="range" class="theater-scrub">`, Replay button.
- **Canvas Layers** (rolling 80-bar viewport ending at `barIdx`, bottom-to-top per frame):
  1. Gridlines, Y/X axes, non-null indicator lines (`ma_fast`/`ma_slow` or `upper`/`mid`/`lower`).
  2. **Candlestick growth**: bars `< i` full OHLC; active bar `i` interpolates `open → high/low → close` by `easeOutCubic(subP)`.
  3. **Signal bar `T` pulse**: when fill lands on bar `k`, bar `T = k - 1` renders expanding hollow ring (`r: 4→16px`, `alpha: 0.9→0`, `#1C5D99`) + `信号 T` tag.
  4. **Fill bar `T+1` pulse**: bar `k` open renders `▲` (`--up`) / `▼` (`--down`) + pulse ring at `fill.price`.
  5. **Floating micro-annotations**: spawned on fill, drift `0 → -22px` over `900ms`, fade out; mono pill `-费 $X.XX · 滑点 Y bps` (capped at 8 active).
  6. **Synced equity canvas**: draws `equity[0..i]` (interpolating tip to `subP`), dashed `initial_capital` baseline, and synced vertical playhead.
- **Loop & Speed Mapping**: `requestAnimationFrame` with `dt = Math.min(now - prev, 100)ms`; speeds `1x=2.5`, `2x=5`, `4x=10`, `8x=20` bars/s; `progress += (dt/1000)*bps`, `barIdx = floor(progress)`, `subP = progress - barIdx`. Step/scrub pauses and snaps `subP = 1`.
- **State Machine**: `idle` → `playing` ↔ `paused` → `ended` (increments `replaysDone`; Play resets to `0`) | `empty` (`bars.length < 2`) | `error` (`postSimulate` failure).
- **Narrator Rules** (on integer `barIdx` entry):
  - `signal` (`i === fillIdx - 1`): `信号触发 (T 收盘)：条件满足，挂单将在下一根 K 线开盘执行（防未来函数）。`
  - `fill_buy`: `开盘成交 (T+1)：买入 {qty} @ ${price}，手续费 ${fee}（含 {slip} bps 滑点）。`
  - `fill_sell`: `平仓成交 (T+1)：卖出 @ ${price}，净盈亏 {net_pnl}，手续费 ${fee}。`
  - `end`: `回放结束：终值 ${final_equity}，总收益 {ret}%，最大回撤 {dd}%，费率拖累 {drag}%。`
  - `default`: `第 {i+1}/{N} 根 K 线 · 收盘 ${close} · 观察价格与指标演变…`
- **Empty/Error States**: dashed `--border` canvas frame with centered `--muted` message, controls `disabled`, narrator hidden.

---

## 4. Guided Tour

- **Mechanics** (`#tour-root`, `z-index: 60`, zero dependencies): auto-opens once when `!qa.tour.v1.dismissed`. Measures `target.getBoundingClientRect()` (`+8px` pad) and renders 4 scrim panels (`rgba(22,26,29,.42)`) around the cutout plus a `2px solid var(--accent)` outline. Popover `.tour-card` (`max-width: 320px`, `--surface`, `--shadow-float`) flips below/above/center and updates on `resize`/`scroll`.
- **4 Steps**:
  1. `#open-profile` — `你的量化档案` (`查看学习进度、风险纪律上限与本地统计，全部数据仅保存在浏览器。`)
  2. `.stepper` — `双区导航` (`左侧「教学工坊」循序体验策略机制，右侧「模拟实盘」演练风控与部署路线。`)
  3. `.overview-hero` — `交易回放剧场` (`逐根观看 T 收盘信号与 T+1 开盘成交，直观看见滑点与手续费的影响。`)
  4. `#open-basics` — `随时查阅基础概念` (`点击打开 K 线、盘口价差与滑点微实验，随学随查。`)
- **Dismissal & Keys**: `上一步`/`下一步(完成)`/`跳过引导`; scrim click or `Escape` closes and writes `qa.tour.v1`; `ArrowRight`/`Enter` advances, `ArrowLeft` goes back; focus trapped in `.tour-card` and restored to trigger on exit.

---

## 5. Accessibility & Performance

- **Focus & Semantics**: Profile drawer and Tour popover use `role="dialog" aria-modal="true"`, trap `Tab`/`Shift+Tab`, close on `Escape`, and restore focus to opener. Nav tabs retain roving `tabindex` + `ArrowLeft`/`ArrowRight`.
- **Reduced Motion**: when `prefers-reduced-motion: reduce` matches, disable pulse rings, floating badge drift, and sub-bar interpolation (snap to completed bars); default Theater to `paused` at final frame for manual step/scrub.
- **Canvas DPR & Battery**: cap `dpr = Math.min(window.devicePixelRatio || 1, 2)` and reallocate backing buffers only on size change via `ResizeObserver`. Stop `rAF` immediately on `paused`/`ended`/`idle`, `document.hidden` (`visibilitychange`), or leaving `#stage-0` — zero idle animation frames.

---

## Checklist of Files to Add / Edit

- **Add**: `web/js/profile.js` (profile state + drawer + telemetry), `web/js/theater.js` (Trade Replay Theater engine + canvases), `web/js/overview.js` (Stage 0 dashboard), `web/js/tour.js` (4-step spotlight overlay).
- **Edit**: `web/index.html` (inline SVG logo + favicon, profile chip, tour button, two-zone nav with `#tab-stage-0`/`#stage-0`, `#profile-root`/`#tour-root`), `web/app.js` (stage `0..4` routing, default `0`, pause theater on leave, mount profile/overview/tour), `web/styles.css` (logo, two-zone nav, overview grid, theater HUD/controls, left drawer, tour scrim/card, responsive & reduced-motion rules), `web/js/stages.js` (telemetry & mastery hooks + profile risk defaults).
