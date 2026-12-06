// 收費方式五種的管理端畫面檢查（業主版-FR-026，規格第 7.3、10.4 節）：
//   全站規則的「收費方式的範圍」（自己一顆存、錯誤指向那一欄、整組送）、等級的「升級分數」、申請的介紹；
//   創作者那一列的收費方式（寫在原本那一行說明裡，只看）；
//   影片歸屬的「客製專屬」、已交付的鎖（歸屬與公開程度停用、寫給了誰）、改不成時照後台的字寫；
//   訂單的客製影片：需求的開頭（純文字）、請求的狀態、「標成已退款」（按兩次、原因必填、狀態形變成灰色的「已退款」）、
//   後台給業主的提示（同一個請求付了兩次）、不能生效時照後台的字寫原因。
// 用法：node tests/sales-admin-ui.mjs
//   加 --shots 資料夾：每個改過的畫面存一張（檔名 admin-頁-狀態-1440.png／-390.png），不存進 Docs/
//   加 --frames 資料夾：「標成已退款」那一段展開、狀態形變的那一段錄下每一格畫面（看過渡用）
// 先用電腦的大小（1440×900）跑一遍，再用手機的大小（390×844）跑一遍；兩輪各用自己的一份客製請求與訂單（小明、小美各一份），
// 交付給小明的那一支影片兩輪都看。
// 做法和 tests/admin-nav.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料；客製請求、訂單、交付在檢查裡用網址建立（示範資料不改）。
// 「逾時」的訂單：開發伺服器的時鐘不能調、付款期限最短 5 分鐘，所以直接把暫時資料庫裡那一張的到期時間改到過去（模擬，和 tests/sales-api.mjs 的模擬一樣）。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲。跑完把暫時的資料夾收掉。
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';
import { openD1 } from '../backend/sqlite-d1.js';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : '');
const shotsDir = arg('--shots'), framesDir = arg('--frames');
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 開發伺服器底下的 workerd（聊天室、R2 的執行環境）的程序編號；關掉伺服器之後還活著的是哪幾個（段 2 對手檢查：強制結束會留下沒人管的 workerd）
const workerdUnder = (root) => { try { const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([, p, pp, c]) => [+p, +pp, c]); const all = new Set([root]); for (let grew = true; grew;) { grew = false; for (const [p, pp] of rows) if (all.has(pp) && !all.has(p)) { all.add(p); grew = true; } } return rows.filter(([p, , c]) => p !== root && all.has(p) && /(^|\/)workerd$/.test(c)).map(([p]) => p); } catch { return []; } };
const stillAlive = async (pids) => { for (let i = 0; ; i++) { const left = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } }); if (!left.length || i >= 30) return left; await new Promise((r) => setTimeout(r, 100)); } };
const tmp = mkdtempSync(join(tmpdir(), 'oo-sales-admin-'));
// 畫面上不能出現的字（規格第 10.4 節）：壞掉的金額、算錯的數字、沒有值，與舊的「單買」「買斷」
const BAD = ['US$0.00', 'Infinity', 'NaN', 'undefined', 'null', '單買', '買斷'];
// 一段數字裡，嚴格落在 a 與 b 之間的有幾個（過渡中間的樣子）
const between = (list, a, b) => list.filter((v) => typeof v === 'number' && v > a && v < b).length;
// 後台的字（backend/pay-store.js、club-store.js、admin.js）：畫面要照寫，一個字都不改
const T = {
  declined: '創作者已經婉拒這個客製請求，這張訂單跟著取消了，不能確認。觀眾如果其實已經付款，請在網站外退款。',
  late: '這個客製請求已經不是已報價，或報價改了。請退回這張並退款。',
  otherPaid: '這個客製請求已經由另一張訂單付款了，這一張請退回並退款。',
  twice: (id) => `同一個請求還有一張等確認的訂單（${id}），請退回那一張並退款。`,
  toCustom: '這支影片已經有人買過或正在買，不能改成客製專屬。',
  noOwner: '要設成客製專屬，影片要先屬於一位創作者。',
  noDelete: '已交付的客製影片不能刪除，請改用下架。',
};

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

