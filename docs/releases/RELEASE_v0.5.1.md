# Antigravity Skin v0.5.1 发布说明

## 📌 版本信息
- **版本号**：`v0.5.1`
- **发布日期**：2026-12-29
- **核心重点**：修复宽屏下 Markdown 表格左右两侧被硬裁切、展示不全的问题，全面对齐 Antigravity 原生表格破栏延展与测量机制。

---

## ✨ 本次更新内容

1. **修复宽屏下 Markdown 表格左右被裁切与无法完整显示的问题**（`client/styles/glass-theme.css`）
   * 将原先误命中整篇回复根容器 `[data-markdown-root]` 的 `div:has(> pre)` / `whitespace-pre-wrap` 重排隔离规则排除 `[data-markdown-root]` 与 `:has(.md-table-host)`，在保留代码块 `.md-code-surface` `contain: layout paint` 性能优化的同时，彻底消除对原生 `.md-table-host` 宽表格左右破栏区域的硬裁切；
   * 停止全局覆盖原生 `table.md-table-el` 与 `table.md-table-modal-el` 的 `width`/`min-width`/`max-width` 以及 `.md-table-scroll`/`.md-table-modal-scroll` 的布局与滚动条规则，恢复 Antigravity 原生 `[data-md-table-measuring]` 列宽测量、自然换行与全屏表格弹窗吸顶表头样式；
   * **双对话模式原生对齐**：
     - **模拟原版无框模式（`html.agy-chat-native`）**：完整保留原生 `.md-table-bleed` 宽屏自动破栏延展；
     - **毛玻璃气泡卡片模式（默认）**：对 `.md-table-host[data-width-mode]` 应用与原生 `.bleed-contain` 一致的收敛规则，确保宽表格在气泡内平滑横向滚动且不探出圆角边框。

2. **回归测试覆盖扩展**（`tests/test-ui-layout-fixes.mjs`、`tests/test-zero-patch-v034.mjs`）
   * 新增原生 `.md-table-bleed` 防裁切、列宽测量保护与双模式表格收敛规则断言，并同步更新版本校验至 `0.5.1`。

---

## ✅ 验证情况
- 根目录测试套件 `npm test` 全部通过（68/68）；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
