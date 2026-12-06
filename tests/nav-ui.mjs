// 觀眾端導覽骨架的畫面檢查（業主版-FR-023）：底部四格、側欄、返回鍵、「我的」、搜尋、登入之後接著做
// 用法：node tests/nav-ui.mjs            （加 --shots 資料夾 會把畫面存到那個資料夾；不給就不存）
// 做法和 tests/club-mobile.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠，暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料，用真的滑鼠點。不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, DEMO } from '../tools/club-seed.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const at = process.argv.indexOf('--shots');
const SHOTS = at > 0 && process.argv[at + 1] ? resolve(process.argv[at + 1]) : '';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-nav-ui-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 這支檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

const browsers = [];
// 開一個瀏覽器，附上這支檢查用的小工具
async function browser(width, height, start = '/') {
  const b = await open({ url: BASE + start, width, height, dpr: SHOTS ? 2 : 1, wait: 1500 });
  browsers.push(b);
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  // 換頁之後先等過場結束再按（過場進行中的點擊會落在整頁上）
  const settle = () => b.sleep(700);
  const goto = async (p) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + p)}; }, 0); return true;`).catch(() => {}); await b.sleep(500); await until(`document.readyState === 'complete' && window.Shell`); await settle(); };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g, ' ').trim() ?? null;`);
  const texts = (sel) => run(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.replace(/\\s+/g, ' ').trim());`);
  const type = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  const api = (method, p, body) => run(`const r = await fetch(${JSON.stringify(p)}, { method: ${JSON.stringify(method)}, headers: { 'content-type': 'application/json' }, body: ${method === 'GET' ? 'undefined' : JSON.stringify(JSON.stringify(body || {}))} }); let d = null; try { d = await r.json(); } catch (e) {} return { status: r.status, data: d };`);
  // 整頁有沒有超出畫面（會不會左右滑）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
  const dock = () => run(`return { shown: getComputedStyle(document.querySelector('#dock')).display !== 'none', items: [...document.querySelectorAll('#dock .dock__item')].map((x) => x.dataset.nav), on: [...document.querySelectorAll('#dock .dock__item.is-on')].map((x) => x.dataset.nav) };`);
  const sideOn = () => run(`return [...document.querySelectorAll('#side .nav__item.is-on')].map((x) => x.textContent.replace(/\\s+/g, ' ').trim());`);
  const size = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.left), Math.round(r.top)];`);
  const shot = async (name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(SHOTS, `${name}.png`)); };
  const path = () => run(`return location.pathname + location.search;`);
  return { b, run, until, settle, goto, center, press, text, texts, type, login, logout, api, fitsOk, dock, sideOn, size, shot, path };
}

