# QuantAtelier UI Specification (from agy, T01)

# QuantAtelier — Pure-CSS & Canvas UI Specification

## 1. Aesthetic Direction
- **Palette ("Swiss Quant Ledger")**: crisp light-mode scientific workbench; no gradients, purple glows, or glassmorphism.
  - `--bg: #F6F7F4` | `--surface: #FFFFFF` | `--surface-2: #EEF0EC` | `--border: #D9DDD6`
  - `--text: #161A1D` | `--muted: #5C6670` | `--accent: #1C5D99`
  - `--up: #157F56` (profit/buy/long) | `--down: #C73E3A` (loss/sell/short/danger) | `--warn: #B86B14`
- **Typography**: system fonts only.
  - `--font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`
  - `--font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace`
  - Apply `font-variant-numeric: tabular-nums lining-nums` to all KPIs, sliders, tables, and chart axes.
- **Scale & Surfaces**: spacing `4 / 8 / 12 / 16 / 20 / 24 / 32px`; radii `4px` (badges/inputs), `8px` (cards/buttons), `12px` (drawer). Flat `1px solid var(--border)` for all cards; `box-shadow: 0 8px 24px rgba(22,26,29,.10)` strictly for floating tooltips and Basics drawer.

## 2. Layout Skeleton
- **App Shell**: vertical grid — Sticky Header (`56px`: brand `QuantAtelier 量化工坊`, connection badge `离线教学模式`/`本地引擎已连接`, `基础概念` drawer button) → Stepper (`52px`, 4 stage tabs) → Stage Body (`max-width: 1360px`, centered, `20px 24px` padding) → Footer (`44px`, disclaimer + data state).
- **Stage Body Grid**: `grid-template-columns: minmax(0, 1fr) 340px; gap: 20px`.
  - **Left Column**: Metrics Readout (quantitative verdict) → Canvas Charts (visual proof) → Comparison/Ledger Table.
  - **Right Rail**: Parameter Panel (live hypothesis sliders/toggles) → Lesson Rail ("为什么" STEM callouts).
- **Breakpoints**:
  - `>=1280px`: `1fr 340px`, 4-up KPI row, `440px` drawer.
  - `768–1279px`: `1fr 300px`, 2×2 KPI grid, `400px` drawer.
  - `<768px`: 1-col stack (KPI → Controls → Charts → Lesson Rail → Table), horizontal-scroll stepper, `100vw` drawer.

## 3. Stage-by-Stage Content Blocks
- **Stage 0 Drawer (`基础概念`, slide-over)**: 4 stacked interactive mini-labs — ① K线解剖 (OHLC hover diagram), ② 盘口买卖价差 (mini bid/ask bars + spread bps), ③ Maker/Taker 费率对比, ④ 滑点计算器 (下单金额 vs 盘口深度 → 实际成交价).
- **Stage 1 (`1 定投基准`)**: ① KPI row (总投入/终值/收益率/最大回撤/累计费率拖累) → ② Price + DCA buy-point Canvas → ③ Equity Canvas (定投 vs 一次性买入 vs 无摩擦基准) → ④ Right rail: 周期/手续费(bps)/滑点(bps) sliders + "手续费复利拖累" callout.
- **Stage 2 (`2 趋势与均值回归`)**: ① Toolbar: timeframe segmented switch (`15m`/`1h`/`4h`/`1d`) + strategy toggle (`双均线 CTA`/`布林带均值回归`) → ② KPI row with vs-DCA `Δ` badge → ③ Price + MA/BOLL + Buy/Sell markers Canvas → ④ Equity + synced Drawdown Canvas → ⑤ Side-by-side comparison table (vs DCA) → ⑥ Right rail: window/band sliders + "单边市 vs 震荡市" callout.
- **Stage 3 (`3 期现资金费率套利`)**: ① Risk header: 杠杆/保证金安全仪表 (safe/warn/danger bar) + `负资金费率压力测试` toggle → ② KPI row (净年化/累计资金费/基差敞口/保证金占用) → ③ Dual Canvas: cumulative funding cashflow bars + spot-perp basis curve → ④ Dual-Leg Ledger Table (现货多头 vs 永续空头, 净Delta) → ⑤ Right rail: 本金/杠杆/费率 sliders + "负费率反噬" warn callout.
- **Stage 4 (`4 模拟盘与部署架构`)**: ① Paper-trading simulated order ticket + live/replayed positions & PnL ledger → ② Risk guardrail log (最大回撤/仓位拦截记录) → ③ 2-Phase Roadmap cards (`Phase 1: Tauri 2 桌面端` → `Phase 2: 轻量 Linux 守护进程`) with status badges.

