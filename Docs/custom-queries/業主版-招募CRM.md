# 招募 CRM 常用指令（業主版-FR-024）

> 招募 CRM 的程式在 `crm/`，正式網址 `desk.example.net`（團隊）與 `optout.example.net`（退訂頁），資料庫是 D1 的 `oo-crm`。
> 下面的指令都在專案根目錄 `<專案根目錄>` 執行（寫 `cd crm &&` 的那幾條例外）。
> 這份是新加的，沒有改 `README.md`（那份有別的工作階段沒提交的修改）。

## 在自己電腦上開 CRM（開發用）
```bash
cd crm && ../node_modules/.bin/wrangler dev --env dev --port 8787 --test-scheduled
```
- 用途：本機開團隊頁 `http://localhost:8787`、退訂頁 `http://optout.localhost:8787`。改了 `crm/src` 會自動重新打包（Rust 要等幾十秒）。
- 參數：不用。也可以用 Claude 的預覽「crm-dev」開。
- 解讀：出現 `Ready on http://localhost:8787` 就好了；寄信只是模擬，不會真的寄出。
- 注意：用的是本機的資料庫（`crm/.wrangler/state`），和正式資料無關；不能拿這裡的資料判斷正式站的狀況。

## 本機產生第一位管理員的連結
```bash
node crm/tools/setup-link.mjs --local
```
- 用途：本機的資料庫還沒有任何帳號時，產生「建立第一位管理員」的一次性連結。
- 參數：`--local` 本機；`--json` 只印 JSON（測試用）。
- 解讀：印出 `http://localhost:8787/#/setup/…`，24 小時內有效、只能用一次。
- 注意：`--remote` 會寫正式資料庫，只在第一次上架後用一次（見下面「正式：第一位管理員」）。

## 跑全部檢查（改了 crm 之後）
這個專案的 Rust 套件放在外接碟 `<CARGO_HOME>`（2026-12-03 起；`crm/tools/deploy.sh`、`meta-tests/risk/crm-rules.mjs`、本機開發伺服器都已經自己帶這個位置）。
自己在終端機跑 cargo 時要加 `CARGO_HOME=<CARGO_HOME>`，不然會去找內建磁碟的 `~/.cargo`（那裡已經沒有這個專案的套件壓縮檔，會說下載失敗）。
要手動打包時用 `cd crm && sh tools/build.sh --release`，不要直接叫 `worker-build`（直接叫會把 wasm-bindgen 下載到內建磁碟）。
```bash
cd crm && CARGO_HOME=<CARGO_HOME> cargo test --lib --offline
```
```bash
node crm/tests/sql-constraints.mjs
```
```bash
node crm/tests/consistency.mjs
```
```bash
node crm/tests/restore.mjs
```
```bash
node crm/tests/api.mjs
```
- 用途：依序是 Rust 規則（狀態機、權限、匯入解析）、資料庫規則、對照（API.md ↔ 程式 ↔ 資料表 ↔ 匯入標準 ↔ 畫面字典）、還原演練、整體（要先開本機 CRM）。
- 解讀：每一支最後一行寫「0 項失敗」或 `test result: ok` 才算過；沒過的那一項前面有 ✗。
- 注意：都只碰本機；`api.mjs` 會在本機資料庫留下測試資料（每次換新的編號，不影響下次）。
  這台電腦的 Xcode 授權還沒同意時，`cargo` 與 `git` 會失敗（訊息提到 `xcodebuild -license`）：在同一行前面加 `DEVELOPER_DIR=/Library/Developer/CommandLineTools ` 就能跑。

## 畫面檢查（改了 crm/site 之後）
```bash
node crm/tools/ui-check.mjs
```
- 用途：用無畫面瀏覽器把每一頁在電腦（1440×900）與手機（390×844）、繁體與简体各走一遍並截圖，也會打開表單、拖曳看板、上傳匯入檔。
  頁面上有程式錯誤、被瀏覽器的安全規則（CSP）擋下東西、畫面出現沒翻譯的字典鍵，就算失敗。
- 參數：不加是用假後端（`crm/tools/mock-api.mjs`，假資料，跑完就丟）；要看真的本機後端，加上 `CRM_URL`、`CRM_EMAIL`、`CRM_PASSWORD`、`CRM_TOTP_SECRET`
  （這時只看畫面、打開表單再關掉，不送出會改資料的動作）；`ONLY=desktop,phone` 這樣只跑其中幾段；`CRM_SHOTS=資料夾` 指定截圖放哪裡。
