import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn, execFile } from 'node:child_process';
import {
  findOriginalResourcesDir,
  detectAsarPatchState,
  writeJsonAtomic,
  patchWindowsShortcuts,
  syncMacManualReinstallIfNeeded,
  inspectMacClientSignature,
  normalizeMacLauncherMode
} from '../../scripts/platform-host.mjs';
import {
  PLUGIN_ROOT,
  CONFIG_FILE,
  SELF_HEAL_STATE_FILE,
  PATCH_SENTINEL_FILE,
  MAC_SPLASH_STATE_FILE,
  LAUNCHER_WINDOW_INTENT_FILE,
  getDevToolsPortPath,
  readConfig,
  isWallpaperSkinActive
} from './config.mjs';

// Sidecar runs inside Electron host where fs may intercept *.asar reads; prefer original-fs.
const nodeRequire = createRequire(import.meta.url);
let rawFs = fs;
try { rawFs = nodeRequire('original-fs'); } catch (_) { rawFs = fs; }

let bootPatchCache = { at: 0, value: null };
let signatureCache = { at: 0, key: '', value: null };
let restoreInProgressUntil = 0;
let initialKernelSynced = false;
let sentinelNotifiedThisSession = false;
let lastAppliedWindowIntentToken = '';
let lastAppliedWindowIntentSeq = 0;

export function readFileRaw(filePath) {
  try {
    return rawFs.readFileSync(filePath);
  } catch (_) {
    return fs.readFileSync(filePath);
  }
}

export function locateAntigravityResources() {
  return findOriginalResourcesDir({ platform: process.platform, home: os.homedir(), env: process.env });
}

export function invalidateStatusCaches() {
  bootPatchCache = { at: 0, value: null };
  signatureCache = { at: 0, key: '', value: null };
}

export function markRestoreInProgress(durationMs = 20000) {
  restoreInProgressUntil = durationMs > 0 ? Date.now() + durationMs : 0;
}

