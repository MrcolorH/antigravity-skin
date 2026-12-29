import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import {
  parseWallpaperFolder,
  scanLibrary,
  detectLibraryCandidates,
  resolveFolderByHint,
  serveLocalFile,
  isSubPath
} from './wallpaper-library.mjs';
import { getScenePoster } from './scene-pkg.mjs';
import {
  writeJsonAtomic,
  patchWindowsShortcuts,
  setupMacZeroPatchLauncher,
  pinMacLauncherToDock,
  normalizeMacLauncherMode,
  spawnDetachedMacLauncherWorker,
  checkMacLauncherAccessibility,
  requestMacLauncherAccessibility
} from '../../scripts/platform-host.mjs';
import {
  PLUGIN_ROOT,
  PATCH_SENTINEL_FILE,
  SKIN_ENGINE_PORT_FILE,
  ensureAssetDirs,
  getDevToolsPortPath,
  getLocalPluginVersion,
  fromBase64Url,
  normalizeConfig,
  readConfig,
  writeConfig,
  getLibraryConfig,
  getAuthorizedRoots,
  isAuthorizedPath,
  persistLibraryConfig,
  shouldInlineWebWallGL
} from './config.mjs';
import {
  resolvePatchNodeAndEnv,
  invalidateStatusCaches,
  markRestoreInProgress,
  getClientSignatureCached,
  getBootPatchStatus,
  runBootPatchSentinel,
  applyWindowMoveToSession,
  isStaleWindowIntent,
  recordWindowIntent,
  isMacSplashDragProxyActive,
  markMacLauncherSplashDismissed,
  pickDirectoryNative
} from './host-bridge.mjs';
import {
  resolveVideoPath,
  resolveScriptPath,
  optimizeVideoAssets,
  ensureScenePoster,
  decorateWallpaper,
  streamVideoFile,
  listBucketVideos,
  uploadBucketVideo,
  importBucketVideo,
  deleteBucketVideo,
  listBootScripts,
  uploadBootScript,
  deleteBootScript
} from './media-assets.mjs';
import {
  checkPluginUpdate,
  isTrustedUpdateEntryUrl,
  downloadUpdateZip,
  extractAndDeploy
} from './updater.mjs';
import {
  activeSessions,
  REMOVE_MAC_DRAG_PROXY_EXPR,
  buildClientBundle,
  ensureWebWallGLOnActiveSessions,
  startCdpEngine,
  stopCdpEngine
} from './cdp-manager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure native WebSocket is enabled on Node 20+
if (typeof WebSocket === 'undefined' && !process.env.__AG_WS_SPAWNED) {
  process.env.__AG_WS_SPAWNED = '1';
  const child = spawn(process.execPath, ['--experimental-websocket', __filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('exit', () => child.kill());
} else {
  ensureAssetDirs();

  // Auto hot-restart when any skin-engine module or shared platform-host is updated on disk
  const watchTargets = [
    ...['main.mjs', 'config.mjs', 'host-bridge.mjs', 'media-assets.mjs', 'updater.mjs', 'cdp-manager.mjs'].map(f => path.join(__dirname, f)),
    path.resolve(__dirname, '..', '..', 'scripts', 'platform-host.mjs')
  ];
  for (const target of watchTargets) {
    try {
      if (fs.existsSync(target)) {
        const label = path.basename(target);
        fs.watchFile(target, { interval: 1000 }, (curr, prev) => {
          if (curr.mtimeMs !== prev.mtimeMs) {
            console.log(`[Skin Engine] ${label} updated on disk. Exiting to trigger host auto-restart...`);
            process.exit(0);
          }
        });
      }
    } catch (_) {}
  }

  let HTTP_PORT = process.env.AGY_SKIN_PORT ? parseInt(process.env.AGY_SKIN_PORT, 10) : 59288;

  function isAllowedCorsOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    if (origin === 'null') return true;
    if (origin.startsWith('vscode-file://')) return true;
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
  }

  function sendJson(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  }

  function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let body = '';
      let bytes = 0;
      let rejected = false;
      req.on('data', (chunk) => {
        if (rejected) return;
        bytes += chunk.length;
        if (bytes > maxBytes) {
          rejected = true;
          reject(new Error('Request payload too large'));
          req.destroy();
          return;
        }
        body += chunk;
      });
      req.on('end', () => {
        if (rejected) return;
        if (!body.trim()) return resolve({});
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', (err) => {
        if (!rejected) {
          rejected = true;
          reject(err);
        }
      });
    });
  }

  async function handleRequest(req, res) {
    const reqHost = String(req.headers.host || '');
    if (reqHost && !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(reqHost)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const origin = req.headers.origin;
    if (origin) {
      if (!isAllowedCorsOrigin(origin)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }

    const url = new URL(req.url, `http://${reqHost || '127.0.0.1'}`);
    const { pathname } = url;
    const method = req.method;

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (method === 'OPTIONS') {
      res.setHeader('Access-Control-Max-Age', '86400');
      res.writeHead(204);
      res.end();
      return;
    }

    // ---- Health & System Info ----
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, app: 'antigravity-skin', port: HTTP_PORT, uptime: process.uptime() });
    }
    if (pathname === '/api/system-info' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        platform: process.platform,
        isWindows: process.platform === 'win32',
        isMac: process.platform === 'darwin',
        isLinux: process.platform === 'linux'
      });
    }

    // ---- Config Read / Write ----
    if (pathname === '/api/config' && method === 'GET') {
      return sendJson(res, 200, readConfig());
    }
    if (pathname === '/api/config' && method === 'POST') {
      try {
        const current = readConfig();
        const rawParsed = await readJsonBody(req);
        if (!rawParsed || typeof rawParsed !== 'object') throw new Error('Invalid config object');
        if (!rawParsed.features || typeof rawParsed.features !== 'object') rawParsed.features = {};
        // Protect privileged host flags from being overwritten by stale frontend snapshots
        rawParsed.features.kernelInjection = current?.features?.kernelInjection === true;
        rawParsed.features.macLauncherMode = normalizeMacLauncherMode(current?.features?.macLauncherMode);
        const parsed = normalizeConfig(rawParsed);
        writeConfig(parsed);

        const bootWp = parsed?.features?.bootAnimationConfig?.wallpaperDir;
        const dwWp = parsed?.features?.dynamicWallpaper?.wallpaperDir;
        if (bootWp) setTimeout(() => ensureScenePoster(bootWp), 10);
        if (dwWp && dwWp !== bootWp) setTimeout(() => ensureScenePoster(dwWp), 50);
        if (shouldInlineWebWallGL(parsed)) {
          ensureWebWallGLOnActiveSessions().catch(() => {});
        }

        const nextLang = parsed?.features?.chineseLocalization === false ? 'en' : 'zh-CN';
        const cfgJson = JSON.stringify(parsed);
        for (const session of activeSessions.values()) {
          session.send('Runtime.evaluate', {
            expression: `try { window.__agPulseSetLanguage && window.__agPulseSetLanguage(${JSON.stringify(nextLang)}); window.__agySyncConfigFromEngine && window.__agySyncConfigFromEngine(${cfgJson}); } catch (_) {}`
          }).catch(() => {});
        }
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // ---- Dashboard Status ----
    if (pathname === '/api/dashboard/status' && method === 'GET') {
      const cfg = readConfig();
      const dash = cfg.features?.dashboard || { enabled: true, inlineEnabled: true };
      const enabled = cfg.enabled !== false && dash.enabled !== false;
      const inlineEnabled = enabled && dash.inlineEnabled !== false;
      let health = null;
      for (const dirName of ['antigravity-skin', 'antigravity-pulse']) {
        const candidate = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', dirName, 'panel', 'data', 'integration-state.json');
        try {
          if (fs.existsSync(candidate)) {
            health = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            break;
          }
        } catch (_) {}
      }
      let state = 'offline';
      let windows = 0;
      let message = '';
      if (!enabled) {
        state = 'disabled';
      } else if (health && typeof health === 'object') {
        state = health.state || 'waiting';
        windows = Number(health.windows) || 0;
        message = health.message || '';
        if (state === 'attached' || (windows > 0 && state !== 'error')) state = 'mounted';
        else if (state === 'waiting') state = 'waiting-for-composer';
      }
      return sendJson(res, 200, { ok: true, enabled, inlineEnabled, state, windows, message });
    }

    // ---- Boot Patch, Signature & Zero-Patch Launcher ----
    if (pathname === '/api/boot-patch/status' && method === 'GET') {
      if (process.platform !== 'win32' && process.platform !== 'darwin') {
        return sendJson(res, 200, { ok: true, isWindows: false, isDarwin: false, supported: false, installed: false, patched: false });
      }
      const status = getBootPatchStatus(url.searchParams.get('force') === '1');
      return sendJson(res, 200, {
        ok: true,
        isWindows: process.platform === 'win32',
        isDarwin: process.platform === 'darwin',
        supported: true,
        ...status
      });
    }
    if (pathname === '/api/client-signature' && method === 'GET') {
      return sendJson(res, 200, { ok: true, ...getClientSignatureCached(url.searchParams.get('force') !== '0') });
    }
    if (pathname === '/api/boot-patch/dismiss-notice' && method === 'POST') {
      try {
        let cur = {};
        if (fs.existsSync(PATCH_SENTINEL_FILE)) cur = JSON.parse(fs.readFileSync(PATCH_SENTINEL_FILE, 'utf8'));
        writeJsonAtomic(PATCH_SENTINEL_FILE, { ...cur, noticeDismissed: true });
      } catch (_) {}
      return sendJson(res, 200, { ok: true });
    }

    // ---- Launcher Window Sync & Actions ----
    if (pathname === '/api/launcher/splash-active' && method === 'GET') {
      return sendJson(res, 200, { ok: true, active: isMacSplashDragProxyActive() });
    }
    if (pathname === '/api/launcher/splash-dismissed' && method === 'POST') {
      let launchToken = '';
      try {
        const payload = await readJsonBody(req);
        launchToken = String(payload?.launchToken || '');
      } catch (_) {}
      markMacLauncherSplashDismissed(launchToken);
      for (const session of activeSessions.values()) {
        session.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
        session.send('Runtime.evaluate', { expression: REMOVE_MAC_DRAG_PROXY_EXPR }).catch(() => {});
        if (typeof session.refreshNewDocScript === 'function') {
          session.refreshNewDocScript().catch(() => {});
        }
      }
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/launcher/window-bounds' && method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const x = Number(payload?.x);
        const y = Number(payload?.y);
        const seq = Number(payload?.seq || 0);
        const launchToken = String(payload?.launchToken || '');
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return sendJson(res, 400, { ok: false, error: 'invalid_bounds' });
        }
        if (isStaleWindowIntent(launchToken, seq)) {
          return sendJson(res, 200, { ok: true, stale: true, applied: 0 });
        }
        recordWindowIntent(launchToken, seq);
        let applied = 0;
        for (const session of activeSessions.values()) {
          if (await applyWindowMoveToSession(session.send, x, y)) applied++;
        }
        return sendJson(res, 200, { ok: true, applied });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }
    if (pathname === '/api/launcher/window-action' && method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const action = String(payload?.action || '');
        const expr = action === 'minimize'
          ? 'try { window.electronNative?.minimize?.(); } catch (_) {}'
          : action === 'close'
            ? 'try { window.electronNative?.close?.(); } catch (_) {}'
            : '';
        if (!expr) return sendJson(res, 400, { ok: false, error: 'unsupported_action' });
        let applied = 0;
        for (const session of activeSessions.values()) {
          try {
            await session.send('Runtime.evaluate', { expression: expr, returnByValue: true });
            applied++;
          } catch (_) {}
        }
        return sendJson(res, 200, { ok: true, applied });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (pathname === '/api/boot-finished' && method === 'POST') {
      for (const session of activeSessions.values()) {
        try {
          if (typeof session.clearAntiFlash === 'function') session.clearAntiFlash();
          else session.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
        } catch (_) {}
      }
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/boot-preview' && method === 'POST') {
      for (const session of activeSessions.values()) {
        session.send('Runtime.evaluate', {
          expression: `try { sessionStorage.removeItem('__agy_booted__'); window.__triggerBootAnimation && window.__triggerBootAnimation(undefined, undefined, undefined, undefined, true); } catch (_) {}`
        }).catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/shortcuts/repair' && method === 'POST') {
      let result = { ok: true };
      if (process.platform === 'win32') {
        result = patchWindowsShortcuts({ pluginRoot: PLUGIN_ROOT });
      } else if (process.platform === 'darwin') {
        const cfg = readConfig();
        const mode = normalizeMacLauncherMode(cfg?.features?.macLauncherMode);
        const cdpAvailable = fs.existsSync(getDevToolsPortPath());
        result = setupMacZeroPatchLauncher({ mode, isInsideHost: true });
        if (result?.deferred === 'inside_host' || (result?.ok && !cdpAvailable)) {
          const spawnRes = spawnDetachedMacLauncherWorker({ mode, pluginRoot: PLUGIN_ROOT, delayMs: 1200 });
          result = { ...result, ok: !!spawnRes.ok, relaunching: !!spawnRes.ok };
        }
      }
      invalidateStatusCaches();
      return sendJson(res, result.ok ? 200 : 500, result);
    }

    if (pathname === '/api/mac-launcher/mode' && method === 'POST') {
      try {
        const parsed = await readJsonBody(req);
        const nextMode = normalizeMacLauncherMode(parsed.mode);
        const cfg = readConfig();
        cfg.features = cfg.features || {};
        cfg.features.macLauncherMode = nextMode;
        writeConfig(cfg);
        let applyRes = { ok: true, mode: nextMode };
        if (process.platform === 'darwin') {
          applyRes = setupMacZeroPatchLauncher({ mode: nextMode, isInsideHost: true });
          if (applyRes?.deferred === 'inside_host') {
            const spawnRes = spawnDetachedMacLauncherWorker({ mode: nextMode, pluginRoot: PLUGIN_ROOT, delayMs: 1200 });
            applyRes = { ...applyRes, ok: !!spawnRes.ok, relaunching: !!spawnRes.ok };
          } else if (applyRes.ok && applyRes.mode && applyRes.mode !== nextMode) {
            cfg.features.macLauncherMode = applyRes.mode;
            writeConfig(cfg);
          }
        }
        invalidateStatusCaches();
        return sendJson(res, 200, { ...applyRes, macLauncherMode: cfg.features.macLauncherMode });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (pathname === '/api/mac-launcher/pin-dock' && method === 'POST') {
      const cfg = readConfig();
      const pinRes = pinMacLauncherToDock({ mode: normalizeMacLauncherMode(cfg?.features?.macLauncherMode) });
      return sendJson(res, pinRes.ok ? 200 : 500, pinRes);
    }

    if (pathname === '/api/mac-launcher/accessibility' && method === 'GET') {
      return sendJson(res, 200, { ok: true, ...checkMacLauncherAccessibility() });
    }

    if (pathname === '/api/mac-launcher/request-accessibility' && method === 'POST') {
      const resAx = requestMacLauncherAccessibility();
      return sendJson(res, resAx.missingLauncher ? 404 : 200, { ok: !resAx.missingLauncher && !resAx.error, ...resAx });
    }

    // ---- Opt-in Kernel Patch / Restore ----
    if ((pathname === '/api/patch-boot' || pathname === '/api/boot-patch/repair') && method === 'POST') {
      if (process.platform !== 'win32' && process.platform !== 'darwin') {
        return sendJson(res, 400, { ok: false, error: '开机动效引擎补丁仅适用于 Windows 与 macOS 平台。' });
      }
      const scriptPath = path.join(PLUGIN_ROOT, 'scripts', 'patch-boot-overlay.mjs');
      if (!fs.existsSync(scriptPath)) {
        return sendJson(res, 404, { ok: false, error: `未在插件安装目录下找到修复脚本: ${scriptPath}` });
      }
      markRestoreInProgress(0);
      try {
        const cfg = readConfig();
        cfg.features = cfg.features || {};
        cfg.features.kernelInjection = true;
        writeConfig(cfg);
        invalidateStatusCaches();
      } catch (_) {}

      sendJson(res, 200, { ok: true, autoRestart: true, message: '已开启内核注入并启动修复引擎，完成后将自动安全重启 Antigravity...' });
      setTimeout(() => {
        try {
          const { nodeBin, env: cleanEnv } = resolvePatchNodeAndEnv();
          if (process.platform === 'win32') {
            const batPath = path.join(PLUGIN_ROOT, 'patch-loading.bat');
            if (fs.existsSync(batPath)) {
              spawn('cmd.exe', ['/c', 'start', '""', batPath], { cwd: PLUGIN_ROOT, detached: true, stdio: 'ignore', env: cleanEnv }).unref();
            } else {
              spawn(nodeBin, [scriptPath, '--detached-worker', '--delay-ms=800'], {
                cwd: PLUGIN_ROOT, detached: true, stdio: 'ignore', env: { ...cleanEnv, __AGY_DETACHED_PATCHER: '1' }
              }).unref();
            }
          } else {
            spawn(nodeBin, [scriptPath, '--from-host'], { cwd: PLUGIN_ROOT, detached: true, stdio: 'ignore', env: cleanEnv }).unref();
          }
        } catch (err) {
          console.error('[Skin Engine] Failed to spawn patch process:', err);
        }
      }, 500);
      return;
    }

    if ((pathname === '/api/restore-boot' || pathname === '/api/boot-patch/restore') && method === 'POST') {
      if (process.platform !== 'win32' && process.platform !== 'darwin') {
        return sendJson(res, 400, { ok: false, error: '当前平台无需内核还原操作。' });
      }
      markRestoreInProgress(20000);
      try {
        const cfg = readConfig();
        cfg.features = cfg.features || {};
        cfg.features.kernelInjection = false;
        writeConfig(cfg);
        invalidateStatusCaches();
      } catch (_) {}

      if (process.platform === 'win32') {
        try { patchWindowsShortcuts({ pluginRoot: PLUGIN_ROOT }); } catch (_) {}
        try {
          const unregScript = path.join(PLUGIN_ROOT, 'scripts', 'register-self-heal.mjs');
          if (fs.existsSync(unregScript)) {
            const { nodeBin, env } = resolvePatchNodeAndEnv({ skipKill: true, skipRelaunch: true });
            execFileSync(nodeBin, [unregScript, '--unregister'], { cwd: PLUGIN_ROOT, env, stdio: 'ignore' });
          }
        } catch (_) {}
      } else if (process.platform === 'darwin') {
        try {
          const cfg = readConfig();
          setupMacZeroPatchLauncher({ mode: normalizeMacLauncherMode(cfg?.features?.macLauncherMode), isInsideHost: true });
        } catch (_) {}
      }

      const restoreScript = path.join(PLUGIN_ROOT, 'scripts', 'restore-boot-overlay.mjs');
      const st = getBootPatchStatus(true);
      if (!st.hasBackup || !fs.existsSync(restoreScript)) {
        return sendJson(res, 200, { ok: true, autoRestart: false, message: '已切换为零改包纯净模式。' });
      }

      sendJson(res, 200, { ok: true, autoRestart: true, message: '正在还原官方原版客户端文件并重启以零改包模式启动...' });
      setTimeout(() => {
        try {
          const { nodeBin, env: cleanEnv } = resolvePatchNodeAndEnv();
          if (process.platform === 'win32') {
            let spawnedViaWmi = false;
            try {
              const cmdLine = `"${nodeBin}" "${restoreScript}" --from-plugin --detached-worker --delay-ms=900`;
              const psCmd = `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmdLine.replace(/'/g, "''")}'; CurrentDirectory = '${PLUGIN_ROOT.replace(/'/g, "''")}' } | Out-Null`;
              execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
                cwd: PLUGIN_ROOT, env: cleanEnv, windowsHide: true, stdio: 'ignore', timeout: 4000
              });
              spawnedViaWmi = true;
            } catch (_) {}

            if (!spawnedViaWmi) {
              spawn(nodeBin, [restoreScript, '--from-plugin', '--detached-worker', '--delay-ms=900'], {
                cwd: PLUGIN_ROOT, detached: true, windowsHide: true, stdio: 'ignore', env: { ...cleanEnv, __AGY_DETACHED_PATCHER: '1' }
              }).unref();
            }
          } else {
            spawn(nodeBin, [restoreScript, '--from-plugin', '--from-host'], { cwd: PLUGIN_ROOT, detached: true, stdio: 'ignore', env: cleanEnv }).unref();
          }
        } catch (err) {
          console.error('[Skin Engine] Failed to spawn restore process:', err);
        }
      }, 500);
      return;
    }

    // ---- Online Hot Update ----
    if (pathname === '/api/update/check' && method === 'GET') {
      try {
        return sendJson(res, 200, { ok: true, ...(await checkPluginUpdate()) });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message, currentVersion: getLocalPluginVersion() });
      }
    }
    if (pathname === '/api/update/apply' && method === 'POST') {
      let tmpZip = '';
      try {
        const parsed = await readJsonBody(req).catch(() => ({}));
        let downloadUrl = parsed.downloadUrl || '';
        if (!downloadUrl) downloadUrl = (await checkPluginUpdate()).downloadUrl;
        if (!isTrustedUpdateEntryUrl(downloadUrl)) {
          return sendJson(res, 400, { ok: false, error: '非法的更新包下载地址' });
        }
        tmpZip = path.join(os.tmpdir(), `agy-skin-update-${Date.now()}.zip`);
        await downloadUpdateZip(downloadUrl, tmpZip);
        await extractAndDeploy(tmpZip);

        const newVersion = getLocalPluginVersion();
        let bundleEvaluated = false;
        try {
          const newBundle = buildClientBundle(HTTP_PORT);
          for (const [targetId, session] of activeSessions.entries()) {
            try {
              await session.send('Runtime.evaluate', {
                expression: `(() => {
                  try {
                    window.__AG_SKIN_VERSION__ = ${JSON.stringify(newVersion)};
                    window.__agyLastUpdateCheckResult = { ok: true, currentVersion: ${JSON.stringify(newVersion)}, latestVersion: ${JSON.stringify(newVersion)}, hasUpdate: false };
                  } catch (_) {}
                  ${newBundle}
                })()`
              });
              bundleEvaluated = true;
            } catch (cdpErr) {
              console.warn(`[Skin Engine] CDP hot evaluate failed for ${targetId}:`, cdpErr.message);
            }
          }
        } catch (bErr) {
          console.warn('[Skin Engine] Failed to rebuild bundle after update:', bErr.message);
        }

        sendJson(res, 200, { ok: true, version: newVersion, bundleEvaluated, message: `已成功更新至 v${newVersion}！新特性已实时生效。` });
        setTimeout(() => {
          console.log('[Skin Engine] Update deployed successfully. Exiting to reload sidecar daemon...');
          process.exit(0);
        }, 800);
        return;
      } catch (err) {
        console.error('[Skin Engine] Update apply failed:', err);
        return sendJson(res, 500, { ok: false, error: err.message });
      } finally {
        if (tmpZip && fs.existsSync(tmpZip)) {
          try { fs.unlinkSync(tmpZip); } catch (_) {}
        }
      }
    }

    // ---- Built-in Video Assets (Wallpaper & Boot Video) ----
    for (const [prefix, bucketKey] of [['/api/wallpaper', 'wallpaper'], ['/api/boot-video', 'boot']]) {
      if (pathname === `${prefix}/list` && method === 'GET') {
        try { return sendJson(res, 200, listBucketVideos(bucketKey)); }
        catch (err) { return sendJson(res, 500, { ok: false, error: err.message }); }
      }
      if (pathname === `${prefix}/upload` && method === 'POST') {
        return uploadBucketVideo(req, url, bucketKey, (st, pl) => sendJson(res, st, pl));
      }
      if (pathname === `${prefix}/import` && method === 'POST') {
        try {
          const parsed = await readJsonBody(req);
          const result = importBucketVideo(parsed.sourcePath, bucketKey);
          return sendJson(res, result.status, result.payload);
        } catch (err) {
          return sendJson(res, 500, { ok: false, error: err.message });
        }
      }
      if ((pathname === `${prefix}/delete` && method === 'POST') || (pathname === prefix && method === 'DELETE')) {
        try {
          const parsed = await readJsonBody(req).catch(() => ({}));
          const targetRelPath = parsed.path || url.searchParams.get('path') || '';
          const result = deleteBucketVideo(targetRelPath, bucketKey);
          return sendJson(res, result.status, result.payload);
        } catch (err) {
          return sendJson(res, 500, { ok: false, error: '删除失败: ' + err.message });
        }
      }
    }

    // ---- Built-in Boot Scripts ----
    if (pathname === '/api/boot-script/list' && method === 'GET') {
      try { return sendJson(res, 200, listBootScripts()); }
      catch (err) { return sendJson(res, 500, { ok: false, error: err.message }); }
    }
    if (pathname === '/api/boot-script/upload' && method === 'POST') {
      return uploadBootScript(req, url, (st, pl) => sendJson(res, st, pl));
    }
    if ((pathname === '/api/boot-script/delete' && method === 'POST') || (pathname === '/api/boot-script' && method === 'DELETE')) {
      try {
        const parsed = await readJsonBody(req).catch(() => ({}));
        const targetRelPath = parsed.path || url.searchParams.get('path') || '';
        const result = deleteBootScript(targetRelPath);
        return sendJson(res, result.status, result.payload);
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: '删除失败: ' + err.message });
      }
    }

    // ---- External Wallpaper Library ----
    if (pathname === '/api/wallpaper-library/detect' && method === 'GET') {
      try {
        return sendJson(res, 200, {
          ok: true,
          platform: process.platform,
          candidates: detectLibraryCandidates(),
          configuredPath: getLibraryConfig().libraryPath || ''
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/wallpaper-library/pick-directory' && method === 'POST') {
      try {
        const parsed = await readJsonBody(req).catch(() => ({}));
        const picked = await pickDirectoryNative(parsed.title ? String(parsed.title) : '选择素材库根目录');
        return sendJson(res, 200, { ok: true, path: picked || null, canceled: !picked });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/wallpaper-library/scan' && method === 'GET') {
      const libCfg = getLibraryConfig();
      const rawPath = (url.searchParams.get('path') || libCfg.libraryPath || '').trim().replace(/^["']|["']$/g, '');
      const force = url.searchParams.get('force') === '1' || url.searchParams.get('refresh') === '1';
      const shouldMount = url.searchParams.get('mount') === '1';
      if (!rawPath) return sendJson(res, 400, { ok: false, error: '请提供素材库根目录路径（?path=）或在设置中先完成挂载' });
      try {
        const result = await scanLibrary(rawPath, { force });
        if (!result.ok) return sendJson(res, 400, result);
        let mounted = false;
        if (shouldMount) {
          try {
            persistLibraryConfig(lib => { lib.libraryPath = result.root; lib.autoScan = true; });
            mounted = true;
          } catch (_) {}
        }
        const cfg = readConfig();
        return sendJson(res, 200, {
          ...result,
          mounted,
          authorized: isAuthorizedPath(result.root, cfg),
          wallpapers: result.wallpapers.map(decorateWallpaper),
          libraryPath: getLibraryConfig(cfg).libraryPath || ''
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/wallpaper-library/import-folder' && method === 'POST') {
      try {
        const parsed = await readJsonBody(req).catch(() => ({}));
        const hint = parsed.folderPath || parsed.folder || parsed.id || '';
        if (!hint) return sendJson(res, 400, { ok: false, error: '请提供壁纸目录路径（folderPath）或工坊文件夹 id' });

        const resolvedFolder = resolveFolderByHint(hint, getAuthorizedRoots());
        if (!resolvedFolder) {
          return sendJson(res, 404, { ok: false, error: `未找到壁纸目录：${hint}。请粘贴完整绝对路径，或先挂载所在素材库根目录。` });
        }
        const result = parseWallpaperFolder(resolvedFolder);
        if (!result.ok) return sendJson(res, 400, { ok: false, error: result.error });
        if (result.skipped) {
          const reasonMap = {
            application: '该壁纸为 application（可执行程序）类型，出于安全策略已严格过滤，不予载入。',
            'unknown-type': '无法识别该目录的壁纸类型（缺少 project.json 或有效入口文件）。',
            'missing-media': '该目录内未找到可用的媒体入口或封面素材。'
          };
          return sendJson(res, 200, {
            ok: false,
            filtered: true,
            reason: result.reason,
            error: reasonMap[result.reason] || '该壁纸不受支持，已跳过。',
            wallpaper: result.wallpaper || null
          });
        }
        if (parsed.mount !== false) {
          try {
            persistLibraryConfig(lib => {
              const libPath = lib.libraryPath ? path.resolve(lib.libraryPath) : '';
              if (!libPath || !isSubPath(libPath, path.resolve(resolvedFolder))) {
                lib.mountedFolders.push(path.resolve(resolvedFolder));
              }
            });
          } catch (_) {}
        }
        return sendJson(res, 200, {
          ok: true,
          mounted: parsed.mount !== false,
          authorized: isAuthorizedPath(resolvedFolder),
          wallpaper: decorateWallpaper(result.wallpaper)
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/wallpaper-library/properties' && method === 'GET') {
      try {
        const folder = url.searchParams.get('folder') || '';
        if (!folder) return sendJson(res, 400, { ok: false, error: '缺少 folder 参数' });
        const resolvedFolder = resolveFolderByHint(folder, getAuthorizedRoots());
        if (!resolvedFolder || !fs.existsSync(resolvedFolder)) return sendJson(res, 404, { ok: false, error: '找不到指定的壁纸目录' });
        if (!isAuthorizedPath(resolvedFolder)) return sendJson(res, 403, { ok: false, error: '未授权访问该目录' });
        const result = parseWallpaperFolder(resolvedFolder);
        if (!result.ok) return sendJson(res, 400, { ok: false, error: result.error || '解析壁纸失败' });
        return sendJson(res, 200, {
          ok: true,
          id: result.wallpaper?.id || path.basename(resolvedFolder),
          properties: result.wallpaper?.properties || {},
          hasProperties: !!result.wallpaper?.hasProperties
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/wallpaper-library/preview' && method === 'GET') {
      const folder = url.searchParams.get('folder') || '';
      const file = url.searchParams.get('file') || '';
      if (!folder) return sendJson(res, 400, { ok: false, error: '缺少 folder 参数' });
      if (!isAuthorizedPath(folder)) return sendJson(res, 403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      const target = path.resolve(folder, file || 'preview.jpg');
      if (!isSubPath(folder, target)) return sendJson(res, 403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      serveLocalFile(req, res, target, { cacheControl: 'public, max-age=86400' });
      return;
    }
    if (pathname === '/api/wallpaper-library/scene-poster' && method === 'GET') {
      const folder = url.searchParams.get('folder') || '';
      const refresh = url.searchParams.get('refresh') === '1';
      if (!folder) return sendJson(res, 400, { ok: false, error: '缺少 folder 参数' });
      if (!isAuthorizedPath(folder)) return sendJson(res, 403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });

      if (!refresh) {
        for (const lp of ['scene-poster.png', 'scene-poster.jpg', 'scene-poster.webp']) {
          const fullLp = path.join(folder, lp);
          if (fs.existsSync(fullLp)) {
            try {
              const buf = fs.readFileSync(fullLp);
              const mime = lp.endsWith('.png') ? 'image/png' : lp.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
              res.writeHead(200, { 'Content-Type': mime, 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400', 'X-Poster-Direct': '1' });
              res.end(buf);
              return;
            } catch (_) {}
          }
        }
      }

      const pkgPath = path.resolve(folder, 'scene.pkg');
      if (!isSubPath(path.resolve(folder), pkgPath) || !fs.existsSync(pkgPath)) {
        return sendJson(res, 404, { ok: false, error: '该目录下没有 scene.pkg' });
      }
      try {
        const poster = getScenePoster(pkgPath, { refresh });
        if (!poster || !poster.buffer || !poster.buffer.length) {
          return sendJson(res, 404, { ok: false, error: '无法从 scene.pkg 解析出画面纹理' });
        }
        try {
          const ext = poster.mime === 'image/jpeg' ? '.jpg' : '.png';
          fs.writeFileSync(path.join(folder, `scene-poster${ext}`), poster.buffer);
          const wpId = path.basename(folder).replace(/[^a-zA-Z0-9_\-]/g, '_');
          const cacheDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'cache');
          fs.mkdirSync(cacheDir, { recursive: true });
          fs.writeFileSync(path.join(cacheDir, `poster-${wpId}${ext}`), poster.buffer);
        } catch (_) {}

        res.writeHead(200, {
          'Content-Type': poster.mime || 'image/jpeg',
          'Content-Length': poster.buffer.length,
          'Cache-Control': 'public, max-age=86400',
          'X-Poster-Width': String(poster.width || 0),
          'X-Poster-Height': String(poster.height || 0),
          'X-Poster-Cached': poster.cached ? '1' : '0'
        });
        res.end(poster.buffer);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: 'scene.pkg 解包失败: ' + e.message });
      }
      return;
    }
    if ((pathname === '/api/wallpaper-library/audio' || pathname === '/api/wallpaper-library/file') && method === 'GET') {
      const folder = url.searchParams.get('folder') || '';
      const file = url.searchParams.get('file') || '';
      if (!folder || !file) return sendJson(res, 400, { ok: false, error: '缺少 folder 或 file 参数' });
      if (!isAuthorizedPath(folder)) return sendJson(res, 403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      const target = path.resolve(folder, file);
      if (!isSubPath(folder, target)) return sendJson(res, 403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      serveLocalFile(req, res, target, { cacheControl: 'public, max-age=3600' });
      return;
    }
    if (pathname.startsWith('/api/wallpaper-library/web-proxy/') && (method === 'GET' || method === 'HEAD')) {
      const rest = pathname.slice('/api/wallpaper-library/web-proxy/'.length);
      let folder = url.searchParams.get('folder') || '';
      let relPath = url.searchParams.get('file') || '';
      if (!folder) {
        const slashIdx = rest.indexOf('/');
        const folderToken = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
        const relToken = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
        folder = fromBase64Url(folderToken);
        if (!relPath) {
          try { relPath = decodeURIComponent(relToken); } catch (_) { relPath = relToken; }
        }
      }
      if (!folder) return sendJson(res, 400, { ok: false, error: '缺少素材目录标识' });
      if (!isAuthorizedPath(folder)) return sendJson(res, 403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      const folderAbs = path.resolve(folder);
      const target = relPath ? path.resolve(folderAbs, relPath) : path.join(folderAbs, 'index.html');
      if (!isSubPath(folderAbs, target)) return sendJson(res, 403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      serveLocalFile(req, res, target, { cacheControl: 'public, max-age=600' });
      return;
    }

    // ---- Media Streams, Vendor & Script Serving ----
    if (pathname === '/wallpaper.mp4') {
      const targetVideo = url.searchParams.get('path') || readConfig().features?.dynamicWallpaper?.videoPath;
      return streamVideoFile(req, res, resolveVideoPath(targetVideo, 'wallpaper'));
    }
    if (pathname === '/boot-video.mp4') {
      const targetVideo = url.searchParams.get('path') || readConfig().features?.bootAnimationConfig?.videoPath;
      return streamVideoFile(req, res, resolveVideoPath(targetVideo, 'boot'));
    }
    if (pathname === '/api/video') {
      return streamVideoFile(req, res, resolveVideoPath(url.searchParams.get('path')));
    }
    if (pathname === '/vendor/webwallgl.js' && (method === 'GET' || method === 'HEAD')) {
      const vendorFile = path.join(__dirname, 'vendor', 'webwallgl.js');
      if (!fs.existsSync(vendorFile)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('vendor library not found');
        return;
      }
      serveLocalFile(req, res, vendorFile, { contentType: 'application/javascript; charset=utf-8', cacheControl: 'public, max-age=86400' });
      return;
    }
    if (pathname === '/api/vendor/webwallgl/ensure' && method === 'POST') {
      try {
        return sendJson(res, 200, { ok: true, injectedCount: await ensureWebWallGLOnActiveSessions() });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }
    if (pathname === '/api/script') {
      const resolved = resolveScriptPath(url.searchParams.get('path'));
      if (!fs.existsSync(resolved)) return sendJson(res, 404, { error: 'Script file not found: ' + resolved });
      try {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(fs.readFileSync(resolved, 'utf8'));
      } catch (e) {
        return sendJson(res, 500, { error: e.message });
      }
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[Skin Engine] Unhandled request error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err?.message || 'Internal Server Error' });
      }
    });
  });

  function checkDaemonHealth(port) {
    return new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/api/config`, { timeout: 1500 }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            resolve(Boolean(json && (json.enabled !== undefined || json.features)));
          } catch (_) {
            resolve(res.statusCode >= 200 && res.statusCode < 500);
          }
        });
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    });
  }

  function startServer(targetPort = HTTP_PORT, retries = 5) {
    server.removeAllListeners('error');
    server.removeAllListeners('listening');

    server.once('error', async (e) => {
      if (e.code === 'EADDRINUSE') {
        console.warn(`[Skin Engine] Port ${targetPort} is busy, checking if existing daemon is alive...`);
        if (await checkDaemonHealth(targetPort)) {
          console.log(`[Skin Engine] Verified active daemon running on http://127.0.0.1:${targetPort}.`);
          HTTP_PORT = targetPort;
          try { writeJsonAtomic(SKIN_ENGINE_PORT_FILE, { port: HTTP_PORT, updatedAt: Date.now() }); } catch (_) {}
          return;
        }
        if (retries > 0) {
          console.log(`[Skin Engine] Port ${targetPort} not responding cleanly, retrying in 1s... (${retries} left)`);
          setTimeout(() => startServer(targetPort, retries - 1), 1000);
        } else {
          const fallbackPort = targetPort === 59288 ? 59289 : 0;
          console.warn(`[Skin Engine] Port ${targetPort} unavailable after retries, falling back to ${fallbackPort}...`);
          startServer(fallbackPort, 2);
        }
      } else {
        console.error('[Skin Engine] Server error:', e);
      }
    });

    server.once('listening', () => {
      const addr = server.address();
      HTTP_PORT = typeof addr === 'object' && addr ? addr.port : targetPort;
      console.log(`[Skin Engine] Local media & config server running on http://127.0.0.1:${HTTP_PORT}`);
      try { writeJsonAtomic(SKIN_ENGINE_PORT_FILE, { port: HTTP_PORT, pid: process.pid, updatedAt: Date.now() }); } catch (_) {}
      try { optimizeVideoAssets(); } catch (_) {}
      setTimeout(() => { try { runBootPatchSentinel(HTTP_PORT); } catch (_) {} }, 100);
    });

    try {
      server.listen(targetPort, '127.0.0.1');
    } catch (err) {
      console.error(`[Skin Engine] Failed to listen on port ${targetPort}:`, err);
    }
  }

  function gracefulShutdown(signal) {
    console.log(`[Skin Engine] Received ${signal}, cleanly shutting down...`);
    stopCdpEngine();
    try {
      server.close(() => process.exit(0));
    } catch (_) {
      process.exit(0);
    }
    setTimeout(() => process.exit(0), 1000).unref();
  }

  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGHUP', () => gracefulShutdown('SIGHUP'));

  startServer();
  startCdpEngine(() => HTTP_PORT);
}
