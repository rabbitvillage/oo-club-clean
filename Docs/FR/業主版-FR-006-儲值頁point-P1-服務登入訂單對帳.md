# 業主版-FR-006　儲值頁 point.example.com（P1）：獨立的儲值服務、從 club 帶過去的登入、點數包與訂單、對帳與入點

日期：2026-11-21　狀態：**P1 做完、檢查全過；2026-11-22 已上架（club `cad78181`、point `a8cbfbde`），見第 10 節。上線後還沒有任何鏈可以付款（沒有收款地址、還沒接真的鏈）。**
規劃：`Docs/plan/業主交付版-儲值頁point規劃.md`（P0 樣板使用者看過說可以）。

## 1. 使用者的指示

- 「差不多該把儲值頁面做出來了。用於入點的，風格相同，但他的網域要放在 point.example.com，然後他要特別注意資訊安全問題。他要跟我們的 club.example.com 會員資訊點數功能連動。」
- 問卡選的：第一版付款用**穩定幣**；**獨立服務、加點只走 Cloudflare 內部的服務連線**；登入**從 club 一鍵帶過去**。
- 「四條鏈全部」（TRON、BNB Chain、Solana、Ethereum；TRON 只收 USDT）。
- 看過 P0 樣板：「可以，開始 P1」。

## 2. 這次做了什麼

### 2.1 club 這一邊（業主交付版本身）

| 檔案 | 做了什麼 |
|---|---|
| `backend/point-bridge.js`（新） | club 和儲值服務之間的橋：產生一次性憑證（`issue`）、換登入（`redeem`）、查餘額（`balance`）、入點（`credit`）。自己的資料表 `point_passes`，結構編號放在 `meta` 的 `point_schema`（不佔母版的組別） |
| `backend/point-entry.js`（新） | Cloudflare 的 WorkerEntrypoint『服務之間呼叫的專用入口』`PointBridge`：只有綁了它的服務呼叫得到，網路上沒有網址 |
| `backend/club-store.js` | 新增 `creditTopup`（儲值入點：kind `topup`、ref 訂單號、經手人 `point`、帳本 idem `topup:訂單號`）；原本的 `topUp` 與它共用新的 `addPoints`（寫法沒變，原有檢查全過） |
| `backend/club-api.js` | 新網址 `POST /api/fan/point-pass`：要登入、Origin 要是自己，回傳 `https://point.example.com/#t=憑證`；沒設定儲值服務時 404 |
| `backend/app.js`、`backend/worker-core.js`、`backend/worker.js` | 接上 `pointOrigin`（儲值服務的網址）；`worker.js` 匯出 `PointBridge` |
| `cloudflare.config.ts` | `exports` 多宣告 `PointBridge: exports.worker()` |
| `instance.config.json`、`Docs/版本設定.md` | 多一項 `point`（`point.example.com`） |
| `tools/dev.mjs` | `POINT_ORIGIN` 環境變數：本機的儲值頁網址 |
| `site/js/wallet.js`、`site/js/admin.js` | 點數紀錄、管理端帳本認得 `topup`（顯示「儲值」） |
| `tests/fixtures/club-kit.mjs` | `makeSite` 可以帶 `pointOrigin` |

### 2.2 儲值服務（新資料夾 `point/`，Cloudflare 上會叫 `oo-point`）

| 檔案 | 內容 |
|---|---|
| `point/point.config.json` | 服務名稱、網域、club 的服務名稱與網址、D1（id 還沒填）、**每條鏈的收款地址（全部空白，等業主給）** |
| `point/cloudflare.config.ts`、`point/wrangler.config.ts` | 上架設定：自己的 D1、到 club 的服務連線 `CLUB`（只指到 `PointBridge`）、每分鐘的排程、所有網址先經過後台（網站檔案也加安全標頭）。d1.id 沒填就不能打包 |
| `point/backend/chains.js` | 四條鏈、七個官方合約、小數位數、確認數（TRON 20、BNB Chain 15、Ethereum 12、Solana 要 finalized）、地址的樣子 |
| `point/backend/amount.js` | 金額用「萬分之一」的整數；比對用 BigInt；挑沒用過的小數尾數 |
| `point/backend/schema.js`、`store.js` | 資料表：`sessions`、`orders`、`transfers`、`settings`；開訂單、取消、point 自己的登入 |
| `point/backend/watch.js` | 對帳：讀轉入 → 認合約與收款人 → 配訂單 → 確認夠了 → 到 club 入點 |
| `point/backend/app.js` | 後台網址與安全標頭（`harden`），對外入口 `serve` |
| `point/backend/worker.js` | Cloudflare 的入口（fetch、scheduled） |
| `point/site/`（`index.html`、`css/point.css`、`js/point.js`、`css/glass.css` 從 club 複製） | 儲值頁，照 P0 樣板 |
| `point/tools/dev.mjs`、`point/tools/fake-chain.mjs` | 本機開發伺服器（直接開 club 的資料庫檔代替服務連線）、假鏈（不連任何區塊鏈） |
| `point/tests/point-api.mjs`、`point/tests/point-ui.mjs`、`meta-tests/risk/point-rules.mjs` | 檢查（見第 8 節） |

