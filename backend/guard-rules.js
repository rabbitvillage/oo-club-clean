/*
 * 偷偷下載預警的規則（業主版-FR-021）
 * ------------------------------------------------------------
 * 六種跡象怎麼量、權重、門檻，全部在這一個檔案。純計算：不碰資料庫、不連網路，好測。
 * 誰在用：看門的小型後台（backend/guard.js 的 WatchGuard，一位會員一個），與這台電腦的開發伺服器、檢查（同一份程式）。
 * 規劃：Docs/plan/業主交付版-偷偷下載預警-規劃.md；門檻的來源（量基準的結果）：Docs/FR/業主版-FR-021-偷偷下載預警.md。
 *
 * 一位會員的狀態 S（可以整個存成 JSON）：
 *   v     影片代號 → 這一次觀看 W（同一支影片超過 RULES.idleMs 沒有請求，下一次算新的一次觀看）
 *   fp    「協定|連線指紋」→ 最後一次在開網頁時看到的時間（E 用）
 *   plays 影片代號 → 網頁最後一次回報「開始播放／看了多久」的時間（C 用）
 *
 * 後台交來的事件 ev（at 都是毫秒）：
 *   { t: 'page', fp, proto }                                     開網頁（片庫清單）：記下這個登入狀態用的連線指紋
 *   { t: 'play', video }                                         網頁回報開始播放、看了多久
 *   { t: 'open', video, rid, kind: 'file', start, size, secs, facts }   整個檔案的一個請求開始送（start：從第幾個位元組）
 *   { t: 'flow', video, rid, bytes }                             這個請求已經送出多少位元組（每 RULES.flowStep 回報一次）
 *   { t: 'close', video, rid, bytes }                            這個請求結束（送完或對方中斷）
 *   { t: 'open', video, kind: 'seg', n, at, dur, secs, facts }    一段一段播的第 n 段（at：這一段從第幾秒開始；dur：幾秒）
 *   { t: 'open', video, kind: 'list', secs, facts }               一段一段播的播放清單
 * facts：{ ua, dest, mode, site, ref, fp, proto, asn, cc, place }（place 是 IP 加鹽之後的代號，原始 IP 不會進到這裡）
 *
 * 回傳（只有和某支影片有關的事件才有）：{ video, watch, level, score, sig, raised, save }
 *   level：0 沒事、1 留意、2 疑似、3 很可能；raised：這一次觀看的等級比之前高；save：要寫進（或更新）名單
 *   sig：每一項 { s: 0～1 的強度, ...說明用的數字 }
 */

export const RULES = {
  idleMs: 30 * 60e3,          // 同一支影片超過這麼久沒有請求，下一次算新的一次觀看
  keepMs: 24 * 3600e3,        // 看門後台裡的紀錄留多久
  pageFpMs: 6 * 3600e3,       // 網頁的連線指紋記多久（E）
  flowStep: 8 * 1024 * 1024,  // 整個檔案的請求，每送出這麼多回報一次（backend/guard.js 的 countBody）
  // A 抓得比看得快：「抓到的內容」比「經過的時間」多幾秒。從 from 開始算，到 full 算滿。
  //   基準（FR-021）：瀏覽器最多超前約 80 秒（WebKit），Chromium 約 15～45 秒；下載器抓多快就超前多少。
  //   短的影片整支都抓不到 300 秒：算滿的門檻改成片長的 80%（但至少比 from 多 30 秒）。片長不到約 2 分鐘的影片，這一項分不出來
  ahead: { from: 120, full: 300, ofLength: 0.8, windowS: 120 },
  // B 同時幾條連線分段抓同一支（只算整個檔案）：基準瀏覽器最多 2 條，IDM 預設 8 條
  parallel: { from: 3, full: 6, liveMs: 30e3 },
  // C 有抓、沒有播放：抓到的內容超過 minSecs 秒、第一個請求之後過了 afterMs，網頁都沒有回報播放
  noPlay: { afterMs: 90e3, minSecs: 60 },
  // F 同一個帳號、同一支影片，windowMs 之內從不同的地方抓
  places: { windowMs: 2 * 60e3 },
  // 權重（每一項強度 × 權重，再用「至少有一項成立」的算法合起來：1 − Π(1 − 權重 × 強度)）
  //   A、B 最有力；D 是程式自己報上名字（curl、ffmpeg…）時單獨就到「疑似」，只是少了瀏覽器的標頭時只到「留意」；
  //   E 在正式站量過之前先保守：單獨只到「留意」；C、F 只用來加強
  weights: { A: 0.9, B: 0.9, C: 0.35, D: 0.8, E: 0.5, F: 0.5 },
  levels: [0.3, 0.6, 0.85],   // 到這個分數算：留意、疑似、很可能
  saveEveryMs: 15e3,          // 已經在名單上的那一次觀看，數字變了最多多久更新一次名單
};
export const LEVEL_NAMES = ['沒事', '留意', '疑似', '很可能'];
export const SIGNAL_NAMES = { A: '抓得比看得快', B: '同時好幾條連線分段抓', C: '有抓、沒有播放', D: '請求不像瀏覽器的播放器', E: '網頁和影片的連線指紋不一樣', F: '同時從不同的地方抓' };

