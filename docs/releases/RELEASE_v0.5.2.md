# Antigravity Skin v0.5.2 发布说明

## 📌 版本信息
- **版本号**：`v0.5.2`
- **发布日期**：2026-12-29
- **核心重点**：修复 macOS「开屏 0 秒丝滑直拖（辅助功能 / 路线 B）」勾选 `AntigravitySkinAgent` 后仍检测为未授权的问题，并增加启动器构建指纹复用机制，防止后续非启动器更新导致辅助功能授权掉签失效。

---

## ✨ 本次更新内容

1. **修复 macOS 辅助功能权限校验与申请的 TCC 进程归属问题**（`scripts/platform-host.mjs`、`scripts/mac-splash-launcher.swift`）
   * 此前由 `skin-engine` 子进程直接 `spawnSync(AntigravityLauncher, ['--check-accessibility'])` 时，macOS TCC 的 Responsible Process 机制会将权限校验归属到宿主 `Antigravity.app`（`com.google.antigravity`），而非 `AntigravitySkinAgent.app`（`com.antigravity-skin.agent`）；
   * 现改用 LaunchServices（`/usr/bin/open -n -g <AntigravitySkinAgent.app> --args --check-accessibility|--request-accessibility --ax-out <file>`）以独立应用身份执行检测与授权请求，并支持原子写入 `--ax-out` 结果文件与旧版 stdout `-o` 兜底兼容，确保 TCC 精准校验并授权 `com.antigravity-skin.agent`。

2. **新增 macOS 启动器签名指纹复用（防更新掉权）**（`scripts/platform-host.mjs`）
   * `buildMacSplashBundleInto` 新增 `computeMacLauncherBuildHash` 并密封写入 `Contents/Resources/.agy-launcher-build-hash`（覆盖 Swift 源码、`Info.plist` 与启动配置）；
   * 只要启动器源码与配置未变更且 `codesign --verify --deep --strict` 校验通过，更新/修复时直接复用现有 `AntigravitySkinAgent.app` 而不重新编译重签，避免 ad-hoc `cdhash` 变化导致已授予的辅助功能权限失效。

3. **热重启监听与面板引导完善**（`sidecars/skin-engine/main.mjs`、`sidecars/panel/app.js`、`tests/test-zero-patch-v034.mjs`）
   * 将 `scripts/platform-host.mjs` 加入 `skin-engine` 文件监听列表，热更新底层启动器工具模块时自动重启生效；
   * 在侧边栏中英文辅助功能提示中补充「若旧版条目已勾选但未生效，先点底部 `-` 删除旧条目再重新授权」的操作指引；
   * 新增 LaunchServices 归属校验、`--ax-out` 与 `.agy-launcher-build-hash` 自动化回归断言。

---

## ✅ 验证情况
- 根目录测试套件 `npm test`（含 macOS `swiftc -O` 启动器编译校验）：全部通过；
- Sidecar 面板测试 `sidecars/panel`：178 / 178 通过；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
