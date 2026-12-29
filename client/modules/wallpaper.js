/**
 * wallpaper.js - Antigravity Dynamic Video Wallpaper & Glassmorphism Engine
 */


// 0. 同步并持久锁定 Windows 原生窗口控制按钮（WCO）配色
//
// 规范（BUG-022）：
// 底色强制保持纯透明 'rgba(0, 0, 0, 0)'，与底层壁纸和毛玻璃完美融合，绝不出现矩形实心贴纸色块。
// 图标本身线条颜色自适应：深色壁纸顶部使用明亮浅色符号（#e8eef7），浅色壁纸顶部使用高对比度深色符号（#1c2430）。
function agyTitleBarTone() {
  const html = document.documentElement;
  const hasMeasure = html && html.dataset.agyHasMeasure === 'true';
  const top = html ? parseFloat(html.dataset.agyTopLum || '') : NaN;
  const all = html ? parseFloat(html.dataset.agyWallpaperLum || '') : NaN;
  const lum = isNaN(top) ? all : top;

  const nativeDark = typeof window !== 'undefined' && typeof window.__agyNativeThemeIsDark === 'function'
    ? window.__agyNativeThemeIsDark()
    : ((document.body && (
        document.body.classList.contains('dark') ||
        document.body.classList.contains('theme-dark')
      )) || (html && html.classList.contains('dark')));

  // 严格区分两类场景：
  // 1. 无测量数据（纯色/无壁纸/视频未采样等）：严格遵循原生深浅色，浅色模式强制输出深黑符号色，杜绝白字压白底隐形
  // 2. 有测量数据（壁纸真实采样完成）：顶部偏黑时（lum < 0.28）用浅白 #e8eef7；顶部偏亮时用高对比度深黑 #1c2430
  let isDark;
  if (hasMeasure && !isNaN(lum)) {
    isDark = lum < 0.28;
  } else {
    isDark = !!nativeDark;
  }

  return isDark
    ? { color: 'rgba(0, 0, 0, 0)', symbolColor: '#e8eef7' }
    : { color: 'rgba(0, 0, 0, 0)', symbolColor: '#1c2430' };
}

function hasValidWallpaperSource(dw) {
  if (!dw || typeof dw !== 'object') return false;
  const sourceType = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
  if (sourceType === 'video') {
    return !!(dw.videoPath && String(dw.videoPath).trim());
  }
  return !!(dw.wallpaperDir && String(dw.wallpaperDir).trim());
}

function isWallpaperSkinActive(cfg) {
  if (typeof window !== 'undefined' && typeof window.__agyIsWallpaperSkinActive === 'function') {
    return window.__agyIsWallpaperSkinActive(cfg);
  }
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  if (f.themeStyles === false) return false;
  const dw = f.dynamicWallpaper || {};
  return dw.enabled === true && hasValidWallpaperSource(dw);
}

function isBootActiveEffective(cfg) {
  if (typeof window !== 'undefined' && typeof window.__agyIsBootActiveEffective === 'function') {
    return window.__agyIsBootActiveEffective(cfg);
  }
  if (!cfg || cfg.enabled === false) return false;
  const f = cfg.features || {};
  return f.themeStyles !== false && f.bootAnimation === true;
}

function resolveNativeTitleBarColors() {
  const isDark = typeof window !== 'undefined' && typeof window.__agyNativeThemeIsDark === 'function'
    ? window.__agyNativeThemeIsDark()
    : ((document.body && (
        document.body.classList.contains('dark') ||
        document.body.classList.contains('theme-dark') ||
        document.body.classList.contains('vscode-dark')
      )) || (document.documentElement && (
        document.documentElement.classList.contains('dark') ||
        document.documentElement.classList.contains('theme-dark') ||
        document.documentElement.classList.contains('vscode-dark')
      )));

  let color = isDark ? '#131313' : '#FFFFFF';
  try {
    const csRoot = document.documentElement ? getComputedStyle(document.documentElement) : null;
    const sidebarVar = (csRoot && typeof csRoot.getPropertyValue === 'function')
      ? (csRoot.getPropertyValue('--sidebar') || '').trim()
      : '';
    if (sidebarVar && /^#[0-9a-f]{3,8}$|^rgba?\(/i.test(sidebarVar) && !/rgba?\([^)]*,\s*0(?:\.0+)?\s*\)/i.test(sidebarVar)) {
      color = sidebarVar;
    } else if (document.body) {
      const bodyBg = (getComputedStyle(document.body).backgroundColor || '').trim();
      if (bodyBg && bodyBg !== 'transparent' && !/rgba?\([^)]*,\s*0(?:\.0+)?\s*\)/i.test(bodyBg)) {
        color = bodyBg;
      }
    }
  } catch (_) {}

  const symbolColor = isDark ? '#FAFAFA' : '#334155';
  return { color, symbolColor };
}

function syncTitleBarOverlay(force = false) {
  if (typeof window !== 'undefined' && window.electronNative && typeof window.electronNative.setTitleBarOverlay === 'function') {
    const cfg = (window.__agySkinBridge && window.__agySkinBridge.getConfig()) || window.__AG_SKIN_CONFIG__ || {};
    const isBootPlaying = isBootActiveEffective(cfg) && (
      !!window.__agyBootPlaying ||
      !!document.getElementById('agy-video-boot-host') ||
      !!document.getElementById('agy-custom-code-boot-host') ||
      !!document.getElementById('agy-scene-boot-host')
    );
    const isWallActive = isWallpaperSkinActive(cfg);

    // 未启用壁纸皮肤且非开屏动画播放中时，恢复官方原生实色标题栏
    if (!isBootPlaying && !isWallActive) {
      const { color, symbolColor } = resolveNativeTitleBarColors();
      const cacheKey = `native__${color}__${symbolColor}`;
      if (!force && window.__agyLastTitleBarKey === cacheKey) return;
      window.__agyLastTitleBarKey = cacheKey;

      window.electronNative.setTitleBarOverlay({
        color,
        symbolColor,
        height: 35
      }).catch(() => {});
      return;
    }

    // 核心规范：开机动效期间与大屏幕壁纸一律保持纯透明底色，
    // 图标线条颜色跟随壁纸顶部明暗动态切换（绝不使用实心色块遮挡壁纸）
    // 开机阶段幕布为纯黑，按钮区纯透明自然透过黑幕；开机结束后跟随壁纸顶部明暗自适应图标色
    const tone = isBootPlaying
      ? { color: 'rgba(0, 0, 0, 0)', symbolColor: '#e8eef7' }
      : agyTitleBarTone();

    const color = tone.color;
    const symbolColor = tone.symbolColor;

    const cacheKey = `tone__${color}__${symbolColor}`;
    // 关键修复：在 force 强制模式或开机动画播放中，绝不被缓存阻断！彻底压制宿主在 0~8 秒内异步覆盖的白色背景！
    if (!force && !isBootPlaying && window.__agyLastTitleBarKey === cacheKey) return;
    window.__agyLastTitleBarKey = cacheKey;

    window.electronNative.setTitleBarOverlay({
      color,
      symbolColor,
      height: 35
    }).catch(() => {});
  }
}

window.__agySyncTitleBar = syncTitleBarOverlay;

// 启动阶段多梯队保活执行（彻底压制宿主冷启动 0~8 秒内的延迟主题初始化，且防重复注入叠加监听）
if (typeof window !== 'undefined' && !window.__agyTitleBarSyncBound) {
  window.__agyTitleBarSyncBound = true;
  syncTitleBarOverlay(true);
  [50, 100, 200, 300, 500, 800, 1200, 1800, 2500, 3500, 5000, 7500].forEach(delay => {
    setTimeout(() => syncTitleBarOverlay(true), delay);
  });
  window.addEventListener('focus', () => syncTitleBarOverlay(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncTitleBarOverlay(true);
  });

  // 监听 body 和 html 的 class 与 style 变动（宿主切换深浅色主题、更新 --sidebar 变量），多梯队强力同步
  if (typeof MutationObserver !== 'undefined') {
    const triggerThemeSync = () => {
      syncTitleBarOverlay(true);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          syncTitleBarOverlay(true);
          requestAnimationFrame(() => syncTitleBarOverlay(true));
        });
      }
      setTimeout(() => syncTitleBarOverlay(true), 40);
      setTimeout(() => syncTitleBarOverlay(true), 120);
      setTimeout(() => syncTitleBarOverlay(true), 280);
    };

    const themeObs = new MutationObserver(() => {
      triggerThemeSync();
    });
    const observeEl = (el) => {
      if (el) themeObs.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
    };
    observeEl(document.body);
    observeEl(document.documentElement);
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => {
        observeEl(document.body);
      }, { once: true });
    }

    // 监听系统级深浅色媒体查询变化
    if (window.matchMedia) {
      try {
        const mql = window.matchMedia('(prefers-color-scheme: dark)');
        if (mql.addEventListener) {
          mql.addEventListener('change', triggerThemeSync);
        } else if (mql.addListener) {
          mql.addListener(triggerThemeSync);
        }
      } catch (_) {}
    }
  }
}

