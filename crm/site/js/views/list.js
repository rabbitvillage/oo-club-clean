// 名單：搜尋、篩選、表格（手機是清單）、批次動作、手動新增
import { h, icon, clear, toast, errMsg, menu, formSheet, confirmSheet, debounce, emptyState, isPhone, rel, skeletonRows, stagger, closeAllSheets } from '../ui.js';
import { t, tc, fmtNumber } from '../i18n.js';
import { api, qs, ApiError } from '../api.js';
import { setQuery, navigate } from '../router.js';
import { team, tags as loadTags, invalidate } from '../state.js';
import {
  STAGES, STAGE_COLOR, CH_ICON, LANGS, CHANNEL_TYPES, PLATFORMS, SOURCES, REPLY_CLASSES, DNC_MANUAL,
  stageBadge, creatorName, handleLine, creatorAvatar, tierBadge, tagChip, flags, isOverdue, codeText,
} from '../domain.js';
import { page, pageHead, moreRow, repeater, rememberList, ownerName } from './common.js';

const ADV = ['stage', 'owner', 'tier', 'tag', 'language', 'channel', 'reply_class', 'source', 'batch', 'has_channel', 'overdue', 'dup', 'review_match'];
const SORTS = ['-updated_at', 'updated_at', '-score', 'score', 'next_follow_up_at'];

