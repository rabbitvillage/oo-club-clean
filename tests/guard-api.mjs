// 偷偷下載預警的後台檢查（業主版-FR-021）：真的經過後台送 R2 影片，看名單有沒有寫對、影片有沒有照常送
// 用法：node tests/guard-api.mjs        （十幾秒；不開伺服器、不連網路）
// 暫時的資料庫＋模擬的 R2 儲存桶＋這台電腦版的看門後台（時鐘由這裡撥，模擬「照播放速度拿」與「全速抓」）。
// 影片是假的內容（亂數），只檢查後台的規則；真實瀏覽器的樣子見 tests/guard-math.mjs 重播的量基準資料。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { makeLocalGuard } from '../backend/guard.js';
import { openBucket } from '../tools/r2-local.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const enc = new TextEncoder(), dec = new TextDecoder();
// 看門後台的錯誤一定要在後台裡接住（只記錄、不擋人）：漏接的錯誤在 Cloudflare 上會讓那個請求出錯，這裡記成一項沒過
process.on('unhandledRejection', (e) => ok('看門後台壞掉：錯誤要在後台裡接住，不能漏出去', false, String(e && e.message)));

const tmp = mkdtempSync(join(tmpdir(), 'oo-guard-'));
const local = await openBucket(join(tmp, 'bucket'));
const adminHash = await hashPassword('管理密碼', 1000);
let now = Date.UTC(2026, 11, 1, 8);
const local1 = makeLocalGuard({ clock: () => now });
const calls = [];   // 誰被交給看門後台（檢查「管理員、訪客不看」）
const guard = async (member, ev) => { calls.push({ member, t: ev.t }); return local1(member, ev); };
const db = openD1(join(tmp, 't.sqlite'));
const STEP = 64 * 1024;
const app = createApp({ db, adminHash, passwordRounds: 1000, media: local.bucket, guard, guardStep: STEP, clock: () => now });

/* ---------- 準備：兩支 R2 影片（甲：整個檔案；乙：一段一段播）、幾位會員 ---------- */
const SIZE = 2 * 1024 * 1024, SECS = 40;   // 甲：2 MB、40 秒（每秒約 52 KB）
const BODY = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i += 65536) crypto.getRandomValues(BODY.subarray(i, i + 65536));
await local.bucket.put('lib/預警測試/預警測試_S01_E01.mp4', BODY);
await local.bucket.put('lib/預警測試/預警測試_S01_E02.mp4', enc.encode('original'));
const jar = () => ({ cookies: {} });
const boss = jar(), guest = jar();
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const BROWSER = { 'user-agent': CHROME, 'sec-fetch-dest': 'video', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-origin', referer: 'https://site.example/watch.html' };
function request(who, method, path, body, extra = {}, cf = null) {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array, bare = method === 'GET' || method === 'HEAD';
  const req = new Request('https://site.example' + path, { method, headers: { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra }, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });   // Cloudflare 才有的欄位（連線指紋、協定）
  return req;
}
async function call(who, method, path, body, extra = {}, cf = null, on = app) {
  const r = await on(request(who, method, path, body, extra, cf));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  let data = null; try { data = JSON.parse(dec.decode(bytes)); } catch { /* 不是 JSON */ }
  return { status: r.status, bytes, data };
}
await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
await call(boss, 'POST', '/api/admin/r2/sync');
const st = (await call(boss, 'GET', '/api/admin/state?keep')).data;
const vid = (s) => st.videos.find((v) => v.source === 'r2' && String(v.path).includes(s)).id;
const A = vid('E01'), B = vid('E02');
for (const id of [A, B]) await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
await call(boss, 'POST', `/api/admin/videos/${A}/facts`, { secs: SECS, width: 1280, height: 720 });
const N = 60, DUR = 4;
const { rev } = (await call(boss, 'POST', `/api/admin/videos/${B}/watermark/begin`)).data;
for (let n = 0; n < N; n++) for (const v of ['a', 'b']) await call(boss, 'PUT', `/api/admin/r2/wm/${B}/${rev}/${v}/${n}`, enc.encode(`${v}${n}`.padEnd(2000, '.')));
await call(boss, 'POST', `/api/admin/videos/${B}/watermark/ready`, { rev, durs: Array(N).fill(DUR), secs: N * DUR });
const member = async (name) => { const who = jar(); await call(who, 'POST', '/api/auth/register', { email: `${name}@example.com`, name, password: 'password123' }); return who; };
const amy = await member('amy'), bob = await member('bob'), carl = await member('carl'), dave = await member('dave'), erin = await member('erin'), frank = await member('frank'), gina = await member('gina'), hank = await member('hank');
const alerts = async (q = '') => (await call(boss, 'GET', '/api/admin/club/alerts' + q)).data;
const alertOf = async (name) => (await alerts('?status=all')).items.find((a) => a.memberName === name);
const beacon = (who, id) => call(who, 'POST', '/api/seen', { k: 'play', p: 'watch', i: id }, { 'user-agent': CHROME, origin: 'https://site.example', 'sec-fetch-site': 'same-origin' });
const ok0 = (await alerts()).items.length === 0;
ok('一開始：名單是空的；管理端那一包說有接上看門後台、沒處理的 0 筆', ok0 && st.guard === true && st.alertPending === 0, { st: { guard: st.guard, alertPending: st.alertPending } });

// 照播放速度拿：一塊一塊讀，每讀一塊把時鐘往後撥「這一塊是幾秒的影片」（開頭先多拿 burst 秒，像瀏覽器的緩衝）
async function play(who, id, { headers = BROWSER, burst = 15, cf = null } = {}) {
  const res = await app(request(who, 'GET', '/media/' + id, undefined, { ...headers, range: 'bytes=0-' }, cf));
  const reader = res.body.getReader();
  const bps = SIZE / SECS;
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    if (got > burst * bps) now += (value.byteLength / bps) * 1000;
    await app.guardSettle();
  }
  return { status: res.status, got };
}
async function segs(who, id, { headers = BROWSER, from = 0, to = N, each = 0, burst = 0, cf = null, ip = '' } = {}) {
  await call(who, 'GET', `/media/${id}/index.m3u8`, undefined, { ...headers, ...(ip ? { 'x-forwarded-for': ip } : {}) }, cf);
  for (let n = from; n < to; n++) {
    await call(who, 'GET', `/media/${id}/${n}.ts`, undefined, { ...headers, ...(ip ? { 'x-forwarded-for': ip } : {}) }, cf);
    if (n - from >= burst) now += each;
    await app.guardSettle();
  }
}

