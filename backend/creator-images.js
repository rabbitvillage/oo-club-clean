/*
 * 創作者上傳的圖片（業主版-FR-013 查核點 2）：頭像、封面（之後還有圖片區塊的圖）
 * ------------------------------------------------------------
 * 檔案在 R2 儲存桶的 creators/創作者代號/圖片代號.副檔名，由 /cimg/創作者代號/圖片代號.副檔名 送出，誰都拿得到（和廣告圖一樣）。
 * 每張圖在資料庫有一列（creator_images：誰的、哪一種、多大、寬高，讀寫在 backend/page-store.js）；版面裡只記圖片代號。
 *
 * 收圖的規矩。瀏覽器上傳前已經把圖重新壓過一次（site/js/studio-page.js），這裡不信它，全部再檢查：
 *   1. 只收自己網站的頁面送來的（Origin 要是自己）。這個網址收的不是 JSON，所以要靠它擋下別的網站偷送的
 *   2. 內容類型要是 PNG、JPEG、WebP、AVIF 其中一種；大小不超過業主定的上限（邊讀邊數，超過就停，不會把很大的檔案整個讀進來）
 *   3. 看檔案開頭認出真正的種類，要和它自己說的一樣；不收會動的圖（沿用 backend/spots.js 的 picType、moving）
 *   4. 長寬各不超過 8192、總共不超過 2000 萬像素：幾 MB 的檔案也可以解開成幾十億像素，觀眾的手機會撐不住
 *   5. 不收帶著相機或修圖軟體寫進去的資料的圖（裡面可能有拍攝地點）。網站的上傳按鈕會先去掉；這裡擋的是繞過按鈕直接送的
 *   6. 每位創作者最多放幾張、總共多大有上限（暫定；會員規格第 10 節的儲存空間規則做好之前先用這個）
 *
 * 清掉：
 *   - gc：不再被草稿、發佈的版面、保留的版本用到，而且放超過一小時的圖，在發佈或放棄草稿之後刪掉（檔案與資料庫那一列都刪）
 *   - takedown：業主拿掉的圖，馬上從儲存桶刪掉；資料庫那一列留著（記是誰、什麼時候拿掉的），頭像或封面用到它的一起清空。
 *     刪檔失敗要讓業主知道（不吞掉）：再按一次會接著把檔案刪完
 */
import { picType, moving } from './spots.js';
import { IMAGES } from './page-rules.js';

const PREFIX = 'creators/';
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };
const FILE = /^(i[0-9a-f]{10})\.(png|jpg|webp|avif)$/;
const CREATOR = /^k[0-9a-f]{10}$/;
const KEEP_MS = 60 * 60 * 1000;                           // 剛放上去、還沒被用到的圖，至少留一小時（正在編輯的人可能還沒存）
export const MAX_IMAGES = 200, MAX_BYTES = 200 * 1024 * 1024;   // 每位創作者最多幾張、總共多大（暫定）
const KIND_NAME = { avatar: '頭像', cover: '封面', pic: '圖片' };

const fail = (message, status = 400, more = {}) => Object.assign(new Error(message), { status, ...more });
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const be16 = (b, i) => (b[i] << 8) | b[i + 1];
const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
// 在開頭的一段裡找四個字的記號（AVIF 的盒子名稱）。回傳每一個出現的位置
function findAll(b, word, limit) {
  const w = [...word].map((c) => c.charCodeAt(0)), out = [];
  const end = Math.min(b.length, limit) - 4;
  for (let i = 0; i <= end; i++) if (b[i] === w[0] && b[i + 1] === w[1] && b[i + 2] === w[2] && b[i + 3] === w[3]) out.push(i);
  return out;
}
// JPEG 是一段一段的：每一段開頭是 FF 加一個代號。走過每一段（到影像資料開始為止），把代號與位置交給 visit；visit 回傳東西就停
function eachJpegPart(b, visit) {
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i += 1; continue; }                                     // 填充用的 FF
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }   // 沒有長度的段
    if (m === 0xda || m === 0xd9) return null;                                // 影像資料開始、結束：後面不用看了
    const got = visit(m, i);
    if (got) return got;
    i += 2 + be16(b, i + 2);
  }
  return null;
}

