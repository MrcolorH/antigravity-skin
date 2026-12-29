import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { isSubPath } from './wallpaper-library.mjs';
import { writeJsonAtomic, normalizeMacLauncherMode } from '../../scripts/platform-host.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
export const CONFIG_FILE = path.join(PLUGIN_ROOT, 'config', 'config.json');
export const DEFAULT_CONFIG_FILE = path.join(PLUGIN_ROOT, 'config.default.json');
export const ASSETS_DIR = path.join(PLUGIN_ROOT, 'assets');
export const SCRIPTS_DIR = path.join(ASSETS_DIR, 'scripts');
export const VIDEOS_DIR = path.join(ASSETS_DIR, 'videos');
export const WALLPAPER_VIDEOS_DIR = path.join(VIDEOS_DIR, 'wallpaper');
export const BOOT_VIDEOS_DIR = path.join(VIDEOS_DIR, 'boot');

export const SELF_HEAL_STATE_FILE = path.join(PLUGIN_ROOT, 'state', 'boot-patch.json');
export const PATCH_SENTINEL_FILE = path.join(PLUGIN_ROOT, 'state', 'patch-sentinel.json');

const SIDECAR_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin');
export const MAC_SPLASH_STATE_FILE = path.join(SIDECAR_DATA_DIR, 'launcher-splash-state.json');
export const LAUNCHER_WINDOW_INTENT_FILE = path.join(SIDECAR_DATA_DIR, 'launcher-window-intent.json');
export const SKIN_ENGINE_PORT_FILE = path.join(SIDECAR_DATA_DIR, 'skin-engine-port.json');

export const WALLPAPER_FIT_MODES = new Set(['auto', 'cover', 'contain', 'fill', 'blur']);
export const WALLPAPER_FIT_POSITIONS = new Set([
  'center', 'top', 'bottom', 'left', 'right',
  'top left', 'top right', 'bottom left', 'bottom right'
]);

export function ensureAssetDirs() {
  for (const dir of [SCRIPTS_DIR, VIDEOS_DIR, WALLPAPER_VIDEOS_DIR, BOOT_VIDEOS_DIR]) {
    if (!fs.existsSync(dir)) {
      try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    }
  }
}

export function getDevToolsPortPath() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appdata, 'Antigravity', 'DevToolsActivePort');
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdgConfig, 'Antigravity', 'DevToolsActivePort');
}

export function getLocalPluginVersion() {
  try {
    const p = path.join(PLUGIN_ROOT, 'plugin.json');
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      return data.version || '0.0.1';
    }
  } catch (_) {}
  return '0.0.1';
}

