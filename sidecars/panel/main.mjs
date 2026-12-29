import { readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync, watchFile, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { MetricsStore } from './store.mjs';
import { DesktopUsage } from './usage.mjs';
import { loadSidecarSdk } from './sdk.mjs';
import { RuntimeUi, makeRendererSource } from './compat/runtime-ui.mjs';
import { platformPaths, migrateLegacyPulseData } from './compat/platform.mjs';
import { PreferencesStore } from './compat/preferences.mjs';
import { SidecarOwner } from './compat/sidecar-owner.mjs';
import { readHostTheme } from './compat/host-theme.mjs';
import { panelAppSource, panelPageSource } from './panel-source.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKIN_ENGINE_PORT_FILE = join(homedir(), '.gemini', 'antigravity', 'sidecar_data', 'antigravity-skin', 'skin-engine-port.json');
const createTheme = createRequire(import.meta.url)('./compat/theme.cjs');
const themeCss = () => createTheme().css(':root');

migrateLegacyPulseData();
const store = new MetricsStore();
const usage = new DesktopUsage(store);
store.onTrajectory = (scope, id, raw) => usage.ingest(scope, id, raw);
const preferences = new PreferencesStore();
const ownership = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT ? new SidecarOwner(platformPaths().data) : null;

const readJsonFileSafe = (filePath, fallback = null) => {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
};

const readSkinConfig = () => readJsonFileSafe(platformPaths().skinConfig, {});
const readPatchSentinel = () => readJsonFileSafe(platformPaths().patchSentinel, null);
const readPluginVersion = () => readJsonFileSafe(join(HERE, '..', '..', 'plugin.json'), {})?.version || '0.0.0';
const hostLanguage = () => readSkinConfig()?.features?.chineseLocalization === false ? 'en' : 'zh-CN';

const resolveSkinEnginePort = () => {
  const envPort = Number(process.env.AGY_SKIN_PORT || process.env.AG_SKIN_PORT || 0);
  if (Number.isInteger(envPort) && envPort > 0) return envPort;
  if (existsSync(SKIN_ENGINE_PORT_FILE)) {
    const portData = readJsonFileSafe(SKIN_ENGINE_PORT_FILE, null);
    const filePort = Number(portData?.port || 0);
    if (Number.isInteger(filePort) && filePort > 0) return filePort;
  }
  return 59288;
};

const callSkinEngineRaw = async (endpoint, method = 'GET', body = undefined, headers = {}) => {
  const port = resolveSkinEnginePort();
  const init = { method, headers };
  if (body !== undefined) init.body = body;
  const res = await fetch(`http://127.0.0.1:${port}${endpoint}`, init);
  if (!res.ok) {
    let detail = '';
    try { detail = await res.text(); } catch {}
    throw new Error(`Skin engine ${endpoint} returned ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { buf, contentType: res.headers.get('content-type') || 'application/octet-stream' };
};

const callSkinEngine = async (endpoint, method = 'GET', bodyData = undefined) => {
  const headers = bodyData !== undefined ? { 'Content-Type': 'application/json' } : {};
  const body = bodyData === undefined ? undefined : (typeof bodyData === 'string' ? bodyData : JSON.stringify(bodyData));
  const { buf } = await callSkinEngineRaw(endpoint, method, body, headers);
  return JSON.parse(buf.toString('utf8'));
};

const writeSkinConfigFallback = (cfg) => {
  const file = platformPaths().skinConfig;
  mkdirSync(dirname(file), { recursive: true });
  const prev = readSkinConfig();
  const nextCfg = cfg && typeof cfg === 'object' ? { ...cfg } : {};
  const prevFeatures = prev?.features && typeof prev.features === 'object' ? prev.features : {};
  const nextFeatures = nextCfg.features && typeof nextCfg.features === 'object' ? { ...nextCfg.features } : {};
  if (typeof prevFeatures.kernelInjection === 'boolean') {
    nextFeatures.kernelInjection = prevFeatures.kernelInjection;
  } else if (typeof nextFeatures.kernelInjection !== 'boolean') {
    nextFeatures.kernelInjection = false;
  }
  const normalizeMode = m => (m === 'keep_original' ? 'keep_original' : 'agent');
  nextFeatures.macLauncherMode = prevFeatures.macLauncherMode
    ? normalizeMode(prevFeatures.macLauncherMode)
    : normalizeMode(nextFeatures.macLauncherMode);
  nextCfg.features = nextFeatures;

  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(nextCfg, null, 2), 'utf8');
  try {
    renameSync(tmp, file);
  } catch {
    writeFileSync(file, JSON.stringify(nextCfg, null, 2), 'utf8');
    try { unlinkSync(tmp); } catch {}
  }
  return { ok: true, fallback: true };
};

const getSkinPanelState = async (force = false) => {
  let config = readSkinConfig();
  let patchStatus = readPatchSentinel() || { state: 'unknown', patched: false };
  let engineOnline = false;
  try {
    const [remoteCfg, remotePatch] = await Promise.all([
      callSkinEngine('/api/config', 'GET').catch(() => null),
      callSkinEngine(force ? '/api/boot-patch/status?force=1' : '/api/boot-patch/status', 'GET').catch(() => null)
    ]);
    if (remoteCfg && typeof remoteCfg === 'object') { config = remoteCfg; engineOnline = true; }
    if (remotePatch && typeof remotePatch === 'object') { patchStatus = remotePatch; engineOnline = true; }
  } catch {}
  return {
    platform: process.platform,
    engineOnline,
    pluginVersion: readPluginVersion(),
    hostLanguage: config?.features?.chineseLocalization === false ? 'en' : 'zh-CN',
    config,
    patchStatus: { ...patchStatus, platform: process.platform }
  };
};

const getSkinAssets = async () => {
  const [wallpapers, bootVideos, bootScripts, library] = await Promise.all([
    callSkinEngine('/api/wallpaper/list', 'GET').catch(() => ({ videos: [] })),
    callSkinEngine('/api/boot-video/list', 'GET').catch(() => ({ videos: [] })),
    callSkinEngine('/api/boot-script/list', 'GET').catch(() => ({ scripts: [] })),
    callSkinEngine('/api/wallpaper-library/scan', 'GET').catch(() => ({ wallpapers: [] }))
  ]);
  return {
    wallpapers: wallpapers?.videos || wallpapers?.files || wallpapers?.items || [],
    bootVideos: bootVideos?.videos || bootVideos?.files || bootVideos?.items || [],
    bootScripts: bootScripts?.scripts || bootScripts?.files || bootScripts?.items || [],
    libraryItems: library?.wallpapers || library?.items || []
  };
};

const metrics = async input => {
  const base = await store.snapshot(input);
  if (input?.force) void usage.sync(true);
  return {
    ...base,
    usage: await usage.snapshot(),
    preferences: await preferences.snapshot(),
    hostLanguage: hostLanguage(),
    patchStatus: readPatchSentinel(),
    theme: await readHostTheme(),
    integration: integration.health
  };
};

const extractCjsExport = (relPath) => {
  const s = readFileSync(join(HERE, relPath), 'utf8');
  return s.slice(s.indexOf('module.exports = ') + 17).trim().replace(/;$/, '');
};
const usageSource = () => `window.__agPulseUsageFactory=(${extractCjsExport('compat/usage-ui.cjs')});`;
const staticFiles = { '/': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'], '/format.mjs': ['format.mjs', 'text/javascript'] };
const inlineSource = () => usageSource()
  + `window.__agPulseI18nFactory=(${extractCjsExport('compat/i18n.cjs')});`
  + `window.__agPulseThemeFactory=(${extractCjsExport('compat/theme.cjs')});`
  + `(${extractCjsExport('compat/inline-widget.cjs')})();`;
const i18nModule = () => `export const createI18n=${extractCjsExport('compat/i18n.cjs')};`;
const themeModule = () => `export const createTheme=${extractCjsExport('compat/theme.cjs')};`;

const runtimeSettings = () => {
  const skinCfg = readSkinConfig();
  const dash = skinCfg?.features?.dashboard || {};
  let enabled = skinCfg?.enabled !== false && dash.enabled !== false && dash.inlineEnabled !== false;
  const globalCfg = readJsonFileSafe(platformPaths().pluginConfig, null);
  if (globalCfg?.plugins?.['antigravity-skin']?.enabled === false) enabled = false;
  return { enabled };
};

const integration = new RuntimeUi({
  snapshot: input => metrics(input),
  preferences,
  owner: ownership?.token,
  owns: () => (ownership ? ownership.isOwner() : true),
  source: makeRendererSource(
    readFileSync(join(HERE, 'compat', 'i18n.cjs'), 'utf8'),
    readFileSync(join(HERE, 'compat', 'inline-widget.cjs'), 'utf8'),
    readFileSync(join(HERE, 'compat', 'theme.cjs'), 'utf8'),
    ownership?.token,
    ownership?.startedAt,
    usageSource()
  ),
  dataDir: platformPaths().data,
  interval: 1000,
  enabled: () => runtimeSettings().enabled
});

// Unified API handler table shared by SidecarApp and standalone local preview server.
const UPLOAD_TARGET_MAP = {
  'boot-video': '/api/boot-video/upload',
  'boot-script': '/api/boot-script/upload',
  wallpaper: '/api/wallpaper/upload'
};
const DELETE_TARGET_MAP = {
  'boot-video': '/api/boot-video/delete',
  'boot-script': '/api/boot-script/delete',
  wallpaper: '/api/wallpaper/delete'
};

const SKIN_JSON_ROUTES = [
  ['GET', '/api/patch-status', async () => {
    try { return { ...(await callSkinEngine('/api/boot-patch/status', 'GET')), platform: process.platform }; }
    catch { return { ...(readPatchSentinel() || { state: 'unknown', patched: false }), platform: process.platform }; }
  }],
  ['POST', '/api/patch-repair', () => callSkinEngine('/api/patch-boot', 'POST'), 'Repair unavailable'],
  ['POST', '/api/patch-restore', () => callSkinEngine('/api/restore-boot', 'POST'), 'Restore unavailable'],
  ['POST', '/api/shortcuts-repair', () => callSkinEngine('/api/shortcuts/repair', 'POST'), 'Shortcut repair unavailable'],
  ['POST', '/api/mac-launcher-mode', data => callSkinEngine('/api/mac-launcher/mode', 'POST', data || {}), 'Mode switch unavailable'],
  ['POST', '/api/mac-pin-dock', () => callSkinEngine('/api/mac-launcher/pin-dock', 'POST', {}), 'Dock pin unavailable'],
  ['GET', '/api/mac-accessibility', () => callSkinEngine('/api/mac-launcher/accessibility', 'GET'), 'Accessibility check unavailable'],
  ['POST', '/api/mac-request-accessibility', () => callSkinEngine('/api/mac-launcher/request-accessibility', 'POST', {}), 'Accessibility prompt unavailable'],
  ['GET', '/api/update-check', () => callSkinEngine('/api/update/check', 'GET'), 'Update check unavailable', () => ({ currentVersion: readPluginVersion() })],
  ['POST', '/api/update-apply', data => callSkinEngine('/api/update/apply', 'POST', data || {}), 'Update apply unavailable'],
  ['GET', '/api/skin-state', data => getSkinPanelState(data?.force === true || data?.force === '1')],
  ['GET', '/api/skin-config', async () => {
    try { return await callSkinEngine('/api/config', 'GET'); }
    catch { return readSkinConfig(); }
  }],
  ['POST', '/api/skin-config', async data => {
    try { return await callSkinEngine('/api/config', 'POST', data); }
    catch { return writeSkinConfigFallback(data); }
  }],
  ['GET', '/api/skin-assets', () => getSkinAssets()],
  ['POST', '/api/skin-pick-library', () => callSkinEngine('/api/wallpaper-library/pick-directory', 'POST'), 'Pick directory unavailable'],
  ['GET', '/api/skin-lib-detect', () => callSkinEngine('/api/wallpaper-library/detect', 'GET'), 'Detect unavailable'],
  ['GET', '/api/skin-lib-scan', data => {
    const qs = new URLSearchParams();
    if (data?.path) qs.set('path', String(data.path));
    if (data?.force === '1' || data?.force === true) qs.set('force', '1');
    if (data?.mount === '1' || data?.mount === true) qs.set('mount', '1');
    return callSkinEngine(`/api/wallpaper-library/scan${qs.toString() ? `?${qs}` : ''}`, 'GET');
  }, 'Scan unavailable'],
  ['POST', '/api/skin-lib-import-folder', data => callSkinEngine('/api/wallpaper-library/import-folder', 'POST', data || {}), 'Import folder unavailable'],
  ['GET', '/api/skin-lib-properties', data => callSkinEngine(`/api/wallpaper-library/properties?folder=${encodeURIComponent(String(data?.folder || ''))}`, 'GET'), 'Properties unavailable'],
  ['POST', '/api/skin-upload', async data => {
    const target = UPLOAD_TARGET_MAP[data?.target] || UPLOAD_TARGET_MAP.wallpaper;
    const name = encodeURIComponent(String(data?.name || 'asset'));
    const buf = Buffer.from(String(data?.dataBase64 || ''), 'base64');
    const { buf: resBuf } = await callSkinEngineRaw(`${target}?name=${name}`, 'POST', buf, { 'Content-Type': 'application/octet-stream' });
    return JSON.parse(resBuf.toString('utf8'));
  }, 'Upload unavailable'],
  ['POST', '/api/skin-delete-asset', data => {
    const endpoint = DELETE_TARGET_MAP[data?.target] || DELETE_TARGET_MAP.wallpaper;
    return callSkinEngine(endpoint, 'POST', { path: data?.path || '' });
  }, 'Delete unavailable'],
  ['POST', '/api/skin-boot-preview', () => callSkinEngine('/api/boot-preview', 'POST'), 'Boot preview unavailable']
];

if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
  const { SidecarApp, Response } = await loadSidecarSdk();
  if (!await ownership.claim()) process.exit(0);
  const app = new SidecarApp();

  for (const [routePath, [file, type]] of Object.entries(staticFiles)) {
    app.api(routePath, () => new Response(routePath === '/' ? panelPageSource() : readFileSync(join(HERE, file), 'utf8'), {
      contentType: type,
      headers: { 'Cache-Control': 'no-store' }
    }), 'GET');
  }
  app.page('/app.js', () => new Response(panelAppSource(), { contentType: 'application/javascript', headers: { 'Cache-Control': 'no-store' } }));
  app.page('/i18n.js', i18nModule);
  app.page('/theme.js', themeModule);
  app.api('/theme.css', () => new Response(themeCss(), { contentType: 'text/css' }), 'GET');
  app.api('/api/metrics', data => metrics({ conversationId: data.conversationId || null, force: data.force === true || data.force === '1' }), 'GET');
  app.api('/api/integration', () => integration.health, 'GET');

  for (const [method, routePath, handler, fallbackErr, extraErrFields] of SKIN_JSON_ROUTES) {
    app.api(routePath, async data => {
      try {
        return await handler(data || {});
      } catch (err) {
        return new Response(JSON.stringify({
          ok: false,
          ...(typeof extraErrFields === 'function' ? extraErrFields() : {}),
          error: err?.message || fallbackErr || 'Request failed'
        }), { status: 502, contentType: 'application/json' });
      }
    }, method);
  }

  app.api('/api/skin-lib-preview', async data => {
    try {
      const qs = new URLSearchParams();
      if (data?.folder) qs.set('folder', String(data.folder));
      if (data?.file) qs.set('file', String(data.file));
      const { buf, contentType } = await callSkinEngineRaw(`/api/wallpaper-library/preview?${qs}`, 'GET');
      return new Response(buf, { contentType, headers: { 'Cache-Control': 'max-age=3600' } });
    } catch {
      return new Response('', { status: 404, contentType: 'text/plain' });
    }
  }, 'GET');

  app.api('/api/preferences', () => preferences.snapshot(), 'GET');
  app.api('/api/preferences', async data => {
    try { return await preferences.set(data); }
    catch { return new Response(JSON.stringify({ error: 'Language preference could not be saved' }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');

  app.run();
  integration.start();
  const shutdown = async () => {
    const exitTimer = setTimeout(() => process.exit(0), 2000);
    exitTimer.unref();
    await integration.stop();
    ownership.stop();
    process.exit(0);
  };
  ownership.watch(shutdown);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void shutdown(); });
  try {
    watchFile(fileURLToPath(import.meta.url), { interval: 1000 }, (curr, prev) => {
      if (curr.mtimeMs !== prev.mtimeMs) void shutdown();
    });
  } catch {}
} else {
  const port = Number(process.env.AG_PULSE_PORT || 17891);
  const routeMap = new Map(SKIN_JSON_ROUTES.map(r => [`${r[0]} ${r[1]}`, r]));

  const readStandaloneBody = async (req, maxBytes = 64 * 1024 * 1024) => {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > maxBytes) throw new Error('Payload too large');
    }
    return body ? JSON.parse(body) : {};
  };

  const server = createServer(async (req, res) => {
    const host = req.headers.host || '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.writeHead(403); res.end(); return; }
    const url = new URL(req.url, `http://${host}`);
    const sendJson = (status, data) => {
      res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };

    if (url.pathname === '/api/preferences') {
      const sameOrigin = req.headers.origin === `http://${host}`;
      if (req.headers.origin && !sameOrigin) { res.writeHead(403); res.end(); return; }
      if (req.method === 'GET') return sendJson(200, await preferences.snapshot());
      if (req.method === 'POST' && sameOrigin && String(req.headers['content-type']).startsWith('application/json')) {
        try { return sendJson(200, await preferences.set(await readStandaloneBody(req, 1024))); }
        catch { return sendJson(400, { error: 'Language preference could not be saved' }); }
      }
      res.writeHead(405); res.end(); return;
    }

    if (url.pathname === '/api/skin-lib-preview' && req.method === 'GET') {
      try {
        const { buf, contentType } = await callSkinEngineRaw(`/api/wallpaper-library/preview${url.search}`, 'GET');
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'max-age=3600' });
        res.end(buf);
      } catch { res.writeHead(404); res.end(); }
      return;
    }

    const matchedRoute = routeMap.get(`${req.method} ${url.pathname}`);
    if (matchedRoute) {
      const [, , handler, fallbackErr, extraErrFields] = matchedRoute;
      let input = Object.fromEntries(url.searchParams.entries());
      if (req.method === 'POST') {
        try { input = await readStandaloneBody(req); }
        catch (err) { return sendJson(400, { ok: false, error: err?.message || 'Invalid JSON payload' }); }
      }
      try {
        return sendJson(200, await handler(input));
      } catch (err) {
        return sendJson(502, {
          ok: false,
          ...(typeof extraErrFields === 'function' ? extraErrFields() : {}),
          error: err?.message || fallbackErr || 'Request failed'
        });
      }
    }

    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (url.pathname === '/api/metrics') {
      if (req.headers.origin && req.headers.origin !== `http://${host}`) { res.writeHead(403); res.end(); return; }
      try { return sendJson(200, await metrics({ conversationId: url.searchParams.get('conversationId'), force: url.searchParams.get('force') === '1' })); }
      catch { res.writeHead(500); res.end('{"error":"数据暂时不可用"}'); return; }
    }
    if (url.pathname === '/api/integration') return sendJson(200, integration.health);
    if (url.pathname === '/preload.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end('// Standalone preview: no host bridge.'); return; }
    if (url.pathname === '/i18n.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(i18nModule()); return; }
    if (url.pathname === '/theme.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(themeModule()); return; }
    if (url.pathname === '/theme.css') { res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' }); res.end(themeCss()); return; }
    if (url.pathname === '/inline-widget.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(inlineSource()); return; }
    if (url.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(panelAppSource()); return; }
    if (url.pathname.startsWith('/toolbar-preview')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(join(HERE, 'toolbar-preview.html'))); return; }
    const file = staticFiles[url.pathname];
    if (!file) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` });
    res.end(url.pathname === '/' ? panelPageSource() : readFileSync(join(HERE, file[0])));
  });
  server.listen(port, '127.0.0.1', () => console.log(`Antigrative Dashboard: http://127.0.0.1:${port}`));
}
