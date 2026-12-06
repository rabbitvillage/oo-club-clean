/*
 * 創作者頁（業主版-FR-003）：creator.html?id=創作者代號
 * ------------------------------------------------------------
 * 由上到下：頭像與名稱、追蹤、介紹、我在這裡的等級、方案卡（由低到高，高的包含低的）、他的影片。
 * 名稱與影片先用片庫清單（SITE）畫出來，換頁過渡才接得上；
 * 方案的價錢、我持有的方案、我的等級向後台要（GET /api/creators/代號），到了再換上（有過渡）。
 * 一個畫面只有一顆白色主按鈕：給「現在可以升上去的、最低的那個方案」；還沒有方案時就是最低的那個。
 *
 * 自訂的版面（業主版-FR-013）：創作者發佈過自己排的版面之後，頁首下面照版面一列一列畫（外框由 site/js/page-view.js 排，
 * 每一種區塊裡面仍然是這裡的畫法）；還沒自訂過的創作者照上面那個固定的排法，完全不變。
 * 創作者後台「版面」頁的畫布（site/canvas.html）也是這一支在畫：畫的是後台頁面送過來的草稿，按鈕與連結都不會動。
 *
 * 顏色（業主版-FR-013 查核點 4）：創作者自訂的三個顏色只寫在這一頁的「卡片」上（.cpage 的樣式變數），
 * 卡片裡的字、按鈕、方案卡跟著換；側欄、手機底部選單、登入與購買視窗都在卡片外面，維持網站原本的樣子。
 * 要用哪些顏色畫（次要的字多淡、按鈕上的字…）由 site/js/page-kit.js 的 tone 算，這裡只把結果寫成樣式。
 *
 * 預覽（業主版-FR-013 查核點 5）：creator.html?id=代號&preview=1，創作者後台「版面」頁的「預覽」另開的那一頁。
 * 後台確認是創作者本人，才給「草稿發佈之後的樣子」（回應裡多一個 preview）；別人加這個參數沒有用，看到的就是平常的頁面。
 * 預覽照「登入了、還沒有方案的觀眾」的樣子畫（和畫布一樣），追蹤與選方案的按鈕不會動；畫面下方有一條說明。
 * 開著預覽的時候回後台繼續改，草稿一存好，這一頁會自己換上新的（後台頁面用 BroadcastChannel『同一個網站的分頁互相通知』說一聲）。
 *
 * 付款（業主版-FR-017，點數制作廢）：方案卡寫錢（計價貨幣）與單片解鎖的優惠；按方案、按頁首的「打賞」都打開同一個付款視窗（site/js/pay.js）。
 * 付款之後由業主確認收款，確認了才生效；視窗開著的時候確認了，這一頁自己換上新的方案與等級。
 *
 * 收費方式五種（業主版-FR-026，規格 Docs/plan/業主交付版-收費方式五種-規格.md 第 7.2 節）：
 *   - 方案卡只畫現在至少有一種買法在賣的（自己持有、但現在不賣的照樣畫，寫「使用中」）；主價格、第二行照「只有訂閱／只有門檻費／兩種都有」寫（見 offerHtml）。
 *   - 頁首的「訂閱／加入」與手機底部的訂閱列看整位創作者（SITE.joinOf，片庫清單的 plans[].sale，第一次畫就對）。
 *   - 客製影片開著時，方案那一排的下面多一張客製影片卡（#custom-card），「提出需求」打開送出需求的視窗（見最下面「送出需求」）。
 *
 * 貼文（業主版-FR-014）：頁首下面一段「貼文」，新的在前，一次 10 則，「看更早的貼文」再往下接。
 * 創作者本人看自己的頁面時，最上面多一個發文的框，每一則多一顆「刪除」（按兩次才刪）。沒有貼文的時候，觀眾看到的頁面和以前一樣（整段不畫）。
 * 畫布與預覽照觀眾的樣子：有貼文就列出來，沒有發文框。
 *
 * 社群互動（業主版-FR-018）：每一則貼文的內文下面一列：大家的心情反應、😊＋、「留言 N」（按了在下面展開這一則的留言串）。
 * 反應、留言、GIF 都由 site/js/social.js 處理（和播放頁、直播聊天室同一套）；這裡只負責放在哪裡。畫布裡沒有（social.js 沒有載入），預覽裡按了不會動。
 *
 * 操作與版面（業主版-FR-023，固定的排法與自訂的版面都一樣）：
 *   - 頁首的按鈕照「訂閱、追蹤、打賞」排。訂閱：有現在在賣的方案（只有門檻費時寫「加入」，業主版-FR-026）、而且頁面上有方案那一段才有；已經有方案時寫「方案名 · 到 日期」；點了捲到方案。
 *     本人看自己的頁面是「編輯頁面」（到創作者後台的頁面編輯器 studio.html#/page）。
 *   - 頁內快速跳轉：頁首下面一排「貼文｜方案｜影片」（頁面上有那一段才有，少於兩個整排不出現），往下捲時留在上方，捲到哪一段哪一顆亮。
 *   - 手機底部的訂閱列：「訂閱 · 最低價 起　選方案」（只有門檻費時是「加入 · 門檻費最低價 起」），在底部選單上面；有方案那一段、我沒有方案、不是本人、方案那一段不在畫面裡的時候才升起來。
 *   畫布裡沒有快速跳轉與訂閱列（那是編輯的地方）；預覽有快速跳轉，但和其他按鈕一樣按了不會動。
 */
