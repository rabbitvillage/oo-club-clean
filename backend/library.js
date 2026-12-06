/*
 * 把「PikPak 裡掃到的影片」和「資料庫裡管理端的設定」合在一起
 * ------------------------------------------------------------
 * 每一支影片的內容，依序取：管理端手動填的 → 影片旁邊的 .nfo → 沒有就空著（網站上寫「未命名影片」）。
 * 季與集多一個來源：檔名裡的 S01_E01。同一個資料夾的各集自動歸到同一個系列，分類與標籤整個系列共用（FR-038）。
 * 網站只拿得到「已上架」的影片；管理端拿得到全部，包含還沒匯入的檔案與已經不在 PikPak 的影片。
 */
import { wmInfo, wmActive } from './wm.js';
import { frameUrl } from './frames.js';
import FEATURES from './features.js';
import { lockOf } from './access.js';
import { rulesOf, salesOf, switchesOf, saleOf, shapeOf } from './club-rules.js';
import { themeShape } from './page-rules.js';

const MB = 1024 * 1024;
export const sizeText = (n) => (!n ? '' : n >= 1024 * MB ? (n / 1024 / MB).toFixed(1) + ' GB' : Math.max(1, Math.round(n / MB)) + ' MB');
const pick = (mine, nfo) => (mine !== null && mine !== undefined ? mine : nfo ?? null);
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };

/*
 * 找出在 PikPak 裡被搬到別的資料夾的影片（例如從「全部放在一起」改成「一部作品一個資料夾」）。
 * 影片代號是從檔案位置算出來的，所以搬過的檔案看起來像「資料庫裡那支不見了，PikPak 裡多了一支沒匯入的」。
 * 兩邊檔名一樣、而且各只有一支時，認定是同一支，回傳 { from 舊代號, to 新代號, path 新位置 }，
 * 由呼叫的人把設定接過去（store.moveVideo）。檔名對不上、或同名的不只一支，就不猜。
 */
const decodeName = (b) => { try { return decodeURIComponent(b); } catch { return b; } };
const baseName = (p) => decodeName(String(p || '').split('/').filter(Boolean).pop() || '');
export function movedVideos(scanVideos, rows) {
  const known = new Set(rows.map((r) => r.id));
  const scanned = new Set(scanVideos.map((v) => v.id));
  const group = (list) => { const m = new Map(); for (const x of list) { const k = baseName(x.path); m.set(k, (m.get(k) || []).concat(x)); } return m; };
  const gone = group(rows.filter((r) => !scanned.has(r.id)));         // 資料庫裡有、PikPak 裡找不到
  const fresh = group(scanVideos.filter((v) => !known.has(v.id)));    // PikPak 裡有、還沒匯入
  const out = [];
  for (const [name, olds] of gone) {
    const news = fresh.get(name);
    if (name && olds.length === 1 && news && news.length === 1) out.push({ from: olds[0].id, to: news[0].id, path: news[0].path });
  }
  return out;
}

/*
 * 同一個資料夾＝同一部作品（FR-038）。
 * 資料夾裡已經有影片被指定成某個系列的一集、而且指的都是同一個系列時，這個資料夾就算那個系列的；
 * 裡面其他「檔名寫了季與集（S01_E01）、自己還沒指定系列」的影片，自動當成同一個系列的各集。
 * 回傳：資料夾位置 → 系列代號。指到兩個以上不同系列的資料夾不猜，不列在裡面。
 */
export const dirOf = (path) => String(path || '').replace(/[^/]+$/, '');
export function folderSeries(snap) {
  const known = new Set(snap.series.map((s) => s.id));
  const seen = new Map();
  for (const r of snap.videos) {
    if (r.form !== 'episode' || !r.series_id || !known.has(r.series_id)) continue;
    const d = dirOf(r.path);
    if (!seen.has(d)) seen.set(d, new Set());
    seen.get(d).add(r.series_id);
  }
  const out = new Map();
  for (const [d, ids] of seen) if (ids.size === 1) out.set(d, [...ids][0]);
  return out;
}

