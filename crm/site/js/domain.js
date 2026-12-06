// 這套 CRM 自己的規則與共用畫面：狀態顏色、名稱顯示、轉換狀態的表單、標未成年、不再聯絡……
import { h, icon, formSheet, openSheet, toast, errMsg, avatar, confirmSheet } from './ui.js';
import { t, tc, has } from './i18n.js';
import { api, ApiError } from './api.js';
import { team, isAdmin, myId } from './state.js';

export const STAGES = ['pending', 'qualified', 'contacted', 'replied', 'negotiating', 'agreed', 'declined', 'do_not_contact', 'excluded'];
export const ACTIVE_STAGES = STAGES.slice(0, 6);
export const ENDED_STAGES = ['declined', 'do_not_contact', 'excluded'];
export const STAGE_COLOR = {
  pending: 'gray', qualified: 'indigo', contacted: 'blue', replied: 'teal', negotiating: 'orange', agreed: 'green',
  declined: 'brown', do_not_contact: 'red', excluded: 'purple',
};
export const DECLINE_REASONS = ['not_interested', 'competitor_contract', 'privacy_concern', 'terms', 'no_response', 'other'];
export const EXCLUDE_REASONS = ['not_original', 'not_target', 'inactive', 'low_quality', 'duplicate', 'other'];
export const MINOR_REASONS = ['stated_age_under_18', 'school_level', 'birth_date_under_18', 'other_signal'];
export const DNC_MANUAL = ['refused', 'complained', 'manual'];
export const REPLY_CLASSES = ['interested', 'question', 'not_now', 'refuse', 'complaint', 'unknown'];
export const CHANNEL_TYPES = ['email', 'telegram', 'line', 'whatsapp', 'discord', 'wechat', 'signal', 'other'];
export const PLATFORMS = ['x', 'instagram', 'threads', 'bluesky', 'tiktok', 'youtube', 'twitch', 'facebook', 'pixiv', 'fanbox', 'fantia', 'patreon', 'other'];
export const LANGS = ['zh-Hant', 'zh-Hans', 'mixed', 'other', 'unknown'];
export const SOURCES = ['x_import', 'other_import', 'manual', 'referral'];
export const TAG_COLORS = ['gray', 'blue', 'green', 'orange', 'red', 'purple', 'teal', 'pink'];
export const CH_ICON = { email: 'envelope', telegram: 'paperplane', line: 'bubble', whatsapp: 'phone', discord: 'game', wechat: 'bubbles', signal: 'bubble', other: 'link' };
export const REPLY_COLOR = { interested: 'green', question: 'blue', not_now: 'orange', refuse: 'red', complaint: 'red', unknown: 'gray' };
export const OUT_COLOR = { draft: 'gray', sending: 'blue', sent: 'green', failed: 'red', bounced: 'red', cancelled: 'gray' };
export const BAD_CHANNEL = ['bounced', 'invalid', 'opted_out', 'suppressed'];

export function stageBadge(stage, { lg = false } = {}) {
  return h('span', { class: ['badge', `c-${STAGE_COLOR[stage] || 'gray'}`, lg ? 'lg' : null] }, h('span', { class: 'dot' }), tc('stage.', stage));
}

export function creatorName(c) {
  if (!c) return '—';
  if (c.display_name) return c.display_name;
  if (c.primary && c.primary.handle) return `@${c.primary.handle}`;
  return c.ref || `c-${c.id}`;
}

export function platformLabel(p, name) {
  if (p === 'other' && name) return name;
  return tc('platform.', p);
}

export function handleLine(c) {
  const p = c && c.primary;
  if (!p) return c && c.suspected_minor ? t('creator.data_cleared') : '';
  const handle = p.handle ? `@${p.handle}` : '';
  return [handle, platformLabel(p.platform, p.platform_name)].filter(Boolean).join(' · ');
}

export function creatorAvatar(c, size) {
  return avatar(creatorName(c), c && c.id, size);
}

export function channelLabel(type, label) {
  if (type === 'other' && label) return label;
  return tc('ch.', type);
}

export function tierBadge(tier) {
  if (!tier) return null;
  return h('span', { class: ['tier', `t-${tier}`], title: t('creator.tier') }, tier);
}

export function tagChip(tag, onRemove) {
  return h('span', { class: ['chip', `c-${tag.color || 'gray'}`] }, h('span', { class: 'dot' }), tag.name,
    onRemove ? h('button', { type: 'button', 'aria-label': t('common.remove'), onclick: (e) => { e.stopPropagation(); onRemove(tag); } }, icon('x')) : null);
}

