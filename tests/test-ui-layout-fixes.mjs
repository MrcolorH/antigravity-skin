import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('glass-theme.css: inline code pills cover headings, tables, blockquotes, and [data-markdown-root] with text-shadow: none', () => {
  const css = readText('client/styles/glass-theme.css');

  assert.ok(
    css.includes(':is(p, li, h1, h2, h3, h4, h5, h6, blockquote, th, td, summary, dt, dd) code:not(pre code)'),
    'inline code rule must cover headings (h1..h6), tables, blockquotes, and paragraphs/lists'
  );
  assert.ok(
    css.includes('[data-markdown-root] > code:not(pre code)'),
    'inline code rule must cover direct children of [data-markdown-root]'
  );

  const nativeIdx = css.indexOf('html.agy-chat-native [data-testid="conversation-view"] :is(');
  assert.ok(nativeIdx > 0, 'native chat mode must style all inline code contexts');
  const nativeSection = css.slice(nativeIdx, nativeIdx + 3600);
  const shadowResetMatches = nativeSection.match(/text-shadow:\s*none\s*!important;/g) || [];
  assert.equal(shadowResetMatches.length, 2, 'both light and dark native inline-code blocks must clear inherited text-shadow');
});

test('glass-theme.css: sidebar section headers only reset position on sticky items and avoid negative/overflow margins', () => {
  const css = readText('client/styles/glass-theme.css');

  assert.ok(
    !css.includes('[role="navigation"] div.bg-sidebar:has([data-testid="section-header"])'),
    'must not force position: static onto position: absolute virtualized section wrappers'
  );
  assert.ok(
    css.includes('[role="navigation"] div.bg-sidebar[style*="position: sticky"]'),
    'must scope position: static only to active sticky section wrappers'
  );
  const secHeaderStart = css.indexOf('4.05 侧边栏分类大标题');
  const secHeaderChunk = css.slice(secHeaderStart, secHeaderStart + 900);
  assert.ok(secHeaderChunk.includes('margin: 0 !important;'), 'section headers must keep zero vertical margin to match 24px virtual row height');
  assert.ok(!secHeaderChunk.includes('margin-top: 6px'), 'must not push section headers down by 6px into the row below');
});

test('glass-theme.css & index.js: conversation-navigator reserve var and contrast rules exist and clean up on disable', () => {
  const css = readText('client/styles/glass-theme.css');
  const indexJs = readText('client/index.js');

  assert.ok(
    css.includes('[data-testid="conversation-view"][data-agy-nav-reserve="true"]'),
    'glass-theme.css must override --conversation-nav-reserve when data-agy-nav-reserve="true"'
  );
  assert.ok(
    css.includes('--conversation-nav-reserve: max(3.5rem, calc(44px + 0.75rem)) !important;'),
    'reserved spacing must ensure >= 40px gap between rail and content across font scales'
  );
  assert.ok(
    css.includes('[data-testid="conversation-navigator"] [data-testid="conversation-navigator-turn"]'),
    'glass-theme.css must provide wallpaper-adaptive dot contrast'
  );
  assert.ok(
    indexJs.includes('data-agy-nav-reserve'),
    'client/index.js must strip data-agy-nav-reserve when wallpaper skin is disabled'
  );
});

