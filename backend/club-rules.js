/*
 * 會員制度的計算規則（業主版-FR-002）：純計算，不碰資料庫、不碰網路
 * ------------------------------------------------------------
 * 這裡只回答「該付多少、從哪天到哪天、忠誠分數幾分、第幾級、抽成多少」。真的寫進資料庫在 backend/club-store.js、backend/pay-store.js。
 * 規格：Docs/plan/業主交付版-訂閱會員系統規格.md（第 4、5、9 節）。
 *
 * 點數制作廢（業主版-FR-017，使用者 2026-11-29）：所有金額改成「計價貨幣的分」（0.01 元）的整數。
 * 原本的數字不用換算：1 點 = 0.01 元（舊規格的例子本來就是 100 點 = 1 美元），這裡的計算一行都不用改。
 * 忠誠分數照舊：花 0.01 元得 1 分。付款與訂單的規則在 backend/pay-rules.js。
 *
 * 名詞：
 *   方案（plan）：{ id, rank, month, year, life }。rank 越大越高級，高的包含低的；month/year/life 是三種買法的價錢（分），沒有賣就是 null
 *   持有的時段（row）：觀眾持有某個方案的一段時間 { id, plan, rank, term, start, end, value, length, void }
 *     term：month 一個月、year 一年、life 買斷、gift 別人送的（一個月）
 *     start、end：毫秒；買斷的 end 是 FOREVER（9999 年底），一律用同一個值，不用 null（少一個「忘了判斷 null」的機會）
 *     value：這一段花了多少（分；升級時折抵用）；length：這一段原本多長（毫秒；買斷是 null）
 *     void：還沒開始就被取消的一段（升級時排在後面的同方案續買），不算持有、不算月數
 * 時間：一個月 = 30 天、一年 = 365 天，畫面上直接寫天數（使用者 2026-11-21 確認）。
 */
import { money } from './pay-rules.js';
export const DAY = 86400000;
export const MONTH = 30 * DAY;
export const YEAR = 365 * DAY;
export const FOREVER = Date.UTC(9999, 11, 31);
export const TERMS = ['month', 'year', 'life'];
const LENGTH = { month: MONTH, year: YEAR, gift: MONTH };

/*
 * 全站規則的預設值（暫定，數字都還沒定；業主在管理端可以改，存在 settings 的 club）
 *   plans.max：每位創作者最多幾個方案；minMonth、maxMonth：月價的範圍（分）；
 *   plans.maxYearOff：年繳最多打幾折（50 = 年價至少是月價 × 12 的 50%）
 *   loyalty.monthPoints：每訂滿一個月加幾分；levels：每一級的門檻（分數）；adjust：創作者可以把每個門檻調成預設的幾 % 到幾 %
 *   commissionBp：抽成，萬分之幾（2000 = 20%）
 *   page（業主版-FR-013，創作者自己排的版面）：maxBlocks 一頁最多幾個區塊；avatarKb、coverKb、picKb 頭像、封面、圖片一張最多幾 KB；
 *     links 可不可以放站外連結；colors 可不可以自訂顏色
 *   付款系統（業主版-FR-017）：
 *     currency：計價貨幣（整個網站一種）{ code 代碼, symbol 寫在金額前面的符號, name 名稱 }。改了貨幣，已經存的數字不會跟著換算
 *     videos：單買影片的價錢範圍（分）；tips：打賞的範圍與快速選項（分）
 *   收費方式五種（業主版-FR-026）：
 *     sales.life：門檻費的價錢範圍（分）；sales.custom：客製影片報價的範圍（分）與 open（一位粉絲對同一位創作者最多幾個進行中的請求）。
 *     排在 tips 後面：DEFAULT_RULES 與 rulesOf 回傳的順序一樣（檢查會把整段 JSON 拿來比對）
 */
