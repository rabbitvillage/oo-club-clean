// 首頁：今天要做的事（數字卡片）、三份清單、曾到達漏斗、寄送狀態、提醒橫幅
import { h, icon, clear, segmented, countUp, stagger, formSheet, toast, rel, anySheetOpen } from '../ui.js';
import { t, tc, fmtToday, fmtNumber, fmtPercent, fmtRelative } from '../i18n.js';
import { api, qs } from '../api.js';
import { store, isAdmin, loadMe } from '../state.js';
import { ACTIVE_STAGES, ENDED_STAGES, STAGE_COLOR, personRow, quickTransition } from '../domain.js';
import { ASSUME } from '../assumptions.js';
import { page, pageHead, sectionHead } from './common.js';
import { refreshBadges } from '../app.js';

const TILES = [
  { key: 'follow_up_due', icon: 'clock', c: 'blue', href: '#/workbench?mode=follow_up' },
  { key: 'new_replies', icon: 'reply', c: 'green', scroll: 'new_replies' },
  { key: 'overdue', icon: 'alert', c: 'red', href: `#/creators?overdue=1&owner=${ASSUME.todoOwner}` },
  { key: 'drafts', icon: 'pencil', c: 'indigo', href: ASSUME.draftsHref },
  { key: 'no_response_suggest', icon: 'hand', c: 'orange', scroll: 'no_response' },
  { key: 'duplicates', icon: 'copy', c: 'purple', href: '#/creators?dup=1' },
  { key: 'review_match', icon: 'eye', c: 'teal', href: `#/creators?${ASSUME.reviewMatchQuery}` },
  { key: 'unmatched_mail', icon: 'tray', c: 'pink', href: '#/inbox', admin: true },
  { key: 'lift_requests', icon: 'nosign', c: 'red', href: '#/dnc?tab=lifts', admin: true },
  { key: 'notices', icon: 'bell', c: 'orange', href: '#/notices', admin: true },
];

// 首頁資料記在這頁的記憶體裡：切到別頁再回來，先用記住的馬上畫出來，背景再抓一次，有變才安靜地重畫
// （2026-12-03：正式站首頁資料要等 2.5 秒，每次回首頁都卡著）。按使用者分開記；登出時清掉（app.js）
const MEMO_MAX_AGE = 10 * 60e3;
const MEMO_KEEP = 4;
const memo = new Map(); // `${使用者編號}|${網址}` → { data, at }
const inflight = new Map(); // 同一個網址正在抓的，一起等同一次回應

function memoKey(url) {
  return store.me && store.me.user ? `${store.me.user.id}|${url}` : null;
}

function put(k, data) {
  if (!k || !data) return;
  memo.delete(k);
  memo.set(k, { data, at: Date.now() });
  while (memo.size > MEMO_KEEP) memo.delete(memo.keys().next().value);
}

function recalled(url) {
  const k = memoKey(url);
  const m = k && memo.get(k);
  if (!m) return null;
  if (Date.now() - m.at > MEMO_MAX_AGE) { memo.delete(k); return null; }
  return m.data;
}

// 抓首頁資料並記住；maxAge 毫秒內記過的就直接用（側邊欄數字用，app.js）
export function loadHome(url, { maxAge = 0 } = {}) {
  const k = memoKey(url);
  const m = k && memo.get(k);
  if (m && Date.now() - m.at <= maxAge) return Promise.resolve(m.data);
  if (k && inflight.has(k)) return inflight.get(k);
  const p = api.get(url).then((d) => { put(k, d); return d; });
  if (k) {
    inflight.set(k, p);
    const done = () => { if (inflight.get(k) === p) inflight.delete(k); };
    p.then(done, done);
  }
  return p;
}

export function forgetHome() {
  memo.clear();
  inflight.clear();
}

function greeting(name) {
  const hr = new Date().getHours();
  const k = hr >= 5 && hr < 11 ? 'home.morning' : hr >= 11 && hr < 18 ? 'home.afternoon' : 'home.evening';
  return t(k, { name });
}