export function flags(c) {
  const out = [];
  if (c.suspected_minor) out.push(h('span', { class: 'flag red' }, icon('shield'), t('flag.minor')));
  if (c.is_dnc) out.push(h('span', { class: 'flag red' }, icon('nosign'), t('flag.dnc')));
  if (c.possible_duplicate) out.push(h('span', { class: 'flag' }, icon('copy'), t('flag.dup')));
  if (c.needs_review_match) out.push(h('span', { class: 'flag' }, icon('eye'), t('flag.review_match')));
  return out;
}

export function isOverdue(c) {
  return c.next_follow_up_at && c.next_follow_up_at < Date.now();
}

export function guardLabel(name) {
  return has(`guard.${name}`) ? t(`guard.${name}`) : name;
}

// 「為什麼不能轉」的一句話：blocked_code 可能是守衛名稱或特別代碼
export function blockedText(tr) {
  const code = tr && tr.blocked_code;
  if (!code) return '';
  if (has(`blocked.${code}`)) return t(`blocked.${code}`);
  if (has(`guardfail.${code}`)) return t(`guardfail.${code}`);
  return code;
}

// ===== 轉換狀態：需要的欄位先問，再送出 =====
// 成功回傳新的 CreatorDetail；使用者取消回傳 null；送出失敗會丟 ApiError（沒有表單時）
export async function runTransition(creator, tr, { anchor, defaults = {} } = {}) {
  const needs = tr.needs || [];
  const fields = [];
  if (needs.includes('owner')) {
    const people = await team();
    const mine = myId();
    fields.push({
      name: 'owner_id', type: 'select', label: t('needs.owner'), required: true,
      value: people.some((p) => p.id === mine) ? String(mine) : '',
      options: people.map((p) => ({ value: String(p.id), label: `${p.display_name}（${tc('role.', p.role)}）` })),
    });
  }
  const codes = (fallback, exclude = []) => ((tr.reason_codes && tr.reason_codes.length ? tr.reason_codes : fallback).filter((c) => !exclude.includes(c)));
  if (needs.includes('decline_reason')) fields.push({ name: 'reason_code', type: 'select', label: t('needs.decline_reason'), required: true, value: defaults.reason_code, options: codes(DECLINE_REASONS).map((c) => ({ value: c, label: tc('decline.', c) })) });
  if (needs.includes('exclude_reason')) fields.push({ name: 'reason_code', type: 'select', label: t('needs.exclude_reason'), required: true, value: defaults.reason_code, options: codes(EXCLUDE_REASONS, ['suspected_minor']).map((c) => ({ value: c, label: tc('exclude.', c) })) });
  if (needs.includes('dnc_reason')) fields.push({ name: 'reason_code', type: 'select', label: t('needs.dnc_reason'), required: true, value: defaults.reason_code, options: codes(DNC_MANUAL).filter((c) => DNC_MANUAL.includes(c)).map((c) => ({ value: c, label: tc('dnc.', c) })) });
  if (needs.includes('note')) fields.push({ name: 'note', type: 'textarea', label: t('needs.note'), required: true, rows: 3, hint: has(`needs.note_hint.${tr.to}`) ? t(`needs.note_hint.${tr.to}`) : undefined });
  if (needs.includes('minor_mislabel')) fields.push({ name: 'minor_mislabel_confirmed', type: 'checkbox', label: t('needs.minor_mislabel'), required: true });

  const send = (vals) => {
    const body = { to: tr.to, expected_version: creator.version };
    if (vals.owner_id) body.owner_id = Number(vals.owner_id);
    if (vals.reason_code) body.reason_code = vals.reason_code;
    if (vals.note) body.note = vals.note;
    if (vals.minor_mislabel_confirmed) body.minor_mislabel_confirmed = true;
    return api.post(`/api/creators/${creator.id}/transition`, body);
  };
  if (!fields.length) return send({});
  const intro = h('div', { class: 'row-flex wrap', style: { marginBottom: '14px' } }, stageBadge(creator.stage), icon('arrowRight'), stageBadge(tr.to));
  return formSheet({
    title: t('tr.title', { name: creatorName(creator) }),
    intro, fields, anchor,
    submitLabel: t('tr.submit', { stage: tc('stage.', tr.to) }),
    destructive: tr.to === 'do_not_contact' || tr.to === 'excluded',
    onSubmit: send,
  });
}

