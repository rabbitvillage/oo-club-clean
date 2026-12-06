// 檢查與本機開發用的入口（跑在 miniflare 裡，和 Cloudflare 上是同一個執行環境）：只把連線交給那一間聊天室。
// 身分放在標頭裡直接給（x-oo-who、x-oo-session），等於扮演正式站入口（backend/worker-core.js 的 openChat）驗證完之後的那一步。
// 用它的地方：tests/chat-api.mjs（檢查聊天室的規則）、tools/dev.mjs（這台電腦開發時的聊天室，身分由開發伺服器先查好）。
// 正式站不用這個檔案。
export { ChatRoom } from '../backend/chat-room.js';

export default {
  fetch(request, env) {
    // 網址最後一段是聊天室的名字；打賞（業主版-FR-017）是 /名字/announce
    const parts = new URL(request.url).pathname.split('/').filter(Boolean);
    const room = (parts[parts.length - 1] === 'announce' ? parts[parts.length - 2] : parts[parts.length - 1]) || 'room';
    return env.CHAT.getByName(room).fetch(request);
  },
};
