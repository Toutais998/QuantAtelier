# QuantAtelier 交接总结（HANDOFF SUMMARY · 第三迭代）

- 生成时间：2026-12-17 12:30 CST
- 工作目录：`D:\Code\Project\HTML_EPUB\QuantAtelier`（`Toutais-PC`，Windows 11 + Ryzen 5800X + RTX 3070）
- 迭代基线：Iteration 2 提交 `eb89f29`（干净工作区）
- 运行方式：Pi Harness（Master Orchestrator）+ `pi-sub-agent` 3 个并行 Worker + 外部 CLI（`codex` 只读审计 1 次、`agy` 经 Windows `agy-lock.py` 串行审计 1 次）
- 强制约束：零真实资金、零真实 IP/Tailscale IP/密钥入库、所有文本 UTF-8 无 BOM + LF 换行；用户手工编辑的 `Docs/tex/量化交易入门.tex` 与 `Docs/量化交易入门.pdf` **严格只读，零 git diff**

## 一、第三迭代交付概览

| 方向 | 交付物 | 要点 |
|---|---|---|
| A. Windows 本地化与跨平台校验 | `scripts/check_parity.py`（659 行）、`Docs/tex/generate_figures.py` 字体候选、`Docs/CONTRACT.md` §11 | 零额外依赖 Python 版 36 组一致性校验（16 main + 3 edge + 11 validation + 6 OOS，容差 2e-4），Windows PowerShell/macOS/Linux 均可直接运行，无需 Git Bash/WSL；`check_parity.sh` 原样保留。中文插图字体回退新增 `Microsoft YaHei` / `SimHei` / `SimSun` / `KaiTi`（仅改列表与 docstring，未运行脚本、未触碰 `assets/*`、`.tex`、`.pdf`）。`CONTRACT.md` 新增 §11 Tauri 2 IPC 契约（三模式、5 个命令、snake_case 参数、数据目录优先级、路径安全、缓存优先级、跨平台校验脚本） |
| B. 资金配置 4 分桶 + 交互式环形图 | `web/js/capital.js`（622 行）、`web/js/paper.js`（68 行）、`profile.js` / `overview.js` / `stages.js` / `styles.css` 升级 | 总资金（`$10,000` 可编辑，100–10,000,000）、备用金（比例 0%–80%，默认 20%）、保证金/持仓占用（Stage 4 未平持仓名义，共享 `paper.js` 内存仓库）、可动用资金（`max(0, 总资金 − 备用金 − 持仓占用)`）。SVG 环形图含 3 扇区 + 中心总资金读数 + 4 行 USD/% 图例 + 悬停/点击/键盘高亮 + 可访问性按钮图例 + 相邻扇区 0.6% 间隙；超限时红色「已侵占备用金红线 · 缺口 $X」、红色侵占弧、图例「超限」红框与 aria-label 实际值；0% 备用金、100% 占用、超限均无负数/NaN 弧，图表扇区始终合计 100%。档案抽屉与总览镜像组件实时联动。Stage 4 下单接入可动用资金：超过额度直接拦截并写入含可操作建议的护栏日志；`reserve-risk` 键控日志随超限出现/恢复自动增删；票面显示 `role="status"` 可动用资金明细 |
| C. Tauri 2 纯 Rust 桌面端 | `src-tauri/`（`Cargo.toml`/`Cargo.lock`、`tauri.conf.json`、`capabilities/default.json`、`icons/` 全量图标、`src/{main,lib,commands,storage,fetcher}.rs`） | `productName: QuantAtelier`、`identifier: com.toutais.quantatelier`、`frontendDist: "../web"`、窗口 `1360x860`/最小 `1024x680`/`decorations: true`、`withGlobalTauri: true`、最小能力仅 `core:default`。5 个命令：`qa_health`、`qa_list_datasets`（fixture 优先；同名缓存标 `cached_copy:true` 不重复；缓存独有条目 `origin:"cache"`）、`qa_get_dataset`、`qa_fetch_market`（镜像 Python 校验/抓取/资金费/缓存，reqwest rustls 原生根证书 + 代理环境变量 + 超时/3 次退避重试）、`qa_paper_status`。数据目录：`QA_DATA_DIR` → cwd/exe 祖先 `data/fixtures` → AppData 回退；`dataset_id` 正则校验 + 缓存目录 canonicalize 越界拒绝 + 独占临时文件原子替换。`cargo test` **29 passed / 2 ignored（实时测试）**；另实测 `live_fetch_binance_smoke`（1.62 s）与 `live_fetch_okx_smoke`（1.21 s）均通过。前端 `bridge.js` 升级三模式：`桌面引擎已连接`（Tauri IPC + 本地 JS 模拟）/ `本地引擎已连接`（Python HTTP，保持原行为）/ `离线教学模式`（内置样本），并对同名 fixture 抓取碰撞保持 fixture 优先语义 |
| 桌面发布构建与快捷方式 | `src-tauri\target\release\QuantAtelier.exe`（12,028,416 字节，内嵌最新 `web/`）、`%USERPROFILE%\Desktop\QuantAtelier.lnk` | `cargo tauri build --no-bundle` 成功；`.exe` 冒烟启动后进程存活、`Responding=True`、窗口标题 `QuantAtelier 量化工坊`、WebView2 子进程正常拉起，`CloseMainWindow()` 干净退出，无崩溃事件。桌面快捷方式已创建并复核：`TargetPath=D:\Code\Project\HTML_EPUB\QuantAtelier\src-tauri\target\release\QuantAtelier.exe`、`WorkingDirectory=D:\Code\Project\HTML_EPUB\QuantAtelier`、`IconLocation=...\src-tauri\icons\icon.ico`、`Description=QuantAtelier - Quantitative Trading Learning & Simulation Workbench`，目标与图标 `Test-Path=True` |
| 根文档与索引同步 | `README.md`、`AGENTS.md`、`File_Scan.md`、`Docs/CONTRACT.md`、`Docs/HANDOFF_SUMMARY.md`、`Docs/CHANGED_FILES.md`、`Docs/Next_Step.md` | 根目录仍仅 3 个 Markdown；`README.md` 更新简体中文 Windows/Tauri 2 快速开始；`AGENTS.md` 补充 `Toutais-PC` 路径、Windows UTF-8 前缀、跨项目并发护栏、Tauri 构建/测试/资产内嵌规则、资金分桶契约与已知陷阱；`File_Scan.md` 全量更新树与行号索引 |

