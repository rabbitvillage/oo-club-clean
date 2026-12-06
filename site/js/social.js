/*
 * 社群互動（業主版-FR-018）：心情反應、表情面板、GIF 面板、留言串、飄 emoji
 * ------------------------------------------------------------
 * 創作者頁的貼文（site/js/creator.js）、播放頁的留言（site/js/watch.js）、直播聊天室（site/js/live.js）都用這一支。
 * 參考 X、YouTube、Twitch、Discord、Telegram 歸納出來的做法（Docs/plan/業主交付版-社群互動-參考平台歸納與設計.md）：
 *   - 每一則下面只有一列：大家的反應（照第一個人按的先後排，按了不會換位置）、😊＋、回覆、⋯（更多：置頂、愛心、刪除）
 *   - 反應：點別人的那一顆就是跟著按，再點一次拿掉；一個人對同一則最多 3 種（Telegram）
 *   - 表情面板：最上面一排是最常用的 6 個，下面分類（心情、手勢、愛心與慶祝、其他）
 *   - GIF 面板（Telegram）：搜尋、熱門、收藏（星星）、最近用過；選了就放進留言（直播是直接送出）
 *   - 留言：熱門／最新、置頂一則、創作者的愛心、回覆只有一層（YouTube）
 * 表情清單、哪些功能開著由片庫清單帶來（SITE.social，業主在管理端「社群」設定）。
 * 每一個操作都有過渡：面板從按下去的按鈕長出來、關掉時縮回去；反應的表情、新留言、刪掉的留言都是滑過去，不是瞬間換掉（Shell.morph）。
 * 要求減少動態的人：GIF 先放靜止的畫面（點一下才動），飄 emoji 改成原地淡入淡出。
 */
