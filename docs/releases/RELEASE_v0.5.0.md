# Antigravity Skin v0.5.0 发布说明

本次版本为架构重构与体验打磨大版本：全面拆分精简核心代码、移除已由官方原生支持的宿主 DOM 汉化引擎、升级 macOS 开屏启动器三线并行体验，并集中修复多项隐藏 Bug 与资源泄漏。

## ✨ 主要更新

### 1. macOS 开屏启动器三线并行与防闪/拖拽修复
- **路线 A（默认 · 100% 零改包 + 零权限）**：常驻 `AntigravitySkinAgent` 内置原生 `URLSessionWebSocketTask` 抢跑 CDP 预注入，在主窗口刚创建约 `0.3s` 即铺设 `#000000` 纯黑底色与全屏拖拽代理 `#agy-mac-drag-proxy`，大幅缩短浅色模式下的白底与不可拖拽窗口期。
- **路线 B（可选主动开启 · 授权一次辅助功能即可 0 秒直拖）**：侧边栏「插件通道状态」新增 **「开屏 0 秒丝滑直拖 (辅助功能)」** 开关与授权按钮，默认关闭且绝不主动弹窗；授权后支持从 `T=0ms` 起单窗直拖，并通过 `AXUIElement` 实时对齐底层主窗。
- **路线 C（可选 · 内核级前置注入）**：为 `loadingOverlay.js` 补齐顶部 `38px` 原生拖拽条 `#boot-drag-bar`，开启内核注入时开屏期同样可拖动窗口。
- **防闪与防点击闪白**：`SplashWindow` 升级为非激活面板（`NSPanel` + `.nonactivatingPanel`），移除 2.5s 掉层锁并保持 `normal + 1` 层级；全局 `.leftMouseDragged` 预测跟随消除拖动滞后与白边拖影。

### 2. 移除宿主 DOM 汉化引擎（轻量化与零监听开销）
- 由于 Antigravity 官方已原生支持中文化，彻底移除 `client/modules/i18n-engine.js`（724 KB）、`client/i18n/zh-CN.all.json`（728 KB）及对应构建脚本，消除宿主页面中的全树 `TreeWalker` 与 `MutationObserver` 开销。
- 保留并更名侧边栏 **「插件与看板语言 (中文)」** 开关，继续无缝控制插件面板与内嵌数据看板的双语显示。
- 安装脚本与在线热更新自动清理老版本滞留的退役客户端模块及汉化词典。

### 3. 全仓模块化重构与代码瘦身
- 将原 4,086 行单体 `sidecars/skin-engine/main.mjs` 拆分为 6 个职责清晰的模块（`main.mjs`、`config.mjs`、`host-bridge.mjs`、`media-assets.mjs`、`cdp-manager.mjs`、`updater.mjs`），统一视频 CRUD 路由并支持子模块变更自动热重启。
- 抽取 `scripts/host-lifecycle.mjs` 共享跨平台宿主进程检测、关闭、拉起与 RPC 状态同步逻辑。
- 删除 7 个 v0.3.3 迁移后已不再引用的历史死文件（`appearance-menu.js`、`wallpaper-library-ui.js`、`media-display-modal.js`、`dashboard-settings.js`、`agy-modal.js`、`crt-theme.js`、`crt-theme.css`）。
- 精简重构 `client/modules/boot-animation.js`（抽取 `createBootOverlayStage`）与 `sidecars/panel/main.mjs`（统一 `SKIN_JSON_ROUTES` 路由表），无损压缩 `client/styles/glass-theme.css`（350.2 KB → 272.0 KB，`-22.3%`）。

### 4. Bug 修复与泄漏治理
- 修复侧边栏内置素材列表为空的字段不匹配问题（`videos`/`scripts` 与 `relPath`/`displayName`）。
- 修复 DPR 精度下拉框 `0.5`/`1.5` 被格式化为 `"0.50"`/`"1.50"` 导致选中项错位并误降级为 `0.5x` 的问题。
- 修复仅开启「开机动画」（关闭动态壁纸）时 `themeStyles` 被误置为 `false` 导致开屏不生效的问题。
- 修复面板首次拉取配置完成前点击开关可能将「对话栏内嵌看板」等默认值误写为 `false` 的竞态问题（新增 `hasLoadedConfig` 守卫与默认 `checked` 属性）。
- 修复关闭开机动画时窗口隐藏/最小化 WebGL 场景壁纸不暂停导致的后台耗电问题，以及 `client/index.js`、`wallpaper.js`、`loadingOverlay.js` 中的多处监听与定时器泄漏。
- 修复 `sidecars/skin-engine/main.mjs` Windows WMI 路径缺少 `execFileSync` 导入、重复 `SIGINT`/`SIGTERM` 监听及 `scripts/install.mjs` 同字节大小改写文件漏同步的问题。

## 📦 验证
- 根目录测试套件 `npm test`：全部通过（含 macOS `swiftc -O` 原生启动器编译校验）
- Sidecar 面板测试 `sidecars/panel`：178 / 178 通过
- 全仓 JS/MJS/CJS 语法检查：0 错误