## 二、外部 CLI 熔断与降级审计

> 与 `.ai_handoff/INDEX.md` 全 8 行逐项核对（时间戳、Agent、模型、耗时、熔断标记、原因码、降级、状态、文件 100% 一致）。

| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |
|---|---|---|---|---|---|---|---|---|---|
| T01 | 2026-12-16 19:02 CST | agy | default (Google AI Pro) | 63 | NO | NONE | NONE | VERIFIED | .ai_handoff/T01_ui_spec.md |
| T02 | 2026-12-16 20:55 CST | codex | gpt-6.2-sol (read-only, low) | 44 | NO | NONE | NONE | VERIFIED | .ai_handoff/T02_engine_audit.md |
| T03 | 2026-12-16 21:20 CST | agy | default (Google AI Pro) | 208 | NO | NONE | NONE | VERIFIED | .ai_handoff/T03_ui_audit.md |
| T04 | 2026-12-16 23:11 CST | agy | default (Google AI Pro, agy-lock) | 89 | NO | NONE | NONE | VERIFIED | .ai_handoff/T04_animation_ui_spec.md |
| T05 | 2026-12-17 00:42 CST | agy | default (Google AI Pro, agy-lock) | 182 | YES | TIMEOUT | NONE | VERIFIED | .ai_handoff/T05_ui_audit.md |
| T06 | 2026-12-17 00:41 CST | codex | gpt-6.2-sol (read-only, low) | 39 | NO | NONE | NONE | VERIFIED | .ai_handoff/T06_logic_audit.md |
| T07 | 2026-12-17 11:53 CST | codex | gpt-6.2-sol (read-only, low) | 60 | NO | NONE | NONE | VERIFIED | .ai_handoff/T07_tauri_capital_audit.md |
| T08 | 2026-12-17 11:53 CST | agy | default (Google AI Pro, agy-lock) | 169 | NO | NONE | NONE | VERIFIED | .ai_handoff/T08_desktop_ui_audit.md |

