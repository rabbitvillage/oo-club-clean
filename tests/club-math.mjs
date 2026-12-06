// 會員制度的計算規則檢查（業主版-FR-002）：買、續買、排隊、升級補差價、忠誠分數與等級、抽成，把規格裡的例子全部算一遍
// 用法：node tests/club-math.mjs
// 只檢查 backend/club-rules.js 的純計算：不開伺服器、不碰資料庫、不連網路，一秒內跑完。
import { DAY, MONTH, YEAR, FOREVER, DEFAULT_RULES, rulesOf, planProblem, priceOf, split, topAt, endOfTerms, rankAt,
  quoteBuy, quoteUpgrade, monthsOf, scoreOf, levelOf, progressOf, creatorLevels, shownLevel } from '../backend/club-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const near = (a, b) => Math.abs(a - b) < 1e-6;

// 三個方案（例子）：銅牌、銀牌、黃金。年價是月價 × 12 打 8 折
const BRONZE = { id: 'p-bronze', rank: 1, month: 300, year: 2880, life: 6000 };
const SILVER = { id: 'p-silver', rank: 2, month: 600, year: 5760, life: 12000 };
const GOLD = { id: 'p-gold', rank: 3, month: 1200, year: 11520, life: 24000 };
const t0 = Date.UTC(2026, 11, 1);            // 第 0 天
const day = (n) => t0 + n * DAY;
let seq = 0;
const row = (plan, term, from, to, value, extra = {}) => ({ id: 'e' + ++seq, plan: plan.id, rank: plan.rank, term, start: from, end: to, value, length: term === 'life' ? null : to - from, void: 0, ...extra });

/* ---------- 規則 ---------- */
const R = rulesOf(null);
ok('沒有存過規則：用預設值（方案最多 5 個、月價 100～100,000 點、每月 100 分、10 級、抽成 20%）', JSON.stringify(R) === JSON.stringify(DEFAULT_RULES) && R.plans.max === 5 && R.loyalty.levels.length === 10 && R.commissionBp === 2000, R);
const bad = rulesOf({ commissionBp: 20000, plans: { max: 0, minMonth: 500, maxMonth: 100 }, loyalty: { levels: [300, 100], adjust: [0, 50], monthPoints: -5 } });
ok('亂填的規則：不合理的欄位一律退回預設值（抽成超過 100%、0 個方案、門檻不是一級比一級高、負的分數）',
  bad.commissionBp === 2000 && bad.plans.max === 5 && bad.plans.minMonth === 500 && bad.plans.maxMonth === 100000 && JSON.stringify(bad.loyalty.levels) === JSON.stringify(DEFAULT_RULES.loyalty.levels) && JSON.stringify(bad.loyalty.adjust) === '[50,200]' && bad.loyalty.monthPoints === 100, bad);
const mine = rulesOf({ commissionBp: 1500, loyalty: { monthPoints: 300 } });
ok('業主改過的欄位照用，沒改的用預設值', mine.commissionBp === 1500 && mine.loyalty.monthPoints === 300 && mine.plans.max === 5, mine);

ok('方案的價錢：月價低於下限被拒（欄位 month）', planProblem({ month: 50 }, R)?.field === 'month');
ok('方案的價錢：年繳打超過 5 折被拒（欄位 year）', planProblem({ month: 600, year: 3000 }, R)?.field === 'year', planProblem({ month: 600, year: 3000 }, R));
ok('方案的價錢：年價比月價 × 12 還貴被拒', planProblem({ month: 600, year: 8000 }, R)?.field === 'year');
ok('方案的價錢：買斷價比月價便宜被拒（欄位 life）', planProblem({ month: 600, life: 500 }, R)?.field === 'life');
ok('方案的價錢：銅牌、銀牌、黃金都合規則', [BRONZE, SILVER, GOLD].every((p) => planProblem(p, R) === null));
ok('三種買法的價錢；沒有賣的是 null', priceOf(SILVER, 'month') === 600 && priceOf(SILVER, 'year') === 5760 && priceOf(SILVER, 'life') === 12000 && priceOf({ ...SILVER, year: null }, 'year') === null && priceOf(SILVER, 'gift') === null);

