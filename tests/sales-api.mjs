// 收費方式五種的後台檢查（業主版-FR-026；規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 10.2 節的 1～11）：
// 純計算（salesOf、saleOf、theOne、shapeOf、planProblem、quoteUpgrade）、全站規則 sales、有資料的第 17 組升到第 18 組、
// 預設（sales 是 NULL）照舊、收費方式頁（GET／PUT /api/creator/sales）、開關擋問價與開單（兩條網址都測）、只賣門檻費的方案（sub = false）、
// 三條 0 元升級的路、升級的路線變了（via）。
// 客製影片（段 1b）：一整輪（送出、報價、婉拒、取消、開單、我已付款、確認、交付、退款）、客製專屬只有買到的人看得到、兩條外流路徑、作廢的花費（第 6～9 條），
// 與第 2 條的「客製影片關只擋新請求，已報價的照樣能開單付款」。第 12、13 條（D1、同時按）在 tests/club-worker.mjs、tests/club-race.mjs。
// 段 1 後台的對手檢查找到的也在這裡：同一個請求兩張單（逾時的那張先確認）、沒買到的人的觀看進度與訂單不帶客製專屬的代號、問價開單一律 404、
// 讀完之後才被別人改（把資料庫包一層，在指定的那一句之前插進去）、方案區塊什麼時候自動補上、交付失敗的原因、輸入只收數字、R2 刪檔時清掉水印設定。
// 用法：node tests/sales-api.mjs
// 不連網路、不需要鑰匙圈、不開伺服器：暫時的資料庫、模擬的 R2、可以往後撥的時鐘（tests/fixtures/club-kit.mjs）。
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeSite, idem } from './fixtures/club-kit.mjs';
import { DAY, FOREVER, DEFAULT_RULES, rulesOf, planProblem, quoteUpgrade, salesOf, switchesOf, shapeOf, sellable, theOneOf, saleOf } from '../backend/club-rules.js';
import { MIGRATIONS, migrate } from '../backend/schema.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { createApp } from '../backend/app.js';
import { hashPassword } from '../backend/auth.js';
import { defaultPage, removeBlock } from '../backend/page-rules.js';
import { makeStore } from '../backend/store.js';
import { decide, lockOf } from '../backend/access.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 從來沒設定過的開關：客製影片關著，其他開著（和改之前一樣）
const SW = { gate: true, single: true, custom: false, tiers: true, sub: true };
const sw = (o) => ({ ...SW, ...o });
const NONE = { month: null, year: null, life: null };

/* ---------- 純計算：開關整理成完整一份（salesOf） ---------- */
ok('salesOf：沒存過（NULL）= 預設：客製影片關著，其他開著；說明空的、起價空的', same(salesOf(null), { ...SW, note: '', min: null }), salesOf(null));
ok('salesOf：亂填的（不是真假、不是物件、陣列）一律照預設', same(salesOf({ gate: 'no', single: 0, custom: 1, tiers: null }), salesOf(null)) && same(salesOf('x'), salesOf(null)) && same(salesOf([true]), salesOf(null)), salesOf({ gate: 'no', single: 0, custom: 1, tiers: null }));
ok('salesOf：只存了一格，其他照預設', same(switchesOf(salesOf({ custom: true })), sw({ custom: true })) && same(switchesOf(salesOf({ gate: false, sub: false })), sw({ gate: false, sub: false })));
ok('salesOf：說明最多 200 個字（照字算，多的切掉；不是文字就是空的）', [...salesOf({ note: '字'.repeat(250) }).note].length === 200 && [...salesOf({ note: '😀'.repeat(201) }).note].length === 200 && salesOf({ note: 5 }).note === '');
ok('salesOf：起價讀的時候夾在客製影片的報價範圍裡（太低變最低、太高變最高、不是正整數就是空的）',
  salesOf({ min: 100 }).min === 500 && salesOf({ min: 2000000 }).min === 1000000 && salesOf({ min: 800 }).min === 800 && [0, -5, 1.5, '800', null].every((v) => salesOf({ min: v }).min === null));
ok('salesOf：業主之後改了範圍，起價跟著夾（不會寫一個報不出來的起價）', salesOf({ min: 800 }, rulesOf({ sales: { custom: { min: 1000, max: 5000 } } })).min === 1000 && salesOf({ min: 9000 }, rulesOf({ sales: { custom: { min: 1000, max: 5000 } } })).min === 5000);
ok('switchesOf：只有五個開關（片庫清單、管理端用；沒有說明與起價）', same(switchesOf(salesOf({ custom: true, note: '說明', min: 800 })), sw({ custom: true })));

/* ---------- 純計算：現在有沒有賣（shapeOf、sellable、theOne、saleOf） ---------- */
ok('shapeOf：用訂閱賣的方案，30 天、365 天、門檻費照資料表', same(shapeOf({ id: 'a', rank: 1, status: 'active', sub_on: 1, month_price: 300, year_price: 3000, life_price: null }), { id: 'a', rank: 1, status: 'active', sub: true, month: 300, year: 3000, life: null }));
ok('shapeOf：只賣門檻費的（sub_on = 0）：30 天、365 天一律是 null（資料表那一格存的是門檻費，不拿來當 30 天價）', same(shapeOf({ id: 'g', rank: 3, status: 'active', sub_on: 0, month_price: 30000, year_price: null, life_price: 30000 }), { id: 'g', rank: 3, status: 'active', sub: false, month: null, year: null, life: 30000 }));
ok('shapeOf：查詢漏了 sub_on 也當作不用訂閱賣（寧可不賣）', shapeOf({ id: 'x', rank: 1, status: 'active', month_price: 300, year_price: 3000 }).month === null && shapeOf({ id: 'x', rank: 1, status: 'active', month_price: 300 }).year === null);
const A = { id: 'a', rank: 1, status: 'active', sub: true, month: 300, year: 3000, life: null };    // 普通：只用訂閱賣
const B = { id: 'b', rank: 2, status: 'active', sub: true, month: 600, year: 6000, life: 9000 };    // VIP：訂閱與門檻費
const G = { id: 'g', rank: 3, status: 'active', sub: false, month: null, year: null, life: 30000 }; // 只賣門檻費
const ALL = [A, B, G];
ok('saleOf：預設照填的價錢賣', same(saleOf(A, SW, ALL), { month: 300, year: 3000, life: null }) && same(saleOf(B, SW, ALL), { month: 600, year: 6000, life: 9000 }) && same(saleOf(G, SW, ALL), { month: null, year: null, life: 30000 }));
ok('saleOf：門檻費關著：門檻費都不賣、訂閱照賣；只賣門檻費的方案整個不賣', same(saleOf(B, sw({ gate: false }), ALL), { month: 600, year: 6000, life: null }) && same(saleOf(G, sw({ gate: false }), ALL), NONE));
ok('saleOf：訂閱制關著：30 天、365 天都不賣，門檻費照賣', same(saleOf(A, sw({ sub: false }), ALL), NONE) && same(saleOf(B, sw({ sub: false }), ALL), { month: null, year: null, life: 9000 }) && same(saleOf(G, sw({ sub: false }), ALL), { month: null, year: null, life: 30000 }));
ok('saleOf：普通／VIP 關著：只賣排在最低、有在賣的那一個（普通），其他整個不賣', same(saleOf(A, sw({ tiers: false }), ALL), { month: 300, year: 3000, life: null }) && same(saleOf(B, sw({ tiers: false }), ALL), NONE) && same(saleOf(G, sw({ tiers: false }), ALL), NONE));
ok('saleOf：普通／VIP 與訂閱制都關著：普通照開關一種都不賣，換下一個能賣的（VIP 的門檻費）', theOneOf(sw({ tiers: false, sub: false }), ALL).id === 'b' && same(saleOf(B, sw({ tiers: false, sub: false }), ALL), { month: null, year: null, life: 9000 }) && same(saleOf(A, sw({ tiers: false, sub: false }), ALL), NONE) && same(saleOf(G, sw({ tiers: false, sub: false }), ALL), NONE));
ok('saleOf：門檻費與訂閱制都關著：一個都不賣（theOne 是 null）', theOneOf(sw({ gate: false, sub: false }), ALL) === null && ALL.every((p) => same(saleOf(p, sw({ gate: false, sub: false }), ALL), NONE)));
ok('saleOf：停售的、沒有的方案都不賣', same(saleOf({ ...A, status: 'retired' }, SW, ALL), NONE) && same(saleOf(null, SW, ALL), NONE));
ok('sellable：販售中，而且（訂閱制開著、用訂閱賣）或（門檻費開著、有門檻費價錢）', sellable(A, SW) && !sellable(A, sw({ sub: false })) && sellable(B, sw({ sub: false })) && sellable(G, SW) && !sellable(G, sw({ gate: false })) && !sellable({ ...B, status: 'retired' }, SW));
ok('theOne 照 rank 挑，不照陣列的順序', theOneOf(sw({ tiers: false }), [G, B, A]).id === 'a' && theOneOf(sw({ tiers: false }), []) === null);

/* ---------- 純計算：存方案的規則（planProblem 認得 sub 與門檻費的範圍） ---------- */
const D = DEFAULT_RULES;
ok('planProblem：不用訂閱賣，門檻費一定要填（欄位 life）', planProblem({ sub: false, month: null, year: null, life: null }, D)?.field === 'life');
ok('planProblem：不用訂閱賣，門檻費要在門檻費的全站範圍內（US$1.00～US$10,000.00）', planProblem({ sub: false, life: 99 }, D)?.field === 'life' && planProblem({ sub: false, life: 1000001 }, D)?.field === 'life'
  && planProblem({ sub: false, life: 100 }, D) === null && planProblem({ sub: false, life: 1000000 }, D) === null && planProblem({ sub: false, life: 99 }, D).message.includes('US$1.00') && planProblem({ sub: false, life: 99 }, D).message.includes('US$10,000.00'));
ok('planProblem：不用訂閱賣，365 天一定要空著（欄位 year）；30 天不看（不拿它算錢）', planProblem({ sub: false, life: 5000, year: 3000 }, D)?.field === 'year' && planProblem({ sub: false, life: 5000, month: 1 }, D) === null);
ok('planProblem：用訂閱賣的門檻費也要在門檻費的範圍內（業主把最高調低之後）', planProblem({ month: 300, life: 9000 }, rulesOf({ sales: { life: { min: 100, max: 5000 } } }))?.field === 'life' && planProblem({ month: 300, life: 9000 }, D) === null);
ok('planProblem：沒帶 sub = 用訂閱賣（和改之前一樣：30 天必填）', planProblem({ life: 5000 }, D)?.field === 'month' && planProblem({ sub: true, month: 300 }, D) === null);

/* ---------- 純計算：升級補差價（quoteUpgrade）擋不賣的路線、記下 via ---------- */
const T0 = Date.UTC(2026, 0, 1);
const term1 = { id: 's1', plan: 'a', rank: 1, term: 'month', start: T0, end: T0 + 30 * DAY, value: 300, length: 30 * DAY };
const life2 = { id: 'l1', plan: 'b', rank: 2, term: 'life', start: T0, end: FOREVER, value: 9000, length: null };
let u = quoteUpgrade([term1], { id: 'g', rank: 3, ...saleOf({ ...G, rank: 3 }, SW, ALL) }, T0 + 10 * DAY);
ok('quoteUpgrade：手上是訂閱、目標只賣門檻費（saleOf 的 month 是 null）→ not-sold（400），不會算出 0 元', u.error === 'not-sold' && u.status === 400 && u.price === undefined, u);
u = quoteUpgrade([life2], { id: 'c', rank: 3, ...saleOf({ ...B, id: 'c', rank: 3 }, sw({ gate: false }), ALL) }, T0 + DAY);
ok('quoteUpgrade：手上是門檻費、門檻費關著（目標的 life 是 null）→ not-sold', u.error === 'not-sold' && u.status === 400, u);
u = quoteUpgrade([life2], { id: 'g', rank: 3, month: null, year: null, life: 9000 }, T0 + DAY);
ok('quoteUpgrade：合法的 0 元升級照樣可以（兩個門檻費一樣）：0 元、走門檻費之間（via: life）', !u.error && u.price === 0 && u.via === 'life', u);
u = quoteUpgrade([term1], { id: 'b', rank: 2, month: 600, year: 6000, life: 9000 }, T0 + 10 * DAY);
ok('quoteUpgrade：手上是訂閱 → 走訂閱的剩餘天數（via: term）', !u.error && u.via === 'term' && u.price === 200, u);

/* ---------- 全站規則 sales（第 10 條） ---------- */
ok('rulesOf：DEFAULT_RULES 與 rulesOf 的回傳一模一樣（順序也一樣），sales 排在 tips 後面', same(rulesOf(null), DEFAULT_RULES) && same(rulesOf({}), DEFAULT_RULES) && Object.keys(DEFAULT_RULES).slice(-2).join() === 'tips,sales', Object.keys(rulesOf(null)));
ok('rulesOf：sales 的預設：門檻費 US$1.00～US$10,000.00、客製影片 US$5.00～US$10,000.00、最多 3 個進行中的請求', same(DEFAULT_RULES.sales, { life: { min: 100, max: 1000000 }, custom: { min: 500, max: 1000000, open: 3 } }), DEFAULT_RULES.sales);
ok('rulesOf：最低至少 1 分（0、負數、小數、文字都用預設）', [0, -5, 1.5, '300', null].every((v) => { const s = rulesOf({ sales: { life: { min: v }, custom: { min: v } } }).sales; return s.life.min === 100 && s.custom.min === 500; }) && rulesOf({ sales: { life: { min: 1 }, custom: { min: 1 } } }).sales.life.min === 1);
ok('rulesOf：最高不能比最低低（比最低低 → 用預設，而且至少和最低一樣）', same(rulesOf({ sales: { life: { min: 5000, max: 4000 } } }).sales.life, { min: 5000, max: 1000000 }) && same(rulesOf({ sales: { life: { min: 2000000, max: 1500000 } } }).sales.life, { min: 2000000, max: 2000000 })
  && same(rulesOf({ sales: { custom: { min: 700, max: 600 } } }).sales.custom, { min: 700, max: 1000000, open: 3 }) && same(rulesOf({ sales: { life: { min: 300, max: 300 } } }).sales.life, { min: 300, max: 300 }));
ok('rulesOf：一位粉絲最多幾個進行中的請求是 1～20', [0, 21, 2.5, '3', -1].every((v) => rulesOf({ sales: { custom: { open: v } } }).sales.custom.open === 3) && rulesOf({ sales: { custom: { open: 1 } } }).sales.custom.open === 1 && rulesOf({ sales: { custom: { open: 20 } } }).sales.custom.open === 20);
ok('rulesOf：sales 亂填（不是物件）用預設', same(rulesOf({ sales: 'x' }).sales, DEFAULT_RULES.sales) && same(rulesOf({ sales: { life: 5, custom: [] } }).sales, DEFAULT_RULES.sales));

