// 檢查「版面的檢查」本身（業主版-FR-013 查核點 7）：把版面的把關一條一條故意改壞，確認檢查真的會抓到。
// 用法：node meta-tests/risk/page-rules.mjs          （大約 3 分鐘）
//       node meta-tests/risk/page-rules.mjs --find   只看每一條要改壞的那一行還找不找得到（幾秒；改過規則的寫法之後先跑這個）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。
// 做法：和 club-rules.mjs 一樣。把 backend/、後台與瀏覽器共用的程式（site/js/page-kit.js 這一類）、tools/r2-local.mjs、
//       版面的檢查（tests/page-math.mjs、page-api.mjs、page-race.mjs 與 tests/fixtures/club-kit.mjs）複製到暫時的資料夾，
//       改壞其中一行（有的把關有兩層，要兩處一起改壞才算壞），在那裡跑指定的那一支檢查，
//       應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const API = 'tests/page-api.mjs', MATH = 'tests/page-math.mjs', RACE = 'tests/page-race.mjs';
const KIT = 'site/js/page-kit.js', STORE = 'backend/page-store.js', IMG = 'backend/creator-images.js', SCHEMA = 'backend/schema.js';

// rule：這條規則在防什麼；file 裡的 from → to：把哪一行改壞（more：同一條規則要一起改壞的其他地方）；
// test：跑哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  /* ---------- 顏色 ---------- */
  { rule: '文字和背景對比不夠的顏色存不進去', file: KIT, test: API,
    from: 'if (contrast(t.ink, t.bg) < CONTRAST.text) return', to: 'if (false) return', expect: '文字和背景的對比差一點（4.48）：存不進去' },
  { rule: '強調色和背景太接近的顏色存不進去', file: KIT, test: API,
    from: 'if (contrast(t.accent, t.bg) < CONTRAST.mark) return', to: 'if (false) return', expect: '強調色和背景太接近：存不進去' },
  { rule: '業主關掉自訂顏色，觀眾馬上看不到顏色', file: STORE, test: API,
    from: 'const plain = (page, R) => (page && R.colors === false ? stripColors(page) : page);', to: 'const plain = (page, R) => page;', expect: '業主關掉自訂顏色：觀眾拿到的版面馬上沒有顏色' },
  /* ---------- 草稿只有本人看得到 ---------- */
  { rule: '訪客拿不到草稿（觀眾看的是發佈的那一份）', file: STORE, test: API,
    from: 'let live = forViewer(parse(row && row.live), await pageRules());', to: 'let live = forViewer(parse(row && (row.draft || row.live)), await pageRules());', expect: '發佈之後再改：是新的草稿，觀眾看到的還是發佈的' },
  { rule: '別人加 ?preview=1 拿不到草稿（只有創作者本人）', file: 'backend/club-api.js', test: API,
    from: "const preview = !!me && me.id === c.member_id && url.searchParams.get('preview') === '1'", to: "const preview = !!me && url.searchParams.get('preview') === '1'", expect: '加 ?preview=1：沒有用，拿到的還是發佈的那一份' },
  /* ---------- 文字與連結 ---------- */
  { rule: '寫進來的 HTML（<script>）只當成文字', file: KIT, test: MATH,
    from: '      out += escHtml(s[i]);', to: '      out += s[i];', expect: '寫進來的 HTML 是文字，不會被執行' },
  { rule: '連結不收 javascript:', file: KIT, test: API,
    from: "return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : '';", to: 'return u.href;', expect: '連結不收 javascript:（400，欄位 links）' },
  { rule: '業主關掉站外連結，觀眾馬上看不到連結', file: STORE, test: API,
    from: 'return p && R.links === false ? stripLinks(p) : p; };', to: 'return p; };', expect: '業主關掉站外連結：觀眾拿到的版面馬上沒有頁首的連結' },
  /* ---------- 別人的影片、別人的圖片 ---------- */
  { rule: '精選影片、單支影片只能放自己的影片', file: STORE, test: API,
    from: 'if (list.some((v) => !owned.has(v))) throw', to: 'if (false) throw', expect: '精選影片裡放別的創作者的影片：存不進去' },
  { rule: '頭像、封面只能用自己放的圖', file: STORE, test: API,
    from: 'if (!r || r.kind !== k) throw', to: 'if (r && r.kind !== k) throw', expect: '別的創作者放的圖：存不進去（400，欄位 avatar）' },
  { rule: '圖片區塊只能用自己放的圖', file: STORE, test: API,
    from: "if (!r || r.kind !== 'pic') throw", to: "if (r && r.kind !== 'pic') throw", expect: '圖片區塊裡放別的創作者的圖：存不進去' },
  /* ---------- 上傳圖片的每一道檢查 ---------- */
  { rule: '上傳只收自己網站的頁面送來的', file: IMG, test: API,
    from: "if (request.headers.get('origin') !== origin) throw", to: 'if (false) throw', expect: '別的網站送來的：不收（403）' },
  { rule: '說是 PNG、其實是別種檔案的不收', file: IMG, test: API,
    from: 'if (!ext || TYPES[ext] !== type) throw', to: 'if (!ext) throw', expect: '說是 PNG、其實是 JPEG：不收（400）' },
  { rule: '會動的圖不收', file: IMG, test: API,
    from: 'if (moving(buf, ext)) throw', to: 'if (false) throw', expect: '會動的 PNG 不收（400）' },
  { rule: '帶著拍攝地點等相機資料的相片不收', file: IMG, test: API,
    from: 'if (hasExif(buf, ext)) throw', to: 'if (false) throw', expect: '帶著相機資料（可能有拍攝地點）的' },
  { rule: '超過大小上限的圖不收', file: IMG, test: API,
    from: '[kind] * 1024;', to: '[kind] * 1024 * 1024;', expect: '頭像超過 1 MB：不收（413）' },
  { rule: '太大張（長寬、總像素）的圖不收', file: IMG, test: API,
    from: 'if (size.w > IMAGES.maxSide || size.h > IMAGES.maxSide || size.w * size.h > IMAGES.maxPixels) throw', to: 'if (false) throw', expect: '寬超過 8192：不收（400）' },
  /* ---------- 鎖住、兩個分頁 ---------- */
  // 鎖住有兩層：先看一次（讀的時候），寫的那一批再用資料庫的條件擋一次（正要發佈的那一刻被鎖住）。兩層都壞了，檢查要抓到
  { rule: '被業主鎖住不能發佈', file: STORE, test: API,
    from: '    if (row && row.locked) throw lockedError(row);\n    const rows = await activeImages(c.id), owned = await ownVideos(c.id);', to: '    const rows = await activeImages(c.id), owned = await ownVideos(c.id);',
    more: [{ file: SCHEMA, from: ' CONSTRAINT page_open CHECK (shut = 0)', to: '' }], expect: '被鎖住：不能發佈（423），觀眾看到的沒變' },
  { rule: '被業主鎖住不能放圖片', file: IMG, test: API,
    from: "if (locked) throw fail('業主暫時鎖住了這一頁的編輯。', 423,", to: "if (false) throw fail('業主暫時鎖住了這一頁的編輯。', 423,", expect: '版面被業主鎖住：不能上傳（423，帶業主的說明）' },
  { rule: '業主按「鎖住編輯」真的會鎖住', file: STORE, test: API,
    from: '? q("UPDATE creator_pages SET locked = 1,', to: '? q("UPDATE creator_pages SET locked = 0,', expect: '業主鎖住編輯並附說明：回來的資料寫著鎖住了' },
  { rule: '兩個分頁不會互相蓋掉（一個一個來）', file: SCHEMA, test: API,
    from: ' CONSTRAINT page_fresh CHECK (stale = 0)', to: '', expect: '另一個分頁拿舊的序號來存：不蓋掉' },
  { rule: '兩個分頁不會互相蓋掉（同時送出）', file: SCHEMA, test: RACE,
    from: ' CONSTRAINT page_fresh CHECK (stale = 0)', to: '', expect: '12 個分頁同時存同一個序號' },
  /* ---------- 業主拿掉的圖 ---------- */
  { rule: '業主拿掉的圖，頁面上不能還掛著', file: IMG, test: API,
    from: 'if (!r.removed_at) await store.imageRemove(r, by);', to: 'if (false) await store.imageRemove(r, by);', expect: '觀眾看到的封面沒了、頭像照舊' },
  { rule: '業主拿掉的圖，檔案要真的刪掉（網址拿不到）', file: IMG, test: API,
    from: "      try {\n        await bucket.delete(keyOf(creatorId, r.id, r.ext));\n      } catch (e) {\n        throw fail('這張圖已經從頁面上拿掉了", to: "      try {\n        await null;\n      } catch (e) {\n        throw fail('這張圖已經從頁面上拿掉了", expect: '那張圖的網址也拿不到了（404）' },
  { rule: '放回舊的版本，被業主拿掉的圖不會跟著回來', file: STORE, test: API,
    from: "for (const k of ['avatar', 'cover']) if (typeof head[k] === 'string' && !have.has(head[k])) delete head[k];", to: "for (const k of ['avatar', 'cover']) if (false) delete head[k];", expect: '被業主拿掉的圖，放回舊的版本也不會回來' },
  /* ---------- 發佈、版本、退回預設 ---------- */
  /* 方案區塊要不要放由創作者決定（業主版-FR-022）：還沒決定過的自動補上，自己拿掉的不補 */
  { rule: '還沒決定過的版面，開了方案自動補上方案區塊', file: KIT, test: API,
    from: "if (opts && opts.plans && !p.noPlans && !hasBlock(p, 'plans')) {", to: 'if (false) {', expect: '之後開了第一個方案：觀眾看到的版面自動補上方案區塊（放最後）' },
  { rule: '創作者自己拿掉的方案區塊，不會被自動補回來', file: KIT, test: API,
    from: "if (opts && opts.plans && !p.noPlans && !hasBlock(p, 'plans')) {", to: "if (opts && opts.plans && !hasBlock(p, 'plans')) {", expect: '有販售中的方案，創作者自己刪掉方案區塊：可以發佈，觀眾看到的版面沒有方案區塊' },
  { rule: '刪掉方案區塊時記下「創作者自己拿掉了」', file: KIT, test: MATH,
    from: "if (gone && gone.type === 'plans') p.noPlans = true;", to: 'if (false) p.noPlans = true;', expect: '刪掉「方案」區塊：記下「創作者自己拿掉了」' },
  { rule: '發佈時記號跟著存進觀眾那一份', file: STORE, test: API,
    from: 'if (clean.noPlans) live.noPlans = true;', to: 'if (false) live.noPlans = true;', expect: '有販售中的方案，創作者自己刪掉方案區塊：可以發佈，觀眾看到的版面沒有方案區塊' },
  { rule: '放回舊的版本，記號跟著回來', file: STORE, test: API,
    from: 'if (body.noPlans === true) draft.noPlans = true;', to: 'if (false) draft.noPlans = true;', expect: '放回「拿掉了方案區塊」的那一版：草稿裡照樣沒有方案區塊' },
  { rule: '發佈過的版本只留最近 10 個', file: STORE, test: API,
    from: 'const KEEP = 10;', to: 'const KEEP = 12;', expect: '發佈很多次之後：只留最近 10 個版本' },
  { rule: '退回預設版面一定要寫說明', file: STORE, test: API,
    from: "if (!text) throw Object.assign(fail('退回預設版面要寫說明", to: "if (false) throw Object.assign(fail('退回預設版面要寫說明", expect: '退回預設版面沒有寫說明：不做（400）' },
  { rule: '退回預設版面之後，片庫清單裡不能還留著自訂過的記號', file: STORE, test: API,
    from: 'page_v = 0, updated_at = ? WHERE id = ?", at, c.id),', to: 'page_v = page_v, updated_at = ? WHERE id = ?", at, c.id),', expect: '片庫清單裡這位創作者也回到最原本的樣子' },
];

