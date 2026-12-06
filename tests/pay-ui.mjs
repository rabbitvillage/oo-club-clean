// 付款系統的畫面檢查（業主版-FR-017）：用真的瀏覽器走單買影片、我的購買的「繼續付款」與取消、直播中的打賞
// （方案的付款視窗、Esc、創作者頁的打賞、管理端的訂單與收款方式在 tests/club-ui.mjs）
// 用法：node tests/pay-ui.mjs            （加 --shots 會把畫面存到 Docs/preview/；加 --frames 資料夾 會把付款視窗的過場每一格存起來）
// 做法：開一台開發伺服器（自己找沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼；STREAM_FAKE=1：綁好的直播都當成正在播，不連 Cloudflare），
//       用 tools/club-seed.mjs 放示範資料，再用瀏覽器檢查。業主的動作（確認收款、設定影片）用另一個登入狀態從這裡送。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲（瀏覽器是靜音的，也不按播放）。跑完把暫時的資料夾收掉。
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
const shots = process.argv.includes('--shots');
const framesDir = process.argv.includes('--frames') ? process.argv[process.argv.indexOf('--frames') + 1] : '';
const PREVIEW = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-pay-ui-'));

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
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  const boss = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  // 影片 a05（原本是銀牌以上）改成「單買 US$1.99」：小明（銀牌之下的銅牌）要單買
  let r = await boss('PATCH', '/api/admin/club/videos/' + demo.videos.a05, { creatorId: demo.creatorId, visibility: 'paid', price: 199 });
  if (r.status !== 200) throw new Error('影片設不成單買：' + r.text);

  b = await open({ url: BASE + '/', width: 1442, height: shots ? 1400 : 900, dpr: shots ? 2 : 1, wait: 1500 });
  const run = (js) => b.run(js);
  // 換頁之後等一下：換頁的過場還在跑的時候，點擊會落在整頁上（被吃掉），和真的人一樣等畫面停下來再按
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(1200); };
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null;`);
  const record = async (name, act, ms = 900) => {
    if (framesDir) await b.castStart();
    await act();
    await b.sleep(ms);
    if (!framesDir) return;
    const frames = await b.castStop();
    mkdirSync(framesDir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(join(framesDir, `${name}-${String(i).padStart(2, '0')}-${Math.round((f.t - frames[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64')));
  };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const orderNo = () => text('#pay-modal .pay__no b');
  if (shots) mkdirSync(PREVIEW, { recursive: true });

  console.log('\n首頁與播放頁：單買的影片（小明，有銅牌）');
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/');
  ok('卡片上的鎖頭寫單買的價錢 US$1.99', await until(`document.querySelector('.card[data-watch="${demo.videos.a05}"] .thumb__lock')?.textContent === 'US$1.99'`), await text(`.card[data-watch="${demo.videos.a05}"] .thumb__lock`));
  await goto('/watch.html?v=' + demo.videos.a05);
  // 業主版-FR-026（段 3b）：「單買」改叫「單片解鎖」，主按鈕寫「解鎖 US$x」
  ok('播放區寫「這支影片要單片解鎖」與價錢，主按鈕是「解鎖 US$1.99」，沒有播放器', await until(`document.querySelector('#plan-lock strong')?.textContent === '這支影片要單片解鎖'`) && (await text('#buy-video')) === '解鎖 US$1.99' && !(await run(`return !!document.querySelector('.stage__player');`)) && (await text('#plan-lock span')).includes('US$1.99'), await text('.stage'));
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-播放頁-單買.png')); }
  ok('還沒買：影片內容 403', (await run(`return (await fetch('/media/${demo.videos.a05}', { headers: { Range: 'bytes=0-' } })).status;`)) === 403);
  await record('video-open', () => press('#buy-video'), 1000);
  // 業主版-FR-026：付款視窗的標題寫「單片解鎖「片名」」（播放頁按鈕上的字由段 3b 改）
  ok('按播放區的主按鈕：付款視窗打開，標題「單片解鎖「片名」」、US$1.99、買了永久能看', await until(`document.querySelector('#pay-modal #pay-title')?.textContent.startsWith('單片解鎖「')`) &&(await text('#pay-modal .buy__price b')) === 'US$1.99' && (await text('#pay-modal .sheet__lead')).includes('永久'), await text('#pay-modal'));
  await record('video-pay', () => press('#pay-go'), 1000);
  ok('前往付款：要付 1.99 加辨識尾數的 USDT', await until(`document.querySelector('#pay-claim')`) && /^1\.99\d\d USDT$/.test(await text('#pay-modal .pay__amount b')), await text('#pay-modal .pay__amount b'));
  const vid = await orderNo();
  await press('#pay-claim');
  ok('我已付款：等業主確認收款', await until(`document.querySelector('#pay-title')?.textContent === '等業主確認收款'`));
  r = await boss('POST', `/api/admin/club/orders/${vid}/confirm`, {});
  ok('業主確認收款', r.status === 200, r.data);
  ok('視窗自己換成「付款已確認」，寫這支影片已經解鎖', await until(`document.querySelector('#pay-title')?.textContent === '付款已確認'`, 15000) && (await text('#pay-modal .sheet__lead')).includes('永久能看'));
  ok('播放區換成播放器（不用重新整理）', await until(`document.querySelector('.stage__player video')`, 10000) && !(await run(`return !!document.querySelector('#plan-lock');`)));
  await press('#pay-modal .pay__go');
  ok('按「好」：視窗收起來', await until(`!document.querySelector('#pay-modal')`));
  ok('影片內容拿得到了（206）', (await run(`return (await fetch('/media/${demo.videos.a05}', { headers: { Range: 'bytes=0-' } })).status;`)) === 206);

  console.log('\n我的購買：還沒完成的訂單、繼續付款、取消');
  // 銀牌升級開了單、還沒付：我的購買的最上面看得到，帳號選單的「我的購買」旁邊寫 1
  r = await run(`const r = await fetch('/api/fan/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'plan', plan: ${JSON.stringify(demo.plans.silver)}, term: 'upgrade', method: 'usdt-trc20', idem: 'pay-ui-open-1' }) }); return (await r.json()).order;`);
  const open1 = r;
  await goto('/wallet.html');
  ok('「還沒完成的訂單」有這一張：銀牌（升級）、待付款', await until(`document.querySelector('[data-order="${open1.id}"]')`) && (await text(`[data-order="${open1.id}"]`)).includes('待付款'), await text('#open'));
  ok('側欄與帳號選單的「我的」旁邊寫 1', (await run(`return [document.querySelector('#side [data-nav="me"] .menu__num')?.textContent, document.querySelector('#account-menu [data-menu="me"] .menu__num')?.textContent].join();`)) === '1,1');
  ok('買過的影片：剛才單買的那一支、US$1.99、永久能看', (await text('#bought')).includes('US$1.99') && (await text('#bought')).includes('永久能看'), await text('#bought'));
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-我的購買-還沒完成.png')); }
  await record('resume', () => press(`[data-order="${open1.id}"]`), 1000);
  ok('按那一張：付款視窗從那一列展開，直接是付款這一步（同一張訂單）', await until(`document.querySelector('#pay-claim')`) && (await orderNo()) === open1.id);
  await press('#pay-cancel');
  ok('按一次「取消這張訂單」：按鈕變成「再按一次取消這張訂單」', await until(`document.querySelector('#pay-cancel')?.textContent === '再按一次取消這張訂單'`));
  await press('#pay-cancel');
  ok('再按一次：視窗收起來，提示「已取消這張訂單」，「要付款的訂單」那一段整個收掉（業主版-FR-023：沒有的時候不顯示）', await until(`!document.querySelector('#pay-modal')`) && await until(`document.querySelector('.toast')?.textContent === '已取消這張訂單'`) && await until(`!document.querySelector('#open')`), await text('#open'));
  ok('全部訂單：剛才那一張寫「已取消」', await until(`[...document.querySelectorAll('#ledger .led')].some((r) => r.dataset.led === ${JSON.stringify(open1.id)} && r.querySelector('.led__left').textContent === '已取消')`), await text('#ledger'));

  console.log('\n直播：打賞（主播是卡拉，STREAM_FAKE 把綁好的直播都當成正在播）');
  const makerId = (await boss('GET', '/api/admin/state')).data.members.find((m) => m.email === DEMO.creator.email).id;
  r = await boss('PUT', `/api/admin/members/${makerId}/live`, { inputId: '1'.repeat(32), title: '卡拉的直播' });
  if (r.status !== 200) throw new Error('綁不了直播：' + r.text);
  const liveId = r.data.members.find((m) => m.id === makerId).live.id;
  await goto('/live.html?id=' + liveId);
  // 業主版-FR-023：打賞收進輸入列的「＋」裡，先按「＋」再按打賞
  ok('直播頁：聊天室連上了，輸入列的「＋」裡有「打賞」', await until(`document.querySelector('#chat-plus') && document.querySelector('#chat-more #chat-tip')`, 12000), await text('#chat'));
  await press('#chat-plus');
  await until(`document.querySelector('#chat-more.is-open')`);
  await b.sleep(300);
  await record('tip-open', () => press('#chat-tip'), 1000);
  ok('按「打賞」：付款視窗打開，寫業主確認收款之後會出現在聊天室', await until(`document.querySelector('#pay-modal #pay-title')?.textContent === '打賞'`) && (await text('#pay-modal .sheet__lead')).includes('聊天室'), await text('#pay-modal .sheet__lead'));
  await press('#pay-modal [data-tip="1000"]');
  await b.sleep(500);
  await run(`const t = document.querySelector('#pay-message'); t.value = '主播加油！'; t.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  ok('選 US$10.00、寫一句話', (await text('#pay-modal .buy__price b')) === 'US$10.00' && (await text('#pay-count')) === '5 / 100');
  if (shots) await b.shot(join(PREVIEW, '業主版-直播-打賞.png'));
  await press('#pay-go');
  ok('前往付款：要付 10.00 加辨識尾數的 USDT', await until(`document.querySelector('#pay-claim')`) && /^10\.00\d\d USDT$/.test(await text('#pay-modal .pay__amount b')), await text('#pay-modal .pay__amount b'));
  const tipNo = await orderNo();
  await press('#pay-claim');
  await until(`document.querySelector('#pay-title')?.textContent === '等業主確認收款'`);
  r = await boss('POST', `/api/admin/club/orders/${tipNo}/confirm`, {});
  ok('業主確認收款', r.status === 200 && r.data.order.live === liveId, r.data);
  ok('聊天室多一則醒目的打賞：小明、打賞 US$10.00、主播加油！', await until(`(() => { const m = document.querySelector('#chat-list .msg--tip'); return m && m.querySelector('.msg__name').textContent.includes('小明') && m.querySelector('.msg__name small').textContent === '打賞 US$10.00' && m.querySelector('.msg__text').textContent === '主播加油！'; })()`, 12000), await text('#chat-list'));
  ok('視窗自己換成「付款已確認」', await until(`document.querySelector('#pay-title')?.textContent === '付款已確認'`, 15000));
  await press('#pay-modal .pay__go');
  await until(`!document.querySelector('#pay-modal')`);
  if (shots) { await b.sleep(400); await b.shot(join(PREVIEW, '業主版-直播-打賞進聊天室.png')); }
  r = await boss('GET', '/api/admin/club/spends?creator=' + demo.creatorId);
  ok('卡拉的收入多一筆打賞（抽成照算）', r.data.items.some((x) => x.kind === 'tip' && x.points === 1000 && x.net === 800), r.data.items.map((x) => [x.kind, x.points, x.net]));

  console.log('\n主播自己看自己的直播：沒有「打賞」');
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await goto('/live.html?id=' + liveId);
  ok('聊天室連上了，看得到剛才的打賞，但沒有「打賞」的按鈕', await until(`document.querySelector('#chat-input')`, 12000) && await until(`document.querySelector('#chat-list .msg--tip')`) && !(await run(`return !!document.querySelector('#chat-tip');`)));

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
console.log(fail ? `\n付款系統的畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n付款系統的畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