- 解讀：最後印「電腦／手機 × 繁體／简体 各幾張通過」和「沒有發現問題」才算過；沒過的會列出截圖名稱與在哪一步。
- 注意：帳密只放在環境變數，不要寫進檔案、不要貼到群組。看真的後端時，收件匣要有一封還沒配對的信，不然「配對」那一步會等不到。

## 冒煙測試（上架後確認兩個網址）
```bash
node crm/tests/smoke.mjs
```
- 用途：確認兩個網址都在、畫面拿得到、鑰匙有帶、該擋的有擋（沒登入讀不到資料、別的網站送來的登入被擋、退訂網址只開退訂頁，沒有團隊畫面與介面）。
- 參數：不加是正式（`desk.example.net`、`optout.example.net`）；加 `--local` 是本機（要先開本機 CRM）。
- 解讀：最後一行「0 項失敗」才算過。
- 注意：只讀、不登入、不寫任何資料。正式網址會直接問 1.1.1.1 拿位址再連（這台電腦可能還記著新網址「查不到」），不改電腦的設定。

## 確認上面那些檢查本身有用（改了檢查或規則之後跑）
```bash
node meta-tests/risk/crm-rules.mjs --find
```
```bash
node meta-tests/risk/crm-rules.mjs
```
- 用途：在複本裡故意改壞 44 處（角色、狀態機、代碼表、觸發器、疑似未成年的雜湊鎖、建表順序、畫面字典…），確認檢查都抓得到。
- 參數：`--find` 只確認要改壞的那幾行還在（幾秒）；`--quick` 跳過還原演練與 Rust（幾秒）；不加是全部（約 40 秒，第一次要編譯幾分鐘）。
- 解讀：「招募 CRM 規則的檢查：全部通過」才算數；出現「找不到要弄壞的地方」是原檔改過了，要更新 `meta-tests/risk/crm-rules.mjs` 的清單。
- 注意：專案裡的檔案完全不動、不連網路。

## 第一次上架前：Cloudflare 帳號上只做一次的設定
```bash
sh crm/tools/cf-setup.sh --dry-run
```
- 用途：預演三件事：建 D1 `oo-crm`、example.net 開寄信（Email Sending）、example.net 開收信（Email Routing）。只印出會送出的請求，什麼都不改。
- 參數：看過預演、同意之後才拿掉 `--dry-run` 真的做。做過的步驟會自動跳過。
- 解讀：每一步前面有「＞ cf …」是要跑的指令，後面是 Cloudflare 回的內容。
- 注意：會在 example.net 加 DNS 紀錄（收信的 MX／SPF、寄信的 cf-bounce 紀錄與 DMARC `p=reject`）。example.net 若之後要用別的服務寄信，要先改 DMARC 與 SPF。

## 上架預演與正式上架
```bash
sh crm/tools/deploy.sh --dry-run
```
```bash
sh crm/tools/deploy.sh --keys-init
```
```bash
sh crm/tools/deploy.sh
```
- 用途：預演（不帶鑰匙打包、列出這次上傳的東西與還沒套用的資料庫版本）；第一次產生兩把鑰匙；正式上架（套用資料庫版本 → 帶鑰匙打包上架 → 清掉本機打包結果裡的鑰匙 → 檢查兩個網址）。
- 參數：不用。
- 解讀：最後兩行「desk.example.net：正常」「optout.example.net：正常」就好了。新網址的憑證有時要幾分鐘，會寫「還連不上」，稍後再 `curl https://desk.example.net/healthz`。
- 注意：**只用這支上架**（不要直接 `wrangler deploy`：沒帶鑰匙的版本在正式環境會整個停止服務，顯示 `keys_missing`）。每次正式上架前先預演、你同意才上。

## 上架之後：example.net 的來信交給 CRM
```bash
sh crm/tools/cf-setup.sh --mail-route --dry-run
```
- 用途：預演「寄到任何 @example.net 的信都交給 oo-crm」（回信、其他來信都進 CRM 的收件匣）。同意之後拿掉 `--dry-run`。
- 解讀：做完之後，寄一封信到 `hello@example.net`，管理員的「收件匣」應該看得到。
- 注意：Worker 要先上架過才設得了。

## 正式：第一位管理員
```bash
node crm/tools/setup-link.mjs --remote
```
- 用途：正式資料庫第一次上架後，產生 `https://desk.example.net/#/setup/…` 的一次性連結（24 小時、一次）。
- 解讀：打開連結填 email、名稱、密碼，掃 QR 開兩步驟，就是第一位管理員；其他人由管理員在「成員」邀請。
- 注意：會寫正式資料庫。連結等於第一位管理員的身分，不要貼到群組。

