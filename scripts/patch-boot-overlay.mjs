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
  getDefaultPluginRoot,
  runPowerShellScript
} from './platform-host.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolvePluginRootDir() {
  if (fs.existsSync(path.join(PROJECT_ROOT, 'plugin.json'))) return PROJECT_ROOT;
  return getDefaultPluginRoot();
}

// 确保 npx 与当前 node 同目录优先级最高，避免 GUI 启动环境 PATH 精简导致找不到 npx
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

// 1. 定位 Antigravity 原版 resources 目录（自动支持 macOS 隔离目录且跳过启动器）
function findResourcesDir() {
  return findOriginalResourcesDir({ platform: process.platform, home: os.homedir(), env: process.env });
}

const resourcesDir = findResourcesDir();
if (!resourcesDir) {
  console.error('❌ 未找到 Antigravity 安装目录下的 resources/app.asar！请确认客户端是否已正确安装。');
  process.exit(1);
}

const asarPath = path.join(resourcesDir, 'app.asar');
const backupPath = path.join(resourcesDir, 'app.asar.bak');
console.log(`[1/5] 检测到 Antigravity resources 目录: ${resourcesDir}`);

let detectedExePath = null;
const isDetachedWorker = process.env.__AGY_DETACHED_PATCHER === '1' || process.argv.includes('--detached-worker');
const skipRelaunch = process.env.SKIP_RELAUNCH === '1' || process.argv.includes('--no-restart');
const skipKill = process.env.SKIP_KILL === '1' || process.argv.includes('--from-host');
const isInsideAntigravityHost = !isDetachedWorker && !!(process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_CSRF_TOKEN || skipKill);

function getArgDelayMs() {
  const arg = process.argv.find(a => a.startsWith('--delay-ms='));
  if (!arg) return 0;
  const n = parseInt(arg.split('=')[1], 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : 0;
}

const startupDelayMs = getArgDelayMs();
if (startupDelayMs > 0) {
  await new Promise(resolve => setTimeout(resolve, startupDelayMs));
}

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

  const child = spawn('/bin/sh', ['-c', restartScript], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, AGY_LAUNCH_TARGET: launchTarget }
  });
  child.unref();
}

function spawnDetachedWindowsWorker() {
  const cleanEnv = { ...process.env };
  delete cleanEnv.ANTIGRAVITY_LS_ADDRESS;
  delete cleanEnv.ANTIGRAVITY_CSRF_TOKEN;
  delete cleanEnv.SKIP_KILL;
  delete cleanEnv.SKIP_RELAUNCH;
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  delete cleanEnv.ELECTRON_NO_ASAR;
  delete cleanEnv.NODE_OPTIONS;
  delete cleanEnv.NODE_ENV;
  delete cleanEnv.ATOM_SHELL_INTERNAL_RUN_AS_NODE;
  cleanEnv.__AGY_DETACHED_PATCHER = '1';

  const nodeExe = process.execPath || 'node';
  const needRunAsNode = path.basename(nodeExe).toLowerCase() !== 'node.exe';
  const tmpCmd = path.join(os.tmpdir(), `agy-patch-worker-${Date.now()}.cmd`);
  const cmdContent = [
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
  ].join('\r\n');
  fs.writeFileSync(tmpCmd, cmdContent, 'utf8');

  try {
    const psCmd = `Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','"${tmpCmd}"' -WindowStyle Hidden`;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCmd], {
      cwd: PROJECT_ROOT,
      detached: true,
      stdio: 'ignore',
      env: cleanEnv
    });
    child.unref();
    return true;
  } catch (_) {
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '""', '/min', tmpCmd], {
        cwd: PROJECT_ROOT,
        detached: true,
        stdio: 'ignore',
        env: cleanEnv
      });
      child.unref();
      return true;
    } catch (__) {
      return false;
    }
  }
}

// Windows 锁文件特殊性：如果在 Antigravity 宿主内部且需要重启，必须先脱离父进程树再关闭宿主并覆盖 app.asar
if (process.platform === 'win32' && isInsideAntigravityHost && !skipRelaunch) {
  if (spawnDetachedWindowsWorker()) {
    console.log('🚀 已派生独立后台修复守护进程，即将安全退出 Antigravity、写入补丁并自动重新启动...');
    process.exit(0);
  }
}