export function initWallpaper(options = {}) {
  let isDestroyed = false;
  let {
    videoUrl = 'http://127.0.0.1:59288/wallpaper.mp4',
    brightness = 0.85,
    contrast = 1.05,
    glassThemeCss = '',
    enableVideo = true,
    // —— 多形态壁纸适配（阶段三）——
    sourceType = 'video',      // 'video' | 'web' | 'scene'
    wallpaperDir = '',         // 外部壁纸绝对目录（零拷贝）
    previewFile = '',
    entryFile = '',
    webUrl = '',               // 网页壁纸入口（Sidecar web-proxy 绝对 URL）
    audioUrl = '',             // 场景壁纸内嵌氛围音
    audioEnabled = false,
    // —— 阶段五：铺满策略（cover / auto / blur / contain / fill）——
    // 默认使用 cover 铺满裁切
    fit = 'cover',
    fitPosition = 'center',
    // —— 阶段八：解耦渲染模式与精细性能项 ——
    fps = 60,
    renderDpr = 1.0,
    sceneRenderer = 'dynamic', // 'dynamic' 实时WebGL2 | 'static' 静态海报
    sceneScripts = true,       // 默认激活 Scene 脚本引擎，注入本地系统时钟与归一化日进度
    wallpaperId = '',
    wallpaperUserProperties = {},
    wallpaperInteraction = {}
  } = options;

  let interactionConfig = {
    enabled: true,
    modifierKey: 'alt',
    showHud: true,
    enableWheel: true,
    ...(typeof wallpaperInteraction === 'object' && wallpaperInteraction ? wallpaperInteraction : {})
  };

  const API_BASE = `http://127.0.0.1:${window.__AG_SKIN_PORT__ || 59288}`;

  // 场景渲染实例单例句柄提前声明（供事件网桥安全闭包访问，无 TDZ 风险）
  let sceneRendererInstance = null;
  let sceneRendererDir = '';
  let sceneRendererAppliedDpr = null;
  let sceneRendererMounting = false;
  let sceneRendererModule = null; // 全局包加载缓存（window.WebWallGL）
  let sceneRendererLoadSeq = 0;   // 换壁纸竞态守卫

  // WebWallGL 的 renderDpr 是画布绝对 DPR，而非相对系统缩放的倍数。
  // 将用户设置的采样比例乘以宿主 devicePixelRatio，才能在 Retina / HiDPI 屏上以原生清晰度渲染。
  function resolveTargetRenderDpr(scale) {
    const userScale = Number.isFinite(scale) ? scale : 1.0;
    const clampedScale = Math.min(Math.max(userScale, 0.5), 2.0);
    const hostDpr = (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0)
      ? window.devicePixelRatio
      : 1;
    return Math.min(clampedScale * hostDpr, 3.0);
  }

  function syncSceneDprAndCanvas(inst, targetDpr, boxEl) {
    if (!inst) return;
    const appliedDpr = Number.isFinite(inst.__agyAppliedDpr)
      ? inst.__agyAppliedDpr
      : sceneRendererAppliedDpr;
    if (appliedDpr !== targetDpr) {
      inst.setRenderDpr(targetDpr);
      sceneRendererAppliedDpr = targetDpr;
      inst.__agyAppliedDpr = targetDpr;
    }
    const container = boxEl || (typeof document !== 'undefined' ? document.getElementById('agy-dynamic-scene') : null);
    const c = inst.canvas || (container ? container.querySelector('canvas') : null);
    if (c) {
      c.classList.add('agy-scene-canvas');
      c.classList.add('agy-scene-live');
    }
    applySceneGeometry();
  }

  // 1. 设置滤镜变量（安全容错防早期 null）
  function applyFilterVars() {
    if (isDestroyed) return;
    if (document.documentElement && document.documentElement.style) {
      document.documentElement.style.setProperty('--agy-bg-brightness', String(brightness));
      document.documentElement.style.setProperty('--agy-bg-contrast', String(contrast));
    }
  }
  applyFilterVars();

  const pendingDomRehomes = [];
  let domRehomeBound = false;

  function ensureStyleOrderAfterHeadSiblings(styleEl) {
    if (!styleEl || typeof document === 'undefined' || !document.head || styleEl.parentElement !== document.head) return;
    const headChildren = Array.from(document.head.children || []);
    const idx = headChildren.indexOf(styleEl);
    if (idx < 0) return;
    const shadowed = headChildren.slice(idx + 1).some((node) => {
      const tag = String(node?.tagName || '').toUpperCase();
      if (tag !== 'STYLE' && tag !== 'LINK') return false;
      const nid = String(node?.id || '');
      return !nid.startsWith('agy-') || nid === 'agy-scene-style' || nid === 'agy-macos-anti-flash';
    });
    if (shadowed) {
      if (typeof styleEl.remove === 'function') {
        try { styleEl.remove(); } catch (_) {}
      }
      document.head.appendChild(styleEl);
    }
  }

  function flushDomRehomes() {
    for (let i = 0; i < pendingDomRehomes.length; ) {
      if (pendingDomRehomes[i]()) {
        pendingDomRehomes.splice(i, 1);
      } else {
        i++;
      }
    }
    const glassStyleEl = typeof document !== 'undefined' ? document.getElementById('agy-dynamic-wallpaper-style') : null;
    if (glassStyleEl) ensureStyleOrderAfterHeadSiblings(glassStyleEl);
  }

  // document_start 早期执行时 document.head / document.body 可能尚未构建：先挂在 documentElement 防白屏，等 head/body 就绪后自动迁入正确容器与层叠末位
  function mountIntoTarget(el, getTarget, getFallback, mode = 'append') {
    if (isDestroyed || !el) return;
    const place = () => {
      if (isDestroyed || !el) return true;
      const preferred = getTarget();
      if (preferred) {
        if (el.parentElement !== preferred) {
          if (el.parentElement && typeof el.remove === 'function') {
            try { el.remove(); } catch (_) {}
          }
          if (mode === 'prepend' && typeof preferred.prepend === 'function') {
            preferred.prepend(el);
          } else {
            preferred.appendChild(el);
          }
        }
        return true;
      }
      const fallback = typeof getFallback === 'function' ? getFallback() : null;
      if (fallback && el.parentElement !== fallback) {
        if (mode === 'prepend' && typeof fallback.prepend === 'function') {
          fallback.prepend(el);
        } else {
          fallback.appendChild(el);
        }
      }
      return false;
    };
    if (!place() && !pendingDomRehomes.some(fn => fn._el === el)) {
      place._el = el;
      pendingDomRehomes.push(place);
      if (!domRehomeBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        domRehomeBound = true;
        document.addEventListener('DOMContentLoaded', () => {
          domRehomeBound = false;
          flushDomRehomes();
        }, { once: true });
      }
    }
  }

  // 1.5 确保全局默认背景底板存在（无素材时呈现优雅纯白底/深色底，杜绝透出全黑）
  function ensureBackdrop() {
    if (isDestroyed) return null;
    let backdropEl = document.getElementById('agy-wallpaper-backdrop');
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.id = 'agy-wallpaper-backdrop';
    }
    mountIntoTarget(backdropEl, () => document.body, () => document.documentElement, 'prepend');
    return backdropEl;
  }

  // 2. 注入全局毛玻璃样式
  function ensureStyle() {
    if (isDestroyed) return;
    applyFilterVars();
    ensureBackdrop();
    const cssToUse = glassThemeCss || window.__AG_SKIN_GLASS_CSS__ || '';
    if (!cssToUse) return;
    let styleEl = document.getElementById('agy-dynamic-wallpaper-style');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'agy-dynamic-wallpaper-style';
    }
    if (styleEl && styleEl.textContent !== cssToUse) {
      styleEl.textContent = cssToUse;
    }
    mountIntoTarget(styleEl, () => document.head, () => document.documentElement || document.body, 'append');
    ensureStyleOrderAfterHeadSiblings(styleEl);
    if (!shouldDeferWallpaperForBoot()) {
      const antiFlash = document.getElementById('agy-macos-anti-flash');
      if (antiFlash) antiFlash.remove();
      if (document.documentElement && document.documentElement.style && (document.documentElement.style.background === 'rgb(0, 0, 0)' || document.documentElement.style.background === '#000000')) {
        document.documentElement.style.background = '';
      }
      if (document.body && document.body.style && (document.body.style.background === 'rgb(0, 0, 0)' || document.body.style.background === '#000000')) {
        document.body.style.background = '';
      }
    }
  }

  // 2.5 挂载时即刻同步一次
  ensureBackdrop();
  syncTitleBarOverlay();

  // ==========================================================
  // 子模块五（阶段一）：按键交互穿透状态机（Hold-to-Interact Engine）
  // ==========================================================
  let isPierceActive = false;
  let lastFocusedElement = null;

  function ensurePierceStyle() {
    if (isDestroyed) return;
    let s = document.getElementById('agy-wallpaper-pierce-style');
    if (!s) {
      s = document.createElement('style');
      s.id = 'agy-wallpaper-pierce-style';
      const container = document.head || document.documentElement || document.body;
      if (container) container.appendChild(s);
    }
    if (s) {
      s.textContent = `
        /* 穿透模式激活时 */
        html.agy-wallpaper-pierce-active {
          cursor: crosshair !important;
        }
        /* 宿主主工作区所有顶层节点穿透，禁用指针事件与选区，不遮挡点击 */
        html.agy-wallpaper-pierce-active body > *:not(#agy-dynamic-scene):not(#agy-dynamic-iframe):not(#agy-interact-hud):not(.monaco-modal-dialog):not(#agy-modal-host) {
          pointer-events: none !important;
          user-select: none !important;
        }
        html.agy-wallpaper-pierce-active .monaco-workbench {
          pointer-events: none !important;
        }
        /* 动态壁纸容器与其内部的 Canvas、iframe 接收所有指针与点击事件并临时提升层级 */
        html.agy-wallpaper-pierce-active #agy-dynamic-scene,
        html.agy-wallpaper-pierce-active #agy-dynamic-scene canvas,
        html.agy-wallpaper-pierce-active #agy-dynamic-iframe {
          pointer-events: auto !important;
          z-index: 99998 !important;
        }
      `;
    }
  }

  function isTargetModifierKey(e, keyName) {
    const k = String(keyName || 'alt').toLowerCase();
    if (k === 'alt') return e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight';
    if (k === 'shift') return e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight';
    if (k === 'ctrl' || k === 'control') return e.key === 'Control' || e.code === 'ControlLeft' || e.code === 'ControlRight';
    if (k === 'meta' || k === 'cmd' || k === 'command') return e.key === 'Meta' || e.code === 'MetaLeft' || e.code === 'MetaRight';
    return false;
  }

  // ==========================================================
  // 子模块五（阶段三）：交互状态反馈 HUD (Interaction HUD)
  // ==========================================================
  let hudFadeTimer = null;

  function ensureHudElement() {
    if (isDestroyed) return null;
    let hud = document.getElementById('agy-interact-hud');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'agy-interact-hud';
      hud.innerHTML = `
        <span class="agy-hud-dot"></span>
        <span class="agy-hud-icon">⚡</span>
        <span class="agy-hud-title">壁纸交互中</span>
        <span class="agy-hud-badge" id="agy-hud-badge">ALT</span>
        <span class="agy-hud-tip">松开恢复</span>
      `;
      const container = document.body || document.documentElement;
      if (container) {
        container.appendChild(hud);
      }
    }
    return hud;
  }

  function ensureHudStyle() {
    if (isDestroyed) return;
    let s = document.getElementById('agy-interact-hud-style');
    if (!s) {
      s = document.createElement('style');
      s.id = 'agy-interact-hud-style';
      const container = document.head || document.documentElement || document.body;
      if (container) container.appendChild(s);
    }
    if (s) {
      s.textContent = `
        #agy-interact-hud {
          position: fixed;
          top: 18px;
          right: 24px;
          z-index: 999999;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 6px 14px 6px 12px;
          background: rgba(15, 23, 42, 0.85);
          backdrop-filter: blur(20px) saturate(180%);
          -webkit-backdrop-filter: blur(20px) saturate(180%);
          border: 1px solid rgba(255, 255, 255, 0.2);
          border-radius: 9999px;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(0, 0, 0, 0.2);
          color: #f8fafc;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: 0.02em;
          pointer-events: none;
          user-select: none;
          opacity: 0;
          transform: translateY(-8px) scale(0.96);
          transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1), transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }
        #agy-interact-hud.active {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
        #agy-interact-hud .agy-hud-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #38bdf8;
          box-shadow: 0 0 8px #38bdf8, 0 0 14px rgba(56, 189, 248, 0.6);
          animation: agy-hud-pulse 1.6s ease-in-out infinite;
        }
        #agy-interact-hud .agy-hud-icon {
          font-size: 13px;
          filter: drop-shadow(0 0 4px #fbbf24);
        }
        #agy-interact-hud .agy-hud-title {
          font-weight: 600;
          color: #ffffff;
        }
        #agy-interact-hud .agy-hud-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 1px 6px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 10.5px;
          font-weight: 700;
          line-height: 1.2;
          border-radius: 4px;
          background: rgba(56, 189, 248, 0.22);
          border: 1px solid rgba(56, 189, 248, 0.45);
          color: #7dd3fc;
          text-transform: uppercase;
        }
        #agy-interact-hud .agy-hud-tip {
          font-size: 11px;
          color: rgba(255, 255, 255, 0.65);
          margin-left: 2px;
        }
        @keyframes agy-hud-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.55; transform: scale(0.85); }
        }
      `;
    }
  }

  function updateHudState(active) {
    if (isDestroyed) return;
    if (hudFadeTimer) {
      clearTimeout(hudFadeTimer);
      hudFadeTimer = null;
    }
    if (!interactionConfig.showHud || !interactionConfig.enabled) {
      const existingHud = document.getElementById('agy-interact-hud');
      if (existingHud) {
        existingHud.classList.remove('active');
      }
      return;
    }
    ensureHudStyle();
    const hud = ensureHudElement();
    if (!hud) return;
    const badge = hud.querySelector('#agy-hud-badge');
    if (badge) {
      badge.textContent = String(interactionConfig.modifierKey || 'ALT').toUpperCase();
    }
    if (active) {
      hud.classList.add('active');
    } else {
      hud.classList.remove('active');
    }
  }

  function enterPierce() {
    if (isPierceActive || isDestroyed || !interactionConfig.enabled) return;
    isPierceActive = true;
    lastFocusedElement = document.activeElement;
    ensurePierceStyle();
    if (document.documentElement) {
      document.documentElement.classList.add('agy-wallpaper-pierce-active');
    }
    if (typeof updateHudState === 'function') {
      updateHudState(true);
    }
  }

  function exitPierce() {
    if (!isPierceActive) return;
    isPierceActive = false;
    if (document.documentElement) {
      document.documentElement.classList.remove('agy-wallpaper-pierce-active');
    }
    if (typeof updateHudState === 'function') {
      updateHudState(false);
    }
    // 通知底层渲染器光标离开
    if (sceneRendererInstance && typeof sceneRendererInstance.pointerLeave === 'function') {
      try { sceneRendererInstance.pointerLeave(); } catch (_) {}
    }
    const iframe = document.getElementById('agy-dynamic-iframe');
    if (iframe && iframe.contentWindow) {
      try { iframe.contentWindow.postMessage({ __we: 1, op: 'pointerLeave' }, '*'); } catch (_) {}
    }
    // 焦点抢救保护机制 (Focus Recovery)
    try {
      window.focus();
      if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
        lastFocusedElement.focus();
      }
    } catch (_) {}
  }

  function onKeyDown(e) {
    if (isDestroyed || !interactionConfig.enabled) return;
    if (isTargetModifierKey(e, interactionConfig.modifierKey)) {
      // 避免 Windows 下 Alt 单击激活窗口菜单栏
      if ((interactionConfig.modifierKey || 'alt').toLowerCase() === 'alt') {
        try { e.preventDefault(); } catch (_) {}
      }
      if (!isPierceActive) {
        enterPierce();
      }
      return;
    }
    // 若在穿透态中按下了其他键（快捷键或输入打字），立即退出穿透
    if (isPierceActive) {
      exitPierce();
    }
  }

  function onKeyUp(e) {
    if (isDestroyed || !interactionConfig.enabled) return;
    if (isTargetModifierKey(e, interactionConfig.modifierKey)) {
      if (isPierceActive) {
        exitPierce();
      }
    }
  }

  function onWindowBlur() {
    if (isPierceActive) {
      exitPierce();
    }
  }

  function onVisibilityChange() {
    if (document.hidden && isPierceActive) {
      exitPierce();
    }
  }

  // ==========================================================
  // 子模块五（阶段二）：WebWallGL & Iframe 双轨事件网桥
  // ==========================================================
  let lastPointerRaf = null;

  function getActiveSceneCanvas() {
    if (sceneRendererInstance && sceneRendererInstance.canvas instanceof HTMLCanvasElement) {
      return sceneRendererInstance.canvas;
    }
    const box = document.getElementById('agy-dynamic-scene');
    if (box) {
      return box.querySelector('canvas.agy-scene-live') || box.querySelector('canvas');
    }
    return null;
  }

  function getEventMods(e) {
    return (e.ctrlKey ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
  }

  function forwardPointerToScene(e, forceButtons) {
    if (!sceneRendererInstance || typeof sceneRendererInstance.pushPointer !== 'function') return;
    const canvas = getActiveSceneCanvas();
    const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const w = rect.width > 0 ? rect.width : window.innerWidth;
    const h = rect.height > 0 ? rect.height : window.innerHeight;
    const u = Math.min(Math.max((e.clientX - rect.left) / w, 0), 1);
    const v = Math.min(Math.max((e.clientY - rect.top) / h, 0), 1);
    const buttons = typeof forceButtons === 'number' ? forceButtons : (typeof e.buttons === 'number' ? e.buttons : (e.type === 'pointerup' ? 0 : 1));
    const mods = getEventMods(e);
    try {
      sceneRendererInstance.pushPointer(u, v, buttons, mods);
    } catch (_) {}
  }

  function forwardPointerToWeb(e, forceButtons) {
    const iframe = document.getElementById('agy-dynamic-iframe');
    if (!iframe || !iframe.contentWindow) return;
    const buttons = typeof forceButtons === 'number' ? forceButtons : (typeof e.buttons === 'number' ? e.buttons : (e.type === 'pointerup' ? 0 : 1));
    const mods = getEventMods(e);
    try {
      iframe.contentWindow.postMessage({
        __we: 1,
        op: 'pointer',
        x: e.clientX,
        y: e.clientY,
        b: buttons,
        m: mods
      }, '*');
    } catch (_) {}
  }

  function onGlobalPointerMove(e) {
    if (isDestroyed) return;
    const mode = currentMode();
    if (isPierceActive) {
      // 激活穿透态：实时无延迟传递光标与拖拽按键
      if (mode === 'scene') {
        forwardPointerToScene(e);
      } else if (mode === 'web') {
        forwardPointerToWeb(e);
      }
    } else {
      // 未激活态：仅做被动视差节流跟踪（buttons 强制为 0，驱动背景眼睛/视角微随动，零打扰日常编码）
      if (mode === 'scene' && sceneRendererInstance) {
        if (!lastPointerRaf) {
          lastPointerRaf = requestAnimationFrame(() => {
            lastPointerRaf = null;
            if (!isPierceActive && !isDestroyed) {
              forwardPointerToScene(e, 0);
            }
          });
        }
      }
    }
  }

  function onGlobalPointerDown(e) {
    if (isDestroyed || !isPierceActive) return;
    const mode = currentMode();
    if (mode === 'scene') {
      forwardPointerToScene(e, e.buttons || 1);
    } else if (mode === 'web') {
      forwardPointerToWeb(e, e.buttons || 1);
    }
  }

  function onGlobalPointerUp(e) {
    if (isDestroyed || !isPierceActive) return;
    const mode = currentMode();
    if (mode === 'scene') {
      forwardPointerToScene(e, 0);
    } else if (mode === 'web') {
      forwardPointerToWeb(e, 0);
    }
  }

  function onGlobalWheel(e) {
    if (isDestroyed || !isPierceActive || interactionConfig.enableWheel === false) return;
    // 穿透模式下阻断宿主自身滚动条滚动，避免写代码或滚壁纸冲突
    try { e.preventDefault(); } catch (_) {}
    const mode = currentMode();
    const mods = getEventMods(e);
    if (mode === 'scene') {
      if (sceneRendererInstance && typeof sceneRendererInstance.pushWheel === 'function') {
        try {
          sceneRendererInstance.pushWheel(e.deltaX, e.deltaY, e.deltaMode, mods);
        } catch (_) {}
      }
    } else if (mode === 'web') {
      const iframe = document.getElementById('agy-dynamic-iframe');
      if (iframe && iframe.contentWindow) {
        try {
          iframe.contentWindow.postMessage({
            __we: 1,
            op: 'wheel',
            x: e.clientX,
            y: e.clientY,
            dx: e.deltaX,
            dy: e.deltaY,
            mode: e.deltaMode,
            mods
          }, '*');
        } catch (_) {}
      }
    }
  }

  ensurePierceStyle();
  window.addEventListener('keydown', onKeyDown, { capture: true });
  window.addEventListener('keyup', onKeyUp, { capture: true });
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pointermove', onGlobalPointerMove, { passive: true });
  window.addEventListener('pointerdown', onGlobalPointerDown, { capture: true });
  window.addEventListener('pointerup', onGlobalPointerUp, { capture: true });
  window.addEventListener('wheel', onGlobalWheel, { capture: true, passive: false });

  // 3. 动态壁纸推迟加载状态与超时安全兜底
  let videoDeferFallbackTimer = null;

  function shouldDeferWallpaperForBoot() {
    // 关键架构：若开屏引导动画处于激活状态，推迟重型 WebGL/4K 视频解码挂载，先由遮罩与纯色底板占位
    const activeBootHost = (typeof document !== 'undefined' && typeof document.querySelector === 'function')
      ? document.querySelector('#agy-video-boot-host, #agy-custom-code-boot-host, #agy-scene-boot-host')
      : null;
    const isHostActive = !!(activeBootHost && activeBootHost.dataset?.agyDismissing !== '1');
    let booted = false;
    try {
      booted = typeof sessionStorage !== 'undefined' && !!sessionStorage.getItem('__agy_booted__');
    } catch (_) {}
    let masterHandled = false;
    try {
      masterHandled = !!window.__agyMasterBootHandled;
    } catch (_) {}
    return isHostActive || !!window.__agyBootPlaying || (!booted && !masterHandled && !!(window.__AG_SKIN_CONFIG__?.features?.bootAnimation));
  }
  const isBootActive = shouldDeferWallpaperForBoot;

  /**
   * 静默预热被开屏动画延后的动态壁纸（不提前解除 __agyBootPlaying），
   * 让首页 4K 视频/解码器在开屏倒计时尾段完成首帧解码，淡出瞬间零黑屏切换。
   */
  window.__agyPrewarmBootWallpaper = function(opts = {}) {
    if (videoDeferFallbackTimer) {
      clearTimeout(videoDeferFallbackTimer);
      videoDeferFallbackTimer = null;
    }
    if (typeof window.__agyPendingVideoDynamicMount === 'function') {
      const fn = window.__agyPendingVideoDynamicMount;
      window.__agyPendingVideoDynamicMount = null;
      try {
        const vid = fn({ fadeIn: false, bypassBootDefer: true });
        if (vid && opts.pausePlayback) {
          vid.dataset.bootPaused = '1';
          try { vid.pause(); } catch (_) {}
        }
      } catch (_) {}
    }
  };

  // 开机动画结束时与壁纸同步的平滑渐入接口（视频 / 网页 / 场景统一接管，增量幂等唤醒，绝不销毁已有管线）
  window.__agyResumeBootWallpaper = function() {
    window.__agyBootPlaying = false;
    if (videoDeferFallbackTimer) {
      clearTimeout(videoDeferFallbackTimer);
      videoDeferFallbackTimer = null;
    }
    if (typeof window.__agyPendingSceneDynamicMount === 'function') {
      const fn = window.__agyPendingSceneDynamicMount;
      window.__agyPendingSceneDynamicMount = null;
      try { fn(); } catch (_) {}
    }
    if (typeof window.__agyPendingVideoDynamicMount === 'function') {
      const vfn = window.__agyPendingVideoDynamicMount;
      window.__agyPendingVideoDynamicMount = null;
      try { vfn({ fadeIn: true, bypassBootDefer: true }); } catch (_) {}
    }
    const mode = currentMode();

    if (mode === 'scene') {
      const box = document.getElementById('agy-dynamic-scene');
      if (box) {
        delete box.dataset.bootPaused;
        box.style.visibility = 'visible';
        box.style.opacity = '1';
        if (sceneRendererInstance && typeof sceneRendererInstance.resume === 'function') {
          try { sceneRendererInstance.resume(); } catch (_) {}
        }
        const audio = document.getElementById('agy-dynamic-audio');
        if (audio && audioEnabled && audio.paused) {
          try { audio.play().catch(() => {}); } catch (_) {}
        }
        return;
      }
      const el = mountMedia(true);
      if (el) {
        el.style.transition = 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)';
        el.style.opacity = '1';
      }
      return;
    }

    if (mode === 'web') {
      const frame = document.getElementById('agy-dynamic-iframe');
      if (frame) {
        delete frame.dataset.bootPaused;
        frame.style.visibility = 'visible';
        frame.style.transition = 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)';
        frame.style.opacity = '1';
        try { frame.contentWindow?.postMessage({ type: 'agy-wallpaper-resume' }, '*'); } catch (_) {}
        return;
      }
      const el = mountMedia(true);
      if (el) {
        el.style.transition = 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)';
        el.style.opacity = '1';
      }
      return;
    }

    let v = document.getElementById('agy-dynamic-video');
    if (!v) {
      v = realMountVideo(true);
    }
    if (v) {
      delete v.dataset.bootPaused;
      v.style.transition = 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)';
      v.style.opacity = '1';
      try {
        const p = v.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            try {
              v.play().catch(() => {});
            } catch (_) {}
            const resumeOnInteraction = () => {
              v.play().catch(() => {});
              window.removeEventListener('click', resumeOnInteraction);
              window.removeEventListener('keydown', resumeOnInteraction);
            };
            window.addEventListener('click', resumeOnInteraction, { once: true });
            window.addEventListener('keydown', resumeOnInteraction, { once: true });
          });
        }
      } catch(e) {}
    }
  };

  function normalizeVideoSrc(src) {
    if (!src) return '';
    try {
      const u = new URL(src, location.href);
      const raw = u.searchParams.get('path') || u.pathname || src;
      return decodeURIComponent(raw).replace(/\\/g, '/');
    } catch (_) {
      try {
        return decodeURIComponent(src).replace(/\\/g, '/');
      } catch (__) {
        return String(src).replace(/\\/g, '/');
      }
    }
  }

  function isLoopbackHttpUrl(rawUrl) {
    return typeof rawUrl === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\//i.test(rawUrl.trim());
  }

  function assignMediaElementSrc(el, rawUrl, opts = {}) {
    if (!el || !rawUrl) return;
    if (el.dataset) el.dataset.agyLogicalSrc = rawUrl;
    const token = (el.__agySrcToken || 0) + 1;
    el.__agySrcToken = token;

    const canUseBlobLoader = isLoopbackHttpUrl(rawUrl) &&
      typeof window !== 'undefined' &&
      typeof window.__agyResolveBlobMediaUrl === 'function' &&
      typeof fetch === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function';

    if (!canUseBlobLoader) {
      if (el.dataset) delete el.dataset.agyMediaLoading;
      el.src = rawUrl;
      if (typeof opts.onAssigned === 'function') opts.onAssigned(el);
      return;
    }

    if (el.dataset) el.dataset.agyMediaLoading = '1';
    window.__agyResolveBlobMediaUrl(rawUrl, opts).then((resolved) => {
      if (isDestroyed || !el || el.__agySrcToken !== token) return;
      if (el.dataset) delete el.dataset.agyMediaLoading;
      const targetSrc = (resolved && resolved.url) ? resolved.url : rawUrl;
      if (el.src !== targetSrc) {
        el.src = targetSrc;
      }
      if (typeof opts.onAssigned === 'function') opts.onAssigned(el);
    }).catch(() => {
      if (isDestroyed || !el || el.__agySrcToken !== token) return;
      if (el.dataset) delete el.dataset.agyMediaLoading;
      if (el.src !== rawUrl) {
        el.src = rawUrl;
      }
      if (typeof opts.onAssigned === 'function') opts.onAssigned(el);
    });
  }

  // ==========================================================
  // 多形态壁纸渲染适配器（Video / Web / Scene）
  // 统一使用 z-index: -999999 的固定底层容器，互斥挂载，切形态时彻底销毁旧节点
  // ==========================================================
  function buildPreviewUrl() {
    if (!wallpaperDir) return '';
    const file = previewFile || 'preview.jpg';
    return `${API_BASE}/api/wallpaper-library/preview?folder=${encodeURIComponent(wallpaperDir)}&file=${encodeURIComponent(file)}`;
  }

  function buildScenePosterUrl() {
    if (!wallpaperDir) return '';
    return `${API_BASE}/api/wallpaper-library/scene-poster?folder=${encodeURIComponent(wallpaperDir)}`;
  }

  function buildWebUrl() {
    if (!webUrl) return '';
    return /^https?:\/\//i.test(webUrl) ? webUrl : `${API_BASE}${webUrl}`;
  }

  function currentMode() {
    if (!enableVideo) return 'none';
    const st = sourceType || (wallpaperDir ? 'scene' : 'video');
    if (st === 'web' && (webUrl || wallpaperDir)) return 'web';
    if (st === 'scene' && (wallpaperDir || previewFile)) return 'scene';
    if (videoUrl) return 'video';
    if (wallpaperDir) return 'scene';
    return 'none';
  }

  function ensureSceneStyle() {
    let style = document.getElementById('agy-scene-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-scene-style';
      style.textContent = `
      #agy-dynamic-scene { position: fixed; inset: 0; width: 100vw; height: 100vh; overflow: hidden; z-index: -999999; pointer-events: none; contain: strict; transform: translateZ(0); }
      #agy-dynamic-scene canvas.agy-scene-canvas {
        position: absolute; inset: 0;
        width: 100%; height: 100%;
        display: block;
        opacity: 0;
        transition: opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1);
        pointer-events: none;
      }
      #agy-dynamic-scene canvas.agy-scene-canvas.agy-scene-live { opacity: 1; z-index: 3; }
      #agy-dynamic-scene canvas.agy-scene-canvas.agy-scene-retiring { opacity: 1; z-index: 2; }
      html, html.dark, html.theme-dark, html[class*="dark"],
      body, body.dark, body.theme-dark, body[class*="dark"], body[class*="theme-"],
      .agy-shell, .agy-sheet, [class*="agy-shell"], [class*="agy-sheet"],
      body[data-agy-theme] .agy-shell, body[data-agy-theme] .agy-sheet,
      body[data-agy-home-glow] .agy-sheet:has(.agy-home),
      .agy-home, body[data-agy-theme] .agy-home {
        background: transparent !important;
        background-color: transparent !important;
        background-image: none !important;
      }
    `;
    }
    mountIntoTarget(style, () => document.head, () => document.documentElement || document.body, 'append');
  }

  function applyMediaFilter(el) {
    if (!el || !el.style) return;
    el.style.filter = 'brightness(var(--agy-bg-brightness, 0.85)) contrast(var(--agy-bg-contrast, 1.05))';
  }

  // ==========================================================
  // 2.6 统一媒体几何控制器（阶段五：铺满视口 / 彻底消除黑边）
  //
  // 历史缺陷：三种背景形态的定位尺寸写法不一致——
  //   - iframe 在 mountWeb() 里用 cssText 内联写死（安全）
  //   - scene  依赖独立注入的 #agy-scene-style（安全，不依赖毛玻璃 CSS）
  //   - video  的 width/height/object-fit 完全依赖 glass-theme.css 注入的 <style>
  //            → 一旦该 style 节点内容被清空（updateStyle('') / 宿主重渲染 / CSS 读取失败），
  //              <video> 就退回「素材原始分辨率」裸渲染，表现为无法铺满窗口、四周大片黑边，
  //              且与素材本身是横屏还是竖屏毫无关系。
  //
  // 本控制器把所有几何属性统一以 !important 内联写到元素自身，任何外部 CSS 都无法影响；
  // 同时用 top/right/bottom/left + 100% 取代 100vw/100vh —— 后者含纵向滚动条宽度，
  // 会出现水平溢出与右侧被裁，百分比相对 initial containing block，在高 DPI 缩放下更精确。
  // ==========================================================
  const FIT_MODES = ['cover', 'contain', 'fill', 'blur'];
  // auto：按素材形态自动决定（场景壁纸默认完整显示，其余铺满裁切）
  const FIT_SETTINGS = ['auto'].concat(FIT_MODES);
  const FIT_POSITIONS = [
    'center', 'top', 'bottom', 'left', 'right',
    'top left', 'top right', 'bottom left', 'bottom right'
  ];

  function normalizeFitMode(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    return FIT_MODES.indexOf(s) >= 0 ? s : 'cover';
  }

  // 配置层（可含 auto），与 normalizeFitMode 的「具体模式」区分开
  function normalizeFitSetting(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    return FIT_SETTINGS.indexOf(s) >= 0 ? s : 'cover';
  }

  function normalizeFitPosition(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
    return FIT_POSITIONS.indexOf(s) >= 0 ? s : 'center';
  }

  // 当前生效的铺满策略（支持运行时热更新，无需重建媒体节点）
  // wallpaperFitSetting 保存配置原值（可能是 auto），wallpaperFit 保存解析后的具体模式
  let wallpaperFitSetting = normalizeFitSetting(fit);
  let wallpaperFit = 'cover';
  let wallpaperFitPosition = normalizeFitPosition(fitPosition);

  // auto 解析：场景壁纸的素材是正方形缩略图，铺满裁切会切掉近一半画面，故默认完整显示
  function resolveFitSetting(setting) {
    const s = normalizeFitSetting(setting);
    if (s !== 'auto') return s;
    return currentMode() === 'scene' ? 'blur' : 'cover';
  }

  function refreshResolvedFit() {
    wallpaperFit = resolveFitSetting(wallpaperFitSetting);
    return wallpaperFit;
  }
  refreshResolvedFit();

  // 模糊填充层的低频时间轴校正定时器（双实例解码会缓慢漂移）
  let videoBackdropSyncTimer = null;
  let geometryRaf = null;

  // 内联写 !important，压过宿主 Tailwind preflight 的 img,video{max-width:100%;height:auto}
  function setImp(el, prop, value) {
    if (!el || !el.style || value === undefined || value === null) return;
    try { el.style.setProperty(prop, String(value), 'important'); } catch (_) {}
  }

  // 视口盒子：fixed + 四边贴合 + 100% 尺寸，永不受滚动条与宿主容器影响
  function applyViewportBox(el, zIndex) {
    if (!el) return;
    setImp(el, 'position', 'fixed');
    setImp(el, 'top', '0px');
    setImp(el, 'right', '0px');
    setImp(el, 'bottom', '0px');
    setImp(el, 'left', '0px');
    setImp(el, 'width', '100%');
    setImp(el, 'height', '100%');
    setImp(el, 'max-width', 'none');
    setImp(el, 'max-height', 'none');
    setImp(el, 'min-width', '0px');
    setImp(el, 'min-height', '0px');
    setImp(el, 'margin', '0px');
    setImp(el, 'padding', '0px');
    setImp(el, 'box-sizing', 'border-box');
    setImp(el, 'z-index', String(zIndex == null ? -999999 : zIndex));
    setImp(el, 'pointer-events', 'none');
  }

  // 替换元素（video / img）的填充方式；blur 模式下前景层退化为 contain
  function applyElementFit(el, mode, position) {
    const fitMode = mode === 'blur' ? 'contain' : mode;
    setImp(el, 'object-fit', fitMode);
    setImp(el, 'object-position', position);
    return fitMode;
  }

  // —— 视频：主层 + 可选模糊填充层 ——
  function syncBackdropTime() {
    const fg = document.getElementById('agy-dynamic-video');
    const bg = document.getElementById('agy-dynamic-video-backdrop');
    if (!fg || !bg) return;
    try {
      if (fg.paused && !bg.paused) bg.pause();
      else if (!fg.paused && bg.paused) {
        const p = bg.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      if (Math.abs((bg.currentTime || 0) - (fg.currentTime || 0)) > 0.4) {
        bg.currentTime = fg.currentTime || 0;
      }
    } catch (_) {}
  }

  function destroyVideoBackdrop() {
    if (videoBackdropSyncTimer) {
      clearInterval(videoBackdropSyncTimer);
      videoBackdropSyncTimer = null;
    }
    const bg = document.getElementById('agy-dynamic-video-backdrop');
    if (!bg) return;
    try {
      bg.pause();
      bg.removeAttribute('src');
      bg.load();
    } catch (_) {}
    bg.remove();
  }

  function syncVideoBackdrop(enable) {
    if (!enable) {
      destroyVideoBackdrop();
      return;
    }
    const fg = document.getElementById('agy-dynamic-video');
    const src = fg ? (fg.currentSrc || fg.src) : '';
    // readyState < 1 表示元数据还没到：此时不预建模糊层，避免为坏链/未就绪素材
    // 白白拉起第二路解码管道。loadedmetadata 后的几何回调会自动补建。
    if (!fg || !src || fg.readyState < 1) {
      destroyVideoBackdrop();
      return;
    }

    let bg = document.getElementById('agy-dynamic-video-backdrop');
    // 已就绪且素材未变：只校准播放状态。
    // resize 期间会被高频调用，此处必须短路，避免重复写样式与反复 play() 引发抖动。
    if (bg && bg.getAttribute('data-agy-src') === src) {
      if (bg.paused && !fg.paused) {
        try {
          const p = bg.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      return;
    }
    if (!bg) {
      bg = document.createElement('video');
      bg.id = 'agy-dynamic-video-backdrop';
      bg.muted = true;
      bg.defaultMuted = true;
      bg.loop = true;
      bg.autoplay = true;
      bg.playsInline = true;
      bg.preload = 'auto';
      bg.setAttribute('muted', '');
      bg.setAttribute('loop', '');
      bg.setAttribute('autoplay', '');
      bg.setAttribute('playsinline', '');
      bg.setAttribute('preload', 'auto');
      bg.setAttribute('aria-hidden', 'true');
      // 插到主视频之前：两层同为 z-index:-999999，DOM 顺序决定模糊层在下
      try {
        const parent = fg.parentNode || document.body || document.documentElement;
        if (parent) parent.insertBefore(bg, fg);
        else if (document.body) document.body.appendChild(bg);
      } catch (_) {
        if (document.body) document.body.appendChild(bg);
      }
    }
    if (bg.getAttribute('src') !== src) {
      bg.setAttribute('src', src);
      try { bg.load(); } catch (_) {}
    }
    bg.setAttribute('data-agy-src', src);

    applyViewportBox(bg, -999999);
    setImp(bg, 'display', 'block');
    setImp(bg, 'object-fit', 'cover');
    setImp(bg, 'object-position', 'center');
    // 重度模糊 + 压暗 + 轻微放大，避免模糊边缘透出容器底色
    setImp(bg, 'filter', 'blur(48px) brightness(0.7) saturate(1.15)');
    setImp(bg, 'transform', 'scale(1.16)');
    setImp(bg, 'will-change', 'transform');
    setImp(bg, 'background', 'transparent');

    try {
      const p = bg.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
    syncBackdropTime();

    if (!videoBackdropSyncTimer) {
      videoBackdropSyncTimer = setInterval(syncBackdropTime, 8000);
    }
  }

  function applyVideoGeometry() {
    const v = document.getElementById('agy-dynamic-video');
    if (!v) {
      destroyVideoBackdrop();
      return;
    }
    // 形态可能在 applyMediaGeometry 之外被单独切换（例如 setVideoEnabled 直接挂载），
    // 这里再解析一次 auto，避免沿用上一个形态的解析结果（scene→contain 会污染 video）
    refreshResolvedFit();
    applyViewportBox(v, -999999);
    setImp(v, 'display', 'block');
    setImp(v, 'background', 'transparent');
    setImp(v, 'transform', 'translateZ(0)');
    setImp(v, 'will-change', 'transform');
    applyElementFit(v, wallpaperFit, wallpaperFitPosition);
    applyMediaFilter(v);
    syncVideoBackdrop(wallpaperFit === 'blur');
  }

  // —— 网页壁纸：iframe 无 object-fit 语义，仅保证容器 100% 覆盖视口 ——
  function applyWebGeometry() {
    const f = document.getElementById('agy-dynamic-iframe');
    if (!f) return;
    applyViewportBox(f, -999999);
    setImp(f, 'border', '0px');
    setImp(f, 'background', '#000');
    applyMediaFilter(f);
  }

  function mapFitToWebWall(fit) {
    if (fit === 'blur' || fit === 'contain') return 'contain';
    if (fit === 'fill') return 'fill';
    return 'cover';
  }

  function applySceneGeometry() {
    const box = document.getElementById('agy-dynamic-scene');
    if (!box) return;
    refreshResolvedFit();
    applyViewportBox(box, -999999);
    setImp(box, 'overflow', 'hidden');
    setImp(box, 'transform', 'translateZ(0)');

    // 动态同步 WebWallGL 实例的视口适应模式（cover / contain / fill）
    if (sceneRendererInstance && typeof sceneRendererInstance.setFit === 'function') {
      try { sceneRendererInstance.setFit(mapFitToWebWall(wallpaperFit)); } catch (_) {}
    }

    const poster = box.querySelector('img.agy-scene-poster');
    if (poster) {
      applyElementFit(poster, wallpaperFit, wallpaperFitPosition);
    }

    const canvas = box.querySelector('canvas.agy-scene-canvas');
    if (canvas) {
      setImp(canvas, 'position', 'absolute');
      setImp(canvas, 'inset', '0px');
      setImp(canvas, 'width', '100%');
      setImp(canvas, 'height', '100%');
      setImp(canvas, 'display', 'block');
      setImp(canvas, 'margin', '0px');
    }
  }

  // 统一入口：任何形态、任何时刻都能把几何重新收敛到「铺满视口」
  function applyMediaGeometry() {
    if (isDestroyed) return;
    // 形态可能已切换（video/scene/web），auto 策略须先按当前形态重新解析
    refreshResolvedFit();
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.agyFit = wallpaperFit;
    }
    applyVideoGeometry();
    applyWebGeometry();
    applySceneGeometry();
  }

  // 视口变化（窗口缩放 / 分屏 / 全屏 / DevTools 停靠 / 高 DPI 切换）统一重算
  function scheduleGeometrySync() {
    if (isDestroyed || geometryRaf) return;
    geometryRaf = requestAnimationFrame(() => {
      geometryRaf = null;
      applyMediaGeometry();
    });
  }
  window.addEventListener('resize', scheduleGeometrySync, { passive: true });
  window.addEventListener('orientationchange', scheduleGeometrySync, { passive: true });
  document.addEventListener('fullscreenchange', scheduleGeometrySync);
  if (typeof ResizeObserver !== 'undefined' && document.documentElement) {
    try {
      const vpObserver = new ResizeObserver(scheduleGeometrySync);
      vpObserver.observe(document.documentElement);
      window.__agyViewportObserver = vpObserver;
    } catch (_) {}
  }

  function destroyVideoEl() {
    // 先撤模糊填充层，避免主视频销毁后残留一路解码管道
    destroyVideoBackdrop();
    const v = document.getElementById('agy-dynamic-video');
    if (!v) return;
    try {
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch (_) {}
    v.remove();
  }

  function destroyWebEl() {
    const f = document.getElementById('agy-dynamic-iframe');
    if (!f) return;
    try {
      f.setAttribute('src', 'about:blank');
    } catch (_) {}
    f.remove();
  }

  // ==========================================================
  // 阶段七：场景动态渲染轨（WebWallGL / WebGL2）
  // - sceneRenderer !== 'static' 时在静态海报之上叠加 WebGL canvas，
  //   onReady 后淡入并隐藏海报；mount 失败则海报继续兜底（永不黑屏）
  // - 实例句柄全局单例：同一时间只允许一个 WebGL 上下文
  // ==========================================================
  // 注：sceneRendererInstance / sceneRendererDir / sceneRendererLoadSeq 已在作用域顶层声明

  function normalizeSceneRenderer(v) {
    return v === 'static' ? 'static' : 'dynamic';
  }

  // webwallgl 以 UMD 全局包（window.WebWallGL）注入：其 ESM 版含裸依赖 mediabunny，
  // 无法直接 import()，故用经典 <script> 加载自包含 bundle
  function importSceneRenderer() {
    return new Promise((resolve, reject) => {
      if (sceneRendererModule) return resolve(sceneRendererModule);
      if (window.WebWallGL && typeof window.WebWallGL.mount === 'function') {
        sceneRendererModule = window.WebWallGL;
        return resolve(sceneRendererModule);
      }
      const injectViaScript = () => {
        if (window.WebWallGL && typeof window.WebWallGL.mount === 'function') {
          sceneRendererModule = window.WebWallGL;
          return resolve(sceneRendererModule);
        }
        const s = document.createElement('script');
        s.src = `${API_BASE}/vendor/webwallgl.js`;
        s.async = true;
        s.onload = () => {
          if (window.WebWallGL && typeof window.WebWallGL.mount === 'function') {
            sceneRendererModule = window.WebWallGL;
            resolve(sceneRendererModule);
          } else {
            reject(new Error('WebWallGL global missing after load'));
          }
        };
        s.onerror = () => reject(new Error('webwallgl bundle load failed'));
        const startedAt = Date.now();
        const tryAppend = () => {
          const host = document.head || document.body || document.documentElement;
          if (host) {
            host.appendChild(s);
          } else if (Date.now() - startedAt < 6000) {
            setTimeout(tryAppend, 50);
          } else {
            reject(new Error('webwallgl append timeout: document host missing'));
          }
        };
        tryAppend();
      };

      // 若非场景模式冷启动跳过了 1.1MB webwallgl 内联，运行时切换场景优先请求 sidecar 通过 CDP 零阻塞直注，避开 Mixed Content/CSP 拦截
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          injectViaScript();
        }
      }, 1500);
      fetch(`${API_BASE}/api/vendor/webwallgl/ensure`, { method: 'POST' })
        .then(() => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (window.WebWallGL && typeof window.WebWallGL.mount === 'function') {
            sceneRendererModule = window.WebWallGL;
            resolve(sceneRendererModule);
          } else {
            injectViaScript();
          }
        })
        .catch(() => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          injectViaScript();
        });
    });
  }

  function destroySceneRenderer() {
    if (sceneRendererInstance) {
      try { sceneRendererInstance.destroy(); } catch (e) {}
      sceneRendererInstance = null;
    }
    if (typeof window !== 'undefined') {
      window.__agySceneRenderer = null;
      window.__agySceneFirstFrameReady = false;
      window.__agySceneFirstFrameTime = 0;
    }
    sceneRendererDir = '';
    sceneRendererAppliedDpr = null;
    // canvas 一并移除（无论是否带 agy-scene-canvas 类，彻底清空）
    const box = document.getElementById('agy-dynamic-scene');
    if (box) {
      box.querySelectorAll('canvas').forEach(c => { try { c.remove(); } catch (e) {} });
    }
  }

  // Source 适配器：scene.pkg 整包交给库自行解析（sidecar file 路由流式供给）
  function buildSceneSource(dir) {
    const pkgUrl = `${API_BASE}/api/wallpaper-library/file?folder=${encodeURIComponent(dir)}&file=scene.pkg`;
    const projectUrl = `${API_BASE}/api/wallpaper-library/file?folder=${encodeURIComponent(dir)}&file=project.json`;
    const dirName = String(dir).split(/[\\/]/).filter(Boolean).pop() || 'scene';
    return {
      key: `workshop-${dirName}`,
      scenePkg: async (signal) => {
        const r = await fetch(pkgUrl, { signal });
        if (!r.ok) throw new Error('scene.pkg fetch failed: ' + r.status);
        return r.arrayBuffer();
      },
      project: async () => {
        try {
          const r = await fetch(projectUrl);
          if (!r.ok) return null;
          return await r.json();
        } catch (_) { return null; }
      }
    };
  }

  async function mountSceneDynamic(box) {
    if (isDestroyed || !box || !wallpaperDir) return;
    if (normalizeSceneRenderer(sceneRenderer) === 'static') { destroySceneRenderer(); return; }
    if (typeof document !== 'undefined' && !document.body && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => {
        if (!isDestroyed) mountSceneDynamic(box).catch(() => {});
      }, { once: true });
      return;
    }
    flushDomRehomes();
    const dir = wallpaperDir;
    const targetFps = Number.isFinite(fps) ? fps : 60;
    const targetDpr = resolveTargetRenderDpr(renderDpr);

    // 已在渲染同一目录：仅按独立参数热调；DPR 未变化时不调用 setRenderDpr 以免触发重建上下文
    if (sceneRendererInstance && sceneRendererDir === dir) {
      try {
        sceneRendererInstance.setFps(targetFps);
        syncSceneDprAndCanvas(sceneRendererInstance, targetDpr, box);
      } catch (e) {}
      return;
    }
    if (sceneRendererMounting) return; // 上一轮还在装配，等它落地（或被新目录判废）
    sceneRendererMounting = true;
    const seq = ++sceneRendererLoadSeq;

    // 核心双缓冲机制 (Double Buffering)：
    // 切换壁纸时不销毁旧 canvas，标记为 retiring 并保持顶层渲染，杜绝解包与编译期间的黑屏断层！
    const retiringCanvas = box.querySelector('canvas.agy-scene-live');
    const retiringInst = sceneRendererInstance;
    if (retiringCanvas) {
      retiringCanvas.classList.remove('agy-scene-live');
      retiringCanvas.classList.add('agy-scene-retiring');
      retiringCanvas.style.zIndex = '2';
      retiringCanvas.style.pointerEvents = 'none';
    }

    try {
      const mod = await importSceneRenderer();
      if (isDestroyed || seq !== sceneRendererLoadSeq || wallpaperDir !== dir) {
        if (retiringInst) try { retiringInst.destroy(); } catch (_) {}
        if (retiringCanvas) try { retiringCanvas.remove(); } catch (_) {}
        return;
      }

      // 清理非当前保留的游离 canvas
      box.querySelectorAll('canvas:not(.agy-scene-retiring)').forEach(c => { try { c.remove(); } catch (e) {} });

      // 读取当前壁纸个性化配置（优先按工坊 id，其次按目录名）
      const wpId = wallpaperId || String(dir).split(/[\\/]/).filter(Boolean).pop() || '';
      const initialProps = (wallpaperUserProperties && (wallpaperUserProperties[wpId] || wallpaperUserProperties[dir])) || {};

      // 传入容器 box，库在其内自建 WebGL canvas 并管理 backing store 与适配。
      // 注意：mount() 的 Promise 由首帧(onReady)落地，onReady 在 await 返回前触发，
      // 因此回调内不能引用尚未赋值的 inst——所有 canvas 样式一律放到 await 之后处理。
      const inst = await mod.mount(box, {
        source: buildSceneSource(dir),
        fit: mapFitToWebWall(wallpaperFit),
        fps: targetFps,
        renderDpr: targetDpr,
        autoQuality: true,
        scripts: sceneScripts !== false,
        properties: initialProps,
        volume: 0,
        fade: false,
        fadeDuration: 0,
        occlusion: false,
        mountTimeoutMs: 20000,
        onError: (err) => {
          console.warn('[Scene Renderer] mount failed, fallback to static poster:', err);
          if (seq === sceneRendererLoadSeq) {
            if (typeof window !== 'undefined') window.__agySceneDynamicFailed = true;
            destroySceneRenderer();
          }
        }
      });
      if (isDestroyed || seq !== sceneRendererLoadSeq || wallpaperDir !== dir) {
        try { inst.destroy(); } catch (e) {}
        if (retiringInst) try { retiringInst.destroy(); } catch (_) {}
        if (retiringCanvas) try { retiringCanvas.remove(); } catch (_) {}
        return;
      }

      // 首帧已就绪（mount 已 resolve）：接管新 canvas 样式铺满容器，淡入盖过旧画面
      const c = inst.canvas || box.querySelector('canvas:not(.agy-scene-retiring)');
      if (c) {
        c.classList.add('agy-scene-canvas');
        c.style.position = 'absolute';
        c.style.inset = '0';
        c.style.width = '100%';
        c.style.height = '100%';
        c.style.zIndex = '3';
        c.style.opacity = '0';
        c.style.transition = 'opacity 0.5s ease-out';
        c.classList.add('agy-scene-live');
        void c.offsetWidth;
        c.style.opacity = '1';
      }
      applySceneGeometry();

      // 关键无缝 Cross-fade：等待新 WebGL canvas 500ms 淡入完成、画面完全呈现后，优雅销毁旧实例并移除旧 canvas与海报
      setTimeout(() => {
        if (retiringInst) {
          try { retiringInst.destroy(); } catch (_) {}
        }
        if (retiringCanvas && retiringCanvas.parentNode) {
          try { retiringCanvas.remove(); } catch (_) {}
        }
        const poster = box.querySelector('img.agy-scene-poster');
        if (poster) {
          poster.style.transition = 'opacity 0.5s ease-out';
          poster.style.opacity = '0';
          setTimeout(() => { try { poster.remove(); } catch (_) {} }, 550);
        }
      }, 520);

      console.log('[Scene Renderer] first frame ready, dynamic track live');
      sceneRendererInstance = inst;
      sceneRendererDir = dir;
      sceneRendererAppliedDpr = targetDpr;
      inst.__agyAppliedDpr = targetDpr;
      if (typeof window !== 'undefined') {
        window.__agySceneRenderer = inst;
        window.__agySceneFirstFrameReady = true;
        window.__agySceneFirstFrameTime = Date.now();
        window.__agySceneDynamicFailed = false;
      }
      // 核心诉求：无论开屏动效是否在播放或视口是否暂时处于遮罩后，场景壁纸必须在后台持续全速运行预热（绝不暂停），彻底吸收 Shader 编译与首帧卡顿！
      try { inst.resume(); } catch (e) {}
    } catch (e) {
      console.warn('[Scene Renderer] dynamic track unavailable:', e);
      if (seq === sceneRendererLoadSeq) {
        if (typeof window !== 'undefined') window.__agySceneDynamicFailed = true;
        destroySceneRenderer();
      }
      if (retiringInst) try { retiringInst.destroy(); } catch (_) {}
      if (retiringCanvas) try { retiringCanvas.remove(); } catch (_) {}
    } finally {
      if (seq === sceneRendererLoadSeq) sceneRendererMounting = false;
    }
  }

  function destroySceneEl() {
    destroySceneRenderer();
    const box = document.getElementById('agy-dynamic-scene');
    if (box) {
      box.remove();
    }
  }

  function destroyAudioEl() {
    const audio = document.getElementById('agy-dynamic-audio');
    if (!audio) return;
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } catch (_) {}
    audio.remove();
  }

  function mountWeb() {
    ensureBackdrop();
    ensureStyle();
    let frame = document.getElementById('agy-dynamic-iframe');
    const url = buildWebUrl();
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'agy-dynamic-iframe';
      frame.setAttribute('title', 'Dynamic Web Wallpaper');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-popups');
      frame.setAttribute('allow', 'autoplay; fullscreen');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.style.cssText = 'border:0;z-index:-999999;pointer-events:none;background:#000;opacity:1;transition:opacity .6s cubic-bezier(.4,0,.2,1);contain:strict;transform:translateZ(0);';
      applyMediaFilter(frame);
    }
    mountIntoTarget(frame, () => document.body, () => document.documentElement, 'prepend');
    if (url && frame.getAttribute('src') !== url) {
      frame.setAttribute('src', url);
    }
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.agyHasVideo = 'true';
    }
    // 几何统一收口到控制器（iframe 无 object-fit 语义，仅保证容器铺满）
    applyWebGeometry();
    return frame;
  }

  function mountScene(fadeIn = true) {
    ensureBackdrop();
    ensureSceneStyle();
    ensureStyle();
    let box = document.getElementById('agy-dynamic-scene');
    if (!box) {
      box = document.createElement('div');
      box.id = 'agy-dynamic-scene';
      // 场景底板恒定保持 100% 不透明，画面渐变全权交给双缓冲 Canvas 处理，彻底消除容器级二次淡入闪黑
      box.style.opacity = '1';
      applyMediaFilter(box);
    } else {
      box.style.opacity = '1';
    }
    mountIntoTarget(box, () => document.body, () => document.documentElement, 'prepend');

    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.agyHasVideo = 'true';
    }

    // 阶段优化：挂载轻量海报（Poster / Preview），优先使用从 scene.pkg 解包的原生高清海报，失败再回落缩略图
    const scenePosterSrc = buildScenePosterUrl();
    const previewFallbackSrc = buildPreviewUrl();
    const posterSrc = scenePosterSrc || previewFallbackSrc;
    let poster = box.querySelector('img.agy-scene-poster');
    const bindPosterFallback = (imgEl, fallbackUrl) => {
      imgEl.onerror = (fallbackUrl && fallbackUrl !== posterSrc)
        ? () => {
            if (imgEl.dataset && imgEl.dataset.agyFallbackTried === '1') return;
            if (imgEl.dataset) imgEl.dataset.agyFallbackTried = '1';
            assignMediaElementSrc(imgEl, fallbackUrl);
          }
        : null;
    };
    if (!poster && posterSrc) {
      poster = document.createElement('img');
      poster.className = 'agy-scene-poster';
      poster.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;z-index:1;pointer-events:none;transition:opacity 0.5s ease;';
      if (poster.dataset) poster.dataset.agyPosterBase = posterSrc;
      bindPosterFallback(poster, previewFallbackSrc);
      box.appendChild(poster);
      assignMediaElementSrc(poster, posterSrc);
    } else if (poster && posterSrc) {
      const prevPosterBase = (poster.dataset && poster.dataset.agyPosterBase) || '';
      if (prevPosterBase !== posterSrc) {
        if (poster.dataset) {
          poster.dataset.agyPosterBase = posterSrc;
          delete poster.dataset.agyFallbackTried;
        }
        bindPosterFallback(poster, previewFallbackSrc);
        assignMediaElementSrc(poster, posterSrc);
      }
    }

    // 几何统一收口到控制器
    applySceneGeometry();
    mountSceneAudio();

    // 动态渲染轨：异步装配，时序保护（避免冷启动早期 DOM 骨架未就绪 / 尺寸为 0 导致装配异常）
    const triggerDynamic = () => {
      if (isDestroyed) return;
      mountSceneDynamic(box).catch(() => {});
    };

    // 若开机动画正在播放，将重量级 WebWallGL 165MB 解压推迟到开机淡出或浏览器空闲期
    if (shouldDeferWallpaperForBoot()) {
      window.__agyPendingSceneDynamicMount = triggerDynamic;
      // 4 秒安全保底自动唤醒（若用户驻留开屏动画未手动进入）
      setTimeout(() => {
        if (typeof window.__agyPendingSceneDynamicMount === 'function') {
          const fn = window.__agyPendingSceneDynamicMount;
          window.__agyPendingSceneDynamicMount = null;
          fn();
        }
      }, 4000);
    } else {
      // 核心生命线：使用宏任务立即触发装配，彻底打破 Chromium 开屏遮罩下的 rAF 死锁！
      if (typeof document !== 'undefined' && document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
          setTimeout(triggerDynamic, 0);
        }, { once: true });
      } else {
        setTimeout(triggerDynamic, 0);
      }
    }
    return box;
  }

  function mountSceneAudio() {
    if (!audioEnabled || !audioUrl) {
      destroyAudioEl();
      return null;
    }
    let audio = document.getElementById('agy-dynamic-audio');
    const src = /^https?:\/\//i.test(audioUrl) ? audioUrl : `${API_BASE}${audioUrl}`;
    if (!audio) {
      audio = document.createElement('audio');
      audio.id = 'agy-dynamic-audio';
      audio.loop = true;
      audio.volume = 0.28;
      audio.preload = 'none';
      audio.style.display = 'none';
    }
    mountIntoTarget(audio, () => document.body, () => document.documentElement, 'append');
    const logicalAudioSrc = (audio.dataset && audio.dataset.agyLogicalSrc) || audio.getAttribute('src');
    if (logicalAudioSrc !== src) {
      assignMediaElementSrc(audio, src, {
        onAssigned: () => {
          if (document.visibilityState === 'visible' && audioEnabled && !isDestroyed) {
            const p = audio.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        }
      });
    } else if (document.visibilityState === 'visible') {
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return audio;
  }

  // 互斥挂载：切换形态时彻底释放旧解码/渲染管道，避免内存与 GPU 资源泄漏
  function mountMedia(fadeIn = true) {
    if (isDestroyed) return null;
    ensureStyle();
    const mode = currentMode();

    if (mode === 'web') {
      destroyVideoEl();
      destroySceneEl();
      destroyAudioEl();
      return mountWeb();
    }
    if (mode === 'scene') {
      destroyVideoEl();
      destroyWebEl();
      return mountScene(fadeIn);
    }
    // 视频模式（有素材时先保留旧场景/网页底层直至视频首帧就绪，避免黑屏闪烁）
    if (enableVideo && videoUrl) {
      destroyAudioEl();
      return realMountVideo(fadeIn);
    }
    destroyWebEl();
    destroySceneEl();
    destroyAudioEl();
    return realMountVideo(fadeIn);
  }

  function realMountVideo(fadeIn = true, opts = {}) {
    if (isDestroyed) return null;
    if (!enableVideo || !videoUrl) {
      window.__agyPendingVideoDynamicMount = null;
      if (videoDeferFallbackTimer) {
        clearTimeout(videoDeferFallbackTimer);
        videoDeferFallbackTimer = null;
      }
      if (document.documentElement && document.documentElement.dataset) {
        document.documentElement.dataset.agyHasVideo = 'false';
      }
      const v = document.getElementById('agy-dynamic-video');
      if (v) {
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch(e) {}
        v.remove();
      }
      destroyVideoBackdrop();
      return null;
    }

    if (!opts.bypassBootDefer && shouldDeferWallpaperForBoot()) {
      ensureBackdrop();
      ensureStyle();
      if (document.documentElement && document.documentElement.dataset) {
        document.documentElement.dataset.agyHasVideo = 'true';
      }
      const existingVid = document.getElementById('agy-dynamic-video');
      if (existingVid) {
        existingVid.dataset.bootPaused = '1';
        try { existingVid.pause(); } catch (_) {}
      }
      window.__agyPendingVideoDynamicMount = (mountOpts = {}) => {
        if (isDestroyed) return null;
        return realMountVideo(mountOpts.fadeIn ?? fadeIn, { ...mountOpts, bypassBootDefer: true });
      };
      if (videoDeferFallbackTimer) clearTimeout(videoDeferFallbackTimer);
      videoDeferFallbackTimer = setTimeout(() => {
        videoDeferFallbackTimer = null;
        if (isDestroyed || !window.__agyPendingVideoDynamicMount) return;
        const activeBootHost = document.querySelector('#agy-video-boot-host, #agy-custom-code-boot-host, #agy-scene-boot-host');
        if (!activeBootHost && !window.__agyBootPlaying) {
          window.__agyResumeBootWallpaper?.();
        }
      }, 8000);
      return existingVid || null;
    }

    window.__agyPendingVideoDynamicMount = null;
    if (videoDeferFallbackTimer) {
      clearTimeout(videoDeferFallbackTimer);
      videoDeferFallbackTimer = null;
    }

    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.agyHasVideo = 'true';
    }
    ensureBackdrop();

    let videoEl = document.getElementById('agy-dynamic-video');
    const targetPath = normalizeVideoSrc(videoUrl);

    // 关键修复：如果已有 video 元素存在且视频素材发生了切换（!isSame）
    // 在 macOS / Electron 下，同一个 video 标签复用并热更 src 时，极易因 VideoToolbox / AVFoundation
    // 硬件解码管道未彻底断开导致 AbortError 进而永久卡滞在 paused 状态。彻底销毁旧节点重建是 100% 恢复的绝对保障！
    if (videoEl) {
      const currentPath = normalizeVideoSrc((videoEl.dataset && videoEl.dataset.agyLogicalSrc) || videoEl.src);
      if (currentPath && targetPath && currentPath !== targetPath) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (_) {}
        videoEl.remove();
        videoEl = null;
      }
    }

    if (!videoEl) {
      videoEl = document.createElement('video');
      videoEl.id = 'agy-dynamic-video';
      applyViewportBox(videoEl, -999999);
      setImp(videoEl, 'display', 'block');
      setImp(videoEl, 'pointer-events', 'none');
      videoEl.autoplay = true;
      videoEl.loop = true;
      videoEl.muted = true;
      videoEl.defaultMuted = true;
      videoEl.playsInline = true;
      videoEl.preload = 'auto';
      videoEl.setAttribute('muted', '');
      videoEl.setAttribute('autoplay', '');
      videoEl.setAttribute('loop', '');
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('preload', 'auto');
      videoEl.style.opacity = '1';
      videoEl.style.transition = 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)';

      if (document.body) {
        document.body.prepend(videoEl);
      } else {
        const parent = document.documentElement || document.head;
        if (parent) parent.appendChild(videoEl);
        document.addEventListener('DOMContentLoaded', () => {
          if (videoEl && document.body && videoEl.parentNode !== document.body) {
            document.body.prepend(videoEl);
          }
        }, { once: true });
      }
    } else if (document.body && videoEl.parentNode !== document.body) {
      applyViewportBox(videoEl, -999999);
      document.body.prepend(videoEl);
    }

    applyVideoGeometry();

    const hasUnderlyingLayer = !!(document.getElementById('agy-dynamic-scene') || document.getElementById('agy-dynamic-iframe'));
    const onPlayReady = () => {
      if (videoEl && videoEl.style.opacity !== '1') {
        requestAnimationFrame(() => {
          if (videoEl) videoEl.style.opacity = '1';
        });
      }
      if (document.getElementById('agy-dynamic-scene') || document.getElementById('agy-dynamic-iframe')) {
        setTimeout(() => {
          destroySceneEl();
          destroyWebEl();
        }, 120);
      }
    };

    const safePlay = () => {
      if (!videoEl || !enableVideo || (videoEl.dataset && videoEl.dataset.bootPaused === '1')) return;
      videoEl.muted = true;
      videoEl.defaultMuted = true;
      const p = videoEl.play();
      if (p && typeof p.then === 'function') {
        p.then(onPlayReady).catch(() => {
          // 针对 Windows Chromium Background Media 节电机制拦截 (AbortError):
          // 1. 微任务与 rAF 延迟微重试 (避开 DOM 挂载同步阶段的省电判定)
          requestAnimationFrame(() => {
            if (videoEl && videoEl.paused && enableVideo && (!videoEl.dataset || videoEl.dataset.bootPaused !== '1')) {
              videoEl.play().then(onPlayReady).catch(() => {});
            }
          });
          // 2. 挂载全局一次性交互唤醒兜底 (用户点击下拉框或页面任意处即刻恢复播放)
          const resumeOnInteraction = () => {
            if (videoEl && videoEl.paused && enableVideo && (!videoEl.dataset || videoEl.dataset.bootPaused !== '1')) {
              videoEl.play().then(onPlayReady).catch(() => {});
            }
            window.removeEventListener('pointerdown', resumeOnInteraction, true);
            window.removeEventListener('click', resumeOnInteraction, true);
            window.removeEventListener('keydown', resumeOnInteraction, true);
          };
          window.addEventListener('pointerdown', resumeOnInteraction, { once: true, capture: true });
          window.addEventListener('click', resumeOnInteraction, { once: true, capture: true });
          window.addEventListener('keydown', resumeOnInteraction, { once: true, capture: true });
        });
      }
    };

    // 设置或更新视频源（优先经 loopback blob 缓存加载，彻底消除 Chromium 152 的 15s subresource 卡死）
    const currentLogicalPath = normalizeVideoSrc((videoEl.dataset && videoEl.dataset.agyLogicalSrc) || videoEl.src);
    const needsAssign = videoUrl && (
      currentLogicalPath !== targetPath ||
      (!videoEl.src && (!videoEl.dataset || videoEl.dataset.agyMediaLoading !== '1'))
    );
    if (needsAssign) {
      if (hasUnderlyingLayer && videoEl) {
        videoEl.style.opacity = '0';
      }
      assignMediaElementSrc(videoEl, videoUrl, {
        maxBytes: 16 * 1024 * 1024,
        onAssigned: () => {
          if (isDestroyed || !videoEl) return;
          try { videoEl.load(); } catch (_) {}
          if (videoEl.readyState >= 2) {
            onPlayReady();
          }
          if (enableVideo && (!videoEl.dataset || videoEl.dataset.bootPaused !== '1')) {
            safePlay();
          }
        }
      });
    }

    if (!videoEl.__agyBound) {
      videoEl.__agyBound = true;
      const onDataReady = () => {
        onPlayReady();
        // 元数据就绪后补一次几何收敛：blur 模式下模糊层需要真实的 currentSrc 才能复制
        if (videoEl && videoEl.dataset.agyGeomReady !== '1') {
          videoEl.dataset.agyGeomReady = '1';
          applyVideoGeometry();
        }
        if (videoEl && videoEl.paused && enableVideo && (!videoEl.dataset || videoEl.dataset.bootPaused !== '1')) {
          safePlay();
        }
      };
      videoEl.addEventListener('loadedmetadata', onDataReady);
      videoEl.addEventListener('loadeddata', onDataReady);
      videoEl.addEventListener('canplay', onDataReady);
      videoEl.addEventListener('canplaythrough', onDataReady);
      videoEl.addEventListener('playing', onPlayReady);
      videoEl.addEventListener('timeupdate', onPlayReady);
      videoEl.addEventListener('error', () => {
        if (videoEl && videoEl.dataset && videoEl.dataset.agyBlobRetried !== '1' && String(videoEl.src || '').startsWith('blob:') && videoUrl) {
          videoEl.dataset.agyBlobRetried = '1';
          videoEl.src = videoUrl;
          try { videoEl.load(); } catch (_) {}
        }
      });
    }

    // 立即触发一次播放尝试
    if (videoEl.readyState >= 2 && !videoEl.paused) {
      onPlayReady();
    } else if (!videoEl.dataset || (videoEl.dataset.agyMediaLoading !== '1' && videoEl.dataset.bootPaused !== '1')) {
      safePlay();
    }

    // 几何控制器介入：尺寸与 object-fit 不再依赖 glass-theme.css 是否成功注入
    applyVideoGeometry();
    ensureStyle();
    return videoEl;
  }

  // 挂载/卸载动态壁纸（按 sourceType 自动路由到视频 / 网页 / 场景适配器）
  function mountVideo() {
    if (isDestroyed) return null;
    ensureStyle();
    syncTitleBarOverlay();
    return mountMedia(true);
  }

  mountVideo();

  // ==========================================================
  // 性能守卫：窗口失焦 / 最小化时挂起解码与合成，回到前台瞬间平滑唤醒
  // ==========================================================
  let suspendTimer = null;
  let suspended = false;

  function suspendMedia() {
    if (suspended) return;
    suspended = true;
    const v = document.getElementById('agy-dynamic-video');
    if (v) {
      try {
        v.dataset.agySuspended = '1';
        v.pause();
      } catch (_) {}
    }
    const f = document.getElementById('agy-dynamic-iframe');
    if (f) {
      f.style.visibility = 'hidden';
      try {
        f.contentWindow?.postMessage({ type: 'agy-wallpaper-pause' }, '*');
      } catch (_) {}
    }
    if (sceneRendererInstance && !shouldDeferWallpaperForBoot()) {
      try { sceneRendererInstance.pause(); } catch (_) {}
    }
    const audio = document.getElementById('agy-dynamic-audio');
    if (audio) {
      try { audio.pause(); } catch (_) {}
    }
  }

  function resumeMedia() {
    if (!suspended) return;
    suspended = false;
    const v = document.getElementById('agy-dynamic-video');
    if (v && v.dataset.agySuspended === '1') {
      delete v.dataset.agySuspended;
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    const f = document.getElementById('agy-dynamic-iframe');
    if (f) {
      f.style.visibility = 'visible';
      try {
        f.contentWindow?.postMessage({ type: 'agy-wallpaper-resume' }, '*');
      } catch (_) {}
    }
    if (sceneRendererInstance && !shouldDeferWallpaperForBoot()) {
      try { sceneRendererInstance.resume(); } catch (_) {}
    }
    const audio = document.getElementById('agy-dynamic-audio');
    if (audio && audioEnabled) {
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  }

  function onMediaVisibilityChange() {
    if (isDestroyed) return;
    if (document.hidden || document.visibilityState === 'hidden') {
      suspendMedia();
    } else {
      resumeMedia();
    }
  }

  function onMediaWindowBlur() {
    if (isDestroyed) return;
    clearTimeout(suspendTimer);
    // 轻微延迟，避免点击 DevTools / 系统弹窗造成的抖动式挂起
    suspendTimer = setTimeout(() => {
      if (document.visibilityState === 'hidden') suspendMedia();
    }, 1200);
  }

  function onMediaWindowFocus() {
    clearTimeout(suspendTimer);
    resumeMedia();
  }

  document.addEventListener('visibilitychange', onMediaVisibilityChange);
  window.addEventListener('blur', onMediaWindowBlur);
  window.addEventListener('focus', onMediaWindowFocus);

  // 4. 用户提问气泡智能折叠/展开胶囊按钮与防遮挡管理 (遵照 floating_user_bubble_spec.md v1.2.0)
  function updateCollapseBtnIcon(btn, isCollapsed) {
    if (isCollapsed) {
      btn.title = '展开提问';
      btn.setAttribute('aria-label', '展开提问');
      btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';
    } else {
      btn.title = '收起提问';
      btn.setAttribute('aria-label', '收起提问');
      btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg>';
    }
  }

  let bubbleObserver = null;
  function getBubbleObserver() {
    if (!bubbleObserver) {
      bubbleObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            enhanceSingleBubble(entry.target);
            bubbleObserver.unobserve(entry.target);
          }
        });
      }, {
        rootMargin: '120px 0px 120px 0px',
        threshold: 0
      });
      window.__agyBubbleObserver = bubbleObserver;
    }
    return bubbleObserver;
  }

  const USER_STEP_SELECTOR = '[data-testid="user-input-step"], div.group\\/user-input-step, div[class*="group/user-input-step"]';
  const pendingDirtyUserSteps = new Set();

  function findBubbleCardTarget(step) {
    const outerGroup = step.querySelector('.max-w-\\[80\\%\\]');
    const isIgnoredNode = (el) => {
      if (!el) return true;
      if (el.classList && el.classList.contains('user-input-buttons-container')) return true;
      if (el.closest && (el.closest('[data-testid="user-message-media-scroll"]') || el.closest('.user-input-buttons-container'))) return true;
      return false;
    };
    const pickFirstValid = (selector) => {
      const list = step.querySelectorAll(selector);
      for (const el of list) {
        if (!isIgnoredNode(el)) return el;
      }
      return null;
    };

    const bubbleFrame = pickFirstValid('.agy-user-bubble-frame') ||
                        pickFirstValid('[data-testid="lifted-context-menu-trigger"]') ||
                        pickFirstValid('div.relative.p-px.rounded-xl.bg-card-border') ||
                        pickFirstValid('[data-testid="user-message-bubble"]') ||
                        pickFirstValid('.bg-card');

    return { outerGroup, card: bubbleFrame || outerGroup || step };
  }

  function extractUserBubbleText(step) {
    // 严格只从正文节点读取文本，禁止回退到 step.textContent 误读时间戳与操作栏
    const isIgnored = (el) => !el || (el.closest && (
      el.closest('[data-testid="user-message-media-scroll"]') ||
      el.closest('[data-testid="user-message-actions"]') ||
      el.closest('.user-input-buttons-container') ||
      el.closest('.user-bubble-toggle-btn') ||
      el.closest('.agy-user-collapse-btn')
    ));
    const candidates = Array.from(
      step.querySelectorAll('[data-quotable="true"], .whitespace-pre-wrap, .user-bubble-text')
    ).filter(el => !isIgnored(el));

    if (candidates.length > 0) {
      const topLevel = candidates.filter(el => !candidates.some(other => other !== el && other.contains(el)));
      return topLevel.map(el => el.textContent || '').join('\n').trim();
    }

    const contentEl = step.querySelector('[data-testid="user-message-content"], .user-bubble-content');
    if (contentEl && !isIgnored(contentEl)) {
      return (contentEl.textContent || '').trim();
    }
    return '';
  }

  function enhanceSingleBubble(step) {
    if (!step || step.classList.contains('user-input-buttons-container')) return;

    const { outerGroup, card } = findBubbleCardTarget(step);

    // 清理旧版曾挂在外层 max-w-[80%] 或其他回退容器上的 .user-bubble-card 与折叠按钮，保证图片/文件始终独立在气泡外上方
    if (outerGroup && outerGroup !== card) {
      outerGroup.classList.remove('user-bubble-card');
      outerGroup.removeAttribute('data-user-collapsed');
      outerGroup.removeAttribute('data-has-text');
    }
    step.querySelectorAll('.user-bubble-card').forEach(el => {
      if (el !== card) {
        el.classList.remove('user-bubble-card');
        el.removeAttribute('data-user-collapsed');
        el.removeAttribute('data-has-text');
      }
    });
    step.querySelectorAll('.user-bubble-toggle-btn, .agy-user-collapse-btn').forEach(b => {
      if (!card || b.parentElement !== card) b.remove();
    });

    if (card && card !== step && !card.classList.contains('user-bubble-card')) {
      card.classList.add('user-bubble-card');
    }

    // 若用户正在内联编辑该条消息，立即解除折叠与收起限制，待退出编辑后重新评估
    if (step.querySelector('[contenteditable="true"], textarea')) {
      step.removeAttribute('data-agy-enhanced');
      step.removeAttribute('data-user-collapsed');
      step.setAttribute('data-user-collapsible', 'false');
      if (card) {
        card.removeAttribute('data-user-collapsed');
      }
      step.querySelectorAll('.user-bubble-toggle-btn, .agy-user-collapse-btn').forEach(b => b.remove());
      return;
    }

    // 纯内存瞬时判定：换行数与字数，0 次读取 scrollHeight 避免强制回流
    const textContent = extractUserBubbleText(step);
    const lineCount = textContent.split(/\r?\n/).filter(Boolean).length;
    const hasText = textContent.length > 0;

    // 仅对真正偏长的纯文本启用折叠按钮，不再因附带图片/文件而强制折叠短文本
    let isLongContent = false;
    if (hasText && (lineCount > 3 || textContent.length > 100)) {
      isLongContent = true;
    }

    if (step.getAttribute('data-agy-enhanced') === 'true' &&
        step.getAttribute('data-has-text') === String(hasText) &&
        step.getAttribute('data-user-collapsible') === String(isLongContent)) {
      const hasBtn = !!(card && card.querySelector('.user-bubble-toggle-btn, .agy-user-collapse-btn'));
      if (hasBtn === isLongContent) {
        if (isLongContent && card) {
          const collapsedState = step.getAttribute('data-user-collapsed') === 'true';
          if (card.getAttribute('data-user-collapsed') !== String(collapsedState)) {
            card.setAttribute('data-user-collapsed', String(collapsedState));
          }
        }
        return;
      }
    }

    step.setAttribute('data-agy-enhanced', 'true');
    step.setAttribute('data-user-collapsible', String(isLongContent));
    step.setAttribute('data-has-text', String(hasText));
    if (card) {
      card.setAttribute('data-has-text', String(hasText));
    }

    if (!isLongContent) {
      step.removeAttribute('data-user-collapsed');
      if (card) card.removeAttribute('data-user-collapsed');
      const existingBtn = card.querySelector('.user-bubble-toggle-btn, .agy-user-collapse-btn');
      if (existingBtn) existingBtn.remove();
      return;
    }

    if (!step.hasAttribute('data-user-collapsed')) {
      step.setAttribute('data-user-collapsed', 'true');
    }
    const currentCollapsed = step.getAttribute('data-user-collapsed') === 'true';
    if (card) card.setAttribute('data-user-collapsed', String(currentCollapsed));

    let btn = card.querySelector('.user-bubble-toggle-btn, .agy-user-collapse-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'user-bubble-toggle-btn agy-user-collapse-btn';
      btn.setAttribute('type', 'button');
      btn.onclick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        const isCollapsed = step.getAttribute('data-user-collapsed') === 'true';
        const nextState = !isCollapsed;
        step.setAttribute('data-user-collapsed', String(nextState));
        if (card) card.setAttribute('data-user-collapsed', String(nextState));
        updateCollapseBtnIcon(btn, nextState);
      };
      card.appendChild(btn);
    }
    updateCollapseBtnIcon(btn, currentCollapsed);
  }

  function enhanceUserBubbles() {
    if (isDestroyed) return;
    // 视口感知懒加载：未增强节点或文本发生变更的脏节点均交给 IntersectionObserver 评估
    const userSteps = document.querySelectorAll(USER_STEP_SELECTOR);
    const hasIO = typeof IntersectionObserver === 'function';
    const observer = hasIO ? getBubbleObserver() : null;
    if (userSteps.length) {
      userSteps.forEach(step => {
        if (step.classList.contains('user-input-buttons-container')) return;
        const isDirty = pendingDirtyUserSteps.has(step);
        if (!isDirty && step.getAttribute('data-agy-enhanced') === 'true') return;
        if (step.closest && step.closest('[data-agy-lazy-page="hidden"]')) return;
        pendingDirtyUserSteps.delete(step);
        if (observer) {
          observer.observe(step);
        } else {
          enhanceSingleBubble(step);
        }
      });
    }
    pendingDirtyUserSteps.clear();
  }

  let bubbleRaf = null;
  let bubbleRafIsTimer = false;
  function scheduleEnhanceUserBubbles() {
    if (isDestroyed || bubbleRaf !== null) return;
    const run = () => {
      bubbleRaf = null;
      bubbleRafIsTimer = false;
      enhanceUserBubbles();
    };
    if (typeof requestAnimationFrame === 'function') {
      bubbleRafIsTimer = false;
      bubbleRaf = requestAnimationFrame(run);
    } else {
      bubbleRafIsTimer = true;
      bubbleRaf = setTimeout(run, 0);
    }
  }
  if (!shouldDeferWallpaperForBoot()) {
    scheduleEnhanceUserBubbles();
  }

  // ========================================================
  // 4.5 官方原生会话切换过渡与原生 Loading 引擎 (Native Session Switch Transition)
  // 1. 常驻独立 GPU 合成层单例 Overlay，零创建销毁开销，纯合成器透明度切换
  // 2. pointerdown / mousedown 超前第 0 毫秒感知介入（比 click 早 150ms+，先于 React 任何渲染长任务）
  // 3. 点击瞬间零同步重排（No Forced Reflow），100% 官方原生 progress_activity 灰圆圈秒开即转
  // 4. 新会话挂载就绪后以 0.12s 平滑淡出，彻底告别“先卡一会才出现 loading”
  // ========================================================
  function createSessionTransitionManager() {
    let currentObservedContainer = null;
    let containerObserver = null;
    let isSessionSwitching = false;
    let sessionSwitchTimeout = null;
    let loadingStartTime = 0;
    let targetSessionId = null;
    const MIN_TRANSITION_TIME = 150; // 微妙平滑阈值

    // 1. 常驻单例原生 Loading 节点（预置独立合成层，零 DOM 解析创建开销）
    function ensureOverlay() {
      let el = document.getElementById('agy-session-loader-overlay');
      if (!el) {
        el = document.createElement('div');
        el.className = 'agy-session-loader-overlay';
        el.id = 'agy-session-loader-overlay';
        el.setAttribute('aria-hidden', 'true');
        // 关键绝对物理防线：内联注入绝对定位与隐匿安全样式，在任何 CSS 加载延迟或缺失情况下坚决防止作为普通流 static 块级元素撑开 body 视口！
        el.style.cssText = 'position:fixed!important;top:0!important;right:0!important;bottom:0!important;left:var(--agy-sidebar-right, 354px)!important;display:flex!important;align-items:center!important;justify-content:center!important;pointer-events:none!important;user-select:none!important;opacity:0!important;visibility:hidden!important;z-index:99999!important;transform:translateZ(0)!important;';
        el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 -960 960 960" fill="currentColor" class="animate-spin text-muted-foreground shrink-0 opacity-70" data-testid="status-loading-spinner" aria-label="Loading session"><path d="M332.55-129.9q-69.29-29.9-121.02-81.63T129.9-332.55T100-480.35t29.96-147.5t81.58-120.61t121.04-81.58T480-860q12.75,0 21.37,8.63T510-829.99t-8.62,21.37T480-800q-133,0-226.5,93.5T160-480t93.5,226.5T480-160t226.5-93.5T800-480q0-12.77 8.63-21.38T830.01-510t21.37,8.62T860-480q0,77.99-29.96,147.42T748.46-211.54T627.85-129.96T480.35-100t-147.8-29.9Z"/></svg>';
      }
      if (!el.isConnected) {
        const mountRoot = document.body || document.documentElement;
        if (mountRoot) mountRoot.appendChild(el);
      }
      return el;
    }

    // 2. 侧边栏宽度异步解耦缓存（严禁在用户点击瞬间调用 getBoundingClientRect 触发重排！）
    function syncSidebarRight() {
      try {
        const sidebar = document.querySelector('[role="navigation"]') ||
                        document.querySelector('[data-testid="conversation-row-sidebar"]')?.closest('[role="navigation"]') ||
                        document.querySelector('nav');
        if (sidebar) {
          const rect = sidebar.getBoundingClientRect();
          if (rect.width > 50) {
            document.documentElement.style.setProperty('--agy-sidebar-right', `${Math.round(rect.right)}px`);
          }
        }
      } catch (_) {}
    }
    syncSidebarRight();
    window.addEventListener('resize', syncSidebarRight, { passive: true });

    function getSessionIdFromUrl(url = window.location.href) {
      if (!url) return null;
      const m = url.match(/\/c\/([a-zA-Z0-9_-]+)/);
      return m ? m[1] : null;
    }

    function findMessageContainer() {
      return document.querySelector('.relative.flex.flex-col.gap-y-3') ||
             document.querySelector('[data-testid="user-input-step"]')?.parentElement;
    }

    // 零开销纯合成器状态切换
    function showSessionLoading() {
      const el = ensureOverlay();
      if (el) {
        el.classList.add('agy-loader-active');
        el.style.opacity = '1';
        el.style.visibility = 'visible';
      }
    }

    function hideSessionLoading() {
      clearTimeout(sessionSwitchTimeout);
      const el = document.getElementById('agy-session-loader-overlay');
      if (el) {
        el.classList.remove('agy-loader-active');
        el.style.opacity = '0';
        el.style.visibility = 'hidden';
      }
    }

    function startSessionSwitch(nextSessionId) {
      if (typeof shouldDeferWallpaperForBoot === 'function' && shouldDeferWallpaperForBoot()) {
        return;
      }

      if (!nextSessionId) return;
      const currentId = getSessionIdFromUrl(window.location.href);
      if (nextSessionId === currentId && !isSessionSwitching) return;

      // 核心：第 0 毫秒纯合成器秒级呼出！在 React 和任何主线程长任务介入前即刻上屏！
      isSessionSwitching = true;
      targetSessionId = nextSessionId;
      loadingStartTime = performance.now();

      showSessionLoading();

      // 3 秒安全兜底定时器（防止极端异常导致假死）
      clearTimeout(sessionSwitchTimeout);
      sessionSwitchTimeout = setTimeout(() => {
        endSessionSwitch();
      }, 3000);
    }

    function endSessionSwitch() {
      clearTimeout(sessionSwitchTimeout);
      hideSessionLoading();
      isSessionSwitching = false;
      targetSessionId = null;
    }

    function requestEndSessionSwitch() {
      if (!isSessionSwitching) return;
      const elapsed = performance.now() - loadingStartTime;
      const remaining = Math.max(0, MIN_TRANSITION_TIME - elapsed);
      clearTimeout(sessionSwitchTimeout);
      if (remaining > 0) {
        sessionSwitchTimeout = setTimeout(() => {
          endSessionSwitch();
        }, remaining);
      } else {
        endSessionSwitch();
      }
    }

    function cleanLegacyPaginationAttributes(container) {
      if (!container) return;
      container.removeAttribute('data-agy-lazy-page');
      container.querySelectorAll('[data-agy-lazy-page], [data-agy-revealed]').forEach(el => {
        el.removeAttribute('data-agy-lazy-page');
        el.removeAttribute('data-agy-revealed');
      });
      const w = container.querySelector('.agy-load-more-container');
      if (w) w.remove();
    }

    function attachContainerObserver(container) {
      if (!container || container === currentObservedContainer) return;
      if (containerObserver) {
        try { containerObserver.disconnect(); } catch (e) {}
      }
      currentObservedContainer = container;
      cleanLegacyPaginationAttributes(container);

      containerObserver = new MutationObserver(() => {
        cleanLegacyPaginationAttributes(container);
        if (isSessionSwitching) {
          requestAnimationFrame(() => {
            requestEndSessionSwitch();
          });
        }
      });
      containerObserver.observe(container, { childList: true });
    }

    function checkSessionState() {
      const container = findMessageContainer();
      if (!container) return;

      cleanLegacyPaginationAttributes(container);
      attachContainerObserver(container);

      if (isSessionSwitching) {
        requestAnimationFrame(() => {
          requestEndSessionSwitch();
        });
      }
      if (window.__agyNavReserveController && typeof window.__agyNavReserveController.sync === 'function') {
        window.__agyNavReserveController.sync();
      }
    }

    // 关键优化：pointerdown / mousedown / click 统一超前感知触发！
    // 用户手指按下鼠标第一微秒立即调起 loading，绝不在松开 click 后才卡顿响应！
    function handleSessionTrigger(e) {
      if (!e || !e.target || typeof e.target.closest !== 'function') return;
      const row = (
        e.target.closest('[data-testid="conversation-row-sidebar"]') ||
        e.target.closest('[role="navigation"] a[href*="/c/"]') ||
        e.target.closest('a[href^="/c/"]')
      );
      if (!row) return;

      let targetId = row.getAttribute('data-cascade-id');
      if (!targetId) {
        const link = row.tagName === 'A' ? row : row.querySelector('a[href*="/c/"]');
        if (link) {
          const href = link.getAttribute('href') || link.href;
          targetId = getSessionIdFromUrl(href);
        }
      }

      if (targetId) {
        const currentId = getSessionIdFromUrl(window.location.href);
        if (targetId !== currentId) {
          showSessionLoading();
          startSessionSwitch(targetId);
        }
      }
    }

    if (window.__agySessionTriggerHandler) {
      document.removeEventListener('pointerdown', window.__agySessionTriggerHandler, true);
      document.removeEventListener('mousedown', window.__agySessionTriggerHandler, true);
      document.removeEventListener('click', window.__agySessionTriggerHandler, true);
    }
    window.__agySessionTriggerHandler = handleSessionTrigger;
    document.addEventListener('pointerdown', handleSessionTrigger, true);
    document.addEventListener('mousedown', handleSessionTrigger, true);
    document.addEventListener('click', handleSessionTrigger, true);

    // 劫持路由切换以实现秒级响应
    window.__agyOnHistoryTransition = function(targetUrl) {
      const targetId = getSessionIdFromUrl(targetUrl);
      if (targetId) {
        startSessionSwitch(targetId);
        requestAnimationFrame(checkSessionState);
      }
    };

    if (!window.__agyPaginationRouteHooked) {
      window.__agyPaginationRouteHooked = true;
      const originalPushState = history.pushState;
      if (originalPushState) {
        history.pushState = function(...args) {
          if (typeof window.__agyOnHistoryTransition === 'function') {
            window.__agyOnHistoryTransition(args[2]);
          }
          const res = originalPushState.apply(this, args);
          requestAnimationFrame(checkSessionState);
          return res;
        };
      }
      const originalReplaceState = history.replaceState;
      if (originalReplaceState) {
        history.replaceState = function(...args) {
          if (typeof window.__agyOnHistoryTransition === 'function') {
            window.__agyOnHistoryTransition(args[2]);
          }
          const res = originalReplaceState.apply(this, args);
          requestAnimationFrame(checkSessionState);
          return res;
        };
      }
      window.addEventListener('popstate', () => {
        if (typeof window.__agyOnHistoryTransition === 'function') {
          window.__agyOnHistoryTransition(window.location.href);
        }
        requestAnimationFrame(checkSessionState);
      });
    }

    return {
      check: checkSessionState,
      showLoading: showSessionLoading,
      hideLoading: hideSessionLoading,
      destroy: () => {
        clearTimeout(sessionSwitchTimeout);
        hideSessionLoading();
        window.removeEventListener('resize', syncSidebarRight);
        if (containerObserver) {
          try { containerObserver.disconnect(); } catch (e) {}
          containerObserver = null;
        }
        if (window.__agySessionTriggerHandler) {
          document.removeEventListener('pointerdown', window.__agySessionTriggerHandler, true);
          document.removeEventListener('mousedown', window.__agySessionTriggerHandler, true);
          document.removeEventListener('click', window.__agySessionTriggerHandler, true);
          window.__agySessionTriggerHandler = null;
        }
        currentObservedContainer = null;
        const c = findMessageContainer();
        if (c) {
          c.removeAttribute('data-agy-session-switching');
          cleanLegacyPaginationAttributes(c);
        }
      }
    };
  }

  if (window.__agyPaginationEngine) {
    try { window.__agyPaginationEngine.destroy(); } catch (e) {}
    window.__agyPaginationEngine = null;
  }
  const paginationEngine = createSessionTransitionManager();
  window.__agyPaginationEngine = paginationEngine;
  paginationEngine.check();

  // 展开侧边栏或窄窗下自动为左侧对话节点导览轨保留呼吸间距，避免原生因间隙 < 40px 隐藏圆点
  function createConversationNavReserveController() {
    const observedTargets = new WeakSet();
    let navResizeObserver = null;
    let syncRaf = null;
    let nudgeTimer = null;

    function nudgeRailIfStale(cv) {
      if (isDestroyed || !cv) return;
      const navRail = cv.querySelector('[data-testid="conversation-navigator"]');
      const vp = cv.querySelector('[data-testid="autoscroll-viewport"]');
      const ga = vp ? vp.firstElementChild : null;
      if (!navRail || !ga) return;
      if (navRail.getAttribute('data-fits') !== 'false') return;
      if (navRail.getAttribute('data-too-short') === 'true') return;
      const gap = ga.getBoundingClientRect().left - navRail.getBoundingClientRect().right;
      if (gap >= 40 && navRail.style) {
        // 某些中间窗宽下 Ga 宽度不变仅水平平移，原生 ResizeObserver 不会自动触发；微调 0.01rem 并在下一帧恢复以唤醒原生状态同步
        navRail.style.width = '1.76rem';
        requestAnimationFrame(() => {
          if (!isDestroyed && navRail && navRail.style) {
            navRail.style.width = '';
          }
        });
      }
    }

    function evaluateConversationView(cv) {
      if (!cv || typeof cv.querySelector !== 'function') return;
      const navRail = cv.querySelector('[data-testid="conversation-navigator"]');
      const vp = cv.querySelector('[data-testid="autoscroll-viewport"]');
      const ga = vp ? vp.firstElementChild : null;

      if (!navRail || !vp || !ga || navRail.getAttribute('data-too-short') === 'true') {
        if (cv.hasAttribute('data-agy-nav-reserve')) {
          cv.removeAttribute('data-agy-nav-reserve');
        }
        return;
      }

      const vpWidth = vp.clientWidth || vp.getBoundingClientRect().width;
      if (!vpWidth || vpWidth <= 200) {
        if (cv.hasAttribute('data-agy-nav-reserve')) {
          cv.removeAttribute('data-agy-nav-reserve');
        }
        return;
      }

      const vpCS = getComputedStyle(vp);
      const padRight = parseFloat(vpCS.paddingRight) || 16;
      const gaCS = getComputedStyle(ga);
      const maxWStr = gaCS.maxWidth || '';
      const maxW = (!maxWStr || maxWStr === 'none' || maxWStr.endsWith('%'))
        ? Infinity
        : parseFloat(maxWStr);
      const basePadLeft = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const naturalGaLeft = Number.isFinite(maxW)
        ? basePadLeft + Math.max(0, (vpWidth - basePadLeft - padRight - maxW) / 2)
        : basePadLeft;
      const railWidth = navRail.getBoundingClientRect().width || 28;
      const needsReserve = (naturalGaLeft - railWidth) < 44;

      if (needsReserve) {
        if (cv.getAttribute('data-agy-nav-reserve') !== 'true') {
          cv.setAttribute('data-agy-nav-reserve', 'true');
        }
        if (navRail.getAttribute('data-fits') === 'false') {
          clearTimeout(nudgeTimer);
          nudgeTimer = setTimeout(() => nudgeRailIfStale(cv), 560);
        }
      } else if (cv.hasAttribute('data-agy-nav-reserve')) {
        cv.removeAttribute('data-agy-nav-reserve');
      }
    }

    function sync() {
      if (isDestroyed) return;
      const views = document.querySelectorAll('[data-testid="conversation-view"]');
      if (!views.length) return;
      if (typeof ResizeObserver === 'function' && !navResizeObserver) {
        navResizeObserver = new ResizeObserver(() => {
          if (syncRaf) return;
          syncRaf = requestAnimationFrame(() => {
            syncRaf = null;
            sync();
          });
        });
      }
      views.forEach((cv) => {
        const vp = cv.querySelector('[data-testid="autoscroll-viewport"]');
        const navRail = cv.querySelector('[data-testid="conversation-navigator"]');
        if (navResizeObserver) {
          if (!observedTargets.has(cv)) {
            observedTargets.add(cv);
            navResizeObserver.observe(cv);
          }
          if (vp && !observedTargets.has(vp)) {
            observedTargets.add(vp);
            navResizeObserver.observe(vp);
          }
          if (navRail && !observedTargets.has(navRail)) {
            observedTargets.add(navRail);
            navResizeObserver.observe(navRail);
          }
        }
        evaluateConversationView(cv);
      });
    }

    function destroy() {
      clearTimeout(nudgeTimer);
      nudgeTimer = null;
      if (syncRaf) {
        cancelAnimationFrame(syncRaf);
        syncRaf = null;
      }
      if (navResizeObserver) {
        try { navResizeObserver.disconnect(); } catch (_) {}
        navResizeObserver = null;
      }
      document.querySelectorAll('[data-agy-nav-reserve]').forEach((el) => {
        el.removeAttribute('data-agy-nav-reserve');
      });
    }

    return { sync, destroy };
  }

  if (window.__agyNavReserveController) {
    try { window.__agyNavReserveController.destroy(); } catch (e) {}
    window.__agyNavReserveController = null;
  }
  const navReserveController = createConversationNavReserveController();
  window.__agyNavReserveController = navReserveController;
  navReserveController.sync();
  if (window.__agyWallpaperObserver) {
    try { window.__agyWallpaperObserver.disconnect(); } catch (e) {}
    window.__agyWallpaperObserver = null;
  }
  if (window.__agyBubbleObserver) {
    try { window.__agyBubbleObserver.disconnect(); } catch (e) {}
    window.__agyBubbleObserver = null;
  }

  let observerDebounceTimer = null;
  const unifiedObserver = new MutationObserver((mutations) => {
    if (isDestroyed) return;

    // 关键优化：若所有变更均来自侧边栏内部的虚拟列表滚动，严禁触发长会话气泡扫描，避免主线程抖动
    const isOnlySidebar = mutations.every(m => {
      const el = m.target;
      return el && el.closest && el.closest('[role="navigation"]');
    });
    if (isOnlySidebar) return;

    // 忽略仅由折叠胶囊按钮本身引起的 DOM 变更，杜绝自激循环
    const isOwnCollapseMutation = (m) => {
      const nodes = [...Array.from(m.addedNodes || []), ...Array.from(m.removedNodes || [])];
      return nodes.length > 0 && nodes.every(n => n && n.nodeType === 1 && n.classList && (
        n.classList.contains('agy-user-collapse-btn') || n.classList.contains('user-bubble-toggle-btn')
      ));
    };
    const effectiveMutations = mutations.filter(m => !isOwnCollapseMutation(m));
    if (!effectiveMutations.length) return;

    for (const m of effectiveMutations) {
      const targetEl = m.target && m.target.nodeType === 1 ? m.target : m.target?.parentElement;
      const dirtyStep = targetEl && targetEl.closest ? targetEl.closest(USER_STEP_SELECTOR) : null;
      if (dirtyStep && !dirtyStep.classList.contains('user-input-buttons-container')) {
        pendingDirtyUserSteps.add(dirtyStep);
      }
    }

    if (observerDebounceTimer) return;
    observerDebounceTimer = setTimeout(() => {
      observerDebounceTimer = null;
      if (isDestroyed) return;

      const cfg = (window.__agySkinBridge && window.__agySkinBridge.getConfig()) || window.__AG_SKIN_CONFIG__ || {};
      if (!isWallpaperSkinActive(cfg)) return;

      // 若处于开屏动画播放期间，严禁补挂动态壁纸
      if (shouldDeferWallpaperForBoot()) {
        scheduleEnhanceUserBubbles();
        syncTitleBarOverlay();
        return;
      }
      const needVideo = currentMode() !== 'none';
      const hasVid = !!document.getElementById('agy-dynamic-video') ||
                     !!document.getElementById('agy-dynamic-iframe') ||
                     !!document.getElementById('agy-dynamic-scene');
      const styleEl = document.getElementById('agy-dynamic-wallpaper-style');
      const hasStyle = !!styleEl;
      if ((needVideo && !hasVid) || !hasStyle) {
        mountVideo();
      } else {
        if (currentMode() === 'scene') {
          const sceneStyleEl = document.getElementById('agy-scene-style');
          if (document.head && (!sceneStyleEl || sceneStyleEl.parentElement !== document.head)) {
            ensureSceneStyle();
          }
        }
        if (document.head && styleEl.parentElement !== document.head) {
          ensureStyle();
        } else {
          ensureStyleOrderAfterHeadSiblings(styleEl);
        }
        flushDomRehomes();
      }
      scheduleEnhanceUserBubbles();
      if (paginationEngine) paginationEngine.check();
      if (navReserveController) navReserveController.sync();
      syncTitleBarOverlay();
    }, 180);
  });

  const rootToObserve = document.body || document.documentElement;
  if (rootToObserve) {
    unifiedObserver.observe(rootToObserve, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-theme']
    });
  }
  // ==========================================================
  // 智能能效守护：最小化 / 彻底隐藏时优雅挂起 WebGL 循环，回到前台瞬间唤醒
  // 保持 M4 / Apple Silicon 及所有 CPU/GPU 冰凉运行（空闲时占用 < 3%）
  // ==========================================================
  let energyDebounceTimer = null;
  function syncSceneEnergyProfile() {
    if (!sceneRendererInstance || isDestroyed) return;
    // 仅在开屏动画真正阻塞期间跳过暂停，确保无论 bootAnimation 是否开启都能在隐藏时正常降载节能
    if (shouldDeferWallpaperForBoot()) return;

    if (energyDebounceTimer) clearTimeout(energyDebounceTimer);
    energyDebounceTimer = setTimeout(() => {
      energyDebounceTimer = null;
      if (!sceneRendererInstance || isDestroyed) return;
      if (document.hidden || (document.visibilityState && document.visibilityState === 'hidden')) {
        try { sceneRendererInstance.pause(); } catch (_) {}
      } else {
        try { sceneRendererInstance.resume(); } catch (_) {}
      }
    }, 120);
  }

  document.addEventListener('visibilitychange', syncSceneEnergyProfile);

  window.__agyWallpaperObserver = unifiedObserver;

  return {
    updateFilters: (b, c) => {
      if (isDestroyed) return;
      if (document.documentElement && document.documentElement.style) {
        document.documentElement.style.setProperty('--agy-bg-brightness', String(b));
        document.documentElement.style.setProperty('--agy-bg-contrast', String(c));
      }
    },
    updateVideoUrl: (newUrl) => {
      if (isDestroyed) return;
      videoUrl = newUrl;
      mountVideo();
    },
    // 阶段五：铺满策略热更新（只重写几何，不重建解码管道，切换零闪烁）
    updateFit: (payload = {}) => {
      if (isDestroyed) return;
      if (payload.fit !== undefined) wallpaperFitSetting = normalizeFitSetting(payload.fit);
      if (payload.fitPosition !== undefined) wallpaperFitPosition = normalizeFitPosition(payload.fitPosition);
      refreshResolvedFit();
      applyMediaGeometry();
    },
    // 多形态素材切换（视频 / 网页 / 场景），供配置变更时统一调用
    updateMedia: (payload = {}) => {
      if (isDestroyed) return;
      if (payload.fit !== undefined) wallpaperFitSetting = normalizeFitSetting(payload.fit);
      if (payload.fitPosition !== undefined) wallpaperFitPosition = normalizeFitPosition(payload.fitPosition);
      if (payload.sourceType !== undefined) sourceType = payload.sourceType || 'video';
      if (payload.wallpaperDir !== undefined) wallpaperDir = payload.wallpaperDir || '';
      if (payload.previewFile !== undefined) previewFile = payload.previewFile || '';
      if (payload.entryFile !== undefined) entryFile = payload.entryFile || '';
      if (payload.webUrl !== undefined) webUrl = payload.webUrl || '';
      if (payload.audioUrl !== undefined) audioUrl = payload.audioUrl || '';
      if (payload.audioEnabled !== undefined) audioEnabled = !!payload.audioEnabled;
      if (payload.videoUrl !== undefined) videoUrl = payload.videoUrl || '';
      if (payload.enabled !== undefined) enableVideo = !!payload.enabled;
      // 阶段八：精细渲染控制与模式解耦
      if (payload.fps !== undefined) {
        fps = Number.isFinite(payload.fps) ? payload.fps : 60;
        syncSceneEnergyProfile();
      }
      if (payload.renderDpr !== undefined) {
        renderDpr = Number.isFinite(payload.renderDpr) ? payload.renderDpr : 1.0;
        if (sceneRendererInstance) {
          try {
            syncSceneDprAndCanvas(sceneRendererInstance, resolveTargetRenderDpr(renderDpr));
          } catch (_) {}
        }
      }
      if (payload.sceneRenderer !== undefined) sceneRenderer = normalizeSceneRenderer(payload.sceneRenderer);
      if (payload.sceneScripts !== undefined) sceneScripts = !!payload.sceneScripts;
      if (payload.wallpaperId !== undefined) wallpaperId = payload.wallpaperId || '';
      if (payload.wallpaperUserProperties !== undefined) wallpaperUserProperties = payload.wallpaperUserProperties || {};
      if (payload.wallpaperInteraction !== undefined) {
        interactionConfig = {
          ...interactionConfig,
          ...payload.wallpaperInteraction
        };
        if (!interactionConfig.enabled && isPierceActive) {
          exitPierce();
        }
      }
      mountVideo();
    },
    setVideoEnabled: (enabled, newUrl) => {
      if (isDestroyed) return;
      enableVideo = !!enabled;
      if (newUrl !== undefined) videoUrl = newUrl;
      mountVideo();
    },
    // 阶段四：Live Tweak 即时热更接口——零延迟直通 GPU 与 SceneScript
    setProperties: (props) => {
      if (isDestroyed || !props) return;
      if (sceneRendererInstance && typeof sceneRendererInstance.setProperties === 'function') {
        try {
          sceneRendererInstance.setProperties(props);
        } catch (err) {
          console.warn('[Scene Renderer] setProperties failed:', err);
        }
      }
    },
    updateStyle: (newCss) => {
      if (isDestroyed) return;
      glassThemeCss = newCss;
      if (newCss) {
        ensureStyle();
        return;
      }
      const s = document.getElementById('agy-dynamic-wallpaper-style');
      if (s) s.textContent = '';
    },
    // 子模块五：按键穿透与交互配置更新
    updateInteraction: (newConfig) => {
      if (isDestroyed || !newConfig) return;
      interactionConfig = {
        ...interactionConfig,
        ...newConfig
      };
      if (!interactionConfig.enabled && isPierceActive) {
        exitPierce();
      }
      if (typeof updateHudState === 'function') {
        updateHudState(isPierceActive);
      }
    },
    isPiercing: () => isPierceActive,
    destroy: () => {
      isDestroyed = true;
      // 子模块五：按键穿透状态机与双轨网桥清理
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('visibilitychange', onMediaVisibilityChange);
      document.removeEventListener('visibilitychange', syncSceneEnergyProfile);
      window.removeEventListener('blur', onMediaWindowBlur);
      window.removeEventListener('focus', onMediaWindowFocus);
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerdown', onGlobalPointerDown, { capture: true });
      window.removeEventListener('pointerup', onGlobalPointerUp, { capture: true });
      window.removeEventListener('wheel', onGlobalWheel, { capture: true });
      if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = null; }
      if (energyDebounceTimer) { clearTimeout(energyDebounceTimer); energyDebounceTimer = null; }
      if (hudFadeTimer) { clearTimeout(hudFadeTimer); hudFadeTimer = null; }
      if (videoDeferFallbackTimer) { clearTimeout(videoDeferFallbackTimer); videoDeferFallbackTimer = null; }
      if (lastPointerRaf) {
        cancelAnimationFrame(lastPointerRaf);
        lastPointerRaf = null;
      }
      exitPierce();
      const ps = document.getElementById('agy-wallpaper-pierce-style');
      if (ps) ps.remove();
      const hud = document.getElementById('agy-interact-hud');
      if (hud) hud.remove();
      const hudStyle = document.getElementById('agy-interact-hud-style');
      if (hudStyle) hudStyle.remove();
      if (paginationEngine) {
        try { paginationEngine.destroy(); } catch (e) {}
      }
      if (window.__agyPaginationEngine) {
        try { window.__agyPaginationEngine.destroy(); } catch (e) {}
        window.__agyPaginationEngine = null;
      }
      if (navReserveController) {
        try { navReserveController.destroy(); } catch (e) {}
      }
      if (window.__agyNavReserveController) {
        try { window.__agyNavReserveController.destroy(); } catch (e) {}
        window.__agyNavReserveController = null;
      }
      if (bubbleRaf !== null) {
        if (bubbleRafIsTimer) {
          clearTimeout(bubbleRaf);
        } else if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(bubbleRaf);
        }
        bubbleRaf = null;
        bubbleRafIsTimer = false;
      }
      pendingDirtyUserSteps.clear();
      if (observerDebounceTimer) {
        clearTimeout(observerDebounceTimer);
        observerDebounceTimer = null;
      }
      pendingDomRehomes.length = 0;
      if (unifiedObserver) {
        try { unifiedObserver.disconnect(); } catch(e) {}
      }
      if (window.__agyWallpaperObserver) {
        try { window.__agyWallpaperObserver.disconnect(); } catch(e) {}
        window.__agyWallpaperObserver = null;
      }
      if (bubbleObserver) {
        try { bubbleObserver.disconnect(); } catch(e) {}
        bubbleObserver = null;
      }
      if (window.__agyBubbleObserver) {
        try { window.__agyBubbleObserver.disconnect(); } catch(e) {}
        window.__agyBubbleObserver = null;
      }
      enableVideo = false;
      // 阶段五：几何控制器资源回收
      if (geometryRaf) {
        cancelAnimationFrame(geometryRaf);
        geometryRaf = null;
      }
      window.removeEventListener('resize', scheduleGeometrySync);
      window.removeEventListener('orientationchange', scheduleGeometrySync);
      document.removeEventListener('fullscreenchange', scheduleGeometrySync);
      if (window.__agyViewportObserver) {
        try { window.__agyViewportObserver.disconnect(); } catch (e) {}
        window.__agyViewportObserver = null;
      }
      destroyVideoEl();
      destroyWebEl();
      destroySceneEl();
      destroyAudioEl();
      const backdrop = document.getElementById('agy-wallpaper-backdrop');
      if (backdrop) backdrop.remove();
      const sceneStyle = document.getElementById('agy-scene-style');
      if (sceneStyle) sceneStyle.remove();
      const loaderOverlay = document.getElementById('agy-session-loader-overlay');
      if (loaderOverlay) loaderOverlay.remove();
      if (document.documentElement) {
        if (document.documentElement.classList) {
          [
            'agy-chat-native',
            'agy-dark-wallpaper',
            'agy-light-wallpaper',
            'agy-dark-topbar',
            'agy-light-topbar',
            'agy-native-dark',
            'agy-native-light',
            'agy-wallpaper-pierce-active'
          ].forEach(cls => {
            if (document.documentElement.classList.contains(cls)) {
              document.documentElement.classList.remove(cls);
            }
          });
        }
        if (document.documentElement.dataset) {
          delete document.documentElement.dataset.agyHasVideo;
          delete document.documentElement.dataset.agyFit;
          delete document.documentElement.dataset.agyTopLum;
          delete document.documentElement.dataset.agyWallpaperLum;
          delete document.documentElement.dataset.agyLumProfile;
          delete document.documentElement.dataset.agyHasMeasure;
        }
        if (document.documentElement.style) {
          document.documentElement.style.removeProperty('--agy-bg-brightness');
          document.documentElement.style.removeProperty('--agy-bg-contrast');
          document.documentElement.style.removeProperty('--agy-sidebar-right');
        }
      }
      const s = document.getElementById('agy-dynamic-wallpaper-style');
      if (s) s.remove();
      const testStyle = document.getElementById('test-popover-glass-style');
      if (testStyle) testStyle.remove();

      document.querySelectorAll('.user-bubble-toggle-btn, .agy-user-collapse-btn, [data-agy-collapse-btn]').forEach(b => b.remove());
      document.querySelectorAll('.user-bubble-card').forEach(el => el.classList.remove('user-bubble-card'));
      document.querySelectorAll('[data-user-collapsed], [data-user-collapsible], [data-has-text], [data-agy-enhanced], [data-agy-collapsed]').forEach(el => {
        el.removeAttribute('data-user-collapsed');
        el.removeAttribute('data-user-collapsible');
        el.removeAttribute('data-has-text');
        el.removeAttribute('data-agy-enhanced');
        el.removeAttribute('data-agy-collapsed');
        el.style.maxHeight = '';
        el.style.overflow = '';
      });
      syncTitleBarOverlay(true);
    }
  };
}

