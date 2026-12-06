/*
 * 儲值服務的資料存取（業主版-FR-006）：點數包、point 自己的登入、訂單、看到的轉帳
 * ------------------------------------------------------------
 * db 是 Cloudflare D1（正式站）或 backend/sqlite-d1.js（這台電腦）。now 是毫秒時間（檢查可以往後撥）。
 * 跟錢有關的狀態一律用「條件式的 UPDATE，看改到幾列」來換：兩個請求、兩次排程同時處理同一張訂單，只有一個換得成功。
 */
import { migrate } from './schema.js';
import { amount4Of, pickTail, TAIL } from './amount.js';

const enc = new TextEncoder();
export const sha = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export const ORDER_MS = 30 * 60 * 1000;          // 訂單 30 分鐘內有效
export const LOCK_MS = 7 * 86400000;             // 同一個金額 7 天內不再給第二張訂單（逾時才付的錢才認得出是誰的）
export const SESSION_MS = 12 * 3600 * 1000;      // point 的登入 12 小時
export const MAX_OPEN = 3;                       // 一個人同時最多幾張沒付的訂單
export const MAX_PER_HOUR = 10;                  // 一個人一小時最多開幾張訂單
// 規格第 7 節的例子；業主在管理端改。price 是 USDT／USDC（兩種一樣，整數）；fiat 是法幣的價格（業主版-FR-008，沒填的那種貨幣顯示「—」）
export const DEFAULT_PACKS = [
  { id: 'p500', points: 500, bonus: 0, price: 5, fiat: { USD: 4.99, NTD: 150, RMB: 35 } },
  { id: 'p1000', points: 1000, bonus: 0, price: 10, fiat: { USD: 9.99, NTD: 300, RMB: 70 } },
  { id: 'p5000', points: 5000, bonus: 300, price: 50, fiat: { USD: 49.99, NTD: 1490, RMB: 350 } },
];

// 訂單號：P 加 12 個字（數字與大寫字母，去掉容易看錯的 I L O U），和 club 那邊的 ORDER_ID 一致
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const orderId = () => 'P' + [...crypto.getRandomValues(new Uint8Array(12))].map((b) => ALPHA[b & 31]).join('');
export const ORDER_ID = /^P[0-9A-HJKMNP-TV-Z]{12}$/;

// 點數包的樣子：id 英數、點數與加送是整數、price 是整數的 USDT／USDC；
// fiat 的每一種貨幣可以不填（null），填了要是正數，USD、RMB 最多兩位小數、NTD 整數
const FIAT_DECIMALS = { USD: 2, NTD: 0, RMB: 2 };
function cleanFiat(f) {
  const out = {};
  for (const [code, d] of Object.entries(FIAT_DECIMALS)) {
    const v = f && f[code];
    if (v === undefined || v === null || v === '') { out[code] = null; continue; }
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 10000000) return undefined;
    if (Math.round(v * 10 ** d) !== v * 10 ** d && Math.abs(Math.round(v * 10 ** d) - v * 10 ** d) > 1e-6) return undefined;
    out[code] = Math.round(v * 10 ** d) / 10 ** d;
  }
  return out;
}
export function cleanPacks(list) {
  if (!Array.isArray(list) || !list.length || list.length > 12) return null;
  const out = [];
  for (const p of list) {
    if (!p || typeof p.id !== 'string' || !/^[\w-]{1,24}$/.test(p.id)) return null;
    if (![p.points, p.bonus ?? 0, p.price].every(Number.isInteger)) return null;
    if (p.points <= 0 || p.points > 1000000 || (p.bonus ?? 0) < 0 || (p.bonus ?? 0) > 1000000 || p.price <= 0 || p.price > 100000) return null;
    const fiat = cleanFiat(p.fiat);
    if (!fiat) return null;
    out.push({ id: p.id, points: p.points, bonus: p.bonus ?? 0, price: p.price, fiat });
  }
  return new Set(out.map((p) => p.id)).size === out.length ? out : null;
}

