#!/usr/bin/env node
/*
 * 業主版創作者教學影片（簡體中文字幕）：錄製（業主版-FR-025）
 * ------------------------------------------------------------
 * 用法：node tools/tutorial/record.mjs [輸出.mp4]
 *   預設輸出 Docs/教學影片/業主版-創作者教學-簡體中文.mp4（無聲）與 …-配樂.mp4（有背景音樂）
 * 做的事：
 *   1. 開一台這台電腦的示範網站（tools/tutorial/demo-server.mjs：新的資料庫、模擬的 R2、示範資料，不連 PikPak、不碰 Cloudflare）
 *   2. 用沒有視窗的瀏覽器（1280×720，1.5 倍 = 1920×1080）照下面的分鏡實際操作網站，邊做邊錄每一格
 *      畫面上疊簡體中文字幕、看得到的游標與點擊波紋（tools/tutorial/overlay.js，只在錄影的瀏覽器裡）
 *   3. 接成每秒 30 格、沒有聲音的 mp4（tools/tutorial/assemble.mjs）
 *   4. 照錄影時記下的時間軸編配樂，接成有背景音樂的版本（tools/tutorial/score.mjs）
 * 拍子（FR-025 第 8 節）：全片一個拍子，每分鐘 96 拍、一小節 2.5 秒。
 *   - 字幕換句、點擊、框起來，都停到最接近的那一拍才做（hold）；
 *   - 標題卡、承諾卡從小節線開始、長度是整數小節；卡片前後的剪接點都在小節線上；
 *   - 每張卡、每一場、每一次點擊在影片裡的秒數記在 frames/timeline.json，配樂照它編。
 * 網站的畫面是繁體字；字幕用簡體說明，按鈕名稱照畫面上的字寫（「」括起來）。
 * 站方的承諾只寫已經上線的；結算、自動對帳、通知等還沒做的不寫（FR-025 第 3 節）。
 * 工作資料（每一格的圖、示範網站的資料庫）在 .local/教學影片/，不進版本控管；不用了自己移到垃圾桶。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openRecorder } from './cdp.mjs';
import { startDemo } from './demo-server.mjs';
import { execFileSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = process.argv[2] || join(ROOT, 'Docs/教學影片/業主版-創作者教學-簡體中文.mp4');
const OUT_BGM = OUT.replace(/\.mp4$/i, '') + '-配樂.mp4';
const CARD = pathToFileURL(join(ROOT, 'tools/tutorial/card.html')).href;
const overlay = readFileSync(join(ROOT, 'tools/tutorial/overlay.js'), 'utf8');

const demo = await startDemo();
// 中途出錯也要把示範網站關掉
process.on('exit', () => demo.stop());
const B = demo.base;
const work = join(demo.dir, '錄影');
mkdirSync(work, { recursive: true });
console.log('示範網站', B, '工作資料夾', work);

// ---------- 示範用的封面與頭像（自己畫的，不用網站的示範圖，看起來才像另一位創作者）----------
async function makeArt() {
  const a = await openRecorder({ width: 1500, height: 500, dpr: 1 });
  const cover = `<body style="margin:0;width:1500px;height:500px;overflow:hidden;background:linear-gradient(120deg,#3b2a1e,#7a5234 45%,#c98f55);">
    ${Array.from({ length: 14 }, (_, i) => `<div style="position:absolute;left:${-200 + i * 130}px;top:-100px;width:60px;height:800px;transform:rotate(18deg);background:rgba(255,235,200,${0.03 + (i % 3) * 0.02})"></div>`).join('')}
    <div style="position:absolute;right:160px;top:120px;width:260px;height:260px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#f3d3a4,#b77a45 70%);box-shadow:0 30px 60px rgba(0,0,0,.35)"></div>
    <div style="position:absolute;right:120px;top:330px;width:420px;height:26px;border-radius:13px;background:#2a1c12;opacity:.55"></div></body>`;
  await a.goto('data:text/html;charset=utf-8,' + encodeURIComponent(cover), 600);
  await a.shot(join(work, 'cover.png'));
  await a.send('Emulation.setDeviceMetricsOverride', { width: 512, height: 512, deviceScaleFactor: 1, mobile: false });
  const avatar = `<body style="margin:0;width:512px;height:512px;display:grid;place-items:center;background:linear-gradient(135deg,#e9c48f,#a8693a);font:700 260px 'PingFang SC',sans-serif;color:#2b1d12">华</body>`;
  await a.goto('data:text/html;charset=utf-8,' + encodeURIComponent(avatar), 600);
  await a.shot(join(work, 'avatar.png'));
  a.close();
}
await makeArt();

// ---------- 錄影 ----------
const b = await openRecorder({ width: 1280, height: 720, dpr: 1.5, init: overlay });
const sleep = b.sleep;
const run = (js) => b.run(js);
const until = async (js, ms = 8000) => { for (let t = 0; t < ms; t += 150) { try { if (await run(`return !!(${js});`)) return true; } catch { /* 換頁中 */ } await sleep(150); } console.log('  ⚠ 等不到：' + js); return false; };

