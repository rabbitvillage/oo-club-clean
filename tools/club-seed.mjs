#!/usr/bin/env node
/*
 * 會員制度的示範資料（業主版-FR-003）：放進「這台電腦的開發伺服器」，給截圖、檢查、自己看畫面用
 * ------------------------------------------------------------
 * 用法：
 *   ADMIN_PASSWORD=隨便取 node tools/dev.mjs 4275                          先開業主版的開發伺服器（要設管理員密碼）
 *   OO_ADMIN_PASSWORD=同一個 node tools/club-seed.mjs --site http://localhost:4275   再放示範資料
 * 放進去的東西：
 *   - 一位示範創作者「卡拉的旅行日記」（帳號 creator@demo.test），三個方案：銅牌、銀牌、黃金，等級有名稱
 *   - 六支影片（有 ffmpeg 就做真的能播的 3 秒小影片，沒有就用假的內容），縮圖用網站的示範圖：
 *     公開、登入會員、銅牌以上、銀牌以上兩支、黃金以上
 *   - 一位示範會員「小明」（帳號 viewer@demo.test），已經買了銅牌 30 天（業主版-FR-017：開訂單、業主確認收款；收款方式開一種示範用的 USDT）
 *   - 第二位示範創作者「阿哲的城市夜行」（帳號 creator2@demo.test）：有介紹與一個方案，還沒有影片
 *     （創作者清單才不會只有一張卡片，也看得到「還沒有影片」的樣子；業主版-FR-003 查核點 4）
 *   三個示範帳號的密碼都是 demo-password（只用在這台電腦的開發伺服器）。
 * 加 --page（業主版-FR-013 查核點 7）：卡拉多一份「自訂的版面」並發佈——封面、頭像、一句話、兩個連結、「深海」那一組顏色，
 *   版面多一列兩欄（文字｜圖片）、精選影片、一顆按鈕。不加的話和原本一模一樣（卡拉的頁面是原本固定的排法）。
 *   OO_ADMIN_PASSWORD=同一個 node tools/club-seed.mjs --site http://localhost:4275 --page
 * 只肯連這台電腦（http://localhost 或 127.0.0.1）：不會碰到任何正式站。
 * 同一個資料庫跑第二次：已經有的東西不再重建（創作者、方案、收款方式、購買都認得出來）。
 * 也可以從程式裡用：import { seed } from './club-seed.mjs'（tests/club-ui.mjs 用它）
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEMO = {
  password: 'demo-password',
  creator: { email: 'creator@demo.test', nick: '卡拉', name: '卡拉的旅行日記', about: '一個人帶著相機到處走。每週上傳一支旅行影片；有方案的朋友可以先看完整版、幕後花絮與拍攝筆記。', payout: '示範用的收款資料' },
  viewer: { email: 'viewer@demo.test', nick: '小明' },
  creator2: {
    email: 'creator2@demo.test', nick: '阿哲', name: '阿哲的城市夜行', about: '下班之後背著相機在城市裡走，拍天黑之後的街道與燈光。第一支影片正在剪。', payout: '示範用的收款資料',
    plans: [{ name: '夜貓', about: '每支影片的完整版與拍攝地點。', month: 200, year: 1920 }],
  },
  plans: [
    { key: 'bronze', name: '銅牌', about: '每週的完整版影片。', month: 300, year: 2880, life: 6000 },
    { key: 'silver', name: '銀牌', about: '加上幕後花絮與拍攝筆記。', month: 600, year: 5760, life: 12000 },
    { key: 'gold', name: '黃金', about: '再加上每個月一支長篇紀錄片。', month: 1200, year: 11520, life: 24000 },
  ],
  levelNames: ['新朋友', '常客', '熟客', '鐵粉', '老朋友', '親衛隊', '元老', '傳說', '神話', '殿堂'],
  // 影片：檔名、片名、介紹、縮圖、誰看得到（public 公開、member 登入會員、方案的 key）
  videos: [
    { file: 'a01', title: '清晨的漁港，一個人的散步', plot: '天還沒亮就出門，沿著漁港走一圈。', img: 'v01', access: 'public' },
    { file: 'a02', title: '山上的雲海，等了三小時', plot: '凌晨三點出發，等到雲從稜線後面湧上來。', img: 'v04', access: 'member' },
    { file: 'a03', title: '第一次看到下雪', plot: '在山上的小屋醒來，窗外全白了。', img: 'v05', access: 'bronze' },
    { file: 'a04', title: '雲海幕後：怎麼等到那一刻', plot: '那三個小時裡，我到底在做什麼。', img: 'v04', access: 'silver' },
    { file: 'a05', title: '漁港拍攝筆記', plot: '這一支用了哪些鏡頭、為什麼那樣拍。', img: 'v01', access: 'silver' },
    { file: 'a06', title: '冬天的山：長篇紀錄片', plot: '一整個冬天，在同一座山上來回七次。', img: 'v05', access: 'gold' },
  ],
  folder: '卡拉的旅行日記',
  // 加 --page 才用到：卡拉自訂的版面。圖片用網站的示範圖（site/media）；連結是示範用的網址
  page: {
    tagline: '每週五晚上更新 · 一個人的旅行影片',
    links: [{ label: 'Instagram', url: 'https://example.com/instagram' }, { label: 'YouTube', url: 'https://example.com/youtube' }],
    preset: 'sea',
    cover: 'v04', avatar: 'v01', pics: [['v05', '山上的小屋，醒來窗外全白'], ['v01', '清晨五點的漁港']],
    text: { title: '這個頻道在做什麼', body: '每週一支旅行影片，**不趕行程、不踩點**，只拍我真的想停下來的地方。\n\n有方案的朋友可以先看：\n- 每週的完整版\n- 幕後花絮與拍攝筆記\n- 每個月一支長篇紀錄片' },
    picks: ['a01', 'a04'],
    button: { label: '看拍攝器材清單', url: 'https://example.com/gear' },
  },
};

const isLocal = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname); } catch { return false; } };

// 一個「人」：自己的登入狀態（餅乾）。tests/club-ui.mjs 也用它扮演業主（審核申請）
export function person(site) {
  const jar = {};
  return async function call(method, path, body, extra = {}) {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const raw = body instanceof Uint8Array;
    const read = method === 'GET';
    const r = await fetch(site + path, { method, headers: { cookie, ...(read ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra }, body: read ? undefined : raw ? body : JSON.stringify(body ?? {}) });
    for (const sc of r.headers.getSetCookie()) { const [k, v] = sc.split(';')[0].split('='); if (v) jar[k] = v; else delete jar[k]; }
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
    return { status: r.status, data, text };
  };
}

// 3 秒的小影片（有 ffmpeg 才做）：每支顏色不一樣，播放頁看得出來是不同的影片
function makeClips(n) {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { return null; }
  const dir = mkdtempSync(join(tmpdir(), 'oo-club-seed-'));
  const hues = [200, 30, 0, 260, 120, 320];
  const out = [];
  for (let i = 0; i < n; i++) {
    const file = join(dir, `clip${i}.mp4`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24:duration=3,hue=h=${hues[i % hues.length]}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-movflags', '+faststart', file], { stdio: 'ignore' });
    out.push(readFileSync(file));
  }
  rmSync(dir, { recursive: true, force: true });
  return out;
}

/*
 * 替卡拉放一份自訂的版面並發佈（加 --page 才做；DEMO.page）。已經自訂過（發佈著、或有草稿）就不再動，回傳 false。
 * 走的是創作者自己的網址（上傳圖片、存草稿、發佈），所以後台的每一道檢查都會過一次
 */