export function merge(scan, snap) {
  const rows = new Map(snap.videos.map((r) => [r.id, r]));
  const seriesById = new Map(snap.series.map((s) => [s.id, s]));
  const catIds = new Set((snap.categories || []).map((c) => c.id));
  const tagName = new Map(snap.tags.map((t) => [t.id, t.name]));
  const scanned = new Set(scan.videos.map((s) => s.id));
  const byFolder = folderSeries(snap);
  const seriesTags = snap.seriesTagsOf || new Map();

  const one = (s, r) => {
    const id = s ? s.id : r.id;
    // 季與集：.nfo 有寫的用 .nfo，沒有就用檔名認出來的（S01_E01）
    const named = !!s && s.fileEpisode != null;
    const nfo = s ? { kind: s.kind, title: s.title, epTitle: s.epTitle, season: s.season ?? s.fileSeason ?? null, episode: s.episode ?? s.fileEpisode ?? null, plot: s.plot, year: s.year, code: s.code || null } : {};
    // 所在的資料夾：位置（比對用）與名字（匯入時當新系列的名稱）。直接放在影片資料夾最上層的不算在任何作品的資料夾裡
    // 來源：PikPak 或 R2（FR-041）。R2 影片的位置以 r2:/ 開頭，所以檔案已經不在了也認得出來
    const source = (s ? s.source === 'r2' : String(r.path).startsWith('r2:/')) ? 'r2' : 'pikpak';
    const dir = dirOf(s ? s.path : r.path);
    const top = source === 'r2' ? 'r2:/' : scan.root;
    const folder = s && top && dir !== top ? decodeName(dir.replace(/\/+$/, '').split('/').pop()) : null;
    // 這個資料夾的系列（檔名有寫季與集才適用）；自己指定的系列優先
    const autoSeries = named ? byFolder.get(dir) || null : null;
    const own = r?.series_id && seriesById.has(r.series_id) ? r.series_id : null;
    // 形態：手動選的 → .nfo 寫明是單集 → 檔名有季與集而且資料夾已經有系列（或還沒匯入）→ 單支影片
    const form = r?.form || (nfo.kind === 'episode' || (autoSeries && !own) || (!r && named) ? 'episode' : 'single');
    const ep = form === 'episode';
    const series = ep ? seriesById.get(own || autoSeries) || null : null;
    // 分類與標籤：系列中的一集用整個系列共用的那一份；單支影片（或還沒選系列的一集）用自己的
    const ownTags = snap.tagsOf.get(id) || [];
    const tagIds = series ? seriesTags.get(series.id) || [] : ownTags;
    const category = series ? series.category_id : r?.category_id;
    // AniList：系列中的一集用整部作品（系列）的；單支影片（或還沒選系列的一集）用自己的。
    // 這個版本沒有打開 AniList（backend/features.js）時，資料庫裡有也不用
    const alSeries = FEATURES.anilist && series ? parse(series.anilist) : null;
    const al = FEATURES.anilist ? alSeries || (series ? null : parse(r?.anilist)) : null;
    const autoTagIds = ((al && al.tagIds) || []).filter((t) => tagName.has(t) && !tagIds.includes(t));
    // 介紹：手動填的 → .nfo → AniList（記下來源，網站要在介紹下面加說明）
    const ownPlot = pick(r?.plot, nfo.plot) || null;
    const plot = ownPlot || (al && al.plot) || null;
    const plotFrom = !ownPlot && plot ? al.plotFrom || null : null;
    return {
      id,
      source,                                // 來源標籤：'pikpak' 或 'r2'（只給管理端；網站的片庫清單不送出去）
      category: category && catIds.has(category) ? category : null,   // 分類（首頁左側選單的大類）
      // 這支影片自己的分類與標籤（不看系列）。管理端把它改回「單支影片」時，欄位要換回這一份
      own: { categoryId: r?.category_id && catIds.has(r.category_id) ? r.category_id : null, tagIds: ownTags },
      named,                                 // 檔名寫了季與集
      folder,                                // 所在資料夾的名字（只給管理端）
      autoSeries,                            // 照資料夾會自動歸進的系列（沒有就是 null）
      status: r ? r.status : 'new',          // new = 在 PikPak 裡、還沒匯入
      missing: !s,                           // 資料庫裡有、PikPak 裡已經找不到
      path: s ? s.path : r.path,
      ext: s ? s.ext : (r.path.match(/\.([^.]+)$/) || [])[1] || '',
      bytes: s ? s.bytes : 0,
      fileDate: s ? s.date : null,
      modified: s ? s.modified : 0,
      form,
      series: series ? series.id : null,
      // 片名：系列名稱 → 手動填的 → .nfo → AniList 的日文原名。絕不用檔名
      title: (ep && series ? series.name : pick(r?.title, nfo.title)) || (al && al.native) || null,
      epTitle: ep ? pick(r?.ep_title, nfo.epTitle) || null : null,
      season: ep ? pick(r?.season, nfo.season) : null,
      episode: ep ? pick(r?.episode, nfo.episode) : null,
      plot,
      plotFrom,                              // 'ai'：AniList 介紹的 AI 日文翻譯；'wiki'：日文維基百科；null：自己的
      year: pick(r?.year, nfo.year) || (al && al.year) || null,
      code: pick(r?.code, nfo.code) || null,   // 影片編號（FR-049）：管理端填的 → .nfo 的 <uniqueid type="oo">
      logo: s ? s.logo : null,
      // 圖片：自己放的圖優先，AniList 的圖排在最後（只在什麼都沒有時才用）。
      // 海報卡沒有海報時，網站會先用自己的橫幅；連橫幅也沒有，才用 AniList 的直式封面
      banner: s ? s.banner || (al && al.banner) || null : null,
      poster: s ? s.poster || (s.banner ? null : (al && al.cover) || null) : null,
      // 縮圖：影片旁邊自己放的優先；沒有就用管理端截的第一幀（FR-047）。frame 只給管理端看「截過了沒」
      thumb: s ? s.thumb || frameUrl(r?.frame) : null,
      frame: frameUrl(r?.frame),
      // 字幕（FR-040、母版-FR-008）：影片旁邊的字幕檔（外掛）在前，MKV 內建的在後。網址、語言、選單上的名字、從哪裡來，沒有檔名。
      // 內建的文字字幕抽好了（資料庫 meta 的 subs_ready 記著這一版）：標 ready，播放頁就不用先叫後台抽
      subs: s && s.subs ? s.subs.map((x) => (x.from === 'mkv' && x.format === 'ass' && (snap.subsReady || {})[s.id] === `${s.bytes}-${s.modified}` ? (({ prep, ...rest }) => ({ ...rest, ready: true }))(x) : x)) : [],
      // MKV 查過了沒、哪幾條字幕沒有索引讀不出來（只給管理端；沒查過是 null）
      mkvInfo: s && s.mkv ? { why: s.mkv.why || null, missed: (s.mkv.missed || []).map((t) => ({ num: t.num, format: t.format, lang: t.lang, name: t.name })), v: s.mkv.v } : null,
      tagIds,                                // 自己加的標籤（管理端可以改）
      autoTagIds,                            // AniList 自動加入的標籤
      tags: [...tagIds, ...autoTagIds].map((t) => tagName.get(t)).filter(Boolean),
      anilist: al ? {
        id: al.id, url: al.url, native: al.native, romaji: al.romaji, year: al.year, episodes: al.episodes,
        plotFrom: al.plotFrom, wiki: al.wiki || null, fetchedAt: al.fetchedAt,
        on: alSeries ? 'series' : 'video',   // 連結在系列（整部作品）上，還是這支影片上
      } : null,
      // 隱形水印（FR-043）：{ on, ready }。只有 R2 的影片能開；on 而且 ready 才是真的照水印的方式送
      wm: source === 'r2' ? wmInfo(r?.wm) : { on: false, ready: null },
      secs: r?.secs ?? null,
      width: r?.width ?? null,
      height: r?.height ?? null,
      nfo,
      edit: r ? { form: r.form, title: r.title, epTitle: r.ep_title, seriesId: r.series_id, season: r.season, episode: r.episode, plot: r.plot, year: r.year, code: r.code } : null,
      createdAt: r?.created_at || null,
      publishedAt: r?.published_at || null,
      // 會員制度（業主版-FR-002）：屬於哪位創作者、公開程度（public 公開、member 登入會員、plan 某方案以上）、最低方案
      creatorId: r?.creator_id || null,
      visibility: r?.visibility || 'member',
      minPlan: r?.min_plan || null,
      price: r?.price ?? null,               // 單買的價錢（分；null = 不單賣，業主版-FR-017）
    };
  };

  const items = scan.videos.map((s) => one(s, rows.get(s.id)));
  for (const r of snap.videos) if (!scanned.has(r.id)) items.push(one(null, r));
  return items;
}

