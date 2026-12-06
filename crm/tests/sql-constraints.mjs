// 資料庫第三層防線的測試：用 migrations 建一個記憶體裡的 SQLite，直接改資料，確認 CHECK 與觸發器擋得住。
// 跑法（在專案根目錄）：node crm/tests/sql-constraints.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migDir = join(here, '..', 'migrations');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const f of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  db.exec(readFileSync(join(migDir, f), 'utf8'));
}

let pass = 0;
let fail = 0;
const ok = (name, cond) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('✗', name);
  }
};
const works = (name, fn) => {
  try {
    fn();
    pass++;
  } catch (e) {
    fail++;
    console.log('✗', name, '→', e.message);
  }
};
const blocked = (name, fn, why) => {
  try {
    fn();
    fail++;
    console.log('✗ 應該被擋下：', name);
  } catch (e) {
    if (why && !String(e.message).includes(why)) {
      fail++;
      console.log('✗', name, '被擋下的原因不對：', e.message);
    } else pass++;
  }
};
const all = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
const now = 1_796_000_000_000;
let tx = 0;
const nextTx = () => `t-${++tx}`;

// ───── 預設資料 ─────
ok('狀態機有 27 條路', one('SELECT COUNT(*) AS n FROM stage_edges').n === 27);
const tpl = all('SELECT language, kind, channel, subject, is_active FROM message_templates');
ok('預設模板 8 個', tpl.length === 8);
ok('預設模板都沒啟用', tpl.every((t) => t.is_active === 0));
ok('繁簡 × 首訊跟進 × email 通訊軟體 各一個', new Set(tpl.map((t) => `${t.language}/${t.kind}/${t.channel}`)).size === 8);
ok('email 模板都有主旨', tpl.filter((t) => t.channel === 'email').every((t) => t.subject));

// ───── 帳號 ─────
run("INSERT INTO users (id, email, display_name, role, created_at, updated_at) VALUES (1, 'a@x.test', 'A', 'admin', ?, ?)", now, now);
run("INSERT INTO users (id, email, display_name, role, created_at, updated_at) VALUES (2, 'b@x.test', 'B', 'admin', ?, ?)", now, now);
run("INSERT INTO users (id, email, display_name, role, created_at, updated_at) VALUES (3, 'r@x.test', 'R', 'recruiter', ?, ?)", now, now);
blocked('開了兩步驟卻沒有密鑰', () => run('UPDATE users SET totp_enabled = 1 WHERE id = 3'), 'CHECK');
blocked('email 大小寫不同也算重複', () => run("INSERT INTO users (email, display_name, role, created_at, updated_at) VALUES ('A@X.test', 'A2', 'admin', ?, ?)", now, now), 'UNIQUE');

// ───── 新建的人 ─────
const insertCreator = (stage, txReq) =>
  run(
    "INSERT INTO creators (stage, stage_changed_at, source, tx_req, created_at, updated_at) VALUES (?, ?, 'manual', ?, ?, ?)",
    stage,
    now,
    txReq,
    now,
    now,
  );
blocked('新建的人沒帶 tx_req', () => insertCreator('pending', null), 'crm:insert_must_be_pending');
blocked('新建的人不是待審', () => insertCreator('qualified', nextTx()), 'crm:insert_must_be_pending');
works('新建待審的人', () => insertCreator('pending', nextTx()));
const cid = one('SELECT MAX(id) AS id FROM creators').id;
const hist = () => all('SELECT from_stage, to_stage FROM stage_transitions WHERE creator_id = ? ORDER BY id', cid);
ok('新建時自動寫一筆狀態歷史', hist().length === 1 && hist()[0].from_stage === null && hist()[0].to_stage === 'pending');

// ───── 狀態只能走合法的路 ─────
const move = (to, extra = '', txReq = nextTx()) =>
  run(`UPDATE creators SET stage = ?, stage_changed_at = ?, tx_req = ?${extra} WHERE id = ?`, to, now, txReq, cid);