/* ---------- 遷移：有資料的第 17 組升到第 18 組（第 11 條） ---------- */
{
  const dir = mkdtempSync(join(tmpdir(), 'oo-sales-'));
  const m = openD1(join(dir, 'v17.sqlite'));
  const one = (sql, ...a) => m.prepare(sql).bind(...a).first();
  const rows = async (sql, ...a) => (await m.prepare(sql).bind(...a).all()).results;
  try {
    ok('程式裡的結構一共 18 組（正式站是 17 組，這次只多一組）', MIGRATIONS.length === 18, MIGRATIONS.length);
    // 照 migrate 的寫法只做到第 17 組（和正式站現在一樣）
    await m.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
    for (let v = 0; v < 17; v++) await m.batch([...MIGRATIONS[v].map((sql) => m.prepare(sql)), m.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(v + 1))]);
    const at = '2026-12-01T00:00:00.000Z', end = '2026-12-31T00:00:00.000Z', kid = 'k0123456789';
    const seed = [
      ["INSERT INTO members (id, email, name, pass_hash, created_at) VALUES ('m1', 'a@example.com', '小明', 'x', ?), ('m2', 'c@example.com', '卡拉', 'x', ?)", at, at],
      ["INSERT INTO creators (id, member_id, name, created_at, updated_at) VALUES (?, 'm2', '卡拉的頻道', ?, ?)", kid, at, at],
      ["INSERT INTO plans (id, creator_id, rank, name, month_price, year_price, life_price, buy_off, status, created_at, updated_at) VALUES ('p0000000001', ?, 1, '銅牌', 300, 3000, NULL, 0, 'active', ?, ?), ('p0000000002', ?, 2, '銀牌', 600, NULL, 18000, 20, 'active', ?, ?)", kid, at, at, kid, at, at],
      ["INSERT INTO videos (id, path, status, created_at, updated_at, creator_id, visibility, price) VALUES ('aaaaaaaaaaaa', '/作品/1.mp4', 'published', ?, ?, ?, 'paid', 499)", at, at, kid],
      [`INSERT INTO orders (id, member_id, creator_id, kind, plan_id, term, video_id, title, amount, currency, method, pay_currency, pay_amount, quote, status, idem, spend_id, created_at, expires_at) VALUES
        ('R00000001', 'm1', ?, 'plan', 'p0000000001', 'month', NULL, '銅牌（30 天）', 300, 'USD', 'usdt-trc20', 'USDT', '3.0001', '{"month":300,"year":3000,"life":null}', 'paid', 'i1', 'o1', ?, ?),
        ('R00000002', 'm1', ?, 'video', NULL, NULL, 'aaaaaaaaaaaa', '單買影片', 499, 'USD', 'usdt-trc20', 'USDT', '4.9902', '{"base":499,"off":0}', 'paid', 'i2', 'o2', ?, ?),
        ('R00000003', 'm1', ?, 'plan', 'p0000000002', 'life', NULL, '銀牌（買斷）', 18000, 'USD', 'usdt-trc20', 'USDT', '180.0003', '{"month":600,"year":null,"life":18000}', 'open', 'i3', NULL, ?, ?)`, kid, at, end, kid, at, end, kid, at, end],
      ["INSERT INTO spends (id, member_id, creator_id, kind, plan_id, item_id, points, rate_bp, commission, net, idem, created_at) VALUES ('o1', 'm1', ?, 'plan-month', 'p0000000001', NULL, 300, 2000, 60, 240, 'order:R00000001', ?), ('o2', 'm1', ?, 'video', NULL, 'aaaaaaaaaaaa', 499, 2000, 99, 400, 'order:R00000002', ?)", kid, at, kid, at],
      ["INSERT INTO video_buys (member_id, video_id, creator_id, order_id, spend_id, price, created_at) VALUES ('m1', 'aaaaaaaaaaaa', ?, 'R00000002', 'o2', 499, ?)", kid, at],
      ["INSERT INTO entitlements (id, member_id, creator_id, plan_id, term, starts_at, ends_at, length_ms, value, spend_id, created_at) VALUES ('e1', 'm1', ?, 'p0000000001', 'month', ?, ?, 2592000000, 300, 'o1', ?)", kid, at, end, at],
      ["INSERT INTO settings (key, value) VALUES ('club', ?)", JSON.stringify({ commissionBp: 1500 })],
    ];
    for (const [sql, ...a] of seed) await m.prepare(sql).bind(...a).run();
    const TABLES = ['members', 'creators', 'plans', 'videos', 'orders', 'spends', 'video_buys', 'entitlements', 'settings'];
    const dump = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await rows(`SELECT * FROM ${t} ORDER BY rowid`)])));
    const before = await dump();
    ok('第 17 組的資料庫：有方案、訂單、花費、單片解鎖、持有的時段', (await one("SELECT value FROM meta WHERE key = 'schema'")).value === '17' && before.plans.length === 2 && before.orders.length === 3 && before.spends.length === 2 && before.video_buys.length === 1 && before.entitlements.length === 1);
    let err = '';
    try { await migrate(m); } catch (e) { err = e.message; }
    ok('升到第 18 組：沒有出錯，結構編號是 18', !err && (await one("SELECT value FROM meta WHERE key = 'schema'")).value === '18', err);
    const after = await dump();
    const NEW = { creators: ['sales'], plans: ['sub_on'], orders: ['request_id'], spends: ['void'] };
    const strip = (t, list) => list.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !(NEW[t] || []).includes(k))));
    ok('資料都還在（會員、創作者、方案、影片、訂單、花費、單片解鎖、持有的時段、設定，一格都沒變）', TABLES.every((t) => same(strip(t, after[t]), before[t])), TABLES.filter((t) => !same(strip(t, after[t]), before[t])));
    ok('新欄位是預設值：方案 sub_on = 1、花費 void = 0、訂單 request_id 是 NULL、創作者 sales 是 NULL',
      after.plans.every((p) => p.sub_on === 1) && after.spends.every((s) => s.void === 0) && after.orders.every((o) => o.request_id === null) && after.creators.every((c) => c.sales === null), { plans: after.plans.map((p) => p.sub_on), spends: after.spends.map((s) => s.void) });
    const names = (await rows("SELECT name FROM sqlite_master WHERE name IN ('custom_requests', 'custom_requests_creator', 'custom_requests_member', 'custom_requests_video', 'orders_request') ORDER BY name")).map((r) => r.name);
    ok('客製影片的請求表、它的三個索引與 orders_request 都建好了', same(names, ['custom_requests', 'custom_requests_creator', 'custom_requests_member', 'custom_requests_video', 'orders_request']), names);
    const order = (id, status, req) => m.prepare("INSERT INTO orders (id, member_id, creator_id, kind, title, amount, currency, method, pay_currency, pay_amount, status, idem, created_at, expires_at, request_id) VALUES (?, 'm1', ?, 'custom', '客製影片', 1000, 'USD', 'usdt-trc20', 'USDT', ?, ?, ?, ?, ?, ?)").bind(id, kid, '10.000' + id.slice(-1), status, 'idem-' + id, at, end, req).run();
    const tryRun = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
    await order('R00000011', 'open', 'q1');
    err = await tryRun(() => order('R00000012', 'claimed', 'q1'));
    ok('orders_request：同一個請求同時只能有一張待付款或等確認的訂單', /UNIQUE/.test(err) && /orders\.request_id/.test(err), err);
    err = await tryRun(() => order('R00000013', 'cancelled', 'q1'));
    ok('orders_request：結案（取消、退回）的那幾張不算', err === '', err);
    await m.prepare("INSERT INTO custom_requests (id, member_id, creator_id, body, created_at, updated_at) VALUES ('c1', 'm1', ?, '想看一支短片', ?, ?)").bind(kid, at, at).run();
    const c1 = await one("SELECT status, budget, price, guard FROM custom_requests WHERE id = 'c1'");
    ok('新的客製請求：預設是等回覆（pending），預算、報價空著', same(c1, { status: 'pending', budget: null, price: null, guard: 0 }), c1);
    err = await tryRun(() => m.prepare("UPDATE custom_requests SET guard = 1 WHERE id = 'c1'").run());
    ok('custom_state：guard 不是 0 就整句失敗（錯誤裡認得出這個名字）', /custom_state/.test(err), err);
    await m.prepare("INSERT INTO custom_requests (id, member_id, creator_id, body, video_id, created_at, updated_at) VALUES ('c2', 'm1', ?, '另一支', 'aaaaaaaaaaaa', ?, ?)").bind(kid, at, at).run();
    err = await tryRun(() => m.prepare("UPDATE custom_requests SET video_id = 'aaaaaaaaaaaa' WHERE id = 'c1'").run());
    ok('custom_requests_video：一支影片只能交付給一個請求', /UNIQUE/.test(err) && /custom_requests\.video_id/.test(err), err);
    err = '';
    try { await migrate(m); } catch (e) { err = e.message; }
    ok('再跑一次 migrate：不會重做，也不會出錯', !err && (await one("SELECT value FROM meta WHERE key = 'schema'")).value === '18', err);
    // 升完之後網站照樣能用：創作者頁的方案照原本的價錢賣（sub 是 true）
    const app = createApp({ db: m, adminHash: await hashPassword('管理密碼', 1000), passwordRounds: 1000, clock: () => Date.parse('2026-12-02T00:00:00Z') });
    const res = await app(new Request('https://site.example/api/creators/' + kid));
    const page = await res.json().catch(() => null);
    ok('升完之後網站照樣能用：創作者頁的方案照原本的價錢賣（sub 是 true）', res.status === 200 && same(page.plans.map((p) => [p.name, p.month, p.year, p.life, p.sub]), [['銅牌', 300, 3000, null, true], ['銀牌', 600, null, 18000, true]]), page);
  } catch (e) {
    fail++;
    console.log('✗ 遷移的檢查中途出錯：' + (e.stack || e.message));
  } finally {
    m.close();
    // 只刪這個檢查自己開的暫時資料夾裡的檔案，再刪掉空的資料夾（不用遞迴刪除）
    for (const f of readdirSync(dir)) unlinkSync(join(dir, f));
    rmdirSync(dir);
  }
}

