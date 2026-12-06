// 建置設定：儲值服務要上架的網站檔案在 site 資料夾（和 club 同一種寫法）
import { defineWranglerConfig } from "wrangler/experimental-config";

export default defineWranglerConfig({
  assetsDirectory: "site",
});
