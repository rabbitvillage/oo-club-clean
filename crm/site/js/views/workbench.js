// 外聯工作台（手機優先）：一次一位 → 寫外聯（選模板、複製、開 App、按已寄出；email 直接寄出）→ 下一位
// 卡片可以左右滑：往左下一位、往右上一位；放開時看速度推算要不要換（蘋果的動量投射）
import { h, icon, clear, segmented, emptyState, reducedMotion, project, toast, rel } from '../ui.js';
import { t, tc, fmtNumber } from '../i18n.js';
import { api, qs } from '../api.js';
import { setQuery } from '../router.js';
import { CH_ICON, BAD_CHANNEL, REPLY_COLOR, stageBadge, creatorName, handleLine, creatorAvatar, tierBadge, tagChip, flags, channelLabel, logReply, isOverdue } from '../domain.js';
import { openComposer } from '../composer.js';
import { page, pageHead } from './common.js';

export async function render(ctx) {
  ctx.setTitle(t('nav.workbench'));
  let mode = ctx.query.mode === 'follow_up' ? 'follow_up' : 'new';
  let owner = ctx.query.owner === 'all' ? 'all' : 'me';
  let items = [];
  let idx = 0;
  let done = 0;
  const stage = h('div', { class: 'wb-stage' });
  const count = h('span', { class: 'wb-count' });
  const top = h('div', { class: 'wb-top' },
    segmented([{ value: 'new', label: t('wb.mode_new') }, { value: 'follow_up', label: t('wb.mode_follow') }], mode, (v) => { mode = v; sync(); load(); }, { label: t('wb.mode') }),
    segmented([{ value: 'me', label: t('filter.mine') }, { value: 'all', label: t('wb.all') }], owner, (v) => { owner = v; sync(); load(); }, { label: t('common.owner') }),
    h('span', { class: 'spacer' }), count);
  const root = page([pageHead(t('nav.workbench'), { sub: t('wb.sub') }), top, stage]);

  const onKey = (e) => {
    if (document.querySelector('.sheet-root') || /input|textarea|select/i.test((e.target && e.target.tagName) || '')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  };
  window.addEventListener('keydown', onKey);
  ctx.onCleanup(() => window.removeEventListener('keydown', onKey));

  await load(true);
  return root;

  function sync() { setQuery({ mode: mode === 'new' ? '' : mode, owner: owner === 'me' ? '' : owner }); }

  async function load(first) {
    if (!first) { clear(stage); stage.append(h('div', { class: 'center-pad' }, h('div', { class: 'spinner' }))); }
    try {
      const r = await api.get(`/api/workbench${qs({ mode, owner })}`);
      items = r.items || [];
      idx = 0;
      done = 0;
      show(0);
    } catch (err) {
      clear(stage);
      stage.append(h('div', { class: 'card' }, h('div', { class: 'err-state' }, icon('alert'), h('b', {}, t('common.load_failed')), h('p', { class: 'muted' }, String(err.message || err)),
        h('button', { type: 'button', class: 'btn', onclick: () => load() }, t('common.retry')))));
    }
  }

  function updateCount() {
    count.textContent = items.length ? t('wb.count', { i: Math.min(idx + 1, items.length), n: items.length }) : (done ? t('wb.done_n', { n: done }) : '');
  }

  function show(dir) {
    updateCount();
    const old = stage.querySelector('.wb-card');
    const el = items.length ? cardEl(items[idx]) : finished();
    const motion = !reducedMotion() && dir !== 0;
    if (old && motion) {
      old.classList.add('settle');
      old.style.pointerEvents = 'none';
      old.style.position = 'absolute';
      old.style.inset = '0 0 auto 0';
      old.style.transform = `translateX(${dir > 0 ? -110 : 110}%) rotate(${dir > 0 ? -4 : 4}deg)`;
      old.style.opacity = '0';
      setTimeout(() => old.remove(), 380);
    } else if (old) old.remove();
    const nav = stage.querySelector('.wb-nav');
    if (nav) nav.remove();
    if (motion) {
      el.style.opacity = '0';
      el.style.transform = `translateX(${dir > 0 ? 48 : -48}px)`;
    }
    stage.prepend(el);
    if (items.length) stage.append(navRow());
    if (motion) requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.add('settle'); el.style.opacity = ''; el.style.transform = ''; setTimeout(() => el.classList.remove('settle'), 400); }));
  }

  function go(d) {
    if (!items.length) return;
    const n = idx + d;
    if (n < 0 || n >= items.length) { nudge(d); return; }
    idx = n;
    show(d);
  }

  // 到頭了：輕輕彈一下表示沒有了
  function nudge(d) {
    const el = stage.querySelector('.wb-card');
    if (!el || reducedMotion()) return;
    el.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${d > 0 ? -14 : 14}px)` }, { transform: 'translateX(0)' }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }

  function navRow() {
    const prev = h('button', { type: 'button', class: 'btn btn-plain', disabled: idx === 0 }, icon('chevronLeft'), t('wb.prev'));
    prev.addEventListener('click', () => go(-1));
    const skip = h('button', { type: 'button', class: 'btn btn-plain', disabled: idx >= items.length - 1 }, t('wb.skip'), icon('chevronRight'));
    skip.addEventListener('click', () => go(1));
    return h('div', { class: 'wb-nav' }, prev, h('span', { class: 'tiny muted' }, t('wb.swipe_hint')), skip);
  }

  function finished() {
    return h('div', { class: 'card wb-card' }, h('div', { class: 'empty' },
      done ? h('div', { class: 'done-check' }, icon('check')) : icon(mode === 'new' ? 'sparkle' : 'clock'),
      h('b', {}, done ? t('wb.all_done') : mode === 'new' ? t('wb.empty_new') : t('wb.empty_follow')),
      h('p', {}, done ? t('wb.all_done_text', { n: done }) : t('wb.empty_text')),
      h('div', { class: 'row-flex wrap', style: { justifyContent: 'center' } },
        h('a', { class: 'btn', href: '#/creators?stage=qualified' }, t('wb.go_list')),
        mode === 'new' ? h('button', { type: 'button', class: 'btn btn-plain', onclick: () => { mode = 'follow_up'; sync(); load(); root.querySelector('.segmented')?.setValue?.('follow_up'); } }, t('wb.mode_follow')) : null)));
  }

  function cardEl(c) {
    const chans = (c.channels || []).slice().sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));
    const usable = chans.filter((x) => !BAD_CHANNEL.includes(x.status));
    const compose = h('button', { type: 'button', class: 'btn btn-primary btn-lg', disabled: !usable.length }, icon('paperplane'), mode === 'new' ? t('wb.compose_first') : t('wb.compose_follow'));
    compose.addEventListener('click', () => openComposer({ creator: c, anchor: compose, onChange: (nc) => sent(c, nc) }));
    const reply = h('button', { type: 'button', class: 'btn' }, icon('reply'), t('creator.log_reply'));
    reply.addEventListener('click', async () => {
      const r = await logReply(c, { anchor: reply });
      if (r) { toast(t('reply.logged'), 'success'); sent(c, r); }
    });
    const card = h('article', { class: 'card wb-card', 'aria-label': creatorName(c) },
      h('div', { class: 'who' }, creatorAvatar(c, 'lg'),
        h('div', { class: 'grow' }, h('div', { class: 'nm' }, creatorName(c)), h('div', { class: 'muted small' }, handleLine(c))), tierBadge(c.tier)),
      h('div', { class: 'row-flex wrap', style: { marginTop: '12px' } }, stageBadge(c.stage),
        c.score !== null && c.score !== undefined ? h('span', { class: 'score' }, t('creator.score_n', { n: fmtNumber(c.score, { digits: 1 }) })) : null,
        h('span', { class: 'badge' }, tc('lang.', c.language)),
        c.latest_reply_class ? h('span', { class: `badge c-${REPLY_COLOR[c.latest_reply_class] || 'gray'}` }, tc('reply.', c.latest_reply_class)) : null,
        flags(c)),
      (c.tags || []).length ? h('div', { class: 'chips' }, c.tags.map((x) => tagChip(x))) : null,
      h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, t('wb.channels')),
        chans.length ? chans.map((x) => h('div', { class: ['wb-ch', BAD_CHANNEL.includes(x.status) ? 'off' : null] }, icon(CH_ICON[x.type] || 'link'),
          h('span', { class: 'grow ellipsis' }, x.value), h('span', { class: 'tiny muted' }, channelLabel(x.type, x.label), ' · ', tc('chs.', x.status)))) : h('div', { class: 'small muted' }, t('composer.no_channel'))),
      h('div', { class: 'sec' }, h('div', { class: 'sec-title' }, t('wb.timing')),
        h('div', { class: 'small' }, c.last_contacted_at ? t('wb.last_contacted', { when: '' }) : t('wb.never_contacted'), c.last_contacted_at ? rel(c.last_contacted_at) : null,
          c.next_follow_up_at ? h('span', {}, ' · ', t('wb.follow_due'), ' ', rel(c.next_follow_up_at, isOverdue(c) ? 'late' : '')) : null)),
      h('div', { class: 'wb-actions' }, compose, reply, h('a', { class: 'btn', href: `#/creators/${c.id}` }, icon('person'), t('wb.open'))));
    swipe(card);
    return card;
  }

  // 寄出或登錄回覆之後：這位完成，滑走換下一位
  function sent(c, fresh) {
    if (!fresh) return;
    const i = items.findIndex((x) => x.id === c.id);
    if (i < 0) return;
    items.splice(i, 1);
    done += 1;
    if (idx >= items.length) idx = Math.max(0, items.length - 1);
    show(1);
  }

  // 左右滑動換人：1:1 跟著手指，放開時用速度推算終點
  function swipe(card) {
    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, a, input, textarea, select')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const x0 = e.clientX;
      const y0 = e.clientY;
      let dx = 0;
      let locked = null; // 'x' 或 'y'
      const hist = [{ x: x0, t: performance.now() }];
      const w = card.offsetWidth;
      const move = (ev) => {
        const mx = ev.clientX - x0;
        const my = ev.clientY - y0;
        if (!locked) {
          if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
          locked = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
          if (locked === 'x') { card.setPointerCapture(e.pointerId); card.classList.remove('settle'); }
        }
        if (locked !== 'x') return;
        const atEdge = (mx < 0 && idx >= items.length - 1) || (mx > 0 && idx === 0);
        dx = atEdge ? Math.sign(mx) * rubber(Math.abs(mx), w) : mx;
        card.style.transform = `translateX(${dx}px) rotate(${dx / 60}deg)`;
        hist.push({ x: ev.clientX, t: performance.now() });
        if (hist.length > 6) hist.shift();
      };
      const up = () => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', up);
        card.removeEventListener('pointercancel', up);
        if (locked !== 'x') return;
        const a = hist[0];
        const b = hist[hist.length - 1];
        const v = b.t > a.t ? ((b.x - a.x) / (b.t - a.t)) * 1000 : 0;
        const end = dx + project(v);
        if (end < -w * 0.4 && idx < items.length - 1) { idx += 1; show(1); return; }
        if (end > w * 0.4 && idx > 0) { idx -= 1; show(-1); return; }
        card.classList.add('settle');
        card.style.transform = '';
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', up);
      card.addEventListener('pointercancel', up);
    });
  }
}

function rubber(over, dim, c = 0.55) {
  return (over * dim * c) / (dim + c * over);
}
