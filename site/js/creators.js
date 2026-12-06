/*
 * 創作者清單（業主版-FR-003）：creators.html，側欄的「創作者」
 * ------------------------------------------------------------
 * 每位創作者一張卡片：封面（他最新一支影片的圖）、頭像、名稱、幾支影片與幾個方案、介紹的前兩行。
 * 創作者自己放了封面、頭像（業主版-FR-013 查核點 2）就用他放的：封面取代最新影片的圖，頭像取代名稱的第一個字。
 * 登入的人另外看得到（封面左上角的小標籤）：這是你、追蹤中、目前用的方案到哪一天。
 * 名稱、影片、方案先用片庫清單畫出來（換頁的過渡才接得上）；介紹、追蹤、我的方案向後台要，到了再換上（有過渡）。
 * 介紹先留好兩行的位置、標籤疊在封面上：資料到的時候卡片不會長高，下面的卡片不會跳。
 * 最下面：申請成為創作者（訪客先註冊；審核中寫明；已經是創作者就不出現）。
 * 卡片的頭像與名稱有自己的形變名字（cav-代號、cname-代號）：按下去換到創作者頁時，飛到那一頁開頭的頭像與名稱。
 *
 * 我追蹤的（業主版-FR-015）：登入的會員在標題旁邊有「全部／我追蹤的」切換。「我追蹤的」只列我追蹤的創作者，新追蹤的在前；
 * 網址是 creators.html?show=following（「我的」那一頁「追蹤中」的「看全部」連到這裡）。取消追蹤照舊在創作者頁按「追蹤中」。
 *
 * 業主版-FR-023：標題下面多一列工具——搜尋框（依名稱即時篩選，卡片移到新位置）與「直播」（到直播清單 live.html，有人在播時帶紅點；
 * 手機沒有側欄，以前沒人開播時到不了直播清單）。手機版面的卡片縮矮（樣式在 css/me.css），一個畫面至少看得到兩位。
 */
