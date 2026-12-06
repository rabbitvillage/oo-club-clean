// 會員制度：同時送出很多筆的時候（業主版-FR-002；業主版-FR-017 點數制作廢之後改成訂單）。
// 同一張訂單只生效一次、同時確認好幾張也不會讓時段重疊、確認與退回同時按只有一個算數、同一筆開單只開一張、辨識金額不重複、
// 客製影片的確認收款與創作者婉拒同時按只有一邊成功（業主版-FR-026，規格第 10.2 節第 13 條）、同一位粉絲同時送很多個需求也不會超過上限（第 6.3 節）
// 用法：node tests/club-race.mjs
// 不連網路、不需要鑰匙圈、不開伺服器（tests/fixtures/club-kit.mjs）。
// 資料庫每一句故意晚幾毫秒才回應（latency），像正式站隔著網路的 D1：同時送出的幾筆，讀與寫之間才真的會被別人插進來
import { makeSite, idem } from './fixtures/club-kit.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const site = await makeSite({ latency: 4 });
const { call, owner } = site;
const count = async (sql, ...a) => (await site.db.prepare(sql).bind(...a).first()).n;
try {
  // 一位創作者、一個每月 100（US$1.00）的方案；一位會員；打開一種收款方式（USDT，有辨識尾數）
  const cara = await site.member('卡拉', 'cara@example.com');
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const kid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const plan = (await call(cara, 'POST', '/api/creator/plans', { name: '基本', month: 100 })).data.id;
  const amy = await site.member('小甲', 'amy@example.com');
  await site.enablePay();

  // 25 張不同的訂單同時開：每一張都開得出來（或說「剛好撞到同一個金額，請再試」），辨識金額彼此不重複
  const made = await Promise.all(Array.from({ length: 25 }, () => call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan, term: 'month', method: 'usdt-trc20', idem: idem('o') })));
  const orders = made.filter((r) => r.status === 200).map((r) => r.data.order);
  const amounts = orders.map((o) => o.pay.amount);
  ok('同時開 25 張：沒有後台出錯，辨識金額沒有重複', made.every((r) => r.status === 200 || r.status === 409) && orders.length >= 20 && new Set(amounts).size === amounts.length, { ok: orders.length, statuses: [...new Set(made.map((r) => r.status))] });

  // 全部同時確認：有的會說「同時有別的確認，請再按一次」，再按一次就好；最後每一張都生效、時段一段接一段不重疊
  // 要測的是「沒成功的只會回 409 busy、再按幾次最後全部生效」，不是幾輪內做完：同一位會員的確認一輪只寫得進 3～4 張，
  // 以前最多 8 輪（3 × 8 = 24，25 張時沒有餘裕，電腦忙就差 1 張；業主版-FR-026 段 2 對手檢查）。輪數上限放寬到訂單的張數（每一輪至少會有一張寫進去）
  let todo = orders.map((o) => o.id);
  const busy = [];
  for (let round = 0; round < orders.length && todo.length; round++) {
    const res = await Promise.all(todo.map((id) => call(owner, 'POST', `/api/admin/club/orders/${id}/confirm`, {})));
    busy.push(...res.filter((r) => r.status !== 200).map((r) => `${r.status}:${r.data && r.data.code}`));
    todo = todo.filter((id, i) => res[i].status !== 200);
  }
  ok('同時確認：沒成功的只會是「同時有別的確認」（409 busy），不會是後台出錯；再按幾次全部生效', todo.length === 0 && busy.every((x) => x === '409:busy'), { left: todo.length, busy: [...new Set(busy)] });
  const subs = (await call(amy, 'GET', '/api/fan/subs')).data.items[0];
  const rows = [subs.now, ...subs.later].filter(Boolean);
  const sorted = rows.map((x) => [Date.parse(x.start), Date.parse(x.end)]).sort((a, b) => a[0] - b[0]);
  ok('時段一段接一段，不會重疊（每生效一張多 30 天）', rows.length === orders.length && sorted.every((x, i) => i === 0 || x[0] >= sorted[i - 1][1]), sorted.length);
  ok('每一張訂單剛好一筆花費', (await count('SELECT COUNT(*) AS n FROM spends WHERE member_id = ?', amy.id)) === orders.length && (await count("SELECT COUNT(*) AS n FROM orders WHERE member_id = ? AND status = 'paid' AND spend_id IS NOT NULL", amy.id)) === orders.length);

  // 40 張同一個金額的打賞同時開：辨識金額沒有重複（唯一索引擋下剛好撞到的，換一格再試）
  const tips = await Promise.all(Array.from({ length: 40 }, () => call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 700, method: 'usdt-trc20', idem: idem('k') })));
  const tipAmounts = tips.filter((r) => r.status === 200).map((r) => r.data.order.pay.amount);
  ok('40 張同一個金額同時開：辨識金額沒有重複', tips.every((r) => r.status === 200 || r.status === 409) && tipAmounts.length >= 30 && new Set(tipAmounts).size === tipAmounts.length, { ok: tipAmounts.length, unique: new Set(tipAmounts).size, statuses: [...new Set(tips.map((r) => r.status))] });

  // 同一張同時按 5 次確認：只生效一次
  const one = (await call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 200, method: 'usdt-trc20', idem: idem('t') })).data.order;
  const five = await Promise.all(Array.from({ length: 5 }, () => call(owner, 'POST', `/api/admin/club/orders/${one.id}/confirm`, {})));
  ok('同一張同時確認 5 次：都回應成功、只記一筆', five.every((r) => r.status === 200) && (await count('SELECT COUNT(*) AS n FROM spends WHERE idem = ?', 'order:' + one.id)) === 1, five.map((r) => [r.status, r.data && (r.data.code || r.data.error)]));

  // 同一筆開單送 5 次（連按、網路重送）：只開一張
  const same = idem('same');
  const again = await Promise.all(Array.from({ length: 5 }, () => call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 300, method: 'usdt-trc20', idem: same })));
  ok('同一筆開單送 5 次只開一張', again.every((r) => r.status === 200) && new Set(again.map((r) => r.data.order.id)).size === 1 && (await count('SELECT COUNT(*) AS n FROM orders WHERE idem = ?', same)) === 1, again.map((r) => [r.status, r.data && (r.data.error || r.data.order.id)]));

  // 確認與退回同時按：只有一個算數；生效的有一筆花費，退回的沒有
  const both = [];
  for (let i = 0; i < 4; i++) {
    const o = (await call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 400 + i, method: 'usdt-trc20', idem: idem('x') })).data.order;
    const [c, j] = await Promise.all([call(owner, 'POST', `/api/admin/club/orders/${o.id}/confirm`, {}), call(owner, 'POST', `/api/admin/club/orders/${o.id}/reject`, { note: '同時按' })]);
    const row = await site.db.prepare('SELECT status FROM orders WHERE id = ?').bind(o.id).first();
    const spent = await count('SELECT COUNT(*) AS n FROM spends WHERE idem = ?', 'order:' + o.id);
    both.push({ c: c.status, j: j.status, status: row.status, spent });
  }
  ok('確認與退回同時按：只有一個成功；生效的剛好一筆花費、退回的沒有', both.every((x) => (x.status === 'paid' && x.spent === 1 && x.c === 200 && x.j === 409) || (x.status === 'rejected' && x.spent === 0 && x.j === 200 && x.c === 409)), both);

  // 客製影片（業主版-FR-026）：業主確認收款與創作者婉拒同時按。婉拒只在沒有等確認的訂單時可以（有的話直接 409），
  // 所以訂單停在待付款（業主可以直接確認待付款的訂單：錢已經收到、觀眾還沒按「我已付款」）。一位粉絲進行中的請求上限先調成 20
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { life: { min: 100, max: 1000000 }, custom: { min: 500, max: 1000000, open: 20 } } } });
  await call(cara, 'PUT', '/api/creator/sales', { custom: true });
  const race = [];
  for (let i = 0; i < 6; i++) {
    const q = (await call(amy, 'POST', '/api/fan/custom', { creator: kid, body: '想看一支短片 ' + i })).data.request.id;
    await call(cara, 'POST', `/api/creator/custom/${q}/quote`, { price: 600, days: 3 });
    const o = (await call(amy, 'POST', '/api/fan/orders', { kind: 'custom', request: q, method: 'usdt-trc20', idem: idem('c') })).data.order;
    // 確認要讀的比較多，一起出發時多半是婉拒先寫完；單數輪讓婉拒晚幾毫秒出發，兩邊都有機會先寫完（兩種插隊都會碰到）
    const decline = () => call(cara, 'POST', `/api/creator/custom/${q}/decline`, { reason: '同時按' });
    const [c, d] = await Promise.all([call(owner, 'POST', `/api/admin/club/orders/${o.id}/confirm`, {}), i % 2 ? new Promise((r) => setTimeout(r, 4 * i)).then(decline) : decline()]);
    const order = await site.db.prepare('SELECT status FROM orders WHERE id = ?').bind(o.id).first();
    const req = await site.db.prepare('SELECT status FROM custom_requests WHERE id = ?').bind(q).first();
    const spent = await count('SELECT COUNT(*) AS n FROM spends WHERE idem = ?', 'order:' + o.id);
    race.push({ c: c.status, d: d.status, order: order.status, request: req.status, spent, why: [c.status === 200 ? '' : c.data && c.data.error, d.status === 200 ? '' : d.data && d.data.error] });
  }
  ok('客製影片：確認收款與婉拒同時按，只有一邊成功（一個 200、一個 409），沒有後台出錯；確認贏了 = 製作中、一筆花費，婉拒贏了 = 訂單已取消、沒有花費',
    race.length === 6 && race.every((x) => (x.c === 200 && x.d === 409 && x.order === 'paid' && x.request === 'paid' && x.spent === 1) || (x.d === 200 && x.c === 409 && x.order === 'cancelled' && x.request === 'declined' && x.spent === 0)), race);

  // 客製影片的需求（業主版-FR-026，規格第 6.3 節）：同一位粉絲同時送很多個，進行中的不會超過上限（寫入的那一句裡再數一次）。上限調回 3
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { sales: { life: { min: 100, max: 1000000 }, custom: { min: 500, max: 1000000, open: 3 } } } });
  const ben = await site.member('小乙', 'ben@example.com');
  const asks = await Promise.all(Array.from({ length: 12 }, (_, i) => call(ben, 'POST', '/api/fan/custom', { creator: kid, body: '同時送的需求 ' + i })));
  const benOpen = await count("SELECT COUNT(*) AS n FROM custom_requests WHERE member_id = ? AND creator_id = ? AND status IN ('pending', 'quoted', 'paid')", ben.id, kid);
  ok('客製影片的需求：同一位粉絲同時送 12 個（上限 3 個）→ 剛好 3 個寫進去，其他 9 個 409（code: full），沒有後台出錯',
    asks.filter((r) => r.status === 200).length === 3 && asks.filter((r) => r.status === 409 && r.data && r.data.code === 'full').length === 9 && benOpen === 3,
    { got: asks.map((r) => [r.status, r.data && (r.data.code || r.data.error)]), benOpen });
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n同時送出：${fail} 項沒過（共 ${pass + fail} 項）` : `\n同時送出：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
