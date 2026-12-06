// 還原演練測試：備份真的還原得回去（規劃書第 5.8 節）。
// 在系統暫存資料夾開兩個和開發資料庫分開的本機 D1：
//   A：照 migrations 建好、放一些資料（各種關聯都有）→ 用 wrangler d1 export 匯出（和 crm/tools/backup.mjs 同一個指令）
//   B：全新、什麼都沒有 → 用 wrangler d1 execute --file 把備份灌進去（真的出事時就是這樣還原到新的資料庫）
// 再比對 A、B 每張表的筆數，並確認 B 的保護規則（觸發器）還在。也跑一次 backup.mjs --check。
// 跑法（在專案根目錄）：node crm/tests/restore.mjs（約 20～40 秒；不碰開發與正式資料庫，不連網路）
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const crm = join(dirname(fileURLToPath(import.meta.url)), '..');
// CRM_WRANGLER：檢查的檢查在複本裡跑時，指向專案裡的 wrangler
const wrangler = process.env.CRM_WRANGLER || join(crm, '..', 'node_modules', '.bin', 'wrangler');
const work = join(tmpdir(), 'oo-crm-restore');

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) pass++;
  else {
    fail++;
    console.log('✗', name, detail);
  }
};

// 兩個資料夾各放一份設定與 migrations；上次留下的本機資料庫檔一個一個刪掉（不整個資料夾刪）
const files = (dir) =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)])) : [];
const prepare = (name) => {
  const dir = join(work, name);
  for (const f of files(join(dir, '.wrangler'))) unlinkSync(f);
  mkdirSync(join(dir, 'migrations'), { recursive: true });
  mkdirSync(join(dir, 'site'), { recursive: true });
  copyFileSync(join(crm, 'wrangler.toml'), join(dir, 'wrangler.toml'));
  for (const f of readdirSync(join(crm, 'migrations'))) copyFileSync(join(crm, 'migrations', f), join(dir, 'migrations', f));
  return dir;
};
const w = (dir, args) => spawnSync(wrangler, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1' } });
const sqlJson = (dir, command) => {
  const r = w(dir, ['d1', 'execute', 'oo-crm', '--local', '--env', 'dev', '--json', '--command', command]);
  if (r.status === 0) {
    try {
      return { ok: true, rows: JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0]?.results ?? [], err: '' };
    } catch {
      /* 讀不懂就當失敗 */
    }
  }
  // 失敗時錯誤在 stdout 的 JSON 裡（stderr 常常只有代理伺服器的提醒）
  return { ok: false, rows: [], err: `${r.stdout}\n${r.stderr}`.replace(/\s+/g, ' ').slice(-600) };
};

const A = prepare('a');
const B = prepare('b');

// ───── A：建表、放資料 ─────
const mig = w(A, ['d1', 'migrations', 'apply', 'oo-crm', '--local', '--env', 'dev']);
ok('A：migrations 套用成功', mig.status === 0, (mig.stderr || mig.stdout).slice(-400));

const now = 1_796_000_000_000;
// 照程式的寫法：新建帶 tx_req、改狀態每次換新的 tx_req（觸發器會寫狀態歷史）
const seed = `
INSERT INTO users (id, email, display_name, role, created_at, updated_at) VALUES (1, 'a@example.com', '管理員', 'admin', ${now}, ${now}), (2, 'r@example.com', '招募員', 'recruiter', ${now}, ${now});
INSERT INTO import_batches (id, batch_id, content_hash, format_version, collector, collector_version, generated_at, record_count, status, report, uploaded_by, created_at) VALUES (1, 'b-1', 'h', '1.0', 'c', '1', ${now}, 2, 'committed', '{}', 1, ${now});
INSERT INTO creators (id, stage, stage_changed_at, source, display_name, first_batch_ref, tx_req, created_at, updated_at) VALUES (1, 'pending', ${now}, 'x_import', '甲', 1, 't1', ${now}, ${now});
INSERT INTO creators (id, stage, stage_changed_at, source, display_name, tx_req, created_at, updated_at) VALUES (2, 'pending', ${now}, 'manual', '乙', 't2', ${now}, ${now});
UPDATE creators SET stage = 'qualified', owner_id = 2, tx_req = 't3' WHERE id = 1;
UPDATE creators SET stage = 'contacted', tx_req = 't4' WHERE id = 1;
INSERT INTO import_rows (batch_ref, row_no, kind, result, raw, creator_id, committed, created_at) VALUES (1, 1, 'candidate', 'create', '{}', 1, 1, ${now});
INSERT INTO creator_accounts (creator_id, platform, platform_key, handle, handle_lower, handle_hash, created_at, updated_at) VALUES (1, 'x', 'x', 'example_a', 'example_a', 'hh-a', ${now}, ${now});
INSERT INTO contact_channels (id, creator_id, type, value_raw, value_norm, value_hash, first_seen_at, last_seen_at, created_at, updated_at) VALUES (1, 1, 'email', 'a@example.net', 'a@example.net', 'h-a', ${now}, ${now}, ${now}, ${now});
INSERT INTO tags (id, name, color, kind, created_at) VALUES (1, '重點', 'blue', 'user', ${now});
INSERT INTO creator_tags (creator_id, tag_id, added_by, added_at) VALUES (1, 1, 2, ${now});
INSERT INTO outreach_messages (creator_id, channel_id, channel_type, language, sequence_no, subject, body, status, send_method, sent_at, optout_token_hash, created_by, created_at, updated_at) VALUES (1, 1, 'email', 'zh-Hant', 1, 's', 'b', 'sent', 'cloudflare', ${now}, 'oh-1', 2, ${now}, ${now});
INSERT INTO suppressions (identifier_type, identifier_hash, reason, creator_id, created_at) VALUES ('email', 'h-z', 'optout_link', 2, ${now});
INSERT INTO suppressions (identifier_type, identifier_hash, reason, creator_id, minor_lock, created_at) VALUES ('account:x', 'h-m', 'suspected_minor', NULL, 0, ${now});
INSERT INTO notices (kind, creator_id, detail, created_at) VALUES ('optout', 2, '{}', ${now});
INSERT INTO audit_logs (occurred_at, actor_id, action) VALUES (${now}, 1, 'login');
INSERT INTO app_state (key, value, updated_at) VALUES ('backup', '{"at":${now}}', ${now});
`;
const seedFile = join(A, 'seed.sql');
writeFileSync(seedFile, seed);
const sd = w(A, ['d1', 'execute', 'oo-crm', '--local', '--env', 'dev', '--file', seedFile]);
ok('A：放測試資料成功', sd.status === 0, (sd.stderr || sd.stdout).slice(-600));

