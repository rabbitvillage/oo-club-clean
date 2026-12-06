// 會員制度在「正式站的執行環境」裡（業主版-FR-002）：用 miniflare（Cloudflare 官方的本機執行環境，和正式站同一個引擎）
// 跑業主版的入口（沒有 PikPak，只接 D1 與 R2），確認付款的把關在真的 D1 上也成立（業主版-FR-017：點數制作廢，改成訂單）：
//   同一張訂單不重複生效（D1 回報的錯誤認得出是「狀態不能再確認」「同一筆花費」）、同時確認也不會讓時段重疊、
//   第二張單買同一支影片的訂單擋得下來（D1 回報的重複認得出）、方案的把關。
//   收費方式五種（業主版-FR-026）：只賣門檻費的方案在 D1 上建得起來、問價與開單照開關擋；收費方式的開關只改送來的那一格；
//   客製影片：同一個請求的第二張訂單擋得下（D1 回報的 orders_request 重複認得出）、讀完之後報價才變時確認收款回 409（custom_state 認得出），不是 500。
//   影片歸屬的 creatorId、方案的 minPlan 送物件或陣列：D1 會丟 D1_TYPE_ERROR，綁進 SQL 之前就擋下（404／400），不是 500（後台第二輪）。
// 用法：node tests/club-worker.mjs
// 不連 Cloudflare（對外的連線一律回「連不上」），資料只在記憶體裡。
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { hashPassword } from '../backend/auth.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const PASSWORD = 'test-only-密碼';
const entry = `import { makeWorker } from '../backend/worker-core.js';\nexport default makeWorker('', ${JSON.stringify(await hashPassword(PASSWORD, 1000))});\n`;
const options = convertV4MiniflareOptions({
  modules: true, modulesRoot: root, scriptPath: join(root, 'tests/chat-worker.mjs'),   // 先借一個存在的檔案當入口，下面換掉
  compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
  r2Buckets: ['MEDIA'], d1Databases: { DB: 'club-worker-test' },
  outboundService: () => new Response(null, { status: 503 }),
});
options.logRequests = false;
const manifest = options.workers[0].config.manifest;
manifest.mainModule = 'tests/club-entry.mjs';
manifest.modules = { 'tests/club-entry.mjs': { type: 'esm', contents: entry } };
for (const f of readdirSync(join(root, 'backend'))) {
  if (f.endsWith('.js') && !['worker.js', 'chat-room.js', 'sqlite-d1.js'].includes(f)) manifest.modules['backend/' + f] = { type: 'esm', contents: readFileSync(join(root, 'backend', f), 'utf8') };
}
// 讀 MKV 字幕的共用程式（母版-FR-008）：後台的 backend/mkv.js 轉接到它，和瀏覽器共用同一份
manifest.modules['site/js/mkv.js'] = { type: 'esm', contents: readFileSync(join(root, 'site/js/mkv.js'), 'utf8') };
// 版面的共用規則（業主版-FR-013）：後台的 backend/page-rules.js 載入它，和瀏覽器共用同一份
manifest.modules['site/js/page-kit.js'] = { type: 'esm', contents: readFileSync(join(root, 'site/js/page-kit.js'), 'utf8') };
const mf = new Miniflare(options);
await mf.ready;

const jar = () => ({ cookies: {} });
const call = async (who, method, path, body, extra = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const bare = method === 'GET' || method === 'HEAD';
  const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
  const r = await mf.dispatchFetch('https://site.example' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) });
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, text, data };
};
let n = 0;
const idem = (t) => `${t}-worker-${++n}-${Math.random().toString(36).slice(2, 8)}`;

