# Antigravity Skin & Theme v0.3.6 发布说明

## 📌 版本信息
- **版本号**：`v0.3.6`
- **发布日期**：2026-11-30
- **核心重点**：修复覆盖安装官方客户端后内核注入状态残留误判、优化 macOS `agent` 模式「一键修复快捷方式 / 启动器」自动重启闭环，并在侧边栏面板新增紧凑型三步进度条。

---

## ✨ 本次更新内容

1. **覆盖安装官方原版后自动同步回「零改包」状态**
   * 修复此前开启过内核级前置注入的用户，在直接覆盖安装官方 `Antigravity.app` 后，因 `config.json` 仍持久化记录 `features.kernelInjection: true` 而被误判为「补丁失效 / 需修复」的问题；
   * 现在 `ensureKernelInjectionSyncedWithHost()` 与 `getBootPatchStatus()` 会结合 `app.asar` 补丁标记、`app.asar.bak` 备份与 macOS 原厂数字签名（`official_valid`）进行真实状态校验：一旦确认已恢复为官方原版，自动将 `features.kernelInjection` 同步为 `false` 并切回零改包状态，不再误导用户重新注入或弹窗提示合入补丁。

2. **macOS `agent` 模式一键修复自动重启生效**
   * 优化 `POST /api/shortcuts/repair` 逻辑：在 macOS「无感守护原版入口 (`agent`)」模式下，当检测到当前客户端调试端口未激活（`!cdpAvailable`）且启动器配置完成后，自动通过 `spawnDetachedMacLauncherWorker` 退出并重启 Antigravity 激活 `--remote-debugging-port=0`，告别“点击修复后仍需手动退出重开”的割裂体验。

3. **侧边栏修复操作新增紧凑型三步进度条**
   * 在插件通道状态卡片中新增紧凑型 `#repair-progress` 进度条与三步状态指示（`1. 检测 → 2. 修复 → 3. 生效`），在编译/配置启动器或切换模式期间实时反馈当前步骤与进度百分比，避免等待过程“无反馈”。

---

## ✅ 验证情况
- 已完成 `node --check sidecars/skin-engine/main.mjs`、`node --check sidecars/panel/app.js` 语法检查；
- 全量测试套件 `npm test` 全部通过。
