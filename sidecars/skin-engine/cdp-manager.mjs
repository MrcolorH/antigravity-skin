import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  PLUGIN_ROOT,
  getDevToolsPortPath,
  getLocalPluginVersion,
  readConfig,
  shouldInlineWebWallGL,
  isWallpaperSkinActive,
  isBootActiveEffective,
  computeBundleHash
} from './config.mjs';
import {
  isHostBootOverlayPatched,
  readActiveMacLauncherSplashState,
  isMacSplashDragProxyActive,
  isMacSplashBlackBackingActive,
  applyPendingLauncherWindowIntent,
  notifyMacLauncherSplashReadyAfterPaint
} from './host-bridge.mjs';

export const activeSessions = new Map(); // targetId -> session
const neutralizedLoadingTargets = new Set();

let browserWs = null;
let currentDevToolsPort = null;
let reconnectTimer = null;
let healthCheckTimer = null;
let portFileWatcher = null;
let httpPortGetter = () => 59288;
const sidecarBootStartTime = Date.now();

export const REMOVE_MAC_DRAG_PROXY_EXPR = `(() => {
  try {
    window.__agyHostOverlayActive = false;
    if (window.__agyMacDragProxyTimer) {
      clearInterval(window.__agyMacDragProxyTimer);
      window.__agyMacDragProxyTimer = null;
    }
    const el = document.getElementById('agy-mac-drag-proxy');
    if (el) el.remove();
  } catch (_) {}
})()`;

function buildInstallMacDragProxyExpr(httpPort, opaqueBlack = false, expiresAtMs = Date.now() + 180000) {
  const bgCss = opaqueBlack ? '#000000' : 'transparent';
  return `(() => {
    try {
      if (typeof document === 'undefined' || Date.now() > ${expiresAtMs}) return;
      const removeProxy = () => {
        try {
          window.__agyHostOverlayActive = false;
          if (window.__agyMacDragProxyTimer) {
            clearInterval(window.__agyMacDragProxyTimer);
            window.__agyMacDragProxyTimer = null;
          }
          const el = document.getElementById('agy-mac-drag-proxy');
          if (el) el.remove();
        } catch (_) {}
      };
      window.__agyRemoveMacDragProxy = removeProxy;
      const checkActive = async () => {
        try {
          const res = await fetch('http://127.0.0.1:${httpPort}/api/launcher/splash-active', { cache: 'no-store' });
          if (!res.ok) { removeProxy(); return; }
          const data = await res.json();
          if (!data || data.active !== true) removeProxy();
        } catch (_) {
          removeProxy();
        }
      };
      const mountProxy = () => {
        const existing = document.getElementById('agy-mac-drag-proxy');
        if (existing) {
          existing.style.background = '${bgCss}';
          return;
        }
        const parent = document.body || document.documentElement;
        if (!parent) return;
        const div = document.createElement('div');
        div.id = 'agy-mac-drag-proxy';
        div.style.cssText = 'position:fixed;inset:0;z-index:2147483647;-webkit-app-region:drag;app-region:drag;background:${bgCss};user-select:none;-webkit-user-select:none;';
        parent.appendChild(div);
      };
      mountProxy();
      if (!document.body) {
        document.addEventListener('DOMContentLoaded', () => {
          const el = document.getElementById('agy-mac-drag-proxy');
          if (el && document.body && el.parentElement !== document.body) {
            document.body.appendChild(el);
          } else if (window.__agyMacDragProxyTimer) {
            mountProxy();
          }
        }, { once: true });
      }
      if (!window.__agyMacDragProxyTimer) {
        window.__agyMacDragProxyTimer = setInterval(checkActive, 1200);
        setTimeout(checkActive, 300);
      }
    } catch (_) {}
  })()`;
}