/* ---------- 正常的人 ---------- */
await beacon(amy, A);
const p = await play(amy, A);
await app.guardSettle();
ok('amy 用瀏覽器照播放速度看完甲（有播放回報）：影片完整送到，名單沒有她', p.status === 206 && p.got === SIZE && !(await alertOf('amy')), p);
await beacon(erin, B);
await segs(erin, B, { burst: 15, each: DUR * 1000 });
ok('erin 用瀏覽器照播放速度看乙（一段一段，先緩衝 15 段）：名單沒有她', !(await alertOf('erin')));

/* ---------- 下載器 ---------- */
const part = Math.ceil(SIZE / 8);
// 8 條同時開著（真的 IDM 每一條都要花一段時間才下載完）：先 8 個請求都開好，再一起讀完
const opened = await Promise.all(Array.from({ length: 8 }, (_, i) => app(request(bob, 'GET', '/media/' + A, undefined, { 'user-agent': CHROME, range: `bytes=${i * part}-${Math.min(SIZE, (i + 1) * part) - 1}` }))));
await app.guardSettle();
const idm = await Promise.all(opened.map(async (r) => ({ status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) })));
await app.guardSettle();
const ab = await alertOf('bob');
ok('bob 像 IDM 一樣 8 條同時分段抓甲：每一段都照常送（只記錄、不擋）', idm.every((r) => r.status === 206) && idm.reduce((n, r) => n + r.bytes.length, 0) === SIZE);
ok('bob 進名單：「很可能」，中了「同時好幾條」與「不像瀏覽器」', ab && ab.level === 3 && ab.signals.B.par >= 5 && ab.signals.D.s > 0 && ab.videoId === A && ab.status === 'open', ab);
now += 20e3;
await call(bob, 'GET', '/media/' + A, undefined, { 'user-agent': CHROME, range: 'bytes=0-99' });
await app.guardSettle();
const ab2 = await alertOf('bob');
ok('過了 15 秒以上 bob 又要一次：名單上同一列更新成最完整的數字（8 條），不會多一列', ab2 && ab2.id === ab.id && ab2.signals.B.par === 8 && ab2.lastAt > ab.lastAt, ab2);
ok('名單上有 bob 的暱稱、信箱、瀏覽器的自我介紹', ab && ab.memberName === 'bob' && ab.memberEmail === 'bob@example.com' && ab.facts.ua === CHROME, ab);
const curl = await call(carl, 'GET', '/media/' + A, undefined, { 'user-agent': 'curl/8.7.1' });
await app.guardSettle();
const ac = await alertOf('carl');
ok('carl 用 curl 一次抓整個甲：照常送；進名單，寫明自我介紹是 curl', curl.status === 200 && curl.bytes.length === SIZE && ac && ac.level >= 2 && /curl/.test(ac.signals.D.why), ac);
await segs(dave, B, { headers: BROWSER, each: 100 });
const ad = await alertOf('dave');
ok('dave 標頭完全像瀏覽器、但 6 秒抓完 4 分鐘的乙：進名單（「很可能」），中了「抓得比看得快」', ad && ad.level === 3 && ad.signals.A.s >= 0.9 && ad.signals.A.ahead >= 150 && ad.signals.D.s === 0, ad);