(function () {
  const { SITE, Shell, ICON } = window;
  const { esc, api, morph, pic, Member } = Shell;
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const app = document.querySelector('#app');
  let about = {};       // 創作者代號 → 介紹（GET /api/creators）
  let follows = null;   // 我追蹤的創作者代號（Set）；訪客是 null
  let holds = {};       // 創作者代號 → 我目前用的方案 { name, end, life }
  let followOrder = []; // 我追蹤的創作者代號，新追蹤的在前（業主版-FR-015）
  // 現在看的是全部，還是只看我追蹤的（只有登入的會員能切到「我追蹤的」）
  let show = new URLSearchParams(location.search).get('show') === 'following' ? 'following' : 'all';
  let find = '';        // 搜尋框裡的字：只留名稱裡有這些字的創作者
  const canFilter = () => !!(SITE.auth && Member.get());

  const date = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  const videosOf = (id) => SITE.videos.filter((v) => v.creator === id);
  // 側欄與手機底部的「創作者」亮起來（登入、登出時側欄會重畫，再標一次）
  const markNav = () => { $$('[data-nav="creators"]').forEach((a) => a.classList.add('is-on')); Shell.placeInk(); };

  function cardHtml(c) {
    // 幾個方案：只算現在有在賣的（業主版-FR-026，SITE.plansOnSale：片庫清單的 plans[].sale）
    const vids = videosOf(c.id), n = SITE.plansOnSale(c.id).length;
    const mine = !!(SITE.club && SITE.club.creator && SITE.club.creator.id === c.id);
    const h = holds[c.id];
    const tags = [
      mine ? '這是你' : '',
      follows && follows.has(c.id) ? '追蹤中' : '',
      h ? `${h.name} · ${h.life ? '永久' : '到 ' + date(h.end)}` : '',
    ].filter(Boolean);
    const facts = [vids.length ? `${vids.length} 支影片` : '還沒有影片', n ? `${n} 個方案` : ''].filter(Boolean).join(' · ');
    return `<a class="ccard" href="creator.html?id=${encodeURIComponent(c.id)}" data-creator-card="${esc(c.id)}">
      <div class="thumb ccard__cover${c.cover || vids[0] ? '' : ' is-empty'}">${c.cover ? `<img src="${esc(c.cover)}" alt="" loading="lazy" decoding="async">` : vids[0] ? pic(vids[0]) : ICON('film')}${tags.length ? `<span class="ccard__tags">${tags.map((t) => `<span class="ccard__tag">${esc(t)}</span>`).join('')}</span>` : ''}</div>
      <div class="ccard__row">
        <span class="ccard__avatar${c.avatar ? ' has-pic' : ''}" style="view-transition-name:cav-${esc(c.id)}" aria-hidden="true">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" decoding="async">` : esc((c.name || '?').slice(0, 1))}</span>
        <div class="ccard__text">
          <h3 class="ccard__name"><span style="view-transition-name:cname-${esc(c.id)}">${esc(c.name)}</span></h3>
          <p class="ccard__facts">${esc(facts)}</p>
        </div>
      </div>
      <p class="ccard__about">${esc(about[c.id] || '')}</p>
    </a>`;
  }

  // 最下面：申請成為創作者。示範網站（沒有後台）沒有申請；已經是創作者就不出現
  function joinHtml() {
    if (!SITE.auth) return '';
    const c = SITE.club;
    if (c && c.creator) return '';
    const pending = !!(c && c.application && c.application.status === 'pending');
    const btn = !Member.get()
      ? '<button class="btn btn--quiet" type="button" id="join-btn" data-auth="register">註冊後申請</button>'
      : `<button class="btn btn--quiet" type="button" id="join-btn" data-apply>${pending ? '看我的申請' : '申請成為創作者'}</button>`;
    return `<section class="sec join" id="join">
      <h2>想在這裡發表影片？</h2>
      <p>${pending ? '你的申請已經送出。業主審核之後，帳號選單會出現你的創作者頁。' : '申請成為創作者。業主審核通過之後，就有自己的頁面，可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制。'}</p>
      ${btn}
    </section>`;
  }

  // 排法：最近有上片的排前面（片庫清單的影片本來就是新的在前）；還沒有影片的照加入的先後排在最後
  function ordered() {
    const first = new Map();
    SITE.videos.forEach((v, i) => { if (v.creator && !first.has(v.creator)) first.set(v.creator, i); });
    return SITE.creators.map((c, i) => [c, first.has(c.id) ? first.get(c.id) : Infinity, i])
      .sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
  }

  // 標題下面的工具列：搜尋框與「直播」。重畫清單時這一列留著不動（正在打字的那一格不能被換掉）
  const toolsHtml = () => `<div class="clist__tools" id="clist-tools">
      <label class="clist__find">${ICON('search')}<input id="clist-q" type="search" inputmode="search" enterkeyhint="search" placeholder="搜尋創作者" autocomplete="off" aria-label="搜尋創作者" value="${esc(find)}"></label>
      ${SITE.liveMenu ? `<a class="btn btn--quiet clist__live" id="clist-live" href="live.html">${ICON('live')}${esc(SITE.labels.live)}${SITE.streams.length ? '<i class="live-dot" role="img" aria-label="直播中"></i>' : ''}</a>` : ''}
    </div>`;

  // 我追蹤的：照追蹤的先後（新的在前）；已經不在清單上的（例如被停權）不列
  const followed = () => followOrder.map((id) => SITE.creatorById(id)).filter(Boolean);

  // partial：只換標題、人數、卡片與最下面的申請（切換「全部／我追蹤的」、在搜尋框打字時用）。切換鈕與工具列自己不重畫：
  // 切換鈕的底色正在滑過去，重畫一次會在過場裡和舊的那一份疊在一起（逐格錄影看到的）；搜尋框重畫的話游標會跳掉
  function render(partial) {
    const mine = show === 'following' && canFilter();
    const all = mine ? followed() : ordered();
    const q = find.toLowerCase();
    const list = q ? all.filter((c) => (c.name || '').toLowerCase().includes(q)) : all;
    const waiting = mine && follows === null;   // 「我追蹤誰」還沒拿到
    document.title = `${mine ? '我追蹤的創作者' : '創作者'} · ${SITE.name}`;
    const note = waiting ? '讀取中…' : list.length ? `${list.length} 位` : '';
    const empty = waiting ? '' : q && all.length ? `<p class="empty">找不到名稱裡有「${esc(find)}」的創作者。</p>` : mine ? '<p class="empty">你還沒有追蹤任何創作者。在創作者的頁面按「追蹤」，就會出現在這裡。</p>' : '<p class="empty">還沒有創作者。</p>';
    const title = `<h2 style="view-transition-name:creators-title">${mine ? '我追蹤的創作者' : '創作者'}</h2>${note ? `<span class="sec__note" style="view-transition-name:creators-note">${note}</span>` : ''}`;
    const body = `<div class="club-list__body">${list.length ? `<div class="ccards">${list.map(cardHtml).join('')}</div>` : empty}</div>`;
    const head = partial && app.querySelector('#creators .sec__head');
    if (head && app.querySelector('#clist-tools')) {
      const keep = head.querySelector('.club-list__seg');
      [...head.children].forEach((el) => { if (el !== keep) el.remove(); });
      head.insertAdjacentHTML('afterbegin', title);
      app.querySelector('.club-list__body').outerHTML = body;
      const join = app.querySelector('#join');
      if ((mine || q) && join) join.remove();
      if (!mine && !q && !join) app.insertAdjacentHTML('beforeend', joinHtml());
      return;
    }
    // 整頁重畫（資料到了、登入登出、片庫清單換過）：正在搜尋框打字的話，游標留在裡面
    const typing = document.activeElement && document.activeElement.id === 'clist-q';
    const seg = canFilter() ? `<div class="seg club-list__seg" data-name="show" role="tablist" aria-label="要看哪些創作者" style="view-transition-name:creators-seg"><span class="seg__blob"></span>${[['all', '全部'], ['following', '我追蹤的']].map(([v, t]) => `<button class="seg__item${(mine ? 'following' : 'all') === v ? ' is-on' : ''}" type="button" role="tab" data-value="${v}" aria-selected="${(mine ? 'following' : 'all') === v}">${t}</button>`).join('')}</div>` : '';
    app.innerHTML = `
      <section class="sec club-list" id="creators">
        <div class="sec__head">${title}${seg}</div>
        ${toolsHtml()}
        ${body}
      </section>
      ${mine || q ? '' : joinHtml()}`;
    if (seg && window.Seg) window.Seg.init(app);
    if (typing) { const box = app.querySelector('#clist-q'); box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); }
  }

  // 在搜尋框打字：依名稱即時篩選，留下來的卡片移到新位置
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'clist-q') return;
    find = e.target.value.trim();
    morph(() => render(true), { flat: false });
  });

  // 切換「全部／我追蹤的」：網址跟著換（重新整理、上一頁都回到同一個），卡片從原本的位置移過去
  document.addEventListener('seg:change', (e) => {
    if (e.detail.name !== 'show') return;
    show = e.detail.value === 'following' ? 'following' : 'all';
    const u = new URL(location.href);
    if (show === 'following') u.searchParams.set('show', 'following'); else u.searchParams.delete('show');
    history.replaceState(null, '', u);
    // flat: false：flat 會把區塊標題的形變名字拿掉（glass.css 的 vt-flat），標題就跟著整頁一起交疊，看得到新舊兩行字
    morph(() => render(true), { flat: false });
  });

  // 向後台要：每位創作者的介紹；登入的人另外要「我追蹤誰」與「我目前的方案」。到了再一次換上
  async function load() {
    const jobs = [api('GET', '/api/creators?limit=200').then((r) => { about = Object.fromEntries((r.items || []).map((c) => [c.id, c.about || ''])); }).catch(() => {})];
    if (SITE.auth && Member.get()) {
      jobs.push(api('GET', '/api/fan/follows').then((r) => { followOrder = r.items || []; follows = new Set(followOrder); }).catch(() => { followOrder = []; follows = new Set(); }));
      jobs.push(api('GET', '/api/fan/subs').then((r) => { holds = Object.fromEntries((r.items || []).filter((h) => h.now).map((h) => [h.creator.id, h.now])); }).catch(() => {}));
    } else { follows = null; followOrder = []; holds = {}; }
    await Promise.all(jobs);
    morph(render, { flat: true });
  }

  // 登入、登出：追蹤與方案不一樣了，重新要；片庫清單換過（例如送出申請、被核准）就重畫
  document.addEventListener('member:change', () => { markNav(); if (SITE.auth) load(); });
  document.addEventListener('catalog:change', () => morph(render, { flat: true }));

  render();
  markNav();
  if (SITE.auth) load();
})();