export const DEFAULT_RULES = Object.freeze({
  plans: Object.freeze({ max: 5, minMonth: 100, maxMonth: 100000, maxYearOff: 50 }),
  loyalty: Object.freeze({ monthPoints: 100, levels: Object.freeze([100, 300, 800, 1500, 3000, 4000, 6000, 9000, 13000, 20000]), adjust: Object.freeze([50, 200]) }),
  commissionBp: 2000,
  page: Object.freeze({ maxBlocks: 40, avatarKb: 1024, coverKb: 3072, picKb: 3072, links: true, colors: true }),
  currency: Object.freeze({ code: 'USD', symbol: 'US$', name: '美元' }),
  videos: Object.freeze({ minPrice: 50, maxPrice: 50000 }),
  tips: Object.freeze({ min: 100, max: 100000, presets: Object.freeze([100, 500, 1000, 5000]) }),
  sales: Object.freeze({ life: Object.freeze({ min: 100, max: 1000000 }), custom: Object.freeze({ min: 500, max: 1000000, open: 3 }) }),
});

const int = (v, lo, hi, dflt) => (Number.isInteger(v) && v >= lo && v <= hi ? v : dflt);
const rising = (list) => Array.isArray(list) && list.length >= 1 && list.length <= 30 && list.every((n, i) => Number.isInteger(n) && n > 0 && (i === 0 || n > list[i - 1]));

// 業主存的規則（可能缺欄位、可能亂填）→ 一份完整、合理的規則。不合理的欄位用預設值
export function rulesOf(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const p = s.plans || {}, l = s.loyalty || {}, g = s.page || {}, cur = s.currency || {}, vd = s.videos || {}, tp = s.tips || {};
  const sl = (s.sales && s.sales.life) || {}, sc = (s.sales && s.sales.custom) || {};
  const D = DEFAULT_RULES;
  const yes = (v, dflt) => (typeof v === 'boolean' ? v : dflt);
  const word = (v, max, dflt) => (typeof v === 'string' && v.trim() && [...v.trim()].length <= max ? v.trim() : dflt);
  const minMonth = int(p.minMonth, 1, 10000000, D.plans.minMonth);
  const maxMonth = int(p.maxMonth, minMonth, 10000000, Math.max(minMonth, D.plans.maxMonth));
  const adjust = Array.isArray(l.adjust) && l.adjust.length === 2 && int(l.adjust[0], 1, 100, 0) && int(l.adjust[1], 100, 1000, 0) ? [l.adjust[0], l.adjust[1]] : [...D.loyalty.adjust];
  const minPrice = int(vd.minPrice, 1, 10000000, D.videos.minPrice);
  const tipMin = int(tp.min, 1, 10000000, D.tips.min), tipMax = int(tp.max, tipMin, 100000000, Math.max(tipMin, D.tips.max));
  // 快速選項：1～6 個、由小到大、都在打賞的範圍裡；不合的話用預設值裡在範圍內的那幾個（一個都沒有就用最小值）
  const presets = rising(tp.presets) && tp.presets.length <= 6 && tp.presets.every((n) => n >= tipMin && n <= tipMax) ? [...tp.presets]
    : (D.tips.presets.filter((n) => n >= tipMin && n <= tipMax).length ? D.tips.presets.filter((n) => n >= tipMin && n <= tipMax) : [tipMin]);
  // 收費方式的範圍（業主版-FR-026）：寫法照打賞（最低至少 1 分、最高不能比最低低）
  const lifeMin = int(sl.min, 1, 10000000, D.sales.life.min), lifeMax = int(sl.max, lifeMin, 100000000, Math.max(lifeMin, D.sales.life.max));
  const customMin = int(sc.min, 1, 10000000, D.sales.custom.min), customMax = int(sc.max, customMin, 100000000, Math.max(customMin, D.sales.custom.max));
  return {
    plans: { max: int(p.max, 1, 20, D.plans.max), minMonth, maxMonth, maxYearOff: int(p.maxYearOff, 1, 100, D.plans.maxYearOff) },
    loyalty: { monthPoints: int(l.monthPoints, 0, 1000000, D.loyalty.monthPoints), levels: rising(l.levels) ? [...l.levels] : [...D.loyalty.levels], adjust },
    commissionBp: int(s.commissionBp, 0, 10000, D.commissionBp),
    page: { maxBlocks: int(g.maxBlocks, 4, 200, D.page.maxBlocks), avatarKb: int(g.avatarKb, 64, 10240, D.page.avatarKb), coverKb: int(g.coverKb, 64, 10240, D.page.coverKb), picKb: int(g.picKb, 64, 10240, D.page.picKb),
      links: yes(g.links, D.page.links), colors: yes(g.colors, D.page.colors) },
    currency: { code: typeof cur.code === 'string' && /^[A-Z]{3}$/.test(cur.code) ? cur.code : D.currency.code, symbol: word(cur.symbol, 6, D.currency.symbol), name: word(cur.name, 10, D.currency.name) },
    videos: { minPrice, maxPrice: int(vd.maxPrice, minPrice, 100000000, Math.max(minPrice, D.videos.maxPrice)) },
    tips: { min: tipMin, max: tipMax, presets },
    sales: { life: { min: lifeMin, max: lifeMax }, custom: { min: customMin, max: customMax, open: int(sc.open, 1, 20, D.sales.custom.open) } },
  };
}