const resText = (w, h) => {
  if (!w || !h) return null;
  const p = Math.min(w, h);
  return p >= 2000 ? '4K' : p >= 1400 ? '1440p' : p >= 1000 ? '1080p' : p >= 700 ? '720p' : p + 'p';
};

const subsFor = (v) => {
  const list = wmActive(v.wm) ? v.subs.filter((s) => s.format !== 'pgs') : v.subs;
  return list.length ? list : undefined;
};

/*
 * 網站用的片庫清單：只有已上架的影片
 * viewer（業主版-FR-002）：看的人 { admin, meId, ranks 在每位創作者那裡持有的最高等級, bought 單買過的影片代號（Set，業主版-FR-017） }。
 *   沒登入的訪客（沒有 meId、不是管理員）：公開以外的影片都不給播放網址與字幕（業主版-FR-003）。
 *   要方案（或要單買）、而這個人沒有的影片：不送播放網址、水印的播放清單與字幕，改送 lock（要哪個方案、單買要付多少，見 backend/access.js 的 lockOf）。
 *   被停權的創作者的影片不列。
 *   客製專屬（業主版-FR-026）的影片不放在 videos：業主、這位創作者本人、買到的人另外拿一份 customs，其他人整支看不到（不只是上鎖）。
 *   影片內容本身照樣由送影片的那一關把關（backend/access.js），這裡只是不把網址交出去
 */
