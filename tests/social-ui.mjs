// 社群互動的畫面檢查（業主版-FR-018）：用真的瀏覽器、真的滑鼠走一遍
//   創作者頁的貼文：心情反應（表情面板、跟著按、最多三種）、留言、回覆、GIF 面板（搜尋、收藏、選一張）、⋯ 裡的刪除
//   播放頁的留言；直播聊天室：反應、回覆的引用、GIF、飄 emoji；管理端的「社群」；手機寬度的面板
// 用法：node tests/social-ui.mjs           （加 --shots 會把畫面存到 Docs/preview/；加 --frames 資料夾 會把面板打開、留言送出的過場每一格存起來）
// 做法和 tests/pay-ui.mjs 一樣：開一台開發伺服器（暫時的資料庫與模擬的 R2；STREAM_FAKE=1：綁好的直播都當成正在播），
//       用 tools/club-seed.mjs 放示範資料，業主與創作者的動作從這裡送。不連網路、不碰 Cloudflare、不出聲（瀏覽器是靜音的，也不按播放）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const tmp = mkdtempSync(join(tmpdir(), 'oo-social-ui-'));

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

// 站內 GIF 庫放三張：用網站的示範圖（WebP，站內 GIF 庫也收 WebP），截圖裡看得到東西
const PICS = [['v01', '開心 哈哈 漁港'], ['v04', '難過 哭哭 雲海'], ['v05', '下雪 冬天']].map(([f, tags]) => [new Uint8Array(readFileSync(fileURLToPath(new URL(`../site/media/${f}.webp`, import.meta.url)))), tags]);

