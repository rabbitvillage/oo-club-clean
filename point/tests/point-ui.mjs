// 儲值頁的畫面檢查（業主版-FR-006、FR-008）：從 club 帶過來 → 選點數包、付款方式 → 建立訂單 → 付款 → 看到轉帳 → 已入點
// 用法：node point/tests/point-ui.mjs [--shots]      --shots：截圖存到 Docs/preview/、過場的逐格錄影存到暫存資料夾
// 會自己開兩個開發伺服器（club 與 point，跟作業系統要沒人用的連接埠），全部用暫時的資料庫與假鏈，不連網路、不連任何區塊鏈。
// 點擊一律用「真的滑鼠」（座標），過場進行中的點擊才和使用者遇到的一樣。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../../tools/browser.mjs';
import { makeFakeChain, rawOf } from '../tools/fake-chain.mjs';
import { CHAINS } from '../backend/chains.js';
import { openD1 } from '../../backend/sqlite-d1.js';
import { DEV_RECEIVE } from '../tools/fake-chain.mjs';

const SHOTS = process.argv.includes('--shots');
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PREVIEW = join(ROOT, 'Docs/preview/');
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const freePort = () => new Promise((done) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(join(tmpdir(), 'oo-point-ui-'));
const [A, B] = [await freePort(), await freePort()];
const CLUB = `http://localhost:${A}`, POINT = `http://localhost:${B}`;
const FAKE = join(tmp, 'fake.json');
const common = { ...process.env, OO_DB: join(tmp, 'club.sqlite'), NODE_NO_WARNINGS: '1' };
const procs = [
  spawn(process.execPath, [join(ROOT, 'tools/dev.mjs'), String(A)], { env: { ...common, NO_PIKPAK: '1', NO_AI: '1', ADMIN_PASSWORD: '管理密碼', OO_R2: join(tmp, 'r2'), POINT_ORIGIN: POINT, POINT_DB: join(tmp, 'point.sqlite') }, stdio: 'ignore' }),
  spawn(process.execPath, [join(ROOT, 'point/tools/dev.mjs'), String(B)], { env: { ...common, POINT_DB: join(tmp, 'point.sqlite'), POINT_FAKE: FAKE, SWEEP_MS: '400' }, stdio: 'ignore' }),
];
const fake = makeFakeChain(FAKE);

// 搶在頁面自己的程式之前：記下 CSP 擋掉的東西；記下每一次形變過渡「前、後」帶 pay 這個名字的是誰（按鈕要擴張成付款卡片）
const INIT = `window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
window.__vt = [];
if (document.startViewTransition) { const orig = document.startViewTransition.bind(document);
  const named = () => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).viewTransitionName === 'pay').map((e) => e.tagName.toLowerCase() + '.' + e.className.split(' ')[0]);
  document.startViewTransition = (fn) => { const rec = { before: named() }; window.__vt.push(rec); return orig(async () => { await fn(); rec.after = named(); }); }; }`;

async function until(b, js, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await b.run(js)) return true; await sleep(150); }
  return false;
}
const centerOf = (b, sel) => b.run(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);
// 先捲到看得到的地方（像人一樣），再用真的滑鼠點中間
const press = async (b, sel) => {
  await b.run(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await sleep(120);
  const [x, y] = await centerOf(b, sel);
  await b.click(x, y);
};

let b = null, b2 = null, b3 = null;
try {
  // 等兩個伺服器都起來
  for (let i = 0; i < 80; i++) { try { await fetch(CLUB + '/api/catalog.js'); await fetch(POINT + '/api/state'); break; } catch { await sleep(150); } }
  // club：註冊一位會員、要一張去儲值的憑證
  const reg = await fetch(CLUB + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'amy@example.com', name: '小甲', password: 'password123' }) });
  const session = reg.headers.getSetCookie()[0].split(';')[0];
  const passUrl = async () => (await (await fetch(CLUB + '/api/fan/point-pass', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: session, origin: CLUB }, body: '{}' })).json()).url;
  const url = await passUrl();
  ok('club 給的網址是 point 的、憑證在 # 後面', url.startsWith(POINT + '/#t='), url);

  b = await open({ url, width: 1280, height: 900, dpr: SHOTS ? 2 : 1, wait: 600, init: INIT });
  ok('打開之後網址列的憑證馬上清掉', await until(b, `return location.hash === '' && !location.href.includes('#t=')`), await b.run('return location.href'));
  ok('換成登入：上方是自己的名字與餘額', await until(b, `return document.querySelector('#me')?.textContent.includes('小甲') && document.querySelector('#me b')?.textContent === '0'`), await b.run(`return document.querySelector('#me')?.textContent`));
  ok('頁面上沒有任何 club、影視站的字樣，也沒有連到別的網站的連結（FR-008）', await b.run(`return !/club|影視|OO/i.test(document.body.innerText + document.title) && ![...document.querySelectorAll('a[href]')].some((a) => new URL(a.href).origin !== location.origin)`), await b.run('return document.title + " | " + document.body.innerText.slice(0, 200)'));
  ok('上方的站名是中性的「點數儲值」', await b.run(`return document.querySelector('.pt-top__brand').textContent === '點數儲值' && document.title === '點數儲值'`));
  ok('開發模式有黃色提示：假地址、不要轉帳', await b.run(`return !document.querySelector('#dev-note').hidden`));
  ok('預設選 1,000 點、穩定幣、USDT、BNB Chain', await b.run(`return document.querySelector('.pack.is-on')?.dataset.pack === 'p1000' && document.querySelector('.methods .seg__item.is-on')?.dataset.group === 'crypto' && document.querySelector('.coin .seg__item.is-on')?.dataset.token === 'USDT' && document.querySelector('.chain.is-on')?.dataset.chain === 'bsc'`));
  ok('付款方式四個：穩定幣、美元、新台幣、人民幣', await b.run(`return [...document.querySelectorAll('.methods [data-group]')].map((x) => x.textContent).join()`) === '穩定幣,美元,新台幣,人民幣');
  ok('四條鏈都在、順序是 TRON、BNB Chain、Solana、Ethereum', await b.run(`return [...document.querySelectorAll('.chain')].map((c) => c.dataset.chain).join()`) === 'tron,bsc,sol,eth');

  // 切到新台幣：價格換成 NT$、下面那一塊換成「新台幣付款 尚未開放」、按鈕寫「尚未開放」不能按；再切回穩定幣
  await press(b, '[data-group="NTD"]');
  ok('切到新台幣：點數包價格換成 NT$、寫尚未開放、按鈕不能按', await until(b, `return document.querySelector('.pack.is-on [data-pack-price]').textContent.includes('NT$300') && document.querySelector('.fiat')?.textContent.includes('尚未開放') && document.querySelector('#create').disabled && document.querySelector('#create').textContent === '尚未開放'`), await b.run(`return [document.querySelector('.pack.is-on')?.textContent, document.querySelector('#panel')?.textContent, document.querySelector('#create')?.textContent]`));
  if (SHOTS) { await sleep(500); await b.shot(PREVIEW + '業主版-儲值頁-付款方式-新台幣-電腦.png'); }
  await press(b, '[data-group="crypto"]');
  ok('切回穩定幣：四條鏈回來', await until(b, `return document.querySelectorAll('.chain').length === 4 && !document.querySelector('#create').disabled`));
  const blob0 = await b.run(`return getComputedStyle(document.querySelector('.coin .seg__blob')).translate`);
  await press(b, '[data-token="USDC"]');
  await sleep(450);
  ok('切到 USDC：TRON 不能選、寫「不收 USDC」', await b.run(`const t = document.querySelector('[data-chain="tron"]'); return t.disabled && t.textContent.includes('不收 USDC')`));
  ok('切換鈕的底色滑到 USDC（不是瞬間換）', (await b.run(`return getComputedStyle(document.querySelector('.coin .seg__blob')).translate`)) !== blob0 && /translate/.test(await b.run(`return getComputedStyle(document.querySelector('.coin .seg__blob')).transitionProperty`)));
  await press(b, '[data-chain="tron"]');
  ok('按不能選的 TRON 沒有反應', await b.run(`return document.querySelector('.chain.is-on')?.dataset.chain`) === 'bsc');
  await press(b, '[data-token="USDT"]');
  await press(b, '[data-chain="tron"]');
  await press(b, '[data-pack="p5000"]');
  await sleep(300);
  ok('選 5,000 點、TRON：下面寫得到 5,300 點、約 50 USDT · TRON', await b.run(`return document.querySelector('#sum-get').textContent.includes('5,300') && document.querySelector('#sum-pay').textContent.includes('50') && document.querySelector('#sum-pay').textContent.includes('TRON')`), await b.run(`return document.querySelector('.sum').textContent`));
  if (SHOTS) await b.shot(PREVIEW + '業主版-儲值頁-選點數包-電腦.png');

  // 建立訂單：按鈕擴張成付款卡片（錄下過場的每一格）
  if (SHOTS) await b.castStart();
  await press(b, '#create');
  ok('建立訂單 → 付款畫面', await until(b, `return document.querySelector('h1')?.textContent === '付款'`));
  await sleep(500);
  const frames = SHOTS ? await b.castStop() : [];
  const vt = await b.run('return window.__vt.at(-1)');
  ok('過場：按下的「建立訂單」擴張成付款卡片（前後都叫 pay）', !vt || (vt.before.join() === 'button.btn' && vt.after.join() === 'section.pay'), vt);
  const shown = await b.run(`return { amount: document.querySelector('.pay__amt').textContent, addr: document.querySelector('.addr').textContent, id: document.querySelector('.pay__foot span').textContent.replace('訂單 ', ''), left: document.querySelector('#left')?.textContent }`);
  ok('付款卡片：精確金額（50.xxxx USDT）、TRON 的收款地址、訂單號、倒數', /^50\.\d{4}USDT$/.test(shown.amount) && shown.addr.startsWith('T') && /^P[0-9A-Z]{12}$/.test(shown.id) && /^(29|30):\d\d$/.test(shown.left), shown);
  ok('地址前 6 碼、後 6 碼加粗', await b.run(`const bs = document.querySelectorAll('.addr b'); return bs.length === 2 && bs[0].textContent.length === 6 && bs[1].textContent.length === 6`));
  if (SHOTS) {
    frames.forEach((f, i) => writeFileSync(join(tmp, `cast-create-${String(i).padStart(2, '0')}.png`), Buffer.from(f.data, 'base64')));
    console.log(`　（建立訂單的過場錄了 ${frames.length} 格：${tmp}/cast-create-*.png）`);
  }

  // 假鏈：照金額轉入、0 次確認 → 畫面變「等確認」
  const amount4 = Math.round(Number(shown.amount.replace('USDT', '')) * 10000);
  const tok = CHAINS.tron.tokens.USDT;
  const addr = await b.run(`return document.querySelector('[data-copy^="T"]').dataset.copy`);
  fake.add({ chain: 'tron', tx: 'FAKEUI' + shown.id, contract: tok.contract, to: addr, raw: rawOf(amount4, tok.decimals), at: Date.now() });
  ok('看到轉帳：進度的第二格亮起來，寫目前幾次確認', await until(b, `const t = document.querySelectorAll('.tr'); return t[0]?.classList.contains('is-done') && t[1]?.classList.contains('is-now') && t[1].textContent.includes('目前 0 次')`, 10000), await b.run(`return document.querySelector('#track')?.textContent`));
  if (SHOTS) await b.shot(PREVIEW + '業主版-儲值頁-付款-等確認-電腦.png');
  fake.confirm('tron', 'FAKEUI' + shown.id, 25, true);
  ok('確認夠了 → 已入點，上方的餘額換成 5,300', await until(b, `return document.querySelector('h1')?.textContent === '已入點' && document.querySelector('#me b')?.textContent === '5,300'`, 10000), await b.run(`return [document.querySelector('h1')?.textContent, document.querySelector('#me b')?.textContent]`));
  const vt2 = await b.run('return window.__vt.at(-1)');
  ok('過場：付款卡片變成「已入點」那一塊（前後都叫 pay）', !vt2 || (vt2.before.join() === 'section.pay' && vt2.after.join() === 'section.done'), vt2);
  ok('已入點：+5,300 點、餘額 0 → 5,300', await b.run(`return document.querySelector('.done__num').textContent.includes('+5,300') && document.querySelector('.done__was').textContent.includes('0 → 5,300')`));
  if (SHOTS) { await sleep(700); await b.shot(PREVIEW + '業主版-儲值頁-已入點-電腦.png'); }
  const wallet = await (await fetch(CLUB + '/api/fan/wallet', { headers: { cookie: session } })).json();
  ok('club 的帳本：一筆「儲值」+5,300', wallet.balance === 5300 && wallet.ledger.items[0].kind === 'topup' && wallet.ledger.items[0].delta === 5300, wallet);

  // 重新整理：不用再帶憑證，紀錄裡有這一筆
  await b.run('location.reload()');
  ok('重新整理：還是登入的，紀錄裡有剛才那一筆（已入點）', await until(b, `return [...document.querySelectorAll('.ord')].some((o) => o.textContent.includes('5,300 點') && o.textContent.includes('已入點'))`));

  // 用過的憑證連結在另一個瀏覽器打開：不能登入
  b2 = await open({ url, width: 390, height: 844, wait: 600, init: INIT });
  ok('用過的連結：說明「已經用過或過期」、怎麼儲值、全部的付款方式，沒有任何連結', await until(b2, `return document.querySelector('.pt__lead')?.textContent.includes('已經用過或過期') && !!document.querySelector('.how') && document.querySelectorAll('.mlist li').length === 4 && !document.querySelector('#app a')`), await b2.run(`return document.querySelector('#app')?.textContent`));
  if (SHOTS) { await sleep(300); await b2.shot(PREVIEW + '業主版-儲值頁-直接打開-手機.png'); }
  b2.close(); b2 = null;

  // 手機：付款畫面
  if (SHOTS) {
    b2 = await open({ url: await passUrl(), width: 390, height: 844, dpr: 2, wait: 600, init: INIT });
    await until(b2, `return !!document.querySelector('#create')`);
    await press(b2, '#create');
    await until(b2, `return document.querySelector('h1')?.textContent === '付款'`);
    await sleep(600);
    await b2.shot(PREVIEW + '業主版-儲值頁-付款-手機.png');
    b2.close(); b2 = null;
  }

  /* ---------- club「我的點數」的「儲值」按鈕（P3）：真的按下去，帶著憑證到 point，直接是登入的 ---------- */
  b3 = await open({ url: CLUB + '/wallet.html', width: 1280, height: 900, dpr: SHOTS ? 2 : 1, wait: 600, init: INIT });
  await b3.run(`await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'amy@example.com', password: 'password123' }) }); location.reload();`).catch(() => {});
  ok('club「我的點數」：有「儲值」按鈕，說明寫可以用 USDT 或 USDC 儲值', await until(b3, `return !!document.querySelector('#wallet-topup') && document.querySelector('.wallet__note').textContent.includes('USDT')`), await b3.run(`return document.querySelector('#wallet')?.textContent`));
  ok('club「我的點數」：紀錄裡那一筆寫「儲值」', await until(b3, `return [...document.querySelectorAll('.led__what')].some((x) => x.textContent.startsWith('儲值'))`), await b3.run(`return [...document.querySelectorAll('.led__what')].map((x) => x.textContent)`));
  if (SHOTS) await b3.shot(PREVIEW + '業主版-我的點數-儲值按鈕.png');
  await press(b3, '#wallet-topup');
  ok('按「儲值」→ 到 point，網址列沒有憑證，直接是登入的（小甲、5,300 點）', await until(b3, `return location.origin === ${JSON.stringify(POINT)} && location.hash === '' && document.querySelector('#me b')?.textContent === '5,300'`, 10000), await b3.run('return [location.href, document.querySelector("#me")?.textContent]'));
  b3.close(); b3 = null;

  /* ---------- 管理端「會員制度 → 儲值」（P3）：真的按「處理 → 確認入點」 ---------- */
  // 做一張「要業主處理」的訂單（逾時才付）與一筆配不上的轉入。逾時要等 30 分鐘，這裡直接改資料庫模擬（規則本身在 point-api 檢查）
  const pjar = (await (await fetch(POINT + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: POINT }, body: JSON.stringify({ token: (await passUrl()).split('#t=')[1] }) })).headers.getSetCookie()[0]).split(';')[0];
  const mk = async (chain) => (await (await fetch(POINT + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: POINT, cookie: pjar }, body: JSON.stringify({ pack: 'p1000', chain, token: 'USDT', idem: 'ui-' + chain + '-' + Date.now() }) })).json()).order;
  const late = await mk('eth'), other = await mk('bsc');
  const pdb = openD1(join(tmp, 'point.sqlite'));
  await pdb.prepare("UPDATE orders SET status = 'manual', tx = '0xLATEUI000000000000', note = '逾時才付款，請業主確認' WHERE id = ?").bind(late.id).run();
  fake.add({ chain: 'bsc', tx: 'STRAYUI' + other.id, contract: CHAINS.bsc.tokens.USDT.contract, to: DEV_RECEIVE.bsc, raw: rawOf(123456, 18), at: Date.now(), confirmations: 99 });
  await sleep(1500);   // 等一輪對帳把那筆配不上的轉入記下來
  b3 = await open({ url: CLUB + '/admin.html', width: 1280, height: 900, dpr: SHOTS ? 2 : 1, wait: 600, init: INIT });
  await b3.run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '管理密碼' }) }); location.hash = '#/club'; location.reload();`).catch(() => {});
  ok('管理端：會員制度多一個「儲值」分頁', await until(b3, `return !!document.querySelector('[data-name="club-tab"] [data-value="point"]')`, 10000));
  await press(b3, '[data-name="club-tab"] [data-value="point"]');
  ok('儲值分頁：要處理的有那張逾時的訂單與那筆配不上的轉入', await until(b3, `return !!document.querySelector('[data-pt-order="${late.id}"]') && document.querySelectorAll('[data-pt-transfer]').length === 1`, 10000), await b3.run(`return document.querySelector('#view')?.textContent.slice(0, 400)`));
  ok('儲值分頁：點數包三個、收款地址四條鏈、最近的訂單', await b3.run(`return document.querySelectorAll('#pt-packs [data-pk]').length === 3 && document.querySelectorAll('.pt-addr').length === 4 && document.querySelectorAll('[data-pt-order]').length >= 3`));
  await press(b3, `[data-club="pt-open:o:${late.id}"]`);
  ok('按「處理」：展開原因欄，游標在裡面', await until(b3, `return !document.querySelector('[data-pt-fold="o:${late.id}"]').classList.contains('is-closed') && document.activeElement === document.querySelector('[data-pt-note="o:${late.id}"]')`));
  await b3.run(`document.activeElement.value = '已在瀏覽器核對交易'`);
  if (SHOTS) { await sleep(500); await b3.run(`document.querySelector('.toast')?.remove()`); await b3.shot(PREVIEW + '業主版-管理端-儲值.png'); }
  await press(b3, `[data-club="pt-approve:${late.id}"]`);
  ok('第一下：按鈕變紅、提示「再按一次」，還沒入點', await b3.run(`return document.querySelector('[data-club="pt-approve:${late.id}"]').classList.contains('danger-confirm') && document.querySelector('.toast')?.textContent.includes('再按一次')`));
  await press(b3, `[data-club="pt-approve:${late.id}"]`);
  ok('第二下：入點，那張訂單從要處理的清單拿掉', await until(b3, `return document.querySelector('.toast')?.textContent.includes('入 1,000 點') && !document.querySelector('[data-pt-fold="o:${late.id}"]')`, 10000), await b3.run(`return document.querySelector('.toast')?.textContent`));
  const w2 = await (await fetch(CLUB + '/api/fan/wallet', { headers: { cookie: session } })).json();
  ok('club 的帳本：多一筆 +1,000「儲值」，餘額 6,300', w2.balance === 6300 && w2.ledger.items[0].kind === 'topup' && w2.ledger.items[0].ref === late.id, [w2.balance, w2.ledger.items[0]]);
  ok('管理端頁面沒有程式錯誤', b3.errors.length === 0, b3.errors);
  b3.close(); b3 = null;

  ok('整個過程沒有被 CSP 擋掉的東西', (await b.run('return window.__csp')).length === 0, await b.run('return window.__csp'));
  ok('整個過程頁面沒有程式錯誤', b.errors.length === 0, b.errors);
  const page = await fetch(POINT + '/');
  ok('網頁本身也帶安全標頭（CSP、不准被嵌入）', /frame-ancestors 'none'/.test(page.headers.get('content-security-policy') || '') && page.headers.get('x-frame-options') === 'DENY');
} catch (e) {
  fail++;
  console.log('✗ 檢查本身出錯：', e.stack || e.message);
} finally {
  if (b) b.close();
  if (b2) b2.close();
  if (b3) b3.close();
  procs.forEach((p) => p.kill('SIGKILL'));
  if (!SHOTS) rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `儲值頁畫面：${fail} 項沒通過（共 ${pass + fail} 項）` : `儲值頁畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