export function resolvePatchNodeAndEnv({ skipKill = false, skipRelaunch = false } = {}) {
  const cleanEnv = { ...process.env };
  for (const key of [
    'ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'NODE_OPTIONS', 'NODE_ENV',
    'ATOM_SHELL_INTERNAL_RUN_AS_NODE', 'ANTIGRAVITY_LS_ADDRESS', 'ANTIGRAVITY_CSRF_TOKEN',
    'SKIP_KILL', 'SKIP_RELAUNCH'
  ]) {
    delete cleanEnv[key];
  }
  if (skipKill) cleanEnv.SKIP_KILL = '1';
  if (skipRelaunch) cleanEnv.SKIP_RELAUNCH = '1';

  const home = os.homedir();
  const extraPaths = [];
  if (process.platform === 'darwin') {
    extraPaths.push('/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(home, '.local', 'bin'));
    try {
      const nvmDir = path.join(home, '.nvm', 'versions', 'node');
      if (fs.existsSync(nvmDir)) {
        for (const v of fs.readdirSync(nvmDir).sort().reverse()) {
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

function getStatMtimeSafe(filePath) {
  try {
    return String(rawFs.statSync(filePath).mtimeMs || 0);
  } catch (_) {
    try { return String(fs.statSync(filePath).mtimeMs || 0); } catch (__) { return '0'; }
  }
}

export function getClientSignatureCached(force = false, resourcesDir = '') {
  if (process.platform !== 'darwin') {
    return { supported: false, platform: process.platform, status: 'unsupported' };
  }
  const dir = resourcesDir || locateAntigravityResources() || '';
  const asarMtime = dir ? getStatMtimeSafe(path.join(dir, 'app.asar')) : '0';
  const codeResMtime = dir ? getStatMtimeSafe(path.resolve(dir, '..', '_CodeSignature', 'CodeResources')) : '0';
  const cacheKey = `${dir}|${asarMtime}|${codeResMtime}`;
  const now = Date.now();
  if (!force && signatureCache.value && signatureCache.key === cacheKey && (now - signatureCache.at < 60000)) {
    return signatureCache.value;
  }
  const value = inspectMacClientSignature({ verify: true });
  signatureCache = { at: now, key: cacheKey, value };
  return value;
}

export function ensureKernelInjectionSyncedWithHost(cfgObj) {
  if (initialKernelSynced || !cfgObj || typeof cfgObj !== 'object') return cfgObj;
  initialKernelSynced = true;
  if (!cfgObj.features || typeof cfgObj.features !== 'object') cfgObj.features = {};

  let rawUserCfg = null;
  if (fs.existsSync(CONFIG_FILE)) {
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

export function getBootPatchStatus(force = false) {
  const now = Date.now();
  if (!force && bootPatchCache.value && now - bootPatchCache.at < 5000) {
    return bootPatchCache.value;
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
  if (patched && !kernelInjection && Date.now() > restoreInProgressUntil) {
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
    state = kernelInjection
      ? (fullyPatched ? 'ok' : 'patch_missing')
      : (cdpAvailable ? 'ok' : 'cdp_inactive');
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
  bootPatchCache = { at: now, value };
  return value;
}

export function isHostBootOverlayPatched(force = false) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
  return !!getBootPatchStatus(force).patched;
}

export function getAntigravityClientVersion(resourcesDir) {
  if (!resourcesDir) return '';
  for (const rel of [
    path.join('app.asar', 'package.json'),
    path.join('app', 'package.json'),
    path.join('app.asar', 'product.json'),
    path.join('app', 'product.json')
  ]) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(resourcesDir, rel), 'utf8'));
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

export function runBootPatchSentinel(httpPort) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const cfg = ensureKernelInjectionSyncedWithHost(readConfig());
  if (process.platform === 'darwin') {
    try { syncMacManualReinstallIfNeeded({ isInsideHost: true }); } catch (_) {}
  }

  const status = getBootPatchStatus(true);
  const kernelInjection = status.kernelInjection === true;
  const currentVersion = getAntigravityClientVersion(locateAntigravityResources());
  let prev = {};
  try {
    if (fs.existsSync(PATCH_SENTINEL_FILE)) prev = JSON.parse(fs.readFileSync(PATCH_SENTINEL_FILE, 'utf8'));
  } catch (_) {}

  const prevVersion = typeof prev.lastClientVersion === 'string' ? prev.lastClientVersion.trim() : '';
  const versionChanged = Boolean(currentVersion && prevVersion && currentVersion !== prevVersion);

  let shortcutsAutoPatched = false;
  if (!kernelInjection && process.platform === 'win32' && !status.cdpAvailable) {
    try {
      const lnkRes = patchWindowsShortcuts({ pluginRoot: PLUGIN_ROOT });
      shortcutsAutoPatched = !!(lnkRes.ok && (lnkRes.updated > 0 || lnkRes.userCreated > 0));
    } catch (_) {}
  }

  try {
    writeJsonAtomic(PATCH_SENTINEL_FILE, {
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
    });
  } catch (_) {}

  // Hard gate: only prompt kernel repair when kernelInjection is explicitly enabled and client version changed.
  if (!kernelInjection || !versionChanged || sentinelNotifiedThisSession) return;

  sentinelNotifiedThisSession = true;
  const zh = cfg?.features?.chineseLocalization !== false;
  const msg = zh
    ? `检测到 Antigravity 已更新（${prevVersion} → ${currentVersion}），内核防白闪补丁被覆盖，是否重新合入？`
    : `Antigravity updated (${prevVersion} → ${currentVersion}) and kernel patch was overwritten. Re-apply now?`;

  if (process.platform === 'darwin') {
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
    try { spawn('osascript', ['-e', osa], { detached: true, stdio: 'ignore' }).unref(); } catch (_) {}
  } else if (process.platform === 'win32') {
    const ps = `Add-Type -AssemblyName System.Windows.Forms; $r = [System.Windows.Forms.MessageBox]::Show('${msg}', 'Antigravity Skin', 'YesNo', 'Information'); if ($r -eq 'Yes') { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:${httpPort}/api/patch-boot' | Out-Null }`;
    try {
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
    } catch (_) {}
  }
}

// =========================================================================
// Native Splash Launcher State & Window Bounds Handoff
// =========================================================================
export function readActiveLauncherSplashEntry({ includeReady = false } = {}) {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  try {
    if (!fs.existsSync(MAC_SPLASH_STATE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
    if (!data || data.dismissed) return null;
    if (!includeReady && data.ready) return null;
    const ageMs = Date.now() - Number(data.startedAt || 0);
    const maxAgeMs = includeReady ? 10 * 60 * 1000 : 60000;
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs) return null;
    if (Number.isInteger(data.launcherPid) && data.launcherPid > 0) {
      try { process.kill(data.launcherPid, 0); } catch (_) { return null; }
    }
    return data;
  } catch (_) {
    return null;
  }
}

export function readActiveMacLauncherSplashState() {
  const data = readActiveLauncherSplashEntry({ includeReady: true });
  return (data && data.bootHandledByLauncher) ? data : null;
}

export function isMacSplashDragProxyActive() {
  if (process.platform !== 'darwin') return false;
  return Boolean(readActiveLauncherSplashEntry({ includeReady: true }));
}

export function isMacSplashBlackBackingActive() {
  if (process.platform !== 'darwin') return false;
  const entry = readActiveLauncherSplashEntry({ includeReady: true });
  return Boolean(entry && entry.bootAnimationActive);
}

export function markMacLauncherSplashReady() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  try {
    if (!fs.existsSync(MAC_SPLASH_STATE_FILE)) return;
    const data = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
    if (!data || data.ready) return;
    writeJsonAtomic(MAC_SPLASH_STATE_FILE, { ...data, ready: true, readyAt: Date.now() });
  } catch (_) {}
}

export function markMacLauncherSplashDismissed(launchToken = '') {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return;
  try {
    if (!fs.existsSync(MAC_SPLASH_STATE_FILE)) return;
    const data = JSON.parse(fs.readFileSync(MAC_SPLASH_STATE_FILE, 'utf8'));
    if (!data) return;
    if (launchToken && data.launchToken && data.launchToken !== launchToken) return;
    writeJsonAtomic(MAC_SPLASH_STATE_FILE, { ...data, ready: true, dismissed: true, dismissedAt: Date.now() });
  } catch (_) {}
}

export function readActiveLauncherWindowIntent() {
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

export async function applyWindowMoveToSession(send, x, y) {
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

export function isStaleWindowIntent(launchToken, seq) {
  return Boolean(
    launchToken &&
    launchToken === lastAppliedWindowIntentToken &&
    seq > 0 &&
    seq < lastAppliedWindowIntentSeq
  );
}

export function recordWindowIntent(launchToken, seq) {
  if (launchToken) lastAppliedWindowIntentToken = launchToken;
  if (seq > 0) lastAppliedWindowIntentSeq = seq;
}

export async function applyPendingLauncherWindowIntent(send) {
  const intent = readActiveLauncherWindowIntent();
  if (!intent || isStaleWindowIntent(intent.launchToken, intent.seq)) return false;
  const ok = await applyWindowMoveToSession(send, intent.x, intent.y);
  if (ok) recordWindowIntent(intent.launchToken, intent.seq);
  return ok;
}

export async function notifyMacLauncherSplashReadyAfterPaint(send, cfg) {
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
            expression: `Boolean(document.getElementById('agy-video-boot-host') || document.getElementById('agy-custom-code-boot-host') || document.getElementById('agy-boot-overlay') || document.getElementById('agy-macos-anti-flash'))`,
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

  if (isWallpaperSkinActive(cfg) && typeof send === 'function') {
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

export function pickDirectoryNative(title = '选择素材库根目录') {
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
        resolve((err || !stdout) ? null : stdout.trim());
      });
    } else if (process.platform === 'darwin') {
      const osaScript = `POSIX path of (choose folder with prompt "${String(title || '选择素材库根目录').replace(/"/g, '\\"')}")`;
      execFile('osascript', ['-e', osaScript], { timeout: 120000 }, (err, stdout) => {
        resolve((err || !stdout) ? null : stdout.trim());
      });
    } else {
      resolve(null);
    }
  });
}