blocked('待審直接跳到已聯絡', () => move('contacted'), 'crm:edge_not_allowed');
const curTx = one('SELECT tx_req FROM creators WHERE id = ?', cid).tx_req;
blocked('沿用上一次的 tx_req（直接改資料庫）', () => move('qualified', ', owner_id = 3', curTx), 'crm:edge_not_allowed');
blocked('沒帶 tx_req 改狀態', () => run("UPDATE creators SET stage = 'qualified', owner_id = 3, tx_req = NULL WHERE id = ?", cid), 'crm:edge_not_allowed');
blocked('合格卻沒有負責人', () => move('qualified'), 'CHECK');
works('待審 → 合格（有負責人）', () => move('qualified', ', owner_id = 3'));
blocked('疑似未成年卻不在已排除', () => run('UPDATE creators SET suspected_minor = 1 WHERE id = ?', cid), 'CHECK');
works('合格 → 已聯絡', () => move('contacted'));
blocked('婉拒卻沒有原因', () => move('declined'), 'CHECK');
works('已聯絡 → 婉拒（有原因）', () => move('declined', ", decline_reason = 'not_interested'"));
blocked('不再聯絡卻沒有標 is_dnc', () => move('do_not_contact'), 'CHECK');
works('婉拒 → 不再聯絡', () => move('do_not_contact', ', is_dnc = 1'));
works('不再聯絡 → 待審（解除）', () => move('pending', ', is_dnc = 0'));
works('待審 → 已排除（疑似未成年）', () => move('excluded', ", exclude_reason = 'suspected_minor', suspected_minor = 1"));
blocked('疑似未成年的排除原因不是 suspected_minor', () => run("UPDATE creators SET exclude_reason = 'other' WHERE id = ?", cid), 'CHECK');
blocked('已排除直接跳到合格', () => move('qualified'), 'crm:edge_not_allowed');
blocked('疑似未成年離開已排除（沒清標記）', () => move('pending'), 'CHECK');
works('已排除 → 待審（誤標，清掉標記）', () => move('pending', ', suspected_minor = 0, exclude_reason = NULL'));
ok(
  '每一步都留下狀態歷史',
  JSON.stringify(hist().map((h) => h.to_stage)) ===
    JSON.stringify(['pending', 'qualified', 'contacted', 'declined', 'do_not_contact', 'pending', 'excluded', 'pending']),
);
works('改不是狀態的欄位不用 tx_req', () => run("UPDATE creators SET notes = 'x' WHERE id = ?", cid));

// 同意加入一定要有時間
insertCreator('pending', nextTx());
const c2 = one('SELECT MAX(id) AS id FROM creators').id;
const move2 = (to, extra = '') => run(`UPDATE creators SET stage = ?, tx_req = ?${extra} WHERE id = ?`, to, nextTx(), c2);
move2('qualified', ', owner_id = 3');
move2('contacted');
move2('replied');
move2('negotiating');
blocked('同意加入卻沒有時間', () => move2('agreed'), 'CHECK');
works('洽談中 → 同意加入（有時間）', () => move2('agreed', `, agreed_at = ${now}`));

// ───── 狀態歷史與稽核只增不改 ─────
const tid = one('SELECT MAX(id) AS id FROM stage_transitions').id;
blocked('改狀態歷史', () => run("UPDATE stage_transitions SET to_stage = 'pending' WHERE id = ?", tid), 'crm:append_only');
blocked('刪狀態歷史', () => run('DELETE FROM stage_transitions WHERE id = ?', tid), 'crm:append_only');
works('依本人要求刪除：清空狀態歷史的說明', () => run('UPDATE stage_transitions SET note = NULL WHERE id = ?', tid));
run("INSERT INTO audit_logs (occurred_at, actor_id, action, reason) VALUES (?, 1, 'login', 'x')", now);
const aid = one('SELECT MAX(id) AS id FROM audit_logs').id;
blocked('改稽核', () => run("UPDATE audit_logs SET action = 'other' WHERE id = ?", aid), 'crm:append_only');
blocked('刪稽核', () => run('DELETE FROM audit_logs WHERE id = ?', aid), 'crm:append_only');
works('依本人要求刪除：清空稽核的理由', () => run('UPDATE audit_logs SET reason = NULL WHERE id = ?', aid));

