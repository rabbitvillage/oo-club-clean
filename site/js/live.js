/*
 * 直播頁
 * ------------------------------------------------------------
 * 網址：live.html（直播的清單頁，側欄的「直播」連到這裡）、live.html?id=直播代號（看某一場）
 * 看某一場時，版面和影片的播放頁（watch.js）是同一套：上面是播放區，下面是小字、大標題、一行資訊、主按鈕；樣式也用 watch.css。
 *   - 這一場的資料來自片庫清單裡的 SITE.streams（正在播的直播；一個帳號一個直播）。清單裡沒有這個代號：直播已經結束或還沒開始。
 *   - 訪客：播放區顯示「會員專屬」與一顆「登入或註冊後觀看」，按了才開視窗（不會自己跳出來，業主版-FR-023）。會員：看到播放器。
 *   - 播放器和影片是同一個（Video.js 10）；真正播的是瀏覽器內建的 <video>，來源是直播的播放清單（HLS）。
 *     瀏覽器內建能播這種格式就用內建的；不能播、或內建播到出錯，就改用開源的 hls.js（見下面「怎麼播」）。
 *     兩種都不行的瀏覽器會看到一段說明，不會是一片黑。
 *   - 進來不會自己開始播，按了才播（和影片一樣，也不會平白用掉觀看分鐘數）。
 *   - 直播沒有片長：沒有進度條、沒有「已看過」、不記觀看進度。暫停之後再按播放，回到最新的畫面。
 *   - 開始播之後進入劇院模式（選單收起、播放區放大），做法和影片的播放頁相同。
 *   - 同時還有別的直播在播：最下面多一排「其他正在播的直播」。
 *   - 標題右邊是資訊區：「主播」（頭像、暱稱、加入的年月、自我介紹）與「這場直播」（節目介紹、幾點開播、觀看與聊天室的人數）。
 *   - 右側是聊天室；聊天室的新訊息同時會像彈幕一樣飛過畫面，開關在聊天室標題的右邊（FR-035，見下面「資訊區」「彈幕」兩段）。
 *   - 打賞（業主版-FR-017）：主播是網站的創作者時，聊天室的輸入框旁邊多一顆「打賞」，打開付款視窗（site/js/pay.js）。
 *     業主確認收款之後，聊天室多一則醒目的打賞訊息（後台送進聊天室的，role 是 tip），同時飛過彈幕。
 *   - 社群互動（業主版-FR-018，面板與 GIF 的畫法在 site/js/social.js）：
 *     每一則訊息：滑鼠移上去（手機是點一下）右上角出現一小排「😊 反應、↩ 回覆」（管理員多一個刪除）；
 *     反應加在訊息下面（Discord 的做法，點別人的那一顆就是跟著按，一則最多三種）；回覆的那一則上面多一行引用（Twitch、Discord），點引用捲到原本那一則。
 *     輸入框旁邊：表情（插進輸入框）、GIF（選了直接送出，Telegram 的做法）、飄 emoji（YouTube 直播：選一個，播放區右下角往上飄，大家都看得到）。
 *     哪幾樣開著由業主在管理端「社群」決定，聊天室剛連上時說（hello 的 you.fx）。
 *   - 版面（業主版-FR-023）：
 *     主播是網站的創作者時，「主播」那一塊是和播放頁同一條創作者列（點了到創作者頁、可以追蹤、訂閱那一顆）；不是創作者時照舊是文字。
 *     聊天室的輸入列只留「＋」、輸入框、表情、送出；打賞、GIF、飄表情收在「＋」的小選單裡。
 *     手機：播放器留在最上面，下面一列精簡的節目資料（點了展開主播與節目資料），再下面就是聊天室，佔滿剩下的高度。
 */
