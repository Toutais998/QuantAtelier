# QuantAtelier 交接总结（HANDOFF SUMMARY · 概率金融量化教程）

- 生成时间：2026-12-18 00:35 CST
- 工作目录：`D:\Code\Project\HTML_EPUB\QuantAtelier`（`Toutais-PC`，Windows 11 + Ryzen 5800X + RTX 3070）
- 迭代基线：`main` 分支提交 `6e2756a`（工作区干净，领先 `origin/main` 1 个提交）
- 运行方式：Pi Harness（Master Orchestrator）+ 3 个并行 Worker 子代理（TOC 提取 / 模块 1–4 理论 / 28 题题库）+ 外部 CLI（`agy` 经 `agy-lock.py` 串行只读 1 次；`codex` 只读数学审校 3 次调用）
- 强制约束：所有写入均限定在仓库内；文本 UTF-8 无 BOM + LF；用户手工编辑的 `Docs/tex/量化交易入门.tex` 与 `Docs/量化交易入门.pdf` **严格只读，零 git diff**；未覆盖任何 `~/.claude`、`~/.codex`、`~/.pi` 配置

## 一、交付概览

| 交付物 | 路径 | 要点 |
|---|---|---|
| 主交互教程 | `Docs/概率教程/probability_finance_tutorial.html`（472,986 字节，单文件） | 5 模块（模块 1–4 理论 + 模块 5 面试题库）、20 个精讲主题、28 道题、3 个 Canvas 交互演示（4 个画布）、10 张矢量图示（20 处实例）、高频陷阱清单（16 行）；明暗主题切换、左侧粘性目录 + 滚动高亮、顶部搜索 + 模块下拉 + 4 个标签筛选（`Kaoyan-Trap` / `Quant-Prob` / `Brainteaser-NonProb` / `Finance-Model`）；KaTeX CDN 渲染（实测 1698 个公式节点、22 个行间公式、0 个 `katex-error`），CDN 不可用时自动退回等宽源码显示 |
| XeLaTeX 归档源 | `Docs/概率教程/probability_finance_tutorial.tex`（172,668 字节） | `ctexart` + `xeCJK`，46 页；与 HTML 同源同构：模块 1–4 主题、20 张 TikZ 图（`\figph` 20 处）、28 题分步解答、教材目录对照表（11 章）、陷阱清单长表、参考来源 |
| 交互演示 | HTML 内 `#demo-lln` / `#demo-tail` / `#demo-kelly` | ① 大数定律 6 条路径抛硬币收敛 + ±1.96 SE 包络（动画）；② 正态 vs Student-t（自由度 ν、阈值 x、同方差标准化、对数纵轴；尾部概率用不完全 Beta 精确计算）；③ Kelly 增长率曲线 g(f) + 60 局爆仓概率曲线（种子化蒙特卡洛，固定可复现） |
| 图示体系 | 10 张（agy 7 张 + 主控手写 3 张） | agy：`markov`（HT=4 vs HH=6）、`table_symmetry`（圆桌放硬币）、`fat_tail`、`option_payoff`、`bayes_tree`（95/(495+95)≈16.1%）、`kelly`、`bid_ask`；主控：`ruin`（赌徒破产）、`dice`（掷骰重掷 V=4）、`game_tree`（海盗分金 97,0,1,0,2） |
| 题库结构 | 28 题（P01–P28） | 标签：Kaoyan-Trap 9 / Quant-Prob 11 / Brainteaser-NonProb 3 / Finance-Model 5；每题含「题干 → 直觉陷阱 → 可折叠提示 → 可折叠分步解答（顺序步骤 1..k）→ 结论 → 图示」；必含 HT vs HH、赌徒破产鞅解法、圆桌放硬币、三张红黑牌、掷骰最优停止、海盗分金逆向归纳、断棍三角形、100 囚徒、100 盏灯、做市价差逆向选择、二叉树定价、Kelly、波动率拖累、看涨看跌平价 |
| 教材目录对照 | HTML `#sec-toc-map` + TeX 第 2 节 | 从桌面 PDF（321 页、179 条书签、扫描版无文字层）仅提取书签目录（11 章）并映射到本教程模块；未 OCR、未复制 PDF、未 dump 全文 |
| 根文档同步 | `README.md`、`AGENTS.md`、`File_Scan.md` | 根目录仍仅 3 个 Markdown；中文 README 增加入口与目录行；英文 AGENTS 增加 §5.6 概率教程契约与验证命令；File_Scan 增加目录树条目与 §4.21 索引 |