// ───── 模板 ─────
const tplIns = (subject, body, channel = 'email') =>
  run(
    "INSERT INTO message_templates (name, language, kind, channel, subject, body, created_at, updated_at) VALUES ('t', 'zh-Hant', 'first', ?, ?, ?, ?, ?)",
    channel,
    subject,
    body,
    now,
    now,
  );
blocked('模板沒有退訂連結', () => tplIns('s', '{寄件者資訊}'), 'CHECK');
blocked('模板沒有寄件者資訊', () => tplIns('s', '{退訂連結}'), 'CHECK');
blocked('email 模板沒有主旨', () => tplIns(null, '{寄件者資訊}{退訂連結}'), 'CHECK');
works('通訊軟體模板可以沒有主旨（簡體寫法）', () => tplIns(null, '{发件人信息}{退订链接}', 'messaging'));

// ───── 解除不再聯絡要另一位管理員 ─────
const lift = (single, by, decided) =>
  run(
    "INSERT INTO dnc_lift_requests (key, reason, evidence, status, single_admin, requested_by, decided_by, created_at) VALUES ('c:1', 'r', 'e', 'lifted', ?, ?, ?, ?)",
    single,
    by,
    decided,
    now,
  );
blocked('同一位管理員自己申請自己解除', () => lift(0, 1, 1), 'CHECK');
blocked('沒有人確認就解除', () => lift(0, 1, null), 'CHECK');
works('另一位管理員確認後解除', () => lift(0, 1, 2));
works('設定關掉第二人確認時可以自己解除', () => lift(1, 1, 1));

// ───── 匯入與外聯 ─────
run(
  "INSERT INTO import_batches (id, batch_id, content_hash, format_version, collector, collector_version, generated_at, record_count, status, report, uploaded_by, created_at) VALUES (1, 'b1', 'h', '1.0', 'c', '1', ?, 1, 'previewed', '{}', 1, ?)",
  now,
  now,
);
const rowIns = (no, kind, result, raw) =>
  run('INSERT INTO import_rows (batch_ref, row_no, kind, result, raw, created_at) VALUES (1, ?, ?, ?, ?, ?)', no, kind, result, raw, now);
blocked('命中不再聯絡的那一筆還存原文', () => rowIns(1, 'candidate', 'excluded', '{}'), 'CHECK');
blocked('疑似未成年的那一筆存原文', () => rowIns(2, 'suspected_minor', 'skipped', '{}'), 'CHECK');
works('一般候選人存原文', () => rowIns(3, 'candidate', 'create', '{}'));
const outIns = (status, sentAt, method) =>
  run(
    "INSERT INTO outreach_messages (creator_id, channel_type, language, sequence_no, body, status, send_method, sent_at, optout_token_hash, created_by, created_at, updated_at) VALUES (?, 'email', 'zh-Hant', 1, 'b', ?, ?, ?, ?, 1, ?, ?)",
    c2,
    status,
    method,
    sentAt,
    `h-${Math.random()}`,
    now,
    now,
  );
blocked('已寄出卻沒有寄出時間', () => outIns('sent', null, 'cloudflare'), 'CHECK');
blocked('已寄出卻沒有寄送方式', () => outIns('sent', now, null), 'CHECK');
works('已寄出（有時間與方式）', () => outIns('sent', now, 'manual'));
blocked('不再聯絡名單的原因不在代碼表', () => run("INSERT INTO suppressions (identifier_type, identifier_hash, reason, created_at) VALUES ('email', 'x', 'whatever', ?)", now), 'CHECK');

