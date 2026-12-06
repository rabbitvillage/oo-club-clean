/*
 * 會員制度的資料存取（業主版-FR-002）：創作者與申請、方案、追蹤、花費、持有的時段、忠誠等級
 * ------------------------------------------------------------
 * 由 backend/store.js 的 makeStore 併進去，用它的資料庫小工具（q、all、one、run、batch、hex、fail）。
 * 該付多少、從哪天到哪天、幾分幾級，都交給 backend/club-rules.js 算；這裡只管「讀出來、一次寫完」。
 *
 * 點數制作廢（業主版-FR-017，使用者 2026-11-29）：買方案、單買影片、打賞改成開訂單、業主確認收款才生效（backend/pay-store.js）。
 * 金額一律是計價貨幣的分。原本「用點數買」（buy）與「業主手動入點」（topUp）拿掉了；
 * 錢包與點數帳本（walletOf、ledgerOf、creditTopup）只留給儲值服務 point.example.com 的接口（backend/point-entry.js），網站上沒有入口。
 *
 * 動到點數的一律是同一個寫法：先讀（餘額、版本號 seq、手上的時段），算好，再用一批（batch）寫完。那一批任何一步失敗，整批不算：
 *   - 點數不夠：wallets 規定餘額不能小於 0（wallet_funds），扣到負的那一句就失敗 → 402，什麼都沒寫
 *   - 讀完之後別的請求動過這位會員的點數或時段：寫的時候比對版本號，不一樣就讓 stale = 1，wallet_fresh 規定它一定是 0 → 失敗，重算一次
 *   - 同一筆請求送了兩次（連按兩下、網路重送）：spends 的 (member_id, idem)、points_ledger 的 idem 只能出現一次 → 失敗，回傳第一次的結果
 * 不用 INSERT OR IGNORE / OR REPLACE 寫跟錢有關的資料：SQLite 的 IGNORE 連 CHECK 的失敗都會吞掉。
 * 時間：持有的時段一律用 clock()（檢查可以把時間往後撥，不影響登入狀態）；建立時間（created_at）也用它，帳本才排得出先後。
 */
import { FOREVER, rulesOf, planProblem, buyOffProblem, videoPriceProblem, monthsOf, scoreOf, levelOf, creatorLevels, shownLevel, rankAt,
  SALES, SALES_NOTE_MAX, salesOf, switchesOf, saleOf, shapeOf, sellable, theOneOf } from './club-rules.js';
import { money } from './pay-rules.js';
import { frameUrl } from './frames.js';

export const FOREVER_AT = new Date(FOREVER).toISOString();
// 公開、登入會員、某方案以上、單買（業主版-FR-017：一定要買才看得到）、客製專屬（業主版-FR-026：只有買到它的人看得到，見 backend/access.js 的 decide）
export const VISIBILITY = ['public', 'member', 'plan', 'paid', 'custom'];
export const CREATOR_STATUSES = ['active', 'suspended'];  // 正常、停權
const PAGE = 50;

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const iso = (t) => new Date(t).toISOString();
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
// 方案的價錢（30 天、365 天、門檻費）：沒帶、null、空字串是「空著」；其他只收數字本身，不是數字的變成 NaN，檢查時回 400（附欄位）。
// 先 Number() 的話 [20000]、'20000' 會被當成 20000、true 會變成 1 分（業主版-FR-026 後台第二輪：和預算、報價、起價、單片解鎖的價錢一樣）
const toInt = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'number' ? v : NaN);
const pageSize = (n) => Math.min(Math.max(Number(n) || PAGE, 1), 200);
// 分頁：游標是上一頁最後一筆的「created_at|寫入的順序（rowid）」。同一刻寫入的幾筆照寫入的順序排
const cursorOf = (c) => { const m = String(c || '').match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z)\|(\d{1,18})$/); return m ? [m[1], Number(m[2])] : null; };
const pageOf = (rows, limit) => ({ items: rows.slice(0, limit), next: rows.length > limit ? `${rows[limit - 1].created_at}|${rows[limit - 1].rid}` : null });

// 問價與開單「不能這樣買」的說明在 backend/pay-store.js 的 WHY（業主版-FR-026：問價改成呼叫開單用的同一份 priced，這裡原本那一份拿掉了）
const withField = (e, field) => Object.assign(e, { field });
// 客製影片（業主版-FR-026，規格第 6.5 節）：已交付的影片不能改；一支影片只能交付給一個請求（兩處用同一句）
const DELIVERED_LOCKED = '這支是已交付的客製影片，不能改歸屬或公開程度；要停止可以下架。';
const DELIVERED_ELSEWHERE = '這支影片已經交付給別的請求了。';

