#!/bin/sh
# 儲值服務 point.example.com 上架到 Cloudflare（業主版-FR-006）
# ------------------------------------------------------------
# 用法（在專案的任何位置都可以）：
#   sh point/tools/deploy.sh --dry-run   預演：只印出會送什麼，不會上架（資料庫還沒建也可以預演，用假代號）
#   sh point/tools/deploy.sh             正式上架（要先建好 D1、把代號填進 point/point.config.json）
#
# 和 club 的 tools/deploy.sh 不同：儲值服務沒有任何帳密或密碼要帶進去（收款地址是公開的，寫在 point.config.json）。
# 要先上架 club（帶 PointBridge 專用入口），point 的服務連線 CLUB 才接得到。
# 規矩：一律先預演給使用者看、使用者當次同意才正式上架。
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 1
if [ "$1" = "--dry-run" ]; then
  POINT_DRY_RUN=1 exec cf deploy --dry-run
fi
exec cf deploy "$@"
