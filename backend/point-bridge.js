/*
 * club 和儲值服務 point.example.com 之間的橋（業主版-FR-006）
 * ------------------------------------------------------------
 * 儲值頁是另一個服務（point/，Cloudflare 上叫 oo-point），有自己的資料庫，只管訂單與付款。
 * 它要做三件事時，經 Cloudflare 內部的服務連線呼叫 club（backend/point-entry.js 的 PointBridge），網路上打不到：
 *   redeem(憑證)    換登入：一次性憑證 → 會員代號、暱稱
 *   balance(會員)   查餘額與暱稱
 *   credit(訂單)    入點：同一張訂單只會入一次（帳本的 idem 是 'topup:訂單號'）
 *
 * club 的公開網址只多一個：POST /api/fan/point-pass（要登入）→ 產生一次性憑證，回傳要轉去的 point 網址。
 *   - 憑證是 32 個隨機位元組；資料庫只存它的 SHA-256，拿到資料庫也還原不出憑證
 *   - 60 秒到期、只能用一次（作廢與核對是同一句 UPDATE，兩個請求同時拿同一張憑證也只有一個成功）
 *   - 放在網址的 # 後面（point.example.com/#t=憑證）：不會送到伺服器的記錄、不會出現在來源網址（Referer）
 *
 * 自己的資料表放在自己的結構編號（meta 的 point_schema），不佔 backend/schema.js 的組別：
 * schema.js 是從母版合併過來的，組別編號要留給母版（流量統計 stats_schema 也是這樣做）。
 */
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const PASS_MS = 60 * 1000;                      // 憑證的有效時間
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;            // 32 位元組的 base64url
export const ORDER_ID = /^P[0-9A-HJKMNP-TV-Z]{12}$/;   // 儲值服務的訂單號（point/backend/store.js 的 orderId）
export const MAX_TOPUP = 10000000;                     // 一張訂單最多入幾點（擋掉明顯錯誤的數字）

const MIGRATIONS = [
  // 第 1 組（2026-11-21）：一次性憑證。hash 是憑證的 SHA-256；used_at 有值 = 已經用掉
  [
    `CREATE TABLE IF NOT EXISTS point_passes (hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)`,
    `CREATE INDEX IF NOT EXISTS point_passes_exp ON point_passes (expires_at)`,
  ],
];

async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'point_schema'").first();
  for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
    await db.batch([
      ...MIGRATIONS[v].map((sql) => db.prepare(sql)),
      db.prepare("INSERT INTO meta (key, value) VALUES ('point_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(v + 1)),
    ]);
  }
}

// db：club 的資料庫；store：backend/store.js 的 makeStore（入點走它的 creditTopup）；now：毫秒時間（檢查可以換）
export function makePointBridge({ db, store, now = Date.now }) {
  let ready = null;
  const init = () => (ready ||= migrate(db).catch((e) => { ready = null; throw e; }));

  // 產生一張憑證（club 的 POST /api/fan/point-pass 用）。順便清掉一天前就到期的舊憑證
  async function issue(memberId) {
    await init();
    const token = b64(crypto.getRandomValues(new Uint8Array(32)));
    const t = now();
    await db.batch([
      db.prepare('DELETE FROM point_passes WHERE expires_at < ?').bind(t - 86400000),
      db.prepare('INSERT INTO point_passes (hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha(token), memberId, t, t + PASS_MS),
    ]);
    return token;
  }

  // 換登入：核對並作廢。成功回傳 { memberId, name }；到期、用過、亂填、會員停用都回傳 null（不說是哪一種）
  async function redeem(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    await init();
    const hash = await sha(token), t = now();
    const r = await db.prepare('UPDATE point_passes SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ?').bind(t, hash, t).run();
    if (!(r.meta && r.meta.changes === 1)) return null;
    const row = await db.prepare('SELECT member_id FROM point_passes WHERE hash = ?').bind(hash).first();
    const m = row && (await store.memberById(row.member_id));
    return m && m.status === 'active' ? { memberId: m.id, name: m.name } : null;
  }

  // 查餘額與暱稱。沒有這位會員或已停用：active 是 false
  async function balance(memberId) {
    const m = typeof memberId === 'string' && /^m[0-9a-f]{10}$/.test(memberId) ? await store.memberById(memberId) : null;
    if (!m) return { active: false, balance: 0, name: '' };
    return { active: m.status === 'active', balance: (await store.walletOf(m.id)).balance, name: m.name };
  }

  // 入點：{ orderId, memberId, points, note }。同一張訂單再送一次，回傳第一次的結果（repeat: true）
  async function credit({ orderId, memberId, points, note } = {}) {
    if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) throw Object.assign(new Error('訂單號不對。'), { status: 400 });
    if (!Number.isInteger(points) || points <= 0 || points > MAX_TOPUP) throw Object.assign(new Error('點數不對。'), { status: 400 });
    return store.creditTopup({ memberId: String(memberId || ''), points, orderId, note: String(note || '') });
  }

  return { issue, redeem, balance, credit, init };
}
