#!/usr/bin/env node
/*
 * 偷偷下載預警：量基準（業主版-FR-021 查核點 0）
 * ------------------------------------------------------------
 * 量「正常播放」和「下載器」在後台眼中各長什麼樣子，拿來定 backend/guard-rules.js 的門檻。只量、不改網站。
 *
 * 用法：node tools/guard-baseline.mjs            約 6 分鐘
 *       node tools/guard-baseline.mjs --quick    每段播放縮短（約 2 分鐘，只確認工具能跑）
 *
 * 做的事：
 *   1. 用 ffmpeg 現做一支 4 分鐘、沒有聲音的測試影片（約 4 Mbps），再切成一段 4 秒的版本（給「開了隱形水印」的那種送法用）。
 *   2. 自己開一台開發伺服器（暫時的資料庫、模擬的 R2，不連 PikPak、不連 Cloudflare），傳兩支影片：
 *      甲＝一般的（整個檔案）、乙＝一段一段播的（A、B 兩版用同一份內容，只是要走那條送法）。
 *   3. 在開發伺服器前面放一個「記錄用的轉送」：每一個請求的標頭、開始與結束的時間、實際送出的位元組（照對方拿走的速度）。
 *   4. 照順序跑：Chromium、WebKit 正常播放（播、拖進度、暫停、再播），curl 模擬 IDM（8 條同時分段抓）、
 *      模擬 yt-dlp（一段一段全速抓完）、模擬「另存影片」（一次抓整個檔案）。
 *   5. 結果：.local/guard-baseline/基準-日期時間.json（每一個請求）與畫面上的摘要表。
 *
 * - 瀏覽器一律不出聲：影片本身沒有聲音軌，Chromium 另外加 --mute-audio（使用者 2026-11-24 的規定）。
 * - 瀏覽器用 playwright-core（預設找專案的 node_modules/playwright-core，可以用環境變數 PLAYWRIGHT_CORE 指定別的位置）。
 *   找不到就只跑 curl 的部分。不從網路下載任何東西。
 * - 本機是 http、沒有 Cloudflare，所以「連線指紋」量不到；那一項只能上架之後在正式站看（FR-021）。
 */
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const QUICK = process.argv.includes('--quick');
const PASSWORD = 'baseline-only-密碼';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t00 = Date.now();
const now = () => Date.now() - t00;