(function () {
  const { SITE, Shell, ICON } = window;
  const { esc, api, morph, lend, shown, toast, Member } = Shell;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const S = SITE.social || null;
  const ON = (k) => !!(S && S.on && S.on[k]);
  const QUICK = (S && S.quick) || [];
  const GROUPS = (S && S.emoji) || [];
  const MAX = (S && S.max) || 3;
  const MAXC = 500;                 // 一則留言最多幾個字（和 backend/social-rules.js 相同）
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const small = matchMedia('(max-width: 600px)');
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const initial = (name) => esc([...String(name || '?')][0] || '?');
  const vt = (s) => String(s).replace(/[^a-zA-Z0-9]/g, '-');
  const hex = (e) => [...e].map((c) => c.codePointAt(0).toString(16)).join('');
  const chars = (s) => [...String(s || '').trim()].length;
  // 什麼時候留的：一分鐘內「剛剛」、一小時內「幾分鐘前」、一天內「幾小時前」，再早寫日期（今年的不寫年）
  function ago(iso) {
    const t = Date.parse(iso), d = Date.now() - t;
    if (!(d >= 0)) return String(iso || '').slice(0, 10).replace(/-/g, '.');
    if (d < 60e3) return '剛剛';
    if (d < 3600e3) return `${Math.floor(d / 60e3)} 分鐘前`;
    if (d < 86400e3) return `${Math.floor(d / 3600e3)} 小時前`;
    const x = new Date(t), y = x.getFullYear() === new Date().getFullYear();
    return y ? `${x.getMonth() + 1} 月 ${x.getDate()} 日` : `${x.getFullYear()} 年 ${x.getMonth() + 1} 月 ${x.getDate()} 日`;
  }
  // 要登入才能做的事：還沒登入就打開登入視窗（從按下去的按鈕長出來），回傳 false
  const signedIn = (trigger) => { if (Member.get()) return true; Shell.openAuth('login', null, trigger); return false; };

  /* ---------- GIF 的畫法 ----------
     .mp4 的用影片播（無聲、循環，Telegram 的 GIF 其實就是這種小影片，比 GIF 省流量）；其他的用圖片。
     先照寬高留好位置，載入時不會跳。要求減少動態：影片不自己播，放靜止的那一張，點了才動 */
  const isMp4 = (g) => /\.mp4(\?|$)/i.test(g.src || '');
  function gifMedia(g, preview) {
    const src = preview && g.still ? g.still : g.src;
    if (/\.mp4(\?|$)/i.test(src)) return `<video src="${esc(src)}"${calm.matches ? '' : ' autoplay'} loop muted playsinline disablepictureinpicture disableremoteplayback preload="${calm.matches ? 'metadata' : 'auto'}" aria-hidden="true"></video>`;
    return `<img src="${esc(calm.matches && g.still && !preview ? g.still : src)}" alt="" loading="lazy" decoding="async">`;
  }
  function gifHtml(g, o = {}) {
    if (!g) return '';
    const w = g.w || 4, h = g.h || 3;
    return `<span class="sx-gif${o.cls ? ' ' + o.cls : ''}${calm.matches && isMp4(g) ? ' is-still' : ''}" style="aspect-ratio:${w}/${h};--w:${Math.min(w, 280)}px" role="img" aria-label="${esc(g.title || 'GIF')}">${gifMedia(g, false)}<i class="sx-gif__tag" aria-hidden="true">GIF</i></span>`;
  }

  /* ---------- 心情反應 ----------
     holder 是那一則本身（貼文、留言；它的 rx = { counts: [[表情, 人數]…], mine: [我按著的] }）。按了之後改的就是它，
     整頁重畫時拿到的也是新的。畫面上只換那一列，表情滑到新的位置（形變的名字只在換的那一列上，用完拿掉） */
  const REF = new Map();   // 對象（post:代號、comment:代號）→ holder
  const chipHtml = (target, e, n, mine, named) => `<button class="sx-chip${mine ? ' is-mine' : ''}" type="button" data-sx-rx="${esc(target)}" data-e="${esc(e)}" aria-pressed="${mine}" aria-label="${esc(e)}，${num(n)} 人${mine ? '，你按了' : ''}"${named ? ` style="view-transition-name:sxc-${vt(target)}-${hex(e)}"` : ''}><span class="sx-chip__e">${e}</span><span class="sx-chip__n">${num(n)}</span></button>`;
  function rxHtml(target, holder, more = '', named = false) {
    REF.set(target, holder);
    const rx = holder.rx || (holder.rx = { counts: [], mine: [] });
    // 業主關掉心情反應：大家的反應也不顯示（按不了的東西不要看起來像按鈕）
    const chips = ON('reactions') ? rx.counts.map(([e, n]) => chipHtml(target, e, n, rx.mine.includes(e), named)).join('') : '';
    const add = ON('reactions') ? `<button class="sx-add" type="button" data-sx-pick="${esc(target)}" aria-label="加上心情反應" title="加上心情反應"${named ? ` style="view-transition-name:sxa-${vt(target)}"` : ''}>${ICON('smile')}</button>` : '';
    return `<div class="sx-bar" data-sx-bar="${esc(target)}">${chips}${add}${more}</div>`;
  }
  // 只換一列（more：那一列後面的按鈕，原樣留著）
  function redrawBar(target) {
    const bar = $(`[data-sx-bar="${CSS.escape(target)}"]`);
    const h = REF.get(target);
    if (!bar || !h) return Promise.resolve();
    const more = $$(':scope > :not(.sx-chip):not(.sx-add)', bar).map((x) => x.outerHTML).join('');
    $$(':scope > .sx-chip, :scope > .sx-add', bar).forEach((c) => { c.style.viewTransitionName = c.classList.contains('sx-add') ? `sxa-${vt(target)}` : `sxc-${vt(target)}-${hex(c.dataset.e)}`; });
    return morph(() => {
      const now = $(`[data-sx-bar="${CSS.escape(target)}"]`);
      if (now) now.outerHTML = rxHtml(target, h, more, true);
    }, { flat: true }).then(() => { const now = $(`[data-sx-bar="${CSS.escape(target)}"]`); if (now) $$('.sx-chip, .sx-add', now).forEach((c) => { c.style.viewTransitionName = ''; }); });
  }
  // 自己按的先畫上去（不用等後台）；後台說不行再改回來
  function applyRx(rx, e, on) {
    const i = rx.counts.findIndex(([x]) => x === e);
    if (on) { if (!rx.mine.includes(e)) rx.mine.push(e); if (i >= 0) rx.counts[i] = [e, rx.counts[i][1] + 1]; else rx.counts.push([e, 1]); return; }
    rx.mine = rx.mine.filter((x) => x !== e);
    if (i >= 0) { const n = rx.counts[i][1] - 1; if (n > 0) rx.counts[i] = [e, n]; else rx.counts.splice(i, 1); }
  }
  async function toggleRx(target, e, trigger) {
    if (!ON('reactions') || !signedIn(trigger)) return;
    const h = REF.get(target);
    if (!h) return;
    const on = !h.rx.mine.includes(e);
    if (on && h.rx.mine.length >= MAX) { toast(`同一則最多 ${MAX} 種反應，先拿掉一個`); return; }
    const before = JSON.parse(JSON.stringify(h.rx));
    applyRx(h.rx, e, on);
    redrawBar(target);
    try {
      const r = await api('PUT', '/api/social/react', { target, emoji: e, on });
      const same = JSON.stringify(r.rx) === JSON.stringify(h.rx);
      h.rx = r.rx;
      if (!same) redrawBar(target);
    } catch (err) {
      h.rx = before;
      redrawBar(target);
      toast(err.message);
    }
  }

  /* ---------- 浮在上面的小面板（表情、GIF、更多、飄 emoji 的那一排） ----------
     從按下去的按鈕長出來（借形變的名字 sxpop 給按鈕，再交給面板），關掉時縮回去。手機寬度是從下面升起來的一張（is-sheet）。
     點面板外面、按 Esc 就關掉 */
  let pop = null;   // { el, trigger, kind, onPick, keep, … }
  function layer() {
    let l = $('#sx-layer');
    if (!l) { l = document.createElement('div'); l.id = 'sx-layer'; document.body.appendChild(l); }
    return l;
  }
  function place(el, trigger) {
    if (el.classList.contains('is-sheet') || !shown(trigger)) return;
    // 和按鈕的左邊對齊（往右長，不蓋到左邊的側欄）；右邊放不下就往左推，整個留在畫面裡
    const r = trigger.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, m = 8;
    const left = Math.min(Math.max(m, r.left - 4), innerWidth - w - m);
    let top = r.bottom + 6;
    if (top + h > innerHeight - m && r.top - 6 - h > m) top = r.top - 6 - h;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(Math.max(m, Math.min(top, innerHeight - h - m))) + 'px';
  }
  function openPop(trigger, kind, html, extra = {}) {
    if (pop && pop.trigger === trigger && pop.kind === kind) { closePop(); return null; }
    if (pop) closePop({ now: true });
    const sheet = small.matches && kind !== 'menu' && kind !== 'tray';
    const el = document.createElement('div');
    el.className = `sx-pop sx-pop--${kind}${sheet ? ' is-sheet' : ''}`;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', extra.label || '');
    el.tabIndex = -1;
    el.innerHTML = html;
    const dim = sheet ? Object.assign(document.createElement('div'), { className: 'sx-dim' }) : null;
    pop = { el, dim, trigger, kind, ...extra };
    const giveBack = lend(trigger, 'sxpop');
    morph(() => {
      giveBack();
      if (dim) layer().appendChild(dim);
      layer().appendChild(el);
      el.style.viewTransitionName = 'sxpop';
      place(el, trigger);
      if (window.Seg) window.Seg.init(el);
      if (extra.focus) { const f = $(extra.focus, el); if (f && !small.matches) f.focus({ preventScroll: true }); }
    }, { flat: true });
    return pop;
  }
  function closePop(o = {}) {
    if (!pop) return Promise.resolve();
    const { el, dim, trigger, onClose } = pop;
    pop = null;
    if (onClose) onClose();
    if (o.now) { el.remove(); if (dim) dim.remove(); return Promise.resolve(); }
    let giveBack = () => {};
    return morph(() => { el.remove(); if (dim) dim.remove(); giveBack = lend(trigger, 'sxpop'); }, { flat: true, flag: 'vt-close' }).then(() => giveBack());
  }
  // 點面板外面：關掉。用 click 而不是按下去的那一刻：面板正在長出來的那 0.4 秒內，按下去落在整頁上（過渡的圖層），
  // shell.js 會把這一下轉交給游標底下真正的東西，轉交之後才知道點的是哪裡（按得快的人也不會把剛打開的面板誤關）
  document.addEventListener('click', (e) => {
    if (!pop || e.target === document.documentElement || pop.el.contains(e.target) || pop.trigger.contains(e.target)) return;
    if (pop.dim && e.target === pop.dim) { closePop(); return; }
    closePop();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { e.stopPropagation(); closePop(); } }, true);
  addEventListener('resize', () => { if (pop) place(pop.el, pop.trigger); });
  addEventListener('scroll', () => { if (pop) place(pop.el, pop.trigger); }, { passive: true, capture: true });

  /* ---------- 表情面板 ----------
     mine：已經按著的（反應用，亮起來）。onPick(表情)：選了之後做什麼。keep：選了之後面板留著（在輸入框裡插表情時可以連選） */
  function emojiHtml(mine, title) {
    const b = (e, big) => `<button class="sx-e${big ? ' sx-e--big' : ''}${mine.includes(e) ? ' is-on' : ''}" type="button" data-sx-e="${esc(e)}" aria-label="${esc(e)}" aria-pressed="${mine.includes(e)}">${e}</button>`;
    return `${title ? `<p class="sx-pop__title">${esc(title)}</p>` : ''}
      <div class="sx-emo__quick">${QUICK.map((e) => b(e, true)).join('')}</div>
      <div class="sx-emo__all">${GROUPS.map(([name, list]) => `<p class="sx-emo__h">${esc(name)}</p><div class="sx-emo__grid">${list.map((e) => b(e)).join('')}</div>`).join('')}</div>`;
  }
  function openEmoji(trigger, { mine = [], onPick, keep = false, title = '' } = {}) {
    return openPop(trigger, 'emoji', emojiHtml(mine, title), { onPick, keep, label: title || '表情' });
  }

  /* ---------- 飄 emoji 的那一排（直播）：按一下飄一個，面板留著可以一直按 ---------- */
  const TRAY = ['❤️', '😂', '🔥', '👏', '🎉'].filter((e) => QUICK.includes(e) || GROUPS.some(([, l]) => l.includes(e)));
  function openTray(trigger, onPick) {
    return openPop(trigger, 'tray', `<div class="sx-tray">${TRAY.map((e) => `<button class="sx-e sx-e--big" type="button" data-sx-e="${esc(e)}" aria-label="飄一個 ${esc(e)}">${e}</button>`).join('')}</div>`, { onPick, keep: true, label: '飄 emoji' });
  }

  /* ---------- 更多（⋯）：置頂、愛心、刪除。刪除要按兩次 ---------- */
  function openMenu(trigger, items) {
    const html = `<div class="sx-menu">${items.map((it, i) => `<button class="sx-menu__item${it.danger ? ' is-danger' : ''}" type="button" data-sx-mi="${i}">${it.icon ? ICON(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('')}</div>`;
    return openPop(trigger, 'menu', html, { items, label: '更多動作' });
  }

  /* ---------- 飄 emoji：從畫面右下往上飄，一邊飄一邊淡掉 ----------
     host：要飄在哪一塊上面（直播的播放區）。要求減少動態：原地淡入淡出 */
  function burst(host, e, delay = 0) {
    if (!host || document.hidden) return;
    let lay = $(':scope > .sx-fly', host);
    if (!lay) { lay = document.createElement('div'); lay.className = 'sx-fly'; lay.setAttribute('aria-hidden', 'true'); host.appendChild(lay); }
    if (lay.childElementCount >= 40) return;
    const el = document.createElement('span');
    el.className = 'sx-fly__e';
    el.textContent = e;
    lay.appendChild(el);
    const H = lay.clientHeight || 300, dx = (Math.random() - 0.5) * 56, up = H * (0.5 + Math.random() * 0.35);
    const frames = calm.matches
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }]
      : [{ transform: 'translate(0, 0) scale(.5)', opacity: 0 }, { transform: `translate(${dx * 0.25}px, ${-up * 0.18}px) scale(1.15)`, opacity: 1, offset: 0.16 }, { transform: `translate(${dx}px, ${-up}px) scale(.9)`, opacity: 0 }];
    const run = el.animate(frames, { duration: calm.matches ? 900 : 1700 + Math.random() * 700, delay, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'both' });
    run.onfinish = run.oncancel = () => el.remove();
  }

  /* ---------- GIF 面板 ----------
     熱門與搜尋問我們的後台（GET /api/social/gifs；後台決定用站內 GIF 庫、KLIPY 或 GIPHY，金鑰不會到瀏覽器）；
     收藏的存在後台（跟著帳號走）；最近用過的存在這台瀏覽器。選了一張就交給 onPick，面板關掉 */
  const RECENT_KEY = 'oo.gif.recent';
  const keyOf = (g) => `${g.from}:${g.id}`;
  const G = { tab: 'trending', q: '', items: [], next: null, busy: false, note: '', from: (S && S.gifFrom) || 'site', saved: null, seq: 0, err: '' };
  const recent = () => { try { return (JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') || []).filter((g) => g && g.src && g.id); } catch (e) { return []; } };
  function remember(g) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([g, ...recent().filter((x) => keyOf(x) !== keyOf(g))].slice(0, 30))); } catch (e) { /* 不能存就算了 */ }
  }
  const FROM = { klipy: 'GIF 由 KLIPY 提供', giphy: 'GIF 由 GIPHY 提供', site: '站內的 GIF' };
  function cellHtml(g, i) {
    const on = !!(G.saved && G.saved.has(keyOf(g)));
    return `<div class="sx-cell" style="aspect-ratio:${g.w || 4}/${g.h || 3}">
      <button class="sx-cell__pick" type="button" data-sx-g="${i}" aria-label="${esc(g.title || 'GIF')}">${gifMedia(g, true)}</button>
      <button class="sx-cell__star${on ? ' is-on' : ''}" type="button" data-sx-star="${i}" aria-pressed="${on}" aria-label="${on ? '取消收藏' : '收藏這張'}" title="${on ? '取消收藏' : '收藏'}">${ICON('star')}</button></div>`;
  }
  function gridHtml() {
    if (G.err) return `<p class="sx-gifs__empty">${esc(G.err)}</p>`;
    if (!G.items.length && G.busy) return `<div class="sx-gifs__cols">${Array.from({ length: 9 }, (_, i) => `<div class="sx-cell is-skel" style="aspect-ratio:${[4 / 3, 1, 16 / 9][i % 3]}"></div>`).join('')}</div>`;
    if (!G.items.length) {
      const why = G.tab === 'saved' ? '還沒有收藏的 GIF。在 GIF 右上角按星星就會收進這裡。' : G.tab === 'recent' ? '還沒有用過 GIF。' : G.q ? `找不到「${G.q}」的 GIF，換個字試試。` : G.from === 'site' ? '站內還沒有 GIF。' : '現在找不到 GIF。';
      return `<p class="sx-gifs__empty">${esc(why)}</p>`;
    }
    return `<div class="sx-gifs__cols">${G.items.map(cellHtml).join('')}</div>${G.next && G.tab === 'trending' ? '<div class="sx-gifs__more" data-sx-gmore></div>' : ''}`;
  }
  const footHtml = () => `${G.note ? `<span>${esc(G.note)}</span>` : ''}<span>${esc(FROM[G.from] || FROM.site)}</span>`;
  function panelHtml() {
    const tabs = [['trending', G.q ? '搜尋' : '熱門'], ['saved', '收藏'], ['recent', '最近']];
    return `<div class="sx-gifs__top">
        <label class="sx-gifs__search">${ICON('search')}<input type="search" data-sx-gq value="${esc(G.q)}" placeholder="搜尋 GIF" aria-label="搜尋 GIF" autocomplete="off" enterkeyhint="search"></label>
        <div class="seg sx-gifs__tabs" data-name="sx-gtab" role="tablist" aria-label="GIF 的分頁"><span class="seg__blob"></span>${tabs.map(([k, n]) => `<button class="seg__item${G.tab === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${G.tab === k}">${n}</button>`).join('')}</div>
      </div>
      <div class="sx-gifs__grid" data-sx-ggrid>${gridHtml()}</div>
      <p class="sx-gifs__foot" data-sx-gfoot>${footHtml()}</p>`;
  }
  // 只換格子那一塊：新的格子淡進來（social.css），面板本身不動
  function drawGrid() {
    if (!pop || pop.kind !== 'gif') return;
    const grid = $('[data-sx-ggrid]', pop.el), foot = $('[data-sx-gfoot]', pop.el);
    if (grid) grid.innerHTML = gridHtml();
    if (foot) foot.innerHTML = footHtml();
    const tab = $('.sx-gifs__tabs .seg__item[data-value="trending"]', pop.el);
    if (tab) tab.textContent = G.q ? '搜尋' : '熱門';
    watchMore();
  }
  let io = null;
  function watchMore() {
    if (io) io.disconnect();
    const s = pop && $('[data-sx-gmore]', pop.el);
    if (!s || !window.IntersectionObserver) return;
    io = new IntersectionObserver((list) => { if (list.some((x) => x.isIntersecting)) fetchGifs(true); }, { root: $('[data-sx-ggrid]', pop.el), rootMargin: '200px' });
    io.observe(s);
  }
  async function fetchGifs(more = false) {
    if (more && (G.busy || !G.next)) return;
    const mine = ++G.seq;
    G.err = '';
    if (G.tab === 'recent') { G.items = recent(); G.next = null; G.busy = false; drawGrid(); return; }
    G.busy = true;
    if (!more) { G.items = []; G.next = null; }
    drawGrid();
    try {
      const q = G.tab === 'saved' ? '?tab=saved' : `?q=${encodeURIComponent(G.q)}${more && G.next ? '&pos=' + encodeURIComponent(G.next) : ''}`;
      const r = await api('GET', '/api/social/gifs' + q);
      if (mine !== G.seq) return;
      G.items = more ? [...G.items, ...r.items] : r.items;
      G.next = r.next || null;
      if (G.tab !== 'saved') { G.from = r.from || G.from; G.note = r.note || ''; }
      if (G.tab === 'saved') G.saved = new Set(r.items.map(keyOf));
    } catch (e) {
      if (mine !== G.seq) return;
      G.err = e.message;
    }
    G.busy = false;
    drawGrid();
  }
  async function loadSaved() {
    try { const r = await api('GET', '/api/social/gifs?tab=saved'); G.saved = new Set(r.items.map(keyOf)); if (pop && pop.kind === 'gif') $$('[data-sx-star]', pop.el).forEach((b) => { const g = G.items[Number(b.dataset.sxStar)]; const on = !!(g && G.saved.has(keyOf(g))); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }); } catch (e) { /* 沒拿到就先都不亮 */ }
  }
  function openGif(trigger, { onPick } = {}) {
    if (!ON('gif') || !signedIn(trigger)) return null;
    G.tab = 'trending';
    G.q = '';
    const p = openPop(trigger, 'gif', panelHtml(), { onPick, label: 'GIF', focus: '[data-sx-gq]' });
    if (p) { fetchGifs(); if (!G.saved) loadSaved(); }
    return p;
  }
  async function star(g, btn) {
    const on = !(G.saved && G.saved.has(keyOf(g)));
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
    try {
      await api('PUT', '/api/social/gifs/saved', { gif: g, on });
      if (!G.saved) G.saved = new Set();
      if (on) G.saved.add(keyOf(g)); else G.saved.delete(keyOf(g));
      toast(on ? '收進「收藏」了' : '從「收藏」拿掉了');
    } catch (e) { btn.classList.toggle('is-on', !on); btn.setAttribute('aria-pressed', String(!on)); toast(e.message); }
  }
  let typing = 0;
  document.addEventListener('input', (e) => {
    if (!pop || pop.kind !== 'gif' || !e.target.matches('[data-sx-gq]')) return;
    clearTimeout(typing);
    typing = setTimeout(() => {
      G.q = e.target.value.trim().slice(0, 60);
      if (G.tab !== 'trending') { G.tab = 'trending'; const seg = $('.sx-gifs__tabs', pop.el); if (seg) $('.seg__item[data-value="trending"]', seg).click(); return; }
      fetchGifs();
    }, 350);
  });
  document.addEventListener('seg:change', (e) => {
    if (e.detail.name === 'sx-gtab' && pop && pop.kind === 'gif') { G.tab = e.detail.value; fetchGifs(); return; }
    if (e.detail.name === 'sx-sort') { const box = e.target.closest('[data-sx-thread]'); if (box) { const s = st(box.dataset.sxThread); s.sort = e.detail.value; load(s.on, { redraw: true }); } }
  });

  /* ---------- 留言串 ----------
     on：留在哪裡（post:貼文代號、video:影片代號）。這裡記著每一串的內容，整頁重畫時照樣畫回來（打到一半的字也還在）。
     呼叫的人把 threadHtml 放進頁面，再呼叫 mount：還沒讀過的那幾串向後台要 */
  const T = new Map();
  function st(on) {
    if (!T.has(on)) T.set(on, { on, sort: 'top', items: null, next: null, total: 0, can: {}, open: true, busy: false, err: '', code: '', reps: new Map(), draft: { text: '', gif: null }, rto: null, rdraft: { text: '', gif: null }, sending: false, shown: false, talk: null });
    return T.get(on);
  }
  const findIn = (s, id) => {
    const top = (s.items || []).find((c) => c.id === id);
    if (top) return { c: top, parent: null };
    for (const [pid, r] of s.reps) { const c = (r.items || []).find((x) => x.id === id); if (c) return { c, parent: (s.items || []).find((x) => x.id === pid) || null }; }
    return { c: null, parent: null };
  };
  function formHtml(on, parent) {
    const s = st(on), d = parent ? s.rdraft : s.draft, key = parent ? `${on}|${parent}` : on;
    const me = Member.get(), n = chars(d.text), ok = (n || d.gif) && n <= MAXC && !s.sending;
    return `<form class="sx-form${parent ? ' sx-form--reply' : ''}" data-sx-form="${esc(key)}"${parent ? ` style="view-transition-name:sxf-${vt(parent)}"` : ''}>
      <span class="sx-face" aria-hidden="true">${initial(me && me.name)}</span>
      <div class="sx-form__box">
        ${d.gif ? `<div class="sx-form__gif">${gifHtml(d.gif)}<button class="sx-form__ungif" type="button" data-sx-ungif="${esc(key)}" aria-label="拿掉這張 GIF">${ICON('x')}</button></div>` : ''}
        <textarea class="sx-form__text" data-sx-text="${esc(key)}" rows="1" placeholder="${parent && s.rto ? `回覆 ${esc(s.rto.name)}…` : '留個言…'}" aria-label="${parent ? '回覆的內容' : '留言的內容'}">${esc(d.text)}</textarea>
        <div class="sx-form__bar">
          <button class="sx-tool" type="button" data-sx-emo="${esc(key)}" aria-label="插入表情" title="表情">${ICON('smile')}</button>
          ${ON('gif') ? `<button class="sx-tool sx-tool--gif" type="button" data-sx-gifbtn="${esc(key)}" aria-label="放一張 GIF" title="GIF">GIF</button>` : ''}
          <span class="sx-form__n${n > MAXC ? ' is-over' : ''}" data-sx-n${n > MAXC - 50 ? '' : ' hidden'}>${num(n)} / ${num(MAXC)}</span>
          ${parent ? `<button class="text-btn sx-form__cancel" type="button" data-sx-cancel="${esc(on)}">取消</button>` : ''}
          <button class="sx-send" type="submit"${ok ? '' : ' disabled'}>${parent ? '回覆' : '留言'}</button>
        </div>
      </div>
    </form>`;
  }
  function itemHtml(on, c, top) {
    const s = st(on), can = s.can || {};
    if (c.removed) return `<article class="sx-c is-gone" data-sx-c="${esc(c.id)}" style="view-transition-name:sxk-${vt(c.id)}"><span class="sx-face" aria-hidden="true"></span><div class="sx-c__main"><p class="sx-c__gone">這則留言已經刪除</p>${top ? repliesHtml(on, c) : ''}</div></article>`;
    const reply = can.comment ? `<button class="sx-act" type="button" data-sx-reply="${esc(c.id)}" data-on="${esc(on)}">${ICON('reply')}<span>回覆</span></button>` : '';
    const more = can.moderate || c.mine ? `<button class="sx-act sx-act--more" type="button" data-sx-more="${esc(c.id)}" data-on="${esc(on)}" aria-label="更多動作" title="更多">${ICON('more')}</button>` : '';
    const body = c.body || c.replyTo ? `<p class="sx-c__body">${c.replyTo ? `<span class="sx-c__to">@${esc(c.replyTo)}</span> ` : ''}${esc(c.body)}</p>` : '';
    return `<article class="sx-c${c.pinned ? ' is-pinned' : ''}" data-sx-c="${esc(c.id)}" style="view-transition-name:sxk-${vt(c.id)}">
      <span class="sx-face${c.creator ? ' is-creator' : ''}" aria-hidden="true">${initial(c.author)}</span>
      <div class="sx-c__main">
        ${c.pinned ? `<p class="sx-c__pin">${ICON('pin')}置頂</p>` : ''}
        <header class="sx-c__head"><b>${esc(c.author)}</b>${c.creator ? '<span class="sx-tag">創作者</span>' : ''}<time datetime="${esc(c.at)}" title="${esc(String(c.at).slice(0, 16).replace('T', ' '))}">${esc(ago(c.at))}</time></header>
        ${body}${c.gif ? gifHtml(c.gif, { cls: 'sx-c__gif' }) : ''}
        ${c.hearted ? `<p class="sx-c__heart">${ICON('heart')}<span>創作者按了愛心</span></p>` : ''}
        ${rxHtml('comment:' + c.id, c, reply + more)}
        ${top ? repliesHtml(on, c) : ''}
      </div>
    </article>`;
  }
  function repliesHtml(on, c) {
    const s = st(on), r = s.reps.get(c.id), open = !!(r && r.open && r.items);
    const toggle = c.replies ? `<button class="sx-replies__toggle" type="button" data-sx-replies="${esc(c.id)}" data-on="${esc(on)}" aria-expanded="${open}">${ICON('chevD')}<span>${open ? '收起回覆' : `${num(c.replies)} 則回覆`}</span></button>` : '';
    const list = open ? `<div class="sx-replies">${r.items.map((x) => itemHtml(on, x, false)).join('')}${r.next ? `<button class="text-btn sx-replies__more" type="button" data-sx-rmore="${esc(c.id)}" data-on="${esc(on)}">更多回覆</button>` : ''}</div>` : '';
    const form = s.rto && s.rto.parent === c.id ? formHtml(on, c.id) : '';
    return toggle + list + form;
  }
  // 一整串。o.flat：放在貼文下面（不要大標題、四周的留白小一點）
  function threadHtml(on, o = {}) {
    const s = st(on);
    s.shown = true;
    if (o.flat !== undefined) s.flat = !!o.flat;
    const can = s.can || {};
    const head = `<div class="sx-head"><h3>留言${s.total ? `<span>${num(s.total)}</span>` : ''}</h3>${s.items && s.items.length > 1 ? `<div class="seg seg--sm sx-sort" data-name="sx-sort" role="tablist" aria-label="留言的排法"><span class="seg__blob"></span>${[['top', '熱門'], ['new', '最新']].map(([k, n]) => `<button class="seg__item${s.sort === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${s.sort === k}">${n}</button>`).join('')}</div>` : ''}</div>`;
    let body;
    if (s.items === null) body = `<div class="sx-skel" aria-label="讀取中"><span></span><span></span></div>`;
    else if (s.code === 'locked' || s.code === 'login') body = `<p class="sx-note">${s.code === 'login' ? '登入之後才看得到這裡的留言。' : '看得到這支影片的人才看得到留言。'}</p>`;
    else if (s.code === 'error') body = `<p class="sx-note">${esc(s.err)} <button class="text-btn" type="button" data-sx-retry="${esc(on)}">再試一次</button></p>`;
    else {
      const form = !s.open ? '<p class="sx-note">留言暫時關閉。</p>' : can.comment ? formHtml(on, null) : Member.get() ? '' : `<button class="sx-login" type="button" data-sx-login>${ICON('chat')}<span>登入後留言</span></button>`;
      const list = s.items.length ? `<div class="sx-list">${s.items.map((c) => itemHtml(on, c, true)).join('')}</div>` : s.open ? '<p class="sx-note sx-note--first">還沒有人留言，來當第一個吧。</p>' : '';
      body = form + list + (s.next ? `<button class="sx-loadmore" type="button" data-sx-lmore="${esc(on)}">看更多留言</button>` : '');
    }
    return `<div class="sx-thread${s.flat ? ' sx-thread--flat' : ''}" data-sx-thread="${esc(on)}" style="view-transition-name:sxt-${vt(on)}">${head}${body}</div>`;
  }
  // 打到一半的那一格：整串重畫之後，游標放回原本的位置
  function keepFocus(change) {
    const a = document.activeElement, key = a && a.dataset ? a.dataset.sxText : null;
    const at = key ? [a.selectionStart, a.selectionEnd] : null;
    change();
    if (!key) return;
    const b = $(`[data-sx-text="${CSS.escape(key)}"]`);
    if (b) { b.focus({ preventScroll: true }); try { b.setSelectionRange(at[0], at[1]); } catch (e) { /* 不是文字框 */ } grow(b); }
  }
  function redraw(on, animate = true) {
    const swap = () => keepFocus(() => {
      const el = $(`[data-sx-thread="${CSS.escape(on)}"]`);
      if (el) { el.outerHTML = threadHtml(on); const now = $(`[data-sx-thread="${CSS.escape(on)}"]`); if (now && window.Seg) window.Seg.init(now); $$('.sx-form__text', now).forEach(grow); }
    });
    if (!animate) { swap(); return Promise.resolve(); }
    return morph(swap, { flat: true });
  }
  // 貼文的「留言 N」跟著變
  function setTotal(s) {
    if (s.talk) { s.talk.comments = s.total; const b = $(`[data-sx-talk="${CSS.escape(s.on)}"] .sx-talk__n`); if (b) b.textContent = s.total ? num(s.total) : ''; }
  }
  async function load(on, o = {}) {
    const s = st(on);
    if (s.busy) return;
    s.busy = true;
    try {
      const more = !!o.more && s.next;
      const r = await api('GET', `/api/social/comments?on=${encodeURIComponent(on)}&sort=${s.sort}${more ? '&offset=' + encodeURIComponent(s.next) : ''}`);
      s.items = more ? [...(s.items || []), ...r.items] : r.items;
      if (!more) s.reps = new Map();
      Object.assign(s, { next: r.next, total: r.total, can: r.can || {}, open: r.open !== false, err: '', code: '' });
      setTotal(s);
    } catch (e) {
      s.err = e.message;
      s.code = e.status === 401 ? 'login' : e.status === 403 ? 'locked' : 'error';
      if (!o.more) s.items = [];
    }
    s.busy = false;
    if (o.redraw !== false) await redraw(on);
  }
  // 頁面放上留言串之後呼叫：還沒讀過的向後台要；分段切換（熱門／最新）接上
  function mount(root) {
    $$('[data-sx-thread]', root).forEach((el) => {
      const s = st(el.dataset.sxThread);
      if (window.Seg) window.Seg.init(el);
      $$('.sx-form__text', el).forEach(grow);
      if (s.items === null && !s.busy) load(s.on);
    });
  }

  /* ---------- 貼文下面的「留言 N」：打開、收起那一則的留言串（在那一列下面展開） ---------- */
  const OPEN = new Set();
  function talkBtn(on, holder) {
    const s = st(on);
    s.talk = holder;
    if (!s.items) s.total = holder.comments || 0;
    const open = OPEN.has(on), n = holder.comments || 0;
    return `<button class="sx-act sx-talk${open ? ' is-on' : ''}" type="button" data-sx-talk="${esc(on)}" aria-expanded="${open}">${ICON('chat')}<span>留言</span><span class="sx-talk__n">${n ? num(n) : ''}</span></button>`;
  }
  const isOpen = (on) => OPEN.has(on);
  async function toggleTalk(on, btn) {
    if (OPEN.has(on)) {
      OPEN.delete(on);
      return morph(() => { const el = $(`[data-sx-thread="${CSS.escape(on)}"]`); if (el) el.remove(); const b = $(`[data-sx-talk="${CSS.escape(on)}"]`); if (b) { b.classList.remove('is-on'); b.setAttribute('aria-expanded', 'false'); } }, { flat: true });
    }
    const s = st(on);
    btn.classList.add('is-busy');
    if (s.items === null || s.code) await load(on, { redraw: false });
    btn.classList.remove('is-busy');
    OPEN.add(on);
    return morph(() => {
      const b = $(`[data-sx-talk="${CSS.escape(on)}"]`), host = b && b.closest('[data-sx-bar]');
      if (b) { b.classList.add('is-on'); b.setAttribute('aria-expanded', 'true'); }
      if (host && !$(`[data-sx-thread="${CSS.escape(on)}"]`)) host.insertAdjacentHTML('afterend', threadHtml(on, { flat: true }));
      mount(host ? host.parentElement : document);
    }, { flat: true });
  }

  /* ---------- 輸入框：跟著內容長高，字數快到上限時才顯示 ---------- */
  function grow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 240) + 'px'; }
  const draftOf = (key) => { const [on, parent] = key.split('|'); const s = st(on); return { s, on, parent: parent || null, d: parent ? s.rdraft : s.draft }; };
  function syncForm(form, key) {
    const { s, d } = draftOf(key), n = chars(d.text);
    const go = $('.sx-send', form), cnt = $('[data-sx-n]', form);
    if (go) go.disabled = !((n || d.gif) && n <= MAXC) || s.sending;
    if (cnt) { cnt.textContent = `${num(n)} / ${num(MAXC)}`; cnt.hidden = n <= MAXC - 50; cnt.classList.toggle('is-over', n > MAXC); }
  }
  document.addEventListener('input', (e) => {
    const t = e.target.closest('[data-sx-text]');
    if (!t) return;
    draftOf(t.dataset.sxText).d.text = t.value;
    grow(t);
    syncForm(t.closest('form'), t.dataset.sxText);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target.closest && e.target.closest('[data-sx-text]');
    // ⌘／Ctrl + Enter 送出（一般的 Enter 是換行：留言可以換行）
    if (t && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); t.closest('form').requestSubmit(); }
  });
  // 在游標的位置插一個表情
  function insertAt(t, text) {
    const a = t.selectionStart ?? t.value.length, b = t.selectionEnd ?? a;
    t.value = t.value.slice(0, a) + text + t.value.slice(b);
    const at = a + text.length;
    t.setSelectionRange(at, at);
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function send(form) {
    const key = form.dataset.sxForm, { s, on, parent, d } = draftOf(key);
    const go = $('.sx-send', form);
    if (s.sending || !signedIn(go)) return;
    if (!chars(d.text) && !d.gif) return;
    s.sending = true;
    if (go) go.disabled = true;
    try {
      const { comment } = await api('POST', '/api/social/comments', { on, body: d.text, gif: d.gif || undefined, parent: parent && s.rto ? s.rto.id : undefined });
      s.total += 1;
      setTotal(s);
      if (parent) {
        const top = (s.items || []).find((c) => c.id === parent);
        const r = s.reps.get(parent) || { items: null, next: null, open: false };
        if (top) top.replies = (top.replies || 0) + 1;
        // 回覆讀過了：接在最後面；還沒讀過：整串讀一次（剛送出的那一則也在裡面）
        if (r.items) r.items = [...r.items, comment];
        else { try { const x = await api('GET', `/api/social/replies?of=${encodeURIComponent(parent)}`); r.items = x.items; r.next = x.next; } catch (e2) { r.items = [comment]; } }
        r.open = true;
        s.reps.set(parent, r);
        s.rdraft = { text: '', gif: null };
        s.rto = null;
      } else {
        s.items = [comment, ...(s.items || [])];
        s.draft = { text: '', gif: null };
      }
      s.sending = false;
      const t = $(`[data-sx-text="${CSS.escape(key)}"]`);
      if (t) { t.value = ''; t.blur(); }
      await redraw(on);
      toast(parent ? '回覆送出了' : '留言送出了');
    } catch (err) {
      s.sending = false;
      if (go) go.disabled = false;
      toast(err.message);
    }
  }
  // 打開一則的回覆（第一次向後台要）
  async function openReplies(on, id, more = false) {
    const s = st(on), r = s.reps.get(id) || { items: null, next: null, open: false };
    if (r.open && !more) { r.open = false; s.reps.set(id, r); return redraw(on); }
    if (!r.items || more) {
      try {
        const x = await api('GET', `/api/social/replies?of=${encodeURIComponent(id)}${more && r.next ? '&offset=' + encodeURIComponent(r.next) : ''}`);
        r.items = more && r.items ? [...r.items, ...x.items] : x.items;
        r.next = x.next;
      } catch (e) { toast(e.message); return; }
    }
    r.open = true;
    s.reps.set(id, r);
    return redraw(on);
  }
  // 回覆某一則：輸入框出現在那一串的最下面；回覆的是一則回覆時，記下要 @ 誰
  function startReply(on, id) {
    const s = st(on), { c, parent } = findIn(s, id);
    if (!c) return;
    const top = parent || c;
    s.rto = { parent: top.id, id: c.id, name: c.author };
    return redraw(on).then(() => { const t = $(`[data-sx-text="${CSS.escape(on + '|' + top.id)}"]`); if (t) t.focus({ preventScroll: false }); });
  }
  // ⋯ 裡面的動作：置頂（這裡的創作者、業主）、愛心（這裡的創作者）、刪除（自己、這裡的創作者、業主）
  function moreFor(on, id, trigger) {
    const s = st(on), { c, parent } = findIn(s, id), can = s.can || {};
    if (!c) return;
    const items = [];
    if (!parent && (can.owner || can.moderate)) items.push({ label: c.pinned ? '取消置頂' : '置頂這則', icon: 'pin', run: () => pin(on, c) });
    if (can.owner) items.push({ label: c.hearted ? '收回愛心' : '按愛心', icon: 'heart', run: () => heart(on, c) });
    if (c.mine || can.moderate) items.push({ label: '刪除', icon: 'x', danger: true, confirm: '再按一次刪除', run: () => remove(on, c, parent) });
    if (!items.length) return;
    openMenu(trigger, items);
  }
  async function pin(on, c) {
    const s = st(on), want = !c.pinned;
    try {
      await api('PUT', `/api/social/comments/${encodeURIComponent(c.id)}/pin`, { on: want });
      for (const x of s.items) x.pinned = want && x.id === c.id;
      if (want) s.items = [c, ...s.items.filter((x) => x.id !== c.id)];
      await redraw(on);
      toast(want ? '置頂了' : '取消置頂了');
    } catch (e) { toast(e.message); }
  }
  async function heart(on, c) {
    const want = !c.hearted;
    try { await api('PUT', `/api/social/comments/${encodeURIComponent(c.id)}/heart`, { on: want }); c.hearted = want; await redraw(on); } catch (e) { toast(e.message); }
  }
  async function remove(on, c, parent) {
    const s = st(on);
    try {
      await api('DELETE', `/api/social/comments/${encodeURIComponent(c.id)}`);
      s.total = Math.max(0, s.total - 1);
      setTotal(s);
      if (parent) {
        const r = s.reps.get(parent.id);
        if (r && r.items) r.items = r.items.filter((x) => x.id !== c.id);
        parent.replies = Math.max(0, (parent.replies || 0) - 1);
        if (parent.removed && !parent.replies) s.items = s.items.filter((x) => x.id !== parent.id);
      } else if (c.replies) Object.assign(c, { removed: true, body: '', gif: null, author: '', pinned: false });
      else s.items = s.items.filter((x) => x.id !== c.id);
      document.documentElement.classList.add('pt-del');
      await redraw(on);
      document.documentElement.classList.remove('pt-del');
      toast('刪除了');
    } catch (e) { toast(e.message); }
  }

  /* ---------- 點擊 ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target;
    // 面板裡面
    if (pop && pop.el.contains(t)) {
      // 選了之後面板要收起來的：先縮回按鈕，縮完才換上新的樣子（兩段過渡同時跑，後一段會把前一段蓋掉，看起來就是瞬間跳過去）
      const em = t.closest('[data-sx-e]');
      if (em) {
        const pick = pop.onPick, e2 = em.dataset.sxE;
        if (pop.keep) {
          if (pick) pick(e2, em);
          if (pop && pop.kind === 'tray') { em.classList.remove('is-pop'); void em.offsetWidth; em.classList.add('is-pop'); }
          return;
        }
        closePop().then(() => { if (pick) pick(e2, em); });
        return;
      }
      const g = t.closest('[data-sx-g]');
      if (g) { const gif = G.items[Number(g.dataset.sxG)]; if (gif) { remember(gif); const pick = pop.onPick; closePop().then(() => { if (pick) pick(gif); }); } return; }
      const sb = t.closest('[data-sx-star]');
      if (sb) { const gif = G.items[Number(sb.dataset.sxStar)]; if (gif) star(gif, sb); return; }
      const mi = t.closest('[data-sx-mi]');
      if (mi) {
        const it = pop.items[Number(mi.dataset.sxMi)];
        if (!it) return;
        if (it.confirm && !mi.classList.contains('is-armed')) { mi.classList.add('is-armed'); $('span', mi).textContent = it.confirm; return; }
        closePop().then(() => it.run());
      }
      return;
    }
    const chip = t.closest('[data-sx-rx]');
    if (chip) { toggleRx(chip.dataset.sxRx, chip.dataset.e, chip); return; }
    const add = t.closest('[data-sx-pick]');
    if (add) {
      const target = add.dataset.sxPick, h = REF.get(target);
      if (!signedIn(add)) return;
      openEmoji(add, { mine: h ? h.rx.mine : [], title: `心情反應（最多 ${MAX} 種）`, onPick: (em) => toggleRx(target, em, add) });
      return;
    }
    const talk = t.closest('[data-sx-talk]');
    if (talk) { toggleTalk(talk.dataset.sxTalk, talk); return; }
    if (t.closest('[data-sx-login]')) { Shell.openAuth('login', null, t.closest('[data-sx-login]')); return; }
    const retry = t.closest('[data-sx-retry]');
    if (retry) { const s = st(retry.dataset.sxRetry); s.items = null; s.code = ''; redraw(s.on, false); load(s.on); return; }
    const lm = t.closest('[data-sx-lmore]');
    if (lm) { lm.disabled = true; load(lm.dataset.sxLmore, { more: true }); return; }
    const rp = t.closest('[data-sx-replies]');
    if (rp) { openReplies(rp.dataset.on, rp.dataset.sxReplies); return; }
    const rm = t.closest('[data-sx-rmore]');
    if (rm) { rm.disabled = true; openReplies(rm.dataset.on, rm.dataset.sxRmore, true); return; }
    const re = t.closest('[data-sx-reply]');
    if (re) { if (signedIn(re)) startReply(re.dataset.on, re.dataset.sxReply); return; }
    const mo = t.closest('[data-sx-more]');
    if (mo) { moreFor(mo.dataset.on, mo.dataset.sxMore, mo); return; }
    const cancel = t.closest('[data-sx-cancel]');
    if (cancel) { const s = st(cancel.dataset.sxCancel); s.rto = null; s.rdraft = { text: '', gif: null }; redraw(s.on); return; }
    const emo = t.closest('[data-sx-emo]');
    if (emo) {
      const key = emo.dataset.sxEmo;
      openEmoji(emo, { keep: true, onPick: (em) => { const box = $(`[data-sx-text="${CSS.escape(key)}"]`); if (box) insertAt(box, em); } });
      return;
    }
    const gb = t.closest('[data-sx-gifbtn]');
    if (gb) {
      const key = gb.dataset.sxGifbtn;
      openGif(gb, { onPick: (gif) => { const { on, d } = draftOf(key); d.gif = gif; redraw(on).then(() => { const box = $(`[data-sx-text="${CSS.escape(key)}"]`); if (box) box.focus({ preventScroll: true }); }); } });
      return;
    }
    const ug = t.closest('[data-sx-ungif]');
    if (ug) { const { on, d } = draftOf(ug.dataset.sxUngif); d.gif = null; redraw(on); return; }
    // 要求減少動態時，GIF 是靜止的：點一下才動
    const still = t.closest('.sx-gif.is-still');
    if (still) { const v = $('video', still); if (v) { if (v.paused) v.play().catch(() => {}); else v.pause(); } }
  });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-sx-form]');
    if (!form) return;
    e.preventDefault();
    send(form);
  });
  // 登入、登出之後：每一串能不能留言、我按過的反應都不一樣了，畫面上的那幾串重新讀
  document.addEventListener('member:change', () => {
    for (const s of T.values()) {
      s.can = {};
      s.rto = null;
      if ($(`[data-sx-thread="${CSS.escape(s.on)}"]`)) load(s.on); else s.items = null;
    }
  });

  window.Social = {
    on: ON, MAX, QUICK,
    rxHtml, chipHtml, gifHtml, applyRx,
    openEmoji, openGif, openTray, openMenu, closePop, isPop: () => !!pop,
    threadHtml, mount, talkBtn, isOpen,
    // 重新讀一串（看得到的東西變了：登入、買了方案）。不在畫面上的，下次放上去時再讀
    refresh(on) { const s = st(on); if ($(`[data-sx-thread="${CSS.escape(on)}"]`)) load(on); else s.items = null; },
    burst,
  };
})();