## 二、熔断与降级审计

> 与 `.ai_handoff/INDEX.md` 全 12 行逐项核对（时间戳、Agent、模型、耗时、熔断标记、原因码、降级、状态、文件 100% 一致）。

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
| T09 | 2026-12-18 00:01 CST | agy | default (Google AI Pro, agy-lock) | 175 | NO | NONE | NONE | VERIFIED | .ai_handoff/T09_ui_svg_spec.md |
| T10a | 2026-12-18 00:22 CST | codex | gpt-6.2-sol (read-only, low) | 34 | YES | CMD_REJECT | NONE | FALLBACK | .ai_handoff/T10_math_audit.md |
| T10b | 2026-12-18 00:24 CST | codex | gpt-6.2-sol (read-only, low) | 17 | NO | NONE | NONE | VERIFIED | .ai_handoff/T10_math_audit.md |
| T10c | 2026-12-18 00:25 CST | codex | gpt-6.2-sol (read-only, low) | 35 | NO | NONE | NONE | VERIFIED | .ai_handoff/T10_math_audit.md |

审计说明（本次任务的 4 次外部 CLI 调用）：

1. **T09（agy，UI 布局规范 + SVG/TikZ 图示包，只读）**：命令为 `python "$env:USERPROFILE\.local\bin\agy-lock.py" --wait-timeout 60 --exec-timeout 180 -- -p "Read .ai_handoff/T09_ui_svg_spec.md strictly. ..."`，退出码 0，耗时 175 s（锁等待 + 执行均在 60 s / 180 s 预算内），无 `LOCK_TIMEOUT`(75)、无 `EXEC_TIMEOUT`(124)，未使用 `--mode plan`，未写入任何文件。产出 18 条 SPEC + 7 组 SVG/TikZ（`markov_ht_hh`、`table_symmetry`、`fat_tail`、`option_payoff`、`bayes_tree`、`kelly`、`bid_ask`），由主控转录并内嵌；主控另修正 3 处细节：SVG2 `context-stroke` 箭头改为分色 marker 且按图唯一化、Kelly 零点标签 39.1% → 38.9%（精确 38.9391%）、肥尾 3σ 倍数 ">5×" → "约 21×"（精确 21.36×）。备选降级 `claude-sonnet-5-5` 未触发。
2. **T10a（codex，PowerShell 首次调用）**：经 PowerShell 包装脚本调用，未重定向 stdin，codex 提示 "Reading additional input from stdin. Close stdin to start the turn." 并返回 `VERDICT: BLOCKED - couldn't read file`（34 s）。判定为 `CMD_REJECT`，**按规则不重试同一命令**，改为在 bash 中显式 `< /dev/null` 重新发起（见 T10b/T10c），未触发 `gpt-6.3-astra` 升级。
3. **T10b（codex，读文件探针）**：bash + `< /dev/null` 验证 codex 可正常读取 `.ai_handoff/T10_math_audit.md`，退出码 0，耗时 17 s，无熔断。
4. **T10c（codex，正式数学审校，只读）**：`codex exec --skip-git-repo-check -c 'features.apps=false' --sandbox read-only -c 'model_reasoning_effort="low"' --model gpt-6.2-sol "..." < /dev/null`，退出码 0，耗时 35 s（阈值 180 s），无熔断、无降级；13 项结论全部 PASS，`VERDICT: All 13 items pass under the assumptions noted.`。主控另复核第 10 项：codex 中间叙述与题库严格过半链条不同，但最终均衡 `(97,0,1,0,2)` 与题库推导 `(0,100) → (99,1,0) → (97,0,2,1) → (97,0,1,0,2)` 完全一致，无需改稿。
5. 全部调用均为仓内串行（仓内外部并发 ≤ 1，`agy` 严格遵守全局串行锁），全程未使用 `--resume`，未覆盖任何本地认证 / 代理配置；T01–T08 为前序迭代遗留记录，保持原样以便追溯。

## 三、验证门禁结果

