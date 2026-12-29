import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  findOriginalResourcesDir,
  findMacOriginalAppBundle,
  resolveMacLaunchTarget,
  updateKernelInjectionConfig,
  patchWindowsShortcuts,
  getDefaultPluginRoot
} from './platform-host.mjs';
import {
  sleep,
  buildCleanElectronEnv,
  closeRunningAntigravity,
  isWindowsAntigravityRunning,
  findWindowsAntigravityExe,
  launchWindowsExe
} from './host-lifecycle.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolvePluginRootDir() {
  return fs.existsSync(path.join(PROJECT_ROOT, 'plugin.json')) ? PROJECT_ROOT : getDefaultPluginRoot();
}

try {
  const execDir = path.dirname(process.execPath || '');
  if (execDir && !String(process.env.PATH || '').split(path.delimiter).includes(execDir)) {
    process.env.PATH = `${execDir}${path.delimiter}${process.env.PATH || ''}`;
  }
} catch (_) {}

console.log('==================================================');
console.log('  Antigravity 内核调试端口与开机动效补丁');
console.log('==================================================');

if (process.platform !== 'win32' && process.platform !== 'darwin') {
  console.log('📌 提示：当前脚本仅适用于 Windows 与 macOS 系统。');
  process.exit(0);
}

const resourcesDir = findOriginalResourcesDir({ platform: process.platform, home: os.homedir(), env: process.env });
if (!resourcesDir) {
  console.error('❌ 未找到 Antigravity 安装目录下的 resources/app.asar！请确认客户端是否已正确安装。');
  process.exit(1);
}

const asarPath = path.join(resourcesDir, 'app.asar');
const backupPath = path.join(resourcesDir, 'app.asar.bak');
console.log(`[1/5] 检测到 Antigravity resources 目录: ${resourcesDir}`);

const isDetachedWorker = process.env.__AGY_DETACHED_PATCHER === '1' || process.argv.includes('--detached-worker');
const skipRelaunch = process.env.SKIP_RELAUNCH === '1' || process.argv.includes('--no-restart');
const skipKill = process.env.SKIP_KILL === '1' || process.argv.includes('--from-host');
const isInsideAntigravityHost = !isDetachedWorker && !!(process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_CSRF_TOKEN || skipKill);

const delayArg = process.argv.find(a => a.startsWith('--delay-ms='));
const startupDelayMs = delayArg ? Math.min(Math.max(0, parseInt(delayArg.split('=')[1], 10) || 0), 10000) : 0;
if (startupDelayMs > 0) await sleep(startupDelayMs);

function resolveMacAppBundlePath(resDir) {
  if (resDir) {
    const candidate = path.resolve(resDir, '..', '..');
    if (candidate.endsWith('.app') && fs.existsSync(candidate)) return candidate;
  }
  return findMacOriginalAppBundle() || '';
}

function scheduleDetachedMacRestart(resDir) {
  const launchInfo = resolveMacLaunchTarget(resDir);
  const launchTarget = launchInfo?.target || resolveMacAppBundlePath(resDir);
  const restartScript = [
    'sleep 1.2',
    'osascript -e \'tell application id "com.google.antigravity" to quit\' >/dev/null 2>&1 || true',
    'i=0',
    'while [ $i -lt 30 ]; do',
    '  if ! pgrep -f "/[A]ntigravity\\.app/Contents/" >/dev/null 2>&1; then break; fi',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'if pgrep -f "/[A]ntigravity\\.app/Contents/" >/dev/null 2>&1; then',
    '  pkill -f "/[A]ntigravity\\.app/Contents/" >/dev/null 2>&1 || true',
    '  j=0',
    '  while [ $j -lt 15 ]; do',
    '    if ! pgrep -f "/[A]ntigravity\\.app/Contents/" >/dev/null 2>&1; then break; fi',
    '    sleep 0.2',
    '    j=$((j + 1))',
    '  done',
    'fi',
    'sleep 0.4',
    'if [ -n "$AGY_LAUNCH_TARGET" ] && [ -d "$AGY_LAUNCH_TARGET" ]; then',
    '  open -a "$AGY_LAUNCH_TARGET" --args --remote-debugging-port=0 >/dev/null 2>&1 || true',
    'else',
    '  open -a Antigravity --args --remote-debugging-port=0 >/dev/null 2>&1 || true',
    'fi'
  ].join('\n');

  spawn('/bin/sh', ['-c', restartScript], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, AGY_LAUNCH_TARGET: launchTarget }
  }).unref();
}

