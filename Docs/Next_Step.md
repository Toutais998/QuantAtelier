# 后续步骤（NEXT STEP）

按优先级排列，供下一轮会话直接接手。

## P0 — 交付给真实学习者前的收尾

1. **在 `Toutais-Mac` 上实测真实公开行情抓取**：本次仅验证了 `source=fixture` 路径，需在本地网络/代理下运行
   `uv run python -m engine.data_fetcher --symbol BTCUSDT --timeframe 1h --limit 500 --source binance`
   与 `--source okx`，确认代理继承、限流重试、缺口报告与 `data/cache/` 落盘；若某交易所被地区限制，在
   `Docs/CONTRACT.md` §8 与 `README.md` 注明推荐数据源。
2. **将 JS ↔ Python 一致性校验固化为仓库脚本**：当前 16 组配置 + 3 个边界用例 + 11 项校验用例的比对脚本
   位于临时目录（`/tmp/qa_parity.*`、`/tmp/qa_edge_*`），建议整理为 `tests/parity/` 下的 Node + Python
   双跑脚本（或 `scripts/check_parity.sh`），在 CI 或提交前运行，防止后续单边修改公式。

## P1 — 阶段 4 与桌面端

3. **Tauri 2 打包（Phase 1 桌面端）**：在 `Toutais-Mac` 初始化 Tauri 2 工程，将 `web/` 作为 `frontendDist`；
   在 `web/js/bridge.js` 的 `invokeTauri()` 中接入 Rust 命令（替代 `fetch('/api/...')` 的路径保持一致：
   `simulate`、`datasets`、`dataset`、`fetch`、`paper_status`、`save_cache`）。macOS `.app` 在 `Toutais-Mac`
   构建，Windows/Linux 安装包在 `Toutais-PC` 构建；**不要在 `Toutais-Linux` 上编译 Rust**。
4. **Phase 2 模拟盘守护进程（`Toutais-Linux`）**：按 `Ali_Linux` 契约创建独立 stack
   （复制 `stacks/_template/` → `stacks/quantatelier/`），仅提供轻量 Python 标准库/精简依赖的纸面交易循环，
   定期写入 `GET /api/paper/status` 的同一 JSON 结构（`phase`、`running`、`host`、`last_heartbeat`、
   `positions`、`equity`）；遵守 2 vCPU / 2 GiB 与「不在服务器编译」护栏。
5. **真实资金费率数据字段对齐**：若后续 `/api/fetch` 抓取真实永续基差，需要在 `engine/data_fetcher.py`
   补充 `basis_bps` 采集（如标记价格或买一/卖一中价之差），并保持 `basis_bps: null` 时按 0 处理的兼容性。

## P2 — 教学体验与界面打磨（来自 T03 审计的剩余项）

6. **阶段 1 / 阶段 2 增加标的与周期下拉选择器**：当前阶段 1 固定初始数据集、阶段 2 仅有周期切换，
   限制了教材 §7 的多标的对比练习；复用 `ctx.datasets` 即可低成本补齐。
7. **基础概念抽屉的无障碍背景处理**：打开抽屉时给 header/nav/main/footer 加 `inert`（或 `aria-hidden`）
   并给蜡烛按钮补 `aria-pressed`；当前仅实现了焦点管理与 Esc 关闭。
8. **图表触屏支持与首尾柱内缩**：为 `charts.js` 基类增加 `pointerdown/pointermove/pointerup` 以支持移动端
   十字线；首尾 K 线与资金费柱按 `barW/2` 内缩避免溢出坐标轴；`BasisChart` Y 轴刻度补充 `bps` 单位。
9. **`app.js` 启动错误兜底与页脚同步**：模块延迟执行分支的 `bootstrap().catch(() => {})` 目前静默吞错，
   建议复用错误提示；切换数据集时同步更新 `#footer-data` 的「当前数据集」。
10. **阶段 4 的「为什么」提示补充执行风险维度**：将纸面持仓、护栏拦截记录与滑点/手续费的真实影响联动成
    动态提示（当前阶段 4 的提示偏重桌面端/服务器分工说明）。

## 可选 — 引擎能力扩展

11. **参数扫描工具**：`engine/` 增加 `sweep.py`，在 `Toutais-PC` 上做多标的 × 参数的批量回测（注意不要放到
    `Toutais-Linux`），输出过拟合警示（样本内外收益差）。
12. **样本外切分**：为 `dual_ma` / `bollinger` 增加 `train/test` 区间参数，配合教材「参数过拟合」一节。
13. **额外数据格式**：若需要，可为 `engine/data_fetcher.py` 增加 Parquet 缓存（需引入 `pyarrow`，记得同步
    `pyproject.toml`、`uv.lock` 与 `Docs/CONTRACT.md` §10）。
