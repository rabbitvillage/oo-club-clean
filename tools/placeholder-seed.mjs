#!/usr/bin/env node
/*
 * 佔位影片與佔位廣告（業主版-FR-010）：給業主看「網站放滿內容、廣告混在裡面」的樣子
 * ------------------------------------------------------------
 * 用法：
 *   ADMIN_PASSWORD=隨便取 node tools/dev.mjs 4275                                  先開這台電腦的開發伺服器
 *   OO_ADMIN_PASSWORD=同一個 node tools/placeholder-seed.mjs --site http://localhost:4275
 *   node tools/placeholder-seed.mjs --live                                        放進測試站（instance.config.json 的網域）
 *     --live 時管理端密碼從鑰匙圈讀（sh tools/admin-login.sh 存的那一個），不會印出來。
 *
 * 放進去的東西：
 *   - R2 的「佔位影片」資料夾：26 支影片（20 支橫式、6 支直式短片）。每支是一張程式畫的示意圖（js/scenes.js）
 *     做成的靜止畫面影片，片長與畫質是真的（管理端量得到、播放頁播得出來，只是畫面不會動），旁邊放同一張圖當縮圖。
 *     檔名沒有寫季與集，所以每支都是單支影片，不會被歸成系列。
 *   - 每支影片的片名、介紹、上架；前 4 支當首頁的主打影片。
 *   - 廣告的四個版位各放一張佔位圖（寫著「廣告版位」與尺寸），連結到網站自己的首頁，打開。
 *
 * 之後要拿掉（管理端就能做，不用這個工具）：
 *   - 「R2 檔案」頁刪掉整個「佔位影片」資料夾：裡面的影片從片庫一起移除，主打也跟著拿掉。
 *   - 「廣告」頁每個版位按「移除圖片」：沒有圖的版位網站上就不出現。
 * 同一個網站跑第二次：已經傳過的檔案不再傳；片名、上架、主打、廣告照這裡的內容再設一次。
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { open } from './browser.mjs';
import { person } from './club-seed.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FOLDER = '佔位影片';

// 片名、介紹、示意圖（scene、seed）、片長（秒）、直式或橫式。前 18 支和網站的示範資料（js/catalog.js）相同
export const VIDEOS = [
  { file: 'p01', title: '清晨的漁港，一個人的散步', scene: 'harbor', seed: 14, secs: 760, orient: 'h' },
  { file: 'p02', title: '淡水的夕陽只有 40 秒', scene: 'sunset', seed: 21, secs: 40, orient: 'v' },
  { file: 'p03', title: '傍晚的海面，慢慢暗下來', scene: 'sunset', seed: 3, secs: 372, orient: 'h' },
  { file: 'p04', title: '山上的雲海，等了三小時', scene: 'mountains', seed: 4, secs: 1085, orient: 'h' },
  { file: 'p05', title: '第一次看到下雪', scene: 'snow', seed: 12, secs: 556, orient: 'h' },
  { file: 'p06', title: '森林裡的鳥叫聲', scene: 'forest', seed: 20, secs: 30, orient: 'v' },
  { file: 'p07', title: '老家屋頂上的夏天星空', scene: 'stars', seed: 9, secs: 372, orient: 'h' },
  { file: 'p08', title: '城市夜騎，一路綠燈', scene: 'city', seed: 31, secs: 504, orient: 'h' },
  { file: 'p09', title: '凌晨三點的便利商店', scene: 'city', seed: 18, secs: 45, orient: 'v' },
  { file: 'p10', title: '雨聲與窗：30 分鐘白噪音', scene: 'rain', seed: 6, secs: 1800, orient: 'h' },
  { file: 'p11', title: '天台上的城市縮時', scene: 'city', seed: 5, secs: 200, orient: 'h' },
  { file: 'p12', title: '下雨天的咖啡店角落', scene: 'cafe', seed: 10, secs: 860, orient: 'h' },
  { file: 'p13', title: '窗邊的貓，看了一下午的夕陽', scene: 'cat', seed: 16, secs: 58, orient: 'v' },
  { file: 'p14', title: '阿嬤的灶腳：一碗肉燥飯', scene: 'kitchen', seed: 15, secs: 465, orient: 'h' },
  { file: 'p15', title: '外婆家後面的那片花田', scene: 'field', seed: 13, secs: 288, orient: 'h' },
  { file: 'p16', title: '自己畫的 15 秒小動畫', scene: 'anime', seed: 17, secs: 15, orient: 'v' },
  { file: 'p17', title: '沙漠露營的第一晚', scene: 'dunes', seed: 8, secs: 52, orient: 'v' },
  { file: 'p18', title: '挑戰一分鐘煎好荷包蛋', scene: 'kitchen', seed: 22, secs: 59, orient: 'h' },
  { file: 'p19', title: '海邊早餐店的第一鍋豆漿', scene: 'cafe', seed: 27, secs: 410, orient: 'h' },
  { file: 'p20', title: '颱風前一天的雨', scene: 'rain', seed: 33, secs: 615, orient: 'h' },
  { file: 'p21', title: '夜市收攤之後', scene: 'city', seed: 41, secs: 338, orient: 'h' },
  { file: 'p22', title: '山路上的第一道光', scene: 'mountains', seed: 23, secs: 702, orient: 'h' },
  { file: 'p23', title: '湖邊的星星倒影', scene: 'stars', seed: 26, secs: 486, orient: 'h' },
  { file: 'p24', title: '雪地裡的小木屋', scene: 'snow', seed: 29, secs: 925, orient: 'h' },
  { file: 'p25', title: '稻田邊的午後', scene: 'field', seed: 35, secs: 264, orient: 'h' },
  { file: 'p26', title: '沙丘上的日落', scene: 'dunes', seed: 19, secs: 540, orient: 'h' },
];
const PLOT = '佔位影片：示範網站放滿內容時的樣子，之後會換成正式的影片。';
export const FEATURED = ['p01', 'p04', 'p08', 'p12'];

// 廣告的四個版位：桌機圖（main）、手機橫幅（phone，只有橫幅有）的大小；卡片和影片卡片一樣 16:9
export const SPOT_ART = {
  'home-top': { main: [1940, 500, '970 × 250'], phone: [640, 200, '320 × 100'], name: '佔位廣告' },
  'home-feed': { main: [1280, 720, '16 : 9'], name: '佔位廣告', title: '贊助卡片的位置' },
  'watch-top': { main: [1940, 500, '970 × 250'], phone: [640, 200, '320 × 100'], name: '佔位廣告' },
  'watch-feed': { main: [1280, 720, '16 : 9'], name: '佔位廣告', title: '贊助卡片的位置' },
};

const isLocal = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname); } catch { return false; } };

/* 在沒有視窗的瀏覽器裡畫圖：影片的示意圖（縮圖 WebP、做影片用的 JPEG）與廣告的佔位圖（WebP） */
async function paint() {
  const b = await open({ url: 'about:blank', wait: 200 });
  try {
    const scenes = readFileSync(join(ROOT, 'site/js/scenes.js'), 'utf8');
    const out = await b.run(`${scenes}
      const VIDEOS = ${JSON.stringify(VIDEOS)}, ART = ${JSON.stringify(SPOT_ART)};
      const b64 = (c, type, q) => c.toDataURL(type, q).split(',')[1];
      const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const load = (svg) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); });
      const videos = {};
      for (const v of VIDEOS) {
        const im = await load(SCENES.scene(v.scene, v.seed, { grain: true }));
        const [W, H] = v.orient === 'v' ? [1080, 1920] : [1920, 1080];
        const big = canvas(W, H), g = big.getContext('2d');
        // 示意圖是正方形（viewBox 200×200、裁切填滿）：照比例放大後置中裁切
        const s = Math.max(W, H);
        g.drawImage(im, (W - s) / 2, (H - s) / 2, s, s);
        const small = canvas(W * 2 / 3, H * 2 / 3);
        small.getContext('2d').drawImage(big, 0, 0, small.width, small.height);
        videos[v.file] = { jpg: b64(big, 'image/jpeg', 0.9), webp: b64(small, 'image/webp', 0.86) };
      }
      // 廣告的佔位圖：深色漸層、細框、中間寫「廣告版位」與尺寸。一看就知道是留給廣告的位置
      const spot = (w, h, size) => {
        const c = canvas(w, h), g = c.getContext('2d');
        const bg = g.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#2a2a2e'); bg.addColorStop(1, '#151517');
        g.fillStyle = bg; g.fillRect(0, 0, w, h);
        const glow = g.createRadialGradient(w * 0.82, h * 0.2, 0, w * 0.82, h * 0.2, Math.max(w, h) * 0.6);
        glow.addColorStop(0, 'rgba(255,122,48,.22)'); glow.addColorStop(1, 'rgba(255,122,48,0)');
        g.fillStyle = glow; g.fillRect(0, 0, w, h);
        const u = Math.min(w / 16, h / 4.2);
        g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = Math.max(2, u * 0.04);
        g.setLineDash([u * 0.22, u * 0.16]);
        const m = u * 0.32;
        g.strokeRect(m, m, w - m * 2, h - m * 2);
        g.setLineDash([]);
        g.textAlign = 'center'; g.textBaseline = 'middle';
        const font = '"PingFang TC", "Noto Sans TC", "Heiti TC", sans-serif';
        g.fillStyle = 'rgba(255,255,255,.92)';
        g.font = '600 ' + Math.round(u * 0.9) + 'px ' + font;
        g.fillText('廣告版位', w / 2, h / 2 - u * 0.42);
        g.fillStyle = 'rgba(255,255,255,.5)';
        g.font = '500 ' + Math.round(u * 0.42) + 'px ' + font;
        g.fillText(size + '　·　這裡放廣告主的圖片', w / 2, h / 2 + u * 0.55);
        return b64(c, 'image/webp', 0.9);
      };
      const spots = {};
      for (const [slot, a] of Object.entries(ART)) spots[slot] = { main: spot(...a.main), phone: a.phone ? spot(...a.phone) : null };
      return { videos, spots };
    `);
    return out;
  } finally { b.close(); }
}

