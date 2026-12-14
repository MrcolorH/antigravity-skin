/**
 * sync-all.mjs —— 开发期热重载脚本（汉化引擎 + 外观设置菜单）
 *
 * 与 hot-sync.mjs 的分工：
 *   - hot-sync.mjs：只热重载 wallpaper.js + glass-theme.css
 *   - sync-all.mjs：热重载 i18n-engine.js + appearance-menu.js + index.js + glass-theme.css
 *
 * 流程：① 拷贝源文件到已安装插件目录 → ② 连接 CDP → ③ 在运行中的主窗口重新求值注入
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';

const targetPluginDir = path.join(process.env.USERPROFILE || os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin');

// 1. 同步文件到已部署的插件目录
const filesToSync = [
  'client/modules/i18n-engine.js',
  'client/modules/agy-modal.js',
  'client/modules/media-display-modal.js',
  'client/modules/appearance-menu.js',
  'client/modules/dashboard-settings.js',
  'client/modules/wallpaper-library-ui.js',
  'client/modules/wallpaper.js',
  'client/modules/boot-animation.js',
  'client/styles/glass-theme.css',
  'client/index.js',
  'plugin.json',
  'config.default.json',
  'patch-loading.bat',
  'restore-loading.bat',
  'self-heal.bat',
  'loadingOverlay.js',
  'provisionSplash.js',
  'scripts/platform-host.mjs',
  'scripts/mac-splash-launcher.swift',
  'scripts/win-splash-launcher.cs',
  'scripts/patch-boot-overlay.mjs',
  'scripts/restore-boot-overlay.mjs',
  'scripts/self-heal.mjs',
  'scripts/migrate-pulse.mjs',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
  // Sidecar 后端：拷贝后其内置 watchFile 会优雅退出并由宿主自动拉起最新逻辑
  'sidecars/skin-engine/main.mjs',
  'sidecars/skin-engine/wallpaper-library.mjs',
  'sidecars/skin-engine/scene-pkg.mjs',
  'sidecars/skin-engine/vendor/webwallgl.js',
  'sidecars/skin-engine/sidecar.json',
  'sidecars/panel/sidecar.json',
  'sidecars/panel/compat/platform.mjs',
  'sidecars/panel/compat/runtime-ui.mjs',
  'sidecars/panel/compat/usage-ui.cjs',
  'sidecars/panel/main.mjs',
  'sidecars/panel/store.mjs',
  'sidecars/panel/usage.mjs',
  'sidecars/panel/panel-source.mjs',
  'sidecars/panel/index.html',
  'sidecars/panel/styles.css',
  'sidecars/panel/app.js'
];

const sha1 = (p) => crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');

for (const f of filesToSync) {
  const src = path.resolve(f);
  const dest = path.join(targetPluginDir, f);
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && sha1(src) === sha1(dest)) {
    console.log(`⏭  Unchanged ${f}`);
    continue;
  }
  fs.copyFileSync(src, dest);
  console.log(`✅ Synced ${f} to installed plugin directory.`);
}

console.log('🎉 所有插件核心文件已同步到系统插件目录！');

// 2. 尝试通过 CDP 自动触发宿主热重载
try {
  let cdpPort = 13257;
  const home = os.homedir();
  const devToolsFile = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')
    : (process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort')
      : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Antigravity', 'DevToolsActivePort'));

  if (fs.existsSync(devToolsFile)) {
    try {
      const p = parseInt(fs.readFileSync(devToolsFile, 'utf8').split(/\r?\n/)[0].trim(), 10);
      if (Number.isFinite(p) && p > 0) cdpPort = p;
    } catch (_) {}
  }

  const req = http.get(`http://127.0.0.1:${cdpPort}/json`, (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
      try {
        const targets = JSON.parse(data);
        const page = targets.find(t => t.type === 'page' && t.url && t.url.startsWith('https://127.0.0.1:')) ||
                     targets.find(t => t.type === 'page' && !t.url.startsWith('data:') && !t.url.includes('devtools://'));
        if (page && page.webSocketDebuggerUrl && typeof globalThis.WebSocket === 'function') {
          const ws = new globalThis.WebSocket(page.webSocketDebuggerUrl);
          ws.addEventListener('open', () => {
            ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: {} }));
            setTimeout(() => { try { ws.close(); } catch (_) {} }, 200);
            console.log(`🔄 已通过 CDP (${cdpPort}) 自动触发 Antigravity 主窗口热重载！`);
          }, { once: true });
        }
      } catch (_) {}
    });
  });
  req.on('error', () => {});
} catch (_) {}
