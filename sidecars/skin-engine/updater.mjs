import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { isSubPath } from './wallpaper-library.mjs';
import { PLUGIN_ROOT, getLocalPluginVersion, readConfig } from './config.mjs';
import { resolvePatchNodeAndEnv } from './host-bridge.mjs';

export const GITHUB_REPO = 'MrcolorH/antigravity-skin';

const SAFE_DEPLOY_FILES = [
  'plugin.json', 'package.json', 'config.default.json', 'README.md', 'CHANGELOG.md',
  'loadingOverlay.js', 'provisionSplash.js',
  'install.bat', 'uninstall.bat', 'install.ps1', 'uninstall.ps1',
  'install.sh', 'uninstall.sh', 'patch-loading.bat', 'restore-loading.bat', 'self-heal.bat'
];

export function compareSemver(v1, v2) {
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

export function isTrustedUpdateEntryUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return u.protocol === 'https:' &&
      u.hostname.toLowerCase() === 'github.com' &&
      u.pathname.startsWith(`/${GITHUB_REPO}/`);
  } catch (_) {
    return false;
  }
}

export function isTrustedUpdateRedirectUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'github.com' || host.endsWith('.githubusercontent.com');
  } catch (_) {
    return false;
  }
}

export async function checkPluginUpdate() {
  const currentVersion = getLocalPluginVersion();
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
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.tag_name) {
        const latestTag = data.tag_name.replace(/^[^\d]*/, '');
        const assetZip = Array.isArray(data.assets)
          ? data.assets.find(a => a.name && a.name.endsWith('.zip'))
          : null;
        return {
          currentVersion,
          latestVersion: latestTag,
          hasUpdate: compareSemver(latestTag, currentVersion) > 0,
          name: data.name || `v${latestTag}`,
          changelog: data.body || '无更新说明',
          publishedAt: data.published_at || new Date().toISOString(),
          downloadUrl: assetZip
            ? assetZip.browser_download_url
            : `https://github.com/${GITHUB_REPO}/releases/download/${data.tag_name}/antigravity-skin.zip`
        };
      }
    } catch (_) {}
  }

  try {
    const res = await fetch(`https://raw.githubusercontent.com/${GITHUB_REPO}/main/plugin.json`, {
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) {
      const rawData = await res.json();
      if (rawData && rawData.version) {
        return {
          currentVersion,
          latestVersion: rawData.version,
          hasUpdate: compareSemver(rawData.version, currentVersion) > 0,
          name: `v${rawData.version}`,
          changelog: rawData.description || '常规功能优化与性能提升',
          publishedAt: new Date().toISOString(),
          downloadUrl: `https://github.com/${GITHUB_REPO}/releases/latest/download/antigravity-skin.zip`
        };
      }
    }
  } catch (_) {}

  throw new Error('无法连接到更新服务器，请检查网络连接后重试。');
}