/* 一張圖做成一支靜止畫面的影片：每秒 1 格、片長照 secs。畫面不會動，檔案很小 */
function clip(jpg, secs, dir, name) {
  const src = join(dir, name + '.jpg'), dst = join(dir, name + '.mp4');
  writeFileSync(src, Buffer.from(jpg, 'base64'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '1', '-i', src, '-t', String(secs), '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast',
    '-pix_fmt', 'yuv420p', '-r', '1', '-g', '300', '-movflags', '+faststart', dst], { stdio: 'ignore' });
  return readFileSync(dst);
}

/*
 * 放進去。site：網站網址；password：管理端密碼；home：廣告連結要連到的網址（網站自己的首頁）
 */
export async function place({ site, password, home = site + '/', log = () => {} }) {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { throw new Error('這台電腦沒有 ffmpeg，做不出佔位影片。'); }
  // 先把圖與影片全部做好再登入、上傳：畫圖與轉檔要幾十秒，中途連線閒置太久會被網站關掉
  log('畫圖：26 張示意圖、6 張廣告佔位圖');
  const art = await paint();
  const dir = mkdtempSync(join(tmpdir(), 'oo-placeholder-'));
  const files = [];
  try {
    for (const v of VIDEOS) {
      files.push([`${FOLDER}/${v.file}_Thumbnail.webp`, Buffer.from(art.videos[v.file].webp, 'base64')]);
      files.push([`${FOLDER}/${v.file}.mp4`, clip(art.videos[v.file].jpg, v.secs, dir, v.file)]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  log(`影片：做好 ${VIDEOS.length} 支（共 ${(files.reduce((n, [, b]) => n + b.length, 0) / 1048576).toFixed(1)} MB，含縮圖）`);

  const call = person(site);
  // 連線被網站關掉（閒置太久）時重試一次
  const owner = async (...a) => { try { return await call(...a); } catch (e) { if (e.cause && /ECONNRESET|UND_ERR_SOCKET/.test(e.cause.code || '')) return call(...a); throw e; } };
  let r = await owner('POST', '/api/admin/login', { password });
  if (r.status !== 200) throw new Error(`管理端登不進去（${r.status}）。`);

  const listed = (await owner('GET', '/api/admin/r2')).data?.files || [];
  const have = new Set(listed.map((f) => f.name || f.key || ''));
  let sent = 0;
  for (const [name, bytes] of files) {
    if (have.has(name)) continue;
    r = await owner('PUT', '/api/admin/r2/file', new Uint8Array(bytes), { 'x-oo-name': encodeURIComponent(name) });
    if (r.status !== 200) throw new Error(`傳不上去：${name}（${r.status} ${r.text.slice(0, 200)}）`);
    sent += 1;
  }
  log(`檔案：傳了 ${sent} 個（已經有的不再傳）`);

  const state = (await owner('POST', '/api/admin/r2/sync', {})).data;
  const ids = {};
  for (const v of VIDEOS) {
    const row = state.videos.find((x) => x.source === 'r2' && decodeURIComponent(x.path).endsWith(`${FOLDER}/${v.file}.mp4`));
    if (!row) throw new Error('同步之後找不到影片：' + v.file);
    ids[v.file] = row.id;
    r = await owner('PATCH', '/api/admin/videos/' + row.id, { form: 'single', title: v.title, plot: PLOT, status: 'published' });
    if (r.status !== 200) throw new Error(`改不了片名：${v.file}（${r.status}）`);
    // 片長與畫面大小：和影片檔一樣（管理端打開時本來就會自己量，這裡先填好，網站卡片上馬上有片長）
    const [w, h] = v.orient === 'v' ? [1080, 1920] : [1920, 1080];
    await owner('POST', `/api/admin/videos/${row.id}/facts`, { secs: v.secs, width: w, height: h });
  }
  log(`影片：${VIDEOS.length} 支，已上架`);

  r = await owner('PUT', '/api/admin/placements', { featured: FEATURED.map((f) => ids[f]) });
  if (r.status !== 200) throw new Error(`設不了主打（${r.status}）`);
  log('主打：' + FEATURED.map((f) => VIDEOS.find((v) => v.file === f).title).join('、'));

  for (const [slot, a] of Object.entries(SPOT_ART)) {
    for (const k of ['main', 'phone']) {
      if (!art.spots[slot][k]) continue;
      r = await owner('PUT', `/api/admin/spots/${slot}/pic?k=${k}`, new Uint8Array(Buffer.from(art.spots[slot][k], 'base64')), { 'content-type': 'image/webp' });
      if (r.status !== 200) throw new Error(`廣告圖傳不上去：${slot} ${k}（${r.status} ${r.text.slice(0, 200)}）`);
    }
    r = await owner('PUT', `/api/admin/spots/${slot}`, { on: true, href: home, name: a.name, ...(a.title ? { title: a.title } : {}), from: '', to: '' });
    if (r.status !== 200) throw new Error(`廣告設不了：${slot}（${r.status} ${r.text.slice(0, 200)}）`);
  }
  log('廣告：四個版位都放了佔位圖，已打開');
  return { ids };
}

// 從指令列執行
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const live = argv.includes('--live');
  const at = argv.indexOf('--site');
  let site, password;
  if (live) {
    const inst = JSON.parse(readFileSync(join(ROOT, 'instance.config.json'), 'utf8'));
    if (!inst.domain) { console.error('instance.config.json 沒有填網域。'); process.exit(1); }
    site = 'https://' + inst.domain;
    try { password = execFileSync('security', ['find-generic-password', '-s', `${inst.name}-admin`, '-w'], { encoding: 'utf8' }).trim(); } catch { console.error(`鑰匙圈裡沒有 ${inst.name}-admin（先執行 sh tools/admin-login.sh）。`); process.exit(1); }
  } else {
    site = (at >= 0 ? argv[at + 1] : 'http://localhost:4275').replace(/\/+$/, '');
    if (!isLocal(site)) { console.error('沒有加 --live 時只放進這台電腦的開發伺服器（http://localhost:連接埠）。'); process.exit(1); }
    password = process.env.OO_ADMIN_PASSWORD;
    if (!password) { console.error('要給管理端的密碼（環境變數 OO_ADMIN_PASSWORD，和開發伺服器的 ADMIN_PASSWORD 同一個）。'); process.exit(1); }
  }
  console.log('放進：' + site);
  place({ site, password, log: (s) => console.log('· ' + s) })
    .then(() => console.log('\n好了。拿掉的方法見這個檔案開頭。'))
    .catch((e) => { console.error('沒有放成：' + e.message + (e.cause ? '（' + (e.cause.code || e.cause.message) + '）' : '')); process.exit(1); });
}