// ---------- 拍子 ----------
const BPM = 96, BEAT = 60 / BPM, BAR = 4 * BEAT;
const LEAD = 0.012; // 提早 12 毫秒下指令：送到瀏覽器、畫到下一格要一點時間
const cues = [];
const plain = (h) => h.replace(/<[^>]+>/g, '');
const cue = (kind, name, extra = {}) => cues.push({ v: +b.vnow().toFixed(4), kind, name, ...extra });
// 停到「現在 + ms」最近的那一拍（grid = BAR 就是小節線），但至少停 min 毫秒。停完，下一個動作就落在拍子上
async function hold(ms, { grid = BEAT, min } = {}) {
  const now = b.vnow();
  const lo = now + (min ?? (grid > BEAT ? 0.75 * ms : Math.max(0, ms - 500 * grid))) / 1000;
  let k = Math.round((now + ms / 1000) / grid);
  while (k * grid < lo - 0.002) k++;
  const wait = k * grid - b.vnow() - LEAD;
  if (wait > 0) await sleep(wait * 1000);
}

// 字幕：顯示 html，停留 ms（沒給就照字數算：每個字約 0.2 秒，至少 2.6 秒）；grid = BAR 用在一場的最後一句（下一張卡從小節線開始）
const words = (h) => plain(h).length;
const say = async (html, ms, grid = BEAT) => {
  await run(`__tut.say(${JSON.stringify(html)}); return 1;`);
  cue('say', plain(html));
  await hold(ms ?? Math.max(2600, words(html) * 200), { grid });
};
const quiet = () => run(`__tut.say(''); __tut.box(null); return 1;`);
// 找到畫面上的東西：sel 是 CSS 選擇器；text 有給的話，挑文字含有它的那一個
const FIND = (sel, text) => `(() => { const all = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'); return ${text ? `all.find((e) => e.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(text.replace(/\s+/g, ''))}))` : 'all[0]'}; })()`;
// 捲到看得到（字幕佔下面約 110 像素），回傳它在畫面上的位置
async function locate(sel, text) {
  const ok = await until(`${FIND(sel, text)}`);
  if (!ok) throw new Error(`找不到：${sel} ${text || ''}`);
  const moved = await run(`const el = ${FIND(sel, text)}; const r = el.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 120) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); return true; } return false;`);
  if (moved) await hold(900);
  return run(`const r = ${FIND(sel, text)}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };`);
}
// 游標滑過去、在拍子上按下去（真的滑鼠事件）。bar: 按在小節線上（「核准」「發佈」這種重點，配樂在這裡落拍）
async function tap(sel, text, after = 900, { grid = BEAT, bar = false, name } = {}) {
  const r = await locate(sel, text);
  const x = Math.round(r.x + r.w / 2), y = Math.round(r.y + r.h / 2);
  await run(`__tut.to(${x}, ${y}, 600); return 1;`);
  await hold(800, { grid: bar ? BAR : BEAT, min: 600 });
  cue('tap', name || text || sel);
  await run(`__tut.ring(${x}, ${y}); return 1;`);
  await b.click(x, y);
  await hold(after, { grid });
}
// 點一下欄位再一個字一個字打
async function typeIn(sel, text, gap = 55) { await tap(sel, null, 350); await b.type(text, gap); await hold(400); }
// 框起來強調（不點）
async function mark(sel, text, pad) { const r = await locate(sel, text); await run(`__tut.box(${JSON.stringify(r)}); return 1;`); await hold(pad ?? 300); }
async function markEl(expr, pad) {
  await until(expr);
  await run(`const el = ${expr}; el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return 1;`); await hold(500);
  const r = await run(`const r = (${expr}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };`);
  await run(`__tut.box(${JSON.stringify(r)}); return 1;`); await hold(pad ?? 300);
}
const unmark = () => run(`__tut.box(null); return 1;`);
const hover = async (sel, text) => { const r = await locate(sel, text); await run(`__tut.to(${Math.round(r.x + r.w / 2)}, ${Math.round(r.y + r.h / 2)}, 600); return 1;`); await hold(800, { min: 600 }); };
// 捲動頁面，停到拍子上
const scroll = async (top, ms, grid = BEAT) => { await run(`window.scrollTo({ top: ${top}, behavior: 'smooth' }); return 1;`); await hold(ms, { grid }); };
// 換頁（游標與字幕會自己接上）
const go = async (path, wait = 1600) => { await b.goto(B + path, wait); };
// 標題卡：全畫面一張，從小節線開始、停 bars 小節。換到卡片的那一下（載入）剪掉，畫面直接切過去
//   data.music：配樂用的段落名（open 開場、overview 承諾總覽、step 第幾步、promise 承諾卡、summary 總結）
//   data.every：清單每幾拍出現一行（預設 1 拍）
let cardNo = 0;
async function card(data, bars) {
  const url = CARD + '?n=' + (++cardNo) + '#' + encodeURIComponent(JSON.stringify({ ...data, beat: BEAT }));
  let g = 0;
  if (b.recording()) {
    await hold(0, { grid: BAR });
    g = Math.round(b.vnow() / BAR);
    b.pause();
    try { await quiet(); } catch { /* 卡片之間 */ }
  }
  await b.goto(url, 60);
  await until(`window.__ready`);
  await run(`__tut.cursor(false); return 1;`);
  if (b.recording()) await b.resume(); else await b.recStart(join(work, 'frames')); // 第一張卡：從這裡開始錄，第一格就是 0 秒
  await run(`__go(); return 1;`);
  cue('card', data.music, { bars, items: (data.items || []).length, every: data.every || 1, title: plain(data.title || '') });
  const wait = (g + bars) * BAR - b.vnow() - LEAD;
  if (wait > 0) await sleep(wait * 1000);
}
// 換身分（不錄）：登出再用示範帳號登入；admin = 業主的管理端
async function become(who) {
  b.pause();
  await b.goto(B + '/', 900);
  await run(`await fetch('/api/auth/logout', { method: 'POST' }); return 1;`);
  if (who === 'admin') await run(`await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(demo.password)} }) }); return 1;`);
  else if (who) await run(`await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ${JSON.stringify(who)}, password: 'demo-password' }) }); return 1;`);
}
// 先在不錄的狀態下打開，再繼續錄（剪接點就是暫停的那一刻，前一個動作停在拍子上，所以剪接也在拍子上）
async function openQuiet(path, wait = 2200) { b.pause(); await go(path, wait); await run(`__tut.say(''); __tut.cursor(true); return 1;`); await sleep(300); await b.resume(); cue('scene', path); }

