import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn, execSync, execFile } from 'node:child_process';
import {
  parseWallpaperFolder,
  scanLibrary,
  detectLibraryCandidates,
  resolveFolderByHint,
  serveLocalFile,
  isSubPath,
  clearScanCache
} from './wallpaper-library.mjs';
import { getScenePoster } from './scene-pkg.mjs';
import {
  BOOT_PATCH_MARKER as HOST_PATCH_MARKER,
  findOriginalResourcesDir,
  detectAsarPatchState,
  writeJsonAtomic,
  patchWindowsShortcuts,
  syncMacManualReinstallIfNeeded,
  setupMacZeroPatchLauncher,
  pinMacLauncherToDock,
  inspectMacClientSignature,
  normalizeMacLauncherMode,
  spawnDetachedMacLauncherWorker
} from '../../scripts/platform-host.mjs';

// 1. 确保启用原生 WebSocket (Node 20+ --experimental-websocket)
if (typeof WebSocket === 'undefined' && !process.env.__AG_WS_SPAWNED) {
  process.env.__AG_WS_SPAWNED = '1';
  const child = spawn(process.execPath, ['--experimental-websocket', fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: process.env
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('exit', () => child.kill());
} else {


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

// 2. 路径定义
const CONFIG_FILE = path.join(PLUGIN_ROOT, 'config', 'config.json');
const DEFAULT_CONFIG_FILE = path.join(PLUGIN_ROOT, 'config.default.json');
const ASSETS_DIR = path.join(PLUGIN_ROOT, 'assets');
const SCRIPTS_DIR = path.join(ASSETS_DIR, 'scripts');
const VIDEOS_DIR = path.join(ASSETS_DIR, 'videos');
const WALLPAPER_VIDEOS_DIR = path.join(VIDEOS_DIR, 'wallpaper');
const BOOT_VIDEOS_DIR = path.join(VIDEOS_DIR, 'boot');

// ---------------------------------------------------------------------------
// 开机动画补丁（Windows）状态探针：供外观设置实时展示 + 引导一键修复
// 背景：Antigravity 每次自动更新会替换 resources/app.asar，注入其中的开机动效会丢失
// ---------------------------------------------------------------------------
const BOOT_PATCH_MARKER = 'agy-video-boot-host';
const SELF_HEAL_STATE_FILE = path.join(PLUGIN_ROOT, 'state', 'boot-patch.json');
const MAC_SPLASH_STATE_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'launcher-splash-state.json');
const LAUNCHER_WINDOW_INTENT_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'launcher-window-intent.json');
const SKIN_ENGINE_PORT_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'skin-engine-port.json');
let __bootPatchCache = { at: 0, value: null };
let __signatureCache = { at: 0, key: '', value: null };
let __restoreInProgressUntil = 0;
let __lastAppliedWindowIntentToken = '';
let __lastAppliedWindowIntentSeq = 0;

function readActiveLauncherSplashEntry() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  try {
    if (!fs.existsSync(MAC_SPLASH_STATE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
    if (!data || data.ready) return null;
    const ageMs = Date.now() - Number(data.startedAt || 0);
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 60000) return null;
    if (Number.isInteger(data.launcherPid) && data.launcherPid > 0) {
      try { process.kill(data.launcherPid, 0); } catch (_) { return null; }
    }
    return data;
  } catch (_) {
    return null;
  }
}

function readActiveMacLauncherSplashState() {
  const data = readActiveLauncherSplashEntry();
  if (!data || !data.bootHandledByLauncher) return null;
  return data;
}

function markMacLauncherSplashReady() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  try {
    if (!fs.existsSync(MAC_SPLASH_STATE_FILE)) return;
    const data = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
    if (!data || data.ready) return;
    writeJsonAtomic(MAC_SPLASH_STATE_FILE, {
      ...data,
      ready: true,
      readyAt: Date.now()
    });
  } catch (_) {}
}

function readActiveLauncherWindowIntent() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  try {
    if (!fs.existsSync(LAUNCHER_WINDOW_INTENT_FILE)) return null;
    const intent = JSON.parse(fs.readFileSync(LAUNCHER_WINDOW_INTENT_FILE, 'utf8'));
    if (!intent || !Number.isFinite(Number(intent.x)) || !Number.isFinite(Number(intent.y))) return null;
    const ageMs = Date.now() - Number(intent.updatedAt || 0);
    if (Number.isFinite(ageMs) && (ageMs < 0 || ageMs > 60000)) return null;
    if (fs.existsSync(MAC_SPLASH_STATE_FILE)) {
      try {
        const state = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
        if (state && state.launchToken && intent.launchToken && state.launchToken !== intent.launchToken) {
          return null;
        }
      } catch (_) {}
    }
    return {
      launchToken: String(intent.launchToken || ''),
      x: Math.round(Number(intent.x)),
      y: Math.round(Number(intent.y)),
      seq: Number(intent.seq || 0)
    };
  } catch (_) {
    return null;
  }
}

async function applyWindowMoveToSession(send, x, y) {
  if (typeof send !== 'function' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  try {
    await send('Runtime.evaluate', {
      expression: `try { window.moveTo(${Math.round(x)}, ${Math.round(y)}); } catch (_) {}`,
      returnByValue: true
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function applyPendingLauncherWindowIntent(send) {
  const intent = readActiveLauncherWindowIntent();
  if (!intent) return false;
  if (
    intent.launchToken &&
    intent.launchToken === __lastAppliedWindowIntentToken &&
    intent.seq > 0 &&
    intent.seq < __lastAppliedWindowIntentSeq
  ) {
    return false;
  }
  const ok = await applyWindowMoveToSession(send, intent.x, intent.y);
  if (ok) {
    if (intent.launchToken) __lastAppliedWindowIntentToken = intent.launchToken;
    if (intent.seq > 0) __lastAppliedWindowIntentSeq = intent.seq;
  }
  return ok;
}

async function notifyMacLauncherSplashReadyAfterPaint(send, cfg) {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  const entry = readActiveLauncherSplashEntry();
  if (!entry || (!entry.bootHandledByLauncher && !entry.splashMaskOnly)) return;
  await applyPendingLauncherWindowIntent(send);
  if (entry.splashMaskOnly) {
    if (typeof send === 'function') {
      const deadline = Date.now() + 1800;
      while (Date.now() < deadline) {
        try {
          const res = await send('Runtime.evaluate', {
            expression: `Boolean(document.getElementById('agy-boot-overlay') || document.getElementById('agy-macos-anti-flash'))`,
            returnByValue: true
          });
          if (res?.result?.value === true) break;
        } catch (_) {
          break;
        }
        await new Promise(r => setTimeout(r, 80));
      }
    }
    markMacLauncherSplashReady();
    return;
  }
  const needWall = isWallpaperSkinActive(cfg);
  if (needWall && typeof send === 'function') {
    const deadline = Date.now() + 2400;
    while (Date.now() < deadline) {
      try {
        const res = await send('Runtime.evaluate', {
          expression: `(() => {
            const vid = document.getElementById('agy-dynamic-video');
            if (vid) return vid.readyState >= 2;
            if (document.getElementById('agy-dynamic-scene') || document.getElementById('agy-dynamic-iframe')) return true;
            return false;
          })()`,
          returnByValue: true
        });
        if (res?.result?.value === true) break;
      } catch (_) {
        break;
      }
      await new Promise(r => setTimeout(r, 120));
    }
  } else {
    await new Promise(r => setTimeout(r, 150));
  }
  markMacLauncherSplashReady();
}

function invalidateStatusCaches() {
  __bootPatchCache = { at: 0, value: null };
  __signatureCache = { at: 0, key: '', value: null };
}

// 关键：Sidecar 运行在 Electron 宿主中，Electron 会劫持 fs，直接 read 一个 *.asar 文件
// 会被当成「读取 asar 内某个成员」而抛 ENOENT。必须用 original-fs 拿到未劫持的原生 fs。
const nodeRequire = createRequire(import.meta.url);
let rawFs = null;
try { rawFs = nodeRequire('original-fs'); } catch (_) { rawFs = fs; }

function readFileRaw(filePath) {
  try {
    return rawFs.readFileSync(filePath);
  } catch (_) {
    return fs.readFileSync(filePath);
  }
}

function locateAntigravityResources() {
  return findOriginalResourcesDir({ platform: process.platform, home: os.homedir(), env: process.env });
}

let __initialKernelSynced = false;
function ensureKernelInjectionSyncedWithHost(cfgObj) {
  if (__initialKernelSynced || !cfgObj || typeof cfgObj !== 'object') return cfgObj;
  __initialKernelSynced = true;
  if (!cfgObj.features || typeof cfgObj.features !== 'object') cfgObj.features = {};
  const hasUserCfg = fs.existsSync(CONFIG_FILE);
  let rawUserCfg = null;
  if (hasUserCfg) {
    try { rawUserCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (_) {}
  }
  const hasExplicitField = rawUserCfg && rawUserCfg.features && typeof rawUserCfg.features.kernelInjection === 'boolean';
  const resDir = locateAntigravityResources();
  const asarPath = resDir ? path.join(resDir, 'app.asar') : '';
  const { bootMarkerPresent } = detectAsarPatchState(asarPath, readFileRaw);
  const hasBackup = !!(resDir && fs.existsSync(path.join(resDir, 'app.asar.bak')));
  const isCleanOfficialMac = process.platform === 'darwin'
    && !!resDir
    && !bootMarkerPresent
    && !hasBackup
    && getClientSignatureCached(false, resDir)?.status === 'official_valid';
  const isCleanOverwrite = !!resDir && !bootMarkerPresent && !hasBackup && (process.platform !== 'darwin' || isCleanOfficialMac);

  if (!hasExplicitField || (cfgObj.features.kernelInjection === true && isCleanOverwrite)) {
    cfgObj.features.kernelInjection = !!bootMarkerPresent;
    cfgObj.features.macLauncherMode = normalizeMacLauncherMode(cfgObj.features.macLauncherMode);
    writeJsonAtomic(CONFIG_FILE, cfgObj);
    if (!bootMarkerPresent && process.platform === 'win32') {
      try {
        const regScript = path.join(PLUGIN_ROOT, 'scripts', 'register-self-heal.mjs');
        if (fs.existsSync(regScript)) {
          const { nodeBin, env } = resolvePatchNodeAndEnv({ skipKill: true, skipRelaunch: true });
          execFile(nodeBin, [regScript, '--unregister'], { cwd: PLUGIN_ROOT, env, windowsHide: true }, () => {});
        }
      } catch (_) {}
    }
  }
  return cfgObj;
}

function getStatMtimeSafe(filePath) {
  try {
    return String(rawFs.statSync(filePath).mtimeMs || 0);
  } catch (_) {
    try { return String(fs.statSync(filePath).mtimeMs || 0); } catch (__) { return '0'; }
  }
}

function getClientSignatureCached(force = false, resourcesDir = '') {
  if (process.platform !== 'darwin') {
    return { supported: false, platform: process.platform, status: 'unsupported' };
  }
  const dir = resourcesDir || locateAntigravityResources() || '';
  const asarMtime = dir ? getStatMtimeSafe(path.join(dir, 'app.asar')) : '0';
  const codeResMtime = dir ? getStatMtimeSafe(path.resolve(dir, '..', '_CodeSignature', 'CodeResources')) : '0';
  const cacheKey = `${dir}|${asarMtime}|${codeResMtime}`;
  const now = Date.now();
  if (!force && __signatureCache.value && __signatureCache.key === cacheKey && (now - __signatureCache.at < 60000)) {
    return __signatureCache.value;
  }
  const value = inspectMacClientSignature({ verify: true });
  __signatureCache = { at: now, key: cacheKey, value };
  return value;
}

function getBootPatchStatus(force = false) {
  const now = Date.now();
  if (!force && __bootPatchCache.value && now - __bootPatchCache.at < 5000) {
    return __bootPatchCache.value;
  }

  let healState = null;
  try { healState = JSON.parse(fs.readFileSync(SELF_HEAL_STATE_FILE, 'utf8')); } catch (_) {}

  const cfg = readConfig();
  let kernelInjection = cfg?.features?.kernelInjection === true;
  const macLauncherMode = normalizeMacLauncherMode(cfg?.features?.macLauncherMode);

  const resourcesDir = locateAntigravityResources();
  let patched = false;
  let hasRemoteDebugSwitch = false;
  let asarPath = '';
  if (resourcesDir) {
    asarPath = path.join(resourcesDir, 'app.asar');
    const st = detectAsarPatchState(asarPath, readFileRaw);
    patched = st.bootMarkerPresent;
    hasRemoteDebugSwitch = st.hasRemoteDebugSwitch;
  }
  if (patched && !kernelInjection && Date.now() > __restoreInProgressUntil) {
    kernelInjection = true;
    try {
      cfg.features = cfg.features || {};
      cfg.features.kernelInjection = true;
      writeJsonAtomic(CONFIG_FILE, cfg);
    } catch (_) {}
  }
  const hasBackup = !!resourcesDir && fs.existsSync(path.join(resourcesDir, 'app.asar.bak'));
  const clientSignature = getClientSignatureCached(force, resourcesDir);
  const cdpAvailable = fs.existsSync(getDevToolsPortPath());

  // 若用户已覆盖安装官方原版客户端（无注入标记、无备份、且 macOS 为官方原厂签名），自动同步回零改包模式
  if (kernelInjection && resourcesDir && !patched && !hasBackup && (process.platform !== 'darwin' || clientSignature?.status === 'official_valid')) {
    kernelInjection = false;
    try {
      cfg.features = cfg.features || {};
      cfg.features.kernelInjection = false;
      writeJsonAtomic(CONFIG_FILE, cfg);
    } catch (_) {}
  }

  const fullyPatched = patched && (hasRemoteDebugSwitch || cdpAvailable);

  let state = 'not_installed';
  if (resourcesDir) {
    if (kernelInjection) {
      state = fullyPatched ? 'ok' : 'patch_missing';
    } else {
      state = cdpAvailable ? 'ok' : 'cdp_inactive';
    }
  }

  const value = {
    installed: !!resourcesDir,
    patched: fullyPatched,
    bootMarkerPresent: patched,
    hasRemoteDebugSwitch,
    cdpAvailable,
    kernelInjection,
    macLauncherMode,
    mode: kernelInjection ? 'kernel_injection' : 'zero_patch',
    state,
    asarPath,
    hasBackup,
    pending: kernelInjection && !!(healState && healState.pending),
    deferredReason: (healState && healState.deferredReason) || '',
    lastHealAt: (healState && healState.lastHealAt) || '',
    clientSignature
  };
  __bootPatchCache = { at: now, value };
  return value;
}

function getAntigravityClientVersion(resourcesDir) {
  if (!resourcesDir) return '';
  for (const rel of [
    path.join('app.asar', 'package.json'),
    path.join('app', 'package.json'),
    path.join('app.asar', 'product.json'),
    path.join('app', 'product.json')
  ]) {
    try {
      const raw = fs.readFileSync(path.join(resourcesDir, rel), 'utf8');
      const data = JSON.parse(raw);
      if (data && typeof data.version === 'string' && data.version.trim()) {
        return data.version.trim();
      }
    } catch (_) {}
  }
  if (process.platform === 'darwin') {
    try {
      const plistPath = path.resolve(resourcesDir, '..', 'Info.plist');
      if (fs.existsSync(plistPath)) {
        const plist = fs.readFileSync(plistPath, 'utf8');
        const m = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
        if (m && m[1]) return m[1].trim();
      }
    } catch (_) {}
  }
  return '';
}

let __sentinelNotifiedThisSession = false;
function runBootPatchSentinel(httpPort) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const cfg = ensureKernelInjectionSyncedWithHost(readConfig());
  if (process.platform === 'darwin') {
    try { syncMacManualReinstallIfNeeded({ isInsideHost: true }); } catch (_) {}
  }

  const status = getBootPatchStatus(true);
  const kernelInjection = status.kernelInjection === true;
  const currentVersion = getAntigravityClientVersion(locateAntigravityResources());
  const sentinelFile = path.join(PLUGIN_ROOT, 'state', 'patch-sentinel.json');
  let prev = {};
  try {
    if (fs.existsSync(sentinelFile)) prev = JSON.parse(fs.readFileSync(sentinelFile, 'utf8'));
  } catch (_) {}

  const prevVersion = typeof prev.lastClientVersion === 'string' ? prev.lastClientVersion.trim() : '';
  const versionChanged = Boolean(currentVersion && prevVersion && currentVersion !== prevVersion);

  // 零改包模式下：若 Windows 客户端升级重建了快捷方式导致未带参数启动，自动补回 .lnk 参数（绝不碰 app.asar）
  let shortcutsAutoPatched = false;
  if (!kernelInjection && process.platform === 'win32' && !status.cdpAvailable) {
    try {
      const lnkRes = patchWindowsShortcuts({ pluginRoot: PLUGIN_ROOT });
      shortcutsAutoPatched = !!(lnkRes.ok && (lnkRes.updated > 0 || lnkRes.userCreated > 0));
    } catch (_) {}
  }

  const nextState = {
    ...prev,
    state: status.state,
    patched: status.patched,
    cdpAvailable: status.cdpAvailable,
    kernelInjection,
    macLauncherMode: status.macLauncherMode,
    shortcutsAutoPatched,
    lastClientVersion: currentVersion || prevVersion,
    ...(versionChanged ? { noticeDismissed: false } : {}),
    detectedAt: new Date().toISOString()
  };
  try {
    writeJsonAtomic(sentinelFile, nextState);
  } catch (_) {}

  // 硬门控：仅当用户明确开启了内核注入模式、且检测到客户端版本更新覆盖了补丁时，才弹出内核修复提示框
  if (!kernelInjection || !versionChanged) return;

  if (!__sentinelNotifiedThisSession) {
    __sentinelNotifiedThisSession = true;
    const zh = cfg?.features?.chineseLocalization !== false;
    if (process.platform === 'darwin') {
      const msg = zh
        ? `检测到 Antigravity 已更新（${prevVersion} → ${currentVersion}），内核防白闪补丁被覆盖，是否重新合入？`
        : `Antigravity updated (${prevVersion} → ${currentVersion}) and kernel patch was overwritten. Re-apply now?`;
      const btnCancel = zh ? '暂不修复' : 'Later';
      const btnConfirm = zh ? '修复并重新激活' : 'Repair & Reactivate';
      const osa = `
        try
          set r to display dialog "${msg}" with title "Antigravity Skin" buttons {"${btnCancel}", "${btnConfirm}"} default button "${btnConfirm}"
          set b to button returned of r
          if b is "${btnConfirm}" then
            do shell script "curl -s -X POST http://127.0.0.1:${httpPort}/api/patch-boot >/dev/null 2>&1"
          end if
        end try
      `;
      try {
        const child = spawn('osascript', ['-e', osa], { detached: true, stdio: 'ignore' });
        child.unref();
      } catch (_) {}
    } else if (process.platform === 'win32') {
      const title = 'Antigravity Skin';
      const body = zh
        ? `检测到 Antigravity 已更新（${prevVersion} → ${currentVersion}），内核防白闪补丁被覆盖，是否重新合入？`
        : `Antigravity updated (${prevVersion} → ${currentVersion}) and kernel patch was overwritten. Re-apply now?`;
      const ps = `
        Add-Type -AssemblyName System.Windows.Forms;
        $r = [System.Windows.Forms.MessageBox]::Show('${body}', '${title}', 'YesNo', 'Information');
        if ($r -eq 'Yes') { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:${httpPort}/api/patch-boot' | Out-Null }
      `.replace(/\r?\n/g, ' ');
      try {
        const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' });
        child.unref();
      } catch (_) {}
    }
  }
}

function isHostBootOverlayPatched(force = false) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
  return !!getBootPatchStatus(force).patched;
}

// 确保素材目录完备就绪
for (const dir of [SCRIPTS_DIR, VIDEOS_DIR, WALLPAPER_VIDEOS_DIR, BOOT_VIDEOS_DIR]) {
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  }
}

// 自动热重载：当 main.mjs 在磁盘上被更新时，自动退出以触发宿主自动重启生效最新逻辑
try {
  fs.watchFile(__filename, { interval: 1000 }, (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs) {
      console.log('[Skin Engine] main.mjs has been updated on disk. Gracefully exiting to trigger host auto-restart...');
      process.exit(0);
    }
  });
} catch (_) {}

// 活跃 CDP 会话管理集合 (提升至全局作用域供 HTTP 路由与热重载共享访问)
const activeSessions = new Map(); // targetId -> { ws, send, isAttached, checkHealthAndHeal }

function getDevToolsPortPath() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  } else if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appdata, 'Antigravity', 'DevToolsActivePort');
  } else {
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    return path.join(xdgConfig, 'Antigravity', 'DevToolsActivePort');
  }
}