test('wallpaper.js: navReserveController sets data-agy-nav-reserve only when sidebar/narrow width squeezes gap < 44px', async () => {
  const winListeners = new Map();
  const docListeners = new Map();
  const observedList = [];

  class StyleObj {
    constructor() { this._map = new Map(); }
    setProperty(k, v) { this._map.set(k, String(v)); }
    getPropertyValue(k) { return this._map.get(k) || ''; }
    removeProperty(k) { this._map.delete(k); }
  }

  class MockElem {
    constructor(tagName = 'DIV', id = '') {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.dataset = {};
      this.attrs = new Map();
      if (id) this.attrs.set('id', id);
      this.style = new StyleObj();
      this.classList = {
        _set: new Set(),
        add(...xs) { xs.forEach(x => this._set.add(x)); },
        remove(...xs) { xs.forEach(x => this._set.delete(x)); },
        contains(x) { return this._set.has(x); },
        toggle(x, f) { if (f) this._set.add(x); else this._set.delete(x); }
      };
      this.children = [];
      this.childNodes = [];
      this.parentElement = null;
      this.isConnected = true;
      this.clientWidth = 0;
      this._rect = { left: 0, right: 0, width: 0, height: 0, top: 0, bottom: 0 };
      this._cs = { paddingRight: '16px', maxWidth: '960px', fontSize: '16px' };
    }
    get firstElementChild() { return this.children[0] || null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); this.childNodes.push(c); return c; }
    prepend(c) { c.parentElement = this; this.children.unshift(c); this.childNodes.unshift(c); return c; }
    remove() { this.isConnected = false; if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(x => x !== this); } }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    getBoundingClientRect() { return { ...this._rect }; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children) {
          if (matches(c, sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
  }

  function matches(el, sel) {
    return sel.split(',').map(s => s.trim()).some((part) => {
      const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (m) {
        if (m[2] !== undefined) return el.getAttribute(m[1]) === m[2];
        return el.hasAttribute(m[1]);
      }
      if (part.startsWith('#')) return el.id === part.slice(1);
      return false;
    });
  }

  const htmlEl = new MockElem('HTML');
  htmlEl._cs = { fontSize: '16px' };
  const headEl = new MockElem('HEAD');
  const bodyEl = new MockElem('BODY');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  const cv = new MockElem('DIV');
  cv.setAttribute('data-testid', 'conversation-view');
  const navRail = new MockElem('NAV');
  navRail.setAttribute('data-testid', 'conversation-navigator');
  navRail._rect = { left: 259, right: 287, width: 28, height: 600, top: 40, bottom: 640 };

  const vp = new MockElem('DIV');
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  vp.clientWidth = 900;
  vp._cs = { paddingRight: '16px' };

  const ga = new MockElem('DIV');
  ga._cs = { maxWidth: '960px' };
  ga._rect = { left: 275, right: 1143, width: 868, height: 600, top: 40, bottom: 640 };

  vp.appendChild(ga);
  cv.appendChild(navRail);
  cv.appendChild(vp);
  bodyEl.appendChild(cv);

  const mockWin = {
    __AG_SKIN_PORT__: 59288,
    __AG_SKIN_GLASS_CSS__: '/* test */',
    __AG_SKIN_CONFIG__: { enabled: true, features: { dynamicWallpaper: { enabled: false } } },
    addEventListener(k, fn) { winListeners.set(k, fn); },
    removeEventListener() {},
    getComputedStyle(el) { return el._cs || { paddingRight: '16px', maxWidth: 'none', fontSize: '16px' }; },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); }
  };

  const mockDoc = {
    readyState: 'complete',
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    hidden: false,
    visibilityState: 'visible',
    createElement(tag) { return new MockElem(tag); },
    getElementById(id) { return htmlEl.querySelector(`#${id}`); },
    querySelector(sel) { return htmlEl.querySelector(sel); },
    querySelectorAll(sel) { return htmlEl.querySelectorAll(sel); },
    addEventListener(k, fn) { docListeners.set(k, fn); },
    removeEventListener() {}
  };

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.getComputedStyle = mockWin.getComputedStyle;
  globalThis.requestAnimationFrame = mockWin.requestAnimationFrame;
  globalThis.cancelAnimationFrame = mockWin.cancelAnimationFrame;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.sessionStorage = { getItem() { return 'true'; }, setItem() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.ResizeObserver = class {
    observe(target) { observedList.push(target); }
    disconnect() {}
  };

  const { initWallpaper } = await import(`../client/modules/wallpaper.js?nav=${Date.now()}`);
  const handle = initWallpaper({ enableVideo: false, glassThemeCss: '/* test */' });

  // Case 1: Sidebar expanded (vpWidth=900, maxW=960) -> natural gap = 16 - 28 = -12 < 44 -> reserve enabled
  assert.equal(cv.getAttribute('data-agy-nav-reserve'), 'true');
  assert.ok(observedList.includes(vp) && observedList.includes(navRail), 'ResizeObserver must watch viewport and rail');

  // Case 2: Sidebar collapsed on wide viewport (vpWidth=1160, maxW=960) -> naturalGaLeft = 16 + (1160-32-960)/2 = 100, gap = 72 >= 44 -> reserve removed
  vp.clientWidth = 1160;
  mockWin.__agyNavReserveController.sync();
  assert.equal(cv.hasAttribute('data-agy-nav-reserve'), false);

  // Case 3: Narrow window again, but navigator marked data-too-short="true" -> reserve removed
  vp.clientWidth = 900;
  navRail.setAttribute('data-too-short', 'true');
  mockWin.__agyNavReserveController.sync();
  assert.equal(cv.hasAttribute('data-agy-nav-reserve'), false);

  // Case 4: Back to normal height while narrow -> reserve re-enabled, then cleared on destroy()
  navRail.removeAttribute('data-too-short');
  mockWin.__agyNavReserveController.sync();
  assert.equal(cv.getAttribute('data-agy-nav-reserve'), 'true');

  handle.destroy();
  assert.equal(cv.hasAttribute('data-agy-nav-reserve'), false);
});