let b = null;
try {
  const demo = await seed({ site: BASE, password: PASSWORD });
  const boss = person(BASE), maker = person(BASE);
  await boss('POST', '/api/admin/login', { password: PASSWORD });
  await maker('POST', '/api/auth/login', { email: DEMO.creator.email, password: DEMO.password });
  for (const [bytes, tags] of PICS) {
    const r = await boss('PUT', '/api/admin/social/gif?tags=' + encodeURIComponent(tags), bytes, { 'content-type': 'image/webp' });
    if (r.status !== 200) throw new Error('放不了 GIF：' + r.text);
  }
  const post = (await maker('POST', '/api/creator/posts', { body: '新的一集剪好了，這週五晚上見！' })).data.post;
  if (!post) throw new Error('發不了貼文');
  const P = 'post:' + post.id;

  b = await open({ url: BASE + '/', width: 1442, height: shots ? 1400 : 900, dpr: shots ? 2 : 1, wait: 1500 });
  const run = (js) => b.run(js);
  const goto = async (path) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(1300); };
  const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 頁面換到一半 */ } await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const press = async (sel) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); return true; };
  // 點面板裡的東西：面板是浮在上面的（position: fixed），不捲動，直接點它現在的位置
  const tap = async (sel) => { const c = await run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`); if (!c) return false; await b.click(c[0], c[1]); return true; };
  const text = (sel) => run(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null;`);
  const typeIn = (sel, value) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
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
  const popIn = () => run(`const p = document.querySelector('.sx-pop'); if (!p) return null; const r = p.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight, kind: p.className };`);
  if (shots) mkdirSync(PREVIEW, { recursive: true });

  console.log('\n創作者頁的貼文：心情反應');
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  const bar = `[data-sx-bar="${P}"]`;
  ok('貼文下面一列：😊＋ 與「留言」（還沒有人按、還沒有留言）', await until(`document.querySelector('${bar} [data-sx-pick]') && document.querySelector('${bar} [data-sx-talk]')`) && !(await run(`return !!document.querySelector('${bar} .sx-chip');`)), await text(bar));
  await record('emoji-open', () => press(`${bar} [data-sx-pick]`), 700);
  const pop = await popIn();
  ok('按 😊＋：表情面板從按鈕長出來，整個在畫面裡；最上面一排是最常用的 6 個', await until(`document.querySelector('.sx-pop--emoji')`) && pop && pop.l >= 0 && pop.t >= 0 && pop.r <= pop.w && pop.b <= pop.h && (await run(`return document.querySelectorAll('.sx-emo__quick .sx-e').length;`)) === 6, pop);
  if (shots) await b.shot(join(PREVIEW, '業主版-社群-表情面板.png'));
  await tap('.sx-emo__quick [data-sx-e="👍"]');
  ok('選 👍：面板收起來，貼文下面多一顆「👍 1」，標成我按的', await until(`!document.querySelector('.sx-pop') && document.querySelector('${bar} .sx-chip.is-mine[data-e="👍"]')?.textContent.includes('1')`), await text(bar));
  ok('後台也記著（重新問一次創作者頁：👍 1、我按了）', (await run(`const r = await (await fetch('/api/creators/${demo.creatorId}')).json(); const p = r.posts.items.find((x) => x.id === '${post.id}'); return JSON.stringify(p.rx);`)) === JSON.stringify({ counts: [['👍', 1]], mine: ['👍'] }));
  await maker('PUT', '/api/social/react', { target: P, emoji: '🔥', on: true });
  await goto('/creator.html?id=' + demo.creatorId);
  ok('創作者按了 🔥：重新進來看到 👍 1、🔥 1（照先按的排）', await until(`[...document.querySelectorAll('${bar} .sx-chip')].map((c) => c.dataset.e).join() === '👍,🔥'`), await text(bar));
  await press(`${bar} .sx-chip[data-e="🔥"]`);
  ok('點別人的 🔥：跟著按，變成 2、標成我按的', await until(`document.querySelector('${bar} .sx-chip.is-mine[data-e="🔥"] .sx-chip__n')?.textContent === '2'`), await text(bar));
  await press(`${bar} .sx-chip[data-e="👍"]`);
  ok('再點我按過的 👍：拿掉（只有我按的，那一顆不見）', await until(`!document.querySelector('${bar} .sx-chip[data-e="👍"]')`), await text(bar));
  for (const e of ['😂', '😮']) { await press(`${bar} [data-sx-pick]`); await until(`document.querySelector('.sx-pop--emoji')`); await tap(`.sx-emo__quick [data-sx-e="${e}"]`); await until(`!document.querySelector('.sx-pop')`); await b.sleep(400); }
  await press(`${bar} [data-sx-pick]`);
  await until(`document.querySelector('.sx-pop--emoji')`);
  ok('面板裡我已經按的三個亮著', (await run(`return [...document.querySelectorAll('.sx-emo__quick .sx-e.is-on')].map((x) => x.dataset.sxE).sort().join();`)) === ['🔥', '😂', '😮'].sort().join(), await run(`return [...document.querySelectorAll('.sx-e.is-on')].map((x) => x.dataset.sxE);`));
  await tap('.sx-emo__quick [data-sx-e="😢"]');
  ok('第四種：畫面說「最多 3 種」，沒有加上去', await until(`document.querySelector('.toast')?.textContent.includes('最多 3 種')`) && !(await run(`return !!document.querySelector('${bar} .sx-chip[data-e="😢"]');`)), await text('.toast'));

  console.log('\n創作者頁的貼文：留言、回覆、GIF');
  await record('talk-open', () => press(`${bar} [data-sx-talk]`), 900);
  const thread = `[data-sx-thread="${P}"]`;
  ok('按「留言」：在貼文下面展開留言串，有輸入框；還沒有人留言', await until(`document.querySelector('${thread} .sx-form')`) && (await text(`${thread} .sx-note--first`)).includes('第一個'), await text(thread));
  await typeIn(`${thread} [data-sx-text="${P}"]`, '好期待！\n這週五見');
  ok('打了字：「留言」按得下去', await run(`return !document.querySelector('${thread} .sx-form .sx-send').disabled;`));
  await record('comment-send', () => press(`${thread} .sx-form .sx-send`), 1200);
  ok('送出：出現在最上面，名字、內容（換行留著）；輸入框清空；「留言」旁邊變成 1', await until(`document.querySelector('${thread} .sx-c .sx-c__body')?.textContent === '好期待！\\n這週五見'`) && (await run(`return document.querySelector('${thread} [data-sx-text]').value;`)) === '' && (await text(`[data-sx-talk="${P}"] .sx-talk__n`)) === '1', await text(thread));
  const cid = await run(`return document.querySelector('${thread} .sx-c').dataset.sxC;`);
  await press(`${thread} [data-sx-reply="${cid}"]`);
  ok('按「回覆」：那一則下面出現回覆的輸入框，寫著回覆誰', await until(`document.querySelector('${thread} .sx-form--reply textarea')?.placeholder.includes('小明')`));
  await typeIn(`${thread} .sx-form--reply textarea`, '自己回自己');
  await b.sleep(10500);   // 同一個人兩則之間要隔 10 秒
  await press(`${thread} .sx-form--reply .sx-send`);
  ok('送出回覆：回覆打開著，看得到剛才那一則；按鈕寫「收起回覆」', await until(`document.querySelector('${thread} .sx-replies .sx-c__body')?.textContent === '自己回自己'`) && (await text(`${thread} [data-sx-replies="${cid}"]`)).includes('收起'), await text(thread));
  await press(`${thread} [data-sx-gifbtn="${P}"]`);
  ok('按 GIF：GIF 面板打開，站內的三張；下面寫「站內的 GIF」', await until(`document.querySelectorAll('.sx-pop--gif .sx-cell:not(.is-skel)').length === 3`) && (await text('.sx-pop--gif .sx-gifs__foot')).includes('站內'), await text('.sx-pop--gif'));
  if (shots) await b.shot(join(PREVIEW, '業主版-社群-GIF面板.png'));
  await run(`const i = document.querySelector('.sx-pop--gif [data-sx-gq]'); i.value = '開心'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  ok('搜尋「開心」：只剩一張；分頁的名字換成「搜尋」', await until(`document.querySelectorAll('.sx-pop--gif .sx-cell:not(.is-skel)').length === 1`) && (await text('.sx-gifs__tabs .seg__item[data-value="trending"]')) === '搜尋');
  await tap('.sx-pop--gif [data-sx-star="0"]');
  ok('按星星：收進「收藏」', await until(`document.querySelector('.sx-pop--gif [data-sx-star="0"].is-on')`) && await until(`document.querySelector('.toast')?.textContent.includes('收藏')`));
  await tap('.sx-gifs__tabs .seg__item[data-value="saved"]');
  ok('「收藏」分頁：有剛才那一張', await until(`document.querySelectorAll('.sx-pop--gif .sx-cell:not(.is-skel)').length === 1 && document.querySelector('.sx-gifs__tabs .seg__item.is-on')?.dataset.value === 'saved'`));
  await tap('.sx-pop--gif [data-sx-g="0"]');
  ok('選那一張：面板收起來，輸入框上面出現這張 GIF（可以拿掉）', await until(`!document.querySelector('.sx-pop') && document.querySelector('${thread} .sx-form:not(.sx-form--reply) .sx-form__gif .sx-gif img')`) && !(await run(`return document.querySelector('${thread} .sx-form:not(.sx-form--reply) .sx-send').disabled;`)));
  await b.sleep(10500);   // 同一個人兩則之間要隔 10 秒
  await press(`${thread} .sx-form:not(.sx-form--reply) .sx-send`);
  ok('只有 GIF 也送得出去：最上面那一則是這張 GIF', await until(`document.querySelector('${thread} .sx-list > .sx-c .sx-c__gif img')`), await text(thread));
  ok('留言數變成 3（含回覆）', (await text(`[data-sx-talk="${P}"] .sx-talk__n`)) === '3' && (await text(`${thread} .sx-head h3 span`)) === '3', await text(`${thread} .sx-head`));
  const gid = await run(`return document.querySelector('${thread} .sx-list > .sx-c').dataset.sxC;`);
  await press(`${thread} [data-sx-more="${gid}"]`);
  ok('按 ⋯：自己的留言只有「刪除」', await until(`document.querySelector('.sx-pop--menu')`) && (await run(`return [...document.querySelectorAll('.sx-menu__item')].map((x) => x.textContent.trim()).join();`)) === '刪除');
  await tap('.sx-menu__item');
  ok('按一次：寫「再按一次刪除」，還沒刪', await until(`document.querySelector('.sx-menu__item.is-armed')?.textContent.includes('再按一次')`) && !!(await run(`return !!document.querySelector('[data-sx-c="${gid}"]');`)));
  await tap('.sx-menu__item');
  ok('再按一次：那一則淡掉不見，留言數回到 2', await until(`!document.querySelector('[data-sx-c="${gid}"]')`) && await until(`document.querySelector('[data-sx-talk="${P}"] .sx-talk__n')?.textContent === '2'`), await text(`[data-sx-talk="${P}"]`));
  // 創作者置頂、按愛心（從這裡送），重新進來看
  await maker('PUT', `/api/social/comments/${cid}/pin`, { on: true });
  await maker('PUT', `/api/social/comments/${cid}/heart`, { on: true });
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('${bar} [data-sx-talk]')`);
  await press(`${bar} [data-sx-talk]`);
  ok('重新進來打開留言：置頂的在最上面，「創作者按了愛心」看得到', await until(`document.querySelector('${thread} .sx-c.is-pinned .sx-c__heart')`) && (await text(`${thread} .sx-c__pin`)).includes('置頂'), await text(thread));
  if (shots) { await center(thread); await b.sleep(300); await b.shot(join(PREVIEW, '業主版-社群-貼文留言.png')); }

  console.log('\n播放頁的留言');
  await goto('/watch.html?v=' + demo.videos.a01);
  const VA = 'video:' + demo.videos.a01;
  ok('播放頁有「留言」一段，有輸入框', await until(`document.querySelector('#comments [data-sx-thread="${VA}"] .sx-form')`), await text('#comments'));
  await typeIn(`[data-sx-text="${VA}"]`, '這個漁港好美');
  await b.sleep(10500);
  await press(`[data-sx-thread="${VA}"] .sx-send`);
  ok('留言送出', await until(`document.querySelector('[data-sx-thread="${VA}"] .sx-c__body')?.textContent === '這個漁港好美'`));
  await maker('POST', '/api/social/comments', { on: VA, body: '謝謝！那天五點就到了' });
  await goto('/watch.html?v=' + demo.videos.a01);
  ok('兩則以上：出現「熱門／最新」；創作者的那一則標著「創作者」', await until(`document.querySelector('[data-sx-thread="${VA}"] .sx-sort')`) && await until(`document.querySelector('[data-sx-thread="${VA}"] .sx-tag')?.textContent === '創作者'`), await text('#comments'));

  console.log('\n直播聊天室：反應、回覆、GIF、飄 emoji');
  const makerId = (await boss('GET', '/api/admin/state')).data.members.find((m) => m.email === DEMO.creator.email).id;
  let r = await boss('PUT', `/api/admin/members/${makerId}/live`, { inputId: '2'.repeat(32), title: '卡拉的直播' });
  if (r.status !== 200) throw new Error('綁不了直播：' + r.text);
  const liveId = r.data.members.find((m) => m.id === makerId).live.id;
  await goto('/live.html?id=' + liveId);
  // 業主版-FR-023：輸入框旁邊只留表情；GIF、飄 emoji 收進「＋」裡（先按「＋」再按）
  const plus = async (sel) => { await press('#chat-plus'); await until(`document.querySelector('#chat-more.is-open')`); await b.sleep(300); return press(sel); };
  ok('聊天室連上了：輸入框旁邊有表情，「＋」裡有 GIF、飄 emoji', await until(`document.querySelector('#chat-form > #chat-emo') && document.querySelector('#chat-more #chat-gif') && document.querySelector('#chat-more #chat-burst')`, 12000), await text('#chat-form'));
  await typeIn('#chat-input', '晚安～');
  await press('#chat-send');
  ok('發一則', await until(`[...document.querySelectorAll('#chat-list .msg__text')].some((x) => x.textContent === '晚安～')`, 6000));
  const mid = await run(`return [...document.querySelectorAll('#chat-list .msg')].find((m) => m.querySelector('.msg__text')?.textContent === '晚安～').dataset.mid;`);
  const row = `#chat-list .msg[data-mid="${mid}"]`;
  const rc = await center(row);
  await b.move(rc[0], rc[1]);
  ok('滑鼠移到訊息上：右上角出現「反應、回覆」', await until(`getComputedStyle(document.querySelector('${row} .msg__acts')).opacity === '1'`));
  await tap(`${row} [data-msg-rx]`);
  await until(`document.querySelector('.sx-pop--emoji')`);
  await tap('.sx-emo__quick [data-sx-e="😂"]');
  ok('選 😂：訊息下面多一顆「😂 1」（我按的）', await until(`document.querySelector('${row} .msg__rx .sx-chip.is-mine[data-e="😂"]')?.textContent.includes('1')`), await text(`${row} .msg__rx`));
  await b.sleep(700);
  ok('聊天室送回來的也是 😂 1（合起來送的那一次）', (await text(`${row} .msg__rx .sx-chip__n`)) === '1');
  await b.move(rc[0], rc[1]);
  await tap(`${row} [data-msg-re]`);
  ok('按「回覆」：輸入框上面出現「回覆 小明：晚安～」', await until(`document.querySelector('#chat-reply')?.textContent.includes('晚安～')`), await text('#chat-reply'));
  await b.sleep(2100);
  await typeIn('#chat-input', '回自己一句');
  await press('#chat-send');
  ok('送出：那一則上面有一行引用（小明 晚安～），回覆那一條收起來', await until(`[...document.querySelectorAll('#chat-list .msg')].some((m) => m.querySelector('.msg__text')?.textContent === '回自己一句' && m.querySelector('.msg__re')?.textContent.includes('晚安～'))`) && await until(`!document.querySelector('#chat-reply')`));
  await b.sleep(2100);
  await plus('#chat-gif');
  await until(`document.querySelectorAll('.sx-pop--gif .sx-cell:not(.is-skel)').length >= 1`);
  await tap('.sx-pop--gif [data-sx-g="0"]');
  ok('GIF：選了直接送出，聊天室多一則 GIF', await until(`document.querySelector('#chat-list .msg .sx-gif img')`, 6000));
  await b.sleep(500);
  await plus('#chat-burst');
  ok('飄 emoji：按了出現一排表情', await until(`document.querySelector('.sx-pop--tray')`) && (await run(`return document.querySelectorAll('.sx-tray .sx-e').length;`)) >= 3);
  await record('burst', async () => { await tap('.sx-tray [data-sx-e="❤️"]'); await tap('.sx-tray [data-sx-e="❤️"]'); }, 600);
  ok('按 ❤️：播放區右下角往上飄（面板還開著，可以一直按）', await until(`document.querySelectorAll('#stage .sx-fly__e').length >= 1`, 2000) && !!(await run(`return !!document.querySelector('.sx-pop--tray');`)));
  if (shots) await b.shot(join(PREVIEW, '業主版-社群-直播聊天室.png'));
  await b.key('Escape');
  ok('按 Esc：面板收起來', await until(`!document.querySelector('.sx-pop')`));

  console.log('\n管理端的「社群」');
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); return true;`);
  await goto('/admin.html#/social');
  ok('側欄有「社群」，打開是四個開關、GIF 從哪裡找、站內 GIF 庫（三張）、最近的留言', await until(`document.querySelectorAll('[data-soc-sw]').length === 6 && document.querySelectorAll('.socgif').length === 3 && document.querySelectorAll('.soccm').length >= 3`, 10000) && !!(await run(`return !!document.querySelector('#side [data-view="social"].is-on');`)), await run(`return document.querySelector('#view')?.innerText.slice(0, 300);`));
  if (shots) await b.shot(join(PREVIEW, '業主版-管理端-社群.png'));
  await press('[data-soc-sw="gif"]');
  ok('關掉 GIF：開關變成關的，「儲存社群的設定」按得下去', await until(`document.querySelector('[data-soc-sw="gif"]').getAttribute('aria-checked') === 'false' && !document.querySelector('[data-soc="save:x"]').disabled`));
  await press('[data-soc="save:x"]');
  // 按下去的那一刻按鈕就先停用（不讓連按）；要等畫面換成「都存好了」才是真的存好
  const saved = () => until(`document.querySelector('[data-soc="save:x"]')?.disabled && [...document.querySelectorAll('#view .club__text')].some((x) => x.textContent === '都存好了')`);
  ok('存好：網站的片庫清單說 GIF 關掉了', await saved() && (await run(`const t = await (await fetch('/api/catalog.js')).text(); return JSON.parse(t.replace(/^window\\.OO_CATALOG = /, '').replace(/;\\s*$/, '')).social.on.gif;`)) === false);
  await press('[data-soc-sw="gif"]');
  ok('再打開 GIF：開關變成開的，「儲存」按得下去', await until(`document.querySelector('[data-soc-sw="gif"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('[data-soc="save:x"]')?.disabled`), await run(`return [document.querySelector('[data-soc-sw="gif"]')?.getAttribute('aria-checked'), document.querySelector('[data-soc="save:x"]')?.disabled];`));
  await press('[data-soc="save:x"]');
  const back = await saved(), gifOn = await run(`const t = await (await fetch('/api/catalog.js')).text(); return JSON.parse(t.replace(/^window\\.OO_CATALOG = /, '').replace(/;\\s*$/, '')).social.on.gif;`);
  ok('存好：網站的 GIF 又開了', back && gifOn === true, { back, gifOn, text: await run(`return document.querySelector('#view .sform__acts')?.textContent;`) });

  console.log('\n手機寬度：面板從下面升起來');
  b.close();
  b = await open({ url: BASE + '/', width: 390, height: 844, wait: 1200 });
  ok('小明登入', (await login(DEMO.viewer.email)) === 200);
  await goto('/creator.html?id=' + demo.creatorId);
  await until(`document.querySelector('${bar} [data-sx-pick]')`);
  await press(`${bar} [data-sx-pick]`);
  const sheetUp = await until(`document.querySelector('.sx-pop.is-sheet')`);
  await b.sleep(500);
  const m = await popIn();
  ok('表情面板是貼著下緣的一張（左右滿版），沒有超出畫面', sheetUp && m && Math.round(m.l) === 0 && Math.round(m.r) === 390 && Math.round(m.b) <= 844 && (await run(`return document.documentElement.scrollWidth;`)) <= 390, m);
  if (shots) await b.shot(join(PREVIEW, '業主版-社群-手機表情面板.png'));
  ok('頁面上沒有程式錯誤', b.errors.length === 0, b.errors);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中斷：' + (e.stack || e.message));
} finally {
  if (b) b.close();
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n社群互動的畫面：${fail} 項沒通過（共 ${pass + fail} 項）` : `\n社群互動的畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
