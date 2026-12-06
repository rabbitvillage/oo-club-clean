// 儲值服務 point.example.com 的上架設定（Cloudflare Workers，業主版-FR-006）
// 和 club（上一層的 cloudflare.config.ts）是兩個獨立的服務：自己的程式、自己的 D1、自己的網址。
// 兩邊只靠 CLUB 這一條服務連線接起來（Cloudflare 內部，不經網路）。上架是 P4，要先 --dry-run 給使用者看、使用者當次同意。
import { bindings, defineConfig, exports, triggers } from "cf/config";
import config from "./point.config.json" with { type: "json" };

// 沒填資料庫就不能打包、不能上架（D1 要先建，先預演、使用者同意）。
// 唯一的例外：point/tools/deploy.sh --dry-run 在資料庫還沒建之前預演，用一個全是 0 的假代號（POINT_DRY_RUN=1），只印出會送什麼，不會上架
const d1Id = config.d1?.id || (process.env.POINT_DRY_RUN === "1" ? "00000000-0000-0000-0000-000000000000" : "");
if (!d1Id) throw new Error("point.config.json 的 d1.id 還沒填：儲值服務的 D1 資料庫還沒建立。");

export default defineConfig({
  worker: {
    name: config.name,
    compatibilityDate: "2026-10-06",
    entrypoint: "./backend/worker.js",
    // 每一個網址都先經過後台程式：網站檔案也要加上安全標頭（CSP、不准被嵌入、HSTS…，見 backend/app.js 的 harden）
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
      // 這個服務自己的資料庫：訂單、看到的轉帳、point 自己的登入、點數包。會員的點數不在這裡
      DB: bindings.d1({ name: config.d1.name, id: d1Id }),
      // 到 club 的服務連線：只指到 club 的 PointBridge 專用入口（換登入、查餘額、入點），碰不到 club 的其他東西
      CLUB: bindings.worker({ worker: config.club.service, exportName: "PointBridge" }),
    },
    // club 管理端專用的入口（backend/admin-entry.js）：只有 club 的 POINT 綁定呼叫得到，沒有任何網址
    exports: { PointAdmin: exports.worker() },
    // 每分鐘對帳一次（backend/watch.js）
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    domains: [config.domain],
    workersDev: false,
    observability: { enabled: true },
  },
});
