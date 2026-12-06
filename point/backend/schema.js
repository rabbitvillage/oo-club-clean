/*
 * 儲值服務自己的資料庫結構（D1 資料庫 oo-point；這台電腦是 .local/oo-point.sqlite）（業主版-FR-006）
 * ------------------------------------------------------------
 * 只存訂單、看到的轉帳、point 自己的登入、點數包。會員的點數不在這裡：點數只在 club 的帳本，經服務連線入點。
 * 時間一律是毫秒的整數（UTC）。結構只往後加組別，不改舊的。
 */
const MIGRATIONS = [
  // 第 1 組（2026-11-21）
  [
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    // point 自己的登入：hash 是登入小餅乾裡那串隨機值的 SHA-256（拿到資料庫也還原不出小餅乾）
    `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS sessions_exp ON sessions (expires_at)`,
    /*
     * 訂單。status：
     *   open 等待付款、seen 看到轉帳等確認、paid 確認了正在入點、credited 已入點、
     *   expired 逾時沒付、cancelled 會員取消、manual 要業主處理（逾時才付、取消後才付、入點被 club 拒絕）
     * amount4 是要轉的金額（萬分之一為單位，見 amount.js）；address 是建立當下的收款地址（之後換地址也認得舊訂單）
     * transfer 是配上的那一筆轉帳（transfers.key）；一筆轉帳只能配一張訂單（orders_transfer）
     */
    `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, pack_id TEXT NOT NULL, points INTEGER NOT NULL CHECK (points > 0), bonus INTEGER NOT NULL DEFAULT 0 CHECK (bonus >= 0), price INTEGER NOT NULL CHECK (price > 0),
      chain TEXT NOT NULL, token TEXT NOT NULL, address TEXT NOT NULL, amount4 INTEGER NOT NULL, idem TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, transfer TEXT, tx TEXT, seen_at INTEGER, paid_at INTEGER, credited_at INTEGER, ledger_id TEXT, note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS orders_idem ON orders (member_id, idem)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS orders_transfer ON orders (transfer) WHERE transfer IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS orders_match ON orders (chain, token, address, amount4, created_at)`,
    `CREATE INDEX IF NOT EXISTS orders_member ON orders (member_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS orders_status ON orders (status, expires_at)`,
    /*
     * 看到的每一筆轉入（只記官方 USDT、USDC 轉進業主地址的）。key = 鏈:交易雜湊:第幾筆（同一筆交易可能有好幾次轉帳）
     * state：matched 配上訂單、unmatched 配不上（金額不對、重複付款、早於訂單）、late 配上但逾時或取消後才付（訂單轉 manual）
     */
    `CREATE TABLE IF NOT EXISTS transfers (key TEXT PRIMARY KEY, chain TEXT NOT NULL, token TEXT NOT NULL, tx TEXT NOT NULL, from_addr TEXT NOT NULL DEFAULT '', to_addr TEXT NOT NULL, raw TEXT NOT NULL, amount4 INTEGER,
      at INTEGER NOT NULL, confirmations INTEGER NOT NULL DEFAULT 0, final INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', order_id TEXT, seen_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS transfers_state ON transfers (state, seen_at)`,
  ],
  // 第 2 組（2026-11-22，P3）：業主在 club 管理端處理的紀錄。
  // 訂單多一種狀態 dismissed（業主結案、不入點）；handled_by 是哪位業主處理的（會員代號或 admin）。
  // 轉入：handled_at 有值 = 業主看過、處理完了（例如另外手動入點、或退回給對方），handled_note 寫怎麼處理的
  [
    `ALTER TABLE orders ADD COLUMN handled_by TEXT`,
    `ALTER TABLE transfers ADD COLUMN handled_at INTEGER`,
    `ALTER TABLE transfers ADD COLUMN handled_by TEXT`,
    `ALTER TABLE transfers ADD COLUMN handled_note TEXT NOT NULL DEFAULT ''`,
  ],
];

export async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'schema'").first();
  for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
    await db.batch([
      ...MIGRATIONS[v].map((sql) => db.prepare(sql)),
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(v + 1)),
    ]);
  }
}