test('glass-theme.css: user bubble frame prevents overflow in expanded, collapsed, and unenhanced states', () => {
  const css = readText('client/styles/glass-theme.css');

  // 1. Base .agy-user-bubble-frame card rule must NOT force overflow: visible over expanded/collapsed states
  const frameRuleStart = css.indexOf('/* 用户提问文本气泡主体：仅包裹文字');
  assert.ok(frameRuleStart > 0, 'base user bubble frame section must exist');
  const frameRuleEnd = css.indexOf('/* 深色模式适配', frameRuleStart);
  assert.ok(frameRuleEnd > frameRuleStart, 'base user bubble frame end marker must exist');
  const frameRuleChunk = css.slice(frameRuleStart, frameRuleEnd);
  assert.ok(frameRuleChunk.includes('overflow: hidden !important;'), 'base user bubble frame must clip overflow instead of overflow: visible');
  assert.ok(!frameRuleChunk.includes('overflow: visible !important;'), 'base user bubble frame must not set overflow: visible');

  // 2. Unenhanced/uncollapsed state clears native max-h-* constraints so text never spills past card height
  assert.ok(
    css.includes('[data-testid="user-input-step"]:not([data-user-collapsed="true"]):not([data-user-collapsed="false"]) .agy-user-bubble-frame'),
    'must reset native max-height on unenhanced .agy-user-bubble-frame'
  );
  assert.ok(
    css.includes('[data-testid="user-input-step"]:not([data-user-collapsed="true"]) [class*="max-h-"]:not(.user-bubble-card):not(.agy-user-bubble-frame)'),
    'must reset native max-h-* descendants when not collapsed'
  );

  // 3. Expanded state (data-user-collapsed="false") targets .agy-user-bubble-frame with high specificity and 50vh + overflow-y: auto
  assert.ok(
    css.includes('[data-testid="user-input-step"][data-user-collapsed="false"] div.agy-user-bubble-frame.relative.p-px.rounded-xl.bg-card-border'),
    'expanded 50vh scroll rule must match div.agy-user-bubble-frame.relative.p-px.rounded-xl.bg-card-border'
  );
  const expandedStart = css.indexOf('展开态视窗防遮挡');
  assert.ok(expandedStart > 0);
  const expandedEnd = css.indexOf('气泡内部子元素及外层', expandedStart);
  assert.ok(expandedEnd > expandedStart);
  const expandedChunk = css.slice(expandedStart, expandedEnd);
  assert.ok(expandedChunk.includes('max-height: 50vh !important;'), 'expanded bubble frame must cap height at 50vh');
  assert.ok(expandedChunk.includes('overflow-y: auto !important;'), 'expanded bubble frame must enable vertical scrolling');
  assert.ok(expandedChunk.includes('overflow-x: hidden !important;'), 'expanded bubble frame must hide horizontal overflow');
  assert.ok(!expandedChunk.includes('scrollbar-width: thin !important;'), 'must not set scrollbar-width: thin which disables ::-webkit-scrollbar in Chromium 121+');
  assert.ok(!expandedChunk.includes('div[class*="max-w-"][class*="80%"],'), 'must not constrain outer max-w-[80%] wrapper when media is outside text frame');

  // 4. Collapsed state prevents flex-shrink squashing and matches [data-testid="user-input-step"]
  assert.ok(
    css.includes('[data-testid="user-input-step"][data-user-collapsed="true"] [data-testid="user-message-content"]'),
    'collapsed state must target [data-testid="user-input-step"] directly'
  );
  assert.ok(
    css.includes('flex-shrink: 0 !important;'),
    'collapsed/expanded bubble content must set flex-shrink: 0 to prevent flexbox vertical squashing'
  );

  // 5. Native chat mode does not strip .user-bubble-card unless it is on legacy max-w-[80%] wrapper
  assert.ok(
    css.includes('html.agy-chat-native .user-bubble-card[class*="max-w-"][class*="80%"]'),
    'html.agy-chat-native transparent reset must only target legacy max-w-[80%] wrapper'
  );
});

