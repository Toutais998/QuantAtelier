# QuantAtelier 量化工坊

面向初学者的 **零真实资金** 加密货币量化交易教学体系：图文讲义（PDF + LaTeX）、四阶段交互式网页工作台、可回放的 **交易动画剧场**、**Tauri 2 纯 Rust 桌面端**，以及仅依赖 Python 标准库的本地回测与行情抓取引擎。

- **图文讲义**：[`Docs/量化交易入门.pdf`](Docs/量化交易入门.pdf)（27 页，7 章，含 6 张数据驱动插图）；源码 [`Docs/tex/量化交易入门.tex`](Docs/tex/量化交易入门.tex)，配套动画 [`Docs/tex/assets/`](Docs/tex/assets)（`anim_trade_replay.gif`、`anim_fee_drag.gif`）。原 Markdown 已归档为纯文本备份（不再维护）。
- **概率金融量化教程**：[`Docs/概率教程/probability_finance_tutorial.html`](Docs/概率教程/probability_finance_tutorial.html)（单文件交互教程：5 模块、20 精讲主题、28 道面试/考研题、3 个 Canvas 演示、明暗主题、搜索与标签筛选）；XeLaTeX 归档源 [`Docs/概率教程/probability_finance_tutorial.tex`](Docs/概率教程/probability_finance_tutorial.tex)（46 页、20 张 TikZ 图）。
- **网页工作台**：`web/`，纯 `HTML + CSS + JS`（零打包、零 CDN），默认落地 **总览工作台**，含 **交易回放剧场**、`Toutais` 量化档案（新增 **资金配置 4 分桶 + 交互式环形图**）、四阶段学习页与基础概念抽屉；离线可用，也可连接本地 Python 引擎或 Tauri 2 桌面引擎。
- **桌面端**：`src-tauri/`，Tauri 2 + 纯 Rust 原生命令（零 Python 运行期依赖），直接嵌入 `web/` 静态资源，提供健康检查、数据集列表/读取、Binance/OKX 实时抓取与本地缓存、Phase 2 模拟盘状态桩。
- **数据与回测引擎**：`engine/`，零运行期第三方依赖，用 `uv` 管理；内置 12 个确定性教学样本（BTC/ETH/SOL × 15m/1h/4h/1d），支持 Binance / OKX 公开行情抓取与 8 小时资金费率。

> 教学提示：本工具仅用于量化机制与数学直觉演示，不构成任何投资建议；历史回测与模拟盘表现不代表未来真实收益。

## 快速开始

### 方式 A：纯离线教学模式（无需安装任何依赖）

```bash
python3 -m http.server 8000 -d web        # 浏览器打开 http://127.0.0.1:8000
```

也可直接双击打开 `web/index.html`（`file://` 模式自动进入离线教学，使用 `web/data/sample_market_data.js` 内置样本在浏览器本地计算）。

### 方式 B：本地 Python 引擎模式（推荐开发使用）

