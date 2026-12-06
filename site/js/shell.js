/*
 * 共用外框：側欄、手機底部導覽、註冊／登入視窗、訪客與會員兩種狀態，以及全站共用的「形變過渡」
 * ------------------------------------------------------------
 * 注意：這裡的「會員」只是介面示範。
 *   - 按下註冊／登入後，只在這台瀏覽器記住一個暱稱，用來切換「訪客畫面／會員畫面」。
 *   - Email 與密碼不會被讀取、送出或儲存。
 *   之後接上真正的會員系統時，把 Member 這個物件換成呼叫後端即可。
 *
 * 觀眾端的導覽骨架（業主版-FR-023）：
 *   - 四個目的地：首頁（index.html）、創作者（creators.html）、搜尋（search.html）、我的（wallet.html）。每一格都是一頁。
 *   - 900 以下一律是底部選單（四格，一定有一格亮著）；901 以上是側欄。不再有「601～900 把側欄收成抽屜」那一種排法。
 *   - 第二層的頁面（播放頁、創作者頁、直播頁）：亮的是「從哪一格進來的那一格」，手機版面左上有一顆返回鍵。
 *   - 登入或註冊成功後，接著做原本那件事（見「登入之後接著做」）。
 */
(function () {
  const { SITE, ICON, SCENES, Seg } = window;
  const root = document.documentElement;
  const page = document.body.dataset.page || 'home';
  const KEY = 'oo.member';

  /* ---------- 現在算在哪一格 ----------
     第一層的頁面載入時把自己那一格記在 sessionStorage（只在這個分頁有效）；第二層的頁面讀它。
     沒有紀錄時（直接打開網址）：播放頁算「首頁」，創作者頁與直播頁算「創作者」 */
  const TAB_OF = { home: 'home', creators: 'creators', search: 'search', wallet: 'me' };            // 第一層的頁面 → 它自己那一格
  const TAB_HOME = { home: 'index.html', creators: 'creators.html', search: 'search.html', me: 'wallet.html' };   // 每一格的第一層頁面
  const TAB_KEY = 'oo.tab';
  const remember = () => { if (TAB_OF[page]) { try { sessionStorage.setItem(TAB_KEY, TAB_OF[page]); } catch (e) { /* 不能寫就算了：第二層的頁面用預設的那一格 */ } } };
  const tab = (() => {
    let t = TAB_OF[page];
    if (t) remember();
    else { try { t = sessionStorage.getItem(TAB_KEY); } catch (e) { t = ''; } }
    return TAB_HOME[t] ? t : page === 'watch' ? 'home' : 'creators';
  })();
  // 按「上一頁」回到第一層的頁面時，瀏覽器可能直接拿出原本的畫面（程式不會重跑）：再記一次
  addEventListener('pageshow', remember);
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 有填 img（site/media 裡的圖檔）就用圖檔；沒填的才用程式畫的示意圖
  const thumb = (v, grain) => v.img || SCENES.sceneURL(v.scene, v.seed, grain !== false);
  // 影片的圖，依序找：這一集的縮圖（v.img）→ 作品的橫幅 → 空白。
  // 真實影片的卡片不拿影片本身的畫面當圖：一張卡片就是一條通往 PikPak 的影片連線，影片一多，
  // 瀏覽器的連線被縮圖佔滿，真正要播的那支排不到，換頁也跟著卡。
  // cls：要加在圖上的類別（主打大圖、播放頁封面用）
  // frame：只有播放頁的封面傳 true。縮圖與橫幅都沒有時，才用影片的一格畫面（第 5 秒），整頁最多一條連線；
  //        真正的會員制下訪客拿不到影片內容，所以訪客不用
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const pic = (v, cls, grain, frame) => {
    const c = cls ? ` class="${cls}"` : '', lazy = cls ? '' : ' loading="lazy" decoding="async"';
    const still = `<video${c} src="${esc(v.src)}#t=5" data-frame="${v.id}" muted playsinline preload="metadata" disablepictureinpicture disableremoteplayback tabindex="-1" aria-hidden="true"></video>`;
    if (!v.img && v.live) {
      // 一段一段播的影片（v.hls，開了隱形水印的，FR-043）網址是播放清單，抓不到一格畫面當封面，所以不用
      return frame && v.src && !v.hls && !v.banner && !(SITE.auth && !Member.get()) ? still : `<img${c} src="${esc(v.banner || BLANK)}" alt=""${lazy}>`;
    }
    return !v.img && v.src ? still : `<img${c} src="${thumb(v, grain)}" alt=""${lazy}>`;
  };
  // 卡片第二行：示範資料是「系列名稱 · 片長」；真實影片是「第幾季第幾集 · 片長」。都還不知道時，顯示日期。
  const facts = (v) => {
    const s = SITE.seriesById(v.series);
    const head = v.live ? SITE.epLabel(v) : (s ? s.name : '');
    return [head, v.secs ? SITE.clock(v.secs) : ''].filter(Boolean).join(' · ') || SITE.day(v.date);
  };
  const home = (hash, query) => (page === 'home' ? '#' + hash : 'index.html' + (query || '') + '#' + hash);
  // 要方案才看得到、這個人還沒有那個方案的影片（業主版-FR-003）：縮圖右上角一個小鎖頭，寫要哪個方案
  // 卡片第二行最前面的創作者名字（業主版-FR-003）。點名字到創作者頁（卡片本身是一個連結，所以名字不能再包一層連結，由下面的點擊處理）
  const byLine = (v) => {
    const c = v.creator && SITE.creatorById(v.creator);
    return c ? `<span class="card__by" data-creator="${esc(c.id)}" title="到${esc(c.name)}的頁面">${esc(c.name)}</span><span class="card__dot" aria-hidden="true"> · </span>` : '';
  };
  /* 鎖頭的意思（業主版-FR-026，規格第 5 節）：影片卡的鎖頭、首頁主打的按鈕、播放頁的鎖頭說明、註冊視窗的說明都照這一份，寫法各自決定。
     方案現在有沒有在賣，只看片庫清單的 plans[].sale（後台 saleOf 算好的），這裡不另外判斷。回傳 null（沒有鎖）或：
       kind  price 可以單片解鎖（有 lock.price）；free 沒有價錢、持有某方案以上直接看；plan 要某方案以上；none 什麼都沒有（目前不開放）
       plan  影片要的方案、free 持有哪個方案以上直接看（片庫清單的方案物件；找不到是 null）
       ref   說明裡講的是哪一個方案（free 那一種是 free；其他有 plan 用 plan，沒有用 free）
       on    ref 現在有在賣（才放「看方案」「升級到X」）
     沒有價錢時，plan 與 free 都有的話照等級低的那一個說（持有它就看得到） */
  const onSale = (p) => !!(p && p.sale && (p.sale.sub || p.sale.gate));
  const lockInfo = (v) => {
    const L = v && v.lock;
    if (!L) return null;
    const plan = L.plan ? SITE.planById(L.plan) : null, free = L.free ? SITE.planById(L.free) : null;
    const kind = L.price != null ? 'price' : free && !(plan && plan.rank <= free.rank) ? 'free' : L.plan ? 'plan' : 'none';
    const ref = kind === 'free' ? free : kind === 'none' ? null : L.plan ? plan : free;
    return { kind, plan, free, ref, on: onSale(ref), price: L.price != null ? L.price : null };
  };
  // 鎖頭上寫要哪個方案；可以單片解鎖的寫要多少（業主版-FR-017）。
  // 業主版-FR-026：方案現在不賣、又不能單片解鎖（或什麼都沒有）寫「不開放」；沒有價錢、持有某方案以上直接看的寫那個方案
  const lockBadge = (v) => {
    const K = lockInfo(v);
    if (!K) return '';
    const label = K.kind === 'price' ? (v.lock.plan && K.on ? K.plan.name : SITE.money(K.price))
      : K.kind === 'none' || !K.on ? '不開放' : K.ref.name;
    return `<span class="thumb__lock" data-lock="${esc(v.id)}">${ICON('lock')}${esc(label)}</span>`;
  };
  const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0;
  let query = '';
  // 搜尋的比對（首頁的找片列與搜尋頁共用同一套）：片名、集名、系列名、創作者名、標籤裡有這些字就算。q 是空的就全部都算
  const matches = (v, q) => !q || (v.title + ' ' + (v.epTitle || '') + ' ' + ((SITE.seriesById(v.series) || {}).name || '') + ' ' + ((SITE.creatorById(v.creator) || {}).name || '') + ' ' + v.tags.join(' ')).toLowerCase().includes(String(q).toLowerCase());

  /* ----------------------------------------------------------
     形變過渡
     把「畫面要怎麼變」交給瀏覽器：它會記下變化前的畫面，套用變化，再把前後接起來。
     位置或大小有改變的東西會從舊的樣子移過去、變過去，而不是瞬間跳過去。
     瀏覽器不支援、或使用者要求減少動態時，就直接套用變化。
       flat：true 代表影片卡片不要各自移動（例如標籤面板還開著時，卡片會被它蓋住，交叉淡化就好）
       flag：這次過渡期間，暫時掛在 <html> 上的類別，讓樣式可以針對這一種變化調整
     ---------------------------------------------------------- */
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // 重新整理時：片庫資料還沒到之前，頁面先畫出留位（index.html 裡的 .skel）。
  // 留位真的被看到過（OO_PAINTED，見 index.html 最上面），內容到了就淡入，不是突然跳出來；
  // 資料馬上就到、留位沒畫出來過的情況（例如從播放頁回來的換頁過渡）不淡入，直接就是完成的畫面。
  if (window.OO_PAINTED && !calm.matches) {
    root.classList.add('is-arriving');
    setTimeout(() => root.classList.remove('is-arriving'), 700);
  }
  const VT_FLAGS = ['vt-flat', 'vt-hero', 'vt-shift', 'vt-close']; // 所有會暫時掛上去的類別
  let vtSeq = 0;    // 第幾次過渡。使用者連續操作時，前一次還沒跑完就會開始下一次
  let vtNow = null; // 正在進行的那一次過渡
  function morph(change, opts) {
    const o = opts || {};
    if (!document.startViewTransition || calm.matches) { change(); return Promise.resolve(); }
    const flat = o.flat !== undefined ? o.flat : !!$('.find.is-open');
    const flags = [flat ? 'vt-flat' : '', o.flag || ''].filter(Boolean);
    const mine = ++vtSeq;
    // 換成「這一次」需要的類別（前一次如果還在跑，它的類別在這裡被換掉）
    VT_FLAGS.forEach((f) => root.classList.toggle(f, flags.includes(f)));
    // 收尾時只有「最後一次」可以清掉類別：前一次被打斷時也會跑到這裡，不能讓它把下一次的類別清掉
    const done = () => { if (mine !== vtSeq) return; vtNow = null; VT_FLAGS.forEach((f) => root.classList.remove(f)); };
    try {
      vtNow = document.startViewTransition(change);
      vtNow.ready.catch(() => {}); // 這一次還沒播完就被下一次取代時，瀏覽器會回報「被略過」；這是預期中的事，不當成錯誤
      return vtNow.finished.then(done, done);
    } catch (e) { done(); change(); return Promise.resolve(); }
  }

  /*
   * 過渡進行中也要能點
   * 過渡的那 0.4 秒內，整個畫面被瀏覽器拿去做動畫，這時的點擊會落在「整頁」上，而不是真正的按鈕：
   * 連點兩個標籤，第二下會沒反應，還會被當成「點了面板外面」把面板關掉。
   * 所以遇到這種點擊：立刻把動畫跳到結尾（畫面馬上恢復可以點），再把這一下轉交給游標底下真正的元素。
   * 回應使用者永遠比把動畫播完重要。
   */
  document.addEventListener('click', (e) => {
    if (!vtNow || e.target !== root || !e.isTrusted) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const x = e.clientX, y = e.clientY;
    vtNow.skipTransition();
    const pass = (tries) => {
      const el = document.elementFromPoint(x, y);
      // 用「送出一個點擊事件」而不是 el.click()：游標底下如果是圖示（SVG），它沒有 click() 可以呼叫
      if (el && el !== root) { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y })); return; }
      if (tries > 0) requestAnimationFrame(() => pass(tries - 1)); // 有些瀏覽器要等下一格畫面才恢復
    };
    pass(2);
  }, true);

  /*
   * 把形變用的名字「借」給某個元素，回傳一個歸還的函式。
   * 用法：變化前把名字借給「按下去的東西」，變化後名字回到「新出現的東西」上，
   *      瀏覽器就會把前者擴張、變形成後者（例如按鈕變成視窗、標籤飛進搜尋框）。
   */
  const lent = new WeakMap(); // 元素 → { orig: 借之前它原本的名字, n: 第幾次借 }
  function lend(el, name) {
    if (!shown(el)) return () => {};
    const st = lent.get(el) || { orig: el.style.viewTransitionName, n: 0 };
    const my = ++st.n;
    lent.set(el, st);
    el.style.viewTransitionName = name;
    // 同一個元素被連續借了兩次時（例如視窗還在縮回去，使用者又點了同一個按鈕），
    // 只有「最後一次借」的那一方可以歸還，而且一律還原成最初的名字
    return () => {
      const s = lent.get(el);
      if (!s || s.n !== my) return;
      el.style.viewTransitionName = s.orig;
      lent.delete(el);
    };
  }

  /* ---------- 會員狀態 ----------
     後台有資料庫時（SITE.auth）是真正的會員：登入狀態由後台的小餅乾決定，這裡只記「目前是誰」。
     沒有後台時是示範會員：只存在這台瀏覽器裡。 */
  let memory = SITE.auth ? SITE.me : null;
  const Member = {
    get() {
      if (SITE.auth) return memory;
      try { return JSON.parse(localStorage.getItem(KEY)) || memory; } catch (e) { return memory; }
    },
    set(m) {
      memory = m;
      if (SITE.auth) SITE.me = m;
      else try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { /* 無法寫入時只留在記憶體 */ }
      sync();
    },
    clear() {
      memory = null;
      if (SITE.auth) { SITE.me = null; SITE.progress = {}; }
      else try { localStorage.removeItem(KEY); } catch (e) { /* 同上 */ }
      sync();
    }
  };

  // 和後台說話（會員的註冊、登入、觀看進度、會員制度）。失敗時丟出後台寫的原因；field 是出錯的那一欄。
  // 讀資料（GET）不帶內容：瀏覽器不准 GET 帶內容，帶了會直接失敗（業主版-FR-003）。
  // 會員制度的錯誤另外帶 code（例如 upgrade 要走升級、price 價錢變了、owned 已經買過）、price（現在的價錢）、upgrade（升級要補多少）
  async function api(method, path, body, keepalive) {
    let r;
    const read = method === 'GET' || method === 'HEAD';
    try {
      r = await fetch(path, { method, credentials: 'same-origin', keepalive: !!keepalive, headers: read ? {} : { 'Content-Type': 'application/json' }, body: read ? undefined : JSON.stringify(body || {}) });
    } catch (e) { throw new Error('連不上網站，請檢查網路後再試。'); }
    let data = {};
    try { data = await r.json(); } catch (e) { /* 沒有內容 */ }
    if (!r.ok) throw Object.assign(new Error(data.error || '出了點問題，請再試一次。'), { field: data.field, status: r.status, code: data.code, price: data.price, upgrade: data.upgrade });
    return data;
  }

  function sync() {
    root.classList.toggle('is-member', !!Member.get());
    recallMine();
    renderSide();
    renderDock();
    document.dispatchEvent(new CustomEvent('member:change'));   // 各頁在這裡標出側欄亮哪一項
    markSide();                                                  // 沒有任何一項亮著的頁面：亮現在這一格
    loadMine();                                                  // 側欄「我的」底下的創作者：向後台確認一次
  }

  /* ---------- 影片卡片：一張圖、一行標題、一行說明 ----------
     每張卡片有自己的形變名字（c-影片編號），重新排列時瀏覽器才知道「這張是原本的哪一張」。
     opts.at：觀看進度（繼續觀看用）；opts.fresh：true 代表這張是新出現的，用淡入的方式出現。
     opts.vt：形變名字的開頭（沒給是 c，繼續觀看是 r）。播放頁的推薦影片用 rec，才不會和首頁的卡片同名、換頁時被配成一對 */
  function card(v, opts) {
    const o = opts || {};
    const left = o.at ? Math.max(1, Math.round(v.secs * (1 - o.at) / 60)) : 0;
    // 片名：有 logo 就把 logo 疊在圖的左下角、下面不再寫片名；沒有 logo 才寫字（.nfo 的片名，或「未命名影片」）。
    // 例外：這一集有自己的縮圖（v.img）時不疊 logo。縮圖是自己設計的構圖（上面常常已經有集數、標題），
    //       再疊一層 logo 和底部的暗色漸層會蓋住它；這時片名改用文字寫在圖的下面。
    //       o.ep：這張卡片是在「某一部作品裡面」列出來的一集。片名大家都一樣，所以改寫集名（沒有集名就寫第幾集），圖上也不疊 logo
    const name = o.ep ? (v.epTitle || SITE.epLabel(v) || SITE.nameOf(v)) : SITE.nameOf(v);
    const over = !!v.logo && !v.img && !o.ep;
    // 作品裡的一集、而且沒有集名：第一行已經寫了「第幾季第幾集」，第二行就只寫片長，不重複
    const bare = !!o.ep && !v.epTitle && !!SITE.epLabel(v);
    const logo = over ? `<img class="thumb__logo" src="${esc(v.logo)}" alt="" loading="lazy" decoding="async">` : '';
    return `<a class="card${o.fresh ? ' is-new' : ''}" href="watch.html?v=${v.id}" data-watch="${v.id}"${over ? ` aria-label="${esc(name)}"` : ''} style="view-transition-name:${o.vt || (o.at ? 'r' : 'c')}-${v.id}">
      <div class="thumb${over ? ' has-logo' : ''}">${pic(v)}${logo}${lockBadge(v)}${o.at ? `<span class="thumb__bar"><i style="width:${Math.round(o.at * 100)}%"></i></span>` : ''}</div>
      ${over ? '' : `<h3 class="card__title">${esc(name)}</h3>`}
      <p class="card__meta">${o.ep ? '' : byLine(v)}<span${o.at || bare ? '' : ` data-facts="${v.id}"`}>${o.at ? `剩 ${left} 分鐘` : esc(bare ? (v.secs ? SITE.clock(v.secs) : SITE.day(v.date)) : facts(v))}</span></p>
    </a>`;
  }

  /* ---------- 單支電影的直式卡片（FR-052） ----------
     不屬於任何作品、但有總封面（poster）的影片，和作品卡片排在同一區，用直式的總封面，像動畫作品那樣。
     點下去直接到播放頁（它只有一支，沒有各集可以列）。形變名字和一般卡片相同（c-影片編號）：
     篩選、排序時它和其他卡片一起移動；換頁到播放頁時也和一般卡片一樣。 */
  function movieCard(v, opts) {
    const o = opts || {};
    return `<a class="card card--work card--movie${o.fresh ? ' is-new' : ''}" href="watch.html?v=${v.id}" data-watch="${v.id}" style="view-transition-name:c-${v.id}">
      <div class="thumb thumb--poster"><img src="${esc(v.poster)}" alt="" loading="lazy" decoding="async">${lockBadge(v)}</div>
      <h3 class="card__title">${esc(SITE.nameOf(v))}</h3>
      <p class="card__meta">${byLine(v)}<span data-facts="${v.id}">${esc(facts(v))}</span></p>
    </a>`;
  }

  /* ---------- 作品卡片：一部作品一張直式海報，像資料夾一樣收著它的各集 ----------
     圖：作品資料夾裡的海報（poster）；沒有海報就用橫幅裁成直式，再把 logo 疊在下方。
     下面兩行：作品名稱、「幾季 · 幾集」。點下去列出這部作品的各集（首頁的 home.js 負責）。 */
  function workCard(sid, opts) {
    const o = opts || {};
    const s = SITE.seriesById(sid), list = SITE.workVideos(sid);
    if (!s || !list.length) return '';
    const head = list.find((v) => v.poster) || list.find((v) => v.banner) || list[0];
    const logo = (list.find((v) => v.logo) || {}).logo;
    const seasons = new Set(list.map((v) => (v.season == null ? 1 : v.season))).size;
    const shelf = SITE.shelfOf(list[0]);
    const img = head.poster
      ? `<img src="${esc(head.poster)}" alt="" loading="lazy" decoding="async">`
      : `<img src="${esc(head.banner || BLANK)}" alt="" loading="lazy" decoding="async">${logo ? `<img class="thumb__logo" src="${esc(logo)}" alt="" loading="lazy" decoding="async">` : ''}`;
    return `<a class="card card--work${o.fresh ? ' is-new' : ''}" href="index.html?${shelf ? 'series=' + encodeURIComponent(shelf) + '&' : ''}work=${encodeURIComponent(sid)}#videos" data-work="${esc(sid)}" style="view-transition-name:w-${esc(sid)}">
      <div class="thumb thumb--poster${head.poster || !logo ? '' : ' has-logo'}">${img}</div>
      <h3 class="card__title">${esc(s.name)}</h3>
      <p class="card__meta">${seasons} 季 · ${list.length} 集</p>
    </a>`;
  }

  const L = SITE.labels;   // 側欄固定項目的名稱（FR-048，管理端可以改）

  /* ---------- 帳號選單的內容（電腦，側欄最下面那一列）----------
     業主版-FR-023：「我的」是一頁（wallet.html），原本選單裡的「我的購買」「我追蹤的創作者」都搬進那一頁。選單只剩：
       - 我的：連到 wallet.html；右邊寫還沒完成的訂單有幾張（待付款、等確認；沒有就不寫）
       - 創作者後台（已經是創作者）／成為創作者（打開申請視窗）／創作者申請審核中
       - 更改密碼、登出 */
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  // 視窗關掉之後要縮回去的地方：電腦是側欄最下面的帳號那一列，手機是底部選單的「我的」
  const accountEl = () => [$('#account'), $('#dock [data-nav="me"]')].find(shown) || null;
  // 還沒完成的訂單有幾張：側欄、帳號選單、底部選單的「我的」旁邊都寫
  const ordersBadge = (cls) => {
    const n = (SITE.auth && SITE.club && SITE.club.orders) || 0;
    return n ? `<span class="${cls}" aria-label="${num(n)} 張還沒完成的訂單">${num(n)}</span>` : '';
  };
  function menuHtml() {
    let club = '';
    if (SITE.hasClub && SITE.auth) {
      const c = SITE.club, me = c && c.creator, app = c && c.application;
      if (me) club = me.status === 'active' ? `<a class="nav__item" href="studio.html">${ICON('sparkle')}創作者後台</a>` : '';
      else club = `<button class="nav__item" type="button" data-apply>${ICON('sparkle')}${app && app.status === 'pending' ? '創作者申請審核中' : '成為創作者'}</button>`;
    }
    return `<a class="nav__item" href="wallet.html" data-menu="me">${ICON('user')}我的${ordersBadge('menu__num')}</a>`
      + club + (SITE.auth ? `<button class="nav__item" data-auth="password">${ICON('lock')}更改密碼</button>` : '') + `<button class="nav__item" data-logout>${ICON('logout')}登出</button>`;
  }

  /* ---------- 側欄「我的」那一組（會員才有）----------
     「我的」（連到 wallet.html）下面列出我有方案或有追蹤的創作者，最多 8 位，點了直接到他的創作者頁。
     名單向後台要（GET /api/fan/subs、/api/fan/follows），名稱與頭像從片庫清單的創作者資料拿。
     每換一頁側欄都會重畫：上一次拿到的名單先記在 sessionStorage，換頁時馬上畫出來（底下的分類才不會晚一步被推下去），再向後台確認一次 */
  const MINE_KEY = 'oo.mine';
  const mineOwner = () => { const m = Member.get(); return m ? String(m.id || m.name || '') : ''; };
  let mine = [], mineWho = null;   // 名單（創作者代號）、這份名單是誰的
  // 換了人（登入、登出）或剛載入：先用記著的名單
  function recallMine() {
    const who = mineOwner();
    if (who === mineWho) return;
    mineWho = who;
    mine = [];
    try { const c = JSON.parse(sessionStorage.getItem(MINE_KEY)); if (who && c && c.who === who && Array.isArray(c.ids)) mine = c.ids; } catch (e) { /* 沒有記著的 */ }
  }
  function mineHtml() {
    if (!Member.get()) return '';
    const who = SITE.auth && SITE.hasClub ? mine.map((id) => SITE.creatorById(id)).filter(Boolean).slice(0, 8) : [];
    return `<div class="nav__label">我的</div>
        <a class="nav__item" href="wallet.html" data-nav="me">${ICON('user')}我的${ordersBadge('menu__num')}</a>
        ${who.map((c) => `<a class="nav__item nav__item--who" href="creator.html?id=${encodeURIComponent(c.id)}" data-mine="${esc(c.id)}" title="${esc(c.name)}"><span class="avatar${c.avatar ? ' has-pic' : ''}" aria-hidden="true">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" decoding="async">` : esc((c.name || '?').slice(0, 1))}</span><span class="nav__name">${esc(c.name)}</span></a>`).join('')}`;
  }
  // 把「我的」那一組換成現在的樣子（名單、訂單張數）。內容沒變就不動
  function paintMine(animate) {
    const box = $('#side-mine');
    if (!box) return;
    const html = mineHtml();
    if (box.dataset.html === html) return;
    const put = () => { box.innerHTML = html; box.dataset.html = html; markSide(); };
    // 正在跑別的過渡（例如這一頁自己的資料剛到）：等它跑完再換，不打斷它
    if (animate && shown(box)) Promise.resolve(vtNow && vtNow.finished).catch(() => {}).then(() => morph(put, { flat: true }));
    else put();
  }
  let mineSeq = 0;
  async function loadMine() {
    const who = mineOwner(), my = ++mineSeq;
    if (!$('#side') || !SITE.auth || !SITE.hasClub || !who) { mine = []; return; }
    try {
      const [s, f] = await Promise.all([api('GET', '/api/fan/subs'), api('GET', '/api/fan/follows')]);
      if (my !== mineSeq || who !== mineOwner()) return;   // 等的時候換了人
      const was = mine.join();
      mine = [...new Set([...(s.items || []).map((h) => h.creator && h.creator.id), ...(f.items || [])].filter(Boolean))];
      try { sessionStorage.setItem(MINE_KEY, JSON.stringify({ who, ids: mine })); } catch (e) { /* 不能寫就每一頁重新要 */ }
      paintMine(true);
      if (was !== mine.join()) document.dispatchEvent(new CustomEvent('mine:change'));   // 首頁的「追蹤中的新影片」用同一份名單
    } catch (e) { /* 讀不到：留著手上的名單 */ }
  }

  /* ---------- 側欄（901 以上）：站名、搜尋、首頁、創作者、直播、「我的」一組、分類一組，最下面是帳號 ----------
     每一項都是一頁；「影片」「直式短片」這種同一頁的捲動位置不放在這裡（業主版-FR-023）。
     程式裡 data-series、state.series 這些名字指的都是「側欄的分組」（SITE.shelves；管理端的分類，示範資料是系列） */
  function renderSide() {
    const el = $('#side');
    if (!el) return;
    const m = Member.get();
    const mineNow = mineHtml();
    el.innerHTML = `
      <a class="brand" href="index.html">${esc(SITE.name)}</a>
      <nav class="nav nav--main" aria-label="主選單">
        <span class="nav__ink"></span>
        <a class="nav__item nav__item--find" href="search.html" data-nav="search">${ICON('search')}搜尋</a>
        <a class="nav__item" href="${page === 'home' ? '#top' : 'index.html'}" data-nav="home">${ICON('home')}${esc(L.top)}</a>
        ${SITE.hasClub ? `<a class="nav__item" href="creators.html" data-nav="creators">${ICON('people')}創作者</a>` : ''}
        ${/* 直播：永遠都在；點了到直播的清單頁（live.html），在那裡選要看哪一場。
             有直播正在播時右邊亮一個紅點（使用者 2026-11-17：「左側菜單要永久存在，讓人可以點進去選」） */
          SITE.liveMenu ? `<a class="nav__item" href="live.html" data-nav="live">${ICON('live')}${esc(L.live)}${SITE.streams.length ? '<i class="live-dot" role="img" aria-label="直播中"></i>' : ''}</a>` : ''}
        <div class="nav__mine" id="side-mine"></div>
        ${SITE.shelves.length ? `<div class="nav__label">${esc(L.group)}</div>` : ''}
        ${SITE.shelves.map((s) => {
          // 分類底下的作品：點了分類才展開（樹狀的分支），再點作品就只看那一部
          const works = SITE.worksIn(s.id);
          return `<a class="nav__item" href="${home('videos', '?series=' + s.id)}" data-series="${s.id}"${works.length ? ' aria-expanded="false"' : ''}>${esc(s.name)}</a>${!works.length ? '' : `
        <div class="nav__branch" data-branch="${s.id}"><div class="nav__twigs">${works.map((w) => `<a class="nav__item nav__item--twig" href="${home('videos', '?series=' + s.id + '&work=' + encodeURIComponent(w.id))}" data-work="${esc(w.id)}" data-in="${s.id}">${esc(w.name)}</a>`).join('')}</div></div>`}`;
        }).join('')}
      </nav>
      <div class="side__foot">
        ${m ? `<div class="menu" id="account-menu">${menuHtml()}</div>
               <button class="nav__item" id="account" aria-haspopup="true" aria-expanded="false"><span class="avatar">${esc(m.name.slice(0, 1))}</span>${esc(m.name)}</button>`
            : `<button class="nav__item" data-auth="login">${ICON('user')}登入或註冊</button>`}
      </div>`;
    const box = $('#side-mine');
    box.innerHTML = mineNow;
    box.dataset.html = mineNow;
    $$('[data-search]').forEach((i) => { i.value = query; });
  }

  /* 側欄亮哪一項：各頁自己標（首頁標「首頁」或選到的分類與作品、播放頁標影片的分類、直播頁標「直播」、創作者那兩頁標「創作者」）。
     都沒有標的頁面（搜尋、我的、沒有分類的影片）：亮現在這一格，所以每一頁都有一項亮著。
     第一次要等各頁的程式跑過才補（它們排在這個檔案後面）；之後每次重畫側欄，各頁標完就補 */
  let booted = false;
  function markSide() {
    const side = $('#side');
    if (!side || !booted) return;
    if (!$('.nav__item.is-on', side)) { const a = $(`.nav [data-nav="${tab}"]`, side); if (a) a.classList.add('is-on'); }
    placeInk();
  }
  document.addEventListener('DOMContentLoaded', () => { booted = true; markSide(); });

  /* 側欄的選取底色：找到目前選中的項目，把那塊底「滑」過去。第一次出現時直接就位，不滑。 */
  function placeInk() {
    const nav = $('#side .nav');
    if (!nav) return;
    const ink = $('.nav__ink', nav), on = $('.nav__item.is-on', nav);
    if (!on) { ink.style.setProperty('--on', 0); return; }
    const first = ink.style.getPropertyValue('--on') !== '1';
    if (first) ink.style.transition = 'none';
    ink.style.setProperty('--y', on.offsetTop + 'px');
    ink.style.height = on.offsetHeight + 'px';
    ink.style.setProperty('--on', 1);
    if (first) { void ink.offsetWidth; ink.style.transition = ''; }
  }

  /* 側欄的分支（分類底下的作品）：open 是要展開的那個分類（null 就全部收起）。
     展開、收起是用高度慢慢變的；這段時間底下的項目會跟著上下移動，所以選取底色每一格都重新對位，才不會落在舊的位置 */
  let inkFollow = 0;
  function setBranch(open) {
    let changed = false;
    $$('#side .nav__branch').forEach((b) => {
      const on = b.dataset.branch === open;
      if (b.classList.contains('is-open') !== on) changed = true;
      b.classList.toggle('is-open', on);
      const head = b.previousElementSibling;
      if (head) head.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    placeInk();
    if (!changed) return;
    const until = performance.now() + 520;
    cancelAnimationFrame(inkFollow);
    const step = () => { placeInk(); if (performance.now() < until) inkFollow = requestAnimationFrame(step); };
    inkFollow = requestAnimationFrame(step);
  }

  /* ---------- 手機底部選單（900 以下）：四格，每一格都是一頁 ----------
     首頁、創作者、搜尋、我的。「我的」前面：會員是頭像字，訪客是人像圖示；有還沒完成的訂單時右上角寫張數。
     示範資料（沒有會員制度）沒有「創作者」那一格 */
  function renderDock() {
    const el = $('#dock');
    if (!el) return;
    const m = Member.get();
    el.innerHTML = `
      <a class="dock__item" href="${page === 'home' ? '#top' : 'index.html'}" data-nav="home">${ICON('home')}${esc(L.top)}</a>
      ${SITE.hasClub ? `<a class="dock__item" href="creators.html" data-nav="creators">${ICON('people')}創作者</a>` : ''}
      <a class="dock__item" href="search.html" data-nav="search">${ICON('search')}搜尋</a>
      <a class="dock__item" href="wallet.html" data-nav="me"><span class="dock__me">${m ? `<span class="avatar">${esc(m.name.slice(0, 1))}</span>` : ICON('user')}${ordersBadge('dock__num')}</span>我的</a>`;
    markDock();
  }
  /* 底部選單亮哪一格：一定有一格亮著，由這裡說了算（現在這一格，見最上面的 tab）。
     別頁的程式（creator.js…）也會去標「創作者」那一格：它們一動，這裡就照現在這一格重新標一次 */
  function markDock() {
    const dock = $('#dock');
    if (!dock) return;
    const want = $(`[data-nav="${tab}"]`, dock) ? tab : 'home';
    $$('.dock__item', dock).forEach((a) => {
      const on = a.dataset.nav === want;
      if (a.classList.contains('is-on') !== on) a.classList.toggle('is-on', on);
      if (on && a.getAttribute('aria-current') !== 'page') a.setAttribute('aria-current', 'page');
      if (!on && a.hasAttribute('aria-current')) a.removeAttribute('aria-current');
    });
  }
  if ($('#dock')) new MutationObserver(markDock).observe($('#dock'), { subtree: true, attributes: true, attributeFilter: ['class'] });

  /* ---------- 返回鍵（手機版面）----------
     第二層的頁面（播放頁、創作者頁、指定了場次的直播頁）左上固定一顆。
     有同站的上一頁就回上一頁；沒有（直接打開這個網址、從別的網站連進來）就回現在這一格的第一層頁面 */
  const canGoBack = () => {
    // 瀏覽器有「這個網站在這個分頁走過的紀錄」就用它（只算同站的）；沒有就看來源是不是同站
    if (window.navigation && typeof window.navigation.canGoBack === 'boolean') return window.navigation.canGoBack;
    try { return history.length > 1 && !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (e) { return false; }
  };
  if (page === 'watch' || page === 'creator' || (page === 'live' && new URLSearchParams(location.search).get('id'))) {
    const back = document.createElement('button');
    back.type = 'button';
    back.id = 'back';
    back.className = 'back';
    back.setAttribute('aria-label', '返回');
    back.innerHTML = ICON('chevL');
    back.addEventListener('click', () => { if (canGoBack()) history.back(); else location.href = TAB_HOME[tab]; });
    document.body.insertBefore(back, document.body.firstChild);
  }

  /* ---------- 提示訊息 ---------- */
  let toastTimer = 0;
  function toast(msg) {
    let t = $('#toast');
    if (t) t.remove();
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast panel';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.add('is-out'); setTimeout(() => t.remove(), 220); }, 2400);
  }

  /* ---------- 帳號選單（電腦）：從側欄最下面的帳號那一列長出來。手機沒有這個選單：「我的」是一頁 ---------- */
  function toggleMenu(force) {
    const menu = $('#account-menu'), btn = $('#account');
    if (!menu || !btn) return;
    const open = force === undefined ? !menu.classList.contains('is-open') : force;
    menu.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* ---------- 註冊／登入視窗 ----------
     開啟：視窗從「按下去的那個東西」擴張出來。
     關閉：縮回原本那個東西；登入成功時，縮到側欄最下面的帳號那一列（手機是底部選單的「我的」）。 */
  const COPY = {
    // 照實寫（業主版-FR-023）：註冊之後看得到的是「登入會員就能看」的影片；方案專屬與單片解鎖的要另外買（業主版-FR-026 改字）。示範資料沒有會員制度
    register: { title: '註冊會員', lead: SITE.hasClub ? '註冊之後就能看會員影片；方案專屬與單片解鎖的影片要另外買。' : '註冊之後就能觀看會員影片。', cta: '建立帳號' },
    login: { title: '登入', lead: '歡迎回來。', cta: '登入' },
    password: { title: '更改密碼', lead: '改好之後，下次登入請用新的密碼。', cta: '更改密碼' }
  };
  // 視窗最下面的小字：示範模式的說明，或是目前註冊方式的說明
  const authNote = (mode) => (!SITE.auth ? '示範模式：輸入的內容不會被送出，也不會被儲存。'
    : mode !== 'register' ? ''
      : { approval: '註冊之後，要等管理員核准才能登入。', invite: '目前需要邀請碼才能註冊。', closed: '目前暫停註冊。已經有帳號的話，請直接登入。' }[SITE.registration] || '');
  let authTrigger = null, lastFocus = null;
  // 這台裝置成功登入過（真正的會員制才記，記在 localStorage）：之後不管從哪裡打開，都先開「登入」那一頁
  const KNOWN = 'oo.known';
  const known = () => { try { return SITE.auth && localStorage.getItem(KNOWN) === '1'; } catch (e) { return false; } };
  const setKnown = () => { try { localStorage.setItem(KNOWN, '1'); } catch (e) { /* 不能寫：下次照舊先開註冊 */ } };

  /* 視窗上面那一句說明：照「為什麼打開」來寫。各頁只傳得進「原因」與「按下去的東西」，所以在這裡自己判斷，判斷不出來就用不會錯的說法：
       watch  登入會員就能看的影片。直播寫「這場直播」，不寫「這支影片」
       plan   要方案或要單片解鎖。知道是哪一支影片（卡片、主打按鈕、播放頁）才照它的鎖頭寫（lockInfo，業主版-FR-026 規格第 5 節）：
              要方案的寫方案，只能單片解鎖的寫單片解鎖；方案現在不賣、又不能單片解鎖的寫「目前不開放購買」，不叫他之後去選方案；
              按的是購買的按鈕、或不知道是哪一支：只說之後可以接著買
       custom 創作者頁客製影片卡的「提出需求」（業主版-FR-026）：登入之後接著打開送出需求的視窗 */
  let authCtx = { reason: '', trigger: null, video: null };
  function leadOf(mode) {
    const c = COPY[mode] || COPY.register;
    if (mode === 'password') return c.lead;
    const act = mode === 'login' ? '登入' : '註冊';
    const { reason, trigger, video } = authCtx;
    const from = (sel) => !!(trigger && trigger.isConnected && trigger.closest(sel));
    if (reason === 'watch') return page === 'live' || from('[data-live]') ? `這場直播是會員專屬，${act}之後就能觀看。` : `這支影片是會員專屬，${act}之後就能觀看。`;
    if (reason === 'plan') {
      const v = video || (page === 'watch' ? SITE.byId(new URLSearchParams(location.search).get('v')) : null);
      const K = v && lockInfo(v);
      if (K && !from('#buy-video, [data-buy]')) {
        const named = K.ref ? `「${K.ref.name}」以上的` : '';
        if (K.kind === 'price' && !(v.lock.plan && K.on)) return `這支影片要單片解鎖才能看：${act}之後就能購買。`;
        if (K.kind === 'free') return K.on ? `持有${named}方案就能直接看這支影片：${act}之後，再到創作者頁選方案。` : `這支影片是${named}方案才看得到，這個方案目前不開放購買。`;
        if (K.kind === 'none' || !K.on) return K.kind === 'none' ? '這支影片目前不開放。' : `這支影片是${named}方案專屬，這個方案目前不開放購買。`;
        return `這支影片是${named}方案專屬：${act}之後，再到創作者頁選方案。`;
      }
      return `${act}之後就能接著購買。`;
    }
    if (reason === 'custom') return `${act}之後可以向創作者提出客製影片的需求。`;
    return c.lead;
  }

  function setAuthMode(mode) {
    const modal = $('#auth-modal');
    if (!modal) return;
    const c = COPY[mode] || COPY.register;
    $('#auth-title', modal).textContent = c.title;
    $('.sheet__lead', modal).textContent = leadOf(mode);
    const submit = $('button[type=submit]', modal);
    submit.textContent = c.cta;
    submit.disabled = SITE.auth && mode === 'register' && SITE.registration === 'closed';
    modal.dataset.mode = mode;
    $$('[data-only]', modal).forEach((f) => { f.hidden = !f.dataset.only.split(' ').includes(mode); });
    const note = $('.sheet__note', modal);
    note.textContent = authNote(mode);
    note.hidden = !note.textContent;
    setAuthError('');
  }

  // 視窗裡的錯誤訊息；field 是出錯的那一欄，游標移過去
  function setAuthError(msg, field) {
    const el = $('#auth-error');
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
    const input = field && $(`#auth-form [name="${field}"]`);
    if (input) { input.focus(); input.select(); }
  }

  /* ---------- 登入之後接著做（業主版-FR-023）----------
     訪客按了要登入才能做的東西（影片卡片、主打按鈕、追蹤、打賞、選方案、留言…）而跳出登入視窗時，記下他按的是什麼（after）；
     登入或註冊成功、片庫清單重新讀完之後：
       - 是連結：前往那個網址
       - 是按鈕：畫面多半重畫過了，在頁面上重新找到同一顆，替他按一次。最多等 3 秒，找不到就算了
     怎麼找同一顆：有 id 用 id；沒有就用它自己的 data 屬性，前面加上最近一層有 id 或 data 屬性的外層。
     寫在這裡而不是各頁：每一頁打開登入視窗都是 Shell.openAuth(模式, 原因, 按下去的東西)，這裡一次處理。
     單純的「登入」按鈕、帳號那一列沒有下一步，不記。這一頁會自己重新載入的（直播頁登入之後）：先記在 sessionStorage，載入之後接著找。
     註冊方式是「要核准」、還不能登入時不接著做 */
  const AFTER_KEY = 'oo.after';
  const VOLATILE = /^data-(busy|state|armed|open|html)$/;   // 會跟著狀態變的屬性，不拿來認
  const dataSel = (el) => [...el.attributes].filter((a) => a.name.startsWith('data-') && !VOLATILE.test(a.name)).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  let after = null;       // 登入之後要接著做的事：{ href } 或 { sel }
  let resuming = false;   // 正在替他按那一顆：這一下不能又把登入視窗打開
  function afterOf(el) {
    if (!el || !el.closest || !el.isConnected || el.closest('.menu, .side__foot, #dock')) return null;
    const link = el.closest('a[href]');
    if (link) return (link.getAttribute('href') || '').startsWith('#') ? null : { href: link.href };
    const btn = el.closest('button, [role="button"]') || el;
    if (btn.id) return { sel: '#' + CSS.escape(btn.id) };
    if (btn.hasAttribute('data-auth')) return null;
    const own = dataSel(btn);
    if (!own) return null;
    let ctx = '';
    for (let p = btn.parentElement; p && p !== document.body; p = p.parentElement) {
      const d = p.id ? '#' + CSS.escape(p.id) : dataSel(p);
      if (d) { ctx = d + ' '; break; }
    }
    return { sel: ctx + btn.tagName.toLowerCase() + own };
  }
  // 先記在 sessionStorage：登入之後這一頁自己重新載入的話（直播頁），載入完接著找
  const stash = (job) => { try { if (job && job.sel) sessionStorage.setItem(AFTER_KEY, JSON.stringify({ sel: job.sel, t: Date.now(), at: location.pathname + location.search })); } catch (e) { /* 不能寫：重新載入的話就不接了 */ } };
  const unstash = () => { try { sessionStorage.removeItem(AFTER_KEY); } catch (e) { /* 同上 */ } };
  function resume(job) {
    if (!job || !Member.get()) { unstash(); return; }
    if (job.href) { location.href = job.href; return; }
    const until = Date.now() + 3000;
    const tryOnce = () => {
      // 過渡還在跑、還有視窗開著：等一下再找（這時按下去會落在整頁上，或被視窗擋住）
      let el = null;
      try { el = !vtNow && !$('.modal') ? $(job.sel) : null; } catch (e) { unstash(); return; }
      if (el && shown(el) && !el.disabled && !el.dataset.busy && !el.hasAttribute('data-auth')) {
        unstash();
        resuming = true;
        try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window })); } finally { resuming = false; }
        return;
      }
      if (Date.now() < until) setTimeout(tryOnce, 120); else unstash();
    };
    setTimeout(tryOnce, 250);   // 先讓這一頁把「登入之後」的畫面換好
  }
  // 這一頁是登入之後自己重新載入的：接著找剛才那一顆
  document.addEventListener('DOMContentLoaded', () => {
    let job = null;
    try { job = JSON.parse(sessionStorage.getItem(AFTER_KEY)); } catch (e) { /* 沒有 */ }
    if (job && job.sel && job.at === location.pathname + location.search && Date.now() - job.t < 10000) resume({ sel: job.sel });
    else if (job) unstash();
  });

  /* opts.video：為了哪一支影片打開的（卡片、主打按鈕），說明照它的鎖頭寫；opts.after：登入之後要接著做的事（沒給就從 trigger 推） */
  function openAuth(mode, reason, trigger, opts) {
    const host = $('#modal-root');
    if (!host || $('#auth-modal') || resuming) return;
    const o = opts || {};
    if (mode !== 'password' && known()) mode = 'login';
    const login = mode === 'login';
    const real = SITE.auth;   // 真正的會員制：欄位讓瀏覽器記住密碼、新密碼要夠長
    lastFocus = document.activeElement;
    authTrigger = trigger || null;
    authCtx = { reason: reason || '', trigger: authTrigger, video: o.video || null };
    after = mode === 'password' ? null : o.after !== undefined ? o.after : afterOf(authTrigger);
    const giveBack = lend(authTrigger, 'sheet'); // 變化前：名字在按下去的東西上
    morph(() => {
      giveBack();                                // 變化後：名字回到視窗上
      host.innerHTML = `
      <div class="modal" id="auth-modal" data-reason="${esc(reason || '')}">
        <div class="modal__dim" data-close></div>
        <div class="sheet panel" role="dialog" aria-modal="true" aria-labelledby="auth-title">
          <button class="sheet__x" data-close aria-label="關閉">${ICON('x')}</button>
          <h2 id="auth-title"></h2>
          <p class="sheet__lead"></p>
          <div class="seg" data-name="auth" role="tablist" aria-label="註冊或登入" data-only="register login">
            <span class="seg__blob"></span>
            <button class="seg__item${login ? '' : ' is-on'}" data-value="register" role="tab" type="button">註冊</button>
            <button class="seg__item${login ? ' is-on' : ''}" data-value="login" role="tab" type="button">登入</button>
          </div>
          <form id="auth-form" novalidate>
            <label class="field" data-only="register"><span>暱稱</span><input name="nick" maxlength="16" autocomplete="${real ? 'nickname' : 'off'}"></label>
            <label class="field" data-only="register login"><span>Email</span><input name="email" type="email" autocomplete="${real ? 'username' : 'off'}"></label>
            <label class="field" data-only="register login"><span>密碼${real ? '<i data-only="register">至少 8 個字</i>' : ''}</span><input name="pw" type="password" autocomplete="${real ? (login ? 'current-password' : 'new-password') : 'off'}"></label>
            ${real && SITE.registration === 'invite' ? '<label class="field" data-only="register"><span>邀請碼</span><input name="invite" maxlength="16" autocomplete="off" autocapitalize="characters"></label>' : ''}
            ${real ? `<label class="field" data-only="password"><span>目前的密碼</span><input name="old" type="password" autocomplete="current-password"></label>
            <label class="field" data-only="password"><span>新的密碼<i>至少 8 個字</i></span><input name="new" type="password" autocomplete="new-password"></label>` : ''}
            <p class="sheet__err" id="auth-error" role="alert" hidden></p>
            <button class="btn btn--primary btn--block" type="submit"></button>
            ${real ? '<p class="sheet__forgot" data-only="login">忘記密碼？請聯絡網站的業主重設。</p>' : ''}
          </form>
          <p class="sheet__note"></p>
        </div>
      </div>`;
      setAuthMode(mode === 'password' ? 'password' : login ? 'login' : 'register');
      Seg.init(host);
      const first = $('.field:not([hidden]) input', host);
      if (first) first.focus({ preventScroll: true });
    }, { flat: true });
  }

  /* opts.change：關閉的同時要一起發生的變化（例如登入成功）；opts.to：回傳視窗要縮回去的目標。
     每一種關法都把「之後要接著做的事」清掉（按 ✕、Esc、點旁邊就不接了）；登入成功的那一次，送出的那一段會先把它拿走。
     回傳：視窗縮回去、變化也套用好了的那一刻（變化是包在過渡裡的，瀏覽器晚一格才執行）。「接著做」要等它 */
  function closeAuth(opts) {
    const modal = $('#auth-modal');
    if (!modal) return Promise.resolve();
    const o = opts || {};
    after = null;
    let giveBack = () => {};
    const closed = morph(() => {
      modal.remove();
      if (o.change) o.change();
      const target = [o.to && o.to(), authTrigger].find(shown);
      giveBack = lend(target, 'sheet');
      authTrigger = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack()); // vt-close：縮回去時的淡出節奏和展開時相反（見 glass.css）
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
    return closed;
  }

  /* ---------- 成為創作者的申請視窗（業主版-FR-003） ----------
     從按下去的東西展開（帳號選單裡的那一項是從帳號那一列；創作者清單頁是那顆按鈕），和登入視窗同一種過渡。
     打開之前先問後台我的申請（GET /api/creator/me），問好了才展開：
       - 還沒申請、上次沒通過：填名稱、介紹、收款資料，送給業主審核。上次沒通過時寫出原因，名稱與介紹帶上次填的
       - 審核中：只顯示送出的內容
       - 已經是創作者（例如另一個分頁剛核准）：直接到創作者後台（studio.html），和帳號選單的「創作者後台」同一個地方
     送出之後重新讀片庫清單（帳號選單那一項變成「創作者申請審核中」），視窗縮回按下去的地方 */
  let applyFrom = null, applyFocus = null;   // applyFrom：展開的起點（選擇器），縮回去時重新找（那一塊可能重畫過）
  const ymd = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  async function openApply(trigger) {
    const host = $('#modal-root');
    if (!host || $('#apply-modal') || $('#auth-modal') || !trigger || trigger.dataset.busy) return;
    if (!Member.get()) { openAuth('register', '', trigger); return; }
    trigger.dataset.busy = '1';   // 問後台的時候不理會連按
    let mine;
    try { mine = await api('GET', '/api/creator/me'); }
    catch (err) { toast(err.message); return; }
    finally { delete trigger.dataset.busy; }
    if (mine.creator) { location.href = 'studio.html'; return; }
    applyFocus = document.activeElement;
    applyFrom = trigger.id ? '#' + trigger.id : null;
    const giveBack = lend(trigger, 'sheet');   // 變化前：名字在按下去的東西上
    morph(() => {
      giveBack();                              // 變化後：名字回到視窗上
      host.innerHTML = applyHtml(mine.application);
      const first = $('#apply-form input', host);
      (first || $('#apply-modal .sheet', host)).focus({ preventScroll: true });
    }, { flat: true });
  }
  function applyHtml(app) {
    const pending = !!app && app.status === 'pending';
    const was = app && app.status === 'rejected' ? app : null;
    const body = pending
      ? `<dl class="apply__sum">
          <div><dt>創作者名稱</dt><dd>${esc(app.name)}</dd></div>
          ${app.about ? `<div><dt>介紹</dt><dd>${esc(app.about)}</dd></div>` : ''}
        </dl>
        <button class="btn btn--primary btn--block apply__ok" type="button" data-apply-close>好</button>`
      : `<form id="apply-form" novalidate>
          <label class="field"><span>創作者名稱<i>顯示在你的頁面與每支影片上</i></span><input name="cname" maxlength="40" autocomplete="off" value="${esc(was ? was.name : '')}"></label>
          <label class="field"><span>介紹<i>選填</i></span><textarea name="about" maxlength="2000" rows="3">${esc(was ? was.about || '' : '')}</textarea></label>
          <label class="field"><span>收款資料<i>只有業主看得到，之後也能改</i></span><textarea name="payout" maxlength="500" rows="2" placeholder="例如銀行帳戶，或 USDT 的錢包地址"></textarea></label>
          <p class="sheet__err" id="apply-error" role="alert" hidden></p>
          <button class="btn btn--primary btn--block" type="submit">送出申請</button>
        </form>`;
    return `<div class="modal" id="apply-modal">
      <div class="modal__dim" data-apply-close></div>
      <div class="sheet panel" role="dialog" aria-modal="true" aria-labelledby="apply-title" tabindex="-1">
        <button class="sheet__x" data-apply-close aria-label="關閉">${ICON('x')}</button>
        <h2 id="apply-title">${pending ? '申請審核中' : '成為創作者'}</h2>
        <p class="sheet__lead">${pending ? `你在 ${ymd(app.createdAt)} 送出的申請，業主還在審核。` : '填好之後送給業主審核。通過之後就有自己的創作者頁，可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制。'}</p>
        ${was ? `<p class="apply__was">上次的申請沒有通過${was.note ? '：' + esc(was.note) : '。'}</p>` : ''}
        ${body}
        ${pending ? '' : '<p class="sheet__note">審核的結果會顯示在「我的」那一頁。</p>'}
      </div>
    </div>`;
  }
  function closeApply() {
    const modal = $('#apply-modal');
    if (!modal) return;
    let giveBack = () => {};
    morph(() => {
      modal.remove();
      const target = [applyFrom && $(applyFrom), accountEl()].find(shown);
      giveBack = lend(target, 'sheet');
      applyFrom = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack());
    if (applyFocus && applyFocus.isConnected) applyFocus.focus({ preventScroll: true });
  }

  /* ---------- 事件 ---------- */
  // 前往播放頁時借出去的形變名字。從播放頁按「上一頁」回來時，瀏覽器可能直接拿出這一頁原本的畫面，
  // 這時要把名字還回去，否則下一次點別的影片會有兩個東西同名，過渡就不會播
  let leaving = null;
  addEventListener('pageshow', () => { if (leaving) { leaving(); leaving = null; } });

  document.addEventListener('click', (e) => {
    const t = e.target;
    const auth = t.closest('[data-auth]');
    if (auth) { e.preventDefault(); const inMenu = !!auth.closest('.menu'); toggleMenu(false); openAuth(auth.dataset.auth, '', inMenu ? accountEl() : auth); return; }
    // 現在這一格再按一次（已經在那一頁）：不重新載入，捲回最上面。首頁那一格由 home.js 處理（還要離開選到的分類）
    const here = t.closest('#dock [data-nav], #side .nav [data-nav]');
    if (here && page !== 'home' && TAB_OF[page] === here.dataset.nav && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
      e.preventDefault();
      window.scrollTo({ top: 0 });   // 整頁設了平滑捲動（glass.css）；「減少動態效果」時直接到
      return;
    }
    if (t.closest('[data-close]')) { closeAuth(); return; }

    // 進入直播：訪客不前往，註冊視窗從這顆按鈕擴張出來（和影片一樣）。
    // 會員照連結前往直播頁（live.html）；走之前把「播放區」的形變名字借給直播輪播的那張大圖，換頁時它會放大成直播頁的播放區
    const live = t.closest('[data-live]');
    if (live) {
      if (!Member.get()) { e.preventDefault(); openAuth('register', 'watch', live, { after: { href: live.href } }); return; }
      if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
        const im = live.closest('.hero') && $('.hero__img.is-on:not(.is-blank)', live.closest('.hero'));
        if (im) leaving = lend(im, 'player');
      }
      return;
    }

    // 卡片上的創作者名字：到創作者頁（業主版-FR-003）
    const by = t.closest('[data-creator]');
    if (by) { e.preventDefault(); location.href = 'creator.html?id=' + encodeURIComponent(by.dataset.creator); return; }
    const watch = t.closest('[data-watch]');
    if (watch) {
      // 訪客：不前往播放頁，註冊視窗從這張影片的圖（或這顆按鈕）擴張出來。公開的影片例外：訪客也能直接看（業主版-FR-003）
      // 要方案或要單片解鎖的影片：視窗的說明照它的鎖頭寫（見 leadOf）。登入之後接著前往這支影片的播放頁
      const pv = SITE.byId(watch.dataset.watch);
      if (!Member.get() && !(pv && pv.access === 'public')) { e.preventDefault(); openAuth('register', pv && pv.lock ? 'plan' : 'watch', $('.thumb', watch) || watch, { video: pv, after: watch.href ? { href: watch.href } : null }); return; }
      // 會員：照連結前往播放頁（watch.html）。走之前把「播放區」的形變名字借給這張影片的圖
      // （主打區的按鈕則是借給主打大圖），換頁時瀏覽器就會把這張圖放大成播放頁的播放區。
      // 按著 ⌘、Ctrl、Shift、Alt 或用中鍵是要開在新分頁，這一頁不會離開，所以不借
      if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
        // 首頁可能有兩個輪播（上面是直播）：只找這顆按鈕所在的那一個輪播裡的大圖
        leaving = lend($('.thumb', watch) || (watch.closest('.hero') && $('.hero__img.is-on', watch.closest('.hero'))) || null, 'player');
      }
      return;
    }

    if (t.closest('[data-logout]')) {
      toggleMenu(false);
      // 後台把登入狀態清掉；就算沒連上，這一頁也先登出。登出之後重新讀片庫清單：要方案的影片又鎖起來（業主版-FR-003）
      if (SITE.auth) api('POST', '/api/auth/logout').catch(() => {}).then(() => SITE.refresh());
      morph(() => Member.clear());
      toast('已登出');
      return;
    }
    const ap = t.closest('[data-apply]');
    if (ap) { e.preventDefault(); const inMenu = !!ap.closest('.menu'); toggleMenu(false); openApply(inMenu ? accountEl() : ap); return; }
    if (t.closest('[data-apply-close]')) { closeApply(); return; }
    if (t.closest('#account')) { toggleMenu(); return; }
    if (!t.closest('.menu')) toggleMenu(false);
    // 在創作者頁按了「追蹤」：側欄「我的」底下的名單晚一點重新要一次（追蹤是那一頁自己送的）
    if (t.closest('#follow') && Member.get()) setTimeout(loadMine, 1200);
  });

  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'auth-form') return;
    e.preventDefault();
    const f = e.target.elements;
    if (!SITE.auth) {
      // 示範模式：只取暱稱；Email 與密碼完全不讀取
      const nick = (f.nick.value || '').trim() || '會員';
      const next = after;
      closeAuth({ change: () => Member.set({ name: nick }), to: accountEl }).then(() => resume(next));   // 接著做原本那件事（見「登入之後接著做」）
      toast(`歡迎，${nick}`);
      return;
    }
    // 真正的會員：交給後台；等回應的時候按鈕先停用，失敗就把原因寫在視窗裡
    const mode = $('#auth-modal').dataset.mode, btn = $('button[type=submit]', e.target);
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      if (mode === 'password') {
        await api('POST', '/api/auth/password', { old: f.old.value, password: f.new.value });
        closeAuth();
        toast('密碼已更改');
        return;
      }
      const out = mode === 'login'
        ? await api('POST', '/api/auth/login', { email: f.email.value, password: f.pw.value })
        : await api('POST', '/api/auth/register', { email: f.email.value, name: f.nick.value, password: f.pw.value, invite: f.invite ? f.invite.value : '' });
      if (out.pending) { closeAuth(); toast('註冊好了，等管理員核准後就能登入'); return; }   // 還不能登入：不接著做
      SITE.progress = out.progress || {};
      setKnown();
      const next = after;
      stash(next);      // 這一頁登入之後會自己重新載入的話（直播頁），載入完接著找那一顆
      const closed = closeAuth({ change: () => Member.set(out.me), to: accountEl });
      toast(`歡迎，${out.me.name}`);
      // 登入之後重新讀片庫清單：這個人看得到的播放網址與鎖頭（業主版-FR-003）；
      // 讀完、視窗也縮回去了，接著做原本那件事（業主版-FR-023）
      Promise.all([SITE.refresh(), closed]).then(() => resume(next));
    } catch (err) {
      btn.disabled = false;
      morph(() => setAuthError(err.message, err.field), { flat: true });   // 視窗長高，把原因顯示出來
    }
  });

  // 送出成為創作者的申請（業主版-FR-003）：成功就重新讀片庫清單（帳號選單換成「審核中」），視窗縮回去；失敗把原因寫在視窗裡
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'apply-form') return;
    e.preventDefault();
    const f = e.target.elements, btn = $('button[type=submit]', e.target);
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await api('POST', '/api/creator/apply', { name: f.cname.value, about: f.about.value, payout: f.payout.value });
      await SITE.refresh();
      closeApply();
      toast('申請已送出，等業主審核');
    } catch (err) {
      btn.disabled = false;
      morph(() => {
        const el = $('#apply-error');
        if (el) { el.textContent = err.message; el.hidden = false; }
        const bad = err.field === 'name' ? f.cname : err.field && f[err.field];
        if (bad) bad.focus({ preventScroll: true });
      }, { flat: true });
    }
  });

  // 申請視窗：開始改欄位，上一次的錯誤訊息就收起來（視窗變矮也有過渡）
  document.addEventListener('input', (e) => {
    const err = e.target.closest && e.target.closest('#apply-form') && $('#apply-error');
    if (err && !err.hidden) morph(() => { err.hidden = true; }, { flat: true });
  });

  document.addEventListener('seg:change', (e) => {
    if (e.detail.name === 'auth') morph(() => setAuthMode(e.detail.value), { flat: true }); // 視窗的高度跟著變形
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeAuth(); closeApply(); toggleMenu(false); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
      const box = $$('[data-search]').find(shown); // 按 / 直接跳到搜尋框
      if (box) { e.preventDefault(); box.focus(); }
    }
    if (e.key === 'Tab') { // 視窗開著時，Tab 只在視窗內循環
      const modal = $('#auth-modal') || $('#apply-modal');
      if (!modal) return;
      const f = $$('button, input, textarea', modal).filter((x) => shown(x) && !x.disabled);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
  });

  // 搜尋：首頁與搜尋頁邊打邊找（各自聽 search 這個通知）；其他頁按 Enter 回首頁搜尋
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-search]')) return;
    query = e.target.value.trim();
    $$('[data-search]').forEach((i) => { if (i !== e.target) i.value = e.target.value; });
    document.dispatchEvent(new CustomEvent('search', { detail: query }));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches || !e.target.matches('[data-search]')) return;
    if (page !== 'home' && page !== 'search') location.href = 'index.html?q=' + encodeURIComponent(e.target.value.trim()) + '#videos';
  });

  /* ---------- 側欄的收合按鈕（901 以上才有）：狀態會記住；收合時內容「移過去」補滿，不是瞬間跳過去 ----------
     900 以下沒有側欄、也沒有這顆按鈕：一律是底部選單（業主版-FR-023 拿掉了「601～900 把側欄收成抽屜」那一種排法） */
  const toggle = $('#side-toggle');
  function setSide(open, save) {
    root.classList.toggle('side-off', !open);
    if (toggle) {
      const label = open ? '收合選單' : '展開選單';
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
    if (save) {
      try { localStorage.setItem('oo.side', open ? 'on' : 'off'); } catch (e) { /* 無法寫入時，這次有效、下次不記得 */ }
    }
  }
  if (toggle) {
    toggle.innerHTML = ICON('sidebar');
    // vt-shift：整個版面左右移動的變化。告訴樣式表「找片列裡的東西要整塊一起走」（見 home.css）
    toggle.addEventListener('click', () => morph(() => setSide(root.classList.contains('side-off'), true), { flag: 'vt-shift' }));
    setSide(!root.classList.contains('side-off'), false);
  }

  /* ---------- 真實影片：瀏覽器讀到影片後，補上片長、畫質、直式或橫式 ----------
     用影片畫面當縮圖時，瀏覽器會順便讀到這些資訊。補到資料上，再更新畫面上寫著這支影片的那一行。
     video:facts 事件讓各頁知道「這支影片的資訊更新了」；turned 代表直式、橫式的判斷改變了。 */
  document.addEventListener('loadedmetadata', (e) => {
    const el = e.target, id = el && el.dataset ? el.dataset.frame : '';
    const v = id ? SITE.byId(id) : null;
    if (!v) return;
    const was = v.orient;
    if (isFinite(el.duration) && el.duration > 0 && !v.secs) v.secs = Math.round(el.duration);
    if (el.videoWidth && el.videoHeight) {
      v.orient = el.videoHeight > el.videoWidth ? 'v' : 'h';
      const p = Math.min(el.videoWidth, el.videoHeight);
      if (!v.res) v.res = p >= 2160 ? '4K' : p >= 1440 ? '1440p' : p >= 1080 ? '1080p' : p >= 720 ? '720p' : p + 'p';
    }
    $$(`[data-facts="${id}"]`).forEach((p) => { p.textContent = facts(v); });
    document.dispatchEvent(new CustomEvent('video:facts', { detail: { id, turned: v.orient !== was } }));
  }, true);

  // 片庫清單重新讀過（登入、買了方案、送出申請，業主版-FR-003）：帳號選單的「成為創作者」那一項、
  // 「我的」旁邊的訂單張數、側欄「我的」底下的創作者跟著換
  document.addEventListener('catalog:change', () => {
    const m = $('#account-menu');
    if (m) m.innerHTML = menuHtml();
    renderDock();
    paintMine(false);
    loadMine();
  });

  window.Shell = { tab, tabHome: TAB_HOME[tab], matches, mine: () => (Member.get() ? mine.slice() : []), Member, api, setSide, setBranch, card, workCard, movieCard, thumb, pic, facts, esc, toast, openAuth, openApply, morph, lend, placeInk, shown, lockInfo, setQuery(q) { query = q; $$('[data-search]').forEach((i) => { i.value = q; }); } };
  sync();
})();
