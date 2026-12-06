// 匯入：上傳蒐集程式產生的 JSON → 預覽報告（不改名單）→ 確認匯入（一段一段處理，有進度條）→ 需要時收回這一批
import { h, icon, clear, toast, errMsg, confirmSheet, downloadText, segmented, emptyState, stagger, busy } from '../ui.js';
import { t, tc, has, fmtNumber, fmtDateTime } from '../i18n.js';
import { request, api, ApiError } from '../api.js';
import { navigate } from '../router.js';
import { ASSUME } from '../assumptions.js';
import { page, pageHead, sectionHead, kv } from './common.js';

const SUM_KEYS = ['create', 'update', 'unchanged', 'skipped', 'excluded', 'error'];
const SUM_COLOR = { create: 'green', update: 'blue', unchanged: 'gray', skipped: 'orange', excluded: 'purple', error: 'red' };
const STATUS_COLOR = { rejected: 'red', previewed: 'blue', committing: 'orange', committed: 'green', reverted: 'gray' };

export function statusBadge(s) {
  return h('span', { class: ['badge', `c-${STATUS_COLOR[s] || 'gray'}`] }, h('span', { class: 'dot' }), tc('istatus.', s));
}

export async function render(ctx) {
  ctx.setTitle(t('nav.imports'));
  const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true, id: 'import-file' });
  const zone = h('label', { class: 'dropzone', for: 'import-file', tabIndex: 0, role: 'button', 'aria-label': t('imp.drop_title') },
    icon('upload', 'big'), h('div', { class: 'dz-title' }, t('imp.drop_title')), h('div', { class: 'dz-sub' }, t('imp.drop_sub')));
  const status = h('div', {});
  const hist = h('div', {});
  const root = page([
    pageHead(t('nav.imports'), { sub: t('imp.sub') }),
    zone, input, status,
    h('div', { class: 'section' }, sectionHead(t('imp.how')), h('div', { class: 'card pad' }, h('ul', { class: 'help-list' },
      h('li', {}, t('imp.how1')), h('li', {}, t('imp.how2')), h('li', {}, t('imp.how3')), h('li', {}, t('imp.how4'))))),
    h('div', { class: 'section' }, sectionHead(t('imp.history')), hist),
  ]);

  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
  zone.addEventListener('drop', (e) => { const file = e.dataTransfer && e.dataTransfer.files[0]; if (file) upload(file); });
  input.addEventListener('change', () => { const file = input.files[0]; input.value = ''; if (file) upload(file); });

  await loadHistory();
  return root;

  async function upload(file) {
    clear(status);
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      status.append(h('div', { class: 'form-error', style: { marginTop: '12px' } }, t('imp.not_json')));
      return;
    }
    const bar = h('i', {});
    status.append(h('div', { class: 'card pad', style: { marginTop: '12px' } },
      h('div', { class: 'row-flex' }, h('div', { class: 'spinner', style: { width: '18px', height: '18px' } }), h('b', { class: 'grow ellipsis' }, file.name), h('span', { class: 'small muted' }, fmtSize(file.size))),
      h('div', { class: 'small muted', style: { margin: '8px 0' } }, t('imp.checking')), h('div', { class: 'progress' }, bar)));
    requestAnimationFrame(() => { bar.style.transform = 'scaleX(0.7)'; bar.style.transitionDuration = '2400ms'; });
    zone.style.pointerEvents = 'none';
    try {
      const report = await request('POST', '/api/imports', { raw: file, headers: { 'X-File-Name': ASSUME.fileNameHeader(file.name) } });
      toast(report.status === 'rejected' ? t('imp.rejected_toast') : t('imp.previewed_toast'), report.status === 'rejected' ? 'warn' : 'success');
      // 整批不收時後端不存成批次（沒有 id）：報告直接顯示在這裡
      if (report.id == null) {
        clear(status);
        status.append(h('div', { style: { marginTop: '12px' } }, reportView(report, { onChange: () => {} })));
        return;
      }
      navigate(`#/imports/${report.id}`);
    } catch (err) {
      const rep = ASSUME.reportFromError(err);
      clear(status);
      if (rep && rep.id) { navigate(`#/imports/${rep.id}`); return; }
      if (rep) { status.append(h('div', { style: { marginTop: '12px' } }, reportView(rep, { onChange: () => {} }))); return; }
      status.append(h('div', { class: 'form-error', style: { marginTop: '12px' } }, errMsg(err)));
    } finally {
      zone.style.pointerEvents = '';
    }
  }

  async function loadHistory() {
    clear(hist);
    let items = [];
    try { items = (await api.get('/api/imports')).items || []; } catch (err) { hist.append(h('div', { class: 'form-error' }, errMsg(err))); return; }
    if (!items.length) { hist.append(h('div', { class: 'card' }, emptyState({ icon: 'import', title: t('imp.no_history') }))); return; }
    const g = h('div', { class: 'group' });
    for (const r of items) {
      const s = r.summary || {};
      g.append(h('a', { class: 'lrow', href: `#/imports/${r.id}` },
        h('div', { class: 'body' }, h('div', { class: 'title' }, r.filename || r.batch_id),
          h('div', { class: 'sub' }, [r.batch_id, r.uploaded_by_name, fmtDateTime(r.created_at)].filter(Boolean).join(' · '))),
        h('div', { class: 'trail' }, h('span', { class: 'small nowrap' }, t('imp.mini', { c: fmtNumber(s.create || 0), u: fmtNumber(s.update || 0), e: fmtNumber(s.error || 0) })), statusBadge(r.status), icon('chevronRight', 'chev'))));
    }
    hist.append(g);
    stagger(g.children);
  }
}

