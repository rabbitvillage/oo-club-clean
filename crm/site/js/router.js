// 用網址的 # 後面那段換頁（#/creators/12）。換頁時新的一頁滑進來，舊的一頁淡出
import { h, reducedMotion, errorState, closeAllSheets, loadingBlock } from './ui.js';
import { isAdmin } from './state.js';

let routes = [];
let host;
let shell;
let current = null; // { route, params, el, depth, cleanups }
let navSeq = 0;
// 資料要等的頁面：等這麼久還沒好，就先換過去（新的一頁先空著，轉圈稍後才淡入），資料到了再填進來，
// 不要停在上一頁像卡住（2026-12-03：正式站首頁的資料要等 2.5 秒，期間畫面沒反應）
const SHOW_AFTER_MS = 120;

export function defineRoutes(list) {
  routes = list.map((r) => ({ ...r, re: new RegExp(`^${r.path.replace(/:[a-z_]+/g, '([^/]+)')}$`), keys: (r.path.match(/:[a-z_]+/g) || []).map((k) => k.slice(1)) }));
}

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(query)) };
}

export function match(path) {
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return null;
}

export function navigate(hash, { replace = false } = {}) {
  const target = hash.startsWith('#') ? hash : `#${hash}`;
  if (replace) {
    history.replaceState(null, '', target);
    render();
  } else if (location.hash === target) {
    render();
  } else {
    location.hash = target;
  }
}

// 改網址上的查詢參數（篩選條件），不重畫整頁
export function setQuery(query) {
  const { path } = parseHash();
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.set(k, v);
  const s = u.toString();
  history.replaceState(null, '', `#${path}${s ? `?${s}` : ''}`);
}

export function start({ host: hostEl, shell: shellApi }) {
  host = hostEl;
  shell = shellApi;
  window.addEventListener('hashchange', () => render());
  window.addEventListener('localechange', () => render({ sameRoute: true }));
  render();
}

export function rerender() { render({ sameRoute: true }); }

export async function render({ sameRoute = false } = {}) {
  const seq = ++navSeq;
  const { path, query } = parseHash();
  const found = match(path);
  if (!found) { navigate('#/', { replace: true }); return; }
  const { route, params } = found;
  const guard = shell.guard(route);
  if (guard) { navigate(guard, { replace: true }); return; }
  if (route.role === 'admin' && !isAdmin()) { navigate('#/', { replace: true }); return; }

  closeAllSheets();
  const depth = route.depth || 1;
  const prev = current;
  let dir = 'rise';
  if (prev && !sameRoute) {
    if (depth > prev.depth) dir = 'push';
    else if (depth < prev.depth) dir = 'pop';
  }
  const el = h('div', { class: 'view' });
  const ctx = {
    params, query, el,
    alive: () => seq === navSeq && el.isConnected,
    setTitle: (title, opts) => shell.setTop({ title, ...opts }),
    onCleanup: (fn) => cleanups.push(fn),
  };
  const cleanups = [];
  shell.beforeView(route, ctx);
  // 換頁一開始，上一頁就不能再按（等資料的時候不會誤按到舊畫面的按鈕）
  if (prev && !sameRoute) prev.el.inert = true;

  let shown = false;
  let waiting = null;
  const show = () => {
    shown = true;
    if (prev) runAll(prev.cleanups);
    swap(el, prev ? prev.el : null, sameRoute ? 'none' : dir);
    current = { route, params, el, depth, cleanups };
  };
  // 切語言這類同一頁重畫：舊的內容留著直到新的好了，不顯示轉圈
  const timer = sameRoute ? 0 : setTimeout(() => {
    if (seq !== navSeq) return;
    waiting = h('div', { class: 'view-waiting' }, loadingBlock());
    el.append(waiting);
    show();
  }, SHOW_AFTER_MS);

  let content = null;
  let failure = null;
  try {
    content = await route.view(ctx);
  } catch (err) {
    failure = err;
    // 後端回的錯（找不到、沒權限、網路不在清單…）畫面上已經寫清楚了；只有程式自己的錯才記到主控台
    if (!(err && err.name === 'ApiError')) console.warn(err);
  }
  clearTimeout(timer);
  if (seq !== navSeq) {
    // 已經換到別頁：這一頁還沒顯示就在這裡收；已經先顯示了，由換過來的那一頁收（它的上一頁就是這一頁）
    if (!shown) runAll(cleanups);
    return;
  }
  if (waiting) waiting.remove();
  if (failure) el.append(errorState(failure, () => render({ sameRoute: true })));
  else if (content && content !== el) el.append(content);
  if (shown) fillIn(el);
  else show();
  shell.afterView(route, ctx);
}

function runAll(fns) {
  (fns || []).forEach((fn) => { try { fn(); } catch { /* 忽略 */ } });
}

// 先換過去的一頁，內容到了整頁淡入
function fillIn(el) {
  if (reducedMotion()) return;
  el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

function swap(el, old, dir) {
  if (old && old.isConnected) {
    // 舊的一頁留在原位淡出（先固定它的位置，捲回頂端時才不會跳）
    const sy = window.scrollY;
    old.style.position = 'absolute';
    old.style.left = '0';
    old.style.right = '0';
    old.style.top = `${-sy + (old.offsetTop || 0)}px`;
    old.style.padding = getComputedStyle(host).padding;
    old.style.paddingTop = '0';
    old.classList.add('view-exit');
    setTimeout(() => old.remove(), dir === 'none' ? 0 : 170);
    if (dir === 'none') old.remove();
  }
  if (dir !== 'none') window.scrollTo(0, 0);
  if (dir === 'none' || reducedMotion()) {
    if (dir !== 'none') el.classList.add('view-enter');
    host.append(el);
    if (dir !== 'none') { void el.offsetWidth; el.classList.remove('view-enter'); }
    return;
  }
  el.classList.add('view-enter');
  if (dir === 'push') el.classList.add('from-right');
  if (dir === 'pop') el.classList.add('from-left');
  host.append(el);
  void el.offsetWidth;
  requestAnimationFrame(() => {
    el.classList.remove('view-enter');
    setTimeout(() => el.classList.remove('from-right', 'from-left'), 400);
  });
}

export const currentRoute = () => current;