## 每週備份（帶走一份）
```bash
node crm/tools/backup.mjs --to <備份資料夾>
```
- 用途：把正式的 `oo-crm` 匯出成 `oo-crm-日期-時間.sql`，先做還原演練確認能用，再記下備份時間（首頁「距離上次備份」）。
- 參數：`--to` 你要放的資料夾（不存在會建立）；`--local` 改備份本機開發的資料庫。
- 解讀：出現「還原演練通過」與各表筆數、最後「已記下備份時間」就好了。
- 注意：備份檔有名單與聯絡方式（個資），檔案權限只有你能讀，只放在你自己控制的地方。匯出時資料庫會停幾秒，挑沒人在用的時候。

## 檢查一份備份能不能用（每月演練一次）
```bash
node crm/tools/backup.mjs --check <備份檔.sql>
```
- 用途：把備份載進記憶體裡的資料庫，確認結構、關聯、狀態機與保護規則都在，列出各表筆數。不碰任何資料庫。
- 解讀：「還原演練通過」才算數；沒過會寫原因。

## 真的出事時：把備份還原到新的資料庫
```bash
cd crm && ../node_modules/.bin/wrangler d1 execute <新的資料庫名稱> --remote --file <備份檔.sql>
```
- 用途：原本的資料庫壞了、或帳號換了，在新的 D1 灌回備份。
- 參數：新的資料庫要先建好（`cf d1 create --name … --dry-run` 預演，同意後再建），而且是空的。
- 解讀：跑完沒有錯誤訊息；再用下面的唯讀查詢數一下筆數，和備份時印的一樣。
- 注意：灌回去之後，要把 `crm/wrangler.toml` 正式那一段的 `database_id` 換成新的，再用 `deploy.sh` 上架。**一定要用原本那兩把鑰匙**，
  不然不再聯絡名單比對不到人、所有人要重設兩步驟。D1 本身也有 30 天內的時光回溯，資料庫還在時先用那個（Cloudflare 主控台或 `wrangler d1 time-travel`）。

## 看兩把鑰匙（備份到 1Password 時用）
```bash
security find-generic-password -s oo-crm-hash-salt -w
```
```bash
security find-generic-password -s oo-crm-totp-key -w
```
- 用途：印出鑰匙，複製到你的密碼管理工具另存一份。
- 解讀：各是一串 64 個字的十六進位文字。
- 注意：會顯示在畫面上；看完清掉終端機。不要貼到聊天或文件裡。**鑰匙不能換**：換了等於不再聯絡名單失效。

## 唯讀查詢正式資料庫
```bash
cd crm && ../node_modules/.bin/wrangler d1 execute oo-crm --remote --command "SELECT stage, COUNT(*) AS n FROM creators WHERE deleted_at IS NULL GROUP BY stage"
```
- 用途：不開畫面直接看數字。常用的 `--command`：
  - 各狀態人數：`SELECT stage, COUNT(*) AS n FROM creators WHERE deleted_at IS NULL GROUP BY stage`
  - 今天（台灣時間）寄出幾封：`SELECT COUNT(*) AS n FROM outreach_messages WHERE status = 'sent' AND sent_at >= (CAST(strftime('%s','now','+8 hours','start of day','-8 hours') AS INTEGER) * 1000)`
  - 寄信有沒有暫停：`SELECT value FROM app_state WHERE key = 'sending'`
  - 上次備份：`SELECT value FROM app_state WHERE key = 'backup'`
  - 不再聯絡名單依原因：`SELECT reason, COUNT(*) AS n FROM suppressions GROUP BY reason`
  - 等第二位管理員確認的解除申請：`SELECT id, status, created_at FROM dnc_lift_requests WHERE status = 'pending'`
  - 被疑似未成年鎖住的雜湊（2026-12-04 起，依鎖與原因）：`SELECT CASE WHEN minor_lock = 0 THEN '永久鎖' ELSE '鎖在 c-' || minor_lock END AS lock, reason, COUNT(*) AS n FROM suppressions WHERE minor_lock IS NOT NULL GROUP BY 1, 2 ORDER BY 1`
  - 某位創作者能不能從名單頁解除（`<編號>` 換成數字，就是畫面上 c- 後面的數字）：`SELECT (SELECT suspected_minor FROM creators WHERE id = <編號>) AS minor, (SELECT COUNT(*) FROM suppressions WHERE creator_id = <編號> AND minor_lock IS NULL AND reason <> 'suspected_minor') AS liftable`
    （`minor` 是 1、或 `liftable` 是 0：名單頁按解除會回「名單上沒有可以解除的項目」；疑似未成年要由管理員在創作者頁確認誤標）
  - 最近 30 筆稽核：`SELECT id, occurred_at, actor_id, action, entity_type, entity_id FROM audit_logs ORDER BY id DESC LIMIT 30`