const CLEAR_ANTI_FLASH_EXPR = `(() => {
  try {
    const st = document.getElementById('agy-macos-anti-flash');
    if (st) st.remove();
    if (document.documentElement && (document.documentElement.style.background === 'rgb(0, 0, 0)' || document.documentElement.style.background === '#000000')) {
      document.documentElement.style.background = '';
    }
    if (document.body && (document.body.style.background === 'rgb(0, 0, 0)' || document.body.style.background === '#000000')) {
      document.body.style.background = '';
    }
  } catch (_) {}
})()`;

function readClientModule(relPath) {
  const full = path.join(PLUGIN_ROOT, relPath);
  if (!fs.existsSync(full)) return '';
  return fs.readFileSync(full, 'utf8')
    .replace(/^export\s+(function|const|let|var|class)\s+/gm, (_m, kw) => kw + ' ');
}

export function buildClientBundle(httpPort = httpPortGetter()) {
  const config = readConfig();
  const glassCssPath = path.join(PLUGIN_ROOT, 'client', 'styles', 'glass-theme.css');
  const glassCss = fs.existsSync(glassCssPath) ? fs.readFileSync(glassCssPath, 'utf8') : '';

  const bootCode = readClientModule('client/modules/boot-animation.js');
  const wallpaperMod = readClientModule('client/modules/wallpaper.js');
  const indexMod = readClientModule('client/index.js');

  const bundleParts = [];

  if (shouldInlineWebWallGL(config)) {
    const webwallglPath = path.join(PLUGIN_ROOT, 'sidecars', 'skin-engine', 'vendor', 'webwallgl.js');
    if (fs.existsSync(webwallglPath)) {
      try {
        const code = fs.readFileSync(webwallglPath, 'utf8');
        if (code) bundleParts.push(code);
      } catch (e) {
        console.warn('[Skin Engine] Failed to inline webwallgl.js:', e);
      }
    }
  }

  const isHostBootPatched = isHostBootOverlayPatched();
  const isNativeMacSplashActive = !!readActiveMacLauncherSplashState();
  const needMacDragProxy = isMacSplashDragProxyActive();
  const useBlackDragBacking = isMacSplashBlackBackingActive();

  if (isNativeMacSplashActive) {
    bundleParts.push(`(() => { try { window.__agyMasterBootHandled = true; window.__agyHostOverlayActive = true; sessionStorage.setItem('__agy_booted__', 'true'); window.__agyBootPlaying = false; } catch (_) {} })();`);
  }

  if (needMacDragProxy) {
    bundleParts.push(`${buildInstallMacDragProxyExpr(httpPort, useBlackDragBacking)};`);
  } else {
    bundleParts.push(`${REMOVE_MAC_DRAG_PROXY_EXPR};`);
  }

  if (isHostBootPatched || isNativeMacSplashActive) {
    bundleParts.push(`${CLEAR_ANTI_FLASH_EXPR};`);
  } else {
    bundleParts.push(`(() => {
      try {
        if (typeof document !== 'undefined') {
          const cfg = ${JSON.stringify(config)};
          if (cfg?.enabled !== false && cfg?.features?.themeStyles !== false && cfg?.features?.bootAnimation && !window.__agyMasterBootHandled && !window.__agyHostOverlayActive && !sessionStorage.getItem('__agy_booted__')) {
            document.documentElement.style.background = '#000000';
            if (document.body) document.body.style.background = '#000000';
            if (!document.getElementById('agy-macos-anti-flash')) {
              const st = document.createElement('style');
              st.id = 'agy-macos-anti-flash';
              st.textContent = 'html, body { background: #000000 !important; }';
              (document.head || document.documentElement).appendChild(st);
            }
          }
        }
      } catch (_) {}
    })();`);
  }

  bundleParts.push(`(() => {
    try {
      if (typeof window !== 'undefined' && window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
        if (${isBootActiveEffective(config) || isWallpaperSkinActive(config)}) {
          window.electronNative.setTitleBarOverlay({ color: 'rgba(0, 0, 0, 0)', symbolColor: '#f8fafc', height: 35 }).catch(() => {});
        }
      }
    } catch (_) {}
  })();`);

  bundleParts.push(`window.__AG_SKIN_PORT__ = ${httpPort};`);
  bundleParts.push(`window.__AG_SKIN_VERSION__ = ${JSON.stringify(getLocalPluginVersion())};`);
  bundleParts.push(`window.__AG_SKIN_CONFIG__ = ${JSON.stringify(config)};`);
  bundleParts.push(`window.__AG_SKIN_GLASS_CSS__ = ${JSON.stringify(glassCss)};`);

  if (isHostBootPatched && isBootActiveEffective(config)) {
    bundleParts.push(`(() => {
      try {
        window.__agyMasterBootHandled = true;
        sessionStorage.setItem('__agy_booted__', 'true');
        window.__agyBootPlaying = false;
      } catch (_) {}
    })();`);
  }

  if (bootCode) bundleParts.push(bootCode);
  bundleParts.push(wallpaperMod);
  bundleParts.push(indexMod);

  return bundleParts.join('\n\n');
}

