// 業主交付版的規則檢查（業主版-FR-001）。
// 這個資料夾是從母版複製出來的「業主交付版」，不上架任何商店。母版的 tests/template-rules.mjs 在這裡不適用：
// 業主版之後會填自己的版本設定、會有交接文件與預覽截圖。這支只保留不管哪個版本都要守的規矩：
// 正式站的設定與帳密不寫死在程式裡、不放影片與資料庫檔、文件的命名分得出是哪個版本的。
// 用法：node tests/edition-rules.mjs            檢查這個專案
//       node tests/edition-rules.mjs 資料夾      檢查別的資料夾（meta-tests/structure/edition-rules.mjs 用）
// 只讀檔案，不連網路、不改任何東西。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] || fileURLToPath(new URL('..', import.meta.url)));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const read = (p) => readFileSync(join(root, p), 'utf8');

// 專案裡的檔案（不看套件、打包結果、這台電腦自己的資料）
const SKIP = new Set(['node_modules', '.git', '.local', '.cloudflare', '.wrangler', '.claude']);
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name === '.DS_Store') continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;   // 指到不存在的地方的連結
    if (st.isDirectory()) walk(p); else files.push(relative(root, p));
  }
})(root);

// 1. 寫死在程式裡的正式站設定：網址、資料庫、儲存桶、Cloudflare 帳戶、直播網域都要從 instance.config.json 或 backend/stream-config.js 來
// 不看檢查（裡面有假的識別碼）與現成的元件（site/vendor/，別人的程式）
const code = files.filter((f) => /\.(js|mjs|ts|sh|swift|json)$/.test(f) && !/^(tests|meta-tests|site\/vendor)\//.test(f));
const hits = (re) => code.filter((f) => re.test(read(f)));
ok('cloudflare.config.ts 沒有寫死服務名稱、網域、資料庫、儲存桶',
  !/name:\s*"[^"]+"/.test(read('cloudflare.config.ts')) && !/domains:\s*\["/.test(read('cloudflare.config.ts')) && !/id:\s*"[0-9a-f-]{36}"/.test(read('cloudflare.config.ts')),
  read('cloudflare.config.ts').match(/name:\s*"[^"]+"|domains:\s*\["[^\]]*|id:\s*"[0-9a-f-]{36}"/g));
ok('程式裡沒有寫死的正式網址（const SITE = \'https://…\'）', hits(/const SITE = '(https?:)?\/\//).length === 0, hits(/const SITE = '(https?:)?\/\//));
ok('程式裡沒有寫死的 Cloudflare 帳戶編號（32 個十六進位字）', hits(/['"][0-9a-f]{32}['"]/).length === 0, hits(/['"][0-9a-f]{32}['"]/));
const stream = hits(/customer-[a-z0-9]{6,}\.cloudflarestream\.com/).filter((f) => f !== 'backend/stream-config.js');
ok('直播網域只寫在 backend/stream-config.js，其他程式沒有寫死', stream.length === 0, stream);
ok('上架時才寫入的帳密檔是空的（backend/pikpak-auth.js、backend/admin-auth.js）',
  ['backend/pikpak-auth.js', 'backend/admin-auth.js'].every((f) => /export default '';\s*$/.test(read(f))));
const keychain = hits(/['"]oo-[a-z0-9-]+-(pikpak-webdav|admin|cf-stream)['"]/);
ok('鑰匙圈項目名稱不是寫死的（一律是「服務名稱-種類」）', keychain.length === 0, keychain);

// 2. 沒有影片、字幕、.nfo、本機資料庫；圖片只有示範用的那幾張，加上文件裡的預覽截圖
// .ts 不算：這裡的 .ts 是 TypeScript 設定檔（cloudflare.config.ts），不是影片分段
const media = files.filter((f) => /\.(mp4|m4v|mov|mkv|webm|m3u8|ass|ssa|nfo|sqlite|sqlite-wal|sqlite-shm)$/i.test(f));
ok('沒有影片、字幕、.nfo、資料庫檔', media.length === 0, media);
const images = files.filter((f) => /\.(png|jpe?g|webp|avif|gif)$/i.test(f));
const DEMO = ['site/media/v01.webp', 'site/media/v04.webp', 'site/media/v05.webp'];
const strayImages = images.filter((f) => !DEMO.includes(f) && !f.startsWith('Docs/preview/'));
ok('圖片只有示範資料的 3 張，與 Docs/preview/ 裡的預覽截圖', strayImages.length === 0, strayImages);

// 3. 文件：功能修訂紀錄一看就知道是哪個版本的
const fr = files.filter((f) => f.startsWith('Docs/FR/'));
const badFr = fr.filter((f) => !/^Docs\/FR\/((母版|業主版)-FR-\d{3}|FR-\d{8})-[^/]+\.md$/.test(f));
ok('Docs/FR 裡只有「母版-FR-NNN-…」（從母版帶來的）與「業主版-FR-NNN-…」', badFr.length === 0, badFr);
const nums = fr.map((f) => f.match(/^Docs\/FR\/業主版-FR-(\d{3})-/)).filter(Boolean).map((m) => m[1]);
const dup = nums.filter((n, i) => nums.indexOf(n) !== i);
ok('業主版的功能修訂紀錄編號沒有重複', dup.length === 0, dup);

// 4. 開發伺服器的設定指著這個資料夾，不是母版（複製過來時最容易忘了改）
let launch = null;
try { launch = JSON.parse(readFileSync(join(root, '.claude/launch.json'), 'utf8')); } catch { /* 沒有這個檔：不檢查 */ }
const wrong = launch ? launch.configurations.flatMap((c) => c.runtimeArgs || []).filter((a) => a.startsWith('/') && !a.startsWith(root + '/')) : [];
ok('.claude/launch.json 的路徑都在這個資料夾裡', wrong.length === 0, wrong);

console.log(fail ? `業主版規則：${fail} 項沒過（共 ${pass + fail} 項）` : `業主版規則：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
