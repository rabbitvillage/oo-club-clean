// 創作者後台的骨架檢查（業主版-FR-023）：五個目的地、手機的上方一列與底部五格、總覽、貼文、各頁的整理
// 用法：node tests/studio-nav.mjs                 （加 --shots 資料夾 會把每一頁的畫面存到那個資料夾，手機與電腦各一份；不存進 Docs/）
// 先用手機的大小（390×844）跑一輪，再用電腦的大小（1440×900）看側欄。
// 做法和 tests/club-mobile.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠，暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料（卡拉是創作者，有自訂的頁面）。不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const W = 390, H = 844;
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-studio-nav-'));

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

// 一台瀏覽器要用的小工具
function tools(b, tag) {
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(400); };
  // 只差 # 的網址不會重新載入：要真的重新載入用這個
  const reload = async () => { await run(`setTimeout(() => location.reload(), 0); return true;`).catch(() => {}); await b.sleep(600); };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點；按完等過場結束（過場中的點擊會落在整頁上）
  const press = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
  const view = () => run(`return document.body.dataset.studio;`);
  const at = (v) => until(`document.body.dataset.studio === ${JSON.stringify(v)} && location.hash === ${JSON.stringify('#/' + v)}`);
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 可以按的東西有沒有小於 44×44（看得到的才算）
  const small = () => run(`return [...document.querySelectorAll('#sbar a, #sdock a, #view a, #view button, #view input, #view select, #view textarea, #view [data-grip], .toast button')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && (r.width < 43.5 || r.height < 43.5); }).slice(0, 8).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + String(el.className).trim().split(/\\s+/).join('.') + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));`);
  const tapOk = async (label) => { const s = await small(); ok(`${label}：可以按的東西都至少 44×44`, s.length === 0, s); };
  // 那個位置上按得到的是不是它（或它裡面的東西）
  const hit = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (top === el || el.contains(top));`);
  const box = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), shown: getComputedStyle(el).display !== 'none' && r.width > 0 };`);
  const shot = async (name) => { if (!shotsDir) return; await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(shotsDir, `${tag}-${name}.png`)); };
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  const type = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  const api = (method, path, body) => run(`const r = await fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { 'content-type': 'application/json' }${body === undefined ? '' : `, body: ${JSON.stringify(JSON.stringify(body))}`} }); return { status: r.status, data: await r.json().catch(() => null) };`);
  return { run, until, goto, reload, center, press, text, view, at, fitsOk, tapOk, hit, box, shot, toastIs, type, api };
}
const login = (b, email) => b.run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);