### 2.3 資訊安全的做法

- **登入帶過去**：club 產生 32 位元組的隨機憑證，資料庫只存 SHA-256；60 秒到期、只能用一次（核對與作廢是同一句 UPDATE）；放在網址 `#` 後面，頁面一拿到就從網址列清掉，再用 POST 換成 point 自己的登入。
- **point 的登入小餅乾**：`__Host-pt`、`Secure`、`HttpOnly`、`SameSite=Strict`、12 小時、沒有 Domain；資料庫只存雜湊。club 的登入小餅乾沒有改、沒有擴大到整個 example.com。
- **會改東西的請求**：一定要 JSON、Origin 一定要是自己（club 的「去儲值」也一樣）。
- **價格只在後台算**：瀏覽器只送點數包代號、幣別、鏈、這一筆的編號。
- **入點的條件**（全部符合才入）：官方合約、收款人是業主地址、金額剛好等於訂單（沒有更細的零頭）、轉帳時間在訂單建立之後、確認數夠、這筆轉帳沒配過別的訂單。逾時才付、取消之後才付、金額不對、同一張付兩次：不自動入點，記下來給業主。
- **同一筆不會入兩次**：轉帳的主鍵、訂單的 `transfer` 唯一、訂單狀態用條件式 UPDATE 換、club 帳本 `topup:訂單號` 只記一次。
- **小數尾數 7 天內不重複**（同一條鏈、同一種幣、同一個地址、同一個價格）：逾時才付的錢也認得出是哪一張。「沒人用過」與「寫進去」是同一句 INSERT … WHERE NOT EXISTS。
- **收款地址寫在設定檔、跟著部署走**，網頁上改不了；網站不保管任何私鑰、不送出任何鏈上交易。
- **頁面**：CSP 只准自己的檔案（沒有任何外部程式、字型、統計，也沒有寫在頁面裡的程式或樣式）、不准被嵌入、HSTS、不送來源網址、不猜檔案類型、關掉相機麥克風定位付款介面。
- **防濫用**：一個人同時最多 3 張沒付的訂單、一小時最多開 10 張。
- 不接 Cloudflare Access（使用者規定）。

## 3. 為什麼要改

業主要讓觀眾自己買點數，不再只靠業主手動入點；使用者要求放在獨立網域、特別注意資訊安全、和 club 的點數連動。

## 4. 修改前

- 點數只能由業主在管理端手動入點。
- club 沒有任何「去儲值」的入口，也沒有給別的服務呼叫的入口。

## 5. 修改後

- 在這台電腦：club 與儲值頁兩個開發伺服器接起來，會員從 club 帶著一次性憑證到儲值頁 → 選點數包、幣別、鏈 → 建立訂單 → 照金額付款（假鏈）→ 確認夠了自動入點，club 的「我的點數」看得到一筆「儲值」。
- 正式站：**沒有任何改變**（沒有部署）。

## 6. 影響的檔案

見第 2.1、2.2 節。資料庫：club 多一張 `point_passes`（自己的結構編號 `point_schema`，原有的表沒改）；`points_ledger` 多一種 kind `topup`（結構沒改）。

## 7. 有沒有影響交易、下單、風控或資料判斷

- **會**：這是真的錢換點數的入口。這次只在這台電腦用假鏈做完，正式站沒有變。
- 網站不碰私鑰、不送出任何鏈上交易，只讀鏈上資料。
- club 的點數帳本多了一種會加點的來源（`topup`），經手人一律是 `point`，同一張訂單只入一次。
- 規格第 16 節：儲值點數、收加密貨幣各地規定不同，正式開放前請業主問當地律師。

## 8. 檢查（2026-11-21，全部在這台電腦）

| 指令 | 結果 |
|---|---|
| `node point/tests/point-api.mjs` | 63 項全過 |
| `node point/tests/point-ui.mjs --shots` | 25 項全過（真的滑鼠點擊、CSP 沒擋到任何東西、頁面沒有程式錯誤） |
| `node meta-tests/risk/point-rules.mjs` | 15 項全過（14 條規則改壞都抓得到） |
| club 原有的檢查 | 見第 8.1 節 |

檢查抓到、已修正的：
- Solana 的轉入「已經看過、後來才最終確定」時，程式把數字 1 當成 true 去比，訂單會永遠停在「等確認」（`watch.js`）。
- 檢查的檢查發現：拿掉「只認轉進業主地址的」這條沒被抓到，因為假鏈先照地址篩過了。改成假鏈不篩、由對帳自己檢查（真的鏈上零件給的資料也不可信）。
- 逐格錄影看到：「建立訂單」擴張成付款卡片時，按鈕上的字被放大成一大片疊在卡片上；上方餘額從 0 換成 5,300 時舊數字被拉長。照 club 登入視窗的做法讓舊的很快淡掉；餘額改成新數字由下往上淡入。

