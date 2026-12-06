# 業主版-FR-012　PikPak 先接 APP 版帳號的 Club 資料夾

- 日期：2026-11-23
- 位置：`<專案根目錄>`（Git，分支 `main`）。測試站 `https://club.example.com`（服務 `oo-club`）。
- 狀態：**已上架 club.example.com（版本 `<ID>`，2026-11-23），上線檢查過（第 6 節）**；還沒提交。

## 1. 使用者的指示（2026-11-23）

> 業主版的P盤 先接到 同一個 APP 版上面的 Club 資料夾。

我的理解：業主版先不另外申請 PikPak 帳號，借用 APP 版（原本的影視站 `oo-video`）同一個 PikPak 帳號，只讀那個帳號最上層的 `Club` 資料夾。「先」表示之後可能換成業主自己的帳號，所以做成改設定就能換。

## 2. 修改前

- 業主版只用 R2：鑰匙圈裡沒有 `oo-club-pikpak-webdav`，上架時後台就不接 PikPak（業主版-FR-001、FR-004）。
- 就算有帳密，讀的資料夾也寫死成 `/Video`（只有開發伺服器能用 `PIKPAK_ROOT` 改）。

## 3. 修改後

- `instance.config.json` 多一項 `pikpak`：`borrow: "oo-video"`（借用 APP 版的帳密）、`root: "/Club"`（只讀這個資料夾）。
- 上架（`sh tools/deploy.sh`）從鑰匙圈 `oo-video-pikpak-webdav` 取帳密，和 APP 版同一份；正式站後台只讀 `/Club`。上架時會印「這次上架接 PikPak：帳密取自鑰匙圈 …，只讀 /Club 資料夾」，不印帳密。
- 開發伺服器（`node tools/dev.mjs`）同樣接 `/Club`；`tools/dav-*.mjs` 也跟著借用。
- R2 照舊：PikPak 的影片和 R2 的影片一起列在管理端（PikPak 那邊一樣是「從 PikPak 匯入」）。
- `sh tools/dav-login.sh` 在借用時拒絕執行：在這裡改會蓋掉 APP 版的帳密。要改用業主自己的帳號：把 `pikpak.borrow` 改成空白，再執行 `sh tools/dav-login.sh`（存成 `oo-club-pikpak-webdav`）。

## 4. 影響的檔案

- `instance.config.json`：新增 `pikpak`。
- `tools/instance.mjs`：`keychainName('pikpak-webdav')` 看 `pikpak.borrow`；新增 `pikpakRoot`；指令列多 `pikpak borrow`、`pikpak root`。
- `backend/worker.js`、`backend/worker-core.js`：把 `pikpak.root` 傳給後台（`env.PIKPAK_ROOT` 仍優先，其次設定，最後 `/Video`）。
- `tools/dev.mjs`：讀的資料夾改用 `pikpakRoot`；開頭說明。
- `tools/deploy.sh`：取 `pikpak root`；提醒文字（不再說「業主交付版本來就不接 PikPak」）。
- `tools/dav-login.sh`：借用時拒絕。
- `tests/club-ui.mjs`、`tests/club-mobile.mjs`、`tests/edition-dev.mjs`、`tests/home-top-nav.mjs`：明確設 `NO_PIKPAK=1`。這四支原本靠「鑰匙圈沒有業主版的 PikPak 帳密」才不連 PikPak，借用之後會連到真的網路硬碟，所以改成明確關掉。
- `Docs/版本設定.md`：表格多 `pikpak.borrow`、`pikpak.root`。

## 5. 驗證（2026-11-23）

- PikPak 帳號最上層確實有 `Club` 資料夾（唯讀列目錄，回 207）；目前是空的。
- 本機開發伺服器（暫時的資料庫與 R2）：啟動訊息「影片來源：PikPak 的 /Club 資料夾」；管理端狀態 `source = { ok: true, pikpak: true, root: "/Club", files: 0 }`。
- 檢查：`tests/edition-rules.mjs`（11）、`meta-tests/structure/edition-rules.mjs`（12）、`tests/edition-dev.mjs`（13）、`tests/home-top-nav.mjs`（6）、`tests/admin-api.mjs`（57）、`tests/spots-api.mjs`（71）、`tests/club-worker.mjs`（12）、`tests/r2-worker.mjs`（27）、`tests/stats-worker.mjs`（11）全部通過。
- `sh tools/deploy.sh --dry-run`：打包成功，綁定和上一版一樣（CHAT、DB、MEDIA、POINT、ASSETS）；預演不帶帳密，`backend/pikpak-auth.js` 仍是空白。
- 沒有跑：`tests/club-ui.mjs`、`tests/club-mobile.mjs`（只改了環境變數那一行）。

## 6. 上架（2026-11-23）

- 使用者看過預演後說「上架」，執行 `sh tools/deploy.sh`：印出「這次上架接 PikPak：帳密取自鑰匙圈 oo-video-pikpak-webdav，只讀 /Club 資料夾」，版本 `<ID>`。網站檔案沒有變（No updated asset files），只換後台程式。
- 上架後 `backend/pikpak-auth.js`、`backend/admin-auth.js` 已換回空白。
- 上線檢查：首頁 200；管理端登入 200，來源 `{ ok: true, pikpak: true, root: "/Club", files: 0, direct: true, r2: { files: 26 } }`；管理端 26 支影片都是 R2 的佔位影片（業主版-FR-010），PikPak 0 支。

## 7. 對交易、下單、風控、資料判斷的影響

- 沒有交易、下單、風控。
- 資料：業主版正式站上架後會讀 APP 版 PikPak 帳號裡的 `/Club`（只讀，不上傳、不移動、不刪除）。播放與縮圖會用掉**同一個帳號**的 PikPak 流量額度，和 APP 版共用。APP 版的 `/video` 不受影響（業主版只讀 `/Club`）。

## 8. 還沒做

- 提交（問使用者）。
- `/Club` 裡還沒有影片：放進去之後，到管理端「從 PikPak 匯入」。
- 原本的影視站與母版沒有動（母版的 `instance.mjs` 沒有 `pikpak.borrow`；要不要帶回母版由使用者決定）。
