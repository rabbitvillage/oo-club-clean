# FR-20261206-public-sanitize『公開版去敏』

## 1. 改了什麼

### 移除（不放進公開版）
- `HANDOFF.md`：內部交接文件（上架版本、部署細節、個人計畫檔路徑、合作者名字）。
- `.claude/launch.json`：本機開發伺服器設定，內含本機磁碟路徑。
- `Docs/preview/`：111 張畫面截圖（約 51 MB，含收款機畫面與管理端畫面）。
- `Docs/教學影片/`：兩支創作者教學影片（約 30 MB、19 MB）。
- `tests/pikpak-from-cloudflare/node_modules`：指向上層 node_modules 的符號連結。

### 替換
- 網域：業主自己的網域與子網域 → `club.example.com`、`point.example.com`、`video.example.com`、`example.com`；CRM 用的網域（含 desk／optout／寄信退信子網域）→ `example.net`（程式、測試、文件一起換，彼此仍一致）。
- Cloudflare D1 資料庫編號：`instance.config.json`、`point/point.config.json` → `YOUR_D1_DATABASE_ID_HERE`；`crm/wrangler.toml` → 全 0 佔位字（`crm/tools/deploy.sh` 本來就是看到全 0 才去填真正的編號）。
- 文件裡的部署版本編號、資料庫編號、Cloudflare 使用者編號 → `<ID>`。
- 本機路徑（外接碟專案路徑、個人計畫檔、個人下載資料夾、借用的 playwright-core 位置）→ 佔位字；`crm/tools/build.sh`、`crm/tools/deploy.sh`、`meta-tests/risk/crm-rules.mjs` 的 `CARGO_HOME` 預設改為 `$HOME/.cargo`；`tools/guard-baseline.mjs` 的 playwright-core 預設改為專案的 `node_modules/playwright-core`（仍可用 `PLAYWRIGHT_CORE` 指定）。
- 主機：Proxmox 主機名稱、Tailscale 位址、SSH 金鑰檔名與登入帳號、主機上的備份與工具路徑、區網網段 → 佔位字。
- 個人資料：團隊成員的信箱 → `admin2@example.com`；測試用信箱的個人代號 → `member@example.com`；文件裡提到的創作者名字 → 「一位創作者／該創作者」。
- 測試裡被掃描器誤判成金鑰的兩個假值（`tests/social-api.mjs` 的 KLIPY 假金鑰、`tests/stats-ui.mjs` 的作品代號）改成常數寫法，測試內容不變。
- `meta-tests/structure/edition-rules.mjs`：「開發伺服器設定指回母版」那一條改成在複本裡現做一份 `.claude/launch.json` 再弄壞（公開版沒有附這個檔）。
- `tests/edition-rules.mjs`：`Docs/FR/` 的檔名規則多允許 `FR-YYYYMMDD-…`（本檔）。
- 原本的 `README.md`（母版說明，繁中）移到 `Docs/母版說明-原README.md`；新增英文為主的 `README.md`、`LICENSE`（MIT，列原作者）、`.env.example`；更新 `.gitignore`。

## 2. 為什麼要改
準備以全新歷史公開為 `rabbitvillage/oo-club-clean`，必須移除業主網域、雲端資源編號、主機與網路細節、個人路徑、成員信箱、截圖與影片。

## 3. 修改前行為
設定檔指向業主的測試站網域與實際的 D1 資料庫；CRM 寫死業主的寄信網域；工具預設使用作者電腦上的外接碟與個人資料夾路徑。

## 4. 修改後行為
- 網站、後台、儲值頁、CRM、收款確認模組的程式邏輯都沒變；只有網域常數、資料庫編號、預設路徑換成佔位字或通用值。
- 照原樣部署會連到 `example.com`／`example.net` 與不存在的 D1 編號：要先填自己的設定（`instance.config.json`、`point/point.config.json`、`crm/wrangler.toml`、`crm/src/settings.rs` 的 `SENDER_DOMAIN`）。
- 文件中指向 `Docs/preview/` 截圖與 `Docs/教學影片/` 的連結會失效（檔案未公開）。

## 5. 影響檔案
約 95 個檔案：`instance.config.json`、`point/point.config.json`、`point/package.json`、`point/cloudflare.config.ts`、`point/backend/app.js`、`point/tools/deploy.sh`、`cloudflare.config.ts`、`backend/`（只改註解中的網域）、`crm/`（`wrangler.toml`、`API.md`、`migrations/0001_init.sql`（註解）、`src/*.rs` 的網域常數與測試、`site/i18n/*.js`、`tests/*.mjs`、`tools/*.sh`、`tools/*.mjs`）、`tests/`（`members-ui`、`spots-ui`、`mkv-subs-api`、`social-api`、`stats-ui`、`edition-rules`）、`tools/guard-baseline.mjs`、`meta-tests/`（`structure/edition-rules.mjs`、`risk/crm-rules.mjs`）、`mockups/point/index.html`、`paycheck/host/paybox-eye-droid2.service`（註解）、`Docs/` 大部分文件、`README.md`、`LICENSE`、`.env.example`、`.gitignore`、本檔。

## 6. 對交易、下單、風控、資料判斷的影響
- 沒有改任何付款、訂單、對帳、收款規則、入點的邏輯。
- 儲值頁的收款地址本來就是空的（`point/point.config.json` 的 `receive`），公開版維持空白；`point/backend/chains.js` 裡的 USDT／USDC 公開合約地址保留（是公開代幣合約，不是業主錢包）。
- CRM 的寄件網域檢查改成 `example.net`：部署前必須改成自己的網域，否則寄件地址檢查會擋掉真正的寄件地址。