// 3. 配置读写
// 阶段五：媒体铺满策略白名单（与客户端 wallpaper.js 的 FIT_MODES / FIT_POSITIONS 保持一致）
const WALLPAPER_FIT_MODES = new Set(['auto', 'cover', 'contain', 'fill', 'blur']);
const WALLPAPER_FIT_POSITIONS = new Set([
  'center', 'top', 'bottom', 'left', 'right',
  'top left', 'top right', 'bottom left', 'bottom right'
]);

// 默认配置（作为一切旧版本配置的补全基线，确保向后兼容）
function buildDefaultConfig() {
  return {
    enabled: true,
    features: {
      kernelInjection: false,
      macLauncherMode: 'agent',
      bootAnimation: false,
      bootAnimationConfig: {
        type: 'video',
        customCodePath: '',
        videoPath: '',
        wallpaperDir: '',
        previewFile: '',
        // —— 阶段八：开屏独立几何、调色、性能与时序控制 ——
        fit: 'cover',
        fitPosition: 'center',
        brightness: 1.0,
        contrast: 1.0,
        fps: 60,
        renderDpr: 1.0,
        autoEnterDelay: 3
      },
      themeStyles: false,
      chatStyleMode: 'bubble',
      crtScanlines: false,
      chineseLocalization: true,
      dynamicWallpaper: {
        enabled: false,
        sourceType: 'video',
        videoPath: '',
        wallpaperDir: '',
        wallpaperId: '',
        entryFile: '',
        previewFile: '',
        audioFile: '',
        audioEnabled: false,
        title: '',
        brightness: 0.85,
        contrast: 1.05,
        // —— 阶段五/六：媒体铺满策略 ——
        fit: 'cover',
        fitMigrated: true,
        fitPosition: 'center',
        // —— 阶段八：壁纸独立性能与渲染精细控制 ——
        fps: 60,
        renderDpr: 1.0,
        sceneRenderer: 'dynamic',
        sceneScripts: true,
        wallpaperUserProperties: {}
      },
      externalWallpaperLibrary: {
        wallpaperEnabled: false,
        bootEnabled: false,
        libraryPath: '',
        autoScan: true,
        mountedFolders: []
      },
      dashboard: {
        enabled: true,
        inlineEnabled: true
      }
    }
  };
}

// 深合并：仅补齐缺失字段，绝不覆盖用户已有配置
function normalizeConfig(raw) {
  const base = buildDefaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base, ...raw };
  out.features = { ...base.features, ...(raw.features || {}) };
  out.features.dynamicWallpaper = {
    ...base.features.dynamicWallpaper,
    ...(raw.features?.dynamicWallpaper || {}),
    sceneScripts: true, // 子模块四：SceneScript 脚本引擎全面默认受控激活
    wallpaperUserProperties: {
      ...(base.features.dynamicWallpaper.wallpaperUserProperties || {}),
      ...(raw.features?.dynamicWallpaper?.wallpaperUserProperties || {})
    }
  };
  out.features.bootAnimationConfig = { ...base.features.bootAnimationConfig, ...(raw.features?.bootAnimationConfig || {}) };
  const lib = raw.features?.externalWallpaperLibrary || {};
  out.features.externalWallpaperLibrary = {
    ...base.features.externalWallpaperLibrary,
    ...lib,
    mountedFolders: Array.isArray(lib.mountedFolders) ? lib.mountedFolders.filter(Boolean) : []
  };
  const dash = raw.features?.dashboard || {};
  out.features.dashboard = {
    enabled: dash.enabled !== false,
    inlineEnabled: dash.inlineEnabled !== false
  };
  out.features.kernelInjection = out.features.kernelInjection === true;
  out.features.macLauncherMode = normalizeMacLauncherMode(out.features.macLauncherMode);
  // 路径归一化：容忍用户手填 E:////foo 或正反斜杠混写
  try {
    const libCfg = out.features.externalWallpaperLibrary;
    if (libCfg.libraryPath) {
      libCfg.libraryPath = path.resolve(String(libCfg.libraryPath).trim().replace(/^["']|["']$/g, ''));
    }
    libCfg.mountedFolders = libCfg.mountedFolders.map(p => {
      try { return path.resolve(String(p).trim()); } catch (_) { return p; }
    });
  } catch (_) {}

  // 双开关迁移：旧版单开关 enabled → 壁纸/开屏同时开启；新字段存在时以新字段为准
  try {
    const libCfg = out.features.externalWallpaperLibrary;
    const hasNewSwitches = lib.wallpaperEnabled !== undefined || lib.bootEnabled !== undefined;
    const legacyEnabled = lib.enabled === true;
    libCfg.wallpaperEnabled = hasNewSwitches ? lib.wallpaperEnabled === true : legacyEnabled;
    libCfg.bootEnabled = hasNewSwitches ? lib.bootEnabled === true : legacyEnabled;
    delete libCfg.enabled;
  } catch (_) {}
  // 旧配置兼容：仅有 videoPath 时自动推导 sourceType
  const dw = out.features.dynamicWallpaper;
  if (!dw.sourceType) {
    dw.sourceType = dw.wallpaperDir ? 'scene' : 'video';
  }
  // 阶段五：铺满策略枚举白名单，非法值静默回退默认（旧配置无这两个字段时即自动补齐）
  // 归一化口径与客户端 wallpaper.js 的 normalizeFitMode / normalizeFitPosition 保持一致：
  // 容忍大小写、首尾空格与多空格（用户手改 config.json 时写 " Cover " 也应生效）
  // 铺满策略默认收敛至 cover；未配置或旧默认 auto 统一收敛为 cover
  const fitRaw = typeof dw.fit === 'string' ? dw.fit.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  dw.fit = (fitRaw && fitRaw !== 'auto' && WALLPAPER_FIT_MODES.has(fitRaw)) ? fitRaw : 'cover';
  dw.fitMigrated = true;
  const posRaw = typeof dw.fitPosition === 'string' ? dw.fitPosition.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  dw.fitPosition = WALLPAPER_FIT_POSITIONS.has(posRaw) ? posRaw : 'center';

  // 阶段八：剔除阶段七粗粒度复合档位，针对旧配置的 'eco' 档位做无损拆解迁移
  const rawDw = raw.features?.dynamicWallpaper || {};
  if (rawDw.sceneRenderer === 'eco') {
    dw.sceneRenderer = 'dynamic';
    if (rawDw.fps === undefined) dw.fps = 30;
    if (rawDw.renderDpr === undefined) dw.renderDpr = 0.75;
  } else if (dw.sceneRenderer === 'static') {
    dw.sceneRenderer = 'static';
  } else {
    dw.sceneRenderer = 'dynamic';
  }
  dw.fps = Number.isFinite(dw.fps) ? Math.max(0, Math.round(dw.fps)) : 60;
  dw.renderDpr = Number.isFinite(dw.renderDpr) ? Math.max(0.5, Math.min(2.0, dw.renderDpr)) : 1.0;
  dw.sceneScripts = dw.sceneScripts === true;

  // 阶段八：开屏动效独立参数校验与 clamp
  const boot = out.features.bootAnimationConfig || {};
  boot.fit = (boot.fit && typeof boot.fit === 'string') ? boot.fit : 'cover';
  boot.fitPosition = (boot.fitPosition && typeof boot.fitPosition === 'string') ? boot.fitPosition : 'center';
  boot.brightness = Number.isFinite(boot.brightness) ? Math.max(0.2, Math.min(1.5, boot.brightness)) : 1.0;
  boot.contrast = Number.isFinite(boot.contrast) ? Math.max(0.5, Math.min(1.5, boot.contrast)) : 1.0;
  boot.fps = Number.isFinite(boot.fps) ? Math.max(0, Math.round(boot.fps)) : 60;
  boot.renderDpr = Number.isFinite(boot.renderDpr) ? Math.max(0.5, Math.min(2.0, boot.renderDpr)) : 1.0;
  boot.autoEnterDelay = Number.isFinite(boot.autoEnterDelay)
    ? Math.min(10, Math.max(0, Math.round(boot.autoEnterDelay)))
    : 3;

  return out;
}

function readConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return normalizeConfig(JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
    }
    const globalUserCfg = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'config', 'config.json');
    if (fs.existsSync(globalUserCfg)) {
      return normalizeConfig(JSON.parse(fs.readFileSync(globalUserCfg, 'utf8')));
    }
    if (fs.existsSync(DEFAULT_CONFIG_FILE)) {
      return normalizeConfig(JSON.parse(fs.readFileSync(DEFAULT_CONFIG_FILE, 'utf8')));
    }
  } catch (e) {
    console.error('[Skin Engine] Failed to read config:', e);
  }
  return buildDefaultConfig();
}

function writeConfig(newConfig) {
  try {
    writeJsonAtomic(CONFIG_FILE, newConfig);
    return true;
  } catch (e) {
    console.error('[Skin Engine] Failed to write config:', e);
    return false;
  }
}

// 4. 本地 HTTP 服务（分块视频流 + 配置接口）
let currentVideoPath = '';
let HTTP_PORT = process.env.AGY_SKIN_PORT ? parseInt(process.env.AGY_SKIN_PORT, 10) : 59288;

function resolveVideoPath(videoPath, preferredSubdir = '') {
  if (!videoPath) {
    return null;
  }
  // 1. 绝对路径且存在
  if (path.isAbsolute(videoPath)) {
    if (fs.existsSync(videoPath)) return videoPath;
  } else {
    // 2. 相对插件根目录路径（如 assets/videos/wallpaper/xxx.mp4 或 assets/videos/boot/xxx.mp4）
    const rel = path.resolve(PLUGIN_ROOT, videoPath);
    if (fs.existsSync(rel)) return rel;

    const baseName = path.basename(videoPath);
    // 3. 优先在指定的专属子目录中查找
    if (preferredSubdir) {
      const inPref = path.join(VIDEOS_DIR, preferredSubdir, baseName);
      if (fs.existsSync(inPref)) return inPref;
    }
    // 4. 在壁纸目录、开机视频目录或根素材目录查找同名素材
    const inWall = path.join(WALLPAPER_VIDEOS_DIR, baseName);
    if (fs.existsSync(inWall)) return inWall;
    const inBoot = path.join(BOOT_VIDEOS_DIR, baseName);
    if (fs.existsSync(inBoot)) return inBoot;
    const inAssets = path.join(VIDEOS_DIR, baseName);
    if (fs.existsSync(inAssets)) return inAssets;
  }
  return null;
}

function resolveScriptPath(scriptPath) {
  if (!scriptPath) {
    return path.join(SCRIPTS_DIR, 'default-boot.js');
  }
  // 1. 绝对路径且存在
  if (path.isAbsolute(scriptPath)) {
    if (fs.existsSync(scriptPath)) return scriptPath;
  } else {
    // 2. 相对插件根目录路径（如 assets/scripts/xxx.js）
    const rel = path.resolve(PLUGIN_ROOT, scriptPath);
    if (fs.existsSync(rel)) return rel;

    // 3. 如果是纯文件名或简写路径，优先在 assets/scripts/ 中查找同名素材
    const baseName = path.basename(scriptPath);
    const inScripts = path.join(SCRIPTS_DIR, baseName);
    if (fs.existsSync(inScripts)) return inScripts;
  }
  return path.join(SCRIPTS_DIR, 'default-boot.js');
}

function resolvePatchNodeAndEnv({ skipKill = false, skipRelaunch = false } = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  delete cleanEnv.ELECTRON_NO_ASAR;
  delete cleanEnv.NODE_OPTIONS;
  delete cleanEnv.NODE_ENV;
  delete cleanEnv.ATOM_SHELL_INTERNAL_RUN_AS_NODE;
  delete cleanEnv.ANTIGRAVITY_LS_ADDRESS;
  delete cleanEnv.ANTIGRAVITY_CSRF_TOKEN;
  delete cleanEnv.SKIP_KILL;
  delete cleanEnv.SKIP_RELAUNCH;

  if (skipKill) cleanEnv.SKIP_KILL = '1';
  if (skipRelaunch) cleanEnv.SKIP_RELAUNCH = '1';

  const home = os.homedir();
  const extraPaths = [];
  if (process.platform === 'darwin') {
    extraPaths.push('/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(home, '.local', 'bin'));
    try {
      const nvmDir = path.join(home, '.nvm', 'versions', 'node');
      if (fs.existsSync(nvmDir)) {
        const versions = fs.readdirSync(nvmDir).sort().reverse();
        for (const v of versions) {
          const binDir = path.join(nvmDir, v, 'bin');
          if (fs.existsSync(binDir)) extraPaths.push(binDir);
        }
      }
    } catch (_) {}
    extraPaths.push(path.join(home, '.volta', 'bin'), path.join(home, '.fnm', 'current', 'bin'));
  }

  const currentPathParts = String(cleanEnv.PATH || '').split(path.delimiter).filter(Boolean);
  const mergedPath = Array.from(new Set([...extraPaths, ...currentPathParts])).join(path.delimiter);
  if (mergedPath) cleanEnv.PATH = mergedPath;

  const execName = process.platform === 'win32' ? 'node.exe' : 'node';
  let nodeBin = '';
  for (const dir of mergedPath.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, execName);
    try {
      if (fs.existsSync(candidate)) {
        nodeBin = candidate;
        break;
      }
    } catch (_) {}
  }

  if (!nodeBin) {
    nodeBin = process.execPath || 'node';
    if (nodeBin !== 'node' && !path.basename(nodeBin).toLowerCase().startsWith('node')) {
      cleanEnv.ELECTRON_RUN_AS_NODE = '1';
    }
  }

  return { nodeBin, env: cleanEnv };
}

