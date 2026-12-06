// 檢查「會員制度的檢查」本身（業主版-FR-002）：把確認收款、看影片、等級的把關一條一條故意改壞，確認檢查真的會抓到。
// 業主版-FR-017：點數制作廢，「餘額不能小於 0」那一條拿掉；版本號那一條改成確認收款的 member_seq（backend/pay-store.js）。
// 付款系統自己的把關在 meta-tests/risk/pay-rules.mjs。
// 用法：node meta-tests/risk/club-rules.mjs
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。
// 做法：把 backend/、tools/r2-local.mjs、會員制度的檢查（tests/club-*.mjs 與 tests/fixtures/club-kit.mjs）複製到暫時的資料夾，
//       改壞其中一行，在那裡跑指定的那一支檢查，應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；file 裡的 from → to：把哪一行改壞；test：跑哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '讀完持有的時段之後被別的確認動過，要重算（版本號）', file: 'backend/pay-store.js', test: 'tests/club-race.mjs',
    from: 'stale = (seq <> ?)', to: 'stale = (seq <> ? AND 0)', expect: '時段一段接一段' },
  { rule: '沒有方案的人看不到要方案的影片', file: 'backend/access.js', test: 'tests/club-api.mjs',
    from: "if (v.visibility === 'plan' && v.need_rank != null && have >= v.need_rank) return { ok: true };", to: "if (v.visibility === 'plan') return { ok: true };", expect: '沒有方案：影片內容 403' },
  { rule: '片庫清單不送鎖住影片的播放網址與字幕', file: 'backend/library.js', test: 'tests/club-api.mjs',
    from: 'const lock = lockOf(v, ref, viewer), locked = !!lock;', to: 'const lock = null, locked = false;', expect: '鎖住的影片沒有播放網址與字幕' },
  { rule: '方案到期的下一刻就看不到', file: 'backend/club-store.js', test: 'tests/club-api.mjs',
    from: 'e.starts_at <= ? AND e.ends_at > ?) AS have_rank', to: 'e.starts_at <= ? AND (e.ends_at > ? OR 1)) AS have_rank', expect: '到期的下一刻就看不到' },
  { rule: '抽成無條件捨去（不能多抽）', file: 'backend/club-rules.js', test: 'tests/club-math.mjs',
    from: 'const commission = Math.floor((points * bp) / 10000);', to: 'const commission = Math.round((points * bp) / 10000);', expect: '333 點 → 抽成 66' },
  { rule: '調高門檻不掉級', file: 'backend/club-rules.js', test: 'tests/club-api.mjs',
    from: 'export const shownLevel = (level, peak) => Math.max(level, peak || 0);', to: 'export const shownLevel = (level) => level;', expect: '門檻調高之後不掉級' },
];

function trial(rule, test) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-club-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  for (const f of ['tests/club-api.mjs', 'tests/club-race.mjs', 'tests/club-math.mjs', 'tests/fixtures/club-kit.mjs']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: true }); }   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [rule ? rule.test : test], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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

for (const test of ['tests/club-api.mjs', 'tests/club-race.mjs', 'tests/club-math.mjs']) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
// 一次跑四條，省時間（每一條各用自己的暫時資料夾）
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