/* ---------- 抽成 ---------- */
ok('抽成 20%：333 點 → 抽成 66、創作者實收 267（無條件捨去，加起來還是 333）', JSON.stringify(split(333, 2000)) === '{"commission":66,"net":267}');
ok('抽成 20%：600 點 → 120 與 480；1 點 → 0 與 1', JSON.stringify(split(600, 2000)) === '{"commission":120,"net":480}' && JSON.stringify(split(1, 2000)) === '{"commission":0,"net":1}');

/* ---------- 買、續買、排隊 ---------- */
let q = quoteBuy([], SILVER, 'month', day(0));
ok('第一次買銀牌一個月：600 點，從現在起 30 天', q.price === 600 && q.row.start === day(0) && q.row.end === day(30) && q.row.value === 600 && q.row.length === MONTH, q);
q = quoteBuy([], SILVER, 'year', day(0));
ok('買銀牌一年：5,760 點，365 天', q.price === 5760 && q.row.end - q.row.start === YEAR, q);
q = quoteBuy([], SILVER, 'life', day(0));
ok('買斷銀牌：12,000 點，到永遠', q.price === 12000 && q.row.end === FOREVER && q.row.length === null, q);
let rows = [row(SILVER, 'month', day(0), day(30), 600)];
q = quoteBuy(rows, SILVER, 'month', day(20));
ok('續買：銀牌還剩 10 天時再買一個月 → 接在後面（第 30 到 60 天），到期日往後延', q.price === 600 && q.row.start === day(30) && q.row.end === day(60), q);
rows = [row(GOLD, 'month', day(0), day(30), 1200)];
q = quoteBuy(rows, BRONZE, 'month', day(5));
ok('降級排隊：黃金用到第 30 天時買銅牌 → 銅牌從第 30 天開始', q.price === 300 && q.row.start === day(30) && q.row.end === day(60), q);
rows = [row(SILVER, 'month', day(0), day(30), 600)];
q = quoteBuy(rows, GOLD, 'month', day(10));
ok('銀牌還在用時直接買黃金一個月：不行，要走升級補差價（409）', q.error === 'upgrade' && q.status === 409, q);
q = quoteBuy(rows, GOLD, 'life', day(10));
ok('銀牌還在用時買斷黃金：可以，全價 24,000 點，從現在起（銀牌剩下的天數不折抵）', q.price === 24000 && q.row.start === day(10) && q.row.end === FOREVER, q);
rows = [row(SILVER, 'life', day(0), FOREVER, 12000)];
ok('已經買斷銀牌：再買銀牌或比較低的銅牌 → 已經有了（409）', quoteBuy(rows, SILVER, 'month', day(10)).error === 'covered' && quoteBuy(rows, BRONZE, 'year', day(10)).error === 'covered');
q = quoteBuy(rows, GOLD, 'month', day(10));
ok('買斷銀牌的人另外買黃金一個月：全價 1,200 點，從現在起 30 天；用完回到銀牌', q.price === 1200 && q.row.start === day(10) && q.row.end === day(40) && rankAt([...rows, { ...q.row, id: 'x', void: 0 }], day(41)) === SILVER.rank, q);
ok('方案沒有賣年繳：買年繳被拒（400）', quoteBuy([], { ...SILVER, year: null }, 'year', day(0)).error === 'not-sold');

/* ---------- 升級補差價 ---------- */
const s1 = row(SILVER, 'month', day(0), day(30), 600);
q = quoteUpgrade([s1], GOLD, day(10));
ok('規格的例子：銀牌每月 600 點、剩 20 天，升黃金每月 1,200 點 → 補 400 點，馬上變黃金，第 30 天到期（不變）',
  q.price === 400 && q.cut === s1.id && q.rows.length === 1 && q.rows[0].plan === GOLD.id && q.rows[0].start === day(10) && q.rows[0].end === day(30), q);