// 自动检测并无损前置 MP4 moov atom（实现 Web 极速秒开，无需等待全量缓冲）
function ensureFastStart(filePath) {
  if (!filePath || !fs.existsSync(filePath) || !filePath.toLowerCase().endsWith('.mp4')) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.statSync(filePath);
    let pos = 0;
    const buf = Buffer.alloc(8);
    let moovBeforeMdat = false;
    let foundMdat = false;

    while (pos < stat.size) {
      const bytesRead = fs.readSync(fd, buf, 0, 8, pos);
      if (bytesRead < 8) break;
      const size = buf.readUInt32BE(0);
      const type = buf.toString('ascii', 4, 8);
      if (type === 'moov') {
        if (!foundMdat) moovBeforeMdat = true;
        break;
      }
      if (type === 'mdat') {
        foundMdat = true;
      }
      if (size === 0 || size === 1) break;
      pos += size;
    }
    fs.closeSync(fd);

    if (moovBeforeMdat) {
      return true;
    }

    // 尝试调用 ffmpeg 进行零转码无损 faststart 封装优化 (耗时仅 10~50ms)
    const tmpOut = filePath + '.faststart.tmp.mp4';
    execSync(`ffmpeg -v error -i "${filePath}" -c copy -movflags +faststart "${tmpOut}" -y`, { timeout: 30000 });
    if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0) {
      fs.unlinkSync(filePath);
      fs.renameSync(tmpOut, filePath);
      console.log(`[Skin Engine] FastStart optimized: ${path.basename(filePath)}`);
      return true;
    }
  } catch (e) {
    // 若系统无 ffmpeg 或优化失败，静默保持原样
  }
  return false;
}

function listVideosFromDir(dirPath, relPrefix) {
  if (!fs.existsSync(dirPath)) {
    try { fs.mkdirSync(dirPath, { recursive: true }); } catch (_) {}
    return [];
  }
  const files = fs.readdirSync(dirPath);
  const validExts = ['.mp4', '.webm', '.mov', '.mkv'];
  const list = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (validExts.includes(ext)) {
      const fullPath = path.join(dirPath, file);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile()) {
          list.push({
            name: file,
            displayName: `🎬 ${file}`,
            relPath: `${relPrefix}/${file}`,
            size: stat.size,
            isDefault: false
          });
        }
      } catch (_) {}
    }
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

function optimizeVideoAssets() {
  try {
    for (const dir of [WALLPAPER_VIDEOS_DIR, BOOT_VIDEOS_DIR, VIDEOS_DIR]) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const f of files) {
        if (f.toLowerCase().endsWith('.mp4')) {
          ensureFastStart(path.join(dir, f));
        }
      }
    }
  } catch (_) {}
}

// ==========================================
// 插件在线热更新系统 (Cross-Platform In-App Hot Update Engine)
// ==========================================
const GITHUB_REPO = 'MrcolorH/antigravity-skin';

function getLocalPluginVersion() {
  try {
    const p = path.join(PLUGIN_ROOT, 'plugin.json');
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      return data.version || '0.0.1';
    }
  } catch (_) {}
  return '0.0.1';
}

function compareSemver(v1, v2) {
  const p1 = (v1 || '').replace(/^[^\d]*/, '').split('.').map(n => parseInt(n, 10) || 0);
  const p2 = (v2 || '').replace(/^[^\d]*/, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(p1.length, p2.length);
  for (let i = 0; i < len; i++) {
    const a = p1[i] || 0;
    const b = p2[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

// 检查 GitHub 最新 Release（带国内加速节点与 Fallback）
async function checkPluginUpdate() {
  const currentVersion = getLocalPluginVersion();
  let latestInfo = null;

  // 1. 首选：GitHub Releases 官方开放 API
  const ghApiUrls = [
    `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    `https://gh-api.pwrpkg.workers.dev/repos/${GITHUB_REPO}/releases/latest`
  ];

  for (const apiUrl of ghApiUrls) {
    try {
      const res = await fetch(apiUrl, {
        signal: AbortSignal.timeout(6000),
        headers: {
          'User-Agent': 'Antigravity-Skin-Updater',
          'Accept': 'application/vnd.github.v3+json'
        }
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.tag_name) {
          const latestTag = data.tag_name.replace(/^[^\d]*/, '');
          const assetZip = data.assets && Array.isArray(data.assets)
            ? data.assets.find(a => a.name && a.name.endsWith('.zip'))
            : null;
          const downloadUrl = assetZip
            ? assetZip.browser_download_url
            : `https://github.com/${GITHUB_REPO}/releases/download/${data.tag_name}/antigravity-skin.zip`;

          latestInfo = {
            currentVersion,
            latestVersion: latestTag,
            hasUpdate: compareSemver(latestTag, currentVersion) > 0,
            name: data.name || `v${latestTag}`,
            changelog: data.body || '无更新说明',
            publishedAt: data.published_at || new Date().toISOString(),
            downloadUrl
          };
          break;
        }
      }
    } catch (_) {}
  }

  // 2. 备用兜底：若 API 受到 403 频控或直连超时，直接请求 GitHub 官方 Raw 源上的 plugin.json
  if (!latestInfo) {
    const rawUrls = [
      `https://raw.githubusercontent.com/${GITHUB_REPO}/main/plugin.json`
    ];
    for (const rawUrl of rawUrls) {
      try {
        const res = await fetch(rawUrl, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const rawData = await res.json();
          if (rawData && rawData.version) {
            const rawVer = rawData.version;
            latestInfo = {
              currentVersion,
              latestVersion: rawVer,
              hasUpdate: compareSemver(rawVer, currentVersion) > 0,
              name: `v${rawVer}`,
              changelog: rawData.description || '常规功能优化与性能提升',
              publishedAt: new Date().toISOString(),
              downloadUrl: `https://github.com/${GITHUB_REPO}/releases/latest/download/antigravity-skin.zip`
            };
            break;
          }
        }
      } catch (_) {}
    }
  }

  if (!latestInfo) {
    throw new Error('无法连接到更新服务器，请检查网络连接后重试。');
  }

  return latestInfo;
}

function isTrustedUpdateEntryUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return u.protocol === 'https:' &&
      u.hostname.toLowerCase() === 'github.com' &&
      u.pathname.startsWith(`/${GITHUB_REPO}/`);
  } catch (_) {
    return false;
  }
}

function isTrustedUpdateRedirectUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'github.com' || host.endsWith('.githubusercontent.com');
  } catch (_) {
    return false;
  }
}

// 下载更新包（仅使用 GitHub 官方源并校验跳转域，避免第三方镜像站劫持风险）
async function downloadUpdateZip(rawDownloadUrl, destZipPath) {
  if (!isTrustedUpdateEntryUrl(rawDownloadUrl)) {
    throw new Error('拒绝非 GitHub 官方仓库的更新包下载地址');
  }

  let currentUrl = String(rawDownloadUrl).trim();
  const maxRedirects = 5;
  let lastError = null;

  try {
    for (let step = 0; step <= maxRedirects; step++) {
      console.log(`[Skin Engine] Attempting to download update from: ${currentUrl}`);
      const res = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(45000),
        headers: { 'User-Agent': 'Antigravity-Skin-Updater' }
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`HTTP ${res.status} 缺少重定向目标`);
        const nextUrl = new URL(loc, currentUrl).toString();
        if (!isTrustedUpdateRedirectUrl(nextUrl)) {
          throw new Error(`拒绝跳转到非官方域名: ${nextUrl}`);
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024) throw new Error('下载文件大小异常');
      fs.writeFileSync(destZipPath, buf);
      console.log(`[Skin Engine] Download succeeded: ${(buf.length / 1024).toFixed(1)} KB`);
      return;
    }
    throw new Error('更新包下载重定向次数过多');
  } catch (err) {
    lastError = err;
    console.warn(`[Skin Engine] Download attempt failed: ${currentUrl} ->`, err.message);
  }
  throw new Error(`下载更新安装包失败：${lastError?.message || '网络连接超时'}`);
}

