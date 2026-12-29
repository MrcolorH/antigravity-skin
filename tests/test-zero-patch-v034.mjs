import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BOOT_PATCH_MARKER,
  MAC_LAUNCHER_BUNDLE_ID,
  MAC_AGENT_BUNDLE_ID,
  MAC_AGENT_LABEL,
  normalizeMacLauncherMode,
  getMacIsolationPaths,
  writeJsonAtomic,
  readJsonSafe,
  updateKernelInjectionConfig,
  isLauncherAppBundle,
  findAllOriginalResourcesDirs,
  detectAsarPatchState,
  extractPlistArraySection,
  buildMacLauncherAppleScript,
  buildMacLauncherInfoPlist,
  buildMacAgentLaunchPlist,
  resolveMacLaunchTarget,
  parseMacCodesignOutput,
  WIN_SPLASH_LAUNCHER_EXE,
  getWindowsLauncherPaths,
  findWindowsCscCompiler,
  compileWindowsSplashLauncher
} from '../scripts/platform-host.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function readSkinEngineAll() {
  return [
    'sidecars/skin-engine/main.mjs',
    'sidecars/skin-engine/config.mjs',
    'sidecars/skin-engine/host-bridge.mjs',
    'sidecars/skin-engine/media-assets.mjs',
    'sidecars/skin-engine/updater.mjs',
    'sidecars/skin-engine/cdp-manager.mjs'
  ].map(readText).join('\n');
}

test('v0.3.4: manifests and config defaults enforce zero-patch default', () => {
  const pkg = JSON.parse(readText('package.json'));
  const plugin = JSON.parse(readText('plugin.json'));
  const defCfg = JSON.parse(readText('config.default.json'));

  assert.equal(pkg.version, '0.5.2');
  assert.equal(plugin.version, '0.5.2');
  assert.equal(defCfg.features.kernelInjection, false);
  assert.equal(defCfg.features.macLauncherMode, 'agent');
  assert.equal(defCfg.features.macSplashSeamlessDrag, false);
  assert.equal(normalizeMacLauncherMode('isolate'), 'agent');
  assert.equal(normalizeMacLauncherMode('agent'), 'agent');
  assert.equal(normalizeMacLauncherMode('keep_original'), 'keep_original');
});