const s2 = row(SILVER, 'month', day(30), day(60), 600);
q = quoteUpgrade([s1, s2], GOLD, day(10));
ok('銀牌已經續買到第 60 天：連同續買的那一段一起換 → 補 1,000 點，黃金到第 60 天，續買的那一段取消',
  q.price === 1000 && q.voids.length === 1 && q.voids[0] === s2.id && q.rows.length === 2 && q.rows[1].start === day(30) && q.rows[1].end === day(60), q);
const sy = row(SILVER, 'year', day(0), day(365), 5760);
q = quoteUpgrade([sy], GOLD, day(165));
ok('年繳升級：銀牌一年 5,760 點、剩 200 天，升黃金（年價 11,520）→ 剩下的天數照黃金的年價算，補 3,157 點（保留年繳折扣）', q.price === 3157 && q.rows[0].end === day(365), q);
q = quoteUpgrade([sy], { ...GOLD, year: null }, day(165));
ok('年繳升級，但黃金沒有年價：照黃金的月價算 → 補 4,844 點', q.price === 4844, q);
const sl = row(SILVER, 'life', day(0), FOREVER, 12000);
q = quoteUpgrade([sl], GOLD, day(100));
ok('買斷升買斷：銀牌買斷 12,000 → 黃金買斷 24,000，補 12,000 點；新的那一段記成花了 24,000（下次升級的折抵用）', q.price === 12000 && q.rows[0].term === 'life' && q.rows[0].end === FOREVER && q.rows[0].value === 24000 && q.cut === sl.id, q);
ok('買斷升級，但黃金沒有買斷價：不行（400）', quoteUpgrade([sl], { ...GOLD, life: null }, day(100)).error === 'not-sold');
// 收費方式五種（業主版-FR-026）：target 的價錢是 saleOf 的結果，不賣的是 null（只賣門檻費的方案、訂閱制關著、普通／VIP 關著）。
// 手上是訂閱、目標沒有賣 30 天：一定要回「不賣」，不能用 null 算出 0 元（0 元的訂單會直接生效）
q = quoteUpgrade([s1], { ...GOLD, month: null, year: null }, day(10));
ok('手上是訂閱、要升級的方案現在沒有賣 30 天（month 是 null）：不賣（400 not-sold），不會算出 0 元', q.error === 'not-sold' && q.status === 400 && q.price === undefined, q);
ok('升級記下走的路線：手上是訂閱 → term；手上是門檻費 → life', quoteUpgrade([s1], GOLD, day(10)).via === 'term' && quoteUpgrade([sl], GOLD, day(100)).via === 'life');
const queued = row(BRONZE, 'month', day(30), day(60), 300);
q = quoteUpgrade([s1, queued], GOLD, day(10));
ok('排在後面的低方案（降級排隊的銅牌）不動：只換銀牌那一段，補 400 點', q.price === 400 && q.voids.length === 0 && q.rows.length === 1 && q.rows[0].end === day(30), q);
ok('沒有方案、或要換的不比現在高：不能升級（409）', quoteUpgrade([], GOLD, day(1)).error === 'nothing' && quoteUpgrade([row(GOLD, 'month', day(0), day(30), 1200)], SILVER, day(1)).error === 'not-higher');
q = quoteUpgrade([s1], GOLD, day(10));
const after = [{ ...s1, end: day(10) }, ...q.rows.map((r, i) => ({ ...r, id: 'u' + i, void: 0 }))];
const again = quoteUpgrade(after, { id: 'p-platinum', rank: 4, month: 2400, year: null, life: null }, day(20));
ok('升級之後再升級：用上一次升級記下的花費折抵（黃金剩 10 天值 400 點，換白金要 800）→ 補 400 點', again.price === 400, again);

/* ---------- 持有的時段：到期、最高級 ---------- */
rows = [row(GOLD, 'month', day(0), day(30), 1200), row(BRONZE, 'month', day(30), day(60), 300)];
ok('同時有黃金（到第 30 天）與排隊的銅牌：第 10 天是黃金、第 40 天是銅牌', rankAt(rows, day(10)) === GOLD.rank && rankAt(rows, day(40)) === BRONZE.rank);
ok('到期的下一刻就看不到：第 60 天整（到期那一刻）已經沒有方案', rankAt(rows, day(60)) === 0 && rankAt(rows, day(60) - 1) === BRONZE.rank);
ok('有期限的時段接到第 60 天；新買的從那天接', endOfTerms(rows, day(10)) === day(60) && topAt(rows, day(10)).plan === GOLD.id);

