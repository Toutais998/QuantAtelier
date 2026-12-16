# QuantAtelier 交接总结（HANDOFF SUMMARY）

- 生成时间：2026-12-16 21:30 CST
- 工作目录：`/Users/toutais/Desktop/Code/HTML/QuantAtelier`
- 运行方式：Pi Harness（Master Orchestrator）+ `pi-sub-agent` 并行 Worker + 外部 CLI（`agy` / `codex`）只读审计
- 约束：零真实资金、无真实 IP / 密钥入库、文本文件 UTF-8 无 BOM 且 LF 换行

## 一、本次交付物

| 交付物 | 路径 | 说明 |
|---|---|---|
| 入门教材 | `Docs/量化交易入门.md` | 简体中文，约 8.8k 字（7 章）：市场微观结构、期望值与摩擦、四阶段策略课程、回测五大陷阱、学习路线图、反诈提示、术语与公式速查 |
| 回测引擎 | `engine/simulator.py` | Python 标准库实现的 4 策略向量化回测：`dca` / `dual_ma` / `bollinger` / `funding_arb`，严格 T 收盘信号 → T+1 开盘成交（无未来函数） |
| 离线样本生成 | `engine/fixture.py` | 确定性种子生成 12 个数据集（BTC/ETH/SOL × 15m/1h/4h/1d，共 6,150 根 K 线；1h/4h 含 8 小时资金费率与基差），同时输出 `data/fixtures/*.json` 与 `web/data/sample_market_data.js` |
| 公开数据抓取 | `engine/data_fetcher.py` | Binance / OKX 公开 REST、自动继承本地代理、重试与限流处理、UTC 对齐、缺口检测、本地缓存到 `data/cache/` |
| 本地 HTTP 桥 | `engine/server.py` | 标准库 `ThreadingHTTPServer`，静态托管 `web/` 并提供 `/api/health`、`/api/datasets`、`/api/dataset/<id>`、`/api/simulate`、`/api/fetch`、`/api/paper/status` |
| 网页工作台 | `web/` | 零打包零 CDN 的原生 HTML/CSS/ES 模块：四阶段 Tab + 基础概念抽屉 + Canvas 图表 + 术语气泡 + 离线/本地引擎双模式 |
| 前端仿真镜像 | `web/js/simulator.js` | 与 Python 引擎逐公式对齐的离线 JS 实现（16 组配置 + 3 个边界用例 + 11 个校验用例零差异） |
| 自动化测试 | `tests/test_simulator.py`、`tests/test_server.py` | 共 76 项 pytest（25 + 13 测试函数 + 参数化）全部通过 |
| 根目录三文档 | `README.md`（中文简版）、`AGENTS.md`（英文规则）、`File_Scan.md`（英文架构与行号索引） | 内容互不重叠 |
| 契约与规范 | `Docs/CONTRACT.md`、`Docs/UI_SPEC.md` | 引擎↔网页数据/公式/API 契约；视觉与交互规范 |

## 二、外部 CLI 熔断与降级审计

> 与 `.ai_handoff/INDEX.md` 逐行核对（耗时、退出状态、熔断标记、原因码、降级路径 100% 一致）。

| Task ID | Timestamp | Target Agent | Model | Duration(s) | Breaker | Reason | Fallback | Status | File |
|---|---|---|---|---|---|---|---|---|---|
| T01 | 2026-12-16 19:02 CST | agy | default (Google AI Pro) | 63 | NO | NONE | NONE | VERIFIED | .ai_handoff/T01_ui_spec.md |
| T02 | 2026-12-16 20:55 CST | codex | gpt-6.2-sol (read-only, low) | 44 | NO | NONE | NONE | VERIFIED | .ai_handoff/T02_engine_audit.md |
| T03 | 2026-12-16 21:20 CST | agy | default (Google AI Pro) | 208 | NO | NONE | NONE | VERIFIED | .ai_handoff/T03_ui_audit.md |

审计说明：

