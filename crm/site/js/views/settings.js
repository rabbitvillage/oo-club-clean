// 設定（管理員）：寄件者、寄送上限與自動暫停、跟進節奏、匯入、不再聯絡、安全。只送有改的項目
import { h, icon, clear, toast, errMsg, switchEl, formSheet, busy } from '../ui.js';
import { t, has, fmtNumber } from '../i18n.js';
import { api, ApiError } from '../api.js';
import { store, loadMe } from '../state.js';
import { page, pageHead, sectionHead } from './common.js';

const GROUPS = [
  { key: 'sender', items: [['sender_name', 'text'], ['sender_info', 'textarea'], ['sender_address', 'email']] },
  { key: 'sending', items: [['send_cap_per_user', 'int'], ['send_cap_team', 'int'], ['pause_bounce_count', 'int'], ['pause_window', 'int'], ['pause_on_complaint', 'bool']] },
  { key: 'follow', items: [['follow_up_days', 'int'], ['max_follow_ups', 'int'], ['no_response_days', 'int'], ['cooldown_days', 'int']] },
  { key: 'import', items: [['import_max_records', 'int'], ['import_max_mb', 'int'], ['import_error_ratio', 'ratio'], ['retention_raw_days', 'int']] },
  { key: 'dnc', items: [['dnc_lift_second_admin', 'bool']] },
  { key: 'security', items: [['ip_allowlist', 'list'], ['idle_timeout_minutes', 'int'], ['session_max_hours', 'int'], ['tz_offset_minutes', 'int']] },
];