// ───── 疑似未成年的雜湊鎖（migration 0003）─────
// 漏洞的情境：先退訂（名單上的原因是 optout_link），之後才被標疑似未成年。
// 雜湊要跟著鎖住，一般的解除刪不掉；只有管理員確認誤標（這個人已經不是疑似未成年）才解得開。
insertCreator('pending', nextTx());
const mM = one('SELECT MAX(id) AS id FROM creators').id;
insertCreator('pending', nextTx());
const mB = one('SELECT MAX(id) AS id FROM creators').id;
const supIns = (hash, reason, creator, lock) =>
  run(
    "INSERT INTO suppressions (identifier_type, identifier_hash, reason, creator_id, minor_lock, created_at) VALUES ('account:x', ?, ?, ?, ?, ?)",
    hash,
    reason,
    creator,
    lock,
    now,
  );
const lockOf = (hash) => one('SELECT minor_lock AS l FROM suppressions WHERE identifier_hash = ?', hash)?.l;
works('先退訂（還沒標疑似未成年）', () => supIns('m-opt', 'optout_link', mM, null));
works('一般的不再聯絡可以刪（解除）', () => {
  supIns('m-tmp', 'manual', mM, null);
  run("DELETE FROM suppressions WHERE identifier_hash = 'm-tmp'");
});
run("UPDATE creators SET stage = 'excluded', tx_req = ?, exclude_reason = 'suspected_minor', suspected_minor = 1 WHERE id = ?", nextTx(), mM);
blocked('原因是疑似未成年卻沒有鎖', () => supIns('m-min', 'suspected_minor', mM, null), 'crm:minor_lock_required');
works('原因是疑似未成年、鎖在本人身上', () => supIns('m-min', 'suspected_minor', mM, mM));
works('標記時把他名下退訂的那筆也鎖住', () => run("UPDATE suppressions SET minor_lock = ? WHERE identifier_hash = 'm-opt'", mM));
blocked('一般解除刪掉被鎖住的退訂雜湊', () => run("DELETE FROM suppressions WHERE identifier_hash = 'm-opt'"), 'crm:minor_locked');
blocked('刪掉原因是疑似未成年的那筆', () => run("DELETE FROM suppressions WHERE identifier_hash = 'm-min'"), 'crm:minor_locked');
blocked('還是疑似未成年時解鎖', () => run("UPDATE suppressions SET minor_lock = NULL WHERE identifier_hash = 'm-opt'"), 'crm:minor_locked');
blocked('把鎖改到別人身上', () => run("UPDATE suppressions SET minor_lock = ? WHERE identifier_hash = 'm-opt'", mB), 'crm:minor_locked');
works('改被鎖住那筆的備註不受影響', () => run("UPDATE suppressions SET note = NULL WHERE identifier_hash = 'm-opt'"));
works('別人名下的雜湊也被他鎖住', () => supIns('b-opt', 'refused', mB, mM));
works('同一筆被第二個人鎖 → 升成永久鎖', () => run("UPDATE suppressions SET minor_lock = 0 WHERE identifier_hash = 'b-opt'"));
blocked('永久鎖不能解開', () => run("UPDATE suppressions SET minor_lock = NULL WHERE identifier_hash = 'b-opt'"), 'crm:minor_locked');
blocked('永久鎖不能改回某個人', () => run("UPDATE suppressions SET minor_lock = ? WHERE identifier_hash = 'b-opt'", mM), 'crm:minor_locked');
blocked('永久鎖不能刪', () => run("DELETE FROM suppressions WHERE identifier_hash = 'b-opt'"), 'crm:minor_locked');
blocked('鎖不能是負數', () => supIns('neg', 'manual', null, -1), 'CHECK');
// 管理員確認誤標：先清掉標記，再解開他鎖住的（程式在同一個交易裡照這個順序做）
run("UPDATE creators SET stage = 'pending', tx_req = ?, suspected_minor = 0, exclude_reason = NULL WHERE id = ?", nextTx(), mM);
works('確認誤標後解開他鎖住的', () => run('UPDATE suppressions SET minor_lock = NULL WHERE minor_lock = ?', mM));
works('確認誤標後刪掉原因是疑似未成年的那筆', () =>
  run("DELETE FROM suppressions WHERE creator_id = ? AND reason = 'suspected_minor' AND minor_lock IS NULL", mM),
);
ok('退訂那筆還在，變回一般的不再聯絡', lockOf('m-opt') === null && one("SELECT reason FROM suppressions WHERE identifier_hash = 'm-opt'")?.reason === 'optout_link');
ok('永久鎖不受誤標影響', lockOf('b-opt') === 0);
works('解開之後可以照一般流程解除', () => run("DELETE FROM suppressions WHERE identifier_hash = 'm-opt'"));