// 解压并安全部署
async function extractAndDeploy(zipFilePath) {
  const tempExtractDir = path.join(os.tmpdir(), `agy-skin-update-${Date.now()}`);
  if (!fs.existsSync(tempExtractDir)) {
    fs.mkdirSync(tempExtractDir, { recursive: true });
  }

  try {
    // 1. 系统原生极速解压 (跨平台支持：Windows 10/11 & macOS & Linux 均内置 bsdtar / tar，秒级完成)
    let extracted = false;
    try {
      execSync(`tar -xf "${zipFilePath}" -C "${tempExtractDir}"`, { timeout: 30000, stdio: 'pipe' });
      extracted = true;
    } catch (tarErr) {
      console.warn('[Skin Engine] tar extraction failed, falling back to powershell / unzip:', tarErr.message);
    }

    if (!extracted) {
      if (process.platform === 'win32') {
        execSync(`powershell -NoProfile -Command "Expand-Archive -Path '${zipFilePath}' -DestinationPath '${tempExtractDir}' -Force"`, { timeout: 45000, stdio: 'pipe' });
      } else {
        execSync(`unzip -o -q "${zipFilePath}" -d "${tempExtractDir}"`, { timeout: 30000, stdio: 'pipe' });
      }
    }

    // 2. 定位解压出的项目根目录（判断是否有外层文件夹包装）
    let sourceRoot = tempExtractDir;
    if (!fs.existsSync(path.join(sourceRoot, 'plugin.json'))) {
      const entries = fs.readdirSync(tempExtractDir, { withFileTypes: true });
      const sub = entries.find(e => e.isDirectory() && fs.existsSync(path.join(tempExtractDir, e.name, 'plugin.json')));
      if (sub) {
        sourceRoot = path.join(tempExtractDir, sub.name);
      }
    }

    if (!fs.existsSync(path.join(sourceRoot, 'plugin.json'))) {
      throw new Error('解压后的安装包中未找到 plugin.json，安装包结构异常');
    }

    // 3. 白名单安全覆盖（严格保护用户的 config.json 与已有音视频素材）
    const copyDirs = ['client', 'sidecars', 'scripts'];
    for (const dir of copyDirs) {
      const src = path.join(sourceRoot, dir);
      const dest = path.join(PLUGIN_ROOT, dir);
      if (fs.existsSync(src)) {
        fs.cpSync(src, dest, { recursive: true, force: true });
      }
    }

    // 增量合入素材脚本（如新的开机动效预设），但绝不覆盖或删除用户自定义脚本
    const srcScriptsDir = path.join(sourceRoot, 'assets', 'scripts');
    const destScriptsDir = path.join(PLUGIN_ROOT, 'assets', 'scripts');
    if (fs.existsSync(srcScriptsDir)) {
      if (!fs.existsSync(destScriptsDir)) fs.mkdirSync(destScriptsDir, { recursive: true });
      const scriptFiles = fs.readdirSync(srcScriptsDir);
      for (const sf of scriptFiles) {
        const srcFile = path.join(srcScriptsDir, sf);
        const destFile = path.join(destScriptsDir, sf);
        if (fs.statSync(srcFile).isFile()) {
          fs.copyFileSync(srcFile, destFile);
        }
      }
    }

    // 复制白名单元文件（补全 self-heal.bat / provisionSplash.js / CHANGELOG.md，并校验路径不逃逸）
    const safeFiles = [
      'plugin.json', 'package.json', 'config.default.json', 'README.md', 'CHANGELOG.md',
      'loadingOverlay.js', 'provisionSplash.js',
      'install.bat', 'uninstall.bat', 'install.ps1', 'uninstall.ps1',
      'install.sh', 'uninstall.sh', 'patch-loading.bat', 'restore-loading.bat', 'self-heal.bat'
    ];
    for (const f of safeFiles) {
      const src = path.resolve(sourceRoot, f);
      const dest = path.resolve(PLUGIN_ROOT, f);
      if (!isSubPath(sourceRoot, src) || !isSubPath(PLUGIN_ROOT, dest)) continue;
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
      }
    }

    console.log('[Skin Engine] Core plugin files successfully updated on disk.');

    // 4. 硬门控：仅当用户明确开启了内核注入模式（features.kernelInjection === true）时，才在热更新后同步内核补丁
    if (readConfig()?.features?.kernelInjection === true) {
      try {
        const patchScript = path.join(PLUGIN_ROOT, 'scripts', 'patch-boot-overlay.mjs');
        if (fs.existsSync(patchScript)) {
          const { nodeBin, env } = resolvePatchNodeAndEnv({ skipKill: true, skipRelaunch: true });
          execSync(`"${nodeBin}" "${patchScript}"`, {
            cwd: PLUGIN_ROOT,
            env,
            stdio: 'ignore'
          });
          console.log('[Skin Engine] Auto-applied boot patch during online update.');
        }
      } catch (patchErr) {
        console.warn('[Skin Engine] Failed to auto-apply boot patch after update:', patchErr.message);
      }
    }
  } finally {
    // 清理临时解压目录
    try { fs.rmSync(tempExtractDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// ==========================================
// 外部 Wallpaper 素材库：权限白名单与 URL 装饰
// ==========================================
function getLibraryConfig() {
  const cfg = readConfig();
  return cfg.features?.externalWallpaperLibrary || { libraryPath: '', autoScan: true, mountedFolders: [] };
}

// 已授权的可读取根目录：库根目录 + 已挂载的单壁纸目录 + 当前动态壁纸目录（杜绝冷启动初期素材库未完成全盘扫描前 403）
function getAuthorizedRoots() {
  const lib = getLibraryConfig();
  const roots = [];
  if (lib.libraryPath) roots.push(path.resolve(lib.libraryPath));
  for (const p of (Array.isArray(lib.mountedFolders) ? lib.mountedFolders : [])) {
    if (p) roots.push(path.resolve(p));
  }
  try {
    const cfg = readConfig();
    const currentWallpaperDir = cfg.features?.dynamicWallpaper?.wallpaperDir;
    if (currentWallpaperDir) {
      roots.push(path.resolve(currentWallpaperDir));
    }
  } catch (_) {}
  return roots;
}

function isAuthorizedPath(target) {
  if (!target) return false;
  const abs = path.resolve(target);
  return getAuthorizedRoots().some(root => isSubPath(root, abs));
}

function toBase64Url(str) {
  return Buffer.from(String(str), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(str) {
  try {
    return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch (_) {
    return '';
  }
}

// 呼出系统原生目录选择对话框（桌面系统原生窗口，避免浏览器上传控件）
function pickDirectoryNative(title = '选择素材库根目录') {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const psScript = `
        Add-Type -AssemblyName System.Windows.Forms
        $f = New-Object System.Windows.Forms.FolderBrowserDialog
        $f.Description = '${String(title || '选择素材库根目录').replace(/'/g, "''")}'
        $f.ShowNewFolderButton = $false
        if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
          [Console]::Out.Write($f.SelectedPath)
        }
      `.trim();
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript], { timeout: 120000 }, (err, stdout) => {
        if (err || !stdout) resolve(null);
        else resolve(stdout.trim());
      });
    } else if (process.platform === 'darwin') {
      const osaScript = `POSIX path of (choose folder with prompt "${String(title || '选择素材库根目录').replace(/"/g, '\\"')}")`;
      execFile('osascript', ['-e', osaScript], { timeout: 120000 }, (err, stdout) => {
        if (err || !stdout) resolve(null);
        else resolve(stdout.trim());
      });
    } else {
      resolve(null);
    }
  });
}

// 为壁纸补充可直接使用的前端 URL（客户端无需自行拼接与转义）
function decorateWallpaper(w) {
  if (!w) return w;
  const enc = encodeURIComponent;
  const folder = w.folderPath || '';
  return {
    ...w,
    previewUrl: w.previewFile
      ? `/api/wallpaper-library/preview?folder=${enc(folder)}&file=${enc(w.previewFile)}`
      : '',
    // 场景壁纸的真实画面（从 scene.pkg 解包，原生分辨率）；前端优先用它，失败再回落缩略图
    posterUrl: w.type === 'scene'
      ? `/api/wallpaper-library/scene-poster?folder=${enc(folder)}`
      : '',
    audioUrl: w.audioFile
      ? `/api/wallpaper-library/audio?folder=${enc(folder)}&file=${enc(w.audioFile)}`
      : '',
    fileUrl: w.entryFile
      ? `/api/wallpaper-library/file?folder=${enc(folder)}&file=${enc(w.entryFile)}`
      : '',
    streamUrl: (w.type === 'video' && w.entryFile)
      ? `/api/video?path=${enc(path.join(folder, w.entryFile))}`
      : '',
    webUrl: (w.type === 'web' && w.entryFile)
      ? `/api/wallpaper-library/web-proxy/${toBase64Url(folder)}/${String(w.entryFile).split('/').map(enc).join('/')}`
      : ''
  };
}

function persistLibraryConfig(mutator) {
  const cfg = readConfig();
  if (!cfg.features) cfg.features = {};
  const lib = cfg.features.externalWallpaperLibrary || {};
  lib.mountedFolders = Array.isArray(lib.mountedFolders) ? lib.mountedFolders : [];
  mutator(lib, cfg);
  // 去重 + 去掉被库根目录覆盖的冗余条目
  const seen = new Set();
  lib.mountedFolders = lib.mountedFolders.filter(p => {
    if (!p) return false;
    const abs = path.resolve(p);
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (seen.has(key)) return false;
    seen.add(key);
    if (lib.libraryPath && isSubPath(lib.libraryPath, abs)) return false;
    return true;
  });
  cfg.features.externalWallpaperLibrary = lib;
  writeConfig(cfg);
  return cfg;
}

/** Determine whether current config requires bundling the heavy WebWallGL shader runtime. */
function shouldInlineWebWallGL(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  if (f.themeStyles === false) return false;
  const dw = f.dynamicWallpaper || {};
  const dwSource = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
  const needsSceneDw = dw.enabled === true && dwSource === 'scene' && !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
  const needsSceneBoot = !!(f.bootAnimation && f.bootAnimationConfig && (f.bootAnimationConfig.type === 'scene' || f.bootAnimationConfig.mode === 'scene'));
  return needsSceneDw || needsSceneBoot;
}

function hasValidWallpaperSource(dw) {
  if (!dw || typeof dw !== 'object') return false;
  const sourceType = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
  if (sourceType === 'video') {
    return !!(dw.videoPath && String(dw.videoPath).trim());
  }
  return !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
}

function isWallpaperSkinActive(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  if (f.themeStyles === false) return false;
  const dw = f.dynamicWallpaper || {};
  return dw.enabled === true && hasValidWallpaperSource(dw);
}

function isBootActiveEffective(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  return f.themeStyles !== false && f.bootAnimation === true;
}

/** Fast non-cryptographic hash tag (length + FNV-1a) for bundle deduplication. */
function computeBundleHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${input.length}:${(hash >>> 0).toString(36)}`;
}

/** Inject webwallgl.js over CDP into open sessions missing window.WebWallGL and refresh preload scripts. */
async function ensureWebWallGLOnActiveSessions() {
  const vendorFile = path.join(PLUGIN_ROOT, 'sidecars', 'skin-engine', 'vendor', 'webwallgl.js');
  if (!fs.existsSync(vendorFile)) return 0;
  let webwallglCode = '';
  try {
    webwallglCode = fs.readFileSync(vendorFile, 'utf8');
  } catch (err) {
    console.warn('[Skin Engine] Failed to read webwallgl.js for on-demand injection:', err.message);
    return 0;
  }
  if (!webwallglCode) return 0;

  let injectedCount = 0;
  for (const session of activeSessions.values()) {
    if (!session || !session.ws || session.ws.readyState !== WebSocket.OPEN) continue;
    try {
      const checkRes = await session.send('Runtime.evaluate', {
        expression: '!!(window.WebWallGL && typeof window.WebWallGL.mount === "function")',
        returnByValue: true
      });
      if (!checkRes?.result?.value) {
        await session.send('Runtime.evaluate', {
          expression: webwallglCode,
          returnByValue: false
        });
        injectedCount++;
      }
      if (typeof session.refreshNewDocScript === 'function') {
        await session.refreshNewDocScript();
      }
    } catch (err) {
      console.warn('[Skin Engine] Failed on-demand webwallgl injection:', err.message);
    }
  }
  return injectedCount;
}

function isAllowedCorsOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (origin === 'null') return true;
  if (origin.startsWith('vscode-file://')) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
}

const server = http.createServer((req, res) => {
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

  // CORS & Chromium Private Network Access (PNA)
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Max-Age', '86400');
    res.writeHead(204);
    res.end();
    return;
  }

  // API: 健康检查（用于端口自检与保活探活）
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, app: 'antigravity-skin', port: HTTP_PORT, uptime: process.uptime() }));
    return;
  }

  // API: 获取配置
  if (url.pathname === '/api/config' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(readConfig()));
    return;
  }

  // 自动提取并持久化场景原画大图，确保主进程冷启动时无需拉起 sidecar 即可秒级展示所选壁纸原图
  function ensureScenePoster(folder, forceRefresh = false) {
    if (!folder || typeof folder !== 'string') return;
    try {
      const localPosters = ['scene-poster.jpg', 'scene-poster.png', 'scene-poster.webp'];
      if (!forceRefresh) {
        for (const lp of localPosters) {
          if (fs.existsSync(path.join(folder, lp))) return;
        }
      }
      const wpId = path.basename(folder).replace(/[^a-zA-Z0-9_\-]/g, '_');
      const cacheDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'cache');
      if (!forceRefresh) {
        for (const ext of ['.jpg', '.png', '.webp']) {
          if (fs.existsSync(path.join(cacheDir, `poster-${wpId}${ext}`))) return;
        }
      }
      const pkgPath = path.resolve(folder, 'scene.pkg');
      if (!fs.existsSync(pkgPath)) return;
      const poster = getScenePoster(pkgPath, { refresh: forceRefresh });
      if (poster && poster.buffer && poster.buffer.length) {
        const ext = poster.mime === 'image/jpeg' ? '.jpg' : '.png';
        try {
          fs.writeFileSync(path.join(folder, 'scene-poster' + ext), poster.buffer);
        } catch (_) {}
        try {
          fs.mkdirSync(cacheDir, { recursive: true });
          fs.writeFileSync(path.join(cacheDir, `poster-${wpId}${ext}`), poster.buffer);
        } catch (_) {}
      }
    } catch (err) {
      console.warn('[Skin Engine] ensureScenePoster failed:', err.message);
    }
  }

  // API: 保存配置（保护底层系统字段 kernelInjection / macLauncherMode 不被前端旧快照并发覆写）
  if (url.pathname === '/api/config' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const current = readConfig();
        const rawParsed = JSON.parse(body);
        if (!rawParsed || typeof rawParsed !== 'object') throw new Error('Invalid config object');
        if (!rawParsed.features || typeof rawParsed.features !== 'object') rawParsed.features = {};
        rawParsed.features.kernelInjection = current?.features?.kernelInjection === true;
        rawParsed.features.macLauncherMode = normalizeMacLauncherMode(current?.features?.macLauncherMode);
        const parsed = normalizeConfig(rawParsed);
        writeConfig(parsed);
        // 若配置了场景素材，后台静默自动提取并持久化该素材的高清大图，为冷启动提供 100% 动态对齐的高清原画
        const bootWp = parsed?.features?.bootAnimationConfig?.wallpaperDir;
        const dwWp = parsed?.features?.dynamicWallpaper?.wallpaperDir;
        if (bootWp) setTimeout(() => ensureScenePoster(bootWp), 10);
        if (dwWp && dwWp !== bootWp) setTimeout(() => ensureScenePoster(dwWp), 50);
        if (shouldInlineWebWallGL(parsed)) {
          ensureWebWallGLOnActiveSessions().catch(() => {});
        }
        // 统一语言与配置实时联动：推送给已挂载的内嵌看板控件与外观皮肤引擎
        const nextLang = parsed?.features?.chineseLocalization === false ? 'en' : 'zh-CN';
        const cfgJson = JSON.stringify(parsed);
        for (const session of activeSessions.values()) {
          try {
            session.send('Runtime.evaluate', {
              expression: `try { window.__agPulseSetLanguage && window.__agPulseSetLanguage(${JSON.stringify(nextLang)}); window.__agySyncConfigFromEngine && window.__agySyncConfigFromEngine(${cfgJson}); } catch (_) {}`
            }).catch(() => {});
          } catch (_) {}
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // API: 获取反重力看板运行状态（读取 integration-state.json + 配置状态）
  if (url.pathname === '/api/dashboard/status' && req.method === 'GET') {
    const cfg = readConfig();
    const dash = cfg.features?.dashboard || { enabled: true, inlineEnabled: true };
    const enabled = cfg.enabled !== false && dash.enabled !== false;
    const inlineEnabled = enabled && dash.inlineEnabled !== false;
    const candidates = [
      path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'panel', 'data', 'integration-state.json'),
      path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data', 'integration-state.json')
    ];
    let health = null;
    for (const candidate of candidates) {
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
      if (state === 'attached' || (windows > 0 && state !== 'error')) {
        state = 'mounted';
      } else if (state === 'waiting') {
        state = 'waiting-for-composer';
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      enabled,
      inlineEnabled,
      state,
      windows,
      message
    }));
    return;
  }

  // API: 获取操作系统与运行平台信息
  if (url.pathname === '/api/system-info' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      platform: process.platform,
      isWindows: process.platform === 'win32',
      isMac: process.platform === 'darwin',
      isLinux: process.platform === 'linux'
    }));
    return;
  }

  // API: 开机动画与内核调试端口补丁健康状态（外观设置实时展示 + 引导一键修复）
  if (url.pathname === '/api/boot-patch/status' && req.method === 'GET') {
    if (process.platform !== 'win32' && process.platform !== 'darwin') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, isWindows: false, isDarwin: false, supported: false, installed: false, patched: false }));
      return;
    }
    const status = getBootPatchStatus(url.searchParams.get('force') === '1');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      isWindows: process.platform === 'win32',
      isDarwin: process.platform === 'darwin',
      supported: true,
      ...status
    }));
    return;
  }

  if (url.pathname === '/api/client-signature' && req.method === 'GET') {
    const force = url.searchParams.get('force') !== '0';
    const sig = getClientSignatureCached(force);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...sig }));
    return;
  }

  if (url.pathname === '/api/boot-patch/dismiss-notice' && req.method === 'POST') {
    try {
      const sentinelFile = path.join(PLUGIN_ROOT, 'state', 'patch-sentinel.json');
      fs.mkdirSync(path.dirname(sentinelFile), { recursive: true });
      let cur = {};
      if (fs.existsSync(sentinelFile)) cur = JSON.parse(fs.readFileSync(sentinelFile, 'utf8'));
      fs.writeFileSync(sentinelFile, JSON.stringify({ ...cur, noticeDismissed: true }, null, 2), 'utf8');
    } catch (_) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // API: 启动器窗口拖动实时同步 / 窗口动作透传（供原生启动器遮罩与底层 Electron 窗口双向对齐）
  if (url.pathname === '/api/launcher/window-bounds' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const x = Number(payload?.x);
        const y = Number(payload?.y);
        const seq = Number(payload?.seq || 0);
        const launchToken = String(payload?.launchToken || '');
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid_bounds' }));
          return;
        }
        if (
          launchToken &&
          launchToken === __lastAppliedWindowIntentToken &&
          seq > 0 &&
          seq < __lastAppliedWindowIntentSeq
        ) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, stale: true, applied: 0 }));
          return;
        }
        if (launchToken) __lastAppliedWindowIntentToken = launchToken;
        if (seq > 0) __lastAppliedWindowIntentSeq = seq;
        let applied = 0;
        for (const session of activeSessions.values()) {
          if (await applyWindowMoveToSession(session.send, x, y)) applied++;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, applied }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  if (url.pathname === '/api/launcher/window-action' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const action = String(payload?.action || '');
        let expr = '';
        if (action === 'minimize') {
          expr = 'try { window.electronNative?.minimize?.(); } catch (_) {}';
        } else if (action === 'close') {
          expr = 'try { window.electronNative?.close?.(); } catch (_) {}';
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'unsupported_action' }));
          return;
        }
        let applied = 0;
        for (const session of activeSessions.values()) {
          try {
            await session.send('Runtime.evaluate', { expression: expr, returnByValue: true });
            applied++;
          } catch (_) {}
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, applied }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  // API: 跨平台开屏动画完成通知（所有未打补丁宿主对称解除底层 CDP 视口置黑覆盖）
  if (url.pathname === '/api/boot-finished' && req.method === 'POST') {
    for (const [id, session] of activeSessions.entries()) {
      try {
        if (typeof session.clearAntiFlash === 'function') {
          session.clearAntiFlash();
        } else {
          session.send('Emulation.setDefaultBackgroundColorOverride', {});
        }
      } catch (_) {}
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // API: 触发主窗口立即预览开机动画（供侧边栏插件面板调用）
  if (url.pathname === '/api/boot-preview' && req.method === 'POST') {
    for (const session of activeSessions.values()) {
      try {
        session.send('Runtime.evaluate', {
          expression: `try { sessionStorage.removeItem('__agy_booted__'); window.__triggerBootAnimation && window.__triggerBootAnimation(undefined, undefined, undefined, undefined, true); } catch (_) {}`
        }).catch(() => {});
      } catch (_) {}
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // API: 零改包快捷方式 / 启动器一键刷新
  if (url.pathname === '/api/shortcuts/repair' && req.method === 'POST') {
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
    res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // API: 切换 macOS 启动器模式 (agent / keep_original)
  if (url.pathname === '/api/mac-launcher/mode' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const parsed = body ? JSON.parse(body) : {};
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
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...applyRes, macLauncherMode: cfg.features.macLauncherMode }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  // API: 一键将 macOS 入口固定到程序坞 (Dock)
  if (url.pathname === '/api/mac-launcher/pin-dock' && req.method === 'POST') {
    const cfg = readConfig();
    const mode = normalizeMacLauncherMode(cfg?.features?.macLauncherMode);
    const pinRes = pinMacLauncherToDock({ mode });
    res.writeHead(pinRes.ok ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(pinRes));
    return;
  }

  // API: 平台专属 - 一键开启/修复内核防白闪与调试端口补丁 (Opt-in)
  if ((url.pathname === '/api/patch-boot' || url.pathname === '/api/boot-patch/repair') && req.method === 'POST') {
    if (process.platform !== 'win32' && process.platform !== 'darwin') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: '开机动效引擎补丁仅适用于 Windows 与 macOS 平台。' }));
      return;
    }

    const scriptPath = path.join(PLUGIN_ROOT, 'scripts', 'patch-boot-overlay.mjs');
    if (!fs.existsSync(scriptPath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: `未在插件安装目录下找到修复脚本: ${scriptPath}` }));
      return;
    }

    __restoreInProgressUntil = 0;

    try {
      const cfg = readConfig();
      cfg.features = cfg.features || {};
      cfg.features.kernelInjection = true;
      writeConfig(cfg);
      invalidateStatusCaches();
    } catch (_) {}

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, autoRestart: true, message: '已开启内核注入并启动修复引擎，完成后将自动安全重启 Antigravity...' }));

    setTimeout(() => {
      try {
        const { nodeBin, env: cleanEnv } = resolvePatchNodeAndEnv();

        if (process.platform === 'win32') {
          const batPath = path.join(PLUGIN_ROOT, 'patch-loading.bat');
          if (fs.existsSync(batPath)) {
            const child = spawn('cmd.exe', ['/c', 'start', '""', batPath], {
              cwd: PLUGIN_ROOT,
              detached: true,
              stdio: 'ignore',
              env: cleanEnv
            });
            child.unref();
          } else {
            const child = spawn(nodeBin, [scriptPath, '--detached-worker', '--delay-ms=800'], {
              cwd: PLUGIN_ROOT,
              detached: true,
              stdio: 'ignore',
              env: { ...cleanEnv, __AGY_DETACHED_PATCHER: '1' }
            });
            child.unref();
          }
        } else {
          const child = spawn(nodeBin, [scriptPath, '--from-host'], {
            cwd: PLUGIN_ROOT,
            detached: true,
            stdio: 'ignore',
            env: cleanEnv
          });
          child.unref();
        }
      } catch (err) {
        console.error('[Skin Engine] Failed to spawn patch process:', err);
      }
    }, 500);
    return;
  }

  // API: 关闭内核注入并一键还原官方原版 app.asar（切回零改包纯净模式）
  if ((url.pathname === '/api/restore-boot' || url.pathname === '/api/boot-patch/restore') && req.method === 'POST') {
    if (process.platform !== 'win32' && process.platform !== 'darwin') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: '当前平台无需内核还原操作。' }));
      return;
    }

    __restoreInProgressUntil = Date.now() + 20000;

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
          execSync(`"${nodeBin}" "${unregScript}" --unregister`, { cwd: PLUGIN_ROOT, env, stdio: 'ignore' });
        }
      } catch (_) {}
    } else if (process.platform === 'darwin') {
      try {
        const cfg = readConfig();
        const mode = normalizeMacLauncherMode(cfg?.features?.macLauncherMode);
        setupMacZeroPatchLauncher({ mode, isInsideHost: true });
      } catch (_) {}
    }

    const restoreScript = path.join(PLUGIN_ROOT, 'scripts', 'restore-boot-overlay.mjs');
    const st = getBootPatchStatus(true);
    if (!st.hasBackup || !fs.existsSync(restoreScript)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, autoRestart: false, message: '已切换为零改包纯净模式。' }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, autoRestart: true, message: '正在还原官方原版客户端文件并重启以零改包模式启动...' }));

    setTimeout(() => {
      try {
        const { nodeBin, env: cleanEnv } = resolvePatchNodeAndEnv();
        if (process.platform === 'win32') {
          let spawnedViaWmi = false;
          try {
            const cmdLine = `"${nodeBin}" "${restoreScript}" --from-plugin --detached-worker --delay-ms=900`;
            const psCmd = `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmdLine.replace(/'/g, "''")}'; CurrentDirectory = '${PLUGIN_ROOT.replace(/'/g, "''")}' } | Out-Null`;
            execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
              cwd: PLUGIN_ROOT,
              env: cleanEnv,
              windowsHide: true,
              stdio: 'ignore',
              timeout: 4000
            });
            spawnedViaWmi = true;
          } catch (_) {}

          if (!spawnedViaWmi) {
            const child = spawn(nodeBin, [restoreScript, '--from-plugin', '--detached-worker', '--delay-ms=900'], {
              cwd: PLUGIN_ROOT,
              detached: true,
              windowsHide: true,
              stdio: 'ignore',
              env: { ...cleanEnv, __AGY_DETACHED_PATCHER: '1' }
            });
            child.unref();
          }
        } else {
          const child = spawn(nodeBin, [restoreScript, '--from-plugin', '--from-host'], {
            cwd: PLUGIN_ROOT,
            detached: true,
            stdio: 'ignore',
            env: cleanEnv
          });
          child.unref();
        }
      } catch (err) {
        console.error('[Skin Engine] Failed to spawn restore process:', err);
      }
    }, 500);
    return;
  }

  // API: 检查插件最新版本
  if (url.pathname === '/api/update/check' && req.method === 'GET') {
    checkPluginUpdate()
      .then(info => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...info }));
      })
      .catch(err => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message, currentVersion: getLocalPluginVersion() }));
      });
    return;
  }

  // API: 客户端执行一键在线热更新
  if (url.pathname === '/api/update/apply' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      let tmpZip = '';
      try {
        let downloadUrl = '';
        if (body) {
          try {
            const parsed = JSON.parse(body);
            downloadUrl = parsed.downloadUrl || '';
          } catch (_) {}
        }
        if (!downloadUrl) {
          const info = await checkPluginUpdate();
          downloadUrl = info.downloadUrl;
        }
        if (!isTrustedUpdateEntryUrl(downloadUrl)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '非法的更新包下载地址' }));
          return;
        }

        tmpZip = path.join(os.tmpdir(), `agy-skin-update-${Date.now()}.zip`);
        await downloadUpdateZip(downloadUrl, tmpZip);
        await extractAndDeploy(tmpZip);

        const newVersion = getLocalPluginVersion();

        // 立即尝试通过活跃 CDP 会话在已打开的主窗口热更新前端 Bundle
        let bundleEvaluated = false;
        try {
          const newBundle = buildClientBundle();
          for (const [targetId, session] of activeSessions.entries()) {
            try {
              await session.send('Runtime.evaluate', {
                expression: `(() => {
                  try {
                    console.log('[Skin Engine] Hot reload triggering in client window...');
                    window.__AG_SKIN_VERSION__ = ${JSON.stringify(newVersion)};
                    window.__agyLastUpdateCheckResult = {
                      ok: true,
                      currentVersion: ${JSON.stringify(newVersion)},
                      latestVersion: ${JSON.stringify(newVersion)},
                      hasUpdate: false
                    };
                    if (window.__agyCurrentMenuInstance && typeof window.__agyCurrentMenuInstance.destroy === 'function') {
                      window.__agyCurrentMenuInstance.destroy();
                    }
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

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          version: newVersion,
          bundleEvaluated,
          message: `已成功更新至 v${newVersion}！新特性已实时生效。`
        }));

        // 延时 800ms 让 HTTP 报文顺利送达前端，随后正常退出触发宿主自动重启拉起最新的 main.mjs
        setTimeout(() => {
          console.log('[Skin Engine] Update deployed successfully. Gracefully exiting to reload sidecar daemon...');
          process.exit(0);
        }, 800);
      } catch (err) {
        console.error('[Skin Engine] Update apply failed:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      } finally {
        if (tmpZip && fs.existsSync(tmpZip)) {
          try { fs.unlinkSync(tmpZip); } catch (_) {}
        }
      }
    });
    return;
  }

  // API: 获取内置壁纸视频列表
  if (url.pathname === '/api/wallpaper/list' && req.method === 'GET') {
    try {
      const videos = listVideosFromDir(WALLPAPER_VIDEOS_DIR, 'assets/videos/wallpaper');
      const rootVideos = listVideosFromDir(VIDEOS_DIR, 'assets/videos');
      for (const rv of rootVideos) {
        if (!videos.some(v => v.name === rv.name)) {
          videos.push(rv);
        }
      }
      const crossVideos = listVideosFromDir(BOOT_VIDEOS_DIR, 'assets/videos/boot');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, videos, crossVideos }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 上传视频到内置动态壁纸库 assets/videos/wallpaper
  if (url.pathname === '/api/wallpaper/upload' && req.method === 'POST') {
    try {
      let fileNameParam = url.searchParams.get('name') || `custom_wall_${Date.now()}.mp4`;
      try { fileNameParam = decodeURIComponent(fileNameParam); } catch (_) {}
      const cleanFileName = path.basename(fileNameParam).replace(/[^\w\d\.\-_\u4e00-\u9fa5]/g, '_');
      if (!fs.existsSync(WALLPAPER_VIDEOS_DIR)) {
        fs.mkdirSync(WALLPAPER_VIDEOS_DIR, { recursive: true });
      }

      const parsedPath = path.parse(cleanFileName);
      let targetFileName = parsedPath.base;
      let destPath = path.join(WALLPAPER_VIDEOS_DIR, targetFileName);

      if (fs.existsSync(destPath)) {
        targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext || '.mp4'}`;
        destPath = path.join(WALLPAPER_VIDEOS_DIR, targetFileName);
      }

      const fileWriteStream = fs.createWriteStream(destPath);
      req.pipe(fileWriteStream);

      fileWriteStream.on('finish', () => {
        try { ensureFastStart(destPath); } catch (_) {}
        const relPath = `assets/videos/wallpaper/${targetFileName}`;
        console.log(`[Skin Engine] Successfully uploaded wallpaper: ${relPath}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          relPath,
          fileName: targetFileName,
          message: '已成功上传并保存到动态壁纸素材库'
        }));
      });

      fileWriteStream.on('error', (err) => {
        console.error('[Skin Engine] Failed to write uploaded wallpaper:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '写入文件失败: ' + err.message }));
      });
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 导入外部视频到内置壁纸素材库（支持绝对路径复制）
  if (url.pathname === '/api/wallpaper/import' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        let sourcePath = (parsed.sourcePath || '').trim();
        if (!sourcePath) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '请提供有效的源视频文件路径' }));
          return;
        }

        if (!path.isAbsolute(sourcePath)) {
          const inCwd = path.resolve(process.cwd(), sourcePath);
          if (fs.existsSync(inCwd)) {
            sourcePath = inCwd;
          }
        }

        if (!fs.existsSync(sourcePath)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: `源视频文件未找到，请确认本地路径是否正确：${sourcePath}` }));
          return;
        }

        if (!fs.existsSync(WALLPAPER_VIDEOS_DIR)) {
          fs.mkdirSync(WALLPAPER_VIDEOS_DIR, { recursive: true });
        }

        const parsedPath = path.parse(sourcePath);
        let targetFileName = parsedPath.base;
        let destPath = path.join(WALLPAPER_VIDEOS_DIR, targetFileName);

        if (fs.existsSync(destPath)) {
          const srcStat = fs.statSync(sourcePath);
          const destStat = fs.statSync(destPath);
          if (srcStat.size !== destStat.size) {
            targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext}`;
            destPath = path.join(WALLPAPER_VIDEOS_DIR, targetFileName);
            fs.copyFileSync(sourcePath, destPath);
          }
        } else {
          fs.copyFileSync(sourcePath, destPath);
        }

        try { ensureFastStart(destPath); } catch (_) {}
        const relPath = `assets/videos/wallpaper/${targetFileName}`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          relPath,
          fileName: targetFileName,
          message: '已成功导入动态壁纸素材库'
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // API: 删除内置壁纸素材（独立管理，绝不干扰开机短视频配置与素材）
  if ((url.pathname === '/api/wallpaper/delete' && req.method === 'POST') ||
      (url.pathname === '/api/wallpaper' && req.method === 'DELETE')) {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        let targetRelPath = '';
        if (body) {
          try {
            const parsed = JSON.parse(body);
            targetRelPath = parsed.path || '';
          } catch (e) {}
        }
        if (!targetRelPath) {
          targetRelPath = url.searchParams.get('path') || '';
        }

        if (!targetRelPath) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '缺少要删除的文件路径参数' }));
          return;
        }

        const baseName = path.basename(targetRelPath);
        let targetFullPath = path.join(WALLPAPER_VIDEOS_DIR, baseName);
        if (!fs.existsSync(targetFullPath)) {
          targetFullPath = path.join(VIDEOS_DIR, baseName);
        }

        // 安全检查：防止目录穿越
        if (!targetFullPath.startsWith(VIDEOS_DIR)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '非法路径，禁止访问素材库以外的文件' }));
          return;
        }

        if (fs.existsSync(targetFullPath)) {
          fs.unlinkSync(targetFullPath);
          console.log(`[Skin Engine] Successfully deleted wallpaper video: ${targetFullPath}`);
        }

        // 仅检查并重置壁纸配置，严禁连带清空开机短视频！
        const config = readConfig();
        let configChanged = false;
        if (config.features?.dynamicWallpaper?.videoPath &&
            (config.features.dynamicWallpaper.videoPath.includes(baseName) || config.features.dynamicWallpaper.videoPath === targetRelPath)) {
          config.features.dynamicWallpaper.videoPath = '';
          configChanged = true;
          writeConfig(config);
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          message: `已成功删除壁纸素材：${baseName}`,
          fallbackPath: '',
          configReset: configChanged
        }));
      } catch (err) {
        console.error('[Skin Engine] Delete wallpaper error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '删除失败: ' + err.message }));
      }
    });
    return;
  }

  // API: 获取开机短视频素材列表
  if (url.pathname === '/api/boot-video/list' && req.method === 'GET') {
    try {
      const videos = listVideosFromDir(BOOT_VIDEOS_DIR, 'assets/videos/boot');
      const rootVideos = listVideosFromDir(VIDEOS_DIR, 'assets/videos');
      for (const rv of rootVideos) {
        if (!videos.some(v => v.name === rv.name)) {
          videos.push(rv);
        }
      }
      const crossVideos = listVideosFromDir(WALLPAPER_VIDEOS_DIR, 'assets/videos/wallpaper');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, videos, crossVideos }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 上传视频到内置开机短视频库 assets/videos/boot
  if (url.pathname === '/api/boot-video/upload' && req.method === 'POST') {
    try {
      let fileNameParam = url.searchParams.get('name') || `custom_boot_${Date.now()}.mp4`;
      try { fileNameParam = decodeURIComponent(fileNameParam); } catch (_) {}
      const cleanFileName = path.basename(fileNameParam).replace(/[^\w\d\.\-_\u4e00-\u9fa5]/g, '_');
      if (!fs.existsSync(BOOT_VIDEOS_DIR)) {
        fs.mkdirSync(BOOT_VIDEOS_DIR, { recursive: true });
      }

      const parsedPath = path.parse(cleanFileName);
      let targetFileName = parsedPath.base;
      let destPath = path.join(BOOT_VIDEOS_DIR, targetFileName);

      if (fs.existsSync(destPath)) {
        targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext || '.mp4'}`;
        destPath = path.join(BOOT_VIDEOS_DIR, targetFileName);
      }

      const fileWriteStream = fs.createWriteStream(destPath);
      req.pipe(fileWriteStream);

      fileWriteStream.on('finish', () => {
        try { ensureFastStart(destPath); } catch (_) {}
        const relPath = `assets/videos/boot/${targetFileName}`;
        console.log(`[Skin Engine] Successfully uploaded boot video: ${relPath}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          relPath,
          fileName: targetFileName,
          message: '已成功上传并保存到开机短视频素材库'
        }));
      });

      fileWriteStream.on('error', (err) => {
        console.error('[Skin Engine] Failed to write uploaded boot video:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '写入文件失败: ' + err.message }));
      });
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 导入外部绝对路径视频到内置开机短视频素材库
  if (url.pathname === '/api/boot-video/import' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        let sourcePath = (parsed.sourcePath || '').trim();
        if (!sourcePath) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '请提供有效的源视频文件路径' }));
          return;
        }

        if (!path.isAbsolute(sourcePath)) {
          const inCwd = path.resolve(process.cwd(), sourcePath);
          if (fs.existsSync(inCwd)) {
            sourcePath = inCwd;
          }
        }

        if (!fs.existsSync(sourcePath)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: `源视频文件未找到，请确认本地路径是否正确：${sourcePath}` }));
          return;
        }

        if (!fs.existsSync(BOOT_VIDEOS_DIR)) {
          fs.mkdirSync(BOOT_VIDEOS_DIR, { recursive: true });
        }

        const parsedPath = path.parse(sourcePath);
        let targetFileName = parsedPath.base;
        let destPath = path.join(BOOT_VIDEOS_DIR, targetFileName);

        if (fs.existsSync(destPath)) {
          const srcStat = fs.statSync(sourcePath);
          const destStat = fs.statSync(destPath);
          if (srcStat.size !== destStat.size) {
            targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext}`;
            destPath = path.join(BOOT_VIDEOS_DIR, targetFileName);
            fs.copyFileSync(sourcePath, destPath);
          }
        } else {
          fs.copyFileSync(sourcePath, destPath);
        }

        try { ensureFastStart(destPath); } catch (_) {}
        const relPath = `assets/videos/boot/${targetFileName}`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          relPath,
          fileName: targetFileName,
          message: '已成功导入开机短视频素材库'
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // API: 删除内置开机短视频素材（独立管理，绝不干扰壁纸配置与素材）
  if ((url.pathname === '/api/boot-video/delete' && req.method === 'POST') ||
      (url.pathname === '/api/boot-video' && req.method === 'DELETE')) {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        let targetRelPath = '';
        if (body) {
          try {
            const parsed = JSON.parse(body);
            targetRelPath = parsed.path || '';
          } catch (e) {}
        }
        if (!targetRelPath) {
          targetRelPath = url.searchParams.get('path') || '';
        }

        if (!targetRelPath) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '缺少要删除的文件路径参数' }));
          return;
        }

        const baseName = path.basename(targetRelPath);
        let targetFullPath = path.join(BOOT_VIDEOS_DIR, baseName);
        if (!fs.existsSync(targetFullPath)) {
          targetFullPath = path.join(VIDEOS_DIR, baseName);
        }

        // 安全检查：防止目录穿越
        if (!targetFullPath.startsWith(VIDEOS_DIR)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '非法路径，禁止访问素材库以外的文件' }));
          return;
        }

        if (fs.existsSync(targetFullPath)) {
          fs.unlinkSync(targetFullPath);
          console.log(`[Skin Engine] Successfully deleted boot video: ${targetFullPath}`);
        }

        // 仅检查并重置开机短视频配置，严禁连带清空壁纸！
        const config = readConfig();
        let configChanged = false;
        if (config.features?.bootAnimationConfig?.videoPath &&
            (config.features.bootAnimationConfig.videoPath.includes(baseName) || config.features.bootAnimationConfig.videoPath === targetRelPath)) {
          config.features.bootAnimationConfig.videoPath = '';
          configChanged = true;
          writeConfig(config);
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          message: `已成功删除开机视频素材：${baseName}`,
          fallbackPath: '',
          configReset: configChanged
        }));
      } catch (err) {
        console.error('[Skin Engine] Delete boot video error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '删除失败: ' + err.message }));
      }
    });
    return;
  }

  // API: 获取动效脚本列表
  if (url.pathname === '/api/boot-script/list' && req.method === 'GET') {
    try {
      if (!fs.existsSync(SCRIPTS_DIR)) {
        fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
      }
      const files = fs.readdirSync(SCRIPTS_DIR);
      const scripts = [];
      for (const file of files) {
        if (file.toLowerCase().endsWith('.js')) {
          const fullPath = path.join(SCRIPTS_DIR, file);
          const stat = fs.statSync(fullPath);
          const isDefault = file === 'default-boot.js';
          scripts.push({
            name: file,
            displayName: isDefault ? '🌟 默认极客科技动效 (default-boot.js)' : `💻 ${file}`,
            relPath: `assets/scripts/${file}`,
            size: stat.size,
            isDefault
          });
        }
      }
      scripts.sort((a, b) => {
        if (a.isDefault) return -1;
        if (b.isDefault) return 1;
        return a.name.localeCompare(b.name);
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, scripts }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 二进制流上传动效脚本到 assets/scripts 目录
  if (url.pathname === '/api/boot-script/upload' && req.method === 'POST') {
    try {
      let fileNameParam = url.searchParams.get('name') || `custom_boot_${Date.now()}.js`;
      try { fileNameParam = decodeURIComponent(fileNameParam); } catch (_) {}
      let cleanFileName = path.basename(fileNameParam).replace(/[^\w\d\.\-_\u4e00-\u9fa5]/g, '_');
      if (!cleanFileName.toLowerCase().endsWith('.js')) {
        cleanFileName += '.js';
      }
      if (!fs.existsSync(SCRIPTS_DIR)) {
        fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
      }

      const parsedPath = path.parse(cleanFileName);
      let targetFileName = parsedPath.base;
      let destPath = path.join(SCRIPTS_DIR, targetFileName);

      if (fs.existsSync(destPath)) {
        targetFileName = `${parsedPath.name}_${Date.now()}.js`;
        destPath = path.join(SCRIPTS_DIR, targetFileName);
      }

      const fileWriteStream = fs.createWriteStream(destPath);
      req.pipe(fileWriteStream);

      fileWriteStream.on('finish', () => {
        const relPath = `assets/scripts/${targetFileName}`;
        console.log(`[Skin Engine] Successfully uploaded boot script: ${relPath}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          relPath,
          fileName: targetFileName,
          message: '已成功上传并保存到动效脚本库'
        }));
      });

      fileWriteStream.on('error', (err) => {
        console.error('[Skin Engine] Failed to write uploaded script:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '写入文件失败: ' + err.message }));
      });
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // API: 删除 assets/scripts 中的动效脚本
  if ((url.pathname === '/api/boot-script/delete' && req.method === 'POST') ||
      (url.pathname === '/api/boot-script' && req.method === 'DELETE')) {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        let targetRelPath = '';
        if (body) {
          try {
            const parsed = JSON.parse(body);
            targetRelPath = parsed.path || '';
          } catch (e) {}
        }
        if (!targetRelPath) {
          targetRelPath = url.searchParams.get('path') || '';
        }

        if (!targetRelPath) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '缺少要删除的文件路径参数' }));
          return;
        }

        const baseName = path.basename(targetRelPath);
        if (baseName === 'default-boot.js') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '默认动效脚本受系统保护，不可删除' }));
          return;
        }

        const targetFullPath = path.join(SCRIPTS_DIR, baseName);

        if (!targetFullPath.startsWith(SCRIPTS_DIR)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: '非法路径，禁止访问动效库以外的文件' }));
          return;
        }

        if (fs.existsSync(targetFullPath)) {
          fs.unlinkSync(targetFullPath);
          console.log(`[Skin Engine] Successfully deleted script file: ${targetFullPath}`);
        }

        const config = readConfig();
        let configChanged = false;
        if (config.features?.bootAnimationConfig?.customCodePath &&
            (config.features.bootAnimationConfig.customCodePath.includes(baseName) || config.features.bootAnimationConfig.customCodePath === targetRelPath)) {
          config.features.bootAnimationConfig.customCodePath = 'assets/scripts/default-boot.js';
          configChanged = true;
          writeConfig(config);
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          message: `已成功删除动效方案：${baseName}`,
          fallbackPath: 'assets/scripts/default-boot.js',
          configReset: configChanged
        }));
      } catch (err) {
        console.error('[Skin Engine] Delete script error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '删除失败: ' + err.message }));
      }
    });
    return;
  }

  // ==========================================================
  // 外部 Wallpaper 素材库 API（零拷贝原地引用 / 阶段一）
  // ==========================================================
  function sendJson(status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  }

  // 1. 自动探测本机常见素材库目录（Steam 创意工坊 / WallpaperMachine）
  if (url.pathname === '/api/wallpaper-library/detect' && req.method === 'GET') {
    try {
      const candidates = detectLibraryCandidates();
      sendJson(200, {
        ok: true,
        platform: process.platform,
        candidates,
        configuredPath: getLibraryConfig().libraryPath || ''
      });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return;
  }

  // 1.5 原生系统目录选择对话框（避免网页文件上传控件）
  if (url.pathname === '/api/wallpaper-library/pick-directory' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      let title = '选择素材库根目录';
      try {
        const parsed = JSON.parse(body || '{}');
        if (parsed.title) title = String(parsed.title);
      } catch (_) {}
      try {
        const picked = await pickDirectoryNative(title);
        sendJson(200, { ok: true, path: picked || null, canceled: !picked });
      } catch (err) {
        sendJson(500, { ok: false, error: err.message });
      }
    });
    return;
  }

  // 2. 扫描素材库根目录（mount=1 时同时持久化挂载该根目录）
  if (url.pathname === '/api/wallpaper-library/scan' && req.method === 'GET') {
    const libCfg = getLibraryConfig();
    const rawPath = (url.searchParams.get('path') || libCfg.libraryPath || '').trim().replace(/^["']|["']$/g, '');
    const force = url.searchParams.get('force') === '1' || url.searchParams.get('refresh') === '1';
    const shouldMount = url.searchParams.get('mount') === '1';

    if (!rawPath) {
      sendJson(400, { ok: false, error: '请提供素材库根目录路径（?path=）或在设置中先完成挂载' });
      return;
    }

    scanLibrary(rawPath, { force })
      .then(result => {
        if (!result.ok) {
          sendJson(400, result);
          return;
        }
        let mounted = false;
        if (shouldMount) {
          try {
            persistLibraryConfig(lib => {
              lib.libraryPath = result.root;
              lib.autoScan = true;
            });
            mounted = true;
          } catch (_) {}
        }
        const authorized = isAuthorizedPath(result.root);
        sendJson(200, {
          ...result,
          mounted,
          authorized,
          wallpapers: result.wallpapers.map(decorateWallpaper),
          libraryPath: getLibraryConfig().libraryPath || ''
        });
      })
      .catch(err => sendJson(500, { ok: false, error: err.message }));
    return;
  }

  // 3. 挂载单个壁纸目录（支持绝对路径，也支持仅传工坊 id 由服务端在已知根目录中定位）
  if (url.pathname === '/api/wallpaper-library/import-folder' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        let parsed = {};
        try { parsed = body ? JSON.parse(body) : {}; } catch (_) { parsed = {}; }
        const hint = parsed.folderPath || parsed.folder || parsed.id || '';
        if (!hint) {
          sendJson(400, { ok: false, error: '请提供壁纸目录路径（folderPath）或工坊文件夹 id' });
          return;
        }

        const roots = getAuthorizedRoots();
        const resolvedFolder = resolveFolderByHint(hint, roots);
        if (!resolvedFolder) {
          sendJson(404, {
            ok: false,
            error: `未找到壁纸目录：${hint}。请粘贴完整绝对路径，或先挂载所在素材库根目录。`
          });
          return;
        }

        const result = parseWallpaperFolder(resolvedFolder);
        if (!result.ok) {
          sendJson(400, { ok: false, error: result.error });
          return;
        }
        if (result.skipped) {
          const reasonMap = {
            application: '该壁纸为 application（可执行程序）类型，出于安全策略已严格过滤，不予载入。',
            'unknown-type': '无法识别该目录的壁纸类型（缺少 project.json 或有效入口文件）。',
            'missing-media': '该目录内未找到可用的媒体入口或封面素材。'
          };
          sendJson(200, {
            ok: false,
            filtered: true,
            reason: result.reason,
            error: reasonMap[result.reason] || '该壁纸不受支持，已跳过。',
            wallpaper: result.wallpaper || null
          });
          return;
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

        sendJson(200, {
          ok: true,
          mounted: parsed.mount !== false,
          authorized: isAuthorizedPath(resolvedFolder),
          wallpaper: decorateWallpaper(result.wallpaper)
        });
      } catch (err) {
        sendJson(500, { ok: false, error: err.message });
      }
    });
    return;
  }

  // 3.5 获取壁纸属性元数据（用于场景属性检查器 Inspector）
  if (url.pathname === '/api/wallpaper-library/properties' && req.method === 'GET') {
    try {
      const folder = url.searchParams.get('folder') || '';
      if (!folder) {
        sendJson(400, { ok: false, error: '缺少 folder 参数' });
        return;
      }
      const roots = getAuthorizedRoots();
      const resolvedFolder = resolveFolderByHint(folder, roots);
      if (!resolvedFolder || !fs.existsSync(resolvedFolder)) {
        sendJson(404, { ok: false, error: '找不到指定的壁纸目录' });
        return;
      }
      if (!isAuthorizedPath(resolvedFolder)) {
        sendJson(403, { ok: false, error: '未授权访问该目录' });
        return;
      }
      const result = parseWallpaperFolder(resolvedFolder);
      if (!result.ok) {
        sendJson(400, { ok: false, error: result.error || '解析壁纸失败' });
        return;
      }
      sendJson(200, {
        ok: true,
        id: result.wallpaper?.id || path.basename(resolvedFolder),
        properties: result.wallpaper?.properties || {},
        hasProperties: !!result.wallpaper?.hasProperties
      });
    } catch (err) {
      console.error('[Skin Engine] Failed to get properties:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return;
  }

  // 4. 外部封面图代理（强缓存，减少重复解码）
  if (url.pathname === '/api/wallpaper-library/preview' && req.method === 'GET') {
    const folder = url.searchParams.get('folder') || '';
    const file = url.searchParams.get('file') || '';
    if (!folder) {
      sendJson(400, { ok: false, error: '缺少 folder 参数' });
      return;
    }
    if (!isAuthorizedPath(folder)) {
      sendJson(403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      return;
    }
    const target = path.resolve(folder, file || 'preview.jpg');
    if (!isSubPath(folder, target)) {
      sendJson(403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      return;
    }
    serveLocalFile(req, res, target, { cacheControl: 'public, max-age=86400' });
    return;
  }

  // 4.5 场景壁纸真实画面：从 scene.pkg 解包主纹理（原生分辨率，非正方形缩略图）
  if (url.pathname === '/api/wallpaper-library/scene-poster' && req.method === 'GET') {
    const folder = url.searchParams.get('folder') || '';
    const refresh = url.searchParams.get('refresh') === '1';
    if (!folder) {
      sendJson(400, { ok: false, error: '缺少 folder 参数' });
      return;
    }
    if (!isAuthorizedPath(folder)) {
      sendJson(403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      return;
    }
    // 优先命中本地已持久化的 4K/1080P 原生大图（秒级直出，杜绝重复解包与缩略图降级）
    // 注意：若传入 refresh=1，强制跳过本地文件并重新解包覆盖
    if (!refresh) {
      const localPosters = ['scene-poster.png', 'scene-poster.jpg', 'scene-poster.webp'];
      for (const lp of localPosters) {
        const fullLp = path.join(folder, lp);
        if (fs.existsSync(fullLp)) {
          try {
            const buf = fs.readFileSync(fullLp);
            const mime = lp.endsWith('.png') ? 'image/png' : 'image/jpeg';
            res.writeHead(200, {
              'Content-Type': mime,
              'Content-Length': buf.length,
              'Cache-Control': 'public, max-age=86400',
              'X-Poster-Direct': '1'
            });
            res.end(buf);
            return;
          } catch (_) {}
        }
      }
    }

    const pkgPath = path.resolve(folder, 'scene.pkg');
    if (!isSubPath(path.resolve(folder), pkgPath) || !fs.existsSync(pkgPath)) {
      sendJson(404, { ok: false, error: '该目录下没有 scene.pkg' });
      return;
    }
    try {
      const poster = getScenePoster(pkgPath, { refresh });
      if (!poster || !poster.buffer || !poster.buffer.length) {
        sendJson(404, { ok: false, error: '无法从 scene.pkg 解析出画面纹理' });
        return;
      }

      // 异步持久化保存一份到壁纸目录与全局缓存，确保主进程冷启动时无需启动 sidecar 即可直接读取原生大图
      try {
        const ext = poster.mime === 'image/jpeg' ? '.jpg' : '.png';
        const targetFile = path.join(folder, 'scene-poster' + ext);
        // refresh 或文件未就绪时直接覆盖写入
        fs.writeFileSync(targetFile, poster.buffer);
        const wpId = path.basename(folder).replace(/[^a-zA-Z0-9_\-]/g, '_');
        const cacheDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'cache');
        fs.mkdirSync(cacheDir, { recursive: true });
        const cacheFile = path.join(cacheDir, `poster-${wpId}${ext}`);
        fs.writeFileSync(cacheFile, poster.buffer);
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
      sendJson(500, { ok: false, error: 'scene.pkg 解包失败: ' + e.message });
    }
    return;
  }

  // 5. 场景壁纸内嵌音频 / 通用文件读取
  if ((url.pathname === '/api/wallpaper-library/audio' || url.pathname === '/api/wallpaper-library/file') && req.method === 'GET') {
    const folder = url.searchParams.get('folder') || '';
    const file = url.searchParams.get('file') || '';
    if (!folder || !file) {
      sendJson(400, { ok: false, error: '缺少 folder 或 file 参数' });
      return;
    }
    if (!isAuthorizedPath(folder)) {
      sendJson(403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      return;
    }
    const target = path.resolve(folder, file);
    if (!isSubPath(folder, target)) {
      sendJson(403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      return;
    }
    serveLocalFile(req, res, target, { cacheControl: 'public, max-age=3600' });
    return;
  }

  // 6. Web 壁纸静态托管（/api/wallpaper-library/web-proxy/<base64url 目录>/<相对路径>）
  if (url.pathname.startsWith('/api/wallpaper-library/web-proxy/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const prefix = '/api/wallpaper-library/web-proxy/';
    const rest = url.pathname.slice(prefix.length);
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

    if (!folder) {
      sendJson(400, { ok: false, error: '缺少素材目录标识' });
      return;
    }
    if (!isAuthorizedPath(folder)) {
      sendJson(403, { ok: false, error: '该目录尚未挂载或不在已授权的素材库范围内' });
      return;
    }

    const folderAbs = path.resolve(folder);
    const target = relPath ? path.resolve(folderAbs, relPath) : path.join(folderAbs, 'index.html');
    if (!isSubPath(folderAbs, target)) {
      sendJson(403, { ok: false, error: '非法路径，禁止访问壁纸目录以外的文件' });
      return;
    }
    serveLocalFile(req, res, target, { cacheControl: 'public, max-age=600' });
    return;
  }

  function getVideoMimeType(filePath) {
    const ext = path.extname(filePath || '').toLowerCase();
    switch (ext) {
      case '.webm': return 'video/webm';
      case '.mov': return 'video/quicktime';
      case '.mkv': return 'video/x-matroska';
      case '.mp4':
      default:
        return 'video/mp4';
    }
  }

  // 视频流服务核心函数（高吞吐 512KB 缓冲、强缓存、HEAD 极速元数据响应）
  function streamVideoFile(vidPath, contentType = '') {
    if (!vidPath || !fs.existsSync(vidPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Video not found');
      return;
    }

    const mime = contentType || getVideoMimeType(vidPath);

    try {
      const stat = fs.statSync(vidPath);
      const fileSize = stat.size;
      const mtime = stat.mtime.toUTCString();
      const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

      // 强缓存与秒级 304 协商
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304);
        res.end();
        return;
      }

      // 浏览器 HEAD 请求（极速返回视频大小与 Range 支持情况，不读文件内容）
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'ETag': etag,
          'Last-Modified': mtime
        });
        res.end();
        return;
      }

      const range = req.headers.range;
      const attachStreamLifecycle = (fileStream) => {
        const destroyStream = () => {
          try { fileStream.destroy(); } catch (_) {}
        };
        fileStream.on('error', () => {
          destroyStream();
          try { if (!res.writableEnded) res.end(); } catch (_) {}
        });
        req.on('close', destroyStream);
        res.on('close', destroyStream);
        fileStream.pipe(res);
      };

      if (range && /^bytes=/i.test(range)) {
        const parts = String(range).replace(/bytes=/i, '').split('-');
        let start;
        let end;
        if (parts[0] === '') {
          const suffixLen = parseInt(parts[1], 10);
          start = Number.isFinite(suffixLen) && suffixLen > 0 ? Math.max(0, fileSize - suffixLen) : 0;
          end = fileSize - 1;
        } else {
          start = parseInt(parts[0], 10);
          end = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : fileSize - 1;
        }
        if (isNaN(start)) start = 0;
        if (isNaN(end) || end >= fileSize) end = fileSize - 1;
        if (start < 0 || start > end || start >= fileSize) {
          res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
          res.end();
          return;
        }
        const chunkSize = (end - start) + 1;
        // 扩充 highWaterMark 至 512KB，大幅压低大文件逐包传输开销
        const fileStream = fs.createReadStream(vidPath, { start, end, highWaterMark: 1024 * 512 });

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': mime,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'ETag': etag,
          'Last-Modified': mtime
        });
        attachStreamLifecycle(fileStream);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'ETag': etag,
          'Last-Modified': mtime
        });
        attachStreamLifecycle(fs.createReadStream(vidPath, { highWaterMark: 1024 * 512 }));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Streaming error: ' + err.message);
    }
  }

  // 1. 壁纸视频流
  if (url.pathname === '/wallpaper.mp4') {
    const queryPath = url.searchParams.get('path');
    const config = readConfig();
    const targetVideo = queryPath || config.features?.dynamicWallpaper?.videoPath;
    const vidPath = resolveVideoPath(targetVideo, 'wallpaper');
    return streamVideoFile(vidPath);
  }

  // 2. 开机动画视频流
  if (url.pathname === '/boot-video.mp4') {
    const queryPath = url.searchParams.get('path');
    const config = readConfig();
    const targetVideo = queryPath || config.features?.bootAnimationConfig?.videoPath;
    const vidPath = resolveVideoPath(targetVideo, 'boot');
    return streamVideoFile(vidPath);
  }

  // 3. 通用本地视频代理
  if (url.pathname === '/api/video') {
    const targetPath = url.searchParams.get('path');
    const vidPath = resolveVideoPath(targetPath);
    return streamVideoFile(vidPath);
  }

  // 5. Vendor 静态库托管（场景动态渲染核心 webwallgl，仅本仓库随包文件，无路径参数）
  if (url.pathname === '/vendor/webwallgl.js' && (req.method === 'GET' || req.method === 'HEAD')) {
    const vendorFile = path.join(__dirname, 'vendor', 'webwallgl.js');
    if (!fs.existsSync(vendorFile)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('vendor library not found');
      return;
    }
    serveLocalFile(req, res, vendorFile, {
      contentType: 'application/javascript; charset=utf-8',
      cacheControl: 'public, max-age=86400'
    });
    return;
  }

  // 5b. 按需通过 CDP 注入 webwallgl.js（避免非场景模式启动注入 1.1 MB 冗余脚本）
  if (url.pathname === '/api/vendor/webwallgl/ensure' && req.method === 'POST') {
    ensureWebWallGLOnActiveSessions()
      .then((injectedCount) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, injectedCount }));
      })
      .catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
    return;
  }

  // 4. 自定义动效脚本读取接口（支持智能路径解析与 fallback）
  if (url.pathname === '/api/script') {
    const targetPath = url.searchParams.get('path');
    const resolved = resolveScriptPath(targetPath);
    if (!fs.existsSync(resolved)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Script file not found: ' + resolved }));
      return;
    }
    try {
      const content = fs.readFileSync(resolved, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(content);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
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
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startServer(targetPort = HTTP_PORT, retries = 5) {
  server.removeAllListeners('error');
  server.removeAllListeners('listening');

  server.once('error', async (e) => {
    if (e.code === 'EADDRINUSE') {
      console.warn(`[Skin Engine] Port ${targetPort} is busy, checking if existing daemon is alive...`);
      const isAlive = await checkDaemonHealth(targetPort);
      if (isAlive) {
        console.log(`[Skin Engine] Verified active daemon running on http://127.0.0.1:${targetPort}.`);
        HTTP_PORT = targetPort;
        try {
          writeJsonAtomic(SKIN_ENGINE_PORT_FILE, { port: HTTP_PORT, updatedAt: Date.now() });
        } catch (_) {}
        return;
      }

      if (retries > 0) {
        console.log(`[Skin Engine] Port ${targetPort} not responding cleanly, retrying in 1s... (${retries} attempts left)`);
        setTimeout(() => startServer(targetPort, retries - 1), 1000);
      } else {
        const fallbackPort = targetPort === 59288 ? 59289 : 0;
        console.warn(`[Skin Engine] Port ${targetPort} still unavailable after retries, falling back to port ${fallbackPort}...`);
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
    try {
      writeJsonAtomic(SKIN_ENGINE_PORT_FILE, { port: HTTP_PORT, pid: process.pid, updatedAt: Date.now() });
    } catch (_) {}
    try { optimizeVideoAssets(); } catch (_) {}
    setTimeout(() => { try { runBootPatchSentinel(HTTP_PORT); } catch (_) {} }, 100);
  });

  try {
    server.listen(targetPort, '127.0.0.1');
  } catch (err) {
    console.error(`[Skin Engine] Failed to invoke server.listen on port ${targetPort}:`, err);
  }
}

// 注册退出信号处理以确保端口及时释放
process.on('SIGINT', () => {
  try { server.close(); } catch (_) {}
  process.exit(0);
});
process.on('SIGTERM', () => {
  try { server.close(); } catch (_) {}
  process.exit(0);
});
process.on('beforeExit', () => {
  try { server.close(); } catch (_) {}
});

startServer();

// 5. 编译前端注入包 (Client Bundle)
function buildClientBundle() {
  const config = readConfig();

  // 读取样式
  const glassCss = fs.existsSync(path.join(PLUGIN_ROOT, 'client', 'styles', 'glass-theme.css'))
    ? fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'styles', 'glass-theme.css'), 'utf8')
    : '';

  const crtCss = fs.existsSync(path.join(PLUGIN_ROOT, 'client', 'styles', 'crt-theme.css'))
    ? fs.readFileSync(path.join(PLUGIN_ROOT, 'client', 'styles', 'crt-theme.css'), 'utf8')
    : '';

  // 读取客户端模块并移除 export 关键字以适配浏览器顶级执行
  function readClientModule(relPath) {
    const full = path.join(PLUGIN_ROOT, relPath);
    if (!fs.existsSync(full)) return '';
    let code = fs.readFileSync(full, 'utf8');
    return code.replace(/^export\s+(function|const|let|var|class)\s+/gm, (m, g1) => g1 + ' ');
  }


  const bootCode = readClientModule('client/modules/boot-animation.js');
  const wallpaperMod = readClientModule('client/modules/wallpaper.js');
  const crtMod = readClientModule('client/modules/crt-theme.js');
  const indexMod = readClientModule('client/index.js');

  let bundleParts = [];

  // WebWallGL 核心渲染引擎按需内联注入：仅在配置了场景壁纸或场景开屏时随包注入，视频/网页模式节省 ~1.1MB 传输与解析开销
  const activeBundleConfig = readConfig();
  if (shouldInlineWebWallGL(activeBundleConfig)) {
    const webwallglPath = path.join(PLUGIN_ROOT, 'sidecars', 'skin-engine', 'vendor', 'webwallgl.js');
    if (fs.existsSync(webwallglPath)) {
      try {
        const webwallglCode = fs.readFileSync(webwallglPath, 'utf8');
        if (webwallglCode) bundleParts.push(webwallglCode);
      } catch (e) {
        console.warn('[Skin Engine] Failed to inline webwallgl.js:', e);
      }
    }
  }

  // 0. 最先置顶：第 0 毫秒强力实施视口防白闪与标题栏完全透明
  // 若宿主已注入 loadingOverlay.js（Windows 或 macOS），或 macOS 原生 Splash 启动器已接管开屏，严禁在页面注入纯黑 html/body 防白闪样式
  const isHostBootPatched = isHostBootOverlayPatched();
  const isNativeMacSplashActive = !!readActiveMacLauncherSplashState();
  if (isNativeMacSplashActive) {
    bundleParts.push(`(() => {
      try {
        window.__agyMasterBootHandled = true;
        window.__agyHostOverlayActive = true;
      } catch (_) {}
    })();`);
  }
  if (isHostBootPatched || isNativeMacSplashActive) {
    bundleParts.push(`(() => {
      try {
        if (typeof document !== 'undefined') {
          const st = document.getElementById('agy-macos-anti-flash');
          if (st) st.remove();
          if (document.documentElement && (document.documentElement.style.background === 'rgb(0, 0, 0)' || document.documentElement.style.background === '#000000')) {
            document.documentElement.style.background = '';
          }
          if (document.body && (document.body.style.background === 'rgb(0, 0, 0)' || document.body.style.background === '#000000')) {
            document.body.style.background = '';
          }
        }
      } catch (_) {}
    })();`);
  } else {
    // 🍎 macOS/未打补丁宿主专属零闪白防线：官方遮罩移走与前端动效挂载之间，绝对不漏白底
    bundleParts.push(`(() => {
      try {
        if (typeof document !== 'undefined') {
          const cfg = ${JSON.stringify(config)};
          if (cfg?.enabled !== false && cfg?.features?.themeStyles !== false && cfg?.features?.bootAnimation && !window.__agyMasterBootHandled && !window.__agyHostOverlayActive && !sessionStorage.getItem('__agy_booted__')) {
            document.documentElement.style.background = '#000000';
            if (document.body) document.body.style.background = '#000000';
            if (!document.getElementById('agy-macos-anti-flash')) {
              const st = document.createElement('style');
              st.id = 'agy-macos-anti-flash';
              st.textContent = 'html, body { background: #000000 !important; }';
              (document.head || document.documentElement).appendChild(st);
            }
          }
        }
      } catch (_) {}
    })();`);
  }

  bundleParts.push(`(() => {
    try {
      if (typeof window !== 'undefined' && window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
        const shouldTransparent = ${isBootActiveEffective(config) || isWallpaperSkinActive(config)};
        if (shouldTransparent) {
          window.electronNative.setTitleBarOverlay({
            color: 'rgba(0, 0, 0, 0)',
            symbolColor: '#f8fafc',
            height: 35
          }).catch(() => {});
        }
      }
    } catch (_) {}
  })();`);

  // 全局注入变量
  bundleParts.push(`window.__AG_SKIN_PORT__ = ${HTTP_PORT};`);
  bundleParts.push(`window.__AG_SKIN_VERSION__ = ${JSON.stringify(getLocalPluginVersion())};`);
  bundleParts.push(`window.__AG_SKIN_CONFIG__ = ${JSON.stringify(config)};`);
  bundleParts.push(`window.__AG_SKIN_GLASS_CSS__ = ${JSON.stringify(glassCss)};`);
  bundleParts.push(`window.__AG_SKIN_CRT_CSS__ = ${JSON.stringify(crtCss)};`);

  // 宿主开机动画补丁第 0 毫秒确定性互斥防线 (BUG-024)：
  // 只要 Windows 或 macOS 宿主已注入 loadingOverlay.js 补丁，由主进程原生 WebContentsView 独占接管，
  // 在文档初始化的第 0 毫秒同步立下 __agyMasterBootHandled 铁锁，从源头彻底杜绝前端 DOM 容器并行偷跑与延后壁纸错乱。
  // 在未打补丁的宿主上，开机动效由主窗口 DOM (boot-animation.js) 全程平滑承载，绝不提前压制！
  if (isHostBootPatched && isBootActiveEffective(config)) {
    bundleParts.push(`(() => {
      try {
        window.__agyMasterBootHandled = true;
        sessionStorage.setItem('__agy_booted__', 'true');
        window.__agyBootPlaying = false;
      } catch (_) {}
    })();`);
  }

  // 1. 开机动画模块（优先载入就绪，确保开机最早期捕获播放状态与挂载素材）
  if (bootCode) bundleParts.push(bootCode);

  // 2. 动态壁纸与毛玻璃模块
  bundleParts.push(wallpaperMod);

  // 3. CRT 主题模块（原设置-外观与设置-模型注入已由独立侧边栏面板替代，不再修改原生设置页）
  bundleParts.push(crtMod);

  // 4. 汉化与多语言模块（由 window.__agyI18n 动态控制语言切换）
  const hansCode = readClientModule('client/modules/i18n-engine.js');
  if (hansCode) bundleParts.push(hansCode);

  // 5. 启动主入口
  bundleParts.push(indexMod);

  return bundleParts.join('\n\n');
}

// 6. CDP 探测与注入
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

// 6. 活跃 CDP 会话管理与持续巡检保活 (Persistent Keep-Alive & Auto-Heal)
let browserWs = null;
let currentDevToolsPort = null;
let reconnectTimer = null;
let healthCheckTimer = null;

function createCdpSession(target, port) {
  const targetId = target.id || target.targetId;
  const wsUrl = target.webSocketDebuggerUrl || (port ? `ws://127.0.0.1:${port}/devtools/page/${targetId}` : null);

  if (!wsUrl) {
    console.warn(`[Skin Engine] Missing wsUrl for target ${targetId}`);
    return null;
  }

  let ws;
  try {
    ws = new WebSocket(wsUrl);
  } catch (e) {
    console.warn(`[Skin Engine] WebSocket creation failed for ${targetId}:`, e.message);
    return null;
  }

  let idCounter = 1;
  const pendingCalls = new Map();

  function send(method, params = {}) {
    return new Promise((res, rej) => {
      if (ws.readyState !== WebSocket.OPEN) {
        return rej(new Error(`WebSocket not open (state: ${ws.readyState})`));
      }
      const callId = idCounter++;
      pendingCalls.set(callId, { res, rej });
      ws.send(JSON.stringify({ id: callId, method, params }));
    });
  }

  const session = {
    targetId,
    ws,
    send,
    isHealthy: false,
    injecting: false,
    createdAt: Date.now(),
    unhealthyCount: 0
  };

  function buildTaggedClientBundle() {
    const rawBundle = buildClientBundle();
    const bundleHash = computeBundleHash(rawBundle);
    return {
      bundleHash,
      bundle: `${rawBundle}\n;window.__AG_SKIN_BUNDLE_HASH__ = ${JSON.stringify(bundleHash)};`
    };
  }

  async function refreshNewDocScript(bundleInfo) {
    const { bundleHash, bundle } = bundleInfo || buildTaggedClientBundle();
    if (session.lastScriptId && session.lastBundleHash === bundleHash) {
      return bundleHash;
    }
    await send('Page.enable');
    // 保持长连接下的全生命周期自动预载（仅在脚本内容变更时重建，避免重复注册执行）
    if (session.lastScriptId) {
      try {
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: session.lastScriptId });
      } catch (_) {}
      session.lastScriptId = null;
    }
    const addRes = await send('Page.addScriptToEvaluateOnNewDocument', { source: bundle });
    if (addRes && addRes.identifier) {
      session.lastScriptId = addRes.identifier;
    }
    session.lastBundleHash = bundleHash;
    return bundleHash;
  }
  session.refreshNewDocScript = refreshNewDocScript;

  async function executeInjection(options = {}) {
    if (session.injecting) return;
    session.injecting = true;
    try {
      const bundleInfo = buildTaggedClientBundle();
      await send('Page.enable');
      await send('Runtime.enable');
      await refreshNewDocScript(bundleInfo);

      if (!options.forceEvaluate) {
        try {
          const attachCheck = await send('Runtime.evaluate', {
            expression: 'window.__AG_SKIN_ATTACHED__ ? (window.__AG_SKIN_BUNDLE_HASH__ || "__legacy__") : ""',
            returnByValue: true
          });
          if (attachCheck?.result?.value === bundleInfo.bundleHash) {
            session.isHealthy = true;
            return;
          }
        } catch (_) {}
      }

      // 立即对当前 DOM 树执行挂载
      await send('Runtime.evaluate', { expression: bundleInfo.bundle, returnByValue: true });
      session.isHealthy = true;
      console.log(`[Skin Engine] Successfully attached skin to target ${targetId}`);
    } catch (err) {
      console.warn(`[Skin Engine] Injection error on ${targetId}:`, err.message);
    } finally {
      session.injecting = false;
    }
  }

  function clearSessionAntiFlash() {
    if (session.antiFlashTimer) {
      clearTimeout(session.antiFlashTimer);
      session.antiFlashTimer = null;
    }
    if (ws.readyState === WebSocket.OPEN) {
      send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
      send('Runtime.evaluate', {
        expression: `(() => {
          try {
            const st = document.getElementById('agy-macos-anti-flash');
            if (st) st.remove();
            if (document.documentElement && (document.documentElement.style.background === 'rgb(0, 0, 0)' || document.documentElement.style.background === '#000000')) {
              document.documentElement.style.background = '';
            }
            if (document.body && (document.body.style.background === 'rgb(0, 0, 0)' || document.body.style.background === '#000000')) {
              document.body.style.background = '';
            }
          } catch (_) {}
        })()`
      }).catch(() => {});
    }
  }
  session.clearAntiFlash = clearSessionAntiFlash;

  ws.onopen = async () => {
    console.log(`[Skin Engine] CDP session opened for target ${targetId} (${target.title || target.url || ''})`);

    // 全平台未打补丁宿主对称零闪白防线：仅在未打 loadingOverlay.js 补丁且尚未过开屏阶段时激活，绝不将已接管或已完成启动的首页锁死在纯黑底板下
    try {
      const cfg = readConfig();
      const hostPatched = isHostBootOverlayPatched();
      const nativeSplashActive = !!readActiveMacLauncherSplashState();
      let alreadyBooted = hostPatched || nativeSplashActive;
      if (!alreadyBooted) {
        try {
          const bootCheck = await send('Runtime.evaluate', {
            expression: `(() => {
              try {
                return !!(window.__agyMasterBootHandled || window.__agyHostOverlayActive || sessionStorage.getItem('__agy_booted__'));
              } catch (_) { return false; }
            })()`,
            returnByValue: true
          });
          alreadyBooted = !!bootCheck?.result?.value;
        } catch (_) {}
      }

      if (!hostPatched && isBootActiveEffective(cfg) && !alreadyBooted) {
        await send('Emulation.setDefaultBackgroundColorOverride', {
          color: { r: 0, g: 0, b: 0, a: 1 }
        });
        await send('Runtime.evaluate', {
          expression: `(() => {
            try {
              if (sessionStorage.getItem('__agy_booted__')) return;
              document.documentElement.style.background = '#000000';
              if (document.body) document.body.style.background = '#000000';
              if (!document.getElementById('agy-macos-anti-flash')) {
                const st = document.createElement('style');
                st.id = 'agy-macos-anti-flash';
                st.textContent = 'html, body { background: #000000 !important; }';
                (document.head || document.documentElement).appendChild(st);
              }
            } catch (_) {}
          })()`
        });
        if (session.antiFlashTimer) clearTimeout(session.antiFlashTimer);
        session.antiFlashTimer = setTimeout(() => {
          session.antiFlashTimer = null;
          if (ws.readyState !== WebSocket.OPEN) return;
          send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
          send('Runtime.evaluate', {
            expression: `(() => {
              try {
                if (window.__agyBootPlaying) return;
                const st = document.getElementById('agy-macos-anti-flash');
                if (st) st.remove();
                if (document.documentElement && (document.documentElement.style.background === 'rgb(0, 0, 0)' || document.documentElement.style.background === '#000000')) {
                  document.documentElement.style.background = '';
                }
                if (document.body && (document.body.style.background === 'rgb(0, 0, 0)' || document.body.style.background === '#000000')) {
                  document.body.style.background = '';
                }
              } catch (_) {}
            })()`
          }).catch(() => {});
        }, 12000);
      } else {
        clearSessionAntiFlash();
      }
    } catch (_) {}

    // 关键优化：WebSocket 握手就绪时按需同步标题栏属性（仅开屏有效或壁纸皮肤激活时透明），绝不向 DOM 预埋多余全屏容器
    try {
      const handshakeCfg = readConfig();
      if (isBootActiveEffective(handshakeCfg) || isWallpaperSkinActive(handshakeCfg)) {
        await send('Runtime.evaluate', {
          expression: `(() => {
            if (window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
              window.electronNative.setTitleBarOverlay({ color: 'rgba(0, 0, 0, 0)', symbolColor: '#f8fafc', height: 35 }).catch(() => {});
            }
          })()`
        });
      }
    } catch (_) {}
    await applyPendingLauncherWindowIntent(send);
    await executeInjection();
    notifyMacLauncherSplashReadyAfterPaint(send, readConfig()).catch(() => {});
  };

  ws.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.id && pendingCalls.has(msg.id)) {
        const { res, rej } = pendingCalls.get(msg.id);
        pendingCalls.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
        return;
      }

      // 页面导航或加载完成时的智能保活检查（仅限顶层 frame，子 iframe/webview 不重复触发注入）
      if (msg.method === 'Page.frameNavigated') {
        if (msg.params?.frame?.parentId) return;
        await executeInjection({ forceEvaluate: false });
      } else if (msg.method === 'Page.loadEventFired') {
        await executeInjection({ forceEvaluate: false });
      }
    } catch (e) {}
  };

  function releaseSessionEntry() {
    if (session.antiFlashTimer) {
      clearTimeout(session.antiFlashTimer);
      session.antiFlashTimer = null;
    }
    if (activeSessions.get(targetId) === session) {
      activeSessions.delete(targetId);
    }
  }

  ws.onclose = () => {
    console.log(`[Skin Engine] CDP session closed for ${targetId}`);
    releaseSessionEntry();
  };

  ws.onerror = (err) => {
    console.warn(`[Skin Engine] CDP session error on ${targetId}:`, err.message || err);
    try { ws.close(); } catch (e) {}
    releaseSessionEntry();
  };

  session.checkHealthAndHeal = async () => {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      const result = await send('Runtime.evaluate', {
        expression: `(() => {
          if (typeof window.__agySyncTitleBar === 'function') {
            try { window.__agySyncTitleBar(true); } catch (e) {}
          }
          if (!window.__AG_SKIN_ATTACHED__) return false;
          const bridge = window.__agySkinBridge;
          const cfg = bridge ? bridge.getConfig() : window.__AG_SKIN_CONFIG__;
          // 关键防护：若开机动画正在全屏播放中，判定为健康活跃态，严禁重复注入打断动画或提前挂载壁纸！
          if (window.__agyBootPlaying ||
              document.getElementById('agy-video-boot-host') ||
              document.getElementById('agy-custom-code-boot-host') ||
              document.getElementById('agy-scene-boot-host')) {
            return true;
          }
          const wallCfg = cfg?.features?.dynamicWallpaper;
          const wallType = wallCfg?.sourceType || (wallCfg?.wallpaperDir ? 'scene' : 'video');
          const wallHasSource = wallType === 'video'
            ? !!(wallCfg?.videoPath && String(wallCfg.videoPath).trim())
            : !!(wallCfg?.wallpaperDir && String(wallCfg.wallpaperDir).trim());
          const needWall = cfg?.enabled !== false && cfg?.features?.themeStyles !== false && wallCfg?.enabled === true && wallHasSource;
          const needStyle = needWall;
          if (needWall) {
            const wallElId = wallType === 'web' ? 'agy-dynamic-iframe' : (wallType === 'scene' ? 'agy-dynamic-scene' : 'agy-dynamic-video');
            if (!document.getElementById(wallElId)) return false;
          }
          if (needStyle && !document.getElementById("agy-dynamic-wallpaper-style")) return false;
          if (!needStyle && (document.getElementById("agy-dynamic-wallpaper-style") || document.getElementById("agy-wallpaper-backdrop"))) {
            if (typeof window.__agyApplyFeatures === 'function') {
              try { window.__agyApplyFeatures(cfg); } catch (_) {}
            }
            if (document.getElementById("agy-dynamic-wallpaper-style") || document.getElementById("agy-wallpaper-backdrop")) {
              return false;
            }
          }
          return true;
        })()`,
        returnByValue: true
      });

      const isAlive = result?.result?.value === true;
      if (!isAlive) {
        session.unhealthyCount = (session.unhealthyCount || 0) + 1;
        // 冷启动 20 秒内处于开屏或页面自然装配期，严禁触发暴力重注入打断已有渲染管线
        const ageMs = Date.now() - (session.createdAt || 0);
        if (ageMs > 20000 && session.unhealthyCount >= 3) {
          console.log(`[Skin Engine] Target ${targetId} lost skin or state out-of-sync (3 consecutive fails), auto-healing...`);
          session.unhealthyCount = 0;
          await applyPendingLauncherWindowIntent(send);
    await executeInjection();
    notifyMacLauncherSplashReadyAfterPaint(send, readConfig()).catch(() => {});
        }
      } else {
        session.unhealthyCount = 0;
      }
    } catch (e) {
      // 正在导航中，静默跳过
    }
  };

  return session;
}