export async function render(ctx) {
  ctx.setTitle(t('nav.home'));
  const funnelQ = { owner: ctx.query.owner || '', source: ctx.query.source || '' };
  const homeUrl = () => `/api/home${qs(funnelQ)}`;
  const firstUrl = homeUrl();
  const cached = recalled(firstUrl);
  let data = cached || await loadHome(firstUrl);
  const admin = isAdmin();
  const me = store.me;
  const root = page([]);
  let funnelMode = 'reached';
  let calm = false; // 背景更新後的重畫：數字和長條直接到位，不再跑一次進場動畫

  draw();
  if (cached) refresh(firstUrl);
  return root;

  async function refresh(url) {
    let fresh;
    try { fresh = await loadHome(url); } catch { return; } // 抓不到就留著記住的
    // 已經離開、切了篩選、或正開著表單：不動畫面（下次回來會用剛抓到的）
    if (!ctx.alive() || url !== homeUrl() || anySheetOpen()) return;
    if (JSON.stringify(fresh) === JSON.stringify(data)) return;
    data = fresh;
    draw({ quiet: true });
  }

  function draw({ quiet = false } = {}) {
    calm = quiet;
    clear(root);
    const td = data.todo || {};
    const sending = data.sending || {};
    // 原生 append 會把 null 寫成「null」字樣：沒有橫幅時要先濾掉
    root.append(...[
      pageHead(greeting(me.user.display_name), { sub: fmtToday() }),
      banners(td, sending),
      h('div', { class: 'section' }, sectionHead(t('home.todo')), tiles(td)),
      lists(),
      h('div', { class: 'section' }, sectionHead(t('home.funnel'), { note: t('home.funnel_note') }), funnelCard()),
      h('div', { class: 'section' }, sectionHead(t('home.sending')), sendingCard(sending)),
    ].filter(Boolean));
    if (!quiet) stagger(root.querySelectorAll('.tile'));
    calm = false;
  }

  function banners(td, sending) {
    const out = h('div', { class: 'stack', style: { marginBottom: '6px' } });
    if (sending.paused) {
      const actions = admin ? h('button', { type: 'button', class: 'btn btn-sm', onclick: (e) => resumeSending(e.currentTarget) }, icon('play'), t('sending.resume')) : null;
      out.append(h('div', { class: 'banner danger', role: 'status' }, icon('pause'),
        h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, t('home.paused_title')),
          h('div', { class: 'b-text' }, sending.paused_reason ? t('home.paused_reason', { reason: sending.paused_reason }) : t('home.paused_text'), sending.paused_at ? ` · ${fmtRelative(sending.paused_at)}` : '')),
        actions));
    }
    if (sending.sender_ready === false) {
      out.append(h('div', { class: 'banner warn' }, icon('envelope'),
        h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, t('home.sender_title')), h('div', { class: 'b-text' }, admin ? t('home.sender_text_admin') : t('home.sender_text'))),
        admin ? h('a', { class: 'btn btn-sm', href: '#/settings' }, t('home.go_settings')) : null));
    }
    if (admin && (td.backup_age_days === null || td.backup_age_days > 8)) {
      out.append(h('div', { class: 'banner warn' }, icon('download'),
        h('div', { class: 'b-body' }, h('div', { class: 'b-title' }, t('home.backup_title')),
          h('div', { class: 'b-text' }, td.backup_age_days === null ? t('home.backup_never') : t('home.backup_old', { n: td.backup_age_days })))));
    }
    return out.childElementCount ? out : null;
  }

  function tiles(td) {
    const grid = h('div', { class: 'tiles' });
    for (const tl of TILES) {
      if (tl.admin && !admin) continue;
      const n = Number(td[tl.key] || 0);
      const num = h('span', { class: 't-num' }, '0');
      const el = h(tl.href ? 'a' : 'button', {
        class: ['tile', `c-${tl.c}`, n ? null : 'zero'], href: tl.href, type: tl.href ? undefined : 'button',
        'aria-label': `${t(`home.t.${tl.key}`)} ${n}`,
      }, h('span', { class: 't-icon' }, icon(tl.icon)), num, h('span', { class: 't-label' }, t(`home.t.${tl.key}`)));
      if (tl.scroll) el.addEventListener('click', () => {
        const target = root.querySelector(`[data-list="${tl.scroll}"]`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      if (calm) num.textContent = String(n);
      else countUp(num, n);
      grid.append(el);
    }
    return grid;
  }

  function lists() {
    const L = data.lists || {};
    // 用片段而不是 div 包起來：包一層的話第一段會被當成「第一個 .section」，上面的間距就不見了
    const box = document.createDocumentFragment();
    const defs = [
      { key: 'follow_up', title: t('home.l.follow_up'), more: '#/workbench?mode=follow_up', trail: (c) => (c.next_follow_up_at ? rel(c.next_follow_up_at, c.next_follow_up_at < Date.now() ? 'late' : '') : null) },
      { key: 'new_replies', title: t('home.l.new_replies'), more: '#/creators?stage=replied&sort=-updated_at', trail: (c) => (c.latest_reply_class ? h('span', { class: `badge c-${replyColor(c.latest_reply_class)}` }, tc('reply.', c.latest_reply_class)) : rel(c.last_reply_at)) },
      { key: 'no_response', title: t('home.l.no_response'), note: t('home.l.no_response_note'), more: '#/creators?stage=contacted&sort=next_follow_up_at', action: true },
    ];
    for (const d of defs) {
      const items = L[d.key] || [];
      const sec = h('div', { class: 'section', dataset: { list: d.key } }, sectionHead(d.title, { note: d.note, action: items.length ? h('a', { href: d.more }, t('common.see_all')) : null }));
      if (!items.length) {
        sec.append(h('div', { class: 'group' }, h('div', { class: 'lrow' }, h('div', { class: 'body' }, h('div', { class: 'sub' }, t(`home.l.empty_${d.key}`))))));
      } else {
        const g = h('div', { class: 'group' });
        for (const c of items.slice(0, 8)) {
          if (d.action) {
            const btn = h('button', { type: 'button', class: 'btn btn-sm btn-tinted-red' }, t('home.decline_no_response'));
            btn.addEventListener('click', async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const r = await quickTransition(c, 'declined', { anchor: btn, defaults: { reason_code: 'no_response' } });
              if (r) reload();
            });
            g.append(personRow(c, { href: `#/creators/${c.id}`, trail: btn }));
          } else {
            g.append(personRow(c, { href: `#/creators/${c.id}`, trail: d.trail(c) }));
          }
        }
        sec.append(g);
      }
      box.append(sec);
    }
    return box;
  }

  function funnelCard() {
    const f = data.funnel || {};
    const card = h('div', { class: 'card' });
    const body = h('div', { class: 'funnel' });
    const modeSeg = segmented([{ value: 'reached', label: t('home.f.reached') }, { value: 'current', label: t('home.f.current') }], funnelMode, (v) => { funnelMode = v; fill(); }, { label: t('home.funnel') });
    const ownerSeg = segmented([{ value: '', label: t('home.f.all') }, { value: 'me', label: t('home.f.mine') }], funnelQ.owner, async (v) => {
      funnelQ.owner = v;
      try { data = await loadHome(homeUrl()); fill(); } catch { /* 留著舊的 */ }
    }, { label: t('common.owner') });
    const head = h('div', { class: 'row-flex wrap', style: { padding: '14px 18px 0' } }, modeSeg, h('span', { class: 'spacer' }), ownerSeg);
    const ended = h('div', { class: 'row-flex wrap', style: { padding: '0 18px 16px', gap: '6px' } });
    card.append(head, body, ended);
    fill();
    return card;

    function fill() {
      const ff = data.funnel || f;
      const src = (funnelMode === 'reached' ? ff.reached : ff.current) || {};
      const max = Math.max(1, ...ACTIVE_STAGES.map((s) => src[s] || 0));
      const base = src.pending || 0;
      clear(body);
      for (const s of ACTIVE_STAGES) {
        const n = src[s] || 0;
        const bar = h('i', { style: { transform: calm ? `scaleX(${n / max})` : 'scaleX(0)' } });
        body.append(h('div', { class: ['funnel-row', `c-${STAGE_COLOR[s]}`] },
          h('span', {}, tc('stage.', s)),
          h('div', { class: 'funnel-bar' }, bar),
          h('div', { class: 'funnel-num' }, h('b', {}, fmtNumber(n)), funnelMode === 'reached' && s !== 'pending' && base ? h('span', {}, fmtPercent(n / base)) : null)));
        if (!calm) requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = `scaleX(${n / max})`; }));
      }
      clear(ended);
      ended.append(h('span', { class: 'small muted', style: { marginRight: '4px' } }, t('home.f.ended')));
      const e = ff.ended || {};
      for (const s of ENDED_STAGES) ended.append(h('span', { class: ['badge', `c-${STAGE_COLOR[s]}`] }, h('span', { class: 'dot' }), tc('stage.', s), ' ', fmtNumber(e[s] || 0)));
    }
  }

  function sendingCard(s) {
    const meter = (n, cap, c) => {
      const to = `scaleX(${cap ? Math.min(1, n / cap) : 0})`;
      const i = h('i', { style: { transform: calm ? to : 'scaleX(0)' } });
      if (!calm) requestAnimationFrame(() => requestAnimationFrame(() => { i.style.transform = to; }));
      return h('div', { class: ['meter', c] }, i);
    };
    const near = (n, cap) => (cap && n / cap >= 0.85 ? 'c-orange' : 'c-blue');
    const status = s.paused
      ? h('div', { class: 'row-flex', style: { color: 'var(--red)', fontWeight: 600 } }, icon('pause'), t('sending.paused'))
      : h('div', { class: 'row-flex', style: { color: 'var(--green)', fontWeight: 600 } }, icon('checkCircle'), t('sending.running'));
    const actions = admin ? h('div', { class: 'row-flex wrap', style: { marginTop: '14px' } },
      s.paused
        ? h('button', { type: 'button', class: 'btn', onclick: (e) => resumeSending(e.currentTarget) }, icon('play'), t('sending.resume'))
        : h('button', { type: 'button', class: 'btn btn-tinted-red', onclick: (e) => pauseSending(e.currentTarget) }, icon('pause'), t('sending.pause')),
      h('a', { class: 'btn btn-plain', href: '#/settings' }, icon('gear'), t('nav.settings'))) : null;
    return h('div', { class: 'card pad' },
      h('div', { class: 'row-flex wrap', style: { marginBottom: '14px' } }, status, h('span', { class: 'spacer' }),
        h('span', { class: 'small muted' }, s.sender_ready ? t('sending.sender_ok') : t('sending.sender_missing'))),
      h('div', { class: 'send-stat' },
        h('div', {}, h('div', { class: 'small muted' }, t('sending.today_me')), h('div', { class: 'num' }, fmtNumber(s.today_me || 0), h('small', {}, ` / ${fmtNumber(s.cap_me || 0)}`)), meter(s.today_me || 0, s.cap_me, near(s.today_me, s.cap_me))),
        h('div', {}, h('div', { class: 'small muted' }, t('sending.today_team')), h('div', { class: 'num' }, fmtNumber(s.today_team || 0), h('small', {}, ` / ${fmtNumber(s.cap_team || 0)}`)), meter(s.today_team || 0, s.cap_team, near(s.today_team, s.cap_team)))),
      h('p', { class: 'small muted', style: { marginTop: '12px' } }, t('sending.cap_note')),
      actions);
  }

  async function pauseSending(anchor) {
    const r = await formSheet({
      title: t('sending.pause_title'), anchor, destructive: true, submitLabel: t('sending.pause'),
      intro: t('sending.pause_intro'),
      fields: [{ name: 'reason', type: 'textarea', label: t('common.reason'), required: true, rows: 3 }],
      onSubmit: (v) => api.post('/api/sending/pause', { reason: v.reason }),
    });
    if (r) { toast(t('sending.paused_ok'), 'success'); reload(); }
  }

  async function resumeSending(anchor) {
    const r = await formSheet({
      title: t('sending.resume_title'), anchor, submitLabel: t('sending.resume'),
      intro: t('sending.resume_intro'),
      fields: [{ name: 'note', type: 'textarea', label: t('common.note'), required: true, rows: 3 }],
      onSubmit: (v) => api.post('/api/sending/resume', { note: v.note }),
    });
    if (r) { toast(t('sending.resumed_ok'), 'success'); reload(); }
  }

  async function reload() {
    try {
      data = await loadHome(homeUrl());
      loadMe().catch(() => {});
      refreshBadges(true);
      if (ctx.alive()) draw();
    } catch { /* 下次再說 */ }
  }
}

function replyColor(cls) {
  return { interested: 'green', question: 'blue', not_now: 'orange', refuse: 'red', complaint: 'red' }[cls] || 'gray';
}