// 「移到…」面板：列出 8 個目標狀態，能轉的可以按，不能轉的寫原因
export function transitionPicker(creator, transitions, { anchor, onDone, onMinor } = {}) {
  const list = h('div', { class: 'action-list' });
  const s = openSheet({ title: t('tr.pick_title'), body: [h('p', { class: 'muted small', style: { marginBottom: '12px' } }, t('tr.pick_hint')), list], anchor, size: 'sm' });
  const order = STAGES.filter((st) => st !== creator.stage);
  const byTo = new Map((transitions || []).map((x) => [x.to, x]));
  for (const to of order) {
    const tr = byTo.get(to) || { to, allowed: false, blocked_code: 'edge_not_allowed' };
    const why = tr.allowed ? (tr.needs && tr.needs.length ? t('tr.needs_hint', { list: tr.needs.map((n) => t(`needs.${n}`)).join('、') }) : '') : blockedText(tr);
    const btn = h('button', { type: 'button', class: 'action-opt', 'aria-disabled': tr.allowed ? undefined : 'true' },
      stageBadge(to),
      h('div', { class: 'grow' }, why ? h('div', { class: 'why' }, why) : null),
      tr.allowed ? icon('chevronRight') : tr.blocked_code === 'use_minor_flow' && onMinor ? icon('shield') : null);
    btn.addEventListener('click', async () => {
      if (!tr.allowed) {
        if (tr.blocked_code === 'use_minor_flow' && onMinor) { s.close(null); onMinor(); }
        else if (tr.blocked_code === 'use_dnc_lift') { s.close(null); location.hash = '#/dnc'; }
        return;
      }
      s.close(null);
      try {
        const r = await runTransition(creator, tr, { anchor });
        if (r) { toast(t('tr.done', { stage: tc('stage.', to) }), 'success'); onDone && onDone(r); }
      } catch (err) {
        transitionError(err, onDone);
      }
    });
    list.append(btn);
  }
}

export function transitionError(err, reload) {
  if (err instanceof ApiError && err.code === 'version_conflict') {
    toast(t('err.version_conflict'), 'warn');
    reload && reload(null);
    return;
  }
  if (err instanceof ApiError && err.code === 'guard_failed') {
    const bad = (err.body.guards || []).filter((g) => !g.ok).map((g) => (has(`guardfail.${g.name}`) ? t(`guardfail.${g.name}`) : g.name));
    toast(bad.length ? `${t('err.guard_failed')}：${bad.join('、')}` : (err.body.blocked_code ? blockedText(err.body) : t('err.guard_failed')), 'error');
    return;
  }
  toast(errMsg(err), 'error');
}

// ===== 標疑似未成年 =====
export function markMinor(creator, { anchor } = {}) {
  return formSheet({
    title: t('minor.title'),
    intro: h('div', { class: 'note-box danger', style: { marginBottom: '14px' } }, t('minor.warn')),
    anchor, destructive: true, submitLabel: t('minor.submit'),
    fields: [
      { name: 'reason_code', type: 'select', label: t('minor.reason'), required: true, options: MINOR_REASONS.map((c) => ({ value: c, label: tc('minor.', c) })) },
      { name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3, placeholder: t('minor.note_ph') },
    ],
    onSubmit: (v) => api.post(`/api/creators/${creator.id}/minor`, v),
  });
}

// ===== 加入不再聯絡（這個人） =====
export function markDnc(creator, { anchor, reason } = {}) {
  return formSheet({
    title: t('dncsheet.title'),
    intro: h('div', { class: 'note-box warn', style: { marginBottom: '14px' } }, t('dncsheet.warn')),
    anchor, destructive: true, submitLabel: t('dncsheet.submit'),
    fields: [
      { name: 'reason', type: 'select', label: t('common.reason'), required: true, value: reason || '', options: DNC_MANUAL.map((c) => ({ value: c, label: tc('dnc.', c) })) },
      { name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3 },
    ],
    onSubmit: (v) => api.post(`/api/creators/${creator.id}/dnc`, v),
  });
}

