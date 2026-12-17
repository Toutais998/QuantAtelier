# 第三迭代变更文件清单（CHANGED FILES）

- 迭代：Iteration 3 — Windows 本地化 + 资金配置环形图 + 纯 Rust Tauri 2 桌面端
- 基线：`eb89f29`（Iteration 2）
- 说明：仅列出纳入 Git 的本迭代文件；`src-tauri/target/`、`src-tauri/gen/`、`data/cache/`、`.ai_handoff/`、`.venv/` 均被 `.gitignore` 忽略，不提交。

## 一、新增文件

### 1. 跨平台工具与 Tauri 2 桌面后端

| 文件 | 说明 |
|---|---|
| `scripts/check_parity.py` | 跨平台（Windows/macOS/Linux）JS ↔ Python 一致性校验，36 组用例，容差 2e-4，退出码非零表示失败 |
| `src-tauri/Cargo.toml` | Tauri 2 工程配置（包 `quantatelier`、库 `quantatelier_lib`、可执行名 `QuantAtelier`；reqwest rustls、tokio time） |
| `src-tauri/Cargo.lock` | Rust 依赖锁定文件（纳入版本管理） |
| `src-tauri/build.rs` | `tauri_build::build()` |
| `src-tauri/tauri.conf.json` | 桌面配置：产品名、标识符 `com.toutais.quantatelier`、`frontendDist:"../web"`、窗口 `1360x860`/最小 `1024x680`、`withGlobalTauri:true`、图标列表 |
| `src-tauri/capabilities/default.json` | 最小能力：仅 `core:default`，窗口 `main` |
| `src-tauri/src/main.rs` | Windows release 子系统入口，调用 `quantatelier_lib::run()` |
| `src-tauri/src/lib.rs` | Tauri Builder 注册 5 个 `qa_*` 命令 |
| `src-tauri/src/commands.rs` | `qa_health`、`qa_list_datasets`、`qa_get_dataset`、`qa_fetch_market`（参数内校验）、`qa_paper_status` |
| `src-tauri/src/storage.rs` | 数据目录解析、`dataset_id` 路径安全、fixture/cache 列表与优先级、缺口检测、canonicalize 越界拒绝 + 独占临时文件原子缓存写入 |
| `src-tauri/src/fetcher.rs` | 校验与 bar 归一化、Binance/OKX K 线与资金费抓取、代理环境变量继承、超时/退避重试、fixture 切片与缓存 |
| `src-tauri/icons/icon.ico`、`icon.icns`、`icon.png`、`32x32.png`、`128x128.png`、`128x128@2x.png` 等 | 由 `web/assets/favicon.svg` 经 `cargo tauri icon` 生成的全量图标（含 Square*/StoreLogo/移动端占位图标） |

### 2. 网页资金环形图模块

| 文件 | 说明 |
|---|---|
| `web/js/capital.js` | 4 分桶资金数学（`normalizeCapital`、`computeCapitalAllocation`、`buildDonutSlices`）与交互式 SVG 环形图（`createCapitalDonut`：空扇区守卫、超限红弧、图例按钮、键盘/读屏可访问性） |
| `web/js/paper.js` | Stage 4 共享内存持仓仓库（`getPaperPositions`、`getMarginLocked`、`addPaperPosition`、`removePaperPosition`、`subscribePaper`） |

## 二、修改文件

### 1. 工程与文档

