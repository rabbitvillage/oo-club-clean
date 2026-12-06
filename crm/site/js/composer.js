// 外聯撰寫：選管道與模板 → 草稿（自動存）→ 寄前檢查 → email 由 CRM 寄出；通訊軟體複製、開 App、按「已寄出」
import { h, icon, openSheet, toast, errMsg, clear, segmented, copyText, debounce, confirmSheet, busy, isPhone } from './ui.js';
import { t, tc, has, getLocale } from './i18n.js';
import { api, ApiError } from './api.js';
import { templates } from './state.js';
import { CH_ICON, BAD_CHANNEL, channelLabel, creatorName } from './domain.js';

const PLACEHOLDER_RE = /\{[^{}\s]{1,16}\}/g;

export function openComposer({ creator, draftId, channelId, anchor, onChange } = {}) {
  let changed = false;
  const s = openSheet({
    title: t('composer.title', { name: creatorName(creator) }), size: 'lg', anchor, body: h('div'), footer: h('div'), className: 'composer-sheet',
    // 關掉時（不論按哪裡關），有改過就請外面重新整理
    onClose: (r) => { if (changed && onChange) onChange(r && r.creator ? r.creator : null); },
  });
  const finish = (result) => s.close(result);

  if (draftId) loadDraft(draftId);
  else picker();

  function swap(bodyKids, footKids) {
    clear(s.body);
    clear(s.foot);
    const wrap = h('div', { class: 'composer tab-panel' }, bodyKids);
    s.body.append(wrap);
    s.foot.append(...[footKids].flat().filter(Boolean));
  }

  async function loadDraft(id) {
    swap(h('div', { class: 'center-pad' }, h('div', { class: 'spinner' })), []);
    try {
      editor(await api.get(`/api/outreach/${id}`));
    } catch (err) {
      swap(h('div', { class: 'form-error' }, errMsg(err)), h('button', { type: 'button', class: 'btn', onclick: () => finish(null) }, t('common.close')));
    }
  }

  // ===== 第一步：選管道、語言、模板 =====
  async function picker() {
    const channels = (creator.channels || []).slice().sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));
    const usable = channels.filter((c) => !BAD_CHANNEL.includes(c.status));
    let chId = channelId || (usable[0] && usable[0].id) || null;
    const defLang = creator.language === 'zh-Hans' || creator.language === 'zh-Hant' ? creator.language : getLocale();
    let lang = defLang;
    let tplId = '';
    if (!channels.length) {
      swap(h('div', {}, h('div', { class: 'empty' }, icon('link'), h('b', {}, t('composer.no_channel')), h('p', {}, t('composer.no_channel_text')))),
        h('button', { type: 'button', class: 'btn', onclick: () => finish(null) }, t('common.close')));
      return;
    }
    const chList = h('div', { class: 'channel-pick', role: 'radiogroup', 'aria-label': t('composer.channel') });
    const renderChannels = () => {
      clear(chList);
      for (const c of channels) {
        const off = BAD_CHANNEL.includes(c.status);
        const opt = h('label', { class: ['channel-opt', c.id === chId ? 'sel' : null, off ? 'off' : null] },
          h('input', { type: 'radio', name: 'ch', value: String(c.id), checked: c.id === chId, disabled: off }),
          icon(CH_ICON[c.type] || 'link'),
          h('div', { class: 'grow' }, h('div', { class: 'v' }, c.value), h('div', { class: 'tiny muted' }, channelLabel(c.type, c.label), ' · ', tc('chs.', c.status), c.for_business ? ` · ${t('channel.for_business')}` : '')),
          c.is_primary ? h('span', { class: 'badge c-blue' }, t('channel.primary')) : null);
        if (!off) opt.addEventListener('click', () => { chId = c.id; renderChannels(); renderTemplates(); });
        chList.append(opt);
      }
    };
    const tplSel = h('select', { class: 'select', 'aria-label': t('composer.template') });
    const tplHint = h('div', { class: 'hint' });
    let tpls = [];
    try { tpls = (await templates()).items; } catch { tpls = []; }
    const renderTemplates = () => {
      const ch = channels.find((c) => c.id === chId);
      const want = ch && ch.type === 'email' ? 'email' : 'messaging';
      const contacted = !!creator.last_contacted_at;
      const list = tpls.filter((x) => x.is_active && x.language === lang && x.channel === want);
      clear(tplSel);
      tplSel.append(h('option', { value: '' }, t('composer.blank')));
      for (const x of list) tplSel.append(h('option', { value: String(x.id) }, `${x.name}（${tc('tkind.', x.kind)}）`));
      const pick = list.find((x) => x.kind === (contacted ? 'follow_up' : 'first')) || list[0];
      tplId = pick ? String(pick.id) : '';
      tplSel.value = tplId;
      tplHint.textContent = list.length ? '' : t('composer.no_template', { lang: tc('lang.', lang), channel: tc('tchan.', want) });
    };
    tplSel.addEventListener('change', () => { tplId = tplSel.value; });
    const langSeg = segmented([{ value: 'zh-Hant', label: t('lang.zh-Hant') }, { value: 'zh-Hans', label: t('lang.zh-Hans') }], lang, (v) => { lang = v; renderTemplates(); }, { block: true });
    renderChannels();
    renderTemplates();
    const create = h('button', { type: 'button', class: 'btn btn-primary' }, t('composer.create'));
    const errBox = h('div', { class: 'form-error', hidden: true });
    create.addEventListener('click', async () => {
      if (!chId) { errBox.hidden = false; errBox.textContent = t('composer.pick_channel'); return; }
      busy(create, true);
      try {
        const body = { channel_id: chId, language: lang };
        if (tplId) body.template_id = Number(tplId);
        const d = await api.post(`/api/creators/${creator.id}/outreach`, body);
        changed = true;
        editor(d);
      } catch (err) {
        errBox.hidden = false;
        errBox.textContent = errMsg(err);
      } finally { busy(create, false); }
    });
    swap([
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.channel')), chList),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.language')), langSeg),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.template')), tplSel, tplHint),
      errBox,
    ], [h('button', { type: 'button', class: 'btn btn-plain', onclick: () => finish(null) }, t('common.cancel')), create]);
  }

  // ===== 第二步：草稿 =====
  function editor(draft) {
    const isEmail = draft.channel_type === 'email';
    const editable = draft.status === 'draft';
    const subject = isEmail ? h('input', { class: 'input', value: draft.subject || '', placeholder: t('composer.subject'), 'aria-label': t('composer.subject'), disabled: !editable }) : null;
    const body = h('textarea', { class: 'textarea body', rows: isPhone() ? 10 : 12, value: draft.body || '', 'aria-label': t('composer.body'), disabled: !editable });
    const leftover = h('div', { class: 'leftover' });
    const checks = h('div', { class: 'checklist' });
    const saveState = h('span', { class: 'save-state' });
    const errBox = h('div', { class: 'form-error', hidden: true });
    let saving = null;
    let dirty = false;

    const renderLeftover = () => {
      clear(leftover);
      const found = [...new Set((body.value.match(PLACEHOLDER_RE) || []))];
      if (!found.length) return;
      leftover.append(icon('alert'), t('composer.leftover'));
      for (const tok of found) {
        leftover.append(h('button', { type: 'button', onclick: () => {
          const i = body.value.indexOf(tok);
          if (i >= 0) { body.focus(); body.setSelectionRange(i, i + tok.length); }
        } }, tok));
      }
    };
    const renderChecks = () => {
      clear(checks);
      const items = (draft.check && draft.check.items) || [];
      for (const it of items) {
        const detail = it.ok ? null : (it.code && has(`checkcode.${it.code}`) ? t(`checkcode.${it.code}`) : null);
        checks.append(h('div', { class: ['ck', it.ok ? 'ok' : 'no'] }, icon(it.ok ? 'checkCircle' : 'xCircle'),
          h('div', {}, h('div', {}, has(`check.${it.name}`) ? t(`check.${it.name}`) : it.name), detail ? h('div', { class: 'ck-detail' }, detail) : null)));
      }
      updateButtons();
    };
    const setSave = (state) => {
      clear(saveState);
      if (state === 'saving') saveState.append(h('span', { class: 'spinner', style: { width: '12px', height: '12px', borderWidth: '2px' } }), t('composer.saving'));
      else if (state === 'dirty') saveState.append(t('composer.unsaved'));
      else if (state === 'saved') saveState.append(icon('check'), t('composer.saved'));
      else if (state === 'error') saveState.append(icon('alert'), t('composer.save_failed'));
    };
    const save = async () => {
      if (!editable || !dirty) return draft;
      dirty = false;
      setSave('saving');
      const patch = { body: body.value };
      if (subject) patch.subject = subject.value;
      saving = api.patch(`/api/outreach/${draft.id}`, patch);
      try {
        draft = await saving;
        changed = true;
        setSave(dirty ? 'dirty' : 'saved');
        renderChecks();
      } catch (err) {
        dirty = true;
        setSave('error');
        errBox.hidden = false;
        errBox.textContent = errMsg(err);
      } finally { saving = null; }
      return draft;
    };
    const autosave = debounce(save, 700);
    const onEdit = () => { dirty = true; setSave('dirty'); renderLeftover(); updateButtons(); autosave(); };
    body.addEventListener('input', onEdit);
    subject && subject.addEventListener('input', onEdit);

    // ===== 按鈕 =====
    const sendBtn = isEmail ? h('button', { type: 'button', class: 'btn btn-primary' }, icon('paperplane'), t('composer.send')) : null;
    const copyBtn = !isEmail ? h('button', { type: 'button', class: 'btn' }, icon('copy'), t('composer.copy')) : null;
    const openBtn = !isEmail && draft.open_url ? h('a', { class: 'btn', href: draft.open_url, target: /^https?:/i.test(draft.open_url) ? '_blank' : undefined, rel: 'noopener noreferrer' }, icon('open'), t('composer.open_app', { app: tc('ch.', draft.channel_type) })) : null;
    const markBtn = !isEmail ? h('button', { type: 'button', class: 'btn btn-primary' }, icon('check'), t('composer.mark_sent')) : null;
    const cancelBtn = editable ? h('button', { type: 'button', class: 'btn btn-plain', style: { color: 'var(--red)' } }, t('composer.discard')) : null;
    const closeBtn = h('button', { type: 'button', class: 'btn btn-plain' }, t('common.close'));
    function updateButtons() {
      const ok = !!(draft.check && draft.check.ok) && !dirty && !/\{[^{}\s]{1,16}\}/.test(body.value);
      if (sendBtn) sendBtn.disabled = !editable || !ok;
      if (markBtn) markBtn.disabled = !editable || !ok;
    }
    closeBtn.addEventListener('click', async () => { await save(); finish(null); });
    cancelBtn && cancelBtn.addEventListener('click', async () => {
      const yes = await confirmSheet({ title: t('composer.discard_title'), message: t('composer.discard_text'), confirmLabel: t('composer.discard'), destructive: true, anchor: cancelBtn });
      if (!yes) return;
      try {
        await api.post(`/api/outreach/${draft.id}/cancel`);
        changed = true;
        toast(t('composer.discarded'));
        finish(null);
      } catch (err) { toast(errMsg(err), 'error'); }
    });
    copyBtn && copyBtn.addEventListener('click', async () => {
      await save();
      const ok = await copyText(body.value);
      toast(ok ? t('common.copied') : t('common.copy_failed'), ok ? 'success' : 'error');
      if (ok) markBtn && markBtn.classList.add('pulse');
    });
    const doSend = async (btn, path) => {
      await save();
      if (saving) await saving.catch(() => {});
      busy(btn, true);
      errBox.hidden = true;
      try {
        const r = await api.post(`/api/outreach/${draft.id}/${path}`);
        changed = true;
        toast(path === 'send' ? t('composer.sent_ok') : t('composer.marked_ok'), 'success');
        finish(r);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'send_blocked' && Array.isArray(err.body.items)) {
          const failed = new Map(err.body.items.map((i) => [i.name, i]));
          const items = ((draft.check && draft.check.items) || []).map((i) => (failed.has(i.name) ? { ...i, ...failed.get(i.name), ok: false } : i));
          for (const [name, i] of failed) if (!items.some((x) => x.name === name)) items.push({ ...i, ok: false });
          draft = { ...draft, check: { ok: false, items } };
          renderChecks();
        }
        errBox.hidden = false;
        errBox.textContent = err instanceof ApiError && err.code === 'send_failed' && err.body.detail ? `${errMsg(err)}（${err.body.detail}）` : errMsg(err);
      } finally { busy(btn, false); updateButtons(); }
    };
    sendBtn && sendBtn.addEventListener('click', () => doSend(sendBtn, 'send'));
    markBtn && markBtn.addEventListener('click', () => doSend(markBtn, 'mark-sent'));

    const toLine = h('div', { class: 'to-line' }, icon(CH_ICON[draft.channel_type] || 'link'),
      h('span', { class: 'muted' }, t('composer.to')), h('b', { class: 'ellipsis' }, draft.channel_value || '—'),
      h('span', { class: 'spacer' }), h('span', { class: 'badge' }, tc('lang.', draft.language)),
      draft.sequence_no ? h('span', { class: 'badge c-blue' }, t('composer.seq', { n: draft.sequence_no })) : null);
    const statusLine = !editable ? h('div', { class: 'note-box' }, t('composer.not_editable', { status: tc('ostatus.', draft.status) })) : null;
    swap([
      toLine,
      statusLine,
      subject ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.subject')), subject) : null,
      h('div', { class: 'field' }, h('div', { class: 'row-flex' }, h('div', { class: 'field-label grow' }, t('composer.body')), saveState), body, leftover),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.checks')), checks),
      !isEmail ? h('p', { class: 'small muted' }, t('composer.messaging_steps')) : h('p', { class: 'small muted' }, t('composer.email_note')),
      errBox,
    ], [cancelBtn ? h('div', { class: 'left' }, cancelBtn) : null, closeBtn, copyBtn, openBtn, sendBtn, markBtn]);
    renderLeftover();
    renderChecks();
    setSave('saved');
    updateButtons();
  }

  return s;
}