/* ---------- 網站：一位創作者三個方案、兩支影片 ---------- */
const site = await makeSite();
const { call, catalog, owner } = site;
const guest = site.jar('訪客');
const db = site.db;
const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
try {
  await site.upload('作品丙/作品丙_S01_E01.mp4', 'sales-video-1');
  await site.upload('作品丙/作品丙_S01_E02.mp4', 'sales-video-2');
  const [vA, vB] = await site.publishAll();
  const cara = await site.member('卡拉', 'cara@example.com');
  const amy = await site.member('小明', 'amy@example.com');    // 持有普通 30 天（訂閱）
  const bob = await site.member('小華', 'bob@example.com');    // 持有 VIP 門檻費
  const dan = await site.member('小丁', 'dan@example.com');    // 持有 VIP 30 天（單片解鎖打 8 折）
  const eve = await site.member('小戊', 'eve@example.com');    // 持有鑽石 30 天（單片解鎖免費）
  const fay = await site.member('小芳', 'fay@example.com');    // 單片解鎖買過影片 A
  const gus = await site.member('小谷', 'gus@example.com');    // 什麼都沒有：問價、開單用
  const ivy = await site.member('小艾', 'ivy@example.com');    // 開單之後才關掉開關的那幾張
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const kid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const P = {};
  for (const [key, name, month, year, life, buyOff] of [['p1', '普通', 300, 3000, null, 0], ['p2', 'VIP', 600, 6000, 9000, 20], ['p3', '鑽石', 1200, 12000, 24000, 100]]) {
    const r = await call(cara, 'POST', '/api/creator/plans', { name, month, year, life, buyOff });
    if (r.status !== 200) throw new Error(`方案建不起來：${name} → ${r.status} ${r.text}`);
    P[key] = r.data.id;
  }
  // 影片 A 是「單片解鎖 US$4.99」；B 是「VIP 以上」＋ 單片解鎖 US$2.99
  for (const v of [vA, vB]) await call(owner, 'PATCH', '/api/admin/club/videos/' + v.id, { creatorId: kid });
  await call(cara, 'PATCH', '/api/creator/videos/' + vA.id, { visibility: 'paid', price: 499 });
  await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: P.p2, price: 299 });
  await site.enablePay();

  const quote = (who, plan, term) => call(who, 'GET', `/api/fan/quote?plan=${plan}&term=${term}`);
  const vquote = (who, video) => call(who, 'GET', '/api/fan/video-quote?video=' + video);
  const order = (who, body) => call(who, 'POST', '/api/fan/orders', { method: 'usdt-trc20', idem: idem('sale'), ...body });
  const cancel = (who, id) => call(who, 'POST', `/api/fan/orders/${id}/cancel`, {});
  // 兩條網址（問價、開單）都回「不賣」（400 not-sold），而且沒有開出訂單
  const notSold = async (who, plan, term) => {
    const a = await quote(who, plan, term), b = await order(who, { kind: 'plan', plan, term });
    if (b.status === 200 && b.data.order.status === 'open') await cancel(who, b.data.order.id);
    return { ok: a.status === 400 && a.data.code === 'not-sold' && b.status === 400 && b.data.code === 'not-sold', got: [term, a.status, a.data, b.status, b.data && (b.data.order ? b.data.order.amount : b.data)] };
  };
  // 兩條網址都照這個價錢賣（開好的那張馬上取消，不影響後面）
  const sold = async (who, plan, term, price) => {
    const a = await quote(who, plan, term), b = await order(who, { kind: 'plan', plan, term });
    if (b.status === 200 && b.data.order.status === 'open') await cancel(who, b.data.order.id);
    return { ok: a.status === 200 && a.data.price === price && b.status === 200 && b.data.order.amount === price, got: [term, a.status, a.data, b.status, b.data && (b.data.order ? b.data.order.amount : b.data)] };
  };
  const every = async (list) => { const got = []; for (const f of list) got.push(await f()); return { ok: got.every((g) => g.ok), got: got.filter((g) => !g.ok).map((g) => g.got) }; };
  const setSw = (o) => call(cara, 'PUT', '/api/creator/sales', o);
  const saved = async () => (await first('SELECT sales FROM creators WHERE id = ?', kid)).sales;
  const viewer = async (who = guest) => (await call(who, 'GET', '/api/creators/' + kid)).data.plans;
  const pick = (list, id) => (list || []).find((p) => p.id === id);
  const sales = async (who = guest) => (await catalog(who)).plans.filter((p) => p.creator === kid).sort((a, b) => a.rank - b.rank).map((p) => p.sale);
  const lockOn = async (who, vid) => (await catalog(who)).videos.find((v) => v.id === vid)?.lock;
  const buy = async (who, body) => {
    const { order: o, confirm, made } = await site.purchase(who, body);
    if (!o || confirm.status !== 200) throw new Error(`買不了：${JSON.stringify(body)} → ${JSON.stringify((made || confirm).data)}`);
    return o;
  };
  let r, s;

  /* ---------- 全站規則 sales：管理端與創作者後台（第 10 條） ---------- */
  r = await call(owner, 'GET', '/api/admin/club/rules');
  ok('管理端的全站規則：預設多一段 sales，排在 tips 後面', same(r.data.rules.sales, DEFAULT_RULES.sales) && same(Object.keys(r.data.rules), Object.keys(DEFAULT_RULES)), r.data.rules);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { life: { min: 0, max: 50 }, custom: { min: 700, max: 600, open: 25 } } } });
  ok('管理端存 sales：最低 0、最高比最低低、請求上限 25 → 不合理的用預設（最高至少和最低一樣）', r.status === 200 && same(r.data.rules.sales, { life: { min: 100, max: 1000000 }, custom: { min: 700, max: 1000000, open: 3 } }), r.data);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { life: { min: 1, max: 1 }, custom: { min: 1, max: 1, open: 20 } } } });
  ok('管理端存 sales：最低 1 分、最高等於最低、請求上限 20 都可以', r.status === 200 && same(r.data.rules.sales, { life: { min: 1, max: 1 }, custom: { min: 1, max: 1, open: 20 } }), r.data);
  r = await call(cara, 'GET', '/api/creator/me');
  ok('創作者後台拿到的全站規則也有 sales（表單寫出範圍）', same(r.data.rules?.sales, { life: { min: 1, max: 1 }, custom: { min: 1, max: 1, open: 20 } }), r.data.rules);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: DEFAULT_RULES.sales } });
  ok('管理端把 sales 整組送回預設', r.status === 200 && same(r.data.rules.sales, DEFAULT_RULES.sales), r.data);

  /* ---------- 預設：sales 是 NULL 時，五種照舊（第 1 條） ---------- */
  ok('預設：creators.sales 是 NULL（從來沒存過）', (await saved()) === null);
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('收費方式頁：沒存過 = 門檻費、單片解鎖、普通／VIP、訂閱制開著，客製影片關著；說明、起價空的', r.status === 200 && same(r.data.sales, { ...SW, note: '', min: null }), r.data);
  let c = r.data.counts || {};
  ok('影響說明的數字：只用門檻費賣的 0 個；有門檻費價錢的是 VIP 與鑽石；只能單片解鎖的影片 1 支、有單片解鎖價的 2 支',
    same(c.gateOnly, { n: 0, names: [] }) && same(c.gatePrices, [{ id: P.p2, name: 'VIP', price: 9000 }, { id: P.p3, name: '鑽石', price: 24000 }]) && c.paidOnly === 1 && c.priced === 2, c);
  ok('影響說明的數字：販售中 3 個都有在賣、普通／VIP 關掉時會賣「普通」、進行中的客製請求 0、還沒有人訂閱、版面還沒自訂 = 有方案區塊',
    c.active === 3 && c.sellable === 3 && same(c.theOne, { id: P.p1, name: '普通' }) && c.customOpen === 0 && c.customPending === 0 && c.subscribers === 0 && c.plansBlock === true, c);
  r = await call(cara, 'GET', '/api/creator/me');
  ok('/api/creator/me：創作者多帶 sales（完整一份）與客製請求數（等回覆、要交付、全部）', same(r.data.creator?.sales, { ...SW, note: '', min: null }) && same(r.data.creator?.custom, { pending: 0, paid: 0, all: 0 }), r.data.creator);
  r = await call(owner, 'GET', '/api/admin/club/creators');
  ok('管理端的創作者清單：每一位多帶開了哪幾種收費方式（只有五個真假）', same(pick(r.data.items, kid)?.sales, SW), r.data.items);
  let cat = await catalog(amy);
  ok('片庫清單的創作者多帶 sales（只有五個真假，沒有說明與起價）', same(pick(cat.creators, kid)?.sales, SW), cat.creators);
  ok('片庫清單的方案多帶 sale：普通只用訂閱賣；VIP、鑽石訂閱與門檻費都賣', same(await sales(), [{ sub: true, gate: false }, { sub: true, gate: true }, { sub: true, gate: true }]), await sales());
  ok('帳號選單的資料（club）不帶收費方式', !!cat.club && !('sales' in cat.club), cat.club);
  let vp = await viewer();
  ok('創作者頁的方案：照填的價錢（都在賣），多帶 sub', same(vp.map((p) => [p.name, p.month, p.year, p.life, p.sub]), [['普通', 300, 3000, null, true], ['VIP', 600, 6000, 9000, true], ['鑽石', 1200, 12000, 24000, true]]), vp);
  s = await every([[P.p1, 'month', 300], [P.p1, 'year', 3000], [P.p2, 'month', 600], [P.p2, 'year', 6000], [P.p2, 'life', 9000], [P.p3, 'month', 1200], [P.p3, 'year', 12000], [P.p3, 'life', 24000]].map(([p, t, price]) => () => sold(gus, p, t, price)));
  ok('預設：每個方案每種買法，問價與開單都是填的價錢（和改之前一樣）', s.ok, s.got);
  s = await notSold(gus, P.p1, 'life');
  ok('預設：普通沒有填門檻費 → 問價與開單都回「不賣」（和改之前一樣）', s.ok, s.got);
  r = await vquote(gus, vA.id);
  ok('預設：單片解鎖的問價照原價', r.status === 200 && r.data.price === 499, r.data);

  // 準備持有的人（全部在預設下買，順便確認開單、確認收款照舊）
  await buy(amy, { kind: 'plan', plan: P.p1, term: 'month' });
  await buy(bob, { kind: 'plan', plan: P.p2, term: 'life' });
  await buy(dan, { kind: 'plan', plan: P.p2, term: 'month' });
  await buy(eve, { kind: 'plan', plan: P.p3, term: 'month' });
  await buy(fay, { kind: 'video', video: vA.id });
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('影響說明的數字：訂閱中的觀眾 3 位（付門檻費的不算）', r.data.counts.subscribers === 3, r.data.counts);
  r = await quote(amy, P.p2, 'month');
  ok('手上是普通 30 天、買 VIP 30 天：要走升級（409），附上升級要補多少（升級有賣）', r.status === 409 && r.data.code === 'upgrade' && Number.isInteger(r.data.upgrade) && r.data.upgrade > 0, r.data);

  /* ---------- 收費方式頁：GET／PUT /api/creator/sales ---------- */
  r = await setSw({ custom: true });
  ok('PUT { custom: true }：只改客製影片，其他照預設；回傳和 GET 一樣（sales、counts）', r.status === 200 && same(r.data.sales, { ...sw({ custom: true }), note: '', min: null }) && r.data.counts?.active === 3 && r.data.counts?.plansBlock === true, r.data);
  ok('資料庫只存送來的那一格', (await saved()) === '{"custom":true}', await saved());
  r = await setSw({ note: '  做你想看的\n短片  ', min: 800 });
  ok('說明與起價另外送：客製影片的開關不會被蓋掉；說明的換行變空白、前後的空白拿掉', r.status === 200 && r.data.sales.custom === true && r.data.sales.note === '做你想看的 短片' && r.data.sales.min === 800, r.data.sales);
  ok('資料庫：開關、說明、起價各一格', same(JSON.parse(await saved()), { custom: true, note: '做你想看的 短片', min: 800 }), await saved());
  const keep = await saved();
  const bad = [];
  for (const [body, field] of [[{ gate: 'no' }, 'gate'], [{ sub: 1 }, 'sub'], [{ custom: false, tiers: null }, 'tiers'], [{ note: '字'.repeat(201) }, 'note'], [{ min: 499 }, 'min'], [{ min: 1000001 }, 'min'], [{ min: 12.5 }, 'min'], [{ min: 'abc' }, 'min'], [{ min: -1 }, 'min']]) {
    const x = await setSw(body);
    if (!(x.status === 400 && x.data.field === field)) bad.push([body, x.status, x.data]);
  }
  ok('不合規的一格回 400（附欄位）：開關不是真假、說明超過 200 字、起價不在 US$5.00～US$10,000.00 或不是整數', bad.length === 0, bad);
  ok('有一格不合規就整筆不存（{ custom: false, tiers: null } 的客製影片沒有被關掉）', (await saved()) === keep, await saved());
  r = await setSw({ min: 499 });
  ok('起價的錯誤寫出範圍（US$5.00～US$10,000.00）', r.data.error.includes('US$5.00') && r.data.error.includes('US$10,000.00'), r.data);
  r = await setSw({ note: '字'.repeat(200) });
  ok('說明剛好 200 個字可以（照字算）', r.status === 200 && [...r.data.sales.note].length === 200, r.data);
  r = await setSw({ hack: true, note: '做你想看的 短片' });
  ok('不認得的欄位不存', r.status === 200 && (await saved()) === keep, await saved());
  r = await setSw({ min: null });
  const r2 = await setSw({ min: '' });
  ok('起價可以清空（null 或空字串 → 照全站最低）', r.status === 200 && r.data.sales.min === null && r2.status === 200 && r2.data.sales.min === null && JSON.parse(await saved()).min === null, [r.data.sales, r2.data.sales]);
  await setSw({ min: 800 });
  // 起價只收數字本身（後台第二輪，和預算、報價一樣）：先 Number() 的話 [900]、'1000'、'0x384'（十六進位 = 900）會被當成 900、1000、900 存下來
  const minKeep = await saved(), minBad = [];
  for (const v of [[900], '1000', '  900  ', '0x384', true, false, {}, []]) {
    const x = await setSw({ min: v });
    if (!(x.status === 400 && x.data.field === 'min')) minBad.push([v, x.status, x.data]);
  }
  ok('起價只收數字本身：[900]、"1000"、"  900  "、"0x384"、true、false、{}、[] 都回 400（欄位 min），存的起價還是 US$8.00', minBad.length === 0 && (await saved()) === minKeep && JSON.parse(minKeep).min === 800, [minBad, await saved()]);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { ...DEFAULT_RULES.sales, custom: { min: 1000, max: 5000, open: 3 } } } });
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('業主把客製影片的最低報價調成 US$10.00：存的起價 US$8.00 讀出來夾成 US$10.00（存的不改）', r.data.sales.min === 1000 && JSON.parse(await saved()).min === 800, [r.data.sales, await saved()]);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: DEFAULT_RULES.sales } });
  const [x1, x2] = await Promise.all([setSw({ single: false }), setSw({ tiers: false })]);
  const both = JSON.parse(await saved());
  ok('兩個開關同時存：兩個都留著（只改 JSON 裡送來的那一格，不會互相蓋掉）', x1.status === 200 && x2.status === 200 && both.single === false && both.tiers === false && both.custom === true && both.note === '做你想看的 短片', both);
  await setSw({ single: true, tiers: true });
  ok('不是創作者的會員不能看、不能改（403）；沒登入 401', (await call(amy, 'GET', '/api/creator/sales')).status === 403 && (await call(amy, 'PUT', '/api/creator/sales', { custom: false })).status === 403 && (await call(guest, 'GET', '/api/creator/sales')).status === 401);
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'suspended' });
  const held = await saved();
  ok('被停權的創作者不能看、不能改收費方式（403），存的不變', (await setSw({ custom: false })).status === 403 && (await call(cara, 'GET', '/api/creator/sales')).status === 403 && (await saved()) === held);
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'active' });
  r = await call(owner, 'GET', '/api/admin/club/creators');
  cat = await catalog(guest);
  ok('管理端與片庫清單看得到客製影片開著（只有五個真假，沒有說明與起價）', same(pick(r.data.items, kid)?.sales, sw({ custom: true })) && same(pick(cat.creators, kid)?.sales, sw({ custom: true })), [pick(r.data.items, kid)?.sales, pick(cat.creators, kid)?.sales]);
  // 客製請求的數字從 custom_requests 算（請求的網址在段 1b；這裡直接寫進資料表）
  const at = new Date(site.time.now).toISOString();
  for (const [id, status] of [['cr1', 'pending'], ['cr2', 'quoted'], ['cr3', 'paid'], ['cr4', 'declined']]) {
    await db.prepare("INSERT INTO custom_requests (id, member_id, creator_id, body, status, created_at, updated_at) VALUES (?, ?, ?, '想看一支短片', ?, ?, ?)").bind(id, amy.id, kid, status, at, at).run();
  }
  r = await call(cara, 'GET', '/api/creator/me');
  ok('/api/creator/me 的客製請求數從 custom_requests 算：等回覆 1、要交付 1、全部 4', same(r.data.creator.custom, { pending: 1, paid: 1, all: 4 }), r.data.creator.custom);
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('收費方式頁：進行中的客製請求（等回覆、已報價、製作中）3 個，其中等回覆 1 個', r.data.counts.customOpen === 3 && r.data.counts.customPending === 1, r.data.counts);
  await db.prepare('DELETE FROM custom_requests WHERE creator_id = ?').bind(kid).run();
  await setSw({ custom: false });

  /* ---------- 開關擋問價與開單，兩條網址都測（第 2 條） ---------- */
  // 門檻費
  r = await setSw({ gate: false });
  ok('關掉門檻費', r.status === 200 && r.data.sales.gate === false && r.data.counts.sellable === 3, r.data);
  s = await every([() => notSold(gus, P.p2, 'life'), () => notSold(gus, P.p3, 'life')]);
  ok('門檻費關著：VIP、鑽石的門檻費問價與開單都回「不賣」', s.ok, s.got);
  s = await notSold(bob, P.p3, 'upgrade');
  ok('門檻費關著：手上是門檻費（VIP）的人升級到鑽石也不賣（門檻費之間的升級跟著這個開關）', s.ok, s.got);
  s = await every([() => sold(gus, P.p2, 'month', 600), () => sold(gus, P.p3, 'year', 12000)]);
  ok('門檻費關著：訂閱照賣', s.ok, s.got);
  vp = await viewer();
  ok('門檻費關著：創作者頁的方案不寫門檻費（life 是 null），訂閱照寫', same(vp.map((p) => [p.month, p.life]), [[300, null], [600, null], [1200, null]]), vp);
  cat = await catalog(guest);
  ok('門檻費關著：片庫清單的開關與方案的 sale.gate 都跟著變', pick(cat.creators, kid)?.sales.gate === false && same(await sales(), [{ sub: true, gate: false }, { sub: true, gate: false }, { sub: true, gate: false }]), await sales());
  await setSw({ gate: true });
  s = await sold(bob, P.p3, 'upgrade', 15000);
  ok('門檻費打開：手上是門檻費的人升級到鑽石，補門檻費的差（240 − 90 = US$150.00）', s.ok, s.got);

  // 單片解鎖
  ok('單片解鎖開著：VIP 持有人看影片 A 的鎖頭是打 8 折的價錢、原價、折扣，鑽石直接看', same(await lockOn(dan, vA.id), { price: 399, base: 499, off: 20, free: P.p3 }), await lockOn(dan, vA.id));
  const early = (await order(ivy, { kind: 'video', video: vA.id })).data.order;   // 開單之後才關掉的那一張
  await call(ivy, 'POST', `/api/fan/orders/${early.id}/paid`, { ref: 'tx-early' });
  r = await setSw({ single: false });
  ok('關掉單片解鎖', r.status === 200 && r.data.sales.single === false, r.data);
  r = await vquote(gus, vA.id);
  ok('單片解鎖關著：問價回「這位創作者現在不開放單片解鎖。」（409）', r.status === 409 && r.data.error === '這位創作者現在不開放單片解鎖。', r.data);
  r = await order(gus, { kind: 'video', video: vA.id });
  ok('單片解鎖關著：開單也回 409（同一句），沒有開出訂單', r.status === 409 && r.data.error === '這位創作者現在不開放單片解鎖。' && (await first("SELECT COUNT(*) AS n FROM orders WHERE member_id = ? AND kind = 'video'", gus.id)).n === 0, r.data);
  ok('單片解鎖關著：「某方案以上」另外標價的影片 B 也不能單片解鎖（問價、開單都 409）', (await vquote(amy, vB.id)).status === 409 && (await order(amy, { kind: 'video', video: vB.id })).status === 409);
  ok('單片解鎖關著：鎖頭拿掉價錢、原價、折扣，保留「鑽石直接看」', same(await lockOn(dan, vA.id), { free: P.p3 }), await lockOn(dan, vA.id));
  ok('單片解鎖關著：影片 B 的鎖頭保留要的方案（VIP）與直接看的方案（鑽石），沒有價錢', same(await lockOn(amy, vB.id), { plan: P.p2, free: P.p3 }), await lockOn(amy, vB.id));
  ok('單片解鎖關著：持有「單片解鎖免費」（鑽石）的人照樣直接看（片庫不鎖、影片 200）', !(await lockOn(eve, vA.id)) && (await call(eve, 'GET', '/media/' + vA.id)).status === 200);
  ok('單片解鎖關著：之前買過的人照樣能看', (await call(fay, 'GET', '/media/' + vA.id)).status === 200 && (await catalog(fay)).videos.find((v) => v.id === vA.id).bought === true);
  ok('單片解鎖關著：沒買過、沒有方案的人看不到（403）', (await call(gus, 'GET', '/media/' + vA.id)).status === 403);
  r = await call(owner, 'POST', `/api/admin/club/orders/${early.id}/confirm`, {});
  ok('開單之後才關掉單片解鎖：業主確認照樣生效，買到的人看得到', r.status === 200 && r.data.order.status === 'paid' && (await call(ivy, 'GET', '/media/' + vA.id)).status === 200, r.data);
  await setSw({ single: true });
  r = await vquote(gus, vA.id);
  ok('單片解鎖打開：問價恢復原價', r.status === 200 && r.data.price === 499, r.data);

  // 普通／VIP
  r = await setSw({ tiers: false });
  ok('關掉普通／VIP：只剩「普通」在賣', r.status === 200 && same(r.data.counts.theOne, { id: P.p1, name: '普通' }), r.data.counts);
  s = await every([() => sold(gus, P.p1, 'month', 300), () => sold(gus, P.p1, 'year', 3000)]);
  ok('普通／VIP 關著：排在最低、有在賣的「普通」照賣', s.ok, s.got);
  s = await every([() => notSold(gus, P.p2, 'month'), () => notSold(gus, P.p2, 'life'), () => notSold(gus, P.p3, 'year'), () => notSold(gus, P.p3, 'life')]);
  ok('普通／VIP 關著：VIP、鑽石每一種買法都不賣', s.ok, s.got);
  s = await every([() => notSold(amy, P.p2, 'upgrade'), () => notSold(bob, P.p3, 'upgrade')]);
  ok('普通／VIP 關著：升級到不賣的方案也不賣（手上是訂閱、門檻費都一樣）', s.ok, s.got);
  vp = await viewer();
  ok('普通／VIP 關著：創作者頁只有普通有價錢；VIP、鑽石照樣列出（持有的人看得到名稱），價錢都是 null', same(vp.map((p) => [p.name, p.month, p.year, p.life]), [['普通', 300, 3000, null], ['VIP', null, null, null], ['鑽石', null, null, null]]), vp);
  ok('普通／VIP 關著：片庫清單只有普通的 sale 有在賣', same(await sales(), [{ sub: true, gate: false }, { sub: false, gate: false }, { sub: false, gate: false }]), await sales());
  ok('普通／VIP 關著：持有的人照樣看（VIP 持有人看影片 B）', (await call(dan, 'GET', '/media/' + vB.id)).status === 200);
  r = await setSw({ sub: false });
  ok('普通／VIP 與訂閱制都關著：普通照開關一種都不賣，換下一個能賣的 VIP', same(r.data.counts.theOne, { id: P.p2, name: 'VIP' }), r.data.counts);
  s = await every([() => sold(gus, P.p2, 'life', 9000), () => notSold(gus, P.p2, 'month'), () => notSold(gus, P.p1, 'month'), () => notSold(gus, P.p3, 'life')]);
  ok('普通／VIP 與訂閱制都關著：只賣 VIP 的門檻費', s.ok, s.got);
  await setSw({ tiers: true, sub: true });

  // 訂閱制
  const early2 = (await order(ivy, { kind: 'plan', plan: P.p1, term: 'month' })).data.order;   // 開單之後才關掉的那一張
  await call(ivy, 'POST', `/api/fan/orders/${early2.id}/paid`, { ref: 'tx-early2' });
  r = await setSw({ sub: false });
  ok('關掉訂閱制', r.status === 200 && r.data.sales.sub === false, r.data);
  s = await every([() => notSold(gus, P.p1, 'month'), () => notSold(gus, P.p1, 'year'), () => notSold(gus, P.p2, 'month'), () => notSold(gus, P.p3, 'year')]);
  ok('訂閱制關著（問價與開單）：30 天、365 天都不賣', s.ok, s.got);
  s = await notSold(amy, P.p1, 'month');
  ok('訂閱制關著：手上是訂閱的人也不能續訂', s.ok, s.got);
  s = await every([() => sold(gus, P.p2, 'life', 9000), () => sold(gus, P.p3, 'life', 24000)]);
  ok('訂閱制關著：門檻費照賣', s.ok, s.got);
  s = await every([() => notSold(amy, P.p2, 'upgrade'), () => notSold(amy, P.p3, 'upgrade')]);
  ok('訂閱制關著：手上是訂閱的人升級不賣（那種升級用訂閱的剩餘天數算），不會算出 0 元', s.ok, s.got);
  s = await sold(bob, P.p3, 'upgrade', 15000);
  ok('訂閱制關著：手上是門檻費的人升級照樣賣（跟著門檻費的開關）', s.ok, s.got);
  vp = await viewer();
  ok('訂閱制關著：創作者頁 30 天、365 天都是 null，門檻費照寫', same(vp.map((p) => [p.month, p.year, p.life]), [[null, null, null], [null, null, 9000], [null, null, 24000]]), vp);
  ok('訂閱制關著：片庫清單的 sale.sub 都是 false', same(await sales(), [{ sub: false, gate: false }, { sub: false, gate: true }, { sub: false, gate: true }]), await sales());
  r = await call(owner, 'POST', `/api/admin/club/orders/${early2.id}/confirm`, {});
  ok('開單之後才關掉訂閱制：業主確認照樣生效（和停售的方案同一個先例）', r.status === 200 && r.data.order.status === 'paid', r.data);
  await setSw({ sub: true });

  // 五種全關
  r = await setSw({ gate: false, single: false, custom: false, tiers: false, sub: false });
  ok('五種全關也可以：方案一個都不賣（theOne 是 null、有在賣的 0 個）', r.status === 200 && Object.values(switchesOf(r.data.sales)).every((v) => v === false) && r.data.counts.theOne === null && r.data.counts.sellable === 0, r.data);
  s = await every([P.p1, P.p2, P.p3].flatMap((p) => ['month', 'year', 'life'].map((t) => () => notSold(gus, p, t))));
  ok('五種全關：每個方案每一種買法都不賣', s.ok, s.got);
  r = await order(gus, { kind: 'tip', creator: kid, amount: 100 });
  ok('五種全關：只剩打賞', r.status === 200 && r.data.order.amount === 100, r.data);
  if (r.status === 200) await cancel(gus, r.data.order.id);
  vp = await viewer();
  ok('五種全關：創作者頁的方案照樣列出，價錢全部是 null', vp.length === 3 && vp.every((p) => p.month === null && p.year === null && p.life === null), vp);
  await setSw({ gate: true, single: true, tiers: true, sub: true });

  /* ---------- 只賣門檻費的方案：sub = false（第 3 條） ---------- */
  const badPlan = [];
  for (const [body, field] of [[{ name: '門檻', sub: false }, 'life'], [{ name: '門檻', sub: false, life: 50 }, 'life'], [{ name: '門檻', sub: false, life: 1000001 }, 'life'], [{ name: '門檻', sub: false, life: 30000, year: 3000 }, 'year'], [{ name: '門檻', sub: 'no', life: 30000 }, 'sub']]) {
    const x = await call(cara, 'POST', '/api/creator/plans', body);
    if (!(x.status === 400 && x.data.field === field)) badPlan.push([body, x.status, x.data]);
  }
  ok('新增只賣門檻費的方案：門檻費必填、要在 US$1.00～US$10,000.00、365 天不能填、sub 只能是真假（各自回 400 與欄位）', badPlan.length === 0, badPlan);
  r = await call(cara, 'POST', '/api/creator/plans', { name: '門檻', sub: false, life: 30000 });
  const gp = r.data.id;
  const shape = (p) => p && [p.month, p.year, p.life, p.sub];
  ok('新增「門檻」（不用訂閱賣，門檻費 US$300.00）', r.status === 200 && same(shape(pick(r.data.items, gp)), [null, null, 30000, false]), r.data);
  ok('資料表：sub_on = 0、365 天是 NULL、30 天那一格存成門檻費（資料表規定不能空才存）', same(await first('SELECT sub_on, month_price, year_price, life_price FROM plans WHERE id = ?', gp), { sub_on: 0, month_price: 30000, year_price: null, life_price: 30000 }));
  const studio = pick((await call(cara, 'GET', '/api/creator/plans')).data.items, gp);
  const adminP = pick((await call(owner, 'GET', `/api/admin/club/creators/${kid}/plans`)).data.items, gp);
  const fanP = pick(await viewer(amy), gp);
  ok('planOf：30 天、365 天是 null、sub 是 false（創作者後台、管理端、觀眾都一樣）', [studio, adminP, fanP].every((p) => same(shape(p), [null, null, 30000, false])), [studio, adminP, fanP]);
  s = await every([() => notSold(gus, gp, 'month'), () => notSold(gus, gp, 'year')]);
  ok('只賣門檻費的方案：30 天、365 天問價與開單都不賣（不會拿資料表裡的那一格來賣）', s.ok, s.got);
  s = await sold(gus, gp, 'life', 30000);
  ok('只賣門檻費的方案：門檻費照賣（US$300.00）', s.ok, s.got);
  ok('片庫清單：「門檻」的 sale 是 { sub: false, gate: true }', same((await sales())[3], { sub: false, gate: true }), await sales());
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('收費方式頁：只用門檻費賣的 1 個（門檻）；有門檻費價錢的多了「門檻」', same(r.data.counts.gateOnly, { n: 1, names: ['門檻'] }) && same(r.data.counts.gatePrices.map((g) => g.name), ['VIP', '鑽石', '門檻']) && r.data.counts.active === 4, r.data.counts);
  // 影響說明的「關掉會停賣幾個」照現在的開關算（段 2 對手檢查：gateOnly 只看方案有沒有用訂閱賣，訂閱制、普通／VIP 關著時門檻費那一列的數字、訂閱制那一列的句子會寫錯）。
  // 門檻費、訂閱制、普通／VIP 的八種組合：每一種都和寫好的答案對一次，也和創作者頁真的在賣的方案對一次（把那一個開關真的切過去，看哪幾個不賣了）
  const ORDER = [P.p1, P.p2, P.p3, gp], NAME = { [P.p1]: '普通', [P.p2]: 'VIP', [P.p3]: '鑽石', [gp]: '門檻' };
  const soldNow = async () => { const vs = await viewer(); return ORDER.filter((id) => { const p = pick(vs, id); return !!p && (p.month != null || p.year != null || p.life != null); }); };
  // [門檻費, 訂閱制, 普通／VIP] 開著是 1 → [gateStop 的名稱, subStop 的名稱, gateLeft]
  const STOPS = {
    '111': [['門檻'], ['普通'], 3], '110': [[], ['普通'], 1], '101': [['VIP', '鑽石', '門檻'], ['普通'], 3], '100': [['VIP'], ['普通'], 1],
    '011': [['門檻'], ['普通', 'VIP', '鑽石'], 0], '010': [[], ['普通'], 0], '001': [['VIP', '鑽石', '門檻'], ['普通', 'VIP', '鑽石'], 0], '000': [['VIP'], ['普通'], 0],
  };
  const comboBad = [];
  for (const [code, [gateNames, subNames, left]] of Object.entries(STOPS)) {
    const sw = { gate: code[0] === '1', sub: code[1] === '1', tiers: code[2] === '1' };
    const got = (await setSw(sw)).data.counts, now = await soldNow(), real = {};
    for (const k of ['gate', 'sub']) {
      await setSw({ ...sw, [k]: !sw[k] });
      const other = await soldNow(), [on, off] = sw[k] ? [now, other] : [other, now];
      real[k] = on.filter((id) => !off.includes(id)).map((id) => NAME[id]);
      if (k === 'sub') real.left = (sw.sub ? other : now).length;
    }
    await setSw(sw);
    const want = { gateStop: { n: gateNames.length, names: gateNames }, subStop: { n: subNames.length, names: subNames }, gateLeft: left };
    const seen = { gateStop: got.gateStop, subStop: got.subStop, gateLeft: got.gateLeft };
    const truth = { gateStop: { n: real.gate.length, names: real.gate }, subStop: { n: real.sub.length, names: real.sub }, gateLeft: real.left };
    if (!same(seen, want) || !same(truth, want)) comboBad.push({ code, seen, want, truth });
  }
  ok('門檻費、訂閱制、普通／VIP 八種組合：gateStop、subStop（開著時是關掉會停賣的，關著時是關掉之後停賣了的）、gateLeft（關掉訂閱制之後還在賣的）都對，和創作者頁真的在賣的一樣', comboBad.length === 0 && Object.keys(STOPS).length === 8, comboBad);
  await setSw({ gate: true, sub: true, tiers: true });
  s = await notSold(amy, gp, 'upgrade');
  ok('手上是訂閱的人升級到只賣門檻費的方案：不賣（第一條 0 元的路）', s.ok, s.got);
  s = await sold(bob, gp, 'upgrade', 21000);
  ok('手上是門檻費的人升級到只賣門檻費的方案：補門檻費的差（300 − 90 = US$210.00）', s.ok, s.got);
  const patch = (id, body) => call(cara, 'PATCH', '/api/creator/plans/' + id, body);
  const row = () => first('SELECT sub_on, month_price, year_price, life_price FROM plans WHERE id = ?', gp);
  r = await patch(gp, { sub: true });
  ok('改成用訂閱賣卻沒有一起送 30 天的價錢 → 400（欄位 month；不拿舊的那一格補）', r.status === 400 && r.data.field === 'month' && r.data.error === '要用訂閱賣，請填 30 天的價錢。', r.data);
  r = await patch(gp, { sub: true, month: 1500, year: 15000 });
  ok('改成用訂閱賣並填 30 天、365 天：照填的價錢', r.status === 200 && same(shape(pick(r.data.items, gp)), [1500, 15000, 30000, true]) && same(await row(), { sub_on: 1, month_price: 1500, year_price: 15000, life_price: 30000 }), [r.data, await row()]);
  r = await patch(gp, { sub: false, year: 15000 });
  ok('改回不用訂閱賣、又明確送了 365 天 → 400（欄位 year）', r.status === 400 && r.data.field === 'year', r.data);
  r = await patch(gp, { sub: false });
  ok('改回不用訂閱賣：365 天自動清掉，30 天那一格重寫成門檻費', r.status === 200 && same(shape(pick(r.data.items, gp)), [null, null, 30000, false]) && same(await row(), { sub_on: 0, month_price: 30000, year_price: null, life_price: 30000 }), [r.data, await row()]);
  r = await patch(gp, { life: 32000 });
  ok('沒帶 sub = 維持原本的（不用訂閱賣）；改門檻費時 30 天那一格跟著重寫', r.status === 200 && same(await row(), { sub_on: 0, month_price: 32000, year_price: null, life_price: 32000 }), [r.data, await row()]);
  r = await patch(P.p1, { about: '入門的方案' });
  ok('只改介紹：sub 維持原本的（true），價錢不動', r.status === 200 && same(shape(pick(r.data.items, P.p1)), [300, 3000, null, true]), r.data);
  // 舊方案的門檻費超出業主後來改的範圍：照樣賣，只改名字可以；改價錢時才要調
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { ...DEFAULT_RULES.sales, life: { min: 100, max: 20000 } } } });
  r = await patch(gp, { name: '門檻會員' });
  ok('門檻費的範圍調低之後：只改名字照樣可以（不檢查價錢）', r.status === 200 && pick(r.data.items, gp)?.name === '門檻會員', r.data);
  r = await patch(gp, { life: 31000 });
  ok('門檻費的範圍調低之後：改門檻費要在新的範圍內（400，欄位 life）', r.status === 400 && r.data.field === 'life', r.data);
  s = await sold(gus, gp, 'life', 32000);
  ok('門檻費的範圍調低之後：舊的門檻費照樣賣', s.ok, s.got);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: DEFAULT_RULES.sales } });
  await patch(gp, { life: 30000 });
  // 方案的價錢只收數字本身（後台第二輪，和預算、報價、起價、單片解鎖的價錢一樣）：先 Number() 的話 [30000]、'30000' 會被當成 30000 存下來
  const planRows = async () => JSON.stringify((await db.prepare('SELECT * FROM plans WHERE creator_id = ? ORDER BY rowid').bind(kid).all()).results);
  const plansKeep = await planRows(), typeBad = [];
  for (const [body, field] of [[{ name: '型別', sub: false, life: [30000] }, 'life'], [{ name: '型別', sub: false, life: '30000' }, 'life'], [{ name: '型別', sub: false, life: true }, 'life'],
    [{ name: '型別', month: '300' }, 'month'], [{ name: '型別', month: [300] }, 'month'], [{ name: '型別', month: 300, year: '3000' }, 'year'], [{ name: '型別', month: 300, life: [9000] }, 'life']]) {
    const x = await call(cara, 'POST', '/api/creator/plans', body);
    if (!(x.status === 400 && x.data.field === field)) typeBad.push(['POST', body, x.status, x.data]);
  }
  for (const [id, body, field] of [[gp, { life: '31000' }, 'life'], [gp, { life: [31000] }, 'life'], [P.p1, { month: '400' }, 'month'], [P.p1, { month: 300, year: [2900] }, 'year']]) {
    const x = await patch(id, body);
    if (!(x.status === 400 && x.data.field === field)) typeBad.push(['PATCH', body, x.status, x.data]);
  }
  ok('方案的價錢只收數字本身：新增、修改時 [30000]、"30000"、true 的門檻費，"300"、[300] 的 30 天，"3000"、[2900] 的 365 天都回 400（附欄位）；方案沒有多、也沒有變', typeBad.length === 0 && (await planRows()) === plansKeep, typeBad);

  /* ---------- 三條 0 元升級的路都要擋（第 4 條） ---------- */
  const amyRows = async () => JSON.stringify((await db.prepare('SELECT plan_id, term, starts_at, ends_at, void FROM entitlements WHERE member_id = ? ORDER BY rowid').bind(amy.id).all()).results);
  const amyBefore = await amyRows();
  const paths = [await notSold(amy, gp, 'upgrade')];   // 目標只賣門檻費（sub_on = 0）
  await setSw({ sub: false });
  paths.push(await notSold(amy, P.p3, 'upgrade'));     // 訂閱制關著
  await setSw({ sub: true, tiers: false });
  paths.push(await notSold(amy, P.p3, 'upgrade'));     // 普通／VIP 關著，升級到不賣的方案
  await setSw({ tiers: true });
  ok('三條 0 元升級的路都回「不賣」：目標只賣門檻費、訂閱制關著、普通／VIP 關著升級到不賣的方案', paths.every((x) => x.ok), paths.map((x) => x.got));
  ok('這三條都沒有開出升級的訂單，整個網站也沒有任何一張 0 元的訂單；小明持有的時段沒有變',
    (await first("SELECT COUNT(*) AS n FROM orders WHERE member_id = ? AND term = 'upgrade'", amy.id)).n === 0 && (await first('SELECT COUNT(*) AS n FROM orders WHERE amount = 0')).n === 0 && (await amyRows()) === amyBefore);

  /* ---------- 升級的路線變了（第 5 條） ---------- */
  const dora = await site.member('朵拉', 'dora@example.com');
  const hal = await site.member('小哈', 'hal@example.com');
  const jay = await site.member('小傑', 'jay@example.com');
  await call(dora, 'POST', '/api/creator/apply', { name: '朵拉的頻道' });
  const app2 = (await call(owner, 'GET', '/api/admin/club/apps')).data.items.find((a) => a.memberId === dora.id);
  await call(owner, 'POST', `/api/admin/club/apps/${app2.id}/approve`, {});
  const DP = {};
  for (const [key, name, month, life] of [['d1', '入門', 300, 3000], ['d2', '進階', 1000, 10000], ['d3', '頂級', 2000, 20000]]) DP[key] = (await call(dora, 'POST', '/api/creator/plans', { name, month, life })).data.id;
  const quoteOf = async (id) => JSON.parse((await first('SELECT quote FROM orders WHERE id = ?', id)).quote);
  await buy(jay, { kind: 'plan', plan: DP.d1, term: 'life' });
  const up = await buy(jay, { kind: 'plan', plan: DP.d2, term: 'upgrade' });
  const upQ = await quoteOf(up.id);
  ok('門檻費之間的升級：快照記著當時賣的價錢與路線（via: life）；路線沒變，確認照樣生效', up.amount === 7000 && upQ.via === 'life' && upQ.month === 1000 && upQ.year === null && upQ.life === 10000, upQ);
  await buy(hal, { kind: 'plan', plan: DP.d1, term: 'life' });
  const X = (await order(hal, { kind: 'plan', plan: DP.d3, term: 'upgrade' })).data.order;
  const Y = (await order(hal, { kind: 'plan', plan: DP.d3, term: 'upgrade' })).data.order;
  ok('小哈手上是入門的門檻費：開兩張升級到頂級的單，都是補門檻費的差（200 − 30 = US$170.00），路線是 life', X.amount === 17000 && Y.amount === 17000 && (await quoteOf(X.id)).via === 'life', [X.amount, Y.amount, await quoteOf(X.id)]);
  await call(hal, 'POST', `/api/fan/orders/${X.id}/paid`, { ref: 'tx-x' });
  await call(hal, 'POST', `/api/fan/orders/${Y.id}/paid`, { ref: 'tx-y' });
  await buy(hal, { kind: 'plan', plan: DP.d2, term: 'month' });   // 確認之前又買了比較高的訂閱，先被確認了
  r = await call(owner, 'POST', `/api/admin/club/orders/${X.id}/confirm`, {});
  ok('確認升級單：路線變了（現在手上最高的是訂閱）→ mismatch（409），不照原樣生效', r.status === 409 && r.data.code === 'mismatch' && r.data.error === '這段時間會員手上的方案變了，這張升級的訂單不能照原樣生效。請退回這張並退款，請他重新買。', r.data);
  ok('那一張還在等確認，什麼都沒寫進去（沒有頂級的時段、沒有花費）', (await first('SELECT status FROM orders WHERE id = ?', X.id)).status === 'claimed' && (await first('SELECT COUNT(*) AS n FROM entitlements WHERE member_id = ? AND plan_id = ?', hal.id, DP.d3)).n === 0 && (await first("SELECT COUNT(*) AS n FROM spends WHERE idem = ?", 'order:' + X.id)).n === 0);
  r = await call(owner, 'POST', `/api/admin/club/orders/${X.id}/reject`, { note: '方案變了，已退款' });
  ok('業主照說明退回那一張', r.status === 200 && r.data.order.status === 'rejected', r.data);
  await db.prepare("UPDATE orders SET quote = json_remove(quote, '$.via') WHERE id = ?").bind(Y.id).run();   // 像是改之前開的舊訂單：快照沒有 via
  r = await call(owner, 'POST', `/api/admin/club/orders/${Y.id}/confirm`, {});
  ok('舊訂單的快照沒有 via：不比對（照舊重算，付的錢夠就生效）', r.status === 200 && r.data.order.status === 'paid', r.data);

  /* ---------- 收費方式頁：發佈的版面沒有方案區塊 ---------- */
  const seq = (await call(cara, 'GET', '/api/creator/page')).data.seq;
  const draft = await call(cara, 'PUT', '/api/creator/page/draft', { page: removeBlock(defaultPage(), 'bplans0'), seq });
  const pub = await call(cara, 'POST', '/api/creator/page/publish', { seq: draft.data.seq });
  r = await call(cara, 'GET', '/api/creator/sales');
  ok('發佈的版面拿掉方案區塊：counts.plansBlock 是 false（觀眾在頁面上看不到方案卡）', draft.status === 200 && pub.status === 200 && r.data.counts.plansBlock === false, [draft.status, pub.status, r.data.counts]);
  /* ---------- 客製影片（第 6～9 條；第 2 條的「客製影片關只擋新請求」）——段 1b ---------- */
  // 準備：卡拉的五支新影片（丁～辛，同步之後都是草稿）、朵拉的一支（壬）；影片丁旁邊有一個字幕
  for (const [name, text] of [['作品丁/作品丁_S01_E01.mp4', 'custom-c'], ['作品丁/作品丁_S01_E01.tc.ass', '[Script Info]\nTitle: 客製'], ['作品戊/作品戊_S01_E01.mp4', 'custom-d'],
    ['作品己/作品己_S01_E01.mp4', 'custom-e'], ['作品庚/作品庚_S01_E01.mp4', 'custom-f'], ['作品辛/作品辛_S01_E01.mp4', 'custom-g'], ['作品壬/作品壬_S01_E01.mp4', 'custom-h']]) await site.upload(name, text);
  const synced = (await call(owner, 'POST', '/api/admin/r2/sync', {})).data.videos;
  const vidOf = (folder) => synced.find((v) => v.source === 'r2' && v.folder === folder && !v.missing).id;
  const [vC, vD, vE, vF, vG, vH] = ['作品丁', '作品戊', '作品己', '作品庚', '作品辛', '作品壬'].map(vidOf);
  const doraKid = (await call(dora, 'GET', '/api/creator/me')).data.creator.id;
  const idA = vA.id;   // 影片 A（單片解鎖，小芳、小艾買過）
  for (const v of [vC, vD, vE, vF, vG]) await call(owner, 'PATCH', '/api/admin/club/videos/' + v, { creatorId: kid });
  await call(owner, 'PATCH', '/api/admin/club/videos/' + vH, { creatorId: doraKid });
  // 朵拉的影片壬留在草稿、沒人買、沒有訂單：拿它交付時，「不是這位創作者的」是它唯一不合格的原因（檢查才盯得到 guard 裡的 creator_id）
  for (const v of [vE, vF, vG]) await call(owner, 'PATCH', '/api/admin/videos/' + v, { status: 'published' });
  await call(cara, 'PATCH', '/api/creator/videos/' + vE, { visibility: 'paid', price: 499 });
  await call(cara, 'PATCH', '/api/creator/videos/' + vG, { visibility: 'paid', price: 299 });
  await buy(fay, { kind: 'video', video: vE });                             // 小芳單片解鎖買過影片己（之後改回草稿也不能交付）
  await call(owner, 'PATCH', '/api/admin/videos/' + vE, { status: 'draft' });
  const gusOrder = (await order(gus, { kind: 'video', video: vG })).data.order;   // 小谷開了一張影片辛的單片解鎖訂單（待付款）
  ok('準備：六支新影片、小芳買過影片己、小谷有一張影片辛的待付款訂單', [vC, vD, vE, vF, vG, vH].every((v) => /^[0-9a-f]{12}$/.test(v || '')) && !!gusOrder && gusOrder.status === 'open', [vC, vD, vE, vF, vG, vH, gusOrder]);

  const CUSTOM_LATE = '這個客製請求已經不是已報價，或報價改了。請退回這張並退款。';
  // 訂單跟著請求一起被取消之後再確認（婉拒、取消請求、另一張先確認了）：mismatch 寫出真正的原因
  const DECLINED_LATE = '創作者已經婉拒這個客製請求，這張訂單跟著取消了，不能確認。觀眾如果其實已經付款，請在網站外退款。';
  const DROPPED_LATE = '觀眾已經取消這個客製請求，這張訂單跟著取消了，不能確認。觀眾如果其實已經付款，請在網站外退款。';
  const PAID_ELSEWHERE = '這個客製請求已經由另一張訂單付款了，這張跟著取消了，不能確認。觀眾如果也付了這一張，請在網站外退款。';
  const CANT ='這支影片現在不能交付（已經有人買過／有待處理的單片解鎖訂單／被下架了），請重新整理。';
  const LOCKED = '這支是已交付的客製影片，不能改歸屬或公開程度；要停止可以下架。';
  const ask = (who, body = {}) => call(who, 'POST', '/api/fan/custom', { creator: kid, body: '想看一支短片', ...body });
  const quoteOn = (id, body = {}, who = cara) => call(who, 'POST', `/api/creator/custom/${id}/quote`, { price: 1500, days: 7, ...body });
  const declineOn = (id, reason, who = cara) => call(who, 'POST', `/api/creator/custom/${id}/decline`, { reason });
  const cancelOn = (who, id) => call(who, 'POST', `/api/fan/custom/${id}/cancel`, {});
  const deliver = (id, video, note = '', who = cara) => call(who, 'POST', `/api/creator/custom/${id}/deliver`, { video, note });
  const payFor = (who, id, more = {}) => order(who, { kind: 'custom', request: id, ...more });
  const claim = (who, oid) => call(who, 'POST', `/api/fan/orders/${oid}/paid`, { ref: 'tx-' + oid });
  const confirmO = (oid) => call(owner, 'POST', `/api/admin/club/orders/${oid}/confirm`, {});
  const reqRow = (id) => first('SELECT * FROM custom_requests WHERE id = ?', id);
  const st = async (oid) => (await first('SELECT status FROM orders WHERE id = ?', oid)).status;
  const spendsOfOrder = async (oid) => (await first('SELECT COUNT(*) AS n FROM spends WHERE idem = ?', 'order:' + oid)).n;
  const creatorPage = async (who = guest) => (await call(who, 'GET', '/api/creators/' + kid)).data;
  const mine = async (who) => (await call(who, 'GET', '/api/fan/custom')).data.items;
  const theirs = async () => (await call(cara, 'GET', '/api/creator/custom')).data;
  const clubN = async (who) => (await catalog(who)).club.orders;
  const expireMin = (await call(amy, 'GET', '/api/fan/methods')).data.expireMin;
  const lapse = () => { site.time.now += expireMin * 60000 + 1000; };   // 讓待付款的訂單逾時
  const caraName = (await creatorPage()).creator.name;
  const isoNow = () => new Date(site.time.now).toISOString();
  // 「讀完之後、寫入之前被別人改了」：包一層資料庫，照順序比對要送出的句子，第一次碰到 match 的那一句「之前」先做 before()（直接改資料表，像是另一個請求剛好寫完）。
  // 只給直接呼叫的 makeStore 用；本機的資料庫不會真的交錯，同一種情況在 tests/club-race.mjs 用延遲實際走一次。fired() 確認真的插進去了
  const hooked = (match, before) => {
    let fired = false;
    const fire = async (sql) => { if (!fired && match.test(sql)) { fired = true; await before(); } };
    const wrap = (st, sql) => ({
      sql, now: () => st.now(), bind: (...a) => wrap(st.bind(...a), sql),
      all: async () => { await fire(sql); return st.all(); }, first: async (c) => { await fire(sql); return st.first(c); }, run: async () => { await fire(sql); return st.run(); },
    });
    const store = makeStore({ prepare: (sql) => wrap(db.prepare(sql), sql), batch: async (list) => { for (const s of list) await fire(s.sql); return db.batch(list); } }, { clock: () => site.time.now });
    return { store, fired: () => fired };
  };
  const tryIt = async (f) => { try { await f(); return 'ok'; } catch (e) { return [e.status, e.code || null, e.message]; } };

  // 送出需求（客製影片關著時擋下；打開之後：登入、不是自己、內容與預算、上限）
  let cp = await creatorPage();
  ok('創作者頁多帶客製影片卡 custom：開著沒有（關著）、一句說明、起價（分）、一位粉絲最多幾個進行中的請求', same(cp.custom, { on: false, note: '做你想看的 短片', min: 800, open: 3 }) && cp.me === undefined, cp.custom);
  r = await ask(amy);
  ok('客製影片關著：送出需求回 409（code: off），沒有寫進去', r.status === 409 && r.data.code === 'off' && r.data.error === '這位創作者現在不接客製影片。' && (await first('SELECT COUNT(*) AS n FROM custom_requests')).n === 0, r.data);
  await setSw({ custom: true });
  cp = await creatorPage(amy);
  ok('打開客製影片：custom.on 是 true；登入的人 me.custom 是他在這位創作者那裡進行中的需求數（0）', cp.custom.on === true && cp.me.custom === 0, [cp.custom, cp.me]);
  ok('沒登入不能送出需求（401）', (await ask(guest)).status === 401);
  r = await ask(cara);
  ok('不能向自己提出需求（409）', r.status === 409 && r.data.error === '不能向自己提出客製影片的需求。', r.data);
  ok('沒有這位創作者（404）', (await ask(amy, { creator: 'k0000000000' })).status === 404);
  const badAsk = [];
  for (const [body, field] of [[{ body: '   ' }, 'body'], [{ body: '字'.repeat(1001) }, 'body'], [{ budget: 0 }, 'budget'], [{ budget: -100 }, 'budget'], [{ budget: 12.5 }, 'budget'], [{ budget: 'abc' }, 'budget'],
    [{ budget: true }, 'budget'], [{ budget: [1500] }, 'budget'], [{ budget: '1500' }, 'budget'], [{ budget: { n: 1500 } }, 'budget']]) {
    const x = await ask(amy, body);
    if (!(x.status === 400 && x.data.field === field)) badAsk.push([body, x.status, x.data]);
  }
  ok('需求內容 1～1,000 字、預算是正的整數（分）或空：不合規回 400（附欄位），都沒有寫進去；預算只收數字本身（true、[1500]、"1500" 都不收）', badAsk.length === 0 && (await first('SELECT COUNT(*) AS n FROM custom_requests')).n === 0, badAsk);
  const LONG = '想看一支在海邊散步的短片，最好是傍晚的光線，配上輕柔的音樂，大約三分鐘就好。';
  r = await ask(amy, { body: LONG });
  const q1 = r.data.request && r.data.request.id;
  ok('小明送出需求：等回覆（pending），預算空著；帶創作者、沒有訂單、沒有影片', r.status === 200 && /^q[0-9a-f]{10}$/.test(q1 || '') && r.data.request.status === 'pending' && r.data.request.budget === null && r.data.request.body === LONG
    && same(r.data.request.creator, { id: kid, name: caraName }) && r.data.request.order === null && r.data.request.video === null, r.data);
  const q2 = (await ask(amy, { body: '第二個需求', budget: 2000 })).data.request.id;
  const q3 = (await ask(amy, { body: '第三個需求' })).data.request.id;
  r = await ask(amy, { body: '第四個需求' });
  ok('同一位粉絲在同一位創作者這裡進行中的需求最多 3 個：第 4 個回 409（code: full），沒有寫進去', r.status === 409 && r.data.code === 'full' && (await first('SELECT COUNT(*) AS n FROM custom_requests WHERE member_id = ?', amy.id)).n === 3, r.data);
  ok('創作者頁 me.custom 是 3（畫面把「提出需求」換成停用的字）；預算記成分', (await creatorPage(amy)).me.custom === 3 && (await reqRow(q2)).budget === 2000);
  let list = await mine(amy);
  ok('我的客製影片（GET /api/fan/custom）：新的在前；別人看不到', same(list.map((x) => x.id), [q3, q2, q1]) && (await mine(gus)).length === 0, list.map((x) => x.id));
  let th = await theirs();
  ok('給我的請求（GET /api/creator/custom）：新的在前；粉絲只有暱稱、沒有信箱；附上能報的價錢範圍（起價 US$8.00～US$10,000.00）',
    same(th.items.map((x) => x.id), [q3, q2, q1]) && th.items.every((x) => same(x.fan, { name: '小明' })) && !JSON.stringify(th).includes('amy@example.com') && same(th.range, { min: 800, max: 1000000 }), th);
  ok('不是創作者看不到給創作者的請求（403）', (await call(amy, 'GET', '/api/creator/custom')).status === 403);
  const others = [await quoteOn(q1, {}, dora), await declineOn(q1, '不要', dora), await call(dora, 'GET', `/api/creator/custom/${q1}/videos`), await deliver(q1, vH, '', dora)];
  ok('別的創作者動不了這個請求（報價、婉拒、可以交付的影片、交付都 404）', others.every((x) => x.status === 404), others.map((x) => [x.status, x.data]));
  // 同時送（第 6.3 節「送出需求」）：讀完「進行中有幾個」之後、寫入之前，同時送的另一個先寫進去了 → 寫入的那一句再數一次，滿了就不寫
  const qD1 = (await ask(dan, { body: '小丁的第一個' })).data.request.id;
  await ask(dan, { body: '小丁的第二個' });
  const askRace = hooked(/INSERT INTO custom_requests/, () => db.prepare("INSERT INTO custom_requests (id, member_id, creator_id, body, status, created_at, updated_at) VALUES (?, ?, ?, '同時送的另一個', 'pending', ?, ?)")
    .bind('q' + 'e'.repeat(10), dan.id, kid, isoNow(), isoNow()).run());
  const askGot = await tryIt(() => askRace.store.askCustom(dan.id, { creator: kid, body: '小丁的第三個（同時送）' }));
  const danN = (await first("SELECT COUNT(*) AS n FROM custom_requests WHERE member_id = ? AND creator_id = ? AND status IN ('pending', 'quoted', 'paid')", dan.id, kid)).n;
  ok('同時送：讀完「進行中有幾個」之後另一個先寫進去，已經滿了 → 409（code: full），沒有寫進去（進行中的還是 3 個，不會超過上限）',
    askRace.fired() && same(askGot, [409, 'full', '你在這位創作者這裡進行中的需求已經有 3 個（最多 3 個），請等回覆或取消一個再送。']) && danN === 3, [askRace.fired(), askGot, danN]);

  // 報價、改報價
  const badQuote = [];
  for (const [body, field] of [[{ price: 799 }, 'price'], [{ price: 1000001 }, 'price'], [{ price: 0 }, 'price'], [{ price: 1500.5 }, 'price'], [{ price: null }, 'price'], [{ days: 0 }, 'days'], [{ days: 366 }, 'days'], [{ days: 2.5 }, 'days'], [{ note: '字'.repeat(201) }, 'note'],
    [{ price: [1500] }, 'price'], [{ price: true }, 'price'], [{ price: '1500' }, 'price'], [{ days: true }, 'days'], [{ days: [7] }, 'days'], [{ days: '7' }, 'days']]) {
    const x = await quoteOn(q1, body);
    if (!(x.status === 400 && x.data.field === field)) badQuote.push([body, x.status, x.data]);
  }
  r = await quoteOn(q1, { price: 799 });
  ok('報價要在範圍內（不允許 0 元）、幾天交付 1～365、說明最多 200 字：不合規回 400（附欄位），錯誤寫出範圍；金額與天數只收數字本身（[1500]、true、"1500" 都不收）；請求還是等回覆',
    badQuote.length === 0 && r.data.error.includes('US$8.00') && r.data.error.includes('US$10,000.00') && (await reqRow(q1)).status === 'pending', [badQuote, r.data]);
  const base = await clubN(amy);
  r = await quoteOn(q1, { price: 1600, days: 5, note: '五天內\n給你' });
  ok('報價：已報價（quoted），金額、天數、說明（換行變空白）；還沒有訂單，可以改報價', r.status === 200 && r.data.request.status === 'quoted' && r.data.request.price === 1600 && r.data.request.days === 5 && r.data.request.quoteNote === '五天內 給你' && r.data.request.requote === true && r.data.request.order === null, r.data);
  ok('帳號選單「我的」旁邊的數字多算「已報價、還沒開單」的請求', (await clubN(amy)) === base + 1, [base, await clubN(amy)]);
  r = await quoteOn(q1, { price: 1500, days: 7, note: '一週內交付' });
  ok('改報價（還沒有任何訂單）：照新的', r.status === 200 && r.data.request.price === 1500 && r.data.request.days === 7 && (await reqRow(q1)).price === 1500, r.data);

  // 客製影片關掉：只擋新的需求，已經送出的照常走（第 2 條）
  await setSw({ custom: false });
  r = await ask(gus);
  ok('客製影片關掉之後：新的需求不能送（409 off），創作者頁 custom.on 是 false', r.status === 409 && r.data.code === 'off' && (await creatorPage()).custom.on === false, r.data);
  r = await quoteOn(q2, { price: 1200, days: 5 });
  ok('客製影片關著：已經送出的照常走，創作者照樣能報價', r.status === 200 && r.data.request.status === 'quoted', r.data);
  const idemO1 = idem('custom');
  r = await payFor(amy, q1, { expect: 1500, idem: idemO1 });
  const O1 = r.data.order;
  ok('客製影片關著：已報價的照樣能開單付款（kind custom、金額 = 報價、標題「給 創作者 的客製影片」）', r.status === 200 && O1.kind === 'custom' && O1.amount === 1500 && O1.status === 'open' && O1.title === `給 ${caraName} 的客製影片`, r.data);
  await setSw({ custom: true });
  const head = [...LONG].slice(0, 30).join('') + '…';
  ok('訂單多帶請求：代號、狀態、需求的前 30 字（多的加「…」）、幾天交付', same(O1.request, { id: q1, status: 'quoted', body: head, days: 7 }), O1.request);
  r = await call(owner, 'GET', '/api/admin/club/orders?status=all');
  ok('管理端的訂單列表：客製訂單也帶 request；別種訂單沒有', same(pick(r.data.items, O1.id)?.request, { id: q1, status: 'quoted', body: head, days: 7 }) && r.data.items.filter((o) => o.kind !== 'custom').every((o) => !('request' in o)), pick(r.data.items, O1.id));
  ok('觀眾的訂單列表也帶 request', same(pick((await call(amy, 'GET', '/api/fan/orders')).data.items, O1.id)?.request, { id: q1, status: 'quoted', body: head, days: 7 }));
  ok('帳號選單的數字：開單之後改算那張訂單（不重複算），另一個已報價、還沒開單的也算', (await clubN(amy)) === base + 2, [base, await clubN(amy)]);

  // 開單的把關
  r = await payFor(gus, q1);
  ok('只有提出的人能付款：別人開單 404', r.status === 404 && r.data.error === '沒有這個請求。', r.data);
  r = await payFor(amy, q3);
  ok('等回覆（還沒報價）的請求不能開單（409，code: request）', r.status === 409 && r.data.code === 'request', r.data);
  r = await payFor(amy, q1, { expect: 1000 });
  ok('畫面上的價錢和報價不一樣：不開單（409，code: price，附上報價）', r.status === 409 && r.data.code === 'price' && r.data.price === 1500, r.data);
  r = await payFor(amy, q1);
  ok('同一個請求已經有一張待付款的單：第二張 409（code: taken），請他到「我的」接著付款', r.status === 409 && r.data.code === 'taken' && r.data.error === '這個請求已經有一張付款單了，請到『我的』接著付款。'
    && (await first("SELECT COUNT(*) AS n FROM orders WHERE request_id = ?", q1)).n === 1, r.data);
  r = await payFor(amy, q1, { idem: idemO1 });
  ok('同一筆（同一個 idem）再送一次：回傳原本那一張', r.status === 200 && r.data.repeat === true && r.data.order.id === O1.id, r.data);
  // 開單那一批的 guard（第 6.3 節「開單」）：讀完請求（已報價、金額）之後、寫入之前，報價被改了 → 409（code: request），沒有開出訂單
  await quoteOn(qD1, { price: 1000, days: 3 });
  const orderRace = hooked(/INSERT INTO orders/, () => db.prepare('UPDATE custom_requests SET price = 1200 WHERE id = ?').bind(qD1).run());
  const orderGot = await tryIt(() => orderRace.store.createOrder(dan.id, { kind: 'custom', request: qD1, method: 'usdt-trc20', idem: idem('race') }));
  ok('開單：讀完請求之後報價才變（寫入時撞到 custom_state）→ 409（code: request），沒有開出訂單', orderRace.fired() && same(orderGot, [409, 'request', '這個請求的報價變了，或已經結束，請重新整理。'])
    && (await first('SELECT COUNT(*) AS n FROM orders WHERE request_id = ?', qD1)).n === 0, [orderRace.fired(), orderGot]);
  r = await quoteOn(q1, { price: 1400 });
  ok('有待付款的訂單時不能改報價（409「粉絲已經開了付款單，不能改報價。」）', r.status === 409 && r.data.error === '粉絲已經開了付款單，不能改報價。' && (await reqRow(q1)).price === 1500, r.data);
  th = await theirs();
  ok('創作者看到的：這個請求有一張待付款的訂單（只有狀態），不能改報價；粉絲看到的：現在的那一張（「接著付款」打開它）', same(pick(th.items, q1).order, { status: 'open' }) && pick(th.items, q1).requote === false && same(pick(await mine(amy), q1).order, { id: O1.id, status: 'open' }), pick(th.items, q1));

  // 逾時、我已付款（逾時那張撞到另一張）
  lapse();
  ok('待付款超過期限：粉絲看到的那一張是逾時（expired）', same(pick(await mine(amy), q1).order, { id: O1.id, status: 'expired' }));
  r = await quoteOn(q1, { price: 1400 });
  ok('有逾時的訂單時也不能改報價', r.status === 409 && r.data.error === '粉絲已經開了付款單，不能改報價。', r.data);
  const O2 = (await payFor(amy, q1)).data.order;
  ok('逾時之後再開一張：開得出來（舊的那張在資料庫裡改成逾時，讓出位置）', !!O2 && O2.id !== O1.id && (await st(O1.id)) === 'expired', O2);
  r = await claim(amy, O1.id);
  ok('逾時的那張被按「我已付款」：同一個請求已經有另一張待付款的單 → 409「這個請求已經有另一張付款單了。」（不是 500）', r.status === 409 && r.data.error === '這個請求已經有另一張付款單了。' && (await st(O1.id)) === 'expired', r.data);
  r = await claim(amy, O2.id);
  ok('新的那張按「我已付款」：等確認', r.status === 200 && r.data.order.status === 'claimed', r.data);
  r = await declineOn(q1, '排不出時間');
  ok('有等確認的訂單時創作者不能婉拒（409「粉絲已經回報付款，要等業主處理。」）', r.status === 409 && r.data.error === '粉絲已經回報付款，要等業主處理。' && (await reqRow(q1)).status === 'quoted', r.data);
  r = await cancelOn(amy, q1);
  ok('有等確認的訂單時粉絲也不能取消（409）', r.status === 409 && r.data.error === '你已經回報付款了，要等業主確認或退回。' && (await reqRow(q1)).status === 'quoted', r.data);
  ok('創作者看到的：粉絲已付款，等業主確認（order.status = claimed）', same(pick((await theirs()).items, q1).order, { status: 'claimed' }));

  // 確認收款 → 製作中。確認的時候客製影片關著（第 2 條：關掉只擋新的請求，已經付款的照常確認）
  await setSw({ custom: false });
  const offWhenConfirm = (await creatorPage()).custom.on === false;
  r = await confirmO(O2.id);
  await setSw({ custom: true });
  let q1row = await reqRow(q1);
  const sp1 = await first('SELECT * FROM spends WHERE idem = ?', 'order:' + O2.id);
  ok('確認收款（客製影片關著也照常）：訂單生效，請求改成製作中（paid），記下生效的那張訂單與時間；花費是 custom、item 是請求代號、照報價',
    offWhenConfirm && r.status === 200 && r.data.order.status === 'paid' && same(r.data.effect, { request: q1 }) && q1row.status === 'paid' && q1row.order_id === O2.id && !!q1row.paid_at
    && !!sp1 && sp1.kind === 'custom' && sp1.item_id === q1 && sp1.points === 1500 && sp1.void === 0, [offWhenConfirm, r.data, q1row, sp1]);
  ok('確認的那一批：同一個請求逾時的那一張（O1）同一批改成已取消（請求已經製作中，不留一張給觀眾再付一次）', (await st(O1.id)) === 'cancelled', await st(O1.id));
  r = await confirmO(O1.id);
  ok('跟著取消的那一張（逾時的）後來才確認：mismatch（409），寫「已經由另一張訂單付款了」；什麼都沒寫', r.status === 409 && r.data.code === 'mismatch' && r.data.error === PAID_ELSEWHERE && (await st(O1.id)) === 'cancelled' && (await spendsOfOrder(O1.id)) === 0, r.data);
  ok('付款之後創作者不能婉拒、粉絲不能取消（409）', (await declineOn(q1, '不做了')).status === 409 && (await cancelOn(amy, q1)).status === 409 && (await reqRow(q1)).status === 'paid');

  // 反過來：逾時的那一張先被確認（逾時的單業主照樣可以確認；orders_request 唯一索引不管逾時的單，規格第 12 節說它是用來擋重複付款的）
  const qR = (await ask(ivy, { body: '小艾的需求' })).data.request.id;
  await quoteOn(qR, { price: 1200, days: 3 });
  const R0 = (await payFor(ivy, qR)).data.order;
  await cancel(ivy, R0.id);   // 觀眾自己取消這一張（請求還是已報價）
  r = await confirmO(R0.id);
  ok('觀眾自己取消的單（請求還是已報價）再確認：照舊回「觀眾已經取消了這張訂單，不能確認。」（不是 mismatch）', r.status === 409 && r.data.error === '觀眾已經取消了這張訂單，不能確認。' && r.data.code !== 'mismatch' && (await reqRow(qR)).status === 'quoted', r.data);
  const RA = (await payFor(ivy, qR)).data.order;
  lapse();
  const RB = (await payFor(ivy, qR)).data.order;
  r = await confirmO(RA.id);
  const todoIds = (await call(owner, 'GET', '/api/admin/club/orders')).data.items.map((o) => o.id);
  ok('逾時的那一張（A）被確認：請求製作中；同一個請求後來開的待付款單（B）同一批改成已取消；粉絲與創作者看到的請求都沒有那一張，業主的待處理清單也沒有',
    r.status === 200 && r.data.order.status === 'paid' && same(r.data.effect, { request: qR }) && !('notice' in r.data) && (await reqRow(qR)).status === 'paid' && (await st(RB.id)) === 'cancelled'
    && pick(await mine(ivy), qR).order === null && pick((await theirs()).items, qR).order === null && !todoIds.includes(RB.id), [r.data, await st(RB.id), pick(await mine(ivy), qR), todoIds.includes(RB.id)]);
  r = await claim(ivy, RB.id);
  ok('取消了的那一張（B）不能再按「我已付款」（409）', r.status === 409 && r.data.error === '這張訂單已經結案了。' && (await st(RB.id)) === 'cancelled', r.data);
  const qR2 = (await ask(ivy, { body: '小艾的第二個需求' })).data.request.id;
  await quoteOn(qR2, { price: 1300, days: 3 });
  const RC = (await payFor(ivy, qR2)).data.order;
  lapse();
  const RD = (await payFor(ivy, qR2)).data.order;
  await claim(ivy, RD.id);
  r = await confirmO(RC.id);
  const rdAdmin = pick((await call(owner, 'GET', '/api/admin/club/orders')).data.items, RD.id);
  ok('逾時的那一張被確認時，另一張已經是等確認（觀眾付了兩次）：確認照樣成立；回應附上那一張與提示「請退回那一張並退款」，業主的待處理清單那一張也帶提示；粉絲看到的請求沒有要付的單',
    r.status === 200 && same(r.data.effect, { request: qR2, claimed: [RD.id] }) && r.data.notice === `同一個請求還有一張等確認的訂單（${RD.id}），請退回那一張並退款。`
    && (await st(RD.id)) === 'claimed' && !!rdAdmin && rdAdmin.notice === '這個客製請求已經由另一張訂單付款了，這一張請退回並退款。' && pick(await mine(ivy), qR2).order === null && pick((await theirs()).items, qR2).order === null, [r.data, rdAdmin, pick(await mine(ivy), qR2)]);
  r = await confirmO(RD.id);
  ok('那一張再確認：mismatch（409），沒有第二筆花費', r.status === 409 && r.data.code === 'mismatch' && r.data.error === CUSTOM_LATE && (await st(RD.id)) === 'claimed' && (await spendsOfOrder(RD.id)) === 0, r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${RD.id}/reject`, { note: '重複付款，已退款' });
  ok('業主照提示退回那一張；退回之後不再帶提示', r.status === 200 && r.data.order.status === 'rejected' && !('notice' in r.data.order), r.data);

  // 婉拒：待付款與逾時的訂單同一批取消；婉拒之後再確認 → 409
  const O3 = (await payFor(amy, q2)).data.order;
  lapse();
  const O4 = (await payFor(amy, q2)).data.order;
  r = await declineOn(q2, '  ');
  ok('婉拒一定要寫原因（400，欄位 reason）', r.status === 400 && r.data.field === 'reason', r.data);
  r = await declineOn(q2, '這週排不出時間');
  ok('婉拒：已婉拒（declined），原因粉絲看得到；這個請求待付款、逾時的訂單同一批改成已取消', r.status === 200 && r.data.request.status === 'declined' && r.data.request.reason === '這週排不出時間' && (await st(O3.id)) === 'cancelled' && (await st(O4.id)) === 'cancelled', [r.data, await st(O3.id), await st(O4.id)]);
  r = await confirmO(O4.id);
  ok('婉拒之後再確認那一張：mismatch（409，不是 500），寫「創作者已經婉拒」（不是「觀眾取消」）；沒有寫進任何東西', r.status === 409 && r.data.code === 'mismatch' && r.data.error === DECLINED_LATE
    && (await st(O4.id)) === 'cancelled' && (await spendsOfOrder(O4.id)) === 0 && (await reqRow(q2)).status === 'declined', r.data);
  r = await quoteOn(q2, { price: 1300 });
  ok('婉拒之後不能再報價（409）', r.status === 409 && r.data.error === '這個請求剛剛已經被處理了，請重新整理。', r.data);

  // 取消
  ok('別人不能取消我的請求（404）', (await cancelOn(gus, q3)).status === 404);
  r = await cancelOn(amy, q3);
  ok('取消（等回覆的）：已取消（cancelled）', r.status === 200 && r.data.request.status === 'cancelled' && !!r.data.request.closedAt, r.data);
  r = await cancelOn(amy, q3);
  ok('取消過的再取消：409「這個請求剛剛已經被處理了，請重新整理。」', r.status === 409 && r.data.error === '這個請求剛剛已經被處理了，請重新整理。', r.data);
  const q4 = (await ask(amy, { body: '第四個需求' })).data.request.id;
  await quoteOn(q4, { price: 900, days: 2 });
  const O5 = (await payFor(amy, q4)).data.order;
  r = await cancelOn(amy, q4);
  ok('已報價、有待付款的訂單時取消：請求已取消，那張訂單同一批改成已取消', r.status === 200 && r.data.request.status === 'cancelled' && (await st(O5.id)) === 'cancelled', r.data);
  r = await confirmO(O5.id);
  ok('觀眾取消請求之後再確認那一張：mismatch（409），寫「觀眾已經取消這個客製請求」；沒有寫進任何東西', r.status === 409 && r.data.code === 'mismatch' && r.data.error === DROPPED_LATE && (await st(O5.id)) === 'cancelled' && (await spendsOfOrder(O5.id)) === 0, r.data);
  ok('進行中的只剩製作中的那一個：me.custom 是 1', (await creatorPage(amy)).me.custom === 1);

  // 報價變了、請求結束了再確認：mismatch（409，不是 500）
  const qB = (await ask(bob, { body: '小華的需求' })).data.request.id;
  await quoteOn(qB, { price: 1000, days: 3 });
  const OB = (await payFor(bob, qB)).data.order;
  await claim(bob, OB.id);
  await db.prepare('UPDATE custom_requests SET price = 1100 WHERE id = ?').bind(qB).run();   // 模擬：確認之前報價被改了（正常的網址擋得下，這裡直接改資料表）
  r = await confirmO(OB.id);
  ok('模擬：確認之前報價變了 → mismatch（409），請求還是已報價、沒有花費', r.status === 409 && r.data.code === 'mismatch' && r.data.error === CUSTOM_LATE && (await reqRow(qB)).status === 'quoted' && (await spendsOfOrder(OB.id)) === 0, r.data);
  await db.prepare('UPDATE custom_requests SET price = 1000 WHERE id = ?').bind(qB).run();
  r = await confirmO(OB.id);
  ok('報價改回原本的金額再確認：製作中', r.status === 200 && (await reqRow(qB)).status === 'paid', r.data);
  const kim = await site.member('小金', 'kim@example.com');
  const qK = (await ask(kim, { body: '小金的需求' })).data.request.id;
  await quoteOn(qK, { price: 1500, days: 10 });
  const OK1 = (await payFor(kim, qK)).data.order;
  await claim(kim, OK1.id);
  // 模擬「讀完之後才變」：確認的那一批改訂單狀態的那一刻，報價被改掉（effectOf 先讀的時候還是對的，最後一句的 guard 才撞到 custom_state）
  await db.prepare("CREATE TRIGGER sales_quote_race AFTER UPDATE OF status ON orders WHEN NEW.status = 'paid' AND NEW.request_id IS NOT NULL BEGIN UPDATE custom_requests SET price = price + 100 WHERE id = NEW.request_id; END").run();
  try { r = await confirmO(OK1.id); } finally { await db.prepare('DROP TRIGGER IF EXISTS sales_quote_race').run(); }
  ok('模擬：讀完之後報價才變（寫入時撞到 custom_state）→ mismatch（409，不是 500），不重試；整批不算（還在等確認、報價沒變、沒有花費）',
    r.status === 409 && r.data.code === 'mismatch' && r.data.error === CUSTOM_LATE && (await st(OK1.id)) === 'claimed' && (await reqRow(qK)).price === 1500 && (await reqRow(qK)).status === 'quoted' && (await spendsOfOrder(OK1.id)) === 0, r.data);
  r = await confirmO(OK1.id);
  ok('沒有被改的時候再確認：製作中', r.status === 200 && (await reqRow(qK)).status === 'paid', r.data);
  const q5 = (await ask(amy, { body: '第五個需求' })).data.request.id;
  await quoteOn(q5, { price: 900, days: 2 });
  const O6 = (await payFor(amy, q5)).data.order;
  await claim(amy, O6.id);
  await db.prepare("UPDATE custom_requests SET status = 'declined', reason = '模擬' WHERE id = ?").bind(q5).run();   // 模擬：等確認的時候請求被婉拒了（正常的網址擋得下）
  r = await confirmO(O6.id);
  ok('模擬：請求已經婉拒了再確認 → mismatch（409，不是 500），訂單還在等確認', r.status === 409 && r.data.code === 'mismatch' && (await st(O6.id)) === 'claimed', r.data);
  await call(owner, 'POST', `/api/admin/club/orders/${O6.id}/reject`, { note: '請求已經婉拒，已退款' });

  // 可以交付的影片；改成客製專屬的限制
  r = await call(cara, 'PATCH', '/api/creator/videos/' + vF, { visibility: 'custom' });
  ok('沒人買過的影片可以改成客製專屬（影片庚，還沒交付：只有創作者與業主看得到）', r.status === 200 && (await first('SELECT visibility FROM videos WHERE id = ?', vF)).visibility === 'custom', r.data);
  r = await call(cara, 'PATCH', '/api/creator/videos/' + idA, { visibility: 'custom' });
  ok('有人買過的影片不能改成客製專屬（409）', r.status === 409 && r.data.error === '這支影片已經有人買過或正在買，不能改成客製專屬。' && (await first('SELECT visibility FROM videos WHERE id = ?', idA)).visibility === 'paid', r.data);
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + vG, { visibility: 'custom' });
  ok('有待處理（待付款或逾時）的單片解鎖訂單的影片也不能改成客製專屬（業主改也一樣，409）', r.status === 409 && r.data.error === '這支影片已經有人買過或正在買，不能改成客製專屬。', r.data);
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + vG, { creatorId: null, visibility: 'custom' });
  ok('客製專屬要先屬於一位創作者（400，欄位 creatorId）', r.status === 400 && r.data.field === 'creatorId', r.data);
  await call(owner, 'PATCH', '/api/admin/videos/' + vG, { status: 'draft' });   // 影片辛改回草稿：還有待付款的訂單，照樣不能交付
  const listFor = async (id) => (await call(cara, 'GET', `/api/creator/custom/${id}/videos`)).data.items;
  const dl = await listFor(q1);
  ok('可以交付的影片：自己的、草稿或客製專屬、沒人買過、沒有待處理的單片解鎖訂單（丁、戊兩支草稿、庚一支客製專屬）',
    same(dl.map((v) => v.id).sort(), [vC, vD, vF].sort()) && dl.every((v) => 'thumb' in v && 'title' in v) && pick(dl, vF).visibility === 'custom' && pick(dl, vC).status === 'draft', dl);
  await call(owner, 'PATCH', '/api/admin/videos/' + vF, { status: 'unpublished' });
  ok('已下架的不在清單裡', !(await listFor(q1)).some((v) => v.id === vF));
  r = await deliver(q1, vF);
  ok('已下架的影片直接拿去交付：409（欄位 video，「現在不能交付」），請求還是製作中、影片還是下架、沒有人拿到', r.status === 409 && r.data.field === 'video' && r.data.error === CANT && (await reqRow(q1)).status === 'paid'
    && same(await first('SELECT status, visibility FROM videos WHERE id = ?', vF), { status: 'unpublished', visibility: 'custom' }) && !(await first('SELECT 1 AS x FROM video_buys WHERE video_id = ?', vF)), r.data);
  await call(owner, 'PATCH', '/api/admin/videos/' + vF, { status: 'published' });
  // 影片 B：卡拉的、已上架、公開程度是「某方案以上」（不是客製專屬）、沒人買、沒有待處理的訂單 → 只因為「已上架的一般影片」不能交付
  const vBpre = [await first('SELECT status, visibility, min_plan, price FROM videos WHERE id = ?', vB.id), !!(await first('SELECT 1 AS x FROM video_buys WHERE video_id = ?', vB.id)),
    !!(await first("SELECT 1 AS x FROM orders WHERE video_id = ? AND status IN ('open', 'claimed', 'expired')", vB.id))];
  r = await deliver(q1, vB.id);
  ok('已上架的一般影片（不是客製專屬、也不是草稿）直接拿去交付：409（欄位 video），公開程度、方案、價錢都沒變（大家照樣看得到）',
    same(vBpre, [{ status: 'published', visibility: 'plan', min_plan: P.p2, price: 299 }, false, false]) && r.status === 409 && r.data.field === 'video' && r.data.error === CANT
    && (await reqRow(q1)).status === 'paid' && same(await first('SELECT status, visibility, min_plan, price FROM videos WHERE id = ?', vB.id), vBpre[0]), [vBpre, r.data]);

  // 交付：三種失敗各自的字
  r = await deliver(q2, vC);
  ok('已婉拒的請求不能交付（409「這個請求已經處理過了。」）', r.status === 409 && r.data.error === '這個請求已經處理過了。', r.data);
  const q6 = (await ask(amy, { body: '還沒付款的需求' })).data.request.id;
  r = await deliver(q6, vC);
  ok('還沒付款的請求不能交付（409）', r.status === 409 && r.data.error === '這個請求還沒付款，不能交付。', r.data);
  ok('沒挑影片（400，欄位 video）；一句話最多 200 字（400，欄位 note）', (await deliver(q1, 'nope')).data.field === 'video' && (await deliver(q1, vC, '字'.repeat(201))).data.field === 'note' && (await reqRow(q1)).status === 'paid');
  r = await deliver(q1, vE);
  ok('有人買過的影片（改回草稿也一樣）不能交付：409，請求還是製作中、影片沒變', r.status === 409 && r.data.field === 'video' && r.data.error === CANT && (await reqRow(q1)).status === 'paid'
    && same(await first('SELECT status, visibility FROM videos WHERE id = ?', vE), { status: 'draft', visibility: 'paid' }) && !(await first('SELECT 1 AS x FROM video_buys WHERE member_id = ? AND video_id = ?', amy.id, vE)), r.data);
  r = await deliver(q1, vG);
  ok('有待處理（待付款或逾時）的單片解鎖訂單的影片不能交付（409）', r.status === 409 && r.data.error === CANT, r.data);
  const vHrow = await first('SELECT status, visibility, creator_id FROM videos WHERE id = ?', vH);
  r = await deliver(q1, vH);
  ok('別的創作者的影片不能交付（409）：影片壬是朵拉的草稿、沒人買、沒有訂單（「不是這位創作者的」是它唯一不合格的原因）；請求還是製作中、影片沒變',
    vHrow.status === 'draft' && vHrow.creator_id === doraKid && !(await first('SELECT 1 AS x FROM video_buys WHERE video_id = ?', vH)) && !(await first('SELECT 1 AS x FROM orders WHERE video_id = ?', vH))
    && r.status === 409 && r.data.field === 'video' && r.data.error === CANT && (await reqRow(q1)).status === 'paid' && same(await first('SELECT status, visibility, creator_id FROM videos WHERE id = ?', vH), vHrow), [vHrow, r.data]);
  // 交付的時候客製影片關著（第 2 條：關掉只擋新的請求，已經付款的照常交付）
  await setSw({ custom: false });
  const offWhenDeliver = (await creatorPage()).custom.on === false;
  r = await deliver(q1, vC, '希望你喜歡');
  await setSw({ custom: true });
  q1row = await reqRow(q1);
  const vCrow = await first('SELECT status, visibility, min_plan, price, published_at FROM videos WHERE id = ?', vC);
  const buyC = await first('SELECT * FROM video_buys WHERE member_id = ? AND video_id = ?', amy.id, vC);
  ok('交付（客製影片關著也照常）：請求已交付（記下影片與一句話）；草稿順便上架、改成客製專屬（方案、價錢清空）；寫一列 video_buys（客製訂單、它的花費、報價）',
    offWhenDeliver && r.status === 200 && r.data.request.status === 'delivered' && r.data.request.deliverNote === '希望你喜歡' && same(r.data.request.video, { id: vC, title: r.data.request.video.title, on: true })
    && q1row.video_id === vC && !!q1row.delivered_at && vCrow.status === 'published' && vCrow.visibility === 'custom' && vCrow.min_plan === null && vCrow.price === null && !!vCrow.published_at
    && !!buyC && buyC.order_id === O2.id && buyC.spend_id === sp1.id && buyC.price === 1500 && buyC.creator_id === kid, [r.data, q1row, vCrow, buyC]);
  r = await deliver(q1, vD);
  ok('交付過的再交付：409「這個請求已經處理過了。」', r.status === 409 && r.data.error === '這個請求已經處理過了。', r.data);
  r = await deliver(qB, vC);
  ok('影片已經交付給別的請求（有人買到了，guard 先擋下）→ 409「這支影片已經交付給別的請求了。」（重讀一次說出真正的原因，不是籠統的「現在不能交付」）',
    r.status === 409 && r.data.field === 'video' && r.data.error === '這支影片已經交付給別的請求了。' && (await reqRow(qB)).status === 'paid' && !(await first('SELECT 1 AS x FROM video_buys WHERE member_id = ? AND video_id = ?', bob.id, vC)), r.data);
  await db.prepare('DELETE FROM video_buys WHERE member_id = ? AND video_id = ?').bind(amy.id, vC).run();   // 模擬第一道把關（沒有任何人買過）被繞過
  r = await deliver(qB, vC);
  ok('模擬：影片已經交付給別的請求（撞到唯一索引）→ 409「這支影片已經交付給別的請求了。」', r.status === 409 && r.data.field === 'video' && r.data.error === '這支影片已經交付給別的請求了。' && (await reqRow(qB)).status === 'paid', r.data);
  await db.prepare('INSERT INTO video_buys (member_id, video_id, creator_id, order_id, spend_id, price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(buyC.member_id, buyC.video_id, buyC.creator_id, buyC.order_id, buyC.spend_id, buyC.price, buyC.created_at).run();
  // 模擬：交付的那一批寫到一半，這位粉絲剛好拿到了這支影片（撞到 video_buys 的主鍵）
  await db.prepare(`CREATE TRIGGER sales_buy_race AFTER UPDATE OF visibility ON videos WHEN NEW.visibility = 'custom' BEGIN
    INSERT INTO video_buys (member_id, video_id, creator_id, order_id, spend_id, price, created_at) SELECT member_id, NEW.id, creator_id, 'RZZZZZZZZ', 'osim', 1, '2026-12-01T00:00:00.000Z' FROM custom_requests WHERE video_id = NEW.id AND status = 'delivered'; END`).run();
  try { r = await deliver(qB, vD); } finally { await db.prepare('DROP TRIGGER IF EXISTS sales_buy_race').run(); }
  ok('模擬：粉絲同時拿到了這支影片（撞到 video_buys 主鍵）→ 409「這位粉絲已經有這支影片了。」；整批不算', r.status === 409 && r.data.error === '這位粉絲已經有這支影片了。' && (await reqRow(qB)).status === 'paid'
    && (await first('SELECT status FROM videos WHERE id = ?', vD)).status === 'draft' && !(await first('SELECT 1 AS x FROM video_buys WHERE video_id = ?', vD)), r.data);
  r = await deliver(qB, vD, '給小華');
  ok('交付影片戊給小華', r.status === 200 && r.data.request.status === 'delivered', r.data);

  // 客製專屬只有買到的人看得到（第 7 條）。先直接問 decide（backend/access.js），再走 /media、/sub、水印分段的網址
  const direct = makeStore(db, { clock: () => site.time.now });
  const decideFor = async (id, who, admin = false) => decide(await direct.accessOf(id, who && who.id ? who.id : null), { me: who && who.id ? { id: who.id } : null, admin });
  const said = [await decideFor(vC, null), await decideFor(vC, gus), await decideFor(vC, bob), await decideFor(vC, amy), await decideFor(vC, cara), await decideFor(vC, null, true)].map((x) => (x.ok ? 200 : x.status));
  ok('客製專屬：decide（訪客 404，不是 401：不告訴他這支存在；別的會員 404；買到的人、創作者本人、業主看得到）', same(said, [404, 404, 404, 200, 200, 200]), said);
  // 片庫清單的上鎖判斷 lockOf（第 6.4 節）：萬一片庫漏濾，也要是「上鎖、沒有任何解鎖方式」，不能回 null（null = 給播放網址）
  const lockRef = { plans: new Map(), creators: new Map([[kid, { id: kid, member_id: cara.id }]]), byCreator: new Map(), sales: new Map() };
  const lockV = { id: vC, creatorId: kid, visibility: 'custom', minPlan: null, price: null };
  const viewerOf = (meId, more = {}) => ({ admin: false, meId, ranks: {}, bought: new Set(), ...more });
  const locks = [lockOf(lockV, lockRef, viewerOf(null)), lockOf(lockV, lockRef, viewerOf(gus.id, { ranks: { [kid]: 3 }, bought: new Set([idA]) })), lockOf(lockV, lockRef, viewerOf(amy.id, { bought: new Set([vC]) })),
    lockOf(lockV, lockRef, viewerOf(cara.id)), lockOf(lockV, lockRef, viewerOf(null, { admin: true }))];
  ok('客製專屬：lockOf（片庫清單漏濾時的第二道）訪客、別的會員（持有最高的方案也一樣）回 { custom: true }，不是 null；買到的人、創作者本人、業主回 null', same(locks, [{ custom: true }, { custom: true }, null, null, null]), locks);
  const media = async (who) => (await call(who, 'GET', '/media/' + vC)).status;
  const seen = [await media(guest), await media(gus), await media(bob), await media(amy), await media(cara), await media(owner)];
  ok('客製專屬的影片內容（/media）：訪客 404、別的會員 404、買到的人 200、創作者本人 200、業主 200', same(seen, [404, 404, 404, 200, 200, 200]), seen);
  await call(owner, 'PUT', '/api/admin/placements', { featured: [vC, vF, idA], pinned: [vC] });   // 業主把它放進精選、置頂（片庫清單照樣拿掉）
  await call(owner, 'PATCH', '/api/admin/videos/' + vC, { tags: ['new:客製專屬的標籤'] });
  await db.prepare('INSERT INTO progress (member_id, video_id, at, secs, done, updated_at) VALUES (?, ?, 1, 10, 0, ?)').bind(amy.id, vC, new Date(site.time.now).toISOString()).run();   // 有人看過：熱門也有它
  const amyCat = await catalog(amy);
  const cC = pick(amyCat.customs, vC);
  const subSrc = cC && cC.subs && cC.subs[0] && cC.subs[0].src;
  ok('買到的人的片庫清單：customs 有它（播放網址、字幕），videos、精選、置頂、熱門沒有', !!cC && cC.src === '/media/' + vC && !!subSrc && !amyCat.videos.some((v) => v.id === vC)
    && !amyCat.featured.includes(vC) && !amyCat.pinned.includes(vC) && !amyCat.hot.includes(vC) && amyCat.featured.includes(idA), [cC, amyCat.featured, amyCat.hot]);
  const subs = [await call(guest, 'GET', subSrc), await call(gus, 'GET', subSrc), await call(amy, 'GET', subSrc)].map((x) => x.status);
  ok('客製專屬的字幕：訪客 404、別的會員 404、買到的人 200', same(subs, [404, 404, 200]), subs);
  // 模擬：小谷在影片丁改成客製專屬、交付給小明之前看過（觀看進度留在資料庫裡）；創作者本人也看過
  for (const who of [gus, cara]) await db.prepare('INSERT INTO progress (member_id, video_id, at, secs, done, updated_at) VALUES (?, ?, 42, 100, 0, ?)').bind(who.id, vC, isoNow()).run();
  const strangers = [];
  for (const who of [guest, gus, bob]) {
    const raw = (await call(who, 'GET', '/api/catalog.js')).text;
    // sane：真的拿到了片庫清單（裡面有一般的影片 A），不是空的才「沒有它」
    strangers.push({ who: who.name, sane: raw.includes(idA), id: raw.includes(vC) || raw.includes(vF), series: raw.includes('作品丁') || raw.includes('作品庚'), tag: raw.includes('客製專屬的標籤') });
  }
  ok('別人的片庫清單：videos、customs、系列、標籤、精選、置頂、熱門都沒有它的代號或名稱（還沒交付的客製專屬影片庚也一樣）', strangers.every((s) => s.sane && !s.id && !s.series && !s.tag), strangers);
  const progressHas = async (who) => vC in ((await catalog(who)).progress || {});
  const relogin = await call(site.jar('小谷（重新登入）'), 'POST', '/api/auth/login', { email: 'gus@example.com', password: 'password123' });
  const seenProgress = [await progressHas(gus), relogin.status === 200 && vC in (relogin.data.progress || {}), await progressHas(amy), await progressHas(cara)];
  ok('觀看進度：看過、但沒買到的人（小谷）片庫清單與登入的回應都沒有它的代號；買到的人、創作者本人照樣有', relogin.status === 200 && same(seenProgress, [false, false, true, true]), [relogin.status, seenProgress]);
  // 管理員（後台第二輪）：decide 與 customs 都放行管理員（業主看得到每一支），觀看進度也要照給，不然「繼續看」對客製影片沒作用
  const mgr = await site.member('小管', 'mgr@example.com');
  const roleSet = await call(owner, 'PATCH', '/api/admin/members/' + mgr.id, { role: 'admin' });
  const mgrSave = await call(mgr, 'PUT', '/api/me/progress/' + vC, { at: 42, secs: 100 });
  const mgrCat = await catalog(mgr);
  const mgrLogin = await call(site.jar('小管（重新登入）'), 'POST', '/api/auth/login', { email: 'mgr@example.com', password: 'password123' });
  const mgrSeen = [roleSet.status, (await call(mgr, 'GET', '/media/' + vC)).status, mgrSave.status, mgrCat.customs.some((v) => v.id === vC), vC in (mgrCat.progress || {}), mgrLogin.status === 200 && vC in (mgrLogin.data.progress || {})];
  ok('觀看進度：「管理員」身分的會員看得到客製專屬（/media 200、customs 有它），存的進度在片庫清單與登入的回應都讀得回來', same(mgrSeen, [200, 200, 200, true, true, true]), mgrSeen);
  // 業主的管理端登入（oo_admin）和一般會員（小谷）在同一個瀏覽器：片庫清單把這個請求當成管理員（customs 有全部），小谷以前存的進度也照給
  const ownerAndGus = { name: '業主＋小谷', cookies: { ...owner.cookies, ...gus.cookies } };
  const bothCat = await catalog(ownerAndGus);
  const bothSeen = [bothCat.me && bothCat.me.id === gus.id, bothCat.customs.some((v) => v.id === vC), vC in (bothCat.progress || {}), await progressHas(gus)];
  ok('觀看進度：業主的管理端登入、同一個瀏覽器也登入一般會員（小谷）：片庫清單的進度和 customs 用同一個管理員判斷（有它）；只用小谷登入照舊沒有', same(bothSeen, [true, true, true, false]), bothSeen);
  const customsOf = async (who) => (await catalog(who)).customs.map((v) => v.id).sort();
  const cs = [await customsOf(amy), await customsOf(bob), await customsOf(cara), await customsOf(owner), await customsOf(gus), await customsOf(guest)];
  ok('customs：買到的人只有自己的；創作者本人與業主有全部的客製專屬（丁、戊、庚）；別人是空的', same(cs, [[vC], [vD], [vC, vD, vF].sort(), [vC, vD, vF].sort(), [], []]), cs);
  const ed = (await call(cara, 'GET', '/api/creator/page')).data;
  const withVideo = (v) => ({ ...defaultPage(), rows: [...defaultPage().rows, { id: 'rcust01', cols: [2, 1], cells: [[{ id: 'bvid009', type: 'video', video: v }], []] }] });
  const pg = [await call(cara, 'PUT', '/api/creator/page/draft', { page: withVideo(vC), seq: ed.seq }), await call(cara, 'PUT', '/api/creator/page/draft', { page: withVideo(vF), seq: ed.seq })];
  const pgOk = await call(cara, 'PUT', '/api/creator/page/draft', { page: withVideo(idA), seq: ed.seq });
  ok('創作者頁的版面挑不到客製專屬的影片（交付過的、還沒交付的都一樣）：存不進去（400，說是哪一塊）；自己的一般影片照樣放得進去', pg.every((x) => x.status === 400 && x.data.block === 'bvid009') && pgOk.status === 200, [pg.map((x) => [x.status, x.data]), pgOk.status, pgOk.data]);
  r = await call(amy, 'GET', '/api/fan/videos');
  const fayBought = (await call(fay, 'GET', '/api/fan/videos')).data.items.map((x) => x.video).sort();
  ok('「買過的影片」不列客製影片（在「我的 → 客製影片」列）；單片解鎖買過的照樣列（改回草稿的影片己也是）', r.status === 200 && !r.data.items.some((x) => x.video === vC) && same(fayBought, [idA, vE].sort()), [r.data.items, fayBought]);
  r = await call(owner, 'POST', `/api/admin/videos/${vC}/watermark/begin`, {});
  const rev = r.data && r.data.rev;
  for (const v of ['a', 'b']) await call(owner, 'PUT', `/api/admin/r2/wm/${vC}/${rev}/${v}/0`, new TextEncoder().encode(v.toUpperCase() + '0'));
  r = await call(owner, 'POST', `/api/admin/videos/${vC}/watermark/ready`, { rev, durs: [4] });
  const seg = async (who, part = 'index.m3u8') => (await call(who, 'GET', `/media/${vC}/${part}`)).status;
  const segs = [await seg(guest), await seg(gus), await seg(amy), await seg(guest, '0.ts'), await seg(gus, '0.ts'), await seg(amy, '0.ts')];
  ok('客製專屬開了隱形水印：播放清單與分段，訪客 404、別的會員 404、買到的人 200', r.status === 200 && same(segs, [404, 404, 200, 404, 404, 200]), [r.status, r.data && r.data.error, segs]);

  // 兩條外流路徑（第 8 條）
  const at0 = new Date(site.time.now).toISOString(), until = new Date(site.time.now + 1800000).toISOString();
  await db.prepare(`INSERT INTO orders (id, member_id, creator_id, kind, video_id, title, amount, currency, method, pay_currency, pay_amount, quote, status, idem, created_at, expires_at)
    VALUES ('RZZZZ0001', ?, ?, 'video', ?, '單買影片', 499, 'USD', 'usdt-trc20', 'USDT', '4.9977', '{"base":499,"off":0}', 'claimed', ?, ?, ?)`).bind(gus.id, kid, vC, idem('sim'), at0, until).run();   // 模擬：交付之前就開好、按了「我已付款」的單片解鎖訂單
  r = await confirmO('RZZZZ0001');
  ok('模擬：交付之前開的單片解鎖訂單，交付之後才確認 → mismatch（409），不寫 video_buys，小谷照樣看不到', r.status === 409 && r.data.code === 'mismatch' && r.data.error === '這支影片已經改成客製專屬，這張單片解鎖的訂單不能生效。請退回這張並退款。'
    && (await st('RZZZZ0001')) === 'claimed' && !(await first('SELECT 1 AS x FROM video_buys WHERE member_id = ? AND video_id = ?', gus.id, vC)) && (await seg(gus)) === 404, r.data);
  await call(owner, 'POST', '/api/admin/club/orders/RZZZZ0001/reject', { note: '影片已經是客製專屬，已退款' });
  const gusOrders = (await call(gus, 'GET', '/api/fan/orders?limit=50')).data.items;
  const gusOne = (await call(gus, 'GET', '/api/fan/orders/RZZZZ0001')).data.order;
  const ownerOne = pick((await call(owner, 'GET', `/api/admin/club/orders?status=all&member=${gus.id}`)).data.items, 'RZZZZ0001');
  ok('訂單：沒買到的人自己的訂單（被退回的單片解鎖）不帶客製專屬影片的代號（video 是 null，整份清單都沒有它）；業主看得到是哪一支',
    pick(gusOrders, 'RZZZZ0001')?.video === null && gusOne?.video === null && gusOne?.status === 'rejected' && !JSON.stringify(gusOrders).includes(vC) && ownerOne?.video === vC, [pick(gusOrders, 'RZZZZ0001'), gusOne, ownerOne && ownerOne.video]);
  const buyTries = [await vquote(gus, vC), await order(gus, { kind: 'video', video: vC }), await vquote(gus, vF), await order(gus, { kind: 'video', video: vF }), await vquote(gus, 'ffffffffffff')].map((x) => [x.status, x.data && x.data.error]);
  ok('沒買到的人拿客製專屬影片的代號問單片解鎖的價錢、開單：和不存在的代號一樣 404「沒有這支影片。」（交付過的、還沒交付的都一樣；不透露它存在），沒有開出訂單',
    buyTries.every((x) => same(x, [404, '沒有這支影片。'])) && !(await first("SELECT 1 AS x FROM orders WHERE member_id = ? AND video_id IN (?, ?) AND status = 'open'", gus.id, vC, vF)), buyTries);
  const tries = [
    await call(cara, 'PATCH', '/api/creator/videos/' + vC, { visibility: 'public' }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vC, { visibility: 'paid', price: 499 }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vC, { visibility: 'plan', minPlan: P.p1 }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vC, { visibility: 'custom' }),
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vC, { creatorId: doraKid }),
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vC, { visibility: 'member' }),
    // 業主把歸屬清掉：也是這一句 409（不是「客製專屬要先屬於一位創作者」的 400：已交付的先說）
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vC, { creatorId: null }),
  ];
  const vNow = await first('SELECT creator_id, visibility, min_plan, price FROM videos WHERE id = ?', vC);
  ok('交付之後：創作者與業主都不能改歸屬（包括清掉歸屬）、公開程度、方案、價錢（409「這支是已交付的客製影片…」，沒有欄位），資料沒變',
    tries.every((x) => x.status === 409 && x.data.error === LOCKED && !x.data.field) && same(vNow, { creator_id: kid, visibility: 'custom', min_plan: null, price: null }), [tries.map((x) => [x.status, x.data.error, x.data.field]), vNow]);
  // 讀完之後才交付的（setVideoAccess 一開始查過「沒有交付」，寫入之前剛好交付了）：UPDATE 的條件再擋一次。用影片 B 模擬（交付紀錄直接寫進資料表，做完拿掉）
  const vBnow = await first('SELECT creator_id, visibility, min_plan, price FROM videos WHERE id = ?', vB.id);
  const fakeDelivery = 'q' + 'd'.repeat(10);
  const accessRace = hooked(/UPDATE videos SET creator_id = \?/, () => db.prepare("INSERT INTO custom_requests (id, member_id, creator_id, body, status, video_id, created_at, updated_at) VALUES (?, ?, ?, '模擬', 'delivered', ?, ?, ?)")
    .bind(fakeDelivery, gus.id, kid, vB.id, isoNow(), isoNow()).run());
  const accessGot = await tryIt(() => accessRace.store.setVideoAccess(vB.id, { visibility: 'public' }));
  const vBafter = await first('SELECT creator_id, visibility, min_plan, price FROM videos WHERE id = ?', vB.id);
  await db.prepare('DELETE FROM custom_requests WHERE id = ?').bind(fakeDelivery).run();
  ok('讀完之後才交付（寫入時 UPDATE 的條件擋）：409「這支是已交付的客製影片…」，資料沒變', accessRace.fired() && same(accessGot, [409, null, LOCKED]) && same(vBafter, vBnow), [accessRace.fired(), accessGot, vBnow, vBafter]);
  // 型別不對的歸屬與方案代號（後台第二輪）：不綁進 SQL（D1 遇到物件、陣列會丟 D1_TYPE_ERROR，變成 500），和查不到一樣回 404／400，影片不變。
  // 本機的資料庫遇到陣列會丟錯（500，這裡抓得到），遇到物件會當成具名參數、查不到；物件在 D1 上的 500 由 tests/club-worker.mjs 盯著
  const vBrow = () => first('SELECT creator_id, visibility, min_plan, price FROM videos WHERE id = ?', vB.id);
  const vBkeep = await vBrow();
  const said3 = (x) => [x.status, x.data && x.data.field, x.data && x.data.error];
  const NO_CREATOR = [404, 'creatorId', '沒有這位創作者。'], NO_PLAN = [400, 'minPlan', '要指定這位創作者的一個方案。'];
  const asArray = [await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { creatorId: [kid] }), await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { creatorId: [kid], visibility: 'member' }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: [P.p2] }), await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { visibility: 'plan', minPlan: [P.p2] })].map(said3);
  ok('影片歸屬與公開程度：代號是陣列（業主的 creatorId、創作者與業主的 minPlan）→ 404「沒有這位創作者。」／400「要指定這位創作者的一個方案。」（附欄位），不是 500；影片沒變',
    same(asArray, [NO_CREATOR, NO_CREATOR, NO_PLAN, NO_PLAN]) && same(await vBrow(), vBkeep), [asArray, vBkeep, await vBrow()]);
  const asOther = [await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { creatorId: { id: kid } }), await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { creatorId: false, visibility: 'member' }),
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vB.id, { creatorId: 0, visibility: 'member' }), await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: { id: P.p2 } }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: true })].map(said3);
  ok('影片歸屬與公開程度：代號是物件、真假值、數字 → 同樣 404／400（附欄位）；false、0 不會被當成「清掉歸屬」；影片沒變',
    same(asOther, [NO_CREATOR, NO_CREATOR, NO_CREATOR, NO_PLAN, NO_PLAN]) && same(await vBrow(), vBkeep), [asOther, vBkeep, await vBrow()]);
  const vlist = (await call(cara, 'GET', '/api/creator/videos')).data.items;
  ok('創作者的影片清單：交付過的帶 delivered: { to: 粉絲暱稱 }，其他是 null', same(pick(vlist, vC).delivered, { to: '小明' }) && same(pick(vlist, vD).delivered, { to: '小華' }) && pick(vlist, vF).delivered === null && pick(vlist, idA).delivered === null, vlist.map((v) => [v.id, v.delivered]));
  const adm = (await call(owner, 'GET', '/api/admin/state?keep')).data.videos;
  ok('管理端的影片也帶 delivered（歸屬與公開程度停用）', same(pick(adm, vC).delivered, { to: '小明' }) && pick(adm, idA).delivered === null, [pick(adm, vC).delivered, pick(adm, idA).delivered]);
  r = await call(owner, 'DELETE', '/api/admin/videos/' + vC);
  ok('已交付的客製影片不能從資料庫刪除（409），影片還在', r.status === 409 && r.data.error === '已交付的客製影片不能刪除，請改用下架。' && !!(await first('SELECT 1 AS x FROM videos WHERE id = ?', vC)), r.data);
  await call(owner, 'PATCH', '/api/admin/videos/' + vC, { status: 'unpublished' });
  ok('業主下架之後：買到的人 404；「我的」那一列寫已下架（video.on = false）；customs 也沒有它', (await seg(amy)) === 404 && pick(await mine(amy), q1).video.on === false && !(await customsOf(amy)).includes(vC));
  await call(owner, 'PATCH', '/api/admin/videos/' + vC, { status: 'published' });
  ok('重新上架：買到的人又看得到', (await seg(amy)) === 200 && pick(await mine(amy), q1).video.on === true);

  // 退款（只有製作中）與作廢的花費（第 6、9 條）
  const earn = async () => (await call(cara, 'GET', '/api/creator/earnings')).data;
  const level = async (who) => (await call(who, 'GET', `/api/fan/creators/${kid}/level`)).data;
  const fanList = async () => (await call(cara, 'GET', '/api/creator/fans?limit=200')).data.items;
  const e0 = await earn(), l0 = await level(kim);
  const spK = await first('SELECT * FROM spends WHERE idem = ?', 'order:' + OK1.id);
  ok('退款之前：小金的花費算在收入、累計（第 4 級）、支持者名單裡', l0.spent === 1500 && l0.level === 4 && (await fanList()).some((f) => f.name === '小金' && f.spent === 1500), [l0, await fanList()]);
  r = await call(owner, 'POST', `/api/admin/club/orders/${OK1.id}/refund`, { note: ' ' });
  ok('標成已退款一定要寫原因（400，欄位 note）', r.status === 400 && r.data.field === 'note', r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${O2.id}/refund`, { note: '退款' });
  ok('已交付的不能標成已退款（409）', r.status === 409 && r.data.error === '這個請求已經交付或已經退款了，請重新整理。' && (await reqRow(q1)).status === 'delivered', r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${O1.id}/refund`, { note: '退款' });
  ok('沒有生效的訂單（跟著取消的那張逾時的單）不能標成已退款（409）', r.status === 409 && r.data.error === '這張訂單還沒生效，不能標成已退款。' && (await st(O1.id)) === 'cancelled', r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${early.id}/refund`, { note: '退款' });
  ok('不是客製影片的訂單不能標成已退款（409）', r.status === 409 && r.data.error === '只有客製影片的訂單可以標成已退款。', r.data);
  r = await call(kim, 'POST', `/api/admin/club/orders/${OK1.id}/refund`, { note: '我要退款' });
  ok('不是業主不能標成已退款', r.status === 401 || r.status === 403, r.status);
  r = await call(owner, 'POST', `/api/admin/club/orders/${OK1.id}/refund`, { note: '創作者生病，已全額退款' });
  const kRow = await reqRow(qK);
  ok('標成已退款：請求已退款（原因、結束時間）；訂單照舊是已生效，request.status 是 refunded；那筆花費作廢',
    r.status === 200 && r.data.order.status === 'paid' && same(r.data.request, { id: qK, status: 'refunded' }) && r.data.order.request.status === 'refunded'
    && kRow.status === 'refunded' && kRow.reason === '創作者生病，已全額退款' && !!kRow.closed_at && (await first('SELECT void FROM spends WHERE id = ?', spK.id)).void === 1, [r.data, kRow]);
  r = await call(owner, 'POST', `/api/admin/club/orders/${OK1.id}/refund`, { note: '再按一次' });
  ok('退款過的再按一次：409', r.status === 409 && r.data.error === '這個請求已經交付或已經退款了，請重新整理。', r.data);
  r = await deliver(qK, vF);
  ok('已退款的請求不能交付（409）', r.status === 409 && r.data.error === '這個請求已經處理過了。', r.data);
  const kimView = pick(await mine(kim), qK);
  ok('粉絲看到的：已退款與原因', kimView.status === 'refunded' && kimView.reason === '創作者生病，已全額退款', kimView);
  const e1 = await earn(), l1 = await level(kim);
  ok('作廢的花費不算進收入（筆數、總金額、抽成、實收、還沒結算）', e1.count === e0.count - 1 && e1.points === e0.points - 1500 && e1.commission === e0.commission - spK.commission && e1.net === e0.net - spK.net && e1.unsettled === e0.unsettled - spK.net, [e0, e1, spK]);
  ok('作廢的花費不算進我的累計（花了 0、第 0 級）', l1.spent === 0 && l1.level === 0, l1);
  ok('支持者名單：只有作廢花費的人不列', !(await fanList()).some((f) => f.name === '小金'), await fanList());
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: DEFAULT_RULES.sales } });   // 改全站規則之前會把每個人的等級記下來（keepLevels）
  const peak = await first('SELECT peak_level FROM fans WHERE member_id = ? AND creator_id = ?', kim.id, kid);
  const jayPeak = await first('SELECT peak_level FROM fans WHERE member_id = ? AND creator_id = ?', jay.id, doraKid);   // 對照：這一次真的有記（小傑在朵拉那裡的等級是這一次才第一次記下）
  ok('改全站規則時記下的等級：作廢的花費不算（小金沒有被記成第 4 級；對照：有花費的小傑照樣記下）', (await level(kim)).level === 0 && !(peak && peak.peak_level) && !!jayPeak && jayPeak.peak_level > 0, [await level(kim), peak, jayPeak]);
  const inc = (await call(cara, 'GET', '/api/creator/income?limit=200')).data.items;
  const voided = inc.filter((x) => x.void);
  ok('收入明細照樣列出那一筆、標 void（已退款）；其他的 void 是 false', voided.length === 1 && voided[0].kind === 'custom' && voided[0].amount === 1500 && inc.every((x) => typeof x.void === 'boolean'), voided);
  const spl = (await call(owner, 'GET', `/api/admin/club/spends?member=${kim.id}`)).data.items;
  ok('管理端的花費列表也照樣列出、標 void', spl.length === 1 && spl[0].void === true && spl[0].kind === 'custom', spl);
  r = await call(owner, 'DELETE', '/api/admin/members/' + kim.id);
  ok('有訂單、也有作廢花費的會員（小金）不能刪除（409）', r.status === 409, r.data);
  // 只有一筆作廢的花費、沒有訂單也沒有方案的會員（正常流程裡作廢的花費一定伴著一張訂單，這裡直接寫資料表，只看 hasRecords 算不算作廢的那一筆）
  const zed = await site.member('小零', 'zed@example.com');
  await db.prepare("INSERT INTO spends (id, member_id, creator_id, kind, item_id, points, rate_bp, commission, net, idem, created_at, void) VALUES ('ozedvoid0001', ?, ?, 'custom', 'qzzzzzzzzzz', 500, 2000, 100, 400, 'sim:zed', ?, 1)")
    .bind(zed.id, kid, isoNow()).run();
  const zedOther = [(await first('SELECT COUNT(*) AS n FROM orders WHERE member_id = ?', zed.id)).n, (await first('SELECT COUNT(*) AS n FROM entitlements WHERE member_id = ?', zed.id)).n];
  r = await call(owner, 'DELETE', '/api/admin/members/' + zed.id);
  ok('只有一筆作廢花費（沒有訂單、沒有方案）的會員照樣不能刪除（hasRecords 照算作廢的那一筆，409），會員還在',
    same(zedOther, [0, 0]) && r.status === 409 && !!(await first('SELECT 1 AS x FROM members WHERE id = ?', zed.id)), [zedOther, r.status, r.data]);

  // 業主「標成已退款」和創作者交付同時按（第 6.5 節交付那一批的 guard「還是製作中」）：讀完請求之後、寫入之前被標成已退款 → 交付不能寫進去
  const vFbefore = await first('SELECT status, visibility FROM videos WHERE id = ?', vF);
  const deliverRace = hooked(/UPDATE custom_requests SET status = 'delivered'/, () => direct.refundCustom(RA.id, { actor: 'admin', note: '同時按的退款' }));
  const deliverGot = await tryIt(() => deliverRace.store.deliverCustom(kid, qR, { video: vF, note: '同時按' }));
  ok('交付與標成已退款同時按（讀完之後才被標成已退款）：交付 409「這個請求已經處理過了。」；請求是已退款、沒有人拿到影片、影片沒變',
    deliverRace.fired() && same(deliverGot, [409, null, '這個請求已經處理過了。']) && (await reqRow(qR)).status === 'refunded' && !(await first('SELECT 1 AS x FROM video_buys WHERE video_id = ?', vF))
    && same(await first('SELECT status, visibility FROM videos WHERE id = ?', vF), vFbefore), [deliverRace.fired(), deliverGot, (await reqRow(qR)).status]);
  // 支持者名單的加總（第 9 條「fansOf 加總與名單」）：同一位粉絲有有效的、也有作廢的花費（小艾：剛才那一筆作廢了），spent 只算有效的
  const ivyValid = (await first('SELECT COALESCE(SUM(points), 0) AS n FROM spends WHERE member_id = ? AND creator_id = ? AND void = 0', ivy.id, kid)).n;
  const ivyVoid = (await first('SELECT COUNT(*) AS n FROM spends WHERE member_id = ? AND creator_id = ? AND void = 1', ivy.id, kid)).n;
  const ivyRow = (await fanList()).find((f) => f.name === '小艾');
  ok('支持者名單的加總：同一位粉絲有有效的、也有作廢的花費（小艾），spent 只算有效的那幾筆', ivyVoid === 1 && ivyValid > 0 && !!ivyRow && ivyRow.spent === ivyValid, [ivyVoid, ivyValid, ivyRow]);

  // PikPak 搬檔（第 8 條）：影片代號換了，買到的人照樣能看（直接呼叫 moveVideo：這個網站只有 R2，沒有 PikPak 的掃描）
  const moved = 'abcdef012345';
  await direct.moveVideo(vC, moved, '作品丁/搬過的/作品丁_S01_E01.mp4');
  const see = (who) => decideFor(moved, who);
  const after = [await see(amy), await see(gus), await see(null)];
  ok('PikPak 搬檔（換了代號）：買到的人照樣能看、別人照樣 404；請求記的影片、單片解鎖的訂單跟著換', after[0].ok === true && after[1].status === 404 && after[2].status === 404 && (await reqRow(q1)).video_id === moved
    && pick(await mine(amy), q1).video.id === moved && (await first('SELECT video_id FROM orders WHERE id = ?', 'RZZZZ0001')).video_id === moved, after);
  const gusAfterMove = [(await call(gus, 'GET', '/api/fan/orders?limit=50')).text, JSON.stringify((await catalog(gus)).progress || {})];
  ok('搬檔之後：沒買到的人的訂單與觀看進度都拿不到新的代號（他以前不可能知道）；買到的人的觀看進度跟著換', gusAfterMove.every((t) => !t.includes(moved)) && moved in ((await catalog(amy)).progress || {}), gusAfterMove);

  // R2 刪檔（第 8 條「已交付的不能刪除」的另一個入口）：業主在 R2 那一頁刪掉已交付的影片檔，資料庫那一筆留著（kept）；
  // 同一個位置重新上傳、同步之後，同一個代號照樣是客製專屬（不會重新登記成「登入就能看」的草稿）
  const pathD = '作品戊/作品戊_S01_E01.mp4';
  await call(owner, 'PATCH', '/api/admin/videos/' + vD, { status: 'published' });
  // 影片戊先做好隱形水印（刪檔時分段一起刪；資料庫的水印設定也要一起清掉，不然重新上傳之後買到的人看不了）
  const revD = (await call(owner, 'POST', `/api/admin/videos/${vD}/watermark/begin`, {})).data.rev;
  for (const v of ['a', 'b']) await call(owner, 'PUT', `/api/admin/r2/wm/${vD}/${revD}/${v}/0`, new TextEncoder().encode(v.toUpperCase() + '0'));
  const wmD = await call(owner, 'POST', `/api/admin/videos/${vD}/watermark/ready`, { rev: revD, durs: [4] });
  const hlsD = pick((await catalog(bob)).customs, vD);
  ok('準備：影片戊的隱形水印做好、開著（買到的人拿到的是分段播放清單）', wmD.status === 200 && !!hlsD && hlsD.src === `/media/${vD}/index.m3u8` && (await call(bob, 'GET', `/media/${vD}/0.ts`)).status === 200, [wmD.status, hlsD && hlsD.src]);
  r = await call(owner, 'DELETE', '/api/admin/r2/file', {}, { 'x-oo-name': encodeURIComponent(pathD) });
  const rowD = await first('SELECT visibility, creator_id FROM videos WHERE id = ?', vD), reqD = await reqRow(qB);
  ok('R2 刪掉已交付的客製影片檔：檔案刪了，資料庫那一筆留著（dropped 0、kept 1）；請求與買到的紀錄都在',
    r.status === 200 && r.data.r2.removed >= 1 && r.data.r2.dropped === 0 && r.data.r2.kept === 1 && same(rowD, { visibility: 'custom', creator_id: kid })
    && reqD.status === 'delivered' && reqD.video_id === vD && !!(await first('SELECT 1 AS x FROM video_buys WHERE member_id = ? AND video_id = ?', bob.id, vD)), [r.status, r.data && r.data.r2, rowD, reqD && reqD.status]);
  await site.upload(pathD, 'custom-d-again');
  await call(owner, 'POST', '/api/admin/r2/sync', {});
  const backD = await first('SELECT visibility, creator_id, status FROM videos WHERE id = ?', vD);
  const seeD = [await decideFor(vD, bob), await decideFor(vD, gus), await decideFor(vD, null)];
  ok('同一個位置重新上傳、同步之後：同一個代號照樣是客製專屬、照樣上架；買到的人看得到，別人與訪客 404',
    same(backD, { visibility: 'custom', creator_id: kid, status: 'published' }) && seeD[0].ok === true && seeD[1].status === 404 && seeD[2].status === 404, [backD, seeD]);
  const cD = pick((await catalog(bob)).customs, vD);
  const wmAfter = (await first('SELECT wm FROM videos WHERE id = ?', vD)).wm;
  const fileD = await call(bob, 'GET', '/media/' + vD);
  ok('刪檔時水印設定一起清掉：重新上傳之後片庫給買到的人的是原檔（不是已經刪掉的分段），/media/影片代號 回 200 而且是新傳的內容；要水印得重做',
    !!cD && cD.src === '/media/' + vD && !cD.hls && wmAfter === null && fileD.status === 200 && fileD.text === 'custom-d-again', [cD && [cD.src, cD.hls], wmAfter, fileD.status]);

  /* ---------- 方案區塊什麼時候自動補上（第 7.2 節的 onSale：有一個方案現在有一種買法在賣，或客製影片開著） ---------- */
  // 小伊是新的創作者、沒有方案；她發佈的版面沒有方案區塊，也不是她自己拿掉的（沒有 noPlans：例如業主版-FR-022 之前存的版面）
  const eva = await site.member('小伊', 'eva@example.com');
  await call(eva, 'POST', '/api/creator/apply', { name: '小伊的頻道' });
  const app3 = (await call(owner, 'GET', '/api/admin/club/apps')).data.items.find((a) => a.memberId === eva.id);
  const evaKid = (await call(owner, 'POST', `/api/admin/club/apps/${app3.id}/approve`, {})).data.creatorId;
  const evaEd = (await call(eva, 'GET', '/api/creator/page')).data;
  const evaPage = JSON.parse(JSON.stringify(evaEd.page));
  const plansIn = (page) => ((page && page.rows) || []).flatMap((row) => row.cells.flat()).some((b) => b.type === 'plans');
  evaPage.rows = evaPage.rows.filter((row) => !row.cells.flat().some((b) => b.type === 'plans'));
  delete evaPage.noPlans;
  const evaDraft = await call(eva, 'PUT', '/api/creator/page/draft', { page: evaPage, seq: evaEd.seq });
  const evaPub = await call(eva, 'POST', '/api/creator/page/publish', { seq: evaDraft.data.seq });
  const evaLive = JSON.parse((await first('SELECT live FROM creator_pages WHERE creator_id = ?', evaKid)).live);
  ok('準備：小伊（沒有方案）發佈的版面沒有方案區塊，也沒有 noPlans', evaDraft.status === 200 && evaPub.status === 200 && !plansIn(evaLive) && !evaLive.noPlans, [evaDraft.status, evaPub.status, evaLive]);
  // [觀眾拿到的版面有沒有方案區塊, 收費方式頁的 counts.plansBlock]
  const evaShows = async () => [plansIn((await call(guest, 'GET', '/api/creators/' + evaKid)).data.page), (await call(eva, 'GET', '/api/creator/sales')).data.counts.plansBlock];
  const evaSw = (o) => call(eva, 'PUT', '/api/creator/sales', o);
  ok('沒有方案、客製影片關著：不補方案區塊（觀眾的版面沒有，counts.plansBlock 是 false）', same(await evaShows(), [false, false]), await evaShows());
  r = await evaSw({ custom: true });
  ok('沒有方案、只開客製影片：補上方案區塊（客製影片卡放在方案區塊裡），counts.plansBlock 跟著是 true', r.status === 200 && r.data.counts.plansBlock === true && same(await evaShows(), [true, true]), [r.status, r.data.counts, await evaShows()]);
  await evaSw({ custom: false });
  const evaPlan = await call(eva, 'POST', '/api/creator/plans', { name: '普通', month: 300 });
  ok('對照：有一個用訂閱賣的方案、訂閱制開著、客製影片關著 → 補上方案區塊', evaPlan.status === 200 && same(await evaShows(), [true, true]), [evaPlan.status, await evaShows()]);
  r = await evaSw({ gate: false, sub: false, custom: false });
  ok('有販售中的方案，但門檻費與訂閱制都關著、客製影片也關著（一種買法都不賣）：不補方案區塊', r.status === 200 && same(await evaShows(), [false, false]), [r.status, await evaShows()]);
  r = await evaSw({ gate: false, sub: false, custom: true });
  ok('同上，只把客製影片打開：補上方案區塊', r.status === 200 && same(await evaShows(), [true, true]), [r.status, await evaShows()]);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n收費方式的後台：${fail} 項沒過（共 ${pass + fail} 項）` : `\n收費方式的後台：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