export async function downloadUpdateZip(rawDownloadUrl, destZipPath) {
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

export async function extractAndDeploy(zipFilePath) {
  const tempExtractDir = path.join(os.tmpdir(), `agy-skin-update-${Date.now()}`);
  fs.mkdirSync(tempExtractDir, { recursive: true });

  try {
    let extracted = false;
    try {
      execFileSync('tar', ['-xf', zipFilePath, '-C', tempExtractDir], { timeout: 30000, stdio: 'pipe' });
      extracted = true;
    } catch (tarErr) {
      console.warn('[Skin Engine] tar extraction failed, falling back to powershell / unzip:', tarErr.message);
    }

    if (!extracted) {
      if (process.platform === 'win32') {
        const escZip = zipFilePath.replace(/'/g, "''");
        const escDest = tempExtractDir.replace(/'/g, "''");
        execFileSync('powershell.exe', [
          '-NoProfile', '-Command', `Expand-Archive -Path '${escZip}' -DestinationPath '${escDest}' -Force`
        ], { timeout: 45000, stdio: 'pipe' });
      } else {
        execFileSync('unzip', ['-o', '-q', zipFilePath, '-d', tempExtractDir], { timeout: 30000, stdio: 'pipe' });
      }
    }

    let sourceRoot = tempExtractDir;
    if (!fs.existsSync(path.join(sourceRoot, 'plugin.json'))) {
      const sub = fs.readdirSync(tempExtractDir, { withFileTypes: true })
        .find(e => e.isDirectory() && fs.existsSync(path.join(tempExtractDir, e.name, 'plugin.json')));
      if (sub) sourceRoot = path.join(tempExtractDir, sub.name);
    }
    if (!fs.existsSync(path.join(sourceRoot, 'plugin.json'))) {
      throw new Error('解压后的安装包中未找到 plugin.json，安装包结构异常');
    }

    // Whitelist overwrite (protects user config.json and user video assets)
    for (const dir of ['client', 'sidecars', 'scripts']) {
      const src = path.join(sourceRoot, dir);
      const dest = path.join(PLUGIN_ROOT, dir);
      if (fs.existsSync(src)) fs.cpSync(src, dest, { recursive: true, force: true });
    }

    const srcScriptsDir = path.join(sourceRoot, 'assets', 'scripts');
    const destScriptsDir = path.join(PLUGIN_ROOT, 'assets', 'scripts');
    if (fs.existsSync(srcScriptsDir)) {
      fs.mkdirSync(destScriptsDir, { recursive: true });
      for (const sf of fs.readdirSync(srcScriptsDir)) {
        const srcFile = path.join(srcScriptsDir, sf);
        if (fs.statSync(srcFile).isFile()) {
          fs.copyFileSync(srcFile, path.join(destScriptsDir, sf));
        }
      }
    }

    for (const f of SAFE_DEPLOY_FILES) {
      const src = path.resolve(sourceRoot, f);
      const dest = path.resolve(PLUGIN_ROOT, f);
      if (!isSubPath(sourceRoot, src) || !isSubPath(PLUGIN_ROOT, dest)) continue;
      if (fs.existsSync(src)) fs.copyFileSync(src, dest);
    }

    // Remove obsolete retired client modules & host DOM i18n assets left from older installs
    for (const rel of [
      'client/i18n',
      'client/modules/i18n-engine.js',
      'client/modules/appearance-menu.js',
      'client/modules/wallpaper-library-ui.js',
      'client/modules/media-display-modal.js',
      'client/modules/dashboard-settings.js',
      'client/modules/agy-modal.js',
      'client/modules/crt-theme.js',
      'client/styles/crt-theme.css'
    ]) {
      const obsoletePath = path.resolve(PLUGIN_ROOT, rel);
      if (isSubPath(PLUGIN_ROOT, obsoletePath) && fs.existsSync(obsoletePath)) {
        try { fs.rmSync(obsoletePath, { recursive: true, force: true }); } catch (_) {}
      }
    }

    console.log('[Skin Engine] Core plugin files successfully updated on disk.');

    // Hard gate: only re-apply kernel patch after hot-update if kernelInjection is explicitly enabled.
    if (readConfig()?.features?.kernelInjection === true) {
      try {
        const patchScript = path.join(PLUGIN_ROOT, 'scripts', 'patch-boot-overlay.mjs');
        if (fs.existsSync(patchScript)) {
          const { nodeBin, env } = resolvePatchNodeAndEnv({ skipKill: true, skipRelaunch: true });
          execFileSync(nodeBin, [patchScript], { cwd: PLUGIN_ROOT, env, stdio: 'ignore' });
          console.log('[Skin Engine] Auto-applied boot patch during online update.');
        }
      } catch (patchErr) {
        console.warn('[Skin Engine] Failed to auto-apply boot patch after update:', patchErr.message);
      }
    }
  } finally {
    try { fs.rmSync(tempExtractDir, { recursive: true, force: true }); } catch (_) {}
  }
}
