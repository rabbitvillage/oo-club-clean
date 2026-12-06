/*
 * 付款系統的資料存取（業主版-FR-017）：收款方式的設定、訂單、確認收款、買過的影片、創作者的每一筆收入
 * ------------------------------------------------------------
 * 由 backend/store.js 併進去，用它的資料庫小工具（q、all、one、run、batch、hex、fail），會員制度的部分用 club（backend/club-store.js）。
 * 錢怎麼算交給 backend/pay-rules.js；方案的時段怎麼排照舊交給 backend/club-rules.js。規格：Docs/plan/業主交付版-付款系統規格.md。
 *
 * 一張訂單的一生：
 *   createOrder  觀眾選好東西與付款方式 → 待付款（open）。價錢鎖住，要付的金額換成收款方式的貨幣、加上辨識尾數
 *   claimOrder   觀眾按「我已付款」（可以填交易序號）→ 等確認（claimed）
 *   confirmOrder 業主確認收款 → 已生效（paid）：記一筆花費（抽成＋實收）、方案開始、影片解鎖、打賞送出。之後的自動對帳也呼叫它
 *   rejectOrder  業主沒收到錢 → 已退回（rejected，要寫原因）
 *   cancelOrder  觀眾付款前取消 → 已取消（cancelled）
 *   超過付款期限還沒付：讀的時候當成逾時（expired）；開新訂單前順手把資料庫裡的改成 expired，讓出辨識尾數
 *
 * 確認收款怎麼保證不出錯（和原本扣點同一套做法，一批寫完，任何一步失敗整批不算）：
 *   - 同一張訂單按兩次：改狀態的那一句同時算 guard =「原本的狀態是不是還能確認」，不能就是 1，order_state 讓整批失敗；
 *     花費的編號是 'order:訂單號'，同一位會員只能有一筆（spends_idem）。兩道都擋，不會記兩次
 *   - 讀完持有的時段之後別的確認先寫了（同一位會員兩張訂單同時確認）：member_seq 的版本號對不上，member_fresh 讓整批失敗，重算一次
 *   - 同一支影片買兩次：video_buys 一個人一支只有一列，第二張確認時失敗，告訴業主要退回
 *   - 確認時照「開單時的價錢」再排一次時段：這段時間觀眾的狀況變了（另外買斷了、升級要補的變多了），就不讓確認，寫出原因
 * 不用 INSERT OR IGNORE / OR REPLACE 寫跟錢有關的資料（SQLite 的 IGNORE 連 CHECK 的失敗都會吞掉）；member_seq 的那一句只會撞到主鍵。
 */
import { quoteBuy, quoteUpgrade, split, MONTH, YEAR, salesOf, saleOf, shapeOf } from './club-rules.js';
import { payOf, payProblem, methodsOf, payAmount, money, bestOff, freeRank, discounted, tipChars, TIP_TEXT_MAX, TAIL_SLOTS, CONFIRMABLE, KINDS, OPEN, CLAIMED, PAID, EXPIRED } from './pay-rules.js';

const LENGTH = { month: MONTH, year: YEAR };
const TERMS = ['month', 'year', 'life', 'upgrade'];
// 訂單標題的買法（業主版-FR-026，規格第 4.5 節）。舊訂單存的是舊字（OLD_TERM），畫面顯示時在 view 換成新字
export const TERM_NAME = { month: '訂閱 30 天', year: '訂閱 365 天', life: '門檻費', upgrade: '升級補差價' };
const OLD_TERM = { month: '30 天', year: '365 天', life: '買斷' };
// 單片解鎖的影片沒有片名時的訂單標題（舊訂單存的是「單買影片」）
const NO_TITLE = '單片解鎖的影片', OLD_NO_TITLE = '單買影片';
// 給畫面的訂單標題：只換舊訂單的舊字（規格第 2.1 節，資料庫不改）。新的結尾「（訂閱 30 天）」「（門檻費）」對不上舊字，不會換第二次；
// 空的或奇怪的標題照原樣（不是文字就給空字串）
function titleOf(o) {
  const t = typeof o.title === 'string' ? o.title : '';
  if (o.kind === 'plan' && OLD_TERM[o.term] && t.endsWith(`（${OLD_TERM[o.term]}）`)) return t.slice(0, -`（${OLD_TERM[o.term]}）`.length) + `（${TERM_NAME[o.term]}）`;
  if (o.kind === 'video' && t === OLD_NO_TITLE) return NO_TITLE;
  return t;
}
// 訂單號：R 加 8 個字（數字與大寫英文，不用 I、L、O、U，抄寫不會看錯）。付款時要寫在備註裡，所以要短
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ORDER_ID = /^R[0-9A-HJKMNP-TV-Z]{8}$/;
const orderNo = () => 'R' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => CROCKFORD[b & 31]).join('');
const WHY = {
  covered: '你已經付過門檻費，永久持有這個方案或更高的方案。',
  upgrade: '你正在用比較低的方案，請用「升級」補差價，馬上換成這個方案。',
  'not-sold': '這個方案沒有這種買法。',
  nothing: '你現在沒有這位創作者的方案可以升級。',
  'not-higher': '要換的方案要比現在用的高。',
};
// 確認收款時才發現的情況（業主看的說明）
const LATE = {
  covered: '這位會員已經付過門檻費，永久持有這個方案或更高的方案（另一張訂單先確認了）。請退回這張並退款。',
  'not-sold': '這個方案沒有這種買法了。請退回這張並退款。',
  nothing: '這位會員現在沒有可以升級的方案了（原本的方案已經到期）。請退回這張並退款，請他重新買。',
  'not-higher': '這位會員現在用的方案已經比這個高了。請退回這張並退款。',
};
// 客製影片的訂單確認時，請求已經不是這張訂單付的那個樣子（業主版-FR-026）
const CUSTOM_LATE = '這個客製請求已經不是已報價，或報價改了。請退回這張並退款。';
// 客製影片的訂單跟著請求一起被取消了（創作者婉拒、觀眾取消請求、另一張訂單先確認了），業主又按確認（業主版-FR-026，規格第 10.2 節第 6 條：mismatch，寫出真正的原因）。
// 已取消的訂單不能退回，所以不寫「請退回這張」
const CUSTOM_CLOSED = {
  declined: '創作者已經婉拒這個客製請求，這張訂單跟著取消了，不能確認。觀眾如果其實已經付款，請在網站外退款。',
  cancelled: '觀眾已經取消這個客製請求，這張訂單跟著取消了，不能確認。觀眾如果其實已經付款，請在網站外退款。',
};
const CUSTOM_PAID_ELSEWHERE = '這個客製請求已經由另一張訂單付款了，這張跟著取消了，不能確認。觀眾如果也付了這一張，請在網站外退款。';
// 同一個請求有兩張訂單都付了（逾時的那張被確認時，另一張已經是等確認）：確認照樣成立，回應與管理端的訂單提示業主退回另一張並退款
const CUSTOM_TWICE = (ids) => `同一個請求還有一張等確認的訂單（${ids.join('、')}），請退回那一張並退款。`;
const CUSTOM_OTHER_PAID = '這個客製請求已經由另一張訂單付款了，這一張請退回並退款。';

