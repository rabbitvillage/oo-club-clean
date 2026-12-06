// 手機的「更多」：下方分頁列放不下的頁面都在這裡
import { h, icon, segmented } from '../ui.js';
import { t, getLocale, setLocale } from '../i18n.js';
import { store, isAdmin } from '../state.js';
import { page, pageHead, sectionHead } from './common.js';
import { NAV, logout } from '../app.js';

const COLORS = { imports: 'teal', templates: 'indigo', dnc: 'red', inbox: 'pink', notices: 'orange', users: 'blue', settings: 'gray', audit: 'brown', me: 'green' };
const IN_TABS = ['home', 'workbench', 'board', 'list'];

export async function render(ctx) {
  ctx.setTitle(t('nav.more'));
  const admin = isAdmin();
  const secs = [];
  for (const sec of NAV) {
    if (sec.admin && !admin) continue;
    const rows = sec.items.filter((it) => !IN_TABS.includes(it.id));
    if (!rows.length) continue;
    const g = h('div', { class: 'group more-grid' });
    for (const it of rows) {
      const n = it.badge ? store.badges[it.badge] || 0 : 0;
      g.append(h('a', { class: ['lrow', 'has-lead', `c-${COLORS[it.id] || 'blue'}`], href: it.href },
        h('span', { class: 'lead' }, icon(it.icon)),
        h('div', { class: 'body' }, h('div', { class: 'title' }, t(it.label))),
        h('div', { class: 'trail' }, n ? h('span', { class: 'nav-badge' }, String(n)) : null, icon('chevronRight', 'chev'))));
    }
    secs.push(h('div', { class: 'section' }, sectionHead(t(sec.sec)), g));
  }
  const out = h('button', { type: 'button', class: 'btn btn-tinted-red btn-lg btn-block' }, icon('logout'), t('me.logout'));
  out.addEventListener('click', () => logout());
  return page([
    pageHead(t('nav.more')),
    ...secs,
    h('div', { class: 'section' }, sectionHead(t('me.language')), h('div', { class: 'card pad' },
      segmented([{ value: 'zh-Hant', label: '繁體中文' }, { value: 'zh-Hans', label: '简体中文' }], getLocale(), (v) => setLocale(v), { block: true, label: t('me.language') }))),
    h('div', { class: 'section' }, out),
  ]);
}
