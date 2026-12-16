# QuantAtelier 交接总结（HANDOFF SUMMARY · 第二迭代）

- 生成时间：2026-12-17 01:10 CST
- 工作目录：`/Users/toutais/Desktop/Code/HTML/QuantAtelier`
- 迭代基线：Iteration 1 提交 `95c646d`（已核验干净工作区）
- 运行方式：Pi Harness（Master Orchestrator）+ `pi-sub-agent` 并行 Worker + 外部 CLI（`agy` 经 `agy-lock.py` 跨会话串行 / `codex` 只读）
- 约束：零真实资金、零真实 IP / 密钥入库、文本文件 UTF-8 无 BOM 且 LF 换行

## 一、第二迭代交付概览

| 方向 | 交付物 | 要点 |
|---|---|---|
| 实时行情抓取实测 | `Docs/CONTRACT.md` §10.1、`data/cache/`（忽略） | `binance` 2.01 s / `okx` 1.97 s 均成功返回 500 根 1h K 线 + 62 次资金费、`missing_bars=0`；`POST /api/fetch` 经本地服务 200；阶段 4 页面用 `ETHUSDT 4h` 实测抓取 500 根实时 K 线并入库展示（0 控制台错误）。发现同名数据集（`BTCUSDT_1h`）列表优先显示内置样本，已在契约与 README 说明 |
| 一致性校验脚本 | `scripts/check_parity.sh`（606 行，可执行） | 合并 JS ↔ Python 全字段比对：main 16 + edge 3 + validation 11 + OOS split 6 = **36/36 通过**，容差 2e-4，任何差异非零退出 |
| 样本内/外切分 | `engine/simulator.py`、`web/js/simulator.js`、`tests/test_simulator.py` | `split_ratio`（0.0–0.9，默认关闭）作用于 `dual_ma`/`bollinger`；`extras.split` 恒在（未启用为 `null`）；窗口收益/年化/回撤/夏普/交易数、`degradation_pct`、`overfit_flag`、`insufficient_split_data`/`overfit_suspected` 告警；新增 20 项 pytest（合计 **96 passed**） |
| 网页工作台升级 | `web/`（`index.html` 232 行、`styles.css` 3216 行、`app.js` 308 行、`js/` 12 模块） | 定制几何 SVG 标识 + `favicon.svg`；左上 `Toutais` 量化档案抽屉（`localStorage` 持久化、掌握度、风险纪律、学习统计、二次确认重置）；默认落地 **总览工作台** + 双区导航（教学工坊 / 模拟实盘）；**交易动画剧场**（逐根 K 线生长、T 信号脉冲与 T+1 成交标记、浮动费用/滑点标注、同步权益曲线、HUD、中文旁白、播放/单步/1x–8x/拖动/重置）；4 步新手导览；阶段 1/2 标的与周期选择；阶段 2 OOS 切分与对比卡；阶段 4 风控绑定档案并动态提示 |
| T03 遗留 P2 收口 | `web/js/{charts,basics,stages}.js`、`web/app.js` | 指针/触屏十字线、首尾柱内缩、`BasisChart` 刻度加 `bps` 单位、基础概念抽屉 `inert`/`aria-pressed`、启动错误可见兜底、切换数据集同步页脚、阶段 4 执行风险提示 |
| 图文讲义与 PDF | `Docs/tex/量化交易入门.tex`、`Docs/tex/generate_figures.py`、`Docs/tex/assets/`、`Docs/量化交易入门.pdf` | 7 章 `ctexart` + `tcolorbox` 排版，嵌入 6 张真数据插图（`fig01`–`fig06`）与 2 个 GIF（`anim_trade_replay.gif` 0.71 MB、`anim_fee_drag.gif` 0.83 MB）；`xelatex` 3 遍编译成功：**27 页 / 1.16 MB / 0 错误 / 0 缺失字形 / 1 处 overfull**；无中间产物残留；原 `Docs/量化交易入门.md` 首行已加归档说明，正文保留 |

## 二、外部 CLI 熔断与降级审计

> 与 `.ai_handoff/INDEX.md` 全 6 行逐项核对（时间戳、模型、耗时、熔断标记、原因码、降级、状态、文件 100% 一致）。

| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |
|---|---|---|---|---|---|---|---|---|
| T01 | 2026-12-16 19:02 CST | agy | default (Google AI Pro) | 63 | NO | NONE | NONE | VERIFIED | .ai_handoff/T01_ui_spec.md |
| T02 | 2026-12-16 20:55 CST | codex | gpt-6.2-sol (read-only, low) | 44 | NO | NONE | NONE | VERIFIED | .ai_handoff/T02_engine_audit.md |
| T03 | 2026-12-16 21:20 CST | agy | default (Google AI Pro) | 208 | NO | NONE | NONE | VERIFIED | .ai_handoff/T03_ui_audit.md |
| T04 | 2026-12-16 23:11 CST | agy | default (Google AI Pro, agy-lock) | 89 | NO | NONE | NONE | VERIFIED | .ai_handoff/T04_animation_ui_spec.md |
| T05 | 2026-12-17 00:42 CST | agy | default (Google AI Pro, agy-lock) | 182 | YES | TIMEOUT | NONE | VERIFIED | .ai_handoff/T05_ui_audit.md |
| T06 | 2026-12-17 00:41 CST | codex | gpt-6.2-sol (read-only, low) | 39 | NO | NONE | NONE | VERIFIED | .ai_handoff/T06_logic_audit.md |

审计说明（第二迭代）：

1. **T04（agy，Logo/总览/剧场设计规范）**：经 `agy-lock.py --wait-timeout 60 --exec-timeout 360` 单进程串行执行，外层 `gtimeout 380`，退出码 0，耗时 89 s，纯 `stdout` 10.2 KB，未写入任何文件；已转写进交接单并落盘 `Docs/UI_SPEC_ITER2.md`。备选降级 `claude-sonnet-5-5` 未触发。交接单拟稿 429 词（略超 400 词目标）。
2. **T06（codex，逻辑与防作弊只读审计）**：退出码 0，耗时 39 s（阈值 180 s），结论 `PASS_WITH_FINDINGS — P0: 0, P1: 0, P2: 2`。确认 OOS 切分数学、JS/Python 一致性与剧场 `T→T+1` 时间线无缺陷；两条 P2 分别为「`check_parity.sh` 依赖 Bash/Unix」与「`CONTRACT §10.1` 同名数据集优先样本的说明需核对」（后者已对照 `engine/data_fetcher.py` 的 `list_datasets` 逐行确认属实，实时抓取 ID 命名空间列后续事项）。未触发 `gpt-6.3-astra` 升级。
3. **T05（agy，总览/Logo/档案/剧场/导览 UX 评审）**：经 `agy-lock.py --exec-timeout 180` 执行，在 **180 s 触发执行超时（exit 124）**，进程被中断前已向 `stdout` 输出 7,461 字节、17 行 P1/P2 发现（末行被截断）。按协议**未重试、未启用降级模型**（发现已足够可执行），熔断记录为 `Breaker = YES / Reason = TIMEOUT / Fallback = NONE / Status = VERIFIED`。全部 P1 与 4 条可执行 P2 已由 Web Worker 修复并经无头 Chrome 复验（见 §三）。
4. 第一迭代遗留说明：T02 首次包装因 macOS 当时缺少 `timeout` 二进制返回 127（CLI 未启动，不计熔断）；T03 耗时 208 s 超出 180 s 只读软阈值但正常退出返回完整结果。本迭代起统一改用 coreutils `gtimeout`，`agy` 全部经 `~/.local/bin/agy-lock.py` 串行包装。
5. 全程未使用 `--resume`，未覆盖任何 `~/.claude`、`~/.codex`、`~/.pi` 配置文件；所有外部 CLI 调用均追加 `< /dev/null`。

## 三、多 AI 审计发现与修复闭环（第二迭代）

### 3.1 T06（codex）— OOS 切分 / 剧场时间线 / 校验脚本

| 级别 | 位置 | 结论/问题 | 处理 |
|---|---|---|---|
| — | `engine/simulator.py` §4.5、`web/js/simulator.js`、`web/js/theater.js`、`scripts/check_parity.sh` | OOS 公式与双端一致性、T 信号 → T+1 成交归属、HUD 不预读未来成交、脚本全字段递归比对（36 例、2e-4 容差）全部通过 | 无需修改 |
| P2 | `scripts/check_parity.sh` | 依赖 Bash/Unix 工具链（`mktemp`/`rm`） | 保留设计，`AGENTS.md` 已注明 Windows 需 WSL/Git Bash |
| P2 | `Docs/CONTRACT.md` §10.1 | 需确认「同名数据集列表优先样本」的说明 | 已核对 `list_datasets()` 实现属实；建议后续为实时抓取 ID 命名空间化（列入 `Docs/Next_Step.md`） |

### 3.2 T05（agy）— 总览 / 档案 / 剧场 / 导览（12 项 P1 + 4 项 P2，全部修复）