| 检查项 | 结果 |
|---|---|
| 交付文件存在性 / 体积 | `probability_finance_tutorial.html` 472,986 B；`probability_finance_tutorial.tex` 172,668 B；均 UTF-8 无 BOM、LF 换行 |
| HTML 结构 | 标签嵌套平衡、无重复 `id`（SVG marker id 按图唯一化）、51 张卡片（20 主题 + 28 题 + 3 演示）、56 个 `<details>`（28×2）、20 处 SVG 实例、10 个分区锚点齐备 |
| 内嵌 SVG | 20 个 `<svg>` 块全部通过 `xml.etree.ElementTree` 解析；无 `context-stroke`（兼容旧版浏览器） |
| JS 语法与逻辑 | `node --check` 通过；纯数学核函数在 node 中单测通过（正态双尾 1.96→0.05000、`tTwoTail(1,1)=0.50000`、`tTwoTail(3.182,3)=0.0500`、t(3) 数值积分方差 2.998、Kelly f*=0.2000 / g=2.014% / 零点 0.3894）；Chrome 无头 DOM 实测（无 console error）：KaTeX 渲染 1698 节点、0 error，`tailStatPT=5.77e-2`、`tailStatRatio=21.4×`、`kellyStatF=20.0%`、`kellyStatZero=38.9%`、`kellyStatRuin=3%` |
| 浏览器无头检查 | Chrome headless（`--dump-dom` + 多次截图）无 Uncaught / console error；亮/暗主题、目录高亮、标签/搜索/模块筛选、三个 Canvas 演示均正常绘制；独立「演示实验室」页面复测三画布渲染通过 |
| XeLaTeX 编译 | `xelatex -interaction=nonstopmode` 两遍均退出码 0；46 页；0 个 `!` 错误；0 个 Missing character；1 个 Overfull hbox（可忽略）；`\begin`/`\end` 环境与花括号完全平衡（终值 0、最小 0）；`$` 定界符 3708 个（偶数）；20 个 `tikzpicture`、`\figph` 20 处 |
| 数学一致性 | codex 只读审校 13/13 PASS（见 §二 T10c） |
| 受保护教材 | `git status --porcelain -- Docs/tex/量化交易入门.tex Docs/量化交易入门.pdf` 为空 |
| 仓库卫生 | 根目录仍仅 `README.md`、`AGENTS.md`、`File_Scan.md`；`.ai_handoff/` 仅保留 `INDEX.md` 与英文交接单（图片 / PDF / 编译中间物 / 临时脚本均已清理） |

## 四、交付物结构速览

**HTML（`probability_finance_tutorial.html`）**：顶部工具栏（搜索 / 模块下拉 / 重置筛选 / 全部展开 / 主题切换）→ 标签筛选条 → 左侧目录（概览、交互演示、北邮目录对照、模块一至四主题、模块五 28 题、标签快捷跳转、陷阱清单、参考）→ 主内容：Hero 概览 → 交互演示实验室（3 个演示）→ 教材目录对照（11 章）→ 模块一（5 主题）→ 模块二（5 主题）→ 模块三（4 主题）→ 模块四（6 主题）→ 模块五 28 题 → 高频陷阱清单（16 行）→ 来源与方法。

**TeX（`probability_finance_tutorial.tex`）**：标题页 → 目录 → 使用说明 → 教材目录对照长表 → 模块一至四（每主题：核心直觉（3 句）/ 关键公式 / 推导或数值例 / 金融映射 / 陷阱·要点 / 参考）→ 模块五 28 题（题目 / 直觉陷阱框 / 提示 / 解答 enumerat / 结论 / TikZ 图）→ 高频陷阱清单长表 → 参考来源。编译方式：`xelatex -interaction=nonstopmode probability_finance_tutorial.tex`（建议两遍，输出到临时目录，勿在 `Docs/概率教程/` 留 `.aux/.log/.toc`）。

## 五、说明与遗留

- 题库沿用源稿「知识域」编码（M1 条件概率 / M2 随机变量与极限 / M3 随机过程与停时 / M4 金融模型与市场结构 / M5 最优停止与博弈），在卡片上以「知识域」展示，避免与本教程 5 个模块编号混淆；筛选时模块一至四同时命中对应知识域题目。
- 教材 PDF 为扫描版（前 15 页无文字层），目录仅取自 PDF 书签；原书无鞅、参数估计、假设检验章节，这几块由本教程补齐并在对照表中标注。
- 演示中的蒙特卡洛爆仓曲线使用固定种子（`mulberry32`），同一参数下结果稳定可复现；修改胜率/赔率后重新计算。
- 本次未改动 `engine/`、`web/`、`src-tauri/`、`tests/` 与任何既有测试；未运行 `pytest`/`cargo`（无相关改动）。
- 历史迭代（第三迭代）记录见 git 提交 `6e2756a`；本文件已按当前任务重写，但外部 CLI 审计表保留 T01–T08 全量历史行。
