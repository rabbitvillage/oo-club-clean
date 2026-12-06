// 偷偷下載預警的畫面檢查（業主版-FR-021）：管理端「會員制度 → 下載警示」
// 用法：node tests/guard-ui.mjs            （加 --shots 會把畫面存到 Docs/preview/；加 --frames 資料夾 會把切換分頁、標「誤判」的過場每一格存起來）
// 做法：開一台開發伺服器（暫時的資料庫與模擬的 R2、要設管理員密碼），用 tools/club-seed.mjs 放示範資料；
//       小明先用瀏覽器正常打開播放頁（不該進名單），再用 curl、ffmpeg 的自我介紹抓兩支影片（該進名單），最後業主在管理端看、標。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲（瀏覽器是靜音的）。暫時的資料夾在系統的暫存區，不刪（交給系統清）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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
const tmp = mkdtempSync(join(tmpdir(), 'oo-guard-ui-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1', GUARD_STEP: '65536' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE', 'NO_GUARD']) delete env[k];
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
  const boss = person(BASE), ming = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  await ming('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password });
  const pending = async () => (await boss('GET', '/api/admin/state?keep')).data;

  b = await open({ url: BASE + '/', width: 1442, height: shots ? 1200 : 900, dpr: shots ? 2 : 1, wait: 1500 });
  const run = (js) => b.run(js);
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(1200); };
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const view = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.innerText ?? null;`);
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`, 4000);
  const record = async (name, act, ms = 900) => {
    if (framesDir) await b.castStart();
    await act();
    await b.sleep(ms);
    if (!framesDir) return;
    const frames = await b.castStop();
    mkdirSync(framesDir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(join(framesDir, `${name}-${String(i).padStart(2, '0')}-${Math.round((f.t - frames[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64')));
  };
  if (shots) mkdirSync(PREVIEW, { recursive: true });

  console.log('\n小明正常看：不該進名單');
  await run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(DEMO.viewer.email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  await goto('/watch.html?v=' + demo.videos.a02);
  await until(`document.querySelector('video')`);
  await run(`const v = document.querySelector('video'); v.muted = true; v.play().catch(() => {}); return true;`);   // 不等 play()：這個瀏覽器播不了時它不會回應
  await b.sleep(2500);
  ok('瀏覽器打開播放頁、播放：名單是空的', (await pending()).alertPending === 0, (await pending()).alertPending);

  console.log('\n小明用下載工具抓：該進名單');
  const r1 = await ming('GET', '/media/' + demo.videos.a01, undefined, { 'user-agent': 'curl/8.7.1' });
  const r2 = await ming('GET', '/media/' + demo.videos.a02, undefined, { 'user-agent': 'Lavf/61.7.100' });
  await new Promise((r) => setTimeout(r, 300));
  const S1 = await pending();
  ok('curl 與 ffmpeg 抓的兩支：影片照常送，名單多兩筆沒處理的', r1.status === 200 && r2.status === 200 && S1.alertPending === 2, { r1: r1.status, r2: r2.status, alertPending: S1.alertPending });

  console.log('\n管理端：下載警示');
  await run(`await fetch('/api/auth/logout', { method: 'POST' }); await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  await goto('/admin.html#/club');
  const sum = (S1.clubPending || 0) + (S1.payPending || 0) + 2;
  // 業主版-FR-023：數字分開寫。「下載警示」自己一項（旁邊是沒處理的筆數），「待辦」旁邊才是全部加起來
  ok(`側欄「下載警示」旁邊寫 2（說明寫「2 筆下載警示沒處理」），「待辦」旁邊的總和把它算進去（${sum}）`, await until(`document.querySelector('#side [data-view="club/alerts"] .badge')?.textContent === '2' && document.querySelector('#side [data-view="todo"] .badge')?.textContent === '${sum}'`) && (await run(`return document.querySelector('#side [data-view="club/alerts"] .badge').getAttribute('aria-label');`)).includes('2 筆下載警示沒處理'), await view('#side'));
  ok('七個分頁的按鈕都還在頁面上（分頁列只列同一組，其餘收著），最後一個是「下載警示」，旁邊寫 2', await until(`document.querySelectorAll('[data-name="club-tab"] .seg__item').length === 7`) && (await view('[data-name="club-tab"] .seg__item[data-value="alerts"]')) === '下載警示2', await view('[data-name="club-tab"]'));
  await b.sleep(400);
  // 「下載警示」現在自己一頁（分頁列不列它）：從側欄那一項進去
  await record('alerts-tab', () => press('#side [data-view="club/alerts"]'), 900);
  ok('按側欄的「下載警示」：網址 #/club/alerts、標題「下載警示」，不顯示分頁列', await until(`location.hash === '#/club/alerts' && document.querySelector('#view h1')?.textContent === '下載警示'`) && await run(`return getComputedStyle(document.querySelector('.club-tabs')).display === 'none';`), await view('#view h1'));
  ok('打開「下載警示」：兩列，都是小明、「疑似」，寫出中了「請求不像瀏覽器的播放器」與是哪個程式', await until(`document.querySelectorAll('[data-alert]').length === 2`) && await until(`[...document.querySelectorAll('[data-alert]')].every((r) => r.innerText.includes('小明') && r.innerText.includes('疑似') && r.innerText.includes('請求不像瀏覽器的播放器'))`) && (await view('#view')).includes('curl') && (await view('#view')).includes('Lavf'), await view('#view'));
  ok('每一列寫片名，按鈕是「誤判」「已處理」', (await view('#view')).includes(DEMO.videos[0].title) && (await view('#view')).includes(DEMO.videos[1].title) && (await run(`return document.querySelectorAll('[data-club^="al-false:"]').length === 2 && document.querySelectorAll('[data-club^="al-done:"]').length === 2;`)), await view('#view'));
  if (shots) { await b.sleep(300); await run('window.scrollTo(0, 0); return true;'); await b.sleep(200); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-下載警示.png')); }
  const first = await run(`return document.querySelector('[data-alert]').dataset.alert;`);
  await record('alerts-false', () => press(`[data-club="al-false:${first}"]`), 900);
  ok('按「誤判」：出現提示，那一列從「沒處理的」裡拿掉，側欄「下載警示」旁邊變成 1', await toastIs('標成誤判') && await until(`document.querySelectorAll('[data-alert]').length === 1 && !document.querySelector('[data-alert="${first}"]')`) && await until(`document.querySelector('#side [data-view="club/alerts"] .badge')?.textContent === '1'`), await view('#view'));
  await b.sleep(400);
  await record('alerts-all', () => press('[data-name="club-alerts"] .seg__item[data-value="all"]'), 900);
  ok('切到「全部」：兩列，標過的寫「誤判」，按鈕是「改回沒處理」', await until(`document.querySelectorAll('[data-alert]').length === 2`) && (await view(`[data-alert="${first}"]`)).includes('誤判') && !!(await run(`return document.querySelector('[data-club="al-open:${first}"]');`)), await view('#view'));
  await press(`[data-club="al-open:${first}"]`);
  ok('按「改回沒處理」：那一列又是「疑似」，側欄「下載警示」旁邊回到 2', await toastIs('改回沒處理') && await until(`document.querySelector('[data-alert="${first}"]')?.innerText.includes('疑似')`) && await until(`document.querySelector('#side [data-view="club/alerts"] .badge')?.textContent === '2'`), await view('#view'));
  ok('畫面沒有出錯', !b.errors.length, b.errors);

  if (shots) {
    console.log('\n手機寬度');
    b.close();
    b = await open({ url: BASE + '/', width: 390, height: 844, dpr: 3, wait: 1200 });
    await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
    await goto('/admin.html#/club/alerts');   // 業主版-FR-023：分頁在網址裡，直接到「下載警示」
    ok('手機：「下載警示」分頁打得開，兩列都在', await until(`document.querySelectorAll('[data-alert]').length === 2`), await view('#view'));
    await b.sleep(400);
    await b.shot(join(PREVIEW, '業主版-手機-管理端-下載警示.png'));
  }
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中斷：' + e.message + '\n' + log.slice(-1500));
} finally {
  if (b) b.close();
  server.kill('SIGTERM');
}
console.log(`\n${pass} 項通過、${fail} 項沒過`);
process.exit(fail ? 1 : 0);