export async function ensureWebWallGLOnActiveSessions() {
  const vendorFile = path.join(PLUGIN_ROOT, 'sidecars', 'skin-engine', 'vendor', 'webwallgl.js');
  if (!fs.existsSync(vendorFile)) return 0;
  let webwallglCode = '';
  try {
    webwallglCode = fs.readFileSync(vendorFile, 'utf8');
  } catch (err) {
    console.warn('[Skin Engine] Failed to read webwallgl.js for on-demand injection:', err.message);
    return 0;
  }
  if (!webwallglCode) return 0;

  let injectedCount = 0;
  for (const session of activeSessions.values()) {
    if (!session || !session.ws || session.ws.readyState !== WebSocket.OPEN) continue;
    try {
      const checkRes = await session.send('Runtime.evaluate', {
        expression: '!!(window.WebWallGL && typeof window.WebWallGL.mount === "function")',
        returnByValue: true
      });
      if (!checkRes?.result?.value) {
        await session.send('Runtime.evaluate', { expression: webwallglCode, returnByValue: false });
        injectedCount++;
      }
      if (typeof session.refreshNewDocScript === 'function') {
        await session.refreshNewDocScript();
      }
    } catch (err) {
      console.warn('[Skin Engine] Failed on-demand webwallgl injection:', err.message);
    }
  }
  return injectedCount;
}

