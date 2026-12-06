// 頁面編輯器「點什麼就改什麼」的畫面檢查（業主版-FR-023）：創作者後台的「頁面」（studio.html#/page）
//   電腦 1440×900：設定欄的兩層（第一層「結構」→ 第二層）、點畫布上的名稱／封面／連結帶到「頁首」對的那一格、「介紹」區塊直接是輸入框、
//                  第二層最下面四顆（上移、下移、複製、刪除）和畫布小工具列結果一致、第一層用把手拖著換順序（滑鼠與手指）、發佈後觀眾看到新的順序、
//                  狀態膠囊（儲存中… → 已存成草稿、有地方要改可以按）、復原與重做（改字、加區塊、刪區塊、換順序、鍵盤）、
//                  顏色旁邊的對比與「太接近」、直接打色碼、圖片區塊換順序
//   手機 390×844：底部工具列四顆、設定那一張的三段高度（用手指把把手拖到每一段）、游標進輸入欄自動拉到最高、「＋區塊」的方格、
//                  「更多」、被業主鎖住時畫布上方的那一條與畫布上沒有工具列
//   每一段結束都看：沒有程式錯誤；手機另外看整頁沒有超出畫面。
// 用法：node tests/editor-ui.mjs            （加 --shots 資料夾 會把幾個畫面存進那個資料夾；不會寫進 Docs/preview/）
// 做法和 tests/page-ui.mjs 一樣：自己開一台開發伺服器（跟作業系統要沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼），
//       用 tools/club-seed.mjs 放示範資料（含一份發佈過的自訂頁面），再用真的瀏覽器、真的滑鼠與手指檢查。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, DEMO, person } from '../tools/club-seed.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// 開發伺服器底下的 workerd（聊天室、R2 的執行環境）的程序編號；關掉伺服器之後還活著的是哪幾個（業主版-FR-026 段 2 對手檢查：強制結束會留下沒人管的 workerd）
const workerdUnder = (root) => { try { const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([, p, pp, c]) => [+p, +pp, c]); const all = new Set([root]); for (let grew = true; grew;) { grew = false; for (const [p, pp] of rows) if (all.has(pp) && !all.has(p)) { all.add(p); grew = true; } } return rows.filter(([p, , c]) => p !== root && all.has(p) && /(^|\/)workerd$/.test(c)).map(([p]) => p); } catch { return []; } };
const stillAlive = async (pids) => { for (let i = 0; ; i++) { const left = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } }); if (!left.length || i >= 30) return left; await new Promise((r) => setTimeout(r, 100)); } };
const tmp = mkdtempSync(join(tmpdir(), 'oo-editor-ui-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 整頁有沒有超出畫面（和 tests/page-mobile.mjs 同一種看法：捲得到畫面外，或有東西伸出去而且沒有被裁掉）
const FITS = `(() => ({ page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')) }))()`;
// 記下 <html> 掛過哪些記號（兩層之間的過場：pg-fwd 推進、pg-back 退回、pg-swap 換另一項）
// 這一段搶在網頁自己的程式之前執行，那時候還沒有 <html>：所以看整份文件，只認 <html> 自己的變化
const SPY = `window.__cls = []; new MutationObserver((list) => { const root = document.documentElement; if (!root || !list.some((m) => m.target === root)) return; for (const c of root.classList) if (/^pg-(fwd|back|swap)$/.test(c) && window.__cls.at(-1) !== c) window.__cls.push(c); }).observe(document, { attributes: true, subtree: true, attributeFilter: ['class'] });`;

let b = null;
// 一個瀏覽器（電腦或手機的大小）加上這一支檢查用的小工具
async function browser(width, height) {
  b = await open({ url: BASE + '/', width, height, wait: 1500, init: SPY });
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  const api = (path) => run(`const r = await fetch(${JSON.stringify(path)}); return { status: r.status, data: await r.json().catch(() => null) };`);
  const canvasReady = () => until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w.document.querySelectorAll('.plan:not(.is-skel)').length > 0 && !!w.document.querySelector('#pe'); } catch (e) { return false; } })()`, 15000);
  // 打開頁面編輯器（已經在後台時只差 # 不會重新載入，要真的重新載入）
  const openEditor = async () => { await run(`setTimeout(() => { if (location.pathname.endsWith('/studio.html')) { location.hash = '#/page'; location.reload(); } else location.href = ${JSON.stringify(BASE + '/studio.html#/page')}; }, 0); return true;`).catch(() => {}); await b.sleep(500); await until(`document.querySelector('#pg-form') && document.querySelector('#pg-frame')`, 15000); await canvasReady(); await b.sleep(900); };
  // 等過場結束、手機上等設定那一張停下來再量位置（過場進行中按下去會落在整頁上；那一張滑的時候量到的位置不能用）
  const calm = async () => { await until(`!document.documentElement.matches(':active-view-transition')`, 3000); await until(`(() => { const i = document.querySelector('#pg-insp'); if (!i) return true; const a = document.activeElement, typing = !!a && !!a.closest('#pg-insp') && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['color', 'file'].includes(a.type))); return !i.dataset.moving && !(i.dataset.auto && !typing); })()`, 5000); await b.sleep(150); };
  const center = async (sel) => { await calm(); return run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`); };
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const view = () => run(`const el = document.querySelector('#pg-body'); return el ? [el.dataset.view, document.querySelector('#pg-title').textContent, !!document.querySelector('#pg-back')] : null;`);
  const viewIs = (v, title, ms = 5000) => until(`document.querySelector('#pg-body')?.dataset.view === ${JSON.stringify(v)} && document.querySelector('#pg-title').textContent === ${JSON.stringify(title)}`, ms);
  const toRoot = async () => { if ((await view())[0] === 'root') return true; await press('#pg-back'); const good = await viewIs('root', '結構'); await calm(); return good; };
  const openItem = async (key, title) => { await toRoot(); await press(`[data-pg="open:${key}"]`); const good = await until(`document.querySelector('#pg-body')?.dataset.view === ${JSON.stringify(key.split(':')[0])}${title ? ` && document.querySelector('#pg-title').textContent === ${JSON.stringify(title)}` : ''}`, 5000); await calm(); return good; };
  // 在一格欄位裡打字（設成新的內容，再發出「內容變了」）
  const type = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  const blur = () => run(`if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return true;`);
  // 畫布（嵌在裡面的小頁面）
  const canvas = (js) => run(`const w = document.querySelector('#pg-frame')?.contentWindow; if (!w || !w.document.body) return null; return w.eval(${JSON.stringify(`(() => { ${js} })()`)});`);
  const canvasHas = (js, ms = 8000) => until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w && w.eval(${JSON.stringify(`(() => { return (${js}); })()`)}); } catch (e) { return false; } })()`, ms);
  // 畫布裡某個東西 → 這一頁的座標（畫布是縮小過的；先在畫布裡捲好再量外框）。at：點它的哪裡（0～1，預設正中間）
  const cvAt = (sel, n = 0, at = [0.5, 0.5]) => run(`const f = document.querySelector('#pg-frame'); const el = f.contentDocument.querySelectorAll(${JSON.stringify(sel)})[${n}]; if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const e = el.getBoundingClientRect(), o = f.getBoundingClientRect(), s = o.width / f.offsetWidth; return [Math.round(o.left + (e.left + e.width * ${at[0]}) * s), Math.round(o.top + (e.top + e.height * ${at[1]}) * s)];`);
  const cvPress = async (sel, n = 0, at) => { await calm(); const p = await cvAt(sel, n, at); if (!p) return false; await b.sleep(150); await b.click(p[0], p[1]); return true; };
  // 畫布上空白的地方（內容左邊的留白，在第一個區塊旁邊）
  const cvBlank = async () => { await calm(); const p = await run(`const f = document.querySelector('#pg-frame'), el = f.contentDocument.querySelector('.cblk'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const o = f.getBoundingClientRect(), s = o.width / f.offsetWidth, e = el.getBoundingClientRect(); return [Math.round(o.left + 5 * s), Math.round(o.top + (e.top + Math.min(e.height, 80) / 2) * s)];`); await b.sleep(150); await b.click(p[0], p[1]); };
  // 畫布上的版面：每一列每一欄有哪些區塊（例如 ['about+level', 'text | pics']）
  const shape = () => canvas(`return [...document.querySelectorAll('.cpage__row')].map((r) => [...r.querySelectorAll(':scope > .cpage__cell')].map((c) => [...c.querySelectorAll(':scope > .cblk')].map((x) => x.className.replace('cblk cblk--', '').replace(' is-dragged', '').replace(' has-bg', '')).join('+')).join(' | '));`);
  const shapeIs = async (want, ms = 6000) => { for (let t = 0; t < ms; t += 150) { if (same(await shape(), want)) return true; await b.sleep(150); } return false; };
  // 畫布上選取的樣子：{ ring 有沒有外框, bar 有沒有小工具列, name 小工具列寫的種類, off 哪幾顆不能按 }
  const picked = () => canvas(`const ring = document.querySelector('.pe__ring'), bar = document.querySelector('.pe__bar'); return { ring: !ring.hidden, bar: !bar.hidden, name: bar.hidden ? '' : bar.querySelector('.pe__name').textContent, off: [...bar.querySelectorAll('[data-act]')].filter((x) => x.disabled).map((x) => x.dataset.act).join() };`);
  // 第一層清單上每一列的區塊名稱（例如 ['介紹+我的等級', '文字+圖片', '方案']）
  const list = () => run(`return [...document.querySelectorAll('#pg-rows > .pgl__item')].map((el) => [...el.querySelectorAll('[data-blk] b')].map((x) => x.textContent).join('+'));`);
  // 先等過場結束：過場進行中按下去會落在整頁上，抓不到把手
  const gripAt = async (i) => { await calm(); return gripNow(i); };
  const gripNow = (i) => run(`const el = document.querySelectorAll('#pg-rows > .pgl__item')[${i}], g = el.querySelector('[data-grip]').getBoundingClientRect(), r = el.getBoundingClientRect(); return { x: Math.round(g.left + g.width / 2), y: Math.round(g.top + g.height / 2), top: r.top, bottom: r.bottom };`);
  const finger = async (x1, y1, x2, y2, steps = 14) => { await b.touch('touchStart', x1, y1); for (let i = 1; i <= steps; i++) { await b.touch('touchMove', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps); await b.sleep(16); } await b.touch('touchEnd', x2, y2); };
  const pill = () => run(`const n = document.querySelector('#pg-note'); return n ? [n.dataset.state, n.dataset.save, n.textContent] : null;`);
  const saved = (ms = 8000) => until(`document.querySelector('#pg-note')?.dataset.save === 'saved' && document.querySelector('#pg-note').dataset.state === 'draft'`, ms);
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`, 4000);
  const hist = () => run(`return [document.querySelector('#pg-undo').disabled, document.querySelector('#pg-redo').disabled];`);
  const shot = async (name) => { if (!shotsDir) return; mkdirSync(shotsDir, { recursive: true }); await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(shotsDir, name + '.png')); };
  const clean = (label) => ok(`${label}：沒有程式錯誤`, b.errors.length === 0, b.errors.slice(0, 3));
  return { run, until, login, logout, api, openEditor, calm, center, press, view, viewIs, toRoot, openItem, type, blur, canvas, canvasHas, cvAt, cvPress, cvBlank, shape, shapeIs, picked, list, gripAt, finger, pill, saved, toastIs, hist, shot, clean };
}