审计说明（第三迭代）：

1. **T07（codex，Tauri/Rust 安全、IPC 契约与资金数学只读审计）**：PowerShell 固定 UTF-8 后执行，`--skip-git-repo-check -c 'features.apps=false' --sandbox read-only -c 'model_reasoning_effort="low"' --model gpt-6.2-sol`，退出码 0，耗时 60 s（阈值 180 s），无熔断、无降级；结论 `FAIL — P0:0 / P1:2 / P2:2`，全部 4 项已修复并复验（见 §三 3.1），未触发 `gpt-6.3-astra` 升级。
2. **T08（agy，桌面壳与资金环形图 UX 只读评审）**：经 Windows `python "$env:USERPROFILE\.local\bin\agy-lock.py" --wait-timeout 60 --exec-timeout 180 -- -p ...` 单进程串行执行，退出码 0，耗时 169 s（< 180 s），无 `LOCK_TIMEOUT`/`EXEC_TIMEOUT`、未写入任何文件；结论 `PASS_WITH_FINDINGS — P0:0 / P1:8 / P2:5`，全部 13 项已修复并复验（见 §三 3.2）。备选降级 `claude-sonnet-5-5` 未触发。
3. 第三迭代两次外部 CLI 均在各自仓库串行执行（仓内外部并发 ≤ 1，遵守全局 `agy` 串行锁与 `codex`/`claude` ≤ 2 上限），全程未使用 `--resume`，未覆盖 `~/.claude`、`~/.codex`、`~/.pi` 配置。
4. 第一、二迭代遗留记录保留如上表：T05 因 180 s 执行超时（exit 124）记 `Breaker=YES / Reason=TIMEOUT / Fallback=NONE / Status=VERIFIED`，输出已足够并在第二迭代全部修复；T01–T06 原始交接单文件未随仓库同步，本次按 `Docs/HANDOFF_SUMMARY.md` 原表恢复并保留 T01–T06 行。

## 三、多 AI 审计发现与修复闭环（第三迭代）

### 3.1 T07（codex）— Rust/Tauri 安全、IPC 与资金数学

| 级别 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P1 | `src-tauri/src/storage.rs:552` | 缓存写入会跟随符号链接/联接点，且直接写入在中断时可能留下不完整 JSON | `write_cache_json()` 规范化缓存目录并要求位于数据根内，校验目标路径；改为独占创建临时文件 + `sync_all` + `rename` 原子替换，失败清理临时文件；新增 `cache_write_is_atomic_and_leaves_no_temp_files` 测试 |
| P1 | `web/js/bridge.js:458` | Tauri 抓取同名 fixture 时覆盖内存数据集，违反 CONTRACT §11.2 fixture 优先 | `postFetch()` Tauri 分支检测到与内置样本同名时保留 canonical fixture 于 `datasetCache`，仅缓存无碰撞的新数据集；Stage 4 检测 canonical 与 fetched 对象差异后展示 fixture 摘要并记录「优先使用同名内置样本」日志，实时数据仍落盘 `data/cache` |
| P2 | `src-tauri/src/commands.rs:97` | 强类型 IPC 参数解码在进入处理器前拒绝非法参数，无法返回统一 `invalid_params` 错误包，且绕过 JSON limit 校验 | `qa_fetch_market` 改为 `Option<Value>` 参数，处理器内用 `parse_string_arg` + `fetcher::parse_limit_value` 校验并返回统一错误包；新增 `fetch_args_validate_missing_and_wrong_types` 测试 |
| P2 | `src-tauri/src/fetcher.rs:364` | 非法代理警告打印原始代理 URL（可能含凭据） | `env_proxy_url()` 返回环境变量名 + URL，告警仅记录环境变量名，不回显代理地址/错误详情 |

