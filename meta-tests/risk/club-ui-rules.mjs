// 檢查「會員制度的畫面檢查」本身（業主版-FR-003；業主版-FR-017 改成付款的規則）：把畫面上的把關一條一條故意改壞，確認 tests/club-ui.mjs 真的會抓到。
// 用法：node meta-tests/risk/club-ui-rules.mjs     （大約 10 分鐘：每一條都要開一次開發伺服器與瀏覽器，把整份畫面檢查跑一遍）
// 為什麼要有：畫面檢查全部通過，有可能只是因為它根本沒有碰到那條規則。
// 做法：和 club-rules.mjs 一樣。把網站、後台、工具、檢查複製到暫時的資料夾，改壞其中一行，在那裡跑畫面檢查，
//       應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const TEST = 'tests/club-ui.mjs';

// rule：這條規則在防什麼；file 裡的 from → to：把哪一行改壞；expect：畫面檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '鎖住的影片要寫要哪個方案（不能照常放播放區）', file: 'site/js/watch.js',
    from: '} else if (v.lock) {', to: '} else if (v.lock && false) {', expect: '黃金的影片：播放區寫「黃金以上的方案專屬」' },
  { rule: '買完要重新讀片庫清單（鎖頭跟著消失、播得到）', file: 'site/js/creator.js',
    from: ', SITE.refresh()]);', to: ', Promise.resolve()]);', expect: '鎖頭只剩黃金那一支' },
  { rule: '訪客拿不到登入就能看的影片的播放網址', file: 'backend/library.js',
    from: "const noSrc = locked || (!viewer.admin && !viewer.meId && v.visibility !== 'public');", to: 'const noSrc = locked;', expect: '訪客拿到的片庫清單' },
  // 業主版-FR-017：點數制作廢，原本「點數不夠時確認的按鈕要停用」「業主入點要按兩次」換成付款的兩條
  { rule: '付款視窗開著、等業主確認時，確認收款之後要自己換成「付款已確認」', file: 'site/js/pay.js',
    from: "if (st.step === 'wait' && st.order) poll = setTimeout(check, 6000);", to: '', expect: '視窗開著：幾秒內自己換成「付款已確認」' },
  { rule: '業主確認收款要按兩次才送出', file: 'site/js/admin.js',
    from: 'if (clubArm && clubArm.key === key) {', to: 'if (true) {', expect: '按一次「確認收款」' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-club-ui-meta-'));
  for (const d of ['backend', 'site', 'tools', 'tests']) cpSync(join(root, d), join(dir, d), { recursive: true });
  for (const f of ['package.json', 'instance.config.json']) cpSync(join(root, f), join(dir, f));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: true }); }   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [TEST], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 600000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      done({ code, failed: out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-2).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

const base = await trial(null);
ok(`對照：沒有改壞任何東西時，副本裡的 ${TEST} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
// 一次跑三條（每一條各用自己的暫時資料夾、自己的連接埠與瀏覽器）
for (let i = 0; i < RULES.length; i += 3) {
  const batch = RULES.slice(i, i + 3);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 畫面檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，畫面檢查都抓得到`);
process.exit(fail ? 1 : 0);