function spawnDetachedWindowsWorker() {
  const cleanEnv = buildCleanElectronEnv({ stripHostRpc: true, extra: { __AGY_DETACHED_PATCHER: '1' } });
  const nodeExe = process.execPath || 'node';
  const needRunAsNode = path.basename(nodeExe).toLowerCase() !== 'node.exe';
  const tmpCmd = path.join(os.tmpdir(), `agy-patch-worker-${Date.now()}.cmd`);
  fs.writeFileSync(tmpCmd, [
    '@echo off',
    'chcp 65001 >nul 2>&1',
    `cd /d "${PROJECT_ROOT}"`,
    'set "ANTIGRAVITY_LS_ADDRESS="',
    'set "ANTIGRAVITY_CSRF_TOKEN="',
    'set "SKIP_KILL="',
    'set "SKIP_RELAUNCH="',
    needRunAsNode ? 'set "ELECTRON_RUN_AS_NODE=1"' : 'set "ELECTRON_RUN_AS_NODE="',
    `"${nodeExe}" "${__filename}" --detached-worker --delay-ms=1200`,
    'del "%~f0" >nul 2>&1'
  ].join('\r\n'), 'utf8');

  try {
    const psCmd = `Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','"${tmpCmd}"' -WindowStyle Hidden`;
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCmd], {
      cwd: PROJECT_ROOT, detached: true, stdio: 'ignore', env: cleanEnv
    }).unref();
    return true;
  } catch (_) {
    try {
      spawn('cmd.exe', ['/c', 'start', '""', '/min', tmpCmd], {
        cwd: PROJECT_ROOT, detached: true, stdio: 'ignore', env: cleanEnv
      }).unref();
      return true;
    } catch (__) {
      return false;
    }
  }
}

if (process.platform === 'win32' && isInsideAntigravityHost && !skipRelaunch && spawnDetachedWindowsWorker()) {
  console.log('🚀 已派生独立后台修复守护进程，即将安全退出 Antigravity、写入补丁并自动重新启动...');
  process.exit(0);
}

let detectedExePath = null;
if (isInsideAntigravityHost || skipKill) {
  console.log('📌 检测到当前运行于 Antigravity 宿主会话中，先完成补丁写入，稍后通过脱离进程自动安全重启。');
} else {
  const closeRes = await closeRunningAntigravity({
    waitMs: 4000,
    onStatus: (st) => {
      if (st === 'closing') console.log('⚠️ 检测到 Antigravity 客户端正在运行，正在自动安全退出以解除文件锁定...');
      else if (st === 'closed') console.log('     ✅ Antigravity 客户端已成功退出，文件句柄已完全释放。');
    }
  });
  detectedExePath = closeRes.detectedExePath;
}

if (!fs.existsSync(backupPath)) {
  console.log('[2/5] 正在创建官方原版安全备份: app.asar.bak ...');
  fs.copyFileSync(asarPath, backupPath);
  console.log('     ✅ 备份成功！任何时候都可以一秒恢复原厂状态。');
} else {
  console.log('[2/5] 官方备份 app.asar.bak 已存在，安全跳过备份。');
}

const tempExtractDir = path.join(os.tmpdir(), `agy-patch-${Date.now()}`);
console.log('[3/5] 正在安全解包 app.asar 到临时沙箱...');
try {
  execSync(`npx --yes @electron/asar extract "${asarPath}" "${tempExtractDir}"`, { stdio: 'inherit' });
} catch (e) {
  console.error('❌ 解包失败，错误信息:', e.message);
  process.exit(1);
}

console.log('[4/5] 正在注入零闪白影院级溶出引擎...');
const candidateOverlaySources = [
  path.join(PROJECT_ROOT, 'loadingOverlay.js'),
  path.join(getDefaultPluginRoot(), 'loadingOverlay.js')
];
const overlaySourceFile = candidateOverlaySources.find(p => fs.existsSync(p));
if (!overlaySourceFile) {
  console.error(`❌ 未找到待注入的 loadingOverlay.js 源码文件，已检索路径:\n${candidateOverlaySources.join('\n')}`);
  process.exit(1);
}
fs.writeFileSync(path.join(tempExtractDir, 'dist', 'loadingOverlay.js'), fs.readFileSync(overlaySourceFile, 'utf8'), 'utf8');
console.log('     ✅ 已成功注入最新版 loadingOverlay.js 防闪白与活态化过渡引擎。');

const targetUtilsFile = path.join(tempExtractDir, 'dist', 'utils.js');
if (fs.existsSync(targetUtilsFile)) {
  const utilsCode = fs.readFileSync(targetUtilsFile, 'utf8');
  if (utilsCode.includes("const backgroundColor = '#000000';")) {
    fs.writeFileSync(
      targetUtilsFile,
      utilsCode.replace("const backgroundColor = '#000000';", "const backgroundColor = isLight ? '#FAFAFA' : '#131313';"),
      'utf8'
    );
    console.log('     ✅ 已恢复 utils.js createWindow 原版深浅色自适应底色。');
  }
}

const targetMainFile = path.join(tempExtractDir, 'dist', 'main.js');
if (fs.existsSync(targetMainFile)) {
  const mainCode = fs.readFileSync(targetMainFile, 'utf8');
  const targetAnchor = "electron_1.app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');";
  if (!mainCode.includes("appendSwitch('remote-debugging-port'") && mainCode.includes(targetAnchor)) {
    fs.writeFileSync(
      targetMainFile,
      mainCode.replace(targetAnchor, `${targetAnchor}\nelectron_1.app.commandLine.appendSwitch('remote-debugging-port', '0');`),
      'utf8'
    );
    console.log('     ✅ 已在 main.js 注入 remote-debugging-port 自动开启开关。');
  }
}

