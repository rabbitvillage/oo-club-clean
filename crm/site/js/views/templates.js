// 模板：管理員新增、修改（占位符按一下就插入、即時檢查必填與打錯的占位符、預覽）；招募員只能看
import { h, icon, clear, toast, errMsg, openSheet, segmented, switchEl, emptyState, busy, rel } from '../ui.js';
import { t, tc, has } from '../i18n.js';
import { api, ApiError } from '../api.js';
import { templates as loadTemplates, isAdmin, invalidate } from '../state.js';
import { page, pageHead, sectionHead } from './common.js';

const TOKEN_RE = /\{([^{}\s]{1,16})\}/g;
const strip = (s) => String(s || '').replace(/^\{|\}$/g, '');

export async function render(ctx) {
  ctx.setTitle(t('nav.templates'));
  const admin = isAdmin();
  let data = await loadTemplates(true);
  const host = h('div', {});
  const addBtn = admin ? h('button', { type: 'button', class: 'btn btn-primary' }, icon('plus'), h('span', { class: 'lbl-wide' }, t('tpl.add'))) : null;
  if (addBtn) addBtn.addEventListener('click', () => editor(null, addBtn));
  const root = page([pageHead(t('nav.templates'), { sub: admin ? t('tpl.sub_admin') : t('tpl.sub'), actions: addBtn }), host]);
  draw();
  return root;

  async function refresh() {
    invalidate('templates');
    data = await loadTemplates(true);
    if (ctx.alive()) draw();
  }

  function draw() {
    clear(host);
    const items = data.items || [];
    if (!items.length) {
      host.append(h('div', { class: 'card' }, emptyState({ icon: 'doc', title: t('tpl.none'), text: admin ? t('tpl.none_admin') : t('tpl.none_text') })));
      return;
    }
    for (const lang of ['zh-Hant', 'zh-Hans']) {
      const list = items.filter((x) => x.language === lang).sort((a, b) => (a.channel + a.kind).localeCompare(b.channel + b.kind) || a.name.localeCompare(b.name));
      if (!list.length) continue;
      const g = h('div', { class: 'group' });
      for (const tp of list) {
        const ok = !tp.check || tp.check.ok;
        const row = h('button', { type: 'button', class: 'lrow tpl-row' },
          h('div', { class: 'body' },
            h('div', { class: 'title' }, tp.name),
            h('div', { class: 'sub' }, h('span', { class: 'badge' }, tc('tkind.', tp.kind)), h('span', { class: 'badge' }, tc('tchan.', tp.channel)), ` v${tp.version} · `, rel(tp.updated_at))),
          h('div', { class: 'trail' },
            ok ? null : h('span', { class: 'badge c-red' }, icon('alert'), t('tpl.invalid')),
            tp.is_active ? h('span', { class: 'badge c-green' }, t('tpl.active')) : h('span', { class: 'badge' }, t('tpl.inactive')),
            icon('chevronRight', 'chev')));
        row.addEventListener('click', () => (admin ? editor(tp, row) : preview(tp, row)));
        g.append(row);
      }
      host.append(h('div', { class: 'section' }, sectionHead(tc('lang.', lang), { note: t('tpl.count', { n: list.length }) }), g));
    }
  }

  // ===== 只看 =====
  function preview(tp, anchor) {
    openSheet({
      title: tp.name, anchor, size: 'lg',
      body: h('div', { class: 'stack' },
        h('div', { class: 'preview-meta' }, h('span', { class: 'badge' }, tc('lang.', tp.language)), h('span', { class: 'badge' }, tc('tkind.', tp.kind)), h('span', { class: 'badge' }, tc('tchan.', tp.channel)), h('span', { class: 'small muted' }, `v${tp.version}`)),
        tp.channel === 'email' && tp.subject ? h('div', {}, h('div', { class: 'field-label' }, t('composer.subject')), h('div', { class: 'tpl-preview' }, marked(tp.subject, data.placeholders))) : null,
        h('div', {}, h('div', { class: 'field-label' }, t('composer.body')), h('div', { class: 'tpl-preview' }, marked(tp.body, data.placeholders)))),
    });
  }

  // ===== 編輯（管理員） =====
  function editor(tp, anchor) {
    const st = {
      name: tp ? tp.name : '', language: tp ? tp.language : 'zh-Hant', kind: tp ? tp.kind : 'first', channel: tp ? tp.channel : 'email',
      subject: tp ? tp.subject || '' : '', body: tp ? tp.body : '', is_active: tp ? !!tp.is_active : true,
    };
    const name = h('input', { class: 'input', value: st.name, maxlength: 60, placeholder: t('tpl.name_ph'), 'aria-label': t('tpl.name') });
    const subject = h('input', { class: 'input', value: st.subject, placeholder: t('tpl.subject_ph'), 'aria-label': t('composer.subject') });
    const body = h('textarea', { class: 'textarea', rows: 10, value: st.body, placeholder: t('tpl.body_ph'), 'aria-label': t('composer.body'), style: { minHeight: '200px', lineHeight: '1.55' } });
    const subjectField = h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.subject')), subject);
    const chips = h('div', { class: 'ph-chips' });
    const checks = h('div', { class: 'checklist' });
    const prev = h('div', { class: 'tpl-preview' });
    const errBox = h('div', { class: 'form-error', hidden: true });
    const active = switchEl(st.is_active, (v) => { st.is_active = v; }, t('tpl.active'));
    let lastFocus = body;
    subject.addEventListener('focus', () => { lastFocus = subject; });
    body.addEventListener('focus', () => { lastFocus = body; });
    const seg = (key, opts) => segmented(opts, st[key], (v) => { st[key] = v; sync(); }, { block: true });
    const langSeg = seg('language', [{ value: 'zh-Hant', label: tc('lang.', 'zh-Hant') }, { value: 'zh-Hans', label: tc('lang.', 'zh-Hans') }]);
    const kindSeg = seg('kind', [{ value: 'first', label: tc('tkind.', 'first') }, { value: 'follow_up', label: tc('tkind.', 'follow_up') }]);
    const chanSeg = seg('channel', [{ value: 'email', label: tc('tchan.', 'email') }, { value: 'messaging', label: tc('tchan.', 'messaging') }]);

    const save = h('button', { type: 'button', class: 'btn btn-primary' }, tp ? t('common.save') : t('tpl.create'));
    const cancel = h('button', { type: 'button', class: 'btn btn-plain' }, t('common.cancel'));
    const s = openSheet({
      title: tp ? t('tpl.edit_title') : t('tpl.add'), anchor, size: 'lg',
      body: h('div', { class: 'form' },
        h('div', { class: 'field' }, h('label', {}, t('tpl.name')), name),
        h('div', { class: 'field-row' }, h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('common.language')), langSeg), h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('tpl.kind')), kindSeg)),
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('tpl.channel')), chanSeg),
        subjectField,
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('composer.body')), body, h('div', { class: 'hint' }, t('tpl.chips_hint')), chips),
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('tpl.check')), checks),
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('tpl.preview')), prev),
        h('div', { class: 'row-flex' }, h('span', { class: 'grow' }, t('tpl.active_label')), active),
        errBox),
      footer: [cancel, save],
    });
    cancel.addEventListener('click', () => s.close(null));
    [name, subject, body].forEach((el) => el.addEventListener('input', sync));
    sync();

    function sync() {
      st.name = name.value;
      st.subject = subject.value;
      st.body = body.value;
      subjectField.hidden = st.channel !== 'email';
      // 占位符小按鈕：依語言顯示繁或簡的寫法
      clear(chips);
      for (const p of data.placeholders || []) {
        const label = strip(st.language === 'zh-Hans' ? p.hans : p.hant);
        const b = h('button', { type: 'button', class: ['ph-chip', p.required ? 'req' : null], title: has(`ph.${p.key}`) ? t(`ph.${p.key}`) : '' }, `{${label}}`);
        b.addEventListener('click', () => insert(`{${label}}`));
        chips.append(b);
      }
      const r = check(st, data.placeholders || []);
      clear(checks);
      for (const p of (data.placeholders || []).filter((x) => x.required)) {
        const okp = !r.missing.includes(p);
        checks.append(h('div', { class: ['ck', okp ? 'ok' : 'no'] }, icon(okp ? 'checkCircle' : 'xCircle'), h('div', {}, t('tpl.need', { name: strip(st.language === 'zh-Hans' ? p.hans : p.hant) }))));
      }
      if (r.unknown.length) checks.append(h('div', { class: 'ck no' }, icon('xCircle'), h('div', {}, t('tpl.unknown', { list: r.unknown.map((x) => `{${x}}`).join('、') }))));
      if (st.channel === 'email' && !st.subject.trim()) checks.append(h('div', { class: 'ck no' }, icon('xCircle'), h('div', {}, t('tpl.need_subject'))));
      clear(prev);
      if (st.channel === 'email' && st.subject) prev.append(h('b', {}, marked(st.subject, data.placeholders)), '\n\n');
      prev.append(marked(st.body || t('tpl.empty_body'), data.placeholders));
      save.disabled = !st.name.trim() || !st.body.trim() || !r.ok || (st.channel === 'email' && !st.subject.trim());
    }

    function insert(text) {
      const el = lastFocus === subject && st.channel === 'email' ? subject : body;
      const a = el.selectionStart ?? el.value.length;
      const b = el.selectionEnd ?? el.value.length;
      el.value = el.value.slice(0, a) + text + el.value.slice(b);
      el.focus();
      el.setSelectionRange(a + text.length, a + text.length);
      sync();
    }

    save.addEventListener('click', async () => {
      errBox.hidden = true;
      busy(save, true);
      const payload = { name: st.name.trim(), language: st.language, kind: st.kind, channel: st.channel, body: st.body, is_active: st.is_active };
      if (st.channel === 'email') payload.subject = st.subject;
      try {
        if (tp) {
          const changed = {};
          for (const [k, v] of Object.entries(payload)) if (v !== (k === 'subject' ? tp.subject || '' : tp[k])) changed[k] = v;
          if (Object.keys(changed).length) await api.patch(`/api/templates/${tp.id}`, changed);
        } else {
          await api.post('/api/templates', payload);
        }
        toast(t('common.saved'), 'success');
        s.close(true);
        refresh();
      } catch (err) {
        errBox.hidden = false;
        clear(errBox);
        errBox.append(errMsg(err));
        if (err instanceof ApiError && err.code === 'template_invalid') {
          const list = [...(err.body.missing || []).map((m) => t('tpl.need', { name: phName(m, data.placeholders, st.language) })), ...((err.body.unknown || []).length ? [t('tpl.unknown', { list: err.body.unknown.map((x) => `{${strip(x)}}`).join('、') })] : [])];
          if (list.length) errBox.append(h('ul', {}, list.map((x) => h('li', {}, x))));
        }
      } finally { busy(save, false); }
    });
  }
}


