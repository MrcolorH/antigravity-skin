# Antigravity Skin & Theme v0.3.7 发布说明

## 📌 版本信息
- **版本号**：`v0.3.7`
- **发布日期**：2026-12-04
- **核心重点**：修复新版 Antigravity 主页与会话主视图出现整屏磨砂遮罩的问题，完整保留官方下雪动画效果，并同步更新汉化词典及构建性能防抖优化。

---

## ✨ 本次更新内容

1. **移除新版客户端主页与会话区误触发的整屏磨砂遮罩（保留下雪动画）**
   * 定位到新版 Antigravity 将输入框内的模型选择器图标（`[data-testid="model-selector-icon"]`）更换为 `gstatic.com` 图片资源后，`client/styles/glass-theme.css` 中未限定作用域的扩展卡片降级选择器 `.relative.isolate:has(img[src*="gstatic.com"])` 误命中了 `.agy-home` 与 `[data-testid="conversation-view"]`，导致整个右侧主工作区被套上半透明暗底与 `blur(24px)` 磨砂遮罩；
   * 现已将该降级选择器与图标底座规则严格限定在 `[data-testid="customizations-marketplace"]` 内，并显式锁定 `.agy-home` 与 `[data-testid="conversation-view"]` 为纯透明、无模糊与无边框状态；
   * 官方新增的 `[data-testid="holiday-snow-overlay"]` 下雪动画完整保留且清晰透出动态壁纸；
   * 同步在 `tests/test-startup-blackscreen-fixes.mjs` 新增回归测试 `7.4` 防止此类泛化选择器回归。

2. **同步更新中文汉化词典与构建优化**
   * 更新 `client/i18n/zh-CN.all.json` 词条与 `tools/build-i18n-engine.mjs` 正则（如 `Your [Pp]lan:` 大小写兼容），并在构建模板中同步保留 `isPrunableSubtree` / `shouldSkip` / `characterData` 对 AI 流式输出与编辑器的跳过优化，重新构建 `client/modules/i18n-engine.js`。

---

## ✅ 验证情况
- 全量测试套件 `npm test` 全部通过（含回归测试 `7.2` 与新增 `7.4`）；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
