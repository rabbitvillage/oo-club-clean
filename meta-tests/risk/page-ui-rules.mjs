// 檢查「版面的畫面檢查」本身（業主版-FR-013 查核點 7）：把畫面上的把關一條一條故意改壞，確認 tests/page-ui.mjs、tests/page-mobile.mjs 真的會抓到。
// 用法：node meta-tests/risk/page-ui-rules.mjs          （大約 20 分鐘：每一條都要開一次開發伺服器與瀏覽器，把整份畫面檢查跑一遍）
//       node meta-tests/risk/page-ui-rules.mjs --find   只看每一條要改壞的那一行還找不找得到（幾秒）
// 為什麼要有：畫面檢查全部通過，有可能只是因為它根本沒有碰到那條規則。
// 做法：和 club-ui-rules.mjs 一樣。把網站、後台、工具、檢查複製到暫時的資料夾，改壞其中一行，在那裡跑畫面檢查，
//       應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const UI = 'tests/page-ui.mjs', MOBILE = 'tests/page-mobile.mjs';

// rule：這條規則在防什麼；file 裡的 from → to：把哪一行改壞；test：跑哪一支畫面檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '自訂的顏色只在卡片裡（不能套到側欄與整個網頁）', file: 'site/css/page.css', test: UI,
    from: '.cpage.has-theme, .cblk.has-bg, html.is-canvas .main.has-theme {', to: ':root:has(.cpage.has-theme), .cpage.has-theme, .cblk.has-bg, html.is-canvas .main.has-theme {', expect: '顏色只在卡片裡：側欄、網頁的底色和沒有自訂顏色的頁面一模一樣' },
  // 業主版-FR-017：頁首多了「打賞」，同一行也擋它；業主版-FR-026：客製影片卡的「提出需求」（[data-ask]）也在同一行
  { rule: '預覽那一頁的「追蹤」、打賞與方案按鈕不會真的動', file: 'site/js/creator.js', test: UI,
    from: "if (info && info.preview && e.target.closest('#follow, #tip, [data-buy], [data-ask], [data-jump]')) {", to: 'if (false) {', expect: '預覽裡按「追蹤」：不會動，只提示這是預覽' },
  { rule: '業主退回預設版面要按兩次才做', file: 'site/js/admin.js', test: UI,
    from: "clubConfirm('page-reset:' + id, btn, () => run(", to: "((k, el, go) => go())('page-reset:' + id, btn, () => run(", expect: '寫了說明，按一次「退回預設版面」：先問「再按一次」' },
  { rule: '業主退回預設版面沒寫說明不能送出', file: 'site/js/admin.js', test: UI,
    from: "if (!note) { if (box) box.focus({ preventScroll: true }); toast('退回預設版面要寫說明，創作者才知道為什麼'); return; }", to: 'if (false) { return; }', expect: '沒寫說明就按「退回預設版面」：不送出' },
  { rule: '被業主鎖住的時候，創作者後台的欄位不能改', file: 'site/js/studio-page.js', test: UI,
    from: "const { esc, ic } = T(), h = head(), L = S.limits, off = S.locked ? ' disabled' : '';", to: "const { esc, ic } = T(), h = head(), L = S.limits, off = '';", expect: '卡拉打開「版面」頁：上面寫「業主暫時鎖住了這一頁的編輯」' },
  { rule: '兩欄、三欄的那一列在手機上排成一欄', file: 'site/css/page.css', test: MOBILE,
    from: '  .cpage__row { grid-template-columns: minmax(0, 1fr); gap: 24px; }', to: '  .cpage__row { gap: 24px; }', expect: '排成一欄' },
];

function trial(rule, test) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-page-ui-meta-'));
  for (const d of ['backend', 'site', 'tools', 'tests']) cpSync(join(root, d), join(dir, d), { recursive: true });
  for (const f of ['package.json', 'instance.config.json']) cpSync(join(root, f), join(dir, f));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: true }); }   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, () => rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [rule ? rule.test : test], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 900000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      done({ code, failed: out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-2).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

// --find：不跑檢查，只看每一條要改壞的地方在不在（剛好一處）、預期抓到它的那一項還在不在
if (process.argv.includes('--find')) {
  for (const r of RULES) {
    ok(`「${r.rule}」要改壞的那一行找得到（剛好一處）`, readFileSync(join(root, r.file), 'utf8').split(r.from).length === 2, `在 ${r.file} 找不到，或不只一處`);
    ok(`「${r.rule}」預期沒通過的那一項還在 ${r.test} 裡`, readFileSync(join(root, r.test), 'utf8').includes(r.expect), `${r.test} 裡找不到「${r.expect}」`);
  }
  console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則要改壞的地方、預期抓到它的那一項都還在`);
  process.exit(fail ? 1 : 0);
}

// 對照：兩支畫面檢查在副本裡各跑一次（一起跑）
const bases = await Promise.all([UI, MOBILE].map((t) => trial(null, t)));
[UI, MOBILE].forEach((t, i) => ok(`對照：沒有改壞任何東西時，副本裡的 ${t} 全部通過（確認這個做法本身沒問題）`, bases[i].code === 0 && bases[i].failed.length === 0, `沒通過的：${bases[i].failed.join('｜') || '（沒有）'}　${bases[i].tail}`));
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
