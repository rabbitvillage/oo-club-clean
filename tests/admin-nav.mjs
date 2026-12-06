// 管理端的選單、待辦頁與手機排版的畫面檢查（業主版-FR-023）
// 用法：node tests/admin-nav.mjs            （加 --shots 資料夾 會把幾個畫面存到那個資料夾；不會動 Docs/preview/）
// 檢查什麼：
//   電腦 1440×900：側欄六組的項目、順序與各自的數字；每一項按了到對的網址與標題；會員制度的分頁在網址裡、
//     重新整理後留在原分頁、分頁列只列同一組；待辦頁列出等確認的訂單、等審核的申請、等核准的會員與草稿，
//     在待辦頁按兩次「確認收款」訂單才生效、數字減一；數字會自己更新，而且不會洗掉正在填的原因；
//     影片頁的主要按鈕是「上傳影片」；編輯面板改歸屬與公開程度，「影片歸屬」頁看到同樣的結果。
//   手機 390×844：沒有上方那一橫排、上方一列寫這一頁的名稱、底部五格、「更多」打得開並列出全部項目；
//     每一頁都沒有超出畫面；「上傳與檔案」「影片」的標題沒有被擠成直排、每顆按鈕都在畫面內；狀態在手機上看得到。
// 做法和 tests/club-mobile.mjs 一樣：自己開一台開發伺服器（跟作業系統要一個沒人用的連接埠、暫時的資料庫與模擬的 R2、要設管理員密碼），
// 用 tools/club-seed.mjs 放示範資料，再用後台的網址放一份等審核的申請、一張「我已付款」等確認的訂單、一位等核准的會員、一支草稿影片。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare、不出聲。跑完把暫時的資料夾收掉。
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
// 開發伺服器底下的 workerd（聊天室、R2 的執行環境）的程序編號；關掉伺服器之後還活著的是哪幾個（業主版-FR-026 段 2 對手檢查：強制結束會留下沒人管的 workerd）
const workerdUnder = (root) => { try { const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([, p, pp, c]) => [+p, +pp, c]); const all = new Set([root]); for (let grew = true; grew;) { grew = false; for (const [p, pp] of rows) if (all.has(pp) && !all.has(p)) { all.add(p); grew = true; } } return rows.filter(([p, , c]) => p !== root && all.has(p) && /(^|\/)workerd$/.test(c)).map(([p]) => p); } catch { return []; } };
const stillAlive = async (pids) => { for (let i = 0; ; i++) { const left = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } }); if (!left.length || i >= 30) return left; await new Promise((r) => setTimeout(r, 100)); } };
const tmp = mkdtempSync(join(tmpdir(), 'oo-admin-nav-'));

const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE', 'MEDIA_MODE', 'NO_GUARD']) delete env[k];   // NO_GUARD 拿掉：開發伺服器預設接著看門後台，「下載警示」那一項才會出現
env.NO_PIKPAK = '1';   // 不連真的 PikPak：這支檢查看的就是「沒有接 PikPak」的樣子
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 一個瀏覽器（寬、高）加上這支檢查用的小工具
async function browser(width, height) {
  const b = await open({ url: BASE + '/admin.html', width, height, dpr: shotsDir ? 2 : 1, wait: 1200 });
  const run = (js) => b.run(js);
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠點（手指點下去和滑鼠點一下，對網頁來說是同一件事）
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null;`);
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  // 換網址（只差 # 不會重新載入），等畫面換好、過場跑完再繼續
  const hash = async (h, title) => { await run(`location.hash = ${JSON.stringify(h)}; return true;`); if (title) await until(`document.querySelector('#view h1')?.textContent === ${JSON.stringify(title)}`); await b.sleep(650); };
  const reload = async () => { await run('setTimeout(() => location.reload(), 0); return true;').catch(() => {}); await b.sleep(1200); await until(`document.querySelector('#view h1')`); await b.sleep(500); };
  const login = async () => { await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`); await reload(); };
  // 整頁有沒有超出畫面（會不會左右滑）。超出的話，順便列出伸出去的東西（找原因用）
  const fits = () => run(`return { page: document.documentElement.scrollWidth, screen: innerWidth, out: [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; if (el.closest('#more:not(.is-open)')) return false; for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; } return true; }).slice(0, 6).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '')) };`);
  const shot = async (name) => { if (!shotsDir) return; mkdirSync(shotsDir, { recursive: true }); await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(shotsDir, `${name}.png`)); };
  return { b, run, until, center, press, text, toastIs, hash, reload, login, fits, shot };
}

