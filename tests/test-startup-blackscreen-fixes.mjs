/**
 * test-startup-blackscreen-fixes.mjs
 * Regression tests for startup & home-screen black-screen fixes across:
 *   1. sidecars/skin-engine/main.mjs (conditional webwallgl bundling & bundle hashing)
 *   2. client/modules/wallpaper.js (boot video deferral, pre-warm, resume, readiness, CDP ensure)
 *   3. client/modules/boot-animation.js (re-entry __agyBootPlaying lock while host active)
 *   4. client/index.js (ContrastGuard pure read/write separation & boot deferral)
 *   5. client/modules/i18n-engine.js (chineseLocalization flag, boot deferral, self-mutation guard)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

let passed = 0;
let failed = 0;
const queue = [];

function test(name, fn) {
  queue.push({ name, fn });
}

// =========================================================================
// Helpers for DOM sandbox
// =========================================================================
function createMockDOM(options = {}) {
  const opLog = options.opLog || [];
  const winListeners = new Map();
  const docListeners = new Map();
  const sessionMap = new Map();
  const MutationObservers = [];

  class StyleObj {
    constructor(owner) {
      this._owner = owner;
      this._map = new Map();
    }
    setProperty(k, v, priority = '') {
      opLog.push(`WRITE:style:${this._owner.id || this._owner.tagName}:${k}`);
      this._map.set(k, String(v));
      if (k === 'color') this._owner._computedColor = priority ? (v === '#f4f7fb' ? 'rgb(244, 247, 251)' : 'rgb(11, 15, 20)') : v;
    }
    getPropertyValue(k) { return this._map.get(k) || ''; }
    removeProperty(k) {
      opLog.push(`WRITE:removeProp:${this._owner.id || this._owner.tagName}:${k}`);
      this._map.delete(k);
    }
  }

  class ClassListObj {
    constructor(owner) { this._owner = owner; this._set = new Set(); }
    add(...items) { items.forEach(i => this._set.add(i)); }
    remove(...items) { items.forEach(i => this._set.delete(i)); }
    contains(c) { return this._set.has(c); }
    toggle(c, force) {
      if (force === undefined) return this._set.has(c) ? (this._set.delete(c), false) : (this._set.add(c), true);
      if (force) this._set.add(c); else this._set.delete(c);
      return !!force;
    }
  }

  class Elem {
    constructor(tagName = 'DIV', id = '') {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.namespaceURI = 'http://www.w3.org/1999/xhtml';
      this.id = id;
      this.dataset = {};
      this.classList = new ClassListObj(this);
      this.style = new StyleObj(this);
      this.attributesMap = new Map();
      if (id) this.attributesMap.set('id', id);
      this.childNodes = [];
      this.children = [];
      this.parentElement = null;
      this.isConnected = true;
      this._textContent = '';
      this._computedColor = 'rgb(244, 247, 251)';
      this._computedBg = 'rgba(0, 0, 0, 0)';
      this.readyState = 4;
      this.paused = true;
      this.playCalls = 0;
      this.pauseCalls = 0;
    }
    get className() { return Array.from(this.classList._set).join(' '); }
    set className(v) {
      this.classList._set = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    get childElementCount() { return this.children.length; }
    get textContent() {
      if (this._textContent) return this._textContent;
      return this.childNodes.map(c => c.nodeType === 3 ? c.nodeValue : c.textContent).join('');
    }
    set textContent(v) {
      this._textContent = String(v);
      if (this.tagName === 'STYLE') return;
      this.childNodes = v ? [{ nodeType: 3, nodeValue: String(v), parentElement: this, isConnected: true }] : [];
    }
    appendChild(child) {
      child.parentElement = this;
      child.isConnected = true;
      this.childNodes.push(child);
      if (child.nodeType === 1) this.children.push(child);
      return child;
    }
    prepend(child) {
      child.parentElement = this;
      child.isConnected = true;
      this.childNodes.unshift(child);
      if (child.nodeType === 1) this.children.unshift(child);
      return child;
    }
    remove() {
      this.isConnected = false;
      if (!this.parentElement) return;
      this.parentElement.childNodes = this.parentElement.childNodes.filter(n => n !== this);
      this.parentElement.children = this.parentElement.children.filter(n => n !== this);
    }
    hasAttribute(k) { return this.attributesMap.has(k); }
    getAttribute(k) { return this.attributesMap.has(k) ? this.attributesMap.get(k) : null; }
    setAttribute(k, v) {
      opLog.push(`WRITE:attr:${this.id || this.tagName}:${k}`);
      this.attributesMap.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    removeAttribute(k) {
      opLog.push(`WRITE:removeAttr:${this.id || this.tagName}:${k}`);
      this.attributesMap.delete(k);
    }
    getBoundingClientRect() {
      opLog.push(`READ:rect:${this.id || this.tagName}`);
      return { left: 0, top: 0, width: 120, height: 24 };
    }
    closest(sel) {
      const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
      let cur = this;
      while (cur) {
        for (const p of parts) {
          if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
          if (p.startsWith('[') && p.endsWith(']')) {
            const inner = p.slice(1, -1);
            if (!inner.includes('=') && cur.hasAttribute(inner)) return cur;
            const m = /^([^=]+)="([^"]+)"$/.exec(inner);
            if (m && cur.getAttribute(m[1]) === m[2]) return cur;
          }
          if (p.startsWith('.') && cur.classList.contains(p.slice(1))) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) { return mockDoc.querySelector(sel, this); }
    querySelectorAll(sel) { return mockDoc.querySelectorAll(sel, this); }
    addEventListener() {}
    removeEventListener() {}
    play() { this.paused = false; this.playCalls++; return Promise.resolve(); }
    pause() { this.paused = true; this.pauseCalls++; }
    load() {}
  }

  function matchSimple(el, sel) {
    if (sel === '*') return true;
    const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
    for (const p of parts) {
      const clean = p.split(':')[0].trim();
      if (clean.startsWith('#') && el.id === clean.slice(1)) return true;
      if (clean.startsWith('.') && el.classList.contains(clean.slice(1))) return true;
      if (clean.includes('.') && !clean.startsWith('.')) {
        const [t, cls] = clean.split('.');
        if (el.tagName === t.toUpperCase() && el.classList.contains(cls)) return true;
      }
      if (clean.startsWith('[') && clean.endsWith(']')) {
        const attr = clean.slice(1, -1);
        if (el.hasAttribute(attr)) return true;
      }
      if (el.tagName === clean.toUpperCase()) return true;
    }
    return false;
  }

  function walkAll(root, out = []) {
    for (const c of root.children) {
      out.push(c);
      walkAll(c, out);
    }
    return out;
  }

  const documentElement = new Elem('HTML', 'html');
  const head = new Elem('HEAD', 'head');
  const body = new Elem('BODY', 'body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const mockDoc = {
    nodeType: 9,
    isConnected: true,
    readyState: options.readyState || 'complete',
    documentElement,
    head,
    body,
    childNodes: [documentElement],
    children: [documentElement],
    activeElement: body,
    createElement(tag) { return new Elem(tag); },
    getElementById(id) {
      if (documentElement.id === id) return documentElement;
      return walkAll(documentElement).find(el => el.id === id) || null;
    },
    querySelector(sel, scope = documentElement) {
      const list = walkAll(scope);
      return list.find(el => matchSimple(el, sel)) || null;
    },
    querySelectorAll(sel, scope = documentElement) {
      const list = walkAll(scope);
      return list.filter(el => matchSimple(el, sel));
    },
    createTreeWalker(root, showMask, filter) {
      options.onTreeWalker?.();
      const flat = [];
      const visit = (n) => {
        if (n !== root) {
          if (n.nodeType === 1) {
            const verdict = filter?.acceptNode ? filter.acceptNode(n) : 1;
            if (verdict === 2) return;
            flat.push(n);
          } else if (n.nodeType === 3) {
            flat.push(n);
          }
        }
        for (const ch of (n.childNodes || [])) visit(ch);
      };
      visit(root);
      let idx = 0;
      return { nextNode: () => flat[idx++] || null };
    },
    addEventListener(type, cb) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(cb);
    },
    removeEventListener() {}
  };

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this.records = [];
      MutationObservers.push(this);
    }
    observe() {}
    disconnect() {}
    takeRecords() {
      const r = this.records.slice();
      this.records.length = 0;
      return r;
    }
    trigger(mutations) {
      this._cb(mutations);
    }
  }

  const mockWin = {
    innerWidth: 1920,
    innerHeight: 1080,
    devicePixelRatio: 1,
    location: { pathname: '/workbench.html', href: 'vscode-file://vscode-app/workbench.html' },
    document: mockDoc,
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle(el) {
      opLog.push(`READ:cs:${el.id || el.tagName}`);
      return {
        visibility: 'visible',
        display: 'block',
        opacity: '1',
        color: el._computedColor || 'rgb(244, 247, 251)',
        backgroundColor: el._computedBg || 'rgba(0, 0, 0, 0)',
        backgroundImage: 'none'
      };
    },
    addEventListener(type, cb) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(cb);
    },
    removeEventListener() {},
    requestAnimationFrame(cb) { return setTimeout(cb, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); }
  };

  const sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k)
  };

  return { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver, MutationObservers, opLog };
}

// =========================================================================
// 1. sidecars/skin-engine/main.mjs guards & conditional webwallgl bundling
// =========================================================================
test('1.1 main.mjs shouldInlineWebWallGL & computeBundleHash + CDP guard invariants', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');

  const fnStart = mainSrc.indexOf('function shouldInlineWebWallGL(cfg)');
  const hashEnd = mainSrc.indexOf('async function ensureWebWallGLOnActiveSessions()');
  assert.ok(fnStart > 0 && hashEnd > fnStart, 'main.mjs 必须包含 shouldInlineWebWallGL 与 computeBundleHash');

  const helperSlice = mainSrc.slice(fnStart, hashEnd);
  const sandbox = {};
  vm.runInNewContext(`${helperSlice}\nthis.shouldInlineWebWallGL = shouldInlineWebWallGL;\nthis.computeBundleHash = computeBundleHash;`, sandbox);

  assert.equal(sandbox.shouldInlineWebWallGL({
    enabled: true,
    features: {
      bootAnimation: true,
      bootAnimationConfig: { type: 'video', mode: 'video' },
      dynamicWallpaper: { enabled: true, sourceType: 'video', wallpaperDir: '/some/old/scene' }
    }
  }), false, 'video 模式下即使有历史 wallpaperDir 也不应冷启动内联 1.1MB webwallgl.js');

  assert.equal(sandbox.shouldInlineWebWallGL({
    enabled: true,
    features: {
      bootAnimation: true,
      dynamicWallpaper: { enabled: true, sourceType: 'web', wallpaperDir: '/web/dir' }
    }
  }), false, 'web 模式下不应内联 webwallgl.js');

  assert.equal(sandbox.shouldInlineWebWallGL({
    enabled: true,
    features: {
      dynamicWallpaper: { enabled: true, sourceType: 'scene', wallpaperDir: '/scene/dir' }
    }
  }), true, 'scene 模式必须内联 webwallgl.js');

  assert.equal(sandbox.shouldInlineWebWallGL({
    enabled: true,
    features: {
      bootAnimation: true,
      bootAnimationConfig: { mode: 'scene' },
      dynamicWallpaper: { enabled: false }
    }
  }), true, 'scene 开屏模式必须内联 webwallgl.js');

  const h1 = sandbox.computeBundleHash('abc123');
  const h2 = sandbox.computeBundleHash('abc124');
  assert.notEqual(h1, h2, 'computeBundleHash 应对不同 bundle 生成不同摘要');

  assert.ok(mainSrc.includes('WebSocket.CONNECTING'), 'connectBrowserTarget 必须同时判断 WebSocket.CONNECTING，禁止重复建立 CDP 会话');
  assert.ok(mainSrc.includes("msg.params?.frame?.parentId"), 'Page.frameNavigated 必须跳过子 iframe/webview 导航');
  assert.ok(mainSrc.includes('/api/vendor/webwallgl/ensure'), '必须暴露 /api/vendor/webwallgl/ensure 动态补注端点');
});

// =========================================================================
// 2. client/modules/wallpaper.js video boot deferral, pre-warm & readiness
// =========================================================================
test('2.1 wallpaper.js 视频模式在开屏期延后解码、不阻断就绪检查并支持 prewarm/resume', async () => {
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM();
  const rootEl = new Elem('DIV', 'root');
  rootEl.appendChild(new Elem('MAIN'));
  mockDoc.body.appendChild(rootEl);

  const bootHost = new Elem('DIV', 'agy-video-boot-host');
  mockDoc.body.appendChild(bootHost);

  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      bootAnimation: true,
      themeStyles: true,
      dynamicWallpaper: { enabled: true, sourceType: 'video', videoPath: '/fake/wall.mp4' }
    }
  };
  mockWin.__agyBootPlaying = true;
  mockWin.__AG_SKIN_PORT__ = 59288;

  const ensureCalled = [];
  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.sessionStorage = sessionStorage;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.fetch = async (url) => {
    ensureCalled.push(url);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

  const { initWallpaper } = await import(`../client/modules/wallpaper.js?t=${Date.now()}`);
  const handle = initWallpaper({
    videoUrl: 'http://127.0.0.1:59288/wallpaper.mp4',
    enableVideo: true,
    sourceType: 'video',
    glassThemeCss: 'body { color: #fff; }'
  });

  assert.equal(mockDoc.getElementById('agy-dynamic-video'), null, '开屏激活期间严禁立即创建并解码 #agy-dynamic-video');
  assert.ok(mockDoc.getElementById('agy-wallpaper-backdrop'), '仍须立即挂载纯色幕布底板防止白屏');
  assert.equal(typeof mockWin.__agyPendingVideoDynamicMount, 'function', '必须注册延迟视频挂载回调');
  assert.equal(mockWin.__agyIsHostTrulyReady(), true, '延迟视频壁纸时 __agyIsHostTrulyReady 应立即返回 true，不死等 readyState>=3');

  // Pre-warm phase (keeps __agyBootPlaying true)
  mockWin.__agyPrewarmBootWallpaper({ pausePlayback: true });
  const prewarmedVid = mockDoc.getElementById('agy-dynamic-video');
  assert.ok(prewarmedVid, '预热后应挂载 #agy-dynamic-video');
  assert.equal(mockWin.__agyBootPlaying, true, '预热阶段不得提前清除 __agyBootPlaying');
  assert.equal(prewarmedVid.paused, true, 'pausePlayback:true 预热时应保持暂停不抢占解码');

  // Resume phase at boot dismiss T=0
  mockWin.__agyResumeBootWallpaper();
  assert.equal(mockWin.__agyBootPlaying, false, '唤醒壁纸时应释放 __agyBootPlaying');
  assert.equal(prewarmedVid.style.getPropertyValue('opacity') || prewarmedVid.style.opacity, '1');
  assert.ok(prewarmedVid.playCalls >= 1, '唤醒时必须启动 play()');

  handle.destroy();
  bootHost.remove();
});

// =========================================================================
// 3. client/modules/boot-animation.js re-entry guard
// =========================================================================
test('3.1 boot-animation.js 重复注入时若开屏宿主仍激活则严禁重置 __agyBootPlaying', () => {
  const { Elem, mockWin, mockDoc, sessionStorage } = createMockDOM();
  const bootHost = new Elem('DIV', 'agy-video-boot-host');
  mockDoc.body.appendChild(bootHost);

  sessionStorage.setItem('__agy_booted__', 'true');
  mockWin.__agyBootPlaying = true;

  let bootCode = fs.readFileSync(path.join(ROOT, 'client/modules/boot-animation.js'), 'utf8');
  bootCode = bootCode.replace(/export\s+function\s+initBootAnimation/g, 'function initBootAnimation');

  const runOnce = new Function('window', 'document', 'sessionStorage', 'fetch', bootCode);
  runOnce(mockWin, mockDoc, sessionStorage, async () => ({ ok: true }));

  assert.equal(mockWin.__agyBootPlaying, true, '开屏宿主仍在播放时，重复注入不得把 __agyBootPlaying 重置为 false');

  bootHost.dataset.agyDismissing = '1';
  runOnce(mockWin, mockDoc, sessionStorage, async () => ({ ok: true }));
  assert.equal(mockWin.__agyBootPlaying, false, '开屏宿主已进入淡出阶段后允许释放 __agyBootPlaying');
});

// =========================================================================
// 4. client/index.js ContrastGuard read/write phase separation
// =========================================================================
test('4.1 ContrastGuard 读写阶段严格分离（零交错回流）且不误写未命中节点', () => {
  const opLog = [];
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM({ opLog });
  mockDoc.documentElement.classList.add('agy-dark-wallpaper');

  const okText = new Elem('DIV', 'ok-text');
  okText.textContent = 'Already bright text';
  okText._computedColor = 'rgb(244, 247, 251)';

  const badText = new Elem('SPAN', 'bad-text');
  badText.textContent = 'Invisible dark text';
  badText._computedColor = 'rgb(15, 15, 15)';

  const svg = new Elem('SVG', 'svg-root');
  svg.namespaceURI = 'http://www.w3.org/2000/svg';
  const pathNode = new Elem('PATH', 'svg-path');
  pathNode.namespaceURI = 'http://www.w3.org/2000/svg';
  svg.appendChild(pathNode);

  mockDoc.body.appendChild(okText);
  mockDoc.body.appendChild(badText);
  mockDoc.body.appendChild(svg);

  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: false,
      chineseLocalization: false,
      dynamicWallpaper: { enabled: true, sourceType: 'video', videoPath: '/w.mp4' }
    }
  };
  mockWin.__agyInitWallpaper = () => ({ update() {}, updateFilters() {}, updateInteraction() {}, destroy() {} });
  mockWin.__agyInitAppearanceMenu = () => ({ destroy() {} });
  mockWin.__agyInitBootAnimation = () => {};

  const indexCode = fs.readFileSync(path.join(ROOT, 'client/index.js'), 'utf8');
  const fn = new Function(
    'window', 'document', 'sessionStorage', 'MutationObserver', 'getComputedStyle', 'fetch',
    indexCode
  );
  fn(mockWin, mockDoc, sessionStorage, MockMutationObserver, mockWin.getComputedStyle, async () => ({ ok: true, json: async () => mockWin.__AG_SKIN_CONFIG__ }));

  // While boot playing, ContrastGuard must defer without touching layout/DOM
  opLog.length = 0;
  mockWin.__agyBootPlaying = true;
  mockWin.__agyContrastGuard();
  assert.equal(opLog.length, 0, '开屏播放期间 ContrastGuard 必须推迟，零 Layout 读取与 DOM 写入');

  // After boot ends, run ContrastGuard and inspect strict READ -> WRITE ordering
  mockWin.__agyBootPlaying = false;
  mockWin.__agyContrastGuard();

  const lastReadIdx = opLog.reduce((max, e, idx) => (e.startsWith('READ:') ? idx : max), -1);
  const firstWriteIdx = opLog.findIndex(e => e.startsWith('WRITE:'));

  assert.ok(lastReadIdx >= 0, '应执行元素采样读取');
  assert.ok(firstWriteIdx > lastReadIdx, `所有 READ 必须严格早于首次 WRITE (lastRead=${lastReadIdx}, firstWrite=${firstWriteIdx}, log=${opLog.join(', ')})`);
  assert.equal(badText.getAttribute('data-agy-cg'), 'light', '低对比度暗字应翻转为亮字');
  assert.equal(
    opLog.some(e => e.includes('ok-text') && e.startsWith('WRITE:')),
    false,
    '原本清晰的节点禁止被误调用 style.removeProperty 等写操作'
  );
});

// =========================================================================
// 5. client/modules/i18n-engine.js boot deferral, flag, & self-mutation guard
// =========================================================================
test('5.1 i18n-engine 支持 chineseLocalization:false、开屏期间延迟与自身修改零回环', () => {
  let treeWalkerCount = 0;

  // Case A: chineseLocalization: false
  {
    const { mockWin, mockDoc, MockMutationObserver } = createMockDOM({
      onTreeWalker: () => { treeWalkerCount++; }
    });
    mockWin.__AG_SKIN_CONFIG__ = { features: { chineseLocalization: false, language: 'zh-CN' } };
    const code = fs.readFileSync(path.join(ROOT, 'client/modules/i18n-engine.js'), 'utf8');
    const fn = new Function('window', 'document', 'Node', 'NodeFilter', 'MutationObserver', code);
    fn(mockWin, mockDoc, { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9 }, { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }, MockMutationObserver);
    assert.equal(mockWin.__agyI18n.getLanguage(), 'en', 'chineseLocalization:false 时应保持 en');
    assert.equal(treeWalkerCount, 0, '未启用汉化时不应遍历整个 DOM');
  }

  // Case B: boot deferral + self-mutation attribute guard
  {
    treeWalkerCount = 0;
    const { Elem, mockWin, mockDoc, MockMutationObserver, MutationObservers } = createMockDOM({
      onTreeWalker: () => { treeWalkerCount++; }
    });
    mockWin.__AG_SKIN_CONFIG__ = { features: { chineseLocalization: true, language: 'zh-CN' } };
    mockWin.__agyBootPlaying = true;

    const modal = new Elem('DIV', 'settings');
    modal.classList.add('settings-modal-container');
    const btn = new Elem('BUTTON', 'btn-settings');
    btn.setAttribute('aria-label', 'Settings');
    modal.appendChild(btn);
    mockDoc.body.appendChild(modal);

    const code = fs.readFileSync(path.join(ROOT, 'client/modules/i18n-engine.js'), 'utf8');
    const fn = new Function('window', 'document', 'Node', 'NodeFilter', 'MutationObserver', code);
    fn(mockWin, mockDoc, { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9 }, { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }, MockMutationObserver);

    assert.equal(treeWalkerCount, 0, '开屏动画激活期不得同步执行全树 TreeWalker');

    mockWin.__agyBootPlaying = false;
    mockWin.__agyI18n.resumeAfterBoot();
    assert.equal(treeWalkerCount, 1, '开屏结束唤醒后应执行 1 次全树汉化');
    assert.equal(btn.getAttribute('aria-label'), '设置', '按钮 aria-label 应被翻译为 设置');

    // Redundant setLanguage('zh-CN') must not re-walk entire document
    mockWin.__agyI18n.setLanguage('zh-CN');
    assert.equal(treeWalkerCount, 1, '相同语言重复调用 setLanguage 不得反复全树 TreeWalker');

    // Attribute mutation matching our own translated value must NOT schedule TreeWalker
    const obs = MutationObservers[MutationObservers.length - 1];
    assert.ok(obs, '应启动 i18n MutationObserver');
    obs.trigger([{ type: 'attributes', target: btn, attributeName: 'aria-label' }]);
    assert.equal(treeWalkerCount, 1, '自身 aria-label 属性回流不得触发 TreeWalker');
  }
});

// =========================================================================
// 6. Loopback blob media loader, boot video frame gate & main.mjs checks
// =========================================================================
test('6.1 __agyResolveBlobMediaUrl 复用同路径视频 blob URL 并安全兜底大文件与远端 URL', async () => {
  const { mockWin, mockDoc, sessionStorage } = createMockDOM();
  let fetchCalls = 0;
  let blobCounter = 0;
  const revoked = [];

  const mockFetch = async (url) => {
    fetchCalls++;
    if (String(url).includes('oversize.mp4')) {
      return {
        ok: true,
        headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(300 * 1024 * 1024) : null) },
        blob: async () => ({ size: 300 * 1024 * 1024 })
      };
    }
    if (String(url).includes('fail.mp4')) {
      return { ok: false, status: 500 };
    }
    return {
      ok: true,
      headers: { get: () => String(1024) },
      blob: async () => ({ size: 1024 })
    };
  };
  class MockURL extends URL {
    static createObjectURL() { return `blob:https://127.0.0.1:51848/${++blobCounter}`; }
    static revokeObjectURL(u) { revoked.push(u); }
  }

  const bootCode = fs.readFileSync(path.join(ROOT, 'client/modules/boot-animation.js'), 'utf8');
  const fn = new Function('window', 'document', 'MutationObserver', 'sessionStorage', 'fetch', 'URL', bootCode);
  fn(mockWin, mockDoc, createMockDOM().MockMutationObserver, sessionStorage, mockFetch, MockURL);

  assert.equal(typeof mockWin.__agyResolveBlobMediaUrl, 'function', '应导出 __agyResolveBlobMediaUrl');

  const bootUrl = 'http://127.0.0.1:59288/boot-video.mp4?path=%2Ftmp%2Fhero.mp4';
  const wallUrl = 'http://127.0.0.1:59288/wallpaper.mp4?path=%2Ftmp%2Fhero.mp4';
  const r1 = await mockWin.__agyResolveBlobMediaUrl(bootUrl);
  const r2 = await mockWin.__agyResolveBlobMediaUrl(wallUrl);
  assert.equal(r1.isBlob, true, '本地回环视频应转为 blob URL');
  assert.equal(r1.url, r2.url, '相同本地路径的开机视频与壁纸应共享同一个 blob URL');
  assert.equal(fetchCalls, 1, '同路径视频仅应 fetch 一次，零重复传输');

  const rRemote = await mockWin.__agyResolveBlobMediaUrl('https://example.com/demo.mp4');
  assert.equal(rRemote.isBlob, false, '非本地回环 URL 不应被拦截');
  assert.equal(rRemote.url, 'https://example.com/demo.mp4');

  const rOversize = await mockWin.__agyResolveBlobMediaUrl('http://127.0.0.1:59288/wallpaper.mp4?path=%2Ftmp%2Foversize.mp4');
  assert.equal(rOversize.isBlob, false, '超过 250MB 阈值的视频应回退直连流');

  const rFail = await mockWin.__agyResolveBlobMediaUrl('http://127.0.0.1:59288/wallpaper.mp4?path=%2Ftmp%2Ffail.mp4');
  assert.equal(rFail.isBlob, false, 'fetch 失败时应安全回退原始 URL');
});

test('6.2 startVideoBoot 必须等待首帧就绪后再启动自动倒计时与退场', async () => {
  const { mockWin, mockDoc, sessionStorage } = createMockDOM();
  const listenersMap = new WeakMap();
  const origCreate = mockDoc.createElement.bind(mockDoc);
  let createdVideo = null;
  mockDoc.createElement = (tag) => {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === 'video') {
      createdVideo = el;
      el.readyState = 0;
      const map = new Map();
      listenersMap.set(el, map);
      el.addEventListener = (type, cb) => {
        if (!map.has(type)) map.set(type, []);
        map.get(type).push(cb);
      };
      el.dispatch = (type) => {
        for (const cb of (map.get(type) || [])) cb({ type });
      };
    }
    return el;
  };
  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      bootAnimation: true,
      bootAnimationConfig: { type: 'video', autoEnterDelay: 1, videoPath: '/tmp/boot.mp4' }
    }
  };
  mockWin.__agyIsHostTrulyReady = () => true;

  const timers = [];
  const intervals = [];
  const fakeSetTimeout = (fn, ms) => {
    const entry = { fn, ms, cleared: false };
    timers.push(entry);
    return entry;
  };
  const fakeClearTimeout = (t) => { if (t) t.cleared = true; };
  const fakeSetInterval = (fn, ms) => {
    const entry = { fn, ms, cleared: false };
    intervals.push(entry);
    return entry;
  };
  const fakeClearInterval = (t) => { if (t) t.cleared = true; };

  const bootCode = fs.readFileSync(path.join(ROOT, 'client/modules/boot-animation.js'), 'utf8');
  const fn = new Function(
    'window', 'document', 'MutationObserver', 'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    bootCode
  );
  fn(mockWin, mockDoc, createMockDOM().MockMutationObserver, sessionStorage, fakeSetTimeout, fakeClearTimeout, fakeSetInterval, fakeClearInterval);

  mockWin.__triggerVideoBoot('/local-static.mp4');
  assert.ok(createdVideo, '应创建开机视频元素');
  assert.equal(createdVideo.dataset.agyLogicalSrc, '/local-static.mp4');

  // Tick readyCheckTimer while video.readyState === 0 (video still pure black, not decoded yet)
  intervals.forEach(i => { if (!i.cleared) i.fn(); });
  const earlyDismissTimer = timers.find(t => t.ms === 1000 && !t.cleared);
  assert.equal(earlyDismissTimer, undefined, '视频首帧未就绪时，即使宿主 DOM 已就绪也不得启动 autoEnterDelay 倒计时');

  // Simulate video decoding frame 1
  createdVideo.readyState = 2;
  createdVideo.dispatch('loadeddata');
  const readyDismissTimer = timers.find(t => t.ms === 1000 && !t.cleared);
  assert.ok(readyDismissTimer, '视频触发 loadeddata 后应立即启动 autoEnterDelay 倒计时');
});

test('6.3 main.mjs 覆盖小写 doctype 白底页降黑及 streamVideoFile 流关闭保护', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  assert.ok(mainSrc.includes("lowerUrl.includes('doctype')"), 'handleNativeLoadingOverlay 应不区分大小写匹配 <!doctype html> 白底页面');
  assert.ok(mainSrc.includes('const hadLogo = !!oldLogo;'), '纯白背景页无 Logo 时只置黑背景，不叠加载旋转胶囊');
  assert.ok(mainSrc.includes("req.on('close', destroyStream)") && mainSrc.includes("res.on('close', destroyStream)"), 'streamVideoFile 应在请求/响应中断时销毁 fileStream');
});

test('7.1 isMainAppTarget 严格隔离外部开发服务与内部临时 Webview', async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  const match = mainSrc.match(/function isMainAppTarget\(target\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(match, '必须在 main.mjs 中找到 isMainAppTarget 函数实现');

  const isMainAppTarget = new Function('target', match[1]);

  // 1. 外部开发服务严禁误判
  assert.equal(isMainAppTarget({ type: 'page', url: 'http://localhost:3005/admin?token=test#/audit', title: 'Admin' }), false);
  assert.equal(isMainAppTarget({ type: 'page', url: 'http://localhost:3000/', title: 'React App' }), false);
  assert.equal(isMainAppTarget({ type: 'page', url: 'http://127.0.0.1:8080/api/status', title: 'Server' }), false);
  assert.equal(isMainAppTarget({ type: 'page', url: 'vscode-webview://webview-id/index.html', title: 'Webview' }), false);

  // 2. 官方主工作区窗口正常识别
  assert.equal(isMainAppTarget({ type: 'page', url: 'https://127.0.0.1:57233/', title: 'Antigravity' }), true);
  assert.equal(isMainAppTarget({ type: 'page', url: 'https://127.0.0.1:57233/', title: 'my-project - Antigravity' }), true);
  assert.equal(isMainAppTarget({ type: 'page', url: 'https://127.0.0.1:64237/', title: '' }), true);
  // 3. 官方会话与内置浏览器分栏/子路径窗口必须正常识别
  assert.equal(isMainAppTarget({ type: 'page', url: 'https://127.0.0.1:59307/c/3c59b57e-982b-47d9-85d9-68faf2381399?project=e24f34c2&tab=browser__1', title: 'Antigravity' }), true);
  assert.equal(isMainAppTarget({ type: 'page', url: 'http://127.0.0.1:59301/c/abcdef12-3456?mode=split', title: 'Antigravity' }), true);
});

test('7.2 i18n-engine 与 ContrastGuard 阻断 AI 流式输出与编辑器高频 DOM 监听', () => {
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'client/modules/i18n-engine.js'), 'utf8');
  assert.ok(i18nSrc.includes("cls.includes('agent-response')") || i18nSrc.includes("testId === 'agent-response'"), 'isPrunableSubtree 应跳过 agent-response 容器');
  assert.ok(i18nSrc.includes("cls.includes('rendered-markdown')"), 'isPrunableSubtree 应跳过 rendered-markdown');
  assert.ok(i18nSrc.includes("t.parentElement && shouldSkip(t.parentElement)"), 'characterData 变更应在父级为可跳过容器时直接跳过');

  const indexSrc = fs.readFileSync(path.join(ROOT, 'client/index.js'), 'utf8');
  assert.ok(indexSrc.includes('.monaco-editor') && indexSrc.includes('[data-testid="agent-response"]'), 'ContrastGuard 应避开编辑器与 AI 回复流式容器');
});

test('7.3 glass-theme.css 覆盖官方 browser-hole 涂刷的实黑底板与渐变', () => {
  const cssSrc = fs.readFileSync(path.join(ROOT, 'client/styles/glass-theme.css'), 'utf8');
  assert.ok(cssSrc.includes('body[data-has-browser-hole="true"] [data-pane-id]'), '必须强制覆盖 body[data-has-browser-hole="true"] [data-pane-id]');
  assert.ok(cssSrc.includes('[data-pane-id]'), '必须声明 [data-pane-id] 透明穿透');
  assert.ok(cssSrc.includes('[data-tiling-pane]'), '必须声明 [data-tiling-pane] 透明穿透');
  assert.ok(cssSrc.includes('[data-aux-pane-open][data-has-browser-hole="true"]'), '必须移除浏览器视口辅助侧边栏的 backdrop-filter 与实色底');
  assert.ok(cssSrc.includes('browser-url-bar'), '底部输入框样式必须避开浏览器地址栏 form');
});

test('7.4 glass-theme.css 严禁让 gstatic 图标选择器误伤 .agy-home 或 conversation-view 形成整屏磨砂遮罩', () => {
  const cssSrc = fs.readFileSync(path.join(ROOT, 'client/styles/glass-theme.css'), 'utf8');
  const cssNoComments = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '');
  const gstaticIsolateLines = cssNoComments.match(/[^\n]*\.relative\.isolate[^\n]*gstatic\.com[^\n]*/g) || [];
  assert.ok(gstaticIsolateLines.length > 0, '应存在限定在扩展市场内的降级卡片选择器');
  for (const line of gstaticIsolateLines) {
    assert.ok(line.includes('[data-testid="customizations-marketplace"]'),
      `所有 .relative.isolate + gstatic.com 选择器必须限定在 [data-testid="customizations-marketplace"] 内，否则会误伤主页与会话容器: ${line.trim()}`);
  }
  assert.ok(cssNoComments.includes('[data-testid="conversation-view"]') && cssNoComments.includes('.agy-home'),
    '必须显式保护 .agy-home 与 [data-testid="conversation-view"] 免受遮罩与毛玻璃模糊影响');
});

