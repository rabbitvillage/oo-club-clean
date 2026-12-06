// 每週帶走一份正式資料庫（規劃書第 5.8 節；選 B 之後提前到 P1：帳號如果被停，時光回溯也拿不到）。
// 用法（在專案根目錄）：
//   node crm/tools/backup.mjs --to <資料夾>        把正式的 oo-crm 匯出成一個 .sql 檔放進這個資料夾，
//                                                  先做還原演練確認檔案能用，再記下備份時間（首頁「距離上次備份」）
//   node crm/tools/backup.mjs --check <檔案.sql>   還原演練：把備份載進記憶體裡的資料庫，數每張表的筆數，
//                                                  確認狀態機與保護規則都在。不碰任何正式資料
//   加 --local：改對本機開發的資料庫做（測這支工具用）
//
// 注意：
// - 備份檔裡有名單與聯絡方式（個資），只放在你自己控制的地方；檔案權限設成只有你能讀。
// - 不再聯絡名單存的是雜湊，算雜湊的鑰匙在鑰匙圈（oo-crm-hash-salt）。鑰匙不見的話，還原回來的名單比對不到人，
//   所以鑰匙要另外備份一份（見 Docs/custom-queries/業主版-招募CRM.md）。
// - 匯出時資料庫會短暫暫停回應（幾秒），挑沒人在用的時候跑。
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const crm = join(dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = join(crm, '..', 'node_modules', '.bin', 'wrangler');
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const local = argv.includes('--local');
const where = local ? ['--local', '--env', 'dev'] : ['--remote'];

const die = (msg) => {
  console.error(msg);
  process.exit(1);
};

/** 還原演練：成功回傳每張表的筆數，失敗丟出原因 */
function check(file) {
  const sql = readFileSync(file, 'utf8');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('BEGIN');
  db.exec(sql);
  db.exec('COMMIT');
  const one = (q) => db.prepare(q).get();
  const all = (q) => db.prepare(q).all();
  if (one('PRAGMA integrity_check').integrity_check !== 'ok') throw new Error('資料庫結構檢查沒過（integrity_check）');
  const fk = all('PRAGMA foreign_key_check');
  if (fk.length) throw new Error(`有 ${fk.length} 筆關聯對不上（foreign_key_check），例如 ${JSON.stringify(fk[0])}`);
  const edges = one('SELECT COUNT(*) AS n FROM stage_edges').n;
  if (edges !== 27) throw new Error(`狀態機應該是 27 條路，備份裡是 ${edges} 條`);
  // 保護規則（觸發器）要和 migrations 裡寫的一樣多
  const want = readdirSync(join(crm, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .flatMap((f) => [...readFileSync(join(crm, 'migrations', f), 'utf8').matchAll(/CREATE TRIGGER (\w+)/g)].map((m) => m[1]));
  const have = new Set(all("SELECT name FROM sqlite_master WHERE type = 'trigger'").map((r) => r.name));
  const missing = want.filter((t) => !have.has(t));
  if (missing.length) throw new Error(`備份裡少了保護規則：${missing.join('、')}`);
  const applied = all('SELECT name FROM d1_migrations ORDER BY id').map((r) => r.name);
  const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
  const counts = Object.fromEntries(tables.map(({ name }) => [name, one(`SELECT COUNT(*) AS n FROM "${name}"`).n]));
  return { counts, applied };
}

function report(file, { counts, applied }) {
  console.log(`還原演練通過：${basename(file)}（${(statSync(file).size / 1024).toFixed(0)} KB）`);
  console.log(`  已套用的資料庫版本：${applied.join('、') || '（沒有）'}`);
  const show = ['creators', 'contact_channels', 'outreach_messages', 'replies', 'suppressions', 'stage_transitions', 'audit_logs', 'users'];
  console.log('  ' + show.filter((t) => t in counts).map((t) => `${t} ${counts[t]} 筆`).join('、'));
}

const checkFile = opt('--check');
if (checkFile) {
  try {
    report(checkFile, check(checkFile));
  } catch (e) {
    die(`還原演練沒過：${e.message}`);
  }
  process.exit(0);
}

const to = opt('--to');
if (!to) die('請用 --to <資料夾> 指定備份要放哪裡（或用 --check <檔案.sql> 做還原演練）');
const dir = resolve(to);
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const file = join(dir, `oo-crm-${local ? 'local-' : ''}${stamp}.sql`);
if (existsSync(file)) die(`已經有同名的檔：${file}`);

console.log(`匯出${local ? '本機' : '正式'}資料庫 oo-crm → ${file}`);
const ex = spawnSync(wrangler, ['d1', 'export', 'oo-crm', ...where, '--output', file], { cwd: crm, encoding: 'utf8', env: { ...process.env, CI: '1' } });
if (ex.status !== 0 || !existsSync(file)) die('匯出失敗：\n' + (ex.stderr || ex.stdout));
chmodSync(file, 0o600);

let result;
try {
  result = check(file);
} catch (e) {
  die(`匯出的檔還原演練沒過（檔案留著給你看：${file}）：${e.message}`);
}
report(file, result);

// 記下備份時間：首頁的「距離上次備份」看這個
const now = Date.now();
const value = JSON.stringify({ at: now, bytes: statSync(file).size });
const rec = spawnSync(
  wrangler,
  ['d1', 'execute', 'oo-crm', ...where, '--command',
    `INSERT INTO app_state (key, value, updated_at) VALUES ('backup', '${value}', ${now}) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`],
  { cwd: crm, encoding: 'utf8', env: { ...process.env, CI: '1' } },
);
if (rec.status !== 0) die('備份檔已經存好，但記錄備份時間失敗（首頁會以為還沒備份）：\n' + (rec.stderr || rec.stdout));
console.log('已記下備份時間。');
