# Antigravity Skin & Theme v0.3.9 发布说明

## 📌 版本信息
- **版本号**：`v0.3.9`
- **发布日期**：2026-12-14
- **核心重点**：合并社区 PR [#3](https://github.com/MrcolorH/antigravity-skin/pull/3)，修复 Retina / HiDPI 屏幕下场景壁纸 `renderDpr` 被封顶导致画面模糊的问题，消除保存设置时的重复重建抖动，并优先使用原生分辨率场景海报与兜底回落机制。

---

## ✨ 本次更新内容

1. **修复 Retina / HiDPI 屏下场景壁纸渲染模糊问题**（感谢 [@bl4346324-alt](https://github.com/bl4346324-alt) 贡献 PR #3）
   * `WebWallGL` 内部的 `jo()` 将传入的 `renderDpr` 视为画布的绝对 DPR 倍率（内置 `4096px` 最长边上限保护），此前 `client/modules/wallpaper.js` 在挂载与热更新时将 `targetDpr` 封顶在 `[0.5, 1.0]` 且未乘以 `window.devicePixelRatio`，导致 macOS Retina（`devicePixelRatio = 2`）等高分屏下场景壁纸仅以一半线分辨率渲染（同时触发纹理采样降档），也让 `1.25x` / `1.5x` 选项失效；
   * 新增 `resolveTargetRenderDpr()`，将用户采样比例（`[0.5, 2.0]`）乘以宿主 `window.devicePixelRatio`（统一封顶 `3.0`），确保在 Retina / HiDPI 屏幕上以原生清晰度渲染。

2. **避免 `setRenderDpr` 重复重建上下文并修复画布样式/几何同步**
   * `client/modules/wallpaper.js` 新增 `syncSceneDprAndCanvas()`，并与 `client/modules/media-display-modal.js` 共同维护 `__agyAppliedDpr` 状态：目标 DPR 未发生变化时跳过 `setRenderDpr()`，避免保存设置后重复销毁并重建 WebGL 上下文；
   * 在 `setRenderDpr()` 重建 `<canvas>` 后自动补回 `.agy-scene-canvas` / `.agy-scene-live` 类名，并调用 `applySceneGeometry()` 保持视口几何与 `fit` 对齐。

3. **优先加载原生分辨率 `scene-poster` 海报并完善兜底回落**
   * `client/modules/wallpaper.js` 在 `mountScene()` 中新增 `buildScenePosterUrl()`，优先请求 `/api/wallpaper-library/scene-poster` 获取 `scene.pkg` 解包/缓存的原生分辨率海报，加载失败时自动回落至 `preview.jpg`（含 `dataset.agyFallbackTried` 防重入保护）；
   * 在 `applySceneGeometry()` 中补充对 `img.agy-scene-poster` 的 `applyElementFit()` 铺满与对齐控制，并在切换壁纸时同步刷新已有海报节点。

4. **自动化回归测试**
   * 在 `tests/test-startup-blackscreen-fixes.mjs` 新增用例 `8.9`，覆盖 Retina（`devicePixelRatio = 2`）缩放、防重复 `setRenderDpr` 重建、`scene-poster` 优先加载与缩略图兜底回落；
   * 同步更新 `tests/test-zero-patch-v034.mjs` 中的版本断言为 `0.3.9`。

---

## ✅ 验证情况
- 语法检查 `node --check client/modules/wallpaper.js` 与 `node --check client/modules/media-display-modal.js` 通过；
- 核心回归测试套件 `npm test`（60 项用例）与用量看板测试 `node --test sidecars/panel/tests/*.test.mjs` 全部通过；
- 已通过 `npm run pack` 打包生成纯净发行包 `dist/antigravity-skin.zip`。
