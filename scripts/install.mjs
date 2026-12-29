import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrateLegacyPulse } from './migrate-pulse.mjs';
import {
  findOriginalResourcesDir,
  detectAsarPatchState,
  patchWindowsShortcuts,
  getWindowsLauncherPaths,
  setupMacZeroPatchLauncher,
  ensureMacDockPinnedOnFirstInstall,
  resolveMacLaunchTarget,
  normalizeMacLauncherMode,
  spawnDetachedMacLauncherWorker,
  writeJsonAtomic,
  readJsonSafe
} from './platform-host.mjs';
import {
  sleep,
  setPluginEnabledViaRpc,
  closeRunningAntigravity,
  isWindowsAntigravityRunning,
  findWindowsAntigravityExe,
  launchWindowsExe
} from './host-lifecycle.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const home = os.homedir();
const pluginsDir = path.join(home, '.gemini', 'config', 'plugins');
const targetPluginDir = path.join(pluginsDir, 'antigravity-skin');
const configFile = path.join(home, '.gemini', 'config', 'config.json');

const IS_DETACHED_MAC_LAUNCHER = process.argv.includes('--detached-mac-launcher');

function parseCliArgValue(prefix) {
  const hit = process.argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

async function runDetachedMacLauncherWorker() {
  if (process.platform !== 'darwin') return;
  const delayRaw = parseInt(parseCliArgValue('--delay-ms='), 10);
  const delayMs = Number.isFinite(delayRaw) && delayRaw > 0 ? Math.min(delayRaw, 10000) : 1500;
  const mode = normalizeMacLauncherMode(parseCliArgValue('--mode='));
  const logFile = path.join(os.tmpdir(), 'antigravity-skin-mac-launcher.log');
  const log = (msg) => {
    try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`, 'utf8'); } catch (_) {}
  };

  log(`detached mac launcher worker started (mode=${mode}, delayMs=${delayMs})`);
  await sleep(delayMs);
  await closeRunningAntigravity({ waitMs: 5000, onStatus: (st) => log(`mac close state: ${st}`) });

  let macRes = { ok: false, reason: 'not_executed' };
  try {
    macRes = setupMacZeroPatchLauncher({ mode, isInsideHost: false });
    log(`setupMacZeroPatchLauncher result: ${JSON.stringify(macRes)}`);
    if (macRes.ok) {
      const dockRes = ensureMacDockPinnedOnFirstInstall({ mode: macRes.mode || mode, home });
      log(`ensureMacDockPinnedOnFirstInstall result: ${JSON.stringify(dockRes)}`);
    }
  } catch (e) {
    log(`setupMacZeroPatchLauncher error: ${e.message}`);
  }

  try {
    const launch = resolveMacLaunchTarget();
    const argSuffix = launch.isLauncher ? '' : ' --args --remote-debugging-port=0';
    const flag = (launch.target.startsWith('/') || launch.target.includes('.app')) ? '-a' : '-b';
    execSync(`open ${flag} "${launch.target}"${argSuffix}`, { stdio: 'ignore' });
    log(`relaunched Antigravity via ${launch.target}`);
  } catch (e) {
    log(`relaunch error: ${e.message}`);
    if (macRes?.realAppPath && fs.existsSync(macRes.realAppPath)) {
      try {
        execSync(`open -a "${macRes.realAppPath}" --args --remote-debugging-port=0`, { stdio: 'ignore' });
        log(`fallback relaunched Antigravity via ${macRes.realAppPath}`);
      } catch (e2) {
        log(`fallback relaunch error: ${e2.message}`);
      }
    }
  }
}

if (IS_DETACHED_MAC_LAUNCHER) {
  await runDetachedMacLauncherWorker();
  process.exit(0);
}

console.log('==================================================');
console.log('  正在安装与优化 Antigravity 主题与皮肤插件...');
console.log('==================================================');

const isInsideAntigravityHost = !!(process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_CSRF_TOKEN);
const WITH_KERNEL_INJECTION = process.argv.includes('--with-kernel-injection');

let detectedExePath = null;
if (isInsideAntigravityHost) {
  console.log('💡 检测到当前正运行于 Antigravity 宿主环境/内置会话中，跳过退出主进程以防止会话中断。');
} else {
  const closeRes = await closeRunningAntigravity({
    includeLanguageServer: true,
    gracefulWindows: true,
    broadMacMatch: true,
    waitMs: 4500,
    onStatus: (st) => {
      if (st === 'closing') console.log('⚠️ 检测到 Antigravity 客户端或后台服务正在运行，正在自动安全退出以解除文件锁定...');
      else if (st === 'closed') console.log('     ✅ Antigravity 客户端及后台语言服务已安全就绪。');
    }
  });
  detectedExePath = closeRes.detectedExePath;
}

// 0.5 检测并平滑替换存量独立版 antigravity-pulse
try {
  const pulseMigration = await migrateLegacyPulse({
    home,
    pluginsDir,
    configFile,
    targetPluginDir,
    isInsideHost: isInsideAntigravityHost
  });
  if (pulseMigration.detected || pulseMigration.asarResult?.restored || pulseMigration.dataResult?.copied?.length) {
    console.log('🔄 检测到存量独立版反重力看板 (antigravity-pulse)，已完成无损数据迁移与平滑替换。');
  }
} catch (migErr) {
  console.error('❌ 存量反重力看板替换检查失败:', migErr.message);
  process.exit(1);
}

// 1. 纯净白名单部署
fs.mkdirSync(pluginsDir, { recursive: true });
console.log(`[1/3] 部署精简纯净运行时至 ${targetPluginDir}...`);

let savedUserConfig = null;
const userConfigFile = path.join(targetPluginDir, 'config', 'config.json');
if (fs.existsSync(userConfigFile)) {
  try { savedUserConfig = fs.readFileSync(userConfigFile, 'utf8'); } catch (_) {}
}
fs.mkdirSync(targetPluginDir, { recursive: true });

const WHITELIST_DIRS = ['client', 'sidecars', 'assets', 'scripts'];
const WHITELIST_FILES = [
  'plugin.json', 'config.default.json', 'package.json', 'README.md', 'CHANGELOG.md',
  'loadingOverlay.js', 'provisionSplash.js',
  'install.bat', 'uninstall.bat', 'install.ps1', 'uninstall.ps1', 'install.sh', 'uninstall.sh',
  'patch-loading.bat', 'restore-loading.bat', 'self-heal.bat'
];

function filesHaveSameContent(srcPath, destPath) {
  try {
    if (!fs.existsSync(destPath)) return false;
    const sStat = fs.statSync(srcPath);
    const dStat = fs.statSync(destPath);
    if (sStat.size !== dStat.size) return false;
    return Buffer.compare(fs.readFileSync(srcPath), fs.readFileSync(destPath)) === 0;
  } catch (_) {
    return false;
  }
}

function copyDirSafe(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.includes('.git') || entry.name.includes('node_modules') || entry.name.endsWith('.png.tmp')) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSafe(srcPath, destPath);
    } else {
      try {
        if (!filesHaveSameContent(srcPath, destPath)) {
          fs.copyFileSync(srcPath, destPath);
        }
      } catch (_) {}
    }
  }
}

for (const dir of WHITELIST_DIRS) {
  copyDirSafe(path.join(PROJECT_ROOT, dir), path.join(targetPluginDir, dir));
}
for (const file of WHITELIST_FILES) {
  const src = path.join(PROJECT_ROOT, file);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(targetPluginDir, file));
}

// 清理旧版本已退役的客户端模块与宿主汉化词典，避免无用大文件滞留插件目录
const OBSOLETE_PLUGIN_PATHS = [
  'client/i18n',
  'client/modules/i18n-engine.js',
  'client/modules/appearance-menu.js',
  'client/modules/wallpaper-library-ui.js',
  'client/modules/media-display-modal.js',
  'client/modules/dashboard-settings.js',
  'client/modules/agy-modal.js',
  'client/modules/crt-theme.js',
  'client/styles/crt-theme.css'
];
for (const rel of OBSOLETE_PLUGIN_PATHS) {
  const obsoletePath = path.join(targetPluginDir, rel);
  if (fs.existsSync(obsoletePath)) {
    try { fs.rmSync(obsoletePath, { recursive: true, force: true }); } catch (_) {}
  }
}

// 恢复用户配置或由默认配置初始化
const destConfigDir = path.join(targetPluginDir, 'config');
fs.mkdirSync(destConfigDir, { recursive: true });
const targetUserConfigFile = path.join(destConfigDir, 'config.json');

if (savedUserConfig) {
  fs.writeFileSync(targetUserConfigFile, savedUserConfig, 'utf8');
} else if (!fs.existsSync(targetUserConfigFile)) {
  const defaultCfg = path.join(targetPluginDir, 'config.default.json');
  if (fs.existsSync(defaultCfg)) fs.copyFileSync(defaultCfg, targetUserConfigFile);
}

// 同步 kernelInjection 与 macLauncherMode
let pluginFeatureCfg = readJsonSafe(targetUserConfigFile) || {};
if (!pluginFeatureCfg.features || typeof pluginFeatureCfg.features !== 'object') pluginFeatureCfg.features = {};
let featureCfgChanged = false;
if (WITH_KERNEL_INJECTION && pluginFeatureCfg.features.kernelInjection !== true) {
  pluginFeatureCfg.features.kernelInjection = true;
  featureCfgChanged = true;
} else if (typeof pluginFeatureCfg.features.kernelInjection !== 'boolean') {
  const hostResources = findOriginalResourcesDir();
  const hostAsar = hostResources ? path.join(hostResources, 'app.asar') : null;
  const hostPatched = !!(hostAsar && fs.existsSync(hostAsar) && detectAsarPatchState(hostAsar).patched);
  pluginFeatureCfg.features.kernelInjection = hostPatched;
  featureCfgChanged = true;
  if (hostPatched) console.log('  [i] 检测到旧版内置内核补丁，已自动平滑继承可选内核注入状态 (kernelInjection = true)。');
}
const normalizedMacMode = normalizeMacLauncherMode(pluginFeatureCfg.features.macLauncherMode);
if (pluginFeatureCfg.features.macLauncherMode !== normalizedMacMode) {
  pluginFeatureCfg.features.macLauncherMode = normalizedMacMode;
  featureCfgChanged = true;
}
if (featureCfgChanged) writeJsonAtomic(targetUserConfigFile, pluginFeatureCfg);

const effectiveKernelInjection = pluginFeatureCfg.features.kernelInjection === true;
const effectiveMacLauncherMode = normalizedMacMode;

if (!fs.existsSync(path.join(targetPluginDir, 'plugin.json'))) {
  throw new Error('插件挂载失败：未能生成目标 plugin.json');
}

// 2. 配置插件启用状态（优先 RPC，回退原子写文件）
console.log('[2/3] 配置插件启用状态...');
if (await setPluginEnabledViaRpc(true)) {
  console.log('  [√] 已通过 Antigravity 官方 Language Server RPC 热注册并启用插件。');
} else {
  const configData = readJsonSafe(configFile) || {};
  if (!configData.plugins) configData.plugins = {};
  configData.plugins['antigravity-skin'] = { enabled: true };
  writeJsonAtomic(configFile, configData);
  console.log('  [√] 已原子化写入 ~/.gemini/config/config.json 启用配置。');
}

// 3. 清理运行中会话可能残留的观察器
console.log('[3/3] 检测当前运行中的客户端会话...');
async function cleanRunningHost() {
  const portFile = process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort')
    : (process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')
      : path.join(home, '.config', 'Antigravity', 'DevToolsActivePort'));
  if (!fs.existsSync(portFile)) return;
  try {
    const port = parseInt(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim(), 10);
    if (!port) return;
    const listRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/json/list`, res => {
        let d = '';
        res.on('data', chunk => d += chunk);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
      }).on('error', reject);
    });
    for (const target of listRes) {
      const url = target.url || '';
      if ((target.type === 'page' || !target.type) && target.webSocketDebuggerUrl &&
          !url.startsWith('data:') && !url.startsWith('plugin://') && !url.startsWith('devtools://') &&
          typeof WebSocket !== 'undefined') {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        ws.onopen = () => {
          ws.send(JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: {
              expression: `
                if (window.__agyWallpaperObserver) { try { window.__agyWallpaperObserver.disconnect(); } catch(e){} window.__agyWallpaperObserver = null; }
                if (window.__agyBubbleObserver) { try { window.__agyBubbleObserver.disconnect(); } catch(e){} window.__agyBubbleObserver = null; }
                if (typeof window.__agPulseDispose === 'function') { try { window.__agPulseDispose(); } catch(e){} }
                if (window.__agPulseRuntimeBridge?.dispose) { try { window.__agPulseRuntimeBridge.dispose(); } catch(e){} }
                const oldVid = document.getElementById('agy-dynamic-video');
                if (oldVid) { oldVid.pause(); oldVid.remove(); }
                window.__AG_SKIN_ATTACHED__ = false;
              `
            }
          }));
          setTimeout(() => { try { ws.close(); } catch (_) {} }, 300);
        };
      }
    }
  } catch (_) {}
}
await cleanRunningHost();

