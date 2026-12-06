// 檢查「偷偷下載預警的檢查」本身（業主版-FR-021）：把規則一條一條故意改壞，確認 tests/guard-math.mjs、tests/guard-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/guard-rules.mjs       （約半分鐘到一分鐘）
// 為什麼要有：這是防盜的功能，規則壞了網站照樣能看，看不出來；更怕的是反過來——它擋到正常的人、存了不該存的東西（IP）、
//             或是看門後台出錯時連影片都送不出去。
// 做法和 meta-tests/risk/wm-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連網路。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MATH = 'tests/guard-math.mjs', API = 'tests/guard-api.mjs';

// rule：這條規則在防什麼；test：用哪一支檢查；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '只記錄、不擋人：看門後台出錯時要在後台裡接住', test: API, file: 'backend/app.js',
    from: `})().catch(() => { /* 看門後台出錯：不影響看影片 */ });`, to: `})();`, expect: '看門後台壞掉' },
  { rule: '影片的內容一個位元組都不能少（數位元組那一層只能數、不能改）', test: MATH, file: 'backend/guard.js',
    from: `ctrl.enqueue(chunk);`, to: `ctrl.enqueue(chunk.subarray(1));`, expect: '內容一個位元組都沒變' },
  { rule: '原始 IP 不能進看門後台的狀態（只放加鹽之後的代號）', test: MATH, file: 'backend/guard.js',
    from: `if (ev && ev.facts && ev.ip) ev.facts.place = await placeOf(ev.ip, now);`, to: `if (ev && ev.facts && ev.ip) ev.facts.place = ev.ip;`, expect: '沒有原始 IP' },
  { rule: '地方的代號每天換鹽（隔天算不回是誰）', test: MATH, file: 'backend/guard.js',
    from: `if (!S.salt || S.salt.day !== day) S.salt =`, to: `if (!S.salt) S.salt =`, expect: '隔天同一個 IP' },
  { rule: '同時來的事件要排隊（狀態還沒讀進來時同時來好幾件，不能互相蓋掉）', test: MATH, file: 'backend/guard.js',
    from: `const inLine = (job) => { const run = queue.then(job); queue = run.catch(() => {}); return run; };`, to: `const inLine = (job) => job();`, expect: '同時來的事件' },
  { rule: 'B：同時好幾條連線要算得出來', test: API, file: 'backend/guard-rules.js',
    from: `const par = new Set(live.map((o) => o.start)).size;`, to: `const par = Math.min(1, live.length);`, expect: 'bob 進名單' },
  { rule: 'A：一段一段的「抓得比看得快」要算得出來', test: API, file: 'backend/guard-rules.js',
    from: `segAhead = secs - (now - t0) / 1000;`, to: `segAhead = 0;`, expect: 'dave 標頭完全像瀏覽器' },
  { rule: 'A：拖進度不能累加（不然一直拖進度的正常人會進名單）', test: MATH, file: 'backend/guard-rules.js',
    from: `segAhead = secs - (now - t0) / 1000;`, to: `segAhead = ns.reduce((a, n) => a + W.segs[n][1], 0) - (now - W.first) / 1000;`, expect: '一直拖進度的正常人' },
  { rule: 'A：Safari 播整個檔案本來就抓很多，不能算', test: MATH, file: 'backend/guard-rules.js',
    from: `if (bps && !safariLike(W.ua)) {`, to: `if (bps) {`, expect: 'Safari 一樣的速度不算' },
  { rule: 'C：網頁的播放回報要交給看門後台（不然正常播放、只是少了標頭的人也進名單）', test: API, file: 'backend/app.js',
    from: `if ((ev.k !== 'play' && ev.k !== 'watch') || !/^[0-9a-f]{12}$/.test(String(ev.i || ''))) return;`, to: `return;`, expect: '有回報的 gina 不進' },
  { rule: 'E：只在同一種協定之間比指紋（同一個瀏覽器 HTTP/2 和 HTTP/3 的指紋本來就不同）', test: MATH, file: 'backend/guard-rules.js',
    from: `const known = Object.keys(S.fp).filter((k) => k.startsWith(f.proto + '|'));`, to: `const known = Object.keys(S.fp);`, expect: '影片走 HTTP/3' },
  { rule: '名單記的是最嚴重的時候：分數變低不能蓋掉', test: MATH, file: 'backend/guard-rules.js',
    from: `(raised || (out.score >= (W.savedScore || 0) && digest`, to: `(raised || (digest`, expect: '也不會再寫一次' },
  { rule: '停超過 30 分鐘是新的一次觀看（名單一次觀看一列）', test: API, file: 'backend/guard-rules.js',
    from: `if (!W || now - W.last > RULES.idleMs) {`, to: `if (!W) {`, expect: '超過 30 分鐘再抓' },
  { rule: '業主標過「已處理」，同一次觀看沒升級時不能被改回沒處理', test: API, file: 'backend/alert-store.js',
    from: `status = CASE WHEN excluded.level > download_alerts.level THEN 'open' ELSE download_alerts.status END,`, to: `status = 'open',`, expect: '業主標的「已處理」不變' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-guard-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests/fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  for (const f of [MATH, API, 'tests/fixtures/guard-baseline.json']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  const tests = rule ? [rule.test] : [MATH, API];
  return Promise.all(tests.map((t) => new Promise((done) => {
    const p = spawn(process.execPath, [t], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 150000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  }))).then((rs) => ({ code: rs.reduce((c, r) => c || r.code, 0), failed: rs.flatMap((r) => r.failed), tail: rs.map((r) => r.tail).join(' ／ ') }));
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的兩支檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