export function makeClubStore({ init, q, all, one, run, batch, hex, fail, clock }) {
  const now = () => iso(clock());
  const toRow = (e) => ({ id: e.id, plan: e.plan_id, rank: e.rank, term: e.term, start: Date.parse(e.starts_at), end: Date.parse(e.ends_at), value: e.value, length: e.length_ms, void: e.void });
  // buyOff（業主版-FR-017）：持有這個方案以上，單買這位創作者的影片打幾折（%；100 = 直接看）
  // sub（業主版-FR-026）：有沒有用訂閱賣。不用訂閱賣時 month、year 一律是 null（month_price 只是為了資料表不能空才存的，不拿它算錢、也不輸出）。
  // 創作者後台、管理端、觀眾都是這個樣子；給觀眾的另外照收費方式的開關換成 saleOf 的結果（viewerPlans）
  const planOf = (p) => {
    const sub = Number(p.sub_on) === 1;
    return { id: p.id, creatorId: p.creator_id, rank: p.rank, name: p.name, about: p.about, month: sub ? p.month_price : null, year: sub ? p.year_price : null, life: p.life_price, sub, buyOff: p.buy_off || 0, status: p.status };
  };
  const pub = (c) => (c ? { id: c.id, name: c.name, about: c.about, status: c.status, createdAt: c.created_at } : null);

  // 全站規則（settings 的 club），缺的、亂填的用預設值
  async function rules() {
    await init();
    const r = await one("SELECT value FROM settings WHERE key = 'club'");
    return rulesOf(parse(r && r.value));
  }

  /* ---------- 創作者與申請 ---------- */
  async function applyCreator(memberId, b) {
    await init();
    const name = clean(b.name, 40), about = clean(b.about, 2000), payout = clean(b.payout, 500);
    if (!name) throw withField(fail('請填創作者的名稱。'), 'name');
    if (await one('SELECT 1 AS x FROM creators WHERE member_id = ?', memberId)) throw fail('你已經是創作者了。', 409);
    const id = 'a' + hex();
    try {
      await q('INSERT INTO creator_apps (id, member_id, name, about, payout, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, memberId, name, about, payout, 'pending', now()).run();
    } catch (e) {
      if (/creator_apps\.member_id/.test(e.message)) throw fail('你已經有一份申請在等審核。', 409);
      throw e;
    }
    return id;
  }
  // 這位會員的申請（最新的一份）與創作者身分。
  // 業主版-FR-026：創作者多帶 sales（收費方式，完整一份，見 club-rules.js 的 salesOf）與 custom（客製影片的請求數：pending 等回覆、paid 要交付、all 全部）
  async function myCreator(memberId) {
    await init();
    // 最新一份：同一個時間送出的（測試時鐘停住時）照寫入的先後（rowid），不照代號（代號是亂數）
    const app = await one('SELECT id, name, about, status, note, created_at, decided_at FROM creator_apps WHERE member_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', memberId);
    const c = await one('SELECT * FROM creators WHERE member_id = ?', memberId);
    return { application: app ? { id: app.id, name: app.name, about: app.about, status: app.status, note: app.note, createdAt: app.created_at, decidedAt: app.decided_at } : null,
      creator: c ? { ...pub(c), payout: c.payout, commissionBp: c.commission_bp, levels: parse(c.levels), levelNames: parse(c.level_names), sales: salesOf(parse(c.sales), await rules()), custom: await customCounts(c.id) } : null };
  }
  // 客製影片的請求數（業主版-FR-026）：等回覆、要交付（製作中）、全部
  async function customCounts(creatorId) {
    const r = await one("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending, COALESCE(SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END), 0) AS paid FROM custom_requests WHERE creator_id = ?", creatorId);
    return { pending: r ? r.pending : 0, paid: r ? r.paid : 0, all: r ? r.n : 0 };
  }
  async function listApps({ status = 'pending', cursor = null, limit } = {}) {
    await init();
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = ['1 = 1'], args = [];
    if (status && status !== 'all') { where.push('a.status = ?'); args.push(status); }
    if (at) { where.push('(a.created_at < ? OR (a.created_at = ? AND a.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`SELECT a.*, a.rowid AS rid, m.email, m.name AS member_name FROM creator_apps a LEFT JOIN members m ON m.id = a.member_id WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    return { items: items.map((a) => ({ id: a.id, memberId: a.member_id, email: a.email, memberName: a.member_name, name: a.name, about: a.about, payout: a.payout, status: a.status, note: a.note, createdAt: a.created_at, decidedAt: a.decided_at, decidedBy: a.decided_by })), next };
  }
  async function decideApp(appId, { approve, note, actor }) {
    await init();
    const app = await one('SELECT * FROM creator_apps WHERE id = ?', appId);
    if (!app) throw fail('沒有這份申請。', 404);
    if (app.status !== 'pending') throw fail('這份申請已經審過了。', 409);
    const at = now(), memo = clean(note, 500), by = clean(actor, 40);
    if (!approve) {
      await run("UPDATE creator_apps SET status = 'rejected', note = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'", memo, at, by, appId);
      return null;
    }
    const id = 'k' + hex();
    try {
      await batch([
        q("UPDATE creator_apps SET status = 'approved', note = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'", memo, at, by, appId),
        q("INSERT INTO creators (id, member_id, name, about, payout, status, created_at, updated_at) SELECT ?, member_id, name, about, payout, 'active', ?, ? FROM creator_apps WHERE id = ? AND status = 'approved'", id, at, at, appId),
      ]);
    } catch (e) {
      if (/creators\.member_id/.test(e.message)) throw fail('這位會員已經是創作者了。', 409);
      throw e;
    }
    return id;
  }
  async function creatorById(id) { await init(); return one('SELECT * FROM creators WHERE id = ?', id); }
  async function creatorOfMember(memberId) { await init(); return one('SELECT * FROM creators WHERE member_id = ?', memberId); }
  // 創作者清單。公開的只有正常的；管理端看全部，多帶收款資料與抽成，與開了哪幾種收費方式（業主版-FR-026，只有五個真假；業主只看、不改）
  async function listCreators({ cursor = null, limit, admin = false } = {}) {
    await init();
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = [admin ? '1 = 1' : "status = 'active'"], args = [];
    if (at) { where.push('(created_at < ? OR (created_at = ? AND rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`SELECT *, rowid AS rid FROM creators WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    const R = admin ? await rules() : null;
    return { items: items.map((c) => (admin ? { ...pub(c), memberId: c.member_id, payout: c.payout, commissionBp: c.commission_bp, sales: switchesOf(salesOf(parse(c.sales), R)) } : pub(c))), next };
  }
  // 改創作者的資料。創作者自己能改名稱、介紹、收款資料；業主另外能改狀態（停權）與個別抽成
  async function updateCreator(id, b, { admin = false } = {}) {
    await init();
    const c = await one('SELECT * FROM creators WHERE id = ?', id);
    if (!c) throw fail('沒有這位創作者。', 404);
    const sets = [], args = [];
    const put = (col, v) => { sets.push(`${col} = ?`); args.push(v); };
    if (b.name !== undefined) { const name = clean(b.name, 40); if (!name) throw withField(fail('創作者的名稱不能是空的。'), 'name'); put('name', name); }
    if (b.about !== undefined) put('about', clean(b.about, 2000));
    if (b.payout !== undefined) put('payout', clean(b.payout, 500));
    if (admin && b.status !== undefined) { if (!CREATOR_STATUSES.includes(b.status)) throw withField(fail('沒有這種狀態。'), 'status'); put('status', b.status); }
    if (admin && b.commissionBp !== undefined) {
      const v = b.commissionBp === null ? null : Number(b.commissionBp);
      if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= 10000)) throw withField(fail('抽成要是 0 到 10000 之間的整數（萬分之幾）。'), 'commissionBp');
      put('commission_bp', v);
    }
    if (!sets.length) return;
    put('updated_at', now());
    await run(`UPDATE creators SET ${sets.join(', ')} WHERE id = ?`, ...args, id);
  }

  /* ---------- 方案 ---------- */
  async function listPlans(creatorId, { everything = false } = {}) {
    await init();
    return (await all(`SELECT * FROM plans WHERE creator_id = ?${everything ? '' : " AND status = 'active'"} ORDER BY rank`, creatorId)).map(planOf);
  }
  /*
   * 給觀眾的方案（/api/creators/代號，業主版-FR-026）：販售中的每一個，month、year、life 換成照收費方式的開關「現在賣多少」
   * （club-rules.js 的 saleOf；不賣是 null），另外帶 sub。一種買法都不賣的照樣列（持有它的人要看得到名稱），畫面只給買得到的放購買按鈕
   */
  async function viewerPlans(creatorId) {
    await init();
    const R = await rules();
    const c = await one('SELECT sales FROM creators WHERE id = ?', creatorId);
    const sw = salesOf(parse(c && c.sales), R);
    const rows = await all("SELECT * FROM plans WHERE creator_id = ? AND status = 'active' ORDER BY rank", creatorId);
    const active = rows.map(shapeOf);
    return rows.map((p, i) => ({ ...planOf(p), ...saleOf(active[i], sw, active) }));
  }
  const pricesOf = (b, base = {}) => ({
    month: b.month === undefined ? base.month : toInt(b.month),
    year: b.year === undefined ? base.year ?? null : toInt(b.year),
    life: b.life === undefined ? base.life ?? null : toInt(b.life),
  });
  async function createPlan(creatorId, b) {
    await init();
    const R = await rules();
    const cur = await all('SELECT id, rank, status FROM plans WHERE creator_id = ?', creatorId);
    if (cur.filter((p) => p.status === 'active').length >= R.plans.max) throw fail(`每位創作者最多 ${R.plans.max} 個方案。`, 409);
    const name = clean(b.name, 30);
    if (!name) throw withField(fail('請填方案的名稱。'), 'name');
    // sub（業主版-FR-026）：要不要用訂閱賣。沒帶 = 要（和改之前一樣）。不用訂閱賣：門檻費必填、365 天要空著，
    // month_price 存成門檻費（資料表規定不能空才存；不拿它算錢、也不輸出）
    const sub = b.sub === undefined ? true : b.sub;
    if (typeof sub !== 'boolean') throw withField(fail('要不要用訂閱賣，只能選是或否。'), 'sub');
    const prices = pricesOf(b);
    const bad = planProblem({ ...prices, sub }, R) || (b.buyOff !== undefined && b.buyOff !== null ? buyOffProblem(b.buyOff) : null);
    if (bad) throw withField(fail(bad.message), bad.field);
    const id = 'p' + hex(), at = now();
    const rank = cur.reduce((m, p) => Math.max(m, p.rank), 0) + 1;   // 新的方案排在最高；要放低一點用 orderPlans
    await run('INSERT INTO plans (id, creator_id, rank, name, about, month_price, year_price, life_price, sub_on, buy_off, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, creatorId, rank, name, clean(b.about, 1000), sub ? prices.month : prices.life, sub ? prices.year : null, prices.life, sub ? 1 : 0, b.buyOff == null ? 0 : b.buyOff, 'active', at, at);
    return id;
  }
  // 改方案：名稱、介紹、價錢（只影響之後的購買）、要不要用訂閱賣（業主版-FR-026）、單買折扣（業主版-FR-017）、停售或恢復。
  async function updatePlan(creatorId, planId, b) {
    await init();
    const p = await one('SELECT * FROM plans WHERE id = ? AND creator_id = ?', planId, creatorId);
    if (!p) throw fail('沒有這個方案。', 404);
    const R = await rules();
    const sets = [], args = [];
    const put = (col, v) => { sets.push(`${col} = ?`); args.push(v); };
    if (b.name !== undefined) { const name = clean(b.name, 30); if (!name) throw withField(fail('方案的名稱不能是空的。'), 'name'); put('name', name); }
    if (b.about !== undefined) put('about', clean(b.about, 1000));
    // 只有送了價錢或 sub 才重新檢查價錢（只改名字、介紹不檢查：舊方案的門檻費超出業主後來改的範圍，照樣賣，下次改價錢時才要調）
    if (b.month !== undefined || b.year !== undefined || b.life !== undefined || b.sub !== undefined) {
      // 業主版-FR-026：sub 沒帶 = 維持原本的。原本不用訂閱賣、這次改成要：30 天價一定要這次一起送（不拿舊的 month_price 補，那是門檻費）；
      // 這次改成不用訂閱賣：365 天自動清掉（明確送了不是空的 365 天就是錯）；不用訂閱賣的每一次存，month_price 都重寫成門檻費
      const was = Number(p.sub_on) === 1;
      const sub = b.sub === undefined ? was : b.sub;
      if (typeof sub !== 'boolean') throw withField(fail('要不要用訂閱賣，只能選是或否。'), 'sub');
      if (sub && !was && b.month === undefined) throw withField(fail('要用訂閱賣，請填 30 天的價錢。'), 'month');
      const prices = pricesOf(b, { month: was ? p.month_price : null, year: was && sub ? p.year_price : null, life: p.life_price });
      const bad = planProblem({ ...prices, sub }, R);
      if (bad) throw withField(fail(bad.message), bad.field);
      put('month_price', sub ? prices.month : prices.life); put('year_price', sub ? prices.year : null); put('life_price', prices.life); put('sub_on', sub ? 1 : 0);
    }
    if (b.buyOff !== undefined) {
      const bad = buyOffProblem(b.buyOff);
      if (bad) throw withField(fail(bad.message), bad.field);
      put('buy_off', b.buyOff);
    }
    if (b.status !== undefined) {
      if (!['active', 'retired'].includes(b.status)) throw withField(fail('方案的狀態只有販售中或停售。'), 'status');
      if (b.status === 'active' && p.status !== 'active') {
        const n = (await one("SELECT COUNT(*) AS n FROM plans WHERE creator_id = ? AND status = 'active'", creatorId)).n;
        if (n >= R.plans.max) throw fail(`每位創作者最多 ${R.plans.max} 個販售中的方案。`, 409);
      }
      put('status', b.status);
    }
    if (!sets.length) return;
    put('updated_at', now());
    await run(`UPDATE plans SET ${sets.join(', ')} WHERE id = ?`, ...args, planId);
  }
  // 排方案的高低（由低到高的代號）。有人正在持有的方案，彼此的高低不能改：不然持有的人會突然看得到或看不到某些內容
  async function orderPlans(creatorId, ids) {
    await init();
    const cur = await all('SELECT id, rank FROM plans WHERE creator_id = ? ORDER BY rank', creatorId);
    const list = Array.isArray(ids) ? ids.map(String) : [];
    if (list.length !== cur.length || new Set(list).size !== list.length || !list.every((id) => cur.some((p) => p.id === id))) throw fail('順序裡要剛好是這位創作者的每一個方案。');
    const held = new Set((await all('SELECT DISTINCT plan_id FROM entitlements WHERE creator_id = ? AND void = 0 AND ends_at > ?', creatorId, now())).map((r) => r.plan_id));
    if (cur.filter((p) => held.has(p.id)).map((p) => p.id).join() !== list.filter((id) => held.has(id)).join()) throw fail('有人正在持有的方案，彼此的高低順序不能改。', 409);
    const at = now();
    // 先換成負的再換成正的：同一位創作者的 rank 不能重複，直接對調會在中途撞號
    await batch([...list.map((id, i) => q('UPDATE plans SET rank = ? WHERE id = ?', -(i + 1), id)), ...list.map((id, i) => q('UPDATE plans SET rank = ?, updated_at = ? WHERE id = ?', i + 1, at, id))]);
  }

  /* ---------- 收費方式（業主版-FR-026，規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 3 節） ---------- */
  /*
   * 收費方式頁要的（GET、PUT /api/creator/sales）：sales（開關，完整一份）與 counts（每一列影響說明的數字，規格第 3.4 節）：
   *   gateOnly { n, names }：只用門檻費賣（不用訂閱賣）的販售中方案；gatePrices [{ id, name, price }]：有門檻費價錢的販售中方案
   *   paidOnly：只能單片解鎖的影片數（已上架、公開程度「單片解鎖」）；priced：有單片解鎖價的影片數（已上架）
   *   customOpen：進行中的客製請求（等回覆、已報價、製作中）；customPending：等回覆的
   *   active：販售中的方案數；sellable：照其他開關至少有一種買法在賣的；theOne { id, name }：普通／VIP 關著時會賣的那一個（沒有是 null）
   *   subscribers：訂閱中的觀眾數（現在持有有期限的時段的人）
   *   gateStop { n, names }、subStop { n, names }：其他開關照現在的，門檻費（訂閱制）開著時有在賣、關著時不賣的方案。開著時是「關掉會停賣幾個」，
   *     關著時是「關掉之後停賣了幾個」（段 2 對手檢查：普通／VIP 與 theOne 要算進去；gateOnly 只看方案有沒有用訂閱賣，訂閱制、普通／VIP 關著時會寫錯）
   *   gateLeft：其他開關照現在的，訂閱制關掉時還在賣（只剩門檻費）的方案數；是 0 時訂閱制那一列不寫「只能用門檻費加入」
   * counts.plansBlock（發佈的版面有沒有方案區塊）要讀版面，由 backend/club-api.js 補上
   */
  async function salesInfo(creatorId) {
    await init();
    const R = await rules(), t = now();
    const c = await one('SELECT sales FROM creators WHERE id = ?', creatorId);
    const sales = salesOf(parse(c && c.sales), R);
    const rows = await all("SELECT * FROM plans WHERE creator_id = ? AND status = 'active' ORDER BY rank", creatorId);
    const active = rows.map(shapeOf);
    const nameOf = new Map(rows.map((p) => [p.id, p.name]));
    const top = theOneOf(sales, active);
    const v = await one(`SELECT COALESCE(SUM(CASE WHEN visibility = 'paid' THEN 1 ELSE 0 END), 0) AS paid_only,
      COALESCE(SUM(CASE WHEN price IS NOT NULL AND visibility IN ('plan', 'paid') THEN 1 ELSE 0 END), 0) AS priced FROM videos WHERE creator_id = ? AND status = 'published'`, creatorId);
    const cr = await one(`SELECT COALESCE(SUM(CASE WHEN status IN ('pending', 'quoted', 'paid') THEN 1 ELSE 0 END), 0) AS open,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending FROM custom_requests WHERE creator_id = ?`, creatorId);
    const subs = await one('SELECT COUNT(DISTINCT member_id) AS n FROM entitlements WHERE creator_id = ? AND void = 0 AND starts_at <= ? AND ends_at > ? AND ends_at <> ?', creatorId, t, t, FOREVER_AT);
    const gateOnly = active.filter((p) => !p.sub);
    // 照開關 sw 有在賣（至少一種買法不是 null）的方案代號：和問價、開單、創作者頁同一份 saleOf，不另外寫一份規則
    const soldWith = (sw) => active.filter((p) => { const s = saleOf(p, sw, active); return s.month != null || s.year != null || s.life != null; }).map((p) => p.id);
    // 只切一種開關（其他照現在的）：開著時有在賣、關著時不賣的方案
    const stopOf = (k) => { const off = new Set(soldWith({ ...sales, [k]: false })); const ids = soldWith({ ...sales, [k]: true }).filter((id) => !off.has(id)); return { n: ids.length, names: ids.map((id) => nameOf.get(id)) }; };
    return { sales, counts: {
      gateOnly: { n: gateOnly.length, names: gateOnly.map((p) => nameOf.get(p.id)) },
      gatePrices: active.filter((p) => p.life != null).map((p) => ({ id: p.id, name: nameOf.get(p.id), price: p.life })),
      paidOnly: v.paid_only, priced: v.priced,
      customOpen: cr.open, customPending: cr.pending,
      active: active.length, sellable: active.filter((p) => sellable(p, sales)).length, theOne: top ? { id: top.id, name: nameOf.get(top.id) } : null,
      subscribers: subs.n,
      gateStop: stopOf('gate'), subStop: stopOf('sub'), gateLeft: soldWith({ ...sales, sub: false }).length,
    } };
  }
  /*
   * 存收費方式（PUT /api/creator/sales）：只改送來的欄位。五個開關（例如 { custom: true }）與說明、起價（{ note, min }）分開送，互不覆蓋：
   * 一句 UPDATE 只改 JSON 裡送來的那幾格（json_set），兩個開關同時存也不會蓋掉對方。有一格不合規，整筆不存。回傳和 salesInfo 一樣
   */
  async function setSales(creatorId, b) {
    await init();
    const R = await rules();
    const body = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    const sets = [];
    for (const k of SALES) if (body[k] !== undefined) {
      if (typeof body[k] !== 'boolean') throw withField(fail('收費方式的開關只能是開或關。'), k);
      sets.push('$.' + k, body[k] ? 'true' : 'false');
    }
    if (body.note !== undefined) {
      const chars = [...String(body.note ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()];
      if (chars.length > SALES_NOTE_MAX) throw withField(fail(`說明最多 ${SALES_NOTE_MAX} 個字，現在是 ${chars.length} 個字。`), 'note');
      sets.push('$.note', JSON.stringify(chars.join('')));
    }
    if (body.min !== undefined) {
      const { min, max } = R.sales.custom;
      // 起價只收數字本身（和預算、報價一樣；業主版-FR-026 後台第二輪）：先 Number() 的話 [900]、'1000'、'0x384' 會被當成 900、1000、900 存下來。null 或空字串 = 清空
      const v = body.min === null || body.min === '' ? null : body.min;
      if (v !== null && !(Number.isInteger(v) && v >= min && v <= max)) throw withField(fail(`起價要在 ${money(min, R.currency)}～${money(max, R.currency)} 之間，或空著（照全站最低）。`), 'min');
      sets.push('$.min', v === null ? 'null' : String(v));
    }
    if (sets.length) {
      const pairs = Array(sets.length / 2).fill('?, json(?)').join(', ');
      // 原本存的不是一份 JSON 物件（NULL = 從來沒存過）就從空的開始：沒送的那幾格讀的時候照預設（salesOf）
      await run(`UPDATE creators SET sales = json_set(CASE WHEN json_valid(sales) THEN (CASE WHEN json_type(sales) = 'object' THEN sales ELSE '{}' END) ELSE '{}' END, ${pairs}), updated_at = ? WHERE id = ?`, ...sets, now(), creatorId);
    }
    return salesInfo(creatorId);
  }

  /* ---------- 追蹤 ---------- */
  async function setFollow(memberId, creatorId, on) {
    await init();
    if (on) {
      if (!(await one("SELECT 1 AS x FROM creators WHERE id = ? AND status = 'active'", creatorId))) throw fail('沒有這位創作者。', 404);
      await run('INSERT OR IGNORE INTO follows (member_id, creator_id, created_at) VALUES (?, ?, ?)', memberId, creatorId, now());
    } else await run('DELETE FROM follows WHERE member_id = ? AND creator_id = ?', memberId, creatorId);
  }
  async function followsOf(memberId) { await init(); return (await all('SELECT creator_id FROM follows WHERE member_id = ? ORDER BY created_at DESC', memberId)).map((r) => r.creator_id); }
  // 追蹤這位創作者的人（業主版-FR-015）：新追蹤的在前。每一位只有暱稱、開始追蹤的時間、目前在他這裡用的方案（沒有信箱）。
  // total：總共幾位；next：下一批從第幾位開始（沒有了是 null）
  async function followersOf(creatorId, { offset = 0, limit } = {}) {
    await init();
    const n = pageSize(limit), from = Math.max(0, Math.floor(Number(offset) || 0)), at = now();
    const rows = await all(`SELECT m.name, f.created_at AS at,
        (SELECT p.name FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = f.member_id AND e.creator_id = f.creator_id AND e.void = 0 AND e.starts_at <= ? AND e.ends_at > ? ORDER BY p.rank DESC LIMIT 1) AS plan
      FROM follows f JOIN members m ON m.id = f.member_id WHERE f.creator_id = ? ORDER BY f.created_at DESC, f.member_id LIMIT ? OFFSET ?`, at, at, creatorId, n + 1, from);
    const total = (await one('SELECT COUNT(*) AS n FROM follows WHERE creator_id = ?', creatorId)).n;
    return { items: rows.slice(0, n).map((r) => ({ name: r.name, at: r.at, plan: r.plan || null })), total, next: rows.length > n ? String(from + n) : null };
  }

  /* ---------- 點數與帳本 ---------- */
  async function walletOf(memberId) {
    await init();
    const w = await one('SELECT balance, seq FROM wallets WHERE member_id = ?', memberId);
    return { balance: w ? w.balance : 0, seq: w ? w.seq : 0 };
  }
  // 帳本。花費的那幾筆多帶「花在哪位創作者」（業主版-FR-003：點數頁要寫清楚，同名的方案才分得出來）
  async function ledgerOf({ memberId = null, cursor = null, limit } = {}) {
    await init();
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = ['1 = 1'], args = [];
    if (memberId) { where.push('l.member_id = ?'); args.push(memberId); }
    if (at) { where.push('(l.created_at < ? OR (l.created_at = ? AND l.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`SELECT l.*, l.rowid AS rid, c.id AS creator_id, c.name AS creator_name FROM points_ledger l
      LEFT JOIN spends s ON l.kind = 'spend' AND s.id = l.ref LEFT JOIN creators c ON c.id = s.creator_id
      WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC, l.rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    return { items: items.map((r) => ({ id: r.id, memberId: r.member_id, delta: r.delta, balance: r.balance, kind: r.kind, ref: r.ref, note: r.note, actor: r.actor, createdAt: r.created_at, creator: r.creator_id ? { id: r.creator_id, name: r.creator_name } : null })), next };
  }
  /*
   * 片庫清單用（業主版-FR-003）：登入的人自己的創作者身分、最新一份申請（還不是創作者時）。帳號選單靠它，不用另外問。
   * orders（業主版-FR-017）：還沒結案的訂單有幾張（待付款還沒逾時、等確認），帳號選單「我的購買」旁邊的數字。點數不再送出。
   * 業主版-FR-026：同一個數字一併數「已報價、還沒開單」的客製請求（沒有待付款還沒逾時、等確認的訂單），不另做通知
   */
  async function clubOf(memberId) {
    await init();
    const c = await one('SELECT id, name, status FROM creators WHERE member_id = ?', memberId);
    const a = c ? null : await one('SELECT status, note FROM creator_apps WHERE member_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', memberId);
    const t = now();
    const o = await one("SELECT COUNT(*) AS n FROM orders WHERE member_id = ? AND (status = 'claimed' OR (status = 'open' AND expires_at > ?))", memberId, t);
    const quoted = await one(`SELECT COUNT(*) AS n FROM custom_requests r WHERE r.member_id = ? AND r.status = 'quoted'
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.request_id = r.id AND (o.status = 'claimed' OR (o.status = 'open' AND o.expires_at > ?)))`, memberId, t);
    return { orders: (o ? o.n : 0) + (quoted ? quoted.n : 0), creator: c ? { id: c.id, name: c.name, status: c.status } : null, application: a ? { status: a.status, note: a.note || '' } : null };
  }
  /*
   * 儲值入點（業主版-FR-006）：儲值服務（point.example.com）確認鏈上付款之後，經服務連線呼叫（backend/point-bridge.js）。
   * kind 是 topup、ref 是訂單號、經手人是 point；帳本的 idem 是 'topup:訂單號'，所以同一張訂單不管送幾次都只入一次。
   * 只能加、不能扣；會員停用時照樣入（錢已經付了），由業主再處理
   */
  async function creditTopup({ memberId, points, orderId, note }) {
    await init();
    if (!Number.isInteger(points) || points <= 0 || points > 10000000) throw fail('點數要是正的整數。');
    if (!(await one('SELECT 1 AS x FROM members WHERE id = ?', memberId))) throw fail('沒有這位會員。', 404);
    const prior = await one('SELECT member_id, delta FROM points_ledger WHERE idem = ?', 'topup:' + orderId);
    if (prior && (prior.member_id !== memberId || prior.delta !== points)) throw fail('這張訂單已經入過點，內容和這次不一樣。', 409);
    return addPoints({ memberId, points, kind: 'topup', ref: orderId, memo: clean(note, 200) || '儲值', actor: 'point', key: 'topup:' + orderId });
  }
  // 加點數的寫法（只剩儲值服務的入點用）：餘額、帳本一批寫完；同一個 key 只記一次（再送一次回傳第一次的那一筆，repeat: true）
  async function addPoints({ memberId, points, kind, ref, memo, actor, key }) {
    const id = 'j' + hex(), at = now();
    try {
      await batch([
        q('INSERT OR IGNORE INTO wallets (member_id, balance, seq, stale, updated_at) VALUES (?, 0, 0, 0, ?)', memberId, at),
        q('UPDATE wallets SET balance = balance + ?, seq = seq + 1, updated_at = ? WHERE member_id = ?', points, at, memberId),
        q('INSERT INTO points_ledger (id, member_id, delta, balance, kind, ref, note, actor, idem, created_at) SELECT ?, ?, ?, balance, ?, ?, ?, ?, ?, ? FROM wallets WHERE member_id = ?',
          id, memberId, points, kind, ref, memo, actor, key, at, memberId),
      ]);
    } catch (e) {
      if (/wallet_funds/.test(e.message)) throw withField(fail('扣了之後點數會變成負的，不能扣這麼多。', 402), 'points');
      if (/points_ledger\.idem/.test(e.message)) {
        const old = await one('SELECT id, balance FROM points_ledger WHERE idem = ?', key);
        if (old) return { id: old.id, balance: (await walletOf(memberId)).balance, repeat: true };
      }
      throw e;
    }
    return { id, balance: (await walletOf(memberId)).balance };
  }

  /* ---------- 持有的時段與購買 ---------- */
  // 這位會員在這位創作者那裡的全部時段（取消掉的不算；截斷的照算到截斷那一刻）
  async function rowsOf(memberId, creatorId) {
    return (await all('SELECT e.*, p.rank FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = ? AND e.creator_id = ? AND e.void = 0', memberId, creatorId)).map(toRow);
  }
  // 問價（GET /api/fan/quote）在 backend/pay-store.js 的 quote：和開單呼叫同一份 priced（業主版-FR-026：收費方式的開關只寫一次）
  // 這位會員持有的方案（還沒到期的），一位創作者一組：現在用的、排在後面的
  async function holdingsOf(memberId) {
    await init();
    const t = clock();
    const list = await all('SELECT e.*, p.rank, p.name AS plan_name, c.name AS creator_name FROM entitlements e JOIN plans p ON p.id = e.plan_id JOIN creators c ON c.id = e.creator_id WHERE e.member_id = ? AND e.void = 0 AND e.ends_at > ? ORDER BY e.creator_id, e.starts_at', memberId, iso(t));
    const by = new Map();
    for (const e of list) {
      if (!by.has(e.creator_id)) by.set(e.creator_id, { creator: { id: e.creator_id, name: e.creator_name }, rows: [] });
      by.get(e.creator_id).rows.push({ ...toRow(e), name: e.plan_name });
    }
    return [...by.values()].map(({ creator, rows }) => {
      const top = rows.filter((r) => r.start <= t).sort((a, b) => b.rank - a.rank || b.end - a.end)[0] || null;
      const show = (r) => ({ plan: r.plan, name: r.name, term: r.term, start: iso(r.start), end: r.end === FOREVER ? null : iso(r.end), life: r.end === FOREVER });
      return { creator, now: top ? show(top) : null, later: rows.filter((r) => r.start > t).map(show) };
    });
  }

  /* ---------- 忠誠分數與等級 ---------- */
  const levelsFor = (R, c) => creatorLevels(R, parse(c && c.levels)) || R.loyalty.levels;
  // 一位觀眾對一位創作者：花了幾點、訂了幾個月、幾分、第幾級、還差幾分、徽章要不要變灰
  async function fanOf(memberId, creatorId) {
    await init();
    const c = await one('SELECT * FROM creators WHERE id = ?', creatorId);
    if (!c) throw fail('沒有這位創作者。', 404);
    const R = await rules();
    const levels = levelsFor(R, c);
    // 作廢的花費（業主版-FR-026：客製影片交付之前業主標成已退款）不算
    const spent = (await one('SELECT COALESCE(SUM(points), 0) AS n FROM spends WHERE member_id = ? AND creator_id = ? AND void = 0', memberId, creatorId)).n;
    const rows = await rowsOf(memberId, creatorId);
    const fan = await one('SELECT peak_level, hide_badge FROM fans WHERE member_id = ? AND creator_id = ?', memberId, creatorId);
    const t = clock(), months = monthsOf(rows, t), score = scoreOf(spent, months, R);
    const level = shownLevel(levelOf(score, levels), fan && fan.peak_level);
    const next = levels[level] ?? null;
    const names = parse(c.level_names);
    return { spent, months, score, level, name: (names && names[level - 1]) || null, next, need: next == null ? null : Math.max(0, next - score), grey: rankAt(rows, t) === 0, hidden: !!(fan && fan.hide_badge) };
  }
  // 記下每位觀眾「在現在的規則下」是第幾級（只往上記）。改門檻、改全站規則之前先做，之後就不會掉級
  async function keepLevels(creatorIds, R) {
    for (const creatorId of creatorIds) {
      const c = await one('SELECT * FROM creators WHERE id = ?', creatorId);
      if (!c) continue;
      const levels = levelsFor(R, c);
      const spent = new Map((await all('SELECT member_id, SUM(points) AS n FROM spends WHERE creator_id = ? AND void = 0 GROUP BY member_id', creatorId)).map((r) => [r.member_id, r.n]));   // 作廢的花費不算（業主版-FR-026）
      const rows = new Map();
      for (const e of await all('SELECT e.*, p.rank FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.creator_id = ? AND e.void = 0', creatorId)) {
        if (!rows.has(e.member_id)) rows.set(e.member_id, []);
        rows.get(e.member_id).push(toRow(e));
      }
      const t = clock(), list = [];
      for (const m of new Set([...spent.keys(), ...rows.keys()])) {
        const level = levelOf(scoreOf(spent.get(m) || 0, monthsOf(rows.get(m) || [], t), R), levels);
        if (level > 0) list.push(q('INSERT INTO fans (member_id, creator_id, peak_level, hide_badge) VALUES (?, ?, ?, 0) ON CONFLICT(member_id, creator_id) DO UPDATE SET peak_level = MAX(fans.peak_level, excluded.peak_level)', m, creatorId, level));
      }
      await batch(list);
    }
  }
  // 創作者調自己的等級門檻與名稱。levels 是 null = 用全站的。門檻要在業主給的範圍內；調高也不會讓任何人掉級
  async function setCreatorLevels(creatorId, { levels, names }) {
    await init();
    const c = await one('SELECT * FROM creators WHERE id = ?', creatorId);
    if (!c) throw fail('沒有這位創作者。', 404);
    const R = await rules();
    const mine = levels == null ? null : creatorLevels(R, levels);
    if (levels != null && !mine) throw withField(fail(`升級分數要一級比一級高、共 ${R.loyalty.levels.length} 級，而且每一級在全站預設的 ${R.loyalty.adjust[0]}%～${R.loyalty.adjust[1]}% 之間。`), 'levels');
    const label = names == null ? null : Array.isArray(names) && names.length === R.loyalty.levels.length ? names.map((s) => clean(s, 12)) : undefined;
    if (label === undefined) throw withField(fail(`等級名稱要剛好 ${R.loyalty.levels.length} 個。`), 'names');
    await keepLevels([creatorId], R);
    await run('UPDATE creators SET levels = ?, level_names = ?, updated_at = ? WHERE id = ?', mine ? JSON.stringify(mine) : null, label ? JSON.stringify(label) : null, now(), creatorId);
  }
  // 業主改全站規則：先用舊規則把每位觀眾的等級記下來（不掉級），再存新的。回傳整理過的新規則。
  // 沒送來的那一組（plans、loyalty、commissionBp、page）保留原本的：管理端的表單各存各的，不會把別組洗回預設值（業主版-FR-013）
  async function setRules(saved) {
    await init();
    const old = await rules();
    const next = rulesOf({ ...old, ...(saved && typeof saved === 'object' ? saved : {}) });
    await keepLevels((await all('SELECT id FROM creators')).map((r) => r.id), old);
    await run("INSERT INTO settings (key, value) VALUES ('club', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
    return next;
  }
  async function setBadgeHidden(memberId, creatorId, hidden) {
    await init();
    await run('INSERT INTO fans (member_id, creator_id, peak_level, hide_badge) VALUES (?, ?, 0, ?) ON CONFLICT(member_id, creator_id) DO UPDATE SET hide_badge = excluded.hide_badge', memberId, creatorId, hidden ? 1 : 0);
  }
  // 創作者看自己的支持者：暱稱、現在的方案、等級、對自己花了幾點、訂了幾個月。不給信箱，也不給在其他創作者那裡的任何資料
  async function fansOf(creatorId, { offset = 0, limit } = {}) {
    await init();
    const n = pageSize(limit), from = Math.max(0, Number(offset) || 0);
    const R = await rules();
    const c = await one('SELECT * FROM creators WHERE id = ?', creatorId);
    if (!c) throw fail('沒有這位創作者。', 404);
    const levels = levelsFor(R, c);
    // 作廢的花費（業主版-FR-026）不算：加總不算，只有作廢花費的人也不列
    const who = await all(`SELECT m.id, m.name, COALESCE((SELECT SUM(points) FROM spends s WHERE s.member_id = m.id AND s.creator_id = ? AND s.void = 0), 0) AS spent
      FROM members m WHERE m.id IN (SELECT member_id FROM spends WHERE creator_id = ? AND void = 0 UNION SELECT member_id FROM entitlements WHERE creator_id = ? AND void = 0)
      ORDER BY spent DESC, m.id LIMIT ? OFFSET ?`, creatorId, creatorId, creatorId, n + 1, from);
    const t = clock(), out = [];
    for (const m of who.slice(0, n)) {
      const rows = (await all('SELECT e.*, p.rank, p.name AS plan_name FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = ? AND e.creator_id = ? AND e.void = 0', m.id, creatorId)).map((e) => ({ ...toRow(e), name: e.plan_name }));
      const fan = await one('SELECT peak_level FROM fans WHERE member_id = ? AND creator_id = ?', m.id, creatorId);
      const months = monthsOf(rows, t);
      const top = rows.filter((r) => r.start <= t && r.end > t).sort((a, b) => b.rank - a.rank)[0];
      out.push({ name: m.name, plan: top ? top.name : null, level: shownLevel(levelOf(scoreOf(m.spent, months, R), levels), fan && fan.peak_level), spent: m.spent, months });
    }
    return { items: out, next: who.length > n ? String(from + n) : null };
  }
  // 創作者的收入：總共收了幾點、抽成、實收、還沒結算的實收。
  // 作廢的花費（業主版-FR-026：客製影片交付之前業主標成已退款）一律不算：漏了這個，業主可能照錯的數字付給創作者
  async function earningsOf(creatorId) {
    await init();
    const r = await one(`SELECT COUNT(*) AS n, COALESCE(SUM(points), 0) AS points, COALESCE(SUM(commission), 0) AS commission, COALESCE(SUM(net), 0) AS net,
      COALESCE(SUM(CASE WHEN settlement_id IS NULL THEN net ELSE 0 END), 0) AS unsettled FROM spends WHERE creator_id = ? AND void = 0`, creatorId);
    return { count: r.n, points: r.points, commission: r.commission, net: r.net, unsettled: r.unsettled };
  }
  async function spendsOf({ creatorId = null, memberId = null, cursor = null, limit } = {}) {
    await init();
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = ['1 = 1'], args = [];
    if (creatorId) { where.push('creator_id = ?'); args.push(creatorId); }
    if (memberId) { where.push('member_id = ?'); args.push(memberId); }
    if (at) { where.push('(created_at < ? OR (created_at = ? AND rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`SELECT *, rowid AS rid FROM spends WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    // void（業主版-FR-026）：作廢的花費（已退款）照樣列出，畫面標「已退款」
    return { items: items.map((s) => ({ id: s.id, memberId: s.member_id, creatorId: s.creator_id, kind: s.kind, planId: s.plan_id, points: s.points, rateBp: s.rate_bp, commission: s.commission, net: s.net, settlementId: s.settlement_id, void: Number(s.void) === 1, createdAt: s.created_at })), next };
  }

  /* ---------- 誰能看影片 ---------- */
  // 送影片、字幕、水印分段前一趟查完：影片的狀態與公開程度、屬於哪位創作者、要哪個方案、這位會員現在持有的最高等級（backend/access.js 判斷）。
  // 業主版-FR-017 多三樣：單買的價錢 price、最低的「單買免費」方案的等級 free_rank、這位會員買過這支沒有 bought
  async function accessOf(videoId, memberId) {
    await init();
    const t = now();
    // secs：片長（業主版-FR-021：偷偷下載預警算「抓得比看得快」用）
    return one(`SELECT v.id, v.path, v.status, v.wm, v.secs, v.creator_id, v.visibility, v.min_plan, v.price, c.status AS creator_status, c.member_id AS creator_member,
      (SELECT rank FROM plans WHERE id = v.min_plan AND creator_id = v.creator_id) AS need_rank,
      (SELECT MAX(p.rank) FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = ? AND e.creator_id = v.creator_id AND e.void = 0 AND e.starts_at <= ? AND e.ends_at > ?) AS have_rank,
      (SELECT MIN(rank) FROM plans WHERE creator_id = v.creator_id AND buy_off >= 100) AS free_rank,
      EXISTS (SELECT 1 FROM video_buys WHERE member_id = ? AND video_id = v.id) AS bought
      FROM videos v LEFT JOIN creators c ON c.id = v.creator_id WHERE v.id = ?`, memberId || '', t, t, memberId || '', videoId);
  }
  // 這位會員現在在每位創作者那裡持有的最高等級（片庫清單判斷哪些影片要鎖）
  async function ranksOf(memberId) {
    await init();
    const t = now();
    const rows = await all('SELECT e.creator_id, MAX(p.rank) AS rank FROM entitlements e JOIN plans p ON p.id = e.plan_id WHERE e.member_id = ? AND e.void = 0 AND e.starts_at <= ? AND e.ends_at > ? GROUP BY e.creator_id', memberId, t, t);
    return Object.fromEntries(rows.map((r) => [r.creator_id, r.rank]));
  }
  /*
   * 設定一支影片屬於誰、公開程度、要哪個方案、單買的價錢（業主版-FR-017）。byCreator：創作者自己改（只能改自己的影片，不能換主人）
   *   price：分；null = 不單賣。只有「某方案以上」與「單買」可以標價（公開、登入會員本來就免費看）；「單買」一定要標價
   * 客製專屬（業主版-FR-026，規格第 6.5 節），都寫在同一句 UPDATE 的條件裡（讀完之後被別人改了也擋得住），改到 0 列時重讀一次分辨原因：
   *   - 已交付的客製影片：歸屬、公開程度、方案、價錢都不能改（創作者與業主都不行；業主只能下架）→ 409
   *   - 改成客製專屬：這支影片有人買過，或有待付款、等確認、逾時的單片解鎖訂單 → 409
   */
  async function setVideoAccess(videoId, b, { byCreator = null } = {}) {
    await init();
    const v = await one('SELECT id, creator_id, visibility, min_plan, price FROM videos WHERE id = ?', videoId);
    if (!v) throw fail('沒有這支影片。', 404);
    if (byCreator && v.creator_id !== byCreator) throw fail('這不是你的影片。', 403);
    // 已交付的客製影片：先說這一條（不然業主清掉歸屬時，看到的是「客製專屬要先屬於一位創作者」之類的欄位錯誤）。
    // 下面那一句 UPDATE 的條件照樣留著：讀到這裡之後才交付的，寫的時候擋
    if (await deliveredOf(videoId)) throw fail(DELIVERED_LOCKED, 409);
    const owner = byCreator || (b.creatorId === undefined ? v.creator_id : b.creatorId || null);
    // 業主送來的歸屬只收文字（沒帶 = 不改；null 或空字串 = 清掉）。物件、陣列直接綁進 SQL，D1 會丟 D1_TYPE_ERROR（變成 500）：
    // 不是文字的一律和查不到一樣回 404（業主版-FR-026 後台第二輪）
    if (!byCreator && b.creatorId !== undefined && b.creatorId !== null && b.creatorId !== '' && typeof b.creatorId !== 'string') throw withField(fail('沒有這位創作者。', 404), 'creatorId');
    if (owner && !(await one('SELECT 1 AS x FROM creators WHERE id = ?', owner))) throw withField(fail('沒有這位創作者。', 404), 'creatorId');
    const vis = b.visibility === undefined ? v.visibility : b.visibility;
    if (!VISIBILITY.includes(vis)) throw withField(fail('公開程度只有公開、登入會員、某方案以上、單片解鎖、客製專屬。'), 'visibility');
    const minPlan = vis === 'plan' ? (b.minPlan === undefined ? v.min_plan : b.minPlan) : null;
    if (vis === 'plan') {
      if (!owner) throw withField(fail('要指定方案，影片要先屬於一位創作者。'), 'creatorId');
      // 方案代號只收文字：物件、陣列直接綁進 SQL，D1 會丟 D1_TYPE_ERROR（變成 500；業主版-FR-026 後台第二輪）
      if (!minPlan || typeof minPlan !== 'string' || !(await one('SELECT 1 AS x FROM plans WHERE id = ? AND creator_id = ?', minPlan, owner))) throw withField(fail('要指定這位創作者的一個方案。'), 'minPlan');
    }
    let price = vis === 'plan' || vis === 'paid' ? (b.price === undefined ? v.price : b.price) : null;
    if (price !== null && price !== undefined) {
      const bad = videoPriceProblem(price, await rules());
      if (bad) throw withField(fail(bad.message), bad.field);
    } else price = null;
    if (vis === 'paid') {
      if (!owner) throw withField(fail('要單片解鎖，影片要先屬於一位創作者。'), 'creatorId');
      if (price === null) throw withField(fail('「單片解鎖」要先填價錢。'), 'price');
    }
    if (vis === 'custom' && !owner) throw withField(fail('要設成客製專屬，影片要先屬於一位創作者。'), 'creatorId');
    // 改成客製專屬：沒有人買過、沒有待付款、等確認、逾時的單片解鎖訂單（不然買過的人看不到了，或確認之後外流）
    const toCustom = vis === 'custom' ? " AND NOT EXISTS (SELECT 1 FROM video_buys WHERE video_id = videos.id) AND NOT EXISTS (SELECT 1 FROM orders WHERE video_id = videos.id AND status IN ('open', 'claimed', 'expired'))" : '';
    const r = await run(`UPDATE videos SET creator_id = ?, visibility = ?, min_plan = ?, price = ?, updated_at = ? WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM custom_requests WHERE video_id = videos.id AND status = 'delivered')${toCustom}`, owner, vis, minPlan, price, now(), videoId);
    if (!r.meta || !r.meta.changes) {
      if (await deliveredOf(videoId)) throw fail(DELIVERED_LOCKED, 409);
      if (vis === 'custom') throw fail('這支影片已經有人買過或正在買，不能改成客製專屬。', 409);
      throw fail('沒有這支影片。', 404);
    }
  }
  // 這支影片交付給了哪個請求（業主版-FR-026；沒有是 null）。已交付的不能改歸屬、公開程度，也不能從資料庫刪（backend/admin.js）
  async function deliveredOf(videoId) {
    await init();
    return one("SELECT id, member_id, creator_id FROM custom_requests WHERE video_id = ? AND status = 'delivered'", videoId);
  }
  // 創作者的影片清單。delivered（業主版-FR-026）：已交付的客製影片給了誰 { to: 粉絲的暱稱 }（沒有信箱），其他是 null
  async function videosOf(creatorId) {
    await init();
    return (await all(`SELECT v.id, v.status, v.title, v.visibility, v.min_plan, v.price, v.created_at, r.id AS delivered_req, m.name AS delivered_to
      FROM videos v LEFT JOIN custom_requests r ON r.video_id = v.id AND r.status = 'delivered' LEFT JOIN members m ON m.id = r.member_id
      WHERE v.creator_id = ? ORDER BY v.created_at DESC`, creatorId))
      .map((v) => ({ id: v.id, status: v.status, title: v.title, visibility: v.visibility, minPlan: v.min_plan, price: v.price, createdAt: v.created_at,
        delivered: v.delivered_req ? { to: v.delivered_to || '' } : null }));
  }

  // 這位會員有沒有點數、花費、訂單、持有的方案或創作者身分（有的話不能刪除，只能停用，帳才對得起來）
  async function hasRecords(memberId) {
    await init();
    const r = await one('SELECT (SELECT COUNT(*) FROM points_ledger WHERE member_id = ?) + (SELECT COUNT(*) FROM spends WHERE member_id = ? OR to_member = ?) + (SELECT COUNT(*) FROM entitlements WHERE member_id = ?) + (SELECT COUNT(*) FROM creators WHERE member_id = ?) + (SELECT COUNT(*) FROM orders WHERE member_id = ?) AS n', memberId, memberId, memberId, memberId, memberId, memberId);
    return r.n > 0;
  }
  // 刪會員時一起刪掉的會員制度資料（沒有點數與花費的才會走到這裡）：追蹤、等級紀錄、申請。
  // 業主版-FR-026：他送出的客製請求也刪（有訂單的人刪不了，所以走到這裡的請求都沒付過錢：等回覆、已報價、已婉拒、已取消），不留下沒有主人的需求內容
  const memberCleanup = (memberId) => [q('DELETE FROM follows WHERE member_id = ?', memberId), q('DELETE FROM fans WHERE member_id = ?', memberId), q('DELETE FROM creator_apps WHERE member_id = ?', memberId),
    q('DELETE FROM custom_requests WHERE member_id = ?', memberId)];

  /* ---------- 貼文（業主版-FR-014） ----------
     第一版：創作者發一段文字，大家都看得到（沒有公開程度、圖片、投票、讚、留言：規格 6.1 的其他部分之後再做）。
     內文的格式和版面的文字區塊一樣（粗體、連結、清單、換行），存的是創作者打的原文，畫面上由 site/js/page-kit.js 的 richHtml 轉成網頁。
     刪掉的只是標上 removed_at，不再送出。 */
  const POST_MAX = 2000;                      // 一則最多幾個字（照看到的字算）
  const POST_PAGE = 10;                       // 一次送幾則
  // 可以換行的文字：控制字元拿掉、行尾的空白拿掉、連續三行以上的空行收成兩行、太長的截掉
  const postText = (v) => [...String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()];
  const postOf = (p) => ({ id: p.id, body: p.body, at: p.created_at });
  // 一位創作者的貼文，新的在前。cursor 是上一批最後一則的「時間|代號」；next 有值代表還有更舊的
  async function postsOf(creatorId, { cursor = null, limit } = {}) {
    await init();
    const n = Math.min(Math.max(Number(limit) || POST_PAGE, 1), 50);
    const [at, id] = String(cursor || '').split('|');
    const rows = at && id
      ? await all('SELECT * FROM creator_posts WHERE creator_id = ? AND removed_at IS NULL AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?', creatorId, at, at, id, n + 1)
      : await all('SELECT * FROM creator_posts WHERE creator_id = ? AND removed_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?', creatorId, n + 1);
    const items = rows.slice(0, n).map(postOf);
    const last = rows.length > n ? rows[n - 1] : null;
    return { items, next: last ? `${last.created_at}|${last.id}` : null };
  }
  async function createPost(creatorId, b) {
    await init();
    const chars = postText(b && b.body);
    if (!chars.length) throw withField(fail('貼文還沒有內容。'), 'body');
    if (chars.length > POST_MAX) throw withField(fail(`貼文最多 ${POST_MAX} 個字，現在是 ${chars.length} 個字。`), 'body');
    const id = 't' + hex(), at = now();
    await run('INSERT INTO creator_posts (id, creator_id, body, created_at) VALUES (?, ?, ?, ?)', id, creatorId, chars.join(''), at);
    return { id, body: chars.join(''), at };
  }
  // 只能刪自己的。已經刪過、或不是他的：當作沒有這則
  async function removePost(creatorId, postId, actor) {
    await init();
    const r = await q('UPDATE creator_posts SET removed_at = ?, removed_by = ? WHERE id = ? AND creator_id = ? AND removed_at IS NULL', now(), String(actor || '').slice(0, 40), postId, creatorId).run();
    if (!r.meta || !r.meta.changes) throw fail('沒有這則貼文。', 404);
  }

  /* ---------- 客製影片（業主版-FR-026，規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 6 節） ----------
     一個請求的一生：
       askCustom      粉絲送出需求 → pending 等回覆
       quoteCustom    創作者報價（等回覆 → quoted 已報價），或改報價（已報價、而且這個請求沒有任何待付款、等確認、逾時的訂單）
       declineCustom  創作者婉拒（等回覆、已報價，而且沒有等確認的訂單）→ declined；同一批把這個請求待付款、逾時的訂單改成已取消
       cancelCustom   提出的粉絲取消（同上的條件）→ cancelled
       粉絲開單、我已付款、業主確認收款 → paid 製作中（backend/pay-store.js 的 priced、createOrder、confirmOrder）
       deliverCustom  創作者交付一支影片 → delivered（影片改成客製專屬、寫一列 video_buys：只有買到的人看得到）
       業主在製作中時標成已退款 → refunded（backend/pay-store.js 的 refundCustom：那筆花費作廢）
     每一種轉換都是「一批寫入 + guard」：UPDATE 改到 0 列不會讓整批失敗，所以那一批先放「guard = CASE WHEN 原本的樣子能這樣轉 THEN 0 ELSE 1 END」
     的那一句（才看得到寫入之前的樣子）；不能轉就是 1，custom_state 讓整批失敗。失敗之後重讀一次，寫出原因。
     請求的內容只有提出的人、這位創作者、業主看得到；創作者只看到粉絲的暱稱，沒有信箱 */
  const CUSTOM_BODY_MAX = 1000;               // 需求最多幾個字（照看到的字算）
  const CUSTOM_NOTE_MAX = 200;                // 報價的說明、婉拒的原因、交付的一句話
  const REQUEST_ID = /^q[0-9a-f]{10}$/;
  // 一行字：控制字元與換行換成空白、連續的空白收成一個、前後的空白拿掉。太長的不幫忙截，回 400（說是哪一欄）
  const oneLine = (v, field, name) => {
    const chars = [...String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()];
    if (chars.length > CUSTOM_NOTE_MAX) throw withField(fail(`${name}最多 ${CUSTOM_NOTE_MAX} 個字，現在是 ${chars.length} 個字。`), field);
    return chars.join('');
  };
  // 報價的範圍：全站最低與創作者的起價取高的（salesOf 讀的時候已經把起價夾在全站範圍裡）～全站最高
  const quoteRange = (sw, R) => ({ min: sw.min ?? R.sales.custom.min, max: R.sales.custom.max });
  // 創作者頁的客製影片卡要的（/api/creators/代號）：開著沒有、一句說明、起價（實際的）、一位粉絲對同一位創作者最多幾個進行中的請求
  async function customOf(creator) {
    const R = await rules();
    const sw = salesOf(parse(creator && creator.sales), R);
    return { on: sw.custom, note: sw.note, min: quoteRange(sw, R).min, open: R.sales.custom.open };
  }
  // 這位粉絲在這位創作者那裡進行中的請求有幾個（等回覆、已報價、製作中）
  async function customOpenOf(memberId, creatorId) {
    await init();
    return (await one("SELECT COUNT(*) AS n FROM custom_requests WHERE member_id = ? AND creator_id = ? AND status IN ('pending', 'quoted', 'paid')", memberId, creatorId)).n;
  }
  // 一個請求與它現在的那一張訂單（待付款或等確認：orders_request 規定同時只有一張）、交付的影片。
  // live_orders：待付款、等確認、逾時的訂單有幾張（有的話不能改報價）
  const REQ_SELECT = `SELECT r.*, r.rowid AS rid, c.name AS creator_name, m.name AS member_name,
      o.id AS cur_order, o.status AS cur_status, o.expires_at AS cur_expires,
      (SELECT COUNT(*) FROM orders x WHERE x.request_id = r.id AND x.status IN ('open', 'claimed', 'expired')) AS live_orders,
      v.title AS video_title, v.status AS video_status, vc.status AS video_creator_status
    FROM custom_requests r LEFT JOIN creators c ON c.id = r.creator_id LEFT JOIN members m ON m.id = r.member_id
      LEFT JOIN orders o ON o.request_id = r.id AND o.status IN ('open', 'claimed')
      LEFT JOIN videos v ON v.id = r.video_id LEFT JOIN creators vc ON vc.id = v.creator_id`;
  const requestRow = (id) => one(`${REQ_SELECT} WHERE r.id = ?`, id);
  const reqCore = (r) => ({ id: r.id, body: r.body, budget: r.budget ?? null, status: r.status, price: r.price ?? null, days: r.days ?? null,
    quoteNote: r.quote_note || '', reason: r.reason || '', deliverNote: r.deliver_note || '',
    createdAt: r.created_at, quotedAt: r.quoted_at || null, paidAt: r.paid_at || null, deliveredAt: r.delivered_at || null, closedAt: r.closed_at || null });
  // 現在的那一張訂單：{ id, status: open 待付款 | claimed 等確認 | expired 逾時（待付款超過期限）}，沒有是 null。
  // 只有已報價的請求才有（業主版-FR-026）：製作中以後，同一個請求如果還有一張等確認的訂單（觀眾付了兩次），那是業主要退回的，不是要觀眾接著付的
  const curOrder = (r) => (r.cur_order && r.status === 'quoted' ? { id: r.cur_order, status: r.cur_status === 'open' && Date.parse(r.cur_expires) <= clock() ? 'expired' : r.cur_status } : null);
  // 交付的影片：on 是現在看得到（已上架、創作者正常）；被下架了畫面寫「已下架」，不放「去看」
  const reqVideo = (r) => (r.video_id ? { id: r.video_id, title: r.video_title || '', on: r.video_status === 'published' && r.video_creator_status === 'active' } : null);
  // 粉絲看的：創作者、現在的那一張訂單（「接著付款」打開它）、交付的影片
  const fanView = (r) => ({ ...reqCore(r), creator: { id: r.creator_id, name: r.creator_name || '' }, order: curOrder(r), video: reqVideo(r) });
  // 創作者看的：粉絲只有暱稱；order 只有狀態（等確認時寫「粉絲已付款，等業主確認」）；requote：現在能不能改報價
  const creatorView = (r) => {
    const o = curOrder(r);
    return { ...reqCore(r), fan: { name: r.member_name || '' }, order: o ? { status: o.status } : r.live_orders && r.status === 'quoted' ? { status: 'expired' } : null,
      requote: r.status === 'quoted' && !r.live_orders, video: reqVideo(r) };
  };
  async function customList(field, id, { cursor = null, limit } = {}, view) {
    await init();
    const n = pageSize(limit), at = cursorOf(cursor);
    const where = [`r.${field} = ?`], args = [id];
    if (at) { where.push('(r.created_at < ? OR (r.created_at = ? AND r.rowid < ?))'); args.push(at[0], at[0], at[1]); }
    const rows = await all(`${REQ_SELECT} WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`, ...args, n + 1);
    const { items, next } = pageOf(rows, n);
    return { items: items.map(view), next };
  }
  // 我的客製影片（粉絲，GET /api/fan/custom）：新的在前
  const fanCustom = (memberId, opts) => customList('member_id', memberId, opts, fanView);
  // 給我的請求（創作者，GET /api/creator/custom）：新的在前；range 是現在能報的價錢範圍（分）
  async function creatorCustom(creatorId, opts) {
    const R = await rules();
    const c = await one('SELECT sales FROM creators WHERE id = ?', creatorId);
    return { ...(await customList('creator_id', creatorId, opts, creatorView)), range: quoteRange(salesOf(parse(c && c.sales), R), R) };
  }
  // 送出需求（粉絲）：要登入、不是這位創作者本人、客製影片開著、創作者正常、內容 1～1,000 字、預算是正的整數（分）或空、
  // 這位粉絲在這位創作者那裡進行中的請求少於上限。上限在寫入的那一句裡再數一次（有條件的 INSERT，單一句不可分割）：
  // 同時送很多個也不會超過（規格第 6.3 節原本接受「同時送兩個可能多一個」；對手檢查連發 12 個、資料庫慢一點時多出 5 個，所以改成寫入時擋）
  async function askCustom(memberId, b) {
    await init();
    const body = b && typeof b === 'object' ? b : {};
    const c = await one('SELECT id, member_id, name, status, sales FROM creators WHERE id = ?', String(body.creator || ''));
    if (!c || c.status !== 'active') throw fail('沒有這位創作者。', 404);
    if (c.member_id === memberId) throw fail('不能向自己提出客製影片的需求。', 409);
    const R = await rules();
    if (!salesOf(parse(c.sales), R).custom) throw Object.assign(fail('這位創作者現在不接客製影片。', 409), { code: 'off' });
    const chars = postText(body.body);
    if (!chars.length) throw withField(fail('請寫你想要什麼。'), 'body');
    if (chars.length > CUSTOM_BODY_MAX) throw withField(fail(`需求最多 ${CUSTOM_BODY_MAX} 個字，現在是 ${chars.length} 個字。`), 'body');
    // 預算只收數字本身（true、[1500]、'1500' 都不收，和方案、單片解鎖的價錢一樣）：先轉成數字再檢查的話，true 會變成 1 分
    const budget = body.budget === undefined || body.budget === null || body.budget === '' ? null : body.budget;
    if (budget !== null && !(Number.isSafeInteger(budget) && budget > 0)) throw withField(fail('預算要是正的金額，或空著。'), 'budget');
    const open = await customOpenOf(memberId, c.id), max = R.sales.custom.open;
    const full = (n) => Object.assign(fail(`你在這位創作者這裡進行中的需求已經有 ${n} 個（最多 ${max} 個），請等回覆或取消一個再送。`, 409), { code: 'full' });
    if (open >= max) throw full(open);
    const id = 'q' + hex(), at = now();
    const w = await run(`INSERT INTO custom_requests (id, member_id, creator_id, body, budget, status, created_at, updated_at) SELECT ?, ?, ?, ?, ?, 'pending', ?, ?
      WHERE (SELECT COUNT(*) FROM custom_requests WHERE member_id = ? AND creator_id = ? AND status IN ('pending', 'quoted', 'paid')) < ?`, id, memberId, c.id, chars.join(''), budget, at, at, memberId, c.id, max);
    // 寫不進去：讀完之後同時送的另一個先寫進去，已經滿了
    if (!w.meta || !w.meta.changes) throw full(Math.max(await customOpenOf(memberId, c.id), max));
    return { request: fanView(await requestRow(id)) };
  }
  // 要動的請求：代號不對、沒有、不是他的（who 是 member_id 或 creator_id 那一欄）一律當作沒有
  async function requestOf(requestId, field, id) {
    const r = REQUEST_ID.test(String(requestId || '')) ? await one('SELECT * FROM custom_requests WHERE id = ?', requestId) : null;
    if (!r || r[field] !== id) throw fail('沒有這個請求。', 404);
    return r;
  }
  // 報價與改報價（創作者本人）：同一個網址。報價要在範圍內（不允許 0 元：0 元的訂單會直接生效）、幾天交付 1～365、一句說明最多 200 字
  async function quoteCustom(creatorId, requestId, b) {
    await init();
    await requestOf(requestId, 'creator_id', creatorId);
    const body = b && typeof b === 'object' ? b : {};
    const R = await rules();
    const c = await one('SELECT sales FROM creators WHERE id = ?', creatorId);
    const { min, max } = quoteRange(salesOf(parse(c && c.sales), R), R);
    // 金額與天數只收數字本身（true、[1500]、'1500' 都不收，和方案、單片解鎖的價錢一樣）：先轉成數字再檢查的話，[1500] 會變成 1500、true 會變成 1 天
    const price = body.price;
    if (!Number.isInteger(price) || price < min || price > max) throw withField(fail(`報價要在 ${money(min, R.currency)}～${money(max, R.currency)} 之間。`), 'price');
    const days = body.days;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw withField(fail('幾天交付要是 1～365 的整數。'), 'days');
    const note = oneLine(body.note, 'note', '說明');
    const at = now();
    try {
      // guard：等回覆的（報價），或已報價、而且沒有任何待付款、等確認、逾時的訂單（改報價）；也要是他的
      await batch([q(`UPDATE custom_requests SET guard = CASE WHEN creator_id = ? AND (status = 'pending' OR (status = 'quoted' AND NOT EXISTS (SELECT 1 FROM orders WHERE request_id = custom_requests.id AND status IN ('open', 'claimed', 'expired')))) THEN 0 ELSE 1 END,
        status = 'quoted', price = ?, days = ?, quote_note = ?, quoted_at = ?, updated_at = ? WHERE id = ?`, creatorId, price, days, note, at, at, requestId)]);
    } catch (e) {
      if (!/custom_state/.test(e.message)) throw e;
      const r = await one('SELECT status FROM custom_requests WHERE id = ?', requestId);
      if (r && r.status === 'quoted') throw fail('粉絲已經開了付款單，不能改報價。', 409);
      throw fail('這個請求剛剛已經被處理了，請重新整理。', 409);
    }
    return { request: creatorView(await requestRow(requestId)) };
  }
  // 婉拒、取消寫不進去時：重讀一次說原因（有等確認的訂單，或已經被處理了）
  async function closeProblem(requestId, fan) {
    const r = await one("SELECT status, EXISTS (SELECT 1 FROM orders WHERE request_id = custom_requests.id AND status = 'claimed') AS claimed FROM custom_requests WHERE id = ?", requestId);
    if (r && (r.status === 'pending' || r.status === 'quoted') && r.claimed) return fail(fan ? '你已經回報付款了，要等業主確認或退回。' : '粉絲已經回報付款，要等業主處理。', 409);
    return fail('這個請求剛剛已經被處理了，請重新整理。', 409);
  }
  // 婉拒與取消共用的那一批：請求的 guard 先放（等回覆、已報價，沒有等確認的訂單，who 那一欄是他），再把這個請求待付款、逾時的訂單改成已取消
  const closeList = (requestId, field, id, status, reason, by, at) => [
    q(`UPDATE custom_requests SET guard = CASE WHEN ${field} = ? AND status IN ('pending', 'quoted') AND NOT EXISTS (SELECT 1 FROM orders WHERE request_id = custom_requests.id AND status = 'claimed') THEN 0 ELSE 1 END,
      status = ?, reason = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?`, id, status, reason, at, by, at, requestId),
    q("UPDATE orders SET status = 'cancelled', decided_at = ?, decided_by = ? WHERE request_id = ? AND status IN ('open', 'expired')", at, by, requestId),
  ];
  // 婉拒（創作者本人）：原因必填（粉絲看得到）。actor 是按的人（會員代號）
  async function declineCustom(creatorId, requestId, b, actor) {
    await init();
    await requestOf(requestId, 'creator_id', creatorId);
    const reason = oneLine(b && b.reason, 'reason', '原因');
    if (!reason) throw withField(fail('婉拒要寫原因（粉絲看得到）。'), 'reason');
    try {
      await batch(closeList(requestId, 'creator_id', creatorId, 'declined', reason, clean(actor, 40), now()));
    } catch (e) {
      if (!/custom_state/.test(e.message)) throw e;
      throw await closeProblem(requestId, false);
    }
    return { request: creatorView(await requestRow(requestId)) };
  }
  // 取消（提出的粉絲）
  async function cancelCustom(memberId, requestId) {
    await init();
    const r = await requestOf(requestId, 'member_id', memberId);
    try {
      await batch(closeList(requestId, 'member_id', memberId, 'cancelled', r.reason || '', memberId, now()));
    } catch (e) {
      if (!/custom_state/.test(e.message)) throw e;
      throw await closeProblem(requestId, true);
    }
    return { request: fanView(await requestRow(requestId)) };
  }
  /*
   * 可以交付的影片（GET /api/creator/custom/代號/videos，規格第 6.5 節）。條件全部要符合：這位創作者自己的、不是已下架、是客製專屬或還是草稿、
   * 沒有任何人買過、沒有待付款、等確認、逾時的單片解鎖訂單、沒有交付給別的請求。交付那一批的 guard 用同一組條件再擋一次
   */
  async function deliverableVideos(creatorId, requestId) {
    await init();
    await requestOf(requestId, 'creator_id', creatorId);
    const rows = await all(`SELECT v.id, v.title, v.status, v.visibility, v.frame FROM videos v
      WHERE v.creator_id = ? AND v.status IN ('draft', 'published') AND (v.visibility = 'custom' OR v.status = 'draft')
        AND NOT EXISTS (SELECT 1 FROM video_buys b WHERE b.video_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.video_id = v.id AND o.status IN ('open', 'claimed', 'expired'))
        AND NOT EXISTS (SELECT 1 FROM custom_requests x WHERE x.video_id = v.id)
      ORDER BY v.created_at DESC`, creatorId);
    return { items: rows.map((v) => ({ id: v.id, title: v.title || '', status: v.status, visibility: v.visibility, thumb: frameUrl(v.frame) })) };
  }
  /*
   * 交付（創作者本人，規格第 6.5 節）：b = { video, note }。那一批照順序：
   *   1. 請求改成已交付；guard：還是製作中、是他的、影片可以交付（同上的條件）
   *   2. 影片改成客製專屬（方案、價錢清掉）；草稿順便上架（不直接寫 status = 'published'：業主剛好同時下架的影片不能被改回上架）
   *   3. 寫一列 video_buys（粉絲、影片、客製訂單與它的花費、報價）：買到的人看得到
   * 寫不進去的原因分開說：custom_state（重讀一次：請求處理過了，或影片現在不能交付）、影片已經交付給別的請求、粉絲已經有這支影片
   */
  async function deliverCustom(creatorId, requestId, b) {
    await init();
    const r = await requestOf(requestId, 'creator_id', creatorId);
    const body = b && typeof b === 'object' ? b : {};
    const videoId = String(body.video || '');
    if (!/^[0-9a-f]{12}$/.test(videoId)) throw withField(fail('請挑一支要交付的影片。'), 'video');
    const note = oneLine(body.note, 'note', '一句話');
    if (r.status !== 'paid') throw fail(r.status === 'pending' || r.status === 'quoted' ? '這個請求還沒付款，不能交付。' : '這個請求已經處理過了。', 409);
    const o = r.order_id ? await one('SELECT id, spend_id FROM orders WHERE id = ?', r.order_id) : null;
    if (!o || !o.spend_id) throw fail('找不到這個請求付款的紀錄，請聯絡業主。', 409);
    const at = now();
    try {
      await batch([
        q(`UPDATE custom_requests SET status = 'delivered', video_id = ?, deliver_note = ?, delivered_at = ?, updated_at = ?,
          guard = CASE WHEN status = 'paid' AND creator_id = ? AND EXISTS (SELECT 1 FROM videos WHERE id = ? AND creator_id = ? AND status IN ('draft','published') AND (visibility = 'custom' OR status = 'draft')) AND NOT EXISTS (SELECT 1 FROM video_buys WHERE video_id = ?) AND NOT EXISTS (SELECT 1 FROM orders WHERE video_id = ? AND status IN ('open','claimed','expired')) THEN 0 ELSE 1 END
          WHERE id = ?`, videoId, note, at, at, creatorId, videoId, creatorId, videoId, videoId, requestId),
        q(`UPDATE videos SET visibility = 'custom', min_plan = NULL, price = NULL, status = CASE WHEN status = 'draft' THEN 'published' ELSE status END,
          published_at = CASE WHEN status = 'draft' THEN ? ELSE published_at END, updated_at = ? WHERE id = ?`, at, at, videoId),
        q('INSERT INTO video_buys (member_id, video_id, creator_id, order_id, spend_id, price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', r.member_id, videoId, creatorId, o.id, o.spend_id, r.price, at),
      ]);
    } catch (e) {
      if (/custom_requests\.video_id/.test(e.message)) throw withField(fail(DELIVERED_ELSEWHERE, 409), 'video');
      if (/video_buys\.member_id, video_buys\.video_id/.test(e.message)) throw withField(fail('這位粉絲已經有這支影片了。', 409), 'video');
      if (!/custom_state/.test(e.message)) throw e;
      const again = await one('SELECT status FROM custom_requests WHERE id = ?', requestId);
      if (!again || again.status !== 'paid') throw fail('這個請求已經處理過了。', 409);
      // 已經交付給別的請求的影片一定有人買到了（video_buys 有一列），guard 會先擋下，輪不到上面的唯一索引：這裡重讀一次，說出真正的原因
      if (await one('SELECT 1 AS x FROM custom_requests WHERE video_id = ? AND id <> ?', videoId, requestId)) throw withField(fail(DELIVERED_ELSEWHERE, 409), 'video');
      throw withField(fail('這支影片現在不能交付（已經有人買過／有待處理的單片解鎖訂單／被下架了），請重新整理。', 409), 'video');
    }
    return { request: creatorView(await requestRow(requestId)) };
  }

  return {
    postsOf, createPost, removePost,
    clubRules: rules, setClubRules: setRules,
    applyCreator, myCreator, listApps, decideApp, creatorById, creatorOfMember, listCreators, updateCreator,
    listPlans, viewerPlans, createPlan, updatePlan, orderPlans,
    salesInfo, setSales,
    setFollow, followsOf, followersOf,
    walletOf, ledgerOf, creditTopup, clubOf,
    holdingsOf, entitlementRows: rowsOf,
    fanOf, setCreatorLevels, setBadgeHidden, fansOf, earningsOf, spendsOf,
    accessOf, ranksOf, setVideoAccess, videosOf,
    hasRecords, memberCleanup,
    deliveredOf, customOf, customOpenOf, fanCustom, creatorCustom, askCustom, quoteCustom, declineCustom, cancelCustom, deliverableVideos, deliverCustom,
  };
}