/* ---------- 播放回報、連線指紋、地方 ---------- */
const NOHDR = { 'user-agent': CHROME };   // 沒有 Sec-Fetch-*（照播放速度抓的程式）
await segs(frank, B, { headers: NOHDR, from: 0, to: 35, each: DUR * 1000 });
await beacon(gina, B);
await segs(gina, B, { headers: NOHDR, from: 0, to: 35, each: DUR * 1000 });
const af = await alertOf('frank'), ag = await alertOf('gina');
ok('照播放速度、沒有瀏覽器的標頭：沒有播放回報的 frank 進名單（有抓、沒有播放＋不像瀏覽器）；有回報的 gina 不進', af && af.level === 2 && af.signals.C.s === 1 && !ag, { af, ag });
await call(hank, 'GET', '/api/catalog.js', undefined, { 'user-agent': CHROME }, { tlsClientCiphersSha1: 'PAGE-FP', httpProtocol: 'HTTP/2' });
await app.guardSettle();
await beacon(hank, B);
await segs(hank, B, { from: 0, to: 10, each: DUR * 1000, cf: { tlsClientCiphersSha1: 'TOOL-FP', httpProtocol: 'HTTP/2' }, ip: '198.51.100.7' });
ok('hank 開網頁和抓影片的連線指紋不一樣：單獨只到「留意」，不進名單', !(await alertOf('hank')));
await segs(hank, B, { from: 10, to: 20, each: DUR * 1000, cf: { tlsClientCiphersSha1: 'TOOL-FP', httpProtocol: 'HTTP/2' }, ip: '203.0.113.9' });
const ah = await alertOf('hank');
ok('同時又從另一個地方抓同一支：指紋＋地方合起來進名單（「疑似」）', ah && ah.level === 2 && ah.signals.E.s === 1 && ah.signals.F.places === 2, ah);
const rows = JSON.stringify((await db.prepare('SELECT * FROM download_alerts').all()).results);
ok('名單（資料庫裡的每一列）沒有 hank 的兩個 IP', !rows.includes('198.51.100.7') && !rows.includes('203.0.113.9'));

/* ---------- 不看的人、看門後台壞掉 ---------- */
const before = calls.length;
await call(boss, 'GET', '/media/' + A, undefined, { 'user-agent': 'curl/8.7.1' });
for (let n = 0; n < N; n++) await call(boss, 'GET', `/media/${B}/${n}.ts`, undefined, { 'user-agent': 'curl/8.7.1' });
const g1 = await call(guest, 'GET', '/media/' + A, undefined, { 'user-agent': 'curl/8.7.1' });
await app.guardSettle();
ok('管理員全速抓、訪客（拿不到：401）：都不交給看門後台', calls.length === before && g1.status === 401, { calls: calls.length - before, guest: g1.status });
const broken = createApp({ db, adminHash, passwordRounds: 1000, media: local.bucket, guard: async () => { throw new Error('看門後台當掉了'); }, guardStep: STEP });
const b1 = await call(amy, 'GET', '/media/' + A, undefined, { ...BROWSER, range: 'bytes=100-' }, null, broken);
const b2 = await call(amy, 'GET', `/media/${B}/3.ts`, undefined, BROWSER, null, broken);
ok('看門後台壞掉：影片照樣送，內容一個位元組都沒少', b1.status === 206 && b1.bytes.length === SIZE - 100 && b1.bytes[0] === BODY[100] && b2.status === 200 && b2.bytes.length === 2000, { b1: b1.status, len: b1.bytes.length, b2: b2.status });
const none = createApp({ db, adminHash, passwordRounds: 1000, media: local.bucket });
const n1 = await call(amy, 'GET', '/media/' + A, undefined, BROWSER, null, none);
const ns = (await call(boss, 'GET', '/api/admin/state?keep', undefined, {}, null, none)).data;
ok('沒有接看門後台（cfg.guard 是空的）：影片照常送；管理端那一包說沒接上', n1.status === 200 && n1.bytes.length === SIZE && ns.guard === false && ns.alertPending === 0);