### 3.2 T08（agy）— 桌面壳、资金环形图与 Stage 4 体验（8 P1 + 5 P2 全部关闭）

| 级别 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P1 | `stages.js:2571-2582` | 超限日志建议「提高备用金缓冲」会适得其反 | 改为建议平掉部分持仓、提高总资金或适度调低备用金比例 |
| P1 | `stages.js:2630-2645` | 备用金拦截日志缺少可操作步骤 | 追加建议：名义调至 ≤ 可动用资金、先平仓、或在档案中提高总资金/调低备用金比例 |
| P1 | `capital.js` | 悬停/点击空的 `$0` 图例行会激活隐藏扇区并让可见弧变暗 | `setHover`/`togglePin` 忽略 `chartPct <= 0`；空图例行加 `.is-empty`、`aria-disabled="true"`、`tabindex=-1` |
| P1 | `capital.js` | 超限时图表未标示、margin 扇区 `aria-label` 仍报截断后数值 | 新增红色 `.capital-encroach` 侵占弧（缺口/总资金占比）；margin aria-label 使用实际占用与百分比并附「已侵占备用金红线，缺口 $X」；margin 图例行红框 + 内联「超限」标签 |
| P1 | `capital.js` / `styles.css` | 环形图可访问性缺陷（`svg role="img"` 吞掉子按钮、图例仅鼠标事件、无焦点环） | `svg role="group"`；图例扇区改为 `role="listitem"` 内的真实 `<button>`，支持 focus/blur、Enter/Space 固定、Escape 解除、`aria-pressed`；新增 `:focus-visible` 强调与根节点 Escape 解除固定 |
| P1 | `styles.css` | 大额总资金（$100,000–$10,000,000）中心读数与圆环碰撞/断行 | 中心容器 `padding: 0 26%`、数值 `white-space: nowrap`、≥8 字符加 `.is-long` 缩小字号，紧凑/移动端覆盖 |
| P1 | `styles.css` / `overview.js` | 总览资金卡片占满整行且右半浪费严重 | ≥901px 改为 2 列（环形图+图例 / 规则与实时状态侧栏 `#overview-capital-status`），移动端堆叠 |
| P1 | `stages.js` / `styles.css` | Stage 4 可动用资金仅用红色提示，缺少文本缺口、live region 与输入关联 | 加 `role="status" aria-live="polite"`、`aria-describedby="s4-available-capital"`，超限时前置文本「已侵占备用金（缺口 $X）」 |
| P2 | `styles.css` | 图例圆角硬编码、激活加粗导致换行抖动 | 改用 `var(--radius-sm)`，字重保持恒定 |
| P2 | `profile.js` | 输入总资金逐键 clamp 会闪现误报超限；缺范围提示 | 仅合法区间内实时更新，change/blur 再 clamp；添加 `$100 – $10,000,000` 提示 |
| P2 | `overview.js` | 总览「编辑资金配置」只打开抽屉顶部 | `ctx.openProfile({focusId:'profile-capital-total'})`，抽屉滚动并聚焦总资金输入 |
| P2 | `app.js` / `tauri.conf.json` | 徽标版本号悬空、页脚前缀不统一、离线标题措辞、窗口标题缺中文名 | 版本号按需拼接；统一 `引擎状态：…` 页脚；离线标题改「在本地完成所有计算」；窗口标题 `QuantAtelier 量化工坊` |
| P2 | `capital.js` | 色弱下相邻扇区对比、固定态与悬停区分、Escape 行为 | 相邻可见扇区留 0.6% 绘制间隙；固定态 `data-pinned` 阴影/左侧色条；根节点 Escape 解除固定 |

