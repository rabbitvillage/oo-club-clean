/*
 * 正式網站用的後台入口（跑在 Cloudflare 上）
 * PikPak 帳密（pikpak-auth.js）與管理員密碼的雜湊值（admin-auth.js）：平常是空白，上架時由 tools/deploy.sh 從鑰匙圈暫時寫入。
 */
import { makeWorker } from './worker-core.js';
import AUTH from './pikpak-auth.js';
import ADMIN from './admin-auth.js';

// 聊天室（一場直播一間）：Cloudflare 要從入口檔案看得到這個類別，才會替它開「可以保持連線的小型後台」。設定在 cloudflare.config.ts
export { ChatRoom } from './chat-room.js';
// 儲值服務 point.example.com 呼叫 club 的專用入口（業主版-FR-006）：換登入、查餘額、入點。只有綁了它的服務呼叫得到，見 backend/point-entry.js
export { PointBridge } from './point-entry.js';
// 偷偷下載預警的看門後台（業主版-FR-021）：一位會員一個。設定在 cloudflare.config.ts（GUARD），程式在 backend/guard.js
export { WatchGuard } from './guard.js';
// 這個版本的設定：儲值服務的網址（point）。沒填就是還沒開通，「儲值」入口回 404。
// PikPak 只讀哪個資料夾（pikpak.root，業主版-FR-012）；沒填是 /Video
import instance from '../instance.config.json' with { type: 'json' };

export default makeWorker(AUTH, ADMIN, {
  pointOrigin: instance.point ? 'https://' + instance.point : '',
  pikpakRoot: instance.pikpak?.root || '',
});
