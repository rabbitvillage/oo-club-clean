/*
 * 社群互動的規則（業主版-FR-018）：純計算，不碰資料庫、不碰網路
 * ------------------------------------------------------------
 * 參考 X、YouTube、Twitch、Discord、Telegram 歸納出來的做法（Docs/plan/業主交付版-社群互動-參考平台歸納與設計.md）：
 *   - 心情反應：只能從這裡的表情清單裡選（擋掉亂送的字）；一個人對同一則最多 3 種（Telegram）
 *   - 留言：一則最多 500 字，可以只有 GIF；回覆只有一層（YouTube）；同一個人兩則之間至少隔 10 秒
 *   - GIF：一律整理成同一個樣子 { id, src, still, w, h, from, title }，網址只收站內 GIF 庫與 KLIPY、GIPHY 的媒體網域
 * 後台（backend/social-store.js、social-api.js）、直播聊天室（backend/chat-room.js）都用這一份；網站的表情清單由片庫清單帶過去。
 */
// 最常用的 6 個：反應面板的第一排、直播飄過畫面的 emoji
export const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
// 反應面板裡分好類的表情（一個字串是一個表情）
export const EMOJI_GROUPS = [
  ['心情', ['😀', '😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤩', '🥳', '😭', '😢', '😮', '😱', '😡', '🤔', '🙄', '😴', '🤯', '😇']],
  ['手勢', ['👍', '👎', '👏', '🙌', '🙏', '💪', '👀', '🤝', '✌️', '👌']],
  ['愛心與慶祝', ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '💯', '🔥', '✨', '🎉', '🎊', '💖', '⭐', '🌸']],
  ['其他', ['🐱', '🐶', '🐰', '🍿', '☕', '🍺', '🎮', '🎬', '📸', '🌙']],
];
export const EMOJI = new Set([...QUICK, ...EMOJI_GROUPS.flatMap(([, list]) => list)]);
export const MAX_REACTIONS = 3;          // 一個人對同一則最多幾種反應
export const COMMENT_MAX = 500;          // 一則留言最多幾個字（照看到的字算）
export const COMMENT_GAP_MS = 10000;     // 同一個人兩則留言之間至少隔多久
export const GIF_KINDS = ['site', 'klipy', 'giphy'];

// 反應的對象：'post:t…'（貼文）、'comment:c…'（留言）。直播聊天的反應在聊天室自己的資料庫，不走這裡
export const TARGET = /^(post:t[0-9a-f]{10}|comment:c[0-9a-f]{10})$/;
// 留言的地方：'post:t…'（貼文）、'video:影片代號'
export const THREAD = /^(post:t[0-9a-f]{10}|video:[0-9a-f]{12})$/;

/* ---------- 文字 ---------- */
// 可以換行的文字：控制字元拿掉、行尾的空白拿掉、連續三行以上的空行收成兩行；回傳一個一個看到的字
export const commentChars = (v) => [...String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()];
// 一行的短文字（GIF 的說明、聊天的引用）
export const lineText = (v, max) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');

/* ---------- GIF ---------- */
// 每一種來源可以用的網址：站內 GIF 庫是自己網站的路徑；外部的只收 https 與那一家的媒體網域
const SITE_FILE = /^\/api\/gif\/f\/g[0-9a-f]{10}\.(gif|webp|mp4)$/;
const HOSTS = {
  klipy: (h) => /(^|\.)klipy\.(com|co)$/.test(h),
  giphy: (h) => /^(media\d*|i)\.giphy\.com$/.test(h),
};
function urlOk(from, u) {
  if (typeof u !== 'string' || !u || u.length > 600) return false;
  if (from === 'site') return SITE_FILE.test(u);
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && !x.username && !x.password && !!HOSTS[from] && HOSTS[from](x.hostname);
  } catch { return false; }
}
const dim = (n) => (Number.isInteger(n) && n > 0 && n <= 4000 ? n : 0);
/*
 * 一張 GIF（瀏覽器送來的、或外部服務回來的）→ 檢查過、整理好的樣子，不合格回傳 null。
 *   src：動的那一個（.mp4 用影片播、其他用圖片）；still：小張的預覽（GIF 面板的格子用；沒有就用 src）
 *   w、h：寬高（不知道是 0）；from：site 站內、klipy、giphy；title：說明（最多 80 字）
 */
export function gifOf(v) {
  if (!v || typeof v !== 'object') return null;
  const from = String(v.from || '');
  if (!GIF_KINDS.includes(from) || !urlOk(from, v.src)) return null;
  const still = v.still && urlOk(from, v.still) ? v.still : v.src;
  const id = typeof v.id === 'string' && /^[\w.-]{1,80}$/.test(v.id) ? v.id : '';
  if (!id) return null;
  return { id, src: v.src, still, w: dim(v.w), h: dim(v.h), from, title: lineText(v.title, 80) };
}
export const isVideoGif = (g) => /\.mp4(\?|$)/i.test(g.src);

