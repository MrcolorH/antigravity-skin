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
