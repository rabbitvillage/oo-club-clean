/*
 * 創作者後台（業主版-FR-003 查核點 5）：studio.html
 * ------------------------------------------------------------
 * 照管理端的樣子：左邊選單、右邊清單與表單（版面沿用 admin.css；後台自己的骨架在 site/css/studio.css）。
 * 用的是網站的會員登入（不是管理端密碼）：還沒登入、還不是創作者、申請審核中、被停權，都只顯示一段說明與該去哪裡。
 * 五個目的地（DESTS，業主版-FR-023）：總覽、頁面、內容（影片｜貼文，客製影片開著或有請求時多「客製」）、會員（方案｜等級｜支持者｜追蹤者）、收入（收入｜收費方式）。
 *   電腦（大於 900）：左邊的側欄把每一頁都列出來。
 *   手機（900 以下）：上方一列（‹ 回網站、這一頁的名稱、看線上的頁面）＋底部五格；「內容」「會員」「收入」最上面多一條分段切換。
 *   在「頁面」（頁面編輯器）時手機不顯示底部五格（它自己底部有設定欄），左上改成「‹ 後台」。
 * 每一頁（VIEWS），網址是 studio.html#/代號；沒帶 # 時是「總覽」：
 *   home      總覽（業主版-FR-023）：四個數字、要注意的事、常用動作、最近的收入
 *   page      頁面（原本叫「版面」，業主版-FR-013）：創作者頁長什麼樣子。畫面與動作在 site/js/studio-page.js，這裡只留入口
 *   videos    影片：每支影片誰看得到（公開、登入會員、某方案以上、單片解鎖、客製專屬），可以標單片解鎖的價錢（業主版-FR-017、026）
 *   posts     貼文（業主版-FR-023；原本只能在對外的頁面上發）：發文、自己的貼文、刪除
 *   custom    客製（業主版-FR-026）：客製影片的設定（一句說明、起價）與給我的請求（報價、婉拒、交付）
 *   plans     方案：由低到高，拖曳換順序；新增、修改（名稱、介紹、三個價錢、單片解鎖折扣）、停售與恢復販售
 *   levels    等級：每一級的名稱與升級分數（在業主給的範圍內調）
 *   fans      支持者：暱稱、方案、等級、花了多少、訂了幾個月；沒有信箱
 *   followers 追蹤者（業主版-FR-015）：追蹤我的人，新追蹤的在前；暱稱、開始追蹤的日期、目前的方案；沒有信箱
 *   earnings  收入：收款資料（只有自己和業主看得到）、觀眾付的錢、業主抽成、實收、還沒結算；最近的每一筆（打賞附留言）
 *   pricing   收費方式（業主版-FR-026）：門檻費、單片解鎖、客製影片、普通／VIP 方案、訂閱制，各一個開關（整列就是開關，按了馬上存）
 * 收費方式（業主版-FR-026，規格：Docs/plan/業主交付版-收費方式五種-規格.md）：「現在有沒有賣」一律用後台算好的結果
 *   （/api/creator/sales 的 counts、創作者頁 /api/creators/代號 的方案價錢），畫面不另外寫一份判斷。
 * 點數制作廢（業主版-FR-017）：所有金額都是錢（網站的計價貨幣，SITE.money 寫成 'US$9.99'）；表單裡填的是元，送給後台的是分。
 * 資料每一頁自己向後台要（/api/creator/…，見 backend/club-api.js），到了再換上；每次改好，後台回傳新的那一份，直接換上。
 * 每個動作都有過渡（morph）：換頁、切分段、展開表單與說明、存好之後的清單，都是從舊的樣子變過去。
 */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const day = (iso) => (iso ? String(iso).slice(0, 10).replace(/-/g, '.') : '');
  const SITE = window.SITE || {};

  // 這一頁用到、網站的圖示裡沒有的（畫法和 icons.js 相同）
  const EXTRA = {
    out: '<path d="M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    layout: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="8" height="6" rx="1.5"/><rect x="13" y="14" width="8" height="6" rx="1.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    down: '<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/>',   // 往下（「版面」頁：精選影片的清單往後移）
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',   // 追蹤者（業主版-FR-015）
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',   // 總覽（業主版-FR-023）
    note: '<rect x="4" y="3.5" width="16" height="17" rx="2.6"/><path d="M8 8.5h8M8 12h8M8 15.5h5"/>',   // 貼文
    toggle: '<rect x="2.5" y="7" width="19" height="10" rx="5"/><circle cx="16.5" cy="12" r="2.6"/>',   // 收費方式（業主版-FR-026）
  };
  const ic = (name) => (EXTRA[name]
    ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[name]}</svg>`
    : ICON(name));

  /* ---------- 和後台說話：/api/creator/…。失敗時丟出後台寫的原因；field 是出錯的那一欄 ---------- */
  async function call(method, url, body, keepalive) {
    let r;
    try {
      r = await fetch(url, { method, credentials: 'same-origin', keepalive: !!keepalive, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body === undefined ? {} : body) });
    } catch { throw new Error('連不上網站，請檢查網路。'); }
    let data = {};
    try { data = await r.json(); } catch { /* 沒有內容 */ }
    if (!r.ok) throw Object.assign(new Error(data.error || '出了點問題，請再試一次。'), { field: data.field, status: r.status, code: data.code, seq: data.seq, note: data.note });
    return data;
  }
  const api = (method, path, body, keepalive) => call(method, '/api/creator' + path, body, keepalive);

  /* ---------- 過渡與提示（和管理端同一套做法） ---------- */
  let live = null;   // 正在進行的過渡
  function morph(change) {
    if (reduce.matches || !document.startViewTransition) { change(); return Promise.resolve(); }
    const vt = document.startViewTransition(change);
    live = vt;
    vt.ready.catch(() => {});   // 被下一次過渡取代時會回報「被略過」，內容照樣換上，不當成錯誤
    return vt.finished.catch(() => {}).then(() => { if (live === vt) live = null; });
  }
  // 從別頁換過來的過場也算「正在進行的過渡」（業主版-FR-013）：剛到這一頁的頭 0.4 秒按下去，一樣不能落空。
  // 另外記（arriving），不和 live 共用：這段時間頁面自己又做了一次過渡（讀到資料、換上內容）的話，live 會被換掉、很快清空，換頁的過場卻還在跑
  let arriving = null;
  addEventListener('pagereveal', (e) => {
    const vt = e.viewTransition;
    if (!vt) return;
    arriving = vt;
    vt.finished.catch(() => {}).then(() => { if (arriving === vt) arriving = null; });
  });
  // 過渡進行中的點擊不能被吃掉：一按下滑鼠，動畫直接跳到結束；落空的那一下，改送給那個位置上真正的東西。
  // 過渡進行中，瀏覽器把整個畫面拿去做動畫，點擊會落在「整頁」（<html>）上，不是真正的按鈕。
  // 正在跑的過渡有三種來源：這裡的 morph（live）、從別頁換過來的過場（arriving）、其他沒記到的（問瀏覽器 document.activeViewTransition，舊一點的瀏覽器沒有）
  const running = () => [live, arriving, document.activeViewTransition].filter(Boolean);
  const skipAll = () => { for (const vt of running()) { try { vt.skipTransition(); } catch (err) { /* 已經結束了 */ } } live = arriving = null; };
  // 沒記到的那一種，改問 <html> 是不是在過場中（:active-view-transition）。
  // 不用 document.getAnimations()（業主版-FR-020）：Safari 的核心（iPhone 上每一種瀏覽器都是它）在頁面上有剛被拿掉、還帶著動畫的元素時，
  // 呼叫它會讓整頁當掉（「重複出現問題」）。「版面」頁從「區塊」切回「頁面」、加了區塊之後再按，手指一按下去就呼叫到它。不認得這個寫法的舊瀏覽器當成沒有過場
  const vtActive = () => { try { return document.documentElement.matches(':active-view-transition'); } catch { return false; } };
  const inTransition = () => running().length > 0 || vtActive();
  // 按下去的那一刻有過渡在跑：先跳到結尾，並記著「這一下是在過渡中按的」（放開時過渡已經結束了，要靠這個記號才知道這一下落空過）
  let missed = false;
  // 把一下點擊送進嵌進來的小頁面（「版面」頁的畫布）裡、游標底下真正的東西上。位置要換算：小頁面是縮小顯示的
  const intoFrame = (frame, x, y) => {
    if (!frame.contentDocument) return;
    const r = frame.getBoundingClientRect(), s = r.width / frame.offsetWidth || 1, ix = (x - r.left) / s, iy = (y - r.top) / s;
    const inner = frame.contentDocument.elementFromPoint(ix, iy);
    if (inner) inner.dispatchEvent(new frame.contentWindow.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: frame.contentWindow, clientX: ix, clientY: iy }));
  };
  document.addEventListener('pointerdown', (e) => {
    missed = false;
    if (e.button !== 0 || !inTransition()) return;
    skipAll();
    missed = true;
    // 游標底下如果是畫布（嵌進來的小頁面）：按下去落在這一頁（過渡蓋著），放開卻落在小頁面裡，兩邊都收不到「點擊」。
    // 所以過渡一跳到結尾、畫布回來了，就直接把這一下送進畫布。不這樣的話，設定欄的過渡還在跑的那 0.4 秒內去點畫布上的區塊，會沒有反應
    const x = e.clientX, y = e.clientY;
    const look = (tries) => {
      const el = document.elementFromPoint(x, y);
      if (el && el.tagName === 'IFRAME') { missed = false; intoFrame(el, x, y); return; }
      if ((!el || el === document.documentElement || el === document.body) && tries > 0) requestAnimationFrame(() => look(tries - 1));
    };
    requestAnimationFrame(() => look(8));
  }, true);
  document.addEventListener('click', (e) => {
    // 只管真的由人按出來、落在整頁上的那一下；而且要真的有過渡在跑（平常按到頁面的空白處不算）
    const was = missed;
    missed = false;
    if (!e.isTrusted || (e.target !== document.documentElement && e.target !== document.body) || !(was || inTransition())) return;
    const x = e.clientX, y = e.clientY;
    skipAll();
    e.stopImmediatePropagation();
    // 過渡剛跳到結尾的那幾格，那個位置上可能還點不到東西（瀏覽器要過幾格畫面才恢復）：最多等 8 格
    const pass = (tries) => {
      const el = document.elementFromPoint(x, y);
      if (el && el !== document.documentElement && el !== document.body) {
        if (el.tagName === 'IFRAME') { intoFrame(el, x, y); return; }   // 游標底下是畫布：送進畫布裡
        const field = el.closest('input, textarea, select');
        if (field) field.focus();
        // 用「送出一個點擊」而不是 el.click()：游標底下如果是按鈕裡的圖示（SVG），它沒有 click() 可以呼叫，會出錯、這一下也就不見了
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y }));
        return;
      }
      if (tries > 0) requestAnimationFrame(() => pass(tries - 1));
    };
    pass(8);
  }, true);
  // act：多一顆按鈕 { label, run }（停售之後的「復原」）。有按鈕的提示留 6 秒，按了就收起來。
  // 沒有按鈕的照字數停（和管理端的 readMs 同一個算法：每字 0.12 秒，2.4～9 秒）：打開門檻費時列出每個方案與價錢，七十幾個字停 2.4 秒看不完（段 2 對手檢查）
  // 提示停在底部五格上面，會蓋住頁面最底下那一段（兩行的提示比最後一列「設定 ›」還高、最久停 9 秒；段 2 第二輪對手檢查）：
  // 提示還在的時候，<body> 帶 has-toast、--toast-room 是提示佔的高度，頁面底部多留這麼多（studio.css），捲到底時最後一列整列露在提示上面。
  // 沒有按鈕的提示不擋手指（studio.css 的 pointer-events: none）
  let toastTimer = 0, toastOn = null;
  const readMs = (msg) => Math.min(9000, Math.max(2400, [...String(msg || '')].length * 120));
  function toast(msg, act) {
    $$('.toast').forEach((t) => t.remove());
    const t = document.createElement('div');
    t.className = 'toast' + (act ? ' sundo' : '');
    t.setAttribute('role', 'status');
    const hide = () => {
      t.classList.add('is-out');
      setTimeout(() => t.remove(), 240);
      if (toastOn === t) { toastOn = null; document.body.classList.remove('has-toast'); }   // 留白慢慢收回去（studio.css 的過渡）
    };
    if (act) {
      const text = document.createElement('span'), btn = document.createElement('button');
      text.textContent = msg;
      btn.className = 'text-btn';
      btn.type = 'button';
      btn.textContent = act.label;
      btn.addEventListener('click', () => { clearTimeout(toastTimer); hide(); act.run(); }, { once: true });
      t.append(text, btn);
    } else t.textContent = msg;
    document.body.append(t);
    // 提示佔的高度：離視窗底的距離＋自己的高度＋12 的間隔。換一則提示時只放大不縮小（縮小的話，捲在留白裡的頁面會跳一下）
    const b = document.body, had = toastOn ? parseFloat(b.style.getPropertyValue('--toast-room')) || 0 : 0;
    b.style.setProperty('--toast-room', Math.max(had, Math.ceil((parseFloat(getComputedStyle(t).bottom) || 0) + t.offsetHeight + 12)) + 'px');
    b.classList.add('has-toast');
    toastOn = t;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hide, act ? 6000 : readMs(msg));
  }

  /* ---------- 資料 ---------- */
  let me = null;   // GET /api/creator/me：{ application, creator, rules }
  // 每一頁的資料，還沒讀到是 null。pg：頁面現在的狀態（總覽的「要注意的事」用）；posts：自己的貼文。
  // 業主版-FR-026：sales 收費方式 { sales 開關, counts 影響說明的數字 }（GET、PUT /api/creator/sales）；
  // sale 每個販售中的方案現在賣哪幾種（方案代號 → { month, year, life }，不賣是 null；創作者頁 /api/creators/代號 的方案，後台照開關算好的）；
  // custom 給我的客製請求 { items, next, range 能報的價錢範圍 }
  const D = { plans: null, videos: null, fans: null, followers: null, money: null, income: null, pg: null, posts: null, sales: null, sale: null, custom: null };
  const money = (n) => (SITE.money ? SITE.money(n) : num(n));
  // 表單裡填的錢（元，最多兩位小數）→ 分；空的是 null，不合格式是 undefined
  const centsOf = (v) => { const t = String(v || '').trim().replace(/[,\s]/g, ''); if (!t) return null; const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : undefined; };
  const yuan = (n) => (n == null ? '' : (n / 100).toFixed(2).replace(/\.00$/, ''));
  // plan：正在修改的方案；adding：「新增方案」展開著；rules：哪幾頁的「規則說明」展開著；armed：等著按第二下的那一顆（刪貼文、婉拒、交付）{ key, timer }
  // 業主版-FR-026：saving 正在存的收費方式開關（代號 → 最後要變成的開或關；存好之前畫面照它畫，存的中間又按了就換成新的）；sideDirty 側欄要重畫（「客製」那一段多了或少了）；
  // req 客製頁展開著表單的那一筆 { id, mode: quote 報價 | decline 婉拒 | deliver 交付 }；full 需求展開全文的那幾筆；ended「已結束」展開著；
  // deliv 每一筆可以交付的影片（請求代號 → 清單，讀取中是 null）；pick 每一筆選了哪一支要交付；lift 剛處理完、正要搬到別的分組的那一筆
  const ui = { view: '', plan: null, adding: false, rules: new Set(), armed: null, saving: new Map(), sideDirty: false, req: null, full: new Set(), ended: false, deliv: {}, pick: {}, lift: null };
  const keep = (out) => { me = { ...out, rules: me.rules }; };        // 改了資料之後後台回的「我」沒有規則，沿用原本的
  const creator = () => (me && me.creator && me.creator.status === 'active' ? me.creator : null);
  // 收費方式的開關（業主版-FR-026）：/api/creator/me 帶的那一份；存過之後換成後台回的新的（setSales）
  const sw = () => (me && me.creator && me.creator.sales) || {};
  function setSales(out) { D.sales = out; if (me && me.creator) me.creator.sales = out.sales; syncCustom(); }

  const Page = () => window.StudioPage;   // 「頁面」（頁面編輯器，site/js/studio-page.js，比這一支先載入）
  const VIEWS = {
    home: { name: '總覽', icon: 'grid', render: renderHome, load: loadHome },
    // 頁面編輯器自己畫的標題還叫「版面」（那一支下一輪才改）：在這裡換成「頁面」
    page: { name: '頁面', icon: 'layout', render: () => Page().render().replace('<h1>版面</h1>', '<h1>頁面</h1>'), load: () => Page().load() },
    videos: { name: '影片', icon: 'film', render: renderVideos, load: loadVideos },
    posts: { name: '貼文', icon: 'note', render: renderPosts, load: loadPosts },
    custom: { name: '客製', icon: 'sparkle', render: renderCustom, load: loadCustom },   // 業主版-FR-026：客製影片開著或有請求時才在「內容」裡（syncCustom）
    plans: { name: '方案', icon: 'layers', render: renderPlans, load: loadPlans },
    levels: { name: '等級', icon: 'up', render: renderLevels },
    fans: { name: '支持者', icon: 'people', render: renderFans, load: loadFans },
    followers: { name: '追蹤者', icon: 'heart', render: renderFollowers, load: loadFollowers },
    earnings: { name: '收入', icon: 'wallet', render: renderEarnings, load: loadMoney },
    pricing: { name: '收費方式', icon: 'toggle', render: renderPricing, load: loadPricing },   // 業主版-FR-026
  };
  // 五個目的地（業主版-FR-023）：手機底部的五格；電腦的側欄把每一組裡的頁面列出來。
  // last：這一組上次看的是哪一頁（手機再按那一格，回到上次的那一頁）
  // 業主版-FR-026：「收入」多一段「收費方式」（按「收入」照舊先開收入）；「內容」在客製影片開著或有請求時多一段「客製」（syncCustom）
  const DESTS = [
    { key: 'home', name: '總覽', icon: 'grid', views: ['home'] },
    { key: 'page', name: '頁面', icon: 'layout', views: ['page'] },
    { key: 'content', name: '內容', icon: 'film', views: ['videos', 'posts'] },
    { key: 'members', name: '會員', icon: 'people', views: ['plans', 'levels', 'fans', 'followers'] },
    { key: 'earnings', name: '收入', icon: 'wallet', views: ['earnings', 'pricing'] },
  ];
  const destOf = (view) => DESTS.find((d) => d.views.includes(view)) || DESTS[0];
  const liveUrl = (c) => `creator.html?id=${encodeURIComponent(c.id)}`;
  // 「內容」那一組要不要有「客製」（業主版-FR-026，規格第 7.1 節）：客製影片開著，或有過請求（關掉之後，進行中的照常處理）。
  // 多了或少了：記下側欄與分段切換要重畫（ui.sideDirty，下一次重畫時一起換）
  function syncCustom() {
    const c = me && me.creator, d = DESTS.find((x) => x.key === 'content');
    const want = !!(c && ((c.sales && c.sales.custom) || (c.custom && c.custom.all > 0)));
    if (want === d.views.includes('custom')) return;
    d.views = want ? ['videos', 'posts', 'custom'] : ['videos', 'posts'];
    if (!want && d.last === 'custom') d.last = 'videos';
    ui.sideDirty = true;
  }
  // 重新問一次「我」（業主版-FR-026）：客製請求的數字（總覽的「要注意的事」、「內容」要不要有「客製」）與收費方式的開關
  async function refreshMe() {
    const out = await api('GET', '/me');
    if (!(out.creator && out.creator.status === 'active' && me && me.creator)) return;
    me.creator.custom = out.creator.custom;
    me.creator.sales = out.creator.sales;
    syncCustom();
  }

  /* ---------- 側欄（電腦）、上方一列與底部五格（手機） ---------- */
  function renderSide() {
    const c = creator();
    ui.sideDirty = false;
    // 每一項、小標題、選取底色都有自己的過渡名字（段 2 對手檢查）：「客製」多了或少了、整個側欄重畫時，其他項目形變到新的位置，
    // 「客製」淡入（或淡出）、選取底色滑過去；不是新舊兩份側欄疊在一起交叉淡化。手機不顯示側欄，這些名字不會被拍下來
    const item = (k, more = '') => `<a class="nav__item${more}${ui.view === k ? ' is-on' : ''}" href="#/${k}" data-view="${k}" style="view-transition-name:snav-${k}">${ic(VIEWS[k].icon)}${esc(VIEWS[k].name)}</a>`;
    // 一組只有一頁的（總覽、頁面）直接是一項；有好幾頁的（內容、會員）是小標題加底下每一頁。
    // 「收入」排在「會員」那一組後面：上面多留一點（nav__item--apart），看得出它不屬於上一組。
    // 「收入」那一組（收入、收費方式，業主版-FR-026）不加小標題：第一項就叫「收入」，再寫一次小標題是重複的
    const group = (d, i) => {
      const apart = i && DESTS[i - 1].views.length > 1 ? ' nav__item--apart' : '';
      if (d.views.length === 1) return item(d.key, apart);
      if (VIEWS[d.views[0]].name === d.name) return d.views.map((k, j) => item(k, j ? '' : apart)).join('');
      return `<span class="nav__label" style="view-transition-name:snav-l-${d.key}">${d.name}</span>` + d.views.map((k) => item(k)).join('');
    };
    $('#side').innerHTML = `
      <a class="brand" href="index.html">OO影視站<small>創作者後台</small></a>
      ${c ? `<nav class="nav" aria-label="創作者後台選單"><span class="nav__ink" style="view-transition-name:snav-ink"></span>
        ${DESTS.map(group).join('')}
      </nav>` : ''}
      <div class="side__foot">
        ${c ? `<a class="nav__item" href="${liveUrl(c)}">${ic('out')}看線上的頁面</a>` : ''}
        <a class="nav__item" href="index.html">${ic('home')}回到網站</a>
      </div>`;
    placeInk(false);
    // 手機上方那一列：左邊回網站（在「頁面」時改成回後台，見 markChrome）、中間這一頁的名稱、右邊看線上的頁面
    $('#sbar').innerHTML = `
      <a class="sbar__back" id="sbar-back" href="index.html" aria-label="回到網站">${ic('chevL')}<span>回網站</span></a>
      <strong class="sbar__title" id="sbar-title">創作者後台</strong>
      ${c ? `<a class="sbar__live" id="sbar-live" href="${liveUrl(c)}" aria-label="看線上的頁面" title="看線上的頁面">${ic('out')}</a>` : '<span></span>'}`;
    // 手機底部五格：樣子和網站的底部選單一樣（glass.css 的 .dock）。不是創作者（只有一段說明）時不顯示
    const dock = $('#sdock');
    dock.hidden = !c;
    dock.innerHTML = c ? DESTS.map((d) => `<a class="dock__item" href="#/${d.last || d.views[0]}" data-dest="${d.key}">${ic(d.icon)}${d.name}</a>`).join('') : '';
  }
  // 上方那一列與底部五格跟著現在這一頁：哪一格亮著、中間的名稱、左邊回哪裡
  function markChrome(view) {
    const d = destOf(view);
    $$('#sdock .dock__item').forEach((a) => {
      const on = a.dataset.dest === d.key;
      a.classList.toggle('is-on', on);
      if (on) { a.setAttribute('aria-current', 'page'); a.setAttribute('href', '#/' + view); } else a.removeAttribute('aria-current');
    });
    const title = $('#sbar-title'), back = $('#sbar-back');
    if (title) title.textContent = d.name;
    if (back) {
      const editing = view === 'page';
      back.setAttribute('href', editing ? '#/home' : 'index.html');
      back.setAttribute('aria-label', editing ? '回到後台的總覽' : '回到網站');
      back.lastElementChild.textContent = editing ? '後台' : '回網站';
    }
  }
  // 「內容」「會員」最上面的分段切換（手機才顯示：電腦的側欄已經把每一頁列出來了）
  const subHtml = (d, view) => (d.views.length > 1 ? `<div class="seg ssub" id="ssub" data-name="ssub" data-dest="${d.key}" role="tablist" aria-label="${d.name}"><span class="seg__blob"></span>${d.views.map((k) => `<button class="seg__item${k === view ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${k === view}">${VIEWS[k].name}</button>`).join('')}</div>` : '');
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
  }

  /* ---------- 換頁：先用手上的資料畫出來（沒有就寫「讀取中」），再向後台要最新的，到了再換上 ---------- */
  let want = '';   // 最後一次要去的那一頁。和 ui.view 分開記：過渡要等下一格畫面才換上，連按兩次時 ui.view 還是舊的
  function go(view) {
    // 不認得的、現在不在任何一組裡的（「客製」沒開、也沒有請求時，業主版-FR-026）：開「總覽」
    if (!VIEWS[view] || !DESTS.some((d) => d.views.includes(view))) view = 'home';
    const first = !want, from = want;
    if (view === want) return;
    want = view;
    const d = destOf(view);
    d.last = view;
    $$('#side .nav__item[data-view]').forEach((a) => a.classList.toggle('is-on', a.dataset.view === view));
    placeInk(!first);
    // 同一組裡換頁、卻不是按分段切換來的（例如瀏覽器的上一頁）：替它按一下，底色才會滑過去
    const tab = !first && destOf(from) === d ? $(`#ssub .seg__item[data-value="${view}"]`) : null;
    if (tab && !tab.classList.contains('is-on')) tab.click();
    if (from === 'page') Page().leave();
    const change = () => {
      ui.view = view;
      ui.plan = null; ui.adding = false; ui.req = null;
      disarm();
      // 「客製」那一段多了或少了（業主版-FR-026）：側欄重畫，分段切換也整條換掉
      const dirty = ui.sideDirty;
      if (dirty) renderSide();
      document.body.dataset.studio = view;   // 不用 data-view：管理端的樣式看到 data-view="videos" 會替編輯面板留位置
      markChrome(view);
      const html = VIEWS[view].render(), sub = $('#ssub'), body = $('#sview');
      // 同一組裡換頁（影片 ↔ 貼文…）：分段切換留著（它的底色才會滑過去），只換下面的內容
      if (sub && body && sub.dataset.dest === d.key && !dirty) body.innerHTML = html;
      else $('#view').innerHTML = subHtml(d, view) + `<div class="sview" id="sview">${html}</div>`;
      afterRender();
      scrollTo({ top: 0, behavior: 'instant' });
    };
    if (first) change(); else morph(change);
    const load = VIEWS[view].load;
    if (load) load(from).then(() => { if (ui.view === view && want === view) refresh(); }).catch((e) => { toast(e.message); });
  }
  // 側欄、底部五格、分段切換跟著「客製」那一段多了或少了重畫（業主版-FR-026；ui.sideDirty 是 syncCustom 記的）
  function redrawSide() {
    if (!ui.sideDirty) return;
    renderSide();
    markChrome(ui.view);
    const sub = $('#ssub'), d = destOf(ui.view);
    if (sub && sub.dataset.dest === d.key) sub.outerHTML = subHtml(d, ui.view);
    if (window.Seg) Seg.init($('#view'));
  }
  // 重畫現在這一頁。正在打字的欄位（有代號的，例如發文框）重畫之後把游標放回去；收費方式的開關（業主版-FR-026）也是：用鍵盤切換之後焦點還在那一列
  function refresh() {
    return morph(() => {
      const body = $('#sview');
      if (!body) return;
      redrawSide();
      const a = document.activeElement, at = a && a.id && body.contains(a) && ('selectionStart' in a || a.matches('[data-sale-sw]')) ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
      body.innerHTML = VIEWS[ui.view].render();
      afterRender();
      const el = at && document.getElementById(at.id);
      if (el) { el.focus({ preventScroll: true }); if (at.s != null) try { el.setSelectionRange(at.s, at.e); } catch { /* 這種欄位不能設游標 */ } }
    });
  }
  function afterRender() {
    if (window.Seg) Seg.init($('#view'));
    if (ui.view === 'page') Page().mount();
    $$('[data-sortable]', $('#view')).forEach(sortable);
  }
  const loading = '<div class="empty">讀取中…</div>';
  // 列表前的說明（業主版-FR-023）：一行重點＋一顆「規則說明」，按了展開全文（再按收起來）。展開著的那幾頁記在 ui.rules，重畫之後還開著
  function ruleBox(key, line, full) {
    const open = ui.rules.has(key);
    return `<div class="srule">
      <div class="srule__top"><p class="lead">${line}</p><button class="text-btn srule__btn" type="button" data-rule="${key}" aria-expanded="${open}" aria-controls="rule-${key}">規則說明${ic('chevD')}</button></div>
      <div class="fold${open ? '' : ' is-closed'}" id="rule-${key}"><div${open ? '' : ' inert'}><div class="srule__body">${full.map((t) => `<p>${t}</p>`).join('')}</div></div></div>
    </div>`;
  }
  // 會把東西刪掉、不能復原的按鈕要按兩次：第一下變紅、字換成「再按一次…」，3 秒內再按才真的做（記的是動作，清單重畫也還在）
  // 業主版-FR-026：按鈕帶 data-warn（一段收著的說明的代號）時，第一下同時展開那段說明，寫清楚後果（婉拒、交付）；字比較多，等 6 秒
  const warnOf = (b) => (b && b.dataset.warn ? document.getElementById(b.dataset.warn) : null);
  function disarm() {
    if (!ui.armed) return;
    clearTimeout(ui.armed.timer);
    const b = $(`[data-arm="${ui.armed.key}"]`);
    if (b) { b.classList.remove('is-armed'); b.textContent = ui.armed.text; const w = warnOf(b); if (w) setFold(w, false); }
    ui.armed = null;
  }
  function twice(btn, key, ask, run) {
    if (ui.armed && ui.armed.key === key) { disarm(); run(); return; }
    disarm();
    const w = warnOf(btn);
    ui.armed = { key, text: btn.textContent, timer: setTimeout(disarm, w ? 6000 : 3000) };
    btn.classList.add('is-armed');
    btn.textContent = ask;
    if (w) { setFold(w, true); reveal(w, btn); }   // 說明把按鈕往下推：被底部擋住的話捲上來，第二下按得到
  }
  // 業主版-FR-026：展開的那一段（客製的表單、按第一下多出來的後果說明）長完之後，要看的東西被底部五格（電腦是視窗底）擋住時，慢慢捲上來。
  // 不捲過頭：那一段的頂端最多停在上方那一列底下，再留 56 給打開它的那一排按鈕
  function reveal(fold, el) {
    let t = 0;
    const go = (e) => {
      if (e && (e.target !== fold || e.propertyName !== 'grid-template-rows')) return;
      fold.removeEventListener('transitionend', go);
      clearTimeout(t);
      if (!fold.isConnected || fold.classList.contains('is-closed')) return;
      const shown = (x) => !!x && getComputedStyle(x).display !== 'none', dock = $('#sdock'), bar = $('#sbar');
      const bottom = shown(dock) ? dock.getBoundingClientRect().top - 12 : innerHeight - 16;
      const top = (shown(bar) ? bar.getBoundingClientRect().bottom : 0) + 16 + 56;
      const by = Math.min((el && el.isConnected ? el : fold).getBoundingClientRect().bottom - bottom, fold.getBoundingClientRect().top - top);
      if (by > 0) scrollBy({ top: by, behavior: reduce.matches ? 'instant' : 'smooth' });
    };
    fold.addEventListener('transitionend', go);
    t = setTimeout(go, 480);   // 已經開著（只換了裡面的內容）、或不跑過渡時，照樣看一次
  }
  // 客製頁的一筆搬到別的分組之後（段 2 對手檢查）：被底部五格（電腦是視窗底）、剛跳出來的提示或上方那一列擋住時，慢慢捲到看得到。
  // 收進收著的「已結束」的那一筆看不到，不捲；比畫面還高的，頂端停在上方那一列底下
  function seeRow(id) {
    const el = $(`[data-req="${CSS.escape(id)}"]`);
    if (!el || el.closest('.fold.is-closed')) return;
    const shown = (x) => !!x && getComputedStyle(x).display !== 'none', dock = $('#sdock'), bar = $('#sbar'), note = $('.toast:not(.is-out)');
    const bottom = Math.min(shown(dock) ? dock.getBoundingClientRect().top - 12 : innerHeight - 16, note ? note.getBoundingClientRect().top - 12 : Infinity);
    const top = (shown(bar) ? bar.getBoundingClientRect().bottom : 0) + 16;
    const r = el.getBoundingClientRect();
    const by = r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : r.top < top ? r.top - top : 0;
    if (by) scrollBy({ top: by, behavior: reduce.matches ? 'instant' : 'smooth' });
  }

  /* ==========================================================
     總覽（業主版-FR-023）：一排數字、要注意的事、常用動作、最近的收入
     金額只用後台回的現成數字（和「收入」頁那四格同一個來源 /api/creator/earnings），不在瀏覽器裡自己加總
     ========================================================== */
  let homeReady = false;   // 總覽要的資料讀過一輪了沒（還沒的時候「要注意的事」寫讀取中，不能先寫「沒有要處理的事」）
  const pageState = (o) => ({ locked: !!o.locked, lockNote: o.lockNote || '', hasDraft: !!o.hasDraft, changes: o.changes || 0, liveAt: o.liveAt || null });
  async function loadHome(from) {
    // 每一塊各自讀：其中一塊讀不到，其他的照樣顯示
    const out = await Promise.allSettled([
      loadMoney(), loadFans(), loadFollowers(), loadVideos(),   // loadVideos 也讀收費方式的數字（業主版-FR-026：「方案現在沒有在賣」看它）
      api('GET', '/page').then((o) => { D.pg = pageState(o); }),   // 頁面的狀態：和頁面編輯器讀同一個網址，這裡只讀
      refreshMe(),   // 客製請求的數字（業主版-FR-026）：等你回覆、要交付
    ]);
    homeReady = true;
    // 剛從「頁面」過來：離開時才送出的草稿可能比上面那一次讀取晚到，過一下再讀一次頁面的狀態
    if (from === 'page') setTimeout(() => api('GET', '/page').then((o) => { const next = pageState(o); if (JSON.stringify(next) !== JSON.stringify(D.pg)) { D.pg = next; if (ui.view === 'home') refresh(); } }).catch(() => {}), 1500);
    const bad = out.find((r) => r.status === 'rejected');
    if (bad) toast(bad.reason.message);
  }
  // 要注意的事：有才列。每一條帶到處理它的那一頁
  function todos() {
    const list = [], pg = D.pg, c = me.creator, s = sw(), cu = c.custom || {};
    if (pg && pg.locked) list.push({ key: 'locked', to: 'page', title: '業主暫時鎖住了頁面的編輯', text: pg.lockNote ? '業主的說明：' + pg.lockNote : '有問題請聯絡網站的業主。' });
    else if (pg && pg.lockNote) list.push({ key: 'reset', to: 'page', title: '業主把你的頁面退回了預設的樣子', text: '業主的說明：' + pg.lockNote });
    if (pg && !pg.locked && pg.hasDraft && pg.changes > 0) list.push({ key: 'draft', to: 'page', title: `頁面有 ${pg.changes} 處還沒發佈`, text: '觀眾現在看到的還是上一次發佈的樣子，到「頁面」按「發佈」才會換上。' });
    // 客製影片（業主版-FR-026）：數字是 /api/creator/me 的（等回覆、要交付）
    if (cu.pending > 0) list.push({ key: 'custom-reply', to: 'custom', title: `${cu.pending} 個客製請求等你回覆`, text: '報價，或寫原因婉拒。' });
    if (cu.paid > 0) list.push({ key: 'custom-deliver', to: 'custom', title: `${cu.paid} 支客製影片要交付`, text: '粉絲付款、業主確認了。做好之後到「客製」交付。' });
    // 方案（業主版-FR-026）：門檻費或訂閱制開著，照開關卻一個方案都不賣（數字是後台算好的 counts.sellable）。兩種都關著是創作者自己選的，不提醒
    if ((s.gate || s.sub) && D.sales && D.sales.counts.sellable === 0) list.push({ key: 'plans', to: 'plans', title: '方案現在沒有在賣', text: '照現在的收費方式，觀眾買不到任何方案。開一個方案，或替方案填上開著的那種買法的價錢。' });
    if (!String(c.payout || '').trim()) list.push({ key: 'payout', to: 'earnings', title: '還沒填收款資料', text: '結算的時候，業主照收款資料付款給你。' });
    // 影片：只看不是客製專屬的（客製專屬只有買到的人看得到，不算「不用付費」）；單片解鎖關著時不提它
    const vids = D.videos ? D.videos.filter((v) => v.visibility !== 'custom') : [];
    if (vids.length && !vids.some((v) => v.visibility === 'plan' || v.visibility === 'paid')) list.push({ key: 'videos', to: 'videos', title: s.single === false ? '影片都還沒設定方案' : '影片都還沒設定方案或單片解鎖', text: '現在每一支都不用付費就能看。' });
    return list;
  }
  function renderHome() {
    const m = D.money, f = D.fans, fo = D.followers, inc = D.income, c = me.creator, list = homeReady ? todos() : null;
    const cell = (key, label, value, to, more = '') => `<a class="smoney__item${more}" href="#/${to}" data-num="${key}"><span>${label}</span><b>${value}</b></a>`;
    return `
      <div class="head shome__head"><h1>總覽</h1><span class="note">${esc(c.name)}</span></div>
      <div class="smoney shome__nums">
        ${cell('net', '我的實收（累計）', m ? money(m.net) : '…', 'earnings')}
        ${cell('unsettled', '還沒結算', m ? money(m.unsettled) : '…', 'earnings', ' is-key')}
        ${cell('fans', '支持者', f ? `${num(f.items.length)}${f.next ? '+' : ''}` : '…', 'fans')}
        ${cell('followers', '追蹤者', fo ? num(fo.total) : '…', 'followers')}
      </div>
      <h2 class="shead">要注意的事</h2>
      ${!list ? '<p class="lead" id="todo-wait">讀取中…</p>' : !list.length ? '<p class="lead" id="todo-none">目前沒有要處理的事。</p>'
        : `<div class="stodos">${list.map((t) => `<a class="stodo" href="#/${t.to}" data-todo="${t.key}"><span class="stodo__text"><b>${esc(t.title)}</b><small>${esc(t.text)}</small></span>${ic('chevR')}</a>`).join('')}</div>`}
      <h2 class="shead">常用動作</h2>
      <div class="sacts">
        <a class="btn btn--primary btn--sm" href="#/posts" data-go="post">發一則貼文</a>
        <a class="btn btn--ghost btn--sm" href="#/page" data-go="page">編輯頁面</a>
        <a class="btn btn--ghost btn--sm" href="${liveUrl(c)}" data-go="live">看線上的頁面</a>
      </div>
      <div class="shead shead--row"><h2>最近的收入</h2>${inc && inc.items.length ? '<a class="text-btn" href="#/earnings" data-go="earnings">看全部</a>' : ''}</div>
      ${!inc ? '<p class="lead">讀取中…</p>' : !inc.items.length ? '<p class="lead">還沒有收入。觀眾買方案、單片解鎖影片、付客製影片或打賞，業主確認收款之後會出現在這裡。</p>'
        : `<div class="members sfans">${inc.items.slice(0, 3).map(incomeRow).join('')}</div>`}`;
  }

  /* ==========================================================
     貼文（業主版-FR-023）：發文、自己的貼文、刪除。用的是對外頁面上那一套網址（site/js/creator.js 的貼文那一段）：
     發文 POST /api/creator/posts、刪除 DELETE /api/creator/posts/代號、清單 GET /api/creators/我的代號/posts[?cursor]
     ========================================================== */
  const POST_MAX = 2000;
  let typed = '';   // 發文框裡打到一半的字（換到別頁再回來還在）
  const charCount = (s) => [...String(s || '').trim()].length;
  const postsUrl = (cursor) => `/api/creators/${encodeURIComponent(me.creator.id)}/posts${cursor ? '?cursor=' + encodeURIComponent(cursor) : ''}`;
  async function loadPosts() { const out = await call('GET', postsUrl()); D.posts = { items: out.items || [], next: out.next || null }; }
  // 什麼時候發的：一分鐘內「剛剛」、一小時內「幾分鐘前」、一天內「幾小時前」，再早寫日期（照這台裝置的時區）
  function ago(iso) {
    const t = Date.parse(iso), d = Date.now() - t;
    if (!(d >= 0)) return day(iso);
    if (d < 60e3) return '剛剛';
    if (d < 3600e3) return `${Math.floor(d / 60e3)} 分鐘前`;
    if (d < 86400e3) return `${Math.floor(d / 3600e3)} 小時前`;
    return day(new Date(t - new Date(t).getTimezoneOffset() * 60e3).toISOString());
  }
  function postRow(p) {
    const armed = ui.armed && ui.armed.key === 'post:' + p.id;
    return `<article class="spost" data-post="${esc(p.id)}" style="view-transition-name:spost-${esc(p.id)};view-transition-class:row">
      <header class="spost__head"><time datetime="${esc(p.at)}" title="${esc(String(p.at).slice(0, 16).replace('T', ' '))}">${esc(ago(p.at))}</time>${p.comments ? `<span>留言 ${num(p.comments)}</span>` : ''}
        <button class="text-btn spost__del${armed ? ' is-armed' : ''}" type="button" data-post-del="${esc(p.id)}" data-arm="post:${esc(p.id)}">${armed ? '再按一次刪除' : '刪除'}</button></header>
      <div class="spost__body">${window.PageKit ? window.PageKit.richHtml(p.body) : esc(p.body)}</div>
    </article>`;
  }
  function renderPosts() {
    const p = D.posts, n = charCount(typed);
    return `
      <div class="head"><h1>貼文</h1><span class="note">${p ? `${p.items.length}${p.next ? '+' : ''} 則` : '讀取中…'}</span></div>
      <form class="spform" id="spost-form" novalidate>
        <label class="sfield"><span>發一則貼文<i id="spost-count"${n > POST_MAX ? ' class="is-over"' : ''}>${num(n)} / ${num(POST_MAX)}</i></span>
          <textarea class="area" id="spost-body" rows="4" placeholder="想跟大家說什麼？**粗體**、每行開頭打「- 」是清單、[文字](https://網址) 是連結">${esc(typed)}</textarea></label>
        <div class="spform__foot"><span>所有人都看得到，會出現在你的頁面上。</span><button class="btn btn--primary btn--sm" id="spost-go" type="submit"${n && n <= POST_MAX ? '' : ' disabled'}>發文</button></div>
      </form>
      ${!p ? loading : !p.items.length ? '<div class="empty">還沒有貼文。發的第一則會出現在這裡。</div>'
        : `<div class="sposts">${p.items.map(postRow).join('')}</div>${p.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-act="more-posts">看更早的貼文</button></div>' : ''}`}`;
  }
  async function sendPost() {
    const go = $('#spost-go'), n = charCount(typed);
    if (!go || go.dataset.busy || !n || n > POST_MAX) return;
    go.dataset.busy = '1';
    go.disabled = true;
    try {
      const { post } = await api('POST', '/posts', { body: typed });
      // 過渡開始前先清空發文框：不然框裡的舊字和提示文字會在過渡裡疊在一起
      typed = '';
      const box = $('#spost-body');
      if (box) box.value = '';
      D.posts = { items: [{ ...post, comments: 0 }, ...(D.posts ? D.posts.items : [])], next: D.posts ? D.posts.next : null };
      toast('已發文，所有人都看得到');
      refresh();
    } catch (e) {
      toast(e.message);
      const g = $('#spost-go');
      if (g) { delete g.dataset.busy; g.disabled = !charCount(typed) || charCount(typed) > POST_MAX; }
    }
  }
  async function dropPost(id) {
    try {
      await api('DELETE', '/posts/' + encodeURIComponent(id));
      if (D.posts) D.posts = { items: D.posts.items.filter((p) => p.id !== id), next: D.posts.next };
      toast('貼文已刪除');
    } catch (e) { toast(e.message); }
    refresh();
  }
  async function morePosts(btn) {
    if (!D.posts || !D.posts.next) return;
    btn.disabled = true;
    try {
      const out = await call('GET', postsUrl(D.posts.next));
      const seen = new Set(D.posts.items.map((p) => p.id));
      D.posts = { items: D.posts.items.concat((out.items || []).filter((p) => !seen.has(p.id))), next: out.next || null };
    } catch (e) { toast(e.message); }
    refresh();
  }

  /* ---------- 還沒登入、還不是創作者、審核中、被停權：只寫一段說明與該去哪裡 ---------- */
  function gateHtml(kind) {
    const T = {
      guest: ['創作者後台', '登入之後，才能管理你的創作者頁。請先回到網站登入，再從帳號選單的「創作者後台」進來。', '<a class="btn btn--primary" href="index.html">回到網站登入</a>'],
      none: ['你還不是創作者', '在網站上申請成為創作者，業主審核通過之後，這裡就會打開。', '<a class="btn btn--primary" href="creators.html#join">去申請</a>'],
      pending: ['申請審核中', '你的申請已經送出，業主審核通過之後，這裡就會打開。', '<a class="btn btn--ghost" href="index.html">回到網站</a>'],
      suspended: ['創作者身分目前被停權', '這段時間不能管理方案與影片。有問題請聯絡網站的業主。', '<a class="btn btn--ghost" href="index.html">回到網站</a>'],
      error: ['暫時讀不到', '請稍後再重新整理這一頁。', ''],
    }[kind];
    return `<section class="studio-gate"><h1>${T[0]}</h1><p class="lead">${T[1]}</p>${T[2]}</section>`;
  }

  /* ==========================================================
     方案：由低到高；拖曳換順序；新增、修改、停售、恢復販售
     ========================================================== */
  async function loadPlans() {
    const [p] = await Promise.all([api('GET', '/plans'), loadSale()]);
    D.plans = p.items;
  }
  // 收費方式的開關與數字（/api/creator/sales），加上每個販售中的方案現在賣哪幾種（業主版-FR-026）：
  // 用創作者頁 /api/creators/我的代號 的方案（後台照開關算好的 saleOf 結果，不賣是 null），畫面不另外判斷。回傳有沒有變
  async function loadSale() {
    const [s, v] = await Promise.all([api('GET', '/sales'), call('GET', '/api/creators/' + encodeURIComponent(me.creator.id))]);
    const before = JSON.stringify([D.sales, D.sale ? [...D.sale] : null]);
    setSales(s);
    D.sale = new Map((v.plans || []).map((p) => [p.id, { month: p.month ?? null, year: p.year ?? null, life: p.life ?? null }]));
    return before !== JSON.stringify([D.sales, [...D.sale]]);
  }
  // 方案那一行說明（業主版-FR-026，規格第 7.1 節）：「門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天 · 單片解鎖打 8 折」。
  // 沒填的那一種不寫（不用訂閱賣的方案 month 是 null，不能寫成 US$0.00）；那一種的開關關著，標「（目前關著）」。
  // 「單片解鎖的影片直接看」（折扣 100%）是持有方案的福利，單片解鎖關著也照樣有效，不標
  function planMeta(p) {
    const s = sw(), off = (on) => (on === false ? '（目前關著）' : '');
    return [p.life ? `門檻費 ${money(p.life)}${off(s.gate)}` : '',
      p.month ? `訂閱 ${money(p.month)} / 30 天${p.year ? ` · ${money(p.year)} / 365 天` : ''}${off(s.sub)}` : '',
      p.buyOff >= 100 ? '單片解鎖的影片直接看' : p.buyOff > 0 ? `單片解鎖打 ${(100 - p.buyOff) / 10} 折${off(s.single)}` : ''].filter(Boolean).join(' · ');
  }
  // 販售中、照開關卻現在不賣的方案（業主版-FR-026）：後台算好的三個價錢（D.sale）都是 null。
  // 普通／VIP 關著、又不是「在賣的那一個」（counts.theOne）寫「分級關著，現在不賣」；其他（例如只填了關著的那一種的價錢）寫「現在不賣」
  function notSold(p) {
    const x = p.status === 'active' && D.sale ? D.sale.get(p.id) : null;
    if (!x || x.month != null || x.year != null || x.life != null) return '';
    const one = D.sales && D.sales.counts.theOne;
    return sw().tiers === false && one && one.id !== p.id ? '分級關著，現在不賣' : '現在不賣';
  }
  // 方案頁最上面一行（業主版-FR-026）：和方案有關的三種收費方式開著沒有，與「改收費方式 ›」。普通／VIP 關著時寫出現在在賣的是哪一個
  function planState() {
    const s = sw(), one = D.sales && D.sales.counts.theOne;
    const part = (name, on) => `<span${on === false ? ' class="is-off"' : ''}>${name}${on === false ? '關著' : '開著'}</span>`;
    const tiers = s.tiers !== false ? '' : !D.sales ? '' : `<p class="sstate__more">普通／VIP 關著：${one ? `只有「${esc(one.name)}」在賣，換順序就換成另一個在賣` : '現在沒有任何方案在賣'}</p>`;
    return `<div class="sstate" style="view-transition-name:sstate"><div class="sstate__text"><p>${[part('門檻費', s.gate), part('訂閱制', s.sub), part('普通／VIP ', s.tiers)].join(' · ')}</p>${tiers}</div>
      <a class="text-btn sstate__go" href="#/pricing">改收費方式 ›</a></div>`;
  }
  // 方案的表單。p 是 null：新增。三個價錢欄一律顯示（不照開關藏，業主版-FR-026）：30 天空著 = 不用訂閱賣（只賣門檻費）；
  // 那一種的開關關著，在欄位標題旁寫出來（價錢可以先填好，開關打開就賣）
  function planForm(p) {
    const k = p ? p.id : 'new', s = sw();
    const offSub = s.sub === false ? '<em class="soff">訂閱制目前關著</em>' : '';
    return `<form class="sform" data-plan-form="${k}" novalidate>
      <div class="sform__grid splan__grid">
        <label class="sfield"><span>名稱</span><input class="input" name="pname" maxlength="30" value="${esc(p ? p.name : '')}" placeholder="例如：普通、VIP"></label>
        <label class="sfield"><span>30 天${offSub}<i>不用訂閱賣就空著</i></span><input class="input" name="month" inputmode="decimal" value="${p && p.month ? yuan(p.month) : ''}"></label>
        <label class="sfield"><span>365 天${offSub}<i>選填</i></span><input class="input" name="year" inputmode="decimal" value="${p && p.year ? yuan(p.year) : ''}" placeholder="不賣就空著"></label>
        <label class="sfield"><span>門檻費${s.gate === false ? '<em class="soff">門檻費目前關著，不會賣</em>' : ''}<i>選填</i></span><input class="input" name="life" inputmode="decimal" value="${p && p.life ? yuan(p.life) : ''}" placeholder="30 天空著時必填"></label>
        <label class="sfield"><span>單片解鎖折扣<i>%，選填</i></span><input class="input" name="buyOff" inputmode="numeric" value="${p && p.buyOff ? p.buyOff : ''}" placeholder="0～100"></label>
      </div>
      <label class="sfield"><span>介紹<i>選填</i></span><textarea class="area" name="about" maxlength="1000" rows="2" placeholder="這個方案多了什麼">${esc(p ? p.about || '' : '')}</textarea></label>
      <p class="sheet__err" data-err role="alert" hidden></p>
      <div class="sform__acts"><button class="btn btn--primary btn--sm" type="submit">${p ? '儲存' : '新增方案'}</button><button class="btn btn--ghost btn--sm" type="button" data-plan-cancel="${k}">取消</button></div>
    </form>`;
  }
  function planRow(p, i) {
    const open = ui.plan === p.id, on = p.status === 'active';
    return `<div class="splan${on ? '' : ' is-retired'}" data-id="${p.id}" style="view-transition-name:sp-${p.id};view-transition-class:row">
      <div class="splan__row">
        <span class="splan__grip" data-grip title="抓著上下拖，換順序">${ic('grip')}</span>
        <span class="order__n">${i + 1}</span>
        <div style="min-width:0"><div class="row__title">${esc(p.name)}</div><div class="row__meta">${esc(planMeta(p))}${notSold(p) ? ` · <span class="soff">${notSold(p)}</span>` : ''}${p.about ? ' · ' + esc(p.about) : ''}</div></div>
        <span class="state"><span class="dot is-${on ? 'published' : 'unpublished'}"></span>${on ? '販售中' : '停售'}</span>
        <div class="member__acts">
          <button class="btn btn--ghost btn--sm" type="button" data-plan-edit="${p.id}" aria-expanded="${open}">修改</button>
          <button class="btn btn--ghost btn--sm" type="button" data-plan-status="${p.id}">${on ? '停售' : '恢復販售'}</button>
        </div>
      </div>
      <div class="fold${open ? '' : ' is-closed'}" data-plan-fold="${p.id}"><div${open ? '' : ' inert'}>${planForm(p)}</div></div>
    </div>`;
  }
  function renderPlans() {
    const R = me.rules.plans, list = D.plans, gate = me.rules.sales && me.rules.sales.life;
    const active = list ? list.filter((p) => p.status === 'active').length : 0;
    return `
      <div class="head"><h1>方案</h1><span class="note">${list ? `${active} 個販售中${list.length > active ? ` · ${list.length - active} 個停售` : ''}` : '讀取中…'}</span><span class="grow"></span>
        <button class="btn btn--ghost btn--sm" type="button" data-act="add-plan" aria-expanded="${ui.adding}" aria-controls="add-fold">${ic('plus')}新增方案</button></div>
      ${planState()}
      ${ruleBox('plans', `由低到高排，高的方案包含低的方案的全部內容。最多 ${R.max} 個販售中的方案。`, [
        '抓著左邊的把手上下拖可以換順序；有人正在用的方案，彼此的高低不能改。',
        `價錢的規則：30 天 ${money(R.minMonth)}～${money(R.maxMonth)}；365 天最多打 ${R.maxYearOff / 10} 折，也不能比 30 天 × 12 貴；門檻費${gate ? ` ${money(gate.min)}～${money(gate.max)}，` : ''}有賣訂閱時不能比 30 天便宜。停售之後，已經買的人照樣用到到期。`,
        '30 天空著就是不用訂閱賣、只賣門檻費：這時 365 天也要空著，門檻費一定要填。',
        '賣哪幾種由「收費方式」決定（門檻費、訂閱制、普通／VIP）：價錢可以先填好，開關打開就馬上開賣。',
        '單片解鎖折扣：持有這個方案（或更高的）的人，單片解鎖你的影片打這個折，例如填 20 是打 8 折；填 100 就是直接看你所有標了解鎖價的影片（方案到期就看不到）。高的方案會用到比它低的方案裡最大的那個折扣。',
      ])}
      <div class="fold${ui.adding ? '' : ' is-closed'}" id="add-fold"><div${ui.adding ? '' : ' inert'}><section class="box splan__new"><h2>新增方案</h2>${planForm(null)}</section></div></div>
      ${!list ? loading : !list.length ? '<div class="empty">還沒有方案。按右上角的「新增方案」開第一個。</div>'
        : `<div class="splans" data-sortable="plans">${list.map(planRow).join('')}</div>`}`;
  }
  // 展開、收起一段表單（修改某個方案、新增方案）：一次只開一段；收起來時裡面的欄位不能被 Tab 選到
  function setFold(fold, open) {
    fold.classList.toggle('is-closed', !open);
    fold.firstElementChild.inert = !open;
  }
  function openPlanForm(key) {
    ui.plan = key === 'new' ? null : key;
    ui.adding = key === 'new';
    $$('[data-plan-fold]').forEach((f) => setFold(f, f.dataset.planFold === ui.plan));
    $$('[data-plan-edit]').forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.planEdit === ui.plan)));
    const add = $('#add-fold');
    if (add) setFold(add, ui.adding);
    const btn = $('[data-act="add-plan"]');
    if (btn) btn.setAttribute('aria-expanded', String(ui.adding));
    const form = key ? $(`[data-plan-form="${key}"]`) : null;
    if (form) {
      form.reset(); $('[data-err]', form).hidden = true; $('input', form).focus({ preventScroll: true });
      // 長完之後被底部五格擋住的話捲上來（和客製頁的表單同一個做法；段 2 對手檢查：手機上最後一個方案的表單長在底部五格後面）
      const fold = key === 'new' ? add : $(`[data-plan-fold="${key}"]`);
      if (fold) reveal(fold);
    }
  }
  const points = (s) => String(s || '').trim().replace(/[,\s]/g, '');
  async function savePlan(form) {
    const k = form.dataset.planForm, f = form.elements, err = $('[data-err]', form);
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const wrong = ['month', 'year', 'life'].find((n) => centsOf(f[n].value) === undefined);
    if (wrong) { show('價錢要填數字，最多兩位小數，例如 3 或 4.99。', f[wrong]); return; }
    const off = points(f.buyOff.value);
    if (off && !/^\d{1,3}$/.test(off)) { show('單片解鎖折扣要填 0～100 的整數。', f.buyOff); return; }
    const body = { name: f.pname.value, about: f.about.value, buyOff: off ? Number(off) : 0 };
    // 三個價錢（業主版-FR-026，規格第 7.1 節）：新增一律三個一起送；修改時和讀到的方案比，都沒變就不送（只改名字、介紹時後台不重新檢查價錢），
    // 有變就三個一起送（空的送 null）。sub：30 天空著 = 不用訂閱賣（這時 365 天要空著、門檻費要填，後台的錯誤指著那一欄）
    const was = k === 'new' ? null : (D.plans || []).find((x) => x.id === k);
    const month = centsOf(f.month.value), year = centsOf(f.year.value), life = centsOf(f.life.value);
    if (!was || month !== (was.month || null) || year !== (was.year || null) || life !== (was.life || null)) Object.assign(body, { month, year, life, sub: month !== null });
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const out = k === 'new' ? await api('POST', '/plans', body) : await api('PATCH', '/plans/' + k, body);
      D.plans = out.items;
      await loadSale().catch(() => {});   // 現在賣哪幾種跟著變（後台算好的），一起換上
      ui.plan = null; ui.adding = false;
      toast(k === 'new' ? `已新增「${body.name.trim()}」` : '已儲存');
      refresh();
    } catch (e) {
      btn.disabled = false;
      show(e.message, e.field === 'name' ? f.pname : e.field && f[e.field]);
    }
  }
  async function setPlanStatus(id) {
    const p = D.plans.find((x) => x.id === id);
    if (!p) return;
    const next = p.status === 'active' ? 'retired' : 'active';
    try {
      D.plans = (await api('PATCH', '/plans/' + id, { status: next })).items;
      await loadSale().catch(() => {});   // 業主版-FR-026：停售、恢復販售之後，現在賣哪幾種、普通／VIP 關著時在賣的那一個跟著變
      // 停售照舊一下就生效；提示裡多一顆「復原」（6 秒內按了就恢復販售，業主版-FR-023）
      if (next === 'retired') toast(`已停售「${p.name}」，已經買的人照樣用到到期`, { label: '復原', run: () => setPlanStatus(id) });
      else toast(`「${p.name}」恢復販售`);
    } catch (e) { toast(e.message); }
    refresh();
  }

  /* ==========================================================
     影片：誰看得到（公開、登入會員、某方案以上、單片解鎖、客製專屬）。改了就生效
     業主版-FR-026：單片解鎖關著時不放「單片解鎖」（這支已經是就照樣放）；已交付的客製影片整排停用（交付之後不能改）
     ========================================================== */
  async function loadVideos() {
    const [v, p, s] = await Promise.all([api('GET', '/videos'), api('GET', '/plans'), api('GET', '/sales')]);
    D.videos = v.items;
    D.plans = p.items;
    setSales(s);   // 單片解鎖關著時最上面那一行的數字（只能單片解鎖的影片有幾支）
  }
  const VIS = [['public', '公開'], ['member', '登入會員'], ['plan', '某方案以上'], ['paid', '單片解鎖'], ['custom', '客製專屬']];
  const STATUS = { new: '還沒上架', draft: '草稿', published: '已上架', unpublished: '已下架' };
  // 最低方案的選項：販售中的；目前指定的方案停售了，也列出來（寫停售）
  function planOptions(cur) {
    return (D.plans || []).filter((p) => p.status === 'active' || p.id === cur)
      .map((p) => `<option value="${p.id}"${p.id === cur ? ' selected' : ''}>${esc(p.name)}以上${p.status === 'active' ? '' : '（停售）'}</option>`).join('');
  }
  // 選了「單片解鎖」、還沒填價錢的影片（業主版-FR-023）：後台不收沒有價錢的單片解鎖，所以這時候其實還沒存。
  // 另外記在這裡（不直接改清單）：清單重畫、後台回新的清單時，那一列照樣標著「填上價錢才會生效」
  const pendingPaid = new Set();
  const isPending = (v) => pendingPaid.has(v.id) && !(v.visibility === 'paid' && v.price != null);
  // 小圖：片庫清單裡的縮圖或橫幅（和管理端同一個來源）。客製專屬的影片不在公開的清單（SITE.byId）裡，
  // 片庫清單另外給創作者本人一份 customs（樣子和 videos 一樣，backend/library.js），從那裡拿（段 2 對手檢查：客製專屬的影片沒有小圖）
  const customCard = (id) => ((window.OO_CATALOG && window.OO_CATALOG.customs) || []).find((x) => x.id === id) || null;
  function picOf(id) {
    const sv = SITE.byId ? SITE.byId(id) : null;
    if (sv && (sv.img || sv.banner)) return sv.img || sv.banner;
    const cv = customCard(id);
    return (cv && (cv.thumb || cv.banner)) || null;
  }
  function videoRow(v) {
    const pic = picOf(v.id);
    const pend = isPending(v), vis = pend ? 'paid' : v.visibility, done = !!v.delivered, name = esc(v.title || '未命名影片');
    const isPlan = vis === 'plan' && !done, priced = !done && (isPlan || vis === 'paid');
    // 單片解鎖的價錢（業主版-FR-017）：「某方案以上」的影片選填（沒有方案的人也可以解鎖這一支），「單片解鎖」的一定要填。改了按 Enter 或離開欄位就存
    const price = priced ? `<label class="svideo__price"><span>解鎖</span><input class="input" data-price="${v.id}" inputmode="decimal" value="${pend || v.price == null ? '' : yuan(v.price)}" placeholder="${isPlan ? '不另外賣' : '填價錢'}" aria-label="「${name}」單片解鎖的價錢"></label>` : '';
    // 單片解鎖關著（業主版-FR-026）：不放這個選項；這支已經是單片解鎖（或正要改成）的照樣放
    const opts = VIS.filter(([k]) => k !== 'paid' || sw().single !== false || vis === 'paid');
    return `<div class="svideo${pend ? ' is-unsaved' : ''}${done ? ' is-locked' : ''}" data-vid="${v.id}" style="view-transition-name:sv-${v.id};view-transition-class:row">
      <div class="mini">${pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : `<span class="mini__none">${ICON('film')}</span>`}</div>
      <div class="svideo__name"><div class="row__title">${name}</div><div class="row__meta">${esc([STATUS[v.status], day(v.createdAt)].filter(Boolean).join(' · '))}</div></div>
      <div class="svideo__set">
        <div class="seg seg--inline" data-name="vis:${v.id}" role="tablist" aria-label="誰看得到「${name}」"><span class="seg__blob"></span>${opts.map(([k, n]) => `<button class="seg__item${vis === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${vis === k}"${done ? ' disabled' : ''}>${n}</button>`).join('')}</div>
        ${isPlan ? `<select class="select svideo__plan" data-min-plan="${v.id}" aria-label="要哪個方案以上">${planOptions(v.minPlan)}</select>` : '<span class="svideo__plan" aria-hidden="true"></span>'}
        ${price}
      </div>
      ${done ? `<p class="svideo__lock">客製：給 ${esc(v.delivered.to || '粉絲')} · 交付之後不能改</p>` : ''}
      ${pend ? `<p class="svideo__warn" role="status">還沒存：填上價錢才會生效。現在還是「${(VIS.find((x) => x[0] === v.visibility) || VIS[0])[1]}」。</p>` : ''}
    </div>`;
  }
  // 單片解鎖關著時最上面一行（業主版-FR-026）：只能單片解鎖的影片有幾支（後台算好的 counts.paidOnly，只算已上架的），與「改收費方式 ›」
  function singleOff() {
    if (sw().single !== false) return '';
    const n = D.sales ? D.sales.counts.paidOnly : null;
    return `<div class="sstate" style="view-transition-name:sstate"><div class="sstate__text"><p>${n ? `單片解鎖關著：只能單片解鎖的 ${num(n)} 支影片，沒買過的人看不到` : '單片解鎖關著：觀眾現在不能單片解鎖影片'}</p></div>
      <a class="text-btn sstate__go" href="#/pricing">改收費方式 ›</a></div>`;
  }
  function renderVideos() {
    const list = D.videos;
    return `
      <div class="head"><h1>影片</h1><span class="note">${list ? `${list.length} 支` : '讀取中…'}</span></div>
      ${singleOff()}
      ${ruleBox('videos', '每支影片誰看得到：公開、登入會員、某方案以上、單片解鎖、客製專屬。改了就生效。', [
        '公開：不用登入就看得到。登入會員：登入的會員都看得到。',
        '某方案以上：那個方案以上的人才看得到。也可以另外標單片解鎖的價錢，沒有方案的人就能解鎖這一支。',
        '單片解鎖：一定要買才看得到，要填上價錢才會生效。買了永久能看。',
        '客製專屬：只有買到它的人看得到（交付給客製影片的那位粉絲）。交付之後不能再改公開程度。有人買過或正在買的影片不能改成客製專屬。',
        '上傳與上架由業主處理。',
      ])}
      ${!list ? loading : !list.length ? '<div class="empty">還沒有影片。業主替你上傳之後，會出現在這裡。</div>'
        : `<div class="svideos">${list.map(videoRow).join('')}</div>`}`;
  }
  async function setVis(id, visibility, minPlan, price) {
    const v = D.videos.find((x) => x.id === id);
    try {
      D.videos = (await api('PATCH', '/videos/' + id, { visibility, minPlan, ...(price !== undefined ? { price } : {}) })).items;
      pendingPaid.delete(id);   // 存進去了：那一列的「填上價錢才會生效」拿掉
      const nv = D.videos.find((x) => x.id === id) || {};
      const p = visibility === 'plan' && D.plans.find((x) => x.id === minPlan);
      const buy = nv.price != null ? `，解鎖 ${money(nv.price)}` : '';
      toast(`「${v ? v.title || '未命名影片' : '這支影片'}」：${visibility === 'paid' ? `要單片解鎖才看得到${buy}` : visibility === 'custom' ? '只有買到它的人看得到（現在誰都看不到）' : p ? `${p.name}以上的方案才看得到${buy}` : visibility === 'member' ? '登入的會員都看得到' : '公開，不用登入就看得到'}`);
    } catch (e) { toast(e.message); }   // 改不成（例如有人買過、正在買，不能改成客製專屬）：照後台的字寫，切換鈕跟著重畫回原本的
    refresh();
  }

  /* ==========================================================
     支持者：花最多的在前；只有暱稱，沒有信箱
     ========================================================== */
  const FANS = 50;
  async function loadFans() { D.fans = await api('GET', `/fans?limit=${FANS}`); }
  function levelText(n) {
    const names = me.creator.levelNames || [];
    return n ? `第 ${n} 級${names[n - 1] ? ' · ' + names[n - 1] : ''}` : '還沒有等級';
  }
  function fanRow(x) {
    const months = Math.floor(x.months || 0);
    // 一列三格：頭像、名字與說明、右邊的方案與金額（手機上右邊那一格上下疊，不會掉到頭像下面；樣式在 studio.css）
    return `<div class="member sfan">
      <span class="avatar">${esc((x.name || '?').slice(0, 1))}</span>
      <div class="sfan__main"><div class="row__title">${esc(x.name)}</div><div class="row__meta">${esc(levelText(x.level))} · ${months ? `訂了 ${months} 個月` : '還沒訂滿一個月'}</div></div>
      <div class="sfan__side"><span class="chip">${esc(x.plan || '沒有方案')}</span><span class="count">花了 ${money(x.spent)}</span></div>
    </div>`;
  }
  function renderFans() {
    const f = D.fans;
    return `
      <div class="head"><h1>支持者</h1><span class="note">${f ? `${f.items.length}${f.next ? '+' : ''} 位` : '讀取中…'}</span></div>
      ${ruleBox('fans', '在你這裡花過錢的觀眾（買方案、單片解鎖、客製影片、打賞都算），花最多的在前。', [
        '右邊寫的是他現在用的方案；只打賞、只單片解鎖或只買客製影片的人寫「沒有方案」。',
        '業主標成已退款的客製影片不算。',
        '這裡只有暱稱：看不到信箱，也看不到他們在其他創作者那裡的資料。',
      ])}
      ${!f ? loading : !f.items.length ? '<div class="empty">還沒有支持者。</div>'
        : `<div class="members sfans">${f.items.map(fanRow).join('')}</div>${f.next ? `<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-act="more-fans">再看 ${FANS} 位</button></div>` : ''}`}`;
  }
  async function moreFans(btn) {
    if (!D.fans || !D.fans.next) return;
    btn.disabled = true;
    try {
      const out = await api('GET', `/fans?limit=${FANS}&offset=${encodeURIComponent(D.fans.next)}`);
      D.fans = { items: D.fans.items.concat(out.items), next: out.next };
    } catch (e) { toast(e.message); }
    refresh();
  }

  /* ==========================================================
     追蹤者（業主版-FR-015）：追蹤我的人，新追蹤的在前；只有暱稱，沒有信箱。
     追蹤是免費的，所以和「支持者」（花過點數、買過方案的人）分開：追蹤了但沒買的人只在這裡
     ========================================================== */
  const FOLLOWERS = 50;
  async function loadFollowers() { D.followers = await api('GET', `/followers?limit=${FOLLOWERS}`); }
  function followerRow(x) {
    return `<div class="member sfan">
      <span class="avatar">${esc((x.name || '?').slice(0, 1))}</span>
      <div class="sfan__main"><div class="row__title">${esc(x.name)}</div><div class="row__meta">${esc(day(x.at))} 開始追蹤</div></div>
      <div class="sfan__side"><span class="chip">${esc(x.plan || '沒有方案')}</span></div>
    </div>`;
  }
  function renderFollowers() {
    const f = D.followers;
    return `
      <div class="head"><h1>追蹤者</h1><span class="note">${f ? `${num(f.total)} 位` : '讀取中…'}</span></div>
      ${ruleBox('followers', '追蹤你的觀眾，新追蹤的在前；有沒有買方案寫在右邊。', [
        '追蹤是免費的：追蹤了但沒花過錢的人只在這裡，不在「支持者」。',
        '這裡只有暱稱：看不到信箱，也看不到他們在其他創作者那裡的資料。',
      ])}
      ${!f ? loading : !f.items.length ? '<div class="empty">還沒有人追蹤你。觀眾在你的創作者頁按「追蹤」，就會出現在這裡。</div>'
        : `<div class="members sfans">${f.items.map(followerRow).join('')}</div>${f.next ? `<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-act="more-followers">再看 ${FOLLOWERS} 位</button></div>` : ''}`}`;
  }
  async function moreFollowers(btn) {
    if (!D.followers || !D.followers.next) return;
    btn.disabled = true;
    try {
      const out = await api('GET', `/followers?limit=${FOLLOWERS}&offset=${encodeURIComponent(D.followers.next)}`);
      D.followers = { items: D.followers.items.concat(out.items), total: out.total, next: out.next };
    } catch (e) { toast(e.message); }
    refresh();
  }

  /* ==========================================================
     收入
     ========================================================== */
  async function loadMoney() { [D.money, D.income] = await Promise.all([api('GET', '/earnings'), api('GET', '/income?limit=30')]); }
  // 收入的種類名稱（業主版-FR-026，規格第 4.5 節）。資料庫裡的值不變
  const KIND = { 'plan-month': '訂閱 30 天', 'plan-year': '訂閱 365 天', 'plan-life': '門檻費', 'plan-upgrade': '方案升級', video: '單片解鎖', tip: '打賞', custom: '客製影片' };
  // 最近的每一筆（業主版-FR-017）：買了什麼、誰買的（只有暱稱）、付多少、我的實收；打賞附留言。
  // 方案的那幾筆寫「方案名（種類）」：訂單標題原本的結尾（「（30 天）」「（買斷）」這些舊字）不用，換成上面的種類名稱。
  // 業主標成已退款的客製影片（void，業主版-FR-026）照樣列出，右邊寫「已退款」（收入的四格數字不算它，後台算好的）
  function incomeRow(x) {
    const v = x.video && SITE.byId ? SITE.byId(x.video) : null, plan = String(x.title || '').replace(/（[^（）]*）$/, '');
    // 沒有片名時訂單標題是通用的那一句：舊的「單買影片」或段 3 換成的「單片解鎖的影片」，都只寫「影片」
    const what = x.kind === 'video' ? `單片解鎖「${v ? SITE.nameOf(v) : x.title && !['單買影片', '單片解鎖的影片'].includes(x.title) ? x.title : '影片'}」`
      : x.kind.startsWith('plan-') ? (plan ? `${plan}（${KIND[x.kind] || '方案'}）` : KIND[x.kind] || '方案')
        : x.kind === 'custom' ? KIND.custom : KIND[x.kind] || x.title;   // 客製影片的訂單標題是寫給粉絲看的「給 某某 的客製影片」，自己的收入只寫種類
    return `<div class="member sfan${x.void ? ' is-void' : ''}">
      <span class="avatar">${esc((x.buyer || '?').slice(0, 1))}</span>
      <div class="sfan__main"><div class="row__title">${esc(what)}</div><div class="row__meta">${esc(x.buyer)} · ${esc(day(x.at))}${x.message ? ' · 「' + esc(x.message) + '」' : ''}</div></div>
      <div class="sfan__side"><span class="chip">${esc(money(x.amount))}</span><span class="count">${x.void ? '已退款' : `實收 ${esc(money(x.net))}`}</span></div>
    </div>`;
  }
  function renderEarnings() {
    const m = D.money, bp = me.creator.commissionBp ?? me.rules.commissionBp, inc = D.income;
    // 收款資料那一張卡在最上面（業主版-FR-023；原本在最下面）
    return `
      <div class="head"><h1>收入</h1><span class="note">${m ? `${num(m.count)} 筆` : '讀取中…'}</span></div>
      ${ruleBox('earnings', `觀眾付的錢扣掉業主的抽成（${bp / 100}%）就是你的實收，每月結算一次。`, [
        '觀眾付給你的錢，要業主確認收款之後才算。',
        '每月結算一次：業主把還沒結算的實收列進付款清單，照你填的收款資料付款給你。',
      ])}
      ${payoutHtml()}
      ${!m ? loading : `<div class="smoney">
        <div class="smoney__item"><span>觀眾付的錢</span><b>${money(m.points)}</b></div>
        <div class="smoney__item"><span>業主抽成</span><b>${money(m.commission)}</b></div>
        <div class="smoney__item"><span>我的實收</span><b>${money(m.net)}</b></div>
        <div class="smoney__item is-key"><span>還沒結算</span><b>${money(m.unsettled)}</b></div>
      </div>`}
      ${inc && inc.items.length ? `<h2 class="shead">最近的收入</h2><div class="members sfans">${inc.items.map(incomeRow).join('')}</div>${inc.next ? `<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-act="more-income">再看 30 筆</button></div>` : ''}` : ''}`;
  }
  async function moreIncome(btn) {
    if (!D.income || !D.income.next) return;
    btn.disabled = true;
    try {
      const out = await api('GET', `/income?limit=30&cursor=${encodeURIComponent(D.income.next)}`);
      D.income = { items: D.income.items.concat(out.items), next: out.next };
    } catch (e) { toast(e.message); }
    refresh();
  }
  // 收款資料（原本在「我的頁面」，業主版-FR-013 搬到這裡）：只有自己和業主看得到，結算時業主照這裡付款
  function payoutHtml() {
    return `<section class="box sbox">
        <form class="sform" id="payout-form" novalidate>
          <label class="sfield"><span>收款資料<i>只有你和業主看得到</i></span><textarea class="area" name="payout" maxlength="500" rows="2" placeholder="例如銀行帳戶，或 USDT 的錢包地址">${esc(me.creator.payout || '')}</textarea></label>
          <p class="sheet__err" data-err role="alert" hidden></p>
          <div class="sform__acts"><button class="btn btn--primary btn--sm" type="submit">儲存</button></div>
        </form>
      </section>`;
  }

  /* ==========================================================
     等級：每一級的名稱與升級分數（業主版-FR-026：原本叫「門檻」，改叫「升級分數」，免得和門檻費混在一起）
     ========================================================== */
  function renderLevels() {
    const R = me.rules.loyalty, c = me.creator, base = R.levels;
    const mine = c.levels, names = c.levelNames || [];
    const [lo, hi] = R.adjust;
    return `
      <div class="head"><h1>等級</h1><span class="note">${mine ? '用我自己的升級分數' : '用全站的升級分數'}</span></div>
      ${ruleBox('levels', '觀眾在你這裡的分數到了升級分數就升一級；每一級的名稱與升級分數可以自己調。', [
        // 後台是「最小的單位（1 分錢）得 1 分」，寫成好懂的「每 1 元得 100 分」；貨幣符號照網站的設定
        `分數 = 花的錢（每 ${esc(money(100).replace(/\.00$/, ''))} 得 100 分）+ 訂閱的月數 × ${num(R.monthPoints)}。`,
        `每一級的升級分數可以在全站預設的 ${lo}%～${hi}% 之間調；調高升級分數，已經升上去的人也不會掉級。`,
      ])}
      <section class="box sbox">
        <form class="sform" id="levels-form" novalidate>
          <div class="slevels">
            <div class="slevels__head" aria-hidden="true"><span>等級</span><span>名稱</span><span>升級分數</span><span>可以調的範圍</span></div>
            ${base.map((b, i) => `<div class="slevels__row">
              <span class="slevels__n">第 ${i + 1} 級</span>
              <input class="input" name="name${i}" maxlength="12" value="${esc(names[i] || '')}" placeholder="沒有名稱" aria-label="第 ${i + 1} 級的名稱">
              <input class="input" name="th${i}" inputmode="numeric" value="${mine ? mine[i] : b}" aria-label="第 ${i + 1} 級的升級分數">
              <span class="slevels__range">${num(Math.ceil((b * lo) / 100))}～${num(Math.floor((b * hi) / 100))}（全站 ${num(b)}）</span>
            </div>`).join('')}
          </div>
          <p class="sheet__err" data-err role="alert" hidden></p>
          <div class="sform__acts"><button class="btn btn--primary btn--sm" type="submit">儲存</button>${mine ? '<button class="btn btn--ghost btn--sm" type="button" data-act="levels-reset">升級分數改回全站的</button>' : ''}</div>
        </form>
      </section>`;
  }
  async function saveLevels(form, reset) {
    const f = form.elements, err = $('[data-err]', form), base = me.rules.loyalty.levels;
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const ths = base.map((_, i) => points(f['th' + i].value));
    const bad = ths.findIndex((t) => !/^\d+$/.test(t));
    if (!reset && bad >= 0) { show('升級分數要填整數。', f['th' + bad]); return; }
    const names = base.map((_, i) => f['name' + i].value.trim());
    const same = ths.every((t, i) => Number(t) === base[i]);
    const body = { levels: reset || same ? null : ths.map(Number), names: names.some(Boolean) ? names : null };
    try {
      keep(await api('PUT', '/levels', body));
      toast(reset ? '升級分數改回全站的了' : '等級已儲存');
      refresh();
    } catch (e) { show(e.message, e.field === 'levels' ? f.th0 : e.field === 'names' ? f.name0 : null); }
  }

  /* ==========================================================
     收費方式（業主版-FR-026，規格第 3、7.1 節）：「收入」的第二段。照腳本的順序五列，每一列整列就是開關（role="switch"），
     按下去馬上存（PUT /api/creator/sales 只送那一個），不給 6 秒復原（再按一次就是復原；五個開關都不改方案資料）。
     每一列下面常駐影響說明與現況（數字都是後台 counts 算好的）；開著的那幾列多一行「設定 ›」。存失敗時開關彈回原位，提示寫後台的原因
     ========================================================== */
  async function loadPricing() { setSales(await api('GET', '/sales')); }
  // [代號, 名字, 一句說明, 「設定 ›」帶到哪一頁]
  const SALE_ROWS = [
    ['gate', '門檻費', '付一次，永久能看某個方案（含以下）的專屬內容', 'plans'],
    ['single', '單片解鎖', '單支影片另外標價，買了永久能看', 'videos'],
    ['custom', '客製影片', '粉絲提出需求，你報價、製作，交付只有他看得到的影片', 'custom'],
    ['tiers', '普通／VIP 方案', '多個等級的方案，高的包含低的', 'plans'],
    ['sub', '訂閱制', '訂閱 30 天、365 天，到期不會自動扣款', 'plans'],
  ];
  const saleOn = (key) => (ui.saving.has(key) ? ui.saving.get(key) : sw()[key] === true);   // 正在存的照要變成的樣子畫
  // 影響說明（規格第 3.4 節）：開著寫「關掉的話：…」，關著寫「已關掉：…」（同一句，改開頭）；N 是 0 的那一段不寫。
  // 門檻費、訂閱制停賣幾個都是後台照現在其他開關算好的（counts.gateStop、subStop、gateLeft，普通／VIP 也算進去）：
  // 訂閱制關掉之後一個都不賣時（門檻費也關著、或沒有方案填門檻費、或沒有方案），不寫「只能用門檻費加入」，改寫「方案一個都不賣」（規格第 3.3 節的說法）；
  // 訂閱中的觀眾是 0 時，這一列只剩這一段，不會變成空的「關掉的話：」
  function impactOf(key, on) {
    const c = D.sales.counts, parts = [];
    if (key === 'gate') parts.push(c.gateStop.n ? `${num(c.gateStop.n)} 個只用門檻費賣的方案會停賣` : '', '付過門檻費的人照樣永久能看');
    if (key === 'single') parts.push(c.paidOnly ? `${num(c.paidOnly)} 支只能單片解鎖的影片，沒買過的人會看不到` : '', '買過的、持有「單片解鎖免費」方案的人照樣能看');
    if (key === 'custom') parts.push('頁面上的客製影片卡會拿掉，不能送新的需求', c.customOpen ? `進行中的 ${num(c.customOpen)} 個照常走完` : '');
    if (key === 'tiers') {
      const rest = c.sellable - (c.theOne ? 1 : 0);
      parts.push([c.theOne ? `只剩「${c.theOne.name}」在賣` : '', rest > 0 ? `其他 ${num(rest)} 個停賣` : ''].filter(Boolean).join('，'), '持有的人照樣用到到期，但不能續買或升級');
    }
    if (key === 'sub') parts.push(c.subscribers ? `${num(c.subscribers)} 位訂閱中的觀眾到期後不能續訂，也不能升級` : '', c.gateLeft ? '只能用門檻費加入（有設門檻費價錢的方案）' : '方案一個都不賣');
    return (on ? '關掉的話：' : '已關掉：') + parts.filter(Boolean).join('；');
  }
  // 現況一行。門檻費、普通／VIP、訂閱制：照開關一個方案都不賣時寫「現在沒有任何方案在賣」（規格第 3.3 節）
  function nowOf(key, on) {
    const c = D.sales.counts;
    if ((key === 'gate' || key === 'tiers' || key === 'sub') && !c.sellable) return '現在沒有任何方案在賣';
    if (key === 'gate') return c.gatePrices.length ? `${num(c.gatePrices.length)} 個方案有門檻費` : '還沒有方案填門檻費';
    if (key === 'single') return c.priced ? `${num(c.priced)} 支影片${on ? '可以單片解鎖' : '標了單片解鎖的價錢'}` : '還沒有影片標單片解鎖的價錢';
    if (key === 'custom') return c.customPending ? `${num(c.customPending)} 個請求等你回覆` : c.customOpen ? `${num(c.customOpen)} 個請求進行中` : '目前沒有請求';
    if (key === 'tiers') return on ? `${num(c.sellable)} 個方案在賣` : c.theOne ? `只有「${c.theOne.name}」在賣` : '現在沒有任何方案在賣';
    return c.subscribers ? `${num(c.subscribers)} 位觀眾訂閱中` : '目前沒有訂閱中的觀眾';
  }
  function saleRow([key, name, about, to]) {
    const on = saleOn(key), c = D.sales && D.sales.counts;
    // 客製影片：發佈的頁面沒有方案區塊時，觀眾看不到客製影片卡（規格第 3.4 節）
    const warn = key === 'custom' && c && c.plansBlock === false ? `<p class="sprice__warn" id="sale-${key}-warn">你的頁面沒有方案區塊，觀眾看不到客製影片卡</p><a class="text-btn sprice__fix" href="#/page">到頁面加回來 ›</a>` : '';
    // 讀螢幕軟體停在開關上，也要念出影響說明與現況（段 2 對手檢查）：兩行有代號，開關用 aria-describedby 連過去
    const described = [`sale-${key}-impact`, c ? `sale-${key}-now` : '', warn ? `sale-${key}-warn` : ''].filter(Boolean).join(' ');
    return `<div class="sprice${on ? ' is-on' : ''}" data-sale="${key}" style="view-transition-name:sale-${key}">
      <button class="sprice__sw" id="sale-${key}" type="button" role="switch" aria-checked="${on}" aria-describedby="${described}" data-sale-sw="${key}"${ui.saving.has(key) ? ' aria-busy="true"' : ''}>
        <span class="sprice__name"><b>${name}</b><small>${about}</small></span><span class="switch" aria-hidden="true"></span></button>
      <div class="sprice__info">
        <p class="sprice__impact" id="sale-${key}-impact" data-sale-impact="${key}">${c ? esc(impactOf(key, on)) : '讀取中…'}</p>
        ${c ? `<p class="sprice__now" id="sale-${key}-now" data-sale-now="${key}">${esc(nowOf(key, on))}</p>` : ''}${warn}
      </div>
      <div class="fold${on ? '' : ' is-closed'}" data-sale-go="${key}"><div${on ? '' : ' inert'}><a class="sprice__go" href="#/${to}" aria-label="${name}的設定">設定 ›</a></div></div>
    </div>`;
  }
  function renderPricing() {
    return `
      <div class="head"><h1>收費方式</h1></div>
      ${ruleBox('pricing', '五種收費方式，你決定開哪幾種：觀眾只看得到、買得到開著的。按一下就存。', [
        '關掉不會收回已經賣出去的東西：持有中的方案用到到期（門檻費永久）、單片解鎖過的永久能看、已經付款的客製影片照樣要交付。關掉只是「不再賣」。',
        '門檻費與訂閱制都關著，或方案照開關一種買法都不賣時，方案一個都不賣。五種全關也可以，只剩打賞。',
        '打賞不在這五種裡，一直開著。',
      ])}
      <div class="sprices">${SALE_ROWS.map(saleRow).join('')}</div>`;
  }
  // 按下去先換樣子（開關滑過去、「設定 ›」長出來或收起來、說明換開頭），存好再換上後台回的新數字
  function paintSale(key, on) {
    const row = $(`[data-sale="${key}"]`);
    if (!row) return;
    row.classList.toggle('is-on', on);
    const btn = $('[data-sale-sw]', row), imp = $('[data-sale-impact]', row), now = $('[data-sale-now]', row), go = $('[data-sale-go]', row);
    btn.setAttribute('aria-checked', String(on));
    if (ui.saving.has(key)) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    if (D.sales && imp) imp.textContent = impactOf(key, on);
    if (D.sales && now) now.textContent = nowOf(key, on);
    if (go) setFold(go, on);
  }
  // 一次存一個（照按的順序）：後台回的是整份開關，照順序收才不會拿舊的蓋掉新的。
  // 同一個開關還在存的時候又按（例如按錯了馬上按回去，段 2 對手檢查）：不吃掉這一下。開關照樣先換過去，ui.saving 記著「最後要的」；
  // 前一次存好之後，和最後要的不一樣就再送一次。全部存好（或存不進去）才寫提示、換上新的數字
  let saleQueue = Promise.resolve();
  const salePressed = new Map();   // 每個開關最後一次被按的時間：開關的過渡跑完（0.4 秒）再換上新的數字，不然換到一半被打斷
  function toggleSale(key) {
    if (!D.sales) return;
    const next = !saleOn(key), busy = ui.saving.has(key);
    ui.saving.set(key, next);
    salePressed.set(key, Date.now());
    paintSale(key, next);
    if (busy) return;   // 前一次還在存（或排著）：存好之後照最後要的再送
    saleQueue = saleQueue.then(() => saveSale(key));
  }
  async function saveSale(key) {
    let out = null, err = null, sent;
    for (;;) {
      sent = ui.saving.get(key);
      // 存好的那一次先記下（後面再送的那一次存不進去時，彈回的是後台現在的樣子）
      try { out = await api('PUT', '/sales', { [key]: sent }); setSales(out); } catch (e) { err = e; }
      const wait = 420 - (Date.now() - salePressed.get(key));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (err || ui.saving.get(key) === sent) break;
    }
    ui.saving.delete(key);
    if (err) {   // 存不進去：彈回後台現在的樣子，寫後台的原因
      toast(err.message);
      if (ui.view !== 'pricing') { if (ui.sideDirty) morph(redrawSide); } else if (out) refresh(); else paintSale(key, sw()[key] === true);
      return;
    }
    toast(await saleToast(key, sent, out.counts));
    if (ui.view === 'pricing') refresh(); else if (ui.sideDirty) morph(redrawSide);
  }
  // 存好之後的提示。打開門檻費、訂閱制：列出馬上開賣的方案與價錢（用創作者頁的方案：後台照開關算好的「現在賣多少」）
  async function saleToast(key, on, c) {
    if (!on) return { gate: '門檻費關掉了：付過門檻費的人照樣永久能看', single: '單片解鎖關掉了：買過的人照樣能看', custom: '客製影片關掉了：進行中的請求照常處理',
      tiers: c.theOne ? `普通／VIP 關掉了：只剩「${c.theOne.name}」在賣` : '普通／VIP 關掉了', sub: '訂閱制關掉了：訂閱中的觀眾照樣用到到期' }[key];
    if (key === 'single') return c.priced ? `單片解鎖打開了：${num(c.priced)} 支標了價錢的影片馬上開賣` : '單片解鎖打開了：到影片頁替影片標上價錢就會賣';
    if (key === 'custom') return '客製影片打開了：觀眾可以在你的頁面上送需求';
    if (key === 'tiers') return c.sellable ? `普通／VIP 打開了：${num(c.sellable)} 個方案都在賣` : '普通／VIP 打開了';
    let plans = [];
    try { plans = (await call('GET', '/api/creators/' + encodeURIComponent(me.creator.id))).plans || []; } catch { /* 讀不到就只寫一句 */ }
    const list = plans.filter((p) => (key === 'gate' ? p.life : p.month)).map((p) => (key === 'gate' ? `${p.name} 門檻費 ${money(p.life)}` : `${p.name} 訂閱 ${money(p.month)} / 30 天`));
    return list.length ? `打開之後馬上開賣：${list.join('、')}` : key === 'gate' ? '門檻費打開了：現在沒有方案用門檻費賣' : '訂閱制打開了：現在沒有方案用訂閱賣';
  }

  /* ==========================================================
     客製（業主版-FR-026，規格第 6、7.1 節）：最上面是設定（一句說明、起價，自己一顆「儲存」），下面是給我的請求。
     分組：等你回覆、等粉絲付款、要交付、已結束（收起來）。動作都是安靜的按鈕；白色主按鈕只在展開的表單裡。
     報價、婉拒、交付的表單從那一列長出來；婉拒、交付要按兩次（第一下變紅、寫出後果）。
     粉絲寫的字（需求、暱稱、說明）一律當純文字放（esc），不當成網頁的內容
     ========================================================== */
  async function loadCustom() {
    const out = await api('GET', '/custom?limit=200');
    D.custom = { items: out.items || [], next: out.next || null, range: out.range || null };
  }
  async function moreCustom(btn) {
    if (!D.custom || !D.custom.next) return;
    btn.disabled = true;
    try {
      const out = await api('GET', `/custom?limit=200&cursor=${encodeURIComponent(D.custom.next)}`);
      const seen = new Set(D.custom.items.map((r) => r.id));
      D.custom = { ...D.custom, items: D.custom.items.concat((out.items || []).filter((r) => !seen.has(r.id))), next: out.next || null };
    } catch (e) { toast(e.message); }
    refresh();
  }
  const REQ_GROUPS = [['pending', '等你回覆'], ['quoted', '等粉絲付款'], ['paid', '要交付']];
  const ENDED = { delivered: '已交付', declined: '已婉拒', cancelled: '粉絲取消了', refunded: '已退款' };
  // 那一筆現在的狀態（右上角）：[字, 點的顏色]。已報價的再看付款單：粉絲按了「我已付款」是 claimed（等業主確認，不能改報價、婉拒）
  function reqState(r) {
    if (r.status === 'pending') return ['等你回覆', 'draft'];
    if (r.status === 'quoted') {
      const o = r.order && r.order.status;
      return o === 'claimed' ? ['粉絲已付款，等業主確認', 'draft'] : o === 'open' ? ['粉絲開了付款單，還沒付款', 'unpublished'] : o === 'expired' ? ['付款單逾時了', 'unpublished'] : ['等粉絲付款', 'unpublished'];
    }
    if (r.status === 'paid') return ['要交付', 'draft'];
    return [ENDED[r.status] || r.status, r.status === 'delivered' ? 'published' : 'unpublished'];
  }
  // 需求太長（超過 90 個字或 3 行）先收成 3 行，「看全文」展開
  const isLong = (s) => [...String(s || '')].length > 90 || (String(s || '').match(/\n/g) || []).length > 2;
  // hidden：這一筆在收著的「已結束」裡。這時不給過渡名字（段 2 對手檢查）：收著的那一格是透明的，有名字的話，婉拒、交付之後那一筆
  // 的新樣子拍下來是透明的，舊的樣子又被 *.row 藏起來，整筆在一格之內不見。沒有名字，舊的那一筆照 glass.css「只消失的 → 淡出並微微縮小」。
  // ui.lift：剛報價、婉拒、交付的那一筆，搬到別的分組時疊在其他列上面走（studio.css 的 html.vt-lift）
  function reqRow(r, hidden) {
    const [state, dot] = reqState(r), open = ui.req && ui.req.id === r.id ? ui.req.mode : '', full = ui.full.has(r.id), long = isLong(r.body);
    // 說明行每一段自己不換行（手機上「說好 6 天交付」不會斷在數字後面，段 2 對手檢查）；放不下就整段換到下一行
    const meta = [day(r.createdAt), r.budget != null ? `預算 ${money(r.budget)}` : '沒寫預算', r.price != null ? `報價 ${money(r.price)}` : '', r.days ? `說好 ${num(r.days)} 天交付` : ''].filter(Boolean).map((s) => `<span class="sreq__seg">${esc(s)}</span>`).join(' · ');
    const notes = [r.quoteNote ? ['你的說明', r.quoteNote] : null, r.reason ? [r.status === 'refunded' ? '退款的原因' : '婉拒的原因', r.reason] : null,
      r.video ? ['交付的影片', `「${r.video.title || '未命名影片'}」${r.video.on === false ? '（已下架）' : ''}`] : null, r.deliverNote ? ['交付時說', r.deliverNote] : null].filter(Boolean);
    const claimed = r.order && r.order.status === 'claimed', acts = [];
    if (r.status === 'pending') acts.push(['quote', '報價'], ['decline', '婉拒']);
    if (r.status === 'quoted' && !claimed) { if (r.requote) acts.push(['quote', '改報價']); acts.push(['decline', '婉拒']); }
    if (r.status === 'paid') acts.push(['deliver', '交付']);
    return `<article class="sreq" data-req="${esc(r.id)}"${hidden ? '' : ` style="view-transition-name:sreq-${esc(r.id)};view-transition-class:row${ui.lift === r.id ? ' lift' : ''}"`}>
      <div class="sreq__top">
        <span class="avatar">${esc((r.fan && r.fan.name ? r.fan.name : '?').slice(0, 1))}</span>
        <div class="sreq__main"><div class="row__title">${esc(r.fan && r.fan.name ? r.fan.name : '粉絲')}</div><div class="row__meta">${meta}</div></div>
        <span class="state"><span class="dot is-${dot}"></span>${esc(state)}</span>
      </div>
      <p class="sreq__body${long && !full ? ' is-clamped' : ''}" id="req-body-${esc(r.id)}">${esc(r.body)}</p>
      ${long ? `<button class="text-btn sreq__more" type="button" data-req-full="${esc(r.id)}" aria-expanded="${full}" aria-controls="req-body-${esc(r.id)}">${full ? '收起' : '看全文'}</button>` : ''}
      ${notes.length ? `<dl class="sreq__notes">${notes.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${acts.length ? `<div class="sreq__acts">${acts.map(([m, label]) => `<button class="btn btn--ghost btn--sm" type="button" data-req-open="${m}" data-id="${esc(r.id)}" aria-expanded="${open === m}" aria-controls="req-fold-${esc(r.id)}">${label}</button>`).join('')}</div>` : ''}
      ${acts.length ? `<div class="fold${open ? '' : ' is-closed'}" id="req-fold-${esc(r.id)}" data-req-fold="${esc(r.id)}"><div${open ? '' : ' inert'}>${open ? reqForm(r, open) : ''}</div></div>` : ''}
    </article>`;
  }
  // 展開的表單：報價（改報價）、婉拒、交付。白色主按鈕只在這裡
  function reqForm(r, mode) {
    const id = esc(r.id), armed = ui.armed && ui.armed.key === `${mode}:${r.id}`, R = (D.custom && D.custom.range) || {};
    const cancel = `<button class="btn btn--ghost btn--sm" type="button" data-req-cancel="${id}">取消</button>`;
    const warn = (text) => `<div class="fold${armed ? '' : ' is-closed'}" id="req-warn-${id}"><div${armed ? '' : ' inert'}><p class="sreq__warn" role="status">${text}</p></div></div>`;
    const err = '<p class="sheet__err" data-err role="alert" hidden></p>';
    if (mode === 'quote') return `<form class="sform sreq__form" data-req-form="quote" data-id="${id}" novalidate>
        <div class="sform__grid sreq__grid">
          <label class="sfield"><span>報價<i>${R.min != null ? `${esc(money(R.min))}～${esc(money(R.max))}` : ''}</i></span><input class="input" name="price" inputmode="decimal" value="${r.price != null ? yuan(r.price) : ''}" placeholder="例如 50"></label>
          <label class="sfield"><span>幾天交付<i>1～365</i></span><input class="input" name="days" inputmode="numeric" value="${r.days || ''}" placeholder="例如 7"></label>
        </div>
        <label class="sfield"><span>一句說明<i>選填，粉絲看得到</i></span><input class="input" name="note" maxlength="200" value="${esc(r.quoteNote || '')}" placeholder="例如：大約 3 分鐘，會照你寫的情境拍"></label>
        ${err}
        <div class="sform__acts"><button class="btn btn--primary btn--sm" type="submit">${r.status === 'quoted' ? '送出新的報價' : '送出報價'}</button>${cancel}</div>
      </form>`;
    if (mode === 'decline') return `<form class="sform sreq__form" data-req-form="decline" data-id="${id}" novalidate>
        <label class="sfield"><span>婉拒的原因<i>必填，粉絲看得到</i></span><textarea class="area" name="reason" maxlength="200" rows="2" placeholder="例如：這個題材我不拍，謝謝你"></textarea></label>
        ${warn('婉拒之後這個請求就結束了，不能再報價；粉絲會看到原因')}
        ${err}
        <div class="sform__acts"><button class="btn btn--primary btn--sm${armed ? ' is-armed' : ''}" type="submit" data-arm="decline:${id}" data-warn="req-warn-${id}">${armed ? '再按一次婉拒' : '婉拒'}</button>${cancel}</div>
      </form>`;
    // 交付：可以交付的影片由後台算好（GET /api/creator/custom/代號/videos）
    const list = ui.deliv[r.id], pick = ui.pick[r.id] || '', fan = esc(r.fan && r.fan.name ? r.fan.name : '粉絲');
    if (!list) return `<div class="sreq__form"><p class="lead">讀取中…</p><div class="sform__acts">${cancel}</div></div>`;
    if (!list.length) return `<div class="sreq__form sreq__none"><p class="lead">還沒有可以交付的影片。影片要先由業主上傳、指定給你（放成草稿，或在影片頁設成客製專屬），之後會出現在這裡。</p>
        <div class="sform__acts"><a class="btn btn--ghost btn--sm" href="#/videos">到影片頁 ›</a>${cancel}</div></div>`;
    return `<form class="sform sreq__form" data-req-form="deliver" data-id="${id}" novalidate>
        <fieldset class="sdeliv"><legend>挑一支要交付的影片${r.days ? `（說好 ${num(r.days)} 天交付）` : ''}</legend>
          ${list.map((v) => `<label class="sdeliv__item"><input type="radio" name="video" value="${esc(v.id)}"${pick === v.id ? ' checked' : ''}>
            <span class="mini">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" decoding="async">` : `<span class="mini__none">${ICON('film')}</span>`}</span>
            <span class="sdeliv__name"><b>${esc(v.title || '未命名影片')}</b><small>${v.status === 'draft' ? '草稿' : '客製專屬'}</small></span>
            <span class="sdeliv__tick" aria-hidden="true">${ICON('check')}</span></label>`).join('')}
        </fieldset>
        <label class="sfield"><span>一句話<i>選填，粉絲看得到</i></span><input class="input" name="note" maxlength="200" placeholder="例如：謝謝你的支持"></label>
        ${warn(`交付之後這支影片只有 ${fan} 看得到，之後不能改公開程度`)}
        ${err}
        <div class="sform__acts"><button class="btn btn--primary btn--sm${armed ? ' is-armed' : ''}" type="submit" data-arm="deliver:${id}" data-warn="req-warn-${id}">${armed ? '再按一次交付' : '交付'}</button>${cancel}</div>
      </form>`;
  }
  // 最上面的設定卡：一句說明（觀眾在客製影片卡上看得到）、起價（分；空著照全站最低）。自己一顆「儲存」
  function customSettings() {
    const s = sw(), R = (me.rules.sales && me.rules.sales.custom) || {};
    const off = s.custom === false ? `<div class="sstate" style="view-transition-name:sstate"><div class="sstate__text"><p>客製影片關著：觀眾不能送新的需求；進行中的照常處理</p></div>
      <a class="text-btn sstate__go" href="#/pricing">改收費方式 ›</a></div>` : '';
    return `${off}<section class="box sbox scustom" style="view-transition-name:scustom">
        <h2>設定</h2>
        <form class="sform" id="custom-form" novalidate>
          <div class="sform__grid sreq__grid">
            <label class="sfield"><span>一句說明<i>選填，觀眾看得到</i></span><input class="input" name="cnote" maxlength="200" value="${esc(s.note || '')}" placeholder="例如：可以指定情境與服裝"></label>
            <label class="sfield"><span>起價<i>${R.min != null ? `${esc(money(R.min))}～${esc(money(R.max))}，空著就照全站最低` : '空著就照全站最低'}</i></span><input class="input" name="cmin" inputmode="decimal" value="${s.min != null ? yuan(s.min) : ''}" placeholder="例如 20"></label>
          </div>
          <p class="sheet__err" data-err role="alert" hidden></p>
          <div class="sform__acts"><button class="btn btn--ghost btn--sm" type="submit">儲存</button></div>
        </form>
      </section>`;
  }
  function renderCustom() {
    const c = D.custom, items = c ? c.items : [];
    const ended = items.filter((r) => !REQ_GROUPS.some(([st]) => st === r.status));
    // 分組的標題與「已結束」那一顆也有過渡名字：一筆搬走之後，它們形變到新的位置（數字在原地換），不會新舊兩行疊在不同高度交叉淡化
    const group = ([st, name]) => { const list = items.filter((r) => r.status === st); return list.length ? `<section class="sreqs" data-group="${st}"><h2 class="shead" style="view-transition-name:sreqs-${st}">${name}<span class="sreqs__n">${num(list.length)}</span></h2>${list.map((r) => reqRow(r, false)).join('')}</section>` : ''; };
    return `
      <div class="head"><h1>客製</h1><span class="note">${c ? `${num(items.length)}${c.next ? '+' : ''} 個請求` : '讀取中…'}</span></div>
      ${ruleBox('custom', '粉絲提出需求，你報價；粉絲付款、業主確認收款之後，你交付一支只有他看得到的影片。', [
        '報價：寫金額、幾天交付與一句說明。粉絲還沒開付款單之前可以改報價。',
        '婉拒：要寫原因，粉絲看得到。粉絲按了「我已付款」、等業主確認的時候不能婉拒。',
        '交付：從可以交付的影片挑一支（業主替你上傳的草稿，或設成客製專屬的影片）。交付之後只有那位粉絲看得到，不能再改公開程度。',
        '付款之後做不出來：請聯絡業主，由業主標成已退款（錢在網站外退）。',
      ])}
      ${customSettings()}
      ${!c ? loading : !items.length ? '<div class="empty">還沒有客製影片的請求。觀眾在你的頁面上送出需求之後，會出現在這裡。</div>' : `
        ${REQ_GROUPS.map(group).join('')}
        ${ended.length ? `<section class="sreqs" data-group="ended">
          <button class="text-btn sreqs__toggle" type="button" data-act="ended" aria-expanded="${ui.ended}" aria-controls="req-ended" style="view-transition-name:sreqs-ended">已結束<span class="sreqs__n">${num(ended.length)}</span>${ic('chevD')}</button>
          <div class="fold${ui.ended ? '' : ' is-closed'}" id="req-ended"><div${ui.ended ? '' : ' inert'}>${ended.map((r) => reqRow(r, !ui.ended)).join('')}</div></div>
        </section>` : ''}
        ${c.next ? '<div class="add-row"><button class="btn btn--ghost btn--sm" type="button" data-act="more-custom">看更早的請求</button></div>' : ''}`}`;
  }
  // 展開、收起一筆的表單。同一顆再按一次是收起來；換一種表單（報價 ↔ 婉拒）用形變換過去；一次只開一筆
  const reqFold = (id) => $(`[data-req-fold="${id}"]`);
  function markReqBtns() { $$('[data-req-open]').forEach((b) => b.setAttribute('aria-expanded', String(!!ui.req && ui.req.id === b.dataset.id && ui.req.mode === b.dataset.reqOpen))); }
  function focusReq(id) {
    const f = reqFold(id), el = f && f.querySelector('input:not([type=radio]), textarea');
    if (el) el.focus({ preventScroll: true });
  }
  function closeReq(focusBack) {
    const was = ui.req;
    disarm();
    ui.req = null;
    markReqBtns();
    if (!was) return;
    const f = reqFold(was.id);
    if (f) setFold(f, false);
    if (focusBack) { const b = $(`[data-req-open="${was.mode}"][data-id="${was.id}"]`); if (b) b.focus({ preventScroll: true }); }
  }
  function openReq(id, mode) {
    const r = D.custom && D.custom.items.find((x) => x.id === id), fold = reqFold(id);
    if (!r || !fold) return;
    const prev = ui.req;
    if (prev && prev.id === id && prev.mode === mode) { closeReq(false); return; }
    disarm();
    if (prev && prev.id !== id) { const pf = reqFold(prev.id); if (pf) setFold(pf, false); }
    ui.req = { id, mode };
    markReqBtns();
    if (mode === 'deliver') loadDeliv(id);
    if (prev && prev.id === id) { morph(() => { fold.firstElementChild.innerHTML = reqForm(r, mode); }).then(() => { focusReq(id); reveal(fold); }); return; }
    // 先把表單放進收著的那一格，下一格畫面再打開：高度從 0 長出來（admin.css 的 .fold）；長完被底部擋住的話捲上來
    fold.firstElementChild.innerHTML = reqForm(r, mode);
    requestAnimationFrame(() => { setFold(fold, true); focusReq(id); reveal(fold); });
  }
  // 可以交付的影片：每次打開都重新問（後台算好的）。手上有上一次的先畫，問到了再換上
  async function loadDeliv(id) {
    let list;
    try { list = (await api('GET', `/custom/${encodeURIComponent(id)}/videos`)).items || []; } catch (e) { toast(e.message); if (!ui.deliv[id]) closeReq(false); return; }
    const same = JSON.stringify(list) === JSON.stringify(ui.deliv[id]);
    ui.deliv[id] = list;
    if (ui.pick[id] && !list.some((v) => v.id === ui.pick[id])) delete ui.pick[id];
    const r = D.custom && D.custom.items.find((x) => x.id === id), fold = reqFold(id);
    if (!same && r && fold && ui.req && ui.req.id === id && ui.req.mode === 'deliver') morph(() => { fold.firstElementChild.innerHTML = reqForm(r, 'deliver'); }).then(() => reveal(fold));
  }
  // 送出報價、婉拒、交付。婉拒與交付不能復原：先檢查欄位，再按兩次才送
  function sendReq(form) {
    const id = form.dataset.id, mode = form.dataset.reqForm, f = form.elements, err = $('[data-err]', form), btn = $('button[type=submit]', form);
    const r = D.custom && D.custom.items.find((x) => x.id === id);
    if (!r || btn.disabled) return;
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    let body;
    if (mode === 'quote') {
      const price = centsOf(f.price.value), days = points(f.days.value);
      if (price == null) { show(price === null ? '請填報價。' : '報價要填數字，最多兩位小數，例如 50 或 49.99。', f.price); return; }
      if (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 365) { show('幾天交付要是 1～365 的整數。', f.days); return; }
      body = { price, days: Number(days), note: f.note.value };   // 金額與天數一律送數字（後台不收字串）
    } else if (mode === 'decline') {
      if (!f.reason.value.trim()) { disarm(); show('婉拒要寫原因（粉絲看得到）。', f.reason); return; }
      body = { reason: f.reason.value };
    } else {
      const picked = form.querySelector('input[name=video]:checked');
      if (!picked) { disarm(); show('請挑一支要交付的影片。', form.querySelector('input[name=video]')); return; }
      body = { video: picked.value, note: f.note.value };
    }
    const fieldOf = (name) => (name === 'video' ? form.querySelector('input[name=video]') : name && f[name]);
    const go = async () => {
      btn.disabled = true;
      try {
        const out = await api('POST', `/custom/${encodeURIComponent(id)}/${mode}`, body);
        D.custom.items = D.custom.items.map((x) => (x.id === id ? out.request : x));
        ui.req = null;
        if (mode === 'deliver') { delete ui.deliv[id]; delete ui.pick[id]; }
        const fan = (r.fan && r.fan.name) || '粉絲';
        toast(mode === 'quote' ? `已${r.status === 'quoted' ? '改' : ''}報價 ${money(body.price)}，${num(body.days)} 天交付：等${fan}付款`
          : mode === 'decline' ? `已婉拒${fan}的請求，他會看到原因` : `已交付給${fan}：只有他看得到這支影片`);
        // 那一筆搬到別的分組：疊在其他列上面走（不會兩張卡片的字疊在一起），搬完被底部五格擋住就捲到看得到（段 2 對手檢查）
        ui.lift = id;
        document.documentElement.classList.add('vt-lift');
        refresh().then(() => { if (ui.lift === id) ui.lift = null; document.documentElement.classList.remove('vt-lift'); seeRow(id); });
        refreshMe().catch(() => {});   // 總覽的「N 個客製請求等你回覆」「N 支客製影片要交付」跟著變
      } catch (e) {
        btn.disabled = false;
        // 請求已經被處理了（粉絲取消、剛按了我已付款…）：照後台的字寫，重新讀一次清單
        if (e.status === 409 && !e.field) { toast(e.message); ui.req = null; await loadCustom().catch(() => {}); refresh(); return; }
        show(e.message, fieldOf(e.field));
      }
    };
    if (mode === 'quote') go();
    else twice(btn, `${mode}:${id}`, mode === 'decline' ? '再按一次婉拒' : '再按一次交付', go);
  }
  async function saveCustom(form) {
    const f = form.elements, err = $('[data-err]', form), btn = $('button[type=submit]', form);
    const show = (msg, el) => { morph(() => { err.textContent = msg; err.hidden = false; }); if (el) el.focus({ preventScroll: true }); };
    const min = centsOf(f.cmin.value);
    if (min === undefined) { show('起價要填數字，最多兩位小數，例如 20 或 19.99。', f.cmin); return; }
    btn.disabled = true;
    try {
      setSales(await api('PUT', '/sales', { note: f.cnote.value, min }));   // 起價送分（數字）；空著送 null
      await loadCustom().catch(() => {});   // 能報的價錢範圍跟著起價變
      toast('客製影片的設定已儲存');
      refresh();
    } catch (e) {
      btn.disabled = false;
      show(e.message, e.field === 'min' ? f.cmin : e.field === 'note' ? f.cnote : null);
    }
  }

  /* ==========================================================
     拖曳排序（方案）：抓著把手上下拖，其他項目即時讓位；放開時滑進新位置（和管理端同一種做法）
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
      const up = async () => {
        item.removeEventListener('pointermove', move);
        item.removeEventListener('pointerup', up);
        item.removeEventListener('pointercancel', up);
        // 拖得很快、讓位的那幾列還在移動時就放開：等它們移完再滑進新位置。
        // 不等的話，過渡會從「移到一半」的位置開始，兩列疊在一起再分開（錄格數時看到的）
        await Promise.all(items.flatMap((el) => el.getAnimations().map((a) => a.finished.catch(() => {}))));
        const ids = items.map((el) => el.dataset.id);
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        const settle = morph(() => {                    // 放開：滑進新的位置
          items.forEach((el) => { el.style.translate = ''; el.style.transition = ''; });
          item.classList.remove('is-drag');
          ids.forEach((id) => box.append(box.querySelector(`:scope > [data-id="${id}"]`)));
          $$('.order__n', box).forEach((n, i) => { n.textContent = i + 1; });
        });
        if (to === from) return;
        // 存不進去（例如換了有人正在用的方案的高低）：說原因，排回原本的順序。
        // 普通／VIP 關著時（業主版-FR-026），換順序就換了在賣的那一個：等滑進去的過渡跑完，再換上後台算好的新說明
        api('PUT', '/plans/order', { ids })
          .then((out) => {
            D.plans = out.items;
            toast('順序已更新');
            if (sw().tiers === false) Promise.all([settle, loadSale()]).then(() => { if (ui.view === 'plans') refresh(); }).catch(() => {});
          })
          .catch((err) => { toast(err.message); refresh(); });
      };
      item.addEventListener('pointermove', move);
      item.addEventListener('pointerup', up);
      item.addEventListener('pointercancel', up);
    });
  }

  /* ==========================================================
     點擊、送出、切換（全部掛在 document 上，畫面重畫也不用重新綁）
     ========================================================== */
  document.addEventListener('click', (e) => {
    const t = e.target;
    const act = t.closest('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'add-plan') { openPlanForm(ui.adding ? null : 'new'); return; }
      if (a === 'more-fans') { moreFans(act); return; }
      if (a === 'more-followers') { moreFollowers(act); return; }
      if (a === 'more-income') { moreIncome(act); return; }
      if (a === 'more-posts') { morePosts(act); return; }
      if (a === 'levels-reset') { saveLevels($('#levels-form'), true); return; }
      if (a === 'more-custom') { moreCustom(act); return; }
      // 客製頁「已結束」：展開、收起（高度有過渡）
      // 裡面每一筆的過渡名字跟著換（和 reqRow 的 hidden 一樣：收著時不給名字）
      if (a === 'ended') {
        ui.ended = !ui.ended;
        act.setAttribute('aria-expanded', String(ui.ended));
        const f = $('#req-ended');
        if (f) { setFold(f, ui.ended); $$('.sreq', f).forEach((el) => { el.style.viewTransitionName = ui.ended ? 'sreq-' + el.dataset.req : ''; el.style.viewTransitionClass = ui.ended ? 'row' : ''; }); }
        return;
      }
    }
    // 收費方式的開關（業主版-FR-026）：整列都能按
    const sale = t.closest('[data-sale-sw]');
    if (sale) { toggleSale(sale.dataset.saleSw); return; }
    // 客製頁：需求的全文展開、收起；報價、婉拒、交付的表單打開、收起
    const full = t.closest('[data-req-full]');
    if (full) {
      const id = full.dataset.reqFull, on = !ui.full.has(id);
      if (on) ui.full.add(id); else ui.full.delete(id);
      morph(() => { const p = document.getElementById('req-body-' + id); if (p) p.classList.toggle('is-clamped', !on); full.textContent = on ? '收起' : '看全文'; full.setAttribute('aria-expanded', String(on)); });
      return;
    }
    const ro = t.closest('[data-req-open]');
    if (ro) { openReq(ro.dataset.id, ro.dataset.reqOpen); return; }
    if (t.closest('[data-req-cancel]')) { closeReq(true); return; }
    // 「規則說明」：展開、收起那一頁的全文（高度有過渡，admin.css 的 .fold）
    const rule = t.closest('[data-rule]');
    if (rule) {
      const key = rule.dataset.rule, open = !ui.rules.has(key), fold = $('#rule-' + key);
      if (open) ui.rules.add(key); else ui.rules.delete(key);
      rule.setAttribute('aria-expanded', String(open));
      if (fold) setFold(fold, open);
      return;
    }
    // 刪貼文不能復原：按兩次才刪
    const del = t.closest('[data-post-del]');
    if (del) { if (!del.dataset.busy) twice(del, 'post:' + del.dataset.postDel, '再按一次刪除', () => { del.dataset.busy = '1'; dropPost(del.dataset.postDel); }); return; }
    const edit = t.closest('[data-plan-edit]');
    if (edit) { openPlanForm(ui.plan === edit.dataset.planEdit ? null : edit.dataset.planEdit); return; }
    const cancel = t.closest('[data-plan-cancel]');
    if (cancel) { openPlanForm(null); return; }
    const st = t.closest('[data-plan-status]');
    if (st) { st.disabled = true; setPlanStatus(st.dataset.planStatus); }
  });
  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!form.closest('#view')) return;
    e.preventDefault();
    if (form.id === 'spost-form') { sendPost(); return; }
    if (form.id === 'levels-form') { saveLevels(form, false); return; }
    if (form.dataset.planForm) { savePlan(form); return; }
    if (form.dataset.reqForm) { sendReq(form); return; }   // 客製頁：報價、婉拒、交付（業主版-FR-026）
    if (form.id === 'custom-form') { saveCustom(form); return; }
    if (form.id === 'payout-form') {
      const err = $('[data-err]', form), btn = $('button[type=submit]', form);
      btn.disabled = true;
      try {
        keep(await api('PATCH', '/profile', { payout: form.elements.payout.value }));
        toast('收款資料已儲存');
        refresh();
      } catch (er) {
        btn.disabled = false;
        morph(() => { err.textContent = er.message; err.hidden = false; });
      }
    }
  });
  // 表單的錯誤：開始改欄位就收起來（和網站的申請視窗一樣）
  document.addEventListener('input', (e) => {
    // 發文框：字數與「發文」能不能按跟著變
    if (e.target.id === 'spost-body') {
      typed = e.target.value;
      const n = charCount(typed), cnt = $('#spost-count'), go = $('#spost-go');
      if (cnt) { cnt.textContent = `${num(n)} / ${num(POST_MAX)}`; cnt.classList.toggle('is-over', n > POST_MAX); }
      if (go && !go.dataset.busy) go.disabled = !n || n > POST_MAX;
      return;
    }
    const f = e.target.closest && e.target.closest('#view form');
    const err = f && $('[data-err]', f);
    if (err && !err.hidden) morph(() => { err.hidden = true; });
  });
  document.addEventListener('seg:change', (e) => {
    // 手機「內容」「會員」最上面的分段切換：換網址，由下面的 hashchange 換頁（上一頁、下一頁也就跟著對）
    if (e.detail.name === 'ssub') { const to = '#/' + e.detail.value; if (location.hash !== to) location.hash = to; return; }
    // 影片的公開程度：選「某方案以上」時先用原本指定的方案，沒有就用最低的販售中方案；之後再從旁邊的選單換
    const m = /^vis:(.+)$/.exec(e.detail.name || '');
    if (!m) return;
    const id = m[1], vis = e.detail.value, v = (D.videos || []).find((x) => x.id === id);
    if (!v) return;
    pendingPaid.delete(id);
    let minPlan;
    if (vis === 'plan') {
      minPlan = (D.plans || []).some((p) => p.id === v.minPlan) ? v.minPlan : ((D.plans || []).find((p) => p.status === 'active') || {}).id;
      if (!minPlan) { toast('先到「方案」開一個方案'); refresh(); return; }
    }
    // 換成「單片解鎖」：還沒有價錢就先讓欄位出現、等填了價錢再存（業主版-FR-017）。這時候還沒存：那一列標出「填上價錢才會生效」
    if (vis === 'paid' && v.price == null) {
      pendingPaid.add(id);
      refresh().then(() => { const box = document.querySelector(`[data-price="${id}"]`); if (box) box.focus({ preventScroll: true }); });
      toast('填上單片解鎖的價錢才會生效');
      return;
    }
    // 客製專屬（業主版-FR-026）：不帶方案與價錢。有人買過、正在買時後台不收（提示照後台的字寫，切換鈕彈回原本的）
    setVis(id, vis, minPlan, vis === 'plan' || vis === 'paid' ? v.price : null);
  });
  document.addEventListener('change', (e) => {
    const sel = e.target.closest && e.target.closest('[data-min-plan]');
    if (sel) { const v = (D.videos || []).find((x) => x.id === sel.dataset.minPlan); setVis(sel.dataset.minPlan, 'plan', sel.value, v ? v.price : undefined); return; }
    // 客製頁交付的表單：挑了哪一支（重畫之後還選著）。換了一支，等著按第二下的那一顆收回去（後果要重新看一次）
    const pick = e.target.closest && e.target.closest('[data-req-form="deliver"] input[name="video"]');
    if (pick) { ui.pick[pick.form.dataset.id] = pick.value; disarm(); return; }
    // 單片解鎖的價錢（業主版-FR-017）：改了、離開欄位就存；空的 = 不另外賣（「單片解鎖」的影片不能空著）
    const pr = e.target.closest && e.target.closest('[data-price]');
    if (pr) {
      const v = (D.videos || []).find((x) => x.id === pr.dataset.price);
      const c = centsOf(pr.value);
      if (!v) return;
      if (c === undefined) { toast('價錢要填數字，最多兩位小數，例如 4.99'); return; }
      // 選了「單片解鎖」還沒存的那一列：填了價錢才連「單片解鎖」一起存；還是空的就照樣等著
      const pend = isPending(v);
      if (pend && c === null) { toast('填上單片解鎖的價錢才會生效'); return; }
      // 已經是「單片解鎖」的把價錢清掉：不送（後台不收沒有價錢的單片解鎖），欄位放回原本的價錢
      if (!pend && v.visibility === 'paid' && c === null) { toast('單片解鎖的影片要填價錢'); refresh(); return; }
      setVis(v.id, pend ? 'paid' : v.visibility, pend ? undefined : v.minPlan, c);
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-price]')) e.target.blur(); });
  // 側欄的連結是 #/頁名：網址變了就換頁（上一頁、下一頁也一樣）
  addEventListener('hashchange', () => { if (me && me.creator && me.creator.status === 'active') go(location.hash.replace(/^#\//, '')); });

  /* ---------- 給「版面」頁（site/js/studio-page.js）用的小工具：和後台說話、過渡、提示、圖示、我是誰 ---------- */
  window.Studio = { $, $$, esc, ic, day, api, morph, toast, me: () => me, view: () => ui.view };

  /* ---------- 開始：先問我是誰 ---------- */
  async function boot() {
    let gate = '';
    try { me = await api('GET', '/me'); } catch (e) { me = null; gate = e.status === 401 ? 'guest' : 'error'; }
    if (me && !me.creator) gate = me.application && me.application.status === 'pending' ? 'pending' : 'none';
    else if (me && me.creator.status !== 'active') gate = 'suspended';
    if (!gate) syncCustom();   // 「內容」要不要有「客製」（業主版-FR-026）
    renderSide();
    if (gate) { document.body.dataset.studio = 'gate'; $('#view').innerHTML = gateHtml(gate); return; }
    go(location.hash.replace(/^#\//, '') || 'home');   // 沒帶 # 時先開「總覽」（業主版-FR-023；原本是「版面」）
  }
  boot();
})();
