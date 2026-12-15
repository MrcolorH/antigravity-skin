# Antigravity Skin & Theme v0.4.0 发布说明

## 📌 版本信息
- **版本号**：`v0.4.0`
- **发布日期**：2026-12-15
- **核心重点**：参考原版 Antigravity 极简秩序，重构左侧导航栏、右侧 `Antigravity Skin` 插件侧边栏与主对话区卡片体系；消除多余胶囊气泡与死白贴纸割裂感，并还原原生「文件/图片独立于文本气泡外上方」的用户提问结构。

---

## ✨ 本次更新内容

1. **左侧导航栏极简重构与滚动防重叠**（`client/styles/glass-theme.css` 第 4.05 / 4.1 / 4.2 / 4.3 节）
   * 去除「已置顶 / 项目列表 / 会话列表」分类标题、项目文件夹条目及「+ 新建会话」按钮的常驻胶囊底色、边框与阴影，对齐原版扁平克制排版；
   * 取消透明分类大标题的 `sticky` 吸顶行为（改为 `position: static`），彻底消除滚动时项目名称与分类标题重叠的错位问题；
   * 将 `[role="navigation"]` 整栏底板升级为均匀的 Vibrancy 磨砂质感（浅色 `rgba(248, 250, 255, 0.48)` / 深色 `rgba(14, 18, 28, 0.52)`，`blur(24px)`），兼顾壁纸氛围透出与各类壁纸下的文字清晰度。

2. **右侧 `Antigravity Skin` 插件面板全壁纸高对比重构**（`sidecars/panel/styles.css` & `client/styles/glass-theme.css`）
   * 修复嵌入式浅色模式（`html[data-pulse-theme="light"] body:not(.standalone)`）缺失卡片背景规则、沿用深海蓝底色 `rgba(15, 20, 32, 0.26)` 导致深色文字与绿/琥珀状态提示看不清的问题；
   * 为 `[data-testid="sidecar-iframe-slot"]` 与嵌入式 `.skin-panel` 增加 `blur(22px)` 柔和隔离层，浅色/深色面板卡片分别采用高稳定半透磨砂基底（`rgba(255, 255, 255, 0.80)` / `rgba(18, 22, 34, 0.74)`）并校准语义状态色与 `.lib-modal` 浅色适配，在任意色系壁纸下均保持清晰可读。

3. **主对话区纯透壁纸与统一玻璃卡片体系**（`client/styles/glass-theme.css` 第 19 节）
   * **方案 B 纯透沉浸背景**：对话区不加全屏暗/白蒙版遮罩，保持底层壁纸 100% 清晰锐利，正文与次级说明文字依据壁纸明暗自适应高对比字色与柔和阴影；
   * **消除 92% 死白块与半截割裂**：将文件变更卡片（`changed-files-card-header`）、任务步骤卡片（`step-plan`）、命令执行块（`run-command-step`）、代码块（`pre`）、行内代码（`code`）与底部输入框统一为同源轻磨砂玻璃材质（`blur(14px)` 与细边框）。

4. **用户提问气泡回归原版层级关系（文件/图片与文字分离）**（`client/modules/wallpaper.js` & `client/styles/glass-theme.css`）
   * 不再将玻璃卡片包裹在最外层 `max-w-[80%]` 容器上，而是精准收敛至纯文本气泡框 `.agy-user-bubble-frame`（按文本宽度自适应，恢复顶部 `16px` 吸顶呼吸留白）；
   * 上传的图片缩略图与文件芯片（`[data-testid="user-message-media-scroll"]`）独立置放在文本气泡外上方并靠右对齐，且折叠长文本时不再隐藏附件；
   * 取消“只要附带图片就强制折叠短提问”的逻辑，仅当纯文本超过 3 行或 100 字时才在文本气泡右上角展示 `22px` 轻巧折叠按钮，消除短消息右侧多余留白。

---

## ✅ 验证情况
- 语法检查 `node --check client/modules/wallpaper.js` 通过；
- 核心回归测试套件 `npm test`（60 项用例）与用量看板测试 `node --test sidecars/panel/tests/*.test.mjs`（178 项用例）全部通过；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
