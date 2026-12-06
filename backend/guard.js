/*
 * 偷偷下載預警：看門的小型後台與送片時的記錄（業主版-FR-021）
 * ------------------------------------------------------------
 * 後台每送一次 R2 影片（整個檔案的一個請求、一段一段播的一段），就把摘要交給這位會員的看門後台；
 * 它照 backend/guard-rules.js 算出這一次觀看像不像在用下載器，到「疑似」以上由後台寫進名單（backend/alerts.js）。
 *
 * 三個用法：
 *   WatchGuard        Cloudflare 上的看門後台（Durable Object『能記住狀態的小型後台』，一位會員一個，和直播聊天室同一種）。
 *                     宣告在 cloudflare.config.ts（GUARD），由 backend/worker.js 匯出。
 *   makeLocalGuard()  這台電腦的開發伺服器與檢查用：同一套規則，狀態放在記憶體裡。
 *   factsOf、countBody、placeOf   送片的地方用的小工具（backend/app.js）。
 *
 * 規矩：
 *   - 只記錄、不擋人：看門後台出錯、太慢，影片照樣送（呼叫的地方都在背景做、錯誤吞掉）。
 *   - 不存原始 IP：送進來的 IP 在這裡馬上換成「當天的隨機鹽 + IP」的代號，鹽每天換、舊的丟掉，代號就算不回是誰。
 *   - 狀態只留 24 小時（RULES.keepMs）：過了就整個清掉。
 */
import { RULES, apply, fresh, prune } from './guard-rules.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/*
 * 看門後台的核心：load、save 由外面給（Cloudflare 上是 Durable Object 的儲存空間；這台電腦是記憶體）。
 * 一位會員一份。同時來的事件一件一件排隊做（queue）：狀態還沒讀進來的時候同時來好幾件，不排的話每一件各讀一份、各改各的，
 * 後存的會蓋掉先存的（tests/guard-math.mjs「同時來的事件」那一項）。Cloudflare 上的 Durable Object 本來就會擋住這種情況，這裡多一層保險
 */
export function makeGuardCore({ load, save, clock = Date.now }) {
  let S = null;
  let queue = Promise.resolve();
  const inLine = (job) => { const run = queue.then(job); queue = run.catch(() => {}); return run; };
  // 地方的代號：當天的隨機鹽 + IP 的雜湊取前 8 位元組。鹽存在狀態裡（S.salt），換日就換一把、舊的丟掉
  async function placeOf(ip, now) {
    if (!ip) return '';
    const day = dayOf(now);
    if (!S.salt || S.salt.day !== day) S.salt = { day, v: hex(crypto.getRandomValues(new Uint8Array(16))) };
    return hex(await crypto.subtle.digest('SHA-256', enc.encode(S.salt.v + '|' + ip))).slice(0, 16);
  }
  return {
    handle: (ev) => inLine(async () => {
      const now = clock();
      if (!S) S = (await load()) || fresh();
      if (ev && ev.facts && ev.ip) ev.facts.place = await placeOf(ev.ip, now);
      if (ev) delete ev.ip;   // 原始 IP 用完就丟，不放進狀態
      const out = apply(S, ev, now);
      const empty = prune(S, now);
      if (empty) S = null;
      await save(empty ? null : S);
      return out;
    }),
    // 定時清理：太久沒動的就整個拿掉。回傳還有沒有東西
    sweep: () => inLine(async () => {
      if (!S) S = (await load()) || fresh();
      const empty = prune(S, clock());
      if (empty) S = null;
      await save(empty ? null : S);
      return !empty;
    }),
  };
}

// Cloudflare 上的看門後台：一位會員一個（backend/worker-core.js 用會員代號找到它）
export class WatchGuard {
  constructor(ctx) {
    this.ctx = ctx;
    this.core = makeGuardCore({
      load: () => ctx.storage.get('s'),
      save: async (S) => {
        if (S) { await ctx.storage.put('s', S); if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 3600e3); }
        else await ctx.storage.deleteAll();
      },
    });
  }
  async fetch(request) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    let ev = null;
    try { ev = await request.json(); } catch { return new Response(null, { status: 400 }); }
    const out = await this.core.handle(ev);
    return Response.json(out || {});
  }
  // 每小時看一次：還有東西就再排下一次，沒有就清乾淨、不再排
  async alarm() {
    if (await this.core.sweep()) await this.ctx.storage.setAlarm(Date.now() + 3600e3);
  }
}