| 级别 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P1 | `theater.js` | `信号 T` 脉冲只在到达 T+1 时与成交动画同时生成，未在 T 根单独呈现；暂停状态下单步/拖动动画冻结在 t=0 | `syncTriggers` 改为在进入 `signalEvents` 对应 bar 时触发 `信号 T` 光环/标签；暂停单步与拖动启动短时自停 overlay rAF 使动画自然淡出 |
| P1 | `theater.js` | `drawTag`/`drawAnnotation` 仅钳制到 `MAX_SAFE_INTEGER` 且无上边界，滚动视窗右侧成交的标注会盖住 Y 轴或裁出画布 | 传入 `plot` 边界，`left` 钳制到 `[plot.x+4, plot.x+plot.w-w-4]`、`top ≥ plot.y+4` |
| P1 | `app.js` / `overview.js` | 总览在 `detectMode()`/`listDatasets()` 完成前就启动剧场（连接模式先用离线 JS 算一遍，缺样本时卡在 empty） | 移除同步启动，`bootstrap()` 在模式与数据集就绪后调用 `theater.reload()` |
| P1 | `tour.js` | 导览不滚动目标、离屏元素被当作可见；从快捷入口重播时 `.stepper` 轮廓高度为 0、卡片可能遮挡剧场控制 | 进入步骤先 `scrollIntoView({block:'nearest'})` 并等待滚动/rAF，要求目标垂直可见否则居中回退，卡片避让切口 |
| P1 | `styles.css` | 移动端 `.stage-main{display:contents}` 下 `.stage-split` 无 `order`，样本内外对比卡被顶到 KPI 之前 | `@media (max-width:767px)` 中加 `.stage-split{order:4}`，课表/表格顺延 |
| P1 | `profile.js` / `overview.js` | `recordVisitStage()` 首次点 Tab 即置 `mastery[sN]=true`，使总览「已访问」徽标不可达并虚增掌握度与等级 | 访谈只记 `visitedStages`；新增 `markStageMastery(n)` 仅在用户实际改参数/下单等交互时点亮，手动复选框保留 |
| P1 | `profile.js` | 「重置档案」一键清空无确认 | 改为两步内联确认（首次点击变「确认重置？」，4 s 超时或失焦复原，二次点击才执行） |
| P1 | `theater.js` | 重置按钮文案也叫「重播」，且播完后播放键也变「重播」，两个「重播」语义冲突 | 重置键改为「重置」，「重播」仅保留给结束后播放键 |
| P1 | `profile.js` / `theater.js` / `stages.js` | 隐藏阶段与剧场的初始后台挂载各自调用 `recordSimRun()`，首屏即显示「累计回测次数 = 4」 | `recordSimRun({countRun:false})` 用于启动/初始挂载，仅用户触发动作计数（复验首屏为 0） |
| P1 | `charts.js` | 触屏 `pointerup` 立刻 `handleLeave()`，点击查看提示在抬手瞬间消失 | 触摸/笔 `pointerup` 保持吸附提示，直到画布外点击或 `pointercancel`；鼠标行为不变 |
| P1 | `stages.js` | 阶段 1/2 工具栏 `<select>` 与 `<span>` 标签未关联，辅助技术无法命名 | 改用真实 `<label for="…">`（`#s1-symbol`/`#s1-timeframe`/`#s2-symbol`） |
| P1 | `pedagogy.js` / `stages.js` | 阶段 4 护栏提示硬编码 `Toutais`，改名后不更新 | 传入并转义实时 `profile.name`，档案订阅在姓名变化时重新渲染课表 |
| P2 | `overview.js` / `app.js` | 剧场副标题重复前缀、风控数字在 KPI 与快捷入口顺序不一致且无编辑入口、跳转按钮未标明目标阶段、导览关闭后焦点回错位置 | 已全部修正（增加「编辑风控档案」按钮并打开档案抽屉；跳转按钮显示 `前往 Stage N 调参 →`；导览记录实际触发按钮） |

### 3.3 第一迭代审计回顾（已闭环）

- **T02（codex）**：1 P0 + 6 P1 —— 永续与现货数量严格相等实现真 Delta 中性、空保证金历史返回 `null` 不再误报强平、JS 校验语义与 Python 对齐、非正开仓价补充 `invalid_entry_price` 告警；均有回归测试。
- **T03（agy）**：4 P0 + 11 P1 + 10 P2 —— 滑点实验量纲改为 VWAP、▲/▼ 标记方向翻转、空保证金率提示守卫、资金费事件索引错位修正、阶段 4 按标估值 + 累计敞口拦截、术语按钮移出 `<label>` 并可点击收起、新增 `/api/dataset/<id>` 预载；本迭代已收口剩余 P2。

## 四、并行 Worker（pi-sub-agent）执行记录