export function isMainAppTarget(target) {
  if (!target) return false;
  if (target.type && target.type !== 'page') return false;
  const url = (target.url || '').trim();
  const title = (target.title || '').trim();

  if (!url ||
      url.startsWith('data:') ||
      url.startsWith('plugin://') ||
      url.startsWith('devtools://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('about:') ||
      url.startsWith('blob:') ||
      url.includes('provisionSplash') ||
      url.includes('/webview/') ||
      url.includes('vscode-webview://')) {
    return false;
  }

  // Strictly isolate local dev servers and OAuth/auth callback pages.
  if (url.includes('localhost') || /127\.0\.0\.1:(?!0\b)\d+\/(?:admin|api|debug|test|app|dashboard|callback|oauth|auth|login|signin|sso)/i.test(url)) {
    return false;
  }

  const isWorkbenchHost = /^https?:\/\/127\.0\.0\.1:\d+(?:\/.*)?$/i.test(url);
  const isVscodeFile = url.startsWith('vscode-file://vscode-app/');
  if (!isWorkbenchHost && !isVscodeFile) return false;

  if (title && !/(?:^|[\s\-—•·])Antigravity(?:\s|$)/i.test(title)) {
    return false;
  }
  return true;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function createCdpSession(target, port) {
  const targetId = target.id || target.targetId;
  const wsUrl = target.webSocketDebuggerUrl || (port ? `ws://127.0.0.1:${port}/devtools/page/${targetId}` : null);
  if (!wsUrl) {
    console.warn(`[Skin Engine] Missing wsUrl for target ${targetId}`);
    return null;
  }

  let ws;
  try {
    ws = new WebSocket(wsUrl);
  } catch (e) {
    console.warn(`[Skin Engine] WebSocket creation failed for ${targetId}:`, e.message);
    return null;
  }

  let idCounter = 1;
  const pendingCalls = new Map();

  function send(method, params = {}) {
    return new Promise((res, rej) => {
      if (ws.readyState !== WebSocket.OPEN) {
        return rej(new Error(`WebSocket not open (state: ${ws.readyState})`));
      }
      const callId = idCounter++;
      pendingCalls.set(callId, { res, rej });
      ws.send(JSON.stringify({ id: callId, method, params }));
    });
  }

  const session = {
    targetId,
    ws,
    send,
    isHealthy: false,
    injecting: false,
    createdAt: Date.now(),
    unhealthyCount: 0
  };

  function buildTaggedClientBundle() {
    const rawBundle = buildClientBundle();
    const bundleHash = computeBundleHash(rawBundle);
    return {
      bundleHash,
      bundle: `${rawBundle}\n;window.__AG_SKIN_BUNDLE_HASH__ = ${JSON.stringify(bundleHash)};`
    };
  }

  async function refreshNewDocScript(bundleInfo) {
    const { bundleHash, bundle } = bundleInfo || buildTaggedClientBundle();
    if (session.lastScriptId && session.lastBundleHash === bundleHash) return bundleHash;
    await send('Page.enable');
    if (session.lastScriptId) {
      try { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: session.lastScriptId }); } catch (_) {}
      session.lastScriptId = null;
    }
    const addRes = await send('Page.addScriptToEvaluateOnNewDocument', { source: bundle });
    if (addRes && addRes.identifier) session.lastScriptId = addRes.identifier;
    session.lastBundleHash = bundleHash;
    return bundleHash;
  }
  session.refreshNewDocScript = refreshNewDocScript;

  async function executeInjection(options = {}) {
    if (session.injecting) return;
    session.injecting = true;
    try {
      const bundleInfo = buildTaggedClientBundle();
      await send('Page.enable');
      await send('Runtime.enable');
      await refreshNewDocScript(bundleInfo);

      if (!options.forceEvaluate) {
        try {
          const attachCheck = await send('Runtime.evaluate', {
            expression: 'window.__AG_SKIN_ATTACHED__ ? (window.__AG_SKIN_BUNDLE_HASH__ || "__legacy__") : ""',
            returnByValue: true
          });
          if (attachCheck?.result?.value === bundleInfo.bundleHash) {
            session.isHealthy = true;
            return;
          }
        } catch (_) {}
      }

      await send('Runtime.evaluate', { expression: bundleInfo.bundle, returnByValue: true });
      session.isHealthy = true;
      console.log(`[Skin Engine] Successfully attached skin to target ${targetId}`);
    } catch (err) {
      console.warn(`[Skin Engine] Injection error on ${targetId}:`, err.message);
    } finally {
      session.injecting = false;
    }
  }

  function clearSessionAntiFlash() {
    if (session.antiFlashTimer) {
      clearTimeout(session.antiFlashTimer);
      session.antiFlashTimer = null;
    }
    if (ws.readyState === WebSocket.OPEN) {
      send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
      send('Runtime.evaluate', { expression: CLEAR_ANTI_FLASH_EXPR }).catch(() => {});
    }
  }
  session.clearAntiFlash = clearSessionAntiFlash;

  ws.onopen = async () => {
    console.log(`[Skin Engine] CDP session opened for target ${targetId} (${target.title || target.url || ''})`);

    try {
      const cfg = readConfig();
      const hostPatched = isHostBootOverlayPatched();
      const nativeSplashActive = !!readActiveMacLauncherSplashState();
      let alreadyBooted = hostPatched || nativeSplashActive;
      if (!alreadyBooted) {
        try {
          const bootCheck = await send('Runtime.evaluate', {
            expression: `(() => { try { return !!(window.__agyMasterBootHandled || window.__agyHostOverlayActive || sessionStorage.getItem('__agy_booted__')); } catch (_) { return false; } })()`,
            returnByValue: true
          });
          alreadyBooted = !!bootCheck?.result?.value;
        } catch (_) {}
      }

      if (!hostPatched && isBootActiveEffective(cfg) && !alreadyBooted) {
        await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 1 } });
        await send('Runtime.evaluate', {
          expression: `(() => {
            try {
              if (sessionStorage.getItem('__agy_booted__')) return;
              document.documentElement.style.background = '#000000';
              if (document.body) document.body.style.background = '#000000';
              if (!document.getElementById('agy-macos-anti-flash')) {
                const st = document.createElement('style');
                st.id = 'agy-macos-anti-flash';
                st.textContent = 'html, body { background: #000000 !important; }';
                (document.head || document.documentElement).appendChild(st);
              }
            } catch (_) {}
          })()`
        });
        if (session.antiFlashTimer) clearTimeout(session.antiFlashTimer);
        session.antiFlashTimer = setTimeout(() => {
          session.antiFlashTimer = null;
          if (ws.readyState !== WebSocket.OPEN) return;
          send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
          send('Runtime.evaluate', {
            expression: `if (!window.__agyBootPlaying) { ${CLEAR_ANTI_FLASH_EXPR}; }`
          }).catch(() => {});
        }, 12000);
      } else {
        clearSessionAntiFlash();
      }
    } catch (_) {}

    try {
      const handshakeCfg = readConfig();
      if (isBootActiveEffective(handshakeCfg) || isWallpaperSkinActive(handshakeCfg)) {
        await send('Runtime.evaluate', {
          expression: `(() => {
            if (window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
              window.electronNative.setTitleBarOverlay({ color: 'rgba(0, 0, 0, 0)', symbolColor: '#f8fafc', height: 35 }).catch(() => {});
            }
          })()`
        });
      }
    } catch (_) {}

    await applyPendingLauncherWindowIntent(send);
    if (isMacSplashDragProxyActive()) {
      const blackBacking = isMacSplashBlackBackingActive();
      if (blackBacking) {
        send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 1 } }).catch(() => {});
      }
      send('Runtime.evaluate', { expression: buildInstallMacDragProxyExpr(httpPortGetter(), blackBacking) }).catch(() => {});
    }
    await executeInjection();
    notifyMacLauncherSplashReadyAfterPaint(send, readConfig()).catch(() => {});
  };

  ws.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.id && pendingCalls.has(msg.id)) {
        const { res, rej } = pendingCalls.get(msg.id);
        pendingCalls.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
        return;
      }

      if (msg.method === 'Page.frameNavigated') {
        if (msg.params?.frame?.parentId) return;
        await executeInjection({ forceEvaluate: false });
      } else if (msg.method === 'Page.loadEventFired') {
        await executeInjection({ forceEvaluate: false });
      }
    } catch (_) {}
  };

  function releaseSessionEntry() {
    if (session.antiFlashTimer) {
      clearTimeout(session.antiFlashTimer);
      session.antiFlashTimer = null;
    }
    for (const { rej } of pendingCalls.values()) {
      rej(new Error('CDP session closed'));
    }
    pendingCalls.clear();
    if (activeSessions.get(targetId) === session) {
      activeSessions.delete(targetId);
    }
  }

  ws.onclose = () => {
    console.log(`[Skin Engine] CDP session closed for ${targetId}`);
    releaseSessionEntry();
  };

  ws.onerror = (err) => {
    console.warn(`[Skin Engine] CDP session error on ${targetId}:`, err.message || err);
    try { ws.close(); } catch (_) {}
    releaseSessionEntry();
  };

  session.checkHealthAndHeal = async () => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!isMacSplashDragProxyActive()) {
      send('Runtime.evaluate', {
        expression: `if (document.getElementById('agy-mac-drag-proxy')) { ${REMOVE_MAC_DRAG_PROXY_EXPR}; }`
      }).catch(() => {});
    }
    try {
      const result = await send('Runtime.evaluate', {
        expression: `(() => {
          if (typeof window.__agySyncTitleBar === 'function') {
            try { window.__agySyncTitleBar(true); } catch (e) {}
          }
          if (!window.__AG_SKIN_ATTACHED__) return false;
          const bridge = window.__agySkinBridge;
          const cfg = bridge ? bridge.getConfig() : window.__AG_SKIN_CONFIG__;
          if (window.__agyBootPlaying ||
              document.getElementById('agy-video-boot-host') ||
              document.getElementById('agy-custom-code-boot-host') ||
              document.getElementById('agy-scene-boot-host')) {
            return true;
          }
          const wallCfg = cfg?.features?.dynamicWallpaper;
          const wallType = wallCfg?.sourceType || (wallCfg?.wallpaperDir ? 'scene' : 'video');
          const wallHasSource = wallType === 'video'
            ? !!(wallCfg?.videoPath && String(wallCfg.videoPath).trim())
            : !!(wallCfg?.wallpaperDir && String(wallCfg.wallpaperDir).trim());
          const needWall = cfg?.enabled !== false && cfg?.features?.themeStyles !== false && wallCfg?.enabled === true && wallHasSource;
          const needStyle = needWall;
          if (needWall) {
            const wallElId = wallType === 'web' ? 'agy-dynamic-iframe' : (wallType === 'scene' ? 'agy-dynamic-scene' : 'agy-dynamic-video');
            if (!document.getElementById(wallElId)) return false;
          }
          if (needStyle && !document.getElementById("agy-dynamic-wallpaper-style")) return false;
          if (!needStyle && (document.getElementById("agy-dynamic-wallpaper-style") || document.getElementById("agy-wallpaper-backdrop"))) {
            if (typeof window.__agyApplyFeatures === 'function') {
              try { window.__agyApplyFeatures(cfg); } catch (_) {}
            }
            if (document.getElementById("agy-dynamic-wallpaper-style") || document.getElementById("agy-wallpaper-backdrop")) {
              return false;
            }
          }
          return true;
        })()`,
        returnByValue: true
      });

      if (result?.result?.value === true) {
        session.unhealthyCount = 0;
        return;
      }
      session.unhealthyCount = (session.unhealthyCount || 0) + 1;
      const ageMs = Date.now() - (session.createdAt || 0);
      if (ageMs > 20000 && session.unhealthyCount >= 3) {
        console.log(`[Skin Engine] Target ${targetId} lost skin or state out-of-sync (3 consecutive fails), auto-healing...`);
        session.unhealthyCount = 0;
        await applyPendingLauncherWindowIntent(send);
        await executeInjection();
        notifyMacLauncherSplashReadyAfterPaint(send, readConfig()).catch(() => {});
      }
    } catch (_) {}
  };

  return session;
}