| 文件 | 变更摘要 |
|---|---|
| `.gitignore` | 追加 `src-tauri/target/` 与 `src-tauri/gen/` 忽略规则 |
| `README.md`（简体中文） | 增补 Windows/Tauri 2 快速开始、跨平台校验、资金配置功能与目录速览 |
| `AGENTS.md`（英文） | 补充 `Toutais-PC` 仓库/兄弟仓库路径、PowerShell UTF-8 前缀、跨项目并发护栏、Tauri 2 架构/命令/构建/资产内嵌/缓存优先级契约、资金分桶与备用金护栏规则、受保护 LaTeX 只读规则、验证门命令与已知陷阱 |
| `File_Scan.md`（英文） | 重写架构图、完整目录树、入口命令、`src-tauri/` 与新增 JS 模块行号索引、验证与快速查找表 |
| `Docs/CONTRACT.md` | 新增 §11 Tauri 2 IPC 契约（三模式、命令与 JSON 结构、数据目录解析与路径安全、跨平台校验工具）；§9 增补 `capital.js`/`paper.js` |
| `Docs/HANDOFF_SUMMARY.md`（简体中文） | 第三迭代交接总结、T01–T08 熔断审计表、T07/T08 发现与修复闭环、Worker 记录、验证门结果 |
| `Docs/CHANGED_FILES.md`（简体中文） | 本文件 |
| `Docs/Next_Step.md`（简体中文） | 后续事项清单 |
| `Docs/tex/generate_figures.py` | 仅字体候选列表新增 Windows 中文字体（`Microsoft YaHei`/`SimHei`/`SimSun`/`KaiTi`）并更新 docstring；未运行、未触碰 `.tex`/`.pdf`/`assets/*` |

### 2. 网页工作台

| 文件 | 变更摘要 |
|---|---|
| `web/js/bridge.js` | 三模式检测（Tauri 优先 → HTTP 探测 → 离线）、`isEngineConnected()`、Tauri 命令封装（snake_case 参数、错误归一化）、数据集预载、本地 JS 模拟、抓取碰撞保持 fixture 优先 |
| `web/js/profile.js` | `capital` 字段持久化与 `getCapitalSettings`/`setCapitalTotal`/`setReservePct`；档案抽屉新增「资金配置」区（总资金、备用金比例、范围提示、环形图）；订阅 `paper` 实时刷新；`open({focusId})` 支持定位 |
| `web/js/overview.js` | 总览新增紧凑资金配置镜像卡（2 列布局：环形图 + 状态/规则侧栏），订阅档案与纸面持仓；「编辑资金配置」直接聚焦总资金输入 |
| `web/js/stages.js` | Stage 4 持仓改用 `paper.js` 共享仓库；动态总资金作为仓位/基线/课表基准；票面 `#s4-available-capital` 实时显示可动用/总资金/备用金/持仓占用；`applyPaperOrder` 备用金保护拦截与可操作建议；`checkReserveRisk` 维护 `reserve-risk` 日志；Tauri 抓取启用与同名 fixture 碰撞提示；移除旧 `ping` 桩调用 |
| `web/js/pedagogy.js` | Stage 4 提示适配三模式（桌面引擎/本地引擎/离线） |
| `web/app.js` | 三模式徽标（`桌面引擎已连接`/`本地引擎已连接`/`离线教学模式`）与统一页脚（`引擎状态：…`）、版本号按需拼接、`isEngineConnected()` |
| `web/styles.css` | 追加资金环形图/图例/超限告警/侵占弧/中心读数/档案控件/总览镜像 2 列/Stage 4 可动用资金样式与响应式、reduced-motion 规则；可访问性 focus 样式与空图例状态 |

## 三、明确未改动 / 只读文件

- `Docs/tex/量化交易入门.tex`、`Docs/量化交易入门.pdf`、`Docs/tex/assets/*`：**零改动**（用户手工编辑，保持原样）。
- `engine/**`、`tests/**`、`web/js/simulator.js`、`web/data/sample_market_data.js`、`web/index.html`、`scripts/check_parity.sh`：未改动（36/36 一致性保持）。
- `pyproject.toml`、`uv.lock`、`.env.example`、`.gitattributes`：未改动。

## 四、运行时产物（不纳入 Git）

- `src-tauri/target/release/QuantAtelier.exe`（12,028,416 字节，`.gitignore` 忽略）
- `%USERPROFILE%\Desktop\QuantAtelier.lnk`（Windows 桌面快捷方式，仓库外用户请求产物）
- `data/cache/*.json`（冒烟后已清理，`.gitignore` 忽略）
- `.ai_handoff/`（`INDEX.md`、`T07_tauri_capital_audit.md`、`T08_desktop_ui_audit.md`；临时脚本已清理，`.gitignore` 忽略）