// 6.5 精准主窗口 Target 判定（坚决剔除临时原生遮罩、嵌入插件 iframe、DevTools 及外部开发服务）
function isMainAppTarget(target) {
  if (!target) return false;
  if (target.type && target.type !== 'page') return false;
  const url = (target.url || '').trim();
  const title = (target.title || '').trim();

  // 1. 必须排除原生临时 loadingOverlay、嵌入式 iframe、DevTools、扩展、关于页、Blob 及特定插件页
  if (!url ||
      url.startsWith('data:') ||
      url.startsWith('plugin://') ||
      url.startsWith('devtools://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('about:') ||
      url.startsWith('blob:') ||
      url.includes('provisionSplash') ||
      url.includes('/webview/') ||
      url.includes('vscode-webview://')) {
    return false;
  }

  // 2. 严禁误劫持用户本地起的服务或本地 OAuth/认证回调页
  if (url.includes('localhost') || /127\.0\.0\.1:(?!0\b)\d+\/(?:admin|api|debug|test|app|dashboard|callback|oauth|auth|login|signin|sso)/i.test(url)) {
    return false;
  }

  // 3. 必须为主应用实际工作区官方 URL 规范 (主窗口回环动态端口根路径或 vscode-file)
  const isWorkbenchHost = /^https?:\/\/127\.0\.0\.1:\d+(?:\/.*)?$/i.test(url);
  const isVscodeFile = url.startsWith('vscode-file://vscode-app/');
  if (!isWorkbenchHost && !isVscodeFile) {
    return false;
  }

  // 4. 标题有效时二次校验官方 IDE 标识，坚决杜绝第三方 Tab 注入（冷启动空标题根路径保留放行）
  if (title) {
    const isAgyTitle = /(?:^|[\s\-—•·])Antigravity(?:\s|$)/i.test(title);
    if (!isAgyTitle) return false;
  }

  return true;
}

// 6.6 原生 Loading 遮罩静默纯黑守护：
// 在官方原生遮罩（did-finish-load 即将拔除，通常仅存活 800ms~1s）期间，将其底色置纯黑并隐藏白色 Logo，
// 物理级消除任何刺眼白闪与官方脉冲跳变。
// 核心架构原则：绝不在会被宿主提前强制卸载的临时原生遮罩中塞入耗时数秒的开机视频；
// 完整的开机引导动效由主窗口 DOM (boot-animation.js) 稳定且具备生命周期闭环地呈现。
const neutralizedLoadingTargets = new Set();

function handleNativeLoadingOverlay(target, port) {
  const targetId = target.id || target.targetId;
  if (!targetId || neutralizedLoadingTargets.has(targetId)) return;
  neutralizedLoadingTargets.add(targetId);

  // 若宿主已打入自研 loadingOverlay 补丁（Windows 或 macOS），主进程原生接管，绝不重复介入
  const isHostPatched = isHostBootOverlayPatched();
  if (isHostPatched) return;

  const wsUrl = target.webSocketDebuggerUrl || (port ? `ws://127.0.0.1:${port}/devtools/page/${targetId}` : null);
  if (!wsUrl) return;

  try {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      console.log(`[Skin Engine] Neutralizing native loadingOverlay (${targetId}) to pure black...`);
      const neutralizeScript = `
        try {
          document.documentElement.style.background = '#000000';
          if (document.body) document.body.style.background = '#000000';
          const oldLogo = document.querySelector('.logo') || document.querySelector('svg');
          const hadLogo = !!oldLogo;
          if (oldLogo) oldLogo.remove();
          if (hadLogo && document.body && !document.getElementById('agy-native-loading-pill')) {
            const st = document.createElement('style');
            st.textContent = '@keyframes agyNativeSpin{to{transform:rotate(360deg)}}';
            (document.head || document.documentElement).appendChild(st);
            const pill = document.createElement('div');
            pill.id = 'agy-native-loading-pill';
            pill.style.cssText = 'position:fixed;bottom:28px;right:32px;padding:8px 18px;border-radius:9999px;background:rgba(15,23,42,0.9);border:1px solid rgba(52,211,153,0.45);color:rgba(255,255,255,0.88);font-size:13px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;gap:10px;box-shadow:0 8px 32px rgba(0,0,0,0.5);z-index:99999;';
            pill.innerHTML = '<div style="width:14px;height:14px;border:2px solid rgba(56,189,248,0.25);border-top-color:#38bdf8;border-radius:50%;animation:agyNativeSpin 0.8s linear infinite;flex-shrink:0;"></div><span>系统启动中...</span>';
            document.body.appendChild(pill);
          }
        } catch (_) {}
      `;
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression: neutralizeScript }
      }));
      setTimeout(() => {
        try { ws.close(); } catch (_) {}
      }, 1000);
    };

    ws.onclose = () => {
      // 保持已处理标记，仅当 targetDestroyed 发生时再做清理，避免重连循环刷屏
    };

    ws.onerror = (err) => {
      console.warn(`[Skin Engine] Native loadingOverlay WebSocket error:`, err.message || err);
    };
  } catch (err) {
    console.warn(`[Skin Engine] Failed to attach native loading overlay:`, err.message || err);
  }
}

