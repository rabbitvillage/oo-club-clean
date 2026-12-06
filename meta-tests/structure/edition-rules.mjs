// 檢查「業主版規則」這個檢查本身（業主版-FR-001）：故意把專案弄壞一處，確認 tests/edition-rules.mjs 真的會抓到。
// 用法：node meta-tests/structure/edition-rules.mjs
// 做法：把專案（不含套件與 .git）複製到暫時的資料夾，每次只弄壞一處，在那份複本上跑規則檢查，應該要「沒通過」，
//       而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。幾秒鐘跑完。
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SKIP = new Set(['node_modules', '.git', '.local', '.cloudflare', '.wrangler']);

// rule：防的是什麼；make：怎麼弄壞（拿到複本的資料夾）；expect：應該沒通過的那一項（名字的一部分）
const edit = (dir, file, from, to) => { const p = join(dir, file); const s = readFileSync(p, 'utf8'); if (!s.includes(from)) throw new Error(`${file} 找不到要改的那一段：${from}`); writeFileSync(p, s.replace(from, to)); };
const RULES = [
  { rule: '工具裡又寫死正式網址', expect: '寫死的正式網址',
    make: (d) => edit(d, 'tools/r2-upload.mjs', 'const SITE = SITE_URL;', "const SITE = 'https://video.example.com';") },
  { rule: '上架設定又寫死網域', expect: 'cloudflare.config.ts 沒有寫死',
    make: (d) => edit(d, 'cloudflare.config.ts', 'domains: [instance.domain]', 'domains: ["video.example.com"]') },
  { rule: '程式裡寫死 Cloudflare 帳戶編號', expect: 'Cloudflare 帳戶編號',
    make: (d) => edit(d, 'tools/r2-upload.mjs', 'const SITE = SITE_URL;', "const SITE = SITE_URL; const ACCOUNT = '0123456789abcdef0123456789abcdef';") },
  { rule: '直播網域寫死在 stream-config.js 以外的程式', expect: '直播網域只寫在',
    make: (d) => writeFileSync(join(d, 'backend/stream-host-copy.js'), "export default 'customer-abcdef12.cloudflarestream.com';\n") },
  { rule: '上架用的帳密檔被填了內容', expect: '上架時才寫入的帳密檔是空的',
    make: (d) => edit(d, 'backend/admin-auth.js', "export default '';", "export default 'pbkdf2$1$x$y';") },
  { rule: '鑰匙圈名稱又寫死', expect: '鑰匙圈項目名稱不是寫死的',
    make: (d) => edit(d, 'tools/dev.mjs', "keychainName('admin')", "'oo-video-admin'") },
  { rule: '放進了影片', expect: '沒有影片',
    make: (d) => writeFileSync(join(d, 'site/media/第一集.mp4'), '') },
  { rule: '放進了不是示範用的圖片', expect: '圖片只有示範資料',
    make: (d) => writeFileSync(join(d, 'site/media/海報.jpg'), '') },
  { rule: '帶進了原本影視站的功能修訂紀錄', expect: 'Docs/FR 裡只有',
    make: (d) => writeFileSync(join(d, 'Docs/FR/FR-041-R2的影片.md'), '# 舊的') },
  { rule: '業主版的功能修訂紀錄編號重複', expect: '編號沒有重複',
    make: (d) => { writeFileSync(join(d, 'Docs/FR/業主版-FR-900-甲.md'), '# 甲'); writeFileSync(join(d, 'Docs/FR/業主版-FR-900-乙.md'), '# 乙'); } },
  { rule: '開發伺服器的設定又指回母版', expect: '.claude/launch.json 的路徑',
    // 公開版沒有附 .claude/launch.json：在複本裡現做一份指回母版的設定
    make: (d) => { mkdirSync(join(d, '.claude'), { recursive: true }); writeFileSync(join(d, '.claude/launch.json'), JSON.stringify({ version: '0.0.1', configurations: [{ name: 'site-real', runtimeExecutable: 'node', runtimeArgs: ['/path/to/template/tools/dev.mjs', '4275'], port: 4275 }] })); } },
];

// 複本裡的 .claude/launch.json 指的是真正的專案資料夾，換成複本自己的位置，規則檢查才會把它當成「指著這個資料夾」
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'oo-edition-rules-'));
  cpSync(root, dir, { recursive: true, filter: (src) => !SKIP.has(src.split('/').pop()) });
  const launch = join(dir, '.claude/launch.json');
  try { writeFileSync(launch, readFileSync(launch, 'utf8').split(root + '/').join(dir + '/')); } catch { /* 沒有這個檔 */ }
  return dir;
};
const check = (dir) => spawnSync(process.execPath, [join(dir, 'tests/edition-rules.mjs'), dir], { encoding: 'utf8' });

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + got}`); };

const base = copy();
const r0 = check(base);
ok('沒弄壞的複本：規則檢查全部通過（不然下面每一條都不算數）', r0.status === 0, r0.stdout.split('\n').filter((l) => l.startsWith('✗')).join(' ／ '));
rmSync(base, { recursive: true, force: true });

for (const { rule, make, expect } of RULES) {
  const dir = copy();
  try {
    make(dir);
    const r = check(dir);
    const failed = r.stdout.split('\n').filter((l) => l.startsWith('✗'));
    ok(`${rule} → 抓到「${expect}」`, r.status !== 0 && failed.some((l) => l.includes(expect)), failed.join(' ／ ') || '全部通過（沒抓到）');
  } catch (e) {
    ok(`${rule}（規則的寫法改了，找不到要弄壞的地方，請更新這份清單）`, false, e.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(fail ? `業主版規則的檢查：${fail} 項沒過（共 ${pass + fail} 項）` : `業主版規則的檢查：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
