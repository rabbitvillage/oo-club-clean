/*
 * 後台的核心：網站與管理端向它要資料
 * ------------------------------------------------------------
 *   /api/catalog.js   片庫清單。網站載入時先讀它。
 *   /media/影片代號    影片內容，支援拖進度。
 *   /art/圖片代號      影片的 logo、橫幅、縮圖（放在影片旁邊的圖片）。
 *   /frame/名字.jpg    沒有縮圖的影片，從它截出來的第一幀（FR-047，見 backend/frames.js）。任何人都拿得到，和縮圖一樣。
 *   /pic/檔名          廣告版位的圖片（母版-FR-007，見 backend/spots.js）。任何人都拿得到；現在正在顯示的廣告跟著片庫清單一起給（spots）。
 *   /cimg/創作者代號/檔名   創作者上傳的頭像、封面（業主版-FR-013，見 backend/creator-images.js）。任何人都拿得到。
 *   /sub/字幕代號      影片旁邊的 .ass 字幕（FR-040）。和影片內容同一條規則：只給登入的會員與管理員。
 *                     一律由後台轉送（字幕很小；而且播放頁要用程式讀它，PikPak 的臨時網址不允許別的網站用程式讀）。
 *                     MKV 內建的文字字幕（母版-FR-008）也從這裡給，第一次要時才抽出來存進 R2；
 *                     字型是 /sub/字幕代號/f第幾個（外掛的字幕也帶得到同一支影片抽好的字型）。見 backend/mkvsubs.js
 *   /api/admin/…      管理端（見 backend/admin.js）。
 *   /api/auth/…、/api/me/…   會員：註冊、登入、觀看進度（見 backend/members.js）。
 *   /api/streams/直播代號/poster   正在播的直播的畫面，給首頁的直播輪播當底圖（見 backend/streams.js）。
 *                             正在播的直播清單不另外開網址，跟著片庫清單一起給（streams）。
 *   /api/seen         流量統計：網站的頁面送來「看了哪一頁、開始播放、看了多久」（母版-FR-006，見 backend/stats.js）。
 *                     管理端看統計是 /api/admin/stats（經過管理端的登入檢查）。
 *
 * 這份程式不管跑在哪裡都一樣：自己的電腦（tools/dev.mjs）或 Cloudflare（backend/worker.js）。
 * 帳密、資料庫、要讀哪個資料夾，都由外面傳進來（cfg），這裡不保存、不印出。
 * 影片的檔名與在網路硬碟裡的位置，不會送到網站上（只有登入後的管理端看得到）。
 *
 * 有資料庫（cfg.db）時：網站只看得到管理端「已上架」的影片，內容以管理端填的為準；
 *   影片內容只有登入的會員（或管理員）拿得到；片庫清單會順便帶上「目前登入的是誰」與他的觀看進度。
 * 沒有資料庫時：PikPak 資料夾裡的影片全部顯示（最早的做法，保留給沒有資料庫的情況）。
 *
 * 影片有兩個來源（FR-041）：PikPak（下面兩種送法），與 R2（cfg.media 是 R2 儲存桶；獨立的上片管線，見 backend/r2.js）。
 *   R2 的影片、圖片、字幕一律由後台從儲存桶送，沒有直連。網址一樣是 /media、/art、/sub 加代號，網站不用分辨是哪一種。
 *
 * PikPak 的檔案有兩種送法（cfg.mode）：
 *   relay     轉送：後台邊從 PikPak 讀、邊送給瀏覽器。
 *   redirect  直連：後台只告訴瀏覽器 PikPak 的臨時網址，檔案從 PikPak 直接到瀏覽器。正式網站用這個。
 */
import { scanLibrary, openMedia, resolveLink } from './pikpak.js';
import { makeStore } from './store.js';
import { merge, movedVideos, publicCatalog, adminState, sizeText } from './library.js';
import { makeAdmin } from './admin.js';
import { makeSessions } from './auth.js';
import { makeMembers, publicMember, modeOf } from './members.js';
import { makeAniList } from './anilist.js';
import FEATURES from './features.js';
import { makeStreams } from './streams.js';
import { makeR2, withR2, isR2 } from './r2.js';
import { makeWm, wmInfo, wmActive } from './wm.js';
import { makeFrames } from './frames.js';
import { decide, denied } from './access.js';
import { makeClubApi, isClubPath } from './club-api.js';
import { makePointBridge } from './point-bridge.js';
import { makeStats, partsOf, DEFAULT_TZ } from './stats.js';
import { makeSpots, spotsPublic, spotsAdmin } from './spots.js';
import { makeMkvSubs, PROBE_MS } from './mkvsubs.js';
import { makeCreatorImages } from './creator-images.js';
import { makePayImages } from './pay-images.js';
import { makeSocialApi, isSocialPath } from './social-api.js';
import { makeGifFiles } from './gif-files.js';
import { makeGifSearch } from './gif-search.js';
import { socialOf, socialPublic } from './social-rules.js';
import { factsOf, ipOf, countBody } from './guard.js';

// 副檔名對應的內容類型。PikPak 給的類型是通用的二進位檔，轉送時自己補上正確的。
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif',
};
const reason = (e) => (e.status === 401 || e.status === 403 ? 'auth' : e.status === 404 ? 'folder' : 'offline');

