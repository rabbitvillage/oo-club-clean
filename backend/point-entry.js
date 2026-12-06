/*
 * 儲值服務（point.example.com，Cloudflare 上叫 oo-point）呼叫 club 的專用入口（業主版-FR-006）
 * ------------------------------------------------------------
 * 這是 Cloudflare 的 WorkerEntrypoint『服務之間呼叫的專用入口』：只有在 Cloudflare 設定裡綁了這個入口的服務
 * （point/cloudflare.config.ts 的 CLUB）呼叫得到，網路上任何網址都打不到它。
 * 真正的規則在 backend/point-bridge.js（這台電腦的檢查直接測那一份）；這裡只是把它接到 Cloudflare。
 *
 * 開頭的 cloudflare:workers 只有 Cloudflare 的執行環境認得：只能由 backend/worker.js 匯出，
 * 不要從 app.js、tools/dev.mjs 這些 Node 會跑的檔案 import 這個檔案。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { makeStore } from './store.js';
import { makePointBridge } from './point-bridge.js';

let bridge = null;   // 同一個執行環境內重複使用
const bridgeOf = (env) => (bridge ||= makePointBridge({ db: env.DB, store: makeStore(env.DB) }));

export class PointBridge extends WorkerEntrypoint {
  // 換登入：一次性憑證 → { memberId, name } 或 null
  async redeem(token) { return bridgeOf(this.env).redeem(token); }
  // 查餘額：{ active, balance, name }
  async balance(memberId) { return bridgeOf(this.env).balance(memberId); }
  // 入點：{ orderId, memberId, points, note } → { id, balance, repeat? }。錯誤帶 status（400 內容不對、404 沒有這位會員、409 同一張訂單內容不同）
  async credit(order) {
    try { return await bridgeOf(this.env).credit(order); }
    catch (e) { return { error: e.message, status: e.status || 500 }; }   // 錯誤用一般的值傳回去：跨服務丟出的例外會掉欄位
  }
}
