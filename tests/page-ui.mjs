// 版面的畫面檢查（業主版-FR-013 查核點 1、2）：創作者後台的「版面」頁（畫布、設定欄、自動存、兩個分頁、發佈），發佈之後的創作者頁，收款資料搬到「收入」；
//   封面與頭像（選圖、在瀏覽器裡重新壓、上傳、換一張、拿掉），創作者清單的卡片，管理端「拿掉圖片」；
//   查核點 3：區塊（選取、區塊清單、加與填、欄數欄寬、上下移、複製、刪除與復原、拖曳），發佈之後觀眾看到的
//   查核點 4：顏色（現成的幾組、自己拉三個顏色、對比不夠存不進去、區塊的底色），深色與淺色的創作者頁（頁面上每一段字都看得清楚、
//             側欄與購買視窗不受影響），業主關掉自訂顏色
//   查核點 5：預覽那一頁（本人看到草稿、別人看不到、按鈕不會動、草稿存了自己換上新的）、放棄草稿（按兩次）、之前發佈的版本放回草稿
//   查核點 6：管理端鎖住編輯、解鎖、退回預設版面（按兩次、說明必填），創作者那邊看到的樣子；全站規則的「版面」表單
// 用法：node tests/page-ui.mjs            （加 --shots 會把畫面存到 Docs/preview/；加 --frames 資料夾 會把過場的每一格存進去）
// 做法：和 tests/club-ui.mjs 一樣：自己開一台開發伺服器（跟作業系統要沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼），
//       用 tools/club-seed.mjs 放示範資料，再用真的瀏覽器檢查。畫布是嵌在「版面」頁裡的小頁面（canvas.html），檢查時進到它裡面看。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, DEMO } from '../tools/club-seed.mjs';
import { PRESETS, SITE_THEME, tone, blockBg } from '../backend/page-rules.js';
import { DEFAULT_RULES } from '../backend/club-rules.js';
import { PAINTED, READ, RGB } from './fixtures/page-look.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const shots = process.argv.includes('--shots');
const framesDir = process.argv.includes('--frames') ? process.argv[process.argv.indexOf('--frames') + 1] : '';
const PREVIEW = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-page-ui-'));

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