export function createApp(cfg) {
  let cache = null;               // 這一台後台手上的掃描結果（見下面「PikPak 的掃描結果」）
  const nfoCache = new Map();     // .nfo 的內容，檔案沒改就不重讀
  const links = new Map();        // 檔案位置 → 臨時網址（直連時用）
  // cfg.clock：會員制度用的時鐘（業主版-FR-002）；檢查用它把時間往後撥。沒給就是現在的時間
  const store = cfg.db ? makeStore(cfg.db, { clock: cfg.clock || Date.now }) : null;
  const sessions = makeSessions(cfg.adminHash);
  const members = store && makeMembers({ store, passwordRounds: cfg.passwordRounds });
  // 直播：要有資料庫（綁定存在那裡）與 Cloudflare Stream 的客戶子網域（cfg.streamHost）才有；沒有就是整站沒有直播
  const streams = store && cfg.streamHost ? makeStreams({ store, host: cfg.streamHost, fetcher: cfg.streamFetch, ttl: cfg.streamTtl }) : null;
  // R2 的影片（FR-041）：獨立的一條上片管線，見 backend/r2.js。要有資料庫與 R2 儲存桶（cfg.media）才有；沒有就是整站沒有 R2 的影片
  // MKV 內建的字幕（母版-FR-008）：掃描時查有哪幾條，第一次要時才抽；抽好的存在 R2（沒有 R2 時這一台自己記著）。見 backend/mkvsubs.js
  const mkvSubs = makeMkvSubs({ cfg, bucket: cfg.media || null, store });
  const r2 = store && cfg.media ? makeR2({ bucket: cfg.media, store, subs: mkvSubs }) : null;
  // 隱形水印（FR-043）：R2 影片的可選項目，見 backend/wm.js。有 R2 才有
  const wm = r2 ? makeWm({ store, bucket: cfg.media }) : null;
  // 第一幀縮圖（FR-047）：圖存在 R2 儲存桶，所以也要有 R2 才有；沒有就是沒有縮圖的影片照舊用橫幅
  const frames = store && cfg.media ? makeFrames({ store, bucket: cfg.media }) : null;
  // 是不是管理員：這台電腦開發時免登入、用管理端密碼登入、或是有「管理員」身分的會員
  const isAdmin = async (request, me) => !!cfg.adminOpen || (await sessions.check(request)) || (me || (await members.memberOf(request)))?.role === 'admin';
  // 有沒有接 PikPak（業主版-FR-001）：有帳密（cfg.auth）才有。業主交付版不用 PikPak，影片全部在 R2，
  // 這時不連 PikPak、不會因為「清單舊了」去重掃；R2 的變動照舊由上片管線同步進來（syncR2）
  const pikpak = !!cfg.auth;
  // 會員制度的網址（業主版-FR-002）：/api/creators、/api/fan/、/api/creator/，與管理端的 /api/admin/club/（見 backend/club-api.js）
  // 儲值服務 point.example.com（業主版-FR-006）：cfg.pointOrigin 是它的網址（https://point.example.com）。沒給就是還沒開通，「儲值」入口回 404。
  // bridge 是 club 這一邊的橋（backend/point-bridge.js）：這裡只用它產生一次性憑證；換登入、查餘額、入點只走服務連線（backend/point-entry.js）
  // admin 是儲值服務給業主用的入口（P3）：正式站是服務連線 env.POINT（point/backend/admin-entry.js 的 PointAdmin），這台電腦是 point/backend/admin.js
  const point = store && cfg.pointOrigin ? { origin: cfg.pointOrigin, bridge: makePointBridge({ db: cfg.db, store }), admin: cfg.pointAdmin || null } : null;
  // 創作者上傳的圖片（業主版-FR-013）：檔案存在 R2 儲存桶，所以要有資料庫與 R2 才有；沒有就是不能放頭像與封面
  const images = store && cfg.media ? makeCreatorImages({ store, bucket: cfg.media, clock: cfg.clock || Date.now }) : null;
  // 收款碼的圖片（業主版-FR-017）：存在 R2 儲存桶，所以要有資料庫與 R2 才有；沒有就是收款方式放不了圖
  const payImages = store && cfg.media ? makePayImages({ bucket: cfg.media }) : null;
  // 直播中的打賞（業主版-FR-017）：確認收款之後送到那一場直播的聊天室。cfg.announce 是聊天室的入口（正式站 backend/worker-core.js、這台電腦 tools/dev.mjs）。
  // 這一場沒在播就不送（下一場開始時聊天室會清空，送了也沒人看到）；session 是這一場的代號，和聊天室連線時用的同一個
  const announce = cfg.announce && streams ? async (liveId, data) => { const s = await streams.find(liveId); if (s) await cfg.announce(liveId, data, s.video || s.id); } : null;
  // 儲值服務（point，業主版-FR-006）不再交給會員制度：點數制作廢（業主版-FR-017），網站上沒有儲值的入口
  const club = store && makeClubApi({ store, members, isAdmin, images, payImages, announce });
  // 社群互動（業主版-FR-018）：留言與回覆、心情反應、GIF 面板（/api/social/…，見 backend/social-api.js）。
  // 站內 GIF 庫的檔案存在 R2 儲存桶（沒有 R2 就沒有站內 GIF 庫，外部的 GIF 服務照樣能用）；cfg.gifFetch 是檢查時換掉外部 GIF 服務用的
  const gifFiles = store && cfg.media ? makeGifFiles({ bucket: cfg.media }) : null;
  const gifSearch = store ? makeGifSearch({ store, fetcher: cfg.gifFetch || null }) : null;
  const social = store && makeSocialApi({ store, members, isAdmin, gifFiles, gifSearch });

  // 誰能看這支影片（業主版-FR-002）：影片內容、字幕、水印分段都問它；規則只有一套，在 backend/access.js
  async function gate(request, videoId) {
    const me = await members.memberOf(request);
    const admin = await isAdmin(request, me);
    const row = await store.accessOf(videoId, me ? me.id : null);
    return { ...decide(row, { me, admin }), me, admin, row };
  }
  /*
   * 偷偷下載預警（業主版-FR-021）：送 R2 影片時，把摘要交給這位會員的看門後台（cfg.guard：正式站是 backend/worker-core.js 接的
   * Durable Object，這台電腦是 tools/dev.mjs 的 makeLocalGuard）。判斷到「疑似」以上寫進名單（store.saveAlert）。
   * 只看登入的會員：管理員、看自己影片的創作者不看；訪客沒有帳號可以追。
   * 只記錄、不擋人：全部在背景做（later），看門後台出錯或太慢，影片照樣送。規則在 backend/guard-rules.js
   */
  const guardJobs = new Set();   // 還沒做完的回報（檢查用 handle.guardSettle 等它們做完）
  const guardOn = (g) => !!(cfg.guard && store && g && g.ok && g.me && !g.admin && !(g.row && g.row.creator_member === g.me.id));
  function watchReport(memberId, ev, later) {
    const job = (async () => {
      const out = await cfg.guard(memberId, ev);
      if (out && out.save) await store.saveAlert(memberId, out);
    })().catch(() => { /* 看門後台出錯：不影響看影片 */ });
    guardJobs.add(job);
    job.finally(() => guardJobs.delete(job));
    if (later) later(job);
    return job;
  }
  // 整個檔案的一個請求：開始送、每送出一段、結束，依序回報（排成一串，看門後台收到的順序才不會亂）
  function watchFile(request, res, g, item, later) {
    if (!guardOn(g) || request.method !== 'GET' || !(res.status === 200 || res.status === 206) || !res.body) return res;
    const who = g.me.id, base = { video: item.id, rid: crypto.randomUUID().slice(0, 12) };
    const start = Number(((request.headers.get('range') || '').match(/^bytes=(\d+)-/) || [])[1] || 0);
    let chain = watchReport(who, { t: 'open', kind: 'file', ...base, start, size: item.bytes || 0, secs: Number(g.row.secs) || 0, facts: factsOf(request, new URL(request.url).origin), ip: ipOf(request) }, later);
    const next = (ev) => (chain = chain.then(() => watchReport(who, ev, later)));
    const { res: out, done } = countBody(res, { step: cfg.guardStep, onFlow: (n) => { next({ t: 'flow', ...base, bytes: n }); }, onClose: (n) => next({ t: 'close', ...base, bytes: n }) });
    if (later) later(done);
    return out;
  }
  // 流量統計（母版-FR-006）：要有資料庫才有，見 backend/stats.js。
  // 看的人是誰：管理員自己的瀏覽不算（用管理端密碼登入、或管理員身分的會員；這台電腦「免登入」的開發模式不算管理員，才看得到數字）
  const stats = store && makeStats({
    db: cfg.db, store, clock: cfg.clock,
    who: async (request) => {
      if (await sessions.check(request)) return 'admin';
      const me = await members.memberOf(request);
      return me ? (me.role === 'admin' ? 'admin' : 'member') : 'guest';
    },
  });
  // 廣告版位（母版-FR-007）：設定存在資料庫、圖片存在 R2 儲存桶，所以兩樣都要有才有；沒有就是整站沒有廣告。
  // 起訖日期照流量統計的時區算「今天」（和流量頁的每一天同一個定義）
  const today = async () => partsOf((cfg.clock || Date.now)(), stats ? await stats.tz() : DEFAULT_TZ).day;
  const spots = store && cfg.media ? makeSpots({ store, bucket: cfg.media, today }) : null;

  /*
   * PikPak 的掃描結果（裡面有哪些影片與圖片）存一份在資料庫，每一台後台共用（FR-039）。
   * 以前每一台後台各記各的、超過一分鐘就自己重掃，而 Cloudflare 上同時有很多台、隨時會換新的，
   * 結果是網站的片庫清單常常要先等一輪 PikPak（實測中位 1.6 秒）才回應。
   * cache 是這一台手上的那一份；at 是掃描的時間，用它和資料庫裡那一份比新舊。
   */
  const STALE = pikpak ? 60000 : Infinity;   // 掃描結果超過一分鐘就算舊了。沒有 PikPak 時永遠不算舊：清單只會因為 R2 同步而變
  const EMPTY = { at: 0, videos: [], assets: new Map(), byId: new Map() };
  // 把一份掃描結果（剛掃到的，或從資料庫讀回來的）變成這一台手上的那一份
  const adopt = (data) => (cache = { at: data.at, root: data.root, videos: data.videos, assets: new Map(data.assets), byId: new Map(data.videos.map((v) => [v.id, v])) });

  // 把一份新的掃描結果存進資料庫給每一台用，並換成這一台手上的那一份
  async function share(data) {
    if (store) {
      const json = JSON.stringify(data);
      // 資料庫一格最多放 2 MB。太大就不存：這一台自己記著，其他台各自掃描（和以前一樣，只是慢）
      if (json.length < 600000) await store.saveScan(data.at, json).catch(() => {});
    }
    return adopt(data);
  }
  // 真的去掃描 PikPak，並存進資料庫給每一台用。
  // R2 的影片不用重新列儲存桶：把上片管線存好的那一份併進來（FR-041）
  // 沒有 PikPak（業主版-FR-001）：PikPak 那一份當成空的，只併入 R2 那一份
  async function rescan() {
    const { videos, assets, root } = pikpak ? await scanLibrary(cfg, nfoCache) : { videos: [], assets: new Map(), root: null };
    // MKV 內建的字幕（母版-FR-008；原站 FR-054）。分兩步，先存、再限時查新的：
    // 背景掃描在 Cloudflare 上只有 30 秒，連查新的一起做會超過，整個被中斷、掃描結果存不進去（原站 2026-11-21 上架後發生過）。
    // 業主版只用 R2（R2 的影片在同步時查，backend/r2.js）；這兩步只對 PikPak 的影片有作用
    const prev = cache ? cache.videos : [];
    const part = r2 ? await r2.load().catch(() => null) : null;
    await mkvSubs.attach(videos, assets, prev, { limit: 0 }).catch(() => {});   // 只沿用查過的，不讀檔案
    const saved = await share(withR2({ at: Date.now(), root, videos, assets: [...assets] }, part));
    const more = await mkvSubs.attach(videos, assets, prev, { until: Date.now() + (cfg.mkvProbeMs ?? PROBE_MS) }).catch(() => 0);
    return more ? share(withR2({ at: Date.now(), root, videos, assets: [...assets] }, part)) : saved;
  }
  // R2 的上片管線同步（FR-041）：重新列一次儲存桶，把新的那一份併進共用的掃描結果。
  // PikPak 的部分沿用資料庫裡共用的那一份，不為了 R2 重掃（R2 的影片不靠 PikPak）；全新的資料庫會先掃一次，掃不到就從空的開始
  // 時間只比原本那一份多 1 毫秒：夠讓別台後台知道「有新的」而換上（它們比的是誰比較新），
  // 又不會把 PikPak 的掃描時間變成「剛剛」——那會讓過期的 PikPak 清單被當成新的，PikPak 連不上時管理端還誤顯示正常
  async function syncR2() {
    const part = await r2.sync();
    const base = (await library('db').catch(() => null)) || EMPTY;
    await share(withR2({ at: (base.at || 0) + 1, root: base.root, videos: base.videos, assets: [...base.assets] }, part));
    return part;
  }
  // 在背景重新掃描。先在資料庫佔位，半分鐘內已經有別台在掃就不重複掃。失敗就繼續用舊的那一份，下一次再試
  async function refresh() {
    try { if (await store.claimScan(Date.now(), 30000)) await rescan(); } catch { /* 下一次再試 */ }
  }

  // 給「送影片、送圖片」與沒有資料庫時用：拿一份掃描結果。
  //   how：false 手上有就用手上的；'db' 重新向資料庫要共用的那一份；true 重新掃描 PikPak
  async function library(how) {
    if (!store) {   // 沒有資料庫：只記在這一台，一分鐘內不重掃（最早的做法）
      if (how !== true && cache && Date.now() - cache.at < STALE) return cache;
      return rescan();
    }
    if (how === true) return rescan();
    if (how !== 'db' && cache) return cache;
    const raw = await store.loadScan();
    return raw ? adopt(JSON.parse(raw)) : rescan();
  }

  /*
   * PikPak 的影片加上資料庫的設定。第一次使用資料庫時，把 PikPak 裡現有的影片全部設成「已上架」，網站看起來和以前一樣。
   * how：這一次要多新的 PikPak 清單
   *   true     一定重新掃描（管理端按「重新讀取 PikPak」）
   *   'fresh'  超過一分鐘就先重新掃描再回應（打開管理端：管理員要看到剛放進去的檔案）
   *   'lazy'   先用記著的那一份馬上回應；超過一分鐘的話，回應之後在背景重新掃描，下一次就是新的（網站的片庫清單，FR-039）
   *   'keep'   記著的那一份不管多久都用（存完東西回傳資料：存的是設定，PikPak 裡的檔案沒有變，FR-037）
   * later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil，不交出去的話回應一送出工作就被中斷）；
   *        沒給就讓它自己在背景跑（這台電腦）
   */
  async function combined(how, admin = false, later = null) {
    // 全部資料一趟讀完（管理端要的會員、直播等也在這一趟），資料庫裡共用的掃描結果也順便看：比手上的新才換
    const read = () => store.snapshot({ admin, scanAt: cache ? cache.at : 0 });
    let snap = await read();
    if (snap.scan.raw && snap.scan.at > (cache ? cache.at : 0)) { try { adopt(JSON.parse(snap.scan.raw)); } catch { /* 存壞了就當成沒有，下面會重掃 */ } }
    let lib = cache, error = null;
    const old = !lib || Date.now() - lib.at > STALE;
    if (how === true || !lib || (how !== 'keep' && how !== 'lazy' && old)) {
      // 掃不到（PikPak 連不上、帳密不對）：有上一次的就繼續用上一次的，並把原因帶出去
      try { lib = await rescan(); } catch (e) { error = reason(e); lib = lib || EMPTY; }
    } else if (how === 'lazy' && old) {
      const job = refresh();
      if (later) later(job);
    }
    // lib.root：PikPak 真的掃到過才算數。手上只有 R2 那一份時（PikPak 還沒掃成功過）先不做，免得把「第一次」用掉、PikPak 的影片之後不會自動上架
    if (!snap.settings.bootstrapped && !error && (lib.root || !r2)) {
      // 只有 PikPak 的影片：R2 的影片一律從草稿開始，由上片管線登記（FR-041）。
      // 「資料庫裡還沒有影片」也只看 PikPak 的：先登記過 R2 的草稿，不算
      if (!snap.videos.some((r) => !isR2(r.path)) && lib.videos.length) await store.importVideos(lib.videos.filter((v) => v.source !== 'r2').map((v) => ({ id: v.id, path: v.path })), 'published');
      await store.setSetting('bootstrapped', true);
      snap = await read();
    }
    // 檔案被搬到別的資料夾（例如改成一部作品一個資料夾）：把原本的設定接到新的位置，不必重新匯入、重新上架
    if (!error && lib.videos.length) {
      // R2 的影片不參加（FR-041）：兩條線各管各的，不會因為檔名一樣，就把 PikPak 影片的設定（包含「已上架」）接到 R2 的影片上
      const moved = movedVideos(lib.videos.filter((v) => v.source !== 'r2'), snap.videos.filter((r) => !isR2(r.path)));
      if (moved.length) {
        for (const m of moved) await store.moveVideo(m.from, m.to, m.path);
        snap = await read();
      }
    }
    return { lib, snap, items: merge(lib, snap), error };
  }

  // 片庫裡的一支 MKV（管理端準備內建字幕用）。手上那一份沒有就向資料庫要共用的那一份
  async function mkvVideo(id) {
    let v = (await library(false)).byId.get(id);
    if (!v && store) v = (await library('db')).byId.get(id);
    if (!v || v.ext !== 'mkv') throw Object.assign(new Error('找不到這支 MKV。'), { status: 404 });
    return v;
  }

  const admin = store && makeAdmin({
    store,
    adminHash: cfg.adminHash,
    isAdmin,
    members,
    anilist: makeAniList(),            // 整理管理端頁面交來的 AniList 資料（backend/anilist.js）；後台不自己連 AniList
    ai: cfg.ai || null,                // Workers AI：把英文介紹翻成日文。沒有時改用日文維基百科的介紹
    r2: r2 && { handle: r2.handle, sync: syncR2, remove: r2.remove },   // R2 的上片管線（FR-041）與刪除（FR-042）；沒有接上 R2 儲存桶時是 null
    wm,                                // 隱形水印（FR-043）；沒有接上 R2 儲存桶時是 null
    frames,                            // 第一幀縮圖（FR-047）；沒有接上 R2 儲存桶時是 null
    club,                              // 會員制度的管理端（業主版-FR-002）：/api/admin/club/…
    social,                            // 社群互動的管理端（業主版-FR-018）：/api/admin/social/…
    stats,                             // 流量統計（母版-FR-006）：/api/admin/stats/…
    spots,                             // 廣告版位（母版-FR-007）：/api/admin/spots/…；沒有接上 R2 儲存桶時是 null
    // MKV 內建的字幕（母版-FR-008）：/api/admin/subs/…。管理端頁面在背景替還沒抽好的影片準備（請後台抽，或交瀏覽器抽好的）
    subs: {
      prepare: async (id) => {
        const v = await mkvVideo(id);
        try { await mkvSubs.ensure(v); } catch (e) {
          if (e.status) throw e;   // 自己判斷的（沒有字幕、看不懂…）照原本的說
          // 讀影片檔逾時、斷線：說清楚是哪裡讀不到（管理端寫在「字幕」一段，PikPak 的會出現「用這台電腦準備」）
          throw Object.assign(new Error(`${isR2(v.path) ? 'R2' : 'PikPak'} 太慢或暫時連不上`), { status: 502 });
        }
        return { ok: true };
      },
      putFile: async (id, name, buf) => mkvSubs.putFile(await mkvVideo(id), name, buf),
      finish: async (id, info) => mkvSubs.finish(await mkvVideo(id), info),
    },
    // 現況：合併好的影片清單與資料庫的全部設定（改影片、匯入前先看一眼用）
    load: async (how) => { const { items, snap } = await combined(how); return { items, snap }; },
    state: async (how) => {
      const { items: every, snap, error, lib } = await combined(how, true);
      // R2 的影片不走「從 PikPak 匯入」：還沒登記的（上片管線傳到一半）先不列出來，同步完就會登記成草稿（FR-041）
      const items = every.filter((v) => !(v.source === 'r2' && v.status === 'new'));
      const lives = new Map(snap.lives.map((l) => [l.member_id, l]));   // 一個帳號一個直播：用會員代號就找得到
      return {
        // 來源狀態：PikPak 連不連得上、讀的是哪個資料夾、裡面有幾支影片、清單是什麼時候讀的；
        // r2 是有沒有接上 R2 儲存桶、裡面有幾支影片（沒接上是 null）
        ...adminState(items, snap, { ok: !error, error, pikpak, root: pikpak ? cfg.root : null, files: items.filter((v) => !v.missing && v.source !== 'r2').length, scannedAt: cache && cache.root ? new Date(cache.at).toISOString() : null, direct: cfg.mode === 'redirect',   // cache.root：PikPak 真的讀成功過才有時間；手上只有 R2 那一份時是「還沒讀過」
          r2: r2 ? { files: items.filter((v) => v.source === 'r2' && !v.missing).length } : null,
          // stale（業主版-FR-019）：這一份 PikPak 清單已經超過一分鐘。管理端打開時先用記著的那一份馬上畫出來（?keep），
          // 看到 stale 再在背景重新讀取 PikPak、讀完換上；不讓整頁空白等 PikPak（正式站一次掃描有時要 7～20 秒）。沒有 PikPak 時永遠是 false
          stale: Date.now() - (lib.at || 0) > STALE }),
        stats: snap.stats,
        // 有開通儲值、而且接得到儲值服務給業主用的入口（業主版-FR-006 P3）：管理端「會員制度」多一個「儲值」分頁
        pointAdmin: !!(point && point.admin),
        // 偷偷下載預警（業主版-FR-021）：有沒有接上看門後台、沒處理的警示幾筆（「會員制度 → 下載警示」分頁旁邊的數字）
        guard: !!cfg.guard,
        alertPending: cfg.guard ? await store.alertPending().catch(() => 0) : 0,
        members: snap.members.map((m) => ({ id: m.id, email: m.email, name: m.name, status: m.status, role: m.role, invite: m.invite, createdAt: m.created_at, lastLoginAt: m.last_login_at,
          // 這個帳號的直播（沒有綁就是 null）：直播代號、Cloudflare 的直播輸入識別碼、節目名稱
          live: lives.has(m.id) ? { id: lives.get(m.id).id, inputId: lives.get(m.id).input_id, title: lives.get(m.id).title, about: lives.get(m.id).about || '', bio: lives.get(m.id).bio || '' } : null })),
        // 即時輸入的清單（Cloudflare 上有哪些）：memberId 是 null 的就是待用的，「綁定直播」從這些裡面挑
        liveInputs: snap.liveInputs.map((i) => ({ id: i.input_id, name: i.name, createdAt: i.created_at, memberId: i.member_id || null })),
        invites: snap.invites.map((i) => ({ code: i.code, note: i.note || '', maxUses: i.max_uses, used: i.used })),
        registration: modeOf(snap.settings),
        // 這個版本打開了哪些可選的功能（backend/features.js）：管理端照這個決定要不要顯示入口
        features: { anilist: !!FEATURES.anilist },
        // 廣告版位（母版-FR-007）：四個版位的設定與現在的狀態；沒有接上 R2 儲存桶時是 null（管理端「廣告」頁照實說）
        spots: spots ? spotsAdmin(snap.settings.spots, await today()) : null,
      };
    },
  });

  // 片庫清單：寫成一小段程式，網頁用一行 <script> 就能在其他程式執行前拿到資料
  async function catalogScript(request, later) {
    let data;
    try {
      if (store) {
        // 'lazy'：用記著的 PikPak 清單馬上回應，不讓每個來看網站的人等掃描；清單舊了就在背景更新（FR-039）
        const { items, snap, error, lib } = await combined('lazy', false, later);
        // 看的人（業主版-FR-002）：要方案的影片，沒有方案的人拿到的清單裡不放播放網址與字幕
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        // 偷偷下載預警（業主版-FR-021）：登入的會員開網頁時用的連線指紋，記進他的看門後台（「網頁和影片的連線指紋不一樣」E 用）。
        // 只有 Cloudflare 上才有這個欄位（這台電腦沒有）
        const cf = request.cf || {};
        if (me && !admin && cfg.guard && cf.tlsClientCiphersSha1) watchReport(me.id, { t: 'page', fp: String(cf.tlsClientCiphersSha1), proto: String(cf.httpProtocol || '') }, later);
        // bought（業主版-FR-017）：單買過的影片，不鎖
        const viewer = { admin, meId: me ? me.id : null, ranks: me ? await store.ranksOf(me.id) : {}, bought: me ? await store.boughtIds(me.id) : new Set() };
        // 掃不到 PikPak、手上也沒有任何一份（第一次）：照實說原因。有上一次的就照常顯示
        data = error && !lib.at ? { source: 'pikpak', videos: [], error } : publicCatalog(items, snap, viewer);
        // 會員：目前登入的是誰、他的觀看進度、現在的註冊方式（網站據此決定註冊視窗的樣子）。
        // 觀看進度的客製專屬影片和 customs 用同一個 admin（業主版-FR-026 後台第二輪：管理員看得到的，進度也照給）
        Object.assign(data, { auth: true, me: publicMember(me), progress: me ? await store.progressOf(me.id, { admin }) : {}, registration: modeOf(snap.settings) });
        // 會員制度（業主版-FR-003）：登入的人自己的創作者身分、申請狀態、還沒結案的訂單幾張（帳號選單用）；訪客是 null
        data.club = me ? await store.clubOf(me.id) : null;
        // 社群互動（業主版-FR-018）：哪些功能開著、快速反應的六個表情與完整的表情清單、GIF 從哪裡找。不含外部 GIF 服務的金鑰
        data.social = socialPublic(socialOf(snap.settings.social));
        // 正在播的直播（一個帳號一個）。問不到就當成沒有，不影響片庫清單。
        // 播放用的網址只給登入的會員與管理員（和影片內容同一條規則）
        data.streams = streams ? await streams.list(!!me || admin).catch(() => []) : [];
        // 廣告版位（母版-FR-007）：只帶現在正在顯示的（開著、有圖、今天在起訖日期之內）。訪客與會員都一樣
        data.spots = spots ? spotsPublic(snap.settings.spots, await today()) : {};
      } else {
        const { videos } = await library();
        data = {
          source: 'pikpak',
          videos: videos.map((v) => ({
            id: v.id, src: '/media/' + v.id, ext: v.ext, size: sizeText(v.bytes), date: v.date,
            kind: v.kind, title: v.title, epTitle: v.epTitle, season: v.season, episode: v.episode,
            plot: v.plot, year: v.year, logo: v.logo, banner: v.banner, thumb: v.thumb,
            subs: v.subs && v.subs.length ? v.subs : undefined,
          })),
        };
      }
    } catch (e) {
      // 讀不到時仍然回應，讓網站顯示原因，而不是退回示範資料
      data = { source: 'pikpak', videos: [], error: reason(e) };
    }
    return new Response('window.OO_CATALOG = ' + JSON.stringify(data) + ';\n', {
      headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  // 把一個檔案送給瀏覽器（直連或轉送）
  async function send(request, path, ext, mode, image, sub = false) {
    if (sub) {
      // 字幕：原封不動轉送，文字編碼（UTF-8、UTF-16、GBK、Big5）由播放頁自己判斷（site/js/subs.js）
      const up = await openMedia(cfg, path, { signal: request.signal });
      if (!up.ok) { await up.body?.cancel().catch(() => {}); return new Response('upstream error', { status: up.status >= 400 ? up.status : 502 }); }
      // 網址帶著字幕檔的版本（?v=，母版-FR-008）：換了檔案網址就不同，可以記久一點；沒帶的（舊的網頁）照舊只記 10 分鐘
      const keep = new URL(request.url).searchParams.has('v') ? 'private, max-age=86400' : 'private, max-age=600';
      // 先整份讀進來再送（字幕很小，最大幾 MB）：直接接著上游的串流送，中間又要等 R2 查字型時，
      // 這台電腦的 Node 偶爾會把沒人參考的上游回應回收、順手取消它的內容，字幕就送不出去（2026-11-22 檢查時遇到）
      if (request.method === 'HEAD') { await up.body?.cancel().catch(() => {}); return new Response(null, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' } }); }
      const buf = await up.arrayBuffer();
      return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(buf.byteLength) } });
    }
    if (mode === 'redirect') {
      let hit = links.get(path);
      if (!hit || hit.until < Date.now()) {
        const url = await resolveLink(cfg, path);
        hit = url ? { url, until: Date.now() + 10 * 60 * 1000 } : null;
        if (hit) links.set(path, hit);
      }
      // Vary: Cookie：瀏覽器記住的轉址只在同一個登入狀態下有效，登出之後不會沿用
      if (hit) return new Response(null, { status: 302, headers: { Location: hit.url, 'Cache-Control': 'private, max-age=300', Vary: 'Cookie' } });
      // 拿不到臨時網址，就退回轉送
    }
    const head = request.method === 'HEAD';
    const up = await openMedia(cfg, path, { range: request.headers.get('range') || undefined, method: head ? 'HEAD' : 'GET', signal: request.signal });
    const headers = new Headers({
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': image ? 'private, max-age=600' : 'private, no-store',
    });
    for (const k of ['content-length', 'content-range']) {
      const x = up.headers.get(k);
      if (x) headers.set(k, x);
    }
    return new Response(head ? null : up.body, { status: up.status, headers });
  }

  /*
   * 聊天室的通行證：這個請求的人是誰、能不能發言、能不能刪別人的訊息。
   * 聊天室本身（backend/chat-room.js）跑在 Cloudflare 的另一個執行環境裡，讀不到登入狀態，所以由這裡先查好交給它。
   * 正式站的入口（worker-core.js）與這台電腦的開發伺服器（tools/dev.mjs）都呼叫這一個，判斷只有一套。
   *   status 404：沒有這場直播，或它沒有在播（沒在播就沒有聊天室）
   *   who.role：host 主播（這場直播綁的那個帳號）、admin 管理員、member 會員、guest 訪客（只能看）
   *   session：這一場的代號。換了一場，聊天室會把上一場的內容清掉
   */
  async function chat(request, liveId) {
    const s = streams ? await streams.find(liveId) : null;
    if (!s) return { status: 404 };
    const me = await members.memberOf(request);
    const admin = await isAdmin(request, me);
    // 社群互動（業主版-FR-018）：業主在管理端「社群」開著哪幾樣（訊息的心情反應、GIF、飄 emoji），聊天室照這個收
    const S = await store.socialSettings();
    const fx = { rx: S.reactions, gif: S.gif, burst: S.bursts };
    const who = me ? { id: me.id, name: me.name, role: me.id === s.member ? 'host' : admin ? 'admin' : 'member', post: true, mod: admin, fx }
      : admin ? { id: 'admin', name: '管理員', role: 'admin', post: true, mod: true, fx }   // 用管理端密碼登入、沒有會員身分
      : { id: '', name: '', role: 'guest', post: false, mod: false, fx };
    return { status: 200, who, session: s.video || s.id };
  }

  handle.chat = chat;   // 後台除了處理請求的 handle，另外帶著 chat 這個工具
  // 等偷偷下載預警還沒做完的回報都做完（業主版-FR-021；檢查用：這台電腦沒有 waitUntil，回報在背景跑）
  handle.guardSettle = async () => { while (guardJobs.size) await Promise.all([...guardJobs]); };
  return handle;

  // 回傳 null 代表「這個網址不歸後台管」，由呼叫的人去找網站的檔案
  // later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil）；這台電腦不用給
  async function handle(request, later = null) {
    const url = new URL(request.url);
    if (url.pathname === '/api/catalog.js') {
      return request.method === 'GET' ? catalogScript(request, later) : new Response(null, { status: 405 });
    }
    // 流量統計（母版-FR-006）：網站的頁面送來的一件事。寫進資料庫的工作交給 later，回應不用等它
    if (url.pathname === '/api/seen') {
      if (!stats) return new Response('not found', { status: 404 });
      // 偷偷下載預警（業主版-FR-021）：登入的會員回報「開始播放／看了多久」，另外告訴他的看門後台（有抓、沒有播放 C 用）。
      // 流量統計本身照舊不記是哪一位會員
      const copy = cfg.guard && store && request.method === 'POST' ? request.clone() : null;
      const res = await stats.hit(request, url, later);
      if (copy && res.status === 204) {
        const job = (async () => {
          const ev = JSON.parse((await copy.text()).slice(0, 2048));
          if ((ev.k !== 'play' && ev.k !== 'watch') || !/^[0-9a-f]{12}$/.test(String(ev.i || ''))) return;
          const me = await members.memberOf(copy);
          if (me) await watchReport(me.id, { t: 'play', video: ev.i }, later);
        })().catch(() => {});
        if (later) later(job);
      }
      return res;
    }
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin') {
      if (!admin) return new Response(JSON.stringify({ error: '後台沒有接上資料庫。' }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      return admin(request, url);
    }
    // 社群互動（業主版-FR-018）：/api/social/…、站內 GIF 庫的檔案 /api/gif/f/…
    if (isSocialPath(url.pathname)) return social ? social.handle(request, url) : new Response('not found', { status: 404 });
    // 會員制度（業主版-FR-002）：要排在 /api/me/ 前面（members.handle 對它不認得的 /api/me/… 一律回 404）
    if (club && isClubPath(url.pathname)) return club.handle(request, url);
    if (members && (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/me/'))) return members.handle(request, url);
    const poster = url.pathname.match(/^\/api\/streams\/(l[0-9a-f]{10})\/poster$/);
    if (poster) return streams && request.method === 'GET' ? streams.poster(poster[1]) : new Response('not found', { status: 404 });
    // 開了隱形水印的影片（FR-043）：/media/代號/index.m3u8 是播放清單，/media/代號/第幾段.ts 是一段影片。
    // 誰能看和一般影片同一條規則；每一段給 A 版還是 B 版，由後台依「看的人」決定（backend/wm.js）
    const seg = url.pathname.match(/^\/media\/([0-9a-f]{12})\/(index\.m3u8|(\d{1,5})\.ts)$/);
    if (seg) {
      if (!wm) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try {
        const g = await gate(request, seg[1]);
        const info = g.row ? wmInfo(g.row.wm) : null;
        if (!g.row || !wmActive(info)) return new Response('not found', { status: 404 });
        if (!g.ok) return denied(g.status);   // 誰能看：backend/access.js（還沒上架 404、沒登入 401、沒有方案 403）
        // 偷偷下載預警（業主版-FR-021）：第幾段、從第幾秒開始、幾秒（播放清單只看請求本身）。HEAD 只是問大小，不算
        const n = seg[3] === undefined ? null : Number(seg[3]);
        if (guardOn(g) && request.method === 'GET' && (n === null || n < info.ready.n)) {
          const at = n === null ? 0 : info.ready.durs.slice(0, n).reduce((a, b) => a + Number(b), 0);
          watchReport(g.me.id, { t: 'open', kind: n === null ? 'list' : 'seg', video: seg[1], n, at, dur: n === null ? 0 : Number(info.ready.durs[n]), secs: info.ready.secs, facts: factsOf(request, url.origin), ip: ipOf(request) }, later);
        }
        // 看的人：會員用自己的代號；用管理端密碼登入、沒有會員身分的，記成 admin；公開的影片給訪客看，記成 guest
        return await wm.serve(request, seg[1], info.ready, n, g.me ? g.me.id : g.admin ? 'admin' : 'guest');
      } catch (e) {
        return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
      }
    }
    // 第一幀縮圖（FR-047）：和影片旁邊的縮圖一樣，誰都拿得到
    const fr = url.pathname.match(/^\/frame\/([0-9a-z-]{1,40})\.jpg$/);
    if (fr) {
      if (!frames) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await frames.send(request, fr[1]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 廣告版位的圖片（母版-FR-007）：和縮圖一樣，誰都拿得到（訪客也會看到廣告）。名字的規矩見 backend/spots.js
    // /pic/ 底下的網址都由這裡回應：不合規定的名字一律 404，不會落到網站的檔案去找
    const pic = url.pathname.match(/^\/pic\/(.{1,200})$/);
    if (pic) {
      if (!spots) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await spots.send(request, pic[1]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 創作者上傳的圖片（業主版-FR-013）：/cimg/創作者代號/圖片代號.副檔名。/cimg/ 底下的網址都由這裡回應，名字不合規定的一律 404
    const cimg = url.pathname.match(/^\/cimg\/([^/]{1,40})\/([^/]{1,40})$/);
    if (cimg || url.pathname.startsWith('/cimg/')) {
      if (!images || !cimg) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await images.send(request, cimg[1], cimg[2]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 第三段只有字幕的字型才有：/sub/字幕代號/f第幾個（母版-FR-008）
    const m = url.pathname.match(/^\/(media|art|sub)\/([0-9a-f]{12})(?:\/f(\d{1,3}))?$/);
    if (!m || (m[3] !== undefined && m[1] !== 'sub')) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    // 開發時可以在網址後面加 ?mode=redirect 或 ?mode=relay，臨時換一種送法來比較
    const ask = cfg.allowModeOverride ? url.searchParams.get('mode') : null;
    const mode = ask === 'redirect' || ask === 'relay' ? ask : cfg.mode || 'relay';
    try {
      let lib = null;   // 找到它的那一份掃描結果（字幕要用它找所屬的影片）
      const find = async (how) => {
        lib = await library(how);
        if (m[1] === 'media') return lib.byId.get(m[2]);
        const a = lib.assets.get(m[2]);
        // 字幕只從 /sub/ 給、圖片只從 /art/ 給：字幕不能繞過會員檢查，從圖片的網址拿到
        return a && (a.kind === 'sub') === (m[1] === 'sub') ? a : null;
      };
      // 手上那一份找不到：可能是別台後台剛掃到的新檔案，先向資料庫要共用的那一份；
      // 還是沒有、而且那一份已經超過一分鐘，才重新掃描 PikPak（一分鐘內不為了找不到的代號重掃，免得亂打的網址讓後台一直去掃）
      let item = await find(false);
      if (!item && store) item = await find('db');
      if (!item && (!cache || Date.now() - cache.at > STALE)) item = await find(true);
      if (!item) return new Response('not found', { status: 404 });
      // 影片內容：誰能看由 backend/access.js 決定（業主版-FR-002）：還沒上架的只給管理員（管理端要預覽）、
      // 沒登入 401、要方案而沒有 403、公開的影片訪客也看得到。字幕跟著它的影片走（同一支影片、同一套規則）
      let g = null;   // 誰在看（偷偷下載預警用，業主版-FR-021）
      if (store && m[1] !== 'art') {
        g = await gate(request, m[1] === 'sub' ? item.video : m[2]);
        if (!g.ok) return denied(g.status);
      }
      // 字幕（母版-FR-008，backend/mkvsubs.js）
      if (m[1] === 'sub') {
        const font = m[3] === undefined ? null : Number(m[3]);
        // MKV 內建的字幕與它的字型
        if (item.track != null) return await mkvSubs.serve(request, item, m[2], font);
        const video = lib && lib.byId.get(item.video);
        // 外掛字幕所屬的影片抽好的字型（後製的 .ass 常是從影片裡拿出來改的，用得到字幕組的字型）
        if (font !== null) return await mkvSubs.fontOf(request, video, font);
        // 外掛的字幕本身：照原本的方式送（R2 從儲存桶、PikPak 轉送），另外帶上影片抽好的字型
        const res = item.source === 'r2' ? (r2 ? await r2.send(request, item, 'sub') : new Response('not found', { status: 404 })) : await send(request, item.path, item.ext, mode, false, true);
        const fonts = res.ok ? await mkvSubs.fontsFor(video, m[2]).catch(() => null) : null;
        if (fonts) res.headers.set('X-OO-Fonts', fonts);
        return res;
      }
      // R2 的影片、圖片（FR-041）：一律由後台從儲存桶送，沒有直連，也不給任何可以轉傳的網址
      if (item.source === 'r2') {
        // 開了隱形水印的影片（FR-043）：沒有藏記號的原檔只給管理員（處理工具要抓它）；會員只能拿一段一段、藏了記號的
        if (m[1] === 'media' && wm && store) {
          const row = await store.wmOf(m[2]);
          if (row && wmActive(wmInfo(row.wm)) && !(await isAdmin(request))) return new Response('not found', { status: 404 });
        }
        if (!r2) return new Response('not found', { status: 404 });
        const res = await r2.send(request, item, m[1]);
        // 偷偷下載預警（業主版-FR-021）：影片內容數「實際被拿走的位元組」（圖片不用）
        return m[1] === 'media' ? watchFile(request, res, g, { ...item, id: m[2] }, later) : res;
      }
      return await send(request, item.path, item.ext, mode, m[1] === 'art', m[1] === 'sub');
    } catch (e) {
      return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
    }
  }
}