/* ---------- 管理端：名單與標記 ---------- */
const open = await alerts();
const names = open.items.map((a) => a.memberName).sort().join();
ok('沒處理的名單：bob、carl、dave、frank、hank（新的在上面）', names === 'bob,carl,dave,frank,hank' && open.items[0].memberName === 'hank', open.items.map((a) => [a.memberName, a.lastAt]));
const st2 = (await call(boss, 'GET', '/api/admin/state?keep')).data;
ok('管理端那一包：沒處理的 5 筆', st2.alertPending === 5, st2.alertPending);
const mark = await call(boss, 'PUT', `/api/admin/club/alerts/${ab.id}`, { status: 'false', note: '他是在測試網路' });
ok('標 bob 那一列「誤判」：成功，記下備註與時間', mark.status === 200 && mark.data.alert.status === 'false' && mark.data.alert.note === '他是在測試網路' && mark.data.alert.handledAt, mark.data);
const open2 = await alerts(), all2 = await alerts('?status=all');
ok('標過的不在「沒處理」裡，在「全部」裡', !open2.items.some((a) => a.id === ab.id) && all2.items.some((a) => a.id === ab.id && a.status === 'false'));
const back = await call(boss, 'PUT', `/api/admin/club/alerts/${ab.id}`, { status: 'open' });
ok('改回「沒處理」：處理時間清掉', back.status === 200 && back.data.alert.status === 'open' && !back.data.alert.handledAt, back.data);
const bad = await call(boss, 'PUT', `/api/admin/club/alerts/${ab.id}`, { status: 'whatever' });
const missing = await call(boss, 'PUT', '/api/admin/club/alerts/g0000000000', { status: 'done' });
ok('看不懂的狀態 400、沒有這一列 404', bad.status === 400 && missing.status === 404, { bad: bad.status, missing: missing.status });
const amyList = await call(amy, 'GET', '/api/admin/club/alerts');
const amyMark = await call(amy, 'PUT', `/api/admin/club/alerts/${ab.id}`, { status: 'done' });
ok('會員看不到名單、也改不了', amyList.status === 401 && amyMark.status === 401, { list: amyList.status, mark: amyMark.status });
const page = await alerts('?limit=2');
const page2 = await alerts('?limit=2&cursor=' + encodeURIComponent(page.next));
ok('一頁一頁讀：每頁 2 列，下一頁接得上、不重複', page.items.length === 2 && page2.items.length === 2 && !page2.items.some((a) => page.items.some((b) => b.id === a.id)), { page, page2 });

/* ---------- 同一次觀看只有一列；升級時重新變成沒處理 ---------- */
await call(boss, 'PUT', `/api/admin/club/alerts/${ad.id}`, { status: 'done' });
await call(dave, 'GET', `/media/${B}/index.m3u8`, undefined, BROWSER);
await app.guardSettle();
const dRows = (await alerts('?status=all')).items.filter((a) => a.memberName === 'dave');
ok('dave 同一次觀看再要一次：還是只有一列，業主標的「已處理」不變（等級沒升）', dRows.length === 1 && dRows[0].status === 'done', dRows);
now += 31 * 60e3;
await segs(dave, B, { headers: { 'user-agent': 'yt-dlp/2026.11' }, each: 100 });
const dRows2 = (await alerts('?status=all')).items.filter((a) => a.memberName === 'dave');
ok('超過 30 分鐘再抓：新的一次觀看、新的一列（沒處理）', dRows2.length === 2 && dRows2.some((a) => a.status === 'open' && /yt-dlp/.test(a.signals.D.why)), dRows2.map((a) => [a.status, a.level]));

console.log(`\n${pass} 項通過、${fail} 項沒過`);
process.exit(fail ? 1 : 0);
