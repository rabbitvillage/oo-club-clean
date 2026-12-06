// 版面的手機畫面檢查（業主版-FR-013 查核點 1～4）：390×844，自訂過版面的創作者頁、創作者後台的「版面」頁（含放封面與頭像、區塊的選取與上下移、加區塊）；
//   查核點 4：顏色（色票與三個顏色按得到、區塊的底色、深色與淺色的創作者頁每一段字都看得清楚、底部選單不受影響）
//   查核點 5：設定欄是從下面滑上來的一張（收著、滑上來、收下去、用拖的、點區塊自己滑上來）、草稿與版本、預覽那一頁
//   加 --frames 資料夾 會把「設定欄滑上來、收下去」的每一格存進去
// 用法：node tests/page-mobile.mjs            （加 --shots 會把畫面存到 Docs/preview/，檔名開頭是「業主版-手機-」）
// 每一頁都檢查：整頁沒有超出畫面（不會左右滑）、該按的東西按得到；畫布（嵌在「版面」頁裡的小頁面）裡面也一樣檢查。
// 做法和 tests/club-mobile.mjs 一樣：自己開一台開發伺服器（跟作業系統要沒人用的連接埠，暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料。不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, DEMO } from '../tools/club-seed.mjs';
import { PRESETS, blockBg } from '../backend/page-rules.js';
import { PAINTED, READ, RGB } from './fixtures/page-look.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const W = 390, H = 844;
// 業主版-FR-023：底部多一條工具列（56 高），設定那一張在它上面；收著的時候露出把手與最上面那一條（76 高）
const TOOL = 56, PEEK = 76;
const shots = process.argv.includes('--shots');
const framesDir = process.argv.includes('--frames') ? process.argv[process.argv.indexOf('--frames') + 1] : '';
const PREVIEW = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-page-mobile-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 業主版借用 APP 版的 PikPak 帳密（業主版-FR-012）：檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）。在頁面裡、畫布裡都用這一段
const FITS = `(() => ({ page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) }))()`;