// 這台電腦的開發伺服器與檢查用：同一套規則，一位會員一份放在記憶體。回傳和正式站同樣的呼叫方式 (會員代號, 事件) → 判斷
export function makeLocalGuard({ clock = Date.now } = {}) {
  const cores = new Map();
  const call = async (member, ev) => {
    let c = cores.get(member);
    if (!c) {
      let saved = null;
      c = makeGuardCore({ load: async () => (saved ? JSON.parse(saved) : null), save: async (S) => { saved = S ? JSON.stringify(S) : null; }, clock });
      cores.set(member, c);
    }
    return c.handle(JSON.parse(JSON.stringify(ev)));   // 和正式站一樣經過一次 JSON：送不過去的東西這裡就會發現
  };
  call.reset = () => cores.clear();
  return call;
}

// 正式站：會員代號 → 那位會員的看門後台。回傳的呼叫方式和 makeLocalGuard 一樣
export function remoteGuard(ns) {
  return async (member, ev) => {
    const r = await ns.getByName(member).fetch('https://guard/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ev) });
    return r.ok ? r.json() : null;
  };
}

/*
 * 一個請求的特徵（交給看門後台）：自我介紹、瀏覽器的 Sec-Fetch-* 標頭、從哪一頁來、連線指紋與協定、網路業者、國家、IP。
 * IP 只在送進看門後台的路上用一次，那裡馬上換成代號。連線指紋用 Cloudflare 給的「加密方式清單的指紋」（tlsClientCiphersSha1）：
 * Chrome 每次連線會打亂延伸欄位的順序，所以延伸欄位的那一個不用。這台電腦沒有 Cloudflare，這些欄位是空的
 */
export function factsOf(request, origin) {
  const h = (k) => request.headers.get(k) || '';
  const cf = request.cf || {};
  const ref = h('referer');
  return {
    ua: h('user-agent').slice(0, 300),
    dest: h('sec-fetch-dest'), mode: h('sec-fetch-mode'), site: h('sec-fetch-site'),
    ref: !ref ? '' : ref.startsWith(origin + '/') ? 'self' : 'other',
    fp: String(cf.tlsClientCiphersSha1 || ''), proto: String(cf.httpProtocol || ''),
    asn: cf.asn ? String(cf.asn) : '', cc: String(cf.country || h('cf-ipcountry') || ''),
    org: String(cf.asOrganization || '').slice(0, 80),
  };
}
export const ipOf = (request) => request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();

/*
 * 數「實際被拿走的位元組」：把影片的內容包一層，每送出 step 回報一次（onFlow），結束或對方中斷時回報（onClose）。
 * 包了之後照樣有背壓：對方拿得慢，這裡就讀得慢，數到的就是對方真的拿走的速度。
 * 回傳 { res: 新的回應, done: 送完（或中斷）時才結束的工作 }：done 要交給 later（Cloudflare 的 waitUntil），回報才送得出去。
 * Cloudflare 上用 FixedLengthStream 保住 Content-Length（拖進度要靠它）；這台電腦沒有它，直接用。
 */
export function countBody(res, { step = RULES.flowStep, onFlow, onClose }) {
  if (!res.body) return { res, done: Promise.resolve() };
  let n = 0, mark = step;
  const ts = new TransformStream({
    transform(chunk, ctrl) {
      ctrl.enqueue(chunk);
      n += chunk.byteLength;
      if (n >= mark) { mark = n + step; try { onFlow(n); } catch { /* 回報失敗不影響影片 */ } }
    },
  });
  const done = res.body.pipeTo(ts.writable).then(() => true, () => false).then((whole) => { try { return onClose(n, whole); } catch { return null; } });
  let body = ts.readable;
  const len = Number(res.headers.get('content-length'));
  // eslint-disable-next-line no-undef
  if (typeof FixedLengthStream === 'function' && len > 0) { const f = new FixedLengthStream(len); ts.readable.pipeTo(f.writable).catch(() => {}); body = f.readable; }
  return { res: new Response(body, { status: res.status, headers: res.headers }), done };
}
