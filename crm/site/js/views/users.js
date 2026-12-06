// 使用者（管理員）：邀請（邀請連結只顯示這一次）、改角色、停用、重設、登出所有裝置
import { h, icon, clear, toast, errMsg, menu, formSheet, confirmSheet, openSheet, copyText, avatar, rel, emptyState } from '../ui.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { store, team } from '../state.js';
import { page, pageHead } from './common.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.users'));
  let items = (await api.get('/api/users')).items || [];
  const list = h('div', {});
  const invite = h('button', { type: 'button', class: 'btn btn-primary' }, icon('personplus'), h('span', { class: 'lbl-wide' }, t('users.invite')));
  invite.addEventListener('click', () => inviteUser(invite));
  const root = page([pageHead(t('nav.users'), { sub: t('users.sub'), actions: invite }), list]);
  draw();
  return root;

  async function reload() {
    try { items = (await api.get('/api/users')).items || []; team(true).catch(() => {}); draw(); } catch (err) { toast(errMsg(err), 'error'); }
  }

  function draw() {
    clear(list);
    if (!items.length) { list.append(h('div', { class: 'card' }, emptyState({ icon: 'users', title: t('users.none') }))); return; }
    const active = items.filter((u) => u.is_active);
    const off = items.filter((u) => !u.is_active);
    list.append(group(t('users.active_n', { n: active.length }), active));
    if (off.length) list.append(h('div', { class: 'section' }, group(t('users.inactive_n', { n: off.length }), off)));
  }

  function group(title, users) {
    const g = h('div', { class: 'group' });
    for (const u of users) g.append(row(u));
    return h('div', {}, h('div', { class: 'group-title' }, title), g);
  }

  function row(u) {
    const me = store.me && store.me.user && store.me.user.id === u.id;
    const status = !u.is_active ? h('span', { class: 'badge' }, t('users.inactive'))
      : u.pending_invite ? h('span', { class: 'badge c-orange' }, t('users.pending'))
        : !u.totp_enabled ? h('span', { class: 'badge c-orange' }, t('users.no_totp')) : null;
    const more = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.more'), 'aria-haspopup': 'menu' }, icon('ellipsis'));
    more.addEventListener('click', () => menu(more, [
      { label: t('users.rename'), icon: 'pencil', onClick: () => rename(u, more) },
      { label: u.role === 'admin' ? t('users.make_recruiter') : t('users.make_admin'), icon: 'shield', onClick: () => setRole(u, u.role === 'admin' ? 'recruiter' : 'admin', more) },
      u.is_active ? { label: t('users.reset'), icon: 'key', onClick: () => reset(u, more) } : null,
      u.is_active ? { label: t('users.revoke'), icon: 'logout', onClick: () => revoke(u, more) } : null,
      { sep: true },
      u.is_active ? { label: t('users.deactivate'), icon: 'nosign', danger: true, disabled: me, hint: me ? t('users.not_self') : null, onClick: () => setActive(u, false, more) }
        : { label: t('users.activate'), icon: 'checkCircle', onClick: () => setActive(u, true, more) },
    ]));
    return h('div', { class: 'lrow has-lead' },
      h('span', { class: 'lead' }, avatar(u.display_name, u.id)),
      h('div', { class: 'body' },
        h('div', { class: 'title' }, u.display_name, me ? h('span', { class: 'small muted' }, `（${t('users.you')}）`) : null),
        h('div', { class: 'sub' }, u.email, ' · ', u.last_login_at ? t('users.last_login', { when: '' }) : t('users.never_login'), u.last_login_at ? rel(u.last_login_at) : null)),
      h('div', { class: 'trail' }, status, h('span', { class: ['badge', u.role === 'admin' ? 'c-indigo' : 'c-blue'] }, t(`role.${u.role}`)), more));
  }

  async function inviteUser(anchor) {
    const r = await formSheet({
      title: t('users.invite'), anchor, submitLabel: t('users.invite_submit'),
      intro: t('users.invite_intro'),
      fields: [
        { name: 'email', type: 'email', label: t('login.email'), required: true, spellcheck: false },
        { name: 'display_name', label: t('setup.display_name'), required: true, maxLength: 40 },
        { name: 'role', type: 'segmented', label: t('users.role'), value: 'recruiter', options: [{ value: 'recruiter', label: t('role.recruiter') }, { value: 'admin', label: t('role.admin') }] },
      ],
      onSubmit: (v) => api.post('/api/users', v),
    });
    if (!r) return;
    showLink(r.invite_url, t('users.invite_done', { name: r.user ? r.user.display_name : '' }));
    reload();
  }

  // 邀請／重設連結：只顯示這一次，關掉就看不到了
  function showLink(url, title) {
    const copy = h('button', { type: 'button', class: 'btn btn-primary' }, icon('copy'), t('common.copy'));
    const done = h('button', { type: 'button', class: 'btn btn-plain' }, t('common.done'));
    const s = openSheet({
      title, size: 'md',
      body: h('div', { class: 'invite-box' },
        h('div', { class: 'note-box warn' }, t('users.link_once')),
        h('div', { class: 'secret-box' }, h('span', { class: 'invite-url' }, url)),
        h('p', { class: 'small muted' }, t('users.link_hint'))),
      footer: [done, copy],
    });
    copy.addEventListener('click', async () => {
      const ok = await copyText(url);
      toast(ok ? t('common.copied') : t('common.copy_failed'), ok ? 'success' : 'error');
    });
    done.addEventListener('click', () => s.close(null));
  }

  async function patchUser(u, body) {
    try {
      await api.patch(`/api/users/${u.id}`, body);
      toast(t('common.saved'), 'success');
      reload();
    } catch (err) { toast(errMsg(err), 'error'); }
  }

  async function rename(u, anchor) {
    const r = await formSheet({
      title: t('users.rename'), anchor,
      fields: [{ name: 'display_name', label: t('setup.display_name'), required: true, value: u.display_name, maxLength: 40 }],
      onSubmit: (v) => api.patch(`/api/users/${u.id}`, { display_name: v.display_name }),
    });
    if (r) { toast(t('common.saved'), 'success'); reload(); }
  }

  async function setRole(u, role, anchor) {
    const ok = await confirmSheet({ title: t('users.role_title'), message: t('users.role_text', { name: u.display_name, role: t(`role.${role}`) }), confirmLabel: t('common.confirm'), anchor });
    if (ok) patchUser(u, { role });
  }

  async function setActive(u, on, anchor) {
    const ok = await confirmSheet({
      title: on ? t('users.activate') : t('users.deactivate'), message: on ? t('users.activate_text', { name: u.display_name }) : t('users.deactivate_text', { name: u.display_name }),
      confirmLabel: on ? t('users.activate') : t('users.deactivate'), destructive: !on, anchor,
    });
    if (ok) patchUser(u, { is_active: on });
  }

  async function reset(u, anchor) {
    const ok = await confirmSheet({ title: t('users.reset'), message: t('users.reset_text', { name: u.display_name }), confirmLabel: t('users.reset'), destructive: true, anchor });
    if (!ok) return;
    try {
      const r = await api.post(`/api/users/${u.id}/reset`);
      showLink(r.invite_url, t('users.reset_done', { name: u.display_name }));
      reload();
    } catch (err) { toast(errMsg(err), 'error'); }
  }

  async function revoke(u, anchor) {
    const ok = await confirmSheet({ title: t('users.revoke'), message: t('users.revoke_text', { name: u.display_name }), confirmLabel: t('users.revoke'), destructive: true, anchor });
    if (!ok) return;
    try { await api.post(`/api/users/${u.id}/revoke-sessions`); toast(t('users.revoked'), 'success'); } catch (err) { toast(errMsg(err), 'error'); }
  }
}