/*
 * 方案的價錢合不合規則。回傳第一個問題（{ field, message }），沒問題回傳 null
 * plan：{ month, year, life, sub }。sub（業主版-FR-026）：這個方案有沒有用訂閱賣；沒帶 = 有（和改之前一樣）。
 * 這些檢查不看收費方式的開關（開關只決定賣不賣，價錢可以先填好）：
 *   用訂閱賣：30 天在全站範圍內；365 天選填（最多打幾折照舊）；門檻費選填，有填就要 ≥ 30 天，而且在門檻費的全站範圍內（rules.sales.life）
 *   不用訂閱賣：門檻費一定要填、在門檻費的全站範圍內；365 天一定要空著；30 天不看（不拿它算錢）
 */
export function planProblem(plan, rules) {
  const { minMonth, maxMonth, maxYearOff } = rules.plans;
  const $ = (n) => money(n, rules.currency);
  const gate = (rules.sales || DEFAULT_RULES.sales).life;
  const gateOut = (v) => !Number.isInteger(v) || v < gate.min || v > gate.max;
  if (plan.sub === false) {
    if (plan.life == null || gateOut(plan.life)) return { field: 'life', message: `不用訂閱賣時，門檻費一定要填，要在 ${$(gate.min)}～${$(gate.max)} 之間。` };
    if (plan.year != null) return { field: 'year', message: '不用訂閱賣時，365 天的價錢要空著。' };
    return null;
  }
  if (!Number.isInteger(plan.month) || plan.month < minMonth || plan.month > maxMonth) return { field: 'month', message: `30 天的價錢要在 ${$(minMonth)}～${$(maxMonth)} 之間。` };
  if (plan.year != null) {
    if (!Number.isInteger(plan.year) || plan.year <= 0) return { field: 'year', message: '365 天的價錢要是正的金額。' };
    if (plan.year * 100 < plan.month * 12 * maxYearOff) return { field: 'year', message: `365 天最多打 ${maxYearOff / 10} 折：至少 ${$(Math.ceil((plan.month * 12 * maxYearOff) / 100))}。` };
    if (plan.year > plan.month * 12) return { field: 'year', message: '365 天的價錢不能比 30 天 × 12 還貴。' };
  }
  if (plan.life != null && (!Number.isInteger(plan.life) || plan.life < plan.month)) return { field: 'life', message: '門檻費的價錢不能比 30 天便宜。' };
  if (plan.life != null && gateOut(plan.life)) return { field: 'life', message: `門檻費要在 ${$(gate.min)}～${$(gate.max)} 之間。` };
  return null;
}
// 方案的單買折扣（業主版-FR-017）：0～100 的整數（%）。100 = 持有這個方案以上，標了單買價的影片直接看
export const buyOffProblem = (v) => (Number.isInteger(v) && v >= 0 && v <= 100 ? null : { field: 'buyOff', message: '單片解鎖的折扣要是 0～100 之間的整數（%）。' });
// 單買影片的價錢合不合規則（業主版-FR-017）
export function videoPriceProblem(price, rules) {
  const { minPrice, maxPrice } = rules.videos;
  return Number.isInteger(price) && price >= minPrice && price <= maxPrice ? null
    : { field: 'price', message: `單片解鎖的價錢要在 ${money(minPrice, rules.currency)}～${money(maxPrice, rules.currency)} 之間。` };
}