const HUA = { nick: '小华', email: 'hua@demo.test', pw: 'demo-pass-2026', cname: '小华的手作日常' };

/* ===== 開場 ===== */
await card({ music: 'open', kicker: 'OO影视站 · 创作者教学', title: '从申请成为创作者，<br>到打造你的专属页面', sub: '本影片用网站目前的实际画面示范每一步。画面上的按钮文字是繁体，字幕用简体说明，按钮名称照画面上的字写在「」里。' }, 3);
await card({ music: 'overview', kicker: '先说清楚', title: '站方对创作者的承诺', items: [
  ['审核透明', '申请由业主审核；没通过一定写明原因，修改后可以再申请'],
  ['收入算得清楚', '抽成比例在后台随时看得到；调整只影响之后的收入，零头归你'],
  ['页面由你决定', '草稿只有你看得到；保留最近 10 次发布，随时可以放回'],
  ['业主动你的页面会留说明', '锁住编辑、退回预设，原因都会显示在你的后台'],
  ['隐私与内容保护', '收款资料只有你和业主看得到；照片自动去掉拍摄地点；会员观看有异常下载预警'],
] }, 5);

/* ===== 第一步 註冊 ===== */
await card({ music: 'step', kicker: '第一步', title: '注册账号', sub: '创作者也是网站的会员。先用 Email 注册一个账号。' }, 2);
await openQuiet('/');
await say('这是网站首页。左下角是「登入或註冊」。');
await tap('.side button, aside button', '登入或註冊', 1200);
await until(`document.querySelector('#auth-form')`);
if (await run(`return !document.querySelector('.seg[data-name="auth"] [data-value="register"]').classList.contains('is-on');`)) await tap('.seg[data-name="auth"] [data-value="register"]', null, 700);
await say('切到「註冊」，填昵称、Email 和至少 8 个字的密码。', 1200);
await typeIn('#auth-form input[name="nick"]', HUA.nick);
await typeIn('#auth-form input[name="email"]', HUA.email, 40);
await typeIn('#auth-form input[name="pw"]', HUA.pw, 40);
await say('按「建立帳號」就完成注册，并且直接是登入状态。', 1800);
await tap('#auth-form button[type="submit"]', null, 1800, { grid: BAR, name: 'register' });