// 4. 启动入口配置（默认 100% 零改包；可选内核注入）
if (effectiveKernelInjection) {
  if (process.platform === 'win32') {
    const registerScript = path.join(targetPluginDir, 'scripts', 'register-self-heal.mjs');
    if (fs.existsSync(registerScript)) {
      try {
        console.log('\n[4/5] 检测到已启用可选内核注入，正在同步开机自愈守护...');
        execSync(`"${process.execPath}" "${registerScript}"`, { stdio: 'inherit' });
      } catch (_) {
        console.log('  ⚠️ 开机自愈守护注册失败，可稍后双击 self-heal.bat 手动重试。');
      }
    }
    try { patchWindowsShortcuts({ pluginRoot: targetPluginDir }); } catch (_) {}
  }

  console.log('\n[5/5] 正在同步可选客户端内核调试端口与前置动效补丁 (kernelInjection = true)...');
  const deployedPatchScript = path.join(targetPluginDir, 'scripts', 'patch-boot-overlay.mjs');
  const patchScript = fs.existsSync(deployedPatchScript) ? deployedPatchScript : path.join(PROJECT_ROOT, 'scripts', 'patch-boot-overlay.mjs');
  if (fs.existsSync(patchScript)) {
    try {
      execSync(`"${process.execPath}" "${patchScript}"`, { stdio: 'inherit' });
    } catch (e) {
      console.log('  ⚠️ 可选内核补丁执行出现异常:', e.message);
      console.log('     👉 您可随时在插件控制面板中点击「重新修复」或「还原官方原版」！');
    }
  }
} else if (process.platform === 'win32') {
  const registerScript = path.join(targetPluginDir, 'scripts', 'register-self-heal.mjs');
  if (fs.existsSync(registerScript)) {
    try { execSync(`"${process.execPath}" "${registerScript}" --unregister`, { stdio: 'ignore' }); } catch (_) {}
  }
  console.log('\n[4/4] 正在配置 Windows 零改包原生 Splash 启动器与快捷方式...');
  try {
    const scRes = patchWindowsShortcuts({ pluginRoot: targetPluginDir });
    const summary = `更新 ${scRes.updated} 项${scRes.userCreated > 0 ? `，新建用户级快捷方式 ${scRes.userCreated} 项` : ''}。`;
    console.log(scRes.launcherMode ? `  [√] 原生防闪白启动器已编译就绪，快捷方式接管完成：${summary}` : `  [√] 快捷方式参数配置完成：${summary}`);
    if (scRes.skippedReadOnly > 0 && scRes.userCreated === 0) {
      console.log(`  ⚠️ 有 ${scRes.skippedReadOnly} 个系统只读目录快捷方式无写入权限，请从桌面用户级入口启动。`);
    }
  } catch (e) {
    console.log('  ⚠️ 配置快捷方式时出现非致命异常:', e.message);
  }
} else if (process.platform === 'darwin') {
  console.log(`\n[4/4] 正在配置 macOS 零改包 / 零重签无感启动器 (模式: ${effectiveMacLauncherMode})...`);
  try {
    const macRes = setupMacZeroPatchLauncher({ mode: effectiveMacLauncherMode, isInsideHost: isInsideAntigravityHost });
    if (macRes.ok) {
      console.log(`  [√] macOS 启动器已就绪: ${macRes.launcherPath || 'Antigravity.app'}`);
      const dockRes = ensureMacDockPinnedOnFirstInstall({ mode: macRes.mode || effectiveMacLauncherMode, home });
      if (dockRes.ok && !dockRes.alreadyPinnedOnce) console.log('  [√] 首次安装已自动将启动器固定到程序坞 (Dock)。');
    } else if (macRes.deferred === 'inside_host' || macRes.reason === 'host-running-skip-isolate') {
      const skipRelaunch = process.env.SKIP_RELAUNCH === '1' || process.argv.includes('--no-restart');
      const deployedInstallScript = path.join(targetPluginDir, 'scripts', 'install.mjs');
      if (skipRelaunch) {
        console.log('  💡 检测到运行于 Antigravity 宿主会话中，已跳过在线迁移 /Applications/Antigravity.app。');
      } else {
        try {
          const spawnRes = spawnDetachedMacLauncherWorker({
            mode: effectiveMacLauncherMode,
            pluginRoot: fs.existsSync(deployedInstallScript) ? targetPluginDir : PROJECT_ROOT,
            delayMs: 3000
          });
          if (!spawnRes.ok) throw new Error(spawnRes.reason || 'spawn_failed');
          console.log('  🚀 检测到当前运行于 Antigravity 宿主会话中，已派生独立后台迁移进程，将在约 3 秒后自动归位并重启！');
        } catch (spawnErr) {
          console.log(`  ⚠️ 无法派生后台迁移进程 (${spawnErr.message})，已回退至命令行包装 ~/.local/bin/antigravity。`);
        }
      }
    } else {
      console.log(`  ⚠️ macOS 启动器构建未能完成 (${macRes.reason || macRes.error || 'unknown'})，已回退至命令行包装 ~/.local/bin/antigravity。`);
    }
  } catch (e) {
    console.log('  ⚠️ 配置 macOS 启动器失败:', e.message);
  }
} else if (process.platform === 'linux') {
  console.log('\n[4/4] 正在配置 Linux 零改包 CLI 启动包装 (--remote-debugging-port=0)...');
  try {
    const binDir = path.join(home, '.local', 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const wrapperPath = path.join(binDir, 'antigravity');
    fs.writeFileSync(wrapperPath, [
      '#!/usr/bin/env bash',
      '# antigravity-skin zero-patch launcher wrapper',
      'REAL_BIN=""',
      'for p in /usr/bin/antigravity /usr/local/bin/antigravity /opt/Antigravity/antigravity /opt/antigravity/antigravity; do',
      '  if [ -x "$p" ] && [ "$p" != "$0" ]; then REAL_BIN="$p"; break; fi',
      'done',
      'if [ -z "$REAL_BIN" ]; then echo "Antigravity binary not found" >&2; exit 1; fi',
      'exec "$REAL_BIN" --remote-debugging-port=0 "$@"',
      ''
    ].join('\n'), { mode: 0o755 });
    console.log(`  [√] 已配置 CLI 启动包装: ${wrapperPath}`);
  } catch (e) {
    console.log('  ⚠️ 配置 Linux CLI 启动包装失败:', e.message);
  }
}

function restartAntigravity() {
  if (isInsideAntigravityHost) {
    console.log('\n✨ 插件、配置与启动入口已全量就绪！');
    return;
  }
  console.log('\n✨ 正在自动为您重新拉起 Antigravity 客户端...');
  try {
    if (process.platform === 'darwin') {
      const launch = resolveMacLaunchTarget();
      const argSuffix = launch.isLauncher ? '' : ' --args --remote-debugging-port=0';
      const flag = (launch.target.startsWith('/') || launch.target.includes('.app')) ? '-a' : '-b';
      execSync(`open ${flag} "${launch.target}"${argSuffix}`, { stdio: 'ignore' });
      console.log('✨ 客户端已成功重新拉起启动！');
    } else if (process.platform === 'win32') {
      if (isWindowsAntigravityRunning()) {
        console.log('✨ 客户端已成功重新拉起启动并就绪！');
        return;
      }
      const winLauncher = !effectiveKernelInjection ? getWindowsLauncherPaths(targetPluginDir).launcherExe : '';
      const exe = (winLauncher && fs.existsSync(winLauncher))
        ? winLauncher
        : findWindowsAntigravityExe({ detectedExePath, home, excludeSplashLauncher: false });
      if (exe) {
        const isLauncher = Boolean(winLauncher && exe.toLowerCase() === winLauncher.toLowerCase());
        launchWindowsExe(exe, { passRemoteDebugPort: !isLauncher });
        console.log('✨ 客户端已成功重新拉起启动！');
      } else {
        console.log('💡 未能自动找到 Antigravity.exe，请手动启动客户端。');
      }
    } else {
      execSync('antigravity --remote-debugging-port=0 &', { stdio: 'ignore' });
      console.log('✨ 客户端已成功重新拉起启动！');
    }
  } catch (_) {
    console.log('💡 如未自动启动，请手动打开 Antigravity 客户端。');
  }
}

restartAntigravity();

console.log('==================================================');
console.log(' [√] 部署与优化完成！');
console.log(` 部署目录：${targetPluginDir}`);
console.log('--------------------------------------------------');
if (effectiveKernelInjection) {
  console.log(' ⚡ 当前运行模式：可选内核注入模式 (kernelInjection = true)');
} else {
  console.log(' 🛡️ 当前运行模式：100% 零改包 / 零重签纯净启动 (推荐默认)');
}
console.log('==================================================');
