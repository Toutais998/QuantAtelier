# QuantAtelier 量化工坊

面向初学者的 **零真实资金** 加密货币量化交易教学指南 + 四阶段交互式网页模拟工作台。

- **教学指南**：[`Docs/量化交易入门.md`](Docs/量化交易入门.md)（市场微观结构 → 期望值与摩擦 → 四阶段策略 → 回测五大陷阱 → 学习路线）
- **网页工作台**：`web/`，纯 `HTML + CSS + JS`（零打包、零 CDN），离线可用，也可连接本地 Python 引擎
- **数据与回测引擎**：`engine/`，仅依赖 Python 标准库，用 `uv` 管理；内置确定性教学样本（BTC/ETH/SOL × 15m/1h/4h/1d）

> 教学提示：本工具仅用于量化机制与数学直觉演示，不构成任何投资建议；历史回测与模拟盘表现不代表未来真实收益。

## 快速开始

### 方式 A：纯离线教学模式（无需安装任何依赖）

```bash
# 在仓库根目录执行
python3 -m http.server 8000 -d web
# 浏览器打开 http://127.0.0.1:8000
```

也可以直接双击打开 `web/index.html`（`file://` 打开时自动进入离线教学模式，使用 `web/data/sample_market_data.js` 内置样本在浏览器本地计算）。

### 方式 B：本地 Python 引擎模式（推荐）

需要 Python 3.12–3.14 与 [`uv`](https://docs.astral.sh/uv/)：

```bash
uv sync                              # 安装开发依赖（pytest）
uv run python -m engine.fixture      # 可选：重新生成确定性教学样本（已随仓库提交）
uv run python -m engine.server       # 默认监听 http://127.0.0.1:8787
```

浏览器打开 <http://127.0.0.1:8787>，右上角徽标显示 **本地引擎已连接**；此时页面静态资源、`/api/simulate` 回测与 `/api/fetch` 抓取公开行情都由本地引擎提供。

其他常用命令：

```bash
uv run pytest -v                                            # 76 项自动化测试
uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source fixture
uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source binance
```

## 四阶段学习地图

| 阶段 | 页面 Tab | 核心问题 | 对应策略 |
|---|---|---|---|
| 基础 | 右上角「基础概念」抽屉 | K 线、盘口价差、Maker/Taker、滑点是什麼 | 四个 2 分钟交互小实验 |
| 阶段 1 | 定投基准 | 固定金额定投 vs 一次性买入，手续费与滑点如何形成 Fee Drag | `dca` |
| 阶段 2 | 趋势与均值回归 | 双均线趋势策略与布林带均值回归为何在不同市场状态互相冲突 | `dual_ma` / `bollinger` |
| 阶段 3 | 期现资金费率套利 | 现货多头 + 永续空头的 Delta 中性结构、保证金安全垫与负费率反噬 | `funding_arb` |
| 阶段 4 | 模拟盘与部署架构 | 从本地回测走向模拟盘：Tauri 2 桌面端路线与轻量 Linux 守护进程规划 | 模拟下单 + 护栏日志 |

## 目录速览

| 路径 | 说明 |
|---|---|
| `Docs/量化交易入门.md` | 简体中文入门教材 |
| `Docs/CONTRACT.md` | 引擎与网页之间的 JSON / 公式 / API 契约（权威定义） |
| `Docs/UI_SPEC.md` | 网页视觉与交互规范 |
| `web/` | 零打包前端工作台（`index.html`、`styles.css`、`app.js`、`js/`、`data/`） |
| `engine/` | 数据抓取、离线样本生成、向量化回测、本地 HTTP 桥 |
| `tests/` | pytest 测试套件 |
| `data/fixtures/` | 随仓库提交的小型教学样本（离线/引擎共用） |

协作规则、多机拓扑与验证命令见 [`AGENTS.md`](AGENTS.md)；模块与行号索引见 [`File_Scan.md`](File_Scan.md)。
