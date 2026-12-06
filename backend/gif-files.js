/*
 * 站內 GIF 庫的檔案（業主版-FR-018）：業主在管理端上傳的 GIF，存在 R2 儲存桶的 gif/代號.副檔名，由 /api/gif/f/代號.副檔名 送出，誰都拿得到。
 * ------------------------------------------------------------
 * 收檔的規矩（和收款碼、廣告圖同一套想法）：
 *   - 只有管理員送得進來（backend/admin.js 先確認過）；內容類型要是 GIF 或 WebP；最多 3 MB
 *   - 看檔案開頭認出真正的種類，要和它自己說的一樣；從檔案開頭讀出寬高（畫面先留好位置，不會跳）
 * 這裡的 GIF 本來就是要動的：不擋會動的圖。每放一次換一個名字，同一個網址的內容永遠不變，可以讓瀏覽器記一年
 */
const PREFIX = 'gif/';
const TYPES = { gif: 'image/gif', webp: 'image/webp' };
export const GIF_FILE_MAX = 3 * 1024 * 1024;
const FILE = /^(g[0-9a-f]{10})\.(gif|webp)$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

// 認出種類與寬高（GIF：檔頭後面的邏輯畫面大小；WebP：VP8X、VP8、VP8L 三種寫法）。認不出來回傳 null
export function gifKind(b) {
  if (b.length >= 10 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return { ext: 'gif', w: le16(b, 6), h: le16(b, 8) };
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const t = ascii(b, 12, 4);
    if (t === 'VP8X') return { ext: 'webp', w: le24(b, 24) + 1, h: le24(b, 27) + 1 };
    if (t === 'VP8 ') return { ext: 'webp', w: le16(b, 26) & 0x3fff, h: le16(b, 28) & 0x3fff };
    if (t === 'VP8L') { const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { ext: 'webp', w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 }; }
  }
  return null;
}

export function makeGifFiles({ bucket }) {
  const name = () => 'g' + [...crypto.getRandomValues(new Uint8Array(5))].map((x) => x.toString(16).padStart(2, '0')).join('');
  return {
    // 收一張 GIF，回傳 { id, ext, w, h, bytes }（還沒記進 GIF 庫：API 那一層接著記）
    async save(request) {
      const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!Object.values(TYPES).includes(type)) throw fail('只收 GIF 或 WebP。', 415);
      if (Number(request.headers.get('content-length') || 0) > GIF_FILE_MAX) throw fail('檔案太大了，最多 3 MB。', 413);
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.length > GIF_FILE_MAX) throw fail('檔案太大了，最多 3 MB。', 413);
      const k = gifKind(buf);
      if (!k || TYPES[k.ext] !== type) throw fail('這個檔案不是 GIF 或 WebP。');
      if (!(k.w > 0 && k.h > 0 && k.w <= 4000 && k.h <= 4000)) throw fail('圖片的寬高不對（最多 4000）。');
      const id = name();
      await bucket.put(`${PREFIX}${id}.${k.ext}`, buf, { httpMetadata: { contentType: TYPES[k.ext] } });
      return { id, ext: k.ext, w: k.w, h: k.h, bytes: buf.length };
    },
    async drop(file) { if (FILE.test(file)) await bucket.delete(PREFIX + file).catch(() => {}); },
    // 送一張給瀏覽器。名字不合規定、或儲存桶裡沒有，一律 404
    async send(request, file) {
      const m = FILE.exec(file);
      if (!m) return new Response('not found', { status: 404 });
      const o = await bucket.get(PREFIX + file);
      if (!o) return new Response('not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return new Response(request.method === 'HEAD' ? null : o.body, { headers: { 'Content-Type': TYPES[m[2]], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length': String(o.size) } });
    },
  };
}
