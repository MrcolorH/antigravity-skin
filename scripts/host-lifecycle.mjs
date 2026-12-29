/**
 * host-lifecycle.mjs - Shared host process lifecycle, RPC registration, and Windows exe discovery helpers
 * Eliminates duplication and busy-wait spin loops across install / uninstall / patch / restore scripts.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execSync, spawn } from 'node:child_process';
import { runPowerShellScript } from './platform-host.mjs';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ELECTRON_NOISE_ENV_KEYS = [
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ASAR',
  'NODE_OPTIONS',
  'NODE_ENV',
  'ATOM_SHELL_INTERNAL_RUN_AS_NODE'
];

export function buildCleanElectronEnv({ stripHostRpc = false, extra = {} } = {}) {
  const env = { ...process.env };
  for (const key of ELECTRON_NOISE_ENV_KEYS) delete env[key];
  if (stripHostRpc) {
    delete env.ANTIGRAVITY_LS_ADDRESS;
    delete env.ANTIGRAVITY_CSRF_TOKEN;
    delete env.SKIP_KILL;
    delete env.SKIP_RELAUNCH;
  }
  return { ...env, ...extra };
}

export function setPluginEnabledViaRpc(enabled) {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddress || !csrfToken) return Promise.resolve(false);

  const [host, port] = lsAddress.split(':');
  const postData = JSON.stringify({
    userConfig: {
      plugins: {
        'antigravity-skin': { enabled: Boolean(enabled) }
      }
    }
  });

  return new Promise((resolve) => {
    const req = http.request({
      host,
      port: parseInt(port, 10),
      path: '/exa.language_server_pb.LanguageServerService/JetboxWriteState',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrfToken,
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 2000
    }, (res) => resolve(res.statusCode === 200));
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.write(postData);
    req.end();
  });
}

export function detectRunningWindowsExePath() {
  if (process.platform !== 'win32') return null;
  try {
    const pPath = execSync(
      'powershell.exe -NoProfile -NonInteractive -Command "(Get-Process -Name Antigravity, \'Antigravity IDE\' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -First 1)"',
      { encoding: 'utf8', windowsHide: true }
    ).trim();
    return (pPath && fs.existsSync(pPath)) ? pPath : null;
  } catch (_) {
    return null;
  }
}

export function isWindowsAntigravityRunning({ includeLanguageServer = false } = {}) {
  try {
    const out = execSync('tasklist /NH', { encoding: 'utf8', windowsHide: true }).toLowerCase();
    return out.includes('antigravity.exe') ||
      out.includes('antigravity ide.exe') ||
      (includeLanguageServer && out.includes('language_server'));
  } catch (_) {
    return false;
  }
}

export function isMacAntigravityRunning({ includeLanguageServer = false, broadMatch = false } = {}) {
  try {
    const cmd = broadMatch ? 'pgrep -i antigravity' : 'pgrep -f "/[A]ntigravity\\.app/Contents/"';
    const out = execSync(cmd, { encoding: 'utf8' }).trim();
    if (out) return true;
  } catch (_) {}
  if (includeLanguageServer) {
    try {
      const ls = execSync('pgrep -f "language_server.*antigravity"', { encoding: 'utf8' }).trim();
      if (ls) return true;
    } catch (_) {}
  }
  return false;
}

export async function closeRunningAntigravity({
  includeLanguageServer = false,
  gracefulWindows = false,
  broadMacMatch = false,
  waitMs = 4000,
  onStatus = () => {}
} = {}) {
  let detectedExePath = null;
  try {
    if (process.platform === 'win32') {
      detectedExePath = detectRunningWindowsExePath();
      if (!isWindowsAntigravityRunning({ includeLanguageServer })) return { detectedExePath };

      onStatus('closing');
      if (gracefulWindows) {
        try { execSync('taskkill /IM Antigravity.exe /T', { stdio: 'ignore', windowsHide: true }); } catch (_) {}
        try { execSync('taskkill /IM "Antigravity IDE.exe" /T', { stdio: 'ignore', windowsHide: true }); } catch (_) {}
        const start = Date.now();
        while (Date.now() - start < waitMs) {
          if (!isWindowsAntigravityRunning({ includeLanguageServer: false })) break;
          await sleep(150);
        }
      }
      try { execSync('taskkill /F /IM Antigravity.exe /T', { stdio: 'ignore', windowsHide: true }); } catch (_) {}
      try { execSync('taskkill /F /IM "Antigravity IDE.exe" /T', { stdio: 'ignore', windowsHide: true }); } catch (_) {}
      if (includeLanguageServer) {
        try { execSync('taskkill /F /IM language_server*.exe /T', { stdio: 'ignore', windowsHide: true }); } catch (_) {}
      }
      const start = Date.now();
      while (Date.now() - start < waitMs) {
        if (!isWindowsAntigravityRunning({ includeLanguageServer: false })) break;
        await sleep(150);
      }
      await sleep(250);
      onStatus('closed');
    } else if (process.platform === 'darwin') {
      if (!isMacAntigravityRunning({ includeLanguageServer, broadMatch: broadMacMatch })) return { detectedExePath };

      onStatus('closing');
      try { execSync('osascript -e \'tell application id "com.google.antigravity" to quit\'', { stdio: 'ignore' }); } catch (_) {}
      const start = Date.now();
      let exited = false;
      while (Date.now() - start < waitMs) {
        if (!isMacAntigravityRunning({ includeLanguageServer, broadMatch: broadMacMatch })) {
          exited = true;
          break;
        }
        await sleep(180);
      }
      if (!exited) {
        const killCmd = broadMacMatch ? 'pkill -i antigravity' : 'pkill -f "/[A]ntigravity\\.app/Contents/"';
        try { execSync(killCmd, { stdio: 'ignore' }); } catch (_) {}
        if (includeLanguageServer) {
          try { execSync('pkill -f "language_server.*antigravity"', { stdio: 'ignore' }); } catch (_) {}
        }
        const forceStart = Date.now();
        while (Date.now() - forceStart < 2000) {
          if (!isMacAntigravityRunning({ includeLanguageServer, broadMatch: broadMacMatch })) break;
          await sleep(150);
        }
      }
      await sleep(200);
      onStatus('closed');
    } else {
      try { execSync('pkill -f antigravity', { stdio: 'ignore' }); } catch (_) {}
      if (includeLanguageServer) {
        try { execSync('pkill -f language_server', { stdio: 'ignore' }); } catch (_) {}
      }
    }
  } catch (_) {}
  return { detectedExePath };
}

export function findWindowsAntigravityExe({
  detectedExePath = '',
  resourcesDir = '',
  home = os.homedir(),
  excludeSplashLauncher = true
} = {}) {
  if (detectedExePath && fs.existsSync(detectedExePath)) return detectedExePath;

  if (resourcesDir) {
    const parentDir = path.resolve(resourcesDir, '..');
    for (const exeName of ['Antigravity.exe', 'Antigravity IDE.exe']) {
      const candidate = path.join(parentDir, exeName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  try {
    const target = runPowerShellScript(`
      $desktop = [Environment]::GetFolderPath('Desktop')
      $wsh = New-Object -ComObject WScript.Shell
      foreach ($n in @('Antigravity.lnk', 'Antigravity IDE.lnk', 'Antigravity (Skin).lnk')) {
        $p = Join-Path $desktop $n
        if (Test-Path $p) {
          $tp = $wsh.CreateShortcut($p).TargetPath
          if ($tp -and (Test-Path $tp)) { Write-Output $tp; break }
        }
      }
    `);
    if (target && fs.existsSync(target)) {
      if (!excludeSplashLauncher || !target.toLowerCase().endsWith('antigravityskinlauncher.exe')) {
        return target;
      }
    }
  } catch (_) {}

  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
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
  return candidates.find(c => fs.existsSync(c)) || null;
}

export function launchWindowsExe(exePath, { passRemoteDebugPort = true } = {}) {
  const exeDir = path.dirname(exePath);
  const cleanEnv = buildCleanElectronEnv();
  const escapedExe = exePath.replace(/'/g, "''");
  const escapedDir = exeDir.replace(/'/g, "''");
  const argClause = passRemoteDebugPort ? " -ArgumentList '--remote-debugging-port=0'" : '';
  const spawnArgs = passRemoteDebugPort ? ['--remote-debugging-port=0'] : [];

  try {
    execSync(
      `powershell.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath '${escapedExe}'${argClause} -WorkingDirectory '${escapedDir}'"`,
      { windowsHide: true, stdio: 'ignore', env: cleanEnv }
    );
    return true;
  } catch (_) {
    try {
      spawn(exePath, spawnArgs, { cwd: exeDir, detached: true, stdio: 'ignore', env: cleanEnv }).unref();
      return true;
    } catch (__) {
      return false;
    }
  }
}
