// 收費方式五種的觀眾端畫面檢查（業主版-FR-026，規格第 7.2、10.4 節；段 3a：片庫清單、創作者頁、送出需求、付款視窗）：
//   方案卡的四種情況（只有訂閱、只有門檻費、兩種都有、整位創作者都不賣）：主價格、第二行、頁首的「訂閱／加入」、手機底部的訂閱列；
//     頁首那一顆第一次畫就對（後台的資料壓著不給的時候就是對的字，之後也沒有換過）；
//     白色主按鈕只給現在買得到的；「升級到X」只在升級有賣時寫；單片解鎖關著時不寫「單片解鎖打 N 折」；自己持有、現在不賣的寫「使用中」
//   客製影片卡：在方案那一排的下面、整排寬、不是 .plan、沒有 data-buy；按鈕平常是安靜的，整頁沒有方案在賣時才是白色主按鈕；
//     段落標題（只有客製影片時是「客製影片」）；沒登入 → 註冊 → 自己接著打開送出需求的視窗；滿了；創作者本人；預覽；自訂版面拿掉方案區塊
//   送出需求的視窗：還能寫幾個字、預算低於起價的提示、送出去的預算是分的整數、完成的畫面（「關閉」的字在正中間）、
//     進行中的需求滿了（照後台的字寫）；「送出」停用時白底深色字、整顆變淡（付款視窗的「前往付款」暫時不能按時字也是深色的）
//   付款視窗：買法的字（四種只寫短字、三種以下寫長字）、手機上切換鈕 44 高、門檻費的時間「付一次，永久能看」、
//     「到期不會自動扣款」只在 30 天、365 天與手上是訂閱時的升級；客製影片（報價、幾天內交付、需求開頭當純文字、開單送的內容、
//     創作者改了報價、婉拒、換付款方式重讀請求、等確認那一步、還沒報價打不開）
//   每個畫面：沒有 US$0.00、Infinity、NaN、undefined、null、單買、買斷；整頁沒有超出畫面；手機上可以按的東西至少 44×44
// 用法：node tests/sales-viewer-ui.mjs
//   加 --shots 資料夾：每個新的或改過的畫面存一張（檔名 頁-狀態-1440.png／-390.png），不存進 Docs/
// 先用電腦的大小（1440×900）跑一遍，再用手機的大小（390×844）跑一遍；兩輪各用自己的一位新會員（註冊、送需求、付款），
// 小明（銅牌 30 天）與小華（銅牌門檻費）兩輪共用（只打開付款視窗看，不開單）。最後一段看自訂的版面（兩種大小各一次）。
// 做法和 tests/sales-admin-ui.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料；收費方式、報價、婉拒、版面在檢查裡用網址改（示範資料不改）。
// 攔截請求（每一頁載入之前先放一段程式，見 INIT）：網址帶 hold=1 時壓住 /api/creators/代號（看第一次畫的樣子）；
// 需要時壓住重讀請求的那一下（換付款方式的那一刻，讓創作者在中間婉拒；開單被退回、重讀報價的那一下看按鈕的樣子）；
// 記下送出去的每一筆、每一次過渡從哪裡長出來。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲（瀏覽器是靜音的）。跑完把暫時的資料夾收掉；
// 開發伺服器用一般的結束訊號關掉（5 秒還沒結束才強制），確認它開的 workerd 一個都沒留下。
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';
import { defaultPage } from '../backend/page-rules.js';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : '');
const shotsDir = arg('--shots');
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 開發伺服器底下的 workerd（聊天室、R2 的執行環境）的程序編號；關掉伺服器之後還活著的是哪幾個（和 tests/sales-admin-ui.mjs 一樣）
const workerdUnder = (root) => { try { const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([, p, pp, c]) => [+p, +pp, c]); const all = new Set([root]); for (let grew = true; grew;) { grew = false; for (const [p, pp] of rows) if (all.has(pp) && !all.has(p)) { all.add(p); grew = true; } } return rows.filter(([p, , c]) => p !== root && all.has(p) && /(^|\/)workerd$/.test(c)).map(([p]) => p); } catch { return []; } };
const stillAlive = async (pids) => { for (let i = 0; ; i++) { const left = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } }); if (!left.length || i >= 30) return left; await new Promise((r) => setTimeout(r, 100)); } };
const tmp = mkdtempSync(join(tmpdir(), 'oo-sales-viewer-'));
// 畫面上不能出現的字（規格第 10.4 節）：壞掉的金額、算錯的數字、沒有值，與舊的「單買」「買斷」
const BAD = ['US$0.00', 'Infinity', 'NaN', 'undefined', 'null', '單買', '買斷'];
// 後台與畫面的字：照寫，一個字都不改
const T = {
  register: '註冊之後可以向創作者提出客製影片的需求。',
  full: (n, max) => `你在這位創作者這裡進行中的需求已經有 ${n} 個（最多 ${max} 個），請等回覆或取消一個再送。`,
  preview: '這是預覽，這顆按鈕在這裡不會動',
  requote: '創作者改了報價，請再確認一次。',
  declined: '創作者婉拒了這個需求，不能付款了。',
  pending: '創作者還沒有報價，報價之後才能付款。',
  customNote: '付款之後由業主確認；沒交付由業主退款。',
};
const NOTE = '想看的地點、季節、長度都可以寫，我看過再報價。';
// 需求的開頭（前 30 字）剛好是一個完整的標籤：畫面要是把它當網頁放進去，圖片載不到就會執行 onerror（window.__xss 變成 1）
const TEXT = '<img src=x onerror=__xss=1>想看你在山上小屋過一晚的完整紀錄，從傍晚到隔天早上，拍久一點也沒關係。';
const LEN = [...TEXT].length;
const head30 = (s) => { const a = [...s]; return a.length > 30 ? a.slice(0, 30).join('') + '…' : s; };
const num = (n) => n.toLocaleString('en-US');

/* 每一頁載入之前先放的一段程式（搶在網頁自己的程式之前）：
   1. 攔截請求：網址帶 hold=1 時，/api/creators/ 的回應先壓著，等 window.__go 才放（看「第一次畫」的樣子）；
      window.__holdCustom 開著時，讀我的客製影片（GET /api/fan/custom）先壓著，等 window.__goCustom 才放
   2. 記下送出去的每一筆 [方法, 網址, 內容]（window.__sent）
   3. 記下頁首「訂閱／加入」那一顆每一次的字（window.__subs：有沒有先畫一個再跳成另一個）
   4. 每一次過渡開始時，名字叫 sheet 的是哪一個元素（window.__vt：視窗是從哪一顆長出來的；close：是不是縮回去的那一種） */