// 2. 检查并自动关闭运行中的 Antigravity 客户端（解除文件锁定）
function ensureProcessClosed() {
  if (isInsideAntigravityHost || skipKill) {
    console.log('📌 检测到当前运行于 Antigravity 宿主会话中，先完成补丁写入，稍后通过脱离进程自动安全重启。');
    return;
  }
  try {
    if (process.platform === 'win32') {
      try {
        const pPath = execSync('powershell.exe -NoProfile -NonInteractive -Command "(Get-Process -Name Antigravity, \'Antigravity IDE\' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -First 1)"', { encoding: 'utf8' }).trim();
        if (pPath && fs.existsSync(pPath)) {
          detectedExePath = pPath;
        }
      } catch (_) {}

      try {
        const out = execSync('tasklist /NH', { encoding: 'utf8' }).toLowerCase();
        const isRunning = out.includes('antigravity.exe') || out.includes('antigravity ide.exe');
        if (isRunning) {
          console.log('⚠️ 检测到 Antigravity 客户端正在运行，正在自动安全退出以解除文件锁定...');
          try {
            execSync('taskkill /F /IM Antigravity.exe /T', { stdio: 'ignore' });
          } catch (_) {}
          try {
            execSync('taskkill /F /IM "Antigravity IDE.exe" /T', { stdio: 'ignore' });
          } catch (_) {}

          // 等待进程完全释放，最长等待 3 秒
          const start = Date.now();
          while (Date.now() - start < 3000) {
            try {
              const chk = execSync('tasklist /NH', { encoding: 'utf8' }).toLowerCase();
              if (!chk.includes('antigravity.exe') && !chk.includes('antigravity ide.exe')) break;
            } catch (_) {
              break;
            }
            const t = Date.now();
            while (Date.now() - t < 150) {}
          }
          console.log('     ✅ Antigravity 客户端已成功退出，文件句柄已完全释放。');
        }
      } catch (_) {}
    } else if (process.platform === 'darwin') {
      let isRunning = false;
      try {
        const out = execSync('pgrep -f "/[A]ntigravity\\.app/Contents/"', { encoding: 'utf8' });
        if (out && out.trim()) isRunning = true;
      } catch (_) {}

      if (isRunning) {
        console.log('⚠️ 检测到 Antigravity 客户端正在运行，正在执行安全优雅退出...');
        try {
          execSync('osascript -e \'tell application "Antigravity" to quit\'', { stdio: 'ignore' });
        } catch (_) {}

        const start = Date.now();
        let exited = false;
        while (Date.now() - start < 4000) {
          try {
            const chk = execSync('pgrep -f "/[A]ntigravity\\.app/Contents/"', { encoding: 'utf8' });
            if (!chk || !chk.trim()) {
              exited = true;
              break;
            }
          } catch (_) {
            exited = true;
            break;
          }
          const t = Date.now();
          while (Date.now() - t < 150) {}
        }
        if (!exited) {
          try {
            execSync('pkill -f "/[A]ntigravity\\.app/Contents/"', { stdio: 'ignore' });
          } catch (_) {}
          const forceStart = Date.now();
          while (Date.now() - forceStart < 2000) {
            try {
              const chk = execSync('pgrep -f "/[A]ntigravity\\.app/Contents/"', { encoding: 'utf8' });
              if (!chk || !chk.trim()) break;
            } catch (_) {
              break;
            }
            const t = Date.now();
            while (Date.now() - t < 150) {}
          }
        }
        console.log('     ✅ Antigravity 客户端已成功退出，文件句柄已完全释放。');
      }
    } else {
      try {
        execSync('pkill -f antigravity', { stdio: 'ignore' });
      } catch (_) {}
    }
  } catch (_) {}
}

ensureProcessClosed();

// 3. 自动备份官方原版 app.asar
if (!fs.existsSync(backupPath)) {
  console.log(`[2/5] 正在创建官方原版安全备份: app.asar.bak ...`);
  fs.copyFileSync(asarPath, backupPath);
  console.log('     ✅ 备份成功！任何时候都可以一秒恢复原厂状态。');
} else {
  console.log(`[2/5] 官方备份 app.asar.bak 已存在，安全跳过备份。`);
}

// 4. 解包 app.asar 到临时目录
const tempExtractDir = path.join(os.tmpdir(), `agy-patch-${Date.now()}`);
console.log(`[3/5] 正在安全解包 app.asar 到临时沙箱...`);