/* ---------- 外部 GIF 服務的回應 → 同一個樣子（純轉換，方便檢查） ---------- */
/*
 * KLIPY：Tenor 相容的介面（官方說換掉網址與金鑰就能用 Tenor 的寫法）。回應是 Tenor v2 的樣子：
 *   { results: [{ id, title, content_description, media_formats: { gif, mediumgif, tinygif, nanogif, mp4, tinymp4, webp… : { url, dims: [寬, 高] } } }], next }
 * 動的那一個先用小的 mp4（Telegram 的 GIF 其實就是無聲循環的小影片，比 GIF 省流量），沒有再用 GIF；預覽用 tinygif
 */
export function fromTenor(json) {
  const list = Array.isArray(json && json.results) ? json.results : [];
  const items = [];
  for (const r of list) {
    const m = (r && r.media_formats) || {};
    const pick = (...keys) => keys.map((k) => m[k]).find((f) => f && typeof f.url === 'string');
    const main = pick('tinymp4', 'mp4', 'mediumgif', 'gif', 'tinygif');
    const small = pick('tinygif', 'nanogif', 'gif') || main;
    if (!main) continue;
    const [w, h] = Array.isArray(main.dims) ? main.dims : [0, 0];
    const g = gifOf({ id: String(r.id || ''), src: main.url, still: small && small.url, w, h, from: 'klipy', title: r.title || r.content_description || '' });
    if (g) items.push(g);
  }
  return { items, next: json && json.next ? String(json.next).slice(0, 100) : null };
}
/*
 * GIPHY（備案：正式使用要收費）：{ data: [{ id, title, images: { fixed_width: { url, mp4, width, height }, fixed_width_small: { url } } }], pagination: { offset, count, total_count } }
 */
export function fromGiphy(json) {
  const list = Array.isArray(json && json.data) ? json.data : [];
  const items = [];
  for (const r of list) {
    const im = (r && r.images) || {};
    const fw = im.fixed_width || im.downsized || im.original;
    if (!fw) continue;
    const src = fw.mp4 || fw.url;
    const small = (im.fixed_width_small && im.fixed_width_small.url) || fw.url;
    const g = gifOf({ id: String(r.id || ''), src, still: small, w: Number(fw.width), h: Number(fw.height), from: 'giphy', title: r.title || '' });
    if (g) items.push(g);
  }
  const p = (json && json.pagination) || {};
  const nextOffset = Number(p.offset || 0) + Number(p.count || items.length);
  return { items, next: p.total_count && nextOffset < Number(p.total_count) ? String(nextOffset) : null };
}

/* ---------- 社群的設定（業主在管理端改，存在 settings 的 social） ----------
   comments：開放留言；reactions：心情反應；gif：GIF；bursts：直播的飄 emoji（出事的時候可以先關）。
   klipy、giphy：外部 GIF 服務。on 有沒有用、key 金鑰、base 網址（KLIPY 的 Tenor 相容介面；之後官方換網址時可以改）。
   rating：外部 GIF 的分級（g、pg、pg-13、r）。金鑰只在後台用，片庫清單不會送出 */
export const DEFAULT_SOCIAL = Object.freeze({
  comments: true, reactions: true, gif: true, bursts: true, rating: 'pg-13',
  klipy: { on: false, key: '', base: 'https://api.klipy.com/v2' },
  giphy: { on: false, key: '' },
});
const RATINGS = ['g', 'pg', 'pg-13', 'r'];
export function socialOf(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const D = DEFAULT_SOCIAL, yes = (v, d) => (typeof v === 'boolean' ? v : d);
  const key = (v) => (typeof v === 'string' && /^[\w-]{0,120}$/.test(v.trim()) ? v.trim() : '');
  const k = s.klipy || {}, g = s.giphy || {};
  let base = D.klipy.base;
  try { const u = new URL(String(k.base || '')); if (u.protocol === 'https:' && HOSTS.klipy(u.hostname)) base = u.origin + u.pathname.replace(/\/+$/, ''); } catch { /* 用預設的 */ }
  return {
    comments: yes(s.comments, D.comments), reactions: yes(s.reactions, D.reactions), gif: yes(s.gif, D.gif), bursts: yes(s.bursts, D.bursts),
    rating: RATINGS.includes(s.rating) ? s.rating : D.rating,
    klipy: { on: yes(k.on, false) && !!key(k.key), key: key(k.key), base },
    giphy: { on: yes(g.on, false) && !!key(g.key), key: key(g.key) },
  };
}
// 給網站的那一份（片庫清單帶著）：開了哪些、表情清單。不含金鑰
export const socialPublic = (s) => ({ on: { comments: s.comments, reactions: s.reactions, gif: s.gif, bursts: s.bursts }, quick: QUICK, emoji: EMOJI_GROUPS, max: MAX_REACTIONS, gifFrom: s.klipy.on ? 'klipy' : s.giphy.on ? 'giphy' : 'site' });