const INIT = `(() => {
  const hold = /[?&]hold=1(&|$)/.test(location.search);
  window.__go = !hold; window.__held = 0; window.__sent = []; window.__holdCustom = false; window.__goCustom = true; window.__heldCustom = 0; window.__subs = []; window.__vt = [];
  const f0 = window.fetch;
  const wait = (k) => new Promise((ok) => { const t = setInterval(() => { if (window[k]) { clearInterval(t); ok(); } }, 25); });
  window.fetch = async function (u, o) {
    const url = String((u && u.url) || u), method = String((o && o.method) || 'GET').toUpperCase();
    window.__sent.push([method, url, o && typeof o.body === 'string' ? o.body : '']);
    if (!window.__go && url.includes('/api/creators/')) { window.__held++; await wait('__go'); }
    if (window.__holdCustom && method === 'GET' && url.includes('/api/fan/custom')) { window.__heldCustom++; await wait('__goCustom'); }
    return f0.call(window, u, o);
  };
  const note = () => { if (!document.querySelector('#creator')) return; const s = document.querySelector('#sub'); const t = s ? s.textContent : '(沒有)'; if (window.__subs[window.__subs.length - 1] !== t) window.__subs.push(t); };
  new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
  const svt = Document.prototype.startViewTransition;
  if (svt) Document.prototype.startViewTransition = function (arg) {
    let from = '';
    for (const el of document.querySelectorAll('[style]')) if (el.style.viewTransitionName === 'sheet') { from = el.id ? '#' + el.id : el.dataset.ask ? 'ask' : el.dataset.buy ? 'buy' : el.tagName.toLowerCase(); break; }
    window.__vt.push({ from, close: document.documentElement.classList.contains('vt-close') });
    return svt.call(this, arg);
  };
})();`;

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE', 'MEDIA_MODE']) delete env[k];
env.NO_PIKPAK = '1';   // 業主版借用 APP 版的 PikPak 帳密（業主版-FR-012）：這支檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 一台瀏覽器要用的小工具（大多和 tests/sales-admin-ui.mjs 一樣）
function tools(b, tag) {
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  // 先把還沒收的提示拿掉（提示在畫面中間偏下，會蓋住剛好排在那裡的按鈕）
  const center = (sel) => run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點；按完等過場結束
  const press = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
  const toastIs = (s) => until(`[...document.querySelectorAll('.toast')].some((x) => x.textContent.includes(${JSON.stringify(s)}))`);
  const toastNow = () => run(`return [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | ');`);
  // 換頁：等新的那一頁（舊的那一頁做了記號）
  const goto = async (path) => { await run(`window.__leaving = 1; setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(300); await until(`!window.__leaving && document.readyState !== 'loading' && document.querySelector('#app')`, 15000); };
  // 創作者頁的資料到了、換上去的過渡也跑完了
  const loaded = async () => { const a = await until(`document.querySelector('#creator') && !document.querySelector('.is-skel, .cpage__skel')`, 12000); await until(`!document.documentElement.matches('.vt-flat, .vt-close, .vt-hero, .vt-shift')`, 3000); await b.sleep(300); return a; };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  // 在欄位裡打字（值一次放好，送出 input 事件）
  const fill = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 這幾樣可以按的東西有沒有小於 44×44（看得到的才算）
  const small = (sels) => run(`return [...document.querySelectorAll(${JSON.stringify(sels.join(', '))})].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && (r.width < 43.5 || r.height < 43.5); }).map((el) => el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\\s+/).join('.') + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));`);
  const tapOk = async (label, sels) => { const s = await small(sels); const n = await run(`return document.querySelectorAll(${JSON.stringify(sels.join(', '))}).length;`); ok(`${label}：可以按的東西都至少 44×44（${n} 個）`, n > 0 && s.length === 0, s); };
  // 畫面上的字（整頁，視窗也算）有沒有壞掉的金額、算錯的數字、舊的字
  const clean = async (label) => { const t = await run(`return document.body.innerText;`); const hit = BAD.filter((w) => t.includes(w)); ok(`${label}：畫面上沒有 ${BAD.join('、')}`, hit.length === 0, hit.map((w) => [w, t.slice(Math.max(0, t.indexOf(w) - 40), t.indexOf(w) + 40)])); };
  const primariesIn = (sel) => run(`return [...document.querySelectorAll(${JSON.stringify(sel + ' .btn--primary')})].filter((el) => el.getClientRects().length > 0).map((el) => el.textContent.trim());`);
  // keepToast：提示也要入鏡；平常把提示拿掉，不擋住畫面。
  // 拍之前把滑鼠移到左上角：剛才點過的位置可能剛好壓在新視窗的按鈕上，滑鼠停著的按鈕會變淡，看起來像停用
  const shot = async (name, keepToast = false) => { if (!shotsDir) return; if (!keepToast) await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.move(1, 1); await b.sleep(300); await b.shot(join(shotsDir, `${name}-${tag}.png`)); };
  // 創作者頁的截圖：電腦從頁首拍（頁首的按鈕、方案、客製影片卡都在）；手機從方案那一段拍
  const pageShot = async (name) => { if (!shotsDir) return; await run(tag === '390' ? `document.querySelector('#plans')?.scrollIntoView({ block: 'start', behavior: 'instant' }); return true;` : `scrollTo({ top: 0, behavior: 'instant' }); return true;`); await shot(name); };
  const spy = () => run(`window.__sent.length = 0; return true;`);
  const sent = () => run(`return window.__sent.slice();`);
  // 視窗是從哪幾顆長出來的（過渡開始時名字叫 sheet 的元素；縮回去的那幾次不算）
  const opens = () => run(`return window.__vt.filter((v) => v.from && !v.close).map((v) => v.from);`);
  // 創作者頁「方案」那一段現在的樣子
  const offer = () => run(`
    const sec = document.querySelector('#plans'), head = sec && sec.querySelector('.sec__head'), cc = document.querySelector('#custom-card'), q = cc && cc.querySelector('[data-ask]');
    const sub = document.querySelector('#sub');
    return {
      title: head ? head.querySelector('h2').textContent : null,
      note: head && head.querySelector('.sec__note') ? head.querySelector('.sec__note').textContent : '',
      empty: sec ? [...sec.querySelectorAll('p.sec__note')].map((x) => x.textContent) : [],
      cards: [...document.querySelectorAll('.plan:not(.is-skel)')].map((p) => ({ name: p.querySelector('.plan__name').textContent, price: p.querySelector('.plan__price').textContent, more: [...p.querySelectorAll('.plan__more')].map((x) => x.textContent), btn: p.querySelector('.btn')?.textContent || '', primary: !!p.querySelector('.btn--primary'), buy: !!p.querySelector('[data-buy]'), mine: p.classList.contains('is-mine'), until: p.querySelector('.plan__until')?.textContent || '' })),
      custom: cc ? { plan: cc.classList.contains('plan') || !!cc.closest('.plan'), buy: !!cc.querySelector('[data-buy]'), name: cc.querySelector('.ccustom__name')?.textContent || '', text: cc.querySelector('.ccustom__note')?.textContent || '', from: cc.querySelector('.ccustom__from')?.textContent || '', ask: q ? { text: q.textContent, ask: q.dataset.ask, primary: q.classList.contains('btn--primary'), disabled: q.disabled } : null, self: cc.querySelector('.ccustom__self')?.textContent || '', full: cc.querySelector('.ccustom__full')?.textContent || '' } : null,
      sub: sub ? { text: sub.textContent, primary: sub.classList.contains('btn--primary') } : null,
      barOn: document.body.classList.contains('has-subbar'),
      bar: document.body.classList.contains('has-subbar') && document.querySelector('#subbar') ? document.querySelector('#subbar').textContent.replace(/\\s+/g, '') : null,
      primaries: [...document.querySelectorAll('.btn--primary')].filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]')).map((el) => el.textContent.trim()),
    };`);
  // 客製影片卡的位置：緊接在方案那一排後面、在它的下面、和段落標題一樣寬（整排寬）
  const ccLayout = () => run(`const c = document.querySelector('#custom-card'); if (!c) return null; const p = c.previousElementSibling, h = c.parentElement.querySelector('.sec__head'); const r = c.getBoundingClientRect(), pr = p ? p.getBoundingClientRect() : null, hr = h ? h.getBoundingClientRect() : null;
    return { afterPlans: !!p && p.classList.contains('plans'), below: !!pr && r.top >= pr.bottom - 1, fullWidth: !!hr && Math.abs(r.width - hr.width) <= 1.5 && Math.abs(r.left - hr.left) <= 1.5, w: Math.round(r.width), hw: hr ? Math.round(hr.width) : null };`);
  // 付款視窗現在的樣子（金額、時間、交付、需求那幾列照左邊的字當名字）
  const sheet = () => run(`const M = document.querySelector('#pay-modal'); if (!M) return null; return {
    title: M.querySelector('#pay-title')?.textContent, lead: M.querySelector('.sheet__lead')?.textContent,
    terms: [...M.querySelectorAll('.buy__seg .seg__item')].map((x) => x.textContent), on: M.querySelector('.buy__seg .seg__item.is-on')?.dataset.value || null,
    rows: Object.fromEntries([...M.querySelectorAll('.buy__row')].map((r) => [r.querySelector('dt').textContent, r.querySelector('dd').textContent])),
    why: M.querySelector('.buy__why')?.textContent || '', note: M.querySelector('.sheet__note')?.textContent || '', err: M.querySelector('#pay-error:not([hidden])')?.textContent || '',
    go: !!M.querySelector('#pay-go'), claim: !!M.querySelector('#pay-claim'), askKids: M.querySelector('.buy__ask') ? M.querySelector('.buy__ask').children.length : -1 };`);
  // 送出需求的視窗現在的樣子
  const ask = () => run(`const M = document.querySelector('#ask-modal'); if (!M) return null; const g = M.querySelector('#ask-go'), mine = M.querySelector('#ask-mine'), x = M.querySelector('#ask-close'), low = M.querySelector('#ask-low'); return {
    title: M.querySelector('#ask-title')?.textContent, lead: M.querySelector('.sheet__lead')?.textContent, left: M.querySelector('#ask-left')?.textContent ?? null, over: !!M.querySelector('#ask-left.is-over'),
    low: !!(low && low.classList.contains('is-on')), lowText: low ? low.textContent : null, lowH: low ? Math.round(low.getBoundingClientRect().height) : 0, lowSeen: low ? getComputedStyle(low).visibility === 'visible' : false,
    budgetLabel: M.querySelector('#ask-budget')?.closest('label').querySelector('span').textContent ?? null,
    go: g ? { text: g.textContent, disabled: g.disabled, primary: g.classList.contains('btn--primary') } : null, err: M.querySelector('#ask-error:not([hidden])')?.textContent || '',
    mine: mine ? { text: mine.textContent, href: mine.getAttribute('href'), primary: mine.classList.contains('btn--primary') } : null, close: x ? { text: x.textContent, textBtn: x.classList.contains('text-btn'), off: (() => { const rg = document.createRange(); rg.selectNodeContents(x); const tr = rg.getBoundingClientRect(), sr = x.closest('.sheet').getBoundingClientRect(); return Math.round(Math.abs(tr.left + tr.width / 2 - (sr.left + sr.width / 2))); })() } : null,
    primaries: [...M.querySelectorAll('.btn--primary')].map((y) => y.textContent), focus: document.activeElement?.id || '' };`);
  // 手機：付款視窗的買法切換鈕每一顆的寬、高、字有沒有被切掉，整排有沒有超出
  const segOk = async (label) => {
    const s = await run(`return [...document.querySelectorAll('#pay-modal .buy__seg .seg__item')].map((x) => { const r = x.getBoundingClientRect(); return [x.textContent, Math.round(r.width), Math.round(r.height * 10) / 10, x.scrollWidth > x.clientWidth + 1]; });`);
    const over = await run(`const s = document.querySelector('#pay-modal .buy__seg'); return s ? s.scrollWidth - s.clientWidth : 0;`);
    ok(`手機：${label}的切換鈕每一顆 44 高、至少 44 寬、字沒有被切掉，整排沒有超出`, s.length > 0 && s.every(([, w, h, cut]) => h >= 43.5 && w >= 44 && !cut) && over <= 1, { s, over });
  };
  // 客製影片的付款視窗（「我的」的「付款 US$x」要用的入口，段 3b）：從客製影片卡打開；onChange 收到的訂單狀態記在 window.__changed
  const payCustom = (rid) => run(`window.__changed = []; const el = document.querySelector('#custom-card'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); await Pay.open({ kind: 'custom', request: { id: ${JSON.stringify(rid)} }, trigger: el, onChange: (o) => window.__changed.push(o ? o.status : null) }); return true;`);
  // 「送出」停用時看得出來是哪一顆：白底、字是深色的（不是吃到停用的淺色字）、整顆變淡（等樣式的過渡跑完）
  const goDim = () => until(`(() => { const g = document.querySelector('#ask-go'); if (!g || !g.disabled) return false; const s = getComputedStyle(g); return s.backgroundColor === 'rgb(255, 255, 255)' && s.color === 'rgb(0, 0, 0)' && Number(s.opacity) <= 0.5; })()`, 2000);
  return { run, until, press, text, toastIs, toastNow, goto, loaded, login, logout, fill, fitsOk, tapOk, clean, primariesIn, shot, pageShot, spy, sent, opens, offer, ccLayout, sheet, ask, segOk, payCustom, goDim };
}

let b = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const KID = demo.creatorId, K2 = demo.creator2Id, P = demo.plans;
  const KPATH = `/creator.html?id=${KID}`, ZPATH = `/creator.html?id=${K2}`;
  const boss = person(BASE), kara = person(BASE), hua = person(BASE);
  const must = (r, what) => { if (r.status !== 200) throw new Error(`${what}沒有成功（${r.status}）：${r.text}`); return r.data; };
  must(await boss('POST', '/api/admin/login', { password: PASSWORD }), '業主登入');
  must(await kara('POST', '/api/auth/login', { email: DEMO.creator.email, password: DEMO.password }), '卡拉登入');
  must(await hua('POST', '/api/auth/register', { email: 'hua@demo.test', name: '小華', password: DEMO.password }), '小華註冊');
  let seq = 0;
  const idem = (x) => `sales-viewer-${x}-${process.pid}-${++seq}`;
  const sales = async (sw) => must(await kara('PUT', '/api/creator/sales', sw), '卡拉改收費方式').sales;
  const quote = async (rid, price, days) => must(await kara('POST', `/api/creator/custom/${rid}/quote`, { price, days }), '報價');
  const decline = async (rid) => must(await kara('POST', `/api/creator/custom/${rid}/decline`, { reason: '這週排不出時間' }), '婉拒');

  /* ---------- 兩輪共用的資料 ---------- */
  // 卡拉打開客製影片（一句說明、起價 US$15.00）；銀牌的單片解鎖打 7 折；小華買了銅牌門檻費（業主確認收款）
  const S0 = await sales({ custom: true, note: NOTE, min: 1500 });
  ok('（準備：卡拉的收費方式五種都開著，客製影片的說明與起價 US$15.00 存好了）', S0.gate && S0.sub && S0.single && S0.custom && S0.note === NOTE && S0.min === 1500, S0);
  must(await kara('PATCH', `/api/creator/plans/${P.silver}`, { buyOff: 30 }), '銀牌的單片解鎖打 7 折');
  const lo = must(await hua('POST', '/api/fan/orders', { kind: 'plan', plan: P.bronze, term: 'life', method: 'usdt-trc20', idem: idem('life') }), '小華開銅牌門檻費的單').order;
  must(await hua('POST', `/api/fan/orders/${lo.id}/paid`, { ref: 'tx-' + lo.id }), '小華按「我已付款」');
  must(await boss('POST', `/api/admin/club/orders/${lo.id}/confirm`, {}), '業主確認收款');
  const huaNow = ((must(await hua('GET', '/api/fan/subs'), '讀小華的方案').items || []).find((h) => h.creator.id === KID) || {}).now;
  ok('（準備：小華持有銅牌門檻費，永久）', !!huaNow && huaNow.plan === P.bronze && huaNow.life === true, huaNow);

  /* ==========================================================
     一輪：電腦或手機。F：這一輪的新會員（在畫面上註冊）
     ========================================================== */
  async function round(width, height, F) {
    const tag = String(width), phone = width < 900, where = phone ? '手機' : '電腦';
    b = await open({ url: BASE + '/', width, height, dpr: shotsDir ? 2 : 1, wait: 1200, init: INIT });
    const t = tools(b, tag);
    await t.run('try { localStorage.clear(); sessionStorage.clear(); } catch (e) { /* 沒有 */ } return true;');

    /* ---------- 訪客：四種情況，頁首那一顆第一次畫就對 ---------- */
    console.log(`\n${where}：訪客看方案的四種情況（頁首的訂閱／加入、方案卡、訂閱列）`);
    // 後台的資料（/api/creators/代號）壓著不給，看頁首那一顆；放開之後再看一次，中間沒有換過字
    const firstPaint = async (path, want, label) => {
      await t.goto(path + '&hold=1');
      const held = await t.until(`window.__held > 0 && document.querySelector('#creator')`, 10000);
      await b.sleep(250);
      const first = await t.run(`return { sub: document.querySelector('#sub')?.textContent ?? '(沒有)', skel: !!document.querySelector('.plan.is-skel') };`);
      await t.run('window.__go = true; return true;');
      await t.loaded();
      const after = await t.run(`return { sub: document.querySelector('#sub')?.textContent ?? '(沒有)', subs: window.__subs.slice() };`);
      ok(`${label}：頁首第一次畫（後台的資料還沒到、方案卡還是留位）就是「${want}」，資料到了也沒有換過`, held && first.skel && first.sub === want && after.sub === want && same(after.subs, [want]), { held, first, after });
    };

    // 只有訂閱：阿哲（夜貓 30 天 US$2.00、365 天 US$19.20，沒有門檻費）
    await firstPaint(ZPATH, '訂閱', '只有訂閱（阿哲）');
    let o = await t.offer();
    ok('只有訂閱：一張方案卡，主價格「US$2.00 / 30 天」，第二行「US$19.20 / 365 天」，沒有門檻費', o.cards.length === 1 && o.cards[0].price === 'US$2.00/ 30 天' && same(o.cards[0].more, ['US$19.20 / 365 天']) && !JSON.stringify(o.cards).includes('門檻費'), o.cards);
    ok('只有訂閱：訂閱列「訂閱 · US$2.00 起　選方案」；阿哲沒開客製影片，沒有客製影片卡', o.barOn && o.bar === '訂閱·US$2.00起選方案' && !o.custom, o);
    ok('只有訂閱：白色主按鈕是頁首的「訂閱」與方案卡的「註冊後選擇」', same(o.primaries, ['訂閱', '註冊後選擇']), o.primaries);
    await t.clean('只有訂閱');
    await t.fitsOk('只有訂閱');
    if (phone) await t.tapOk('只有訂閱', ['#sub', '.plan .btn']);
    await t.pageShot('creator-sub-only');

    // 兩種都有：卡拉（預設）
    await firstPaint(KPATH, '訂閱', '兩種都有（卡拉）');
    o = await t.offer();
    ok('兩種都有：三張方案卡，主價格「US$3.00 / 30 天」，第二行「US$28.80 / 365 天 · 門檻費 US$60.00」', o.cards.length === 3 && o.cards[0].price === 'US$3.00/ 30 天' && o.cards[0].more[0] === 'US$28.80 / 365 天 · 門檻費 US$60.00' && o.cards[2].more[0] === 'US$115.20 / 365 天 · 門檻費 US$240.00', o.cards);
    ok('單片解鎖開著：銀牌多一行「單片解鎖打 7 折」', same(o.cards[1].more, ['US$57.60 / 365 天 · 門檻費 US$120.00', '單片解鎖打 7 折']), o.cards[1]);
    ok('段落標題「方案」，旁邊「高的方案包含低的方案的全部內容」；訂閱列「訂閱 · US$3.00 起」', o.title === '方案' && o.note === '高的方案包含低的方案的全部內容' && o.barOn && o.bar === '訂閱·US$3.00起選方案', o);
    const cc = await t.ccLayout();
    ok('客製影片卡：#custom-card、.ccustom，緊接在方案那一排的下面、整排寬；不是 .plan、沒有 data-buy', !!cc && cc.afterPlans && cc.below && cc.fullWidth && !o.custom.plan && !o.custom.buy, { cc, custom: o.custom });
    ok('客製影片卡：「客製影片」、創作者的說明、「US$15.00 起」、安靜的「提出需求」（data-ask 是卡拉的代號）', o.custom.name === '客製影片' && o.custom.text === NOTE && o.custom.from === 'US$15.00 起' && !!o.custom.ask && o.custom.ask.text === '提出需求' && o.custom.ask.ask === KID && !o.custom.ask.primary && !o.custom.ask.disabled, o.custom);
    ok('有方案在賣：白色主按鈕還是頁首的「訂閱」與方案卡的「註冊後選擇」（「提出需求」不是）', same(o.primaries, ['訂閱', '註冊後選擇']), o.primaries);
    await t.clean('兩種都有');
    await t.fitsOk('兩種都有');
    if (phone) await t.tapOk('兩種都有', ['#sub', '.plan .btn', '#custom-card [data-ask]']);
    await t.pageShot('creator-both');

    // 只有門檻費：卡拉關掉訂閱制
    await sales({ sub: false });
    await firstPaint(KPATH, '加入', '只有門檻費（卡拉關掉訂閱制）');
    o = await t.offer();
    ok('只有門檻費：主價格「門檻費 US$60.00」，第二行「付一次，永久能看」；整排沒有「30 天」', o.cards.length === 3 && o.cards[0].price === '門檻費 US$60.00' && o.cards[0].more[0] === '付一次，永久能看' && o.cards[1].price === '門檻費 US$120.00' && o.cards[2].price === '門檻費 US$240.00' && !JSON.stringify(o.cards).includes('30 天'), o.cards);
    ok('只有門檻費：訂閱列只算現在有賣的「加入 · US$60.00 起」', o.barOn && o.bar === '加入·US$60.00起選方案', o.bar);
    ok('只有門檻費：白色主按鈕是頁首的「加入」與方案卡的「註冊後選擇」', same(o.primaries, ['加入', '註冊後選擇']), o.primaries);
    await t.clean('只有門檻費');
    await t.fitsOk('只有門檻費');
    if (phone) await t.tapOk('只有門檻費', ['#sub', '.plan .btn', '#custom-card [data-ask]']);
    await t.pageShot('creator-life-only');

    // 什麼方案都不賣、只有客製影片：卡拉再關掉門檻費
    await sales({ gate: false });
    await firstPaint(KPATH, '(沒有)', '只有客製影片（卡拉關掉訂閱制與門檻費）');
    o = await t.offer();
    const words = await t.run(`return document.querySelector('#plans').textContent;`);
    ok('只有客製影片：沒有方案卡；段落標題「客製影片」，不寫「高的方案包含…」，也不寫「還沒有開方案」', o.cards.length === 0 && o.title === '客製影片' && o.note === '' && !words.includes('高的方案') && !words.includes('還沒有開方案'), { o, words });
    ok('只有客製影片：沒有頁首的訂閱、沒有訂閱列', !o.sub && !o.barOn, o);
    ok('只有客製影片：「提出需求」是這一頁唯一的白色主按鈕；卡片不再寫一次「客製影片」', same(o.primaries, ['提出需求']) && o.custom.ask.primary && o.custom.name === '' && !(await t.ccLayout()).afterPlans, o);
    await t.clean('只有客製影片');
    await t.fitsOk('只有客製影片');
    if (phone) await t.tapOk('只有客製影片', ['#custom-card [data-ask]']);
    await t.pageShot('creator-custom-only');

    // 整位創作者什麼都不賣：連客製影片也關掉
    await sales({ custom: false });
    await firstPaint(KPATH, '(沒有)', '什麼都不賣（卡拉連客製影片也關掉）');
    o = await t.offer();
    ok('什麼都不賣：沒有方案卡、沒有客製影片卡；標題「方案」，寫「這位創作者現在沒有在賣的方案。」；沒有白色主按鈕、沒有訂閱列', o.cards.length === 0 && !o.custom && o.title === '方案' && o.note === '' && same(o.empty, ['這位創作者現在沒有在賣的方案。']) && o.primaries.length === 0 && !o.barOn, o);
    await t.clean('什麼都不賣');
    await t.fitsOk('什麼都不賣');
    await t.pageShot('creator-nothing-sold');
    await sales({ custom: true });

    /* ---------- 沒登入按「提出需求」：註冊 → 自己接著打開送出需求的視窗 ---------- */
    console.log(`\n${where}：訪客按「提出需求」→ 註冊 → 接著打開送出需求的視窗`);
    await t.goto(KPATH);
    await t.loaded();
    await t.run('window.__vt.length = 0; return true;');
    await t.press('#custom-card [data-ask]', 900);
    ok(`訪客按「提出需求」：註冊視窗打開，說明寫「${T.register}」`, await t.until(`document.querySelector('#auth-modal')?.dataset.mode === 'register'`) && (await t.text('#auth-modal .sheet__lead')) === T.register, await t.text('#auth-modal .sheet__lead'));
    ok('註冊視窗從「提出需求」那一顆長出來', (await t.opens()).pop() === 'ask', await t.run('return window.__vt;'));
    await t.clean('註冊視窗（提出需求）');
    await t.fitsOk('註冊視窗（提出需求）');
    await t.shot('custom-ask-register');
    await t.fill('#auth-form [name=nick]', F.nick);
    await t.fill('#auth-form [name=email]', F.email);
    await t.fill('#auth-form [name=pw]', DEMO.password);
    await t.run('window.__vt.length = 0; return true;');
    await t.press('#auth-form button[type=submit]', 100);
    ok('註冊好了：註冊視窗收起來，送出需求的視窗自己打開（登入後接著做），游標在「想要什麼」', await t.until(`document.querySelector('#ask-modal #ask-text') && !document.querySelector('#auth-modal')`, 12000) && await t.until(`document.activeElement?.id === 'ask-text'`), [await t.run(`return [!!document.querySelector('#auth-modal'), !!document.querySelector('#ask-modal'), document.activeElement?.id];`), await t.toastNow()]);
    ok('送出需求的視窗也是從「提出需求」那一顆長出來', (await t.opens()).pop() === 'ask', await t.run('return window.__vt;'));
    const fan = person(BASE);
    must(await fan('POST', '/api/auth/login', { email: F.email, password: DEMO.password }), `${F.nick}登入`);
    const mineReq = async () => must(await fan('GET', '/api/fan/custom'), '讀我的需求').items;
    const askApi = async (body) => must(await fan('POST', '/api/fan/custom', { creator: KID, body }), '送出需求').request.id;

    /* ---------- 送出需求的視窗 ---------- */
    console.log(`\n${where}：送出需求的視窗`);
    await b.sleep(400);
    let a = await t.ask();
    ok('視窗：標題「提出需求」，說明「給 卡拉的旅行日記 的客製影片 · US$15.00 起。…」，「還能寫 1,000 字」，預算寫「選填 · US$」', a.title === '提出需求' && a.lead === `給 ${DEMO.creator.name} 的客製影片 · US$15.00 起。創作者報價之後，再決定要不要付款。` && a.left === '還能寫 1,000 字' && a.budgetLabel === '預算選填 · US$' && !a.low, a);
    ok('還沒寫的時候「送出」停用（白底深色字、整顆變淡，看得出是哪一顆）；視窗裡只有一顆白色主按鈕「送出」', a.go.disabled && a.go.primary && same(a.primaries, ['送出']) && await t.goDim(), [a, await t.run(`const s = getComputedStyle(document.querySelector('#ask-go')); return [s.backgroundColor, s.color, s.opacity];`)]);
    await t.fill('#ask-text', 'あ'.repeat(1001));
    a = await t.ask();
    ok('寫超過 1,000 字：寫「超過 1 字」（紅色），「送出」停用', a.left === '超過 1 字' && a.over && a.go.disabled, a);
    await t.fill('#ask-text', TEXT);
    a = await t.ask();
    ok(`寫好需求：「還能寫 ${num(1000 - LEN)} 字」，「送出」可以按`, a.left === `還能寫 ${num(1000 - LEN)} 字` && !a.over && !a.go.disabled, a);
    await t.fill('#ask-budget', '9');
    await b.sleep(700);
    a = await t.ask();
    ok('預算填 9（低於起價 US$15.00）：欄位下面展開「低於起價 US$15.00，創作者可能婉拒」', a.low && a.lowSeen && a.lowText === '低於起價 US$15.00，創作者可能婉拒' && a.lowH > 8, a);
    await t.clean('送出需求（預算低於起價）');
    await t.fitsOk('送出需求（預算低於起價）');
    if (phone) await t.tapOk('送出需求', ['#ask-text', '#ask-budget', '#ask-go']);
    await t.shot('custom-ask-low');
    await t.fill('#ask-budget', '20.5');
    await b.sleep(700);
    a = await t.ask();
    ok('預算改成 20.5（不低於起價）：提示收起來', !a.low && !a.lowSeen && a.lowH === 0, a);
    await t.shot('custom-ask-sheet');
    await t.spy();
    await t.press('#ask-go', 900);
    ok('按「送出」：換成完成的畫面「已送出」', await t.until(`document.querySelector('#ask-title')?.textContent === '已送出'`), await t.ask());
    const post = (await t.sent()).find((x) => x[0] === 'POST' && x[1].endsWith('/api/fan/custom'));
    const pb = post ? JSON.parse(post[2]) : null;
    ok('送給後台的是 { creator: 卡拉, body: 需求, budget: 2050 }：預算是分的整數（數字，不是文字）', !!pb && same(Object.keys(pb).sort(), ['body', 'budget', 'creator']) && pb.creator === KID && pb.body === TEXT && pb.budget === 2050 && typeof pb.budget === 'number', pb);
    await b.sleep(300);
    a = await t.ask();
    ok('完成的畫面：白色「到『我的』看回覆」（wallet.html#custom）、文字按鈕「關閉」（字在視窗正中間）；只有一顆白色主按鈕，焦點在它上面', !!a.mine && a.mine.text === '到『我的』看回覆' && a.mine.href === 'wallet.html#custom' && a.mine.primary && !!a.close && a.close.text === '關閉' && a.close.textBtn && a.close.off <= 2 && same(a.primaries, ['到『我的』看回覆']) && a.focus === 'ask-mine', a);
    await t.clean('送出需求（已送出）');
    await t.fitsOk('送出需求（已送出）');
    if (phone) await t.tapOk('送出需求（已送出）', ['#ask-mine', '#ask-close']);
    await t.shot('custom-ask-done');
    let reqs = await mineReq();
    ok('後台：一個等回覆的需求，需求照原文、預算 2050', reqs.length === 1 && reqs[0].status === 'pending' && reqs[0].budget === 2050 && reqs[0].body === TEXT, reqs);
    const r1 = reqs[0].id;
    await t.run('window.__vt.length = 0; return true;');
    await t.press('#ask-close', 900);
    ok('按「關閉」：視窗縮回去（縮回的過渡），卡片還是「提出需求」（進行中 1 個，上限 3 個）', await t.until(`!document.querySelector('#ask-modal')`) && (await t.run('return window.__vt.some((v) => v.close);')) && (await t.offer()).custom.ask.text === '提出需求', [await t.run('return window.__vt;'), (await t.offer()).custom]);

    /* ---------- 進行中的需求滿了 ---------- */
    console.log(`\n${where}：進行中的需求滿了`);
    const r2 = await askApi('想看漁港清晨的空拍。');
    await t.goto(KPATH);
    await t.loaded();
    await t.press('#custom-card [data-ask]', 900);
    await t.until(`document.querySelector('#ask-modal #ask-text')`);
    const r3 = await askApi('可以拍一支下雪的山屋嗎？');   // 視窗開著的時候，在別的地方又送了一個：已經滿了
    await t.fill('#ask-text', '想看夜裡的山路。');
    await t.press('#ask-go', 900);
    ok(`視窗開著的時候滿了：照後台的字寫「${T.full(3, 3)}」，「送出」停用（白底深色字、整顆變淡）`, await t.until(`document.querySelector('#ask-error:not([hidden])')?.textContent === ${JSON.stringify(T.full(3, 3))}`) && (await t.ask()).go.disabled && await t.goDim(), [await t.ask(), await t.run(`const s = getComputedStyle(document.querySelector('#ask-go')); return [s.backgroundColor, s.color, s.opacity];`)]);
    await t.clean('送出需求（滿了）');
    await t.fitsOk('送出需求（滿了）');
    await t.shot('custom-ask-full-error');
    await b.key('Escape');
    ok('按 Esc：視窗收起來，卡片換成停用的「進行中的需求已滿 3 個」，下面一行「進行中的需求在『我的』看得到。」', await t.until(`!document.querySelector('#ask-modal')`) && await t.until(`document.querySelector('#custom-card [data-ask]')?.disabled`), (await t.offer()).custom);
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('重新整理也一樣（後台給的 me.custom 是 3）：停用、安靜的「進行中的需求已滿 3 個」與那一行；這一頁沒有白色主按鈕', o.custom.ask.text === '進行中的需求已滿 3 個' && o.custom.ask.disabled && !o.custom.ask.primary && o.custom.full === '進行中的需求在『我的』看得到。' && o.primaries.length === 0, o);
    await t.clean('客製影片卡（滿了）');
    await t.fitsOk('客製影片卡（滿了）');
    if (phone) await t.tapOk('客製影片卡（滿了）', ['#custom-card [data-ask]']);
    await t.pageShot('creator-custom-full');
    await sales({ sub: true, gate: true });

    /* ---------- 付款視窗：買法的字、時間、到期不會自動扣款 ---------- */
    console.log(`\n${where}：付款視窗的買法（新會員、小明、小華）`);
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok(`${F.nick}（還沒有方案）：三張都是「選擇X」，白色主按鈕給最低的銅牌`, same(o.cards.map((c) => [c.btn, c.primary]), [['選擇銅牌', true], ['選擇銀牌', false], ['選擇黃金', false]]), o.cards);
    await t.press(`[data-plan="${P.silver}"] [data-buy]`, 900);
    await t.until(`document.querySelector('#pay-modal #pay-title')`);
    let s = await t.sheet();
    ok('還沒有方案：三種買法寫長的字「訂閱 30 天」「訂閱 365 天」「門檻費」；30 天寫「確認收款之後起算 30 天」與「到期不會自動扣款」', same(s.terms, ['訂閱 30 天', '訂閱 365 天', '門檻費']) && s.on === 'month' && s.rows['時間'] === '確認收款之後起算 30 天' && s.note.includes('到期不會自動扣款'), s);
    if (phone) await t.segOk('三種買法');
    await t.clean('付款視窗（三種買法）');
    await t.fitsOk('付款視窗（三種買法）');
    if (phone) await t.tapOk('付款視窗（三種買法）', ['#pay-modal .buy__seg .seg__item', '#pay-modal .pay__method', '#pay-go']);
    await t.shot('pay-plan-new');
    await t.press('#pay-modal .buy__seg .seg__item[data-value="year"]', 800);
    s = await t.sheet();
    ok('365 天也寫「到期不會自動扣款」', s.on === 'year' && s.rows['時間'] === '確認收款之後起算 365 天' && s.note.includes('到期不會自動扣款'), s);
    await t.press('#pay-modal .buy__seg .seg__item[data-value="life"]', 800);
    s = await t.sheet();
    ok('門檻費：「時間」那一列寫「付一次，永久能看」，不寫「到期不會自動扣款」', s.on === 'life' && s.rows['金額'] === 'US$120.00' && s.rows['時間'] === '付一次，永久能看' && s.note === '付款之後由業主確認收款，確認之後才生效。', s);
    await t.clean('付款視窗（門檻費）');
    await t.shot('pay-plan-life');
    await b.key('Escape');
    await t.until(`!document.querySelector('#pay-modal')`);

    // 小明：銅牌 30 天（手上是訂閱）
    await t.logout();
    ok('小明登入', (await t.login(DEMO.viewer.email)) === 200);
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('小明（銅牌 30 天）：頁首是安靜的「銅牌 · 到 日期」；銀牌「升級到銀牌」是白色主按鈕', !!o.sub && /^銅牌 · 到 \d{4}\.\d\d\.\d\d$/.test(o.sub.text) && !o.sub.primary && o.cards[1].btn === '升級到銀牌' && o.cards[1].primary, o);
    await t.press(`[data-plan="${P.silver}"] [data-buy]`, 900);
    await t.until(`document.querySelector('#pay-modal #pay-title')`);
    s = await t.sheet();
    ok('手上是訂閱的升級：買法「升級補差價」「門檻費」；升級的時間「到 日期（不變）」，寫「到期不會自動扣款」', same(s.terms, ['升級補差價', '門檻費']) && s.on === 'upgrade' && /^到 \d{4}\.\d\d\.\d\d（不變）$/.test(s.rows['時間']) && s.note.includes('到期不會自動扣款'), s);
    if (phone) await t.segOk('兩種買法');
    await t.clean('付款視窗（手上是訂閱的升級）');
    await t.shot('pay-upgrade-sub');
    await t.press('#pay-modal .buy__seg .seg__item[data-value="life"]', 800);
    s = await t.sheet();
    ok('換成門檻費：「付一次，永久能看」，沒有「到期不會自動扣款」', s.rows['時間'] === '付一次，永久能看' && !s.note.includes('扣款'), s);
    await b.key('Escape');
    await t.until(`!document.querySelector('#pay-modal')`);
    // 卡拉關掉訂閱制：銀牌只賣門檻費，手上是訂閱的升級沒有賣 → 「選擇銀牌」
    await sales({ sub: false });
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('只有門檻費時的小明：銅牌「使用中」（主價格「門檻費 US$60.00」）；銀牌沒有升級可以買，寫「選擇銀牌」（白色主按鈕），黃金「選擇黃金」', o.cards[0].mine && o.cards[0].btn === '使用中' && !o.cards[0].buy && o.cards[0].price === '門檻費 US$60.00' && o.cards[1].btn === '選擇銀牌' && o.cards[1].primary && o.cards[2].btn === '選擇黃金' && !o.cards[2].primary, o.cards);
    await t.clean('只有門檻費（小明）');
    await t.fitsOk('只有門檻費（小明）');
    await t.pageShot('creator-life-only-member');
    await t.press(`[data-plan="${P.silver}"] [data-buy]`, 900);
    await t.until(`document.querySelector('#pay-modal #pay-title')`);
    s = await t.sheet();
    ok('只賣門檻費：沒有切換鈕，金額 US$120.00，時間「付一次，永久能看」，沒有「到期不會自動扣款」', s.terms.length === 0 && s.rows['金額'] === 'US$120.00' && s.rows['時間'] === '付一次，永久能看' && !s.note.includes('扣款'), s);
    await t.clean('付款視窗（只賣門檻費）');
    await t.shot('pay-life-only');
    await b.key('Escape');
    await t.until(`!document.querySelector('#pay-modal')`);
    // 再關掉門檻費（只剩客製影片）：小明持有、現在不賣的銅牌照樣畫
    await sales({ gate: false });
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('方案都不賣時的小明：只畫他持有的銅牌：「使用中」、主價格「現在沒有在賣」、沒有購買按鈕；段落標題「方案」', o.cards.length === 1 && o.cards[0].name === '銅牌' && o.cards[0].mine && o.cards[0].btn === '使用中' && o.cards[0].price === '現在沒有在賣' && same(o.cards[0].more, []) && !o.cards[0].buy && o.title === '方案', o);
    ok('客製影片卡在銅牌下面；「提出需求」是唯一的白色主按鈕（沒有方案在賣）；頁首「銅牌 · 到 日期」，沒有訂閱列', !!o.custom && o.custom.ask.primary && same(o.primaries, ['提出需求']) && !!o.sub && /^銅牌 · 到/.test(o.sub.text) && !o.barOn && (await t.ccLayout()).afterPlans, o);
    await t.clean('持有、現在不賣');
    await t.fitsOk('持有、現在不賣');
    await t.pageShot('creator-held-not-sold');
    await sales({ sub: true, gate: true });

    // 小華：銅牌門檻費（手上是門檻費）
    await t.logout();
    ok('小華登入', (await t.login('hua@demo.test')) === 200);
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('小華（銅牌門檻費）：頁首「銅牌 · 永久」；銅牌「使用中」「永久（門檻費）」；銀牌「升級到銀牌」（白色主按鈕）、黃金「升級到黃金」', !!o.sub && o.sub.text === '銅牌 · 永久' && o.cards[0].mine && o.cards[0].until === '永久（門檻費）' && o.cards[1].btn === '升級到銀牌' && o.cards[1].primary && o.cards[2].btn === '升級到黃金', o);
    await t.clean('小華的創作者頁');
    await t.pageShot('creator-life-holder');
    await t.press(`[data-plan="${P.silver}"] [data-buy]`, 900);
    await t.until(`document.querySelector('#pay-modal #pay-title')`);
    s = await t.sheet();
    ok('手上是門檻費：四種買法只寫短字「升級」「30 天」「365 天」「門檻費」', same(s.terms, ['升級', '30 天', '365 天', '門檻費']) && s.on === 'upgrade', s);
    ok('門檻費的升級：補 US$60.00，時間「永久（不變）」，說明「…只補兩個門檻費的差價。」，沒有「到期不會自動扣款」', s.rows['金額'] === 'US$60.00' && s.rows['時間'] === '永久（不變）' && s.why === '確認收款之後馬上換成銀牌；只補兩個門檻費的差價。' && !s.note.includes('扣款'), s);
    if (phone) await t.segOk('四種買法');
    await t.clean('付款視窗（四種買法）');
    await t.fitsOk('付款視窗（四種買法）');
    if (phone) await t.tapOk('付款視窗（四種買法）', ['#pay-modal .buy__seg .seg__item', '#pay-modal .pay__method', '#pay-go']);
    await t.shot('pay-upgrade-life');
    await t.press('#pay-modal .buy__seg .seg__item[data-value="month"]', 800);
    s = await t.sheet();
    ok('換成 30 天：寫「到期不會自動扣款」，時間沒有 9999 年', s.on === 'month' && s.note.includes('到期不會自動扣款') && !String(s.rows['時間']).includes('9999'), s);
    await b.key('Escape');
    await t.until(`!document.querySelector('#pay-modal')`);
    // 卡拉關掉門檻費：小華的升級要用門檻費補差價，現在沒有賣 → 「選擇銀牌」
    await sales({ gate: false });
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('只有訂閱時的小華：升級沒有賣（要門檻費補差價），銀牌寫「選擇銀牌」（白色主按鈕）', o.cards[0].mine && o.cards[1].btn === '選擇銀牌' && o.cards[1].primary, o.cards);
    await sales({ gate: true, single: false });
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('單片解鎖關著：方案卡不寫「單片解鎖打 N 折」', o.cards.length === 3 && !JSON.stringify(o.cards).includes('單片解鎖'), o.cards);
    await sales({ single: true });

    /* ---------- 付款視窗：客製影片 ---------- */
    console.log(`\n${where}：付款視窗的客製影片（${F.nick}）`);
    await t.logout();
    ok(`${F.nick}登入`, (await t.login(F.email)) === 200);
    await quote(r1, 2500, 7);
    await t.goto(KPATH);
    await t.loaded();
    await t.run('window.__vt.length = 0; return true;');
    await t.payCustom(r1);
    ok('打開客製影片的付款視窗：從客製影片卡長出來', await t.until(`document.querySelector('#pay-modal #pay-title')`) && (await t.opens()).pop() === '#custom-card', await t.run('return window.__vt;'));
    await b.sleep(500);
    s = await t.sheet();
    ok('標題「客製影片」，副標「給 卡拉的旅行日記 的客製影片」；金額「US$25.00（報價）」，交付「付款確認後 7 天內交付」', s.title === '客製影片' && s.lead === `給 ${DEMO.creator.name} 的客製影片` && s.rows['金額'] === 'US$25.00（報價）' && s.rows['交付'] === '付款確認後 7 天內交付', s);
    ok('需求：前 30 字加「…」，當純文字放（標籤照字面寫，不會變成網頁的東西）', s.rows['需求'] === head30(TEXT) && s.askKids === 0 && !(await t.run('return !!window.__xss;')), s.rows);
    ok(`說明「${T.customNote}」，沒有「到期不會自動扣款」；沒有切換鈕；視窗裡只有一顆白色主按鈕「前往付款」`, s.note === T.customNote && s.terms.length === 0 && same(await t.primariesIn('#pay-modal'), ['前往付款']), s);
    await t.clean('付款視窗（客製影片）');
    await t.fitsOk('付款視窗（客製影片）');
    if (phone) await t.tapOk('付款視窗（客製影片）', ['#pay-modal .pay__method', '#pay-go']);
    await t.shot('pay-custom');
    // 視窗開著的時候，創作者改了報價
    await quote(r1, 3000, 5);
    await t.spy();
    // 開單被退回、正在重讀請求的那一下（讀我的需求先壓著）：「前往付款」暫時不能按，白底、字照樣是深色的
    // （創作者頁載入 club.css，不能按的按鈕的字是淺色；白底配淺色字會看不出這一顆是什麼）
    await t.run('window.__holdCustom = true; window.__goCustom = false; window.__heldCustom = 0; return true;');
    await t.press('#pay-go', 100);
    const heldGo = await t.until('window.__heldCustom > 0');
    await b.sleep(300);   // 字的顏色有 0.15 秒的過渡：等它跑完再看
    const goLook = await t.run(`const g = document.querySelector('#pay-go'); if (!g) return null; const s = getComputedStyle(g); return [g.disabled, s.backgroundColor, s.color];`);
    await t.run('window.__goCustom = true; window.__holdCustom = false; return true;');
    ok('開單被退回、正在重讀請求：「前往付款」暫時不能按，白底、字照樣是深色的（看得出是哪一顆）', heldGo && !!goLook && goLook[0] === true && goLook[1] === 'rgb(255, 255, 255)' && goLook[2] === 'rgb(0, 0, 0)', [heldGo, goLook]);
    await t.until(`document.querySelector('#pay-error:not([hidden])')`);
    s = await t.sheet();
    let net = await t.sent();
    const iPost = net.findIndex((x) => x[0] === 'POST' && x[1].endsWith('/api/fan/orders'));
    const iRead = net.findIndex((x, i) => i > iPost && x[0] === 'GET' && x[1].includes('/api/fan/custom'));
    ok(`創作者改了報價：開單送的是舊的 US$25.00（後台不收），重讀請求，換上「US$30.00（報價）」「付款確認後 5 天內交付」，寫「${T.requote}」`, iPost >= 0 && JSON.parse(net[iPost][2]).expect === 2500 && iRead > iPost && s.err === T.requote && s.rows['金額'] === 'US$30.00（報價）' && s.rows['交付'] === '付款確認後 5 天內交付' && s.go, { s, net });
    await t.clean('付款視窗（改了報價）');
    await t.shot('pay-custom-requote');
    await t.spy();
    await t.press('#pay-go', 900);
    ok('再按「前往付款」：開單了，換成付款這一步，副標是訂單的標題「給 卡拉的旅行日記 的客製影片」', await t.until(`document.querySelector('#pay-claim')`) && (await t.text('#pay-modal .sheet__lead')) === `給 ${DEMO.creator.name} 的客製影片`, await t.text('#pay-modal'));
    net = await t.sent();
    const op = net.find((x) => x[0] === 'POST' && x[1].endsWith('/api/fan/orders'));
    const ob = op ? JSON.parse(op[2]) : null;
    ok('開單送的是 { kind: "custom", request: 請求代號 }（加上付款方式、這一筆的編號、畫面上的金額 3000），沒有方案、影片、創作者', !!ob && same(Object.keys(ob).sort(), ['expect', 'idem', 'kind', 'method', 'request']) && ob.kind === 'custom' && ob.request === r1 && ob.expect === 3000 && ob.method === 'usdt-trc20', ob);
    ok('onChange 收到這一張（待付款）', same(await t.run('return window.__changed;'), ['open']), await t.run('return window.__changed;'));
    await t.clean('付款視窗（客製影片，付款這一步）');
    await t.fitsOk('付款視窗（客製影片，付款這一步）');
    if (phone) await t.tapOk('付款視窗（客製影片，付款這一步）', ['#pay-claim', '#pay-swap', '#pay-cancel']);
    await t.shot('pay-custom-pay');
    // 換付款方式：取消這一張，從訂單的 request 回推、重讀請求，回到第一步
    await t.spy();
    await t.press('#pay-swap', 300);
    ok('按「換付款方式」一下：寫「再按一次：這張訂單會取消，回到上一步重選」', await t.until(`document.querySelector('#pay-swap')?.textContent === '再按一次：這張訂單會取消，回到上一步重選'`), await t.text('#pay-swap'));
    await t.press('#pay-swap', 900);
    ok('再按一次：回到第一步', await t.until(`document.querySelector('#pay-go') && !document.querySelector('#pay-claim')`), await t.sheet());
    net = await t.sent();
    const iCancel = net.findIndex((x) => x[0] === 'POST' && /\/api\/fan\/orders\/[^/]+\/cancel$/.test(x[1]));
    const iRe = net.findIndex((x, i) => i > iCancel && x[0] === 'GET' && x[1].includes('/api/fan/custom'));
    ok('換付款方式：先取消這一張，再重讀請求；金額還是「US$30.00（報價）」', iCancel >= 0 && iRe > iCancel && (await t.sheet()).rows['金額'] === 'US$30.00（報價）', net);
    // 付款 → 我已付款 → 等業主確認
    await t.press('#pay-go', 900);
    await t.until(`document.querySelector('#pay-claim')`);
    await t.press('#pay-claim', 900);
    ok('按「我已付款」：「等業主確認收款」，說明寫「進度在『我的』看得到」；內容寫訂單的標題', await t.until(`document.querySelector('#pay-title')?.textContent === '等業主確認收款'`) && (await t.text('#pay-modal .sheet__lead')).includes('進度在『我的』看得到') && (await t.sheet()).rows['內容'] === `給 ${DEMO.creator.name} 的客製影片`, await t.sheet());
    await t.clean('付款視窗（客製影片，等確認）');
    await t.fitsOk('付款視窗（客製影片，等確認）');
    await t.shot('pay-custom-wait');
    await t.press('#pay-modal .pay__go', 900);
    await t.until(`!document.querySelector('#pay-modal')`);

    // 換付款方式的那一刻（已經取消、還在重讀請求）創作者婉拒了：關掉視窗，說明原因
    await quote(r2, 2000, 3);
    await t.payCustom(r2);
    await t.until(`document.querySelector('#pay-go')`);
    await b.sleep(400);
    await t.press('#pay-go', 900);
    await t.until(`document.querySelector('#pay-claim')`);
    await t.run('window.__holdCustom = true; window.__goCustom = false; window.__heldCustom = 0; return true;');
    await t.press('#pay-swap', 300);
    await t.press('#pay-swap', 100);
    const heldNow = await t.until('window.__heldCustom > 0');
    await decline(r2);
    await t.run('window.__goCustom = true; window.__holdCustom = false; return true;');
    ok(`換付款方式時請求被婉拒了（取消之後、重讀請求之前）：視窗關掉，提示「已取消這張訂單。${T.declined}」`, heldNow && await t.until(`!document.querySelector('#pay-modal')`) && await t.toastIs(`已取消這張訂單。${T.declined}`), [heldNow, await t.toastNow()]);
    ok('onChange 收到取消的那一張', (await t.run('return window.__changed;')).includes('cancelled'), await t.run('return window.__changed;'));
    await t.shot('pay-custom-swap-declined', true);
    await b.sleep(800);

    // 第一步開著的時候創作者婉拒了：按「前往付款」，後台不開單，重讀請求，關掉視窗說明原因
    await quote(r3, 1800, 2);
    await t.payCustom(r3);
    await t.until(`document.querySelector('#pay-go')`);
    await b.sleep(400);
    await decline(r3);
    await t.press('#pay-go', 900);
    ok(`第一步開著時被婉拒，按「前往付款」：視窗關掉，提示「${T.declined}」`, await t.until(`!document.querySelector('#pay-modal')`) && await t.toastIs(T.declined) && (await t.run('return window.__changed;')).includes(null), [await t.toastNow(), await t.run('return window.__changed;')]);
    await b.sleep(800);

    // 還沒報價的需求：付款視窗不打開，說明原因
    const r4 = await askApi('想看夜裡的城市。');
    await t.payCustom(r4);
    ok(`還沒報價的需求：付款視窗不打開，提示「${T.pending}」`, await t.toastIs(T.pending) && !(await t.run(`return !!document.querySelector('#pay-modal');`)), await t.toastNow());
    reqs = await mineReq();
    const st = Object.fromEntries(reqs.map((r) => [r.id, r.status]));
    ok('後台：r1 已報價（有一張等確認的訂單）、r2 與 r3 婉拒、r4 等回覆', st[r1] === 'quoted' && reqs.find((r) => r.id === r1).order?.status === 'claimed' && st[r2] === 'declined' && st[r3] === 'declined' && st[r4] === 'pending', reqs.map((r) => [r.id, r.status, r.order]));
    await b.sleep(800);

    /* ---------- 創作者本人、預覽 ---------- */
    console.log(`\n${where}：創作者本人、預覽`);
    await t.logout();
    ok('卡拉登入', (await t.login(DEMO.creator.email)) === 200);
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok('卡拉看自己的頁面：客製影片卡不放按鈕，寫「觀眾從這裡提出需求」', !!o.custom && !o.custom.ask && o.custom.self === '觀眾從這裡提出需求', o.custom);
    await t.clean('創作者本人');
    await t.fitsOk('創作者本人');
    await t.pageShot('creator-custom-self');
    await t.goto(KPATH + '&preview=1');
    await t.until(`document.querySelector('#pv-bar')`, 10000);
    await t.loaded();
    o = await t.offer();
    ok('預覽：照觀眾的樣子畫，客製影片卡有「提出需求」', !!o.custom && !!o.custom.ask && o.custom.ask.text === '提出需求', o.custom);
    await t.press('#custom-card [data-ask]', 600);
    ok(`預覽裡按「提出需求」：提示「${T.preview}」，不打開任何視窗`, await t.toastIs(T.preview) && !(await t.run(`return !!document.querySelector('#ask-modal, #auth-modal, #pay-modal');`)), await t.toastNow());
    await t.run(`document.querySelector('#plans')?.scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
    await t.shot('creator-preview-ask', true);

    ok(`${where}這一輪沒有程式錯誤`, b.errors.length === 0, b.errors);
    b.close(); b = null;
  }

  /* ==================== 電腦 1440×900 ==================== */
  await round(1440, 900, { nick: '小安', email: 'an1440@demo.test' });
  /* ==================== 手機 390×844 ==================== */
  await round(390, 844, { nick: '小芸', email: 'yun390@demo.test' });

  /* ==================== 自訂的版面 ==================== */
  // 方案區塊裡也是同一個函式畫（客製影片卡在方案那一排下面）；創作者拿掉方案區塊（noPlans）之後，觀眾看不到方案卡與客製影片卡
  console.log('\n自訂的版面：方案區塊裡的客製影片卡；拿掉方案區塊');
  const publish = async (page) => { const ed = must(await kara('GET', '/api/creator/page'), '讀版面'); const d = must(await kara('PUT', '/api/creator/page/draft', { page, seq: ed.seq }), '存草稿'); must(await kara('POST', '/api/creator/page/publish', { seq: d.seq }), '發佈版面'); };
  const noPlans = () => { const p = defaultPage(); p.rows = p.rows.filter((r) => !r.cells.flat().some((x) => x.type === 'plans')); p.noPlans = true; return p; };
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const tag = String(width), where = width < 900 ? '手機' : '電腦';
    b = await open({ url: BASE + '/', width, height, dpr: shotsDir ? 2 : 1, wait: 1200, init: INIT });
    const t = tools(b, tag);
    await publish(defaultPage());
    await t.goto(KPATH);
    await t.loaded();
    let o = await t.offer();
    const cc = await t.ccLayout();
    ok(`${where}：自訂的版面（有方案區塊）：方案卡下面有客製影片卡（整排寬），頁首有「訂閱」`, (await t.run(`return !!document.querySelector('.cpage #plans .plans + #custom-card');`)) && !!cc && cc.below && cc.fullWidth && o.cards.length === 3 && !!o.custom && !!o.sub && o.sub.text === '訂閱', { cc, o });
    await t.clean(`${where}：自訂的版面`);
    await t.fitsOk(`${where}：自訂的版面`);
    await t.pageShot('creator-page-custom');
    await publish(noPlans());
    await t.goto(KPATH);
    await t.loaded();
    o = await t.offer();
    ok(`${where}：自訂的版面拿掉方案區塊：觀眾看不到方案卡與客製影片卡，頁首沒有「訂閱」`, (await t.run(`return !!document.querySelector('.cpage');`)) && o.cards.length === 0 && !o.custom && !o.sub && !o.barOn, o);
    await t.clean(`${where}：自訂的版面（沒有方案區塊）`);
    await t.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
    await t.shot('creator-page-noplans');
    ok(`${where}：自訂的版面這一段沒有程式錯誤`, b.errors.length === 0, b.errors);
    b.close(); b = null;
  }
} catch (e) {
  fail++;
  console.log('\n檢查中斷：' + (e && e.stack ? e.stack : e));
} finally {
  if (b) b.close();
  // 用一般的結束訊號：開發伺服器收到才會把聊天室、R2 的執行環境（workerd）一起收掉；強制結束會留下沒人管的 workerd。
  // 等它自己結束，5 秒還沒結束才強制結束
  const under = workerdUnder(server.pid);
  await new Promise((r) => { if (server.exitCode !== null || server.signalCode !== null) { r(); return; } const t = setTimeout(() => { server.kill('SIGKILL'); r(); }, 5000); server.once('exit', () => { clearTimeout(t); r(); }); server.kill('SIGTERM'); });
  ok(`關掉開發伺服器之後，它開的 workerd（聊天室、R2 的執行環境，這一次 ${under.length} 個）一個都沒留下`, under.length > 0 && (await stillAlive(under)).length === 0, { under, left: await stillAlive(under) });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n收費方式的觀眾端畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n收費方式的觀眾端畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