(function () {
  const { SITE, ICON, Shell } = window;
  const { esc, Member } = Shell;
  const root = document.documentElement;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];
  const app = $('#app');
  const id = new URLSearchParams(location.search).get('id') || '';
  const s = SITE.streams.find((x) => x.id === id);
  const nameOf = (x) => x.title || (x.host ? x.host + ' 的直播' : '直播');   // 節目名稱；沒填就用「某某 的直播」（和首頁相同）
  const watching = (x) => (x.viewers != null ? `${Number(x.viewers)} 人正在觀看` : '');
  // 側欄亮的是「直播」（有直播在播時才有這一項）
  const markNav = () => { const a = $('#side [data-nav="live"]'); if (a) { a.classList.add('is-on'); Shell.placeInk(); } };

  // 一場直播的卡片（清單頁，以及直播頁最下面的「其他正在播的直播」）：圖、節目名稱、主播與人數
  const card = (x) => `<a class="card" href="live.html?id=${encodeURIComponent(x.id)}">
      <div class="thumb">${x.poster ? `<img src="${esc(x.poster)}" alt="" loading="lazy" decoding="async">` : ''}</div>
      <h3 class="card__title">${esc(nameOf(x))}</h3>
      <p class="card__meta">${esc([x.host, watching(x)].filter(Boolean).join(' · '))}</p>
    </a>`;
  // 圖拿不到（Cloudflare 還沒有這一場的畫面）：拿掉，不顯示破圖
  const dropBroken = (sel) => $$(sel).forEach((im) => im.addEventListener('error', () => im.remove(), { once: true }));

  /* ---------- 網址沒有指定哪一場：直播的清單頁 ----------
     側欄的「直播」連到這裡，永遠都進得來：有直播在播就列出來讓人選，沒有就寫明現在沒有。 */
  if (!id) {
    const list = SITE.streams;
    document.title = SITE.labels.live + '｜' + SITE.name;
    app.innerHTML = `
      <section class="sec lives" id="lives">
        <div class="sec__head"><h2>${esc(SITE.labels.live)}</h2>${list.length ? `<span class="sec__note">${list.length} 場正在播</span>` : ''}</div>
        ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : '<p class="empty">目前沒有直播在播。開播之後，重新整理這一頁就會出現。</p>'}
      </section>`;
    dropBroken('#lives .thumb img');
    markNav();
    document.addEventListener('member:change', markNav);   // 登入、登出時側欄會重畫，再標一次
    return;
  }

  /* ---------- 這一場不在「正在播」的清單裡 ---------- */
  if (!s) {
    document.title = '直播已經結束｜' + SITE.name;
    app.innerHTML = `
      <section class="lost">
        <h1>這場直播目前沒有在播</h1>
        <p>它可能已經結束，或是還沒開始。</p>
        <a class="btn btn--primary" href="index.html">回首頁</a>
      </section>`;
    markNav();
    document.addEventListener('member:change', markNav);
    return;
  }

  const name = nameOf(s);
  const others = SITE.streams.filter((x) => x.id !== s.id);
  const chatOn = SITE.auth || typeof window.OO_CHAT_SOCKET === 'function';   // 有後台的網站才有聊天室（下面「聊天室」那一段）

  /* ---------- 創作者列（業主版-FR-023；播放頁 watch.js 有同一段，改的時候兩邊一起看） ----------
     主播是網站的創作者時才有。左邊：頭像（有圖用圖，沒有用名稱第一個字）與名稱，點了到創作者頁。
     右邊兩顆等後台的資料到了才放（cinfo：null 還沒到、false 讀不到）：追蹤／追蹤中；
     訂閱那一顆：我有他的方案 →「方案名 · 到 日期」（門檻費寫永久）；沒有 → SITE.joinOf（業主版-FR-026，規格第 7.2 節「同一條規則」：
     有任何方案在賣訂閱「訂閱」、只有門檻費「加入」、都沒有不顯示；只看片庫清單的 plans[].sale），都連到創作者頁的方案；
     把「方案」區塊從頁面拿掉了（版面的 noPlans）：不顯示。主播本人看自己的直播：兩顆都不顯示。 */
  const maker = s.creator ? SITE.creatorById(s.creator) : null;
  const mineNow = () => !!(maker && Member.get() && SITE.club && SITE.club.creator && SITE.club.creator.id === maker.id);
  let cinfo = null, cseq = 0;
  const ymd = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  function subText() {
    if (cinfo && cinfo.page && cinfo.page.noPlans) return '';
    const now = cinfo && cinfo.me && cinfo.me.holding && cinfo.me.holding.now;
    return now ? `${now.name} · ${now.life ? '永久' : '到 ' + ymd(now.end)}` : SITE.joinOf(maker.id) || '';
  }
  function cbarActs() {
    if (!maker || cinfo === null || mineNow() || (cinfo && cinfo.me && cinfo.me.mine)) return '';
    const on = !!(cinfo && cinfo.me && cinfo.me.following), sub = subText();
    return `<button class="btn btn--quiet cbar__follow${on ? ' is-on' : ''}" type="button" id="cbar-follow" aria-pressed="${on}">${on ? ICON('check') + '追蹤中' : '追蹤'}</button>`
      + (sub ? `<a class="btn btn--quiet cbar__sub" id="cbar-sub" href="creator.html?id=${encodeURIComponent(maker.id)}#plans">${esc(sub)}</a>` : '');
  }
  function cbarHtml(meta) {
    const face = maker.avatar ? `<img src="${esc(maker.avatar)}" alt="">` : esc([...(maker.name || '?')][0] || '?');
    return `<div class="cbar" id="cbar">
          <a class="cbar__who" id="cbar-who" href="creator.html?id=${encodeURIComponent(maker.id)}"><span class="cbar__face${maker.avatar ? ' has-pic' : ''}" aria-hidden="true">${face}</span><span class="cbar__text"><span class="cbar__name">${esc(maker.name)}</span>${meta ? `<span class="cbar__meta">${esc(meta)}</span>` : ''}</span></a>
          <div class="cbar__acts" id="cbar-acts">${cbarActs()}</div>
        </div>`;
  }

  /* ---------- 資訊區：標題右邊的兩塊，「主播」與「這場直播」（FR-035）----------
     和影片播放頁右邊的「標籤」同一種寫法：一行小字的標題，下面是內容；沒有外框與底色。
     內容來自片庫清單裡這一場的資料：host 暱稱、joined 加入的年月、bio 自我介紹、about 節目介紹、since 幾點開播、viewers 觀看人數。
     兩段介紹在管理端「會員 → 直播設定」填，沒填的就不顯示；聊天室的人數由聊天室的連線告訴這一頁（見 setPeople）。
     開播時間是「網站第一次發現這一場在播」的時間，可能比實際晚一點（backend/streams.js）。 */
  const joinedText = (ym) => { const m = /^(\d{4})-(\d{2})$/.exec(ym || ''); return m ? `${m[1]} 年 ${Number(m[2])} 月加入` : ''; };
  const sinceAt = s.since ? Date.parse(s.since) : NaN;
  const two = (n) => String(n).padStart(2, '0');
  // 「17:48，已經播了 12 分鐘」。不是今天開播的，前面加上月日
  function sinceText() {
    if (!(sinceAt > 0)) return '';
    const d = new Date(sinceAt), now = new Date();
    const clock = (d.toDateString() === now.toDateString() ? '' : `${d.getMonth() + 1} 月 ${d.getDate()} 日 `) + `${two(d.getHours())}:${two(d.getMinutes())}`;
    const mins = Math.max(0, Math.floor((now - d) / 60000));
    const ran = mins < 1 ? '剛開播' : mins < 60 ? `已經播了 ${mins} 分鐘` : `已經播了 ${Math.floor(mins / 60)} 小時${mins % 60 ? ` ${mins % 60} 分鐘` : ''}`;
    return `${clock}，${ran}`;
  }
  function infoHtml() {
    const host = s.host ? `<section class="info__sec" id="info-host">
        <h2 class="info__label">主播</h2>
        ${maker ? cbarHtml(joinedText(s.joined)) : `<div class="host">
          <span class="host__avatar" aria-hidden="true">${esc(String(s.host).slice(0, 1))}</span>
          <div><div class="host__name">${esc(s.host)}<small>主播</small></div>${joinedText(s.joined) ? `<div class="host__meta">${joinedText(s.joined)}</div>` : ''}</div>
        </div>`}
        ${s.bio ? `<p class="info__text">${esc(s.bio)}</p>` : ''}
      </section>` : '';
    const facts = [
      sinceText() ? `<dt>開播</dt><dd id="info-since">${sinceText()}</dd>` : '',
      s.viewers != null ? `<dt>觀看</dt><dd>${Number(s.viewers)} 人</dd>` : '',
      chatOn ? '<dt id="info-people-label" hidden>聊天室</dt><dd id="info-people" hidden></dd>' : '',
    ].join('');
    const show = s.about || facts ? `<section class="info__sec" id="info-show">
        <h2 class="info__label">這場直播</h2>
        ${s.about ? `<p class="info__text">${esc(s.about)}</p>` : ''}
        ${facts ? `<dl class="facts">${facts}</dl>` : ''}
      </section>` : '';
    return host || show ? `<div class="info" id="info">${host}${show}</div>` : '';
  }

  document.title = name + '｜' + SITE.name;
  app.innerHTML = `
    <section class="watch">
      <div class="stage" id="stage">${s.poster ? `<img class="stage__cover is-fill" src="${esc(s.poster)}" alt="">` : ''}</div>
      <button class="lbrief" id="live-brief" type="button" aria-expanded="false" aria-controls="live-about"><i class="live-dot"></i><span class="lbrief__name">${esc(name)}</span>${watching(s) ? `<span class="lbrief__n">${watching(s)}</span>` : ''}${ICON('chevD')}</button>
      <div class="w-fold lfold" id="live-about"><div class="w-fold__in">
      <div class="about about--live">
        <div class="about__main">
          <p class="about__kicker about__kicker--live"><i class="live-dot"></i>直播中${s.host ? ' · ' + esc(s.host) : ''}</p>
          <h1 class="about__title">${esc(name)}</h1>
          ${watching(s) ? `<p class="about__facts">${watching(s)}</p>` : ''}
          <div class="about__actions" data-member>
            <button class="btn btn--primary resume" id="main-play" type="button" data-state="play" aria-label="觀看直播">
              <span class="resume__l" data-for="play">${ICON('play')}<span>觀看直播</span></span>
              <span class="resume__l" data-for="pause" aria-hidden="true">${ICON('pause')}暫停</span>
            </button>
          </div>
        </div>
        ${infoHtml()}
      </div>
      </div></div>
    </section>
    <aside class="chat panel" id="chat" aria-label="聊天室" hidden>
      <div class="chat__head"><h2>聊天室</h2>
        <button class="chat__dm" id="dm-toggle" type="button" role="switch" aria-checked="false" data-member>彈幕<span class="switch" aria-hidden="true"></span></button>
      </div>
      <div class="chat__list" id="chat-list" role="log" aria-live="polite" aria-label="聊天訊息"></div>
      <p class="chat__note" id="chat-note" role="status" hidden></p>
      <div class="chat__form" id="chat-form"></div>
    </aside>
    ${others.length ? `<section class="sec eps" id="others">
      <div class="sec__head"><h2>其他正在播的直播</h2><div class="sec__nav" id="others-nav" hidden><button class="icon-btn" type="button" aria-label="往前看">${ICON('chevL')}</button><button class="icon-btn" type="button" aria-label="往後看">${ICON('chevR')}</button></div></div>
      <div class="shelf">${others.map(card).join('')}</div>
    </section>` : ''}`;

  const stage = $('#stage'), mainBtn = $('#main-play');
  // 底圖：讀到了才淡入；拿不到（Cloudflare 還沒有這一場的畫面）就拿掉，播放區是黑的。其他直播的卡片同理，不顯示破圖
  const cover = $('.stage__cover', stage);
  if (cover) {
    const show = () => cover.classList.add('is-ready');
    if (cover.complete && cover.naturalWidth) show();
    else { cover.addEventListener('load', show, { once: true }); cover.addEventListener('error', () => cover.remove(), { once: true }); }
  }
  dropBroken('#others .thumb img');

  // 資訊區：「已經播了幾分鐘」每半分鐘更新一次
  const sinceEl = $('#info-since');
  if (sinceEl) setInterval(() => { sinceEl.textContent = sinceText(); }, 30000);
  // 資訊區：聊天室裡現在有幾個人。聊天室連上、有人進出時會告訴這一頁；還不知道（或連不上）就不顯示那一列
  function setPeople(n) {
    const label = $('#info-people-label'), value = $('#info-people');
    if (!label || !value) return;
    const known = Number.isInteger(n) && n >= 0;
    if (known) value.textContent = `${n} 人`;
    label.hidden = value.hidden = !known;
  }

  let video = null;        // 目前的 <video>（沒有播放器時是 null）
  let started = false;     // 這次進頁面之後，是否已經真的有畫面在播
  let pausedAt = 0;        // 什麼時候按了暫停（再按播放時，停得夠久就跳回最新的畫面）

  /* ---------- 怎麼播：兩種播法，為的是相容性（使用者 2026-11-17：「以相容性去做」）----------
     直播的格式是 HLS。
       native  瀏覽器內建：Safari、新的 Chrome 與 Edge。能用就先用它（2026-11-17 使用者用 Chrome 實際看到畫面）。
       hlsjs   開源的 hls.js 1.7.4（vendor/hlsjs/，用 tools/vendor-hlsjs.mjs 放進來的）：
               內建不能播的瀏覽器（例如 Firefox、舊版 Chrome）用它；內建播到出錯時，也會自動換成它再試一次。
               用到的時候才載入那個檔案（約 0.6 MB）。它需要瀏覽器有 MediaSource（iPhone 是 ManagedMediaSource）。
     兩種都不行：播放區寫明原因。
     不管哪一種，都是按了播放才開始抓影片的片段，不會平白用掉觀看分鐘數。 */
  const hasNative = () => !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  const hasMse = () => !!(window.MediaSource || window.ManagedMediaSource);
  const firstChoice = () => (hasNative() ? 'native' : hasMse() ? 'hlsjs' : '');
  let mode = firstChoice();   // 現在用哪一種；空的是都不行
  let hls = null;           // hls.js 的播放物件（用 hls.js、而且已經接好時才有）
  let hlsStarted = false;   // 已經叫 hls.js 開始抓片段了
  let wantPlay = false;     // 使用者已經按了播放，但 hls.js 還沒接好：接好之後自動開始
  let triedBoth = false;    // 內建出錯之後，已經換 hls.js 試過了
  let fixes = 0;            // hls.js 自己修復錯誤的次數（最多兩次，之後就當作播不了）
  let hlsLoading = null;
  const loadHls = () => (hlsLoading ||= new Promise((ok, bad) => {
    if (window.Hls) { ok(window.Hls); return; }
    const sc = document.createElement('script');
    sc.src = 'vendor/hlsjs/hls.min.js';
    sc.onload = () => (window.Hls ? ok(window.Hls) : bad(new Error('hls.js 沒有載入成功')));
    sc.onerror = () => bad(new Error('hls.js 沒有載入成功'));
    document.head.append(sc);
  }).catch((err) => { hlsLoading = null; throw err; }));

  // 把 hls.js 接到播放器的 <video> 上。先只讀播放清單，不抓片段（autoStartLoad: false）；按了播放才開始
  async function attach() {
    const el = video;
    let Hls;
    try { Hls = await loadHls(); } catch (err) { if (video === el) fail(); return; }
    if (video !== el || !el.isConnected) return;      // 等它載入的時候，播放區已經換成別的了
    if (!Hls.isSupported()) { mode = ''; renderStage(); return; }
    const h = hls = new Hls({ autoStartLoad: false });
    h.on(Hls.Events.ERROR, (name, data) => {
      if (hls !== h || !data || !data.fatal) return;  // 不嚴重的錯誤 hls.js 會自己重試
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && fixes < 2) { fixes += 1; h.recoverMediaError(); return; }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && started && fixes < 2) { fixes += 1; h.startLoad(); return; }
      fail();
    });
    h.on(Hls.Events.MEDIA_ATTACHED, () => { if (hls === h && wantPlay) { wantPlay = false; play(); } });
    h.loadSource(s.src);
    h.attachMedia(el);
  }
  const dropHls = () => { if (hls) { const h = hls; hls = null; try { h.destroy(); } catch (err) { /* 已經收掉了 */ } } hlsStarted = false; };

  /* ---------- 劇院模式：真的開始播之後，選單收起、播放區放大（和 watch.js 相同的做法，樣式在 watch.css） ---------- */
  let theater = false, sideWas = false;
  function applyTheater(on) {
    if (on === theater) return;
    theater = on;
    root.classList.toggle('is-theater', on);
    if (on) {
      const w = video && video.videoWidth, h = video && video.videoHeight;
      stage.style.setProperty('--ar', w && h ? (w / h).toFixed(4) : '1.7778');
      sideWas = !root.classList.contains('side-off');
      if (sideWas) Shell.setSide(false, false);
    } else {
      if (sideWas && root.classList.contains('side-off')) Shell.setSide(true, false);
      sideWas = false;
    }
  }
  const setTheater = (on) => { if (on !== theater) Shell.morph(() => applyTheater(on), { flat: true, flag: 'vt-shift' }); };

  /* ---------- 彈幕：聊天室的新訊息同時從畫面右邊飛到左邊（FR-035）----------
     - 字放在播放器裡面的一層（.danmaku），只用畫面上面三分之二，下面留給播放器的按鈕；不擋滑鼠。
       這一層是 <video-skin> 的子元素：播放器進全螢幕時，進去的是它裡面的容器，放在這裡全螢幕才看得到。
       子母畫面（把影片縮成小視窗）裡沒有彈幕，那個小視窗只放得了影片本身。
     - 只飛「新來的」訊息：剛連上時拿到的舊訊息只在聊天室裡。畫面真的在播之後才飛（封面還在的時候不飛）。
     - 一則一條跑道，由上往下找空的；同一條跑道要等前一則的尾巴進場之後才放下一則。
       全部都滿、而且要等超過一秒半：這一則不飛（聊天室裡照樣看得到），畫面才不會被字蓋滿。
     - 位置用「畫面寬度」當單位（cqi），所以播到一半放大、進全螢幕，字會跟著走，不會停在半路。
     - 開關在聊天室標題的右邊，記在這個瀏覽器裡（oo.danmaku）。系統設定了「減少動態效果」的人，預設是關的。 */
  const DM_KEY = 'oo.danmaku';
  const dmSaved = (() => { try { return localStorage.getItem(DM_KEY); } catch (err) { return null; } })();
  let dmOn = dmSaved ? dmSaved === '1' : !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dmLayer = null;      // 目前播放器裡的那一層（沒有播放器時是 null）
  const dmLanes = [];      // 每一條跑道「什麼時候可以放下一則」的時間
  function syncDm() {
    const btn = $('#dm-toggle');
    if (btn) { btn.setAttribute('aria-checked', String(dmOn)); btn.setAttribute('aria-label', dmOn ? '彈幕：開著' : '彈幕：關著'); }
    if (dmLayer) dmLayer.classList.toggle('is-off', !dmOn);
  }
  function setDm(on) {
    dmOn = !!on;
    try { localStorage.setItem(DM_KEY, dmOn ? '1' : '0'); } catch (err) { /* 不能存就只在這一頁有效 */ }
    syncDm();   // 關掉時整層淡出（樣式裡的過渡），飛到一半的字跟著不見；之後的新訊息不再放上去
  }
  function fly(m) {
    const layer = dmLayer;
    if (!layer || !dmOn || !started || document.hidden || layer.childElementCount >= 40) return;
    if (!m.text && m.role !== 'tip') return;   // 只有 GIF 的那一則不飛（業主版-FR-018）
    const el = document.createElement('span');
    // 打賞（業主版-FR-017）：前面寫「打賞 金額」，接著是誰、說了什麼
    el.className = m.role === 'tip' ? 'dm dm--tip' : 'dm';
    el.innerHTML = m.role === 'tip' ? `<small>打賞 ${esc(m.amount || '')}</small>${esc(m.name)}${m.text ? '：' + esc(m.text) : ''}`
      : (ROLE[m.role] ? `<small>${ROLE[m.role]}</small>` : '') + esc(m.text);
    layer.append(el);
    const W = layer.clientWidth, w = el.offsetWidth, h = el.offsetHeight + 6;
    if (!W || !w) { el.remove(); return; }
    const TOP = 10;   // 第一條跑道離畫面上緣留一點距離
    const count = Math.max(1, Math.floor((layer.clientHeight - TOP) / h));
    const now = performance.now(), speed = Math.min(260, Math.max(110, W / 9));   // 每秒走幾個像素：大約九秒橫越畫面
    let lane = 0;
    for (let i = 0; i < count; i++) { if ((dmLanes[i] || 0) <= now) { lane = i; break; } if ((dmLanes[i] || 0) < (dmLanes[lane] || 0)) lane = i; }
    const delay = Math.max(0, (dmLanes[lane] || 0) - now);
    if (delay > 1500) { el.remove(); return; }
    dmLanes[lane] = now + delay + ((w + 32) / speed) * 1000;
    el.style.top = TOP + lane * h + 'px';
    const run = el.animate([{ transform: 'translateX(100cqi)' }, { transform: 'translateX(-100%)' }], { duration: ((W + w) / speed) * 1000, delay, easing: 'linear', fill: 'both' });
    run.onfinish = run.oncancel = () => el.remove();
  }

  // 播放區換成一段說明（會員專屬、不能播、已結束…）。封面留著當底
  function message(html) {
    applyTheater(false);
    dropHls();
    video = null; started = false;
    dmLayer = null; dmLanes.length = 0;
    stage.classList.remove('is-started');
    $$(':scope > :not(.stage__cover)', stage).forEach((el) => el.remove());
    if (html) stage.insertAdjacentHTML('beforeend', `<div class="stage__msg">${html}</div>`);
    syncMain();
  }
  const canPlay = () => !!mode;

  /* ---------- 播放區：依「是不是會員、這個瀏覽器能不能播」放上對應的那一層 ---------- */
  function renderStage() {
    wantPlay = false; fixes = 0;
    if (!Member.get()) { message('<strong>會員專屬</strong><span>登入或註冊之後就能觀看這場直播。</span><button class="btn btn--primary" type="button" id="gate">登入或註冊後觀看</button>'); return; }
    if (!s.src) { message('<strong>這場直播目前無法播放</strong><span>請重新整理頁面再試一次。</span>'); return; }
    if (!canPlay()) { message('<strong>這個瀏覽器不能播放直播</strong><span>請改用新版的 Safari、Chrome、Edge 或 Firefox。</span>'); return; }
    message('');
    // 內建：播放清單直接交給 <video>；preload="none"，按下播放才開始連到直播。
    // hls.js：<video> 先不給來源，由 attach() 把 hls.js 接上去。data-via 記著這次用的是哪一種
    stage.insertAdjacentHTML('beforeend', `<div class="stage__player"><media-i18n lang="zh-TW"><video-player><video-skin><video ${mode === 'native' ? `src="${esc(s.src)}" preload="none" ` : ''}data-via="${mode}" playsinline></video><div class="danmaku" aria-hidden="true"></div></video-skin></video-player></media-i18n></div>`);
    video = $('.stage__player video', stage);
    dmLayer = $('.danmaku', stage);
    syncDm();
    if (mode === 'hlsjs') attach();
    window.OO_SKIN.dress($('video-skin', stage), { live: true });
    ['play', 'playing', 'pause', 'timeupdate', 'ended'].forEach((t) => video.addEventListener(t, onMedia));
    video.addEventListener('error', fail);
    if (window.OO_STATS) window.OO_STATS.media(video, s.id);   // 流量統計（母版-FR-006）：開始看直播、看了多久
    // 播放器的程式如果沒有載入成功（很舊的瀏覽器），改用瀏覽器內建的控制列，至少還能播
    const el = video;
    setTimeout(() => { if (!customElements.get('video-skin') && el.isConnected) el.controls = true; }, 4000);
    syncMain();
  }

  // 播不了（直播剛好結束、來源讀不到）：換成一段看得懂的說明，可以再試一次
  function fail() {
    if (!video) return;
    // 內建的播法出錯：這個瀏覽器用得了 hls.js、而且還沒試過，就換成它接著播（使用者不用再按一次）
    if (mode === 'native' && !triedBoth && hasMse()) {
      triedBoth = true; mode = 'hlsjs';
      video = null;   // 舊的那個 <video> 不再理會：它出錯時可能連續通知好幾次，不能讓後面那幾次把剛換上的 hls.js 又判成播不了
      Shell.morph(() => renderStage(), { flat: true }).then(() => { if (video) { if (hls) play(); else wantPlay = true; } });
      return;
    }
    wantPlay = false;
    video = null;     // 同上：接下來要換成說明，這個 <video> 之後的通知都不理會
    Shell.morph(() => message('<strong>這場直播目前無法播放</strong><span>可能是直播剛好結束了，或是暫時連不上。</span><button class="btn btn--quiet" type="button" id="retry">再試一次</button>'), { flat: true });
  }

  function onMedia(e) {
    if (e.target !== video) return;
    // 真的有畫面在動了，才把封面收掉、進入劇院模式
    if ((e.type === 'playing' || e.type === 'timeupdate') && !started && !video.paused) { started = true; stage.classList.add('is-started'); setTheater(true); }
    if (e.type === 'play' && mode === 'hlsjs') {
      if (hls) { if (!hlsStarted) { hlsStarted = true; hls.startLoad(-1); } }   // -1：從最新的畫面開始
      else wantPlay = true;                                                    // 按的是播放器自己的播放鍵，而 hls.js 還沒接好
    }
    if (e.type === 'pause') pausedAt = Date.now();
    if (e.type === 'ended') {   // 主播停止推流：直播結束
      Shell.morph(() => message('<strong>直播已經結束</strong><span>謝謝收看。</span><a class="btn btn--quiet" href="index.html">回首頁</a>'), { flat: true });
      return;
    }
    syncMain();
  }

  // 主按鈕：觀看直播 ↔ 暫停
  function syncMain() {
    if (!mainBtn) return;
    const playing = !!video && !video.paused && !video.ended;
    mainBtn.dataset.state = playing ? 'pause' : 'play';
    mainBtn.setAttribute('aria-label', playing ? '暫停' : '觀看直播');
  }

  function play() {
    if (!video) return;
    // 暫停超過 10 秒再回來：跳到最新的畫面（直播看的是現在，不是剛才停下來的地方）
    if (started && pausedAt && Date.now() - pausedAt > 10000) {
      try {
        const r = video.seekable;
        const edge = hls && hls.liveSyncPosition != null ? hls.liveSyncPosition : (r && r.length ? r.end(r.length - 1) : null);
        if (edge != null) video.currentTime = edge;
      } catch (err) { /* 這一刻還不能跳，就照原本的位置播 */ }
    }
    if (mode === 'hlsjs' && !hls) wantPlay = true;   // hls.js 還沒接好：接好之後自動開始
    if (stage.getBoundingClientRect().bottom < 120) scrollTo({ top: 0 });   // 播放區不在畫面上時（往下捲過頭了），先捲回來
    const p = video.play();
    if (p && p.catch) p.catch(() => { /* 播不了的原因由 error 事件處理 */ });
  }

  /* ---------- 鍵盤：空白鍵播放／暫停（整頁都有效，和影片的播放頁相同；直播沒有前進後退） ---------- */
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (!(e.key === ' ' || e.code === 'Space') || !video || !Member.get() || $('#auth-modal')) return;
    const path = e.composedPath().filter((x) => x.matches);
    if (path.some((x) => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName) || x.isContentEditable)) return;
    if (path.some((x) => x.matches('button, a[href], summary, [role="button"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) mainBtn.click();
  }, true);

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    const gate = e.target.closest('#gate');
    if (gate) { Shell.openAuth('register', 'watch', gate); return; }
    const fo = e.target.closest('#cbar-follow');
    if (fo) { toggleFollow(fo); return; }
    // 手機那一列精簡的節目資料：點了展開、收起主播與節目資料（高度慢慢變，watch.css 的 .w-fold）
    const br = e.target.closest('#live-brief');
    if (br) { const on = br.getAttribute('aria-expanded') !== 'true'; br.setAttribute('aria-expanded', String(on)); $('#live-about').classList.toggle('is-open', on); return; }
    // 「再試一次」是從頭來過：先用內建的播法，不行再換 hls.js
    const again = () => { mode = firstChoice(); triedBoth = false; renderStage(); };
    if (e.target.closest('#retry')) { Shell.morph(again, { flat: true }); return; }
    if (!e.target.closest('#main-play')) return;
    // 播不了之後按主按鈕：把播放器裝回去並直接播
    if (!video && Member.get() && s.src && firstChoice()) { Shell.morph(again, { flat: true }).then(play); return; }
    if (video) { if (video.paused || video.ended) play(); else video.pause(); }
  });

  /* ---------- 創作者列：向後台要「我有沒有追蹤、有沒有他的方案」，到了把右邊兩顆放上去（有過渡；和 watch.js 同一段） ---------- */
  // 小地方換畫面：播放區不參加這一次過渡（html.w-ui，樣式在 watch.css），正在播的直播不會新舊兩格疊在一起
  let uiN = 0;
  function ui(change) {
    uiN += 1;
    root.classList.add('w-ui');
    const done = () => { uiN -= 1; if (!uiN) root.classList.remove('w-ui'); };
    return Shell.morph(change, { flat: true }).then(done, done);
  }
  let arriving = Promise.resolve();
  addEventListener('pagereveal', (e) => { if (e.viewTransition) arriving = e.viewTransition.finished.catch(() => {}); });
  let actsWas = maker ? cbarActs() : '';
  const drawActs = () => { const box = $('#cbar-acts'); actsWas = cbarActs(); if (box) box.innerHTML = actsWas; };
  async function loadMaker() {
    if (!maker) return;
    const mine = ++cseq;
    let next = false;
    if (SITE.auth) { try { next = await Shell.api('GET', '/api/creators/' + encodeURIComponent(maker.id)); } catch (err) { next = false; } }
    if (mine !== cseq) return;
    cinfo = next;
    await arriving;
    if (mine === cseq && cbarActs() !== actsWas) ui(drawActs);
  }
  // 訪客按了「追蹤」：登入之後 shell.js 會替他再按一次（直播頁登入之後會重新載入，所以記在 sessionStorage）。
  // 那一下一律是「追蹤」，不是切換（本來就追蹤著的人不會被取消掉）
  const WANT = 'oo.follow.want';
  const wantSet = () => { try { sessionStorage.setItem(WANT, JSON.stringify({ id: maker.id, t: Date.now() })); } catch (err) { /* 不能寫就照一般的切換 */ } };
  const wantTake = () => { try { const w = JSON.parse(sessionStorage.getItem(WANT)); sessionStorage.removeItem(WANT); return !!(w && w.id === maker.id && Date.now() - w.t < 120000); } catch (err) { return false; } };
  async function toggleFollow(btn) {
    if (!maker) return;
    if (!Member.get()) { wantSet(); Shell.openAuth('register', null, btn); return; }
    if (btn.dataset.busy) return;
    const on = wantTake() || !(cinfo && cinfo.me && cinfo.me.following);
    btn.dataset.busy = '1';
    try {
      await Shell.api(on ? 'PUT' : 'DELETE', `/api/fan/creators/${encodeURIComponent(maker.id)}/follow`);
      cseq += 1;
      cinfo = Object.assign({}, cinfo || {}, { me: Object.assign({}, cinfo && cinfo.me, { following: on }) });
      await ui(drawActs);
      Shell.toast(on ? '已追蹤' : '已取消追蹤');
      loadMaker();
    } catch (err) { delete btn.dataset.busy; Shell.toast(err.message); }
  }

  /* ---------- 其他正在播的直播：滑鼠裝置多兩顆「往前看／往後看」（比照首頁的直式短片，樣式在 home.css；和 watch.js 同一段） ---------- */
  (function () {
    const shelf = $('#others .shelf'), nav = $('#others-nav');
    if (!shelf || !nav) return;
    const prev = nav.firstElementChild, next = nav.lastElementChild;
    const update = () => { const max = shelf.scrollWidth - shelf.clientWidth; nav.hidden = max <= 4; prev.disabled = shelf.scrollLeft <= 4; next.disabled = shelf.scrollLeft >= max - 4; };
    const step = (dir) => shelf.scrollBy({ left: dir * Math.max(200, shelf.clientWidth * 0.8), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    shelf.addEventListener('scroll', () => requestAnimationFrame(update), { passive: true });
    new ResizeObserver(update).observe(shelf);
    update();
  })();

  /* ---------- 手機（直的）：聊天室佔滿播放器與那一列資料下面剩下的高度（樣式在 watch.css 最後一段）----------
     量的是實際的大小：播放器（開始播之後會照影片的比例變高）、那一列資料、底部選單。算好寫在聊天室的 --chat-h；
     播放器很高（直式的直播）時聊天室至少留 280，整頁往下捲。 */
  const phone = matchMedia('(max-width: 900px) and (orientation: portrait)');
  function fitChat() {
    const box = $('#chat');
    if (!box || box.hidden) return;
    if (!phone.matches) { box.style.removeProperty('--chat-h'); return; }
    const brief = $('#live-brief'), dock = $('#dock');
    const top = stage.offsetHeight + (parseFloat(getComputedStyle(stage).marginTop) || 0) + (brief ? brief.offsetHeight : 0);
    const low = dock && Shell.shown(dock) ? innerHeight - dock.getBoundingClientRect().top + 8 : 12;
    box.style.setProperty('--chat-h', Math.max(280, Math.round(innerHeight - top - low)) + 'px');
  }

  /* ---------- 聊天室（右側的面板）----------
     一場直播一間。後台是 Cloudflare 的 Durable Objects（backend/chat-room.js），用 WebSocket 連著：/api/chat/直播代號。
     發言的人就是網站的會員（後台用登入狀態認，這裡不用另外報名字）；訪客看得到，但要登入才能發言。
     訊息的格式寫在 backend/chat-room.js 最上面。
     有後台的網站才有聊天室；沒有後台的示範資料沒有（檢查時可以先放好 window.OO_CHAT_SOCKET 當作假的連線）。 */
  const chatBox = $('#chat'), chatList = $('#chat-list'), chatForm = $('#chat-form'), chatNote = $('#chat-note');
  const ROLE = { host: '主播', admin: '管理員' };
  const WHY = { fast: '說得太快了，等兩秒再送。', long: '太長了，一則最多 200 個字。', empty: '', guest: '登入後才能發言。', gone: '這個帳號現在不能發言。',
    re: '要回覆的那一則已經不在了。', gif: '這張 GIF 不能用。' };
  let sock = null, you = null, tries = 0, pingTimer = 0, retryTimer = 0, sentText = '', leaving = false;
  /* 社群互動（業主版-FR-018） */
  const X = window.Social || null;
  const fxOn = (k) => !!(X && you && you.fx && you.fx[k]);
  const RX = new Map();      // 訊息代號 → { counts: [[表情, 人數]…], mine: [我按著的] }
  let replyTo = null;        // 正在回覆的那一則 { id, name, text }
  // 回覆的那一則的引用；那一則被刪掉了只寫「已經刪除」
  const reHtml = (re) => (!re ? '' : `<div class="msg__re" data-re="${Number(re.id)}">${ICON('reply')}<span>${re.gone ? '這則訊息已經刪除' : `<b>${esc(re.name || '')}</b> ${esc(re.text || '')}`}</span></div>`);
  const chipHtml = (id, e, n, mine) => `<button class="sx-chip${mine ? ' is-mine' : ''}" type="button" data-mrx="${id}" data-e="${esc(e)}" aria-pressed="${mine}" aria-label="${esc(e)}，${n} 人${mine ? '，你按了' : ''}"><span class="sx-chip__e">${e}</span><span class="sx-chip__n">${n}</span></button>`;
  const rxRow = (id) => { const rx = RX.get(id); return rx && fxOn('rx') ? rx.counts.map(([e, n]) => chipHtml(id, e, n, rx.mine.includes(e))).join('') : ''; };
  // 每一則右上角的那一小排：反應、回覆（能發言的人）、刪除（管理員）
  const actsHtml = (m) => {
    const id = Number(m.id), b = [];
    if (fxOn('rx') && you.post) b.push(`<button type="button" data-msg-rx="${id}" aria-label="對這一則按心情反應" title="反應">${ICON('smile')}</button>`);
    if (X && you && you.post) b.push(`<button type="button" data-msg-re="${id}" aria-label="回覆${esc(m.name)}" title="回覆">${ICON('reply')}</button>`);
    if (you && you.mod) b.push(`<button type="button" data-del-msg="${id}" aria-label="刪除${esc(m.name)}的這一則">${ICON('x')}</button>`);
    return b.length ? `<div class="msg__acts">${b.join('')}</div>` : '';
  };
  const note = (text) => { chatNote.textContent = text || ''; chatNote.hidden = !text; };
  const atBottom = () => chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 60;
  const toBottom = () => { chatList.scrollTop = chatList.scrollHeight; };
  // 打賞的那一則（業主版-FR-017）：有底色、名字旁邊寫「打賞 金額」；沒有留言就只寫金額
  // 社群互動（業主版-FR-018）：上面多一行回覆的引用、下面多 GIF 與反應；右上角是那一小排動作（管理員的刪除也在裡面）
  const rowHtml = (m, fresh) => `<div class="msg${m.role === 'tip' ? ' msg--tip' : ''}${fresh ? ' is-new' : ''}" data-mid="${Number(m.id)}">
      <span class="avatar">${esc(String(m.name || '?').slice(0, 1))}</span>
      <div>${reHtml(m.re)}<div class="msg__name">${esc(m.name)}${m.role === 'tip' ? `<small>打賞 ${esc(m.amount || '')}</small>` : ROLE[m.role] ? `<small>${ROLE[m.role]}</small>` : ''}</div>${m.text ? `<div class="msg__text">${esc(m.text)}</div>` : ''}${m.gif && X ? X.gifHtml(m.gif) : ''}<div class="msg__rx" data-rx-of="${Number(m.id)}">${rxRow(Number(m.id))}</div></div>
      ${actsHtml(m)}
    </div>`;
  const emptyHint = () => { if (!$('.msg', chatList)) chatList.innerHTML = '<p class="chat__empty">還沒有人說話。</p>'; };
  // 輸入的地方：能發言的人是「＋」、輸入框、表情、送出；訪客是一顆「登入後才能發言」（按了跳出登入視窗）。
  // 「＋」（業主版-FR-023）裡面是打賞（主播是網站的創作者、看的人不是主播本人，業主版-FR-017）、GIF、飄表情（業主開著的才有，業主版-FR-018）；
  // 一樣都沒有就沒有「＋」。按了從「＋」往上長出一張小選單，點外面或按 Esc 收起來
  const canTip = () => !!(s.creator && window.Pay && you && you.post && you.role !== 'host');
  function drawForm() {
    const can = !!(you && you.post);
    chatForm.classList.toggle('chat__form--guest', !can);
    const more = !can ? '' : (canTip() ? `<button class="nav__item" id="chat-tip" type="button" role="menuitem">${ICON('wallet')}打賞</button>` : '')
      + (fxOn('gif') ? `<button class="nav__item" id="chat-gif" type="button" role="menuitem" aria-label="送一張 GIF">${ICON('film')}GIF</button>` : '')
      + (fxOn('burst') ? `<button class="nav__item" id="chat-burst" type="button" role="menuitem" aria-label="飄一個表情">${ICON('heart')}飄表情</button>` : '');
    const plus = more ? `<button class="chat__plus" id="chat-plus" type="button" aria-label="更多" title="更多" aria-haspopup="true" aria-expanded="false" aria-controls="chat-more">${ICON('plus')}</button><div class="menu chat__more" id="chat-more" role="menu">${more}</div>` : '';
    const emo = can && X ? `<button class="chat__tool" id="chat-emo" type="button" aria-label="插入表情" title="表情">${ICON('smile')}</button>` : '';
    chatForm.innerHTML = can
      ? `${plus}<input id="chat-input" type="text" maxlength="200" placeholder="說點什麼…" aria-label="聊天訊息" autocomplete="off" enterkeyhint="send">${emo}<button class="chat__send" id="chat-send" type="button" aria-label="送出">${ICON('up')}</button>`
      : '<button class="btn btn--quiet" type="button" data-auth="login">登入後才能發言</button>';
    if (!can) setReply(null);
  }
  const setMore = (on) => { const m = $('#chat-more'), b = $('#chat-plus'); if (!m || !b) return; m.classList.toggle('is-open', !!on); b.setAttribute('aria-expanded', String(!!on)); };
  const moreOpen = () => { const m = $('#chat-more'); return !!m && m.classList.contains('is-open'); };
  /* ---------- 社群互動（業主版-FR-018）：回覆、反應、GIF、飄 emoji ---------- */
  // 輸入框上面那一條「回覆 某某：…」；按 × 不回覆了。出現時從下面滑上來，拿掉時淡掉
  function setReply(m) {
    replyTo = m ? { id: Number(m.id), name: m.name, text: m.text || (m.gif ? 'GIF' : '') } : null;
    let bar = $('#chat-reply');
    if (!replyTo) {
      if (bar && !bar.classList.contains('is-out')) { bar.classList.add('is-out'); setTimeout(() => { if (bar.isConnected && bar.classList.contains('is-out')) bar.remove(); }, 180); }
      return;
    }
    if (bar) bar.classList.remove('is-out');
    else { bar = document.createElement('div'); bar.id = 'chat-reply'; bar.className = 'chat__reply'; chatForm.before(bar); }
    bar.innerHTML = `${ICON('reply')}<span>回覆 <b>${esc(replyTo.name)}</b>：${esc(replyTo.text)}</span><button type="button" id="chat-reply-x" aria-label="不回覆了">${ICON('x')}</button>`;
  }
  const msgOf = (id) => {
    const el = $(`.msg[data-mid="${id}"]`, chatList);
    if (!el) return null;
    return { id, name: (($('.msg__name', el) || {}).firstChild || {}).textContent || '', text: ($('.msg__text', el) || {}).textContent || '', gif: !!$('.sx-gif', el) };
  };
  // 一則的反應換成新的：原本就有的那幾顆留著（只換數字，數字跳一下），新的淡進來，沒有了的淡掉
  function paintRx(id) {
    const box = $(`.msg__rx[data-rx-of="${id}"]`, chatList);
    if (!box) return;
    const stick = atBottom();
    const rx = RX.get(id) || { counts: [], mine: [] }, want = fxOn('rx') ? rx.counts : [];
    const keep = new Set(want.map(([e]) => e));
    $$('.sx-chip', box).forEach((c) => { if (!keep.has(c.dataset.e) && !c.classList.contains('is-out')) { c.classList.add('is-out'); setTimeout(() => c.remove(), 160); } });
    let prev = null;
    for (const [e, n] of want) {
      const mine = rx.mine.includes(e);
      let c = $$('.sx-chip', box).find((x) => x.dataset.e === e && !x.classList.contains('is-out'));
      if (!c) {
        const t = document.createElement('template');
        t.innerHTML = chipHtml(id, e, n, mine);
        c = t.content.firstElementChild;
        if (prev) prev.after(c); else box.prepend(c);
      } else {
        const num = $('.sx-chip__n', c);
        if (num.textContent !== String(n)) { num.textContent = String(n); c.classList.remove('is-bump'); void c.offsetWidth; c.classList.add('is-bump'); }
        c.classList.toggle('is-mine', mine);
        c.setAttribute('aria-pressed', String(mine));
        if (prev ? prev.nextElementSibling !== c : box.firstElementChild !== c) { if (prev) prev.after(c); else box.prepend(c); }
      }
      prev = c;
    }
    if (stick) toBottom();
  }
  // 按一個反應：自己的畫面先加上去，再告訴聊天室；聊天室合起來送回大家的數字（見 onChat 的 rx）
  function react(id, e, trigger) {
    if (!fxOn('rx')) return;
    if (!you || !you.post) { Shell.openAuth('login', null, trigger); return; }
    const rx = RX.get(id) || { counts: [], mine: [] };
    const on = !rx.mine.includes(e);
    if (on && rx.mine.length >= X.MAX) { Shell.toast(`同一則最多 ${X.MAX} 種反應，先拿掉一個`); return; }
    if (!sock || sock.readyState !== 1) { note('連線中斷，重新連線中…'); return; }
    X.applyRx(rx, e, on);
    RX.set(id, rx);
    paintRx(id);
    sock.send(JSON.stringify({ t: 'react', id, emoji: e, on }));
  }
  // 飄 emoji：自己的畫面馬上飄，再告訴聊天室（聊天室把大家的合起來送，不含自己的）
  function burstOut(e) {
    if (!fxOn('burst') || !sock || sock.readyState !== 1) return;
    X.burst(stage, e);
    sock.send(JSON.stringify({ t: 'burst', emoji: e }));
  }
  // 在輸入框游標的位置插一個表情（不超過 200 個字）
  function insertEmoji(e) {
    const box = $('#chat-input');
    if (!box) return;
    const a = box.selectionStart ?? box.value.length, b = box.selectionEnd ?? a;
    const next = box.value.slice(0, a) + e + box.value.slice(b);
    if ([...next].length > 200) return;
    box.value = next;
    box.setSelectionRange(a + e.length, a + e.length);
  }
  function onChat(data) {
    if (data === 'pong') return;
    let msg;
    try { msg = JSON.parse(data); } catch (err) { return; }
    if (msg.t === 'hello') {          // 剛連上（或重新連上）：整份換成後台給的最近訊息
      you = msg.you || null;
      // 反應（業主版-FR-018）：每一則的人數，加上我按著的
      RX.clear();
      const mine = msg.mine || {};
      for (const m of msg.list || []) if (m.rx && m.rx.length) RX.set(Number(m.id), { counts: m.rx, mine: mine[m.id] || [] });
      chatList.innerHTML = (msg.list || []).map((m) => rowHtml(m, false)).join('');
      if (replyTo && !$(`.msg[data-mid="${replyTo.id}"]`, chatList)) setReply(null);
      emptyHint();
      drawForm();
      toBottom();
      note('');
      setPeople(msg.n);
    } else if (msg.t === 'n') {       // 有人進來或離開：資訊區的人數跟著變
      setPeople(msg.n);
    } else if (msg.t === 'msg' && msg.m) {
      if ($(`.msg[data-mid="${Number(msg.m.id)}"]`, chatList)) return;
      if (msg.m.rx && msg.m.rx.length) RX.set(Number(msg.m.id), { counts: msg.m.rx, mine: [] });
      const stick = atBottom();
      const hint = $('.chat__empty', chatList);
      if (hint) hint.remove();
      chatList.insertAdjacentHTML('beforeend', rowHtml(msg.m, true));
      const rows = $$('.msg', chatList);
      if (rows.length > 200) rows.slice(0, rows.length - 200).forEach((el) => el.remove());
      if (stick) toBottom();          // 正在往上翻舊訊息的人，不會被新訊息拉回最下面
      if (sentText && msg.m.text === sentText.replace(/\s+/g, ' ').trim()) sentText = '';
      fly(msg.m);                     // 同一則也飛過畫面（彈幕開著、而且畫面在播的時候）
    } else if (msg.t === 'rx') {      // 反應變了（業主版-FR-018）：大家的數字；按的那個人多帶他自己按著的
      for (const x of msg.list || []) {
        const id = Number(x.id), cur = RX.get(id) || { counts: [], mine: [] };
        cur.counts = x.counts || [];
        if (x.mine) cur.mine = x.mine;
        RX.set(id, cur);
        paintRx(id);
      }
    } else if (msg.t === 'burst') {   // 大家飄的 emoji（不含自己的）：一個一個錯開飄，一種最多 8 個
      if (fxOn('burst')) for (const [e, n] of msg.list || []) for (let i = 0; i < Math.min(8, Number(n) || 0); i++) X.burst(stage, e, i * 140 + Math.random() * 80);
    } else if (msg.t === 'del') {
      const el = $(`.msg[data-mid="${Number(msg.id)}"]`, chatList);
      if (el) { el.classList.add('is-out'); setTimeout(() => { el.remove(); emptyHint(); }, 200); }
      // 回覆了這一則的引用：換成「已經刪除」；正在回覆它的，不回覆了
      $$(`.msg__re[data-re="${Number(msg.id)}"] span`, chatList).forEach((x) => { x.textContent = '這則訊息已經刪除'; });
      RX.delete(Number(msg.id));
      if (replyTo && replyTo.id === Number(msg.id)) setReply(null);
    } else if (msg.t === 'err') {      // 剛才那一則沒有送出：說明原因，把字放回輸入框
      // 反應被擋下（業主版-FR-018）：最多三種、按太快、那一則不在了。畫面上先加的那一個，聊天室會送正確的回來
      if (msg.why === 'max') { Shell.toast(`同一則最多 ${(X && X.MAX) || 3} 種反應，先拿掉一個`); return; }
      if (msg.why === 'missing' || (msg.why === 'fast' && msg.id !== undefined)) return;
      if (msg.why === 're') setReply(null);
      note(WHY[msg.why] || '');
      const box = $('#chat-input');
      if (box && sentText && !box.value) box.value = sentText;
      sentText = '';
      if (msg.why === 'guest' || msg.why === 'gone') { you = Object.assign({}, you, { post: false }); drawForm(); }
    }
  }
  function openChat() {
    clearTimeout(retryTimer);
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/chat/' + encodeURIComponent(s.id);
    let ws;
    try { ws = typeof window.OO_CHAT_SOCKET === 'function' ? window.OO_CHAT_SOCKET(url) : new WebSocket(url); } catch (err) { lost(); return; }
    sock = ws;
    ws.onopen = () => { if (sock !== ws) return; tries = 0; clearInterval(pingTimer); pingTimer = setInterval(() => { try { ws.send('ping'); } catch (err) { /* 斷了，等 onclose */ } }, 30000); };
    ws.onmessage = (e) => { if (sock === ws) onChat(e.data); };
    ws.onclose = () => { if (sock === ws) lost(); };
    ws.onerror = () => { /* 接著一定會有 onclose，在那裡處理 */ };
  }
  // 連線斷了：隔一下再連（1、2、4… 最多 15 秒）。連續五次都連不上（多半是直播已經結束，聊天室關了）就不再試
  function lost() {
    clearInterval(pingTimer);
    sock = null;
    if (leaving) return;
    tries += 1;
    if (tries > 5) { note('聊天室目前連不上。'); setPeople(null); return; }
    note(you ? '連線中斷，重新連線中…' : '');
    retryTimer = setTimeout(openChat, Math.min(15000, 1000 * 2 ** (tries - 1)));
  }
  // gif：送一張 GIF（業主版-FR-018；選了就直接送出，輸入框裡打到一半的字留著）。正在回覆某一則時，帶上它的代號
  function say(gif) {
    const box = $('#chat-input');
    if (!box) return;
    const text = gif ? '' : box.value.trim();
    if (!text && !gif) return;
    if (!sock || sock.readyState !== 1) { note('連線中斷，重新連線中…'); return; }
    const out = { t: 'say', text };
    if (gif) out.gif = gif;
    if (replyTo) out.re = replyTo.id;
    sentText = text;
    sock.send(JSON.stringify(out));
    if (!gif) box.value = '';
    setReply(null);
    note('');
    toBottom();
  }
  if (chatOn) {
    root.classList.add('has-chat');
    chatBox.hidden = false;
    drawForm();
    openChat();
    chatBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.id === 'chat-input') { e.preventDefault(); say(); } });
    syncDm();
    chatBox.addEventListener('click', (e) => {
      if (e.target.closest('#dm-toggle')) { setDm(!dmOn); return; }
      if (e.target.closest('#chat-send')) { say(); const box = $('#chat-input'); if (box) box.focus(); return; }
      // 社群互動（業主版-FR-018）
      const t = e.target;
      const chip = t.closest('[data-mrx]');
      if (chip) { react(Number(chip.dataset.mrx), chip.dataset.e, chip); return; }
      const rxb = t.closest('[data-msg-rx]');
      if (rxb && X) { const id = Number(rxb.dataset.msgRx); X.openEmoji(rxb, { mine: (RX.get(id) || { mine: [] }).mine, title: `心情反應（最多 ${X.MAX} 種）`, onPick: (em) => react(id, em, rxb) }); return; }
      const reb = t.closest('[data-msg-re]');
      if (reb) { const m = msgOf(Number(reb.dataset.msgRe)); if (m) { setReply(m); const box = $('#chat-input'); if (box) box.focus(); } return; }
      if (t.closest('#chat-reply-x')) { setReply(null); return; }
      // 「＋」：打開、收起小選單。它帶出來的面板（GIF、飄表情）還開著的時候，按「＋」是把面板收掉
      const plus = t.closest('#chat-plus');
      if (plus) { if (X && X.isPop()) { X.closePop(); return; } setMore(!moreOpen()); return; }
      const emo = t.closest('#chat-emo');
      if (emo && X) { setMore(false); X.openEmoji(emo, { keep: true, onPick: insertEmoji }); return; }
      // 小選單裡的 GIF、飄表情：選單收起來，面板從「＋」長出來（選單裡的那一項跟著選單不見了，不能當起點）
      const gb = t.closest('#chat-gif');
      if (gb && X) { setMore(false); X.openGif($('#chat-plus'), { onPick: (g) => say(g) }); return; }
      const bb = t.closest('#chat-burst');
      if (bb && X) { setMore(false); X.openTray($('#chat-plus'), burstOut); return; }
      // 點引用：捲到原本那一則，亮一下
      const q = t.closest('.msg__re[data-re]');
      if (q) {
        const to = $(`.msg[data-mid="${Number(q.dataset.re)}"]`, chatList);
        if (to) { to.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); to.classList.add('is-target'); setTimeout(() => to.classList.remove('is-target'), 1400); }
        return;
      }
      // 手機（沒有滑鼠移上去）：點一下訊息，右上角那一小排出現；再點別的地方收起來
      const row = t.closest('.msg');
      $$('.msg.is-acting', chatList).forEach((x) => { if (x !== row) x.classList.remove('is-acting'); });
      if (row && !t.closest('button') && matchMedia('(hover: none)').matches) row.classList.toggle('is-acting');
      // 打賞（業主版-FR-017）：確認收款之後由後台送進聊天室，這裡不用自己加
      const tip = e.target.closest('#chat-tip');
      if (tip) { setMore(false); window.Pay.open({ kind: 'tip', creator: { id: s.creator, name: s.host || '' }, live: s.id, trigger: $('#chat-plus') || tip, onPaid: () => {} }); return; }
      // 刪除要按兩次：第一次變紅，三秒內再按才真的刪（和管理端相同的做法）
      const del = e.target.closest('[data-del-msg]');
      if (!del) return;
      if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); del.setAttribute('aria-label', '再按一次刪除'); setTimeout(() => del.classList.remove('is-armed'), 3000); return; }
      if (sock && sock.readyState === 1) sock.send(JSON.stringify({ t: 'del', id: Number(del.dataset.delMsg) }));
    });
    // 「＋」的小選單：點外面、按 Esc 收起來。過渡進行中的點擊落在整頁上（shell.js 會轉交給真正的按鈕），那一下不算
    document.addEventListener('click', (e) => { if (moreOpen() && e.target !== root && !e.target.closest('#chat-plus, #chat-more')) setMore(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && moreOpen()) { setMore(false); const b = $('#chat-plus'); if (b) b.focus({ preventScroll: true }); } });
    fitChat();
    addEventListener('resize', fitChat);
    phone.addEventListener('change', fitChat);
    new ResizeObserver(fitChat).observe(stage);
    addEventListener('pagehide', () => { leaving = true; clearTimeout(retryTimer); clearInterval(pingTimer); if (sock) { try { sock.close(); } catch (err) { /* 已經關了 */ } } });
  }

  // 註冊、登入、登出：播放區換成對應的樣子（shell.js 會把這個變化包在形變過渡裡）。
  // 剛登入的人，片庫清單還是訪客那一份、沒有播放用的網址：重新載入這一頁拿會員的那一份
  document.addEventListener('member:change', () => {
    if (Member.get() && !s.src && SITE.auth) { location.reload(); return; }
    renderStage();
    markNav();
    loadMaker();   // 創作者列右邊兩顆：換成這個人的
    // 聊天室的身分是連線當下決定的：換了人（登入、登出）就重新連一次
    if (chatOn && sock) { const old = sock; sock = null; clearInterval(pingTimer); try { old.close(); } catch (err) { /* 已經關了 */ } tries = 0; openChat(); }
  });

  renderStage();
  markNav();
  loadMaker();
  // 訪客：視窗不會自己跳出來，播放區寫著原因與按鈕，按了才開（業主版-FR-023）
})();
