/*
 * 創作者後台的「頁面」（頁面編輯器；原本叫「版面」，業主版-FR-013；業主版-FR-023 改成「點什麼就改什麼」）：studio.html#/page
 * ------------------------------------------------------------
 * 左邊是畫布：嵌一個小頁面（canvas.html），用和創作者頁同一套程式把草稿畫出來，所以畫布和真的頁面長得一樣。
 * 右邊是設定欄。草稿由這一頁保管：每改一次就把新的草稿送給畫布（馬上看得到），停手一下自動存到後台；
 * 按「發佈」觀眾才看到。草稿只記創作者改過的那幾項（名稱、介紹、一句話、頭像、封面沒改就不放）。
 *
 * 這一支比 site/js/studio.js 先載入，只放 window.StudioPage 給它用：
 *   render 畫出這一頁、load 向後台讀資料、mount 畫好之後接上畫布、leave 離開這一頁時收尾。
 * 和後台說話、過渡、提示這些小工具向 window.Studio 拿（studio.js 開始之前就放好了）。
 * 設定欄是兩層（業主版-FR-023；原本是一顆切換鈕「頁面／區塊」），像手機的「設定」：
 *   第一層「結構」：頁首、照頁面上的順序列出每一列區塊（前面的把手可以拖著換順序；兩三欄的列框成一組，組上直接切欄數與欄寬）、加區塊、顏色、版本。
 *   第二層：點了某一行、或在畫布上點了東西就進去（頁首、某一個區塊、顏色、版本），最上面「‹ 結構」回第一層。
 *   畫布與設定欄接在一起：點畫布上的封面、頭像、名稱、一句話、連結進「頁首」並標出那一格；點區塊進那一塊；點空白回第一層。
 * 標題列：狀態膠囊（儲存中… → 已存成草稿；有地方要改可以按）、復原與重做（最近 20 步）、「預覽草稿」、「發佈」。
 * 業主的說明、別的地方改過了、存不進去的原因：畫布上方的一條（bannerHtml），不在設定欄裡。
 *
 * 存草稿的規矩（後台 backend/page-store.js）：
 *   - 每次存都帶序號（seq）。別的地方（例如另一個分頁）存過，後台回 409：這裡不默默蓋掉，問要「載入最新的」還是「用這一份蓋過去」。
 *   - 被業主鎖住時後台回 423：畫布上方那一條寫出業主的說明，不能再改（畫布上也不顯示小工具列與「＋」）。
 *   - 不合規的草稿（名稱空白、網址不對…）存不進去：等停手之後才把原因寫出來，打到一半的網址不會馬上跳錯誤。
 *
 * 封面與頭像（查核點 2）：
 *   - 選好一張圖，先在這台瀏覽器裡重新壓一次（reencode）：只留畫面本身，相片裡的拍攝地點、相機型號等資料不會留下來；
 *     縮到上限的尺寸、頭像從中間裁成正方形、一律存成不會動的 JPEG。再傳給後台（後台不信這裡，會全部再檢查一次，見 backend/creator-images.js）。
 *   - 傳好之後草稿只記圖片代號；畫布要畫的時候換成圖的網址。
 *   - 格子的高度是固定的：放上、拿掉、正在傳的時候，下面的欄位不會被推動（只有「沒放上去」的原因出現時往下讓一行，有過渡）。
 *
 * 區塊（查核點 3）：
 *   - 選取、小工具列、「＋」、拖曳都畫在畫布裡（site/js/page-edit.js），畫布只回報「使用者做了什麼」；
 *     版面怎麼改由這裡決定（用 site/js/page-kit.js 的 addBlock、moveBlock…），改好再把新的草稿送回畫布。
 *   - 選了一塊，設定欄進到它的第二層：這一塊的內容、它那一列的欄數與欄寬，最下面四顆大按鈕（上移、下移、複製、刪除，和畫布小工具列同一套）。
 *   - 按「＋」：區塊清單從那一顆長出來（畫在這一頁，不在畫布裡，才不會被畫布的邊切掉）。
 *   - 刪掉一塊之後的提示帶一顆「復原」，只能復原剛剛那一次。
 *
 * 顏色（查核點 4）：
 *   - 「顏色」那一項：現成的幾組（第一顆是網站原本的顏色）、背景／文字／強調色三個顏色（可以直接打色碼，旁邊即時寫出對比）；區塊的第二層：這一塊的底色。
 *   - 拉顏色的時候畫布直接跟著變，不做過場；按一顆色票（套一組現成的、區塊的底色換成另一個顏色），畫布整個從舊的顏色淡到新的。
 *     區塊加上、拿掉底色的那一次不一樣：它多了、少了一圈內距，裡面的字都移了位置，整個畫面交疊著淡會出現兩份字；
 *     所以那一塊舊的先淡出、新的再淡入，下面的區塊滑過去。
 *   - 對比不夠的顏色照樣畫給創作者看（看得到自己挑成什麼樣子），但是存不進去：停手之後在畫布上方那一條、與出錯的那個顏色下面寫出原因（「字會看不清楚」）。
 *   - 要用哪些顏色畫、怎樣算對比不夠，都在 site/js/page-kit.js；這裡只管畫面。
 *
 * 預覽、放棄草稿、之前的版本、手機上的設定欄（查核點 5）：
 *   - 「預覽草稿」是一條另開分頁的連結（creator.html?id=…&preview=1）：照觀眾看到的樣子畫存好的草稿，只有創作者本人拿得到。
 *     這一頁每存好一次草稿就用 BroadcastChannel『同一個網站的分頁互相通知』說一聲，開著的預覽會自己換上新的。
 *   - 「放棄草稿」「放回草稿」（把之前發佈的某一版放回草稿）會丟掉現在的草稿，所以要按兩次（twice）；在「版本」那一項。
 *   - 手機（900 以下，業主版-FR-023）：底部固定一條工具列（結構、＋區塊、顏色、更多），設定那一張在它上面，有三段高度（setSheet）：
 *     只露出把手與最上面那一條／一半／接近全螢幕。把手用手指拖，放開落到最近的一段；游標進輸入欄自動拉到最高、離開回到一半。
 *     在畫布上點東西會拉到一半，點空白收到只露出一條。拉起來之後畫布縮到它的上緣，選中的那一塊捲到看得到的地方。
 *     「＋區塊」「更多」是從下面升起的一張（openPop、openMore）。
 */
