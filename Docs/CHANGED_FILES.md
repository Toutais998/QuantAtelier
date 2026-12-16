# 变更文件清单（CHANGED FILES）

初始引导（bootstrap）提交，仓库此前为空目录（仅 `.pi/` 本地草稿被 `.gitignore` 忽略）。以下全部为新增文件。

## 根目录

| 文件 | 行数 | 说明 |
|---|---|---|
| `README.md` | 65 | 简体中文简介：两种启动方式（纯离线 / 本地 `uv` 引擎）、四阶段学习地图、目录速览、免责声明 |
| `AGENTS.md` | 204 | 英文工程契约：文档规范、三机拓扑与构建分工、`Ali_Linux` 云端部署契约、密钥边界、编码规则、数据/API/防未来函数/JS-Python 一致性契约、Tauri 2 就绪规则、验证门、已知陷阱、交接协议、Git 策略 |
| `File_Scan.md` | 328 | 英文架构总览、数据流图、完整目录树、命令行入口、按文件分组的符号/行号索引、按任务快速定位表 |
| `pyproject.toml` | 28 | `uv` 项目定义：`quantatelier`，Python ≥ 3.12，运行期零依赖，开发依赖 `pytest>=8`，三个控制台脚本，`readme = README.md` |
| `uv.lock` | — | `uv` 锁文件（仅 pytest 及其依赖） |
| `.gitignore` | — | 忽略 `.env`、`data/*`（保留 `data/fixtures/`）、`.ai_handoff/`、`.venv/`、缓存、`.pi/`、构建产物 |
| `.gitattributes` | — | 文本统一 `eol=lf`（`*.ps1` 为 CRLF），二进制标记 |
| `.env.example` | — | 占位环境变量：`QA_HOST`、`QA_PORT`、`QA_DATA_DIR`、`QA_DATA_SOURCE` 及 Phase 2 部署占位 |

## `Docs/`

| 文件 | 行数 | 说明 |
|---|---|---|
| `Docs/量化交易入门.md` | 458 | 简体中文入门教材（约 8.8k 字）：市场微观结构、期望值与摩擦、四阶段策略课程、回测五大陷阱、学习路线与反诈提示、术语/公式/练习 |
| `Docs/CONTRACT.md` | 244 | 权威数据、策略公式、指标定义、HTTP API、模块布局契约（含 T02 审计后的修订） |
| `Docs/UI_SPEC.md` | 52 | 由 `agy`（T01）产出的 "Swiss Quant Ledger" 视觉与交互规范 |
| `Docs/HANDOFF_SUMMARY.md` | 96 | 本任务交接总结 + 外部 CLI 熔断与降级审计表 + 审计修复闭环 + 验证门结果 |
| `Docs/CHANGED_FILES.md` | — | 本文件 |
| `Docs/Next_Step.md` | — | 后续路线：Tauri 2 打包、Phase 2 云端模拟盘、防未来函数 CI 化、剩余 P2 优化项 |

## `engine/` 与 `tests/`

| 文件 | 行数 | 说明 |
|---|---|---|
| `engine/__init__.py` | 3 | 版本号 `0.1.0` |
| `engine/simulator.py` | 1,218 | 纯函数回测引擎：4 策略、参数校验、指标（CAGR / 最大回撤 / 夏普 / 胜率 / 盈亏比 / 费率拖累 / 换手）、`funding_arb` 账本与保证金安全 |
| `engine/fixture.py` | 340 | 确定性种子合成行情（状态切换漂移 + 波动聚集）、8 小时资金费率、均值回复基差；输出 `data/fixtures/*.json` 与 `web/data/sample_market_data.js` |
| `engine/data_fetcher.py` | 826 | Binance / OKX 公开 REST 抓取、代理自动继承、指数退避重试、UTC 对齐、缺口检测、本地缓存、数据集加载与列举 |
| `engine/server.py` | 511 | 标准库 `ThreadingHTTPServer`：静态托管 `web/` + 6 个 JSON 端点、CORS、错误封装、6 位小数取整、优雅退出 |
| `tests/test_simulator.py` | 962 | 25 个测试函数 + 参数化：防未来函数、费用/滑点精确核算、基准、资金费守恒、Delta 中性、空保证金历史、非法开仓价、指标合理性、参数校验 |
| `tests/test_server.py` | 366 | 13 个测试函数：各端点、4 策略回测、CORS、404/400/405、静态服务与路径穿越防护 |