let D = null, M = null;
try {
  /* ---------- 示範資料，再加上「現在要處理的事」 ---------- */
  const demo = await seed({ site: BASE, password: PASSWORD });
  const boss = person(BASE), ming = person(BASE), hua = person(BASE), newbie = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  await ming('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password });
  // 一張「我已付款」等確認的訂單：小明打賞卡拉 5 元
  const tip = async () => {
    const made = await ming('POST', '/api/fan/orders', { kind: 'tip', creator: demo.creatorId, amount: 500, method: 'usdt-trc20', idem: 'nav-' + Math.random().toString(36).slice(2) });
    if (made.status !== 200) throw new Error('打賞的訂單開不了：' + made.text);
    await ming('POST', `/api/fan/orders/${made.data.order.id}/paid`, { ref: 'tx-' + made.data.order.id });
    return made.data.order.id;
  };
  const orderId = await tip();
  // 一份等審核的申請：小華
  await hua('POST', '/api/auth/register', { email: 'hua@demo.test', name: '小華', password: DEMO.password });
  let r = await hua('POST', '/api/creator/apply', { name: '小華的手作時間', about: '每週一支手作影片。', payout: '示範用的收款資料' });
  if (r.status !== 200) throw new Error('申請送不出去：' + r.text);
  // 一位等核准的會員：註冊方式先改成「要核准」，註冊完再改回來
  await boss('PUT', '/api/admin/registration', { mode: 'approval' });
  r = await newbie('POST', '/api/auth/register', { email: 'new@demo.test', name: '新來的', password: DEMO.password });
  await boss('PUT', '/api/admin/registration', { mode: 'open' });
  // 一支草稿影片：多傳一支到模擬的 R2，同步之後是草稿
  await boss('PUT', '/api/admin/r2/file', new TextEncoder().encode('admin-nav-草稿'), { 'x-oo-name': encodeURIComponent(`${DEMO.folder}/a07.mp4`) });
  await boss('POST', '/api/admin/r2/sync', {});
  const state = async () => (await boss('GET', '/api/admin/state?keep')).data;
  const s0 = await state();
  const draft = s0.videos.find((v) => v.status === 'draft');
  if (!draft || s0.payPending !== 1 || s0.clubPending !== 1 || s0.members.filter((m) => m.status === 'pending').length !== 1) throw new Error('示範的待辦資料沒有放好：' + JSON.stringify({ draft: !!draft, pay: s0.payPending, apps: s0.clubPending }));
  const appId = (await boss('GET', '/api/admin/club/apps')).data.items[0].id;
  const newId = s0.members.find((m) => m.status === 'pending').id;

  /* ==========================================================
     電腦 1440×900
     ========================================================== */
  D = await browser(1440, 900);
  console.log('\n電腦：打開管理端');
  await D.login();
  ok('沒寫是哪一頁：到「待辦」，側欄亮著「待辦」', await D.until(`document.body.dataset.view === 'todo' && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'todo'`) && (await D.text('#view h1')) === '待辦', await D.text('#view h1'));
  const side = await D.run(`return { labels: [...document.querySelectorAll('#side .nav__label')].map((x) => x.textContent), items: [...document.querySelectorAll('#side .nav .nav__item[data-view]')].map((a) => a.dataset.view), names: [...document.querySelectorAll('#side .nav .nav__item[data-view]')].map((a) => [...a.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')), order: [...document.querySelectorAll('#side .nav > :not(.nav__ink)')].map((x) => (x.classList.contains('nav__label') ? '#' + x.textContent : x.dataset.view)).join(' '), foot: [...document.querySelectorAll('#side .side__foot .nav__item')].map((x) => x.textContent.trim()) };`);
  ok('側欄的小標：內容、會員與創作者、收款、社群、網站', side.labels.join() === '內容,會員與創作者,收款,社群,網站', side.labels);
  // 這台沒有接 PikPak：「從 PikPak 匯入」不出現；看門後台有接（開發伺服器預設）：「下載警示」在
  ok('側欄的項目與順序（待辦在最上面、沒有小標；沒接 PikPak 就沒有「從 PikPak 匯入」）', side.order === 'todo #內容 videos r2 club/videos taxonomy placements spots #會員與創作者 members club/creators #收款 club/orders club/pay #社群 social #網站 stats club/rules club/alerts status', side.order);
  ok('項目的名稱：上傳與檔案、首頁版位、影片歸屬…', side.names.join() === '待辦,影片,上傳與檔案,影片歸屬,分類與標籤,首頁版位,廣告,會員,創作者,訂單,收款方式,社群,流量,全站規則,下載警示,狀態', side.names);
  ok('最下面照舊是「打開網站」「登出」', side.foot.join() === '打開網站,管登出', side.foot);
  const nums = () => D.run(`const n = (k) => document.querySelector('#side [data-view="' + k + '"] .badge')?.textContent || ''; return { todo: n('todo'), orders: n('club/orders'), creators: n('club/creators'), members: n('members') };`);
  ok('數字分開寫：訂單 1、創作者 1、會員 1，待辦是它們的總和 3', JSON.stringify(await nums()) === JSON.stringify({ todo: '3', orders: '1', creators: '1', members: '1' }), await nums());
  ok('側欄不用捲就全部看得到（1440×900）', await D.run(`const nav = document.querySelector('#side .nav'); return nav.scrollHeight <= nav.clientHeight + 1;`), await D.run(`const nav = document.querySelector('#side .nav'); return [nav.scrollHeight, nav.clientHeight];`));
  await D.shot('電腦-待辦');

  console.log('\n電腦：每一項按了到對的網址與標題');
  const PAGES = [['videos', '影片'], ['r2', '上傳與檔案'], ['club/videos', '影片歸屬'], ['taxonomy', '分類與標籤'], ['placements', '首頁版位'], ['spots', '廣告'], ['members', '會員'],
    ['club/creators', '創作者'], ['club/orders', '訂單'], ['club/pay', '收款方式'], ['social', '社群'], ['stats', '流量'], ['club/rules', '全站規則'], ['club/alerts', '下載警示'], ['status', '狀態'], ['todo', '待辦']];
  for (const [k, title] of PAGES) {
    await D.press(`#side [data-view="${k}"]`);
    const good = await D.until(`location.hash === '#/${k}' && document.querySelector('#view h1')?.textContent === ${JSON.stringify(title)} && document.querySelector('#side .nav__item.is-on')?.dataset.view === '${k}'`, 5000);
    ok(`按「${title}」：網址 #/${k}、標題「${title}」、側欄亮著這一項`, good, await D.run(`return [location.hash, document.querySelector('#view h1')?.textContent, document.querySelector('#side .nav__item.is-on')?.dataset.view];`));
    await D.b.sleep(600);
    if (k === 'club/orders') await D.shot('電腦-訂單');
    if (k === 'club/creators') await D.shot('電腦-創作者');
    if (k === 'club/pay') { await D.until(`document.querySelector('[data-club="pay-save:x"]')`); await D.shot('電腦-收款方式'); }
    if (k === 'r2') { await D.until(`document.querySelector('[data-r2folder]')`); await D.shot('電腦-上傳與檔案'); }
  }

  console.log('\n電腦：會員制度的分頁在網址裡，分頁列只列同一組');
  const tabs = () => D.run(`const box = document.querySelector('.club-tabs'); return { shown: !!box && getComputedStyle(box).display !== 'none', all: [...document.querySelectorAll('[data-name="club-tab"] .seg__item')].map((x) => x.dataset.value).join(), seen: [...document.querySelectorAll('[data-name="club-tab"] .seg__item')].filter((x) => x.offsetWidth > 0).map((x) => x.textContent.replace(/\\d+$/, '')).join(), on: document.querySelector('[data-name="club-tab"] .seg__item.is-on')?.dataset.value };`);
  await D.hash('#/club', '創作者');
  let tb = await tabs();
  ok('只寫 #/club：照舊到「申請」，標題是「創作者」，側欄亮著「創作者」', tb.on === 'apps' && (await D.run(`return document.querySelector('#side .nav__item.is-on')?.dataset.view;`)) === 'club/creators' && await D.until(`document.querySelector('[data-app="${appId}"]')`), tb);
  ok('分頁列只列「申請」「創作者」；其他分頁的按鈕還在頁面上（收著）', tb.shown && tb.seen === '申請,創作者' && tb.all === 'apps,creators,videos,orders,pay,rules,alerts', tb);
  await D.press('[data-name="club-tab"] .seg__item[data-value="creators"]');
  ok('按分頁列的「創作者」：網址變成 #/club/creators，列出創作者', await D.until(`location.hash === '#/club/creators' && document.querySelector('[data-cr="${demo.creatorId}"]')`), await D.run('return location.hash;'));
  await D.b.sleep(600);
  await D.hash('#/club/orders', '訂單');
  tb = await tabs();
  ok('到「訂單」：分頁列只列「訂單」「收款方式」', tb.shown && tb.seen === '訂單,收款方式' && tb.on === 'orders', tb);
  await D.press('[data-name="club-tab"] .seg__item[data-value="pay"]');
  ok('按「收款方式」：網址 #/club/pay、標題「收款方式」、側欄亮著「收款方式」', await D.until(`location.hash === '#/club/pay' && document.querySelector('#view h1')?.textContent === '收款方式' && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'club/pay'`));
  await D.reload();
  ok('重新整理：留在「收款方式」', await D.until(`location.hash === '#/club/pay' && document.querySelector('#view h1')?.textContent === '收款方式' && document.querySelector('[data-name="club-tab"] .seg__item.is-on')?.dataset.value === 'pay'`), await D.text('#view h1'));
  for (const [k, title] of [['videos', '影片歸屬'], ['alerts', '下載警示'], ['rules', '全站規則']]) {
    await D.hash('#/club/' + k, title);
    tb = await tabs();
    ok(`「${title}」自己一頁：不顯示分頁列`, !tb.shown && tb.on === k && (await D.text('#view h1')) === title, tb);
  }
  ok('全站規則的「版面」那一框：說明寫要按「儲存版面的規則」才生效（不再寫一關就生效）', await D.until(`document.querySelector('#page-rules-form')`) && await D.run(`const t = document.querySelector('#page-rules-form').closest('.box').querySelector('.lead').textContent; return t.includes('都要按下面的「儲存版面的規則」才生效') && !t.includes('一關就生效');`));
  // 收著的分頁按鈕，程式照樣按得到（既有的檢查、鍵盤操作用得到）
  await D.run(`document.querySelector('[data-name="club-tab"] .seg__item[data-value="orders"]').click(); return true;`);
  ok('用程式按收著的「訂單」分頁：照樣換到 #/club/orders', await D.until(`location.hash === '#/club/orders' && document.querySelector('#view h1')?.textContent === '訂單'`), await D.run('return location.hash;'));
  await D.b.sleep(600);

  console.log('\n電腦：待辦頁');
  await D.hash('#/todo', '待辦');
  ok('待辦列出那張等確認的訂單、那份申請、那位等核准的會員，與草稿影片的數字', await D.until(`document.querySelector('[data-todo="orders"] [data-order="${orderId}"]') && document.querySelector('[data-todo="apps"] [data-app="${appId}"]') && document.querySelector('[data-todo="members"] [data-mid="${newId}"]') && document.querySelector('[data-todo="drafts"]')`), await D.text('#view'));
  const secs = () => D.run(`return Object.fromEntries([...document.querySelectorAll('[data-todo]')].map((s) => [s.dataset.todo, s.querySelector('[data-todo-n]').textContent]));`);
  ok('每一段有數字：訂單 1、申請 1、會員 1、草稿 1；沒有下載警示那一段（沒有事的不顯示）', JSON.stringify(await secs()) === JSON.stringify({ orders: '1', apps: '1', members: '1', drafts: '1' }), await secs());
  ok('訂單那一段直接有「確認收款」「退回」與「看全部訂單」', await D.run(`const s = document.querySelector('[data-todo="orders"]'); return !!s.querySelector('[data-club="ord-confirm:${orderId}"]') && !!s.querySelector('[data-club="ord-reject-open:${orderId}"]') && s.querySelector('.box__head a')?.getAttribute('href') === '#/club/orders';`));
  await D.b.sleep(500);
  await D.shot('電腦-待辦-有事要處理');
  await D.press(`[data-club="ord-confirm:${orderId}"]`);
  ok('按一次「確認收款」：只提醒「再按一次」，訂單還沒生效', await D.toastIs('再按一次，確認收到') && (await ming('GET', `/api/fan/orders/${orderId}`)).data.order.status === 'claimed', await D.text('.toast'));
  await D.press(`[data-club="ord-confirm:${orderId}"]`);
  ok('再按一次：訂單生效了', await D.toastIs('已確認收款') && (await ming('GET', `/api/fan/orders/${orderId}`)).data.order.status === 'paid', (await ming('GET', `/api/fan/orders/${orderId}`)).data.order.status);
  ok('待辦的數字減一（3 → 2），訂單那一段不見了，側欄「訂單」旁邊沒有數字', await D.until(`!document.querySelector('[data-todo="orders"]') && document.querySelector('#side [data-view="todo"] .badge')?.textContent === '2' && !document.querySelector('#side [data-view="club/orders"] .badge')`), await nums());
  await D.b.sleep(700);

  console.log('\n電腦：數字自己更新（分頁回到前景時馬上更新一次；平常每 60 秒）');
  // 正在填退回的原因時來了新的訂單：數字要換，填到一半的字不能不見
  await D.press(`[data-club="reject-open:${appId}"]`);
  await D.until(`document.querySelector('[data-app-fold="${appId}"]:not(.is-closed)')`);
  await D.run(`const box = document.querySelector('[data-reject-note="${appId}"]'); box.focus(); box.value = '資料不齊'; return true;`);
  const order2 = await tip();
  await D.run(`document.dispatchEvent(new Event('visibilitychange')); return true;`);
  ok('來了一張新的訂單：側欄的數字自己變成 3，「訂單」旁邊出現 1', await D.until(`document.querySelector('#side [data-view="todo"] .badge')?.textContent === '3' && document.querySelector('#side [data-view="club/orders"] .badge')?.textContent === '1'`, 6000), await nums());
  ok('正在填的退回原因還在、那一段還展開著（沒有被重畫掉）', await D.run(`const box = document.querySelector('[data-reject-note="${appId}"]'); return !!box && box.value === '資料不齊' && !document.querySelector('[data-app-fold="${appId}"]').classList.contains('is-closed');`));
  await D.press(`[data-club="reject-open:${appId}"]`);   // 收起來、離開欄位
  await D.run(`document.activeElement.blur(); document.dispatchEvent(new Event('visibilitychange')); return true;`);
  ok('弄完之後再更新一次：新的訂單出現在待辦', await D.until(`document.querySelector('[data-todo="orders"] [data-order="${order2}"]')`, 6000), await secs());
  await D.b.sleep(700);
  await D.press(`[data-todo="apps"] [data-club="approve:${appId}"]`);
  ok('在待辦按申請的「核准」：創作者頁開通了，申請那一段不見了', await D.toastIs('已核准') && await D.until(`!document.querySelector('[data-todo="apps"]')`) && (await hua('GET', '/api/creator/me')).data.creator?.name === '小華的手作時間', await secs());
  await D.b.sleep(700);
  await D.press(`[data-todo="members"] [data-mact="approve:${newId}"]`);
  ok('在待辦按會員的「核准」：他可以登入了，會員那一段不見了', await D.toastIs('已核准') && await D.until(`!document.querySelector('[data-todo="members"]')`) && (await state()).members.find((m) => m.id === newId).status === 'active', await secs());
  await D.b.sleep(700);
  await D.press('[data-todo="drafts"] [data-act="todo-drafts"]');
  ok('按草稿的「去上架」：到影片頁並切到「草稿」，只列那一支', await D.until(`location.hash === '#/videos' && document.querySelector('[data-name="filter"] .seg__item.is-on')?.dataset.value === 'draft' && document.querySelectorAll('#list .row').length === 1 && document.querySelector('#list .row')?.dataset.id === '${draft.id}'`), await D.run(`return [location.hash, document.querySelectorAll('#list .row').length];`));
  await D.b.sleep(600);

  console.log('\n電腦：影片頁的主要按鈕、編輯面板的「歸屬與公開程度」');
  const acts = await D.run(`return [...document.querySelectorAll('.head__acts .btn')].map((a) => [a.textContent.trim(), a.getAttribute('href'), a.classList.contains('btn--primary')]);`);
  ok('主要按鈕是「上傳影片」（到 #/r2）；沒有接 PikPak，不出現「從 PikPak 匯入」', acts.length === 1 && acts[0][0] === '上傳影片' && acts[0][1] === '#/r2' && acts[0][2] === true, acts);
  await D.run(`document.querySelector('[data-name="filter"] .seg__item[data-value="all"]').click(); return true;`);
  await D.b.sleep(700);
  const vid = demo.videos.a02;   // 「山上的雲海」：卡拉的、登入會員就能看
  await D.press(`.row[data-id="${vid}"] .row__title`);
  ok('點一支影片：編輯面板有「歸屬與公開程度」，寫著卡拉、登入會員', await D.until(`document.querySelector('#edit #cv-box [data-cv-owner="${vid}"]')?.value === '${demo.creatorId}' && document.querySelector('#edit [data-name="cv:${vid}"] .seg__item.is-on')?.dataset.value === 'member'`), await D.text('#cv-box'));
  await D.b.sleep(700);
  await D.shot('電腦-影片-編輯面板');
  await D.press(`#edit [data-name="cv:${vid}"] .seg__item[data-value="plan"]`);
  ok('改成「方案」：馬上存好（提示和「影片歸屬」頁一樣），出現方案的選單', await D.toastIs('以上的方案才看得到') && await D.until(`document.querySelector('#edit [data-cv-plan="${vid}"]')`) && (await state()).videos.find((v) => v.id === vid).visibility === 'plan', await D.text('.toast'));
  await D.b.sleep(700);
  await D.run(`const s = document.querySelector('#edit [data-cv-plan="${vid}"]'); s.value = '${demo.plans.silver}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('最低方案改成銀牌：存好了', await D.toastIs('銀牌以上的方案才看得到') && await D.until(`document.querySelector('#edit [data-cv-plan="${vid}"]')?.value === '${demo.plans.silver}'`) && (await state()).videos.find((v) => v.id === vid).minPlan === demo.plans.silver, await D.text('.toast'));
  ok('這些不算「還沒儲存的修改」：儲存鍵照樣不能按，可以直接換頁', await D.run(`return document.querySelector('#edit [data-act="save"]').disabled === true;`));
  await D.b.sleep(700);
  await D.hash('#/club/videos', '影片歸屬');
  ok('「影片歸屬」頁那一支：也是卡拉、方案、銀牌以上', await D.until(`document.querySelector('[data-cv="${vid}"] [data-name="cv:${vid}"] .seg__item.is-on')?.dataset.value === 'plan' && document.querySelector('[data-cv="${vid}"] [data-cv-plan="${vid}"]')?.value === '${demo.plans.silver}' && document.querySelector('[data-cv="${vid}"] [data-cv-owner="${vid}"]')?.value === '${demo.creatorId}'`), await D.text(`[data-cv="${vid}"]`));
  ok('電腦這一輪沒有程式錯誤', D.b.errors.length === 0, D.b.errors);
  D.b.close(); D = null;

  /* ==========================================================
     手機 390×844
     ========================================================== */
  M = await browser(390, 844);
  console.log('\n手機：上方一列、底部五格');
  await M.login();
  await M.until(`document.querySelectorAll('#dock .dock__item').length === 5`);
  const shell = await M.run(`const dock = [...document.querySelectorAll('#dock .dock__item')]; const top = document.querySelector('#atop').getBoundingClientRect(); return { side: getComputedStyle(document.querySelector('#side')).display, top: document.querySelector('#atop').textContent, topH: Math.round(top.height), topY: Math.round(top.top), dock: dock.map((x) => x.textContent.replace(/\\d+/g, '').trim()), tall: dock.every((x) => x.getBoundingClientRect().height >= 44), on: dock.filter((x) => x.classList.contains('is-on')).map((x) => x.textContent.replace(/\\d+/g, '').trim()), inside: dock.every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), nums: dock.map((x) => x.querySelector('.dock__num')?.textContent || '') };`);
  ok('沒有上方那一橫排（側欄整個不顯示）', shell.side === 'none', shell.side);
  ok('上方一列寫「管理」與這一頁的名稱「待辦」', shell.top === '管理待辦' && shell.topY === 0 && shell.topH >= 44 && shell.topH <= 64, shell);
  ok('底部五格：待辦、影片、訂單、創作者、更多；每一格至少 44 高、都在畫面裡', shell.dock.join() === '待辦,影片,訂單,創作者,更多' && shell.tall && shell.inside, shell);
  ok('亮著的只有一格（待辦）；待辦與訂單的格子上有數字', shell.on.join() === '待辦' && shell.nums[0] === '1' && shell.nums[2] === '1', shell);
  await M.shot('手機-待辦');
  await M.b.sleep(400);
  await M.press('#dock [data-view="club/orders"]');
  ok('按底部的「訂單」：到訂單，那一格亮起來，上方寫「訂單」', await M.until(`location.hash === '#/club/orders' && document.querySelector('#dock .dock__item.is-on')?.dataset.view === 'club/orders' && document.querySelector('#atop .atop__page').textContent === '訂單' && document.querySelector('[data-order]')`), await M.text('#atop'));
  await M.b.sleep(700);
  await M.shot('手機-訂單');

  console.log('\n手機：「更多」');
  await M.press('#dock [data-act="more"]');
  ok('按「更多」：清單從底部升起來，整張在畫面裡', await M.until(`document.querySelector('#more.is-open')`) && await M.until(`(() => { const r = document.querySelector('.more__sheet').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`, 3000), await M.run(`const r = document.querySelector('.more__sheet').getBoundingClientRect(); return [r.top, r.bottom, innerHeight];`));
  const more = await M.run(`const items = [...document.querySelectorAll('#more-list .nav__item')]; return { order: [...document.querySelectorAll('#more-list > *')].map((x) => (x.classList.contains('nav__label') ? '#' + x.textContent : x.dataset.view || x.textContent.trim())).join(' '), tall: items.every((x) => x.getBoundingClientRect().height >= 44), on: items.filter((x) => x.classList.contains('is-on')).map((x) => x.dataset.view), expanded: document.querySelector('#dock [data-act="more"]').getAttribute('aria-expanded') };`);
  ok('列出全部項目（照六組）加上「打開網站」「登出」', more.order === 'todo #內容 videos r2 club/videos taxonomy placements spots #會員與創作者 members club/creators #收款 club/orders club/pay #社群 social #網站 stats club/rules club/alerts status #其他 打開網站 管登出', more.order);
  ok('每一項至少 44 高；現在這一頁（訂單）亮著', more.tall && more.on.join() === 'club/orders' && more.expanded === 'true', more);
  await M.b.sleep(500);
  await M.shot('手機-更多');
  await M.b.key('Escape');
  ok('按 Esc：收起來', await M.until(`!document.querySelector('#more.is-open')`));
  await M.b.sleep(500);
  await M.press('#dock [data-act="more"]');
  await M.until(`document.querySelector('#more.is-open')`);
  await M.b.sleep(500);
  await M.b.click(195, 30);   // 清單外面（上面那一片暗的）
  ok('點清單外面：收起來', await M.until(`!document.querySelector('#more.is-open')`));
  await M.b.sleep(500);
  await M.press('#dock [data-act="more"]');
  await M.until(`document.querySelector('#more.is-open')`);
  await M.b.sleep(500);
  await M.press('#more-list [data-view="stats"]');
  ok('在「更多」選「流量」：到流量、清單收起來，底部亮著的是「更多」', await M.until(`location.hash === '#/stats' && !document.querySelector('#more.is-open') && document.querySelector('#view h1')?.textContent === '流量'`) && (await M.run(`return [...document.querySelectorAll('#dock .dock__item.is-on')].map((x) => x.textContent.trim()).join();`)) === '更多', await M.run(`return [...document.querySelectorAll('#dock .dock__item.is-on')].map((x) => x.textContent.trim());`));
  await M.b.sleep(600);

  console.log('\n手機：每一頁都沒有超出畫面');
  const ALL = [['todo', '待辦'], ['videos', '影片'], ['r2', '上傳與檔案'], ['club/videos', '影片歸屬'], ['taxonomy', '分類與標籤'], ['placements', '首頁版位'], ['spots', '廣告'], ['import', '從 PikPak 匯入'], ['members', '會員'],
    ['club/apps', '創作者'], ['club/creators', '創作者'], ['club/orders', '訂單'], ['club/pay', '收款方式'], ['social', '社群'], ['stats', '流量'], ['club/rules', '全站規則'], ['club/alerts', '下載警示'], ['status', '狀態']];
  for (const [k, title] of ALL) {
    await M.hash('#/' + k, title);
    await M.until(`!document.querySelector('#view .empty')?.textContent.includes('讀取中') && !document.querySelector('#view .head .note')?.textContent.includes('讀取中')`, 5000);
    await M.b.sleep(300);
    const f = await M.fits();
    const head = await M.run(`const h = document.querySelector('#view h1'), lh = parseFloat(getComputedStyle(h).lineHeight) || 30; const btns = [...document.querySelectorAll('#view .head__acts > *')]; return { h1: Math.round(h.getBoundingClientRect().height), one: h.getBoundingClientRect().height <= lh * 1.2, inside: btns.every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }), tall: btns.filter((x) => x.matches('.btn, .icon-btn')).every((x) => x.getBoundingClientRect().height >= 44) };`);
    ok(`${title}（#/${k}）：沒有超出畫面，標題一行，標題列的按鈕都在畫面內、至少 44 高`, f.page <= f.screen && !f.out.length && head.one && head.inside && head.tall, { ...f, ...head });
    if (k === 'videos') await M.shot('手機-影片');
    if (k === 'r2') await M.shot('手機-上傳與檔案');
    if (k === 'club/creators') await M.shot('手機-創作者');
    if (k === 'club/pay') await M.shot('手機-收款方式');
  }

  console.log('\n手機：標題列沒有被擠成直排，狀態看得到');
  await M.hash('#/r2', '上傳與檔案');
  await M.until(`document.querySelector('[data-r2folder]')`);
  await M.b.sleep(400);
  const r2 = await M.run(`const h = document.querySelector('#view h1').getBoundingClientRect(), n = document.querySelector('#view .head .note').getBoundingClientRect(), bt = [...document.querySelectorAll('#view .head__acts .btn')]; const row = [...document.querySelectorAll('.r2file')].find((x) => x.querySelector('.state .dot')); const st = row.querySelector('.state').getBoundingClientRect(), nm = row.querySelector('.r2file__name').getBoundingClientRect(); return { h1: [Math.round(h.width), Math.round(h.height)], note: [Math.round(n.width), Math.round(n.height)], btns: bt.map((x) => x.textContent.trim()), below: bt.every((x) => x.getBoundingClientRect().top >= h.bottom - 1), inside: bt.every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), state: row.querySelector('.state').textContent.trim(), stateSeen: st.width > 0 && st.height > 0, stateUnder: st.top >= nm.bottom - 1 };`);
  ok('「上傳與檔案」的標題是橫的（寬大於高）、小字也是橫的', r2.h1[0] > r2.h1[1] * 2 && r2.note[0] > r2.note[1] * 3, r2);
  ok('三顆按鈕換到標題下面，每一顆都在畫面內', r2.btns.join() === '重新同步,加檔案,上傳作品資料夾' && r2.below && r2.inside, r2);
  ok('影片檔那一列的狀態（已上架、草稿）在手機上看得到，排在檔名下面', r2.stateSeen && r2.stateUnder && /已上架|草稿/.test(r2.state), r2);
  // 選好還沒傳的那幾列：狀態（這裡是「新加入」）也看得到
  const ass = join(tmp, 'a01.tc.ass');
  writeFileSync(ass, '[Script Info]\nTitle: admin-nav\n');
  await M.b.files('#r2-files', [ass]);
  ok('選一個字幕檔：準備加入的那一列，狀態「新加入」在手機上看得到，排在檔名下面', await M.until(`document.querySelector('#r2-plan .r2file .state')`) && await M.run(`const row = document.querySelector('#r2-plan .r2file'), st = row.querySelector('.state').getBoundingClientRect(), nm = row.querySelector('.r2file__name').getBoundingClientRect(); return row.querySelector('.state').textContent === '新加入' && st.width > 0 && st.height > 0 && st.top >= nm.bottom - 1;`), await M.text('#r2-plan'));
  await M.b.sleep(500);
  ok('準備加入那一框也沒有超出畫面', await (async () => { const f = await M.fits(); return f.page <= f.screen && !f.out.length; })(), await M.fits());
  await M.press('[data-act="r2-plan-cancel"]');
  await M.b.sleep(600);
  await M.hash('#/videos', '影片');
  const vd = await M.run(`const h = document.querySelector('#view h1').getBoundingClientRect(); const st = (id) => { const el = document.querySelector('.row[data-id="' + id + '"] .row__st'); return el && el.getBoundingClientRect().height > 0 ? el.textContent.trim() : ''; }; const row = document.querySelector('.row[data-id="${draft.id}"]'); return { h1: [Math.round(h.width), Math.round(h.height)], draft: st('${draft.id}'), live: st('${demo.videos.a01}'), under: row.querySelector('.row__st').getBoundingClientRect().top >= row.querySelector('.row__title').getBoundingClientRect().bottom - 1, btn: document.querySelector('.head__acts .btn')?.textContent.trim() };`);
  ok('「影片」的標題一行（寬大於高）', vd.h1[0] > vd.h1[1] && vd.h1[1] <= 36, vd);
  ok('草稿影片在片名下面寫「草稿」；已上架的不寫', vd.draft === '草稿' && vd.live === '' && vd.under, vd);
  await M.press(`.row[data-id="${draft.id}"] .row__title`);
  ok('手機點一支影片：編輯面板從底部打開，有「歸屬與公開程度」，沒有超出畫面', await M.until(`document.body.classList.contains('is-editing') && document.querySelector('#edit #cv-box')`) && await (async () => { await M.b.sleep(700); const f = await M.fits(); return f.page <= f.screen && !f.out.length; })(), await M.fits());
  await M.run(`document.querySelector('#cv-box').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  await M.shot('手機-影片-編輯面板');
  ok('手機這一輪沒有程式錯誤', M.b.errors.length === 0, M.b.errors);
} catch (e) {
  fail++;
  console.log('\n檢查中斷：' + (e && e.stack ? e.stack : e));
} finally {
  if (D) D.b.close();
  if (M) M.b.close();
  // 用一般的結束訊號：開發伺服器收到才會把聊天室、R2 的執行環境（workerd）一起收掉；強制結束會留下沒人管的 workerd（業主版-FR-026 段 2 對手檢查）。
  // 等它自己結束，5 秒還沒結束才強制結束
  const under = workerdUnder(server.pid);
  await new Promise((r) => { if (server.exitCode !== null || server.signalCode !== null) { r(); return; } const t = setTimeout(() => { server.kill('SIGKILL'); r(); }, 5000); server.once('exit', () => { clearTimeout(t); r(); }); server.kill('SIGTERM'); });
  ok(`關掉開發伺服器之後，它開的 workerd（R2 的執行環境，這一次 ${under.length} 個）一個都沒留下`, under.length > 0 && (await stillAlive(under)).length === 0, { under, left: await stillAlive(under) });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n管理端的選單與待辦：${fail} 項沒過（共 ${pass + fail} 項）` : `\n管理端的選單與待辦：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