if (spawnSync('ffmpeg', ['-version']).status !== 0) { console.log('需要 ffmpeg。'); process.exit(1); }
const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' }); if (r.status !== 0) throw new Error('ffmpeg 失敗：' + r.stderr.trim().split('\n').slice(-2).join(' ')); };
const free = () => new Promise((ok) => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

/* ---------- 1. 測試影片 ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'oo-guard-baseline-'));
const folder = join(tmp, '基準作品');
mkdirSync(folder);
const SECS = 240;
const CLIP = join(folder, '基準作品_S01_E01.mp4');
console.log('做測試影片（4 分鐘、沒有聲音）…');
// 每 4 秒一個關鍵格（30 格／秒 × 4），切段時每一段都從關鍵格開始
ff(['-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=30:duration=${SECS}`, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '4M', '-maxrate', '4M', '-bufsize', '8M',
  '-g', '120', '-keyint_min', '120', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', CLIP]);
copyFileSync(CLIP, join(folder, '基準作品_S01_E02.mp4'));
const FILE_BYTES = statSync(CLIP).size;
const segDir = join(tmp, 'seg');
mkdirSync(segDir);
ff(['-i', CLIP, '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(segDir, '%d.ts'), join(segDir, 'list.m3u8')]);
const durs = readFileSync(join(segDir, 'list.m3u8'), 'utf8').split('\n').filter((l) => l.startsWith('#EXTINF:')).map((l) => Number(l.slice(8).split(',')[0]));

/* ---------- 2. 開發伺服器與兩支影片 ---------- */
const DEV = await free();
const DEV_SITE = `http://localhost:${DEV}`;
const server = spawn(process.execPath, [join(root, 'tools/dev.mjs'), String(DEV)], {
  env: { ...process.env, OO_DB: join(tmp, 't.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_PIKPAK: '1', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverErr = '';
server.stderr.on('data', (d) => { serverErr = (serverErr + d).slice(-4000); });
await new Promise((good, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) good(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）' + serverErr)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const stopAll = () => { try { server.kill('SIGTERM'); } catch { /* 已經停了 */ } };
process.on('exit', stopAll);

const jar = () => ({ cookie: '' });
const boss = jar(), amy = jar();
const call = async (who, method, path, body, raw) => {
  const r = await fetch(DEV_SITE + path, { method, headers: { ...(method === 'GET' ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), cookie: who.cookie }, body: method === 'GET' ? undefined : raw ? body : JSON.stringify(body ?? {}) });
  const sc = r.headers.getSetCookie(); if (sc.length) who.cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return r;
};
await call(boss, 'POST', '/api/admin/login', { password: PASSWORD });
const up = spawnSync(process.execPath, [join(root, 'tools/r2-upload.mjs'), 'put', folder, '--site', DEV_SITE], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' }, encoding: 'utf8' });
if (up.status !== 0) throw new Error('上傳失敗：' + up.stdout + up.stderr);
const state = await (await call(boss, 'GET', '/api/admin/state?keep')).json();
const vids = state.videos.filter((v) => v.source === 'r2').sort((a, b) => String(a.name || a.path).localeCompare(String(b.name || b.path)));
const byName = (s) => vids.find((v) => String(v.path || v.name).includes(s));
const PLAIN = byName('E01').id, HLS = byName('E02').id;
for (const id of [PLAIN, HLS]) await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
// 乙：一段一段播（走開了隱形水印的那條送法；A、B 兩版放同一份）
const { rev } = await (await call(boss, 'POST', `/api/admin/videos/${HLS}/watermark/begin`)).json();
for (let n = 0; n < durs.length; n++) {
  const buf = readFileSync(join(segDir, n + '.ts'));
  for (const v of ['a', 'b']) { const r = await call(boss, 'PUT', `/api/admin/r2/wm/${HLS}/${rev}/${v}/${n}`, buf, true); if (!r.ok) throw new Error('傳分段失敗：' + r.status); }
}
const ready = await call(boss, 'POST', `/api/admin/videos/${HLS}/watermark/ready`, { rev, durs, secs: SECS });
if (!ready.ok) throw new Error('啟用一段一段播失敗：' + await ready.text());
const MEMBER = { email: 'baseline@example.com', password: 'password123' };
await call(amy, 'POST', '/api/auth/register', { ...MEMBER, name: '基準' });
if (!amy.cookie) throw new Error('建立測試會員失敗');
console.log(`影片：甲（整個檔案）${PLAIN}、乙（一段一段，${durs.length} 段）${HLS}；檔案 ${(FILE_BYTES / 1e6).toFixed(1)} MB、${SECS} 秒（約 ${(FILE_BYTES * 8 / SECS / 1e6).toFixed(1)} Mbps）`);

/* ---------- 3. 記錄用的轉送 ---------- */
const log = [];
let label = '';
const PROXY = await free();
const SITE = `http://localhost:${PROXY}`;
const proxy = http.createServer((req, res) => {
  const rec = { label, t0: now(), method: req.method, path: req.url, h: { ...req.headers }, bytes: 0, marks: [], body: '' };
  log.push(rec);
  // 瀏覽器帶的 Origin、Referer 是轉送這一台的網址：照實記下，往後送時換成開發伺服器的，後台才不會把它當成別的網站
  const headers = { ...req.headers, host: `localhost:${DEV}` };
  for (const k of ['origin', 'referer']) if (headers[k]) headers[k] = headers[k].replace(SITE, DEV_SITE);
  const upReq = http.request({ host: '127.0.0.1', port: DEV, method: req.method, path: req.url, headers }, (ur) => {
    rec.status = ur.statusCode;
    rec.cr = ur.headers['content-range'] || '';
    res.writeHead(ur.statusCode, ur.headers);
    let lastMark = 0;
    ur.on('data', (c) => {
      rec.bytes += c.length;
      const t = now();
      if (t - lastMark >= 250) { rec.marks.push([t, rec.bytes]); lastMark = t; }
      if (!res.write(c)) { ur.pause(); res.once('drain', () => ur.resume()); }
    });
    ur.on('end', () => { rec.t1 = now(); rec.marks.push([rec.t1, rec.bytes]); res.end(); });
    ur.on('error', () => { rec.t1 ||= now(); rec.aborted = true; });
  });
  upReq.on('error', () => { rec.t1 ||= now(); rec.aborted = true; try { res.destroy(); } catch { /* 已經關了 */ } });
  if (req.url === '/api/seen') req.on('data', (d) => { rec.body += d; });
  req.pipe(upReq);
  res.on('close', () => { if (!rec.t1) { rec.t1 = now(); rec.aborted = true; rec.marks.push([rec.t1, rec.bytes]); } upReq.destroy(); });
});
await new Promise((r) => proxy.listen(PROXY, '127.0.0.1', r));

/* ---------- 4. 情境 ---------- */
const scenes = [];
const player = [];   // 瀏覽器那邊每兩秒記一次：播到哪裡、緩衝到哪裡
async function scene(name, fn) {
  label = name;
  const start = now();
  console.log(`\n▶ ${name}`);
  try { await fn(); } catch (e) { console.log('  ✗ 這一段出錯：' + e.message); scenes.push({ name, start, end: now(), error: e.message }); label = ''; return; }
  scenes.push({ name, start, end: now() });
  label = '';
  await sleep(1500);   // 讓還沒收尾的請求記到同一段
}

const PW = process.env.PLAYWRIGHT_CORE || 'node_modules/playwright-core';
let pw = null;
try { pw = await import(pathToFileURL(join(PW, 'index.mjs')).href); } catch { console.log('找不到 playwright-core，只跑 curl 的部分。'); }

const P = QUICK ? { play: 12, after: 6, pause: 6, again: 4 } : { play: 45, after: 15, pause: 20, again: 10 };
async function browse(kind, id, what) {
  const engine = pw[kind];
  let browser;
  try { browser = await engine.launch({ headless: true, args: kind === 'chromium' ? ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] : [] }); }
  catch (e) {
    // playwright 版本要的瀏覽器編號和這台電腦有的不同：直接指到這台電腦有的那一個
    const cache = join(process.env.HOME, 'Library/Caches/ms-playwright');
    const dir = readdirSync(cache).filter((d) => d.startsWith(kind === 'chromium' ? 'chromium-' : 'webkit-')).sort().pop();
    const exe = kind === 'chromium' ? join(cache, dir, 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium') : null;
    if (!exe) throw e;
    browser = await engine.launch({ headless: true, executablePath: exe, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  }
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(SITE + '/');
    const login = await page.evaluate(async (m) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) })).status, MEMBER);
    if (login !== 200) throw new Error('登入失敗 ' + login);
    await page.goto(`${SITE}/watch.html?v=${id}`);
    await page.waitForSelector('video', { timeout: 15000 });
    await sleep(1500);
    const sample = async (tag) => {
      const s = await page.evaluate(() => { const v = document.querySelector('video'); let ahead = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime; return { t: v.currentTime, ahead, paused: v.paused, err: v.error && v.error.code }; });
      player.push({ scene: label, at: now(), tag, ...s });
      return s;
    };
    const run = async (secs, tag) => { for (let i = 0; i < secs / 2; i++) { await sleep(2000); await sample(tag); } };
    await page.evaluate(() => { const v = document.querySelector('video'); v.muted = true; return v.play().catch((e) => e.message); });
    await run(P.play, '播放');
    const s1 = await sample('拖進度前');
    if (!(s1.t > 2)) throw new Error(`${what}沒有真的在播（播到 ${s1.t} 秒、錯誤 ${s1.err}）`);
    await page.evaluate((x) => { document.querySelector('video').currentTime = x; }, SECS * 0.6);
    await run(P.after, '拖到 60% 之後');
    await page.evaluate(() => document.querySelector('video').pause());
    await run(P.pause, '暫停');
    await page.evaluate(() => document.querySelector('video').play());
    await run(P.again, '再播');
    // 離開頁面：讓播放頁送出「看了多久」
    await page.goto(SITE + '/');
    await sleep(800);
  } finally { await browser.close(); }
}

const curl = (args) => new Promise((done) => { const p = spawn('curl', ['-s', '-o', '/dev/null', '-b', amy.cookie, ...args], { stdio: 'ignore' }); p.on('exit', done); });
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

if (pw) {
  await scene('Chromium 播甲（整個檔案）', () => browse('chromium', PLAIN, '甲'));
  await scene('Chromium 播乙（一段一段）', () => browse('chromium', HLS, '乙'));
  await scene('WebKit 播甲（整個檔案）', () => browse('webkit', PLAIN, '甲'));
  await scene('WebKit 播乙（一段一段）', () => browse('webkit', HLS, '乙'));
}
await scene('模擬 IDM：8 條同時分段抓甲', async () => {
  const part = Math.ceil(FILE_BYTES / 8);
  await Promise.all(Array.from({ length: 8 }, (_, i) => curl(['-A', CHROME_UA, '-H', `Range: bytes=${i * part}-${Math.min(FILE_BYTES, (i + 1) * part) - 1}`, `${SITE}/media/${PLAIN}`])));
});
await scene('模擬 yt-dlp：一段一段全速抓完乙', async () => {
  await curl(['-A', CHROME_UA, `${SITE}/media/${HLS}/index.m3u8`]);
  for (let n = 0; n < durs.length; n++) await curl(['-A', CHROME_UA, `${SITE}/media/${HLS}/${n}.ts`]);
});
await scene('模擬 ffmpeg：照播放清單抓乙（Lavf）', async () => {
  await curl(['-A', 'Lavf/61.7.100', `${SITE}/media/${HLS}/index.m3u8`]);
  for (let n = 0; n < durs.length; n++) await curl(['-A', 'Lavf/61.7.100', `${SITE}/media/${HLS}/${n}.ts`]);
});
await scene('模擬「另存影片」：curl 一次抓整個甲', () => curl([`${SITE}/media/${PLAIN}`]));

proxy.close();
stopAll();

/* ---------- 5. 摘要 ---------- */
const BPS = FILE_BYTES / SECS;   // 每秒影片的位元組
const isMedia = (r) => /^\/media\//.test(r.path.split('?')[0]);
const segOf = (r) => { const m = r.path.match(/^\/media\/[0-9a-f]{12}\/(\d+)\.ts/); return m ? Number(m[1]) : null; };
const cum = [0]; durs.forEach((d, i) => { cum[i + 1] = cum[i] + d; });
const summary = scenes.map((s) => {
  const rs = log.filter((r) => r.label === s.name);
  const media = rs.filter(isMedia);
  // 同時在送的影片請求最多幾條
  const edges = media.flatMap((r) => [[r.t0, 1], [r.t1 ?? s.end, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0, maxOpen = 0; for (const [, d] of edges) { open += d; maxOpen = Math.max(maxOpen, open); }
  const bytes = media.reduce((n, r) => n + r.bytes, 0);
  const first = media.length ? Math.min(...media.map((r) => r.t0)) : s.start;
  const last = media.length ? Math.max(...media.map((r) => r.t1 ?? s.end)) : s.end;
  const wall = Math.max(0.001, (last - first) / 1000);
  // 「抓到的內容」比「經過的時間」多幾秒（最大值）。拖進度會從新的位置重新開始，所以分成一串一串算：
  //   一段一段的：段號接著上一段（或同一段）就是同一串，跳開就是新的一串；每一串＝這一串涵蓋的秒數 − 這一串開始到現在的時間
  //   整個檔案：一個請求就是一串（瀏覽器拖進度時會另開一個請求）＝這個請求送出的位元組換算成秒數 − 這個請求開始到現在的時間
  let ahead = 0, aheadAll = 0;
  const segs = media.map(segOf).filter((n) => n !== null);
  if (segs.length) {
    const seq = media.filter((r) => segOf(r) !== null).sort((a, b) => a.t0 - b.t0);
    let runFrom = null, runT = 0, top = -1;
    for (const r of seq) {
      const n = segOf(r);
      if (runFrom === null || n < top || n > top + 1) { runFrom = n; runT = r.t0; top = n; } else top = Math.max(top, n);
      ahead = Math.max(ahead, (cum[top + 1] - cum[runFrom]) - (r.t0 - runT) / 1000);
    }
  } else {
    for (const r of media) for (const [t, b] of r.marks) ahead = Math.max(ahead, b / BPS - (t - r.t0) / 1000);
  }
  // 整段情境合起來（不分串）：同時好幾條一起抓的，要合起來看才看得出來
  {
    const marks = media.flatMap((r) => r.marks.map(([t, b], i) => [t, b - (i ? r.marks[i - 1][1] : 0)])).sort((a, b) => a[0] - b[0]);
    let got = 0; for (const [t, b] of marks) { got += b; aheadAll = Math.max(aheadAll, got / BPS - (t - first) / 1000); }
  }
  const h = media[0] ? media[0].h : {};
  const seen = rs.filter((r) => r.path === '/api/seen').map((r) => { try { return JSON.parse(r.body).k; } catch { return '?'; } });
  const pl = player.filter((p) => p.scene === s.name);
  return {
    情境: s.name, 錯誤: s.error || '',
    影片請求: media.length, 最多同時: maxOpen, 不同起點: new Set(media.map((r) => (r.h.range || 'none') + (segOf(r) ?? ''))).size,
    送出MB: +(bytes / 1e6).toFixed(1), 秒: +wall.toFixed(1), 倍速: +((bytes / BPS) / wall).toFixed(1), 一串最多超前秒: Math.round(ahead), 合起來超前秒: Math.round(aheadAll),
    段數: segs.length ? new Set(segs).size : '',
    瀏覽器最多緩衝秒: pl.length ? Math.round(Math.max(...pl.map((p) => p.ahead))) : '',
    'sec-fetch-dest': h['sec-fetch-dest'] || '（沒有）', 'sec-fetch-mode': h['sec-fetch-mode'] || '（沒有）', 'sec-fetch-site': h['sec-fetch-site'] || '（沒有）',
    referer: h.referer ? '有' : '（沒有）', 'user-agent': (h['user-agent'] || '').slice(0, 60), 'accept-encoding': h['accept-encoding'] || '', 播放回報: seen.join(',') || '（沒有）',
  };
});
mkdirSync(join(root, '.local/guard-baseline'), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = join(root, '.local/guard-baseline', `基準-${stamp}.json`);
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), quick: QUICK, file: { bytes: FILE_BYTES, secs: SECS, durs }, scenes, summary, player, log: log.map(({ marks, ...r }) => ({ ...r, marks: marks.length > 400 ? marks.filter((_, i) => i % Math.ceil(marks.length / 400) === 0) : marks })) }, null, 1));
console.log('\n摘要：');
for (const s of summary) console.log(JSON.stringify(s));
console.log(`\n每一個請求都記在 ${out}`);
process.exit(0);