export async function render(ctx) {
  ctx.setTitle(t('nav.list'));
  rememberList();
  const f = { q: '', sort: '-updated_at' };
  for (const k of ['q', 'sort', ...ADV]) if (ctx.query[k]) f[k] = ctx.query[k];
  let people = [];
  let tagList = [];
  try { [people, tagList] = await Promise.all([team(), loadTags()]); } catch { /* 篩選少幾個選項而已 */ }

  let items = [];
  let next = null;
  let total = 0;
  let selectMode = !isPhone();
  const selected = new Set();
  const sub = h('span', {}, ' ');
  const toolbar = h('div', { class: 'toolbar' });
  const chipsRow = h('div', { class: 'filter-chips' });
  const results = h('div', {});
  const bulkbar = h('div', { class: 'bulkbar', role: 'toolbar', 'aria-label': t('bulk.title') });
  // 手機上只剩圖示，名稱放在 aria-label 給讀螢幕的人
  const addBtn = h('button', { type: 'button', class: 'btn btn-primary', 'aria-label': t('add.button'), title: t('add.button') }, icon('personplus'), h('span', { class: 'lbl-wide' }, t('add.button')));
  addBtn.addEventListener('click', () => addCreator(addBtn));
  const root = page([pageHead(t('nav.list'), { sub, actions: addBtn }), toolbar, chipsRow, results]);
  document.body.append(bulkbar);
  ctx.onCleanup(() => bulkbar.remove());

  const search = h('input', { class: 'input', type: 'search', placeholder: t('list.search_ph'), value: f.q, 'aria-label': t('common.search'), enterkeyhint: 'search' });
  search.addEventListener('input', debounce(() => { f.q = search.value.trim(); apply(); }, 300));
  drawToolbar();
  results.append(skeletonRows(6));
  await load(true);
  return root;

  function apply() {
    const qObj = {};
    for (const [k, v] of Object.entries(f)) if (v) qObj[k] = v;
    if (qObj.sort === '-updated_at') delete qObj.sort;
    setQuery(qObj);
    rememberList();
    drawToolbar();
    load(true);
  }

  async function load(reset) {
    const params = { ...f, limit: 50 };
    if (!reset && next) params.cursor = next;
    try {
      const r = await api.get(`/api/creators${qs(params)}`);
      if (reset) { items = []; selected.clear(); }
      items.push(...(r.items || []));
      next = r.next_cursor || null;
      total = r.total ?? items.length;
      if (!ctx.alive() && !reset) return false;
      sub.textContent = t('list.total', { n: fmtNumber(total) });
      drawResults(reset);
      return !!next;
    } catch (err) {
      clear(results);
      results.append(h('div', { class: 'err-state' }, icon('alert'), h('b', {}, t('common.load_failed')), h('p', { class: 'muted' }, errMsg(err)),
        h('button', { type: 'button', class: 'btn', onclick: () => load(true) }, t('common.retry'))));
      return false;
    }
  }

  // ===== 工具列 =====
  function drawToolbar() {
    clear(toolbar);
    const advCount = ADV.filter((k) => f[k] && !['owner', 'overdue', 'dup'].includes(k)).length;
    const toggle = (k, v, label, ic) => {
      const on = f[k] === v;
      return h('button', { type: 'button', class: ['filter-btn', on ? 'on' : null], 'aria-pressed': String(on), onclick: () => { f[k] = on ? '' : v; apply(); } }, icon(ic), label);
    };
    const sortBtn = h('button', { type: 'button', class: 'filter-btn', 'aria-haspopup': 'menu' }, icon('sort'), tc('sort.', f.sort || '-updated_at'));
    sortBtn.addEventListener('click', () => menu(sortBtn, SORTS.map((s) => ({ label: tc('sort.', s), icon: (f.sort || '-updated_at') === s ? 'check' : null, onClick: () => { f.sort = s; apply(); } }))));
    const filterBtn = h('button', { type: 'button', class: ['filter-btn', advCount ? 'on' : null] }, icon('filter'), advCount ? t('list.filters_n', { n: advCount }) : t('list.filters'));
    filterBtn.addEventListener('click', () => filterSheet(filterBtn));
    // 篩選按鈕包成一列：電腦上照常排在搜尋框旁邊，手機上變成可以左右滑的一列
    toolbar.append(
      h('div', { class: 'search' }, icon('search'), search),
      h('div', { class: 'toolbar-chips' },
        toggle('owner', 'me', t('filter.mine'), 'person'),
        toggle('overdue', '1', t('filter.overdue'), 'clock'),
        toggle('dup', '1', t('filter.dup'), 'copy'),
        filterBtn, sortBtn,
        isPhone() ? h('button', { type: 'button', class: ['filter-btn', selectMode ? 'on' : null], onclick: () => { selectMode = !selectMode; if (!selectMode) selected.clear(); drawToolbar(); drawResults(); } }, icon('checkCircle'), t('list.select')) : null),
    );
    // 進階篩選的小標籤（可以按 x 拿掉）
    clear(chipsRow);
    for (const k of ADV) {
      if (!f[k] || ['owner', 'overdue', 'dup'].includes(k) && !(k === 'owner' && f.owner !== 'me')) continue;
      chipsRow.append(h('span', { class: 'chip' }, chipLabel(k, f[k]),
        h('button', { type: 'button', 'aria-label': t('common.remove'), onclick: () => { f[k] = ''; apply(); } }, icon('x'))));
    }
    chipsRow.hidden = !chipsRow.childElementCount;
  }

  function chipLabel(k, v) {
    switch (k) {
      case 'stage': return `${t('common.stage')}：${v.split(',').map((s) => tc('stage.', s)).join('、')}`;
      case 'owner': return `${t('common.owner')}：${v === 'none' ? t('filter.unassigned') : v === 'me' ? t('filter.mine') : ownerName(people.find((p) => String(p.id) === v))}`;
      case 'tier': return `${t('creator.tier')}：${v}`;
      case 'tag': return `${t('common.tag')}：${(tagList.find((x) => String(x.id) === v) || {}).name || v}`;
      case 'language': return `${t('common.language')}：${tc('lang.', v)}`;
      case 'channel': return `${t('common.channel')}：${tc('ch.', v)}`;
      case 'reply_class': return `${t('reply.class')}：${tc('reply.', v)}`;
      case 'source': return `${t('creator.source')}：${tc('source.', v)}`;
      case 'batch': return `${t('list.batch')}：${v}`;
      case 'has_channel': return t('filter.has_channel');
      case 'review_match': return t('flag.review_match');
      default: return `${k}：${v}`;
    }
  }

  async function filterSheet(anchor) {
    const stages = new Set((f.stage || '').split(',').filter(Boolean));
    const stageBox = h('div', { class: 'toggle-chips' });
    const drawStages = () => {
      clear(stageBox);
      for (const s of STAGES) {
        const on = stages.has(s);
        stageBox.append(h('button', { type: 'button', class: ['filter-btn', on ? 'on' : null], 'aria-pressed': String(on), onclick: () => { on ? stages.delete(s) : stages.add(s); drawStages(); } },
          h('span', { class: ['dotc', `c-${STAGE_COLOR[s]}`] }), tc('stage.', s)));
      }
    };
    drawStages();
    const opt = (list, prefix) => list.map((x) => ({ value: x, label: tc(prefix, x) }));
    const r = await formSheet({
      title: t('list.filters'), anchor, submitLabel: t('filter.apply'),
      footerLeft: h('button', { type: 'button', class: 'btn btn-plain', onclick: () => { for (const k of ADV) f[k] = ''; closeAllSheets(); apply(); } }, t('filter.clear')),
      fields: [
        { name: 'stage', type: 'custom', label: t('common.stage'), el: stageBox, get: () => [...stages].join(',') },
        { name: 'owner', type: 'select', label: t('common.owner'), value: f.owner || '', placeholder: t('filter.all_people'), options: [{ value: 'me', label: t('filter.mine') }, { value: 'none', label: t('filter.unassigned') }, ...people.map((p) => ({ value: String(p.id), label: p.display_name }))] },
        { name: 'tier', type: 'segmented', label: t('creator.tier'), value: f.tier || '', options: [{ value: '', label: t('common.all') }, { value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }] },
        { name: 'tag', type: 'select', label: t('common.tag'), value: f.tag || '', placeholder: t('filter.all_tags'), options: tagList.map((x) => ({ value: String(x.id), label: x.name })) },
        { name: 'language', type: 'select', label: t('common.language'), value: f.language || '', placeholder: t('common.all'), options: opt(LANGS, 'lang.') },
        { name: 'channel', type: 'select', label: t('common.channel'), value: f.channel || '', placeholder: t('common.all'), options: opt(CHANNEL_TYPES, 'ch.') },
        { name: 'reply_class', type: 'select', label: t('reply.class'), value: f.reply_class || '', placeholder: t('common.all'), options: opt(REPLY_CLASSES, 'reply.') },
        { name: 'source', type: 'select', label: t('creator.source'), value: f.source || '', placeholder: t('common.all'), options: opt(SOURCES, 'source.') },
        { name: 'batch', label: t('list.batch'), value: f.batch || '', placeholder: t('list.batch_ph') },
        { name: 'has_channel', type: 'switch', label: t('filter.has_channel'), value: f.has_channel === '1' },
        { name: 'overdue', type: 'switch', label: t('filter.overdue'), value: f.overdue === '1' },
        { name: 'dup', type: 'switch', label: t('filter.dup'), value: f.dup === '1' },
      ],
    });
    if (!r) return;
    Object.assign(f, {
      stage: r.stage, owner: r.owner, tier: r.tier, tag: r.tag, language: r.language, channel: r.channel, reply_class: r.reply_class,
      source: r.source, batch: r.batch, has_channel: r.has_channel ? '1' : '', overdue: r.overdue ? '1' : '', dup: r.dup ? '1' : '',
    });
    apply();
  }

  // ===== 結果 =====
  function drawResults(animate) {
    clear(results);
    if (!items.length) {
      const any = Object.entries(f).some(([k, v]) => v && k !== 'sort');
      results.append(h('div', { class: 'card' }, emptyState({
        icon: any ? 'search' : 'users', title: any ? t('list.empty_filtered') : t('list.empty'), text: any ? t('list.empty_filtered_text') : t('list.empty_text'),
        action: any ? h('button', { type: 'button', class: 'btn', onclick: () => { for (const k of Object.keys(f)) if (k !== 'sort') f[k] = ''; search.value = ''; apply(); } }, t('filter.clear')) : h('a', { class: 'btn btn-primary', href: '#/imports' }, icon('import'), t('nav.imports')),
      })));
      drawBulk();
      return;
    }
    results.append(table(), cards());
    if (next) results.append(moreRow(() => load(false)));
    if (animate) stagger(results.querySelectorAll('tbody tr, .list-cards .lrow'));
    drawBulk();
  }

  function table() {
    const allOn = items.length && items.every((c) => selected.has(c.id));
    const head = h('input', { type: 'checkbox', 'aria-label': t('list.select_all'), checked: !!allOn });
    head.indeterminate = !allOn && items.some((c) => selected.has(c.id));
    head.addEventListener('change', () => { if (head.checked) items.forEach((c) => selected.add(c.id)); else selected.clear(); drawResults(); });
    const tbody = h('tbody', {});
    for (const c of items) {
      const cb = h('input', { type: 'checkbox', 'aria-label': t('list.select_one', { name: creatorName(c) }), checked: selected.has(c.id) });
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => { cb.checked ? selected.add(c.id) : selected.delete(c.id); tr.classList.toggle('selected', cb.checked); drawBulk(); head.checked = items.every((x) => selected.has(x.id)); head.indeterminate = !head.checked && selected.size > 0; });
      const tr = h('tr', { class: ['tap', selected.has(c.id) ? 'selected' : null] },
        h('td', { class: 'cb' }, cb),
        h('td', {}, h('a', { class: 'name-cell', href: `#/creators/${c.id}`, style: { color: 'inherit', textDecoration: 'none' } }, creatorAvatar(c, 'sm'),
          h('div', { class: 'grow' }, h('div', { class: 'nm ellipsis' }, creatorName(c)), h('div', { class: 'hd ellipsis' }, handleLine(c))))),
        h('td', {}, stageBadge(c.stage)),
        h('td', { class: 'num nowrap' }, h('span', { class: 'row-flex' }, tierBadge(c.tier), c.score !== null && c.score !== undefined ? h('span', { class: 'score' }, fmtNumber(c.score, { digits: 1 })) : null)),
        h('td', { class: 'nowrap' }, c.owner ? c.owner.display_name : h('span', { class: 'dim' }, t('common.unassigned'))),
        h('td', {}, h('span', { class: 'row-flex', style: { gap: '4px', color: 'var(--label-2)' } }, (c.channel_types || []).map((x) => h('span', { title: tc('ch.', x) }, icon(CH_ICON[x] || 'link'))))),
        h('td', {}, h('div', { class: 'chips' }, (c.tags || []).slice(0, 3).map((x) => tagChip(x)), flags(c))),
        h('td', { class: 'nowrap' }, c.next_follow_up_at ? rel(c.next_follow_up_at, isOverdue(c) ? 'late' : '') : h('span', { class: 'dim' }, '—')),
        h('td', { class: 'nowrap muted' }, rel(c.updated_at)));
      tr.addEventListener('click', (e) => { if (e.target.closest('a, input, button')) return; navigate(`#/creators/${c.id}`); });
      tbody.append(tr);
    }
    return h('div', { class: 'table-wrap cards-on-phone' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', { class: 'cb' }, head), h('th', {}, t('common.name')), h('th', {}, t('common.stage')), h('th', {}, t('creator.tier')), h('th', {}, t('common.owner')),
        h('th', {}, t('common.channel')), h('th', {}, t('list.tags_flags')), h('th', {}, t('creator.next_follow_up')), h('th', {}, t('common.updated')))),
      tbody));
  }

  function cards() {
    const g = h('div', { class: 'group' });
    for (const c of items) {
      const cb = selectMode ? h('input', { type: 'checkbox', checked: selected.has(c.id), 'aria-label': t('list.select_one', { name: creatorName(c) }) }) : null;
      const row = h(selectMode ? 'label' : 'a', { class: ['lrow', 'has-lead', selectMode ? 'tap' : null], href: selectMode ? undefined : `#/creators/${c.id}` },
        h('span', { class: 'lead row-flex' }, cb, creatorAvatar(c)),
        h('div', { class: 'body' }, h('div', { class: 'title' }, creatorName(c)), h('div', { class: 'sub' }, [handleLine(c), c.owner ? c.owner.display_name : null].filter(Boolean).join(' · '))),
        h('div', { class: 'trail' }, stageBadge(c.stage), selectMode ? null : icon('chevronRight', 'chev')));
      if (cb) cb.addEventListener('change', () => { cb.checked ? selected.add(c.id) : selected.delete(c.id); drawBulk(); });
      g.append(row);
    }
    return h('div', { class: 'list-cards' }, g);
  }

  // ===== 批次 =====
  function drawBulk() {
    clear(bulkbar);
    const n = selected.size;
    bulkbar.classList.toggle('show', n > 0);
    if (!n) return;
    const act = (label, ic, fn, cls) => {
      const b = h('button', { type: 'button', class: ['btn', 'btn-sm', cls] }, icon(ic), label);
      b.addEventListener('click', () => fn(b));
      return b;
    };
    bulkbar.append(
      h('span', { class: 'count' }, t('bulk.selected', { n })),
      act(t('bulk.assign_owner'), 'person', assignOwner),
      act(t('bulk.add_tag'), 'tag', (b) => tagAction(b, 'add_tag')),
      act(t('bulk.remove_tag'), 'tag', (b) => tagAction(b, 'remove_tag')),
      act(t('bulk.dnc'), 'nosign', dncAction, 'btn-tinted-red'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('bulk.clear'), onclick: () => { selected.clear(); drawResults(); } }, icon('x')),
    );
  }

  async function runBulk(action, extra, anchor) {
    const body = { ids: [...selected], action, ...extra };
    let dry;
    try { dry = await api.post('/api/creators/bulk', { ...body, dry_run: true }); } catch (err) { toast(errMsg(err), 'error'); return; }
    const blocked = dry.blocked || [];
    const byCode = new Map();
    for (const b of blocked) byCode.set(b.code, (byCode.get(b.code) || 0) + 1);
    const msg = h('div', { class: 'stack' },
      h('p', {}, t('bulk.preview', { n: dry.affected })),
      blocked.length ? h('div', { class: 'note-box warn' }, t('bulk.blocked', { n: blocked.length }),
        h('ul', { style: { margin: '6px 0 0', paddingLeft: '18px' } }, [...byCode].map(([code, n]) => h('li', {}, `${codeText(code)}（${n}）`)))) : null);
    if (!dry.affected) { await confirmSheet({ title: t(`bulk.${action}`), message: msg, confirmLabel: t('common.ok'), anchor }); return; }
    const ok = await confirmSheet({ title: t(`bulk.${action}`), message: msg, confirmLabel: t('bulk.run', { n: dry.affected }), destructive: action === 'dnc', anchor });
    if (!ok) return;
    try {
      const r = await api.post('/api/creators/bulk', body);
      toast(t('bulk.done', { n: r.affected }), 'success');
      selected.clear();
      if (action.endsWith('_tag')) invalidate('tags');
      load(true);
    } catch (err) { toast(errMsg(err), 'error'); }
  }

  async function assignOwner(anchor) {
    const r = await formSheet({
      title: t('bulk.assign_owner'), anchor, submitLabel: t('common.next'),
      fields: [{ name: 'owner_id', type: 'select', label: t('common.owner'), required: true, options: people.map((p) => ({ value: String(p.id), label: `${p.display_name}（${t(`role.${p.role}`)}）` })) }],
    });
    if (r) runBulk('assign_owner', { owner_id: Number(r.owner_id) }, anchor);
  }

  async function tagAction(anchor, action) {
    const r = await formSheet({
      title: t(`bulk.${action}`), anchor, submitLabel: t('common.next'),
      fields: [{ name: 'tag_id', type: 'select', label: t('common.tag'), required: true, options: tagList.map((x) => ({ value: String(x.id), label: x.name })) }],
    });
    if (r) runBulk(action, { tag_id: Number(r.tag_id) }, anchor);
  }

  async function dncAction(anchor) {
    const r = await formSheet({
      title: t('bulk.dnc'), anchor, submitLabel: t('common.next'), destructive: true,
      intro: h('div', { class: 'note-box warn', style: { marginBottom: '14px' } }, t('dncsheet.warn')),
      fields: [
        { name: 'reason', type: 'select', label: t('common.reason'), required: true, options: DNC_MANUAL.map((c) => ({ value: c, label: tc('dnc.', c) })) },
        { name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3 },
      ],
    });
    if (r) runBulk('dnc', { reason: r.reason, note: r.note }, anchor);
  }
}

