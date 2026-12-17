# 后续迭代待办（NEXT STEP）

- 更新时间：2026-12-17（Iteration 3 收尾）
- 当前基线：Iteration 3 本地提交（尚未 push）

## 一、已在本迭代关闭

- [x] Windows 本地化：`scripts/check_parity.py` 跨平台 36 组一致性脚本（不再依赖 Bash/WSL）
- [x] `Docs/tex/generate_figures.py` 中文字体候选加入 Windows 字体（仅改列表，未重新生成资产/PDF）
- [x] 4 分桶资金配置（总资金 / 备用金 / 保证金·持仓占用 / 可动用资金）与交互式 SVG 环形图（档案抽屉 + 总览镜像）
- [x] Stage 4 备用金保护护栏、`reserve-risk` 日志与可动用资金实时票面
- [x] 纯 Rust Tauri 2 桌面端（5 个 `qa_*` 命令、路径安全、原子缓存、代理/重试抓取、`cargo test` 29 项、实时 Binance/OKX 冒烟）
- [x] 三模式桥接（`桌面引擎已连接` / `本地引擎已连接` / `离线教学模式`）与同名 fixture 优先语义
- [x] Windows release 构建 `src-tauri\target\release\QuantAtelier.exe` + 桌面快捷方式 `QuantAtelier.lnk` 验证
- [x] 多 AI 审计闭环：T07（codex）2 P1 + 2 P2、T08（agy）8 P1 + 5 P2 全部修复并复验

## 二、下一迭代候选（按优先级）

1. **macOS `.app` / `.dmg` 打包（`Toutais-Mac`）**
   - 在 macOS 上执行 `cargo tauri build`，验证 `decorations: true` 下原生红黄绿交通灯、Dock 图标（`icon.icns`）与 `web/` 资源嵌入。
   - 检查 `withGlobalTauri` 在 macOS WKWebView 下的 `window.__TAURI__.core.invoke` 行为（与 Windows WebView2 对齐）。
2. **桌面端真实窗口 CDP 自动化验证**
   - 目前 release exe 冒烟验证进程存活/WebView2/响应性，UI 行为由无头 Chrome 三模式 mock 覆盖；后续可在 debug 构建或通过 `tauri::test` 补一条真实 WebView 集成冒烟（可选）。
3. **Tauri 安装包与自动更新路线**
   - Windows NSIS/MSI 打包（`cargo tauri build --bundles nsis`），文件名/版本/图标与 `com.toutais.quantatelier` 对齐；暂不引入在线自动更新与遥测。
4. **Tauri 缓存命名空间化**
   - 当前 `BTCUSDT_1h` 等同名实时抓取数据会写入 `data/cache/<id>.json`，但列表/读取/模拟按契约优先 fixture，桌面端日志已提示「优先使用同名内置样本」；后续可讨论是否引入 `cache:` 前缀或独立命名空间，使同名实时数据集可直接选择（需同步 Python/Rust/bridge/CONTRACT）。
5. **Phase 2 `Toutais-Linux` 模拟盘守护进程**
   - 严格复用 `Ali_Linux/stacks/_template/` 部署规范（2 vCPU / 2 GiB 内存上限、不编译 Rust），实现 `/api/paper/status` 真实心跳/持仓并保持 `qa_paper_status` 同构。
6. **桌面图标精简与打包资源审计**
   - `cargo tauri icon` 生成的 `src-tauri/icons/android`、`ios` 占位图标可评估移除（仅保留桌面 ICO/ICNS/PNG 与 Square 系列），减小仓库体积。
7. **测试资产与文档**
   - 按需将本轮临时无头 Chrome CDP 验证脚本（已从 `.ai_handoff/` 清理）整理为可选 `scripts/verify_web.mjs` 验收工具（不默认运行，不依赖外部包）。
   - 若未来用户明确要求再更新讲义：须先确认 `Docs/tex/量化交易入门.tex` 手动改动与 `Docs/量化交易入门.pdf` 的编译流程，且不得在未授权情况下覆盖用户编辑。
8. **Git 推送**
   - 当前提交仅本地保存；等待用户确认后手动 `git push`。

## 三、已知风险与维护提醒

- 修改 `web/` 或 `src-tauri/` 任一源文件后，必须重新执行 `cd src-tauri && cargo tauri build --no-bundle`，否则 `QuantAtelier.exe` 内嵌前端会过期。
- 同名 fixture 与缓存共存时：`data/cache/<id>.json` 会被实时抓取覆盖，但列表/读取/模拟优先 `data/fixtures/<id>.json`（`origin:"fixture", cached_copy:true`）；请勿手动删除或改写 `data/fixtures/`。
- `Docs/tex/量化交易入门.tex`、`Docs/量化交易入门.pdf` 为只读保护文件，任何脚本/代理不得自动重编译或覆盖。
- 外部 CLI 并发：`agy` 必须经锁包装串行；仓内 `codex`/`claude` 并发 ≤ 1（同机可能有其他项目并行）。
