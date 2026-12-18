# Antigravity Skin & Theme v0.4.2 发布说明

## 📌 版本信息
- **版本号**：`v0.4.2`
- **发布日期**：2026-12-18
- **核心重点**：修复长文本用户提问气泡底部溢出与缺少折叠按钮的问题，优化浅色/深色壁纸下侧边栏透明通透度，强化右键与弹出菜单实时汉化，并改善 macOS 原生启动过渡窗交接稳定性。

---

## ✨ 本次更新内容

1. **彻底修复长文本用户提问气泡溢出底部与缺少折叠按钮问题**（`client/styles/glass-theme.css`、`client/modules/wallpaper.js`）
   * 统一用户气泡基础框为 `overflow: hidden !important;`，提升展开态与折叠态选择器在 `[data-testid="user-input-step"]` 内部框架上的优先级，恢复 `50vh` 最大高度限制与自包含纵向滚动，并移除会屏蔽 `::-webkit-scrollbar` 细滚动条样式的 `scrollbar-width: thin !important;`；
   * 补齐普通/未增强状态下的原生 `max-h-*` 限高重置与 `[data-testid="lifted-context-menu-trigger"]` / `.agy-user-bubble-frame` 双向嵌套去重，收窄 `html.agy-chat-native .user-bubble-card` 匹配作用域，防止双层卡片叠加或外层容器误判；
   * 折叠态切回 `display: block`、统一 `1.55em` 行高基准与子段 `flex-shrink: 0`，避免多段落气泡在折叠限高时发生纵向挤压；
   * 在 `wallpaper.js` 新增 `USER_STEP_SELECTOR`、`findBubbleCardTarget` 与 `extractUserBubbleText`，于 `initWallpaper()` 初始化阶段主动扫描已有用户气泡，支持多段落正文聚合、行内编辑态（`[contenteditable="true"], textarea`）安全避让、DOM 重绘后增量重评估，以及 `requestAnimationFrame` / `cancelAnimationFrame` 环境兜底。

2. **浅色主题侧边栏轻透玻璃质感与深色壁纸适配**（`client/styles/glass-theme.css`）
   * 降低浅色模式下左侧侧边栏 `[role="navigation"]` 底板不透明度并调优磨砂亮度与边框通透感，同时为 `html.agy-dark-wallpaper` 补全深色壁纸侧边栏图标、分组标题与悬停态对比度规则。

3. **右键与弹出菜单实时汉化增强**（`client/i18n/zh-CN.all.json`、`tools/build-i18n-engine.mjs`、`client/modules/i18n-engine.js`）
   * 新增 `Pin Project`、`Unpin Project`、`Pin Entire Project`、`Unpin Entire Project` 中文译名；
   * 将 `[role="menu"]`、`[role="listbox"]`、`[data-radix-popper-content-wrapper]`、`.agy-overlay` 纳入高优翻译与防跳过白名单，观察根节点升级至 `document.documentElement || document.body`，并监听 `contextmenu` / `pointerdown` 及时触发弹出菜单翻译。

4. **macOS 原生启动过渡窗 Z 序与重拉起交接优化**（`scripts/mac-splash-launcher.swift`）
   * 新增 `isInRelaunchHandoff`、`isInStartupLock` 与 `hasRelaunchedAppActivated` 状态控制，优化启动初期及热重启接力期间窗口层级判断，并为 WebView 首帧挂载引入初始 `alphaValue = 0.0` 到加载完成（含 `0.15s` 兜底）的渐显保护。

5. **回归测试覆盖扩展**（`tests/test-ui-layout-fixes.mjs`、`tests/test-zero-patch-v034.mjs`）
   * 新增用户气泡 CSS 防溢出/滚动条/折叠态规则测试，以及 `wallpaper.js` 对初始渲染、多段落消息、DOM 重绘和行内编辑态的自动化回归测试，并同步更新版本断言至 `0.4.2`。

---

## ✅ 验证情况
- 语法与类型检查 `node --check client/modules/wallpaper.js`、`node --check client/modules/i18n-engine.js`、`node --check client/index.js`、`node --check tools/build-i18n-engine.mjs`、`swiftc -typecheck scripts/mac-splash-launcher.swift` 全部通过；
- 核心回归测试套件 `npm test` 与用量看板测试 `node --test sidecars/panel/tests/*.test.mjs` 全部通过；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