export async function render(ctx) {
  ctx.setTitle(t('nav.settings'));
  let data = await api.get('/api/settings');
  let draft = { ...data.values };
  const rows = new Map();
  const host = h('div', {});
  const sendHost = h('div', {});
  const countEl = h('span', { class: 'small' });
  const revert = h('button', { type: 'button', class: 'btn btn-plain btn-sm' }, t('set.revert'));
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-sm' }, t('common.save'));
  const savebar = h('div', { class: 'savebar' }, h('div', { class: 'card' }, countEl, revert, save));
  const root = page([pageHead(t('nav.settings'), { sub: t('set.sub') }), sendHost, host, savebar]);
  revert.addEventListener('click', () => { draft = { ...data.values }; draw(); });
  save.addEventListener('click', doSave);
  drawSending();
  draw();
  return root;

  function drawSending() {
    clear(sendHost);
    const app = (store.me && store.me.app) || {};
    const paused = !!app.sending_paused;
    const btn = paused
      ? h('button', { type: 'button', class: 'btn btn-sm' }, icon('play'), t('sending.resume'))
      : h('button', { type: 'button', class: 'btn btn-sm btn-tinted-red' }, icon('pause'), t('sending.pause'));
    btn.addEventListener('click', () => (paused ? resume(btn) : pause(btn)));
    sendHost.append(h('div', { class: ['banner', paused ? 'danger' : null], style: { marginBottom: '6px' } }, icon(paused ? 'pause' : 'paperplane'),
      h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, paused ? t('sending.paused') : t('sending.running')),
        h('div', { class: 'b-text' }, paused ? (app.paused_reason || t('home.paused_text')) : t('set.sending_ok', { me: fmtNumber(app.today_team || 0), cap: fmtNumber(app.cap_team || 0) }))),
      btn));
  }

  async function pause(anchor) {
    const r = await formSheet({
      title: t('sending.pause_title'), anchor, destructive: true, submitLabel: t('sending.pause'), intro: t('sending.pause_intro'),
      fields: [{ name: 'reason', type: 'textarea', label: t('common.reason'), required: true, rows: 3 }],
      onSubmit: (v) => api.post('/api/sending/pause', { reason: v.reason }),
    });
    if (r) { toast(t('sending.paused_ok'), 'success'); await loadMe().catch(() => {}); drawSending(); }
  }
  async function resume(anchor) {
    const r = await formSheet({
      title: t('sending.resume_title'), anchor, submitLabel: t('sending.resume'), intro: t('sending.resume_intro'),
      fields: [{ name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3 }],
      onSubmit: (v) => api.post('/api/sending/resume', { note: v.note }),
    });
    if (r) { toast(t('sending.resumed_ok'), 'success'); await loadMe().catch(() => {}); drawSending(); }
  }

  function draw() {
    clear(host);
    rows.clear();
    for (const g of GROUPS) {
      const box = h('div', { class: 'group' });
      for (const [key, type] of g.items) box.append(row(key, type));
      host.append(h('div', { class: 'section' }, sectionHead(t(`set.g.${g.key}`), { note: has(`set.gn.${g.key}`) ? t(`set.gn.${g.key}`) : null }), box));
    }
    syncBar();
  }

  function row(key, type) {
    const def = data.defaults ? data.defaults[key] : undefined;
    const defText = def === undefined || def === null || def === '' ? t('set.default_empty') : type === 'bool' ? (def ? t('common.on') : t('common.off')) : String(def);
    const hint = [has(`set.h.${key}`) ? t(`set.h.${key}`) : null, t('set.default', { v: defText })].filter(Boolean).join(' · ');
    const err = h('div', { class: 'tiny', style: { color: 'var(--red)' }, hidden: true });
    let ctl;
    const v = draft[key];
    if (type === 'bool') {
      ctl = switchEl(!!v, (x) => { draft[key] = x; mark(); }, t(`set.k.${key}`));
    } else if (type === 'textarea' || type === 'list') {
      ctl = h('textarea', { class: 'textarea', rows: type === 'list' ? 2 : 3, value: v ?? '', placeholder: type === 'list' ? t('set.ip_ph') : '', 'aria-label': t(`set.k.${key}`) });
      ctl.addEventListener('input', () => { draft[key] = ctl.value; mark(); });
    } else {
      const num = type === 'int' || type === 'ratio';
      ctl = h('input', {
        class: 'input', type: num ? 'number' : type === 'email' ? 'email' : 'text', value: v ?? '', inputmode: type === 'ratio' ? 'decimal' : num ? 'numeric' : undefined,
        step: type === 'ratio' ? '0.01' : num ? '1' : undefined, min: num ? '0' : undefined, max: type === 'ratio' ? '1' : undefined, 'aria-label': t(`set.k.${key}`),
      });
      ctl.addEventListener('input', () => { draft[key] = num ? (ctl.value === '' ? null : Number(ctl.value)) : ctl.value; mark(); });
    }
    const tall = type === 'textarea' || type === 'list';
    const el = h('div', { class: ['settings-row', tall ? 'tall' : null] },
      h('div', { class: 's-text' }, h('div', { class: 's-label' }, t(`set.k.${key}`)), h('div', { class: 's-hint' }, hint), err),
      h('div', { class: ['s-ctl', type === 'bool' ? 'compact' : null] }, ctl));
    rows.set(key, { el, err, type });
    mark();
    return el;
    function mark() {
      el.classList.toggle('changed', changed(key));
      err.hidden = true;
      syncBar();
    }
  }

  function changed(key) {
    const a = draft[key];
    const b = data.values[key];
    return String(a ?? '') !== String(b ?? '');
  }

  function changedKeys() {
    return Object.keys(draft).filter(changed);
  }

  function syncBar() {
    const n = changedKeys().length;
    countEl.textContent = t('set.unsaved_n', { n });
    savebar.classList.toggle('show', n > 0);
  }

  function validate(keys) {
    let ok = true;
    for (const k of keys) {
      const r = rows.get(k);
      if (!r) continue;
      const v = draft[k];
      let msg = null;
      if (r.type === 'int' && (v === null || !Number.isInteger(v) || v < 0)) msg = t('set.need_int');
      if (r.type === 'ratio' && (v === null || !(v >= 0 && v <= 1))) msg = t('set.need_ratio');
      if (r.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) msg = t('err.email_format');
      if (msg) { r.err.textContent = msg; r.err.hidden = false; if (ok) r.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); ok = false; }
    }
    return ok;
  }

  async function doSave() {
    const keys = changedKeys();
    if (!keys.length || !validate(keys)) return;
    const body = {};
    for (const k of keys) body[k] = draft[k];
    busy(save, true);
    try {
      data = await api.patch('/api/settings', body);
      draft = { ...data.values };
      toast(t('set.saved_n', { n: keys.length }), 'success');
      loadMe().catch(() => {});
      draw();
    } catch (err) {
      if (err instanceof ApiError && err.body.field && rows.get(err.body.field)) {
        const r = rows.get(err.body.field);
        r.err.textContent = errMsg(err);
        r.err.hidden = false;
        r.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      toast(errMsg(err), 'error');
    } finally { busy(save, false); }
  }
}