try {
  execSync(`npx --yes @electron/asar extract "${asarPath}" "${tempExtractDir}"`, { stdio: 'inherit' });
} catch (e) {
  console.error('❌ 解包失败，错误信息:', e.message);
  process.exit(1);
}

// 5. 注入防闪白独立舞台开机引擎
console.log(`[4/5] 正在注入零闪白影院级溶出引擎 (硬件合成锁死 + 主窗口原生纯黑 + 独立幕布淡出)...`);

// A. 注入 loadingOverlay.js
const targetOverlayFile = path.join(tempExtractDir, 'dist', 'loadingOverlay.js');
const candidateOverlaySources = [
  path.join(PROJECT_ROOT, 'loadingOverlay.js'),
  path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'loadingOverlay.js'),
  'D:\\Project\\antigravity-skin\\loadingOverlay.js'
];
const overlaySourceFile = candidateOverlaySources.find(p => fs.existsSync(p));

if (!overlaySourceFile) {
  console.error(`❌ 未找到待注入的 loadingOverlay.js 源码文件，已检索路径: \n${candidateOverlaySources.join('\n')}`);
  process.exit(1);
}

const patchedOverlayCode = fs.readFileSync(overlaySourceFile, 'utf8');
fs.writeFileSync(targetOverlayFile, patchedOverlayCode, 'utf8');
console.log('     ✅ 已成功注入最新版 loadingOverlay.js 防闪白与活态化过渡引擎。');

// B. 确保 dist/utils.js 维持原版深浅色自适应（开屏动画关闭时完整复原官方浅白/深色原生 loading 底色）
const targetUtilsFile = path.join(tempExtractDir, 'dist', 'utils.js');
if (fs.existsSync(targetUtilsFile)) {
  let utilsCode = fs.readFileSync(targetUtilsFile, 'utf8');
  if (utilsCode.includes("const backgroundColor = '#000000';")) {
    utilsCode = utilsCode.replace(
      "const backgroundColor = '#000000';",
      "const backgroundColor = isLight ? '#FAFAFA' : '#131313';"
    );
    fs.writeFileSync(targetUtilsFile, utilsCode, 'utf8');
    console.log('     ✅ 已恢复 utils.js createWindow 原版深浅色自适应底色。');
  }
}

// C. 注入 remote-debugging-port 开启开关 (适配 Antigravity v2.33.0+ 默认禁用 CDP 端口的底层机制)
const targetMainFile = path.join(tempExtractDir, 'dist', 'main.js');
if (fs.existsSync(targetMainFile)) {
  let mainCode = fs.readFileSync(targetMainFile, 'utf8');
  if (!mainCode.includes("appendSwitch('remote-debugging-port'")) {
    const targetAnchor = "electron_1.app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');";
    if (mainCode.includes(targetAnchor)) {
      mainCode = mainCode.replace(
        targetAnchor,
        `${targetAnchor}\nelectron_1.app.commandLine.appendSwitch('remote-debugging-port', '0');`
      );
      fs.writeFileSync(targetMainFile, mainCode, 'utf8');
      console.log('     ✅ 已在 main.js 注入 remote-debugging-port 自动开启开关 (适配新版 Antigravity)。');
    }
  }
}

// 6. 重新打包 app.asar
console.log(`[5/5] 正在重新安全封装 app.asar ...`);
const tempAsarOut = path.join(resourcesDir, 'app.asar.tmp');