async function customPage({ site, maker, videos, log }) {
  const ed = (await maker('GET', '/api/creator/page')).data;
  if (!ed || ed.liveAt || ed.hasDraft) { log('自訂的版面：已經有了，不再重放'); return false; }
  const K = await import('../backend/page-rules.js');
  // 上傳只收「自己網站的頁面」送來的：帶上這個網站的來源
  const put = async (kind, img) => {
    const r = await maker('PUT', '/api/creator/page/images?kind=' + kind, new Uint8Array(readFileSync(join(ROOT, 'site/media', img + '.webp'))), { 'content-type': 'image/webp', origin: site });
    if (r.status !== 200) throw new Error(`示範圖放不上去：${img}（${r.status} ${r.data?.error || r.text.slice(0, 80)}）`);
    return r.data.id;
  };
  const P = DEMO.page, sea = K.PRESETS.find((p) => p.id === P.preset);
  const cover = await put('cover', P.cover), avatar = await put('avatar', P.avatar);
  const items = [];
  for (const [img, caption] of P.pics) items.push({ img: await put('pic', img), caption });
  const blk = (type, more = {}) => ({ id: K.newId('b'), type, ...more });
  const row = (cols, ...cells) => ({ id: K.newId('r'), cols, cells });
  const page = K.defaultPage();   // 三列：介紹與等級、方案、影片
  page.head = { tagline: P.tagline, avatar, cover };
  page.links = P.links;
  page.theme = { bg: sea.bg, ink: sea.ink, accent: sea.accent };
  page.rows.splice(1, 0, row([2, 1], [blk('text', { ...P.text, bg: 'soft' })], [blk('pics', { items })]));   // 介紹下面：文字｜圖片
  page.rows.splice(3, 0, row([1], [blk('picks', { videos: P.picks.map((f) => videos[f]) })]));                // 方案下面：精選影片
  page.rows.push(row([1], [blk('button', P.button)]));                                                        // 最後：一顆按鈕
  let r = await maker('PUT', '/api/creator/page/draft', { page, seq: ed.seq });
  if (r.status !== 200) throw new Error(`自訂的版面存不進去（${r.status} ${r.data?.error || ''}）`);
  r = await maker('POST', '/api/creator/page/publish', { seq: r.data.seq });
  if (r.status !== 200) throw new Error(`自訂的版面發佈不了（${r.status} ${r.data?.error || ''}）`);
  log(`自訂的版面：已發佈（封面、頭像、兩個連結、「${sea.name}」的顏色、文字｜圖片、精選影片、按鈕）`);
  return true;
}