export async function renderReport(ctx) {
  const id = ctx.params.id;
  let report = await api.get(`/api/imports/${encodeURIComponent(id)}`);
  const host = h('div', {});
  const root = page([host]);
  draw();
  return root;

  function draw() {
    ctx.setTitle(report.filename || report.batch_id || t('imp.report'), { back: { href: '#/imports', label: t('nav.imports') } });
    clear(host);
    host.append(reportView(report, { onChange: (r) => { report = r; draw(); } }));
  }
}

// 報告本體（上傳失敗時也用同一個畫面）
function reportView(report, { onChange }) {
  const s = report.summary || {};
  const total = s.total ?? report.record_count ?? 0;
  const actions = [];
  if (report.can_commit) {
    const b = h('button', { type: 'button', class: 'btn btn-primary' }, icon('check'), t('imp.commit'));
    b.addEventListener('click', () => commit(b));
    actions.push(b);
  }
  if (report.can_revert) {
    const b = h('button', { type: 'button', class: 'btn btn-tinted-red' }, icon('undo'), t('imp.revert_n', { n: fmtNumber(report.revertable_count || 0) }));
    b.addEventListener('click', () => revert(b));
    actions.push(b);
  }
  const dl = h('button', { type: 'button', class: 'btn' }, icon('download'), t('imp.download'));
  dl.addEventListener('click', () => downloadText(`${report.batch_id || 'import'}-report.json`, JSON.stringify(report, null, 2)));
  actions.push(dl);

  const progressBox = h('div', {});
  const out = h('div', {},
    h('div', { class: 'page-head' }, h('div', { class: 'titles' },
      h('h1', { class: 'page-title', style: { wordBreak: 'break-all' } }, report.filename || report.batch_id || t('imp.report')),
      h('div', { class: 'page-sub row-flex wrap' }, statusBadge(report.status), h('span', {}, t('imp.mode_x', { mode: tc('imode.', report.mode) })), report.batch_id ? h('span', { class: 'mono' }, report.batch_id) : null)),
    h('div', { class: 'page-actions' }, actions)),
    progressBox);

  if (report.status === 'rejected') {
    out.append(h('div', { class: 'banner danger', style: { marginBottom: '14px' } }, icon('xCircle'), h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, t('imp.rejected_title')), h('div', { class: 'b-text' }, t('imp.rejected_text')))));
  } else if (report.status === 'previewed') {
    out.append(h('div', { class: 'banner', style: { marginBottom: '14px' } }, icon('info'), h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, t('imp.preview_title')), h('div', { class: 'b-text' }, t('imp.preview_text')))));
  }

  // 數字
  const sums = h('div', { class: 'sumgrid' }, SUM_KEYS.map((k) => h('div', { class: ['sum', `c-${SUM_COLOR[k]}`] }, h('b', {}, fmtNumber(s[k] || 0)), h('span', {}, tc('isum.', k)))));
  const stack = h('div', { class: 'stackbar', role: 'img', 'aria-label': t('imp.summary') }, SUM_KEYS.map((k) => h('i', { class: `c-${SUM_COLOR[k]}`, style: { flexGrow: String(s[k] || 0) } })));
  out.append(h('div', { class: 'section' }, sectionHead(t('imp.summary'), { note: t('imp.total_n', { n: fmtNumber(total) }) }), sums, total ? stack : null));

  // 批次資訊
  out.append(h('div', { class: 'section' }, sectionHead(t('imp.batch')), h('div', { class: 'group' }, kv([
    [t('imp.collector'), [report.collector, report.collector_version].filter(Boolean).join(' ') || '—'],
    [t('imp.campaign'), report.campaign || '—'],
    [t('imp.record_count'), fmtNumber(report.record_count ?? total)],
    [t('imp.generated_at'), fmtDateTime(report.generated_at)],
    [t('imp.uploaded'), [report.uploaded_by_name, fmtDateTime(report.created_at)].filter(Boolean).join(' · ')],
  ]))));

  // 整批的問題
  const bi = report.batch_issues || [];
  if (bi.length) {
    out.append(h('div', { class: 'section' }, sectionHead(t('imp.batch_issues')), h('div', { class: 'group' }, bi.map((x) => h('div', { class: 'lrow' },
      h('span', { class: 'code err' }, x.code), h('div', { class: 'body issue-msg' }, h('div', {}, codeMeaning(x.code)), extraMessage(x) ? h('div', { class: 'm2' }, x.message) : null))))));
  }

  // 每一筆的問題
  out.append(issuesSection(report.issues || []));
  return out;

  async function commit(btn) {
    const ok = await confirmSheet({ title: t('imp.commit_title'), message: t('imp.commit_text', { n: fmtNumber((s.create || 0) + (s.update || 0)) }), confirmLabel: t('imp.commit'), anchor: btn });
    if (!ok) return;
    busy(btn, true);
    const bar = h('i', {});
    const label = h('span', { class: 'small muted' }, t('imp.committing', { done: 0, total: fmtNumber(total) }));
    clear(progressBox);
    progressBox.append(h('div', { class: 'card pad', style: { marginBottom: '14px' } }, h('div', { class: 'row-flex', style: { marginBottom: '8px' } }, h('b', {}, t('imp.committing_title')), h('span', { class: 'spacer' }), label), h('div', { class: 'progress' }, bar)));
    let processed = 0;
    try {
      for (let guard = 0; guard < 10000; guard++) {
        const r = await api.post(`/api/imports/${report.id}/commit`);
        processed = ASSUME.commitProcessedIsCumulative ? (r.processed || 0) : processed + (r.processed || 0);
        bar.style.transform = `scaleX(${total ? Math.min(1, processed / total) : 1})`;
        label.textContent = t('imp.committing', { done: fmtNumber(processed), total: fmtNumber(total) });
        if (r.done) {
          toast(t('imp.committed_toast'), 'success');
          setTimeout(() => onChange(r.report), 350);
          return;
        }
      }
    } catch (err) {
      busy(btn, false);
      toast(errMsg(err), 'error');
      label.textContent = t('imp.commit_stopped', { done: fmtNumber(processed) });
    }
  }

  async function revert(btn) {
    const ok = await confirmSheet({ title: t('imp.revert_title'), message: t('imp.revert_text', { n: fmtNumber(report.revertable_count || 0) }), confirmLabel: t('imp.revert'), destructive: true, anchor: btn });
    if (!ok) return;
    busy(btn, true);
    try {
      const r = await api.post(`/api/imports/${report.id}/revert`);
      toast(t('imp.reverted_toast'), 'success');
      onChange(r);
    } catch (err) {
      busy(btn, false);
      toast(err instanceof ApiError ? errMsg(err) : String(err), 'error');
    }
  }
}