// =========================================================================
// 8. 自定义样式、动态壁纸与开屏动画解耦及原版还原回归测试
// =========================================================================
test('8.1 关闭动态壁纸或未选素材时，不挂载黑底/毛玻璃/ContrastGuard且恢复原生WCO', async () => {
  const opLog = [];
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM({ opLog });
  const wcoCalls = [];
  mockWin.electronNative = {
    setTitleBarOverlay: async (opts) => { wcoCalls.push(opts); }
  };
  mockWin.__AG_SKIN_GLASS_CSS__ = '#agy-wallpaper-backdrop { background: #000; }';
  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: true,
      chineseLocalization: false,
      chatStyleMode: 'native',
      dynamicWallpaper: { enabled: false, sourceType: 'video', videoPath: '/fake/wall.mp4' }
    }
  };

  // 先放一个普通文本节点，验证 ContrastGuard 不会运行改色
  const sampleText = new Elem('SPAN', 'plain-txt');
  sampleText.textContent = 'Native UI text';
  sampleText._computedColor = 'rgb(15, 15, 15)';
  mockDoc.body.appendChild(sampleText);

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.sessionStorage = sessionStorage;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.getComputedStyle = mockWin.getComputedStyle;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

  await import(`../client/modules/wallpaper.js?decouple=${Date.now()}`);
  mockWin.__agyInitAppearanceMenu = () => ({ destroy() {} });

  const indexCode = fs.readFileSync(path.join(ROOT, 'client/index.js'), 'utf8');
  const fn = new Function(
    'window', 'document', 'sessionStorage', 'MutationObserver', 'getComputedStyle', 'fetch',
    indexCode
  );
  fn(mockWin, mockDoc, sessionStorage, MockMutationObserver, mockWin.getComputedStyle, globalThis.fetch);

  assert.equal(mockWin.__agyIsWallpaperSkinActive(mockWin.__AG_SKIN_CONFIG__), false, '动态壁纸关闭时壁纸皮肤激活态必须为 false');
  assert.equal(mockDoc.getElementById('agy-wallpaper-backdrop'), null, '动态壁纸关闭时严禁创建纯黑 #agy-wallpaper-backdrop');
  assert.equal(mockDoc.getElementById('agy-dynamic-wallpaper-style'), null, '动态壁纸关闭时严禁注入毛玻璃样式');
  assert.equal(mockDoc.documentElement.classList.contains('agy-chat-native'), false, '动态壁纸关闭时严禁挂载 agy-chat-native');
  assert.equal(mockDoc.documentElement.classList.contains('agy-dark-wallpaper'), false);
  assert.equal(mockDoc.documentElement.classList.contains('agy-light-wallpaper'), false);

  mockWin.__agyContrastGuard();
  assert.equal(sampleText.getAttribute('data-agy-cg'), null, '原版模式下 ContrastGuard 不得篡改节点颜色');

  const lastWco = wcoCalls[wcoCalls.length - 1];
  assert.ok(lastWco && lastWco.color !== 'rgba(0, 0, 0, 0)', '无壁纸且非开屏期，WCO 必须使用原生实色而非透明底');

  // 边界态：打开动态壁纸开关但未选定任何素材
  mockWin.__agyApplyFeatures({
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: false,
      chineseLocalization: false,
      chatStyleMode: 'native',
      dynamicWallpaper: { enabled: true, sourceType: 'video', videoPath: '' }
    }
  });
  assert.equal(mockDoc.getElementById('agy-wallpaper-backdrop'), null, '空素材边界下严禁提前挂载黑底');
  assert.equal(mockDoc.getElementById('agy-dynamic-wallpaper-style'), null, '空素材边界下严禁提前注入透明样式');
});

