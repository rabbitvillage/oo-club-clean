// 外框：電腦版左邊側邊欄、手機版下方分頁列；上方列捲動後才出現小標題（像 iOS）
import { h, icon, clear, segmented, toast, errMsg, loadingBlock, avatar } from './ui.js';
import { t, getLocale, setLocale } from './i18n.js';
import { api, onAuthRequired, ApiError } from './api.js';
import { store, loadMe, isAdmin, forget, onBadges, setBadges } from './state.js';
import { defineRoutes, start, navigate, parseHash, match, rerender } from './router.js';

import * as login from './views/login.js';
import * as home from './views/home.js';
import * as board from './views/board.js';
import * as list from './views/list.js';
import * as creator from './views/creator.js';
import * as workbench from './views/workbench.js';
import * as imports from './views/imports.js';
import * as templatesView from './views/templates.js';
import * as dnc from './views/dnc.js';
import * as inbox from './views/inbox.js';
import * as notices from './views/notices.js';
import * as settings from './views/settings.js';
import * as users from './views/users.js';
import * as audit from './views/audit.js';
import * as meView from './views/me.js';
import * as more from './views/more.js';

export const NAV = [
  { sec: 'nav.sec.work', items: [
    { id: 'home', href: '#/', icon: 'house', label: 'nav.home' },
    { id: 'workbench', href: '#/workbench', icon: 'paperplane', label: 'nav.workbench' },
    { id: 'board', href: '#/board', icon: 'columns', label: 'nav.board' },
    { id: 'list', href: '#/creators', icon: 'list', label: 'nav.list' },
  ] },
  { sec: 'nav.sec.data', items: [
    { id: 'imports', href: '#/imports', icon: 'import', label: 'nav.imports' },
    { id: 'templates', href: '#/templates', icon: 'doc', label: 'nav.templates' },
    { id: 'dnc', href: '#/dnc', icon: 'nosign', label: 'nav.dnc', badge: 'lifts' },
  ] },
  { sec: 'nav.sec.admin', admin: true, items: [
    { id: 'inbox', href: '#/inbox', icon: 'tray', label: 'nav.inbox', badge: 'inbox' },
    { id: 'notices', href: '#/notices', icon: 'bell', label: 'nav.notices', badge: 'notices' },
    { id: 'users', href: '#/users', icon: 'users', label: 'nav.users' },
    { id: 'settings', href: '#/settings', icon: 'gear', label: 'nav.settings' },
  ] },
  { sec: 'nav.sec.account', items: [
    { id: 'audit', href: '#/audit', icon: 'clock', label: 'nav.audit' },
    { id: 'me', href: '#/me', icon: 'person', label: 'nav.me' },
  ] },
];

const TABS = [
  { id: 'home', href: '#/', icon: 'house', label: 'nav.home' },
  { id: 'workbench', href: '#/workbench', icon: 'paperplane', label: 'nav.workbench_short' },
  { id: 'list', href: '#/creators', icon: 'list', label: 'nav.list' },
  { id: 'board', href: '#/board', icon: 'columns', label: 'nav.board' },
  { id: 'more', href: '#/more', icon: 'more', label: 'nav.more', badge: 'any' },
];

let app, sidebar, navEl, footEl, topbar, topLeft, topTitle, topRight, tabbar, viewHost;
let activeNav = null;
let badgeTimer = null;

