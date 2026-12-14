# Antigravity Skin & Theme v0.3.8 发布说明

## 📌 版本信息
- **版本号**：`v0.3.8`
- **发布日期**：2026-12-14
- **核心重点**：全面优化跨平台原生启动器遮罩交互与隐蔽性（修复窗口隐藏/最小化滞留、被遮盖后点击闪烁、边缘黑边溢出及就绪点击跳闪），并在反重力用量统计面板新增多账号独立归属统计与切换视图。

---

## ✨ 本次更新内容

1. **跨平台原生启动器遮罩优化（macOS & Windows）**
   * **修复手动隐藏 / 最小化窗口后遮罩滞留前台**：
     * **macOS**（`scripts/mac-splash-launcher.swift`）：监听 `didHideApplicationNotification` 与 `didUnhideApplicationNotification`，结合真实窗口可见状态机在 Antigravity 被隐藏（`Cmd+H`）、最小化（`Cmd+M`）或关闭时立即同步隐藏遮罩；移除 `.canJoinAllSpaces` 防止跨桌面空间漂浮，支持在遮罩焦点下透传 `Cmd+H` / `Cmd+M` / `Cmd+W` / `Cmd+Q`，并在目标应用处于隐藏状态时阻止就绪后强行抢焦点弹回前台。
     * **Windows**（`scripts/win-splash-launcher.cs`）：引入 `SetWinEventHook`（`EVENT_SYSTEM_FOREGROUND` ~ `EVENT_SYSTEM_MINIMIZEEND`、`EVENT_OBJECT_SHOW` ~ `EVENT_OBJECT_LOCATIONCHANGE`）实时感知目标窗口最小化、隐藏与位移，立即同步 `SW_HIDE` / `SW_SHOWNA`。
   * **精准 Z 序贴合与消除点击闪烁**：
     * macOS 弃用常驻 `.floating`，改用 `win.order(.above, relativeTo: realWinId)` 将遮罩紧贴在 Antigravity 主窗上方、其余前台软件下方；点击被其他窗口部分覆盖的遮罩时自动激活 Antigravity 同步升至最前，彻底消除 Z 序打架闪烁；
     * 就绪后点击遮罩背景或右下角胶囊直达 `onReadyClickDismiss` 退出流程（`0.18s` 淡出期间保持置顶护航），消除点击穿透延迟与退场闪屏；
     * Windows 改用 `GW_HWNDPREV` 紧邻插序替代持续 `HWND_TOPMOST`，并在点击或拖放时同步前置 Antigravity 主窗口。
   * **视觉对齐与窗口拖动**：
     * 将双端边缘外扩收敛至 `0px`（`edgePadding = 0.0` / `EdgePaddingDip = 0`），消除淡出时的 3px 黑边缩水感，补充贴合明暗主题的底色与细微边框；
     * Windows 支持遮罩期间直接拖动并同步移动底层 Antigravity 主窗口（含启动期前置坐标继承）；macOS 保持零敏感系统权限（不请求辅助功能 / 设备控制授权），严格贴合原窗口；
     * `sidecars/skin-engine/main.mjs` 新增 `skin-engine-port.json` 持久化与 `/api/launcher/window-action`、`window-bounds` 接口支持，并在 `tests/test-zero-patch-v034.mjs` 补充契约与编译验证。

2. **用量统计多账号归属隔离与视图切换**
   * **后端账本多账号归属索引**（`sidecars/panel/usage.mjs`、`sidecars/panel/store.mjs`）：
     * 新增 `_ensureOwnerIndex`、`splitSummary` 与账号标签读取/持久化（`accountLabel` / `account-labels.json`），按账号隔离归属记录并自动归纳早期共享历史（`shared`），避免多账号混算或重复计数。
   * **前端多维切换体验**（`sidecars/panel/compat/usage-ui.cjs`）：
     * 新增「总量 / 账号」维度切换器与账号下拉选择器，支持查看汇总用量及各账号独立统计详情。

---

## ✅ 验证情况
- 核心测试套件 `npm test` 全部通过（含 `swiftc` 实际编译 `scripts/mac-splash-launcher.swift`）；
- 用量看板测试 `node --test sidecars/panel/tests/*.test.mjs`（178 项用例）全部通过；
- 本机已同步更新插件文件并重新编译重载 `AntigravitySkinAgent.app`。
