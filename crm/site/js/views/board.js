// 看板：六個進行中的欄＋收起來的「已結束」。拖卡片換狀態：
// 拿起來時先問後端這個人能去哪裡（GET transitions），不能放的欄變暗並寫原因；放下後需要原因的跳表單，再送出
import { h, icon, clear, toast, errMsg, menu, isPhone, reducedMotion, avatar, rel } from '../ui.js';
import { t, tc, fmtNumber } from '../i18n.js';
import { api, qs } from '../api.js';
import { setQuery } from '../router.js';
import { team, tags as loadTags } from '../state.js';
import {
  ACTIVE_STAGES, ENDED_STAGES, STAGE_COLOR, CH_ICON, creatorName, handleLine, creatorAvatar, tierBadge, flags,
  blockedText, runTransition, transitionError, fetchTransitions, markMinor,
} from '../domain.js';
import { page, pageHead } from './common.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.board'));
  const f = { owner: ctx.query.owner || '', tier: ctx.query.tier || '', tag: ctx.query.tag || '' };
  let data = await api.get(`/api/board${qs(f)}`);
  let people = [];
  let tagList = [];
  try { [people, tagList] = await Promise.all([team(), loadTags()]); } catch { /* 篩選少幾個選項而已 */ }

  const cols = new Map();
  const board = h('div', { class: 'board', role: 'list' });
  const sub = h('span', {});
  const toolbar = h('div', { class: 'toolbar' });
  let endedOpen = ctx.query.ended || '';
  const root = page([
    pageHead(t('nav.board'), { sub, actions: h('button', { type: 'button', class: 'btn', onclick: () => load(true) }, icon('refresh'), h('span', { class: 'lbl-wide' }, t('common.refresh'))) }),
    toolbar,
    h('p', { class: 'small muted', style: { margin: '-4px 0 10px' } }, isPhone() ? t('board.hint_touch') : t('board.hint')),
    h('div', { class: 'board-wrap' }, board),
  ], { wide: true });

  // 拖曳中的狀態：{ el, c, x0, y0, offX, offY, w, type, started, ghost, trs(Map), trsP(Promise), over, raf, x, y }
  let drag = null;
  let suppressClick = false;

  ingest(data);
  drawToolbar();
  drawBoard();
  ctx.onCleanup(() => endDrag(true));
  return root;

  function ingest(d) {
    cols.clear();
    for (const c of d.columns || []) cols.set(c.stage, { ...c, items: [...(c.items || [])] });
    for (const s of [...ACTIVE_STAGES, ...ENDED_STAGES]) if (!cols.has(s)) cols.set(s, { stage: s, count: 0, items: [], next_cursor: null });
    const active = ACTIVE_STAGES.reduce((n, s) => n + (cols.get(s).count || 0), 0);
    sub.textContent = t('board.sub', { n: fmtNumber(active) });
  }

  async function load(spin) {
    try {
      data = await api.get(`/api/board${qs(f)}`);
      if (!ctx.alive()) return;
      ingest(data);
      drawBoard();
      if (spin) toast(t('common.refreshed'));
    } catch (err) { toast(errMsg(err), 'error'); }
  }

  // ===== 篩選 =====
  function drawToolbar() {
    clear(toolbar);
    const ownerLabel = f.owner === 'me' ? t('filter.mine') : f.owner === 'none' ? t('filter.unassigned') : f.owner ? (people.find((p) => String(p.id) === f.owner) || {}).display_name || f.owner : t('common.owner');
    const tagLabel = f.tag ? (tagList.find((x) => String(x.id) === f.tag) || {}).name || f.tag : t('common.tag');
    const set = (k, v) => { f[k] = v; setQuery({ ...f, ended: endedOpen }); drawToolbar(); load(); };
    toolbar.append(...[
      fbtn('person', ownerLabel, !!f.owner, (b) => menu(b, [
        { label: t('filter.all_people'), onClick: () => set('owner', '') },
        { label: t('filter.mine'), onClick: () => set('owner', 'me') },
        { label: t('filter.unassigned'), onClick: () => set('owner', 'none') },
        people.length ? { sep: true } : null,
        ...people.map((p) => ({ label: p.display_name, hint: t(`role.${p.role}`), onClick: () => set('owner', String(p.id)) })),
      ])),
      fbtn('flag', f.tier ? t('board.tier_x', { tier: f.tier }) : t('creator.tier'), !!f.tier, (b) => menu(b, [
        { label: t('filter.all_tiers'), onClick: () => set('tier', '') },
        ...['A', 'B', 'C'].map((x) => ({ label: t('board.tier_x', { tier: x }), onClick: () => set('tier', x) })),
      ])),
      fbtn('tag', tagLabel, !!f.tag, (b) => menu(b, [
        { label: t('filter.all_tags'), onClick: () => set('tag', '') },
        ...tagList.map((x) => ({ label: x.name, hint: fmtNumber(x.count || 0), onClick: () => set('tag', String(x.id)) })),
      ])),
      f.owner || f.tier || f.tag ? h('button', { type: 'button', class: 'link-btn small', onclick: () => { f.owner = ''; f.tier = ''; f.tag = ''; setQuery({ ended: endedOpen }); drawToolbar(); load(); } }, t('filter.clear')) : null,
    ].filter(Boolean));
  }

  function fbtn(ic, label, on, open) {
    const b = h('button', { type: 'button', class: ['filter-btn', on ? 'on' : null], 'aria-haspopup': 'menu' }, icon(ic), label, icon('chevronDown'));
    b.addEventListener('click', () => open(b));
    return b;
  }

  // ===== 欄與卡片 =====
  function drawBoard() {
    const sx = board.scrollLeft;
    clear(board);
    for (const s of ACTIVE_STAGES) board.append(column(s));
    board.append(endedColumn());
    board.scrollLeft = sx;
  }

  function column(stage) {
    const c = cols.get(stage);
    const list = h('div', { class: 'col-list' });
    fillList(list, c);
    return h('section', { class: 'col', dataset: { stage }, 'aria-label': tc('stage.', stage), role: 'listitem' },
      h('header', { class: 'col-head' }, h('span', { class: ['dotc', `c-${STAGE_COLOR[stage]}`] }), tc('stage.', stage), h('span', { class: 'count' }, fmtNumber(c.count || 0))),
      h('div', { class: 'reason', role: 'note' }),
      list);
  }

  function fillList(list, c) {
    clear(list);
    if (!c.items.length) list.append(h('div', { class: 'col-empty' }, t('board.empty')));
    for (const it of c.items) list.append(card(it));
    if (c.next_cursor) {
      const more = h('button', { type: 'button', class: 'btn btn-sm btn-plain' }, t('common.load_more'));
      more.addEventListener('click', async () => {
        more.classList.add('busy');
        try {
          const r = await api.get(`/api/board/${c.stage}${qs({ ...f, cursor: c.next_cursor })}`);
          c.items.push(...(r.items || []));
          c.next_cursor = r.next_cursor || null;
          fillList(list, c);
        } catch (err) { toast(errMsg(err), 'error'); more.classList.remove('busy'); }
      });
      list.append(h('div', { class: 'col-more' }, more));
    }
  }

  function endedColumn() {
    const total = ENDED_STAGES.reduce((n, s) => n + (cols.get(s).count || 0), 0);
    const zones = h('div', { class: 'ended-zones' });
    for (const s of ENDED_STAGES) {
      const z = h('button', { type: 'button', class: 'ended-zone', dataset: { stage: s }, 'aria-pressed': String(endedOpen === s) },
        h('span', { class: ['dotc', `c-${STAGE_COLOR[s]}`] }), tc('stage.', s), h('span', { class: 'count' }, fmtNumber(cols.get(s).count || 0)),
        h('span', { class: 'zreason', role: 'note' }));
      if (endedOpen === s) z.style.boxShadow = 'inset 0 0 0 2px var(--accent)';
      z.addEventListener('click', () => {
        if (drag) return;
        endedOpen = endedOpen === s ? '' : s;
        setQuery({ ...f, ended: endedOpen });
        const old = board.querySelector('.col.ended');
        old.replaceWith(endedColumn());
      });
      zones.append(z);
    }
    const col = h('section', { class: ['col', 'ended', endedOpen ? 'expanded' : null], 'aria-label': t('board.ended') },
      h('header', { class: 'col-head' }, icon('tray'), t('board.ended'), h('span', { class: 'count' }, fmtNumber(total))),
      h('p', { class: 'tiny muted', style: { padding: '0 14px 6px' } }, endedOpen ? t('board.ended_hint_open') : t('board.ended_hint')),
      zones);
    if (endedOpen) {
      const list = h('div', { class: 'col-list' });
      fillList(list, cols.get(endedOpen));
      col.append(list);
    }
    return col;
  }

  function card(c) {
    const ownerEl = c.owner ? h('span', { class: 'owner' }, avatar(c.owner.display_name, c.owner.id, 'xs'), c.owner.display_name) : h('span', { class: 'owner dim' }, t('common.unassigned'));
    const late = c.next_follow_up_at && c.next_follow_up_at < Date.now() && !ENDED_STAGES.includes(c.stage);
    const el = h('a', { class: 'bcard', href: `#/creators/${c.id}`, draggable: 'false', dataset: { id: c.id }, 'aria-roledescription': t('board.card_role') },
      h('div', { class: 'top' }, creatorAvatar(c, 'sm'), h('div', { class: 'grow' }, h('div', { class: 'nm' }, creatorName(c)), h('div', { class: 'hd' }, handleLine(c))), tierBadge(c.tier)),
      h('div', { class: 'meta' }, ownerEl,
        (c.channel_types || []).slice(0, 3).map((x) => h('span', { title: tc('ch.', x) }, icon(CH_ICON[x] || 'link'))),
        late ? h('span', { class: 'late' }, icon('clock'), rel(c.next_follow_up_at)) : null,
        flags(c)));
    el.addEventListener('pointerdown', (e) => pointerDown(e, el, c));
    el.addEventListener('click', (e) => { if (suppressClick) { e.preventDefault(); suppressClick = false; } });
    el.addEventListener('dragstart', (e) => e.preventDefault());
    el.addEventListener('contextmenu', (e) => { if (drag) e.preventDefault(); });
    return el;
  }

  // ===== 拖曳 =====

  function pointerDown(e, el, c) {
    if (drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const r = el.getBoundingClientRect();
    drag = { el, c, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, offX: e.clientX - r.left, offY: e.clientY - r.top, w: r.width, type: e.pointerType, started: false };
    if (e.pointerType !== 'mouse') drag.timer = setTimeout(() => { if (drag && !drag.started) begin(); }, 380);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  }

  function onMove(e) {
    if (!drag) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (!drag.started) {
      if (drag.type === 'mouse') { if (dist > 6) begin(); }
      else if (dist > 10) endDrag(true); // 手指在捲動，不是要拖
      return;
    }
    e.preventDefault();
    place();
  }

  function onUp() {
    if (!drag) return;
    if (!drag.started) { endDrag(true); return; }
    drop();
  }
  function onCancel() { if (drag && drag.started) settleBack(); else endDrag(true); }
  function onKey(e) { if (e.key === 'Escape' && drag && drag.started) { e.preventDefault(); settleBack(); } }
  // 寫成函式宣告：這個區塊在 return root 之後，const 永遠不會被初始化
  function blockTouch(e) { if (drag && drag.started && e.cancelable) e.preventDefault(); }

  function begin() {
    clearTimeout(drag.timer);
    drag.started = true;
    const g = drag.el.cloneNode(true);
    g.classList.add('ghost');
    g.removeAttribute('href');
    g.style.width = `${drag.w}px`;
    document.body.append(g);
    drag.ghost = g;
    place();
    drag.el.classList.add('origin');
    board.classList.add('dragging');
    document.addEventListener('touchmove', blockTouch, { passive: false });
    targets().forEach((tg) => tg.classList.add(tg.dataset.stage === drag.c.stage ? 'drop-self' : 'loading'));
    const me = drag;
    me.trsP = fetchTransitions(me.c.id).then((items) => {
      me.trs = new Map(items.map((x) => [x.to, x]));
      if (drag !== me) return;
      for (const tg of targets()) {
        const s = tg.dataset.stage;
        tg.classList.remove('loading');
        if (s === me.c.stage) continue;
        const tr = me.trs.get(s);
        const ok = tr && tr.allowed;
        tg.classList.add(ok ? 'drop-ok' : 'drop-no');
        const why = tg.querySelector('.reason, .zreason');
        if (why) why.textContent = ok ? '' : tr ? blockedText(tr) : t('blocked.edge_not_allowed');
      }
      hover();
    }).catch((err) => {
      if (drag === me) { toast(errMsg(err), 'error'); settleBack(); }
    });
    autoScroll();
  }

  function targets() {
    return [...board.querySelectorAll('.col[data-stage], .ended-zone[data-stage]')];
  }

  function place() {
    if (!drag || !drag.ghost) return;
    drag.ghost.style.transform = `translate3d(${drag.x - drag.offX}px, ${drag.y - drag.offY}px, 0) rotate(${reducedMotion() ? 0 : 1.6}deg) scale(1.03)`;
    hover();
  }

  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    return el ? el.closest('.ended-zone[data-stage], .col[data-stage]') : null;
  }

  function hover() {
    const tg = targetAt(drag.x, drag.y);
    if (tg === drag.over) return;
    if (drag.over) drag.over.classList.remove('hover');
    drag.over = tg;
    if (tg) tg.classList.add('hover');
  }

  // 拖到邊邊時自動捲動：左右捲看板，上下捲欄裡的清單
  function autoScroll() {
    const step = () => {
      if (!drag || !drag.started) return;
      const r = board.getBoundingClientRect();
      const edge = 64;
      let vx = 0;
      if (drag.x < r.left + edge) vx = -Math.ceil(((r.left + edge - drag.x) / edge) * 16);
      else if (drag.x > r.right - edge) vx = Math.ceil(((drag.x - (r.right - edge)) / edge) * 16);
      if (vx) board.scrollLeft += vx;
      const col = drag.over && drag.over.classList.contains('col') ? drag.over.querySelector('.col-list') : null;
      if (col) {
        const lr = col.getBoundingClientRect();
        if (drag.y < lr.top + 40) col.scrollTop -= 8;
        else if (drag.y > lr.bottom - 40) col.scrollTop += 8;
      }
      if (vx) hover();
      drag.raf = requestAnimationFrame(step);
    };
    drag.raf = requestAnimationFrame(step);
  }

  async function drop() {
    const me = drag;
    const tg = me.over;
    const to = tg && tg.dataset.stage;
    if (!to || to === me.c.stage) { settleBack(); return; }
    if (!me.trs) {
      try { await me.trsP; } catch { /* 上面處理了 */ }
      if (drag !== me) return;
    }
    const tr = me.trs && me.trs.get(to);
    if (!tr || !tr.allowed) {
      settleBack();
      if (tr && tr.blocked_code === 'use_minor_flow') {
        toast(blockedText(tr), 'warn');
        const detail = await api.get(`/api/creators/${me.c.id}`).catch(() => null);
        if (detail) { const r = await markMinor(detail); if (r) load(); }
      } else if (tr && tr.blocked_code === 'use_dnc_lift') {
        toast(blockedText(tr), 'warn');
      } else {
        toast(tr ? blockedText(tr) : t('blocked.edge_not_allowed'), 'warn');
      }
      return;
    }
    // 卡片先「掉進」那一欄，再問需要的欄位
    const into = tg.classList.contains('col') ? tg.querySelector('.col-list') || tg : tg;
    const rr = into.getBoundingClientRect();
    settleTo(rr.left + 10, rr.top + 4, true);
    const c = me.c;
    const from = c.stage;
    stopListening();
    drag = null;
    try {
      const r = await runTransition(c, tr, { anchor: tg });
      if (!r) { restoreOrigin(me); return; }
      move(c, from, to, r);
      toast(t('tr.done', { stage: tc('stage.', to) }), 'success');
    } catch (err) {
      restoreOrigin(me);
      transitionError(err, () => load());
    }
  }

  // 本地搬卡片：舊欄拿掉、新欄放最上面，數字跟著變，新卡片閃一下
  function move(c, from, to, detail) {
    const a = cols.get(from);
    const b = cols.get(to);
    const i = a.items.findIndex((x) => x.id === c.id);
    if (i >= 0) a.items.splice(i, 1);
    a.count = Math.max(0, (a.count || 0) - 1);
    const fresh = { ...c, ...pickSummary(detail), stage: to };
    b.items.unshift(fresh);
    b.count = (b.count || 0) + 1;
    ingest({ columns: [...cols.values()] });
    drawBoard();
    const el = board.querySelector(`.bcard[data-id="${c.id}"]`);
    if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); }
  }

  function settleTo(x, y, fade) {
    const g = drag && drag.ghost;
    if (!g) return;
    g.classList.add('settle');
    g.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${fade ? 0.94 : 1})`;
    if (fade) g.style.opacity = '0';
    const me = drag;
    me.ghost = null;
    setTimeout(() => g.remove(), 380);
    board.classList.remove('dragging');
    clearMarks();
    cancelAnimationFrame(me.raf);
    document.removeEventListener('touchmove', blockTouch);
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
  }

  function settleBack() {
    if (!drag) return;
    const me = drag;
    const r = me.el.isConnected ? me.el.getBoundingClientRect() : null;
    if (r) settleTo(r.left, r.top, false);
    else settleTo(me.x - me.offX, me.y - me.offY, true);
    setTimeout(() => restoreOrigin(me), reducedMotion() ? 0 : 300);
    stopListening();
    drag = null;
  }

  function restoreOrigin(me) {
    if (me && me.el) me.el.classList.remove('origin');
    if (drag === me) drag = null;
  }

  function clearMarks() {
    for (const tg of targets()) {
      tg.classList.remove('drop-ok', 'drop-no', 'drop-self', 'loading', 'hover');
      const why = tg.querySelector('.reason, .zreason');
      if (why) why.textContent = '';
    }
  }

  function stopListening() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
  }

  function endDrag(silent) {
    if (!drag) return;
    clearTimeout(drag.timer);
    if (drag.started) {
      if (drag.ghost) drag.ghost.remove();
      drag.el.classList.remove('origin');
      board.classList.remove('dragging');
      clearMarks();
      cancelAnimationFrame(drag.raf);
      document.removeEventListener('touchmove', blockTouch);
    }
    stopListening();
    drag = null;
    if (!silent) load();
  }
}

// CreatorDetail 裡卡片要用的欄位
function pickSummary(d) {
  if (!d || typeof d !== 'object') return {};
  const keys = ['id', 'ref', 'display_name', 'primary', 'stage', 'tier', 'score', 'owner', 'language', 'channel_types', 'tags', 'next_follow_up_at', 'last_contacted_at', 'last_reply_at', 'latest_reply_class', 'possible_duplicate', 'needs_review_match', 'is_dnc', 'suspected_minor', 'source', 'campaign', 'updated_at', 'version'];
  const out = {};
  for (const k of keys) if (k in d) out[k] = d[k];
  return out;
}