| Worker | 范围 | 结果 |
|---|---|---|
| Worker 1（引擎/抓取/校验） | `engine/simulator.py`、`tests/test_simulator.py`、`scripts/check_parity.sh`、`Docs/CONTRACT.md` §10.1 | 成功：OOS 切分实现 + 20 项新测试（96 passed）、36/36 一致性通过、Binance/OKX 实时抓取均成功、`/api/fetch` 经服务 200 |
| Worker 2（网页升级） | `web/**`（新增 `profile.js`/`overview.js`/`theater.js`/`tour.js`、`assets/favicon.svg`） | 60 轮上限前已写完所有文件与 JS 镜像；由主控补齐无头 Chrome 验收、修复剧场 X 轴标签重叠与档案副标题分隔符，随后经 T05 审计并由修复 Worker 完成 12 项 P1 + 4 项 P2 |
| Worker 3（插图与 LaTeX） | `Docs/tex/**`（`generate_figures.py`、`量化交易入门.tex`、`assets/`）、`Docs/量化交易入门.md` 首行 | 60 轮上限前已生成 6 张 PDF 插图 + 2 个 GIF、写好 855 行 `.tex` 并加归档说明；主控完成 `xelatex` 3 遍编译（27 页、0 错误、0 缺失字形）、PDF 复制与逐页抽检 |
| Worker 4（T05 修复） | `web/**` | 成功：12 项 P1 + 4 项 P2 全部关闭，`node --check` 全过、无头 Chrome 无错误、首屏回测计数归零 |

## 五、验证门结果

| 检查项 | 结果 |
|---|---|
| `uv run pytest -v` | **96 passed** |
| `uv run python -m py_compile engine/*.py tests/*.py Docs/tex/generate_figures.py` | 通过 |
| `bash scripts/check_parity.sh` | **36/36 passed**（main 16、edge 3、validation 11、oos 6，容差 2e-4） |
| `node --check web/app.js web/js/*.js` | 13 个模块全部通过 |
| HTTP 冒烟 + `/api/fetch` | `/api/health`、`/api/datasets`、`/api/dataset/BTCUSDT_1h`、`/api/paper/status` 200；4 策略 `POST /api/simulate` 200（`split_ratio=0.7` 返回活动切分）；`POST /api/fetch` fixture 200、binance 200 |
| 无头 Chrome — 连接模式 | 默认 `#stage-0` 总览可见；SVG Logo + favicon；`Toutais` 档案打开/改名 `ToutaisCDP` 刷新后持久化；剧场播放 HUD `1/720 → 5/720`、单步/拖动（121/720，净值 $10,961.55，费用 $9.99）与旁白更新；导览自动弹出 → 跳过 → 写入 `qa.tour.v1` → 刷新不再弹出；阶段 1–4 全部渲染；阶段 2 切 `split_ratio=0.6` 出现样本内/外与过拟合文本；阶段 4 实测抓取 `ETHUSDT 4h` 500 根实时 K 线并更新数据摘要与护栏日志；控制台异常 **0** |
| 无头 Chrome — 离线模式 | 徽标「离线教学模式」；剧场播放 `1/720 → 5/720`；阶段 2 渲染与连接模式一致；控制台异常 **0** |
| PDF 验证 | `Docs/量化交易入门.pdf` 存在、1,163,427 字节、27 页、目录与页码完整、`xelatex` 0 错误 / 0 缺失字形 / 1 处 overfull；`xdvipdfmx` 日志确认 6 张图全部嵌入，抽检第 1/2/7/10/11/13/18/19 页中文与图表清晰；`Docs/tex/` 无 `.aux/.log/.toc/.out` 残留 |
| 归档 Markdown | `Docs/量化交易入门.md` 第 1 行为归档说明 blockquote，正文与迭代 1 一致 |
| 根目录与编码 | 根目录仅 `README.md` / `AGENTS.md` / `File_Scan.md`；文本文件 0 CR、0 BOM、合法 UTF-8 |
| 密钥 / IP 扫描 | 无公网 IP、无 Tailscale IP、无密钥；仅回环地址 `127.0.0.1` |
| `.ai_handoff/` | 仅 `INDEX.md` + `T01..T06` 六份 `.md`，无图片/PDF/大 JSON；`data/cache/` 被 `.gitignore` 忽略 |

## 六、风险与备注

- 教学样本为确定性合成数据，`BTCUSDT_1h` 含明显单边上涨段（双均线 +52.74%、布林带 −15.81%），为刻意保留的教学对比，不代表真实市场。
- 实时抓取与内置样本可能同名（例如 `BTCUSDT_1h`）：列表优先样本、`/api/simulate` 读样本，`data/cache/BTCUSDT_1h.json` 仍保存实时数据。已在 `Docs/CONTRACT.md` §10.1 与 `README.md` 说明；跨机器复用时建议使用不同交易对/周期或后续做 ID 命名空间化。
- T05 因 180 s 执行超时被截断，未取得完整收尾结论（缺失末尾 VERDICT 行与可能存在的其余 P2）；已按协议记录为 `Breaker=YES/TIMEOUT` 且不重试，所有已返回发现均已修复。
- 插图脚本 `generate_figures.py` 绑定 macOS 中文字体探测逻辑；在 `Toutais-PC`（Windows）或 `Toutais-Linux` 上重跑前需确认可用中文字体（Linux 不建议重生成，2 GiB 主机不做重计算）。