/* ===== 第二步 申請 ===== */
await card({ music: 'step', kicker: '第二步', title: '申请成为创作者', sub: '填写创作者名称、介绍和收款资料，送给业主审核。' }, 2);
await openQuiet('/');
await say('在左边选单点「我的」。');
await tap('aside a', '我的', 1600);
await mark('#me-creator', null, 200);
await say('「我的」最上面有「成為創作者」这张卡片，点它。');
await unmark();
await tap('#me-creator', null, 1300);
await say('「创作者名称」会显示在你的页面和每支影片上。', 1200);
await typeIn('#apply-form input[name="cname"]', HUA.cname);
await say('「介绍」是选填，告诉业主和观众你在做什么。', 1000);
await typeIn('#apply-form textarea[name="about"]', '每周分享一件手作：皮革、木工和小家具，从选材到完成全程记录。', 40);
await mark('#apply-form textarea[name="payout"]', null, 100);
await say('「收款资料」填银行账户或 USDT 钱包地址。<b>只有你和业主看得到</b>，观众看不到，之后也能改。', 4200);
await unmark();
await typeIn('#apply-form textarea[name="payout"]', '（示范）这里填你自己的银行账户或钱包地址', 40);
await tap('#apply-form button[type="submit"]', null, 1600, { name: 'apply' });
await say('送出后，「我的」页会显示「創作者申請審核中」，审核结果也会显示在这里。', 4200, BAR);
await card({ music: 'promise', kicker: '站方承诺 · 审核', title: '审核透明，可以再申请', items: [
  ['业主核准之后，才开通你的创作者页面与收款', ''],
  ['没通过时，业主一定要写原因，你在「我的」页看得到', ''],
  ['修改后可以再申请一次，之前填的名称与介绍会自动带入', ''],
] }, 4);

/* ===== 第三步 業主審核（業主的畫面）===== */
await card({ music: 'step', kicker: '第三步', title: '等待业主审核', sub: '下面是业主那一边的画面，让你知道审核是怎么进行的。' }, 2);
await become('admin');
await openQuiet('/admin.html', 2600);
await say('业主在管理端的「待辦」看到你的申请：名称、介绍和收款资料。');
await markEl(`(() => { let e = document.querySelector('[data-club^="approve:"]'); while (e.parentElement && e.getBoundingClientRect().width < 600) e = e.parentElement; return e; })()`, 200);
await unmark();
await tap('[data-club^="approve:"]', null, 1400, { bar: true, name: 'approve' });
await say('业主按下「核准」，你的创作者页就开通了。', 3000);
await become(HUA.email);
await openQuiet('/wallet.html', 2200);
await mark('#me-creator', null, 200);
await say('回到「我的」，卡片变成了「創作者後台」。点进去。');
await unmark();
await tap('#me-creator', null, 2200, { grid: BAR });

