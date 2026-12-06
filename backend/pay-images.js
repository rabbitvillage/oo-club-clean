/*
 * 收款碼的圖片（業主版-FR-017）：微信、支付寶的收款碼，代收商家的二維碼，穩定幣地址的二維碼
 * ------------------------------------------------------------
 * 業主在管理端「會員制度 → 收款方式」放圖。檔案在 R2 儲存桶的 pay/檔名，由 /api/pay/qr/檔名 送出，誰都拿得到
 * （收款碼本來就是要給付款的人掃的）。檔名每放一次換一個，同一個網址的內容永遠不變，可以讓瀏覽器記一年。
 *
 * 收圖的規矩（和廣告圖同一套，backend/spots.js）：
 *   - 只有管理員送得進來（backend/admin.js 先確認過）；內容類型要是 PNG、JPEG、WebP；最多 2 MB
 *   - 看檔案開頭認出真正的種類，要和它自己說的一樣；不收會動的圖
 * 圖放進來時還沒有用到：業主按「儲存」之後，設定裡才記著它。不再用到的舊圖在儲存之後刪掉（drop）。
 */
import { picType, moving } from './spots.js';
import { PIC } from './pay-rules.js';

const PREFIX = 'pay/';
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
export const PAY_PIC_MAX = 2 * 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function makePayImages({ bucket }) {
  const name = () => 'q' + [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    // 收一張圖，回傳 { file 檔名, url 網址 }
    async save(request) {
      const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!Object.values(TYPES).includes(type)) throw fail('只收 PNG、JPEG、WebP 圖片。', 415);
      if (Number(request.headers.get('content-length') || 0) > PAY_PIC_MAX) throw fail('圖片太大了，最多 2 MB。', 413);
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.length > PAY_PIC_MAX) throw fail('圖片太大了，最多 2 MB。', 413);
      const ext = picType(buf);
      if (!ext || TYPES[ext] !== type) throw fail('這個檔案不是 PNG、JPEG 或 WebP 圖片。');
      if (moving(buf, ext)) throw fail('不收會動的圖片。');
      const file = `${name()}.${ext}`;
      await bucket.put(PREFIX + file, buf, { httpMetadata: { contentType: TYPES[ext] } });
      return { file, url: `/api/pay/qr/${file}` };
    },
    // 刪掉不再用到的圖（設定存好之後）。刪不掉不影響設定，留在儲存桶裡也沒有人會連到
    async drop(files) {
      for (const f of files || []) if (PIC.test(f)) await bucket.delete(PREFIX + f).catch(() => {});
    },
    // 送一張圖給瀏覽器。名字不合規定、或儲存桶裡沒有，一律 404
    async send(request, file) {
      const m = PIC.exec(file);
      if (!m) return new Response('not found', { status: 404 });
      const headers = { 'Content-Type': TYPES[m[1]], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable' };
      const o = await bucket.get(PREFIX + file);
      if (!o) return new Response('not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return new Response(request.method === 'HEAD' ? null : o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
    },
  };
}