test('8.2 从壁纸激活态热切换关闭动态壁纸时，完整卸载样式、底板、气泡按钮与对比度属性', async () => {
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM();
  const wcoCalls = [];
  mockWin.electronNative = {
    setTitleBarOverlay: async (opts) => { wcoCalls.push(opts); }
  };
  mockWin.__AG_SKIN_GLASS_CSS__ = '#agy-wallpaper-backdrop { background: #000; }';
  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: false,
      chineseLocalization: false,
      chatStyleMode: 'native',
      dynamicWallpaper: { enabled: true, sourceType: 'video', videoPath: '/fake/wall.mp4' }
    }
  };

  // 模拟已有用户提问气泡折叠按钮与场景样式节点
  const card = new Elem('DIV');
  card.classList.add('user-bubble-card');
  card.setAttribute('data-user-collapsed', 'true');
  card.setAttribute('data-user-collapsible', 'true');
  card.setAttribute('data-has-text', 'true');
  card.setAttribute('data-agy-enhanced', 'true');
  const collapseBtn = new Elem('BUTTON');
  collapseBtn.classList.add('agy-user-collapse-btn');
  card.appendChild(collapseBtn);
  mockDoc.body.appendChild(card);

  const sceneStyle = new Elem('STYLE', 'agy-scene-style');
  mockDoc.head.appendChild(sceneStyle);
  const loaderOverlay = new Elem('DIV', 'agy-session-loader-overlay');
  mockDoc.body.appendChild(loaderOverlay);

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.sessionStorage = sessionStorage;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.getComputedStyle = mockWin.getComputedStyle;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

  await import(`../client/modules/wallpaper.js?rollback=${Date.now()}`);
  mockWin.__agyInitAppearanceMenu = () => ({ destroy() {} });

  const indexCode = fs.readFileSync(path.join(ROOT, 'client/index.js'), 'utf8');
  const fn = new Function(
    'window', 'document', 'sessionStorage', 'MutationObserver', 'getComputedStyle', 'fetch',
    indexCode
  );
  fn(mockWin, mockDoc, sessionStorage, MockMutationObserver, mockWin.getComputedStyle, globalThis.fetch);

  // 激活态验证
  assert.ok(mockDoc.getElementById('agy-wallpaper-backdrop'), '激活态应存在底板');
  assert.ok(mockDoc.getElementById('agy-dynamic-wallpaper-style'), '激活态应存在毛玻璃样式');
  assert.equal(mockDoc.documentElement.classList.contains('agy-chat-native'), true);

  // 热切换关闭动态壁纸
  wcoCalls.length = 0;
  mockWin.__agySkinBridge.saveConfig({
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: false,
      chineseLocalization: false,
      chatStyleMode: 'native',
      dynamicWallpaper: { enabled: false, sourceType: 'video', videoPath: '/fake/wall.mp4' }
    }
  });

  assert.equal(mockDoc.getElementById('agy-wallpaper-backdrop'), null, '关闭后必须移除 #agy-wallpaper-backdrop');
  assert.equal(mockDoc.getElementById('agy-dynamic-wallpaper-style'), null, '关闭后必须移除 #agy-dynamic-wallpaper-style');
  assert.equal(mockDoc.getElementById('agy-scene-style'), null, '关闭后必须移除 #agy-scene-style');
  assert.equal(mockDoc.getElementById('agy-session-loader-overlay'), null, '关闭后必须移除 #agy-session-loader-overlay');
  assert.equal(mockDoc.querySelectorAll('.agy-user-collapse-btn').length, 0, '关闭后必须清除用户气泡折叠按钮');
  assert.equal(card.classList.contains('user-bubble-card'), false, '关闭后必须清除 .user-bubble-card');
  assert.equal(card.hasAttribute('data-user-collapsed'), false);
  assert.equal(card.hasAttribute('data-agy-enhanced'), false);
  assert.equal(mockDoc.documentElement.classList.contains('agy-chat-native'), false);
  assert.equal(mockDoc.documentElement.classList.contains('agy-dark-wallpaper'), false);
  assert.equal(mockDoc.documentElement.classList.contains('agy-light-wallpaper'), false);
  assert.ok(wcoCalls.some(c => c.color !== 'rgba(0, 0, 0, 0)'), '热关闭后必须将 WCO 恢复原生实色');
});