// 這個方案用這種買法要多少（分；沒有賣這種買法回傳 null）
export const priceOf = (plan, term) => (term === 'month' ? plan.month : term === 'year' ? plan.year ?? null : term === 'life' ? plan.life ?? null : null);

/* ---------- 收費方式五種（業主版-FR-026，規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 3、4 節） ----------
 * 創作者自己決定開哪幾種：gate 門檻費、single 單片解鎖、custom 客製影片、tiers 普通／VIP（多級方案）、sub 訂閱制。
 * 存在 creators.sales（JSON；NULL = 從來沒設定過）。所有地方都經過 salesOf 整理；「現在有沒有賣」一律問 saleOf（只寫這一次，前端只吃 API 的結果）。
 * 關掉只是「不再賣」：已經買的照買的時候算（誰能看在 backend/access.js 的 decide，不看開關）。
 */
export const SALES = ['gate', 'single', 'custom', 'tiers', 'sub'];
export const SALES_NOTE_MAX = 200;   // 客製影片的一句說明最多幾個字
const SALES_ON = Object.freeze({ gate: true, single: true, custom: false, tiers: true, sub: true });   // 預設：客製影片關著，其他開著（和改之前一樣）
// 存的（可能缺、可能亂填）→ 完整一份 { gate, single, custom, tiers, sub, note, min }。
// min（客製影片的起價，分；可以空）讀的時候夾在全站的報價範圍裡：業主之後改了範圍，創作者頁也不會寫一個報不出來的起價
export function salesOf(saved, rules = DEFAULT_RULES) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const out = {};
  for (const k of SALES) out[k] = typeof s[k] === 'boolean' ? s[k] : SALES_ON[k];
  out.note = typeof s.note === 'string' ? [...s.note].slice(0, SALES_NOTE_MAX).join('') : '';
  const range = (rules.sales || DEFAULT_RULES.sales).custom;
  out.min = Number.isInteger(s.min) && s.min > 0 ? Math.min(Math.max(s.min, range.min), range.max) : null;
  return out;
}
// 只有五個開關（片庫清單、管理端的創作者清單用；不帶說明與起價）
export const switchesOf = (s) => Object.fromEntries(SALES.map((k) => [k, s[k]]));
// 資料庫的一列方案 → saleOf 用的樣子 { id, rank, status, sub, month, year, life }。
// sub_on 不是 1（只賣門檻費，或查詢漏了這一欄）就當作不用訂閱賣：30 天、365 天一律是 null（寧可不賣，也不拿 month_price 當 30 天價）
export const shapeOf = (r) => {
  const sub = Number(r.sub_on) === 1;
  return { id: r.id, rank: r.rank, status: r.status, sub, month: sub ? r.month_price : null, year: sub ? r.year_price ?? null : null, life: r.life_price ?? null };
};
// 照開關至少有一種買法在賣：販售中，而且（訂閱制開著、這個方案用訂閱賣）或（門檻費開著、這個方案有門檻費價錢）
export const sellable = (p, sw) => !!p && p.status === 'active' && ((sw.sub && p.sub) || (sw.gate && p.life != null));
// 普通／VIP 關著時唯一在賣的那一個：rank 最低、而且 sellable 的販售中方案（沒有就是 null）
export const theOneOf = (sw, active) => (active || []).filter((p) => sellable(p, sw)).sort((a, b) => a.rank - b.rank)[0] || null;
/*
 * 這個方案現在每一種買法賣多少：{ month, year, life }（分；不賣是 null）。sw 是 salesOf 的結果；active 是這位創作者的販售中方案（shapeOf 的樣子）。
 * 問價與開單（backend/pay-store.js 的 priced，同一份）、創作者頁、片庫清單、收費方式頁的數字都用它。
 * 算錢一律用它的結果：傳給 quoteBuy、quoteUpgrade 的 month、year、life 都是這裡的（不賣就是 null，那兩個會回「不賣」）
 */
export function saleOf(p, sw, active) {
  const none = { month: null, year: null, life: null };
  if (!p || p.status !== 'active') return none;
  if (!sw.tiers && theOneOf(sw, active)?.id !== p.id) return none;   // 普通／VIP 關著：只賣最低、而且有在賣的那一個
  const subOn = sw.sub && p.sub;   // 訂閱制關著，或這個方案不用訂閱賣：30 天、365 天都不賣
  const gateOn = sw.gate && p.life != null;   // 門檻費關著，或沒有填門檻費：門檻費不賣
  return { month: subOn ? p.month : null, year: subOn ? p.year ?? null : null, life: gateOn ? p.life : null };
}

