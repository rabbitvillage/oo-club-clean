// 稽核紀錄：誰在什麼時候做了什麼（招募員只看到自己的）
import { h, clear, emptyState, errMsg } from '../ui.js';
import { t, has, fmtDateTime, codesUnder } from '../i18n.js';
import { api, qs } from '../api.js';
import { setQuery } from '../router.js';
import { isAdmin, team } from '../state.js';
import { ASSUME } from '../assumptions.js';
import { page, pageHead, moreRow } from './common.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.audit'));
  const admin = isAdmin();
  const f = { actor: ctx.query.actor || '', action: ctx.query.action || '' };
  let items = [];
  let next = null;
  let people = [];
  if (admin) { try { people = await team(); } catch { people = []; } }
  const list = h('div', {});
  const actorSel = admin ? h('select', { class: 'select', style: { width: 'auto', minWidth: '160px' }, 'aria-label': t('audit.actor') },
    h('option', { value: '' }, t('audit.everyone')), people.map((p) => h('option', { value: ASSUME.auditActor(p), selected: ASSUME.auditActor(p) === f.actor }, p.display_name))) : null;
  if (actorSel) actorSel.addEventListener('change', () => { f.actor = actorSel.value; apply(); });
  // 動作用選的（後端只認完整的操作名稱；選項來自字典 act.*，對照測試確認它和後端一致）
  const actionSel = h('select', { class: 'select', style: { width: 'auto', minWidth: '180px' }, 'aria-label': t('audit.action') },
    h('option', { value: '' }, t('audit.all_actions')), codesUnder('act.').map((a) => h('option', { value: a, selected: a === f.action }, t(`act.${a}`))));
  actionSel.addEventListener('change', () => { f.action = actionSel.value; apply(); });
  const root = page([
    pageHead(t('nav.audit'), { sub: admin ? t('audit.sub_admin') : t('audit.sub') }),
    h('div', { class: 'toolbar' }, actionSel, actorSel),
    list,
  ]);
  await load(true);
  return root;

  function apply() { setQuery(f); load(true); }

  async function load(reset) {
    try {
      const r = await api.get(`/api/audit${qs({ ...f, cursor: reset ? '' : next })}`);
      if (reset) items = [];
      items.push(...(r.items || []));
      next = r.next_cursor || null;
      draw();
      return !!next;
    } catch (err) {
      clear(list);
      list.append(h('div', { class: 'form-error' }, errMsg(err)));
      return false;
    }
  }

  function draw() {
    clear(list);
    if (!items.length) { list.append(h('div', { class: 'card' }, emptyState({ icon: 'clock', title: t('audit.none') }))); return; }
    const g = h('div', { class: 'group' });
    for (const a of items) {
      const detail = a.detail === null || a.detail === undefined || a.detail === '' ? null : typeof a.detail === 'string' ? a.detail : JSON.stringify(a.detail, null, 2);
      const target = a.entity_type ? (a.entity_type === 'creator' && a.entity_id ? h('a', { href: `#/creators/${a.entity_id}` }, `${entityLabel(a.entity_type)} #${a.entity_id}`) : `${entityLabel(a.entity_type)}${a.entity_id ? ` #${a.entity_id}` : ''}`) : null;
      g.append(h('div', { class: 'lrow', style: { alignItems: 'flex-start' } },
        h('div', { class: 'body' },
          h('div', { class: 'row-flex wrap', style: { gap: '6px' } }, h('b', {}, a.actor_name || t('common.system')), h('span', {}, actionLabel(a.action)), target ? h('span', { class: 'muted' }, '· ', target) : null),
          a.reason ? h('div', { class: 'small', style: { marginTop: '2px' } }, t('common.reason'), '：', a.reason) : null,
          detail ? h('details', { style: { marginTop: '4px' } }, h('summary', { class: 'tiny muted', style: { cursor: 'pointer' } }, t('audit.detail')), h('div', { class: 'audit-detail' }, detail)) : null),
        h('div', { class: 'trail', style: { flexDirection: 'column', alignItems: 'flex-end', gap: '2px' } },
          h('span', { class: 'small nowrap' }, fmtDateTime(a.occurred_at)), a.ip ? h('span', { class: 'tiny dim mono' }, a.ip) : null)));
    }
    list.append(g);
    if (next) list.append(moreRow(() => load(false)));
  }
}

function actionLabel(a) {
  return has(`act.${a}`) ? t(`act.${a}`) : a;
}
function entityLabel(e) {
  return has(`entity.${e}`) ? t(`entity.${e}`) : e;
}
