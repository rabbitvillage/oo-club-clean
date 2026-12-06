// 會員制度的畫面檢查（業主版-FR-003）：用真的瀏覽器看創作者頁、付款視窗、我的購買、管理端的會員制度
// 業主版-FR-017：點數制作廢，買東西是開訂單、按「我已付款」、業主確認收款才生效（付款視窗是 site/js/pay.js）
// 用法：node tests/club-ui.mjs            （加 --shots 會把畫面存到 Docs/preview/）
// 做法：開一台開發伺服器（自己找一個沒人用的連接埠：別的工作階段可能正在用 4183 這類固定的號碼；
//       暫時的資料庫與模擬的 R2、要設管理員密碼：不設的話人人都是管理員，鎖頭看不出來），
//       用 tools/club-seed.mjs 放示範資料（一位創作者、三個方案、六支影片、一位買了銅牌的示範會員），再用瀏覽器檢查。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { seed, person, DEMO } from '../tools/club-seed.mjs';

// 跟作業系統要一個現在沒人用的連接埠
const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const BASE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
const shots = process.argv.includes('--shots');
// --frames 資料夾：把過場錄下來的每一格存進去（看動畫有沒有問題用，不進 Docs/）
const framesDir = process.argv.includes('--frames') ? process.argv[process.argv.indexOf('--frames') + 1] : '';
const PREVIEW = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-club-ui-'));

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
  // 存截圖時畫面拉高到看得到整頁（開頭、方案、影片）；只檢查時用一般的高度
  // 每一頁開頭先放一小段程式：換頁過渡開始時，記下這次有哪些東西在動（window.__vt.names）。
  // 兩頁都有同一個形變名字時，才會有 ::view-transition-group(名字) 的移動，看得出「飛過去」有沒有接上。
  // （換頁的過渡錄不到格數：瀏覽器換頁時會停掉逐格錄影，換頁之後重開也錄不到，所以用這個檢查）
  const VT_SPY = `addEventListener('pagereveal', (e) => { const vt = e.viewTransition; window.__vt = vt ? { names: [] } : { none: true }; if (vt) vt.ready.then(() => { window.__vt.names = document.getAnimations().map((a) => a.effect && a.effect.pseudoElement).filter(Boolean); }).catch((err) => { window.__vt.error = String(err); }); });`;
  b = await open({ url: BASE + '/', width: 1442, height: shots ? 1700 : 900, dpr: shots ? 2 : 1, wait: 1500, init: VT_SPY });
  const run = (js) => b.run(js);
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(400); };
  // 等到某個條件成立（最多 8 秒）
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const login = (email) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(DEMO.password)} }) }); return r.status;`);
  const page = () => run(`return {
    name: document.querySelector('.creator__name')?.textContent,
    about: document.querySelector('.creator__about')?.textContent,
    plans: [...document.querySelectorAll('.plan:not(.is-skel)')].map((p) => ({ name: p.querySelector('.plan__name').textContent, mine: p.classList.contains('is-mine'), until: p.querySelector('.plan__until')?.textContent || '', btn: p.querySelector('.btn')?.textContent || '', primary: !!p.querySelector('.btn--primary'), unlock: p.querySelector('.plan__unlock')?.textContent })),
    primaries: document.querySelectorAll('.btn--primary').length,
    cards: document.querySelectorAll('#works .card').length,
    locks: [...document.querySelectorAll('#works .thumb__lock')].map((x) => x.textContent),
    level: document.querySelector('.level__name')?.textContent || '',
    need: document.querySelector('.level__need')?.textContent || '',
    follow: document.querySelector('#follow')?.textContent || '',
  };`);

  console.log('\n創作者頁：買了銅牌的會員（小明）');
  ok('示範會員登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  ok('方案卡讀到了（不是留位）', await until(`document.querySelectorAll('.plan:not(.is-skel)').length === 3`));
  let s = await page();
  ok('名稱與介紹', s.name === DEMO.creator.name && s.about === DEMO.creator.about, { name: s.name, about: s.about });
  ok('三個方案由低到高：銅牌、銀牌、黃金', JSON.stringify(s.plans.map((p) => p.name)) === '["銅牌","銀牌","黃金"]', s.plans.map((p) => p.name));
  ok('銅牌是目前的方案，寫著到哪一天', s.plans[0].mine && /^到 \d{4}\.\d\d\.\d\d$/.test(s.plans[0].until) && s.plans[0].btn === '使用中', s.plans[0]);
  ok('只有一顆白色主按鈕：升級到銀牌（下一個可以升的）', s.primaries === 1 && s.plans[1].primary && s.plans[1].btn === '升級到銀牌' && s.plans[2].btn === '升級到黃金', s.plans.map((p) => [p.btn, p.primary]));
  ok('每個方案可以看幾支：銅牌 1、銀牌 3、黃金 4', JSON.stringify(s.plans.map((p) => p.unlock)) === JSON.stringify(['可以看 1 支方案影片', '可以看 3 支方案影片', '可以看 4 支方案影片']), s.plans.map((p) => p.unlock));
  ok('六支影片；還沒有的方案的影片有鎖頭（銀牌兩支、黃金一支）', s.cards === 6 && JSON.stringify([...s.locks].sort()) === JSON.stringify(['銀牌', '銀牌', '黃金'].sort()), { cards: s.cards, locks: s.locks });
  ok('我的等級：第 2 級 · 常客，再 500 分升第 3 級', s.level === '第 2 級 · 常客' && s.need === '再 500 分升第 3 級', { level: s.level, need: s.need });
  if (shots) { mkdirSync(PREVIEW, { recursive: true }); await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者頁-電腦.png')); }

  console.log('\n創作者頁：追蹤');
  await run(`document.querySelector('#follow').click(); return true;`);
  ok('按「追蹤」之後變成「追蹤中」', await until(`document.querySelector('#follow')?.textContent === '追蹤中'`), (await page()).follow);
  const followed = await run(`const r = await fetch('/api/creators/${demo.creatorId}'); return (await r.json()).me.following;`);
  ok('後台也記住了', followed === true, followed);

  console.log('\n付款視窗：升級（開單 → 我已付款 → 業主確認收款）');
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  // 用真的滑鼠按（過場進行中的點擊和程式呼叫 click() 不一樣）
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const sheet = () => run(`const M = document.querySelector('#pay-modal'); return M ? { title: M.querySelector('#pay-title')?.textContent, terms: [...M.querySelectorAll('.seg__item')].map((x) => x.textContent), on: M.querySelector('.seg__item.is-on')?.textContent, price: M.querySelector('.buy__price b')?.textContent, rows: [...M.querySelectorAll('.buy__row dd')].map((x) => x.textContent), go: M.querySelector('#pay-go')?.textContent, why: M.querySelector('.buy__why')?.textContent || '', methods: [...M.querySelectorAll('[data-method]')].map((m) => [m.querySelector('.pay__mname').textContent, m.querySelector('.pay__mamt').textContent, m.getAttribute('aria-checked')]), amount: M.querySelector('.pay__amount b')?.textContent || '', address: M.querySelector('#pay-address')?.textContent || '', no: M.querySelector('.pay__no b')?.textContent || '' } : null;`);
  // 錄下這一段的每一格（--frames 才存）
  const record = async (name, act, ms = 900) => {
    if (framesDir) await b.castStart();
    await act();
    await b.sleep(ms);
    if (!framesDir) return;
    const frames = await b.castStop();
    mkdirSync(framesDir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(join(framesDir, `${name}-${String(i).padStart(2, '0')}-${Math.round((f.t - frames[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64')));
  };
  // 業主（另一個登入狀態，像業主在另一台電腦上按確認收款）
  const boss = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  await record('open', () => press(`[data-plan="${demo.plans.silver}"] [data-buy]`));
  ok('按「升級到銀牌」：付款視窗打開', await until(`document.querySelector('#pay-modal #pay-title')`));
  let bs = await sheet();
  // 業主版-FR-026：「買斷」改叫「門檻費」；只有兩種買法時寫長的「升級補差價」
  ok('視窗是銀牌；買法只有「升級補差價」與「門檻費」（銀牌比現在的銅牌高，不能另外買 30 天）', bs.title === '銀牌' && JSON.stringify(bs.terms) === '["升級補差價","門檻費"]' && bs.on === '升級補差價', bs);
  ok('升級：補 US$3.00；到期日不變；說明會折抵；付款方式是示範的 USDT（TRON），約 3.00 USDT、已經選好', bs.price === 'US$3.00' && /^到 \d{4}\.\d\d\.\d\d（不變）$/.test(bs.rows[1]) && /確認收款之後馬上換成銀牌/.test(bs.why) && /折抵/.test(bs.why) && JSON.stringify(bs.methods) === JSON.stringify([['USDT（TRON）', '約 3.00 USDT', 'true']]) && bs.go === '前往付款', bs);
  ok('打開時焦點在視窗上，不在主按鈕上（不會一按 Enter 就送出）', await run(`return document.activeElement === document.querySelector('#pay-modal .sheet');`));
  if (shots) await b.shot(join(PREVIEW, '業主版-付款視窗-升級.png'));
  await press('#pay-modal .seg__item[data-value="life"]');
  await b.sleep(600);
  bs = await sheet();
  // 業主版-FR-026：門檻費的「時間」那一列寫「付一次，永久能看」
  ok('換成「門檻費」：US$120.00、時間寫「付一次，永久能看」', bs.price === 'US$120.00' && bs.rows[1] === '付一次，永久能看', bs);
  await press('#pay-modal .seg__item[data-value="upgrade"]');
  await b.sleep(600);
  await record('pay', () => press('#pay-go'), 1200);
  ok('按「前往付款」：換成付款這一步（要付 3.00 加辨識尾數的 USDT、收款地址、訂單號）', await until(`document.querySelector('#pay-claim')`) && await (async () => { const x = await sheet(); return /^3\.00\d\d USDT$/.test(x.amount) && x.address === 'T' + 'D'.repeat(33) && /^R[0-9A-HJKMNP-TV-Z]{8}$/.test(x.no); })(), await sheet());
  const orderId = (await sheet()).no;
  if (shots) await b.shot(join(PREVIEW, '業主版-付款視窗-付款.png'));
  ok('還沒確認收款：銀牌還不是目前的方案', !(await run(`return document.querySelector('[data-plan="${demo.plans.silver}"]')?.classList.contains('is-mine');`)));
  await run(`const i = document.querySelector('#pay-ref'); i.value = 'tx-club-ui'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await record('claim', () => press('#pay-claim'), 1000);
  ok('按「我已付款」：換成「等業主確認收款」', await until(`document.querySelector('#pay-title')?.textContent === '等業主確認收款'`), await sheet());
  const mine = (await boss('GET', '/api/admin/club/orders')).data.items.find((o) => o.id === orderId);
  ok('業主的「要處理的」看得到這一張：等確認、填的交易序號', mine && mine.status === 'claimed' && mine.ref === 'tx-club-ui' && mine.amount === 300, mine);
  const cf = await boss('POST', `/api/admin/club/orders/${orderId}/confirm`, {});
  ok('業主確認收款', cf.status === 200 && cf.data.order.status === 'paid', cf.data);
  ok('視窗開著：幾秒內自己換成「付款已確認」', await until(`document.querySelector('#pay-title')?.textContent === '付款已確認'`, 15000), await sheet());
  ok('銀牌變成目前的方案（使用中）；主按鈕換成「升級到黃金」；銅牌寫「改買銅牌」', await until(`document.querySelector('[data-plan="${demo.plans.silver}"]')?.classList.contains('is-mine')`) && await (async () => { const x = await page(); return x.plans[1].btn === '使用中' && x.plans[2].primary && x.primaries === 2 && x.plans[0].btn === '改買銅牌'; })(), (await page()).plans);
  await record('close', () => press('#pay-modal .pay__go'), 1400);
  ok('按「好」：視窗收起來，頁面上只剩一顆白色主按鈕', await until(`!document.querySelector('#pay-modal')`) && (await page()).primaries === 1, (await page()).primaries);
  s = await page();
  ok('鎖頭只剩黃金那一支（銀牌的兩支解鎖了）', JSON.stringify(s.locks) === '["黃金"]', s.locks);
  ok('剛解鎖的銀牌影片播得到（206）', (await run(`const r = await fetch('/media/${demo.videos.a04}', { headers: { Range: 'bytes=0-' } }); return r.status;`)) === 206);
  ok('等級：花了 US$6.00 → 再 200 分升第 3 級', s.level === '第 2 級 · 常客' && s.need === '再 200 分升第 3 級', { level: s.level, need: s.need });
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者頁-升級後.png')); }

  console.log('\n付款視窗：Esc 關掉、不會開單');
  await press(`[data-plan="${demo.plans.gold}"] [data-buy]`);
  await until(`document.querySelector('#pay-modal #pay-title')`);
  await press('#pay-modal .seg__item[data-value="life"]');
  await b.sleep(600);
  bs = await sheet();
  ok('黃金門檻費 US$240.00', bs.price === 'US$240.00', bs);
  await b.key('Escape');
  ok('按 Esc 關掉視窗', await until(`!document.querySelector('#pay-modal')`));
  const opened = await run(`return (await (await fetch('/api/fan/orders?open=1')).json()).items.length;`);
  ok('只是打開、關掉視窗：沒有開任何訂單', opened === 0, opened);

  console.log('\n創作者頁：打賞');
  await b.sleep(400);
  await press('#tip');
  ok('按頁首的「打賞」：付款視窗打開，有快速選項（US$1.00、US$5.00…），預設選第二個', await until(`document.querySelector('#pay-modal .pay__chip')`) && await run(`return [...document.querySelectorAll('#pay-modal .pay__chip')].map((c) => c.textContent).join() === 'US$1.00,US$5.00,US$10.00,US$50.00' && document.querySelector('#pay-modal .pay__chip.is-on')?.textContent === 'US$5.00';`), await sheet());
  await run(`const i = document.querySelector('#pay-amount'); i.value = '0.5'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await press('#pay-go');
  ok('自己填 0.5：低於下限，寫出範圍，沒有開單', await until(`document.querySelector('#pay-error')?.textContent.includes('US$1.00～US$1,000.00')`), await run(`return document.querySelector('#pay-error')?.textContent;`));
  await b.key('Escape');
  await until(`!document.querySelector('#pay-modal')`);

  console.log('\n首頁：卡片上的創作者與鎖頭（小明，有銀牌）');
  await goto('/');
  await until(`document.querySelectorAll('.card__by').length >= 6`);
  const home = await run(`const cards = [...document.querySelectorAll('#grid .card, #works .card')]; return { by: cards.filter((c) => c.querySelector('.card__by')?.textContent === ${JSON.stringify(DEMO.creator.name)}).length, locks: [...document.querySelectorAll('#grid .thumb__lock, #works .thumb__lock')].map((x) => x.textContent), lockedId: document.querySelector('#grid .thumb__lock')?.closest('.card')?.dataset.watch };`);
  ok('六張卡片的第二行都寫著創作者「卡拉的旅行日記」', home.by === 6, home);
  ok('鎖頭只在黃金那一支（小明有銀牌）', JSON.stringify(home.locks) === '["黃金"]' && home.lockedId === demo.videos.a06, home);
  // 主打大圖的按鈕：先按圓點切到那一支再看（輪播會自己換）
  const heroOn = async (id) => {
    const i = await run(`return SITE.featured.indexOf(${JSON.stringify(id)});`);
    if (i < 0) return { missing: id, featured: await run('return SITE.featured;') };
    if (!(await run(`return document.querySelector('#hero-text .btn')?.dataset.watch === ${JSON.stringify(id)};`))) await press(`#hero-dots .hero__dot[data-i="${i}"]`);
    await until(`document.querySelector('#hero-text .btn')?.dataset.watch === ${JSON.stringify(id)}`);
    await b.sleep(700);   // 等文字交替的淡入跑完
    return run(`const a = document.querySelector('#hero-text .btn'); return { id: a.dataset.watch, text: a.innerText.trim() };`);
  };
  const seeable = (await run('return SITE.featured;')).find((id) => id !== demo.videos.a06);
  let hb = await heroOn(demo.videos.a06);
  ok('主打大圖是黃金那一支：按鈕寫「黃金以上的方案專屬」，不寫「開始觀看」', hb.text === '黃金以上的方案專屬', hb);
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-首頁-主打上鎖.png')); }
  hb = await heroOn(seeable);
  ok('主打大圖是小明看得到的：按鈕寫「開始觀看」', hb.text === '開始觀看', hb);
  if (shots) { await run('document.querySelector("#videos")?.scrollIntoView({ block: "start" }); return true;'); await b.sleep(400); await b.shot(join(PREVIEW, '業主版-首頁-創作者與鎖頭.png')); }
  await b.sleep(800);
  await press(`.card[data-watch="${demo.videos.a03}"] .card__by`);
  ok('點卡片上的創作者名字：到創作者頁', await until(`location.pathname.endsWith('/creator.html') && new URLSearchParams(location.search).get('id') === ${JSON.stringify(demo.creatorId)}`), await run('return location.href;'));

  console.log('\n播放頁：上鎖與解鎖');
  await goto('/watch.html?v=' + demo.videos.a06);
  ok('黃金的影片：播放區寫「黃金以上的方案專屬」，沒有播放器', await until(`document.querySelector('#plan-lock strong')?.textContent === '黃金以上的方案專屬'`) && !(await run(`return !!document.querySelector('.stage__player');`)), await run(`return document.querySelector('.stage')?.textContent;`));
  // 業主版-FR-023：片名上面那一行創作者小字換成片名下面的創作者列（頭像、名稱、追蹤、訂閱；細的檢查在 tests/watch-ui.mjs）
  ok('「看方案」帶去創作者頁的方案；創作者列有創作者的名字（連到他的頁面）', (await run(`return document.querySelector('#plan-gate')?.getAttribute('href');`)) === `creator.html?id=${demo.creatorId}#plans` && (await run(`const a = document.querySelector('#cbar-who'); return a && a.getAttribute('href') === 'creator.html?id=${demo.creatorId}' ? a.querySelector('.cbar__name').textContent : null;`)) === DEMO.creator.name);
  // 業主版-FR-023：動作列一直都在（打賞、分享每個人都有），上鎖的影片只是沒有「播放」「已看過」
  ok('上鎖的影片：動作列沒有「播放」「已看過」（打賞、分享還在）', (await run(`return [...document.querySelectorAll('.about__actions > button')].map((x) => x.id).join();`)) === 'act-tip,act-share', await run(`return [...document.querySelectorAll('.about__actions > button')].map((x) => x.id);`));
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-播放頁-方案專屬.png')); }
  await goto('/watch.html?v=' + demo.videos.a04);
  ok('銀牌的影片（小明有銀牌）：有播放器，沒有上鎖的說明', await until(`document.querySelector('.stage__player video')`) && !(await run(`return !!document.querySelector('#plan-lock');`)));

  /* ---------- 查核點 4：創作者清單、我的點數、成為創作者 ---------- */
  console.log('\n側欄與創作者清單（小明）');
  await goto('/');
  await until(`document.querySelector('#side [data-nav="creators"]')`);
  ok('側欄與手機底部選單都有「創作者」', await run(`return !!document.querySelector('#side [data-nav="creators"]') && !!document.querySelector('#dock [data-nav="creators"]');`));
  await b.sleep(800);
  await press('#side [data-nav="creators"]');
  ok('按側欄的「創作者」：到創作者清單，那一項亮起來', await until(`location.pathname.endsWith('/creators.html') && document.querySelector('#side [data-nav="creators"]')?.classList.contains('is-on')`), await run('return location.href;'));
  const list = () => run(`return [...document.querySelectorAll('.ccard')].map((c) => ({ id: c.dataset.creatorCard, name: c.querySelector('.ccard__name')?.textContent, facts: c.querySelector('.ccard__facts')?.textContent, about: c.querySelector('.ccard__about')?.textContent, tags: [...c.querySelectorAll('.ccard__tag')].map((t) => t.textContent), cover: !!c.querySelector('.ccard__cover img') }));`);
  ok('介紹、追蹤與方案從後台到了', await until(`document.querySelector('.ccard__about')?.textContent.length > 0 && document.querySelector('.ccard__tag')`));
  let cl = await list();
  ok('兩位創作者：最近有上片的卡拉在前，還沒有影片的阿哲在後', cl.length === 2 && cl[0].id === demo.creatorId && cl[1].id === demo.creator2Id, cl.map((c) => c.name));
  ok('卡拉：有封面、「6 支影片 · 3 個方案」、介紹；標籤「追蹤中」與「銀牌 · 到 …」', cl[0].cover && cl[0].facts === '6 支影片 · 3 個方案' && cl[0].about === DEMO.creator.about && cl[0].tags[0] === '追蹤中' && /^銀牌 · 到 \d{4}\.\d\d\.\d\d$/.test(cl[0].tags[1] || ''), cl[0]);
  ok('阿哲：「還沒有影片 · 1 個方案」，沒有封面、沒有標籤', !cl[1].cover && cl[1].facts === '還沒有影片 · 1 個方案' && cl[1].tags.length === 0 && cl[1].about === DEMO.creator2.about, cl[1]);
  ok('最下面：「申請成為創作者」', (await run(`return document.querySelector('#join-btn')?.textContent;`)) === '申請成為創作者');
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者清單.png')); }
  await b.sleep(400);
  await press(`.ccard[data-creator-card="${demo.creatorId}"]`);
  ok('按卡拉的卡片：到他的頁面，側欄的「創作者」還亮著', await until(`location.pathname.endsWith('/creator.html')`) && await until(`document.querySelector('.creator__name')?.textContent === ${JSON.stringify(DEMO.creator.name)} && document.querySelector('#side [data-nav="creators"]')?.classList.contains('is-on')`), await run('return location.href;'));
  ok('換頁過渡：卡片的頭像與名稱接上創作者頁開頭的頭像與名稱（飛過去，不是淡入淡出）', await until(`window.__vt?.names?.includes('::view-transition-group(cav-${demo.creatorId})') && window.__vt.names.includes('::view-transition-group(cname-${demo.creatorId})')`), await run('return window.__vt;'));

  console.log('\n帳號選單與我的購買（小明）');
  const menu = () => run(`return [...document.querySelectorAll('#account-menu .nav__item')].map((x) => x.textContent.trim());`);
  const openMenu = async () => { await press('#account'); return until(`document.querySelector('#account-menu.is-open')`); };
  await b.sleep(600);
  await openMenu();
  let mi = await menu();
  // 業主版-FR-017：「我的點數」改成「我的購買」（沒有還沒完成的訂單，右邊不寫數字）
  // 業主版-FR-023：「我的」是一頁，選單只剩 我的、成為創作者、更改密碼、登出
  ok('帳號選單：我的、成為創作者、更改密碼、登出', JSON.stringify(mi) === JSON.stringify(['我的', '成為創作者', '更改密碼', '登出']), mi);
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-帳號選單.png')); }
  await press('#account-menu [data-menu="me"]');
  ok('按「我的」：到「我的」那一頁', await until(`location.pathname.endsWith('/wallet.html') && document.querySelector('#wallet .me__name')?.textContent === ${JSON.stringify(DEMO.viewer.nick)}`), await run('return location.href;'));
  ok('我的方案與訂單從後台到了', await until(`document.querySelector('#holds .hold:not(.is-skel)') && document.querySelector('#ledger .led')`));
  const wl = await run(`return { open: document.querySelector('#open')?.textContent || '', holds: [...document.querySelectorAll('#holds .hold:not(.is-skel)')].map((h) => [h.querySelector('.hold__name').textContent, h.querySelector('.hold__plan')?.textContent]), rows: [...document.querySelectorAll('#ledger .led')].map((r) => [r.querySelector('.led__what').textContent, r.querySelector('.led__delta').textContent, r.querySelector('.led__left').textContent]), bought: document.querySelector('#bought')?.textContent || '' };`);
  ok('沒有要付款的訂單（那一段不出現）；我的方案：卡拉的旅行日記，銀牌 · 到 …', wl.open === '' && wl.holds.length === 1 && wl.holds[0][0] === DEMO.creator.name && /^銀牌 · 到 \d{4}\.\d\d\.\d\d$/.test(wl.holds[0][1] || ''), wl);
  // 業主版-FR-026：訂單標題的買法改叫「訂閱 30 天」；買過的影片那一段寫「單片解鎖」
  ok('全部訂單（新的在前）：升級 US$3.00 已生效、銅牌 訂閱 30 天 US$3.00 已生效；買過的影片：還沒有', JSON.stringify(wl.rows) === JSON.stringify([[`銀牌（升級補差價）${DEMO.creator.name}`, 'US$3.00', '已生效'], [`銅牌（訂閱 30 天）${DEMO.creator.name}`, 'US$3.00', '已生效']]) && wl.bought.includes('還沒有單片解鎖過影片'), wl);
  if (shots) { await run('window.scrollTo(0, 0); return true;'); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-我的購買.png')); }

  console.log('\n成為創作者（小明）');
  await b.sleep(400);
  await openMenu();
  await record('apply-open', () => press('#account-menu [data-apply]'), 900);
  ok('按「成為創作者」：申請視窗打開，焦點在名稱', await until(`document.querySelector('#apply-modal')`) && await until(`document.activeElement?.name === 'cname'`), await run(`return document.activeElement?.outerHTML.slice(0, 80);`));
  await press('#apply-form button[type=submit]');
  ok('沒填名稱就送出：寫「請填創作者的名稱。」，焦點回到名稱', await until(`document.querySelector('#apply-error')?.textContent === '請填創作者的名稱。' && !document.querySelector('#apply-error').hidden && document.activeElement?.name === 'cname'`), await run(`return document.querySelector('#apply-error')?.textContent;`));
  // 填欄位：和真的打字一樣發出 input 事件
  const fill = (vals) => run(`const f = document.querySelector('#apply-form'); for (const [k, v] of Object.entries(${JSON.stringify(vals)})) { f[k].value = v; f[k].dispatchEvent(new Event('input', { bubbles: true })); } return true;`);
  await fill({ cname: '小明的散步日記', about: '週末在城市裡散步，拍街角的小店。', payout: '示範用的收款資料' });
  ok('開始輸入：錯誤訊息收起來', await until(`document.querySelector('#apply-error')?.hidden === true`));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-申請成為創作者.png')); }
  await record('apply-send', () => press('#apply-form button[type=submit]'), 1200);
  ok('送出：視窗收起來，出現「申請已送出，等業主審核」', await until(`!document.querySelector('#apply-modal') && document.querySelector('#toast')?.textContent === '申請已送出，等業主審核'`), await run(`return document.querySelector('#toast')?.textContent;`));
  await b.sleep(400);
  await openMenu();
  mi = await menu();
  ok('帳號選單那一項變成「創作者申請審核中」', mi[1] === '創作者申請審核中', mi);
  await press('#account-menu [data-apply]');
  ok('再打開：「申請審核中」，寫著送出的名稱與介紹', await until(`document.querySelector('#apply-title')?.textContent === '申請審核中' && document.querySelector('.apply__sum dd')?.textContent === '小明的散步日記'`), await run(`return document.querySelector('#apply-modal')?.textContent;`));
  await b.sleep(800);
  await b.key('Escape');
  ok('按 Esc 關掉', await until(`!document.querySelector('#apply-modal')`));

  // 業主退回（扮演業主，直接問後台）：清單頁的按鈕又是「申請成為創作者」，打開寫出原因、帶上次填的
  const owner = person(BASE);
  await owner('POST', '/api/admin/login', { password: PASSWORD });
  const myApp = async () => (await owner('GET', '/api/admin/club/apps')).data.items.find((x) => x.email === DEMO.viewer.email);
  await owner('POST', `/api/admin/club/apps/${(await myApp()).id}/reject`, { note: '名稱和別人太像，請換一個' });
  await goto('/creators.html');
  ok('業主退回之後：清單頁最下面又是「申請成為創作者」', await until(`document.querySelector('#join-btn')?.textContent === '申請成為創作者'`), await run(`return document.querySelector('#join')?.textContent;`));
  await b.sleep(800);
  await press('#join-btn');
  ok('從清單頁打開：寫出上次沒通過的原因，名稱帶上次填的', await until(`document.querySelector('.apply__was')?.textContent === '上次的申請沒有通過：名稱和別人太像，請換一個' && document.querySelector('#apply-form')?.cname.value === '小明的散步日記'`), await run(`return document.querySelector('#apply-modal')?.textContent;`));
  if (shots) { await b.sleep(500); await b.shot(join(PREVIEW, '業主版-申請沒通過.png')); }
  await fill({ cname: '小明的街角散步' });
  await press('#apply-form button[type=submit]');
  ok('再送一次：視窗縮回清單頁的按鈕，按鈕變成「看我的申請」', await until(`!document.querySelector('#apply-modal') && document.querySelector('#join-btn')?.textContent === '看我的申請'`), await run(`return document.querySelector('#join')?.textContent;`));
  await owner('POST', `/api/admin/club/apps/${(await myApp()).id}/approve`, { note: '' });
  await goto('/creators.html');
  ok('業主核准之後：清單多了小明的卡片', await until(`document.querySelectorAll('.ccard').length === 3 && document.querySelector('.ccard__tag')`));
  cl = await list();
  ok('小明的卡片排最後，標著「這是你」；最下面的申請不見了', cl[2]?.name === '小明的街角散步' && cl[2].tags.includes('這是你') && !(await run(`return !!document.querySelector('#join');`)), cl.map((c) => [c.name, c.tags]));
  await b.sleep(600);
  await openMenu();
  mi = await menu();
  ok('帳號選單：「創作者後台」', mi[1] === '創作者後台' && (await run(`return document.querySelectorAll('#account-menu .nav__item')[1].getAttribute('href');`)) === 'studio.html', mi);
  await run(`document.querySelector('#account-menu')?.classList.remove('is-open'); return true;`);

  /* ---------- 查核點 5：創作者後台（卡拉）。改過的東西最後都改回來，後面的檢查照舊 ---------- */
  console.log('\n創作者後台：進去（卡拉）');
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  ok('卡拉登入', (await login(DEMO.creator.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  // 業主版-FR-023：「管理我的頁面」改叫「編輯頁面」，直接到創作者後台的頁面編輯器
  ok('自己的創作者頁：寫「這是你的頁面」，旁邊有「編輯頁面」（到頁面編輯器）', await until(`document.querySelector('.creator__mine') && document.querySelector('.creator__acts a[href="studio.html#/page"]')?.textContent === '編輯頁面'`));
  await b.sleep(600);
  await openMenu();
  ok('帳號選單的第二項是「創作者後台」（第一項是「我的」）', (await menu())[1] === '創作者後台', await menu());
  await press('#account-menu a[href="studio.html"]');
  // 業主版-FR-023：左邊九項（多了「總覽」「貼文」，「版面」改叫「頁面」），沒帶 # 時先開「總覽」（細的檢查在 tests/studio-nav.mjs）
  // 業主版-FR-026：多了「收費方式」（十項）；「客製」只有開著客製影片時才有（示範資料預設關著）
  ok('到創作者後台：左邊十項（總覽、頁面、影片、貼文、方案、等級、支持者、追蹤者、收入、收費方式），先開「總覽」', await until(`location.pathname.endsWith('/studio.html') && document.querySelectorAll('#side [data-view]').length === 10 && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'home'`) && (await run(`return [...document.querySelectorAll('#side [data-view]')].map((x) => x.textContent.trim()).join();`)) === '總覽,頁面,影片,貼文,方案,等級,支持者,追蹤者,收入,收費方式', await run(`return [location.href, document.querySelector('#view')?.textContent.slice(0, 80)];`));
  await b.sleep(800);   // 等換頁的過場跑完再點（過場中的點擊會落在過場上）
  const view = (s) => run(`return document.querySelector(${JSON.stringify(s)})?.textContent ?? null;`);
  const form = (sel) => run(`const f = document.querySelector(${JSON.stringify(sel)}); return f ? Object.fromEntries([...f.elements].filter((x) => x.name).map((x) => [x.name, x.value])) : null;`);
  const fillIn = (sel, vals) => run(`const f = document.querySelector(${JSON.stringify(sel)}); for (const [k, v] of Object.entries(${JSON.stringify(vals)})) { f.elements[k].value = v; f.elements[k].dispatchEvent(new Event('input', { bubbles: true })); } return true;`);
  const toastIs = (t) => until(`document.querySelector('.toast')?.textContent.includes(${JSON.stringify(t)})`);
  // 「我的頁面」在業主版-FR-013 變成「版面」、業主版-FR-023 改叫「頁面」（畫布與設定欄、草稿、發佈都在 tests/page-ui.mjs 檢查）；這裡只確認這一頁開得起來、帶著現在的名稱與介紹
  await press('#side [data-view="page"]');
  // 業主版-FR-023：設定欄改成兩層（第一層「結構」），名稱與介紹在「頁首」裡：等換頁的過場結束，先點進去
  const pgOpen = await until(`document.querySelector('#pg-form') && document.querySelector('#pg-form [data-pg="open:head"]')`);
  await b.sleep(900);
  await press('#pg-form [data-pg="open:head"]');
  ok('按側欄的「頁面」：設定欄第一層是「結構」，點進「頁首」帶著現在的名稱與介紹', pgOpen && await until(`document.querySelector('#pg-form [name=pname]') && document.querySelector('#pg-title')?.textContent === '頁首'`) && JSON.stringify(await run(`const f = document.querySelector('#pg-form').elements; return [f.pname.value, f.pabout.value];`)) === JSON.stringify([DEMO.creator.name, DEMO.creator.about]), await view('#view'));

  console.log('\n創作者後台：方案');
  await b.sleep(500);
  await record('studio-go', () => press('#side [data-view="plans"]'), 900);
  const plansNow = () => run(`return [...document.querySelectorAll('.splan')].map((p) => ({ id: p.dataset.id, name: p.querySelector('.row__title').textContent, on: !p.classList.contains('is-retired'), meta: p.querySelector('.row__meta').textContent }));`);
  ok('換到「方案」：三個販售中，由低到高', await until(`document.querySelectorAll('.splan').length === 3`) && JSON.stringify((await plansNow()).map((p) => p.name)) === '["銅牌","銀牌","黃金"]', await plansNow());
  // 業主版-FR-026：門檻費寫在最前面，30 天、365 天前面寫「訂閱」
  ok('每個方案寫著三種價錢（錢，業主版-FR-017）', (await plansNow())[0].meta.startsWith('門檻費 US$60.00 · 訂閱 US$3.00 / 30 天 · US$28.80 / 365 天 · '), (await plansNow())[0]);
  if (shots) { await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者後台-方案.png')); }
  await record('plan-add', () => press('[data-act="add-plan"]'), 700);
  ok('按「新增方案」：表單展開，焦點在名稱', await until(`!document.querySelector('#add-fold').classList.contains('is-closed') && document.activeElement?.name === 'pname'`));
  await fillIn('[data-plan-form="new"]', { pname: '鑽石', month: '0.5' });
  await press('[data-plan-form="new"] button[type=submit]');
  ok('30 天只填 0.5 元：寫出價錢的規則（US$1.00～US$1,000.00），焦點回到 30 天', await until(`document.querySelector('[data-plan-form="new"] [data-err]')?.textContent === '30 天的價錢要在 US$1.00～US$1,000.00 之間。' && document.activeElement?.name === 'month'`), await view('[data-plan-form="new"] [data-err]'));
  await fillIn('[data-plan-form="new"]', { month: '24', year: '230.40', life: '480', buyOff: '30', about: '再加上每週一次的直播。' });
  await press('[data-plan-form="new"] button[type=submit]');
  ok('改成 24 元、單片解鎖打 7 折：新增好了，排在最高', await until(`document.querySelectorAll('.splan').length === 4`) && (await plansNow())[3].name === '鑽石' && (await plansNow())[3].meta.startsWith('門檻費 US$480.00 · 訂閱 US$24.00 / 30 天 · US$230.40 / 365 天 · 單片解鎖打 7 折') && await toastIs('已新增「鑽石」'), await plansNow());
  const diamond = (await plansNow())[3].id;
  await b.sleep(600);
  const g = await center(`.splan[data-id="${diamond}"] [data-grip]`), gt = await center(`.splan:nth-child(3) [data-grip]`);
  if (framesDir) await b.castStart();
  await b.drag(g[0], g[1], gt[0], gt[1] - 8);
  ok('把鑽石拖到黃金上面：順序存好了（銅牌、銀牌、鑽石、黃金）', await toastIs('順序已更新') && JSON.stringify((await plansNow()).map((p) => p.name)) === '["銅牌","銀牌","鑽石","黃金"]' && JSON.stringify((await run(`return (await (await fetch('/api/creator/plans')).json()).items.map((p) => p.name);`))) === '["銅牌","銀牌","鑽石","黃金"]', await plansNow());
  if (framesDir) { await b.sleep(600); const fr = await b.castStop(); mkdirSync(framesDir, { recursive: true }); fr.forEach((f, i) => writeFileSync(join(framesDir, `plan-drag-${String(i).padStart(2, '0')}-${Math.round((f.t - fr[0].t) * 1000)}ms.png`), Buffer.from(f.data, 'base64'))); }
  await b.sleep(400);
  await press(`[data-plan-edit="${diamond}"]`);
  ok('按鑽石的「修改」：表單展開，帶著現在的價錢與單片解鎖折扣', await until(`!document.querySelector('[data-plan-fold="${diamond}"]').classList.contains('is-closed')`) && (await form(`[data-plan-form="${diamond}"]`)).month === '24' && (await form(`[data-plan-form="${diamond}"]`)).buyOff === '30', await form(`[data-plan-form="${diamond}"]`));
  await b.sleep(600);   // 等表單展開的過渡跑完再按（不然按到的是還在移動的按鈕）
  await fillIn(`[data-plan-form="${diamond}"]`, { month: '20', year: '' });
  await press(`[data-plan-form="${diamond}"] button[type=submit]`);
  ok('改成 20 元、不賣 365 天、儲存：清單換上新的價錢，表單收起來', await toastIs('已儲存') && await until(`document.querySelector('[data-plan-fold="${diamond}"]')?.classList.contains('is-closed') && document.querySelector('.splan[data-id="${diamond}"] .row__meta')?.textContent.startsWith('門檻費 US$480.00 · 訂閱 US$20.00 / 30 天 · 單片解鎖打 7 折')`), await plansNow());
  await b.sleep(400);
  await press(`[data-plan-status="${diamond}"]`);
  ok('按「停售」：鑽石寫停售；創作者頁上只剩三個方案', await toastIs('已停售「鑽石」') && await until(`document.querySelector('.splan[data-id="${diamond}"]')?.classList.contains('is-retired')`) && (await run(`return (await (await fetch('/api/creators/${demo.creatorId}')).json()).plans.length;`)) === 3);

  console.log('\n創作者後台：影片');
  await b.sleep(400);
  await press('#side [data-view="videos"]');
  const vis = (id) => run(`const r = document.querySelector('[data-vid="${id}"]'); return r ? { on: r.querySelector('.seg__item.is-on')?.dataset.value, plan: r.querySelector('[data-min-plan]')?.value || null } : null;`);
  ok('影片：六支，各自的公開程度（登入會員、銀牌以上…）', await until(`document.querySelectorAll('.svideo').length === 6`) && JSON.stringify(await vis(demo.videos.a02)) === JSON.stringify({ on: 'member', plan: null }) && JSON.stringify(await vis(demo.videos.a04)) === JSON.stringify({ on: 'plan', plan: demo.plans.silver }), [await vis(demo.videos.a02), await vis(demo.videos.a04)]);
  if (shots) { await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者後台-影片.png')); }
  const guestSrc = async (id) => { const t = await (await fetch(BASE + '/api/catalog.js')).text(); return !!JSON.parse(t.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')).videos.find((v) => v.id === id)?.src; };
  await press(`[data-vid="${demo.videos.a02}"] .seg__item[data-value="public"]`);
  ok('登入就能看的那支改成「公開」：出現提示，訪客的片庫清單有播放網址了', await toastIs('公開，不用登入就看得到') && await guestSrc(demo.videos.a02));
  await b.sleep(500);
  await press(`[data-vid="${demo.videos.a02}"] .seg__item[data-value="member"]`);
  ok('改回「登入會員」：訪客又拿不到', await toastIs('登入的會員都看得到') && !(await guestSrc(demo.videos.a02)));
  await b.sleep(500);
  await run(`const s = document.querySelector('[data-min-plan="${demo.videos.a03}"]'); s.value = ${JSON.stringify(demo.plans.silver)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('銅牌那支的方案換成「銀牌以上」', await toastIs('銀牌以上的方案才看得到') && (await run(`return (await (await fetch('/api/creator/videos')).json()).items.find((v) => v.id === ${JSON.stringify(demo.videos.a03)}).minPlan;`)) === demo.plans.silver);
  await b.sleep(500);
  await run(`const s = document.querySelector('[data-min-plan="${demo.videos.a03}"]'); s.value = ${JSON.stringify(demo.plans.bronze)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('換回「銅牌以上」', await toastIs('銅牌以上的方案才看得到'));

  console.log('\n創作者後台：支持者、收入、等級');
  await b.sleep(400);
  await press('#side [data-view="fans"]');
  const fan = await (async () => { await until(`document.querySelector('.sfan')`); return run(`const r = document.querySelector('.sfan'); return { name: r.querySelector('.row__title').textContent, meta: r.querySelector('.row__meta').textContent, plan: r.querySelector('.chip').textContent, spent: r.querySelector('.count').textContent, n: document.querySelectorAll('.sfan').length, at: document.querySelector('#view').textContent.includes('@') };`); })();
  ok('支持者：小明，銀牌，第 2 級 · 常客，花了 US$6.00；整頁沒有信箱', fan.n === 1 && fan.name === DEMO.viewer.nick && fan.plan === '銀牌' && fan.meta.startsWith('第 2 級 · 常客') && fan.spent === '花了 US$6.00' && !fan.at, fan);
  await b.sleep(400);
  await press('#side [data-view="earnings"]');
  ok('收入：觀眾付了 US$6.00、業主抽成 US$1.20、實收 US$4.80、還沒結算 US$4.80；寫著抽成 20%；有收款資料（業主版-FR-013 從「我的頁面」搬過來，業主版-FR-023 移到這一頁最上面）', (await until(`document.querySelector('#payout-form')?.elements.payout.value === ${JSON.stringify(DEMO.creator.payout)}`)) && await until(`[...document.querySelectorAll('.smoney__item b')].map((x) => x.textContent).join() === 'US$6.00,US$1.20,US$4.80,US$4.80'`) && (await view('#view .lead')).includes('（20%）'), await run(`return [...document.querySelectorAll('.smoney__item b')].map((x) => x.textContent);`));
  ok('最近的收入：兩筆（升級、銅牌 30 天），寫著小明與實收', await until(`document.querySelectorAll('#view .sfans .sfan').length === 2`) && await run(`const t = document.querySelector('#view .sfans').textContent; return t.includes('小明') && t.includes('實收 US$2.40');`), await view('#view .sfans'));
  if (shots) { await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者後台-收入.png')); }
  await b.sleep(400);
  await press('#side [data-view="levels"]');
  // 業主版-FR-026：創作者後台的「門檻」改叫「升級分數」（後台回的錯誤訊息在段 3 一起改成「升級分數」）
  ok('等級：十級，名稱帶著（新朋友…殿堂），升級分數是全站的', await until(`document.querySelectorAll('.slevels__row').length === 10`) && (await form('#levels-form')).name0 === '新朋友' && (await form('#levels-form')).name9 === '殿堂' && (await form('#levels-form')).th1 === '300' && (await view('#view .head .note')) === '用全站的升級分數');
  if (shots) { await run(`document.querySelectorAll('.toast').forEach((t) => t.remove()); return true;`); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-創作者後台-等級.png')); }
  await fillIn('#levels-form', { th0: '10' });
  await press('#levels-form button[type=submit]');
  ok('第 1 級的升級分數填 10（低於全站的一半）：寫出規則', await until(`document.querySelector('#levels-form [data-err]')?.textContent.startsWith('升級分數要一級比一級高')`), await view('#levels-form [data-err]'));
  await fillIn('#levels-form', { th0: '100', th1: '400' });
  await press('#levels-form button[type=submit]');
  ok('第 2 級改成 400：存好了，寫「用我自己的升級分數」', await toastIs('等級已儲存') && await until(`document.querySelector('#view .head .note')?.textContent === '用我自己的升級分數' && document.querySelector('#levels-form').th1.value === '400'`));
  await b.sleep(500);
  await press('[data-act="levels-reset"]');
  ok('按「升級分數改回全站的」：回到全站的，名稱留著', await toastIs('升級分數改回全站的了') && await until(`document.querySelector('#view .head .note')?.textContent === '用全站的升級分數' && document.querySelector('#levels-form').name1.value === '常客'`));

  console.log('\n創作者頁：訪客');
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelectorAll('.plan:not(.is-skel)').length === 3`);
  s = await page();
  // 業主版-FR-023：頁首多了一顆白色的「訂閱」（還沒有方案的人才是白色的），所以白色主按鈕是兩顆：頁首的訂閱、最低的方案
  ok('訪客：每個方案的按鈕都是「註冊後選擇」；白色主按鈕是頁首的「訂閱」與最低的方案', s.plans.every((p) => p.btn === '註冊後選擇') && s.primaries === 2 && s.plans[0].primary && await run(`return document.querySelector('#sub')?.classList.contains('btn--primary') === true;`), [s.primaries, s.plans.map((p) => [p.btn, p.primary])]);
  ok('訪客：要方案的四支都有鎖頭；公開與登入就能看的沒有', s.locks.length === 4, s.locks);
  ok('訪客：沒有等級那一塊', s.level === '', s.level);
  await run(`document.querySelector('[data-buy]').click(); return true;`);
  ok('訪客按方案的按鈕：打開註冊視窗', await until(`document.querySelector('#auth-modal')`));

  console.log('\n訪客：公開的影片、登入就能看的影片');
  const gcat = await run(`return Object.fromEntries((window.OO_CATALOG?.videos || []).map((v) => [v.id, !!v.src]));`);
  ok('訪客拿到的片庫清單：公開的有播放網址；登入就能看的、要方案的都沒有', gcat[demo.videos.a01] === true && gcat[demo.videos.a02] === false && gcat[demo.videos.a03] === false, gcat);
  await goto('/');
  await until(`document.querySelectorAll('.card__by').length >= 6`);
  await b.sleep(800);   // 等換頁的過場跑完再點（過場中的點擊會落在過場上）
  hb = await heroOn(demo.videos.a06);
  ok('訪客：主打大圖是黃金那一支，按鈕一樣寫「黃金以上的方案專屬」（不寫「註冊後觀看」）', hb.text === '黃金以上的方案專屬', hb);
  await press(`.card[data-watch="${demo.videos.a01}"] .thumb`);
  ok('訪客按公開的影片：直接到播放頁（不開註冊視窗）', await until(`location.pathname.endsWith('/watch.html')`) && !(await run(`return !!document.querySelector('#auth-modal');`)), await run('return location.href;'));
  ok('公開的影片：訪客有播放器、有播放按鈕，沒有「會員專屬」', await until(`document.querySelector('.stage__player video')`) && (await run(`return !document.querySelector('#gate') && !!document.querySelector('.about__actions') && getComputedStyle(document.querySelector('.about__actions')).display !== 'none';`)));
  const lead = () => run(`return document.querySelector('#auth-modal .sheet__lead')?.textContent;`);
  await goto('/watch.html?v=' + demo.videos.a02);
  // 業主版-FR-023：視窗不會自己跳出來，按了播放區的按鈕才開
  ok('訪客看登入就能看的影片：照舊寫「會員專屬」，按鈕是「登入或註冊後觀看」，視窗沒有自己跳出來', await until(`document.querySelector('.stage__msg strong')?.textContent === '會員專屬' && document.querySelector('#gate')?.textContent === '登入或註冊後觀看'`) && (await b.sleep(900), !(await run(`return !!document.querySelector('#auth-modal');`))), await run(`return document.querySelector('.stage')?.textContent;`));
  await press('#gate');
  ok('按了那顆按鈕：註冊視窗說「註冊之後就能觀看」', await until(`document.querySelector('#auth-modal')`) && (await lead()) === '這支影片是會員專屬，註冊之後就能觀看。', await lead());
  await goto('/watch.html?v=' + demo.videos.a04);
  ok('訪客看銀牌的影片：播放區寫「銀牌以上的方案專屬」，按鈕是「登入或註冊後選擇方案」，視窗沒有自己跳出來', await until(`document.querySelector('.stage__msg strong')?.textContent === '銀牌以上的方案專屬' && document.querySelector('#gate')?.textContent === '登入或註冊後選擇方案'`) && (await b.sleep(900), !(await run(`return !!document.querySelector('#auth-modal');`))), await run(`return document.querySelector('.stage')?.textContent;`));
  await press('#gate');
  await until(`document.querySelector('#auth-modal')`);
  ok('註冊視窗的說明：註冊之後還要到創作者頁選方案（不寫「註冊之後就能觀看」）', (await lead()) === '這支影片是「銀牌」以上的方案專屬：註冊之後，再到創作者頁選方案。', await lead());
  await b.sleep(800);   // 等視窗展開的過場跑完
  if (shots) await b.shot(join(PREVIEW, '業主版-播放頁-訪客看方案影片.png'));
  // 在視窗裡登入小明：登入之後片庫清單重新讀過，播放區自己換成播放器（小明有銀牌）
  const signIn = async () => {
    await press('#auth-modal .seg__item[data-value="login"]');
    await b.sleep(500);
    await run(`const f = document.querySelector('#auth-form'); f.email.value = ${JSON.stringify(DEMO.viewer.email)}; f.pw.value = ${JSON.stringify(DEMO.password)}; return true;`);
    await b.sleep(300);
    await press('#auth-form button[type=submit]');
  };
  await signIn();
  ok('在視窗裡登入之後：不用重新整理，播放區換成播放器', await until(`document.querySelector('.stage__player video') && !document.querySelector('#gate')`, 10000), await run(`return document.querySelector('.stage')?.textContent;`));
  ok('登入之後：片庫清單裡這支影片也有網址了', await run(`return !!SITE.byId(${JSON.stringify(demo.videos.a04)}).src;`));
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);

  console.log('\n首頁：訪客在主打大圖登入');
  await goto('/');
  await until(`document.querySelectorAll('.card__by').length >= 6`);
  await b.sleep(800);
  const silver = (await run('return SITE.featured;')).find((id) => id === demo.videos.a04 || id === demo.videos.a05);
  hb = await heroOn(silver);
  ok('訪客：主打大圖是銀牌那一支，按鈕寫「銀牌以上的方案專屬」', hb.text === '銀牌以上的方案專屬', hb);
  await press('#hero-text .btn');
  // 業主版-FR-023：這台裝置剛才登入過，視窗先開「登入」；說明照這支影片的鎖頭寫
  ok('訪客按主打大圖的按鈕：打開登入視窗（這台裝置登入過），說明登入之後還要選方案', await until(`document.querySelector('#auth-modal')?.dataset.mode === 'login'`) && (await lead()) === '這支影片是「銀牌」以上的方案專屬：登入之後，再到創作者頁選方案。', await lead());
  await b.sleep(800);
  await signIn();
  // 業主版-FR-023：登入之後接著做原本那件事（他按的是主打大圖的按鈕）：自動到那支影片的播放頁，小明有銀牌所以直接有播放器
  ok('在視窗裡登入小明之後：自動到那支影片的播放頁，有播放器', await until(`location.pathname.endsWith('/watch.html') && new URLSearchParams(location.search).get('v') === ${JSON.stringify(silver)} && document.querySelector('.stage__player video') && !document.querySelector('#gate')`, 10000), await run(`return location.href;`));
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);

  console.log('\n訪客：創作者清單與我的購買');
  await goto('/creators.html');
  await until(`document.querySelectorAll('.ccard').length === 3`);
  ok('訪客：卡片沒有標籤；最下面是「註冊後申請」', (await list()).every((c) => !c.tags.length) && (await run(`return document.querySelector('#join-btn')?.textContent;`)) === '註冊後申請', await list());
  await b.sleep(800);
  await press('#join-btn');
  ok('訪客按「註冊後申請」：打開登入或註冊的視窗（這台裝置登入過，先開「登入」）', await until(`document.querySelector('#auth-modal') && document.querySelector('#auth-modal').dataset.mode === 'login'`));
  await goto('/wallet.html');
  ok('訪客看「我的」：寫「登入之後…」，有「登入或註冊」按鈕，沒有訂單', await until(`document.querySelector('#wallet-login')?.textContent === '登入或註冊'`) && !(await run(`return !!document.querySelector('#ledger');`)));
  await b.sleep(800);
  await press('#wallet-login');
  await until(`document.querySelector('#auth-modal')`);
  await b.sleep(800);
  await signIn();
  ok('在視窗裡登入之後：不用重新整理，換上我的方案與訂單', await until(`document.querySelector('#holds .hold:not(.is-skel)') && document.querySelector('#ledger .led')`, 10000), await run(`return document.querySelector('#app')?.textContent.slice(0, 120);`));
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);

  await goto('/studio.html');
  ok('訪客開創作者後台：寫「登入之後…」，有「回到網站登入」，沒有左邊的選單', await until(`document.querySelector('.studio-gate h1')?.textContent === '創作者後台'`) && (await run(`return document.querySelector('.studio-gate .btn')?.textContent;`)) === '回到網站登入' && !(await run(`return !!document.querySelector('#side [data-view]');`)));

  /* ---------- 查核點 6：管理端的「會員制度」頁（業主）。放在最後：會開一張小明的打賞訂單、改收款方式 ---------- */
  console.log('\n管理端：會員制度（業主）');
  // 小華：新的會員，申請成為創作者（等一下業主先退回、他再申請、業主核准）
  const hua = person(BASE);
  await hua('POST', '/api/auth/register', { email: 'hua@demo.test', name: '小華', password: DEMO.password });
  await hua('POST', '/api/creator/apply', { name: '小華的手作時間', about: '每週做一個小東西。', payout: '示範用的收款資料' });
  await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  await goto('/admin.html#/club');
  // 業主版-FR-023：側欄分六組、數字分開寫。申請的數字在「創作者」那一項（申請是它的第一個分頁）；網址只寫 #/club 照舊到「申請」
  ok('管理端：側欄「創作者」旁邊寫 1（一份申請等審核），那一項亮著；標題是「創作者」', await until(`document.querySelector('#side [data-view="club/creators"] .badge')?.textContent === '1' && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'club/creators' && document.querySelector('#view h1')?.textContent === '創作者'`), await view('#side [data-view="club/creators"]'));
  ok('分頁列只列同一組的「申請」「創作者」（七個分頁的按鈕都還在頁面上，其餘收著），先開「申請」，列出小華的申請（含收款資料）', await until(`document.querySelectorAll('[data-name="club-tab"] .seg__item').length === 7 && [...document.querySelectorAll('[data-name="club-tab"] .seg__item')].filter((x) => x.offsetWidth > 0).map((x) => x.dataset.value).join() === 'apps,creators' && document.querySelector('[data-app] .row__title')?.textContent === '小華的手作時間'`) && (await view('[data-app]')).includes('收款資料：示範用的收款資料'), await view('#view'));
  if (shots) { await b.sleep(400); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-申請.png')); }
  const appId = await run(`return document.querySelector('[data-app]').dataset.app;`);
  await b.sleep(400);
  await press(`[data-club="reject-open:${appId}"]`);
  await b.sleep(500);
  await press(`[data-club="reject:${appId}"]`);
  ok('按「確認退回」沒寫原因：提醒要寫原因，沒有退回', await toastIs('退回要寫原因') && !!(await run(`return document.querySelector('[data-app="${appId}"]');`)));
  await run(`const i = document.querySelector('[data-reject-note="${appId}"]'); i.value = '介紹再寫多一點'; return true;`);
  await press(`[data-club="reject:${appId}"]`);
  ok('寫了原因再退回：出現提示，等審核的清單空了，側欄的數字不見了', await toastIs('已退回「小華的手作時間」的申請') && await until(`!document.querySelector('[data-app]') && !document.querySelector('#side [data-view="club/creators"] .badge')`));
  ok('小華自己看得到退回的原因', (await hua('GET', '/api/creator/me')).data.application?.note === '介紹再寫多一點');
  await b.sleep(400);
  await press('[data-name="club-apps"] .seg__item[data-value="all"]');
  ok('切到「全部」：看得到已核准與已退回的申請，退回的寫著原因', await until(`document.querySelectorAll('[data-app]').length >= 4`) && (await view('#view')).includes('退回的原因：介紹再寫多一點'), await view('#view'));
  await hua('POST', '/api/creator/apply', { name: '小華的手作時間', about: '每週做一個小東西，從材料到成品。' });
  await run('setTimeout(() => location.reload(), 0); return true;');   // 網址一樣（只有 #），要真的重新載入
  await b.sleep(600);
  await until(`document.querySelector('[data-app]')`);
  const app2 = await run(`return document.querySelector('[data-app]').dataset.app;`);
  await b.sleep(600);
  await press(`[data-club="approve:${app2}"]`);
  ok('再申請一次，業主按「核准」：出現提示，小華是創作者了', await toastIs('已核准，「小華的手作時間」的創作者頁開通了') && !!(await hua('GET', '/api/creator/me')).data.creator, { toast: await view('.toast'), app2, apps: await run(`return [...document.querySelectorAll('[data-app]')].map((x) => x.dataset.app + ' ' + x.querySelector('.state').textContent);`), me: (await hua('GET', '/api/creator/me')).data });

  console.log('\n管理端：會員制度的創作者、影片歸屬');
  await b.sleep(400);
  await record('club-tab', () => press('[data-name="club-tab"] .seg__item[data-value="creators"]'), 800);
  ok('「創作者」：四位（卡拉、阿哲、小明、小華），寫著用全站的抽成 20%', await until(`document.querySelectorAll('[data-cr]').length === 4 && document.querySelector('[data-cr] .row__meta')?.textContent.includes('全站的 20%')`), await view('#view'));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-創作者.png')); }
  await press(`[data-club="rate-open:${demo.creatorId}"]`);
  await b.sleep(500);
  await run(`document.querySelector('[data-rate="${demo.creatorId}"]').value = '15'; return true;`);
  await press(`[data-club="rate:${demo.creatorId}"]`);
  ok('替卡拉設 15% 的抽成：出現提示，那一列寫 15%（個別）', await toastIs('抽成改成 15%') && await until(`document.querySelector('[data-cr="${demo.creatorId}"] .row__meta')?.textContent.includes('15%（個別）')`));
  await b.sleep(500);
  await press(`[data-club="rate-open:${demo.creatorId}"]`);
  await b.sleep(500);
  await run(`document.querySelector('[data-rate="${demo.creatorId}"]').value = ''; return true;`);
  await press(`[data-club="rate:${demo.creatorId}"]`);
  ok('清空再儲存：改回全站的抽成', await toastIs('改回全站的抽成'));
  await b.sleep(500);
  await press(`[data-club="suspend:${demo.creator2Id}"]`);
  ok('按阿哲的「停權」一次：只提醒「再按一次停權」，還沒停權', await toastIs('再按一次停權') && (await fetch(`${BASE}/api/creators/${demo.creator2Id}`)).status === 200);
  await press(`[data-club="suspend:${demo.creator2Id}"]`);
  // 「網站上看不到」要用訪客問（管理端這一頁帶著業主的身分，業主看得到停權的創作者）
  ok('再按一次：停權了，訪客看他的頁面是 404', await toastIs('已停權「阿哲的城市夜行」') && await until(`document.querySelector('[data-cr="${demo.creator2Id}"] .state')?.textContent === '停權中'`) && (await fetch(`${BASE}/api/creators/${demo.creator2Id}`)).status === 404, { toast: await view('.toast'), state: await view(`[data-cr="${demo.creator2Id}"] .state`), cls: await run(`return document.querySelector('[data-club="suspend:${demo.creator2Id}"]')?.className;`) });
  await b.sleep(500);
  await press(`[data-club="restore:${demo.creator2Id}"]`);
  ok('按「恢復」：訪客又看得到了', await toastIs('「阿哲的城市夜行」恢復了') && (await fetch(`${BASE}/api/creators/${demo.creator2Id}`)).status === 200);
  await b.sleep(400);
  await press('#side [data-view="club/videos"]');   // 業主版-FR-023：「影片歸屬」自己一頁（分頁列不列它），從側欄進去
  const own = (id) => run(`const r = document.querySelector('[data-cv="${id}"]'); return r ? { owner: r.querySelector('[data-cv-owner]').value, vis: r.querySelector('.seg__item.is-on')?.dataset.value, plan: r.querySelector('[data-cv-plan]')?.value || null } : null;`);
  ok('「影片歸屬」：每支影片屬於卡拉，公開程度和創作者後台一樣', await until(`document.querySelectorAll('[data-cv]').length === 6`) && JSON.stringify(await own(demo.videos.a04)) === JSON.stringify({ owner: demo.creatorId, vis: 'plan', plan: demo.plans.silver }), await own(demo.videos.a04));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-影片歸屬.png')); }
  await run(`const s = document.querySelector('[data-cv-owner="${demo.videos.a02}"]'); s.value = ${JSON.stringify(demo.creator2Id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('把一支影片換給阿哲：出現提示，網站的片庫清單也換了', await toastIs('阿哲的城市夜行') && (await run(`return (window.__cat = await (await fetch('/api/catalog.js')).text()).includes(${JSON.stringify(demo.creator2Id)});`)));
  await b.sleep(500);
  await run(`const s = document.querySelector('[data-cv-owner="${demo.videos.a02}"]'); s.value = ${JSON.stringify(demo.creatorId)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  ok('換回卡拉', await toastIs('卡拉的旅行日記') && JSON.stringify(await own(demo.videos.a02)) === JSON.stringify({ owner: demo.creatorId, vis: 'member', plan: null }));

  console.log('\n管理端：訂單、收款方式、全站規則');
  const xm = person(BASE);
  await xm('POST', '/api/auth/login', { email: DEMO.viewer.email, password: DEMO.password });
  // 小明打賞卡拉 US$5.00、按了已付款：業主在「訂單」看得到，按兩次確認收款
  const tip = (await xm('POST', '/api/fan/orders', { kind: 'tip', creator: demo.creatorId, amount: 500, message: '謝謝分享', method: 'usdt-trc20', idem: 'club-ui-tip-1' })).data.order;
  await xm('POST', `/api/fan/orders/${tip.id}/paid`, { ref: 'tx-club-ui-tip' });
  await run('setTimeout(() => location.reload(), 0); return true;');   // 側欄的數字跟著管理端那一包重讀
  await b.sleep(600);
  ok('側欄「訂單」旁邊寫 1（一張訂單等確認收款），「待辦」旁邊也是 1', await until(`document.querySelector('#side [data-view="club/orders"] .badge')?.textContent === '1' && document.querySelector('#side [data-view="todo"] .badge')?.textContent === '1'`), await view('#side'));
  await b.sleep(500);
  await press('#side [data-view="club/orders"]');   // 業主版-FR-023：「訂單」是側欄的一項
  ok('「訂單」的「要處理的」：小明的打賞，寫著要收多少、交易序號、打賞的話', await until(`document.querySelector('[data-order="${tip.id}"]')`) && await run(`const t = document.querySelector('[data-order="${tip.id}"]').textContent; return t.includes('要收：5.00') && t.includes('tx-club-ui-tip') && t.includes('謝謝分享') && t.includes('等確認');`), await view(`[data-order="${tip.id}"]`));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-訂單.png')); }
  await press(`[data-club="ord-confirm:${tip.id}"]`);
  ok('按一次「確認收款」：只提醒「再按一次」，還沒生效', await toastIs('再按一次，確認收到') && (await xm('GET', `/api/fan/orders/${tip.id}`)).data.order.status === 'claimed');
  await press(`[data-club="ord-confirm:${tip.id}"]`);
  ok('再按一次：生效了，清單空了、側欄的數字不見了', await toastIs('已確認收款') && await until(`!document.querySelector('[data-order]') && !document.querySelector('#side [data-view="club/orders"] .badge')`) && (await xm('GET', `/api/fan/orders/${tip.id}`)).data.order.status === 'paid');
  await b.sleep(400);
  await press('[data-name="club-orders"] .seg__item[data-value="paid"]');
  ok('切到「已生效」：看得到剛才那一張，寫著業主處理', await until(`document.querySelector('[data-order="${tip.id}"]')`) && (await view(`[data-order="${tip.id}"]`)).includes('業主處理'), await view(`[data-order="${tip.id}"]`));

  await b.sleep(400);
  await press('[data-name="club-tab"] .seg__item[data-value="pay"]');
  ok('「收款方式」：三種，USDT（TRON）開著、地址是示範的那一個；還沒改「儲存」不能按', await until(`document.querySelectorAll('.paybox').length === 3`) && await run(`return document.querySelector('[data-pay-sw="crypto.on"]').getAttribute('aria-checked') === 'true' && document.querySelector('[data-pay-str="crypto.chains.usdt-trc20.address"]').value === 'T' + 'D'.repeat(33) && document.querySelector('[data-club="pay-save:x"]').disabled;`), await view('#view'));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-收款方式.png')); }
  await press('[data-pay-sw="qr.on"]');
  await b.sleep(300);
  await press('[data-pay-sw="qr.wechat.on"]');
  ok('打開微信：開關換了，「儲存」可以按', await until(`document.querySelector('[data-pay-sw="qr.wechat.on"]').getAttribute('aria-checked') === 'true' && !document.querySelector('[data-club="pay-save:x"]').disabled`));
  await press('[data-club="pay-save:x"]');
  await press('[data-club="pay-save:x"]');
  ok('打開微信卻沒放收款碼：存不進去，寫原因', await until(`document.querySelector('#pay-err')?.textContent.includes('先放收款碼的圖片')`), await view('#pay-err'));
  await press('[data-club="pay-undo:x"]');
  ok('按「放棄修改」：開關回到原本的樣子', await until(`document.querySelector('[data-pay-sw="qr.on"]').getAttribute('aria-checked') === 'false' && document.querySelector('[data-club="pay-save:x"]').disabled`));
  await run(`const i = document.querySelector('[data-pay-int="expireMin"]'); i.value = '45'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await press('[data-club="pay-save:x"]');
  ok('付款期限改成 45 分鐘：按一次只提醒「再按一次」', await toastIs('再按一次，儲存收款方式') && (await xm('GET', '/api/fan/methods')).data.expireMin === 30);
  await press('[data-club="pay-save:x"]');
  ok('再按一次：存好了，付款視窗的期限也換了', await toastIs('收款方式已儲存') && (await xm('GET', '/api/fan/methods')).data.expireMin === 45);

  await b.sleep(400);
  await press('#side [data-view="club/rules"]');   // 業主版-FR-023：「全站規則」自己一頁，從側欄進去
  ok('全站規則：美元、抽成 20、最多 5 個方案、30 天 1～1000 元、5 折、單片解鎖 0.50～500 元、打賞 1～1000 元與四個快速選項、一個月 100 分、50%～200%、十級的升級分數', await until(`document.querySelector('#rules-form')`) && JSON.stringify(await form('#rules-form')) === JSON.stringify({ curCode: 'USD', curSymbol: 'US$', curName: '美元', rate: '20', max: '5', minMonth: '1', maxMonth: '1000', yearOff: '5', minPrice: '0.50', maxPrice: '500', tipMin: '1', tipMax: '1000', tipPresets: '1, 5, 10, 50', monthPoints: '100', lo: '50', hi: '200', lv0: '100', lv1: '300', lv2: '800', lv3: '1500', lv4: '3000', lv5: '4000', lv6: '6000', lv7: '9000', lv8: '13000', lv9: '20000' }), await form('#rules-form'));
  if (shots) { await b.sleep(300); await b.shot(join(PREVIEW, '業主版-管理端-會員制度-全站規則.png')); }
  await fillIn('#rules-form', { rate: '25', tipPresets: '2, 5, 20' });
  await press('#rules-form button[type=submit]');
  ok('抽成改成 25%、打賞的快速選項改成 2、5、20：出現提示，後台的規則換了', await toastIs('全站規則已儲存') && JSON.stringify(await run(`const r = (await (await fetch('/api/admin/club/rules')).json()).rules; return [r.commissionBp, r.tips.presets];`)) === '[2500,[200,500,2000]]');
  await b.sleep(500);
  await fillIn('#rules-form', { rate: '20', tipPresets: '1, 5, 10, 50' });
  await press('#rules-form button[type=submit]');
  await toastIs('全站規則已儲存');

  console.log('\n創作者頁：沒有這位創作者');
  await goto('/creator.html?id=k0000000000');
  ok('寫「找不到這位創作者」', await until(`document.querySelector('.lost h1')?.textContent === '找不到這位創作者'`));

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
console.log(fail ? `\n會員制度的畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n會員制度的畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