let b = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  b = await open({ url: BASE + '/', width: W, height: H, dpr: shots ? 3 : 1, wait: 1500 });
  if (shots) mkdirSync(PREVIEW, { recursive: true });
  const run = (js) => b.run(js);
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(400); };
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  /* 設定欄在手機上是固定在畫面下方的一張（查核點 5）：平常只露出把手與「頁面／區塊」那一條，要按裡面的東西得先讓它滑上來 */
  // 設定欄與畫布現在的樣子
  const sheetNow = () => run(`const i = document.querySelector('#pg-insp'), g = document.querySelector('#pg-grab'); if (!i || !g) return null; const r = i.getBoundingClientRect(), s = document.querySelector('#pg-stage').getBoundingClientRect();
    return { open: i.classList.contains('is-open'), top: Math.round(r.top), height: Math.round(r.height), stageBottom: Math.round(s.bottom), stageH: Math.round(s.height), frameH: Math.round(document.querySelector('#pg-frame').getBoundingClientRect().height), expanded: g.getAttribute('aria-expanded'), vh: innerHeight, pageH: document.documentElement.scrollHeight };`);
  const grabAt = () => run(`const r = document.querySelector('#pg-grab').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const isOpen = () => run(`const i = document.querySelector('#pg-insp'); return !!i && i.classList.contains('is-open');`);
  // 按一下把手，等它滑完（滑上來之後畫布還要縮到它的上緣）
  // 設定那一張停在哪一段：peek 只露出一條、half 一半、full 接近全螢幕
  const detentNow = () => run(`return document.querySelector('#pg-insp')?.dataset.detent;`);
  const flip = async () => { await run(`if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return true;`); if ((await detentNow()) === 'full') { const g0 = await grabAt(); await b.click(g0[0], g0[1]); await until(`document.querySelector('#pg-insp').dataset.detent === 'half'`, 3000); await b.sleep(600); } const was = await isOpen(), g = await grabAt(); await b.click(g[0], g[1]); await until(`document.querySelector('#pg-insp').classList.contains('is-open') === ${!was}`, 3000); await b.sleep(800); };
  const openSheet = async () => { if (!(await run(`return !!document.querySelector('#pg-grab');`)) || await isOpen()) return; await flip(); };
  const closeSheet = async () => { if (await isOpen()) await flip(); };
  /* 設定欄是兩層（業主版-FR-023；原本是「頁面｜區塊」兩個分頁）：第一層「結構」，第二層是其中一項（頁首、某一個區塊、顏色、版本）。
     要動哪一項裡的東西，先進到那一項：openItem 打開某一項、toRoot 回第一層；center、press、type、files 會自己看要按的東西在哪一項（need） */
  const paneNow = () => run(`const el = document.querySelector('#pg-body'); return el ? el.dataset.view : null;`);
  const calm = async () => { await until(`!document.documentElement.matches(':active-view-transition')`, 3000); await b.sleep(150); };
  // 等設定那一張停下來：游標在輸入欄時它會自己拉到最高，離開輸入欄半秒後回到一半；滑的時候量到的位置不能用
  const rest = () => until(`(() => { const i = document.querySelector('#pg-insp'); if (!i) return true; const a = document.activeElement, typing = !!a && !!a.closest('#pg-insp') && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['color', 'file'].includes(a.type))); return !i.dataset.moving && !(i.dataset.auto && !typing); })()`, 5000);
  const rawCenter = async (sel) => { await rest(); return rawCenterNow(sel); };
  const rawCenterNow = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const toRoot = async () => { if ((await paneNow()) === 'root') return true; await openSheet(); await calm(); const c = await rawCenter('#pg-back'); if (!c) return false; await b.click(c[0], c[1]); const good = await until(`document.querySelector('#pg-body')?.dataset.view === 'root'`, 4000); await calm(); return good; };
  const openItem = async (key) => { if ((await paneNow()) === key) { await openSheet(); return true; } if (!(await toRoot())) return false; await openSheet(); const c = await rawCenter(`[data-pg="open:${key}"]`); if (!c) return false; await b.click(c[0], c[1]); const good = await until(`document.querySelector('#pg-body')?.dataset.view === ${JSON.stringify(key)}`, 4000); await calm(); await b.sleep(500); return good; };
  const PANE = [[/pname|ptag|pabout|pglink|pg-add-link|pg-links|pgpic|pg-file="?(cover|avatar)|"pick:|"drop:|add-link|del-link|llabel|lurl/, 'head'], [/pg-colors|pg-presets|theme:|name="?c:|pgcolor|pg-c-/, 'colors'], [/pg-discard|pg-versions|pg-history|restore:|pgver/, 'versions']];
  const need = async (sel) => { const hit = PANE.find(([re]) => re.test(sel)); if (hit && !(await run(`return !!document.querySelector(${JSON.stringify(sel)});`))) await openItem(hit[1]); };
  const files = async (sel, paths) => { await need(sel); return b.files(sel, paths); };
  // 一個東西的中心（先捲到看得到的地方）。它在設定欄裡的話，先進到它那一項、讓設定欄滑上來
  const center = async (sel) => {
    await need(sel);
    if (await run(`const el = document.querySelector(${JSON.stringify(sel)}); return !!(el && el.closest('#pg-body'));`)) await openSheet();
    await rest();
    return run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  };
  // 把一段過場錄下來（有給 --frames 才錄）
  const record = async (name, act, ms = 900) => {
    if (framesDir) await b.castStart();
    await act();
    await b.sleep(ms);
    if (!framesDir) return;
    const frames = await b.castStop();
    mkdirSync(framesDir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(join(framesDir, `${name}-${String(i).padStart(2, '0')}-${Math.round((f.t - frames[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64')));
  };
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const type = async (sel, value) => { await need(sel); return typeNow(sel, value); };
  const typeNow = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  const fitsOk = async (label) => { const f = await run(`return ${FITS};`); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  const canvas = (js) => run(`const w = document.querySelector('#pg-frame')?.contentWindow; if (!w || !w.document.body) return null; return w.eval(${JSON.stringify(`(() => { ${js} })()`)});`);
  const inside = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 ? true : [Math.round(r.left), Math.round(r.right)];`);
  const shot = async (name) => { if (!shots) return; await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, `業主版-手機-${name}.png`)); };

  /* ---------- 創作者後台的「版面」頁 ---------- */
  console.log('\n手機：創作者後台的「版面」頁（卡拉）');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  // 沒帶 # 時先開的是「總覽」（業主版-FR-023）：要看頁面編輯器，開 studio.html#/page
  await goto('/studio.html#/page');
  ok('手機的選單是上方一列（左邊「‹ 後台」、中間「頁面」），看得到；在「頁面」時沒有底部五格、側欄不顯示', await until(`document.querySelector('#pg-form') && document.querySelector('#pg-frame')`) && await run(`const s = document.querySelector('#sbar'), r = s.getBoundingClientRect(); return getComputedStyle(s).display !== 'none' && r.top === 0 && r.height < 80 && document.querySelector('#sbar-back').textContent.trim() === '後台' && document.querySelector('#sbar-title').textContent === '頁面' && getComputedStyle(document.querySelector('#sdock')).display === 'none' && getComputedStyle(document.querySelector('#side')).display === 'none';`), await run(`return [JSON.stringify(document.querySelector('#sbar').getBoundingClientRect()), document.querySelector('#sbar').textContent, getComputedStyle(document.querySelector('#sdock')).display];`));
  const lay = await run(`const st = document.querySelector('#pg-stage').getBoundingClientRect(), f = document.querySelector('#pg-frame'), i = document.querySelector('#pg-insp').getBoundingClientRect(); return { stage: [Math.round(st.left), Math.round(st.right), Math.round(st.top), Math.round(st.bottom)], frame: f.offsetWidth, inner: f.contentWindow.innerWidth, t: f.style.transform, insp: [Math.round(i.left), Math.round(i.right), Math.round(i.top)], seg: getComputedStyle(document.querySelector('[data-name="pg-device"]')).display };`);
  ok('畫布在上、設定欄在下，都在畫面裡', lay.stage[0] >= 0 && lay.stage[1] <= W && lay.insp[0] >= 0 && lay.insp[1] <= W && lay.insp[2] >= lay.stage[3], lay);
  ok('手機上畫布直接是手機的樣子（不縮放），不用「電腦／手機」的切換', lay.frame === lay.stage[1] - lay.stage[0] && lay.inner === lay.frame && lay.t === 'none' && lay.seg === 'none', lay);
  ok('「發佈」在畫面裡', (await inside('#pg-publish')) === true, await inside('#pg-publish'));
  await fitsOk('創作者後台：版面');
  ok('畫布畫出來了', await until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w.document.querySelectorAll('.plan:not(.is-skel)').length === 3; } catch (e) { return false; } })()`));
  const inFrame = await canvas(`return ${FITS};`);
  ok('畫布裡面：整頁沒有超出畫面', inFrame && inFrame.page <= inFrame.screen && !inFrame.out.length, inFrame);
  /* 設定欄：收著、滑上來、收下去、用拖的（查核點 5） */
  const same0 = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  let sh = await sheetNow();
  const seen0 = await run(`const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.height > 0; };
    return { grab: vis('#pg-grab'), tabs: vis('#pg-nav'), slot: vis('[data-pg="open:head"]'), title: document.querySelector('#pg-title').textContent, grabH: Math.round(document.querySelector('#pg-grab').getBoundingClientRect().height) };`);
  const toolBar = await run(`const t = document.querySelector('#pg-tools'), r = t.getBoundingClientRect(), bs = [...t.querySelectorAll('button')]; return { top: Math.round(r.top), bottom: Math.round(r.bottom), names: bs.map((x) => x.textContent), minH: Math.min(...bs.map((x) => Math.round(x.getBoundingClientRect().height))), inside: bs.every((x) => { const q = x.getBoundingClientRect(); return q.left >= 0 && q.right <= innerWidth; }) };`);
  ok('底部固定一條工具列四顆：結構、區塊、顏色、更多，都在畫面裡、至少 44 高', toolBar.bottom === H && toolBar.top === H - TOOL && same0(toolBar.names, ['結構', '區塊', '顏色', '更多']) && toolBar.minH >= 44 && toolBar.inside, toolBar);
  ok('設定那一張平常收在工具列的上面：只露出把手與寫著「結構」的那一條（76 高），裡面的清單在畫面外；畫布一直到它的上緣；整頁不用捲', !!sh && !sh.open && sh.expanded === 'false' && sh.top === H - TOOL - PEEK && Math.abs(sh.stageBottom - sh.top) <= 1 && sh.pageH <= sh.vh && seen0.grab && seen0.tabs && seen0.title === '結構' && seen0.slot === false, [sh, seen0]);
  const tall = sh.stageH;
  await b.sleep(400);
  const tabAt = await run(`const r = document.querySelector('#pg-title').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  await record('sheet-open', async () => { await b.click(tabAt[0], tabAt[1]); }, 1300);
  sh = await sheetNow();
  ok('按那一條（寫著「結構」）：設定欄滑上來，大約半個畫面高；畫布縮到它的上緣（小頁面跟著變矮）；清單的「頁首」那一行看得到了', sh.open && sh.expanded === 'true' && sh.top === H - TOOL - sh.height && sh.height >= 380 && sh.height <= 480 && Math.abs(sh.stageBottom - sh.top) <= 1 && sh.stageH < tall && sh.stageH >= 200 && sh.frameH === sh.stageH
    && (await run(`const r = document.querySelector('[data-pg="open:head"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight;`)) === true, sh);
  await fitsOk('創作者後台：版面（設定欄滑上來）');
  let g = await grabAt();
  await record('sheet-close', async () => { await b.click(g[0], g[1]); }, 1300);
  sh = await sheetNow();
  ok('按把手：收下去，畫布回到原本的高度', !sh.open && sh.expanded === 'false' && sh.top === H - TOOL - PEEK && sh.stageH === tall && sh.frameH === tall, sh);
  g = await grabAt();
  await b.drag(g[0], g[1], g[0], g[1] - 240);
  await b.sleep(1200);
  sh = await sheetNow();
  ok('把手往上拖：滑上來', sh.open && sh.top === H - TOOL - sh.height && sh.stageH < tall, sh);
  g = await grabAt();
  await b.drag(g[0], g[1], g[0], g[1] + 200);
  await b.sleep(1200);
  sh = await sheetNow();
  ok('把手往下拖：收下去', !sh.open && sh.top === H - TOOL - PEEK && sh.stageH === tall, sh);
  g = await grabAt();
  await b.drag(g[0], g[1], g[0], g[1] - 24);
  await b.sleep(1200);
  sh = await sheetNow();
  ok('只往上拖一點點（24）：不算數，滑回原本收著的位置', !sh.open && sh.top === H - TOOL - PEEK, sh);
  await type('[name=ptag]', '每週五晚上更新');
  const addAt = await center('#pg-add-link');
  await b.click(addAt[0], addAt[1]);
  ok('按「加一個連結」：多一列', await until(`document.querySelectorAll('.pglink').length === 1`, 3000), await run(`const el = document.querySelector('#pg-add-link'), r = el.getBoundingClientRect(), hit = document.elementFromPoint(${addAt[0]}, ${addAt[1]}); return { at: ${JSON.stringify(addAt)}, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], hit: hit ? hit.tagName + '.' + hit.className + '#' + hit.id : null, disabled: el.disabled, scrollY, innerHeight, rows: document.querySelectorAll('.pglink').length };`));
  await type('.pglink[data-link="0"] [name=llabel]', 'Instagram');
  await type('.pglink[data-link="0"] [name=lurl]', 'https://instagram.com/cara');
  await b.sleep(500);
  await press('#pg-add-link');
  await until(`document.querySelectorAll('.pglink').length === 2`);
  await type('.pglink[data-link="1"] [name=llabel]', 'YouTube');
  await type('.pglink[data-link="1"] [name=lurl]', 'https://youtube.com/@cara');
  ok('改一句話、加兩個連結：自動存成草稿', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft' && document.querySelector('#pg-note').textContent === '已存成草稿 · 有 2 處還沒發佈'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  ok('連結那幾列的欄位與「拿掉」都在畫面裡', (await run(`return [...document.querySelectorAll('.pglink > *')].every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.width > 30; });`)) === true);
  await fitsOk('創作者後台：版面（有連結之後）');

  /* 封面與頭像（查核點 2）：用和樣板同一張封面、同一張頭像 */
  const V04 = fileURLToPath(new URL('../site/media/v04.webp', import.meta.url)), V05 = fileURLToPath(new URL('../site/media/v05.webp', import.meta.url));
  const placed = (kind) => until(`!document.querySelector('.pgpic__pic.is-busy') && document.querySelector('.pgpic--${kind} .pgpic__side button') && document.querySelector('.pgpic--${kind} .pgpic__pic img')?.naturalWidth > 0`, 20000);
  await files('[data-pg-file="cover"]', [V04]);
  ok('放封面：格子換成這一張', await placed('cover'), await run(`return document.querySelector('.pgpic--cover')?.textContent.trim();`));
  await b.sleep(500);
  await files('[data-pg-file="avatar"]', [V05]);
  ok('放頭像：格子換成這一張', await placed('avatar'), await run(`return document.querySelector('.pgpic--avatar')?.textContent.trim();`));
  ok('兩個格子與「換一張」「拿掉」都在畫面裡', (await run(`return [...document.querySelectorAll('.pgpic__pic, .pgpic__side button')].every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.width > 20; });`)) === true);
  await b.sleep(700);   // 等放上頭像的過場結束：過場進行中，畫面上量到的會是整頁，不是按鈕
  const tap = await run(`const el = document.querySelector('[data-pg="drop:cover"]'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(), x = r.left + r.width / 2; return { text: Math.round(r.height), above: document.elementFromPoint(x, r.top - 8) === el, below: document.elementFromPoint(x, r.bottom + 6) === el, side: document.elementFromPoint(r.right + 5, r.top + r.height / 2) === el };`);
  ok('「拿掉」的字很小，可以按的範圍比字大一圈（上面多 8、下面多 6、旁邊多 5 都還按得到）', tap.above && tap.below && tap.side, tap);
  // 封面照 3 : 1 跟著寬度，最矮 128（業主版-FR-014；原本固定 128 高）
  ok('畫布（手機的樣子）換上封面與頭像：封面 3 : 1（最矮 128）、和畫面一樣寬，頭像壓住封面的下緣', await until(`(() => { const d = document.querySelector('#pg-frame')?.contentDocument; return d && d.querySelector('.cpage__cover img')?.naturalWidth > 0 && d.querySelector('.creator__avatar img')?.naturalWidth > 0; })()`)
    && JSON.stringify(await canvas(`const c = document.querySelector('.cpage__cover').getBoundingClientRect(), a = document.querySelector('.creator__avatar').getBoundingClientRect(); return [Math.round(c.left), Math.round(c.width) === innerWidth, Math.abs(c.height - Math.max(128, innerWidth / 3)) <= 1, Math.round(a.width), a.top < c.bottom];`)) === JSON.stringify([0, true, true, 56, true]), await canvas(`const c = document.querySelector('.cpage__cover')?.getBoundingClientRect(), a = document.querySelector('.creator__avatar')?.getBoundingClientRect(); return c ? { left: c.left, width: c.width, height: c.height, innerWidth, avatar: a && a.width, avatarTop: a && a.top, coverBottom: c.bottom } : null;`));
  const inFrame2 = await canvas(`return ${FITS};`);
  ok('畫布裡面（有封面之後）：整頁沒有超出畫面', inFrame2 && inFrame2.page <= inFrame2.screen && !inFrame2.out.length, inFrame2);
  ok('自動存成草稿：有 4 處還沒發佈', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft' && document.querySelector('#pg-note').textContent === '已存成草稿 · 有 4 處還沒發佈'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await fitsOk('創作者後台：版面（放了封面與頭像之後）');
  await run(`document.querySelector('.pgpic--cover').scrollIntoView({ block: 'start', behavior: 'instant' }); scrollBy(0, -72); return true;`);
  await run(`if (document.activeElement) document.activeElement.blur(); return true;`);   // 截圖上不要有藍色的焦點框
  await shot('版面-設定欄');
  await closeSheet();
  await shot('版面');

  /* 區塊（查核點 3）：手機上沒有拖曳，用點的：選取、上移、下移、加一個、改欄數 */
  const cvAt = (sel, n = 0) => run(`const f = document.querySelector('#pg-frame'), r = f.getBoundingClientRect(), s = r.width / f.offsetWidth; const el = f.contentDocument.querySelectorAll(${JSON.stringify(sel)})[${n}]; if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const e = el.getBoundingClientRect(), o = f.getBoundingClientRect(); return [Math.round(o.left + (e.left + e.width / 2) * s), Math.round(o.top + (e.top + e.height / 2) * s)];`);
  const cvPress = async (sel, n = 0) => { await run(`document.querySelector('#pg-stage').scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`); const p = await cvAt(sel, n); if (!p) return false; await b.sleep(200); await b.click(p[0], p[1]); return true; };
  const shape = () => canvas(`return [...document.querySelectorAll('.cpage__row')].map((r) => [...r.querySelectorAll(':scope > .cpage__cell')].map((c) => [...c.querySelectorAll(':scope > .cblk')].map((x) => x.className.replace('cblk cblk--', '')).join('+')).join(' | '));`);
  await b.sleep(600);
  await cvPress('.cblk--plans');
  // 按下去之後，畫布要先跟這一頁說「選了哪一塊」、這一頁再回話，小工具列才出現：等它出現、滑到定位再量（不等的話，電腦忙的時候會量得太早）
  await until(`(() => { try { return !document.querySelector('#pg-frame').contentDocument.querySelector('.pe__bar').hidden; } catch (e) { return false; } })()`, 5000);
  await b.sleep(500);
  const bar = await canvas(`const b = document.querySelector('.pe__bar'), r = b.getBoundingClientRect(); return { shown: !b.hidden, name: b.querySelector('.pe__name').textContent, inside: r.left >= 0 && r.right <= innerWidth, btn: Math.round(b.querySelector('[data-act]').getBoundingClientRect().width), adds: [...document.querySelectorAll('.pe__add')].every((x) => getComputedStyle(x).opacity === '1') };`);
  ok('點畫布上的「方案」：出現外框與小工具列，整條都在畫布裡，按鈕夠大（28 以上）', bar && bar.shown && bar.name === '方案' && bar.inside && bar.btn >= 28, bar);
  ok('設定欄切到「區塊」，寫著「方案」', await until(`document.querySelector('#pg-bset') && document.querySelector('#pg-title')?.textContent === '方案'`));
  await b.sleep(600);
  await cvPress('.pe__bar [data-act="up"]');
  ok('按「上移」：方案那一列和上面那一列對調', await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelector('.cpage__row .cblk').classList.contains('cblk--plans'); } catch (e) { return false; } })()`), await shape());
  await b.sleep(700);
  await cvPress('.pe__bar [data-act="down"]');
  await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelector('.cpage__row .cblk').classList.contains('cblk--about'); } catch (e) { return false; } })()`);
  await b.sleep(700);
  await cvPress('.pe__add.is-last span');
  const popBox = await run(`for (let i = 0; i < 40 && !document.querySelector('#pg-pop'); i++) await new Promise((x) => setTimeout(x, 50)); const p = document.querySelector('#pg-pop'); if (!p) return null; await new Promise((x) => setTimeout(x, 500)); const r = p.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom), innerWidth, innerHeight];`);
  ok('按最後那一顆「＋」：區塊清單出現，整個在畫面裡', !!popBox && popBox[0] >= 0 && popBox[1] >= 0 && popBox[2] <= popBox[4] && popBox[3] <= popBox[5], popBox);
  await press('#pg-pop [data-pg="add:text"]');
  ok('挑「文字」：最後多一列文字區塊，設定欄是它的欄位', await until(`document.querySelector('#pg-bset') && document.querySelector('#pg-title')?.textContent === '文字' && document.querySelector('[name="b:title"]')`) && (await shape()).at(-1) === 'text', await shape());
  await type('[name="b:title"]', '手機上加的文字');
  await type('[name="b:body"]', '第一行\n- 清單');
  await b.sleep(500);
  await press('[data-name="pg-cols"] [data-value="2"]');
  ok('改成 2 欄：畫布（手機的樣子）照樣排成一欄，空的那一欄在下面，裡面的「＋」按得到', await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelectorAll('.cpage__row:last-child > .cpage__cell').length === 2; } catch (e) { return false; } })()`) && (await canvas(`const c = [...document.querySelectorAll('.cpage__row:last-child > .cpage__cell')].map((x) => x.getBoundingClientRect()); return Math.round(c[0].left) === Math.round(c[1].left) && c[1].top > c[0].top && !!document.querySelector('.cpage__row:last-child .cblk__add');`)) === true, await shape());
  const inFrame3 = await canvas(`return ${FITS};`);
  ok('畫布裡面（有區塊的外框、小工具列、「＋」之後）：整頁沒有超出畫面', inFrame3 && inFrame3.page <= inFrame3.screen && !inFrame3.out.length, inFrame3);
  await fitsOk('創作者後台：版面（選了區塊之後）');
  ok('自動存成草稿', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await run(`document.querySelector('#pg-stage').scrollIntoView({ block: 'start', behavior: 'instant' }); scrollBy(0, -72); return true;`);
  await shot('版面-區塊');
  await b.sleep(400);
  await press('#pg-publish');
  ok('按「發佈」：寫著已發佈', await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await run(`return document.querySelector('#pg-note')?.textContent;`));

  /* ---------- 自訂過版面的創作者頁 ---------- */
  console.log('\n手機：自訂過版面的創作者頁（訪客）');
  await logout();
  await goto('/creator.html?id=' + demo.creatorId);
  ok('照自訂的版面畫：一句話、兩個連結、三個方案', await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`) && JSON.stringify(await run(`return [document.querySelector('.cpage__tag')?.textContent, [...document.querySelectorAll('.cpage__links a')].map((a) => a.textContent)];`)) === JSON.stringify(['每週五晚上更新', ['Instagram', 'YouTube']]));
  await fitsOk('自訂過版面的創作者頁');
  const geo = await run(`const c = document.querySelector('.cpage').getBoundingClientRect(), h = document.querySelector('.creator__head').getBoundingClientRect(), p = [...document.querySelectorAll('.plan')].map((x) => Math.round(x.getBoundingClientRect().left)), cells = [...document.querySelectorAll('.cpage__row')].map((r) => getComputedStyle(r).gridTemplateColumns.split(' ').length); return { card: [Math.round(c.left), Math.round(c.right)], head: Math.round(h.left), plans: p, cols: cells, dock: getComputedStyle(document.querySelector('#dock')).display };`);
  // 業主版-FR-023（方案 5.4）：手機上方案卡是可以左右滑的一排（原本一排一張、三張疊著）
  const planRow = await run(`const el = document.querySelector('.plans'), ps = [...el.querySelectorAll('.plan')]; return { tops: new Set(ps.map((x) => Math.round(x.getBoundingClientRect().top))).size, slide: getComputedStyle(el).overflowX, wide: el.scrollWidth > el.clientWidth };`);
  ok('卡片占滿整個寬度，內容左右各留 20；每一列都是一欄；方案是可以左右滑的一排（第一張靠左、三張在同一排，那一排自己左右捲）', geo.card[0] === 0 && geo.card[1] === W && geo.head === 20 && geo.cols.every((n) => n === 1) && geo.plans[0] === 20 && geo.plans.every((x, i) => !i || x > geo.plans[i - 1]) && planRow.tops === 1 && planRow.slide === 'auto' && planRow.wide, [geo, planRow]);
  const planBtns = await run(`const out = []; for (const el of document.querySelectorAll('.plan')) { el.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'instant' }); const r = el.querySelector('.btn').getBoundingClientRect(); out.push(r.left >= 0 && r.right <= innerWidth + 1); } document.querySelector('.plans').scrollTo({ left: 0, behavior: 'instant' }); scrollTo({ top: 0, left: 0, behavior: 'instant' }); return out;`);
  ok('追蹤在畫面裡；三顆方案的按鈕都按得到（每一張滑到的時候，它的按鈕在畫面裡）', (await inside('#follow')) === true && planBtns.length === 3 && planBtns.every(Boolean), [await inside('#follow'), planBtns]);
  ok('手機底部選單照舊在（卡片不會蓋掉它）', geo.dock !== 'none', geo.dock);
  ok('手機上加的文字區塊在最後：標題、內文、清單都在；兩欄的那一列排成一欄，沒有編輯用的東西', JSON.stringify(await run(`const t = document.querySelector('.cblk--text'); return [t?.querySelector('.ctext__title')?.textContent, t?.querySelectorAll('li').length, document.querySelectorAll('#pe, .cblk__add, .cblk__hollow').length];`)) === JSON.stringify(['手機上加的文字', 1, 0]));
  const art = await run(`const im = document.querySelector('.cpage__cover img'); for (let i = 0; i < 60 && !(im && im.naturalWidth); i++) await new Promise((x) => setTimeout(x, 50)); scrollTo(0, 0);
    const c = document.querySelector('.cpage__cover').getBoundingClientRect(), a = document.querySelector('.creator__avatar'), r = a.getBoundingClientRect(), h = document.querySelector('.creator__head').getBoundingClientRect();
    return { cover: [Math.round(c.left), Math.round(c.top), Math.round(c.width), Math.round(c.height)], loaded: im.naturalWidth > 0, avatar: [Math.round(r.width), Math.round(r.height)], pic: a.querySelector('img')?.naturalWidth > 0, headTop: Math.round(h.top) };`);
  // 封面照 3 : 1 跟著寬度，最矮 128（業主版-FR-014；原本固定 128 高，頁首離上緣 104）
  const coverH = Math.max(128, W / 3);
  ok('封面在最上面、和畫面一樣寬、3 : 1（最矮 128）；頭像是 56 的圖、壓住封面下緣 24（頁首離上緣 = 封面高 − 24）', art.cover.slice(0, 3).join() === [0, 0, W].join() && Math.abs(art.cover[3] - coverH) <= 1 && art.loaded && art.avatar.join() === '56,56' && art.pic && Math.abs(art.headTop - (coverH - 24)) <= 1, art);
  await run('window.scrollTo(0, 0); return true;');
  await shot('創作者頁-自訂版面');

  /* ---------- 顏色（查核點 4） ---------- */
  console.log('\n手機：顏色');
  const SEA = PRESETS.find((p) => p.id === 'sea'), PAPER = PRESETS.find((p) => p.id === 'paper');
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const openStudio = async () => { await run(`setTimeout(() => { if (location.pathname.endsWith('/studio.html')) { location.hash = '#/page'; location.reload(); } else location.href = ${JSON.stringify(BASE + '/studio.html#/page')}; }, 0); return true;`).catch(() => {}); await b.sleep(400); await until(`document.querySelector('#pg-form') && document.querySelector('#pg-frame')`); await until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w.document.querySelectorAll('.plan:not(.is-skel)').length === 3; } catch (e) { return false; } })()`); await b.sleep(600); };
  const openPage = async (id) => { await goto('/creator.html?id=' + id); await until(`document.querySelector('.cpage, section.creator') && document.querySelectorAll('.plan:not(.is-skel)').length > 0`); await b.sleep(600); };
  // 手機底部選單、網頁的底色現在的樣子
  const chrome = () => run(`const d = document.querySelector('#dock'), cs = getComputedStyle(d), item = d.querySelector('.dock__item'); return { body: getComputedStyle(document.body).backgroundColor, dock: [cs.backgroundColor, cs.display], item: getComputedStyle(item).color, outside: [...document.querySelectorAll('.has-theme, [style*="--pg-"]')].filter((x) => !x.closest('.cpage')).length };`);
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await openItem('colors');
  const sw = await run(`const g = document.querySelector('#pg-colors'); g.scrollIntoView({ block: 'center', behavior: 'instant' }); const items = [...g.querySelectorAll('.pgsw__item')].map((x) => x.getBoundingClientRect()), rows = [...g.querySelectorAll('.pgcolor')].map((x) => x.getBoundingClientRect());
    return { n: items.length, h: Math.min(...items.map((r) => Math.round(r.height))), w: Math.min(...items.map((r) => Math.round(r.width))), inside: [...items, ...rows].every((r) => r.left >= 0 && r.right <= innerWidth + 1), oneRow: new Set(items.map((r) => Math.round(r.top))).size === 1, rows: rows.length, rowH: Math.min(...rows.map((r) => Math.round(r.height))) };`);
  ok('設定欄的「顏色」（從第一層點進去）：七顆色票排成一排、都在畫面裡，每一顆可以按的範圍夠大（寬 40 以上、高 44）；三個顏色每一列 44 高', sw.n === 7 && sw.oneRow && sw.inside && sw.h >= 44 && sw.w >= 40 && sw.rows === 3 && sw.rowH >= 44, sw);
  await b.sleep(400);
  await press('[data-pg="theme:sea"]');
  ok('按「深海」：畫布換成這一組，圈在「深海」上', await until(`(() => { try { return getComputedStyle(document.querySelector('#pg-frame').contentDocument.querySelector('.cpage')).backgroundColor === ${JSON.stringify(RGB(SEA.bg))}; } catch (e) { return false; } })()`) && (await run(`return document.querySelector('#pg-presets .pgsw__item.is-on')?.title;`)) === '深海', await canvas(`return ${PAINTED};`));
  await fitsOk('創作者後台：版面（套了顏色之後）');
  await b.sleep(900);
  await run(`document.querySelector('#pg-colors').scrollIntoView({ block: 'center', behavior: 'instant' }); if (document.activeElement) document.activeElement.blur(); return true;`);
  await shot('版面-顏色');
  await cvPress('.cblk--text');
  ok('點畫布上的文字區塊：設定欄有「底色」那一排，五顆都在畫面裡、高 44', await until(`document.querySelector('#pg-bset') && document.querySelector('#pg-title')?.textContent === '文字' && document.querySelector('#pg-bbg')`) && (await run(`const r = [...document.querySelectorAll('#pg-bbg .pgsw__item')].map((x) => x.getBoundingClientRect()); return r.length === 5 && r.every((x) => x.left >= 0 && x.right <= innerWidth + 1 && Math.round(x.height) >= 44 && Math.round(x.width) >= 44);`)) === true, await run(`return [...document.querySelectorAll('#pg-bbg .pgsw__item')].map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width), Math.round(r.height)]; });`));
  await b.sleep(600);
  await press('[data-pg="bg:soft"]');
  const box = async () => canvas(`const el = document.querySelector('.cblk--text'), cs = getComputedStyle(el), r = el.getBoundingClientRect(); return { has: el.classList.contains('has-bg'), bg: cs.backgroundColor, pad: cs.paddingTop + ' ' + cs.paddingLeft, inside: r.left >= 0 && r.right <= innerWidth + 1 };`);
  await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelector('.cblk--text.has-bg'); } catch (e) { return false; } })()`);
  await b.sleep(700);
  const bx = await box();
  ok('按「淡淡的一層」：畫布上那一塊有了底色，手機上內距小一點（上下 24、左右 20），沒有超出畫面', !!bx && bx.has && bx.bg === RGB(blockBg(SEA, 'soft')) && bx.pad === '24px 20px' && bx.inside, bx);
  const inFrame4 = await canvas(`return ${FITS};`);
  ok('畫布裡面（套了顏色、區塊有底色）：整頁沒有超出畫面', inFrame4 && inFrame4.page <= inFrame4.screen && !inFrame4.out.length, inFrame4);
  ok('自動存成草稿', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await b.sleep(400);
  await press('#pg-publish');
  ok('按「發佈」：寫著已發佈', await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await logout();
  await openPage(demo.creator2Id);
  const plainChrome = await chrome();
  await openPage(demo.creatorId);
  let pv = await run(`return ${PAINTED};`);
  ok('觀眾看到的創作者頁（深色的「深海」）：背景、文字、主按鈕都是這一組；文字區塊有底色', pv.themed && pv.bg === RGB(SEA.bg) && pv.ink === RGB(SEA.ink) && same(pv.btn, [RGB(SEA.accent), RGB(SEA.bg)]) && same(pv.boxes, ['text']), pv);
  let ch = await chrome();
  ok('手機底部選單與網頁的底色，和沒有自訂顏色的頁面一模一樣（顏色只在卡片裡）', same(ch, plainChrome) && ch.dock[1] !== 'none' && ch.outside === 0, [ch, plainChrome]);
  let rd = await run(`return ${READ};`);
  ok('深色的頁面上每一段字和它底下的顏色，對比都在 4.5 : 1 以上', rd.n > 30 && rd.min >= 4.5 && rd.weak.length === 0, rd);
  await fitsOk('套了顏色的創作者頁');
  ok('卡片還是占滿整個寬度；有底色的區塊在畫面裡', (await run(`const c = document.querySelector('.cpage').getBoundingClientRect(), t = document.querySelector('.cblk.has-bg').getBoundingClientRect(); return Math.round(c.left) === 0 && Math.round(c.right) === innerWidth && t.left >= 0 && t.right <= innerWidth;`)) === true);
  await run('window.scrollTo(0, 0); return true;');
  await shot('創作者頁-顏色-深色');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await openItem('colors');
  await b.sleep(300);
  await press('[data-pg="theme:paper"]');
  ok('換成淺色的「米白」，自動存', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft' && document.querySelector('#pg-presets .pgsw__item.is-on')?.title === '米白'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await b.sleep(400);
  await press('#pg-publish');
  ok('發佈', await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await logout();
  await openPage(demo.creatorId);
  pv = await run(`return ${PAINTED};`);
  ok('觀眾看到的創作者頁（淺色的「米白」）：淺底深字，主按鈕是這一組的強調色，縮圖上的鎖頭標籤還是白字', pv.themed && pv.bg === RGB(PAPER.bg) && pv.ink === RGB(PAPER.ink) && same(pv.btn, [RGB(PAPER.accent), RGB(PAPER.bg)]) && pv.lock === 'rgba(255, 255, 255, 0.92)', pv);
  ch = await chrome();
  ok('淺色的頁面：手機底部選單與網頁的底色照樣是網站原本的深色', same(ch, plainChrome), [ch, plainChrome]);
  rd = await run(`return ${READ};`);
  ok('淺色的頁面上每一段字和它底下的顏色，對比也都在 4.5 : 1 以上', rd.n > 30 && rd.min >= 4.5 && rd.weak.length === 0, rd);
  await fitsOk('淺色的創作者頁');
  await run('window.scrollTo(0, 0); return true;');
  await shot('創作者頁-顏色-淺色');

  /* ---------- 點區塊、草稿與版本、預覽（查核點 5） ---------- */
  console.log('\n手機：點區塊、草稿與版本、預覽');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  ok('重新打開「版面」頁：設定欄是收著的', (await isOpen()) === false);
  await cvPress('.cblk--plans .sec__head');
  await until(`document.querySelector('#pg-insp').classList.contains('is-open')`, 3000);
  await b.sleep(1300);
  sh = await sheetNow();
  const seenBlock = await canvas(`const el = document.querySelector('.cblk--plans'), bar = document.querySelector('.pe__bar'), r = el.getBoundingClientRect(), br = bar.getBoundingClientRect(); return { top: Math.round(r.top), barTop: Math.round(br.top), vh: innerHeight, shown: !bar.hidden };`);
  ok('點畫布上的區塊：設定欄自己滑上來、切到「區塊」；畫布變矮之後，選中的那一塊與它的小工具列捲到看得到的地方', sh.open && (await run(`return document.querySelector('#pg-bset') && document.querySelector('#pg-title')?.textContent;`)) === '方案' && seenBlock.shown && seenBlock.barTop >= 0 && seenBlock.top < seenBlock.vh - 40 && seenBlock.vh === sh.frameH, [sh, seenBlock]);
  await shot('版面-區塊的設定');
  await flip();
  ok('按把手收下去：選取還在（外框還在畫布上）', !(await isOpen()) && (await canvas(`return !document.querySelector('.pe__ring').hidden;`)) === true);
  await cvPress('.cblk--plans .sec__head');
  ok('再點同一塊：設定欄再滑上來', await until(`document.querySelector('#pg-insp').classList.contains('is-open')`, 3000));
  await b.sleep(1300);
  // 業主版-FR-023：頁首不再算空白（點它會進「頁首」）；空白是內容旁邊的留白
  const blank = await run(`const f = document.querySelector('#pg-frame'), el = f.contentDocument.querySelector('.cblk'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const o = f.getBoundingClientRect(), e = el.getBoundingClientRect(); return [Math.round(o.left + 5), Math.round(o.top + e.top + Math.min(e.height, 80) / 2)];`);
  await b.sleep(200);
  await b.click(blank[0], blank[1]);
  ok('點畫布上空白的地方（取消選取）：設定欄收下去、回到第一層「結構」', await until(`!document.querySelector('#pg-insp').classList.contains('is-open') && document.querySelector('#pg-body').dataset.view === 'root'`, 3000) && (await canvas(`return document.querySelector('.pe__ring').hidden;`)) === true, await paneNow());
  await b.sleep(900);
  // 版本（從第一層點進去）：先按那一條，設定欄滑上來
  await press('#pg-title');
  ok('設定欄收著的時候按那一條：滑上來，是第一層「結構」', await until(`document.querySelector('#pg-insp').classList.contains('is-open') && document.querySelector('#pg-rows')`, 3000));
  await b.sleep(900);
  await type('[name=ptag]', '手機上改到一半');
  ok('（改一句話，自動存成草稿）', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await center('#pg-discard');
  await run(`document.querySelector('#pg-history').scrollIntoView({ block: 'start', behavior: 'instant' }); if (document.activeElement) document.activeElement.blur(); return true;`);
  await shot('版面-草稿與版本');
  await b.sleep(300);
  await press('#pg-discard');
  const hist = await run(`const d = document.querySelector('#pg-discard').getBoundingClientRect(), rows = [...document.querySelectorAll('.pgver')].map((x) => x.getBoundingClientRect()), btn = document.querySelector('.pgver .text-btn'); const br = btn.getBoundingClientRect(); const hit = (dx, dy) => document.elementFromPoint(br.left + br.width / 2 + dx, br.top + br.height / 2 + dy) === btn;
    return { discardH: Math.round(d.height), rows: rows.length, rowH: Math.min(...rows.map((r) => Math.round(r.height))), inside: [d, ...rows].every((r) => r.left >= 0 && r.right <= innerWidth + 1), restoreTap: hit(0, -14) && hit(0, 14), armed: document.querySelector('#pg-discard').classList.contains('danger-confirm'), toast: document.querySelector('.toast')?.textContent || '' };`);
  ok('「版本」（從第一層點進去）在設定欄裡：發佈過的三版各一列（44 高以上）、都在畫面裡；「放棄草稿」44 高；「放回草稿」的字小，可以按的範圍上下各多一圈', hist.rows === 3 && hist.rowH >= 44 && hist.inside && hist.discardH >= 44 && hist.restoreTap, hist);
  ok('按「放棄草稿」：先問「再按一次」，按鈕變紅', hist.armed && hist.toast.startsWith('再按一次，放棄草稿'), hist);
  const toastBox = await run(`const t = document.querySelector('.toast'), i = document.querySelector('#pg-insp'); if (!t) return null; const r = t.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), vw: innerWidth };`);
  ok('提示在畫面裡', !!toastBox && toastBox.left >= 0 && toastBox.right <= toastBox.vw, toastBox);
  await b.sleep(300);
  await press('#pg-discard');
  ok('再按一次：草稿放棄了，上面寫「已發佈」，畫布的一句話回到發佈的那一份', await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`) && await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelector('.cpage__tag').textContent === '每週五晚上更新'; } catch (e) { return false; } })()`), await run(`return document.querySelector('#pg-note')?.textContent;`));
  await fitsOk('創作者後台：版面（草稿與版本）');
  // 預覽那一頁
  const pvHref = await run(`const a = document.querySelector('#pg-preview'); return [a.getAttribute('href'), (await 0, a.getBoundingClientRect().right <= innerWidth), a.target];`);
  ok('上面有「預覽草稿」（眼睛的圖示，另開一頁的連結），和「發佈」都在畫面裡', pvHref[0] === `creator.html?id=${demo.creatorId}&preview=1` && pvHref[1] === true && pvHref[2] === '_blank' && (await inside('#pg-publish')) === true, pvHref);
  await type('[name=ptag]', '預覽用的一句話');
  await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`);
  await goto('/' + pvHref[0]);
  ok('預覽那一頁（手機）：畫的是草稿，下方有一條說明', await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3 && document.querySelector('#pv-bar')`) && (await run(`return document.querySelector('.cpage__tag').textContent;`)) === '預覽用的一句話', await run(`return [document.querySelector('.cpage__tag')?.textContent, document.querySelector('#pv-bar')?.textContent];`));
  await b.sleep(700);
  const pvBar = await run(`const r = document.querySelector('#pv-bar').getBoundingClientRect(), d = document.querySelector('#dock').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), height: Math.round(r.height), dockTop: Math.round(d.top), vw: innerWidth, inCard: !!document.querySelector('#pv-bar').closest('.cpage') };`);
  ok('說明那一條在畫面裡、在底部選單的上面，不在創作者的卡片裡，字排成一行', pvBar.left >= 0 && pvBar.right <= pvBar.vw && pvBar.bottom <= pvBar.dockTop && !pvBar.inCard && pvBar.height <= 44, pvBar);
  await fitsOk('預覽那一頁');
  await shot('預覽');

  ok('整個過程頁面沒有程式錯誤', b.errors.length === 0, b.errors);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  if (b) b.close();
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n版面的手機畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n版面的手機畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