function handleNativeLoadingOverlay(target, port) {
  const targetId = target.id || target.targetId;
  if (!targetId || neutralizedLoadingTargets.has(targetId)) return;
  neutralizedLoadingTargets.add(targetId);

  if (isHostBootOverlayPatched()) return;
  const wsUrl = target.webSocketDebuggerUrl || (port ? `ws://127.0.0.1:${port}/devtools/page/${targetId}` : null);
  if (!wsUrl) return;

  try {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      console.log(`[Skin Engine] Neutralizing native loadingOverlay (${targetId}) to pure black...`);
      const neutralizeScript = `
        try {
          document.documentElement.style.background = '#000000';
          if (document.body) document.body.style.background = '#000000';
          const oldLogo = document.querySelector('.logo') || document.querySelector('svg');
          const hadLogo = !!oldLogo;
          if (oldLogo) oldLogo.remove();
          if (hadLogo && document.body && !document.getElementById('agy-native-loading-pill')) {
            const st = document.createElement('style');
            st.textContent = '@keyframes agyNativeSpin{to{transform:rotate(360deg)}}';
            (document.head || document.documentElement).appendChild(st);
            const pill = document.createElement('div');
            pill.id = 'agy-native-loading-pill';
            pill.style.cssText = 'position:fixed;bottom:28px;right:32px;padding:8px 18px;border-radius:9999px;background:rgba(15,23,42,0.9);border:1px solid rgba(52,211,153,0.45);color:rgba(255,255,255,0.88);font-size:13px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;gap:10px;box-shadow:0 8px 32px rgba(0,0,0,0.5);z-index:99999;';
            pill.innerHTML = '<div style="width:14px;height:14px;border:2px solid rgba(56,189,248,0.25);border-top-color:#38bdf8;border-radius:50%;animation:agyNativeSpin 0.8s linear infinite;flex-shrink:0;"></div><span>系统启动中...</span>';
            document.body.appendChild(pill);
          }
        } catch (_) {}
      `;
      if (isMacSplashBlackBackingActive()) {
        ws.send(JSON.stringify({ id: 2, method: 'Emulation.setDefaultBackgroundColorOverride', params: { color: { r: 0, g: 0, b: 0, a: 1 } } }));
      }
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: neutralizeScript } }));
      setTimeout(() => { try { ws.close(); } catch (_) {} }, 1000);
    };
    ws.onerror = (err) => {
      console.warn('[Skin Engine] Native loadingOverlay WebSocket error:', err.message || err);
    };
  } catch (err) {
    console.warn('[Skin Engine] Failed to attach native loading overlay:', err.message || err);
  }
}