test('8.3 总开关关闭联动开屏停用；单独开启开屏动画时就绪放行不阻塞', async () => {
  // A. main.mjs shouldInlineWebWallGL 在 themeStyles:false 时必须返回 false
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  const fnStart = mainSrc.indexOf('function shouldInlineWebWallGL(cfg)');
  const hashEnd = mainSrc.indexOf('async function ensureWebWallGLOnActiveSessions()');
  const sandbox = {};
  vm.runInNewContext(`${mainSrc.slice(fnStart, hashEnd)}\nthis.shouldInlineWebWallGL = shouldInlineWebWallGL;\nthis.isBootActiveEffective = isBootActiveEffective;\nthis.isWallpaperSkinActive = isWallpaperSkinActive;`, sandbox);

  assert.equal(sandbox.isBootActiveEffective({
    enabled: true,
    features: { themeStyles: false, bootAnimation: true }
  }), false, '总开关 themeStyles:false 时必须停用开屏动画');
  assert.equal(sandbox.shouldInlineWebWallGL({
    enabled: true,
    features: { themeStyles: false, bootAnimation: true, bootAnimationConfig: { mode: 'scene' }, dynamicWallpaper: { enabled: true, sourceType: 'scene', wallpaperDir: '/s' } }
  }), false, '总开关关闭时不得内联 webwallgl');

  // B. boot-animation.js 在 themeStyles:false 时不得锁定 __agyBootPlaying
  {
    const { mockWin, mockDoc, sessionStorage } = createMockDOM();
    mockWin.__AG_SKIN_CONFIG__ = {
      enabled: true,
      features: { themeStyles: false, bootAnimation: true, bootAnimationConfig: { type: 'video', videoPath: '/v.mp4' } }
    };
    const bootCode = fs.readFileSync(path.join(ROOT, 'client/modules/boot-animation.js'), 'utf8');
    new Function('window', 'document', 'sessionStorage', 'fetch', bootCode)(
      mockWin, mockDoc, sessionStorage, async () => ({ ok: true })
    );
    assert.notEqual(mockWin.__agyBootPlaying, true, '总开关关闭时冷启动不得锁定 __agyBootPlaying');
    mockWin.__triggerBootAnimation();
    assert.equal(mockDoc.getElementById('agy-video-boot-host'), null, '总开关关闭时 __triggerBootAnimation 不得创建开屏遮罩');
  }

  // C. 只开总开关 + 开屏动画（关闭壁纸），__agyIsHostTrulyReady 在无壁纸 DOM 时应立即放行
  {
    const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM();
    const rootEl = new Elem('DIV', 'root');
    rootEl.appendChild(new Elem('MAIN'));
    mockDoc.body.appendChild(rootEl);
    mockWin.__AG_SKIN_CONFIG__ = {
      enabled: true,
      features: {
        themeStyles: true,
        bootAnimation: true,
        dynamicWallpaper: { enabled: false, sourceType: 'video', videoPath: '' }
      }
    };
    globalThis.window = mockWin;
    globalThis.document = mockDoc;
    globalThis.sessionStorage = sessionStorage;
    globalThis.history = { pushState() {}, replaceState() {} };
    globalThis.MutationObserver = MockMutationObserver;
    await import(`../client/modules/wallpaper.js?bootonly=${Date.now()}`);
    assert.equal(mockWin.__agyIsHostTrulyReady(), true, '仅开启开屏动画时主界面框架就绪即放行');
  }
});

