# 变更文件清单（CHANGED FILES · 累计至第二迭代）

基线：Iteration 1 提交 `95c646d`。下表 `新` 表示第二迭代新增，`改` 表示第二迭代修改，`—` 表示迭代 1 已入库且本迭代未动。

## 根目录

| 文件 | 状态 | 行数 | 说明 |
|---|---|---|---|
| `README.md` | 改 | 83 | 更新为第二迭代：图文 PDF 入口、总览/剧场/档案导览、实时抓取实测表（Binance/OKX 均可用及同名数据集说明）、`check_parity.sh` 与 `generate_figures.py` 命令 |
| `AGENTS.md` | 改 | 232 | 英文契约更新：文档规范（`Docs/tex` 与 PDF、归档 md、LaTeX 中间产物忽略）、三机拓扑（Mac 具备 `gtimeout`/MacTeX/Chrome）、OOS 切分与剧场时间线规则、`/api/dataset/<id>`、Profile localStorage 键、插图/PDF 流水线、96 项验证门、新增已知陷阱（`agy-lock.py`、TeX 编译目录、剧场标签、实时抓取 ID 冲突） |
| `File_Scan.md` | 改 | 586 | 重新生成：完整目录树（含 `scripts/`、`Docs/tex/`、`web/assets/`、4 个新 JS 模块）、入口命令、各模块符号/行号索引、CSS 分区、LaTeX 章节与插图函数索引、按任务快速定位 |
| `.gitignore` | 改 | — | 追加 LaTeX 中间产物忽略（`*.aux`、`*.toc`、`*.out`、`*.fls`、`*.fdb_latexmk`、`*.synctex.gz`、`*.xdv`、`*.bbl`、`*.blg`） |
| `pyproject.toml` / `uv.lock` / `.gitattributes` / `.env.example` | — | 28 | 迭代 1 建立，本迭代未改动 |

## `Docs/`

| 文件 | 状态 | 行数 | 说明 |
|---|---|---|---|
| `Docs/量化交易入门.pdf` | 新 | 27 页 | 编译产出的图文版讲义（第二版），1.16 MB，嵌入 6 张数据驱动插图 |
| `Docs/tex/量化交易入门.tex` | 新 | 855 | XeLaTeX（`ctexart` + `tcolorbox` + `booktabs` + `hyperref`）7 章源码：封面、教学声明、目录、图表、公式、课表与练习 |
| `Docs/tex/generate_figures.py` | 新 | 1,824 | 读真实 `data/fixtures/*.json` 与 `engine.simulator.simulate` 生成 6 张 PDF 插图与 2 个 GIF；macOS 中文字体自动探测、`axes.unicode_minus=False` |
| `Docs/tex/assets/fig01_kline_orderbook.pdf` … `fig06_trade_storyboard.pdf` | 新 | 6 个 | K 线解剖与盘口滑点、跨周期 Fee Drag、趋势 vs 均值回归、期现套利与杠杆保证金、未来函数与样本内外过拟合、4 格交易故事板 |
| `Docs/tex/assets/anim_trade_replay.gif`、`anim_fee_drag.gif` | 新 | 2 个 | 配套动画 GIF（0.71 MB / 0.83 MB） |
| `Docs/量化交易入门.md` | 改 | 460 | 仅首行插入归档说明 blockquote（不再维护、后续可能删除、以 PDF/tex 为准），正文保留作纯文本备份 |
| `Docs/CONTRACT.md` | 改 | 354 | 新增 §4.5 样本内/外切分规范（参数、窗口定义、交易归属、`overfit_flag`、告警、`extras.split` 恒在）、§7 告警补充、§10.1 实时抓取实测记录（Toutais-Mac，2026-12-17） |
| `Docs/UI_SPEC_ITER2.md` | 新 | 104 | `agy` T04 产出的 Logo / 总览 / 双区导航 / `Toutais` 档案 / 交易回放剧场 / 4 步导览设计规范（英文） |
| `Docs/HANDOFF_SUMMARY.md` | 改 | 105 | 第二迭代交接总结：交付概览、T01–T06 外部 CLI 熔断与降级审计表（与 `INDEX.md` 逐行一致）、T05/T06 审计修复闭环、Worker 记录、验证门结果、风险备注 |
| `Docs/CHANGED_FILES.md` | 改 | — | 本文件（累计清单） |
| `Docs/Next_Step.md` | 改 | — | 更新后续路线（Tauri 2 打包、`Toutais-Linux` 守护进程、实时数据集 ID 命名空间、剩余 P2 等） |

## `engine/`、`tests/`、`scripts/`