let b = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  // 換頁過渡開始時，記下這次有哪些東西在動（和 tests/club-ui.mjs 同一個做法）
  const VT_SPY = `addEventListener('pagereveal', (e) => { const vt = e.viewTransition; window.__vt = vt ? { names: [] } : { none: true }; if (vt) vt.ready.then(() => { window.__vt.names = document.getAnimations().map((a) => a.effect && a.effect.pseudoElement).filter(Boolean); }).catch((err) => { window.__vt.error = String(err); }); });`;
  // 創作者頁的卡片（.cpage）第一次出現在畫面上的那一刻，記下它的樣子（查核點 4：一開始就要是對的顏色，不是先畫網站原本的再跳）
  const FIRST_PAGE = `new MutationObserver((m, o) => { const p = document.querySelector('.cpage'); if (!p) return; const n = document.querySelector('.creator__name'); window.__first = { cls: p.className, style: p.getAttribute('style') || '', loaded: !!document.querySelector('.plan:not(.is-skel)'), name: n ? n.textContent : '' }; o.disconnect(); }).observe(document, { childList: true, subtree: true });`;
  b = await open({ url: BASE + '/', width: 1442, height: shots ? 1100 : 900, dpr: shots ? 2 : 1, wait: 1500, init: VT_SPY + '\n' + FIRST_PAGE });
  const run = (js) => b.run(js);
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(400); };
  // 開創作者後台的「頁面」（頁面編輯器）。業主版-FR-023 之後沒帶 # 時先開的是「總覽」，所以要開 #/page；已經在後台時只差 # 不會重新載入，要真的重新載入
  const gotoStudioPage = async () => { await run(`setTimeout(() => { if (location.pathname.endsWith('/studio.html')) { location.hash = '#/page'; location.reload(); } else location.href = ${JSON.stringify(BASE + '/studio.html#/page')}; }, 0); return true;`).catch(() => {}); await b.sleep(400); };
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  /* 設定欄是兩層（業主版-FR-023；原本是「頁面｜區塊」兩個分頁）：第一層「結構」，第二層是其中一項（頁首、某一個區塊、顏色、版本）。
     要動哪一項裡的東西，先進到那一項：openItem 打開某一項、toRoot 回第一層；center、press、type、files 會自己看要按的東西在哪一項（need） */
  const paneNow = () => run(`const el = document.querySelector('#pg-body'); return el ? el.dataset.view : null;`);
  // 等過場結束再按（過場進行中按下去會落在整頁上）
  const calm = async () => { await until(`!document.documentElement.matches(':active-view-transition')`, 3000); await b.sleep(150); };
  const rawCenter = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const toRoot = async () => { if ((await paneNow()) === 'root') return true; await calm(); const c = await rawCenter('#pg-back'); if (!c) return false; await b.click(c[0], c[1]); const good = await until(`document.querySelector('#pg-body')?.dataset.view === 'root'`, 4000); await calm(); return good; };
  const openItem = async (key) => { if ((await paneNow()) === key) return true; if (!(await toRoot())) return false; const c = await rawCenter(`[data-pg="open:${key}"]`); if (!c) return false; await b.click(c[0], c[1]); const good = await until(`document.querySelector('#pg-body')?.dataset.view === ${JSON.stringify(key)}`, 4000); await calm(); return good; };
  // 一個選擇器在哪一項裡：畫面上現在沒有它，就先進到那一項
  const PANE = [[/pname|ptag|pabout|pglink|pg-add-link|pg-links|pgpic|pg-file="?(cover|avatar)|"pick:|"drop:|add-link|del-link|llabel|lurl/, 'head'], [/pg-colors|pg-presets|theme:|name="?c:|pgcolor|pg-c-/, 'colors'], [/pg-discard|pg-versions|pg-history|restore:|pgver/, 'versions']];
  const need = async (sel) => { const hit = PANE.find(([re]) => re.test(sel)); if (hit && !(await run(`return !!document.querySelector(${JSON.stringify(sel)});`))) await openItem(hit[1]); };
  const center = async (sel) => { await need(sel); return rawCenter(sel); };
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const files = async (sel, paths) => { await need(sel); return b.files(sel, paths); };
  const record = async (name, act, ms = 900) => {
    if (framesDir) await b.castStart();
    await act();
    await b.sleep(ms);
    if (!framesDir) return;
    const frames = await b.castStop();
    mkdirSync(framesDir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(join(framesDir, `${name}-${String(i).padStart(2, '0')}-${Math.round((f.t - frames[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64')));
  };
  const shot = async (name) => { if (!shots) return; mkdirSync(PREVIEW, { recursive: true }); await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, name)); };
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  // 在一格欄位裡打字（設成新的內容，再發出「內容變了」）
  const type = async (sel, value) => { await need(sel); return typeNow(sel, value); };
  const typeNow = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  // 畫布（嵌在裡面的小頁面）裡執行一段程式，回傳它 return 的值
  const canvas = (js) => run(`const w = document.querySelector('#pg-frame')?.contentWindow; if (!w || !w.document.body) return null; return w.eval(${JSON.stringify(`(() => { ${js} })()`)});`);
  const canvasHas = (js, ms = 8000) => until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w && w.eval(${JSON.stringify(`(() => { return (${js}); })()`)}); } catch (e) { return false; } })()`, ms);
  const note = () => run(`const n = document.querySelector('#pg-note'); return n ? [n.dataset.state, n.textContent] : null;`);
  const state = (s, ms = 8000) => until(`document.querySelector('#pg-note')?.dataset.state === ${JSON.stringify(s)}`, ms);
  const api = (method, path, body) => run(`const r = await fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: ${method === 'GET' ? '{}' : `{ 'content-type': 'application/json' }`}, body: ${method === 'GET' ? 'undefined' : JSON.stringify(JSON.stringify(body ?? {}))} }); return { status: r.status, data: await r.json().catch(() => null) };`);
  const fields = async () => { await openItem('head'); return fieldsNow(); };
  const fieldsNow = () => run(`const f = document.querySelector('#pg-form'); if (!f || !f.elements.pname) return null; return { name: f.elements.pname.value, tag: f.elements.ptag.value, about: f.elements.pabout.value, links: [...f.querySelectorAll('.pglink')].map((r) => [r.querySelector('[name=llabel]').value, r.querySelector('[name=lurl]').value]) };`);
  /* 封面與頭像的檢查用的小工具（查核點 2） */
  // 檢查用的圖片：在瀏覽器裡現畫一張（漸層加一個圓），存成暫時的檔案。專案裡不放圖片檔
  const makePic = async (name, w, h, type) => {
    const b64 = await run(`const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, ${w}, ${h}); g.addColorStop(0, '#27405e'); g.addColorStop(1, '#d9a273'); x.fillStyle = g; x.fillRect(0, 0, ${w}, ${h}); x.fillStyle = 'rgba(255, 255, 255, .85)'; x.beginPath(); x.arc(${w} * .7, ${h} * .35, ${Math.min(w, h)} * .12, 0, 7); x.fill();
      const blob = await new Promise((r) => c.toBlob(r, ${JSON.stringify(type)}, .92)); const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s);`);
    const path = join(tmp, name);
    writeFileSync(path, Buffer.from(b64, 'base64'));
    return path;
  };
  // 在一張 JPEG 的開頭塞進一段「相機寫進去的資料」（Exif，裡面只有相機廠牌一項），就像手機拍的相片
  const withExif = (path) => {
    const src = readFileSync(path);
    const u16 = (n) => Buffer.from([n & 255, n >> 8]), u32 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
    const tiff = Buffer.concat([Buffer.from('II*\0', 'latin1'), u32(8), u16(1), u16(0x010f), u16(2), u32(8), u32(26), u32(0), Buffer.from('TestCam\0', 'latin1')]);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const out = path.replace(/\.jpg$/, '-exif.jpg');
    writeFileSync(out, Buffer.concat([src.subarray(0, 2), Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body, src.subarray(2)]));
    return out;
  };
  // 一個格子現在的樣子
  const slot = async (kind) => { await openItem('head'); return slotNow(kind); };
  const slotNow = (kind) => run(`const el = document.querySelector('.pgpic--${kind}'); if (!el) return null; const p = el.querySelector('.pgpic__pic'), img = p.querySelector('img');
    return { empty: p.classList.contains('is-empty'), busy: p.classList.contains('is-busy'), off: p.disabled, label: p.getAttribute('aria-label'), img: img ? img.getAttribute('src') : '', loaded: img ? img.naturalWidth : 0,
      side: el.querySelector('.pgpic__side').textContent, btns: [...el.querySelectorAll('.pgpic__side button')].map((x) => x.textContent), msg: el.querySelector('.pgpic__msg')?.textContent || '', accept: el.querySelector('input[type=file]').accept };`);
  // 選好檔案之後，等格子變成「正在放上去」而且已經顯示這一張，當下把畫面的狀態一次記下來（在頁面裡等，才不會錯過）
  const during = (kind) => run(`for (let i = 0; i < 400; i++) { const p = document.querySelector('.pgpic--${kind} .pgpic__pic.is-busy'), img = p && p.querySelector('img');
      if (img && img.naturalWidth > 0) { const d = document.querySelector('#pg-frame').contentDocument; return { side: document.querySelector('.pgpic--${kind} .pgpic__side').textContent, preview: img.getAttribute('src').slice(0, 5), allOff: [...document.querySelectorAll('.pgpic button')].every((x) => x.disabled),
        publishOff: document.querySelector('#pg-publish').disabled, canvasCover: !!d.querySelector('.cpage__cover'), canvasAvatar: !!d.querySelector('.creator__avatar img'), top: Math.round(document.querySelector('[name=pname]').getBoundingClientRect().top + document.querySelector('#pg-body').scrollTop) }; }
      await new Promise((r) => setTimeout(r, 25)); } return null;`);
  const settled = (kind, ms = 25000) => until(`!document.querySelector('.pgpic__pic.is-busy') && document.querySelector('.pgpic--${kind} .pgpic__side button')`, ms);
  const fieldTop = () => run(`return Math.round(document.querySelector('[name=pname]').getBoundingClientRect().top + document.querySelector('#pg-body').scrollTop);`);
  // 向網站拿一張圖，看它是什麼
  const fetched = (url) => run(`const r = await fetch(${JSON.stringify(url)}, { cache: 'no-store' }); const buf = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), sniff: r.headers.get('x-content-type-options'), jpeg: buf[0] === 0xff && buf[1] === 0xd8, exif: s.includes('Exif'), bytes: buf.length };`);
  const IMG = /^i[0-9a-f]{10}$/;
  /* 區塊的檢查用的小工具（查核點 3） */
  // 畫布裡某個東西的中心 → 這一頁的座標（畫布是縮小過的）。scroll：先把它捲到畫布中間
  const cvAt = (sel, n = 0, scroll = true) => run(`const f = document.querySelector('#pg-frame'), r = f.getBoundingClientRect(), s = r.width / f.offsetWidth; const el = f.contentDocument.querySelectorAll(${JSON.stringify(sel)})[${n}]; if (!el) return null; ${scroll ? "el.scrollIntoView({ block: 'center', behavior: 'instant' });" : ''} const e = el.getBoundingClientRect(), o = f.getBoundingClientRect(); return [Math.round(o.left + (e.left + e.width / 2) * s), Math.round(o.top + (e.top + e.height / 2) * s)];`);
  // 用真的滑鼠按畫布裡的東西
  const cvPress = async (sel, n = 0) => { const p = await cvAt(sel, n); if (!p) return false; await b.sleep(150); await b.click(p[0], p[1]); return true; };
  // 畫布上的版面：每一列每一欄有哪些區塊（例如 ['about+level', 'text | pics']）
  const shape = () => canvas(`return [...document.querySelectorAll('.cpage__row')].map((r) => [...r.querySelectorAll(':scope > .cpage__cell')].map((c) => [...c.querySelectorAll(':scope > .cblk')].map((x) => x.className.replace('cblk cblk--', '').replace(' is-dragged', '')).join('+')).join(' | '));`);
  // 小工具列現在寫著哪一種區塊、哪幾顆不能按；沒有選取是 null
  const picked = () => canvas(`const ring = document.querySelector('.pe__ring'), bar = document.querySelector('.pe__bar'); if (!ring || ring.hidden) return null; return { name: bar.querySelector('.pe__name').textContent, off: [...bar.querySelectorAll('[data-act]')].filter((x) => x.disabled).map((x) => x.dataset.act).join() };`);
  // 外框是不是剛好框著這個東西（往外 6，照畫布縮小的倍數放大）
  const ringOn = async (sel) => { for (let i = 0; i < 14; i++) { if (await ringAt(sel)) return true; await b.sleep(150); } return false; };
  const ringAt = (sel) => canvas(`const ring = document.querySelector('.pe__ring'), el = document.querySelector(${JSON.stringify(sel)}); if (!ring || ring.hidden || !el) return false; const a = ring.getBoundingClientRect(), e = el.getBoundingClientRect(), k = Number(getComputedStyle(document.documentElement).getPropertyValue('--pe-k')) || 1; return Math.abs(a.left - (e.left - 6 * k)) < 2 && Math.abs(a.top - (e.top - 6 * k)) < 2 && Math.abs(a.width - (e.width + 12 * k)) < 3 && Math.abs(a.height - (e.height + 12 * k)) < 3;`);
  // 畫布上框著的是不是頁首（有外框、沒有小工具列）
  const headRinged = () => canvas(`const ring = document.querySelector('.pe__ring'), bar = document.querySelector('.pe__bar'), h = document.querySelector('.creator__head'); if (!ring || ring.hidden || !bar.hidden || !h) return false; const a = ring.getBoundingClientRect(), e = h.getBoundingClientRect(); return a.top <= e.top + 1 && a.bottom >= e.bottom - 1 && a.left <= e.left + 1 && a.right >= e.right - 1;`);
  // 畫布上空白的地方（內容左邊的留白，在第一個區塊旁邊）→ 這一頁的座標
  const cvBlankAt = () => run(`const f = document.querySelector('#pg-frame'), el = f.contentDocument.querySelector('.cblk'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const o = f.getBoundingClientRect(), s = o.width / f.offsetWidth, e = el.getBoundingClientRect(); return [Math.round(o.left + 5 * s), Math.round(o.top + (e.top + Math.min(e.height, 80) / 2) * s)];`);
  const cvBlank = async () => { const p = await cvBlankAt(); await b.sleep(150); await b.click(p[0], p[1]); };
  const insp = () => run(`return { tab: document.querySelector('#pg-body')?.dataset.view, title: document.querySelector('#pg-title')?.textContent, cols: document.querySelector('[data-name="pg-cols"] .is-on')?.dataset.value || '', ratio: document.querySelector('#pg-ratio') && !document.querySelector('#pg-ratio').hidden ? document.querySelector('[data-name="pg-ratio"] .is-on')?.dataset.value : '' };`);
  const titleIs = (t, ms = 8000) => until(`document.querySelector('#pg-bset') && document.querySelector('#pg-body').dataset.view === 'block' && document.querySelector('#pg-title')?.textContent === ${JSON.stringify(t)}`, ms);
  const draftRows = async () => (await api('GET', '/api/creator/page')).data.page.rows.map((r) => r.cells.map((c) => c.map((x) => x.type).join('+')).join(' | '));
  const choose = (name, value) => run(`const s = document.querySelector(${JSON.stringify(`[name="${name}"]`)}); if (!s) return false; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  const saved = (ms = 8000) => until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`, ms);
  // 按畫布上第 n 顆「＋」（-1：最後那一顆），等區塊清單出來，挑一種
  const addAt = async (n, type) => { await b.sleep(500); await cvPress(n < 0 ? '.pe__add.is-last span' : '.pe__add span', Math.max(0, n)); if (!(await until(`document.querySelector('#pg-pop')`, 4000))) return false; await b.sleep(450); return press(`#pg-pop [data-pg="add:${type}"]`); };
  // 用真的滑鼠拖：兩個位置在同一次量好（中間不能再捲動畫布，不然前一個位置就不對了）
  const cvDrag = async (js) => { const [p, q] = await run(`const f = document.querySelector('#pg-frame'), r = f.getBoundingClientRect(), s = r.width / f.offsetWidth, d = f.contentDocument; const at = (x, y) => [Math.round(r.left + x * s), Math.round(r.top + y * s)]; const mid = (el) => { const e = el.getBoundingClientRect(); return [e.left + e.width / 2, e.top + e.height / 2]; }; ${js}`); await b.drag(p[0], p[1], q[0], q[1], 20); };

  /* ---------- 進「版面」頁 ---------- */
  console.log('\n創作者後台：選單與「版面」頁（卡拉）');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  // 業主版-FR-023：沒帶 # 時先開的是「總覽」；「版面」改叫「頁面」，要看頁面編輯器按側欄的「頁面」（或開 studio.html#/page）
  await goto('/studio.html');
  ok('先開的是「總覽」', await until(`document.querySelector('#side .nav__item.is-on')?.dataset.view === 'home' && document.querySelector('#view h1')?.textContent === '總覽'`), await run(`return document.querySelector('#view')?.textContent.slice(0, 60);`));
  const side = await run(`return { labels: [...document.querySelectorAll('#side .nav__label')].map((x) => x.textContent), items: [...document.querySelectorAll('#side [data-view]')].map((x) => [x.dataset.view, x.textContent]) };`);
  // 業主版-FR-026：最後一組多了「收費方式」；「客製」只有開著客製影片時才有（示範資料預設關著）
  ok('側欄：總覽、頁面、內容（影片、貼文）、會員（方案、等級、支持者、追蹤者）、收入、收費方式', JSON.stringify(side) === JSON.stringify({ labels: ['內容', '會員'], items: [['home', '總覽'], ['page', '頁面'], ['videos', '影片'], ['posts', '貼文'], ['plans', '方案'], ['levels', '等級'], ['fans', '支持者'], ['followers', '追蹤者'], ['earnings', '收入'], ['pricing', '收費方式']] }), side);
  await b.sleep(800);   // 等換頁的過場跑完再按
  await press('#side [data-view="page"]');
  ok('按側欄的「頁面」：換到頁面編輯器，標題寫「頁面」', await until(`document.querySelector('#side .nav__item.is-on')?.dataset.view === 'page' && document.querySelector('#view h1')?.textContent === '頁面' && location.hash === '#/page'`), await run(`return document.querySelector('#view')?.textContent.slice(0, 60);`));
  ok('畫布與設定欄出現', await until(`document.querySelector('#pg-frame') && document.querySelector('#pg-form')`));
  ok('上面寫「還沒自訂 · 現在是原本的排法」，「發佈」不能按', JSON.stringify(await note()) === JSON.stringify(['default', '還沒自訂 · 現在是原本的排法']) && (await run(`return document.querySelector('#pg-publish').disabled;`)) === true, await note());
  ok('這一頁只有一顆白色主按鈕（發佈）', (await run(`return [...document.querySelectorAll('.btn--primary')].map((x) => x.textContent);`)).join() === '發佈');
  let f = await fields();
  ok('設定欄帶著現在的名稱與介紹；一句話是空的、沒有連結', f.name === DEMO.creator.name && f.about === DEMO.creator.about && f.tag === '' && f.links.length === 0, f);

  console.log('\n畫布：就是創作者頁本身');
  ok('畫布畫出來了：名稱、三個方案、六支影片', await canvasHas(`document.querySelector('.cpage .creator__name')?.textContent === ${JSON.stringify(DEMO.creator.name)} && document.querySelectorAll('.plan:not(.is-skel)').length === 3 && document.querySelectorAll('#works .card').length === 6`), await canvas(`return document.body.textContent.slice(0, 120);`));
  const cv = await canvas(`return { side: !!document.querySelector('#side, #dock, .foot'), about: document.querySelector('.creator__about')?.textContent, follow: document.querySelector('#follow')?.textContent, mine: !!document.querySelector('.creator__mine'),
    btns: [...document.querySelectorAll('.plan .btn')].map((x) => x.textContent), locks: [...document.querySelectorAll('#works .thumb__lock')].map((x) => x.textContent).sort(), level: !!document.querySelector('.level.is-grey'),
    order: [...document.querySelectorAll('.cblk')].map((x) => x.className.replace('cblk cblk--', '')), width: innerWidth };`);
  ok('畫布裡沒有側欄、底部選單、頁尾', cv && cv.side === false, cv);
  ok('畫布照「登入了、還沒有方案的觀眾」畫：有追蹤、三顆選擇方案、要方案的四支影片有鎖頭、等級條是灰的', cv.follow === '追蹤' && !cv.mine && JSON.stringify(cv.btns) === JSON.stringify(['選擇銅牌', '選擇銀牌', '選擇黃金']) && JSON.stringify(cv.locks) === JSON.stringify(['銀牌', '銀牌', '銅牌', '黃金'].sort()) && cv.level, cv);
  ok('預設的版面：介紹、我的等級、方案、影片', JSON.stringify(cv.order) === JSON.stringify(['about', 'level', 'plans', 'videos']) && cv.about === DEMO.creator.about, cv.order);
  const box = await run(`const s = document.querySelector('#pg-stage').getBoundingClientRect(), f = document.querySelector('#pg-frame'), r = f.getBoundingClientRect(); return { stage: [Math.round(s.width), Math.round(s.height)], frame: [f.offsetWidth, f.offsetHeight], shown: [Math.round(r.width), Math.round(r.height)], scale: f.style.transform };`);
  ok('電腦預覽：畫布照比較寬的版面排（至少 1000）再縮小，剛好填滿外框', box.frame[0] >= 1000 && cv.width === box.frame[0] && Math.abs(box.shown[0] - box.stage[0]) <= 1 && Math.abs(box.shown[1] - box.stage[1]) <= 2 && /^scale\(0\.\d+\)$/.test(box.scale), box);
  await b.sleep(600);
  const followed = await (async () => { const c = await run(`const f = document.querySelector('#pg-frame'), r = f.getBoundingClientRect(), s = r.width / f.offsetWidth; const el = f.contentDocument.querySelector('#follow').getBoundingClientRect(); return [Math.round(r.left + (el.left + el.width / 2) * s), Math.round(r.top + (el.top + el.height / 2) * s)];`); await b.click(c[0], c[1]); await b.sleep(500); return (await api('GET', '/api/creators/' + demo.creatorId)).data.me.following; })();
  ok('畫布裡的按鈕不會動：真的用滑鼠按「追蹤」，沒有追蹤、畫布也沒有跳走', followed === false && await canvasHas(`location.pathname.endsWith('/canvas.html') && document.querySelector('#follow')?.textContent === '追蹤' && !document.querySelector('#auth-modal, #buy-modal')`), followed);

  /* ---------- 改一句話：畫布馬上換，停手自動存 ---------- */
  console.log('\n改一句話、名稱、介紹');
  await type('[name=ptag]', '每週五晚上更新 <旅行>');
  ok('打完的當下畫布就出現一句話（還沒存也看得到）', (await canvas(`return document.querySelector('.cpage__tag')?.textContent;`)) === '每週五晚上更新 <旅行>', await canvas(`return document.querySelector('.cpage__tag')?.outerHTML;`));
  ok('一句話裡的 < > 是文字，不會變成網頁的標籤', (await canvas(`return document.querySelectorAll('.cpage__tag *').length;`)) === 0);
  ok('停手之後自動存：上面寫「已存成草稿 · 有 1 處還沒發佈」，「發佈」可以按了', await state('draft') && (await note())[1] === '已存成草稿 · 有 1 處還沒發佈' && (await run(`return document.querySelector('#pg-publish').disabled;`)) === false, await note());
  let ed = (await api('GET', '/api/creator/page')).data;
  ok('後台真的有草稿了，而且只記了改過的那一項', ed.hasDraft && JSON.stringify(ed.page.head) === JSON.stringify({ tagline: '每週五晚上更新 <旅行>' }), ed.page.head);
  ok('還沒發佈：觀眾讀創作者，沒有自訂的版面', (await api('GET', '/api/creators/' + demo.creatorId)).data.page === undefined);
  await type('[name=pname]', '卡拉的旅行手帳');
  await type('[name=pabout]', '第一段。\n\n第二段：每週上傳一支。');
  ok('改名稱與介紹：畫布跟著換（頭像的字也換）', (await canvas(`return [document.querySelector('.creator__name').textContent, document.querySelector('.creator__about').textContent, document.querySelector('.creator__avatar').textContent];`)).join('|') === '卡拉的旅行手帳|第一段。\n\n第二段：每週上傳一支。|卡');
  ok('自動存：有 3 處還沒發佈', await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 3 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`), await note());
  await type('[name=pname]', '');
  ok('名稱清空：存不進去，停手之後寫出原因，「發佈」不能按', await until(`document.querySelector('#pg-err') && !document.querySelector('#pg-err').hidden && document.querySelector('#pg-err').textContent === '創作者的名稱不能是空的。'`) && (await note())[0] === 'problem' && (await run(`return document.querySelector('#pg-publish').disabled;`)) === true, await note());
  await type('[name=pname]', DEMO.creator.name);
  ok('把名稱改回原本的：原因收起來；名稱和發佈的一樣就不算改過（剩 2 處）', await until(`document.querySelector('#pg-err').hidden && document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 2 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`), await note());
  ok('草稿裡沒有名稱（只記改過的）', (await api('GET', '/api/creator/page')).data.page.head.name === undefined);

  /* ---------- 連結 ---------- */
  console.log('\n連結');
  await b.sleep(500);
  await record('page-add-link', () => press('#pg-add-link'), 800);
  ok('按「加一個連結」：多一列，焦點在它的名稱', await until(`document.querySelectorAll('.pglink').length === 1 && document.activeElement?.name === 'llabel'`), await run(`return [document.querySelectorAll('.pglink').length, document.activeElement?.name];`));
  ok('空白的一列不算改過（還是 2 處）', (await note())[1] === '已存成草稿 · 有 2 處還沒發佈', await note());
  await type('.pglink[data-link="0"] [name=llabel]', 'Instagram');
  await type('.pglink[data-link="0"] [name=lurl]', 'https://instagram.com/cara');
  const link = async () => canvas(`return [...document.querySelectorAll('.cpage__links a')].map((a) => [a.textContent, a.href, a.target, a.rel]);`);
  ok('名稱與網址都填好：畫布出現連結，另開分頁、不帶來源', JSON.stringify(await link()) === JSON.stringify([['Instagram', 'https://instagram.com/cara', '_blank', 'noopener nofollow']]), await link());
  await state('draft');
  await b.sleep(400);
  await press('#pg-add-link');
  await until(`document.querySelectorAll('.pglink').length === 2`);
  await type('.pglink[data-link="1"] [name=llabel]', 'YouTube');
  await type('.pglink[data-link="1"] [name=lurl]', 'youtube.com/cara');
  ok('網址沒有 https:// 開頭：停手之後寫出原因，「發佈」不能按；畫布上先不畫這一個', await until(`!document.querySelector('#pg-err').hidden && document.querySelector('#pg-err').textContent.includes('http:// 或 https:// 開頭')`) && (await note())[0] === 'problem' && (await link()).length === 1, [await note(), await link()]);
  await type('.pglink[data-link="1"] [name=lurl]', 'https://youtube.com/@cara');
  ok('改對了：原因收起來，畫布出現第二個連結，自動存（3 處）', await until(`document.querySelector('#pg-err').hidden && document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 3 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`) && (await link()).length === 2, [await note(), await link()]);
  await shot('業主版-創作者後台-版面.png');
  await b.sleep(400);
  await record('page-del-link', () => press('.pglink[data-link="0"] .pglink__x'), 800);
  ok('拿掉第一個連結：剩 YouTube 一列，畫布也只剩它', await until(`document.querySelectorAll('.pglink').length === 1`) && (await fields()).links[0][0] === 'YouTube' && JSON.stringify((await link()).map((x) => x[0])) === '["YouTube"]', [await fields(), await link()]);
  await state('draft');
  ok('連結最多 5 個：加到第 5 個之後「加一個連結」不能按', await (async () => { for (let i = 0; i < 4; i++) { await b.sleep(450); await press('#pg-add-link'); } await b.sleep(500); return run(`return document.querySelectorAll('.pglink').length === 5 && document.querySelector('#pg-add-link').disabled;`); })(), await run(`return document.querySelectorAll('.pglink').length;`));
  for (let i = 0; i < 4; i++) { await b.sleep(450); await press('.pglink[data-link="1"] .pglink__x'); }
  await until(`document.querySelectorAll('.pglink').length === 1`);

  /* ---------- 電腦／手機 ---------- */
  console.log('\n電腦／手機預覽');
  await b.sleep(500);
  await record('page-device', () => press('[data-name="pg-device"] .seg__item[data-value="phone"]'), 900);
  const phone = await run(`const f = document.querySelector('#pg-frame'), s = document.querySelector('#pg-stage').getBoundingClientRect(), r = f.getBoundingClientRect(); return { w: f.offsetWidth, inner: f.contentWindow.innerWidth, t: f.style.transform, mid: Math.abs((r.left + r.width / 2) - (s.left + s.width / 2)) };`);
  ok('按「手機」：畫布變成 390 寬、不縮放、放中間', phone.w === 390 && phone.inner === 390 && phone.t === 'none' && phone.mid <= 1, phone);
  // 業主版-FR-023（方案 5.4）：手機上方案卡是可以左右滑的一排（原本排成一欄）
  ok('手機的畫布：方案是可以左右滑的一排（三張在同一排、一張接一張），整頁沒有超出畫面', await canvas(`const ps = [...document.querySelectorAll('.plan')].map((x) => x.getBoundingClientRect()), p = ps.map((r) => Math.round(r.left)); return new Set(ps.map((r) => Math.round(r.top))).size === 1 && p.every((x, i) => !i || x > p[i - 1]) && document.documentElement.scrollWidth <= innerWidth;`), await canvas(`return [document.documentElement.scrollWidth, innerWidth];`));
  await shot('業主版-創作者後台-版面-手機預覽.png');
  await b.sleep(400);
  await press('[data-name="pg-device"] .seg__item[data-value="desktop"]');
  ok('按回「電腦」：畫布變回寬的版面', await until(`document.querySelector('#pg-frame').offsetWidth >= 1000 && document.querySelector('#pg-frame').style.transform.startsWith('scale(')`));

  /* ---------- 重新整理：草稿還在 ---------- */
  console.log('\n重新整理、另一個分頁');
  await state('draft');
  await run(`location.reload(); return true;`).catch(() => {});
  await b.sleep(600);
  ok('重新整理之後草稿還在：一句話、介紹、連結都是剛才改的，上面寫還有 3 處沒發佈', await until(`document.querySelector('#pg-form') && document.querySelector('#pg-note')?.dataset.state === 'draft'`) && JSON.stringify(await fields()) === JSON.stringify({ name: DEMO.creator.name, tag: '每週五晚上更新 <旅行>', about: '第一段。\n\n第二段：每週上傳一支。', links: [['YouTube', 'https://youtube.com/@cara']] }) && (await note())[1] === '已存成草稿 · 有 3 處還沒發佈', [await fields(), await note()]);
  ok('畫布也是草稿的樣子', await canvasHas(`document.querySelector('.cpage__tag')?.textContent === '每週五晚上更新 <旅行>' && document.querySelectorAll('.cpage__links a').length === 1`));
  // 另一個分頁存了一次（用同一個人的身分直接呼叫後台）
  const other = async (tagline) => { const e = (await api('GET', '/api/creator/page')).data; return api('PUT', '/api/creator/page/draft', { page: { ...e.page, head: { ...(e.page.head || {}), tagline } }, seq: e.seq }); };
  ok('（另一個分頁把一句話存成別的）', (await other('另一個分頁存的')).status === 200);
  await type('[name=ptag]', '這個分頁又改了');
  ok('這個分頁再改：不會默默蓋掉，寫「別的地方改過了」，有「載入最新的」「用這一份蓋過去」；「發佈」不能按', await until(`document.querySelector('#pg-conflict')`) && (await note())[0] === 'conflict' && (await run(`return [...document.querySelectorAll('#pg-conflict .btn')].map((x) => x.textContent).join();`)) === '載入最新的,用這一份蓋過去' && (await run(`return document.querySelector('#pg-publish').disabled;`)) === true, await note());
  ok('後台的草稿還是另一個分頁存的那一份', (await api('GET', '/api/creator/page')).data.page.head.tagline === '另一個分頁存的');
  await b.sleep(500);
  await record('page-conflict-reload', () => press('[data-pg="reload"]'), 800);
  ok('按「載入最新的」：欄位與畫布換成另一個分頁存的，提示收起來', await until(`!document.querySelector('#pg-conflict') && document.querySelector('[name=ptag]')?.value === '另一個分頁存的'`) && (await canvas(`return document.querySelector('.cpage__tag')?.textContent;`)) === '另一個分頁存的', await fields());
  ok('（另一個分頁又存了一次）', (await other('另一個分頁第二次存的')).status === 200);
  await type('[name=ptag]', '每週五晚上更新');
  await until(`document.querySelector('#pg-conflict')`);
  await b.sleep(500);
  await press('[data-pg="force"]');
  ok('按「用這一份蓋過去」：存進去了，提示收起來', await until(`!document.querySelector('#pg-conflict') && document.querySelector('#pg-note')?.dataset.state === 'draft'`) && (await api('GET', '/api/creator/page')).data.page.head.tagline === '每週五晚上更新', await note());

  /* ---------- 發佈 ---------- */
  console.log('\n發佈');
  await b.sleep(500);
  await record('page-publish', () => press('#pg-publish'), 900);
  ok('按「發佈」：出現提示，上面改寫「已發佈」加日期，「發佈」不能再按', await toastIs('已發佈，觀眾看到的是新的頁面') && await until(`document.querySelector('#pg-note')?.dataset.state === 'live' && /^已發佈 · \\d{4}\\.\\d\\d\\.\\d\\d$/.test(document.querySelector('#pg-note').textContent) && document.querySelector('#pg-publish').disabled`), await note());
  const live = (await api('GET', '/api/creators/' + demo.creatorId)).data;
  ok('後台：觀眾看得到自訂的版面了（一句話、介紹、連結）', live.page && live.page.version === 1 && live.creator.tagline === '每週五晚上更新' && live.creator.about === '第一段。\n\n第二段：每週上傳一支。' && live.page.links.length === 1, live.creator);
  ok('發佈之後欄位照舊、畫布照舊', JSON.stringify(await fields()) === JSON.stringify({ name: DEMO.creator.name, tag: '每週五晚上更新', about: '第一段。\n\n第二段：每週上傳一支。', links: [['YouTube', 'https://youtube.com/@cara']] }) && await canvasHas(`document.querySelector('.cpage__tag')?.textContent === '每週五晚上更新'`), await fields());

  /* ---------- 收款資料搬到「收入」 ---------- */
  console.log('\n收入：收款資料');
  await b.sleep(500);
  await press('#side [data-view="earnings"]');
  ok('「收入」頁有收款資料，帶著現在的', await until(`document.querySelector('#payout-form')`) && (await run(`return document.querySelector('#payout-form').elements.payout.value;`)) === DEMO.creator.payout);
  ok('這一頁只有一顆白色主按鈕（儲存）', (await run(`return [...document.querySelectorAll('.btn--primary')].map((x) => x.textContent);`)).join() === '儲存');
  await type('#payout-form [name=payout]', 'USDT（TRC-20）示範地址');
  await press('#payout-form button[type=submit]');
  ok('改收款資料、按儲存：出現提示，後台換了；名稱沒有被動到', await toastIs('收款資料已儲存') && JSON.stringify(await run(`const c = (await (await fetch('/api/creator/me')).json()).creator; return [c.payout, c.name];`)) === JSON.stringify(['USDT（TRC-20）示範地址', DEMO.creator.name]));
  await b.sleep(500);
  await type('#payout-form [name=payout]', DEMO.creator.payout);
  await press('#payout-form button[type=submit]');
  await toastIs('收款資料已儲存');
  await b.sleep(400);
  await press('#side [data-view="page"]');
  ok('回到「版面」：寫著已發佈，畫布重新接上', await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`) && await canvasHas(`document.querySelector('.cpage__tag')?.textContent === '每週五晚上更新'`));

  /* ---------- 封面與頭像（查核點 2） ---------- */
  console.log('\n封面與頭像：放上去');
  const cid = demo.creatorId;
  const bigPng = await makePic('cover-big.png', 3200, 1800, 'image/png');                    // 很大的橫圖：要縮到長邊 2560
  const tallJpg = withExif(await makePic('avatar-tall.jpg', 900, 1400, 'image/jpeg'));       // 直的相片，帶著相機寫進去的資料：要裁成正方形、資料要去掉
  const notPic = join(tmp, 'note.png'); writeFileSync(notPic, '這不是圖片');
  const gif = join(tmp, 'moving.gif'); writeFileSync(gif, Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64'));
  const V04 = fileURLToPath(new URL('../site/media/v04.webp', import.meta.url)), V05 = fileURLToPath(new URL('../site/media/v05.webp', import.meta.url));   // 截圖用：和樣板同一張封面、同一張頭像
  const s0 = [await slot('cover'), await slot('avatar')];
  ok('設定欄有封面與頭像兩個格子：還沒放，各有一句說明，只收 PNG、JPEG、WebP、AVIF', !!s0[0] && !!s0[1] && s0[0].empty && s0[1].empty && s0[0].label === '放封面' && s0[1].label === '放頭像' && s0[0].side === '選填 · 橫的圖最好看' && s0[1].side === '選填 · 會裁成圓的' && s0[0].accept === 'image/png,image/jpeg,image/webp,image/avif', s0);
  const top0 = await fieldTop();
  await b.slowUpload(24);   // 傳慢一點，才看得到「正在放上去」的樣子
  await files('[data-pg-file="cover"]', [bigPng]);
  let mid = await during('cover');
  ok('選好封面：格子馬上顯示這一張、右上角寫「正在放上去…」，兩個格子暫時都不能按，畫布還沒換', !!mid && mid.side === '正在放上去…' && mid.preview === 'blob:' && mid.allOff && mid.canvasCover === false, mid);
  await b.slowUpload(0);
  ok('傳好了：格子是這一張，右上角變成「換一張」「拿掉」', await settled('cover') && JSON.stringify((await slot('cover')).btns) === '["換一張","拿掉"]' && (await slot('cover')).label === '換封面' && (await slot('cover')).loaded > 0 && !(await slot('avatar')).off, await slot('cover'));
  ok('放上封面的前後，下面的欄位都沒有被推動', mid.top === top0 && (await fieldTop()) === top0, [top0, mid.top, await fieldTop()]);
  ok('畫布換上封面（圖已經在了）', await canvasHas(`document.querySelector('.cpage.has-cover .cpage__cover img')?.naturalWidth > 0`));
  ok('自動存：有 1 處還沒發佈', await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 1 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`), await note());
  ed = (await api('GET', '/api/creator/page')).data;
  const cover1 = ed.page.head.cover;
  ok('草稿只記圖片代號；後台記著這張圖：封面、縮到長邊 2560（原本 3200 × 1800）', IMG.test(cover1) && JSON.stringify(ed.images[cover1]) === JSON.stringify({ url: `/cimg/${cid}/${cover1}.jpg`, kind: 'cover', w: 2560, h: 1440 }), [ed.page.head, ed.images]);
  let got = await fetched(`/cimg/${cid}/${cover1}.jpg`);
  ok('這張圖誰都拿得到：是 JPEG，可以讓瀏覽器記很久、不會被當成別的東西執行', got.status === 200 && got.type === 'image/jpeg' && got.jpeg && /immutable/.test(got.cache) && got.sniff === 'nosniff', got);
  ok('還沒發佈：觀眾讀創作者，沒有封面', (await api('GET', '/api/creators/' + cid)).data.creator.cover == null);

  await b.slowUpload(12);
  await files('[data-pg-file="avatar"]', [tallJpg]);
  mid = await during('avatar');
  ok('選好頭像：傳的時候「發佈」暫時不能按，畫布的頭像還是字', !!mid && mid.side === '正在放上去…' && mid.publishOff === true && mid.canvasAvatar === false, mid);
  await b.slowUpload(0);
  ok('傳好了：畫布的頭像換成圖，「發佈」又可以按', await settled('avatar') && await canvasHas(`document.querySelector('.creator__avatar.has-pic img')?.naturalWidth > 0 && !document.querySelector('.creator__avatar').textContent.trim()`) && await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 2 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft' && !document.querySelector('#pg-publish').disabled`), await note());
  ed = (await api('GET', '/api/creator/page')).data;
  const avatar1 = ed.page.head.avatar;
  ok('頭像從中間裁成正方形、縮到 512（原本 900 × 1400）', IMG.test(avatar1) && JSON.stringify(ed.images[avatar1]) === JSON.stringify({ url: `/cimg/${cid}/${avatar1}.jpg`, kind: 'avatar', w: 512, h: 512 }), ed.images[avatar1]);
  got = await fetched(`/cimg/${cid}/${avatar1}.jpg`);
  ok('存下來的頭像裡沒有相機寫進去的資料（原本的檔案有）', got.status === 200 && got.jpeg && got.exif === false && readFileSync(tallJpg).includes('Exif'), got);
  const raw = await run(`const bin = atob(${JSON.stringify(readFileSync(tallJpg).toString('base64'))}); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const r = await fetch('/api/creator/page/images?kind=avatar', { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: u }); return { status: r.status, error: (await r.json()).error };`);
  ok('不經過按鈕、直接把原本的相片送給後台：不收（所以上面那一張真的是按鈕先去掉資料的）', raw.status === 400 && raw.error.includes('相機'), raw);

  console.log('\n封面與頭像：選錯檔案、換一張、拿掉');
  await files('[data-pg-file="cover"]', [notPic]);
  ok('選到打不開的檔案：格子下面寫出原因，封面還是原本那一張', await until(`document.querySelector('.pgpic--cover .pgpic__msg')?.textContent === '沒有放上去：這張圖打不開，請換一張。'`) && (await slot('cover')).loaded > 0 && (await api('GET', '/api/creator/page')).data.page.head.cover === cover1, await slot('cover'));
  await b.sleep(500);
  await files('[data-pg-file="avatar"]', [gif]);
  ok('選到 GIF：寫「只收 PNG、JPEG、WebP、AVIF 圖片」；封面那一格的原因還在', await until(`document.querySelector('.pgpic--avatar .pgpic__msg')?.textContent === '沒有放上去：只收 PNG、JPEG、WebP、AVIF 圖片。'`) && (await slot('cover')).msg !== '' && (await slot('avatar')).loaded > 0, [await slot('cover'), await slot('avatar')]);
  await b.sleep(600);
  await record('page-cover-swap', () => b.files('[data-pg-file="cover"]', [V04]), 1500);
  ok('封面換一張：原因收起來，格子與畫布換成新的那一張', await settled('cover') && (await slot('cover')).msg === '' && (await slot('cover')).loaded > 0 && await canvasHas(`document.querySelector('.cpage__cover img')?.naturalWidth > 0`), await slot('cover'));
  ok('自動存：草稿記的是新的那一張的代號', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`) && (await (async () => { const h = (await api('GET', '/api/creator/page')).data.page.head; return IMG.test(h.cover) && h.cover !== cover1 && h.avatar === avatar1; })()), (await api('GET', '/api/creator/page')).data.page.head);
  await b.sleep(600);
  await record('page-avatar-swap', () => b.files('[data-pg-file="avatar"]', [V05]), 1500);
  ok('頭像換一張：原因收起來', await settled('avatar') && (await slot('avatar')).msg === '' && (await slot('avatar')).loaded > 0, await slot('avatar'));
  await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`);
  await b.sleep(600);
  await record('page-cover-drop', () => press('[data-pg="drop:cover"]'), 1100);
  ok('按封面的「拿掉」：格子空了、寫回說明，畫布沒有封面，下面的欄位沒有被推動', await until(`document.querySelector('.pgpic--cover .pgpic__pic.is-empty')`) && (await slot('cover')).side === '選填 · 橫的圖最好看' && await canvasHas(`!document.querySelector('.cpage__cover') && !document.querySelector('.cpage.has-cover')`) && (await fieldTop()) === top0, [await slot('cover'), await fieldTop()]);
  ok('自動存：剩 1 處（頭像）；草稿裡沒有封面那一項', await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 1 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`) && !('cover' in (await api('GET', '/api/creator/page')).data.page.head), await note());
  await b.sleep(600);
  await record('page-cover-put', () => b.files('[data-pg-file="cover"]', [V04]), 1600);
  ok('再放一次封面：畫布又有封面', await settled('cover') && await canvasHas(`document.querySelector('.cpage.has-cover .cpage__cover img')?.naturalWidth > 0`));
  await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 2 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`);
  await b.sleep(500);
  await record('page-type-cover', async () => { for (const t of ['每週五晚上更新！', '每週五晚上更新！！', '每週五晚上更新！', '每週五晚上更新']) { await type('[name=ptag]', t); await b.sleep(70); } }, 400);
  ok('有封面與頭像的時候打字：畫布每重畫一次，兩張圖都是當場就在（不會先空一格）', (await canvas(`const a = document.querySelector('.cpage__cover img'), v = document.querySelector('.creator__avatar img'); return a.complete && a.naturalWidth > 0 && a.decoding === 'sync' && v.complete && v.naturalWidth > 0 && v.decoding === 'sync';`)) === true);
  await until(`document.querySelector('#pg-note')?.textContent === '已存成草稿 · 有 2 處還沒發佈' && document.querySelector('#pg-note').dataset.state === 'draft'`);
  // 截圖之前把游標移開、欄位不要有焦點：不然圖上會有滑鼠移上去的樣子與藍色的框
  await run(`if (document.activeElement) document.activeElement.blur(); return true;`);
  await b.move(720, 60);
  await shot('業主版-創作者後台-版面-封面與頭像.png');

  console.log('\n封面與頭像：重新整理、發佈');
  await run(`location.reload(); return true;`).catch(() => {});
  await b.sleep(600);
  ok('重新整理之後：兩個格子的圖都還在（這次是網站上的那一張），畫布也有，上面寫還有 2 處沒發佈', await until(`document.querySelector('#pg-form') && document.querySelector('#pg-note')?.dataset.state === 'draft'`) && await openItem('head') && await until(`document.querySelector('.pgpic--cover img')?.naturalWidth > 0 && document.querySelector('.pgpic--avatar img')?.naturalWidth > 0`) && (await slot('cover')).img.startsWith(`/cimg/${cid}/`) && (await slot('avatar')).img.startsWith(`/cimg/${cid}/`)
    && await canvasHas(`document.querySelector('.cpage__cover img')?.naturalWidth > 0 && document.querySelector('.creator__avatar img')?.naturalWidth > 0`) && (await note())[1] === '已存成草稿 · 有 2 處還沒發佈', [await slot('cover'), await slot('avatar'), await note()]);
  ed = (await api('GET', '/api/creator/page')).data;
  const cover2 = ed.page.head.cover, avatar2 = ed.page.head.avatar;
  await b.sleep(500);
  await press('#pg-publish');
  ok('發佈：寫著已發佈', await toastIs('已發佈，觀眾看到的是新的頁面') && await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await note());
  const live2 = (await api('GET', '/api/creators/' + cid)).data;
  ok('觀眾讀創作者：有頭像與封面的網址（就是剛才那兩張），版面是第 2 版', live2.creator.avatar === `/cimg/${cid}/${avatar2}.jpg` && live2.creator.cover === `/cimg/${cid}/${cover2}.jpg` && live2.page.version === 2, live2.creator);
  ok('發佈之後格子照舊、畫布照舊', (await slot('cover')).loaded > 0 && (await slot('avatar')).loaded > 0 && JSON.stringify((await slot('cover')).btns) === '["換一張","拿掉"]' && await canvasHas(`document.querySelector('.cpage__cover img')?.naturalWidth > 0`), await slot('cover'));

  /* ---------- 區塊（查核點 3） ---------- */
  console.log('\n區塊：選取');
  const V01 = fileURLToPath(new URL('../site/media/v01.webp', import.meta.url));
  ok('畫布上，最前面、列與列之間、最後面各有一顆「＋」（三列 → 四顆）；最後那一顆一直看得到，其他的滑鼠移過去才出現', (await canvas(`const a = [...document.querySelectorAll('.pe__add')]; return a.length === 4 && getComputedStyle(a.at(-1)).opacity === '1' && getComputedStyle(a[1]).opacity === '0';`)) === true, await canvas(`return document.querySelectorAll('.pe__add').length;`));
  await cvPress('.cblk--about');
  ok('點畫布上的「介紹」：出現外框與小工具列（寫著「介紹」），設定欄切到「區塊」', await titleIs('介紹') && (await insp()).tab === 'block' && await ringOn('.cblk--about') && (await picked()).name === '介紹', [await insp(), await picked()]);
  ok('「介紹」一頁只能一個：小工具列的「複製」不能按，其他三顆可以', (await picked()).off === 'dup', await picked());
  ok('這一列是 1 欄，沒有欄寬可以選', JSON.stringify(await insp()) === JSON.stringify({ tab: 'block', title: '介紹', cols: '1', ratio: '' }), await insp());
  await b.sleep(600);
  await record('page-blk-pick', () => cvPress('.cblk--plans'), 800);
  ok('再點「方案」：外框滑到方案上；一頁只能一個，「複製」不能按；有販售中的方案也可以刪（業主版-FR-022）', await titleIs('方案') && await ringOn('.cblk--plans') && (await picked()).off === 'dup', await picked());
  await b.sleep(600);
  // 業主版-FR-023：頁首不再是「空白」——點它會進設定欄的「頁首」；真的空白（內容旁邊的留白）才是取消選取、回第一層
  await cvPress('.creator__facts');
  ok('點畫布上頁首那一行資料：設定欄進「頁首」（封面、頭像、名稱…）；畫布上頁首有外框、沒有小工具列', await until(`document.querySelector('#pg-body').dataset.view === 'head' && document.querySelector('.pgpic--cover') && document.querySelector('[name=pname]')`) && await until(`document.querySelector('#pg-title').textContent === '頁首'`) && await (async () => { for (let i = 0; i < 14; i++) { if (await headRinged()) return true; await b.sleep(150); } return false; })(), [await insp(), await picked()]);
  await b.sleep(600);
  await cvBlank();
  ok('點畫布的空白處：取消選取，設定欄回第一層「結構」（頁首、每一列區塊、加區塊、顏色、版本）', await until(`document.querySelector('#pg-body').dataset.view === 'root' && document.querySelector('#pg-title').textContent === '結構' && document.querySelector('#pg-rows')`) && await canvasHas(`document.querySelector('.pe__ring').hidden`) && (await picked()) === null, [await insp(), await picked()]);
  await b.sleep(600);
  await record('page-tab', () => press('[data-pg="open:head"]'), 800);
  ok('在第一層按「頁首」：設定欄進到頁首的設定（封面、頭像、名稱…）', await until(`document.querySelector('.pgpic--cover') && document.querySelector('[name=pname]')`) && (await slotNow('cover')).loaded > 0);

  console.log('\n區塊：加一個、填內容');
  await b.sleep(600);
  await record('page-blk-pop', () => cvPress('.pe__add.is-last span'), 800);
  const popNow = await run(`const p = document.querySelector('#pg-pop'); if (!p) return null; const r = p.getBoundingClientRect(); return { items: [...p.querySelectorAll('.pgpop__item')].map((x) => x.querySelector('b').textContent + (x.disabled ? '×' : '')), notes: [...p.querySelectorAll('.pgpop__item:disabled span')].map((x) => x.textContent), labels: [...p.querySelectorAll('.pgpop__label')].map((x) => x.textContent), inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };`);
  ok('按最後那一顆「＋」：區塊清單長出來（內建五種、自訂六種），整個在畫面裡；已經在頁面上的三種不能再加', !!popNow && JSON.stringify(popNow.items) === JSON.stringify(['介紹×', '方案×', '影片', '精選影片', '我的等級×', '文字', '圖片', '單支影片', '按鈕', '留白', '分隔線']) && popNow.notes.length === 3 && popNow.notes.every((x) => x === '已經在頁面上') && popNow.labels.join() === '內建,自訂' && popNow.inView, popNow);
  await b.key('Escape');
  ok('按 Esc：清單收起來，版面沒有變', await until(`!document.querySelector('#pg-pop')`) && (await shape()).length === 3, await shape());
  await b.sleep(500);
  await cvPress('.pe__add span', 1);
  await until(`document.querySelector('#pg-pop')`);
  await b.sleep(500);
  await record('page-blk-add', () => press('#pg-pop [data-pg="add:text"]'), 1000);
  ok('按第一列下面的「＋」、挑「文字」：那個位置多一列，是還沒有內容的文字區塊（畫布上有一行留位），已經選著它', await titleIs('文字') && JSON.stringify(await shape()) === JSON.stringify(['about+level', 'text', 'plans', 'videos']) && (await canvas(`return document.querySelector('.cblk--text .cblk__hollow')?.textContent;`)) === '文字：還沒有內容' && (await picked()).name === '文字', [await shape(), await picked()]);
  ok('游標已經在「標題」裡，可以直接打字', await until(`document.activeElement?.name === 'b:title'`, 3000), await run(`return document.activeElement?.name || document.activeElement?.tagName;`));
  await type('[name="b:title"]', '這個月在北海道');
  await type('[name="b:body"]', '11 月都在 **道東**。\n- 釧路\n- 阿寒\n看 [拍攝筆記](https://example.com/notes)\n<img src=x onerror="window.__xss=1">');
  const txt = await canvas(`const t = document.querySelector('.cblk--text'); return { title: t.querySelector('.ctext__title')?.textContent, strong: t.querySelector('strong')?.textContent, li: [...t.querySelectorAll('li')].map((x) => x.textContent).join(), a: [...t.querySelectorAll('a')].map((x) => [x.textContent, x.getAttribute('href'), x.target, x.rel].join('|')).join(), imgs: t.querySelectorAll('img').length, xss: window.__xss === 1, hollow: !!t.querySelector('.cblk__hollow'), raw: t.textContent.includes('<img src=x') };`);
  ok('打標題與內文：畫布馬上是排好的樣子（粗體、清單、另開分頁的連結）；寫進去的 HTML 只是文字，不會變成圖、也不會被執行', JSON.stringify(txt) === JSON.stringify({ title: '這個月在北海道', strong: '道東', li: '釧路,阿寒', a: '拍攝筆記|https://example.com/notes|_blank|noopener nofollow', imgs: 0, xss: false, hollow: false, raw: true }), txt);
  ok('區塊長高了，外框跟著（還是剛好框著它）', await ringOn('.cblk--text'));
  ok('自動存：後台的草稿多了這一塊（有標題與內文），寫著有 1 處還沒發佈', await saved() && (await note())[1] === '已存成草稿 · 有 1 處還沒發佈' && (await (async () => { const x = (await api('GET', '/api/creator/page')).data.page.rows[1].cells[0][0]; return x.type === 'text' && x.title === '這個月在北海道' && x.body.startsWith('11 月都在 **道東**。'); })()), await draftRows());

  // 自動存送出去之後、後台回答之前又改了東西：後面改的也要存到。
  // 做法：讓「存草稿」的請求晚 0.45 秒才送出（等於後台回答得慢），在這段時間裡再改一次
  await run(`const real = window.fetch; window.__slowDraft = true; window.fetch = (u, o) => (window.__slowDraft && String(u).endsWith('/api/creator/page/draft') ? new Promise((r) => setTimeout(r, 450)).then(() => real(u, o)) : real(u, o)); return true;`);
  await type('[name="b:title"]', '存到一半');
  await b.sleep(900);   // 停手 0.7 秒之後開始存；現在正在存
  await type('[name="b:title"]', '這個月在北海道，下個月在九州');
  const titleSaved = async (want, ms) => { for (let t = 0; t < ms; t += 300) { if ((await api('GET', '/api/creator/page')).data.page.rows[1].cells[0][0].title === want) return true; await b.sleep(300); } return false; };
  ok('自動存送出去之後、後台回答之前又改了字：後面改的也存到了（不會被當成已經存好而漏掉）', await titleSaved('這個月在北海道，下個月在九州', 6000) && await saved(), (await api('GET', '/api/creator/page')).data.page.rows[1].cells[0][0].title);
  await run(`window.__slowDraft = false; return true;`);
  await type('[name="b:title"]', '這個月在北海道');
  await saved();

  console.log('\n區塊：欄數與欄寬、空的欄、圖片');
  await b.sleep(500);
  await record('page-blk-cols', () => press('[data-name="pg-cols"] [data-value="2"]'), 900);
  ok('把這一列改成 2 欄：右邊多一個空的欄（裡面有一顆「＋」），設定欄出現「欄寬」', JSON.stringify((await shape())[1]) === '"text | "' && (await canvas(`return document.querySelectorAll('.cpage__row:nth-child(2) .cpage__cell.is-empty .cblk__add').length;`)) === 1 && (await insp()).ratio === '1,1', [await shape(), await insp()]);
  await b.sleep(600);
  await press('[data-name="pg-ratio"] [data-value="2,1"]');
  await b.sleep(700);
  const widths = () => canvas(`return [...document.querySelectorAll('.cpage__row:nth-child(2) > .cpage__cell')].map((c) => Math.round(c.getBoundingClientRect().width));`);
  ok('欄寬改成 2 : 1：左欄大約是右欄的兩倍寬', (await insp()).ratio === '2,1' && (await (async () => { const w = await widths(); return w.length === 2 && Math.abs(w[0] / w[1] - 2) < 0.12; })()), await widths());
  await cvPress('.cpage__row:nth-child(2) .cblk__add');
  await until(`document.querySelector('#pg-pop')`);
  await b.sleep(500);
  await press('#pg-pop [data-pg="add:pics"]');
  ok('按空欄裡的「＋」、挑「圖片」：圖片區塊放進右邊那一欄', await titleIs('圖片') && JSON.stringify((await shape())[1]) === '"text | pics"', await shape());
  await b.sleep(600);
  await files('[data-pg-file="pic"]', [V01]);
  ok('加一張圖：設定欄多一張（縮圖、說明、連結），畫布畫出來', await until(`document.querySelectorAll('.pgitem:not(.is-busy)').length === 1 && !document.querySelector('.pgitem.is-busy') && document.querySelector('.pgitem img')?.naturalWidth > 0`, 20000) && await canvasHas(`document.querySelector('.cblk--pics .cpic img')?.naturalWidth > 0`), await run(`return document.querySelector('#pg-bform')?.innerHTML.slice(0, 200);`));
  await type('[name="b:cap:0"]', '釧路港，下午四點就天黑了');
  await type('[name="b:url:0"]', 'example.com/port');
  ok('圖片的連結沒有 https:// 開頭：停手之後寫出是哪一種區塊、哪裡不對，「發佈」不能按', await until(`!document.querySelector('#pg-err').hidden && document.querySelector('#pg-err').textContent === '「圖片」區塊：圖片的連結要是 http:// 或 https:// 開頭的完整網址。'`) && (await run(`return document.querySelector('#pg-publish').disabled;`)) === true, await run(`return document.querySelector('#pg-err')?.textContent;`));
  await type('[name="b:url:0"]', 'https://example.com/port');
  const picNow = () => canvas(`const f = document.querySelector('.cblk--pics .cpic'); if (!f) return null; const r = f.querySelector('img').getBoundingClientRect(); return { cap: f.querySelector('figcaption')?.textContent, href: f.querySelector('a')?.getAttribute('href'), ratio: Math.round(r.width / r.height * 100) / 100 };`);
  ok('改對了：原因收起來；畫布的圖是 4:3，下面有說明，有連結', await until(`document.querySelector('#pg-err').hidden`) && JSON.stringify(await picNow()) === JSON.stringify({ cap: '釧路港，下午四點就天黑了', href: 'https://example.com/port', ratio: 1.33 }), await picNow());
  await saved();
  ed = (await api('GET', '/api/creator/page')).data;
  const picId = ed.page.rows[1].cells[1][0].items[0].img;
  ok('草稿記的是圖片代號；這張圖是圖片區塊用的那一種', IMG.test(picId) && ed.images[picId].kind === 'pic' && ed.images[picId].w > 0, ed.images[picId]);

  console.log('\n區塊：精選影片、單支影片、按鈕、留白、分隔線、影片的順序');
  const mine = await run(`return window.SITE.videos.filter((v) => v.creator === ${JSON.stringify(cid)}).map((v) => [v.id, window.SITE.nameOf(v)]);`);
  ok('加「精選影片」（放在兩欄那一列的下面）：還沒挑的時候畫布上是一行留位', await addAt(2, 'picks') && await titleIs('精選影片') && await canvasHas(`document.querySelector('.cblk--picks .cblk__hollow')?.textContent === '精選影片：還沒挑影片'`) && JSON.stringify(await shape()) === JSON.stringify(['about+level', 'text | pics', 'picks', 'plans', 'videos']), await shape());
  for (const i of [2, 0, 4]) { await b.sleep(600); await choose('b:pick-add', mine[i][0]); }
  await b.sleep(600);
  const pickTitles = () => canvas(`return [...document.querySelectorAll('.cblk--picks .card .card__title')].map((x) => x.textContent);`);
  ok('挑三支：畫布照挑的順序排', mine.length === 6 && JSON.stringify(await pickTitles()) === JSON.stringify([mine[2][1], mine[0][1], mine[4][1]]), await pickTitles());
  ok('同一支影片在這一頁出現兩次（「影片」與「精選影片」）：畫布裡每個形變的名字都不重複', (await canvas(`const n = [...document.querySelectorAll('[style*="view-transition-name"]')].map((x) => x.style.viewTransitionName); return n.length > 10 && new Set(n).size === n.length;`)) === true);
  await press('[data-pg="pick-down:0"]');
  await b.sleep(600);
  await press('[data-pg="pick-del:2"]');
  ok('第一支往後移、再拿掉最後一支：畫布跟著換', await until(`document.querySelectorAll('.pgpick').length === 2`) && (await (async () => { await b.sleep(500); return JSON.stringify(await pickTitles()) === JSON.stringify([mine[0][1], mine[2][1]]); })()), await pickTitles());
  ok('加「單支影片」、挑一支：畫布是一張大的卡片，連到播放頁', await addAt(-1, 'video') && await titleIs('單支影片') && await choose('b:video', mine[1][0]) && await canvasHas(`document.querySelector('.cblk--video .cvideo .card')?.getAttribute('href') === 'watch.html?v=${mine[1][0]}'`), await shape());
  ok('加「按鈕」：還沒填的時候是一行留位', await addAt(-1, 'button') && await titleIs('按鈕') && await canvasHas(`document.querySelector('.cblk--button .cblk__hollow')?.textContent === '按鈕：還沒填文字與連結'`));
  await type('[name="b:label"]', '加入 Discord');
  await type('[name="b:url"]', 'https://discord.gg/abc');
  ok('填了文字與連結：畫布是一顆安靜的按鈕（不是白色主按鈕），另開分頁', JSON.stringify(await canvas(`const a = document.querySelector('.cblk--button a'); return a ? [a.textContent, a.getAttribute('href'), a.target, a.rel, a.classList.contains('btn--quiet'), a.classList.contains('btn--primary')] : null;`)) === JSON.stringify(['加入 Discord', 'https://discord.gg/abc', '_blank', 'noopener nofollow', true, false]));
  ok('加「留白」，改成「大」：高 96', await addAt(-1, 'space') && await titleIs('留白') && (await (async () => { await b.sleep(500); await press('[data-name="pg-space"] [data-value="l"]'); await b.sleep(700); return canvas(`return Math.round(document.querySelector('.cblk--space .cspace').getBoundingClientRect().height);`); })()) === 96);
  ok('加「分隔線」', await addAt(-1, 'line') && await titleIs('分隔線') && await canvasHas(`!!document.querySelector('.cblk--line hr.cline')`));
  ok('現在的版面：九列', JSON.stringify(await shape()) === JSON.stringify(['about+level', 'text | pics', 'picks', 'plans', 'videos', 'video', 'button', 'space', 'line']), await shape());
  const firstVid = () => canvas(`return document.querySelector('#works .card .card__title')?.textContent;`);
  const newest = await firstVid();
  await b.sleep(500);
  await cvPress('#works .sec__head');
  await titleIs('影片');
  await b.sleep(600);
  await press('[data-name="pg-order"] [data-value="old"]');
  ok('選「影片」區塊，順序改成「舊的在前」：畫布上第一支換了', await until(`document.querySelector('[data-name="pg-order"] .is-on')?.dataset.value === 'old'`) && (await (async () => { await b.sleep(700); const now = await firstVid(); return !!now && now !== newest; })()), [newest, await firstVid()]);
  await press('[data-name="pg-order"] [data-value="new"]');
  await b.sleep(700);
  const back = await firstVid(), kept = await saved(), vblk = (await api('GET', '/api/creator/page')).data.page.rows[4].cells[0][0];
  ok('改回「新的在前」：和原本一樣；草稿裡這一塊沒有多記東西', back === newest && kept && vblk.type === 'videos' && Object.keys(vblk).join() === 'id,type', [newest, back, kept, vblk]);

  console.log('\n區塊：上移、下移、複製、刪除與復原');
  await b.sleep(500);
  await cvPress('.cblk--line');
  await titleIs('分隔線');
  ok('最後一列的區塊：「下移」不能按', (await picked()).off === 'down', await picked());
  await b.sleep(600);
  const topOf = (sel) => canvas(`return Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top);`);
  const lineTop = await topOf('.cblk--line');
  await record('page-blk-up', () => cvPress('.pe__bar [data-act="up"]'), 900);
  ok('按「上移」：分隔線和上面的留白對調，選取還在它身上', JSON.stringify((await shape()).slice(-3)) === JSON.stringify(['button', 'line', 'space']) && (await picked()).name === '分隔線' && await ringOn('.cblk--line'), await shape());
  ok('被搬的那一塊在畫面上留在原本的高度（是別的區塊讓開），小工具列還在游標底下', Math.abs((await topOf('.cblk--line')) - lineTop) <= 2, [lineTop, await topOf('.cblk--line')]);
  await b.sleep(600);
  const upAt = await cvAt('.pe__bar [data-act="up"]', 0, false);
  await b.click(upAt[0], upAt[1]);
  await b.sleep(140);
  await b.click(upAt[0], upAt[1]);
  ok('連按兩次「上移」（第二下按在過場還沒跑完的時候）：兩下都算，往上兩列，沒有變成取消選取', await until(`(() => { try { const d = document.querySelector('#pg-frame').contentDocument; return [...d.querySelectorAll('.cpage__row')].slice(-4).map((r) => r.querySelector('.cblk').className.replace('cblk cblk--', '')).join() === 'line,video,button,space'; } catch (e) { return false; } })()`, 5000) && (await picked())?.name === '分隔線', [await shape(), await picked()]);
  await b.sleep(700);
  await cvPress('.cblk--text');
  await titleIs('文字');
  await b.sleep(600);
  await cvPress('.pe__bar [data-act="dup"]');
  ok('複製文字區塊：正下方多一塊一樣的，選的是新的那一塊', await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelectorAll('.cblk--text').length === 2; } catch (e) { return false; } })()`) && JSON.stringify((await shape())[1]) === '"text+text | pics"' && await ringOn('.cpage__row:nth-child(2) .cpage__cell:first-child .cblk:nth-child(2)'), await shape());
  await b.sleep(700);
  await record('page-blk-del', () => cvPress('.pe__bar [data-act="del"]'), 900);
  ok('刪掉它：畫布少一塊，沒有選取；出現「已刪除「文字」」的提示，上面有一顆「復原」', await until(`document.querySelector('.toast.pgundo [data-pg="undo"]')`) && (await run(`return document.querySelector('.toast.pgundo span').textContent;`)) === '已刪除「文字」' && JSON.stringify((await shape())[1]) === '"text | pics"' && (await picked()) === null, [await shape(), await picked()]);
  await b.sleep(600);
  await record('page-blk-undo', () => press('.toast.pgundo [data-pg="undo"]'), 900);
  ok('按「復原」：那一塊回來了，又選著它；提示收起來', await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelectorAll('.cblk--text').length === 2; } catch (e) { return false; } })()`) && (await picked())?.name === '文字' && await until(`!document.querySelector('.toast.pgundo')`, 3000), await shape());
  await b.sleep(700);
  await cvPress('.pe__bar [data-act="del"]');
  await until(`(() => { try { return document.querySelector('#pg-frame').contentDocument.querySelectorAll('.cblk--text').length === 1; } catch (e) { return false; } })()`);
  await b.sleep(700);
  await cvPress('.cblk--plans');
  await titleIs('方案');
  await b.sleep(500);
  const before = JSON.stringify(await shape());   // 刪之前的樣子：復原之後要一模一樣
  await b.key('Delete');
  await b.sleep(500);
  // 業主版-FR-026：要不要提示照後台給的 onSale（有方案在賣，或客製影片開著），提示改成「方案卡與客製影片卡」
  ok('選著「方案」按鍵盤的 Delete：有販售中的方案也刪得掉（業主版-FR-022），提示寫出觀眾會看不到方案卡與客製影片卡', await until(`document.querySelector('.toast.pgundo [data-pg="undo"]')`) && !JSON.stringify(await shape()).includes('plans') && (await run(`return document.querySelector('.toast.pgundo span').textContent;`)) === '已刪除「方案」，觀眾在你的頁面上看不到方案卡與客製影片卡', [await shape(), await run(`return (document.querySelector('.toast') || {}).textContent || '';`)]);
  await b.sleep(600);
  await press('.toast.pgundo [data-pg="undo"]');
  ok('按「復原」：方案區塊回到原來的位置', await until(`(() => { try { return !!document.querySelector('#pg-frame').contentDocument.querySelector('.cblk--plans'); } catch (e) { return false; } })()`) && JSON.stringify(await shape()) === before, [await shape(), before]);

  console.log('\n區塊：拖曳');
  await b.sleep(600);
  await record('page-blk-drag', () => cvDrag(`const t = d.querySelector('.cblk--text'), p = d.querySelector('.cblk--pics'); t.scrollIntoView({ block: 'center', behavior: 'instant' }); const a = mid(t), e = p.getBoundingClientRect(); return [at(a[0], a[1]), at(e.left + e.width / 2, e.bottom - 8)];`), 1100);
  ok('把文字拖到右邊那一欄、圖片的下面：放開之後它在右欄，排在圖片下面；左欄空了', JSON.stringify((await shape())[1]) === '" | pics+text"' && (await picked())?.name === '文字', await shape());
  await b.sleep(700);
  await cvDrag(`const t = d.querySelector('.cblk--text'), slot = d.querySelector('.cpage__row:nth-child(2) .cblk__add'); slot.scrollIntoView({ block: 'center', behavior: 'instant' }); const a = mid(t), e = mid(slot); return [at(a[0], a[1]), at(e[0], e[1])];`);
  await b.sleep(900);
  ok('再拖回左邊空的那一欄：回到「文字 | 圖片」', JSON.stringify((await shape())[1]) === '"text | pics"', await shape());
  await b.sleep(600);
  await record('page-blk-drag-row', () => cvDrag(`const sp = d.querySelector('.cblk--space'); sp.scrollIntoView({ block: 'center', behavior: 'instant' }); const rows = [...d.querySelectorAll('.cpage__row')], i = rows.findIndex((r) => r.querySelector('.cblk--video')); const gap = d.querySelectorAll('.pe__add span')[i + 1]; const a = mid(sp), e = mid(gap); return [at(a[0], a[1]), at(e[0], e[1])];`), 1100);
  ok('把留白拖到兩列中間（單支影片那一列的下面）：變成那裡的新的一列', JSON.stringify((await shape()).slice(-4)) === JSON.stringify(['line', 'video', 'space', 'button']), await shape());
  ok('拖完之後自動存：後台的草稿和畫布一樣', await saved() && JSON.stringify(await draftRows()) === JSON.stringify(await shape()), [await draftRows(), await shape()]);
  ok('整段操作下來，「發佈」可以按，上面寫著還沒發佈的處數', (await run(`return document.querySelector('#pg-publish').disabled;`)) === false && /^已存成草稿 · 有 \d+ 處還沒發佈$/.test((await note())[1]), await note());
  await b.sleep(500);
  await cvPress('.cblk--text');
  await titleIs('文字');
  // 截圖與發佈之前，把內文裡那一行檢查用的 HTML 拿掉（上面已經確認過它只是文字）：畫面上留著不好看
  await type('[name="b:body"]', '11 月都在 **道東**。\n- 釧路\n- 阿寒\n看 [拍攝筆記](https://example.com/notes)');
  await saved();
  await run(`if (document.activeElement) document.activeElement.blur(); return true;`);
  await canvas(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await b.move(720, 60);
  await b.sleep(500);
  await shot('業主版-創作者後台-版面-區塊.png');

  console.log('\n區塊：發佈');
  await press('#pg-publish');
  ok('發佈：寫著已發佈', await toastIs('已發佈，觀眾看到的是新的頁面') && await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await note());
  const live3 = (await api('GET', '/api/creators/' + cid)).data;
  ok('觀眾拿到的版面是第 3 版，有這九列；圖片區塊的圖帶著網址', live3.page.version === 3 && JSON.stringify(live3.page.rows.map((r) => r.cells.map((c) => c.map((x) => x.type).join('+')).join(' | '))) === JSON.stringify(['about+level', 'text | pics', 'picks', 'plans', 'videos', 'line', 'video', 'space', 'button']) && live3.page.images[picId] === `/cimg/${cid}/${picId}.jpg`, live3.page.rows.map((r) => r.cells.map((c) => c.map((x) => x.type).join('+')).join(' | ')));
  ok('發佈之後畫布照舊，選取還在', JSON.stringify((await shape())[1]) === '"text | pics"' && (await picked())?.name === '文字');

  /* ---------- 觀眾看到的創作者頁 ---------- */
  console.log('\n創作者頁：自訂過版面的（訪客）');
  await logout();
  await goto('/creators.html');
  await until(`document.querySelector('[data-creator-card="${demo.creatorId}"]')`);
  const cardNow = await run(`const c = document.querySelector('[data-creator-card="${demo.creatorId}"]'), o = document.querySelector('[data-creator-card="${demo.creator2Id}"]'); const a = c.querySelector('.ccard__avatar'), im = a.querySelector('img'), r = a.getBoundingClientRect(); for (let i = 0; i < 60 && !(im && im.naturalWidth); i++) await new Promise((x) => setTimeout(x, 50));
    return { pic: a.classList.contains('has-pic'), src: im ? im.getAttribute('src') : '', loaded: im ? im.naturalWidth : 0, box: [Math.round(r.width), Math.round(r.height)], round: getComputedStyle(a).borderRadius, cover: c.querySelector('.ccard__cover img')?.getAttribute('src') || '', other: o.querySelector('.ccard__avatar').textContent.trim() + '|' + !!o.querySelector('.ccard__avatar img') };`);
  ok('創作者清單的卡片：卡拉用頭像與封面（頭像是 40 的圓）；還沒放圖的阿哲照舊是名稱的第一個字', cardNow.pic && cardNow.src === `/cimg/${demo.creatorId}/${avatar2}.jpg` && cardNow.loaded > 0 && cardNow.box.join() === '40,40' && cardNow.round === '50%' && cardNow.cover === `/cimg/${demo.creatorId}/${cover2}.jpg` && cardNow.other === '阿|false', cardNow);
  await shot('業主版-創作者清單-頭像與封面.png');
  await b.sleep(700);
  await press(`[data-creator-card="${demo.creatorId}"]`);
  ok('從創作者清單點進來：頭像與名稱照樣飛過去（換頁過渡接得上）', await until(`location.pathname.endsWith('/creator.html') && window.__vt?.names?.includes('::view-transition-group(cav-${demo.creatorId})') && window.__vt.names.includes('::view-transition-group(cname-${demo.creatorId})')`), await run(`return [location.pathname, window.__vt];`));
  ok('照自訂的版面畫：一句話、連結、介紹、三個方案、六支影片', await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`) && JSON.stringify(await run(`return [document.querySelector('.cpage__tag')?.textContent, [...document.querySelectorAll('.cpage__links a')].map((a) => a.textContent + '|' + a.href + '|' + a.target + '|' + a.rel), document.querySelector('.creator__about')?.textContent, document.querySelectorAll('#works .card').length, !!document.querySelector('#plans .plan')];`)) === JSON.stringify(['每週五晚上更新', ['YouTube|https://youtube.com/@cara|_blank|noopener nofollow'], '第一段。\n\n第二段：每週上傳一支。', 6, true]), await run(`return document.querySelector('#app')?.textContent.slice(0, 200);`));
  const geo = await run(`const h = document.querySelector('.creator__head').getBoundingClientRect(), c = document.querySelector('.cpage').getBoundingClientRect(), s = document.querySelector('#side').getBoundingClientRect(); scrollTo(0, 0); return { headLeft: Math.round(h.left), headTop: Math.round(document.querySelector('.creator__head').getBoundingClientRect().top + scrollY), cardLeft: Math.round(c.left), cardW: c.width, sideRight: Math.round(s.right), sideBg: getComputedStyle(document.querySelector('#side')).backgroundColor };`);
  // 封面照 3 : 1 跟著卡片寬度，200～480 高（業主版-FR-014；原本固定 200 高，頁首離上緣 192）
  const coverH = Math.min(480, Math.max(200, geo.cardW / 3));
  ok('內容的左右位置和原本的創作者頁一樣（左邊 304），卡片在側欄右邊、沒有蓋到側欄；有封面時頁首往下讓（離上緣 = 24 + 封面高 − 32）', geo.headLeft === 304 && Math.abs(geo.headTop - (24 + coverH - 32)) <= 1 && geo.cardLeft > geo.sideRight, geo);
  const art = await run(`const im = document.querySelector('.cpage__cover img'); for (let i = 0; i < 60 && !(im && im.naturalWidth); i++) await new Promise((x) => setTimeout(x, 50)); scrollTo(0, 0);
    const c = document.querySelector('.cpage').getBoundingClientRect(), cv = document.querySelector('.cpage__cover').getBoundingClientRect(), a = document.querySelector('.creator__avatar'), ar = a.getBoundingClientRect(), ai = a.querySelector('img');
    return { has: document.querySelector('.cpage').classList.contains('has-cover'), cover: [Math.round(cv.left - c.left), Math.round(cv.top - c.top), Math.round(cv.width - c.width), Math.round(cv.height)], coverSrc: im.getAttribute('src'), coverLoaded: im.naturalWidth,
      avatar: [Math.round(ar.width), Math.round(ar.height), getComputedStyle(a).borderRadius], avatarSrc: ai ? ai.getAttribute('src') : '', avatarLoaded: ai ? ai.naturalWidth : 0, overlap: Math.round(cv.bottom - ar.top), letter: a.textContent.trim() };`);
  ok('創作者頁：封面在卡片最上面（和卡片一樣寬、3 : 1，200～480 高），頭像是圖（72 的圓）、壓住封面的下緣', art.has && art.cover.slice(0, 3).join() === '0,0,0' && Math.abs(art.cover[3] - coverH) <= 1 && art.coverSrc === `/cimg/${demo.creatorId}/${cover2}.jpg` && art.coverLoaded > 0 && art.avatar.join() === '72,72,50%' && art.avatarSrc === `/cimg/${demo.creatorId}/${avatar2}.jpg` && art.avatarLoaded > 0 && art.overlap > 0 && art.letter === '', art);
  // 業主版-FR-023（方案 5.4）：頁首多了一顆「訂閱」（#sub），所以白色主按鈕是兩顆：頁首的「訂閱」加上方案卡裡的一顆（原本整頁只有一顆）
  ok('訪客：三顆「註冊後選擇」；白色主按鈕兩顆——頁首的「訂閱」與方案卡裡的一顆', JSON.stringify(await run(`return [[...document.querySelectorAll('.plan .btn')].map((x) => x.textContent), document.querySelectorAll('.plan .btn--primary').length, document.querySelectorAll('.btn--primary').length, !!document.querySelector('#sub.btn--primary')];`)) === JSON.stringify([['註冊後選擇', '註冊後選擇', '註冊後選擇'], 1, 2, true]), await run(`return [[...document.querySelectorAll('.plan .btn')].map((x) => x.textContent), [...document.querySelectorAll('.btn--primary')].map((x) => x.textContent)];`));
  const seen3 = await run(`const q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)]; const im = q('.cblk--pics .cpic img'); for (let i = 0; i < 60 && !(im && im.naturalWidth); i++) await new Promise((x) => setTimeout(x, 50)); const cells = all('.cpage__row:nth-child(2) > .cpage__cell').map((c) => Math.round(c.getBoundingClientRect().width));
    return { order: all('.cpage__row').map((r) => all('.cblk').filter((b) => r.contains(b)).map((b) => b.className.replace('cblk cblk--', '')).join('+')).join(' / '), title: q('.ctext__title')?.textContent, strong: q('.ctext strong')?.textContent, li: all('.ctext li').length, link: q('.ctext a')?.getAttribute('href'), scripts: all('.ctext img, .ctext script').length,
      pic: im ? im.getAttribute('src') : '', picLoaded: im ? im.naturalWidth > 0 : false, cap: q('.cpic figcaption')?.textContent, picLink: q('.cpic a')?.getAttribute('href'), picks: all('.cblk--picks .card').length, video: q('.cblk--video .card')?.getAttribute('href'), btn: q('.cblk--button a')?.textContent,
      space: Math.round(q('.cspace').getBoundingClientRect().height), line: !!q('hr.cline'), ratio: cells.length === 2 ? Math.round(cells[0] / cells[1] * 10) / 10 : 0, chrome: all('#pe, .pe__ring, .pe__add, .cblk__hollow, .cblk__add, [style*="blk-"]').length };`);
  ok('新的區塊都在創作者頁上：文字（粗體、清單、連結，沒有夾帶的 HTML）、圖片（說明、連結）、精選影片兩支、單支影片、按鈕、留白、分隔線', seen3.order === 'about / text+pics / picks / plans / videos / line / video / space / button' && seen3.title === '這個月在北海道' && seen3.strong === '道東' && seen3.li === 2 && seen3.link === 'https://example.com/notes' && seen3.scripts === 0
    && seen3.pic === `/cimg/${demo.creatorId}/${picId}.jpg` && seen3.picLoaded && seen3.cap === '釧路港，下午四點就天黑了' && seen3.picLink === 'https://example.com/port' && seen3.picks === 2 && seen3.video === `watch.html?v=${mine[1][0]}` && seen3.btn === '加入 Discord' && seen3.space === 96 && seen3.line, seen3);
  ok('兩欄那一列左欄大約是右欄的兩倍寬；頁面上沒有任何編輯用的東西（外框、「＋」、留位、區塊的形變名字）', seen3.ratio > 1.8 && seen3.ratio < 2.2 && seen3.chrome === 0, [seen3.ratio, seen3.chrome]);
  await run('window.scrollTo(0, 0); return true;');
  await shot('業主版-創作者頁-自訂版面-電腦.png');

  console.log('\n創作者頁：自訂過版面的（買了銅牌的小明）');
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  ok('目前的方案、可以升級的方案、等級條都照舊', await until(`document.querySelector('.cpage .plan.is-mine') && document.querySelector('.level__name')`) && JSON.stringify(await run(`return [document.querySelector('.plan.is-mine .plan__name').textContent, [...document.querySelectorAll('.plan .btn')].map((x) => x.textContent), document.querySelector('.level__name').textContent, [...document.querySelectorAll('#works .thumb__lock')].map((x) => x.textContent).sort()];`)) === JSON.stringify(['銅牌', ['使用中', '升級到銀牌', '升級到黃金'], '第 2 級 · 常客', ['銀牌', '銀牌', '黃金'].sort()]), await run(`return [...document.querySelectorAll('.plan .btn')].map((x) => x.textContent);`));
  await b.sleep(700);
  await press(`[data-plan="${demo.plans.silver}"] [data-buy]`);
  ok('付款視窗照樣從方案卡的按鈕打開（業主版-FR-017）', await until(`document.querySelector('#pay-modal #pay-title')?.textContent === '銀牌'`));
  await b.sleep(500);
  await b.key('Escape');
  await until(`!document.querySelector('#pay-modal')`);
  await b.sleep(500);
  await run(`document.querySelector('#follow').click(); return true;`);
  ok('追蹤照樣可以按', await until(`document.querySelector('#follow')?.textContent === '追蹤中'`));

  console.log('\n創作者頁：還沒自訂的（阿哲）');
  await goto('/creator.html?id=' + demo.creator2Id);
  ok('還沒自訂過的創作者：照原本固定的排法，沒有卡片', await until(`document.querySelector('section.creator') && document.querySelector('#plans.sec') && document.querySelector('#works.sec')`) && (await run(`return !document.querySelector('.cpage, .cblk, .cpage__row');`)) === true, await run(`return document.querySelector('#app')?.innerHTML.slice(0, 160);`));

  /* ---------- 顏色（查核點 4） ---------- */
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const SEA = PRESETS.find((p) => p.id === 'sea'), PAPER = PRESETS.find((p) => p.id === 'paper');
  const themeOf = (p) => ({ bg: p.bg, ink: p.ink, accent: p.accent });
  // 設定欄「顏色」那一組現在的樣子：哪一顆色票被選、圈在不在它上面、三個顏色寫著什麼
  const colors = () => run(`const box = document.querySelector('#pg-presets'); if (!box) return null; const ring = box.querySelector('.pgsw__ring'), on = box.querySelector('.pgsw__item.is-on'), rr = ring.getBoundingClientRect(), or = on ? on.getBoundingClientRect() : null;
    return { names: [...box.querySelectorAll('.pgsw__item')].map((x) => x.title), on: on ? on.title : '', pressed: [...box.querySelectorAll('.pgsw__item')].filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.title), ring: ring.classList.contains('is-on') && getComputedStyle(ring).opacity === '1',
      ringAt: or ? [Math.round(rr.left + rr.width / 2 - (or.left + or.width / 2)), Math.round(rr.top + rr.height / 2 - (or.top + or.height / 2))] : null,
      hex: [...document.querySelectorAll('.pgcolor__hex')].map((x) => x.value), values: ['bg', 'ink', 'accent'].map((k) => document.querySelector('[name="c:' + k + '"]').value) };`);
  // 「區塊」分頁「底色」那一排現在的樣子
  const bgRow = () => run(`const box = document.querySelector('#pg-bbg'); if (!box) return null; const ring = box.querySelector('.pgsw__ring'), on = box.querySelector('.pgsw__item.is-on'), rr = ring.getBoundingClientRect(), or = on ? on.getBoundingClientRect() : null;
    return { items: [...box.querySelectorAll('.pgsw__item')].map((x) => x.title), on: on ? on.title : '', ring: ring.classList.contains('is-on'), ringAt: or ? [Math.round(rr.left + rr.width / 2 - (or.left + or.width / 2)), Math.round(rr.top + rr.height / 2 - (or.top + or.height / 2))] : null, sw: [...box.querySelectorAll('.pgsw__item')].map((x) => x.style.getPropertyValue('--sw')) };`);
  const painted = () => canvas(`return ${PAINTED};`);
  // 畫布裡這一塊的樣子
  const blk = (sel) => canvas(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const cs = getComputedStyle(el), body = el.querySelector('.ctext__body'), a = el.querySelector('.ctext__body a');
    return { has: el.classList.contains('has-bg'), bg: cs.backgroundColor, pad: cs.paddingTop + ' ' + cs.paddingLeft, radius: cs.borderRadius, ink: cs.color, body: body ? getComputedStyle(body).color : '', link: a ? getComputedStyle(a).color : '' };`);
  // 設定欄最下面寫的原因：寫了什麼、是不是捲到看得到的地方
  const errSeen = () => run(`const e = document.querySelector('#pg-err'), i = document.querySelector('.ed__main'); if (!e || e.hidden) return null; const a = e.getBoundingClientRect(), o = i.getBoundingClientRect(); return { text: e.textContent, inView: a.top >= o.top - 1 && a.bottom <= o.bottom + 1 && a.bottom <= innerHeight + 1 };`);
  const draftTheme = async () => (await api('GET', '/api/creator/page')).data.page.theme;
  const setRules = (page) => api('PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page, ...page } } });
  const openStudio = async () => { await gotoStudioPage(); await until(`document.querySelector('#pg-form') && document.querySelector('#pg-frame')`); await canvasHas(`document.querySelectorAll('.plan:not(.is-skel)').length === 3`); await b.sleep(600); };
  // 畫布裡每一次過場開始時，記下「是不是整個畫面一起換」與這一次在動的東西
  const spyCanvas = () => canvas(`if (window.__vts) return true; const d = document, orig = d.startViewTransition.bind(d); window.__vts = []; d.startViewTransition = (cb) => { const vt = orig(cb); vt.ready.then(() => window.__vts.push({ plain: d.documentElement.classList.contains('pe-plain'), swap: d.documentElement.classList.contains('pe-swap'), names: d.getAnimations().map((a) => a.effect && a.effect.pseudoElement).filter(Boolean) })).catch(() => {}); return vt; }; return true;`);
  const vts = () => canvas(`return window.__vts || [];`);

  console.log('\n顏色：現成的幾組');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await spyCanvas();
  await center('#pg-colors-set');
  let cl = await colors();
  ok('「頁面」分頁最下面多了「顏色」：七顆色票（第一顆是網站原本的顏色，後面六組現成的），圈在第一顆上', !!cl && same(cl.names, ['網站原本的顏色', '深海', '森林', '酒紅', '石墨', '米白', '霧灰']) && cl.on === '網站原本的顏色' && same(cl.pressed, ['網站原本的顏色']) && cl.ring && same(cl.ringAt, [0, 0]), cl);
  ok('還沒挑顏色：三個顏色（背景、文字、強調色）顯示的是網站原本的顏色', same(cl.hex, [SITE_THEME.bg, SITE_THEME.ink, SITE_THEME.accent]) && same(cl.values, cl.hex), cl);
  let pt = await painted();
  ok('還沒挑顏色：畫布是網站原本的樣子（白色的主按鈕、卡片沒有自己的底色）', !!pt && !pt.themed && !pt.main && same(pt.btn, ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']) && pt.bg === 'rgba(0, 0, 0, 0)', pt);
  await b.sleep(400);
  await record('theme-apply', () => press('[data-pg="theme:sea"]'), 1100);
  pt = await painted();
  ok('按「深海」：畫布換成這一組——背景、文字、次要的字（文字色的 56%）、主按鈕（強調色配深色的字）、連結', pt.themed && pt.bg === RGB(SEA.bg) && pt.ink === RGB(SEA.ink) && pt.about === RGB(SEA.ink).replace('rgb(', 'rgba(').replace(')', ', 0.56)') && same(pt.btn, [RGB(SEA.accent), RGB(SEA.bg)]) && pt.link === RGB(SEA.accent), pt);
  let seenVts = await vts();
  ok('這一次畫布是整個畫面一起淡過去（沒有哪一塊自己先換顏色）', seenVts.length === 1 && seenVts[0].plain && seenVts[0].names.length > 0 && seenVts[0].names.every((n) => n.includes('(root)')), seenVts);
  cl = await colors();
  ok('色票上的圈滑到「深海」，三個顏色跟著換成這一組', cl.on === '深海' && same(cl.pressed, ['深海']) && cl.ring && same(cl.ringAt, [0, 0]) && same(cl.hex, [SEA.bg, SEA.ink, SEA.accent]) && same(cl.values, cl.hex), cl);
  ok('自動存成草稿，算 1 處還沒發佈；後台存的就是這三個顏色', await saved() && (await note())[1] === '已存成草稿 · 有 1 處還沒發佈' && same(await draftTheme(), themeOf(SEA)), [await note(), await draftTheme()]);
  await b.move(720, 60);
  await shot('業主版-創作者後台-版面-顏色.png');

  console.log('\n顏色：自己拉、對比不夠');
  await type('[name="c:accent"]', '#ff6b4a');
  pt = await painted();
  const mineTone = tone({ ...themeOf(SEA), accent: '#ff6b4a' });
  ok('自己拉強調色：畫布直接跟著變（不做過場），主按鈕換成新的顏色，按鈕上的字自動挑看得清楚的', same(pt.btn, [RGB('#ff6b4a'), RGB(mineTone.on)]) && (await vts()).length === 1, [pt.btn, await vts()]);
  await b.sleep(500);
  cl = await colors();
  ok('已經不是現成的任何一組：色票上的圈淡出、沒有一顆是選中的；強調色那一列寫著新的色碼', cl.on === '' && !cl.ring && cl.pressed.length === 0 && cl.hex[2] === '#ff6b4a', cl);
  ok('自己拉的顏色也自動存', await saved() && same(await draftTheme(), { ...themeOf(SEA), accent: '#ff6b4a' }), await draftTheme());
  await type('[name="c:ink"]', '#2a3d57');
  pt = await painted();
  ok('把文字色拉到和背景太接近：畫布照樣畫出來給創作者看', pt.ink === RGB('#2a3d57'), pt);
  ok('停手之後：上面寫「還沒存」，發佈不能按', await state('problem') && (await run(`return document.querySelector('#pg-publish').disabled;`)) === true, await note());
  await until(`!document.querySelector('#pg-err').hidden`);
  await b.sleep(900);
  let er = await errSeen();
  ok('設定欄寫出原因「字會看不清楚」，而且捲到看得到的地方', !!er && er.text.startsWith('字會看不清楚') && er.inView, er);
  ok('對比不夠的那一份沒有存進去：後台的草稿還是上一份', same(await draftTheme(), { ...themeOf(SEA), accent: '#ff6b4a' }), await draftTheme());
  await type('[name="c:ink"]', SEA.ink);
  ok('拉回看得清楚的顏色：原因馬上收起來，又自動存了', await until(`document.querySelector('#pg-err').hidden`, 3000) && await saved(), [await errSeen(), await note()]);
  await type('[name="c:accent"]', '#12233a');
  ok('強調色和背景太接近：一樣存不進去，說按鈕會看不出來', await state('problem') && await until(`!document.querySelector('#pg-err').hidden && document.querySelector('#pg-err').textContent.startsWith('強調色和背景太接近')`), [await note(), await errSeen()]);
  await b.sleep(600);
  await press('[data-pg="theme:sea"]');
  ok('按回「深海」：原因收起來、存好了', await until(`document.querySelector('#pg-err').hidden`, 3000) && await saved() && same(await draftTheme(), themeOf(SEA)), [await errSeen(), await draftTheme()]);

  console.log('\n顏色：區塊的底色');
  await b.sleep(700);
  await cvPress('.cblk--text .ctext__title');
  await titleIs('文字');
  await b.sleep(700);
  let br = await bgRow();
  ok('選了文字區塊：「區塊」分頁多一排「底色」——不要、三種跟著整頁的顏色算的、自己挑；現在圈著「不要底色」', !!br && same(br.items, ['不要底色', '淡淡的一層', '帶一點強調色', '反過來：用文字色當底', '自己挑顏色']) && br.on === '不要底色' && br.ring && same(br.ringAt, [0, 0]) && same(br.sw.slice(1, 4), ['soft', 'tint', 'flip'].map((r) => blockBg(SEA, r))), br);
  const before4 = (await vts()).length;
  await record('bg-apply', () => press('[data-pg="bg:soft"]'), 1100);
  let bk = await blk('.cblk--text');
  ok('按「淡淡的一層」：這一塊變成一張有底色的圓角卡片（內距 32、圓角 8），字與連結照樣是整頁的顏色', bk.has && bk.bg === RGB(blockBg(SEA, 'soft')) && bk.pad === '32px 32px' && bk.radius === '8px' && bk.ink === RGB(SEA.ink) && bk.link === RGB(SEA.accent), bk);
  seenVts = await vts();
  const textId = await canvas(`return document.querySelector('.cblk--text').dataset.blk;`);
  ok('加上底色的那一次（多了一圈內距，字都移了位置）：這一塊舊的先淡出、新的再淡入，不是整個畫面交疊；外框還是剛好框著這一塊（它變大了）', seenVts.length === before4 + 1 && !seenVts.at(-1).plain && seenVts.at(-1).names.includes(`::view-transition-old(blk-${textId})`) && seenVts.at(-1).names.includes(`::view-transition-new(blk-${textId})`)
    && seenVts.at(-1).names.filter((n) => n.startsWith('::view-transition-old(blk-')).length === 1 && await ringOn('.cblk--text'), seenVts.at(-1));
  br = await bgRow();
  ok('圈滑到「淡淡的一層」；自動存，後台的那一塊帶著底色', br.on === '淡淡的一層' && same(br.ringAt, [0, 0]) && await saved() && (await api('GET', '/api/creator/page')).data.page.rows.flatMap((r) => r.cells.flat()).find((x) => x.type === 'text').bg === 'soft', br);
  await b.move(720, 60);
  await b.sleep(400);
  await shot('業主版-創作者後台-版面-區塊底色.png');
  await record('bg-swap', () => press('[data-pg="bg:flip"]'), 1000);
  seenVts = await vts();
  ok('從一個底色換成另一個（大小不變）：畫布整個畫面一起淡過去', seenVts.length === before4 + 2 && seenVts.at(-1).plain && seenVts.at(-1).names.every((n) => n.includes('(root)')), seenVts.at(-1));
  bk = await blk('.cblk--text');
  ok('按「反過來」：底色是整頁的文字色，裡面的字換成整頁的背景色（淺底配深字），連結也換成看得清楚的顏色', bk.bg === RGB(SEA.ink) && bk.ink === RGB(SEA.bg) && bk.link === RGB(SEA.bg), bk);
  await type('[name="b:bg"]', '#7a1f2b');
  await b.sleep(500);
  bk = await blk('.cblk--text');
  br = await bgRow();
  ok('自己挑底色：這一塊換成那個顏色，字自動用看得清楚的；「自己挑」那一顆變成這個顏色並圈起來', bk.bg === RGB('#7a1f2b') && bk.ink === RGB(tone(themeOf(SEA), '#7a1f2b').ink) && br.on === '自己挑顏色' && br.sw[4] === '#7a1f2b' && same(br.ringAt, [0, 0]), [bk, br]);
  await press('[data-pg="bg:"]');
  await b.sleep(800);
  bk = await blk('.cblk--text');
  ok('按「不要底色」：變回沒有底色、沒有內距', !bk.has && bk.pad === '0px 0px' && (await bgRow()).on === '不要底色', bk);
  await press('[data-pg="bg:soft"]');
  await b.sleep(800);
  await cvPress('.cblk--space');
  await titleIs('留白');
  ok('留白沒有底色可以設（分隔線也是）', (await bgRow()) === null && await run(`return !!document.querySelector('[data-name="pg-space"]');`));
  await b.sleep(600);
  await press('[data-name="pg-tab"] [data-value="page"]');
  await until(`document.querySelector('#pg-presets')`);
  await b.sleep(700);
  await press('[data-pg="theme:paper"]');
  await b.sleep(900);
  pt = await painted();
  bk = await blk('.cblk--text');
  ok('換成淺色的「米白」：整頁換成淺底深字；跟著整頁算的那個底色也跟著換', pt.bg === RGB(PAPER.bg) && pt.ink === RGB(PAPER.ink) && same(pt.btn, [RGB(PAPER.accent), RGB(PAPER.bg)]) && bk.bg === RGB(blockBg(PAPER, 'soft')) && bk.ink === RGB(PAPER.ink), [pt, bk]);
  ok('淺色的頁面上：縮圖上的鎖頭標籤照樣是白字；畫布上的「＋」跟著換成深色（看得見）；選取的外框還是藍色', pt.lock === 'rgba(255, 255, 255, 0.92)' && pt.plus === RGB(PAPER.ink) && pt.ring === 'rgb(10, 132, 255)' && pt.main, pt);
  await press('[data-pg="theme:sea"]');
  await b.sleep(900);
  ok('（換回「深海」，存好）', await saved() && same(await draftTheme(), themeOf(SEA)));

  console.log('\n顏色：發佈深色的，觀眾看到的');
  await press('#pg-publish');
  ok('發佈：寫著已發佈', await toastIs('已發佈，觀眾看到的是新的頁面') && await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await note());
  await logout();
  await goto('/creators.html');
  await until(`document.querySelector('[data-creator-card="${demo.creatorId}"]')`);
  ok('創作者清單的卡片不套創作者的顏色', (await run(`const c = document.querySelector('[data-creator-card="${demo.creatorId}"]'); return document.querySelectorAll('[style*="--pg-"], .has-theme').length === 0 && getComputedStyle(c).color === getComputedStyle(document.querySelector('[data-creator-card="${demo.creator2Id}"]')).color;`)) === true);
  await goto('/');
  await until(`document.querySelector('.card')`);
  ok('首頁也不套創作者的顏色', (await run(`return document.querySelectorAll('[style*="--pg-"], .has-theme').length;`)) === 0);
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`);
  const first = await run(`return window.__first;`);
  ok('創作者頁一開始畫出來就是自訂的顏色（後台的資料還沒到、方案還是留位的時候就是了，不會先畫網站原本的再跳）', !!first && first.cls.includes('has-theme') && first.style.includes('--pg-bg:' + SEA.bg) && first.loaded === false, first);
  await b.sleep(600);
  let pv = await run(`return ${PAINTED};`);
  ok('觀眾看到的創作者頁：深色的背景、文字、主按鈕、連結都是這一組；文字區塊有底色', pv.themed && pv.bg === RGB(SEA.bg) && pv.ink === RGB(SEA.ink) && same(pv.btn, [RGB(SEA.accent), RGB(SEA.bg)]) && pv.link === RGB(SEA.accent) && same(pv.boxes, ['text']), pv);
  const chrome = () => run(`const s = document.querySelector('#side'), cs = getComputedStyle(s), item = s.querySelector('.nav__item.is-on'); return { body: getComputedStyle(document.body).backgroundColor, side: [cs.backgroundColor, cs.color], item: item ? getComputedStyle(item).color : '', themedOutside: [...document.querySelectorAll('.has-theme, [style*="--pg-"]')].filter((x) => !x.closest('.cpage')).length };`);
  await goto('/creator.html?id=' + demo.creator2Id);
  await until(`document.querySelector('section.creator')`);
  const plainChrome = await chrome();
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`);
  await b.sleep(600);
  let ch = await chrome();
  ok('顏色只在卡片裡：側欄、網頁的底色和沒有自訂顏色的頁面一模一樣', same(ch, plainChrome) && ch.body === 'rgb(11, 11, 12)' && ch.themedOutside === 0, [ch, plainChrome]);
  let rd = await run(`return ${READ};`);
  ok('深色的頁面上每一段字（幾十段）和它底下的顏色，對比都在 4.5 : 1 以上', rd.n > 30 && rd.min >= 4.5 && rd.weak.length === 0, rd);
  await b.sleep(400);
  await press('.plan [data-buy]');
  ok('訪客按方案：註冊視窗照網站原本的樣子（白色的主按鈕、不是創作者的顏色）', await until(`document.querySelector('#auth-modal .btn--primary')`) && same(await run(`const x = getComputedStyle(document.querySelector('#auth-modal .btn--primary')); return [x.backgroundColor, x.color];`), ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']), await run(`return document.querySelector('#auth-modal')?.textContent.slice(0, 40);`));
  await b.sleep(500);
  await b.key('Escape');
  await until(`!document.querySelector('#auth-modal')`);
  await b.sleep(500);
  await run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await b.sleep(300);
  await b.move(720, 60);
  await shot('業主版-創作者頁-顏色-深色-電腦.png');
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('.cpage .plan.is-mine') && document.querySelector('.level__name')`);
  await b.sleep(700);
  const lv = await run(`const i = document.querySelector('.level__bar i'), t = document.querySelector('.level__bar'); return [getComputedStyle(i).backgroundColor, document.querySelector('.level').classList.contains('is-grey')];`);
  ok('有方案的觀眾：等級的進度條是強調色', same(lv, [RGB(SEA.accent), false]), lv);
  await press(`[data-plan="${demo.plans.silver}"] [data-buy]`);
  ok('付款視窗照網站原本的樣子：白色的「前往付款」按鈕、網站原本的字色（跟錢有關的畫面不跟著創作者換顏色）', await until(`document.querySelector('#pay-modal #pay-go')`) && same(await run(`const g = getComputedStyle(document.querySelector('#pay-go')), s = getComputedStyle(document.querySelector('#pay-modal .sheet')); return [g.backgroundColor, s.color, !!document.querySelector('#pay-modal').closest('.cpage')];`), ['rgb(255, 255, 255)', 'rgba(255, 255, 255, 0.92)', false]), await run(`const g = getComputedStyle(document.querySelector('#pay-go')), s = getComputedStyle(document.querySelector('#pay-modal .sheet')); return [g.backgroundColor, s.color];`));
  await b.sleep(500);
  await b.key('Escape');
  await until(`!document.querySelector('#pay-modal')`);
  await b.sleep(500);

  console.log('\n顏色：換成淺色的再發佈');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await center('#pg-colors-set');
  cl = await colors();
  ok('重新打開「版面」頁：顏色那一組還是「深海」', cl.on === '深海' && same(cl.ringAt, [0, 0]) && same(cl.hex, [SEA.bg, SEA.ink, SEA.accent]) && (await painted()).bg === RGB(SEA.bg), cl);
  await press('[data-pg="theme:paper"]');
  ok('換成「米白」：算 1 處還沒發佈', await saved() && (await note())[1] === '已存成草稿 · 有 1 處還沒發佈', await note());
  await b.sleep(500);
  await press('#pg-publish');
  ok('發佈', await toastIs('已發佈，觀眾看到的是新的頁面') && await until(`document.querySelector('#pg-note')?.dataset.state === 'live'`), await note());
  await logout();
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`);
  await b.sleep(600);
  pv = await run(`return ${PAINTED};`);
  ok('觀眾看到的創作者頁換成淺色的：淺底深字，主按鈕是這一組的強調色，縮圖上的鎖頭標籤還是白字', pv.themed && pv.bg === RGB(PAPER.bg) && pv.ink === RGB(PAPER.ink) && same(pv.btn, [RGB(PAPER.accent), RGB(PAPER.bg)]) && pv.lock === 'rgba(255, 255, 255, 0.92)', pv);
  ch = await chrome();
  ok('淺色的頁面：側欄與網頁的底色照樣是網站原本的深色', same(ch, plainChrome), [ch, plainChrome]);
  rd = await run(`return ${READ};`);
  ok('淺色的頁面上每一段字和它底下的顏色，對比也都在 4.5 : 1 以上', rd.n > 30 && rd.min >= 4.5 && rd.weak.length === 0, rd);
  await run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await b.sleep(300);
  await b.move(720, 60);
  await shot('業主版-創作者頁-顏色-淺色-電腦.png');

  console.log('\n顏色：業主關掉「可以自訂顏色」');
  await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  ok('（業主把自訂顏色關掉）', (await setRules({ colors: false })).status === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`);
  await b.sleep(500);
  pv = await run(`return ${PAINTED};`);
  ok('觀眾看到的創作者頁馬上變回網站原本的顏色，區塊的底色也沒有了；一開始畫的就是，不會閃一下', !pv.themed && same(pv.btn, ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']) && pv.boxes.length === 0 && !(await run(`return window.__first.cls;`)).includes('has-theme'), [pv, await run(`return window.__first;`)]);
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await openItem('colors');
  const offNow = await run(`const g = document.querySelector('#pg-colors'); return { text: g ? g.textContent.replace(/\\s+/g, ' ').trim() : '', pickers: document.querySelectorAll('#pg-presets, .pgcolor').length };`);
  ok('創作者的「版面」頁：顏色那一組寫「這個網站目前不開放自訂顏色」，沒有色票；畫布也是網站原本的顏色；沒有多出還沒發佈的修改', offNow.text === '這個網站目前不開放自訂顏色。' && (await insp()).title === '顏色' && offNow.pickers === 0 && !(await painted()).themed && (await note())[0] === 'live', [offNow, await note()]);
  await cvPress('.cblk--text .ctext__title');
  await titleIs('文字');
  ok('區塊也沒有「底色」可以設', (await bgRow()) === null);
  ok('（業主再打開）', (await setRules({ colors: true })).status === 200);
  await openStudio();
  await center('#pg-colors-set');
  cl = await colors();
  ok('業主再打開：顏色回來了（還是「米白」），畫布也是', !!cl && cl.on === '米白' && (await painted()).bg === RGB(PAPER.bg), cl);
  if (shots) {
    // 截圖用：六組現成的顏色放在一起比較。同一份版面，各用一個小畫布（真的創作者頁的程式）照那一組畫出來
    await run(`const ed = await (await fetch('/api/creator/page')).json(), K = window.PageKit, cid = ${JSON.stringify(demo.creatorId)};
      const url = (id) => (id && ed.images[id] ? ed.images[id].url : null), h = { ...ed.head, ...(ed.page.head || {}) }, head = { ...h, avatar: url(h.avatar), cover: url(h.cover) };
      const images = Object.fromEntries(K.imageIds({ rows: ed.page.rows }).map((id) => [id, url(id)]).filter((x) => x[1]));
      const wrap = document.createElement('div'); wrap.id = 'six'; wrap.style.cssText = 'position:fixed;inset:0;z-index:999;background:#0b0b0c;padding:40px 48px;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:auto 1fr 1fr;gap:28px 32px;font:400 15px/1.5 var(--font);color:rgba(255,255,255,.92)';
      wrap.innerHTML = '<div style="grid-column:1/-1"><b style="font-size:22px;font-weight:600">現成的六組顏色</b><span style="margin-left:16px;font-size:13px;color:rgba(255,255,255,.56)">同一份版面，換六組顏色</span></div>';
      document.body.appendChild(wrap);
      const jobs = K.PRESETS.map((p) => new Promise((done) => { const cell = document.createElement('div'); cell.style.cssText = 'display:grid;grid-template-rows:auto 1fr;gap:10px;min-height:0';
        cell.innerHTML = '<div style="font-size:15px;font-weight:600">' + p.name + '<span style="margin-left:12px;font-size:13px;font-weight:400;color:rgba(255,255,255,.56)">' + [p.bg, p.ink, p.accent].join('　') + '</span></div><div style="position:relative;overflow:hidden;border-radius:8px;min-height:0"></div>';
        wrap.appendChild(cell); const box = cell.lastChild, f = document.createElement('iframe'); f.src = 'canvas.html?id=' + cid; f.style.cssText = 'position:absolute;left:0;top:0;border:0;transform-origin:0 0;width:1200px;height:1400px';
        box.appendChild(f); f.style.transform = 'scale(' + box.clientWidth / 1200 + ')';
        addEventListener('message', (e) => { if (e.source !== f.contentWindow || !e.data || e.data.oo !== 'ready') return; const st = f.contentDocument.createElement('style'); st.textContent = '.pe{display:none!important}.cblk{cursor:default!important}'; f.contentDocument.head.appendChild(st);
          f.contentWindow.postMessage({ oo: 'page', page: { ...ed.page, theme: { bg: p.bg, ink: p.ink, accent: p.accent } }, head, images, edit: null }, location.origin); setTimeout(done, 1800); }); }));
      await Promise.all(jobs); return true;`);
    await b.sleep(800);
    await b.shot(join(PREVIEW, '業主版-創作者後台-版面-六組現成的顏色.png'));
    await run(`document.querySelector('#six').remove(); return true;`);
  }

  /* ---------- 預覽、放棄草稿、之前的版本（查核點 5） ---------- */
  console.log('\n預覽');
  const liveName = (await api('GET', '/api/creators/' + cid)).data.creator.name;
  const PV = `creator.html?id=${cid}&preview=1`;
  const pvLink = await run(`const a = document.querySelector('#pg-preview'); return a ? { href: a.getAttribute('href'), target: a.target, rel: a.rel, text: a.textContent, primary: a.classList.contains('btn--primary'), whites: document.querySelectorAll('#view .btn--primary').length, grab: getComputedStyle(document.querySelector('#pg-grab')).display } : null;`);
  ok('上面多一顆「預覽草稿」（業主版-FR-023；原本叫「預覽」）：另開分頁的連結，連到自己的創作者頁加 ?preview=1；這一頁還是只有「發佈」一顆白色主按鈕；電腦上沒有手機用的把手', !!pvLink && pvLink.href === PV && pvLink.target === '_blank' && pvLink.rel === 'noopener' && pvLink.text === '預覽草稿' && !pvLink.primary && pvLink.whites === 1 && pvLink.grab === 'none', pvLink);
  await type('[name=pname]', '卡拉（草稿）');
  await type('[name=ptag]', '還沒發佈的一句話');
  ok('（改名稱與一句話，自動存成草稿）', await saved() && (await note())[1] === '已存成草稿 · 有 2 處還沒發佈', await note());
  // 按「預覽」的那一下（檢查裡不讓它真的另開分頁）：有還沒存的修改就馬上存
  await openItem('head');
  const savedIn = await run(`const a = document.querySelector('#pg-preview'); a.addEventListener('click', (e) => e.preventDefault(), { once: true }); const f = window.fetch, t0 = performance.now(); let at = 0; window.fetch = (...x) => { if (String(x[0]).includes('/page/draft') && !at) at = Math.max(0.1, performance.now() - t0); return f(...x); };
    const el = document.querySelector('[name=ptag]'); el.value = '按預覽之前剛改的'; el.dispatchEvent(new Event('input', { bubbles: true })); a.click(); await new Promise((r) => setTimeout(r, 350)); window.fetch = f; return Math.ceil(at);`);   // 無條件進位：不到半毫秒就送出的時候，四捨五入會變成 0、被當成「沒有存」
  ok('按「預覽」的時候有還沒存的修改：馬上存（不等平常停手的那 0.7 秒），預覽那一頁才看得到最新的', savedIn > 0 && savedIn < 300, savedIn);
  await type('[name=ptag]', '還沒發佈的一句話');
  await b.sleep(300);
  ok('（改回來，存好）', await saved() && (await api('GET', '/api/creator/page')).data.page.head.tagline === '還沒發佈的一句話', (await api('GET', '/api/creator/page')).data.page.head);
  await goto('/' + PV);
  ok('預覽那一頁（創作者本人）：畫的是草稿——名稱、一句話是還沒發佈的；下方有一條說明；分頁的標題開頭寫「預覽」', await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3 && document.querySelector('#pv-bar')`)
    && same(await run(`return [document.querySelector('.creator__name').textContent, document.querySelector('.cpage__tag').textContent, document.querySelector('#pv-bar b').textContent, document.querySelector('#pv-bar span').textContent, document.title.startsWith('預覽 · 卡拉（草稿）')];`), ['卡拉（草稿）', '還沒發佈的一句話', '預覽', '還沒發佈的草稿，只有你看得到', true]), await run(`return [document.querySelector('.creator__name')?.textContent, document.querySelector('#pv-bar')?.textContent, document.title];`));
  const firstPv = await run(`return window.__first;`);
  ok('預覽一開始畫出來就是草稿的樣子（等後台的資料到了才畫，不會先畫發佈的那一份再跳成草稿）', !!firstPv && firstPv.name === '卡拉（草稿）' && firstPv.loaded === true, firstPv);
  await b.sleep(600);
  const asViewer = await run(`const bar = document.querySelector('#pv-bar'), r = bar.getBoundingClientRect(); return { follow: document.querySelector('#follow')?.textContent, mine: !!document.querySelector('.creator__mine'), btns: [...document.querySelectorAll('.plan .btn')].map((x) => x.textContent), locks: document.querySelectorAll('#works .thumb__lock').length,
    bar: { inCard: !!bar.closest('.cpage'), inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top > innerHeight / 2, color: getComputedStyle(bar.querySelector('b')).color } };`);
  ok('照「還沒有方案的觀眾」的樣子畫：有「追蹤」與三顆「選擇…」（不是「這是你的頁面」），要方案的影片帶鎖頭', asViewer.follow === '追蹤' && !asViewer.mine && same(asViewer.btns, ['選擇銅牌', '選擇銀牌', '選擇黃金']) && asViewer.locks > 0, asViewer);
  ok('說明那一條在畫面下方、不在創作者的卡片裡（字是網站原本的顏色，不跟著創作者的顏色變）', asViewer.bar.inside && !asViewer.bar.inCard && asViewer.bar.color === 'rgba(255, 255, 255, 0.92)', asViewer.bar);
  await press('#follow');
  ok('預覽裡按「追蹤」：不會動，只提示這是預覽', await toastIs('這是預覽，這顆按鈕在這裡不會動') && (await run(`return document.querySelector('#follow').textContent;`)) === '追蹤', await run(`return document.querySelector('#follow')?.textContent;`));
  await b.sleep(600);
  await press('.plan [data-buy]');
  await b.sleep(700);
  ok('預覽裡按方案的按鈕：不會打開付款視窗', (await run(`return !document.querySelector('#pay-modal, #auth-modal');`)) === true);
  const edNow = (await api('GET', '/api/creator/page')).data;
  const putNow = await api('PUT', '/api/creator/page/draft', { page: { ...edNow.page, head: { ...edNow.page.head, tagline: '後台又存了一次' } }, seq: edNow.seq });
  await run(`new BroadcastChannel('oo-page').postMessage({ creator: ${JSON.stringify(cid)} }); return true;`);
  ok('開著預覽的時候草稿又存了一次（後台那一頁每存好一次會說一聲）：預覽自己換上新的，不用重新整理', putNow.status === 200 && await until(`document.querySelector('.cpage__tag')?.textContent === '後台又存了一次'`, 5000), await run(`return document.querySelector('.cpage__tag')?.textContent;`));
  await b.sleep(600);
  await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await b.move(720, 60);
  await shot('業主版-創作者頁-預覽.png');
  await logout();
  await goto('/' + PV);
  ok('訪客開同一個網址：看到的是發佈的那一份，沒有預覽的說明，頁面上沒有草稿的任何字', await until(`document.querySelector('.cpage') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`)
    && same(await run(`const t = document.body.textContent; return [document.querySelector('.creator__name').textContent, !!document.querySelector('#pv-bar'), document.title.startsWith('預覽'), t.includes('卡拉（草稿）') || t.includes('後台又存了一次')];`), [liveName, false, false, false]), await run(`return [document.querySelector('.creator__name')?.textContent, !!document.querySelector('#pv-bar')];`));
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/' + PV);
  ok('別的會員開同一個網址：一樣是發佈的那一份', await until(`document.querySelector('.cpage .plan.is-mine')`) && same(await run(`const t = document.body.textContent; return [document.querySelector('.creator__name').textContent, !!document.querySelector('#pv-bar'), t.includes('卡拉（草稿）') || t.includes('後台又存了一次')];`), [liveName, false, false]));

  console.log('\n放棄草稿');
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await openStudio();
  await center('#pg-versions');
  const hist = async () => { await openItem('versions'); return histNow(); };
  const histNow = () => run(`const d = document.querySelector('#pg-discard'); if (!d) return null; return { off: d.disabled, armed: d.classList.contains('danger-confirm'), hint: document.querySelector('#pg-discard-hint').textContent,
    vers: [...document.querySelectorAll('.pgver')].map((x) => [x.querySelector('b').textContent, x.querySelector('em') ? x.querySelector('em').textContent : x.querySelector('button').textContent, /^\\d{4}\\.\\d\\d\\.\\d\\d \\d\\d:\\d\\d$/.test(x.querySelector('span').textContent)]) };`);
  let hs = await hist();
  ok('「頁面」分頁最下面有「草稿與版本」：有草稿，「放棄草稿」可以按；列出發佈過的 5 版（新的在前，各有發佈的日期與時間），第 5 版寫「觀眾現在看到的」，其他的有「放回草稿」', !!hs && hs.off === false && hs.armed === false && hs.hint.startsWith('把還沒發佈的修改都丟掉')
    && same(hs.vers, [['第 5 版', '觀眾現在看到的', true], ['第 4 版', '放回草稿', true], ['第 3 版', '放回草稿', true], ['第 2 版', '放回草稿', true], ['第 1 版', '放回草稿', true]]), hs);
  await b.move(720, 60);
  await shot('業主版-創作者後台-版面-草稿與版本.png');
  await press('#pg-discard');
  ok('按「放棄草稿」：先問「再按一次」，按鈕變紅；草稿還在', await toastIs('再按一次，放棄草稿（還沒發佈的修改會不見）') && (await hist()).armed === true && (await api('GET', '/api/creator/page')).data.hasDraft === true, await hist());
  await b.sleep(3500);
  ok('3 秒內沒有按第二次：按鈕變回原樣，草稿還在（要放棄得從頭再按兩次）', (await hist()).armed === false && (await api('GET', '/api/creator/page')).data.hasDraft === true, await hist());
  await spyCanvas();
  await press('#pg-discard');
  await b.sleep(500);
  await record('draft-discard', () => press('#pg-discard'), 1400);
  seenVts = await vts();
  ok('放棄的那一次，畫布是整張卡片舊的先淡出、新的再淡入（新舊兩份字不會疊在一起，也沒有哪一塊自己先換）', seenVts.length === 1 && seenVts[0].swap && seenVts[0].names.includes('::view-transition-old(pe-card)') && seenVts[0].names.includes('::view-transition-new(pe-card)') && !seenVts[0].names.some((n) => /\((blk-|cname-|cav-|pg-)/.test(n)), seenVts);
  ok('連按兩次：草稿放棄了——提示「已放棄草稿」，上面寫「已發佈」，畫布的名稱回到發佈的那一份，後台沒有草稿了', await state('live') && await canvasHas(`document.querySelector('.creator__name').textContent === ${JSON.stringify(liveName)} && document.querySelector('.cpage__tag').textContent !== '後台又存了一次'`) && (await api('GET', '/api/creator/page')).data.hasDraft === false, [await note(), (await api('GET', '/api/creator/page')).data.hasDraft]);
  await center('#pg-versions');
  hs = await hist();
  ok('沒有草稿的時候「放棄草稿」不能按，下面寫「現在沒有還沒發佈的修改」；設定欄的名稱那一格也回到發佈的', hs.off === true && hs.hint === '現在沒有還沒發佈的修改。' && (await fields()).name === liveName, hs);
  await type('[name=ptag]', '打了幾個字');
  ok('再改幾個字（還沒存到後台）：「放棄草稿」馬上可以按', (await hist()).off === false, await hist());
  ok('（等它存好）', await saved());
  await press('#pg-discard');
  await b.sleep(500);
  await press('#pg-discard');
  ok('（再放棄一次，回到發佈的那一份）', await state('live') && (await api('GET', '/api/creator/page')).data.hasDraft === false, await note());

  console.log('\n之前的版本');
  await b.sleep(800);
  await center('#pg-versions');
  await b.sleep(300);
  const beforeRestore = (await vts()).length;
  await record('version-restore', () => press('[data-pg="restore:4"]'), 1400);
  seenVts = await vts();
  ok('放回舊版本的那一次（連顏色都不一樣），畫布也是整張卡片舊的先淡出、新的再淡入', seenVts.length === beforeRestore + 1 && seenVts.at(-1).swap && seenVts.at(-1).names.includes('::view-transition-new(pe-card)') && !seenVts.at(-1).names.some((n) => /\(blk-/.test(n)), seenVts.at(-1));
  pt = await painted();
  ok('沒有草稿的時候按第 4 版的「放回草稿」：不用按第二次，直接放回去——畫布換成第 4 版的樣子（那時候是深海），上面寫草稿', await state('draft') && pt.bg === RGB(SEA.bg) && (await api('GET', '/api/creator/page')).data.hasDraft === true, [await note(), pt]);
  const liveNow = (await api('GET', '/api/creators/' + cid)).data.page;
  ok('觀眾看到的還是第 5 版（米白）：放回草稿不是發佈', liveNow.version === 5 && same(liveNow.theme, themeOf(PAPER)), [liveNow.version, liveNow.theme]);
  await b.sleep(600);
  await press('[data-pg="restore:3"]');
  ok('已經有草稿的時候按第 3 版的「放回草稿」：先問「再按一次」（會蓋掉現在的草稿），那一顆的字變紅，畫布不變', await toastIs('再按一次，用第 3 版蓋掉現在的草稿') && (await run(`return document.querySelector('[data-pg="restore:3"]').classList.contains('danger-confirm');`)) === true && (await painted()).bg === RGB(SEA.bg), await painted());
  await b.sleep(500);
  await press('[data-pg="restore:3"]');
  ok('再按一次：換成第 3 版的樣子（那時候還沒有挑顏色）', await canvasHas(`!document.querySelector('.cpage').classList.contains('has-theme')`) && await state('draft') && (await api('GET', '/api/creator/page')).data.page.theme === null, await painted());
  await b.sleep(900);
  await press('#pg-discard');
  await b.sleep(500);
  await press('#pg-discard');
  ok('（放棄草稿，回到觀眾現在看到的第 5 版）', await state('live') && await canvasHas(`getComputedStyle(document.querySelector('.cpage')).backgroundColor === ${JSON.stringify(RGB(PAPER.bg))}`) && (await api('GET', '/api/creator/page')).data.hasDraft === false, await note());

  /* ---------- 管理端：拿掉創作者放的圖片（查核點 2） ---------- */
  console.log('\n管理端：看創作者放的圖片、拿掉');
  await logout();
  await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  // 業主版-FR-023：管理端的分頁在網址裡，「創作者」是側欄的一項：直接到 #/club/creators
  await goto('/admin.html#/club/creators');
  await until(`document.querySelector('#view h1')?.textContent === '創作者' && document.querySelector('[data-cr]')`);
  await b.sleep(700);
  ok('管理端「創作者」每一列多一顆「版面」', await until(`document.querySelector('[data-cr="${demo.creatorId}"] [data-club="page-open:${demo.creatorId}"]') && document.querySelector('[data-cr="${demo.creator2Id}"] [data-club="page-open:${demo.creator2Id}"]')`), await run(`return document.querySelector('[data-cr="${demo.creatorId}"] .member__acts')?.textContent;`));
  await b.sleep(700);
  await record('admin-page-open', () => press(`[data-club="page-open:${demo.creatorId}"]`), 1300);
  const pics = () => run(`const f = document.querySelector('[data-crpg-fold="${demo.creatorId}"]'); return { open: !f.classList.contains('is-closed'), expanded: document.querySelector('[data-club="page-open:${demo.creatorId}"]').getAttribute('aria-expanded'), text: f.querySelector('.club__text')?.textContent || '',
    items: [...f.querySelectorAll('.crpic')].map((x) => ({ id: x.dataset.crpic, kind: x.querySelector('strong').textContent, where: x.querySelector('.crpic__meta span').textContent, size: x.querySelectorAll('.crpic__meta span')[1].textContent, loaded: x.querySelector('img').naturalWidth > 0 || x.querySelector('img').loading === 'lazy' })) };`);
  await until(`document.querySelectorAll('[data-crpg-fold="${demo.creatorId}"] .crpic').length > 0`);
  let pg = await pics();
  const liveOnes = pg.items.filter((x) => x.where === '頁面上正在用').map((x) => x.kind + ':' + x.id).sort();
  ok('按「版面」：展開，寫出發佈過幾次，列出這位創作者放過的圖片（哪一種、用在哪裡、多大）；正在用的是那張封面與那張頭像', pg.open && pg.expanded === 'true' && pg.text.startsWith('自訂的版面發佈過 5 次') && pg.items.length === 6 && JSON.stringify(liveOnes) === JSON.stringify([`封面:${cover2}`, `頭像:${avatar2}`, `圖片:${picId}`].sort()) && pg.items.every((x) => / × .* KB|MB/.test(x.size)), pg);
  ok('換掉、拿掉過的那三張寫「沒有用到」（放超過一小時、發佈之後會自己清掉）', pg.items.filter((x) => x.where === '沒有用到').length === 3, pg.items.map((x) => x.where));
  await b.move(720, 60);
  await shot('業主版-管理端-創作者的版面與圖片.png');
  await b.sleep(500);
  await press(`[data-club="img-drop:${demo.creatorId}/${cover2}"]`);
  ok('按封面的「拿掉」：先問「再按一次」，按鈕變紅，圖還在', await toastIs('再按一次，拿掉這張封面（不能復原）') && (await run(`return document.querySelector('[data-club="img-drop:${demo.creatorId}/${cover2}"]').classList.contains('danger-confirm');`)) === true && (await fetched(`/cimg/${demo.creatorId}/${cover2}.jpg`)).status === 200);
  await b.sleep(500);
  await record('admin-img-drop', () => press(`[data-club="img-drop:${demo.creatorId}/${cover2}"]`), 1200);
  ok('再按一次：出現提示，清單少了這一張', await toastIs(`已拿掉「${DEMO.creator.name}」的封面，網站上看不到了`) && await until(`document.querySelectorAll('[data-crpg-fold="${demo.creatorId}"] .crpic').length === 5 && !document.querySelector('[data-crpic="${cover2}"]')`), await pics());
  got = await fetched(`/cimg/${demo.creatorId}/${cover2}.jpg`);
  const after = (await api('GET', '/api/creators/' + demo.creatorId)).data.creator;
  ok('這張圖從網站上拿不到了（404）；觀眾讀創作者：封面沒了，頭像還在', got.status === 404 && after.cover == null && after.avatar === `/cimg/${demo.creatorId}/${avatar2}.jpg`, [got.status, after]);
  await b.sleep(600);
  await press(`[data-club="page-open:${demo.creatorId}"]`);
  ok('再按一次「版面」：收起來', await until(`document.querySelector('[data-crpg-fold="${demo.creatorId}"]').classList.contains('is-closed') && document.querySelector('[data-club="page-open:${demo.creatorId}"]').getAttribute('aria-expanded') === 'false'`));
  await b.sleep(600);
  await press(`[data-club="page-open:${demo.creator2Id}"]`);
  ok('還沒自訂過、沒放圖的創作者：寫「還沒自訂過版面」「沒有放圖片」', await until(`document.querySelector('[data-crpg-fold="${demo.creator2Id}"]:not(.is-closed)') && /還沒自訂過版面/.test(document.querySelector('[data-crpg-fold="${demo.creator2Id}"]').textContent) && /沒有放圖片。/.test(document.querySelector('[data-crpg-fold="${demo.creator2Id}"]').textContent)`), await run(`return document.querySelector('[data-crpg-fold="${demo.creator2Id}"]').textContent;`));

  console.log('\n拿掉之後：觀眾與創作者看到的');
  await goto('/creator.html?id=' + demo.creatorId);
  const gone = await run(`for (let i = 0; i < 80 && !document.querySelector('.cpage .plan:not(.is-skel)'); i++) await new Promise((x) => setTimeout(x, 100)); scrollTo(0, 0); const a = document.querySelector('.creator__avatar img');
    return { cover: !!document.querySelector('.cpage__cover, .cpage.has-cover'), avatar: a ? a.getAttribute('src') : '', headTop: Math.round(document.querySelector('.creator__head').getBoundingClientRect().top), headLeft: Math.round(document.querySelector('.creator__head').getBoundingClientRect().left) };`);
  ok('創作者頁：沒有封面了，頭像還在；頁首回到原本的位置（左邊 304、離上緣 96）', gone.cover === false && gone.avatar === `/cimg/${demo.creatorId}/${avatar2}.jpg` && gone.headTop === 96 && gone.headLeft === 304, gone);
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await gotoStudioPage();
  ok('卡拉的「版面」頁：封面的格子空了，頭像還在，畫布也是', await until(`document.querySelector('#pg-form')`) && await openItem('head') && await until(`document.querySelector('.pgpic--avatar img')?.naturalWidth > 0`) && (await slot('cover')).empty && await canvasHas(`!document.querySelector('.cpage__cover') && document.querySelector('.creator__avatar img')?.naturalWidth > 0`), [await slot('cover'), await note()]);

  console.log('\n編輯到一半，業主拿掉了草稿裡的圖');
  await b.sleep(600);
  await files('[data-pg-file="cover"]', [V04]);
  ok('（卡拉又放了一張封面，自動存成草稿）', await settled('cover') && await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`), await note());
  const cover3 = (await api('GET', '/api/creator/page')).data.page.head.cover;
  ok('（業主在這個時候把它拿掉）', IMG.test(cover3) && (await api('DELETE', `/api/admin/club/creators/${demo.creatorId}/page/images/${cover3}`, {})).status === 200);
  await b.sleep(600);
  await record('page-cover-lost', () => type('[name=ptag]', '每週五晚上更新，偶爾加更'), 1900);
  ok('卡拉接著改別的：存的時候發現封面不見了，格子空了並寫出原因，畫布也沒有封面', await until(`document.querySelector('.pgpic--cover .pgpic__msg')?.textContent === '封面的圖片不見了（可能被拿掉了），請重新放一張。' && document.querySelector('.pgpic--cover .pgpic__pic.is-empty')`) && await canvasHas(`!document.querySelector('.cpage__cover') && document.querySelector('.cpage__tag')?.textContent === '每週五晚上更新，偶爾加更'`), await slot('cover'));
  ok('其他的修改照樣存成草稿：草稿裡沒有封面那一項，一句話是新的', await until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`) && (await (async () => { const h = (await api('GET', '/api/creator/page')).data.page.head; return !('cover' in h) && h.tagline === '每週五晚上更新，偶爾加更'; })()), (await api('GET', '/api/creator/page')).data.page.head);

  /* ---------- 查核點 6：業主鎖住編輯、解鎖、退回預設版面；全站規則的「版面」 ---------- */
  console.log('\n管理端：鎖住編輯（查核點 6）');
  const CID = demo.creatorId;
  const adminPg = async () => (await api('GET', `/api/admin/club/creators/${CID}/page`)).data;
  const seenNow = async () => (await api('GET', '/api/creators/' + CID)).data;
  // 到管理端的「創作者」（業主版-FR-023：網址 #/club/creators），展開卡拉的「版面」那一段
  const openTools = async () => {
    await goto('/admin.html#/club/creators');
    await until(`document.querySelector('[data-club="page-open:${CID}"]')`);
    await b.sleep(700);
    await press(`[data-club="page-open:${CID}"]`);
    return until(`document.querySelector('[data-crpg-fold="${CID}"]:not(.is-closed) [data-crpg-say="${CID}"]')`);
  };
  // 那一段最上面的工具現在的樣子
  const tools = () => run(`const f = document.querySelector('[data-crpg-fold="${CID}"]'); const one = (a) => { const el = f.querySelector('[data-club^="' + a + ':"]'); return el ? { text: el.textContent, off: el.disabled, red: el.classList.contains('danger-confirm') } : null; };
    const say = f.querySelector('[data-crpg-say]');
    return { state: f.querySelector('[data-crpg-state]')?.textContent || '', say: say ? say.value : null, focus: document.activeElement === say, lock: one('page-lock'), unlock: one('page-unlock'), reset: one('page-reset'),
      live: [...f.querySelectorAll('.crpic__meta span:first-of-type')].filter((x) => x.textContent === '頁面上正在用').length, help: /鎖住編輯：創作者不能再改版面/.test(f.textContent) };`);
  const ver = (await adminPg()).version, nameNow = (await seenNow()).creator.name;
  let t = null;
  ok('展開「版面」：最上面多一格說明與兩顆按鈕「鎖住編輯」「退回預設版面」，下面寫著這兩顆各做什麼；狀態寫著發佈過幾次、有還沒發佈的草稿', await openTools() && (t = await tools()).state.startsWith(`自訂的版面發佈過 ${ver} 次`) && t.state.includes('有還沒發佈的草稿') && !t.state.includes('編輯已鎖住')
    && t.say === '' && !!t.lock && t.lock.text === '鎖住編輯' && !t.unlock && t.reset.text === '退回預設版面' && !t.reset.off && t.help, t);
  await b.sleep(500);
  await press(`[data-club="page-reset:${CID}"]`);
  t = await tools();
  ok('沒寫說明就按「退回預設版面」：不送出，提示要寫說明，游標跳到說明那一格；按鈕沒有變成「等第二下」的紅色', await toastIs('退回預設版面要寫說明，創作者才知道為什麼') && t.focus && !t.reset.red && (await adminPg()).live === true, t);
  await type(`[data-crpg-say="${CID}"]`, '封面不合規定，請換一張');
  await b.sleep(400);
  await press(`[data-club="page-lock:${CID}"]`);
  t = await tools();
  ok('寫了說明，按一次「鎖住編輯」：先問「再按一次」，按鈕變紅，還沒鎖', await toastIs(`再按一次，鎖住「${nameNow}」的版面編輯`) && !!t.lock && t.lock.red && (await adminPg()).locked === false, t);
  await b.sleep(300);
  await record('admin-page-lock', () => press(`[data-club="page-lock:${CID}"]`), 1100);
  ok('再按一次：鎖住了——提示「已鎖住…」，狀態多了「編輯已鎖住」，按鈕換成「解鎖」，說明那一格留著剛寫的字', await toastIs(`已鎖住「${nameNow}」的版面編輯`) && await until(`document.querySelector('[data-club="page-unlock:${CID}"]')`) && (t = await tools()).state.includes('編輯已鎖住') && t.unlock.text === '解鎖' && !t.lock
    && t.say === '封面不合規定，請換一張' && (await adminPg()).locked === true && (await adminPg()).lockNote === '封面不合規定，請換一張', t);
  await b.move(720, 60);
  await shot('業主版-管理端-創作者的版面-鎖住.png');

  console.log('\n卡拉的「版面」頁：被鎖住');
  await gotoStudioPage();
  ok('卡拉打開「版面」頁：上面寫「業主暫時鎖住了這一頁的編輯」，畫布上方的那一條有業主寫的說明（業主版-FR-023；原本在設定欄最上面）；欄位不能改、不能發佈、不能放棄草稿', await until(`document.querySelector('#pg-banner #pg-locked')`) && (await note())[0] === 'locked' && /說明：封面不合規定，請換一張/.test(await run(`return document.querySelector('#pg-locked').textContent;`))
    && await openItem('head') && await run(`return document.querySelector('[name=ptag]').disabled && document.querySelector('#pg-publish').disabled;`) && await openItem('versions') && await run(`return document.querySelector('#pg-discard').disabled;`), [await note(), await run(`return document.querySelector('#pg-locked')?.textContent;`)]);
  await b.sleep(900);
  await shot('業主版-創作者後台-版面-被業主鎖住.png');

  console.log('\n管理端：解鎖、退回預設版面');
  ok('回到管理端展開「版面」：還是鎖著的樣子，說明那一格是之前寫的', await openTools() && !!(t = await tools()).unlock && t.say === '封面不合規定，請換一張' && t.state.includes('編輯已鎖住'), t);
  await b.sleep(500);
  await press(`[data-club="page-unlock:${CID}"]`);
  ok('按「解鎖」：按一次就解鎖（不用按兩次），提示「已解鎖…」，按鈕變回「鎖住編輯」，說明那一格清空', await toastIs(`已解鎖，「${nameNow}」可以再改版面了`) && await until(`document.querySelector('[data-club="page-lock:${CID}"]')`) && (t = await tools()).say === '' && !t.state.includes('編輯已鎖住')
    && (await adminPg()).locked === false && (await adminPg()).lockNote === '', t);
  await type(`[data-crpg-say="${CID}"]`, '版面放了不能放的東西，先退回預設的樣子');
  await b.sleep(500);
  await press(`[data-club="page-reset:${CID}"]`);
  t = await tools();
  ok('寫了說明，按一次「退回預設版面」：先問「再按一次」（寫明版面與草稿會清掉），按鈕變紅，頁面還沒被動到', await toastIs(`再按一次，把「${nameNow}」的版面退回預設（他排的版面與草稿會清掉）`) && t.reset.red && (await adminPg()).live === true && !!(await seenNow()).page, t);
  await b.sleep(300);
  await record('admin-page-reset', () => press(`[data-club="page-reset:${CID}"]`), 1200);
  ok('再按一次：退回了——提示「已把…的版面退回預設」，狀態寫「版面已經退回預設（之前發佈過幾次）」、沒有草稿，沒有一張圖是「頁面上正在用」，「退回預設版面」不能再按，說明那一格留著寫的字', await toastIs(`已把「${nameNow}」的版面退回預設`)
    && await until(`document.querySelector('[data-crpg-fold="${CID}"] [data-crpg-state]')?.textContent.startsWith('版面已經退回預設（之前發佈過 ${ver} 次）')`) && (t = await tools()).reset.off && t.live === 0 && !t.state.includes('草稿') && t.say === '版面放了不能放的東西，先退回預設的樣子', t);
  await b.move(720, 60);
  await shot('業主版-管理端-創作者的版面-退回預設.png');
  const pubNow = await seenNow();
  ok('觀眾讀這位創作者：沒有自訂的版面了，一句話、頭像、封面都清掉；名稱與介紹留著', pubNow.page === undefined && pubNow.creator.tagline === '' && pubNow.creator.avatar == null && pubNow.creator.cover == null && pubNow.creator.name === nameNow, pubNow.creator);
  await goto('/creator.html?id=' + CID);
  // 原本固定的排法：頁首那一段是 section.creator，方案在它下面另一段（不在它裡面）
  ok('創作者頁回到原本固定的排法：沒有自訂的那張卡片，頭像是名稱的第一個字，方案都在', await until(`document.querySelector('section.creator') && document.querySelector('.plan:not(.is-skel)') && !document.querySelector('.cpage')`) && await run(`return !document.querySelector('.creator__avatar img') && document.querySelector('.creator__avatar').textContent.trim() === ${JSON.stringify(nameNow.slice(0, 1))};`),
    await run(`return [!!document.querySelector('section.creator'), !!document.querySelector('.cpage'), document.querySelectorAll('.plan:not(.is-skel)').length, document.querySelector('.creator__avatar')?.textContent];`));

  console.log('\n卡拉的「版面」頁：被退回預設');
  await gotoStudioPage();
  ok('卡拉打開「版面」頁：上面寫「業主把頁面退回了預設的樣子」，畫布上方的那一條有業主寫的說明，並說舊的版本還在；欄位可以改，一句話與頭像是空的', await until(`document.querySelector('#pg-banner #pg-reset')`) && (await note())[0] === 'reset' && (await note())[1].includes('業主把頁面退回了預設的樣子')
    && /說明：版面放了不能放的東西，先退回預設的樣子/.test(await run(`return document.querySelector('#pg-reset').textContent;`)) && /之前發佈的版本還留在/.test(await run(`return document.querySelector('#pg-reset').textContent;`))
    && await openItem('head') && await run(`return !document.querySelector('[name=ptag]').disabled && document.querySelector('[name=ptag]').value === '' && !document.querySelector('.pgpic--avatar img');`), [await note(), await fields()]);
  ok('畫布回到預設的版面（三列：介紹與等級、方案、影片），沒有封面', await canvasHas(`document.querySelectorAll('.cpage__row').length === 3 && !document.querySelector('.cpage__cover')`), await shape());
  await openItem('versions');
  const vs = await run(`return [...document.querySelectorAll('#pg-versions .pgver')].map((x) => ({ v: Number(x.dataset.version), live: !!x.querySelector('em'), back: !!x.querySelector('[data-pg^="restore:"]:not([disabled])') }));`);
  ok('「版本」還列著之前發佈的每一版：沒有哪一版標「觀眾現在看到的」，每一版都可以放回草稿', vs.length >= 1 && vs[0].v === ver && vs.every((x) => !x.live && x.back), vs);
  await b.sleep(900);
  await shot('業主版-創作者後台-版面-被退回預設.png');
  await b.sleep(300);
  await record('page-restore-after-reset', () => press(`[data-pg="restore:${ver}"]`), 1500);
  ok('把最近的那一版放回草稿（沒有草稿，按一次就放回）：變成草稿，觀眾還看不到；業主的說明還在', await state('draft') && await until(`document.querySelector('#pg-reset')`) && (await seenNow()).page === undefined, await note());
  await b.sleep(700);
  await press('#pg-publish');
  ok('按「發佈」：觀眾又看到自訂的版面；業主的說明不見了，上面寫「已發佈」', await state('live') && await until(`!document.querySelector('#pg-reset')`) && !!(await seenNow()).page && (await adminPg()).lockNote === '' && (await adminPg()).live === true, [await note(), (await adminPg()).lockNote]);

  console.log('\n管理端：全站規則的「版面」');
  // 業主版-FR-023：「全站規則」自己一頁，網址 #/club/rules
  await goto('/admin.html#/club/rules');
  await until(`document.querySelector('#view h1')?.textContent === '全站規則' && document.querySelector('#page-rules-form')`);
  await b.sleep(700);
  const pf = () => run(`const f = document.querySelector('#page-rules-form'); if (!f) return null; const e = f.elements, er = f.querySelector('[data-err]');
    return { n: [e.maxBlocks.value, e.avatarKb.value, e.coverKb.value, e.picKb.value], links: f.querySelector('[data-page-rule="links"]').getAttribute('aria-checked'), colors: f.querySelector('[data-page-rule="colors"]').getAttribute('aria-checked'), err: er.hidden ? '' : er.textContent, primary: f.querySelectorAll('.btn--primary').length, title: f.closest('section').querySelector('h2').textContent };`);
  const rulesApi = async () => (await api('GET', '/api/admin/club/rules')).data.rules;
  let f0 = null;
  ok('「全站規則」多一張「版面」的表單：一頁最多 40 個區塊、頭像 1024 KB、封面與圖片 3072 KB，兩個開關都開著；它的按鈕是安靜的樣式（這一頁的白色主按鈕還是只有「儲存全站規則」一顆）', await until(`document.querySelector('#page-rules-form')`)
    && JSON.stringify(f0 = await pf()) === JSON.stringify({ n: ['40', '1024', '3072', '3072'], links: 'true', colors: 'true', err: '', primary: 0, title: '版面' }) && await run(`return document.querySelectorAll('#view .btn--primary').length === 1;`), f0);
  const rulesBefore = await rulesApi(), linksBefore = (await seenNow()).page.links.length;
  await b.sleep(500);
  await record('admin-page-rules-switch', () => press('#page-rules-form [data-page-rule="links"]'), 700);
  await type('#page-rules-form [name=maxBlocks]', '12');
  ok('按「可以放站外連結」的開關：變成關的樣子；還沒按儲存，後台的規則沒變', (await pf()).links === 'false' && (await rulesApi()).page.links === true, await pf());
  await b.move(720, 60);
  await shot('業主版-管理端-全站規則-版面.png');
  await b.sleep(300);
  await press('#page-rules-form [type=submit]');
  let rulesNow = null;
  ok('區塊上限改成 12、關掉站外連結，按「儲存版面的規則」：提示「版面的規則已儲存」；後台記下來了，上面那一張的抽成、方案、等級沒有被動到', await toastIs('版面的規則已儲存') && (rulesNow = await rulesApi()).page.links === false && rulesNow.page.maxBlocks === 12 && rulesNow.page.colors === true
    && JSON.stringify({ ...rulesNow, page: 0 }) === JSON.stringify({ ...rulesBefore, page: 0 }), rulesNow);
  ok('觀眾讀卡拉的頁面：頁首的站外連結馬上沒有了', linksBefore >= 1 && (await seenNow()).page.links.length === 0, [linksBefore, (await seenNow()).page.links]);
  await b.sleep(400);
  await type('#page-rules-form [name=maxBlocks]', '0');
  await b.sleep(300);
  await press('#page-rules-form [type=submit]');
  ok('區塊上限填 0：不送出，表單下面寫「這一格要填正的整數。」', await until(`document.querySelector('#page-rules-form [data-err]:not([hidden])')?.textContent === '這一格要填正的整數。'`) && (await rulesApi()).page.maxBlocks === 12, await pf());
  await type('#page-rules-form [name=maxBlocks]', '9999');
  await b.sleep(400);
  await press('#page-rules-form [data-page-rule="links"]');
  await b.sleep(400);
  await press('#page-rules-form [type=submit]');
  ok('區塊上限填 9999（超出範圍）、把站外連結打開再儲存：照實說「有幾格的數字不合理，換回了預設值」，那一格換成真正存進去的 40；規則回到原本的樣子，觀眾又看得到連結', await toastIs('已儲存；有幾格的數字不合理，換回了預設值') && await until(`document.querySelector('#page-rules-form [name=maxBlocks]')?.value === '40'`)
    && (await pf()).links === 'true' && (await seenNow()).page.links.length === linksBefore && JSON.stringify(await rulesApi()) === JSON.stringify(rulesBefore), [await pf(), (await rulesApi()).page]);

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
console.log(fail ? `\n版面的畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n版面的畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