export async function boot() {
  app = document.getElementById('app');
  defineRoutes([
    { path: '/login', view: login.renderLogin, public: true, bare: true },
    { path: '/setup/:token', view: login.renderSetup, public: true, bare: true },
    { path: '/invite/:token', view: login.renderInvite, public: true, bare: true },
    { path: '/', view: home.render, nav: 'home' },
    { path: '/workbench', view: workbench.render, nav: 'workbench' },
    { path: '/board', view: board.render, nav: 'board', wide: true },
    { path: '/creators', view: list.render, nav: 'list' },
    { path: '/creators/:id', view: creator.render, nav: 'list', depth: 2 },
    { path: '/imports', view: imports.render, nav: 'imports' },
    { path: '/imports/:id', view: imports.renderReport, nav: 'imports', depth: 2 },
    { path: '/templates', view: templatesView.render, nav: 'templates' },
    { path: '/dnc', view: dnc.render, nav: 'dnc' },
    { path: '/inbox', view: inbox.render, nav: 'inbox', role: 'admin' },
    { path: '/notices', view: notices.render, nav: 'notices', role: 'admin' },
    { path: '/users', view: users.render, nav: 'users', role: 'admin' },
    { path: '/settings', view: settings.render, nav: 'settings', role: 'admin' },
    { path: '/audit', view: audit.render, nav: 'audit' },
    { path: '/me', view: meView.render, nav: 'me' },
    { path: '/more', view: more.render, nav: 'more' },
  ]);

  onAuthRequired(() => {
    if (!store.me) return;
    forget();
    home.forgetHome();
    toast(t('err.auth_required'), 'warn');
    const { path } = parseHash();
    sessionStorage.setItem('crm.after_login', location.hash || '#/');
    if (path !== '/login') navigate('#/login', { replace: true });
  });

  // 先看登入了沒
  clear(app);
  app.append(loadingBlock());
  const { path } = parseHash();
  const found = match(path);
  if (!(found && found.route.public)) {
    try {
      await loadMe();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ip_blocked') { blockedPage(); return; }
      if (!(err instanceof ApiError && err.status === 401)) { offlinePage(err); return; }
    }
  }
  buildShell();
  start({ host: viewHost, shell: shellApi });
  window.addEventListener('localechange', () => { renderNav(); renderTabs(); syncLocaleToAccount(); });
  onBadges(() => { renderNav(); renderTabs(); });
}

function syncLocaleToAccount() {
  if (!store.me) return;
  api.patch('/api/me', { locale: getLocale() }).then((m) => { if (m && m.user) store.me = m; }).catch(() => {});
}

const shellApi = {
  // 沒登入只能看登入頁；登入了就不用再看登入頁
  guard(route) {
    if (route.public) {
      if (route.path === '/login' && store.me) return sessionStorage.getItem('crm.after_login') || '#/';
      return null;
    }
    if (!store.me) {
      const target = location.hash || '#/';
      if (!target.startsWith('#/login')) sessionStorage.setItem('crm.after_login', target);
      return '#/login';
    }
    return null;
  },
  beforeView(route) {
    app.classList.toggle('bare', !!route.bare);
    const bare = !!route.bare;
    sidebar.hidden = bare;
    tabbar.hidden = bare;
    topbar.hidden = bare;
    setTop({ title: '' });
    activeNav = route.nav || null;
    renderNav();
    renderTabs();
  },
  afterView(route) {
    if (!route.bare && store.me) refreshBadges();
  },
  setTop,
};

export function setTop({ title = '', back = null, actions = null } = {}) {
  topTitle.textContent = title;
  clear(topLeft);
  if (back) topLeft.append(h('a', { class: 'back-btn', href: back.href }, icon('chevronLeft'), h('span', { class: 'ellipsis' }, back.label)));
  clear(topRight);
  if (actions) topRight.append(...[actions].flat().filter(Boolean));
  document.title = title ? `${title} · ${t('app.name')}` : t('app.name');
}

function buildShell() {
  clear(app);
  app.classList.remove('booting');
  sidebar = h('aside', { class: 'sidebar', 'aria-label': t('nav.label') });
  navEl = h('nav', { class: 'nav' });
  footEl = h('div', { class: 'sidebar-foot' });
  sidebar.append(brandEl(), navEl, footEl);
  topLeft = h('div', { class: 'topbar-left' });
  topTitle = h('div', { class: 'topbar-title' });
  topRight = h('div', { class: 'topbar-right' });
  topbar = h('header', { class: 'topbar' }, topLeft, topTitle, topRight);
  viewHost = h('main', { class: 'view-host', id: 'view-host' });
  tabbar = h('nav', { class: 'tabbar', 'aria-label': t('nav.label') });
  app.append(sidebar, h('div', { class: 'main' }, topbar, viewHost), tabbar);
  const onScroll = () => topbar.classList.toggle('scrolled', window.scrollY > 36);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

function brandEl() {
  return h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, icon('users')), h('span', { class: 'brand-name' }, t('app.name')), envPill());
}

function envPill() {
  const env = store.me && store.me.app && store.me.app.env;
  return env && env !== 'production' ? h('span', { class: 'env-pill' }, t('app.env_dev')) : null;
}

