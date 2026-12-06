/*
 * 儲值服務在 Cloudflare 上的入口（業主版-FR-006）
 * ------------------------------------------------------------
 *   fetch      網址：/api/… 交給 app.js，其他交給網站檔案（point/site/）；每一個回應都加安全標頭
 *   scheduled  每分鐘一次：對帳（watch.js 的 sweep）
 *
 * env：
 *   DB      這個服務自己的 D1（oo-point）
 *   CLUB    到 club 的服務連線（指到 oo-club 的 PointBridge 專用入口）：換登入、查餘額、入點
 *   ASSETS  網站檔案
 * 另外匯出 PointAdmin：club 管理端專用的入口（point/backend/admin-entry.js），網路上沒有網址。
 * 收款地址與 club 的網址在 point.config.json，跟著部署走、網頁上改不了。
 * 讀鏈上轉入的零件（providers）是 P2；在那之前排程只會把逾時的訂單標成 expired。
 */
import { createPointApp } from './app.js';
import { makeWatcher } from './watch.js';
import { openChains } from './chains.js';
import { makePointAdmin } from './admin.js';
import config from '../point.config.json' with { type: 'json' };

const chains = openChains(config.receive);
let app = null, watcher = null;
const appOf = (env) => (app ||= createPointApp({ db: env.DB, club: env.CLUB, chains, fiat: config.fiat || {} }));
const watcherOf = (env) => (watcher ||= makeWatcher({ store: appOf(env).store, chains, providers: {}, club: env.CLUB, log: (m) => console.log(m) }));
// 業主處理儲值（P3）：club 的管理端經服務連線呼叫 PointAdmin（point/backend/admin-entry.js）
let admin = null;
export const adminOf = (env) => (admin ||= makePointAdmin({ store: appOf(env).store, watcher: watcherOf(env), chains }));
export { PointAdmin } from './admin-entry.js';

export default {
  async fetch(request, env) {
    return appOf(env).serve(request, (r) => env.ASSETS.fetch(r));
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(watcherOf(env).sweep().then((r) => { if (r.errors.length) console.log('[對帳] 有錯誤', r.errors.join('；')); }));
  },
};