window.__agyInitWallpaper = initWallpaper;

// 全局权威宿主深度就绪判定：确保首页 DOM 与动态壁纸（特别是场景壁纸首帧与视频解码）完全落地后才放行退出开屏
if (typeof window !== 'undefined') {
  window.__agyIsHostTrulyReady = function() {
    // 核心时序：只要 DOM 构建完成（interactive 或 complete）即可，绝不盲等长轮询/SSE 结清（避免被会话冷启动拖延 20 秒）
    if (document.readyState === 'loading') return false;
    const cfg = (window.__agySkinBridge && window.__agySkinBridge.getConfig()) || window.__AG_SKIN_CONFIG__ || {};
    const f = cfg.features || {};
    const dw = f.dynamicWallpaper || {};

    // 1. 若未激活壁纸皮肤（总开关关闭、壁纸开关关闭或未配置有效素材）：页面主体框架加载完成即就绪
    if (!isWallpaperSkinActive(cfg)) {
      return !!(document.querySelector('main') || document.getElementById('root') || (document.body && document.body.childElementCount > 3));
    }

    // 2. 开启了动态壁纸：必须严格验证底层素材已产生有效画面（绝不在卡顿与黑屏期间放行！）
    const source = dw.sourceType || (dw.wallpaperDir ? 'scene' : 'video');
    if (source === 'scene') {
      const sceneBox = document.getElementById('agy-dynamic-scene');
      if (!sceneBox) return false;
      if (!window.__agySceneDynamicFailed) {
        const isLiveCanvas = !!(
          window.__agySceneFirstFrameReady &&
          window.__agySceneRenderer &&
          sceneBox.querySelector('canvas.agy-scene-live')
        );
        const poster = sceneBox.querySelector('img.agy-scene-poster');
        const hasPoster = !!(poster && poster.complete && poster.naturalWidth > 0);
        if (!isLiveCanvas && !hasPoster) return false;
      }
    } else if (source === 'video') {
      if (window.__agyPendingVideoDynamicMount || shouldDeferWallpaperForBoot()) {
        // 视频壁纸在开屏期间已按架构延后挂载，仅校验幕布底板与样式落地，严禁等待未挂载的视频而死锁 2.5s
        if (!document.getElementById('agy-wallpaper-backdrop')) return false;
      } else {
        const vid = document.getElementById('agy-dynamic-video');
        if (!vid || vid.readyState < 3) return false;
      }
    }

    // 3. 毛玻璃样式已生效
    if (!document.getElementById('agy-dynamic-wallpaper-style')) return false;

    // 4. 宿主核心交互框架（输入框/工作区/主要布局容器）必须已经真实渲染落地（杜绝空骨架抢跑，同时全兼容首页/欢迎页无输入框场景）
    const hasInput = !!(
      document.querySelector('textarea') ||
      document.querySelector('input') ||
      document.querySelector('[contenteditable="true"]') ||
      document.querySelector('[role="textbox"]')
    );
    const rootEl = document.getElementById('root');
    const hasCoreLayout = !!(
      document.querySelector('main') ||
      document.querySelector('[role="main"]') ||
      (rootEl && rootEl.childElementCount > 0) ||
      (document.body && document.body.childElementCount > 2)
    );
    if (!hasInput && !hasCoreLayout) return false;

    return true;
  };
}