/* ===== 第四步 認識創作者後台 ===== */
await card({ music: 'step', kicker: '第四步', title: '认识创作者后台', sub: '所有设定都在这里：总览、页面、内容、会员、收入。' }, 2);
await openQuiet('/studio.html', 2200);
await mark('aside nav, aside', null, 200);
await say('左边是五个地方：「總覽」「頁面」「內容」（影片、贴文）「會員」（方案、等级、支持者、追踪者）「收入」。', 6000);
await unmark();
await mark('#view .smoney, #view a.smoney__item', null, 200);
await say('「總覽」上方是你的实收、还没结算的金额、支持者和追踪者人数。');
await unmark();
await mark('#view a.stodo', null, 200);
await say('「要注意的事」会提醒你还没完成的设定，例如还没有贩售中的方案。点它就会带你过去。', 4500, BAR);
await unmark();

/* ===== 第五步 方案 ===== */
await card({ music: 'step', kicker: '第五步', title: '开一个订阅方案', sub: '方案就是观众订阅你的价钱与内容。' }, 2);
await openQuiet('/studio.html', 2200);
await tap('aside a', '方案', 1400);
await tap('[data-act="add-plan"]', null, 1000);
await say('填方案名称和 30 天的价钱（美元）。365 天、买断是选填。', 1200);
await typeIn('form[data-plan-form="new"] input[name="pname"]', '学徒');
await typeIn('form[data-plan-form="new"] input[name="month"]', '3');
await typeIn('form[data-plan-form="new"] input[name="year"]', '30');
await say('「單買折扣」：持有这个方案的人单买你的影片可以打折；填 100 就是直接看。', 1500);
await typeIn('form[data-plan-form="new"] input[name="buyOff"]', '20');
await typeIn('form[data-plan-form="new"] textarea[name="about"]', '每周手作完整版影片，加上材料清单与尺寸图。', 40);
await tap('form[data-plan-form="new"] button[type="submit"]', null, 1500, { name: 'plan' });
await say('价钱规则：30 天 US$1～1,000；365 天最多打 5 折；最多 5 个贩售中的方案。', 4800);
await say('方案可以拖动排序（由低到高）；「停售」之后，<b>已经买的人照样用到到期</b>。', 4800, BAR);

