// 播放頁、直播頁、創作者頁（觀眾看到的那一面）、付款視窗的畫面檢查（業主版-FR-023 操作與版面改善）
// 用真的瀏覽器、真的滑鼠走一遍：電腦 1440×900、把視窗拉窄的 1024×800、手機 390×844。
// 用法：node tests/watch-ui.mjs            （加 --shots 資料夾 會把畫面存到那個資料夾；不會動到 Docs/preview/）
// 做法和 tests/club-mobile.mjs、tests/social-ui.mjs 一樣：自己跟作業系統要一個沒人用的連接埠，開一台開發伺服器
// （暫時的資料庫與模擬的 R2、要設管理員密碼；STREAM_FAKE=1：綁好的直播都當成正在播），用 tools/club-seed.mjs 放示範資料
// （卡拉有自訂的版面，阿哲是原本固定的排法；小明買了卡拉的銅牌）。不連網路、不碰 Cloudflare、不出聲。跑完把暫時的資料夾收掉。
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
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-watch-ui-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1', STREAM_FAKE: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

let b = null;
const errors = [];
try {
  const demo = await seed({ site: BASE, password: PASSWORD, page: true });
  const boss = person(BASE), maker = person(BASE), fan = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  await maker('POST', '/api/auth/login', { email: DEMO.creator.email, password: DEMO.password });
  await fan('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password });
  // 卡拉發一則貼文（快速跳轉才有「貼文」那一顆）；小明在公開的那支影片留一則言（手機收著的那一列才有第一行字）
  if (!(await maker('POST', '/api/creator/posts', { body: '新的一集剪好了，這週五晚上見！' })).data.post) throw new Error('發不了貼文');
  const V = demo.videos, VA = 'video:' + V.a01;
  let r = await fan('POST', '/api/social/comments', { on: VA, body: '這個漁港好美\n下次也想去' });
  if (r.status !== 200) throw new Error('留不了言：' + r.text);
  // 直播綁給卡拉（STREAM_FAKE：綁好的都當成正在播）
  const makerId = (await boss('GET', '/api/admin/state')).data.members.find((m) => m.email === DEMO.creator.email).id;
  r = await boss('PUT', `/api/admin/members/${makerId}/live`, { inputId: '3'.repeat(32), title: '卡拉的直播' });
  if (r.status !== 200) throw new Error('綁不了直播：' + r.text);
  const liveId = r.data.members.find((m) => m.id === makerId).live.id;
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });

  // 一個瀏覽器的小工具（每換一種視窗大小就開一個新的）
  const kit = (br) => {
    const run = (js) => br.run(js);
    const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await br.sleep(1300); };
    const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await br.sleep(150); } return false; };
    const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
    // 用真的滑鼠點（手指點下去和滑鼠點一下，對網頁來說是同一件事）；tap：不先捲動，點它現在的位置（浮著的東西用）
    const press = async (sel) => { const c = await center(sel); if (!c) return false; await br.click(c[0], c[1]); return true; };
    const tap = async (sel) => { const c = await run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`); if (!c) return false; await br.click(c[0], c[1]); return true; };
    const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null;`);
    const box = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };`);
    const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
    const logout = () => run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
    const toastIs = (part) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(part)})`, 4000);
    // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
    const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
    const fitsOk = async (label) => { const f = await fits(); ok(`${label}：整頁沒有超出畫面`, f.page <= f.screen && !f.out.length, f); };
    const shot = async (name) => { if (!shotsDir) return; await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await br.sleep(350); await br.shot(join(shotsDir, name + '.png')); };
    const top = () => run(`scrollTo({ top: 0, behavior: 'instant' }); return true;`);
    return { run, goto, until, center, press, tap, text, box, login, logout, toastIs, fitsOk, shot, top, sleep: br.sleep, key: (k) => br.key(k) };
  };
  const SUB_UNTIL = /^銅牌 · 到 \d{4}\.\d\d\.\d\d$/;
  const acts = `[...document.querySelectorAll('#cbar-acts > *')].map((x) => x.textContent.trim())`;

  /* ==========================================================
     電腦 1440×900
     ========================================================== */
  b = await open({ url: BASE + '/', width: 1440, height: 900, dpr: 1, wait: 1500 });
  let k = kit(b);

  console.log('\n播放頁：訪客（電腦）');
  await k.goto('/watch.html?v=' + V.a01);
  ok('創作者列：頭像是圖、名稱連到創作者頁，整塊至少 44 高；片名上面不再有那一行創作者小字', await k.until(`document.querySelector('#cbar-who')`) && JSON.stringify(await k.run(`const a = document.querySelector('#cbar-who'); return [a.getAttribute('href'), a.querySelector('.cbar__name').textContent, !!a.querySelector('.cbar__face img'), a.getBoundingClientRect().height >= 44, !!document.querySelector('.about__by')];`)) === JSON.stringify([`creator.html?id=${demo.creatorId}`, DEMO.creator.name, true, true, false]), await k.text('#cbar'));
  ok('右邊兩顆：「追蹤」與「訂閱」（訂閱連到創作者頁的方案）', await k.until(`${acts}.join() === '追蹤,訂閱'`) && (await k.run(`return document.querySelector('#cbar-sub').getAttribute('href');`)) === `creator.html?id=${demo.creatorId}#plans`, await k.run(`return ${acts};`));
  const order = await k.run(`const y = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top); return [y('.about__title'), y('#facts'), y('#cbar'), y('#acts')];`);
  ok('由上到下：片名 → 一行資料 → 創作者列 → 動作列', order.every((y, i) => i === 0 || y > order[i - 1]), order);
  ok('動作列：播放、已看過、打賞、分享', (await k.run(`return [...document.querySelectorAll('#acts > button')].map((x) => x.id).join();`)) === 'main-play,seen,act-tip,act-share');
  const two = await k.run(`const s = document.querySelector('#stage').getBoundingClientRect(), a = document.querySelector('#wside').getBoundingClientRect(), c = [...document.querySelectorAll('#recs .card')].map((x) => x.getBoundingClientRect());
    return { on: document.documentElement.classList.contains('w-two'), left: Math.round(a.left - s.right), top: Math.round(a.top - s.top), w: Math.round(a.width), cards: c.length, stacked: c.every((r, i) => i === 0 || r.top >= c[i - 1].bottom), rowW: Math.round(c[0].width), thumb: Math.round(document.querySelector('#recs .card .thumb').getBoundingClientRect().width) };`);
  ok('1440 寬是兩欄：推薦影片在播放器右邊那一欄（360 寬），一張一列、小圖在左', two.on && two.left >= 24 && two.left <= 40 && Math.abs(two.top) <= 30 && two.w === 360 && two.cards >= 3 && two.stacked && two.rowW === 360 && two.thumb === 148, two);
  await k.shot('電腦-播放頁-訪客');
  await k.press('#file-toggle');
  ok('「更多資訊」預設收著，按了展開（高度是變過去的），裡面是檔案資訊', await k.until(`document.querySelector('#file-toggle').getAttribute('aria-expanded') === 'true' && document.querySelector('#file-body').getBoundingClientRect().height > 30`) && (await k.text('#file-list')).includes('MP4'), [await k.box('#file-body'), await k.text('#file-list')]);
  await k.press('#file-toggle');
  ok('再按一次收起來', await k.until(`document.querySelector('#file-toggle').getAttribute('aria-expanded') === 'false' && document.querySelector('#file-body').getBoundingClientRect().height < 2`), await k.box('#file-body'));
  await k.press('#act-share');
  ok('分享：複製這一頁的網址，提示「已複製連結」', await k.toastIs('已複製連結'), await k.text('.toast'));
  await k.sleep(400);
  await k.press('#cbar-follow');
  ok('訪客按「追蹤」：打開登入或註冊的視窗', await k.until(`document.querySelector('#auth-modal')`));
  await k.sleep(500); await k.key('Escape'); await k.until(`!document.querySelector('#auth-modal')`); await k.sleep(500);

  console.log('\n播放頁：訪客進上鎖的影片（電腦）');
  await k.goto('/watch.html?v=' + V.a04);
  await k.sleep(900);
  ok('銀牌的影片：沒有自動跳出視窗；播放區寫原因，按鈕是「登入或註冊後選擇方案」', !(await k.run(`return !!document.querySelector('#auth-modal');`)) && (await k.text('.stage__msg strong')) === '銀牌以上的方案專屬' && (await k.text('#gate')) === '登入或註冊後選擇方案', [await k.text('.stage__msg'), await k.run(`return !!document.querySelector('#auth-modal');`)]);
  await k.shot('電腦-播放頁-訪客上鎖');
  await k.press('#gate');
  ok('按了那顆按鈕才出現視窗', await k.until(`document.querySelector('#auth-modal')`));
  await k.sleep(500); await k.key('Escape'); await k.until(`!document.querySelector('#auth-modal')`);
  await k.goto('/watch.html?v=' + V.a02);
  await k.sleep(700);
  ok('登入就能看的影片：一樣不自動跳，按鈕是「登入或註冊後觀看」', !(await k.run(`return !!document.querySelector('#auth-modal');`)) && (await k.text('#gate')) === '登入或註冊後觀看', await k.text('.stage__msg'));

  console.log('\n直播頁：訪客（電腦）');
  await k.goto('/live.html?id=' + liveId);
  await k.sleep(900);
  ok('沒有自動跳出視窗；播放區的按鈕是「登入或註冊後觀看」', !(await k.run(`return !!document.querySelector('#auth-modal');`)) && (await k.text('#gate')) === '登入或註冊後觀看', await k.text('.stage__msg'));
  ok('「主播」那一塊是創作者列：名稱連到創作者頁，有「追蹤」與「訂閱」', await k.until(`${acts}.join() === '追蹤,訂閱'`) && (await k.run(`return document.querySelector('#info-host #cbar-who').getAttribute('href');`)) === `creator.html?id=${demo.creatorId}`, await k.text('#info-host'));
  await k.shot('電腦-直播頁-訪客');

  console.log('\n創作者頁：訪客（電腦，卡拉的自訂版面）');
  await k.goto('/creator.html?id=' + demo.creatorId);
  const headBtns = `[...document.querySelectorAll('.creator__acts > *')].map((x) => x.textContent.trim())`;
  ok('頁首按鈕的順序：訂閱、追蹤、打賞；「訂閱」是白色主按鈕', await k.until(`document.querySelectorAll('.plan:not(.is-skel)').length === 3 && ${headBtns}.join() === '訂閱,追蹤,打賞'`) && await k.run(`return document.querySelector('#sub').classList.contains('btn--primary') && !document.querySelector('#follow').classList.contains('btn--primary');`), await k.run(`return ${headBtns};`));
  ok('快速跳轉：貼文、方案、影片', (await k.run(`return [...document.querySelectorAll('#cjump [data-jump]')].map((x) => x.textContent).join();`)) === '貼文,方案,影片', await k.text('#cjump'));
  await k.top(); await k.sleep(300);
  await k.shot('電腦-創作者頁-卡拉-訪客');
  await k.tap('#cjump [data-jump="plans"]');
  await k.sleep(1200);
  const jumped = await k.run(`const n = document.querySelector('#cjump').getBoundingClientRect(), p = document.querySelector('#plans').getBoundingClientRect(); return { y: Math.round(scrollY), navTop: Math.round(n.top), gap: Math.round(p.top - n.bottom), on: document.querySelector('#cjump .is-on')?.textContent };`);
  ok('點「方案」：平滑捲到方案（標題在快速跳轉列下面），快速跳轉列固定在上方，「方案」那一顆亮', jumped.y > 200 && jumped.navTop === 12 && jumped.gap >= 0 && jumped.gap < 60 && jumped.on === '方案', jumped);
  await k.tap('#cjump [data-jump="works"]');
  await k.sleep(1200);
  ok('點「影片」：換成「影片」那一顆亮', (await k.text('#cjump .is-on')) === '影片', await k.text('#cjump .is-on'));
  await k.top(); await k.sleep(400);
  await k.press('#sub');
  await k.sleep(1100);
  ok('按頁首的「訂閱」：捲到方案', await k.run(`const p = document.querySelector('#plans').getBoundingClientRect(); return p.top >= 0 && p.top < 200;`), await k.box('#plans'));

  console.log('\n創作者頁：訪客（電腦，阿哲原本固定的排法）');
  await k.goto('/creator.html?id=' + demo.creator2Id);
  ok('頁首一樣是訂閱、追蹤、打賞；只有「方案」一段（沒有貼文、沒有影片），不出現快速跳轉', await k.until(`document.querySelectorAll('.plan:not(.is-skel)').length === 1 && ${headBtns}.join() === '訂閱,追蹤,打賞'`) && !(await k.run(`return !!document.querySelector('#cjump');`)) && await k.run(`return !!document.querySelector('section.creator') && !document.querySelector('.cpage');`), await k.run(`return ${headBtns};`));
  await k.shot('電腦-創作者頁-阿哲-訪客');

  console.log('\n播放頁：會員（小明，有卡拉的銅牌）');
  ok('小明登入', (await k.login(DEMO.viewer.email)) === 200);
  await k.goto('/watch.html?v=' + V.a03);
  ok('銅牌看得到的影片：訂閱那一顆寫「銅牌 · 到 日期」', await k.until(`document.querySelector('#cbar-sub')`) && SUB_UNTIL.test(await k.text('#cbar-sub')) && (await k.text('#cbar-follow')) === '追蹤', await k.run(`return ${acts};`));
  await k.sleep(500);
  await k.press('#cbar-follow');
  ok('按「追蹤」：變成「追蹤中」，提示「已追蹤」', await k.until(`document.querySelector('#cbar-follow')?.textContent.trim() === '追蹤中' && document.querySelector('#cbar-follow').getAttribute('aria-pressed') === 'true'`) && await k.toastIs('已追蹤'), await k.run(`return ${acts};`));
  await k.run(`location.reload(); return true;`).catch(() => {});
  await k.sleep(1300);
  ok('重新整理之後還是「追蹤中」', await k.until(`document.querySelector('#cbar-follow')?.textContent.trim() === '追蹤中'`), await k.run(`return ${acts};`));
  await k.shot('電腦-播放頁-小明');
  await k.press('#cbar-follow');
  ok('再按一次：取消追蹤，變回「追蹤」', await k.until(`document.querySelector('#cbar-follow')?.textContent.trim() === '追蹤'`) && (await fan('GET', '/api/creators/' + demo.creatorId)).data.me.following === false, await k.run(`return ${acts};`));
  await k.sleep(700);
  await k.press('#act-tip');
  ok('打賞：打開付款視窗（給卡拉）', await k.until(`document.querySelector('#pay-modal #pay-title')?.textContent === '打賞'`) && (await k.text('#pay-modal .sheet__lead')).includes(DEMO.creator.name), await k.text('#pay-modal .sheet__lead'));
  await k.sleep(500); await k.key('Escape'); await k.until(`!document.querySelector('#pay-modal')`);
  await k.goto('/watch.html?v=' + V.a06);
  ok('黃金的影片（小明只有銅牌）：訂閱那一顆寫「升級到黃金」，播放區照舊有「看方案」', await k.until(`document.querySelector('#cbar-sub')?.textContent.trim() === '升級到黃金'`) && (await k.text('#plan-lock strong')) === '黃金以上的方案專屬', await k.run(`return ${acts};`));
  await k.top(); await k.shot('電腦-播放頁-小明上鎖');

  console.log('\n創作者頁：會員（小明）');
  await k.goto('/creator.html?id=' + demo.creatorId);
  ok('已經有方案：頁首寫「銅牌 · 到 日期」（不是白色主按鈕），後面是追蹤、打賞', await k.until(`document.querySelector('.plan.is-mine') && document.querySelector('#sub')`) && SUB_UNTIL.test(await k.text('#sub')) && !(await k.run(`return document.querySelector('#sub').classList.contains('btn--primary');`)) && (await k.run(`return ${headBtns}.slice(1).join();`)) === '追蹤,打賞', await k.run(`return ${headBtns};`));
  await k.top(); await k.shot('電腦-創作者頁-卡拉-小明');

  console.log('\n付款視窗：換付款方式、在「請付款」這一步關掉');
  await k.sleep(400);
  await k.press(`[data-plan="${demo.plans.silver}"] [data-buy]`);
  ok('按「升級到銀牌」：付款視窗打開', await k.until(`document.querySelector('#pay-modal #pay-title')?.textContent === '銀牌'`));
  await k.sleep(600);
  const termWas = await k.run(`const t = document.querySelectorAll('#pay-modal .seg__item')[1]; if (t) t.click(); await new Promise((x) => setTimeout(x, 600)); return document.querySelector('#pay-modal .seg__item.is-on')?.dataset.value || null;`);
  await k.press('#pay-go');
  ok('前往付款：「請付款」這一步有「換付款方式」，在「取消這張訂單」上面', await k.until(`document.querySelector('#pay-claim') && document.querySelector('#pay-swap')`) && (await k.text('#pay-swap')) === '換付款方式' && await k.run(`return document.querySelector('#pay-swap').getBoundingClientRect().bottom <= document.querySelector('#pay-cancel').getBoundingClientRect().top + 1;`), await k.text('#pay-modal'));
  const no1 = await k.text('#pay-modal .pay__no b');
  await k.run(`document.querySelector('#pay-modal .sheet').scrollTop = 0; return true;`);
  await k.shot('電腦-付款視窗-請付款');
  await k.sleep(400);
  await k.press('#pay-swap');
  ok('按一次：按鈕寫「再按一次：這張訂單會取消，回到上一步重選」，訂單還在', await k.until(`document.querySelector('#pay-swap')?.textContent === '再按一次：這張訂單會取消，回到上一步重選'`) && (await fan('GET', '/api/fan/orders/' + no1)).data.order.status === 'open', await k.text('#pay-swap'));
  await k.press('#pay-swap');
  ok('再按一次：回到第一步（選買法與付款方式），原本選的買法還留著', await k.until(`document.querySelector('#pay-go') && !document.querySelector('#pay-claim')`) && (await k.text('#pay-title')) === '銀牌' && (await k.run(`return document.querySelector('#pay-modal .seg__item.is-on')?.dataset.value || null;`)) === termWas, [await k.text('#pay-title'), termWas]);
  ok('原本那張訂單變成已取消', (await fan('GET', '/api/fan/orders/' + no1)).data.order.status === 'cancelled', (await fan('GET', '/api/fan/orders/' + no1)).data);
  await k.sleep(600);
  await k.press('#pay-go');
  await k.until(`document.querySelector('#pay-claim')`);
  const no2 = await k.text('#pay-modal .pay__no b');
  ok('重新前往付款：開的是另一張新的訂單', !!no2 && no2 !== no1, [no1, no2]);
  await k.sleep(600);
  await k.tap('#pay-modal .sheet__x');
  ok('在「請付款」這一步直接關掉：提示去「我的」接著付', await k.until(`!document.querySelector('#pay-modal')`) && await k.toastIs('這張訂單還沒付完：到『我的』的『要付款的訂單』可以接著付。'), await k.text('.toast'));
  await fan('POST', `/api/fan/orders/${no2}/cancel`, {});

  console.log('\n本人（卡拉）');
  await k.logout();
  ok('卡拉登入', (await k.login(DEMO.creator.email)) === 200);
  await k.goto('/watch.html?v=' + V.a01);
  await k.until(`document.querySelector('#cbar-who')`);
  await k.sleep(1200);
  ok('自己的影片：創作者列沒有「追蹤」「訂閱」，動作列沒有「打賞」（分享還在）', (await k.run(`return ${acts}.length;`)) === 0 && !(await k.run(`return !!document.querySelector('#act-tip');`)) && !!(await k.run(`return !!document.querySelector('#act-share');`)), [await k.run(`return ${acts};`), await k.text('#acts')]);
  await k.shot('電腦-播放頁-本人');
  await k.goto('/creator.html?id=' + demo.creatorId);
  ok('自己的創作者頁：「編輯頁面」連到 studio.html#/page；發文的按鈕叫「發文」', await k.until(`document.querySelector('.creator__mine') && document.querySelector('#post-go')`) && JSON.stringify(await k.run(`const a = document.querySelector('#edit-page'); return [a.textContent, a.getAttribute('href'), document.querySelector('#post-go').textContent, !!document.querySelector('#sub, #follow, #tip')];`)) === JSON.stringify(['編輯頁面', 'studio.html#/page', '發文', false]), await k.text('.creator__acts'));
  await k.top(); await k.shot('電腦-創作者頁-卡拉-本人');
  await k.goto('/studio.html#/page');
  const inCanvas = async (js) => k.run(`const w = document.querySelector('#pg-frame')?.contentWindow; if (!w) return null; try { return w.eval(${JSON.stringify(`(() => { ${js} })()`)}); } catch (e) { return 'err:' + e.message; }`);
  const cvReady = await k.until(`(() => { const w = document.querySelector('#pg-frame')?.contentWindow; try { return w.document.querySelectorAll('.cblk').length > 0; } catch (e) { return false; } })()`, 15000);
  const cv = await inCanvas(`return { jump: !!document.querySelector('#cjump, .cjump'), bar: !!document.querySelector('#subbar, .subbar'), blocks: document.querySelectorAll('.cblk').length, head: !!document.querySelector('.creator__head'), name: document.querySelector('.creator__name')?.textContent, follow: document.querySelector('#follow')?.textContent };`);
  ok('頁面編輯器的畫布（就是這一頁）：裡面沒有快速跳轉列與訂閱列；頁首與原本的區塊都還在', cvReady && cv && cv.jump === false && cv.bar === false && cv.blocks >= 4 && cv.head && cv.name === DEMO.creator.name && cv.follow === '追蹤', cv);
  errors.push(...b.errors);
  b.close(); b = null;

  /* ==========================================================
     把視窗拉窄 1024×800：一欄
     ========================================================== */
  console.log('\n播放頁：1024 寬');
  b = await open({ url: BASE + '/watch.html?v=' + V.a01, width: 1024, height: 800, dpr: 1, wait: 1600 });
  k = kit(b);
  const one = await k.run(`const s = document.querySelector('#stage').getBoundingClientRect(), r = document.querySelector('#recs').getBoundingClientRect(), c = [...document.querySelectorAll('#recs .card')].filter((x) => x.getClientRects().length).map((x) => Math.round(x.getBoundingClientRect().top)); return { on: document.documentElement.classList.contains('w-two'), below: r.top > s.bottom, sameRow: c.length >= 2 && c[0] === c[1] };`);
  ok('1024 寬是一欄：推薦影片在最下面，一排好幾張', !one.on && one.below && one.sameRow, one);
  await k.fitsOk('播放頁 1024');
  errors.push(...b.errors);
  b.close(); b = null;

  /* ==========================================================
     手機 390×844
     ========================================================== */
  b = await open({ url: BASE + '/', width: 390, height: 844, dpr: shotsDir ? 2 : 1, wait: 1500 });
  k = kit(b);
  const dockTop = () => k.run(`const d = document.querySelector('#dock'); return d && d.getClientRects().length ? Math.round(d.getBoundingClientRect().top) : innerHeight;`);

  console.log('\n手機：播放頁（訪客）');
  await k.goto('/watch.html?v=' + V.a04);
  await k.sleep(700);
  ok('訪客進上鎖的影片：沒有自動跳出視窗', !(await k.run(`return !!document.querySelector('#auth-modal');`)) && (await k.text('#gate')) === '登入或註冊後選擇方案');
  await k.fitsOk('播放頁（訪客、上鎖）');
  await k.shot('手機-播放頁-訪客上鎖');
  await k.goto('/watch.html?v=' + V.a01);
  await k.until(`document.querySelector('#cbar-follow')`);
  await k.fitsOk('播放頁（訪客）');
  await k.top(); await k.shot('手機-播放頁-訪客');

  console.log('\n手機：創作者頁（訪客）');
  await k.goto('/creator.html?id=' + demo.creatorId);
  ok('訂閱列升起來：「訂閱 · US$3.00 起　選方案」，在底部選單上面、沒有蓋到它', await k.until(`document.querySelector('#subbar.is-on')`) && (await k.text('#subbar')).replace(/\s+/g, '') === '訂閱·US$3.00起選方案' && (await k.box('#subbar')).b <= (await dockTop()) && (await k.box('#subbar')).h >= 44, [await k.text('#subbar'), await k.box('#subbar'), await dockTop()]);
  ok('頁首三顆按鈕都在畫面裡；快速跳轉列在（置中，每一顆 44 高）', await k.run(`return [...document.querySelectorAll('.creator__acts > *, #cjump [data-jump]')].every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.height >= 44; });`) && (await k.run(`return [...document.querySelectorAll('#cjump [data-jump]')].length;`)) === 3, await k.box('#cjump'));
  await k.fitsOk('創作者頁（訪客）');
  await k.top(); await k.sleep(500); await k.shot('手機-創作者頁-卡拉-訪客');
  await k.sleep(500);
  await k.tap('#subbar');
  await k.sleep(1300);
  const plans = await k.run(`const p = [...document.querySelectorAll('#plans .plan')].map((x) => x.getBoundingClientRect()), s = document.querySelector('#plans').getBoundingClientRect(); return { secTop: Math.round(s.top), n: p.length, row: p.every((r) => Math.abs(r.top - p[0].top) < 2), next: Math.round(p[1].left - p[0].right), w: Math.round(p[0].width), scroller: getComputedStyle(document.querySelector('#plans .plans')).overflowX };`);
  ok('按訂閱列：捲到方案；方案卡是可以左右滑的一排（一張約八成寬）', plans.secTop >= 0 && plans.secTop < 300 && plans.n === 3 && plans.row && plans.next === 12 && plans.w >= 290 && plans.w <= 320 && plans.scroller === 'auto', plans);
  ok('方案那一段在畫面裡：訂閱列收起來', await k.until(`!document.querySelector('#subbar').classList.contains('is-on')`), await k.run(`return document.querySelector('#subbar').className;`));
  await k.shot('手機-創作者頁-方案');
  await k.fitsOk('創作者頁（捲到方案）');
  ok('可以按的範圍至少 44 高：頁首的連結、貼文下面的心情與留言按鈕', await k.run(`const tall = (el, pseudo) => { const r = el.getBoundingClientRect(); if (!pseudo) return r.height >= 44; const a = getComputedStyle(el, '::after'); return r.height - parseFloat(a.top) - parseFloat(a.bottom) >= 44; };
    return [...document.querySelectorAll('.cpage__links a')].every((a) => tall(a)) && [...document.querySelectorAll('.post > .sx-bar :is(.sx-chip, .sx-add, .sx-act)')].length > 0 && [...document.querySelectorAll('.post > .sx-bar :is(.sx-chip, .sx-add, .sx-act)')].every((x) => tall(x, true));`));

  console.log('\n手機：直播頁（訪客）');
  await k.goto('/live.html?id=' + liveId);
  await k.sleep(900);
  ok('沒有自動跳出視窗', !(await k.run(`return !!document.querySelector('#auth-modal');`)) && (await k.text('#gate')) === '登入或註冊後觀看');

  console.log('\n手機：小明');
  ok('小明登入', (await k.login(DEMO.viewer.email)) === 200);
  await k.goto('/creator.html?id=' + demo.creatorId);
  await k.until(`document.querySelector('.plan.is-mine')`);
  await k.sleep(900);
  ok('已經有方案的小明：訂閱列不出現', !(await k.run(`return !!document.querySelector('#subbar.is-on');`)), await k.run(`return document.querySelector('#subbar')?.className ?? null;`));
  await k.fitsOk('創作者頁（小明）');
  await k.top(); await k.shot('手機-創作者頁-卡拉-小明');

  await k.goto('/watch.html?v=' + V.a01);
  ok('留言先收著：一列「留言 1」加最上面那一則的第一行，整串看不到', await k.until(`document.querySelector('#talk-n')?.textContent === '1'`) && JSON.stringify(await k.run(`const t = document.querySelector('#talk-toggle'), f = document.querySelector('#talk-body'); return [t.getAttribute('aria-expanded'), document.querySelector('#talk-peek').textContent, Math.round(f.getBoundingClientRect().height), getComputedStyle(f).visibility, t.getBoundingClientRect().height >= 44];`)) === JSON.stringify(['false', '這個漁港好美', 0, 'hidden', true]), await k.text('#comments'));
  await k.fitsOk('播放頁（小明）');
  ok('動作列排不下的時候可以左右滑，沒有超出畫面', await k.run(`const a = document.querySelector('#acts'), r = a.getBoundingClientRect(); return getComputedStyle(a).overflowX === 'auto' && r.left >= 0 && r.right <= innerWidth && a.scrollWidth >= a.clientWidth;`), await k.box('#acts'));
  await k.top(); await k.shot('手機-播放頁-小明');
  await k.press('#talk-toggle');
  ok('點那一列：在原地展開整串（看得到那一則留言與輸入框）', await k.until(`document.querySelector('#talk-toggle').getAttribute('aria-expanded') === 'true' && document.querySelector('#talk-body').getBoundingClientRect().height > 120 && getComputedStyle(document.querySelector('#talk-body')).visibility === 'visible'`) && await k.until(`document.querySelector('#talk-body .sx-c__body')?.getClientRects().length > 0 && !!document.querySelector('#talk-body .sx-form')`), await k.box('#talk-body'));
  await k.sleep(500);
  await k.shot('手機-播放頁-留言展開');
  await k.press('#talk-toggle');
  ok('再點一次收起來', await k.until(`document.querySelector('#talk-toggle').getAttribute('aria-expanded') === 'false' && document.querySelector('#talk-body').getBoundingClientRect().height < 2`), await k.box('#talk-body'));
  await k.goto('/watch.html?v=' + V.a06);
  await k.until(`document.querySelector('#cbar-sub')`);
  await k.fitsOk('播放頁（小明、上鎖）');
  await k.top(); await k.shot('手機-播放頁-小明上鎖');

  console.log('\n手機：直播頁（小明）');
  await k.goto('/live.html?id=' + liveId);
  ok('聊天室連上了', await k.until(`document.querySelector('#chat-input')`, 12000), await k.text('#chat-form'));
  await k.sleep(600);
  const lay = await k.run(`const q = (s) => document.querySelector(s).getBoundingClientRect(); const st = q('#stage'), br = q('#live-brief'), ch = q('#chat'), inp = q('#chat-input'), d = document.querySelector('#dock').getBoundingClientRect();
    return { stage: [Math.round(st.top), Math.round(st.width)], brief: [Math.round(br.top - st.bottom), document.querySelector('#live-brief').textContent.trim()], chatTop: Math.round(ch.top - br.bottom), chatBottom: Math.round(ch.bottom), input: [Math.round(inp.top), Math.round(inp.bottom)], dock: Math.round(d.top), vh: innerHeight, list: Math.round(q('#chat-list').height), scrollY: Math.round(scrollY) };`);
  ok('播放器在最上面、貼齊畫面；下面一列精簡的節目資料；再下面就是聊天室', lay.stage[0] === 0 && lay.stage[1] === 390 && lay.brief[0] === 0 && lay.brief[1].startsWith('卡拉的直播') && lay.chatTop === 0, lay);
  ok('聊天室佔滿剩下的高度：輸入列在第一個畫面裡、在底部選單上面，訊息的那一塊夠高', lay.scrollY === 0 && lay.input[0] > 0 && lay.input[1] <= lay.dock && lay.chatBottom <= lay.dock && lay.dock - lay.chatBottom <= 16 && lay.list >= 200, lay);
  ok('輸入列只留「＋」、輸入框、表情、送出；每一顆至少 44×44', (await k.run(`return [...document.querySelectorAll('#chat-form > button, #chat-form > input')].map((x) => x.id).join();`)) === 'chat-plus,chat-input,chat-emo,chat-send' && await k.run(`return ['#chat-plus', '#chat-emo', '#chat-send'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width >= 44 && r.height >= 44; });`), await k.run(`return ['#chat-plus', '#chat-emo', '#chat-send'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });`));
  await k.fitsOk('直播頁（小明）');
  await k.shot('手機-直播頁-小明');
  await k.tap('#chat-plus');
  ok('按「＋」：往上長出小選單，裡面有打賞、GIF、飄表情（每一項 44 高），整個在畫面裡', await k.until(`document.querySelector('#chat-more.is-open')`) && await k.until(`getComputedStyle(document.querySelector('#chat-more')).opacity === '1'`) && JSON.stringify(await k.run(`const m = document.querySelector('#chat-more').getBoundingClientRect(); return [[...document.querySelectorAll('#chat-more > button')].map((x) => x.id).join(), [...document.querySelectorAll('#chat-more > button')].every((x) => x.getBoundingClientRect().height >= 44), m.left >= 0 && m.right <= innerWidth && m.top >= 0 && m.bottom <= document.querySelector('#chat-form').getBoundingClientRect().top + 1, document.querySelector('#chat-plus').getAttribute('aria-expanded')];`)) === JSON.stringify(['chat-tip,chat-gif,chat-burst', true, true, 'true']), await k.box('#chat-more'));
  await k.sleep(300);
  await k.shot('手機-直播頁-加號選單');
  await k.key('Escape');
  ok('按 Esc：選單收起來', await k.until(`!document.querySelector('#chat-more').classList.contains('is-open') && document.querySelector('#chat-plus').getAttribute('aria-expanded') === 'false'`));
  await k.sleep(300);
  await k.tap('#chat-plus');
  await k.until(`document.querySelector('#chat-more.is-open')`);
  await k.tap('#chat-list');
  ok('點外面：選單收起來', await k.until(`!document.querySelector('#chat-more').classList.contains('is-open')`));
  await k.sleep(300);
  await k.tap('#chat-plus');
  await k.until(`document.querySelector('#chat-more.is-open')`);
  await k.sleep(300);
  await k.tap('#chat-burst');
  ok('選單裡的「飄表情」：選單收起來，出現那一排表情', await k.until(`document.querySelector('.sx-pop--tray')`) && !(await k.run(`return document.querySelector('#chat-more').classList.contains('is-open');`)));
  await k.sleep(500); await k.key('Escape'); await k.until(`!document.querySelector('.sx-pop')`); await k.sleep(500);
  await k.tap('#chat-plus');
  await k.until(`document.querySelector('#chat-more.is-open')`);
  await k.sleep(300);
  await k.tap('#chat-tip');
  ok('選單裡的「打賞」：打開付款視窗', await k.until(`document.querySelector('#pay-modal #pay-title')?.textContent === '打賞'`), await k.text('#pay-modal'));
  await k.sleep(500); await k.key('Escape'); await k.until(`!document.querySelector('#pay-modal')`); await k.sleep(500);
  await k.tap('#live-brief');
  ok('點那一列節目資料：展開主播與節目資料（主播是創作者列，可以追蹤）', await k.until(`document.querySelector('#live-brief').getAttribute('aria-expanded') === 'true' && document.querySelector('#live-about').getBoundingClientRect().height > 80`) && await k.until(`document.querySelector('#live-about #cbar-follow')?.getClientRects().length > 0`), await k.box('#live-about'));
  await k.sleep(500);
  await k.shot('手機-直播頁-展開資料');
  await k.fitsOk('直播頁（展開資料）');
  await k.tap('#live-brief');
  ok('再點一次收起來', await k.until(`document.querySelector('#live-about').getBoundingClientRect().height < 2`));
  await k.run(`scrollTo({ top: 160, behavior: 'instant' }); return true;`);
  await k.sleep(300);
  ok('往下捲：播放器留在最上面', (await k.box('#stage')).t === 0 && (await k.run(`return Math.round(scrollY);`)) > 0, [await k.box('#stage'), await k.run(`return Math.round(scrollY);`)]);
  errors.push(...b.errors);

  ok('整個過程頁面沒有程式錯誤', errors.length === 0, errors);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  if (b) b.close();
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n播放頁、直播頁、創作者頁、付款視窗：${fail} 項沒過（共 ${pass + fail} 項）` : `\n播放頁、直播頁、創作者頁、付款視窗：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