1. **T01（agy，UI 规范）**：单进程串行执行，退出码 0，耗时 63 s（阈值 180 s），纯 `stdout` 输出，未让 `agy` 写入任何文件；成果已转写进交接单并落到 `Docs/UI_SPEC.md`。备选降级 `claude-sonnet-5-5` 未触发。
2. **T02（codex，逻辑只读审计）**：首次调用因 macOS 缺少 `timeout` 可执行文件在本地包装层直接返回 127（CLI 进程未启动，不属于模型侧失败，也未计入熔断）；去掉包装后重跑，退出码 0，耗时 44 s（阈值 180 s），输出 1 个 P0 + 6 个 P1 + 0 个 P2，全部已修复并补充回归测试。未触发 `gpt-6.3-astra` 升级。
3. **T03（agy，UI 与教学法评审）**：单进程串行执行，退出码 0，耗时 208 s，完整返回 4 个 P0 + 11 个 P1 + 10 个 P2。**如实记录**：本次耗时超过 180 s 只读软阈值，因 macOS 无 `timeout`/`gtimeout` 未能强制中断，且进程正常退出并给出完整结果，故 `Breaker = NO`、`Reason = NONE`。P0/P1 全量修复，P2 修复 8 项，剩余 4 项记入 `Docs/Next_Step.md`。
4. 全程未使用 `--resume`，未覆盖任何 `~/.claude`、`~/.codex`、`~/.pi` 配置文件；所有外部 CLI 调用均追加 `< /dev/null`。
5. `.ai_handoff/T01_ui_spec.md` 首次拟稿为 437 词（略超 400 词目标 37 词），T02=333 词、T03=308 词；此后追加的第 4 节为外部 CLI 原文转写。交接区正文为英文，仅在引用产品中文文案时出现中文术语（如 `离线教学模式`）。

## 三、多 AI 审计发现与修复闭环

### 3.1 T02（codex）— 引擎与 JS/Python 对齐

| 级别 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P0 | `engine/simulator.py` `_simulate_funding_arb` | 现货数量与永续数量因滑点价不同而不完全 Delta 中性 | 改为 `perp_qty = spot_qty`，永续手续费按其自身成交名义计收；同步修改 JS 镜像、契约与教材表述 |
| P1 | `engine/simulator.py` `_empty_funding_extras` | 无观测 bar 时最低保证金率报 0%，被误判强平 | `min_margin_ratio_pct` 与账本 `margin_ratio_pct` 改为 `null`，`liquidated=false`；UI 显示「—（样本不足）」 |
| P1 | `web/js/simulator.js` | `asInt` 截断小数、`params` 非对象、`asBool` 强转、K 线字段/周期校验宽松、基差键强转数字 | 全部对齐 Python 校验语义（11 项校验用例比对零差异） |
| P1 | `engine/simulator.py` / `web/js/simulator.js` | 非正开仓价静默返回本金且无告警 | 双端补充 `invalid_entry_price` 警告（并写入契约） |

### 3.2 T03（agy）— 界面、教学法与离线健壮性

| 级别 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P0 | `web/js/basics.js` 滑点实验 | 滑点金额按 `名义 ×(价差)` 计算，量纲错误放大数百倍；均价为美元加权而非 VWAP | 改为 `baseQty = Σ(take/price)`、`avgPrice = filled/baseQty`、`slipCost = filled × (avgPrice/mid − 1)`（实测 $25,000 单 → 0.40 bps / $1.00） |
| P0 | `web/js/charts.js` | 买入 ▲ / 卖出 ▼ 三角形在画布坐标下画反 | 翻转顶点：卖出尖朝上、买入尖朝下，与图例/提示一致 |
| P0 | `web/js/pedagogy.js` `stage3Callouts` | `min_margin_ratio_pct` 为 `null` 时调用 `.toFixed()` 抛异常 | 增加 `Number.isFinite` 守卫与「尚未形成保证金观测」分支 |
| P0 | `web/js/stages.js` 资金费图表 | 资金费事件索引未减去账本起点 1，提示信息错位一根 K 线 | 事件映射改为 `pointIdx = idx - 1` |
| P1 | `web/js/stages.js` 阶段 4 | 持仓跨标的按当前数据集估值、无「标的」列；累计敞口未拦截；护栏日志杠杆写死 3x | 持仓绑定 `datasetId`/`symbol`，按各自数据集估值并加「标的」列；改为单笔 + 累计敞口 30% 双重拦截；日志插值实际杠杆 |
| P1 | `web/js/bridge.js` + `engine/server.py` | 引擎模式下列表含服务端缓存数据集但无实体，阶段 1–3 空白 | 新增 `GET /api/dataset/<id>`；`listDatasets()` 连接模式下预载本地缺失的数据集实体 |
| P1 | `web/js/ui.js` | `<button class="term">` 嵌套在 `<label>` 内；术语气泡点击无法收起、点击外部不关闭 | 术语按钮改为 `<label>` 同级节点；点击切换 + 外部点击/失焦关闭 |
| P1 | `web/js/charts.js` | 右侧 Y 轴留白不足截断刻度；浮盈回撤分母未防 0 | 右边距 56 → 68；`values[1] > 0` 守卫 |
| P1 | `web/js/stages.js` | 阶段 1 第 5 张 KPI 卡片换行孤立；空 `bars` 越界；时间戳 `toISOString()` 风险；开仓价行显示期末基差 | 新增 `.kpi-grid--5` 五列栅格；空数组守卫并改用 `fmtDateTime()`；开仓价行改为开仓基差 |
| P1 | `web/js/ui.js` / `charts.js` / `stages.js` | 无障碍与可访问性细节（tooltip `role=status` 刷屏、`<label>` 包裹不可标注控件、缺少 `aria-live`/`role=meter` 等） | `makeField()` 识别可标注控件；三步修复 aria 属性；护栏日志加 `aria-live="polite"`；量规加 `role="meter"` |
| P2 | 多处 | 文案泄露代码变量（`stop_loss_pct = 0`、`warning: margin_call`、`逐 bar`、`funding_shift = -0.0003`）、术语表缺项、阶段 2 卡片信息重复 | 已修复（术语表补充「盈亏比 / 换手率 / 年化收益率 / bps」；阶段 2 首卡副标题改为换手 + 笔数） |

