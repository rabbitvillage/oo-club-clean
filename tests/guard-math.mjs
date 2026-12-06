// 偷偷下載預警的規則（業主版-FR-021）：backend/guard-rules.js 的算法，與 backend/guard.js 的看門後台核心、數位元組的那一層。
// 用法：node tests/guard-math.mjs        （幾秒；不開伺服器、不連網路）
// 重點：用量基準時錄下的真實請求（tests/fixtures/guard-baseline.json，tools/guard-baseline.mjs 量的）照順序重播一次：
//       瀏覽器正常播放一定不進名單（「沒事」，沒有播放回報時最多「留意」），四種模擬下載器一定進名單（「疑似」以上）。
import { readFileSync } from 'node:fs';
import { RULES, apply, fresh, prune, headerCheck, safariLike } from '../backend/guard-rules.js';
import { makeGuardCore, countBody } from '../backend/guard.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const T0 = Date.UTC(2026, 11, 1, 8);
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const BROWSER_H = { ua: CHROME, dest: 'video', mode: 'no-cors', site: 'same-origin', ref: 'self' };

/* ---------- 1. 重播量基準時錄下的請求 ---------- */
const FX = JSON.parse(readFileSync(new URL('./fixtures/guard-baseline.json', import.meta.url), 'utf8'));
const cum = [0]; FX.file.durs.forEach((d, i) => { cum[i + 1] = cum[i] + d; });
function replay(scene, { play = false } = {}) {
  const evs = [];
  scene.reqs.forEach((r, i) => {
    const m = r.path.match(/^\/media\/([0-9a-f]{12})(?:\/(index\.m3u8|(\d+)\.ts))?$/);
    if (!m) return;
    const video = m[1];
    if (m[2] === 'index.m3u8') { evs.push([r.t0, { t: 'open', kind: 'list', video, secs: FX.file.secs, facts: r.h }]); return; }
    if (m[3] !== undefined) { const n = Number(m[3]); evs.push([r.t0, { t: 'open', kind: 'seg', video, n, at: cum[n], dur: FX.file.durs[n], secs: FX.file.secs, facts: r.h }]); return; }
    const rid = 'r' + i;
    evs.push([r.t0, { t: 'open', kind: 'file', video, rid, start: r.start, size: FX.file.bytes, secs: FX.file.secs, facts: r.h }]);
    let mark = RULES.flowStep;
    for (const [t, b] of r.marks) if (b >= mark) { evs.push([t, { t: 'flow', video, rid, bytes: b }]); mark = b + RULES.flowStep; }
    const last = r.marks.length ? r.marks[r.marks.length - 1][1] : 0;
    evs.push([r.t1, { t: 'close', video, rid, bytes: last }]);
  });
  if (play && evs.length) evs.push([evs[0][0] + 800, { t: 'play', video: evs[0][1].video }]);
  evs.sort((a, b) => a[0] - b[0]);
  const S = fresh();
  let out = null, top = 0;
  for (const [t, ev] of evs) { const o = apply(S, ev, T0 + t); if (o) { out = o; top = Math.max(top, o.level); } }
  return { level: top, out };
}
const scene = (name) => FX.scenes.find((s) => s.name.includes(name));
ok('重播資料：八段情境都在（Chromium、WebKit 各兩種，四種下載器）', ['Chromium 播甲', 'Chromium 播乙', 'WebKit 播甲', 'WebKit 播乙', 'IDM', 'yt-dlp', 'ffmpeg', '另存影片'].every((n) => scene(n)), FX.scenes.map((s) => s.name));
for (const s of FX.scenes.filter((x) => x.browser)) {
  const withPlay = replay(s, { play: true }), noPlay = replay(s);
  ok(`瀏覽器正常播放（${s.name}）：有播放回報時「沒事」`, withPlay.level === 0, withPlay.out && { score: withPlay.out.score, sig: withPlay.out.sig });
  ok(`瀏覽器正常播放（${s.name}）：沒有播放回報（擋廣告外掛擋掉）時最多「留意」，不進名單`, noPlay.level <= 1, noPlay.out && { score: noPlay.out.score, sig: noPlay.out.sig });
}
{
  const r = replay(scene('IDM'));
  ok('模擬 IDM（8 條同時分段抓）：「很可能」，中了「同時好幾條」', r.level === 3 && r.out.sig.B.s === 1 && r.out.sig.B.par === 8, r.out);
  const y = replay(scene('yt-dlp'));
  ok('模擬 yt-dlp（一段一段全速抓完）：「疑似」以上，中了「抓得比看得快」與「不像瀏覽器」', y.level >= 2 && y.out.sig.A.s > 0 && y.out.sig.D.s > 0, y.out);
  const f = replay(scene('ffmpeg'));
  ok('模擬 ffmpeg（自我介紹是 Lavf）：「很可能」，「不像瀏覽器」寫明是程式', f.level === 3 && f.out.sig.D.s === 1 && /lavf/i.test(f.out.sig.D.why), f.out);
  const c = replay(scene('另存影片'));
  ok('模擬「另存影片」（curl 一次抓整個檔案）：「很可能」', c.level === 3 && /curl/.test(c.out.sig.D.why), c.out);
}