try {
  const owner = jar(), cara = jar(), amy = jar(), guest = jar();
  await call(owner, 'POST', '/api/admin/login', { password: PASSWORD });
  await call(owner, 'PUT', '/api/admin/r2/file', new TextEncoder().encode('worker-club-video'), { 'x-oo-name': encodeURIComponent('作品甲/作品甲_S01_E01.mp4') });
  const vid = (await call(owner, 'POST', '/api/admin/r2/sync', {})).data.videos.find((v) => v.source === 'r2').id;
  await call(owner, 'PATCH', '/api/admin/videos/' + vid, { status: 'published' });
  await call(cara, 'POST', '/api/auth/register', { email: 'cara@example.com', name: '卡拉', password: 'password123' });
  const amyId = (await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' })).data.me.id;

  let r = await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  ok('正式站的引擎：申請成為創作者', r.status === 200, r);
  const appId = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0].id;
  const kid = (await call(owner, 'POST', `/api/admin/club/apps/${appId}/approve`, {})).data.creatorId;
  ok('業主核准', /^k[0-9a-f]{10}$/.test(kid || ''), kid);
  r = await call(owner, 'POST', `/api/admin/club/apps/${appId}/approve`, {});
  ok('同一份申請核准兩次：409（不是後台出錯）', r.status === 409, r);
  const plan = (await call(cara, 'POST', '/api/creator/plans', { name: '基本', month: 100 })).data.id;
  await call(owner, 'PATCH', '/api/admin/club/videos/' + vid, { creatorId: kid, visibility: 'plan', minPlan: plan });

  r = await call(amy, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-' });
  ok('沒有方案：403', r.status === 403, r.status);
  r = await call(guest, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-' });
  ok('訪客：401', r.status === 401, r.status);

  // 打開一種收款方式（USDT，有辨識尾數）
  r = await call(owner, 'PUT', '/api/admin/club/pay', { pay: { crypto: { on: true, chains: { 'usdt-trc20': { on: true, address: 'T' + 'A'.repeat(33) } } } } });
  ok('業主打開 USDT（TRON）收款', r.status === 200, r);
  const order = async (body) => (await call(amy, 'POST', '/api/fan/orders', { method: 'usdt-trc20', idem: idem('o'), ...body })).data.order;
  const o1 = await order({ kind: 'plan', plan, term: 'month', expect: 100 });
  ok('開單：方案一個月 100，辨識金額 1.00xx USDT', /^1\.00\d\d$/.test(o1.pay.amount) && o1.pay.amount !== '1.0000', o1);
  r = await call(amy, 'POST', `/api/fan/orders/${o1.id}/paid`, { ref: 'tx' });
  ok('我已付款：等確認', r.status === 200 && r.data.order.status === 'claimed', r);
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, {});
  ok('業主確認收款：已生效', r.status === 200 && r.data.order.status === 'paid', r);
  r = await call(amy, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-' });
  ok('有方案：206', r.status === 206, r.status);
  const twice = await Promise.all([1, 2, 3].map(() => call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, {})));
  r = await call(owner, 'GET', `/api/admin/club/spends?member=${amyId}`);
  ok('同一張再確認 3 次：不重複生效（D1 回報的錯誤認得出），只有一筆花費', twice.every((x) => x.status === 200 && x.data.repeat === true) && r.data.items.length === 1, { statuses: twice.map((x) => x.status), spends: r.data.items.length });

  // 同時確認 6 張：不會讓時段重疊，沒有後台出錯
  const six = [];
  for (let i = 0; i < 6; i++) six.push(await order({ kind: 'plan', plan, term: 'month' }));
  let todo = six.map((o) => o.id);
  const codes = [];
  for (let round = 0; round < 8 && todo.length; round++) {
    const res = await Promise.all(todo.map((id) => call(owner, 'POST', `/api/admin/club/orders/${id}/confirm`, {})));
    codes.push(...res.filter((x) => x.status !== 200).map((x) => `${x.status}:${x.data && x.data.code}`));
    todo = todo.filter((id, i) => res[i].status !== 200);
  }
  ok('同時確認 6 張：沒成功的只會是「同時有別的確認」，再按幾次全部生效', todo.length === 0 && codes.every((x) => x === '409:busy'), { left: todo.length, codes: [...new Set(codes)] });
  const subs = (await call(amy, 'GET', '/api/fan/subs')).data.items[0];
  const rows = [subs.now, ...subs.later].filter(Boolean).map((x) => [Date.parse(x.start), Date.parse(x.end)]).sort((a, b) => a[0] - b[0]);
  ok('時段一段接一段，不會重疊（7 段）', rows.length === 7 && rows.every((x, i) => i === 0 || x[0] >= rows[i - 1][1]), rows.length);

  // 單買：同一支影片兩張訂單，第二張確認時擋下（D1 回報的重複認得出）
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + vid, { creatorId: kid, visibility: 'paid', price: 299 });
  ok('影片改成「單買 US$2.99」', r.status === 200, r);
  const bob = jar();
  await call(bob, 'POST', '/api/auth/register', { email: 'bob@example.com', name: '小乙', password: 'password123' });
  r = await call(bob, 'POST', '/api/fan/orders', { kind: 'video', video: vid, method: 'usdt-trc20', idem: idem('v') });
  ok('小乙開單買這支影片', r.status === 200, r);
  const b1 = r.data.order;
  const b2 = (await call(bob, 'POST', '/api/fan/orders', { kind: 'video', video: vid, method: 'usdt-trc20', idem: idem('v') })).data.order;
  await call(owner, 'POST', `/api/admin/club/orders/${b1.id}/confirm`, {});
  r = await call(owner, 'POST', `/api/admin/club/orders/${b2.id}/confirm`, {});
  ok('第二張單買同一支影片的訂單：409（code mismatch），不是後台出錯', r.status === 409 && r.data.code === 'mismatch', r);
  r = await call(bob, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-' });
  ok('單買過：206', r.status === 206, r.status);
  // 確認與退回同時按：只有一個算數（D1 回報的「狀態不能再動」也認得出）
  const c1 = (await call(bob, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 500, method: 'usdt-trc20', idem: idem('t') })).data.order;
  const [cf, rj] = await Promise.all([call(owner, 'POST', `/api/admin/club/orders/${c1.id}/confirm`, {}), call(owner, 'POST', `/api/admin/club/orders/${c1.id}/reject`, { note: '同時按' })]);
  ok('確認與退回同時按：一個 200、一個 409，沒有後台出錯', [cf.status, rj.status].sort().join() === '200,409', [cf.status, rj.status, cf.data, rj.data]);

  // 收費方式五種（業主版-FR-026）：只賣門檻費的方案（sub = false）在 D1 上建、問價、開單；收費方式的開關在 D1 上只改送來的那一格（json_set）
  r = await call(cara, 'POST', '/api/creator/plans', { name: '門檻', sub: false, life: 500 });
  const gate = r.data && r.data.id;
  const gp = r.status === 200 ? r.data.items.find((p) => p.id === gate) : null;
  ok('D1：建一個只賣門檻費的方案（sub = false）：30 天、365 天是 null', !!gp && gp.sub === false && gp.month === null && gp.year === null && gp.life === 500, r);
  const ask = (term) => call(amy, 'GET', `/api/fan/quote?plan=${gate}&term=${term}`);
  const [qm, qu] = [await ask('month'), await ask('upgrade')];
  ok('D1：問價 30 天、升級都回「不賣」（400 not-sold），不會算出 0 元', qm.status === 400 && qm.data.code === 'not-sold' && qu.status === 400 && qu.data.code === 'not-sold', [qm.data, qu.data]);
  const s1 = await call(cara, 'PUT', '/api/creator/sales', { custom: true, note: '做你想看的' });
  const s2 = await call(cara, 'PUT', '/api/creator/sales', { gate: false });
  ok('D1：收費方式分兩次存，只改送來的那一格（客製影片與說明還在、門檻費關掉）', s1.status === 200 && s2.status === 200 && s2.data.sales.custom === true && s2.data.sales.note === '做你想看的' && s2.data.sales.gate === false, [s1.data, s2.data]);
  r = await ask('life');
  ok('D1：門檻費關著，門檻費的問價也不賣', r.status === 400 && r.data.code === 'not-sold', r.data);
  await call(cara, 'PUT', '/api/creator/sales', { gate: true });
  r = await ask('life');
  ok('D1：門檻費打開：問價 US$5.00', r.status === 200 && r.data.price === 500, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: gate, term: 'month', method: 'usdt-trc20', idem: idem('g') });
  ok('D1：開單買 30 天：不賣（400 not-sold）', r.status === 400 && r.data.code === 'not-sold', r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: gate, term: 'life', method: 'usdt-trc20', idem: idem('g') });
  ok('D1：開單買門檻費 US$5.00：待付款', r.status === 200 && r.data.order.amount === 500 && r.data.order.status === 'open', r.data);

  // 客製影片（規格第 10.2 節第 12 條）：卡拉上面已經打開客製影片（s1）
  r = await call(amy, 'POST', '/api/fan/custom', { creator: kid, body: '想看一支短片' });
  const qid = r.data && r.data.request && r.data.request.id;
  ok('D1：小甲送出客製影片的需求', r.status === 200 && /^q[0-9a-f]{10}$/.test(qid || '') && r.data.request.status === 'pending', r.data);
  r = await call(cara, 'POST', `/api/creator/custom/${qid}/quote`, { price: 700, days: 3 });
  ok('D1：卡拉報價 US$7.00、3 天（guard 與 custom_state 在 D1 上照樣寫得進去）', r.status === 200 && r.data.request.status === 'quoted' && r.data.request.price === 700, r.data);
  const co = (await call(amy, 'POST', '/api/fan/orders', { kind: 'custom', request: qid, method: 'usdt-trc20', idem: idem('c') })).data.order;
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'custom', request: qid, method: 'usdt-trc20', idem: idem('c') });
  ok('D1：開單 US$7.00；同一個請求的第二張 409（code taken），不是後台出錯', !!co && co.kind === 'custom' && co.amount === 700 && r.status === 409 && r.data.code === 'taken', [co, r.data]);
  await call(amy, 'POST', `/api/fan/orders/${co.id}/paid`, { ref: 'tx-custom' });
  // 模擬「讀完之後報價才變」：確認的那一批改訂單狀態的那一刻，報價被改掉（確認先讀的時候還是對的，最後一句的 guard 才撞到 custom_state）
  const d1 = await mf.getD1Database('DB');
  await d1.prepare("CREATE TRIGGER worker_quote_race AFTER UPDATE OF status ON orders WHEN NEW.status = 'paid' AND NEW.request_id IS NOT NULL BEGIN UPDATE custom_requests SET price = price + 100 WHERE id = NEW.request_id; END").run();
  try { r = await call(owner, 'POST', `/api/admin/club/orders/${co.id}/confirm`, {}); } finally { await d1.prepare('DROP TRIGGER IF EXISTS worker_quote_race').run(); }
  const left = (await call(amy, 'GET', `/api/fan/orders/${co.id}`)).data.order;
  const req = (await call(amy, 'GET', '/api/fan/custom')).data.items.find((x) => x.id === qid);
  ok('D1：讀完之後報價才變 → 409（code mismatch），不是 500；整批不算（訂單還在等確認、報價還是 US$7.00）',
    r.status === 409 && r.data.code === 'mismatch' && left.status === 'claimed' && req.status === 'quoted' && req.price === 700, [r.status, r.data, left.status, req]);
  r = await call(owner, 'POST', `/api/admin/club/orders/${co.id}/confirm`, {});
  const paid = (await call(amy, 'GET', '/api/fan/custom')).data.items.find((x) => x.id === qid);
  ok('D1：沒有被改的時候再確認：生效，請求改成製作中', r.status === 200 && r.data.order.status === 'paid' && paid.status === 'paid', [r.data, paid]);

  // 後台第二輪：影片歸屬的 creatorId、方案的 minPlan 送物件或陣列。D1 遇到物件、陣列會丟 D1_TYPE_ERROR（本機的資料庫遇到物件不會），
  // 要在綁進 SQL 之前擋下：和查不到一樣回 404／400（附欄位），不是 500；影片不變
  const vrow = async () => JSON.stringify(await d1.prepare('SELECT creator_id, visibility, min_plan, price FROM videos WHERE id = ?').bind(vid).first());
  const vkeep = await vrow();
  const typed = [
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vid, { creatorId: {} }),
    await call(owner, 'PATCH', '/api/admin/club/videos/' + vid, { creatorId: [kid] }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vid, { visibility: 'plan', minPlan: {} }),
    await call(cara, 'PATCH', '/api/creator/videos/' + vid, { visibility: 'plan', minPlan: [plan] }),
  ].map((x) => [x.status, x.data && x.data.field]);
  ok('D1：影片歸屬的 creatorId、方案的 minPlan 是物件或陣列 → 404（creatorId）／400（minPlan），不是 500；影片沒變',
    JSON.stringify(typed) === JSON.stringify([[404, 'creatorId'], [404, 'creatorId'], [400, 'minPlan'], [400, 'minPlan']]) && (await vrow()) === vkeep, [typed, vkeep, await vrow()]);
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await mf.dispose();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