## 四、并行 Worker（pi-sub-agent）执行记录

| Worker | 范围 | 结果 |
|---|---|---|
| Worker 1（Windows 本地化与一致性） | `scripts/check_parity.py`、`Docs/tex/generate_figures.py` 字体列表、`Docs/CONTRACT.md` §11/§9 | 成功：新增跨平台 36 组校验脚本（36/36 通过，Docs/ 子目录运行亦通过）；Windows 字体回退仅改候选列表并通过 `py_compile`；契约更新完成；`pytest` 96 passed |
| Worker 2（纯 Rust Tauri 2 后端） | `src-tauri/**`、`.gitignore` 忽略规则 | 成功：初始化 Tauri 2 工程、由 `web/assets/favicon.svg` 生成完整图标（`icon.ico` 13,589 字节 6 尺寸合法头、`icon.icns`、PNG）、实现 5 个命令与路径安全/原子缓存/代理重试抓取，初始 `cargo test` 27 passed / 2 ignored；后续 T07 修复后 29 passed / 2 ignored |
| Worker 3（资金环形图与三模式桥接） | `web/js/{capital,paper,bridge,profile,overview,stages,pedagogy}.js`、`web/app.js`、`web/styles.css` | 成功：实现 4 分桶数学与交互式 SVG 环形图、`paper.js` 共享持仓仓、档案/总览实时联动、Stage 4 备用金护栏与三模式桥接；`node --check` 全过、Node 纯数学断言通过；随后 T07/T08 修复由主控直接完成并复验 |

## 五、验证门结果（第三迭代）

| 检查项 | 结果 |
|---|---|
| `uv run pytest -v` | **96 passed**（0.45 s） |
| `uv run python -m py_compile engine/*.py tests/*.py Docs/tex/generate_figures.py scripts/check_parity.py` | 通过（exit 0） |
| `uv run python scripts/check_parity.py` | **36/36 passed**（edge 3/3, main 16/16, oos 6/6, validation 11/11，容差 2e-4，0 差异） |
| `bash scripts/check_parity.sh` | 保留未改，基线 36/36 通过 |
| `node --check web/app.js web/js/*.js` | 13 个 JS 模块全部通过 |
| `cd src-tauri && cargo test` | **29 passed, 0 failed, 2 ignored**（离线单测；忽略项为实时网络冒烟） |
| Rust 实时抓取 | `live_fetch_binance_smoke` 1.62 s 通过；`live_fetch_okx_smoke` 1.21 s 通过（含 schema、升序、无缺口、缓存落盘断言） |
| Tauri 2 发布构建 | `cargo tauri build --no-bundle` 成功，`src-tauri\target\release\QuantAtelier.exe` 12,028,416 字节，构建时间晚于全部 `web/` 与 Rust 源码修改 |
| 无头 Chrome — 连接模式 | PASS（3.3 s）：徽标 `本地引擎已连接`、页脚 `引擎状态：本地引擎已连接`；总览/档案环形图默认 `$10,000/$2,000/$0/$8,000`；空图例行不激活；图例按钮点击固定 + Escape 解除 + `svg role="group"`；档案改总资金 `$20,000` / 备用金 50% 实时同步总览与 `localStorage`；非法部分输入 `5` 不误 clamp；Stage 4 备用金 80% 下 `$2,200` 被拦截并含建议；`$1,500` 成交后占用/可动用实时同步；总资金 `$1,800` 触发超限（缺口 `$1,140`）显示红警告/侵占弧/超限标签/margin aria 实际值/总览状态/Stage 4 前缀与 `reserve-risk` 日志；移除持仓后恢复；`ETHUSDT 4h fixture 50 根` 抓取成功；控制台异常 **0** |
| 无头 Chrome — 离线模式 | PASS（0.7 s）：徽标 `离线教学模式`、页脚 `引擎状态：离线教学模式（内置样本）`；备用金 0% 边界（备用金扇区隐藏、可动用 100%、空图例不可激活）；Stage 4 抓取按钮禁用；仅预期 `/api/health` 404 探测被过滤，JS 异常/console.error **0** |
| 无头 Chrome — Tauri 模拟模式 | PASS（1.4 s）：注入 `window.__TAURI__.core.invoke` mock；徽标 `桌面引擎已连接`、13 数据集；调用 `qa_health`、`qa_list_datasets`、`qa_get_dataset({dataset_id})`、`qa_paper_status`；无未知命令；Tauri 抓取启用并提示 `qa_fetch_market`；同名 `BTCUSDT 1h` 抓取保留 720 根样本并记录优先日志（调用参数 snake_case 正确）；非碰撞 `ETHUSDT 4h` 抓取 50 根；本地模拟 + 纸面下单正常；控制台异常 **0** |
| 桌面发布 `.exe` 冒烟 | 启动进程存活 > 4 s、`Responding=True`、窗口标题 `QuantAtelier 量化工坊`、WebView2 子进程正常；`CloseMainWindow()` 优雅退出；Windows 应用日志无崩溃/WebView2 致命错误；进程数清零 |
| 桌面快捷方式 | `C:\Users\Administrator\Desktop\QuantAtelier.lnk` 已创建（1,501 字节）；`LNK_EXISTS=True`、`TARGET_EXISTS=True`、`ICON_EXISTS=True`；目标/工作目录/图标/描述全部核对一致 |
| 受保护教材文件 | `git status --porcelain -- Docs/tex/量化交易入门.tex Docs/量化交易入门.pdf` 为空（**零改动**）；`Docs/tex/assets/*` 未改动 |
| 根目录与编码卫生 | 根目录仅 `README.md` / `AGENTS.md` / `File_Scan.md`；全部文本文件 **0 CR 字节**、UTF-8 无 BOM；无真实 IP / Tailscale IP / 密钥 |
| `.gitignore` 与缓存边界 | `git check-ignore` 确认 `src-tauri/target/`、`src-tauri/gen/`、`data/cache/*` 被忽略；`data/cache/` 冒烟后清理；`.ai_handoff/` 仅保留 `INDEX.md`、`T07_tauri_capital_audit.md`、`T08_desktop_ui_audit.md`（临时验证脚本与 Worker 草稿已清理） |

