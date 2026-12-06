// 創作者詳情：上方是名字、狀態與動作；下面六個分頁（概覽、平台帳號、聯絡管道、外聯與回覆、標籤與備註、歷史）
import { h, icon, clear, toast, errMsg, menu, formSheet, confirmSheet, segmented, rel, avatar, copyText, emptyState } from '../ui.js';
import { t, tc, has, fmtDateTime, fmtNumber, fmtDate } from '../i18n.js';
import { api, ApiError } from '../api.js';
import { navigate } from '../router.js';
import { team, tags as loadTags, isAdmin, invalidate } from '../state.js';
import {
  STAGE_COLOR, CH_ICON, REPLY_CLASSES, REPLY_COLOR, OUT_COLOR, BAD_CHANNEL, CHANNEL_TYPES, TAG_COLORS,
  stageBadge, creatorName, platformLabel, creatorAvatar, tierBadge, tagChip, flags, channelLabel, isOverdue,
  transitionPicker, runTransition, transitionError, markMinor, markDnc, eraseCreator, logReply, afterReplyClass, canOutreach, blockedText,
} from '../domain.js';
import { openComposer } from '../composer.js';
import { ASSUME } from '../assumptions.js';
import { page, kv, sectionHead, listHref, ownerName } from './common.js';

const TABS = ['overview', 'accounts', 'channels', 'outreach', 'tags', 'history'];

