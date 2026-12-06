// 我的帳號：名字、語言（繁／簡）、改密碼、登入中的裝置、登出
import { h, icon, clear, toast, errMsg, formSheet, confirmSheet, segmented, rel, avatar, busy } from '../ui.js';
import { t, getLocale, setLocale, fmtDateTime } from '../i18n.js';
import { api } from '../api.js';
import { store, loadMe } from '../state.js';
import { page, pageHead, sectionHead } from './common.js';
import { logout } from '../app.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.me'));
  const sessHost = h('div', {});
  const root = page([]);
  draw();
  await loadSessions();
  return root;

  function draw() {
    const u = store.me.user;
    clear(root);
    const nameBtn = h('button', { type: 'button', class: 'link-btn', style: { fontSize: '15px', fontWeight: 500, marginLeft: '4px', verticalAlign: '2px' } }, t('common.change'));
    nameBtn.addEventListener('click', () => rename(nameBtn));
    const pwBtn = h('button', { type: 'button', class: 'lrow' }, h('span', { class: 'lead' }, h('span', { class: 'avatar sm c-gray' }, icon('key'))), h('div', { class: 'body' }, h('div', { class: 'title' }, t('me.change_password'))), icon('chevronRight', 'chev'));
    pwBtn.addEventListener('click', () => changePassword(pwBtn));
    const out = h('button', { type: 'button', class: 'btn btn-tinted-red btn-lg btn-block' }, icon('logout'), t('me.logout'));
    out.addEventListener('click', () => logout());
    root.append(
      pageHead(t('nav.me')),
      h('div', { class: 'card pad row-flex', style: { gap: '14px' } }, avatar(u.display_name, u.id, 'lg'),
        h('div', { class: 'grow' }, h('div', { style: { fontSize: '20px', fontWeight: 700 } }, u.display_name, ' ', nameBtn), h('div', { class: 'muted' }, u.email), h('span', { class: ['badge', u.role === 'admin' ? 'c-indigo' : 'c-blue'], style: { marginTop: '6px' } }, t(`role.${u.role}`)))),
      h('div', { class: 'section' }, sectionHead(t('me.language')), h('div', { class: 'card pad' },
        segmented([{ value: 'zh-Hant', label: '繁體中文' }, { value: 'zh-Hans', label: '简体中文' }], getLocale(), (v) => { setLocale(v); }, { block: true, label: t('me.language') }),
        h('p', { class: 'small muted', style: { marginTop: '10px' } }, t('me.language_hint')))),
      h('div', { class: 'section' }, sectionHead(t('me.security')), h('div', { class: 'group' }, pwBtn)),
      h('div', { class: 'section' }, sectionHead(t('me.sessions'), { note: t('me.sessions_note') }), sessHost),
      h('div', { class: 'section' }, out),
    );
  }

  async function loadSessions() {
    clear(sessHost);
    let items = [];
    try { items = (await api.get('/api/me/sessions')).items || []; } catch (err) { sessHost.append(h('div', { class: 'form-error' }, errMsg(err))); return; }
    const g = h('div', { class: 'group' });
    for (const s of items) {
      const btn = s.current ? h('span', { class: 'badge c-green' }, t('me.this_device')) : h('button', { type: 'button', class: 'btn btn-sm btn-tinted-red' }, t('me.sign_out_device'));
      if (!s.current) btn.addEventListener('click', () => revoke(s, btn));
      g.append(h('div', { class: 'lrow has-lead session-row' },
        h('span', { class: 'lead' }, h('span', { class: 'avatar sm c-gray' }, icon(/iphone|android|mobile/i.test(s.user_agent || '') ? 'mobile' : /mac|windows|linux|cros/i.test(s.user_agent || '') ? 'laptop' : 'globe'))),
        h('div', { class: 'body' }, h('div', { class: 'title' }, deviceName(s.user_agent)),
          h('div', { class: 'sub' }, [s.ip, t('me.signed_in', { when: fmtDateTime(s.created_at) })].filter(Boolean).join(' · '), ' · ', t('me.last_seen'), ' ', rel(s.last_seen_at))),
        h('div', { class: 'trail' }, btn)));
    }
    sessHost.append(g);
  }

  async function revoke(s, btn) {
    const ok = await confirmSheet({ title: t('me.sign_out_device'), message: t('me.sign_out_text', { device: deviceName(s.user_agent) }), confirmLabel: t('me.sign_out_device'), destructive: true, anchor: btn });
    if (!ok) return;
    busy(btn, true);
    try { await api.post(`/api/me/sessions/${s.id}/revoke`); toast(t('me.signed_out'), 'success'); loadSessions(); } catch (err) { busy(btn, false); toast(errMsg(err), 'error'); }
  }

  async function rename(anchor) {
    const r = await formSheet({
      title: t('me.rename'), anchor,
      fields: [{ name: 'display_name', label: t('setup.display_name'), required: true, value: store.me.user.display_name, maxLength: 40 }],
      onSubmit: (v) => api.patch('/api/me', { display_name: v.display_name }),
    });
    if (r) { store.me = r.user ? r : store.me; await loadMe().catch(() => {}); toast(t('common.saved'), 'success'); draw(); loadSessions(); }
  }

  async function changePassword(anchor) {
    const r = await formSheet({
      title: t('me.change_password'), anchor, submitLabel: t('me.change_password'),
      intro: t('me.password_intro'),
      fields: [
        { name: 'current', type: 'password', label: t('me.current_password'), required: true, autocomplete: 'current-password' },
        { name: 'next', type: 'password', label: t('setup.password'), required: true, minLength: 12, autocomplete: 'new-password', hint: t('setup.password_hint') },
        { name: 'confirm', type: 'password', label: t('setup.confirm'), required: true, autocomplete: 'new-password', validate: (v, all) => (v !== all.next ? t('setup.mismatch') : null) },
        { name: 'code', label: t('login.code'), required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, validate: (v) => (/^\d{6}$/.test(v || '') ? null : t('login.code_format')) },
      ],
      onSubmit: (v) => api.post('/api/me/password', { current: v.current, next: v.next, code: v.code }),
    });
    if (r) { toast(t('me.password_changed'), 'success'); loadSessions(); }
  }
}

// 從瀏覽器的自我介紹猜出「哪台裝置、哪個瀏覽器」
function deviceName(ua) {
  const s = String(ua || '');
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
  const br = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' · ') || t('me.unknown_device');
}