- 參數：時間都是 1970 年起的毫秒數（UTC）。
- 解讀：`results` 裡就是查到的列。
- 注意：**只用 SELECT**。不要在正式資料庫跑 UPDATE／DELETE：改狀態與刪稽核會被擋，但其他資料改了不會留稽核、也跳過了程式的檢查。
  **不能拿查詢結果直接去聯絡人**（例如自己寄信）：一定要經過 CRM 寄，才會檢查不再聯絡、冷卻、每日上限並附退訂連結。查到的個資不要貼到別處。

## 正式站哪裡慢：各網址花多久（只讀）
```bash
NOW=$(node -e 'console.log(Date.now())'); cf o11y telemetry query --query-id crm-latency --preview --view calculations --ignore-series --timeframe-from $((NOW - 12*3600*1000)) --timeframe-to $NOW --parameters-filters '[{"key":"$workers.scriptName","operation":"eq","type":"string","value":"oo-crm"},{"key":"$workers.eventType","operation":"eq","type":"string","value":"fetch"}]' --parameters-calculations '[{"operator":"count","alias":"n"},{"operator":"median","key":"$workers.wallTimeMs","keyType":"number","alias":"p50"},{"operator":"max","key":"$workers.wallTimeMs","keyType":"number","alias":"max"},{"operator":"avg","key":"$workers.cpuTimeMs","keyType":"number","alias":"cpu"}]' --parameters-group-bys '[{"type":"string","value":"$workers.event.path"}]' --parameters-limit 50
```
```bash
cf d1 insights queries --database-id <ID> --order-by duration --limit 20
```
```bash
NOW=$(node -e 'console.log(Date.now())'); cf o11y telemetry query --query-id crm-home-by-version --preview --view calculations --ignore-series --timeframe-from $((NOW - 6*3600*1000)) --timeframe-to $NOW --parameters-filters '[{"key":"$workers.scriptName","operation":"eq","type":"string","value":"oo-crm"},{"key":"$workers.eventType","operation":"eq","type":"string","value":"fetch"},{"key":"$workers.event.path","operation":"eq","type":"string","value":"/api/home"},{"key":"$workers.event.response.status","operation":"eq","type":"number","value":200}]' --parameters-calculations '[{"operator":"count","alias":"n"},{"operator":"median","key":"$workers.wallTimeMs","keyType":"number","alias":"p50"},{"operator":"max","key":"$workers.wallTimeMs","keyType":"number","alias":"max"}]' --parameters-group-bys '[{"type":"string","value":"$workers.scriptVersion.id"}]' --parameters-limit 10
```
- 用途：第一支看 Worker 的執行紀錄，每個網址被叫了幾次、伺服器從收到到回完花多久（中位數、最久）、真正在算的 CPU 時間；
  第二支看每一句 SQL 在資料庫裡面跑了多久（不含路上）。用來查「哪一頁慢、慢在哪裡」。
  第三支比「上架前後」：只看首頁資料 `/api/home` 的正常回應（200），按 Worker 版本分開算。冒煙測試沒登入、回得很快，只看 200 才不會混進來。
- 參數：`12*3600*1000` 是往回看 12 小時，可以改；`--parameters-limit` 是最多列幾個網址。第二支預設看最近 24 小時。
- 解讀：總時間很長、CPU 很短，又看到 SQL 在資料庫裡都不到 1 毫秒，就是時間花在 Worker 與資料庫之間來回的路上（來回幾次就要等幾次）。
  2026-12-03 量到首頁 `/api/home` 每次約 2.5 秒（約 10 次來回，每次約 240 毫秒），SQL 都不到 1 毫秒。
  2026-12-04 首頁修正上架後，第三支量到新版 `d50ce964` 中位數 0.215 秒（舊版 `782cdb18` 2.27 秒）。第三支的版本編號是一長串，前 8 碼就認得出來。
- 注意：都只讀（`--preview` 不會把查詢存起來）。紀錄裡有使用者的 IP 與所在地，不要貼到別處。網址清單裡會看到 `/.env`、`/info.php` 這類掃描器亂試的網址，都回 404，不用理。
