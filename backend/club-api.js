/*
 * 會員制度的後台網址（業主版-FR-002）。資料一律用 JSON；改東西的請求一定要是 JSON（別的網站用表單偷送的會被擋下）
 * ------------------------------------------------------------
 * 任何人
 *   GET  /api/creators[?cursor]            創作者清單（正常的）
 *   GET  /api/creators/代號                 一位創作者：介紹、販售中的方案、最新的貼文；有登入的話多帶「我」：有沒有追蹤、持有的方案、忠誠等級
 *                                           方案的 month、year、life 是照收費方式的開關現在賣多少（不賣是 null），另外帶 sub（業主版-FR-026）
 *                                           custom：客製影片卡 { on 開著沒有, note 一句說明, min 起價（分）, open 一位粉絲最多幾個進行中的請求 }；
 *                                           me.custom：我在這位創作者那裡進行中的請求有幾個（業主版-FR-026）
 *   GET  /api/creators/代號/posts?cursor    更舊的貼文（業主版-FR-014；cursor 是上一批回傳的 next）
 *   GET  /api/pay/qr/檔名                   收款碼的圖片（業主版-FR-017，backend/pay-images.js）
 * 會員（要登入）
 *   GET  /api/fan/subs                      我持有的方案（每位創作者：現在用的、排在後面的）
 *   GET  /api/fan/follows                   我追蹤的創作者
 *   PUT/DELETE /api/fan/creators/代號/follow  追蹤、取消追蹤（免費）
 *   PUT  /api/fan/creators/代號/badge        { hidden } 藏起或顯示我在這位創作者那裡的徽章
 *   GET  /api/fan/creators/代號/level        我在這位創作者那裡的忠誠分數與等級
 *   GET  /api/fan/quote?plan=代號&term=month|year|life|upgrade   方案的問價（要付多少、從哪天到哪天；和開單同一份算法，見 backend/pay-store.js 的 quote）
 *   付款（業主版-FR-017，點數制作廢：買東西一律是開訂單、業主確認收款才生效，見 backend/pay-store.js）：
 *   GET  /api/fan/methods                   現在開著的收款方式（付款視窗的選項）與付款期限
 *   GET  /api/fan/video-quote?video=代號     單買影片的問價（照我的方案打折之後）
 *   POST /api/fan/orders                    開一張訂單 { kind: plan|video|tip|custom, plan, term | video | creator, amount, message, live | request, method, idem, expect }
 *                                           custom（客製影片，業主版-FR-026）：request 是請求代號，要是我的、已報價；金額 = 報價。
 *                                           報價變了或請求結束 → 409（code: request）；這個請求已經有一張待付款或等確認的訂單 → 409（code: taken）
 *   GET  /api/fan/orders[?open=1&cursor]    我的訂單（open：只看還沒結案的）。客製影片的訂單多帶 request: { id, status, body 需求的前 30 字, days }
 *   GET  /api/fan/orders/訂單號              一張訂單（付款視窗等確認時隔一陣子問一次）
 *   POST /api/fan/orders/訂單號/paid         { ref } 我已付款（ref：交易序號或付款人，選填）
 *   POST /api/fan/orders/訂單號/cancel       取消（還沒按「我已付款」的才可以）
 *   GET  /api/fan/videos                    我單買過的影片（客製影片不列在這裡）
 *   客製影片（業主版-FR-026，規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 6 節；backend/club-store.js 的 askCustom 那一段）：
 *   GET  /api/fan/custom[?cursor]           我的客製影片的請求（新的在前）：{ items: [{ id, body, budget, status, price, days, quoteNote, reason, deliverNote, 各個時間,
 *                                           creator: { id, name }, order: { id, status: open|claimed|expired } | null, video: { id, title, on } | null }], next }
 *   POST /api/fan/custom                    { creator, body, budget? } 送出需求（budget：分，可以空）→ { request }。
 *                                           客製影片關著 → 409（code: off）；進行中的已滿 → 409（code: full）
 *   POST /api/fan/custom/請求代號/cancel     取消（等回覆、已報價，而且沒有等業主確認的訂單）→ { request }；這個請求待付款、逾時的訂單同一批改成已取消
 * 創作者
 *   POST /api/creator/apply                 { name, about, payout } 申請成為創作者（業主核准後才開通）
 *   GET  /api/creator/me                    我的申請與創作者資料（已經是創作者時多帶全站規則 rules：價錢範圍、等級門檻）
 *                                           創作者資料多帶 sales（收費方式，完整一份）與 custom（客製影片的請求數 { pending, paid, all }，業主版-FR-026）
 *   以下要已經核准、沒有被停權：
 *   GET  /api/creator/sales                 收費方式：{ sales: { gate, single, custom, tiers, sub, note, min }, counts（影響說明的數字，見 club-store.js 的 salesInfo） }
 *   PUT  /api/creator/sales                 { gate?, single?, custom?, tiers?, sub?, note?, min? } 只改送來的欄位（業主版-FR-026），回傳和 GET 一樣
 *   PATCH /api/creator/profile              { payout } 收款資料（名稱與介紹改在「版面」裡，發佈才生效，業主版-FR-013）
 *   GET  /api/creator/page                  版面：現在編輯的這一份、發佈的那一份、差幾處、草稿的序號、規則（見 backend/page-store.js）
 *   PUT  /api/creator/page/draft            { page, seq, force? } 存草稿。別的分頁存過 → 409（code: stale）；被業主鎖住 → 423（code: locked）
 *   POST /api/creator/page/publish          { seq } 把存好的草稿發佈出去
 *   DELETE /api/creator/page/draft          { seq } 放棄草稿，回到發佈的那一份（業主版-FR-013 查核點 5）
 *   POST /api/creator/page/restore          { version, seq } 把之前發佈過的某一版放回草稿（最近 10 次；按發佈才生效）
 *   PUT  /api/creator/page/images?kind=avatar|cover|pic   上傳一張圖（內容就是圖片本身，不是 JSON；只收自己網站頁面送來的，見 backend/creator-images.js）
 *   GET/POST /api/creator/plans             列出（含停售的）、新增 { name, about, month, year, life, sub? }（sub：要不要用訂閱賣，沒帶 = 要；不要時只賣門檻費）
 *   PATCH /api/creator/plans/代號            改名稱、介紹、價錢、sub（沒帶 = 維持原本的）、停售（status: retired）或恢復
 *   PUT  /api/creator/plans/order           { ids } 方案由低到高的順序
 *   PUT  /api/creator/levels                { levels, names } 等級門檻（null = 用全站的）與名稱
 *   GET  /api/creator/videos                我的影片與公開程度；PATCH /api/creator/videos/代號 { visibility, minPlan, price }（price：單買的價錢，分；null = 不單賣）
 *                                           業主版-FR-026：visibility 多一種 custom（客製專屬）；已交付的客製影片多帶 delivered: { to 粉絲暱稱 }，不能再改（409）
 *   GET  /api/creator/fans[?offset]         我的支持者（暱稱、方案、等級、花了幾點；沒有信箱）
 *   GET  /api/creator/followers[?offset]    追蹤我的人（暱稱、開始追蹤的時間、目前的方案；沒有信箱；業主版-FR-015）
 *   GET  /api/creator/earnings              我的收入（總金額、抽成、實收、還沒結算的；分）
 *   GET  /api/creator/income[?cursor]       最近的每一筆收入（買了什麼、付多少、實收、打賞的留言；買的人只有暱稱，業主版-FR-017）
 *   POST /api/creator/posts                 { body } 發一則貼文（業主版-FR-014）；DELETE /api/creator/posts/代號 刪掉自己的一則
 *   客製影片（業主版-FR-026）：
 *   GET  /api/creator/custom[?cursor]       給我的請求（新的在前）：{ items: [{ id, body, budget, status, price, days, quoteNote, reason, deliverNote, 各個時間,
 *                                           fan: { name 只有暱稱 }, order: { status: open|claimed|expired } | null, requote 現在能不能改報價, video }], next,
 *                                           range: { min, max } 現在能報的價錢範圍（分） }
 *   POST /api/creator/custom/請求代號/quote   { price（分）, days（1～365）, note? } 報價，或改報價（已報價、而且這個請求沒有任何待付款、等確認、逾時的訂單）→ { request }
 *   POST /api/creator/custom/請求代號/decline { reason } 婉拒（原因必填，粉絲看得到）→ { request }；這個請求待付款、逾時的訂單同一批改成已取消
 *   GET  /api/creator/custom/請求代號/videos  可以交付的影片：{ items: [{ id, title, status: draft|published, visibility, thumb }] }
 *   POST /api/creator/custom/請求代號/deliver { video, note? } 交付（請求要是製作中）→ { request }。影片改成客製專屬（草稿順便上架），只有這位粉絲看得到
 * 業主（管理端，/api/admin/club/…，見 backend/admin.js；用 admin()）
 *   GET  /apps[?status&cursor]、POST /apps/代號/approve|reject { note }   創作者申請
 *   GET  /alerts[?status=open|all&cursor]、PUT /alerts/代號 { status: open|false|done, note }   偷偷下載預警的名單（業主版-FR-021）
 *   GET  /creators[?cursor]（每一位多帶 sales：開了哪幾種收費方式，只看）、PATCH /creators/代號 { status, commissionBp, name, about, payout }、GET /creators/代號/plans
 *   GET  /creators/代號/page（他的版面第幾版、放了哪些圖）、DELETE /creators/代號/page/images/圖片代號（拿掉一張圖，業主版-FR-013）
 *   PUT  /creators/代號/page/lock { locked, note }（鎖住／解鎖他的版面編輯）、POST /creators/代號/page/reset { note }（退回預設版面，說明必填；查核點 6）
 *   GET/PUT /rules                          全站規則（{ rules }；之前每位觀眾的等級先記下來，不會掉級）
 *   GET  /spends[?creator&member&cursor]、GET /members/代號（持有的方案與還沒結案的訂單）
 *   PATCH /videos/代號                      { creatorId, visibility, minPlan, price } 影片屬於誰、公開程度、單買的價錢（已交付的客製影片不能改，409；業主版-FR-026）
 *   付款（業主版-FR-017）：
 *     GET  /orders[?status=todo|open|claimed|paid|cancelled|rejected|expired|all&member&cursor]   訂單（todo：要處理的，等確認在前）
 *                                           客製影片的訂單多帶 request: { id, status, body 需求的前 30 字, days }（業主版-FR-026）
 *     POST /orders/訂單號/confirm { note }    確認收款（方案開始、影片解鎖、打賞送出；直播中的打賞送到那一間聊天室；客製影片的請求改成製作中）
 *     POST /orders/訂單號/reject { note }     退回（沒收到錢；原因一定要寫，觀眾看得到）
 *     POST /orders/訂單號/refund { note }     客製影片的訂單標成已退款（業主版-FR-026：請求要是製作中；原因必填，粉絲看得到；錢在網站外退）
 *                                           → { order, request: { id, status: 'refunded' } }。那筆花費作廢，訂單照舊是已生效
 *     GET  /pay、PUT /pay { pay }             收款方式的設定（三種，見 backend/pay-rules.js 的 DEFAULT_PAY）
 *     PUT  /pay/pic                           放一張收款碼的圖（內容就是圖片本身），回傳 { file, url }；按「儲存」之後設定裡才記著它
 *   原本的手動入點、點數帳本、儲值（point.example.com）的網址拿掉了：點數制作廢
 * 錯誤一律回 { error, field?, code? }；問價、開單的錯誤另外帶 price（現在的價錢）或 upgrade（升級要補多少）；
 * 版面的錯誤另外帶 seq（草稿現在的序號）或 note（業主鎖住時寫的說明）
 */