## 六、风险与备注

- 桌面端真实窗口交互验证采用「Rust 单元与实时抓取测试 + 无头 Chrome 三模式（含 Tauri IPC mock）+ release `.exe` 进程/WebView2 冒烟」组合；WebView2 远程调试参数被 wry 覆盖，未能在 release 窗口内直接启用 CDP，因此桌面 WebView 内 DOM 行为由等价 mock 与真实 Rust 命令测试覆盖。
- `QuantAtelier.exe` 内嵌 `web/` 资源：后续修改 `web/` 后必须重跑 `cd src-tauri && cargo tauri build --no-bundle`，否则桌面端仍展示旧前端。
- 桌面端标注 `com.toutais.quantatelier` 的图标包同时包含 `tauri icon` 生成的移动端占位图标（`src-tauri/icons/android`、`ios`），不影响 Windows 构建，后续可按需精简。
- `Toutais-Linux` 仍只承担 Phase 2 轻量模拟盘守护进程，绝不在该主机编译 Rust；`qa_paper_status` 保持 `/api/paper/status` 同构占位。
- 用户手工编辑的 `Docs/tex/量化交易入门.tex` 与 `Docs/量化交易入门.pdf` 保持严格只读（零 diff）；`generate_figures.py` 只更新字体候选列表，未运行、未覆盖 `Docs/tex/assets/*`。
- `Toutais-PC` 原先缺少 `uv`，本次通过 `python -m pip install uv` 安装 `uv 0.13.17`（`C:\Python314\Scripts\uv.exe`），并在仓库内生成 `.venv`（git-ignored）。
- 本地 Git 提交仅保存在本机（未 push），等待用户手动推送。