test('8.4 Sidecar checkHealthAndHeal 与 loadingOverlay.js 门控对齐检查', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  assert.ok(
    mainSrc.includes('const needWall = cfg?.enabled !== false && cfg?.features?.themeStyles !== false && wallCfg?.enabled === true && wallHasSource;') &&
    mainSrc.includes('const needStyle = needWall;'),
    'checkHealthAndHeal 必须以壁纸激活态作为 needStyle 判定条件，避免纯原版/仅开屏模式误判重注'
  );

  const overlaySrc = fs.readFileSync(path.join(ROOT, 'loadingOverlay.js'), 'utf8');
  assert.ok(overlaySrc.includes('const isBootEnabled = isBootActiveEffective(cfg);'), 'loadingOverlay 必须使用 isBootActiveEffective 判断开屏');
  assert.ok(overlaySrc.includes('this.__agyBootOverlayActive || isWallpaperSkinActive(cfg)'), 'WCO 原型拦截必须仅在开屏中或壁纸激活时强制透明');
  assert.ok(overlaySrc.includes('restoreNativeTitleBarAndBg()'), 'loadingOverlay 退场且无壁纸时必须还原原生标题栏与背景');
});

test('8.5 外观菜单：AI 对话样式移入动态壁纸子配置区并更新引导文案', () => {
  const menuSrc = fs.readFileSync(path.join(ROOT, 'client/modules/appearance-menu.js'), 'utf8');
  const videoWrapStart = menuSrc.indexOf('id="agy-wrap-video-path"');
  const wallLibRowStart = menuSrc.indexOf('id="agy-wallpaper-lib-row"');
  const bootSectionStart = menuSrc.indexOf("createSwitchHtml('agy-opt-boot'");
  const chatRowPos = menuSrc.indexOf('id="agy-chat-style-row"');
  assert.ok(videoWrapStart > 0 && wallLibRowStart > videoWrapStart && bootSectionStart > wallLibRowStart, '必须存在动态壁纸展开区与开屏区块');
  assert.ok(chatRowPos > videoWrapStart && chatRowPos < wallLibRowStart && chatRowPos < bootSectionStart, 'AI 对话样式必须位于 #agy-wrap-video-path 内部，跟随动态壁纸开关显隐');
  assert.ok(menuSrc.includes('#agy-wrap-video-path #agy-chat-style-row'), '幂等重建条件必须检测 #agy-chat-style-row 已嵌套在 #agy-wrap-video-path 内');
  assert.equal(menuSrc.includes('关闭时仅保留毛玻璃穿透'), false, '必须移除误导性的「关闭时仅保留毛玻璃穿透」文案');
});