需要 Python 3.12–3.14 与 [`uv`](https://docs.astral.sh/uv/)：

```bash
uv sync                              # 安装开发依赖（pytest）
uv run python -m engine.server       # 默认监听 http://127.0.0.1:8787
```

浏览器打开 <http://127.0.0.1:8787>，右上角徽标显示 **本地引擎已连接**：静态页面、`/api/simulate` 回测、`/api/dataset/<id>` 实体读取与 `/api/fetch` 实时抓取均由本地引擎提供。

### 方式 C：Tauri 2 桌面端（Windows / macOS）

需要 Rust 工具链（MSVC on Windows）、WebView2（Windows 自带/已安装）与 Tauri CLI（`cargo install tauri-cli --version "^2"` 或已安装的 `cargo tauri`）：

```powershell
# Windows PowerShell 先固定 UTF-8，避免中文路径/输出乱码
chcp 65001 | Out-Null; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $env:PYTHONUTF8 = "1"

cd src-tauri
cargo test                           # Rust 单元测试（含 schema / 路径安全 / 缺口检测）
cargo test live_fetch_binance_smoke -- --ignored --nocapture   # 可选：实时 Binance 冒烟
cargo tauri build --no-bundle        # 生成 release 可执行文件（内嵌 web/ 资源）
# 产物：src-tauri\target\release\QuantAtelier.exe
```

Windows 下可直接双击 `src-tauri\target\release\QuantAtelier.exe`，或使用桌面快捷方式 `QuantAtelier.lnk`。桌面端右上角徽标显示 **桌面引擎已连接**，模拟计算由本地 JS 引擎完成（与 Python 引擎 36/36 数值一致），行情抓取由 Rust 原生 `reqwest` 完成。

### 常用命令

```bash
uv run pytest -v                                    # 96 项自动化测试
uv run python scripts/check_parity.py               # 跨平台 JS ↔ Python 一致性校验（36 组用例，Windows/macOS/Linux）
bash scripts/check_parity.sh                        # Unix 等价脚本
uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source binance
uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source okx
uv run python -m engine.fixture                     # 可选：重新生成确定性教学样本
# 重新生成讲义插图与 GIF（需临时下载 matplotlib + pillow，不污染引擎依赖）
uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py
```

### 实时公开行情抓取说明

| 数据源 | 结果 | 说明 |
|---|---|---|
| `binance`（默认） | ✅ 可用（Python 约 2 s；Rust 约 1.6 s / 50 根 1h 快速验证，无缺口） | `https://api.binance.com/api/v3/klines` + `fapi/v1/fundingRate` |
| `okx` | ✅ 可用（Python 约 2 s；Rust 约 1.2 s / 50 根 1h 快速验证，无缺口） | `www.okx.com/api/v5/market/candles` + `public/funding-rate-history` |

- 抓取结果写入 `data/cache/<dataset_id>.json`（已被 `.gitignore` 忽略）；离线样本位于 `data/fixtures/`。
- Python 与 Rust 抓取均继承本地 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 环境变量；Rust 侧使用 rustls 原生根证书、连接/总超时与 3 次退避重试。
- 注意：如果抓取的数据集与内置样本同名（例如 `BTCUSDT_1h`），列表、磁盘读取与模拟默认优先使用样本（`origin:"fixture"`、`cached_copy:true`），实时数据仍写入缓存；桌面端会提示“同名内置样本优先”。建议在阶段 4 选择不同交易对/周期（如 `ETHUSDT 4h`）观察独立实时数据集。详见 `Docs/CONTRACT.md` §10.1 与 §11。

## 学习工作台导览

| 区域 | 内容 |
|---|---|
| 顶栏 | `Toutais` 量化档案入口、SVG 品牌标识（点击回到总览）、连接徽标（`桌面引擎已连接` / `本地引擎已连接` / `离线教学模式`）、新手引导、基础概念抽屉 |
| 双区导航 | **教学工坊**：`0 总览` / `1 定投基准` / `2 趋势与均值回归` / `3 期现资金费率套利`；**模拟实盘**：`4 模拟盘与部署架构` |
| 总览（默认） | 交易回放剧场 Hero、4 项状态 KPI、**资金配置 4 分桶环形图镜像**、四阶段学习路径卡片、快捷入口与风控提示 |
| 交易回放剧场 | 逐根回放真实回测：K 线渐进生长 + 均线/布林带、信号 bar `T` 脉冲与 `T+1` 开盘成交标记、浮动 `-手续费/滑点` 标注、同步权益曲线、余额/持仓 HUD、中文旁白、播放/单步/倍速(1x–8x)/拖动/重置 |
| 量化档案 | 用户名与几何头像色板、**资金配置（总资金、备用金比例、交互式 SVG 环形图：备用金 / 保证金·持仓占用 / 可动用资金，实时联动 Stage 4）**、5 项掌握度清单与等级、风险纪律、本地学习统计；全部仅存 `localStorage` |
| 阶段 1 / 2 | 标的与时间周期下拉选择；阶段 2 支持 `split_ratio` 样本内/外切分对比与过拟合警示 |
| 阶段 3 | 现货多头 + 永续空头 Delta 中性结构、保证金安全仪表、负资金费率压力测试 |
| 阶段 4 | 纸面模拟下单与双层风控护栏（仓位上限 + **备用金保护拦截**）、可动用资金实时显示、实时抓取（HTTP `/api/fetch` 或 Tauri `qa_fetch_market`）、Tauri 2 与 `Toutais-Linux` 部署路线图 |

## 目录速览

| 路径 | 说明 |
|---|---|
| `Docs/量化交易入门.pdf` | 图文版讲义（第二版，27 页） |
| `Docs/tex/` | LaTeX 源码 `量化交易入门.tex`、插图脚本 `generate_figures.py`（含 Windows/macOS 中文字体回退）、`assets/`（6 张 PDF 插图 + 2 个 GIF） |
| `Docs/量化交易入门.md` | 归档的纯文本备份（不再维护） |
| `Docs/概率教程/` | 概率金融量化教程：`probability_finance_tutorial.html`（交互版，含 3 个 Canvas 演示）、`probability_finance_tutorial.tex`（XeLaTeX 归档源） |
| `Docs/CONTRACT.md` | 引擎 ↔ 网页契约（数据集、公式、OOS 切分、指标、API、§11 Tauri 2 IPC 契约） |
| `Docs/UI_SPEC.md`、`Docs/UI_SPEC_ITER2.md` | 基础视觉规范与第二轮（Logo / 总览 / 剧场）设计规范 |
| `web/` | 零打包前端工作台（`index.html`、`styles.css`、`app.js`、`js/` 含 `capital.js`/`paper.js`、`assets/favicon.svg`、`data/`） |
| `src-tauri/` | Tauri 2 纯 Rust 桌面端（`src/{lib,main,commands,storage,fetcher}.rs`、`capabilities/default.json`、`icons/`） |
| `engine/` | 数据抓取、离线样本生成、回测（含 OOS 切分）、本地 HTTP 桥 |
| `scripts/check_parity.py`、`scripts/check_parity.sh` | 跨平台 / Unix JS ↔ Python 全字段数值一致性脚本（36 组用例） |
| `tests/` | 96 项 pytest 测试 |
| `data/fixtures/` | 随仓库提交的小型教学样本（离线/引擎共用） |

协作规则、多机拓扑与验证命令见 [`AGENTS.md`](AGENTS.md)；模块与行号索引见 [`File_Scan.md`](File_Scan.md)。