/* ---------- 2. 一項一項 ---------- */
ok('D：瀏覽器的播放器（video、no-cors、same-origin）→ 沒事', headerCheck(BROWSER_H).s === 0);
ok('D：hls.js 用 fetch 抓分段（empty、cors、same-origin）→ 沒事', headerCheck({ ua: CHROME, dest: 'empty', mode: 'cors', site: 'same-origin' }).s === 0);
ok('D：說自己是 Chrome、卻沒有 Sec-Fetch-* → 0.7', headerCheck({ ua: CHROME }).s === 0.7);
ok('D：自我介紹是 aria2、yt-dlp、python → 1，寫出是哪一個', ['aria2/1.37.0', 'yt-dlp/2026.11', 'Python-urllib/3.12'].every((ua) => { const h = headerCheck({ ua }); return h.s === 1 && h.why.includes('程式'); }));
ok('D：沒有自我介紹 → 1', headerCheck({}).s === 1);
ok('D：直接打開影片網址（navigate）→ 0.6', headerCheck({ ...BROWSER_H, dest: 'document', mode: 'navigate' }).s === 0.6);
ok('D：從別的網站來的（cross-site）→ 0.5', headerCheck({ ...BROWSER_H, site: 'cross-site' }).s === 0.5);
ok('D：iPhone 的系統播放元件（AppleCoreMedia）先不用標頭判斷', headerCheck({ ua: 'AppleCoreMedia/1.0.0.23B85 (iPhone; U; CPU OS 26_1 like Mac OS X; zh_tw)' }).s === 0);
ok('Safari 系：Mac Safari、iPhone Safari、iPhone 上的 Chrome（CriOS）、系統播放元件算；Chrome、Firefox 不算',
  safariLike(SAFARI) && safariLike(IPHONE) && safariLike(IPHONE.replace('Version/26.1', 'CriOS/142.0')) && safariLike('AppleCoreMedia/1.0') && !safariLike(CHROME) && !safariLike('Mozilla/5.0 (Macintosh; Intel Mac OS X 15.1; rv:146.0) Gecko/20100101 Firefox/146.0'));