// 抽成：無條件捨去到分，剩下的都是創作者實收
export function split(points, bp) {
  const commission = Math.floor((points * bp) / 10000);
  return { commission, net: points - commission };
}

/* ---------- 持有的時段 ---------- */
const live = (rows) => rows.filter((r) => !r.void);
const covers = (r, now) => r.start <= now && r.end > now;
// 現在持有、而且最高級的那一段（同級時取結束最晚的）
export function topAt(rows, now) {
  let best = null;
  for (const r of live(rows)) if (covers(r, now) && (!best || r.rank > best.rank || (r.rank === best.rank && r.end > best.end))) best = r;
  return best;
}
// 有期限的時段從現在起接到哪一天（沒有就是現在）。新買的一個月、一年從這天開始接
export function endOfTerms(rows, now) {
  let e = now;
  for (const r of live(rows)) if (r.end !== FOREVER && r.end > e) e = r.end;
  return e;
}
// 現在持有的等級（0 = 沒有）。看影片的規則用它：持有的等級 ≥ 影片要的方案等級才看得到
export const rankAt = (rows, now) => topAt(rows, now)?.rank || 0;

/*
 * 買一個方案（一個月、一年、買斷）。回傳要扣的點數與要新增的那一段；不能這樣買回傳 { error, status }
 *   error 'covered'：已經買斷了這個方案或更高的（409）
 *   error 'upgrade'：手上有比它低的方案正在用，要走「升級補差價」（409，同時附上升級的報價）
 *   error 'not-sold'：這個方案沒有賣這種買法（400）
 * 規則：
 *   - 買斷：一律全價，從現在起到永遠。手上還沒用完的月繳、年繳不折抵（使用者 2026-11-21 確認）。
 *   - 一個月、一年：接在手上有期限的時段最後面。同一個方案 = 續買（到期日往後延）；比較低的方案 = 排隊（降級等目前的到期才開始）。
 *   - 手上只有買斷的低方案：可以另外買高方案的一個月、一年，全價，從現在開始；用完之後回到買斷的那個。
 */
export function quoteBuy(rows, plan, term, now) {
  const price = priceOf(plan, term);
  if (price == null) return { error: 'not-sold', status: 400 };
  if (live(rows).some((r) => r.end === FOREVER && r.rank >= plan.rank)) return { error: 'covered', status: 409 };
  const top = topAt(rows, now);
  if (term !== 'life' && top && top.end !== FOREVER && top.rank < plan.rank) return { error: 'upgrade', status: 409 };
  const start = term === 'life' ? now : endOfTerms(rows, now);
  const end = term === 'life' ? FOREVER : start + LENGTH[term];
  return { price, row: { plan: plan.id, rank: plan.rank, term, start, end, value: price, length: term === 'life' ? null : LENGTH[term] } };
}

/*
 * 升級補差價：把手上正在用的方案換成比較高的 target，馬上生效。回傳 { price, via, rows（新的時段）, cut（要截斷的那一段）, voids（要取消的那些） }
 *   via（業主版-FR-026）：'life' 走門檻費之間、'term' 走訂閱的剩餘天數。開單時記在快照裡，確認收款時路線變了就不生效
 *   target 的 month、year、life 一律是 saleOf 的結果（不賣是 null）：要走的那一條不賣就回 not-sold，不會算出 0 元（0 元的訂單會直接生效）
 *   手上是買斷：target 也要買斷；補兩個買斷價的差（以當初實際付的為準）。原本那一段截斷在現在。
 * 這幾條是規格沒定、使用者 2026-11-21 確認的做法。
 *   手上是有期限的：連同後面接著的同方案續買一起換。每一段剩下的時間，
 *     折抵 = 那一段花的點數 × 剩下的時間 ÷ 那一段的長度
 *     新的 = 剩下的時間照 target 的價錢算：那一段是年繳、target 也有年價就用年價（保留年繳折扣），否則用月價
 *     要補的 = 新的 − 折抵，無條件進位到整數點，最少 0。到期日不變。
 *   排在後面的其他方案（例如降級排隊的低方案）不動，照樣接在後面。
 */