(function () {
  'use strict';
  const K = window.PageKit;
  const T = () => window.Studio;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // 這一頁用到、後台的圖示裡沒有的（畫法和 icons.js 相同）
  const MORE = {
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" stroke-width="2"/>',
    undo: '<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9h9.5a5.5 5.5 0 0 1 0 11h-3"/>',
    redo: '<path d="m15.5 5 4 4-4 4"/><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3"/>',
    drop: '<path d="M12 3.5s6 6.2 6 10.6a6 6 0 0 1-12 0C6 9.7 12 3.5 12 3.5z"/>',
    // 加區塊的方格上每一種區塊的圖示（手機）
    text: '<path d="M5 6.5h14M12 6.5v12M9.5 18.5h5"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.4"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17.5 4.5-4 3 2.5 3-3 3.5 3.5"/>',
    button: '<rect x="3.5" y="8" width="17" height="8" rx="4"/><path d="M9 12h6"/>',
    space: '<path d="M4 5h16M4 19h16M12 8.5v7M9.5 10.5 12 8l2.5 2.5M9.5 13.5 12 16l2.5-2.5"/>',
    line: '<path d="M4 12h16"/>',
    lines: '<path d="M5 7h14M5 12h14M5 17h9"/>',
  };
  const pic = (name) => (MORE[name] ? `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MORE[name]}</svg>` : T().ic(name));

  let S = null;            // 後台給的 { page, live, head, seq, hasDraft, draftAt, version, liveAt, locked, lockNote, rules, limits, onSale, images }
  let page = null;         // 現在編輯的這一份（草稿）
  let links = [];          // 連結的每一列，畫面上的樣子（可以還沒填完）：{ label, url, k 這一列自己的編號 }
  let linkKey = 0;
  // 畫布用哪一種畫面看：desktop 電腦、phone 手機。窄的畫面（手機）一開始就是手機的樣子：把電腦的版面縮到三成多沒有用
  let device = matchMedia('(max-width: 900px)').matches ? 'phone' : 'desktop';
  let frame = null, ready = false, watch = null;
  let scale = 1;           // 畫布被縮小成幾倍（電腦預覽大約 0.8，手機預覽是 1）
  let dirty = false, saving = false, again = false, timer = 0;
  let rev = 0;             // 改了幾次（每改一次加一）。存的時候記下「存的是第幾次之後的樣子」：存到一半又改了，存完不能當成都存好了
  let problem = '';        // 現在這一份哪裡不合規（存不進去的原因）；合規是空字串
  let conflict = false;    // 別的地方改過了（409），等使用者決定
  const local = new Map(); // 這一次放上去的圖：圖片代號 → 這台瀏覽器裡的那一張（馬上就能畫，不用再跟網站要一次）
  // 放圖片的格子。busy：正在放哪一張 { kind, url 壓好的那一張（還沒壓好是空字串） }；msg：沒放上去的原因（封面、頭像、圖片區塊各記各的）
  const art = { busy: null, msg: {} };
  let switching = 0;       // 第幾次切換「電腦／手機」（收尾時只有最後一次可以把記號拿掉）
  let sel = null;          // 選了哪一塊（區塊的代號）
  let view = 'root';       // 設定欄現在在哪一項：root 第一層「結構」、head 頁首、block 選中的那一塊、colors 顏色、versions 版本
  let mark = '';           // 剛進「頁首」時要標出哪一格（從畫布點進來的：cover、avatar、name、tagline、links）
  let problemAt = null;    // 不合規的是哪裡：{ field, block 哪一塊, at 第幾個連結 }（狀態膠囊「有地方要改」按了帶到那裡）
  let undo = null;         // 剛剛刪掉一塊之前的樣子 { page, sel }（只留一次）
  let undoTimer = 0;
  let pop = null;          // 區塊清單開著的時候：{ to 要加在哪裡, x, y 「＋」在這一頁的位置 }
  let sheet = false;       // 手機：設定那一張現在是不是拉起來的（detent 不是 peek）
  let detent = 'peek';     // 手機：設定那一張現在停在哪一段：peek 只露出把手與最上面那一條、half 一半、full 接近全螢幕
  let armed = null;        // 等著按第二下的那一顆（放棄草稿、放回草稿）：{ key, timer }
  // 開著「預覽」那一頁的話，說一聲「草稿變了」，它會自己換上新的（site/js/creator.js）
  const bc = window.BroadcastChannel ? new BroadcastChannel('oo-page') : null;
  const tell = () => { if (bc && S && me()) bc.postMessage({ creator: me().id }); };

  function adopt(out) {
    S = out;
    if (!S.images) S.images = {};
    if (!S.versions) S.versions = [];
    page = clone(out.page);
    // 連結的每一列：內容和原本那一列一樣就沿用它的編號（設定欄換上新資料的時候，沒變的那一列不會被當成「舊的消失、新的出現」而閃一下）
    links = (page.links || []).map((l, i) => ({ label: l.label, url: l.url, k: links[i] && links[i].label === l.label && links[i].url === l.url ? links[i].k : ++linkKey }));
    dirty = false; problem = ''; conflict = false;
    undo = null;
    if (sel && !K.blockById(page, sel)) sel = null;
    if (view === 'block' && !sel) view = 'root';
    resetHist();
  }
  async function load() { adopt(await T().api('GET', '/page')); }

  const me = () => T().me().creator;
  // 這位創作者自己的影片（片庫清單裡的）、有沒有東西要放方案區塊（刪掉「方案」區塊時，提示寫出觀眾會看不到方案卡與客製影片卡）。
  // 後者照後台給的 onSale（page-store.js 的同一個判斷：照收費方式的開關有方案在賣，或客製影片開著，業主版-FR-026），前端不另外判斷
  const myVideos = () => (window.SITE ? window.SITE.videos.filter((v) => v.creator === me().id) : []);
  const onSale = () => !!(S && S.onSale);
  const videoName = (v) => { const ep = window.SITE.epLabel(v); return window.SITE.nameOf(v) + (ep ? ' · ' + ep : ''); };
  // 名稱、介紹、一句話、頭像與封面（圖片代號）：發佈的那一份，加上草稿裡改過的
  const head = () => ({ ...S.head, ...(page.head || {}) });
  // 一張圖的網址：這一次放上去的用這台瀏覽器裡的那一張，其他的用網站上的
  const urlOf = (id) => (id && (local.get(id) || (S.images[id] || {}).url)) || '';
  // 送給畫布的那一份：頭像與封面換成圖的網址
  const shownHead = () => { const h = head(); return { ...h, avatar: urlOf(h.avatar) || null, cover: urlOf(h.cover) || null }; };
  // 圖片區塊用到的圖：代號 → 網址（畫布用它畫）
  const picMap = () => Object.fromEntries(K.imageIds({ rows: page.rows }).map((id) => [id, urlOf(id)]).filter((x) => x[1]));
  // 畫布裡編輯用的狀態：選了哪一塊、畫布縮小倍數的倒數（外框與小工具列照它放大，看起來才和這一頁其他地方一樣大）
  // head：設定欄現在是「頁首」（畫布在頁首畫外框）；locked：被業主鎖住了（畫布不顯示小工具列與「＋」，也不能選）
  const editState = () => ({ sel, k: scale ? 1 / scale : 1, max: S.rules.maxBlocks, head: view === 'head', locked: !!S.locked });
  // 有填東西的連結（整列空白的當作還沒加）
  const filled = () => links.filter((l) => l.label.trim() || l.url.trim());
  // 要存的那一份
  const outPage = () => ({ ...page, links: filled().map((l) => ({ label: l.label, url: l.url })) });
  // 畫布上先畫已經填好的連結（名稱與網址都合規的）
  const shownLinks = () => filled().map((l) => ({ label: l.label.trim(), url: K.goodUrl(l.url) })).filter((l) => l.label && l.url);
  const post = (msg) => { if (ready && frame && frame.contentWindow) frame.contentWindow.postMessage(msg, location.origin); };
  // morph：放上、拿掉圖片，加減搬移區塊這種一次到位的變化，畫布要有過場；打字不用
  // plain：只換顏色、大小不變（套一組現成的、區塊的底色換成另一個顏色），畫布整個從舊的顏色淡到新的
  // fade：哪一塊加上或拿掉了底色（那一塊舊的先淡出、新的再淡入）
  // swap：整份內容換掉（放棄草稿、把舊的版本放回草稿、載入最新的），整張卡片舊的先淡出、新的再淡入
  const paint = (morph, plain, fade, swap) => post({ oo: 'page', page: { ...page, links: shownLinks() }, head: shownHead(), images: picMap(), edit: editState(), morph: !!morph, plain: !!plain, fade: fade || '', swap: !!swap });
  // 只有選取或畫布的大小變了：畫布不用重畫，外框滑到新選的那一塊
  const tune = () => post({ oo: 'edit', edit: editState() });

  // 現在這一份合不合規
  function check() { try { K.cleanPage(outPage(), { rules: S.rules }); problem = ''; problemAt = null; } catch (e) { problem = e.message; problemAt = { field: e.field || '', block: e.block || '', at: e.at }; } }
  const changes = () => { try { return K.diffCount(K.cleanPage(outPage(), { rules: S.rules }), S.live, S.head); } catch (e) { return 1; } };
  const canPublish = () => !S.locked && !conflict && !problem && !art.busy && (dirty || S.hasDraft) && changes() > 0;

  /* ---------- 上面那一行：現在是什麼狀態 ---------- */
  function stateNow() {
    if (S.locked) return 'locked';
    if (conflict) return 'conflict';
    if (problem) return 'problem';
    if (dirty || saving) return 'dirty';
    // 看 liveAt（現在有沒有發佈著的版面），不看發佈過幾次：被業主退回預設版面之後，次數還在，但現在是原本的排法。
    // 這時候如果業主留了說明，寫「被退回」（查核點 6）
    return S.hasDraft ? 'draft' : S.liveAt ? 'live' : S.lockNote ? 'reset' : 'default';
  }
  // 狀態膠囊（業主版-FR-023）：data-state 照舊是上面那幾種；另外用 data-save 分出「正在存」和「存好了」：
  //   saving 有還沒存進後台的修改（停手 0.7 秒後送出，送出去還沒回來也算）、saved 都存好了（或本來就沒有要存的）、
  //   error 存不進去（膠囊寫「有地方要改」，可以按：帶到出錯的那一項）；被鎖住、別的地方改過了是空的
  const saveNow = () => { const st = stateNow(); return st === 'locked' || st === 'conflict' ? '' : st === 'problem' ? 'error' : st === 'dirty' ? 'saving' : 'saved'; };
  function noteText() {
    const st = stateNow();
    if (st === 'locked') return '業主暫時鎖住了這一頁的編輯';
    if (st === 'conflict') return '別的地方改過了';
    if (st === 'problem') return '有地方要改';
    if (st === 'dirty') return '儲存中…';
    // 日期照這台裝置的時區（和下面「之前發佈的版本」同一種算法）：半夜剛發佈的不會寫成前一天
    if (st === 'live') return `已發佈 · ${when(S.liveAt).slice(0, 10)}`;
    if (st === 'default') return '還沒自訂 · 現在是原本的排法';
    if (st === 'reset') return '業主把頁面退回了預設的樣子';
    const n = changes();
    return n ? `已存成草稿 · 有 ${n} 處還沒發佈` : '草稿 · 和發佈的一樣';
  }
  // 有沒有草稿可以放棄（存好的草稿，或還沒存的修改）
  const canDiscard = () => !S.locked && !conflict && !art.busy && (S.hasDraft || dirty);
  const discardHint = () => (S.hasDraft || dirty ? '把還沒發佈的修改都丟掉，回到觀眾現在看到的那一份。' : '現在沒有還沒發佈的修改。');
  function sync() {
    syncHist();
    const note = $('#pg-note'), btn = $('#pg-publish'), drop = $('#pg-discard'), hint = $('#pg-discard-hint');
    if (note) {
      const text = $('span', note), now = noteText(), st = stateNow();
      // 字換了：新的字淡進來（studio-page.css 的 .pgpill span）
      if (text.textContent !== now) { text.textContent = now; text.style.animation = 'none'; void text.offsetWidth; text.style.animation = ''; }
      note.dataset.state = st;
      note.dataset.save = saveNow();
      note.disabled = st !== 'problem';
      note.title = st === 'problem' ? '按這裡，帶你到要改的地方' : '';
    }
    if (btn) btn.disabled = !canPublish();
    if (drop) drop.disabled = !canDiscard();
    const add = $('#pg-tools [data-pg="tool:add"]');
    if (add) add.disabled = !!S.locked;
    if (hint && hint.textContent !== discardHint()) hint.textContent = discardHint();
  }

  /* ---------- 畫面：設定欄的「頁面」分頁 ---------- */
  const linkRow = (l, i) => {
    const { esc, ic } = T(), off = S.locked ? ' disabled' : '';
    return `<div class="pglink" data-link="${i}" style="view-transition-name:pgl-${l.k};view-transition-class:row">
      <input class="input" name="llabel" maxlength="${S.limits.linkLabel}" value="${esc(l.label)}" placeholder="名稱" aria-label="第 ${i + 1} 個連結的名稱" autocomplete="off"${off}>
      <input class="input" name="lurl" maxlength="${S.limits.url}" value="${esc(l.url)}" placeholder="https://" aria-label="第 ${i + 1} 個連結的網址" inputmode="url" autocomplete="off"${off}>
      <button class="btn btn--ghost btn--sm pglink__x" type="button" data-pg="del-link:${i}" aria-label="拿掉第 ${i + 1} 個連結"${off}>${ic('x')}</button>
    </div>`;
  };
  const linksHtml = () => links.map(linkRow).join('');
  const noticeHtml = () => {
    const { esc } = T();
    if (S.locked) return `<div class="pgnote" id="pg-locked" role="alert" style="view-transition-name:pg-notice"><p>業主暫時鎖住了這一頁的編輯。${S.lockNote ? '說明：' + esc(S.lockNote) : '有問題請聯絡網站的業主。'}</p></div>`;
    if (conflict) return `<div class="pgnote" id="pg-conflict" role="alert" style="view-transition-name:pg-notice"><p>這個頁面剛剛在別的地方改過了（例如另一個分頁）。</p>
      <div class="sform__acts"><button class="btn btn--ghost btn--sm" type="button" data-pg="reload">載入最新的</button><button class="btn btn--ghost btn--sm" type="button" data-pg="force">用這一份蓋過去</button></div></div>`;
    // 沒有被鎖住、卻有業主的說明：那是退回預設版面時留的話（查核點 6）。重新發佈之後後台會把它清掉
    if (S.lockNote) return `<div class="pgnote" id="pg-reset" role="status" style="view-transition-name:pg-notice"><p>業主把你的頁面退回了預設的樣子。說明：${esc(S.lockNote)}</p>
      <p>你之前發佈的版本還留在「版本」，可以放回草稿再改。重新發佈之後，這一段說明就不會再出現。</p></div>`;
    return '';
  };
  // 封面與頭像的格子：按格子選圖。右上角：還沒放是一句說明，放了是「換一張／拿掉」，正在傳是「正在放上去…」
  const PICS = { cover: { name: '封面', hint: '選填 · 橫的圖最好看' }, avatar: { name: '頭像', hint: '選填 · 會裁成圓的' } };
  function picHtml(kind) {
    const { esc, ic } = T(), d = PICS[kind];
    const busy = art.busy && art.busy.kind === kind ? art.busy : null;
    const src = busy && busy.url ? busy.url : urlOf(head()[kind]);
    const msg = art.msg[kind] || '';
    const off = S.locked || art.busy ? ' disabled' : '';
    const side = busy ? '正在放上去…'
      : src ? `<button class="text-btn" type="button" data-pg="pick:${kind}"${off}>換一張</button><button class="text-btn" type="button" data-pg="drop:${kind}"${off}>拿掉</button>`
      : d.hint;
    return `<div class="pgpic pgpic--${kind}" data-pic="${kind}" data-focus="${kind}" style="view-transition-name:pg-f-${kind};view-transition-class:row">
        <div class="pgpic__top"><span>${d.name}</span><span class="pgpic__side">${side}</span></div>
        <button class="pgpic__pic${src ? '' : ' is-empty'}${busy ? ' is-busy' : ''}" type="button" data-pg="pick:${kind}" style="view-transition-name:pg-p-${kind}" aria-label="${src ? '換' : '放'}${d.name}"${off}>
          ${src ? `<img src="${esc(src)}" alt="">` : `<span class="pgpic__empty">${ic('plus')}${kind === 'cover' ? '<span>放封面</span>' : ''}</span>`}
          ${busy ? '<span class="pgpic__wait" aria-hidden="true"><i></i></span>' : ''}</button>
        <input type="file" accept="${K.IMAGES.types.join(',')}" hidden data-pg-file="${kind}">
        ${msg ? `<p class="pgpic__msg" role="status">${esc(msg)}</p>` : ''}
      </div>`;
  }
  // 「頁首」：封面、頭像、創作者名稱、一句話、介紹、連結。每一格有 data-focus：從畫布點進來的時候捲到那一格並標出來（markField）
  function headHtml() {
    const { esc, ic } = T(), h = head(), L = S.limits, off = S.locked ? ' disabled' : '';
    return `<div class="insp__grp" id="pg-head">
        ${picHtml('cover')}
        ${picHtml('avatar')}
        <div class="insp__set" style="view-transition-name:pg-g1;view-transition-class:row">
          <label class="sfield" data-focus="name"><span>創作者名稱<i>顯示在你的頁面與每支影片上</i></span><input class="input" name="pname" maxlength="${L.name}" value="${esc(h.name)}" autocomplete="off"${off}></label>
          <label class="sfield" data-focus="tagline"><span>一句話<i>選填</i></span><input class="input" name="ptag" maxlength="${L.tagline}" value="${esc(h.tagline)}" placeholder="用一句話說你的頁面在做什麼" autocomplete="off"${off}></label>
          <label class="sfield" data-focus="about"><span>介紹<i>選填</i></span><textarea class="area" name="pabout" maxlength="${L.about}" rows="5"${off}>${esc(h.about)}</textarea></label>
        </div>
      </div>
      <div class="insp__grp" data-focus="links">
        <h2 style="view-transition-name:pg-h2;view-transition-class:row">連結</h2>
        ${S.rules.links ? `<div class="pglinks" id="pg-links">${linksHtml()}</div>
        <div style="view-transition-name:pg-add;view-transition-class:row"><button class="btn btn--ghost btn--sm" type="button" data-pg="add-link" id="pg-add-link"${links.length >= L.links || S.locked ? ' disabled' : ''}>${ic('plus')}加一個連結</button></div>`
        : '<p class="lead">這個網站目前不開放放站外連結。</p>'}
      </div>`;
  }
  const colorsPaneHtml = () => `<div class="insp__grp" id="pg-colors">${S.rules.colors ? colorsHtml() : '<p class="lead">這個網站目前不開放自訂顏色。</p>'}</div>`;
  const versionsPaneHtml = () => `<div class="insp__grp" id="pg-history">${historyHtml()}</div>`;

  /* ---------- 畫面：設定欄的第一層「結構」（業主版-FR-023）：頁首、每一列區塊、加區塊、顏色、版本 ---------- */
  // 一列在清單裡寫的字：種類名，加上內容的前幾個字（例如「文字：這個頻道在做什麼」）
  function blockHint(b) {
    const short = (v) => { const t = [...String(v || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()]; return t.length > 16 ? t.slice(0, 16).join('') + '…' : t.join(''); };
    if (b.type === 'about') return short(head().about);
    if (b.type === 'text') return short(b.title || b.body);
    if (b.type === 'button') return short(b.label);
    if (b.type === 'pics') return (b.items || []).length ? `${b.items.length} 張` : '';
    if (b.type === 'picks') return (b.videos || []).length ? `${b.videos.length} 支` : '';
    if (b.type === 'videos') { const sr = b.series && window.SITE ? window.SITE.seriesById(b.series) : null; return sr ? short(sr.name) : ''; }
    if (b.type === 'video') { const v = b.video ? myVideos().find((x) => x.id === b.video) : null; return v ? short(videoName(v)) : ''; }
    if (b.type === 'space') return { s: '小', m: '中', l: '大' }[b.size || 'm'] || '';
    return '';
  }
  const lineHtml = (key, name, hint, more) => `<button class="pgl__open" type="button" data-pg="open:${key}"${more || ''}><span class="pgl__text"><b>${name}</b>${hint ? `<span>：${T().esc(hint)}</span>` : ''}</span>${T().ic('chevR')}</button>`;
  const blockLine = (b) => lineHtml('block:' + b.id, K.BLOCKS[b.type].name, blockHint(b), ` data-blk="${b.id}"`);
  // 一列是不是要框成一組：有兩三欄，或同一欄裡疊了不只一個區塊
  const isGroup = (r) => r.cols.length > 1 || r.cells.flat().length !== 1;
  // 一組裡面：兩欄的時候多一條欄寬；每一欄有哪些區塊
  const groupBodyHtml = (r) => `${r.cols.length === 2 ? segHtml('pg-ratio', '兩欄的寬度比例', [['1,1', '1 : 1'], ['2,1', '2 : 1'], ['1,2', '1 : 2']], r.cols.join(), ` data-row="${r.id}"`) : ''}
      ${r.cells.map((c, ci) => (r.cols.length > 1 ? `<p class="pgl__col">第 ${ci + 1} 欄${c.length ? '' : '：空的'}</p>` : '') + c.map(blockLine).join('')).join('')}`;
  function rowItemHtml(r) {
    const grip = S.locked ? '' : `<span class="pgl__grip" data-grip title="抓著上下拖，換順序" aria-hidden="true">${T().ic('grip')}</span>`;
    const vt = `style="view-transition-name:pgr-${r.id};view-transition-class:row"`;
    if (!isGroup(r)) return `<div class="pgl__item" data-row="${r.id}" ${vt}>${grip}${blockLine(r.cells.flat()[0])}</div>`;
    return `<div class="pgl__item pgl__item--group" data-row="${r.id}" ${vt}>
        <div class="pgl__ghead">${grip}<span class="pgl__gname">這一列</span>${segHtml('pg-cols', '這一列分成幾欄', [['1', '1 欄'], ['2', '2 欄'], ['3', '3 欄']], String(r.cols.length), ` data-row="${r.id}"`)}</div>
        <div class="pgl__gbody">${groupBodyHtml(r)}</div>
      </div>`;
  }
  function rootHtml() {
    const { ic } = T();
    return `<div class="pgl" id="pg-list">
        <div style="view-transition-name:pg-l0;view-transition-class:row">${lineHtml('head', '頁首', '')}</div>
        <p class="pgl__label" style="view-transition-name:pg-l1;view-transition-class:row">區塊</p>
        <div class="pgl__rows" id="pg-rows">${page.rows.map(rowItemHtml).join('')}</div>
        ${S.locked ? '' : `<div style="view-transition-name:pg-l2;view-transition-class:row"><button class="btn btn--ghost btn--sm pgl__add" type="button" data-pg="add-end" id="pg-add-block">${ic('plus')}加區塊</button></div>`}
        <div class="pgl__more" style="view-transition-name:pg-l3;view-transition-class:row">${lineHtml('colors', '顏色', '')}${lineHtml('versions', '版本', '')}</div>
      </div>`;
  }

  /* ---------- 畫面：放棄草稿、之前發佈的版本（查核點 5） ---------- */
  // 版本的時間：2026.11.23 14:05（照這台裝置的時區）
  const when = (iso) => { const d = new Date(iso); if (isNaN(d)) return ''; const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  function historyHtml() {
    const { esc } = T(), off = S.locked ? ' disabled' : '', list = S.versions || [];
    return `<div class="pgdrop" style="view-transition-name:pg-g5;view-transition-class:row">
        <button class="btn btn--ghost btn--sm" type="button" data-pg="discard" id="pg-discard"${canDiscard() ? '' : ' disabled'}>放棄草稿</button>
        <p class="lead" id="pg-discard-hint">${discardHint()}</p>
      </div>
      <div class="pgvers" id="pg-versions" style="view-transition-name:pg-g6;view-transition-class:row">
        <p class="pgvers__label"><span>之前發佈的版本</span><i>留最近 10 次</i></p>
        ${list.length ? list.map((v) => `<div class="pgver" data-version="${v.version}"><b>第 ${v.version} 版</b><span>${esc(when(v.at))}</span>${v.live
          ? '<em>觀眾現在看到的</em>'
          : `<button class="text-btn" type="button" data-pg="restore:${v.version}"${off}>放回草稿</button>`}</div>`).join('') : '<p class="lead">還沒有發佈過。發佈之後，每一次的樣子會留在這裡。</p>'}
      </div>`;
  }

  /* ---------- 畫面：顏色（查核點 4） ---------- */
  // 沒有自訂過的時候，三個顏色顯示的是網站原本的顏色；動了其中一個，另外兩個就從網站原本的顏色開始
  const themeNow = () => K.themeShape(page.theme) || K.SITE_THEME;
  // 現成的顏色那一排：第一顆是網站原本的顏色，後面六組。每一顆是那一組的背景色，中間一點是強調色
  const swatches = () => [{ id: 'site', name: '網站原本的顏色', ...K.SITE_THEME }, ...K.PRESETS];
  const COLORS = [['bg', '背景', ''], ['ink', '文字', ''], ['accent', '強調色', '按鈕、連結']];
  function colorsHtml() {
    const { esc } = T(), off = S.locked ? ' disabled' : '', on = K.presetOf(page.theme), t = themeNow();
    return `<div class="pgsw pgsw--7" id="pg-presets" role="group" aria-label="現成的顏色" style="view-transition-name:pg-g3;view-transition-class:row"><i class="pgsw__ring" aria-hidden="true"></i>
        ${swatches().map((p) => `<button class="pgsw__item${p.id === on ? ' is-on' : ''}" type="button" data-pg="theme:${p.id}" aria-pressed="${p.id === on}" aria-label="${esc(p.name)}" title="${esc(p.name)}" style="--sw:${p.bg};--sw-dot:${p.accent}"${off}></button>`).join('')}
      </div>
      <div class="pgcolors" id="pg-colors-set" style="view-transition-name:pg-g4;view-transition-class:row">
        ${COLORS.map(([k, name, hint]) => { const r = ratioOf(k, t); return `<div class="pgcolor" data-color="${k}">
          <span class="pgcolor__name">${name}${hint ? `<i>${hint}</i>` : ''}</span>
          <input class="input pgcolor__hex" name="h:${k}" id="pg-c-${k}" value="${t[k]}" maxlength="7" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="${name}的色碼"${off}>
          <input type="color" name="c:${k}" value="${t[k]}" aria-label="${name}的顏色"${off}>
          <p class="pgcolor__ratio${r.bad ? ' is-bad' : ''}" id="pg-r-${k}">${r.text}</p>
          <p class="pgcolor__msg" id="pg-m-${k}" role="alert"${colorMsg(k) ? '' : ' hidden'}>${esc(colorMsg(k))}</p>
        </div>`; }).join('')}
      </div>`;
  }
  // 每個顏色旁邊即時寫出對比（業主版-FR-023）：文字、強調色各自和背景比。算法與門檻都是 page-kit.js 的（存的時候擋的也是同一個）
  function ratioOf(k, t) {
    if (k === 'bg') return { text: '文字與強調色都和它比', bad: false };
    const r = K.contrast(t[k], t.bg), bad = r < (k === 'ink' ? K.CONTRAST.text : K.CONTRAST.mark);
    return { text: `對比 ${(Math.floor(r * 10) / 10).toFixed(1)} : 1　${bad ? '太接近' : '可以'}`, bad };
  }
  const HEX_HINT = '色碼要像 #1a2b3c：# 後面六個 0～9 或 a～f。';
  const typos = {};   // 哪一個顏色的色碼打錯了（還沒改對）
  // 一個顏色下面的紅字：色碼打錯的提示；或是停手之後「存不進去」的原因（和畫布上方那一條同一句），寫在出錯的那個顏色下面
  function colorMsg(k) {
    if (typos[k]) return HEX_HINT;
    const err = $('#pg-err'), t = themeNow();
    if (!problem || !problemAt || problemAt.field !== 'theme' || !err || err.hidden) return '';
    return k === (K.contrast(t.ink, t.bg) < K.CONTRAST.text ? 'ink' : 'accent') ? problem : '';
  }
  function syncColorMsg() {
    for (const [k] of COLORS) { const el = $(`#pg-m-${k}`), text = colorMsg(k); if (el) { el.textContent = text; el.hidden = !text; } }
  }
  // 區塊的底色：不要、三種跟著整頁的顏色算的、自己挑。留白與分隔線沒有底色；網站不開放自訂顏色時不顯示
  const BGS = { soft: '淡淡的一層', tint: '帶一點強調色', flip: '反過來：用文字色當底' };
  const ownBg = (b) => (b.bg && !K.BG_ROLES.includes(b.bg) ? K.hex(b.bg) : '');
  function bgHtml(b) {
    if (K.BLOCKS[b.type].bg === false || !S.rules.colors) return '';
    const { ic } = T(), off = S.locked ? ' disabled' : '', cur = b.bg || '', own = ownBg(b);
    const item = (v, label, color, more) => `<button class="pgsw__item${more || ''}${v === cur ? ' is-on' : ''}" type="button" data-pg="bg:${v}" data-bg="${v}" aria-pressed="${v === cur}" aria-label="${label}" title="${label}"${color ? ` style="--sw:${color}"` : ''}${off}></button>`;
    return `<div class="sfield" id="pg-bbg"><span>底色</span><div class="pgsw pgsw--5" role="group" aria-label="這一塊的底色"><i class="pgsw__ring" aria-hidden="true"></i>
        ${item('', '不要底色', '', ' pgsw__item--none')}${K.BG_ROLES.map((r) => item(r, BGS[r], K.blockBg(page.theme, r))).join('')}
        <label class="pgsw__item pgsw__item--own${own ? ' is-on is-set' : ''}" data-bg="own" title="自己挑顏色"${own ? ` style="--sw:${own}"` : ''}>${ic('plus')}<input type="color" name="b:bg" value="${own || K.blockBg(page.theme, 'soft')}" aria-label="自己挑底色"${off}></label>
      </div></div>`;
  }
  // 一排色票裡，圈住「現在選的那一顆」的圈滑到它上面。沒有選任何一顆（三個顏色是自己挑的，不是現成的任何一組）圈就淡出。
  // animate 是 false、或圈原本不在畫面上：直接出現在那一顆上，不從別的地方滑過來
  function ringTo(box, animate) {
    const ring = box && $('.pgsw__ring', box), on = box && $('.pgsw__item.is-on', box);
    if (!ring) return;
    if (!on) { ring.classList.remove('is-on'); return; }
    const fresh = !animate || !ring.classList.contains('is-on');
    if (fresh) ring.style.transition = 'none';
    ring.style.translate = `${on.offsetLeft + (on.offsetWidth - ring.offsetWidth) / 2}px ${on.offsetTop + (on.offsetHeight - ring.offsetHeight) / 2}px`;
    if (fresh) { void ring.offsetWidth; ring.style.transition = ''; }
    ring.classList.add('is-on');
  }
  const placeRings = (root, animate) => $$('.pgsw', root || document).forEach((box) => ringTo(box, animate));
  // 「頁面」分頁顏色那一組照現在的顏色更新。不重畫：正在拉的那一顆顏色不能被換掉（一換，瀏覽器的挑色視窗就關了）
  function syncColors() {
    const t = themeNow(), on = K.presetOf(page.theme);
    for (const [k] of COLORS) {
      const inp = $(`[name="c:${k}"]`), code = $(`#pg-c-${k}`), rt = $(`#pg-r-${k}`), r = ratioOf(k, t);
      if (inp && inp.value !== t[k]) inp.value = t[k];
      // 色碼那一格：正在打的那一格不要換掉（打到一半會被改掉）
      if (code && code !== document.activeElement && code.value !== t[k]) { code.value = t[k]; delete typos[k]; }
      if (rt) { rt.textContent = r.text; rt.classList.toggle('is-bad', r.bad); }
    }
    syncColorMsg();
    $$('#pg-presets .pgsw__item').forEach((x) => { const hit = x.dataset.pg === 'theme:' + on; x.classList.toggle('is-on', hit); x.setAttribute('aria-pressed', String(hit)); });
    ringTo($('#pg-presets'), true);
  }
  // 「區塊」分頁底色那一排照現在的樣子更新：哪一顆被選、跟著整頁算的那三顆現在是什麼顏色、自己挑的那一顆的顏色
  function syncBg() {
    const box = $('#pg-bbg'), b = sel ? K.blockById(page, sel) : null;
    if (!box || !b) return;
    const cur = b.bg || '', own = ownBg(b);
    $$('.pgsw__item', box).forEach((x) => {
      const v = x.dataset.bg, hit = v === 'own' ? !!own : v === cur;
      x.classList.toggle('is-on', hit);
      if (x.tagName === 'BUTTON') x.setAttribute('aria-pressed', String(hit));
      if (K.BG_ROLES.includes(v)) x.style.setProperty('--sw', K.blockBg(page.theme, v));
      if (v === 'own') { x.classList.toggle('is-set', !!own); if (own) x.style.setProperty('--sw', own); else x.style.removeProperty('--sw'); }
    });
    ringTo($('.pgsw', box), true);
  }

  /* ---------- 畫面：設定欄的「區塊」分頁（選中那一塊的內容，和它那一列） ---------- */
  const segHtml = (name, label, items, on, more) => `<div class="seg" data-name="${name}"${more || ''} role="tablist" aria-label="${label}"><span class="seg__blob"></span>${items.map(([v, t]) =>
    `<button class="seg__item${v === on ? ' is-on' : ''}" type="button" role="tab" data-value="${v}" aria-selected="${v === on}"${S.locked ? ' disabled' : ''}>${t}</button>`).join('')}</div>`;
  const FORMS = {
    // 介紹：直接放輸入框。和「頁首」裡的介紹是同一份資料（欄位的名字也一樣），兩邊都能改
    about: () => `<label class="sfield"><span>介紹<i>和「頁首」的介紹是同一份</i></span><textarea class="area" name="pabout" maxlength="${S.limits.about}" rows="7"${S.locked ? ' disabled' : ''}>${T().esc(head().about)}</textarea></label>`,
    // 我的等級、方案：內容在後台的另一頁設定。那一顆是連結（換頁的時候照舊先把草稿存好，見 leave）
    level: () => '<p class="lead">觀眾在這裡看到自己在你這裡的等級與進度。等級的名稱與升級分數在「等級」頁設定。</p><div><a class="btn btn--ghost btn--sm" id="pg-go-levels" href="#/levels">去等級頁</a></div>',
    plans: () => '<p class="lead">你的方案卡與客製影片卡，觀眾從這裡買。方案的內容與價錢在「方案」頁設定，開不開客製影片在「收費方式」頁。要不要放由你決定：刪掉之後，觀眾在你的頁面上看不到方案卡與客製影片卡，之後按「＋」可以加回來。</p><div><a class="btn btn--ghost btn--sm" id="pg-go-plans" href="#/plans">去方案頁</a></div>',
    line: () => '<p class="lead">一條細線，把上下的內容隔開。</p>',
    space: (b) => `<div class="sfield"><span>大小</span>${segHtml('pg-space', '留白的大小', [['s', '小'], ['m', '中'], ['l', '大']], b.size || 'm')}</div>`,
    text: (b) => {
      const { esc } = T(), L = S.limits, off = S.locked ? ' disabled' : '';
      return `<label class="sfield"><span>標題<i>選填</i></span><input class="input" name="b:title" maxlength="${L.title}" value="${esc(b.title || '')}" autocomplete="off"${off}></label>
        <label class="sfield"><span>內文<i>粗體、連結、清單</i></span><textarea class="area" name="b:body" maxlength="${L.body}" rows="6"${off}>${esc(b.body || '')}</textarea></label>
        <p class="insp__tip">**粗體**　[文字](https://網址)　每行開頭打「- 」是清單</p>`;
    },
    button: (b) => {
      const { esc } = T(), L = S.limits, off = S.locked ? ' disabled' : '';
      return `<label class="sfield"><span>按鈕上的字</span><input class="input" name="b:label" maxlength="${L.button}" value="${esc(b.label || '')}" autocomplete="off"${off}></label>
        <label class="sfield"><span>連結</span><input class="input" name="b:url" maxlength="${L.url}" value="${esc(b.url || '')}" placeholder="https://" inputmode="url" autocomplete="off"${off}></label>`;
    },
    videos: (b) => {
      const { esc } = T(), off = S.locked ? ' disabled' : '';
      const ids = [...new Set(myVideos().map((v) => v.series).filter(Boolean))];
      const series = ids.map((id) => window.SITE.seriesById(id)).filter(Boolean);
      return `<label class="sfield"><span>放哪些影片</span><select class="select" name="b:series"${off}><option value="">全部影片</option>${series.map((s) => `<option value="${esc(s.id)}"${b.series === s.id ? ' selected' : ''}>只放「${esc(s.name)}」</option>`).join('')}</select></label>
        <div class="sfield"><span>順序</span>${segHtml('pg-order', '影片的順序', [['new', '新的在前'], ['old', '舊的在前']], b.order === 'old' ? 'old' : 'new')}</div>`;
    },
    video: (b) => {
      const { esc } = T(), off = S.locked ? ' disabled' : '', vids = myVideos();
      return vids.length ? `<label class="sfield"><span>哪一支影片</span><select class="select" name="b:video"${off}><option value="">還沒挑</option>${vids.map((v) => `<option value="${esc(v.id)}"${b.video === v.id ? ' selected' : ''}>${esc(videoName(v))}</option>`).join('')}</select></label>`
        : '<p class="lead">你還沒有上架的影片。</p>';
    },
    picks: (b) => {
      const { esc, ic } = T(), off = S.locked ? ' disabled' : '', all = myVideos(), chosen = (b.videos || []).map((id) => all.find((v) => v.id === id)).filter(Boolean);
      const rest = all.filter((v) => !(b.videos || []).includes(v.id));
      if (!all.length) return '<p class="lead">你還沒有上架的影片。</p>';
      return `${chosen.length ? `<div class="pgpicks">${chosen.map((v, i) => `<div class="pgpick" style="view-transition-name:pgk-${v.id};view-transition-class:row"><span>${esc(videoName(v))}</span>
          <button type="button" data-pg="pick-up:${i}" aria-label="往前移"${i === 0 || S.locked ? ' disabled' : ''}>${ic('up')}</button>
          <button type="button" data-pg="pick-down:${i}" aria-label="往後移"${i === chosen.length - 1 || S.locked ? ' disabled' : ''}>${ic('down')}</button>
          <button type="button" data-pg="pick-del:${i}" aria-label="拿掉這一支"${off}>${ic('x')}</button></div>`).join('')}</div>` : ''}
        <label class="sfield" style="view-transition-name:pg-kadd;view-transition-class:row"><span>加一支影片<i>最多 ${S.limits.picks} 支</i></span><select class="select" name="b:pick-add"${chosen.length >= S.limits.picks || !rest.length || S.locked ? ' disabled' : ''}>
          <option value="">${chosen.length >= S.limits.picks ? `已經挑了 ${S.limits.picks} 支` : rest.length ? '挑一支…' : '都挑了'}</option>${rest.map((v) => `<option value="${esc(v.id)}">${esc(videoName(v))}</option>`).join('')}</select></label>`;
    },
    pics: (b) => {
      const { esc, ic } = T(), L = S.limits, off = S.locked ? ' disabled' : '', items = b.items || [];
      const busy = art.busy && art.busy.kind === 'pic' ? art.busy : null, msg = art.msg.pic || '';
      return `${items.length || busy ? `<div class="pgitems">${items.map((it, i) => `<div class="pgitem" style="view-transition-name:pgi-${it.img};view-transition-class:row">
          <span class="pgitem__pic"><img src="${esc(urlOf(it.img))}" alt=""></span>
          <div class="pgitem__fields"><input class="input" name="b:cap:${i}" maxlength="${L.caption}" value="${esc(it.caption || '')}" placeholder="說明（選填）" aria-label="第 ${i + 1} 張圖的說明" autocomplete="off"${off}>
            <input class="input" name="b:url:${i}" maxlength="${L.url}" value="${esc(it.url || '')}" placeholder="連結（選填）https://" aria-label="第 ${i + 1} 張圖的連結" inputmode="url" autocomplete="off"${off}>
            <div class="pgitem__acts"><button type="button" data-pg="pic-up:${i}" aria-label="第 ${i + 1} 張圖往前"${i === 0 || S.locked || art.busy ? ' disabled' : ''}>${ic('up')}<span>往前</span></button>
              <button type="button" data-pg="pic-down:${i}" aria-label="第 ${i + 1} 張圖往後"${i === items.length - 1 || S.locked || art.busy ? ' disabled' : ''}>${ic('down')}<span>往後</span></button>
              <button type="button" data-pg="pic-del:${i}" aria-label="拿掉第 ${i + 1} 張圖"${off || (art.busy ? ' disabled' : '')}>${ic('x')}<span>拿掉</span></button></div></div></div>`).join('')}
          ${busy ? `<div class="pgitem is-busy" style="view-transition-name:pg-ibusy;view-transition-class:row"><span class="pgitem__pic">${busy.url ? `<img src="${esc(busy.url)}" alt="">` : ''}</span><div class="pgitem__fields"><span class="pgitem__wait">正在放上去…</span></div></div>` : ''}</div>` : ''}
        <div style="view-transition-name:pg-iadd;view-transition-class:row"><button class="btn btn--ghost btn--sm" type="button" data-pg="pic-add"${items.length >= L.pics || S.locked || art.busy ? ' disabled' : ''}>${ic('plus')}${items.length >= L.pics ? `最多 ${L.pics} 張` : '加一張圖'}</button>
          <input type="file" accept="${K.IMAGES.types.join(',')}" hidden data-pg-file="pic"></div>
        ${msg ? `<p class="pgpic__msg" role="status" style="view-transition-name:pg-imsg">${esc(msg)}</p>` : ''}`;
    },
  };
  const COLN = { 1: [1], 2: [1, 1], 3: [1, 1, 1] };
  const rowCtlHtml = (row) => `<div class="sfield"><span>欄數</span>${segHtml('pg-cols', '這一列分成幾欄', [['1', '1 欄'], ['2', '2 欄'], ['3', '3 欄']], String(row.cols.length), ` data-row="${row.id}"`)}</div>
      <div class="sfield" id="pg-ratio"${row.cols.length === 2 ? '' : ' hidden'}><span>欄寬</span>${segHtml('pg-ratio', '兩欄的寬度比例', [['1,1', '1 : 1'], ['2,1', '2 : 1'], ['1,2', '1 : 2']], row.cols.length === 2 ? row.cols.join() : '1,1', ` data-row="${row.id}"`)}</div>`;
  // 第二層最下面的四顆大按鈕：上移、下移、複製、刪除。和畫布小工具列是同一套動作（act）、同樣的不能按的條件；被鎖住時不顯示
  const ACTS = [['up', '上移', 'up'], ['down', '下移', 'down'], ['dup', '複製', 'copy'], ['del', '刪除', 'trash']];
  const actOff = (b) => ({ up: !K.canShift(page, b.id, -1), down: !K.canShift(page, b.id, 1), dup: !!K.cannotAdd(page, b.type, S.rules.maxBlocks), del: false });
  function actsHtml(b) {
    if (S.locked) return '';
    const off = actOff(b);
    return `<div class="pgacts" id="pg-bacts" role="group" aria-label="搬移、複製、刪除這個區塊" style="view-transition-name:pg-bacts;view-transition-class:row">${ACTS.map(([k, n, i]) =>
      `<button class="pgacts__btn" type="button" data-pg="blk:${k}"${off[k] ? ' disabled' : ''}>${pic(i)}<span>${n}</span></button>`).join('')}</div>`;
  }
  function blockHtml() {
    const b = K.blockById(page, sel), at = K.locate(page, sel);
    return `<div class="insp__grp" id="pg-bset" data-block="${b.id}" style="view-transition-name:pg-bset;view-transition-class:row"><div class="insp__set" id="pg-bform">${FORMS[b.type](b)}</div>${bgHtml(b)}</div>
      <div class="insp__grp" id="pg-brow" style="view-transition-name:pg-brow;view-transition-class:row"><h2>這一列</h2>${rowCtlHtml(page.rows[at.ri])}</div>
      ${actsHtml(b)}`;
  }
  // 設定欄現在這一項的名稱、內容
  const titleNow = () => (view === 'head' ? '頁首' : view === 'colors' ? '顏色' : view === 'versions' ? '版本' : view === 'block' ? K.BLOCKS[K.blockById(page, sel).type].name : '結構');
  const paneHtml = () => (view === 'head' ? headHtml() : view === 'colors' ? colorsPaneHtml() : view === 'versions' ? versionsPaneHtml() : view === 'block' ? blockHtml() : rootHtml());
  // 選的那一塊不見了（被刪掉、整份換掉）：回第一層
  const fixView = () => { if (view === 'block' && !(sel && K.blockById(page, sel))) { view = 'root'; sel = null; } };
  // 最上面那一條：第一層只寫「結構」；第二層左邊是「‹ 結構」（回第一層），右邊是這一項的名稱
  const navHtml = () => `${view === 'root' ? '' : `<button class="insp__back" type="button" data-pg="back" id="pg-back" aria-label="回到結構">${T().ic('chevL')}<span>結構</span></button>`}<h2 class="insp__title" id="pg-title">${titleNow()}</h2>`;
  function inspHtml() {
    fixView();
    return `<form class="sform insp__form" id="pg-form" novalidate>
      <button class="insp__grab" type="button" id="pg-grab" aria-label="${sheet ? '收起設定' : '展開設定'}" aria-expanded="${sheet}"><i></i></button>
      <div class="insp__nav" id="pg-nav">${navHtml()}</div>
      <div class="insp__body" id="pg-body" data-view="${view}" data-block="${view === 'block' ? sel : ''}">${paneHtml()}</div>
    </form>`;
  }
  // 手機底部固定的一條工具列（業主版-FR-023）：結構、＋區塊、顏色、更多。電腦上不顯示（studio-page.css）
  const TOOLS = [['root', 'list', '結構', '結構：這一頁有哪些東西'], ['add', 'plus', '區塊', '加一個區塊'], ['colors', 'drop', '顏色', '顏色'], ['more', 'more', '更多', '更多：版本、看線上的頁面']];
  const toolsHtml = () => TOOLS.map(([k, i, n, label]) => `<button class="pgtools__btn" type="button" data-pg="tool:${k}" aria-label="${label}"${k === 'add' && S.locked ? ' disabled' : ''}>${pic(i)}<span>${n}</span></button>`).join('');
  // 畫布上方的一條（業主版-FR-023）：業主的說明、別的地方改過了、存不進去的原因。不用打開設定就看得到
  function bannerHtml() {
    const { esc } = T();
    return `${noticeHtml()}<p class="pgbanner__err" id="pg-err" role="alert" style="view-transition-name:pg-err"${problem ? '' : ' hidden'}>${esc(problem)}</p>`;
  }
  function render() {
    const { esc } = T();
    if (!S) return '<div class="head"><h1>頁面</h1><span class="note">讀取中…</span></div><div class="empty">讀取中…</div>';
    return `
      <div class="head"><h1>頁面</h1><button class="pgpill" type="button" id="pg-note" data-state="${stateNow()}" data-save="${saveNow()}" aria-live="polite"${stateNow() === 'problem' ? '' : ' disabled'}><i aria-hidden="true"></i><span>${esc(noteText())}</span></button><span class="grow"></span>
        <div class="pghist" role="group" aria-label="復原與重做"><button class="btn btn--ghost btn--sm" type="button" id="pg-undo" data-pg="undo-step" aria-label="復原" title="復原（⌘Z）"${canStep(-1) ? '' : ' disabled'}>${pic('undo')}</button><button class="btn btn--ghost btn--sm" type="button" id="pg-redo" data-pg="redo-step" aria-label="重做" title="重做（⇧⌘Z）"${canStep(1) ? '' : ' disabled'}>${pic('redo')}</button></div>
        <div class="seg seg--inline" data-name="pg-device" role="tablist" aria-label="用哪一種畫面看"><span class="seg__blob"></span>${[['desktop', '電腦'], ['phone', '手機']].map(([k, n]) => `<button class="seg__item${device === k ? ' is-on' : ''}" type="button" role="tab" data-value="${k}" aria-selected="${device === k}">${n}</button>`).join('')}</div>
        <a class="btn btn--ghost btn--sm pgpreview" id="pg-preview" href="creator.html?id=${encodeURIComponent(me().id)}&preview=1" target="_blank" rel="noopener" title="另開一頁，照觀眾看到的樣子看還沒發佈的草稿" aria-label="預覽草稿">${pic('eye')}<span>預覽草稿</span></a>
        <button class="btn btn--primary btn--sm" type="button" id="pg-publish"${canPublish() ? '' : ' disabled'}>發佈</button></div>
      <div class="ed${sheet ? ' is-sheet' : ''}">
        <div class="ed__main">
          <div class="pgbanner" id="pg-banner">${bannerHtml()}</div>
          <div class="ed__stage" id="pg-stage" data-device="${device}"><iframe class="ed__frame" id="pg-frame" src="canvas.html?id=${encodeURIComponent(me().id)}" title="畫布：創作者頁現在的樣子"></iframe></div>
        </div>
        <aside class="box insp${sheet ? ' is-open' : ''}" id="pg-insp" data-detent="${detent}" aria-label="頁面的設定">${inspHtml()}</aside>
      </div>
      <nav class="pgtools" id="pg-tools" aria-label="編輯工具">${toolsHtml()}</nav>`;
  }
  const wire = (root) => { if (window.Seg && root) window.Seg.init(root); if (root) placeRings(root, false); };
  // 整個換上（設定欄與畫布上方那一條）：發佈、放棄草稿、載入最新的、被鎖住、別的地方改過了
  const redrawInsp = () => { const el = $('#pg-insp'), bn = $('#pg-banner'); if (bn) bn.innerHTML = bannerHtml(); if (el) { el.innerHTML = inspHtml(); wire(el); } sync(); tune(); };
  // 只換最上面那一條下面的內容
  const redrawBody = () => { fixView(); const el = $('#pg-body'); if (el) { el.dataset.view = view; el.dataset.block = view === 'block' ? sel : ''; el.innerHTML = paneHtml(); wire(el); } sync(); };
  // 換到另一項：最上面那一條與下面的內容一起換，內容從最上面開始看
  const redrawPane = () => { fixView(); const nav = $('#pg-nav'); if (nav) nav.innerHTML = navHtml(); redrawBody(); const el = $('#pg-body'); if (el) el.scrollTop = 0; };
  // 第二層選的還是同一塊（上移、下移、換欄數之後）：只更新「這一列」的欄數與欄寬（切換鈕不重做）、最下面四顆哪幾顆不能按
  function refreshBlock() {
    const b = sel ? K.blockById(page, sel) : null, row = $('#pg-brow');
    if (!b || !row) { redrawBody(); return; }
    const r = page.rows[K.locate(page, sel).ri];
    const markSeg = (name, value) => $$(`[data-name="${name}"]`, row).forEach((seg) => { seg.dataset.row = r.id; $$('.seg__item', seg).forEach((x) => { const on = x.dataset.value === value; x.classList.toggle('is-on', on); x.setAttribute('aria-selected', String(on)); }); });
    markSeg('pg-cols', String(r.cols.length));
    $('#pg-ratio').hidden = r.cols.length !== 2;
    markSeg('pg-ratio', r.cols.length === 2 ? r.cols.join() : '1,1');
    const off = actOff(b);
    $$('#pg-bacts [data-pg]').forEach((x) => { x.disabled = !!off[x.dataset.pg.slice(4)]; });
    sync();
  }
  // 第一層：某一組換了欄數、它還是一組的話，只換那一組裡面的內容（欄數那一顆切換鈕留著，它的底色才會滑過去）；其他時候整份清單重畫
  function refreshRoot(rowId) {
    const r = rowId ? page.rows.find((x) => x.id === rowId) : null, el = r && isGroup(r) ? $(`#pg-rows .pgl__item--group[data-row="${rowId}"] .pgl__gbody`) : null;
    if (el) { el.innerHTML = groupBodyHtml(r); wire(el); sync(); } else redrawBody();
  }
  /*
   * 換到另一項（兩層之間、換選另一塊）：下面的內容整個換掉。這一次過渡在 <html> 掛上記號（studio-page.css）：
   *   pg-fwd  第一層 → 第二層：舊的往左退、新的從右邊推進來
   *   pg-back 第二層 → 第一層：舊的往右退出去、新的從左邊回來
   *   pg-swap 第二層換成另一項（在畫布上點了另一塊）：舊的先淡出、新的再淡入
   * 這一次過渡裡，裡面的每一小塊暫時不用自己的過渡名字：不然舊的每一塊各自淡出、新的每一塊各自淡入，會疊在同一個位置上。
   * 過渡結束再把名字還回去（之後加減連結、放圖片、清單換順序，每一小塊才會各自滑到新位置）
   */
  const SWAPS = ['pg-swap', 'pg-fwd', 'pg-back'];
  let swapping = 0;
  function swapBody(kind) {
    if (!$('#pg-body')) { redrawPane(); return Promise.resolve(); }
    const root = document.documentElement, mine = ++swapping;
    const hush = () => $$('[style*="view-transition-name"]', $('#pg-body')).forEach((x) => { if (x.dataset.vt === undefined) x.dataset.vt = x.style.viewTransitionName; x.style.viewTransitionName = 'none'; });
    hush();
    root.classList.remove(...SWAPS);
    root.classList.add(kind);
    return T().morph(() => { redrawPane(); hush(); }).then(() => {
      if (mine !== swapping) return;
      root.classList.remove(...SWAPS);
      $$('[data-vt]', $('#pg-body') || document).forEach((x) => { x.style.viewTransitionName = x.dataset.vt; delete x.dataset.vt; });
    });
  }
  // 「頁首」裡從畫布點進來的那一格：捲到看得到的地方、標出來一下；名稱、一句話、介紹把游標放進去
  function markField() {
    const key = mark;
    mark = '';
    const el = key ? $(`#pg-body [data-focus="${key}"]`) : null;
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    $$('#pg-body .is-marked').forEach((x) => x.classList.remove('is-marked'));
    void el.offsetWidth;
    el.classList.add('is-marked');
    const f = ['name', 'tagline', 'about'].includes(key) ? $('input, textarea', el) : null;
    if (f && !f.disabled) { f.focus({ preventScroll: true }); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) { /* 這種欄位不能設游標 */ } }
  }
  // 設定欄換到哪一項（看的是畫面上現在是哪一項，不是變數：變數可能已經先改好了）。o.mark：頁首裡要標出哪一格；o.row：第一層剛換欄數的那一列
  function show(next, o) {
    const body = $('#pg-body'), was = body ? body.dataset.view : '', wasBlock = body ? body.dataset.block : '';
    view = next;
    fixView();
    mark = (o && o.mark) || '';
    // o.focus：換好之後游標放進哪一格（狀態膠囊「有地方要改」帶過來的）
    const land = () => { if (view === 'head') markField(); const f = o && o.focus ? $(o.focus, $('#pg-body')) : null; if (f && !f.disabled) { f.scrollIntoView({ block: 'nearest', behavior: 'instant' }); f.focus({ preventScroll: true }); } };
    if (was === view && (view !== 'block' || wasBlock === sel)) {
      if (view === 'block') return T().morph(refreshBlock).then(land);
      if (view === 'root') return T().morph(() => refreshRoot(o && o.row));
      land();
      return Promise.resolve();
    }
    return swapBody(was === 'root' ? 'pg-fwd' : view === 'root' ? 'pg-back' : 'pg-swap').then(land);
  }
  // 只重畫選中那一塊的表單（清單的項目加減時用）
  const redrawForm = () => { const b = sel ? K.blockById(page, sel) : null, el = $('#pg-bform'); if (b && el) { el.innerHTML = FORMS[b.type](b); wire(el); } sync(); };
  // 重畫一個格子（它的圖、右上角的字、原因）；另一個格子只換「能不能按」，不重畫
  function redrawArt(kind) {
    const el = $(`.pgpic[data-pic="${kind}"]`);
    if (el) el.outerHTML = picHtml(kind);
    const off = !!(S.locked || art.busy);
    $$('.pgpic button').forEach((b) => { b.disabled = off; });
    sync();
  }

  /* ---------- 畫布的大小 ----------
     電腦：畫布照比較寬的版面排，再整個縮小放進來（一般是八成）。寬度至少 1000：不然視窗窄一點，畫布就掉到手機的排法。
     手機：寬 390，放中間，不縮放。 */
  function layout() {
    const stage = $('#pg-stage'), f = $('#pg-frame');
    if (!stage || !f) return;
    stage.dataset.device = device;
    // 手機：畫布從標題下面一直到設定那一張的上緣（它底下還有一條工具列）。設定那一張拉到最高的時候畫布不再跟著變矮（幾乎整個被蓋住了，
    // 留著一半時的高度）。電腦：高度寫在樣式裡
    if (narrow()) {
      const cover = toolsHeight() + sheetH(detent === 'full' ? 'half' : detent);
      stage.style.height = Math.max(160, Math.floor(innerHeight - stage.getBoundingClientRect().top - scrollY - cover)) + 'px';
    } else {
      stage.style.height = '';
      if (sheet || $('#pg-insp').style.height) setSheet('peek');
    }
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const before = scale;
    if (device === 'phone') {
      const W = Math.min(390, w);
      Object.assign(f.style, { width: W + 'px', height: h + 'px', transform: 'none', marginLeft: Math.round((w - W) / 2) + 'px' });
      stage.style.setProperty('--pg-left', Math.round((w - W) / 2) + 'px');   // 外框的細線跟著小頁面的位置（studio-page.css）
      scale = 1;
    } else {
      const W = Math.round(Math.min(1440, Math.max(1000, w / 0.8))), s = w / W;
      Object.assign(f.style, { width: W + 'px', height: Math.ceil(h / s) + 'px', transform: `scale(${s})`, marginLeft: '0' });
      scale = s;
    }
    if (scale !== before) tune();   // 畫布裡的外框、小工具列照新的倍數放大
  }
  function mount() {
    frame = $('#pg-frame');
    if (!frame) return;   // 資料還沒到，畫面上還沒有畫布
    ready = false;
    layout();
    if (narrow()) setSheet(detent, { now: true });
    placeRings(document, false);
    if (watch) watch.disconnect();
    watch = new ResizeObserver(() => { closePop(); layout(); });
    watch.observe($('#pg-stage'));
    watch.observe($('#pg-banner'));   // 畫布上方那一條出現、收起來：畫布的高度要重算（手機上是程式算的）
  }
  function leave() {
    closePop();
    disarm();
    if (dirty) save({ keepalive: true });
    if (watch) { watch.disconnect(); watch = null; }
    document.body.style.removeProperty('--pg-sheet');
    frame = null; ready = false;
  }
  // 畫布說的話：準備好了（把草稿送過去）、使用者在畫布上做了什麼（site/js/page-edit.js）
  addEventListener('message', (e) => {
    const d = e.data;
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || !d || !S) return;
    if (d.oo === 'ready') { ready = true; paint(); return; }
    if (S.locked) return;
    if (d.oo === 'key') { step(d.key === 'redo' ? 1 : -1); return; }   // 焦點在畫布裡的時候按了 ⌘Z／⇧⌘Z（page-edit.js 轉過來的）
    if (d.oo === 'pick') { select(typeof d.id === 'string' ? d.id : null, typeof d.part === 'string' ? d.part : ''); return; }
    if (d.oo === 'act' && typeof d.id === 'string') act(d.act, d.id);
    else if (d.oo === 'add' && d.to && d.at) openPop(d.to, d.at);
    else if (d.oo === 'drop' && typeof d.id === 'string' && d.to) dropTo(d.id, d.to);
  });

  /* ---------- 改了東西：畫布馬上換，停手一下自動存 ---------- */
  // o.morph：這一次是放上、拿掉圖片，加減搬移區塊，畫布要有過場；o.plain：這一次只換顏色，畫布整個淡過去；
  // o.fade：這一次是哪一塊加上或拿掉了底色
  function changed(o) {
    record(stroke);
    apply(o);
  }
  /* ---------- 復原與重做（業主版-FR-023） ----------
     記住這一次打開編輯器之後的最近 20 步。每一步是一份草稿內容的快照（版面，與連結的每一列）；連續在同一格打字（3 秒內）合成一步。
     復原、重做之後照常自動存。發佈、放棄草稿、放回舊的版本、載入最新的之後，從那一份重新記起（adopt）。
     刪除區塊之後那一顆 6 秒的「復原」照舊，是另外一件事（undoNow） */
  const STEPS = 20;
  let past = [], future = [], base = '', stroke = '', lastStroke = '', lastAt = 0;
  const snap = () => JSON.stringify({ page, links });
  const canStep = (dir) => !!S && !S.locked && !conflict && !art.busy && (dir < 0 ? past : future).length > 0;
  const syncHist = () => { for (const [name, dir] of [['undo-step', -1], ['redo-step', 1]]) $$(`[data-pg="${name}"]`).forEach((x) => { x.disabled = !canStep(dir); }); };
  function resetHist() { past = []; future = []; base = snap(); lastStroke = ''; syncHist(); }
  // 改了東西：記一步。key：正在打字的那一格（連續打同一格合成一步；不是打字是空的）
  function record(key) {
    const now = snap();
    if (now === base) return;
    if (!(key && key === lastStroke && Date.now() - lastAt < 3000 && past.length)) { past.push(base); if (past.length > STEPS) past.shift(); }
    future = [];
    base = now;
    lastStroke = key || '';
    lastAt = Date.now();
    syncHist();
  }
  // dir：-1 復原、1 重做。換上那一步的內容：畫布與設定欄都用過場換上，照常自動存
  function step(dir) {
    if (!canStep(dir)) return;
    if (!(pop && pop.more)) closePop();   // 手機「更多」那一張留著：可以連按幾次復原
    (dir < 0 ? future : past).push(base);
    base = (dir < 0 ? past : future).pop();
    const st = JSON.parse(base);
    page = st.page;
    links = st.links;
    lastStroke = '';
    undo = null;
    $$('.toast.pgundo').forEach((t) => t.remove());
    if (sel && !K.blockById(page, sel)) sel = null;
    fixView();
    apply({ morph: true });
    T().morph(() => { const nav = $('#pg-nav'); if (nav) nav.innerHTML = navHtml(); redrawBody(); syncColorMsg(); });
    syncHist();
  }
  function apply(o) {
    dirty = true;
    rev += 1;
    check();
    const err = $('#pg-err');
    // 改對了：原因馬上收起來。還不對的先不說，等停手（存的時候）再寫出來
    if (err && !err.hidden && !problem) T().morph(() => { err.hidden = true; syncColorMsg(); });
    paint(!!(o && o.morph), !!(o && o.plain), o && o.fade);
    sync();
    clearTimeout(timer);
    timer = setTimeout(save, 700);
  }
  function showProblem() {
    const err = $('#pg-err');
    if (!err || !(err.hidden || err.textContent !== problem)) return;
    // 原因寫在畫布上方那一條（業主版-FR-023；原本在設定欄最下面，手機上設定收著的時候看不到）
    T().morph(() => { err.textContent = problem; err.hidden = false; syncColorMsg(); });
  }
  // o.keepalive：離開頁面時也要送完；o.force：明知道別的地方改過，還是用這一份蓋過去
  async function save(o) {
    const opt = (o && typeof o === 'object' && !(o instanceof Event)) ? o : {};
    clearTimeout(timer);
    if (!S || S.locked || (conflict && !opt.force) || !dirty) return !dirty;
    if (saving) { again = true; return false; }
    check();
    if (problem) { showProblem(); sync(); return false; }
    saving = true; again = false;
    const mine = rev;   // 這一次送出去的，是第幾次修改之後的樣子
    let good = false;
    try {
      const out = await T().api('PUT', '/page/draft', { page: K.cleanPage(outPage(), { rules: S.rules }), seq: S.seq, force: !!opt.force }, opt.keepalive);
      S.seq = out.seq; S.hasDraft = true; S.draftAt = out.draftAt;
      tell();
      // 送出去之後、後台回答之前又改了東西（rev 變了）：那些還沒存，不能當成乾淨的
      if (rev === mine) dirty = false;
      if (opt.force && conflict) { conflict = false; saving = false; T().morph(redrawInsp); }
      good = true;
    } catch (e) {
      if (e.code === 'stale') { conflict = true; saving = false; T().morph(redrawInsp); }
      else if (e.code === 'locked') { S.locked = true; S.lockNote = e.note || ''; saving = false; T().morph(redrawInsp); }
      else if (e.field === 'avatar' || e.field === 'cover') lostArt(e.field, e.message);   // 草稿用到的圖不見了（剛被業主拿掉）
      else if (e.field) { problem = e.message; showProblem(); }   // 後台說不合規（例如規則剛被業主改過、挑的影片已經不是自己的）
      else T().toast(e.message);
    }
    saving = false;
    sync();
    // 存的時候又改過：有人在等（發佈前把草稿存完）就馬上再存一次，不然照平常停手一下再存
    if (good && dirty) {
      if (again) return save();
      clearTimeout(timer);
      timer = setTimeout(save, 700);
    }
    return good;
  }

  // 把還沒存的都存完（正在存就等它存完）。存不進去回傳 false
  async function settle() {
    for (;;) {
      if (saving) { await new Promise((r) => setTimeout(r, 40)); continue; }
      if (!dirty) return true;
      if (!(await save()) && !saving) return false;
    }
  }
  async function publish() {
    if (!S || !canPublish()) return;
    const btn = $('#pg-publish');
    if (btn) btn.disabled = true;
    if (!(await settle())) { sync(); return; }
    try {
      const out = await T().api('POST', '/page/publish', { seq: S.seq });
      const c = me();
      c.name = out.head.name; c.about = out.head.about;
      adopt(out);
      paint();
      T().morph(redrawInsp);
      tell();
      T().toast('已發佈，觀眾看到的是新的頁面');
    } catch (e) {
      if (e.code === 'stale') { conflict = true; T().morph(redrawInsp); }
      else if (e.code === 'locked') { S.locked = true; S.lockNote = e.note || ''; T().morph(redrawInsp); }
      else T().toast(e.message);
      sync();
    }
  }

  /* ---------- 連結 ---------- */
  function addLink() {
    if (links.length >= S.limits.links) return;
    links.push({ label: '', url: '', k: ++linkKey });
    T().morph(() => { $('#pg-links').innerHTML = linksHtml(); $('#pg-add-link').disabled = links.length >= S.limits.links; })
      .then(() => { const row = $(`#pg-links [data-link="${links.length - 1}"] input`); if (row) row.focus({ preventScroll: true }); });
  }
  function delLink(i) {
    const [gone] = links.splice(i, 1);
    T().morph(() => { $('#pg-links').innerHTML = linksHtml(); $('#pg-add-link').disabled = false; });
    if (gone && (gone.label.trim() || gone.url.trim())) changed(); else { check(); sync(); }
  }
  async function reload() {
    // 先換上新的資料、畫布馬上重畫；設定欄用過渡換上（過渡裡的那一段是晚一點才執行的，畫布不能等它）
    try { adopt(await T().api('GET', '/page')); paint(false, false, '', true); T().morph(redrawInsp); }
    catch (e) { T().toast(e.message); }
  }

  // 名稱、介紹、一句話：和發佈的一樣就不放進草稿（草稿只記改過的那幾項）
  function setHead(key, value) {
    const h = { ...(page.head || {}) };
    if (value.trim() === String(S.head[key] || '').trim()) delete h[key]; else h[key] = value;
    if (Object.keys(h).length) page.head = h; else delete page.head;
  }

  /* ---------- 放棄草稿、把之前發佈的某一版放回草稿（查核點 5） ---------- */
  // 會把東西丟掉的按鈕要按兩次：第一次按鈕變紅、提示「再按一次…」，3 秒內再按才真的做
  const disarm = () => { if (armed) clearTimeout(armed.timer); armed = null; $$('.danger-confirm').forEach((x) => x.classList.remove('danger-confirm')); };
  function twice(btn, key, ask, run) {
    if (armed && armed.key === key) { disarm(); run(); return; }
    disarm();
    armed = { key, timer: setTimeout(disarm, 3000) };
    btn.classList.add('danger-confirm');
    T().toast(ask);
  }
  // 後台不讓做的時候：別的地方改過了、被業主鎖住了，照存草稿那邊的做法；其他的把原因說出來
  function refused(e) {
    if (e.code === 'stale') { conflict = true; T().morph(redrawInsp); }
    else if (e.code === 'locked') { S.locked = true; S.lockNote = e.note || ''; T().morph(redrawInsp); }
    else T().toast(e.message);
    sync();
  }
  // 正在存的那一次先讓它存完（序號才對得上），還沒存的修改不要了
  async function dropPending() {
    clearTimeout(timer);
    while (saving) await new Promise((r) => setTimeout(r, 40));
    clearTimeout(timer);
    dirty = false; again = false;
  }
  // 後台回了新的一份（放棄之後是發佈的那一份、還原之後是那一版）：畫布整張換掉（舊的先淡出、新的再淡入），設定欄用過場換上
  function swapIn(out, said) {
    adopt(out);
    paint(false, false, '', true);
    T().morph(redrawInsp);
    tell();
    T().toast(said);
  }
  function discard(btn) {
    if (!S || !canDiscard()) return;
    twice(btn, 'discard', '再按一次，放棄草稿（還沒發佈的修改會不見）', async () => {
      await dropPending();
      try { swapIn(S.hasDraft ? await T().api('DELETE', '/page/draft', { seq: S.seq }) : await T().api('GET', '/page'), '已放棄草稿，回到發佈的那一份'); }
      catch (e) { refused(e); }
    });
  }
  function restore(btn, version) {
    if (!S || S.locked || conflict || art.busy || !(S.versions || []).some((v) => v.version === version && !v.live)) return;
    const run = async () => {
      await dropPending();
      try { swapIn(await T().api('POST', '/page/restore', { version, seq: S.seq }), `第 ${version} 版已經放回草稿，按「發佈」觀眾才看到`); }
      catch (e) { refused(e); }
    };
    // 現在有草稿（會被蓋掉）才問第二次；沒有草稿的話放回去不會弄丟東西
    if (S.hasDraft || dirty) twice(btn, 'restore:' + version, `再按一次，用第 ${version} 版蓋掉現在的草稿`, run); else run();
  }

  /* ---------- 手機：底部一條工具列，上面是設定那一張（業主版-FR-023；原本只有收著、滑上來兩段） ----------
     設定那一張有三段高度（detent）：peek 只露出把手與最上面那一條、half 一半（上緣在畫面的 48%）、full 接近全螢幕（上緣在 12%）。
     它的高度就是露出來的高度（裡面的內容才捲得到底）。換一段的時候：先把它撐到兩段裡比較高的那一段、用位移放在現在的位置，
     再讓位移滑到新的位置，滑完把高度定成新的那一段。所以滑到一半可以再抓住、再換方向 */
  const FRACS = { half: 0.52, full: 0.88 };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  // 只露出來的那一條多高（把手加上最上面那一條；數字寫在樣式的 --pg-bar）
  const barHeight = () => { const el = $('#pg-insp'); return (el && parseFloat(getComputedStyle(el).getPropertyValue('--pg-bar'))) || 76; };
  const toolsHeight = () => { const el = $('#pg-tools'); return el && narrow() ? el.offsetHeight : 0; };
  const kbNow = () => parseFloat(document.documentElement.style.getPropertyValue('--pg-kb')) || 0;
  // 設定那一張的下緣離畫面底部多遠：平常是工具列的高度；螢幕鍵盤蓋上來的時候是鍵盤的高度
  const sheetFloor = () => Math.max(toolsHeight(), kbNow());
  const sheetH = (d) => (d === 'peek' ? barHeight() : Math.max(barHeight() + 120, Math.round(innerHeight * FRACS[d]) - sheetFloor()));
  // 現在露出來多高（滑到一半的時候也量得到）
  const sheetShown = () => { const el = $('#pg-insp'); return el ? innerHeight - sheetFloor() - el.getBoundingClientRect().top : 0; };
  let sheetTimer = 0;
  // next：'peek'、'half'、'full'；true = 至少拉到一半（已經更高就不動）、false = 收到只露出一條。o.now：不要滑，直接就位
  function setSheet(next, o) {
    if (next === true) next = detent === 'peek' ? 'half' : detent;
    if (!next || !narrow()) next = 'peek';
    const el = $('#pg-insp'), ed = $('.ed'), grab = $('#pg-grab');
    const from = el && narrow() ? sheetShown() : 0, was = detent;
    detent = next;
    sheet = detent !== 'peek';
    clearTimeout(sheetTimer);
    if (grab) { grab.setAttribute('aria-expanded', String(sheet)); grab.setAttribute('aria-label', sheet ? '收起設定' : '展開設定'); }
    if (ed) ed.classList.toggle('is-sheet', sheet);
    if (!el) return;
    el.classList.toggle('is-open', sheet);
    el.dataset.detent = detent;
    if (!narrow()) { el.style.height = el.style.translate = ''; el.classList.remove('is-dragging'); return; }
    const to = sheetH(detent), big = Math.max(from, to);
    document.body.style.setProperty('--pg-sheet', to + 'px');   // 提示（已發佈、已刪除…）浮在設定那一張的上緣（studio-page.css）
    // 就位：高度定成這一段、位移歸零；畫布縮到它的上緣（被蓋住的那一段本來就看不到，不會跳），選中的那一塊捲到看得到的地方
    const settle = () => {
      delete el.dataset.moving;
      el.classList.add('is-dragging');
      el.style.height = to + 'px';
      el.style.translate = '0 0';
      void el.offsetHeight;
      el.classList.remove('is-dragging');
      layout();
      if (sheet && was === 'peek') post({ oo: 'edit', edit: editState(), reveal: true });
    };
    if ((o && o.now) || still.matches || Math.abs(from - to) < 1) { settle(); return; }
    el.dataset.moving = '1';           // 正在滑（滑完、就位之後拿掉；檢查靠它知道可以量位置了）
    el.classList.add('is-dragging');   // 這兩行不要過渡：撐高、放在現在的位置
    el.style.height = big + 'px';
    el.style.translate = `0 ${big - from}px`;
    void el.offsetHeight;
    el.classList.remove('is-dragging');
    el.style.translate = `0 ${big - to}px`;
    if (to < from) layout();           // 往下收：先把畫布放回比較高的樣子（還被蓋著），再滑下去露出來
    sheetTimer = setTimeout(settle, 420);
  }
  // 把手與最上面那一條可以用手指拖：一比一跟著手指走；放開時照位置與速度落到最近的一段。幾乎沒動就當成按了一下（由 click 處理）。
  // 滑到一半的時候按下去，就停在手指底下（可以再抓住）
  let grabbing = null, grabbed = false;
  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest && e.target.closest('#pg-grab, #pg-nav');
    if (!g || !narrow() || e.target.closest('#pg-back') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = $('#pg-insp'), shown = sheetShown(), full = sheetH('full');
    clearTimeout(sheetTimer);
    el.dataset.moving = '1';
    el.classList.add('is-dragging');
    el.style.height = full + 'px';
    el.style.translate = `0 ${full - shown}px`;
    grabbing = { y: e.clientY, shown, full, moved: 0, live: false, id: e.pointerId, trail: [[e.timeStamp, e.clientY]] };
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* 沒有這個指標（檢查用的假事件） */ }
  });
  document.addEventListener('pointermove', (e) => {
    if (!grabbing || e.pointerId !== grabbing.id) return;
    const g = grabbing;
    g.moved = e.clientY - g.y;
    g.trail.push([e.timeStamp, e.clientY]);
    if (g.trail.length > 6) g.trail.shift();
    if (!g.live && Math.abs(g.moved) < 6) return;
    g.live = true;
    const now = Math.max(barHeight(), Math.min(g.full, g.shown - g.moved));
    $('#pg-insp').style.translate = `0 ${g.full - now}px`;
  });
  const endGrab = (e) => {
    if (!grabbing || (e && e.pointerId !== grabbing.id)) return;
    const g = grabbing, el = $('#pg-insp');
    grabbing = null;
    if (!el) return;
    el.classList.remove('is-dragging');
    if (!g.live) { setSheet(detent); return; }   // 沒有拖：回到原本那一段（剛才是滑到一半被按住的話，接著滑完）
    grabbed = true;   // 這一次是拖的：接著來的那一下 click 不算
    setTimeout(() => { grabbed = false; }, 0);
    setAuto(false);
    // 放開時的速度（每毫秒幾個像素，往下是正的）：照它再滑一小段，落到離那裡最近的一段
    const a = g.trail[0], z = g.trail[g.trail.length - 1], v = z[0] > a[0] ? (z[1] - a[1]) / (z[0] - a[0]) : 0;
    const aim = sheetShown() - Math.max(-1.5, Math.min(1.5, v)) * 120;
    setSheet(['peek', 'half', 'full'].reduce((best, d) => (Math.abs(sheetH(d) - aim) < Math.abs(sheetH(best) - aim) ? d : best), 'peek'));
  };
  document.addEventListener('pointerup', endGrab);
  document.addEventListener('pointercancel', endGrab);
  // 游標進到輸入欄：設定那一張自動拉到最高（螢幕鍵盤會蓋住下半）；離開輸入欄回到一半。自己拖過就照自己拖的
  let autoFull = false, blurTimer = 0;
  // 記在元素上（data-auto）：這一次拉到最高是因為游標進了輸入欄（離開輸入欄之後會自己回到一半）
  const setAuto = (on) => { autoFull = on; const el = $('#pg-insp'); if (el) { if (on) el.dataset.auto = '1'; else delete el.dataset.auto; } };
  const typing = (el) => !!el && !!el.closest && !!el.closest('#pg-insp') && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['color', 'file', 'checkbox', 'radio', 'button'].includes(el.type)));
  document.addEventListener('focusin', (e) => {
    if (!S || !narrow() || !typing(e.target)) return;
    clearTimeout(blurTimer);
    if (detent !== 'full') { setAuto(true); setSheet('full'); }
  });
  document.addEventListener('focusout', (e) => {
    if (!S || !narrow() || !typing(e.target)) return;
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => { if (autoFull && !typing(document.activeElement)) { setAuto(false); if (detent === 'full') setSheet('half'); } }, 450);
  });
  // 手機的螢幕鍵盤（有的手機鍵盤是蓋在畫面上的）：設定欄跟著往上讓，正在打字的欄位才不會被鍵盤蓋住
  if (window.visualViewport) {
    const lift = () => {
      const kb = Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop)) + 'px';
      if (document.documentElement.style.getPropertyValue('--pg-kb') === kb) return;
      document.documentElement.style.setProperty('--pg-kb', kb);
      if (S && $('#pg-insp') && narrow() && !grabbing) setSheet(detent, { now: true });   // 鍵盤出現、收起來：設定那一張照新的空間重算高度
    };
    visualViewport.addEventListener('resize', lift);
    visualViewport.addEventListener('scroll', lift);
  }

  /* ---------- 顏色（查核點 4） ---------- */
  // 換整頁的顏色。next：{ bg, ink, accent }，或 null（網站原本的顏色）；o.plain：畫布整個淡過去（按色票的時候；拉顏色的時候直接變）
  function setTheme(next, o) {
    if (!S || S.locked || !S.rules.colors) return;
    const site = K.SITE_THEME;
    // 三個顏色剛好就是網站原本的：當成沒有自訂
    if (next && next.bg === site.bg && next.ink === site.ink && next.accent === site.accent) next = null;
    const same = JSON.stringify(next || null) === JSON.stringify(page.theme || null);
    page.theme = next || null;
    syncColors();
    syncBg();   // 區塊底色那一排裡「跟著整頁算」的三顆也換顏色（現在看得到的話）
    if (!same) changed(o && o.plain ? { morph: true, plain: true } : undefined);
  }
  // 換選中那一塊的底色。value：'soft'、'tint'、'flip'、#rrggbb，或空的（不要底色）。畫布怎麼換：
  //   - 加上、拿掉底色（多了、少了一圈內距）：這一塊舊的先淡出、新的再淡入，下面的區塊滑過去
  //   - 按色票從一個顏色換成另一個（大小不變）：整個畫面淡過去
  //   - 拉顏色：直接變
  function setBg(value, o) {
    const b = sel ? K.blockById(page, sel) : null;
    if (!b || !S || S.locked || !S.rules.colors || K.BLOCKS[b.type].bg === false) return;
    const was = b.bg || '';
    if (value) b.bg = value; else delete b.bg;
    const now = b.bg || '';
    syncBg();
    if (now === was) return;
    if (!was || !now) changed({ morph: true, fade: b.id });
    else changed(o && o.plain ? { morph: true, plain: true } : undefined);
  }

  /* ---------- 區塊：選取、加、刪、複製、搬移、換欄數（查核點 3） ---------- */
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  // 在畫布上點了東西。id：哪一塊；part：頁首的哪一樣（封面、頭像、名稱…）；兩個都沒有是點到空白。
  // 畫布不用重畫，外框滑過去；設定欄進到那一項（空白：回第一層）
  function select(id, part) {
    closePop();
    const next = id && K.blockById(page, id) ? id : null, to = next ? 'block' : part ? 'head' : 'root';
    // 手機：點了東西，設定欄滑上來（已經選著它、只是設定欄被收起來了，也一樣）；點空白的地方，設定欄收下去
    if (narrow()) setSheet(to === 'root' ? 'peek' : detent === 'peek' ? 'half' : detent);
    const same = next === sel && to === view;
    sel = next;
    if (same && to !== 'head') return;
    show(to, { mark: part && part !== 'head' ? part : '' });
    tune();
  }
  // 在設定欄的第一層點了一行（或手機底部的工具列）：進到那一項。區塊的話畫布選取它、捲到看得到的地方
  function openItem(kind, id, o) {
    closePop();
    if (kind === 'block' && !K.blockById(page, id)) return;
    sel = kind === 'block' ? id : null;
    show(kind, o);
    post({ oo: 'edit', edit: editState(), reveal: kind === 'block' });
    if (narrow()) setSheet(true);
  }
  // 狀態膠囊寫「有地方要改」的時候按它：帶到出錯的那一項，游標放進出錯的那一格（check 記下來的 problemAt）
  function fixIt() {
    if (!problem || !problemAt) return;
    const { field, block, at } = problemAt;
    if (block && K.blockById(page, block)) { openItem('block', block, { focus: '#pg-bform input[inputmode="url"], #pg-bform input:not([type=file]), #pg-bform textarea' }); return; }
    if (field === 'theme') { openItem('colors'); return; }
    if (field === 'links') {
      const row = filled()[at], i = row ? links.indexOf(row) : -1;
      openItem('head', null, { mark: 'links', focus: i >= 0 ? `.pglink[data-link="${i}"] [name="${/名稱/.test(problem) ? 'llabel' : 'lurl'}"]` : '' });
      return;
    }
    if (['name', 'tagline', 'about', 'avatar', 'cover'].includes(field)) openItem('head', null, { mark: field });
  }
  // 版面的結構改了（PageKit 的函式回傳的新版面）：畫布與設定欄都用過場換上，停手自動存。
  // o.sel：之後選哪一塊（選了就進它的第二層；選的那一塊沒了就回第一層）；o.row：第一層剛換欄數的那一列
  function reshape(next, o) {
    if (o && 'sel' in o) sel = o.sel;
    const same = JSON.stringify(next.rows) === JSON.stringify(page.rows);
    page = next;
    if (sel && !K.blockById(page, sel)) sel = null;
    const to = sel ? 'block' : view === 'block' ? 'root' : view;
    view = to;   // 先記好：畫布要知道現在是不是在「頁首」
    if (same) tune(); else changed({ morph: true });   // 放回原本的位置：版面沒有變，不用存，外框回到它身上就好
    show(to, { row: o && o.row });
  }
  function act(a, id) {
    closePop();
    try {
      if (a === 'up') reshape(K.moveUp(page, id), { sel: id });
      else if (a === 'down') reshape(K.moveDown(page, id), { sel: id });
      else if (a === 'dup') { const out = K.dupBlock(page, id, S.rules.maxBlocks); reshape(out.page, { sel: out.id }); }
      else if (a === 'del') removeBlock(id);
    } catch (e) { T().toast(e.message); }
  }
  function dropTo(id, to) {
    try { reshape(K.moveBlock(page, id, to), { sel: id }); } catch (e) { T().toast(e.message); }
  }
  function removeBlock(id) {
    const b = K.blockById(page, id);
    if (!b) return;
    undo = { page, sel };
    reshape(K.removeBlock(page, id), { sel: null });
    // 「方案」也可以刪（業主版-FR-022）；有東西要放方案區塊時（後台的 onSale，業主版-FR-026），提示寫出後果
    undoToast(b.type === 'plans' && onSale() ? '已刪除「方案」，觀眾在你的頁面上看不到方案卡與客製影片卡' : `已刪除「${K.BLOCKS[b.type].name}」`);
  }
  // 刪掉之後的提示，帶一顆「復原」。只能復原剛剛那一次；提示收起來之後就不能了
  function undoToast(text) {
    const { esc } = T();
    $$('.toast').forEach((t) => t.remove());
    const t = document.createElement('div');
    t.className = 'toast pgundo';
    t.setAttribute('role', 'status');
    t.innerHTML = `<span>${esc(text)}</span><button class="text-btn" type="button" data-pg="undo">復原</button>`;
    document.body.appendChild(t);
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { undo = null; t.classList.add('is-out'); setTimeout(() => t.remove(), 240); }, 6000);
  }
  function undoNow() {
    if (!undo) return;
    const u = undo;
    undo = null;
    clearTimeout(undoTimer);
    $$('.toast.pgundo').forEach((t) => { t.classList.add('is-out'); setTimeout(() => t.remove(), 240); });
    reshape(u.page, { sel: u.sel });
  }

  /* ---------- 區塊清單（按了畫布上的「＋」）：從那一顆長出來 ---------- */
  const TIPS = { about: '你的介紹文字', plans: '方案卡，觀眾從這裡訂', videos: '全部影片，或一個系列', picks: '自己挑最多 6 支', level: '觀眾在你這裡的等級',
    text: '標題與內文', pics: '1～4 張並排', video: '放大顯示一支影片', button: '文字加連結', space: '把上下拉開', line: '一條細線' };
  // 每一種區塊的圖示（手機的方格用）
  const BLOCK_ICON = { about: 'lines', plans: 'layers', videos: 'film', picks: 'star', level: 'up', text: 'text', pics: 'image', video: 'play', button: 'button', space: 'space', line: 'line' };
  // 從下面升起的一張（手機）：後面一層暗的，點它就關掉；最上面的把手可以往下拖著關掉
  function sheetShell(el, title, note) {
    const { esc } = T();
    const shade = document.createElement('div');
    shade.className = 'pgshade';
    document.body.appendChild(shade);
    el.classList.add('pgpop--sheet');
    el.setAttribute('aria-modal', 'true');
    el.insertAdjacentHTML('afterbegin', `<div class="pgpop__top" data-pop-grab><i class="pgpop__grab" aria-hidden="true"></i><h2>${esc(title)}</h2>${note ? `<p>${esc(note)}</p>` : ''}</div>`);
  }
  // at：畫布上那一顆「＋」在小頁面裡的位置；from：這一頁上的一顆按鈕（設定欄第一層的「加區塊」、手機工具列的「＋區塊」）。
  // 電腦：清單從那一顆長出來。手機：從下面升起一張兩欄、帶圖示的方格
  function openPop(to, at, from) {
    closePop(true);
    const fr = frame.getBoundingClientRect(), fb = from ? from.getBoundingClientRect() : null, small = narrow();
    pop = fb ? { to, x: fb.left + fb.width / 2, y: fb.top + fb.height / 2 } : { to, x: fr.left + Number(at.x) * scale, y: fr.top + Number(at.y) * scale };
    const { esc } = T();
    const full = K.blocksOf(page).length >= S.rules.maxBlocks;
    const item = (type) => { const why = K.cannotAdd(page, type, S.rules.maxBlocks), once = why && K.BLOCKS[type].once && K.hasBlock(page, type);
      return `<button class="pgpop__item" type="button" data-pg="add:${type}"${why ? ' disabled' : ''}>${small ? pic(BLOCK_ICON[type]) : ''}<b>${K.BLOCKS[type].name}</b><span>${esc(once ? '已經在頁面上' : why && small ? '已經放滿了' : TIPS[type])}</span></button>`; };
    const group = (g, label) => `<p class="pgpop__label">${label}</p><div class="pgpop__grid">${Object.keys(K.BLOCKS).filter((t) => K.BLOCKS[t].group === g).map(item).join('')}</div>`;
    const el = document.createElement('div');
    el.className = 'pgpop';
    el.id = 'pg-pop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '加一個區塊');
    el.innerHTML = `${full ? `<p class="pgpop__label">一頁最多 ${S.rules.maxBlocks} 個區塊，要先刪掉一些。</p>` : ''}${group('built', '內建')}${group('own', '自訂')}`;
    if (small) {
      // 寫出會加在哪裡：選著一塊就是它的下面，不然是最後面（從畫布上的「＋」來的就是那個位置）
      const b = sel ? K.blockById(page, sel) : null, last = to.row === page.rows.length && !to.rowId;
      sheetShell(el, '加區塊', from && b ? `加在「${K.BLOCKS[b.type].name}」的下面` : last ? '加在最後面' : '加在你按的那個位置');
      document.body.appendChild(el);
      return;
    }
    document.body.appendChild(el);
    // 放在「＋」的下面；下面放不下就放上面。左右不超出畫面。它從「＋」的位置長出來（transform-origin）
    const w = el.offsetWidth, h = el.offsetHeight, gap = 20;
    const left = Math.max(12, Math.min(pop.x - w / 2, innerWidth - w - 12));
    const below = pop.y + gap + h <= innerHeight - 12;
    const top = below ? pop.y + gap : Math.max(12, pop.y - gap - h);
    Object.assign(el.style, { left: left + 'px', top: top + 'px' });
    el.style.setProperty('--ox', pop.x - left + 'px');
    el.style.setProperty('--oy', (below ? -gap : Math.min(h + gap, pop.y - top)) + 'px');
    const first = $('.pgpop__item:not(:disabled)', el);
    if (first) first.focus({ preventScroll: true });
  }
  // 手機工具列的「更多」：從下面升起一張清單（版本、看線上的頁面；復原與重做也在這裡）
  function openMore() {
    closePop(true);
    pop = { more: true };
    const { ic } = T();
    const el = document.createElement('div');
    el.className = 'pgpop pgpop--menu';
    el.id = 'pg-more';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '更多');
    el.innerHTML = `${moreHtml()}<button class="pgpop__row" type="button" data-pg="tool:versions">${ic('clock')}<b>版本</b><span>放棄草稿、之前發佈的版本</span></button>
      <a class="pgpop__row" id="pg-more-live" href="creator.html?id=${encodeURIComponent(me().id)}">${ic('out')}<b>看線上的頁面</b><span>觀眾現在看到的樣子</span></a>`;
    sheetShell(el, '更多', '');
    document.body.appendChild(el);
  }
  const moreHtml = () => `<button class="pgpop__row" type="button" data-pg="undo-step"${canStep(-1) ? '' : ' disabled'}>${pic('undo')}<b>復原</b><span>回到上一步</span></button>
      <button class="pgpop__row" type="button" data-pg="redo-step"${canStep(1) ? '' : ' disabled'}>${pic('redo')}<b>重做</b><span>把剛才復原的做回來</span></button>`;
  function closePop(now) {
    pop = null;
    $$('.pgshade').forEach((el) => { if (now) { el.remove(); return; } el.classList.add('is-out'); setTimeout(() => el.remove(), 240); });
    $$('.pgpop').forEach((el) => { if (now) { el.remove(); return; } el.classList.add('is-out'); el.removeAttribute('id'); setTimeout(() => el.remove(), el.classList.contains('pgpop--sheet') ? 240 : 140); });
  }
  // 從下面升起的那一張：抓著最上面那一段往下拖，跟著手指走；放開時拖過 80（或甩得夠快）就關掉，不然彈回去
  let popDrag = null;
  document.addEventListener('pointerdown', (e) => {
    const top = e.target.closest && e.target.closest('[data-pop-grab]');
    if (!top || (e.pointerType === 'mouse' && e.button !== 0)) return;
    popDrag = { el: top.closest('.pgpop'), y: e.clientY, dy: 0, id: e.pointerId, t: e.timeStamp };
    try { top.setPointerCapture(e.pointerId); } catch (err) { /* 沒有這個指標 */ }
  });
  document.addEventListener('pointermove', (e) => {
    if (!popDrag || e.pointerId !== popDrag.id) return;
    popDrag.dy = Math.max(0, e.clientY - popDrag.y);
    popDrag.el.style.transition = 'none';
    popDrag.el.style.translate = `0 ${popDrag.dy}px`;
  });
  const endPopDrag = (e) => {
    if (!popDrag || (e && e.pointerId !== popDrag.id)) return;
    const d = popDrag, fast = d.dy > 24 && d.dy / Math.max(1, e.timeStamp - d.t) > 0.6;
    popDrag = null;
    d.el.style.transition = '';
    if (d.dy > 80 || fast) closePop(); else d.el.style.translate = '';
  };
  document.addEventListener('pointerup', endPopDrag);
  document.addEventListener('pointercancel', endPopDrag);
  function addBlock(type) {
    if (!pop || !pop.to) return;
    const to = pop.to;
    closePop();
    try {
      const out = K.addBlock(page, type, to, S.rules.maxBlocks);
      reshape(out.page, { sel: out.id });
      if (narrow()) setSheet(true);   // 手機：新加的區塊要填內容，設定欄滑上來
      // 電腦上：新加的區塊有可以填的欄位，游標直接放進去
      if (!narrow()) setTimeout(() => { const f = $('#pg-bform input:not([type=file]), #pg-bform textarea'); if (f && sel === out.id && view === 'block') f.focus({ preventScroll: true }); }, 450);
    } catch (e) { T().toast(e.message); }
  }

  /* ---------- 圖片：封面、頭像、圖片區塊的圖 ---------- */
  const RAW_MAX = 40 * 1048576;   // 選進來的原始檔案最大多少：再大的相片瀏覽器不一定解得開
  // 等一張圖解開（之後換上去的那一格才不會先空一下）
  const decoded = (url) => { const im = new Image(); im.src = url; return im.decode().catch(() => {}); };
  // 在這台瀏覽器裡把圖重新壓一次：畫到一張新的畫布上再存出來，所以只剩畫面本身。
  // 頭像從中間裁成正方形、最大 512；封面與圖片區塊的圖長邊最大 2560；透明的地方補上網站的底色（JPEG 沒有透明）
  async function reencode(file, kind) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch (e) { throw new Error('這張圖打不開，請換一張。'); }
    const I = K.IMAGES;
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height, w, h;
    if (kind === 'avatar') { const side = Math.min(sw, sh); sx = (sw - side) / 2; sy = (sh - side) / 2; sw = sh = side; w = h = Math.min(I.side, side); }
    else { const s = Math.min(1, I.long / Math.max(sw, sh)); w = Math.max(1, Math.round(sw * s)); h = Math.max(1, Math.round(sh * s)); }
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const max = S.rules[kind + 'Kb'] * 1024;
    // 先用好一點的品質；超過業主定的上限就一級一級降
    for (const q of [0.9, 0.8, 0.7, 0.6, 0.5]) {
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', q));
      if (blob && blob.type === 'image/jpeg' && blob.size <= max) return blob;
    }
    throw new Error('這張圖壓過之後還是太大，請換一張。');
  }
  // 傳給後台。這個網址收的是圖片本身，不是 JSON（和 studio.js 的 api 不同）
  async function sendImage(kind, blob) {
    let r;
    try { r = await fetch('/api/creator/page/images?kind=' + kind, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': blob.type }, body: blob }); }
    catch (e) { throw new Error('連不上網站，請檢查網路。'); }
    let data = {};
    try { data = await r.json(); } catch (e) { /* 沒有內容 */ }
    if (!r.ok) throw Object.assign(new Error(data.error || '出了點問題，請再試一次。'), { status: r.status, code: data.code, note: data.note });
    return data;
  }
  // 選進來的檔案能不能用：回傳不能用的原因（可以用是空字串）
  const fileProblem = (file) => (!K.IMAGES.types.includes(file.type) ? '只收 PNG、JPEG、WebP、AVIF 圖片。'
    : file.size > RAW_MAX ? `這個檔案太大了（${Math.round(file.size / 1048576)} MB），最多 ${RAW_MAX / 1048576} MB。` : '');
  // 草稿的頭像或封面換成這一張（id：圖片代號；null：拿掉）。和發佈的一樣就不放進草稿
  function setArt(kind, id) {
    const h = { ...(page.head || {}) };
    if ((id || null) === (S.head[kind] || null)) delete h[kind]; else h[kind] = id || null;
    if (Object.keys(h).length) page.head = h; else delete page.head;
  }
  // 選好一張圖：格子馬上變成「正在放上去」→ 壓好了，格子裡換成這一張 → 傳好了，畫布換上（有過場）、草稿自動存
  async function putImage(kind, file) {
    if (!S || S.locked || art.busy) return;
    const bad = (text) => { art.busy = null; art.msg[kind] = `沒有放上去：${text}`; return T().morph(() => redrawArt(kind)); };
    const why = fileProblem(file);
    if (why) { bad(why); return; }
    const had = !!art.msg[kind];
    art.busy = { kind, url: '' };
    delete art.msg[kind];
    if (had) T().morph(() => redrawArt(kind)); else redrawArt(kind);
    let url = '';
    try {
      const blob = await reencode(file, kind);
      url = URL.createObjectURL(blob);
      await decoded(url);
      art.busy = { kind, url };
      T().morph(() => redrawArt(kind));
      const out = await sendImage(kind, blob);
      S.images[out.id] = { url: out.url, kind: out.kind, w: out.w, h: out.h };
      local.set(out.id, url);
      art.busy = null;
      setArt(kind, out.id);
      changed({ morph: true });
      T().morph(() => redrawArt(kind));
    } catch (e) {
      const gone = url;
      if (e.code === 'locked') {   // 傳的時候業主剛好鎖住了這一頁
        art.busy = null; S.locked = true; S.lockNote = e.note || '';
        T().morph(redrawInsp).then(() => { if (gone) URL.revokeObjectURL(gone); });
        return;
      }
      bad(e.message).then(() => { if (gone) URL.revokeObjectURL(gone); });
    }
  }
  function dropImage(kind) {
    if (!S || S.locked || art.busy || !head()[kind]) return;
    setArt(kind, null);
    delete art.msg[kind];
    changed({ morph: true });
    T().morph(() => redrawArt(kind));
  }
  // 存草稿的時候後台說頭像或封面的圖不見了（剛被業主拿掉）：草稿不再用它（回到發佈的那一張，沒有就是空的）、
  // 在格子寫出原因，等一下再存一次
  function lostArt(kind, text) {
    const id = head()[kind], h = { ...(page.head || {}) };
    if (id) { delete S.images[id]; local.delete(id); }
    delete h[kind];
    if (Object.keys(h).length) page.head = h; else delete page.head;
    art.msg[kind] = text;
    T().morph(() => redrawArt(kind));
    paint(true);
    dirty = true;
    rev += 1;
    clearTimeout(timer);
    timer = setTimeout(save, 700);
  }
  // 圖片區塊加一張圖：和封面同一條路（先重新壓、再傳），傳好了接在這一塊的最後面
  async function putPic(blockId, file) {
    const b = K.blockById(page, blockId);
    if (!S || S.locked || art.busy || !b || b.type !== 'pics' || (b.items || []).length >= S.limits.pics) return;
    const bad = (text) => { art.busy = null; art.msg.pic = `沒有放上去：${text}`; return T().morph(redrawForm); };
    const why = fileProblem(file);
    if (why) { bad(why); return; }
    art.busy = { kind: 'pic', block: blockId, url: '' };
    delete art.msg.pic;
    T().morph(redrawForm);
    let url = '';
    try {
      const blob = await reencode(file, 'pic');
      url = URL.createObjectURL(blob);
      await decoded(url);
      art.busy = { kind: 'pic', block: blockId, url };
      T().morph(redrawForm);
      const out = await sendImage('pic', blob);
      S.images[out.id] = { url: out.url, kind: out.kind, w: out.w, h: out.h };
      local.set(out.id, url);
      art.busy = null;
      const now = K.blockById(page, blockId);   // 傳的時候這一塊可能被刪掉了
      if (now && now.type === 'pics') { now.items = [...(now.items || []), { img: out.id }]; changed({ morph: true }); }
      T().morph(redrawForm);
    } catch (e) {
      const gone = url;
      if (e.code === 'locked') {
        art.busy = null; S.locked = true; S.lockNote = e.note || '';
        T().morph(redrawInsp).then(() => { if (gone) URL.revokeObjectURL(gone); });
        return;
      }
      bad(e.message).then(() => { if (gone) URL.revokeObjectURL(gone); });
    }
  }

  /* ---------- 使用者在這一頁做的事 ---------- */
  document.addEventListener('input', (e) => {
    const t = e.target, row = t && t.closest ? t.closest('[data-link]') : null;
    stroke = t && t.name ? t.name + (row ? '#' + row.dataset.link : '') + '@' + (sel || '') : '';
    try { typed(e); } finally { stroke = ''; }
  });
  function typed(e) {
    const t = e.target;
    if (!S || !t.closest || !t.closest('#pg-form') || t.tagName === 'SELECT' || t.type === 'file') return;
    if (t.name === 'pname') setHead('name', t.value);
    else if (t.name === 'ptag') setHead('tagline', t.value);
    else if (t.name === 'pabout') setHead('about', t.value);
    else if (t.name === 'llabel' || t.name === 'lurl') {
      const row = links[Number(t.closest('[data-link]').dataset.link)];
      if (!row) return;
      row[t.name === 'llabel' ? 'label' : 'url'] = t.value;
    } else if (t.name && t.name.startsWith('c:')) {
      // 三個顏色的其中一個（c:bg、c:ink、c:accent）。拉的時候一直送過來：畫布直接跟著變
      const key = t.name.slice(2), value = K.hex(t.value);
      if (value && COLORS.some(([k]) => k === key)) setTheme({ ...themeNow(), [key]: value });
      return;
    } else if (t.name && t.name.startsWith('h:')) {
      // 直接打色碼（h:bg、h:ink、h:accent）：打完整了就換上；有不是色碼的字就在旁邊提示；還沒打完先不說
      const key = t.name.slice(2), raw = t.value.trim().toLowerCase(), value = K.hex(raw.startsWith('#') ? raw : '#' + raw);
      if (!COLORS.some(([k]) => k === key)) return;
      if (value) { delete typos[key]; setTheme({ ...themeNow(), [key]: value }); }
      else if (/^#?[0-9a-f]{0,6}$/.test(raw)) delete typos[key];
      else typos[key] = true;
      syncColorMsg();
      return;
    } else if (t.name === 'b:bg') {
      // 選中那一塊自己挑的底色
      const value = K.hex(t.value);
      if (value) setBg(value);
      return;
    } else if (t.name && t.name.startsWith('b:')) {
      // 選中那一塊的欄位：b:title、b:body、b:label、b:url；圖片區塊的每一張 b:cap:第幾張、b:url:第幾張
      const b = sel ? K.blockById(page, sel) : null;
      if (!b) return;
      const [, key, i] = t.name.split(':');
      if (i !== undefined) { const it = (b.items || [])[Number(i)]; if (!it) return; it[key === 'cap' ? 'caption' : 'url'] = t.value; }
      else if (['title', 'body', 'label', 'url'].includes(key)) b[key] = t.value;
      else return;
    } else return;
    changed();
  }
  // 選好檔案（封面、頭像、圖片區塊的圖）、下拉選單換了。選完檔案就把欄位清空：同一個檔案再選一次也要有反應
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!S || !t.dataset) return;
    if (t.dataset.pgFile) {
      const f = t.files && t.files[0];
      t.value = '';
      if (!f) return;
      if (t.dataset.pgFile === 'pic') { if (sel) putPic(sel, f); } else putImage(t.dataset.pgFile, f);
      return;
    }
    // 色碼那一格離開的時候還不是完整的色碼：在旁邊提示（欄位留著打的字，讓人看得到哪裡不對）
    if (t.name && t.name.startsWith('h:')) { const key = t.name.slice(2), raw = t.value.trim().toLowerCase(); if (K.hex(raw.startsWith('#') ? raw : '#' + raw)) { delete typos[key]; t.value = themeNow()[key]; } else typos[key] = true; syncColorMsg(); return; }
    if (t.tagName !== 'SELECT' || !t.name || !t.name.startsWith('b:') || !t.closest('#pg-form')) return;
    const b = sel ? K.blockById(page, sel) : null;
    if (!b || S.locked) return;
    if (t.name === 'b:series') { if (t.value) b.series = t.value; else delete b.series; }
    else if (t.name === 'b:video') { if (t.value) b.video = t.value; else delete b.video; }
    else if (t.name === 'b:pick-add') { if (!t.value) return; b.videos = [...(b.videos || []), t.value].slice(0, S.limits.picks); T().morph(redrawForm); }
    else return;
    changed({ morph: true });
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-pg], #pg-publish, #pg-note');
    if (!b || !S) return;
    if (b.id === 'pg-publish') { publish(); return; }
    if (b.id === 'pg-note') { fixIt(); return; }
    const [actName, arg, arg2] = b.dataset.pg.split(':');
    if (actName === 'add-link') addLink();
    // 設定欄的兩層：第一層點一行進去、「‹ 結構」回第一層（取消選取）
    else if (actName === 'open') openItem(arg, arg2);
    else if (actName === 'back') { closePop(); sel = null; show('root'); tune(); }
    // 第二層最下面的四顆（和畫布的小工具列同一套）、第一層的「加區塊」（加在最後）
    else if (actName === 'blk') { if (sel && !S.locked && !b.disabled) act(arg, sel); }
    else if (actName === 'add-end') { if (!S.locked) openPop({ row: page.rows.length }, null, b); }
    // 手機底部的工具列：結構（回第一層、拉到一半）、＋區塊（加在選著的那一塊下面，沒有選就加在最後）、顏色、更多；「更多」裡的版本
    else if (actName === 'tool') {
      if (arg === 'root') { closePop(); sel = null; show('root'); tune(); setSheet(detent === 'full' ? 'full' : 'half'); }
      else if (arg === 'add') { const at = sel ? K.locate(page, sel) : null; if (!S.locked) openPop({ row: at ? at.ri + 1 : page.rows.length }, null, b); }
      else if (arg === 'more') openMore();
      else if (arg === 'colors' || arg === 'versions') openItem(arg);
    }
    else if (actName === 'del-link') delLink(Number(arg));
    else if (actName === 'reload') reload();
    else if (actName === 'force') save({ force: true });
    else if (actName === 'pick') { const inp = $(`[data-pg-file="${arg}"]`); if (inp && !S.locked && !art.busy) inp.click(); }
    else if (actName === 'drop') dropImage(arg);
    else if (actName === 'add') addBlock(arg);
    else if (actName === 'undo') undoNow();
    else if (actName === 'undo-step') step(-1);
    else if (actName === 'redo-step') step(1);
    // 套一組現成的顏色（site：用回網站原本的顏色）、換選中那一塊的底色（空的：不要底色）
    else if (actName === 'theme') { const p = K.PRESETS.find((x) => x.id === arg); if (arg === 'site' || p) setTheme(p ? { bg: p.bg, ink: p.ink, accent: p.accent } : null, { plain: true }); }
    else if (actName === 'bg') { if (!arg || K.BG_ROLES.includes(arg)) setBg(arg, { plain: true }); }
    // 放棄草稿、把之前發佈的某一版放回草稿（都要按兩次，見 twice）
    else if (actName === 'discard') discard(b);
    else if (actName === 'restore') restore(b, Number(arg));
    else if (actName === 'pic-add') { const inp = $('[data-pg-file="pic"]'); if (inp && !S.locked && !art.busy) inp.click(); }
    else if (['pick-up', 'pick-down', 'pick-del', 'pic-del', 'pic-up', 'pic-down'].includes(actName)) {
      // 精選影片的清單（往前、往後、拿掉）、圖片區塊的每一張（往前、往後、拿掉）
      const blk = sel ? K.blockById(page, sel) : null, i = Number(arg);
      if (!blk || S.locked) return;
      if (actName === 'pic-del') blk.items = (blk.items || []).filter((_, k) => k !== i);
      else if (actName === 'pic-up' || actName === 'pic-down') {
        const list = [...(blk.items || [])], j = actName === 'pic-up' ? i - 1 : i + 1;
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        blk.items = list;
      } else {
        const list = [...(blk.videos || [])];
        if (actName === 'pick-del') list.splice(i, 1);
        else { const j = actName === 'pick-up' ? i - 1 : i + 1; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; }
        blk.videos = list;
      }
      changed({ morph: true });
      T().morph(redrawForm);
    }
  });
  // 「預覽」是一條另開分頁的連結：按的時候有還沒存的修改就馬上存（存好之後預覽那一頁會自己換上新的）
  // 手機：按把手，設定欄滑上來／收下去；按最上面那一條（寫著現在是哪一項），收著的話滑上來
  document.addEventListener('click', (e) => {
    if (!S || !e.target.closest) return;
    if (e.target.closest('#pg-preview')) { if (dirty && !problem) save(); return; }
    if (!narrow()) return;
    if (e.target.closest('#pg-grab')) { if (!grabbed) setSheet(detent === 'peek' ? 'half' : detent === 'full' ? 'half' : 'peek'); return; }
    if (e.target.closest('#pg-nav') && !e.target.closest('#pg-back') && !grabbed) setSheet(true);
  });
  /* 第一層「結構」：抓著每一列前面的把手上下拖，換順序（整列一起搬；業主版-FR-023）。手指與滑鼠都可以（Pointer Events），
     做法照後台「方案」頁的拖曳排序（site/js/studio.js 的 sortable）：被拖的那一列跟著手指走，其他列即時讓位；
     放開時滑進新的位置（拖回原位就是放回去），滑完才真的換順序、畫布用過場跟著換。
     不問頁面上有哪些動畫（業主版-FR-020）：放開之後等固定的時間 */
  document.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest && e.target.closest('#pg-rows [data-grip]'), item = grip && grip.closest('.pgl__item');
    if (!item || !S || S.locked || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const box = $('#pg-rows'), items = $$(':scope > .pgl__item', box);
    if (items.length < 2 || box.dataset.sorting) return;
    e.preventDefault();
    box.dataset.sorting = '1';
    const rects = items.map((el) => el.getBoundingClientRect());
    const from = items.indexOf(item), y0 = e.clientY, size = rects[from].height + (rects[1].top - rects[0].bottom);
    let to = from, over = false;
    item.classList.add('is-drag');
    try { grip.setPointerCapture(e.pointerId); } catch (err) { /* 沒有這個指標（檢查用的假事件） */ }
    items.forEach((el) => { if (el !== item) el.style.transition = 'translate var(--dur-3) var(--ease)'; });
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dy = Math.max(rects[0].top - rects[from].top, Math.min(rects[rects.length - 1].bottom - rects[from].bottom, ev.clientY - y0));
      item.style.translate = `0 ${dy}px`;
      // 往下拖：下緣過了某一列的中線，就排到它後面；往上拖：上緣過了某一列的中線，就排到它前面
      const top = rects[from].top + dy, bottom = rects[from].bottom + dy;
      to = from;
      for (let i = from + 1; i < items.length && bottom > rects[i].top + rects[i].height / 2; i++) to = i;
      for (let i = from - 1; i >= 0 && top < rects[i].top + rects[i].height / 2; i--) to = i;
      items.forEach((el, i) => {
        if (el === item) return;
        const shift = from < to && i > from && i <= to ? -size : from > to && i < from && i >= to ? size : 0;
        el.style.translate = shift ? `0 ${shift}px` : '';
      });
    };
    const up = (ev) => {
      if (over || ev.pointerId !== e.pointerId) return;
      over = true;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (ev.type === 'pointercancel') { to = from; items.forEach((el) => { if (el !== item) el.style.translate = ''; }); }
      // 被拖的那一列滑到它的新位置（其他列已經讓好位了）
      item.style.transition = 'translate var(--dur-2) var(--ease)';
      item.style.translate = `0 ${to > from ? rects[to].bottom - rects[from].bottom : to < from ? rects[to].top - rects[from].top : 0}px`;
      setTimeout(() => {
        delete box.dataset.sorting;
        if (to === from || !S || S.locked || view !== 'root') { items.forEach((el) => { el.style.translate = ''; el.style.transition = ''; }); item.classList.remove('is-drag'); return; }
        const next = clone(page), [r] = next.rows.splice(from, 1);
        next.rows.splice(to, 0, r);
        page = next;
        changed({ morph: true });   // 畫布：每一塊滑到新的位置；自動存；記一步（可以復原）
        redrawBody();               // 清單照新的順序重畫：每一列已經在那個位置上了，不用再做過場
      }, 220);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  // 鍵盤：⌘Z 復原、⇧⌘Z（或 Ctrl+Y）重做。游標在輸入欄裡的時候不管（那是欄位自己的復原）
  document.addEventListener('keydown', (e) => {
    if (!S || T().view() !== 'page' || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase(), a = document.activeElement;
    if (k !== 'z' && k !== 'y') return;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return;
    e.preventDefault();
    step(k === 'y' || e.shiftKey ? 1 : -1);
  });
  // 區塊清單開著：按到清單外面、按 Esc，收起來
  document.addEventListener('pointerdown', (e) => { if (pop && !(e.target.closest && e.target.closest('.pgpop'))) closePop(); }, true);
  document.addEventListener('keydown', (e) => { if (pop && e.key === 'Escape') { e.preventDefault(); closePop(); } });
  addEventListener('scroll', (e) => { if (pop && !$('.pgpop--sheet') && !(e.target && e.target.classList && e.target.classList.contains('pgpop'))) closePop(); }, true);   // 清單自己可以捲；別的地方一捲就收起來（位置對不上了）
  document.addEventListener('seg:change', (e) => {
    const { name, value } = e.detail;
    if (name === 'pg-device') {
      // 電腦／手機：畫布換寬度（有過渡）。兩種預覽的內容差很多：這一次過渡在 <html> 掛上 pg-switch，
      // 畫布舊的先淡出、新的再淡入（studio-page.css 的 pg-stage）
      closePop();
      device = value;
      const root = document.documentElement, mine = ++switching;
      root.classList.add('pg-switch');
      T().morph(layout).then(() => { if (mine === switching) root.classList.remove('pg-switch'); });
      return;
    }
    if (!S || !name || !name.startsWith('pg-')) return;
    if (S.locked) return;
    // 欄數、欄寬：切換鈕上記著是哪一列（第一層的每一組、第二層的「這一列」都有）
    if (name === 'pg-cols' || name === 'pg-ratio') {
      const rowId = e.target.dataset.row, cols = name === 'pg-cols' ? COLN[value] : value.split(',').map(Number);
      if (!rowId) return;
      try { reshape(K.setCols(page, rowId, cols), { row: rowId }); } catch (err) { T().toast(err.message); }
      return;
    }
    const b = sel ? K.blockById(page, sel) : null;
    if (!b) return;
    if (name === 'pg-space') { b.size = value; changed({ morph: true }); }
    else if (name === 'pg-order') { if (value === 'old') b.order = 'old'; else delete b.order; changed({ morph: true }); }
  });
  // 視窗換了寬度：色票上的圈照新的位置就位
  addEventListener('resize', () => { placeRings(document, false); if (S && $('#pg-insp') && narrow() && !grabbing) setSheet(detent, { now: true }); });
  // 切到別的分頁、關掉視窗：把還沒存的草稿送完
  document.addEventListener('visibilitychange', () => { if (document.hidden && S && T().view() === 'page' && dirty) save({ keepalive: true }); });

  window.StudioPage = { render, load, mount, leave };
})();