/* ---------- 忠誠分數與等級 ---------- */
const L = R.loyalty.levels;
rows = [row(SILVER, 'month', day(0), day(240), 2400)];
let m = monthsOf(rows, day(240)), score = scoreOf(2400, m, R), p = progressOf(score, L);
ok('規格的例子：小明花了 2,400 點、訂了 8 個月 → 2,400 + 8 × 100 = 3,200 分，第 5 級，再 800 分升第 6 級', m === 8 && score === 3200 && p.level === 5 && p.next === 4000 && p.need === 800, { m, score, p });
rows = [row(GOLD, 'life', day(0), FOREVER, 6000)];
ok('規格的例子：小華買斷 6,000 點 → 買的當天 6,000 分；一年後 6,000 + 12 × 100 = 7,200 分（買斷每過一個月照樣算）',
  scoreOf(6000, monthsOf(rows, day(0)), R) === 6000 && monthsOf(rows, day(365)) === 12 && scoreOf(6000, monthsOf(rows, day(365)), R) === 7200);
rows = [row(SILVER, 'month', day(0), day(10), 600), row(GOLD, 'month', day(10), day(60), 1200), row(BRONZE, 'month', day(60), day(90), 300)];
ok('升級加排隊：銀牌（第 10 天截斷）、黃金到第 60 天、銅牌到第 90 天 → 第 75 天時算 2 個月', monthsOf(rows, day(75)) === 2, monthsOf(rows, day(75)));
rows = [row(SILVER, 'month', day(0), day(30), 600), row(SILVER, 'month', day(60), day(90), 600)];
ok('中間斷過：第 0～30 天、第 60～90 天 → 第 100 天時算 2 個月（停付期間不加，回來接著累積）', monthsOf(rows, day(100)) === 2);
rows = [row(SILVER, 'month', day(0), day(30), 600), row(GOLD, 'month', day(10), day(40), 1200)];
ok('重疊的時間只算一次：第 0～30 天與第 10～40 天 → 40 天，算 1 個月', monthsOf(rows, day(50)) === 1);
rows = [row(SILVER, 'month', day(0), day(30), 600), row(SILVER, 'month', day(30), day(60), 600, { void: 1 })];
ok('取消掉的時段（升級時取消的續買）不算月數', monthsOf(rows, day(70)) === 1);
ok('還沒到門檻是第 0 級；剛好到門檻就升級；最高級時沒有下一級', levelOf(99, L) === 0 && levelOf(100, L) === 1 && progressOf(20000, L).level === 10 && progressOf(20000, L).next === null);

ok('創作者沒調過門檻：用全站的', creatorLevels(R, null) === L);
const up = L.map((n) => n * 1.5);
ok('創作者把每個門檻調成 1.5 倍（在 50%～200% 內）：接受', JSON.stringify(creatorLevels(R, up)) === JSON.stringify(up));
ok('創作者調得太低（低於 50%）、不是一級比一級高、級數不一樣：拒絕', creatorLevels(R, [40, ...L.slice(1)]) === null && creatorLevels(R, [...L].reverse()) === null && creatorLevels(R, L.slice(0, 5)) === null);
ok('門檻調高之後不掉級：記下來的是第 5 級，新門檻算出第 3 級 → 顯示第 5 級；之後升到第 6 級就顯示第 6 級', shownLevel(3, 5) === 5 && shownLevel(6, 5) === 6 && shownLevel(2, null) === 2);

ok('時間的單位：一個月 30 天、一年 365 天', MONTH === 30 * DAY && YEAR === 365 * DAY && near(YEAR / MONTH, 365 / 30));

console.log(fail ? `\n會員制度的計算：${fail} 項沒過（共 ${pass + fail} 項）` : `\n會員制度的計算：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