const TESTS = [API, MATH, RACE];
// 複製一份到暫時的資料夾，照 edits 改壞。有任何一處找不到（或不只一處）就回傳 null
function copyWith(edits) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-page-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  for (const f of [...TESTS, 'tests/fixtures/club-kit.mjs']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  for (const e of edits) {
    const file = join(dir, e.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(e.from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return null; }   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(e.from, () => e.to));
  }
  return dir;
}
const editsOf = (rule) => [{ file: rule.file, from: rule.from, to: rule.to }, ...(rule.more || [])];

function trial(rule, test) {
  const dir = copyWith(rule ? editsOf(rule) : []);
  if (!dir) return Promise.resolve({ stale: true });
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

// --find：不跑檢查，只看每一條要改壞的地方在不在（剛好一處）
if (process.argv.includes('--find')) {
  for (const r of RULES) {
    const missing = editsOf(r).filter((e) => readFileSync(join(root, e.file), 'utf8').split(e.from).length !== 2).map((e) => e.file);
    ok(`「${r.rule}」要改壞的那一行找得到（剛好一處）`, missing.length === 0, `找不到，或不只一處：${missing.join('、')}`);
  }
  const names = Object.fromEntries(TESTS.map((t) => [t, readFileSync(join(root, t), 'utf8')]));
  for (const r of RULES) ok(`「${r.rule}」預期沒通過的那一項還在 ${r.test} 裡`, names[r.test].includes(r.expect), `${r.test} 裡找不到「${r.expect}」`);
  console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則要改壞的地方、預期抓到它的那一項都還在`);
  process.exit(fail ? 1 : 0);
}

for (const test of TESTS) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
// 一次跑四條，省時間（每一條各用自己的暫時資料夾）
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單（node meta-tests/risk/page-rules.mjs --find 會說是哪個檔案）`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
