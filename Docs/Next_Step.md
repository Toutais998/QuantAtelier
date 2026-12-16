# 后续步骤（NEXT STEP · 第二迭代收尾）

按优先级排列，供下一轮会话直接接手。第二迭代已完成：实时抓取实测、永久一致性脚本 `scripts/check_parity.sh`、样本内/外切分（引擎 + 网页）、总览工作台 + SVG 标识 + `Toutais` 量化档案 + 导览、交易回放剧场、T03 遗留 P2 收口、图文 LaTeX 讲义与编译 PDF + 配套 GIF。

## P0 — 桌面端与云端落地

1. **Tauri 2 打包（Phase 1 桌面端）**：在 `Toutais-Mac` 初始化 Tauri 2 工程，`frontendDist` 指向 `web/`；
   在 `web/js/bridge.js` 的 `invokeTauri()` 中接入 Rust 命令，保持与 HTTP 相同的路径/JSON 信封
   （`simulate`、`datasets`、`dataset`、`fetch`、`paper_status`、`save_cache`）。图标可由 `web/assets/favicon.svg`
   与内联 `brand-logo` 导出。macOS `.app` 在 `Toutais-Mac` 构建，Windows/Linux 安装包在 `Toutais-PC` 构建；
   **不要在 `Toutais-Linux` 上编译 Rust**。
2. **Phase 2 模拟盘守护进程（`Toutais-Linux`）**：按 `Ali_Linux` 契约复制 `stacks/_template/` 为
   `stacks/quantatelier/`，只跑轻量纸面交易循环并输出与 `GET /api/paper/status` 同结构的 JSON
   （`phase`、`running`、`host`、`last_heartbeat`、`positions`、`equity`）；遵守 2 vCPU / 2 GiB 与
   「不在服务器编译/重计算」护栏。阶段 4 的 `paperStatus.positions` 渲染路径已就绪，可直接对接。

## P1 — 数据与一致性加固

3. **实时抓取数据集命名空间化**：当前 `/api/fetch` 对同名交易对/周期（如 `BTCUSDT_1h`）会写入
   `data/cache/BTCUSDT_1h.json`，但 `list_datasets()` 与 `load_dataset()` 优先内置样本（`Docs/CONTRACT.md` §10.1）。
   建议为实时抓取生成独立 `dataset_id`（如 `BTCUSDT_1h_live` 或带日期后缀）或在 `/api/fetch` 中加
   `override` 选项，并在阶段 4 数据摘要里标注数据来源与抓取时间。
4. **真实永续基差采集**：`data_fetcher.py` 目前对实时数据集写入 `basis_bps: null`（按 0 处理）；若要让阶段 3
   使用真实交易所基差，可在 `/api/fetch` 流程中补充「标记价格/永续中间价 − 现货中间价」采集并写入
   `basis_bps`，同时补充对应 pytest 与 parity 用例。
5. **一致性脚本扩展**：`scripts/check_parity.sh` 的用例清单硬编码在 heredoc 中；若新增策略参数或新时间周期，
   请同步加入 main/OOS 用例。可增加 `--quick` 模式仅跑 main+validation（本地秒级反馈）。
6. **CI 化**：在 `Toutais-PC` 或 GitHub Actions 中顺序执行
   `uv run pytest -v`、`bash scripts/check_parity.sh`（Windows 用 Git Bash/WSL）、`node --check web/**/*.js`。

## P2 — 教学内容与界面打磨

7. **小屏与响应式回归**：用无头 Chrome 在 390×844（手机）与 820×1180（平板）两种视口下逐页截图复查
   总览剧场控制条、档案抽屉、导览切口与阶段 2 IS/OOS 卡片。
8. **剧场细节增强**：可选的成交点回看"上一笔"按钮、`funding_arb` 预设的逐 8 小时资金费入账动画、
   回放结束后的收益 vs 定投基准小结卡（数据已在 `state.result.metrics` 中）。
9. **档案与风控联动加深**：阶段 4 模拟下单目前只拦截单笔与累计敞口（25% 上限读取自档案）；可进一步在
   总览 KPI 给出「距风控阈值余量」提示，并在回放剧场超过回撤警戒线时于 HUD 触发色标。
10. **讲义印刷版与电子版分离**：`Docs/tex/量化交易入门.tex` 已内嵌 6 张矢量插图；后续可在书末加入
    `\appendix` 术语速查卡（A4 单页可裁剪），并考虑把 GIF 首帧导出为 PDF 静态缩略图以便纸质读者。
11. **其余 T05 未返回项**：`agy` T05 在 180 s 超时被截断，末尾可能尚有少量 P2 未返回；下一次运行前可
    将 `--exec-timeout` 提高或拆分评审文件范围为两批。

## 可选 — 引擎能力扩展

12. **参数扫描与过拟合热力图**：在 `Toutais-PC` 上做多标的 × `(fast, slow)` 的样本内/外收益差热力图
    （输出到 `Docs/tex/assets/` 或临时目录），配合第 5.4 节「参数过拟合」讲解。
13. **Walk-forward 分析**：在现有 `split_ratio` 之上增加滚动窗口（rolling in-sample / out-of-sample）指标。
14. **Parquet 缓存**：如需更大历史数据量，可为 `engine/data_fetcher.py` 增加 Parquet 缓存（需引入
    `pyarrow`，记得同步 `pyproject.toml`、`uv.lock` 与 `Docs/CONTRACT.md` §10）。