import { money } from './pay-rules.js';
import { ORDER_ID } from './pay-store.js';
import { hasBlock } from './page-rules.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
// block：版面裡哪一個區塊不合規（業主版-FR-013 查核點 3），畫面用它選到那一塊
const errorOf = (e) => json({ error: e.status ? e.message : '後台出錯了，請稍後再試。', field: e.field, code: e.code, price: e.price, upgrade: e.upgrade, seq: e.seq, note: e.note, block: e.block }, e.status || 500);

// images：創作者上傳的圖片（業主版-FR-013，backend/creator-images.js）；沒有接上 R2 儲存桶時是 null
// payImages：收款碼的圖片（業主版-FR-017，backend/pay-images.js）；沒有接上 R2 儲存桶時是 null
// announce(直播代號, { name, amount, text })：把確認收款的打賞送到那一場直播的聊天室（backend/app.js；沒在播就不送）。沒有直播功能時是 null
// point（業主版-FR-006 的儲值服務）不再有任何網址：點數制作廢（業主版-FR-017）。參數留著，backend/app.js 照樣傳進來
export function makeClubApi({ store, members, isAdmin, images = null, payImages = null, announce = null }) {
  const pic = (c, file) => (file ? `/cimg/${c.id}/${file}` : null);
  async function bodyOf(request) { try { return await request.json(); } catch { return {}; } }
  // 收費方式頁的數字多一項 plansBlock（業主版-FR-026）：發佈的版面有沒有方案區塊（還沒自訂過版面 = 原本固定的排法，一定有）。
  // 沒有的話觀眾在他的頁面上看不到方案卡（之後的客製影片卡也是），收費方式頁要寫出來
  async function salesOut(c, out) {
    const page = await store.publicPage(c);
    return { ...out, counts: { ...out.counts, plansBlock: !page || hasBlock(page, 'plans') } };
  }

  async function handle(request, url) {
    const path = url.pathname, method = request.method;
    // 上傳圖片是唯一不收 JSON 的網址（內容就是圖片本身）：它自己檢查來源與圖片的種類（backend/creator-images.js）
    const upload = method === 'PUT' && path === '/api/creator/page/images';
    if (method !== 'GET' && method !== 'HEAD' && !upload && !(request.headers.get('content-type') || '').includes('application/json')) return json({ error: '格式不對。' }, 415);
    try {
      /* ---------- 任何人 ---------- */
      // 收款碼的圖片（業主版-FR-017）
      const qr = path.match(/^\/api\/pay\/qr\/([\w.]+)$/);
      if (qr && (method === 'GET' || method === 'HEAD')) return payImages ? payImages.send(request, qr[1]) : new Response('not found', { status: 404 });
      if (path.startsWith('/api/pay/')) return json({ error: '沒有這個功能。' }, 404);
      if (path === '/api/creators' && method === 'GET') return json(await store.listCreators({ cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') }));
      const one = path.match(/^\/api\/creators\/(k[0-9a-f]{10})(\/posts)?$/);
      if (one && method === 'GET') {
        const c = await store.creatorById(one[1]);
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        if (!c || (c.status !== 'active' && !admin && !(me && me.id === c.member_id))) return json({ error: '沒有這位創作者。' }, 404);
        // 更舊的貼文（業主版-FR-014）：創作者頁按「看更早的貼文」。每一則多帶心情反應與留言數（業主版-FR-018）
        if (one[2]) {
          const older = await store.postsOf(c.id, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') });
          return json({ ...older, items: await store.postExtras(older.items, me ? me.id : null) });
        }
        // plans（業主版-FR-026）：販售中的方案，month、year、life 是照收費方式的開關「現在賣多少」（不賣是 null），另外帶 sub
        const out = { creator: { id: c.id, name: c.name, about: c.about, status: c.status, createdAt: c.created_at, tagline: c.tagline || '', avatar: pic(c, c.avatar), cover: pic(c, c.cover) }, plans: await store.viewerPlans(c.id) };
        // 自訂的版面（業主版-FR-013）：發佈過才有；沒有就是原本固定的排法。草稿不在這裡。
        // 唯一的例外是預覽（查核點 5）：創作者本人加 ?preview=1，拿到的是「草稿發佈之後的樣子」（名稱、頭像這些也換成草稿的），
        // 並多一個 preview: { draft 有沒有還沒發佈的草稿 }。別人加了這個參數沒有用，拿到的還是發佈的那一份
        const preview = !!me && me.id === c.member_id && url.searchParams.get('preview') === '1' ? await store.previewPage(c) : null;
        const page = preview ? preview.page : await store.publicPage(c);
        if (page) out.page = page;
        out.posts = await store.postsOf(c.id);   // 最新的幾則貼文（業主版-FR-014）
        out.posts.items = await store.postExtras(out.posts.items, me ? me.id : null);   // 每一則的心情反應與留言數（業主版-FR-018）
        if (preview) { if (preview.creator) Object.assign(out.creator, preview.creator); out.preview = { draft: preview.draft }; }
        // 客製影片卡（業主版-FR-026）：開著沒有、一句說明、起價（分）、一位粉絲最多幾個進行中的請求
        out.custom = await store.customOf(c);
        if (me) {
          const holding = (await store.holdingsOf(me.id)).find((h) => h.creator.id === c.id) || null;
          // custom：我在這位創作者那裡進行中的需求有幾個（等回覆、已報價、製作中；滿了畫面把「提出需求」換成停用的字）
          out.me = { following: (await store.followsOf(me.id)).includes(c.id), holding, level: await store.fanOf(me.id, c.id), mine: me.id === c.member_id, custom: await store.customOpenOf(me.id, c.id) };
        }
        return json(out);
      }

      const me = await members.memberOf(request);
      if (!me) return json({ error: '請先登入。' }, 401);
      const body = method === 'GET' || upload ? {} : await bodyOf(request);   // 上傳的內容是圖片，不能當 JSON 讀掉

      /* ---------- 會員 ---------- */
      if (path.startsWith('/api/fan/')) {
        const sub = path.slice('/api/fan'.length);
        if (sub === '/subs' && method === 'GET') return json({ items: await store.holdingsOf(me.id) });
        if (sub === '/follows' && method === 'GET') return json({ items: await store.followsOf(me.id) });
        const f = sub.match(/^\/creators\/(k[0-9a-f]{10})\/(follow|badge|level)$/);
        if (f && f[2] === 'follow' && (method === 'PUT' || method === 'DELETE')) { await store.setFollow(me.id, f[1], method === 'PUT'); return json({ ok: true, following: method === 'PUT' }); }
        if (f && f[2] === 'badge' && method === 'PUT') { await store.setBadgeHidden(me.id, f[1], !!body.hidden); return json({ ok: true }); }
        if (f && f[2] === 'level' && method === 'GET') return json(await store.fanOf(me.id, f[1]));
        if (sub === '/quote' && method === 'GET') return json(await store.quote(me.id, { planId: String(url.searchParams.get('plan') || ''), term: String(url.searchParams.get('term') || '') }));
        /* 付款（業主版-FR-017） */
        if (sub === '/methods' && method === 'GET') return json(await store.payMethods());
        if (sub === '/video-quote' && method === 'GET') return json(await store.videoQuote(me.id, String(url.searchParams.get('video') || '')));
        if (sub === '/orders' && method === 'POST') return json(await store.createOrder(me.id, body));
        if (sub === '/orders' && method === 'GET') return json(await store.myOrders(me.id, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit'), open: url.searchParams.get('open') === '1' }));
        const o = sub.match(/^\/orders\/([0-9A-Z]{9})(?:\/(paid|cancel))?$/);
        if (o && ORDER_ID.test(o[1])) {
          if (!o[2] && method === 'GET') return json(await store.orderFor(me.id, o[1]));
          if (o[2] === 'paid' && method === 'POST') return json(await store.claimOrder(me.id, o[1], { ref: body.ref }));
          if (o[2] === 'cancel' && method === 'POST') return json(await store.cancelOrder(me.id, o[1]));
        }
        if (sub === '/videos' && method === 'GET') return json({ items: await store.boughtOf(me.id) });
        /* 客製影片（業主版-FR-026，backend/club-store.js 的 askCustom 那一段） */
        if (sub === '/custom' && method === 'GET') return json(await store.fanCustom(me.id, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') }));
        if (sub === '/custom' && method === 'POST') return json(await store.askCustom(me.id, body));
        const cq = sub.match(/^\/custom\/(q[0-9a-f]{10})\/cancel$/);
        if (cq && method === 'POST') return json(await store.cancelCustom(me.id, cq[1]));
        return json({ error: '沒有這個功能。' }, 404);
      }

      /* ---------- 創作者 ---------- */
      if (path.startsWith('/api/creator/')) {
        const sub = path.slice('/api/creator'.length);
        if (sub === '/apply' && method === 'POST') return json({ id: await store.applyCreator(me.id, body) });
        // 已經是創作者時多帶全站規則（業主版-FR-003 查核點 5）：創作者後台的表單寫出價錢範圍、等級門檻能調多少
        if (sub === '/me' && method === 'GET') { const out = await store.myCreator(me.id); if (out.creator) out.rules = await store.clubRules(); return json(out); }
        const c = await store.creatorOfMember(me.id);
        if (!c) return json({ error: '你還不是創作者。' }, 403);
        if (c.status !== 'active') return json({ error: '你的創作者身分目前被停權。' }, 403);
        // 只收收款資料：名稱與介紹改在「版面」裡、發佈才生效（業主版-FR-013），所以被業主鎖住版面時真的改不了
        if (sub === '/profile' && method === 'PATCH') { await store.updateCreator(c.id, { payout: body.payout }); return json(await store.myCreator(me.id)); }
        if (sub === '/page' && method === 'GET') return json(await store.editorPage(c));
        if (sub === '/page/draft' && method === 'PUT') return json(await store.saveDraft(c, { page: body.page, seq: body.seq, force: body.force === true }));
        if (sub === '/page/publish' && method === 'POST') {
          const out = await store.publishPage(c, { seq: body.seq });
          // 發佈之後順手清掉沒人用的圖（換掉的頭像、封面）。清不掉不影響發佈，下一次再清
          if (images) await images.gc(c.id).catch(() => {});
          return json(out);
        }
        // 放棄草稿、把舊的版本放回草稿（查核點 5）：原本草稿裡用的圖可能沒有人用了，一樣順手清
        if (sub === '/page/draft' && method === 'DELETE') {
          const out = await store.discardDraft(c, { seq: body.seq });
          if (images) await images.gc(c.id).catch(() => {});
          return json(out);
        }
        if (sub === '/page/restore' && method === 'POST') {
          const out = await store.restoreVersion(c, { version: body.version, seq: body.seq });
          if (images) await images.gc(c.id).catch(() => {});
          return json(out);
        }
        if (upload) {
          if (!images) return json({ error: '這個網站還沒有接上放圖片的地方。' }, 503);
          return json(await images.save(c, String(url.searchParams.get('kind') || ''), request, url.origin));
        }
        // 收費方式（業主版-FR-026）：開關與影響說明的數字。只改送來的欄位；被停權的創作者走不到這裡（上面已經擋掉）
        if (sub === '/sales' && method === 'GET') return json(await salesOut(c, await store.salesInfo(c.id)));
        if (sub === '/sales' && method === 'PUT') return json(await salesOut(c, await store.setSales(c.id, body)));
        if (sub === '/plans' && method === 'GET') return json({ items: await store.listPlans(c.id, { everything: true }) });
        if (sub === '/plans' && method === 'POST') { const id = await store.createPlan(c.id, body); return json({ id, items: await store.listPlans(c.id, { everything: true }) }); }
        if (sub === '/plans/order' && method === 'PUT') { await store.orderPlans(c.id, body.ids); return json({ items: await store.listPlans(c.id, { everything: true }) }); }
        const p = sub.match(/^\/plans\/(p[0-9a-f]{10})$/);
        if (p && method === 'PATCH') { await store.updatePlan(c.id, p[1], body); return json({ items: await store.listPlans(c.id, { everything: true }) }); }
        if (sub === '/levels' && method === 'PUT') { await store.setCreatorLevels(c.id, { levels: body.levels ?? null, names: body.names ?? null }); return json(await store.myCreator(me.id)); }
        if (sub === '/videos' && method === 'GET') return json({ items: await store.videosOf(c.id) });
        const v = sub.match(/^\/videos\/([0-9a-f]{12})$/);
        if (v && method === 'PATCH') { await store.setVideoAccess(v[1], { visibility: body.visibility, minPlan: body.minPlan, price: body.price }, { byCreator: c.id }); return json({ items: await store.videosOf(c.id) }); }
        if (sub === '/fans' && method === 'GET') return json(await store.fansOf(c.id, { offset: url.searchParams.get('offset'), limit: url.searchParams.get('limit') }));
        if (sub === '/followers' && method === 'GET') return json(await store.followersOf(c.id, { offset: url.searchParams.get('offset'), limit: url.searchParams.get('limit') }));
        if (sub === '/earnings' && method === 'GET') return json(await store.earningsOf(c.id));
        if (sub === '/income' && method === 'GET') return json(await store.incomeOf(c.id, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') }));
        // 貼文（業主版-FR-014）
        if (sub === '/posts' && method === 'POST') return json({ post: await store.createPost(c.id, body) });
        const t = sub.match(/^\/posts\/(t[0-9a-f]{10})$/);
        if (t && method === 'DELETE') { await store.removePost(c.id, t[1], me.id); return json({ ok: true }); }
        // 客製影片（業主版-FR-026）：給我的請求、報價與改報價、婉拒、可以交付的影片、交付。只有這位創作者本人（每一個都帶 c.id 查）
        if (sub === '/custom' && method === 'GET') return json(await store.creatorCustom(c.id, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') }));
        const cr = sub.match(/^\/custom\/(q[0-9a-f]{10})\/(quote|decline|videos|deliver)$/);
        if (cr && cr[2] === 'quote' && method === 'POST') return json(await store.quoteCustom(c.id, cr[1], body));
        if (cr && cr[2] === 'decline' && method === 'POST') return json(await store.declineCustom(c.id, cr[1], body, me.id));
        if (cr && cr[2] === 'videos' && method === 'GET') return json(await store.deliverableVideos(c.id, cr[1]));
        if (cr && cr[2] === 'deliver' && method === 'POST') return json(await store.deliverCustom(c.id, cr[1], body));
        return json({ error: '沒有這個功能。' }, 404);
      }
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return errorOf(e);
    }
  }

  // 業主的入口：backend/admin.js 已經確認是管理員、而且是 JSON；path 是 /club 後面那一段；actor 是誰在操作（會員代號，或用管理端密碼登入的 'admin'）
  async function admin(request, path, actor, url) {
    const method = request.method;
    const q = (k) => url.searchParams.get(k);
    try {
      // 收款碼的圖片（業主版-FR-017）：內容是圖片本身，不能當 JSON 讀（backend/admin.js 已經放行這一個網址、確認過是管理員）
      if (path === '/pay/pic' && method === 'PUT') {
        if (!payImages) return json({ error: '這個網站還沒有接上放圖片的地方。' }, 503);
        return json(await payImages.save(request));
      }
      const body = method === 'GET' ? {} : await bodyOf(request);
      if (path === '/apps' && method === 'GET') return json(await store.listApps({ status: q('status') || 'pending', cursor: q('cursor'), limit: q('limit') }));
      // 偷偷下載預警的名單（業主版-FR-021，backend/alert-store.js）：看（?status=open 沒處理的｜all 全部）、標「誤判」「已處理」或改回「沒處理」
      if (path === '/alerts' && method === 'GET') return json(await store.listAlerts({ status: q('status') || 'open', cursor: q('cursor'), limit: q('limit') }));
      const al = path.match(/^\/alerts\/(g[0-9a-f]{10})$/);
      if (al && method === 'PUT') return json({ ok: true, alert: await store.markAlert(al[1], { status: body.status, note: body.note }) });
      const a = path.match(/^\/apps\/(a[0-9a-f]{10})\/(approve|reject)$/);
      if (a && method === 'POST') { const creatorId = await store.decideApp(a[1], { approve: a[2] === 'approve', note: body.note, actor }); return json({ ok: true, creatorId }); }
      if (path === '/creators' && method === 'GET') return json(await store.listCreators({ cursor: q('cursor'), limit: q('limit'), admin: true }));
      // 創作者的版面（業主版-FR-013 查核點 6）：鎖住／解鎖編輯、退回預設版面
      const tool = path.match(/^\/creators\/(k[0-9a-f]{10})\/page\/(lock|reset)$/);
      if (tool) {
        const who = await store.creatorById(tool[1]);
        if (!who) return json({ error: '沒有這位創作者。' }, 404);
        if (tool[2] === 'lock' && method === 'PUT') return json(await store.lockPage(who, { locked: body.locked === true, note: body.note }));
        if (tool[2] === 'reset' && method === 'POST') return json(await store.resetPage(who, { note: body.note }));
        return json({ error: '沒有這個功能。' }, 404);
      }
      // 創作者的版面與圖片（業主版-FR-013）：看他放了哪些圖、拿掉一張
      const pg = path.match(/^\/creators\/(k[0-9a-f]{10})\/page(?:\/images\/(i[0-9a-f]{10}))?$/);
      if (pg) {
        const who = await store.creatorById(pg[1]);
        if (!who) return json({ error: '沒有這位創作者。' }, 404);
        if (!pg[2] && method === 'GET') return json(await store.adminPage(who));
        if (pg[2] && method === 'DELETE') {
          if (!images) return json({ error: '這個網站還沒有接上放圖片的地方。' }, 503);
          await images.takedown(who.id, pg[2], actor);
          return json(await store.adminPage(await store.creatorById(who.id)));
        }
        return json({ error: '沒有這個功能。' }, 404);
      }
      const c = path.match(/^\/creators\/(k[0-9a-f]{10})(\/plans)?$/);
      if (c && !c[2] && method === 'PATCH') { await store.updateCreator(c[1], body, { admin: true }); return json({ ok: true }); }
      if (c && c[2] && method === 'GET') return json({ items: await store.listPlans(c[1], { everything: true }) });
      if (path === '/rules' && method === 'GET') return json({ rules: await store.clubRules() });
      if (path === '/rules' && method === 'PUT') return json({ rules: await store.setClubRules(body.rules) });
      /* 付款（業主版-FR-017） */
      if (path === '/orders' && method === 'GET') return json(await store.adminOrders({ status: q('status') || 'todo', cursor: q('cursor'), limit: q('limit'), member: q('member') }));
      const ord = path.match(/^\/orders\/([0-9A-Z]{9})\/(confirm|reject|refund)$/);
      if (ord && ORDER_ID.test(ord[1]) && method === 'POST') {
        if (ord[2] === 'reject') return json(await store.rejectOrder(ord[1], { actor, note: body.note }));
        // 客製影片的訂單標成已退款（業主版-FR-026，backend/pay-store.js 的 refundCustom）：請求要還是製作中，原因必填
        if (ord[2] === 'refund') return json(await store.refundCustom(ord[1], { actor, note: body.note }));
        const out = await store.confirmOrder(ord[1], { actor, note: body.note });
        // 直播中的打賞：送到那一間聊天室（沒在播就不送；送不出去不影響確認，錢與收入已經記好了）
        if (!out.repeat && out.order.kind === 'tip' && out.order.live && announce) {
          const R = await store.clubRules();
          await Promise.resolve(announce(out.order.live, { name: out.order.member.name, amount: money(out.order.amount, R.currency), text: out.order.message })).catch(() => {});
        }
        return json(out);
      }
      if (path === '/pay' && method === 'GET') return json({ pay: await store.paySettings() });
      if (path === '/pay' && method === 'PUT') {
        const { pay, dropped } = await store.setPaySettings(body.pay);
        if (payImages) await payImages.drop(dropped);
        return json({ pay });
      }
      if (path === '/spends' && method === 'GET') return json(await store.spendsOf({ creatorId: q('creator'), memberId: q('member'), cursor: q('cursor'), limit: q('limit') }));
      const m = path.match(/^\/members\/(m[0-9a-f]{10})$/);
      if (m && method === 'GET') return json({ holdings: await store.holdingsOf(m[1]), orders: (await store.adminOrders({ status: 'todo', member: m[1] })).items });
      const v = path.match(/^\/videos\/([0-9a-f]{12})$/);
      if (v && method === 'PATCH') { await store.setVideoAccess(v[1], { creatorId: body.creatorId, visibility: body.visibility, minPlan: body.minPlan, price: body.price }); return json({ ok: true }); }
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return errorOf(e);
    }
  }

  return { handle, admin };
}

// 會員制度的網址開頭：backend/app.js 用它決定要不要交給這裡（要排在 /api/me/ 之前）
export const isClubPath = (p) => p === '/api/creators' || p.startsWith('/api/creators/') || p.startsWith('/api/fan/') || p.startsWith('/api/creator/') || p.startsWith('/api/pay/');