function scheduleReconnect(delayMs) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const finalDelay = delayMs !== undefined ? delayMs : (Date.now() - sidecarBootStartTime < 8000 ? 100 : 2000);
  reconnectTimer = setTimeout(() => { ensureEventDrivenEngine(); }, finalDelay);
}

async function connectBrowserTarget(port) {
  if (browserWs && (browserWs.readyState === WebSocket.OPEN || browserWs.readyState === WebSocket.CONNECTING)) {
    return;
  }
  currentDevToolsPort = port;

  let versionInfo;
  try {
    versionInfo = await fetchJson(`http://127.0.0.1:${port}/json/version`);
  } catch (_) {
    scheduleReconnect(2000);
    return;
  }

  const browserWsUrl = versionInfo?.webSocketDebuggerUrl;
  if (!browserWsUrl || !/^wss?:\/\/(127\.0\.0\.1|localhost):\d+\//i.test(browserWsUrl)) {
    scheduleReconnect(2000);
    return;
  }

  try {
    const ws = new WebSocket(browserWsUrl);
    browserWs = ws;

    ws.onopen = () => {
      console.log(`[Skin Engine] Browser-level CDP connected on port ${port}. Event-driven mode active (0% idle CPU).`);
      ws.send(JSON.stringify({ id: 1, method: 'Target.setDiscoverTargets', params: { discover: true } }));
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        const method = msg.method;
        if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
          const info = msg.params?.targetInfo;
          if (!info) return;
          const url = (info.url || '').trim();
          const lowerUrl = url.toLowerCase();
          if (!isHostBootOverlayPatched() && url.startsWith('data:') &&
              (lowerUrl.includes('logo') || lowerUrl.includes('svg') || lowerUrl.includes('doctype') ||
               lowerUrl.includes('%3c') || lowerUrl.includes('%23ffffff') || lowerUrl.includes('%23fafafa'))) {
            handleNativeLoadingOverlay(info, port);
          } else if (isMainAppTarget(info)) {
            const targetId = info.targetId;
            let session = activeSessions.get(targetId);
            const state = session?.ws?.readyState;
            if (!session || (state !== WebSocket.OPEN && state !== WebSocket.CONNECTING)) {
              if (session?.ws && state !== WebSocket.CLOSED) {
                try { session.ws.close(); } catch (_) {}
              }
              session = createCdpSession({
                id: targetId,
                targetId,
                type: info.type,
                title: info.title,
                url: info.url,
                webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}`
              }, port);
              if (session) activeSessions.set(targetId, session);
            }
          }
        } else if (method === 'Target.targetDestroyed') {
          const targetId = msg.params?.targetId;
          if (!targetId) return;
          neutralizedLoadingTargets.delete(targetId);
          const session = activeSessions.get(targetId);
          if (session) {
            try { session.ws.close(); } catch (_) {}
            activeSessions.delete(targetId);
            console.log(`[Skin Engine] Target destroyed via event: ${targetId}`);
          }
        }
      } catch (_) {}
    };

    ws.onclose = () => {
      console.log('[Skin Engine] Browser-level CDP connection closed.');
      browserWs = null;
      scheduleReconnect();
    };

    ws.onerror = (err) => {
      console.warn('[Skin Engine] Browser-level CDP error:', err.message || err);
      try { ws.close(); } catch (_) {}
      browserWs = null;
      scheduleReconnect();
    };
  } catch (_) {
    browserWs = null;
    scheduleReconnect();
  }
}

function setupPortFileWatcher() {
  if (portFileWatcher) return;
  try {
    const dir = path.dirname(getDevToolsPortPath());
    if (fs.existsSync(dir)) {
      portFileWatcher = fs.watch(dir, (_eventType, filename) => {
        if (filename === 'DevToolsActivePort') ensureEventDrivenEngine();
      });
      portFileWatcher.on('error', () => {
        try { portFileWatcher.close(); } catch (_) {}
        portFileWatcher = null;
      });
    }
  } catch (_) {}
}

async function ensureEventDrivenEngine() {
  const portFile = getDevToolsPortPath();
  if (!fs.existsSync(portFile)) {
    setupPortFileWatcher();
    scheduleReconnect();
    return;
  }

  let port = null;
  try {
    const p = parseInt(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim(), 10);
    if (Number.isFinite(p) && p > 0) port = p;
  } catch (_) {
    scheduleReconnect();
    return;
  }

  if (!port) {
    scheduleReconnect();
    return;
  }

  if (browserWs && currentDevToolsPort !== port) {
    try { browserWs.close(); } catch (_) {}
    browserWs = null;
  }
  if (!browserWs || browserWs.readyState !== WebSocket.OPEN) {
    await connectBrowserTarget(port);
  }
}

export function startCdpEngine(getHttpPort) {
  if (typeof getHttpPort === 'function') httpPortGetter = getHttpPort;
  console.log('[Skin Engine] Antigravity Skin daemon active in Event-Driven mode (0% idle CPU).');
  setupPortFileWatcher();
  ensureEventDrivenEngine();

  if (healthCheckTimer) clearInterval(healthCheckTimer);
  healthCheckTimer = setInterval(async () => {
    if (!browserWs || browserWs.readyState !== WebSocket.OPEN) {
      await ensureEventDrivenEngine();
    }
    for (const session of activeSessions.values()) {
      if (session?.checkHealthAndHeal) {
        await session.checkHealthAndHeal();
      }
    }
  }, 4000);
}

export function stopCdpEngine() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (healthCheckTimer) clearInterval(healthCheckTimer);
  reconnectTimer = null;
  healthCheckTimer = null;
  if (portFileWatcher) {
    try { portFileWatcher.close(); } catch (_) {}
    portFileWatcher = null;
  }
  if (browserWs) {
    try { browserWs.close(); } catch (_) {}
    browserWs = null;
  }
  for (const session of activeSessions.values()) {
    try { session.ws.close(); } catch (_) {}
  }
  activeSessions.clear();
  neutralizedLoadingTargets.clear();
}
