# Antigravity Skin & Theme v0.4.1 发布说明

## 📌 版本信息
- **版本号**：`v0.4.1`
- **发布日期**：2026-12-15
- **核心重点**：修复展开侧边栏或窄窗下左侧对话节点选择器消失、Markdown 标题/表格等区域行内代码出现黑糊阴影与缺底色，以及侧边栏虚拟列表分组标题与项目行重叠的问题。

---

## ✨ 本次更新内容

1. **展开侧边栏与窄窗下保留左侧对话节点导览轨**（`client/modules/wallpaper.js`、`client/styles/glass-theme.css`、`client/index.js`）
   * 新增 `createConversationNavReserveController`：监听 `[data-testid="conversation-view"]`、`[data-testid="autoscroll-viewport"]` 与 `[data-testid="conversation-navigator"]` 的尺寸变化，当自然左留白与节点轨间距不足 `44px` 时动态挂载 `data-agy-nav-reserve="true"`，并通过 `--conversation-nav-reserve` 为左侧导览轨保留安全呼吸区；
   * 针对部分窗宽下内容区域仅发生水平平移、原生 `ResizeObserver` 未自动刷新的情况，补充单帧轻量唤醒同步 `nudgeRailIfStale`；
   * 增强深/浅壁纸下节点圆点对比度与悬浮预览卡（`conversation-navigator-card`）毛玻璃效果，并在关闭动态壁纸时清理 `data-agy-nav-reserve` 属性。

2. **统一 Markdown 标题、表格、引用块等区域的行内代码胶囊样式**（`client/styles/glass-theme.css`）
   * 将三处行内 `<code>` 规则从仅匹配 `p` / `li` 扩展至 `:is(p, li, h1, h2, h3, h4, h5, h6, blockquote, th, td, summary, dt, dd) code:not(pre code)` 与 `[data-markdown-root] > code:not(pre code)`；
   * 显式设置 `text-shadow: none !important;`、统一圆角内边距与浅/深高对比胶囊底色，彻底消除标题内行内代码的暗色晕影与透明缺框现象。

3. **修复侧边栏分组标题与项目行重叠**（`client/styles/glass-theme.css`）
   * 收窄 `position: static !important;` 作用域，仅重置处于 `[style*="position: sticky"]` 状态的吸顶内层容器与 `[data-testid="section-header"]`，避免破坏 React-Virtual 外层条目的 `position: absolute; transform: translateY(...)` 虚拟定位；
   * 将分组标题容器 `margin` 归零，消除「项目列表」等标题与首行项目名称重叠错位。

4. **新增回归测试覆盖**（`tests/test-ui-layout-fixes.mjs`）
   * 新增 4 项自动化回归用例，覆盖行内代码全标签选择器、侧边栏分组标题定位防重叠、导览轨留白与禁用清理逻辑以及 `navReserveController` 边界计算。

---

## ✅ 验证情况
- 语法检查 `node --check client/modules/wallpaper.js` 与 `node --check client/index.js` 通过；
- 核心回归测试套件 `npm test` 与用量看板测试 `node --test sidecars/panel/tests/*.test.mjs` 全部通过；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
