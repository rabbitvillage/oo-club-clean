// 登入的人、團隊名單、標籤、模板：存一份在記憶體，需要時才重新抓
import { api } from './api.js';
import { getLocale, setLocale } from './i18n.js';

export const store = {
  me: null,
  team: null,
  tags: null,
  templates: null,
  badges: { inbox: 0, notices: 0, lifts: 0 },
};

export async function loadMe() {
  const me = await api.get('/api/me', { quiet401: true });
  store.me = me;
  // 帳號存的語言優先（換電腦也一樣）；這台電腦先選過就以這台為準並同步回帳號
  const saved = (() => { try { return localStorage.getItem('crm.locale'); } catch { return null; } })();
  if (!saved && me.user && me.user.locale && me.user.locale !== getLocale()) setLocale(me.user.locale, { silent: true });
  return me;
}

export const me = () => store.me;
export const isAdmin = () => !!(store.me && store.me.user && store.me.user.role === 'admin');
export const myId = () => (store.me && store.me.user ? store.me.user.id : null);

export function forget() {
  store.me = null;
  store.team = null;
  store.tags = null;
  store.templates = null;
}

export async function team(force) {
  if (!store.team || force) store.team = (await api.get('/api/team')).items || [];
  return store.team;
}

export async function tags(force) {
  if (!store.tags || force) store.tags = (await api.get('/api/tags')).items || [];
  return store.tags;
}

export async function templates(force) {
  if (!store.templates || force) {
    const r = await api.get('/api/templates');
    store.templates = { items: r.items || [], placeholders: r.placeholders || [] };
  }
  return store.templates;
}

export function invalidate(...keys) {
  for (const k of keys) store[k] = null;
}

const listeners = new Set();
export function onBadges(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function setBadges(b) {
  Object.assign(store.badges, b);
  listeners.forEach((fn) => fn(store.badges));
}
