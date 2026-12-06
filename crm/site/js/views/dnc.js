// 不再聯絡名單：加入（兩種角色都可以）、申請解除與核准／駁回（管理員；提出的人不能自己核准）
import { h, icon, clear, toast, errMsg, formSheet, confirmSheet, segmented, emptyState, rel, avatar, busy } from '../ui.js';
import { t, tc, fmtDateTime } from '../i18n.js';
import { api, qs } from '../api.js';
import { setQuery } from '../router.js';
import { isAdmin, store } from '../state.js';
import { CHANNEL_TYPES, PLATFORMS, DNC_MANUAL } from '../domain.js';
import { ASSUME } from '../assumptions.js';
import { page, pageHead, moreRow } from './common.js';
import { refreshBadges } from '../app.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.dnc'));
  const admin = isAdmin();
  let tab = ctx.query.tab === 'lifts' ? 'lifts' : 'all';
  let items = [];
  let next = null;
  const list = h('div', {});
  const addBtn = h('button', { type: 'button', class: 'btn btn-primary' }, icon('plus'), h('span', { class: 'lbl-wide' }, t('dnc.add')));
  addBtn.addEventListener('click', () => addEntry(addBtn));
  const segHost = h('div', { style: { marginBottom: '14px' } });
  const root = page([pageHead(t('nav.dnc'), { sub: t('dnc.sub'), actions: addBtn }), segHost, list]);
  await load(true);
  return root;

  async function load(reset) {
    const r = await api.get(`/api/suppressions${qs({ cursor: reset ? '' : next })}`);
    if (reset) items = [];
    items.push(...(r.items || []));
    next = r.next_cursor || null;
    draw();
    return !!next;
  }

  async function reload() {
    try { await load(true); refreshBadges(true); } catch (err) { toast(errMsg(err), 'error'); }
  }

  function draw() {
    const pending = items.filter((x) => x.lift_request && x.lift_request.status === 'pending');
    clear(segHost);
    segHost.append(segmented([{ value: 'all', label: t('dnc.tab_all') }, { value: 'lifts', label: pending.length ? t('dnc.tab_lifts_n', { n: pending.length }) : t('dnc.tab_lifts') }], tab, (v) => { tab = v; setQuery({ tab: v === 'all' ? '' : v }); draw(); }, { label: t('nav.dnc') }));
    clear(list);
    const rows = tab === 'lifts' ? pending : items;
    if (!rows.length) {
      list.append(h('div', { class: 'card' }, emptyState(tab === 'lifts' ? { icon: 'checkCircle', title: t('dnc.no_lifts') } : { icon: 'nosign', title: t('dnc.none'), text: t('dnc.none_text') })));
    } else {
      list.append(h('div', { class: 'card-list tab-panel' }, rows.map(entry)));
    }
    if (next) list.append(moreRow(() => load(false)));
  }

  function entry(x) {
    const name = x.display_name || x.creator_ref || t('dnc.no_person');
    const lr = x.lift_request;
    const actions = [];
    if (admin && (!lr || lr.status !== 'pending')) {
      const b = h('button', { type: 'button', class: 'btn btn-sm' }, icon('undo'), t('dnc.request_lift'));
      b.addEventListener('click', () => requestLift(x, b));
      actions.push(b);
    }
    const liftBox = lr ? h('div', { class: ['note-box', lr.status === 'pending' ? 'warn' : null], style: { marginTop: '12px' } },
      h('div', { class: 'row-flex wrap' }, h('b', {}, t('dnc.lift_req')), h('span', { class: ['badge', `c-${{ pending: 'orange', lifted: 'green', rejected: 'gray' }[lr.status] || 'gray'}`] }, tc('liftst.', lr.status)), h('span', { class: 'spacer' }), h('span', { class: 'small muted' }, `${lr.requested_by_name || '—'} · ${fmtDateTime(lr.created_at)}`)),
      h('div', { class: 'small', style: { marginTop: '6px' } }, h('b', {}, t('common.reason')), '：', lr.reason || '—'),
      h('div', { class: 'small', style: { marginTop: '2px' } }, h('b', {}, t('dnc.evidence')), '：', lr.evidence || '—'),
      admin && lr.status === 'pending' ? h('div', { class: 'row-flex wrap', style: { marginTop: '10px' } },
        ASSUME.canApproveLift(lr, store.me && store.me.user)
          ? h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: (e) => decide(lr, 'approve', e.currentTarget) }, icon('check'), t('dnc.approve'))
          : h('span', { class: 'small muted' }, t('dnc.self_cannot_approve')),
        h('button', { type: 'button', class: 'btn btn-sm btn-plain', onclick: (e) => decide(lr, 'reject', e.currentTarget) }, t('dnc.reject'))) : null) : null;
    return h('div', { class: 'card pad' },
      h('div', { class: 'row-flex', style: { alignItems: 'flex-start' } },
        x.display_name ? avatar(x.display_name, x.creator_id || x.key) : h('span', { class: 'avatar c-gray' }, icon('nosign')),
        h('div', { class: 'grow' },
          h('div', { class: 'row-flex wrap' }, x.creator_id ? h('a', { href: `#/creators/${x.creator_id}`, style: { fontWeight: 600 } }, name) : h('b', {}, name), x.creator_ref && x.display_name ? h('span', { class: 'tiny dim' }, x.creator_ref) : null),
          h('div', { class: 'chips', style: { marginTop: '6px' } },
            (x.reasons || []).map((r) => h('span', { class: 'badge c-red' }, tc('dnc.', r))),
            (x.identifier_types || []).map((it) => h('span', { class: 'chip' }, tc('idtype.', it))),
            x.count > 1 ? h('span', { class: 'small muted' }, t('dnc.count', { n: x.count })) : null),
          h('div', { class: 'tiny muted', style: { marginTop: '6px' } }, t('dnc.added_by', { who: x.created_by_name || t('common.system') }), ' · ', rel(x.created_at))),
        actions.length ? h('div', { class: 'row-flex' }, actions) : null),
      liftBox);
  }

  async function addEntry(anchor) {
    const r = await formSheet({
      title: t('dnc.add'), anchor, submitLabel: t('dnc.add_submit'), destructive: true,
      intro: h('div', { class: 'note-box warn', style: { marginBottom: '14px' } }, t('dnc.add_intro')),
      fields: [
        { name: 'type', type: 'select', label: t('dnc.type'), required: true, value: 'email', noEmpty: true, options: [...CHANNEL_TYPES.map((x) => ({ value: x, label: tc('ch.', x) })), { value: 'account', label: t('dnc.type_account') }] },
        { name: 'platform', type: 'select', label: t('common.platform'), options: PLATFORMS.map((p) => ({ value: p, label: tc('platform.', p) })), showIf: (v) => v.type === 'account', validate: (val, v) => (v.type === 'account' && !val ? t('err.required') : null) },
        { name: 'label', label: t('add.contact_label'), showIf: (v) => v.type === 'other', validate: (val, v) => (v.type === 'other' && !val ? t('err.required') : null) },
        { name: 'value', label: t('dnc.value'), required: true, placeholder: t('dnc.value_ph'), spellcheck: false },
        { name: 'user_id', label: t('dnc.user_id'), showIf: (v) => v.type === 'account', hint: t('dnc.user_id_hint') },
        { name: 'reason', type: 'select', label: t('common.reason'), required: true, value: 'manual', noEmpty: true, options: DNC_MANUAL.map((x) => ({ value: x, label: tc('dnc.', x) })) },
        { name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3 },
      ],
      onSubmit: (v) => {
        const body = { type: v.type, value: v.value, reason: v.reason, note: v.note };
        if (v.type === 'account') { body.platform = v.platform; if (v.user_id) body.user_id = v.user_id; }
        if (v.type === 'other') body.label = v.label;
        return api.post('/api/suppressions', body);
      },
    });
    if (!r) return;
    toast(r.creator_id ? t('dnc.added_person') : t('dnc.added'), 'success');
    reload();
  }

  async function requestLift(x, anchor) {
    const r = await formSheet({
      title: t('dnc.request_lift'), anchor, submitLabel: t('dnc.request_submit'),
      intro: h('div', { class: 'note-box', style: { marginBottom: '14px' } }, t('dnc.lift_intro')),
      fields: [
        { name: 'reason', type: 'textarea', label: t('common.reason'), required: true, rows: 3 },
        { name: 'evidence', type: 'textarea', label: t('dnc.evidence'), required: true, rows: 3, hint: t('dnc.evidence_hint') },
      ],
      onSubmit: (v) => api.post('/api/suppressions/lift', { key: x.key, reason: v.reason, evidence: v.evidence }),
    });
    if (!r) return;
    toast(r.status === 'lifted' ? t('dnc.lifted') : t('dnc.lift_pending'), 'success');
    reload();
  }

  async function decide(lr, what, btn) {
    const ok = await confirmSheet({
      title: what === 'approve' ? t('dnc.approve_title') : t('dnc.reject_title'),
      message: what === 'approve' ? t('dnc.approve_text') : t('dnc.reject_text'),
      confirmLabel: what === 'approve' ? t('dnc.approve') : t('dnc.reject'), destructive: what === 'reject', anchor: btn,
    });
    if (!ok) return;
    busy(btn, true);
    try {
      await api.post(`/api/suppressions/lift/${lr.id}/${what}`);
      toast(what === 'approve' ? t('dnc.approved') : t('dnc.rejected'), 'success');
      reload();
    } catch (err) { busy(btn, false); toast(errMsg(err), 'error'); }
  }
}