## 四、并行 Worker（pi-sub-agent）执行记录

| Worker | 范围 | 结果 |
|---|---|---|
| Worker A | `Docs/量化交易入门.md` | 成功，8,800 中文字符，7 章结构完整 |
| Worker B | `pyproject.toml`、`engine/**`、`tests/**`、样本生成 | 成功，12 数据集 / 6,150 根 K 线，初测 73 项通过（修复后 76 项） |
| Worker C | `web/**` | 全部文件已写入（CSS 2,134 行、stages 2,200+ 行等），但在最终汇报阶段因网络中断（`getaddrinfo ENOTFOUND opencode.ai`）未返回摘要；Pi 主控完成语法校验、无头 Chrome 逐页截图验收、与 Python 引擎数值对齐验证并修复图标/空值等问题 |

## 五、验证门结果

| 检查项 | 结果 |
|---|---|
| `uv run pytest -v` | **76 passed**（含 3 项审计回归测试） |
| `uv run python -m py_compile engine/*.py tests/*.py` | 通过 |
| `node --check web/app.js web/js/*.js` | 9 个文件全部通过 |
| `web/index.html` 相对引用与 ES 模块闭包 | 全部存在（9 个模块文件解析成功） |
| 本地 HTTP 冒烟 | `/api/health` 200、`/api/datasets` 200、`/api/dataset/BTCUSDT_1h` 200、`/api/paper/status` 200、`/` 200；4 策略 `POST /api/simulate` 均 200 且 JSON 合法；`POST /api/fetch`（fixture）200；未知数据集 404、非法参数 400 |
| 无头 Chrome 验收（连接模式 + 离线模式） | 徽标分别为「本地引擎已连接」「离线教学模式」；4 个阶段 + 基础概念抽屉渲染正常；两种模式指标完全一致（如 双均线 +52.74%、最大回撤 5.75%）；控制台异常 0 |
| JS ↔ Python 数值一致性 | 16 组配置 + 3 个边界用例：全部字段（metrics / equity / drawdown / fills / trades / extras）在 2e-4 容差内 **0 差异**；11 项校验用例判定一致 |
| 根目录规范 | 根目录仅 `README.md`、`AGENTS.md`、`File_Scan.md` 三个 markdown |
| 编码检查 | 47 个文本文件：0 个 CR 字节、0 个 BOM、全部合法 UTF-8 |
| 密钥 / IP 扫描 | 无公网 IP、无 Tailscale IP、无密钥；仅出现回环地址 `127.0.0.1` |
| `.ai_handoff/` 清理 | 仅保留 `INDEX.md` 与 3 份 `.md` 交接单（40 KB），无图片/PDF/大 JSON |

## 六、风险与备注

- 教学样本为确定性合成数据，`BTCUSDT_1h` 含明显单边上涨段，因此双均线收益偏高（+52.74%）、布林带亏损（−15.81%）；这是刻意保留的教学对比，不代表真实市场表现。
- 默认永续杠杆由 3.0x 调整为 2.0x：3x 在 30 天样本的强反弹中会触发 `margin_call`（数学正确但首屏体验差）；学习者手动上调杠杆即可观察到保证金击穿。
- 本地行情抓取（`source=binance|okx`）本次仅验证了 `fixture` 路径；真实网络抓取受交易所地区限制，需在 `Toutais-Mac` 上按实际网络环境复测。
