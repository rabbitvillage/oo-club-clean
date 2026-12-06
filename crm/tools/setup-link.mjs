// 產生「第一位管理員」的一次性連結：24 小時內有效、只能用一次；資料庫只存雜湊。
// 用法（在專案根目錄）：
//   node crm/tools/setup-link.mjs --local     本機開發（http://localhost:8787）
//   node crm/tools/setup-link.mjs --remote    正式（https://desk.example.net）：會寫正式資料庫，只在上架流程裡、你同意後用
//   加 --json：只印 {"token","url"}（給測試用）
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = new Set(process.argv.slice(2));
const remote = args.has('--remote');
if (remote === args.has('--local')) {
  console.error('請指定 --local（本機）或 --remote（正式）其中一個');
  process.exit(2);
}
const crm = join(dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = join(crm, '..', 'node_modules', '.bin', 'wrangler');

const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const now = Date.now();
const sql = `INSERT INTO auth_tokens (token_hash, kind, expires_at, created_at) VALUES ('${hash}', 'setup', ${now + 24 * 3600_000}, ${now})`;
const where = remote ? ['--remote'] : ['--local', '--env', 'dev'];
const r = spawnSync(wrangler, ['d1', 'execute', 'oo-crm', ...where, '--command', sql], { cwd: crm, encoding: 'utf8', env: { ...process.env, CI: '1' } });
if (r.status !== 0) {
  console.error('寫入資料庫失敗：\n' + (r.stderr || r.stdout));
  process.exit(1);
}
const url = `${remote ? 'https://desk.example.net' : 'http://localhost:8787'}/#/setup/${token}`;
if (args.has('--json')) console.log(JSON.stringify({ token, url }));
else console.log(`第一位管理員的設定連結（24 小時內有效、只能用一次）：\n${url}`);
