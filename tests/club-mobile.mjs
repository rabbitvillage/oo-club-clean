// 會員制度的手機畫面檢查（業主版-FR-003）：390×844（一般手機的大小），用真的瀏覽器一頁一頁看
// 用法：node tests/club-mobile.mjs            （加 --shots 會把畫面存到 Docs/preview/，檔名開頭是「業主版-手機-」）
// 每一頁都檢查：整頁沒有超出畫面（不會左右滑）、該按的東西按得到。
// 做法和 tests/club-ui.mjs 一樣：自己開一台開發伺服器（找一個沒人用的連接埠，暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料。不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, DEMO } from '../tools/club-seed.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const W = 390, H = 844;
const shots = process.argv.includes('--shots');
const PREVIEW = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-club-mobile-'));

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
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點（手指點下去和滑鼠點一下，對網頁來說是同一件事）
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null;`);
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  // 某個東西有沒有整個在畫面裡（左右）
  const inside = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 ? true : [Math.round(r.left), Math.round(r.right)];`);
  const shot = async (name) => { if (!shots) return; await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, `業主版-手機-${name}.png`)); };
  const dock = () => run(`return [...document.querySelectorAll('#dock .dock__item')].map((x) => x.textContent.trim());`);
  const menu = () => run(`return [...document.querySelectorAll('#dock-menu .nav__item')].map((x) => x.textContent.trim());`);

  console.log('\n手機：首頁與底部選單（小明）');
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/');
  await until(`document.querySelector('#dock [data-nav="me"] .avatar')`);
  const dk = await dock();   // 「我的」的前面是頭像（名字的第一個字）
  // 業主版-FR-023：四格都是一頁（首頁、創作者、搜尋、我的）；「影片」「短片」不佔格子，「我的」不再是彈出的選單
  ok('底部選單：首頁、創作者、搜尋、我的', dk.length === 4 && dk[0] === '首頁' && dk[1] === '創作者' && dk[2] === '搜尋' && dk[3] === DEMO.viewer.nick.slice(0, 1) + '我的', dk);
  ok('側欄沒有顯示（手機用底部選單）', await run(`return getComputedStyle(document.querySelector('#side')).display === 'none';`));
  await fitsOk('首頁');
  await shot('首頁');
  await b.sleep(600);
  await press('#dock [data-nav="me"]');
  ok('按「我的」：到「我的」那一頁（不是彈出的選單），方案與訂單讀到了', await until(`location.pathname.endsWith('/wallet.html') && document.querySelector('#holds .hold:not(.is-skel)') && document.querySelector('#ledger .led')`) && !(await run(`return !!document.querySelector('#dock-menu');`)), await text('#app'));
  await b.sleep(600);
  // 在「我的」那一頁打開「成為創作者」（那張創作者卡）
  await press('#me-creator');
  ok('按「成為創作者」：申請視窗打開，整個在畫面裡', await until(`document.querySelector('#apply-modal')`) && await until(`(() => { const r = document.querySelector('#apply-modal .sheet').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0; })()`), await inside('#apply-modal .sheet'));
  await b.sleep(600);
  ok('多行的欄位和一行的長得一樣（底色、圓角）', await run(`const t = getComputedStyle(document.querySelector('#apply-form textarea')), i = getComputedStyle(document.querySelector('#apply-form input')); return t.backgroundColor === i.backgroundColor && t.borderTopLeftRadius === i.borderTopLeftRadius && t.borderTopWidth === '0px';`), await run(`const t = getComputedStyle(document.querySelector('#apply-form textarea')); return [t.backgroundColor, t.borderTopLeftRadius, t.borderTopWidth];`));
  ok('「送出申請」在視窗裡看得到（太高時視窗裡可以捲）', await run(`const btn = document.querySelector('#apply-form button[type=submit]'); btn.scrollIntoView({ block: 'nearest' }); const r = btn.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0;`));
  await run(`document.querySelector('#apply-modal .sheet').scrollTop = 0; return true;`);
  await shot('申請視窗');
  await b.key('Escape');
  ok('按 Esc 關掉', await until(`!document.querySelector('#apply-modal')`));
  await b.sleep(600);
  await b.sleep(500);
  await fitsOk('我的');
  ok('全部訂單的每一張：金額與狀態在畫面裡', (await inside('.led__delta')) === true && (await inside('.led__left')) === true, await inside('.led__delta'));
  await run('window.scrollTo(0, 0); return true;');
  await shot('我的');

  console.log('\n手機：創作者清單、創作者頁、付款視窗');
  await press('#dock [data-nav="creators"]');
  ok('按底部的「創作者」：到創作者清單，那一項亮起來', await until(`location.pathname.endsWith('/creators.html') && document.querySelector('#dock [data-nav="creators"]')?.classList.contains('is-on') && document.querySelectorAll('.ccard').length === 2`));
  await b.sleep(500);
  ok('卡片一排一張，整張在畫面裡', (await inside('.ccard')) === true && await run(`const [a, c] = document.querySelectorAll('.ccard'); return c.getBoundingClientRect().top > a.getBoundingClientRect().bottom;`));
  await fitsOk('創作者清單');
  await shot('創作者清單');
  await press(`.ccard[data-creator-card="${demo.creatorId}"]`);
  ok('按卡拉的卡片：到創作者頁，方案讀到了', await until(`location.pathname.endsWith('/creator.html') && document.querySelectorAll('.plan:not(.is-skel)').length === 3`));
  await b.sleep(500);
  await fitsOk('創作者頁');
  // 業主版-FR-023：兩個以上方案改成可以左右滑的一排（不再直的疊三張）；第一張整張在畫面裡，下一張露出一點
  ok('方案卡是可以左右滑的一排：第一張整張在畫面裡，第二張在它右邊', (await inside('.plan')) === true && await run(`const p = [...document.querySelectorAll('.plan')].map((x) => x.getBoundingClientRect()); return Math.abs(p[1].top - p[0].top) < 2 && p[1].left > p[0].right && p[1].left < innerWidth;`));
  await run(`document.querySelector('#plans').scrollIntoView({ block: 'start', behavior: 'instant' }); return true;`);
  await shot('創作者頁');
  await press(`[data-plan="${demo.plans.silver}"] [data-buy]`);
  ok('按「升級到銀牌」：付款視窗打開，整個在畫面裡', await until(`document.querySelector('#pay-modal #pay-title')`) && await until(`(() => { const r = document.querySelector('#pay-modal .sheet').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0; })()`), await inside('#pay-modal .sheet'));
  await b.sleep(600);
  ok('買法的切換鈕沒有擠出去（每一個字都看得到）', await run(`const s = document.querySelector('#pay-modal .seg'); return !s || s.scrollWidth <= s.clientWidth + 1;`), await run(`const s = document.querySelector('#pay-modal .seg'); return s && [s.scrollWidth, s.clientWidth];`));
  ok('付款方式那一列與「前往付款」看得到（太高時視窗裡可以捲）', await run(`const btn = document.querySelector('#pay-go'); btn.scrollIntoView({ block: 'nearest' }); const r = btn.getBoundingClientRect(), m = document.querySelector('#pay-modal [data-method]').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0 && m.right <= innerWidth;`));
  await run(`document.querySelector('#pay-modal .sheet').scrollTop = 0; return true;`);
  await shot('付款視窗');
  await press('#pay-go');
  ok('按「前往付款」：付款這一步的金額、收款地址、「我已付款」都在畫面裡（可以捲）', await until(`document.querySelector('#pay-claim')`) && await run(`const M = document.querySelector('#pay-modal .sheet'); const a = document.querySelector('#pay-address').getBoundingClientRect(); const c = document.querySelector('#pay-claim'); c.scrollIntoView({ block: 'nearest' }); const r = c.getBoundingClientRect(); return a.right <= innerWidth && r.bottom <= innerHeight && M.getBoundingClientRect().right <= innerWidth;`), await inside('#pay-modal .sheet'));
  await run(`document.querySelector('#pay-modal .sheet').scrollTop = 0; return true;`);
  await shot('付款視窗-付款');
  // 這一張不付了：按兩次「取消這張訂單」
  await press('#pay-cancel');
  await b.sleep(300);
  await press('#pay-cancel');
  ok('按兩次「取消這張訂單」：視窗收起來', await until(`!document.querySelector('#pay-modal')`));

  console.log('\n手機：上鎖的播放頁');
  await goto('/watch.html?v=' + demo.videos.a06);
  ok('黃金的影片：播放區寫「黃金以上的方案專屬」，「看方案」在畫面裡', await until(`document.querySelector('#plan-lock strong')?.textContent === '黃金以上的方案專屬'`) && (await inside('#plan-gate')) === true);
  await b.sleep(400);
  await fitsOk('上鎖的播放頁');
  await shot('播放頁上鎖');

  console.log('\n手機：創作者後台（卡拉）');
  await logout();
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  // 業主版-FR-023：手機的選單改成「上方一列＋底部五格」（總覽、頁面、內容、會員、收入），沒帶 # 時先開「總覽」；細的檢查在 tests/studio-nav.mjs
  await goto('/studio.html');
  const sdock = () => run(`return { items: [...document.querySelectorAll('#sdock .dock__item')].map((x) => x.textContent.trim()), on: [...document.querySelectorAll('#sdock .dock__item.is-on')].map((x) => x.textContent.trim()), shown: getComputedStyle(document.querySelector('#sdock')).display !== 'none' };`);
  ok('創作者後台：先開「總覽」；選單是上方一列（回網站、總覽、看線上的頁面）與底部五格（總覽、頁面、內容、會員、收入），側欄不顯示', await until(`location.pathname.endsWith('/studio.html') && document.body.dataset.studio === 'home' && document.querySelectorAll('#sdock .dock__item').length === 5 && !document.querySelector('#todo-wait')`)
    && JSON.stringify(await sdock()) === JSON.stringify({ items: ['總覽', '頁面', '內容', '會員', '收入'], on: ['總覽'], shown: true })
    && await run(`const s = document.querySelector('#sbar'), r = s.getBoundingClientRect(); return getComputedStyle(document.querySelector('#side')).display === 'none' && getComputedStyle(s).display !== 'none' && r.top === 0 && r.height < 80 && document.querySelector('#sbar-back').textContent.trim() === '回網站' && document.querySelector('#sbar-title').textContent === '總覽' && !!document.querySelector('#sbar-live');`), [await sdock(), await run(`return document.querySelector('#sbar')?.textContent;`)]);
  await b.sleep(700);
  await fitsOk('創作者後台：總覽');
  await shot('創作者後台');
  await press('#sdock [data-dest="members"]');
  ok('底部的「會員」可以點：換到「方案」，「會員」亮起來，最上面有「方案｜等級｜支持者｜追蹤者」', await until(`document.querySelectorAll('.splan').length === 3 && location.hash === '#/plans'`) && (await sdock()).on.join() === '會員' && (await run(`return [...document.querySelectorAll('#ssub .seg__item')].map((x) => x.textContent).join();`)) === '方案,等級,支持者,追蹤者', await sdock());
  await b.sleep(700);
  await fitsOk('創作者後台：方案');
  ok('方案的「修改」「停售」在畫面裡', (await inside('.splan [data-plan-edit]')) === true && (await inside('.splan [data-plan-status]')) === true, [await inside('.splan [data-plan-edit]'), await inside('.splan [data-plan-status]')]);
  await shot('創作者後台-方案');
  await press('#sdock [data-dest="content"]');
  ok('底部的「內容」：換到「影片」', await until(`document.querySelectorAll('.svideo').length === 6 && location.hash === '#/videos'`) && (await sdock()).on.join() === '內容');
  await b.sleep(700);
  await fitsOk('創作者後台：影片');
  ok('影片的切換鈕與選單在畫面裡', (await inside('.svideo .seg')) === true && (await inside('.svideo [data-min-plan]')) === true, [await inside('.svideo .seg'), await inside('.svideo [data-min-plan]')]);
  ok('影片的小圖沒有蓋到片名', await run(`const r = document.querySelector('.svideo'); return r.querySelector('.mini').getBoundingClientRect().right <= r.querySelector('.row__title').getBoundingClientRect().left;`), await run(`const r = document.querySelector('.svideo'); return [r.querySelector('.mini').getBoundingClientRect().right, r.querySelector('.row__title').getBoundingClientRect().left];`));
  await shot('創作者後台-影片');
  for (const v of ['fans', 'earnings', 'levels']) {
    await run(`location.hash = '#/${v}'; return true;`);
    await until(`document.body.dataset.studio === '${v}' && !document.querySelector('#view .empty')?.textContent.includes('讀取中')`);
    await b.sleep(700);
    await fitsOk(`創作者後台：${{ fans: '支持者', earnings: '收入', levels: '等級' }[v]}`);
  }

  console.log('\n手機：管理端的會員制度（業主）');
  await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  await goto('/admin.html#/club');
  // 業主版-FR-023：手機沒有上方那一橫排，改成上方一列＋底部五格；分頁在網址裡，分頁列只列同一組（七個分頁的按鈕都還在頁面上，其餘收著）
  ok('管理端：只寫 #/club 到「申請」（標題「創作者」），分頁列只列「申請」「創作者」；底部五格是待辦、影片、訂單、創作者、更多', await until(`document.querySelectorAll('[data-name="club-tab"] .seg__item').length === 7 && document.querySelector('#view .box')`) && await run(`return [...document.querySelectorAll('[data-name="club-tab"] .seg__item')].filter((x) => x.offsetWidth > 0).map((x) => x.dataset.value).join() === 'apps,creators' && document.querySelector('#view h1').textContent === '創作者' && [...document.querySelectorAll('#dock .dock__item')].map((x) => x.textContent.replace(/\\d+/g, '').trim()).join() === '待辦,影片,訂單,創作者,更多' && getComputedStyle(document.querySelector('#side')).display === 'none';`), await run(`return [...document.querySelectorAll('#dock .dock__item')].map((x) => x.textContent.trim());`));
  await b.sleep(600);
  await fitsOk('管理端：會員制度');
  await shot('管理端會員制度');
  for (const t of ['creators', 'videos', 'orders', 'pay', 'rules']) {
    await run(`location.hash = '#/club/${t}'; return true;`);   // 業主版-FR-023：每個分頁有自己的網址（不在同一組的分頁，分頁列上按不到）
    await until(`document.querySelector('[data-name="club-tab"] .seg__item.is-on')?.dataset.value === '${t}' && !document.querySelector('#view .empty')?.textContent.includes('讀取中')`);
    await b.sleep(600);
    await fitsOk(`管理端：${{ creators: '創作者', videos: '影片歸屬', orders: '訂單', pay: '收款方式', rules: '全站規則' }[t]}`);
    if (t === 'pay') await shot('管理端收款方式');
  }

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
console.log(fail ? `\n會員制度的手機畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n會員制度的手機畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