// 下載工具、程式常見的自我介紹（User-Agent）
const TOOL_UA = /\b(curl|wget|aria2|lavf|ffmpeg|yt-dlp|youtube-dl|python|go-http-client|okhttp|java\/|libwww|httpie|node-fetch|axios|undici|got\b|idm|internet download manager|motrix|n_m3u8dl|m3u8dl|streamlink|libcurl|powershell|postman|insomnia)/i;
// 說自己是一般瀏覽器（這些瀏覽器一定會帶 Sec-Fetch-* 這組標頭）
const BROWSER_UA = /(Chrome|Chromium|Firefox|Edg|OPR)\/\d|Version\/\d[\d.]* .*Safari\//;
// iPhone、iPad、Mac 的系統播放元件：標頭和一般網頁不一樣，還沒在正式站量過，先不用標頭與指紋判斷它
const COREMEDIA = /AppleCoreMedia/;
// Safari 系（含 iPhone 上所有瀏覽器）播「整個檔案」的影片時，本來就會一口氣抓很多（基準：WebKit 幾秒內抓完整個檔案），A 不算它
export const safariLike = (ua) => COREMEDIA.test(ua || '') || (/AppleWebKit\//.test(ua || '') && !/(Chrome|Chromium|Edg|OPR|Firefox)\//.test(ua || ''));

export const fresh = () => ({ v: {}, fp: {}, plays: {} });
const clamp = (x) => Math.max(0, Math.min(1, x));
const ramp = (x, from, full) => (x <= from ? 0 : clamp((x - from) / (full - from)));

// D：一個請求的標頭像不像瀏覽器的播放器。回傳 { s, why }
export function headerCheck(f) {
  const ua = String(f.ua || '');
  if (!ua) return { s: 1, why: '沒有自我介紹（User-Agent）' };
  const tool = ua.match(TOOL_UA);
  if (tool) return { s: 1, why: `自我介紹是程式：${tool[1]}` };
  if (COREMEDIA.test(ua)) return { s: 0, why: '' };
  if (!f.dest && !f.mode && !f.site) return { s: BROWSER_UA.test(ua) ? 0.7 : 0.5, why: '說自己是瀏覽器，卻沒有瀏覽器一定會帶的標頭（Sec-Fetch-*）' };
  if (f.mode === 'navigate') return { s: 0.6, why: '直接打開影片網址（不是網頁裡的播放器）' };
  if (f.site && f.site !== 'same-origin') return { s: 0.5, why: `不是從自己的網站發出的（${f.site}）` };
  if (f.dest && !['video', 'audio', 'empty'].includes(f.dest)) return { s: 0.4, why: `請求的用途不是播放（${f.dest}）` };
  return { s: 0, why: '' };
}

function watchOf(S, video, now) {
  let W = S.v[video];
  if (!W || now - W.last > RULES.idleMs) {
    W = S.v[video] = { id: `${video}-${now.toString(36)}`, first: now, last: now, secs: 0, size: 0, open: {}, flows: [], segs: {}, played: false, places: {}, asn: {}, hdr: { s: 0, why: '' }, fp: { s: 0 }, best: {}, level: 0 };
  }
  W.last = now;
  return W;
}

// 把舊的拿掉：太久沒動的觀看、過期的指紋與播放回報
export function prune(S, now) {
  for (const [k, W] of Object.entries(S.v)) if (now - W.last > RULES.keepMs) delete S.v[k];
  for (const [k, t] of Object.entries(S.fp)) if (now - t > RULES.pageFpMs) delete S.fp[k];
  for (const [k, t] of Object.entries(S.plays)) if (now - t > RULES.keepMs) delete S.plays[k];
  return Object.keys(S.v).length + Object.keys(S.fp).length + Object.keys(S.plays).length === 0;
}

// 一個請求的地方、標頭、指紋：記進這一次觀看
function noteFacts(S, W, f, now) {
  if (!f) return;
  const h = headerCheck(f);
  if (h.s > W.hdr.s) W.hdr = h;
  if (f.place) W.places[f.place] = now;
  if (f.asn) W.asn[f.asn] = now;
  // E：網頁用的連線指紋（同一種協定）有記錄，影片的卻不在裡面。iPhone 的系統播放元件先不算
  if (f.fp && f.proto && !COREMEDIA.test(f.ua || '')) {
    const known = Object.keys(S.fp).filter((k) => k.startsWith(f.proto + '|'));
    if (known.length && !S.fp[f.proto + '|' + f.fp]) W.fp = { s: 1, proto: f.proto };
  }
  if (f.ua) W.ua = String(f.ua).slice(0, 200);
  if (f.cc) W.cc = f.cc;
}

// 這一次觀看現在的分數
export function judge(S, W, video, now) {
  const sig = {};
  const bps = W.secs > 0 && W.size > 0 ? W.size / W.secs : 0;
  // A：一段一段的，算「連在一起的那一串」涵蓋的秒數 − 這一串開始抓到現在的時間（往前拖進度會變成另一串，不會累加）
  let segAhead = 0, segSecs = 0;
  const ns = Object.keys(W.segs).map(Number);
  if (ns.length) {
    const last = W.lastSeg;
    let lo = last, hi = last;
    while (W.segs[lo - 1]) lo--;
    while (W.segs[hi + 1]) hi++;
    let secs = 0, t0 = Infinity;
    for (let n = lo; n <= hi; n++) { secs += W.segs[n][1]; t0 = Math.min(t0, W.segs[n][2]); }
    segAhead = secs - (now - t0) / 1000;
    for (const n of ns) segSecs += W.segs[n][1];
  }
  // A：整個檔案的，算最近 windowS 秒內送出的內容（換算成秒）− 這段時間（觀看開始不到 windowS 秒的，用開始到現在）
  let fileAhead = 0, fileSecs = 0;
  if (bps && !safariLike(W.ua)) {
    const span = Math.min(RULES.ahead.windowS, Math.max(1, (now - W.first) / 1000));
    const recent = W.flows.filter(([t]) => now - t <= span * 1000).reduce((n, [, b]) => n + b, 0);
    fileAhead = recent / bps - span;
  }
  if (bps) fileSecs = W.flows.reduce((n, [, b]) => n + b, 0) / bps;
  const ahead = Math.max(segAhead, fileAhead, W.best.ahead || 0);
  W.best.ahead = ahead;
  const full = W.secs > 0 ? Math.max(RULES.ahead.from + 30, Math.min(RULES.ahead.full, W.secs * RULES.ahead.ofLength)) : RULES.ahead.full;
  sig.A = { s: ramp(ahead, RULES.ahead.from, full), ahead: Math.round(ahead) };
  // B：同時在送、起點不同的請求有幾條（最近 liveMs 內還有動靜的才算）
  const live = Object.values(W.open).filter((o) => now - o.last <= RULES.parallel.liveMs);
  const par = new Set(live.map((o) => o.start)).size;
  W.best.par = Math.max(W.best.par || 0, par);
  sig.B = { s: W.best.par >= RULES.parallel.from ? ramp(W.best.par, RULES.parallel.from - 1, RULES.parallel.full) : 0, par: W.best.par };
  // C：抓到的內容夠多、時間也夠久，網頁卻沒有回報播放
  const got = segSecs + fileSecs;
  const played = S.plays[video] && S.plays[video] >= W.first - 60e3;
  sig.C = { s: !played && got >= RULES.noPlay.minSecs && now - W.first >= RULES.noPlay.afterMs ? 1 : 0, got: Math.round(got) };
  // D、E：請求本身
  sig.D = { s: W.hdr.s, why: W.hdr.why };
  sig.E = { s: W.fp.s };
  // F：同一段時間從不同的地方
  const places = Object.values(W.places).filter((t) => now - t <= RULES.places.windowMs).length;
  W.best.places = Math.max(W.best.places || 0, places);
  sig.F = { s: W.best.places >= 2 ? 1 : 0, places: W.best.places, asns: Object.keys(W.asn).length };
  // 合起來
  let miss = 1;
  for (const k of Object.keys(RULES.weights)) miss *= 1 - RULES.weights[k] * (sig[k] ? sig[k].s : 0);
  const score = Math.round((1 - miss) * 1000) / 1000;
  const level = RULES.levels.filter((x) => score >= x).length;
  return { score, level, sig };
}

/*
 * 收一件事，更新狀態。回傳這支影片現在的判斷（和影片無關的事件回傳 null）。
 * 等級只會往上：同一次觀看已經到「疑似」，之後就算變慢也不會降回去（名單上記的是這一次觀看最嚴重的時候）
 */
export function apply(S, ev, now) {
  if (!ev || typeof ev !== 'object') return null;
  if (ev.t === 'page') {
    if (ev.fp && ev.proto) S.fp[ev.proto + '|' + ev.fp] = now;
    return null;
  }
  if (ev.t === 'play') { if (ev.video) S.plays[ev.video] = now; return null; }
  const video = String(ev.video || '');
  if (!video) return null;
  const W = watchOf(S, video, now);
  if (ev.secs > 0) W.secs = Number(ev.secs);
  if (ev.size > 0) W.size = Number(ev.size);
  if (ev.t === 'open') {
    noteFacts(S, W, ev.facts, now);
    if (ev.kind === 'file') W.open[ev.rid] = { start: Number(ev.start) || 0, bytes: 0, t0: now, last: now };
    if (ev.kind === 'seg' && Number.isInteger(ev.n) && ev.n >= 0 && ev.n < 100000) {
      if (!W.segs[ev.n]) W.segs[ev.n] = [Number(ev.at) || 0, Number(ev.dur) || 0, now];
      W.lastSeg = ev.n;
    }
  } else if (ev.t === 'flow' || ev.t === 'close') {
    const o = W.open[ev.rid];
    if (o) {
      const b = Math.max(0, Number(ev.bytes) || 0);
      if (b > o.bytes) { W.flows.push([now, b - o.bytes]); o.bytes = b; }
      o.last = now;
      if (ev.t === 'close') delete W.open[ev.rid];
    }
    // 只留 A 用得到的那一段時間
    const cut = now - (RULES.ahead.windowS + 30) * 1000;
    if (W.flows.length > 64 && W.flows[0][0] < cut) {
      const old = W.flows.filter(([t]) => t < cut).reduce((n, [, b]) => n + b, 0);
      W.flows = [[cut, old], ...W.flows.filter(([t]) => t >= cut)];
    }
  } else return null;
  const out = judge(S, W, video, now);
  const raised = out.level > W.level;
  if (raised) W.level = out.level;
  // 要不要寫進名單（save）：第一次到「疑似」以上、等級升高時一定寫；已經在名單上的，數字變了（同時幾條、超前幾秒…）
  // 每 RULES.saveEveryMs 最多更新一次，業主看到的是這一次觀看最新、最完整的數字，又不會每一段都寫一次資料庫。
  // 分數變低的不更新（例如之後才收到播放回報）：名單記的是這一次觀看最嚴重的時候
  const digest = JSON.stringify([out.score, W.best, W.hdr.s, W.fp.s]);
  const save = W.level >= 2 && (raised || (out.score >= (W.savedScore || 0) && digest !== W.saved && now - (W.savedAt || 0) >= RULES.saveEveryMs));
  if (save) { W.saved = digest; W.savedAt = now; W.savedScore = out.score; }
  return { video, watch: W.id, level: W.level, score: out.score, sig: out.sig, raised, save, first: W.first, facts: { ua: W.ua || '', cc: W.cc || '', asns: Object.keys(W.asn) } };
}
