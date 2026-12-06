// 收費方式五種：「我的」與其他觀眾端頁面的畫面檢查（業主版-FR-026，規格第 2.1、5、7.2、10.4 節；段 3b）：
//   「我的 → 客製影片」：每一種狀態的那一列與視窗（等回覆、已報價、待付款、付款逾時、等業主確認、製作中、已交付、已下架、已婉拒、已取消、已退款）；
//     需求、說明、原因都當純文字放；「付款 US$x」「接著付款」打開付款視窗（從按下去的那一顆長出來，關掉縮回那一列）；
//     「取消需求」按兩次（第一次不送出、變紅、寫出後果，3 秒後復原）；取消之後「我的」旁邊的數字少一；
//     製作中以後後台不帶訂單（order 是 null）也照狀態寫；段落順序（要付款的訂單、我的方案、客製影片）；
//     全部訂單裡請求已退款的客製訂單寫灰色的「已退款」；「我的方案」的門檻費寫「方案名 · 門檻費 · 永久」；成為創作者那一列的一句話
//   舊訂單的標題（結尾「（30 天）」「（365 天）」「（買斷）」、沒有片名時的「單買影片」）：「我的」、管理端的訂單與待辦、創作者後台的收入三邊都是新字；
//     新的標題不會再換一次；結尾對不上買法的標題照原樣（不出錯）
//   播放頁的鎖頭說明（規格第 5 節）與「解鎖 US$x」：方案專屬＋可以單片解鎖、只能單片解鎖、持有某方案以上直接看、方案現在不賣、什麼都沒有；
//     訪客那一顆按鈕的字；創作者頁卡片的鎖頭與首頁主打區的按鈕是同一個意思；創作者列的「訂閱／加入／升級到X／選擇X／我的方案」
//   客製影片（買到的人看）：創作者列寫「客製影片 · 只有你看得到」，沒有分享；創作者本人看也沒有分享
//   直播頁創作者列的「訂閱／加入」、創作者清單的「N 個方案」（只算現在有賣的）與申請的那一句
//   每個畫面：沒有 US$0.00、Infinity、NaN、undefined、null、[object Object]、單買、買斷；整頁沒有超出畫面；手機上可以按的東西至少 44×44
//     （視窗右上角的關閉鈕 .sheet__x 是全站共用的元件、32×32，這次沒有改，不算在內）
// 用法：node tests/sales-mine-ui.mjs
//   加 --shots 資料夾：每個新的或改過的畫面存一張（檔名 頁-狀態-1440.png／-390.png），不存進 Docs/
// 先用電腦的大小（1440×900）跑一遍，再用手機的大小（390×844）跑一遍（每一輪自己取消一個已報價的需求）；最後一段是直播頁（兩種大小各一次）。
// 做法和 tests/pay-ui.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼；
// STREAM_FAKE=1：綁好的直播都當成正在播，不連 Cloudflare），用 tools/club-seed.mjs 放示範資料；
// 客製請求、訂單、交付、收費方式、影片的公開程度在檢查裡用網址建立與修改（示範資料不改）。
// 「逾時」的訂單與舊訂單的標題：開發伺服器的時鐘不能調、舊的標題現在也開不出來，所以直接改暫時資料庫裡的那幾張（模擬，和 tests/sales-admin-ui.mjs 一樣）。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲（瀏覽器是靜音的，也不按播放）。跑完把暫時的資料夾收掉；
// 開發伺服器用一般的結束訊號關掉（5 秒還沒結束才強制），確認它開的 workerd 一個都沒留下。
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';
import { openD1 } from '../backend/sqlite-d1.js';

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
const tmp = mkdtempSync(join(tmpdir(), 'oo-sales-mine-'));
// 畫面上不能出現的字（規格第 10.4 節）：壞掉的金額、算錯的數字、沒有值、把物件直接寫出來，與舊的「單買」「買斷」
const BAD = ['US$0.00', 'Infinity', 'NaN', 'undefined', 'null', '[object Object]', '單買', '買斷'];
const KN = DEMO.creator.name;
// 畫面上的字：照寫，一個字都不改
const T = {
  five: '可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制',
  pendingLine: '等創作者回覆，報價之後才能付款。',
  claimedLine: '等業主確認收款', claimedSub: '已經回報付款，不能取消。',
  armed: '再按一次：這個需求會取消，不能復原',
  armedOrder: '再按一次：需求與還沒付的訂單一起取消，不能復原',
  cancelled: '已取消這個需求',
  meta: '客製影片 · 只有你看得到',
  late: '已經超過付款時間。如果你已經付款，照樣按「我已付款」，業主確認之後一樣會生效。',
  notSold: '這個方案目前不開放購買。',
};
const QNOTE = '會在下雨天的傍晚拍，大概 10 分鐘。', DNOTE = '謝謝你的耐心，祝看得開心。', RNOTE = '創作者生病了，這次沒辦法拍。', WHY = '這週排不出時間';
// 等回覆的那一個需求：開頭剛好是一個完整的標籤，還有換行。畫面要是把它當網頁放進去，圖片載不到就會執行 onerror（window.__xss 變成 1）
const PEND = '<img src=x onerror=__xss=1>想看你在海邊等日出的整段過程，從天黑等到太陽完全出來，中間不要剪。\n可以的話，配上海浪的聲音。';
// 「我的」那一列寫的需求開頭（和 site/js/wallet.js 一樣：空白併成一格，前 30 字，超過加「…」）
const headOf = (s) => { const a = [...String(s || '').replace(/\s+/g, ' ').trim()]; return a.length > 30 ? a.slice(0, 30).join('') + '…' : a.join(''); };
const ymd = (iso) => String(iso || '').slice(0, 10).replace(/-/g, '.');

/* 每一頁載入之前先放的一段程式（搶在網頁自己的程式之前）：
   1. 記下送出去的每一筆 [方法, 網址, 內容]（window.__sent）
   2. 每一次過渡：開始時名字叫 sheet 的是哪一個元素（from：視窗從哪裡長出來）、換完之後是哪一個（to：視窗縮回哪裡）、
      是不是縮回去的那一種（close）、有沒有真的播（ran：true，或瀏覽器略過的原因，例如同一個名字有兩個時的 InvalidStateError） */
const INIT = `(() => {
  window.__sent = []; window.__vt = [];
  const f0 = window.fetch;
  window.fetch = function (u, o) { window.__sent.push([String((o && o.method) || 'GET').toUpperCase(), String((u && u.url) || u), o && typeof o.body === 'string' ? o.body : '']); return f0.call(window, u, o); };
  const who = () => { for (const el of document.querySelectorAll('[style]')) if (el.style.viewTransitionName === 'sheet') return el.dataset.req ? 'req:' + el.dataset.req : el.id ? '#' + el.id : el.tagName.toLowerCase(); return ''; };
  const svt = Document.prototype.startViewTransition;
  if (svt) Document.prototype.startViewTransition = function (arg) {
    const rec = { from: who(), to: '', close: document.documentElement.classList.contains('vt-close'), ran: null };
    window.__vt.push(rec);
    const t = svt.call(this, arg);
    t.updateCallbackDone.then(() => { rec.to = who(); }, () => {});
    t.ready.then(() => { rec.ran = true; }, (e) => { rec.ran = (e && e.name) || 'skipped'; });
    return t;
  };
})();`;

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1', STREAM_FAKE: '1' };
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