// 從檔案開頭讀出寬高（不解開整張圖）。讀不出來回傳 null
export function picSize(b, type) {
  if (type === 'png') return b.length >= 24 && ascii(b, 12, 4) === 'IHDR' ? { w: be32(b, 16), h: be32(b, 20) } : null;
  if (type === 'jpg') {
    // 寫著寬高的那一段（SOF）：代號 C0～CF，扣掉 C4、C8、CC
    return eachJpegPart(b, (m, i) => (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && i + 9 <= b.length ? { w: be16(b, i + 7), h: be16(b, i + 5) } : null));
  }
  if (type === 'webp') {
    if (b.length < 30) return null;
    const kind = ascii(b, 12, 4);
    if (kind === 'VP8X') return { w: 1 + le24(b, 24), h: 1 + le24(b, 27) };
    if (kind === 'VP8 ') return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? { w: le16(b, 26) & 0x3fff, h: le16(b, 28) & 0x3fff } : null;
    if (kind === 'VP8L') return b[20] === 0x2f ? { w: 1 + (b[21] | ((b[22] & 0x3f) << 8)), h: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) } : null;
    return null;
  }
  if (type === 'avif') {
    // 寬高寫在 ispe 這個盒子裡；有好幾個時（縮圖、拼起來的大圖）取最大的
    let best = null;
    for (const p of findAll(b, 'ispe', 262144)) {
      if (p + 16 > b.length) continue;
      const w = be32(b, p + 8), h = be32(b, p + 12);
      if (!best || w * h > best.w * best.h) best = { w, h };
    }
    return best;
  }
  return null;
}

// 這張圖裡有沒有相機或修圖軟體寫進去的資料（Exif、XMP：拍攝地點、裝置型號都在這種地方）
export function hasExif(b, type) {
  if (type === 'jpg') return !!eachJpegPart(b, (m) => m === 0xe1);            // APP1 這一段就是 Exif 或 XMP
  if (type === 'png') {
    for (let i = 8; i + 12 <= b.length;) {
      const len = be32(b, i), t = ascii(b, i + 4, 4);
      if (t === 'eXIf') return true;
      if (t === 'iTXt' && ascii(b, i + 8, 17) === 'XML:com.adobe.xmp') return true;
      if (t === 'IEND') return false;
      i += 12 + len;
    }
    return false;
  }
  if (type === 'webp') return b.length > 20 && ascii(b, 12, 4) === 'VP8X' && (b[20] & 0x0c) !== 0;   // 0x08 有 Exif、0x04 有 XMP
  if (type === 'avif') return findAll(b, 'Exif', 262144).length > 0;
  return false;
}