截圖：`Docs/preview/業主版-儲值頁-選點數包-電腦.png`、`…-付款-等確認-電腦.png`、`…-已入點-電腦.png`、`…-付款-手機.png`。

### 8.1 club 原有的檢查

改完 club 這一邊之後重跑，全部通過：計算 45、後台 90、同時送出 7、業主版規則 11、業主版開發伺服器 13、檢查的檢查 10（7 條規則）、會員制度畫面 134、手機畫面 45、管理端畫面 55。

沒驗證的：club 與 point 用 Cloudflare 的工具打包（`backend/worker.js` 新加的 `instance.config.json` 匯入、`PointBridge` 匯出、point 的設定檔）。打包要等 P4 的預演（`sh tools/deploy.sh --dry-run`，與 point 的部署預演）一起看。

## 9. 還沒做、要知道的

- **QR code『二維條碼』**：P0 樣板有，P1 沒放。要在瀏覽器本地產生，需要一個 QR 的程式庫；從網路下載套件要先問使用者（交接文件的規矩）。
- **P2**：四條鏈真的讀轉入的零件（TronGrid、BNB Chain／以太坊的節點、Solana 的節點），用測試網實測；查鏈的金鑰怎麼帶上去（主站的規矩是 Cloudflare 上不設密鑰）要使用者定。排程在那之前只會把逾時的訂單標成逾時。
- **P3**：club 管理端「儲值訂單」（處理 manual 與配不上的轉入、補入點）、點數包設定、club「我的點數」的「儲值」按鈕。
- **P4**：建 D1 `oo-point`、部署 `oo-point` 與 `point.example.com`、club 重新部署（帶上 `PointBridge`）。一律先預演、使用者當次同意。上線前要向發行商官方頁面查證 7 個合約。
- 業主要給：每條鏈的收款地址；點數包的實際價格（現在用規格的例子）。
- `instance.config.json` 已經填了 `point`：club 下一次部署之後，`POST /api/fan/point-pass` 會開始給 point.example.com 的網址（P4 之前畫面上沒有按鈕會用到它）。
- `point/site/css/glass.css` 是從 club 複製的：club 那份改了要跟著複製一次。

## 10. 上架（2026-11-22，使用者：「OK，部署。」看過預演後：「先提交再部署」）

1. 預演（都給使用者看過）：`sh tools/deploy.sh --dry-run`（club，59 個檔案，打包結果有 `PointBridge`）、`cf d1 create --name oo-point --primary-location-hint apac --dry-run`、`sh point/tools/deploy.sh --dry-run`（5 個網頁檔案；開發用的假鏈、假地址沒有打包進去）。上架前確認過：沒有叫 `oo-point` 的服務、資料庫，`point.example.com` 沒有 DNS 記錄。
2. 提交 `495c3dd`（P1）。第一次提交時 1Password 簽名沒完成，使用者解鎖後重試成功。
3. 建 D1 `oo-point`（代號 `<ID>`，亞太區），填進 `point/point.config.json`，提交 `25750a9`。
4. `sh tools/deploy.sh`：club 版本 `<ID>`（只換了 `js/wallet.js`、`js/admin.js` 與後台程式）。帳密檔已換回空白。
5. `sh point/tools/deploy.sh`：point 版本 `<ID>`，網址 `point.example.com`、排程每分鐘。
6. 上架後檢查（只讀、不登入）：
   - club：片庫清單上架前後逐字相同；「去儲值」訪客回 401；`js/wallet.js` 是新的。
   - point：首頁 200、五個網頁檔案和這台電腦相同；安全標頭全在（CSP、不准嵌入、HSTS、不送來源、nosniff、Permissions-Policy、COOP／CORP）；`/api/state` 是三個點數包、**沒有任何鏈**、`dev: false`；亂填的憑證 401（**這一步經服務連線問了 club，表示 point → club 的連線是通的**，斷的話會是 500）；別的網站送來 403、不是 JSON 415、沒登入看訂單 401；資料庫的五張表已由排程建好。
7. 坑：部署完 20 秒就去連，這台電腦（系統 DNS 與 Surge）記住了「查不到 point.example.com」，之後一直連不上，看起來像憑證沒好。其實 Cloudflare 那邊早就好了：用 `curl --noproxy '*' --resolve point.example.com:443:<CLOUDFLARE_EDGE_IP>` 直接連就是 200。**新網域部署後，先用這種方式直接連確認，不要乾等。** 這台電腦要能直接打開，要清掉 DNS 快取（Surge 的 DNS 快取、系統的快取），或等快取過期。

還沒驗證：真的會員從 club 帶憑證過去登入（club 還沒有「儲值」按鈕，P3）；真的付款（P2，還沒有收款地址）。
