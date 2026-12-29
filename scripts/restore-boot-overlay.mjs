import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  findOriginalResourcesDir,
  resolveMacLaunchTarget,
  updateKernelInjectionConfig,
  patchWindowsShortcuts,
  getWindowsLauncherPaths,
  getDefaultPluginRoot
} from './platform-host.mjs';
import {
  sleep,
  buildCleanElectronEnv,
  closeRunningAntigravity,
  findWindowsAntigravityExe,
  launchWindowsExe
} from './host-lifecycle.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
const NO_RESTART = args.includes('--no-restart');
const FROM_PLUGIN = args.includes('--from-plugin');
const IS_DETACHED_WORKER = args.includes('--detached-worker');
const delayArg = args.find(a => a.startsWith('--delay-ms='));
const DELAY_MS = delayArg ? Math.max(0, Number(delayArg.split('=')[1]) || 0) : 0;
const RESTORE_LOG = path.join(os.tmpdir(), 'antigravity-skin-restore.log');

function logRestore(msg) {
  try { fs.appendFileSync(RESTORE_LOG, `[${new Date().toISOString()}] ${msg}\n`, 'utf8'); } catch (_) {}
}

if (IS_DETACHED_WORKER && DELAY_MS > 0) await sleep(DELAY_MS);
logRestore(`restore-boot-overlay started (detached=${IS_DETACHED_WORKER}, fromPlugin=${FROM_PLUGIN})`);

console.log('==================================================');
console.log('  Antigravity 前置开机动画与内核补丁一键还原工具');
console.log('==================================================');

if (process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') {
  console.log('📌 提示：当前脚本仅适用于 Windows、macOS 与 Linux 系统。');
  process.exit(0);
}

const resourcesDir = findOriginalResourcesDir({ includeBackupOnly: true });
if (!resourcesDir) {
  console.error('❌ 未找到 Antigravity 安装目录！');
  process.exit(1);
}

const asarPath = path.join(resourcesDir, 'app.asar');
const backupPath = path.join(resourcesDir, 'app.asar.bak');
if (!fs.existsSync(backupPath)) {
  console.error(`❌ 未找到官方备份文件: ${backupPath}，无法自动还原。`);
  process.exit(1);
}

const isInsideAntigravityHost = !!(process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_CSRF_TOKEN || process.env.SKIP_KILL === '1');

if (process.platform === 'win32' && isInsideAntigravityHost && FROM_PLUGIN && !IS_DETACHED_WORKER && !NO_RESTART) {
  const child = spawn(process.execPath, [__filename, '--detached-worker', '--from-plugin', '--delay-ms=1200'], {
    cwd: path.dirname(resourcesDir),
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: buildCleanElectronEnv({ stripHostRpc: true })
  });
  child.unref();
  console.log('🚀 已投递后台独立还原任务，正在重启 Antigravity 切换回零改包纯净启动...');
  process.exit(0);
}

let detectedExePath = null;
if (isInsideAntigravityHost) {
  console.log('📌 检测到当前运行于 Antigravity 宿主会话中，启用无感在线还原模式（跳过强制退出以防止中断会话）。');
} else {
  const res = await closeRunningAntigravity({
    broadMacMatch: true,
    waitMs: 4500,
    onStatus: (st) => {
      if (st === 'closing') {
        console.log('⚠️ 检测到 Antigravity 客户端正在运行，正在自动退出以恢复官方备份...');
        logRestore('killing Antigravity processes...');
      } else if (st === 'closed') {
        console.log('✅ Antigravity 客户端已成功退出。');
      }
    }
  });
  detectedExePath = res.detectedExePath;
}

try {
  let restoredOk = false;
  let lastCopyErr = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      if (fs.existsSync(asarPath)) fs.unlinkSync(asarPath);
      fs.copyFileSync(backupPath, asarPath);
      restoredOk = true;
      break;
    } catch (copyErr) {
      lastCopyErr = copyErr;
      await sleep(150);
    }
  }
  if (!restoredOk) throw lastCopyErr || new Error('restore copy failed');
  logRestore('successfully restored app.asar from app.asar.bak');
  console.log('✅ 已成功还原为 100% 官方原版 app.asar！');

  updateKernelInjectionConfig(false, getDefaultPluginRoot());
  if (process.platform === 'win32') {
    const regScript = path.join(__dirname, 'register-self-heal.mjs');
    if (fs.existsSync(regScript)) {
      try { execSync(`"${process.execPath}" "${regScript}" --unregister`, { stdio: 'ignore' }); } catch (_) {}
    }
    if (FROM_PLUGIN) {
      try { patchWindowsShortcuts({ pluginRoot: getDefaultPluginRoot() }); } catch (_) {}
    }
  }

  if (!NO_RESTART) {
    try {
      console.log('🚀 正在自动为您重新启动 Antigravity 客户端...');
      if (process.platform === 'darwin') {
        const launch = resolveMacLaunchTarget(resourcesDir);
        const launchArgs = FROM_PLUGIN ? '--args --remote-debugging-port=0' : '';
        const flag = (launch.target.startsWith('/') || launch.target.includes('.app')) ? '-a' : '-b';
        const targetCmd = `open ${flag} "${launch.target}" ${launchArgs}`.trim();
        if (isInsideAntigravityHost && FROM_PLUGIN) {
          const shCmd = `sleep 1.2; osascript -e 'tell application id "com.google.antigravity" to quit' >/dev/null 2>&1 || true; i=0; while pgrep -x "Antigravity" >/dev/null 2>&1 && [ $i -lt 30 ]; do sleep 0.2; i=$((i+1)); done; pkill -x "Antigravity" >/dev/null 2>&1 || true; sleep 0.3; ${targetCmd}`;
          spawn('sh', ['-c', shCmd], { detached: true, stdio: 'ignore' }).unref();
          console.log('✨ 已投递 macOS 后台安全重启，即将以官方原版零改包模式拉起！');
        } else {
          execSync(targetCmd, { stdio: 'ignore' });
          console.log('✨ 客户端已成功拉起启动！');
        }
      } else if (process.platform === 'win32') {
        const winLauncherExe = FROM_PLUGIN ? getWindowsLauncherPaths(getDefaultPluginRoot()).launcherExe : '';
        const exe = (winLauncherExe && fs.existsSync(winLauncherExe))
          ? winLauncherExe
          : findWindowsAntigravityExe({ detectedExePath, resourcesDir, excludeSplashLauncher: false });
        if (exe) {
          const isLauncher = Boolean(winLauncherExe && exe.toLowerCase() === winLauncherExe.toLowerCase());
          console.log(`🚀 正在自动为您重新启动 Antigravity 客户端 (${path.basename(exe)})...`);
          launchWindowsExe(exe, { passRemoteDebugPort: FROM_PLUGIN && !isLauncher });
          console.log('✨ 客户端已成功重新拉起启动！');
        } else {
          console.log('   重新启动 Antigravity 客户端即可恢复官方初始状态。');
        }
      } else {
        execSync(FROM_PLUGIN ? 'antigravity --remote-debugging-port=0 &' : 'antigravity &', { stdio: 'ignore' });
        console.log('✨ 客户端已成功拉起启动！');
      }
    } catch (_) {
      console.log('   重新启动 Antigravity 客户端即可恢复官方初始状态。');
    }
  }
} catch (e) {
  console.error('❌ 还原失败:', e.message);
  process.exit(1);
}
