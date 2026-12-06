// 收件匣（管理員）：沒對上人的來信 → 配對到某位創作者，或忽略
import { h, icon, clear, toast, errMsg, openSheet, segmented, emptyState, rel, debounce, busy } from '../ui.js';
import { t, tc, fmtDateTime } from '../i18n.js';
import { api, qs } from '../api.js';
import { setQuery } from '../router.js';
import { creatorAvatar, creatorName, handleLine, stageBadge } from '../domain.js';
import { page, pageHead, leaveRow } from './common.js';
import { refreshBadges } from '../app.js';

const KIND_COLOR = { reply: 'green', bounce: 'red', auto_reply: 'gray', other: 'blue' };

export async function render(ctx) {
  ctx.setTitle(t('nav.inbox'));
  let status = ctx.query.status === 'all' ? 'all' : 'unmatched';
  let items = [];
  const list = h('div', {});
  const seg = segmented([{ value: 'unmatched', label: t('inbox.unmatched') }, { value: 'all', label: t('inbox.all') }], status, (v) => { status = v; setQuery({ status: v === 'all' ? 'all' : '' }); load(); }, { label: t('nav.inbox') });
  const root = page([pageHead(t('nav.inbox'), { sub: t('inbox.sub') }), h('div', { style: { marginBottom: '14px' } }, seg), list]);
  await load();
  return root;

  async function load() {
    try {
      items = (await api.get(`/api/inbox${qs({ status })}`)).items || [];
    } catch (err) { clear(list); list.append(h('div', { class: 'form-error' }, errMsg(err))); return; }
    draw();
  }

  function draw() {
    clear(list);
    if (!items.length) { list.append(h('div', { class: 'card' }, emptyState({ icon: 'tray', title: status === 'unmatched' ? t('inbox.none') : t('inbox.none_all'), text: status === 'unmatched' ? t('inbox.none_text') : '' }))); return; }
    list.append(h('div', { class: 'card-list tab-panel' }, items.map(card)));
  }

  function card(m) {
    const body = h('div', { class: 'mail-body tl-body clamp' }, m.body_text || '');
    const long = (m.body_text || '').length > 240;
    const open = m.status === 'unmatched' || !m.status;
    const el = h('div', { class: 'card mail-card' },
      h('div', { class: 'mail-head' }, h('span', { class: ['badge', `c-${KIND_COLOR[m.kind] || 'gray'}`] }, tc('mkind.', m.kind)),
        h('span', { class: 'mail-from' }, m.from_addr), h('span', { class: 'spacer' }), h('span', { class: 'small muted', title: fmtDateTime(m.received_at) }, rel(m.received_at))),
      m.subject ? h('div', { class: 'mail-subject' }, m.subject) : null,
      body,
      long ? h('button', { type: 'button', class: 'link-btn small', onclick: (e) => { body.classList.toggle('clamp'); e.currentTarget.textContent = body.classList.contains('clamp') ? t('common.expand') : t('common.collapse'); } }, t('common.expand')) : null,
      (m.attachment_names || []).length ? h('div', { class: 'chips', style: { marginTop: '8px' } }, m.attachment_names.map((n) => h('span', { class: 'chip' }, icon('doc'), n))) : null,
      h('div', { class: 'mail-actions' },
        open ? h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: (e) => assign(m, e.currentTarget, el) }, icon('link'), t('inbox.assign')) : h('span', { class: 'badge' }, tc('mstatus.', m.status)),
        m.matched_creator_id ? h('a', { class: 'btn btn-sm', href: `#/creators/${m.matched_creator_id}` }, icon('person'), t('inbox.open_creator')) : null,
        open ? h('button', { type: 'button', class: 'btn btn-sm btn-plain', onclick: (e) => dismiss(m, e.currentTarget, el) }, t('inbox.dismiss')) : null));
    return el;
  }

  async function dismiss(m, btn, el) {
    busy(btn, true);
    try {
      await api.post(`/api/inbox/${m.id}/dismiss`);
      toast(t('inbox.dismissed'));
      await leaveRow(el);
      items = items.filter((x) => x.id !== m.id);
      if (status === 'unmatched' && !items.length) draw();
      refreshBadges(true);
    } catch (err) { busy(btn, false); toast(errMsg(err), 'error'); }
  }

  // 配對：搜尋名單 → 選一位 → 送出
  function assign(m, anchor, el) {
    const guess = (m.from_addr || '').trim();
    const q = h('input', { class: 'input', type: 'search', value: guess, placeholder: t('inbox.search_ph'), 'aria-label': t('common.search') });
    const results = h('div', { class: 'pick-results', role: 'listbox' });
    const go = h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, t('inbox.assign'));
    const cancel = h('button', { type: 'button', class: 'btn btn-plain' }, t('common.cancel'));
    const errBox = h('div', { class: 'form-error', hidden: true });
    let picked = null;
    const s = openSheet({
      title: t('inbox.assign_title'), anchor,
      body: h('div', { class: 'stack' }, h('div', { class: 'small muted' }, t('inbox.assign_intro', { from: m.from_addr })), h('div', { class: 'search' }, icon('search'), q), results, errBox),
      footer: [cancel, go],
    });
    cancel.addEventListener('click', () => s.close(null));
    const search = debounce(async () => {
      const term = q.value.trim();
      clear(results);
      if (!term) { results.append(h('div', { class: 'lrow' }, h('div', { class: 'sub' }, t('inbox.type_to_search')))); return; }
      try {
        const r = await api.get(`/api/creators${qs({ q: term, limit: 8 })}`);
        clear(results);
        if (!(r.items || []).length) { results.append(h('div', { class: 'lrow' }, h('div', { class: 'body' }, h('div', { class: 'sub' }, t('inbox.no_match'))))); return; }
        for (const c of r.items) {
          const row = h('button', { type: 'button', class: 'lrow has-lead', role: 'option' }, h('span', { class: 'lead' }, creatorAvatar(c, 'sm')),
            h('div', { class: 'body' }, h('div', { class: 'title' }, creatorName(c)), h('div', { class: 'sub' }, handleLine(c))), h('div', { class: 'trail' }, stageBadge(c.stage)));
          row.addEventListener('click', () => {
            picked = c;
            results.querySelectorAll('.lrow').forEach((x) => x.classList.remove('sel'));
            row.classList.add('sel');
            row.setAttribute('aria-selected', 'true');
            go.disabled = false;
          });
          results.append(row);
        }
      } catch (err) { clear(results); results.append(h('div', { class: 'lrow' }, h('div', { class: 'sub' }, errMsg(err)))); }
    }, 250);
    q.addEventListener('input', search);
    search();
    go.addEventListener('click', async () => {
      if (!picked) return;
      busy(go, true);
      errBox.hidden = true;
      try {
        await api.post(`/api/inbox/${m.id}/assign`, { creator_id: picked.id });
        s.close(true);
        toast(t('inbox.assigned', { name: creatorName(picked) }), 'success');
        if (status === 'unmatched') { await leaveRow(el); items = items.filter((x) => x.id !== m.id); if (!items.length) draw(); } else load();
        refreshBadges(true);
      } catch (err) {
        errBox.hidden = false;
        errBox.textContent = errMsg(err);
      } finally { busy(go, false); }
    });
  }
}