/* ===== 第六步 設計專屬頁面 ===== */
await card({ music: 'step', kicker: '第六步 · 重点', title: '设计你的专属页面', sub: '封面、头像、一句话、链接、区块、颜色，在同一个编辑器里完成，改了马上看得到。' }, 2);
await openQuiet('/studio.html#/plans', 2200);
await tap('aside a', '頁面', 2600);
await until(`document.querySelector('#pg-frame')`);
await mark('#pg-frame', null, 100);
await say('左边是即时画布，就是观众看到的样子；右边是「結構」，点哪里改哪里。', 4500);
await unmark();
await tap('[data-pg="open:head"]', null, 1200);
await say('先设定「頁首」：封面、头像、名称、一句话和链接。', 3200);
await hover('[data-pg="pick:cover"]');
await say('放封面：横的图最好看。<b>上传前会自动去掉照片里的拍摄地点等资料</b>。', 1200);
await b.files('input[data-pg-file="cover"]', [join(work, 'cover.png')]);
await hold(3500);
await hover('[data-pg="pick:avatar"]');
await b.files('input[data-pg-file="avatar"]', [join(work, 'avatar.png')]);
await say('头像会裁成圆的。', 3200);
await say('「一句話」用一句话说你的页面在做什么。', 800);
await typeIn('#view input[name="ptag"]', '每周五更新 · 一个人的手作工作室');
await say('「加一個連結」可以放你的其他社群，最多 5 个。', 800);
await tap('[data-pg="add-link"]', null, 900);
await typeIn('#view input[name="llabel"]', 'Instagram');
await typeIn('#view input[name="lurl"]', 'https://example.com/hua', 35);
await hold(800);
await tap('[data-pg="back"]', null, 1100);
await say('回到「結構」。页面由一块一块的「区块」组成，按「加區塊」。', 1500);
await tap('#pg-add-block', null, 1200);
await say('区块分两种：内建的（介绍、方案、影片、精选影片、我的等级），和自订的（文字、图片、单支影片、按钮、留白、分隔线）。', 6500);
await tap('[data-pg="add:text"]', null, 1400);
await say('加一个「文字」区块：标题和内文，内文可以用 **粗体** 和「- 」条列。', 1000);
await typeIn('#view input[name="b:title"]', '我在做什么');
await typeIn('#view textarea[name="b:body"]', '每周一件手作，从选材到完成**全程记录**。\n\n订阅「学徒」可以看：\n- 完整版影片\n- 材料清单与尺寸图', 32);
await say('区块可以加底色。', 600);
await tap('[data-pg="bg:soft"]', null, 1600);
await say('用「上移」「下移」调整顺序，也可以直接拖左边的把手。', 600);
await tap('[data-pg="blk:up"]', null, 1300);
await tap('[data-pg="blk:up"]', null, 1600);
await tap('[data-pg="back"]', null, 1000);
await tap('[data-pg="open:colors"]', null, 1200);
await say('「顏色」有六组现成的配色：深海、森林、酒红、石墨、米白、雾灰。', 800);
await tap('[data-pg="theme:forest"]', null, 2200);
await tap('[data-pg="theme:paper"]', null, 2200);
await tap('[data-pg="theme:sea"]', null, 2000);
await say('也可以自己挑背景、文字、强调色。<b>文字和背景对比不够时存不进去</b>，保证观众看得清楚。', 5200);
await tap('[data-pg="back"]', null, 1000);
await tap('#view .seg__item[data-value="phone"]', null, 2200);
await say('切到「手機」，看看手机上的样子。', 3200);
await tap('#view .seg__item[data-value="desktop"]', null, 1600);
await mark('#pg-note', null, 100);
await say('所有修改会自动存成草稿。<b>草稿只有你自己看得到</b>，观众看到的还是上一次发布的样子。', 5000);
await unmark();
await mark('#pg-preview', null, 100);
await say('「預覽草稿」会用观众的样子完整看一遍。', 3200);
await unmark();
await say('满意了就按「發佈」。', 600);
await tap('#pg-publish', null, 1800, { bar: true, name: 'publish' });
await say('发布之后，观众看到的就是新的页面。', 3000);
await tap('[data-pg="open:versions"]', null, 1400);
await say('「版本」保留最近 10 次发布，任何一版都可以「放回草稿」再发布。', 4500, BAR);
await card({ music: 'promise', kicker: '站方承诺 · 你的页面', title: '页面由你决定', items: [
  ['草稿只有你自己看得到，业主和观众都看不到', ''],
  ['保留最近 10 次发布，随时可以放回', ''],
  ['要不要在页面上放「方案」区块，由你自己决定', ''],
  ['业主若「锁住编辑」，观众看到的页面不变，你会在后台看到说明', ''],
  ['业主若「退回预设」，一定要写原因；你之前发布的版本都还在，可以自己放回', ''],
  ['业主关掉站外链接或自订颜色时，你存的内容不会被删除，重新开放就回来', ''],
] }, 6);

/* ===== 第七步 線上的頁面 ===== */
await card({ music: 'step', kicker: '第七步', title: '看看你的线上页面', sub: '这是观众看到的样子。' }, 2);
await openQuiet('/studio.html#/page', 2400);
await tap('aside a', '看線上的頁面', 2600);
await markEl(`[...document.querySelectorAll('main a, main button')].find((e) => e.textContent.trim() === '編輯頁面')`, 100);
await say('你自己打开时，页首会显示「這是你的頁面」和「編輯頁面」，随时回去修改。', 4200);
await unmark();
await scroll(520, 1400);
await say('往下是你刚才设计的区块和方案卡片。你也可以在这里直接发贴文。', 4200);
await scroll(0, 1200);
await become('viewer@demo.test');
await openQuiet('/creators.html', 2400);
await say('观众会在「創作者」清单找到你。我们换成观众「小明」，打开示范创作者「卡拉」的页面看看。', 4600);
await tap('main a', '卡拉的旅行日記', 2600);
await markEl(`(() => { const t = [...document.querySelectorAll('main button, main a')].find((e) => e.textContent.trim() === '打賞'); return t && t.parentElement; })()`, 100);
await say('观众在页首用「訂閱」「追蹤」「打賞」支持你。已经订阅的人，这里会显示方案和到期日。', 5000);
await unmark();
await scroll(640, 1600);
await say('这就是设计好的页面：封面、头像、自订区块、颜色和方案卡片。', 4600);
await scroll(0, 1200, BAR);

