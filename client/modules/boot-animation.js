/**
 * boot-animation.js - Modular & Extensible Boot Animation Framework
 *
 * Supports:
 *  1. Custom Video Boot (MP4 / WebM with seamless titlebar & wallpaper sync)
 *  2. Custom Code Boot (JS / Canvas / DOM script rendering with container injection)
 */

(() => {
  if (typeof window === 'undefined') return;
  window.__antigravityBootInstalled = true;

  /**
   * Antigravity 2.31+ / Electron 44 Chromium 152 会对 https 页面中直连 http://127.0.0.1:<port> 的
   * <video>/<img>/<audio> 子资源触发约 15s 的内部阻塞，而同端口 fetch() 仅需数毫秒。
   * 将本地回环媒体通过 fetch() 转为内存 blob: URL 并按规范化键共享复用，可彻底消除 15s 卡死与二次加载延迟。
   */
  const MAX_BLOB_MEDIA_BYTES = 250 * 1024 * 1024;
  const MAX_BLOB_CACHE_ENTRIES = 4;

  function getMediaCacheKey(rawUrl) {
    try {
      const u = new URL(rawUrl, typeof location !== 'undefined' ? location.href : 'http://127.0.0.1');
      if ((u.pathname === '/boot-video.mp4' || u.pathname === '/wallpaper.mp4' || u.pathname === '/api/video') && u.searchParams.get('path')) {
        return `local-video:${u.origin}:${u.searchParams.get('path')}`;
      }
      return `url:${u.href}`;
    } catch (_) {
      return `url:${String(rawUrl || '')}`;
    }
  }

  function isLoopbackHttpUrl(rawUrl) {
    return typeof rawUrl === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\//i.test(rawUrl.trim());
  }

  function isBlobUrlInDomUse(blobUrl) {
    if (!blobUrl || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
    try {
      const mediaNodes = document.querySelectorAll('video, img, audio');
      for (let i = 0; i < mediaNodes.length; i++) {
        const node = mediaNodes[i];
        if (node && (node.src === blobUrl || node.currentSrc === blobUrl)) return true;
      }
    } catch (_) {}
    return false;
  }

  function evictMediaCacheIfNeeded(cache) {
    while (cache.size >= MAX_BLOB_CACHE_ENTRIES) {
      let oldestKey = null;
      let oldestTime = Infinity;
      for (const [k, entry] of cache.entries()) {
        if (entry && entry.blobUrl && isBlobUrlInDomUse(entry.blobUrl)) continue;
        const ts = entry ? entry.lastUsed : 0;
        if (ts < oldestTime) {
          oldestTime = ts;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const evicted = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (evicted && evicted.blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(evicted.blobUrl); } catch (_) {}
      }
    }
  }

  if (typeof window.__agyResolveBlobMediaUrl !== 'function') {
    window.__agyMediaBlobCache = window.__agyMediaBlobCache || new Map();
    window.__agyResolveBlobMediaUrl = async function resolveBlobMediaUrl(rawUrl, opts = {}) {
      if (!rawUrl || !isLoopbackHttpUrl(rawUrl)) {
        return { url: rawUrl, isBlob: false, cached: false };
      }
      if (typeof fetch !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        return { url: rawUrl, isBlob: false, cached: false };
      }
      const cache = window.__agyMediaBlobCache;
      const key = getMediaCacheKey(rawUrl);

      if (opts.bustCache && cache.has(key)) {
        const prev = cache.get(key);
        cache.delete(key);
        if (prev && prev.blobUrl && !isBlobUrlInDomUse(prev.blobUrl) && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(prev.blobUrl); } catch (_) {}
        }
      }

      const existing = cache.get(key);
      if (existing && !opts.noCache) {
        existing.lastUsed = Date.now();
        if (existing.blobUrl) return { url: existing.blobUrl, isBlob: true, cached: true };
        if (existing.promise) {
          const resolved = await existing.promise;
          return resolved || { url: rawUrl, isBlob: false, cached: false };
        }
      }

      const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : MAX_BLOB_MEDIA_BYTES;

      const fetchAndCreateBlob = async () => {
        try {
          if (maxBytes < MAX_BLOB_MEDIA_BYTES) {
            try {
              const headResp = await fetch(rawUrl, { method: 'HEAD' });
              const headLen = Number(headResp?.headers?.get?.('content-length') || 0);
              if (Number.isFinite(headLen) && headLen > maxBytes) {
                return { url: rawUrl, isBlob: false, cached: false };
              }
            } catch (_) {}
          }
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const resp = await fetch(rawUrl, controller ? { signal: controller.signal } : undefined);
          if (!resp || !resp.ok) return { url: rawUrl, isBlob: false, cached: false };
          const lenHeader = resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get('content-length') : null;
          const contentLen = lenHeader ? Number(lenHeader) : 0;
          if (Number.isFinite(contentLen) && contentLen > maxBytes) {
            try { controller?.abort(); } catch (_) {}
            return { url: rawUrl, isBlob: false, cached: false };
          }
          const blob = await resp.blob();
          if (!blob || !blob.size || blob.size > maxBytes) {
            return { url: rawUrl, isBlob: false, cached: false };
          }
          return { url: URL.createObjectURL(blob), isBlob: true, cached: false, size: blob.size };
        } catch (_) {
          return { url: rawUrl, isBlob: false, cached: false };
        }
      };

      if (opts.noCache) return await fetchAndCreateBlob();

      evictMediaCacheIfNeeded(cache);
      const entry = { blobUrl: '', size: 0, lastUsed: Date.now(), promise: null };
      entry.promise = fetchAndCreateBlob().then((res) => {
        if (res && res.isBlob && res.url) {
          entry.blobUrl = res.url;
          entry.size = res.size || 0;
          entry.lastUsed = Date.now();
          entry.promise = null;
          return { url: res.url, isBlob: true, cached: false };
        }
        if (cache.get(key) === entry) cache.delete(key);
        return res;
      });
      cache.set(key, entry);
      return await entry.promise;
    };
  }

  function getActiveConfig() {
    try {
      return (window.__agySkinBridge && window.__agySkinBridge.getConfig()) || window.__AG_SKIN_CONFIG__ || {};
    } catch (_) {
      return {};
    }
  }

  function getBootConfig() {
    return getActiveConfig().features?.bootAnimationConfig || {};
  }

  function getBootDelaySec() {
    const delay = getBootConfig().autoEnterDelay;
    return Number.isFinite(delay) ? Math.max(0, Math.min(10, Math.round(delay))) : 3;
  }

  // 极速冷启动优先级保障：若主进程已接管开机引导或本会话已播放过，彻底杜绝重复播放 (BUG-024)
  try {
    const activeBootHost = typeof document !== 'undefined' &&
      document.querySelector('#agy-video-boot-host, #agy-custom-code-boot-host, #agy-scene-boot-host');
    const isActiveBootRunning = !!(activeBootHost && activeBootHost.dataset.agyDismissing !== '1');
    if (window.__agyMasterBootHandled || window.__agyHostOverlayActive || sessionStorage.getItem('__agy_booted__')) {
      sessionStorage.setItem('__agy_booted__', 'true');
      if (!isActiveBootRunning) window.__agyBootPlaying = false;
    } else {
      const cfg = getActiveConfig();
      if (cfg.enabled !== false && cfg.features?.themeStyles !== false && cfg.features?.bootAnimation) {
        const activeEl = document.activeElement;
        const hasTypedText = activeEl && (
          ((activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT') && activeEl.value && activeEl.value.trim().length > 0) ||
          ((activeEl.isContentEditable || activeEl.getAttribute?.('contenteditable') === 'true') && activeEl.textContent && activeEl.textContent.trim().length > 0)
        );
        if (!hasTypedText) {
          window.__agyBootPlaying = true;
        } else {
          sessionStorage.setItem('__agy_booted__', 'true');
          window.__agyBootPlaying = false;
        }
      }
    }
  } catch (_) {}

  function pauseWallpaperVideo() {
    const v = document.getElementById('agy-dynamic-video');
    if (v) {
      try { v.dataset.bootPaused = '1'; v.pause(); } catch (_) {}
    }
    const frame = document.getElementById('agy-dynamic-iframe');
    if (frame) {
      try {
        frame.dataset.bootPaused = '1';
        frame.style.transition = 'opacity 0.2s ease';
        frame.style.opacity = '0';
        frame.contentWindow?.postMessage({ type: 'agy-wallpaper-pause' }, '*');
      } catch (_) {}
    }
    const scene = document.getElementById('agy-dynamic-scene');
    if (scene) {
      try {
        scene.style.visibility = 'visible';
        scene.style.opacity = '1';
        window.__agySceneRenderer?.pause?.();
      } catch (_) {}
    }
    const audio = document.getElementById('agy-dynamic-audio');
    if (audio) {
      try { audio.pause(); } catch (_) {}
    }
  }

  function resumeWallpaperVideo() {
    const v = document.getElementById('agy-dynamic-video');
    if (v && v.dataset.bootPaused === '1') {
      delete v.dataset.bootPaused;
      try {
        v.style.transition = 'opacity 0.6s ease';
        v.style.opacity = '1';
        v.play().catch(() => {});
      } catch (_) {}
    }
    const frame = document.getElementById('agy-dynamic-iframe');
    if (frame && frame.dataset.bootPaused === '1') {
      delete frame.dataset.bootPaused;
      try {
        frame.style.visibility = 'visible';
        frame.style.transition = 'opacity 0.6s ease';
        frame.style.opacity = '1';
        frame.contentWindow?.postMessage({ type: 'agy-wallpaper-resume' }, '*');
      } catch (_) {}
    }
    const scene = document.getElementById('agy-dynamic-scene');
    if (scene && scene.dataset.bootPaused === '1') {
      delete scene.dataset.bootPaused;
      try {
        scene.style.visibility = 'visible';
        scene.style.transition = 'opacity 0.6s ease';
        scene.style.opacity = '1';
        window.__agySceneRenderer?.resume?.();
      } catch (_) {}
    }
  }

  let bootTitleBarTimer = null;

  function setBootTitleBarOverlay() {
    if (window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
      window.electronNative.setTitleBarOverlay({
        color: 'rgba(0, 0, 0, 0)',
        symbolColor: '#e8eef7',
        height: 35
      }).catch(() => {});
    }
  }

  function stopBootTitleBarLock() {
    if (bootTitleBarTimer) {
      clearInterval(bootTitleBarTimer);
      bootTitleBarTimer = null;
    }
  }

  function startBootTitleBarLock() {
    stopBootTitleBarLock();
    setBootTitleBarOverlay();
    bootTitleBarTimer = setInterval(() => {
      const isPlaying = !!window.__agyBootPlaying ||
        !!document.getElementById('agy-video-boot-host') ||
        !!document.getElementById('agy-custom-code-boot-host');
      if (!isPlaying) {
        stopBootTitleBarLock();
        return;
      }
      setBootTitleBarOverlay();
    }, 80);
  }

  function restoreTitleBarOverlay() {
    stopBootTitleBarLock();
    if (typeof window.__agySyncTitleBar === 'function') {
      window.__agySyncTitleBar(true);
    }
  }

  function cleanMacAntiFlashAndNotify() {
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
    if (window.__AG_SKIN_PORT__) {
      fetch(`http://127.0.0.1:${window.__AG_SKIN_PORT__}/api/boot-finished`, { method: 'POST' }).catch(() => {});
    }
  }
  window.__agyCleanMacAntiFlash = cleanMacAntiFlashAndNotify;

  function mountHost(el) {
    if (!el) return;
    if (document.body) {
      if (el.parentElement !== document.body) document.body.appendChild(el);
      return;
    }
    if (document.documentElement && !el.parentElement) {
      document.documentElement.appendChild(el);
    }
    const moveObserver = new MutationObserver(() => {
      if (document.body) {
        moveObserver.disconnect();
        if (el.parentElement !== document.body) document.body.appendChild(el);
      }
    });
    try { moveObserver.observe(document.documentElement || document, { childList: true, subtree: true }); } catch (_) {}
    document.addEventListener('DOMContentLoaded', () => {
      try { moveObserver.disconnect(); } catch (_) {}
      if (document.body && el.parentElement !== document.body) document.body.appendChild(el);
    }, { once: true });
  }

  function ensureBootPillStyles() {
    if (document.getElementById('agy-boot-pill-style')) return;
    const st = document.createElement('style');
    st.id = 'agy-boot-pill-style';
    st.textContent = `
      .agy-boot-status-pill {
        position: absolute; bottom: 28px; right: 32px;
        padding: 8px 18px; border-radius: 9999px;
        background: rgba(15, 23, 42, 0.9);
        backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(52, 211, 153, 0.45);
        color: rgba(255, 255, 255, 0.88);
        font-size: 13px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
        display: flex; align-items: center; gap: 10px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
        user-select: none; -webkit-user-select: none; -webkit-app-region: no-drag;
        transition: all 350ms cubic-bezier(0.16, 1, 0.3, 1);
        z-index: 99999; cursor: pointer; pointer-events: auto;
      }
      .agy-boot-status-pill:hover {
        background: rgba(30, 41, 59, 0.98);
        border-color: rgba(52, 211, 153, 0.8);
        transform: translateY(-1px);
        box-shadow: 0 10px 36px rgba(16, 185, 129, 0.25);
      }
      .agy-boot-status-pill.status-loading .spinner {
        width: 14px; height: 14px;
        border: 2px solid rgba(56, 189, 248, 0.25);
        border-top-color: #38bdf8; border-radius: 50%;
        animation: agy-spin 0.8s linear infinite; flex-shrink: 0;
      }
      .agy-boot-status-pill.status-ready { border-color: rgba(52, 211, 153, 0.45); background: rgba(15, 23, 42, 0.9); }
      .agy-boot-status-pill.pill-shake { animation: agy-pill-shake 0.4s ease-in-out; }
      @keyframes agy-pill-shake { 0%, 100% { transform: translateX(0); } 20%, 60% { transform: translateX(-6px); } 40%, 80% { transform: translateX(6px); } }
      @keyframes agy-spin { to { transform: rotate(360deg); } }
      .agy-boot-status-pill .ready-dot {
        width: 8px; height: 8px; border-radius: 50%;
        background: #34d399; box-shadow: 0 0 10px #34d399, 0 0 4px #10b981;
        animation: agy-ready-pulse 2s infinite ease-in-out; flex-shrink: 0;
      }
      .agy-boot-status-pill kbd {
        display: inline-block; padding: 2px 6px; border-radius: 4px;
        background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.25);
        color: #fff; font-family: monospace; font-size: 11px; margin: 0 2px;
      }
      @keyframes agy-ready-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.6; transform: scale(0.85); } }
    `;
    const targetHost = document.head || document.documentElement || document.body;
    if (targetHost) {
      targetHost.appendChild(st);
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        (document.head || document.documentElement || document.body)?.appendChild(st);
      }, { once: true });
    }
  }

  function createBootStatusPill(id, dismissFn) {
    ensureBootPillStyles();
    let pill = document.getElementById(id);
    if (!pill) {
      pill = document.createElement('div');
      pill.id = id;
      pill.className = 'agy-boot-status-pill';
      if (typeof dismissFn === 'function') {
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          dismissFn(e);
        });
      }
    }
    return pill;
  }

  function checkIsSceneWallpaper() {
    const cfg = getActiveConfig();
    if (cfg.enabled === false || cfg.features?.themeStyles === false) return false;
    const dw = cfg.features?.dynamicWallpaper || {};
    if (!dw.enabled) return false;
    return dw.sourceType === 'scene' || (!!dw.wallpaperDir && dw.sourceType !== 'video' && dw.sourceType !== 'web');
  }

  function hasActiveWallpaperBackdrop() {
    const cfg = getActiveConfig();
    if (typeof window.__agyIsWallpaperSkinActive === 'function') return window.__agyIsWallpaperSkinActive(cfg);
    if (cfg.enabled === false || cfg.features?.themeStyles === false) return false;
    const dw = cfg.features?.dynamicWallpaper || {};
    if (dw.enabled !== true) return false;
    const st = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
    return st === 'video' ? !!(dw.videoPath && String(dw.videoPath).trim()) : !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
  }

  function isSceneVisualReady(startTime) {
    const sceneCanvas = document.querySelector('#agy-dynamic-scene canvas.agy-scene-live');
    const scenePoster = document.querySelector('#agy-dynamic-scene img.agy-scene-poster');
    const hasVisual = (window.__agySceneFirstFrameReady === true && !!sceneCanvas) ||
      (scenePoster && scenePoster.complete && scenePoster.naturalWidth > 0) ||
      window.__agySceneDynamicFailed === true;
    return hasVisual || (Date.now() - startTime > 3500);
  }

  function setupBootDismissScheduler(host, hintEl, delaySec, dismissFn) {
    if (delaySec === 0) {
      if (hintEl) {
        hintEl.innerHTML = '<span class="ready-dot"></span><span class="status-text">就绪 · 按 <kbd>ESC</kbd> 或点击画面进入工作区</span>';
        hintEl.style.transition = 'opacity 1s ease';
        setTimeout(() => { try { hintEl.style.opacity = '0.45'; } catch (_) {} }, 5000);
        host.addEventListener('mousemove', () => { try { hintEl.style.opacity = '1'; } catch (_) {} });
      }
      return null;
    }
    if (hintEl) {
      hintEl.innerHTML = '<span class="ready-dot"></span><span class="status-text">就绪 · 按 <kbd>ESC</kbd> 或点击跳过</span>';
    }
    return setTimeout(dismissFn, Math.max(500, delaySec * 1000));
  }

  function createEmptyBootCard(icon, title, message, delaySec) {
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);padding:28px 36px;background:rgba(15,23,42,0.95);border:1px solid rgba(56,189,248,0.3);border-radius:12px;color:#f8fafc;font-family:sans-serif;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.8);z-index:99999;';
    box.innerHTML = `
      <div style="font-size:28px;margin-bottom:12px;">${icon}</div>
      <div style="font-size:16px;font-weight:600;color:#38bdf8;margin-bottom:8px;">${title}</div>
      <div style="font-size:13px;opacity:0.8;line-height:1.6;max-width:380px;">${message}</div>
      <div style="font-size:12px;opacity:0.5;margin-top:16px;">${delaySec === 0 ? '按 ESC 或点击画面退出' : `按 ESC 或点击任意位置跳过 (${delaySec}秒后自动进入)`}</div>
    `;
    return box;
  }

  /**
   * Shared lifecycle controller for Video & Custom Code boot overlays.
   */
  function createBootOverlayStage({
    hostId,
    hintId,
    hostStyle,
    reuseExistingHost = false,
    allowSpaceEnterSkip = false,
    isContentReady = () => true,
    onBeforePrewarm = null,
    onCleanupAfterFade = null,
    onClickFilter = null
  }) {
    window.__agyBootPlaying = true;
    pauseWallpaperVideo();
    startBootTitleBarLock();

    const delaySec = getBootDelaySec();
    let host = reuseExistingHost ? document.getElementById(hostId) : null;
    if (!host) {
      host = document.createElement('div');
      host.id = hostId;
      host.style.cssText = hostStyle;
    }
    mountHost(host);
    sessionStorage.setItem('__agy_booted__', 'true');

    const startTime = Date.now();
    let cleaned = false;
    let autoTimer = null;
    let readyCheckTimer = null;
    let isHostReady = false;
    let pendingDismiss = false;
    let forceBypass = false;
    let dismissScheduled = false;

    function canSafelyDismiss() {
      if (forceBypass) return true;
      if (!isContentReady(startTime)) return false;
      if (!checkIsSceneWallpaper()) return isHostReady;
      return isHostReady && isSceneVisualReady(startTime);
    }

    function updateLoadingHint() {
      if (!hint || cleaned) return;
      hint.className = 'agy-boot-status-pill status-loading';
      if (hint.dataset.shaking) return;
      const isScene = checkIsSceneWallpaper();
      const hasWall = hasActiveWallpaperBackdrop();
      hint.innerHTML = `<div class="spinner"></div><span class="status-text">${
        isScene ? '🎬 正在装配 4K 场景着色器与动态图层...' : (hasWall ? '正在载入主界面与动态壁纸...' : '正在载入主界面...')
      }</span>`;
    }

    function dismiss() {
      if (cleaned) return;
      if (!canSafelyDismiss()) {
        pendingDismiss = true;
        updateLoadingHint();
        return;
      }
      cleaned = true;
      if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
      if (readyCheckTimer) { clearInterval(readyCheckTimer); readyCheckTimer = null; }
      host.dataset.agyDismissing = '1';
      window.__agyBootPlaying = false;
      cleanMacAntiFlashAndNotify();
      restoreTitleBarOverlay();
      window.removeEventListener('keydown', onKeyDown, true);

      if (typeof window.__agyResumeBootWallpaper === 'function') {
        try { window.__agyResumeBootWallpaper(); } catch (_) {}
      } else {
        resumeWallpaperVideo();
      }

      host.style.transition = 'opacity 500ms cubic-bezier(0.25, 1, 0.5, 1), transform 500ms cubic-bezier(0.25, 1, 0.5, 1)';
      host.style.opacity = '0';
      host.style.transform = 'scale(1.02) translateZ(0)';

      setTimeout(() => {
        if (typeof onCleanupAfterFade === 'function') {
          try { onCleanupAfterFade(); } catch (_) {}
        }
        try { host.remove(); } catch (_) {}
        restoreTitleBarOverlay();
      }, 520);
    }

    function forceDismiss(e) {
      if (e) {
        try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
      }
      forceBypass = true;
      isHostReady = true;
      dismiss();
    }

    function onDismissScheduled() {
      if (canSafelyDismiss()) dismiss();
      else {
        pendingDismiss = true;
        updateLoadingHint();
      }
    }

    function onKeyDown(e) {
      const isEsc = e.key === 'Escape' || e.code === 'Escape';
      const isSkipKey = allowSpaceEnterSkip && delaySec !== 0 && (e.key === ' ' || e.key === 'Enter');
      if (isEsc || isSkipKey) forceDismiss(e);
    }

    window.addEventListener('keydown', onKeyDown, true);
    host.addEventListener('click', (e) => {
      if (typeof onClickFilter === 'function' && !onClickFilter(e, host, hint, startTime)) return;
      forceDismiss(e);
    });

    const hint = createBootStatusPill(hintId, forceDismiss);
    hint.className = 'agy-boot-status-pill status-loading';
    hint.innerHTML = '<div class="spinner"></div><span class="status-text">系统启动中...</span>';
    host.appendChild(hint);

    function maybeStartDismissScheduler() {
      if (dismissScheduled || cleaned || !isHostReady || !canSafelyDismiss()) return;
      dismissScheduled = true;
      hint.className = 'agy-boot-status-pill status-ready';
      autoTimer = setupBootDismissScheduler(host, hint, delaySec, onDismissScheduled);
    }

    function markHostReady() {
      if (isHostReady) return;
      isHostReady = true;
      if (!canSafelyDismiss()) updateLoadingHint();
      else maybeStartDismissScheduler();
      if (typeof onBeforePrewarm === 'function') onBeforePrewarm();
    }

    readyCheckTimer = setInterval(() => {
      if (cleaned) {
        if (readyCheckTimer) { clearInterval(readyCheckTimer); readyCheckTimer = null; }
        return;
      }
      if (!isHostReady && typeof window.__agyIsHostTrulyReady === 'function' && window.__agyIsHostTrulyReady()) {
        markHostReady();
      }
      if (isHostReady) {
        if (canSafelyDismiss()) {
          maybeStartDismissScheduler();
          if (pendingDismiss) dismiss();
        } else {
          updateLoadingHint();
        }
      }
    }, 60);

    setTimeout(markHostReady, 2500);

    return {
      host,
      hint,
      delaySec,
      isCleaned: () => cleaned,
      isHostReady: () => isHostReady,
      canSafelyDismiss,
      maybeStartDismissScheduler,
      updateLoadingHint,
      markPendingDismiss: () => { pendingDismiss = true; updateLoadingHint(); },
      scheduleEmptyDismiss: () => {
        autoTimer = setupBootDismissScheduler(host, hint, delaySec, () => forceDismiss());
      },
      dismiss,
      forceDismiss
    };
  }

  function startVideoBoot(videoSrc, isManualPreview = false) {
    if (!isManualPreview && (window.__agyMasterBootHandled || window.__agyHostOverlayActive || sessionStorage.getItem('__agy_booted__'))) {
      console.log('[Boot Animation] Suppressed duplicate video boot (handled by master).');
      return;
    }
    const existingHost = document.getElementById('agy-video-boot-host');
    if (existingHost && existingHost.querySelector('video')) return;

    let video = null;
    let videoErrorFailed = false;
    let videoFrameReady = !videoSrc;
    let bootWallpaperPrewarmed = false;

    const stage = createBootOverlayStage({
      hostId: 'agy-video-boot-host',
      hintId: 'agy-video-boot-hint',
      hostStyle: 'position:fixed;inset:0;z-index:2147483647;width:100vw;height:100vh;background:#000;display:flex;align-items:center;justify-content:center;overflow:hidden;transition:opacity 400ms ease;',
      reuseExistingHost: true,
      allowSpaceEnterSkip: true,
      isContentReady: (startTime) => {
        if (videoErrorFailed) return true;
        if (videoSrc && !videoFrameReady && Date.now() - startTime <= 5000) return false;
        return true;
      },
      onBeforePrewarm: () => maybePrewarmWallpaper(),
      onClickFilter: (_e, _host, _hint, startTime) => (Date.now() - startTime >= 300),
      onCleanupAfterFade: () => {
        if (video) {
          try { video.pause(); video.removeAttribute('src'); video.load(); } catch (_) {}
        }
      }
    });

    function maybePrewarmWallpaper() {
      if (bootWallpaperPrewarmed || stage.isCleaned() || !stage.isHostReady()) return;
      if (video && !videoErrorFailed && video.readyState < 2) return;
      bootWallpaperPrewarmed = true;
      if (typeof window.__agyPrewarmBootWallpaper === 'function') {
        try { window.__agyPrewarmBootWallpaper({ pausePlayback: stage.delaySec === 0 }); } catch (_) {}
      }
    }

    function markVideoFrameReady() {
      if (videoFrameReady) return;
      videoFrameReady = true;
      stage.maybeStartDismissScheduler();
      maybePrewarmWallpaper();
    }

    setTimeout(() => {
      if (!stage.isCleaned() && !videoFrameReady) {
        videoFrameReady = true;
        stage.maybeStartDismissScheduler();
      }
    }, 5000);

    if (!videoSrc) {
      stage.host.appendChild(createEmptyBootCard(
        '🎬',
        '开机短视频：未载入视频素材',
        '请在「Antigravity Skin 面板 -> 开机动画」中点击“载入新视频”，导入您的专属视频素材。',
        stage.delaySec
      ));
      stage.scheduleEmptyDismiss();
      return;
    }

    const bootCfg = getBootConfig();
    const b = Number.isFinite(bootCfg.brightness) ? bootCfg.brightness : 1.0;
    const c = Number.isFinite(bootCfg.contrast) ? bootCfg.contrast : 1.0;
    const fit = bootCfg.fit || 'cover';
    const pos = bootCfg.fitPosition || 'center';

    video = document.createElement('video');
    video.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};object-position:${pos};filter:brightness(${b}) contrast(${c});pointer-events:none;`;
    video.autoplay = true;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.loop = (stage.delaySec === 0);
    if (stage.delaySec === 0) video.setAttribute('loop', '');
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('preload', 'auto');
    if (video.dataset) video.dataset.agyLogicalSrc = videoSrc;
    stage.host.prepend(video);

    const safePlayBootVideo = () => {
      if (!video) return;
      video.muted = true;
      video.defaultMuted = true;
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(err => {
          console.warn('[Boot Video] Playback blocked, retrying in rAF:', err);
          requestAnimationFrame(() => {
            if (video && video.paused) {
              video.muted = true;
              video.defaultMuted = true;
              video.play().catch(() => {
                videoErrorFailed = true;
                setTimeout(() => stage.forceDismiss(), 300);
              });
            }
          });
        });
      }
    };

    const canUseBlobLoader = isLoopbackHttpUrl(videoSrc) &&
      typeof fetch === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function' &&
      typeof window.__agyResolveBlobMediaUrl === 'function';

    if (canUseBlobLoader) {
      window.__agyResolveBlobMediaUrl(videoSrc).then((resolved) => {
        if (stage.isCleaned() || !video) return;
        video.src = (resolved && resolved.url) ? resolved.url : videoSrc;
        try { video.load(); } catch (_) {}
        if (video.readyState >= 2) {
          markVideoFrameReady();
          safePlayBootVideo();
        }
      }).catch(() => {
        if (stage.isCleaned() || !video) return;
        video.src = videoSrc;
        try { video.load(); } catch (_) {}
      });
    } else {
      video.src = videoSrc;
      try { video.load(); } catch (_) {}
    }

    video.addEventListener('ended', () => {
      if (stage.delaySec === 0) {
        try { video.currentTime = 0; video.play().catch(() => {}); } catch (_) {}
        return;
      }
      if (stage.canSafelyDismiss()) stage.dismiss();
      else stage.markPendingDismiss();
    });

    let preloadedWallpaper = false;
    video.addEventListener('loadeddata', () => { markVideoFrameReady(); maybePrewarmWallpaper(); }, { once: true });
    video.addEventListener('playing', () => { markVideoFrameReady(); maybePrewarmWallpaper(); }, { once: true });
    video.addEventListener('timeupdate', () => {
      if (!videoFrameReady && video.readyState >= 2) markVideoFrameReady();
      if (!bootWallpaperPrewarmed) maybePrewarmWallpaper();
      if (stage.isCleaned() || !video.duration || !isFinite(video.duration) || preloadedWallpaper) return;
      if (stage.delaySec > 0 && video.duration - video.currentTime <= 0.45) {
        preloadedWallpaper = true;
        if (typeof window.__agyPrewarmBootWallpaper === 'function') {
          try { window.__agyPrewarmBootWallpaper({ pausePlayback: false }); } catch (_) {}
        }
      }
    });
    video.addEventListener('loadedmetadata', safePlayBootVideo, { once: true });
    video.addEventListener('canplay', () => { markVideoFrameReady(); safePlayBootVideo(); }, { once: true });
    video.addEventListener('error', (e) => {
      if (video && video.dataset && video.dataset.agyBlobRetried !== '1' && String(video.src || '').startsWith('blob:') && videoSrc) {
        video.dataset.agyBlobRetried = '1';
        video.src = videoSrc;
        try { video.load(); } catch (_) {}
        return;
      }
      console.warn('[Boot Video] Video element error:', e, video.error);
      videoErrorFailed = true;
      setTimeout(() => stage.forceDismiss(), 200);
    });

    if (video.readyState >= 2) {
      markVideoFrameReady();
      safePlayBootVideo();
    }
  }

  async function startCustomCodeBoot(scriptPath, isManualPreview = false) {
    if (!isManualPreview && (window.__agyMasterBootHandled || sessionStorage.getItem('__agy_booted__'))) {
      console.log('[Boot Animation] Suppressed duplicate code boot (handled by master).');
      return;
    }
    if (document.getElementById('agy-custom-code-boot-host')) return;

    let customCleanup = null;
    const stage = createBootOverlayStage({
      hostId: 'agy-custom-code-boot-host',
      hintId: 'agy-custom-boot-hint',
      hostStyle: 'position:fixed;inset:0;z-index:2147483647;width:100vw;height:100vh;background:#000;overflow:hidden;transition:opacity 400ms ease;',
      onClickFilter: (e, host, hint) => (e.target === host || e.target === hint),
      onCleanupAfterFade: () => {
        if (typeof customCleanup === 'function') customCleanup();
      }
    });

    if (!scriptPath) {
      stage.host.appendChild(createEmptyBootCard(
        '🎨',
        '开机引导动效：未配置脚本',
        '请在「Antigravity Skin 面板 -> 开机动画」中配置本地 JS 脚本路径，自定义您的专属开屏效果。',
        stage.delaySec
      ));
      stage.scheduleEmptyDismiss();
      return;
    }

    try {
      const API_BASE = `http://127.0.0.1:${window.__AG_SKIN_PORT__ || 59288}`;
      const url = (scriptPath.startsWith('http://') || scriptPath.startsWith('https://'))
        ? scriptPath
        : `${API_BASE}/api/script?path=${encodeURIComponent(scriptPath)}&t=${Date.now()}`;

      const res = await fetch(url);
      if (!res.ok) throw new Error(`无法读取动效脚本 (${res.status}): ${await res.text()}`);
      const code = await res.text();

      const execFn = new Function('container', 'close', 'exports', code);
      const exportsObj = {};
      const ret = execFn(stage.host, () => stage.dismiss(), exportsObj);
      if (typeof ret === 'function') {
        customCleanup = ret;
      } else if (exportsObj.cleanup && typeof exportsObj.cleanup === 'function') {
        customCleanup = exportsObj.cleanup;
      } else if (typeof window.__customBootAnimation === 'function') {
        const cleanupFn = window.__customBootAnimation(stage.host, () => stage.dismiss());
        if (typeof cleanupFn === 'function') customCleanup = cleanupFn;
      }
    } catch (err) {
      console.error('[Boot Animation] Custom code execution error:', err);
      const errBox = document.createElement('div');
      errBox.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);padding:24px 32px;background:rgba(20,10,10,0.92);border:1px solid #ef4444;border-radius:12px;color:#fca5a5;font-family:monospace;max-width:80vw;box-shadow:0 20px 40px rgba(0,0,0,0.85);z-index:999999;';
      errBox.innerHTML = `
        <div style="font-size:16px;font-weight:bold;margin-bottom:12px;color:#f87171;display:flex;align-items:center;gap:8px;">❌ 自定义动效代码加载或执行失败</div>
        <div style="font-size:12px;opacity:0.9;white-space:pre-wrap;word-break:break-all;">${err.message}</div>
        <div style="font-size:11px;opacity:0.6;margin-top:16px;">按 ESC 或点击任意处退出</div>
      `;
      stage.host.appendChild(errBox);
      stage.host.onclick = () => stage.forceDismiss();
    }
  }

  window.__triggerVideoBoot = startVideoBoot;
  window.__triggerCustomCodeBoot = startCustomCodeBoot;
  window.__agyStartBootTitleBarLock = startBootTitleBarLock;
  window.__agyStopBootTitleBarLock = stopBootTitleBarLock;

  window.__triggerBootAnimation = function(customType, customPath, customCodePath, _customDir, isManualPreview = false) {
    const config = getActiveConfig();
    if (!isManualPreview) {
      if (config.enabled === false || config.features?.themeStyles === false || !config.features?.bootAnimation) {
        window.__agyBootPlaying = false;
        cleanMacAntiFlashAndNotify();
        restoreTitleBarOverlay();
        return;
      }
      if (window.__agyMasterBootHandled || window.__agyHostOverlayActive || sessionStorage.getItem('__agy_booted__')) {
        console.log('[Boot Animation] Suppressed duplicate __triggerBootAnimation (handled by master).');
        return;
      }
    }
    window.__agyBootPlaying = true;
    const bootCfg = config.features?.bootAnimationConfig || {};
    const type = customType || bootCfg.type || 'video';
    const videoPath = customPath !== undefined ? customPath : (bootCfg.videoPath || '');
    const codePath = (customCodePath !== undefined && customCodePath !== '') ? customCodePath : (bootCfg.customCodePath || 'assets/scripts/default-boot.js');
    const API_BASE = `http://127.0.0.1:${window.__AG_SKIN_PORT__ || 59288}`;

    const resolveVideoBootSrc = (p) => {
      if (!p) return '';
      return (p.startsWith('http://') || p.startsWith('https://')) ? p : `${API_BASE}/boot-video.mp4?path=${encodeURIComponent(p)}`;
    };

    if (type === 'video') {
      startVideoBoot(resolveVideoBootSrc(videoPath), isManualPreview);
      return;
    }
    if (type === 'scene') {
      if (videoPath) startVideoBoot(resolveVideoBootSrc(videoPath), isManualPreview);
      return;
    }
    startCustomCodeBoot(codePath, isManualPreview);
  };
})();
