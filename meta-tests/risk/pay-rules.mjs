// 檢查「付款系統的檢查」本身（業主版-FR-017）：把確認收款、單買、打折、辨識尾數的把關一條一條故意改壞，確認檢查真的會抓到。
// 用法：node meta-tests/risk/pay-rules.mjs          （約 2～3 分鐘）
//       node meta-tests/risk/pay-rules.mjs --find   （幾秒：只確認每一條要改壞的那幾行都還找得到，不跑檢查）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。跟錢有關的把關，每一條都要確定有檢查盯著。
// 做法：把 backend/、tools/r2-local.mjs、付款的檢查（tests/pay-api.mjs、tests/club-race.mjs 與 tests/fixtures/club-kit.mjs）複製到暫時的資料夾，
//       改壞其中幾行，在那裡跑指定的那一支檢查，應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 有的把關是好幾層（例如確認收款：先看狀態、寫的那一句再擋一次、花費的編號又擋一次），只改壞一層檢查抓不到：edits 裡幾層一起改壞。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PAY = 'tests/pay-api.mjs', RACE = 'tests/club-race.mjs';

// rule：這條規則在防什麼；edits：[[檔案, 改壞前, 改壞後], …]（每一段都要剛好出現一次）；test：跑哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '同一張訂單只生效一次（先看狀態、寫的時候再擋、花費的編號）', test: PAY, expect: '同一張再確認一次：不會再記一筆',
    edits: [
      ['backend/pay-store.js', "      if (o.status === PAID) return { order: adminView(o, await paySettings()), repeat: true };\n", ''],
      ['backend/pay-store.js', "      if (!CONFIRMABLE.includes(o.status)) throw fail(o.status === 'cancelled' ? '觀眾已經取消了這張訂單，不能確認。' : '這張訂單已經退回，不能確認。', 409);\n", ''],
      ['backend/pay-store.js', "guard = (status NOT IN ('open', 'claimed', 'expired')), status = 'paid'", "guard = 0, status = 'paid'"],
      ['backend/pay-store.js', "'order:' + o.id, at),", "'order:' + o.id + spendId, at),"],
    ] },
  { rule: '退回、取消的訂單不能再確認', test: PAY, expect: '退回之後不能確認',
    edits: [
      ['backend/pay-store.js', "      if (!CONFIRMABLE.includes(o.status)) throw fail(o.status === 'cancelled' ? '觀眾已經取消了這張訂單，不能確認。' : '這張訂單已經退回，不能確認。', 409);\n", ''],
      ['backend/pay-store.js', "guard = (status NOT IN ('open', 'claimed', 'expired')), status = 'paid'", "guard = 0, status = 'paid'"],
    ] },
  // 同時按的情況在 tests/club-race.mjs 實際走過（退回比確認快，兩邊幾乎不會真的交錯，改壞了也看不出來），這裡照順序檢查同一套把關
  { rule: '已經生效的訂單不能退回（先看狀態、寫的時候再擋）', test: PAY, expect: '已經生效的訂單不能退回',
    edits: [
      ['backend/pay-store.js', "    if (!CONFIRMABLE.includes(o.status)) throw fail(o.status === PAID ? '這張訂單已經生效了，不能退回。' : '這張訂單已經結案了。', 409);\n", ''],
      ['backend/pay-store.js', "guard = (status NOT IN ('open', 'claimed', 'expired')), status = 'rejected'", "guard = 0, status = 'rejected'"],
    ] },
  { rule: '只看得到自己的訂單', test: PAY, expect: '別人看不到這張訂單',
    edits: [['backend/pay-store.js', "    if (!o || o.member_id !== memberId) throw fail('沒有這張訂單。', 404);\n    return { order: view(o, await paySettings()) };", "    if (!o) throw fail('沒有這張訂單。', 404);\n    return { order: view(o, await paySettings()) };"]] },
  { rule: '沒單買過的人看不到「單買」的影片', test: PAY, expect: '還沒買：小明看影片 A 被擋',
    edits: [['backend/access.js', 'if (v.bought) return { ok: true };', 'if (v.bought || true) return { ok: true };']] },
  { rule: '「單買免費」只給持有那個方案以上的人', test: PAY, expect: '還沒買：小明看影片 A 被擋',
    edits: [['backend/access.js', 'have >= v.free_rank) return { ok: true };', 'have >= 0) return { ok: true };']] },
  { rule: '單買的折扣照持有的方案算（不能用更高方案的折扣）', test: PAY, expect: '方案優惠：持有第 2 級打 8 折',
    edits: [['backend/pay-rules.js', '(p.rank <= rank && (p.buyOff || 0) > m ? p.buyOff : m)', '((p.buyOff || 0) > m ? p.buyOff : m)']] },
  { rule: '同一支影片不能買兩次（確認第二張時擋下）', test: PAY, expect: '第二張不能生效',
    edits: [['backend/schema.js', 'price INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (member_id, video_id))', 'price INTEGER NOT NULL, created_at TEXT NOT NULL)']] },
  { rule: '還在等付款的訂單，辨識金額不重複（先避開、唯一索引再擋）', test: RACE, expect: '40 張同一個金額同時開',
    edits: [
      ['backend/schema.js', "CREATE UNIQUE INDEX IF NOT EXISTS orders_tail ON orders (method, pay_amount) WHERE tail > 0 AND status = 'open'", 'CREATE INDEX IF NOT EXISTS orders_tail ON orders (method, pay_amount)'],
      ['backend/pay-store.js', 'if (!taken.has(s)) open.push([n, s]);', 'open.push([n, s]);'],
    ] },
  { rule: '換算成收款貨幣時無條件進位（不能少收）', test: PAY, expect: '換算：9.99 美元、1 : 7.2 → 71.93',
    edits: [['backend/pay-rules.js', 'let m = ((micro + 9999n) / 10000n) * 10000n;', 'let m = (micro / 10000n) * 10000n;']] },
  { rule: '打賞的金額要在業主定的範圍內', test: PAY, expect: '打賞低於下限',
    edits: [['backend/pay-store.js', 'amount < R.tips.min || amount > R.tips.max', 'amount < 1 || amount > R.tips.max']] },
  { rule: '方案到期的下一刻，單買免費也跟著沒有（同一段持有的時間）', test: PAY, expect: '還沒買：小明看影片 A 被擋',
    edits: [['backend/access.js', 'if (v.price != null && v.free_rank != null && have >= v.free_rank) return { ok: true };', 'if (v.price != null) return { ok: true };']] },
];

const find = process.argv.includes('--find');
// 在暫時的資料夾裡改壞、跑檢查。stale：找不到要改壞的那一段（或不只一處）
function trial(rule, test) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-pay-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  for (const f of [PAY, RACE, 'tests/fixtures/club-kit.mjs']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    for (const [f, from, to] of rule.edits) {
      const file = join(dir, f), text = readFileSync(file, 'utf8');
      if (text.split(from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: f }); }
      writeFileSync(file, text.replace(from, to));
    }
    if (find) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ found: true }); }
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [rule ? rule.test : test], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

if (!find) for (const test of [PAY, RACE]) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
// 一次跑四條，省時間（每一條各用自己的暫時資料夾）
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${got.stale} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    if (got.found) { ok(`找得到「${r.rule}」要改壞的那幾段`, true); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條付款的規則${find ? '都找得到要改壞的地方' : '改壞之後，檢查都抓得到'}`);
process.exit(fail ? 1 : 0);