/* ===== 第八步 影片與收入（卡拉）===== */
await card({ music: 'step', kicker: '第八步', title: '影片与收入', sub: '下面用已经在经营的示范创作者「卡拉」来看。' }, 2);
await become('creator@demo.test');
await openQuiet('/studio.html#/videos', 2400);
await say('影片的<b>上传与上架由业主处理</b>。上架之后，会出现在「內容 → 影片」。', 4500);
await mark('#view .svideo .svideo__set', null, 100);
await say('每支影片你自己决定谁看得到：「公開」「登入會員」「方案」（某个方案以上）或「單買」（自己标价，买了永久能看）。改了马上生效。', 7000);
await unmark();
await tap('aside a', '收入', 1800);
await mark('#view .smoney', null, 100);
await say('「收入」：观众付的钱、业主抽成、你的实收、还没结算，一目了然。', 4500);
await unmark();
await say('观众付款后，由业主核对入账、确认收款，才会记入你的收入。<b>同一笔不会重复计算</b>。', 5000);
await say('抽成比例写在这页的说明里。业主调整比例<b>只影响之后确认的收入</b>，之前的照当时的比例算。', 5200);
await say('「收款資料」也在这一页最上面。结算时，业主依你填的收款资料付款给你。', 4500);
await tap('aside a', '支持者', 1600);
await say('「支持者」只显示昵称、等级、方案和在你这里花的钱，<b>看不到观众的信箱</b>。', 4800);
await tap('aside a', '等級', 1600);
await say('「等級」：十个等级的名称和门槛你可以自己调。<b>调高门槛不会让已经升级的观众掉级</b>。', 5200, BAR);

/* ===== 收尾 ===== */
await card({ music: 'promise', kicker: '站方承诺 · 收入与保护', title: '你的收入与内容', items: [
  ['抽成比例在后台随时看得到（预设 20%，业主可以个别调整）', ''],
  ['调整比例只影响之后确认的收入；抽成无条件舍去到分，零头归你', ''],
  ['每一笔都由业主核对入账后才记入，同一笔不会重复计算', ''],
  ['你看不到观众的信箱，观众也看不到你的收款资料', ''],
  ['会员观看的影片有异常下载预警，并可加上隐形水印，协助追查外流', ''],
] }, 6);
await card({ music: 'summary', kicker: '总结', title: '开始吧', items: [
  ['注册账号', ''], ['在「我的」申请成为创作者', ''], ['等业主核准', ''], ['开订阅方案', ''], ['设计你的专属页面并发布', ''], ['业主上架影片后，设定每支影片谁看得到', ''],
], mark: '✓', every: 0.5, cols: true, sub: '有任何问题，请联系网站业主。' }, 4);

const total = b.vnow(), tEnd = Date.now() / 1000;
const list = await b.recStop();
list.push({ t: tEnd, end: true });
writeFileSync(join(work, 'frames', 'frames.json'), JSON.stringify(list));
writeFileSync(join(work, 'frames', 'timeline.json'), JSON.stringify({ bpm: BPM, beat: BEAT, bar: BAR, total: +total.toFixed(4), cues }, null, 1));
if (b.errors.length) console.log('頁面錯誤：', b.errors);
b.close();
demo.stop();
mkdirSync(dirname(OUT), { recursive: true });
execFileSync(process.execPath, [join(ROOT, 'tools/tutorial/assemble.mjs'), join(work, 'frames'), OUT], { stdio: 'inherit' });
console.log('完成（無聲）：' + OUT);
execFileSync(process.execPath, [join(ROOT, 'tools/tutorial/score.mjs'), join(work, 'frames'), OUT, OUT_BGM], { stdio: 'inherit' });
console.log('完成（配樂）：' + OUT_BGM);