test('wallpaper.js: enhances existing, multi-paragraph, mutated, and inline-edited user bubbles safely', async () => {
  let observerCallback = null;
  const observedBubbles = [];

  class StyleObj {
    constructor() { this._map = new Map(); }
    setProperty(k, v) { this._map.set(k, String(v)); }
    getPropertyValue(k) { return this._map.get(k) || ''; }
    removeProperty(k) { this._map.delete(k); }
  }

  class MockElem {
    constructor(tagName = 'DIV', id = '') {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.dataset = {};
      this.attrs = new Map();
      if (id) this.attrs.set('id', id);
      this.style = new StyleObj();
      this._classList = new Set();
      const self = this;
      this.classList = {
        add(...xs) { xs.forEach(x => self._classList.add(x)); },
        remove(...xs) { xs.forEach(x => self._classList.delete(x)); },
        contains(x) { return self._classList.has(x); },
        toggle(x, f) { if (f) self._classList.add(x); else self._classList.delete(x); }
      };
      this.children = [];
      this.childNodes = [];
      this.parentElement = null;
      this.isConnected = true;
      this._text = '';
      this._rect = { left: 0, right: 100, width: 100, height: 40, top: 0, bottom: 40 };
    }
    get className() { return Array.from(this._classList).join(' '); }
    set className(v) { this._classList = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map(c => c.textContent).join('');
    }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; this.childNodes = []; }
    get firstElementChild() { return this.children[0] || null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); this.childNodes.push(c); return c; }
    prepend(c) { c.parentElement = this; this.children.unshift(c); this.childNodes.unshift(c); return c; }
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(x => x !== this);
        this.parentElement.childNodes = this.parentElement.childNodes.filter(x => x !== this);
        this.parentElement = null;
      }
    }
    contains(other) {
      if (!other) return false;
      if (other === this) return true;
      return this.children.some(c => c.contains(other));
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    getBoundingClientRect() { return { ...this._rect }; }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matches(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children) {
          if (matches(c, sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
  }

  function matchesSingle(el, token) {
    if (!token) return false;
    if (token.startsWith('#')) return el.id === token.slice(1);
    if (token.startsWith('.')) return el.classList.contains(token.slice(1).replace(/\\\//g, '/').replace(/\\\[/g, '[').replace(/\\\]/g, ']').replace(/\\%/g, '%'));
    if (token.startsWith('[')) {
      const m = /^\[([a-zA-Z0-9_-]+)(?:(\*)?="([^"]*)")?\]$/.exec(token);
      if (!m) return false;
      if (m[3] !== undefined) {
        const val = m[1] === 'class' ? el.className : el.getAttribute(m[1]);
        if (val == null) return false;
        return m[2] === '*' ? val.includes(m[3]) : val === m[3];
      }
      return el.hasAttribute(m[1]);
    }
    const tagAttr = /^([a-zA-Z0-9]+)(\[[^\]]+\]|\.[^.]+)$/.exec(token);
    if (tagAttr) {
      return el.tagName === tagAttr[1].toUpperCase() && matchesSingle(el, tagAttr[2]);
    }
    return el.tagName === token.toUpperCase();
  }

  function matches(el, sel) {
    return sel.split(',').map(s => s.trim()).some(part => matchesSingle(el, part));
  }

  const htmlEl = new MockElem('HTML');
  const headEl = new MockElem('HEAD');
  const bodyEl = new MockElem('BODY');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  // Build an existing multi-paragraph user bubble (each paragraph is 1 short line, total 4 lines > 3)
  function buildUserStep(paragraphs) {
    const step = new MockElem('DIV');
    step.setAttribute('data-testid', 'user-input-step');
    const outer = new MockElem('DIV');
    outer.className = 'max-w-[80%]';
    const frame = new MockElem('DIV');
    frame.className = 'agy-user-bubble-frame relative p-px rounded-xl bg-card-border';
    const trigger = new MockElem('DIV');
    trigger.setAttribute('data-testid', 'lifted-context-menu-trigger');
    const bubble = new MockElem('DIV');
    bubble.setAttribute('data-testid', 'user-message-bubble');
    const content = new MockElem('DIV');
    content.setAttribute('data-testid', 'user-message-content');
    paragraphs.forEach(pText => {
      const p = new MockElem('DIV');
      p.setAttribute('data-quotable', 'true');
      p.className = 'whitespace-pre-wrap';
      p.textContent = pText;
      content.appendChild(p);
    });
    bubble.appendChild(content);
    trigger.appendChild(bubble);
    frame.appendChild(trigger);
    outer.appendChild(frame);
    step.appendChild(outer);
    return { step, frame, content };
  }

  const multi = buildUserStep(['line 1', 'line 2', 'line 3', 'line 4']);
  const dynamicStep = buildUserStep(['short text']);
  bodyEl.appendChild(multi.step);
  bodyEl.appendChild(dynamicStep.step);

  const mockWin = {
    __AG_SKIN_PORT__: 59288,
    __AG_SKIN_GLASS_CSS__: '/* test */',
    __AG_SKIN_CONFIG__: { enabled: true, features: { themeStyles: true, dynamicWallpaper: { enabled: true, sourceType: 'video', videoPath: '/fake/v.mp4' } } },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle() { return { paddingRight: '16px', maxWidth: 'none', fontSize: '16px' }; },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); }
  };
  const mockDoc = {
    readyState: 'complete',
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    hidden: false,
    visibilityState: 'visible',
    createElement(tag) { return new MockElem(tag); },
    getElementById(id) { return htmlEl.querySelector(`#${id}`); },
    querySelector(sel) { return htmlEl.querySelector(sel); },
    querySelectorAll(sel) { return htmlEl.querySelectorAll(sel); },
    addEventListener() {},
    removeEventListener() {}
  };

  globalThis.window = mockWin;
  globalThis.document = mockDoc;
  globalThis.getComputedStyle = mockWin.getComputedStyle;
  globalThis.requestAnimationFrame = mockWin.requestAnimationFrame;
  globalThis.cancelAnimationFrame = mockWin.cancelAnimationFrame;
  globalThis.history = { pushState() {}, replaceState() {} };
  globalThis.sessionStorage = { getItem() { return 'true'; }, setItem() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.MutationObserver = class {
    constructor(cb) { observerCallback = cb; }
    observe() {}
    disconnect() {}
  };
  globalThis.IntersectionObserver = class {
    constructor(cb) { this._cb = cb; }
    observe(target) {
      observedBubbles.push(target);
      this._cb([{ target, isIntersecting: true }]);
    }
    unobserve() {}
    disconnect() {}
  };

  const { initWallpaper } = await import(`../client/modules/wallpaper.js?bubbles=${Date.now()}`);
  const handle = initWallpaper({ enableVideo: false, glassThemeCss: '/* test */' });

  // Wait for initial scheduleEnhanceUserBubbles rAF
  await new Promise(r => setTimeout(r, 30));

  // 1. Existing multi-paragraph step is enhanced on init and collapsed to 2 lines
  assert.equal(multi.step.getAttribute('data-user-collapsible'), 'true', '4 separate paragraphs must count as > 3 lines');
  assert.equal(multi.step.getAttribute('data-user-collapsed'), 'true');
  assert.equal(multi.frame.getAttribute('data-user-collapsed'), 'true');
  assert.ok(multi.frame.classList.contains('user-bubble-card'), '.agy-user-bubble-frame must receive .user-bubble-card');
  const toggleBtn = multi.frame.querySelector('.agy-user-collapse-btn');
  assert.ok(toggleBtn, 'toggle button must be mounted on .agy-user-bubble-frame');

  // Clicking toggle button switches both step and frame to expanded ("false")
  toggleBtn.onclick({ stopPropagation() {}, preventDefault() {} });
  assert.equal(multi.step.getAttribute('data-user-collapsed'), 'false');
  assert.equal(multi.frame.getAttribute('data-user-collapsed'), 'false');

  // 2. Short step starts uncollapsible, then grows via DOM mutation -> re-evaluated!
  assert.equal(dynamicStep.step.getAttribute('data-user-collapsible'), 'false');
  assert.equal(dynamicStep.frame.querySelector('.agy-user-collapse-btn'), null);

  dynamicStep.content.children[0].textContent = 'A'.repeat(120);
  observerCallback([{ target: dynamicStep.content.children[0], addedNodes: [], removedNodes: [] }]);
  await new Promise(r => setTimeout(r, 230));

  assert.equal(dynamicStep.step.getAttribute('data-user-collapsible'), 'true', 'mutated step that grows > 100 chars must be re-evaluated');
  assert.equal(dynamicStep.step.getAttribute('data-user-collapsed'), 'true');
  assert.ok(dynamicStep.frame.querySelector('.agy-user-collapse-btn'), 'mutated long step must gain toggle button');

  // 3. Inline editing inside step removes collapse state until editing completes
  const editor = new MockElem('DIV');
  editor.setAttribute('contenteditable', 'true');
  dynamicStep.content.appendChild(editor);
  observerCallback([{ target: dynamicStep.content, addedNodes: [editor], removedNodes: [] }]);
  await new Promise(r => setTimeout(r, 230));

  assert.equal(dynamicStep.step.hasAttribute('data-user-collapsed'), false, 'active inline editor must not stay collapsed');
  assert.equal(dynamicStep.frame.querySelector('.agy-user-collapse-btn'), null, 'active inline editor must remove toggle button');

  handle.destroy();
});

test('glass-theme.css: preserves native .md-table-bleed wide tables without contain:paint clipping or width override', () => {
  const css = readText('client/styles/glass-theme.css');

  // 1. Must not apply contain: layout paint to [data-markdown-root] via generic div:has(> pre)
  assert.ok(
    !css.includes('\ndiv:has(> pre) {'),
    'must not use unconstrained div:has(> pre) which matches [data-markdown-root] and clips .md-table-host bleed'
  );
  assert.ok(
    css.includes('div:not([data-markdown-root]):not(:has(.md-table-host)):has(> pre)'),
    'contain: layout paint rule must exclude [data-markdown-root] and ancestors of .md-table-host'
  );

  // 2. Must not override native table.md-table-el width/min-width/max-width (breaks [data-md-table-measuring])
  assert.ok(
    !css.includes('\ntable {\n'),
    'must not force width/min-width/max-width globally on native table.md-table-el'
  );
  assert.ok(
    css.includes('table:not(.md-table-el):not(.md-table-modal-el)'),
    'max-content fallback must only apply to legacy non-native tables'
  );

  // 3. Must not override native .md-table-scroll / .md-table-modal-scroll layout or scrollbar
  assert.ok(
    !css.includes('\ndiv:has(> table) {'),
    'must not clobber native .md-table-scroll / .md-table-modal-scroll via generic div:has(> table)'
  );
  assert.ok(
    css.includes('div:not(.md-table-scroll):not(.md-table-modal-scroll):has(> table:not(.md-table-el):not(.md-table-modal-el))'),
    'table scroll wrapper fallback must exclude native .md-table-scroll and .md-table-modal-scroll'
  );

  // 4. Bubble card mode contains .md-table-host inside the card, while native frameless mode keeps native bleed
  assert.ok(
    css.includes('html:not(.agy-chat-native) .md-table-bleed [data-testid="agent-response"] .md-table-host[data-width-mode]'),
    'bubble card mode must contain .md-table-host inside the glass card while html.agy-chat-native keeps native bleed'
  );
});