try {
  execSync(`npx --yes @electron/asar pack "${tempExtractDir}" "${tempAsarOut}"`, { stdio: 'inherit' });
  
  if (fs.existsSync(tempAsarOut) && fs.statSync(tempAsarOut).size > 100000) {
    try {
      if (fs.existsSync(asarPath)) {
        fs.unlinkSync(asarPath);
      }
      fs.renameSync(tempAsarOut, asarPath);
    } catch (_) {
      fs.copyFileSync(tempAsarOut, asarPath);
      try { fs.unlinkSync(tempAsarOut); } catch (_) {}
    }
    if (process.platform === 'darwin') {
      try {
        const appBundle = resolveMacAppBundlePath(resourcesDir);
        if (appBundle && fs.existsSync(appBundle)) {
          execSync(`codesign --force --deep --sign - "${appBundle}"`, { stdio: 'ignore' });
        }
      } catch (_) {}
    }

    // 同步插件配置状态（features.kernelInjection = true）与 Windows 开机自愈注册
    try {
      const pluginRoot = resolvePluginRootDir();
      updateKernelInjectionConfig(true, pluginRoot);
      if (process.platform === 'win32') {
        try { patchWindowsShortcuts({ pluginRoot, useSplashLauncher: false }); } catch (_) {}
        if (process.env.SELF_HEAL !== '1') {
          const regScript = path.join(pluginRoot, 'scripts', 'register-self-heal.mjs');
          if (fs.existsSync(regScript)) {
            execSync(`"${process.execPath}" "${regScript}"`, { stdio: 'ignore' });
          }
        }
      }
    } catch (_) {}

    console.log('🎉 恭喜！前置开机动画已成功完成动态联动升级！');
    console.log('');
    console.log('📌 本次真·零闪白终极升级：');
    console.log('  1. 【硬件合成图层锁死】：video 与舞台预先启用 3D 硬件图层 (translateZ)，绝不发生 DirectComposition 销毁闪白！');
    console.log('  2. 【原生自适应复原】：开机动效开启时智能进入专属舞台，功能关闭时 100% 完美复原官方原生 loading 动效与自适应浅白/深色底色！');
    console.log('  3. 【事件穿透阻断】：全屏 video 设置 pointer-events: none，点击全部由黑色舞台承接，消除媒体焦点闪烁！');
    console.log('  4. 【电影级溶图衔接】：450ms 贝塞尔曲线淡出完成后后台静默卸载视图，实现平滑溶出主界面。');

    // 7. 自动重新启动 Antigravity 客户端
    async function restartAntigravity() {
      if (process.platform === 'darwin' && isInsideAntigravityHost) {
        scheduleDetachedMacRestart(resourcesDir);
        console.log('🚀 补丁已写入！独立后台进程将在约 1 秒后自动优雅退出并重启 Antigravity 生效...');
        return;
      }
      if (isInsideAntigravityHost) {
        console.log('⚡ 在线热注入完成：app.asar 补丁已就绪！下次直接打开官方 Antigravity（无需任何启动器或参数）即可秒级生效！');
        return;
      }
      try {
        console.log('');
        console.log('🚀 正在自动为您启动 Antigravity 客户端...');
        if (process.platform === 'darwin') {
          const launchInfo = resolveMacLaunchTarget(resourcesDir);
          const launchTarget = launchInfo?.target || resolveMacAppBundlePath(resourcesDir);
          if (launchTarget && fs.existsSync(launchTarget)) {
            execSync(`open -a "${launchTarget}" --args --remote-debugging-port=0`, { stdio: 'ignore' });
            console.log('✨ 客户端已成功拉起启动！');
            return;
          }
          execSync('open -a Antigravity --args --remote-debugging-port=0', { stdio: 'ignore' });
          console.log('✨ 客户端已成功拉起启动！');
          return;
        } else if (process.platform === 'win32') {
          function findAntigravityExe() {
            // 1. 优先使用关闭前检测到的运行路径
            if (detectedExePath && fs.existsSync(detectedExePath)) {
              return detectedExePath;
            }

            // 2. 基于 resourcesDir 上层目录推导（精准命中当前实际打补丁的客户端）
            if (resourcesDir) {
              const parentDir = path.resolve(resourcesDir, '..');
              const directCandidates = [
                path.join(parentDir, 'Antigravity.exe'),
                path.join(parentDir, 'Antigravity IDE.exe')
              ];
              for (const c of directCandidates) {
                if (fs.existsSync(c)) return c;
              }
            }

            // 3. 检查桌面快捷方式指向的目标路径（通过 Windows Shell API 解析真实桌面目录，兼容 OneDrive 重定向）
            try {
              const realDesktop = runPowerShellScript("[Environment]::GetFolderPath('Desktop')");
              if (realDesktop && fs.existsSync(realDesktop)) {
                const lnkCandidates = [
                  path.join(realDesktop, 'Antigravity.lnk'),
                  path.join(realDesktop, 'Antigravity IDE.lnk'),
                  path.join(realDesktop, 'Antigravity (Skin).lnk')
                ];
                for (const lnk of lnkCandidates) {
                  if (fs.existsSync(lnk)) {
                    const target = runPowerShellScript(`(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk.replace(/'/g, "''")}').TargetPath`);
                    if (target && fs.existsSync(target) && !target.toLowerCase().endsWith('antigravityskinlauncher.exe')) return target;
                  }
                }
              }
            } catch (_) {}

            // 4. 标准候选路径
            const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
            const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
            const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

            const candidates = [
              path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
              path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
              path.join(localAppData, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe'),
              path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
              path.join(programFiles, 'Antigravity IDE', 'Antigravity IDE.exe'),
              path.join(programFilesX86, 'Antigravity', 'Antigravity.exe'),
              'D:\\soft\\Antigravity IDE\\Antigravity IDE.exe'
            ];
            for (const c of candidates) {
              if (fs.existsSync(c)) return c;
            }
            return null;
          }

          const exe = findAntigravityExe();
          if (exe) {
            const exeDir = path.dirname(exe);
            // 关键：彻底剔除可能导致 Electron 客户端静默退出为 Node CLI 的环境变量
            const cleanEnv = { ...process.env };
            delete cleanEnv.ELECTRON_RUN_AS_NODE;
            delete cleanEnv.ELECTRON_NO_ASAR;
            delete cleanEnv.NODE_OPTIONS;
            delete cleanEnv.NODE_ENV;
            delete cleanEnv.ATOM_SHELL_INTERNAL_RUN_AS_NODE;

            let launched = false;

            // 策略 1：使用 PowerShell Start-Process（调用 Win32 ShellExecuteEx，操作系统级独立派生，完全脱离控制台生命周期）
            try {
              execSync(`powershell.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath '${exe}' -ArgumentList '--remote-debugging-port=0' -WorkingDirectory '${exeDir}'"`, {
                windowsHide: true,
                stdio: 'ignore',
                env: cleanEnv
              });
              launched = true;
            } catch (_) {}

            // 策略 2：Node.js spawn 彻底分离进程组 (detached: true) 双重加固
            if (!launched) {
              try {
                const child = spawn(exe, ['--remote-debugging-port=0'], {
                  cwd: exeDir,
                  detached: true,
                  stdio: 'ignore',
                  env: cleanEnv
                });
                child.unref();
                launched = true;
              } catch (_) {}
            }

            // 状态验证：轮询检测客户端进程是否成功复活
            let runningConfirmed = false;
            const verifyStart = Date.now();
            while (Date.now() - verifyStart < 2500) {
              try {
                const chk = execSync('tasklist /NH', { encoding: 'utf8' }).toLowerCase();
                if (chk.includes('antigravity.exe') || chk.includes('antigravity ide.exe')) {
                  runningConfirmed = true;
                  break;
                }
              } catch (_) {}
              const t = Date.now(); while (Date.now() - t < 150) {}
            }

            if (runningConfirmed) {
              console.log('✨ 客户端已成功重新拉起启动并就绪！');
            } else {
              try {
                execSync(`powershell.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath '${exe}' -WorkingDirectory '${exeDir}'"`, {
                  windowsHide: true,
                  stdio: 'ignore',
                  env: cleanEnv
                });
                console.log('✨ 客户端拉起指令已成功发出！');
              } catch (_) {
                console.log('💡 启动指令已送达，若未弹出窗口请手动点击桌面图标启动。');
              }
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
    }

    if (!skipRelaunch) {
      await restartAntigravity();

      if (process.platform === 'win32' && !isDetachedWorker && !isInsideAntigravityHost) {
        console.log('');
        console.log('==================================================');
        console.log('🎉 恭喜！前置开机动画已成功完成动态联动升级！');
        console.log('==================================================');
        console.log('💡 补丁已全部就绪，本窗口将在 3 秒后自动关闭...');
        await new Promise(r => setTimeout(r, 3000));
      }
    } else if (skipRelaunch) {
      console.log('🩺 自愈/免重启模式完成：补丁已就绪，下次启动或按需重启后生效。');
    } else {
      console.log('⚡ 在线热注入完成：app.asar 已直接更新就绪，无需中断当前工作会话！');
    }
  } else {
    throw new Error('打包后的临时 asar 文件大小异常');
  }
} catch (e) {
  console.error('❌ 打包替换失败:', e.message);
  if (fs.existsSync(tempAsarOut)) try { fs.unlinkSync(tempAsarOut); } catch (_) {}
  process.exit(1);
} finally {
  try {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
  } catch (_) {}
}
