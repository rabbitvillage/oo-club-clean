// 會員制度的檢查共用的工具（業主版-FR-002）：暫時的資料庫、模擬的 R2、可以往後撥的時鐘、每個人一份登入狀態。
// 不連網路、不需要鑰匙圈。時鐘只給會員制度用（cfg.clock）：往後撥 30 天不會讓登入狀態過期。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.js';
import { openD1 } from '../../backend/sqlite-d1.js';
import { hashPassword } from '../../backend/auth.js';
import { openBucket } from '../../tools/r2-local.mjs';
import { DAY } from '../../backend/club-rules.js';

export const ADMIN_PASSWORD = '管理密碼';
let seq = 0;
// 每一筆購買、入點的編號（畫面每次按下去產生一個新的）
export const idem = (tag = 'x') => `${tag}-${process.pid}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;

/*
 * 資料庫每一句都晚一點點才回應（latency：最多幾毫秒）。本機的資料庫是馬上回應的，同時送出的幾筆在同一個程序裡其實不會交錯；
 * 正式站的 D1 隔著網路，讀與寫之間別的請求插得進來。tests/club-race.mjs 用它，讓「讀完之後被別人改過」真的發生
 */
function slow(db, latency) {
  const wait = () => new Promise((r) => setTimeout(r, Math.random() * latency));
  const wrap = (st) => ({
    bind: (...a) => wrap(st.bind(...a)),
    all: async () => { await wait(); return st.all(); },
    first: async (c) => { await wait(); return st.first(c); },
    run: async () => { await wait(); return st.run(); },
    now: () => st.now(),
  });
  return { prepare: (sql) => wrap(db.prepare(sql)), batch: async (list) => { await wait(); return db.batch(list); } };
}

// pointOrigin：儲值服務的網址（業主版-FR-006）；給了才有「去儲值」的入口
// pointAdmin：儲值服務給業主用的入口（P3，point/backend/admin.js）
export async function makeSite({ start = Date.UTC(2026, 11, 1), latency = 0, pointOrigin = '', pointAdmin = null } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'oo-club-'));
  const local = await openBucket(join(tmp, 'bucket'));
  const time = { now: start };
  const raw = openD1(join(tmp, 'test.sqlite'));
  const db = latency ? slow(raw, latency) : raw;
  const app = createApp({ db, media: local.bucket, adminHash: await hashPassword(ADMIN_PASSWORD, 1000), passwordRounds: 1000, clock: () => time.now, pointOrigin, pointAdmin });
  const jar = (name) => ({ name, cookies: {} });
  // body：物件 = JSON；Uint8Array = 檔案內容。extra：多帶的標頭
  const call = async (who, method, path, body, extra = {}) => {
    const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const raw = body instanceof Uint8Array;
    const bare = method === 'GET' || method === 'HEAD';
    const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
    const r = await app(new Request('https://site.example' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
    for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
    const bytes = new Uint8Array(await r.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
    return { status: r.status, headers: r.headers, bytes, text, data };
  };
  const catalog = async (who) => JSON.parse((await call(who, 'GET', '/api/catalog.js')).text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, ''));
  const owner = jar('業主');
  await call(owner, 'POST', '/api/admin/login', { password: ADMIN_PASSWORD });
  // 用管理端把檔案傳進模擬的 R2；sync 之後全部上架，回傳 R2 的影片（照第幾集排）
  const upload = async (name, text) => {
    const r = await call(owner, 'PUT', '/api/admin/r2/file', new TextEncoder().encode(text), { 'x-oo-name': encodeURIComponent(name) });
    if (r.status !== 200) throw new Error(`測試檔案傳不上去：${name} → ${r.status}`);
  };
  const publishAll = async () => {
    const s = (await call(owner, 'POST', '/api/admin/r2/sync', {})).data;
    const vids = s.videos.filter((v) => v.source === 'r2').sort((a, b) => (a.episode || 0) - (b.episode || 0));
    for (const v of vids) if (v.status !== 'published') await call(owner, 'PATCH', '/api/admin/videos/' + v.id, { status: 'published' });
    return vids;
  };
  // 註冊一位會員（直接是登入狀態）。回傳他的餅乾罐，多帶 id
  const member = async (name, email) => {
    const who = jar(name);
    const r = await call(who, 'POST', '/api/auth/register', { email, name, password: 'password123' });
    if (r.status !== 200) throw new Error(`註冊不了：${email} → ${r.status} ${r.text}`);
    who.id = r.data.me.id;
    return who;
  };
  /*
   * 付款（業主版-FR-017）：點數制作廢之後，買東西是開訂單、業主確認收款才生效。
   * enablePay：業主打開一種收款方式（USDT（TRON），有辨識尾數），回傳它的代號。檢查只需要一種開著的方式
   * purchase：替某位會員把一筆購買走完（開單 → 我已付款 → 業主確認收款），回傳 { order 開好的那張, confirm 確認的回應 }。
   *   body 和 POST /api/fan/orders 一樣（kind、plan、term、video、creator、amount…）；沒給 method、idem 就自己補。
   *   開單失敗時回傳 { order: null, made 那一次的回應 }，讓檢查自己判斷
   */
  const TRON = 'T' + 'A'.repeat(33);
  const enablePay = async () => {
    const r = await call(owner, 'PUT', '/api/admin/club/pay', { pay: { crypto: { on: true, chains: { 'usdt-trc20': { on: true, address: TRON } } } } });
    if (r.status !== 200) throw new Error(`收款方式打不開：${r.status} ${r.text}`);
    return 'usdt-trc20';
  };
  const purchase = async (who, body) => {
    const made = await call(who, 'POST', '/api/fan/orders', { method: 'usdt-trc20', idem: idem('order'), ...body });
    if (made.status !== 200) return { order: null, made };
    const order = made.data.order;
    if (order.status === 'paid') return { order, confirm: made };   // 不用付錢的（例如升級剛好不用補）：開單就生效了
    await call(who, 'POST', `/api/fan/orders/${order.id}/paid`, { ref: 'tx-' + order.id });
    const confirm = await call(owner, 'POST', `/api/admin/club/orders/${order.id}/confirm`, {});
    return { order, confirm };
  };
  return { app, db, call, catalog, owner, jar, upload, publishAll, member, enablePay, purchase, time, day: (n) => start + n * DAY, close: async () => { await local.close(); rmSync(tmp, { recursive: true, force: true }); } };
}