let b = null, d = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD, page: true });
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });

  /* ==================== 手機 390×844 ==================== */
  b = await open({ url: BASE + '/', width: W, height: H, dpr: shotsDir ? 2 : 1, wait: 1500 });
  const m = tools(b, '手機');
  const dockNow = () => m.run(`return { items: [...document.querySelectorAll('#sdock .dock__item')].map((x) => x.textContent.trim()), on: [...document.querySelectorAll('#sdock .dock__item.is-on')].map((x) => x.textContent.trim()), shown: getComputedStyle(document.querySelector('#sdock')).display !== 'none' };`);
  const subNow = () => m.run(`const s = document.querySelector('#ssub'); return s && getComputedStyle(s).display !== 'none' ? { items: [...s.querySelectorAll('.seg__item')].map((x) => x.textContent.trim()), on: s.querySelector('.seg__item.is-on')?.textContent.trim(), blob: Math.round(s.querySelector('.seg__blob').getBoundingClientRect().left - s.querySelector('.seg__item.is-on').getBoundingClientRect().left) } : null;`);

  console.log('\n手機：總覽、上方一列、底部五格（卡拉）');
  ok('卡拉登入', (await login(b, DEMO.creator.email)) === 200);
  await m.goto('/studio.html');
  ok('沒帶 # 時先開「總覽」', await m.until(`document.body.dataset.studio === 'home' && document.querySelector('[data-num="net"]') && !document.querySelector('#todo-wait')`), await m.view());
  await b.sleep(800);   // 等換頁的過場跑完再量、再按
  let dk = await dockNow();
  ok('底部五格：總覽、頁面、內容、會員、收入；亮著的是「總覽」；側欄不顯示', dk.shown && dk.items.join() === '總覽,頁面,內容,會員,收入' && dk.on.join() === '總覽' && await m.run(`return getComputedStyle(document.querySelector('#side')).display === 'none';`), dk);
  const dockBox = await m.box('#sdock');
  ok('底部五格固定在畫面底部，整排在畫面裡', dockBox.bottom <= H && dockBox.bottom >= H - 24 && dockBox.left >= 0 && dockBox.right <= W, dockBox);
  const back = await m.box('#sbar-back'), live = await m.box('#sbar-live');
  ok('上方一列：左邊「回網站」（至少 44 高、連到網站）、中間「總覽」、右邊「看線上的頁面」（44×44、連到自己的頁面）',
    (await m.text('#sbar-back')) === '回網站' && back.h >= 44 && back.top >= 0 && back.left < 60 && (await m.run(`return document.querySelector('#sbar-back').getAttribute('href');`)) === 'index.html'
    && (await m.text('#sbar-title')) === '總覽' && live.w >= 44 && live.h >= 44 && live.right <= W && (await m.run(`const a = document.querySelector('#sbar-live'); return a.getAttribute('href') === 'creator.html?id=${demo.creatorId}' && a.getAttribute('aria-label') === '看線上的頁面';`)), { back, live });
  ok('「回網站」「看線上的頁面」按得到（沒有被別的東西蓋住）', (await m.hit('#sbar-back')) && (await m.hit('#sbar-live')));
  const nums = await m.run(`return Object.fromEntries([...document.querySelectorAll('[data-num]')].map((x) => [x.dataset.num, x.querySelector('b').textContent]));`);
  ok('四個數字：我的實收（累計）、還沒結算、支持者、追蹤者', /^US\$\d/.test(nums.net) && /^US\$\d/.test(nums.unsettled) && nums.fans === '1' && nums.followers === '0'
    && (await m.run(`return [...document.querySelectorAll('[data-num] span')].map((x) => x.textContent).join();`)) === '我的實收（累計）,還沒結算,支持者,追蹤者', nums);
  ok('沒有要處理的事時寫「目前沒有要處理的事。」', (await m.text('#todo-none')) === '目前沒有要處理的事。', await m.text('#view'));
  ok('常用動作：發一則貼文、編輯頁面、看線上的頁面；只有一顆白色主按鈕', (await m.run(`return [...document.querySelectorAll('.sacts a')].map((x) => [x.textContent, x.getAttribute('href')]).join('|');`)) === `發一則貼文,#/posts|編輯頁面,#/page|看線上的頁面,creator.html?id=${demo.creatorId}` && (await m.run(`return document.querySelectorAll('.btn--primary').length;`)) === 1);
  ok('最近的收入：一筆（小明買銅牌），有「看全部」', (await m.run(`return document.querySelectorAll('#view .sfans .sfan').length;`)) === 1 && (await m.text('#view .sfans')).includes('小明') && (await m.run(`return document.querySelector('[data-go="earnings"]').getAttribute('href');`)) === '#/earnings');
  await m.fitsOk('總覽');
  await m.tapOk('總覽');
  await m.shot('總覽');

  console.log('\n手機：底部五格每一格到對的頁');
  await m.press('#sdock [data-dest="content"]');
  dk = await dockNow();
  let sub = await subNow();
  ok('按「內容」：到 #/videos，「內容」亮著，上方寫「內容」，最上面有「影片｜貼文」的切換', (await m.at('videos')) && dk.on.join() === '內容' && (await m.text('#sbar-title')) === '內容' && !!sub && sub.items.join() === '影片,貼文' && sub.on === '影片' && Math.abs(sub.blob) <= 1 && await m.until(`document.querySelectorAll('.svideo').length === 6`), { dk, sub });
  await b.sleep(600);
  await m.fitsOk('內容：影片');
  await m.tapOk('內容：影片');
  const card = await m.run(`const r = document.querySelector('.svideo'), c = r.getBoundingClientRect(), s = r.querySelector('.seg').getBoundingClientRect(), mini = r.querySelector('.mini').getBoundingClientRect(), t = r.querySelector('.row__title').getBoundingClientRect(); return { inside: c.left >= 0 && c.right <= innerWidth && s.left >= c.left && s.right <= c.right, card: getComputedStyle(r).backgroundColor !== 'rgba(0, 0, 0, 0)', sameRow: t.top < mini.bottom && t.left >= mini.right, setBelow: s.top >= mini.bottom };`);
  ok('影片一支一張卡：小圖與片名一行、設定在下面，都在卡片裡', card.inside && card.card && card.sameRow && card.setBelow, card);
  await m.shot('內容-影片');
  await m.press('#ssub .seg__item[data-value="posts"]');
  sub = await subNow();
  ok('按分段切換的「貼文」：到 #/posts，「內容」還亮著，切換的底色滑到「貼文」', (await m.at('posts')) && (await dockNow()).on.join() === '內容' && sub.on === '貼文' && Math.abs(sub.blob) <= 1 && !!(await m.box('#spost-form')), sub);
  await m.fitsOk('內容：貼文');
  await m.press('#sdock [data-dest="members"]');
  sub = await subNow();
  ok('按「會員」：到 #/plans，「會員」亮著，切換是「方案｜等級｜支持者｜追蹤者」', (await m.at('plans')) && (await dockNow()).on.join() === '會員' && (await m.text('#sbar-title')) === '會員' && sub.items.join() === '方案,等級,支持者,追蹤者' && sub.on === '方案' && await m.until(`document.querySelectorAll('.splan').length === 3`), sub);
  await b.sleep(600);
  await m.fitsOk('會員：方案');
  await m.tapOk('會員：方案');
  await m.shot('會員-方案');
  for (const [v, name] of [['levels', '等級'], ['fans', '支持者'], ['followers', '追蹤者']]) {
    await m.press(`#ssub .seg__item[data-value="${v}"]`);
    sub = await subNow();
    ok(`按分段切換的「${name}」：到 #/${v}，「會員」還亮著`, (await m.at(v)) && (await dockNow()).on.join() === '會員' && sub.on === name && Math.abs(sub.blob) <= 1 && await m.until(`!document.querySelector('#view .empty')?.textContent.includes('讀取中') && !document.querySelector('#view .note')?.textContent.includes('讀取中')`), sub);
    await b.sleep(500);
    await m.fitsOk(`會員：${name}`);
    await m.tapOk(`會員：${name}`);
    await m.shot(`會員-${name}`);
    if (v === 'fans') {
      const row = await m.run(`const r = document.querySelector('.sfan'), a = r.querySelector('.avatar').getBoundingClientRect(), main = r.querySelector('.sfan__main').getBoundingClientRect(), side = r.querySelector('.sfan__side').getBoundingClientRect(), chip = r.querySelector('.chip').getBoundingClientRect(), cnt = r.querySelector('.count').getBoundingClientRect(); return { n: document.querySelectorAll('.sfan').length, apart: main.right <= side.left + 1 && a.right <= main.left, chipRight: chip.left > a.right + 40 && chip.right <= innerWidth, countIn: cnt.right <= innerWidth && cnt.left >= main.left, plan: r.querySelector('.chip').textContent, spent: r.querySelector('.count').textContent, lead: document.querySelector('#view .lead').textContent };`);
      ok('支持者：一位（和總覽的數字一樣）；方案標籤在右邊（沒有掉到頭像下面），名字與右邊的字沒有互相蓋到', row.n === Number(nums.fans) && row.apart && row.chipRight && row.countIn && row.plan === '銅牌' && /^花了 US\$/.test(row.spent), row);
      ok('支持者的說明照實寫：買方案、單片解鎖、客製影片、打賞都算', row.lead.includes('買方案、單片解鎖、客製影片、打賞都算'), row.lead);
    }
    if (v === 'followers') ok('追蹤者：人數和總覽的數字一樣', (await m.text('#view .head .note')) === `${nums.followers} 位`, await m.text('#view .head .note'));
  }
  await m.press('#sdock [data-dest="earnings"]');
  // 業主版-FR-026：「收入」多了「收費方式」，最上面有分段切換（收入、收費方式），亮著「收入」
  sub = await subNow();
  ok('按「收入」：到 #/earnings，「收入」亮著，分段切換是「收入」「收費方式」、亮著「收入」', (await m.at('earnings')) && (await dockNow()).on.join() === '收入' && (await m.text('#sbar-title')) === '收入' && !!sub && sub.items.join() === '收入,收費方式' && sub.on === '收入' && Math.abs(sub.blob) <= 1 && await m.until(`document.querySelectorAll('.smoney__item b').length === 4 && document.querySelector('#view .sfans .sfan')`), sub);
  await b.sleep(500);
  const earn = await m.run(`const b = [...document.querySelectorAll('.smoney__item b')].map((x) => x.textContent), r = document.querySelector('#view .sfans .sfan'), main = r.querySelector('.sfan__main').getBoundingClientRect(), side = r.querySelector('.sfan__side').getBoundingClientRect(), a = r.querySelector('.avatar').getBoundingClientRect();
    return { b, payoutFirst: document.querySelector('#payout-form').getBoundingClientRect().top < document.querySelector('.smoney').getBoundingClientRect().top, apart: main.right <= side.left + 1 && a.right <= main.left && side.right <= innerWidth, amounts: [...r.querySelectorAll('.sfan__side > *')].every((x) => { const q = x.getBoundingClientRect(); return q.left >= side.left - 1 && q.right <= innerWidth && x.scrollWidth <= x.clientWidth + 1; }), lead: document.querySelector('#view .lead').textContent };`);
  ok('收入的「我的實收」「還沒結算」和總覽的數字一樣（同一個來源）', earn.b[2] === nums.net && earn.b[3] === nums.unsettled, [earn.b, nums]);
  ok('收入：收款資料在最上面（在四個數字前面）', earn.payoutFirst === true);
  ok('收入的每一筆：金額整個在畫面裡，和左邊的字沒有互相蓋到', earn.apart && earn.amounts, earn);
  await m.fitsOk('收入');
  await m.tapOk('收入');
  await m.shot('收入');
  await m.press('#ssub .seg__item[data-value="pricing"]');
  sub = await subNow();
  ok('按分段切換的「收費方式」：到 #/pricing，「收入」還亮著，五種收費方式都列出來', (await m.at('pricing')) && (await dockNow()).on.join() === '收入' && !!sub && sub.on === '收費方式' && Math.abs(sub.blob) <= 1 && await m.until(`document.querySelectorAll('[data-sale-now]').length === 5`), sub);
  await b.sleep(500);
  await m.fitsOk('收入：收費方式');
  await m.tapOk('收入：收費方式');
  await m.shot('收入-收費方式');
  await m.press('#sdock [data-dest="content"]');
  ok('再按「內容」：回到上次看的那一頁（貼文）', (await m.at('posts')) && (await subNow()).on === '貼文');
  await m.press('#sdock [data-dest="home"]');
  ok('按「總覽」：回到 #/home', (await m.at('home')) && (await dockNow()).on.join() === '總覽');

  console.log('\n手機：「頁面」（頁面編輯器）');
  await m.press('#sdock [data-dest="page"]', 300);
  ok('按「頁面」：到 #/page，頁面編輯器出現', (await m.at('page')) && await m.until(`document.querySelector('#pg-form') && document.querySelector('#pg-frame')`));
  await b.sleep(1200);
  const pg = await m.run(`const i = document.querySelector('#pg-insp').getBoundingClientRect(), s = document.querySelector('#pg-stage').getBoundingClientRect(), bar = document.querySelector('#sbar').getBoundingClientRect(); return { dock: getComputedStyle(document.querySelector('#sdock')).display, back: document.querySelector('#sbar-back').textContent.trim(), href: document.querySelector('#sbar-back').getAttribute('href'), title: document.querySelector('#sbar-title').textContent, h1: document.querySelector('#view h1').textContent, inspTop: Math.round(i.top), stage: [Math.round(s.top), Math.round(s.bottom)], bar: Math.round(bar.bottom), pageH: document.documentElement.scrollHeight, vh: innerHeight };`);
  ok('在「頁面」時不顯示底部五格；左上是「‹ 後台」（回 #/home）；標題寫「頁面」', pg.dock === 'none' && pg.back === '後台' && pg.href === '#/home' && pg.title === '頁面' && pg.h1 === '頁面', pg);
  // 頁面編輯器改造之後（業主版-FR-023）：底部多一條編輯用的工具列（56 高），設定那一張收在它的上面
  ok('頁面編輯器的高度照樣正常：設定那一張收在底部工具列（56 高）的上面（露出 76）、畫布從上方那一列下面一直到它的上緣、整頁不用捲', pg.inspTop === H - 56 - 76 && Math.abs(pg.stage[1] - pg.inspTop) <= 1 && pg.stage[0] >= pg.bar && pg.pageH <= pg.vh, pg);
  await m.fitsOk('頁面');
  await m.shot('頁面');
  await m.press('#sbar-back');
  ok('按「‹ 後台」：回到總覽，底部五格回來了，左上變回「回網站」', (await m.at('home')) && (await dockNow()).shown && (await m.text('#sbar-back')) === '回網站' && (await m.run(`return document.querySelector('#sbar-back').getAttribute('href');`)) === 'index.html');

  console.log('\n手機：總覽的「要注意的事」');
  // 存一份草稿（改一句話），總覽要出現「還沒發佈」那一條
  const ed = (await m.api('GET', '/api/creator/page')).data;
  const saved = await m.api('PUT', '/api/creator/page/draft', { page: { ...ed.page, head: { ...(ed.page.head || {}), tagline: '草稿裡的新一句話' } }, seq: ed.seq });
  ok('（用後台的網址存一份草稿）', saved.status === 200 && saved.data.changes >= 1, saved);
  await m.reload();
  ok('有草稿時：出現「頁面有 N 處還沒發佈」那一條', await m.until(`document.querySelector('[data-todo="draft"]')`) && /^頁面有 \d+ 處還沒發佈/.test(await m.text('[data-todo="draft"] b')) && !(await m.box('#todo-none')), await m.text('.stodos'));
  await b.sleep(800);
  await m.tapOk('總覽（有要注意的事）');
  await m.shot('總覽-要注意的事');
  await m.press('[data-todo="draft"]', 300);
  ok('按那一條：到 #/page，上面寫著草稿還沒發佈', (await m.at('page')) && await m.until(`document.querySelector('#pg-note')?.dataset.state === 'draft'`), await m.text('#pg-note'));
  await b.sleep(1000);
  const drop = await m.api('DELETE', '/api/creator/page/draft', { seq: (await m.api('GET', '/api/creator/page')).data.seq });
  // 沒填收款資料、沒有販售中的方案也各有一條（把收款資料清掉看一次，再放回去）
  await m.api('PATCH', '/api/creator/profile', { payout: '' });
  await m.run(`location.hash = '#/home'; return true;`);
  await m.reload();
  ok('草稿放棄之後那一條不見了；收款資料是空的時候出現「還沒填收款資料」，按了到 #/earnings', drop.status === 200 && await m.until(`document.querySelector('[data-todo="payout"]')`) && !(await m.box('[data-todo="draft"]')) && (await m.run(`return document.querySelector('[data-todo="payout"]').getAttribute('href');`)) === '#/earnings', await m.text('.stodos'));
  await m.api('PATCH', '/api/creator/profile', { payout: DEMO.creator.payout });
  // 業主鎖住頁面、把頁面退回預設：各有一條，附業主寫的說明（業主是另一個登入狀態）
  const boss = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  const locked = await boss('PUT', `/api/admin/club/creators/${demo.creatorId}/page/lock`, { locked: true, note: '封面不合規定，請換一張' });
  await m.reload();
  ok('業主鎖住頁面時：出現「業主暫時鎖住了頁面的編輯」，附業主的說明，按了到 #/page', locked.status === 200 && await m.until(`document.querySelector('[data-todo="locked"]')`) && (await m.text('[data-todo="locked"]')).includes('業主暫時鎖住了頁面的編輯') && (await m.text('[data-todo="locked"]')).includes('封面不合規定，請換一張') && (await m.run(`return document.querySelector('[data-todo="locked"]').getAttribute('href');`)) === '#/page', await m.text('#view'));
  await m.fitsOk('總覽（頁面被鎖住）');
  await boss('PUT', `/api/admin/club/creators/${demo.creatorId}/page/lock`, { locked: false });
  const wiped = await boss('POST', `/api/admin/club/creators/${demo.creatorId}/page/reset`, { note: '放了不能放的東西，先退回預設' });
  await m.reload();
  ok('業主把頁面退回預設時：出現「業主把你的頁面退回了預設的樣子」，附業主的說明；鎖住那一條不見了', wiped.status === 200 && await m.until(`document.querySelector('[data-todo="reset"]')`) && (await m.text('[data-todo="reset"]')).includes('放了不能放的東西，先退回預設') && !(await m.box('[data-todo="locked"]')) && (await m.run(`return document.querySelector('[data-todo="reset"]').getAttribute('href');`)) === '#/page', await m.text('#view'));

  console.log('\n手機：貼文');
  await b.sleep(600);
  await m.run(`location.hash = '#/posts'; return true;`);
  ok('#/posts：發文框、字數 0 / 2,000、說明「所有人都看得到」、按鈕叫「發文」而且還不能按；還沒有貼文', (await m.at('posts')) && await m.until(`document.querySelector('#view .empty')?.textContent.includes('還沒有貼文')`) && (await m.text('#spost-count')) === '0 / 2,000' && (await m.text('.spform__foot span')).includes('所有人都看得到') && (await m.text('#spost-go')) === '發文' && (await m.run(`return document.querySelector('#spost-go').disabled;`)) === true, await m.text('#view'));
  await b.sleep(600);
  await m.type('#spost-body', 'x'.repeat(2001));
  ok('打了 2,001 個字：字數變紅、「發文」不能按', (await m.text('#spost-count')) === '2,001 / 2,000' && (await m.run(`return document.querySelector('#spost-count').classList.contains('is-over') && document.querySelector('#spost-go').disabled;`)) === true);
  await m.type('#spost-body', '這週五晚上上新片。\n- 先看預告\n**記得來**');
  ok('打了字：字數跟著變、「發文」可以按', (await m.text('#spost-count')) === '24 / 2,000' && (await m.run(`return document.querySelector('#spost-go').disabled;`)) === false, await m.text('#spost-count'));
  await m.tapOk('內容：貼文');
  await m.press('#spost-go', 300);
  ok('按「發文」：出現提示，清單多了這一則（清單、粗體照格式畫），發文框清空', (await m.toastIs('已發文')) && await m.until(`document.querySelectorAll('.spost').length === 1`) && (await m.run(`const p = document.querySelector('.spost__body'); return p.querySelector('li')?.textContent === '先看預告' && p.querySelector('strong')?.textContent === '記得來' && document.querySelector('#spost-body').value === '' && document.querySelector('#spost-go').disabled;`)) === true, await m.text('.sposts'));
  const pid = await m.run(`return document.querySelector('.spost').dataset.post;`);
  ok('觀眾看得到的那一份也有這一則', (await m.api('GET', '/api/creators/' + demo.creatorId)).data.posts.items.some((p) => p.id === pid && p.body.includes('這週五晚上上新片')));
  await b.sleep(900);
  await m.tapOk('內容：貼文（有一則）');
  await m.shot('內容-貼文');
  await m.press('.spost__del', 400);
  ok('按一次「刪除」：先問「再按一次刪除」，貼文還在', (await m.text('.spost__del')) === '再按一次刪除' && (await m.run(`return document.querySelector('.spost__del').classList.contains('is-armed') && document.querySelectorAll('.spost').length === 1;`)) === true && (await m.api('GET', '/api/creators/' + demo.creatorId)).data.posts.items.length === 1);
  await m.press('.spost__del', 300);
  ok('再按一次：刪掉了，清單空了，觀眾那邊也沒有了', (await m.toastIs('貼文已刪除')) && await m.until(`document.querySelectorAll('.spost').length === 0`) && (await m.api('GET', '/api/creators/' + demo.creatorId)).data.posts.items.length === 0);

  console.log('\n手機：影片選「單片解鎖」還沒填價錢');
  await b.sleep(700);
  await m.press('#ssub .seg__item[data-value="videos"]');
  await m.until(`document.querySelectorAll('.svideo').length === 6`);
  await b.sleep(600);
  const vid = demo.videos.a01, saved0 = async () => (await m.api('GET', '/api/creator/videos')).data.items.find((v) => v.id === vid);
  await m.press(`[data-vid="${vid}"] .seg__item[data-value="paid"]`, 900);
  ok('公開的那一支選「單片解鎖」：那一列標出「填上價錢才會生效」，寫著現在還是「公開」；後台其實還沒改', await m.until(`document.querySelector('[data-vid="${vid}"].is-unsaved .svideo__warn')`) && (await m.text(`[data-vid="${vid}"] .svideo__warn`)).includes('填上價錢才會生效') && (await m.text(`[data-vid="${vid}"] .svideo__warn`)).includes('現在還是「公開」') && (await saved0()).visibility === 'public', [await m.text(`[data-vid="${vid}"]`), await saved0()]);
  await m.fitsOk('內容：影片（有一列還沒存）');
  await m.shot('內容-影片-單片解鎖沒填價錢');
  await m.run(`const i = document.querySelector('[data-price="${vid}"]'); i.value = '2.5'; i.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('填上 2.5：存好了，提醒消失', (await m.toastIs('要單片解鎖才看得到，解鎖 US$2.50')) && await m.until(`!document.querySelector('.svideo__warn') && !document.querySelector('.svideo.is-unsaved')`) && (await saved0()).visibility === 'paid' && (await saved0()).price === 250, await saved0());
  await m.reload();
  ok('重新整理之後還是「單片解鎖」US$2.50，沒有提醒', (await m.at('videos')) && await m.until(`document.querySelector('[data-vid="${vid}"] .seg__item.is-on')?.dataset.value === 'paid' && document.querySelector('[data-price="${vid}"]')?.value === '2.50'`) && !(await m.box('.svideo__warn')), await m.text(`[data-vid="${vid}"]`));

  console.log('\n手機：規則說明、停售的復原');
  await b.sleep(700);
  await m.run(`location.hash = '#/plans'; return true;`);
  await m.at('plans');
  await m.until(`document.querySelectorAll('.splan').length === 3`);
  await b.sleep(700);
  const foldH = () => m.run(`return Math.round(document.querySelector('#rule-plans').getBoundingClientRect().height);`);
  ok('方案的長說明收著：只有一行重點與「規則說明」', (await foldH()) === 0 && (await m.run(`return document.querySelector('[data-rule="plans"]').getAttribute('aria-expanded');`)) === 'false' && (await m.run(`return document.querySelectorAll('#sview > .lead').length;`)) === 0, await foldH());
  await m.press('[data-rule="plans"]', 120);
  const mid = await foldH();
  await b.sleep(700);
  const full = await foldH();
  ok('按「規則說明」：全文展開（高度是慢慢長出來的，有過渡），寫著價錢的規則', full > 60 && mid < full && (await m.run(`return document.querySelector('[data-rule="plans"]').getAttribute('aria-expanded');`)) === 'true' && (await m.text('#rule-plans')).includes('價錢的規則：30 天 US$1.00～US$1,000.00'), { mid, full });
  await m.fitsOk('會員：方案（說明展開）');
  await m.press('[data-rule="plans"]', 700);
  ok('再按一次：收起來', (await foldH()) === 0);
  const gold = demo.plans.gold, planOn = async () => (await m.api('GET', '/api/creator/plans')).data.items.find((p) => p.id === gold).status;
  await m.press(`[data-plan-status="${gold}"]`, 300);
  ok('按黃金的「停售」：馬上生效，提示裡有一顆「復原」', (await m.toastIs('已停售「黃金」')) && (await m.text('.toast button')) === '復原' && await m.until(`document.querySelector('.splan[data-id="${gold}"]')?.classList.contains('is-retired')`) && (await planOn()) === 'retired', await m.text('.toast'));
  await b.sleep(700);
  await m.tapOk('會員：方案（有復原的提示）');
  const undoAt = await m.run(`const r = document.querySelector('.toast button').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  await b.click(undoAt[0], undoAt[1]);
  ok('按「復原」：恢復販售', (await m.toastIs('「黃金」恢復販售')) && await m.until(`!document.querySelector('.splan[data-id="${gold}"]')?.classList.contains('is-retired')`) && (await planOn()) === 'active', await planOn());
  await m.run(`location.hash = '#/levels'; return true;`);
  await m.at('levels');
  await b.sleep(600);
  await m.press('[data-rule="levels"]', 600);
  ok('等級的說明寫「每 US$1 得 100 分」（不是每 US$0.01 得 1 分）', (await m.text('#rule-levels')).includes('每 US$1 得 100 分') && !(await m.text('#view')).includes('US$0.01'), await m.text('#rule-levels'));

  console.log('\n手機：原有的網址照舊可用');
  for (const v of ['followers', 'fans', 'earnings', 'page', 'home']) {
    await m.run(`location.hash = '#/${v}'; return true;`);
    ok(`#/${v}`, (await m.at(v)) && (await dockNow()).on.length === 1);
    await b.sleep(500);
  }
  ok('手機：整個過程頁面沒有程式錯誤', b.errors.length === 0, b.errors);
  b.close(); b = null;

  /* ==================== 電腦 1440×900 ==================== */
  console.log('\n電腦：側欄');
  d = await open({ url: BASE + '/', width: 1440, height: 900, dpr: 1, wait: 1500 });
  const c = tools(d, '電腦');
  ok('卡拉登入', (await login(d, DEMO.creator.email)) === 200);
  await c.goto('/studio.html');
  ok('沒帶 # 時先開「總覽」，側欄亮著「總覽」', await c.until(`document.body.dataset.studio === 'home' && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'home' && !document.querySelector('#todo-wait')`));
  await d.sleep(800);
  const side = await c.run(`return { brand: document.querySelector('#side .brand').textContent, list: [...document.querySelectorAll('#side .nav > .nav__label, #side .nav > .nav__item')].map((x) => (x.classList.contains('nav__label') ? '[' + x.textContent + ']' : x.textContent.trim())), foot: [...document.querySelectorAll('#side .side__foot .nav__item')].map((x) => x.textContent.trim()), order: [...document.querySelectorAll('#side [data-view]')].map((x) => x.dataset.view), tops: [...document.querySelectorAll('#side .nav > .nav__label, #side .nav > .nav__item, #side .side__foot .nav__item')].map((x) => Math.round(x.getBoundingClientRect().top)) };`);
  // 業主版-FR-026：最後一組多了「收費方式」；客製影片關著（示範資料的預設）時沒有「客製」
  ok('側欄的項目與順序：站名與「創作者後台」；總覽、頁面、小標「內容」影片 貼文、小標「會員」方案 等級 支持者 追蹤者、收入 收費方式；最下面「看線上的頁面」「回到網站」',
    side.brand.includes('創作者後台') && side.list.join() === '總覽,頁面,[內容],影片,貼文,[會員],方案,等級,支持者,追蹤者,收入,收費方式' && side.foot.join() === '看線上的頁面,回到網站'
    && side.order.join() === 'home,page,videos,posts,plans,levels,fans,followers,earnings,pricing' && side.tops.every((t, i) => !i || t > side.tops[i - 1]), side);
  ok('電腦沒有上方那一列、底部五格', (await c.run(`return [getComputedStyle(document.querySelector('#sbar')).display, getComputedStyle(document.querySelector('#sdock')).display, getComputedStyle(document.querySelector('#side')).display].join();`)) === 'none,none,flex');
  await c.shot('總覽');
  const inkOn = () => c.run(`const ink = document.querySelector('#side .nav__ink').getBoundingClientRect(), on = document.querySelector('#side .nav__item.is-on').getBoundingClientRect(); return Math.abs(ink.top - on.top) < 2 && Math.abs(ink.height - on.height) < 2;`);
  for (const [v, name] of [['videos', '影片'], ['posts', '貼文'], ['plans', '方案'], ['levels', '等級'], ['fans', '支持者'], ['followers', '追蹤者'], ['earnings', '收入'], ['pricing', '收費方式'], ['page', '頁面'], ['home', '總覽']]) {
    await c.press(`#side [data-view="${v}"]`, 900);
    ok(`按側欄的「${name}」：到 #/${v}，選中的底色滑到它上面，標題是「${name}」`, (await c.at(v)) && (await c.run(`return document.querySelector('#side .nav__item.is-on')?.dataset.view;`)) === v && (await inkOn()) && (await c.text('#view h1')) === name && (await c.run(`const s = document.querySelector('#ssub'); return !s || getComputedStyle(s).display === 'none';`)), [await c.view(), await c.text('#view h1')]);
    if (v !== 'page') await c.until(`!document.querySelector('#view .empty')?.textContent.includes('讀取中')`);
    await d.sleep(400);
    await c.fitsOk(`電腦：${name}`);
    await c.shot(name);
  }
  await c.goto('/studio.html#/followers');
  await c.reload();
  ok('直接開 studio.html#/followers：就是追蹤者那一頁', (await c.at('followers')) && (await c.text('#view h1')) === '追蹤者');
  ok('電腦：整個過程頁面沒有程式錯誤', d.errors.length === 0, d.errors);
  d.close(); d = null;

  /* ==================== 中間的寬度 768×900（900 以下一律是手機的排法） ==================== */
  console.log('\n768 寬：也是上方一列＋底部五格');
  d = await open({ url: BASE + '/', width: 768, height: 900, dpr: 1, wait: 1500 });
  const t = tools(d, '平板');
  ok('卡拉登入', (await login(d, DEMO.creator.email)) === 200);
  await t.goto('/studio.html#/plans');
  ok('768 寬：側欄不顯示，上方一列與底部五格都在，「會員」亮著，有分段切換', (await t.at('plans')) && await t.until(`document.querySelectorAll('.splan').length === 3`) && (await t.run(`return [getComputedStyle(document.querySelector('#side')).display, getComputedStyle(document.querySelector('#sbar')).display, getComputedStyle(document.querySelector('#sdock')).display, getComputedStyle(document.querySelector('#ssub')).display, document.querySelector('#sdock .is-on')?.textContent.trim()].join();`)) === 'none,grid,flex,flex,會員');
  await d.sleep(700);
  await t.fitsOk('768 寬：方案');
  await t.tapOk('768 寬：方案');
  ok('768 寬：整個過程頁面沒有程式錯誤', d.errors.length === 0, d.errors);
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
console.log(fail ? `\n創作者後台的骨架：${fail} 項沒過（共 ${pass + fail} 項）` : `\n創作者後台的骨架：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
