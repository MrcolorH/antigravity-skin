import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  detectLegacyPulse,
  restoreLegacyPulseAsarPatch,
  migrateLegacyPulseData,
  cleanupLegacyPulsePlugin
} from '../scripts/migrate-pulse.mjs';
import { acquireWatcherLock, releaseWatcherLock } from '../scripts/exit-heal-watcher.mjs';
import { platformPaths, migrateLegacyPulseData as panelMigrateData } from '../sidecars/panel/compat/platform.mjs';
import { serverFromDiscovery } from '../sidecars/panel/client.mjs';
import {
  compareSemver,
  isTrustedUpdateEntryUrl,
  isTrustedUpdateRedirectUrl
} from '../sidecars/skin-engine/updater.mjs';
import {
  normalizeConfig,
  toBase64Url,
  fromBase64Url,
  isWallpaperSkinActive,
  isBootActiveEffective
} from '../sidecars/skin-engine/config.mjs';
import { listVideosFromDir } from '../sidecars/skin-engine/media-assets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('config.default.json includes features.dashboard defaults', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.default.json'), 'utf8'));
  assert.equal(cfg.features.dashboard.enabled, true);
  assert.equal(cfg.features.dashboard.inlineEnabled, true);
});

test('panel UI and inline-widget unify language and include repair banner', () => {
  const html = fs.readFileSync(path.join(ROOT, 'sidecars/panel/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'sidecars/panel/app.js'), 'utf8');
  const inlineJs = fs.readFileSync(path.join(ROOT, 'sidecars/panel/compat/inline-widget.cjs'), 'utf8');

  assert.equal(html.includes('id="language-toggle"'), false);
  assert.equal(html.includes('id="patch-repair-banner"'), true);
  assert.equal(appJs.includes('language-toggle'), false);
  assert.equal(appJs.includes('value.hostLanguage'), true);
  assert.equal(inlineJs.includes('data-language-choice'), false);
  assert.equal(inlineJs.includes('id="language-guide"'), false);
  assert.equal(inlineJs.includes('window.__agPulseSetLanguage'), true);
});

test('migrate-pulse detects, restores ASAR backup by SHA256, migrates data, and cleans up safely', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-migrate-test-'));
  try {
    const home = path.join(tmp, 'home');
    const pluginsDir = path.join(home, '.gemini', 'config', 'plugins');
    const pulseDir = path.join(pluginsDir, 'antigravity-pulse');
    const skinDir = path.join(pluginsDir, 'antigravity-skin');
    const configFile = path.join(home, '.gemini', 'config', 'config.json');

    fs.mkdirSync(pulseDir, { recursive: true });
    fs.mkdirSync(path.join(skinDir, 'config'), { recursive: true });
    fs.writeFileSync(path.join(pulseDir, 'plugin.json'), JSON.stringify({ name: 'antigravity-pulse' }));
    fs.writeFileSync(path.join(skinDir, 'config', 'config.json'), JSON.stringify({ enabled: true, features: {} }));
    fs.writeFileSync(configFile, JSON.stringify({
      plugins: { 'antigravity-pulse': { enabled: true } },
      sidecars: { 'antigravity-pulse/panel': { enabled: true } }
    }));

    // Legacy data
    const legacyHist = path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-pulse', 'panel', 'data', 'history-v1');
    fs.mkdirSync(legacyHist, { recursive: true });
    fs.writeFileSync(path.join(legacyHist, 'ledger.json'), '{"ok":true}');

    // Legacy settings
    const legacySettings = path.join(tmp, 'pulse-settings.json');
    fs.writeFileSync(legacySettings, JSON.stringify({ enabled: true, inline: false }));

    const det = detectLegacyPulse({ home, pluginsDir, configFile });
    assert.equal(det.detected, true);
    assert.equal(det.hasDir, true);
    assert.equal(det.hasConfig, true);

    // ASAR backup restore
    const backupsDir = path.join(tmp, 'backups');
    const b1 = path.join(backupsDir, '20260101');
    fs.mkdirSync(b1, { recursive: true });
    const origBuf = Buffer.from('ORIGINAL_ASAR_CONTENT');
    const patchedBuf = Buffer.from('PATCHED // AG_PULSE_INLINE_V1 CONTENT');
    const origHash = crypto.createHash('sha256').update(origBuf).digest('hex');
    const patchedHash = crypto.createHash('sha256').update(patchedBuf).digest('hex');
    const asarPath = path.join(tmp, 'app.asar');
    fs.writeFileSync(asarPath, patchedBuf);
    fs.writeFileSync(path.join(b1, 'original.asar'), origBuf);
    fs.writeFileSync(path.join(b1, 'patch.json'), JSON.stringify({
      originalSha256: origHash,
      patchedSha256: patchedHash,
      backupFile: 'original.asar'
    }));

    const restored = restoreLegacyPulseAsarPatch({ asarPath, backupsDir });
    assert.equal(restored.restored, true);
    assert.deepEqual(fs.readFileSync(asarPath), origBuf);

    // Tampered ASAR with AG_PULSE_INLINE_V1 but no matching backup throws safely
    fs.writeFileSync(asarPath, Buffer.from('UNKNOWN // AG_PULSE_INLINE_V1'));
    assert.throws(() => restoreLegacyPulseAsarPatch({ asarPath, backupsDir }), /未找到/);

    const mig = migrateLegacyPulseData({ home, targetPluginDir: skinDir, pulseSettingsPath: legacySettings });
    assert.deepEqual(mig.copied, ['history-v1']);
    assert.equal(mig.inheritedDashboard.inlineEnabled, false);
    const copiedFile = path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'panel', 'data', 'history-v1', 'ledger.json');
    assert.equal(fs.existsSync(copiedFile), true);
    assert.equal(fs.existsSync(path.join(legacyHist, 'ledger.json')), true); // cold backup preserved

    await cleanupLegacyPulsePlugin({ home, pluginsDir, configFile, isInsideHost: false });
    assert.equal(fs.existsSync(pulseDir), false);
    const nextCfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    assert.equal(nextCfg.plugins['antigravity-pulse'], undefined);
    assert.equal(nextCfg.sidecars['antigravity-pulse/panel'], undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('serverFromDiscovery falls back to ANTIGRAVITY_CSRF_TOKEN when --csrf_token is omitted in CLI', () => {
  const rows = [{ ProcessId: 14103, CommandLine: 'language_server --standalone --read_host_bridge_token_from_stdin', Ports: [51234] }];
  const log = 'listening on random port at 51234 for HTTP\n';
  assert.throws(() => serverFromDiscovery(log, rows, {}), /当前版本未提供可用的本地检测凭据/);
  assert.deepEqual(
    serverFromDiscovery(log, rows, { ANTIGRAVITY_CSRF_TOKEN: 'env-token-123' }),
    { port: 51234, csrf: 'env-token-123', pid: 14103 }
  );
});

test('exit-heal-watcher lock prevents duplicate watchers', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-lock-test-'));
  const lockFile = path.join(tmp, '.exit-heal.lock');
  try {
    assert.equal(acquireWatcherLock(lockFile, process.pid), true);
    assert.equal(acquireWatcherLock(lockFile, process.pid + 99999), false); // current pid is alive
    releaseWatcherLock(lockFile);
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('platformPaths points to antigravity-skin data dir and migrates legacy data', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plat-test-'));
  try {
    const p = platformPaths({ platform: 'darwin', home: tmp, env: {} });
    assert.equal(p.data.endsWith(path.join('sidecar_data', 'antigravity-skin', 'panel', 'data')), true);
    const legacyUsage = path.join(p.legacyData, 'usage-v1');
    fs.mkdirSync(legacyUsage, { recursive: true });
    fs.writeFileSync(path.join(legacyUsage, '2026-11.json'), '{"tokens":42}');
    assert.equal(panelMigrateData(p), true);
    assert.equal(fs.existsSync(path.join(p.data, 'usage-v1', '2026-11.json')), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('skin-engine updater enforces semver comparison and strict GitHub URL whitelist', () => {
  assert.equal(compareSemver('0.4.3', '0.4.2'), 1);
  assert.equal(compareSemver('v0.4.2', '0.4.2'), 0);
  assert.equal(compareSemver('0.4.1', '0.4.2'), -1);

  assert.equal(isTrustedUpdateEntryUrl('https://github.com/MrcolorH/antigravity-skin/releases/download/v0.4.2/antigravity-skin.zip'), true);
  assert.equal(isTrustedUpdateEntryUrl('https://github.com/other/repo/releases/download/v1.0.0/x.zip'), false);
  assert.equal(isTrustedUpdateEntryUrl('http://github.com/MrcolorH/antigravity-skin/releases/latest'), false);
  assert.equal(isTrustedUpdateEntryUrl('https://evil.example.com/MrcolorH/antigravity-skin/x.zip'), false);

  assert.equal(isTrustedUpdateRedirectUrl('https://objects.githubusercontent.com/github-production-release-asset/123'), true);
  assert.equal(isTrustedUpdateRedirectUrl('https://github.com/MrcolorH/antigravity-skin/releases/latest'), true);
  assert.equal(isTrustedUpdateRedirectUrl('https://attacker.com/payload.zip'), false);
});

test('skin-engine config normalization, base64url round-trip, and media asset listing', () => {
  const sample = 'C:\\Users\\测试\\wallpapers\\scene 01';
  assert.equal(fromBase64Url(toBase64Url(sample)), sample);

  const normalized = normalizeConfig({
    features: {
      macLauncherMode: 'isolate',
      bootAnimation: true,
      themeStyles: true,
      dynamicWallpaper: { enabled: false, fit: 'invalid-mode', fitPosition: 'nowhere' }
    }
  });
  assert.equal(normalized.features.macLauncherMode, 'agent');
  assert.equal(normalized.features.dynamicWallpaper.fit, 'cover');
  assert.equal(normalized.features.dynamicWallpaper.fitPosition, 'center');
  assert.equal(isBootActiveEffective(normalized), true);
  assert.equal(isWallpaperSkinActive(normalized), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-media-list-'));
  try {
    fs.writeFileSync(path.join(tmp, 'clip.mp4'), 'fake');
    fs.writeFileSync(path.join(tmp, 'notes.txt'), 'ignore');
    const list = listVideosFromDir(tmp, 'assets/videos/wallpaper');
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'clip.mp4');
    assert.equal(list[0].relPath, 'assets/videos/wallpaper/clip.mp4');
    assert.ok(list[0].displayName.includes('clip.mp4'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('sidecar panel fixes: port discovery, asset schema alignment, DPR formatting & path join', () => {
  const panelMain = fs.readFileSync(path.join(ROOT, 'sidecars/panel/main.mjs'), 'utf8');
  assert.ok(panelMain.includes('process.env.AGY_SKIN_PORT'), 'panel must read AGY_SKIN_PORT');
  assert.ok(panelMain.includes('skin-engine-port.json'), 'panel must read skin-engine-port.json fallback');
  assert.ok(panelMain.includes('wallpapers?.videos'), 'getSkinAssets must read skin-engine videos field');
  assert.ok(panelMain.includes('bootScripts?.scripts'), 'getSkinAssets must read skin-engine scripts field');
  assert.ok(panelMain.includes("m === 'keep_original' ? 'keep_original' : 'agent'"), 'fallback config writer must normalize macLauncherMode to agent');

  const appSrc = fs.readFileSync(path.join(ROOT, 'sidecars/panel/app.js'), 'utf8');
  assert.ok(appSrc.includes('i.relPath || i.path || i.name'), 'fillSelect must resolve relPath from skin-engine asset items');
  assert.ok(appSrc.includes('f.themeStyles = dwEnabled || bootEnabled;'), 'boot-only mode must keep themeStyles enabled');

  // Execute formatDprOption, parseFiniteNum, joinAssetPath in isolated VM to assert exact output
  const start = appSrc.indexOf('function formatDprOption(');
  const end = appSrc.indexOf('function renderConfig()');
  assert.ok(start > 0 && end > start);
  const sandbox = {};
  vm.runInNewContext(`${appSrc.slice(start, end)}\nthis.formatDprOption = formatDprOption;\nthis.parseFiniteNum = parseFiniteNum;\nthis.joinAssetPath = joinAssetPath;`, sandbox);

  assert.equal(sandbox.formatDprOption(0.5), '0.5');
  assert.equal(sandbox.formatDprOption(0.75), '0.75');
  assert.equal(sandbox.formatDprOption(1), '1.0');
  assert.equal(sandbox.formatDprOption(1.25), '1.25');
  assert.equal(sandbox.formatDprOption(1.5), '1.5');
  assert.equal(sandbox.formatDprOption('invalid'), '1.0');

  assert.equal(sandbox.parseFiniteNum('0', 60), 0);
  assert.equal(sandbox.parseFiniteNum('', 60), 60);
  assert.equal(sandbox.parseFiniteNum(undefined, 1.05), 1.05);

  assert.equal(sandbox.joinAssetPath('C:\\Wallpapers\\demo', 'video.mp4'), 'C:\\Wallpapers\\demo\\video.mp4');
  assert.equal(sandbox.joinAssetPath('/Users/demo/wallpapers/', '/video.mp4'), '/Users/demo/wallpapers/video.mp4');
});

test('client/index.js guards config sync listeners against duplicate re-injection leaks', () => {
  const indexSrc = fs.readFileSync(path.join(ROOT, 'client/index.js'), 'utf8');
  const attachedIdx = indexSrc.indexOf('window.__AG_SKIN_ATTACHED__ = true;');
  const syncIdx = indexSrc.indexOf('!window.__agyConfigSyncBound');
  assert.ok(attachedIdx > 0 && syncIdx > attachedIdx, 'config sync interval/focus listener must be registered only after __AG_SKIN_ATTACHED__ guard');
});

test('install.mjs copyDirSafe compares file contents rather than only byte size', () => {
  const installSrc = fs.readFileSync(path.join(ROOT, 'scripts/install.mjs'), 'utf8');
  assert.ok(installSrc.includes('Buffer.compare'), 'copyDirSafe must compare buffers when file sizes match');
  assert.equal(installSrc.includes('while (Date.now() < waitUntil)'), false, 'install.mjs must not use synchronous CPU busy-wait loops');
});
