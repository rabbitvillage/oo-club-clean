/*
 * club 管理端呼叫儲值服務的專用入口（業主版-FR-006 P3）
 * ------------------------------------------------------------
 * Cloudflare 的 WorkerEntrypoint『服務之間呼叫的專用入口』：只有綁了它的服務（club 的 cloudflare.config.ts 的 POINT）呼叫得到，網路上沒有網址。
 * 規則在 point/backend/admin.js（這台電腦的檢查直接測那一份）；這裡只是接到 Cloudflare。
 * 開頭的 cloudflare:workers 只有 Cloudflare 的執行環境認得：只能由 point/backend/worker.js 匯出。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { adminOf } from './worker.js';

export class PointAdmin extends WorkerEntrypoint {
  async overview(opts) { return adminOf(this.env).overview(opts); }
  async setPacks(list) { return adminOf(this.env).setPacks(list); }
  async approve(id, opts) { return adminOf(this.env).approve(id, opts); }
  async dismiss(id, opts) { return adminOf(this.env).dismiss(id, opts); }
  async handled(key, opts) { return adminOf(this.env).handled(key, opts); }
}