export function quoteUpgrade(rows, target, now) {
  const top = topAt(rows, now);
  if (!top) return { error: 'nothing', status: 409 };
  if (top.rank >= target.rank) return { error: 'not-higher', status: 409 };
  if (top.end === FOREVER) {
    if (target.life == null) return { error: 'not-sold', status: 400 };
    const price = Math.max(0, target.life - top.value);
    return { price, via: 'life', cut: top.id, voids: [], rows: [{ plan: target.id, rank: target.rank, term: 'life', start: now, end: FOREVER, value: top.value + price, length: null }] };
  }
  // 手上是有期限的：剩下的天數照 target 的 30 天價算，target 沒有賣 30 天（只賣門檻費、訂閱制關著、普通／VIP 關著）就不賣
  if (target.month == null) return { error: 'not-sold', status: 400 };
  // 正在用的那一段，加上後面緊接著的同一個方案（續買的那幾段）
  const chain = [top];
  for (;;) {
    const last = chain[chain.length - 1];
    const next = live(rows).find((r) => r.plan === top.plan && r.start === last.end && r.end !== FOREVER);
    if (!next) break;
    chain.push(next);
  }
  let credit = 0, cost = 0;
  const out = [];
  for (const r of chain) {
    const from = Math.max(r.start, now);
    const rem = r.end - from;
    credit += (r.value * rem) / r.length;
    const perMs = r.term === 'year' && target.year != null ? target.year / YEAR : target.month / MONTH;
    const worth = perMs * rem;
    cost += worth;
    out.push({ plan: target.id, rank: target.rank, term: r.term === 'gift' ? 'month' : r.term, start: from, end: r.end, value: Math.round(worth), length: rem });
  }
  const price = Math.max(0, Math.ceil(cost - credit - 1e-9));
  return { price, via: 'term', cut: top.id, voids: chain.slice(1).map((r) => r.id), rows: out };
}

/* ---------- 忠誠分數與等級 ---------- */
// 訂閱月數：持有過的時間（重疊的只算一次，中間斷掉的照樣加起來）÷ 30 天，無條件捨去。買斷算到現在為止；別人送的也算
export function monthsOf(rows, now) {
  const spans = live(rows).map((r) => [r.start, Math.min(r.end, now)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0, a = null, b = null;
  for (const [s, e] of spans) {
    if (a === null || s > b) { if (a !== null) total += b - a; a = s; b = e; }
    else if (e > b) b = e;
  }
  if (a !== null) total += b - a;
  return Math.floor(total / MONTH);
}
// 忠誠分數 = 花掉的點數 + 訂閱月數 × 每月分數
export const scoreOf = (spent, months, rules) => spent + months * rules.loyalty.monthPoints;
// 第幾級：達到了幾個門檻（一個都沒到是 0 級）
export const levelOf = (score, levels) => levels.filter((n) => score >= n).length;
// 進度條：現在幾級、下一級的門檻、還差幾分（已經最高級時 next、need 是 null）
export function progressOf(score, levels) {
  const level = levelOf(score, levels);
  const next = levels[level] ?? null;
  return { level, next, need: next == null ? null : next - score };
}
/*
 * 這位創作者用的門檻：自己調過就用自己的，否則用全站的。
 * 自己調的每一個門檻都要在全站預設的 adjust 範圍內（例如 50%～200%），而且一級比一級高、級數和全站一樣；不合就回傳 null（拒絕）
 */
export function creatorLevels(rules, mine) {
  const base = rules.loyalty.levels;
  if (mine == null) return base;
  const [lo, hi] = rules.loyalty.adjust;
  if (!rising(mine) || mine.length !== base.length) return null;
  return mine.every((n, i) => n * 100 >= base[i] * lo && n * 100 <= base[i] * hi) ? [...mine] : null;
}
// 畫面上顯示的等級：門檻被調高時不掉級，用記下來的最高等級（使用者 2026-11-21 確認）
export const shownLevel = (level, peak) => Math.max(level, peak || 0);
