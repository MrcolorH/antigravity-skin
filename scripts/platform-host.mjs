/**
 * platform-host.mjs - 跨平台零改包启动器、快捷方式与原版客户端寻址共享底座
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execSync, execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PLATFORM_HOST_DIR = path.dirname(fileURLToPath(import.meta.url));

export const BOOT_PATCH_MARKER = 'agy-video-boot-host';
export const WIN_SPLASH_LAUNCHER_EXE = 'AntigravitySkinLauncher.exe';
export const MAC_LAUNCHER_BUNDLE_ID = 'com.antigravity-skin.launcher';
export const MAC_AGENT_BUNDLE_ID = 'com.antigravity-skin.agent';
export const MAC_AGENT_LABEL = 'com.antigravity-skin.agent';
export const MAC_OFFICIAL_BUNDLE_ID = 'com.google.antigravity';
export const LSREGISTER_PATH = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

export function normalizeMacLauncherMode(mode) {
  if (mode === 'keep_original') return 'keep_original';
  return 'agent';
}

export function getDefaultPluginRoot(home = os.homedir()) {
  return path.join(home, '.gemini', 'config', 'plugins', 'antigravity-skin');
}

export function getMacIsolationPaths(home = os.homedir()) {
  const isolationDir = path.join(home, 'Library', 'Application Support', 'AntigravitySkin.noindex');
  const isolatedApp = path.join(isolationDir, 'Antigravity.app');
  const agentApp = path.join(isolationDir, 'AntigravitySkinAgent.app');
  const agentPlist = path.join(home, 'Library', 'LaunchAgents', `${MAC_AGENT_LABEL}.plist`);
  const systemAppsApp = '/Applications/Antigravity.app';
  const userAppsApp = path.join(home, 'Applications', 'Antigravity.app');
  const keepOriginalLauncher = path.join(home, 'Applications', 'Antigravity Skin.app');
  return {
    isolationDir,
    isolatedApp,
    agentApp,
    agentPlist,
    systemAppsApp,
    userAppsApp,
    keepOriginalLauncher
  };
}

export function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpFile, json, 'utf8');
  try {
    fs.renameSync(tmpFile, filePath);
  } catch (_) {
    fs.copyFileSync(tmpFile, filePath);
    try { fs.unlinkSync(tmpFile); } catch (__) {}
  }
}

export function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (_) {
    return null;
  }
}

export function updateKernelInjectionConfig(enabled, pluginRoot = getDefaultPluginRoot()) {
  const cfgPath = path.join(pluginRoot, 'config', 'config.json');
  const defPath = path.join(pluginRoot, 'config.default.json');
  const cfg = readJsonSafe(cfgPath) || readJsonSafe(defPath) || { enabled: true, features: {} };
  if (!cfg.features || typeof cfg.features !== 'object') cfg.features = {};
  cfg.features.kernelInjection = !!enabled;
  writeJsonAtomic(cfgPath, cfg);
  return cfg;
}

export function getMacBundleId(appBundlePath) {
  if (!appBundlePath) return '';
  try {
    const plistPath = path.join(appBundlePath, 'Contents', 'Info.plist');
    if (!fs.existsSync(plistPath)) return '';
    const plist = fs.readFileSync(plistPath, 'utf8');
    const m = plist.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
    return m ? m[1].trim() : '';
  } catch (_) {
    return '';
  }
}

export function isLauncherAppBundle(appBundlePath) {
  if (!appBundlePath || !fs.existsSync(appBundlePath)) return false;
  const bid = getMacBundleId(appBundlePath);
  if (bid === MAC_LAUNCHER_BUNDLE_ID || bid === MAC_AGENT_BUNDLE_ID) return true;
  return fs.existsSync(path.join(appBundlePath, 'Contents', 'Resources', '.agy-launcher-marker'));
}

export function findMacOriginalAppBundle({ home = os.homedir(), extraBundles = [] } = {}) {
  const { isolatedApp, systemAppsApp, userAppsApp } = getMacIsolationPaths(home);
  const candidates = [...extraBundles, isolatedApp, systemAppsApp, userAppsApp];
  for (const appPath of candidates) {
    try {
      if (!appPath || !fs.existsSync(appPath)) continue;
      if (isLauncherAppBundle(appPath)) continue;
      const asar = path.join(appPath, 'Contents', 'Resources', 'app.asar');
      const bak = path.join(appPath, 'Contents', 'Resources', 'app.asar.bak');
      if (fs.existsSync(asar) || fs.existsSync(bak)) {
        return appPath;
      }
    } catch (_) {}
  }
  return null;
}

export function findAllOriginalResourcesDirs({
  platform = process.platform,
  home = os.homedir(),
  env = process.env,
  includeBackupOnly = false
} = {}) {
  const candidates = [];
  if (platform === 'darwin') {
    const { isolatedApp, systemAppsApp, userAppsApp } = getMacIsolationPaths(home);
    for (const appPath of [isolatedApp, systemAppsApp, userAppsApp]) {
      if (fs.existsSync(appPath) && !isLauncherAppBundle(appPath)) {
        candidates.push(path.join(appPath, 'Contents', 'Resources'));
      }
    }
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(localAppData, 'Programs', 'antigravity', 'resources'),
      path.join(localAppData, 'Programs', 'Antigravity', 'resources'),
      path.join(localAppData, 'Programs', 'Antigravity IDE', 'resources'),
      path.join(programFiles, 'Antigravity', 'resources'),
      path.join(programFiles, 'Antigravity IDE', 'resources'),
      path.join(programFilesX86, 'Antigravity', 'resources'),
      'D:\\soft\\Antigravity IDE\\resources'
    );
  } else {
    candidates.push(
      '/usr/lib/antigravity/resources',
      '/opt/Antigravity/resources',
      '/opt/antigravity/resources',
      path.join(home, '.local', 'share', 'antigravity', 'resources')
    );
  }

  const found = [];
  const seen = new Set();
  for (const dir of candidates) {
    try {
      const asar = path.join(dir, 'app.asar');
      const bak = path.join(dir, 'app.asar.bak');
      if (!fs.existsSync(asar) && !(includeBackupOnly && fs.existsSync(bak))) continue;
      let key = dir;
      if (platform === 'win32') {
        try { key = fs.realpathSync.native(dir).toLowerCase(); } catch (_) { key = dir.toLowerCase(); }
      }
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(dir);
    } catch (_) {}
  }
  return found;
}

export function findOriginalResourcesDir(opts = {}) {
  return findAllOriginalResourcesDirs(opts)[0] || null;
}

export function detectAsarPatchState(asarPath, readFileRawFn = null) {
  if (!asarPath || !fs.existsSync(asarPath)) {
    return { bootMarkerPresent: false, hasRemoteDebugSwitch: false, patched: false };
  }
  try {
    const buf = typeof readFileRawFn === 'function' ? readFileRawFn(asarPath) : fs.readFileSync(asarPath);
    const bootMarkerPresent = buf.includes(BOOT_PATCH_MARKER);
    const hasRemoteDebugSwitch = buf.includes("appendSwitch('remote-debugging-port'");
    return {
      bootMarkerPresent,
      hasRemoteDebugSwitch,
      patched: bootMarkerPresent || hasRemoteDebugSwitch
    };
  } catch (_) {
    return { bootMarkerPresent: false, hasRemoteDebugSwitch: false, patched: false };
  }
}

export function runPowerShellScript(scriptText) {
  const tmp = path.join(os.tmpdir(), `agy-ps-${process.pid}-${Date.now()}.ps1`);
  fs.writeFileSync(tmp, '\ufeff' + scriptText, 'utf8');
  try {
    return execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp
    ], {
      encoding: 'utf8',
      windowsHide: true
    }).trim();
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

export function getWindowsLauncherPaths(pluginRoot = getDefaultPluginRoot()) {
  const sourceInPlugin = path.join(pluginRoot, 'scripts', 'win-splash-launcher.cs');
  const sourceInRepo = path.join(PLATFORM_HOST_DIR, 'win-splash-launcher.cs');
  const sourcePath = fs.existsSync(sourceInPlugin) ? sourceInPlugin : sourceInRepo;
  const binDir = path.join(pluginRoot, 'bin');
  return {
    sourcePath,
    sourceInRepo,
    binDir,
    launcherExe: path.join(binDir, WIN_SPLASH_LAUNCHER_EXE),
    launcherConfig: path.join(binDir, 'launcher-config.json'),
    buildMeta: path.join(binDir, 'launcher-build.json'),
    shortcutBackup: path.join(pluginRoot, 'state', 'win-launcher-shortcuts.json'),
    userShortcutsState: path.join(pluginRoot, 'state', 'user-shortcuts.json')
  };
}

export function findWindowsCscCompiler({ env = process.env } = {}) {
  const winDir = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319')
  ];
  for (const fxDir of candidates) {
    const cscPath = path.join(fxDir, 'csc.exe');
    const wpfDir = path.join(fxDir, 'WPF');
    if (fs.existsSync(cscPath) && fs.existsSync(path.join(wpfDir, 'PresentationFramework.dll'))) {
      return { cscPath, fxDir, wpfDir };
    }
  }
  return null;
}

export function findWindowsRealAntigravityExe({
  home = os.homedir(),
  env = process.env,
  pluginRoot = getDefaultPluginRoot()
} = {}) {
  if (process.platform !== 'win32') return null;

  const resDir = findOriginalResourcesDir({ platform: 'win32', home, env, includeBackupOnly: true });
  if (resDir) {
    const appRoot = path.resolve(resDir, '..');
    for (const exeName of ['Antigravity.exe', 'Antigravity IDE.exe']) {
      const candidate = path.join(appRoot, exeName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  const { launcherConfig, shortcutBackup } = getWindowsLauncherPaths(pluginRoot);
  const cfg = readJsonSafe(launcherConfig);
  if (cfg?.realExePath && fs.existsSync(cfg.realExePath) && !cfg.realExePath.toLowerCase().endsWith(WIN_SPLASH_LAUNCHER_EXE.toLowerCase())) {
    return cfg.realExePath;
  }

  const backup = readJsonSafe(shortcutBackup);
  if (Array.isArray(backup?.items)) {
    for (const item of backup.items) {
      if (item?.targetPath && fs.existsSync(item.targetPath) && !item.targetPath.toLowerCase().endsWith(WIN_SPLASH_LAUNCHER_EXE.toLowerCase())) {
        return item.targetPath;
      }
    }
  }

  const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const programFiles = env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const fallbackExes = [
    path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
    path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
    path.join(localAppData, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe'),
    path.join(localAppData, 'Programs', 'Antigravity IDE', 'Antigravity.exe'),
    path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
    path.join(programFiles, 'Antigravity IDE', 'Antigravity IDE.exe'),
    path.join(programFilesX86, 'Antigravity', 'Antigravity.exe'),
    'D:\\soft\\Antigravity IDE\\Antigravity IDE.exe',
    'D:\\soft\\Antigravity IDE\\Antigravity.exe'
  ];
  for (const c of fallbackExes) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export function compileWindowsSplashLauncher({
  pluginRoot = getDefaultPluginRoot(),
  realExePath = '',
  force = false
} = {}) {
  if (process.platform !== 'win32') {
    return { ok: false, reason: 'not_win32' };
  }
  const paths = getWindowsLauncherPaths(pluginRoot);
  if (!fs.existsSync(paths.sourcePath)) {
    return { ok: false, reason: 'source_missing', sourcePath: paths.sourcePath };
  }

  const resolvedRealExe = realExePath || findWindowsRealAntigravityExe({ pluginRoot }) || '';
  fs.mkdirSync(paths.binDir, { recursive: true });
  writeJsonAtomic(paths.launcherConfig, {
    realExePath: resolvedRealExe,
    pluginRoot
  });

  const srcText = fs.readFileSync(paths.sourcePath, 'utf8');
  const srcSha256 = crypto.createHash('sha256').update(srcText).digest('hex');
  const existingMeta = readJsonSafe(paths.buildMeta);
  if (!force && fs.existsSync(paths.launcherExe) && existingMeta?.sha256 === srcSha256) {
    return { ok: true, cached: true, launcherExe: paths.launcherExe, realExePath: resolvedRealExe };
  }

  const compiler = findWindowsCscCompiler();
  if (!compiler) {
    return { ok: false, reason: 'csc_not_found' };
  }

  const tmpOut = path.join(paths.binDir, `AntigravitySkinLauncher.tmp.${process.pid}.${Date.now()}.exe`);
  try {
    const args = [
      '/nologo',
      '/target:winexe',
      '/utf8output',
      '/optimize+',
      `/out:${tmpOut}`,
      `/r:${path.join(compiler.wpfDir, 'PresentationFramework.dll')}`,
      `/r:${path.join(compiler.wpfDir, 'PresentationCore.dll')}`,
      `/r:${path.join(compiler.wpfDir, 'WindowsBase.dll')}`,
      '/r:System.Xaml.dll',
      '/r:System.Web.Extensions.dll',
      paths.sourcePath
    ];
    execFileSync(compiler.cscPath, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000
    });
    if (!fs.existsSync(tmpOut)) {
      return { ok: false, reason: 'compile_no_output' };
    }
    try {
      fs.renameSync(tmpOut, paths.launcherExe);
    } catch (_) {
      fs.copyFileSync(tmpOut, paths.launcherExe);
      try { fs.unlinkSync(tmpOut); } catch (__) {}
    }
    writeJsonAtomic(paths.buildMeta, {
      sha256: srcSha256,
      builtAt: new Date().toISOString(),
      cscPath: compiler.cscPath
    });
    return { ok: true, cached: false, launcherExe: paths.launcherExe, realExePath: resolvedRealExe };
  } catch (err) {
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch (_) {}
    if (fs.existsSync(paths.launcherExe)) {
      return { ok: true, cached: true, fallbackExisting: true, launcherExe: paths.launcherExe, realExePath: resolvedRealExe, warn: err.message };
    }
    return { ok: false, reason: 'compile_failed', error: err.message };
  }
}

export function patchWindowsShortcuts({
  pluginRoot = getDefaultPluginRoot(),
  useSplashLauncher
} = {}) {
  if (process.platform !== 'win32') {
    return { ok: true, updated: 0, userCreated: 0, skippedReadOnly: 0, launcherMode: false };
  }

  const pluginCfg = readJsonSafe(path.join(pluginRoot, 'config', 'config.json')) || {};
  const shouldUseLauncher = typeof useSplashLauncher === 'boolean'
    ? useSplashLauncher
    : !(pluginCfg?.features?.kernelInjection === true);

  const paths = getWindowsLauncherPaths(pluginRoot);
  const existingUserState = readJsonSafe(paths.userShortcutsState) || { created: [] };
  const existingBackup = readJsonSafe(paths.shortcutBackup) || { items: [] };
  let realExePath = findWindowsRealAntigravityExe({ pluginRoot }) || '';

  let launcherExe = '';
  let launcherCompileInfo = null;
  if (shouldUseLauncher) {
    launcherCompileInfo = compileWindowsSplashLauncher({ pluginRoot, realExePath });
    if (launcherCompileInfo.ok && launcherCompileInfo.launcherExe && fs.existsSync(launcherCompileInfo.launcherExe)) {
      launcherExe = launcherCompileInfo.launcherExe;
      if (launcherCompileInfo.realExePath) realExePath = launcherCompileInfo.realExePath;
    }
  }

  const backupJson = JSON.stringify(Array.isArray(existingBackup.items) ? existingBackup.items : []);
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$wsh = New-Object -ComObject WScript.Shell
$userDesktop = [Environment]::GetFolderPath('Desktop')
$userPrograms = [Environment]::GetFolderPath('Programs')
$commonDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
$commonPrograms = [Environment]::GetFolderPath('CommonPrograms')
$taskbar = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'

$launcherExe = '${launcherExe.replace(/'/g, "''")}'
$realExeFallback = '${realExePath.replace(/'/g, "''")}'
$useLauncher = ${launcherExe ? '$true' : '$false'}

$backupMap = @{}
try {
  $prevBackups = ConvertFrom-Json '${backupJson.replace(/'/g, "''")}'
  foreach ($b in $prevBackups) {
    if ($b -and $b.path) { $backupMap[$b.path.ToLower()] = $b }
  }
} catch {}

$dirs = @($userDesktop, $userPrograms, $commonDesktop, $commonPrograms, $taskbar) | Where-Object { $_ -and (Test-Path $_) }
$updated = 0
$alreadyOk = 0
$skippedReadOnly = 0
$readOnlyTargets = New-Object System.Collections.Generic.List[string]
$newBackups = New-Object System.Collections.Generic.List[object]

foreach ($d in $dirs) {
  Get-ChildItem -Path $d -Filter "*Antigravity*.lnk" -Recurse | ForEach-Object {
    try {
      $lnkFull = $_.FullName
      $sc = $wsh.CreateShortcut($lnkFull)
      $curTarget = if ($sc.TargetPath) { $sc.TargetPath } else { "" }
      $isAlreadyLauncher = $launcherExe -and ($curTarget.ToLower() -eq $launcherExe.ToLower())
      $isAntigravityTarget = $curTarget.ToLower().Contains("antigravity")

      if (-not $isAlreadyLauncher -and -not $isAntigravityTarget) { return }

      if ($useLauncher) {
        $origTarget = $curTarget
        if ($isAlreadyLauncher) {
          $b = $backupMap[$lnkFull.ToLower()]
          if ($b -and $b.targetPath) { $origTarget = $b.targetPath }
          elseif ($realExeFallback) { $origTarget = $realExeFallback }
        }
        $needSave = $false
        if (-not $isAlreadyLauncher) {
          if (-not $backupMap.ContainsKey($lnkFull.ToLower())) {
            $newBackups.Add([PSCustomObject]@{
              path = $lnkFull
              targetPath = $curTarget
              arguments = if ($sc.Arguments) { $sc.Arguments } else { "" }
              workingDirectory = if ($sc.WorkingDirectory) { $sc.WorkingDirectory } else { "" }
              iconLocation = if ($sc.IconLocation) { $sc.IconLocation } else { "" }
            })
          }
          $sc.TargetPath = $launcherExe
          $needSave = $true
        }
        $cleanedArgs = if ($sc.Arguments) { ($sc.Arguments -replace "\\s*--remote-debugging-port=\\d+", "").Trim() } else { "" }
        if ($sc.Arguments -ne $cleanedArgs) {
          $sc.Arguments = $cleanedArgs
          $needSave = $true
        }
        if ($origTarget -and (Test-Path $origTarget)) {
          $expectedDir = Split-Path -Parent $origTarget
          $expectedIcon = "$origTarget,0"
          if ($sc.WorkingDirectory -ne $expectedDir) { $sc.WorkingDirectory = $expectedDir; $needSave = $true }
          if (-not $sc.IconLocation -or $sc.IconLocation.ToLower().Contains("antigravityskinlauncher")) {
            $sc.IconLocation = $expectedIcon
            $needSave = $true
          }
        }
        if ($needSave) {
          try {
            $sc.Save()
            $updated++
          } catch {
            $skippedReadOnly++
            $roTarget = if ($origTarget -and (Test-Path $origTarget)) { $origTarget } else { $realExeFallback }
            if ($roTarget -and -not $readOnlyTargets.Contains($roTarget)) {
              $readOnlyTargets.Add($roTarget)
            }
          }
        } elseif ($isAlreadyLauncher) {
          $alreadyOk++
        }
      } else {
        # 直连官方 exe 模式（例如内核注入模式）：若曾替换成 launcher，先还原再确保带 --remote-debugging-port=0
        $needSave = $false
        if ($isAlreadyLauncher -or $curTarget.ToLower().EndsWith("antigravityskinlauncher.exe")) {
          $b = $backupMap[$lnkFull.ToLower()]
          $restoreTarget = if ($b -and $b.targetPath -and (Test-Path $b.targetPath)) { $b.targetPath } else { $realExeFallback }
          if ($restoreTarget) {
            $sc.TargetPath = $restoreTarget
            $sc.WorkingDirectory = Split-Path -Parent $restoreTarget
            if ($b -and $b.iconLocation) { $sc.IconLocation = $b.iconLocation } else { $sc.IconLocation = "$restoreTarget,0" }
            $needSave = $true
          }
        }
        if ($sc.Arguments -notmatch "remote-debugging-port") {
          $sc.Arguments = ($sc.Arguments + " --remote-debugging-port=0").Trim()
          $needSave = $true
        }
        if ($needSave) {
          try {
            $sc.Save()
            $updated++
          } catch {
            $skippedReadOnly++
            if ($curTarget -and -not $readOnlyTargets.Contains($curTarget)) {
              $readOnlyTargets.Add($curTarget)
            }
          }
        } else {
          $alreadyOk++
        }
      }
    } catch {}
  }
}

$userCreated = New-Object System.Collections.Generic.List[string]
$fallbackTargets = if ($readOnlyTargets.Count -gt 0) { $readOnlyTargets } elseif ($updated -eq 0 -and $alreadyOk -eq 0 -and $realExeFallback -and (Test-Path $realExeFallback)) { @($realExeFallback) } else { @() }
foreach ($targetExe in $fallbackTargets) {
  if ($targetExe -and (Test-Path $targetExe)) {
    foreach ($uDir in @($userDesktop, $userPrograms)) {
      if ($uDir -and (Test-Path $uDir)) {
        $lnkPath = Join-Path $uDir "Antigravity (Skin).lnk"
        if (-not (Test-Path $lnkPath)) {
          try {
            $sc = $wsh.CreateShortcut($lnkPath)
            if ($useLauncher) {
              $sc.TargetPath = $launcherExe
              $sc.Arguments = ""
            } else {
              $sc.TargetPath = $targetExe
              $sc.Arguments = "--remote-debugging-port=0"
            }
            $sc.WorkingDirectory = Split-Path -Parent $targetExe
            $sc.IconLocation = "$targetExe,0"
            $sc.Description = "Antigravity Skin Launcher"
            $sc.Save()
            $userCreated.Add($lnkPath)
          } catch {}
        }
      }
    }
  }
}

[PSCustomObject]@{
  updated = $updated
  alreadyOk = $alreadyOk
  skippedReadOnly = $skippedReadOnly
  created = $userCreated.ToArray()
  backups = $newBackups.ToArray()
} | ConvertTo-Json -Depth 4 -Compress
`;
  try {
    const out = runPowerShellScript(psScript);
    const res = out ? JSON.parse(out) : { updated: 0, skippedReadOnly: 0, created: [], backups: [] };
    const createdList = Array.isArray(res.created) ? res.created : (res.created ? [res.created] : []);
    if (createdList.length > 0) {
      const merged = Array.from(new Set([...(existingUserState.created || []), ...createdList]));
      writeJsonAtomic(paths.userShortcutsState, { created: merged });
    }
    const newBackups = Array.isArray(res.backups) ? res.backups : (res.backups ? [res.backups] : []);
    if (newBackups.length > 0) {
      const byPath = new Map();
      for (const item of (existingBackup.items || [])) {
        if (item?.path) byPath.set(item.path.toLowerCase(), item);
      }
      for (const item of newBackups) {
        if (item?.path && !byPath.has(item.path.toLowerCase())) {
          byPath.set(item.path.toLowerCase(), item);
        }
      }
      writeJsonAtomic(paths.shortcutBackup, { items: Array.from(byPath.values()) });
    }
    return {
      ok: true,
      launcherMode: !!launcherExe,
      launcherExe: launcherExe || '',
      launcherFallbackReason: !shouldUseLauncher ? 'disabled' : (launcherCompileInfo?.reason || ''),
      updated: Number(res.updated) || 0,
      skippedReadOnly: Number(res.skippedReadOnly) || 0,
      userCreated: createdList.length
    };
  } catch (err) {
    return { ok: false, updated: 0, userCreated: 0, skippedReadOnly: 0, launcherMode: false, error: err.message };
  }
}

export function restoreWindowsShortcuts({ pluginRoot = getDefaultPluginRoot(), removeLauncher = false } = {}) {
  if (process.platform !== 'win32') return { ok: true, cleaned: 0 };
  const paths = getWindowsLauncherPaths(pluginRoot);
  const existingState = readJsonSafe(paths.userShortcutsState) || { created: [] };
  const existingBackup = readJsonSafe(paths.shortcutBackup) || { items: [] };
  const realExeFallback = findWindowsRealAntigravityExe({ pluginRoot }) || '';
  const createdJson = JSON.stringify(Array.isArray(existingState.created) ? existingState.created : []);
  const backupJson = JSON.stringify(Array.isArray(existingBackup.items) ? existingBackup.items : []);
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$wsh = New-Object -ComObject WScript.Shell
$userDesktop = [Environment]::GetFolderPath('Desktop')
$userPrograms = [Environment]::GetFolderPath('Programs')
$commonDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
$commonPrograms = [Environment]::GetFolderPath('CommonPrograms')
$taskbar = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'
$dirs = @($userDesktop, $userPrograms, $commonDesktop, $commonPrograms, $taskbar) | Where-Object { $_ -and (Test-Path $_) }
$realExeFallback = '${realExeFallback.replace(/'/g, "''")}'
$cleaned = 0

$backupMap = @{}
try {
  $prevBackups = ConvertFrom-Json '${backupJson.replace(/'/g, "''")}'
  foreach ($b in $prevBackups) {
    if ($b -and $b.path) { $backupMap[$b.path.ToLower()] = $b }
  }
} catch {}

foreach ($d in $dirs) {
  Get-ChildItem -Path $d -Filter "*Antigravity*.lnk" -Recurse | ForEach-Object {
    try {
      $lnkFull = $_.FullName
      $sc = $wsh.CreateShortcut($lnkFull)
      $curTarget = if ($sc.TargetPath) { $sc.TargetPath } else { "" }
      $needSave = $false

      if ($curTarget.ToLower().EndsWith("antigravityskinlauncher.exe")) {
        $b = $backupMap[$lnkFull.ToLower()]
        $origTarget = if ($b -and $b.targetPath) { $b.targetPath } else { $realExeFallback }
        if ($origTarget) {
          $sc.TargetPath = $origTarget
          if ($b -and $b.workingDirectory) { $sc.WorkingDirectory = $b.workingDirectory } else { $sc.WorkingDirectory = Split-Path -Parent $origTarget }
          if ($b -and $b.iconLocation) { $sc.IconLocation = $b.iconLocation } else { $sc.IconLocation = "$origTarget,0" }
          if ($b -and $b.arguments -ne $null) { $sc.Arguments = $b.arguments }
          $needSave = $true
        }
      }

      if ($sc.Arguments -and $sc.Arguments -match "--remote-debugging-port=\\d+") {
        $sc.Arguments = ($sc.Arguments -replace "\\s*--remote-debugging-port=\\d+", "").Trim()
        $needSave = $true
      }

      if ($needSave) {
        $sc.Save()
        $cleaned++
      }
    } catch {}
  }
}

$createdPaths = ConvertFrom-Json '${createdJson.replace(/'/g, "''")}'
foreach ($cp in $createdPaths) {
  if ($cp -and (Test-Path $cp)) {
    try { Remove-Item -Path $cp -Force; $cleaned++ } catch {}
  }
}
$cleaned
`;
  try {
    const out = runPowerShellScript(psScript);
    try { if (fs.existsSync(paths.userShortcutsState)) fs.unlinkSync(paths.userShortcutsState); } catch (_) {}
    try { if (fs.existsSync(paths.shortcutBackup)) fs.unlinkSync(paths.shortcutBackup); } catch (_) {}
    if (removeLauncher) {
      for (const f of [paths.launcherExe, paths.launcherConfig, paths.buildMeta]) {
        try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
      }
    }
    return { ok: true, cleaned: parseInt(out, 10) || 0 };
  } catch (err) {
    return { ok: false, cleaned: 0, error: err.message };
  }
}

export function extractPlistArraySection(plistContent, keyName) {
  if (typeof plistContent !== 'string' || !plistContent || !keyName) return '';
  const escapedKey = keyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startMatch = new RegExp(`<key>${escapedKey}</key>\\s*<array>`, 'm').exec(plistContent);
  if (!startMatch) return '';

  const sectionStart = startMatch.index;
  const openTagEnd = startMatch.index + startMatch[0].length;
  let depth = 1;
  const tagRe = /<\/?array>/g;
  tagRe.lastIndex = openTagEnd;

  let m;
  while ((m = tagRe.exec(plistContent)) !== null) {
    if (m[0] === '<array>') depth++;
    else depth--;
    if (depth === 0) {
      return plistContent.slice(sectionStart, m.index + m[0].length);
    }
  }
  return '';
}

export function buildMacLauncherAppleScript(targetAppPath) {
  const escaped = String(targetAppPath).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return [
    `property realAppPath : "${escaped}"`,
    '',
    'on ensureTargetExists()',
    '  try',
    '    do shell script "test -d " & quoted form of realAppPath',
    '    return true',
    '  on error',
    '    display dialog "未找到 Antigravity 官方主程序，请确认文件未被删除或重新安装插件恢复。\\n\\n预期路径: " & realAppPath with title "Antigravity Skin" buttons {"确定"} default button 1',
    '    return false',
    '  end try',
    'end ensureTargetExists',
    '',
    'on run',
    '  if not ensureTargetExists() then return',
    '  do shell script "open -a " & quoted form of realAppPath & " --args --remote-debugging-port=0 >/dev/null 2>&1 &"',
    'end run',
    '',
    'on open theItems',
    '  if not ensureTargetExists() then return',
    '  set itemArgs to ""',
    '  repeat with anItem in theItems',
    '    set itemArgs to itemArgs & " " & quoted form of (POSIX path of anItem)',
    '  end repeat',
    '  do shell script "open -a " & quoted form of realAppPath & itemArgs & " --args --remote-debugging-port=0 >/dev/null 2>&1 &"',
    'end open',
    '',
    'on open location theUrl',
    '  if not ensureTargetExists() then return',
    '  do shell script "open -a " & quoted form of realAppPath & " " & quoted form of theUrl & " --args --remote-debugging-port=0 >/dev/null 2>&1 &"',
    'end open location'
  ].join('\n');
}

export function buildMacLauncherInfoPlist(originalPlistContent, {
  name = 'Antigravity',
  version = '1.0.0',
  executable = 'droplet',
  bundleId = MAC_LAUNCHER_BUNDLE_ID
} = {}) {
  const docTypes = extractPlistArraySection(originalPlistContent, 'CFBundleDocumentTypes');
  const urlTypes = extractPlistArraySection(originalPlistContent, 'CFBundleURLTypes');
  const verMatch = originalPlistContent?.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
  const shortVer = verMatch ? verMatch[1].trim() : version;
  const iconMatch = originalPlistContent?.match(/<key>CFBundleIconFile<\/key>\s*<string>([^<]+)<\/string>/);
  const iconFile = iconMatch ? iconMatch[1].trim() : 'AppIcon';
  const iconNameMatch = originalPlistContent?.match(/<key>CFBundleIconName<\/key>\s*<string>([^<]+)<\/string>/);
  const iconName = iconNameMatch ? iconNameMatch[1].trim() : '';

  const extraSections = [docTypes, urlTypes].filter(Boolean).map(s => '  ' + s.replace(/\n/g, '\n  ')).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>${executable}</string>
  <key>CFBundleIconFile</key>
  <string>${iconFile}</string>
${iconName ? `  <key>CFBundleIconName</key>\n  <string>${iconName}</string>\n` : ''}  <key>CFBundleIdentifier</key>
  <string>${bundleId}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${name}</string>
  <key>CFBundleDisplayName</key>
  <string>${name}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${shortVer}</string>
  <key>CFBundleVersion</key>
  <string>${shortVer}</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>OSAAppletShowStartupScreen</key>
  <false/>
${extraSections ? extraSections + '\n' : ''}</dict>
</plist>
`;
}

export function buildMacAgentLaunchPlist({ executablePath, label = MAC_AGENT_LABEL } = {}) {
  const escapedExe = String(executablePath || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapedLabel = String(label || MAC_AGENT_LABEL).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapedLabel}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapedExe}</string>
    <string>--agent</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`;
}

export function isMacAppRunning() {
  if (process.platform !== 'darwin') return false;
  try {
    const out = execSync('pgrep -f "/[A]ntigravity\\.app/Contents/"', { encoding: 'utf8' }).trim();
    return Boolean(out);
  } catch (_) {
    return false;
  }
}

export function isMacIsolatedAppRunning() {
  if (process.platform !== 'darwin') return false;
  try {
    const out = execSync('pgrep -f "AntigravitySkin\\.noindex/Antigravity\\.app/Contents/"', { encoding: 'utf8' }).trim();
    return Boolean(out);
  } catch (_) {
    return false;
  }
}

export function syncMacManualReinstallIfNeeded({ home = os.homedir(), isInsideHost = false } = {}) {
  if (process.platform !== 'darwin') return { synced: false };
  const { isolatedApp, systemAppsApp } = getMacIsolationPaths(home);
  if (fs.existsSync(systemAppsApp) && !isLauncherAppBundle(systemAppsApp) && fs.existsSync(isolatedApp)) {
    if (isInsideHost && isMacIsolatedAppRunning()) {
      return { synced: false, deferred: 'inside_host' };
    }
    try {
      fs.rmSync(isolatedApp, { recursive: true, force: true });
      return { synced: true, removedStaleIsolated: true };
    } catch (_) {
      return { synced: false };
    }
  }
  return { synced: false };
}

function moveMacAppSafely(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
    return true;
  } catch (_) {}
  try {
    execFileSync('mv', [src, dest], { stdio: 'ignore' });
    return true;
  } catch (_) {}
  try {
    const cmd = `do shell script "mkdir -p " & quoted form of "${path.dirname(dest)}" & " && mv " & quoted form of "${src}" & " " & quoted form of "${dest}" with administrator privileges`;
    execFileSync('osascript', ['-e', cmd], { stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

function writeMacCliBin(targetLauncherOrApp) {
  try {
    const binDir = path.join(os.homedir(), '.local', 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const cliFile = path.join(binDir, 'antigravity');
    const escapedTarget = targetLauncherOrApp.replace(/"/g, '\\"');
    const content = [
      '#!/usr/bin/env bash',
      `REAL_OR_LAUNCHER="${escapedTarget}"`,
      'if [ -d "$REAL_OR_LAUNCHER" ]; then',
      '  open -a "$REAL_OR_LAUNCHER" "$@" --args --remote-debugging-port=0 2>/dev/null',
      'else',
      '  open -a Antigravity "$@" --args --remote-debugging-port=0 2>/dev/null || open -b com.google.antigravity "$@" --args --remote-debugging-port=0 2>/dev/null',
      'fi',
      ''
    ].join('\n');
    fs.writeFileSync(cliFile, content, 'utf8');
    fs.chmodSync(cliFile, 0o755);
  } catch (_) {}
}

function findSwiftCompilerBin() {
  try {
    const xcs = spawnSync('xcode-select', ['-p'], { encoding: 'utf8', timeout: 3000 });
    if (xcs.status !== 0) return '';
    const wc = spawnSync('which', ['swiftc'], { encoding: 'utf8', timeout: 3000 });
    return wc.status === 0 ? wc.stdout.trim() : '';
  } catch (_) {
    return '';
  }
}

function compileSwiftSplashBinary(swiftSrc, outBin) {
  const swiftcBin = findSwiftCompilerBin();
  if (!swiftSrc || !swiftcBin) return false;
  try {
    fs.mkdirSync(path.dirname(outBin), { recursive: true });
    const comp = spawnSync(swiftcBin, ['-O', '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'ApplicationServices', swiftSrc, '-o', outBin], {
      encoding: 'utf8',
      timeout: 45000
    });
    if (comp.status === 0 && fs.existsSync(outBin)) {
      fs.chmodSync(outBin, 0o755);
      return true;
    }
  } catch (_) {}
  return false;
}

function computeMacLauncherBuildHash({ swiftSrc, plistContent, launcherConfigContent, bundleId }) {
  const h = crypto.createHash('sha256');
  h.update(String(bundleId || ''));
  h.update('\0');
  h.update(String(plistContent || ''));
  h.update('\0');
  h.update(String(launcherConfigContent || ''));
  h.update('\0');
  if (swiftSrc && fs.existsSync(swiftSrc)) {
    h.update(fs.readFileSync(swiftSrc));
  }
  return h.digest('hex');
}

function buildMacSplashBundleInto({
  realAppPath,
  origPlist,
  home,
  targetPath,
  bundleId,
  name,
  allowAppleScriptFallback = true
}) {
  const tmpSrc = path.join(os.tmpdir(), `agy-launcher-${Date.now()}.applescript`);
  const tmpOutApp = path.join(os.tmpdir(), `agy-launcher-${Date.now()}.app`);
  try {
    const swiftCandidates = [
      path.join(PLATFORM_HOST_DIR, 'mac-splash-launcher.swift'),
      path.join(getDefaultPluginRoot(home), 'scripts', 'mac-splash-launcher.swift')
    ];
    const swiftSrc = swiftCandidates.find(p => fs.existsSync(p));
    const launcherConfigContent = JSON.stringify({ realAppPath, pluginRoot: getDefaultPluginRoot(home) }, null, 2);
    const swiftPlistContent = buildMacLauncherInfoPlist(origPlist, { name, executable: 'AntigravityLauncher', bundleId });
    const expectedBuildHash = swiftSrc
      ? computeMacLauncherBuildHash({ swiftSrc, plistContent: swiftPlistContent, launcherConfigContent, bundleId })
      : '';

    // 保留已有有效签名：若 Swift 源码与配置均未变更，跳过重编重签，避免 ad-hoc CDHash 变化导致用户已授的辅助功能权限失效
    if (expectedBuildHash && fs.existsSync(targetPath) && isLauncherAppBundle(targetPath)) {
      const existingExe = path.join(targetPath, 'Contents', 'MacOS', 'AntigravityLauncher');
      const existingHashFile = path.join(targetPath, 'Contents', 'Resources', '.agy-launcher-build-hash');
      if (fs.existsSync(existingExe) && fs.existsSync(existingHashFile)) {
        try {
          const existingHash = fs.readFileSync(existingHashFile, 'utf8').trim();
          if (existingHash === expectedBuildHash) {
            const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', targetPath], {
              stdio: 'ignore',
              timeout: 3000
            });
            if (verify.status === 0) {
              return { ok: true, builtNativeSwift: true, executable: 'AntigravityLauncher', reusedExisting: true };
            }
          }
        } catch (_) {}
      }
    }

    let compiledExec = 'droplet';
    const swiftBin = path.join(tmpOutApp, 'Contents', 'MacOS', 'AntigravityLauncher');
    const builtNativeSwift = compileSwiftSplashBinary(swiftSrc, swiftBin);
    if (builtNativeSwift) {
      compiledExec = 'AntigravityLauncher';
    } else if (allowAppleScriptFallback) {
      if (fs.existsSync(tmpOutApp)) fs.rmSync(tmpOutApp, { recursive: true, force: true });
      fs.writeFileSync(tmpSrc, buildMacLauncherAppleScript(realAppPath), 'utf8');
      execFileSync('osacompile', ['-o', tmpOutApp, tmpSrc], { stdio: 'ignore' });
      const macosDir = path.join(tmpOutApp, 'Contents', 'MacOS');
      compiledExec = fs.existsSync(macosDir)
        ? (fs.readdirSync(macosDir).find(f => !f.startsWith('.')) || 'droplet')
        : 'droplet';
    } else {
      return { ok: false, reason: 'swiftc_unavailable' };
    }

    const origResDir = path.join(realAppPath, 'Contents', 'Resources');
    const outResDir = path.join(tmpOutApp, 'Contents', 'Resources');
    fs.mkdirSync(outResDir, { recursive: true });
    for (const staleRes of ['Assets.car', 'droplet.icns', 'applet.icns']) {
      try { fs.rmSync(path.join(outResDir, staleRes), { force: true }); } catch (_) {}
    }
    if (fs.existsSync(origResDir)) {
      for (const f of fs.readdirSync(origResDir)) {
        if (f.endsWith('.icns') || f === 'Assets.car') {
          try { fs.copyFileSync(path.join(origResDir, f), path.join(outResDir, f)); } catch (_) {}
        }
      }
    }
    fs.writeFileSync(path.join(outResDir, '.agy-launcher-marker'), bundleId, 'utf8');
    if (builtNativeSwift && expectedBuildHash) {
      fs.writeFileSync(path.join(outResDir, '.agy-launcher-build-hash'), expectedBuildHash, 'utf8');
    }
    fs.writeFileSync(path.join(outResDir, 'launcher-config.json'), launcherConfigContent, 'utf8');
    fs.writeFileSync(
      path.join(tmpOutApp, 'Contents', 'Info.plist'),
      builtNativeSwift ? swiftPlistContent : buildMacLauncherInfoPlist(origPlist, { name, executable: compiledExec, bundleId }),
      'utf8'
    );
    try { execFileSync('xattr', ['-cr', tmpOutApp], { stdio: 'ignore' }); } catch (_) {}
    try { execFileSync('codesign', ['--force', '--deep', '--sign', '-', tmpOutApp], { stdio: 'ignore' }); } catch (_) {}

    if (fs.existsSync(targetPath)) {
      if (!isLauncherAppBundle(targetPath)) {
        return { ok: false, reason: 'target_occupied_by_real_app' };
      }
      fs.rmSync(targetPath, { recursive: true, force: true });
    }
    if (!moveMacAppSafely(tmpOutApp, targetPath)) {
      return { ok: false, reason: 'move_failed' };
    }
    try { execFileSync('xattr', ['-cr', targetPath], { stdio: 'ignore' }); } catch (_) {}
    return { ok: true, builtNativeSwift, executable: compiledExec };
  } finally {
    try { fs.unlinkSync(tmpSrc); } catch (_) {}
    try { if (fs.existsSync(tmpOutApp)) fs.rmSync(tmpOutApp, { recursive: true, force: true }); } catch (_) {}
  }
}

export function resolveMacLauncherBundle(home = os.homedir()) {
  if (process.platform !== 'darwin') return '';
  const { agentApp, keepOriginalLauncher } = getMacIsolationPaths(home);
  for (const appPath of [agentApp, keepOriginalLauncher]) {
    const exe = path.join(appPath, 'Contents', 'MacOS', 'AntigravityLauncher');
    if (fs.existsSync(exe)) return appPath;
  }
  return '';
}

export function resolveMacLauncherExecutable(home = os.homedir()) {
  const bundle = resolveMacLauncherBundle(home);
  return bundle ? path.join(bundle, 'Contents', 'MacOS', 'AntigravityLauncher') : '';
}

function sleepSyncMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (_) {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

// 必须经由 macOS LaunchServices (`/usr/bin/open -n -g <app>`) 启动校验/请求：
// 若由 Node 子进程直接 spawnSync，macOS TCC 会将 Responsible Process 归属到宿主 Antigravity.app，
// 导致实际校验和授权弹窗针对的不是 AntigravitySkinAgent.app 本身。
function runMacLauncherAxViaLaunchServices(appBundle, flag, timeoutMs = 3000) {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const axOutFile = path.join(os.tmpdir(), `agy-ax-out-${token}.json`);
  const stdoutFile = path.join(os.tmpdir(), `agy-ax-stdout-${token}.json`);
  try {
    spawnSync(
      '/usr/bin/open',
      ['-n', '-g', '-o', stdoutFile, appBundle, '--args', flag, '--ax-out', axOutFile],
      { encoding: 'utf8', timeout: timeoutMs }
    );
    const deadline = Date.now() + Math.min(timeoutMs, 2500);
    while (Date.now() < deadline) {
      for (const candidate of [axOutFile, stdoutFile]) {
        if (fs.existsSync(candidate)) {
          const raw = fs.readFileSync(candidate, 'utf8').trim();
          if (raw.startsWith('{') && raw.endsWith('}')) {
            return JSON.parse(raw);
          }
        }
      }
      sleepSyncMs(25);
    }
    return null;
  } finally {
    try { fs.rmSync(axOutFile, { force: true }); } catch (_) {}
    try { fs.rmSync(`${axOutFile}.tmp`, { force: true }); } catch (_) {}
    try { fs.rmSync(stdoutFile, { force: true }); } catch (_) {}
  }
}

export function checkMacLauncherAccessibility({ home = os.homedir() } = {}) {
  if (process.platform !== 'darwin') {
    return { supported: false, trusted: false };
  }
  const bundle = resolveMacLauncherBundle(home);
  const exe = bundle ? path.join(bundle, 'Contents', 'MacOS', 'AntigravityLauncher') : '';
  if (!bundle || !exe) {
    return { supported: true, trusted: false, missingLauncher: true };
  }
  try {
    const parsed = runMacLauncherAxViaLaunchServices(bundle, '--check-accessibility', 3000);
    if (parsed && typeof parsed.trusted === 'boolean') {
      return { supported: true, trusted: parsed.trusted === true, launcherPath: exe };
    }
    const res = spawnSync(exe, ['--check-accessibility'], { encoding: 'utf8', timeout: 3000 });
    const fallback = JSON.parse(String(res.stdout || '').trim() || '{}');
    return { supported: true, trusted: fallback.trusted === true, launcherPath: exe };
  } catch (e) {
    return { supported: true, trusted: false, error: e.message };
  }
}

export function requestMacLauncherAccessibility({ home = os.homedir() } = {}) {
  if (process.platform !== 'darwin') {
    return { supported: false, trusted: false };
  }
  const bundle = resolveMacLauncherBundle(home);
  const exe = bundle ? path.join(bundle, 'Contents', 'MacOS', 'AntigravityLauncher') : '';
  if (!bundle || !exe) {
    return { supported: true, trusted: false, missingLauncher: true, error: '未找到 macOS 启动器，请先修复或重新安装启动器' };
  }
  try {
    const parsed = runMacLauncherAxViaLaunchServices(bundle, '--request-accessibility', 5000);
    if (parsed && typeof parsed.trusted === 'boolean') {
      return { supported: true, trusted: parsed.trusted === true, prompted: true, launcherPath: exe };
    }
    const res = spawnSync(exe, ['--request-accessibility'], { encoding: 'utf8', timeout: 5000 });
    const fallback = JSON.parse(String(res.stdout || '').trim() || '{}');
    return { supported: true, trusted: fallback.trusted === true, prompted: true, launcherPath: exe };
  } catch (e) {
    return { supported: true, trusted: false, error: e.message };
  }
}

export function uninstallMacLaunchAgent({ home = os.homedir(), removeBundle = true } = {}) {
  if (process.platform !== 'darwin') return { ok: true };
  const { agentApp, agentPlist } = getMacIsolationPaths(home);
  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  try {
    if (uid !== '') {
      spawnSync('launchctl', ['bootout', `gui/${uid}/${MAC_AGENT_LABEL}`], { stdio: 'ignore' });
    }
  } catch (_) {}
  try {
    if (fs.existsSync(agentPlist)) {
      spawnSync('launchctl', ['unload', '-w', agentPlist], { stdio: 'ignore' });
      fs.rmSync(agentPlist, { force: true });
    }
  } catch (_) {}
  try { execSync('pkill -f "AntigravitySkinAgent\\.app/Contents/"', { stdio: 'ignore' }); } catch (_) {}
  if (removeBundle && fs.existsSync(agentApp)) {
    try { fs.rmSync(agentApp, { recursive: true, force: true }); } catch (_) {}
  }
  return { ok: true };
}

function installMacLaunchAgent({ agentApp, agentPlist }) {
  const exePath = path.join(agentApp, 'Contents', 'MacOS', 'AntigravityLauncher');
  if (!fs.existsSync(exePath)) {
    return { ok: false, reason: 'agent_binary_missing' };
  }
  const plistDir = path.dirname(agentPlist);
  fs.mkdirSync(plistDir, { recursive: true });
  const plistContent = buildMacAgentLaunchPlist({ executablePath: exePath, label: MAC_AGENT_LABEL });
  fs.writeFileSync(agentPlist, plistContent, 'utf8');

  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  if (uid !== '') {
    try { spawnSync('launchctl', ['bootout', `gui/${uid}/${MAC_AGENT_LABEL}`], { stdio: 'ignore' }); } catch (_) {}
    try { execSync('pkill -f "AntigravitySkinAgent\\.app/Contents/"', { stdio: 'ignore' }); } catch (_) {}
    const bs = spawnSync('launchctl', ['bootstrap', `gui/${uid}`, agentPlist], { encoding: 'utf8' });
    if (bs.status === 0) {
      try { spawnSync('launchctl', ['kickstart', '-k', `gui/${uid}/${MAC_AGENT_LABEL}`], { stdio: 'ignore' }); } catch (_) {}
      return { ok: true };
    }
  }
  try { spawnSync('launchctl', ['unload', '-w', agentPlist], { stdio: 'ignore' }); } catch (_) {}
  const ld = spawnSync('launchctl', ['load', '-w', agentPlist], { encoding: 'utf8' });
  return { ok: ld.status === 0, error: (ld.stderr || '').trim() };
}

function restoreMacIsolatedAppIfPresent({ home = os.homedir(), isInsideHost = false } = {}) {
  const { isolatedApp, systemAppsApp } = getMacIsolationPaths(home);
  if (!fs.existsSync(isolatedApp)) {
    return { ok: true, restored: false };
  }
  if (fs.existsSync(systemAppsApp) && !isLauncherAppBundle(systemAppsApp)) {
    // /Applications/Antigravity.app 已是官方本体（例如手动重装覆盖），直接清理陈旧隔离残留
    if (!(isInsideHost && isMacIsolatedAppRunning())) {
      try { fs.rmSync(isolatedApp, { recursive: true, force: true }); } catch (_) {}
    }
    return { ok: true, restored: false };
  }
  if (isInsideHost && isMacAppRunning()) {
    return { ok: false, deferred: 'inside_host', restored: false };
  }
  if (fs.existsSync(systemAppsApp) && isLauncherAppBundle(systemAppsApp)) {
    fs.rmSync(systemAppsApp, { recursive: true, force: true });
  }
  if (!fs.existsSync(systemAppsApp) && moveMacAppSafely(isolatedApp, systemAppsApp)) {
    if (fs.existsSync(LSREGISTER_PATH)) {
      try { execFileSync(LSREGISTER_PATH, ['-u', isolatedApp], { stdio: 'ignore' }); } catch (_) {}
      try { execFileSync(LSREGISTER_PATH, ['-f', systemAppsApp], { stdio: 'ignore' }); } catch (_) {}
    }
    return { ok: true, restored: true, appPath: systemAppsApp };
  }
  return { ok: false, restored: false };
}

export function setupMacZeroPatchLauncher({
  mode = 'agent',
  home = os.homedir(),
  isInsideHost = false
} = {}) {
  if (process.platform !== 'darwin') return { ok: true, mode };
  const { isolationDir, isolatedApp, agentApp, agentPlist, systemAppsApp, keepOriginalLauncher } = getMacIsolationPaths(home);

  syncMacManualReinstallIfNeeded({ home, isInsideHost });

  let effectiveMode = normalizeMacLauncherMode(mode);
  const restoreRes = restoreMacIsolatedAppIfPresent({ home, isInsideHost });
  if (restoreRes.deferred === 'inside_host') {
    return {
      ok: false,
      deferred: 'inside_host',
      mode: effectiveMode,
      realAppPath: findMacOriginalAppBundle({ home }) || isolatedApp
    };
  }

  let realAppPath = findMacOriginalAppBundle({ home });
  if (!realAppPath) {
    return { ok: false, reason: 'not_installed' };
  }
  const origPlistPath = path.join(realAppPath, 'Contents', 'Info.plist');
  const origPlist = fs.existsSync(origPlistPath) ? fs.readFileSync(origPlistPath, 'utf8') : '';

  if (effectiveMode === 'agent') {
    if (fs.existsSync(keepOriginalLauncher) && isLauncherAppBundle(keepOriginalLauncher)) {
      try { fs.rmSync(keepOriginalLauncher, { recursive: true, force: true }); } catch (_) {}
    }
    fs.mkdirSync(isolationDir, { recursive: true });
    const built = buildMacSplashBundleInto({
      realAppPath,
      origPlist,
      home,
      targetPath: agentApp,
      bundleId: MAC_AGENT_BUNDLE_ID,
      name: 'Antigravity Skin Agent',
      allowAppleScriptFallback: false
    });
    if (built.ok) {
      const agentLoad = installMacLaunchAgent({ agentApp, agentPlist });
      if (agentLoad.ok) {
        if (fs.existsSync(LSREGISTER_PATH)) {
          try { execFileSync(LSREGISTER_PATH, ['-u', agentApp], { stdio: 'ignore' }); } catch (_) {}
          try { execFileSync(LSREGISTER_PATH, ['-f', realAppPath], { stdio: 'ignore' }); } catch (_) {}
        }
        refreshMacDockTileIfPresent({ home, forceRefresh: restoreRes.restored });
        writeMacCliBin(realAppPath);
        return {
          ok: true,
          mode: 'agent',
          realAppPath,
          launcherPath: agentApp,
          agentPlist,
          restoredSystemApp: !!restoreRes.restored
        };
      }
    }
    effectiveMode = 'keep_original';
  }

  uninstallMacLaunchAgent({ home, removeBundle: true });
  const builtKeep = buildMacSplashBundleInto({
    realAppPath,
    origPlist,
    home,
    targetPath: keepOriginalLauncher,
    bundleId: MAC_LAUNCHER_BUNDLE_ID,
    name: 'Antigravity Skin',
    allowAppleScriptFallback: true
  });
  if (!builtKeep.ok) {
    return { ok: false, reason: builtKeep.reason || 'build_failed', mode: 'keep_original' };
  }
  if (fs.existsSync(LSREGISTER_PATH)) {
    try { execFileSync(LSREGISTER_PATH, ['-f', keepOriginalLauncher], { stdio: 'ignore' }); } catch (_) {}
  }
  writeMacCliBin(realAppPath);
  return {
    ok: true,
    mode: 'keep_original',
    realAppPath,
    launcherPath: keepOriginalLauncher,
    restoredSystemApp: !!restoreRes.restored
  };
}

export function teardownMacZeroPatchLauncher({ home = os.homedir() } = {}) {
  if (process.platform !== 'darwin') return { ok: true };
  const { isolationDir, isolatedApp, systemAppsApp, keepOriginalLauncher } = getMacIsolationPaths(home);

  try {
    uninstallMacLaunchAgent({ home, removeBundle: true });
    if (fs.existsSync(keepOriginalLauncher) && isLauncherAppBundle(keepOriginalLauncher)) {
      fs.rmSync(keepOriginalLauncher, { recursive: true, force: true });
    }
    if (fs.existsSync(systemAppsApp) && isLauncherAppBundle(systemAppsApp)) {
      fs.rmSync(systemAppsApp, { recursive: true, force: true });
    }
    let restored = false;
    if (fs.existsSync(isolatedApp) && !fs.existsSync(systemAppsApp)) {
      restored = moveMacAppSafely(isolatedApp, systemAppsApp);
    }
    try {
      if (fs.existsSync(isolationDir) && fs.readdirSync(isolationDir).length === 0) {
        fs.rmdirSync(isolationDir);
      }
    } catch (_) {}
    if (fs.existsSync(LSREGISTER_PATH) && fs.existsSync(systemAppsApp)) {
      try { execFileSync(LSREGISTER_PATH, ['-f', systemAppsApp], { stdio: 'ignore' }); } catch (_) {}
    }
    refreshMacDockTileIfPresent({ home, forceRefresh: restored });
    const cliFile = path.join(home, '.local', 'bin', 'antigravity');
    if (fs.existsSync(cliFile)) {
      try { fs.unlinkSync(cliFile); } catch (_) {}
    }
    return { ok: true, restoredPath: fs.existsSync(systemAppsApp) ? systemAppsApp : '' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function resolveMacLaunchTarget(resourcesDir = '', { home = os.homedir() } = {}) {
  const { isolatedApp, systemAppsApp, keepOriginalLauncher } = getMacIsolationPaths(home);
  if (fs.existsSync(systemAppsApp) && !isLauncherAppBundle(systemAppsApp)) {
    return { target: systemAppsApp, isLauncher: false };
  }
  if (fs.existsSync(systemAppsApp) && isLauncherAppBundle(systemAppsApp)) {
    return { target: systemAppsApp, isLauncher: true };
  }
  if (fs.existsSync(keepOriginalLauncher) && isLauncherAppBundle(keepOriginalLauncher)) {
    return { target: keepOriginalLauncher, isLauncher: true };
  }
  if (resourcesDir) {
    const candidate = path.resolve(resourcesDir, '..', '..');
    if (candidate.endsWith('.app') && fs.existsSync(candidate)) {
      return { target: candidate, isLauncher: false };
    }
  }
  const orig = findMacOriginalAppBundle({ home, extraBundles: [isolatedApp] });
  return { target: orig || systemAppsApp, isLauncher: false };
}

export function parseMacCodesignOutput(dvvvOutput = '', verifyOk = false, {
  appPath = '',
  launcherPath = '',
  launcherVerifyOk = null
} = {}) {
  if (!appPath) {
    return {
      supported: true,
      platform: 'darwin',
      status: 'not_found',
      official: false,
      verified: false,
      isAdhoc: false,
      notarized: false,
      teamId: '',
      identifier: '',
      authority: '',
      signer: '',
      appPath: '',
      launcherPath,
      launcherVerifyOk
    };
  }

  const text = String(dvvvOutput || '');
  const authorities = [];
  for (const m of text.matchAll(/^Authority=(.+)$/gm)) {
    const val = m[1].trim();
    if (val) authorities.push(val);
  }
  const authority = authorities[0] || '';
  const teamMatch = text.match(/^TeamIdentifier=(.+)$/m);
  const rawTeam = teamMatch ? teamMatch[1].trim() : '';
  const teamId = rawTeam && rawTeam.toLowerCase() !== 'not set' ? rawTeam : '';
  const idMatch = text.match(/^Identifier=(.+)$/m);
  const identifier = idMatch ? idMatch[1].trim() : '';
  const isAdhoc = /^Signature=adhoc$/m.test(text) || /\bflags=[^(\n]*\(adhoc\)/i.test(text);
  const notarized = /^Notarization Ticket=stapled$/m.test(text);
  const isOfficialAuthority = !isAdhoc && Boolean(teamId || authority);

  let signer = '';
  if (authority) {
    const colonIdx = authority.indexOf(':');
    const afterColon = colonIdx >= 0 ? authority.slice(colonIdx + 1).trim() : authority;
    signer = afterColon.replace(/\s*\([^)]*\)\s*$/, '').trim() || authority;
  }

  let status = 'unsigned';
  if (isOfficialAuthority) {
    status = verifyOk ? 'official_valid' : 'official_invalid';
  } else if (isAdhoc) {
    status = verifyOk ? 'adhoc_valid' : 'adhoc_invalid';
  } else if (!verifyOk) {
    status = 'unsigned';
  }

  return {
    supported: true,
    platform: 'darwin',
    status,
    official: status === 'official_valid',
    verified: Boolean(verifyOk),
    isAdhoc,
    notarized,
    teamId,
    identifier,
    authority,
    signer,
    appPath,
    launcherPath,
    launcherVerifyOk
  };
}

export function inspectMacClientSignature({ home = os.homedir(), verify = true } = {}) {
  if (process.platform !== 'darwin') {
    return { supported: false, platform: process.platform, status: 'unsupported' };
  }
  const { isolatedApp, agentApp, systemAppsApp, keepOriginalLauncher } = getMacIsolationPaths(home);
  const realAppPath = findMacOriginalAppBundle({ home, extraBundles: [isolatedApp] });

  let launcherPath = '';
  let launcherVerifyOk = null;
  for (const cand of [agentApp, systemAppsApp, keepOriginalLauncher]) {
    if (fs.existsSync(cand) && isLauncherAppBundle(cand)) {
      launcherPath = cand;
      break;
    }
  }
  if (launcherPath && verify) {
    try {
      const lRes = spawnSync('codesign', ['--verify', '--deep', '--strict', launcherPath], {
        encoding: 'utf8',
        timeout: 5000
      });
      launcherVerifyOk = lRes.status === 0;
    } catch (_) {
      launcherVerifyOk = false;
    }
  }

  if (!realAppPath) {
    return parseMacCodesignOutput('', false, { appPath: '', launcherPath, launcherVerifyOk });
  }

  let dvvvOutput = '';
  let verifyOk = false;
  try {
    const infoRes = spawnSync('codesign', ['-dvvv', realAppPath], { encoding: 'utf8', timeout: 5000 });
    dvvvOutput = `${infoRes.stderr || ''}\n${infoRes.stdout || ''}`;
  } catch (_) {}

  if (verify) {
    try {
      const vRes = spawnSync('codesign', ['--verify', '--deep', '--strict', realAppPath], {
        encoding: 'utf8',
        timeout: 10000
      });
      verifyOk = vRes.status === 0;
    } catch (_) {
      verifyOk = false;
    }
  }

  return parseMacCodesignOutput(dvvvOutput, verifyOk, {
    appPath: realAppPath,
    launcherPath,
    launcherVerifyOk
  });
}

export function getMacDockPinMarkerPath(home = os.homedir()) {
  return path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'dock-pinned.json');
}

function updateMacDockTile({
  targetApp,
  bundleId,
  onlyIfAlreadyPinned = false,
  forceRefresh = false,
  home = os.homedir()
} = {}) {
  if (process.platform !== 'darwin' || !targetApp || !fs.existsSync(targetApp)) {
    return { ok: false, reason: 'target_not_found' };
  }
  const label = path.basename(targetApp, '.app');
  const resolvedBundleId = bundleId || (isLauncherAppBundle(targetApp) ? MAC_LAUNCHER_BUNDLE_ID : MAC_OFFICIAL_BUNDLE_ID);
  const swiftDockScript = `
import Foundation
let targetApp = ProcessInfo.processInfo.environment["AGY_DOCK_APP"] ?? ""
let label = ProcessInfo.processInfo.environment["AGY_DOCK_LABEL"] ?? "Antigravity"
let bundleId = ProcessInfo.processInfo.environment["AGY_DOCK_BUNDLE_ID"] ?? "com.google.antigravity"
let onlyIfPinned = ProcessInfo.processInfo.environment["AGY_DOCK_ONLY_EXISTING"] == "1"
let forceRefresh = ProcessInfo.processInfo.environment["AGY_DOCK_FORCE"] == "1"

let appURL = URL(fileURLWithPath: targetApp, isDirectory: true)
let bookmark = try appURL.bookmarkData(options: [.suitableForBookmarkFile], includingResourceValuesForKeys: nil, relativeTo: nil)
var urlStr = appURL.absoluteString
if !urlStr.hasSuffix("/") { urlStr += "/" }

let newTile: [String: Any] = [
  "tile-data": [
    "book": bookmark,
    "bundle-identifier": bundleId,
    "dock-extra": false,
    "file-data": [
      "_CFURLString": urlStr,
      "_CFURLStringType": 15
    ],
    "file-label": label,
    "file-type": 41
  ],
  "tile-type": "file-tile"
]

var apps = (CFPreferencesCopyAppValue("persistent-apps" as CFString, "com.apple.dock" as CFString) as? [[String: Any]]) ?? []
func matches(_ tile: [String: Any]) -> Bool {
  guard let td = tile["tile-data"] as? [String: Any] else { return false }
  let bid = (td["bundle-identifier"] as? String) ?? ""
  let fd = td["file-data"] as? [String: Any]
  let rawUrl = (fd?["_CFURLString"] as? String) ?? ""
  let decoded = rawUrl.removingPercentEncoding ?? rawUrl
  return bid == "com.antigravity-skin.launcher" || bid == "com.antigravity-skin.agent" ||
    bid == "com.google.antigravity" || decoded.contains("/Antigravity.app") || decoded.contains("Antigravity Skin.app")
}

let matchedItems = apps.filter { matches($0) }
if onlyIfPinned && matchedItems.isEmpty {
  print("DOCK_NO_CHANGE")
  exit(0)
}
if onlyIfPinned && !forceRefresh && matchedItems.count == 1,
   let td = matchedItems[0]["tile-data"] as? [String: Any],
   let existingBid = td["bundle-identifier"] as? String,
   let fd = td["file-data"] as? [String: Any],
   let existingUrl = fd["_CFURLString"] as? String,
   existingBid == bundleId && existingUrl == urlStr {
  print("DOCK_NO_CHANGE")
  exit(0)
}

var updated: [[String: Any]] = []
var inserted = false
for item in apps {
  if matches(item) {
    if !inserted {
      updated.append(newTile)
      inserted = true
    }
  } else {
    updated.append(item)
  }
}
if !inserted {
  updated.append(newTile)
}

CFPreferencesSetAppValue("persistent-apps" as CFString, updated as CFArray, "com.apple.dock" as CFString)
CFPreferencesAppSynchronize("com.apple.dock" as CFString)
print("DOCK_PINNED_OK")
`;

  try {
    const res = spawnSync('swift', ['-e', swiftDockScript], {
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        AGY_DOCK_APP: targetApp,
        AGY_DOCK_LABEL: label,
        AGY_DOCK_BUNDLE_ID: resolvedBundleId,
        AGY_DOCK_ONLY_EXISTING: onlyIfAlreadyPinned ? '1' : '0',
        AGY_DOCK_FORCE: forceRefresh ? '1' : '0'
      }
    });
    const out = res.stdout || '';
    if (res.status !== 0) {
      return { ok: false, reason: 'swift_dock_update_failed', error: (res.stderr || out).trim() };
    }
    if (out.includes('DOCK_NO_CHANGE')) {
      return { ok: true, changed: false, targetApp, bundleId: resolvedBundleId };
    }
    if (!out.includes('DOCK_PINNED_OK')) {
      return { ok: false, reason: 'swift_dock_update_failed', error: out.trim() };
    }
    try { execFileSync('killall', ['Dock'], { stdio: 'ignore' }); } catch (_) {}
    try {
      writeJsonAtomic(getMacDockPinMarkerPath(home), {
        pinnedAt: new Date().toISOString(),
        bundleId: resolvedBundleId,
        launcherPath: targetApp
      });
    } catch (_) {}
    return { ok: true, changed: true, launcherPath: targetApp, bundleId: resolvedBundleId };
  } catch (e) {
    return { ok: false, reason: 'dock_pin_error', error: e.message };
  }
}

export function refreshMacDockTileIfPresent({ home = os.homedir(), forceRefresh = false } = {}) {
  if (process.platform !== 'darwin') return { ok: true, skipped: true };
  const realApp = findMacOriginalAppBundle({ home });
  if (!realApp) return { ok: false, reason: 'not_found' };
  return updateMacDockTile({
    targetApp: realApp,
    bundleId: MAC_OFFICIAL_BUNDLE_ID,
    onlyIfAlreadyPinned: true,
    forceRefresh,
    home
  });
}

export function pinMacLauncherToDock({ mode = 'agent', home = os.homedir() } = {}) {
  if (process.platform !== 'darwin') {
    return { ok: false, reason: 'unsupported_platform' };
  }
  const effectiveMode = normalizeMacLauncherMode(mode);
  const { isolatedApp, systemAppsApp, keepOriginalLauncher } = getMacIsolationPaths(home);
  const realApp = findMacOriginalAppBundle({ home, extraBundles: [isolatedApp] });

  let targetApp = '';
  let bundleId = MAC_OFFICIAL_BUNDLE_ID;

  if (effectiveMode === 'agent') {
    targetApp = realApp || (fs.existsSync(systemAppsApp) ? systemAppsApp : '');
    bundleId = isLauncherAppBundle(targetApp) ? MAC_LAUNCHER_BUNDLE_ID : MAC_OFFICIAL_BUNDLE_ID;
  } else if (fs.existsSync(keepOriginalLauncher) && isLauncherAppBundle(keepOriginalLauncher)) {
    targetApp = keepOriginalLauncher;
    bundleId = MAC_LAUNCHER_BUNDLE_ID;
  } else if (realApp) {
    targetApp = realApp;
    bundleId = MAC_OFFICIAL_BUNDLE_ID;
  }

  if (!targetApp) {
    return { ok: false, reason: 'launcher_not_found' };
  }

  const upd = updateMacDockTile({ targetApp, bundleId, onlyIfAlreadyPinned: false, forceRefresh: true, home });
  return { ...upd, mode: effectiveMode };
}

export function ensureMacDockPinnedOnFirstInstall({ mode = 'agent', home = os.homedir() } = {}) {
  if (process.platform !== 'darwin') return { ok: false, skipped: true };
  const marker = getMacDockPinMarkerPath(home);
  if (fs.existsSync(marker)) {
    return { ok: true, alreadyPinnedOnce: true };
  }
  return pinMacLauncherToDock({ mode, home });
}

export function spawnDetachedMacLauncherWorker({
  mode = 'agent',
  pluginRoot = getDefaultPluginRoot(),
  delayMs = 2000
} = {}) {
  if (process.platform !== 'darwin') return { ok: false, reason: 'unsupported_platform' };
  const workerScript = path.join(pluginRoot, 'scripts', 'install.mjs');
  if (!fs.existsSync(workerScript)) {
    return { ok: false, reason: 'worker_script_missing' };
  }
  const cleanEnv = { ...process.env };
  delete cleanEnv.ANTIGRAVITY_LS_ADDRESS;
  delete cleanEnv.ANTIGRAVITY_CSRF_TOKEN;
  delete cleanEnv.ELECTRON_NO_ASAR;
  delete cleanEnv.NODE_OPTIONS;
  delete cleanEnv.NODE_ENV;
  delete cleanEnv.ATOM_SHELL_INTERNAL_RUN_AS_NODE;
  const nodeExe = process.execPath || 'node';
  if (path.basename(nodeExe).toLowerCase() !== 'node') {
    cleanEnv.ELECTRON_RUN_AS_NODE = '1';
  } else {
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
  }
  const normalizedMode = normalizeMacLauncherMode(mode);
  const safeDelay = Number.isFinite(Number(delayMs)) ? Math.max(400, Math.min(10000, Number(delayMs))) : 2000;
  const logFile = path.join(os.tmpdir(), 'antigravity-skin-mac-launcher.log');
  const cmd = `nohup "${nodeExe}" "${workerScript}" --detached-mac-launcher --mode=${normalizedMode} --delay-ms=${safeDelay} >"${logFile}" 2>&1 </dev/null &`;
  const child = spawn('/bin/sh', ['-c', cmd], {
    cwd: os.tmpdir(),
    detached: true,
    stdio: 'ignore',
    env: cleanEnv
  });
  child.unref();
  return { ok: true, mode: normalizedMode, logFile };
}