/*
 * 放示範資料。回傳 { creatorId, plans: { bronze, silver, gold }, videos: { a01: 影片代號, … }, viewerId, creatorUrl }
 *   site：開發伺服器的網址；password：管理端密碼；log：要不要印出每一步；
 *   page：要不要替卡拉放一份自訂的版面並發佈（預設不要：原本的示範資料不變）
 */
export async function seed({ site, password, log = () => {}, page = false }) {
  if (!isLocal(site)) throw new Error('只能放進這台電腦的開發伺服器（http://localhost:連接埠）。');
  if (!password) throw new Error('要給管理端的密碼（環境變數 OO_ADMIN_PASSWORD，和開發伺服器的 ADMIN_PASSWORD 同一個）。');
  const owner = person(site), maker = person(site), viewer = person(site);
  let r = await owner('POST', '/api/admin/login', { password });
  if (r.status !== 200) throw new Error('管理端登不進去：密碼要和開發伺服器的 ADMIN_PASSWORD 相同。');

  // 兩個示範帳號：註冊過就改成登入
  const account = async (call, who) => {
    let x = await call('POST', '/api/auth/register', { email: who.email, name: who.nick, password: DEMO.password });
    if (x.status === 409) x = await call('POST', '/api/auth/login', { email: who.email, password: DEMO.password });
    if (x.status !== 200 || !x.data?.me) throw new Error(`示範帳號 ${who.email} 登不進去（${x.status}）：註冊方式可能不是「開放註冊」。`);
    return x.data.me.id;
  };
  await account(maker, DEMO.creator);
  const viewerId = await account(viewer, DEMO.viewer);

  // 影片：沒傳過的才傳
  const listed = (await owner('GET', '/api/admin/r2')).data?.files || [];
  const have = new Set(listed.map((f) => f.name || f.key || ''));
  const clips = makeClips(DEMO.videos.length);
  log(clips ? '影片：用 ffmpeg 做 3 秒的小影片' : '影片：這台電腦沒有 ffmpeg，用假的內容（播放頁播不出畫面）');
  for (const [i, v] of DEMO.videos.entries()) {
    for (const [name, bytes] of [[`${DEMO.folder}/${v.file}.mp4`, clips ? new Uint8Array(clips[i]) : new TextEncoder().encode('club-seed-' + v.file)], [`${DEMO.folder}/${v.file}_Thumbnail.webp`, new Uint8Array(readFileSync(join(ROOT, 'site/media', v.img + '.webp')))]]) {
      if ([...have].some((h) => h.endsWith(name))) continue;
      r = await owner('PUT', '/api/admin/r2/file', bytes, { 'x-oo-name': encodeURIComponent(name) });
      if (r.status !== 200) throw new Error(`傳不上去：${name}（${r.status}）`);
    }
  }
  const state = (await owner('POST', '/api/admin/r2/sync', {})).data;
  const pathOf = (v) => `${DEMO.folder}/${v.file}.mp4`;
  const videos = {};
  for (const v of DEMO.videos) {
    const row = state.videos.find((x) => x.source === 'r2' && decodeURIComponent(x.path).endsWith(pathOf(v)));
    if (!row) throw new Error('同步之後找不到影片：' + pathOf(v));
    videos[v.file] = row.id;
    await owner('PATCH', '/api/admin/videos/' + row.id, { title: v.title, plot: v.plot, status: 'published' });
  }
  log(`影片：${DEMO.videos.length} 支，已上架`);

  // 創作者：已經是就沿用；不然申請、業主核准
  const becomeCreator = async (call, who) => {
    let me = (await call('GET', '/api/creator/me')).data;
    if (!me.creator) {
      if (!me.application || me.application.status !== 'pending') await call('POST', '/api/creator/apply', { name: who.name, about: who.about, payout: who.payout });
      const apps = (await owner('GET', '/api/admin/club/apps')).data.items;
      const app = apps.find((a) => a.email === who.email);
      await owner('POST', `/api/admin/club/apps/${app.id}/approve`, { note: '示範資料' });
      me = (await call('GET', '/api/creator/me')).data;
    }
    return me.creator.id;
  };
  const creatorId = await becomeCreator(maker, DEMO.creator);
  log(`創作者：${DEMO.creator.name}（${creatorId}）`);

  // 方案：照名字找，沒有才開
  let plans = (await maker('GET', '/api/creator/plans')).data.items;
  for (const p of DEMO.plans) if (!plans.some((x) => x.name === p.name)) plans = (await maker('POST', '/api/creator/plans', { name: p.name, about: p.about, month: p.month, year: p.year, life: p.life })).data.items;
  const planIds = Object.fromEntries(DEMO.plans.map((p) => [p.key, plans.find((x) => x.name === p.name).id]));
  await maker('PUT', '/api/creator/levels', { levels: null, names: DEMO.levelNames });
  log('方案：' + DEMO.plans.map((p) => p.name).join('、'));

  // 每支影片屬於卡拉、誰看得到
  for (const v of DEMO.videos) {
    const plan = planIds[v.access];
    r = await owner('PATCH', '/api/admin/club/videos/' + videos[v.file], { creatorId, visibility: plan ? 'plan' : v.access, minPlan: plan || null });
    if (r.status !== 200) throw new Error(`設不了影片的公開程度：${v.file}（${r.status} ${r.text}）`);
  }

  // 收款方式（業主版-FR-017：點數制作廢，買東西是開訂單、業主確認收款）：打開一種示範用的收款方式，付款視窗才有東西可選。
  // USDT（TRON），地址是假的（這個工具只肯連這台電腦）
  const pay = (await owner('GET', '/api/admin/club/pay')).data.pay;
  if (!pay.crypto.on || !pay.crypto.chains['usdt-trc20'].on) {
    r = await owner('PUT', '/api/admin/club/pay', { pay: { crypto: { on: true, chains: { 'usdt-trc20': { on: true, address: 'T' + 'D'.repeat(33) } } } } });
    if (r.status !== 200) throw new Error(`收款方式打不開（${r.status} ${r.text}）`);
  }
  log('收款方式：USDT（TRON，示範用的假地址）');
  // 小明：買銅牌 30 天（已經有方案就不再買）：開單 → 我已付款 → 業主確認收款（同一個編號只會開一張）
  const holding = (await viewer('GET', '/api/fan/subs')).data.items.find((h) => h.creator.id === creatorId);
  if (!holding) {
    const o = (await viewer('POST', '/api/fan/orders', { kind: 'plan', plan: planIds.bronze, term: 'month', method: 'usdt-trc20', idem: 'club-seed-viewer-bronze' })).data.order;
    if (o && o.status !== 'paid') {
      await viewer('POST', `/api/fan/orders/${o.id}/paid`, { ref: '示範資料' });
      r = await owner('POST', `/api/admin/club/orders/${o.id}/confirm`, { note: '示範資料' });
      if (r.status !== 200) throw new Error(`示範的訂單確認不了（${r.status} ${r.text}）`);
    }
  }
  log('示範會員：小明，買了銅牌 30 天（訂單已確認收款）');

  // 第二位創作者：有介紹與一個方案，還沒有影片
  const night = person(site);
  await account(night, DEMO.creator2);
  const creator2Id = await becomeCreator(night, DEMO.creator2);
  const have2 = (await night('GET', '/api/creator/plans')).data.items;
  for (const p of DEMO.creator2.plans) if (!have2.some((x) => x.name === p.name)) await night('POST', '/api/creator/plans', { name: p.name, about: p.about, month: p.month, year: p.year, life: p.life });
  log(`第二位創作者：${DEMO.creator2.name}（${creator2Id}），一個方案，還沒有影片`);

  // 加 --page：卡拉多一份自訂的版面（放在最後：要先有方案與影片，「方案」「精選影片」區塊才有東西）
  const paged = page ? await customPage({ site, maker, videos, log }) : false;

  return { creatorId, creator2Id, plans: planIds, videos, viewerId, paged, creatorUrl: `${site}/creator.html?id=${creatorId}` };
}

// 從指令列執行
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf('--site');
  const site = (at > 0 ? process.argv[at + 1] : 'http://localhost:4275').replace(/\/+$/, '');
  seed({ site, password: process.env.OO_ADMIN_PASSWORD, log: (s) => console.log('· ' + s), page: process.argv.includes('--page') })
    .then((out) => { console.log(`\n好了。創作者頁：${out.creatorUrl}\n示範會員：${DEMO.viewer.email}（密碼見這個檔案開頭）`); })
    .catch((e) => { console.error('沒有放成：' + e.message); process.exit(1); });
}