test('8.6 跨平台补丁识别（macOS/Windows）与 loadingOverlay 退场抗闪白清理闭环', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  assert.ok(mainSrc.includes('function isHostBootOverlayPatched('), 'main.mjs 必须抽取跨平台宿主补丁判定 helper');
  assert.equal(mainSrc.includes('const isWindowsPatched ='), false, '不得再将 loadingOverlay.js 补丁接管硬编码限制在 win32');
  assert.ok(mainSrc.includes("f.bootAnimationConfig.type === 'scene' || f.bootAnimationConfig.mode === 'scene'"), 'shouldInlineWebWallGL 应兼容 scene 开屏 type 与 mode 字段');
  assert.ok(mainSrc.includes('if (!hostPatched && isBootActiveEffective(cfg) && !alreadyBooted)'), 'macOS 已打补丁时 ws.onopen 不得注入 #agy-macos-anti-flash');

  const overlaySrc = fs.readFileSync(path.join(ROOT, 'loadingOverlay.js'), 'utf8');
  assert.ok(overlaySrc.includes('buildRendererBootSyncScript'), 'loadingOverlay.js 应统一构建渲染进程开屏状态同步脚本');
  assert.ok(
    overlaySrc.includes('window.__agyHostOverlayActive = ${overlayActive') &&
    overlaySrc.includes('buildRendererBootSyncScript({ overlayActive: false, removeHosts: true, resumeWallpaper: true })') &&
    overlaySrc.includes('buildRendererBootSyncScript({ overlayActive: false, resumeWallpaper: true })'),
    'loadingOverlay 淡出与移除时必须释放 __agyHostOverlayActive'
  );
  assert.ok(overlaySrc.includes('__agyCleanMacAntiFlash') && overlaySrc.includes('agy-macos-anti-flash'), 'loadingOverlay 必须清理残留的 macOS 防闪白样式并通知 /api/boot-finished');
});

