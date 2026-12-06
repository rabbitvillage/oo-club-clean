/*
 * 管理端
 * ------------------------------------------------------------
 * 結構（之後要擴充，照這個分法加）：
 *   api()     和後台說話：/api/admin/…（見 backend/admin.js）
 *   S         後台給的最新全部資料。每次修改成功，後台都回傳一份新的，直接整份換上
 *   VIEWS     每一頁：影片、版位、匯入、標籤與系列、會員、會員制度（業主版-FR-003）、流量、狀態。要加新的一頁，就在 VIEWS 加一項
 *   編輯面板   右側，點影片打開
 *   morph()   畫面變化交給瀏覽器做形變過渡（和網站同一套做法）：同一個東西前後位置不同就移過去，
 *             新出現的淡入、消失的淡出。每個互動都有過渡，不會瞬間換掉。
 * 片名一律不用檔名：沒有片名時寫「未命名影片」；檔案位置只出現在小字，給管理員辨認檔案用。
 */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const MKV_URL = new URL('mkv.js', document.currentScript.src).href;   // 讀 MKV 字幕的共用程式（母版-FR-008），用到才載入

  // 管理端用到、網站沒有的圖示（畫法和 icons.js 相同）
  const EXTRA = {
    download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/>',
    layout: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="8" height="6" rx="1.5"/><rect x="13" y="14" width="8" height="6" rx="1.5"/>',
    tag: '<path d="M4 12.5V5a1 1 0 0 1 1-1h7.5L20 11.5 12.5 19 4 12.5Z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
    out: '<path d="M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
    upload: '<path d="M12 20V9M7.5 13.5 12 9l4.5 4.5M5 5h14"/>',
    cloud: '<path d="M7.5 18.5a4.5 4.5 0 0 1-.7-8.95 5.5 5.5 0 0 1 10.6 1.2A3.9 3.9 0 0 1 17 18.5H7.5Z"/>',
    chart: '<path d="M5 19v-7M12 19V5M19 19v-11"/>',
    // 業主版-FR-023 的選單：待辦（收件匣）、訂單（收據）、全站規則（調整鈕）、下載警示（三角形驚嘆號）
    todo: '<path d="M4 13.5 6.5 5h11L20 13.5V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13.5h4.5a3.5 3.5 0 0 0 7 0H20"/>',
    receipt: '<path d="M6 3.5h12v17l-3-1.8-3 1.8-3-1.8-3 1.8z"/><path d="M9 8.5h6M9 12.5h6"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    alert: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17h.01"/>',
    spot: '<path d="M4 10.5v3a1 1 0 0 0 1 1h2.5l7.5 4v-13l-7.5 4H5a1 1 0 0 0-1 1Z"/><path d="M7.5 14.5 9 19h2"/><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5"/>',   // 廣告（母版-FR-007）：大聲公
  };
  const ic = (name, cls) => (EXTRA[name]
    ? `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[name]}</svg>`
    : ICON(name, cls));

  /* ---------- 欄位不要讓密碼管理工具（1Password 等）跳出自動填入 ----------
     管理端的欄位填的是片名、分類、標籤這類內容，不是帳號密碼；跳出來的自動填入會擋住輸入。
     每個新出現的欄位都標上「請忽略」；登入畫面的密碼欄除外（那裡需要它）。 */
  function quiet(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('input, textarea, select').forEach((el) => {
      if (el.closest('.gate')) return;
      el.setAttribute('autocomplete', 'off');
      el.setAttribute('data-1p-ignore', '');        // 1Password
      el.setAttribute('data-lpignore', 'true');     // LastPass
      el.setAttribute('data-bwignore', 'true');     // Bitwarden
      el.setAttribute('data-form-type', 'other');   // Dashlane
    });
  }
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) quiet(n.matches('input, textarea, select') ? n.parentNode : n); })))
    .observe(document.body, { childList: true, subtree: true });

  /* ---------- 和後台說話 ---------- */
  // more：多帶的標頭（R2 的入口把檔名放在標頭 X-OO-Name，FR-042）
  let writes = 0;   // 改過幾次東西。自動更新（tick）讀的途中有人改了東西，那一份就不用，免得把舊的資料蓋回來
  async function api(method, path, body, more = {}) {
    let r;
    if (method !== 'GET') writes++;
    try {
      r = await fetch('/api/admin' + path, {
        method, credentials: 'same-origin',
        // 改東西的請求一律標成 JSON（後台靠這個擋掉別的網站偷送的請求），刪除這種沒有內容的也要標
        headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }), ...more },
        body: method === 'GET' ? undefined : JSON.stringify(body === undefined ? {} : body),
      });
    } catch { throw new Error('連不上後台，請檢查網路。'); }
    let data = {};
    try { data = await r.json(); } catch { /* 沒有內容 */ }
    if (r.status === 401 && path !== '/login') { gate(); throw new Error(data.error || '請先登入。'); }
    // field：後台說是哪一欄的問題（業主版-FR-026：標成已退款的原因、影片的價錢），畫面跟著把那一欄找出來
    if (!r.ok) throw Object.assign(new Error(data.error || '出了點問題，請再試一次。'), { status: r.status, field: data.field || '' });
    return data;
  }

  /* ---------- 過渡與提示 ---------- */
  let live = null;   // 正在進行的過渡
  function morph(change) {
    if (reduce.matches || !document.startViewTransition) { change(); return Promise.resolve(); }
    const vt = document.startViewTransition(change);
    live = vt;
    vt.ready.catch(() => {});   // 過渡被瀏覽器略過時（例如剛換頁進來、前一次還沒跑完）會回報「被略過」；內容照樣會換，不當成錯誤
    return vt.finished.catch(() => {}).then(() => { if (live === vt) live = null; });
  }
  /* 過渡進行中的點擊不能被吃掉（FR-037）
     過渡期間，瀏覽器把有參與過渡的東西（每一列影片、整個編輯面板）換成「畫面的照片」來做動畫，
     這段時間滑鼠點不到它們：點擊落在整個頁面上，什麼都不會發生，使用者只能等動畫播完再點一次。
     做法：過渡中一按下滑鼠，動畫就直接跳到結束；這一下落空的點擊，改送給那個位置上真正的東西。 */
  let missed = null;
  document.addEventListener('pointerdown', (e) => {
    missed = null;
    if (!live || e.button !== 0) return;
    live.skipTransition();
    live = null;
    missed = { x: e.clientX, y: e.clientY };
  }, true);
  document.addEventListener('click', (e) => {
    const m = missed;
    missed = null;
    if (!m || (e.target !== document.documentElement && e.target !== document.body)) return;   // 有點到東西，照常處理
    const el = document.elementFromPoint(m.x, m.y);
    if (!el || el === document.documentElement || el === document.body) return;
    e.stopImmediatePropagation();
    const field = el.closest('input, textarea, select');
    if (field) { field.focus(); if (field.tagName === 'SELECT' && field.showPicker) { try { field.showPicker(); } catch { /* 瀏覽器不讓開就算了，再點一次就好 */ } } }
    // 落在按鈕裡的圖示上（SVG 的筆畫，母版-FR-006 發現）：圖示本身不能「按」，改按包著它的那個按鈕或連結
    let hit = el;
    while (hit && !(hit instanceof HTMLElement)) hit = hit.parentElement;
    if (hit) hit.click();
  }, true);
  let toastTimer = 0;
  // ms：停多久（預設 2.4 秒）。後台寫的長句子（訂單不能生效的原因、給業主的提示）用 readMs，字多停久一點
  function toast(msg, ms = 2400) {
    $$('.toast').forEach((t) => t.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.add('is-out'); setTimeout(() => t.remove(), 240); }, ms);
  }
  const readMs = (msg) => Math.min(9000, Math.max(2400, [...String(msg || '')].length * 120));

  /* ---------- 資料與小工具 ---------- */
  let S = null;                                                      // 後台給的最新全部資料
  const ui = { view: '', filter: 'all', q: '', editing: null, draft: null, base: null, pick: new Set() };
  const byId = (id) => S.videos.find((v) => v.id === id);
  const seriesName = (id) => (S.series.find((s) => s.id === id) || {}).name || '';
  const nameOf = (v) => v.title || '未命名影片';
  const pathText = (p) => { try { return decodeURIComponent(p || ''); } catch { return p || ''; } };   // 檔案位置給人看的寫法
  const STATUS = { new: '還沒匯入', draft: '草稿', published: '已上架', unpublished: '已下架' };
  const two = (n) => String(n).padStart(2, '0');
  const clock = (s) => { if (!s) return ''; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`; };
  const resText = (w, h) => { const p = Math.min(w, h); return p >= 2000 ? '4K' : p >= 1400 ? '1440p' : p >= 1000 ? '1080p' : p >= 700 ? '720p' : p + 'p'; };
  function metaOf(v) {
    const first = v.form === 'episode'
      ? [v.season != null ? `第 ${v.season} 季` : '', v.episode != null ? `第 ${v.episode} 集` : ''].filter(Boolean).join(' · ') + (v.epTitle ? '　' + v.epTitle : '') || '系列中的一集'
      : '單支影片';
    return [catName(v.category), first, clock(v.secs), v.res].filter(Boolean).join(' · ');
  }
  const catName = (id) => ((S.categories || []).find((c) => c.id === id) || {}).name || '';
  const featuredRank = (v) => S.featured.indexOf(v.id) + 1;
  const hasR2 = () => !!(S && S.source && S.source.r2);   // 後台有沒有接上放影片的地方（R2）：有才能在網頁上傳
  // 每一頁最上面那一列：標題、旁邊的小字、右邊的按鈕（業主版-FR-023）。
  // 按鈕包成一組：畫面窄的時候整組換到下一行，標題與小字各自照常橫排，不會被擠成一個字一行
  const pageHead = (title, note = '', acts = '', cls = '') => `<div class="head${cls ? ' ' + cls : ''}"><h1>${title}</h1>${note}${acts ? `<span class="grow"></span><div class="head__acts">${acts}</div>` : ''}</div>`;
  // 小圖只用圖片（縮圖 → 橫幅 → 海報）；都沒有就放一個影片圖示，不拿影片本身當小圖（FR-037）。
  // 每個 <video> 都是一條通往 PikPak 的影片連線，還要解出一格畫面；清單裡十幾個同時載入，整個畫面會停住好幾秒，
  // 而且清單每重畫一次（儲存、上下架、篩選）就全部重來一遍
  function mini(v) {
    const pic = v.thumb || v.banner || v.poster;
    const inner = pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : `<span class="mini__none">${ICON('film')}</span>`;
    return `<div class="mini">${inner}${v.logo ? `<img class="mini__logo" src="${esc(v.logo)}" alt="">` : ''}</div>`;
  }

  /* ---------- 選單（業主版-FR-023）----------
     電腦是左邊的側欄，分六組；手機（900 以下）是上方一列（「管理」＋這一頁的名稱）與底部五格：待辦、影片、訂單、創作者、更多。
     「更多」打開一張從底部升起的清單，列出全部項目。三個地方用同一份清單（NAV），數字也是同一份（counts）。
     會員制度那一頁的分頁在選單上各是一項，代號寫成「club/分頁」，和網址 #/club/分頁 一樣 */
  const VIEWS = {
    todo: { name: '待辦', icon: 'todo', render: renderTodo },
    videos: { name: '影片', icon: 'film', render: renderVideos },
    placements: { name: '首頁版位', icon: 'layout', render: renderPlacements },
    spots: { name: '廣告', icon: 'spot', render: renderSpots },   // 母版-FR-007
    import: { name: '從 PikPak 匯入', icon: 'download', render: renderImport },
    r2: { name: '上傳與檔案', icon: 'cloud', render: renderR2 },
    taxonomy: { name: '分類與標籤', icon: 'tag', render: renderTaxonomy },
    members: { name: '會員', icon: 'user', render: renderMembers },
    club: { name: '會員制度', icon: 'sparkle', render: renderClub },   // 業主版-FR-003 查核點 6。選單上不是一項，是下面 CLUB_NAV 的六項
    social: { name: '社群', icon: 'chat', render: renderSocial },     // 業主版-FR-018
    stats: { name: '流量', icon: 'chart', render: renderStats },   // 母版-FR-006
    status: { name: '狀態', icon: 'shield', render: renderStatus },
  };
  const CLUB_NAV = {
    'club/videos': { name: '影片歸屬', icon: 'lock' }, 'club/creators': { name: '創作者', icon: 'people' }, 'club/orders': { name: '訂單', icon: 'receipt' },
    'club/pay': { name: '收款方式', icon: 'wallet' }, 'club/rules': { name: '全站規則', icon: 'sliders' }, 'club/alerts': { name: '下載警示', icon: 'alert' },
  };
  // 六組：[小標, 項目]。第一組沒有小標，只有「待辦」
  const NAV = [
    ['', ['todo']],
    ['內容', ['videos', 'r2', 'club/videos', 'taxonomy', 'placements', 'spots', 'import']],
    ['會員與創作者', ['members', 'club/creators']],
    ['收款', ['club/orders', 'club/pay']],
    ['社群', ['social']],
    ['網站', ['stats', 'club/rules', 'club/alerts', 'status']],
  ];
  const DOCK = ['todo', 'videos', 'club/orders', 'club/creators'];   // 手機底部的前四格；第五格是「更多」
  const pageOf = (k) => VIEWS[k] || CLUB_NAV[k];
  const hasPikpak = () => !!(S && S.source && S.source.pikpak);   // 後台有沒有接 PikPak：沒接就不顯示任何 PikPak 的入口
  // 「從 PikPak 匯入」有接 PikPak 才有；「下載警示」後台有接看門後台才有（業主版-FR-021）
  const navShown = (k) => (k !== 'import' || hasPikpak()) && (k !== 'club/alerts' || !!S.guard);
  // 這一頁在選單上是哪一項。「申請」是「創作者」那一項的第一個分頁
  const navKeyOf = (view, tab) => (view === 'club' ? 'club/' + (tab === 'apps' ? 'creators' : tab) : view);
  const navKey = () => navKeyOf(ui.view, club.tab);
  // 要處理的事各有幾件：等確認收款的訂單、等審核的創作者申請、等核准的會員、沒處理的下載警示；todo 是它們的總和
  function counts() {
    const orders = S.payPending || 0, apps = S.clubPending || 0, alerts = S.guard ? S.alertPending || 0 : 0;
    const members = (S.members || []).filter((m) => m.status === 'pending').length;
    return { orders, apps, members, alerts, todo: orders + apps + members + alerts };
  }
  const countText = (c) => ({ todo: [c.todo, `${c.todo} 件要處理`], 'club/orders': [c.orders, `${c.orders} 張訂單等確認收款`], 'club/creators': [c.apps, `${c.apps} 份創作者申請等審核`],
    members: [c.members, `${c.members} 位等核准`], 'club/alerts': [c.alerts, `${c.alerts} 筆下載警示沒處理`] });
  function navItem(k, c, on) {
    const p = pageOf(k);
    const fresh = k === 'import' ? S.videos.filter((v) => v.status === 'new').length : 0;
    const n = k === 'import' ? [fresh, `${fresh} 個新檔案`] : countText(c)[k];
    const all = k === 'videos' ? S.videos.filter((v) => v.status !== 'new').length : 0;
    return `<a class="nav__item${on === k ? ' is-on' : ''}" href="#/${k}" data-view="${k}">${ic(p.icon)}${esc(p.name)}${all ? `<span class="n">${all}</span>` : ''}${k === 'r2' && r2.job ? '<span class="n">上傳中</span>' : ''}${n && n[0] ? `<span class="badge" aria-label="${n[1]}">${n[0]}</span>` : ''}</a>`;
  }
  // 四個地方的內容（on：哪一項亮著）：側欄、手機上方那一列、底部五格、「更多」那一張清單
  function navParts(on) {
    const c = counts(), text = countText(c);
    const groups = NAV.map(([label, keys]) => {
      const items = keys.filter(navShown).map((k) => navItem(k, c, on)).join('');
      return items ? (label ? `<div class="nav__label">${label}</div>` : '') + items : '';
    }).join('');
    const foot = `<a class="nav__item" href="./" target="_blank" rel="noopener">${ic('out')}打開網站</a>
        <button class="nav__item" data-act="logout" type="button"><span class="avatar">管</span>登出</button>`;
    const dock = DOCK.map((k) => {
      const p = pageOf(k), n = text[k];
      return `<a class="dock__item${on === k ? ' is-on' : ''}" href="#/${k}" data-view="${k}"><span class="dock__me">${ic(p.icon)}${n && n[0] ? `<b class="dock__num" aria-label="${n[1]}">${n[0]}</b>` : ''}</span><span>${esc(p.name)}</span></a>`;
    }).join('');
    return {
      '#side': `
      <div class="brand">OO影視站<small>管理</small></div>
      <nav class="nav" aria-label="管理選單"><span class="nav__ink"></span>
        ${groups}
      </nav>
      <div class="side__foot">
        ${foot}
      </div>`,
      '#atop': `<span class="atop__brand">管理</span><strong class="atop__page">${esc((pageOf(on) || {}).name || '')}</strong>`,
      // 一定有一格亮著：不在前四格的頁面亮「更多」
      '#dock': `${dock}<button class="dock__item${DOCK.includes(on) ? '' : ' is-on'}" type="button" data-act="more" aria-haspopup="dialog" aria-controls="more"><span class="dock__me">${ICON('more')}</span><span>更多</span></button>`,
      '#more-list': `${groups}<div class="nav__label">其他</div>${foot}`,
    };
  }
  // 內容沒變的那一塊不重放（每 60 秒自動更新數字時會來一次：沒變的話選單完全不動，開著的「更多」也不會跳）
  const drawn = {};
  function renderSide() {
    for (const [sel, html] of Object.entries(navParts(navKey()))) {
      if (drawn[sel] === html) continue;
      drawn[sel] = html;
      $(sel).innerHTML = html;
      if (sel === '#side') placeInk(false);
    }
    const more = $('#dock [data-act="more"]');
    if (more) more.setAttribute('aria-expanded', String(moreOpen));
  }
  // 換頁：只換「哪一項亮著」與上方那一列的名稱（側欄的底色才滑得過去），不整塊重放
  function lightNav(on) {
    $$('#side .nav__item[data-view], #dock [data-view], #more [data-view]').forEach((a) => a.classList.toggle('is-on', a.dataset.view === on));
    const more = $('#dock [data-act="more"]');
    if (more) more.classList.toggle('is-on', !DOCK.includes(on));
    const name = $('#atop .atop__page');
    if (name) name.textContent = (pageOf(on) || {}).name || '';
    Object.assign(drawn, navParts(on));   // 畫面已經是這個樣子：記著，下次沒變就不重放
  }
  // 「更多」那一張清單：從底部升起（過渡寫在樣式裡）；點外面、按 Esc、選了一項都收起來
  let moreOpen = false;
  function setMore(open) {
    const box = $('#more'), btn = $('#dock [data-act="more"]');
    if (!box || open === moreOpen) return;
    moreOpen = open;
    box.classList.toggle('is-open', open);
    box.inert = !open;
    if (btn) btn.setAttribute('aria-expanded', String(open));
    const sheet = $('.more__sheet', box);
    if (open) { sheet.scrollTop = 0; sheet.focus({ preventScroll: true }); } else if (btn && box.contains(document.activeElement)) btn.focus({ preventScroll: true });
  }
  // 側欄的選取底色：滑到目前這一頁（第一次直接就位）
  function placeInk(animate) {
    const nav = $('#side .nav');
    if (!nav) return;
    const ink = $('.nav__ink', nav), on = $('.nav__item.is-on', nav);
    if (!on) { ink.style.setProperty('--on', 0); return; }
    if (!animate) ink.style.transition = 'none';
    ink.style.setProperty('--y', on.offsetTop + 'px');
    ink.style.height = on.offsetHeight + 'px';
    ink.style.setProperty('--on', 1);
    if (!animate) { void ink.offsetWidth; ink.style.transition = ''; }
    // 視窗不夠高時側欄的清單可以捲：亮著的那一項捲到看得到的地方
    if (on.offsetTop < nav.scrollTop) nav.scrollTop = on.offsetTop;
    else if (on.offsetTop + on.offsetHeight > nav.scrollTop + nav.clientHeight) nav.scrollTop = on.offsetTop + on.offsetHeight - nav.clientHeight;
  }

  /* ---------- 換頁 ----------
     網址（# 後面那一段）決定在哪一頁：#/videos、#/club/orders…。會員制度那一頁的七個分頁各有自己的網址（業主版-FR-023），
     重新整理會留在同一個分頁；只寫 #/club 是「申請」。沒寫、或寫了沒有的頁：到「待辦」 */
  function routeOf(hash) {
    const [a, b] = String(hash || '').replace(/^#?\/?/, '').split('/');
    const view = VIEWS[a] ? a : 'todo';
    return { view, tab: view === 'club' ? (clubTabs().some(([k]) => k === b) ? b : 'apps') : '' };
  }
  let heading = null;   // 正要換過去、畫面還沒換好的那一頁（過渡要等下一格畫面才真的換）：連續換兩次時，第二次要和它比
  function go(hash) {
    const { view, tab } = routeOf(hash);
    const first = !ui.view;
    const now = heading || { view: ui.view, tab: club.tab };
    setMore(false);
    if (view === now.view && (view !== 'club' || tab === now.tab)) return;
    const on = navKeyOf(view, tab), moved = on !== navKeyOf(now.view, now.tab);
    heading = { view, tab };
    renderSide();
    lightNav(on);
    placeInk(!first);
    const change = () => {
      ui.view = view;
      if (view === 'club') club.tab = tab;
      if (heading && heading.view === view && heading.tab === tab) heading = null;
      document.body.dataset.view = view;
      if (view !== 'videos') { ui.editing = null; ui.draft = null; }
      if (view !== 'members') { tempPw = null; liveOpen = null; }
      club.open = null;   // 展開著的退回原因、抽成、版面：換頁就收起來
      renderEditor();
      $('#view').innerHTML = VIEWS[view].render();
      afterRender();
      if (moved && !first) scrollTo({ top: 0, behavior: 'instant' });   // 換到別的項目從頭看起（同一組的分頁互換不動）
    };
    if (first) change(); else morph(change);
    if (view === 'club') setTimeout(() => clubLoad(tab, true), 0);   // 每次進來都重讀這一分頁：申請、訂單可能有新的（業主版-FR-003、FR-017）
    if (view === 'social') setTimeout(() => socLoad(true), 0);       // 社群（業主版-FR-018）：最近的留言隨時有新的
    if (view === 'todo') setTimeout(() => todoLoad(), 0);            // 待辦：等確認的訂單與等審核的申請重讀
  }
  // extra：要在同一次過渡裡一起換的其他地方（例如編輯面板的某一段）
  function refresh(animate = true, extra) {
    const focus = document.activeElement && document.activeElement.id === 'q' ? $('#q').selectionStart : null;
    const change = () => {
      $('#view').innerHTML = VIEWS[ui.view].render();
      afterRender();
      if (extra) extra();
      if (focus !== null && $('#q')) { const q = $('#q'); q.focus(); q.setSelectionRange(focus, focus); }
    };
    if (animate) return morph(change);
    change();
    return Promise.resolve();
  }
  function afterRender() {
    Seg.init($('#view'));
    $$('[data-sortable]', $('#view')).forEach(sortable);
    markRows();
    probeFacts();
    prepSubs();   // MKV 內建的字幕：背景替還沒準備好的影片準備（母版-FR-008）
    if (ui.view === 'stats') { placeKpiInk(false); growBars(); }   // 流量（母版-FR-006）：選取的底色就位、圖表的長條長到新的高度
  }

  /* ==========================================================
     影片
     ========================================================== */
  function listHtml() {
    const vids = S.videos.filter((v) => v.status !== 'new');
    const q = ui.q.trim().toLowerCase();
    const list = vids
      .filter((v) => ui.filter === 'all' || v.status === ui.filter)
      .filter((v) => !q || [nameOf(v), v.epTitle, seriesName(v.series), ...v.tags, v.source === 'r2' ? 'R2' : ''].join(' ').toLowerCase().includes(q));   // 搜尋「R2」找得到 R2 的影片（FR-041）
    return list.length ? list.map(row).join('')
      : `<div class="empty">${vids.length ? '沒有符合的影片。' : hasR2() ? '還沒有影片。按「上傳影片」，把這台電腦上的作品資料夾傳上來。' : hasPikpak() ? '還沒有匯入任何影片。到「從 PikPak 匯入」選擇要加進網站的影片。' : '還沒有影片。這個網站還沒有接上放影片的地方。'}</div>`;
  }
  function renderVideos() {
    const vids = S.videos.filter((v) => v.status !== 'new');
    const count = (st) => vids.filter((v) => st === 'all' || v.status === st).length;
    const fresh = S.videos.filter((v) => v.status === 'new').length;
    const tabs = [['all', '全部'], ['published', '已上架'], ['draft', '草稿'], ['unpublished', '已下架']];
    return `
      ${pageHead('影片', `<span class="note">${vids.length} 支 · 已上架 ${count('published')} · 草稿 ${count('draft')}</span>`,
        // 主要按鈕是「上傳影片」（到「上傳與檔案」）；有接 PikPak 才有「從 PikPak 匯入」，有上傳時它是次要的（業主版-FR-023）
        (hasPikpak() ? `<a class="btn ${hasR2() ? 'btn--ghost' : 'btn--primary'} btn--sm" href="#/import">${ic('download')}從 PikPak 匯入${fresh ? `（${fresh}）` : ''}</a>` : '')
        + (hasR2() ? `<a class="btn btn--primary btn--sm" href="#/r2" data-upload>${ic('upload')}上傳影片</a>` : ''))}
      ${hasPikpak() && S.source && !S.source.ok ? `<p class="lead" style="color:#ff6961">${sourceError()}</p>` : ''}
      <div class="tools">
        <label class="search">${ICON('search')}<input id="q" type="search" placeholder="搜尋片名、系列或標籤" value="${esc(ui.q)}" autocomplete="off" aria-label="搜尋影片"></label>
        <div class="seg seg--inline" data-name="filter" role="tablist" aria-label="依狀態篩選"><span class="seg__blob"></span>
          ${tabs.map(([k, n]) => `<button class="seg__item${ui.filter === k ? ' is-on' : ''}" data-value="${k}" role="tab" aria-selected="${ui.filter === k}" type="button">${n}<b>${count(k)}</b></button>`).join('')}
        </div>
      </div>
      <div class="list" id="list">${listHtml()}</div>`;
  }
  // 來源標籤（FR-041）：放在 R2 的影片標上「R2」。它走獨立的上片管線（tools/r2-upload.mjs），不經過「從 PikPak 匯入」
  const srcName = (v) => (v.source === 'r2' ? 'R2' : 'PikPak');
  const srcTag = (v) => (v.source === 'r2' ? '<span class="chip" data-src="r2" style="margin-left:8px" title="放在 R2 的影片：用上片工具上傳，播放時由網站送出">R2</span>' : '');
  function row(v) {
    const on = v.status === 'published';
    const rank = on ? featuredRank(v) : 0;
    // 手機上右邊那一欄狀態放不下：改在片名下面寫一行短的（已上架不用寫，開關看得出來）
    const short = v.missing ? '找不到檔案' : v.status === 'draft' ? '草稿' : v.status === 'unpublished' ? '已下架' : '';
    const state = v.missing ? `${srcName(v)} 裡找不到檔案` : STATUS[v.status] + (rank ? ` · 輪播第 ${rank} 位` : '') + (on && S.pinned.includes(v.id) ? ' · 置頂' : '') + (seen(v).viewers ? ` · ${seen(v).viewers} 人看過` : '');
    return `<div class="row" data-id="${v.id}" style="view-transition-name:r-${v.id};view-transition-class:row" role="button" tabindex="0" aria-label="編輯「${esc(nameOf(v))}」">
      ${mini(v)}
      <div><div class="row__title">${esc(nameOf(v))}${srcTag(v)}</div>
        ${short ? `<div class="row__st"><span class="dot is-${v.missing ? 'missing' : v.status}"></span>${short}</div>` : ''}
        <div class="row__meta" data-meta="${v.id}">${esc(metaOf(v))}</div>
        ${v.tags.length ? `<div class="chips">${v.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}</div>
      <div class="state"><span class="dot is-${v.missing ? 'missing' : v.status}"></span><span>${esc(state)}</span></div>
      <button class="switch" type="button" role="switch" aria-checked="${on}" aria-label="${on ? '下架' : '上架'}「${esc(nameOf(v))}」" data-toggle="${v.id}"${v.missing ? ' disabled' : ''}></button>
    </div>`;
  }
  function sourceError() {
    const why = { auth: 'PikPak 不接受目前的帳號密碼。', folder: '在 PikPak 裡找不到影片資料夾。', offline: '暫時連不上 PikPak。' }[S.source.error] || '讀不到 PikPak。';
    return why + '清單裡是上次讀到的資料。';
  }
  const markRows = () => $$('.row[data-id]').forEach((r) => r.classList.toggle('is-sel', r.dataset.id === ui.editing));

  // 上架開關：先動、再等後台；後台說不行就退回去
  async function toggle(id, btn) {
    const v = byId(id);
    if (!v || v.missing) return;
    const next = v.status === 'published' ? 'unpublished' : 'published';
    $$(`[data-toggle="${id}"]`).forEach((b) => b.setAttribute('aria-checked', String(next === 'published')));
    try {
      S = await api('PATCH', '/videos/' + id, { status: next });
      toast(next === 'published' ? '已上架，網站上看得到了' : '已下架，網站上看不到了');
      setTimeout(() => { renderSide(); refresh(); syncEditorStatus(); }, 260);   // 等開關滑完再更新畫面
    } catch (e) {
      $$(`[data-toggle="${id}"]`).forEach((b) => b.setAttribute('aria-checked', String(v.status === 'published')));
      toast(e.message);
    }
    if (btn) btn.blur();
  }

  // 片長與畫質：還沒讀過的影片，在背景一支一支讀「基本資訊」（不下載整支影片），讀到就存起來
  const probing = new Set(), failed = new Set();
  let framing = null, frameOff = false;   // 正在截第一幀的影片；這次不再截（FR-047，見 probeFrames）
  /*
   * 讀影片的看門狗：資料還在進來就繼續等，停住超過 idle 毫秒、或總共超過 max 毫秒才放棄（FR-047 第 9 節）。
   * 以前是固定 20 秒（片長）、30 秒（第一幀）一到就放棄。大檔案光是讀基本資訊就要很久：
   * 例如網頁上傳到 R2 的 2.9 GB 4K 影片，開頭的影片目錄（moov）有 9.4 MB，這台電腦讀它就要 9 秒、正式站經網路更久，
   * 結果片長、第一幀都永遠讀不到。
   */
  // 背景讀片長、截第一幀時，最新加入網站的先做（FR-047 第 9 節）：剛上傳、剛匯入的影片不用排在一堆舊影片後面
  const newest = () => S.videos.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  function watchdog(el, giveUp, idle = 30000, max = 180000) {
    let t = 0;
    const poke = () => { clearTimeout(t); t = setTimeout(giveUp, idle); };
    const cap = setTimeout(giveUp, max);
    const kinds = ['progress', 'loadedmetadata', 'loadeddata', 'seeking', 'seeked', 'canplay'];
    kinds.forEach((k) => el.addEventListener(k, poke));
    poke();
    return { poke, stop() { clearTimeout(t); clearTimeout(cap); kinds.forEach((k) => el.removeEventListener(k, poke)); } };
  }
  function probeFacts() {
    if (probing.size || framing) return;
    const v = newest().find((x) => !x.missing && x.src && !x.secs && x.status !== 'new' && !failed.has(x.id));
    if (!v) return probeFrames();   // 片長都讀完了，接著截第一幀（FR-047）。一次只讀一支影片
    probing.add(v.id);
    const el = document.createElement('video');
    el.muted = true;
    el.preload = 'metadata';
    let over = false, dog = null;
    const done = async (ok) => {
      if (over) return;
      over = true;
      if (dog) dog.stop();
      const secs = el.duration, w = el.videoWidth, h = el.videoHeight;
      el.removeAttribute('src');
      el.load();
      if (ok && secs && isFinite(secs) && w && h) {
        try {
          await api('POST', `/videos/${v.id}/facts`, { secs, width: w, height: h });
          // 讀的途中只要存過東西，全部資料就換成新的一份；要寫在「現在」這一份上，不能寫在開始讀時拿著的那一份（FR-031）
          const now = byId(v.id);
          if (now) {
            Object.assign(now, { secs, width: w, height: h, res: resText(w, h) });
            const meta = $(`[data-meta="${now.id}"]`);
            if (meta) meta.textContent = metaOf(now);
            if (ui.editing === now.id) { const f = $('#facts-file'); if (f) f.innerHTML = fileFacts(now); }
          }
        } catch { failed.add(v.id); }
      } else failed.add(v.id);
      probing.delete(v.id);
      setTimeout(probeFacts, 200);
    };
    el.addEventListener('loadedmetadata', () => done(true), { once: true });
    el.addEventListener('error', () => done(false), { once: true });
    dog = watchdog(el, () => done(false));
    el.src = v.src;
  }

  /*
   * 第一幀縮圖（FR-047）：影片旁邊沒有縮圖的，在背景截影片的第一幀，傳給後台當這支影片在網站上的縮圖。
   * 和讀片長一樣一次一支、不放進畫面；後台不能解影片，所以由這裡（瀏覽器）截。存在哪、誰看得到見 backend/frames.js。
   * 第一幀整格是黑的（片頭淡入）時，往後找第一格有畫面的：先跳著找（0.5、1、2、4…秒），找到再往回對半找，準到約 0.5 秒。
   * 截不出來的（整段都黑、瀏覽器解不了這種影片）記在這台瀏覽器，同一個檔案不再試；檔案換了（修改時間變了）才再試。
   * 連不上、太慢這種一時的問題只記到關掉頁面為止。
   */
  const TRIED = 'oo.frameTried';
  const tried = (() => { try { return JSON.parse(localStorage.getItem(TRIED)) || {}; } catch { return {}; } })();
  const fileMark = (v) => String(v.modified || v.bytes || '');
  const skipFrame = new Set();
  function thumbFact(v) {
    if (v.thumb && v.thumb !== v.frame) return '已找到';
    if (v.frame) return '用影片的第一幀（沒有縮圖時自動截的）';
    return '沒有（影片檔名加上 _Thumbnail.webp）；會自動截影片的第一幀';
  }
  async function probeFrames() {
    if (framing || probing.size || frameOff) return;
    const v = newest().find((x) => !x.missing && x.src && !x.thumb && x.status !== 'new' && !skipFrame.has(x.id) && tried[x.id] !== fileMark(x));
    if (!v) return;
    framing = v.id;
    const out = await grabFrame(v.src);
    const keep = () => { tried[v.id] = fileMark(v); try { localStorage.setItem(TRIED, JSON.stringify(tried)); } catch {} };
    if (out.blob) {
      try {
        const r = await fetch(`/api/admin/videos/${v.id}/frame`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: out.blob });
        const got = await r.json().catch(() => ({}));
        if (r.ok && got.thumb) {
          const now = byId(v.id);   // 截的途中資料可能整份換過（FR-031），寫在「現在」這一份上
          if (now) { now.thumb = now.frame = got.thumb; showFrame(now); }
        } else if (r.status === 503 || r.status === 401) frameOff = true;   // 沒有 R2 可以放、或登出了：這次不再截
        else skipFrame.add(v.id);
      } catch { skipFrame.add(v.id); }
    } else if (out.why === 'dark' || out.why === 'bad' || out.why === 'stuck') keep();
    else skipFrame.add(v.id);
    framing = null;
    setTimeout(probeFacts, 200);
  }
  // 截好之後：清單那一列的小圖、開著的編輯面板，換成新的那一張（淡入，不要突然跳出來）
  function showFrame(v) {
    const box = $(`.row[data-id="${v.id}"] .mini`);
    if (box) {
      box.outerHTML = mini(v);
      const img = $(`.row[data-id="${v.id}"] .mini img`);
      if (img) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    if (ui.editing === v.id) { const f = $('#facts-thumb'); if (f) f.textContent = thumbFact(v); }
  }
  // 解出影片的第一幀（整格黑的就往後找第一格有畫面的），畫成寬最多 1280 的 JPEG。
  // 回傳 { blob }，或 { why }：dark 前四分鐘找不到畫面、bad 瀏覽器解不了、stuck 讀得到影片但往後找畫面時卡住（例如標頭壓縮的舊 MKV，FR-046）、
  // net 連不上或太慢或格式不認得、cors 不准讀畫面。dark、bad、stuck 記住不再試（檔案換了才再試）；net、cors 下次打開管理端再試
  // 每一步都有上限：讀到第一格之前看資料有沒有在進來（watchdog）；之後每跳一次最多等 30 秒，找畫面總共最多 90 秒。
  // 一支影片佔住背景太久，新上傳的就排不到（正式站 2026-11-20：網頁上傳到 R2 的影片，上傳完好幾分鐘管理端都沒去讀它）
  function grabFrame(src) {
    return new Promise((resolve) => {
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.crossOrigin = 'anonymous';   // PikPak 的臨時網址允許（Access-Control-Allow-Origin: *），這樣畫到畫布上才讀得回來
      el.preload = 'metadata';   // 只讀需要的部分：讀到第一格、跳到哪裡讀哪裡，不把整支影片抓下來
      let over = false, dog = null, step = 0, cap = 0;
      const end = (out) => {
        if (over) return;
        over = true;
        if (dog) dog.stop();
        clearTimeout(step);
        clearTimeout(cap);
        el.removeAttribute('src');
        el.load();
        resolve(out);
      };
      const seek = (t) => new Promise((ok) => {
        clearTimeout(step);
        step = setTimeout(() => end({ why: 'stuck' }), 30000);
        el.addEventListener('seeked', () => { clearTimeout(step); ok(); }, { once: true });
        el.currentTime = t;
      });
      // 有沒有畫面：縮成 32×18 看亮度。平均夠亮，或有一些亮的地方（黑底上的字、星空），就算有畫面
      const tiny = document.createElement('canvas');
      tiny.width = 32; tiny.height = 18;
      const tc = tiny.getContext('2d', { willReadFrequently: true });
      const lit = () => {
        tc.drawImage(el, 0, 0, 32, 18);
        const d = tc.getImageData(0, 0, 32, 18).data;
        let sum = 0, bright = 0;
        for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += y; if (y > 64) bright++; }
        const n = d.length / 4;
        return sum / n >= 20 || bright / n >= 0.03;
      };
      el.addEventListener('error', () => end({ why: el.error && el.error.code === 3 ? 'bad' : 'net' }));
      el.addEventListener('loadeddata', async () => {
        dog.stop();   // 讀到第一格了；之後每跳一次各自計時
        cap = setTimeout(() => end({ why: 'net' }), 90000);   // 找畫面總共最多 90 秒；超過算這次沒截到，下次打開管理端再試
        try {
          const w = el.videoWidth, h = el.videoHeight;
          if (!w || !h) return end({ why: 'bad' });
          const dur = isFinite(el.duration) && el.duration > 0 ? el.duration : 240;
          let hit = lit() ? 0 : null, lo = 0;
          if (hit === null) {
            for (const t of [0.5, 1, 2, 4, 8, 15, 30, 60, 120, 240]) {
              if (t >= dur - 0.1) break;
              await seek(t);
              if (lit()) { hit = t; break; }
              lo = t;
            }
            if (hit === null) return end({ why: 'dark' });
            while (hit - lo > 0.5) {
              const mid = (lo + hit) / 2;
              await seek(mid);
              if (lit()) hit = mid; else lo = mid;
            }
            if (el.currentTime !== hit) await seek(hit);
          }
          const scale = Math.min(1, 1280 / w);
          const big = document.createElement('canvas');
          big.width = Math.round(w * scale); big.height = Math.round(h * scale);
          big.getContext('2d').drawImage(el, 0, 0, big.width, big.height);
          big.toBlob((b) => end(b ? { blob: b } : { why: 'bad' }), 'image/jpeg', 0.85);
        } catch (e) {
          end({ why: e && e.name === 'SecurityError' ? 'cors' : 'bad' });
        }
      }, { once: true });
      dog = watchdog(el, () => end({ why: 'net' }));   // 讀到第一格之前：資料停住 30 秒、或總共 3 分鐘，才算這次讀不到
      el.src = src;
    });
  }

  /* ==========================================================
     字幕（FR-040、母版-FR-008）
     編輯面板的「字幕」一段：這支影片有哪些字幕、從哪裡來、內建的準備好了沒；加入後製的字幕檔。
     背景準備：MKV 內建的文字字幕還沒抽好的，在背景一支一支請後台抽（POST /api/admin/subs/代號/prepare），觀眾第一次看就不用等。
       不用這台電腦的流量（一集要讀約 20 MB、字幕組的字型每集都要再傳一次，背景自動做會花掉很多流量）。
       後台讀不到的 PikPak 影片（Cloudflare 讀 PikPak 常卡住，原站 FR-054 第 12 節）：「字幕」一段出現「用這台電腦準備」，
       管理員按了才由這台瀏覽器直接向 PikPak 讀、抽好交給後台存起來
     讀不出來的（沒有索引、看不懂）記在這台瀏覽器（localStorage 的 oo.subsTried），同一個檔案不再試；連不上這種一時的只記到關掉頁面為止
     ========================================================== */
  // 字幕檔名裡常見的語言寫法 → 存檔用的短寫法（和後台 backend/pikpak.js 的 subLabel 認得的相同）
  const SUB_CODES = [
    ['tc', ['tc', 'cht', 'big5', 'zh-hant', 'zh-tw', 'zh-hk', 'hant', 'zht', 'trad', '繁', '繁體', '繁体', '繁中', '正體'], '繁'],
    ['sc', ['sc', 'chs', 'gb', 'zh-hans', 'zh-cn', 'hans', 'zhs', 'simp', '简', '簡', '简体', '簡體', '简中', '簡中'], '简簡'],
    ['ja', ['ja', 'jp', 'jpn', 'jap', '日', '日文', '日語', '日语', '日本語'], '日'],
    ['en', ['en', 'eng', 'english', '英', '英文'], '英'],
  ];
  const SUB_FILE = /\.(ass|ssa)$/i;
  const stemOfName = (n) => n.replace(/\.[^.]+$/, '');
  // name 是不是以 base 開頭、而且 base 後面緊接著的不是文字或數字（和後台 backend/pikpak.js 的 startsAs 相同）
  const startsAs = (name, base) => { const n = name.toLowerCase(), b = base.toLowerCase(); return n.startsWith(b) && !/[\p{L}\p{N}]/u.test(n.charAt(b.length)); };
  function langCodes(name) {
    let text = name.toLowerCase();
    const hit = new Set();
    for (const [code, words] of SUB_CODES) for (const w of words) if (w.includes('-') && text.includes(w)) { hit.add(code); text = text.split(w).join(' '); }
    for (const tok of text.split(/[\s._&+\-\[\]()（）【】、,]+/).filter(Boolean)) {
      for (const [code, words, chars] of SUB_CODES) {
        if (words.includes(tok) || (/[㐀-鿿]/.test(tok) && [...chars].some((ch) => tok.includes(ch)))) hit.add(code);
      }
    }
    return SUB_CODES.map(([c]) => c).filter((c) => hit.has(c));
  }
  // 一支影片在 R2 裡的資料夾與檔名（後台的位置是「r2:/作品/檔名」，每一段編碼過）
  const r2Parts = (v) => { const segs = String(v.path || '').replace(/^r2:\//, '').split('/').map((s) => { try { return decodeURIComponent(s); } catch { return s; } }); return { dir: segs.slice(0, -1).join('/'), name: segs[segs.length - 1] || '' }; };
  // 檔名（不含資料夾）。PikPak 與 R2 都是位置的最後一段
  const fileNameOf = (v) => pathText(v.path).split('/').pop() || '';
  /*
   * 後製字幕要存成什麼檔名：picked 是選的檔案的名字，video 是影片的檔名。
   *   選的檔案本來就以影片檔名開頭（例如 第一集.tc.ass）：照原本的名字
   *   不是（例如 [字幕組] 作品 - 01 [CHT].ass）：改成「影片檔名.語言.ass」，語言從原本的檔名認（認不出就不加）
   */
  function subTarget(picked, video) {
    const stem = stemOfName(video), ext = (picked.match(/\.(ass|ssa)$/i) || ['', 'ass'])[1].toLowerCase();
    if (startsAs(picked.normalize('NFC'), stem)) return picked.normalize('NFC');
    const codes = langCodes(stemOfName(picked));
    return stem + (codes.length ? '.' + codes.join('.') : '') + '.' + ext;
  }
  const SUBS_TRIED = 'oo.subsTried';
  const subsTried = (() => { try { return JSON.parse(localStorage.getItem(SUBS_TRIED)) || {}; } catch { return {}; } })();
  const subsSkip = new Map();   // 這次打開頁面先不再試的：影片代號 → 原因
  let subsing = null;           // 正在背景準備的那一支
  let subPulling = null;        // 正在「用這台電腦準備」的那一支
  const subsNeed = (v) => !v.missing && v.status !== 'new' && v.src && (v.subs || []).some((s) => s.from === 'mkv' && s.format === 'ass' && !s.ready);
  // 每一個字幕寫成一列：名字、從哪裡來、現在的狀態
  function subLine(v, s) {
    if (s.from !== 'mkv') return '外掛的字幕檔（影片旁邊同名的 .ass）';
    if (s.format === 'pgs') return '影片內建・圖片字幕（播放時直接從影片讀現在附近的幾句）';
    if (s.ready) return '影片內建・已準備好';
    if (subsing === v.id || subPulling === v.id) return '影片內建・正在準備…';
    if (subsTried[v.id] === fileMark(v)) return '影片內建・讀不出來（觀眾那邊也看不到；可以放一個同名的 .ass 代替）';
    if (subsSkip.has(v.id)) return `影片內建・網站這次沒有讀到（${subsSkip.get(v.id)}），下次打開管理端再試；觀眾第一次看時也會自動準備`;
    return '影片內建・等一下會在背景準備';
  }
  // 網站讀不到的 PikPak 影片：可以改用這台電腦準備（管理員按了才做，會用到這台電腦的流量）
  const subPullable = (v) => v.source !== 'r2' && (subPulling === v.id || (subsSkip.has(v.id) && subsNeed(v) && subsTried[v.id] !== fileMark(v)));
  function subsBlock(v) {
    const subs = v.subs || [], mkv = v.ext === 'mkv';
    const info = v.mkvInfo;
    const rows = subs.map((s) => `<dt>${esc(s.label)}</dt><dd>${esc(subLine(v, s))}</dd>`).join('');
    // MKV 查的結果：還沒查、有幾條讀不出來
    const missed = info && info.missed && info.missed.length ? info.missed : [];
    const probe = !mkv ? '' : !info ? '<p class="lead">正在讀這支 MKV 裡面有沒有字幕（掃描時會讀，PikPak 的影片可能要等一兩分鐘）。</p>'
      : missed.length ? (subs.some((s) => s.from === 'mkv')
        ? `<p class="lead">這支 MKV 裡另外還有 ${missed.length} 條字幕沒有索引，網站讀不出來（上面列的照常可以看）。</p>`
        : `<p class="lead">這支 MKV 裡有 ${missed.length} 條字幕，但沒有索引，網站讀不出來${subs.length ? '' : '，所以目前沒有字幕'}。要用的話，放一個同名的 .ass。</p>`) : '';
    const name = fileNameOf(v), stem = stemOfName(name);
    const add = v.missing ? '' : v.source === 'r2'
      ? `<div class="edit__nfo edit__subadd"><button class="btn btn--ghost btn--sm" type="button" data-act="sub-add"${subAdding ? ' disabled' : ''}>${ic('plus')}${subAdding ? '正在加入…' : '加入字幕檔'}</button><span>選一個 .ass，會存成「${esc(stem)}.ass」放在影片旁邊（檔名寫了語言，例如 .tc、繁體，會保留）。同名的會換掉</span></div>
        <input type="file" id="sub-file" accept=".ass,.ssa" hidden>`
      : `<p class="lead">後製字幕：把 .ass 命名成「${esc(stem)}.ass」（可以加語言，例如「${esc(stem)}.tc.ass」），放進 PikPak 裡這支影片的同一個資料夾，再按「重新讀取 PikPak」。</p>`;
    const pull = subPullable(v)
      ? `<div class="edit__nfo edit__subadd"><button class="btn btn--ghost btn--sm" type="button" data-act="sub-pull"${subPulling ? ' disabled' : ''}>${ic('download')}${subPulling === v.id ? '正在用這台電腦準備…' : '用這台電腦準備'}</button><span>這台電腦直接向 PikPak 讀字幕那幾段（一集約 20 MB），讀好交給網站存起來，之後每個觀眾都不用等</span></div>`
      : '';
    return `<div class="fld" id="subs-box"><div class="label">字幕<i>${subs.length ? `${subs.length} 個；播放頁預設開第一個，觀眾可以換` : '沒有'}</i></div>
        ${rows ? `<dl class="facts" id="facts-subs">${rows}</dl>` : ''}
        ${pull}${probe}${add}</div>`;
  }
  // 編輯面板開著這一支時，把「字幕」那一段換成最新的（淡過去）
  function paintSubs(id) {
    const v = byId(id), box = $('#subs-box');
    if (!v || ui.editing !== id || !box) return;
    const html = subsBlock(v);
    if (box.outerHTML === html) return;
    morph(() => { const b = $('#subs-box'); if (b) b.outerHTML = html; });
  }

  // 加入後製的字幕檔（R2 的影片）：存成同名的 .ass 放在影片旁邊，再同步（播放頁就出現這個字幕）
  let subAdding = false;
  async function subAdd(file) {
    const v = byId(ui.editing);
    if (!v || v.source !== 'r2' || subAdding) return;
    if (!SUB_FILE.test(file.name)) { toast('只收 .ass 或 .ssa 字幕檔'); return; }
    if (file.size > r2.partBytes) { toast('這個字幕檔太大了（超過 ' + bytesText(r2.partBytes) + '）'); return; }
    const { dir, name } = r2Parts(v);
    const target = subTarget(file.name, name);
    subAdding = true;
    paintSubs(v.id);
    try {
      const r = await fetch('/api/admin/r2/file', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream', ...r2Name(dir + '/' + target) }, body: file });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '沒有傳成功，請再試一次。');
      const out = await api('POST', '/r2/sync');
      delete out.r2; delete out.joined;
      S = out;
      r2.at = 0;   // 「R2 檔案」那一頁下次進去重讀
      toast(`已加入字幕：${target}`);
    } catch (e) { toast(e.message); }
    subAdding = false;
    paintSubs(v.id);
    markRows();
  }

  // 背景準備下一支（一次一支）
  async function prepSubs() {
    if (subsing || document.hidden) return;
    const v = newest().find((x) => subsNeed(x) && !subsSkip.has(x.id) && subsTried[x.id] !== fileMark(x));
    if (!v) return;
    subsing = v.id;
    paintSubs(v.id);
    let ok = false, why = '', never = false;
    try {
      await api('POST', `/subs/${v.id}/prepare`, {});   // 請網站自己讀（R2、PikPak 都是），不用這台電腦的流量
      ok = true;
    } catch (e) {
      why = e.message || '讀不到';
      never = typeof e.code === 'string' || e.status === 404;   // 看不懂、沒有索引、沒有字幕：同一個檔案不再試
    }
    const now = byId(v.id);   // 準備的途中資料可能整份換過（FR-031），寫在「現在」這一份上
    if (ok && now) now.subs = now.subs.map((s) => (s.from === 'mkv' && s.format === 'ass' ? (({ prep, ...rest }) => ({ ...rest, ready: true }))(s) : s));
    else if (never) { subsTried[v.id] = fileMark(v); try { localStorage.setItem(SUBS_TRIED, JSON.stringify(subsTried)); } catch { /* 這次記著就好 */ } }
    else if (!ok) subsSkip.set(v.id, why.replace(/[。.]$/, ''));
    subsing = null;
    paintSubs(v.id);
    setTimeout(prepSubs, 400);
  }
  // 「用這台電腦準備」：網站讀不到的 PikPak 影片，管理員按了才做
  async function subPull() {
    const v = byId(ui.editing);
    if (!v || subPulling || subsing === v.id) return;
    subPulling = v.id;
    paintSubs(v.id);
    try {
      await pullSubs(v);
      const now = byId(v.id);
      if (now) now.subs = now.subs.map((s) => (s.from === 'mkv' && s.format === 'ass' ? (({ prep, ...rest }) => ({ ...rest, ready: true }))(s) : s));
      subsSkip.delete(v.id);
      toast('字幕準備好了');
    } catch (e) {
      if (typeof e.code === 'string') { subsTried[v.id] = fileMark(v); try { localStorage.setItem(SUBS_TRIED, JSON.stringify(subsTried)); } catch { /* 這次記著就好 */ } }
      toast('沒有準備好：' + (e.message || '讀不到'));
    }
    subPulling = null;
    paintSubs(v.id);
  }
  // PikPak 的影片：這台瀏覽器直接向 PikPak 讀，照索引只讀字幕那幾段，抽好交給後台存
  async function pullSubs(v) {
    const M = await import(MKV_URL);
    const first = await fetch(v.src, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin' });   // /media/代號 會轉到 PikPak 的臨時網址
    await first.body?.cancel().catch(() => {});
    if (!first.ok) throw Object.assign(new Error('影片檔讀不到（' + first.status + '）'), { status: first.status === 404 ? 0 : first.status });
    const read = M.rangeReader(first.url, { size: v.bytes || Infinity, timeout: 20000, retries: 3 });
    const head = await M.readHead(read);
    if (!head) throw Object.assign(new Error('這個檔案看不懂'), { code: 'format' });
    const all = await M.extractAll(read, head, { size: v.bytes || Infinity });
    const put = async (name, body) => {
      const r = await fetch(`/api/admin/subs/${v.id}/${name}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw Object.assign(new Error(d.error || '沒有交成功'), { status: r.status }); }
    };
    const enc = new TextEncoder();
    for (const [num, ass] of all.texts) await put(`t${num}.ass`, enc.encode(ass));
    for (let i = 0; i < all.fonts.length; i++) await put(`f${i}`, all.fonts[i].data);
    await api('POST', `/subs/${v.id}/done`, { bytes: v.bytes, tracks: all.tracks, all: all.all, fonts: all.fonts.map((f) => ({ mime: f.mime, name: f.name })), lines: all.lines });
  }

  /* ==========================================================
     編輯面板
     ========================================================== */
  const draftOf = (v) => ({
    form: v.form, seriesId: v.series || '', categoryId: v.category || '',
    season: v.edit && v.edit.season != null ? String(v.edit.season) : '',
    episode: v.edit && v.edit.episode != null ? String(v.edit.episode) : '',
    title: (v.edit && v.edit.title) || '', epTitle: (v.edit && v.edit.epTitle) || '',
    plot: (v.edit && v.edit.plot) || '', year: (v.edit && v.edit.year) || '', code: (v.edit && v.edit.code) || '',
    tags: [...v.tagIds],
  });
  const dirty = () => !!ui.draft && JSON.stringify(ui.draft) !== JSON.stringify(ui.base);
  /* 分類與標籤是誰的（FR-038）：系列中的一集、而且選了系列 → 整個系列共用的那一份（改了同系列每一集一起變）；
     其他 → 這支影片自己的。ui.target 記著現在編輯面板上那一份屬於誰：系列的代號，或空字串（影片自己） */
  const targetOf = (d) => (d.form === 'episode' && d.seriesId ? d.seriesId : '');
  function setDraft(v) {
    ui.draft = draftOf(v);
    ui.base = draftOf(v);
    ui.target = targetOf(ui.draft);
  }
  // 形態或系列換了，分類與標籤的對象跟著換：欄位改成新對象現有的內容。
  // 還沒儲存的分類、標籤修改不帶過去（不然會把另一個系列原本的蓋掉）；
  // fresh 是剛建立的新系列：它什麼都還沒有，這時反過來把現在填的帶給它
  function retarget(fresh) {
    const d = ui.draft, v = byId(ui.editing), next = targetOf(d);
    if (!v || next === ui.target) return;
    ui.target = next;
    const s = next ? S.series.find((x) => x.id === next) : null;
    const now = s ? { categoryId: s.categoryId || '', tags: [...s.tagIds] } : { categoryId: (v.own && v.own.categoryId) || '', tags: [...((v.own && v.own.tagIds) || [])] };
    ui.base.categoryId = now.categoryId;
    ui.base.tags = [...now.tags];
    if (!fresh) {
      d.categoryId = now.categoryId;
      d.tags = [...now.tags];
      $('#f-cat').value = now.categoryId;
      $$('#tagbox .chip').forEach((c) => c.remove());
      $('#f-tag').insertAdjacentHTML('beforebegin', d.tags.map(tagChip).join(''));
      suggest();
    }
    $$('#edit .js-shared').forEach((el) => { el.textContent = next ? '整個系列共用' : el.dataset.own; });
  }
  const tagName = (t) => (t.startsWith('new:') ? t.slice(4) : (S.tags.find((x) => x.id === t) || {}).name || '');
  const tagChip = (t) => `<span class="chip" data-tag="${esc(t)}">${esc(tagName(t))}<button type="button" data-untag="${esc(t)}" aria-label="移除標籤「${esc(tagName(t))}」">${ICON('x')}</button></span>`;
  const seen = (v) => (S.stats && S.stats[v.id]) || { viewers: 0, finished: 0 };   // 觀看統計：幾位會員看過、幾位看完
  const fileFacts = (v) => `<dt>觀看</dt><dd>${seen(v).viewers ? `${seen(v).viewers} 位會員看過，${seen(v).finished} 位看完` : '還沒有會員看過'}</dd><dt>片長</dt><dd>${v.secs ? clock(v.secs) : '還沒讀到'}</dd><dt>畫質</dt><dd>${esc(v.res || '還沒讀到')}</dd><dt>大小</dt><dd>${esc(v.size || '—')}</dd><dt>加入網站</dt><dd>${esc((v.createdAt || '').slice(0, 10) || '—')}</dd>`;

  function openEditor(id) {
    if (ui.editing === id) return;
    if (dirty()) { if (saving) saving.then(() => { if (!dirty()) openEditor(id); }); else nudgeDirty(); return; }
    const v = byId(id);
    if (!v) return;
    const from = ui.editing ? null : $(`.row[data-id="${id}"] .mini`);
    if (from) from.style.viewTransitionName = 'edit-cover';      // 點的那張小圖，展開成面板上方的大圖（面板已經打開時直接換內容）
    morph(() => {
      if (from) from.style.viewTransitionName = '';
      ui.editing = id;
      setDraft(v);
      renderEditor();
      markRows();
    }).then(() => { const first = $('#edit .seg__item.is-on'); if (first) first.focus({ preventScroll: true }); });
  }
  function closeEditor(force) {
    if (!ui.editing) return;
    if (!force && dirty()) { if (saving) saving.then(() => { if (!dirty()) closeEditor(false); }); else nudgeDirty(); return; }
    const id = ui.editing;
    morph(() => {
      ui.editing = null;
      ui.draft = null;
      renderEditor();
      markRows();
      const to = $(`.row[data-id="${id}"] .mini`);
      if (to) to.style.viewTransitionName = 'edit-cover';          // 大圖縮回原來那一列
    }).then(() => {
      const to = $(`.row[data-id="${id}"] .mini`);
      if (to) { to.style.viewTransitionName = ''; to.closest('.row').focus({ preventScroll: true }); }
    });
  }
  function nudgeDirty() {
    const bar = $('#edit .edit__dirty');
    if (bar) { bar.animate([{ translate: '0' }, { translate: '-6px' }, { translate: '6px' }, { translate: '0' }], { duration: 260 }); return; }
    $('#edit .edit__foot').insertAdjacentHTML('beforebegin', `<div class="edit__dirty" role="alert"><span>有修改還沒儲存</span>
      <button class="btn btn--ghost btn--sm" type="button" data-act="discard">放棄修改</button>
      <button class="btn btn--primary btn--sm" type="button" data-act="save">儲存</button></div>`);
  }

  function renderEditor() {
    const box = $('#edit');
    const v = ui.editing && byId(ui.editing);
    document.body.classList.toggle('is-editing', !!v);
    if (!v) {
      // 「影片」這一頁沒選影片時：面板留著，寫上怎麼用；其他頁不顯示面板
      box.hidden = ui.view !== 'videos';
      box.innerHTML = ui.view === 'videos' ? `<div class="edit__empty">${ICON('film')}<p>點一支影片，在這裡編輯</p><span>片名、形態、系列、標籤與介紹</span></div>` : '';
      return;
    }
    const d = ui.draft, ep = d.form === 'episode', pic = v.banner || v.thumb || v.poster;
    const shared = !!targetOf(d);   // 分類與標籤是不是整個系列共用的那一份
    box.hidden = false;
    box.innerHTML = `
      <div class="edit__cover" style="view-transition-name:edit-cover">
        ${pic ? `<img src="${esc(pic)}" alt="">` : `<span class="edit__none">${ICON('film')}</span>`}
        ${v.logo ? `<img class="edit__logo" src="${esc(v.logo)}" alt="${esc(nameOf(v))}">` : `<div class="edit__name">${esc(nameOf(v))}</div>`}
        <button class="edit__x" type="button" data-act="close" aria-label="關閉">${ICON('x')}</button>
      </div>
      <div class="edit__body">
        <div class="edit__file">${srcName(v)}：${esc(pathText(v.path).replace(/^r2:\//, ''))}</div>
        <div class="fld" style="margin-top:14px"><label for="f-code">影片編號<i>選填，播放頁的「檔案資訊」會顯示</i></label><input class="input" id="f-code" placeholder="${esc(v.nfo.code || '例如 OO-0001')}" value="${esc(d.code)}" maxlength="40" style="max-width:280px"></div>
        <div class="fld"><label for="f-cat">分類<i class="js-shared" data-own="首頁左側選單的大類">${shared ? '整個系列共用' : '首頁左側選單的大類'}</i></label>
          <select class="select" id="f-cat"><option value="">（未分類）</option>${(S.categories || []).map((c) => `<option value="${c.id}"${d.categoryId === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="fld"><div class="label">形態<i>由你選，不預設</i></div>
          <div class="seg" data-name="form" role="tablist" aria-label="形態"><span class="seg__blob"></span>
            <button class="seg__item${!ep ? ' is-on' : ''}" data-value="single" role="tab" aria-selected="${!ep}" type="button">單支影片</button>
            <button class="seg__item${ep ? ' is-on' : ''}" data-value="episode" role="tab" aria-selected="${ep}" type="button">系列中的一集</button></div></div>
        <div class="fold${ep ? '' : ' is-closed'}" id="ep-fold"><div>
          <div class="fld"><label for="f-series">系列 · 季 · 集</label>
            <div class="grid-se">
              <select class="select" id="f-series">${seriesOptions(d.seriesId)}</select>
              <input class="input" id="f-season" inputmode="numeric" placeholder="${esc(v.nfo.season ?? '季')}" value="${esc(d.season)}" aria-label="第幾季">
              <input class="input" id="f-episode" inputmode="numeric" placeholder="${esc(v.nfo.episode ?? '集')}" value="${esc(d.episode)}" aria-label="第幾集">
            </div>
            <div class="fold is-closed" id="new-series"><div><div class="add-row"><input class="input" id="f-newseries" placeholder="新系列的名稱" aria-label="新系列的名稱"><button class="btn btn--ghost btn--sm" type="button" data-act="make-series">建立</button></div></div></div>
          </div>
          <div class="fld"><label for="f-ep">這一集的名字<i>選填</i></label><input class="input" id="f-ep" placeholder="${esc(v.nfo.epTitle || '沒填時只顯示第幾季第幾集')}" value="${esc(d.epTitle)}"></div>
        </div></div>
        <div class="fold${ep && d.seriesId ? ' is-closed' : ''}" id="title-fold"><div>
          <div class="fld"><label for="f-title"><span id="title-label">${ep ? '作品名稱' : '片名'}</span><i>${v.logo ? '有 logo 時，畫面上顯示 logo' : '選填'}</i></label>
            <input class="input" id="f-title" placeholder="${esc(v.nfo.title || (v.anilist && v.anilist.native) || '未命名影片')}" value="${esc(d.title)}"></div>
        </div></div>
        <div class="fld"><label for="f-plot">說明文案<i>選填，沒填就不顯示這一段</i></label><textarea class="area" id="f-plot" placeholder="${esc(v.nfo.plot || (v.plotFrom ? v.plot : '') || '寫給觀眾看的介紹…')}">${esc(d.plot)}</textarea></div>
        <div class="fld"><label for="f-year">年份<i>選填</i></label><input class="input" id="f-year" inputmode="numeric" placeholder="${esc(v.nfo.year || '例如 2026')}" value="${esc(d.year)}" style="max-width:160px"></div>
        <div class="fld"><label for="f-tag">標籤<i class="js-shared" data-own="">${shared ? '整個系列共用' : ''}</i></label>
          <div class="tagbox" id="tagbox">${d.tags.map(tagChip).join('')}<input id="f-tag" placeholder="輸入標籤，按 Enter 加入" autocomplete="off"></div>
          <div class="suggest" id="suggest"></div></div>
        ${accessBlock(v)}
        ${aniListBlock(v)}
        <div class="fld"><div class="label">圖片<i>來自 ${srcName(v)} 裡影片旁邊的檔案</i></div>
          <dl class="facts"><dt>logo</dt><dd>${v.logo ? '已找到' : '沒有（檔名以 logo 結尾的圖片）'}</dd><dt>橫幅</dt><dd>${v.banner ? '已找到' : '沒有（檔名以 banner 結尾的圖片）'}</dd><dt>海報</dt><dd>${v.poster ? '已找到' : '沒有（檔名以 poster 結尾的直式圖片；沒有時首頁的作品卡用橫幅）'}</dd><dt>這一集的縮圖</dt><dd id="facts-thumb">${thumbFact(v)}</dd></dl></div>
        ${subsBlock(v)}
        <div class="fld"><div class="label">檔案</div><dl class="facts" id="facts-file">${fileFacts(v)}</dl>
          <div class="edit__nfo"><a class="btn btn--ghost btn--sm" href="/api/admin/videos/${v.id}/nfo" download data-nfo>${ic('download')}匯出 .nfo</a><span>下載這支影片的 .nfo（已儲存的內容），檔名和影片同名；放回影片旁邊，網站讀得回來</span></div></div>
        ${v.missing ? `<div class="fld"><button class="btn btn--danger btn--sm" type="button" data-act="remove">從清單移除</button><p class="lead">只從網站的清單移除，${srcName(v)} 裡不會有任何變動。</p></div>` : ''}
      </div>
      <div class="edit__foot">
        <div class="state"><button class="switch" type="button" role="switch" aria-checked="${v.status === 'published'}" aria-label="上架" data-toggle="${v.id}"${v.missing ? ' disabled' : ''}></button><span id="edit-status">${STATUS[v.status]}</span></div>
        <a class="btn btn--ghost btn--sm" id="edit-watch" href="watch.html?v=${v.id}" target="_blank" rel="noopener"${v.status === 'published' ? '' : ' hidden'}>${ic('out')}看播放頁</a>
        <button class="btn btn--primary btn--sm" type="button" data-act="save" disabled>儲存</button>
      </div>`;
    Seg.init(box);
    suggest();
  }
  /* ---------- AniList：從 AniList 帶入動畫的介紹資料（規劃見 Docs/plan/完整影視站規劃.md 5.4） ----------
     只在按下按鈕時查。查詢在瀏覽器裡做（js/anilist-client.js），查到的資料交給後台翻譯、存檔（FR-032）。
     系列中的一集連結在系列上（整部作品共用），單支影片連結在影片上。
     帶入後：沒有 logo 與 .nfo 時片名用日文原名；介紹是 AI 從英文翻成的日文；標籤自動加入；圖片排在自己的圖後面。 */
  const PLOT_FROM = { ai: 'AI 從英文翻成日文', wiki: '日文維基百科' };
  function aniListWhere(v) {
    if (v.form === 'episode' && v.series) return `連結在系列「${esc(seriesName(v.series))}」上，同系列每一集共用`;
    return v.form === 'episode' ? '這一集還沒選系列，會連結在這支影片上' : '連結在這支影片上';
  }
  function aniListBlock(v) {
    if (!(S && S.features && S.features.anilist)) return '';   // 這個版本沒有打開 AniList（後台的 backend/features.js）：不顯示這一塊
    const a = v.anilist;
    const head = `<div class="label">AniList<i>動畫的介紹資料，按下才查詢</i></div>`;
    if (v.status === 'new') return `<div class="fld">${head}<p class="lead">先匯入這支影片，才能帶入。</p></div>`;
    if (a) {
      const auto = (v.autoTagIds || []).map((t) => (S.tags.find((x) => x.id === t) || {}).name).filter(Boolean);
      return `<div class="fld" id="al">${head}
        <div class="al-on">
          <div class="al-on__name">${esc(a.native || a.romaji)}</div>
          <dl class="facts">
            <dt>作品</dt><dd>${esc([a.year, a.episodes ? a.episodes + ' 集' : ''].filter(Boolean).join(' · ') || '—')}</dd>
            <dt>位置</dt><dd>${aniListWhere(v)}</dd>
            <dt>介紹</dt><dd>${a.plotFrom ? PLOT_FROM[a.plotFrom] + (v.plotFrom ? '' : '（你自己的介紹優先）') : '沒有取得'}</dd>
            <dt>自動標籤</dt><dd>${auto.length ? esc(auto.join('、')) : '沒有'}</dd>
            <dt>帶入時間</dt><dd>${esc((a.fetchedAt || '').slice(0, 10))}</dd>
          </dl>
          <div class="al-on__acts">
            <a class="btn btn--ghost btn--sm" href="${esc(a.url)}" target="_blank" rel="noopener">${ic('out')}在 AniList 查看</a>
            <button class="btn btn--ghost btn--sm" type="button" data-act="al-redo">${ic('refresh')}重新帶入</button>
            <button class="btn btn--ghost btn--sm" type="button" data-act="al-unlink">解除連結</button>
          </div>
        </div></div>`;
    }
    const q = (v.form === 'episode' && v.series ? seriesName(v.series) : v.title) || v.nfo.title || '';
    return `<div class="fld" id="al">${head}
      <button class="btn btn--ghost btn--sm" type="button" data-act="al-open">${ic('download')}從 AniList 帶入</button>
      <div class="fold is-closed" id="al-fold"><div>
        <p class="lead">${aniListWhere(v)}。用作品名稱搜尋（日文、英文、羅馬拼音都可以），再點選正確的那一部。</p>
        <div class="add-row" style="margin-top:10px"><input class="input" id="al-q" placeholder="作品名稱" value="${esc(q)}" aria-label="在 AniList 搜尋的作品名稱"><button class="btn btn--ghost btn--sm" type="button" data-act="al-search">搜尋</button></div>
        <div class="al-list" id="al-list" aria-live="polite"></div>
      </div></div></div>`;
  }
  const alItem = (m) => `<button class="al-item" type="button" data-al="${m.id}">
      ${m.cover ? `<img src="${esc(m.cover)}" alt="" loading="lazy">` : '<span class="al-item__ph"></span>'}
      <span class="al-item__t"><b>${esc(m.native || m.romaji)}</b><small>${esc([m.romaji !== m.native ? m.romaji : '', m.year, m.episodes ? m.episodes + ' 集' : '', m.adult ? '限制級' : ''].filter(Boolean).join(' · '))}</small></span>
    </button>`;
  async function aniListSearch() {
    const input = $('#al-q'), list = $('#al-list');
    const q = input.value.trim();
    if (!q) { input.focus(); return; }
    list.innerHTML = '<p class="lead">搜尋中…</p>';
    try {
      const { results, used } = await window.OO_ANILIST.search(q);   // 在瀏覽器直接問 AniList（後台從 Cloudflare 問會被擋，見 js/anilist-client.js）
      const shorter = results.length && used !== q ? `<p class="lead">用完整的名稱找不到，改用「${esc(used)}」找到這些：</p>` : '';
      list.innerHTML = results.length ? shorter + results.map(alItem).join('') : '<p class="lead">找不到。換個寫法試試（例如只留主要的名稱、日文原名或英文名）。</p>';
      if (!reduce.matches) $$('.al-item', list).forEach((el, i) => el.animate([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 220, delay: i * 40, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
    } catch (err) { list.innerHTML = `<p class="lead">${esc(err.message)}</p>`; }
  }
  async function aniListApply(anilistId, btn) {
    const v = byId(ui.editing);
    if (!v) return;
    if (dirty()) { nudgeDirty(); toast('先儲存或放棄修改，再帶入'); return; }
    $$('#al button').forEach((b) => { b.disabled = true; });
    if (btn) btn.classList.add('is-busy');
    const box = $('#al-list') || $('#al .al-on');
    if (box) box.insertAdjacentHTML('beforeend', '<p class="lead al-wait">帶入中…翻譯介紹大約要 10 到 30 秒</p>');
    try {
      const found = await window.OO_ANILIST.collect(anilistId);   // 在瀏覽器查 AniList 與日文維基百科：{ media, wiki }
      S = await api('POST', `/videos/${v.id}/anilist`, found);    // 後台檢查、翻譯、存檔
      const fresh = byId(v.id);
      const from = fresh.anilist && fresh.anilist.plotFrom;
      toast(from === 'ai' ? '已帶入，介紹已翻成日文' : from === 'wiki' ? '已帶入（翻譯沒成功，介紹改用日文維基百科）' : '已帶入（沒有取得介紹）');
      setDraft(fresh);
      morph(() => { renderEditor(); refresh(false); });
    } catch (err) {
      toast(err.message);
      $$('#al button').forEach((b) => { b.disabled = false; });
      if (btn) btn.classList.remove('is-busy');
      $$('#al .al-wait').forEach((x) => x.remove());
    }
  }
  async function aniListUnlink() {
    const v = byId(ui.editing);
    if (!v) return;
    try {
      S = await api('DELETE', `/videos/${v.id}/anilist`);
      toast('已解除 AniList 的連結');
      morph(() => { renderEditor(); refresh(false); });
    } catch (err) { toast(err.message); }
  }
  const seriesOptions = (sel) => `<option value="">（還沒選系列）</option>${S.series.map((s) => `<option value="${s.id}"${sel === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="__new">＋ 新增系列…</option>`;
  function syncEditorStatus() {
    const v = ui.editing && byId(ui.editing);
    if (!v) return;
    $$('#edit [data-toggle]').forEach((b) => b.setAttribute('aria-checked', String(v.status === 'published')));
    const s = $('#edit-status'); if (s) s.textContent = STATUS[v.status];
    const w = $('#edit-watch'); if (w) w.hidden = v.status !== 'published';
  }
  function touched() {
    const b = $('#edit [data-act="save"]');
    if (b) b.disabled = !dirty();
    if (!dirty()) $$('#edit .edit__dirty').forEach((x) => x.remove());
  }
  function suggest() {
    const box = $('#suggest');
    if (!box) return;
    const typed = ($('#f-tag') || {}).value ? $('#f-tag').value.trim() : '';
    const v = byId(ui.editing);
    const have = new Set([...ui.draft.tags, ...((v && v.autoTagIds) || [])].map(tagName));   // 已經有的，包含 AniList 自動加入的
    const pool = S.tags.filter((t) => !have.has(t.name) && (!typed || t.name.includes(typed))).slice(0, 10);
    box.innerHTML = pool.map((t) => `<button type="button" data-addtag="${t.id}">${esc(t.name)}</button>`).join('')
      + (typed && !S.tags.some((t) => t.name === typed) && !have.has(typed) ? `<button type="button" data-addtag="new:${esc(typed)}">新增「${esc(typed)}」</button>` : '');
  }
  function addTag(t) {
    const name = tagName(t);
    if (!name || ui.draft.tags.some((x) => tagName(x) === name)) return;
    ui.draft.tags.push(t);
    $('#f-tag').insertAdjacentHTML('beforebegin', tagChip(t));
    $('#f-tag').value = '';
    suggest();
    touched();
  }
  function removeTag(t) {
    ui.draft.tags = ui.draft.tags.filter((x) => x !== t);
    const chip = $(`#tagbox .chip[data-tag="${CSS.escape(t)}"]`);
    if (chip) chip.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.9 }], { duration: 160, easing: 'ease' }).finished.then(() => chip.remove());
    suggest();
    touched();
  }

  // 正在存的那一次。還沒存完又點了別列或關閉面板：等它存完再照做，不要跳出「有修改還沒儲存」要人再點一次
  let saving = null;
  function save() {
    if (!saving) saving = doSave().finally(() => { saving = null; });
    return saving;
  }
  async function doSave() {
    const v = byId(ui.editing), d = ui.draft, o = ui.base;
    if (!v || !dirty()) return;
    const btns = $$('#edit [data-act="save"]');
    btns.forEach((b) => { b.disabled = true; b.classList.add('is-busy'); });   // 一按下就有反應：按鈕變成「處理中」的樣子
    try {
      const patch = {};
      if (d.form !== o.form) patch.form = d.form;
      if (d.seriesId !== o.seriesId) patch.seriesId = d.seriesId || null;
      if (d.categoryId !== o.categoryId) patch.categoryId = d.categoryId || null;
      for (const k of ['title', 'epTitle', 'plot', 'year', 'code']) if (d[k] !== o[k]) patch[k] = d[k].trim() === '' ? null : d[k];
      for (const k of ['season', 'episode']) if (d[k] !== o[k]) patch[k] = d[k].trim() === '' ? null : d[k].trim();
      // 標籤整份交給後台，一趟存完。「new:名稱」是新標籤，後台存的時候順手建立（以前是每個新標籤先各問後台一次）
      if (JSON.stringify(d.tags) !== JSON.stringify(o.tags)) patch.tags = d.tags;
      const both = 'categoryId' in patch || 'tags' in patch;
      S = await api('PATCH', '/videos/' + v.id, patch);
      const fresh = byId(v.id);
      setDraft(fresh);
      // 改的是整個系列共用的分類或標籤：說清楚同系列有幾集一起變了
      const mates = both && fresh.form === 'episode' && fresh.series ? S.videos.filter((x) => x.series === fresh.series).length : 0;
      toast(mates > 1 ? `已儲存，同系列 ${mates} 集的分類與標籤一起更新` : '已儲存');
      morph(() => { renderEditor(); refresh(false); renderSide(); });
    } catch (e) {
      toast(e.message);
      btns.forEach((b) => { b.disabled = false; b.classList.remove('is-busy'); });
    }
  }

  /* ==========================================================
     版位
     ========================================================== */
  function renderPlacements() {
    const pub = S.videos.filter((v) => v.status === 'published' && !v.missing);
    const hero = S.hero || { auto: true, secs: 8 };
    const slotBox = (slot, title, lead, none, extra = '') => {
      const items = S[slot].map(byId).filter((v) => v && v.status === 'published' && !v.missing);
      const rest = pub.filter((v) => !S[slot].includes(v.id));
      return `<section class="box">
        <div class="box__head"><div><h2>${title}</h2><p class="lead">${lead}</p></div></div>
        <div class="order" data-sortable="${slot}">${items.length ? items.map((v, i) => orderItem(v, i, slot)).join('') : `<div class="empty" style="padding:18px 0">${none}</div>`}</div>
        <div class="add-row"><select class="select" data-add="${slot}" aria-label="加入${title}"><option value="">${rest.length ? '＋ 加入影片…' : '已上架的影片都在這裡了'}</option>
          ${rest.map((v) => `<option value="${v.id}">${esc(nameOf(v))}${v.form === 'episode' && v.episode != null ? `（第 ${v.episode} 集）` : ''}</option>`).join('')}</select></div>${extra}
      </section>`;
    };
    const sec = S.sections || {};
    const tog = (key, name, note) => `<div class="toggle"><div>${name}<small>${note}</small></div><button class="switch" type="button" role="switch" aria-checked="${sec[key] !== false}" data-section="${key}" aria-label="${name}"></button></div>`;
    return `
      ${pageHead('首頁版位', '<span class="note">決定影片在首頁出現的位置；改了就生效</span>')}
      <div class="cards">
        ${slotBox('featured', '首頁推薦輪播', '首頁最上面那一大張，照這裡的順序輪播。拖曳左邊的把手調整順序。', '還沒有指定。網站會用最新上架的 3 支。', `
          <div class="toggle" style="margin-top:6px"><div>自動輪播<small>每隔幾秒自動換下一支；滑鼠停在上面時會先停住。關掉時，只有觀眾自己點才會換</small></div>
            <select class="select" id="hero-secs" aria-label="每一支停留幾秒" style="flex:none;width:120px"${hero.auto ? '' : ' disabled'}>${[5, 8, 12, 20].map((n) => `<option value="${n}"${hero.secs === n ? ' selected' : ''}>每 ${n} 秒</option>`).join('')}</select>
            <button class="switch" type="button" role="switch" aria-checked="${hero.auto}" data-hero-auto aria-label="自動輪播"></button></div>`)}
        ${slotBox('pinned', '置頂', '首頁影片清單用「最新上架」排序時，這些影片排在最前面。', '沒有置頂的影片。')}
        <section class="box"><h2>首頁區塊</h2><p class="lead">關掉的區塊，觀眾在首頁就看不到。</p>
          <div class="toggles">${tog('resume', '繼續觀看', '會員看到一半的影片')}${tog('shorts', '直式短片', '直式影片排成的那一列，側欄的「直式短片」也一起隱藏')}${tog('tags', '標籤', '找片列上的標籤按鈕與面板')}</div></section>
      </div>`;
  }
  const slotName = (slot) => (slot === 'featured' ? '推薦輪播' : '置頂');
  const orderItem = (v, i, slot) => `<div class="order__item" data-id="${v.id}" style="view-transition-name:o-${slot}-${v.id}">
      <span class="order__grip" data-grip aria-hidden="true">${ic('grip')}</span><span class="order__n">${i + 1}</span>${mini(v)}
      <div style="min-width:0"><div class="row__title">${esc(nameOf(v))}</div><div class="row__meta">${esc(metaOf(v))}</div></div>
      <button class="icon-btn" type="button" data-unslot="${slot}:${v.id}" aria-label="從${slotName(slot)}移除「${esc(nameOf(v))}」">${ICON('x')}</button></div>`;
  // 推薦輪播的設定：要不要自動換、每支停留幾秒
  async function saveHero(patch) {
    const next = { ...(S.hero || { auto: true, secs: 8 }), ...patch };
    try { S = await api('PUT', '/hero', next); toast(next.auto ? `自動輪播：每 ${next.secs} 秒換一支` : '已關掉自動輪播'); } catch (e) { toast(e.message); }
    const sel = $('#hero-secs'), sw = $('[data-hero-auto]');
    if (sel) sel.disabled = !S.hero.auto;
    if (sw) sw.setAttribute('aria-checked', String(S.hero.auto));
  }
  async function saveSlot(slot, ids, msg) {
    try { S = await api('PUT', '/placements', { [slot]: ids }); toast(msg || '已儲存'); } catch (e) { toast(e.message); }
    return refresh();
  }

  /* ==========================================================
     廣告（母版-FR-007）：網站上預先留好的四個位置，每個放一則（一張圖、一個連結、開關、起訖日期）
     後台是 /api/admin/spots/…（backend/spots.js）。改了就生效，和「分類與標籤」的欄位一樣：離開欄位就存。
     放圖照「R2 檔案」頁作品橫幅的做法（FR-051）：按格子選圖，這張圖先在格子裡淡入，傳好才換成網站上的那一張
     ========================================================== */
  const SPOT_PICS = {
    'wide:main': { label: '桌機的圖', hint: '970×250，建議放 1940×500', cls: 'wide' },
    'wide:phone': { label: '手機的圖', hint: '320×100，建議放 960×300。沒放就用桌機那張', cls: 'phone' },
    'card:main': { label: '卡片的圖', hint: '16:9，建議放 1280×720', cls: 'card' },
  };
  const SPOT_WHERE = {
    'home-top': '首頁「繼續觀看」與「影片」之間。',
    'home-feed': '首頁「影片」格子的第 4 格，大小和影片卡片一樣。橫式影片有 3 支以上、而且沒有搜尋或篩選時才出現。',
    'watch-top': '播放頁的影片標題與「同系列各集」之間。',
    'watch-feed': '播放頁「推薦影片」的第 2 張，大小和影片卡片一樣。',
  };
  const SPOT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'];
  const SPOT_MAX = 3 * 1024 * 1024;
  const spotUi = { busy: null, msg: null };   // busy：正在傳的那一格 { key, url }；msg：那一格的結果 { key, ok, text }
  const spotLocal = new Map();                 // 剛傳上去的圖：檔名 → 這台瀏覽器裡的那一張（直接顯示，換上時不會閃一下）
  const dayText = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${y} 年 ${m} 月 ${dd} 日`; };
  function spotStateText(sp) {
    if (sp.state === 'live') return '網站上正在顯示';
    if (sp.state === 'nopic') return '還沒有圖，網站上不會出現';
    if (sp.state === 'off') return '關著，網站上不會出現';
    if (sp.state === 'later') return `還沒開始：${dayText(sp.from)}起才會出現`;
    return `已經結束（到 ${dayText(sp.to)}），網站上不會出現`;
  }
  function renderSpots() {
    return `
      <div class="head"><h1>廣告</h1><span class="note">改了就生效</span></div>
      <p class="lead spots__lead">網站上預先留好的四個位置，每個放一則：一張圖、一個連結。打開、有圖、在期間之內才會出現，旁邊標「廣告」；其他時候整塊不出現。曝光與點擊在「流量」頁的「其他數據」。</p>
      <div class="cards">${S.spots ? S.spots.map(spotBox).join('')
        : '<section class="box"><h2>還不能放廣告</h2><p class="lead">這個網站還沒有接上 R2 儲存桶，廣告的圖片沒有地方放。</p></section>'}</div>`;
  }
  function spotBox(sp) {
    const field = (k, label, attrs) => `<label class="spotfield"><span>${label}</span><input class="input" value="${esc(sp[k])}" data-spot-field="${k}" data-slot="${sp.slot}" ${attrs}></label>`;
    return `<section class="box spotbox" data-spotbox="${sp.slot}" style="view-transition-name:spot-${sp.slot}">
        <div class="box__head"><div><h2>${esc(sp.label)}</h2><p class="lead">${SPOT_WHERE[sp.slot] || ''}</p></div>
          <button class="switch" type="button" role="switch" aria-checked="${sp.on}" aria-label="${sp.on ? '關掉' : '打開'}「${esc(sp.label)}」" data-spot-on="${sp.slot}"${sp.main || sp.on ? '' : ' disabled'}></button></div>
        <p class="spotstate is-${sp.state}" role="status">${esc(spotStateText(sp))}</p>
        <div class="spotpics">${(sp.kind === 'wide' ? ['main', 'phone'] : ['main']).map((k) => spotPic(sp, k)).join('')}</div>
        <div class="spotfields">
          ${field('href', '連結', 'type="url" inputmode="url" maxlength="500" placeholder="https://…（點了在新分頁打開）"')}
          ${field('name', '名稱', 'maxlength="40" placeholder="廣告主或活動名稱，寫在「廣告」旁邊"')}
          ${sp.kind === 'card' ? field('title', '標題', 'maxlength="60" placeholder="卡片上的標題"') : ''}
          <div class="spotfield spotfield--dates"><span>期間</span>
            <input class="input" type="date" value="${esc(sp.from)}" data-spot-field="from" data-slot="${sp.slot}" aria-label="「${esc(sp.label)}」的開始日期">
            <span class="spotfield__to">到</span>
            <input class="input" type="date" value="${esc(sp.to)}" data-spot-field="to" data-slot="${sp.slot}" aria-label="「${esc(sp.label)}」的結束日期">
            <small>空白就是不限；照「流量」頁設定的時區算</small></div>
        </div>
      </section>`;
  }
  function spotPic(sp, k) {
    const key = sp.slot + ':' + k, d = SPOT_PICS[sp.kind + ':' + k];
    const file = k === 'main' ? sp.main : sp.phone, url = k === 'main' ? sp.mainUrl : sp.phoneUrl;
    const busy = !!spotUi.busy && spotUi.busy.key === key;
    const src = busy ? spotUi.busy.url : file ? spotLocal.get(file) || url : '';
    const msg = !busy && spotUi.msg && spotUi.msg.key === key ? spotUi.msg : null;
    const lock = spotUi.busy ? ' disabled' : '';
    return `<div class="spotpic spotpic--${d.cls}">
        <button class="spotpic__pic${src ? '' : ' is-empty'}${busy ? ' is-busy' : ''}" type="button" data-spot-pick="${key}" aria-label="${file ? '換' : '放'}「${esc(sp.label)}」的${d.label}"${lock}>
          ${src ? `<img src="${esc(src)}" alt=""${busy ? ' class="is-new"' : ''}>` : `<span class="spotpic__empty">${ic('plus')}<span>放${d.label}</span></span>`}
          ${busy ? '<span class="spotpic__wait" aria-hidden="true"><i></i></span>' : ''}</button>
        <input type="file" accept="${SPOT_TYPES.join(',')}" hidden data-spot-file="${key}">
        <div class="spotpic__meta"><strong>${d.label}</strong><span>${d.hint}</span>${busy ? '<span>正在傳…</span>' : ''}
          ${msg ? `<span class="spotpic__msg${msg.ok ? '' : ' is-bad'}" role="status">${esc(msg.text)}</span>` : ''}
          ${file && !busy ? `<span class="spotpic__acts"><button class="btn btn--ghost btn--sm" type="button" data-spot-pick="${key}"${lock}>換一張</button><button class="btn btn--ghost btn--sm" type="button" data-spot-drop="${key}"${lock}>移除</button></span>` : ''}
        </div>
      </div>`;
  }
  const spotOf = (slot) => (S.spots || []).find((s) => s.slot === slot);
  // 選好一張圖：先在格子裡顯示這張（淡入），傳上去；成功就換上網站的那一張（不重新讀圖，沿用這台瀏覽器裡的這一張）
  async function spotPut(key, file) {
    const [slot, k] = key.split(':');
    const d = SPOT_PICS[(spotOf(slot) || {}).kind + ':' + k];
    if (!d || spotUi.busy) return;
    if (!SPOT_TYPES.includes(file.type)) { spotUi.msg = { key, ok: false, text: '只收 PNG、JPEG、WebP、AVIF 圖片。' }; return refresh(); }
    if (file.size > SPOT_MAX) { spotUi.msg = { key, ok: false, text: `這張圖太大了（${(file.size / 1048576).toFixed(1)} MB），最多 3 MB。` }; return refresh(); }
    const url = URL.createObjectURL(file);
    spotUi.busy = { key, url };
    spotUi.msg = null;
    await refresh(false);   // 格子裡直接換成這張（圖片自己淡入），不等整頁的過渡
    let ok = false, text = '';
    try {
      let r;
      try { r = await fetch(`/api/admin/spots/${slot}/pic?k=${k}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file }); }
      catch { throw new Error('連不上後台，請檢查網路。'); }
      let data = {};
      try { data = await r.json(); } catch { /* 沒有內容 */ }
      if (r.status === 401) { gate(); throw new Error(data.error || '請先登入。'); }
      if (!r.ok) throw new Error(data.error || `後台回 ${r.status}`);
      S = data;
      const now = spotOf(slot);
      const name = now && (k === 'main' ? now.main : now.phone);
      if (name) spotLocal.set(name, url);
      ok = true;
      text = now && now.state === 'live' ? '已放上，網站上馬上就會用這一張。' : '已放上。';
    } catch (err) {
      text = `沒有放上去：${err.message}`;
      URL.revokeObjectURL(url);
    }
    spotUi.busy = null;
    spotUi.msg = { key, ok, text };
    toast(ok ? `已放上${d.label}` : `${d.label}沒有放上去`);
    return refresh();
  }
  async function spotSave(slot, patch, msg) {
    try {
      S = await api('PUT', '/spots/' + slot, patch);
      const now = spotOf(slot);
      toast(typeof msg === 'function' ? msg(now) : msg);
    } catch (e) { toast(e.message); }
    return refresh();
  }
  // 開關：打開時照現在的狀態說清楚會不會出現（日期還沒到、已經過了）
  const spotOnText = (sp) => (!sp.on ? '已關掉，網站上不會出現' : sp.state === 'live' ? '已打開，網站上已經出現' : sp.state === 'later' ? `已打開，${dayText(sp.from)}起才會出現` : sp.state === 'ended' ? '已打開，但已經過了結束日期，網站上不會出現' : '已打開');

  /* ==========================================================
     從 PikPak 匯入
     ========================================================== */
  // 還沒匯入的檔案：同一個資料夾的排在一起，裡面照季、集排
  const big = (n) => (n == null ? 1e9 : n);
  const folderText = (v) => pathText(v.path).replace(/[^/]+$/, '');
  const freshFiles = () => S.videos.filter((v) => v.status === 'new').sort((a, b) => folderText(a).localeCompare(folderText(b), 'ja')
    || big(a.nfo.season) - big(b.nfo.season) || big(a.nfo.episode) - big(b.nfo.episode) || pathText(a.path).localeCompare(pathText(b.path), 'ja'));
  // 匯入之後會變成什麼（FR-038）：檔名寫了季與集（S01_E01）的，同一個資料夾歸到同一個系列；資料夾還沒有系列就用資料夾的名字建一個
  function importNote(v) {
    if (!v.named) return v.nfo.kind === 'episode' ? '.nfo：系列中的一集' : v.nfo.title ? '.nfo：單支影片' : '沒有 .nfo';
    const se = [v.nfo.season != null ? `第 ${v.nfo.season} 季` : '', v.nfo.episode != null ? `第 ${v.nfo.episode} 集` : ''].filter(Boolean).join(' · ');
    // 資料夾還沒有系列、但已經有和資料夾同名的系列：匯入時用那一個，不會再建（backend/admin.js 的匯入）
    const same = v.folder && S.series.find((x) => x.name === v.folder.trim().slice(0, 60));
    const where = v.autoSeries ? `加入系列「${seriesName(v.autoSeries)}」` : same ? `加入系列「${same.name}」` : v.folder ? `建立系列「${v.folder}」` : '';
    return [se, where].filter(Boolean).join('，');
  }
  // 勾選只改有變的地方（那一列的勾、底下那一條的數字與按鈕），不重畫整頁（FR-037）
  function syncPicks() {
    const total = S.videos.filter((v) => v.status === 'new').length;
    $$('.pick[data-pick]').forEach((el) => { const on = ui.pick.has(el.dataset.pick); el.classList.toggle('is-on', on); el.setAttribute('aria-checked', String(on)); });
    const all = !!total && ui.pick.size === total;
    const box = $('.importbar [data-act="pick-all"]');
    if (box) { box.classList.toggle('is-on', all); box.setAttribute('aria-label', all ? '全部取消' : '全選'); }
    const n = $('#pick-count');
    if (n) n.textContent = `已選 ${ui.pick.size} 個檔案，共 ${total} 個`;
    $$('.importbar [data-act^="import-"]').forEach((b) => { b.disabled = !ui.pick.size; });
  }
  function renderImport() {
    const fresh = freshFiles();
    for (const id of [...ui.pick]) if (!fresh.some((v) => v.id === id)) ui.pick.delete(id);
    const all = fresh.length && ui.pick.size === fresh.length;
    return `
      ${pageHead('從 PikPak 匯入', '<span class="note">影片資料夾裡、還沒加進網站的檔案</span>', `<button class="btn btn--ghost btn--sm" type="button" data-act="rescan">${ic('refresh')}重新讀取 PikPak</button>`)}
      ${S.source && !S.source.ok ? `<p class="lead" style="color:#ff6961">${sourceError()}</p>` : ''}
      <p class="lead">匯入後先是「草稿」，觀眾看不到；到「影片」打開上架開關才會出現在網站上。影片旁邊有 .nfo 的，片名、季、集與介紹會自動帶入。檔名寫了季與集（例如 S01_E05）的，同一個資料夾會歸到同一個系列：分類、標籤與 AniList 的資料設定一次，每一集都有。</p>
      <div class="list">${fresh.length ? fresh.map(pickRow).join('') : '<div class="empty">沒有新的檔案。把影片放進 PikPak 的影片資料夾後，按「重新讀取 PikPak」。</div>'}</div>
      ${fresh.length ? `<div class="importbar">
        <button class="check${all ? ' is-on' : ''}" type="button" data-act="pick-all" aria-label="${all ? '全部取消' : '全選'}">${ICON('check')}</button>
        <span class="grow" id="pick-count">已選 ${ui.pick.size} 個檔案，共 ${fresh.length} 個</span>
        <button class="btn btn--ghost btn--sm" type="button" data-act="import-draft"${ui.pick.size ? '' : ' disabled'}>匯入成草稿</button>
        <button class="btn btn--primary btn--sm" type="button" data-act="import-publish"${ui.pick.size ? '' : ' disabled'}>匯入並上架</button></div>` : ''}`;
  }
  const pickRow = (v) => `<div class="pick${ui.pick.has(v.id) ? ' is-on' : ''}" data-pick="${v.id}" style="view-transition-name:p-${v.id};view-transition-class:row" role="checkbox" aria-checked="${ui.pick.has(v.id)}" tabindex="0">
      <span class="check">${ICON('check')}</span>${mini(v)}
      <div style="min-width:0"><div class="row__title">${esc(nameOf(v))}</div>
        <div class="row__meta">${esc([importNote(v), v.size, v.fileDate].filter(Boolean).join(' · '))}</div>
        <div class="edit__file">${esc(pathText(v.path))}</div></div><span></span></div>`;
  async function doImport(status) {
    const ids = [...ui.pick];
    if (!ids.length) return;
    try {
      const out = await api('POST', '/import', { ids, status });
      const joined = out.joined || [];   // 這次匯入的影片歸進了哪些系列
      delete out.joined;
      S = out;
      ui.pick.clear();
      const names = joined.map(seriesName).filter(Boolean);
      toast(`已匯入 ${ids.length} 支影片${names.length ? `，歸到系列「${names.join('」「')}」` : ''}${status === 'published' ? '並上架' : '，在「影片」裡是草稿'}`);
      renderSide();
      refresh();
    } catch (e) { toast(e.message); }
  }

  /* ==========================================================
     R2 檔案：在網頁上傳、刪除、看每個作品有哪些檔案（FR-042）
     放在 R2 的影片是獨立的一條線（FR-041）：不放 PikPak、不走「從 PikPak 匯入」，傳上來先是草稿。
     上傳和這台電腦的工具（tools/r2-upload.mjs）走同一組後台入口：小檔案一次傳完；大檔案切成一段一段、同時傳 3 段。
     ========================================================== */
  const R2_EXT = /\.(mp4|m4v|mov|mkv|webm|png|webp|jpe?g|avif|ass|ssa|nfo)$/i;   // 和 backend/r2.js 收的種類相同
  const R2_VIDEO = /\.(mp4|m4v|mov|mkv|webm)$/i;
  const R2_FREE = 10 * 1024 ** 3;   // R2 每月免費的儲存量：10 GB（整個帳號所有儲存桶合計）
  // files：儲存桶裡現有的檔案（null = 還沒讀過）；plan：選好、還沒開始傳的；job：正在傳的；note：上一個動作的結果，留在頁面上直到下一個動作
  const r2 = { files: null, partBytes: 16 * 1024 * 1024, at: 0, loading: false, error: '', plan: null, job: null, note: null, art: null, artMsg: null };   // art：正在放的橫幅或總封面；artMsg：那一格上一個動作的結果（FR-051）
  const bytesText = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GB' : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const r2Kind = (name) => (R2_VIDEO.test(name) ? '影片' : /\.(ass|ssa)$/i.test(name) ? '字幕' : /\.nfo$/i.test(name) ? '介紹' : '圖片');
  // 這個檔案在片庫裡是哪一支影片（後台用「r2:/作品/檔名」當位置，每一段編碼過）
  const r2Video = (name) => S.videos.find((v) => v.source === 'r2' && v.path === 'r2:/' + name.split('/').map(encodeURIComponent).join('/'));
  const r2Name = (name) => ({ 'X-OO-Name': encodeURIComponent(name) });   // 檔名放在標頭，不放在網址上
  const r2FolderOk = (s) => !!s && s === s.trim() && s !== '.' && s !== '..' && s.length <= 200 && !/[\u0000-\u001f\u007f\\/]/.test(s);
  const r2Have = () => new Map((r2.files || []).map((f) => [f.name, f.size]));

  // 讀儲存桶裡現有的檔案，讀完重畫這一頁
  async function loadR2() {
    if (r2.loading) return;
    r2.loading = true;
    try { const d = await api('GET', '/r2'); r2.files = d.files; r2.partBytes = d.partBytes || r2.partBytes; r2.error = ''; }
    catch (e) { r2.error = e.message; r2.files = r2.files || []; }
    r2.loading = false;
    r2.at = Date.now();
    if (ui.view === 'r2') await refresh();
  }

  function renderR2() {
    if (!S.source || !S.source.r2) return `${pageHead('上傳與檔案')}<div class="empty">這個網站還沒有接上 R2 儲存桶。</div>`;
    if (!r2.job && !r2.loading && Date.now() - r2.at > 15000) loadR2();   // 進這一頁時重讀（15 秒內讀過就不重讀）
    const files = r2.files || [];
    const groups = new Map();
    for (const f of files) { const dir = f.name.split('/')[0]; if (!groups.has(dir)) groups.set(dir, []); groups.get(dir).push(f); }
    const total = files.reduce((n, f) => n + f.size, 0);
    const wmBytes = S.videos.reduce((n, v) => n + ((v.wm && v.wm.ready && v.wm.ready.bytes) || 0), 0);
    const off = r2.job || r2.art ? ' disabled' : '';
    return `
      ${pageHead('上傳與檔案', `<span class="note">${r2.files ? `${groups.size} 個作品 · ${files.length} 個檔案 · ${bytesText(total)}` : '讀取中…'}</span>`, `
        <button class="btn btn--ghost btn--sm" type="button" data-act="r2-sync"${off}>${ic('refresh')}重新同步</button>
        <button class="btn btn--ghost btn--sm" type="button" data-act="r2-pick-files"${off}>${ic('plus')}加檔案</button>
        <button class="btn btn--primary btn--sm" type="button" data-act="r2-pick-folder"${off}>${ic('upload')}上傳作品資料夾</button>`)}
      <input type="file" id="r2-folder" webkitdirectory multiple hidden><input type="file" id="r2-files" multiple hidden>
      <p class="lead">放在 R2 的影片是獨立的一條線：在這裡上傳與刪除，不經過 PikPak。傳上來先是「草稿」，到「影片」確認後再上架；播放時一律由這個網站送出。一部作品一個資料夾，裡面的擺法和 PikPak 一樣：影片（檔名寫 S01_E01 會認出季與集）、logo、banner、poster、縮圖、.ass 字幕、.nfo。後製字幕：按「加檔案」只選 .ass，會自動放到檔名相同的影片旁邊。</p>
      ${r2.error ? `<p class="lead" style="color:#ff6961">${esc(r2.error)}</p>` : ''}
      ${r2.note ? `<p class="r2note${r2.note.ok ? '' : ' is-bad'}" role="status">${esc(r2.note.text)}</p>` : ''}
      <div class="r2use"><div class="meter" role="img" aria-label="片庫用了免費額度的 ${Math.round(Math.min(1, total / R2_FREE) * 100)}%"><span style="--p:${(Math.min(1, total / R2_FREE) * 100).toFixed(1)}%"></span></div>
        <span>片庫已用 ${bytesText(total)}${wmBytes ? `，隱形水印的分段另外用 ${bytesText(wmBytes)}` : ''}。R2 每月免費 10 GB（整個帳號所有儲存桶合計），超過的每 GB 每月 0.015 美元。</span></div>
      ${files.some((f) => R2_VIDEO.test(f.name)) ? `<p class="lead" id="r2-wm-lead">隱形水印是可選的：要加的影片，改用這台 Mac 上的「OO 水印」應用程式上傳（apps 資料夾裡），它會先在 Mac 上做成「每位會員各一份」的版本再傳上來，外流時查得出是誰。這裡上傳的影片沒有隱形水印；已經做好的可以在下面關掉或再打開。</p>` : ''}
      <div class="cards">
        ${r2.job ? r2JobBox() : r2.plan ? r2PlanBox() : ''}
        ${[...groups].map((g, i) => r2FolderBox(g, i)).join('') || (r2.files && !r2.job && !r2.plan ? '<div class="empty">R2 裡還沒有檔案。按「上傳作品資料夾」，選這台電腦上的一個作品資料夾。</div>' : '')}
      </div>`;
  }

  /* ---------- 每個作品有哪些檔案；刪除要先展開確認 ---------- */
  // 確認的那一條平常收著，按垃圾桶才展開；裡面寫清楚會刪掉什麼
  const r2Confirm = (key, text) => `<div class="fold is-closed" data-r2confirm="${esc(key)}"><div><div class="r2confirm"><span>${esc(text)}</span>
      <button class="btn btn--ghost btn--sm" type="button" data-r2no>取消</button><button class="btn btn--danger btn--sm" type="button" data-r2del="${esc(key)}">刪除</button></div></div></div>`;
  // 檔案名字 → 過渡用的短代號（只能用英文字母與數字）
  const r2Tag = (name) => { let h = 5381; for (const c of name) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36) + name.length.toString(36); };
  function r2FileRow(f) {
    const short = f.name.split('/').slice(1).join('/');
    const isVideo = R2_VIDEO.test(f.name);
    const v = isVideo ? r2Video(f.name) : null;
    const state = !isVideo ? '<span></span>'
      : v ? `<span class="state"><span class="dot is-${v.status}"></span>${STATUS[v.status]}</span>`
        : '<span class="state"><span class="dot"></span>還沒登記</span>';
    // 已交付的客製影片（業主版-FR-026）：後台只刪檔案，片庫那一筆留著（backend/admin.js 的 kept），照後台真的做的事寫
    const to = v && v.delivered ? v.delivered.to || '粉絲' : '';
    const warn = !isVideo ? '刪除這個檔案。刪了救不回來。'
      : v && v.delivered ? `刪除這支影片的檔案。它是交付給 ${to} 的客製影片：只刪檔案，片庫裡那一筆會留著、不會移除，但 ${to} 就看不了，要把同名的檔案傳回這個作品資料夾才看得到。刪了救不回來。`
        : v ? `刪除這支影片的檔案，片庫裡那一支（${STATUS[v.status]}）也會一起移除${v.status === 'published' ? '，網站上就看不到了' : ''}。刪了救不回來。`
          : '刪除這支影片的檔案。刪了救不回來。';
    // 一個檔案（連同它的刪除確認、水印那一列）是一個過渡的整體（FR-051）：多一列、少一列時，其他列滑到新位置，新的淡入、刪掉的淡出
    return `<div class="r2item" style="view-transition-name:r2f-${r2Tag(f.name)};view-transition-class:row"><div class="r2file" data-r2file="${esc(f.name)}"><span class="r2file__kind">${r2Kind(f.name)}</span><span class="r2file__name">${esc(short)}</span><span class="r2file__size">${bytesText(f.size)}</span>${state}
        <button class="icon-btn" type="button" data-r2ask="file:${esc(f.name)}" aria-label="刪除「${esc(short)}」"${r2.job ? ' disabled' : ''}>${ic('trash')}</button></div>${r2Confirm('file:' + f.name, warn)}${v ? r2WmRow(v, short) : ''}</div>`;
  }

  /* ---------- 隱形水印：R2 影片的可選項目（FR-043） ----------
     要加水印的影片，由這台 Mac 上的「OO 水印」應用程式先處理好再上傳（apps/wm/）。這裡只能關掉、再打開已經做好的，或清掉做好的分段 */
  function r2WmText(v) {
    const w = v.wm || {};
    if (w.on && w.ready) return `已啟用，每位會員各一份（${w.ready.n} 段，${bytesText(w.ready.bytes)}）`;
    if (w.ready) return `關著（做好的分段還留著，${bytesText(w.ready.bytes)}）`;
    return '沒有。要加的話，用這台 Mac 上的「OO 水印」上傳這支影片所在的資料夾';
  }
  function r2WmRow(v, short) {
    const w = v.wm || {};
    const keepOff = !w.on && w.ready;   // 關著、但做好的分段還在：可以清掉省空間
    return `<div class="r2wm" data-r2wmrow="${v.id}">
        ${w.ready ? `<button class="switch switch--sm" type="button" role="switch" aria-checked="${!!w.on}" aria-label="${w.on ? '關掉' : '打開'}「${esc(short)}」的隱形水印" data-r2wm="${v.id}"${r2.job ? ' disabled' : ''}></button>` : ''}
        <span class="r2wm__t">隱形水印：<span data-r2wmtext="${v.id}">${esc(r2WmText(v))}</span></span>
        ${keepOff ? `<button class="btn btn--ghost btn--sm" type="button" data-r2ask="wm:${v.id}"${r2.job ? ' disabled' : ''}>清掉分段</button>` : ''}</div>
      ${keepOff ? r2Confirm('wm:' + v.id, `清掉這支影片做好的水印分段（${bytesText(w.ready.bytes)}）。之後要再加水印，要用 Mac 上的「OO 水印」重新處理一次。清了救不回來。`) : ''}`;
  }
  async function r2WmToggle(id, btn) {
    const v = byId(id);
    if (!v) return;
    const on = !(v.wm && v.wm.on);
    btn.setAttribute('aria-checked', String(on));
    btn.disabled = true;
    try {
      S = await api('PUT', `/videos/${id}/watermark`, { on });
      const now = byId(id);
      toast(!on ? '已關掉這支影片的隱形水印，改回照常播放' : now && now.wm.on ? '已打開隱形水印' : '沒有打開');
    } catch (e) { toast(e.message); }
    refresh();
  }
  /* ---------- 作品的橫幅與總封面（FR-051） ----------
     每個作品兩格：橫幅（橫式，首頁主打與播放頁用）、總封面（直式，首頁把整部作品收成一張卡片時用）。
     選一張圖就傳到作品資料夾的最上層，自動取成網站認得的名字（banner.副檔名、poster.副檔名，規則見 backend/pikpak.js 開頭）。
     原本的那一張（同一種、整部作品共用的）要等新的傳好才刪，中途失敗也不會兩張都沒有。
     換圖時新名字和舊的不同（banner ↔ new_banner）：網站上的圖片代號跟著位置走，名字不同，瀏覽器才不會繼續顯示快取裡的舊圖。
     結果寫在那一格自己的說明裡，不放在頁面上方：上方多一行會把整頁往下推，過渡時新舊兩份文字會疊在一起。 */
  const R2_ART = {
    banner: { label: '橫幅', hint: '橫式 16:9，例如 1920×1080', use: '用在首頁主打與播放頁', none: '還沒有', gone: '網站改用 AniList 的橫幅（有連結時），沒有就不顯示橫幅' },
    poster: { label: '總封面', hint: '直式 2:3，例如 1000×1500', use: '用在首頁的作品卡片', none: '還沒有，卡片先用橫幅裁成直式', gone: '首頁的作品卡片改用橫幅裁成直式' },
  };
  const R2_IMG = /\.(png|webp|jpe?g|avif)$/i;
  const r2Local = new Map();   // 剛傳上去的圖：名字 → 這台瀏覽器裡的那一張（直接顯示，不必等網站送回來，換上時不會閃一下）
  const r2ArtOf = (dir, role) => (r2.files || []).filter((f) => f.role === role && f.name.split('/')[0] === dir);
  function r2ArtSlot(dir, list, role, i) {
    const a = R2_ART[role], key = role + ':' + dir;
    const cur = list.find((f) => f.role === role && f.use);
    const busy = !!r2.art && r2.art.dir === dir && r2.art.role === role;
    const src = busy ? r2.art.url : cur ? r2Local.get(cur.name) || cur.src : '';
    const lock = r2.job || r2.art ? ' disabled' : '';
    const msg = !busy && r2.artMsg && r2.artMsg.key === key ? r2.artMsg : null;
    return `<div class="r2art__slot r2art__slot--${role}" data-r2artslot="${esc(key)}">
        <button class="r2art__pic${src ? '' : ' is-empty'}${busy ? ' is-busy' : ''}" type="button" data-r2art="${esc(key)}" style="view-transition-name:r2art-${i}-${role};view-transition-class:r2box" aria-label="${cur ? '換' : '放'}「${esc(dir)}」的${a.label}"${lock}>
          ${src ? `<img src="${esc(src)}" alt=""${busy && r2.art.fresh ? ' class="is-new"' : ''}>` : `<span class="r2art__empty">${ic('plus')}<span>放${a.label}</span></span>`}
          ${busy ? '<span class="r2art__wait" aria-hidden="true"><i></i></span>' : ''}</button>
        <input type="file" accept="image/png,image/webp,image/jpeg,image/avif" hidden data-r2artin="${esc(key)}">
        <div class="r2art__meta"><strong>${a.label}</strong><span>${a.hint}</span><span class="r2art__state">${busy ? '正在傳…' : cur ? a.use : a.none}</span>${msg ? `<span class="r2art__msg${msg.ok ? '' : ' is-bad'}" role="status">${esc(msg.text)}</span>` : ''}
          ${cur && !busy ? `<span class="r2art__acts"><button class="btn btn--ghost btn--sm" type="button" data-r2art="${esc(key)}"${lock}>換一張</button><button class="btn btn--ghost btn--sm" type="button" data-r2ask="art:${esc(key)}"${lock}>移除</button></span>` : ''}</div>
      </div>`;
  }
  // 選好一張圖：先在格子裡顯示這張，傳到 R2，再刪掉原本的那一張，最後同步（網站馬上改用新的）
  async function r2ArtPut(key, file) {
    const role = key.slice(0, key.indexOf(':')), dir = key.slice(key.indexOf(':') + 1), a = R2_ART[role];
    if (!a || r2.job || r2.art) return;
    const ext = (file.name.match(R2_IMG) || [])[1];
    if (!ext) { r2.artMsg = { key, ok: false, text: '只收 PNG、WebP、JPEG、AVIF 圖片。' }; return refresh(); }
    if (file.size > r2.partBytes) { r2.artMsg = { key, ok: false, text: `這張圖太大了（${bytesText(file.size)}），最多 ${bytesText(r2.partBytes)}。` }; return refresh(); }
    const e = ext.toLowerCase() === 'jpeg' ? 'jpg' : ext.toLowerCase();
    const old = r2ArtOf(dir, role);
    const base = [`${role}.${e}`, `new_${role}.${e}`, `${Date.now()}_${role}.${e}`].find((n) => !old.some((f) => f.name === dir + '/' + n));
    const url = URL.createObjectURL(file);
    r2.art = { dir, role, url, fresh: true };
    r2.artMsg = null;
    await refresh(false);   // 格子裡直接換成這張（圖片自己淡入），不等整頁的過渡
    r2.art.fresh = false;
    let ok = false, sent = false, text = '';
    try {
      await r2ArtSend(dir + '/' + base, file);
      sent = true;
      let out = null;
      for (const f of old) out = await api('DELETE', '/r2/file', {}, r2Name(f.name));   // 刪的時候後台會順便同步
      if (!out) out = await api('POST', '/r2/sync');
      delete out.r2; delete out.joined;
      S = out;
      r2Local.set(dir + '/' + base, url);
      ok = true;
      text = '已放上，網站馬上就會用這一張。';
      renderSide();
    } catch (err) {
      text = sent ? `新的已經傳上去，但原本那一張沒有刪掉（${err.message}）：請按「重新同步」，再到下面的檔案清單刪掉舊的。` : `沒有放上去：${err.message}`;
      if (!sent) URL.revokeObjectURL(url);
    }
    r2.art = null;
    r2.artMsg = { key, ok, text };
    toast(ok ? `已放上${a.label}` : `${a.label}沒有放上去`);
    while (r2.loading) await new Promise((r) => setTimeout(r, 100));   // 前一次讀取還沒回來的話，等它，再讀一次最新的
    await loadR2();
  }
  // 傳一張圖（一定在一段以內）。和其他檔案用同一個入口（PUT /r2/file）
  async function r2ArtSend(name, file) {
    let r;
    try { r = await fetch('/api/admin/r2/file', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream', ...r2Name(name) }, body: file }); }
    catch { throw new Error('連不上後台，請檢查網路。'); }
    let data = {};
    try { data = await r.json(); } catch { /* 沒有內容 */ }
    if (r.status === 401) { gate(); throw new Error(data.error || '請先登入。'); }
    if (!r.ok) throw new Error(data.error || `後台回 ${r.status}`);
  }
  function r2FolderBox([dir, list], i) {
    const size = list.reduce((n, f) => n + f.size, 0);
    const vids = list.filter((f) => R2_VIDEO.test(f.name));
    const known = vids.map((f) => r2Video(f.name)).filter(Boolean);
    const gone = known.filter((v) => !v.delivered), kept = known.length - gone.length;   // 已交付的客製影片只刪檔案、片庫那一筆留著（業主版-FR-026）
    const live = gone.filter((v) => v.status === 'published').length;
    const warn = `刪除整個作品「${dir}」：${list.length} 個檔案（${bytesText(size)}）全部刪掉${gone.length ? `，片庫裡的 ${gone.length} 支影片一起移除${live ? `（其中 ${live} 支已上架，網站上就看不到了）` : ''}` : ''}${kept ? `；已交付的客製影片 ${kept} 支只刪檔案，片庫那一筆會留著、不會移除，但買到的人就看不了` : ''}。刪了救不回來。`;
    // 每個作品框自己是一個過渡的整體（FR-051）：上方多一行結果說明、框被往下推時，整個框平順滑到新位置，不會和舊位置的文字疊在一起
    return `<section class="box" data-r2folder="${esc(dir)}" style="view-transition-name:r2box-${i};view-transition-class:r2box">
        <div class="box__head"><div><h2>${esc(dir)}</h2><p class="lead">${vids.length} 支影片 · ${list.length} 個檔案 · ${bytesText(size)}</p></div>
          <button class="icon-btn" type="button" data-r2ask="folder:${esc(dir)}" aria-label="刪除整個作品「${esc(dir)}」"${r2.job ? ' disabled' : ''}>${ic('trash')}</button></div>
        ${r2Confirm('folder:' + dir, warn)}
        <div class="r2art">${r2ArtSlot(dir, list, 'banner', i)}${r2ArtSlot(dir, list, 'poster', i)}</div>
        ${['banner', 'poster'].map((role) => { const n = list.filter((f) => f.role === role).length; return n ? r2Confirm(`art:${role}:${dir}`, `移除「${dir}」的${R2_ART[role].label}${n > 1 ? `（共用的 ${n} 張都刪掉）` : ''}。${R2_ART[role].gone}。刪了救不回來。`) : ''; }).join('')}
        <div class="r2files">${list.map(r2FileRow).join('')}</div></section>`;
  }
  async function r2Delete(key, btn) {
    const kind = key.slice(0, key.indexOf(':')), name = key.slice(key.indexOf(':') + 1);
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      if (kind === 'art') {   // 移除作品的橫幅或總封面（FR-051；name 是「橫幅或總封面:作品資料夾」）：整部作品共用的那幾張都刪掉
        const role = name.slice(0, name.indexOf(':')), dir = name.slice(name.indexOf(':') + 1);
        let out = null;
        for (const f of r2ArtOf(dir, role)) out = await api('DELETE', '/r2/file', {}, r2Name(f.name));
        if (out) { delete out.r2; S = out; renderSide(); }
        r2.artMsg = { key: name, ok: true, text: `已移除。${R2_ART[role].gone}。` };
        toast(`已移除${R2_ART[role].label}`);
        await loadR2();
        return;
      }
      if (kind === 'wm') {   // 清掉某支影片做好的水印分段（name 是影片代號）
        const out = await api('DELETE', `/videos/${name}/watermark`);
        const n = out.wm.removed;
        delete out.wm;
        S = out;
        r2.note = { ok: true, text: `已清掉水印分段（${n} 個檔案）。` };
        renderSide();
        await loadR2();
        return;
      }
      const out = await api('DELETE', '/r2/' + kind, {}, r2Name(name));
      const info = out.r2;
      delete out.r2;
      S = out;
      const also = info.dropped ? `，片庫裡的 ${info.dropped} 支影片一起移除` : '';
      // 後台留著的（kept：已交付的客製影片，業主版-FR-026）照後台回的數字寫：片庫那一筆還在，但買到的人看不了
      const keep = info.kept ? `；已交付的客製影片 ${info.kept} 支只刪了檔案，片庫那一筆留著，但買到的人看不了，把同名的檔案傳回「${kind === 'folder' ? name : name.split('/')[0]}」才看得到` : '';
      r2.note = { ok: true, text: kind === 'folder' ? `已刪除作品「${name}」：${info.removed} 個檔案${also}${keep}。` : `已刪除「${name.split('/').slice(1).join('/')}」${also}${keep}。` };
      renderSide();
    } catch (e) { r2.note = { ok: false, text: '沒有刪成功：' + e.message }; }
    await loadR2();
  }
  async function r2Sync(btn) {
    if (btn) btn.disabled = true;
    try {
      const out = await api('POST', '/r2/sync');
      const info = out.r2;
      delete out.r2; delete out.joined;
      S = out;
      r2.note = { ok: true, text: `已同步：R2 裡共 ${info.objects} 個檔案，其中影片 ${info.videos} 支；這次新登記 ${info.added} 支草稿。` };
      renderSide();
    } catch (e) { r2.note = { ok: false, text: '同步沒有成功：' + e.message }; }
    await loadR2();
  }

  /* ---------- 上傳：選好之後先列出來給人看，按「開始上傳」才傳 ---------- */
  // list：瀏覽器給的檔案；folder：是不是用「選資料夾」選的（這時每個檔案帶著「資料夾/檔名」）
  function r2Pick(list, folder) {
    const items = [], skipped = new Set();
    let into = '';
    for (const f of [...list]) {
      const rel = folder && f.webkitRelativePath ? f.webkitRelativePath.split('/') : [f.name];
      const base = rel[rel.length - 1].normalize('NFC');
      if (folder && !into) into = rel[0].normalize('NFC');
      if (base.startsWith('.')) continue;                                                  // .DS_Store 之類，不用提
      if (folder && rel.length > 2) { skipped.add(rel[1] + '/（子資料夾）'); continue; }
      if (!R2_EXT.test(base)) { skipped.add(base + '（不是影片、圖片、字幕或 .nfo）'); continue; }
      if (!f.size) { skipped.add(base + '（空的檔案）'); continue; }
      items.push({ file: f, base, size: f.size });
    }
    items.sort((a, b) => a.base.localeCompare(b.base, 'ja'));
    // 只選了字幕檔（不是整個資料夾）：後製字幕（母版-FR-008）。每一個自動配到同名的影片，放進它所在的資料夾，不用填資料夾的名字
    const subs = !folder && items.length > 0 && items.every((it) => SUB_FILE.test(it.base));
    if (subs) for (const it of items) it.to = subRoute(it.base);
    r2.note = null;
    r2.plan = { into, items, skipped: [...skipped], subs };
    refresh();
  }
  // 一個字幕檔配到哪一支影片：檔名以影片檔名開頭的那一支（有好幾支時取檔名最長的，第1集 不會配到 第10集）。
  // 回傳 { name: R2 裡要放的位置, video }；只有 PikPak 裡有同名影片時回傳 { pikpak: true }；都沒有回傳 null
  function subRoute(base) {
    const hit = (src) => S.videos.filter((v) => !v.missing && v.source === src && startsAs(base, stemOfName(fileNameOf(v))))
      .sort((a, b) => fileNameOf(b).length - fileNameOf(a).length)[0];
    const v = hit('r2');
    if (v) { const { dir, name } = r2Parts(v); return { name: dir + '/' + base, video: name }; }
    return hit('pikpak') ? { pikpak: true } : null;
  }
  // 這一批裡真的要傳的：R2 裡已經有同名、同大小的跳過（所以中斷之後再選一次同一個資料夾，會接著傳）
  function r2Todo() {
    const p = r2.plan, into = p.into.normalize('NFC'), have = r2Have();
    if (p.subs) return p.items.filter((it) => it.to && it.to.name && have.get(it.to.name) !== it.size);
    return r2FolderOk(into) ? p.items.filter((it) => have.get(into + '/' + it.base) !== it.size) : [];
  }
  function r2PlanRows() {
    const p = r2.plan, into = p.into.normalize('NFC'), have = r2Have(), ok = r2FolderOk(into);
    if (p.subs) {
      // 狀態欄只放短字；配到哪一支寫在檔名下面一行（手機上狀態欄收起來，這一行還看得到）
      return p.items.map((it) => {
        const to = it.to, has = to && to.name ? have.get(to.name) : undefined;
        const state = !to ? '配不到' : to.pikpak ? 'PikPak 的影片' : has === it.size ? '已經有了，跳過' : has === undefined ? '新加入' : '換掉現有的';
        const where = !to ? '沒有檔名相同的影片，不會傳' : to.pikpak ? '要放進 PikPak 裡那支影片的旁邊，這裡不會傳' : `放在「${to.video}」旁邊`;
        return `<div class="r2file${!to || to.pikpak || has === it.size ? ' is-skip' : ''}"><span class="r2file__kind">字幕</span><span class="r2file__name r2file__name--two"><span>${esc(it.base)}</span><small>${esc(where)}</small></span><span class="r2file__size">${bytesText(it.size)}</span><span class="state">${esc(state)}</span><span></span></div>`;
      }).join('');
    }
    return p.items.map((it) => {
      const has = ok ? have.get(into + '/' + it.base) : undefined;
      const note = has === undefined ? '' : has === it.size ? '已經有了，跳過' : '會換掉現有的';
      return `<div class="r2file${has === it.size ? ' is-skip' : ''}"><span class="r2file__kind">${r2Kind(it.base)}</span><span class="r2file__name">${esc(it.base)}</span><span class="r2file__size">${bytesText(it.size)}</span><span class="state">${note}</span><span></span></div>`;
    }).join('');
  }
  function r2PlanSum() {
    const p = r2.plan, into = p.into;
    if (!p.items.length) return '這一批裡沒有可以傳的檔案（要影片、圖片、.ass 字幕或 .nfo）。';
    if (p.subs) {
      const todo = r2Todo(), lost = p.items.filter((it) => !it.to || it.to.pikpak).length;
      if (!todo.length) return lost === p.items.length ? '這些字幕檔都找不到 R2 裡同名的影片。字幕檔的名字要以影片的檔名開頭，例如「影片檔名.tc.ass」。' : '這些字幕 R2 裡都已經有了，沒有需要傳的。';
      return `會傳 ${todo.length} 個字幕檔，各自放到同名影片的旁邊${lost ? `；${lost} 個配不到，不會傳` : ''}。`;
    }
    if (!into.trim()) return '請先填作品資料夾的名字。';
    if (!r2FolderOk(into.normalize('NFC'))) return '作品資料夾的名字不能有斜線，前後也不能有空白。';
    const todo = r2Todo(), skip = p.items.length - todo.length;
    return todo.length ? `會傳 ${todo.length} 個檔案，共 ${bytesText(todo.reduce((n, it) => n + it.size, 0))}${skip ? `；${skip} 個已經有了，跳過` : ''}。` : '這些檔案 R2 裡都已經有了，沒有需要傳的。';
  }
  function r2PlanBox() {
    const p = r2.plan;
    const folders = [...new Set((r2.files || []).map((f) => f.name.split('/')[0]))];
    return `<section class="box" id="r2-plan">
        <h2>${p.subs ? '準備加入字幕' : '準備上傳'}</h2>
        ${p.subs ? '<p class="lead">後製字幕：每個字幕檔放到檔名相同的影片旁邊（字幕檔的名字以影片的檔名開頭，後面可以加語言，例如 .tc）。傳好之後播放頁就會出現。</p>' : `<div class="fld"><label for="r2-into">作品資料夾的名字<i>R2 裡的資料夾；新的作品會用它當系列的名字</i></label>
          <input class="input" id="r2-into" value="${esc(p.into)}" placeholder="例如：作品的名字" maxlength="200" list="r2-folders">
          <datalist id="r2-folders">${folders.map((f) => `<option value="${esc(f)}"></option>`).join('')}</datalist></div>`}
        <div class="r2files" id="r2-plan-list">${r2PlanRows()}</div>
        ${p.skipped.length ? `<p class="lead">不會傳的：${esc(p.skipped.join('、'))}</p>` : ''}
        <div class="r2bar"><span class="grow" id="r2-plan-sum">${esc(r2PlanSum())}</span>
          <button class="btn btn--ghost btn--sm" type="button" data-act="r2-plan-cancel">取消</button>
          <button class="btn btn--primary btn--sm" type="button" data-act="r2-start"${r2Todo().length ? '' : ' disabled'}>開始上傳</button></div></section>`;
  }
  // 改名字時只更新會變的地方（每個檔案的說明、底下那一行、按鈕），不重畫整頁，輸入框才不會跳掉
  function r2PlanPaint() {
    if (!r2.plan || !$('#r2-plan')) return;
    $('#r2-plan-list').innerHTML = r2PlanRows();
    $('#r2-plan-sum').textContent = r2PlanSum();
    $('#r2-plan [data-act="r2-start"]').disabled = !r2Todo().length;
  }

  /* ---------- 上傳進行中 ---------- */
  const r2Sent = (j) => j.items.reduce((n, it) => n + Math.min(it.sent, it.size), 0);
  const r2JobText = (j) => `已傳 ${bytesText(r2Sent(j))}／${bytesText(j.total)}（${Math.floor((r2Sent(j) / j.total) * 100)}%）· 第 ${Math.min(j.done + 1, j.items.length)}／${j.items.length} 個檔案${j.cancelled ? ' · 正在取消…' : ''}`;
  const r2ItemState = (it) => (it.state === 'done' ? '傳好了' : it.state === 'fail' ? '沒有傳成功' : it.state === 'run' ? Math.floor((Math.min(it.sent, it.size) / it.size) * 100) + '%' : '等待中');
  function r2JobBox() {
    const j = r2.job;
    return `<section class="box" id="r2-job">
        <div class="box__head"><div><h2>正在上傳到「${esc(j.into)}」</h2><p class="lead" id="r2-job-text">${esc(r2JobText(j))}</p></div>
          <button class="btn btn--ghost btn--sm" type="button" data-act="r2-job-cancel"${j.cancelled ? ' disabled' : ''}>取消上傳</button></div>
        <div class="meter"><span id="r2-job-bar" style="--p:${((r2Sent(j) / j.total) * 100).toFixed(2)}%"></span></div>
        <p class="lead">上傳期間請不要關掉這一頁。可以到別的頁面做事，回來還看得到進度。</p>
        <div class="r2files">${j.items.map((it, i) => `<div class="r2file"><span class="r2file__kind">${r2Kind(it.base)}</span><span class="r2file__name">${esc(it.base)}</span><span class="r2file__size">${bytesText(it.size)}</span><span class="state" data-job="${i}">${r2ItemState(it)}</span><span></span></div>`).join('')}</div></section>`;
  }
  // 進度只改數字與那一條的長度，不重畫（一秒會來很多次，所以一格畫面最多更新一次）
  let r2Frame = 0;
  function r2Paint() {
    if (r2Frame) return;
    r2Frame = requestAnimationFrame(() => {
      r2Frame = 0;
      const j = r2.job;
      if (!j || !$('#r2-job')) return;
      $('#r2-job-text').textContent = r2JobText(j);
      $('#r2-job-bar').style.setProperty('--p', ((r2Sent(j) / j.total) * 100).toFixed(2) + '%');
      j.items.forEach((it, i) => { const el = $(`#r2-job [data-job="${i}"]`); if (el) el.textContent = r2ItemState(it); });
    });
  }
  // 送出一段檔案內容。用 XMLHttpRequest 是因為只有它報得出「已經傳了多少」
  function r2Put(job, path, name, blob, onSent) {
    return new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      const end = (fn, arg) => { job.live.delete(x); fn(arg); };
      x.open('PUT', '/api/admin' + path);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('X-OO-Name', encodeURIComponent(name));
      x.responseType = 'json';
      x.upload.onprogress = (e) => onSent(e.loaded);
      x.onload = () => (x.status === 200 && x.response ? end(ok, x.response) : end(no, Object.assign(new Error((x.response && x.response.error) || `後台回 ${x.status}`), { status: x.status })));
      x.onerror = () => end(no, new Error('連線中斷'));
      x.onabort = () => end(no, new Error('已取消'));
      job.live.add(x);
      x.send(blob);
    });
  }
  // 連線中斷、或後台與 R2 暫時出錯（5 開頭）會再試，最多 3 次；後台明確拒絕的（4 開頭）、已經取消或這個檔案已經失敗的，不再試
  async function r2PutRetry(job, it, path, blob, onSent) {
    for (let n = 1; ; n++) {
      try { return await r2Put(job, path, it.name, blob, onSent); }
      catch (e) {
        onSent(0);
        if (job.cancelled || it.halt || n >= 3 || (e.status >= 400 && e.status < 500)) throw e;
        await new Promise((r) => setTimeout(r, n * 1500));
      }
    }
  }
  // 傳一個檔案：一段以內的一次傳完；比較大的切成一段一段，同時傳 3 段，全部到了再請 R2 接成一個檔案
  async function r2Send(job, it) {
    const part = r2.partBytes;
    if (it.size <= part) {
      await r2PutRetry(job, it, '/r2/file', it.file, (n) => { it.sent = n; r2Paint(); });
      it.sent = it.size;
      return;
    }
    const up = await api('POST', '/r2/upload', {}, r2Name(it.name));
    const count = Math.ceil(it.size / part), sent = new Array(count).fill(0), parts = [];
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= count || job.cancelled || it.halt) return;
        const got = await r2PutRetry(job, it, `/r2/upload/${up.id}/${i + 1}`, it.file.slice(i * part, (i + 1) * part), (n) => { sent[i] = n; it.sent = sent.reduce((a, b) => a + b, 0); r2Paint(); });
        sent[i] = Math.min(part, it.size - i * part);
        parts.push({ partNumber: got.partNumber, etag: got.etag });
      }
    };
    try {
      await Promise.all([worker(), worker(), worker()].map((w) => w.catch((e) => { it.halt = true; job.live.forEach((x) => x.abort()); throw e; })));
      if (job.cancelled) throw new Error('已取消');
      const out = await api('POST', `/r2/upload/${up.id}`, { parts: parts.sort((a, b) => a.partNumber - b.partNumber) }, r2Name(it.name));
      if (out.size !== it.size) throw new Error('傳完的大小和原本的不一樣');
      it.sent = it.size;
    } catch (e) {
      await api('DELETE', `/r2/upload/${up.id}`, {}, r2Name(it.name)).catch(() => {});   // 沒傳完：已經傳的各段丟掉，不佔空間
      throw e;
    }
  }
  async function r2Start() {
    const p = r2.plan;
    if (!p || r2.job) return;
    const into = p.into.normalize('NFC');
    // 後製字幕（母版-FR-008）：每一個放到它配到的那一支影片的旁邊
    const items = r2Todo().map((it) => ({ ...it, name: p.subs ? it.to.name : into + '/' + it.base, sent: 0, state: 'wait', halt: false }));
    if (!items.length) return;
    const job = r2.job = { into: p.subs ? '各自的影片旁邊' : into, subs: p.subs, items, total: items.reduce((n, it) => n + it.size, 0), done: 0, cancelled: false, live: new Set() };
    r2.plan = null;
    renderSide();
    await refresh();
    let failed = '';
    for (const it of items) {
      if (job.cancelled) break;
      it.state = 'run';
      r2Paint();
      try { await r2Send(job, it); it.state = 'done'; job.done++; }
      catch (e) { if (!job.cancelled) { it.state = 'fail'; failed = `「${it.base}」沒有傳成功：${e.message}。`; } else { it.state = 'wait'; it.sent = 0; } break; }
      r2Paint();
    }
    // 收尾：有傳好的就請後台同步（登記成草稿）。沒傳完的下次再選同一個資料夾，會從沒傳好的接著傳
    const left = items.length - job.done;
    let text = '', ok = !failed && !job.cancelled;
    if (job.done) {
      try {
        const out = await api('POST', '/r2/sync');
        const info = out.r2;
        delete out.r2; delete out.joined;
        S = out;
        text = job.subs ? `放好了 ${job.done} 個字幕檔，播放頁就會出現這些字幕。` : `傳好了 ${job.done} 個檔案；這次新登記 ${info.added} 支草稿${info.added ? '，到「影片」確認後再上架' : ''}。`;
      } catch (e) { ok = false; text = `傳好了 ${job.done} 個檔案，但同步沒有成功（${e.message}）：請按「重新同步」。`; }
    }
    if (job.cancelled) text = `已取消。${text}${left ? `還有 ${left} 個沒有傳；再選一次同一個資料夾，會從沒傳好的接著傳。` : ''}`;
    else if (failed) text = `${failed}${text}${left > 1 ? `後面 ${left - 1} 個還沒傳。` : ''}修正之後再選一次同一個資料夾，會從沒傳好的接著傳。`;
    r2.job = null;
    r2.note = { ok, text };
    toast(ok ? '上傳完成' : job.cancelled ? '已取消上傳' : '上傳沒有完成');
    renderSide();
    await loadR2();
  }
  function r2Cancel() {
    const j = r2.job;
    if (!j || j.cancelled) return;
    j.cancelled = true;
    j.live.forEach((x) => x.abort());
    r2Paint();
    const b = $('#r2-job [data-act="r2-job-cancel"]');
    if (b) b.disabled = true;
  }

  /* ==========================================================
     標籤與系列
     ========================================================== */
  // 側欄固定項目（FR-048）：[設定的代號, 預設名稱, 說明]
  const LABELS = [['top', '首頁', '回到首頁'], ['videos', '影片', '全部影片'], ['shorts', '直式短片', '直式影片那一列'], ['group', '分類', '分類上面的小標題'], ['live', '直播', '直播的清單頁']];
  function renderTaxonomy() {
    const used = (sid) => S.videos.filter((v) => v.series === sid).length;
    const tagUse = (tid) => S.videos.filter((v) => v.tagIds.includes(tid) || (v.autoTagIds || []).includes(tid)).length;
    const groups = [...S.groups.map((g) => ({ ...g, tags: S.tags.filter((t) => t.groupId === g.id) })),
      { id: '', name: '未分組', tags: S.tags.filter((t) => !t.groupId || !S.groups.some((g) => g.id === t.groupId)) }];
    const tagHtml = (t) => `<span class="chip" data-tagid="${t.id}" title="用在 ${tagUse(t.id)} 支影片">${esc(t.name)}<button type="button" data-deltag="${t.id}" aria-label="刪除標籤「${esc(t.name)}」">${ICON('x')}</button></span>`;
    return `
      ${pageHead('分類與標籤', '<span class="note">分類、系列、標籤與側欄名稱；改了就生效</span>')}
      <div class="cards">
        <section class="box"><h2>側欄名稱</h2><p class="lead">首頁左側選單固定項目的名稱，首頁的區塊標題、直播頁與手機底部導覽也跟著用。清空就回到預設的名稱。分類的名稱在下面那一塊改。</p>
          <div class="names">${LABELS.map(([k, def, what]) => `<div class="name name--label">
              <input value="${esc((S.labels || {})[k] || '')}" placeholder="${esc(def)}" data-label="${k}" aria-label="${esc(what)}的名稱（預設「${esc(def)}」）" maxlength="20">
              <span class="count">${esc(what)}</span></div>`).join('')}</div>
        </section>
        <section class="box"><h2>分類</h2><p class="lead">首頁左側選單的大類（動畫、短片、電影…）。這裡的順序就是選單的順序；拖曳左邊的把手調整。每支影片在編輯面板選一個分類。刪除分類不會刪影片，裡面的影片變成「未分類」。</p>
          <div class="names" data-sortable="categories">${(S.categories || []).length ? S.categories.map((c) => `<div class="name" data-id="${c.id}" style="view-transition-name:ct-${c.id}">
              <span class="order__grip" data-grip aria-hidden="true">${ic('grip')}</span>
              <input value="${esc(c.name)}" data-rename="categories:${c.id}" aria-label="分類名稱" maxlength="20">
              <span class="count">${S.videos.filter((v) => v.category === c.id).length} 支</span>
              <button class="icon-btn" type="button" data-del="categories:${c.id}" aria-label="刪除分類「${esc(c.name)}」">${ic('trash')}</button></div>`).join('')
            : '<div class="empty" style="padding:14px 0">還沒有分類。首頁左側選單只會有「首頁」和「影片」。</div>'}</div>
          <div class="add-row"><input class="input" id="new-category-name" placeholder="新分類的名稱，例如「紀錄片」" maxlength="20" aria-label="新分類的名稱"><button class="btn btn--ghost btn--sm" type="button" data-act="add-category">${ic('plus')}新增分類</button></div>
        </section>
        <section class="box"><h2>系列</h2><p class="lead">「系列中的一集」可以選的系列，用在播放頁的季、集與「同系列各集」。系列不會出現在首頁左側選單。拖曳左邊的把手調整順序。</p>
          <div class="names" data-sortable="series">${S.series.length ? S.series.map((s) => `<div class="name" data-id="${s.id}" style="view-transition-name:sr-${s.id}">
              <span class="order__grip" data-grip aria-hidden="true">${ic('grip')}</span>
              <input value="${esc(s.name)}" data-rename="series:${s.id}" aria-label="系列名稱" maxlength="60">
              <span class="count">${used(s.id)} 支</span>
              <button class="icon-btn" type="button" data-del="series:${s.id}" aria-label="刪除系列「${esc(s.name)}」">${ic('trash')}</button></div>`).join('')
            : '<div class="empty" style="padding:14px 0">還沒有系列。</div>'}</div>
          <div class="add-row"><input class="input" id="new-series-name" placeholder="新系列的名稱" maxlength="60" aria-label="新系列的名稱"><button class="btn btn--ghost btn--sm" type="button" data-act="add-series">${ic('plus')}新增系列</button></div>
        </section>
        <section class="box"><h2>標籤</h2><p class="lead">觀眾在首頁找片用的標籤，依分組顯示。分組名稱直接改；標籤按 × 刪除。</p>
          <div class="groups">${groups.filter((g) => g.id || g.tags.length).map((g) => `<div class="group" data-group="${g.id}" style="view-transition-name:g-${g.id || 'none'}">
              <div class="group__head">${g.id ? `<input value="${esc(g.name)}" data-rename="groups:${g.id}" aria-label="分組名稱" maxlength="30">
                <button class="icon-btn" type="button" data-del="groups:${g.id}" aria-label="刪除分組「${esc(g.name)}」">${ic('trash')}</button>` : `<input value="未分組" disabled aria-label="未分組">`}</div>
              <div class="tagbox">${g.tags.map(tagHtml).join('')}<input placeholder="新增標籤，按 Enter" data-newtag="${g.id}" maxlength="30" aria-label="在「${esc(g.name)}」新增標籤"></div>
            </div>`).join('')}</div>
          <div class="add-row"><input class="input" id="new-group-name" placeholder="新分組的名稱，例如「類型」" maxlength="30" aria-label="新分組的名稱"><button class="btn btn--ghost btn--sm" type="button" data-act="add-group">${ic('plus')}新增分組</button></div>
        </section>
      </div>`;
  }
  async function change(method, path, body, msg) {
    try { S = await api(method, path, body); if (msg) toast(msg); } catch (e) { toast(e.message); }
    renderSide();
    return refresh();
  }
  // 刪除要按兩次：第一次按鈕變紅、寫「再按一次刪除」，3 秒內再按才真的刪
  const armed = new Map();
  function confirmTwice(btn, run, ask = '再按一次刪除') {
    if (armed.get(btn)) { clearTimeout(armed.get(btn)); armed.delete(btn); run(); return; }
    btn.classList.add('danger-confirm');
    const label = btn.getAttribute('aria-label');
    btn.setAttribute('aria-label', ask);
    toast(ask);
    armed.set(btn, setTimeout(() => {
      armed.delete(btn); btn.classList.remove('danger-confirm');
      if (label === null) btn.removeAttribute('aria-label'); else btn.setAttribute('aria-label', label);
    }, 3000));
  }

  /* ==========================================================
     流量（母版-FR-006）：網站被看了多少、從哪裡來、看了哪些影片。
     數字另外向 /api/admin/stats 要（不放進 S：只有這一頁用，而且照選的日期範圍算，見 backend/stats.js）。
     畫面不會自己動：只在打開這一頁、換日期範圍、按「重新整理」時才去要新的數字。
     圖表的長條換數字時從原本的高度長到新的高度（同樣幾根）；根數不同（換日期範圍）就從底部長出來。
     ========================================================== */
  const SX_RANGES = [['today', '今天'], ['7', '7 天'], ['30', '30 天'], ['90', '90 天']];
  // 上面那四格：名稱、用哪一種事件、取哪個數字（n 件數、u 訪客數、v 數值的總和）
  const SX_METRICS = { view: ['瀏覽次數', 'view', 'n'], visitor: ['訪客', 'view', 'u'], play: ['播放次數', 'play', 'n'], watch: ['觀看時數', 'watch', 'v'] };
  const SX_UNIT = { view: '次瀏覽', visitor: '位訪客', play: '次播放' };
  const sx = { range: '7', metric: 'view', cache: {}, wait: '', err: '', hs: null, next: null };
  const LIVE_ID = /^l[0-9a-f]{10}$/;   // 直播的代號（影片的是 12 個十六進位字）
  const WEEK = '日一二三四五六';
  const nf = (n) => Math.round(n || 0).toLocaleString('zh-TW');
  const trimNum = (x) => Number(Number(x || 0).toFixed(1)).toLocaleString('zh-TW');
  const durOf = (s) => (!s ? [0, '小時'] : s < 60 ? [Math.round(s), '秒'] : s < 3600 ? [Math.round(s / 60), '分鐘'] : [trimNum(s / 3600), '小時']);
  const pick = (m, x) => (x ? Number(x[SX_METRICS[m][2]]) || 0 : 0);
  const valText = (m, v) => (m === 'watch' ? durOf(v).join(' ') : `${nf(v)} ${SX_UNIT[m]}`);
  const dayOf = (day) => new Date(day + 'T00:00:00Z');
  const md = (day) => { const d = dayOf(day); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const longDay = (day) => { const d = dayOf(day); return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日（週${WEEK[d.getUTCDay()]}）`; };
  const pct = (n, total) => (!total ? '' : n / total < 0.01 && n > 0 ? '<1%' : Math.round((n / total) * 100) + '%');
  // 形變用的名字只能用英數：把任何文字轉成一小段固定的英數
  const vtKey = (s) => { let h = 5381; for (const c of String(s)) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36); };
  const PAGE_NAMES = { home: '首頁', watch: '播放頁', live: '直播頁', other: '其他頁面' };
  const DEV_NAMES = { mobile: '手機', desktop: '電腦', tablet: '平板' };
  const OS_NAMES = { ios: 'iOS', android: 'Android', windows: 'Windows', mac: 'macOS', linux: 'Linux', chromeos: 'ChromeOS', other: '其他' };
  const BR_NAMES = { chrome: 'Chrome', safari: 'Safari', edge: 'Edge', firefox: 'Firefox', samsung: '三星網際網路', opera: 'Opera', line: 'LINE', facebook: 'Facebook', instagram: 'Instagram', other: '其他' };
  const WHO_NAMES = { guest: '訪客', member: '會員' };
  // 來源的網域 → 給人看的名字（同一家的不同網域併在一起，例如 google.com 與 google.com.tw）
  const REFS = [[/(^|\.)google\.|^com\.google\.android\.googlequicksearchbox$/, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/(^|\.)yahoo\./, 'Yahoo'],
    [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'], [/(^|\.)baidu\.com$/, '百度'], [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
    [/(^|\.)instagram\.com$/, 'Instagram'], [/^(t\.co|twitter\.com|x\.com)$/, 'X'], [/(^|\.)threads\.(net|com)$/, 'Threads'],
    [/(^|\.)(line\.me|line\.naver\.jp)$/, 'LINE'], [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'], [/(^|\.)ptt\.cc$/, 'PTT'], [/(^|\.)dcard\.tw$/, 'Dcard'],
    [/(^|\.)reddit\.com$/, 'Reddit'], [/^t\.me$|(^|\.)telegram\.org$/, 'Telegram'], [/(^|\.)discord(app)?\.com$/, 'Discord'], [/^com\.google\.android\.gm$/, 'Gmail']];
  const refName = (k) => (k === '' ? '直接進站' : (REFS.find(([re]) => re.test(k)) || [null, k])[1]);
  const region = (() => { try { return new Intl.DisplayNames(['zh-Hant-TW', 'zh-Hant'], { type: 'region' }); } catch { return null; } })();
  const ccName = (k) => { if (!k) return '不明'; if (k === 'T1') return 'Tor 匿名網路'; try { return (region && region.of(k)) || k; } catch { return k; } };
  const TZS = [['Asia/Taipei', '台北'], ['Asia/Hong_Kong', '香港'], ['Asia/Shanghai', '北京、上海'], ['Asia/Ho_Chi_Minh', '胡志明市'], ['Asia/Bangkok', '曼谷'],
    ['Asia/Singapore', '新加坡'], ['Asia/Kuala_Lumpur', '吉隆坡'], ['Asia/Tokyo', '東京'], ['Asia/Seoul', '首爾'], ['Australia/Sydney', '雪梨'],
    ['Europe/London', '倫敦'], ['America/New_York', '紐約'], ['America/Los_Angeles', '洛杉磯'], ['UTC', '世界協調時間（UTC）']];
  const tzName = (tz) => (TZS.find(([k]) => k === tz) || [null, tz])[1];

  // 向後台要一段日期的數字；拿到後，還在這一頁、還是這一段，就整頁換上（形變過渡）
  async function loadStats(range = sx.range) {
    if (sx.wait === range) return;
    sx.wait = range;
    sx.err = '';
    const box = $('#stx');
    if (box && ui.view === 'stats') box.classList.add('is-wait');
    try {
      sx.cache[range] = { at: Date.now(), d: await api('GET', '/stats?range=' + encodeURIComponent(range)) };
    } catch (e) { sx.err = e.message; }
    if (sx.wait === range) sx.wait = '';
    if (ui.view === 'stats' && sx.range === range) refresh();
  }

  function renderStats() {
    const got = sx.cache[sx.range];
    // 第一次打開、或手上的超過一分鐘：先畫手上的（變淡），同時去要新的
    if ((!got || Date.now() - got.at > 60000) && sx.wait !== sx.range && !sx.err) setTimeout(() => loadStats(sx.range));
    const d = got && got.d;
    const live = d ? `<span class="note state"><span class="dot${d.online ? ' is-published' : ''}"></span>${d.online ? `最近 ${d.onlineMin} 分鐘有 ${nf(d.online)} 位訪客` : `最近 ${d.onlineMin} 分鐘沒有訪客`}</span>` : '';
    const wait = !!d && (sx.wait === sx.range || Date.now() - got.at > 60000);
    return `
      ${pageHead('流量', live, `
        <button class="icon-btn" type="button" data-act="stats-reload" title="重新整理" aria-label="重新整理數字">${ic('refresh')}</button>
        <div class="seg seg--inline" data-name="stats-range" role="tablist" aria-label="日期範圍"><span class="seg__blob"></span>
          ${SX_RANGES.map(([k, n]) => `<button class="seg__item${sx.range === k ? ' is-on' : ''}" data-value="${k}" role="tab" aria-selected="${sx.range === k}" type="button">${n}</button>`).join('')}</div>`, 'sxhead')}
      <div class="stx${wait ? ' is-wait' : ''}" id="stx">${d ? statsBody(d) : sx.err ? statsError() : statsSkeleton()}</div>`;
  }
  const statsError = () => `<div class="empty">${esc(sx.err)}<div style="margin-top:14px"><button class="btn btn--ghost btn--sm" type="button" data-act="stats-retry">${ic('refresh')}再試一次</button></div></div>`;
  const statsSkeleton = () => `<div class="skel" aria-hidden="true"><div class="kpis">${'<div class="kpi"><span class="skel__line" style="width:56px;height:12px;margin:3px 0"></span><span class="skel__line" style="width:84px;height:22px;margin:4px 0"></span><span class="skel__line" style="width:112px;height:12px;margin:3px 0"></span></div>'.repeat(4)}</div><section class="box sxchart"><span class="skel__line" style="width:96px;height:17px;margin:0"></span><div class="plot"></div></section></div>`;

  function statsBody(d) {
    return `${kpisHtml(d)}
      <section class="box sxchart" id="sx-chart">${chartInner(d)}</section>
      <div class="sxgrid">
        <div class="sxcol">${videosBox(d)}${placesBox(d)}</div>
        <div class="sxcol">${refsBox(d)}${whoBox(d)}${livesBox(d)}</div>
        ${otherBox(d)}</div>
      ${statsFoot(d)}`;
  }

  // 上面那四格（同時是圖表的切換：按哪一格，圖表就畫哪一項）
  function deltaText(m, d) {
    const k = d.kinds[SX_METRICS[m][1]];
    const cur = pick(m, k && k.total), prev = pick(m, k && k.prev);
    const than = d.prev.sameHours ? '昨天這個時候' : `前 ${d.days.length} 天`;
    if (!prev) return cur ? `${than}沒有紀錄` : '還沒有紀錄';
    const p = Math.round(((cur - prev) / prev) * 100);
    return p === 0 ? `和${than}差不多` : `比${than}${p > 0 ? '多' : '少'} ${Math.abs(p)}%`;
  }
  function kpisHtml(d) {
    return `<div class="kpis" id="sx-kpis" role="tablist" aria-label="圖表要看哪一項"><span class="kpis__ink"></span>
      ${Object.entries(SX_METRICS).map(([m, [name, kind]]) => {
        const k = d.kinds[kind];
        const v = pick(m, k && k.total);
        const num = m === 'watch' ? (([n, u]) => `${n}<small>${u}</small>`)(durOf(v)) : nf(v);
        return `<button class="kpi${sx.metric === m ? ' is-on' : ''}" type="button" role="tab" aria-selected="${sx.metric === m}" data-metric="${m}">
          <span class="kpi__name">${name}</span><strong class="kpi__num">${num}</strong><span class="kpi__delta">${esc(deltaText(m, d))}</span></button>`;
      }).join('')}</div>`;
  }
  // 選取的底色：滑到選中的那一格（第一次直接就位）。手機寬度時四格排成兩排，所以上下左右都要算
  function placeKpiInk(animate) {
    const box = $('#sx-kpis');
    if (!box) return;
    const ink = $('.kpis__ink', box), on = $('.kpi.is-on', box);
    if (!ink || !on) return;
    if (!animate) ink.style.transition = 'none';
    ink.style.translate = `${on.offsetLeft}px ${on.offsetTop}px`;
    ink.style.width = on.offsetWidth + 'px';
    ink.style.height = on.offsetHeight + 'px';
    if (!animate) { void ink.offsetWidth; ink.style.transition = ''; }
  }
  function setMetric(m) {
    if (!SX_METRICS[m] || m === sx.metric) return;
    sx.metric = m;
    $$('#sx-kpis .kpi').forEach((k) => { const on = k.dataset.metric === m; k.classList.toggle('is-on', on); k.setAttribute('aria-selected', String(on)); });
    placeKpiInk(true);
    const got = sx.cache[sx.range], box = $('#sx-chart');
    if (got && box) { box.innerHTML = chartInner(got.d); growBars(); }
  }

  /* ---------- 圖表：每天一根（只看今天時是每小時一根），滑鼠移上去看那一根的數字 ---------- */
  const niceTop = (v, whole) => {
    if (!(v > 0)) return whole ? 2 : 1;
    const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
    const top = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 4 ? 4 : f <= 6 ? 6 : f <= 8 ? 8 : 10) * p;
    return whole && top < 2 ? 2 : top;   // 件數的刻度一半要是整數
  };
  function xLabels(d, n) {
    const marks = [];
    if (d.hourly) [0, 6, 12, 18].forEach((h) => marks.push([h, h + ' 時']));
    else {
      const step = n <= 7 ? 1 : n <= 31 ? 7 : 15;
      for (let i = n - 1; i >= 0; i -= step) marks.unshift([i, d.days[i] === d.today ? '今天' : n <= 7 ? '週' + WEEK[dayOf(d.days[i]).getUTCDay()] : md(d.days[i])]);
    }
    return marks.map(([i, t]) => `<span style="--x:${((i + 0.5) / n).toFixed(4)}">${esc(t)}</span>`).join('');
  }
  // 每一根先放在「原本的高度」（同樣幾根時）或 0，畫好之後由 growBars 換成新的高度，靠樣式的過渡長過去
  function barsHtml(vals, top, later) {
    const hs = vals.map((v) => Math.min(1, v / top));
    const from = sx.hs && sx.hs.length === hs.length ? sx.hs : null;
    sx.next = hs;
    return hs.map((h, i) => `<div class="bar${later(i) ? ' is-later' : ''}${vals[i] > 0 ? ' is-some' : ''}" data-i="${i}"><i style="--h:${(from ? from[i] : 0).toFixed(4)}" data-h="${h.toFixed(4)}"></i></div>`).join('');
  }
  function growBars() {
    const bars = $$('#sx-bars .bar i');
    sx.hs = sx.next;
    if (!bars.length) return;
    void bars[0].offsetHeight;   // 先讓瀏覽器記住起點的高度，下一格換成新的高度才會有過渡
    requestAnimationFrame(() => bars.forEach((b) => b.style.setProperty('--h', b.dataset.h)));
  }
  function chartInner(d) {
    const m = sx.metric, [name, kind] = SX_METRICS[m];
    const k = d.kinds[kind];
    const n = d.hourly ? 24 : d.days.length;
    const raw = Array.from({ length: n }, (_, i) => pick(m, k && k.series[i]));
    const unit = m === 'watch' ? (Math.max(...raw) >= 3600 ? 3600 : 60) : 1;   // 觀看時數的刻度：分鐘或小時
    const vals = raw.map((v) => v / unit);
    const top = niceTop(Math.max(...vals), m !== 'watch');
    const later = (i) => d.hourly && d.to === d.today && i > d.hour;   // 今天還沒到的那幾個小時
    const label = (x) => (m === 'watch' ? `${trimNum(x)} ${unit === 3600 ? '小時' : '分鐘'}` : trimNum(x));
    const total = pick(m, k && k.total);
    const sum = d.hourly ? (d.to === d.today ? '今天到目前為止' : longDay(d.from)) : `${md(d.from)} 到 ${md(d.to)}　平均每天 ${valText(m, total / n)}`;
    const empty = !Object.values(d.kinds).some((x) => x.total.n);
    const aria = `${name}，${d.hourly ? '每小時' : '每天'}：` + raw.map((v, i) => `${d.hourly ? i + ' 時' : md(d.days[i])} ${valText(m, v)}`).join('、');
    return `<div class="sxchart__head"><h2 class="swap">${name}</h2><span class="sxchart__sum swap">${esc(sum)}</span></div>
      ${empty ? '<p class="lead">還沒有任何紀錄。網站上架、有人打開網站之後，這裡就會開始有數字。</p>' : ''}
      <div class="plot">
        <div class="plot__grid" aria-hidden="true">${[1, 0.5, 0].map((y) => `<span style="--y:${y}"><em class="swap">${y ? label(top * y) : '0'}</em></span>`).join('')}</div>
        <div class="plot__bars" id="sx-bars" role="img" aria-label="${esc(aria)}">${barsHtml(vals, top, later)}</div>
        <div class="tip" id="sx-tip" aria-hidden="true"></div>
      </div>
      <div class="plot__x" aria-hidden="true">${xLabels(d, n)}</div>`;
  }
  // 滑鼠移到某一根：那一根亮起來、其他的變淡，上面浮出那一根的數字（從上一根的位置滑過去）
  function showTip(i) {
    const got = sx.cache[sx.range], bars = $('#sx-bars'), tip = $('#sx-tip');
    if (!got || !bars || !tip) return;
    const bar = bars.children[i];
    if (!bar || bar.classList.contains('is-later')) { hideTip(); return; }
    const d = got.d, k = d.kinds[SX_METRICS[sx.metric][1]];
    [...bars.children].forEach((b) => b.classList.toggle('is-hot', b === bar));
    bars.classList.add('is-hover');
    tip.innerHTML = `<b>${esc(valText(sx.metric, pick(sx.metric, k && k.series[i])))}</b><span>${esc(d.hourly ? `${i}:00 到 ${i}:59` : longDay(d.days[i]))}</span>`;
    const plot = tip.parentElement.getBoundingClientRect(), r = bar.getBoundingClientRect();
    const x = Math.max(0, Math.min(plot.width - tip.offsetWidth, r.left - plot.left + r.width / 2 - tip.offsetWidth / 2));
    const first = !tip.classList.contains('is-on');
    if (first) tip.style.transition = 'opacity var(--dur-2) ease';   // 剛出現：直接在那一根上面淡入，不從別的地方滑過來
    tip.style.setProperty('--x', x + 'px');
    if (first) { void tip.offsetWidth; tip.style.transition = ''; }
    tip.classList.add('is-on');
  }
  function hideTip() {
    const tip = $('#sx-tip'), bars = $('#sx-bars');
    if (tip) tip.classList.remove('is-on');
    if (bars) { bars.classList.remove('is-hover'); [...bars.children].forEach((b) => b.classList.remove('is-hot')); }
  }

  /* ---------- 下面的幾塊 ---------- */
  const byOf = (d, kind, dim) => (d.kinds[kind] && d.kinds[kind].by[dim]) || [];
  // 同一個名字的併成一列（例如 google.com 與 google.com.tw 都是 Google）
  function named(list, nameOf) {
    const m = new Map();
    for (const e of list) { const name = nameOf(e.key); const x = m.get(name) || m.set(name, { name, n: 0 }).get(name); x.n += e.n; }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }
  function listBox(title, lead, rows, total, tag, order, empty) {
    return `<section class="box" data-order="${order}"><h2>${title}</h2>${lead ? `<p class="lead">${lead}</p>` : ''}
      <div class="sxlist">${rows.length ? rows.map((r) => `<div class="sxrow" style="view-transition-name:${tag}-${vtKey(r.name)};view-transition-class:row">
          <span class="sxrow__bar" style="width:${total ? ((r.n / total) * 100).toFixed(1) : 0}%"></span><span class="sxrow__name">${esc(r.name)}</span>
          <span class="sxrow__n">${nf(r.n)}<i>${pct(r.n, total)}</i></span></div>`).join('')
        : `<div class="sxempty">${empty || '這段時間還沒有紀錄。'}</div>`}</div></section>`;
  }
  function videosBox(d) {
    const map = (kind) => new Map(byOf(d, kind, 'item').filter((e) => !LIVE_ID.test(e.key)).map((e) => [e.key, e]));
    const plays = map('play'), views = map('view'), watch = map('watch');
    const rows = [...new Set([...plays.keys(), ...views.keys()])]
      .map((id) => ({ id, p: plays.get(id)?.n || 0, w: watch.get(id)?.v || 0, v: views.get(id)?.n || 0 }))
      .sort((a, b) => b.p - a.p || b.v - a.v || b.w - a.w).slice(0, 8);
    const title = (v) => nameOf(v) + (v.form === 'episode' ? ' ' + [v.season != null ? `第 ${v.season} 季` : '', v.episode != null ? `第 ${v.episode} 集` : ''].filter(Boolean).join(' ') : '');
    return `<section class="box" data-order="1"><h2>熱門影片</h2><p class="lead">依播放次數排；旁邊是觀看時數與播放頁被打開的次數。</p>
      <div class="sxvids">${rows.length ? rows.map((r) => {
        const v = byId(r.id);
        const meta = [r.w ? '看了 ' + durOf(r.w).join(' ') : '', r.v ? nf(r.v) + ' 次瀏覽' : ''].filter(Boolean).join(' · ');
        return `<div class="sxvid" style="view-transition-name:sxv-${esc(r.id)};view-transition-class:row">${v ? mini(v) : `<div class="mini"><span class="mini__none">${ICON('film')}</span></div>`}
          <div class="sxvid__t"><div class="row__title">${esc(v ? title(v) : '已移除的影片')}</div><div class="row__meta">${esc(meta || '還沒有人播放')}</div></div>
          <span class="sxvid__n">${nf(r.p)}<i>次播放</i></span></div>`;
      }).join('') : '<div class="sxempty">這段時間還沒有人看過影片。</div>'}</div></section>`;
  }
  function refsBox(d) {
    const rows = named(byOf(d, 'view', 'ref').filter((e) => e.key !== '='), refName);
    return listBox('來源', '從哪裡進到網站。每次從外面進來算一次，站內換頁不算。', rows.slice(0, 7), rows.reduce((s, r) => s + r.n, 0), 'sxr', 2);
  }
  function placesBox(d) {
    const rows = named(byOf(d, 'view', 'cc'), ccName);
    return listBox('地區', '照連線的所在地，以瀏覽次數計。', rows.slice(0, 7), rows.reduce((s, r) => s + r.n, 0), 'sxc', 4);
  }
  // 「誰在看」：每一種分法一條比例長條，最多分四段（第四段是其他的合起來）
  const SHADES = ['rgba(255, 255, 255, .88)', 'rgba(255, 255, 255, .52)', 'rgba(255, 255, 255, .3)', 'rgba(255, 255, 255, .15)'];
  function stackHtml(title, list, names) {
    let parts = named(list, (k) => names[k] || k || '其他');
    const total = parts.reduce((s, p) => s + p.n, 0);
    if (parts.length > 4) parts = [...parts.slice(0, 3), { name: '其他', n: parts.slice(3).reduce((s, p) => s + p.n, 0) }];
    return `<div class="stack"><div class="stack__name">${title}</div>
      <div class="stack__bar">${parts.map((p, i) => `<i style="flex-grow:${p.n};background:${SHADES[i]}"></i>`).join('')}</div>
      <div class="stack__legend">${total ? parts.map((p, i) => `<span><b style="background:${SHADES[i]}"></b>${esc(p.name)}<em>${pct(p.n, total)}</em></span>`).join('') : '<span>這段時間還沒有紀錄</span>'}</div></div>`;
  }
  function whoBox(d) {
    const by = (dim) => byOf(d, 'view', dim);
    return `<section class="box" data-order="3"><h2>誰在看</h2><p class="lead">照瀏覽次數算的比例。</p>
      <div class="stacks">${stackHtml('身分', by('who'), WHO_NAMES)}${stackHtml('裝置', by('dev'), DEV_NAMES)}${stackHtml('系統', by('os'), OS_NAMES)}${stackHtml('瀏覽器', by('br'), BR_NAMES)}${stackHtml('頁面', by('page'), PAGE_NAMES)}</div></section>`;
  }
  // 直播（有直播的紀錄才出現）：直播頁被打開的次數
  function livesBox(d) {
    const list = byOf(d, 'view', 'item').filter((e) => LIVE_ID.test(e.key));
    if (!list.length) return '';
    const host = (id) => (S.members || []).find((m) => m.live && m.live.id === id);
    const rows = named(list, (id) => { const m = host(id); return m ? m.live.title || `${m.name} 的直播` : '已解除的直播'; });
    return listBox('直播', '直播頁被打開的次數。', rows.slice(0, 7), rows.reduce((s, r) => s + r.n, 0), 'sxl', 5);
  }
  // 其他數據（有才出現）：網站量到的其他種類（例如之後的廣告），與從外面匯入的數字（PUT /api/admin/stats/import）
  function otherBox(d) {
    const items = [];
    for (const [kind, k] of Object.entries(d.kinds)) if (!['view', 'play', 'watch'].includes(kind) && (k.total.n || k.total.v)) items.push({ src: '', kind, k });
    for (const [src, kinds] of Object.entries(d.imported || {})) for (const [kind, k] of Object.entries(kinds)) if (k.total.n || k.total.v) items.push({ src, kind, k });
    if (!items.length) return '';
    return `<section class="box sxwide" data-order="6"><h2>其他數據</h2><p class="lead">網站量到的其他事件，與從外面匯入的數字。之後接上廣告，廣告的曝光、點擊與報表會先出現在這裡。</p>
      <div class="sxother">${items.map(({ src, kind, k }) => {
        // 照什麼分：先看版位、再看哪一則（廣告最常用的兩種），都沒有才用其他的
        const dim = ['slot', 'item', 'page', 'ref'].find((x) => k.by[x] && k.by[x].length) || Object.keys(k.by).sort()[0];
        const top = dim ? k.by[dim].slice(0, 4) : [];
        return `<div class="sxo" style="view-transition-name:sxo-${vtKey(src + ':' + kind)};view-transition-class:row">
          <div class="sxo__t"><b>${esc(d.names[kind] || kind)}</b><span>${esc(src ? '匯入：' + src : '網站量到的')}　${esc(kind)}</span></div>
          <div class="sxo__n">${k.total.n ? `${nf(k.total.n)}<i>件</i>` : ''}${k.total.v && k.total.v !== k.total.n ? `<span>數值 ${trimNum(k.total.v)}</span>` : ''}</div>
          ${top.length ? `<div class="sxo__by">照${esc(SX_DIM[dim] || ' ' + dim + ' ')}分　${top.map((e) => `${esc(sxName(dim, e.key))} ${nf(e.n)}`).join('　')}</div>` : ''}</div>`;
      }).join('')}</div></section>`;
  }
  // 「照什麼分」的名字。廣告（母版-FR-007）的版位寫成版位的簡稱、哪一則寫成管理端填的名稱；對不上的（例如已經換掉的舊圖）照原樣寫
  const SX_DIM = { slot: '版位', item: '哪一則', page: '頁面', ref: '來源' };
  const SPOT_SHORT = { 'home-top': '首頁橫幅', 'home-feed': '首頁卡片', 'watch-top': '播放頁橫幅', 'watch-feed': '播放頁卡片' };
  function sxName(dim, key) {
    if (dim === 'slot') return SPOT_SHORT[key] || key;
    if (dim === 'item') { const sp = (S.spots || []).find((s) => s.item && s.item === key); if (sp) return sp.name || SPOT_SHORT[sp.slot]; }
    return key;
  }
  function statsFoot(d) {
    const list = TZS.some(([k]) => k === d.tz) ? TZS : [[d.tz, d.tz], ...TZS];
    return `<div class="sxfoot">
      <p>不使用 cookie、不記 IP。訪客是用每天換一次的匿名代號算的：同一個人隔天再來，算一位新的訪客，所以好幾天的「訪客」是每天的人數相加。管理員自己的瀏覽、搜尋引擎與其他程式都不算。一件一件的紀錄留 ${d.keep} 天，每天的總數一直保留。</p>
      <label class="sxfoot__tz">每一天從<select class="select" id="stats-tz" aria-label="每一天從哪個時區的午夜算起">${list.map(([k, n]) => `<option value="${esc(k)}"${k === d.tz ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>的午夜算起</label>
    </div>`;
  }

  /* ==========================================================
     狀態：影片來源連不連得上、網站上有多少東西、哪些影片最多人看
     ========================================================== */
  function renderStatus() {
    const src = S.source || {};
    const vids = S.videos.filter((v) => v.status !== 'new');
    const n = (st) => vids.filter((v) => v.status === st).length;
    const fresh = S.videos.filter((v) => v.status === 'new').length;
    const members = S.members || [];
    const top = vids.filter((v) => seen(v).viewers).sort((a, b) => seen(b).viewers - seen(a).viewers || seen(b).finished - seen(a).finished).slice(0, 10);
    const when = src.scannedAt ? new Date(src.scannedAt).toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '還沒讀過';
    const why = { auth: 'PikPak 不接受目前的帳號密碼。換過密碼的話，在這台 Mac 重新執行 dav-login 再上架一次。', folder: '在 PikPak 裡找不到影片資料夾。', offline: '暫時連不上 PikPak，稍後按「重新讀取」再試。' }[src.error] || '';
    return `
      ${pageHead('狀態', '', hasPikpak() ? `<button class="btn btn--ghost btn--sm" type="button" data-act="rescan">${ic('refresh')}重新讀取 PikPak</button>` : '')}
      <div class="cards">
        <section class="box"><h2>影片來源</h2>
          <dl class="facts" style="margin-top:12px">
            <dt>PikPak 連線</dt><dd><span class="state"><span class="dot is-${src.ok ? 'published' : 'missing'}"></span>${src.ok ? '正常' : '有問題'}</span></dd>
            ${why ? `<dt>原因</dt><dd>${esc(why)}</dd>` : ''}
            <dt>影片資料夾</dt><dd>${esc(src.root || '')}　裡面有 ${src.files ?? 0} 支影片${fresh ? `，其中 ${fresh} 支還沒匯入` : ''}</dd>
            <dt>清單讀取時間</dt><dd>${esc(when)}（超過一分鐘：打開管理端時會先重讀；有人開網站時在背景重讀，不讓觀眾等）</dd>
            <dt>送影片的方式</dt><dd>${src.direct ? '直連：影片從 PikPak 直接送到觀眾的瀏覽器' : '轉送：影片經過這個網站再送給觀眾'}</dd>
            ${src.r2 ? `<dt>R2 儲存桶</dt><dd>已接上，裡面有 ${src.r2.files} 支影片。獨立的上片管線：用這台 Mac 的上片工具上傳，播放時一律由這個網站送出</dd>` : ''}
          </dl>
          <p class="lead" style="margin-top:12px">PikPak 經 WebDAV 每月大約只有 1 TB 的流量。${src.direct ? '直連時影片不經過網站，這裡量不到用了多少，' : ''}實際用量請到 PikPak 的「流量明細」看。</p>
        </section>
        <section class="box"><h2>網站上的內容</h2>
          <dl class="facts" style="margin-top:12px">
            <dt>影片</dt><dd>已上架 ${n('published')}　草稿 ${n('draft')}　已下架 ${n('unpublished')}</dd>
            <dt>系列與標籤</dt><dd>${S.series.length} 個系列　${S.tags.length} 個標籤</dd>
            <dt>會員</dt><dd>${members.length} 位${members.filter((m) => m.status === 'pending').length ? `，${members.filter((m) => m.status === 'pending').length} 位等核准` : ''}　註冊方式：${REG.find((r) => r[0] === (S.registration || 'open'))[1]}</dd>
          </dl>
        </section>
        <section class="box"><h2>觀看統計</h2><p class="lead">每支影片有幾位會員看過、幾位看完。只算登入的會員。</p>
          <div class="order">${top.length ? top.map((v, i) => `<div class="order__item" style="grid-template-columns:28px 80px minmax(0,1fr) auto">
              <span class="order__n">${i + 1}</span>${mini(v)}
              <div style="min-width:0"><div class="row__title">${esc(nameOf(v))}</div><div class="row__meta">${esc(metaOf(v))}</div></div>
              <span class="count">${seen(v).viewers} 人看過 · ${seen(v).finished} 人看完</span></div>`).join('')
            : '<div class="empty" style="padding:18px 0">還沒有會員看過影片。</div>'}</div>
        </section>
      </div>`;
  }

  /* ==========================================================
     會員：註冊方式、邀請碼、名單（核准、停用、設成管理員、重設密碼、刪除）
     ========================================================== */
  const REG = [['open', '開放註冊', '任何人都可以註冊，註冊完就能看。'], ['approval', '要核准', '註冊之後，要你在下面按「核准」才能登入。'],
    ['invite', '要邀請碼', '有邀請碼的人才能註冊，註冊完就能看。'], ['closed', '暫停註冊', '不接受新的註冊，已經有帳號的人照常登入。']];
  const MSTATUS = { active: '可以登入', pending: '等核准', disabled: '已停用' };
  const day = (t) => (t ? String(t).slice(0, 10) : '');
  let tempPw = null;   // 剛重設的臨時密碼：{ id, password }，只顯示到離開這一頁為止
  function renderMembers() {
    const list = S.members || [];
    const waiting = list.filter((m) => m.status === 'pending').length;
    const reg = S.registration || 'open';
    return `
      <div class="head"><h1>會員</h1><span class="note">${list.length} 位${waiting ? ` · ${waiting} 位等核准` : ''}</span></div>
      <div class="cards">
        <section class="box"><h2>註冊方式</h2><p class="lead" id="reg-note">${esc(REG.find((r) => r[0] === reg)[2])}</p>
          <div class="seg seg--inline" data-name="registration" role="tablist" aria-label="註冊方式" style="margin-top:14px"><span class="seg__blob"></span>
            ${REG.map(([k, n]) => `<button class="seg__item${reg === k ? ' is-on' : ''}" data-value="${k}" role="tab" aria-selected="${reg === k}" type="button">${n}</button>`).join('')}</div>
          <div class="fold${reg === 'invite' ? '' : ' is-closed'}" id="invite-fold"><div>
            <div class="names" style="margin-top:16px">${(S.invites || []).length ? S.invites.map((i) => `<div class="name" style="grid-template-columns:auto minmax(0,1fr) auto auto;view-transition-name:iv-${i.code}">
                <code class="code">${i.code}</code><span class="row__meta" style="margin:0">${esc(i.note || '沒有備註')}</span>
                <span class="count">${i.maxUses ? `已用 ${i.used} / ${i.maxUses}` : `已用 ${i.used}，不限次數`}</span>
                <button class="icon-btn" type="button" data-del="invites:${i.code}" aria-label="刪除邀請碼 ${i.code}">${ic('trash')}</button></div>`).join('')
              : '<div class="empty" style="padding:14px 0">還沒有邀請碼。</div>'}</div>
            <div class="add-row"><input class="input" id="invite-note" placeholder="備註，例如給誰用的（選填）" maxlength="60" aria-label="邀請碼的備註">
              <select class="select" id="invite-uses" aria-label="可以用幾次" style="flex:none;width:150px"><option value="1">只能用 1 次</option><option value="5">可以用 5 次</option><option value="20">可以用 20 次</option><option value="0">不限次數</option></select>
              <button class="btn btn--ghost btn--sm" type="button" data-act="add-invite">${ic('plus')}產生邀請碼</button></div>
          </div></div>
        </section>
        <section class="box"><h2>會員名單</h2><p class="lead">停用的會員立刻不能看影片，也不能登入。會員忘記密碼時，按「重設密碼」會產生一組臨時密碼，請你轉交給他，他登入後可以自己改。</p>
          <div class="members">${list.length ? list.map(memberRow).join('') : '<div class="empty" style="padding:24px 0">還沒有會員。</div>'}</div>
        </section>
      </div>`;
  }
  // 直播：一個帳號一個直播。每位會員那一列下面收著一小段設定（從待用的即時輸入挑一個、節目名稱），按「綁定直播」才展開；一次只開一位
  let liveOpen = null;   // 正展開著的那位會員的代號
  function setLiveFold(fold, open) {
    fold.classList.toggle('is-closed', !open);
    fold.firstElementChild.inert = !open;   // 收起來時裡面的欄位不能被 Tab 鍵選到
    const btn = $(`[data-mact="live:${fold.dataset.live}"]`);
    if (btn) btn.setAttribute('aria-expanded', String(open));
  }
  // 設定裡還有兩段文字：節目介紹、主播的自我介紹。直播頁標題右邊的資訊區會顯示它們（FR-035）；沒填的那一段就不顯示。
  // 這位會員可以挑的即時輸入：還沒綁給帳號的（待用的），加上他自己現在綁的那一個。
  // 清單是這台電腦的 tools/stream-inputs.mjs 從 Cloudflare 交過來的（S.liveInputs）；名字是在 Cloudflare 上取的
  function liveChoices(m) {
    const mine = m.live ? m.live.inputId : '';
    const list = (S.liveInputs || []).filter((i) => !i.memberId || i.id === mine).map((i) => ({ id: i.id, name: i.name || i.id.slice(0, 8) + '…' }));
    if (mine && !list.some((i) => i.id === mine)) list.unshift({ id: mine, name: mine.slice(0, 8) + '…（現在綁的這一個）' });
    return list;
  }
  function memberRow(m) {
    const pw = tempPw && tempPw.id === m.id ? tempPw.password : '';
    const live = m.live, open = liveOpen === m.id;
    const choices = liveChoices(m), free = (S.liveInputs || []).filter((i) => !i.memberId).length;
    return `<div class="member" data-mid="${m.id}" style="view-transition-name:mb-${m.id};view-transition-class:row">
      <span class="avatar">${esc(m.name.slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(m.name)}${m.role === 'admin' ? '<span class="chip" style="margin-left:8px">管理員</span>' : ''}${live ? `<span class="chip" data-live-chip style="margin-left:8px">直播${live.title ? '：' + esc(live.title) : ''}</span>` : ''}</div>
        <div class="row__meta">${esc(m.email)} · ${day(m.createdAt)} 註冊${m.lastLoginAt ? ` · 上次登入 ${day(m.lastLoginAt)}` : ' · 還沒登入過'}${m.invite ? ` · 邀請碼 ${esc(m.invite)}` : ''}</div>
        ${pw ? `<div class="temp" role="status">臨時密碼：<code class="code">${esc(pw)}</code><span>只顯示這一次，請現在轉交給他。</span></div>` : ''}</div>
      <div class="state"><span class="dot is-${m.status === 'active' ? 'published' : m.status === 'pending' ? 'draft' : 'unpublished'}"></span><span>${MSTATUS[m.status]}</span></div>
      <div class="member__acts">
        ${m.status === 'pending' ? `<button class="btn btn--primary btn--sm" type="button" data-mact="approve:${m.id}">核准</button>`
          : `<button class="btn btn--ghost btn--sm" type="button" data-mact="${m.status === 'active' ? 'disable' : 'enable'}:${m.id}">${m.status === 'active' ? '停用' : '恢復'}</button>`}
        <button class="btn btn--ghost btn--sm" type="button" data-mact="${m.role === 'admin' ? 'demote' : 'promote'}:${m.id}">${m.role === 'admin' ? '取消管理員' : '設成管理員'}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-mact="live:${m.id}" aria-expanded="${open}" aria-controls="live-${m.id}">${live ? '直播設定' : '綁定直播'}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-mact="reset:${m.id}">重設密碼</button>
        <button class="icon-btn" type="button" data-del="members:${m.id}" aria-label="刪除會員「${esc(m.name)}」">${ic('trash')}</button>
      </div>
      <div class="fold member__live${open ? '' : ' is-closed'}" id="live-${m.id}" data-live="${m.id}"><div${open ? '' : ' inert'}>
        <div class="live-set">
          <p class="live-set__note">一個帳號只能有一個直播。從待用的即時輸入挑一個給這個帳號，${free ? `還有 ${free} 個待用` : '<span data-live-empty>待用的已經用完了：在放這個專案的電腦執行 <code class="code">node tools/stream-inputs.mjs create 5</code> 再建一批</span>'}。開播金鑰不在這裡：到 Cloudflare 後台的「圖片 & Stream → 即時輸入」，點進同名的那一個看。</p>
          <div class="add-row">
            <select class="select live-set__id" data-live-input="${m.id}" aria-label="${esc(m.name)}的即時輸入"${choices.length ? '' : ' disabled'}>
              <option value="">${choices.length ? '選一個即時輸入…' : '沒有待用的即時輸入'}</option>
              ${choices.map((c) => `<option value="${c.id}"${live && live.inputId === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
            <input class="input" data-live-title="${m.id}" value="${esc(live ? live.title : '')}" placeholder="節目名稱（選填）" maxlength="60" aria-label="${esc(m.name)}的節目名稱">
          </div>
          <div class="live-set__texts">
            <label><span>節目介紹（選填，最多 300 個字）</span><textarea class="area" data-live-about="${m.id}" maxlength="300" rows="3" placeholder="這場直播要做什麼">${esc(live ? live.about || '' : '')}</textarea></label>
            <label><span>主播的自我介紹（選填，最多 200 個字）</span><textarea class="area" data-live-bio="${m.id}" maxlength="200" rows="3" placeholder="讓觀眾認識這位主播">${esc(live ? live.bio || '' : '')}</textarea></label>
          </div>
          <div class="add-row">
            <button class="btn btn--ghost btn--sm" type="button" data-mact="live-save:${m.id}">儲存</button>
            ${live ? `<button class="btn btn--ghost btn--sm" type="button" data-mact="live-remove:${m.id}">解除綁定</button>` : ''}
          </div>
        </div>
      </div></div></div>`;
  }
  async function memberAct(act, id, btn) {
    if (act === 'live') {
      const fold = $('#live-' + id), open = fold.classList.contains('is-closed');
      $$('.member__live').forEach((f) => setLiveFold(f, f === fold && open));
      liveOpen = open ? id : null;
      if (open) $('[data-live-input]', fold).focus({ preventScroll: true });
      return;
    }
    if (act === 'live-save') {
      const fold = $('#live-' + id), idBox = $('[data-live-input]', fold);
      const inputId = idBox.value.trim(), title = $('[data-live-title]', fold).value.trim();
      if (!inputId) { idBox.focus(); toast(idBox.disabled ? '沒有待用的即時輸入，要先在這台電腦再建一批' : '先選一個即時輸入'); return; }
      // 沒存成功（例如剛好被綁到別的帳號）：設定留著開著，填的字不會不見
      const about = $('[data-live-about]', fold).value.trim(), bio = $('[data-live-bio]', fold).value.trim();
      try { S = await api('PUT', `/members/${id}/live`, { inputId, title, about, bio }); } catch (e) { toast(e.message); idBox.focus(); return; }
      liveOpen = null;
      toast('已儲存這個帳號的直播');
      refresh();
      return;
    }
    if (act === 'live-remove') {
      confirmTwice(btn, () => { liveOpen = null; change('DELETE', `/members/${id}/live`, undefined, '已解除綁定，這個即時輸入回到待用'); }, '再按一次解除');
      return;
    }
    const patch = { approve: { status: 'active' }, enable: { status: 'active' }, disable: { status: 'disabled' }, promote: { role: 'admin' }, demote: { role: 'member' } }[act];
    const msg = { approve: '已核准，他現在可以登入了', enable: '已恢復', disable: '已停用', promote: '已設成管理員，他用自己的帳號就能進管理端', demote: '已取消管理員身分' }[act];
    if (patch) { change('PATCH', '/members/' + id, patch, msg); return; }
    if (act === 'reset') {
      confirmTwice(btn, async () => {
        try {
          const out = await api('POST', `/members/${id}/password`);
          tempPw = { id, password: out.password };
          delete out.password;
          S = out;
          toast('已重設，臨時密碼顯示在這位會員下面');
        } catch (e) { toast(e.message); }
        refresh();
      }, '再按一次重設');
    }
  }

  /* ==========================================================
     會員制度（業主版-FR-003 查核點 6；業主版-FR-017 付款系統）：申請、創作者、影片歸屬、訂單、收款方式、全站規則
     資料另外分頁讀（/api/admin/club/…，見 backend/club-api.js 的 admin()），不放進管理端那一包 S。
     S 裡只有 creators、plans（名字與高低，給「影片歸屬」用）、clubPending 與 payPending（側欄的數字）、currency（計價貨幣）。
     點數制作廢（業主版-FR-017）：原本的「入點」「儲值」「帳本」三個分頁拿掉了；買東西都是訂單，在「訂單」確認收款
     ========================================================== */
  // 下載警示（業主版-FR-021）：後台有接上看門後台（S.guard）才有這一頁
  const CLUB_TABS = [['apps', '申請'], ['creators', '創作者'], ['videos', '影片歸屬'], ['orders', '訂單'], ['pay', '收款方式'], ['rules', '全站規則'], ['alerts', '下載警示']];
  const clubTabs = () => CLUB_TABS.filter(([k]) => k !== 'alerts' || S.guard);
  // tab：現在這一分頁；apps/creators/orders：讀到的清單 { items, next }（null = 還沒讀）；rules：全站規則；orderFilter：訂單要看哪些
  // pay：收款方式的設定（後台存的那一份）；payDraft：正在改、還沒存的那一份（null = 沒有改）
  // pages：每位創作者的版面與圖片（展開「版面」那一段才讀；創作者代號 → 後台給的那一包，還沒讀到是 undefined）
  // say：正在替哪一位創作者寫的說明（鎖住、退回預設版面用；還沒送出，清單重畫的時候不能不見）
  // alerts：下載警示的名單（業主版-FR-021）；alertFilter：open 沒處理的、all 全部
  const club = { tab: 'apps', apps: null, appsAll: false, creators: null, rules: null, orders: null, orderFilter: 'todo', pay: null, payDraft: null, alerts: null, alertFilter: 'open', open: null, loading: '', pages: {}, say: {} };
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const when = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const memberName = (id) => ((S.members || []).find((m) => m.id === id) || {}).name || '（已刪除的會員）';
  const creatorName = (id) => ((S.creators || []).find((c) => c.id === id) || {}).name || '';
  const plansOf = (cid) => (S.plans || []).filter((p) => p.creatorId === cid).sort((a, b) => a.rank - b.rank);
  const clubLoading = '<div class="empty" style="padding:24px 0">讀取中…</div>';
  // 錢（業主版-FR-017）：系統裡都是計價貨幣的分；畫面上寫成 'US$9.99'，表單裡填元
  const cur = () => S.currency || { code: 'USD', symbol: 'US$', name: '美元' };
  const money = (n) => { const x = Math.abs(Math.trunc(Number(n) || 0)); return `${Number(n) < 0 ? '−' : ''}${cur().symbol}${String(Math.floor(x / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(x % 100).padStart(2, '0')}`; };
  const yuan = (n) => (n == null ? '' : (n / 100).toFixed(2).replace(/\.00$/, ''));
  const centsOf = (v) => { const t = String(v ?? '').trim().replace(/[,\s]/g, ''); const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : null; };
  // 匯率：百萬分之一的整數 ↔ 文字（和 backend/pay-rules.js 的 parseRate、rateText 同一套）
  const parseRate = (v) => { const m = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(String(v ?? '').trim()); if (!m) return null; const x = Number(m[1]) * 1e6 + Number((m[2] || '').padEnd(6, '0')); return x > 0 ? x : null; };
  const rateText = (x) => { const s = String(x).padStart(7, '0'), f = s.slice(-6).replace(/0+$/, ''); return String(Number(s.slice(0, -6))) + (f ? '.' + f : ''); };
  const SIGN = { CNY: '¥', TWD: 'NT$', HKD: 'HK$', USD: 'US$', EUR: '€', JPY: '¥' };
  const payText = (o) => (SIGN[o.pay.currency] ? `${SIGN[o.pay.currency]}${o.pay.amount}` : `${o.pay.amount} ${o.pay.currency}`);

  // 讀這一分頁的資料（讀完重畫）。force：已經有了也重讀
  async function clubLoad(tab, force) {
    if (club.loading === tab) return;
    const need = { apps: !club.apps, creators: !club.creators, rules: !club.rules, orders: !club.orders, pay: !club.pay, alerts: !club.alerts }[tab];
    if (!need && !force) return;
    club.loading = tab;
    try {
      if (tab === 'alerts') club.alerts = await api('GET', `/club/alerts?status=${club.alertFilter}&limit=50`);
      if (tab === 'apps') club.apps = await api('GET', `/club/apps?status=${club.appsAll ? 'all' : 'pending'}&limit=50`);
      if (tab === 'creators') club.creators = await api('GET', '/club/creators?limit=100');
      if (tab === 'rules') club.rules = (await api('GET', '/club/rules')).rules;
      if (tab === 'orders') club.orders = await api('GET', `/club/orders?status=${club.orderFilter}&limit=50`);
      // 收款方式：還沒存的修改不洗掉（重讀只是換上「後台存的那一份」）
      if (tab === 'pay') club.pay = (await api('GET', '/club/pay')).pay;
    } catch (e) { toast(e.message); }
    club.loading = '';
    // 「創作者」那一分頁寫著「全站的抽成是幾 %」：全站規則晚一步讀到的時候也要重畫（不然有時只寫「全站的」、沒有數字）
    if (ui.view === 'club' && (club.tab === tab || (tab === 'rules' && club.tab === 'creators'))) refresh();
  }
  // 分頁列只列「同一組」的分頁（業主版-FR-023）：申請｜創作者、訂單｜收款方式；影片歸屬、全站規則、下載警示各自一頁，不顯示分頁列。
  // 七個分頁的按鈕都還在頁面上（不在這一組的收著）：按了就是換網址（#/club/分頁），和從選單點進去一樣
  const CLUB_GROUPS = [['apps', 'creators'], ['orders', 'pay']];
  const CLUB_TITLE = { apps: '創作者', creators: '創作者', videos: '影片歸屬', orders: '訂單', pay: '收款方式', rules: '全站規則', alerts: '下載警示' };
  function renderClub() {
    if (!clubTabs().some(([k]) => k === club.tab)) club.tab = 'apps';
    if ({ apps: !club.apps, creators: !club.creators, rules: !club.rules, orders: !club.orders, pay: !club.pay, alerts: !club.alerts }[club.tab]) setTimeout(() => clubLoad(club.tab), 0);
    const body = { apps: clubApps, creators: clubCreators, videos: clubVideos, orders: clubOrders, pay: clubPay, rules: clubRules, alerts: clubAlerts }[club.tab]();
    const group = CLUB_GROUPS.find((g) => g.includes(club.tab)) || [club.tab];
    const c = counts();
    // 標題照所在的那一項寫；旁邊的小字是這一項現在要處理的事，沒有就寫這一頁做什麼
    const note = { apps: c.apps ? `${c.apps} 份申請等審核` : '申請、停權、抽成與版面', creators: c.apps ? `${c.apps} 份申請等審核` : '申請、停權、抽成與版面',
      videos: '每支影片屬於誰、誰看得到', orders: c.orders ? `${c.orders} 張訂單等確認收款` : '確認收款、退回', pay: '觀眾付款時能選的方式',
      rules: '價錢、抽成、等級與版面', alerts: c.alerts ? `${c.alerts} 筆下載警示沒處理` : '像是用下載工具在抓的觀看紀錄' }[club.tab];
    return `
      ${pageHead(CLUB_TITLE[club.tab], `<span class="note">${note}</span>`)}
      <div class="club-tabs"${group.length > 1 ? '' : ' hidden'}><div class="seg seg--inline" data-name="club-tab" role="tablist" aria-label="同一組的分頁"><span class="seg__blob"></span>
        ${clubTabs().map(([k, n]) => `<button class="seg__item${club.tab === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${club.tab === k}"${group.includes(k) ? '' : ' hidden'}>${n}${k === 'apps' && S.clubPending ? `<b>${S.clubPending}</b>` : ''}${k === 'orders' && S.payPending ? `<b>${S.payPending}</b>` : ''}${k === 'alerts' && S.alertPending ? `<b>${S.alertPending}</b>` : ''}</button>`).join('')}</div></div>
      <div class="cards">${body}</div>`;
  }

  /* ---------- 申請：核准、退回（退回要寫原因，申請的人看得到） ---------- */
  const APP_STATUS = { pending: ['draft', '等審核'], approved: ['published', '已核准'], rejected: ['unpublished', '已退回'] };
  function appRow(a) {
    const pending = a.status === 'pending', open = club.open === a.id, [dot, label] = APP_STATUS[a.status] || APP_STATUS.pending;
    return `<div class="member" data-app="${a.id}" style="view-transition-name:ap-${a.id};view-transition-class:row">
      <span class="avatar">${esc((a.name || '?').slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(a.name)}</div>
        <div class="row__meta">${esc(a.memberName || '')} · ${esc(a.email || '')} · ${day(a.createdAt)} 申請</div>
        ${a.about ? `<p class="club__text">${esc(a.about)}</p>` : ''}
        <p class="club__text club__text--dim">收款資料：${a.payout ? esc(a.payout) : '沒有填'}</p>
        ${!pending && a.note ? `<p class="club__text club__text--dim">${a.status === 'rejected' ? '退回的原因' : '備註'}：${esc(a.note)}</p>` : ''}</div>
      <div class="state"><span class="dot is-${dot}"></span><span>${label}</span></div>
      <div class="member__acts">${pending ? `<button class="btn btn--primary btn--sm" type="button" data-club="approve:${a.id}">核准</button>
        <button class="btn btn--ghost btn--sm" type="button" data-club="reject-open:${a.id}" aria-expanded="${open}">退回</button>` : ''}</div>
      ${pending ? `<div class="fold member__live${open ? '' : ' is-closed'}" data-app-fold="${a.id}"><div${open ? '' : ' inert'}>
        <div class="add-row"><input class="input" data-reject-note="${a.id}" maxlength="500" placeholder="退回的原因（申請的人看得到）" aria-label="退回「${esc(a.name)}」的原因">
          <button class="btn btn--ghost btn--sm" type="button" data-club="reject:${a.id}">確認退回</button></div></div></div>` : ''}
    </div>`;
  }
  function clubApps() {
    const L = club.apps;
    return `<section class="box">
      <div class="box__head"><div><h2>創作者申請</h2><p class="lead">核准之後，這位會員就有自己的創作者頁，可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制。退回要寫原因，申請的人在網站上看得到，可以改了再申請。</p></div>
        <div class="seg seg--inline club-filter" data-name="club-apps" role="tablist" aria-label="要看哪些申請"><span class="seg__blob"></span>
          <button class="seg__item${club.appsAll ? '' : ' is-on'}" type="button" role="tab" data-value="pending" aria-selected="${!club.appsAll}">等審核</button>
          <button class="seg__item${club.appsAll ? ' is-on' : ''}" type="button" role="tab" data-value="all" aria-selected="${club.appsAll}">全部</button></div></div>
      ${!L ? clubLoading : !L.items.length ? `<div class="empty" style="padding:24px 0">${club.appsAll ? '還沒有人申請過。' : '沒有等審核的申請。'}</div>`
        : `<div class="members">${L.items.map(appRow).join('')}</div>`}
      ${L && L.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-club="more:apps">再看 50 份</button></div>' : ''}
    </section>`;
  }

  /* ---------- 創作者：停權、恢復、個別抽成、版面（鎖住編輯、退回預設、放的圖片可以拿掉） ---------- */
  // 展開的「版面」那一段（業主版-FR-013 查核點 2、6）：
  //   上面是兩個工具與一格說明——鎖住編輯（再按是解鎖）、退回預設版面（說明必填）；都要按兩次才做，解鎖按一次。
  //   下面是這位創作者放的圖片，一張一格。拿掉 = 馬上從網站刪除（按兩次才做）；頁面上用到它的地方變回沒有圖片
  const PIC_KIND = { avatar: '頭像', cover: '封面', pic: '圖片' };
  const PIC_WHERE = { live: '頁面上正在用', kept: '草稿或之前的版本用到', idle: '沒有用到' };
  function crPage(c) {
    const P = club.pages[c.id];
    if (!P) return '<p class="club__text club__text--dim">讀取中…</p>';
    if (P.error) return `<p class="club__text club__text--dim">${esc(P.error)}</p>`;
    const state = P.live ? `自訂的版面發佈過 ${P.version} 次，最近一次 ${day(P.liveAt)}` : P.version ? `版面已經退回預設（之前發佈過 ${P.version} 次），現在用的是原本的排法` : '還沒自訂過版面，用的是原本的排法';
    const said = club.say[c.id] !== undefined ? club.say[c.id] : P.lockNote || '';
    return `<p class="club__text club__text--dim" data-crpg-state>${state}${P.hasDraft ? ' · 有還沒發佈的草稿' : ''}${P.locked ? ' · 編輯已鎖住' : ''}</p>
      <div class="crpg__tools" data-crpg-named style="view-transition-name:cpt-${c.id};view-transition-class:row">
        <input class="input" data-crpg-say="${c.id}" maxlength="200" value="${esc(said)}" placeholder="給創作者的說明（他在「版面」頁會看到）" aria-label="給「${esc(c.name)}」的說明" autocomplete="off">
        <button class="btn btn--ghost btn--sm${armed2('page-lock:' + c.id)}" type="button" data-club="${P.locked ? 'page-unlock' : 'page-lock'}:${c.id}">${P.locked ? '解鎖' : '鎖住編輯'}</button>
        <button class="btn btn--ghost btn--sm${armed2('page-reset:' + c.id)}" type="button" data-club="page-reset:${c.id}"${P.live || P.hasDraft ? '' : ' disabled'}>退回預設版面</button>
      </div>
      <p class="club__text club__text--dim" data-crpg-named style="view-transition-name:cph-${c.id};view-transition-class:row">鎖住編輯：創作者不能再改版面（存草稿、發佈、放圖片都不行），觀眾看到的不變。退回預設版面：他排的版面、草稿、一句話、連結、顏色、封面、頭像都清掉，頁面回到原本的排法；名稱、介紹與之前發佈的版本留著，說明一定要寫。</p>
      ${P.images.length ? `<div class="crpics">${P.images.map((im) => `<div class="crpic" data-crpic="${im.id}" style="view-transition-name:cpi-${im.id};view-transition-class:row">
          <a class="crpic__pic crpic__pic--${im.kind}" href="${esc(im.url)}" target="_blank" rel="noopener" aria-label="另開一頁看這張${PIC_KIND[im.kind] || '圖片'}"><img src="${esc(im.url)}" alt="" loading="lazy"></a>
          <div class="crpic__meta"><strong>${PIC_KIND[im.kind] || '圖片'}</strong><span>${PIC_WHERE[im.where] || ''}</span><span>${im.w} × ${im.h} · ${bytesText(im.bytes)} · ${day(im.createdAt)}</span></div>
          <button class="btn btn--ghost btn--sm${armed2('img-drop:' + c.id + '/' + im.id)}" type="button" data-club="img-drop:${c.id}/${im.id}" aria-label="拿掉「${esc(c.name)}」的${PIC_KIND[im.kind] || '圖片'}">拿掉</button>
        </div>`).join('')}</div>
        <p class="club__text club__text--dim" data-crpg-note style="view-transition-name:cpn-${c.id};view-transition-class:row">拿掉的圖片會馬上從網站刪除，不能復原；頁面上用到它的地方變回沒有圖片，創作者可以再放別張。</p>`
    : '<p class="club__text club__text--dim">沒有放圖片。</p>'}`;
  }
  // 收費方式五種（業主版-FR-026）：名字與順序照規格第 2 節（創作者後台「收費方式」頁一樣）。開關由創作者自己在後台改，這裡只看
  const SALE_NAMES = [['gate', '門檻費'], ['single', '單片解鎖'], ['custom', '客製影片'], ['tiers', '普通／VIP 方案'], ['sub', '訂閱制']];
  const salesText = (s) => { if (!s) return ''; const on = SALE_NAMES.filter(([k]) => s[k] === true).map(([, n]) => n); return ` · 收費方式：${on.length ? on.join('、') : '都關著'}`; };
  function creatorRow(c) {
    const on = c.status === 'active', open = club.open === c.id, pgOpen = club.open === 'pg:' + c.id;
    const m = (S.members || []).find((x) => x.id === c.memberId);
    const rate = c.commissionBp == null ? `全站的 ${club.rules ? club.rules.commissionBp / 100 + '%' : ''}`.trim() : `${c.commissionBp / 100}%（個別）`;
    // 他開了哪幾種收費方式寫在原本那一行說明的最後面（規格第 7.3 節：不另外多一段可以展開的，收著也會多占一個間距）
    return `<div class="member" data-cr="${c.id}" style="view-transition-name:cr-${c.id};view-transition-class:row">
      <span class="avatar">${esc((c.name || '?').slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(c.name)}</div>
        <div class="row__meta">${m ? `${esc(m.name)} · ${esc(m.email)} · ` : ''}${day(c.createdAt)} 開通 · 抽成 ${esc(rate)}${esc(salesText(c.sales))}</div>
        <p class="club__text club__text--dim">收款資料：${c.payout ? esc(c.payout) : '沒有填'}</p></div>
      <div class="state"><span class="dot is-${on ? 'published' : 'unpublished'}"></span><span>${on ? '正常' : '停權中'}</span></div>
      <div class="member__acts">
        <a class="btn btn--ghost btn--sm" href="creator.html?id=${encodeURIComponent(c.id)}" target="_blank" rel="noopener">看頁面</a>
        <button class="btn btn--ghost btn--sm" type="button" data-club="page-open:${c.id}" aria-expanded="${pgOpen}">版面</button>
        <button class="btn btn--ghost btn--sm" type="button" data-club="rate-open:${c.id}" aria-expanded="${open}">抽成</button>
        <button class="btn btn--ghost btn--sm${armed2('suspend:' + c.id)}" type="button" data-club="${on ? 'suspend' : 'restore'}:${c.id}">${on ? '停權' : '恢復'}</button></div>
      <div class="fold member__live${open ? '' : ' is-closed'}" data-cr-fold="${c.id}"><div${open ? '' : ' inert'}>
        <div class="add-row"><input class="input" data-rate="${c.id}" inputmode="decimal" value="${c.commissionBp == null ? '' : c.commissionBp / 100}" placeholder="空著 = 用全站的抽成" aria-label="「${esc(c.name)}」的抽成（%）" style="max-width:220px"><span class="club__unit">%</span>
          <button class="btn btn--ghost btn--sm" type="button" data-club="rate:${c.id}">儲存</button></div>
        <p class="club__text club__text--dim">只影響之後的收入；之前的照當時的抽成算。</p></div></div>
      <div class="fold member__live${pgOpen ? '' : ' is-closed'}" data-crpg-fold="${c.id}"><div${pgOpen ? '' : ' inert'}>${pgOpen ? crPage(c) : ''}</div></div>
    </div>`;
  }
  function clubCreators() {
    const L = club.creators;
    if (!club.rules) setTimeout(() => clubLoad('rules'), 0);   // 「用全站的抽成」要寫出是幾 %
    return `<section class="box"><h2>創作者</h2><p class="lead">停權的創作者：頁面與影片網站上看不到，創作者後台也進不去；已經買的人的方案照樣算到到期。抽成可以替某一位另外設定。每一列寫著他開了哪幾種收費方式（創作者在自己的後台開關，這裡只看）。</p>
      ${!L ? clubLoading : !L.items.length ? '<div class="empty" style="padding:24px 0">還沒有創作者。</div>' : `<div class="members">${L.items.map(creatorRow).join('')}</div>`}
      ${L && L.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-club="more:creators">再看 100 位</button></div>' : ''}
    </section>`;
  }

  /* ---------- 影片歸屬：每支影片屬於哪位創作者、誰看得到、單片解鎖的價錢（替創作者上片之後在這裡指定） ---------- */
  // 業主版-FR-026：多一種「客製專屬」（custom）：只有買到它的人看得到（創作者交付給客製影片的那位粉絲）
  const VIS = [['public', '公開'], ['member', '登入會員'], ['plan', '方案'], ['paid', '單片解鎖'], ['custom', '客製專屬']];
  // 一支影片的四個控制項：屬於哪位創作者、誰看得到、要哪個方案以上、單片解鎖的價錢。
  // 「影片歸屬」的每一列與影片編輯面板的「歸屬與公開程度」用的是同一份（業主版-FR-023）：改了就存，存的是同一個函式（clubSetVideo）。
  // pad：沒有方案選單的時候要不要留著它的位置（清單裡每一列的切換鈕才對得齊；編輯面板不用）
  // owner：歸屬的選單要不要放在一起（編輯面板要；「影片歸屬」那一列把它放在片名那一行的右邊，見 clubVideoRow）
  // 已交付的客製影片（v.delivered = { to 粉絲暱稱 }，業主版-FR-026）：歸屬選單與公開程度整排停用，下面寫給了誰（cvLock）；後台也不收（409）
  const cvOwner = (v) => `<select class="select club__owner" data-cv-owner="${v.id}" aria-label="「${esc(nameOf(v))}」屬於哪位創作者"${v.delivered ? ' disabled' : ''}>
          <option value="">不屬於任何創作者</option>${(S.creators || []).map((c) => `<option value="${c.id}"${c.id === v.creatorId ? ' selected' : ''}>${esc(c.name)}${c.status === 'active' ? '' : '（停權中）'}</option>`).join('')}</select>`;
  function cvControls(v, pad, owner = true) {
    const ps = v.creatorId ? plansOf(v.creatorId) : [];
    const done = !!v.delivered, vis = v.visibility || 'member', priced = !done && (vis === 'plan' || vis === 'paid');
    const off = done ? ' disabled' : '';
    return `${owner ? cvOwner(v) : ''}
        <div class="seg seg--inline" data-name="cv:${v.id}" role="tablist" aria-label="誰看得到"${done ? ' data-cv-locked' : ''}><span class="seg__blob"></span>${VIS.map(([k, n]) => `<button class="seg__item${vis === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${vis === k}"${off}>${n}</button>`).join('')}</div>
        ${vis === 'plan' && !done ? `<select class="select svideo__plan" data-cv-plan="${v.id}" aria-label="要哪個方案以上">${ps.map((p) => `<option value="${p.id}"${p.id === v.minPlan ? ' selected' : ''}>${esc(p.name)}以上${p.status === 'active' ? '' : '（停售）'}</option>`).join('')}</select>` : pad ? '<span class="svideo__plan" aria-hidden="true"></span>' : ''}
        ${priced ? `<label class="svideo__price"><span>解鎖</span><input class="input" data-cv-price="${v.id}" inputmode="decimal" value="${v.price == null ? '' : yuan(v.price)}" placeholder="${vis === 'plan' ? '不另外賣' : '填價錢'}" aria-label="「${esc(nameOf(v))}」單片解鎖的價錢（${esc(cur().name)}）"></label>` : ''}`;
  }
  // 已交付的客製影片那一行：給了誰（只有暱稱，沒有信箱）、不能再改
  const cvLock = (v) => (v.delivered ? `<p class="cvlock" data-cv-lock="${v.id}">客製：給 ${esc(v.delivered.to || '粉絲')}；交付之後不能改</p>` : '');
  // 公開程度有五種（業主版-FR-026）之後，四個控制項和片名擠在同一行會把片名擠到看不見：
  // 歸屬的選單放在片名那一行的右邊，下一行是誰看得到、方案、單片解鎖的價錢（排法在 admin.css）
  function clubVideoRow(v) {
    return `<div class="svideo" data-cv="${v.id}" style="view-transition-name:cv-${v.id};view-transition-class:row">
      ${mini(v)}
      <div style="min-width:0"><div class="row__title">${esc(nameOf(v))}</div><div class="row__meta">${esc(STATUS[v.status] || '')}${v.source === 'r2' ? ' · R2' : ''}</div></div>
      ${cvOwner(v)}
      <div class="svideo__set">
        ${cvControls(v, true, false)}
      </div>
      ${cvLock(v)}
    </div>`;
  }
  // 影片編輯面板的「歸屬與公開程度」那一段（業主版-FR-023）：控制項和「影片歸屬」那一列同一份，改了就存、提示也一樣
  function accessBlock(v) {
    if (v.status === 'new') return '';
    return `<div class="fld" id="cv-box"><div class="label">歸屬與公開程度<i>改了就生效，不用按儲存</i></div>
        <div class="svideo__set cvset">
        ${cvControls(v, false)}
        </div>
        ${cvLock(v)}
        <p class="lead">${v.delivered ? '已交付的客製影片不能改歸屬與公開程度；要停止可以下架。' : `屬於哪位創作者、誰看得到。選「方案」「單片解鎖」或「客製專屬」要先指定創作者；價錢填${esc(cur().name)}，按 Enter 或離開欄位就存。全部影片一次看，在「影片歸屬」。`}</p></div>`;
  }
  // 編輯面板開著這一支時，把那一段換成最新的
  function paintAccess(id) {
    const v = byId(id), box = $('#cv-box');
    if (!v || ui.editing !== id || !box) return;
    box.outerHTML = accessBlock(v);
    Seg.init($('#edit'));
  }
  // 影片歸屬的控制項改過之後：這一頁重畫；編輯面板開著那一支的話，那一段在同一次過渡裡一起換
  const cvRefresh = (id) => refresh(true, () => paintAccess(id));
  function clubVideos() {
    const vids = S.videos.filter((v) => v.status !== 'new');
    return `<section class="box"><h2>影片歸屬</h2><p class="lead">替創作者上片之後，在這裡指定影片屬於誰、誰看得到。選「方案」「單片解鎖」或「客製專屬」要先指定創作者。「方案」的影片也可以標單片解鎖的價錢（沒有方案的人可以解鎖這一支）；「單片解鎖」的一定要買才看得到，價錢要填。「客製專屬」只有買到它的人看得到（創作者交付給客製影片的那位粉絲）；有人買過或正在買的影片不能改成客製專屬，交付之後歸屬與公開程度都不能改，要停止可以下架。價錢填${esc(cur().name)}，改了按 Enter 或離開欄位就存。創作者自己也能在創作者後台改。</p>
      ${vids.length ? `<div class="svideos">${vids.map(clubVideoRow).join('')}</div>` : '<div class="empty" style="padding:24px 0">還沒有影片。</div>'}
    </section>`;
  }
  async function clubSetVideo(id, patch) {
    const v = byId(id);
    try {
      await api('PATCH', '/club/videos/' + id, patch);
      const pricedNow = patch.visibility === 'plan' || patch.visibility === 'paid';
      Object.assign(v, patch.creatorId !== undefined ? { creatorId: patch.creatorId || null } : {}, { visibility: patch.visibility, minPlan: patch.visibility === 'plan' ? patch.minPlan : null },
        patch.price !== undefined ? { price: pricedNow ? patch.price : null } : pricedNow ? {} : { price: null });
      const p = patch.visibility === 'plan' && (S.plans || []).find((x) => x.id === patch.minPlan);
      const buy = pricedNow && v.price != null ? `，解鎖 ${money(v.price)}` : '';
      // 每一種公開程度各寫各的（業主版-FR-026）：客製專屬寫「只有買到它的人看得到」，不能落到「登入的會員都看得到」
      const who = { paid: '要單片解鎖才看得到' + buy, custom: '只有買到它的人看得到（現在誰都看不到）', plan: `${p ? p.name : '指定的方案'}以上的方案才看得到${buy}`, public: '公開', member: '登入的會員都看得到' }[patch.visibility] || '';
      toast(`「${nameOf(v)}」：${v.creatorId ? creatorName(v.creatorId) + ' · ' : ''}${who}`);
    } catch (e) {
      // 改不成（已交付的客製影片、有人買過或正在買的不能改成客製專屬、價錢不在範圍裡…）：照後台的字寫，控制項重畫回原本的。
      // 409 時重讀一次管理端那一包：例如剛好被交付了，那一列換成停用的樣子
      toast(e.message, readMs(e.message));
      if (e.status === 409) { try { S = await api('GET', '/state?keep'); } catch { /* 照舊 */ } }
    }
    cvRefresh(id);
  }

  /* ---------- 訂單（業主版-FR-017）：確認收款、退回 ----------
     觀眾開單、付款、按「我已付款」之後，訂單在「要處理的」最上面（等確認在前，再來是還在等付款的）。
     業主到收款的地方核對金額與時間，對了按「確認收款」（按兩次）才生效；沒收到就退回，原因一定要寫（觀眾看得到）。
     確認時才發現不能生效（例如他已經另外買斷了、同一支影片已經買過）：後台不讓確認、寫出原因，這時退回並自己退款 */
  const ORDER_STATUS = { open: ['draft', '待付款'], claimed: ['draft', '等確認'], paid: ['published', '已生效'], cancelled: ['unpublished', '已取消'], rejected: ['unpublished', '已退回'], expired: ['unpublished', '逾時'] };
  const ORDER_FILTERS = [['todo', '要處理的'], ['paid', '已生效'], ['expired', '逾時'], ['rejected', '已退回'], ['all', '全部']];
  const KIND_NAME = { plan: '方案', video: '單片解鎖的影片', tip: '打賞', custom: '客製影片' };
  // 客製影片的請求現在的狀態（業主版-FR-026；訂單的 request.status）。製作中的才可以標成已退款
  const REQ_STATUS = { pending: '等創作者回覆', quoted: '已報價', declined: '創作者婉拒了', cancelled: '粉絲取消了', paid: '製作中', delivered: '已交付', refunded: '已退款' };
  /*
   * 一張訂單一列。客製影片的訂單（業主版-FR-026）多兩行：需求的開頭（後台給前 30 字，一律當純文字放）、請求現在的狀態與說好幾天交付。
   *   請求是「製作中」：多一顆「標成已退款」，展開寫原因的那一段（和「退回」同一個位置：能退回的單不會是已生效的，兩段不會同時出現）。
   *   請求是「已退款」：右邊寫灰色的「已退款」（訂單本身照舊是已生效）；狀態那一格有自己的過渡名字，標完時從「已生效」形變過去。
   *   notice：後台給業主的提示（同一個請求已經由另一張訂單付款了，這一張請退回並退款），照後台的字寫在那一列
   */
  function orderRow(o) {
    const open = club.open === 'or:' + o.id;
    const can = o.status === 'open' || o.status === 'claimed' || o.status === 'expired';
    const rq = o.kind === 'custom' && o.request ? o.request : null;
    const refunded = !!rq && rq.status === 'refunded', refundable = !!rq && o.status === 'paid' && rq.status === 'paid';
    const [dot, label] = refunded ? ['unpublished', '已退款'] : ORDER_STATUS[o.status] || ['draft', o.status];
    const v = o.video ? byId(o.video) : null;
    const what = o.kind === 'video' ? `單片解鎖「${v ? nameOf(v) : o.title}」` : o.title;
    const by = o.decidedBy === 'admin' ? '業主' : o.decidedBy === 'free' ? '系統（不用付款）' : o.decidedBy === o.member.id ? '觀眾自己' : o.decidedBy ? memberName(o.decidedBy) : '';
    // 展開的那一段：能退回的單寫退回的原因；請求製作中的客製訂單寫退款的原因，下面常駐一行後果
    const fold = can ? `<div class="add-row"><input class="input" data-or-note="${o.id}" maxlength="200" placeholder="退回的原因（觀眾看得到）" aria-label="退回訂單 ${esc(o.id)} 的原因">
          <button class="btn btn--ghost btn--sm" type="button" data-club="ord-reject:${o.id}">確認退回</button></div>`
      : `<div class="add-row"><input class="input" data-or-note="${o.id}" maxlength="200" placeholder="退款的原因（粉絲看得到）" aria-label="把訂單 ${esc(o.id)} 標成已退款的原因">
          <button class="btn btn--ghost btn--sm${armed2('ord-refund:' + o.id)}" type="button" data-club="ord-refund:${o.id}">確認標成已退款</button></div>
        <p class="club__text club__text--dim">標成已退款之後：請求結束、不能再交付，這筆收入不算給創作者，不能復原。錢由你在網站外退給粉絲。</p>`;
    return `<div class="member" data-order="${o.id}" style="view-transition-name:or-${o.id};view-transition-class:row">
      <span class="avatar">${esc((o.member.name || '?').slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(what)} · ${esc(money(o.amount))}</div>
        <div class="row__meta">${esc(KIND_NAME[o.kind] || o.kind)} · ${esc(o.member.name)} · ${esc(o.member.email)} · 給 ${esc(o.creator.name)} · ${when(o.createdAt)} · 訂單 ${esc(o.id)}</div>
        ${rq ? `<p class="club__text" data-or-req>需求：${esc(rq.body || '（沒有寫）')}</p>
        <p class="club__text club__text--dim" data-or-req-state>請求：${esc(rq.status ? REQ_STATUS[rq.status] || rq.status : '已經不在了')}${rq.days ? ` · 說好 ${num(rq.days)} 天交付` : ''}</p>` : ''}
        ${o.notice ? `<p class="club__text or-notice" data-or-notice>${esc(o.notice)}</p>` : ''}
        <p class="club__text">要收：<b>${esc(payText(o))}</b>（${esc(o.method.name)}${o.pay.tail ? '，含辨識尾數' : ''}）</p>
        ${o.ref ? `<p class="club__text club__text--dim">觀眾填的：${esc(o.ref)}</p>` : ''}
        ${o.message ? `<p class="club__text club__text--dim">打賞的話：${esc(o.message)}</p>` : ''}
        ${o.note ? `<p class="club__text club__text--dim">${o.status === 'rejected' ? '退回的原因' : '備註'}：${esc(o.note)}</p>` : ''}
        ${!can && o.decidedAt ? `<p class="club__text club__text--dim">${when(o.decidedAt)}${by ? ' · ' + esc(by) + '處理' : ''}</p>` : ''}</div>
      <div class="state${refunded ? ' is-void' : ''}" data-or-state style="view-transition-name:ors-${o.id}"><span class="dot is-${dot}"></span><span>${label}</span></div>
      <div class="member__acts">${can ? `<button class="btn btn--primary btn--sm${armed2('ord-confirm:' + o.id)}" type="button" data-club="ord-confirm:${o.id}">確認收款</button>
        <button class="btn btn--ghost btn--sm" type="button" data-club="ord-reject-open:${o.id}" aria-expanded="${open}">退回</button>`
        : refundable ? `<button class="btn btn--ghost btn--sm" type="button" data-club="ord-refund-open:${o.id}" aria-expanded="${open}">標成已退款</button>` : ''}</div>
      ${can || refundable ? `<div class="fold member__live${open ? '' : ' is-closed'}" data-or-fold="${o.id}"><div${open ? '' : ' inert'}>
        ${fold}</div></div>` : ''}
    </div>`;
  }
  function clubOrders() {
    const L = club.orders;
    return `<section class="box">
      <div class="box__head"><div><h2>訂單</h2><p class="lead">觀眾付款之後按「我已付款」，訂單就排在「要處理的」最上面。先到收款的地方（微信、支付寶、代收商家、錢包）核對金額、時間，與觀眾填的交易序號或付款人；對了按「確認收款」（按兩次）才生效，沒收到就退回並寫原因。現在每一張都是人工確認，之後接上自動對帳就不用按。客製影片的訂單確認之後，請求改成「製作中」；創作者交付之前可以「標成已退款」（按兩次、原因必填，錢在網站外退）。</p></div>
        <div class="seg seg--inline club-filter" data-name="club-orders" role="tablist" aria-label="要看哪些訂單"><span class="seg__blob"></span>${ORDER_FILTERS.map(([k, n]) => `<button class="seg__item${club.orderFilter === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${club.orderFilter === k}">${n}</button>`).join('')}</div></div>
      ${!L ? clubLoading : !L.items.length ? `<div class="empty" style="padding:24px 0">${club.orderFilter === 'todo' ? '沒有要處理的訂單。' : '沒有這種訂單。'}</div>` : `<div class="members">${L.items.map(orderRow).join('')}</div>`}
      ${L && L.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-club="more:orders">再看 50 張</button></div>' : ''}
    </section>`;
  }

  /* ---------- 下載警示（業主版-FR-021）：看門後台判斷「疑似」以上的那一次觀看 ----------
     一位會員看一支影片的一次觀看一列；業主看過之後標「誤判」或「已處理」（不擋人、不通知會員，只是記錄）。
     規則與門檻在 backend/guard-rules.js；名單在 backend/alert-store.js */
  const ALERT_FILTERS = [['open', '沒處理的'], ['all', '全部']];
  const ALERT_LEVEL = { 2: ['draft', '疑似'], 3: ['missing', '很可能'] };
  const ALERT_STATUS = { open: '沒處理', false: '誤判', done: '已處理' };
  // 六種跡象：名字、這一列的數字怎麼寫（backend/guard-rules.js 的 SIGNAL_NAMES 與 sig）
  const ALERT_SIGNALS = [
    ['A', '抓得比看得快', (x) => `抓到的內容比經過的時間多 ${x.ahead} 秒`],
    ['B', '同時好幾條連線分段抓', (x) => `同時 ${x.par} 條`],
    ['C', '有抓、沒有播放', (x) => `抓了約 ${x.got} 秒的內容，網頁沒有回報在播放`],
    ['D', '請求不像瀏覽器的播放器', (x) => x.why || ''],
    ['E', '網頁和影片的連線指紋不一樣', () => '開網頁和抓影片的不像是同一個程式'],
    ['F', '同時從不同的地方抓', (x) => `${x.places} 個地方${x.asns > 1 ? `、${x.asns} 家網路業者` : ''}`],
  ];
  function alertRow(a) {
    const v = byId(a.videoId), [dot, label] = ALERT_LEVEL[a.level] || ALERT_LEVEL[2], open = a.status === 'open';
    const hits = ALERT_SIGNALS.filter(([k]) => a.signals[k] && a.signals[k].s > 0);
    return `<div class="member" data-alert="${a.id}" style="view-transition-name:al-${a.id};view-transition-class:row">
      <span class="avatar">${esc((a.memberName || '?').slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(a.memberName || '（已刪除的會員）')} · 「${esc(v ? nameOf(v) : '已刪除的影片')}」</div>
        <div class="row__meta">${esc(a.memberEmail || '')} · ${when(a.firstAt)}${when(a.lastAt) !== when(a.firstAt) ? ' – ' + when(a.lastAt).slice(-5) : ''}${a.facts.cc ? ' · ' + esc(a.facts.cc) : ''} · 分數 ${Math.round(a.score * 100)}</div>
        <ul class="alert__hits">${hits.map(([k, n, d]) => `<li><b>${n}</b>${esc(d(a.signals[k]))}</li>`).join('')}</ul>
        ${a.facts.ua ? `<p class="club__text club__text--dim">瀏覽器的自我介紹：${esc(a.facts.ua)}</p>` : ''}
        ${!open ? `<p class="club__text club__text--dim">標成「${ALERT_STATUS[a.status] || a.status}」${a.handledAt ? ' · ' + when(a.handledAt) : ''}${a.note ? ' · ' + esc(a.note) : ''}</p>` : ''}</div>
      <div class="state"><span class="dot is-${open ? dot : 'unpublished'}"></span><span>${open ? label : ALERT_STATUS[a.status] || a.status}</span></div>
      <div class="member__acts">${open ? `<button class="btn btn--ghost btn--sm" type="button" data-club="al-false:${a.id}">誤判</button>
        <button class="btn btn--primary btn--sm" type="button" data-club="al-done:${a.id}">已處理</button>` : `<button class="btn btn--ghost btn--sm" type="button" data-club="al-open:${a.id}">改回沒處理</button>`}</div>
    </div>`;
  }
  function clubAlerts() {
    const L = club.alerts;
    return `<section class="box">
      <div class="box__head"><div><h2>下載警示</h2><p class="lead">會員看 R2 的影片時，網站在背後比對六種跡象（抓得比看得快、同時好幾條連線、有抓沒播、請求不像瀏覽器、連線指紋不一樣、同時從不同地方），像是用下載工具在抓的，就列在這裡。這只是「很可能」，不是證據：網站不會擋他、也不會通知他。看過之後標「誤判」或「已處理」。螢幕錄影看不出來；要查外流的影片是誰的，用隱形水印。</p></div>
        <div class="seg seg--inline club-filter" data-name="club-alerts" role="tablist" aria-label="要看哪些警示"><span class="seg__blob"></span>${ALERT_FILTERS.map(([k, n]) => `<button class="seg__item${club.alertFilter === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${club.alertFilter === k}">${n}</button>`).join('')}</div></div>
      ${!L ? clubLoading : !L.items.length ? `<div class="empty" style="padding:24px 0">${club.alertFilter === 'open' ? '沒有要處理的警示。' : '最近 90 天沒有警示。'}</div>` : `<div class="members">${L.items.map(alertRow).join('')}</div>`}
      ${L && L.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-club="more:alerts">再看 50 筆</button></div>' : ''}
    </section>`;
  }
  // 標一列：誤判、已處理、改回沒處理。標完重讀名單與側欄的數字
  async function alertAct(act, id, btn) {
    const status = { 'al-false': 'false', 'al-done': 'done', 'al-open': 'open' }[act];
    if (!status) return;
    btn.disabled = true;
    try {
      await api('PUT', `/club/alerts/${id}`, { status });
      toast({ false: '標成誤判', done: '標成已處理', open: '改回沒處理' }[status]);
    } catch (e) { toast(e.message); btn.disabled = false; return; }
    try { S = await api('GET', '/state?keep'); } catch (e) { /* 照舊。?keep（業主版-FR-019）：改的是會員制度的資料，不用等 PikPak */ }
    renderSide();
    await clubLoad('alerts', true);
  }

  /* ---------- 收款方式（業主版-FR-017）：三種，都是業主自己的收款帳戶 ----------
     改的是一份草稿（club.payDraft），按「儲存收款方式」（按兩次）才送出；放收款碼是馬上傳上去，儲存之後設定裡才記著它。
     匯率在畫面上是文字（7.2），存的是百萬分之一的整數（7200000），和後台同一套 */
  const CHAIN_LIST = [
    ['usdt-trc20', 'USDT', 'TRON', 'TRC-20', 'T 開頭、共 34 個字'], ['usdt-bep20', 'USDT', 'BNB Chain', 'BEP-20', '0x 開頭'], ['usdc-bep20', 'USDC', 'BNB Chain', 'BEP-20', '0x 開頭'],
    ['usdt-erc20', 'USDT', 'Ethereum', 'ERC-20', '0x 開頭'], ['usdc-erc20', 'USDC', 'Ethereum', 'ERC-20', '0x 開頭'], ['usdt-sol', 'USDT', 'Solana', 'SPL', '32～44 個字'], ['usdc-sol', 'USDC', 'Solana', 'SPL', '32～44 個字'],
  ];
  const draft = () => (club.payDraft ||= JSON.parse(JSON.stringify(club.pay)));
  const at = (obj, path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
  const setAt = (obj, path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((o, k) => (o[k] ||= {}), obj)[last] = v; };
  const paySw = (path, label) => `<button class="switch" type="button" role="switch" aria-checked="${!!at(draft(), path)}" data-pay-sw="${path}" aria-label="${esc(label)}"></button>`;
  // 一張收款碼：預覽、放一張、拿掉
  function payPic(path, label) {
    const file = at(draft(), path);
    return `<div class="paypic">
      ${file ? `<img class="paypic__img" src="/api/pay/qr/${esc(file)}" alt="${esc(label)}">` : '<span class="paypic__none">還沒放</span>'}
      <label class="btn btn--ghost btn--sm">${file ? '換一張' : '放收款碼'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-pay-pic="${path}"></label>
      ${file ? `<button class="btn btn--ghost btn--sm" type="button" data-pay-drop="${path}">拿掉</button>` : ''}
    </div>`;
  }
  const rateRow = (path, curPath, fixed) => `<label class="sfield"><span>匯率<i>1 ${esc(cur().code)} 等於多少</i></span>
      <div class="payrate"><input class="input" data-pay-rate="${path}" inputmode="decimal" value="${esc(rateText(at(draft(), path)))}">${fixed ? `<span>${esc(fixed)}</span>` : `<input class="input payrate__cur" data-pay-cur="${curPath}" maxlength="3" value="${esc(at(draft(), curPath))}" aria-label="收款的貨幣代碼">`}</div></label>`;
  function clubPay() {
    if (!club.pay) return `<section class="box"><h2>收款方式</h2>${clubLoading}</section>`;
    const P = draft(), dirty = JSON.stringify(P) !== JSON.stringify(club.pay);
    return `<section class="box"><h2>收款方式</h2>
        <p class="lead">觀眾付款時能選的方式。三種都是你自己的收款帳戶，錢直接進你的帳戶，網站不經手，也不保管任何密碼或私鑰。現在都是人工確認收款（在「訂單」頁按確認）；自動對帳的位置留好了，之後申請好再接。每一種有自己的貨幣與固定匯率，不會自動跟著匯率變，匯率變很多時自己來改。</p>
        <div class="sform__grid club-rules__grid"><label class="sfield"><span>付款期限<i>分鐘</i></span><input class="input" data-pay-int="expireMin" inputmode="numeric" value="${P.expireMin}"></label></div>
        <p class="club__text club__text--dim">開單之後這段時間內要付款；超過了是「逾時」，但錢如果其實有到，照樣可以確認。</p>
      </section>
      <section class="box paybox"><div class="paybox__head"><h2>1. 微信／支付寶收款碼</h2>${paySw('qr.on', '打開微信／支付寶收款碼')}</div>
        <p class="lead">放你的微信、支付寶收款碼（可以只開一種）。觀眾掃碼付款時，請他在備註寫訂單號。自動確認：Stripe『國際金流公司，可以收微信支付與支付寶』，還沒申請，先不接。</p>
        <div class="sform__grid club-rules__grid">${rateRow('qr.rate', 'qr.currency')}
          <div class="toggle"><div>辨識尾數<small>金額多 0.01～0.49，看入帳金額就知道是哪一張</small></div>${paySw('qr.tail', '微信／支付寶的辨識尾數')}</div></div>
        <div class="payrows">
          <div class="payrow"><div class="payrow__name">微信支付${paySw('qr.wechat.on', '打開微信支付')}</div>${payPic('qr.wechat.img', '微信收款碼')}</div>
          <div class="payrow"><div class="payrow__name">支付寶${paySw('qr.alipay.on', '打開支付寶')}</div>${payPic('qr.alipay.img', '支付寶收款碼')}</div>
        </div>
        <label class="sfield"><span>給付款的人看的說明<i>選填</i></span><textarea class="area" data-pay-text="qr.note" maxlength="300" rows="2" placeholder="例如：付款時請在備註寫訂單號">${esc(P.qr.note)}</textarea></label>
      </section>
      <section class="box paybox"><div class="paybox__head"><h2>2. 代收商家二維碼</h2>${paySw('agent.on', '打開代收商家')}</div>
        <p class="lead">代收商家給你的二維碼。自動確認：代收商家的自動通知，還沒接。</p>
        <div class="sform__grid club-rules__grid">
          <label class="sfield"><span>名稱<i>觀眾看得到</i></span><input class="input" data-pay-str="agent.name" maxlength="20" value="${esc(P.agent.name)}"></label>
          ${rateRow('agent.rate', 'agent.currency')}
          <div class="toggle"><div>辨識尾數<small>金額多 0.01～0.49</small></div>${paySw('agent.tail', '代收商家的辨識尾數')}</div></div>
        <div class="payrows"><div class="payrow"><div class="payrow__name">二維碼</div>${payPic('agent.img', '代收商家的二維碼')}</div></div>
        <label class="sfield"><span>給付款的人看的說明<i>選填</i></span><textarea class="area" data-pay-text="agent.note" maxlength="300" rows="2">${esc(P.agent.note)}</textarea></label>
      </section>
      <section class="box paybox"><div class="paybox__head"><h2>3. USDT／USDC 帳戶收款</h2>${paySw('crypto.on', '打開 USDT／USDC')}</div>
        <p class="lead">每條鏈填一個你自己錢包的收款地址（可以附那個地址的二維碼圖）。觀眾轉帳之後填交易序號（TxID），你到區塊鏈瀏覽器核對：是官方的 USDT／USDC、收款人是你的地址、金額對。TRON 只收 USDT。自動查區塊鏈：還沒接。</p>
        <div class="sform__grid club-rules__grid">${rateRow('crypto.rate', null, 'USDT／USDC')}
          <div class="toggle"><div>辨識尾數<small>金額多 0.0001～0.0099（建議打開：轉帳沒有備註）</small></div>${paySw('crypto.tail', '穩定幣的辨識尾數')}</div></div>
        <div class="payrows">${CHAIN_LIST.map(([id, token, chain, std, hint]) => `<div class="payrow">
            <div class="payrow__name">${token}（${chain} · ${std}）${paySw(`crypto.chains.${id}.on`, `打開 ${token}（${chain}）`)}</div>
            <input class="input payrow__addr" data-pay-str="crypto.chains.${id}.address" maxlength="64" value="${esc(P.crypto.chains[id].address)}" placeholder="收款地址（${hint}）" aria-label="${token}（${chain}）的收款地址" autocomplete="off" spellcheck="false">
            ${payPic(`crypto.chains.${id}.img`, `${token}（${chain}）收款地址的二維碼`)}</div>`).join('')}</div>
        <label class="sfield"><span>給付款的人看的說明<i>選填</i></span><textarea class="area" data-pay-text="crypto.note" maxlength="300" rows="2">${esc(P.crypto.note)}</textarea></label>
      </section>
      <section class="box"><p class="sheet__err" id="pay-err" role="alert" hidden></p>
        <div class="sform__acts"><button class="btn btn--primary btn--sm${armed2('pay-save:x')}" type="button" data-club="pay-save:x"${dirty ? '' : ' disabled'}>儲存收款方式</button>
          ${dirty ? '<button class="btn btn--ghost btn--sm" type="button" data-club="pay-undo:x">放棄修改</button><span class="club__text club__text--dim">有還沒存的修改</span>' : '<span class="club__text club__text--dim">都存好了</span>'}</div></section>`;
  }
  // 放一張收款碼：馬上傳上去，草稿記著新的檔名（按「儲存」之後才算數；舊的那一張在儲存之後由後台刪掉）
  async function payPicUp(input) {
    const file = input.files && input.files[0], path = input.dataset.payPic;
    input.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast('只收 PNG、JPEG、WebP 圖片。'); return; }
    if (file.size > 2 * 1024 * 1024) { toast('圖片太大了，最多 2 MB。'); return; }
    let r, out = {};
    try { r = await fetch('/api/admin/club/pay/pic', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file }); out = await r.json().catch(() => ({})); }
    catch (e) { toast('傳不上去，請檢查網路。'); return; }
    if (!r.ok) { toast(out.error || '傳不上去，請再試一次。'); return; }
    setAt(draft(), path, out.file);
    toast('收款碼放上去了，按「儲存收款方式」才會生效');
    refresh();
  }
  async function paySave(btn) {
    const P = draft(), err = $('#pay-err');
    const show = (msg) => { if (err) morph(() => { err.textContent = msg; err.hidden = false; }); };
    clubConfirm('pay-save:x', btn, async () => {
      btn.disabled = true;
      try {
        club.pay = (await api('PUT', '/club/pay', { pay: P })).pay;
        club.payDraft = null;
        toast('收款方式已儲存，付款視窗馬上換上');
        refresh();
      } catch (e) { btn.disabled = false; show(e.message); }
    }, '再按一次，儲存收款方式');
  }

  /* ---------- 全站規則：計價貨幣、抽成、價錢範圍、打賞、忠誠等級 ---------- */
  function clubRules() {
    const R = club.rules;
    if (!R) return `<section class="box"><h2>全站規則</h2>${clubLoading}</section>`;
    const P = R.plans, Lr = R.loyalty, C = R.currency, V = R.videos, T = R.tips;
    return `<section class="box"><h2>全站規則</h2><p class="lead">改了之後只影響之後：之前的收入照當時的抽成算；每位觀眾的等級先照舊的規則記下來，沒有人會掉級。價錢都填${esc(C.name)}（元）。</p>
      <form class="sform" id="rules-form" novalidate>
        <div class="sform__grid club-rules__grid">
          <label class="sfield"><span>計價貨幣<i>代碼</i></span><input class="input" name="curCode" maxlength="3" value="${esc(C.code)}"></label>
          <label class="sfield"><span>寫在金額前面<i>符號</i></span><input class="input" name="curSymbol" maxlength="6" value="${esc(C.symbol)}"></label>
          <label class="sfield"><span>貨幣的名稱</span><input class="input" name="curName" maxlength="10" value="${esc(C.name)}"></label>
          <label class="sfield"><span>抽成<i>%</i></span><input class="input" name="rate" inputmode="decimal" value="${R.commissionBp / 100}"></label>
          <label class="sfield"><span>每位創作者最多<i>個販售中的方案</i></span><input class="input" name="max" inputmode="numeric" value="${P.max}"></label>
          <label class="sfield"><span>30 天最低<i>元</i></span><input class="input" name="minMonth" inputmode="decimal" value="${yuan(P.minMonth)}"></label>
          <label class="sfield"><span>30 天最高<i>元</i></span><input class="input" name="maxMonth" inputmode="decimal" value="${yuan(P.maxMonth)}"></label>
          <label class="sfield"><span>365 天最多打<i>折</i></span><input class="input" name="yearOff" inputmode="decimal" value="${P.maxYearOff / 10}"></label>
          <label class="sfield"><span>單片解鎖最低<i>元</i></span><input class="input" name="minPrice" inputmode="decimal" value="${yuan(V.minPrice)}"></label>
          <label class="sfield"><span>單片解鎖最高<i>元</i></span><input class="input" name="maxPrice" inputmode="decimal" value="${yuan(V.maxPrice)}"></label>
          <label class="sfield"><span>打賞最低<i>元</i></span><input class="input" name="tipMin" inputmode="decimal" value="${yuan(T.min)}"></label>
          <label class="sfield"><span>打賞最高<i>元</i></span><input class="input" name="tipMax" inputmode="decimal" value="${yuan(T.max)}"></label>
          <label class="sfield"><span>打賞的快速選項<i>元，用逗號分開</i></span><input class="input" name="tipPresets" value="${esc(T.presets.map(yuan).join(', '))}"></label>
          <label class="sfield"><span>訂閱一個月算<i>分</i></span><input class="input" name="monthPoints" inputmode="numeric" value="${Lr.monthPoints}"></label>
          <label class="sfield"><span>創作者可以調低到<i>%</i></span><input class="input" name="lo" inputmode="numeric" value="${Lr.adjust[0]}"></label>
          <label class="sfield"><span>可以調高到<i>%</i></span><input class="input" name="hi" inputmode="numeric" value="${Lr.adjust[1]}"></label>
        </div>
        <p class="club__text club__text--dim">忠誠分數 = 花的錢（每 ${esc(money(1))} 得 1 分）+ 訂閱的月數 × 每月分數。改了計價貨幣，已經存的價錢數字不會跟著換算（例如 3.00 美元改成人民幣會變成 3.00 元），開站之前定好就不要再改。</p>
        <div class="sfield"><span>每一級的升級分數<i>分，一級比一級高</i></span>
          <div class="club-levels">${Lr.levels.map((n, i) => `<label><span>第 ${i + 1} 級</span><input class="input" name="lv${i}" inputmode="numeric" value="${n}"></label>`).join('')}</div></div>
        <p class="sheet__err" data-err role="alert" hidden></p>
        <div class="sform__acts"><button class="btn btn--primary btn--sm" type="submit">儲存全站規則</button></div>
      </form>
    </section>
    ${salesRulesHtml(R)}
    ${pageRulesHtml(R.page)}`;
  }
  // 全站規則裡「收費方式的範圍」那一組（業主版-FR-026，規格第 7.3、8 節）：自己一張表單、自己存（不會動到上面那一張）。
  // 畫面填元（個數照填），送後台是整數的分；整組 sales 一起送（後台存規則只合併第一層，只送一半會把另一半洗掉）
  function salesRulesHtml(R) {
    const L = R.sales.life, K = R.sales.custom;
    return `<section class="box"><h2>收費方式的範圍</h2><p class="lead">創作者定門檻費、報客製影片的價錢時，要在這裡的範圍內。價錢填${esc(R.currency.name)}（元）。改了只影響之後：已經存好的門檻費、已經報出去的價錢不變，之後存方案、報價時才照新的範圍。</p>
      <form class="sform" id="sales-rules-form" novalidate>
        <div class="sform__grid club-rules__grid">
          <label class="sfield"><span>門檻費最低<i>元</i></span><input class="input" name="lifeMin" inputmode="decimal" value="${yuan(L.min)}"></label>
          <label class="sfield"><span>門檻費最高<i>元</i></span><input class="input" name="lifeMax" inputmode="decimal" value="${yuan(L.max)}"></label>
          <label class="sfield"><span>客製影片報價最低<i>元</i></span><input class="input" name="customMin" inputmode="decimal" value="${yuan(K.min)}"></label>
          <label class="sfield"><span>客製影片報價最高<i>元</i></span><input class="input" name="customMax" inputmode="decimal" value="${yuan(K.max)}"></label>
          <label class="sfield"><span>進行中的請求最多<i>個</i></span><input class="input" name="open" inputmode="numeric" value="${K.open}"></label>
        </div>
        <p class="club__text club__text--dim">進行中的請求：一位粉絲對同一位創作者，同時最多有幾個「等回覆、已報價、製作中」的客製請求（1～20 個）；滿了就不能再送新的需求。</p>
        <p class="sheet__err" data-err role="alert" hidden></p>
        <div class="sform__acts"><button class="btn btn--ghost btn--sm" type="submit">儲存收費方式的範圍</button></div>
      </form>
    </section>`;
  }
  async function saveSalesRules(form) {
    const f = form.elements, err = $('[data-err]', form);
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const c = (k) => centsOf(f[k].value);
    const bad = ['lifeMin', 'lifeMax', 'customMin', 'customMax'].find((k) => c(k) == null || c(k) <= 0);
    if (bad) { show('這一格要填正的金額，最多兩位小數。', f[bad]); return; }
    if (c('lifeMax') < c('lifeMin')) { show('門檻費最高不能比最低低。', f.lifeMax); return; }
    if (c('customMax') < c('customMin')) { show('客製影片報價最高不能比最低低。', f.customMax); return; }
    const open = Number(String(f.open.value).trim());
    if (!Number.isInteger(open) || open < 1 || open > 20) { show('進行中的請求要填 1～20 的整數。', f.open); return; }
    const sales = { life: { min: c('lifeMin'), max: c('lifeMax') }, custom: { min: c('customMin'), max: c('customMax'), open } };
    try {
      const out = (await api('PUT', '/club/rules', { rules: { sales } })).rules;
      club.rules = out;
      // 後台把不合理的數字換回預設值（例如超過它收的上限）：照實說，畫面換上真正存進去的
      toast(JSON.stringify(out.sales) === JSON.stringify(sales) ? '收費方式的範圍已儲存' : '已儲存；有幾格的數字不合理，換回了預設值（畫面上是真正存進去的）');
      refresh();
    } catch (e) { show(e.message, e.field && f[e.field] ? f[e.field] : null); }
  }
  // 全站規則裡「版面」那一組（業主版-FR-013 查核點 6）：自己一張表單、自己存，不會動到上面那一張的抽成與等級
  function pageRulesHtml(G) {
    const sw = (key, name, note) => `<div class="toggle"><div>${name}<small>${note}</small></div><button class="switch" type="button" role="switch" aria-checked="${G[key] !== false}" data-page-rule="${key}" aria-label="${name}"></button></div>`;
    return `<section class="box"><h2>版面</h2><p class="lead">創作者自己排的頁面可以做到什麼程度。數字與兩個開關改了之後，都要按下面的「儲存版面的規則」才生效。開關關掉並儲存之後：觀眾看到的頁面就沒有站外連結、變回網站原本的顏色；創作者存的內容留著，再打開並儲存就回來。數字只影響之後：已經放上去的圖片與區塊不會被刪。</p>
      <form class="sform" id="page-rules-form" novalidate>
        <div class="sform__grid club-rules__grid">
          <label class="sfield"><span>一頁最多<i>個區塊</i></span><input class="input" name="maxBlocks" inputmode="numeric" value="${G.maxBlocks}"></label>
          <label class="sfield"><span>頭像最大<i>KB</i></span><input class="input" name="avatarKb" inputmode="numeric" value="${G.avatarKb}"></label>
          <label class="sfield"><span>封面最大<i>KB</i></span><input class="input" name="coverKb" inputmode="numeric" value="${G.coverKb}"></label>
          <label class="sfield"><span>圖片最大<i>KB</i></span><input class="input" name="picKb" inputmode="numeric" value="${G.picKb}"></label>
        </div>
        <div class="toggles">
          ${sw('links', '可以放站外連結', '頁首的連結、按鈕、圖片與文字裡的連結')}
          ${sw('colors', '可以自訂顏色', '整頁的三個顏色與區塊的底色')}
        </div>
        <p class="sheet__err" data-err role="alert" hidden></p>
        <div class="sform__acts"><button class="btn btn--ghost btn--sm" type="submit">儲存版面的規則</button></div>
      </form>
    </section>`;
  }
  async function savePageRules(form) {
    const f = form.elements, err = $('[data-err]', form);
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const n = (k) => Number(String(f[k].value).trim().replace(/,/g, ''));
    const bad = ['maxBlocks', 'avatarKb', 'coverKb', 'picKb'].find((k) => !Number.isInteger(n(k)) || n(k) <= 0);
    if (bad) { show('這一格要填正的整數。', f[bad]); return; }
    const on = (k) => $(`[data-page-rule="${k}"]`, form).getAttribute('aria-checked') === 'true';
    const page = { maxBlocks: n('maxBlocks'), avatarKb: n('avatarKb'), coverKb: n('coverKb'), picKb: n('picKb'), links: on('links'), colors: on('colors') };
    try {
      const out = (await api('PUT', '/club/rules', { rules: { page } })).rules;
      club.rules = out;
      // 後台把不合理的數字換回預設值（區塊 4～200、圖片 64～10240 KB）：照實說，畫面換上真正存進去的
      toast(JSON.stringify(out.page) === JSON.stringify(page) ? '版面的規則已儲存' : '已儲存；有幾格的數字不合理，換回了預設值（畫面上是真正存進去的）');
      refresh();
    } catch (e) { show(e.message); }
  }
  async function saveRules(form) {
    const f = form.elements, err = $('[data-err]', form), R = club.rules;
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const n = (k) => Number(String(f[k].value).trim().replace(/,/g, ''));
    const ints = ['max', 'monthPoints', 'lo', 'hi', ...R.loyalty.levels.map((_, i) => 'lv' + i)];
    const bad = ints.find((k) => !Number.isInteger(n(k)) || n(k) < 0) || ['rate', 'yearOff'].find((k) => !Number.isFinite(n(k)) || n(k) < 0);
    if (bad) { show('這一格要填數字。', f[bad]); return; }
    const moneyBad = ['minMonth', 'maxMonth', 'minPrice', 'maxPrice', 'tipMin', 'tipMax'].find((k) => centsOf(f[k].value) == null || centsOf(f[k].value) <= 0);
    if (moneyBad) { show('這一格要填正的金額，最多兩位小數。', f[moneyBad]); return; }
    const presets = String(f.tipPresets.value).split(/[,，、\s]+/).filter(Boolean).map(centsOf);
    if (!presets.length || presets.some((c) => c == null || c <= 0)) { show('快速選項要填金額，用逗號分開，例如 1, 5, 10, 50。', f.tipPresets); return; }
    const code = String(f.curCode.value).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) { show('貨幣代碼要是 3 個英文字母，例如 USD、CNY。', f.curCode); return; }
    const rules = {
      commissionBp: Math.round(n('rate') * 100),
      plans: { max: n('max'), minMonth: centsOf(f.minMonth.value), maxMonth: centsOf(f.maxMonth.value), maxYearOff: Math.round(n('yearOff') * 10) },
      loyalty: { monthPoints: n('monthPoints'), adjust: [n('lo'), n('hi')], levels: R.loyalty.levels.map((_, i) => n('lv' + i)) },
      currency: { code, symbol: String(f.curSymbol.value).trim(), name: String(f.curName.value).trim() },
      videos: { minPrice: centsOf(f.minPrice.value), maxPrice: centsOf(f.maxPrice.value) },
      tips: { min: centsOf(f.tipMin.value), max: centsOf(f.tipMax.value), presets },
    };
    try {
      const out = (await api('PUT', '/club/rules', { rules })).rules;
      club.rules = out;
      S.currency = out.currency;   // 管理端其他地方寫金額跟著換
      // 後台把不合理的數字換回預設值：照實說，畫面換上真正存進去的
      // 只比這張表單送出的幾組：後台回傳的規則還有「版面」一組（業主版-FR-013），那一組不是這裡存的
      const keys = ['plans', 'loyalty', 'commissionBp', 'currency', 'videos', 'tips'];
      const pick = (x) => JSON.stringify(Object.fromEntries(keys.map((k) => [k, k === 'loyalty' ? { monthPoints: x.loyalty.monthPoints, levels: x.loyalty.levels, adjust: x.loyalty.adjust } : x[k]])));
      toast(pick(out) === pick(rules) ? '全站規則已儲存，沒有人會掉級' : '已儲存；有幾格的數字不合理，換回了預設值（畫面上是真正存進去的）');
      refresh();
    } catch (e) { show(e.message); }
  }

  /* ---------- 按兩次才做（停權、確認收款、儲存收款方式）----------
     記的是「哪一個動作」，不是哪一顆按鈕：兩次之間清單重畫過（按鈕換成新的一顆），第二下照樣算。
     管理端其他地方的 confirmTwice 記的是按鈕，這一頁的清單會在背景重讀，所以另外寫 */
  let clubArm = null;   // { key, timer }
  const unarm = () => $$('.danger-confirm').forEach((b) => b.classList.remove('danger-confirm'));
  function clubConfirm(key, btn, run, ask) {
    if (clubArm && clubArm.key === key) { clearTimeout(clubArm.timer); clubArm = null; unarm(); run(); return; }
    if (clubArm) clearTimeout(clubArm.timer);
    unarm();
    btn.classList.add('danger-confirm');
    toast(ask);
    clubArm = { key, timer: setTimeout(() => { clubArm = null; unarm(); }, 3000) };
  }
  const armed2 = (key) => (clubArm && clubArm.key === key ? ' danger-confirm' : '');   // 重畫時，等著第二下的那顆照樣是紅的

  /* ---------- 社群（業主版-FR-018） ----------
     開關：留言、心情反應、GIF、直播飄 emoji。關掉的那一樣，網站上的按鈕跟著不見；已經有的留言照樣看得到（只是不能再留）。
     GIF 從哪裡找：站內 GIF 庫（免費，業主自己放）一定有；KLIPY（目前免費，要申請金鑰）打開就優先用它；GIPHY 是備案（正式使用要付費）。
     金鑰只存在後台：網站的瀏覽器問我們的後台，後台再去問 KLIPY、GIPHY。
     站內 GIF 庫：放 GIF、改關鍵字、拿掉。最近的留言：全站最新的在前，可以刪（要按兩次）。 */
  const soc = { data: null, draft: null, loading: false };
  const SOC_SW = [
    ['comments', '留言', '貼文與影片下面的留言、回覆、置頂、創作者的愛心'],
    ['reactions', '心情反應', '貼文、留言、直播聊天室的每一則都可以按表情（一則最多 3 種）'],
    ['gif', 'GIF', '留言與直播聊天室可以放 GIF'],
    ['bursts', '直播飄 emoji', '看直播的人按一下，播放區右下角往上飄一個表情，大家都看得到'],
  ];
  const RATINGS = [['g', '普遍級（最乾淨）'], ['pg', '保護級'], ['pg-13', '輔導級（建議）'], ['r', '限制級']];
  async function socLoad(force) {
    if (soc.loading || (soc.data && !force)) return;
    soc.loading = true;
    try { soc.data = await api('GET', '/social'); } catch (e) { toast(e.message); }
    soc.loading = false;
    if (ui.view === 'social') refresh();
  }
  const socDraft = () => soc.draft || (soc.draft = JSON.parse(JSON.stringify(soc.data.settings)));
  const socDirty = () => !!soc.data && JSON.stringify(socDraft()) !== JSON.stringify(soc.data.settings);
  const socSw = (path, label) => `<button class="switch" type="button" role="switch" aria-checked="${!!at(socDraft(), path)}" data-soc-sw="${path}" aria-label="${esc(label)}"></button>`;
  // 一則留言在哪裡：貼文（哪位創作者的）或影片（片名）
  function socWhere(c) {
    const [kind, id] = String(c.on || '').split(':');
    if (kind === 'video') { const v = byId(id); return `影片「${esc(v ? nameOf(v) : '已經不在的影片')}」`; }
    const who = creatorName(c.creatorId);
    return who ? `${esc(who)} 的貼文` : '貼文';
  }
  const socCm = (c) => `<div class="member soccm" data-soccm="${c.id}" style="view-transition-name:sc-${c.id};view-transition-class:row">
      <span class="avatar">${esc((c.author || '?').slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(c.author || '（已刪除的會員）')}${c.parent ? '<span class="soccm__tag">回覆</span>' : ''}</div>
        <div class="row__meta">${socWhere(c)} · ${when(c.at)}</div>
        ${c.body ? `<p class="club__text">${c.replyTo ? `@${esc(c.replyTo)} ` : ''}${esc(c.body)}</p>` : ''}
        ${c.gif ? `<p class="club__text club__text--dim">GIF：${esc(c.gif.title || c.gif.from)}</p>` : ''}</div>
      <div class="member__acts"><button class="btn btn--ghost btn--sm${armed2('soc-cm:' + c.id)}" type="button" data-soc="cm-del:${c.id}">刪除</button></div>
    </div>`;
  function renderSocial() {
    const head = '<div class="head"><h1>社群</h1><span class="note">留言、心情反應、GIF、直播飄 emoji</span></div>';
    if (!soc.data) { setTimeout(() => socLoad(), 0); return `${head}<div class="cards"><section class="box"><h2>社群</h2>${clubLoading}</section></div>`; }
    const D = socDraft(), dirty = socDirty();
    const lib = soc.data.library.items || [], cms = soc.data.comments.items || [];
    return `${head}
      <div class="cards">
        <section class="box"><h2>開關</h2>
          <p class="lead">關掉的那一樣，網站上的按鈕跟著不見；已經有的留言照樣看得到（只是不能再留）。按「儲存社群的設定」才生效。</p>
          ${SOC_SW.map(([k, n, d]) => `<div class="toggle"><div>${n}<small>${d}</small></div>${socSw(k, n)}</div>`).join('')}
        </section>
        <section class="box"><h2>GIF 從哪裡找</h2>
          <p class="lead">GIF 面板的「熱門」與搜尋從哪裡來。兩家都沒開，就只用下面的站內 GIF 庫。金鑰只存在後台，看網站的人拿不到。</p>
          <div class="sform__grid club-rules__grid"><label class="sfield"><span>分級<i>外部的 GIF 照這個過濾</i></span>
            <select class="input" data-soc-rating aria-label="GIF 的分級">${RATINGS.map(([k, n]) => `<option value="${k}"${D.rating === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
          <div class="payrows">
            <div class="payrow"><div class="payrow__name">KLIPY（免費，優先）${socSw('klipy.on', '打開 KLIPY')}</div>
              <input class="input payrow__addr" data-soc-key="klipy.key" value="${esc(D.klipy.key)}" placeholder="KLIPY 給你的金鑰" aria-label="KLIPY 的金鑰" autocomplete="off" spellcheck="false"></div>
            <div class="payrow"><div class="payrow__name">GIPHY（備案，要付費）${socSw('giphy.on', '打開 GIPHY')}</div>
              <input class="input payrow__addr" data-soc-key="giphy.key" value="${esc(D.giphy.key)}" placeholder="GIPHY 給你的金鑰" aria-label="GIPHY 的金鑰" autocomplete="off" spellcheck="false"></div>
          </div>
          <p class="club__text club__text--dim">KLIPY 的金鑰到它的開發者網站申請；用了 KLIPY 或 GIPHY，GIF 面板下面會寫「GIF 由 KLIPY（或 GIPHY）提供」（他們的規定，網站已經寫好）。兩家都開著時用 KLIPY。</p>
          <p class="sheet__err" id="soc-err" role="alert" hidden></p>
          <div class="sform__acts"><button class="btn btn--primary btn--sm" type="button" data-soc="save:x"${dirty ? '' : ' disabled'}>儲存社群的設定</button>
            ${dirty ? '<button class="btn btn--ghost btn--sm" type="button" data-soc="undo:x">放棄修改</button><span class="club__text club__text--dim">有還沒存的修改</span>' : '<span class="club__text club__text--dim">都存好了</span>'}</div>
        </section>
        <section class="box"><div class="box__head"><div><h2>站內 GIF 庫</h2><p class="lead">你自己放的 GIF（免費）。關鍵字用空白分開，GIF 面板搜尋時照這個找；「熱門」照用過的次數排。每張最多 3 MB，GIF 或 WebP。</p></div>
            <label class="btn btn--ghost btn--sm">${ic('upload')}放 GIF<input type="file" accept="image/gif,image/webp" multiple hidden data-soc-file></label></div>
          ${lib.length ? `<div class="socgifs">${lib.map((g) => `<div class="socgif" data-socgif="${g.id}" style="view-transition-name:sg-${g.id}">
              <img src="${esc(g.src)}" alt="" loading="lazy" decoding="async" style="aspect-ratio:${g.w || 1}/${g.h || 1}">
              <input class="input" data-soc-tags="${g.id}" value="${esc(g.title || '')}" placeholder="關鍵字" aria-label="這張 GIF 的關鍵字" maxlength="120">
              <button class="btn btn--ghost btn--sm${armed2('soc-gif:' + g.id)}" type="button" data-soc="gif-del:${g.id}">拿掉</button></div>`).join('')}</div>`
            : '<div class="empty" style="padding:16px 0">還沒有 GIF。按「放 GIF」選幾張，觀眾的 GIF 面板就有東西可以選。</div>'}
        </section>
        <section class="box"><h2>最近的留言</h2><p class="lead">全站最新的在前。看到不妥的可以直接刪（要按兩次）；刪掉的只是不再顯示，有人回覆的會留著「這則留言已經刪除」。</p>
          ${cms.length ? `<div class="soccms">${cms.map(socCm).join('')}</div>${soc.data.comments.next ? '<button class="btn btn--ghost btn--sm soccms__more" type="button" data-soc="cm-more:x">看更早的</button>' : ''}` : '<div class="empty" style="padding:16px 0">還沒有留言。</div>'}
        </section>
      </div>`;
  }
  // 放 GIF：一張一張傳（內容是檔案本身），傳好了就出現在庫裡
  async function socUpload(input) {
    const files = [...(input.files || [])];
    input.value = '';
    let n = 0;
    for (const file of files) {
      if (!['image/gif', 'image/webp'].includes(file.type)) { toast(`「${file.name}」不是 GIF 或 WebP`); continue; }
      if (file.size > 3 * 1024 * 1024) { toast(`「${file.name}」太大了，最多 3 MB`); continue; }
      const tags = file.name.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ').slice(0, 60);
      let r, out = {};
      try { r = await fetch('/api/admin/social/gif?tags=' + encodeURIComponent(tags), { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file }); out = await r.json().catch(() => ({})); }
      catch (e) { toast('傳不上去，請檢查網路。'); break; }
      if (!r.ok) { toast(out.error || '傳不上去，請再試一次。'); continue; }
      soc.data.library.items = [out.gif, ...soc.data.library.items];
      n += 1;
    }
    if (n) { toast(`放好 ${n} 張，關鍵字是檔名，可以直接改`); refresh(); }
  }
  async function socAct(act, id, btn) {
    if (act === 'save') {
      const err = $('#soc-err');
      btn.disabled = true;
      try {
        soc.data.settings = (await api('PUT', '/social', { settings: socDraft() })).settings;
        soc.draft = null;
        toast('社群的設定存好了，網站重新整理之後就換上');
        refresh();
      } catch (e) { btn.disabled = false; if (err) morph(() => { err.textContent = e.message; err.hidden = false; }); }
      return;
    }
    if (act === 'undo') { soc.draft = null; refresh(); return; }
    if (act === 'gif-del') {
      clubConfirm('soc-gif:' + id, btn, async () => {
        try { await api('DELETE', '/social/gif/' + id); soc.data.library.items = soc.data.library.items.filter((g) => g.id !== id); toast('拿掉了'); refresh(); } catch (e) { toast(e.message); }
      }, '再按一次，拿掉這張 GIF');
      return;
    }
    if (act === 'cm-del') {
      clubConfirm('soc-cm:' + id, btn, async () => {
        try { await api('DELETE', '/social/comments/' + id); soc.data.comments.items = soc.data.comments.items.filter((c) => c.id !== id); toast('留言刪掉了'); refresh(); } catch (e) { toast(e.message); }
      }, '再按一次，刪掉這則留言');
      return;
    }
    if (act === 'cm-more') {
      btn.disabled = true;
      try {
        const r = await api('GET', '/social/comments?offset=' + encodeURIComponent(soc.data.comments.next));
        soc.data.comments = { items: [...soc.data.comments.items, ...r.items], next: r.next };
        refresh();
      } catch (e) { btn.disabled = false; toast(e.message); }
    }
  }
  document.addEventListener('click', (e) => {
    if (ui.view !== 'social' || !soc.data) return;
    const sw = e.target.closest('[data-soc-sw]');
    if (sw) { setAt(socDraft(), sw.dataset.socSw, sw.getAttribute('aria-checked') !== 'true'); refresh(); return; }
    const b = e.target.closest('[data-soc]');
    if (!b || !b.closest('#view')) return;
    const v = b.dataset.soc, cut = v.indexOf(':');
    socAct(v.slice(0, cut), v.slice(cut + 1), b);
  });
  // 金鑰、分級：改的是草稿，只換「儲存」能不能按（正在打字，不整頁重畫）
  const socSaveBtn = () => { const b = $('[data-soc="save:x"]'); if (b) b.disabled = !socDirty(); };
  document.addEventListener('input', (e) => {
    const k = e.target.dataset && e.target.dataset.socKey;
    if (k && soc.data) { setAt(socDraft(), k, e.target.value.trim()); socSaveBtn(); }
  });
  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (!t.dataset || !soc.data) return;
    if (t.dataset.socRating !== undefined) { socDraft().rating = t.value; refresh(); return; }
    if (t.dataset.socFile !== undefined) { socUpload(t); return; }
    // 改 GIF 的關鍵字：離開欄位就存
    const gid = t.dataset.socTags;
    if (gid) {
      try { await api('PATCH', '/social/gif/' + gid, { tags: t.value }); const g = soc.data.library.items.find((x) => x.id === gid); if (g) g.title = t.value.trim(); toast('關鍵字存好了'); } catch (err) { toast(err.message); }
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-soc-tags]')) e.target.blur(); });

  /* ---------- 會員制度頁的點擊、切換、送出 ---------- */
  function clubFold(sel, id) {
    const want = club.open === id ? null : id;
    club.open = want;
    const key = { '[data-app-fold]': 'appFold', '[data-cr-fold]': 'crFold', '[data-or-fold]': 'orFold' }[sel];
    const raw = sel === '[data-or-fold]' && want ? want.slice(3) : want;
    $$(sel).forEach((f) => { const on = f.dataset[key] === raw; f.classList.toggle('is-closed', !on); f.firstElementChild.inert = !on; });
    const inp = want && $(sel === '[data-app-fold]' ? `[data-reject-note="${want}"]` : sel === '[data-or-fold]' ? `[data-or-note="${raw}"]` : `[data-rate="${want}"]`);
    if (inp) inp.focus({ preventScroll: true });
    // 訂單那一段：「退回」或「標成已退款」（業主版-FR-026；同一列只會有其中一顆，兩個前綴一樣長）
    if (sel === '[data-or-fold]') $$('[data-club^="ord-reject-open:"], [data-club^="ord-refund-open:"]').forEach((b) => b.setAttribute('aria-expanded', String('or:' + b.dataset.club.slice(16) === club.open)));
    syncPageFolds();   // 「版面」那一段如果開著，收起來（一次只開一段）
  }
  // 創作者那一列的「版面」那一段（業主版-FR-013 查核點 2）。和「抽成」共用 club.open：抽成記創作者代號，版面記「pg:創作者代號」
  function syncPageFolds() {
    $$('[data-crpg-fold]').forEach((f) => {
      const on = club.open === 'pg:' + f.dataset.crpgFold, inner = f.firstElementChild;
      if (on !== f.classList.contains('is-closed')) return;   // 已經是對的樣子
      const c = on && club.creators && club.creators.items.find((x) => x.id === f.dataset.crpgFold);
      if (on) inner.innerHTML = c ? crPage(c) : '';
      // 收起來的那一段，裡面的圖片與說明不再有自己的過渡名字：不然收起來之後清單一重畫，它們會在框外面閃一下
      else $$('.crpic, [data-crpg-note], [data-crpg-named]', inner).forEach((el) => { el.style.viewTransitionName = 'none'; });
      f.classList.toggle('is-closed', !on);
      inner.inert = !on;
    });
    $$('[data-club^="page-open:"]').forEach((b) => b.setAttribute('aria-expanded', String(club.open === 'pg:' + b.dataset.club.slice(10))));
  }
  // 展開「版面」那一段。第一次展開：先向後台讀到這位創作者的版面與圖片才展開（按鈕先變成「處理中」的樣子），
  // 展開的時候內容已經在了，高度一次到位，不會先開一小段、讀到之後再跳一次。
  // 之前讀過：先用手上的展開，再重讀一次（創作者可能剛放了新的），不一樣才重畫
  let pageBusy = '';   // 正在替哪一位創作者讀（讀的時候再按同一顆不算）
  async function pageFold(id, btn) {
    const key = 'pg:' + id;
    const here = () => ui.view === 'club' && club.tab === 'creators';
    const show = () => {
      club.open = key;
      $$('[data-cr-fold]').forEach((f) => { f.classList.add('is-closed'); f.firstElementChild.inert = true; });   // 抽成那一段如果開著，收起來
      syncPageFolds();
    };
    if (club.open === key) { club.open = null; syncPageFolds(); return; }
    if (pageBusy === id) return;
    const had = club.pages[id] && !club.pages[id].error ? JSON.stringify(club.pages[id]) : '';
    if (had) show();
    else { pageBusy = id; if (btn) btn.classList.add('is-busy'); }
    let now;
    try { now = await api('GET', `/club/creators/${id}/page`); }
    catch (e) { now = had ? null : { error: e.message }; }
    if (!had) {
      pageBusy = '';
      if (btn) btn.classList.remove('is-busy');
      club.pages[id] = now;
      if (here()) show();
      return;
    }
    if (now && JSON.stringify(now) !== had) { club.pages[id] = now; if (here() && club.open === key) refresh(); }
  }
  // 拿掉創作者放的一張圖（按兩次才做）。id 是「創作者代號/圖片代號」
  function imgDrop(id, btn) {
    const [cid, iid] = id.split('/');
    const c = (club.creators && club.creators.items.find((x) => x.id === cid)) || {};
    const im = ((club.pages[cid] || {}).images || []).find((x) => x.id === iid) || {};
    const what = PIC_KIND[im.kind] || '圖片';
    clubConfirm('img-drop:' + id, btn, async () => {
      try {
        club.pages[cid] = await api('DELETE', `/club/creators/${cid}/page/images/${iid}`, {});
        toast(`已拿掉「${c.name || ''}」的${what}，網站上看不到了`);
      } catch (e) { toast(e.message); }
      if (ui.view === 'club' && club.tab === 'creators') refresh();
    }, `再按一次，拿掉這張${what}（不能復原）`);
  }
  // 鎖住／解鎖一位創作者的版面編輯、把他的版面退回預設（業主版-FR-013 查核點 6）。說明取自那一格；鎖住與退回要按兩次
  function pageTool(act, id, btn) {
    const c = (club.creators && club.creators.items.find((x) => x.id === id)) || {};
    const box = $(`[data-crpg-say="${id}"]`), note = box ? box.value.trim() : '';
    const run = async (send, done) => {
      try { club.pages[id] = await send(); delete club.say[id]; toast(done); } catch (e) { toast(e.message); }
      if (ui.view === 'club' && club.tab === 'creators') refresh();
    };
    if (act === 'page-unlock') { run(() => api('PUT', `/club/creators/${id}/page/lock`, { locked: false }), `已解鎖，「${c.name || ''}」可以再改版面了`); return; }
    if (act === 'page-lock') {
      clubConfirm('page-lock:' + id, btn, () => run(() => api('PUT', `/club/creators/${id}/page/lock`, { locked: true, note }), `已鎖住「${c.name || ''}」的版面編輯`), `再按一次，鎖住「${c.name || ''}」的版面編輯`);
      return;
    }
    if (!note) { if (box) box.focus({ preventScroll: true }); toast('退回預設版面要寫說明，創作者才知道為什麼'); return; }
    clubConfirm('page-reset:' + id, btn, () => run(() => api('POST', `/club/creators/${id}/page/reset`, { note }), `已把「${c.name || ''}」的版面退回預設`), `再按一次，把「${c.name || ''}」的版面退回預設（他排的版面與草稿會清掉）`);
  }
  // 訂單的確認收款與退回（業主版-FR-017）；客製影片的訂單標成已退款（業主版-FR-026）
  function orderAct(act, id, btn) {
    const o = [club.orders, todo.orders].flatMap((L) => (L ? L.items : [])).find((x) => x.id === id) || null;   // 「訂單」頁或「待辦」頁上的那一張
    if (act === 'ord-reject-open' || act === 'ord-refund-open') { clubFold('[data-or-fold]', 'or:' + id); return; }
    if (act === 'ord-confirm') {
      clubConfirm('ord-confirm:' + id, btn, async () => {
        btn.disabled = true;
        try {
          const out = await api('POST', `/club/orders/${id}/confirm`, {});
          const done = out.repeat ? '這張訂單已經生效過了' : o && o.kind === 'custom' ? `已確認收款：${o.title}，請求改成製作中` : `已確認收款：${o ? o.title : '訂單'}生效了`;
          // notice（業主版-FR-026）：同一個請求還有一張等確認的訂單（觀眾付了兩次），照後台的字接在後面；那一張在清單上也會寫
          toast(out.notice ? `${done}。${out.notice}` : done, out.notice ? readMs(done + out.notice) : undefined);
        } catch (e) { toast(e.message, readMs(e.message)); btn.disabled = false; }   // 不能生效（例如已經買過、客製請求已經婉拒）：照後台的字寫原因，請業主退回並退款
        await ordersAfter();
      }, o ? `再按一次，確認收到 ${payText(o)}` : '再按一次，確認收款');
      return;
    }
    // 標成已退款（業主版-FR-026）：只有請求製作中的客製影片訂單；原因必填（粉絲看得到），寫了才會變紅、按第二下才送出。
    // 送出之後那一列換成後台回的那一張：狀態形變成灰色的「已退款」，按鈕與原因那一段一起收掉
    if (act === 'ord-refund') {
      const box = $(`[data-or-note="${id}"]`), note = box ? box.value.trim() : '';
      if (!note) { if (box) box.focus(); toast('標成已退款要寫原因，粉絲看得到'); return; }
      clubConfirm('ord-refund:' + id, btn, async () => {
        btn.disabled = true;
        try {
          const out = await api('POST', `/club/orders/${id}/refund`, { note });
          club.open = null;
          for (const L of [club.orders, todo.orders]) if (L) L.items = L.items.map((x) => (x.id === id ? out.order : x));
          toast(`已標成已退款：這筆收入不算給創作者了，錢請在網站外退給${o ? ' ' + o.member.name : '粉絲'}`, 4000);
          refresh();
        } catch (e) {
          toast(e.message, readMs(e.message));
          btn.disabled = false;
          if (e.field === 'note' && box) box.focus();
          else if (e.status === 409 || e.status === 404) await ordersAfter();   // 已經交付或已經退款了：換上現在的樣子
        }
      }, '再按一次，標成已退款：請求結束、這筆收入不算給創作者，不能復原');
      return;
    }
    if (act === 'ord-reject') {
      const box = $(`[data-or-note="${id}"]`), note = box ? box.value.trim() : '';
      if (!note) { if (box) box.focus(); toast('退回要寫原因，觀眾看得到'); return; }
      btn.disabled = true;
      api('POST', `/club/orders/${id}/reject`, { note }).then(() => toast(`訂單 ${id} 已退回`), (e) => { toast(e.message); btn.disabled = false; }).then(ordersAfter);
    }
  }
  // 訂單處理完：重讀訂單與管理端那一包（側欄的數字跟著換）
  async function ordersAfter() {
    club.open = null;
    try { S = await api('GET', '/state?keep'); } catch (e) { /* 照舊。?keep（業主版-FR-019）：改的是會員制度的資料，不用等 PikPak */ }
    renderSide();
    if (ui.view === 'todo') { club.orders = null; await todoLoad(true); return; }   // 在「待辦」頁處理的：重讀待辦；「訂單」頁下次進去也重讀
    await clubLoad('orders', true);
  }
  async function clubAct(act, id, btn) {
    if (act === 'more') {
      const L = club[id], path = { apps: `/club/apps?status=${club.appsAll ? 'all' : 'pending'}&limit=50`, creators: '/club/creators?limit=100', orders: `/club/orders?status=${club.orderFilter}&limit=50`, alerts: `/club/alerts?status=${club.alertFilter}&limit=50` }[id];
      btn.disabled = true;
      try { const more = await api('GET', `${path}&cursor=${encodeURIComponent(L.next)}`); club[id] = { items: L.items.concat(more.items), next: more.next }; } catch (e) { toast(e.message); }
      refresh();
      return;
    }
    if (act.startsWith('ord-')) { orderAct(act, id, btn); return; }
    if (act.startsWith('al-')) { alertAct(act, id, btn); return; }   // 下載警示（業主版-FR-021）
    if (act === 'pay-save') { paySave(btn); return; }
    if (act === 'pay-undo') { club.payDraft = null; refresh(); toast('已放棄還沒存的修改'); return; }
    if (act === 'reject-open') { clubFold('[data-app-fold]', id); return; }
    if (act === 'rate-open') { clubFold('[data-cr-fold]', id); return; }
    if (act === 'page-open') { pageFold(id, btn); return; }
    if (act === 'img-drop') { imgDrop(id, btn); return; }
    if (act === 'page-lock' || act === 'page-unlock' || act === 'page-reset') { pageTool(act, id, btn); return; }
    const a = [club.apps, todo.apps].flatMap((L) => (L ? L.items : [])).find((x) => x.id === id) || {};   // 「創作者」頁或「待辦」頁上的那一份申請
    const c = (club.creators && club.creators.items.find((x) => x.id === id)) || {};
    try {
      if (act === 'approve') {
        btn.disabled = true;
        await api('POST', `/club/apps/${id}/approve`, {});
        toast(`已核准，「${a.name}」的創作者頁開通了`);
      } else if (act === 'reject') {
        const box = $(`[data-reject-note="${id}"]`), note = box.value.trim();
        if (!note) { box.focus(); toast('退回要寫原因，申請的人看得到'); return; }
        btn.disabled = true;
        await api('POST', `/club/apps/${id}/reject`, { note });
        toast(`已退回「${a.name}」的申請`);
      } else if (act === 'suspend') {
        clubConfirm('suspend:' + id, btn, async () => {
          try { await api('PATCH', '/club/creators/' + id, { status: 'suspended' }); toast(`已停權「${c.name}」：頁面與影片網站上看不到了`); } catch (e) { toast(e.message); }
          await clubAfter();
        }, '再按一次停權');
        return;
      } else if (act === 'restore') {
        await api('PATCH', '/club/creators/' + id, { status: 'active' });
        toast(`「${c.name}」恢復了`);
      } else if (act === 'rate') {
        const t = $(`[data-rate="${id}"]`).value.trim();
        const pct = t === '' ? null : Number(t);
        if (pct !== null && !(Number.isFinite(pct) && pct >= 0 && pct <= 100)) { toast('抽成要在 0～100% 之間'); $(`[data-rate="${id}"]`).focus(); return; }
        await api('PATCH', '/club/creators/' + id, { commissionBp: pct === null ? null : Math.round(pct * 100) });
        toast(pct === null ? `「${c.name}」改回全站的抽成` : `「${c.name}」的抽成改成 ${pct}%`);
      } else return;
    } catch (e) { toast(e.message); btn.disabled = false; return; }
    await clubAfter();
  }
  // 申請、創作者改過之後：重讀清單與管理端那一包（側欄的數字、影片歸屬裡的創作者名單跟著換）
  async function clubAfter() {
    club.open = null;
    try { S = await api('GET', '/state?keep'); } catch (e) { /* 照舊。?keep（業主版-FR-019）：改的是會員制度的資料，不用等 PikPak */ }
    renderSide();
    if (ui.view === 'todo') { club.apps = null; club.creators = null; await todoLoad(true); return; }   // 在「待辦」頁處理的：重讀待辦；「創作者」頁下次進去也重讀
    if (club.tab === 'apps' || club.tab === 'creators') await clubLoad(club.tab, true);   // 讀完會自己重畫
    else refresh();
  }
  document.addEventListener('click', (e) => {
    // 「版面」規則的兩個開關：按了只是換樣子，按「儲存版面的規則」才送出
    const sw = e.target.closest('[data-page-rule]');
    if (sw && sw.closest('#page-rules-form')) { sw.setAttribute('aria-checked', String(sw.getAttribute('aria-checked') !== 'true')); return; }
    // 收款方式的開關、拿掉收款碼：改的是草稿，按「儲存收款方式」才送出（業主版-FR-017）
    const ps = e.target.closest('[data-pay-sw]');
    if (ps && club.pay) { setAt(draft(), ps.dataset.paySw, ps.getAttribute('aria-checked') !== 'true'); refresh(); return; }
    const pd = e.target.closest('[data-pay-drop]');
    if (pd && club.pay) {
      const path = pd.dataset.payDrop;
      setAt(draft(), path, null);
      setAt(draft(), path.replace(/img$/, 'on'), false);   // 沒有圖就不能開著（穩定幣只是二維碼不見，地址還在：照樣關掉，要再打開）
      refresh();
      return;
    }
    const b = e.target.closest('[data-club]');
    if (!b || !b.closest('#view')) return;
    const v = b.dataset.club, cut = v.indexOf(':');
    const act = v.slice(0, cut), id = v.slice(cut + 1);
    clubAct(act, id, b);
  });
  document.addEventListener('seg:change', (e) => {
    const { name, value } = e.detail;
    // 分頁在網址裡（業主版-FR-023）：按了就是換網址，由換頁那一段去畫（先用手上的畫，再重讀最新的）；重新整理會留在這個分頁
    if (name === 'club-tab') { location.hash = '#/club/' + value; return; }
    if (name === 'club-apps') { club.appsAll = value === 'all'; club.apps = null; refresh(); return; }
    if (name === 'club-orders') { club.orderFilter = value; club.orders = null; club.open = null; refresh(); return; }
    if (name === 'club-alerts') { club.alertFilter = value; club.alerts = null; refresh(); return; }   // 下載警示（業主版-FR-021）
    const m = /^cv:(.+)$/.exec(name || '');
    if (m) {
      const v = byId(m[1]);
      if (!v) return;
      if (value === 'plan') {
        if (!v.creatorId) { toast('選「方案」要先指定這支影片屬於哪位創作者'); cvRefresh(v.id); return; }
        const p = plansOf(v.creatorId).find((x) => x.id === v.minPlan) || plansOf(v.creatorId).find((x) => x.status === 'active');
        if (!p) { toast('這位創作者還沒有方案'); cvRefresh(v.id); return; }
        clubSetVideo(v.id, { visibility: 'plan', minPlan: p.id, price: v.price ?? null });
      } else if (value === 'paid') {
        if (!v.creatorId) { toast('選「單片解鎖」要先指定這支影片屬於哪位創作者'); cvRefresh(v.id); return; }
        // 還沒有價錢：先讓價錢的欄位出現，填了再存
        if (v.price == null) {
          v.visibility = 'paid';
          cvRefresh(v.id).then(() => { const box = $(`[data-cv-price="${v.id}"]`); if (box) box.focus({ preventScroll: true }); });
          toast('填上單片解鎖的價錢，按 Enter 就存好');
          return;
        }
        clubSetVideo(v.id, { visibility: 'paid', price: v.price });
      } else if (value === 'custom') {
        // 客製專屬（業主版-FR-026）：要先屬於一位創作者；有人買過或正在買的，後台不收（照後台的字寫，切換鈕彈回原本的）
        if (!v.creatorId) { toast('選「客製專屬」要先指定這支影片屬於哪位創作者'); cvRefresh(v.id); return; }
        clubSetVideo(v.id, { visibility: 'custom' });
      } else clubSetVideo(v.id, { visibility: value });
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.cvOwner !== undefined) {
      const v = byId(t.dataset.cvOwner), cid = t.value || null;
      // 換了創作者：原本指定的方案是前一位的，改成新創作者最低的方案；他沒有方案（或沒有創作者）就改成登入會員。「單片解鎖」沒有創作者也改成登入會員。
      // 「客製專屬」照舊送（業主版-FR-026）：清掉歸屬時後台不收、照後台的字寫，不能自己改成登入會員（那樣誰都看得到）
      const low = cid && plansOf(cid).find((p) => p.status === 'active');
      const vis = v.visibility === 'plan' ? (low ? 'plan' : 'member') : v.visibility === 'paid' ? (cid ? 'paid' : 'member') : v.visibility || 'member';
      clubSetVideo(v.id, { creatorId: cid, visibility: vis, minPlan: vis === 'plan' ? low.id : null, ...(vis === 'paid' ? { price: v.price } : {}) });
      return;
    }
    if (t.dataset && t.dataset.cvPlan !== undefined) { const v = byId(t.dataset.cvPlan); clubSetVideo(t.dataset.cvPlan, { visibility: 'plan', minPlan: t.value, price: v ? v.price ?? null : null }); return; }
    // 單片解鎖的價錢（業主版-FR-017；字改了，業主版-FR-026）：改了、離開欄位就存；空的 = 不另外賣
    if (t.dataset && t.dataset.cvPrice !== undefined) {
      const v = byId(t.dataset.cvPrice), raw = t.value.trim(), c = raw ? centsOf(raw) : null;
      if (!v) return;
      if (raw && c == null) { toast('價錢要填數字，最多兩位小數，例如 4.99'); return; }
      clubSetVideo(v.id, { visibility: v.visibility, minPlan: v.visibility === 'plan' ? v.minPlan : null, price: c });
      return;
    }
    // 放收款碼
    if (t.dataset && t.dataset.payPic !== undefined) { payPicUp(t); return; }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-cv-price]')) e.target.blur(); });
  document.addEventListener('input', (e) => {
    // 給創作者的說明：先記著（清單重畫的時候這一格才不會被清空）
    if (e.target.dataset && e.target.dataset.crpgSay) club.say[e.target.dataset.crpgSay] = e.target.value;
    // 收款方式的欄位：改的是草稿（業主版-FR-017）。只換「儲存」按鈕能不能按，不整頁重畫（正在打字）
    const d = e.target.dataset || {};
    if (club.pay && (d.payStr || d.payText || d.payInt || d.payRate || d.payCur)) {
      const P = draft();
      if (d.payStr) setAt(P, d.payStr, e.target.value.trim());
      if (d.payText) setAt(P, d.payText, e.target.value);
      if (d.payInt) { const x = Number(e.target.value.trim()); if (Number.isInteger(x)) setAt(P, d.payInt, x); }
      if (d.payRate) { const x = parseRate(e.target.value); if (x) setAt(P, d.payRate, x); }
      if (d.payCur) setAt(P, d.payCur, e.target.value.trim().toUpperCase());
      const save = $('[data-club="pay-save:x"]');
      if (save) save.disabled = JSON.stringify(P) === JSON.stringify(club.pay);
      const err = $('#pay-err');
      if (err && !err.hidden) morph(() => { err.hidden = true; });
    }
    const f = e.target.closest && e.target.closest('#rules-form, #sales-rules-form, #page-rules-form');
    const err = f && $('[data-err]', f);
    if (err && !err.hidden) morph(() => { err.hidden = true; });
  });
  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (form.id === 'rules-form') { e.preventDefault(); saveRules(form); return; }
    if (form.id === 'sales-rules-form') { e.preventDefault(); saveSalesRules(form); return; }   // 收費方式的範圍（業主版-FR-026）
    if (form.id === 'page-rules-form') { e.preventDefault(); savePageRules(form); }
  });

  /* ==========================================================
     待辦（業主版-FR-023）：一打開管理端就是這一頁。現在要處理的事一段一段列出來：每一段有數字、最多列前 5 筆，
     可以直接處理（確認收款、退回、核准）或一按到對的地方；沒有事的段落不顯示。
     訂單、申請的那幾列與按了之後做的事，和「訂單」「創作者」頁是同一份（orderRow、appRow、clubAct）：
     確認收款照樣要按兩次、退回照樣要寫原因，送的是同一個網址；等核准的會員也是「會員」頁的同一個動作（memberAct）。
     數字每 60 秒自己更新一次（tick）：分頁在背景時不更新，回到前景馬上更新；側欄與底部選單上的數字一起換
     ========================================================== */
  const TODO_MAX = 5;
  // orders、apps：等確認的訂單、等審核的申請各前 5 筆 { items, next }（null = 還沒讀）；html：現在畫面上的那一份（比得出有沒有變）
  const todo = { orders: null, apps: null, loading: false, html: '' };
  // force：剛處理完一筆，一定要換上新的（平常使用者正在填或展開著就先不換，見 todoPaint）
  async function todoLoad(force) {
    if (todo.loading) return;
    todo.loading = true;
    try {
      const [orders, apps] = await Promise.all([api('GET', `/club/orders?status=claimed&limit=${TODO_MAX}`), api('GET', `/club/apps?status=pending&limit=${TODO_MAX}`)]);
      todo.orders = orders;
      todo.apps = apps;
    } catch (e) { if (force) toast(e.message); }
    todo.loading = false;
    todoPaint(force);
  }
  const todoMember = (m) => `<div class="member" data-mid="${m.id}" style="view-transition-name:mb-${m.id};view-transition-class:row">
      <span class="avatar">${esc(m.name.slice(0, 1))}</span>
      <div style="min-width:0"><div class="row__title">${esc(m.name)}</div>
        <div class="row__meta">${esc(m.email)} · ${day(m.createdAt)} 註冊${m.invite ? ` · 邀請碼 ${esc(m.invite)}` : ''}</div></div>
      <div class="state"><span class="dot is-draft"></span><span>${MSTATUS[m.status]}</span></div>
      <div class="member__acts"><button class="btn btn--primary btn--sm" type="button" data-mact="approve:${m.id}">核准</button></div>
    </div>`;
  function todoHtml() {
    const c = counts();
    const waiting = (S.members || []).filter((m) => m.status === 'pending');
    const drafts = S.videos.filter((v) => v.status === 'draft' && !v.missing).length;
    // 一段：標題與數字、一行說明、右邊一顆「到對的地方」、下面是前幾筆
    const sec = (key, title, n, lead, link, body = '') => `<section class="box" data-todo="${key}" style="view-transition-name:td-${key};view-transition-class:r2box">
        <div class="box__head"><div><h2>${title}<b class="todo__n" data-todo-n="${key}">${n}</b></h2><p class="lead">${lead}</p></div>${link}</div>${body}</section>`;
    const list = (L, row, n, more) => (!L ? clubLoading : `<div class="members">${L.items.slice(0, TODO_MAX).map(row).join('')}</div>${n > TODO_MAX ? `<p class="club__text club__text--dim">這裡列最新的 ${TODO_MAX} 筆，${more}</p>` : ''}`);
    const to = (href, text, main) => `<a class="btn ${main ? 'btn--primary' : 'btn--ghost'} btn--sm" href="${href}">${text}</a>`;
    const parts = [
      c.orders ? sec('orders', '等確認收款的訂單', c.orders, '先到收款的地方核對金額與時間，對了按「確認收款」（按兩次）才生效；沒收到就退回並寫原因。', to('#/club/orders', '看全部訂單'),
        list(todo.orders, orderRow, c.orders, '其餘的在「訂單」。')) : '',
      c.apps ? sec('apps', '等審核的創作者申請', c.apps, '核准之後，這位會員就有自己的創作者頁；退回要寫原因，申請的人看得到。', to('#/club/apps', '看全部申請'),
        list(todo.apps, appRow, c.apps, '其餘的在「創作者」的「申請」。')) : '',
      c.members ? sec('members', '等核准的會員', c.members, '核准之後他就可以登入。', to('#/members', '看全部會員'),
        `<div class="members">${waiting.slice(0, TODO_MAX).map(todoMember).join('')}</div>${c.members > TODO_MAX ? `<p class="club__text club__text--dim">這裡列 ${TODO_MAX} 位，其餘的在「會員」。</p>` : ''}`) : '',
      c.alerts ? sec('alerts', '沒處理的下載警示', c.alerts, '像是用下載工具在抓影片的觀看紀錄。看過之後標「誤判」或「已處理」。', to('#/club/alerts', '去看', true)) : '',
      drafts ? sec('drafts', '還沒上架的草稿影片', drafts, '傳上來的影片先是草稿，觀眾看不到；到「影片」打開上架開關才會出現在網站上。', '<button class="btn btn--primary btn--sm" type="button" data-act="todo-drafts">去上架</button>') : '',
    ].filter(Boolean);
    return `
      ${pageHead('待辦', `<span class="note" data-todo-note>${c.todo ? `${c.todo} 件要處理` : '現在要處理的事'}</span>`)}
      <div class="cards">${parts.length ? parts.join('') : '<div class="empty" data-todo-none>目前沒有要處理的事。</div>'}</div>`;
  }
  function renderTodo() { return (todo.html = todoHtml()); }
  // 使用者正在這一頁填退回的原因、有展開著的、或等著按第二下：這時候不能整頁重畫
  const todoBusy = () => { const a = document.activeElement; return !!club.open || !!clubArm || !!(a && a.closest && a.closest('#view') && a.matches('input, textarea, select')); };
  // 換上最新的。內容沒變就不動；使用者正在填的時候只換數字，等他弄完下一次再整個換
  function todoPaint(force) {
    if (ui.view !== 'todo' || todoHtml() === todo.html) return;
    if (!force && todoBusy()) {
      const c = counts(), note = $('[data-todo-note]');
      $$('[data-todo-n]').forEach((b) => { if (c[b.dataset.todoN] !== undefined) b.textContent = c[b.dataset.todoN]; });
      if (note) note.textContent = c.todo ? `${c.todo} 件要處理` : '現在要處理的事';
      return;
    }
    refresh();
  }
  /*
   * 每 60 秒重讀一次管理端那一包，數字有變就換上（側欄、底部選單、待辦頁）。
   * 用 ?keep 的讀法（業主版-FR-019）：只讀資料庫，不等 PikPak。分頁在背景時不讀，回到前景馬上讀一次。
   * 只換數字與待辦頁：其他頁的畫面不重畫（正在填的表單、展開著的東西不會被洗掉）；
   * 讀的途中有人改了東西（writes 變了）：這一份可能是舊的，丟掉，等下一次
   */
  let ticking = false;
  async function tick() {
    if (ticking || document.hidden || !S || !ui.view || $('.gate')) return;
    ticking = true;
    const mark = writes, before = S;
    let s = null;
    try { s = await api('GET', '/state?keep'); } catch { /* 這次沒讀到，下一次再讀 */ }
    ticking = false;
    if (!s || mark !== writes || $('.gate')) return;
    // 背景正在讀片長、截第一幀、準備字幕、上傳、放圖，或讀的途中整份資料被換過：這些會直接寫在手上這一份上，
    // 整份換掉可能把剛寫的蓋回去。這時只換數字用得到的幾樣；平常才整份換（草稿的支數、創作者與方案的名單跟著更新）
    const working = S !== before || probing.size || framing || subsing || subPulling || subAdding || r2.job || r2.art || spotUi.busy;
    if (working) Object.assign(S, { clubPending: s.clubPending, payPending: s.payPending, alertPending: s.alertPending, guard: s.guard, members: s.members });
    else {
      // 「影片歸屬」剛切到「單片解鎖」、價錢還沒填的那一支只記在這一頁：帶到新的一份上，不然填好價錢時會照舊的公開程度存
      for (const v of S.videos) if (v.visibility === 'paid' && v.price == null) { const n = s.videos.find((x) => x.id === v.id); if (n && n.price == null) n.visibility = 'paid'; }
      S = s;
    }
    renderSide();
    if (ui.view === 'todo') todoLoad();
  }
  setInterval(tick, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  /* ==========================================================
     拖曳排序（版位、系列）：抓著把手上下拖，其他項目即時讓位；放開時滑進新位置
     ========================================================== */
  function sortable(box) {
    if (box.__sortable) return;
    box.__sortable = true;
    box.addEventListener('pointerdown', (e) => {
      const grip = e.target.closest('[data-grip]');
      const item = grip && grip.closest('[data-id]');
      if (!item || e.button !== 0) return;
      e.preventDefault();
      const items = $$(':scope > [data-id]', box);
      if (items.length < 2) return;
      const rects = items.map((el) => el.getBoundingClientRect());
      const gap = rects[1].top - rects[0].bottom;
      const from = items.indexOf(item), size = rects[from].height + gap, y0 = e.clientY;
      let to = from;
      item.classList.add('is-drag');
      item.setPointerCapture(e.pointerId);
      items.forEach((el) => { if (el !== item) el.style.transition = 'translate var(--dur-3) var(--ease)'; });
      const move = (ev) => {
        const dy = Math.max(rects[0].top - rects[from].top, Math.min(rects[rects.length - 1].top - rects[from].top, ev.clientY - y0));
        item.style.translate = `0 ${dy}px`;
        const mid = rects[from].top + rects[from].height / 2 + dy;
        to = rects.filter((r, i) => i !== from && r.top + r.height / 2 < mid).length;
        items.forEach((el, i) => {
          if (el === item) return;
          const shift = from < to && i > from && i <= to ? -size : from > to && i < from && i >= to ? size : 0;
          el.style.translate = shift ? `0 ${shift}px` : '';
        });
      };
      const up = () => {
        item.removeEventListener('pointermove', move);
        item.removeEventListener('pointerup', up);
        item.removeEventListener('pointercancel', up);
        const ids = items.map((el) => el.dataset.id);
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        morph(() => {                                   // 放開：滑進新的位置
          items.forEach((el) => { el.style.translate = ''; el.style.transition = ''; });
          item.classList.remove('is-drag');
          ids.forEach((id) => box.append(box.querySelector(`:scope > [data-id="${id}"]`)));
          $$('.order__n', box).forEach((n, i) => { n.textContent = i + 1; });
        });
        if (to === from) return;
        const kind = box.dataset.sortable;
        const save = kind === 'series' || kind === 'categories' ? api('PUT', '/' + kind, { ids }) : api('PUT', '/placements', { [kind]: ids });
        save.then((s) => { S = s; toast('順序已更新'); }).catch((err) => { toast(err.message); refresh(); });
      };
      item.addEventListener('pointermove', move);
      item.addEventListener('pointerup', up);
      item.addEventListener('pointercancel', up);
    });
  }

  /* ==========================================================
     點擊、輸入、鍵盤（全部掛在 document 上，畫面重畫也不用重新綁）
     ========================================================== */
  document.addEventListener('click', (e) => {
    const t = e.target;
    const tog = t.closest('[data-toggle]');
    if (tog) { e.stopPropagation(); toggle(tog.dataset.toggle, tog); return; }
    const heroSw = t.closest('[data-hero-auto]');
    if (heroSw) { const on = heroSw.getAttribute('aria-checked') !== 'true'; heroSw.setAttribute('aria-checked', String(on)); saveHero({ auto: on }); return; }
    const sec = t.closest('[data-section]');
    if (sec) {
      const on = sec.getAttribute('aria-checked') !== 'true';
      sec.setAttribute('aria-checked', String(on));
      api('PUT', '/sections', { ...(S.sections || {}), [sec.dataset.section]: on })
        .then((s) => { S = s; toast(on ? '這個區塊會出現在首頁' : '這個區塊不會出現在首頁'); })
        .catch((err) => { sec.setAttribute('aria-checked', String(!on)); toast(err.message); });
      return;
    }
    // 匯出 .nfo（FR-049）：下載的是已儲存的內容，有還沒儲存的修改時先請管理員儲存
    const nfo = t.closest('[data-nfo]');
    if (nfo) { if (dirty()) { e.preventDefault(); nudgeDirty(); toast('匯出的是已儲存的內容，請先儲存再匯出'); } return; }
    const act = t.closest('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'close') closeEditor(false);
      else if (a === 'save') save();
      else if (a === 'discard') { ui.draft = ui.base; closeEditor(true); }
      else if (a === 'logout') api('POST', '/logout').then(() => location.reload());
      else if (a === 'more') setMore(!moreOpen);   // 手機底部的「更多」：打開、收起那一張清單
      else if (a === 'todo-drafts') { ui.filter = 'draft'; ui.q = ''; location.hash = '#/videos'; }   // 待辦的「去上架」：到影片頁並切到「草稿」
      else if (a === 'rescan') { act.disabled = true; api('GET', '/state?rescan').then((s) => { S = s; renderSide(); refresh(); toast('已重新讀取 PikPak'); }).catch((err) => toast(err.message)).finally(() => { act.disabled = false; }); }
      else if (a === 'pick-all') { const fresh = S.videos.filter((v) => v.status === 'new'); if (ui.pick.size === fresh.length) ui.pick.clear(); else fresh.forEach((v) => ui.pick.add(v.id)); syncPicks(); }
      else if (a === 'r2-pick-folder') $('#r2-folder').click();   // R2 檔案（FR-042）
      else if (a === 'r2-pick-files') $('#r2-files').click();
      else if (a === 'r2-sync') { r2.note = null; r2Sync(act); }
      else if (a === 'r2-plan-cancel') { r2.plan = null; refresh(); }
      else if (a === 'r2-start') r2Start();
      else if (a === 'r2-job-cancel') r2Cancel();
      else if (a === 'sub-add') { const f = $('#sub-file'); if (f) f.click(); }   // 加入後製的字幕檔（母版-FR-008）
      else if (a === 'sub-pull') subPull();   // 網站讀不到的 PikPak 影片：用這台電腦準備內建字幕（母版-FR-008）
      else if (a === 'import-draft') doImport('draft');
      else if (a === 'import-publish') doImport('published');
      else if (a === 'remove') confirmTwice(act, () => { const id = ui.editing; ui.draft = ui.base; closeEditor(true); change('DELETE', '/videos/' + id, undefined, '已從清單移除'); });
      else if (a === 'make-series') makeSeries();
      else if (a === 'al-open') { act.hidden = true; $('#al-fold').classList.remove('is-closed'); $('#al-q').focus(); if ($('#al-q').value.trim()) aniListSearch(); }
      else if (a === 'al-search') aniListSearch();
      else if (a === 'al-redo') { const v = byId(ui.editing); if (v && v.anilist) aniListApply(v.anilist.id, act); }
      else if (a === 'al-unlink') confirmTwice(act, aniListUnlink, '再按一次解除');
      else if (a === 'add-category') { const n = $('#new-category-name').value.trim(); if (n) change('POST', '/categories', { name: n }, '已新增分類'); else $('#new-category-name').focus(); }
      else if (a === 'add-series') { const n = $('#new-series-name').value.trim(); if (n) change('POST', '/series', { name: n }, '已新增系列'); else $('#new-series-name').focus(); }
      else if (a === 'add-invite') change('POST', '/invites', { note: $('#invite-note').value.trim(), maxUses: Number($('#invite-uses').value) }, '已產生邀請碼');
      else if (a === 'add-group') { const n = $('#new-group-name').value.trim(); if (n) change('POST', '/groups', { name: n }, '已新增分組'); else $('#new-group-name').focus(); }
      else if (a === 'stats-reload' || a === 'stats-retry') { sx.err = ''; loadStats(sx.range); }   // 流量（母版-FR-006）
      return;
    }
    // 流量（母版-FR-006）：按上面四格的其中一格，圖表改畫那一項
    const metric = t.closest('[data-metric]');
    if (metric) { setMetric(metric.dataset.metric); return; }
    // R2 檔案的刪除（FR-042）：按垃圾桶只是展開那一條確認（再按一次收起來）；按裡面的「刪除」才真的刪
    // 廣告（母版-FR-007）：按格子或「換一張」打開選圖；「移除」要按兩次；開關按了就存
    const spotPick = t.closest('[data-spot-pick]');
    if (spotPick) { const inp = $(`[data-spot-file="${CSS.escape(spotPick.dataset.spotPick)}"]`); if (inp) inp.click(); return; }
    const spotDrop = t.closest('[data-spot-drop]');
    if (spotDrop) {
      const [slot, k] = spotDrop.dataset.spotDrop.split(':');
      confirmTwice(spotDrop, async () => {
        spotUi.msg = null;
        try { S = await api('DELETE', `/spots/${slot}/pic?k=${k}`); toast(k === 'main' ? '已移除，這個位置先關掉' : '已移除，手機改用桌機那張'); } catch (err) { toast(err.message); }
        refresh();
      }, '再按一次移除');
      return;
    }
    const spotOn = t.closest('[data-spot-on]');
    if (spotOn) { const on = spotOn.getAttribute('aria-checked') !== 'true'; spotOn.setAttribute('aria-checked', String(on)); spotSave(spotOn.dataset.spotOn, { on }, spotOnText); return; }
    // 作品的橫幅與總封面（FR-051）：按格子或「換一張」打開選圖
    const r2art = t.closest('[data-r2art]');
    if (r2art) { const inp = $(`[data-r2artin="${CSS.escape(r2art.dataset.r2art)}"]`); if (inp) inp.click(); return; }
    const r2ask = t.closest('[data-r2ask]');
    if (r2ask) { $$('[data-r2confirm]').forEach((el) => el.classList.toggle('is-closed', el.dataset.r2confirm !== r2ask.dataset.r2ask || !el.classList.contains('is-closed'))); return; }
    if (t.closest('[data-r2no]')) { $$('[data-r2confirm]').forEach((el) => el.classList.add('is-closed')); return; }
    const r2wm = t.closest('[data-r2wm]');
    if (r2wm) { r2WmToggle(r2wm.dataset.r2wm, r2wm); return; }
    const r2del = t.closest('[data-r2del]');
    if (r2del) { r2Delete(r2del.dataset.r2del, r2del); return; }
    const alPick = t.closest('[data-al]');
    if (alPick) { aniListApply(Number(alPick.dataset.al), alPick); return; }
    const mact = t.closest('[data-mact]');
    if (mact) { const [act, id] = mact.dataset.mact.split(':'); memberAct(act, id, mact); return; }
    const del = t.closest('[data-del]');
    if (del) { const [kind, id] = del.dataset.del.split(':'); confirmTwice(del, () => change('DELETE', `/${kind}/${id}`, undefined, '已刪除')); return; }
    const delTag = t.closest('[data-deltag]');
    if (delTag) { confirmTwice(delTag, () => change('DELETE', '/tags/' + delTag.dataset.deltag, undefined, '已刪除標籤')); return; }
    const unslot = t.closest('[data-unslot]');
    if (unslot) { const [slot, id] = unslot.dataset.unslot.split(':'); saveSlot(slot, S[slot].filter((x) => x !== id), '已移除'); return; }
    const untag = t.closest('[data-untag]');
    if (untag) { removeTag(untag.dataset.untag); return; }
    const addtag = t.closest('[data-addtag]');
    if (addtag) { addTag(addtag.dataset.addtag); $('#f-tag').focus(); return; }
    const pick = t.closest('[data-pick]');
    if (pick) { const id = pick.dataset.pick; if (ui.pick.has(id)) ui.pick.delete(id); else ui.pick.add(id); syncPicks(); return; }
    const r = t.closest('.row[data-id]');
    if (r && !t.closest('a, button')) { openEditor(r.dataset.id); return; }
    if (t.closest('[data-more-close]')) { setMore(false); return; }   // 點「更多」清單外面那一片：收起來
    // 選單的任何一項（側欄、手機底部、「更多」清單）：影片有還沒儲存的修改時先攔下來
    const nav = t.closest('#side [data-view], #dock [data-view], #more [data-view]');
    if (nav && dirty()) { e.preventDefault(); setMore(false); nudgeDirty(); return; }
    if (nav && nav.closest('#more')) setMore(false);   // 在「更多」選了一項：清單收起來（選的是現在這一頁時網址不會變，也要收）
  });

  document.addEventListener('seg:change', (e) => {
    const { name, value } = e.detail;
    if (name === 'filter') { ui.filter = value; refresh(); return; }
    // 流量（母版-FR-006）：換日期範圍。一分鐘內要過的直接換上；沒有的話，手上的先變淡，拿到新的再換
    if (name === 'stats-range') {
      sx.range = value;
      hideTip();
      const got = sx.cache[value];
      if (got && Date.now() - got.at < 60000) refresh(); else { sx.err = ''; loadStats(value); }
      return;
    }
    if (name === 'registration') {
      $('#reg-note').textContent = REG.find((r) => r[0] === value)[2];
      $('#invite-fold').classList.toggle('is-closed', value !== 'invite');
      api('PUT', '/registration', { mode: value }).then((st) => { S = st; toast('註冊方式已改成「' + REG.find((r) => r[0] === value)[1] + '」'); }).catch((err) => { toast(err.message); refresh(); });
      return;
    }
    if (name === 'form' && ui.draft) {
      ui.draft.form = value;
      const ep = value === 'episode';
      $('#ep-fold').classList.toggle('is-closed', !ep);
      $('#title-fold').classList.toggle('is-closed', ep && !!ui.draft.seriesId);
      $('#title-label').textContent = ep ? '作品名稱' : '片名';
      retarget();
      touched();
    }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'q') { ui.q = t.value; if (!e.isComposing) { $('#list').innerHTML = listHtml(); markRows(); } return; }
    if (t.id === 'r2-into') { if (r2.plan) { r2.plan.into = t.value; r2PlanPaint(); } return; }   // R2 檔案：改作品資料夾的名字
    if (!ui.draft) return;
    const map = { 'f-title': 'title', 'f-ep': 'epTitle', 'f-plot': 'plot', 'f-year': 'year', 'f-code': 'code', 'f-season': 'season', 'f-episode': 'episode' };
    if (map[t.id]) { ui.draft[map[t.id]] = t.value; touched(); }
    if (t.id === 'f-tag') suggest();
  });

  document.addEventListener('compositionend', (e) => {
    if (e.target.id === 'q') { ui.q = e.target.value; $('#list').innerHTML = listHtml(); markRows(); }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    // R2 檔案（FR-042）：選好資料夾或檔案。讀完把選擇清掉，下次選同一個資料夾才會再觸發
    if (t.id === 'r2-folder' || t.id === 'r2-files') { if (t.files.length) r2Pick(t.files, t.id === 'r2-folder'); t.value = ''; return; }
    if (t.dataset && t.dataset.r2artin) { const f = t.files[0]; t.value = ''; if (f) r2ArtPut(t.dataset.r2artin, f); return; }
    if (t.id === 'sub-file') { const f = t.files[0]; t.value = ''; if (f) subAdd(f); return; }   // 後製字幕（母版-FR-008）
    // 廣告（母版-FR-007）：選好圖就傳；欄位離開時存（沒改就不存），日期選好就存
    if (t.dataset && t.dataset.spotFile) { const f = t.files[0]; t.value = ''; if (f) spotPut(t.dataset.spotFile, f); return; }
    if (t.dataset && t.dataset.spotField) {
      const slot = t.dataset.slot, k = t.dataset.spotField, sp = spotOf(slot), v = t.value.trim();
      if (!sp || v === (sp[k] || '')) return;
      const msg = k === 'href' ? (v ? '已改連結' : '已清掉連結，這則廣告不能點') : k === 'from' || k === 'to' ? (now) => '已改期間：' + spotStateText(now) : '已儲存';
      spotSave(slot, { [k]: v }, msg);
      return;
    }
    if (t.id === 'f-cat') { ui.draft.categoryId = t.value; touched(); return; }
    if (t.id === 'hero-secs') { saveHero({ secs: Number(t.value) }); return; }
    // 流量（母版-FR-006）：每一天從哪個時區的午夜算起。只影響之後的日子；換完重新要一次數字
    if (t.id === 'stats-tz') {
      const tz = t.value;
      api('PUT', '/stats/settings', { tz }).then(() => { sx.cache = {}; toast(`之後的日子改用${tzName(tz)}的午夜分天`); loadStats(sx.range); })
        .catch((err) => { toast(err.message); refresh(); });
      return;
    }
    if (t.id === 'f-series') {
      if (t.value === '__new') { $('#new-series').classList.remove('is-closed'); $('#f-newseries').focus(); t.value = ui.draft.seriesId; return; }
      ui.draft.seriesId = t.value;
      $('#title-fold').classList.toggle('is-closed', ui.draft.form === 'episode' && !!t.value);
      retarget();
      touched();
      return;
    }
    if (t.dataset.add) { const id = t.value; if (id) saveSlot(t.dataset.add, [...S[t.dataset.add], id], '已加入'); return; }
    if (t.dataset.label) {   // 側欄名稱：空白就回到預設名稱
      const n = t.value.trim();
      if (n === ((S.labels || {})[t.dataset.label] || '')) return;
      change('PUT', '/labels', { ...(S.labels || {}), [t.dataset.label]: n }, n ? '已改名' : '已改回預設名稱');
      return;
    }
    if (t.dataset.rename) {
      const [kind, id] = t.dataset.rename.split(':');
      const n = t.value.trim();
      if (!n) { refresh(false); return; }
      change('PATCH', `/${kind}/${id}`, { name: n }, '已改名');
    }
  });

  async function makeSeries() {
    const input = $('#f-newseries');
    const n = input.value.trim();
    if (!n) { input.focus(); return; }
    try {
      S = await api('POST', '/series', { name: n });
      ui.draft.seriesId = S.made;
      $('#f-series').innerHTML = seriesOptions(S.made);
      $('#new-series').classList.add('is-closed');
      input.value = '';
      $('#title-fold').classList.add('is-closed');
      retarget(true);   // 新系列還沒有分類與標籤：把現在填的帶給它
      toast('已新增系列');
      touched();
    } catch (err) { toast(err.message); }
  }

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Escape' && moreOpen) { setMore(false); return; }   // 「更多」那一張清單開著：先收它
    if (e.key === 'Escape' && ui.editing && !t.closest('.gate')) { closeEditor(false); return; }
    if (e.key === 'Enter' && t.matches('.row[data-id]')) { openEditor(t.dataset.id); return; }
    if ((e.key === 'Enter' || e.key === ' ') && t.matches('[data-pick]')) { e.preventDefault(); t.click(); return; }
    if (e.key === 'Enter' && t.id === 'f-tag') {
      e.preventDefault();
      const n = t.value.trim();
      if (!n) return;
      const same = S.tags.find((x) => x.name === n);
      addTag(same ? same.id : 'new:' + n);
      return;
    }
    if (e.key === 'Backspace' && t.id === 'f-tag' && !t.value && ui.draft && ui.draft.tags.length) { removeTag(ui.draft.tags[ui.draft.tags.length - 1]); return; }
    if (e.key === 'Enter' && t.id === 'f-newseries') { e.preventDefault(); makeSeries(); return; }
    if (e.key === 'Enter' && t.dataset.liveTitle) { e.preventDefault(); memberAct('live-save', t.dataset.liveTitle); return; }   // 在選單上按 Enter 是開選單，不是儲存
    if (e.key === 'Enter' && t.id === 'al-q') { e.preventDefault(); aniListSearch(); return; }
    if (e.key === 'Enter' && t.dataset.newtag !== undefined) {
      e.preventDefault();
      const n = t.value.trim();
      if (n) change('POST', '/tags', { groupId: t.dataset.newtag || null, name: n }, '已新增標籤').then(() => { const again = $(`[data-newtag="${t.dataset.newtag}"]`); if (again) again.focus(); });
      return;
    }
    if (e.key === 'Enter' && ['new-series-name', 'new-group-name', 'new-category-name'].includes(t.id)) { e.preventDefault(); $(`[data-act="add-${t.id.split('-')[1]}"]`).click(); return; }
    if (e.key === 'Enter' && (t.dataset.rename || t.dataset.label)) { e.preventDefault(); t.blur(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 's' && ui.editing) { e.preventDefault(); save(); }
  });

  addEventListener('hashchange', () => { if (S) go(location.hash); });   // 還沒登入、資料還沒到時先不換頁
  addEventListener('resize', () => { placeInk(false); placeKpiInk(false); hideTip(); });
  // 流量（母版-FR-006）：圖表的長條，滑鼠（或手指）移到哪一根就看那一根的數字；離開圖表就收起來
  document.addEventListener('pointerover', (e) => { const bar = e.target.closest && e.target.closest('#sx-bars .bar'); if (bar) showTip(Number(bar.dataset.i)); });
  document.addEventListener('pointerout', (e) => { const bars = e.target.closest && e.target.closest('#sx-bars'); if (bars && !bars.contains(e.relatedTarget)) hideTip(); });
  addEventListener('beforeunload', (e) => { if (dirty() || r2.job) { e.preventDefault(); e.returnValue = ''; } });   // 有沒存的修改，或 R2 正在上傳：離開前先問

  /* ==========================================================
     登入與啟動
     ========================================================== */
  async function gate() {
    if ($('.gate')) return;
    let me = {};
    try { me = await (await fetch('/api/admin/me', { credentials: 'same-origin' })).json(); } catch { /* 下面處理 */ }
    const root = $('#modal-root');
    const body = me.error ? `<p>${esc(me.error)}</p><p>在這台電腦上，請用 <code>node tools/dev.mjs</code> 打開網站，再進管理端。</p>`
      : me.ready === false ? '<p>管理端還沒有設定密碼。請在這台 Mac 的終端機執行 <code>sh tools/admin-login.sh</code>，設好之後重新上架。</p>'
        : `<p>請輸入管理員密碼。</p>
          <form id="login" style="display:grid;gap:12px;margin-top:20px">
            <label class="field"><span>密碼</span><input type="password" id="pw" autocomplete="current-password" required></label>
            <div class="err" id="err" role="alert"></div>
            <button class="btn btn--primary btn--block" type="submit">登入</button>
          </form>`;
    root.innerHTML = `<div class="gate"><div class="sheet panel"><h2>OO影視站　管理</h2>${body}</div></div>`;
    const pw = $('#pw');
    if (pw) pw.focus();
    const form = $('#login');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await api('POST', '/login', { password: pw.value });
        await boot();
        morph(() => { root.innerHTML = ''; });
      } catch (err) {
        $('#err').textContent = err.message;
        btn.disabled = false;
        pw.select();
      }
    });
  }

  async function boot() {
    let me = null;
    try { me = await (await fetch('/api/admin/me', { credentials: 'same-origin' })).json(); } catch { /* 下面處理 */ }
    if (!me || !me.signedIn) { gate(); return; }
    // ?keep（業主版-FR-019）：先用記著的 PikPak 清單馬上畫出來，不讓整頁空白等 PikPak（正式站一次掃描有時要 7～20 秒）
    try { S = await api('GET', '/state?keep'); } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    ui.view = '';
    heading = null;
    renderSide();
    go(location.hash);   // 沒寫是哪一頁：到「待辦」（業主版-FR-023；以前是「影片」）
    if (S.source && S.source.stale) catchUp();
  }
  /*
   * 清單超過一分鐘（業主版-FR-019）：畫面出來之後，在背景重新讀取 PikPak（不帶參數的 /state，見 backend/admin.js），
   * 剛放進 PikPak 的檔案才看得到。檔案沒有變就不重畫，只換上新的讀取時間；有變才換成新的一份（和「重新讀取 PikPak」按鈕同一種換法）。
   * 讀的途中存過東西（S 換過了）：再用 ?keep 要一份包含那次修改的；正在編輯、有沒存的修改：不換，免得打斷
   */
  async function catchUp() {
    const before = S;
    let s;
    try { s = await api('GET', '/state'); } catch { return; }   // 讀不到就繼續用畫好的那一份
    const files = (x) => JSON.stringify([x.source && x.source.ok, x.source && x.source.error, x.videos.map((v) => [v.id, v.status, !!v.missing])]);
    if (files(s) === files(S)) {
      S.source = s.source;
      if (ui.view === 'status') refresh();
      return;
    }
    if (S !== before) { try { s = await api('GET', '/state?keep'); } catch { return; } }
    if (dirty()) return;
    S = s;
    renderSide();
    refresh();
  }

  boot();
})();
