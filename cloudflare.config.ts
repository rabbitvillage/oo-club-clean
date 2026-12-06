// OO影視站 的上架設定（Cloudflare Workers）
// 上架的內容有兩部分：
//   1. site/ 裡的網站檔案（要上架哪個資料夾寫在 wrangler.config.ts）
//   2. backend/worker.js 這支後台程式：片庫清單、管理端、影片、影片的圖片
// 上架指令與注意事項見 Docs/custom-queries/README.md。
import { bindings, defineConfig, exports } from "cf/config";
// 這個版本的名字、網址、資料庫、儲存桶都在 instance.config.json（母版裡是空的，說明見 Docs/版本設定.md）
import instance from "./instance.config.json" with { type: "json" };
// 可選的功能開了哪些（AniList 在母版裡關著）
import FEATURES from "./backend/features.js";
// 儲值服務的名字（業主版-FR-006）：POINT 這條服務連線要指到它
import pointConfig from "./point/point.config.json" with { type: "json" };

// 母版沒填設定就不能打包、不能上架：避免母版不小心蓋到任何一個正式站
const missing = [["name", instance.name], ["domain", instance.domain], ["d1.name", instance.d1?.name], ["d1.id", instance.d1?.id], ["r2", instance.r2]]
  .filter(([, v]) => !v).map(([k]) => k);
if (missing.length) throw new Error(`instance.config.json 還沒填：${missing.join("、")}。母版不能直接上架，先決定是哪一個版本（說明見 Docs/版本設定.md）。`);

export default defineConfig({
  worker: {
    // Cloudflare 上這個服務的名字。改名會變成「另外建立一個新的服務」，不是改名
    name: instance.name,
    // 執行環境的版本日期
    compatibilityDate: "2026-10-06",
    // 後台程式的入口
    entrypoint: "./backend/worker.js",
    // 這四類網址先交給後台程式（片庫清單與管理端在 /api/ 底下、影片、影片的圖片、影片的字幕）；後台不負責的再送出網站檔案
    assets: { runWorkerFirst: ["/api/*", "/media/*", "/art/*", "/sub/*"] },
    env: {
      // 讓後台程式把不歸它管的網址，改送網站裡原本的檔案
      ASSETS: bindings.assets(),
      // 管理端的資料（上下架、文案、系列、標籤、版位）存在這個 D1 資料庫；結構由後台自動建立（backend/schema.js）
      DB: bindings.d1({ name: instance.d1.name, id: instance.d1.id }),
      // Workers AI：管理端從 AniList 帶入介紹時，把英文介紹翻成日文（backend/anilist.js）。只有管理員按按鈕才會用到。
      // 只在 backend/features.js 打開 AniList 時才接上；母版沒有打開，所以沒有這個綁定
      ...(FEATURES.anilist ? { AI: bindings.ai() } : {}),
      // 直播的聊天室（一場直播一間）：後台入口用這個名字找到那一場的聊天室（backend/worker-core.js 的 openChat）。
      // 指到的是這個服務自己的 ChatRoom，宣告在下面的 exports
      CHAT: bindings.durableObject({ worker: instance.name, exportName: "ChatRoom" }),
      // R2 儲存桶：放 R2 那一條上片管線的影片、圖片、字幕（backend/r2.js，FR-041）。不公開，只有後台程式讀得到；
      // 檔案由這台電腦的 tools/r2-upload.mjs 經由管理端的入口傳進來。每個版本自己建一個（cf r2 buckets create，先預演）
      MEDIA: bindings.r2({ name: instance.r2 }),
      // 儲值服務 point.example.com 給業主用的入口（業主版-FR-006 P3）：管理端「會員制度 → 儲值」經這條服務連線讀訂單、確認、結案、改點數包。
      // 只指到 oo-point 的 PointAdmin 專用入口（point/backend/admin-entry.js），碰不到它的其他東西。只有設定了儲值網域（instance.point）才接
      ...(instance.point ? { POINT: bindings.worker({ worker: pointConfig.name, exportName: "PointAdmin" }) } : {}),
      // 偷偷下載預警（業主版-FR-021）：一位會員一個看門後台（backend/guard.js 的 WatchGuard），送 R2 影片時把摘要交給它。
      // 指到的是這個服務自己的 WatchGuard，宣告在下面的 exports
      GUARD: bindings.durableObject({ worker: instance.name, exportName: "WatchGuard" }),
      // PikPak 帳密與管理端密碼不寫在這裡：上架時由 tools/deploy.sh 從鑰匙圈帶入後台程式
      // （backend/pikpak-auth.js、backend/admin-auth.js），上架完自動換回空白。
    },
    // 後台程式裡「可以保持連線的小型後台」（Durable Objects）：聊天室。程式在 backend/chat-room.js，由 backend/worker.js 匯出。
    // storage: "sqlite" 是它自己的小資料庫（放最近的聊天訊息）。
    // 之後如果要把這個類別改名或拿掉，要照 Cloudflare 的規矩在這裡宣告（renamed、deleted），不能直接刪掉這一行
    exports: {
      ChatRoom: exports.durableObject({ storage: "sqlite" }),
      // 儲值服務 point.example.com 呼叫 club 的專用入口（業主版-FR-006，backend/point-entry.js）：換登入、查餘額、入點。
      // 只有綁了它的服務（point/cloudflare.config.ts 的 CLUB）呼叫得到，沒有任何網址
      PointBridge: exports.worker(),
      // 偷偷下載預警的看門後台（業主版-FR-021，backend/guard.js）：一位會員一個，自己的小資料庫只放最近 24 小時的請求摘要
      WatchGuard: exports.durableObject({ storage: "sqlite" }),
    },
    // 正式網址。上架時 Cloudflare 會自動建立這個子網域的 DNS 記錄與憑證
    domains: [instance.domain],
    // 不另外開 <服務名稱>.<帳號>.workers.dev 這個備用網址，只走自己的網域
    workersDev: false,
    // 記錄與監控（Cloudflare 後台可以看）
    observability: { enabled: true },
  },
});