| 文件 | 状态 | 行数 | 说明 |
|---|---|---|---|
| `engine/simulator.py` | 改 | 1,416 | 新增 `split_ratio`（`dual_ma`/`bollinger`）：窗口收益/年化/最大回撤/夏普 helper、`_build_split()`、按 `entry_t` 的交易归属、`degradation_pct`/`overfit_flag`、`insufficient_split_data`/`overfit_suspected` 告警、全部策略 `extras.split` 恒在 |
| `tests/test_simulator.py` | 改 | 1,337 | 新增 20 项 OOS 测试（手工核算窗口指标、交易归属、两触发条件与不触发、退化样本告警、禁用/`dca`/`funding_arb` 返回 `null`、范围校验、切分不改变 fills/equity）→ 合计 34 个测试函数 |
| `engine/server.py` / `engine/fixture.py` / `engine/data_fetcher.py` / `tests/test_server.py` | — | 511 / 340 / 826 / 366 | 本迭代未改动（实时抓取两条链路实测即可用） |
| `scripts/check_parity.sh` | 新 | 606 | 可执行 bash 一致性脚本：内置 Python 与 Node 运行器，递归比对完整结果对象（metrics / equity / drawdown / fills / trades / extras / 排序后 warnings），容差 2e-4，非零退出；覆盖 16 main + 3 edge + 11 validation + 6 OOS 用例 |

## `web/`

| 文件 | 状态 | 行数 | 说明 |
|---|---|---|---|
| `web/assets/favicon.svg` | 新 | — | 独立 favicon（也可作为未来 Tauri 2 图标源） |
| `web/js/overview.js` | 新 | 309 | Stage 0 总览：剧场 Hero、4 项 KPI、四阶段学习路径卡、快捷入口、风控提示与编辑入口、目标阶段跳转文案 |
| `web/js/theater.js` | 新 | 1,713 | 交易回放剧场引擎：rAF 循环与逐根插值、K 线渐进生长与均线/布林带叠加、`信号 T` 光环与 `T+1` 成交标记、浮动费用/滑点标注（边界钳制）、滚动 80 根视窗、同步权益曲线、HUD 余额/持仓、中文旁白、播放/单步/1x–8x/拖动/重置、暂停单步自停 overlay、leaving/visibility 停循环、reduced-motion |
| `web/js/profile.js` | 新 | 801 | `Toutais` 量化档案：`localStorage` 键 `qa.profile.v1`/`qa.telemetry.v1`/`qa.tour.v1`；用户名与 4 色头像、5 项掌握度与等级、风险纪律（仓位/回撤/费率滑点）、学习统计；`recordVisitStage` 只记访问、`markStageMastery` 由真实交互触发；重置两步确认；`recordSimRun({countRun:false})` 启动不计数 |
| `web/js/tour.js` | 新 | 509 | 4 步聚光导览：`scrollIntoView` 与可见性判定、切口与卡片避让、键盘 Esc/方向键/焦点管理、`qa.tour.v1` 持久化、可重复触发 |
| `web/index.html` | 改 | 232 | 内联 SVG 标识（`brand-logo`）、favicon 链接、左上档案芯片 `#open-profile`、`#brand-home`、`#open-tour`、双区导航与 `#tab-stage-0`/`#stage-0`、`#app-error`、`#profile-root`/`#tour-root` |
| `web/app.js` | 改 | 308 | 路由扩展为 0..4 且默认 0、启动错误可见兜底、页脚数据状态同步、剧场延后到模式/数据集就绪后启动、档案/导览/总览挂载 |
| `web/styles.css` | 改 | 3,216 | 新增第二迭代分区（SVG 徽标、档案芯片、双区导航、总览、剧场、左侧档案抽屉、导览、阶段 2 切分对比、启动错误、指针触屏与 reduced-motion、响应式修正含 `.stage-split` 移动端顺序） |
| `web/js/simulator.js` | 改 | 1,143 | JS 镜像契约 §4.5：窗口指标 helper、`buildSplit()`、校验、`extras.split` 恒在（含 `dca`/`funding_arb`/关闭为 `null`）、告警 |
| `web/js/stages.js` | 改 | 2,701 | 阶段 1/2 标的与时间周期下拉（带 `<label for>`）；阶段 2 `split_ratio` 滑块、IS/OOS 对比卡、过拟合徽标、图表切分分界；阶段 4 风控读取档案阈值、动态执行风险提示、档案姓名联动；遥测仅用户交互计数 |
| `web/js/charts.js` | 改 | 1,189 | 指针/触屏十字线（触摸抬手保持提示、外部点击/`pointercancel` 清除）、首尾柱内缩、`BasisChart` 刻度 bps 单位、提示除零守卫 |
| `web/js/pedagogy.js` | 改 | 318 | 术语表补充、阶段 4 提示动态化（实时档案姓名与执行风险） |
| `web/js/basics.js` | 改 | 576 | 抽屉打开时背景 `inert`/`aria-hidden`、蜡烛按钮 `aria-pressed` |
| `web/js/{bridge,indicators,ui}.js` | — | 415 / 102 / 543 | 本迭代未改动（`bridge.js` 已在迭代 1 含 `/api/dataset/<id>` 预载与 Tauri 桩） |

## `.ai_handoff/`（Git 忽略）

| 文件 | 说明 |
|---|---|
| `INDEX.md` | 遥测登记表：保留 T01–T03，追加 T04–T06（含 T05 熔断 `YES / TIMEOUT`） |
| `T04_animation_ui_spec.md` | `agy` Logo/总览/剧场设计交接单（含 stdout 转写） |
| `T05_ui_audit.md` | `agy` 第二迭代 UX 评审交接单（180 s 执行超时，17 行发现已转写 + 超时说明） |
| `T06_logic_audit.md` | `codex` OOS 切分 / 剧场时间线 / 校验脚本只读审计（P0 0、P1 0、P2 2） |
