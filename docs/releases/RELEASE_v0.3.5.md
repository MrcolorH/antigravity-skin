# Antigravity Skin v0.3.5 发布说明

## 核心更新

### 1. macOS 原位无感守护 (`agent`) 模式与单 Dock 图标
- 默认启动模式升级为 **无感守护原版入口 (`agent`)**：官方 `/Applications/Antigravity.app` 原地保留，`Google LLC (EQHXZ8M8AV)` 原厂代码签名零修改，支持应用内自动更新与 `.dmg` 覆盖重装。
- 通过用户级 `LaunchAgent`（`com.antigravity-skin.agent`）监听 `NSWorkspace.willLaunchApplicationNotification`，冷启动时自动补齐 `--remote-debugging-port=0`，彻底解决此前隔离启动器导致的程序坞 (Dock) 双图标问题。
- 支持从旧版 `isolate` 模式自动平滑迁移，并保留 `keep_original` 独立启动器模式供按需切换。

### 2. 原生 Swift 开屏与官方加载遮罩
- 新增 [scripts/mac-splash-launcher.swift](../../scripts/mac-splash-launcher.swift)：
  - 未启用自定义开屏动画时，渲染与官方 `loadingOverlay.js` 一致的原版 SVG 脉冲加载界面（自动适配浅/深色外观）。
  - 启用自定义开屏动画时，在原生浮层直接渲染视频/网页/脚本/场景开屏，并在主窗口完成动态壁纸预热与首帧绘制后通过状态徽标平滑退场。
  - 基于 CoreGraphics `CGWindowListCopyWindowInfo` 以 `50Hz` 实时同步真实主窗口坐标与尺寸，并在外围安全扩展 `3px`（`edgePadding = 3.0`）防止加载期间边缘误触缩放露馅。

### 3. 侧边栏控制面板增强
- **客户端签名实时校验**：在「插件通道状态」卡片展示当前客户端签名状态（官方原厂签名 / ad-hoc 重签 / 受损）并支持一键复检。
- **一键固定程序坞**：支持一键将入口固定到 Dock，首次安装默认自动固定一次。
- **宿主内一键迁移**：在 Antigravity 会话内点击修复或切换启动模式时，支持派生后台守护进程自动完成归位并重启生效。