export function publicCatalog(items, snap, viewer = {}) {
  const creators = new Map((snap.creators || []).map((c) => [c.id, c]));
  // 創作者自訂的三個顏色（業主版-FR-013 查核點 4）：creators.theme 存的是 JSON。格式不對的、網站現在不開放自訂顏色的，不帶
  const R = rulesOf(snap.settings && snap.settings.club);
  const colorsOn = R.page.colors;
  const themeOf = (c) => { if (!colorsOn || !c.theme || !c.page_v) return undefined; try { return themeShape(JSON.parse(c.theme)) || undefined; } catch { return undefined; } };
  const plans = new Map((snap.plans || []).map((p) => [p.id, p]));
  // 每位創作者的方案（含停售的：持有停售方案的人照樣有它的單買折扣），算單買的折扣用
  const byCreator = new Map();
  for (const p of snap.plans || []) { if (!byCreator.has(p.creator_id)) byCreator.set(p.creator_id, []); byCreator.get(p.creator_id).push({ id: p.id, rank: p.rank, buyOff: p.buy_off || 0 }); }
  // 收費方式（業主版-FR-026）：每位創作者的開關（creators.sales 整理成完整一份）。單片解鎖關著時鎖頭不帶價錢（access.js 的 lockOf）
  const sales = new Map((snap.creators || []).map((c) => [c.id, salesOf(parse(c.sales), R)]));
  // 每位創作者販售中的方案（saleOf 用：普通／VIP 關著時只賣最低、而且有在賣的那一個）
  const selling = new Map();
  for (const p of snap.plans || []) if (p.status === 'active') { if (!selling.has(p.creator_id)) selling.set(p.creator_id, []); selling.get(p.creator_id).push(shapeOf(p)); }
  const saleFlags = (p) => { const s = saleOf(shapeOf(p), sales.get(p.creator_id) || salesOf(null, R), selling.get(p.creator_id) || []); return { sub: s.month != null, gate: s.life != null }; };
  const ref = { creators, plans, byCreator, sales };
  const shown = items
    .filter((v) => v.status === 'published' && !v.missing)
    .filter((v) => !v.creatorId || creators.get(v.creatorId)?.status === 'active')
    .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || '') || b.modified - a.modified);
  // 客製專屬（業主版-FR-026）：在這一步就拿掉，ids、系列、標籤、精選、置頂、熱門都不會有它的代號或名稱。
  // 看得到它的人（業主、這位創作者本人、買到的人）另外拿一份 customs（樣子和 videos 一樣），不放進 videos
  const live = shown.filter((v) => v.visibility !== 'custom');
  const meOf = (v) => { const c = v.creatorId && creators.get(v.creatorId); return !!(c && viewer.meId && c.member_id === viewer.meId); };
  const mine = shown.filter((v) => v.visibility === 'custom' && (viewer.admin || meOf(v) || (viewer.bought && viewer.bought.has(v.id))));
  const ids = new Set(live.map((v) => v.id));
  const usedSeries = new Set(live.map((v) => v.series).filter(Boolean));
  const usedTags = new Set(live.flatMap((v) => [...v.tagIds, ...v.autoTagIds]));
  const groups = snap.groups.map((g) => ({ name: g.name, tags: snap.tags.filter((t) => t.group_id === g.id && usedTags.has(t.id)).map((t) => t.name) }));
  const loose = snap.tags.filter((t) => (!t.group_id || !snap.groups.some((g) => g.id === t.group_id)) && usedTags.has(t.id)).map((t) => t.name);
  if (loose.length) groups.push({ name: '其他', tags: loose });
  // 一支影片在片庫清單裡的樣子（videos 與 customs 共用，業主版-FR-026）
  const card = (v) => {
    const lock = lockOf(v, ref, viewer), locked = !!lock;
    // 不給播放網址與字幕的：要方案而沒有的（locked）；還有沒登入的訪客看「登入就能看」的影片（業主版-FR-003：登入之後網站會重新讀片庫清單）
    const noSrc = locked || (!viewer.admin && !viewer.meId && v.visibility !== 'public');
    return {
    // 開了隱形水印的影片（FR-043）：網址改成播放清單，一段一段播（hls: true）；每個人拿到的分段不一樣，由後台決定
    id: v.id, src: noSrc ? undefined : wmActive(v.wm) ? `/media/${v.id}/index.m3u8` : '/media/' + v.id, hls: (!noSrc && wmActive(v.wm)) || undefined,
    ext: v.ext, size: sizeText(v.bytes), date: (v.publishedAt || v.fileDate || '').slice(0, 10),
    kind: v.form === 'episode' ? 'episode' : null, series: v.series, category: v.category,
    title: v.title, epTitle: v.epTitle, season: v.season, episode: v.episode, plot: v.plot, year: v.year, code: v.code || undefined,
    // 介紹來自 AniList 時：來源（AI 翻譯或日文維基百科）與出處連結，網站在介紹下面寫說明
    plotFrom: v.plotFrom, plotRef: v.plotFrom && v.anilist ? { anilist: v.anilist.url, wiki: v.plotFrom === 'wiki' && v.anilist.wiki ? v.anilist.wiki.url : null } : null,
    // 縮圖（FR-052）：不屬於任何作品的單支影片有橫幅時，網站的卡片用橫幅，不用管理端截的第一幀（第一幀只在什麼圖都沒有時才用）。
    // 作品裡的各集照舊用第一幀：每一集的畫面不同，比整部作品共用的同一張橫幅好認。管理端看的是 v.thumb，不受影響
    logo: v.logo, banner: v.banner, poster: v.poster, thumb: !v.series && v.banner && v.thumb && v.thumb === v.frame ? null : v.thumb, tags: v.tags,
    // 開了隱形水印的影片，會員拿不到原檔：要從影片檔讀的圖片字幕（PGS）不列（母版-FR-008）
    subs: noSrc ? undefined : subsFor(v),
    secs: v.secs ?? (wmActive(v.wm) ? v.wm.ready.secs : null), res: resText(v.width, v.height), orient: v.width && v.height ? (v.height > v.width ? 'v' : 'h') : null,
    // 會員制度（業主版-FR-002）：屬於哪位創作者、公開程度；鎖住的影片多帶要哪個方案
    // plan：要方案的影片要的是哪個方案（不管這個人有沒有，創作者頁算「這個方案可以看幾支」用，業主版-FR-003）
    // 業主版-FR-017：price 是單買的原價（分；有標價才有），lock 多了單買要付多少；bought：這個人單買過
    creator: v.creatorId || undefined, access: v.creatorId || v.visibility !== 'member' ? v.visibility : undefined, plan: v.visibility === 'plan' ? v.minPlan : undefined, lock: lock || undefined,
    price: v.price != null && (v.visibility === 'plan' || v.visibility === 'paid') ? v.price : undefined, bought: viewer.bought && viewer.bought.has(v.id) ? true : undefined,
    };
  };
  return {
    source: 'pikpak',
    videos: live.map(card),
    // 客製專屬的影片（業主版-FR-026）：只給業主、這位創作者本人、買到的人（其他人是空的）。播放頁、「我的」的「去看」用；影片格子、搜尋、精選都只用 videos
    customs: mine.map(card),
    // 會員制度（業主版-FR-002）：正常的創作者、販售中的方案（給畫面顯示名稱與鎖頭用；價錢與介紹在 /api/creators/代號）
    // tagline、pv、avatar、cover（業主版-FR-013）：一句話、發佈過幾次自訂版面（0 或沒有 = 照原本固定的排法）、頭像與封面的網址。有才帶
    // theme（查核點 4）：自訂的三個顏色 { bg, ink, accent }。創作者頁一開始就用對的顏色畫（不會先畫網站原本的顏色再跳成自訂的）
    // sales（業主版-FR-026）：收費方式的五個開關 { gate, single, custom, tiers, sub }（沒有說明與起價）。
    // 方案的 sale：現在有沒有用訂閱賣、有沒有賣門檻費（club-rules.js 的 saleOf；只有真假，不帶價錢），畫面第一次畫就知道要寫「訂閱」「加入」或不放
    creators: (snap.creators || []).filter((c) => c.status === 'active').map((c) => ({ id: c.id, name: c.name, tagline: c.tagline || undefined, pv: c.page_v || undefined,
      avatar: c.avatar ? `/cimg/${c.id}/${c.avatar}` : undefined, cover: c.cover ? `/cimg/${c.id}/${c.cover}` : undefined, theme: themeOf(c), sales: switchesOf(sales.get(c.id)) })),
    plans: (snap.plans || []).filter((p) => p.status === 'active' && creators.get(p.creator_id)?.status === 'active').map((p) => ({ id: p.id, creator: p.creator_id, rank: p.rank, name: p.name, sale: saleFlags(p) })),
    // 付款系統（業主版-FR-017）：計價貨幣（價錢怎麼寫）與打賞的範圍、快速選項
    currency: R.currency, tips: R.tips,
    // 分類全部列出來（就算裡面還沒有影片）：它們是首頁左側選單的固定項目
    categories: (snap.categories || []).map((c) => ({ id: c.id, name: c.name })),
    series: snap.series.filter((s) => usedSeries.has(s.id)).map((s) => ({ id: s.id, name: s.name, note: s.note || '' })),
    tagGroups: groups.filter((g) => g.tags.length),
    featured: snap.featured.filter((id) => ids.has(id)),
    pinned: snap.pinned.filter((id) => ids.has(id)),
    // 播放熱度（FR-044）：已上架的影片照「看過的會員數」由多到少排，只給順序、不給人數，也不給是誰看的；沒人看過的不列
    hot: Object.entries(snap.heat || {}).filter(([id, n]) => ids.has(id) && n > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id),
    sections: snap.settings.sections || {},
    labels: labelsOf(snap),
    hero: heroOf(snap),
  };
}