// 檢查：必填的占位符有沒有、有沒有打錯的（不在清單上的）
function check(st, placeholders) {
  const text = `${st.channel === 'email' ? st.subject : ''}\n${st.body}`;
  const tokens = new Set([...text.matchAll(TOKEN_RE)].map((m) => m[1]));
  const known = new Set(placeholders.flatMap((p) => [strip(p.hant), strip(p.hans)]));
  const missing = placeholders.filter((p) => p.required && !tokens.has(strip(p.hant)) && !tokens.has(strip(p.hans)));
  const unknown = [...tokens].filter((x) => !known.has(x));
  return { ok: !missing.length && !unknown.length, missing, unknown };
}

function phName(m, placeholders, lang) {
  const p = placeholders.find((x) => x.key === m || strip(x.hant) === strip(m) || strip(x.hans) === strip(m));
  return p ? strip(lang === 'zh-Hans' ? p.hans : p.hant) : strip(m);
}

// 預覽：占位符標成藍色，不認得的標成紅色
function marked(text, placeholders) {
  const known = new Set((placeholders || []).flatMap((p) => [strip(p.hant), strip(p.hans)]));
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of String(text || '').matchAll(TOKEN_RE)) {
    frag.append(text.slice(last, m.index));
    frag.append(h('mark', { class: known.has(m[1]) ? null : 'bad' }, m[0]));
    last = m.index + m[0].length;
  }
  frag.append(String(text || '').slice(last));
  return frag;
}