export function toBase64Url(str) {
  return Buffer.from(String(str), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64Url(str) {
  try {
    return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch (_) {
    return '';
  }
}

export function buildDefaultConfig() {
  return {
    enabled: true,
    features: {
      kernelInjection: false,
      macLauncherMode: 'agent',
      macSplashSeamlessDrag: false,
      bootAnimation: false,
      bootAnimationConfig: {
        type: 'video',
        customCodePath: '',
        videoPath: '',
        wallpaperDir: '',
        previewFile: '',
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
        fit: 'cover',
        fitMigrated: true,
        fitPosition: 'center',
        fps: 60,
        renderDpr: 1.0,
        sceneRenderer: 'dynamic',
        sceneScripts: true,
        wallpaperUserProperties: {},
        wallpaperInteraction: {
          enabled: true,
          modifierKey: 'alt',
          showHud: true,
          enableWheel: true
        }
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

export function normalizeConfig(raw) {
  const base = buildDefaultConfig();
  if (!raw || typeof raw !== 'object') return base;

  const out = { ...base, ...raw };
  out.features = { ...base.features, ...(raw.features || {}) };

  const rawDw = raw.features?.dynamicWallpaper || {};
  out.features.dynamicWallpaper = {
    ...base.features.dynamicWallpaper,
    ...rawDw,
    sceneScripts: true,
    wallpaperUserProperties: {
      ...(base.features.dynamicWallpaper.wallpaperUserProperties || {}),
      ...(rawDw.wallpaperUserProperties || {})
    },
    wallpaperInteraction: {
      ...base.features.dynamicWallpaper.wallpaperInteraction,
      ...(rawDw.wallpaperInteraction && typeof rawDw.wallpaperInteraction === 'object' ? rawDw.wallpaperInteraction : {})
    }
  };

  out.features.bootAnimationConfig = {
    ...base.features.bootAnimationConfig,
    ...(raw.features?.bootAnimationConfig || {})
  };

  const lib = raw.features?.externalWallpaperLibrary || {};
  const libCfg = {
    ...base.features.externalWallpaperLibrary,
    ...lib,
    mountedFolders: Array.isArray(lib.mountedFolders) ? lib.mountedFolders.filter(Boolean) : []
  };
  try {
    if (libCfg.libraryPath) {
      libCfg.libraryPath = path.resolve(String(libCfg.libraryPath).trim().replace(/^["']|["']$/g, ''));
    }
    libCfg.mountedFolders = libCfg.mountedFolders.map(p => {
      try { return path.resolve(String(p).trim()); } catch (_) { return p; }
    });
    const hasNewSwitches = lib.wallpaperEnabled !== undefined || lib.bootEnabled !== undefined;
    const legacyEnabled = lib.enabled === true;
    libCfg.wallpaperEnabled = hasNewSwitches ? lib.wallpaperEnabled === true : legacyEnabled;
    libCfg.bootEnabled = hasNewSwitches ? lib.bootEnabled === true : legacyEnabled;
    delete libCfg.enabled;
  } catch (_) {}
  out.features.externalWallpaperLibrary = libCfg;

  const dash = raw.features?.dashboard || {};
  out.features.dashboard = {
    enabled: dash.enabled !== false,
    inlineEnabled: dash.inlineEnabled !== false
  };
  out.features.kernelInjection = out.features.kernelInjection === true;
  out.features.macLauncherMode = normalizeMacLauncherMode(out.features.macLauncherMode);
  out.features.macSplashSeamlessDrag = out.features.macSplashSeamlessDrag === true;

  const dw = out.features.dynamicWallpaper;
  if (!dw.sourceType) {
    dw.sourceType = dw.wallpaperDir ? 'scene' : 'video';
  }
  const fitRaw = typeof dw.fit === 'string' ? dw.fit.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  dw.fit = (fitRaw && fitRaw !== 'auto' && WALLPAPER_FIT_MODES.has(fitRaw)) ? fitRaw : 'cover';
  dw.fitMigrated = true;
  const posRaw = typeof dw.fitPosition === 'string' ? dw.fitPosition.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  dw.fitPosition = WALLPAPER_FIT_POSITIONS.has(posRaw) ? posRaw : 'center';

  if (rawDw.sceneRenderer === 'eco') {
    dw.sceneRenderer = 'dynamic';
    if (rawDw.fps === undefined) dw.fps = 30;
    if (rawDw.renderDpr === undefined) dw.renderDpr = 0.75;
  } else {
    dw.sceneRenderer = dw.sceneRenderer === 'static' ? 'static' : 'dynamic';
  }
  dw.fps = Number.isFinite(dw.fps) ? Math.max(0, Math.round(dw.fps)) : 60;
  dw.renderDpr = Number.isFinite(dw.renderDpr) ? Math.max(0.5, Math.min(2.0, dw.renderDpr)) : 1.0;
  dw.sceneScripts = dw.sceneScripts === true;

  const boot = out.features.bootAnimationConfig;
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

export function readConfig() {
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

export function writeConfig(newConfig) {
  try {
    writeJsonAtomic(CONFIG_FILE, newConfig);
    return true;
  } catch (e) {
    console.error('[Skin Engine] Failed to write config:', e);
    return false;
  }
}

export function getLibraryConfig(cfg = readConfig()) {
  return cfg.features?.externalWallpaperLibrary || { libraryPath: '', autoScan: true, mountedFolders: [] };
}

export function getAuthorizedRoots(cfg = readConfig()) {
  const lib = getLibraryConfig(cfg);
  const roots = [];
  if (lib.libraryPath) roots.push(path.resolve(lib.libraryPath));
  for (const p of (Array.isArray(lib.mountedFolders) ? lib.mountedFolders : [])) {
    if (p) roots.push(path.resolve(p));
  }
  const currentWallpaperDir = cfg.features?.dynamicWallpaper?.wallpaperDir;
  if (currentWallpaperDir) {
    roots.push(path.resolve(currentWallpaperDir));
  }
  const currentBootDir = cfg.features?.bootAnimationConfig?.wallpaperDir;
  if (currentBootDir) {
    roots.push(path.resolve(currentBootDir));
  }
  return roots;
}

export function isAuthorizedPath(target, cfg) {
  if (!target) return false;
  const abs = path.resolve(target);
  return getAuthorizedRoots(cfg).some(root => isSubPath(root, abs));
}

export function persistLibraryConfig(mutator) {
  const cfg = readConfig();
  if (!cfg.features) cfg.features = {};
  const lib = cfg.features.externalWallpaperLibrary || {};
  lib.mountedFolders = Array.isArray(lib.mountedFolders) ? lib.mountedFolders : [];
  mutator(lib, cfg);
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

export function hasValidWallpaperSource(dw) {
  if (!dw || typeof dw !== 'object') return false;
  const sourceType = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
  if (sourceType === 'video') {
    return !!(dw.videoPath && String(dw.videoPath).trim());
  }
  return !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
}

export function isWallpaperSkinActive(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  if (f.themeStyles === false) return false;
  const dw = f.dynamicWallpaper || {};
  return dw.enabled === true && hasValidWallpaperSource(dw);
}

export function isBootActiveEffective(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  return f.themeStyles !== false && f.bootAnimation === true;
}

/** Determine whether current config requires bundling the heavy WebWallGL shader runtime. */
export function shouldInlineWebWallGL(cfg) {
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  if (f.themeStyles === false) return false;
  const dw = f.dynamicWallpaper || {};
  const dwSource = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
  const needsSceneDw = dw.enabled === true && dwSource === 'scene' && !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
  const needsSceneBoot = !!(f.bootAnimation && f.bootAnimationConfig && (f.bootAnimationConfig.type === 'scene' || f.bootAnimationConfig.mode === 'scene'));
  return needsSceneDw || needsSceneBoot;
}

/** Fast non-cryptographic hash tag (length + FNV-1a) for bundle deduplication. */
export function computeBundleHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${input.length}:${(hash >>> 0).toString(36)}`;
}