const REQUEST_HEAD = 30;   // 客製影片的訂單帶需求的前幾個字（付款視窗、管理端的訂單列，業主版-FR-026）
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const iso = (t) => new Date(t).toISOString();
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
const isIdem = (s) => typeof s === 'string' && /^[\w-]{8,64}$/.test(s);
const pageSize = (n, dflt = 50) => Math.min(Math.max(Number(n) || dflt, 1), 200);
const cursorOf = (c) => { const m = String(c || '').match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z)\|(\d{1,18})$/); return m ? [m[1], Number(m[2])] : null; };
const pageOf = (rows, limit) => ({ items: rows.slice(0, limit), next: rows.length > limit ? `${rows[limit - 1].created_at}|${rows[limit - 1].rid}` : null });
const withField = (e, field) => Object.assign(e, { field });
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// 深層合併：業主的表單送來的是其中幾欄，其他沿用原本的
const merge = (a, b) => {
  if (b === undefined) return a;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
  const out = { ...(a && typeof a === 'object' && !Array.isArray(a) ? a : {}) };
  for (const k of Object.keys(b)) out[k] = merge(out[k], b[k]);
  return out;
};

export function makePayStore({ init, q, all, one, run, batch, hex, fail, clock, club }) {
  const now = () => iso(clock());
  const mismatch = (message) => Object.assign(fail(message, 409), { code: 'mismatch' });

  /* ---------- 收款方式 ---------- */
  async function paySettings() {
    await init();
    const r = await one("SELECT value FROM settings WHERE key = 'pay'");
    return payOf(parse(r && r.value));
  }
  // 存收款方式：送來的幾欄合進原本的設定，整份再檢查一次（打開了卻沒有圖或地址也擋下）。
  // 回傳 { pay 新的設定, dropped 不再用到的圖片檔名 }：API 那一層把 dropped 從儲存桶刪掉
  async function setPaySettings(body) {
    const old = await paySettings();
    const merged = merge(old, body && typeof body === 'object' ? body : {});
    const bad = payProblem(merged);
    if (bad) throw withField(fail(bad.message), bad.field);
    const next = payOf(merged);
    await run("INSERT INTO settings (key, value) VALUES ('pay', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
    const pics = (p) => [p.qr.wechat.img, p.qr.alipay.img, p.agent.img, ...Object.values(p.crypto.chains).map((x) => x.img)].filter(Boolean);
    const keep = new Set(pics(next));
    return { pay: next, dropped: pics(old).filter((f) => !keep.has(f)) };
  }
  // 給付款視窗的收款方式（只有開著的）。rate 是百萬分之一的整數：畫面先估一個「大約要付多少」，真正的金額開單時才算
  const pubMethod = (m) => ({ id: m.id, group: m.group, name: m.name, currency: m.currency, rate: m.rate, tail: m.tail, digits: m.digits,
    img: m.img ? `/api/pay/qr/${m.img}` : null, address: m.address || '', chain: m.chain || '', token: m.token || '', std: m.std || '', note: m.note || '' });
  async function payMethods() {
    const pay = await paySettings();
    return { expireMin: pay.expireMin, items: methodsOf(pay).filter((m) => m.on).map(pubMethod) };
  }

  /* ---------- 算價錢（開單與問價共用；只讀不寫） ---------- */
  // 這位會員現在在這位創作者那裡持有的最高等級（0 = 沒有）
  async function heldRank(memberId, creatorId) {
    const t = now();
    const r = await one('SELECT MAX(p.rank) AS rank FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = ? AND e.creator_id = ? AND e.void = 0 AND e.starts_at <= ? AND e.ends_at > ?', memberId, creatorId, t, t);
    return (r && r.rank) || 0;
  }
  const plansOf = async (creatorId) => (await all('SELECT id, rank, buy_off FROM plans WHERE creator_id = ?', creatorId)).map((p) => ({ id: p.id, rank: p.rank, buyOff: p.buy_off || 0 }));
  /*
   * 要買的東西 b：{ kind: 'plan', plan, term } | { kind: 'video', video } | { kind: 'tip', creator, amount, message, live } | { kind: 'custom', request }（客製影片，業主版-FR-026）
   * 回傳 { kind, creatorId, creatorName, price（分）, title, plan, term, video, live, message, request, quote（開單時記下來的報價） }
   * 開單（createOrder）與問價（quote、videoQuote）都呼叫這一份：收費方式的開關（業主版-FR-026）只在這裡擋一次，兩條網址一起生效
   */
  async function priced(memberId, b) {
    await init();
    const kind = String((b && b.kind) || '');
    if (!KINDS.includes(kind)) throw fail('沒有這種東西可以買。');
    const R = await club.clubRules();
    if (kind === 'plan') {
      const term = String(b.term || '');
      if (!TERMS.includes(term)) throw fail('沒有這種買法。');
      const p = await one('SELECT p.*, c.status AS creator_status, c.member_id AS owner, c.name AS creator_name, c.sales AS creator_sales FROM plans p JOIN creators c ON c.id = p.creator_id WHERE p.id = ?', String(b.plan || ''));
      if (!p || p.creator_status !== 'active') throw fail('沒有這個方案。', 404);
      if (p.status !== 'active') throw fail('這個方案已經停售。', 409);
      if (p.owner === memberId) throw fail('不能買自己的方案。', 409);
      const rows = await club.entitlementRows(memberId, p.creator_id);
      const t = clock();
      // 收費方式（業主版-FR-026）：照創作者的開關，這個方案現在每一種買法賣多少（club-rules.js 的 saleOf；不賣是 null）。
      // 算錢一律用它，不用資料表裡的 month_price（只賣門檻費的方案，那一格存的是門檻費）。不賣的買法 quoteBuy、quoteUpgrade 會回 not-sold
      const active = (await all("SELECT id, rank, status, sub_on, month_price, year_price, life_price FROM plans WHERE creator_id = ? AND status = 'active'", p.creator_id)).map(shapeOf);
      const plan = { id: p.id, rank: p.rank, ...saleOf(shapeOf(p), salesOf(parse(p.creator_sales), R), active) };
      const qt = term === 'upgrade' ? quoteUpgrade(rows, plan, t) : quoteBuy(rows, plan, term, t);
      if (qt.error) {
        // 要走升級時順便附上升級要補多少：只在升級有賣的時候（升級不賣就不附）
        const up = qt.error === 'upgrade' ? quoteUpgrade(rows, plan, t) : null;
        throw Object.assign(fail(WHY[qt.error] || '不能這樣買。', qt.status), { code: qt.error, ...(up && !up.error ? { upgrade: up.price } : {}) });
      }
      const made = term === 'upgrade' ? qt.rows : [qt.row];
      // 快照：開單時賣的價錢（不賣的是 null）；升級另外記走的路線 via（門檻費之間 life、訂閱剩餘天數 term），確認收款時照它重算、比對
      return { kind, creatorId: p.creator_id, creatorName: p.creator_name, price: qt.price, title: `${p.name}（${TERM_NAME[term]}）`, plan: p.id, term,
        quote: { month: plan.month, year: plan.year, life: plan.life, ...(qt.via ? { via: qt.via } : {}), schedule: made.map((r) => ({ plan: r.plan, term: r.term, start: iso(r.start), end: iso(r.end) })) } };
    }
    if (kind === 'video') {
      const v = await one('SELECT v.id, v.status, v.title, v.visibility, v.min_plan, v.price, v.creator_id, c.status AS creator_status, c.member_id AS owner, c.name AS creator_name, c.sales AS creator_sales FROM videos v LEFT JOIN creators c ON c.id = v.creator_id WHERE v.id = ?', String(b.video || ''));
      // 客製專屬（業主版-FR-026，規格第 6.4 節）：一律當作沒有這支影片（和不存在的代號一樣 404），不告訴別人它存在、已經上架
      if (!v || v.status !== 'published' || !v.creator_id || v.creator_status !== 'active' || v.visibility === 'custom') throw fail('沒有這支影片。', 404);
      if (v.price == null || (v.visibility !== 'plan' && v.visibility !== 'paid')) throw fail('這支影片沒有單賣。', 409);
      // 單片解鎖關著（業主版-FR-026）：不能開單、不能問價。買過的、持有「單片解鎖免費」方案的人照樣能看（那是 access.js 的 decide，不看開關）
      if (!salesOf(parse(v.creator_sales), R).single) throw fail('這位創作者現在不開放單片解鎖。', 409);
      if (v.owner === memberId) throw fail('不能買自己的影片。', 409);
      if (await one('SELECT 1 AS x FROM video_buys WHERE member_id = ? AND video_id = ?', memberId, v.id)) throw Object.assign(fail('你已經買過這支影片了。', 409), { code: 'owned' });
      const plans = await plansOf(v.creator_id);
      const held = await heldRank(memberId, v.creator_id);
      const need = v.visibility === 'plan' ? plans.find((p) => p.id === v.min_plan) : null;
      const fr = freeRank(plans);
      if ((need && held >= need.rank) || (fr != null && held >= fr)) throw Object.assign(fail('你的方案已經可以直接看這支影片了。', 409), { code: 'free' });
      const off = bestOff(plans, held);
      return { kind, creatorId: v.creator_id, creatorName: v.creator_name, price: discounted(v.price, off), title: v.title || NO_TITLE, video: v.id, quote: { base: v.price, off } };
    }
    if (kind === 'custom') {
      // 客製影片（業主版-FR-026，規格第 6.3 節「開單」）：只有提出的粉絲、創作者正常、請求是已報價。金額 = 報價（不允許 0 元，報價時已經擋過）。
      // 不看「客製影片」的開關：關掉只擋新的請求，已經報價的照樣能付款（規格第 3.2 節）。寫入時 createOrder 那一批的 guard 再查一次
      const r = /^q[0-9a-f]{10}$/.test(String(b.request || '')) ? await one('SELECT r.id, r.member_id, r.creator_id, r.status, r.price, r.days, c.status AS creator_status, c.name AS creator_name FROM custom_requests r JOIN creators c ON c.id = r.creator_id WHERE r.id = ?', String(b.request)) : null;
      if (!r || r.member_id !== memberId) throw fail('沒有這個請求。', 404);
      if (r.creator_status !== 'active') throw fail('這位創作者現在不開放付款。', 409);
      if (r.status !== 'quoted' || !(Number.isSafeInteger(r.price) && r.price > 0)) throw Object.assign(fail('這個請求的報價變了，或已經結束，請重新整理。', 409), { code: 'request' });
      return { kind, creatorId: r.creator_id, creatorName: r.creator_name, price: r.price, title: `給 ${r.creator_name} 的客製影片`, request: r.id, quote: { request: r.id, price: r.price, days: r.days } };
    }
    const c = await one('SELECT id, member_id, name, status FROM creators WHERE id = ?', String(b.creator || ''));
    if (!c || c.status !== 'active') throw fail('沒有這位創作者。', 404);
    if (c.member_id === memberId) throw fail('不能打賞給自己。', 409);
    const amount = Number(b.amount);
    if (!Number.isInteger(amount) || amount < R.tips.min || amount > R.tips.max) throw withField(fail(`打賞的金額要在 ${money(R.tips.min, R.currency)}～${money(R.tips.max, R.currency)} 之間。`), 'amount');
    const chars = tipChars(b.message);
    if (chars.length > TIP_TEXT_MAX) throw withField(fail(`留言最多 ${TIP_TEXT_MAX} 個字，現在是 ${chars.length} 個字。`), 'message');
    // 直播中的打賞：要是這位創作者自己的直播才記（確認收款之後送到那一間聊天室）
    const live = b.live ? await one('SELECT id FROM lives WHERE id = ? AND member_id = ?', String(b.live), c.member_id) : null;
    return { kind, creatorId: c.id, creatorName: c.name, price: amount, title: live ? '直播打賞' : '打賞', live: live ? live.id : null, message: chars.join(''), quote: {} };
  }
  // 單買影片的問價（播放頁按「單買」之前）：打折後的價錢、原價、折扣
  async function videoQuote(memberId, videoId) {
    const it = await priced(memberId, { kind: 'video', video: videoId });
    return { price: it.price, base: it.quote.base, off: it.quote.off, title: it.title, creator: { id: it.creatorId, name: it.creatorName } };
  }
  // 方案的問價（GET /api/fan/quote）：要付多少（分）、買了之後從哪天到哪天。
  // 業主版-FR-026：和開單呼叫同一份 priced（原本 backend/club-store.js 另有一份，拿掉了），回傳的樣子照舊 { price, term, schedule }
  async function quote(memberId, { planId, term }) {
    const it = await priced(memberId, { kind: 'plan', plan: planId, term });
    return { price: it.price, term: it.term, schedule: it.quote.schedule };
  }

  /* ---------- 訂單的樣子 ---------- */
  // 客製影片的訂單（業主版-FR-026）多讀它的請求：狀態、需求的開頭（多讀一個字，才知道要不要加「…」）、幾天交付、付款生效的是哪一張（request_order）。
  // video_hidden：訂單的影片現在是客製專屬，而這張訂單的主人沒有買到它（video_buys 沒有這一列）：給觀眾看的訂單不帶影片代號（規格第 6.4 節，別人一律當作不存在）
  const SELECT = `SELECT o.*, o.rowid AS rid, c.name AS creator_name, m.name AS member_name, m.email AS member_email,
      cr.status AS request_status, substr(cr.body, 1, ${REQUEST_HEAD + 1}) AS request_body, cr.days AS request_days, cr.order_id AS request_order,
      (o.video_id IS NOT NULL AND EXISTS (SELECT 1 FROM videos hv WHERE hv.id = o.video_id AND hv.visibility = 'custom')
        AND NOT EXISTS (SELECT 1 FROM video_buys hb WHERE hb.member_id = o.member_id AND hb.video_id = o.video_id)) AS video_hidden
    FROM orders o LEFT JOIN creators c ON c.id = o.creator_id LEFT JOIN members m ON m.id = o.member_id LEFT JOIN custom_requests cr ON cr.id = o.request_id`;
  const orderRow = (id) => one(`${SELECT} WHERE o.id = ?`, id);
  // 給觀眾看的一張訂單。收款方式照「現在的設定」：業主換了收款碼或地址，還沒付的人看到的是新的；被關掉了就寫出來（methodOn: false）
  function view(o, pay) {
    const m = o.method === 'free' ? null : methodsOf(pay).find((x) => x.id === o.method);
    const status = o.status === OPEN && Date.parse(o.expires_at) <= clock() ? EXPIRED : o.status;
    const qt = parse(o.quote) || {};
    return {
      id: o.id, kind: o.kind, title: titleOf(o), creator: { id: o.creator_id, name: o.creator_name || '' },
      plan: o.plan_id || null, term: o.term || null, video: (!Number(o.video_hidden) && o.video_id) || null, live: o.live_id || null, message: o.message || '',
      amount: o.amount, currency: o.currency,
      method: o.method === 'free' ? { id: 'free', group: 'free', name: '不用付款' } : m ? pubMethod(m) : { id: o.method, group: '', name: o.method },
      methodOn: o.method === 'free' || !!(m && m.on),
      pay: { amount: o.pay_amount, currency: o.pay_currency, tail: o.tail > 0 },
      status, ref: o.ref || '', note: o.note || '',
      createdAt: o.created_at, expiresAt: o.expires_at, claimedAt: o.claimed_at || null, decidedAt: o.decided_at || null,
      schedule: qt.schedule || null, base: qt.base ?? null, off: qt.off ?? null,
      // 客製影片的訂單（業主版-FR-026）：請求的代號、現在的狀態（refunded 已退款的訂單畫面寫灰色的「已退款」）、需求的開頭（前 30 字）、幾天交付
      ...(o.request_id ? { request: requestOf(o) } : {}),
    };
  }
  function requestOf(o) {
    const head = [...String(o.request_body || '')];
    return { id: o.request_id, status: o.request_status || null, body: head.length > REQUEST_HEAD ? head.slice(0, REQUEST_HEAD).join('') + '…' : head.join(''), days: o.request_days ?? null };
  }
  // 給業主看的：多了是誰買的（暱稱、信箱）、誰處理的、記下的那一筆花費。影片代號照實給（業主看得到客製專屬）。
  // notice（業主版-FR-026）：客製影片的請求已經由另一張訂單付款了，這一張還沒結案（觀眾付了兩次）→ 請業主退回這一張並退款
  const adminView = (o, pay) => ({ ...view(o, pay), video: o.video_id || null, member: { id: o.member_id, name: o.member_name || '', email: o.member_email || '' }, decidedBy: o.decided_by || null, spend: o.spend_id || null,
    ...(o.request_order && o.request_order !== o.id && CONFIRMABLE.includes(o.status) ? { notice: CUSTOM_OTHER_PAID } : {}) });

  /* ---------- 開單 ---------- */
  /*
   * b：要買的東西（見 priced）＋ method 收款方式、idem 這一筆的編號（付款視窗每次打開產生一個）、expect 畫面上給會員看的價錢。
   * expect 和現在算出來的不一樣（例如創作者剛改價）就不開單、回 409（code: price，附上新的價錢）。同一個 idem 再送一次，回傳第一次的那一張（repeat: true）
   * 要付 0 元的（例如升級剛好不用補錢）直接生效，不用付款
   */
  async function createOrder(memberId, b) {
    if (!isIdem(b && b.idem)) throw fail('少了這一筆的編號（idem）。');
    await init();
    const again = async () => { const o = await one(`${SELECT} WHERE o.member_id = ? AND o.idem = ?`, memberId, b.idem); return o ? { order: view(o, await paySettings()), repeat: true } : null; };
    const old = await again();
    if (old) return old;
    const it = await priced(memberId, b);
    if (b.expect !== undefined && b.expect !== null && Number(b.expect) !== it.price) throw Object.assign(fail('價錢變了，請重新確認一次。', 409), { code: 'price', price: it.price });
    const R = await club.clubRules(), pay = await paySettings();
    const t = clock(), id = orderNo();
    const free = it.price === 0;
    const m = free ? { id: 'free', currency: R.currency.code, tail: false } : methodsOf(pay).find((x) => x.id === String(b.method || ''));
    if (!m || (!free && !m.on)) throw withField(fail('這個付款方式現在沒有開放，請換一個。'), 'method');
    // 超過付款期限還沒付的，資料庫裡改成逾時：讓出辨識尾數
    await run("UPDATE orders SET status = 'expired' WHERE status = 'open' AND expires_at <= ?", iso(t));
    const insert = (amountText, tail) => q(`INSERT INTO orders (id, member_id, creator_id, kind, plan_id, term, video_id, live_id, request_id, message, title, amount, currency, method, pay_currency, pay_amount, tail, quote, status, idem, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    id, memberId, it.creatorId, it.kind, it.plan || null, it.term || null, it.video || null, it.live || null, it.request || null, it.message || '', it.title, it.price, R.currency.code,
    m.id, m.currency, amountText, tail, JSON.stringify(it.quote || {}), b.idem, iso(t), iso(t + pay.expireMin * 60000));
    // 客製影片（業主版-FR-026）：那一批先放檢查請求的那一句（還是已報價、報價還是這個金額、是他的），不對就是 custom_state；
    // 同一個請求同時只能有一張待付款或等確認的訂單（orders_request 唯一索引）
    const pre = it.kind === 'custom' ? [q("UPDATE custom_requests SET guard = CASE WHEN status = 'quoted' AND price = ? AND member_id = ? THEN 0 ELSE 1 END WHERE id = ?", it.price, memberId, it.request)] : [];
    // 同一個 idem 剛好同時送了兩次：回傳先寫進去的那一張
    const tryInsert = async (amountText, tail) => {
      try { await batch([...pre, insert(amountText, tail)]); return true; }
      catch (e) {
        if (/orders\.member_id, orders\.idem/.test(e.message)) return 'again';
        if (/orders\.method, orders\.pay_amount/.test(e.message)) return false;   // 辨識金額剛好被同時開的另一張用掉了
        if (/custom_state/.test(e.message)) throw Object.assign(fail('這個請求的報價變了，或已經結束，請重新整理。', 409), { code: 'request' });
        if (/orders\.request_id/.test(e.message)) return 'taken';   // 這個請求已經有一張待付款或等確認的訂單
        throw e;
      }
    };
    let got;
    if (free) got = await tryInsert('0.00', 0);
    else if (!m.tail) got = await tryInsert(payAmount(it.price, m.rate), 0);
    else {
      // 辨識尾數：避開同一個收款方式還在等付款、等確認的金額，從空的格子裡隨便挑一格（等確認的不在唯一索引裡，所以先查一次）
      const taken = new Set((await all("SELECT pay_amount FROM orders WHERE method = ? AND status IN ('open', 'claimed')", m.id)).map((r) => r.pay_amount));
      const open = [];
      for (let n = 1; n <= TAIL_SLOTS[m.digits]; n++) { const s = payAmount(it.price, m.rate, n, m.digits); if (!taken.has(s)) open.push([n, s]); }
      got = false;
      for (const [n, s] of shuffle(open).slice(0, 8)) { got = await tryInsert(s, n); if (got) break; }
      if (!got) throw fail('同一個金額等付款的訂單太多了，請過幾分鐘再試，或換一個付款方式。', 409);
    }
    if (got === 'again') return (await again()) || Promise.reject(fail('剛剛同時送了兩次，請重新整理再看一次。', 409));
    // 同一個 idem 同時送了兩次也可能先撞到這一條：有就回傳先寫進去的那一張
    if (got === 'taken') return (await again()) || Promise.reject(Object.assign(fail('這個請求已經有一張付款單了，請到『我的』接著付款。', 409), { code: 'taken' }));
    if (got === false) throw fail('剛剛同時有別的訂單用了同一個金額，請再試一次。', 409);
    if (free) { await confirmOrder(id, { actor: 'free', note: '不用付款，直接生效' }); }
    return { order: view(await orderRow(id), pay) };
  }

  /* ---------- 觀眾 ---------- */
  async function orderFor(memberId, id) {
    await init();
    const o = await orderRow(id);
    if (!o || o.member_id !== memberId) throw fail('沒有這張訂單。', 404);
    return { order: view(o, await paySettings()) };
  }
  // 我的訂單：新的在前。open：只看還沒結案的（待付款還沒逾時、等確認）
  async function myOrders(memberId, { cursor = null, limit, open = false } = {}) {
    await init();
    const n = pageSize(limit, 20), at = cursorOf(cursor), t = now();
    const where = ['o.member_id = ?'], args = [memberId];
    if (open) { where.push("(o.status = 'claimed' OR (o.status = 'open' AND o.expires_at > ?))"); args.push(t); }
    if (at) { where.push('(o.created_at < ? OR (o.created_at = ? AND o.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.rowid DESC LIMIT ?`, ...args, n + 1);
    const pay = await paySettings();
    const { items, next } = pageOf(rows, n);
    return { items: items.map((o) => view(o, pay)), next };
  }
  // 還沒結案的訂單有幾張（帳號選單「我的購買」旁邊的數字）
  async function openOrders(memberId) {
    await init();
    return (await one("SELECT COUNT(*) AS n FROM orders WHERE member_id = ? AND (status = 'claimed' OR (status = 'open' AND expires_at > ?))", memberId, now())).n;
  }
  // 我已付款：ref 是交易序號或付款人（選填）。逾時之後才付的也可以按（錢是事實，業主照樣可以確認）。等確認之後再按一次只會更新 ref
  async function claimOrder(memberId, id, { ref } = {}) {
    await init();
    const o = await orderRow(id);
    if (!o || o.member_id !== memberId) throw fail('沒有這張訂單。', 404);
    if (![OPEN, EXPIRED, CLAIMED].includes(o.status)) throw fail(o.status === PAID ? '這張訂單已經生效了。' : '這張訂單已經結案了。', 409);
    if (o.method === 'free') throw fail('這張訂單不用付款。', 409);
    try {
      await run("UPDATE orders SET status = 'claimed', ref = ?, claimed_at = COALESCE(claimed_at, ?) WHERE id = ? AND member_id = ? AND status IN ('open', 'expired', 'claimed')", clean(ref, 120), now(), id, memberId);
    } catch (e) {
      // 客製影片（業主版-FR-026）：逾時的那一張被按「我已付款」時，同一個請求已經有另一張待付款或等確認的訂單（orders_request 唯一索引）
      if (/orders\.request_id/.test(e.message)) throw fail('這個請求已經有另一張付款單了。', 409);
      throw e;
    }
    return { order: view(await orderRow(id), await paySettings()) };
  }
  // 取消：只有還沒按「我已付款」的可以取消（按了之後要等業主處理）
  async function cancelOrder(memberId, id) {
    await init();
    const o = await orderRow(id);
    if (!o || o.member_id !== memberId) throw fail('沒有這張訂單。', 404);
    if (o.status === CLAIMED) throw fail('你已經回報付款了，要等業主處理。', 409);
    if (o.status !== OPEN && o.status !== EXPIRED) throw fail('這張訂單已經結案了。', 409);
    await run("UPDATE orders SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE id = ? AND member_id = ? AND status IN ('open', 'expired')", now(), memberId, id, memberId);
    return { order: view(await orderRow(id), await paySettings()) };
  }
  // 買過的影片：影片代號、付了多少、什麼時候（片名由網站照片庫清單寫）。
  // 客製影片（業主版-FR-026）不列在這裡（在「我的 → 客製影片」那一段列）：客製專屬的、交付給請求的都不列。
  // 用 LEFT JOIN：資料庫裡已經刪掉的影片照舊列出（畫面寫「已經下架的影片」），和改之前一樣
  async function boughtOf(memberId) {
    await init();
    return (await all(`SELECT b.video_id, b.price, b.created_at, b.order_id FROM video_buys b LEFT JOIN videos v ON v.id = b.video_id
      WHERE b.member_id = ? AND (v.visibility IS NULL OR v.visibility <> 'custom')
        AND NOT EXISTS (SELECT 1 FROM custom_requests r WHERE r.video_id = b.video_id AND r.status = 'delivered')
      ORDER BY b.created_at DESC`, memberId))
      .map((r) => ({ video: r.video_id, price: r.price, at: r.created_at, order: r.order_id }));
  }
  async function boughtIds(memberId) { await init(); return new Set((await all('SELECT video_id FROM video_buys WHERE member_id = ?', memberId)).map((r) => r.video_id)); }

  /* ---------- 業主 ---------- */
  /*
   * status：todo 要處理的（等確認在前，再來是待付款還沒逾時的；最多 200 張，不分頁）、all 全部，或某一種狀態（分頁）。
   * member：只看某一位會員
   */
  async function adminOrders({ status = 'todo', cursor = null, limit, member = null } = {}) {
    await init();
    const t = now(), pay = await paySettings();
    if (status === 'todo') {
      const rows = await all(`${SELECT} WHERE (o.status = 'claimed' OR (o.status = 'open' AND o.expires_at > ?))${member ? ' AND o.member_id = ?' : ''} ORDER BY CASE o.status WHEN 'claimed' THEN 0 ELSE 1 END, o.created_at DESC LIMIT 200`, t, ...(member ? [member] : []));
      return { items: rows.map((o) => adminView(o, pay)), next: null };
    }
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = ['1 = 1'], args = [];
    if (status === EXPIRED) { where.push("(o.status = 'expired' OR (o.status = 'open' AND o.expires_at <= ?))"); args.push(t); }
    else if (status === OPEN) { where.push("o.status = 'open' AND o.expires_at > ?"); args.push(t); }
    else if (status && status !== 'all') { where.push('o.status = ?'); args.push(status); }
    if (member) { where.push('o.member_id = ?'); args.push(member); }
    if (at) { where.push('(o.created_at < ? OR (o.created_at = ? AND o.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    return { items: items.map((o) => adminView(o, pay)), next };
  }
  // 等確認的訂單有幾張（管理端側欄「會員制度」旁邊的數字）
  async function claimedCount() { await init(); return (await one("SELECT COUNT(*) AS n FROM orders WHERE status = 'claimed'")).n; }

  // 確認收款時要一起寫的東西：方案的時段、買過的影片；打賞不用多寫什麼。不能照原樣生效就丟出 mismatch（附原因）。by：按確認的人
  async function effectOf(o, t, spendId, R, by) {
    const at = iso(t);
    if (o.kind === 'tip') return { kind: 'tip', item: o.live_id || null, list: [], summary: { tip: true, live: o.live_id || null } };
    if (o.kind === 'custom') {
      // 客製影片（業主版-FR-026）：請求要還是已報價、報價還是這張訂單的金額（婉拒、取消、另一張先確認了、改了報價都不行）。
      // 寫入時這一句放在那一批的最後，guard 再查一次：讀完之後才變的，撞到 custom_state（confirmOrder 認得，不重試）
      const r = await one('SELECT id, status, price FROM custom_requests WHERE id = ?', o.request_id);
      if (!r || r.status !== 'quoted' || r.price !== o.amount) throw mismatch(CUSTOM_LATE);
      return { kind: 'custom', item: r.id, summary: { request: r.id },
        list: [q("UPDATE custom_requests SET status = 'paid', order_id = ?, paid_at = ?, updated_at = ?, guard = CASE WHEN status = 'quoted' AND price = ? THEN 0 ELSE 1 END WHERE id = ?", o.id, at, at, o.amount, r.id),
          // 同一個請求的其他待付款、逾時的訂單同一批改成已取消（寫法和婉拒、取消那一批一樣）：請求已經製作中，不能再留一張給觀眾付。
          // 等確認的不動（觀眾已經付了）：confirmOrder 回應時提示業主退回那一張並退款
          q("UPDATE orders SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE request_id = ? AND id <> ? AND status IN ('open', 'expired')", at, by, r.id, o.id)] };
    }
    if (o.kind === 'video') {
      // 開單之後這支影片改成客製專屬（交付給某個請求了，業主版-FR-026）：照原樣生效，買這張的人就看得到別人的客製影片
      const v = await one('SELECT visibility FROM videos WHERE id = ?', o.video_id);
      if (v && v.visibility === 'custom') throw mismatch('這支影片已經改成客製專屬，這張單片解鎖的訂單不能生效。請退回這張並退款。');
      return { kind: 'video', item: o.video_id, summary: { video: o.video_id },
        list: [q('INSERT INTO video_buys (member_id, video_id, creator_id, order_id, spend_id, price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', o.member_id, o.video_id, o.creator_id, o.id, spendId, o.amount, at)] };
    }
    const p = await one('SELECT id, rank FROM plans WHERE id = ?', o.plan_id);
    if (!p) throw mismatch('這個方案已經不存在。請退回這張並退款。');
    // 照開單時的價錢（quote 裡記的三種價錢）、現在的高低與持有的時段，再排一次。停售的方案照樣生效：觀眾付錢的時候它還在賣
    const snap = parse(o.quote) || {};
    const plan = { id: p.id, rank: p.rank, month: snap.month, year: snap.year ?? null, life: snap.life ?? null };
    const rows = await club.entitlementRows(o.member_id, o.creator_id);
    let qt;
    if (o.term === 'upgrade') {
      qt = quoteUpgrade(rows, plan, t);
      if (qt.error) throw mismatch(LATE[qt.error] || '這張升級的訂單現在不能生效。請退回這張並退款。');
      // 升級的路線變了（業主版-FR-026）：例如開單時手上是門檻費（門檻費之間的升級），確認前又買了比較高的訂閱、先被確認了。
      // 照原樣生效會把付了門檻費差價的人換成有期限的。舊訂單的快照沒有 via：不比對（照舊）
      if (snap.via && qt.via !== snap.via) throw mismatch('這段時間會員手上的方案變了，這張升級的訂單不能照原樣生效。請退回這張並退款，請他重新買。');
      // 開單到現在，剩下的天數只會變少、要補的只會變少；變多代表這段時間又續買了，照原本付的錢不夠
      if (qt.price > o.amount) throw mismatch(`這段時間會員的方案變了：現在升級要補 ${money(qt.price, R.currency)}，這張訂單只付了 ${money(o.amount, R.currency)}。請退回這張並退款，請他重新買。`);
    } else {
      qt = quoteBuy(rows, plan, o.term, t);
      // 開單之後才另外買了比較低的方案（先確認了）：這一張照付的錢給一段完整的時間，從現在開始，和低的那一段並行
      if (qt.error === 'upgrade') qt = { row: { plan: p.id, rank: p.rank, term: o.term, start: t, end: t + LENGTH[o.term], value: o.amount, length: LENGTH[o.term] } };
      else if (qt.error) throw mismatch(LATE[qt.error] || '這張訂單現在不能生效。請退回這張並退款。');
    }
    const made = o.term === 'upgrade' ? qt.rows : [qt.row];
    const list = [];
    if (qt.cut) {
      // 升級：正在用的那一段截斷在現在；剛好從現在才開始的直接取消
      const cut = rows.find((r) => r.id === qt.cut);
      list.push(cut && cut.start < t ? q('UPDATE entitlements SET ends_at = ?, cut_by = ? WHERE id = ?', at, spendId, qt.cut) : q('UPDATE entitlements SET void = 1, cut_by = ? WHERE id = ?', spendId, qt.cut));
    }
    for (const id of qt.voids || []) list.push(q('UPDATE entitlements SET void = 1, cut_by = ? WHERE id = ?', spendId, id));
    for (const r of made) list.push(q('INSERT INTO entitlements (id, member_id, creator_id, plan_id, term, starts_at, ends_at, length_ms, value, spend_id, void, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
      'e' + hex(), o.member_id, o.creator_id, r.plan, r.term, iso(r.start), iso(r.end), r.length, r.value, spendId, at));
    return { kind: 'plan-' + o.term, item: null, list, summary: { schedule: made.map((r) => ({ plan: r.plan, term: r.term, start: iso(r.start), end: iso(r.end) })) } };
  }
  /*
   * 確認收款（業主按的；之後的自動對帳也呼叫這一個）。回傳 { order, spend, effect }；同一張再確認一次回傳 { order, repeat: true }。
   * 方案從確認的這一刻開始算：付款到確認之間的時間不會被吃掉
   */
  async function confirmOrder(id, { actor, note } = {}) {
    for (let attempt = 0; ; attempt++) {
      await init();
      const o = await orderRow(id);
      if (!o) throw fail('沒有這張訂單。', 404);
      if (o.status === PAID) return { order: adminView(o, await paySettings()), repeat: true };
      // 客製影片的訂單跟著請求一起被取消了（婉拒、取消請求、另一張先確認了，業主版-FR-026）：mismatch（409），寫出真正的原因
      if (o.kind === 'custom' && o.status === 'cancelled' && o.request_status && o.request_status !== 'quoted') throw mismatch(CUSTOM_CLOSED[o.request_status] || CUSTOM_PAID_ELSEWHERE);
      if (!CONFIRMABLE.includes(o.status)) throw fail(o.status === 'cancelled' ? '觀眾已經取消了這張訂單，不能確認。' : '這張訂單已經退回，不能確認。', 409);
      const t = clock(), at = iso(t);
      const seq = ((await one('SELECT seq FROM member_seq WHERE member_id = ?', o.member_id)) || { seq: 0 }).seq;
      const R = await club.clubRules();
      const c = await one('SELECT commission_bp FROM creators WHERE id = ?', o.creator_id);
      const bp = c && c.commission_bp != null ? c.commission_bp : R.commissionBp;
      const { commission, net } = split(o.amount, bp);
      const spendId = 'o' + hex();
      const effect = await effectOf(o, t, spendId, R, clean(actor, 40));
      const list = [
        q('INSERT OR IGNORE INTO member_seq (member_id, seq, stale) VALUES (?, 0, 0)', o.member_id),
        // stale：讀的時候是第 seq 版，寫的時候已經不是 → stale = 1，member_fresh 讓整批失敗
        q('UPDATE member_seq SET stale = (seq <> ?), seq = seq + 1 WHERE member_id = ?', seq, o.member_id),
        // guard：原本的狀態不能確認（已經生效、取消、退回）就是 1，order_state 讓整批失敗
        q("UPDATE orders SET guard = (status NOT IN ('open', 'claimed', 'expired')), status = 'paid', spend_id = ?, note = ?, decided_at = ?, decided_by = ? WHERE id = ?", spendId, clean(note, 200), at, clean(actor, 40), id),
        // 單片解鎖的訂單：讀完之後這支影片才改成客製專屬（業主版-FR-026）→ order_state，照上面的辨識重試，重試時 effectOf 第一步就丟 mismatch
        q("UPDATE orders SET guard = 1 WHERE id = ? AND kind = 'video' AND EXISTS (SELECT 1 FROM videos WHERE id = orders.video_id AND visibility = 'custom')", id),
        q('INSERT INTO spends (id, member_id, creator_id, kind, plan_id, item_id, to_member, points, rate_bp, commission, net, idem, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)',
          spendId, o.member_id, o.creator_id, effect.kind, o.plan_id || null, effect.item, o.amount, bp, commission, net, 'order:' + o.id, at),
        ...effect.list,
      ];
      try {
        await batch(list);
      } catch (e) {
        if (/member_fresh/.test(e.message)) { if (attempt < 2) continue; throw Object.assign(fail('剛剛同時有別的確認，請再按一次。', 409), { code: 'busy' }); }
        // 客製影片的請求讀完之後變了（婉拒、取消、改報價、另一張先確認了，業主版-FR-026）：不重試
        if (/custom_state/.test(e.message)) throw mismatch(CUSTOM_LATE);
        // 同一張剛好同時按了兩次：回到上面，回傳先寫進去的那一次
        if (/order_state/.test(e.message) || /spends\.member_id, spends\.idem/.test(e.message)) { if (attempt < 2) continue; throw e; }
        if (/video_buys\.member_id, video_buys\.video_id/.test(e.message)) throw mismatch('這位會員已經買過這支影片了（另一張訂單先確認了）。請退回這張並退款。');
        throw e;
      }
      // 客製影片：同一個請求還有一張等確認的訂單（觀眾付了兩次；待付款、逾時的已經在那一批改成已取消）→ 確認照樣成立，
      // 回應附上那幾張（effect.claimed）與給業主的提示 notice：請退回那一張並退款（業主版-FR-026）
      const twice = o.kind === 'custom' ? (await all("SELECT id FROM orders WHERE request_id = ? AND id <> ? AND status = 'claimed'", o.request_id, id)).map((x) => x.id) : [];
      return { order: adminView(await orderRow(id), await paySettings()), spend: spendId, effect: twice.length ? { ...effect.summary, claimed: twice } : effect.summary, ...(twice.length ? { notice: CUSTOM_TWICE(twice) } : {}) };
    }
  }
  // 退回：業主沒收到錢（或要退款）。原因一定要寫，觀眾在「我的購買」看得到
  async function rejectOrder(id, { actor, note } = {}) {
    await init();
    const memo = clean(note, 200);
    if (!memo) throw withField(fail('退回一定要寫原因（觀眾看得到）。'), 'note');
    const o = await orderRow(id);
    if (!o) throw fail('沒有這張訂單。', 404);
    if (!CONFIRMABLE.includes(o.status)) throw fail(o.status === PAID ? '這張訂單已經生效了，不能退回。' : '這張訂單已經結案了。', 409);
    try {
      await run("UPDATE orders SET guard = (status NOT IN ('open', 'claimed', 'expired')), status = 'rejected', note = ?, decided_at = ?, decided_by = ? WHERE id = ?", memo, now(), clean(actor, 40), id);
    } catch (e) {
      if (/order_state/.test(e.message)) throw fail('這張訂單剛剛已經被處理了，請重新整理。', 409);
      throw e;
    }
    return { order: adminView(await orderRow(id), await paySettings()) };
  }

  /* ---------- 創作者的收入：最近的每一筆（打賞附留言）。買的人只給暱稱 ---------- */
  async function incomeOf(creatorId, { cursor = null, limit } = {}) {
    await init();
    const n = pageSize(limit, 30), at = cursorOf(cursor);
    const where = ['s.creator_id = ?'], args = [creatorId];
    if (at) { where.push('(s.created_at < ? OR (s.created_at = ? AND s.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`SELECT s.id, s.kind, s.points, s.commission, s.net, s.item_id, s.void, s.created_at, s.rowid AS rid, m.name AS buyer, o.title, o.message
      FROM spends s LEFT JOIN members m ON m.id = s.member_id LEFT JOIN orders o ON o.spend_id = s.id
      WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC, s.rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    // void：作廢的那一筆（客製影片交付之前業主標成已退款，業主版-FR-026）照樣列出，畫面標「已退款」；收入的四格數字不算它（club-store.js 的 earningsOf）
    return { items: items.map((r) => ({ kind: r.kind, title: r.title || '', amount: r.points, commission: r.commission, net: r.net, buyer: r.buyer || '', message: r.message || '', video: r.kind === 'video' ? r.item_id : null, void: Number(r.void) === 1, at: r.created_at })), next };
  }

  /* ---------- 客製影片的退款（業主版-FR-026，規格第 6.6 節） ---------- */
  /*
   * 業主在管理端「訂單」的客製影片訂單上按「標成已退款」（錢由業主在網站外退；網址照確認、退回的寫法：POST /orders/訂單號/refund { note }）。
   * 只有這張訂單已生效、它的請求還是「製作中」（已付款、還沒交付）時可以。note 是原因（必填，粉絲看得到，記在請求的 reason）。
   * 同一批：請求改成已退款（guard：要是製作中、而且是這張訂單付的），那筆花費作廢（void = 1：收入、累計、等級都不算，列表照樣列出）。
   * 訂單本身照舊是已生效（「已生效不能退回」不變）；訂單資料的 request.status 變成 refunded，畫面寫灰色的「已退款」
   */
  async function refundCustom(id, { actor, note } = {}) {
    await init();
    const memo = clean(String(note ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' '), 200);
    if (!memo) throw withField(fail('標成已退款一定要寫原因（粉絲看得到）。'), 'note');
    const o = await orderRow(id);
    if (!o) throw fail('沒有這張訂單。', 404);
    if (o.kind !== 'custom' || !o.request_id) throw fail('只有客製影片的訂單可以標成已退款。', 409);
    if (o.status !== PAID) throw fail('這張訂單還沒生效，不能標成已退款。', 409);
    // 請求一定在（有花費的會員刪不掉）；萬一不在，不能只作廢花費：UPDATE 改到 0 列時 guard 不會擋
    if (!o.request_status) throw fail('沒有這個請求。', 404);
    const at = now();
    try {
      await batch([
        q("UPDATE custom_requests SET guard = CASE WHEN status = 'paid' AND order_id = ? THEN 0 ELSE 1 END, status = 'refunded', reason = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?", o.id, memo, at, clean(actor, 40), at, o.request_id),
        q("UPDATE spends SET void = 1 WHERE id = ? AND kind = 'custom'", o.spend_id),
      ]);
    } catch (e) {
      if (/custom_state/.test(e.message)) throw fail('這個請求已經交付或已經退款了，請重新整理。', 409);
      throw e;
    }
    return { order: adminView(await orderRow(id), await paySettings()), request: { id: o.request_id, status: 'refunded' } };
  }

  return {
    paySettings, setPaySettings, payMethods,
    quote, videoQuote, createOrder, orderFor, myOrders, openOrders, claimOrder, cancelOrder, boughtOf, boughtIds,
    adminOrders, claimedCount, confirmOrder, rejectOrder, incomeOf, refundCustom,
  };
}