function issuesSection(issues) {
  let level = 'all';
  let code = '';
  let shown = 100;
  const box = h('div', {});
  const errN = issues.filter((x) => x.level === 'error').length;
  const warnN = issues.length - errN;
  const codes = [...new Set(issues.map((x) => x.code))].sort();
  const codeSel = h('select', { class: 'select', style: { width: 'auto', minWidth: '180px' }, 'aria-label': t('imp.code') },
    h('option', { value: '' }, t('imp.all_codes')), codes.map((c) => h('option', { value: c }, `${c}　${codeMeaning(c)}`)));
  codeSel.addEventListener('change', () => { code = codeSel.value; shown = 100; draw(); });
  const seg = segmented([{ value: 'all', label: t('imp.all_n', { n: issues.length }) }, { value: 'error', label: t('imp.err_n', { n: errN }) }, { value: 'warning', label: t('imp.warn_n', { n: warnN }) }], level, (v) => { level = v; shown = 100; draw(); });
  const list = h('div', {});
  const sec = h('div', { class: 'section' }, sectionHead(t('imp.issues')), issues.length ? h('div', { class: 'toolbar' }, seg, codeSel) : null, list);
  box.append(sec);
  draw();
  return box;

  function draw() {
    clear(list);
    if (!issues.length) { list.append(h('div', { class: 'card' }, emptyState({ icon: 'checkCircle', title: t('imp.no_issues') }))); return; }
    const rows = issues.filter((x) => (level === 'all' || x.level === level) && (!code || x.code === code));
    const tbody = h('tbody', {}, rows.slice(0, shown).map((x) => h('tr', {},
      h('td', { class: 'num nowrap' }, x.row ?? '—'),
      h('td', { class: 'mono nowrap' }, x.record_key || '—'),
      h('td', { class: 'code-cell' }, h('span', { class: ['code', x.level === 'error' ? 'err' : 'warn'] }, x.code)),
      h('td', {}, h('div', { class: 'issue-msg' }, h('div', {}, codeMeaning(x.code)), extraMessage(x) ? h('div', { class: 'm2' }, x.message) : null)),
      h('td', { class: 'mono tiny muted' }, x.pointer || ''))));
    list.append(h('div', { class: 'table-wrap' }, h('table', { class: 'table issue-table' },
      h('thead', {}, h('tr', {}, h('th', {}, t('imp.row')), h('th', {}, t('imp.record_key')), h('th', {}, t('imp.code')), h('th', {}, t('imp.message')), h('th', {}, t('imp.pointer')))), tbody)));
    if (rows.length > shown) list.append(h('div', { class: 'more-row' }, h('button', { type: 'button', class: 'btn', onclick: () => { shown += 200; draw(); } }, t('imp.more_n', { n: rows.length - shown }))));
  }
}

export function codeMeaning(code) {
  return has(`icode.${code}`) ? t(`icode.${code}`) : '';
}

// 後端的說明和字典的意思一字不差時，就不用再寫第二行
function extraMessage(x) {
  if (!x.message) return false;
  const norm = (v) => String(v || '').replace(/\s+/g, '').replace(/[。.]$/, '');
  return norm(x.message) !== norm(codeMeaning(x.code));
}

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${fmtNumber(n / 1024, { digits: 1 })} KB`;
  return `${fmtNumber(n / 1024 / 1024, { digits: 1 })} MB`;
}