// 讀進請求的內容，最多 max 個位元組：邊讀邊數，超過就停
async function readCapped(request, max, tooBig) {
  if (Number(request.headers.get('content-length') || 0) > max) throw tooBig;
  const reader = request.body && request.body.getReader ? request.body.getReader() : null;
  if (!reader) {
    const all = new Uint8Array(await request.arrayBuffer());
    if (all.length > max) throw tooBig;
    return all;
  }
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { try { await reader.cancel(); } catch { /* 已經斷了 */ } throw tooBig; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const hex = () => [...crypto.getRandomValues(new Uint8Array(5))].map((x) => x.toString(16).padStart(2, '0')).join('');
// 圖片的網址。file 是「圖片代號.副檔名」
export const imageUrl = (creatorId, file) => (creatorId && file ? `/cimg/${creatorId}/${file}` : null);

export function makeCreatorImages({ store, bucket, clock = Date.now }) {
  const keyOf = (creatorId, id, ext) => `${PREFIX}${creatorId}/${id}.${ext}`;

  return {
    /*
     * 收一張圖。c 是創作者那一列；kind 是 avatar、cover、pic；origin 是這個網站自己的來源（https://網域）。
     * 回傳 { id, kind, url, w, h, bytes }。先記進資料庫再存檔：檔案存不進去就把那一列拿掉
     */
    async save(c, kind, request, origin) {
      if (request.headers.get('origin') !== origin) throw fail('請從網站的頁面上傳。', 403);
      if (!IMAGES.kinds.includes(kind)) throw fail('沒有這一種圖片。');
      const locked = await store.pageLocked(c.id);
      if (locked) throw fail('業主暫時鎖住了這一頁的編輯。', 423, { code: 'locked', note: locked.lock_note || '' });
      const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!IMAGES.types.includes(type)) throw fail('只收 PNG、JPEG、WebP、AVIF 圖片。', 415);
      const R = (await store.clubRules()).page;
      const max = { avatar: R.avatarKb, cover: R.coverKb, pic: R.picKb }[kind] * 1024;
      const use = await store.imageUsage(c.id);
      if (use.count >= MAX_IMAGES || use.bytes >= MAX_BYTES) throw fail('放的圖片太多了。先發佈或放棄草稿（沒用到的圖會清掉），再放新的。', 409, { code: 'full' });
      const buf = await readCapped(request, max, fail(`${KIND_NAME[kind]}太大了，最多 ${max >= 1048576 ? max / 1048576 + ' MB' : max / 1024 + ' KB'}。`, 413));
      const ext = picType(buf);
      if (!ext || TYPES[ext] !== type) throw fail('這個檔案不是 PNG、JPEG、WebP 或 AVIF 圖片。');
      if (moving(buf, ext)) throw fail('不收會動的圖片：網站的畫面不會自己動。');
      const size = picSize(buf, ext);
      if (!size || !(size.w > 0 && size.h > 0)) throw fail('看不出這張圖的大小，請換一張。');
      if (size.w > IMAGES.maxSide || size.h > IMAGES.maxSide || size.w * size.h > IMAGES.maxPixels) throw fail(`這張圖太大張了（${size.w} × ${size.h}）。長寬各不能超過 ${IMAGES.maxSide}。`);
      if (hasExif(buf, ext)) throw fail('這張圖帶著相機或修圖軟體寫進去的資料（可能有拍攝地點）。請用網站的上傳按鈕，它會先把這些資料去掉。');
      const id = 'i' + hex();
      await store.imageAdd({ id, creatorId: c.id, kind, ext, bytes: buf.length, w: size.w, h: size.h });
      try {
        await bucket.put(keyOf(c.id, id, ext), buf, { httpMetadata: { contentType: TYPES[ext] } });
      } catch (e) {
        await store.imageDrop(id).catch(() => {});
        throw fail('圖片暫時存不進去，請再試一次。', 502);
      }
      return { id, kind, url: imageUrl(c.id, `${id}.${ext}`), w: size.w, h: size.h, bytes: buf.length };
    },

    // 送一張圖給瀏覽器。誰都拿得到；名字不合規定、或儲存桶裡沒有（被清掉、被業主拿掉），一律 404
    async send(request, creatorId, file) {
      const m = String(file).match(FILE);
      if (!m || !CREATOR.test(creatorId)) return new Response('not found', { status: 404 });
      const headers = {
        'Content-Type': TYPES[m[2]],
        'X-Content-Type-Options': 'nosniff',
        // 就算有人把別的東西塞進來當圖片，瀏覽器也不會把它當網頁執行
        'Content-Security-Policy': "default-src 'none'; sandbox",
        // 每放一次就是新的代號，同一個網址的內容永遠不變，可以讓瀏覽器記一年
        'Cache-Control': 'public, max-age=31536000, immutable',
      };
      const key = PREFIX + creatorId + '/' + file;
      if (request.method === 'HEAD') {
        const h = await bucket.head(key);
        return h ? new Response(null, { headers: { ...headers, 'Content-Length': String(h.size) } }) : new Response('not found', { status: 404 });
      }
      const o = await bucket.get(key);
      if (!o) return new Response('not found', { status: 404 });
      return new Response(o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
    },

    // 清掉這位創作者沒人用的圖（見開頭的說明）。回傳清掉幾張
    async gc(creatorId) {
      const used = await store.imageRefs(creatorId);
      const now = clock();
      let n = 0;
      for (const r of await store.imageRows(creatorId)) {
        if (used.has(r.id) || now - Date.parse(r.created_at) < KEEP_MS) continue;
        await bucket.delete(keyOf(creatorId, r.id, r.ext));
        await store.imageDrop(r.id);
        n += 1;
      }
      return n;
    },

    // 業主拿掉一張圖。by：誰拿掉的。先讓它從頁面上消失（資料庫），再刪檔案；刪檔失敗會說，再按一次接著刪
    async takedown(creatorId, imageId, by) {
      const r = await store.imageRow(imageId);
      if (!r || r.creator_id !== creatorId || r.purged_at) throw fail('沒有這張圖。', 404);
      if (!r.removed_at) await store.imageRemove(r, by);
      try {
        await bucket.delete(keyOf(creatorId, r.id, r.ext));
      } catch (e) {
        throw fail('這張圖已經從頁面上拿掉了，但檔案還沒刪掉。請再按一次。', 502);
      }
      await store.imagePurged(r.id);
    },
  };
}