try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  const A02 = demo.videos.a02, A04 = demo.videos.a04, A01 = demo.videos.a01;

  /* ============ 手機 390×844（小明）============ */
  console.log('\n手機 390：底部四格（小明）');
  let m = await browser(390, 844);
  ok('小明登入', (await m.login(DEMO.viewer.email)) === 200);
  await m.goto('/');
  let d = await m.dock();
  ok('底部選單四格：首頁、創作者、搜尋、我的；首頁那一格亮著', d.shown && d.items.join() === 'home,creators,search,me' && d.on.join() === 'home', d);
  ok('「我的」那一格：前面是頭像字，文字是「我的」', (await m.text('#dock [data-nav="me"]')) === DEMO.viewer.nick.slice(0, 1) + '我的', await m.text('#dock [data-nav="me"]'));
  ok('沒有側欄、沒有收合按鈕、沒有彈出的帳號選單', await m.run(`return getComputedStyle(document.querySelector('#side')).display === 'none' && getComputedStyle(document.querySelector('#side-toggle')).display === 'none' && !document.querySelector('#dock-menu');`));
  ok('每一格至少 44 高', await m.run(`return [...document.querySelectorAll('#dock .dock__item')].every((x) => x.getBoundingClientRect().height >= 44 && x.getBoundingClientRect().width >= 44);`));
  const hero = await m.size('.hero');
  ok('主打區約佔畫面的六成，下一段的標題露在第一個畫面裡', hero && hero[1] <= 844 * 0.66 && await m.run(`const h = [...document.querySelectorAll('#app > .sec:not([hidden]) h2')].find((x) => x.getClientRects().length); return !!h && h.getBoundingClientRect().top < innerHeight - 90;`), hero);
  ok('首頁的區塊順序：繼續觀看、追蹤中的新影片、直式短片、影片', (await m.run(`return [...document.querySelectorAll('#app > section.sec')].map((s) => s.id).filter((x) => ['resume', 'fresh', 'shorts', 'videos'].includes(x)).join();`)) === 'resume,fresh,shorts,videos');
  ok('「追蹤中的新影片」：小明有卡拉的方案，列出卡拉的影片（最多 12 支）', await m.until(`(() => { const s = document.querySelector('#fresh'); const n = s.querySelectorAll('.card').length; return !s.hidden && s.getClientRects().length && n >= 1 && n <= 12; })()`), await m.run(`return document.querySelector('#fresh')?.outerHTML.slice(0, 200);`));
  const mag = await m.size('.hero__find');
  ok('主打圖右上有放大鏡（44×44）', mag && mag[0] >= 44 && mag[1] >= 44 && mag[2] > 300, mag);
  await m.fitsOk('首頁');
  await m.shot('手機-首頁');

  await m.press('.hero__find');
  ok('按放大鏡：到搜尋頁，「搜尋」那一格亮', await m.until(`location.pathname.endsWith('/search.html') && document.querySelector('#dock [data-nav="search"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();
  await m.fitsOk('搜尋頁');
  await m.shot('手機-搜尋-空的');
  await m.press('#dock [data-nav="creators"]');
  ok('按「創作者」：到創作者清單，那一格亮', await m.until(`location.pathname.endsWith('/creators.html') && document.querySelector('#dock [data-nav="creators"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();
  await m.press('#dock [data-nav="me"]');
  ok('按「我的」：到「我的」那一頁（wallet.html），那一格亮', await m.until(`location.pathname.endsWith('/wallet.html') && document.querySelector('#dock [data-nav="me"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();
  await m.press('#dock [data-nav="home"]');
  ok('按「首頁」：回首頁，那一格亮', await m.until(`/\\/(index\\.html)?$/.test(location.pathname) && document.querySelector('#dock [data-nav="home"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();

  console.log('\n手機 390：第二層的頁面（亮進來的那一格、返回鍵）');
  // 從首頁點一支影片
  await m.run(`document.querySelector('#grid a.card[data-watch="${A02}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.press(`#grid a.card[data-watch="${A02}"] .thumb`);
  ok('從首頁點影片：到播放頁，底部亮的是「首頁」', await m.until(`location.pathname.endsWith('/watch.html') && document.querySelector('#dock [data-nav="home"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();
  const bk = await m.size('#back');
  ok('播放頁左上有返回鍵（44×44，圓的）', bk && bk[0] === 44 && bk[1] === 44 && bk[2] < 24 && bk[3] < 24 && await m.run(`const s = getComputedStyle(document.querySelector('#back')); return s.position === 'fixed' && s.borderRadius === '50%';`), bk);
  await m.fitsOk('播放頁');
  await m.shot('手機-播放頁-返回鍵');
  await m.press('#back');
  ok('按返回鍵：回上一頁（首頁）', await m.until(`/\\/(index\\.html)?$/.test(location.pathname)`), await m.path());
  await m.settle();
  // 從創作者那一格進去：創作者清單 → 卡拉 → 影片
  await m.goto('/creators.html');
  ok('創作者清單：手機一個畫面至少看得到兩位', await m.until(`document.querySelectorAll('.ccard').length === 2`) && await m.run(`const c = document.querySelectorAll('.ccard')[1].getBoundingClientRect(); return c.top > 0 && c.bottom < innerHeight - 76;`), await m.run(`return [...document.querySelectorAll('.ccard')].map((c) => Math.round(c.getBoundingClientRect().bottom));`));
  ok('創作者清單：標題下面有「直播」（到直播清單）與搜尋框', (await m.run(`return document.querySelector('#clist-live')?.getAttribute('href');`)) === 'live.html' && !!(await m.size('#clist-q')));
  await m.fitsOk('創作者清單');
  await m.shot('手機-創作者清單');
  await m.type('#clist-q', '阿哲');
  ok('在搜尋框打「阿哲」：只剩阿哲', await m.until(`document.querySelectorAll('.ccard').length === 1 && document.querySelector('.ccard__name').textContent.includes('阿哲')`), await m.texts('.ccard__name'));
  await m.type('#clist-q', '');
  await m.until(`document.querySelectorAll('.ccard').length === 2`);
  await m.settle();
  await m.press(`.ccard[data-creator-card="${demo.creatorId}"] .ccard__name`);
  ok('點卡拉：到創作者頁，底部亮「創作者」，左上有返回鍵', await m.until(`location.pathname.endsWith('/creator.html') && document.querySelector('#dock [data-nav="creators"].is-on') && document.querySelectorAll('#dock .is-on').length === 1 && document.querySelector('#back')`), await m.dock());
  await m.until(`document.querySelector('a.card[data-watch="${A02}"]')`);
  await m.settle();
  ok('返回鍵沒有壓到創作者的頭像', await m.run(`const a = document.querySelector('.creator__avatar'), k = document.querySelector('#back').getBoundingClientRect(); if (!a) return true; const r = a.getBoundingClientRect(); return r.top >= k.bottom || r.left >= k.right;`));
  await m.shot('手機-創作者頁-返回鍵');
  await m.press(`a.card[data-watch="${A02}"] .thumb`);
  ok('從創作者頁點影片：到播放頁，底部亮的還是「創作者」（進來的那一格）', await m.until(`location.pathname.endsWith('/watch.html') && document.querySelector('#dock [data-nav="creators"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await m.dock());
  await m.settle();
  await m.press('#back');
  ok('按返回鍵：回到卡拉的創作者頁', await m.until(`location.pathname.endsWith('/creator.html')`), await m.path());
  await m.settle();
  // 影片卡片上的創作者名字：可以點的範圍加大（名字下緣再往下 14 也算）
  await m.goto('/');
  const by = await m.run(`const el = document.querySelector('#grid .card__by'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + 12), y: Math.round(r.bottom + 14), h: Math.round(parseFloat(getComputedStyle(el, '::after').height)) };`);
  await m.b.click(by.x, by.y);
  ok('卡片上的創作者名字：可以點的範圍 44 高以上（點名字下面一點也到創作者頁）', by.h >= 44 && await m.until(`location.pathname.endsWith('/creator.html')`), [by, await m.path()]);
  await m.settle();

  console.log('\n手機 390：「我的」（小明）');
  await m.api('PUT', `/api/fan/creators/${demo.creatorId}/follow`);
  await m.api('PUT', `/api/me/progress/${A02}`, { at: 40, secs: 100, done: false });
  await m.goto('/wallet.html');
  await m.until(`document.querySelector('#holds .hold:not(.is-skel)') && document.querySelector('#ledger .led')`);
  await m.settle();
  ok('標題是「我的」；帳號卡寫暱稱', (await m.run(`return document.title;`)).startsWith('我的') && (await m.text('.me__name')) === DEMO.viewer.nick, await m.text('#wallet'));
  ok('創作者卡：「成為創作者」，按了打開申請視窗', (await m.text('#me-creator .hold__name')) === '成為創作者' && await m.press('#me-creator') && await m.until(`document.querySelector('#apply-modal #apply-form')`), await m.text('#me-creator'));
  await m.settle();
  await m.b.key('Escape');
  await m.until(`!document.querySelector('#apply-modal')`);
  await m.settle();
  ok('沒有要付款的訂單：那一段整個不出現', !(await m.run(`return !!document.querySelector('#open');`)));
  ok('我的方案：卡拉的銅牌', (await m.text('#holds .hold')).includes(DEMO.creator.name) && (await m.text('#holds .hold')).includes('銅牌'), await m.text('#holds'));
  ok('繼續觀看：看到一半的那一支', (await m.run(`return document.querySelectorAll('#resume a.card[data-watch="${A02}"]').length;`)) === 1, await m.text('#resume'));
  ok('追蹤中：卡拉，還有「看全部」（到創作者清單的「我追蹤的」）', (await m.texts('#following .me__person-name')).join() === DEMO.creator.name && (await m.run(`return document.querySelector('#following .me__all')?.getAttribute('href');`)) === 'creators.html?show=following', await m.text('#following'));
  ok('區塊的順序：我的方案、繼續觀看、買過的影片、追蹤中、全部訂單、更改密碼與登出', (await m.run(`return [...document.querySelectorAll('#app > section')].map((s) => s.id).join();`)) === 'wallet,holds,resume,bought,following,ledger,me-acts', await m.run(`return [...document.querySelectorAll('#app > section')].map((s) => s.id);`));
  ok('最下面有「更改密碼」與「登出」，都至少 44 高', await m.run(`return ['#me-password', '#me-logout'].every((s) => { const el = document.querySelector(s); return el && el.getBoundingClientRect().height >= 44; });`));
  await m.fitsOk('我的（小明）');
  await m.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await m.shot('手機-我的-小明');
  // 開三張還沒付的訂單（打賞）：要付款的訂單出現、「我的」那一格有數字、全部訂單（連示範資料那一張共 4 張）先列 3 張
  let o1 = null;
  for (let i = 0; i < 3; i++) o1 = await m.api('POST', '/api/fan/orders', { kind: 'tip', creator: demo.creatorId, amount: 100 + i, method: 'usdt-trc20', idem: 'nav-ui-tip-' + i });
  await m.goto('/wallet.html');
  ok('有還沒完成的訂單：「要付款的訂單」出現（3 張），按得到', o1.status === 200 && await m.until(`document.querySelector('#open [data-order="${o1.data?.order?.id}"]')`) && (await m.text('#open h2')) === '要付款的訂單' && (await m.run(`return document.querySelectorAll('#open [data-order]').length;`)) === 3, [o1.status, await m.text('#open')]);
  ok('底部「我的」那一格右上寫張數（3）', (await m.text('#dock .dock__num')) === '3', await m.text('#dock [data-nav="me"]'));
  ok('全部訂單：先列最近 3 張，有「看全部」', (await m.run(`return document.querySelectorAll('#ledger .led').length;`)) === 3 && !!(await m.size('#ledger-all')), await m.run(`return document.querySelectorAll('#ledger .led').length;`));
  await m.settle();
  await m.press('#ledger-all');
  ok('按「看全部」：展開全部（4 張）', await m.until(`document.querySelectorAll('#ledger .led').length === 4 && !document.querySelector('#ledger-all')`), await m.run(`return document.querySelectorAll('#ledger .led').length;`));
  await m.settle();
  await m.press('#me-password');
  ok('按「更改密碼」：打開更改密碼的視窗', await m.until(`document.querySelector('#auth-modal')?.dataset.mode === 'password'`));
  await m.settle();
  await m.b.key('Escape');
  await m.until(`!document.querySelector('#auth-modal')`);
  await m.settle();
  await m.press('#me-logout');
  ok('按「登出」：這一頁換成訪客的樣子（一句說明與「登入或註冊」）', await m.until(`document.querySelector('#wallet-login')?.textContent === '登入或註冊' && !document.querySelector('#ledger')`), await m.text('#app'));
  ok('訪客的「我的」那一格：人像圖示，文字還是「我的」', (await m.text('#dock [data-nav="me"]')) === '我的' && await m.run(`return !!document.querySelector('#dock [data-nav="me"] svg') && !document.querySelector('#dock [data-nav="me"] .avatar');`));
  await m.settle();
  await m.fitsOk('我的（訪客）');
  await m.shot('手機-我的-訪客');

  console.log('\n手機 390：「我的」（卡拉，創作者）');
  ok('卡拉登入', (await m.login(DEMO.creator.email)) === 200);
  await m.goto('/wallet.html');
  ok('創作者卡：「創作者後台」，連到 studio.html', await m.until(`document.querySelector('#me-creator .hold__name')?.textContent === '創作者後台'`) && (await m.run(`return document.querySelector('#me-creator').getAttribute('href');`)) === 'studio.html', await m.text('#me-creator'));
  await m.fitsOk('我的（卡拉）');
  await m.shot('手機-我的-卡拉');
  await m.logout();

  console.log('\n手機 390：搜尋頁');
  await m.goto('/search.html');
  const tiles = await m.texts('#cats .tile .tile__name');
  ok('還沒打字：分類方格（動畫、短片、電影、其他）加一格「直播」', tiles.join() === '動畫,短片,電影,其他,直播', tiles);
  ok('分類那一格連到首頁只看那個分類；直播連到直播清單', /^index\.html\?series=.+#videos$/.test(await m.run(`return document.querySelector('#cats .tile').getAttribute('href');`)) && (await m.run(`return document.querySelector('#cats [data-tile="live"]').getAttribute('href');`)) === 'live.html');
  ok('分類方格每一格至少 44 高', await m.run(`return [...document.querySelectorAll('#cats .tile')].every((x) => x.getBoundingClientRect().height >= 44);`));
  await m.type('#q', '漁港');
  ok('打「漁港」：找到影片（片名裡有漁港）', await m.until(`document.querySelectorAll('#hit-grid .card').length >= 1 && [...document.querySelectorAll('#hit-grid .card__title')].every((x) => x.textContent.includes('漁港'))`), await m.texts('#hit-grid .card__title'));
  ok('網址帶著 ?q=', (await m.run(`return new URLSearchParams(location.search).get('q');`)) === '漁港');
  await m.fitsOk('搜尋頁（有結果）');
  await m.shot('手機-搜尋-有結果');
  await m.type('#q', '卡拉');
  ok('打「卡拉」：先列創作者（卡拉的旅行日記），再列她的影片', await m.until(`document.querySelector('#hit-creators [data-hit-creator="${demo.creatorId}"]')`) && (await m.run(`const a = document.querySelector('#hit-creators'), v = document.querySelector('#hit-videos'); return !!v && !!(a.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING) && document.querySelector('#hit-creators .me__person').getAttribute('href').startsWith('creator.html?id=');`)), await m.text('#search-body'));
  await m.type('#q', 'zzzz');
  ok('找不到：寫「找不到符合的結果。」', await m.until(`document.querySelector('#search-empty')?.textContent === '找不到符合的結果。'`), await m.text('#search-body'));
  await m.type('#q', '');
  ok('清掉：回到分類方格', await m.until(`document.querySelectorAll('#cats .tile').length === 5`));
  await m.goto('/search.html?q=' + encodeURIComponent('雲海'));
  ok('網址帶 ?q=雲海：一打開就是結果', await m.until(`document.querySelector('#q').value === '雲海' && document.querySelectorAll('#hit-grid .card').length >= 1`), await m.text('#search-body'));

  console.log('\n手機 390：訪客點要登入的影片 → 登入 → 自動到那支影片');
  await m.goto('/');
  await m.run(`document.querySelector('#grid a.card[data-watch="${A04}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.press(`#grid a.card[data-watch="${A04}"] .thumb`);
  ok('訪客點銀牌的影片：登入視窗的說明寫「方案專屬」，不寫「註冊之後就能觀看」', await m.until(`document.querySelector('#auth-modal')`) && /「銀牌」以上的方案專屬/.test(await m.text('#auth-modal .sheet__lead')), await m.text('#auth-modal .sheet__lead'));
  await m.settle();
  await m.b.key('Escape');
  await m.until(`!document.querySelector('#auth-modal')`);
  await m.settle();
  await m.run(`document.querySelector('#grid a.card[data-watch="${A02}"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await m.press(`#grid a.card[data-watch="${A02}"] .thumb`);
  ok('訪客點「登入會員」才能看的影片：不前往，跳出登入視窗', await m.until(`document.querySelector('#auth-modal')`) && !(await m.path()).includes('watch.html'), await m.path());
  await m.settle();
  await m.press('#auth-modal .seg__item[data-value="login"]');
  await m.until(`document.querySelector('#auth-modal').dataset.mode === 'login'`);
  await m.settle();
  ok('「登入」那一頁：按鈕下面寫「忘記密碼？請聯絡網站的業主重設。」', (await m.text('#auth-modal .sheet__forgot')) === '忘記密碼？請聯絡網站的業主重設。' && await m.run(`return document.querySelector('#auth-modal .sheet__forgot').getClientRects().length > 0;`), await m.text('#auth-modal .sheet__forgot'));
  await m.shot('手機-登入視窗');
  await m.type('#auth-form [name=email]', DEMO.viewer.email);
  await m.type('#auth-form [name=pw]', DEMO.password);
  await m.press('#auth-form button[type=submit]');
  ok('登入成功：自動到那支影片的播放頁，已經是會員', await m.until(`location.pathname.endsWith('/watch.html') && new URLSearchParams(location.search).get('v') === '${A02}' && document.documentElement.classList.contains('is-member')`, 10000), await m.path());
  await m.settle();
  // 這台裝置登入過：之後不管從哪裡打開，都先開「登入」
  await m.logout();
  await m.goto('/creator.html?id=' + demo.creatorId);
  await m.until(`document.querySelector('#follow') && !document.querySelector('.plan.is-skel')`);
  await m.api('DELETE', `/api/fan/creators/${demo.creatorId}/follow`).catch(() => {});
  await m.settle();
  await m.press('#follow');
  ok('這台裝置登入過：訪客按「追蹤」跳出的視窗先開「登入」那一頁', await m.until(`document.querySelector('#auth-modal')?.dataset.mode === 'login'`), await m.run(`return document.querySelector('#auth-modal')?.dataset.mode;`));
  await m.settle();
  await m.type('#auth-form [name=email]', DEMO.viewer.email);
  await m.type('#auth-form [name=pw]', DEMO.password);
  await m.press('#auth-form button[type=submit]');
  ok('登入成功：替他把「追蹤」按下去（變成「追蹤中」）', await m.until(`document.querySelector('#follow')?.getAttribute('aria-pressed') === 'true'`, 10000), await m.text('#follow'));
  ok('整個過程頁面沒有程式錯誤（手機）', m.b.errors.length === 0, m.b.errors.map((e) => String(e).split('\n')[0]));
  m.b.close();

  /* ============ 直接打開播放頁（沒有上一頁）============ */
  console.log('\n手機 390：直接打開播放頁');
  m = await browser(390, 844, '/watch.html?v=' + A01);
  await m.until(`document.querySelector('#back')`);
  await m.settle();
  ok('沒有紀錄時播放頁亮「首頁」', (await m.dock()).on.join() === 'home', await m.dock());
  await m.press('#back');
  ok('沒有同站的上一頁：按返回鍵回首頁', await m.until(`/\\/(index\\.html)?$/.test(location.pathname)`), await m.path());
  await m.goto('/live.html');
  ok('直播清單（沒有指定場次）：沒有返回鍵；沒有紀錄時…這裡剛從首頁來，亮「首頁」', !(await m.run(`return !!document.querySelector('#back');`)) && (await m.dock()).on.length === 1, await m.dock());
  ok('整個過程頁面沒有程式錯誤（直接打開）', m.b.errors.length === 0, m.b.errors.map((e) => String(e).split('\n')[0]));
  m.b.close();

  /* ============ 800 寬：一樣是底部四格，沒有抽屜 ============ */
  console.log('\n800 寬：底部四格，沒有抽屜按鈕');
  const t = await browser(800, 800);
  d = await t.dock();
  ok('800 寬：底部選單四格，首頁亮著', d.shown && d.items.join() === 'home,creators,search,me' && d.on.join() === 'home', d);
  ok('800 寬：沒有側欄，也沒有抽屜按鈕', await t.run(`return getComputedStyle(document.querySelector('#side')).display === 'none' && getComputedStyle(document.querySelector('#side-toggle')).display === 'none';`));
  for (const [nav, file] of [['creators', 'creators.html'], ['search', 'search.html'], ['me', 'wallet.html']]) {
    await t.press(`#dock [data-nav="${nav}"]`);
    ok(`800 寬：按「${{ creators: '創作者', search: '搜尋', me: '我的' }[nav]}」到 ${file}，那一格亮`, await t.until(`location.pathname.endsWith('/${file}') && document.querySelector('#dock [data-nav="${nav}"].is-on') && document.querySelectorAll('#dock .is-on').length === 1`), await t.dock());
    await t.settle();
    await t.fitsOk(`800 寬 ${file}`);
  }
  // 管理端與創作者後台也載入 glass.css：800 寬時它們自己的選單還在（管理端是上方的一排；創作者後台是它自己的那一種）
  await t.run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  await t.goto('/admin.html');
  // 管理端在 900 以下改成「上方一列＋底部五格」（業主版-FR-023 第 7 節）：這裡只確認它自己的選單看得到，沒有被觀眾端的樣式藏起來
  ok('800 寬的管理端：它自己的選單看得到（側欄或它的底部選單）', await t.until(`[...document.querySelectorAll('#side, #dock')].some((s) => s.getClientRects().length > 0 && s.querySelector('a, button'))`), await t.run(`return [...document.querySelectorAll('#side, #dock')].map((s) => s.id + ':' + getComputedStyle(s).display);`));
  await t.login(DEMO.creator.email);
  await t.goto('/studio.html');
  ok('800 寬的創作者後台：它自己的選單看得到（側欄或它的底部選單）', await t.until(`[...document.querySelectorAll('#side, #sdock')].some((s) => s.getClientRects().length > 0 && s.querySelector('a, button'))`), await t.run(`return [...document.querySelectorAll('#side, #sdock')].map((s) => s.id + ':' + getComputedStyle(s).display);`));
  await t.logout();
  ok('整個過程頁面沒有程式錯誤（800 寬）', t.b.errors.length === 0, t.b.errors.map((e) => String(e).split('\n')[0]));
  t.b.close();

  /* ============ 電腦 1440×900（小明）============ */
  console.log('\n電腦 1440：側欄');
  const c = await browser(1440, 900);
  ok('小明登入', (await c.login(DEMO.viewer.email)) === 200);
  await c.goto('/');
  await c.until(`document.querySelector('#side [data-mine]')`);
  // 每一項的字（頭像字與右邊的數字不算）
  const side = await c.run(`return [...document.querySelectorAll('#side .brand, #side .nav .nav__item, #side .nav .nav__label, #side .side__foot > .nav__item')].map((x) => { const y = x.cloneNode(true); y.querySelectorAll('.avatar, .menu__num').forEach((n) => n.remove()); return y.textContent.replace(/\\s+/g, ' ').trim(); });`);
  ok('側欄由上到下：站名、搜尋、首頁、創作者、直播、「我的」一組（我的、卡拉）、分類一組、帳號', side.join() === ['OO影視站', '搜尋', '首頁', '創作者', '直播', '我的', '我的', DEMO.creator.name, '分類', '動畫', '短片', '電影', '其他', DEMO.viewer.nick].join(), side);
  ok('沒有「影片」「直式短片」這兩項；「直播」有圖示', await c.run(`return !document.querySelector('#side [data-nav="videos"], #side [data-nav="shorts"], #side [data-nav="top"]') && !!document.querySelector('#side [data-nav="live"] svg');`));
  ok('「搜尋」連到 search.html；「我的」連到 wallet.html，右邊寫還沒完成的訂單張數', (await c.run(`return [document.querySelector('#side [data-nav="search"]').getAttribute('href'), document.querySelector('#side [data-nav="me"]').getAttribute('href'), document.querySelector('#side [data-nav="me"] .menu__num')?.textContent].join();`)) === 'search.html,wallet.html,3', await c.text('#side [data-nav="me"]'));
  ok('「我的」底下的卡拉連到她的創作者頁', (await c.run(`return document.querySelector('#side [data-mine]').getAttribute('href');`)) === 'creator.html?id=' + demo.creatorId);
  ok('在首頁亮「首頁」；底部選單沒有顯示', (await c.sideOn()).join() === '首頁' && !(await c.dock()).shown, await c.sideOn());
  await c.run(`scrollTo({ top: 1600, behavior: 'instant' }); return true;`);
  await c.b.sleep(500);
  ok('往下捲到「影片」區：亮的還是「首頁」（不再跟著捲動位置換）', (await c.sideOn()).join() === '首頁', await c.sideOn());
  await c.run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
  await c.shot('電腦-首頁');
  await c.press('#side [data-series]');
  ok('點分類「動畫」：亮的換成「動畫」', await c.until(`document.querySelector('#side .nav__item.is-on')?.textContent.trim() === '動畫' && document.querySelectorAll('#side .nav__item.is-on').length === 1`), await c.sideOn());
  await c.settle();
  await c.press('#side [data-nav="home"]');
  ok('再點「首頁」：離開分類、回到最上面，亮的回到「首頁」', await c.until(`document.querySelector('#side .nav__item.is-on')?.dataset.nav === 'home' && scrollY < 4`), [await c.sideOn(), await c.run('return scrollY;')]);
  await c.settle();
  await c.press('#account');
  ok('帳號選單：我的、成為創作者、更改密碼、登出', await c.until(`document.querySelector('#account-menu.is-open')`) && (await c.texts('#account-menu .nav__item')).join() === '我的3,成為創作者,更改密碼,登出', await c.texts('#account-menu .nav__item'));
  await c.shot('電腦-帳號選單');
  await c.press('#account-menu [data-menu="me"]');
  ok('按選單的「我的」：到 wallet.html，側欄亮「我的」', await c.until(`location.pathname.endsWith('/wallet.html') && document.querySelector('#side [data-nav="me"].is-on') && document.querySelectorAll('#side .nav__item.is-on').length === 1`), await c.sideOn());
  await c.until(`document.querySelector('#holds .hold:not(.is-skel)')`);
  await c.settle();
  await c.fitsOk('電腦 我的');
  await c.shot('電腦-我的-小明');
  await c.press('#side [data-nav="search"]');
  ok('按側欄的「搜尋」：到搜尋頁，亮「搜尋」，游標在搜尋框裡', await c.until(`location.pathname.endsWith('/search.html') && document.querySelector('#side [data-nav="search"].is-on') && document.activeElement?.id === 'q'`), await c.sideOn());
  await c.settle();
  await c.shot('電腦-搜尋-空的');
  await c.run(`document.activeElement.blur(); return true;`);
  await c.b.key('/');
  ok('按「/」：游標回到搜尋框', await c.until(`document.activeElement?.id === 'q'`));
  await c.type('#q', '漁港');
  ok('電腦：打「漁港」找到影片', await c.until(`document.querySelectorAll('#hit-grid .card').length >= 1`));
  await c.fitsOk('電腦 搜尋');
  await c.shot('電腦-搜尋-有結果');
  await c.goto('/creators.html');
  ok('創作者清單：側欄亮「創作者」', await c.until(`document.querySelector('#side [data-nav="creators"].is-on') && document.querySelectorAll('#side .nav__item.is-on').length === 1`), await c.sideOn());
  await c.shot('電腦-創作者清單');
  await c.goto('/live.html');
  ok('直播清單：側欄亮「直播」（只有這一項亮）', await c.until(`document.querySelector('#side [data-nav="live"].is-on') && document.querySelectorAll('#side .nav__item.is-on').length === 1`), await c.sideOn());
  await c.goto('/watch.html?v=' + A02);
  ok('電腦的播放頁：沒有顯示返回鍵（手機版面才有）', await c.until(`document.querySelector('#back')`) && await c.run(`return getComputedStyle(document.querySelector('#back')).display === 'none';`));
  ok('整個過程頁面沒有程式錯誤（電腦）', c.b.errors.length === 0, c.b.errors.map((e) => String(e).split('\n')[0]));

  // 訪客：電腦的登入視窗
  console.log('\n電腦 1440：訪客的登入視窗');
  await c.logout();
  await c.run(`localStorage.removeItem('oo.known'); return true;`);
  await c.goto('/');
  ok('訪客的側欄：沒有「我的」那一組，最下面是「登入或註冊」', !(await c.run(`return !!document.querySelector('#side [data-nav="me"]');`)) && (await c.text('#side .side__foot .nav__item')) === '登入或註冊', await c.text('#side .side__foot'));
  await c.press('#side .side__foot [data-auth]');
  await c.until(`document.querySelector('#auth-modal')`);
  await c.settle();
  await c.press('#auth-modal .seg__item[data-value="register"]');
  ok('註冊那一頁預設的說明照實寫（不是「註冊之後就能觀看全部影片」）', await c.until(`document.querySelector('#auth-modal').dataset.mode === 'register'`) && (await c.text('#auth-modal .sheet__lead')) === '註冊之後就能看會員影片；方案專屬與單片解鎖的影片要另外買。', await c.text('#auth-modal .sheet__lead'));
  await c.b.key('Escape');
  await c.until(`!document.querySelector('#auth-modal')`);
  ok('整個過程頁面沒有程式錯誤（訪客）', c.b.errors.length === 0, c.b.errors.map((e) => String(e).split('\n')[0]));
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  for (const b of browsers) { try { b.close(); } catch { /* 已經關了 */ } }
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n觀眾端導覽骨架：${fail} 項沒過（共 ${pass + fail} 項）` : `\n觀眾端導覽骨架：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
