// 收費方式五種的創作者後台畫面檢查（業主版-FR-026，規格第 7.1、10.4 節）：
// 收費方式頁、方案頁、影片頁、客製頁，加上總覽的「要注意的事」、收入的「已退款」、等級的「升級分數」、頁面編輯器的方案區塊。
// 用法：node tests/sales-studio-ui.mjs
//   加 --shots 資料夾：每一頁、每一種狀態存一張圖（檔名「頁-狀態-390.png」「頁-1440.png」），不存進 Docs/
//   加 --frames 資料夾：收費方式的開關、報價表單展開的那一段錄下每一格畫面（看過渡用）
// 先用手機的大小（390×844）把整個流程跑一遍，再用電腦的大小（1440×900）看側欄與每一頁。
// 做法和 tests/studio-nav.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠，暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料（--page：卡拉有自訂的頁面）。客製請求、只賣門檻費的方案在檢查裡用網址建立（示範資料不改，規格第 10.1 節）。
// 「現在有沒有賣」的數字都是後台算的：這裡只看畫面有沒有照後台的結果寫。不連網路、不需要鑰匙圈、不碰 Cloudflare；跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : '');
const shotsDir = arg('--shots'), framesDir = arg('--frames');
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-sales-studio-'));
// 畫面上不能出現的字（規格第 10.4 節）：壞掉的金額、算錯的數字、沒有值，與舊的「單買」「買斷」
const BAD = ['US$0.00', 'Infinity', 'NaN', 'undefined', 'null', '單買', '買斷'];
// 一段數字裡，嚴格落在 a 與 b 之間的有幾個（過渡中間的樣子）
const between = (list, a, b) => list.filter((v) => typeof v === 'number' && v > a && v < b).length;

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 業主版借用 APP 版的 PikPak 帳密（業主版-FR-012）：這支檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 一台瀏覽器要用的小工具（大多和 tests/studio-nav.mjs 一樣）
function tools(b, tag) {
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(500); };
  const reload = async () => { await run(`setTimeout(() => location.reload(), 0); return true;`).catch(() => {}); await b.sleep(700); };
  const hash = async (v) => { await run(`location.hash = ${JSON.stringify('#/' + v)}; return true;`); };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點；按完等過場結束（過場中的點擊會落在整頁上）
  const press = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
  const texts = (sel) => run(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.trim());`);
  const attr = (sel, a) => run(`return document.querySelector(${JSON.stringify(sel)})?.getAttribute(${JSON.stringify(a)}) ?? null;`);
  const h = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); return el ? Math.round(el.getBoundingClientRect().height) : -1;`);
  const view = () => run(`return document.body.dataset.studio;`);
  const at = (v) => until(`document.body.dataset.studio === ${JSON.stringify(v)} && location.hash === ${JSON.stringify('#/' + v)}`);
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 可以按的東西有沒有小於 44×44（看得到的才算）
  const small = () => run(`return [...document.querySelectorAll('#sbar a, #sdock a, #view a, #view button, #view input, #view select, #view textarea, #view [data-grip], .toast button')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && (r.width < 43.5 || r.height < 43.5); }).slice(0, 8).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + String(el.className).trim().split(/\\s+/).join('.') + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));`);
  const tapOk = async (label) => { const s = await small(); ok(`${label}：可以按的東西都至少 44×44`, s.length === 0, s); };
  // 畫面上的字有沒有壞掉的金額、算錯的數字、舊的字
  const clean = async (label) => { const t = await run(`return document.body.innerText;`); const hit = BAD.filter((w) => t.includes(w)); ok(`${label}：畫面上沒有 ${BAD.join('、')}`, hit.length === 0, hit.map((w) => [w, t.slice(Math.max(0, t.indexOf(w) - 40), t.indexOf(w) + 40)])); };
  // 看得到的白色主按鈕有幾顆（收著的表單裡的不算）
  const primaries = () => run(`return [...document.querySelectorAll('.btn--primary')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]'); }).length;`);
  // keepToast：提示也要入鏡（例如提示蓋在頁面最底下那一段時）；平常把提示（和它在頁面底部多留的高度）拿掉，不擋住畫面
  const shot = async (name, keepToast = false) => { if (!shotsDir) return; const had = !keepToast && await run(`const had = document.body.classList.contains('has-toast'); document.querySelectorAll('.toast').forEach((t) => t.remove()); document.body.classList.remove('has-toast'); return had;`); await b.sleep(had ? 600 : 300); await b.shot(join(shotsDir, `${name}-${tag}.png`)); };
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  const toastNow = () => run(`return document.querySelector('.toast')?.textContent ?? '';`);
  // 在欄位裡打字。打字時表單的錯誤會收起來（有過渡、下面的按鈕跟著往上移）：等它移完再按，不然按到的是按鈕原本的位置
  const type = async (sel, value) => { const had = await run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const e = el.form && el.form.querySelector('[data-err]'); const shown = !!e && !e.hidden; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return shown;`); if (had) await b.sleep(600); return had !== null; };
  const api = (method, path, body) => run(`const r = await fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { 'content-type': 'application/json' }${body === undefined ? '' : `, body: ${JSON.stringify(JSON.stringify(body))}`} }); return { status: r.status, data: await r.json().catch(() => null) };`);
  // 記下這一頁送給後台的每一筆（方法、網址、內容），看畫面送了什麼。重新載入之後要再裝一次
  const spy = () => run(`if (!window.__spy) { window.__spy = true; window.__sent = []; const f0 = window.fetch; window.fetch = function (u, o) { if (o && o.method && o.method !== 'GET') window.__sent.push([o.method, String(u), typeof o.body === 'string' ? o.body : '']); return f0.apply(this, arguments); }; } window.__sent.length = 0; return true;`);
  const sent = () => run(`return window.__sent || [];`);
  // 一段時間內每一格畫面量一次（頁面裡的 requestAnimationFrame）：東西是慢慢變過去的（有過渡），還是一下就跳到
  const sampleStart = (expr, ms = 900) => run(`window.__smp = []; const t0 = performance.now(); const tick = () => { let v = null; try { v = ${expr}; } catch (e) { v = null; } window.__smp.push(v); if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true;`);
  const sampleRead = () => run(`return window.__smp || [];`);
  // 記下之後每一次形變過場裡在動的每一塊與它的動畫（一次過場一組，例如「::view-transition-old(sreq-代號) vt-out」）：
  // 看東西是淡出、淡入、移過去，還是一格之內就不見。重新載入之後要再裝一次
  const vtSpy = () => run(`if (!window.__vtSpy) { window.__vtSpy = true; window.__vts = []; const d = document, orig = d.startViewTransition.bind(d); d.startViewTransition = (cb) => { const vt = orig(cb); vt.ready.then(() => window.__vts.push(d.getAnimations().filter((a) => a.effect && a.effect.pseudoElement).map((a) => a.effect.pseudoElement + ' ' + a.animationName))).catch(() => {}); return vt; }; } window.__vts.length = 0; return true;`);
  const vts = () => run(`return window.__vts || [];`);
  // 錄下每一格畫面（加 --frames 才錄）
  const castOn = async () => { if (framesDir) await b.castStart(); };
  const castOff = async (name) => {
    if (!framesDir) return;
    const fr = await b.castStop(), dir = join(framesDir, `${name}-${tag}`);
    mkdirSync(dir, { recursive: true });
    fr.forEach((f, i) => writeFileSync(join(dir, String(i).padStart(3, '0') + '.png'), Buffer.from(f.data, 'base64')));
    console.log(`    （錄了 ${fr.length} 格：${dir}）`);
  };
  const dockNow = () => run(`return { items: [...document.querySelectorAll('#sdock .dock__item')].map((x) => x.textContent.trim()), on: [...document.querySelectorAll('#sdock .dock__item.is-on')].map((x) => x.textContent.trim()) };`);
  const subNow = () => run(`const s = document.querySelector('#ssub'); return s && getComputedStyle(s).display !== 'none' ? { items: [...s.querySelectorAll('.seg__item')].map((x) => x.textContent.trim()), on: s.querySelector('.seg__item.is-on')?.textContent.trim() } : null;`);
  return { run, until, goto, reload, hash, center, press, text, texts, attr, h, view, at, fitsOk, tapOk, clean, primaries, shot, toastIs, toastNow, type, api, spy, sent, sampleStart, sampleRead, vtSpy, vts, castOn, castOff, dockNow, subNow };
}
const login = (b, email) => b.run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
// 每一頁都要看的三件事：不超出畫面、按得到、沒有壞掉的字
const look = async (t, label, phone) => { if (phone) { await t.fitsOk(label); await t.tapOk(label); } else await t.fitsOk(label); await t.clean(label); };

let b = null, d = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD, page: true });
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  if (framesDir) mkdirSync(framesDir, { recursive: true });
  const KID = demo.creatorId, P = demo.plans, V = demo.videos;
  const boss = person(BASE), fan = person(BASE);
  ok('業主、小明登入', (await boss('POST', '/api/admin/login', { password: PASSWORD })).status === 200 && (await fan('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password })).status === 200);
  let seq = 0;
  const idem = (t) => `sales-studio-${t}-${process.pid}-${++seq}`;

  /* ==================== 手機 390×844 ==================== */
  b = await open({ url: BASE + '/', width: 390, height: 844, dpr: shotsDir ? 2 : 1, wait: 1500 });
  const m = tools(b, '390');
  ok('卡拉登入', (await login(b, DEMO.creator.email)) === 200);

  /* ---------- 收費方式頁 ---------- */
  console.log('\n手機：收費方式頁');
  await m.goto('/studio.html#/custom');
  ok('客製影片關著、也沒有請求：#/custom 不開客製頁（開總覽）；「內容」只有「影片｜貼文」', await m.until(`document.body.dataset.studio === 'home' && document.querySelector('#todo-none, .stodos')`) && !(await m.run(`return !!document.querySelector('.sreqs, #custom-form');`)));
  await m.hash('pricing');
  ok('#/pricing：「收入」的第二段；分段切換「收入｜收費方式」亮著「收費方式」，底部亮著「收入」，上方寫「收入」，標題「收費方式」',
    (await m.at('pricing')) && await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`) && JSON.stringify(await m.subNow()) === JSON.stringify({ items: ['收入', '收費方式'], on: '收費方式' })
    && (await m.dockNow()).on.join() === '收入' && (await m.text('#sbar-title')) === '收入' && (await m.text('#view h1')) === '收費方式', [await m.subNow(), await m.dockNow()]);
  await b.sleep(700);
  const rows = await m.run(`return [...document.querySelectorAll('.sprice')].map((r) => { const s = r.querySelector('[data-sale-sw]'), q = s.getBoundingClientRect(), go = r.querySelector('[data-sale-go]'); return { key: r.dataset.sale, name: r.querySelector('.sprice__name b').textContent, role: s.getAttribute('role'), on: s.getAttribute('aria-checked'), h: Math.round(q.height), w: Math.round(q.width), card: Math.round(r.getBoundingClientRect().width), go: Math.round(go.getBoundingClientRect().height), inert: go.firstElementChild.inert, href: go.querySelector('a').getAttribute('href'), impact: r.querySelector('[data-sale-impact]').textContent, now: r.querySelector('[data-sale-now]').textContent, desc: (s.getAttribute('aria-describedby') || '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '（沒有「' + id + '」）').join('|') }; });`);
  ok('五列照腳本的順序：門檻費、單片解鎖、客製影片、普通／VIP 方案、訂閱制', rows.map((r) => r.key).join() === 'gate,single,custom,tiers,sub' && rows.map((r) => r.name).join() === '門檻費,單片解鎖,客製影片,普通／VIP 方案,訂閱制', rows);
  ok('預設：客製影片關著，其他四種開著', rows.map((r) => r.on).join() === 'true,true,false,true,true', rows.map((r) => r.on));
  ok('每一列上面整條就是開關（role="switch"、至少 44 高、和卡片一樣寬）', rows.every((r) => r.role === 'switch' && r.h >= 44 && Math.abs(r.w - r.card) <= 1), rows);
  ok('開著的四列多一行「設定 ›」（至少 44 高），帶到方案頁、影片頁；關著的客製影片沒有（收著、按不到）',
    rows.every((r) => (r.on === 'true' ? r.go >= 44 && !r.inert : r.go === 0 && r.inert)) && rows.map((r) => r.href).join() === '#/plans,#/videos,#/custom,#/plans,#/plans', rows);
  const IMPACT = {
    gate: '關掉的話：付過門檻費的人照樣永久能看',
    single: '關掉的話：買過的、持有「單片解鎖免費」方案的人照樣能看',
    custom: '已關掉：頁面上的客製影片卡會拿掉，不能送新的需求',
    tiers: '關掉的話：只剩「銅牌」在賣，其他 2 個停賣；持有的人照樣用到到期，但不能續買或升級',
    sub: '關掉的話：1 位訂閱中的觀眾到期後不能續訂，也不能升級；只能用門檻費加入（有設門檻費價錢的方案）',
  };
  ok('每一列下面常駐影響說明（數字是後台算的；是 0 的那一段不寫）', rows.every((r) => r.impact === IMPACT[r.key]), rows.map((r) => [r.key, r.impact]));
  ok('每一列下面的現況：3 個方案有門檻費、還沒有影片標價、目前沒有請求、3 個方案在賣、1 位觀眾訂閱中', rows.map((r) => r.now).join('|') === '3 個方案有門檻費|還沒有影片標單片解鎖的價錢|目前沒有請求|3 個方案在賣|1 位觀眾訂閱中', rows.map((r) => r.now));
  ok('讀螢幕軟體停在開關上，也念得到影響說明與現況（aria-describedby 連到那兩行）', rows.every((r) => r.desc === r.impact + '|' + r.now), rows.map((r) => [r.key, r.desc]));
  ok('收費方式頁沒有白色主按鈕（開關按了就存）', (await m.primaries()) === 0);
  await look(m, '收費方式', true);
  await m.shot('pricing');

  // 整列都能按：按名字（不是右邊的小開關）。量每一格：開關的圓點、「設定 ›」那一行的高度
  await m.spy();
  await m.sampleStart(`[Math.round(document.querySelector('[data-sale-go="custom"]').getBoundingClientRect().height * 10) / 10, parseFloat(getComputedStyle(document.querySelector('#sale-custom .switch'), '::after').translate) || 0]`, 1000);
  await m.castOn();
  const nameAt = await m.center('#sale-custom .sprice__name');
  await b.click(nameAt[0], nameAt[1]);
  await b.sleep(60);
  const early = await m.run(`const s = document.querySelector('#sale-custom'); return [s.getAttribute('aria-checked'), s.getAttribute('aria-busy')];`);
  await b.sleep(1100);
  await m.castOff('pricing-toggle');
  const smp = await m.sampleRead();
  ok('按「客製影片」那一列的名字：馬上換成開著（存好之前就換，標著正在存）', early[0] === 'true' && early[1] === 'true', early);
  ok('開關的圓點滑過去、「設定 ›」從 0 慢慢長出來（每一格量一次，有中間的樣子）', between(smp.map((x) => x && x[0]), 1, 44) >= 2 && between(smp.map((x) => x && x[1]), 0.5, 15.5) >= 2, smp);
  ok('存好：提示「客製影片打開了：觀眾可以在你的頁面上送需求」，沒有「復原」（再按一次就是復原）', (await m.toastIs('客製影片打開了：觀眾可以在你的頁面上送需求')) && !(await m.run(`return !!document.querySelector('.toast button');`)), await m.toastNow());
  const puts = (await m.sent()).filter(([how, url]) => how === 'PUT' && url === '/api/creator/sales');
  ok('送給後台的只有那一個開關：PUT /api/creator/sales {"custom":true}', puts.length === 1 && puts[0][2] === '{"custom":true}', puts);
  ok('後台存好了；那一列換成「關掉的話：…」、多了「設定 ›」（帶到客製頁）', (await m.api('GET', '/api/creator/sales')).data.sales.custom === true
    && await m.until(`document.querySelector('[data-sale-impact="custom"]').textContent === '關掉的話：頁面上的客製影片卡會拿掉，不能送新的需求' && document.querySelector('[data-sale-go="custom"]').getBoundingClientRect().height >= 44 && !document.querySelector('[data-sale-go="custom"] > div').inert`));

  // 鍵盤：空白鍵切換；重畫之後焦點還在那一列
  await b.sleep(600);
  await m.run(`document.querySelector('#sale-gate').focus(); return true;`);
  await b.key(' ');
  ok('用鍵盤：門檻費那一列按空白鍵就關掉，提示「門檻費關掉了：付過門檻費的人照樣永久能看」', (await m.toastIs('門檻費關掉了：付過門檻費的人照樣永久能看')) && (await m.attr('#sale-gate', 'aria-checked')) === 'false', await m.toastNow());
  await b.sleep(900);
  ok('重畫之後焦點還在門檻費那一列（可以接著按）', (await m.run(`return document.activeElement && document.activeElement.id;`)) === 'sale-gate');
  await b.key(' ');
  ok('再按一次空白鍵：打開，提示列出馬上開賣的方案與門檻費', await m.toastIs('打開之後馬上開賣：銅牌 門檻費 US$60.00、銀牌 門檻費 US$120.00、黃金 門檻費 US$240.00'), await m.toastNow());
  // 長的提示照字數停（段 2 對手檢查：沒有按鈕的提示一律停 2.4 秒，列出每個方案與價錢的看不完）
  await b.sleep(4000);
  ok('列出方案與門檻費的長提示照字數停：4 秒之後還在，還沒開始收', (await m.run(`const t = document.querySelector('.toast'); return !!t && !t.classList.contains('is-out') && t.textContent.startsWith('打開之後馬上開賣：');`)) === true, await m.toastNow());
  await b.sleep(900);

  // 還在存的時候又按一下（按錯了馬上按回去）：第二下不能被吃掉（段 2 對手檢查）。開關照最後一下，存完後台也是最後一下，提示只寫最後的結果
  await m.spy();
  const twiceAt = await m.center('#sale-custom .sprice__name');
  await b.click(twiceAt[0], twiceAt[1]);
  await b.sleep(150);
  await b.click(twiceAt[0], twiceAt[1]);
  await b.sleep(60);
  const quick = await m.run(`const s = document.querySelector('#sale-custom'); return [s.getAttribute('aria-checked'), s.getAttribute('aria-busy')];`);
  ok('很快按兩下「客製影片」（0.15 秒內，第一下還在存）：第二下也有作用，開關馬上換回開著（標著正在存）', quick[0] === 'true' && quick[1] === 'true', quick);
  const settled = await m.until(`!document.querySelector('#sale-custom').hasAttribute('aria-busy')`, 6000);
  const twicePuts = (await m.sent()).filter(([how, url]) => how === 'PUT' && url === '/api/creator/sales').map((x) => x[2]);
  ok('存完：開關開著、後台也開著；照順序送了兩次（先關、再開），提示寫「客製影片打開了…」', settled && (await m.attr('#sale-custom', 'aria-checked')) === 'true' && (await m.api('GET', '/api/creator/sales')).data.sales.custom === true
    && twicePuts.join() === '{"custom":false},{"custom":true}' && await m.toastIs('客製影片打開了：觀眾可以在你的頁面上送需求'), [twicePuts, await m.toastNow()]);
  await b.sleep(900);
  // 上面兩項沒過時（第二下被吃掉，客製影片停在關著）：先用網址打開、重新整理，讓後面的檢查照樣跑（一個問題不蓋掉同一次的其他問題）
  if ((await m.api('GET', '/api/creator/sales')).data.sales.custom !== true) { await m.api('PUT', '/api/creator/sales', { custom: true }); await m.reload(); await m.at('pricing'); await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`); }

  // 存不進去：業主把卡拉停權，按「普通／VIP」→ 彈回原位，提示寫後台的原因
  ok('（業主把卡拉停權）', (await boss('PATCH', `/api/admin/club/creators/${KID}`, { status: 'suspended' })).status === 200);
  const tAt = await m.center('#sale-tiers .sprice__name');
  await b.click(tAt[0], tAt[1]);
  await b.sleep(60);
  const mid = await m.attr('#sale-tiers', 'aria-checked');
  ok('存不進去：開關先換過去，後台說不行就彈回開著，提示寫後台的原因', mid === 'false' && (await m.toastIs('你的創作者身分目前被停權。')) && await m.until(`document.querySelector('#sale-tiers').getAttribute('aria-checked') === 'true' && !document.querySelector('#sale-tiers').hasAttribute('aria-busy')`), [mid, await m.toastNow()]);
  ok('彈回之後：「設定 ›」照樣在（44 高）、說明照樣是「關掉的話：…」', await m.until(`document.querySelector('[data-sale-go="tiers"]').getBoundingClientRect().height >= 44 && document.querySelector('[data-sale-impact="tiers"]').textContent === ${JSON.stringify(IMPACT.tiers)}`));
  ok('（業主恢復卡拉；後台的普通／VIP 照舊開著）', (await boss('PATCH', `/api/admin/club/creators/${KID}`, { status: 'active' })).status === 200 && (await m.api('GET', '/api/creator/sales')).data.sales.tiers === true);
  await b.sleep(1800);

  // 門檻費、訂閱制都關：方案一個都不賣（規格第 3.3 節）
  await m.press('#sale-gate .sprice__name', 1300);
  await m.press('#sale-sub .sprice__name', 300);
  ok('關掉訂閱制：提示「訂閱制關掉了：訂閱中的觀眾照樣用到到期」', await m.toastIs('訂閱制關掉了：訂閱中的觀眾照樣用到到期'), await m.toastNow());
  ok('門檻費、訂閱制都關著：門檻費、普通／VIP、訂閱制的現況都寫「現在沒有任何方案在賣」', await m.until(`['gate', 'tiers', 'sub'].every((k) => document.querySelector('[data-sale-now="' + k + '"]').textContent === '現在沒有任何方案在賣')`), await m.texts('[data-sale-now]'));
  await b.sleep(900);
  await look(m, '收費方式（方案一個都不賣）', true);
  await m.shot('pricing-nothing-on-sale');
  await m.press('#sale-gate .sprice__name', 1300);
  await m.press('#sale-sub .sprice__name', 300);
  ok('打開訂閱制：提示列出馬上開賣的方案與 30 天的價錢', await m.toastIs('打開之後馬上開賣：銅牌 訂閱 US$3.00 / 30 天、銀牌 訂閱 US$6.00 / 30 天、黃金 訂閱 US$12.00 / 30 天'), await m.toastNow());
  await b.sleep(1200);
  // 提示蓋在頁面最底下那一段（段 2 第二輪對手檢查）：這一則在手機 390 是兩行、比最後一列的「設定 ›」（44 高）還高，照字數停 7 秒多。
  // 提示還在的時候：頁面底部多留提示的高度，捲到底時最後一列整列露在提示上面；沒有按鈕的提示不擋手指
  const tEnd = await m.run(`scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 300));
    const t = document.querySelector('.toast:not(.is-out)'); if (!t) return null; const r = t.getBoundingClientRect(), g = document.querySelector('[data-sale-go="sub"] a').getBoundingClientRect();
    return { toast: [Math.round(r.top), Math.round(r.bottom), Math.round(r.height)], go: [Math.round(g.top), Math.round(g.bottom)], dock: Math.round(document.querySelector('#sdock').getBoundingClientRect().top), y: Math.round(scrollY), end: Math.round(document.documentElement.scrollHeight - innerHeight), room: document.body.classList.contains('has-toast') ? getComputedStyle(document.querySelector('.admin')).paddingBottom : '' };`);
  ok('長提示還在、捲到最底下：最後一列的「設定 ›」整列露在提示上面（頁面底部多留了提示的高度；這一則提示比那一列還高）',
    !!tEnd && tEnd.toast[2] > 44 && !!tEnd.room && tEnd.y >= tEnd.end - 1 && tEnd.go[1] <= tEnd.toast[0] && tEnd.toast[1] <= tEnd.dock, tEnd);
  await m.shot('pricing-toast-end', true);
  // 再把「設定 ›」捲到提示正後面，用真的滑鼠按提示的正中間：按到的是底下的「設定 ›」，帶到方案頁
  const under = await m.run(`const t = document.querySelector('.toast:not(.is-out)').getBoundingClientRect(), g = document.querySelector('[data-sale-go="sub"] a').getBoundingClientRect();
    scrollBy({ top: (g.top + g.bottom) / 2 - (t.top + t.bottom) / 2, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 200));
    const t2 = document.querySelector('.toast:not(.is-out)').getBoundingClientRect(), g2 = document.querySelector('[data-sale-go="sub"] a').getBoundingClientRect(), x = Math.round(t2.left + t2.width / 2), y = Math.round((t2.top + t2.bottom) / 2);
    return { x, y, covered: g2.top < t2.bottom - 1 && g2.bottom > t2.top + 1 && x > g2.left && x < g2.right && y > g2.top && y < g2.bottom, pe: getComputedStyle(document.querySelector('.toast:not(.is-out)')).pointerEvents };`);
  await b.click(under.x, under.y);
  ok('「設定 ›」被提示蓋住時按提示的正中間：按到的是「設定 ›」、帶到方案頁，提示還在（沒有按鈕的提示不擋手指）',
    under.covered && under.pe === 'none' && (await m.at('plans')) && (await m.run(`return document.querySelector('.toast:not(.is-out)')?.textContent.startsWith('打開之後馬上開賣：') ?? false;`)) === true, under);
  await m.hash('pricing');
  await m.at('pricing');
  await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`);
  await b.sleep(700);

  // 發佈的頁面沒有方案區塊（規格第 3.4 節）：客製影片那一列寫出來，帶到頁面
  const original = (await m.api('GET', '/api/creator/page')).data;
  const publish = (page) => m.run(`const ed = await (await fetch('/api/creator/page')).json(); let page = ${JSON.stringify(page)}; if (!page) { const x = PageKit.blocksOf(ed.page).find((k) => k.type === 'plans'); page = PageKit.removeBlock(ed.page, x.id); }
    let r = await fetch('/api/creator/page/draft', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page, seq: ed.seq }) }); const dd = await r.json();
    r = await fetch('/api/creator/page/publish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seq: dd.seq }) }); return r.status;`);
  ok('（用後台的網址把發佈的頁面拿掉方案區塊）', (await publish(null)) === 200 && (await m.api('GET', '/api/creator/sales')).data.counts.plansBlock === false);
  await m.reload();
  ok('頁面沒有方案區塊：客製影片那一列寫「你的頁面沒有方案區塊，觀眾看不到客製影片卡」與「到頁面加回來 ›」（帶到頁面）',
    (await m.at('pricing')) && await m.until(`document.querySelector('[data-sale="custom"] .sprice__warn')?.textContent === '你的頁面沒有方案區塊，觀眾看不到客製影片卡'`)
    && (await m.text('[data-sale="custom"] .sprice__fix')) === '到頁面加回來 ›' && (await m.attr('[data-sale="custom"] .sprice__fix', 'href')) === '#/page');
  await b.sleep(700);
  await look(m, '收費方式（頁面沒有方案區塊）', true);
  await m.run(`document.querySelector('[data-sale="custom"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('pricing-no-plans-block');
  ok('（把原本的頁面發佈回去）', (await publish(original.page)) === 200 && (await m.api('GET', '/api/creator/sales')).data.counts.plansBlock === true);
  await m.reload();
  await m.at('pricing');
  await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`);
  ok('方案區塊回來了：那一句不見了', !(await m.run(`return !!document.querySelector('.sprice__warn');`)));
  await b.sleep(600);

  /* ---------- 方案頁 ---------- */
  console.log('\n手機：方案頁');
  await m.press('[data-sale-go="gate"] a', 900);
  ok('按門檻費的「設定 ›」：到方案頁，底部換成「會員」', (await m.at('plans')) && (await m.dockNow()).on.join() === '會員' && await m.until(`document.querySelectorAll('.splan').length === 3`));
  await b.sleep(500);
  const state = () => m.run(`const s = document.querySelector('.sstate'); return s ? { line: s.querySelector('.sstate__text p').textContent, off: [...s.querySelectorAll('.is-off')].map((x) => x.textContent), more: s.querySelector('.sstate__more')?.textContent ?? '', go: s.querySelector('.sstate__go').textContent, href: s.querySelector('.sstate__go').getAttribute('href') } : null;`);
  ok('最上面一行：「門檻費開著 · 訂閱制開著 · 普通／VIP 開著」與「改收費方式 ›」（帶到收費方式頁）', JSON.stringify(await state()) === JSON.stringify({ line: '門檻費開著 · 訂閱制開著 · 普通／VIP 開著', off: [], more: '', go: '改收費方式 ›', href: '#/pricing' }), await state());
  const meta = (id) => m.text(`.splan[data-id="${id}"] .row__meta`);
  ok('方案那一行：「門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天」', (await meta(P.bronze)) === '門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天 · 每週的完整版影片。', await meta(P.bronze));
  await look(m, '方案', true);
  await m.shot('plans');
  const form = (k) => `[data-plan-form="${k}"]`;
  const fields = (k) => m.run(`const f = document.querySelector(${JSON.stringify(form(k))}); return { shown: ['pname', 'month', 'year', 'life', 'buyOff'].filter((n) => f.elements[n].getBoundingClientRect().height > 0).join(), labels: [...f.querySelectorAll('.sfield > span')].map((s) => s.textContent).join('/'), checkbox: f.querySelectorAll('input[type=checkbox]').length, place: f.elements.pname.placeholder, off: [...f.querySelectorAll('.soff')].map((x) => x.textContent) };`);
  await m.press(`[data-plan-edit="${P.bronze}"]`, 900);
  let fl = await fields(P.bronze);
  ok('修改銅牌：三個價錢欄一律顯示（30 天提示「不用訂閱賣就空著」），沒有勾選框；名稱的例子「普通、VIP」',
    fl.shown === 'pname,month,year,life,buyOff' && fl.labels === '名稱/30 天不用訂閱賣就空著/365 天選填/門檻費選填/單片解鎖折扣%，選填/介紹選填' && fl.checkbox === 0 && fl.place === '例如：普通、VIP' && fl.off.length === 0, fl);
  ok('表單展開時只有一顆白色主按鈕', (await m.primaries()) === 1);
  // 只改名字：不送價錢（規格第 7.1 節）
  await m.spy();
  await m.type(`${form(P.bronze)} [name=pname]`, '銅牌會員');
  await m.press(`${form(P.bronze)} button[type=submit]`, 300);
  const patchOf = async () => { const x = (await m.sent()).filter(([how, url]) => how === 'PATCH' && url === '/api/creator/plans/' + P.bronze).pop(); return x ? JSON.parse(x[2]) : null; };
  let sentPlan = await patchOf();
  ok('只改名字：提示「已儲存」；送給後台的沒有價錢（只有 name、about、buyOff）', (await m.toastIs('已儲存')) && JSON.stringify(Object.keys(sentPlan || {}).sort()) === '["about","buyOff","name"]' && sentPlan.name === '銅牌會員', sentPlan);
  await b.sleep(900);
  await m.spy();
  await m.press(`[data-plan-edit="${P.bronze}"]`, 900);
  await m.type(`${form(P.bronze)} [name=pname]`, '銅牌');
  await m.press(`${form(P.bronze)} button[type=submit]`, 300);
  sentPlan = await patchOf();
  const bp = (await m.api('GET', '/api/creator/plans')).data.items.find((p) => p.id === P.bronze) || {};
  ok('改回「銅牌」：一樣不送價錢；後台的價錢沒變', (await m.toastIs('已儲存')) && JSON.stringify(Object.keys(sentPlan || {}).sort()) === '["about","buyOff","name"]'
    && bp.name === '銅牌' && bp.month === 300 && bp.year === 2880 && bp.life === 6000 && bp.sub === true, [sentPlan, bp]);
  await b.sleep(900);
  // 改了價錢：三個價錢一起送，再加 sub（規格第 7.1 節；只送改了的那一欄的話，後台檢查 365 天、門檻費時會拿到舊的組合）
  const bronzeMeta = '門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天 · 每週的完整版影片。';
  await m.spy();
  await m.press(`[data-plan-edit="${P.bronze}"]`, 900);
  await m.type(`${form(P.bronze)} [name=month]`, '3.5');
  await m.press(`${form(P.bronze)} button[type=submit]`, 300);
  sentPlan = await patchOf();
  ok('改銅牌的 30 天價錢（US$3.50）：送給後台的是三個價錢一起，再加 sub（about、buyOff、life、month、name、sub、year）；那一行換成 US$3.50',
    JSON.stringify(Object.keys(sentPlan || {}).sort()) === '["about","buyOff","life","month","name","sub","year"]' && sentPlan.month === 350 && sentPlan.year === 2880 && sentPlan.life === 6000 && sentPlan.sub === true
    && await m.until(`document.querySelector('.splan[data-id="${P.bronze}"] .row__meta')?.textContent.includes('訂閱 US$3.50 / 30 天')`), [sentPlan, await meta(P.bronze)]);
  await b.sleep(900);
  await m.spy();
  await m.press(`[data-plan-edit="${P.bronze}"]`, 900);
  await m.type(`${form(P.bronze)} [name=month]`, '3');
  await m.press(`${form(P.bronze)} button[type=submit]`, 300);
  sentPlan = await patchOf();
  ok('改回 US$3.00：一樣三個一起送；那一行與後台的價錢回到原本的', !!sentPlan && sentPlan.month === 300 && sentPlan.year === 2880 && sentPlan.life === 6000 && sentPlan.sub === true
    && await m.until(`document.querySelector('.splan[data-id="${P.bronze}"] .row__meta')?.textContent === ${JSON.stringify(bronzeMeta)}`) && ((await m.api('GET', '/api/creator/plans')).data.items.find((p) => p.id === P.bronze) || {}).month === 300, [sentPlan, await meta(P.bronze)]);
  await b.sleep(900);
  // 新增只賣門檻費的方案：30 天空著 = sub false；365 天要空、門檻費必填（錯誤指著看得到的那一欄）
  await m.spy();
  await m.press('[data-act="add-plan"]', 900);
  fl = await fields('new');
  ok('新增方案：三個價錢欄一律顯示，沒有勾選框', fl.shown === 'pname,month,year,life,buyOff' && fl.checkbox === 0, fl);
  await m.type(`${form('new')} [name=pname]`, '普通');
  await m.type(`${form('new')} [name=year]`, '28');
  await m.press(`${form('new')} button[type=submit]`, 800);
  const errOf = (k) => m.run(`const e = document.querySelector(${JSON.stringify(form(k) + ' [data-err]')}); return [e.hidden ? '' : e.textContent, document.activeElement && document.activeElement.name];`);
  let er = await errOf('new');
  ok('30 天空著、沒填門檻費：錯誤寫門檻費必填，游標放在「門檻費」', er[0] === '不用訂閱賣時，門檻費一定要填，要在 US$1.00～US$10,000.00 之間。' && er[1] === 'life', er);
  await m.type(`${form('new')} [name=life]`, '50');
  await m.press(`${form('new')} button[type=submit]`, 800);
  er = await errOf('new');
  ok('30 天空著、365 天有填：錯誤寫 365 天要空著，游標放在「365 天」', er[0] === '不用訂閱賣時，365 天的價錢要空著。' && er[1] === 'year', er);
  await m.type(`${form('new')} [name=year]`, '');
  await m.press(`${form('new')} button[type=submit]`, 300);
  const posted = (await m.sent()).filter(([how, url]) => how === 'POST' && url === '/api/creator/plans').map((x) => JSON.parse(x[2])).pop() || {};
  ok('只填門檻費：新增成功；新增一律三個價錢一起送（30 天、365 天是 null）＋ sub false', (await m.toastIs('已新增「普通」')) && posted.month === null && posted.year === null && posted.life === 5000 && posted.sub === false, posted);
  const plainId = ((await m.api('GET', '/api/creator/plans')).data.items.find((p) => p.name === '普通') || {}).id;
  ok('新的方案那一行只寫「門檻費 US$50.00」（沒有 US$0.00 的 30 天）', await m.until(`document.querySelectorAll('.splan').length === 4`) && (await meta(plainId)) === '門檻費 US$50.00', await meta(plainId));
  await b.sleep(600);
  await look(m, '方案（四個）', true);
  // 訂閱制關著
  await m.api('PUT', '/api/creator/sales', { sub: false });
  await m.reload();
  await m.at('plans');
  await m.until(`document.querySelectorAll('.splan').length === 4`);
  let st = await state();
  ok('訂閱制關著：最上面一行「訂閱制關著」標黃', st && st.line === '門檻費開著 · 訂閱制關著 · 普通／VIP 開著' && st.off.join() === '訂閱制關著', st);
  ok('方案那一行：關著的那一種標「（目前關著）」', (await meta(P.bronze)) === '門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天（目前關著） · 每週的完整版影片。', await meta(P.bronze));
  await b.sleep(500);
  await m.press(`[data-plan-edit="${P.bronze}"]`, 900);
  fl = await fields(P.bronze);
  ok('表單：三欄照樣顯示，30 天、365 天的標題旁寫「訂閱制目前關著」', fl.shown === 'pname,month,year,life,buyOff' && fl.off.join() === '訂閱制目前關著,訂閱制目前關著', fl);
  await look(m, '方案（訂閱制關著、表單展開）', true);
  await m.shot('plans-sub-off-form');
  // 門檻費關著：只賣門檻費的「普通」現在不賣
  await m.api('PUT', '/api/creator/sales', { sub: true, gate: false });
  await m.reload();
  await m.at('plans');
  await m.until(`document.querySelectorAll('.splan').length === 4`);
  ok('門檻費關著：「普通」那一行寫「門檻費 US$50.00（目前關著） · 現在不賣」', (await meta(plainId)) === '門檻費 US$50.00（目前關著） · 現在不賣', await meta(plainId));
  await b.sleep(500);
  await m.press(`[data-plan-edit="${plainId}"]`, 900);
  fl = await fields(plainId);
  ok('表單：門檻費的標題旁寫「門檻費目前關著，不會賣」', fl.off.join() === '門檻費目前關著，不會賣', fl);
  // 最後一個方案的表單長在底部五格後面：長完之後要捲上來（段 2 對手檢查；和客製頁的表單同一種做法）
  const planSeen = `(() => { const f = document.querySelector('[data-plan-form="${plainId}"]'), a = document.activeElement, d = document.querySelector('#sdock').getBoundingClientRect().top, s = f.querySelector('button[type=submit]').getBoundingClientRect(); return !!a && a.name === 'pname' && a.getBoundingClientRect().bottom <= d && s.bottom <= d && a.getBoundingClientRect().top >= document.querySelector('#sbar').getBoundingClientRect().bottom; })()`;
  ok('按最後一個方案「普通」的「修改」：表單長完之後捲上來，游標所在的「名稱」與「儲存」都沒有被底部五格擋住', await m.until(planSeen, 3000),
    await m.run(`const f = document.querySelector('[data-plan-form="${plainId}"]'), a = document.activeElement; return { form: Math.round(f.getBoundingClientRect().top), save: Math.round(f.querySelector('button[type=submit]').getBoundingClientRect().bottom), focus: a && a.name, focusBottom: a ? Math.round(a.getBoundingClientRect().bottom) : null, dock: Math.round(document.querySelector('#sdock').getBoundingClientRect().top) };`));
  // 「普通」那一列放到上方那一列底下（拍得到那一行與展開的表單）
  await m.run(`scrollBy({ top: document.querySelector('.splan[data-id="${plainId}"]').getBoundingClientRect().top - 72, behavior: 'instant' }); return true;`);
  await m.shot('plans-gate-off-form');
  // 普通／VIP 關著：只有最低的「銅牌」在賣（後台算的 theOne）
  await m.api('PUT', '/api/creator/sales', { gate: true, tiers: false });
  await m.reload();
  await m.at('plans');
  await m.until(`document.querySelectorAll('.splan').length === 4 && document.querySelector('.sstate__more')`);
  st = await state();
  ok('普通／VIP 關著：多寫「普通／VIP 關著：只有「銅牌」在賣，換順序就換成另一個在賣」', st.more === '普通／VIP 關著：只有「銅牌」在賣，換順序就換成另一個在賣' && st.off.join() === '普通／VIP 關著', st);
  ok('其他方案那一行多寫「分級關著，現在不賣」；銅牌沒有', (await meta(P.silver)).includes('· 分級關著，現在不賣') && (await meta(plainId)).endsWith('分級關著，現在不賣') && !(await meta(P.bronze)).includes('不賣'), [await meta(P.silver), await meta(plainId), await meta(P.bronze)]);
  await b.sleep(500);
  await look(m, '方案（普通／VIP 關著）', true);
  await m.shot('plans-tiers-off');
  await m.api('PUT', '/api/creator/sales', { tiers: true });

  /* ---------- 收費方式頁：幾種開關組合的影響說明（有了只賣門檻費的「普通」之後） ---------- */
  // 段 2 對手檢查：訂閱制、普通／VIP、門檻費關著時，門檻費那一列的數字與訂閱制那一列的句子照現在的開關寫（數字是後台的 gateStop、subStop、gateLeft）
  console.log('\n手機：收費方式（幾種開關組合的影響說明）');
  await m.hash('pricing');
  await m.at('pricing');
  const impactsAt = async (sw) => {
    await m.api('PUT', '/api/creator/sales', sw);
    await m.reload();
    await m.at('pricing');
    await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`);
    return m.run(`return Object.fromEntries([...document.querySelectorAll('.sprice')].map((r) => [r.dataset.sale, r.querySelector('[data-sale-impact]').textContent + '｜' + r.querySelector('[data-sale-now]').textContent]));`);
  };
  let im = await impactsAt({ gate: true, sub: true, tiers: true });
  ok('都開著：門檻費那一列寫關掉會停賣只用門檻費賣的 1 個（普通）', im.gate === '關掉的話：1 個只用門檻費賣的方案會停賣；付過門檻費的人照樣永久能看｜4 個方案有門檻費', im);
  im = await impactsAt({ sub: false });
  ok('訂閱制關著：四個方案都只靠門檻費在賣，門檻費那一列寫關掉會停賣 4 個；訂閱制那一列寫只能用門檻費加入', im.gate === '關掉的話：4 個只用門檻費賣的方案會停賣；付過門檻費的人照樣永久能看｜4 個方案有門檻費'
    && im.sub === '已關掉：1 位訂閱中的觀眾到期後不能續訂，也不能升級；只能用門檻費加入（有設門檻費價錢的方案）｜1 位觀眾訂閱中', im);
  await b.sleep(500);
  await look(m, '收費方式（訂閱制關著）', true);
  await m.shot('pricing-sub-off');
  im = await impactsAt({ sub: true, tiers: false });
  ok('普通／VIP 關著：只有銅牌在賣、靠訂閱也賣得出去，門檻費那一列不寫「會停賣」', im.gate === '關掉的話：付過門檻費的人照樣永久能看｜4 個方案有門檻費', im);
  im = await impactsAt({ tiers: true, gate: false });
  ok('門檻費關著：訂閱制那一列不寫「只能用門檻費加入」，寫關掉之後方案一個都不賣', im.sub === '關掉的話：1 位訂閱中的觀眾到期後不能續訂，也不能升級；方案一個都不賣｜1 位觀眾訂閱中', im);
  im = await impactsAt({ sub: false });
  ok('門檻費、訂閱制都關著：訂閱制那一列寫「方案一個都不賣」，和現況「現在沒有任何方案在賣」一致', im.sub === '已關掉：1 位訂閱中的觀眾到期後不能續訂，也不能升級；方案一個都不賣｜現在沒有任何方案在賣', im);
  await m.api('PUT', '/api/creator/sales', { gate: true, sub: true, tiers: true });

  /* ---------- 客製頁（報價、改報價、婉拒、等確認、沒有可以交付的影片） ---------- */
  console.log('\n手機：客製頁');
  const LONG = '想請你拍一支在漁港散步的影片，大約三分鐘。\n希望是清晨，天剛亮的時候。\n可以的話，最後停在燈塔那裡，鏡頭慢慢拉遠。\n背景音樂不用，只要現場的聲音就好，謝謝你！';
  const TAGS = '<b>粗體</b><img src=x onerror="window.__xss=1">想看夜景';
  const ask = async (body, budget) => (await fan('POST', '/api/fan/custom', { creator: KID, body, ...(budget ? { budget } : {}) })).data.request.id;
  const R1 = await ask(LONG, 3000), R2 = await ask('可以拍一支下雪的影片嗎？'), R3 = await ask(TAGS, 1500);
  ok('（小明送了三個需求）', [R1, R2, R3].every(Boolean));
  await m.hash('home');
  ok('總覽「要注意的事」：「3 個客製請求等你回覆」，帶到客製頁', (await m.at('home')) && await m.until(`document.querySelector('[data-todo="custom-reply"]')`) && (await m.text('[data-todo="custom-reply"] b')) === '3 個客製請求等你回覆' && (await m.attr('[data-todo="custom-reply"]', 'href')) === '#/custom');
  await b.sleep(600);
  await look(m, '總覽（有客製請求）', true);
  await m.shot('home-custom-todo');
  await m.press('[data-todo="custom-reply"]', 900);
  ok('按那一條：到客製頁；「內容」的分段切換多了「客製」', (await m.at('custom')) && JSON.stringify(await m.subNow()) === JSON.stringify({ items: ['影片', '貼文', '客製'], on: '客製' }) && (await m.dockNow()).on.join() === '內容' && await m.until(`document.querySelectorAll('[data-group="pending"] .sreq').length === 3`), await m.subNow());
  await b.sleep(500);
  ok('分組：「等你回覆」3 個；需求、預算照實寫', (await m.text('[data-group="pending"] .shead')) === '等你回覆3' && (await m.text(`[data-req="${R1}"] .row__meta`)).includes('預算 US$30.00') && (await m.text(`[data-req="${R2}"] .row__meta`)).includes('沒寫預算'), await m.texts('.sreq .row__meta'));
  ok('粉絲寫的字一律當純文字放（標籤照字面顯示，不會變成網頁的東西）', (await m.run(`const p = document.querySelector('[data-req="${R3}"] .sreq__body'); return p.textContent === ${JSON.stringify(TAGS)} && p.children.length === 0 && !window.__xss;`)) === true);
  const lh = await m.run(`return parseFloat(getComputedStyle(document.querySelector('.sreq__body')).lineHeight);`);
  const clampH = await m.h(`#req-body-${R1}`);
  ok('長的需求先收成 3 行，有「看全文」', (await m.run(`return document.querySelector('#req-body-${R1}').classList.contains('is-clamped');`)) && clampH <= Math.ceil(lh * 3) + 1 && (await m.text(`[data-req-full="${R1}"]`)) === '看全文', [clampH, lh]);
  await m.press(`[data-req-full="${R1}"]`, 800);
  ok('按「看全文」：整段展開（換行照粉絲寫的），按鈕換成「收起」', !(await m.run(`return document.querySelector('#req-body-${R1}').classList.contains('is-clamped');`)) && (await m.h(`#req-body-${R1}`)) > clampH && (await m.text(`[data-req-full="${R1}"]`)) === '收起');
  ok('設定卡：一句說明、起價（提示 US$5.00～US$10,000.00，空著就照全站最低），自己一顆安靜的「儲存」；整頁沒有白色主按鈕',
    (await m.text('#custom-form [name=cmin]')) !== null && (await m.run(`return document.querySelector('#custom-form [name=cmin]').closest('.sfield').querySelector('i').textContent;`)) === 'US$5.00～US$10,000.00，空著就照全站最低'
    && (await m.run(`return document.querySelector('#custom-form button[type=submit]').className;`)).includes('btn--ghost') && (await m.primaries()) === 0);
  await look(m, '客製', true);
  await m.shot('custom');
  // 設定：起價超出範圍 → 後台的字；改成 20 → 存好，能報的價錢跟著變
  await m.type('#custom-form [name=cnote]', '可以指定情境與服裝');
  await m.type('#custom-form [name=cmin]', '3');
  await m.press('#custom-form button[type=submit]', 800);
  ok('起價填 3：寫後台的原因，游標放在起價', (await m.run(`const e = document.querySelector('#custom-form [data-err]'); return [e.hidden ? '' : e.textContent, document.activeElement.name];`)).join() === '起價要在 US$5.00～US$10,000.00 之間，或空著（照全站最低）。,cmin');
  await m.type('#custom-form [name=cmin]', '20');
  await m.press('#custom-form button[type=submit]', 300);
  const sv = (await m.api('GET', '/api/creator/sales')).data.sales;
  ok('改成 20：提示「客製影片的設定已儲存」；後台存的是說明與 2000 分', (await m.toastIs('客製影片的設定已儲存')) && sv.note === '可以指定情境與服裝' && sv.min === 2000, sv);
  await b.sleep(900);
  // 報價：從那一列長出表單
  await m.sampleStart(`document.querySelector('#req-fold-${R1}').getBoundingClientRect().height`, 1000);
  await m.castOn();
  await m.press(`[data-req-open="quote"][data-id="${R1}"]`, 1100);
  await m.castOff('custom-quote-open');
  const qs = await m.sampleRead(), qFull = await m.h(`#req-fold-${R1}`);
  ok('按「報價」：表單從那一列慢慢長出來（每一格量一次，有中間的高度），游標放在金額', qFull > 100 && between(qs, 1, qFull - 1) >= 2 && (await m.run(`return document.activeElement.name;`)) === 'price', [qs, qFull]);
  ok('金額旁寫出可以填的範圍（照起價）：US$20.00～US$10,000.00；白色主按鈕只有表單裡那一顆「送出報價」', (await m.run(`return document.querySelector('#req-fold-${R1} [name=price]').closest('.sfield').querySelector('i').textContent;`)) === 'US$20.00～US$10,000.00' && (await m.primaries()) === 1 && (await m.text(`#req-fold-${R1} .btn--primary`)) === '送出報價');
  // 這一筆在最下面：表單長出來的地方原本在底部五格後面。長完之後要慢慢捲上來（上面留著「報價」「婉拒」那一排）
  const seen = `(() => { const s = document.querySelector('#req-fold-${R1} button[type=submit]').getBoundingClientRect(), o = document.querySelector('[data-req-open="quote"][data-id="${R1}"]').getBoundingClientRect(); return s.bottom <= document.querySelector('#sdock').getBoundingClientRect().top && o.top >= document.querySelector('#sbar').getBoundingClientRect().bottom; })()`;
  ok('表單長完之後捲上來：「送出報價」沒有被底部五格擋住，「報價」那一排也還看得到', await m.until(seen, 3000), await m.run(`const s = document.querySelector('#req-fold-${R1} button[type=submit]').getBoundingClientRect(), o = document.querySelector('[data-req-open="quote"][data-id="${R1}"]').getBoundingClientRect(); return { submit: Math.round(s.bottom), open: Math.round(o.top), dock: Math.round(document.querySelector('#sdock').getBoundingClientRect().top), scrollY };`));
  await m.type(`#req-fold-${R1} [name=price]`, '10');
  await m.type(`#req-fold-${R1} [name=days]`, '7');
  await m.type(`#req-fold-${R1} [name=note]`, '大約三分鐘，照你寫的情境拍');
  await look(m, '客製（報價的表單）', true);
  await m.shot('custom-quote');
  await m.press(`#req-fold-${R1} button[type=submit]`, 800);
  ok('報價 10（低於起價）：寫後台的原因，游標放在金額', (await m.run(`const e = document.querySelector('#req-fold-${R1} [data-err]'); return [e.hidden ? '' : e.textContent, document.activeElement.name];`)).join() === '報價要在 US$20.00～US$10,000.00 之間。,price');
  await m.type(`#req-fold-${R1} [name=price]`, '50');
  // 搬到「等粉絲付款」的那一筆：每一格量它那一層過場的疊放順序（段 2 對手檢查：卡片底色半透明，和往上補位的卡片交錯時兩張的字疊在一起）
  await m.sampleStart(`[document.documentElement.classList.contains('vt-lift'), getComputedStyle(document.documentElement, '::view-transition-group(sreq-${R1})').zIndex]`, 1500);
  await m.press(`#req-fold-${R1} button[type=submit]`, 300);
  ok('報價 50：提示「已報價 US$50.00，7 天交付：等小明付款」；那一筆換到「等粉絲付款」', (await m.toastIs('已報價 US$50.00，7 天交付：等小明付款')) && await m.until(`document.querySelector('[data-group="quoted"] [data-req="${R1}"]')`) && (await m.text(`[data-req="${R1}"] .state`)) === '等粉絲付款', await m.toastNow());
  // 提示還在的時候就要整張看得到：在底部五格與提示上面、上方那一列下面（不能等提示收掉才算）。
  // 頁面捲到底也一樣（段 2 第二輪對手檢查）：提示還在的時候，頁面底部多留提示佔的高度（studio.css 的 has-toast），最後一筆也捲得到提示上面。
  // （修正前沒有多留：兩行的提示比最後一列還高、最久停 9 秒，捲到底也露不出來，而且擋手指；段 2 第一輪修正寫的「27 像素、約 3 秒」寫少了）
  const rowSeen = (id) => `(() => { const r = document.querySelector('[data-req="${id}"]').getBoundingClientRect(), t = document.querySelector('.toast:not(.is-out)'); if (!t) return false; const lim = Math.min(document.querySelector('#sdock').getBoundingClientRect().top, t.getBoundingClientRect().top); return r.bottom <= lim + 1 && r.top >= document.querySelector('#sbar').getBoundingClientRect().bottom - 1; })()`;
  const rowAt = (id) => m.run(`const r = document.querySelector('[data-req="${id}"]').getBoundingClientRect(), t = document.querySelector('.toast'); return { top: Math.round(r.top), bottom: Math.round(r.bottom), dock: Math.round(document.querySelector('#sdock').getBoundingClientRect().top), toast: t ? [Math.round(t.getBoundingClientRect().top), t.classList.contains('is-out')] : null, y: Math.round(scrollY), end: Math.round(document.documentElement.scrollHeight - innerHeight) };`);
  ok('搬完被底部五格或提示擋住就捲上來：提示還在的時候，那一筆就整張看得到（在底部五格與提示上面、上方那一列下面；頁面捲到底也一樣）', await m.until(rowSeen(R1), 3000),
    await m.run(`const r = document.querySelector('[data-req="${R1}"]').getBoundingClientRect(), t = document.querySelector('.toast'); return { top: Math.round(r.top), bottom: Math.round(r.bottom), dock: Math.round(document.querySelector('#sdock').getBoundingClientRect().top), toast: t ? Math.round(t.getBoundingClientRect().top) : null };`));
  await b.sleep(600);
  const lift = (await m.sampleRead()).filter((x) => x && x[0]), sreqBg = await m.run(`return getComputedStyle(document.querySelector('[data-req="${R1}"]')).backgroundColor;`);
  ok('搬的路上那一筆疊在其他列上面（它那一層過場的 z-index 是 1）；卡片底色不透明（不會和補位的卡片疊出重影）', lift.some((x) => x[1] === '1') && /^rgb\(/.test(sreqBg), [lift.slice(0, 4), sreqBg]);
  // 說明行每一段不從中間斷開（段 2 第二輪對手檢查：原本只看這一筆現在的樣子，它剛好不在換行的位置，拿掉不斷開的樣式也照樣過）：
  // 這一頁每一段都設了不斷開、現在都是一行；再把這一筆的說明行從原本的寬度每次縮 2 像素、縮到 40，每一種寬度每一段的字都還在同一行（量完放回原本的寬度）。
  // 「同一行」看一段的每一塊（getClientRects，有寬度的）是不是在同一個高度：窄到一段自己都放不下時，字超出、被切掉加「…」，
  // 瀏覽器會把那一段量成同一行上的好幾塊（fix-s2b/repro/diag.txt 量過：換成不加「…」就只有一塊），那不是斷開
  const segs = await m.run(`const all = [...document.querySelectorAll('.sreq__seg')], meta = document.querySelector('[data-req="${R1}"] .row__meta'), mine = [...meta.querySelectorAll('.sreq__seg')];
    const tops = (x) => [...x.getClientRects()].filter((r) => r.width > 0.5).map((r) => Math.round(r.top)), one = (x) => new Set(tops(x)).size === 1, bad = [], w0 = meta.style.width;
    const full = Math.ceil(meta.getBoundingClientRect().width);
    for (let w = full; w >= 40; w -= 2) { meta.style.width = w + 'px'; for (const x of mine) if (!one(x)) bad.push([w, x.textContent, tops(x)]); }
    meta.style.width = w0;
    return { n: all.length, nowrap: all.filter((x) => getComputedStyle(x).whiteSpace === 'nowrap').length, oneLine: all.filter(one).length, mine: mine.map((x) => x.textContent), full, bad: bad.slice(0, 6) };`);
  ok('說明行每一段不從中間斷開：這一頁每一段都設了不斷開、都是一行；「說好 7 天交付」那一筆的說明行縮到每一種寬度（到 40）都不斷開（手機 390）',
    segs.n > 0 && segs.nowrap === segs.n && segs.oneLine === segs.n && segs.mine.includes('說好 7 天交付') && segs.full >= 200 && segs.bad.length === 0, segs);
  const reqOf = async (id) => (await m.api('GET', '/api/creator/custom?limit=200')).data.items.find((r) => r.id === id);
  let r1 = await reqOf(R1);
  ok('後台：已報價 5000 分、7 天', r1.status === 'quoted' && r1.price === 5000 && r1.days === 7, r1);
  await b.sleep(900);
  ok('還沒開付款單：可以「改報價」、「婉拒」', (await m.texts(`[data-req="${R1}"] .sreq__acts .btn`)).join() === '改報價,婉拒');
  await m.press(`[data-req-open="quote"][data-id="${R1}"]`, 900);
  ok('改報價：金額帶著原本的 50，按鈕寫「送出新的報價」', (await m.run(`return document.querySelector('#req-fold-${R1} [name=price]').value;`)) === '50' && (await m.text(`#req-fold-${R1} .btn--primary`)) === '送出新的報價');
  await m.type(`#req-fold-${R1} [name=price]`, '60');
  await m.press(`#req-fold-${R1} button[type=submit]`, 300);
  ok('改成 60：提示「已改報價 US$60.00，7 天交付：等小明付款」', (await m.toastIs('已改報價 US$60.00，7 天交付：等小明付款')) && (await reqOf(R1)).price === 6000, await m.toastNow());
  await b.sleep(900);
  // 婉拒：原因必填；按兩次（第一下變紅、寫出後果）
  await m.press(`[data-req-open="decline"][data-id="${R2}"]`, 900);
  await m.press(`#req-fold-${R2} button[type=submit]`, 800);
  ok('婉拒沒寫原因：「婉拒要寫原因（粉絲看得到）。」，按鈕沒有變紅', (await m.run(`const e = document.querySelector('#req-fold-${R2} [data-err]'); return e.hidden ? '' : e.textContent;`)) === '婉拒要寫原因（粉絲看得到）。' && !(await m.run(`return document.querySelector('#req-fold-${R2} button[type=submit]').classList.contains('is-armed');`)));
  await m.type(`#req-fold-${R2} [name=reason]`, '這個題材我不拍，謝謝你');
  await m.sampleStart(`document.querySelector('#req-warn-${R2}').getBoundingClientRect().height`, 900);
  await m.press(`#req-fold-${R2} button[type=submit]`, 900);
  const ws = await m.sampleRead();
  // 按鈕不在了（按一下就送出）：回 null，下面那一項照樣判沒過，後面的項目照跑（段 2 對手檢查）
  const armed = await m.run(`const btn = document.querySelector('#req-fold-${R2} button[type=submit]'); if (!btn) return null; return { armed: btn.classList.contains('is-armed'), text: btn.textContent, bg: getComputedStyle(btn).backgroundColor, warn: document.querySelector('#req-warn-${R2}').textContent.trim(), h: Math.round(document.querySelector('#req-warn-${R2}').getBoundingClientRect().height) };`);
  ok('按第一下：按鈕變紅、寫「再按一次婉拒」，後果那一句慢慢展開：「婉拒之後這個請求就結束了，不能再報價；粉絲會看到原因」',
    !!armed && armed.armed && armed.text === '再按一次婉拒' && armed.bg === 'rgba(255, 69, 58, 0.16)' && armed.warn === '婉拒之後這個請求就結束了，不能再報價；粉絲會看到原因' && armed.h > 20 && between(ws, 1, armed.h - 1) >= 2, [armed, ws]);
  ok('第一下還沒送：後台的請求還是等你回覆', (await reqOf(R2)).status === 'pending');
  await look(m, '客製（婉拒按了第一下）', true);
  await m.shot('custom-decline-armed');
  await m.vtSpy();
  if (armed) await m.press(`#req-fold-${R2} button[type=submit]`, 300);
  ok('再按一次：提示「已婉拒小明的請求，他會看到原因」；那一筆收進「已結束」', (await m.toastIs('已婉拒小明的請求，他會看到原因')) && await m.until(`!document.querySelector('[data-group="pending"] [data-req="${R2}"]') && document.querySelector('[data-group="ended"] [data-req="${R2}"]')`) && (await reqOf(R2)).status === 'declined', await m.toastNow());
  // 收進收著的「已結束」：那一筆淡出並縮小（段 2 對手檢查：舊的樣子被藏起來、新的在收著的那一格裡是透明的，一格之內就整個不見）
  await b.sleep(300);
  const declineVt = await m.vts();
  ok('收進收著的「已結束」的那一筆淡出並縮小（過場裡有它舊的樣子、用 vt-out），不是一格之內就不見；收著的那一組裡每一筆都沒有過場的名字',
    declineVt.some((n) => n.includes(`::view-transition-old(sreq-${R2}) vt-out`)) && !declineVt.some((n) => n.some((x) => x.startsWith(`::view-transition-new(sreq-${R2})`)))
    && (await m.run(`const l = [...document.querySelectorAll('#req-ended .sreq')]; return l.length > 0 && l.every((el) => getComputedStyle(el).viewTransitionName === 'none');`)) === true, declineVt);
  await b.sleep(600);
  // 粉絲開了付款單、按了「我已付款」：等業主確認，不能改報價、婉拒
  const o1 = (await fan('POST', '/api/fan/orders', { kind: 'custom', request: R1, method: 'usdt-trc20', idem: idem('r1') })).data.order;
  ok('（小明開了付款單、按了「我已付款」）', !!o1 && (await fan('POST', `/api/fan/orders/${o1.id}/paid`, { ref: '檢查' })).status === 200);
  await m.reload();
  await m.at('custom');
  ok('粉絲已付款、等業主確認：寫「粉絲已付款，等業主確認」，沒有改報價、婉拒', await m.until(`document.querySelector('[data-req="${R1}"] .state')?.textContent === '粉絲已付款，等業主確認'`) && !(await m.run(`return !!document.querySelector('[data-req="${R1}"] .sreq__acts');`)));
  await b.sleep(500);
  await m.run(`document.querySelector('[data-req="${R1}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('custom-claimed');
  ok('（業主確認收款）', (await boss('POST', `/api/admin/club/orders/${o1.id}/confirm`, { note: '檢查' })).status === 200);
  await m.reload();
  await m.at('custom');
  ok('業主確認之後：換到「要交付」，只有「交付」', await m.until(`document.querySelector('[data-group="paid"] [data-req="${R1}"]')`) && (await m.texts(`[data-req="${R1}"] .sreq__acts .btn`)).join() === '交付' && (await m.text(`[data-req="${R1}"] .state`)) === '要交付');
  // 總覽「要注意的事」也多一條要交付的（規格第 7.1 節）
  await m.hash('home');
  ok('總覽「要注意的事」：「1 支客製影片要交付」（帶到客製頁）', (await m.at('home')) && await m.until(`document.querySelector('[data-todo="custom-deliver"]')`) && (await m.text('[data-todo="custom-deliver"] b')) === '1 支客製影片要交付' && (await m.attr('[data-todo="custom-deliver"]', 'href')) === '#/custom', await m.texts('.stodo'));
  await b.sleep(500);
  await m.hash('custom');
  await m.at('custom');
  await m.until(`document.querySelector('[data-group="paid"] [data-req="${R1}"]')`);
  await b.sleep(500);
  await m.press(`[data-req-open="deliver"][data-id="${R1}"]`, 1000);
  ok('沒有可以交付的影片：照規格寫那一句，帶到影片頁', await m.until(`document.querySelector('#req-fold-${R1} .sreq__none')`)
    && (await m.text(`#req-fold-${R1} .sreq__none .lead`)) === '還沒有可以交付的影片。影片要先由業主上傳、指定給你（放成草稿，或在影片頁設成客製專屬），之後會出現在這裡。' && (await m.attr(`#req-fold-${R1} .sreq__none a`, 'href')) === '#/videos');
  await look(m, '客製（沒有可以交付的影片）', true);
  await m.run(`document.querySelector('[data-req="${R1}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('custom-deliver-none');
  await m.press(`#req-fold-${R1} [data-req-cancel]`, 700);
  const closed = await m.run(`const f = document.querySelector('#req-fold-${R1}'), b = document.querySelector('[data-req-open="deliver"][data-id="${R1}"]'); return { h: Math.round(f.getBoundingClientRect().height), cls: f.className, inert: f.firstElementChild.inert, open: b.getAttribute('aria-expanded'), focus: document.activeElement === b };`);
  ok('按「取消」：表單收起來，焦點回到「交付」', closed.h === 0 && closed.inert && closed.open === 'false' && closed.focus, closed);

  /* ---------- 影片頁 ---------- */
  console.log('\n手機：影片頁');
  await m.press('#ssub .seg__item[data-value="videos"]', 900);
  ok('到影片頁：六支影片，每一支五個選項（公開、登入會員、某方案以上、單片解鎖、客製專屬）', (await m.at('videos')) && await m.until(`document.querySelectorAll('.svideo').length === 6`) && (await m.texts(`[data-vid="${V.a01}"] .seg__item`)).join() === '公開,登入會員,某方案以上,單片解鎖,客製專屬');
  await b.sleep(600);
  const segFit = await m.run(`return [...document.querySelectorAll('.svideo')].map((r) => { const c = r.getBoundingClientRect(); return [...r.querySelectorAll('.seg__item')].map((x) => { const q = x.getBoundingClientRect(); return q.left >= c.left - 0.5 && q.right <= c.right + 0.5 && q.width >= 44 && q.height >= 44 && x.scrollWidth <= x.clientWidth + 1 ? '' : x.textContent + ' ' + Math.round(q.width) + '×' + Math.round(q.height); }).filter(Boolean); }).flat();`);
  ok('390 寬：五個選項都放得下（在卡片裡、每格至少 44×44、字沒有被切掉）', segFit.length === 0, segFit);
  ok('單片解鎖開著：最上面沒有「單片解鎖關著」那一行', !(await m.run(`return !!document.querySelector('.sstate');`)));
  await look(m, '影片', true);
  await m.shot('videos');
  await m.press(`[data-vid="${V.a02}"] .seg__item[data-value="custom"]`, 300);
  ok('登入會員的那一支選「客製專屬」：提示「…只有買到它的人看得到（現在誰都看不到）」', (await m.toastIs('「山上的雲海，等了三小時」：只有買到它的人看得到（現在誰都看不到）')) && ((await m.api('GET', '/api/creator/videos')).data.items.find((v) => v.id === V.a02) || {}).visibility === 'custom', await m.toastNow());
  await b.sleep(900);
  // 有人正在買的影片不能改成客製專屬：照後台的字寫，切換鈕回到原本的
  await m.api('PATCH', '/api/creator/videos/' + V.a01, { visibility: 'paid', price: 250 });
  ok('（a01 改成單片解鎖 US$2.50，小明開了一張單片解鎖的付款單）', (await fan('POST', '/api/fan/orders', { kind: 'video', video: V.a01, method: 'usdt-trc20', idem: idem('a01') })).status === 200);
  await m.reload();
  await m.at('videos');
  await m.until(`document.querySelector('[data-vid="${V.a01}"] .seg__item.is-on')?.dataset.value === 'paid'`);
  await b.sleep(600);
  // 客製專屬的影片不在公開的片庫清單裡：小圖改用片庫清單給創作者本人的那一份（customs，和管理端同一個來源；段 2 對手檢查）
  ok('重新載入之後，每一支都有小圖：客製專屬的「山上的雲海」也有（不是只有底片圖示）', (await m.run(`return [...document.querySelectorAll('.svideo')].every((r) => !!r.querySelector('.mini img')?.getAttribute('src')) && !!document.querySelector('[data-vid="${V.a02}"] .mini img');`)) === true,
    await m.run(`return [...document.querySelectorAll('.svideo')].map((r) => [r.dataset.vid, r.querySelector('.seg__item.is-on')?.dataset.value, r.querySelector('.mini img')?.getAttribute('src') ?? null]);`));
  await m.press(`[data-vid="${V.a01}"] .seg__item[data-value="custom"]`, 300);
  ok('有人正在買的那一支選「客製專屬」：提示照後台的字寫，切換鈕回到「單片解鎖」', (await m.toastIs('這支影片已經有人買過或正在買，不能改成客製專屬。')) && await m.until(`document.querySelector('[data-vid="${V.a01}"] .seg__item.is-on')?.dataset.value === 'paid'`) && ((await m.api('GET', '/api/creator/videos')).data.items.find((v) => v.id === V.a01) || {}).visibility === 'paid', await m.toastNow());
  await b.sleep(900);
  // 單片解鎖關著：最上面一行；沒用單片解鎖的影片不放這個選項
  await m.api('PUT', '/api/creator/sales', { single: false });
  await m.reload();
  await m.at('videos');
  ok('單片解鎖關著：最上面寫「單片解鎖關著：只能單片解鎖的 1 支影片，沒買過的人看不到」與「改收費方式 ›」', await m.until(`document.querySelector('.sstate')`) && (await m.text('.sstate__text')) === '單片解鎖關著：只能單片解鎖的 1 支影片，沒買過的人看不到' && (await m.attr('.sstate__go', 'href')) === '#/pricing');
  ok('沒用單片解鎖的影片不放「單片解鎖」；已經是單片解鎖的那一支照樣放', (await m.texts(`[data-vid="${V.a03}"] .seg__item`)).join() === '公開,登入會員,某方案以上,客製專屬' && (await m.texts(`[data-vid="${V.a01}"] .seg__item`)).join() === '公開,登入會員,某方案以上,單片解鎖,客製專屬');
  await b.sleep(500);
  await look(m, '影片（單片解鎖關著）', true);
  await m.run(`document.querySelector('[data-vid="${V.a01}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('videos-single-off-rows');
  await m.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await m.shot('videos-single-off');
  await m.api('PUT', '/api/creator/sales', { single: true });

  /* ---------- 客製頁：交付（按兩次） ---------- */
  console.log('\n手機：交付');
  await m.hash('custom');
  await m.at('custom');
  await m.until(`document.querySelector('[data-group="paid"] [data-req="${R1}"]')`);
  await b.sleep(600);
  await m.press(`[data-req-open="deliver"][data-id="${R1}"]`, 1000);
  ok('交付的表單：可以交付的是剛設成客製專屬的那一支（小圖、片名、狀態），寫出說好的天數', await m.until(`document.querySelectorAll('#req-fold-${R1} .sdeliv__item').length === 1`)
    && (await m.text(`#req-fold-${R1} .sdeliv__name`)) === '山上的雲海，等了三小時客製專屬' && (await m.text(`#req-fold-${R1} legend`)) === '挑一支要交付的影片（說好 7 天交付）' && (await m.h(`#req-fold-${R1} .sdeliv__item`)) >= 44, await m.text(`#req-fold-${R1}`));
  await m.press(`#req-fold-${R1} button[type=submit]`, 800);
  ok('沒挑影片就按「交付」：「請挑一支要交付的影片。」，按鈕沒有變紅', (await m.run(`const e = document.querySelector('#req-fold-${R1} [data-err]'); return e.hidden ? '' : e.textContent;`)) === '請挑一支要交付的影片。' && !(await m.run(`return document.querySelector('#req-fold-${R1} button[type=submit]').classList.contains('is-armed');`)));
  await m.press(`#req-fold-${R1} .sdeliv__item`, 700);
  ok('按那一條（整條都能按）：選起來，右邊出現勾', (await m.run(`return document.querySelector('#req-fold-${R1} input[name=video]').checked && getComputedStyle(document.querySelector('#req-fold-${R1} .sdeliv__tick')).opacity === '1';`)) === true);
  // 「一句話」寫帶標籤的字（交付之後在「交付時說」那一格照字面顯示，最後面一起看）
  const DNOTE = '<b>謝謝</b><img src=x onerror="window.__xss=6">';
  await m.type(`#req-fold-${R1} [name=note]`, DNOTE);
  await m.press(`#req-fold-${R1} button[type=submit]`, 900);
  // 按鈕不在了（按一下就送出）：回 null，下面那一項照樣判沒過；已經送出就不按第二下，後面的項目照跑（段 2 對手檢查）
  const darmed = await m.run(`const btn = document.querySelector('#req-fold-${R1} button[type=submit]'); if (!btn) return null; return { armed: btn.classList.contains('is-armed'), text: btn.textContent, warn: document.querySelector('#req-warn-${R1}').textContent.trim(), h: Math.round(document.querySelector('#req-warn-${R1}').getBoundingClientRect().height) };`);
  ok('按第一下：按鈕變紅、寫「再按一次交付」，寫出後果「交付之後這支影片只有 小明 看得到，之後不能改公開程度」', !!darmed && darmed.armed && darmed.text === '再按一次交付' && darmed.warn === '交付之後這支影片只有 小明 看得到，之後不能改公開程度' && darmed.h > 20, darmed);
  ok('第一下還沒送：後台的請求還是要交付', (await reqOf(R1)).status === 'paid');
  await look(m, '客製（交付按了第一下）', true);
  await m.shot('custom-deliver-armed');
  await m.vtSpy();
  if (darmed) await m.press(`#req-fold-${R1} button[type=submit]`, 300);
  r1 = null;
  ok('再按一次：提示「已交付給小明：只有他看得到這支影片」；那一筆收進「已結束」', (await m.toastIs('已交付給小明：只有他看得到這支影片')) && await m.until(`document.querySelector('[data-group="ended"] [data-req="${R1}"]')`) && ((r1 = await reqOf(R1)) || {}).status === 'delivered' && r1.video.id === V.a02, [await m.toastNow(), r1]);
  // 收進收著的「已結束」：那一筆淡出並縮小；「已結束」那一行（字和數字）移過去，不是兩行在不同高度疊著淡入淡出（段 2 對手檢查）
  await b.sleep(300);
  const deliverVt = await m.vts();
  ok('交付的那一筆也是淡出並縮小（不是一格之內就不見）；「已結束」那一行跟著形變過去', deliverVt.some((n) => n.includes(`::view-transition-old(sreq-${R1}) vt-out`) && n.some((x) => x.startsWith('::view-transition-group(sreqs-ended)')))
    && !deliverVt.some((n) => n.some((x) => x.startsWith(`::view-transition-new(sreq-${R1})`))), deliverVt);
  await b.sleep(600);
  await m.press('#ssub .seg__item[data-value="videos"]', 900);
  await m.until(`document.querySelectorAll('.svideo').length === 6`);
  await b.sleep(500);
  const lock = await m.run(`const r = document.querySelector('[data-vid="${V.a02}"]'); return { locked: r.classList.contains('is-locked'), note: r.querySelector('.svideo__lock')?.textContent, off: [...r.querySelectorAll('.seg__item')].every((x) => x.disabled), on: r.querySelector('.seg__item.is-on')?.dataset.value };`);
  ok('影片頁：交付的那一支寫「客製：給 小明 · 交付之後不能改」，整排切換鈕停用', lock.locked && lock.note === '客製：給 小明 · 交付之後不能改' && lock.off && lock.on === 'custom', lock);
  await look(m, '影片（有交付的客製影片）', true);
  await m.run(`document.querySelector('[data-vid="${V.a02}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('videos-delivered');

  /* ---------- 已退款（業主標的）：收入照樣列出、不算進四格 ---------- */
  console.log('\n手機：已退款、已結束、等級、總覽');
  const R4 = await ask('請幫我拍一支海邊的日落，十分鐘左右。');
  ok('（小明再送一個需求，卡拉報價 US$20.00）', (await m.api('POST', `/api/creator/custom/${R4}/quote`, { price: 2000, days: 3 })).status === 200);
  const o4 = (await fan('POST', '/api/fan/orders', { kind: 'custom', request: R4, method: 'usdt-trc20', idem: idem('r4') })).data.order;
  await fan('POST', `/api/fan/orders/${o4.id}/paid`, { ref: '檢查' });
  const paidBefore = (await m.api('GET', '/api/creator/earnings')).data.points;
  ok('（業主確認收款，再標成已退款）', (await boss('POST', `/api/admin/club/orders/${o4.id}/confirm`, { note: '檢查' })).status === 200 && (await boss('POST', `/api/admin/club/orders/${o4.id}/refund`, { note: '做不出來，已在網站外退款' })).status === 200);
  await m.hash('earnings');
  await m.at('earnings');
  ok('收入：那一筆照樣列出、右邊寫「已退款」、金額劃掉', await m.until(`document.querySelector('.sfan.is-void')`) && (await m.text('.sfan.is-void .count')) === '已退款' && (await m.text('.sfan.is-void .chip')) === 'US$20.00' && (await m.run(`return getComputedStyle(document.querySelector('.sfan.is-void .chip')).textDecorationLine;`)) === 'line-through');
  ok('「觀眾付的錢」不算已退款的那一筆（和確認收款之前一樣）', (await m.text('.smoney__item b')) === `US$${(paidBefore / 100).toFixed(2)}`, [await m.text('.smoney__item b'), paidBefore]);
  const kinds = await m.texts('.sfans .sfan .row__title');
  ok('收入的種類照新的名稱寫：「銅牌（訂閱 30 天）」「客製影片」；沒有舊的「（30 天）」', kinds.includes('銅牌（訂閱 30 天）') && kinds.filter((k) => k === '客製影片').length === 2, kinds);
  await b.sleep(500);
  await look(m, '收入（有已退款）', true);
  await m.run(`document.querySelector('.sfan.is-void').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.shot('earnings-refund');
  await m.hash('custom');
  await m.at('custom');
  await m.until(`document.querySelector('[data-group="ended"] .sreqs__toggle')`);
  await b.sleep(600);
  ok('「已結束」3 個，收著', (await m.text('[data-group="ended"] .sreqs__toggle')) === '已結束3' && (await m.h('#req-ended')) === 0 && (await m.attr('[data-group="ended"] .sreqs__toggle', 'aria-expanded')) === 'false');
  await m.sampleStart(`document.querySelector('#req-ended').getBoundingClientRect().height`, 900);
  await m.press('[data-group="ended"] .sreqs__toggle', 1000);
  const es = await m.sampleRead(), eh = await m.h('#req-ended');
  const ended = await m.run(`return [...document.querySelectorAll('#req-ended .sreq')].map((r) => [r.querySelector('.state').textContent, [...r.querySelectorAll('.sreq__notes div')].map((x) => x.textContent).join('|')]);`);
  ok('按「已結束」：慢慢展開；已交付、已婉拒、已退款各寫出原因或交付的影片', eh > 100 && between(es, 1, eh - 1) >= 2 && ended.some(([s, n]) => s === '已婉拒' && n === '婉拒的原因這個題材我不拍，謝謝你')
    && ended.some(([s, n]) => s === '已退款' && n.includes('退款的原因做不出來，已在網站外退款')) && ended.some(([s, n]) => s === '已交付' && n.includes('交付的影片「山上的雲海，等了三小時」')), [ended, es, eh]);
  ok('展開之後，「已結束」的每一筆才有自己的過場名字（之後搬動、收起來才形變得到）', (await m.run(`const l = [...document.querySelectorAll('#req-ended .sreq')]; return l.length === 3 && l.every((el) => getComputedStyle(el).viewTransitionName === 'sreq-' + el.dataset.req);`)) === true);
  await look(m, '客製（已結束展開）', true);
  // 「已結束」那一行放到上方那一列底下（拍得到展開的那幾筆）
  await m.run(`scrollBy({ top: document.querySelector('[data-group="ended"] .sreqs__toggle').getBoundingClientRect().top - 72, behavior: 'instant' }); return true;`);
  await m.shot('custom-ended');
  // 客製影片關著、但還有請求：客製頁照樣開，最上面一行寫關著與「改收費方式 ›」（規格第 7.1 節）
  await m.api('PUT', '/api/creator/sales', { custom: false });
  await m.reload();
  await m.at('custom');
  ok('客製影片關著、還有請求：#/custom 照樣是客製頁，最上面寫「客製影片關著：觀眾不能送新的需求；進行中的照常處理」與「改收費方式 ›」（帶到收費方式頁）',
    await m.until(`document.querySelector('.sstate') && document.querySelector('.sreq')`) && (await m.text('.sstate__text')) === '客製影片關著：觀眾不能送新的需求；進行中的照常處理'
    && (await m.text('.sstate__go')) === '改收費方式 ›' && (await m.attr('.sstate__go', 'href')) === '#/pricing', await m.text('#view'));
  await b.sleep(500);
  await look(m, '客製（客製影片關著、還有請求）', true);
  await m.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await m.shot('custom-off');
  await m.api('PUT', '/api/creator/sales', { custom: true });
  await m.hash('levels');
  ok('等級頁：「門檻」改叫「升級分數」（畫面上沒有「門檻」兩個字）', (await m.at('levels')) && (await m.text('#view .head .note')) === '用全站的升級分數' && !(await m.run(`return document.querySelector('#view').innerText;`)).includes('門檻') && (await m.attr('[name=th0]', 'aria-label')) === '第 1 級的升級分數');
  await b.sleep(500);
  await look(m, '等級', true);
  await m.shot('levels');
  // 總覽：還有一個等你回覆（R3）；門檻費或訂閱制開著、卻一個方案都不賣時，「方案現在沒有在賣」
  const all = [P.bronze, P.silver, P.gold, plainId];
  for (const id of all) await m.api('PATCH', '/api/creator/plans/' + id, { status: 'retired' });
  await m.hash('home');
  await m.at('home');
  ok('總覽：「1 個客製請求等你回覆」；方案都停售了：「方案現在沒有在賣」（帶到方案頁）', await m.until(`document.querySelector('[data-todo="custom-reply"]') && document.querySelector('[data-todo="plans"]')`)
    && (await m.text('[data-todo="custom-reply"] b')) === '1 個客製請求等你回覆' && (await m.text('[data-todo="plans"] b')) === '方案現在沒有在賣' && (await m.attr('[data-todo="plans"]', 'href')) === '#/plans' && !(await m.run(`return !!document.querySelector('[data-todo="custom-deliver"]');`)), await m.texts('.stodo'));
  await b.sleep(500);
  await look(m, '總覽（方案都停售）', true);
  await m.shot('home-todos');
  // 門檻費、訂閱制都關著：方案一個都不賣是自己選的，不提醒（規格第 7.1 節）
  await m.api('PUT', '/api/creator/sales', { gate: false, sub: false });
  await m.reload();
  await m.at('home');
  await m.until(`document.querySelector('[data-todo="custom-reply"]')`);
  await b.sleep(600);
  ok('門檻費、訂閱制都關著（方案也都停售）：總覽不提「方案現在沒有在賣」', !(await m.run(`return !!document.querySelector('[data-todo="plans"]');`)) && !!(await m.run(`return document.querySelector('[data-todo="custom-reply"]');`)), await m.texts('.stodo'));
  await m.api('PUT', '/api/creator/sales', { gate: true, sub: true });
  for (const id of all) await m.api('PATCH', '/api/creator/plans/' + id, { status: 'active' });

  // 影片都不用付費就能看：總覽提醒「影片都還沒設定方案或單片解鎖」；單片解鎖關著時不提「單片解鎖」（規格第 7.1 節）
  const vidsWas = (await m.api('GET', '/api/creator/videos')).data.items.filter((v) => v.visibility !== 'custom');
  const toPublic = [];
  for (const v of vidsWas) toPublic.push((await m.api('PATCH', '/api/creator/videos/' + v.id, { visibility: 'public' })).status);
  await m.reload();
  await m.at('home');
  ok('（影片都改成公開）總覽：「影片都還沒設定方案或單片解鎖」', toPublic.every((s) => s === 200) && await m.until(`document.querySelector('[data-todo="videos"]')`) && (await m.text('[data-todo="videos"] b')) === '影片都還沒設定方案或單片解鎖', [toPublic, await m.texts('.stodo')]);
  await m.api('PUT', '/api/creator/sales', { single: false });
  await m.reload();
  await m.at('home');
  ok('單片解鎖關著：那一條只寫「影片都還沒設定方案」（不提單片解鎖）', await m.until(`document.querySelector('[data-todo="videos"]')`) && (await m.text('[data-todo="videos"] b')) === '影片都還沒設定方案', await m.texts('.stodo'));
  await m.api('PUT', '/api/creator/sales', { single: true });
  const backVis = [];
  for (const v of vidsWas) backVis.push((await m.api('PATCH', '/api/creator/videos/' + v.id, { visibility: v.visibility, minPlan: v.minPlan, price: v.price })).status);
  const vidsNow = (await m.api('GET', '/api/creator/videos')).data.items.filter((v) => v.visibility !== 'custom');
  ok('（影片的公開程度、方案、價錢改回原本的）', backVis.every((s) => s === 200) && JSON.stringify(vidsNow.map((v) => [v.id, v.visibility, v.minPlan, v.price])) === JSON.stringify(vidsWas.map((v) => [v.id, v.visibility, v.minPlan, v.price])), [backVis, vidsNow]);

  // 使用者打的字一律當純文字放（段 2 對手檢查：之前只測了需求內文）：暱稱、你的說明、婉拒的原因、退款的原因、交付時說、客製設定的一句說明
  const NICK = '<b>阿</b><i>強</i>';   // 暱稱最多 16 字
  const QNOTE = '<b>大約</b>三分鐘<img src=x onerror="window.__xss=2">', RNOTE = '<i>不拍</i><img src=x onerror="window.__xss=3">', FNOTE = '<b>退款</b><img src=x onerror="window.__xss=4">';
  const CNOTE = '"><img src=x onerror="window.__xss=5">可以指定情境';
  const tagFan = person(BASE);
  const tagAsk = async (body) => (await tagFan('POST', '/api/fan/custom', { creator: KID, body })).data.request.id;
  ok('（暱稱帶標籤的粉絲註冊）', (await tagFan('POST', '/api/auth/register', { email: 'tags@demo.test', name: NICK, password: DEMO.password })).status === 200);
  const R5 = await tagAsk('想看漁港的黃昏。');
  const q5 = (await m.api('POST', `/api/creator/custom/${R5}/quote`, { price: 2000, days: 3, note: QNOTE })).status;
  const R6 = await tagAsk('想看山上的星空。');
  const d6 = (await m.api('POST', `/api/creator/custom/${R6}/decline`, { reason: RNOTE })).status;
  const R7 = await tagAsk('想看下雨的街道。');
  const q7 = (await m.api('POST', `/api/creator/custom/${R7}/quote`, { price: 2000, days: 3 })).status;
  const o7 = (await tagFan('POST', '/api/fan/orders', { kind: 'custom', request: R7, method: 'usdt-trc20', idem: idem('r7') })).data.order;
  ok('（卡拉報價（說明帶標籤）、婉拒（原因帶標籤）；另一個付款、業主確認之後標成已退款（原因帶標籤）；客製設定的一句說明帶標籤與引號）',
    q5 === 200 && d6 === 200 && q7 === 200 && !!o7 && (await tagFan('POST', `/api/fan/orders/${o7.id}/paid`, { ref: '檢查' })).status === 200
    && (await boss('POST', `/api/admin/club/orders/${o7.id}/confirm`, { note: '檢查' })).status === 200 && (await boss('POST', `/api/admin/club/orders/${o7.id}/refund`, { note: FNOTE })).status === 200
    && (await m.api('PUT', '/api/creator/sales', { note: CNOTE })).status === 200, [q5, d6, q7, o7]);
  await m.hash('custom');
  await m.reload();
  await m.at('custom');
  await m.until(`document.querySelector('[data-req="${R5}"]') && document.querySelector('[data-group="ended"] .sreqs__toggle')`);
  await b.sleep(600);
  await m.press('[data-group="ended"] .sreqs__toggle', 1000);
  const plain = await m.run(`const t = (el) => (el ? [el.textContent, el.children.length] : null);
    const dd = (id, k) => [...document.querySelectorAll('[data-req="' + id + '"] .sreq__notes > div')].find((x) => x.querySelector('dt').textContent === k)?.querySelector('dd');
    return { nick: t(document.querySelector('[data-req="${R5}"] .row__title')), quote: t(dd('${R5}', '你的說明')), decline: t(dd('${R6}', '婉拒的原因')), refund: t(dd('${R7}', '退款的原因')), deliver: t(dd('${R1}', '交付時說')),
      cnote: document.querySelector('#custom-form [name=cnote]').value, imgs: document.querySelectorAll('#view img[src="x"]').length, xss: window.__xss ?? null };`);
  ok('暱稱、你的說明、婉拒的原因、退款的原因、交付時說、客製設定的一句說明：一律當純文字放（標籤照字面顯示，沒有多出圖片，也沒有執行）',
    JSON.stringify(plain) === JSON.stringify({ nick: [NICK, 0], quote: [QNOTE, 0], decline: [RNOTE, 0], refund: [FNOTE, 0], deliver: [DNOTE, 0], cnote: CNOTE, imgs: 0, xss: null }), plain);
  await look(m, '客製（使用者打的字帶標籤）', true);

  // 報價之後那一筆搬到「等粉絲付款」，下面還有展開著的「已結束」好幾筆（段 2 對手檢查：頁面還捲得下去，不會自己把它帶上來；
  // 修正前停在底部五格後面）。提示還在的時候就要捲到整張看得到。報價的是「等你回覆」最上面那一筆（新的在前），它下面還有三筆，搬過去會落到很下面
  const moveFan = person(BASE);
  ok('（另一位粉絲「阿凱」註冊，送三個需求）', (await moveFan('POST', '/api/auth/register', { email: 'move@demo.test', name: '阿凱', password: DEMO.password })).status === 200);
  const M1 = (await moveFan('POST', '/api/fan/custom', { creator: KID, body: '想看清晨的市場，大約五分鐘。' })).data.request.id;
  const M2 = (await moveFan('POST', '/api/fan/custom', { creator: KID, body: '想看夜裡的港口，大約五分鐘。' })).data.request.id;
  const M3 = (await moveFan('POST', '/api/fan/custom', { creator: KID, body: '想看傍晚的河堤，大約五分鐘。' })).data.request.id;
  await m.reload();
  await m.at('custom');
  await m.until(`${JSON.stringify([M1, M2, M3])}.every((id) => document.querySelector('[data-req="' + id + '"]')) && document.querySelector('[data-group="ended"] .sreqs__toggle')`);
  await b.sleep(600);
  await m.press('[data-group="ended"] .sreqs__toggle', 1000);
  const MQ = await m.run(`return [...document.querySelectorAll('[data-group="pending"] [data-req]')].map((x) => x.dataset.req).find((id) => ${JSON.stringify([M1, M2, M3])}.includes(id)) || null;`);
  await m.press(`[data-req-open="quote"][data-id="${MQ}"]`, 1200);
  await m.type(`#req-fold-${MQ} [name=price]`, '20');
  await m.type(`#req-fold-${MQ} [name=days]`, '3');
  await m.press(`#req-fold-${MQ} button[type=submit]`, 300);
  const moved = await m.until(`document.querySelector('[data-group="quoted"] [data-req="${MQ}"]')`);
  ok('報價之後那一筆搬到「等粉絲付款」，下面還有展開著的「已結束」：提示還在的時候就捲到整張看得到（不停在底部五格或提示後面）', !!MQ && moved && await m.until(rowSeen(MQ), 3000), MQ && await rowAt(MQ));

  ok('（客製設定的一句說明改回原本的）', (await m.api('PUT', '/api/creator/sales', { note: '可以指定情境與服裝' })).status === 200);
  ok('手機：整個過程頁面沒有程式錯誤', b.errors.length === 0, b.errors);
  b.close(); b = null;

  /* ==================== 電腦 1440×900 ==================== */
  console.log('\n電腦：側欄與每一頁');
  d = await open({ url: BASE + '/', width: 1440, height: 900, dpr: 1, wait: 1500 });
  const c = tools(d, '1440');
  ok('卡拉登入', (await login(d, DEMO.creator.email)) === 200);
  await c.goto('/studio.html#/pricing');
  ok('#/pricing：側欄亮著「收費方式」', (await c.at('pricing')) && await c.until(`document.querySelector('#side .nav__item.is-on')?.dataset.view === 'pricing' && document.querySelectorAll('[data-sale-now]').length === 5`));
  await d.sleep(800);
  const side = await c.run(`return { list: [...document.querySelectorAll('#side .nav > .nav__label, #side .nav > .nav__item')].map((x) => (x.classList.contains('nav__label') ? '[' + x.textContent + ']' : x.textContent.trim())), order: [...document.querySelectorAll('#side [data-view]')].map((x) => x.dataset.view) };`);
  ok('側欄：「內容」多了「客製」（客製影片開著）；「收入」下面是「收費方式」', side.list.join() === '總覽,頁面,[內容],影片,貼文,客製,[會員],方案,等級,支持者,追蹤者,收入,收費方式' && side.order.join() === 'home,page,videos,posts,custom,plans,levels,fans,followers,earnings,pricing', side);
  ok('收費方式：五列都開著，每一列都有「設定 ›」', (await c.run(`return [...document.querySelectorAll('[data-sale-sw]')].map((x) => x.getAttribute('aria-checked')).join() + '|' + [...document.querySelectorAll('[data-sale-go]')].filter((x) => x.getBoundingClientRect().height >= 44).length;`)) === 'true,true,true,true,true|5');
  await look(c, '電腦：收費方式');
  ok('電腦：收費方式頁沒有白色主按鈕', (await c.primaries()) === 0);
  await c.shot('pricing');
  for (const [v, name, ready] of [['plans', '方案', `document.querySelectorAll('.splan').length === 4 && document.querySelector('.sstate')`], ['videos', '影片', `document.querySelectorAll('.svideo').length === 6`],
    ['custom', '客製', `document.querySelector('[data-group="pending"] .sreq')`], ['earnings', '收入', `document.querySelector('.sfan.is-void')`], ['levels', '等級', `document.querySelector('#levels-form')`], ['home', '總覽', `document.querySelector('[data-todo="custom-reply"]')`]]) {
    await c.press(`#side [data-view="${v}"]`, 900);
    ok(`按側欄的「${name}」：到 #/${v}，標題「${name}」`, (await c.at(v)) && await c.until(ready) && (await c.text('#view h1')) === name);
    await d.sleep(400);
    await look(c, `電腦：${name}`);
    ok(`電腦：${name}最多一顆白色主按鈕`, (await c.primaries()) <= 1, await c.primaries());
    await c.shot(v);
    if (v === 'videos') {
      const set = await c.run(`const r = document.querySelector('[data-vid="${V.a02}"]'), s = r.querySelector('.seg').getBoundingClientRect(), n = r.querySelector('.svideo__lock').getBoundingClientRect(); return { items: r.querySelectorAll('.seg__item').length, inRow: s.right <= r.getBoundingClientRect().right + 1, lockBelow: n.top >= s.bottom - 1 };`);
      ok('電腦：五個選項排在同一行；「客製：給 小明」寫在那一列下面', set.items === 5 && set.inRow && set.lockBelow, set);
    }
    if (v === 'custom') {
      await c.press(`[data-req-open="quote"][data-id="${R3}"]`, 1000);
      ok('電腦：報價的表單從那一列展開，金額與天數並排', await c.run(`const a = document.querySelector('#req-fold-${R3} [name=price]').getBoundingClientRect(), b = document.querySelector('#req-fold-${R3} [name=days]').getBoundingClientRect(); return Math.abs(a.top - b.top) < 2 && b.left > a.right;`));
      await look(c, '電腦：客製（報價的表單）');
      ok('電腦：客製（報價的表單）只有一顆白色主按鈕', (await c.primaries()) === 1);
      await c.shot('custom-quote');
      await c.press(`#req-fold-${R3} [data-req-cancel]`, 700);
    }
  }

  /* ---------- 頁面編輯器的方案區塊：說明與刪除的提示照後台的 onSale ---------- */
  console.log('\n電腦：頁面編輯器的方案區塊');
  const cvAt = (sel) => c.run(`const f = document.querySelector('#pg-frame'), s = f.getBoundingClientRect().width / f.offsetWidth; const el = f.contentDocument && f.contentDocument.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const e = el.getBoundingClientRect(), o = f.getBoundingClientRect(); return [Math.round(o.left + (e.left + e.width / 2) * s), Math.round(o.top + (e.top + e.height / 2) * s)];`);
  const pickPlans = async () => {
    await c.until(`(() => { try { return !!document.querySelector('#pg-frame').contentDocument.querySelector('.cblk--plans'); } catch (e) { return false; } })()`, 15000);
    await d.sleep(800);
    const p = await cvAt('.cblk--plans');
    if (p) await d.click(p[0], p[1]);
    return c.until(`document.querySelector('#pg-body')?.dataset.view === 'block' && document.querySelector('#pg-title')?.textContent === '方案'`);
  };
  const delToast = async () => { await d.sleep(500); await d.key('Delete'); await c.until(`document.querySelector('.toast.pgundo span')`); const t = await c.text('.toast.pgundo span'); await d.sleep(500); await c.press('.toast.pgundo [data-pg="undo"]', 700); return t; };
  await c.press('#side [data-view="page"]', 900);
  ok('頁面編輯器：後台給的 onSale 是真的（有方案在賣、客製影片開著）', (await c.at('page')) && (await c.api('GET', '/api/creator/page')).data.onSale === true);
  ok('選「方案」區塊：說明寫「刪掉之後，觀眾在你的頁面上看不到方案卡與客製影片卡」', (await pickPlans()) && (await c.text('#pg-bform .lead')).includes('刪掉之後，觀眾在你的頁面上看不到方案卡與客製影片卡'), await c.text('#pg-bform'));
  await c.shot('page-plans-block');
  let dt = await delToast();
  ok('按 Delete 刪掉：提示「已刪除「方案」，觀眾在你的頁面上看不到方案卡與客製影片卡」（按「復原」放回去）', dt === '已刪除「方案」，觀眾在你的頁面上看不到方案卡與客製影片卡', dt);
  // 方案一種都不賣、客製影片也關著：後台的 onSale 是假的，提示只寫刪了什麼（舊的寫法看「有沒有方案」，這裡會寫錯）
  await c.api('PUT', '/api/creator/sales', { gate: false, sub: false, custom: false });
  await c.reload();
  ok('（門檻費、訂閱制、客製影片都關掉）後台給的 onSale 是假的', (await c.at('page')) && (await c.api('GET', '/api/creator/page')).data.onSale === false);
  ok('再選「方案」區塊', await pickPlans());
  dt = await delToast();
  ok('沒有東西要放方案區塊：刪掉的提示只寫「已刪除「方案」」', dt === '已刪除「方案」', dt);
  await c.api('PUT', '/api/creator/sales', { gate: true, sub: true, custom: true });

  /* ---------- 側欄多出、少了「客製」：每一項形變到位（段 2 對手檢查：整個側欄交叉淡化，新舊兩份疊在一起） ---------- */
  console.log('\n電腦：側欄多出、少了「客製」');
  ok('阿哲登入（沒有任何客製請求）', (await login(d, DEMO.creator2.email)) === 200);
  await c.hash('pricing');
  await c.reload();
  ok('阿哲的收費方式頁：客製影片關著，側欄的「內容」沒有「客製」', (await c.at('pricing')) && await c.until(`document.querySelectorAll('[data-sale-now]').length === 5 && document.querySelector('#sale-custom').getAttribute('aria-checked') === 'false' && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'pricing'`)
    && !(await c.run(`return !!document.querySelector('#side [data-view="custom"]');`)));
  await d.sleep(800);
  await c.vtSpy();
  await c.castOn();
  await c.press('#sale-custom .sprice__name', 1400);
  await c.castOff('sidenav-custom-on');
  const navOn = await c.vts();
  ok('按「客製影片」打開：側欄多出「客製」，它自己淡入；下面每一項與選取的底色各自移過去（每一項都有自己的過場名字，不是整個側欄交叉淡化）',
    (await c.run(`return !!document.querySelector('#side [data-view="custom"]');`)) === true && navOn.some((n) => n.includes('::view-transition-new(snav-custom) vt-in') && n.some((x) => x.startsWith('::view-transition-group(snav-plans)')) && n.some((x) => x.startsWith('::view-transition-group(snav-ink)')))
    && (await c.run(`const l = [...document.querySelectorAll('#side .nav [data-view]')]; return l.length >= 10 && l.every((x) => getComputedStyle(x).viewTransitionName === 'snav-' + x.dataset.view);`)) === true,
    [await c.run(`return [...document.querySelectorAll('#side .nav [data-view]')].map((x) => [x.dataset.view, getComputedStyle(x).viewTransitionName]);`), navOn.map((n) => n.filter((x) => /snav-(custom|ink|plans)/.test(x)))]);
  await d.sleep(600);
  await c.vtSpy();
  await c.press('#sale-custom .sprice__name', 1400);
  const navOff = await c.vts();
  ok('再按一次關掉：「客製」淡出並縮小，下面每一項移回去', !(await c.run(`return !!document.querySelector('#side [data-view="custom"]');`)) && navOff.some((n) => n.includes('::view-transition-old(snav-custom) vt-out') && n.some((x) => x.startsWith('::view-transition-group(snav-plans)'))), navOff.map((n) => n.filter((x) => /snav-(custom|ink|plans)/.test(x))));

  // 訂閱制那一列：關掉之後一個方案都不賣時寫「方案一個都不賣」；沒有訂閱中的觀眾、也沒有方案時照樣這樣寫，不會只剩空的「關掉的話：」（段 2 修正）
  await d.sleep(600);
  const subLine = async () => [await c.text('[data-sale-impact="sub"]'), await c.text('[data-sale-now="sub"]')];
  let sl = await subLine();
  ok('阿哲（只有一個只用訂閱賣的方案「夜貓」、沒有訂閱中的觀眾）：訂閱制那一列寫「關掉的話：方案一個都不賣」', sl[0] === '關掉的話：方案一個都不賣' && sl[1] === '目前沒有訂閱中的觀眾', sl);
  const nightPlans = (await c.api('GET', '/api/creator/plans')).data.items.filter((p) => p.status !== 'retired').map((p) => p.id);
  const retired = [];
  for (const id of nightPlans) retired.push((await c.api('PATCH', '/api/creator/plans/' + id, { status: 'retired' })).status);
  await c.reload();
  await c.at('pricing');
  await c.until(`document.querySelectorAll('[data-sale-now]').length === 5`);
  sl = await subLine();
  ok('阿哲把方案都停售（沒有方案、也沒有訂閱中的觀眾）：訂閱制那一列照樣寫「關掉的話：方案一個都不賣」，現況「現在沒有任何方案在賣」', nightPlans.length === 1 && retired.every((s) => s === 200) && sl[0] === '關掉的話：方案一個都不賣' && sl[1] === '現在沒有任何方案在賣', [nightPlans, retired, sl]);
  for (const id of nightPlans) await c.api('PATCH', '/api/creator/plans/' + id, { status: 'active' });
  ok('電腦：整個過程頁面沒有程式錯誤', d.errors.length === 0, d.errors);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  if (b) b.close();
  if (d) d.close();
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n收費方式五種的創作者後台畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n收費方式五種的創作者後台畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