test('v0.3.4: platform-host atomic JSON write, config sync & asar patch detection', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-skin-host-'));
  try {
    const cfgPath = path.join(tmpRoot, 'config', 'config.json');
    writeJsonAtomic(cfgPath, { enabled: true, features: { themeStyles: true, kernelInjection: false } });
    assert.deepEqual(readJsonSafe(cfgPath), { enabled: true, features: { themeStyles: true, kernelInjection: false } });

    updateKernelInjectionConfig(true, tmpRoot);
    assert.equal(readJsonSafe(cfgPath).features.kernelInjection, true);
    assert.equal(readJsonSafe(cfgPath).features.themeStyles, true);

    const asarUnpatched = path.join(tmpRoot, 'app-clean.asar');
    const asarPatched = path.join(tmpRoot, 'app-patched.asar');
    fs.writeFileSync(asarUnpatched, Buffer.from('{"main":"main.js"}', 'utf8'));
    fs.writeFileSync(asarPatched, Buffer.from(`{"marker":"${BOOT_PATCH_MARKER}"}`, 'utf8'));

    assert.equal(detectAsarPatchState(asarUnpatched).patched, false);
    assert.equal(detectAsarPatchState(asarPatched).patched, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('v0.3.4: macOS launcher plist, AppleScript & bundle isolation guards', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-skin-mac-'));
  try {
    const iso = getMacIsolationPaths('/Users/tester');
    assert.ok(iso.isolatedApp.includes('AntigravitySkin.noindex'));
    assert.ok(iso.agentApp.includes('AntigravitySkinAgent.app'));
    assert.ok(iso.agentPlist.includes(MAC_AGENT_LABEL));
    assert.ok(iso.keepOriginalLauncher.endsWith('Antigravity Skin.app'));

    const agentLaunchPlist = buildMacAgentLaunchPlist({
      executablePath: '/Users/tester/Library/Application Support/AntigravitySkin.noindex/AntigravitySkinAgent.app/Contents/MacOS/AntigravityLauncher'
    });
    assert.ok(agentLaunchPlist.includes(MAC_AGENT_LABEL));
    assert.ok(agentLaunchPlist.includes('--agent'));
    assert.ok(agentLaunchPlist.includes('<key>LimitLoadToSessionType</key>'));
    assert.ok(MAC_AGENT_BUNDLE_ID.includes('antigravity-skin'));

    const samplePlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIconFile</key>
  <string>Antigravity.icns</string>
  <key>CFBundleIconName</key>
  <string>AppIcon</string>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>txt</string>
      </array>
    </dict>
  </array>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>antigravity</string>
      </array>
    </dict>
  </array>
</dict>
</plist>`;

    const docSection = extractPlistArraySection(samplePlist, 'CFBundleDocumentTypes');
    assert.ok(docSection.includes('<string>txt</string>'));
    assert.equal((docSection.match(/<array>/g) || []).length, 2, 'must preserve nested array pairs inside CFBundleDocumentTypes');
    assert.equal((docSection.match(/<\/array>/g) || []).length, 2, 'must preserve matching closing array tags');
    const urlSection = extractPlistArraySection(samplePlist, 'CFBundleURLTypes');
    assert.ok(urlSection.includes('<string>antigravity</string>'));

    const launcherPlist = buildMacLauncherInfoPlist(samplePlist, {
      name: 'Antigravity',
      version: '1.0.0'
    });
    assert.ok(launcherPlist.includes(MAC_LAUNCHER_BUNDLE_ID));
    assert.ok(/<key>CFBundleExecutable<\/key>\s*<string>droplet<\/string>/.test(launcherPlist));
    assert.ok(/<key>CFBundleIconName<\/key>\s*<string>AppIcon<\/string>/.test(launcherPlist));
    assert.ok(/<key>LSUIElement<\/key>\s*<true\/>/.test(launcherPlist));
    assert.ok(/<key>OSAAppletShowStartupScreen<\/key>\s*<false\/>/.test(launcherPlist));
    assert.ok(launcherPlist.includes('<string>Antigravity.icns</string>'));
    assert.ok(launcherPlist.includes('<key>CFBundleDocumentTypes</key>'));
    assert.ok(launcherPlist.includes('<key>CFBundleURLTypes</key>'));
    assert.ok(launcherPlist.includes('<string>txt</string>'));
    assert.ok(launcherPlist.includes('<string>antigravity</string>'));

    const script = buildMacLauncherAppleScript('/Users/tester/Library/Application Support/AntigravitySkin.noindex/Antigravity.app');
    assert.ok(script.includes('on run'));
    assert.ok(script.includes('on open theItems'));
    assert.ok(script.includes('on open location theUrl'));
    assert.ok(script.includes('--args --remote-debugging-port=0'));
    assert.ok(!script.includes('System Events'));

    const fakeLauncher = path.join(tmpRoot, 'Launcher.app');
    const fakeRealApp = path.join(tmpRoot, 'Real.app');
    fs.mkdirSync(path.join(fakeLauncher, 'Contents', 'Resources'), { recursive: true });
    fs.mkdirSync(path.join(fakeRealApp, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(fakeLauncher, 'Contents', 'Info.plist'), launcherPlist, 'utf8');
    fs.writeFileSync(path.join(fakeRealApp, 'Contents', 'Info.plist'), '<string>com.google.antigravity</string>', 'utf8');
    fs.writeFileSync(path.join(fakeRealApp, 'Contents', 'Resources', 'app.asar'), 'official', 'utf8');

    assert.equal(isLauncherAppBundle(fakeLauncher), true);
    assert.equal(isLauncherAppBundle(fakeRealApp), false);

    // Ensure findAllOriginalResourcesDirs skips user-level launcher bundle and locates isolated real bundle
    const fakeMacHome = path.join(tmpRoot, 'mac-home');
    const userLauncherApp = path.join(fakeMacHome, 'Applications', 'Antigravity.app');
    const isolatedRealApp = getMacIsolationPaths(fakeMacHome).isolatedApp;
    fs.mkdirSync(path.join(userLauncherApp, 'Contents', 'Resources'), { recursive: true });
    fs.mkdirSync(path.join(isolatedRealApp, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(userLauncherApp, 'Contents', 'Info.plist'), launcherPlist, 'utf8');
    fs.writeFileSync(path.join(userLauncherApp, 'Contents', 'Resources', 'app.asar'), 'fake', 'utf8');
    fs.writeFileSync(path.join(isolatedRealApp, 'Contents', 'Info.plist'), '<string>com.google.antigravity</string>', 'utf8');
    fs.writeFileSync(path.join(isolatedRealApp, 'Contents', 'Resources', 'app.asar'), 'official', 'utf8');

    const macDirs = findAllOriginalResourcesDirs({ platform: 'darwin', home: fakeMacHome, env: {} });
    assert.ok(macDirs.includes(path.join(isolatedRealApp, 'Contents', 'Resources')));
    assert.ok(!macDirs.includes(path.join(userLauncherApp, 'Contents', 'Resources')));
    const launch = resolveMacLaunchTarget('', { home: fakeMacHome });
    assert.ok(typeof launch.target === 'string');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('v0.3.4: skin-engine enforces zero-patch sentinel, URL whitelist & protected config keys', () => {
  const src = readSkinEngineAll();

  assert.ok(src.includes('kernelInjection: false'));
  assert.ok(src.includes("macLauncherMode: 'agent'"));
  assert.ok(src.includes('normalizeMacLauncherMode'));
  assert.ok(src.includes('ensureKernelInjectionSyncedWithHost'));
  assert.ok(src.includes('if (!kernelInjection || !versionChanged'));
  assert.ok(src.includes("(cdpAvailable ? 'ok' : 'cdp_inactive')"));
  assert.ok(src.includes('function isTrustedUpdateEntryUrl('));
  assert.ok(src.includes('function isTrustedUpdateRedirectUrl('));
  assert.ok(src.includes('isAllowedCorsOrigin'));
  assert.ok(!src.includes('ghproxy'), 'third-party update mirror proxies must be removed');
  assert.ok(src.includes("typeof session.clearAntiFlash === 'function'"), 'boot-finished must symmetrically clear CDP anti-flash on all platforms');
  assert.ok(src.includes('readConfig()?.features?.kernelInjection === true'), 'hot-update extractAndDeploy must only auto-patch when kernelInjection is true');
  assert.ok(src.includes("'/api/restore-boot'"));
  assert.ok(src.includes("'/api/mac-launcher/mode'"));
  assert.ok(src.includes("'/api/shortcuts/repair'"));
  assert.ok(src.includes("'CHANGELOG.md'") && src.includes("'provisionSplash.js'") && src.includes("'self-heal.bat'"));
});

test('v0.3.4: auth and OAuth isolation in skin-engine and runtime-ui', () => {
  const skinSrc = readText('sidecars/skin-engine/cdp-manager.mjs');
  const runtimeSrc = readText('sidecars/panel/compat/runtime-ui.mjs');

  for (const token of ['oauth', 'login', 'signin', 'callback']) {
    assert.ok(skinSrc.includes(token), `skin-engine must exclude ${token}`);
  }
  assert.ok(runtimeSrc.includes('callback|oauth|auth|login|signin|sso'));
});

test('v0.3.4: host & Mode B install/uninstall/self-heal scripts align with zero-patch architecture', () => {
  const installMjs = readText('scripts/install.mjs');
  const uninstallMjs = readText('scripts/uninstall.mjs');
  const selfHealMjs = readText('scripts/self-heal.mjs');
  const restoreMjs = readText('scripts/restore-boot-overlay.mjs');
  const installPs1 = readText('install.ps1');
  const uninstallPs1 = readText('uninstall.ps1');
  const installSh = readText('install.sh');
  const uninstallSh = readText('uninstall.sh');

  assert.ok(selfHealMjs.includes('cfg?.features?.kernelInjection !== true'));
  assert.ok(restoreMjs.includes('--no-restart'));
  assert.ok(restoreMjs.includes('--from-plugin'));
  assert.ok(restoreMjs.includes('updateKernelInjectionConfig(false'));

  assert.ok(installMjs.includes('if (effectiveKernelInjection)'));
  assert.ok(installMjs.includes('patchWindowsShortcuts'));
  assert.ok(installMjs.includes('setupMacZeroPatchLauncher'));
  assert.ok(uninstallMjs.includes('--no-restart'));
  assert.ok(uninstallMjs.includes('teardownMacZeroPatchLauncher'));
  assert.ok(uninstallMjs.includes('restoreWindowsShortcuts'));

  assert.ok(installPs1.includes('provisionSplash.js'));
  assert.ok(installPs1.includes('Quick Launch\\User Pinned\\TaskBar'));
  assert.ok(installPs1.includes('user-shortcuts.json'));
  assert.ok(installPs1.includes('if ($kernelInjection)'));
  assert.ok(uninstallPs1.includes('user-shortcuts.json'));
  assert.ok(uninstallPs1.includes('AntigravitySkinSelfHeal.vbs'));

  assert.ok(installSh.includes('provisionSplash.js'));
  assert.ok(installSh.includes('com.antigravity-skin.launcher'));
  assert.ok(installSh.includes('com.antigravity-skin.agent'));
  assert.ok(installSh.includes('if [ "$KERNEL_INJECTION" = "1" ]; then'));
  assert.ok(uninstallSh.includes('com.antigravity-skin.launcher'));
  assert.ok(uninstallSh.includes('com.antigravity-skin.agent'));
  assert.ok(uninstallSh.includes('lsregister'));
});

test('v0.3.4: Sidecar panel uses inline confirmation (no confirm/alert) & exposes restore/mode routes', () => {
  const html = readText('sidecars/panel/index.html');
  const appJs = readText('sidecars/panel/app.js');
  const panelMain = readText('sidecars/panel/main.mjs');
  const platformCompat = readText('sidecars/panel/compat/platform.mjs');

  assert.ok(html.includes('id="patch-repair-banner"'));
  assert.ok(html.includes('id="cfg-kernelInjection"'));
  assert.ok(html.includes('id="cfg-macLauncherMode"'));
  assert.ok(html.includes('id="mac-sign-warning"'));
  assert.ok(html.includes('id="mac-signature-row"'));
  assert.ok(html.includes('id="mac-signature-pill"'));
  assert.ok(html.includes('id="recheck-signature-btn"'));
  assert.ok(html.includes('id="mac-dock-pin-row"'));
  assert.ok(html.includes('id="pin-dock-btn"'));
  assert.ok(html.includes('id="kernel-confirm-box"'));
  assert.ok(html.includes('id="kernel-confirm-ok"'));
  assert.ok(html.includes('id="kernel-confirm-cancel"'));

  assert.ok(!/\bconfirm\s*\(/.test(appJs), 'panel app.js must not call window.confirm() in sandboxed iframe');
  assert.ok(!/\balert\s*\(/.test(appJs), 'panel app.js must not call window.alert() in sandboxed iframe');
  assert.ok(!appJs.includes('updateConfirm'), 'dead updateConfirm text should be removed');
  assert.ok(appJs.includes('/api/patch-restore'));
  assert.ok(appJs.includes('/api/shortcuts-repair'));
  assert.ok(appJs.includes('/api/mac-launcher-mode'));
  assert.ok(appJs.includes('/api/mac-pin-dock'));

  assert.ok(panelMain.includes('/api/patch-restore'));
  assert.ok(panelMain.includes('/api/shortcuts-repair'));
  assert.ok(panelMain.includes('/api/mac-launcher-mode'));
  assert.ok(panelMain.includes('/api/mac-pin-dock'));
  assert.ok(panelMain.includes('prevFeatures.kernelInjection'));
  assert.ok(platformCompat.includes('AntigravitySkin.noindex'));

  const skinSrc = readSkinEngineAll();
  assert.ok(skinSrc.includes('/api/client-signature'));
  assert.ok(skinSrc.includes('inspectMacClientSignature'));
  assert.ok(skinSrc.includes('readActiveMacLauncherSplashState'));
  assert.ok(skinSrc.includes('notifyMacLauncherSplashReadyAfterPaint'));

  const swiftSrc = readText('scripts/mac-splash-launcher.swift');
  assert.ok(swiftSrc.includes('setActivationPolicy(.accessory)'));
  assert.ok(swiftSrc.includes('willLaunchApplicationNotification'));
  assert.ok(swiftSrc.includes('KERN_PROCARGS2'));
  assert.ok(swiftSrc.includes('--agent'));
  assert.ok(swiftSrc.includes('launcher-splash-state.json'));
  assert.ok(swiftSrc.includes('window_state.json'));
  assert.ok(swiftSrc.includes('--remote-debugging-port=0'));
  assert.ok(swiftSrc.includes('logo-pulse'));
  assert.ok(swiftSrc.includes('M144.248 149.062'));
  assert.ok(swiftSrc.includes('CGWindowListCopyWindowInfo'));
  assert.ok(swiftSrc.includes('edgePadding'));
  assert.ok(swiftSrc.includes('isInjectedHostApp'));
  assert.ok(swiftSrc.includes('agy-video-boot-host'));

  const platformSrc = readText('scripts/platform-host.mjs');
  assert.ok(platformSrc.includes('pinMacLauncherToDock'));
  assert.ok(platformSrc.includes('ensureMacDockPinnedOnFirstInstall'));

  const officialSig = parseMacCodesignOutput([
    'Identifier=com.google.antigravity',
    'Authority=Developer ID Application: Google LLC (EQHXZ8M8AV)',
    'Authority=Developer ID Certification Authority',
    'TeamIdentifier=EQHXZ8M8AV',
    'Notarization Ticket=stapled'
  ].join('\n'), true, { appPath: '/Applications/Antigravity.app' });
  assert.equal(officialSig.status, 'official_valid');
  assert.equal(officialSig.official, true);
  assert.equal(officialSig.teamId, 'EQHXZ8M8AV');
  assert.equal(officialSig.signer, 'Google LLC');
  assert.equal(officialSig.notarized, true);

  const adhocBroken = parseMacCodesignOutput([
    'Identifier=com.google.antigravity',
    'Signature=adhoc',
    'TeamIdentifier=not set'
  ].join('\n'), false, { appPath: '/Applications/Antigravity.app' });
  assert.equal(adhocBroken.status, 'adhoc_invalid');
  assert.equal(adhocBroken.official, false);
  assert.equal(adhocBroken.isAdhoc, true);
  assert.equal(adhocBroken.verified, false);

  const syncSrc = readText('scripts/sync-all.mjs');
  for (const requiredFile of [
    'config.default.json',
    'scripts/platform-host.mjs',
    'scripts/self-heal.mjs',
    'sidecars/panel/compat/platform.mjs',
    'sidecars/panel/compat/runtime-ui.mjs',
    'scripts/win-splash-launcher.cs'
  ]) {
    assert.ok(syncSrc.includes(requiredFile), `sync-all.mjs must include ${requiredFile}`);
  }
});

test('win32: Windows native splash launcher contract and local csc compilation', () => {
  const csSrc = readText('scripts/win-splash-launcher.cs');
  assert.ok(csSrc.includes('WS_EX_TOOLWINDOW'));
  assert.ok(csSrc.includes('WS_EX_NOACTIVATE'));
  assert.ok(csSrc.includes('DWMWA_EXTENDED_FRAME_BOUNDS'));
  assert.ok(csSrc.includes('launcher-splash-state.json'));
  assert.ok(csSrc.includes('window_state.json'));
  assert.ok(csSrc.includes('--remote-debugging-port=0'));
  assert.ok(csSrc.includes('M144.248 149.062'));
  assert.ok(csSrc.includes('IsAsarKernelInjected'));
  assert.ok(csSrc.includes('agy-video-boot-host'));

  const skinSrc = readSkinEngineAll();
  assert.ok(skinSrc.includes("process.platform !== 'darwin' && process.platform !== 'win32'"));
  assert.ok(skinSrc.includes('splashMaskOnly'));

  if (process.platform === 'win32') {
    const compiler = findWindowsCscCompiler();
    assert.ok(compiler && fs.existsSync(compiler.cscPath), 'csc.exe should be available on Windows');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-win-launcher-'));
    try {
      const fakeExe = path.join(tmpRoot, 'Antigravity.exe');
      fs.writeFileSync(fakeExe, 'fake', 'utf8');
      const res1 = compileWindowsSplashLauncher({ pluginRoot: tmpRoot, realExePath: fakeExe, force: true });
      assert.equal(res1.ok, true, `compile failed: ${res1.reason || res1.error}`);
      assert.equal(res1.cached, false);
      assert.ok(fs.existsSync(res1.launcherExe));
      assert.ok(path.basename(res1.launcherExe) === WIN_SPLASH_LAUNCHER_EXE);
      const cfg = readJsonSafe(getWindowsLauncherPaths(tmpRoot).launcherConfig);
      assert.equal(cfg.realExePath, fakeExe);

      const res2 = compileWindowsSplashLauncher({ pluginRoot: tmpRoot, realExePath: fakeExe });
      assert.equal(res2.ok, true);
      assert.equal(res2.cached, true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
});

test('splash launcher: seamless drag sync, hide/minimize coupling, and zero overhang', async () => {
  const swiftSrc = readText('scripts/mac-splash-launcher.swift');
  assert.ok(swiftSrc.includes('edgePadding: CGFloat = 0.0'), 'macOS splash should not overhang by 3px');
  assert.ok(!swiftSrc.includes('.canJoinAllSpaces'), 'macOS splash must not float across all Spaces');
  assert.ok(swiftSrc.includes('didHideApplicationNotification'));
  assert.ok(swiftSrc.includes('didUnhideApplicationNotification'));
  assert.ok(swiftSrc.includes('startEarlyCdpBridge') && swiftSrc.includes('webSocketTask'), 'Route A: Swift launcher must pre-inject black backing & drag proxy via direct CDP at ~0.3s');
  assert.ok(swiftSrc.includes('--check-accessibility') && swiftSrc.includes('--request-accessibility'), 'Route B: Accessibility prompt must be strictly isolated behind explicit user CLI flags');
  assert.equal((swiftSrc.match(/kAXTrustedCheckOptionPrompt/g) || []).length, 1, 'kAXTrustedCheckOptionPrompt may only appear once inside --request-accessibility handler');
  assert.ok(swiftSrc.includes('let wantSeamlessDrag = (features["macSplashSeamlessDrag"] as? Bool) ?? false'), 'Route B: normal startup must never touch Accessibility unless macSplashSeamlessDrag is explicitly enabled');
  assert.ok(swiftSrc.includes('performKeyEquivalent(with:'));
  assert.ok(swiftSrc.includes('order(.above, relativeTo:'));
  assert.ok(swiftSrc.includes('skin-engine-port.json'));
  assert.ok(swiftSrc.includes('onPointerDown'));
  assert.ok(swiftSrc.includes('bringRealAppToFrontBeneathSplash'));
  assert.ok(swiftSrc.includes('isActivatingRealAppUntil'));
  assert.ok(swiftSrc.includes('onReadyClickDismiss'));
  assert.ok(swiftSrc.includes('SplashWindow: NSPanel') && swiftSrc.includes('.nonactivatingPanel') && swiftSrc.includes('hidesOnDeactivate = false'), 'macOS splash must use non-activating NSPanel so clicks never steal focus or flash white');
  assert.ok(swiftSrc.includes('splashActiveLevel') && !swiftSrc.includes('isInStartupLock'), 'macOS splash must keep splashActiveLevel while Antigravity is frontmost instead of dropping at 2.5s');
  assert.ok(swiftSrc.includes('updateMousePassthrough') && swiftSrc.includes('/api/launcher/splash-dismissed'), 'macOS splash must support native pass-through dragging and clean up drag proxy on dismiss');

  const csSrc = readText('scripts/win-splash-launcher.cs');
  assert.ok(csSrc.includes('EdgePaddingDip = 0'), 'Windows splash should align 1:1 without overhang');
  assert.ok(csSrc.includes('SetWinEventHook'));
  assert.ok(csSrc.includes('UnhookWinEvent'));
  assert.ok(csSrc.includes('GW_HWNDPREV'));
  assert.ok(csSrc.includes('SW_HIDE'));
  assert.ok(csSrc.includes('SW_SHOWNA'));
  assert.ok(csSrc.includes('OnWindowMouseMove'));
  assert.ok(csSrc.includes('OnWindowMouseUp'));
  assert.ok(csSrc.includes('CaptureMouse'));

  const skinSrc = readSkinEngineAll();
  assert.ok(skinSrc.includes('LAUNCHER_WINDOW_INTENT_FILE'));
  assert.ok(skinSrc.includes('SKIN_ENGINE_PORT_FILE'));
  assert.ok(skinSrc.includes('applyPendingLauncherWindowIntent'));
  assert.ok(skinSrc.includes('/api/launcher/window-bounds'));
  assert.ok(skinSrc.includes('/api/launcher/window-action'));
  assert.ok(skinSrc.includes('/api/launcher/splash-active'));
  assert.ok(skinSrc.includes('/api/launcher/splash-dismissed'));
  assert.ok(skinSrc.includes('/api/mac-launcher/accessibility'));
  assert.ok(skinSrc.includes('/api/mac-launcher/request-accessibility'));
  assert.ok(skinSrc.includes('agy-mac-drag-proxy'));
  assert.ok(skinSrc.includes('window.moveTo'));

  const overlaySrc = readText('loadingOverlay.js');
  assert.ok(overlaySrc.includes('#boot-drag-bar') && overlaySrc.includes('-webkit-app-region: drag'), 'Route C: loadingOverlay.js must include top native drag bar');

  const panelHtml = readText('sidecars/panel/index.html');
  assert.ok(panelHtml.includes('id="cfg-macSplashSeamlessDrag"') && panelHtml.includes('id="mac-ax-auth-btn"'), 'Sidecar panel must expose opt-in Route B toggle and auth button');

  const platformHostSrc = readText('scripts/platform-host.mjs');
  assert.ok(platformHostSrc.includes("'/usr/bin/open'") && platformHostSrc.includes("'--ax-out'"), 'macOS Accessibility checks must run via LaunchServices open so TCC attributes to AntigravitySkinAgent instead of Antigravity.app');
  assert.ok(platformHostSrc.includes('.agy-launcher-build-hash') && platformHostSrc.includes('computeMacLauncherBuildHash'), 'macOS launcher builder must reuse unchanged signed bundle so Accessibility CDHash is preserved across non-Swift updates');
  assert.ok(swiftSrc.includes('--ax-out') && swiftSrc.includes('writeAxResultAndExit'), 'mac-splash-launcher.swift must support atomic --ax-out result file for LaunchServices Accessibility checks');

  if (process.platform === 'darwin') {
    const { execFileSync } = await import('node:child_process');
    const tmpBin = path.join(os.tmpdir(), `agy-mac-splash-test-${process.pid}`);
    try {
      execFileSync('swiftc', [
        '-O',
        '-framework', 'AppKit',
        '-framework', 'WebKit',
        '-framework', 'CoreGraphics',
        '-framework', 'ApplicationServices',
        path.resolve('scripts/mac-splash-launcher.swift'),
        '-o', tmpBin
      ], { encoding: 'utf8' });
      assert.ok(fs.existsSync(tmpBin));
    } finally {
      try { fs.rmSync(tmpBin, { force: true }); } catch (_) {}
    }
  }
});