try {
  const demo = await seed({ site: BASE, password: PASSWORD, page: true });
  const boss = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  const ROWS = ['about+level', 'text | pics', 'plans', 'picks', 'videos', 'button'];   // 示範資料發佈的那一份

  /* ==================== 電腦 1440×900 ==================== */
  let t = await browser(1440, 900);
  console.log('\n電腦：設定欄的兩層');
  ok('卡拉登入', (await t.login(DEMO.creator.email)) === 200);
  await t.openEditor();
  ok('一打開是第一層「結構」：頁首、每一列區塊、加區塊、顏色、版本；沒有「‹ 結構」', same(await t.view(), ['root', '結構', false]) && same(await t.list(), ['介紹+我的等級', '文字+圖片', '方案', '精選影片', '影片', '按鈕'])
    && same(await t.run(`return ['open:head', 'add-end', 'open:colors', 'open:versions'].map((k) => !!document.querySelector('#pg-list [data-pg="' + k + '"]'));`), [true, true, true, true]), [await t.view(), await t.list()]);
  const grp = await t.run(`const items = document.querySelectorAll('#pg-rows > .pgl__item'), g = items[1]; return { text: document.querySelector('#pg-rows').textContent.includes('文字：這個頻道在做什麼'), group: g.classList.contains('pgl__item--group'), name: g.querySelector('.pgl__gname').textContent, cols: g.querySelector('[data-name="pg-cols"] .is-on').dataset.value, ratio: !!g.querySelector('[data-name="pg-ratio"] .is-on'), cells: [...g.querySelectorAll('.pgl__col')].map((x) => x.textContent), single: !items[2].classList.contains('pgl__item--group') && !!items[2].querySelector('[data-grip]') };`);
  ok('清單上寫著種類與內容的前幾個字（文字：這個頻道在做什麼）；兩欄的那一列框成一組「這一列」，組上直接有欄數（現在是 2 欄）與欄寬；只有一個區塊的列是一行、前面有把手', grp.text && grp.group && grp.name === '這一列' && grp.cols === '2' && grp.ratio && same(grp.cells, ['第 1 欄', '第 2 欄']) && grp.single, grp);
  ok('沒有「頁面｜區塊」那一顆切換鈕了', (await t.run(`return !document.querySelector('[data-name="pg-tab"]');`)) === true);
  await t.run(`window.__cls.length = 0; return true;`);
  await t.press('[data-pg="open:head"]');
  ok('點「頁首」：進第二層（往右推進的過場），最上面是「‹ 結構」與「頁首」，下面是封面、頭像、名稱、一句話、介紹、連結', await t.viewIs('head', '頁首') && (await t.view())[2] === true && same(await t.run(`return window.__cls.slice();`), ['pg-fwd'])
    && same(await t.run(`return ['.pgpic--cover', '.pgpic--avatar', '[name=pname]', '[name=ptag]', '[name=pabout]', '#pg-links'].map((s) => !!document.querySelector('#pg-body ' + s));`), [true, true, true, true, true, true]), [await t.view(), await t.run(`return window.__cls.slice();`)]);
  await t.run(`window.__cls.length = 0; return true;`);
  await t.press('#pg-back');
  ok('按「‹ 結構」：回第一層（往左退回的過場）', await t.viewIs('root', '結構') && same(await t.run(`return window.__cls.slice();`), ['pg-back']), [await t.view(), await t.run(`return window.__cls.slice();`)]);
  ok('過場結束之後記號拿掉了', await t.until(`!/pg-(fwd|back|swap)/.test(document.documentElement.className)`, 3000));
  await t.press('[data-pg^="open:block:"][data-blk]');
  ok('在第一層點一行區塊：進那一塊的第二層，畫布選取它（外框與小工具列）', await t.until(`document.querySelector('#pg-body')?.dataset.view === 'block' && document.querySelector('#pg-title').textContent === '介紹'`) && await t.canvasHas(`!document.querySelector('.pe__ring').hidden && document.querySelector('.pe__name').textContent === '介紹'`), [await t.view(), await t.picked()]);
  await t.run(`window.__cls.length = 0; return true;`);
  await t.cvPress('.cblk--plans .sec__head');
  ok('在畫布上點另一塊：設定欄直接換成那一塊（舊的淡出、新的淡入）', await t.viewIs('block', '方案') && same(await t.run(`return window.__cls.slice();`), ['pg-swap']) && await t.canvasHas(`document.querySelector('.pe__name').textContent === '方案'`), [await t.view(), await t.run(`return window.__cls.slice();`)]);
  ok('「方案」區塊：說明加一顆真的可以按的「去方案頁」（連到 #/plans）', same(await t.run(`const a = document.querySelector('#pg-go-plans'); return a ? [a.tagName, a.getAttribute('href'), a.textContent] : null;`), ['A', '#/plans', '去方案頁']));
  await t.cvBlank();
  ok('點畫布的空白處：取消選取，設定欄回第一層', await t.viewIs('root', '結構') && await t.canvasHas(`document.querySelector('.pe__ring').hidden`), [await t.view(), await t.picked()]);
  t.clean('兩層切換');

  console.log('\n電腦：點畫布上的東西，帶到「頁首」對的那一格');
  await t.cvPress('.creator__name');
  ok('點名稱：進「頁首」，游標在名稱那一欄，那一格標出來；畫布上頁首有外框、沒有小工具列', await t.viewIs('head', '頁首') && await t.until(`document.activeElement?.name === 'pname' && document.querySelector('[data-focus="name"]').classList.contains('is-marked')`, 3000)
    && await t.canvasHas(`!document.querySelector('.pe__ring').hidden && document.querySelector('.pe__bar').hidden`), [await t.view(), await t.run(`return document.activeElement?.name;`), await t.picked()]);
  await t.blur();
  await t.cvPress('.cpage__cover', 0, [0.5, 0.25]);
  ok('點封面：標出封面那一格（看得到），其他格沒有標', await t.until(`document.querySelector('[data-focus="cover"]').classList.contains('is-marked') && document.querySelectorAll('#pg-body .is-marked').length === 1`, 3000)
    && (await t.run(`const r = document.querySelector('[data-focus="cover"]').getBoundingClientRect(), o = document.querySelector('#pg-body').getBoundingClientRect(); return r.top >= o.top - 1 && r.bottom <= o.bottom + 1;`)) === true, await t.run(`return [...document.querySelectorAll('#pg-body .is-marked')].map((x) => x.dataset.focus);`));
  await t.cvPress('.cpage__links a');
  ok('點連結：標出「連結」那一組（捲到看得到）', await t.until(`document.querySelector('[data-focus="links"]').classList.contains('is-marked') && document.querySelectorAll('#pg-body .is-marked').length === 1`, 3000)
    && (await t.run(`const r = document.querySelector('#pg-links').getBoundingClientRect(), o = document.querySelector('#pg-body').getBoundingClientRect(); return r.top >= o.top - 1 && r.top < o.bottom;`)) === true, await t.run(`return [...document.querySelectorAll('#pg-body .is-marked')].map((x) => x.dataset.focus);`));
  await t.cvPress('.cpage__tag');
  ok('點一句話：游標在一句話那一欄', await t.until(`document.activeElement?.name === 'ptag'`, 3000));
  await t.blur();
  await t.cvPress('.creator__avatar');
  ok('點頭像：標出頭像那一格', await t.until(`document.querySelector('[data-focus="avatar"]').classList.contains('is-marked')`, 3000));
  t.clean('畫布 → 頁首');

  console.log('\n電腦：「介紹」區塊直接是輸入框');
  await t.cvPress('.cblk--about');
  ok('點畫布上的介紹：進「介紹」區塊，裡面直接是介紹的輸入框（內容是現在的介紹）', await t.viewIs('block', '介紹') && (await t.run(`const f = document.querySelector('#pg-bform [name=pabout]'); return !!f && f.tagName === 'TEXTAREA' && f.value.startsWith('一個人帶著相機到處走');`)) === true, await t.view());
  await t.type('#pg-bform [name=pabout]', '在區塊裡改的介紹。');
  ok('在那裡改：畫布的介紹跟著變', await t.canvasHas(`document.querySelector('.cblk--about .creator__about')?.textContent === '在區塊裡改的介紹。'`));
  ok('狀態膠囊：還沒存進後台時寫「儲存中…」（data-save 是 saving）', same((await t.pill()).slice(1), ['saving', '儲存中…']), await t.pill());
  ok('存好之後寫「已存成草稿 · 有 1 處還沒發佈」（data-save 是 saved，data-state 是 draft）', await t.saved() && same(await t.pill(), ['draft', 'saved', '已存成草稿 · 有 1 處還沒發佈']), await t.pill());
  await t.blur();
  await t.openItem('head');
  ok('「頁首」裡的介紹是同一份：也變成剛才改的', (await t.run(`return document.querySelector('#pg-head [name=pabout]').value;`)) === '在區塊裡改的介紹。');
  await t.type('#pg-head [name=pabout]', '在頁首改回來的介紹。');
  ok('在「頁首」改：畫布上的介紹區塊也跟著變', await t.canvasHas(`document.querySelector('.cblk--about .creator__about')?.textContent === '在頁首改回來的介紹。'`) && await t.saved());
  await t.blur();
  t.clean('介紹');

  console.log('\n電腦：第二層最下面的上移、下移、複製、刪除，和畫布小工具列一樣');
  await t.cvPress('.cblk--picks .sec__head');
  await t.viewIs('block', '精選影片');
  await t.canvasHas(`document.querySelector('.pe__name').textContent === '精選影片'`);
  const offOf = () => t.run(`return [...document.querySelectorAll('#pg-bacts [data-pg]')].filter((x) => x.disabled).map((x) => x.dataset.pg.slice(4)).join();`);
  ok('四顆大按鈕：上移、下移、複製、刪除；不能按的和畫布小工具列同一批', same(await t.run(`return [...document.querySelectorAll('#pg-bacts [data-pg]')].map((x) => x.textContent);`), ['上移', '下移', '複製', '刪除']) && (await offOf()) === (await t.picked()).off, [await offOf(), await t.picked()]);
  await t.press('[data-pg="blk:down"]');
  const downByPane = ['about+level', 'text | pics', 'plans', 'videos', 'picks', 'button'];
  ok('按設定欄的「下移」：和下面那一列對調，還選著它', await t.shapeIs(downByPane) && same((await t.view()).slice(0, 2), ['block', '精選影片']), await t.shape());
  await t.press('[data-pg="blk:up"]');
  ok('按設定欄的「上移」：回到原本的位置', await t.shapeIs(ROWS), await t.shape());
  await t.cvPress('.pe__bar [data-act="down"]');
  ok('按畫布小工具列的「下移」：結果和設定欄那一顆一樣', await t.shapeIs(downByPane), await t.shape());
  await t.cvPress('.pe__bar [data-act="up"]');
  await t.shapeIs(ROWS);
  await t.cvPress('.cblk--about');
  await t.viewIs('block', '介紹');
  await t.canvasHas(`document.querySelector('.pe__name').textContent === '介紹'`);
  ok('「介紹」一頁只能一個：設定欄的「複製」和小工具列的「複製」都不能按（兩邊不能按的是同一批）', (await offOf()) === (await t.picked()).off && (await offOf()).split(',').includes('dup'), [await offOf(), await t.picked()]);
  await t.cvPress('.cblk--button');
  await t.viewIs('block', '按鈕');
  await t.press('[data-pg="blk:dup"]');
  const TWO = [...ROWS.slice(0, 5), 'button+button'];
  ok('按設定欄的「複製」：它下面多一個一樣的區塊，選著新的那一個', await t.shapeIs(TWO) && same((await t.view()).slice(0, 2), ['block', '按鈕']) && await t.canvasHas(`document.querySelectorAll('.cblk--button')[1].getBoundingClientRect().top - 12 < document.querySelector('.pe__ring').getBoundingClientRect().top + 12 && !document.querySelector('.pe__ring').hidden`), await t.shape());
  await t.press('[data-pg="blk:del"]');
  ok('按設定欄的「刪除」：那一塊不見了，設定欄回第一層，提示帶一顆「復原」（6 秒）', await t.shapeIs(ROWS) && await t.viewIs('root', '結構') && await t.toastIs('已刪除「按鈕」') && (await t.run(`return document.querySelector('.toast.pgundo [data-pg="undo"]')?.textContent;`)) === '復原', [await t.shape(), await t.view()]);
  await t.press('.toast.pgundo [data-pg="undo"]');
  ok('按提示上的「復原」：剛刪的那一塊回來了', await t.shapeIs(TWO), await t.shape());
  await t.cvPress('.cblk--button', 1);
  await t.viewIs('block', '按鈕');
  await t.cvPress('.pe__bar [data-act="del"]');
  ok('用畫布小工具列刪掉它：結果一樣（回到六列、設定欄回第一層）', await t.shapeIs(ROWS) && await t.viewIs('root', '結構'), [await t.shape(), await t.view()]);
  await t.run(`document.querySelectorAll('.toast').forEach((x) => x.remove()); return true;`);
  await t.saved();
  t.clean('四顆大按鈕');

  console.log('\n電腦：第一層用把手拖著換順序');
  let a = await t.gripAt(2), z = await t.gripAt(3);
  await b.drag(a.x, a.y, a.x, a.y + (z.bottom - a.bottom) + 4, 16);
  const moved = ['about+level', 'text | pics', 'picks', 'plans', 'videos', 'button'];
  ok('用滑鼠抓著「方案」的把手往下拖過「精選影片」：清單與畫布都換了順序，自動存', await t.until(`JSON.stringify([...document.querySelectorAll('#pg-rows > .pgl__item')].map((el) => el.querySelector('[data-blk] b').textContent).slice(2, 4)) === '["精選影片","方案"]'`, 4000) && await t.shapeIs(moved) && await t.saved(), [await t.list(), await t.shape()]);
  ok('放開之後清單上沒有留下位移或「正在拖」的樣子', (await t.run(`return [...document.querySelectorAll('#pg-rows > .pgl__item')].every((el) => !el.style.translate && !el.classList.contains('is-drag')) && !document.querySelector('#pg-rows').dataset.sorting;`)) === true);
  a = await t.gripAt(4); z = await t.gripAt(2);
  await t.finger(a.x, a.y, a.x, a.y - (a.top - z.top) - 4);
  const moved2 = ['about+level', 'text | pics', 'videos', 'picks', 'plans', 'button'];
  ok('用手指抓著「影片」的把手往上拖過兩列：排到「精選影片」前面', await t.shapeIs(moved2) && same((await t.list()).slice(2, 5), ['影片', '精選影片', '方案']) && await t.saved(), [await t.list(), await t.shape()]);
  a = await t.gripAt(1);
  await b.drag(a.x, a.y, a.x, a.y + 12, 6);
  await b.sleep(600);
  ok('拖一點點就放開（沒有過別人的中線）：放回原位，順序沒有變', await t.shapeIs(moved2) && same((await t.list())[1], '文字+圖片'), await t.list());
  await t.press('#pg-publish');
  ok('發佈', await t.toastIs('已發佈') && await t.until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await t.pill());
  const live = (await t.api('/api/creators/' + demo.creatorId)).data;
  ok('觀眾拿到的頁面是新的順序', same(live.page.rows.map((r) => r.cells.map((c) => c.map((x) => x.type).join('+')).join(' | ')), moved2), live.page && live.page.rows.map((r) => r.cells.flat().map((x) => x.type).join('+')));
  t.clean('拖曳換順序');

  console.log('\n電腦：復原與重做');
  await t.openEditor();
  ok('剛打開：復原、重做都不能按', same(await t.hist(), [true, true]), await t.hist());
  await t.cvPress('.cblk--text .ctext__title');
  await t.viewIs('block', '文字');
  await t.type('[name="b:title"]', '改');
  await t.type('[name="b:title"]', '改過的標題');
  ok('改字：畫布跟著變；「復原」可以按了', await t.canvasHas(`document.querySelector('.ctext__title').textContent === '改過的標題'`) && same(await t.hist(), [false, true]), await t.hist());
  await t.blur();
  await t.press('#pg-undo');
  ok('按「復原」：連續打的那幾個字算一步，一次回到原本的標題（欄位與畫布都是）；「重做」可以按了', await t.canvasHas(`document.querySelector('.ctext__title').textContent === '這個頻道在做什麼'`) && await t.until(`document.querySelector('[name="b:title"]')?.value === '這個頻道在做什麼'`, 3000) && same(await t.hist(), [true, false]), [await t.hist(), await t.run(`return document.querySelector('[name="b:title"]')?.value;`)]);
  await t.press('#pg-redo');
  ok('按「重做」：又變成改過的標題；之後照常自動存', await t.canvasHas(`document.querySelector('.ctext__title').textContent === '改過的標題'`) && await t.saved() && same(await t.hist(), [false, true]), [await t.hist(), await t.pill()]);
  await t.toRoot();
  await t.press('#pg-add-block');
  await t.until(`document.querySelector('#pg-pop')`, 4000);
  await b.sleep(450);
  await t.press('#pg-pop [data-pg="add:line"]');
  ok('按第一層的「加區塊」、挑「分隔線」：加在最後，進到它的第二層', await t.shapeIs([...moved2, 'line']) && await t.viewIs('block', '分隔線'), [await t.shape(), await t.view()]);
  await t.press('#pg-undo');
  ok('復原（加區塊）：那一塊不見了，設定欄回第一層', await t.shapeIs(moved2) && await t.viewIs('root', '結構'), [await t.shape(), await t.view()]);
  await t.press('#pg-redo');
  ok('重做：又加回來', await t.shapeIs([...moved2, 'line']), await t.shape());
  await t.cvPress('.cblk--line');
  await t.viewIs('block', '分隔線');
  await t.press('[data-pg="blk:del"]');
  await t.shapeIs(moved2);
  await t.run(`document.querySelectorAll('.toast').forEach((x) => x.remove()); return true;`);
  await t.press('#pg-undo');
  ok('復原（刪區塊）：剛刪的分隔線回來了', await t.shapeIs([...moved2, 'line']), await t.shape());
  await t.toRoot();
  a = await t.gripAt(5); z = await t.gripAt(6);
  await b.drag(a.x, a.y, a.x, a.y + (z.bottom - a.bottom) + 4, 12);
  ok('（把「按鈕」拖到「分隔線」下面）', await t.shapeIs([...moved2.slice(0, 5), 'line', 'button']), await t.shape());
  await b.sleep(400);
  await t.run(`if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })); return true;`);
  ok('按鍵盤的 ⌘Z（游標不在輸入欄裡）：換順序那一步復原了，清單也回到原本的順序', await t.shapeIs([...moved2, 'line']) && await t.until(`[...document.querySelectorAll('#pg-rows > .pgl__item')].at(-1).textContent.includes('分隔線')`, 3000), [await t.shape(), await t.list()]);
  await t.run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })); return true;`);
  ok('按 ⇧⌘Z：重做', await t.shapeIs([...moved2.slice(0, 5), 'line', 'button']), await t.shape());
  await t.openItem('head');
  const tagWas = await t.run(`return document.querySelector('[name=ptag]').value;`);
  await t.run(`const el = document.querySelector('[name=ptag]'); el.focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })); return true;`);
  await b.sleep(500);
  ok('游標在輸入欄裡的時候按 ⌘Z：不動草稿（那是欄位自己的復原）', await t.shapeIs([...moved2.slice(0, 5), 'line', 'button']) && (await t.run(`return document.querySelector('[name=ptag]').value;`)) === tagWas, await t.shape());
  await t.blur();
  ok('復原、重做之後自動存好', await t.saved(), await t.pill());
  t.clean('復原與重做');

  console.log('\n電腦：顏色旁邊的對比、直接打色碼');
  await t.openItem('colors', '顏色');
  const ratios = () => t.run(`return ['bg', 'ink', 'accent'].map((k) => { const el = document.querySelector('#pg-r-' + k); return [el.textContent, el.classList.contains('is-bad')]; });`);
  let rt = await ratios();
  ok('每個顏色旁邊寫著對比：文字、強調色各自和背景比，都是「可以」；色碼是可以打字的欄位', /^對比 \d+\.\d : 1　可以$/.test(rt[1][0]) && !rt[1][1] && /^對比 \d+\.\d : 1　可以$/.test(rt[2][0]) && !rt[2][1] && same(await t.run(`return ['bg', 'ink', 'accent'].map((k) => document.querySelector('[name="h:' + k + '"]').value);`), ['#0f1b2b', '#f3efe6', '#e8b86d']), rt);
  await t.type('[name="h:ink"]', '#2a3a4d');
  rt = await ratios();
  ok('把文字的色碼打成和背景很近的顏色：畫布馬上換；旁邊馬上寫「太接近」（紅的），不用等停手', /^對比 1\.\d : 1　太接近$/.test(rt[1][0]) && rt[1][1] && await t.canvasHas(`document.querySelector('.cpage').getAttribute('style').includes('--pg-ink:42, 58, 77')`) && (await t.run(`return document.querySelector('[name="c:ink"]').value;`)) === '#2a3a4d', rt);
  ok('停手之後：畫布上方那一條寫出存不進去的原因，同一句也緊跟在「文字」那個顏色下面；膠囊寫「有地方要改」', await t.until(`!document.querySelector('#pg-err').hidden && document.querySelector('#pg-err').textContent.startsWith('字會看不清楚')`, 4000) && await t.until(`!document.querySelector('#pg-m-ink').hidden && document.querySelector('#pg-m-ink').textContent === document.querySelector('#pg-err').textContent && document.querySelector('#pg-m-accent').hidden`, 3000)
    && same(await t.pill(), ['problem', 'error', '有地方要改']), [await t.pill(), await t.run(`return [document.querySelector('#pg-err').textContent, document.querySelector('#pg-m-ink').textContent];`)]);
  await t.blur();
  await t.toRoot();
  await t.press('#pg-note');
  ok('按膠囊「有地方要改」：帶回「顏色」', await t.viewIs('colors', '顏色'), await t.view());
  await t.type('[name="h:ink"]', '#zz');
  ok('打了不是色碼的字：旁邊提示色碼要怎麼寫，顏色不會被換掉', await t.until(`!document.querySelector('#pg-m-ink').hidden && document.querySelector('#pg-m-ink').textContent.startsWith('色碼要像 #1a2b3c')`, 2000) && (await t.run(`return document.querySelector('[name="c:ink"]').value;`)) === '#2a3a4d', await t.run(`return document.querySelector('#pg-m-ink').textContent;`));
  await t.type('[name="h:ink"]', 'F3EFE6');
  rt = await ratios();
  ok('打對了（大寫、沒有 # 也可以）：提示與原因都收起來，對比回到「可以」，自動存', await t.until(`document.querySelector('#pg-m-ink').hidden && document.querySelector('#pg-err').hidden`, 3000) && /可以$/.test(rt[1][0]) && !rt[1][1] && (await t.run(`return document.querySelector('[name="c:ink"]').value;`)) === '#f3efe6' && await t.saved(), [rt, await t.pill()]);
  await t.blur();
  await t.type('[name="h:accent"]', '#16263a');
  rt = await ratios();
  ok('強調色打成和背景很近：它旁邊寫「太接近」，文字那一個還是「可以」', /太接近$/.test(rt[2][0]) && rt[2][1] && /可以$/.test(rt[1][0]), rt);
  await t.blur();
  await t.press('[data-pg="theme:sea"]');
  ok('按回「深海」：三個色碼與對比都換回來', await t.until(`document.querySelector('[name="h:accent"]').value === '#e8b86d' && !document.querySelector('#pg-r-accent').classList.contains('is-bad')`, 3000) && await t.saved(), await ratios());
  t.clean('顏色');

  console.log('\n電腦：圖片區塊換順序、膠囊帶到出錯的那一格');
  await t.cvPress('.cblk--pics img');
  await t.viewIs('block', '圖片');
  const caps = () => t.canvas(`return [...document.querySelectorAll('.cblk--pics figcaption')].map((x) => x.textContent.slice(0, 2));`);
  const first = await caps();
  await t.press('[data-pg="pic-down:0"]');
  ok('圖片區塊每一張有「往前」「往後」：把第一張往後，畫布上兩張對調', await t.until(`document.querySelectorAll('#pg-bform [data-pg^="pic-up:"]').length === 2`) && await (async () => { for (let i = 0; i < 20; i++) { if (same(await caps(), [first[1], first[0]])) return true; await b.sleep(150); } return false; })(), [first, await caps()]);
  ok('第一張的「往前」、最後一張的「往後」不能按', same(await t.run(`return [document.querySelector('[data-pg="pic-up:0"]').disabled, document.querySelector('[data-pg="pic-down:0"]').disabled, document.querySelector('[data-pg="pic-up:1"]').disabled, document.querySelector('[data-pg="pic-down:1"]').disabled];`), [true, false, false, true]));
  await t.openItem('head');
  const nameWas = await t.run(`return document.querySelector('[name=pname]').value;`);
  await t.type('[name=pname]', '');
  await t.until(`document.querySelector('#pg-note').dataset.state === 'problem' && !document.querySelector('#pg-err').hidden`, 4000);
  await t.blur();
  await t.toRoot();
  await t.press('#pg-note');
  ok('名稱清空之後按膠囊「有地方要改」：帶到「頁首」，游標在名稱那一欄', await t.viewIs('head', '頁首') && await t.until(`document.activeElement?.name === 'pname'`, 3000), [await t.view(), await t.run(`return document.activeElement?.name;`)]);
  await t.type('[name=pname]', nameWas);
  ok('改回來：膠囊不再是「有地方要改」，存好了', await t.saved() || (await t.pill())[1] === 'saved', await t.pill());
  await t.blur();
  await t.shot('editor-desktop');
  t.clean('圖片換順序、膠囊');
  b.close();

  /* ==================== 手機 390×844 ==================== */
  const W = 390, H = 844, TOOL = 56, PEEK = 76;
  t = await browser(W, H);
  console.log('\n手機：底部工具列與設定那一張的三段高度');
  ok('卡拉登入', (await t.login(DEMO.creator.email)) === 200);
  await t.openEditor();
  const sheet = () => t.run(`const i = document.querySelector('#pg-insp'), r = i.getBoundingClientRect(), s = document.querySelector('#pg-stage').getBoundingClientRect(); return { detent: i.dataset.detent, top: Math.round(r.top), bottom: Math.round(r.bottom), stageBottom: Math.round(s.bottom) };`);
  const detentIs = async (d) => { const good = await t.until(`document.querySelector('#pg-insp').dataset.detent === ${JSON.stringify(d)} && !document.querySelector('#pg-insp').dataset.moving`, 4000); await b.sleep(200); return good; };
  const grab = () => t.run(`const r = document.querySelector('#pg-grab').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const HALF = Math.round(H * 0.52), FULL = Math.round(H * 0.88);
  const tools = await t.run(`const bar = document.querySelector('#pg-tools'), r = bar.getBoundingClientRect(), bs = [...bar.querySelectorAll('button')]; return { top: Math.round(r.top), bottom: Math.round(r.bottom), names: bs.map((x) => x.textContent), minH: Math.min(...bs.map((x) => Math.round(x.getBoundingClientRect().height))), dock: getComputedStyle(document.querySelector('#sdock')).display, h1: getComputedStyle(document.querySelector('#view .head h1')).display };`);
  ok('底部固定一條工具列四顆：結構、區塊、顏色、更多（至少 44 高）；沒有後台的底部五格；編輯器自己的「頁面」標題在手機上不顯示', tools.bottom === H && tools.top === H - TOOL && same(tools.names, ['結構', '區塊', '顏色', '更多']) && tools.minH >= 44 && tools.dock === 'none' && tools.h1 === 'none', tools);
  ok('標題那一行只有狀態膠囊、「預覽草稿」（眼睛）、「發佈」，都在畫面裡', same(await t.run(`return [...document.querySelectorAll('#view .head > *')].filter((x) => getComputedStyle(x).display !== 'none' && x.getBoundingClientRect().width > 0).map((x) => x.id || x.className);`), ['pg-note', 'grow', 'pg-preview', 'pg-publish'])
    && (await t.run(`return [...document.querySelectorAll('#pg-note, #pg-preview, #pg-publish')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) && document.querySelector('#pg-preview').getAttribute('aria-label') === '預覽草稿' && Math.round(document.querySelector('#pg-preview').getBoundingClientRect().height) >= 44;`)) === true, await t.run(`return [...document.querySelectorAll('#view .head > *')].map((x) => x.id || x.className);`));
  let sh = await sheet();
  ok('設定那一張一開始只露出把手與最上面那一條（76 高），在工具列的上面；畫布一直到它的上緣', sh.detent === 'peek' && sh.bottom === H - TOOL && sh.top === H - TOOL - PEEK && Math.abs(sh.stageBottom - sh.top) <= 1, sh);
  let g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] - 240);
  await detentIs('half');
  sh = await sheet();
  ok('用手指把把手往上拖：落在「一半」（上緣在畫面的 48%），畫布縮到它的上緣', sh.detent === 'half' && sh.top === H - HALF && Math.abs(sh.stageBottom - sh.top) <= 1, sh);
  g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] - 290);
  await detentIs('full');
  sh = await sheet();
  ok('再往上拖：落在「接近全螢幕」（上緣在畫面的 12%）', sh.detent === 'full' && sh.top === H - FULL, sh);
  ok('拉到最高時裡面的清單捲得到最後一項（「版本」那一行看得到）', (await t.run(`const el = document.querySelector('[data-pg="open:versions"]'); el.scrollIntoView({ block: 'end', behavior: 'instant' }); const r = el.getBoundingClientRect(); return r.bottom <= ${H - TOOL} + 1 && r.top > 0;`)) === true);
  g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] + 280);
  await detentIs('half');
  sh = await sheet();
  ok('往下拖：回到「一半」', sh.detent === 'half' && sh.top === H - HALF, sh);
  ok('一半的時候裡面的內容也捲得到底（最後一項在工具列的上面）', (await t.run(`const el = document.querySelector('[data-pg="open:versions"]'); el.scrollIntoView({ block: 'end', behavior: 'instant' }); const r = el.getBoundingClientRect(); return r.bottom <= ${H - TOOL} + 1 && r.top > ${H - HALF};`)) === true);
  g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] + 260);
  await detentIs('peek');
  sh = await sheet();
  ok('再往下拖：收到只露出一條，畫布回到原本的高度', sh.detent === 'peek' && sh.top === H - TOOL - PEEK && Math.abs(sh.stageBottom - sh.top) <= 1, sh);
  g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] - 20, 4);
  await b.sleep(900);
  ok('只拖一點點：滑回原本那一段', (await sheet()).detent === 'peek' && (await sheet()).top === H - TOOL - PEEK, await sheet());
  // 滑到一半再抓住：先往上甩，還沒停就按住往下拖
  g = await grab();
  await t.finger(g[0], g[1], g[0], g[1] - 240, 8);
  await b.sleep(100);
  const mid = await grab();
  await b.touch('touchStart', mid[0], mid[1] + 6);
  await b.sleep(60);
  const held1 = await grab();
  await b.sleep(300);
  const held2 = await grab();
  await b.touch('touchEnd', mid[0], mid[1] + 6);
  ok('滑到一半的時候按住把手：它停在那裡（不會自己滑完），還沒到「一半」那一段', Math.abs(held2[1] - held1[1]) <= 1 && held1[1] > H - HALF + 30 && held1[1] < H - TOOL - PEEK, [mid, held1, held2]);
  await b.sleep(900);
  await t.press('[data-pg="tool:root"]');
  await detentIs('half');
  ok('按工具列的「結構」：設定那一張回第一層並拉到一半', same((await t.view()).slice(0, 2), ['root', '結構']) && (await sheet()).detent === 'half', [await t.view(), await sheet()]);
  const fits1 = await t.run(`return ${FITS};`);
  ok('整頁沒有超出畫面', fits1.page <= fits1.screen && !fits1.out.length, fits1);
  await t.shot('editor-mobile-root');
  t.clean('三段高度');

  console.log('\n手機：打字時自動拉到最高、點畫布帶到設定');
  await t.cvPress('.cblk--text .ctext__title');
  ok('點畫布上的文字區塊：設定那一張是它的欄位（一半的高度）', await t.viewIs('block', '文字') && await detentIs('half'), [await t.view(), await sheet()]);
  await t.run(`document.querySelector('[name="b:title"]').focus(); return true;`);
  ok('游標進到輸入欄：自動拉到最高', await detentIs('full'), await sheet());
  await t.blur();
  ok('離開輸入欄：回到一半', await detentIs('half'), await sheet());
  await t.cvBlank();
  ok('點畫布的空白處：回第一層，收到只露出一條', await t.viewIs('root', '結構') && await detentIs('peek'), [await t.view(), await sheet()]);
  await t.cvPress('.creator__name');
  ok('點畫布上的名稱：進「頁首」，游標在名稱那一欄（所以拉到最高）', await t.viewIs('head', '頁首') && await t.until(`document.activeElement?.name === 'pname'`, 3000) && await detentIs('full'), [await t.view(), await sheet()]);
  await t.blur();
  await detentIs('half');
  t.clean('打字與點畫布');

  console.log('\n手機：「＋區塊」的方格、「更多」');
  await t.press('[data-pg="tool:root"]');
  await t.viewIs('root', '結構');
  await t.press('[data-pg="tool:add"]');
  await t.until(`document.querySelector('#pg-pop')`, 3000);
  await b.sleep(600);
  const grid = await t.run(`const p = document.querySelector('#pg-pop'), r = p.getBoundingClientRect(), tiles = [...p.querySelectorAll('.pgpop__item')], tr = tiles.map((x) => x.getBoundingClientRect());
    return { sheet: p.classList.contains('pgpop--sheet'), bottom: Math.round(r.bottom), top: Math.round(r.top), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, labels: [...p.querySelectorAll('.pgpop__label')].map((x) => x.textContent), n: tiles.length, cols: new Set(tr.map((x) => Math.round(x.left))).size, minH: Math.min(...tr.map((x) => Math.round(x.height))), icons: tiles.every((x) => !!x.querySelector('svg')),
      off: tiles.filter((x) => x.disabled).map((x) => [x.querySelector('b').textContent, x.querySelector('span').textContent]), shade: !!document.querySelector('.pgshade'), note: p.querySelector('.pgpop__top p')?.textContent };`);
  ok('按工具列的「區塊」：從下面升起一張兩欄、帶圖示的方格（小標「內建」「自訂」，十一種，每一格至少 44 高），整張在畫面裡', !!grid && grid.sheet && grid.bottom === H && grid.inside && same(grid.labels, ['內建', '自訂']) && grid.n === 11 && grid.cols === 2 && grid.minH >= 44 && grid.icons && grid.shade, grid);
  ok('不能加的那幾種變淡並寫原因（介紹、方案、我的等級已經在頁面上）；沒有選區塊時寫「加在最後面」', same(grid.off, [['介紹', '已經在頁面上'], ['方案', '已經在頁面上'], ['我的等級', '已經在頁面上']]) && grid.note === '加在最後面', grid);
  await t.shot('editor-mobile-add');
  const before = await t.shape();
  await b.click(W / 2, 60);
  ok('點方格外面：關掉，沒有加任何東西', await t.until(`!document.querySelector('#pg-pop') && !document.querySelector('.pgshade:not(.is-out)')`, 3000) && same(await t.shape(), before));
  await b.sleep(400);
  await t.press('[data-pg="tool:add"]');
  await t.until(`document.querySelector('#pg-pop')`, 3000);
  await b.sleep(600);
  const topAt = await t.run(`const r = document.querySelector('#pg-pop .pgpop__top').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + 14)];`);
  await t.finger(topAt[0], topAt[1], topAt[0], topAt[1] + 220, 10);
  ok('抓著方格最上面往下拖：關掉', await t.until(`!document.querySelector('#pg-pop')`, 3000));
  await b.sleep(400);
  await t.press('[data-pg="tool:add"]');
  await t.until(`document.querySelector('#pg-pop')`, 3000);
  await b.sleep(600);
  await t.press('#pg-pop [data-pg="add:line"]');
  ok('沒有選區塊時挑「分隔線」：加在最後，設定那一張是它的設定', await t.shapeIs([...before, 'line']) && await t.viewIs('block', '分隔線'), await t.shape());
  await t.cvPress('.cblk--plans .sec__head');
  await t.viewIs('block', '方案');
  await t.press('[data-pg="tool:add"]');
  await t.until(`document.querySelector('#pg-pop')`, 3000);
  await b.sleep(600);
  const note2 = await t.run(`return document.querySelector('#pg-pop .pgpop__top p')?.textContent;`);
  await t.press('#pg-pop [data-pg="add:space"]');
  const at = before.indexOf('plans');
  ok('選著「方案」時挑「留白」：寫著「加在「方案」的下面」，新的區塊就在方案那一列的下面', note2 === '加在「方案」的下面' && await t.shapeIs([...before.slice(0, at + 1), 'space', ...before.slice(at + 1), 'line']), [note2, await t.shape()]);
  await t.press('[data-pg="tool:more"]');
  await t.until(`document.querySelector('#pg-more')`, 3000);
  await b.sleep(600);
  ok('按工具列的「更多」：升起一張清單——復原、重做、版本、看線上的頁面（每一行至少 44 高）；剛加過區塊所以「復原」可以按', same(await t.run(`return [...document.querySelectorAll('#pg-more .pgpop__row b')].map((x) => x.textContent);`), ['復原', '重做', '版本', '看線上的頁面'])
    && same(await t.run(`const rows = [...document.querySelectorAll('#pg-more .pgpop__row')]; return [Math.min(...rows.map((x) => Math.round(x.getBoundingClientRect().height))) >= 44, rows[0].disabled, rows[1].disabled, document.querySelector('#pg-more-live').getAttribute('href')];`), [true, false, true, 'creator.html?id=' + demo.creatorId]), await t.run(`return document.querySelector('#pg-more')?.textContent;`));
  await t.press('#pg-more [data-pg="undo-step"]');
  ok('在「更多」裡按「復原」：剛加的留白不見了；清單還開著，「重做」可以按了', await t.shapeIs([...before, 'line']) && same(await t.run(`const rows = [...document.querySelectorAll('#pg-more .pgpop__row')]; return rows.length ? [rows[1].disabled] : null;`), [false]), await t.shape());
  await t.press('#pg-more [data-pg="tool:versions"]');
  ok('按「版本」：清單關掉，設定那一張進「版本」（放棄草稿、之前發佈的版本）', await t.viewIs('versions', '版本') && await t.until(`!document.querySelector('#pg-more') && document.querySelector('#pg-discard') && document.querySelector('#pg-versions')`, 3000), await t.view());
  await t.press('[data-pg="tool:colors"]');
  ok('按工具列的「顏色」：設定那一張進「顏色」；每個顏色有色碼欄位與對比', await t.viewIs('colors', '顏色') && (await t.run(`return document.querySelectorAll('.pgcolor__hex').length === 3 && /^對比/.test(document.querySelector('#pg-r-ink').textContent);`)) === true, await t.view());
  await t.saved();
  const fits2 = await t.run(`return ${FITS};`);
  ok('整頁沒有超出畫面', fits2.page <= fits2.screen && !fits2.out.length, fits2);
  await t.shot('editor-mobile-colors');
  t.clean('方格與更多');

  console.log('\n手機：被業主鎖住');
  const lock = await boss('PUT', `/api/admin/club/creators/${demo.creatorId}/page/lock`, { locked: true, note: '封面不合規定，請換一張' });
  ok('（業主鎖住卡拉的頁面編輯）', lock.status === 200, lock.text && lock.text.slice(0, 120));
  await t.openEditor();
  const banner = await t.run(`const el = document.querySelector('#pg-banner #pg-locked'); if (!el) return null; const r = el.getBoundingClientRect(), s = document.querySelector('#pg-stage').getBoundingClientRect(), i = document.querySelector('#pg-insp'); return { text: el.textContent, seen: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, above: r.bottom <= s.top + 1, detent: i.dataset.detent, inSheet: !!el.closest('#pg-insp') };`);
  ok('業主的說明是畫布上方的一條：設定那一張收著也看得到（不在設定那一張裡），在畫布的上面、畫面裡', !!banner && banner.seen && banner.above && banner.detent === 'peek' && !banner.inSheet && banner.text.includes('業主暫時鎖住了這一頁的編輯') && banner.text.includes('封面不合規定，請換一張'), banner);
  ok('狀態膠囊寫「業主暫時鎖住了這一頁的編輯」，「發佈」與工具列的「區塊」不能按', same((await t.pill()), ['locked', '', '業主暫時鎖住了這一頁的編輯']) && same(await t.run(`return [document.querySelector('#pg-publish').disabled, document.querySelector('[data-pg="tool:add"]').disabled];`), [true, true]), await t.pill());
  const lockedCanvas = await t.canvas(`return { adds: document.querySelectorAll('.pe__add').length, bar: !document.querySelector('.pe__bar').hidden, ring: !document.querySelector('.pe__ring').hidden, cls: document.documentElement.classList.contains('pe-locked') };`);
  ok('鎖住時畫布上沒有「＋」、沒有小工具列', same(lockedCanvas, { adds: 0, bar: false, ring: false, cls: true }), lockedCanvas);
  await t.cvPress('.cblk--plans .sec__head');
  await b.sleep(900);
  ok('鎖住時點畫布上的區塊：不會選取（沒有外框與小工具列），設定那一張還是第一層', same(await t.picked(), { ring: false, bar: false, name: '', off: (await t.picked()).off }) && same((await t.view()).slice(0, 2), ['root', '結構']), [await t.picked(), await t.view()]);
  await t.press('[data-pg="tool:root"]');
  await detentIs('half');
  ok('鎖住時第一層沒有把手、沒有「加區塊」；點進區塊也沒有那四顆大按鈕', (await t.run(`return document.querySelectorAll('#pg-rows [data-grip]').length === 0 && !document.querySelector('#pg-add-block');`)) === true
    && await (async () => { await t.press('[data-pg^="open:block:"][data-blk]'); await t.until(`document.querySelector('#pg-body').dataset.view === 'block'`, 4000); return (await t.run(`return !document.querySelector('#pg-bacts');`)) === true; })());
  const fits3 = await t.run(`return ${FITS};`);
  ok('整頁沒有超出畫面', fits3.page <= fits3.screen && !fits3.out.length, fits3);
  await t.shot('editor-mobile-locked');
  t.clean('被鎖住');
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e && e.stack ? e.stack : e));
} finally {
  if (b) b.close();
  // 用一般的結束訊號：開發伺服器收到才會把聊天室、R2 的執行環境（workerd）一起收掉；強制結束會留下沒人管的 workerd（業主版-FR-026 段 2 對手檢查）。
  // 等它自己結束，5 秒還沒結束才強制結束
  const under = workerdUnder(server.pid);
  await new Promise((r) => { if (server.exitCode !== null || server.signalCode !== null) { r(); return; } const t = setTimeout(() => { server.kill('SIGKILL'); r(); }, 5000); server.once('exit', () => { clearTimeout(t); r(); }); server.kill('SIGTERM'); });
  ok(`關掉開發伺服器之後，它開的 workerd（聊天室、R2 的執行環境，這一次 ${under.length} 個）一個都沒留下`, (await stillAlive(under)).length === 0, { under, left: await stillAlive(under) });
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* 收不掉就留給系統清 */ }
}
console.log(fail ? `\n頁面編輯器：${fail} 項沒過（共 ${pass + fail} 項）` : `\n頁面編輯器：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