// ───── 匯出（和 backup.mjs 一樣的指令）─────
const backup = join(A, 'backup.sql');
if (existsSync(backup)) unlinkSync(backup);
const ex = w(A, ['d1', 'export', 'oo-crm', '--local', '--env', 'dev', '--output', backup]);
ok('A：匯出成功', ex.status === 0 && existsSync(backup), (ex.stderr || ex.stdout).slice(-400));

const chk = spawnSync(process.execPath, [join(crm, 'tools/backup.mjs'), '--check', backup], { encoding: 'utf8' });
ok('backup.mjs --check：還原演練通過', chk.status === 0, (chk.stderr || chk.stdout).trim());

// ───── B：全新的資料庫，把備份灌進去 ─────
const rs = w(B, ['d1', 'execute', 'oo-crm', '--local', '--env', 'dev', '--file', backup]);
ok('B：把備份灌進全新的資料庫成功（真的出事時的還原方式）', rs.status === 0, (rs.stderr || rs.stdout).slice(-600));

const TABLES = ['users', 'import_batches', 'import_rows', 'creators', 'creator_accounts', 'contact_channels', 'tags', 'creator_tags',
  'message_templates', 'outreach_messages', 'suppressions', 'notices', 'stage_transitions', 'audit_logs', 'app_state', 'stage_edges', 'd1_migrations'];
const countSql = `SELECT ${TABLES.map((t) => `(SELECT COUNT(*) FROM ${t}) AS ${t}`).join(', ')}`;
const ca = sqlJson(A, countSql);
const cb = sqlJson(B, countSql);
ok('A：數得到筆數', ca.ok, ca.err);
ok('B：數得到筆數', cb.ok, cb.err);
const a = ca.rows[0] ?? {};
const b = cb.rows[0] ?? {};
for (const t of TABLES) ok(`還原後筆數一樣：${t}`, a[t] !== undefined && a[t] === b[t], `（A ${a[t]}、B ${b[t]}）`);
ok('狀態歷史有寫進去（新建 2＋改狀態 2）', a.stage_transitions === 4, `（${a.stage_transitions}）`);
const migCount = readdirSync(join(crm, 'migrations')).filter((f) => f.endsWith('.sql')).length;
ok('migrations 紀錄跟著還原（之後的新 migration 才接得上）', b.d1_migrations === migCount, `（${b.d1_migrations}／${migCount}）`);

// 保護規則還在：直接改資料庫跳路、改稽核都要被擋
const bad1 = sqlJson(B, "UPDATE creators SET stage = 'agreed', agreed_at = 1, tx_req = 'x9' WHERE id = 2");
ok('B：還原後一樣擋「待審直接跳到同意加入」', !bad1.ok && /edge_not_allowed/.test(bad1.err), bad1.err);
const bad2 = sqlJson(B, 'DELETE FROM audit_logs');
ok('B：還原後一樣擋「刪稽核」', !bad2.ok && /append_only/.test(bad2.err), bad2.err);
const bad3 = sqlJson(B, "DELETE FROM suppressions WHERE identifier_hash = 'h-m'");
ok('B：還原後一樣擋「刪掉疑似未成年鎖住的雜湊」', !bad3.ok && /minor_locked/.test(bad3.err), bad3.err);
const lk = sqlJson(B, "SELECT minor_lock FROM suppressions WHERE identifier_hash = 'h-m'");
ok('B：疑似未成年的鎖跟著還原', lk.ok && lk.rows[0]?.minor_lock === 0, JSON.stringify(lk.rows));
const good = sqlJson(B, "UPDATE creators SET stage = 'qualified', owner_id = 2, tx_req = 'x10' WHERE id = 2");
ok('B：還原後照程式的方式改狀態可以', good.ok, good.err);

console.log(`還原演練：${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