// ===== 手動新增 =====
export async function addCreator(anchor) {
  const accRep = repeater({
    addLabel: t('add.add_account'),
    make: () => {
      const plat = h('select', { class: 'select', 'aria-label': t('common.platform') }, PLATFORMS.map((p) => h('option', { value: p }, tc('platform.', p))));
      const pname = h('input', { class: 'input', placeholder: t('add.platform_name'), hidden: true, 'aria-label': t('add.platform_name') });
      const handle = h('input', { class: 'input', placeholder: t('add.handle_ph'), 'aria-label': t('add.handle'), autocomplete: 'off', spellcheck: 'false' });
      const url = h('input', { class: 'input', placeholder: t('add.url_ph'), 'aria-label': t('add.url'), inputmode: 'url', spellcheck: 'false' });
      plat.addEventListener('change', () => { pname.hidden = plat.value !== 'other'; });
      const el = h('div', { style: { display: 'contents' } }, plat, h('div', { class: 'stack', style: { gap: '6px' } }, handle, pname, url));
      return {
        el,
        get: () => {
          const hd = handle.value.trim().replace(/^@/, '');
          if (!hd) return null;
          const a = { platform: plat.value, handle: hd };
          if (plat.value === 'other' && pname.value.trim()) a.platform_name = pname.value.trim();
          if (url.value.trim()) a.profile_url = url.value.trim();
          return a;
        },
      };
    },
  });
  const conRep = repeater({
    addLabel: t('add.add_contact'), min: 0, initial: 1,
    make: () => {
      const type = h('select', { class: 'select', 'aria-label': t('common.channel') }, CHANNEL_TYPES.map((c) => h('option', { value: c }, tc('ch.', c))));
      const label = h('input', { class: 'input', placeholder: t('add.contact_label'), hidden: true, 'aria-label': t('add.contact_label') });
      const value = h('input', { class: 'input', placeholder: t('add.contact_ph'), 'aria-label': t('add.contact_value'), spellcheck: 'false' });
      type.addEventListener('change', () => { label.hidden = type.value !== 'other'; });
      const el = h('div', { style: { display: 'contents' } }, type, h('div', { class: 'stack', style: { gap: '6px' } }, value, label));
      return {
        el,
        get: () => {
          const v = value.value.trim();
          if (!v) return null;
          const c = { type: type.value, value: v };
          if (type.value === 'other' && label.value.trim()) c.label = label.value.trim();
          return c;
        },
      };
    },
  });
  const r = await formSheet({
    title: t('add.title'), anchor, size: 'lg', submitLabel: t('add.submit'),
    intro: t('add.intro'),
    fields: [
      { name: 'source', type: 'segmented', label: t('creator.source'), value: 'manual', options: [{ value: 'manual', label: tc('source.', 'manual') }, { value: 'referral', label: tc('source.', 'referral') }] },
      { name: 'source_note', label: t('add.source_note'), placeholder: t('add.source_note_ph'), showIf: (v) => v.source === 'referral' },
      { name: 'display_name', label: t('add.display_name'), maxLength: 80 },
      { name: 'language', type: 'select', label: t('common.language'), value: 'unknown', noEmpty: true, options: LANGS.map((l) => ({ value: l, label: tc('lang.', l) })) },
      { name: 'accounts', type: 'custom', label: t('add.accounts'), el: accRep.el, get: accRep.get, validate: (v) => (v.length ? null : t('add.need_account')) },
      { name: 'contacts', type: 'custom', label: t('add.contacts'), el: conRep.el, get: conRep.get, hint: t('add.contacts_hint') },
      { name: 'notes', type: 'textarea', label: t('common.notes'), rows: 3 },
    ],
    onSubmit: async (v, { showError }) => {
      const body = { source: v.source, accounts: v.accounts, contacts: v.contacts, language: v.language };
      if (v.source === 'referral' && v.source_note) body.source_note = v.source_note;
      if (v.display_name) body.display_name = v.display_name;
      if (v.notes) body.notes = v.notes;
      try {
        return await api.post('/api/creators', body);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'duplicate_account' && err.body.creator_id) {
          showError(errMsg(err), h('div', { style: { marginTop: '6px' } }, h('a', { href: `#/creators/${err.body.creator_id}` }, t('add.open_existing'))));
          return false;
        }
        throw err;
      }
    },
  });
  if (r && r.creator) {
    toast(t('add.done'), 'success');
    navigate(`#/creators/${r.creator.id}`);
  }
}