export async function render(ctx) {
  const id = ctx.params.id;
  let c = await api.get(`/api/creators/${encodeURIComponent(id)}`);
  let tab = TABS.includes(ctx.query.tab) ? ctx.query.tab : 'overview';
  const root = page([]);
  const panelHost = h('div', {});
  draw(true);
  return root;

  async function reload(next) {
    if (next && next.id) { c = next; draw(false); return; }
    try {
      c = await api.get(`/api/creators/${encodeURIComponent(id)}`);
      draw(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) { toast(t('creator.gone'), 'warn'); navigate(listHref()); return; }
      toast(errMsg(err), 'error');
    }
  }

  function draw(first) {
    ctx.setTitle(creatorName(c), { back: { href: listHref(), label: t('nav.list') } });
    clear(root);
    root.append(hero(), tabsBar(), panelHost);
    drawPanel(first);
  }

  // ===== 上方 =====
  function hero() {
    const p = c.primary || {};
    const handle = p.handle ? (p.profile_url ? h('a', { href: p.profile_url, target: '_blank', rel: 'noopener noreferrer' }, `@${p.handle}`) : `@${p.handle}`) : null;
    const ok = canOutreach(c);
    const compose = h('button', { type: 'button', class: 'btn btn-primary', disabled: !ok, title: ok ? undefined : t('creator.cant_outreach') }, icon('paperplane'), t('creator.compose'));
    compose.addEventListener('click', () => openComposer({ creator: c, anchor: compose, onChange: (nc) => reload(nc) }));
    const moveBtn = h('button', { type: 'button', class: 'btn' }, icon('arrowRight'), t('creator.move'));
    moveBtn.addEventListener('click', () => transitionPicker(c, c.transitions, { anchor: moveBtn, onDone: (r) => reload(r), onMinor: () => minor(moveBtn) }));
    const replyBtn = h('button', { type: 'button', class: 'btn' }, icon('reply'), t('creator.log_reply'));
    replyBtn.addEventListener('click', () => doLogReply(replyBtn));
    const more = h('button', { type: 'button', class: 'btn', 'aria-label': t('common.more'), 'aria-haspopup': 'menu' }, icon('ellipsis'));
    more.addEventListener('click', () => menu(more, [
      { label: t('creator.set_owner'), icon: 'person', onClick: () => setOwner(more) },
      { label: t('creator.set_follow_up'), icon: 'calendar', onClick: () => setFollowUp(more) },
      c.review_status === 'pending' || !c.review_status ? { label: t('creator.review_approve'), icon: 'checkCircle', onClick: () => review('approved') } : null,
      c.review_status !== 'rejected' ? { label: t('creator.review_reject'), icon: 'xCircle', onClick: () => review('rejected') } : null,
      { label: t('creator.copy_ref'), icon: 'copy', onClick: async () => { const okc = await copyText(c.ref || `c-${c.id}`); toast(okc ? t('common.copied') : t('common.copy_failed')); } },
      { sep: true },
      !c.suspected_minor ? { label: t('creator.mark_minor'), icon: 'shield', danger: true, onClick: () => minor(more) } : null,
      !c.is_dnc ? { label: t('creator.mark_dnc'), icon: 'nosign', danger: true, onClick: () => dnc(more) } : null,
      isAdmin() ? { label: t('creator.erase'), icon: 'trash', danger: true, onClick: () => erase(more) } : null,
    ]));
    return h('div', { class: 'hero' },
      creatorAvatar(c, 'lg'),
      h('div', { class: 'who' },
        h('h1', { class: 'nm' }, creatorName(c)),
        h('div', { class: 'hd' }, handle, p.platform ? h('span', {}, platformLabel(p.platform, p.platform_name)) : null, h('span', { class: 'dim' }, c.ref || `c-${c.id}`)),
        h('div', { class: 'badges' }, stageBadge(c.stage, { lg: true }), tierBadge(c.tier),
          c.score !== null && c.score !== undefined ? h('span', { class: 'score' }, t('creator.score_n', { n: fmtNumber(c.score, { digits: 1 }) })) : null,
          h('span', { class: 'badge outline' }, icon('person'), ownerName(c.owner)), flags(c))),
      h('div', { class: 'hero-actions' }, compose, moveBtn, replyBtn, more));
  }

  function tabsBar() {
    const counts = {
      accounts: (c.accounts || []).length,
      channels: (c.channels || []).length,
      outreach: (c.timeline || []).filter((x) => x.kind !== 'transition').length,
      history: (c.timeline || []).filter((x) => x.kind === 'transition').length,
    };
    const seg = segmented(TABS.map((k) => ({ value: k, label: counts[k] ? `${t(`ctab.${k}`)} ${counts[k]}` : t(`ctab.${k}`) })), tab, (v) => {
      tab = v;
      history.replaceState(null, '', `#/creators/${id}${v === 'overview' ? '' : `?tab=${v}`}`);
      drawPanel(true);
    }, { label: t('creator.sections') });
    return h('div', { class: 'tabs-bar' }, seg);
  }

  function drawPanel(animate) {
    clear(panelHost);
    const make = { overview, accounts, channels, outreach, tags: tagsNotes, history: historyPanel }[tab];
    panelHost.append(h('div', { class: animate ? 'tab-panel' : null }, make()));
  }

  // ===== 概覽 =====
  function overview() {
    const out = h('div', {});
    // 下一步：可以直接轉去的狀態
    const allowed = (c.transitions || []).filter((x) => x.allowed);
    const nextBox = h('div', { class: 'card pad' });
    if (allowed.length) {
      nextBox.append(h('div', { class: 'small muted', style: { marginBottom: '10px' } }, t('creator.next_steps')),
        h('div', { class: 'row-flex wrap' }, allowed.map((tr) => {
          const b = h('button', { type: 'button', class: 'btn btn-sm' }, h('span', { class: ['dotc', `c-${STAGE_COLOR[tr.to]}`] }), tc('stage.', tr.to));
          b.addEventListener('click', async () => {
            try {
              const r = await runTransition(c, tr, { anchor: b });
              if (r) { toast(t('tr.done', { stage: tc('stage.', tr.to) }), 'success'); reload(r); }
            } catch (err) { transitionError(err, () => reload()); }
          });
          return b;
        })));
    } else {
      nextBox.append(h('div', { class: 'small muted' }, t('creator.no_next')));
    }
    const blocked = (c.transitions || []).filter((x) => !x.allowed && x.blocked_code && x.blocked_code !== 'edge_not_allowed');
    if (blocked.length) {
      nextBox.append(h('details', { style: { marginTop: '10px' } }, h('summary', { class: 'small muted', style: { cursor: 'pointer' } }, t('creator.blocked_n', { n: blocked.length })),
        h('div', { class: 'guard-list' }, blocked.map((x) => h('div', { class: 'ck no' }, icon('xCircle'), h('div', {}, h('b', {}, tc('stage.', x.to)), '：', blockedText(x)))))));
    }
    out.append(h('div', { class: 'section' }, nextBox));

    const reviewer = c.reviewed_by_name ? t('creator.reviewed_by', { name: c.reviewed_by_name, at: fmtDateTime(c.reviewed_at) }) : '';
    const followUp = h('span', {}, c.next_follow_up_at ? rel(c.next_follow_up_at, isOverdue(c) ? 'late' : '') : '—',
      h('button', { type: 'button', class: 'link-btn', onclick: (e) => setFollowUp(e.currentTarget) }, t('common.change')));
    const ownerV = h('span', {}, ownerName(c.owner), h('button', { type: 'button', class: 'link-btn', onclick: (e) => setOwner(e.currentTarget) }, t('common.change')));
    out.append(h('div', { class: 'section' }, sectionHead(t('creator.info')), h('div', { class: 'group' }, kv([
      [t('common.stage'), stageBadge(c.stage)],
      [t('common.owner'), ownerV],
      [t('creator.next_follow_up'), followUp],
      [t('creator.tier'), h('span', { class: 'row-flex' }, tierBadge(c.tier), c.score !== null && c.score !== undefined ? h('span', { class: 'score' }, fmtNumber(c.score, { digits: 1 })) : null)],
      [t('common.language'), tc('lang.', c.language)],
      c.region_hint ? [t('creator.region'), c.region_hint] : null,
      [t('creator.source'), [tc('source.', c.source), c.campaign ? ` · ${c.campaign}` : ''].join('')],
      [t('creator.review'), h('span', {}, h('span', { class: ['badge', `c-${{ approved: 'green', rejected: 'red', pending: 'gray' }[c.review_status] || 'gray'}`] }, tc('review.', c.review_status || 'pending')), reviewer ? h('span', { class: 'small muted', style: { marginLeft: '8px' } }, reviewer) : null)],
      c.decline_reason ? [t('needs.decline_reason'), tc('decline.', c.decline_reason)] : null,
      c.exclude_reason ? [t('needs.exclude_reason'), tc('exclude.', c.exclude_reason)] : null,
      c.cooldown_until ? [t('creator.cooldown'), fmtDate(c.cooldown_until)] : null,
      c.agreed_at ? [t('creator.agreed_at'), fmtDateTime(c.agreed_at)] : null,
      c.stage === 'agreed' || (c.handoff_status && c.handoff_status !== 'none') ? [t('creator.handoff'), ASSUME.handoffKnown.includes(c.handoff_status) || has(`handoff.${c.handoff_status}`) ? tc('handoff.', c.handoff_status) : c.handoff_status] : null,
      [t('creator.last_contacted'), c.last_contacted_at ? rel(c.last_contacted_at) : '—'],
      [t('creator.last_reply'), c.last_reply_at ? h('span', {}, rel(c.last_reply_at), c.latest_reply_class ? h('span', { class: `badge c-${REPLY_COLOR[c.latest_reply_class] || 'gray'}`, style: { marginLeft: '8px' } }, tc('reply.', c.latest_reply_class)) : null) : '—'],
      [t('creator.last_collected'), c.last_collected_at ? fmtDateTime(c.last_collected_at) : '—'],
      [t('common.created'), fmtDateTime(c.created_at)],
    ]))));

    if (c.bio || (c.topics || []).length || (c.link_pages || []).length) {
      out.append(h('div', { class: 'section' }, sectionHead(t('creator.profile')), h('div', { class: 'card pad stack' },
        c.bio ? h('p', { class: 'pre' }, c.bio) : null,
        (c.topics || []).length ? h('div', { class: 'chips' }, c.topics.map((x) => h('span', { class: 'chip' }, x))) : null,
        (c.link_pages || []).length ? h('div', { class: 'stack', style: { gap: '4px' } }, c.link_pages.map((u) => h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', class: 'small ellipsis' }, icon('link'), ' ', u))) : null)));
    }
    const sb = c.score_breakdown || {};
    if (Object.keys(sb).length || (c.reason_codes || []).length) {
      const max = Math.max(1, ...Object.values(sb).map(Number));
      out.append(h('div', { class: 'section' }, sectionHead(t('creator.score_detail')), h('div', { class: 'card pad stack' },
        Object.keys(sb).length ? h('div', { class: 'bars' }, Object.entries(sb).map(([k, v]) => {
          const i = h('i', { style: { transform: `scaleX(${Number(v) / max})` } });
          return h('div', { class: 'bar' }, h('span', { class: 'ellipsis' }, tc('sb.', k)), h('div', { class: 'meter' }, i), h('span', { class: 'num' }, fmtNumber(Number(v), { digits: 1 })));
        })) : null,
        (c.reason_codes || []).length ? h('div', { class: 'chips' }, c.reason_codes.map((x) => h('span', { class: 'chip c-blue' }, h('span', { class: 'dot' }), tc('rc.', x)))) : null)));
    }
    if ((c.evidence || []).length) {
      out.append(h('div', { class: 'section' }, sectionHead(t('creator.evidence')), h('div', { class: 'group' }, c.evidence.map((e) => h('a', { class: 'lrow', href: e.url, target: '_blank', rel: 'noopener noreferrer' },
        h('div', { class: 'body' }, h('div', { class: 'title' }, e.note || e.url), h('div', { class: 'sub' }, e.url)), icon('open', 'chev'))))));
    }
    return out;
  }

  // ===== 平台帳號 =====
  function accounts() {
    const list = c.accounts || [];
    if (!list.length) return h('div', { class: 'card' }, emptyState({ icon: 'at', title: t('creator.no_accounts'), text: c.suspected_minor ? t('creator.data_cleared') : '' }));
    return h('div', {}, list.map((a) => h('div', { class: 'card acct-card' },
      h('div', { class: 'acct-head' }, h('span', { class: 'plat' }, platformLabel(a.platform, a.platform_name)),
        a.profile_url ? h('a', { href: a.profile_url, target: '_blank', rel: 'noopener noreferrer', style: { fontWeight: 600 } }, `@${a.handle}`) : h('b', {}, `@${a.handle}`),
        a.display_name ? h('span', { class: 'muted' }, a.display_name) : null,
        a.is_primary ? h('span', { class: 'badge c-blue' }, t('channel.primary')) : null,
        h('span', { class: 'spacer' }), a.user_id ? h('span', { class: 'tiny dim mono' }, `ID ${a.user_id}`) : null),
      h('div', { class: 'stats' },
        stat(a.followers_count, t('acct.followers')), stat(a.following_count, t('acct.following')), stat(a.posts_count, t('acct.posts'))),
      a.bio ? h('p', { class: 'small pre', style: { marginTop: '10px' } }, a.bio) : null,
      (a.handle_history || []).length ? h('div', { class: 'small muted', style: { marginTop: '10px' } }, t('acct.history'), '：',
        a.handle_history.map((x) => `@${x.handle}（${fmtDate(x.seen_at)}）`).join('、')) : null)));
  }
  function stat(n, label) {
    return n === null || n === undefined ? null : h('div', {}, h('b', {}, fmtNumber(n, { compact: n >= 10000 })), h('span', {}, label));
  }

  // ===== 聯絡管道 =====
  function channels() {
    const list = (c.channels || []).slice().sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));
    const add = h('button', { type: 'button', class: 'btn btn-sm' }, icon('plus'), t('channel.add'));
    add.addEventListener('click', () => addChannel(add));
    const box = h('div', {}, sectionHead(t('ctab.channels'), { note: t('channel.note'), action: add }));
    if (!list.length) { box.append(h('div', { class: 'card' }, emptyState({ icon: 'envelope', title: t('channel.none'), text: t('channel.none_text') }))); return box; }
    const g = h('div', { class: 'group' });
    for (const ch of list) {
      const off = BAD_CHANNEL.includes(ch.status);
      const actions = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.more') }, icon('ellipsis'));
      actions.addEventListener('click', () => menu(actions, [
        !off && canOutreach(c) ? { label: t('creator.compose'), icon: 'paperplane', onClick: () => openComposer({ creator: c, channelId: ch.id, anchor: actions, onChange: (nc) => reload(nc) }) } : null,
        { label: t('common.copy'), icon: 'copy', onClick: async () => { const ok = await copyText(ch.value); toast(ok ? t('common.copied') : t('common.copy_failed')); } },
        !ch.is_primary && !off ? { label: t('channel.make_primary'), icon: 'check', onClick: () => patchChannel(ch, { is_primary: true }) } : null,
        ch.status !== 'active' && !['opted_out', 'suppressed'].includes(ch.status) ? { label: t('channel.mark_active'), icon: 'checkCircle', onClick: () => patchChannel(ch, { status: 'active' }) } : null,
        ch.status !== 'invalid' && !['opted_out', 'suppressed'].includes(ch.status) ? { label: t('channel.mark_invalid'), icon: 'xCircle', onClick: () => patchChannel(ch, { status: 'invalid' }) } : null,
        { sep: true },
        { label: t('channel.delete'), icon: 'trash', danger: true, onClick: () => deleteChannel(ch, actions) },
      ]));
      const src = [ch.source ? tc('chsrc.', ch.source) : null, ch.for_business ? t('channel.for_business') : null, ch.last_seen_at ? t('channel.seen', { when: fmtDate(ch.last_seen_at) }) : null].filter(Boolean).join(' · ');
      g.append(h('div', { class: 'lrow has-lead' },
        h('span', { class: 'lead' }, h('span', { class: ['avatar', 'sm', off ? 'c-gray' : 'c-blue'] }, icon(CH_ICON[ch.type] || 'link'))),
        h('div', { class: 'body' },
          h('div', { class: 'title', style: { whiteSpace: 'normal', wordBreak: 'break-all' } }, ch.value),
          h('div', { class: 'sub' }, channelLabel(ch.type, ch.label), src ? ` · ${src}` : '', ch.source_url ? h('a', { href: ch.source_url, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: '6px' } }, t('channel.source_link')) : null)),
        h('div', { class: 'trail' }, ch.is_primary ? h('span', { class: 'badge c-blue' }, t('channel.primary')) : null,
          ch.maybe_expired ? h('span', { class: 'badge c-orange' }, t('channel.maybe_expired')) : null,
          h('span', { class: ['badge', `c-${chStatusColor(ch.status)}`] }, tc('chs.', ch.status)), actions)));
    }
    box.append(g);
    return box;
  }

  // ===== 外聯與回覆 =====
  function outreach() {
    const items = (c.timeline || []).filter((x) => x.kind === 'outreach' || x.kind === 'reply');
    const compose = h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: !canOutreach(c) }, icon('paperplane'), t('creator.compose'));
    compose.addEventListener('click', () => openComposer({ creator: c, anchor: compose, onChange: (nc) => reload(nc) }));
    const reply = h('button', { type: 'button', class: 'btn btn-sm' }, icon('reply'), t('creator.log_reply'));
    reply.addEventListener('click', () => doLogReply(reply));
    const box = h('div', {}, sectionHead(t('ctab.outreach'), { action: h('div', { class: 'row-flex' }, reply, compose) }));
    if (!items.length) { box.append(h('div', { class: 'card' }, emptyState({ icon: 'bubbles', title: t('outreach.none'), text: canOutreach(c) ? t('outreach.none_text') : t('creator.cant_outreach') }))); return box; }
    box.append(h('div', { class: 'timeline' }, items.map((it) => (it.kind === 'outreach' ? outreachItem(it) : replyItem(it)))));
    return box;
  }

  function outreachItem(o) {
    const acts = [];
    if (o.status === 'draft') {
      const b = h('button', { type: 'button', class: 'btn btn-sm btn-primary' }, icon('pencil'), t('outreach.continue'));
      b.addEventListener('click', () => openComposer({ creator: c, draftId: o.id, anchor: b, onChange: (nc) => reload(nc) }));
      acts.push(b);
    }
    if (o.status === 'sent') {
      const b = h('button', { type: 'button', class: 'btn btn-sm btn-tinted-red' }, t('outreach.mark_bounced'));
      b.addEventListener('click', () => markBounced(o, b));
      acts.push(b);
    }
    const body = h('div', { class: 'tl-body clamp' }, o.body || '');
    const expand = (o.body || '').length > 180 ? h('button', { type: 'button', class: 'link-btn small', onclick: (e) => { body.classList.toggle('clamp'); e.currentTarget.textContent = body.classList.contains('clamp') ? t('common.expand') : t('common.collapse'); } }, t('common.expand')) : null;
    return h('div', { class: 'tl-item' },
      h('span', { class: ['tl-dot', `c-${OUT_COLOR[o.status] || 'gray'}`] }, h('i', {})),
      h('div', { class: 'card tl-card' },
        h('div', { class: 'tl-head' }, icon(CH_ICON[o.channel_type] || 'link'),
          h('span', { class: 'who' }, o.sent_by_name || t('common.system')),
          h('span', { class: ['badge', `c-${OUT_COLOR[o.status] || 'gray'}`] }, tc('ostatus.', o.status)),
          o.sequence_no ? h('span', { class: 'badge' }, t('composer.seq', { n: o.sequence_no })) : null,
          o.send_method ? h('span', {}, tc('method.', o.send_method)) : null,
          o.delivery ? h('span', {}, tc('delivery.', o.delivery)) : null,
          h('span', { class: 'spacer' }), rel(o.at)),
        o.subject ? h('div', { class: 'tl-subject' }, o.subject) : null,
        body, expand,
        o.error ? h('div', { class: 'small', style: { color: 'var(--red)', marginTop: '6px' } }, o.error) : null,
        acts.length ? h('div', { class: 'tl-actions' }, acts) : null));
  }

  function replyItem(r) {
    const acts = [];
    if (!r.class_confirmed) {
      const b = h('button', { type: 'button', class: 'btn btn-sm btn-primary' }, icon('check'), t('reply.confirm'));
      b.addEventListener('click', () => confirmClass(r, b));
      acts.push(b);
    } else {
      const b = h('button', { type: 'button', class: 'btn btn-sm btn-plain' }, t('reply.reclassify'));
      b.addEventListener('click', () => confirmClass(r, b));
      acts.push(b);
    }
    return h('div', { class: 'tl-item' },
      h('span', { class: ['tl-dot', `c-${REPLY_COLOR[r.reply_class] || 'gray'}`] }, h('i', {})),
      h('div', { class: 'card tl-card' },
        h('div', { class: 'tl-head' }, icon('reply'), h('span', { class: 'who' }, t('reply.from_them')),
          h('span', { class: ['badge', `c-${REPLY_COLOR[r.reply_class] || 'gray'}`] }, tc('reply.', r.reply_class)),
          r.class_confirmed ? null : h('span', { class: 'badge outline c-orange' }, t('reply.unconfirmed')),
          // 「Email 收到」已經說了管道，就不再重複寫一次 Email
          h('span', {}, tc('rsource.', r.source)), r.channel_type && !(r.source === 'email' && r.channel_type === 'email') ? h('span', {}, tc('ch.', r.channel_type)) : null,
          h('span', { class: 'spacer' }), rel(r.at)),
        h('div', { class: 'tl-body' }, r.body || ''),
        h('div', { class: 'tl-actions' }, acts)));
  }

  // ===== 標籤與備註 =====
  function tagsNotes() {
    const box = h('div', {});
    const addTag = h('button', { type: 'button', class: 'btn btn-sm' }, icon('plus'), t('tags.add'));
    addTag.addEventListener('click', () => addTagSheet(addTag));
    box.append(h('div', { class: 'section' }, sectionHead(t('common.tags'), { action: addTag }),
      h('div', { class: 'card pad' }, (c.tags || []).length ? h('div', { class: 'chips' }, c.tags.map((tg) => tagChip(tg, (x) => removeTag(x)))) : h('div', { class: 'muted small' }, t('tags.none')))));
    const notes = h('textarea', { class: 'textarea', rows: 6, value: c.notes || '', placeholder: t('notes.ph'), 'aria-label': t('common.notes') });
    const save = h('button', { type: 'button', class: 'btn btn-primary btn-sm', disabled: true }, t('common.save'));
    notes.addEventListener('input', () => { save.disabled = notes.value === (c.notes || ''); });
    save.addEventListener('click', async () => {
      save.classList.add('busy');
      const r = await patch({ notes: notes.value });
      save.classList.remove('busy');
      if (r) toast(t('common.saved'), 'success');
    });
    box.append(h('div', { class: 'section' }, sectionHead(t('common.notes'), { note: t('notes.note') }), h('div', { class: 'card pad stack' }, notes, h('div', { class: 'row-flex' }, h('span', { class: 'spacer' }), save))));
    return box;
  }

  // ===== 歷史 =====
  function historyPanel() {
    const items = (c.timeline || []).filter((x) => x.kind === 'transition');
    if (!items.length) return h('div', { class: 'card' }, emptyState({ icon: 'clock', title: t('history.none') }));
    return h('div', { class: 'timeline' }, items.map((x) => h('div', { class: 'tl-item' },
      h('span', { class: ['tl-dot', `c-${STAGE_COLOR[x.to] || 'gray'}`] }, h('i', {})),
      h('div', { class: 'card tl-card' },
        h('div', { class: 'tl-head' }, x.actor_name ? h('span', { class: 'who' }, avatar(x.actor_name, x.actor_name, 'xs')) : icon('bolt'), h('span', { class: 'who' }, x.actor_name || t('common.system')), h('span', { class: 'spacer' }), rel(x.at)),
        h('div', { class: 'transition-line', style: { marginTop: '8px' } }, x.from ? stageBadge(x.from) : h('span', { class: 'badge' }, t('history.created')), icon('arrowRight'), stageBadge(x.to),
          x.reason_code ? h('span', { class: 'small muted' }, reasonText(x)) : null),
        x.note ? h('div', { class: 'tl-body' }, x.note) : null))));
  }

  // ===== 動作 =====
  async function patch(changes) {
    try {
      const r = await api.patch(`/api/creators/${c.id}`, { expected_version: c.version, ...changes });
      reload(r);
      return r;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'version_conflict') { toast(t('err.version_conflict'), 'warn'); reload(); return null; }
      toast(errMsg(err), 'error');
      return null;
    }
  }

  async function setOwner(anchor) {
    const people = await team().catch(() => []);
    const r = await formSheet({
      title: t('creator.set_owner'), anchor, submitLabel: t('common.save'),
      fields: [{ name: 'owner_id', type: 'select', label: t('common.owner'), required: true, value: c.owner ? String(c.owner.id) : '', options: people.map((p) => ({ value: String(p.id), label: `${p.display_name}（${t(`role.${p.role}`)}）` })) }],
      onSubmit: (v) => api.patch(`/api/creators/${c.id}`, { expected_version: c.version, owner_id: Number(v.owner_id) }),
    });
    if (r) { toast(t('common.saved'), 'success'); reload(r); }
  }

  async function setFollowUp(anchor) {
    const r = await formSheet({
      title: t('creator.set_follow_up'), anchor, submitLabel: t('common.save'),
      fields: [{ name: 'at', type: 'datetime', label: t('creator.next_follow_up'), value: c.next_follow_up_at || Date.now() + 3 * 86400e3, hint: t('creator.follow_up_hint') }],
      footerLeft: c.next_follow_up_at ? h('button', { type: 'button', class: 'btn btn-plain', style: { color: 'var(--red)' }, onclick: async (e) => { e.currentTarget.closest('.sheet-root').querySelector('.sheet-close').click(); await patch({ next_follow_up_at: null }); } }, t('creator.clear_follow_up')) : null,
      onSubmit: (v) => api.patch(`/api/creators/${c.id}`, { expected_version: c.version, next_follow_up_at: v.at }),
    });
    if (r) { toast(t('common.saved'), 'success'); reload(r); }
  }

  async function review(status) {
    const r = await patch({ review_status: status });
    if (r) toast(t(`creator.review_done_${status}`), 'success');
  }

  async function minor(anchor) {
    const r = await markMinor(c, { anchor });
    if (r) { toast(t('minor.done'), 'success'); reload(r); }
  }
  async function dnc(anchor, reason) {
    const r = await markDnc(c, { anchor, reason });
    if (r) { toast(t('dncsheet.done'), 'success'); reload(r); }
  }
  async function erase(anchor) {
    const r = await eraseCreator(c, { anchor });
    if (r) { toast(t('erase.done'), 'success'); navigate(listHref()); }
  }

  async function doLogReply(anchor) {
    const r = await logReply(c, { anchor });
    if (!r) return;
    toast(t('reply.logged'), 'success');
    reload(r);
    const last = (r.timeline || []).find((x) => x.kind === 'reply');
    if (last) suggestDnc(r, last.reply_class, anchor);
  }

  async function confirmClass(rp, anchor) {
    const r = await formSheet({
      title: t('reply.confirm_title'), anchor, submitLabel: t('reply.confirm'),
      intro: h('div', { class: 'tpl-preview', style: { marginBottom: '14px', maxHeight: '160px', overflow: 'auto' } }, rp.body || ''),
      fields: [{ name: 'reply_class', type: 'select', label: t('reply.class'), required: true, noEmpty: true, value: rp.reply_class || 'unknown', options: REPLY_CLASSES.map((x) => ({ value: x, label: tc('reply.', x) })) }],
      onSubmit: (v) => api.patch(`/api/replies/${rp.id}`, { reply_class: v.reply_class, confirm: true }),
    });
    if (!r) return;
    toast(t('reply.confirmed'), 'success');
    reload(r);
    const cls = ((r.timeline || []).find((x) => x.kind === 'reply' && x.id === rp.id) || {}).reply_class;
    if (cls) suggestDnc(r, cls, anchor);
  }

  async function suggestDnc(fresh, cls, anchor) {
    const d = await afterReplyClass(fresh, cls, anchor);
    if (d) { toast(t('dncsheet.done'), 'success'); reload(d); }
  }

  async function markBounced(o, anchor) {
    const r = await formSheet({
      title: t('outreach.mark_bounced'), anchor, submitLabel: t('outreach.mark_bounced'), destructive: true,
      intro: t('outreach.bounced_intro'),
      fields: [{ name: 'note', type: 'textarea', label: t('common.note'), rows: 3 }],
      onSubmit: (v) => api.post(`/api/outreach/${o.id}/bounced`, v.note ? { note: v.note } : {}),
    });
    if (r) { toast(t('outreach.bounced_done'), 'success'); reload(r.creator); }
  }

  async function addChannel(anchor) {
    const r = await formSheet({
      title: t('channel.add'), anchor, submitLabel: t('common.add'),
      fields: [
        { name: 'type', type: 'select', label: t('common.channel'), required: true, value: 'email', noEmpty: true, options: CHANNEL_TYPES.map((x) => ({ value: x, label: tc('ch.', x) })) },
        { name: 'label', label: t('add.contact_label'), showIf: (v) => v.type === 'other' },
        { name: 'value', label: t('add.contact_value'), required: true, placeholder: t('add.contact_ph'), spellcheck: false },
        { name: 'is_primary', type: 'checkbox', label: t('channel.set_primary') },
      ],
      onSubmit: (v) => {
        const body = { type: v.type, value: v.value };
        if (v.type === 'other' && v.label) body.label = v.label;
        if (v.is_primary) body.is_primary = true;
        return api.post(`/api/creators/${c.id}/channels`, body);
      },
    });
    if (r) { toast(t('channel.added'), 'success'); reload(r); }
  }

  async function patchChannel(ch, body) {
    try { reload(await api.patch(`/api/channels/${ch.id}`, body)); toast(t('common.saved'), 'success'); } catch (err) { toast(errMsg(err), 'error'); }
  }

  async function deleteChannel(ch, anchor) {
    const ok = await confirmSheet({ title: t('channel.delete'), message: t('channel.delete_text', { value: ch.value }), confirmLabel: t('common.delete'), destructive: true, anchor });
    if (!ok) return;
    try { reload(await api.del(`/api/channels/${ch.id}`)); toast(t('channel.deleted'), 'success'); } catch (err) { toast(errMsg(err), 'error'); }
  }

  async function addTagSheet(anchor) {
    const all = await loadTags(true).catch(() => []);
    const mine = new Set((c.tags || []).map((x) => x.id));
    const avail = all.filter((x) => !mine.has(x.id));
    const r = await formSheet({
      title: t('tags.add'), anchor, submitLabel: t('common.add'),
      fields: [
        { name: 'mode', type: 'segmented', label: '', value: avail.length ? 'pick' : 'new', options: [{ value: 'pick', label: t('tags.pick') }, { value: 'new', label: t('tags.new') }] },
        { name: 'tag_id', type: 'select', label: t('common.tag'), options: avail.map((x) => ({ value: String(x.id), label: x.name })), showIf: (v) => v.mode === 'pick', validate: (val, v) => (v.mode === 'pick' && !val ? t('err.required') : null) },
        { name: 'name', label: t('tags.name'), maxLength: 30, showIf: (v) => v.mode === 'new', validate: (val, v) => (v.mode === 'new' && !val ? t('err.required') : null) },
        { name: 'color', type: 'select', label: t('tags.color'), value: 'blue', noEmpty: true, options: TAG_COLORS.map((x) => ({ value: x, label: tc('color.', x) })), showIf: (v) => v.mode === 'new' },
      ],
      onSubmit: async (v) => {
        let tagId = Number(v.tag_id);
        if (v.mode === 'new') {
          const created = await api.post('/api/tags', { name: v.name, color: v.color });
          invalidate('tags');
          tagId = created.id;
        }
        return api.post(`/api/creators/${c.id}/tags`, { tag_id: tagId });
      },
    });
    if (r) { toast(t('tags.added'), 'success'); reload(r); }
  }

  async function removeTag(tg) {
    try { reload(await api.del(`/api/creators/${c.id}/tags/${tg.id}`)); } catch (err) { toast(errMsg(err), 'error'); }
  }
}

function chStatusColor(s) {
  return { active: 'green', unverified: 'gray', bounced: 'red', invalid: 'red', opted_out: 'orange', suppressed: 'red' }[s] || 'gray';
}

function reasonText(x) {
  const code = x.reason_code;
  if (x.to === 'declined') return tc('decline.', code);
  if (x.to === 'excluded') return tc('exclude.', code);
  if (x.to === 'do_not_contact') return tc('dnc.', code);
  for (const p of ['decline.', 'exclude.', 'dnc.', 'minor.']) if (has(p + code)) return t(p + code);
  return code;
}