// ===== 依本人要求刪除（管理員） =====
export function eraseCreator(creator, { anchor } = {}) {
  if (!isAdmin()) return Promise.resolve(null);
  return formSheet({
    title: t('erase.title'),
    intro: h('div', { class: 'note-box danger', style: { marginBottom: '14px' } }, t('erase.warn', { name: creatorName(creator) })),
    anchor, destructive: true, submitLabel: t('erase.submit'),
    fields: [
      { name: 'note', type: 'textarea', label: t('erase.note'), required: true, rows: 3, placeholder: t('erase.note_ph') },
      { name: 'confirm', type: 'checkbox', label: t('erase.confirm'), required: true },
    ],
    onSubmit: (v) => api.post(`/api/creators/${creator.id}/erase`, { note: v.note }),
  });
}

// ===== 登錄回覆（人工） =====
export function logReply(creator, { anchor } = {}) {
  const channels = (creator.channels || []);
  return formSheet({
    title: t('reply.log_title'), anchor, submitLabel: t('reply.log_submit'),
    fields: [
      { name: 'body', type: 'textarea', label: t('reply.body'), required: true, rows: 5, placeholder: t('reply.body_ph') },
      { name: 'reply_class', type: 'select', label: t('reply.class'), required: true, value: 'unknown', noEmpty: true, options: REPLY_CLASSES.map((c) => ({ value: c, label: tc('reply.', c) })) },
      channels.length ? { name: 'channel_id', type: 'select', label: t('reply.channel'), options: channels.map((c) => ({ value: String(c.id), label: `${channelLabel(c.type, c.label)} · ${c.value}` })) } : null,
      { name: 'received_at', type: 'datetime', label: t('reply.received_at'), value: Date.now() },
    ].filter(Boolean),
    onSubmit: (v) => {
      const body = { body: v.body, reply_class: v.reply_class };
      if (v.channel_id) body.channel_id = Number(v.channel_id);
      if (v.received_at) body.received_at = v.received_at;
      return api.post(`/api/creators/${creator.id}/replies`, body);
    },
  });
}

// 回覆分類確認後，拒絕或抱怨要提示加入不再聯絡（規劃書第 9 節）
export async function afterReplyClass(creator, cls, anchor) {
  if (cls !== 'refuse' && cls !== 'complaint') return null;
  if (creator.is_dnc) return null;
  const ok = await confirmSheet({ title: t('reply.suggest_dnc_title'), message: t('reply.suggest_dnc'), confirmLabel: t('dncsheet.submit'), destructive: true, anchor });
  if (!ok) return null;
  return markDnc(creator, { anchor, reason: cls === 'refuse' ? 'refused' : 'complained' });
}

export function personRow(c, { href, trail } = {}) {
  return h(href ? 'a' : 'div', { class: ['lrow', 'has-lead', href ? null : 'tap'], href },
    h('span', { class: 'lead' }, creatorAvatar(c)),
    h('div', { class: 'body' }, h('div', { class: 'title' }, creatorName(c)), h('div', { class: 'sub' }, handleLine(c))),
    h('div', { class: 'trail' }, trail || stageBadge(c.stage), href ? icon('chevronRight', 'chev') : null));
}

// 各種「被擋下來的代碼」查字典：不再聯絡原因、守衛、特別代碼、錯誤，都查不到就原樣顯示
export function codeText(code) {
  if (!code) return '';
  for (const p of ['blocked.', 'guardfail.', 'err.', 'dnc.', 'bulkcode.']) if (has(p + code)) return t(p + code);
  return code;
}

// 抓這個人現在可以轉去哪些狀態
export async function fetchTransitions(id) {
  const r = await api.get(`/api/creators/${id}/transitions`);
  return r.items || [];
}

// 直接轉到某個狀態（首頁「建議婉拒」之類的快捷鍵）：先查能不能轉，再跑一般的流程
export async function quickTransition(creator, to, { anchor, defaults, onDone } = {}) {
  try {
    const trs = await fetchTransitions(creator.id);
    const tr = trs.find((x) => x.to === to);
    if (!tr || !tr.allowed) { toast(tr ? blockedText(tr) : t('blocked.edge_not_allowed'), 'warn'); return null; }
    const r = await runTransition(creator, tr, { anchor, defaults });
    if (r) { toast(t('tr.done', { stage: tc('stage.', to) }), 'success'); onDone && onDone(r); }
    return r;
  } catch (err) {
    transitionError(err, onDone);
    return null;
  }
}

export const OUTREACH_STAGES = ['qualified', 'contacted', 'replied', 'negotiating', 'agreed'];
export function canOutreach(c) {
  return OUTREACH_STAGES.includes(c.stage) && !c.is_dnc && !c.suspected_minor;
}