// 一台瀏覽器要用的小工具（大多和 tests/sales-viewer-ui.mjs 一樣）
function tools(b, tag) {
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  // 先把還沒收的提示拿掉（提示在畫面中間偏下，會蓋住剛好排在那裡的按鈕）
  const center = (sel) => run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點；按完等過場結束
  const press = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
  const has = (sel) => run(`return !!document.querySelector(${JSON.stringify(sel)});`);
  const toastIs = (s) => until(`[...document.querySelectorAll('.toast')].some((x) => x.textContent.includes(${JSON.stringify(s)}))`);
  const toastNow = () => run(`return [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | ');`);
  // 過渡跑完
  const settle = async () => { await until(`!document.documentElement.matches('.vt-flat, .vt-close, .vt-hero, .vt-shift')`, 3000); await b.sleep(250); };
  // 換頁：等新的那一頁（舊的那一頁做了記號）
  const goto = async (path, ready = '#app') => { await run(`window.__leaving = 1; setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(300); await until(`!window.__leaving && document.readyState !== 'loading' && document.querySelector(${JSON.stringify(ready)})`, 15000); };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 這幾樣可以按的東西有沒有小於 44×44（看得到的才算）
  const small = (sels) => run(`return [...document.querySelectorAll(${JSON.stringify(sels.join(', '))})].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && (r.width < 43.5 || r.height < 43.5); }).map((el) => el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\\s+/).join('.') + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));`);
  const tapOk = async (label, sels) => { const s = await small(sels); const n = await run(`return [...document.querySelectorAll(${JSON.stringify(sels.join(', '))})].filter((el) => el.getClientRects().length > 0).length;`); ok(`${label}：可以按的東西都至少 44×44（${n} 個）`, n > 0 && s.length === 0, s); };
  // 畫面上的字（整頁，視窗也算）有沒有壞掉的金額、算錯的數字、沒有值、舊的字
  const clean = async (label) => { const t = await run(`return document.body.innerText;`); const hit = BAD.filter((w) => t.includes(w)); ok(`${label}：畫面上沒有 ${BAD.join('、')}`, hit.length === 0, hit.map((w) => [w, t.slice(Math.max(0, t.indexOf(w) - 40), t.indexOf(w) + 40)])); };
  // 拍之前把提示拿掉（keepToast 時留著）、滑鼠移到左上角（滑鼠停著的按鈕會變淡，看起來像停用）
  const shot = async (name, keepToast = false) => { if (!shotsDir) return; if (!keepToast) await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.move(1, 1); await b.sleep(300); await b.shot(join(shotsDir, `${name}-${tag}.png`)); };
  const top = () => run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  const spy = () => run(`window.__sent.length = 0; return true;`);
  const sent = () => run(`return window.__sent.slice();`);
  const vts = () => run(`return window.__vt.slice();`);
  const vtReset = () => run(`window.__vt.length = 0; return true;`);

  /* ---------- 我的 ---------- */
  // 「我的」的資料到了、換上去的過渡也跑完了
  const mine = async () => { const a = await until(`document.querySelector('#ledger') && !document.querySelector('#app .is-skel')`, 12000); await settle(); return a; };
  // 「我的」旁邊的數字（看得到的那一個：電腦是側欄，手機是底部選單）
  const count = () => run(`const el = [...document.querySelectorAll('#side [data-nav="me"] .menu__num, #dock [data-nav="me"] .dock__num')].find((x) => x.getClientRects().length > 0); return el ? el.textContent : '';`);
  // 客製影片那一段的每一列
  const reqRows = () => run(`return [...document.querySelectorAll('#custom [data-req]')].map((r) => { const s = r.querySelector('.creq__state'), h = r.querySelector('.creq__head'); return { id: r.dataset.req, tag: r.tagName.toLowerCase(), name: r.querySelector('.hold__name')?.textContent ?? null, head: h ? h.textContent : null, headKids: h ? h.children.length : -1, state: s ? s.textContent : null, cls: s ? [...s.classList].filter((c) => c.startsWith('is-')).join(' ') : '', arrow: !!r.querySelector(':scope > svg') }; });`);
  // 需求的視窗現在的樣子（摘要照左邊的字當名字，段落照標題當名字）
  const reqSheet = () => run(`const M = document.querySelector('#creq-modal'); if (!M) return null; const q = (s) => M.querySelector(s); return {
    title: q('#creq-title')?.textContent ?? null, lead: q('.sheet__lead')?.textContent ?? null,
    rows: Object.fromEntries([...M.querySelectorAll('.creq__row')].map((r) => [r.querySelector('dt').textContent, r.querySelector('dd').textContent])),
    blocks: Object.fromEntries([...M.querySelectorAll('.creq__block')].map((x) => [x.querySelector('.creq__label').textContent, x.querySelector('.creq__text').textContent])),
    kids: [...M.querySelectorAll('.creq__text, .creq__row dd')].reduce((n, x) => n + x.children.length, 0),
    line: q('.creq__line')?.textContent ?? null, sub: q('.creq__sub')?.textContent ?? null,
    pay: q('#creq-pay')?.textContent ?? null, resume: q('#creq-resume')?.textContent ?? null, cancel: q('#creq-cancel')?.textContent ?? null,
    watch: q('#creq-watch') ? q('#creq-watch').getAttribute('href') : null,
    primaries: [...M.querySelectorAll('.btn--primary')].filter((x) => x.getClientRects().length > 0).map((x) => x.textContent.trim()),
    err: q('#creq-error:not([hidden])')?.textContent || '' };`);
  // 按一列打開它的視窗（真的滑鼠）；等內容出來、過渡跑完
  const openReq = async (id) => { await vtReset(); await press(`[data-req="${id}"]`, 300); const a = await until(`document.querySelector('#creq-modal #creq-title')`); await settle(); return a; };
  // 視窗是從哪一列長出來的、有沒有真的播（同一個名字有兩個時瀏覽器會整段略過）
  const grewFrom = async (from) => { const v = await vts(); return v.some((x) => x.from === from && !x.close && x.ran === true); };
  // 縮回去的那一次：縮回哪裡、有沒有真的播
  const shrankTo = async (to) => { const v = await vts(); return v.some((x) => x.close && x.to === to && x.ran === true); };
  const closeReq = async () => { await vtReset(); await b.key('Escape'); const a = await until(`!document.querySelector('#creq-modal')`); await settle(); return a; };

  /* ---------- 付款視窗 ---------- */
  const paySheet = () => run(`const M = document.querySelector('#pay-modal'); if (!M) return null; return {
    title: M.querySelector('#pay-title')?.textContent, lead: M.querySelector('.sheet__lead')?.textContent,
    rows: Object.fromEntries([...M.querySelectorAll('.buy__row')].map((r) => [r.querySelector('dt').textContent, r.querySelector('dd').textContent])),
    no: M.querySelector('.pay__no b')?.textContent ?? null, left: M.querySelector('#pay-left')?.textContent ?? null,
    go: !!M.querySelector('#pay-go'), claim: !!M.querySelector('#pay-claim'),
    primaries: [...M.querySelectorAll('.btn--primary')].filter((x) => x.getClientRects().length > 0).map((x) => x.textContent.trim()) };`);
  const closePay = async () => { await vtReset(); await b.key('Escape'); const a = await until(`!document.querySelector('#pay-modal')`); await settle(); return a; };

  /* ---------- 播放頁 ---------- */
  // 播放區的鎖頭說明（會員是 #plan-lock；訪客是播放區裡那一段說明）與兩顆按鈕
  const lock = () => run(`const L = document.querySelector('#plan-lock') || document.querySelector('.stage .stage__msg'); if (!L) return null; const buy = document.querySelector('#buy-video'), look = document.querySelector('#plan-gate'), gate = document.querySelector('#gate'), acts = L.querySelector('.stage__acts');
    return { title: L.querySelector('strong')?.textContent ?? null, line: L.querySelector('span')?.textContent ?? null, buy: buy ? { text: buy.textContent, primary: buy.classList.contains('btn--primary') } : null,
      look: look ? { text: look.textContent, primary: look.classList.contains('btn--primary') } : null, gate: gate ? gate.textContent : null, acts: acts ? acts.children.length : -1,
      player: !!document.querySelector('.stage__player') };`);
  // 創作者列：訂閱那一顆的字、客製影片那一行、分享
  const cbar = () => run(`return { sub: document.querySelector('#cbar-sub')?.textContent ?? null, meta: document.querySelector('#cbar-custom')?.textContent ?? null, share: !!document.querySelector('#act-share'), follow: !!document.querySelector('#cbar-follow') };`);
  // 打開一支影片的播放頁：等播放區畫好；follow：等創作者列右邊的按鈕（後台的資料到了才放）
  const watch = async (id, follow = true) => { await goto('/watch.html?v=' + encodeURIComponent(id)); await until(`document.querySelector('.stage .stage__msg, .stage .stage__player')`, 12000); if (follow) await until(`document.querySelector('#cbar-follow')`, 8000); else await b.sleep(800); await settle(); };
  // 創作者頁上那幾支影片卡片的鎖頭
  const badges = async (ids) => { await goto('/creator.html?id=' + encodeURIComponent(ids.creator)); await until(`document.querySelector('#creator') && document.querySelector('.card[data-watch]') && !document.querySelector('.is-skel, .cpage__skel')`, 12000); await settle();
    return run(`return Object.fromEntries(${JSON.stringify(ids.videos)}.map((id) => { const c = document.querySelector('.card[data-watch="' + id + '"]'); return [id, c ? (c.querySelector('.thumb__lock')?.textContent ?? '') : '(沒有這張卡)']; }));`); };
  // 首頁主打區那一顆按鈕的字
  const hero = async (id) => { await goto('/'); await until(`document.querySelector('.hero [data-watch="${id}"]')`, 12000); await settle(); return text(`.hero [data-watch="${id}"]`); };
  return { run, until, press, text, has, toastIs, toastNow, settle, goto, login, logout, fitsOk, tapOk, clean, shot, top, spy, sent, vts, vtReset, mine, count, reqRows, reqSheet, openReq, grewFrom, shrankTo, closeReq, paySheet, closePay, lock, cbar, watch, badges, hero };
}

let b = null, db = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const KID = demo.creatorId, K2 = demo.creator2Id, P = demo.plans, V = demo.videos;
  const boss = person(BASE), kara = person(BASE), ming = person(BASE), hua = person(BASE), zhen = person(BASE);
  const must = (r, what) => { if (r.status !== 200) throw new Error(`${what}沒有成功（${r.status}）：${r.text}`); return r.data; };
  must(await boss('POST', '/api/admin/login', { password: PASSWORD }), '業主登入');
  must(await kara('POST', '/api/auth/login', { email: DEMO.creator.email, password: DEMO.password }), '卡拉登入');
  must(await ming('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password }), '小明登入');
  must(await hua('POST', '/api/auth/register', { email: 'hua@demo.test', name: '小華', password: DEMO.password }), '小華註冊');
  must(await zhen('POST', '/api/auth/register', { email: 'zhen@demo.test', name: '小真', password: DEMO.password }), '小真註冊');
  db = openD1(join(tmp, 'site.sqlite'));
  let seq = 0;
  const idem = (x) => `sales-mine-${x}-${process.pid}-${++seq}`;
  const sales = async (sw) => must(await kara('PUT', '/api/creator/sales', sw), '卡拉改收費方式').sales;
  const ask = async (body, budget) => must(await zhen('POST', '/api/fan/custom', { creator: KID, body, ...(budget ? { budget } : {}) }), '小真送出需求').request.id;
  const quote = async (id, price, days, note) => must(await kara('POST', `/api/creator/custom/${id}/quote`, { price, days, ...(note ? { note } : {}) }), '報價');
  const order = async (fan, body) => must(await fan('POST', '/api/fan/orders', { method: 'usdt-trc20', idem: idem('o'), ...body }), '開單').order;
  const claim = async (fan, id) => must(await fan('POST', `/api/fan/orders/${id}/paid`, { ref: 'tx-' + id }), '按「我已付款」');
  const confirm = async (id) => must(await boss('POST', `/api/admin/club/orders/${id}/confirm`, {}), '業主確認收款');
  const payCustom = async (rid) => { const o = await order(zhen, { kind: 'custom', request: rid }); await claim(zhen, o.id); await confirm(o.id); return o.id; };
  const deliver = async (rid, video, note) => must(await kara('POST', `/api/creator/custom/${rid}/deliver`, { video, ...(note ? { note } : {}) }), '交付');
  // 模擬「付款期限過了」：把這一張的到期時間改到一分鐘前（開發伺服器的時鐘不能調）
  const expire = (id) => db.prepare('UPDATE orders SET expires_at = ? WHERE id = ?').bind(new Date(Date.now() - 60000).toISOString(), id).run();
  // 模擬改字之前開的訂單：資料庫裡的標題換成舊的寫法（舊訂單的標題資料不改，畫面顯示時才換，規格第 2.1 節）
  const setTitle = (id, title) => db.prepare('UPDATE orders SET title = ? WHERE id = ?').bind(title, id).run();
  const video = async (id, patch) => must(await boss('PATCH', '/api/admin/club/videos/' + id, { creatorId: KID, ...patch }), '改影片的公開程度');
  const feature = async (ids) => must(await boss('PUT', '/api/admin/placements', { featured: ids }), '設定首頁主打');
  const freeGold = async (on) => must(await kara('PATCH', `/api/creator/plans/${P.gold}`, { buyOff: on ? 100 : 0 }), '黃金的單片解鎖折扣');

  /* ---------- 準備：收費方式、影片、舊訂單 ---------- */
  // 進行中的需求上限改成 20（這支檢查要同一位粉絲在同一位創作者那裡有很多個進行中的需求）
  const rules = must(await boss('GET', '/api/admin/club/rules'), '讀全站規則').rules;
  rules.sales.custom.open = 20;
  must(await boss('PUT', '/api/admin/club/rules', { rules }), '進行中的需求上限改成 20');
  await sales({ custom: true, note: '想看什麼都可以寫，我看過再報價。', min: 1500 });
  await freeGold(true);   // 持有黃金以上就能直接看標了單片解鎖價錢的影片（鎖頭的 free）
  await video(V.a04, { visibility: 'plan', minPlan: P.silver, price: 299 });   // 銀牌以上，也可以單片解鎖 US$2.99
  await video(V.a05, { visibility: 'paid', price: 199 });                      // 只能單片解鎖 US$1.99
  // 小明：示範資料買的銅牌 30 天（已確認）；單片解鎖 a05（確認）；開一張黃金門檻費（不付）
  const oMonth = (must(await ming('GET', '/api/fan/orders?limit=50'), '讀小明的訂單').items || []).find((o) => o.kind === 'plan' && o.status === 'paid');
  const oVideo = await order(ming, { kind: 'video', video: V.a05 });
  await claim(ming, oVideo.id); await confirm(oVideo.id);
  const oOdd = await order(ming, { kind: 'plan', plan: P.gold, term: 'life' });
  // 小華：銅牌門檻費（確認）；銀牌 365 天、黃金 365 天（不付）
  const oLife = await order(hua, { kind: 'plan', plan: P.bronze, term: 'life' });
  await claim(hua, oLife.id); await confirm(oLife.id);
  const oYearNew = await order(hua, { kind: 'plan', plan: P.silver, term: 'year' });
  const oYearOld = await order(hua, { kind: 'plan', plan: P.gold, term: 'year' });
  ok('（準備：現在開的訂單標題已經是新字「銅牌（訂閱 30 天）」「銅牌（門檻費）」「銀牌（訂閱 365 天）」「漁港拍攝筆記」）', !!oMonth && oMonth.title === '銅牌（訂閱 30 天）' && oLife.title === '銅牌（門檻費）' && oYearNew.title === '銀牌（訂閱 365 天）' && oVideo.title === '漁港拍攝筆記', [oMonth && oMonth.title, oLife.title, oYearNew.title, oVideo.title]);
  await setTitle(oMonth.id, '銅牌（30 天）');
  await setTitle(oVideo.id, '單買影片');
  await setTitle(oLife.id, '銅牌（買斷）');
  await setTitle(oYearOld.id, '黃金（365 天）');
  await setTitle(oOdd.id, '黃金（30 天）');   // 對不上買法的結尾（門檻費的單寫 30 天）：照原樣
  const fanTitles = async (fan) => Object.fromEntries((must(await fan('GET', '/api/fan/orders?limit=50'), '讀訂單').items || []).map((o) => [o.id, o.title]));
  const adminTitles = async () => Object.fromEntries((must(await boss('GET', '/api/admin/club/orders?status=all&limit=50'), '讀訂單').items || []).map((o) => [o.id, o.title]));
  const fm = await fanTitles(ming), fh = await fanTitles(hua), at = await adminTitles();
  const NEW = { [oMonth.id]: '銅牌（訂閱 30 天）', [oVideo.id]: '單片解鎖的影片', [oLife.id]: '銅牌（門檻費）', [oYearOld.id]: '黃金（訂閱 365 天）', [oYearNew.id]: '銀牌（訂閱 365 天）', [oOdd.id]: '黃金（30 天）' };
  ok('後台（我的訂單）：舊的「（30 天）」「單買影片」「（買斷）」「（365 天）」換成「（訂閱 30 天）」「單片解鎖的影片」「（門檻費）」「（訂閱 365 天）」', fm[oMonth.id] === NEW[oMonth.id] && fm[oVideo.id] === NEW[oVideo.id] && fh[oLife.id] === NEW[oLife.id] && fh[oYearOld.id] === NEW[oYearOld.id], { fm, fh });
  ok('後台（我的訂單）：新的標題不會再換一次（「銀牌（訂閱 365 天）」）；結尾對不上買法的照原樣（門檻費的單寫「黃金（30 天）」）', fh[oYearNew.id] === NEW[oYearNew.id] && fm[oOdd.id] === NEW[oOdd.id], { fm, fh });
  ok('後台（管理端的訂單）：同樣換成新字、新的不再換、對不上的照原樣', Object.entries(NEW).every(([id, t]) => at[id] === t), Object.fromEntries(Object.keys(NEW).map((id) => [id, at[id]])));
  const raw = await db.prepare('SELECT id, title FROM orders WHERE id IN (?, ?, ?)').bind(oMonth.id, oLife.id, oVideo.id).all();
  const kept = Object.fromEntries((raw.results || []).map((r) => [r.id, r.title]));
  ok('資料庫裡的舊標題沒有被改掉（只在畫面顯示時換）', kept[oMonth.id] === '銅牌（30 天）' && kept[oLife.id] === '銅牌（買斷）' && kept[oVideo.id] === '單買影片', raw.results);
  // 小華按了舊標題那一張（黃金 365 天）的「我已付款」：業主的「待辦」會列出它（看待辦那裡也換成新字）
  await claim(hua, oYearOld.id);

  /* ---------- 準備：小真的客製影片需求，每一種狀態一個 ---------- */
  const R = {};
  R.refund = await ask('想看漁港的夜景，船回來的那一段。');
  await quote(R.refund, 2200, 5);
  R.refundOrder = await payCustom(R.refund);
  must(await boss('POST', `/api/admin/club/orders/${R.refundOrder}/refund`, { note: RNOTE }), '業主標成已退款');
  R.canc = await ask('想看清晨的菜市場。');
  must(await zhen('POST', `/api/fan/custom/${R.canc}/cancel`, {}), '小真取消');
  R.decl = await ask('想看山頂的星空縮時。');
  must(await kara('POST', `/api/creator/custom/${R.decl}/decline`, { reason: WHY }), '卡拉婉拒');
  R.gone = await ask('想看雲海散開的那一刻。');
  await quote(R.gone, 3600, 6);
  await payCustom(R.gone);
  await video(V.a02, { visibility: 'custom' });   // 可以交付的影片：客製專屬或草稿（規格第 6.5 節）
  await deliver(R.gone, V.a02);
  must(await boss('PATCH', '/api/admin/videos/' + V.a02, { status: 'unpublished' }), '業主下架交付的影片');
  R.deliv = await ask('想看一個人在漁港散步。');
  await quote(R.deliv, 3500, 6);
  await payCustom(R.deliv);
  await video(V.a01, { visibility: 'custom' });
  await deliver(R.deliv, V.a01, DNOTE);
  R.paid = await ask('想看冬天的山屋生活。');
  await quote(R.paid, 3000, 10);
  await payCustom(R.paid);
  R.claim = await ask('想看下雪的早晨。');
  await quote(R.claim, 2000, 5);
  R.claimOrder = (await order(zhen, { kind: 'custom', request: R.claim })).id;
  await claim(zhen, R.claimOrder);
  R.exp = await ask('想看海邊的夕陽。');
  await quote(R.exp, 1600, 4);
  R.expOrder = (await order(zhen, { kind: 'custom', request: R.exp })).id;
  R.open = await ask('想看老街的雨天。');
  await quote(R.open, 1800, 3);
  R.openOrder = (await order(zhen, { kind: 'custom', request: R.open })).id;
  R.quoted = await ask('想看港口的早晨，漁船出海的時候。');
  await quote(R.quoted, 2500, 7, QNOTE);
  R.pend = await ask(PEND, 2050);
  // 付款逾時的那一張最後才改成過期：開新訂單時後台會把過期的單直接改成 expired（讓出辨識尾數），
  // 改成 expired 之後請求就不再帶那一張（看起來和一般的已報價一樣）。之後這支檢查不再開任何訂單
  await expire(R.expOrder);
  const reqNow = async () => Object.fromEntries((must(await zhen('GET', '/api/fan/custom?limit=50'), '讀小真的需求').items || []).map((r) => [r.id, r]));
  let rq = await reqNow();
  ok('（準備：小真的 11 個需求，每一種狀態一個；製作中以後後台不帶訂單）',
    same([R.pend, R.quoted, R.open, R.exp, R.claim, R.paid, R.deliv, R.gone, R.decl, R.canc, R.refund].map((id) => rq[id] && rq[id].status), ['pending', 'quoted', 'quoted', 'quoted', 'quoted', 'paid', 'delivered', 'delivered', 'declined', 'cancelled', 'refunded'])
    && rq[R.open].order?.status === 'open' && rq[R.exp].order?.status === 'expired' && rq[R.claim].order?.status === 'claimed' && !rq[R.quoted].order
    && [R.paid, R.deliv, R.gone, R.refund].every((id) => rq[id].order === null) && rq[R.deliv].video?.on === true && rq[R.gone].video?.on === false,
    Object.values(rq).map((r) => [r.body.slice(0, 6), r.status, r.order, r.video]));
  // 每一種狀態：那一列寫的字、樣式、視窗裡的東西
  const money = (n) => `US$${(n / 100).toFixed(2)}`;
  const STATES = [
    ['pending', R.pend, '等回覆', 'is-pending'],
    ['quoted', R.quoted, '已報價 US$25.00 · 7 天', 'is-quoted'],
    ['open', R.open, '待付款 US$18.00', 'is-open'],
    ['expired', R.exp, '付款逾時 US$16.00', 'is-open'],
    ['claimed', R.claim, '等業主確認收款 US$20.00', 'is-claimed'],
    ['paid', R.paid, '製作中 US$30.00', 'is-paid'],
    ['delivered', R.deliv, '已交付 US$35.00', 'is-delivered'],
    ['gone', R.gone, '已交付 · 已下架', 'is-gone'],
    ['declined', R.decl, '已婉拒', 'is-declined'],
    ['cancelled', R.canc, '已取消', 'is-cancelled'],
    ['refunded', R.refund, '已退款 US$22.00', 'is-refunded'],
  ];

  /* ==========================================================
     一輪：電腦或手機
     ========================================================== */
  const mineX = [];   // 每一輪自己加的已報價需求（新的在前）
  async function round(width, height) {
    const tag = String(width), phone = width < 900, where = phone ? '手機' : '電腦';
    b = await open({ url: BASE + '/', width, height, dpr: shotsDir ? 2 : 1, wait: 1200, init: INIT });
    const t = tools(b, tag);
    await t.run('try { localStorage.clear(); sessionStorage.clear(); } catch (e) { /* 沒有 */ } return true;');
    // 這一輪自己的已報價需求（最後按兩次取消，看「我的」旁邊的數字少一）
    const rX = await ask(`第 ${tag} 輪：想看傍晚的港口，燈一盞一盞亮起來。`);
    await quote(rX, 2700, 2);
    mineX.unshift(rX);   // 前一輪的那一個已經取消了，還是一列（排在這一輪的後面）
    await sales({ custom: true, sub: true, gate: true, single: true });

    /* ---------- 小真的「我的」：客製影片那一段 ---------- */
    console.log(`\n${where}：小真的「我的」→ 客製影片`);
    ok('小真登入', (await t.login('zhen@demo.test')) === 200);
    await t.goto('/wallet.html');
    ok('「我的」的資料到了', await t.mine(), await t.text('#app'));
    const order1 = await t.run(`return [...document.querySelectorAll('#app > section')].map((s) => s.id);`);
    ok('段落順序：帳號、要付款的訂單、我的方案、客製影片（緊接在我的方案後面），全部訂單在後面', order1[0] === 'wallet' && order1.indexOf('open') === 1 && order1.indexOf('holds') === 2 && order1.indexOf('custom') === 3 && order1.indexOf('ledger') > 3, order1);
    ok('段落標題「客製影片」', (await t.text('#custom .sec__head h2')) === '客製影片', await t.text('#custom .sec__head'));
    ok('「我的」旁邊的數字是 5（待付款 1、等確認 1、已報價還沒開單 3：付款逾時的也算）', (await t.count()) === '5', await t.count());
    const rows = await t.reqRows();
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    ok(`一個需求一列（${11 + mineX.length} 列，新的在前）：整列是一顆按鈕、右邊有箭頭、寫創作者`, rows.length === 11 + mineX.length && same(rows.slice(0, mineX.length).map((r) => r.id), mineX) && rows[mineX.length].id === R.pend && rows.every((r) => r.tag === 'button' && r.arrow && r.name === KN), rows);
    for (const [name, id, state, cls] of STATES) ok(`那一列：${name} 寫「${state}」`, byId[id] && byId[id].state === state && byId[id].cls === cls, byId[id]);
    ok('需求的開頭：空白併成一格、前 30 字加「…」，當純文字放（標籤照字面寫，不會變成網頁的東西）', byId[R.pend].head === headOf(PEND) && byId[R.pend].head.startsWith('<img src=x') && byId[R.pend].headKids === 0 && !(await t.run('return !!window.__xss;')), byId[R.pend]);
    ok('成為創作者那一列：「有自己的頁面，可以用五種方式收費：…」', (await t.text('#me-creator .hold__plan')) === '有自己的頁面，' + T.five, await t.text('#me-creator'));
    await t.clean('我的（客製影片）');
    await t.fitsOk('我的（客製影片）');
    if (phone) await t.tapOk('我的（客製影片）', ['#custom [data-req]', '#me-creator']);
    await t.run(`document.querySelector('#custom').scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
    await t.shot('mine-custom-list');

    /* ---------- 每一種狀態的視窗 ---------- */
    console.log(`\n${where}：每一種狀態的視窗`);
    const want = {
      pending: { rows: { 狀態: '等回覆', 預算: 'US$20.50' }, blocks: { 需求: PEND }, line: T.pendingLine, cancel: '取消需求', primaries: [] },
      quoted: { rows: { 狀態: '已報價 US$25.00 · 7 天', 預算: '沒有填', 報價: 'US$25.00', 天數: '7 天' }, blocks: { 需求: '想看港口的早晨，漁船出海的時候。', 創作者的說明: QNOTE }, pay: '付款 US$25.00', cancel: '取消需求', primaries: ['付款 US$25.00'] },
      open: { rows: { 狀態: '待付款 US$18.00', 預算: '沒有填', 報價: 'US$18.00', 天數: '3 天' }, blocks: { 需求: '想看老街的雨天。' }, resume: '接著付款', cancel: '取消需求', primaries: ['接著付款'] },
      expired: { rows: { 狀態: '付款逾時 US$16.00', 預算: '沒有填', 報價: 'US$16.00', 天數: '4 天' }, blocks: { 需求: '想看海邊的夕陽。' }, resume: '接著付款', cancel: '取消需求', primaries: ['接著付款'] },
      claimed: { rows: { 狀態: '等業主確認收款 US$20.00', 預算: '沒有填', 報價: 'US$20.00', 天數: '5 天' }, blocks: { 需求: '想看下雪的早晨。' }, line: T.claimedLine, sub: T.claimedSub, primaries: [] },
      paid: { rows: { 狀態: '製作中 US$30.00', 預算: '沒有填', 報價: 'US$30.00', 天數: '10 天' }, blocks: { 需求: '想看冬天的山屋生活。' }, line: '付款確認後 10 天內交付', primaries: [] },
      delivered: { rows: { 狀態: '已交付 US$35.00', 預算: '沒有填', 報價: 'US$35.00', 天數: '6 天' }, blocks: { 需求: '想看一個人在漁港散步。', 交付時的話: DNOTE }, watch: 'watch.html?v=' + encodeURIComponent(V.a01), primaries: ['去看'] },
      gone: { rows: { 狀態: '已交付 · 已下架', 預算: '沒有填', 報價: 'US$36.00', 天數: '6 天' }, blocks: { 需求: '想看雲海散開的那一刻。' }, line: '已下架', primaries: [] },
      declined: { rows: { 狀態: '已婉拒', 預算: '沒有填' }, blocks: { 需求: '想看山頂的星空縮時。', 婉拒的原因: WHY }, primaries: [] },
      cancelled: { rows: { 狀態: '已取消', 預算: '沒有填' }, blocks: { 需求: '想看清晨的菜市場。' }, primaries: [] },
      refunded: { rows: { 狀態: '已退款 US$22.00', 預算: '沒有填', 報價: 'US$22.00', 天數: '5 天' }, blocks: { 需求: '想看漁港的夜景，船回來的那一段。', 退款的原因: RNOTE }, primaries: [] },
    };
    for (const [name, id] of STATES) {
      const w = want[name];
      ok(`${name}：按那一列，視窗從那一列長出來（過渡真的有播）`, await t.openReq(id) && await t.grewFrom('req:' + id), await t.vts());
      const s = await t.reqSheet();
      const lead = `給 ${KN} · ${ymd(rq[id].createdAt)} 提出`;
      ok(`${name}：標題「客製影片」、「${lead}」；摘要 ${JSON.stringify(w.rows)}`, s.title === '客製影片' && s.lead === lead && same(s.rows, w.rows), s);
      ok(`${name}：內容 ${Object.keys(w.blocks).join('、')}（純文字）`, same(s.blocks, w.blocks) && s.kids === 0, s.blocks);
      ok(`${name}：${[w.line && `「${w.line}」`, w.sub && `「${w.sub}」`, w.pay && `白色「${w.pay}」`, w.resume && `白色「${w.resume}」`, w.watch && '白色「去看」', w.cancel ? '文字按鈕「取消需求」' : '不能取消'].filter(Boolean).join('、') || '沒有按鈕'}；白色主按鈕 ${w.primaries.length} 顆`,
        s.line === (w.line ?? null) && s.sub === (w.sub ?? null) && s.pay === (w.pay ?? null) && s.resume === (w.resume ?? null) && s.cancel === (w.cancel ?? null) && s.watch === (w.watch ?? null) && same(s.primaries, w.primaries) && !s.err, s);
      await t.clean(`${name} 的視窗`);
      await t.fitsOk(`${name} 的視窗`);
      // 右上角的關閉鈕（.sheet__x）是全站每個視窗共用的元件（glass.css，32×32），這次沒有改，不在這裡算（報告裡另外寫）
      if (phone && (w.pay || w.resume || w.watch || w.cancel)) await t.tapOk(`${name} 的視窗`, ['#creq-modal .btn', '#creq-cancel']);
      await t.shot(`mine-custom-${name}`);
      ok(`${name}：按 Esc，視窗縮回那一列`, await t.closeReq() && await t.shrankTo('req:' + id), await t.vts());
    }

    /* ---------- 付款 US$x：付款視窗從那一顆長出來 ---------- */
    console.log(`\n${where}：付款、接著付款`);
    await t.openReq(R.quoted);
    await t.spy();
    await t.vtReset();
    await t.press('#creq-pay', 300);
    ok('按「付款 US$25.00」：付款視窗打開（客製影片），換掉需求的視窗', await t.until(`document.querySelector('#pay-modal #pay-title')?.textContent === '客製影片'`) && !(await t.has('#creq-modal')), await t.paySheet());
    await t.settle();
    let s = await t.paySheet();
    ok('付款視窗：「給 卡拉的旅行日記 的客製影片」、金額「US$25.00（報價）」、「付款確認後 7 天內交付」、需求的開頭；一顆白色「前往付款」', s.lead === `給 ${KN} 的客製影片` && s.rows['金額'] === 'US$25.00（報價）' && s.rows['交付'] === '付款確認後 7 天內交付' && s.rows['需求'] === '想看港口的早晨，漁船出海的時候。' && same(s.primaries, ['前往付款']), s);
    ok('付款視窗從「付款 US$25.00」那一顆長出來（過渡真的有播，沒有因為名字重複被略過）', await t.grewFrom('#creq-pay'), await t.vts());
    ok('打開時重讀了這個請求（GET /api/fan/custom），沒有開單', (await t.sent()).some(([m, u]) => m === 'GET' && u.includes('/api/fan/custom')) && !(await t.sent()).some(([m, u]) => m === 'POST' && u.endsWith('/api/fan/orders')), await t.sent());
    await t.clean('付款視窗（從我的打開）');
    await t.fitsOk('付款視窗（從我的打開）');
    await t.shot('mine-custom-pay');
    ok('按 Esc：付款視窗縮回清單上的那一列；需求的視窗不會又跑出來', await t.closePay() && await t.shrankTo('req:' + R.quoted) && !(await t.has('#creq-modal')), await t.vts());

    // 接著付款：先拿到那一張訂單，打開它現在的那一步（待付款）
    await t.openReq(R.open);
    await t.vtReset();
    await t.press('#creq-resume', 300);
    ok('待付款：按「接著付款」，打開那一張訂單的付款這一步（訂單號一樣）', await t.until(`document.querySelector('#pay-modal #pay-claim')`) && (await t.paySheet()).no === R.openOrder, await t.paySheet());
    await t.settle();
    ok('付款視窗從「接著付款」那一顆長出來（過渡真的有播）', await t.grewFrom('#creq-resume'), await t.vts());
    s = await t.paySheet();
    ok('付款這一步：標題「請付款」，副標是訂單的標題「給 卡拉的旅行日記 的客製影片」', s.title === '請付款' && s.lead === `給 ${KN} 的客製影片`, s);
    await t.clean('付款視窗（接著付款）');
    await t.fitsOk('付款視窗（接著付款）');
    await t.shot('mine-custom-resume');
    ok('按 Esc：縮回那一列', await t.closePay() && await t.shrankTo('req:' + R.open), await t.vts());
    // 付款逾時：同樣接著付（逾時了還是可以按「我已付款」），寫超過付款時間
    await t.openReq(R.exp);
    await t.press('#creq-resume', 300);
    ok('付款逾時：按「接著付款」，打開那一張（訂單號一樣），寫「已經超過付款時間…照樣按「我已付款」…」', await t.until(`document.querySelector('#pay-modal #pay-claim')`) && (await t.paySheet()).no === R.expOrder && await t.until(`document.querySelector('#pay-left')?.textContent === ${JSON.stringify(T.late)}`), await t.paySheet());
    await t.settle();
    await t.clean('付款視窗（付款逾時）');
    await t.fitsOk('付款視窗（付款逾時）');
    await t.shot('mine-custom-resume-expired');
    await t.closePay();

    /* ---------- 取消需求：按兩次 ---------- */
    console.log(`\n${where}：取消需求（按兩次）`);
    // 有訂單的那一個：第一次按寫「需求與還沒付的訂單一起取消」
    await t.openReq(R.open);
    await t.spy();
    await t.press('#creq-cancel', 400);
    ok(`待付款：按一次「取消需求」，寫「${T.armedOrder}」，沒有送出`, (await t.text('#creq-cancel')) === T.armedOrder && !(await t.sent()).some(([m]) => m === 'POST'), [await t.text('#creq-cancel'), await t.sent()]);
    await t.closeReq();
    // 這一輪自己的已報價需求：第一次按變紅、不送出；3 秒後復原；再按兩次才送出
    await t.openReq(rX);
    await t.spy();
    await t.press('#creq-cancel', 400);
    const armed = await t.run(`const c = document.querySelector('#creq-cancel'); return { text: c.textContent, armed: c.classList.contains('is-armed'), color: getComputedStyle(c).color };`);
    ok(`已報價：按一次「取消需求」，變紅（#ff6961）、寫「${T.armed}」`, armed.text === T.armed && armed.armed && armed.color === 'rgb(255, 105, 97)', armed);
    ok('第一次按沒有送出任何東西', !(await t.sent()).some(([m]) => m === 'POST'), await t.sent());
    await t.clean('取消需求（按了一次）');
    await t.fitsOk('取消需求（按了一次）');
    if (phone) await t.tapOk('取消需求（按了一次）', ['#creq-cancel']);
    await t.shot('mine-custom-cancel-armed');
    await b.sleep(3300);
    ok('3 秒內沒有再按：復原成「取消需求」，不是紅色，還是沒有送出', (await t.text('#creq-cancel')) === '取消需求' && !(await t.run(`return document.querySelector('#creq-cancel').classList.contains('is-armed');`)) && !(await t.sent()).some(([m]) => m === 'POST'), await t.text('#creq-cancel'));
    await t.vtReset();
    await t.press('#creq-cancel', 300);
    await t.press('#creq-cancel', 100);
    ok(`再按兩次：送出取消（一次），視窗縮回那一列，提示「${T.cancelled}」`, await t.until(`!document.querySelector('#creq-modal')`) && await t.toastIs(T.cancelled) && (await t.sent()).filter(([m, u]) => m === 'POST' && u.endsWith(`/api/fan/custom/${rX}/cancel`)).length === 1, [await t.toastNow(), await t.sent()]);
    await t.settle();
    ok('縮回去的過渡有播，縮回那一列', await t.shrankTo('req:' + rX), await t.vts());
    ok('那一列換成「已取消」（灰色）', await t.until(`document.querySelector('[data-req="${rX}"] .creq__state')?.textContent === '已取消'`) && (await t.run(`return document.querySelector('[data-req="${rX}"] .creq__state').classList.contains('is-cancelled');`)), (await t.reqRows())[0]);
    ok('「我的」旁邊的數字少一（5 → 4）', await t.until(`(() => { const el = [...document.querySelectorAll('#side [data-nav="me"] .menu__num, #dock [data-nav="me"] .dock__num')].find((x) => x.getClientRects().length > 0); return el && el.textContent === '4'; })()`), await t.count());
    rq = await reqNow();
    ok('後台：這個需求已取消', rq[rX] && rq[rX].status === 'cancelled', rq[rX]);
    await t.clean('取消之後');
    await t.shot('mine-custom-after-cancel', true);   // 不能叫 mine-custom-cancelled：那是「已取消」那一個需求的視窗

    /* ---------- 全部訂單：已退款的客製影片訂單寫灰色的「已退款」 ---------- */
    console.log(`\n${where}：全部訂單、我的方案、舊訂單的標題`);
    await t.press('#ledger-all', 700);
    await t.until(`document.querySelector('[data-led="${R.refundOrder}"]')`);
    const void1 = await t.run(`const r = document.querySelector('[data-led="${R.refundOrder}"] .led__left'), p = [...document.querySelectorAll('#ledger .led__left')].find((x) => x.textContent === '已生效'); const probe = document.createElement('i'); probe.style.color = 'var(--ink-3)'; document.body.appendChild(probe); const ink3 = getComputedStyle(probe).color; probe.remove();
      return { text: r ? r.textContent : null, isVoid: !!r && r.classList.contains('is-void'), color: r ? getComputedStyle(r).color : null, ink3, paidColor: p ? getComputedStyle(p).color : null };`);
    ok('全部訂單：請求已退款的那一張寫灰色的「已退款」（不寫「已生效」）；其他已生效的照舊', void1.text === '已退款' && void1.isVoid && void1.color === void1.ink3 && !!void1.paidColor && void1.paidColor !== void1.color, void1);
    await t.clean('全部訂單（已退款）');
    await t.fitsOk('全部訂單（已退款）');
    await t.run(`document.querySelector('[data-led="${R.refundOrder}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('mine-ledger-refunded');

    // 小華：我的方案「銅牌 · 門檻費 · 永久」；舊的標題
    await t.logout();
    ok('小華登入', (await t.login('hua@demo.test')) === 200);
    await t.goto('/wallet.html');
    await t.mine();
    ok('小華「我的方案」：「銅牌 · 門檻費 · 永久」', (await t.text('#holds .hold__plan')) === '銅牌 · 門檻費 · 永久', await t.text('#holds'));
    const huaOpen = await t.run(`return Object.fromEntries([...document.querySelectorAll('#open [data-order]')].map((r) => [r.dataset.order, r.querySelector('.hold__name').textContent]));`);
    ok('小華「要付款的訂單」：舊的「黃金（365 天）」寫「黃金（訂閱 365 天）」；新的「銀牌（訂閱 365 天）」不再換', huaOpen[oYearOld.id] === '黃金（訂閱 365 天）' && huaOpen[oYearNew.id] === '銀牌（訂閱 365 天）', huaOpen);
    await t.press('#ledger-all', 700);
    const ledTitles = () => t.run(`return Object.fromEntries([...document.querySelectorAll('#ledger .led')].map((r) => [r.dataset.led, r.querySelector('.led__what').firstChild.textContent]));`);
    let led = await ledTitles();
    ok('小華「全部訂單」：「銅牌（門檻費）」（舊的「買斷」換掉）、「黃金（訂閱 365 天）」、「銀牌（訂閱 365 天）」', led[oLife.id] === '銅牌（門檻費）' && led[oYearOld.id] === '黃金（訂閱 365 天）' && led[oYearNew.id] === '銀牌（訂閱 365 天）', led);
    await t.clean('小華的我的');
    await t.fitsOk('小華的我的');
    await t.top();
    await t.shot('mine-holds-life');
    // 小明：舊的「（30 天）」「單買影片」；對不上的照原樣
    await t.logout();
    ok('小明登入', (await t.login(DEMO.viewer.email)) === 200);
    await t.goto('/wallet.html');
    await t.mine();
    await t.press('#ledger-all', 700);
    led = await ledTitles();
    ok('小明「全部訂單」：「銅牌（訂閱 30 天）」「單片解鎖的影片」（舊的「單買影片」換掉）；對不上買法的「黃金（30 天）」照原樣', led[oMonth.id] === '銅牌（訂閱 30 天）' && led[oVideo.id] === '單片解鎖的影片' && led[oOdd.id] === '黃金（30 天）', led);
    ok('小明「我的方案」：「銅牌 · 到 日期」（訂閱照舊寫到哪一天）', /^銅牌 · 到 \d{4}\.\d\d\.\d\d$/.test(await t.text('#holds .hold__plan')), await t.text('#holds'));
    await t.clean('小明的我的');
    await t.fitsOk('小明的我的');
    await t.run(`document.querySelector('#ledger').scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
    await t.shot('mine-ledger-old-titles');

    /* ---------- 客製影片的播放頁：去看 ---------- */
    console.log(`\n${where}：客製影片的播放頁`);
    await t.logout();
    ok('小真登入', (await t.login('zhen@demo.test')) === 200);
    await t.goto('/wallet.html');
    await t.mine();
    await t.openReq(R.deliv);
    await t.press('#creq-watch', 300);
    ok('已交付：按「去看」到這支影片的播放頁', await t.until(`location.pathname.endsWith('/watch.html') && new URLSearchParams(location.search).get('v') === ${JSON.stringify(V.a01)} && document.querySelector('.stage .stage__player')`, 15000), await t.run('return location.href;'));
    await t.until(`document.querySelector('#cbar-follow')`);
    await t.settle();
    let c = await t.cbar();
    ok(`買到的人：創作者列寫「${T.meta}」，沒有分享；播放區是播放器（不是鎖頭）`, c.meta === T.meta && !c.share && (await t.lock()) === null, { c, lock: await t.lock() });
    await t.clean('客製影片的播放頁（買到的人）');
    await t.fitsOk('客製影片的播放頁（買到的人）');
    await t.top();
    await t.shot('watch-custom-buyer');

    /* ---------- 播放頁的鎖頭說明（小真：會員、沒有方案） ---------- */
    console.log(`\n${where}：播放頁的鎖頭說明（規格第 5 節）`);
    const ids = { creator: KID, videos: [V.a03, V.a04, V.a05, V.a06] };
    const lockIs = async (label, id, w, shotName) => {
      await t.watch(id);
      const L = await t.lock();
      ok(`${label}：「${w.title}」／「${w.line}」；${w.buy ? `白色「${w.buy}」` : '沒有解鎖按鈕'}、${w.look ? `${w.lookPrimary ? '白色' : '安靜的'}「看方案」` : '沒有「看方案」'}`,
        !!L && L.title === w.title && L.line === w.line && (w.buy ? !!L.buy && L.buy.text === w.buy && L.buy.primary : !L.buy) && (w.look ? !!L.look && L.look.text === '看方案' && L.look.primary === !!w.lookPrimary : !L.look) && (w.buy || w.look ? true : L.acts === 0) && !L.player, L);
      if (w.cbar !== undefined) { const cb = await t.cbar(); ok(`${label}：創作者列的訂閱那一顆 ${w.cbar === null ? '不放' : `「${w.cbar}」`}`, cb.sub === w.cbar && cb.share, cb); }
      await t.clean(label);
      await t.fitsOk(label);
      if (phone && (w.buy || w.look)) await t.tapOk(label, ['#buy-video', '#plan-gate']);
      if (shotName) { await t.top(); await t.shot(shotName); }
    };
    // S1：五種都開著
    await sales({ sub: true, gate: true, single: true });
    let bd = await t.badges(ids);
    ok('五種都開著：卡片的鎖頭 銅牌、銀牌（方案有賣、也可以單片解鎖時寫方案）、US$1.99、黃金', same(bd, { [V.a03]: '銅牌', [V.a04]: '銀牌', [V.a05]: 'US$1.99', [V.a06]: '黃金' }), bd);
    await t.clean('創作者頁的卡片（五種都開著）');
    await lockIs('銀牌以上＋單片解鎖', V.a04, { title: '銀牌以上的方案專屬', line: `${KN}的銀牌或更高的方案看得到；沒有方案也可以單片解鎖這一支，US$2.99，買了永久能看。`, buy: '解鎖 US$2.99', look: true, cbar: '訂閱' }, 'watch-lock-plan-price');
    await lockIs('只能單片解鎖', V.a05, { title: '這支影片要單片解鎖', line: `US$1.99，買了永久能看。持有${KN}的黃金以上的方案直接看。`, buy: '解鎖 US$1.99', look: true }, 'watch-lock-price');
    await lockIs('黃金以上', V.a06, { title: '黃金以上的方案專屬', line: `${KN}的黃金或更高的方案才看得到這支影片。`, look: true, lookPrimary: true }, 'watch-lock-plan');
    await feature([V.a04]);
    ok('首頁主打區（銀牌以上＋單片解鎖）：按鈕寫「銀牌以上的方案專屬」', (await t.hero(V.a04)) === '銀牌以上的方案專屬', await t.text('.hero'));
    await t.clean('首頁主打區');
    await t.fitsOk('首頁主打區');
    await t.top();
    await t.shot('home-hero-lock');
    // S1b：只關訂閱制（還有門檻費在賣）→「加入」
    await sales({ sub: false });
    await t.watch(V.a04);
    ok('只有門檻費在賣：創作者列寫「加入」', (await t.cbar()).sub === '加入', await t.cbar());
    // S2：單片解鎖關掉（方案照賣）
    await sales({ sub: true, single: false });
    bd = await t.badges(ids);
    ok('單片解鎖關著：卡片的鎖頭 銀牌、黃金（持有黃金以上直接看）、黃金', bd[V.a04] === '銀牌' && bd[V.a05] === '黃金' && bd[V.a06] === '黃金', bd);
    await lockIs('單片解鎖關著（銀牌以上）', V.a04, { title: '銀牌以上的方案專屬', line: `${KN}的銀牌或更高的方案才看得到這支影片。`, look: true, lookPrimary: true });
    await lockIs('單片解鎖關著（持有黃金以上直接看）', V.a05, { title: '黃金以上的方案可以直接看', line: `持有${KN}的黃金或更高的方案就能直接看這支影片。`, look: true, lookPrimary: true }, 'watch-lock-free');
    await feature([V.a05]);
    ok('首頁主打區（持有黃金以上直接看）：「黃金以上的方案可以直接看」', (await t.hero(V.a05)) === '黃金以上的方案可以直接看', await t.text('.hero'));
    // S3：方案都不賣（單片解鎖開著）
    await sales({ sub: false, gate: false, single: true });
    bd = await t.badges(ids);
    ok('方案都不賣：卡片的鎖頭 不開放、US$2.99（還可以單片解鎖）、US$1.99、不開放', same(bd, { [V.a03]: '不開放', [V.a04]: 'US$2.99', [V.a05]: 'US$1.99', [V.a06]: '不開放' }), bd);
    await t.clean('創作者頁的卡片（方案都不賣）');
    await t.fitsOk('創作者頁的卡片（方案都不賣）');
    await t.run(`document.querySelector('.card[data-watch]')?.scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('creator-cards-not-sold');
    await lockIs('方案不賣、可以單片解鎖', V.a04, { title: '銀牌以上的方案專屬', line: '這個方案目前不開放購買；可以單片解鎖這一支，US$2.99，買了永久能看。', buy: '解鎖 US$2.99', cbar: null }, 'watch-lock-price-not-sold');
    await lockIs('方案不賣、只能單片解鎖', V.a05, { title: '這支影片要單片解鎖', line: `US$1.99，買了永久能看。持有${KN}的黃金以上的方案直接看。`, buy: '解鎖 US$1.99' });
    await lockIs('方案不賣（黃金以上）', V.a06, { title: '黃金以上的方案專屬', line: T.notSold }, 'watch-lock-not-sold');
    await feature([V.a04]);
    ok('首頁主打區（方案不賣、可以單片解鎖）：「解鎖 US$2.99」', (await t.hero(V.a04)) === '解鎖 US$2.99', await t.text('.hero'));
    // S4：方案都不賣、單片解鎖也關掉
    await sales({ single: false });
    bd = await t.badges(ids);
    ok('方案不賣、單片解鎖也關著：卡片的鎖頭都是「不開放」', same(bd, { [V.a03]: '不開放', [V.a04]: '不開放', [V.a05]: '不開放', [V.a06]: '不開放' }), bd);
    await lockIs('方案不賣、單片解鎖關著（銀牌以上）', V.a04, { title: '銀牌以上的方案專屬', line: T.notSold });
    await lockIs('方案不賣、單片解鎖關著（持有黃金以上直接看）', V.a05, { title: '黃金以上的方案可以直接看', line: T.notSold }, 'watch-lock-free-not-sold');
    ok('首頁主打區（方案不賣、單片解鎖關著）：「這個方案目前不開放購買」', (await t.hero(V.a04)) === '這個方案目前不開放購買', await t.text('.hero'));
    // S5：什麼都沒有（單片解鎖關著、沒有任何方案設單片解鎖免費）
    await sales({ sub: true, gate: true });
    await freeGold(false);
    bd = await t.badges(ids);
    ok('什麼都沒有：只能單片解鎖的那一支卡片寫「不開放」', bd[V.a05] === '不開放' && bd[V.a04] === '銀牌', bd);
    await lockIs('什麼都沒有', V.a05, { title: '這支影片目前不開放', line: '請稍後再來。' }, 'watch-lock-none');
    await feature([V.a05]);
    ok('首頁主打區（什麼都沒有）：「目前不開放」', (await t.hero(V.a05)) === '目前不開放', await t.text('.hero'));
    await freeGold(true);
    await sales({ single: true });

    /* ---------- 訪客：播放區那一顆按鈕 ---------- */
    console.log(`\n${where}：訪客看鎖著的影片`);
    await t.logout();
    const guest = async (label, id, w, shotName) => {
      await t.watch(id);
      const L = await t.lock();
      ok(`訪客（${label}）：「${w.title}」，按鈕「${w.gate}」`, !!L && L.title === w.title && (w.line ? L.line === w.line : true) && L.gate === w.gate, L);
      await t.clean(`訪客（${label}）`);
      await t.fitsOk(`訪客（${label}）`);
      if (phone) await t.tapOk(`訪客（${label}）`, ['#gate']);
      if (shotName) { await t.top(); await t.shot(shotName); }
    };
    await guest('銀牌以上＋單片解鎖', V.a04, { title: '銀牌以上的方案專屬', gate: '登入或註冊後購買' }, 'watch-lock-guest-price');
    await guest('黃金以上', V.a06, { title: '黃金以上的方案專屬', gate: '登入或註冊後選擇方案' });
    await sales({ single: false });
    await guest('持有黃金以上直接看', V.a05, { title: '黃金以上的方案可以直接看', gate: '登入或註冊後選擇方案' });
    await sales({ sub: false, gate: false, single: true });
    await guest('方案不賣', V.a06, { title: '黃金以上的方案專屬', line: T.notSold, gate: '登入或註冊' }, 'watch-lock-guest-not-sold');
    await sales({ sub: true, gate: true, single: false });
    await freeGold(false);
    await guest('什麼都沒有', V.a05, { title: '這支影片目前不開放', line: '請稍後再來。', gate: '登入或註冊' });
    await freeGold(true);
    await sales({ single: true });

    /* ---------- 創作者列：有方案的人（升級到X／選擇X／我的方案） ---------- */
    console.log(`\n${where}：創作者列（小明：銅牌 30 天；小華：銅牌門檻費）`);
    ok('小明登入', (await t.login(DEMO.viewer.email)) === 200);
    await t.watch(V.a04);
    ok('小明看銀牌以上的影片（升級有賣）：「升級到銀牌」', (await t.cbar()).sub === '升級到銀牌', await t.cbar());
    await t.clean('小明的播放頁');
    await t.fitsOk('小明的播放頁');
    await t.top();
    await t.shot('watch-cbar-upgrade');
    await sales({ sub: false });
    await t.watch(V.a04);
    ok('訂閱制關著（手上是訂閱、升級要補訂閱的差價，沒有賣）：「選擇銀牌」', (await t.cbar()).sub === '選擇銀牌', await t.cbar());
    await sales({ gate: false });
    await t.watch(V.a04);
    const mc = await t.cbar();
    ok('方案都不賣：不寫升級，寫我的方案「銅牌 · 到 日期」', /^銅牌 · 到 \d{4}\.\d\d\.\d\d$/.test(mc.sub || ''), mc);
    await t.clean('小明的播放頁（方案都不賣）');
    await t.top();
    await t.shot('watch-cbar-held');
    await sales({ sub: true, gate: true });
    await t.logout();
    ok('小華登入', (await t.login('hua@demo.test')) === 200);
    await t.watch(V.a04);
    ok('小華（手上是門檻費）看銀牌以上的影片：「升級到銀牌」', (await t.cbar()).sub === '升級到銀牌', await t.cbar());
    await sales({ gate: false });
    await t.watch(V.a04);
    ok('門檻費關著（門檻費之間的升級沒有賣）：「選擇銀牌」', (await t.cbar()).sub === '選擇銀牌', await t.cbar());
    await sales({ sub: false });
    await t.watch(V.a04);
    ok('方案都不賣：「銅牌 · 永久」', (await t.cbar()).sub === '銅牌 · 永久', await t.cbar());
    await sales({ sub: true, gate: true });

    /* ---------- 創作者清單：N 個方案只算現在有賣的；申請的那一句 ---------- */
    console.log(`\n${where}：創作者清單`);
    await t.logout();
    ok('小真登入', (await t.login('zhen@demo.test')) === 200);
    const facts = async () => { await t.goto('/creators.html'); await t.until(`document.querySelector('[data-creator-card="${KID}"]')`, 12000); await t.settle(); return t.run(`return { kara: document.querySelector('[data-creator-card="${KID}"] .ccard__facts')?.textContent, zhe: document.querySelector('[data-creator-card="${K2}"] .ccard__facts')?.textContent, join: document.querySelector('#join p')?.textContent ?? null };`); };
    let f = await facts();
    ok('卡拉「4 支影片 · 3 個方案」（交付出去的客製影片不算）、阿哲「還沒有影片 · 1 個方案」', f.kara === '4 支影片 · 3 個方案' && f.zhe === '還沒有影片 · 1 個方案', f);
    ok(`最下面申請的那一句：「…就有自己的頁面，${T.five}。」`, f.join === `申請成為創作者。業主審核通過之後，就有自己的頁面，${T.five}。`, f.join);
    await t.clean('創作者清單');
    await t.fitsOk('創作者清單');
    await t.shot('creators-list');
    await sales({ sub: false, gate: false });
    f = await facts();
    ok('卡拉的方案都不賣：只寫「4 支影片」', f.kara === '4 支影片', f);
    await t.clean('創作者清單（方案都不賣）');
    await t.shot('creators-list-not-sold');
    await sales({ sub: true, gate: true });

    /* ---------- 卡拉：自己的客製影片；收入的舊標題 ---------- */
    console.log(`\n${where}：卡拉（創作者本人）`);
    await t.logout();
    ok('卡拉登入', (await t.login(DEMO.creator.email)) === 200);
    await t.watch(V.a01, false);
    c = await t.cbar();
    ok('創作者本人看交付出去的客製影片：沒有分享，也不寫「只有你看得到」', !c.share && c.meta === null && (await t.has('.stage .stage__player')), c);
    await t.clean('客製影片的播放頁（創作者本人）');
    await t.goto('/studio.html#/earnings', '#view');
    await t.until(`document.body.dataset.studio === 'earnings' && document.querySelector('.sfan .row__title')`, 12000);
    await t.settle();
    const inc = await t.run(`return [...document.querySelectorAll('.sfan .row__title')].map((x) => x.textContent);`);
    ok('創作者後台的收入：舊的標題寫「銅牌（訂閱 30 天）」「銅牌（門檻費）」「單片解鎖「漁港拍攝筆記」」', inc.includes('銅牌（訂閱 30 天）') && inc.includes('銅牌（門檻費）') && inc.includes('單片解鎖「漁港拍攝筆記」'), inc);
    await t.clean('創作者後台的收入');
    await t.fitsOk('創作者後台的收入');
    await t.run(`document.querySelector('.sfans')?.scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
    await t.shot('studio-income-old-titles');

    /* ---------- 業主：訂單的舊標題 ---------- */
    console.log(`\n${where}：業主（管理端的訂單）`);
    await t.run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
    await t.goto('/admin.html#/club/orders', '#view');
    await t.until(`document.querySelector('#view h1')?.textContent === '訂單'`, 12000);
    await t.settle();
    await t.press('[data-name="club-orders"] .seg__item[data-value="all"]', 900);
    await t.until(`document.querySelector('[data-order="${oMonth.id}"]')`, 10000);
    const adm = await t.run(`return Object.fromEntries(${JSON.stringify([oMonth.id, oVideo.id, oLife.id, oYearOld.id, oYearNew.id, oOdd.id])}.map((id) => [id, document.querySelector('[data-order="' + id + '"] .row__title')?.textContent ?? null]));`);
    ok('管理端的訂單（全部）：「銅牌（訂閱 30 天）」「單片解鎖「漁港拍攝筆記」」「銅牌（門檻費）」「黃金（訂閱 365 天）」；新的不再換、對不上的照原樣',
      adm[oMonth.id] === '銅牌（訂閱 30 天） · US$3.00' && adm[oVideo.id] === '單片解鎖「漁港拍攝筆記」 · US$1.99' && adm[oLife.id] === '銅牌（門檻費） · US$60.00' && adm[oYearOld.id] === '黃金（訂閱 365 天） · US$115.20' && adm[oYearNew.id] === '銀牌（訂閱 365 天） · US$57.60' && adm[oOdd.id] === '黃金（30 天） · US$240.00', adm);
    await t.clean('管理端的訂單');
    await t.fitsOk('管理端的訂單');
    await t.shot('admin-orders-old-titles');
    // 待辦：等確認收款的訂單（小華按了「我已付款」的舊標題那一張）也寫新字
    await t.run(`location.hash = '#/todo'; return true;`);
    ok('管理端的待辦：等確認收款的那一張（舊的「黃金（365 天）」）寫「黃金（訂閱 365 天）」',
      await t.until(`document.querySelector('#view h1')?.textContent === '待辦' && document.querySelector('[data-todo="orders"] [data-order="${oYearOld.id}"] .row__title')?.textContent === '黃金（訂閱 365 天） · US$115.20'`, 12000),
      await t.run(`return [document.querySelector('#view h1')?.textContent ?? null, document.querySelector('[data-todo="orders"] [data-order="${oYearOld.id}"] .row__title')?.textContent ?? null];`));
    await t.settle();
    await t.clean('管理端的待辦');
    await t.fitsOk('管理端的待辦');
    await t.shot('admin-todo-old-titles');

    ok(`${where}這一輪沒有程式錯誤`, b.errors.length === 0, b.errors);
    b.close(); b = null;
  }

  /* ==================== 電腦 1440×900 ==================== */
  await round(1440, 900);
  /* ==================== 手機 390×844 ==================== */
  await round(390, 844);

  /* ==================== 直播頁：創作者列的「訂閱／加入」 ==================== */
  console.log('\n直播頁：創作者列（STREAM_FAKE 把綁好的直播都當成正在播）');
  const makerId = must(await boss('GET', '/api/admin/state'), '讀管理端的資料').members.find((m) => m.email === DEMO.creator.email).id;
  const lv = must(await boss('PUT', `/api/admin/members/${makerId}/live`, { inputId: '1'.repeat(32), title: '卡拉的直播' }), '綁直播');
  const liveId = lv.members.find((m) => m.id === makerId).live.id;
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const tag = String(width), where = width < 900 ? '手機' : '電腦';
    b = await open({ url: BASE + '/', width, height, dpr: shotsDir ? 2 : 1, wait: 1200, init: INIT });
    const t = tools(b, tag);
    const live = async () => { await t.goto('/live.html?id=' + encodeURIComponent(liveId)); await t.until(`document.querySelector('#cbar-follow')`, 15000); await t.settle(); return (await t.cbar()).sub; };
    ok(`${where}：小真登入`, (await t.login('zhen@demo.test')) === 200);
    await sales({ sub: true, gate: true });
    ok(`${where}：有方案在賣訂閱：直播頁創作者列寫「訂閱」`, (await live()) === '訂閱', await t.cbar());
    await t.clean(`${where}：直播頁`);
    await t.fitsOk(`${where}：直播頁`);
    if (width < 900) await t.tapOk(`${where}：直播頁`, ['#cbar-follow', '#cbar-sub']);
    await t.top();
    await t.shot('live-join');
    await sales({ sub: false });
    ok(`${where}：只有門檻費在賣：「加入」`, (await live()) === '加入', await t.cbar());
    await sales({ gate: false });
    ok(`${where}：方案都不賣：不放`, (await live()) === null, await t.cbar());
    await t.clean(`${where}：直播頁（方案都不賣）`);
    await t.shot('live-not-sold');
    await sales({ sub: true, gate: true });
    await t.logout();
    ok(`${where}：小華登入`, (await t.login('hua@demo.test')) === 200);
    ok(`${where}：持有銅牌門檻費：「銅牌 · 永久」`, (await live()) === '銅牌 · 永久', await t.cbar());
    await t.clean(`${where}：直播頁（小華）`);
    ok(`${where}：直播頁這一段沒有程式錯誤`, b.errors.length === 0, b.errors);
    b.close(); b = null;
  }
  must(await boss('DELETE', `/api/admin/members/${makerId}/live`, {}), '拿掉直播');
} catch (e) {
  fail++;
  console.log('\n檢查中斷：' + (e && e.stack ? e.stack : e));
} finally {
  if (b) b.close();
  if (db) db.close();
  // 用一般的結束訊號：開發伺服器收到才會把聊天室、R2 的執行環境（workerd）一起收掉；強制結束會留下沒人管的 workerd。
  // 等它自己結束，5 秒還沒結束才強制結束
  const under = workerdUnder(server.pid);
  await new Promise((r) => { if (server.exitCode !== null || server.signalCode !== null) { r(); return; } const t = setTimeout(() => { server.kill('SIGKILL'); r(); }, 5000); server.once('exit', () => { clearTimeout(t); r(); }); server.kill('SIGTERM'); });
  ok(`關掉開發伺服器之後，它開的 workerd（聊天室、R2 的執行環境，這一次 ${under.length} 個）一個都沒留下`, under.length > 0 && (await stillAlive(under)).length === 0, { under, left: await stillAlive(under) });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n收費方式的「我的」與其他觀眾端畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n收費方式的「我的」與其他觀眾端畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