test('8.7 wallpaper.js document_start 挂载后在 DOMContentLoaded 自动迁入 head/body 末位并清除残留防闪白', async () => {
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM({ readyState: 'loading' });
  const docListeners = [];
  const origAddDocListener = mockDoc.addEventListener.bind(mockDoc);
  mockDoc.addEventListener = (type, cb, opts) => {
    docListeners.push({ type, cb, opts });
    origAddDocListener(type, cb, opts);
  };

  // 模拟 document_start 时 head 与 body 尚未构建，但 documentElement 已有残留防闪白样式
  const origHead = mockDoc.head;
  const origBody = mockDoc.body;
  mockDoc.documentElement.children.length = 0;
  mockDoc.documentElement.childNodes.length = 0;
  mockDoc.head = null;
  mockDoc.body = null;
  sessionStorage.setItem('__agy_booted__', 'true');
  mockWin.__agyBootPlaying = false;
  mockWin.__agyMasterBootHandled = true;
  mockWin.__AG_SKIN_PORT__ = 59288;
  mockWin.__AG_SKIN_CONFIG__ = {
    enabled: true,
    features: {
      themeStyles: true,
      bootAnimation: true,
      dynamicWallpaper: { enabled: true, sourceType: 'scene', wallpaperDir: '/fake/scene' }
    }
  };
  const antiFlash = new Elem('STYLE', 'agy-macos-anti-flash');
  mockDoc.documentElement.appendChild(antiFlash);
  mockDoc.documentElement.style.background = '#000000';

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.sessionStorage = sessionStorage;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

  const { initWallpaper } = await import(`../client/modules/wallpaper.js?docstart=${Date.now()}`);
  const handle = initWallpaper({
    enableVideo: true,
    sourceType: 'scene',
    wallpaperDir: '/fake/scene',
    previewFile: 'preview.jpg',
    glassThemeCss: 'html, body { background: transparent !important; }'
  });

  // document_start 阶段应清理残留黑底样式并先挂到 documentElement 防白屏
  assert.equal(mockDoc.getElementById('agy-macos-anti-flash'), null, '非开屏播放期必须清理残留 #agy-macos-anti-flash');
  assert.equal(mockDoc.documentElement.style.background, '', '应清理残留 documentElement 纯黑内联底色');
  assert.ok(mockDoc.getElementById('agy-dynamic-wallpaper-style'));
  assert.ok(mockDoc.getElementById('agy-dynamic-scene'));

  // 宿主 head / body 解析完成并追加宿主样式后触发 DOMContentLoaded
  const hostThemeStyle = new Elem('STYLE', 'host-theme-style');
  origHead.appendChild(hostThemeStyle);
  const rootEl = new Elem('DIV', 'root');
  rootEl.appendChild(new Elem('MAIN'));
  origBody.appendChild(rootEl);
  mockDoc.head = origHead;
  mockDoc.body = origBody;
  mockDoc.documentElement.appendChild(origHead);
  mockDoc.documentElement.appendChild(origBody);
  mockDoc.readyState = 'complete';

  for (const item of docListeners) {
    if (item.type === 'DOMContentLoaded') item.cb();
  }

  const glassStyle = mockDoc.getElementById('agy-dynamic-wallpaper-style');
  const sceneStyle = mockDoc.getElementById('agy-scene-style');
  const sceneBox = mockDoc.getElementById('agy-dynamic-scene');
  const backdrop = mockDoc.getElementById('agy-wallpaper-backdrop');

  assert.equal(glassStyle.parentElement, origHead, 'DOMContentLoaded 后毛玻璃样式必须迁入 document.head');
  assert.equal(sceneStyle.parentElement, origHead, 'DOMContentLoaded 后场景样式必须迁入 document.head');
  assert.equal(origHead.children[origHead.children.length - 1], glassStyle, '毛玻璃样式必须位于 document.head 末位以覆盖宿主样式');
  assert.equal(sceneBox.parentElement, origBody, 'DOMContentLoaded 后场景容器必须迁入 document.body');
  assert.equal(backdrop.parentElement, origBody, 'DOMContentLoaded 后底板必须迁入 document.body');

  // __agyIsHostTrulyReady 在 scene 模式下仍需校验样式与宿主核心容器就绪
  const poster = sceneBox.querySelector('.agy-scene-poster');
  assert.ok(poster, '场景模式应挂载封面占位图');
  poster.complete = true;
  poster.naturalWidth = 1920;
  assert.equal(mockWin.__agyIsHostTrulyReady(), true, 'scene 视觉+样式+主框架均就绪时应放行');

  handle.destroy();
});