// E：網頁和影片的連線指紋
{
  const S = fresh();
  apply(S, { t: 'page', fp: 'AAA', proto: 'HTTP/2' }, T0);
  const same = apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, fp: 'AAA', proto: 'HTTP/2' } }, T0 + 1000);
  ok('E：同一種協定、指紋一樣 → 沒事', same.sig.E.s === 0, same.sig);
  const other = apply(S, { t: 'open', kind: 'list', video: 'bbbbbbbbbbbb', facts: { ...BROWSER_H, fp: 'BBB', proto: 'HTTP/2' } }, T0 + 2000);
  ok('E：同一種協定、指紋不一樣 → 1；單獨只到「留意」（正式站量過之前保守）', other.sig.E.s === 1 && other.level === 1, other);
  const h3 = apply(S, { t: 'open', kind: 'list', video: 'cccccccccccc', facts: { ...BROWSER_H, fp: 'CCC', proto: 'HTTP/3' } }, T0 + 3000);
  ok('E：影片走 HTTP/3、網頁沒有 HTTP/3 的紀錄 → 不判斷（同一個瀏覽器兩種協定的指紋本來就不同）', h3.sig.E.s === 0, h3.sig);
  const cm = apply(S, { t: 'open', kind: 'list', video: 'dddddddddddd', facts: { ua: 'AppleCoreMedia/1.0', fp: 'DDD', proto: 'HTTP/2' } }, T0 + 4000);
  ok('E：iPhone 的系統播放元件先不判斷', cm.sig.E.s === 0, cm.sig);
  const S2 = fresh();
  const none = apply(S2, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, fp: 'AAA', proto: 'HTTP/2' } }, T0);
  ok('E：還沒有網頁的紀錄（這台電腦、或剛開網頁）→ 不判斷', none.sig.E.s === 0, none.sig);
}
// F：同時從不同的地方
{
  const S = fresh();
  apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, place: 'p1' } }, T0);
  const two = apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, place: 'p2' } }, T0 + 60e3);
  ok('F：兩分鐘內兩個地方 → 1；單獨只到「留意」', two.sig.F.s === 1 && two.level === 1, two);
  const S2 = fresh();
  apply(S2, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, place: 'p1' } }, T0);
  const later = apply(S2, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: { ...BROWSER_H, place: 'p2' } }, T0 + 5 * 60e3);
  ok('F：換網路（五分鐘後換了地方，不是同時）→ 不算', later.sig.F.s === 0, later.sig);
}
// C：有抓、沒有播放；等級只往上
{
  const S = fresh();
  const ev = (n, t) => apply(S, { t: 'open', kind: 'seg', video: 'aaaaaaaaaaaa', n, at: n * 4, dur: 4, secs: 3600, facts: { ua: CHROME } }, T0 + t);
  let o;
  for (let n = 0; n < 30; n++) o = ev(n, n * 4000);   // 照播放速度抓 30 段（120 秒），沒有 Sec-Fetch-*、沒有播放回報
  ok('C＋D：照播放速度抓、但沒有瀏覽器的標頭、也沒有播放回報 →「疑似」', o.sig.C.s === 1 && o.level === 2, o);
  ok('C＋D：這一次觀看第一次到「疑似」：要寫進名單（save）', S.v.aaaaaaaaaaaa.level === 2 && S.v.aaaaaaaaaaaa.savedAt > 0);
  apply(S, { t: 'play', video: 'aaaaaaaaaaaa' }, T0 + 121e3);
  const after = ev(30, 124e3);
  ok('之後收到播放回報：分數下來了，但這一次觀看記的等級不會降（名單記的是最嚴重的時候），也不會再寫一次', after.score < 0.6 && after.level === 2 && !after.raised && !after.save, after);
  const S2 = fresh();
  apply(S2, { t: 'play', video: 'aaaaaaaaaaaa' }, T0 + 500);
  let o2;
  for (let n = 0; n < 30; n++) o2 = apply(S2, { t: 'open', kind: 'seg', video: 'aaaaaaaaaaaa', n, at: n * 4, dur: 4, secs: 3600, facts: { ua: CHROME } }, T0 + n * 4000);
  ok('一樣沒有標頭、但有播放回報 → 只到「留意」', o2.level === 1, o2);
}
// A：一段一段的，拖進度不累加
{
  const S = fresh();
  const seg = (n, t) => apply(S, { t: 'open', kind: 'seg', video: 'aaaaaaaaaaaa', n, at: n * 4, dur: 4, secs: 7200, facts: BROWSER_H }, T0 + t);
  apply(S, { t: 'play', video: 'aaaaaaaaaaaa' }, T0);
  let o, t = 0;
  for (let jump = 0; jump < 20; jump++) {   // 拖了 20 次進度，每次都先抓 75 秒（WebKit 的緩衝），再照播放速度抓
    const from = jump * 80;
    for (let n = from; n < from + 19; n++) o = seg(n, t);
    for (let n = from + 19; n < from + 25; n++) { t += 4000; o = seg(n, t); }
    t += 2000;
  }
  ok('A：一直拖進度的正常人（20 次，每次先緩衝 75 秒）→ 沒事', o.level === 0 && o.sig.A.s === 0, o.sig);
  const S2 = fresh();
  let o2;
  for (let n = 0; n < 200; n++) o2 = apply(S2, { t: 'open', kind: 'seg', video: 'aaaaaaaaaaaa', n, at: n * 4, dur: 4, secs: 7200, facts: BROWSER_H }, T0 + n * 300);
  ok('A：標頭完全像瀏覽器、但一分鐘抓了 800 秒的內容 → 「很可能」', o2.level === 3 && o2.sig.A.s === 1, o2.sig);
  const S3 = fresh();
  let o3;
  const order = [...Array(120).keys()].sort((a, b) => (a % 8) - (b % 8) || a - b);   // 好幾條同時抓、順序是亂的
  order.forEach((n, i) => { o3 = apply(S3, { t: 'open', kind: 'seg', video: 'aaaaaaaaaaaa', n, at: n * 4, dur: 4, secs: 7200, facts: BROWSER_H }, T0 + i * 100); });
  ok('A：順序亂掉的多條下載（每 8 段跳著抓）也算得出來', o3.sig.A.s === 1, o3.sig);
}
// A：整個檔案的，Safari 不算
{
  const big = { size: 3600 * 500000, secs: 3600 };   // 一小時、每秒 0.5 MB
  const run = (ua) => {
    const S = fresh();
    apply(S, { t: 'play', video: 'aaaaaaaaaaaa' }, T0);
    apply(S, { t: 'open', kind: 'file', video: 'aaaaaaaaaaaa', rid: 'x', start: 0, ...big, facts: { ...BROWSER_H, ua } }, T0);
    let o;
    for (let i = 1; i <= 40; i++) o = apply(S, { t: 'flow', video: 'aaaaaaaaaaaa', rid: 'x', bytes: i * 8 * 1048576 }, T0 + i * 1500);   // 一分鐘抓了 320 MB（約 670 秒的內容）
    return o;
  };
  ok('A：Chrome 一分鐘抓了 11 分鐘的內容 → 進名單', run(CHROME).level >= 2, run(CHROME).sig);
  ok('A：Safari 一樣的速度不算（Safari 播整個檔案本來就會一口氣抓很多）', run(SAFARI).sig.A.s === 0 && run(SAFARI).level === 0, run(SAFARI).sig);
}
// 新的一次觀看、清掉舊的
{
  const S = fresh();
  const a = apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: BROWSER_H }, T0);
  const b = apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: BROWSER_H }, T0 + 10 * 60e3);
  const c = apply(S, { t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', facts: BROWSER_H }, T0 + 10 * 60e3 + RULES.idleMs + 1000);
  ok('十分鐘後再要同一支：同一次觀看；停超過 30 分鐘再來：新的一次觀看', a.watch === b.watch && b.watch !== c.watch);
  ok('24 小時沒有動靜：整個清掉', prune(S, T0 + 26 * 3600e3) === true && !Object.keys(S.v).length);
}

/* ---------- 3. 看門後台的核心：IP 不留下、每天換鹽 ---------- */
{
  let saved = null, now = T0;
  const core = makeGuardCore({ load: async () => (saved ? JSON.parse(saved) : null), save: async (S) => { saved = S ? JSON.stringify(S) : null; }, clock: () => now });
  await core.handle({ t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', ip: '203.0.113.77', facts: { ...BROWSER_H } });
  const p1 = JSON.parse(saved).v.aaaaaaaaaaaa.places;
  ok('存下來的狀態裡沒有原始 IP，只有代號', !saved.includes('203.0.113.77') && Object.keys(p1).length === 1 && /^[0-9a-f]{16}$/.test(Object.keys(p1)[0]), saved.slice(0, 200));
  await core.handle({ t: 'open', kind: 'list', video: 'aaaaaaaaaaaa', ip: '203.0.113.77', facts: { ...BROWSER_H } });
  ok('同一天同一個 IP：同一個代號', Object.keys(JSON.parse(saved).v.aaaaaaaaaaaa.places).length === 1);
  now = T0 + 86400e3;
  await core.handle({ t: 'open', kind: 'list', video: 'bbbbbbbbbbbb', ip: '203.0.113.77', facts: { ...BROWSER_H } });
  const p2 = Object.keys(JSON.parse(saved).v.bbbbbbbbbbbb.places)[0];
  ok('隔天同一個 IP：代號不一樣（鹽換了，舊的丟掉）', p2 && !Object.keys(p1).includes(p2));
  now = T0 + 4 * 86400e3;
  ok('都過期之後：狀態整個清掉', (await core.sweep()) === false && saved === null);
}

{
  // 狀態還沒讀進來（讀要花一點時間）的時候，同時來 8 件：每一件都要算到，不能互相蓋掉
  let saved = null;
  const slowLoad = () => { const snap = saved; return new Promise((r) => setTimeout(() => r(snap ? JSON.parse(snap) : null), 20)); };   // 讀的是請求那一刻的資料（像隔著網路讀）
  const core = makeGuardCore({ load: slowLoad, save: async (S) => { saved = S ? JSON.stringify(S) : null; }, clock: () => T0 });
  const outs = await Promise.all(Array.from({ length: 8 }, (_, i) => core.handle({ t: 'open', kind: 'file', video: 'aaaaaaaaaaaa', rid: 'r' + i, start: i * 1000, size: 8000, secs: 100, facts: { ua: CHROME } })));
  const par = Math.max(...outs.map((o) => o.sig.B.par));
  ok('同時來的事件：狀態還沒讀進來時同時來 8 條連線，8 條都算到（排隊做，不互相蓋掉）', par === 8 && Object.keys(JSON.parse(saved).v.aaaaaaaaaaaa.open).length === 8, { par });
}

/* ---------- 4. 數位元組的那一層 ---------- */
{
  const chunks = Array.from({ length: 10 }, () => new Uint8Array(1000));
  const flows = [], closes = [];
  const src = new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } }), { status: 206, headers: { 'Content-Length': '10000', 'Content-Range': 'bytes 0-9999/20000' } });
  const { res, done } = countBody(src, { step: 3000, onFlow: (n) => flows.push(n), onClose: (n, whole) => closes.push([n, whole]) });
  const got = new Uint8Array(await res.arrayBuffer());
  await done;
  ok('數位元組：內容一個位元組都沒變、狀態與標頭照舊', got.length === 10000 && res.status === 206 && res.headers.get('content-range') === 'bytes 0-9999/20000');
  ok('數位元組：每 3000 回報一次，送完回報總數', flows.join() === '3000,6000,9000' && closes.length === 1 && closes[0][0] === 10000 && closes[0][1] === true, { flows, closes });
  const closes2 = [];
  let i = 0;
  const slow = new Response(new ReadableStream({ pull(c) { if (i++ < 100) c.enqueue(new Uint8Array(1000)); else c.close(); } }));
  const w = countBody(slow, { step: 1e9, onFlow: () => {}, onClose: (n, whole) => closes2.push([n, whole]) });
  const reader = w.res.body.getReader();
  await reader.read(); await reader.read();
  await reader.cancel();
  await w.done;
  ok('數位元組：對方拿兩塊就中斷 → 回報「沒送完」，數到的只比拿走的多一點點（有背壓，不會先把整個檔案讀完）', closes2.length === 1 && closes2[0][1] === false && closes2[0][0] <= 5000, closes2);
}

console.log(`\n${pass} 項通過、${fail} 項沒過`);
process.exit(fail ? 1 : 0);