(function () {
  const { SITE, Shell, ICON, Seg, PageView, PageKit } = window;
  const { esc, card, api, morph, lend, shown, toast, Member } = Shell;
  const $ = (s, el) => (el || document).querySelector(s);
  const app = $('#app');
  const id = new URLSearchParams(location.search).get('id') || '';
  const CANVAS = document.body.dataset.page === 'canvas';   // 這一頁是不是創作者後台裡的畫布
  const PREVIEW = !CANVAS && new URLSearchParams(location.search).get('preview') === '1';   // 網址要的是預覽（是不是真的給預覽，看後台的回應）
  // 照「還沒有方案的觀眾」的樣子畫：畫布，或後台確認過的預覽
  const asViewer = () => CANVAS || !!(info && info.preview);
  let info = null;      // 後台給的 { creator, plans, me, page }；還沒到是 null
  let failed = '';      // 'gone'：沒有這位創作者；'error'：連不上
  let draft = null;     // 畫布：後台頁面送來的草稿 { page 版面, head 名稱／介紹／一句話（改過的已經換上） }
  let typed = '';       // 發文框裡打到一半的字：整頁重畫（登入、片庫清單換過）時放回去

  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const date = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  const joined = (iso) => (iso ? `${iso.slice(0, 4)} 年 ${Number(iso.slice(5, 7))} 月加入` : '');
  const videosOf = () => SITE.videos.filter((v) => v.creator === id);
  const plansNow = () => (info ? info.plans : []);
  const rankOf = (planId) => ((plansNow().find((p) => p.id === planId) || SITE.planById(planId) || {}).rank || 0);
  // 這個方案可以看幾支：要方案的影片裡，要的方案不高於它的
  const unlocks = (p) => videosOf().filter((v) => v.access === 'plan' && v.plan && rankOf(v.plan) <= p.rank).length;

  // 頭像與封面的圖。畫布裡每改一個字就整頁重畫一次：圖要當場解開（decoding="sync"），不然每重畫一次，圖都會先空一格才出現
  const pic = (src) => `<img src="${esc(src)}" alt=""${CANVAS ? ' decoding="sync"' : ''}>`;
  // 頁首那一列：頭像、名稱、幾個方案幾支影片、追蹤（自己的頁面是「管理我的頁面」）。name：要顯示的名稱（畫布裡是草稿改過的）；
  // avatar：頭像的圖的網址（自訂版面才有，業主版-FR-013 查核點 2）。沒有就是名稱的第一個字
  function headRow(c, name, avatar) {
    const me = info && info.me;
    // 幾個方案：只算現在有在賣的（業主版-FR-026）
    const n = info ? info.plans.filter(sold).length : SITE.plansOnSale(id).length;
    const facts = [n ? `${n} 個方案` : '', `${videosOf().length} 支影片`, info ? joined(info.creator.createdAt) : ''].filter(Boolean).join(' · ');
    // 按鈕的順序（業主版-FR-023）：訂閱、追蹤、打賞。
    // 訂閱（業主版-FR-026）：看整位創作者（SITE.joinOf，片庫清單的 plans[].sale，第一次畫就對）——有任何方案在賣訂閱是「訂閱」，只有門檻費是「加入」，
    // 都沒有就不放；而且頁面上要有方案那一段（創作者把「方案」區塊拿掉了就沒有）。還沒有方案是白色主按鈕；
    // 已經有方案時是安靜的「方案名 · 到 日期」（門檻費寫永久）。點了捲到方案那一段。
    // 後台的資料還沒到之前：固定的排法先照片庫清單放；自訂的版面等資料到了才知道有沒有方案那一段
    const now = me && me.holding && me.holding.now, pg = pageNow();
    const custom = CANVAS || !!(info && info.page);
    const hasSec = info ? !custom || (!!pg && PageKit.hasBlock(pg, 'plans')) : !CANVAS && !c.pv;
    const join = SITE.joinOf(id);
    const sub = !hasSec || !(now || join) ? '' : `<a class="btn ${now ? 'btn--quiet' : 'btn--primary'} creator__sub" id="sub" href="#plans" data-jump="plans">${esc(now ? `${now.name} · ${now.life ? '永久' : '到 ' + date(now.end)}` : join)}</a>`;
    // 打賞（業主版-FR-017）：和追蹤一樣是安靜的按鈕
    const acts = me && me.mine
      ? '<span class="creator__mine">這是你的頁面</span><a class="btn btn--quiet" id="edit-page" href="studio.html#/page">編輯頁面</a>'
      : `${sub}<button class="btn btn--quiet follow${me && me.following ? ' is-on' : ''}" type="button" id="follow" aria-pressed="${!!(me && me.following)}">${me && me.following ? ICON('check') + '追蹤中' : '追蹤'}</button><button class="btn btn--quiet" type="button" id="tip">打賞</button>`;
    return `<div class="creator__head">
        <span class="creator__avatar${avatar ? ' has-pic' : ''}" style="view-transition-name:cav-${esc(c.id)}" aria-hidden="true">${avatar ? pic(avatar) : esc((name || '?').slice(0, 1))}</span>
        <div><h1 class="creator__name"><span style="view-transition-name:cname-${esc(c.id)}">${esc(name)}</span></h1><p class="creator__facts">${esc(facts)}</p></div>
        <div class="creator__acts">${acts}</div>
      </div>`;
  }
  function head(c) {
    return `<section class="creator" id="creator">
      ${headRow(c, c.name)}
      ${info && info.creator.about ? `<p class="creator__about">${esc(info.creator.about)}</p>` : ''}
      ${levelHtml()}
    </section>`;
  }

  // 我在這裡的等級：第幾級（與名稱）、到下一級的進度、還差幾分。沒有方案時進度條是灰的（徽章也是灰的）
  function levelHtml() {
    const me = info && info.me, l = me && me.level;
    if (!l || me.mine) return '';
    const label = l.level ? `第 ${l.level} 級${l.name ? ' · ' + l.name : ''}` : '還沒有等級';
    const pct = l.next ? Math.max(2, Math.min(100, Math.round((l.score / l.next) * 100))) : 100;
    const need = l.next ? `再 ${num(l.need)} 分升第 ${l.level + 1} 級` : '已經是最高級';
    return `<div class="level${l.grey ? ' is-grey' : ''}" id="level">
      <span class="level__name">${esc(label)}</span>
      <span class="level__bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
      <span class="level__need">${esc(need)}</span>
    </div>`;
  }

  /* ---------- 方案與客製影片（業主版-FR-026，規格第 7.2 節） ----------
     固定的排法與自訂版面的「方案」區塊都由 offerHtml 畫：段落標題、方案卡（由低到高）、客製影片卡（方案那一排的下面、整排寬）。
     /api/creators/代號 的 month、year、life 是後台照收費方式的開關算好的「現在賣多少」（club-rules.js 的 saleOf；不賣是 null），這裡不另外判斷。
     方案卡只畫至少有一種買法在賣的；自己持有、但現在不賣的照樣畫，寫「使用中」，不放購買按鈕。
       只有訂閱：主價格「US$3.00 / 30 天」，第二行「US$29.00 / 365 天」（有才寫）
       只有門檻費：主價格「門檻費 US$60.00」，第二行「付一次，永久能看」
       兩種都有：主價格「US$3.00 / 30 天」，第二行「US$29.00 / 365 天 · 門檻費 US$60.00」
     金額一律先看是不是 null 才寫（SITE.money(null) 會寫成 US$0.00）。
     白色主按鈕只給現在買得到、比我現在的方案高的最低那一個。按鈕的字照實際能用的買法寫：
       升級有賣（手上是門檻費 → 目標有門檻費；手上是訂閱 → 目標有 30 天，和後台 quoteUpgrade 擋的一樣）才寫「升級到X」，要全價另外買時寫「選擇X」。
     段落標題：有方案卡時「方案」；沒有方案卡、只有客製影片時「客製影片」（不寫「高的方案包含…」，也不寫「還沒有開方案」）。 */
  const sold = (p) => p.month != null || p.year != null || p.life != null;
  const SKELETON = `<div class="plans">${[0, 1, 2].map(() => '<article class="plan is-skel" aria-hidden="true"><span class="skel__line skel__line--title"></span><span class="skel__line"></span><span class="skel__line skel__line--short"></span></article>').join('')}</div>`;
  function offerHtml() {
    const head = (title, note) => `<div class="sec__head"><h2>${title}</h2>${note ? `<span class="sec__note">${note}</span>` : ''}</div>`;
    if (!info) return failed === 'error' ? head('方案') + '<p class="sec__note">方案暫時讀不到，請稍後再重新整理。</p>' : head('方案', '高的方案包含低的方案的全部內容') + SKELETON;
    const now = info.me && info.me.holding && info.me.holding.now;
    const cards = info.plans.filter((p) => sold(p) || (!!now && now.plan === p.id));
    // 客製影片卡的「提出需求」：這一頁沒有任何方案在賣時才是白色主按鈕
    const cust = customHtml({ lead: !cards.some(sold), named: cards.length > 0 });
    if (cards.length) return head('方案', '高的方案包含低的方案的全部內容') + plansHtml(cards) + cust;
    if (cust) return head('客製影片') + cust;
    return head('方案') + `<p class="sec__note">${info.plans.length ? '這位創作者現在沒有在賣的方案。' : '這位創作者還沒有開方案。'}</p>`;
  }
  function plansHtml(cards) {
    const me = info.me;
    const now = me && me.holding && me.holding.now;
    const cur = now ? rankOf(now.plan) : 0;
    const upSold = (p) => (now && now.life ? p.life != null : p.month != null);
    const pick = me && me.mine ? null : cards.find((p) => p.rank > cur && sold(p));
    // 單片解鎖關著（片庫清單的 creators[].sales.single）：不寫方案的單片解鎖優惠
    const sw = (SITE.creatorById(id) || {}).sales, single = !sw || sw.single !== false;
    return `<div class="plans">${cards.map((p) => {
      const isMine = !!now && now.plan === p.id;
      const price = p.month != null ? `<b>${esc(SITE.money(p.month))}</b>/ 30 天` : p.life != null ? `門檻費 <b>${esc(SITE.money(p.life))}</b>` : '現在沒有在賣';
      const more = p.month != null ? [p.year != null ? `${SITE.money(p.year)} / 365 天` : '', p.life != null ? `門檻費 ${SITE.money(p.life)}` : ''].filter(Boolean).join(' · ')
        : p.life != null ? '付一次，永久能看' : '';
      // 方案優惠（業主版-FR-017）：持有這個方案，單片解鎖這位創作者的影片打幾折；100% 是直接看
      const off = !single ? '' : p.buyOff >= 100 ? '單片解鎖的影片直接看' : p.buyOff > 0 ? `單片解鎖打 ${(100 - p.buyOff) / 10} 折` : '';
      const n = unlocks(p);
      let btn = '';
      if (isMine) btn = '<button class="btn btn--quiet btn--block" type="button" disabled>使用中</button>';
      else if (sold(p) && !(me && me.mine)) {
        // 訪客：先註冊。比現在的高：升級有賣寫「升級到X」（補差價），不然「選擇X」（全價另外買）。比現在的低：改買（排在目前的方案之後才開始）
        const verb = !me ? '註冊後選擇' : cur && p.rank > cur ? (upSold(p) ? `升級到${p.name}` : `選擇${p.name}`) : cur && p.rank < cur ? `改買${p.name}` : `選擇${p.name}`;
        btn = `<button class="btn ${p === pick ? 'btn--primary' : 'btn--quiet'} btn--block" type="button" data-buy="${esc(p.id)}">${esc(verb)}</button>`;
      }
      return `<article class="plan${isMine ? ' is-mine' : ''}" data-plan="${esc(p.id)}" style="view-transition-name:plan-${esc(p.id)};view-transition-class:plan">
        <div class="plan__head"><h3 class="plan__name">${esc(p.name)}</h3>${isMine ? '<span class="plan__tag">目前方案</span>' : ''}</div>
        <p class="plan__price">${price}</p>
        ${more ? `<p class="plan__more">${esc(more)}</p>` : ''}
        ${off ? `<p class="plan__more">${esc(off)}</p>` : ''}
        <p class="plan__about">${esc(p.about || '')}</p>
        <p class="plan__unlock">${ICON('lock')}${n ? `可以看 ${n} 支方案影片` : '目前還沒有這個方案的影片'}</p>
        ${isMine ? `<p class="plan__until">${now.life ? '永久（門檻費）' : `到 ${date(now.end)}`}</p>` : ''}
        ${btn}
      </article>`;
    }).join('')}</div>`;
  }
  /* 客製影片卡（業主版-FR-026，客製影片開著才有）：創作者的一句說明、「US$x 起」、「提出需求」（<button data-ask="創作者代號">）。
     代號 #custom-card、類別 .ccustom：不用 .plan、不用 data-buy（快速跳轉、訂閱列、檢查都數 .plan；data-buy 會被當成買方案）。
     lead：這一頁沒有任何方案在賣，「提出需求」是白色主按鈕；named：上面有方案卡（段落標題是「方案」），卡片自己寫一行「客製影片」。
     進行中的需求滿了：停用的「進行中的需求已滿 N 個」，下面一行請他到「我的」看。創作者本人看自己的頁面：不放按鈕，寫「觀眾從這裡提出需求」。
     說明是創作者打的字：一律當成文字（esc） */
  function customHtml({ lead, named }) {
    const cu = info && info.custom;
    if (!cu || !cu.on) return '';
    const me = info.me, mine = !!(me && me.mine);
    const full = !!me && !mine && cu.open > 0 && (me.custom || 0) >= cu.open;
    const act = mine ? '<p class="ccustom__self">觀眾從這裡提出需求</p>'
      : full ? `<button class="btn btn--quiet ccustom__go" type="button" data-ask="${esc(id)}" disabled>進行中的需求已滿 ${num(cu.open)} 個</button><p class="ccustom__full">進行中的需求在『我的』看得到。</p>`
        : `<button class="btn ${lead ? 'btn--primary' : 'btn--quiet'} ccustom__go" type="button" data-ask="${esc(id)}">提出需求</button>`;
    return `<div class="ccustom${full ? ' is-full' : ''}" id="custom-card" style="view-transition-name:custom-card;view-transition-class:ccustom">
        <div class="ccustom__text">${named ? '<h3 class="ccustom__name">客製影片</h3>' : ''}
          <p class="ccustom__note">${esc(cu.note || '把想看的內容寫下來，創作者報價之後再決定要不要付款。')}</p>
          ${cu.min > 0 ? `<p class="ccustom__from"><b>${esc(SITE.money(cu.min))}</b> 起</p>` : ''}</div>
        <div class="ccustom__act">${act}</div>
      </div>`;
  }

  // 這位創作者的影片，照觀眾看到的樣子。
  // 畫布：創作者自己看自己的影片沒有鎖頭，這裡照「還沒有方案的觀眾」的樣子畫，要方案的都帶鎖頭
  const shownVideos = () => (asViewer() ? videosOf().map((v) => ({ ...v, lock: v.access === 'plan' && v.plan ? { plan: v.plan } : null })) : videosOf());
  function videosHtml() {
    const vids = shownVideos();
    return vids.length ? `<div class="grid">${vids.map((v) => card(v)).join('')}</div>` : '<p class="sec__note">還沒有上架的影片。</p>';
  }

  /* ---------- 自訂的版面（業主版-FR-013） ----------
     頁首（頭像、名稱、追蹤、一句話、連結）之後，照版面一列一列畫。每一種區塊裡面長什麼樣子寫在 BLOCKS；
     回傳空字串的區塊不畫（沒有介紹、訪客沒有等級），整列都沒東西的列也不畫（site/js/page-view.js）。 */
  const pageNow = () => (CANVAS ? draft && draft.page : info && info.page);
  // 名稱、介紹、一句話、頭像與封面的網址：畫布用草稿的（後台頁面已經把改過的換上）；創作者頁用發佈的。
  // 後台的資料還沒到之前，一句話、頭像、封面先用片庫清單帶的（一開始就畫得出來，換頁的過場接得上）
  const words = (c) => (CANVAS && draft ? draft.head
    : { name: (info && info.creator.name) || c.name, about: info ? info.creator.about : '', tagline: (info ? info.creator.tagline : c.tagline) || '', avatar: (info ? info.creator.avatar : c.avatar) || null, cover: (info ? info.creator.cover : c.cover) || null });
  let said = { name: '', about: '', tagline: '', avatar: null, cover: null };   // 這一次畫面用的那一份（BLOCKS 的「介紹」要用）
  // 自訂的三個顏色：畫布用草稿的；創作者頁用發佈的，後台的資料還沒到之前先用片庫清單帶的（一開始就是對的顏色，不會先畫網站原本的再跳）。
  // 沒有自訂、格式不對：null（網站原本的顏色）
  const themeOf = (c) => PageKit.themeShape(CANVAS ? draft && draft.page && draft.page.theme : info ? info.page && info.page.theme : c.theme);
  /* 各種區塊（查核點 3）。每一個拿到的是版面裡那一塊的資料（b），回傳 HTML；回傳空字串 = 這一塊現在沒有東西，真的頁面上不畫。
     - 畫布裡，沒有東西的區塊畫一行留位（hollow）：不然在畫布上看不到、也選不到它。
     - 連結在這裡再檢查一次（goodUrl）：畫布畫的是還在打字的草稿，可能還不合規。
     - 同一支影片在這一頁出現第二次起（例如「影片」與「精選影片」都有它），卡片的形變名字加上區塊的代號：
       名字重複的話，瀏覽器會把整個換頁過場取消。 */
  const hollow = (text) => (CANVAS ? `<p class="cblk__hollow">${esc(text)}</p>` : '');
  const picUrl = (id) => ((CANVAS ? draft && draft.images : info && info.page && info.page.images) || {})[id] || '';
  let carded = new Set();   // 這一次畫面已經畫過卡片的影片
  const cardOf = (v, b) => { const again = carded.has(v.id); carded.add(v.id); return card(v, again ? { vt: 'k' + b.id } : undefined); };
  const BLOCKS = {
    about: () => (said.about ? `<p class="creator__about">${esc(said.about)}</p>` : hollow('介紹：還沒寫。點這裡填')),
    level: () => levelHtml(),
    plans: () => offerHtml(),   // 方案卡與客製影片卡（和固定的排法同一個函式，業主版-FR-026）
    // 影片：全部，或只放一個系列；預設新的在前，可以改成舊的在前
    videos: (b) => {
      const s = b.series ? SITE.seriesById(b.series) : null;
      let vids = shownVideos().filter((v) => !b.series || v.series === b.series);
      if (b.order === 'old') vids = [...vids].reverse().sort((x, y) => String(x.date || '').localeCompare(String(y.date || '')));
      return `<div class="sec__head"><h2>${esc(s ? s.name : '影片')}</h2><span class="sec__note">${vids.length} 支</span></div>`
        + (vids.length ? `<div class="grid">${vids.map((v) => cardOf(v, b)).join('')}</div>` : '<p class="sec__note">還沒有上架的影片。</p>');
    },
    // 精選影片：自己挑的幾支，照挑的順序。只畫還是這位創作者的、網站上看得到的
    picks: (b) => {
      const all = shownVideos(), vids = (b.videos || []).map((id) => all.find((v) => v.id === id)).filter(Boolean);
      return vids.length ? `<div class="sec__head"><h2>精選影片</h2><span class="sec__note">${vids.length} 支</span></div><div class="grid">${vids.map((v) => cardOf(v, b)).join('')}</div>` : hollow('精選影片：還沒挑影片');
    },
    // 單支影片：一張大的卡片，點了到播放頁（不在這一頁直接播）
    video: (b) => {
      const v = b.video ? shownVideos().find((x) => x.id === b.video) : null;
      return v ? `<div class="cvideo">${cardOf(v, b)}</div>` : hollow('單支影片：還沒挑影片');
    },
    // 文字：標題與內文。內文的格式只有粗體、連結、清單、換行，其他都是文字（site/js/page-kit.js 的 richHtml）
    text: (b) => {
      const body = PageKit.richHtml(b.body);
      return b.title || body ? `<div class="ctext">${b.title ? `<h2 class="ctext__title">${esc(b.title)}</h2>` : ''}${body ? `<div class="ctext__body">${body}</div>` : ''}</div>` : hollow('文字：還沒有內容');
    },
    // 圖片：1～4 張等寬，裁成 4:3；每張可以有說明與連結。圖被拿掉了（查不到網址）的那一張不畫
    pics: (b) => {
      const items = (b.items || []).map((it) => ({ ...it, src: picUrl(it.img), href: it.url ? PageKit.goodUrl(it.url) : '' })).filter((it) => it.src);
      if (!items.length) return hollow('圖片：還沒放圖');
      return `<div class="cpics cpics--${items.length}">${items.map((it) => {
        const img = `<img src="${esc(it.src)}" alt="${esc(it.caption || '')}"${CANVAS ? ' decoding="sync"' : ' loading="lazy" decoding="async"'}>`;
        return `<figure class="cpic">${it.href ? `<a href="${esc(it.href)}" target="_blank" rel="noopener nofollow">${img}</a>` : img}${it.caption ? `<figcaption>${esc(it.caption)}</figcaption>` : ''}</figure>`;
      }).join('')}</div>`;
    },
    // 按鈕：一律是安靜的樣式（一個畫面只有一顆白色主按鈕，那一顆留給方案）
    button: (b) => {
      const url = b.url ? PageKit.goodUrl(b.url) : '';
      return b.label && url ? `<p class="cbtn"><a class="btn btn--quiet" href="${esc(url)}" target="_blank" rel="noopener nofollow">${esc(b.label)}</a></p>` : hollow(b.label ? `按鈕「${b.label}」：還沒填連結` : '按鈕：還沒填文字與連結');
    },
    space: (b) => `<div class="cspace cspace--${b.size === 's' || b.size === 'l' ? b.size : 'm'}" aria-hidden="true"></div>`,
    line: () => '<hr class="cline">',
  };
  function pageHtml(c) {
    const page = pageNow();
    said = words(c);
    carded = new Set();
    const links = page ? page.links || [] : [];
    // 後台的資料還沒到：頁首先畫（名稱與一句話在片庫清單裡），下面放幾條留位
    // edit：畫布裡是編輯用的樣子（空的欄與沒有東西的區塊也畫出來，每一塊有自己的形變名字，搬移時才會滑過去）
    const theme = themeOf(c), tn = theme ? PageKit.tone(theme) : null;
    const rows = page ? PageView.rowsHtml(page, BLOCKS, { ids: { plans: 'plans', videos: 'works' }, edit: CANVAS, theme, fade: CANVAS && draft ? draft.fade : '' })
      : '<div class="cpage__skel" aria-hidden="true"><span class="skel__line"></span><span class="skel__line"></span><span class="skel__line skel__line--short"></span></div>';
    return `<section class="cpage${said.cover ? ' has-cover' : ''}${tn ? ' has-theme' : ''}" id="creator"${tn ? ` style="${PageKit.toneCss(tn)}"` : ''}>
      ${said.cover ? `<div class="cpage__cover">${pic(said.cover)}</div>` : ''}
      <div class="cpage__in">
        ${headRow(c, said.name || c.name, said.avatar)}
        ${said.tagline ? `<p class="cpage__tag">${esc(said.tagline)}</p>` : ''}
        ${links.length ? `<p class="cpage__links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener nofollow">${esc(l.label)}</a>`).join('')}</p>` : ''}
        ${page ? postsHtml(said.name || c.name, said.avatar, { tag: 'div', cls: 'cposts' }) : ''}
        <div class="cpage__rows">${rows}</div>
      </div>
    </section>`;
  }

  /* ---------- 貼文（業主版-FR-014） ---------- */
  const POST_MAX = 2000;
  const canPost = () => !asViewer() && !!(info && info.me && info.me.mine);
  const charCount = (s) => [...String(s || '').trim()].length;
  // 什麼時候發的：一分鐘內「剛剛」、一小時內「幾分鐘前」、一天內「幾小時前」，再早寫日期（今年的不寫年）
  function ago(iso) {
    const t = Date.parse(iso), d = Date.now() - t;
    if (!(d >= 0)) return date(iso);
    if (d < 60e3) return '剛剛';
    if (d < 3600e3) return `${Math.floor(d / 60e3)} 分鐘前`;
    if (d < 86400e3) return `${Math.floor(d / 3600e3)} 小時前`;
    const x = new Date(t), y = x.getFullYear() === new Date().getFullYear();
    return y ? `${x.getMonth() + 1} 月 ${x.getDate()} 日` : `${x.getFullYear()} 年 ${x.getMonth() + 1} 月 ${x.getDate()} 日`;
  }
  // 一則貼文下面的那一列與（打開了的話）它的留言串（業主版-FR-018，site/js/social.js）
  function socialOf(p) {
    const X = window.Social;
    if (!X || CANVAS) return '';
    const on = 'post:' + p.id;
    const talk = X.on('comments') ? X.talkBtn(on, p) : '';
    if (!X.on('reactions') && !talk && !(p.rx && p.rx.counts.length)) return '';
    return X.rxHtml(on, p, talk) + (talk && X.isOpen(on) ? X.threadHtml(on, { flat: true }) : '');
  }
  // name、avatar：頁首用的名稱與頭像（自訂版面的頭像是圖，沒有就是名稱的第一個字）。wrap：外面那一層的標籤與類別
  function postsHtml(name, avatar, wrap) {
    const list = (info && info.posts && info.posts.items) || [];
    const mine = canPost();
    if (!list.length && !mine) return '';
    const face = `<span class="post__face${avatar ? ' has-pic' : ''}" aria-hidden="true">${avatar ? pic(avatar) : esc((name || '?').slice(0, 1))}</span>`;
    const n = charCount(typed);
    const form = mine ? `<form class="pform" id="post-form" style="view-transition-name:post-form">
        <label class="field"><span>發一則貼文<i id="post-count"${n > POST_MAX ? ' class="is-over"' : ''}>${num(n)} / ${num(POST_MAX)}</i></span>
          <textarea id="post-body" rows="3" placeholder="想跟大家說什麼？**粗體**、每行開頭打「- 」是清單、[文字](https://網址) 是連結">${esc(typed)}</textarea></label>
        <div class="pform__foot"><span class="sec__note">所有人都看得到</span><button class="btn btn--primary" id="post-go" type="submit"${n && n <= POST_MAX ? '' : ' disabled'}>發文</button></div>
      </form>` : '';
    const items = list.map((p) => `<article class="post" data-post="${esc(p.id)}" style="view-transition-name:post-${esc(p.id)};view-transition-class:post">
        <header class="post__head">${face}<div class="post__who"><b>${esc(name)}</b><time datetime="${esc(p.at)}" title="${esc(p.at.slice(0, 16).replace('T', ' '))}">${esc(ago(p.at))}</time></div>
          ${mine ? `<button class="text-btn post__del" type="button" data-post-del="${esc(p.id)}">刪除</button>` : ''}</header>
        <div class="post__body ctext__body">${PageKit.richHtml(p.body)}</div>
        ${socialOf(p)}
      </article>`).join('');
    const more = info.posts.next ? '<button class="btn btn--quiet post__more" type="button" id="post-more">看更早的貼文</button>' : '';
    const empty = !list.length ? '<p class="sec__note post__none">還沒有貼文。發的第一則會出現在這裡，來看你頁面的人都看得到。</p>' : '';
    return `<${wrap.tag} class="${wrap.cls}" id="posts"><div class="sec__head"><h2>貼文</h2>${list.length ? `<span class="sec__note">新的在前</span>` : ''}</div>
      ${form}<div class="posts">${items}</div>${empty}${more}</${wrap.tag}>`;
  }

  function lost() {
    return `<section class="lost"><h1>找不到這位創作者</h1><p>可能是網址打錯了，或這位創作者目前沒有開放。</p><a class="btn btn--primary" href="index.html">回首頁</a></section>`;
  }

  function render() {
    // 預覽：後台的資料（草稿）到了才畫。先照片庫清單畫的話，畫出來的是發佈的那一份，資料一到又跳成草稿的樣子
    if (PREVIEW && !info && !failed) { app.innerHTML = ''; return; }
    const c = SITE.creatorById(id) || (info && info.creator);
    if (!c) {
      // 片庫清單裡沒有（停權、網址錯）：等後台回答，確定沒有就說找不到
      app.innerHTML = failed ? lost() : '';
      return;
    }
    // 畫布：草稿還沒送到之前什麼都不畫；到了就照草稿畫（就算這位創作者還沒發佈過自訂的版面）
    // 畫完之後，編輯用的東西（選取的外框、「＋」）照新的畫面就位（site/js/page-edit.js，只有畫布載入它）
    if (CANVAS) { app.innerHTML = draft ? pageHtml(c) : ''; if (window.PageEdit) window.PageEdit.sync(draft ? draft.edit : null, draft ? draft.page : null); return; }
    document.title = `${info && info.preview ? '預覽 · ' : ''}${(info && info.creator.name) || c.name} · ${SITE.name}`;
    // 發佈過自訂版面的照版面畫（業主版-FR-013）；沒有的照原本固定的排法。
    // 後台的資料還沒到之前，看片庫清單帶的 pv（發佈過幾次）：一開始就畫對的那一種，不會先畫舊的排法再跳成新的
    if (info ? info.page : c.pv) { app.innerHTML = pageHtml(c); mountSocial(); chrome(); return; }
    app.innerHTML = head(c)
      + postsHtml(c.name, info && info.creator.avatar, { tag: 'section', cls: 'sec' })
      + `<section class="sec" id="plans">${offerHtml()}</section>`
      + `<section class="sec" id="works"><div class="sec__head"><h2>影片</h2><span class="sec__note">${videosOf().length} 支</span></div>${videosHtml()}</section>`;
    mountSocial();
    chrome();
  }

  /* ---------- 頁內快速跳轉、手機底部的訂閱列（業主版-FR-023）----------
     每次畫完畫面就照新的內容放一次（畫布不放）。
     快速跳轉：頁面上有那一段才有那一顆（方案要真的有方案卡、影片要真的有影片），少於兩顆整排不放。
       自訂的版面放在卡片裡、貼文（沒有貼文就是第一列）的上面；固定的排法放在頁首那一段的下面。
     訂閱列：放在頁面最外層（不在創作者的卡片裡，不跟著他的顏色變）。方案那一段捲進畫面就收起來，捲走了再升起來。 */
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const JUMPS = [['posts', '貼文'], ['plans', '方案'], ['works', '影片']];
  const jumpHas = (key) => (key === 'posts' ? !!$('#posts') : key === 'plans' ? !!$('#plans .plan:not(.is-skel)') : !!$('#works .card'));
  function placeJump() {
    const items = JUMPS.filter(([key]) => jumpHas(key));
    if (items.length < 2) return;
    const nav = `<nav class="cjump" id="cjump" aria-label="這一頁的段落">${items.map(([key, name]) => `<a class="cjump__item" href="#${key}" data-jump="${key}">${name}</a>`).join('')}</nav>`;
    const card = $('.cpage__in', app), at = card ? $('#posts', card) || $('.cpage__rows', card) : $('section.creator', app);
    if (at) at.insertAdjacentHTML(card ? 'beforebegin' : 'afterend', nav);
  }
  // 捲到哪一段，哪一顆亮：在快速跳轉列下緣以上、最靠下面的那一段
  function spy() {
    const nav = $('#cjump');
    if (!nav) return;
    const line = nav.getBoundingClientRect().bottom + 32;
    let cur = null, best = -Infinity;
    for (const a of nav.querySelectorAll('[data-jump]')) {
      const el = document.getElementById(a.dataset.jump), y = el ? el.getBoundingClientRect().top : Infinity;
      if (y <= line && y > best) { best = y; cur = a; }
    }
    for (const a of nav.querySelectorAll('[data-jump]')) {
      a.classList.toggle('is-on', a === cur);
      if (a === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    }
  }
  // 平滑捲到那一段（要讓開快速跳轉列的高度：寫在樣式的 scroll-margin-top）
  function jumpTo(key, now) {
    const el = document.getElementById(key);
    if (el) el.scrollIntoView({ block: 'start', behavior: now || calm.matches ? 'instant' : 'smooth' });
  }
  let plansIo = null;
  function subBar() {
    let bar = $('#subbar');
    const me = info && info.me, sec = $('#plans');
    // 寫「訂閱」還是「加入」看整位創作者（SITE.joinOf，業主版-FR-026）；最低價只算現在有賣的：
    // 「訂閱」取 30 天價最低的、「加入」取門檻費最低的（/api/creators/代號 不賣的是 null，先拿掉：不會寫成 US$0.00 或 Infinity）
    const join = SITE.joinOf(id);
    const prices = info && join ? info.plans.map((p) => (join === '訂閱' ? p.month : p.life)).filter((x) => x != null) : [];
    const want = !PREVIEW && !!info && prices.length > 0 && !!(sec && $('.plan:not(.is-skel)', sec)) && !(me && (me.mine || (me.holding && me.holding.now)));
    if (plansIo) { plansIo.disconnect(); plansIo = null; }
    document.body.classList.toggle('has-subbar', want);
    if (!want) { if (bar) bar.classList.remove('is-on'); return; }
    if (!bar) {
      bar = document.createElement('button');
      bar.type = 'button'; bar.id = 'subbar'; bar.className = 'subbar'; bar.dataset.jump = 'plans';
      document.body.appendChild(bar);
    }
    const low = Math.min(...prices);
    bar.innerHTML = `<span class="subbar__text"><b>${esc(join)}</b><span> · ${esc(SITE.money(low))} 起</span></span><span class="subbar__go">選方案</span>`;
    seatBar();
    // 方案那一段在畫面裡（扣掉下面被訂閱列與底部選單蓋住的那一截）就收起來
    plansIo = new IntersectionObserver((list) => { const b = $('#subbar'); if (b) b.classList.toggle('is-on', !list[list.length - 1].isIntersecting); }, { rootMargin: '0px 0px -140px 0px' });
    plansIo.observe(sec);
  }
  // 訂閱列的位置：底部選單的上面 8（量實際的底部選單；沒有底部選單就靠著畫面下緣）
  function seatBar() {
    const bar = $('#subbar'), dock = $('#dock');
    if (bar) bar.style.bottom = (dock && shown(dock) ? Math.round(innerHeight - dock.getBoundingClientRect().top) + 8 : 12) + 'px';
  }
  function chrome() { placeJump(); spy(); subBar(); }
  if (!CANVAS) {
    addEventListener('scroll', () => requestAnimationFrame(spy), { passive: true });
    addEventListener('resize', () => { seatBar(); spy(); });
  }
  // 打開著的留言串：還沒讀過的向後台要，「熱門／最新」接上（site/js/social.js）
  const mountSocial = () => { if (window.Social && !CANVAS) window.Social.mount(app); };
  // 預覽：心情反應、留言只是給創作者看樣子，按了不會動（social.js 自己在網頁上聽點擊，所以在最前面先攔下來）
  if (PREVIEW) document.addEventListener('click', (e) => {
    if (!(info && info.preview) || !e.target.closest('[data-sx-rx], [data-sx-pick], [data-sx-talk]')) return;
    e.preventDefault();
    e.stopPropagation();
    toast('這是預覽，這顆按鈕在這裡不會動');
  }, true);

  // 從別頁換過來的過場（頭像與名稱飛過來）有沒有還在跑。自訂版面的頁面等它跑完才換上後台的資料：
  // 內容比原本的排法多（一句話、連結、各種區塊），過場跑到一半就換，畫面會跳一下
  let arriving = Promise.resolve();
  addEventListener('pagereveal', (e) => { if (e.viewTransition) arriving = e.viewTransition.finished.catch(() => {}); });

  async function load() {
    const mine = ++loads;
    let next = null, why = '';
    try { next = await api('GET', '/api/creators/' + encodeURIComponent(id) + (PREVIEW ? '?preview=1' : '')); }
    catch (e) { why = e.status === 404 ? 'gone' : 'error'; }
    if (mine !== loads) return;   // 等的時候又要了一次（登入之後馬上按了追蹤）：這一份舊了
    info = next; failed = why;
    // 畫布與預覽：照「登入了、還沒有方案、沒有追蹤的觀眾」的樣子畫（創作者看自己的頁面沒有追蹤、選方案的按鈕，也沒有等級條）
    if (asViewer() && info) info.me = { following: false, holding: null, mine: false, level: info.me && info.me.level ? { ...info.me.level, grey: true } : null };
    if (!CANVAS && info && info.page) await arriving;
    const first = !landed;
    landed = true;
    await morph(() => { render(); previewBar(); }, { flat: true });
    // 網址帶著位置（例如播放頁的「訂閱」連到 #plans）：方案、貼文到了之後版面變長，那一段的位置跟著變，再對一次。
    // 只在第一次、而且使用者還沒自己捲過的時候做
    if (first && !CANVAS && !touched && location.hash.length > 1) jumpTo(decodeURIComponent(location.hash.slice(1)), true);
  }
  let landed = false, touched = false, loads = 0;
  if (!CANVAS) ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => addEventListener(t, () => { touched = true; }, { once: true, passive: true }));
  // 預覽那一頁下方的說明（後台確認是預覽才有）。放在頁面最外層：不在創作者的卡片裡，不跟著他的顏色變
  function previewBar() {
    const on = !!(info && info.preview);
    let bar = $('#pv-bar');
    if (!on) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'pv-bar'; bar.className = 'pvbar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); }
    bar.innerHTML = `<b>預覽</b><span>${info.preview.draft ? '還沒發佈的草稿，只有你看得到' : '沒有還沒發佈的修改，這就是觀眾現在看到的樣子'}</span>`;
  }
  // 開著預覽的時候，後台那一頁每存好一次草稿（或發佈、放棄、還原）就說一聲：這一頁重新要一次，換上新的
  if (PREVIEW && window.BroadcastChannel) {
    const bc = new BroadcastChannel('oo-page');
    bc.onmessage = (e) => { if (e.data && e.data.creator === id) load(); };
  }

  /* ---------- 付款（業主版-FR-017） ----------
     按方案卡上的按鈕、或頁首的「打賞」：打開付款視窗（site/js/pay.js），從按下去的按鈕展開。
     確認收款之後（視窗還開著時）：這一頁的方案與等級、片庫清單（鎖頭）都重新讀，換上新的畫面；視窗關掉時縮回那張方案卡的按鈕。 */
  async function afterPaid() {
    quiet = true;
    const [fresh] = await Promise.all([api('GET', '/api/creators/' + encodeURIComponent(id)).catch(() => null), SITE.refresh()]);
    quiet = false;
    if (fresh) info = fresh;
    morph(render, { flat: true });
  }
  function openPlan(planId, trigger) {
    const p = info && info.plans.find((x) => x.id === planId);
    if (!p) return;
    window.Pay.open({ kind: 'plan', plan: p, creator: { id, name: info.creator.name }, trigger, onPaid: afterPaid, to: () => $(`[data-plan="${p.id}"] .btn`) });
  }
  function openTip(trigger) {
    if (!info) return;
    window.Pay.open({ kind: 'tip', creator: { id, name: info.creator.name }, trigger, onPaid: afterPaid });
  }
  let quiet = false;   // 付款生效之後自己換畫面的那一次，片庫清單換過的通知不另外重畫
  const WANT = 'oo.follow.want';   // 訪客按了「追蹤」（播放頁、直播頁的創作者列也用同一個名字）

  document.addEventListener('click', async (e) => {
    // 預覽：追蹤、打賞、選方案、提出需求（業主版-FR-026）、訂閱與快速跳轉的按鈕只是給創作者看樣子，不會動
    if (info && info.preview && e.target.closest('#follow, #tip, [data-buy], [data-ask], [data-jump]')) { e.preventDefault(); toast('這是預覽，這顆按鈕在這裡不會動'); return; }
    // 頁首的「訂閱」、快速跳轉、手機底部的訂閱列：捲到那一段
    const j = e.target.closest('[data-jump]');
    if (j) { e.preventDefault(); jumpTo(j.dataset.jump); return; }
    const f = e.target.closest('#follow');
    if (f) {
      // 訪客：先登入。登入之後 shell.js 會替他再按一次，那一下一律是「追蹤」，不是切換（本來就追蹤著的人不會被取消掉）
      if (!Member.get()) { try { sessionStorage.setItem(WANT, JSON.stringify({ id, t: Date.now() })); } catch (err) { /* 不能寫就照一般的切換 */ } Shell.openAuth('register', null, f); return; }
      let wanted = false;
      try { const w = JSON.parse(sessionStorage.getItem(WANT)); sessionStorage.removeItem(WANT); wanted = !!(w && w.id === id && Date.now() - w.t < 120000); } catch (err) { /* 沒有 */ }
      const on = wanted || !(info && info.me && info.me.following);
      f.disabled = true;
      try {
        await api(on ? 'PUT' : 'DELETE', `/api/fan/creators/${encodeURIComponent(id)}/follow`);
        // 剛登入、後台的資料還是登入前那一份（沒有「我」）：重新要一次，換上這個人的
        if (info && info.me) { info.me.following = on; morph(render, { flat: true }); } else load();
        toast(on ? '已追蹤' : '已取消追蹤');
      } catch (err) { f.disabled = false; toast(err.message); }
      return;
    }
    // 客製影片卡的「提出需求」（業主版-FR-026）：訪客先註冊（登入之後 shell.js 替他再按一次，接著打開需求視窗）
    const q = e.target.closest('[data-ask]');
    if (q) { if (!Member.get()) Shell.openAuth('register', 'custom', q); else openAsk(q); return; }
    const b = e.target.closest('[data-buy]');
    if (b) { if (!Member.get()) Shell.openAuth('register', null, b); else openPlan(b.dataset.buy, b); return; }
    const t = e.target.closest('#tip');
    if (t) { if (!Member.get()) Shell.openAuth('register', null, t); else openTip(t); }
  });
  /* ---------- 貼文：發佈、刪除、看更早的（業主版-FR-014） ----------
     發佈：新的那一則從發文框的位置淡進清單最上面，下面的每一則往下滑；刪除：那一則淡出，下面的往上補。
     刪除要按兩次：第一次按鈕寫「再按一次刪除」，3 秒內再按才真的刪。 */
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'post-body') return;
    typed = e.target.value;
    const n = charCount(typed), cnt = $('#post-count'), go = $('#post-go');
    if (cnt) { cnt.textContent = `${num(n)} / ${num(POST_MAX)}`; cnt.classList.toggle('is-over', n > POST_MAX); }
    if (go && !go.dataset.busy) go.disabled = !n || n > POST_MAX;
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'post-form') return;
    e.preventDefault();
    const go = $('#post-go');
    if (!go || go.dataset.busy || !canPost()) return;
    go.dataset.busy = '1';
    go.disabled = true;
    try {
      const { post } = await api('POST', '/api/creator/posts', { body: typed });
      // 過場開始前先清空發文框：不然框裡的舊字和提示文字會在過場裡疊在一起
      typed = '';
      const box = $('#post-body');
      if (box) box.value = '';
      await morph(() => { info.posts.items = [post, ...info.posts.items]; render(); }, { flat: true });
      toast('貼文已發佈');
    } catch (err) {
      toast(err.message);
      const g = $('#post-go');
      if (g) { delete g.dataset.busy; g.disabled = !charCount(typed) || charCount(typed) > POST_MAX; }
    }
  });
  document.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-post-del]');
    if (del && canPost()) {
      if (del.dataset.busy) return;
      if (!del.classList.contains('is-armed')) {
        del.classList.add('is-armed');
        del.textContent = '再按一次刪除';
        clearTimeout(del._disarm);
        del._disarm = setTimeout(() => { del.classList.remove('is-armed'); del.textContent = '刪除'; }, 3000);
        return;
      }
      clearTimeout(del._disarm);
      del.dataset.busy = '1';
      const pid = del.dataset.postDel;
      try {
        await api('DELETE', '/api/creator/posts/' + encodeURIComponent(pid));
        // pt-del：這一次是刪除，刪掉的那一則先淡掉，下面的才往上補（page.css）
        document.documentElement.classList.add('pt-del');
        await morph(() => { info.posts.items = info.posts.items.filter((p) => p.id !== pid); render(); }, { flat: true });
        document.documentElement.classList.remove('pt-del');
        toast('貼文已刪除');
      } catch (err) { delete del.dataset.busy; toast(err.message); }
      return;
    }
    const more = e.target.closest('#post-more');
    if (more && info && info.posts && info.posts.next) {
      if (more.dataset.busy) return;
      more.dataset.busy = '1';
      try {
        const r = await api('GET', `/api/creators/${encodeURIComponent(id)}/posts?cursor=${encodeURIComponent(info.posts.next)}`);
        await morph(() => { info.posts = { items: [...info.posts.items, ...r.items], next: r.next }; render(); }, { flat: true });
      } catch (err) { delete more.dataset.busy; toast(err.message); }
    }
  });

  /* ---------- 送出需求（業主版-FR-026，規格第 7.2 節） ----------
     客製影片卡的「提出需求」長出來的視窗（和付款視窗同一種外框與過渡：從按鈕展開，關掉縮回按鈕）：
       「想要什麼」：最多 1,000 字，下面寫「還能寫 N 字」（照後台算字的方式，club-store.js 的 postText）
       「預算」：選填，寫美元；送給後台的一律是分的整數（數字，不是文字）。低於起價時欄位下面寫「低於起價 US$x，創作者可能婉拒」
       白色「送出」→ 完成的畫面：「已送出」、白色「到『我的』看回覆」、文字按鈕「關閉」。錯誤照後台的字寫（例如進行中的需求滿了，409）。
     沒登入：先開註冊視窗（openAuth 的原因 custom），登入之後 shell.js 的「登入後接著做」替他再按一次「提出需求」。
     需求是使用者打的字：只放在欄位的值與 esc 過的文字裡，不當成 HTML。 */
  const ASK_MAX = 1000;
  const askChars = (s) => [...String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()].length;
  // 預算：美元 → 分的整數。空的是 null；格式不對是 NaN（最多兩位小數）
  const budgetOf = (s) => { const t = String(s || '').trim().replace(/,/g, ''); if (!t) return null; const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : NaN; };
  const leftText = (left) => (left >= 0 ? `還能寫 ${num(left)} 字` : `超過 ${num(-left)} 字`);
  // 預算低於起價（填了、格式對、而且比起價低）
  const lowBudget = () => { const c = budgetOf(ask.budget), min = info && info.custom ? info.custom.min : 0; return c != null && c > 0 && min > 0 && c < min; };
  let ask = null;   // 開著的需求視窗：{ trigger 按下去的按鈕, focus, text, budget, busy, err, done 已送出, dirty 關掉時要照新的數字重畫卡片 }
  function askHtml() {
    const cu = info.custom, name = info.creator.name;
    if (ask.done) return `<h2 id="ask-title">已送出</h2>
      <p class="sheet__lead">${esc(name)} 回覆報價之後，在『我的』看得到；看過報價再決定要不要付款。</p>
      <a class="btn btn--primary btn--block" id="ask-mine" href="wallet.html#custom">到『我的』看回覆</a>
      <button class="text-btn ask__close" id="ask-close" type="button" data-ask-close>關閉</button>`;
    const left = ASK_MAX - askChars(ask.text), low = lowBudget();
    return `<h2 id="ask-title">提出需求</h2>
      <p class="sheet__lead">給 ${esc(name)} 的客製影片${cu.min > 0 ? ` · ${esc(SITE.money(cu.min))} 起` : ''}。創作者報價之後，再決定要不要付款。</p>
      <form id="ask-form" novalidate>
        <label class="field"><span>想要什麼</span><textarea id="ask-text" rows="5" placeholder="想看什麼內容、多長、什麼時候要">${esc(ask.text)}</textarea>
          <small class="ask__left${left < 0 ? ' is-over' : ''}" id="ask-left" aria-live="polite">${leftText(left)}</small></label>
        <label class="field"><span>預算<i>選填 · ${esc(SITE.currency.symbol || SITE.currency.code)}</i></span><input id="ask-budget" inputmode="decimal" autocomplete="off" placeholder="例如 50" value="${esc(ask.budget)}">
          <small class="ask__low${low ? ' is-on' : ''}" id="ask-low" aria-live="polite"><span>低於起價 ${esc(SITE.money(cu.min))}，創作者可能婉拒</span></small></label>
        <p class="sheet__err" id="ask-error" role="alert"${ask.err ? '' : ' hidden'}>${esc(ask.err)}</p>
        <button class="btn btn--primary btn--block" id="ask-go" type="submit"${left < ASK_MAX && left >= 0 && !ask.busy ? '' : ' disabled'}>送出</button>
      </form>`;
  }
  async function openAsk(btn) {
    if (ask || $('#ask-modal') || $('#pay-modal') || $('#auth-modal') || btn.dataset.busy) return;
    // 剛登入（「登入後接著做」替他按的這一下）：手上可能還是登入前那一份（沒有「我」），先重新要一次，再從新畫好的那一顆打開。
    // 重新要了之後是自己的頁面、已經滿了、客製影片關了：卡片上已經照實寫了，不打開
    if (!(info && info.me)) {
      btn.dataset.busy = '1';
      await load();
      delete btn.dataset.busy;
      const again = $('#custom-card [data-ask]:not(:disabled)');
      if (!again || !(info && info.me)) return;
      btn = again;
    }
    const cu = info.custom, me = info.me;
    if (!cu || !cu.on || me.mine || (me.custom || 0) >= cu.open || $('#ask-modal')) return;
    ask = { trigger: btn, focus: document.activeElement, text: '', budget: '', busy: false, err: '', done: false, dirty: false };
    const giveBack = lend(btn, 'sheet');   // 變化前：名字在按下去的按鈕上
    morph(() => {
      giveBack();                          // 變化後：名字回到視窗上
      $('#modal-root').innerHTML = `<div class="modal" id="ask-modal">
        <div class="modal__dim" data-ask-close></div>
        <div class="sheet panel ask" role="dialog" aria-modal="true" aria-labelledby="ask-title" tabindex="-1">
          <button class="sheet__x" data-ask-close aria-label="關閉">${ICON('x')}</button>
          <div id="ask-body">${askHtml()}</div>
        </div></div>`;
      const t = $('#ask-text');
      if (t) t.focus({ preventScroll: true });
    }, { flat: true });
  }
  // 錯誤寫在「送出」上面（視窗長高有過渡）
  function askErr(msg) {
    if (!ask) return;
    ask.err = msg || '';
    const el = $('#ask-error');
    if (el) morph(() => { el.textContent = ask.err; el.hidden = !ask.err; }, { flat: true });
  }
  async function sendAsk() {
    if (!ask || ask.busy || ask.done) return;
    const n = askChars(ask.text);
    if (!n || n > ASK_MAX) return;
    const budget = budgetOf(ask.budget);
    if (budget !== null && !(budget > 0)) { askErr('預算要是正的金額（最多兩位小數），或空著。'); return; }
    ask.busy = true;
    const go = $('#ask-go');
    if (go) go.disabled = true;
    const body = { creator: id, body: ask.text };
    if (budget !== null) body.budget = budget;   // 分的整數（數字）；沒填就不帶
    try {
      await api('POST', '/api/fan/custom', body);
      if (!ask) return;
      Object.assign(ask, { busy: false, done: true, err: '', dirty: true });
      if (info && info.me) info.me.custom = (info.me.custom || 0) + 1;   // 進行中的需求多一個：關掉之後卡片照新的數字畫（滿了換成停用的字）
      await morph(() => { const box = $('#ask-body'); if (box) box.innerHTML = askHtml(); }, { flat: true });
      const mine = $('#ask-mine');
      if (mine) mine.focus({ preventScroll: true });
    } catch (err) {
      if (!ask) return;
      ask.busy = false;
      // 後台說已經滿了、客製影片關了：卡片關掉視窗之後照實畫
      if (err.code === 'full' && info && info.me && info.custom) { info.me.custom = Math.max(info.me.custom || 0, info.custom.open); ask.dirty = true; }
      if (err.code === 'off' && info && info.custom) { info.custom.on = false; ask.dirty = true; }
      askErr(err.message);
      const g = $('#ask-go');
      if (g) g.disabled = err.code === 'full' || err.code === 'off';
    }
  }
  // 關掉：縮回卡片上的「提出需求」（卡片照新的樣子重畫過就縮回新的那一顆）
  function closeAsk() {
    const modal = $('#ask-modal');
    if (!modal || !ask) return Promise.resolve();
    const { trigger, focus, dirty } = ask;
    let giveBack = () => {};
    const done = morph(() => {
      modal.remove();
      if (dirty) render();
      const target = [$('#custom-card [data-ask]'), trigger].find(shown);
      giveBack = lend(target, 'sheet');
      ask = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack());   // vt-close：縮回去時的淡出節奏和展開時相反（glass.css）
    if (focus && focus.isConnected) focus.focus({ preventScroll: true });
    return done;
  }
  document.addEventListener('click', (e) => {
    if (!$('#ask-modal')) return;
    if (e.target.closest('[data-ask-close]')) { e.preventDefault(); closeAsk(); }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'ask-form') return;
    e.preventDefault();
    sendAsk();
  });
  document.addEventListener('input', (e) => {
    if (!ask || ask.done) return;
    if (e.target.id === 'ask-text') {
      ask.text = e.target.value;
      const left = ASK_MAX - askChars(ask.text), cnt = $('#ask-left'), go = $('#ask-go');
      if (cnt) { cnt.textContent = leftText(left); cnt.classList.toggle('is-over', left < 0); }
      if (go && !ask.busy) go.disabled = left === ASK_MAX || left < 0;
    }
    if (e.target.id === 'ask-budget') {
      ask.budget = e.target.value;
      // 低於起價的提示：慢慢展開、收起（樣式的過渡，打字時不做整個畫面的過場）
      const low = $('#ask-low');
      if (low) low.classList.toggle('is-on', lowBudget());
    }
    if (ask.err && (e.target.id === 'ask-text' || e.target.id === 'ask-budget')) askErr('');
  });
  // 視窗開著時：Esc 關掉；Tab 只在視窗裡面繞
  document.addEventListener('keydown', (e) => {
    const modal = $('#ask-modal');
    if (!modal) return;
    if (e.key === 'Escape') { closeAsk(); return; }
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('a[href], button, input, textarea')].filter((x) => shown(x) && !x.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  });

  // 登入、登出之後：我的方案與等級都不一樣了，重新要一次；片庫清單換過（鎖頭變了）就重畫。
  // 付款生效的那一次（quiet）由 afterPaid 自己換上新畫面
  // 側欄與手機底部的「創作者」亮起來：這一頁屬於創作者那一區（業主版-FR-003 查核點 4）
  const markNav = () => { document.querySelectorAll('[data-nav="creators"]').forEach((a) => a.classList.add('is-on')); Shell.placeInk(); };
  document.addEventListener('member:change', () => { markNav(); load(); });
  document.addEventListener('catalog:change', () => { if (!quiet) morph(render, { flat: true }); });

  let paints = 0;   // 畫布：第幾次收到草稿（「整個畫面一起換顏色」的記號，只有最後一次可以拿掉）
  if (CANVAS) {
    // 畫布裡的按鈕與連結都不會動（追蹤、選方案、點影片、站外連結）：在最外層先攔下來
    document.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, true);
    // 後台頁面（studio.html）把草稿送過來就重畫。打字的時候每改一次就送一次，所以直接換上，不做過場（要過場的那幾種見下面）
    addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.oo !== 'page') return;
      // images：圖片區塊用到的圖（代號 → 網址）；edit：編輯用的狀態（選了哪一塊…），畫完之後交給 site/js/page-edit.js（見 render）
      // fade：這一次是哪一塊加上或拿掉了底色（那一塊在過場裡舊的先淡出、新的再淡入，見 site/js/page-view.js）
      draft = { page: e.data.page, head: e.data.head || {}, images: e.data.images || {}, edit: e.data.edit || null, fade: typeof e.data.fade === 'string' ? e.data.fade : '' };
      // morph：放上封面、換頭像、加減搬移區塊這種一次到位的變化，要有過場（封面淡出來、區塊滑到新位置）；打字不用。
      // 過場等新的圖解開了才開始：不然圖的位置先空著，晚一點才跳出來
      // plain（查核點 4）：只換顏色、大小都不變的那幾種（套一組現成的顏色、區塊的底色從一個顏色換成另一個）。
      // 整個畫面一起從舊的顏色淡到新的：這一次每一塊都不用自己的形變名字（page-edit.css 的 pe-plain），不然各換各的，字會比底色先變
      // swap（查核點 5）：整份內容換掉（放棄草稿、把舊的版本放回草稿、載入最新的）。新舊兩份可能差很多（字、區塊、顏色都可能不一樣）：
      // 整張卡片舊的先淡出、新的再淡入，不疊在一起（page-edit.css 的 pe-swap）；等新的圖解開了才開始
      const root = document.documentElement, mine = ++paints;
      root.classList.toggle('pe-plain', !!e.data.plain);
      root.classList.toggle('pe-swap', !!e.data.swap);
      const settle = () => { if (mine === paints) root.classList.remove('pe-plain', 'pe-swap'); };
      if (e.data.swap) morph(async () => { render(); await Promise.all([...app.querySelectorAll('.cpage__cover img, .creator__avatar img, .cpic img')].map((im) => im.decode().catch(() => {}))); }, { flat: true }).then(settle);
      else if (e.data.plain) morph(render, { flat: true }).then(settle);
      else if (e.data.morph) morph(async () => { render(); await Promise.all([...app.querySelectorAll('.cpage__cover img, .creator__avatar img, .cpic img')].map((im) => im.decode().catch(() => {}))); }, { flat: true });
      else render();
    });
    if (parent !== window) parent.postMessage({ oo: 'ready' }, location.origin);
  }

  render();
  markNav();
  load();
})();