test('8.8 补丁脚本与一键修复跨平台脱离重启机制检查', () => {
  const patchSrc = fs.readFileSync(path.join(ROOT, 'scripts/patch-boot-overlay.mjs'), 'utf8');
  assert.ok(patchSrc.includes('function scheduleDetachedMacRestart('), 'macOS 宿主内触发时必须通过 detached 独立进程延迟优雅重启');
  assert.ok(patchSrc.includes('function spawnDetachedWindowsWorker('), 'Windows 宿主内触发时必须先脱离父进程树再杀进程写补丁并重启');
  assert.ok(patchSrc.includes('[A]ntigravity'), 'macOS pgrep/pkill 模式不得误匹配 helper 脚本自身命令行');
  assert.ok(patchSrc.includes("SKIP_RELAUNCH === '1'"), '必须保留 SKIP_RELAUNCH=1 供后台自愈与免重启热更新使用');

  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/skin-engine/main.mjs'), 'utf8');
  assert.ok(mainSrc.includes('function resolvePatchNodeAndEnv('), 'Sidecar 必须正确解析系统 Node 与干净环境变量再派发补丁任务');
  assert.ok(mainSrc.includes('autoRestart: true'), '/api/patch-boot 响应必须标记自动重启行为');
  assert.ok(!mainSrc.includes("env: { ...cleanEnv, SKIP_KILL: '1', SKIP_RELAUNCH: '1' }"), '/api/patch-boot macOS 分支不得再硬编码跳过重启');

  const menuSrc = fs.readFileSync(path.join(ROOT, 'client/modules/appearance-menu.js'), 'utf8');
  assert.ok(menuSrc.includes('自动安全关闭并重启 Antigravity'), '一键修复确认弹窗须明确告知将自动重启');
});

test('8.9 Retina HiDPI 下 scene 壁纸按 devicePixelRatio 缩放、防重复重建且优先加载原生 scene-poster', async () => {
  const { Elem, mockWin, mockDoc, sessionStorage, MockMutationObserver } = createMockDOM({ readyState: 'complete' });
  sessionStorage.setItem('__agy_booted__', 'true');
  mockWin.__agyBootPlaying = false;
  mockWin.__AG_SKIN_PORT__ = 59288;
  mockWin.devicePixelRatio = 2;

  const mountCalls = [];
  const dprChanges = [];
  const createCanvas = () => new Elem('CANVAS');
  mockWin.WebWallGL = {
    mount: async (box, opts) => {
      mountCalls.push(opts);
      const canvas = createCanvas();
      box.appendChild(canvas);
      const inst = {
        canvas,
        setFps() {},
        setFit() {},
        setProperties() {},
        resume() {},
        pause() {},
        destroy() {},
        setRenderDpr(val) {
          dprChanges.push(val);
          // 模拟 WebWallGL k() 重建 canvas
          const nextCanvas = createCanvas();
          box.appendChild(nextCanvas);
          inst.canvas = nextCanvas;
        }
      };
      return inst;
    }
  };

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.sessionStorage = sessionStorage;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

  const { initWallpaper } = await import(`../client/modules/wallpaper.js?hidpi=${Date.now()}`);
  const handle = initWallpaper({
    enableVideo: true,
    sourceType: 'scene',
    wallpaperDir: '/fake/hutao',
    previewFile: 'preview.jpg',
    renderDpr: 1.0,
    sceneRenderer: 'dynamic'
  });

  // 等待 macrotask mountSceneDynamic 完成
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(mountCalls.length, 1, '应挂载一次 WebWallGL');
  assert.equal(mountCalls[0].renderDpr, 2.0, 'Retina (dpr=2) 下 1.0x 设置应传 renderDpr=2.0，不得封顶在 1.0');

  const sceneBox = mockDoc.getElementById('agy-dynamic-scene');
  const poster = sceneBox.querySelector('.agy-scene-poster');
  assert.ok(poster, '应挂载场景海报');
  assert.ok(poster.src.includes('/api/wallpaper-library/scene-poster?folder='), '场景海报应优先使用原生 scene-poster 接口而非缩略图 preview.jpg');
  assert.equal(typeof poster.onerror, 'function', 'scene-poster 应绑定缩略图兜底回调');
  poster.onerror();
  assert.ok(poster.src.includes('/api/wallpaper-library/preview?folder='), 'scene-poster 加载失败时应回落到 preview.jpg');

  // 热更新到 1.5x -> 应传 3.0，并补齐重建 canvas 的样式类；再次传相同 1.5x 不得重复重建
  handle.updateMedia({ renderDpr: 1.5 });
  await new Promise((r) => setTimeout(r, 40));
  handle.updateMedia({ renderDpr: 1.5 });
  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(dprChanges, [3.0], '1.5x * 2 应热调为 3.0，且相同 DPR 不得重复触发 setRenderDpr 重建');
  assert.ok(mockWin.__agySceneRenderer.canvas.classList.contains('agy-scene-canvas'));
  assert.ok(mockWin.__agySceneRenderer.canvas.classList.contains('agy-scene-live'));

  const modalSrc = fs.readFileSync(path.join(ROOT, 'client/modules/media-display-modal.js'), 'utf8');
  assert.ok(modalSrc.includes('__agyAppliedDpr'), 'media-display-modal.js 应同步记录 __agyAppliedDpr 避免保存后重复重建');

  handle.destroy();
});

// Run queue cleanly
for (const item of queue) {
  try {
    await item.fn();
    console.log(`  ✅ [PASS] ${item.name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${item.name}`);
    console.error(err);
    failed++;
  }
}

console.log(`\n========================================`);
console.log(`🎉 启动与首页黑屏回归测试执行完毕！通过数: ${passed}, 失败数: ${failed}`);
console.log(`========================================`);

if (failed > 0) process.exit(1);
