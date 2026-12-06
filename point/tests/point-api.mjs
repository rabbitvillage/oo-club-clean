// 儲值服務的後台檢查（業主版-FR-006）：club 的一次性憑證、point 的登入、點數包與訂單、對帳（假鏈）、入點、安全標頭
// 用法：node point/tests/point-api.mjs
// 不連網路、不連任何區塊鏈、不開伺服器：club 與 point 都在這個程序裡，各用一個暫時的資料庫。
// 正式站兩個服務之間是 Cloudflare 的服務連線；這裡直接用同一份 backend/point-bridge.js（和開發伺服器一樣）。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeSite } from '../../tests/fixtures/club-kit.mjs';
import { openD1 } from '../../backend/sqlite-d1.js';
import { makeStore } from '../../backend/store.js';
import { makePointBridge } from '../../backend/point-bridge.js';
import { createPointApp } from '../backend/app.js';
import { makeWatcher } from '../backend/watch.js';
import { makePointAdmin } from '../backend/admin.js';
import { openChains, CHAINS } from '../backend/chains.js';
import { makeFakeChain, DEV_RECEIVE, rawOf } from '../tools/fake-chain.mjs';
import { ORDER_MS } from '../backend/store.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const POINT = 'https://point.test';
// 業主的儲值入口（P3）：要等下面建好 point 才有，先給一個轉接的
let adminReal = null;
const site = await makeSite({ pointOrigin: POINT, pointAdmin: new Proxy({}, { get: (_, k) => (...a) => adminReal[k](...a) }) });
const tmp = mkdtempSync(join(tmpdir(), 'oo-point-'));
const passClock = { t: Date.now() };
const bridge = makePointBridge({ db: site.db, store: makeStore(site.db), now: () => passClock.t });
const P = { t: Date.UTC(2026, 11, 1, 12) };   // point 的時鐘
const chains = openChains(DEV_RECEIVE);
const fake = makeFakeChain();
const point = createPointApp({ db: openD1(join(tmp, 'point.sqlite')), club: bridge, chains, now: () => P.t, log: () => {} });
// 同一個資料庫、但一條鏈都沒開的設定（正式站現在就是這樣）：付款方式照樣全部列出，開單回「尚未開放」
const closed = createPointApp({ db: point.store.db, club: bridge, chains: [], now: () => P.t, log: () => {} });
const watcher = makeWatcher({ store: point.store, chains, providers: fake.providers, club: bridge });
const sweep = () => watcher.sweep();
adminReal = makePointAdmin({ store: point.store, watcher, chains });