console.log('[5/5] 正在重新安全封装 app.asar ...');
const tempAsarOut = path.join(resourcesDir, 'app.asar.tmp');

try {
  execSync(`npx --yes @electron/asar pack "${tempExtractDir}" "${tempAsarOut}"`, { stdio: 'inherit' });
  if (!fs.existsSync(tempAsarOut) || fs.statSync(tempAsarOut).size <= 100000) {
    throw new Error('打包后的临时 asar 文件大小异常');
  }

  try {
    if (fs.existsSync(asarPath)) fs.unlinkSync(asarPath);
    fs.renameSync(tempAsarOut, asarPath);
  } catch (_) {
    fs.copyFileSync(tempAsarOut, asarPath);
    try { fs.unlinkSync(tempAsarOut); } catch (__) {}
  }

  if (process.platform === 'darwin') {
    try {
      const appBundle = resolveMacAppBundlePath(resourcesDir);
      if (appBundle && fs.existsSync(appBundle)) {
        execSync(`codesign --force --deep --sign - "${appBundle}"`, { stdio: 'ignore' });
      }
    } catch (_) {}
  }

  try {
    const pluginRoot = resolvePluginRootDir();
    updateKernelInjectionConfig(true, pluginRoot);
    if (process.platform === 'win32') {
      try { patchWindowsShortcuts({ pluginRoot, useSplashLauncher: false }); } catch (_) {}
      if (process.env.SELF_HEAL !== '1') {
        const regScript = path.join(pluginRoot, 'scripts', 'register-self-heal.mjs');
        if (fs.existsSync(regScript)) execSync(`"${process.execPath}" "${regScript}"`, { stdio: 'ignore' });
      }
    }
  } catch (_) {}

  console.log('🎉 恭喜！前置开机动画已成功完成动态联动升级！');

  if (!skipRelaunch) {
    if (process.platform === 'darwin' && isInsideAntigravityHost) {
      scheduleDetachedMacRestart(resourcesDir);
      console.log('🚀 补丁已写入！独立后台进程将在约 1 秒后自动优雅退出并重启 Antigravity 生效...');
    } else if (isInsideAntigravityHost) {
      console.log('⚡ 在线热注入完成：app.asar 补丁已就绪！下次启动直接生效！');
    } else {
      console.log('\n🚀 正在自动为您启动 Antigravity 客户端...');
      try {
        if (process.platform === 'darwin') {
          const launchTarget = resolveMacLaunchTarget(resourcesDir)?.target || resolveMacAppBundlePath(resourcesDir);
          execSync(
            (launchTarget && fs.existsSync(launchTarget))
              ? `open -a "${launchTarget}" --args --remote-debugging-port=0`
              : 'open -a Antigravity --args --remote-debugging-port=0',
            { stdio: 'ignore' }
          );
          console.log('✨ 客户端已成功拉起启动！');
        } else if (process.platform === 'win32') {
          const exe = findWindowsAntigravityExe({ detectedExePath, resourcesDir });
          if (exe) {
            launchWindowsExe(exe, { passRemoteDebugPort: true });
            let runningConfirmed = false;
            const verifyStart = Date.now();
            while (Date.now() - verifyStart < 2500) {
              if (isWindowsAntigravityRunning()) { runningConfirmed = true; break; }
              await sleep(150);
            }
            if (runningConfirmed) {
              console.log('✨ 客户端已成功重新拉起启动并就绪！');
            } else {
              launchWindowsExe(exe, { passRemoteDebugPort: false });
              console.log('✨ 客户端拉起指令已成功发出！');
            }
          } else {
            console.log('💡 未能自动找到 Antigravity.exe，请手动启动客户端。');
          }
        } else {
          execSync('antigravity &', { stdio: 'ignore' });
          console.log('✨ 客户端已成功拉起启动！');
        }
      } catch (_) {
        console.log('💡 如未自动启动，请手动打开 Antigravity 客户端。');
      }

      if (process.platform === 'win32' && !isDetachedWorker && !isInsideAntigravityHost) {
        console.log('\n💡 补丁已全部就绪，本窗口将在 3 秒后自动关闭...');
        await sleep(3000);
      }
    }
  } else {
    console.log('🩺 自愈/免重启模式完成：补丁已就绪，下次启动或按需重启后生效。');
  }
} catch (e) {
  console.error('❌ 打包替换失败:', e.message);
  if (fs.existsSync(tempAsarOut)) try { fs.unlinkSync(tempAsarOut); } catch (_) {}
  process.exit(1);
} finally {
  try { fs.rmSync(tempExtractDir, { recursive: true, force: true }); } catch (_) {}
}