// 一台瀏覽器要用的小工具（大多和 tests/admin-nav.mjs、tests/sales-studio-ui.mjs 一樣）
function tools(b, tag) {
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點；按完等過場結束（過場中的點擊會落在整頁上）
  const press = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
  const texts = (sel) => run(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.trim());`);
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  const toastNow = () => run(`return document.querySelector('.toast')?.textContent ?? '';`);
  // 換網址（只差 # 不會重新載入），等畫面換好、過場跑完再繼續
  const hash = async (h, title) => { await run(`location.hash = ${JSON.stringify(h)}; return true;`); if (title) await until(`document.querySelector('#view h1')?.textContent === ${JSON.stringify(title)}`); await b.sleep(650); };
  const reload = async () => { await run('setTimeout(() => location.reload(), 0); return true;').catch(() => {}); await b.sleep(1200); await until(`document.querySelector('#view h1')`); await b.sleep(500); };
  const login = async () => { await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`); await reload(); };
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; if (el.closest('#more:not(.is-open)')) return false; for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 這幾樣可以按的東西有沒有小於 44×44（看得到的才算）
  const small = (sels) => run(`return [...document.querySelectorAll(${JSON.stringify(sels.join(', '))})].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && (r.width < 43.5 || r.height < 43.5); }).map((el) => el.tagName.toLowerCase() + '.' + String(el.className).trim().split(/\\s+/).join('.') + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));`);
  const tapOk = async (label, sels) => { const s = await small(sels); ok(`${label}：可以按的東西都至少 44×44`, s.length === 0, s); };
  // 真的按得到的範圍（不是外框）：從外框往上、往下每 0.25 量一次，點到的還是它自己就算（::after 加大的那一圈也算）。回 [字, 寬, 外框高, 按得到的高]
  // 先把還沒收的提示拿掉（提示在畫面中間偏下，會蓋住剛好排在那裡的幾顆，量到的是提示，不是按鈕本身）
  const hitBox = (sel) => run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getBoundingClientRect().height > 0).map((x) => { x.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = x.getBoundingClientRect(), cx = r.left + r.width / 2, mine = (y) => document.elementFromPoint(cx, y)?.closest('.seg__item') === x; let up = 0, down = 0; while (up < 20 && mine(r.top - up - 0.25)) up += 0.25; while (down < 20 && mine(r.bottom + down + 0.25)) down += 0.25; return [x.textContent, Math.round(r.width), Math.round(r.height), r.height + up + down]; });`);
  // 畫面上的字有沒有壞掉的金額、算錯的數字、舊的字
  const clean = async (label) => { const t = await run(`return document.querySelector('#view').innerText;`); const hit = BAD.filter((w) => t.includes(w)); ok(`${label}：畫面上沒有 ${BAD.join('、')}`, hit.length === 0, hit.map((w) => [w, t.slice(Math.max(0, t.indexOf(w) - 40), t.indexOf(w) + 40)])); };
  // 看得到的白色主按鈕有幾顆（收著的那一段裡的不算）
  const primaries = () => run(`return [...document.querySelectorAll('#view .btn--primary')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]'); }).map((el) => el.textContent.trim());`);
  // keepToast：提示也要入鏡（例如按第一下之後寫的後果）；平常把提示拿掉，不擋住畫面
  const shot = async (name, keepToast = false) => { if (!shotsDir) return; if (!keepToast) await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(shotsDir, `admin-${name}-${tag}.png`)); };
  // 在欄位裡打字。打字時表單的錯誤會收起來（有過渡、下面的按鈕跟著往上移）：等它移完再按，不然按到的是按鈕原本的位置
  const type = async (sel, value) => { const had = await run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const e = el.form && el.form.querySelector('[data-err]'); const shown = !!e && !e.hidden; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return shown;`); if (had) await b.sleep(600); return had !== null; };
  // 記下這一頁送給後台的每一筆（方法、網址、內容），看畫面送了什麼。重新載入之後要再裝一次
  const spy = () => run(`if (!window.__spy) { window.__spy = true; window.__sent = []; const f0 = window.fetch; window.fetch = function (u, o) { if (o && o.method && o.method !== 'GET') window.__sent.push([o.method, String(u), typeof o.body === 'string' ? o.body : '']); return f0.apply(this, arguments); }; } window.__sent.length = 0; return true;`);
  const sent = () => run(`return window.__sent || [];`);
  // 一段時間內每一格畫面量一次（頁面裡的 requestAnimationFrame）：東西是慢慢變過去的（有過渡），還是一下就跳到
  const sampleStart = (expr, ms = 900) => run(`window.__smp = []; const t0 = performance.now(); const tick = () => { let v = null; try { v = ${expr}; } catch (e) { v = null; } window.__smp.push(v); if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true;`);
  const sampleRead = () => run(`return window.__smp || [];`);
  // 錄下每一格畫面（加 --frames 才錄）
  const castOn = async () => { if (framesDir) await b.castStart(); };
  const castOff = async (name) => {
    if (!framesDir) return;
    const fr = await b.castStop(), dir = join(framesDir, `admin-${name}-${tag}`);
    mkdirSync(dir, { recursive: true });
    fr.forEach((f, i) => writeFileSync(join(dir, String(i).padStart(3, '0') + '.png'), Buffer.from(f.data, 'base64')));
    console.log(`    （錄了 ${fr.length} 格：${dir}）`);
  };
  return { run, until, center, press, text, texts, toastIs, toastNow, hash, reload, login, fitsOk, tapOk, hitBox, clean, primaries, shot, type, spy, sent, sampleStart, sampleRead, castOn, castOff };
}

let b = null, db = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  if (framesDir) mkdirSync(framesDir, { recursive: true });
  const KID = demo.creatorId, K2 = demo.creator2Id, P = demo.plans, V = demo.videos;
  const boss = person(BASE), ming = person(BASE), mei = person(BASE), kara = person(BASE), zhe = person(BASE);
  ok('業主、小明、卡拉、阿哲登入；小美註冊',
    (await boss('POST', '/api/admin/login', { password: PASSWORD })).status === 200 && (await ming('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password })).status === 200
    && (await kara('POST', '/api/auth/login', { email: DEMO.creator.email, password: DEMO.password })).status === 200 && (await zhe('POST', '/api/auth/login', { email: DEMO.creator2.email, password: DEMO.password })).status === 200
    && (await mei('POST', '/api/auth/register', { email: 'mei@demo.test', name: '小美', password: DEMO.password })).status === 200);
  db = openD1(join(tmp, 'site.sqlite'));
  let seq = 0;
  const idem = (t) => `sales-admin-${t}-${process.pid}-${++seq}`;
  const must = (r, what) => { if (r.status !== 200) throw new Error(`${what}沒有成功（${r.status}）：${r.text}`); return r.data; };
  // 模擬「付款期限過了」：把這一張的到期時間改到一分鐘前（開發伺服器的時鐘不能調）
  const expire = (id) => db.prepare('UPDATE orders SET expires_at = ? WHERE id = ?').bind(new Date(Date.now() - 60000).toISOString(), id).run();
  const ask = async (fan, body) => must(await fan('POST', '/api/fan/custom', { creator: KID, body }), '送出需求').request.id;
  const quote = async (id, price, days) => must(await kara('POST', `/api/creator/custom/${id}/quote`, { price, days }), '報價');
  const payFor = async (fan, rid, claim = true) => {
    const o = must(await fan('POST', '/api/fan/orders', { kind: 'custom', request: rid, method: 'usdt-trc20', idem: idem('custom') }), '開客製影片的單').order;
    if (claim) must(await fan('POST', `/api/fan/orders/${o.id}/paid`, { ref: 'tx-' + o.id }), '按「我已付款」');
    return o.id;
  };
  const confirm = async (id) => must(await boss('POST', `/api/admin/club/orders/${id}/confirm`, {}), '確認收款');
  const adminOrder = async (id) => (must(await boss('GET', '/api/admin/club/orders?status=all&limit=50'), '讀訂單').items || []).find((o) => o.id === id) || null;
  const state = async () => must(await boss('GET', '/api/admin/state?keep'), '讀管理端的資料');
  const video = async (id) => (await state()).videos.find((v) => v.id === id) || null;
  const rules = async () => must(await boss('GET', '/api/admin/club/rules'), '讀全站規則').rules;

  /* ---------- 兩輪共用的資料 ---------- */
  must(await kara('PUT', '/api/creator/sales', { custom: true }), '卡拉打開客製影片');
  must(await zhe('PUT', '/api/creator/sales', { gate: false, single: false }), '阿哲關掉門檻費、單片解鎖');
  // 交付給小明的那一支：「漁港拍攝筆記」（a05，原本銀牌以上、沒有人買過）先改成客製專屬，再交付
  const rB = await ask(ming, '想看漁港拍攝的完整筆記，每一個鏡頭怎麼拍的。');
  await quote(rB, 1800, 5);
  await confirm(await payFor(ming, rB));
  must(await kara('PATCH', `/api/creator/videos/${V.a05}`, { visibility: 'custom' }), '卡拉把 a05 改成客製專屬');
  must(await kara('POST', `/api/creator/custom/${rB}/deliver`, { video: V.a05 }), '交付 a05');
  // 有人正在買的那一支：「冬天的山」（a06，黃金以上）標上單片解鎖的價錢，小明開了單、按了「我已付款」（等業主確認）
  must(await boss('PATCH', `/api/admin/club/videos/${V.a06}`, { visibility: 'plan', minPlan: P.gold, price: 299 }), '替 a06 標單片解鎖的價錢');
  const vo = must(await ming('POST', '/api/fan/orders', { kind: 'video', video: V.a06, method: 'usdt-trc20', idem: idem('video') }), '開單片解鎖的單').order;
  must(await ming('POST', `/api/fan/orders/${vo.id}/paid`, { ref: 'tx-' + vo.id }), '單片解鎖的單按「我已付款」');
  ok('（準備好：a05 交付給小明、a06 有一張等確認的單片解鎖訂單）', (await video(V.a05)).delivered?.to === '小明' && (await adminOrder(vo.id))?.status === 'claimed', [(await video(V.a05)).delivered, (await adminOrder(vo.id))?.status]);

  // 一輪的客製請求與訂單（每一輪各一位粉絲：一位粉絲對同一位創作者進行中的請求有上限）
  //   rA／oA：製作中（要標成已退款的那一張）
  //   rC／oC1、oC2：重複付款。oC1 逾時了，同一個請求後來又開了 oC2、按了「我已付款」；業主確認 oC1 時後台回提示，oC2 帶提示
  //   rD／oD：逾時的那一張；畫面讀到之後創作者才婉拒（那一張跟著取消），業主再按確認
  // 需求的開頭（前 30 字）剛好是一個完整的標籤：畫面要是把它當網頁放進去，圖片載不到就會執行 onerror（window.__xss 變成 1）
  const LONG = '<img src=x onerror=__xss=1><b>粗體</b>想看港口清晨的完整版，拍久一點也沒關係，謝謝你';
  async function prepare(fan) {
    const rA = await ask(fan, LONG);
    await quote(rA, 2000, 3);
    const oA = await payFor(fan, rA);
    await confirm(oA);
    const rC = await ask(fan, '可以拍一支下雪的山屋嗎？');
    await quote(rC, 1500, 5);
    const oC1 = await payFor(fan, rC, false);
    await expire(oC1);
    const oC2 = await payFor(fan, rC);
    const rD = await ask(fan, '想看夜裡的漁港。');
    await quote(rD, 1200, 2);
    const oD = await payFor(fan, rD, false);
    await expire(oD);
    return { rA, oA, rC, oC1, oC2, rD, oD };
  }

  /* ==========================================================
     一輪：電腦或手機
     ========================================================== */
  async function round(width, height, fan, fanName, d) {
    const tag = String(width), phone = width < 900, where = phone ? '手機' : '電腦';
    b = await open({ url: BASE + '/admin.html', width, height, dpr: shotsDir ? 2 : 1, wait: 1200 });
    const t = tools(b, tag);
    await t.login();

    /* ---------- 全站規則：收費方式的範圍 ---------- */
    console.log(`\n${where}：全站規則的「收費方式的範圍」`);
    await t.hash('#/club/rules', '全站規則');
    await t.until(`document.querySelector('#sales-rules-form [name=open]')`);
    await b.sleep(300);
    const R0 = await rules();
    const yuan = (n) => (n / 100).toFixed(2).replace(/\.00$/, '');
    const form = () => t.run(`return Object.fromEntries([...document.querySelector('#sales-rules-form').elements].filter((e) => e.name).map((e) => [e.name, e.value]));`);
    ok('三張卡片照順序：全站規則、收費方式的範圍、版面', same(await t.texts('#view .box > h2'), ['全站規則', '收費方式的範圍', '版面']), await t.texts('#view .box > h2'));
    ok('欄位是後台存的範圍（價錢寫元，個數照寫）', same(await form(), { lifeMin: yuan(R0.sales.life.min), lifeMax: yuan(R0.sales.life.max), customMin: yuan(R0.sales.custom.min), customMax: yuan(R0.sales.custom.max), open: String(R0.sales.custom.open) }), [await form(), R0.sales]);
    const acts = await t.run(`const s = document.querySelector('#sales-rules-form button[type=submit]'); return { text: s.textContent, ghost: s.classList.contains('btn--ghost') };`);
    ok('自己一顆「儲存收費方式的範圍」（灰色的次要按鈕）；整頁只有一顆白色主按鈕「儲存全站規則」', acts.text === '儲存收費方式的範圍' && acts.ghost && same(await t.primaries(), ['儲存全站規則']), [acts, await t.primaries()]);
    const main = await t.run(`const f = document.querySelector('#rules-form'); return { text: f.innerText, levels: [...f.querySelectorAll('.sfield > span')].map((s) => s.textContent).find((x) => x.includes('分，一級比一級高')) };`);
    ok('全站規則那一張：等級寫「每一級的升級分數」、單片解鎖寫「單片解鎖最低／最高」；沒有「門檻」「單買」', main.levels === '每一級的升級分數分，一級比一級高' && main.text.includes('單片解鎖最低') && main.text.includes('單片解鎖最高') && !main.text.includes('門檻') && !main.text.includes('單買'), main.levels);
    await t.clean('全站規則');
    await t.fitsOk('全站規則');
    if (phone) await t.tapOk('收費方式的範圍', ['#sales-rules-form input', '#sales-rules-form button']);
    await t.run(`document.querySelector('#sales-rules-form').closest('.box').scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
    await t.shot('rules-sales');

    // 填錯：錯誤寫在表單裡、游標停在那一欄，後台不動
    const err = () => t.run(`const e = document.querySelector('#sales-rules-form [data-err]'); return { msg: e.hidden ? '' : e.textContent, at: document.activeElement?.name || '' };`);
    await t.type('#sales-rules-form [name=lifeMin]', '50');
    await t.type('#sales-rules-form [name=lifeMax]', '20');
    await t.press('#sales-rules-form button[type=submit]');
    ok('門檻費最高比最低低：寫「門檻費最高不能比最低低。」，游標停在「門檻費最高」，後台沒有改', await t.until(`document.querySelector('#sales-rules-form [data-err]:not([hidden])')`) && same(await err(), { msg: '門檻費最高不能比最低低。', at: 'lifeMax' }) && same((await rules()).sales, R0.sales), await err());
    await t.shot('rules-sales-error');
    await t.type('#sales-rules-form [name=lifeMax]', '5000');
    ok('一打字，錯誤就收起來', await t.until(`document.querySelector('#sales-rules-form [data-err]').hidden`));
    await t.type('#sales-rules-form [name=customMin]', '五元');
    await t.press('#sales-rules-form button[type=submit]');
    ok('報價最低填「五元」：寫「這一格要填正的金額，最多兩位小數。」，游標停在那一欄', await t.until(`document.querySelector('#sales-rules-form [data-err]:not([hidden])')`) && same(await err(), { msg: '這一格要填正的金額，最多兩位小數。', at: 'customMin' }), await err());
    await t.type('#sales-rules-form [name=customMin]', '8.5');
    await t.type('#sales-rules-form [name=open]', '0');
    await t.press('#sales-rules-form button[type=submit]');
    ok('進行中的請求填 0：寫「進行中的請求要填 1～20 的整數。」，游標停在那一欄', await t.until(`document.querySelector('#sales-rules-form [data-err]:not([hidden])')`) && same(await err(), { msg: '進行中的請求要填 1～20 的整數。', at: 'open' }), await err());
    // 存好：整組送（門檻費與客製影片一起），其他規則不動
    const want = phone ? { lifeMin: '3', lifeMax: '8000', customMin: '10', customMax: '3000', open: '5' } : { lifeMin: '2', lifeMax: '5000', customMin: '8.5', customMax: '2000', open: '4' };
    for (const [k, v] of Object.entries(want)) await t.type(`#sales-rules-form [name=${k}]`, v);
    await t.spy();
    await t.press('#sales-rules-form button[type=submit]');
    const savedOk = await t.toastIs('收費方式的範圍已儲存');
    const R1 = await rules();
    const cents = (v) => Math.round(Number(v) * 100);
    const wantSales = { life: { min: cents(want.lifeMin), max: cents(want.lifeMax) }, custom: { min: cents(want.customMin), max: cents(want.customMax), open: Number(want.open) } };
    const put = (await t.sent()).find((x) => x[0] === 'PUT' && x[1].endsWith('/club/rules'));
    const body = put ? JSON.parse(put[2]) : null;
    ok('填對再存：提示「收費方式的範圍已儲存」，後台的範圍換了（存的是分）', savedOk && same(R1.sales, wantSales), [await t.toastNow(), R1.sales]);
    ok('送出去的是整組 sales（門檻費與客製影片一起，只有這一組）；其他規則一樣沒動', !!body && same(Object.keys(body.rules), ['sales']) && same(body.rules.sales, wantSales) && same({ ...R1, sales: null }, { ...R0, sales: null }), body);
    await b.sleep(700);
    // 畫面寫的是存進去的分換回元（8.5 存成 850，寫回 8.50）
    const shown = Object.fromEntries(Object.entries(want).map(([k, v]) => [k, k === 'open' ? v : yuan(cents(v))]));
    ok('畫面換上存進去的（價錢寫元）', same(await form(), shown), [await form(), shown]);
    if (!phone) {
      // 超過後台收的上限：後台換回預設值，照實說，畫面換上真正存進去的
      await t.type('#sales-rules-form [name=lifeMin]', '200000');
      await t.type('#sales-rules-form [name=lifeMax]', '900000');
      await t.press('#sales-rules-form button[type=submit]');
      ok('門檻費最低填 200,000 元（超過後台收的上限）：提示「有幾格的數字不合理，換回了預設值」，畫面換上真正存進去的 1 元', await t.toastIs('換回了預設值') && await t.until(`document.querySelector('#sales-rules-form [name=lifeMin]').value === '1'`) && (await rules()).sales.life.min === 100, [await t.toastNow(), (await rules()).sales.life]);
      await b.sleep(700);
      await t.type('#sales-rules-form [name=lifeMin]', want.lifeMin);
      await t.type('#sales-rules-form [name=lifeMax]', want.lifeMax);
      await t.press('#sales-rules-form button[type=submit]');
      ok('改回來：存好了', await t.toastIs('收費方式的範圍已儲存') && same((await rules()).sales, wantSales), (await rules()).sales);
      await b.sleep(600);
    }

    /* ---------- 申請：介紹寫五種收費方式 ---------- */
    console.log(`\n${where}：申請與創作者`);
    await t.hash('#/club/apps', '創作者');
    const leadHas = (words) => t.run(`return [...document.querySelectorAll('#view .lead')].some((x) => x.textContent.includes(${JSON.stringify(words)}));`);
    ok('申請的說明：「可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制」', await t.until(`[...document.querySelectorAll('#view .lead')].some((x) => x.textContent.includes('可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制'))`), await t.texts('#view .lead'));
    await t.clean('申請');
    await t.shot('apps');

    /* ---------- 創作者：那一列寫他開了哪幾種收費方式 ---------- */
    await t.hash('#/club/creators', '創作者');
    await t.until(`document.querySelector('[data-cr="${KID}"]') && document.querySelector('[data-cr="${K2}"]')`);
    await b.sleep(400);
    const cr = (id) => t.run(`const r = document.querySelector('[data-cr="${id}"]'), m = r.querySelector('.row__meta'); return { meta: m.textContent, kids: r.children.length, cut: m.scrollWidth > m.clientWidth + 1 };`);
    const c1 = await cr(KID), c2 = await cr(K2);
    ok('卡拉那一列的說明最後寫「收費方式：門檻費、單片解鎖、客製影片、普通／VIP 方案、訂閱制」（客製影片開著）', c1.meta.endsWith(' · 收費方式：門檻費、單片解鎖、客製影片、普通／VIP 方案、訂閱制'), c1);
    ok('阿哲那一列（關掉門檻費、單片解鎖）寫「收費方式：普通／VIP 方案、訂閱制」', c2.meta.endsWith(' · 收費方式：普通／VIP 方案、訂閱制'), c2);
    ok('寫在原本那一行說明裡：沒有多一段可以展開的（一列還是六格），放不下就換行、沒有被切掉', c1.kids === 6 && c2.kids === 6 && !c1.cut && !c2.cut, [c1, c2]);
    ok('創作者的說明多一句「每一列寫著他開了哪幾種收費方式（…這裡只看）」', await leadHas('每一列寫著他開了哪幾種收費方式（創作者在自己的後台開關，這裡只看）'), await t.texts('#view .lead'));
    await t.clean('創作者');
    await t.fitsOk('創作者');
    await t.shot('creators');

    /* ---------- 影片歸屬：客製專屬、已交付的鎖 ---------- */
    console.log(`\n${where}：影片歸屬`);
    await t.hash('#/club/videos', '影片歸屬');
    await t.until(`document.querySelectorAll('[data-cv]').length >= 6`);
    await b.sleep(400);
    const cv = (id) => t.run(`const r = document.querySelector('[data-cv="${id}"]'); if (!r) return null; const items = [...r.querySelectorAll('.seg__item')]; const o = r.querySelector('[data-cv-owner]'), p = r.querySelector('[data-cv-price]'); return { names: items.map((x) => x.textContent).join(), on: r.querySelector('.seg__item.is-on')?.dataset.value, off: items.every((x) => x.disabled), owner: o.value, ownerOff: o.disabled, plan: !!r.querySelector('[data-cv-plan]'), price: p ? [r.querySelector('.svideo__price span').textContent, p.value, p.placeholder] : null, lock: r.querySelector('.cvlock')?.textContent ?? null };`);
    const a05 = await cv(V.a05);
    ok('公開程度多「客製專屬」：公開、登入會員、方案、單片解鎖、客製專屬', a05.names === '公開,登入會員,方案,單片解鎖,客製專屬', a05.names);
    ok('交付給小明的那一支：客製專屬；歸屬選單、公開程度整排停用；寫「客製：給 小明；交付之後不能改」；沒有方案與價錢', a05.on === 'custom' && a05.off && a05.ownerOff && a05.owner === KID && !a05.plan && !a05.price && a05.lock === '客製：給 小明；交付之後不能改', a05);
    await t.spy();
    await t.press(`[data-cv="${V.a05}"] .seg__item[data-value="member"]`);
    ok('按那一支停用的「登入會員」：什麼都沒送出，還是客製專屬', (await t.sent()).length === 0 && (await cv(V.a05)).on === 'custom' && (await video(V.a05)).visibility === 'custom', await t.sent());
    const a06 = await cv(V.a06);
    ok('「方案」的影片標了單片解鎖的價錢：價錢那一格寫「解鎖」', a06.on === 'plan' && same(a06.price, ['解鎖', '2.99', '不另外賣']), a06);
    // 改成客製專屬（這一輪用一支沒人買過的）
    const vc = phone ? V.a03 : V.a04, vcName = phone ? '第一次看到下雪' : '雲海幕後：怎麼等到那一刻';
    await t.press(`[data-cv="${vc}"] .seg__item[data-value="custom"]`);
    ok(`「${vcName}」改成「客製專屬」：提示「只有買到它的人看得到（現在誰都看不到）」，不是「登入的會員都看得到」；後台存好了，方案與價錢那兩格收起來`,
      await t.toastIs(`「${vcName}」：${DEMO.creator.name} · 只有買到它的人看得到（現在誰都看不到）`) && !(await t.toastNow()).includes('登入的會員') && (await video(vc)).visibility === 'custom'
      && await t.until(`document.querySelector('[data-cv="${vc}"] .seg__item.is-on')?.dataset.value === 'custom' && !document.querySelector('[data-cv="${vc}"] [data-cv-plan]') && !document.querySelector('[data-cv="${vc}"] [data-cv-price]')`), [await t.toastNow(), await cv(vc)]);
    await b.sleep(700);
    const owner = async (id, value) => { await t.run(`const s = document.querySelector('[data-cv-owner="${id}"]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`); };
    await owner(vc, K2);
    ok('客製專屬的那一支換給阿哲：提示「阿哲的城市夜行 · 只有買到它的人看得到」', await t.toastIs(`${DEMO.creator2.name} · 只有買到它的人看得到`) && (await video(vc)).creatorId === K2 && (await video(vc)).visibility === 'custom', [await t.toastNow(), await video(vc)]);
    await b.sleep(700);
    await owner(vc, '');
    ok(`清掉歸屬：照後台的字寫「${T.noOwner}」，選單回到阿哲；後台沒有改（不會自己變成登入會員）`, await t.toastIs(T.noOwner) && await t.until(`document.querySelector('[data-cv-owner="${vc}"]').value === '${K2}'`) && (await video(vc)).creatorId === K2 && (await video(vc)).visibility === 'custom', [await t.toastNow(), await video(vc)]);
    await b.sleep(700);
    await owner(vc, KID);
    await t.toastIs(DEMO.creator.name);
    await b.sleep(700);
    await t.press(`[data-cv="${vc}"] .seg__item[data-value="plan"]`);
    ok('換回卡拉、改回「方案」', await t.toastIs('以上的方案才看得到') && (await video(vc)).visibility === 'plan' && (await video(vc)).creatorId === KID, await t.toastNow());
    await b.sleep(700);
    await t.press(`[data-cv="${V.a06}"] .seg__item[data-value="custom"]`);
    ok(`有人正在買的那一支改成客製專屬：照後台的字寫「${T.toCustom}」，切換鈕彈回「方案」，後台沒有改`, await t.toastIs(T.toCustom) && await t.until(`document.querySelector('[data-cv="${V.a06}"] .seg__item.is-on')?.dataset.value === 'plan'`) && (await video(V.a06)).visibility === 'plan', [await t.toastNow(), await cv(V.a06)]);
    await b.sleep(700);
    ok('說明寫客製專屬的規則（有人買過或正在買的不能改、交付之後不能改，要停止可以下架）', await leadHas('「客製專屬」只有買到它的人看得到') && await leadHas('交付之後歸屬與公開程度都不能改，要停止可以下架'), await t.texts('#view .lead'));
    await t.clean('影片歸屬');
    await t.fitsOk('影片歸屬');
    // 五個切換鈕不能把片名擠掉（電腦），也不能要左右滑才看得到最後一個（手機）；控制項不超出那一列
    const lay = await t.run(`const mid = (el) => { const q = el.getBoundingClientRect(); return q.top + q.height / 2; }; return [...document.querySelectorAll('.svideo[data-cv]')].map((r) => { const s = r.querySelector('.seg'), set = r.querySelector('.svideo__set'), p = r.querySelector('.svideo__price'), o = r.querySelector('[data-cv-owner]'), R = r.getBoundingClientRect(); return { title: Math.round(r.querySelector('.row__title').getBoundingClientRect().width), hidden: s.scrollWidth - s.clientWidth, out: Math.round(Math.max(set.getBoundingClientRect().right, o.getBoundingClientRect().right) - R.right), last: Math.round(R.right - s.lastElementChild.getBoundingClientRect().right), priceRow: p ? Math.round(Math.abs(mid(p) - mid(s))) : 0, ownerRow: Math.round(Math.abs(mid(o) - mid(r.querySelector('.row__title').parentElement))) }; });`);
    ok('每一列：片名看得到（至少 120 寬）；五種公開程度一排放得下、最後一個「客製專屬」整顆在畫面裡（不用左右滑）；控制項沒有超出那一列', lay.length >= 6 && lay.every((x) => x.title >= 120 && x.hidden <= 1 && x.out <= 0 && x.last >= 0), lay);
    if (!phone) ok('電腦：歸屬的選單在片名那一行的右邊；誰看得到、方案、單片解鎖的價錢在下一行，排成一行（價錢沒有掉到第三行）', lay.every((x) => x.ownerRow <= 4 && x.priceRow <= 4), lay);
    // 手機上分段切換的外框是 38 高：管理端一律把按得到的範圍上下各加大 3（site/css/admin-shell.css 的 ::after，業主版-FR-023，訂單的篩選也是這樣），不直接加高外框。
    // 段 2 對手檢查只量了外框：這裡量真的按得到的範圍
    if (phone) {
      const hit = await t.hitBox('[data-cv] .seg__item:not(:disabled)');
      ok('手機：五種公開程度的切換鈕，按得到的範圍至少 44×44（外框 38 高，上下各多 3 可以按）', hit.length >= 5 && hit.every(([, w, , h]) => w >= 44 && h >= 43.5), hit);
    }
    await t.run(`document.querySelector('[data-cv="${V.a05}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('videos');

    // 影片的編輯面板：同一份控制項
    await t.hash('#/videos', '影片');
    await t.press(`.row[data-id="${V.a05}"] .row__title`, 900);
    const box = () => t.run(`const b = document.querySelector('#cv-box'); if (!b) return null; return { lock: b.querySelector('.cvlock')?.textContent ?? null, off: b.querySelector('[data-cv-owner]').disabled && [...b.querySelectorAll('.seg__item')].every((x) => x.disabled), lead: b.querySelector('.lead').textContent };`);
    ok('影片的編輯面板（交付的那一支）：歸屬與公開程度整排停用，寫「客製：給 小明；交付之後不能改」與「要停止可以下架」', await t.until(`document.querySelector('#cv-box .cvlock')`) && same(await box(), { lock: '客製：給 小明；交付之後不能改', off: true, lead: '已交付的客製影片不能改歸屬與公開程度；要停止可以下架。' }), await box());
    if (phone) await t.fitsOk('編輯面板（交付的那一支）');
    await t.run(`document.querySelector('#cv-box').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('videos-edit-delivered');
    // 先關掉面板再開另一支（手機的面板從底部升起、蓋住清單）
    const closeEdit = async () => { await t.press('#edit [data-act="close"]', 800); await t.until(`!document.body.classList.contains('is-editing')`); };
    await closeEdit();
    await t.press(`.row[data-id="${V.a01}"] .row__title`, 900);
    ok('一般的那一支：說明寫「選「方案」「單片解鎖」或「客製專屬」要先指定創作者」，沒有鎖', await t.until(`document.querySelector('#cv-box [data-cv-owner="${V.a01}"]')`) && (await box()).lead.includes('選「方案」「單片解鎖」或「客製專屬」要先指定創作者') && (await box()).lock === null && !(await box()).off, await box());
    if (phone) {
      const hit = await t.hitBox('#cv-box .seg__item:not(:disabled)');
      ok('手機：編輯面板的五種公開程度，按得到的範圍也至少 44×44', hit.length === 5 && hit.every(([, w, , h]) => w >= 44 && h >= 43.5), hit);
    }
    await t.run(`document.querySelector('#cv-box').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('videos-edit');
    await closeEdit();

    /* ---------- 訂單：客製影片 ---------- */
    console.log(`\n${where}：訂單的客製影片`);
    await t.hash('#/club/orders', '訂單');
    const filter = async (k) => { await t.press(`[data-name="club-orders"] .seg__item[data-value="${k}"]`); await t.until(`document.querySelector('[data-name="club-orders"] .seg__item.is-on')?.dataset.value === '${k}' && !document.querySelector('#view .empty')?.textContent.includes('讀取中')`); await b.sleep(500); };
    const row = (id) => t.run(`const r = document.querySelector('[data-order="${id}"]'); if (!r) return null; const q = (s) => r.querySelector(s); return { title: q('.row__title').textContent, meta: q('.row__meta').textContent, req: q('[data-or-req]')?.textContent ?? null, reqKids: q('[data-or-req]')?.children.length ?? -1, rs: q('[data-or-req-state]')?.textContent ?? null, state: q('[data-or-state]').textContent, grey: q('[data-or-state]').classList.contains('is-void'), dot: q('[data-or-state] .dot').className, color: getComputedStyle(q('[data-or-state]')).color, vt: getComputedStyle(q('[data-or-state]')).viewTransitionName, notice: q('[data-or-notice]')?.textContent ?? null, acts: [...r.querySelectorAll('.member__acts .btn')].map((x) => x.textContent) };`);
    await filter('paid');
    await t.until(`document.querySelector('[data-order="${d.oA}"]')`);
    const a = await row(d.oA);
    ok('「已生效」裡那一張客製影片：標題「給 卡拉的旅行日記 的客製影片 · US$20.00」，種類寫「客製影片」', a.title === `給 ${DEMO.creator.name} 的客製影片 · US$20.00` && a.meta.startsWith(`客製影片 · ${fanName} · `), a);
    ok('寫需求的開頭（後台給的前 30 字加「…」），一律當純文字放（標籤照字面顯示，不會變成網頁的東西）', a.req === `需求：${[...LONG].slice(0, 30).join('')}…` && a.reqKids === 0 && !(await t.run('return !!window.__xss;')), a.req);
    ok('寫請求的狀態「請求：製作中 · 說好 3 天交付」；右邊照舊是「已生效」；只有一顆「標成已退款」', a.rs === '請求：製作中 · 說好 3 天交付' && a.state === '已生效' && !a.grey && same(a.acts, ['標成已退款']), a);
    ok('狀態那一格有自己的過渡名字（標完時形變過去）', a.vt === `ors-${d.oA}`, a.vt);
    // 按「標成已退款」：寫原因的那一段長出來
    const fold = `[data-or-fold="${d.oA}"]`, refundOpen = `[data-club="ord-refund-open:${d.oA}"]`, refundGo = `[data-club="ord-refund:${d.oA}"]`, note = `[data-or-note="${d.oA}"]`;
    let c = await t.center(refundOpen);
    await t.castOn();
    await t.sampleStart(`Math.round(document.querySelector('${fold}').getBoundingClientRect().height)`, 800);
    await b.click(c[0], c[1]);
    await b.sleep(950);
    await t.castOff('orders-refund-open');
    const hs = await t.sampleRead(), end = hs[hs.length - 1];
    ok('按「標成已退款」：寫原因的那一段長出來（有過渡：中間的高度一格一格變），游標在原因那一格，按鈕標成展開', end > 40 && between(hs, 2, end - 2) >= 2 && await t.run(`return document.activeElement === document.querySelector('${note}') && document.querySelector('${refundOpen}').getAttribute('aria-expanded') === 'true';`), hs);
    ok('那一段常駐一行後果：「標成已退款之後：請求結束、不能再交付，這筆收入不算給創作者，不能復原。錢由你在網站外退給粉絲。」', (await t.text(`${fold} .club__text`)) === '標成已退款之後：請求結束、不能再交付，這筆收入不算給創作者，不能復原。錢由你在網站外退給粉絲。', await t.text(`${fold} .club__text`));
    if (phone) await t.tapOk('「標成已退款」那一段', [refundOpen, note, refundGo]);
    await t.press(refundGo, 400);
    const armed = () => t.run(`return document.querySelector('${refundGo}')?.classList.contains('danger-confirm') ?? false;`);
    const reqNow = async () => (await adminOrder(d.oA)).request.status;
    ok('沒寫原因就按「確認標成已退款」：提醒「標成已退款要寫原因，粉絲看得到」，按鈕沒有變紅，還沒送出', await t.toastIs('標成已退款要寫原因，粉絲看得到') && !(await armed()) && (await reqNow()) === 'paid', [await t.toastNow(), await armed()]);
    await b.sleep(400);
    await t.type(note, '做不出來，已在網站外退款');
    await t.press(refundGo, 300);
    ok('寫了原因按第一下：按鈕變紅，提示寫後果「再按一次，標成已退款：請求結束、這筆收入不算給創作者，不能復原」；還沒送出', await t.toastIs('再按一次，標成已退款：請求結束、這筆收入不算給創作者，不能復原') && await armed() && (await reqNow()) === 'paid', [await t.toastNow(), await armed()]);
    await t.clean('訂單（標成已退款按了第一下）');
    await t.fitsOk('訂單（標成已退款按了第一下）');
    await t.shot('orders-refund-armed', true);
    // 檢查與截圖花了時間：等 3 秒的紅色退掉，再按一下回到「等第二下」，馬上按第二下
    ok('3 秒內沒按第二下：紅色自己退掉，還沒送出', await t.until(`!document.querySelector('${refundGo}')?.classList.contains('danger-confirm')`, 4500) && (await reqNow()) === 'paid');
    await t.press(refundGo, 250);
    c = await t.center(refundGo);
    await t.run(`window.__vt = 0; if (!window.__vtSpy) { window.__vtSpy = true; const s0 = document.startViewTransition.bind(document); document.startViewTransition = (fn) => { window.__vt++; return s0(fn); }; } return true;`);
    await t.castOn();
    await t.sampleStart(`document.getAnimations().filter((x) => String((x.effect && x.effect.pseudoElement) || '').includes('ors-${d.oA}')).length`, 1200);
    await b.click(c[0], c[1]);
    ok('按第二下：提示「已標成已退款：這筆收入不算給創作者了，錢請在網站外退給 …」', await t.toastIs(`已標成已退款：這筆收入不算給創作者了，錢請在網站外退給 ${fanName}`), await t.toastNow());
    await b.sleep(1300);
    await t.castOff('orders-refund-done');
    const morphs = await t.sampleRead();
    const z = await row(d.oA), paidColor = (await t.run(`const o = [...document.querySelectorAll('[data-order] [data-or-state]')].find((s) => s.textContent === '已生效'); return o ? getComputedStyle(o).color : '';`));
    ok('那一列的狀態形變成「已退款」（狀態那一格自己做過渡）', z.state === '已退款' && morphs.some((n) => n > 0) && (await t.run('return window.__vt;')) >= 1, { state: z.state, frames: morphs.length, hit: morphs.filter((n) => n > 0).length });
    ok('已退款的那一列：右邊灰色的「已退款」（點是灰的、字比「已生效」淡），請求寫「已退款」，「標成已退款」與原因那一段收掉', z.grey && z.dot.includes('is-unpublished') && !!paidColor && z.color !== paidColor && z.rs.startsWith('請求：已退款') && z.acts.length === 0 && !(await t.run(`return !!document.querySelector('${fold}');`)), { z, paidColor });
    const oa = await adminOrder(d.oA);
    ok('後台：請求已退款，訂單照舊是已生效', oa.request.status === 'refunded' && oa.status === 'paid', oa);
    await t.clean('訂單（已退款）');
    await t.run(`document.querySelector('[data-order="${d.oA}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('orders-refunded');

    // 逾時：一張已經跟著婉拒取消了（畫面還是舊的）、一張的請求另一張已經付了
    await filter('expired');
    ok('「逾時」：兩張客製影片的訂單都在，都可以按「確認收款」', await t.until(`document.querySelector('[data-club="ord-confirm:${d.oD}"]') && document.querySelector('[data-club="ord-confirm:${d.oC1}"]')`), await t.texts('[data-order] .row__title'));
    must(await kara('POST', `/api/creator/custom/${d.rD}/decline`, { reason: '這個題材我不拍' }), '卡拉婉拒 rD');
    await t.press(`[data-club="ord-confirm:${d.oD}"]`, 300);
    await t.press(`[data-club="ord-confirm:${d.oD}"]`, 300);
    ok('畫面讀到之後創作者才婉拒（那一張跟著取消），業主按兩次「確認收款」：照後台的字寫原因，一個字都不改；那一張從「逾時」拿掉', await t.until(`document.querySelector('.toast')?.textContent === ${JSON.stringify(T.declined)}`) && await t.until(`!document.querySelector('[data-order="${d.oD}"]')`), await t.toastNow());
    await b.sleep(3200);
    ok('那句比較長，停得比較久（3 秒之後還在）', (await t.toastNow()) === T.declined, await t.toastNow());
    await b.sleep(300);
    await t.press(`[data-club="ord-confirm:${d.oC1}"]`, 300);
    await t.press(`[data-club="ord-confirm:${d.oC1}"]`, 300);
    ok(`逾時的那一張按兩次「確認收款」（同一個請求後來的那一張也付了）：提示「已確認收款：…請求改成製作中」，後面接著後台的提示「${T.twice('…')}」`,
      await t.toastIs(T.twice(d.oC2)) && (await t.toastNow()) === `已確認收款：給 ${DEMO.creator.name} 的客製影片，請求改成製作中。${T.twice(d.oC2)}` && (await adminOrder(d.oC1)).status === 'paid', await t.toastNow());
    await b.sleep(900);

    // 要處理的：另一張帶著後台的提示
    await filter('todo');
    await t.until(`document.querySelector('[data-order="${d.oC2}"] [data-or-notice]')`);
    const n2 = await row(d.oC2);
    ok(`「要處理的」那一張（重複付款）：照後台的字寫提示「${T.otherPaid}」，請求寫「製作中」`, n2.notice === T.otherPaid && n2.rs === '請求：製作中 · 說好 5 天交付' && n2.state === '等確認', n2);
    await t.clean('訂單（要處理的，有提示）');
    await t.fitsOk('訂單（要處理的，有提示）');
    await t.run(`document.querySelector('[data-order="${d.oC2}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
    await t.shot('orders-notice');
    if (!phone) {
      await t.hash('#/todo', '待辦');
      ok('待辦的訂單那一段也寫同一句提示', await t.until(`document.querySelector('[data-todo="orders"] [data-order="${d.oC2}"] [data-or-notice]')?.textContent === ${JSON.stringify(T.otherPaid)}`), await t.text('[data-todo="orders"]'));
      await t.shot('todo-notice');
      await t.hash('#/club/orders', '訂單');
      await filter('todo');
    }
    await t.press(`[data-club="ord-confirm:${d.oC2}"]`, 300);
    await t.press(`[data-club="ord-confirm:${d.oC2}"]`, 300);
    ok('照樣按兩次「確認收款」：後台不讓確認，照後台的字寫原因', await t.until(`document.querySelector('.toast')?.textContent === ${JSON.stringify(T.late)}`) && (await adminOrder(d.oC2)).status === 'claimed', await t.toastNow());
    await b.sleep(900);
    await t.press(`[data-club="ord-reject-open:${d.oC2}"]`);
    await t.type(`[data-or-note="${d.oC2}"]`, '重複付款，已在網站外退款');
    await t.press(`[data-club="ord-reject:${d.oC2}"]`);
    ok('照提示退回那一張：退回了，從「要處理的」拿掉', await t.toastIs(`訂單 ${d.oC2} 已退回`) && await t.until(`!document.querySelector('[data-order="${d.oC2}"]')`) && (await adminOrder(d.oC2)).status === 'rejected', await t.toastNow());
    await b.sleep(600);

    // 全部：跟著婉拒取消的、單片解鎖的
    await filter('all');
    await t.until(`document.querySelector('[data-order="${d.oD}"]') && document.querySelector('[data-order="${vo.id}"]')`);
    const od = await row(d.oD), ov = await row(vo.id);
    ok('「全部」：跟著婉拒取消的那一張寫「已取消」與「請求：創作者婉拒了」，沒有按鈕', od.state === '已取消' && od.rs === '請求：創作者婉拒了 · 說好 2 天交付' && od.acts.length === 0, od);
    ok('單片解鎖的訂單：標題「單片解鎖「冬天的山：長篇紀錄片」」、種類「單片解鎖的影片」', ov.title === `單片解鎖「冬天的山：長篇紀錄片」 · US$${(vo.amount / 100).toFixed(2)}` && ov.meta.startsWith('單片解鎖的影片 · 小明 · '), ov);
    await t.clean('訂單（全部）');
    await t.fitsOk('訂單（全部）');
    await t.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
    await t.shot('orders-all');

    // 上傳與檔案（R2）：刪已交付的客製影片（a05，交付給小明）的檔案。後台只刪檔案、片庫那一筆留著（回傳的 kept），
    // 確認字與刪完的說明要照這個寫，不能寫「一起移除」（段 2 第二輪對手檢查）。一般的影片、整個作品照舊寫「一起移除」
    console.log(`\n${where}：上傳與檔案（刪已交付的客製影片的檔案）`);
    const A05 = `${DEMO.folder}/a05.mp4`, A01 = `${DEMO.folder}/a01.mp4`;
    const r2Conf = (key) => t.run(`const el = [...document.querySelectorAll('[data-r2confirm]')].find((x) => x.dataset.r2confirm === ${JSON.stringify(key)}); return el ? { open: !el.classList.contains('is-closed'), text: el.querySelector('.r2confirm > span').textContent } : null;`);
    await t.hash('#/r2', '上傳與檔案');
    ok('上傳與檔案：讀到作品資料夾裡的 a05、a01', await t.until(`document.querySelector(${JSON.stringify(`[data-r2file="${A05}"]`)}) && document.querySelector(${JSON.stringify(`[data-r2file="${A01}"]`)})`, 12000));
    await b.sleep(500);
    await t.press(`[data-r2ask="folder:${DEMO.folder}"]`, 800);
    const cDir = await r2Conf('folder:' + DEMO.folder);
    ok('刪整個作品的確認：一般的 5 支照舊寫「一起移除」，交付的那 1 支寫「只刪檔案，片庫那一筆會留著、不會移除，但買到的人就看不了」',
      !!cDir && cDir.open && /片庫裡的 5 支影片一起移除/.test(cDir.text) && cDir.text.includes('；已交付的客製影片 1 支只刪檔案，片庫那一筆會留著、不會移除，但買到的人就看不了。'), cDir);
    await t.press(`[data-r2ask="file:${A01}"]`, 800);
    const c01 = await r2Conf('file:' + A01);
    ok('刪一般影片（a01）的檔案的確認：照舊寫「片庫裡那一支（已上架）也會一起移除」', !!c01 && c01.open && c01.text.includes('片庫裡那一支（已上架）也會一起移除，網站上就看不到了'), c01);
    await t.press(`[data-r2ask="file:${A05}"]`, 800);
    const c05 = await r2Conf('file:' + A05);
    ok('刪交付的那一支（a05）的檔案的確認：寫「只刪檔案，片庫裡那一筆會留著、不會移除，但 小明 就看不了」，不寫「一起移除」',
      !!c05 && c05.open && c05.text.includes('它是交付給 小明 的客製影片：只刪檔案，片庫裡那一筆會留著、不會移除，但 小明 就看不了') && !c05.text.includes('一起移除'), c05);
    if (phone) { await t.fitsOk('上傳與檔案（刪交付的那一支的確認）'); await t.tapOk('上傳與檔案（刪交付的那一支的確認）', [`[data-r2confirm="file:${A05}"] button`]); }
    await t.shot('r2-confirm-delivered');
    if (!phone) {
      await t.press(`[data-r2confirm="file:${A05}"] [data-r2no]`, 700);
      ok('按「取消」：確認收起來，檔案還在', !!(await r2Conf('file:' + A05)) && !(await r2Conf('file:' + A05)).open && !(await video(V.a05))?.missing);
    }

    if (phone) {
      // 最後一輪的最後（之前的畫面都還是正常的那一支）：在這一頁真的刪掉交付的那一支的檔案（片庫那一筆留著），
      // 再到影片的編輯面板按「從清單移除」兩次：後台不收，照後台的字寫
      await t.spy();
      await t.press(`[data-r2confirm="file:${A05}"] [data-r2del]`, 300);
      const note = (await t.until(`document.querySelector('.r2note')`, 10000)) ? await t.text('.r2note') : null;
      const v05 = await video(V.a05);
      ok('按「刪除」：送 DELETE /api/admin/r2/file；刪完寫「已交付的客製影片 1 支只刪了檔案，片庫那一筆留著，但買到的人看不了」，不寫「一起移除」',
        (await t.sent()).some(([how, url]) => how === 'DELETE' && url === '/api/admin/r2/file') && !!note && note.includes('已刪除「a05.mp4」；已交付的客製影片 1 支只刪了檔案，片庫那一筆留著，但買到的人看不了') && !note.includes('一起移除'), [note, await t.sent()]);
      ok('後台：片庫那一筆還在（找不到檔案），還是交付給小明', !!v05 && v05.missing === true && v05.delivered?.to === '小明', v05 && { missing: v05.missing, delivered: v05.delivered });
      await t.fitsOk('上傳與檔案（刪完交付的那一支）');
      await t.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
      await t.shot('r2-deleted-delivered');
      // 上面沒刪成（畫面的問題）：用網址刪，讓後面的檢查照樣跑（一個問題不蓋掉同一次的其他問題）
      if (!v05 || !v05.missing) await boss('DELETE', '/api/admin/r2/file', {}, { 'x-oo-name': encodeURIComponent(A05) });
      console.log(`\n${where}：已交付的影片不能從清單移除`);
      await t.reload();
      await t.hash('#/videos', '影片');
      await t.press(`.row[data-id="${V.a05}"] .row__title`, 900);
      await t.until(`document.querySelector('#edit [data-act="remove"]')`);
      await t.press('#edit [data-act="remove"]', 300);
      await t.press('#edit [data-act="remove"]', 300);
      ok(`按兩次「從清單移除」：照後台的字寫「${T.noDelete}」，片庫裡那一支還在、還是交付給小明`, await t.toastIs(T.noDelete) && (await video(V.a05))?.delivered?.to === '小明', await t.toastNow());
      await b.sleep(700);
    }

    ok(`${where}這一輪沒有程式錯誤`, b.errors.length === 0, b.errors);
    b.close(); b = null;
  }

  /* ==================== 電腦 1440×900 ==================== */
  const dD = await prepare(ming);
  ok('（電腦這一輪的資料：小明的三個請求與四張訂單）', Object.values(dD).every(Boolean), dD);
  await round(1440, 900, ming, '小明', dD);

  /* ==================== 手機 390×844 ==================== */
  const dM = await prepare(mei);
  ok('（手機這一輪的資料：小美的三個請求與四張訂單）', Object.values(dM).every(Boolean), dM);
  await round(390, 844, mei, '小美', dM);
} catch (e) {
  fail++;
  console.log('\n檢查中斷：' + (e && e.stack ? e.stack : e));
} finally {
  if (b) b.close();
  if (db) db.close();
  // 用一般的結束訊號：開發伺服器收到才會把聊天室、R2 的執行環境（workerd）一起收掉；強制結束會留下沒人管的 workerd（段 2 對手檢查）。
  // 等它自己結束，5 秒還沒結束才強制結束
  const under = workerdUnder(server.pid);
  await new Promise((r) => { if (server.exitCode !== null || server.signalCode !== null) { r(); return; } const t = setTimeout(() => { server.kill('SIGKILL'); r(); }, 5000); server.once('exit', () => { clearTimeout(t); r(); }); server.kill('SIGTERM'); });
  ok(`關掉開發伺服器之後，它開的 workerd（聊天室、R2 的執行環境，這一次 ${under.length} 個）一個都沒留下`, under.length > 0 && (await stillAlive(under)).length === 0, { under, left: await stillAlive(under) });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n收費方式的管理端畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n收費方式的管理端畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