// 7. 纯事件驱动核心：Browser 级别长连接与 0 轮询目标发现 (0% CPU Idle)
console.log('[Skin Engine] Antigravity Skin daemon active in Event-Driven mode (0% idle CPU).');

const sidecarBootStartTime = Date.now();
function getAdaptiveReconnectDelay() {
  // 冷启动黄金 8 秒内：采用 100ms 极速快频探测，直接砍掉原先 2 秒盲等等待！
  if (Date.now() - sidecarBootStartTime < 8000) {
    return 100;
  }
  return 2000;
}

function scheduleReconnect(delayMs) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const finalDelay = delayMs !== undefined ? delayMs : getAdaptiveReconnectDelay();
  reconnectTimer = setTimeout(() => {
    ensureEventDrivenEngine();
  }, finalDelay);
}

async function connectBrowserTarget(port) {
  if (browserWs && (browserWs.readyState === WebSocket.OPEN || browserWs.readyState === WebSocket.CONNECTING)) {
    return;
  }
  currentDevToolsPort = port;

  let versionInfo = null;
  try {
    versionInfo = await fetchJson(`http://127.0.0.1:${port}/json/version`);
  } catch (err) {
    scheduleReconnect(2000);
    return;
  }

  const browserWsUrl = versionInfo?.webSocketDebuggerUrl;
  if (!browserWsUrl || !/^wss?:\/\/(127\.0\.0\.1|localhost):\d+\//i.test(browserWsUrl)) {
    scheduleReconnect(2000);
    return;
  }

  try {
    const ws = new WebSocket(browserWsUrl);
    browserWs = ws;

    ws.onopen = () => {
      console.log(`[Skin Engine] Browser-level CDP connected on port ${port}. Event-driven mode active (0% idle CPU).`);
      // 订阅全域 Target 事件推送（0 轮询，由 Chromium 在窗口创建或销毁时主动推送）
      ws.send(JSON.stringify({
        id: 1,
        method: 'Target.setDiscoverTargets',
        params: { discover: true }
      }));
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        const method = msg.method;
        if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
          const info = msg.params?.targetInfo;
          if (info) {
            const url = (info.url || '').trim();
            // 动态接管原生 loadingOverlay 遮罩（若 Windows 或 macOS 宿主已注入 loadingOverlay.js 补丁，由主进程独占管理，严禁外部重复介入）
            const isHostPatched = isHostBootOverlayPatched();
            const lowerUrl = url.toLowerCase();
            if (!isHostPatched && url.startsWith('data:') && (lowerUrl.includes('logo') || lowerUrl.includes('svg') || lowerUrl.includes('doctype') || lowerUrl.includes('%3c') || lowerUrl.includes('%23ffffff') || lowerUrl.includes('%23fafafa'))) {
              handleNativeLoadingOverlay(info, port);
            } else if (isMainAppTarget(info)) {
              const targetId = info.targetId;
              let session = activeSessions.get(targetId);
              const state = session?.ws?.readyState;
              if (!session || (state !== WebSocket.OPEN && state !== WebSocket.CONNECTING)) {
                if (session?.ws && state !== WebSocket.CLOSED) {
                  try { session.ws.close(); } catch (_) {}
                }
                const fullTarget = {
                  id: targetId,
                  targetId: targetId,
                  type: info.type,
                  title: info.title,
                  url: info.url,
                  webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}`
                };
                session = createCdpSession(fullTarget, port);
                if (session) {
                  activeSessions.set(targetId, session);
                }
              }
            }
          }
        } else if (method === 'Target.targetDestroyed') {
          const targetId = msg.params?.targetId;
          if (targetId) {
            neutralizedLoadingTargets.delete(targetId);
            if (activeSessions.has(targetId)) {
              const session = activeSessions.get(targetId);
              try { session.ws.close(); } catch (_) {}
              activeSessions.delete(targetId);
              console.log(`[Skin Engine] Target destroyed via event: ${targetId}`);
            }
          }
        }
      } catch (_) {}
    };

    ws.onclose = () => {
      console.log('[Skin Engine] Browser-level CDP connection closed.');
      browserWs = null;
      scheduleReconnect();
    };

    ws.onerror = (err) => {
      console.warn('[Skin Engine] Browser-level CDP error:', err.message || err);
      try { ws.close(); } catch (_) {}
      browserWs = null;
      scheduleReconnect();
    };
  } catch (err) {
    browserWs = null;
    scheduleReconnect();
  }
}

let portFileWatcher = null;
function setupPortFileWatcher() {
  if (portFileWatcher) return;
  try {
    const portFile = getDevToolsPortPath();
    const dir = path.dirname(portFile);
    if (fs.existsSync(dir)) {
      portFileWatcher = fs.watch(dir, (eventType, filename) => {
        if (filename === 'DevToolsActivePort') {
          // 操作系统内核事件驱动：端口文件一旦创建或更新，0 毫秒即刻连接！
          ensureEventDrivenEngine();
        }
      });
      portFileWatcher.on('error', () => {
        try { portFileWatcher.close(); } catch (_) {}
        portFileWatcher = null;
      });
    }
  } catch (_) {}
}

async function ensureEventDrivenEngine() {
  const portFile = getDevToolsPortPath();
  if (!fs.existsSync(portFile)) {
    setupPortFileWatcher();
    scheduleReconnect();
    return;
  }

  let port = null;
  try {
    const raw = fs.readFileSync(portFile, 'utf8');
    const p = parseInt(raw.split(/\r?\n/)[0].trim(), 10);
    if (!isNaN(p) && p > 0) port = p;
  } catch (e) {
    scheduleReconnect();
    return;
  }

  if (!port) {
    scheduleReconnect();
    return;
  }

  if (browserWs && currentDevToolsPort !== port) {
    try { browserWs.close(); } catch (_) {}
    browserWs = null;
  }

  if (!browserWs || browserWs.readyState !== WebSocket.OPEN) {
    await connectBrowserTarget(port);
  }
}

// 启动内核文件监听与事件引擎
setupPortFileWatcher();
ensureEventDrivenEngine();

// 极温和保活巡检（每 4 秒检查一次，没有活跃窗口时完全不做 DOM 运算，0% CPU）
if (healthCheckTimer) clearInterval(healthCheckTimer);
healthCheckTimer = setInterval(async () => {
  if (!browserWs || browserWs.readyState !== WebSocket.OPEN) {
    await ensureEventDrivenEngine();
  }
  if (activeSessions.size > 0) {
    for (const [id, session] of activeSessions.entries()) {
      if (session && session.checkHealthAndHeal) {
        await session.checkHealthAndHeal();
      }
    }
  }
}, 4000);

// 8. 优雅退出与资源清理（杜绝重启客户端时形成僵尸进程占用端口）
function gracefulShutdown(signal) {
  console.log(`[Skin Engine] Received ${signal}, cleanly shutting down...`);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (healthCheckTimer) clearInterval(healthCheckTimer);
  if (portFileWatcher) {
    try { portFileWatcher.close(); } catch (_) {}
    portFileWatcher = null;
  }
  if (browserWs) {
    try { browserWs.close(); } catch (_) {}
    browserWs = null;
  }
  for (const [id, session] of activeSessions.entries()) {
    try { session.ws.close(); } catch (e) {}
  }
  activeSessions.clear();
  neutralizedLoadingTargets.clear();
  try {
    server.close(() => {
      process.exit(0);
    });
  } catch (e) {
    process.exit(0);
  }
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));
}