// 側欄固定項目的名稱（FR-048）：首頁、影片、直式短片、直播、分組的小標題（「分類」）。只放改過的，其餘由網站用預設名稱
export const LABEL_KEYS = ['top', 'videos', 'shorts', 'live', 'group'];
export const labelsOf = (snap) => {
  const l = snap.settings.labels || {}, out = {};
  for (const k of LABEL_KEYS) if (typeof l[k] === 'string' && l[k].trim()) out[k] = l[k].trim().slice(0, 20);
  return out;
};

// 首頁推薦輪播的設定：要不要自動換下一支、每支停留幾秒
export const heroOf = (snap) => {
  const h = snap.settings.hero || {};
  return { auto: h.auto !== false, secs: [5, 8, 12, 20].includes(h.secs) ? h.secs : 8 };
};

// 管理端用的完整狀態
export function adminState(items, snap, source) {
  return {
    videos: items
      .sort((a, b) => (a.status === 'new') - (b.status === 'new') || b.modified - a.modified || (b.createdAt || '').localeCompare(a.createdAt || ''))
      // delivered（業主版-FR-026）：已交付的客製影片 { to 粉絲暱稱 }，歸屬、公開程度都不能再改；沒有是 null
      .map((v) => ({ ...v, src: v.missing ? null : '/media/' + v.id, size: sizeText(v.bytes), res: resText(v.width, v.height),
        delivered: snap.delivered && snap.delivered.has(v.id) ? { to: snap.delivered.get(v.id) } : null })),
    categories: (snap.categories || []).map((c) => ({ id: c.id, name: c.name })),
    // 系列帶著整個系列共用的分類與標籤（FR-038）：管理端換系列時，欄位要換成那個系列現有的
    series: snap.series.map((s) => ({ id: s.id, name: s.name, note: s.note || '', categoryId: s.category_id || null, tagIds: (snap.seriesTagsOf && snap.seriesTagsOf.get(s.id)) || [] })),
    hero: heroOf(snap),
    groups: snap.groups.map((g) => ({ id: g.id, name: g.name })),
    tags: snap.tags.map((t) => ({ id: t.id, name: t.name, groupId: t.group_id })),
    featured: snap.featured,
    pinned: snap.pinned,
    sections: snap.settings.sections || {},
    labels: labelsOf(snap),
    // 會員制度（業主版-FR-003 查核點 6）：影片屬於哪位創作者、要哪個方案，管理端要寫名字；不含收款資料
    creators: (snap.creators || []).map((c) => ({ id: c.id, memberId: c.member_id, name: c.name, status: c.status })),
    plans: (snap.plans || []).map((p) => ({ id: p.id, creatorId: p.creator_id, rank: p.rank, name: p.name, status: p.status })),
    clubPending: snap.clubPending || 0,
    // 付款系統（業主版-FR-017）：等確認收款的訂單幾張（側欄的數字）、計價貨幣（管理端寫金額用）
    payPending: snap.payPending || 0,
    currency: rulesOf(snap.settings && snap.settings.club).currency,
    source,
  };
}