## 4. Component Tokens
- **Metric Card**: `padding: 12px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px`; label `12px var(--muted)`, value `22px 600 var(--font-mono)`, delta pill `11px`.
- **Slider Row**: top flex line (label `13px` + mono readout badge) over `input[type=range]` (`accent-color: var(--accent)`, `height: 4px` track).
- **Callout**: `padding: 12px 14px; border-radius: 8px; border-left: 3px solid`; `info` (`--accent` / `#EEF5FB`), `warn` (`--warn` / `#FDF6EC`), `danger` (`--down` / `#FCEFEF`).
- **Table**: `width: 100%; border-collapse: collapse; font-size: 13px`; `th` `11px var(--muted) var(--surface-2)`; numeric cells right-aligned `--font-mono`; row hover `#F9FAF8`.
- **Badge**: `padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500`; offline (`--surface-2`/`--muted`), connected (`#E8F5EF`/`--up`).
- **Tab/Stepper**: horizontal flex with numbered pill `1–4`; active tab `2px solid var(--accent)` bottom bar + `--text` `600`; inactive `--muted`.
- **Chart Legend**: inline flex above canvas, `12px var(--muted)`, `10px×3px` color swatch per series.
- **Tooltip**: `position: absolute; pointer-events: none; background: #161A1D; color: #FFFFFF; padding: 8px 10px; border-radius: 6px; font: 12px/1.5 var(--font-mono)`.

## 5. Canvas Chart Specs
- **HiDPI & Resize**: sync via `ResizeObserver`; set `canvas.width = Math.round(cssW * dpr)`, `canvas.height = Math.round(cssH * dpr)`, `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)` where `dpr = Math.min(window.devicePixelRatio || 1, 2)`.
- **Plot Box & Axes**: padding `{top: 12, right: 56, bottom: 26, left: 12}`; right-side Y-axis ticks, bottom X-axis timestamps; `11px var(--font-mono)` in `--muted`; horizontal dashed gridlines (`#E4E7E1`, `[3, 3]`).
- **Series & Markers**: primary equity/price `#1C5D99` (`2px`), DCA benchmark `#6E7781` (`1.5px` dashed), drawdown fill `rgba(199,62,58,.14)` + `#C73E3A` stroke, funding positive/negative bars `--up`/`--down`. Trade markers: buy `▲` `#157F56`, sell `▼` `#C73E3A`, DCA `●` `#1C5D99`.
- **Interaction & States**: vertical `1px` dashed crosshair on mousemove + nearest-index snap tooltip showing timestamp, price/equity, strategy vs benchmark diff, and active signal. Empty/offline fallback: centered `--muted` message (`暂无数据 — 已切换至内置教学样本`) with `1px dashed var(--border)` frame.

## 6. Beginner Pedagogy & Guardrails
- **"为什么" Callouts**: every stage's right rail surfaces 1–2 concise STEM-intuition callouts reacting to live parameters (e.g., high fee/turnover triggers `warn` explaining friction drag; negative funding toggle triggers `danger` explaining bleed vs basis risk).
- **Terminology Tooltips**: wrap jargon (`基差`, `滑点`, `最大回撤`, `夏普比率`, `Delta中性`, `资金费率`) in `<button class="term">` with dotted underline (`1px dotted var(--accent)`) opening a compact single-sentence definition popover on hover/focus.
- **Risk Guardrails**: persistent footer line + inline `warn` banner on Stages 3 & 4: `教学模拟提示：本工具仅用于量化机制与数学直觉演示，不构成任何投资建议；历史回测与模拟盘表现不代表未来真实收益。`