// 呼叫 point：who 是餅乾罐；origin 預設是 point 自己
async function pcall(who, method, path, body, { origin = POINT, type = 'application/json' } = {}) {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const bare = method === 'GET';
  const headers = { cookie, ...(bare ? {} : { 'content-type': type }), ...(origin ? { origin } : {}) };
  const r = await point.serve(new Request(POINT + path, { method, headers, body: bare ? undefined : JSON.stringify(body ?? {}) }), () => new Response('網站檔案', { headers: { 'Content-Type': 'text/html' } }));
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  for (const c of sc) { const [k, v] = c.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  let data = null; try { data = await r.json(); } catch { /* 不是 JSON */ }
  return { status: r.status, data, headers: r.headers, setCookie: sc };
}
const jar = () => ({ cookies: {} });
const ledgerOf = async (who) => (await site.call(who, 'GET', '/api/fan/wallet')).data;
const passFor = async (who) => (await site.call(who, 'POST', '/api/fan/point-pass', {}, { origin: 'https://site.example' })).data.url.split('#t=')[1];
async function login(who) {
  const p = jar();
  const r = await pcall(p, 'POST', '/api/session', { token: await passFor(who) });
  if (r.status !== 200) throw new Error('登入不了 ' + JSON.stringify(r.data));
  return p;
}
const pay = (o, { amount4, at = P.t, tx = 'T' + Math.random().toString(36).slice(2, 12), contract, to, confirmations = 0, final = false, index = 0 } = {}) => {
  const tok = CHAINS[o.chain].tokens[o.token];
  const a4 = amount4 ?? Math.round(Number(o.amount) * 10000);
  fake.add({ chain: o.chain, tx, index, contract: contract || tok.contract, to: to || o.address, raw: rawOf(a4, tok.decimals), at, confirmations, final });
  return tx;
};
const order = async (p, body) => pcall(p, 'POST', '/api/orders', { pack: 'p1000', chain: 'bsc', token: 'USDT', idem: 'idem-' + Math.random().toString(36).slice(2, 12), ...body });

try {
  const amy = await site.member('小甲', 'amy@example.com');
  const bob = await site.member('小乙', 'bob@example.com');
  const guest = site.jar('訪客');

  /* ---------- club：去儲值的一次性憑證 ---------- */
  let r = await site.call(guest, 'POST', '/api/fan/point-pass', {}, { origin: 'https://site.example' });
  ok('club：訪客不能要儲值憑證（401）', r.status === 401, r.status);
  r = await site.call(amy, 'POST', '/api/fan/point-pass', {});
  ok('club：沒有 Origin 的請求不給憑證（403）', r.status === 403, r.status);
  r = await site.call(amy, 'POST', '/api/fan/point-pass', {}, { origin: 'https://evil.example' });
  ok('club：別的網站送來的不給憑證（403）', r.status === 403, r.status);
  r = await site.call(amy, 'POST', '/api/fan/point-pass', {}, { origin: 'https://site.example' });
  ok('club：給一張憑證，放在 point 網址的 # 後面', r.status === 200 && /^https:\/\/point\.test\/#t=[A-Za-z0-9_-]{43}$/.test(r.data.url), r.data);
  const stored = await site.db.prepare('SELECT hash FROM point_passes').all();
  ok('club：資料庫裡沒有憑證本身，只有它的雜湊', stored.results.length === 1 && stored.results[0].hash.length === 64 && !r.data.url.includes(stored.results[0].hash), stored.results);
  const plain = await makeSite();
  r = await plain.call(await plain.member('小丙', 'c@example.com'), 'POST', '/api/fan/point-pass', {}, { origin: 'https://site.example' });
  ok('club：沒設定儲值服務時入口是 404', r.status === 404, r.status);
  await plain.close();

  /* ---------- point：登入 ---------- */
  const anon = jar();
  r = await pcall(anon, 'GET', '/api/state');
  ok('point：沒登入的狀態：沒有「我」，有點數包、四條鏈', r.data.me === null && r.data.packs.length === 3 && r.data.chains.map((c) => c.id).join() === 'tron,bsc,sol,eth', r.data);
  ok('point：回應裡沒有會員系統的網址或名字（FR-008：兩個站不能有明面的連接）', !('club' in r.data) && !/club|example\.com|影視/i.test(JSON.stringify(r.data)), Object.keys(r.data));
  ok('point：付款方式全部列出：四條鏈（都開著）＋ USD、NTD、RMB（尚未開放）', r.data.methods.crypto.map((c) => c.id + ':' + c.open).join() === 'tron:true,bsc:true,sol:true,eth:true' && r.data.methods.fiat.map((f) => f.code + ':' + f.open).join() === 'USD:false,NTD:false,RMB:false', r.data.methods);
  ok('point：點數包帶著法幣價格（規格第 7 節的例子）', JSON.stringify(r.data.packs[1].fiat) === JSON.stringify({ USD: 9.99, NTD: 300, RMB: 70 }), r.data.packs[1]);
  const cs = await closed.handle(new Request(POINT + '/api/state'));
  const csd = await cs.json();
  ok('point：一條鏈都沒開時，四條鏈照樣列出、全部標尚未開放', csd.methods.crypto.length === 4 && csd.methods.crypto.every((c) => !c.open) && csd.chains.length === 0, csd.methods);
  ok('point：TRON 只收 USDT，其他三條收 USDT、USDC', JSON.stringify(r.data.chains.map((c) => c.tokens)) === JSON.stringify([['USDT'], ['USDT', 'USDC'], ['USDT', 'USDC'], ['USDT', 'USDC']]), r.data.chains);
  const h = r.headers;
  ok('point：安全標頭（CSP 只准自己、不准被嵌入、HSTS、不送來源、不猜類型）', /default-src 'none'/.test(h.get('content-security-policy')) && /frame-ancestors 'none'/.test(h.get('content-security-policy')) && !/unsafe/.test(h.get('content-security-policy'))
    && h.get('x-frame-options') === 'DENY' && /max-age=\d+/.test(h.get('strict-transport-security') || '') && h.get('referrer-policy') === 'no-referrer' && h.get('x-content-type-options') === 'nosniff', Object.fromEntries(h));
  ok('point：API 回應不讓瀏覽器存', h.get('cache-control') === 'no-store', h.get('cache-control'));
  const page = await pcall(anon, 'GET', '/index.html');
  ok('point：網站檔案也有同樣的安全標頭', /frame-ancestors 'none'/.test(page.headers.get('content-security-policy') || '') && page.headers.get('x-frame-options') === 'DENY' && page.headers.get('x-content-type-options') === 'nosniff', Object.fromEntries(page.headers));
  ok('point：http（這台電腦）不送 HSTS', !(await point.serve(new Request('http://localhost/api/state'), () => null)).headers.get('strict-transport-security'));
  r = await pcall(anon, 'GET', '/api/orders');
  ok('point：沒登入不能看訂單（401）', r.status === 401, r.status);

  let token = await passFor(amy);
  r = await pcall(jar(), 'POST', '/api/session', { token }, { origin: 'https://evil.example' });
  ok('point：別的網站送來的登入擋下（403）', r.status === 403, r.status);
  r = await pcall(jar(), 'POST', '/api/session', { token }, { type: 'text/plain' });
  ok('point：不是 JSON 的擋下（415，擋表單偷送）', r.status === 415, r.status);
  const pa = jar();
  r = await pcall(pa, 'POST', '/api/session', { token });
  const sc = r.setCookie[0] || '';
  ok('point：憑證換成登入；小餅乾是 __Host-pt、HttpOnly、Secure、SameSite=Strict、12 小時', r.status === 200 && /^__Host-pt=[A-Za-z0-9_-]{43};/.test(sc) && /HttpOnly/.test(sc) && /Secure/.test(sc) && /SameSite=Strict/.test(sc) && /Max-Age=43200/.test(sc) && /Path=\//.test(sc) && !/Domain=/i.test(sc), sc);
  r = await pcall(jar(), 'POST', '/api/session', { token });
  ok('point：同一張憑證不能用第二次', r.status === 401 && r.data.code === 'pass', r.data);
  token = await passFor(amy);
  passClock.t += 61 * 1000;
  r = await pcall(jar(), 'POST', '/api/session', { token });
  ok('point：超過 60 秒的憑證不能用', r.status === 401, r.status);
  passClock.t = Date.now();
  r = await pcall(jar(), 'POST', '/api/session', { token: 'A'.repeat(43) });
  ok('point：亂填的憑證不能用', r.status === 401, r.status);
  ok('point：錯誤訊息不提會員系統的名字', !/club/i.test(r.data.error), r.data.error);
  r = await pcall(jar(), 'POST', '/api/session', { token: { $ne: null } });
  ok('point：不是字串的憑證不能用', r.status === 401, r.status);
  const [a1, a2] = await Promise.all([passFor(amy), passFor(amy)]);
  const both = await Promise.all([pcall(jar(), 'POST', '/api/session', { token: a1 }), pcall(jar(), 'POST', '/api/session', { token: a1 })]);
  ok('point：同一張憑證同時送兩次，只有一次成功', both.filter((x) => x.status === 200).length === 1, both.map((x) => x.status));
  ok('（另一張沒用過的憑證不受影響）', (await pcall(jar(), 'POST', '/api/session', { token: a2 })).status === 200);

  r = await pcall(pa, 'GET', '/api/state');
  ok('point：登入之後看得到自己的名字與 club 的餘額（0）', r.data.me?.name === '小甲' && r.data.balance === 0 && !('memberId' in (r.data.me || {})), r.data);

  /* ---------- 開訂單 ---------- */
  r = await order(pa, { pack: 'nope' });
  ok('訂單：沒有這個點數包（400）', r.status === 400 && r.data.field === 'pack', r.data);
  r = await order(pa, { chain: 'doge' });
  ok('訂單：沒有這條鏈（400）', r.status === 400 && r.data.field === 'chain', r.data);
  r = await order(pa, { chain: 'tron', token: 'USDC' });
  ok('訂單：TRON 不收 USDC（400）', r.status === 400 && r.data.field === 'token', r.data);
  r = await order(pa, { method: 'fiat', currency: 'NTD' });
  ok('訂單：法幣（新台幣）尚未開放（503 closed），不開單', r.status === 503 && r.data.code === 'closed' && /新台幣/.test(r.data.error), r.data);
  r = await order(pa, { method: 'fiat', currency: 'JPY' });
  ok('訂單：沒有這種法幣（400）', r.status === 400, r.status);
  const cr = await closed.handle(new Request(POINT + '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', origin: POINT, cookie: Object.entries(pa.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }, body: JSON.stringify({ pack: 'p1000', chain: 'bsc', token: 'USDT', idem: 'closed-chain-1' }) }));
  const crd = await cr.json();
  ok('訂單：沒填收款地址的鏈尚未開放（503 closed）', cr.status === 503 && crd.code === 'closed', crd);
  r = await order(pa, { idem: 'x' });
  ok('訂單：少了這一筆的編號（400）', r.status === 400, r.status);
  r = await order(pa, { price: 0.01, points: 999999, amount: '0.0001', address: '0xEvil' });
  const A = r.data.order;
  ok('訂單：瀏覽器送來的價格、點數、金額、地址一律不看（1,000 點、10.xxxx USDT、業主的地址）', r.status === 200 && A.points === 1000 && A.total === 1000 && /^10\.\d{4}$/.test(A.amount) && A.amount !== '10.0000' && A.address === DEV_RECEIVE.bsc && A.status === 'open', A);
  ok('訂單：30 分鐘到期、訂單號的樣子', A.expiresAt - A.createdAt === ORDER_MS && /^P[0-9A-HJKMNP-TV-Z]{12}$/.test(A.id), A);
  const idem = 'same-idem-123';
  const o1 = await order(pa, { idem }), o2 = await order(pa, { idem });
  ok('訂單：同一個編號送兩次只開一張', o1.data.order.id === o2.data.order.id && o2.data.repeat === true, [o1.data, o2.data]);
  const o3 = await order(pa, {});
  r = await order(pa, {});
  ok('訂單：同時最多 3 張沒付的（第 4 張 429）', o3.status === 200 && r.status === 429 && r.data.code === 'open', [o3.status, r.data]);
  await pcall(pa, 'POST', `/api/orders/${o1.data.order.id}/cancel`, {});
  await pcall(pa, 'POST', `/api/orders/${o3.data.order.id}/cancel`, {});

  const pb = await login(bob);
  r = await pcall(pb, 'GET', '/api/orders/' + A.id);
  ok('訂單：別人的訂單看不到（404）', r.status === 404, r.status);
  r = await pcall(pb, 'POST', `/api/orders/${A.id}/cancel`, {});
  ok('訂單：別人的訂單取消不了（404）', r.status === 404, r.status);
  r = await pcall(pb, 'GET', '/api/orders');
  ok('訂單：清單只有自己的', r.data.items.length === 0, r.data.items.length);

  // 尾數不重複：同一條鏈、同一種幣、同一個價格開 200 張
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const { order: o } = await point.store.createOrder({ memberId: 'm' + String(i).padStart(10, '0'), pack: { id: 'p1000', points: 1000, bonus: 0, price: 10 }, chain: 'eth', token: 'USDC', address: DEV_RECEIVE.eth, idem: 'bulk-' + i });
    seen.add(o.amount4);
  }
  ok('訂單：同一個價格開 200 張，金額全部不一樣', seen.size === 200, seen.size);
  await point.store.run("UPDATE orders SET status = 'cancelled' WHERE idem LIKE 'bulk-%'");

  /* ---------- 對帳 ---------- */
  pay(A, { contract: '0x1111111111111111111111111111111111111111', confirmations: 99 });
  pay(A, { to: '0x2222222222222222222222222222222222222222', confirmations: 99 });
  await sweep();
  ok('對帳：假幣（合約不對）、轉給別的地址：不理、不記', (await pcall(pa, 'GET', '/api/orders/' + A.id)).data.order.status === 'open' && (await point.store.all('SELECT * FROM transfers')).length === 0);
  pay(A, { amount4: 100000, confirmations: 99 });
  await sweep();
  let t = await point.store.one('SELECT * FROM transfers ORDER BY seen_at DESC, rowid DESC');
  ok('對帳：金額不對（10.0000）：記成配不上（amount），訂單照樣等', t.state === 'unmatched' && t.reason === 'amount' && (await pcall(pa, 'GET', '/api/orders/' + A.id)).data.order.status === 'open', t);
  pay(A, { at: A.createdAt - 5000, confirmations: 99 });
  await sweep();
  t = await point.store.one('SELECT * FROM transfers ORDER BY rowid DESC');
  ok('對帳：金額對、但比訂單早：不是這張的錢（before）', t.state === 'unmatched' && t.reason === 'before', t);
  P.t += 60000;
  const txA = pay(A, { at: P.t - 1000, confirmations: 0 });
  await sweep();
  r = await pcall(pa, 'GET', '/api/orders/' + A.id);
  ok('對帳：金額對、0 次確認：看到轉帳、等確認（seen），還沒入點', r.data.order.status === 'seen' && r.data.order.tx === txA && r.data.order.confirmations === 0 && (await ledgerOf(amy)).balance === 0, r.data);
  fake.confirm('bsc', txA, 14, false);
  await sweep();
  ok('對帳：14 次確認還不夠（BNB Chain 要 15）', (await pcall(pa, 'GET', '/api/orders/' + A.id)).data.order.status === 'seen');
  fake.confirm('bsc', txA, 15, false);
  await Promise.all([sweep(), sweep(), watcher.sweep()]);
  r = await pcall(pa, 'GET', '/api/orders/' + A.id);
  let w = await ledgerOf(amy);
  ok('對帳：15 次確認 → 入點（三輪對帳同時跑也只入一次）', r.data.order.status === 'credited' && w.balance === 1000 && w.ledger.items.length === 1, [r.data.order.status, w.balance, w.ledger.items.length]);
  ok('入點：查訂單時順便帶新的餘額', r.data.balance === 1000, r.data.balance);
  const led = w.ledger.items[0];
  ok('入點：club 帳本的一筆是「儲值」、經手人 point、對應訂單號', led.kind === 'topup' && led.delta === 1000 && led.balance === 1000 && led.actor === 'point' && led.ref === A.id && led.note.includes(A.id), led);
  fake.confirm('bsc', txA, 99, false);
  pay(A, { tx: txA, confirmations: 99 });   // 同一筆交易又被讀到一次
  await sweep();
  ok('對帳：同一筆轉帳再讀到幾次都不會再入', (await ledgerOf(amy)).balance === 1000);
  pay(A, { at: P.t, confirmations: 99 });
  await sweep();
  t = await point.store.one('SELECT * FROM transfers ORDER BY rowid DESC');
  ok('對帳：同一張訂單付了第二次：記成配不上（again），不再入點', t.state === 'unmatched' && t.reason === 'again' && (await ledgerOf(amy)).balance === 1000, t);
  r = await bridge.credit({ orderId: A.id, memberId: amy.id, points: 1000 });
  ok('club：同一張訂單再叫一次入點，回傳第一次的結果', r.repeat === true && (await ledgerOf(amy)).balance === 1000, r);
  let err = null;
  try { await bridge.credit({ orderId: A.id, memberId: amy.id, points: 99999 }); } catch (e) { err = e; }
  ok('club：同一張訂單、不同點數：拒絕（409）', err && err.status === 409 && (await ledgerOf(amy)).balance === 1000, err && err.status);
  err = null;
  try { await bridge.credit({ orderId: 'bad', memberId: amy.id, points: 10 }); } catch (e) { err = e; }
  ok('club：訂單號不對：拒絕（400）', err && err.status === 400, err && err.status);
  err = null;
  try { await bridge.credit({ orderId: 'P0000000000AA', memberId: amy.id, points: -5 }); } catch (e) { err = e; }
  ok('club：負的點數：拒絕（400）', err && err.status === 400 && (await ledgerOf(amy)).balance === 1000, err && err.status);

  // 有加送的點數包；BNB Chain 的 USDC 是 18 位小數
  P.t += 60000;
  const B = (await order(pa, { pack: 'p5000', token: 'USDC' })).data.order;
  ok('訂單：有加送的點數包（5,000 加送 300）', B.total === 5300 && B.bonus === 300 && /^50\./.test(B.amount), B);
  const dustTok = CHAINS.bsc.tokens.USDC;
  fake.add({ chain: 'bsc', tx: 'DUST1234', contract: dustTok.contract, to: B.address, raw: (BigInt(rawOf(Math.round(B.amount * 10000), 18)) + 1n).toString(), at: P.t, confirmations: 99 });
  await sweep();
  ok('對帳：多了比萬分之一還小的零頭：配不上', (await pcall(pa, 'GET', '/api/orders/' + B.id)).data.order.status === 'open');
  pay(B, { confirmations: 99 });
  await sweep();
  ok('對帳：18 位小數的 USDC 對上 → 入 5,300 點', (await pcall(pa, 'GET', '/api/orders/' + B.id)).data.order.status === 'credited' && (await ledgerOf(amy)).balance === 6300);

  // 準時付了，但對帳晚了才看到（訂單已經被標成逾時）：照樣算
  const C = (await order(pa, { chain: 'tron' })).data.order;
  pay(C, { at: P.t + 1000, confirmations: 30 });
  P.t += ORDER_MS + 60000;
  await sweep();
  ok('對帳：在期限內付的，對帳晚了才看到也照樣入點', (await pcall(pa, 'GET', '/api/orders/' + C.id)).data.order.status === 'credited' && (await ledgerOf(amy)).balance === 7300);

  // 逾時才付：不自動入點，交給業主
  const D = (await order(pa, { chain: 'eth', token: 'USDC' })).data.order;
  P.t += ORDER_MS + 1000;
  await sweep();
  ok('對帳：30 分鐘沒付：逾時', (await pcall(pa, 'GET', '/api/orders/' + D.id)).data.order.status === 'expired');
  pay(D, { at: P.t, confirmations: 99 });
  await sweep();
  r = await pcall(pa, 'GET', '/api/orders/' + D.id);
  t = await point.store.one('SELECT * FROM transfers ORDER BY rowid DESC');
  ok('對帳：逾時才付：訂單轉業主處理（manual）、轉帳記成 late，不自動入點', r.data.order.status === 'manual' && t.state === 'late' && (await ledgerOf(amy)).balance === 7300, [r.data.order.status, t.state]);

  // 取消之後才付：一樣交給業主
  const E = (await order(pa, { chain: 'sol' })).data.order;
  await pcall(pa, 'POST', `/api/orders/${E.id}/cancel`, {});
  r = await pcall(pa, 'POST', `/api/orders/${E.id}/cancel`, {});
  ok('訂單：取消過的不能再取消（409）', r.status === 409, r.status);
  P.t += 1000;
  pay(E, { at: P.t, confirmations: 99, final: true });
  await sweep();
  ok('對帳：取消之後才付：交給業主（manual）', (await pcall(pa, 'GET', '/api/orders/' + E.id)).data.order.status === 'manual' && (await ledgerOf(amy)).balance === 7300);

  // Solana：不數確認次數，要等最終確定
  const F = (await order(pa, { chain: 'sol', token: 'USDC' })).data.order;
  const txF = pay(F, { at: P.t + 1000, confirmations: 500, final: false });
  await sweep();
  ok('對帳：Solana 確認數再多、沒有最終確定就不入點', (await pcall(pa, 'GET', '/api/orders/' + F.id)).data.order.status === 'seen');
  fake.confirm('sol', txF, 500, true);
  await sweep();
  r = await pcall(pa, 'GET', '/api/orders/' + F.id);
  ok('對帳：Solana 最終確定 → 入點', r.data.order.status === 'credited' && (await ledgerOf(amy)).balance === 8300, [r.data.order, (await ledgerOf(amy)).balance]);

  /* ---------- 業主在 club 管理端處理（P3） ---------- */
  ok('片庫清單：登入的會員帶著「有開通儲值」（「我的點數」的儲值按鈕）', (await site.catalog(amy)).club?.topup === true, (await site.catalog(amy)).club);
  r = await site.call(site.owner, 'GET', '/api/admin/state');
  ok('管理端那一包：pointAdmin 是 true（「會員制度」多「儲值」分頁）', r.data.pointAdmin === true, r.data.pointAdmin);
  r = await site.call(amy, 'GET', '/api/admin/club/point');
  ok('一般會員打不開管理端的儲值（401）', r.status === 401, r.status);
  r = await site.call(site.owner, 'GET', '/api/admin/club/point');
  const ov = r.data;
  ok('業主看得到要處理的：逾時才付、取消之後才付的訂單', r.status === 200 && ov.manual.map((o) => o.id).sort().join() === [D.id, E.id].sort().join() && ov.manual.every((o) => o.memberId === amy.id), ov.manual && ov.manual.map((o) => [o.id, o.status]));
  ok('業主看得到配不上的轉入（金額不對、早於訂單、付第二次、有零頭），逾時那筆不重複列', ov.stray.length === 4 && ov.stray.map((t) => t.reason).sort().join() === 'again,amount,amount,before' && ov.stray.every((t) => t.state === 'unmatched'), ov.stray.map((t) => t.reason));
  ok('業主看得到點數包、四條鏈的收款地址、最近的訂單', ov.packs.length === 3 && ov.chains.length === 4 && ov.chains[0].address === DEV_RECEIVE.tron && ov.recent.length > 0, [ov.packs.length, ov.chains.length, ov.recent.length]);
  r = await site.call(site.owner, 'POST', `/api/admin/club/point/orders/${D.id}/approve`, { note: '' });
  ok('確認入點：沒寫原因不行', r.status === 400, r.status);
  r = await site.call(site.owner, 'POST', `/api/admin/club/point/orders/${A.id}/approve`, { note: '試試看' });
  ok('確認入點：不是「要處理」的訂單不行（409）', r.status === 409, r.status);
  const before = (await ledgerOf(amy)).balance;
  const both2 = await Promise.all([1, 2].map(() => site.call(site.owner, 'POST', `/api/admin/club/point/orders/${D.id}/approve`, { note: '已在瀏覽器核對交易' })));
  w = await ledgerOf(amy);
  ok('確認入點：兩次同時按，只入一次；訂單變已入點', both2.filter((x) => x.status === 200).length === 1 && both2.some((x) => x.status === 409) && w.balance === before + 1000 && both2.find((x) => x.status === 200).data.order.status === 'credited', [both2.map((x) => x.status), w.balance - before]);
  ok('確認入點：帳本記成「儲值」、經手 point、原因帶著業主寫的', w.ledger.items[0].kind === 'topup' && w.ledger.items[0].ref === D.id, w.ledger.items[0]);
  ok('確認入點：訂單記著是誰處理的、原因', (await point.store.orderById(D.id)).handled_by === 'admin' && (await point.store.orderById(D.id)).note.includes('已在瀏覽器核對交易'));
  r = await site.call(site.owner, 'POST', `/api/admin/club/point/orders/${E.id}/dismiss`, { note: '已退款給對方' });
  ok('結案不入點：訂單變已結案，點數不變', r.status === 200 && r.data.order.status === 'dismissed' && (await ledgerOf(amy)).balance === before + 1000, r.data);
  r = await site.call(site.owner, 'POST', `/api/admin/club/point/orders/${E.id}/approve`, { note: '反悔' });
  ok('結案之後不能再確認入點（409）', r.status === 409, r.status);
  ok('會員看自己的訂單：已結案', (await pcall(pa, 'GET', '/api/orders/' + E.id)).data.order.status === 'dismissed');
  const stray0 = ov.stray[0];
  r = await site.call(site.owner, 'POST', '/api/admin/club/point/transfers/handled', { key: stray0.key, note: '' });
  ok('配不上的轉入：沒寫怎麼處理的不行', r.status === 400, r.status);
  r = await site.call(site.owner, 'POST', '/api/admin/club/point/transfers/handled', { key: stray0.key, note: '已手動入點給小甲' });
  ok('配不上的轉入：標記處理完，從要處理的清單拿掉', r.status === 200 && (await site.call(site.owner, 'GET', '/api/admin/club/point')).data.stray.length === 3, r.data);
  r = await site.call(site.owner, 'POST', '/api/admin/club/point/transfers/handled', { key: stray0.key, note: '再一次' });
  ok('配不上的轉入：處理過的不能再標一次（409）', r.status === 409, r.status);
  r = await site.call(site.owner, 'PUT', '/api/admin/club/point/packs', { packs: [{ id: 'p1', points: 0, bonus: 0, price: 5 }] });
  ok('點數包：點數是 0 不行', r.status === 400, r.status);
  r = await site.call(site.owner, 'PUT', '/api/admin/club/point/packs', { packs: [{ id: 'p800', points: 800, bonus: 50, price: 8 }, { id: 'p2000', points: 2000, bonus: 0, price: 20 }] });
  ok('點數包：業主改了，儲值頁馬上換上', r.status === 200 && (await pcall(pa, 'GET', '/api/state')).data.packs.map((p) => p.id).join() === 'p800,p2000', r.data);
  r = await order(pa, { pack: 'p800' });
  ok('點數包：新開的訂單照新的價格（8 USDT，850 點）', r.data.order && /^8\./.test(r.data.order.amount) && r.data.order.total === 850, r.data);
  r = await order(pa, { pack: 'p1000' });
  ok('點數包：拿掉的點數包不能再開', r.status === 400 && r.data.field === 'pack', r.data);

  /* ---------- 帳號停用、登出、登入過期 ---------- */
  await site.db.prepare("UPDATE members SET status = 'disabled' WHERE id = ?").bind(bob.id).run();
  r = await pcall(pb, 'GET', '/api/state');
  ok('停用的會員：point 不當他是登入的', r.data.me === null && r.data.code === 'inactive', r.data);
  r = await order(pb, { pack: 'p800' });
  ok('停用的會員：不能開訂單（403）', r.status === 403, r.status);
  token = await passFor(amy);
  await pcall(pa, 'POST', '/api/logout', {});
  ok('登出之後：point 的登入作廢', (await pcall(pa, 'GET', '/api/orders')).status === 401 && Object.keys(pa.cookies).length === 0);
  const pa2 = jar();
  await pcall(pa2, 'POST', '/api/session', { token });
  P.t += 12 * 3600 * 1000 + 1000;
  ok('point 的登入 12 小時後過期', (await pcall(pa2, 'GET', '/api/orders')).status === 401);

  /* ---------- 兩個站對外的檔案互不提到對方（業主版-FR-008：網頁上不能有明面的連接，任何人看原始碼都看得到註解） ---------- */
  const { readdirSync, readFileSync } = await import('node:fs');
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
  const ROOT = (await import('node:url')).fileURLToPath(new URL('../..', import.meta.url));
  const text = (f) => (/\.(html|js|css|svg|json|txt)$/.test(f) ? readFileSync(f, 'utf8') : '');
  const pointHits = walk(join(ROOT, 'point/site')).filter((f) => /club|影視|OO影|example\.com|創作者|直播/i.test(text(f)));
  ok('儲值頁對外的檔案不提 club、影視站、網域', pointHits.length === 0, pointHits);
  const clubHits = walk(join(ROOT, 'site')).filter((f) => !f.includes('/vendor/') && /point\.example|point\.config|oo-point/i.test(text(f)));
  ok('club 對外的檔案不提儲值頁的網域或服務名稱', clubHits.length === 0, clubHits);
} catch (e) {
  fail++;
  console.log('✗ 檢查本身出錯：', e.stack || e.message);
} finally {
  await site.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `儲值服務：${fail} 項沒通過（共 ${pass + fail} 項）` : `儲值服務：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
