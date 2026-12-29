import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  findOriginalResourcesDir,
  restoreWindowsShortcuts,
  teardownMacZeroPatchLauncher,
  writeJsonAtomic,
  readJsonSafe
} from './platform-host.mjs';
import { setPluginEnabledViaRpc } from './host-lifecycle.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const home = os.homedir();
const targetPluginDir = path.join(home, '.gemini', 'config', 'plugins', 'antigravity-skin');
const configFile = path.join(home, '.gemini', 'config', 'config.json');

console.log('==================================================');
console.log('  正在卸载 Antigravity 主题与皮肤插件...');
console.log('==================================================');

console.log('[1/4] 清理开机自愈守护与纯净启动入口...');
const unregisterScript = fs.existsSync(path.join(targetPluginDir, 'scripts', 'register-self-heal.mjs'))
  ? path.join(targetPluginDir, 'scripts', 'register-self-heal.mjs')
  : path.join(PROJECT_ROOT, 'scripts', 'register-self-heal.mjs');
if (process.platform === 'win32') {
  try { execSync('taskkill /F /IM AntigravitySkinLauncher.exe /T', { stdio: 'ignore' }); } catch (_) {}
  if (fs.existsSync(unregisterScript)) {
    try { execSync(`"${process.execPath}" "${unregisterScript}" --unregister`, { stdio: 'inherit' }); } catch (_) {}
  }
  try { restoreWindowsShortcuts({ pluginRoot: targetPluginDir, removeLauncher: true }); } catch (_) {}
}

console.log('[2/4] 检查官方备份并恢复零改包原版状态...');
if (process.platform === 'win32' || process.platform === 'darwin') {
  const resourcesDir = findOriginalResourcesDir({ includeBackupOnly: true });
  const hasBackup = resourcesDir && fs.existsSync(path.join(resourcesDir, 'app.asar.bak'));
  const restoreScript = fs.existsSync(path.join(targetPluginDir, 'scripts', 'restore-boot-overlay.mjs'))
    ? path.join(targetPluginDir, 'scripts', 'restore-boot-overlay.mjs')
    : path.join(PROJECT_ROOT, 'scripts', 'restore-boot-overlay.mjs');
  if (hasBackup && fs.existsSync(restoreScript)) {
    try { execSync(`"${process.execPath}" "${restoreScript}" --no-restart`, { stdio: 'inherit' }); } catch (_) {}
  }
}

if (process.platform === 'darwin') {
  try { teardownMacZeroPatchLauncher(); } catch (_) {}
}

if (fs.existsSync(targetPluginDir)) {
  console.log('[3/4] 移除插件挂载目录...');
  try {
    const stat = fs.lstatSync(targetPluginDir);
    if (stat.isSymbolicLink()) fs.unlinkSync(targetPluginDir);
    else fs.rmSync(targetPluginDir, { recursive: true, force: true });
  } catch (_) {
    if (process.platform === 'win32') {
      execSync(`rmdir /s /q "${targetPluginDir}"`, { shell: 'cmd.exe', stdio: 'ignore' });
    }
  }
}

console.log('[4/4] 注销插件配置...');
if (!(await setPluginEnabledViaRpc(false)) && fs.existsSync(configFile)) {
  try {
    const configData = readJsonSafe(configFile);
    if (configData?.plugins?.['antigravity-skin']) {
      delete configData.plugins['antigravity-skin'];
      writeJsonAtomic(configFile, configData);
    }
  } catch (_) {}
}

console.log('==================================================');
console.log(' [√] 卸载成功！已安全还原为官方初始状态。');
if (process.argv.includes('--purge-data')) {
  const sidecarDataDir = path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin');
  if (fs.existsSync(sidecarDataDir)) {
    try { fs.rmSync(sidecarDataDir, { recursive: true, force: true }); } catch (_) {}
    console.log(' 🧹 已根据 --purge-data 参数清理看板历史统计数据。');
  }
} else {
  console.log(' 💾 看板历史统计数据 (history-v1 / usage-v1) 已保留，如需彻底清理请附加 --purge-data。');
}
console.log('==================================================');