## `web/`

| 文件 | 行数 | 说明 |
|---|---|---|
| `web/index.html` | 150 | 应用外壳：顶栏（品牌 / 连接徽标 / 基础概念按钮）、4 阶段步进器、4 个阶段面板、页脚免责声明、抽屉与 Toast 挂载点 |
| `web/styles.css` | 2,178 | 设计令牌、栅格骨架、组件样式、响应式断点、无障碍焦点态（无渐变/无玻璃拟态） |
| `web/app.js` | 216 | 入口模块：模式徽标、步进器（含方向键）、阶段挂载、页脚数据状态 |
| `web/js/bridge.js` | 415 | 模式探测（`/api/health` 800ms 超时）、数据集列表与实体预载、回测/抓取调用、离线回退、Tauri 2 `invokeTauri()`／`saveToTauri()` 桩 |
| `web/js/simulator.js` | 971 | 与 Python 引擎逐公式对齐的离线仿真器（含与 Python 一致的校验与告警） |
| `web/js/indicators.js` | 102 | `barHours`、`sma`、`popStd`（ddof=0）、`bollinger`、`maxDrawdown`、`sampleStd`（ddof=1） |
| `web/js/charts.js` | 1,060 | Canvas 图表：价格（K 线 / 均线 / 布林带 / 买卖标记）、权益、回撤、资金费柱、基差曲线；HiDPI、ResizeObserver、十字线提示、空态 |
| `web/js/basics.js` | 550 | 基础概念抽屉：K 线解剖、盘口价差、Maker/Taker 费率对比、滑点计算器（VWAP） |
| `web/js/ui.js` | 543 | 格式化函数、指标卡、滑块行、开关、分段控件、提示框、表格、术语气泡（含点击切换与外部关闭） |
| `web/js/pedagogy.js` | 254 | 中文术语表（14 条）与四阶段动态「为什么」提示生成器（含空保证金率守卫） |
| `web/js/stages.js` | 2,256 | 阶段 1–4 控制器：参数联动、图表刷新、定投基准对比、双腿账本、模拟下单与护栏日志、路线图 |
| `web/data/sample_market_data.js` | — | 生成产物（约 452 KB）：`window.QUANT_ATELIER_SAMPLE`，含 12 个数据集（6,150 根 K 线） |

## `data/`

| 文件 | 说明 |
|---|---|
| `data/.gitkeep` | 占位，保持目录存在 |
| `data/fixtures/*.json`（12 个） | 随仓库提交的教学样本（约 468 KB）：`BTCUSDT/ETHUSDT/SOLUSDT` × `15m(480) / 1h(720) / 4h(450) / 1d(400)`；`1h` 与 `4h` 含 8 小时资金费与逐根基差 |
| `data/cache/` | 运行期缓存目录（`.gitignore` 忽略，运行时创建） |

## `.ai_handoff/`（Git 忽略）

| 文件 | 说明 |
|---|---|
| `.ai_handoff/INDEX.md` | 外部 CLI 遥测登记表（T01–T03） |
| `.ai_handoff/T01_ui_spec.md` | `agy` UI 规范交接单（含 stdout 转写） |
| `.ai_handoff/T02_engine_audit.md` | `codex` 引擎/一致性只读审计交接单（含发现与修复说明） |
| `.ai_handoff/T03_ui_audit.md` | `agy` UI/教学法/离线健壮性审计交接单（含发现与修复说明） |