// ───── migration 0003 幫既有資料補鎖 ─────
{
  const old = new DatabaseSync(':memory:');
  old.exec('PRAGMA foreign_keys = ON');
  const migs = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const m3 = migs.find((f) => f.startsWith('0003'));
  for (const f of migs.filter((f) => f < '0003')) old.exec(readFileSync(join(migDir, f), 'utf8'));
  const q = (sql, ...p) => old.prepare(sql).run(...p);
  q("INSERT INTO users (id, email, display_name, role, created_at, updated_at) VALUES (1, 'a@x.test', 'A', 'admin', ?, ?)", now, now);
  // 1 號：先退訂、後被標疑似未成年（漏洞的情境）；2 號：一般退訂的人
  q("INSERT INTO creators (id, stage, stage_changed_at, source, tx_req, created_at, updated_at) VALUES (1, 'pending', ?, 'manual', 'o-1', ?, ?)", now, now, now);
  q("UPDATE creators SET stage = 'excluded', tx_req = 'o-2', exclude_reason = 'suspected_minor', suspected_minor = 1 WHERE id = 1");
  q("INSERT INTO creators (id, stage, stage_changed_at, source, tx_req, created_at, updated_at) VALUES (2, 'pending', ?, 'manual', 'o-3', ?, ?)", now, now, now);
  const sup = (hash, reason, creator) =>
    q("INSERT INTO suppressions (identifier_type, identifier_hash, reason, creator_id, created_at) VALUES ('account:x', ?, ?, ?, ?)", hash, reason, creator, now);
  sup('x-min', 'suspected_minor', 1);
  sup('x-opt', 'optout_link', 1);
  sup('y-opt', 'optout_link', 2);
  sup('orph-min', 'suspected_minor', null);
  sup('orph-man', 'manual', null);
  // 匯入時蒐集程式標疑似未成年的帳號，剛好早就因為別的原因在名單上
  q(
    "INSERT INTO import_batches (id, batch_id, content_hash, format_version, collector, collector_version, generated_at, record_count, status, report, uploaded_by, created_at) VALUES (1, 'b1', 'h', '1.0', 'c', '1', ?, 1, 'committed', '{}', 1, ?)",
    now,
    now,
  );
  q(
    "INSERT INTO import_rows (batch_ref, row_no, kind, result, minor_hashes, committed, created_at) VALUES (1, 1, 'suspected_minor', 'skipped', ?, 1, ?)",
    JSON.stringify([['account:x', 'orph-man']]),
    now,
  );
  works('migration 0003 套在有資料的資料庫上', () => old.exec(readFileSync(join(migDir, m3), 'utf8')));
  const lk = (h) => old.prepare('SELECT minor_lock AS l FROM suppressions WHERE identifier_hash = ?').get(h)?.l;
  ok('補鎖：原因是疑似未成年的鎖在本人身上', lk('x-min') === 1);
  ok('補鎖：疑似未成年的人名下退訂的那筆也鎖住', lk('x-opt') === 1);
  ok('補鎖：一般的人不鎖', lk('y-opt') === null);
  ok('補鎖：沒有名下的人的疑似未成年（匯入寫的）永久鎖', lk('orph-min') === 0);
  ok('補鎖：匯入時標過的帳號撞到別的原因 → 永久鎖', lk('orph-man') === 0);
  old.close();
}

console.log(`資料庫規則：${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
