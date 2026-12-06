// 檢查「儲值服務的檢查」本身（業主版-FR-006）：把跟錢、登入、安全有關的規則一條一條故意改壞，確認 point/tests/point-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/point-rules.mjs（約一分鐘）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。儲值是真的錢換點數，每一條把關都要確定有人在看。
// 做法：把 backend/、point/、tools/r2-local.mjs、tests/fixtures/club-kit.mjs 複製到暫時的資料夾，改壞其中一行，
//       在那裡跑檢查，應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路、不連任何區塊鏈。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const TEST = 'point/tests/point-api.mjs';

// rule：這條規則在防什麼；file 裡的 from → to：把哪一行改壞；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '只認官方合約（假幣不算付款）', file: 'point/backend/watch.js',
    from: '.find(([, t]) => sameAddress(chain, t.contract, contract))?.[0] || null;', to: ".find(([, t]) => sameAddress(chain, t.contract, contract))?.[0] || 'USDT';", expect: '假幣（合約不對）' },
  { rule: '只認轉進業主地址的', file: 'point/backend/watch.js',
    from: "if (!token || !sameAddress(c.id, t.to, c.address)) continue;", to: 'if (!token) continue;', expect: '轉給別的地址' },
  { rule: '確認數不夠不入點', file: 'point/backend/chains.js',
    from: 'Number(t.confirmations) >= CHAINS[chain].confirm', to: 'Number(t.confirmations) >= 0', expect: '0 次確認' },
  { rule: '逾時才付不自動入點', file: 'point/backend/watch.js',
    from: "const onTime = t.at <= order.expires_at && order.status !== 'cancelled';", to: 'const onTime = true;', expect: '逾時才付' },
  { rule: '有零頭的金額配不上', file: 'point/backend/amount.js',
    from: 'if (v <= 0n || v % unit !== 0n) return null;', to: 'if (v <= 0n) return null;', expect: '零頭' },
  { rule: '同一張訂單在 club 只入一次', file: 'backend/club-store.js',
    from: "actor: 'point', key: 'topup:' + orderId });", to: "actor: 'point', key: 'topup:' + orderId + ':' + hex() });", expect: '同一張訂單再叫一次入點' },
  { rule: '憑證只能用一次', file: 'backend/point-bridge.js',
    from: 'WHERE hash = ? AND used_at IS NULL AND expires_at > ?', to: 'WHERE hash = ? AND expires_at > ?', expect: '同一張憑證不能用第二次' },
  { rule: '憑證 60 秒到期', file: 'backend/point-bridge.js',
    from: 'export const PASS_MS = 60 * 1000;', to: 'export const PASS_MS = 600 * 1000;', expect: '超過 60 秒' },
  { rule: 'point 只收自己頁面送的', file: 'point/backend/app.js',
    from: "if (request.headers.get('origin') !== url.origin) return json({ error: '請從儲值頁操作。' }, 403);", to: '', expect: '別的網站送來的登入擋下' },
  { rule: 'club 只給自己頁面要的憑證', file: 'backend/club-api.js',
    from: "if (!origin || origin !== url.origin) return json({ error: '請從網站的頁面操作。' }, 403);", to: '', expect: '別的網站送來的不給憑證' },
  { rule: '別人的訂單看不到', file: 'point/backend/store.js',
    from: 'return o && o.member_id === memberId ? o : null;', to: 'return o;', expect: '別人的訂單看不到' },
  { rule: '不准被別的網站嵌進去', file: 'point/backend/app.js',
    from: "frame-ancestors 'none'; ", to: '', expect: '安全標頭' },
  { rule: '登入小餅乾 SameSite=Strict', file: 'point/backend/app.js',
    from: 'HttpOnly; SameSite=Strict;', to: 'HttpOnly; SameSite=Lax;', expect: '小餅乾是 __Host-pt' },
  { rule: '同時最多 3 張沒付的訂單', file: 'point/backend/store.js',
    from: 'export const MAX_OPEN = 3;', to: 'export const MAX_OPEN = 30;', expect: '同時最多 3 張' },
  { rule: '業主確認入點一定要寫原因（P3）', file: 'point/backend/admin.js',
    from: "if (!memo) return bad('一定要寫原因（例如：在區塊鏈瀏覽器確認過交易）。');", to: '', expect: '確認入點：沒寫原因不行' },
  { rule: '業主確認入點：只有「要處理」的訂單、兩次同時按只算一次（P3）', file: 'point/backend/admin.js',
    from: "WHERE id = ? AND status = 'manual'\",\n      now, `業主確認", to: "WHERE id = ?\",\n      now, `業主確認", expect: '兩次同時按' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-point-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  cpSync(join(root, 'point'), join(dir, 'point'), { recursive: true });
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  cpSync(join(root, 'tests/fixtures/club-kit.mjs'), join(dir, 'tests/fixtures/club-kit.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: true }); }
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [TEST], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 150000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

const base = await trial(null);
ok(`對照：沒有改壞任何東西時，副本裡的 ${TEST} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
