// 系統通知（管理員）：有人被標疑似未成年、寄信自動暫停、有人退訂、回覆被標抱怨、匯入排除疑似未成年
import { h, icon, clear, toast, errMsg, emptyState, rel, busy } from '../ui.js';
import { t, tc, has, fmtDateTime } from '../i18n.js';
import { api } from '../api.js';
import { page, pageHead, leaveRow } from './common.js';
import { refreshBadges } from '../app.js';

const KIND = {
  minor_marked: { icon: 'shield', c: 'red' },
  sending_paused: { icon: 'pause', c: 'orange' },
  optout: { icon: 'nosign', c: 'purple' },
  complaint: { icon: 'alert', c: 'red' },
  import_minor: { icon: 'import', c: 'teal' },
};

export async function render(ctx) {
  ctx.setTitle(t('nav.notices'));
  let items = (await api.get('/api/notices')).items || [];
  const list = h('div', {});
  const root = page([pageHead(t('nav.notices'), { sub: t('notice.sub') }), list]);
  draw();
  return root;

  function draw() {
    clear(list);
    if (!items.length) { list.append(h('div', { class: 'card' }, emptyState({ icon: 'checkCircle', title: t('notice.none'), text: t('notice.none_text') }))); return; }
    const g = h('div', { class: 'group' });
    for (const n of items) {
      const k = KIND[n.kind] || { icon: 'bell', c: 'blue' };
      const btn = h('button', { type: 'button', class: 'btn btn-sm' }, icon('check'), t('notice.resolve'));
      const row = h('div', { class: 'lrow has-lead' },
        h('span', { class: 'lead' }, h('span', { class: ['notice-ic', `c-${k.c}`] }, icon(k.icon))),
        h('div', { class: 'body' },
          h('div', { class: 'title', style: { whiteSpace: 'normal' } }, tc('nkind.', n.kind)),
          h('div', { class: 'sub', style: { whiteSpace: 'normal' } }, detailText(n.detail)),
          h('div', { class: 'tiny muted', style: { marginTop: '2px' } }, h('span', { title: fmtDateTime(n.created_at) }, rel(n.created_at)),
            n.creator_id ? [' · ', h('a', { href: `#/creators/${n.creator_id}` }, n.creator_ref || t('notice.open_creator'))] : n.creator_ref ? ` · ${n.creator_ref}` : null)),
        h('div', { class: 'trail' }, btn));
      btn.addEventListener('click', async () => {
        busy(btn, true);
        try {
          await api.post(`/api/notices/${n.id}/resolve`);
          await leaveRow(row);
          items = items.filter((x) => x.id !== n.id);
          if (!items.length) draw();
          refreshBadges(true);
        } catch (err) { busy(btn, false); toast(errMsg(err), 'error'); }
      });
      g.append(row);
    }
    list.append(g);
  }
}

// detail 可能是一句話，也可能是物件（見 assumptions.js 第 4 條）
function detailText(d) {
  if (d === null || d === undefined || d === '') return '';
  if (typeof d === 'string') return d;
  if (typeof d !== 'object') return String(d);
  return Object.entries(d).map(([k, v]) => `${has(`ndetail.${k}`) ? t(`ndetail.${k}`) : k}：${valueText(k, v)}`).join('　');
}

// 值是代碼的話翻成中文（例如 school_level → 提到國高中、email → Email）；認不得就照原樣
const VALUE_PREFIX = { reason: ['minor.', 'rc.', 'decline.', 'exclude.'], channel: ['ch.'], channel_type: ['ch.'], platform: ['platform.'], kind: ['ch.', 'idtype.'] };
function valueText(k, v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'object') return Array.isArray(v) ? v.map((x) => valueText(k, x)).join('、') : JSON.stringify(v);
  const s = String(v);
  for (const p of VALUE_PREFIX[k] || []) if (has(p + s)) return t(p + s);
  return s;
}