function renderNav() {
  if (!navEl) return;
  // 側欄最上面的名稱跟著換繁簡；登入後才知道是不是測試環境，也一起重畫
  const brand = sidebar && sidebar.querySelector('.brand');
  if (brand) brand.replaceWith(brandEl());
  clear(navEl);
  const admin = isAdmin();
  for (const sec of NAV) {
    if (sec.admin && !admin) continue;
    const box = h('div', { class: 'nav-section' }, h('div', { class: 'nav-section-title' }, t(sec.sec)));
    for (const it of sec.items) {
      const n = it.badge ? store.badges[it.badge] || 0 : 0;
      box.append(h('a', { class: 'nav-item', href: it.href, 'aria-current': activeNav === it.id ? 'page' : undefined },
        icon(it.icon), h('span', { class: 'ellipsis' }, t(it.label)), n ? h('span', { class: 'nav-badge' }, n > 99 ? '99+' : String(n)) : null));
    }
    navEl.append(box);
  }
  clear(footEl);
  if (store.me) {
    const u = store.me.user;
    const seg = segmented([{ value: 'zh-Hant', label: '繁' }, { value: 'zh-Hans', label: '简' }], getLocale(), (v) => setLocale(v), { block: true, label: t('me.language') });
    footEl.append(
      h('a', { class: 'me-chip', href: '#/me' }, avatar(u.display_name, u.id, 'sm'), h('div', { class: 'who' }, h('b', { class: 'ellipsis' }, u.display_name), h('span', {}, t(`role.${u.role}`)))),
      seg);
  }
}

function renderTabs() {
  if (!tabbar) return;
  clear(tabbar);
  const moreIds = ['imports', 'templates', 'dnc', 'inbox', 'notices', 'users', 'settings', 'audit', 'me', 'more'];
  const anyBadge = (store.badges.inbox || 0) + (store.badges.notices || 0) + (store.badges.lifts || 0);
  for (const tb of TABS) {
    const on = tb.id === activeNav || (tb.id === 'more' && moreIds.includes(activeNav));
    const n = tb.badge === 'any' && isAdmin() ? anyBadge : 0;
    tabbar.append(h('a', { class: 'tab', href: tb.href, 'aria-current': on ? 'page' : undefined }, icon(tb.icon), h('span', {}, t(tb.label)), n ? h('span', { class: 'nav-badge' }, n > 99 ? '99+' : String(n)) : null));
  }
}

let lastBadge = 0;
export function refreshBadges(force) {
  if (!isAdmin()) return;
  const now = Date.now();
  if (!force && now - lastBadge < 60e3) return;
  lastBadge = now;
  // 跟首頁共用同一份資料：首頁剛抓過就不再抓；抓到的也讓首頁記住，回首頁時不用等
  home.loadHome('/api/home', { maxAge: force ? 0 : 15e3 }).then((r) => {
    const td = (r && r.todo) || {};
    setBadges({ inbox: td.unmatched_mail || 0, notices: td.notices || 0, lifts: td.lift_requests || 0 });
  }).catch(() => {});
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => refreshBadges(true), 120e3);
}

export async function afterLogin() {
  await loadMe();
  renderNav();
  renderTabs();
  const back = sessionStorage.getItem('crm.after_login');
  sessionStorage.removeItem('crm.after_login');
  navigate(back && !back.startsWith('#/login') && !back.startsWith('#/setup') && !back.startsWith('#/invite') ? back : '#/', { replace: true });
  // 換人登入時重畫側邊欄（名字、角色）
  rerender();
}

export async function logout() {
  try { await api.post('/api/auth/logout'); } catch (err) { if (!(err instanceof ApiError && err.status === 401)) toast(errMsg(err), 'error'); }
  forget();
  home.forgetHome();
  setBadges({ inbox: 0, notices: 0, lifts: 0 });
  navigate('#/login', { replace: true });
}

function blockedPage() {
  clear(app);
  app.classList.remove('booting');
  app.append(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'auth-mark', style: { background: 'var(--red)' } }, icon('lock')),
    h('h1', {}, t('err.ip_blocked_title')), h('p', { class: 'lead-text' }, t('err.ip_blocked')))));
}

function offlinePage(err) {
  clear(app);
  app.classList.remove('booting');
  app.append(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'auth-mark', style: { background: 'var(--orange)' } }, icon('alert')),
    h('h1', {}, t('common.load_failed')), h('p', { class: 'lead-text' }, errMsg(err)),
    h('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block', onclick: () => location.reload() }, t('common.retry')))));
}