export function makePointStore(db, { now = Date.now } = {}) {
  let ready = null;
  const init = () => (ready ||= migrate(db).catch((e) => { ready = null; throw e; }));
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  const one = async (sql, ...a) => { await init(); return q(sql, ...a).first(); };
  const all = async (sql, ...a) => { await init(); return (await q(sql, ...a).all()).results || []; };
  const run = async (sql, ...a) => { await init(); const r = await q(sql, ...a).run(); return (r.meta && r.meta.changes) || 0; };

  /* ---------- 點數包 ---------- */
  async function packs() {
    const r = await one("SELECT value FROM settings WHERE key = 'packs'");
    let saved = null;
    try { saved = r ? cleanPacks(JSON.parse(r.value)) : null; } catch { saved = null; }
    return saved || DEFAULT_PACKS;
  }
  async function setPacks(list) {
    const clean = cleanPacks(list);
    if (!clean) throw fail('點數包的內容不對。');
    await run("INSERT INTO settings (key, value) VALUES ('packs', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(clean));
    return clean;
  }

  /* ---------- point 自己的登入 ---------- */
  async function openSession(memberId, name, token) {
    const t = now();
    await init();
    await db.batch([
      q('DELETE FROM sessions WHERE expires_at < ?', t),
      q('INSERT INTO sessions (hash, member_id, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', await sha(token), memberId, String(name || '').slice(0, 40), t, t + SESSION_MS),
    ]);
    return t + SESSION_MS;
  }
  async function session(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = await one('SELECT member_id, name, expires_at FROM sessions WHERE hash = ?', await sha(token));
    return row && row.expires_at > now() ? { memberId: row.member_id, name: row.name, expiresAt: row.expires_at } : null;
  }
  async function closeSession(token) {
    if (typeof token === 'string' && token) await run('DELETE FROM sessions WHERE hash = ?', await sha(token));
  }

  /* ---------- 訂單 ---------- */
  const orderById = (id) => one('SELECT * FROM orders WHERE id = ?', id);
  async function myOrder(memberId, id) {
    if (!ORDER_ID.test(String(id))) return null;
    const o = await orderById(id);
    return o && o.member_id === memberId ? o : null;   // 別人的訂單一律當作沒有
  }
  const myOrders = (memberId, limit = 20) => all('SELECT * FROM orders WHERE member_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?', memberId, Math.min(Math.max(Number(limit) || 20, 1), 50));
  const transferOf = (key) => (key ? one('SELECT * FROM transfers WHERE key = ?', key) : null);

  /*
   * 開一張訂單。pack、chain、token 已經由 app.js 檢查過是開著的；address 是那條鏈現在的收款地址。
   * 金額的尾數：同一條鏈、同一種幣、同一個地址、同一個價格，7 天內開過的訂單用過的尾數都不再用（LOCK_MS）。
   * 「沒有人用過這個金額」與「寫進去」是同一句 INSERT … WHERE NOT EXISTS，兩個請求同時挑到同一個尾數也只有一個寫得進去，另一個換一個再試
   */
  async function createOrder({ memberId, pack, chain, token, address, idem }) {
    await init();
    const t = now();
    const old = await one('SELECT * FROM orders WHERE member_id = ? AND idem = ?', memberId, idem);
    if (old) return { order: old, repeat: true };
    const counts = await one("SELECT SUM(CASE WHEN status = 'open' AND expires_at > ? THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END) AS hour FROM orders WHERE member_id = ?", t, t - 3600000, memberId);
    if ((counts.open || 0) >= MAX_OPEN) throw fail(`你已經有 ${MAX_OPEN} 張還沒付款的訂單，請先付款或取消其中一張。`, 429, { code: 'open' });
    if ((counts.hour || 0) >= MAX_PER_HOUR) throw fail('這一小時開的訂單太多了，請稍後再試。', 429, { code: 'hour' });
    const low = amount4Of(pack.price, 0), high = amount4Of(pack.price, TAIL - 1);
    for (let tries = 0; tries < 6; tries++) {
      const used = new Set((await all('SELECT amount4 FROM orders WHERE chain = ? AND token = ? AND address = ? AND amount4 BETWEEN ? AND ? AND created_at > ?', chain, token, address, low, high, t - LOCK_MS)).map((r) => r.amount4 - low));
      const tail = pickTail(used);
      if (tail === null) throw fail('這個點數包現在太多人在買，請換一條鏈或稍後再試。', 503, { code: 'busy' });
      const id = orderId(), amount4 = amount4Of(pack.price, tail);
      try {
        const changed = await run(`INSERT INTO orders (id, member_id, pack_id, points, bonus, price, chain, token, address, amount4, idem, status, created_at, expires_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM orders WHERE chain = ? AND token = ? AND address = ? AND amount4 = ? AND created_at > ?)`,
          id, memberId, pack.id, pack.points, pack.bonus, pack.price, chain, token, address, amount4, idem, t, t + ORDER_MS, t, chain, token, address, amount4, t - LOCK_MS);
        if (changed === 1) return { order: await orderById(id), repeat: false };
      } catch (e) {
        if (/orders\.member_id, orders\.idem|orders_idem/.test(e.message)) return { order: await one('SELECT * FROM orders WHERE member_id = ? AND idem = ?', memberId, idem), repeat: true };
        throw e;
      }
    }
    throw fail('暫時開不了訂單，請再試一次。', 503, { code: 'busy' });
  }

  // 會員取消：只有還在等付款的可以取消
  async function cancelOrder(memberId, id) {
    const n = await run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND member_id = ? AND status = 'open'", now(), id, memberId);
    if (!n) throw fail('這張訂單現在不能取消。', 409);
    return orderById(id);
  }

  return { init, now, q, one, all, run, db, packs, setPacks, openSession, session, closeSession, orderById, myOrder, myOrders, transferOf, createOrder, cancelOrder };
}
