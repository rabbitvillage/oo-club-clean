# 業主版-FR-020　「版面」頁在 iPhone 上閃退（切回「頁面」、加了區塊之後再按）

- 日期：2026-12-01
- 位置：`<專案根目錄>`（Git，分支 `main`）。測試站 `https://club.example.com`（服務 `oo-club`）。
- 狀態：第一次修正已上架 club.example.com（版本 `<ID>`，2026-12-01）：Safari 好了，iPhone 上的 Comet 還是沒有反應。**第二次修正（第 9 節）已上架 club.example.com（版本 `<ID>`，2026-12-01），等使用者在 iPhone 的 Comet 上試；都還沒提交。**
- 開工前的備份：`.local/備份-業主版-FR-020-版面切換閃退-2026-12-01/`（`site/js/` 兩個檔案是第一次修正之前的樣子；`site/css/` 八個檔案是第二次修正之前的樣子）。

## 1. 使用者的回報（2026-11-30～12-01）

- 一位創作者的錄影與對話：在創作者後台「版面」按「＋」加一個「精選影片」，大約 2 秒後整頁變白，Safari 顯示「https://club.example.com/studio 重复出现问题」。對話原文：「我发现他一这样就会闪退」「点加号的话」。
- 使用者自己重現：「就是從區塊切頁面的時候」；手機是 iPhone 16 Pro（使用者：「頂級機型，不可能有記憶體跟空間不足的問題」，是邏輯問題）；「我用 Comet 也會遇到同樣的情況」。
- 我一開始猜是記憶體用量，使用者指出是邏輯問題；照使用者的方向查，確認是邏輯問題（第 2 節），記憶體的方向放掉、沒有改任何東西。

## 2. 原因

創作者後台有一段「過場進行中被點到，不能讓這一下落空」的程式（`site/js/studio.js` 的 `inTransition`；畫布裡是 `site/js/page-edit.js` 的 `inMorph`）。
**手指一按下去（pointerdown）就會呼叫 `document.getAnimations()`**，看頁面上有沒有過場的動畫。

WebKit（Safari 的核心；iPhone 上每一種瀏覽器都必須用它，所以 iPhone 上的 Comet、Chrome 也一樣）在頁面上有「剛被拿掉、還帶著動畫的元素」時，
`document.getAnimations()` 排列動畫的順序那一步會讀到不存在的記憶體，**整個網頁程序當掉**；Safari 自動重新載入，再按又當，就出現「重複出現問題」。

- 「版面」頁的設定欄換內容（區塊 ↔ 頁面、選另一塊、加了區塊）時，舊的內容被整個拿掉，裡面的色票圈、切換鈕底色那幾個動畫還留著，下一次手指按下去就當。
- 證據：
  - 用 Playwright 的 WebKit 模擬 iPhone 15，在本機選一個區塊、從「區塊」切到「頁面」：**第一次就當**。
  - macOS 替這個 WebKit 留下的 8 份當機報告，全部當在同一個地方：`Document::getAnimations` → `compareAnimationsByCompositeOrder` → `compareStyleablePositionsInDocumentTreeOrder`（EXC_BAD_ACCESS，讀到不存在的記憶體位置）。
  - 同樣的步驟，把過場關掉就不當；用程式（不是手指）按「頁面」也不當（不經過 pointerdown 那一段）。
  - Chromium（電腦上的 Chrome、Comet 的核心）不會當，所以電腦上看不出來。

## 3. 修改前

手指按下去時，用 `document.getAnimations()` 判斷「現在是不是在過場中」→ iPhone 上在上面那幾種時機會讓整頁當掉。

## 4. 修改後

改問 `<html>` 是不是在過場中：`document.documentElement.matches(':active-view-transition')`（瀏覽器內建的判斷，不用把頁面上的動畫一個一個列出來）。
原本記著的過場（`live`、`arriving`、`document.activeViewTransition`）照舊先看。不認得這個寫法的舊瀏覽器當成沒有過場（和以前沒有過場時一樣）。

- 「過場進行中按下去，一樣要有反應、不能落空」的行為不變（第 5 節的既有檢查都過）。
- 該創作者已經存好的草稿沒有壞：當掉的是網頁程序，草稿在當掉前就已經自動存好；上架之後重新打開「版面」就能接著編。

## 5. 驗證（2026-12-01，只在這台電腦，不碰正式站）

- WebKit 模擬 iPhone 15（暫時的開發伺服器與示範資料，創作者「阿哲的城市夜行」）：
  - 改之前：選一個區塊 → 切到「頁面」，第一次就當掉。
  - 改之後：「區塊 ↔ 頁面」來回 4 次都沒有當；照該創作者的錄影走一次（按「＋」加精選影片 → 點底色 → 切到頁面 → 切回區塊 → 點畫布上另一塊）也沒有當。
- 既有檢查：`node tests/page-ui.mjs`（261 項）、`node tests/page-mobile.mjs`（83 項）全部通過，包含過場中點擊不能落空的那幾項。
- 量測用的一次性程式放在這個工作階段的暫存資料夾，沒有放進專案。

## 6. 影響的檔案

- `site/js/studio.js`：`inTransition` 改用 `vtActive()`（`:active-view-transition`）。
- `site/js/page-edit.js`：`inMorph` 改用 `:active-view-transition`。
- `Docs/FR/業主版-FR-020-版面頁在iPhone上閃退.md`（這份）、`HANDOFF.md`。
- 沒改：`site/js/studio.js` 另一處 `el.getAnimations()`（只問一個還在頁面上的元素自己的動畫，不會碰到被拿掉的元素）。

## 7. 對交易、下單、風控、資料判斷的影響

沒有。只改「判斷現在是不是在過場中」的方式；付款、訂單、權限、版面資料的存法都沒有改。

## 8. 上架

- 2026-12-01 預演（目標 `oo-club`）→ 使用者說「上架」→ `sh tools/deploy.sh`，版本 `<ID>`（只換了 `js/studio.js`、`js/page-edit.js` 兩個檔案）。上架前確認過沒有檢查在跑、網站與後台檔案和預演時一樣；上架後帳密檔已清回空白。
- 上線檢查：首頁 200、`/studio.html` 與 `/canvas.html` 307（轉到不帶 .html 的網址）、片庫清單 200；正式站的 `/js/studio.js`、`/js/page-edit.js` 和本機改好的一模一樣，裡面不再呼叫 `document.getAnimations()`。
- 在真的 iPhone 上用正式站試，要使用者或該創作者來（我沒有創作者帳號的密碼）。

## 9. 第二次修正（2026-12-01，使用者：「Safari 修正了，但 comet 沒有反應」，Comet 在 iPhone 上）

### 9.1 原因：畫面過場留下清不掉的動畫，任何人一問就當

- iPhone 上的 Comet 也是 Safari 的核心，但它自己會在網頁裡跑程式（瀏覽器的助理）。我在 WebKit 裡模擬「瀏覽器自己的程式每 0.05 秒呼叫一次 `document.getAnimations()`」：
  創作者後台（不論哪一個分頁）一打開就當，首頁、創作者清單、創作者頁、單獨打開的畫布都沒事。所以第一次修正（我們自己不再呼叫）不夠：只要頁面上有「壞掉的動畫」，別人一問一樣當。
- 追到的根源：**過場時把舊快照設成 `display: none`**（`::view-transition-old(…) { display: none; }`）。WebKit 遇到這種寫法，過場結束後會留下清不掉的動畫：
  - 最小頁面實測：一般寫法結束後剩 0 個動畫；舊快照 `display: none` 的，結束後剩 2 個，之後再問就可能當在第 2 節那個地方。
  - 創作者後台一打開，畫布就跑一次過場（畫布的 `pg-in` 正是這種寫法），過場一結束，畫布裡一問就當（只在畫布裡問會當，只在外面問不會）。
- 網站上這種寫法共 12 處（首頁、播放頁、管理端、創作者清單、方案卡、畫布、版面頁）。

### 9.2 修改

- 12 處舊快照的 `display: none` 全部改成 `animation: none; opacity: 0;`（透明、不播動畫）：看起來一樣（舊快照本來就看不到），但不會留下動畫。
- 原本在某些情況要讓舊快照照常淡出的例外規則（`display: block` 加上動畫）：`display: block` 改成 `opacity: 1`，動畫照舊；
  `studio-page.css` 那一條原本沒寫動畫（用瀏覽器預設的淡出），改成 `opacity: 1; animation: revert;`（WebKit、Chromium 都實測：恢復預設的淡出 250 毫秒，結束後 0 個動畫）。
- `glass.css` 那一條加了註解，說明為什麼不能用 `display: none`。
- 第一次修正（我們自己不再呼叫 `document.getAnimations()`）保留。

影響的檔案：`site/css/glass.css`（2 處＋註解）、`home.css`（2）、`admin.css`（2）、`club.css`（2）、`page-edit.css`（4）、`page.css`（1）、`watch.css`（1）、`studio-page.css`（6）。

### 9.3 驗證（只在這台電腦，不碰正式站）

- WebKit 模擬 iPhone 15，模擬瀏覽器自己的程式一直問動畫：
  - 改之前：創作者後台一打開就當。
  - 改之後：首頁、創作者清單、創作者頁、創作者後台（首頁與版面）、畫布都沒事；版面頁「區塊 ↔ 頁面」來回 3 次，每次都真的換到那一頁；照該創作者的錄影走 3 輪也沒當。
- 既有檢查全部通過：`tests/page-ui.mjs`（261）、`tests/page-mobile.mjs`（83）、`tests/club-ui.mjs`（146）、`tests/admin-ui.mjs`（55）、`tests/home-top-nav.mjs`（6）、`tests/spots-ui.mjs`（55）。
- 對交易、下單、風控、資料判斷：沒有影響，只改過場的樣式。

### 9.4 上架

- 2026-12-01 預演（目標 `oo-club`）→ 使用者說「上架」→ `sh tools/deploy.sh`，版本 `<ID>`（只換了 8 個樣式檔）。上架前確認過沒有檢查在跑、網站與後台檔案和預演時一樣；上架後帳密檔已清回空白。
- 上線檢查：首頁、`/studio`、`/canvas`、`/creators` 都是 200，片庫清單 200，`/api/admin/state` 沒登入 401（正確）；正式站的 8 個樣式檔和本機改好的一模一樣，裡面不再有舊快照 `display: none`。
- 在真的 iPhone 上用 Comet 試，要使用者或該創作者來（我沒有創作者帳號的密碼）。

### 9.5 還沒做

- 母版（`<母版資料夾>`）與原本的影視站（`<原影視站資料夾>`）各有 4 處同樣的寫法（`glass.css`、`admin.css`、`watch.css`、`home.css`），這次沒有動，要不要改由使用者決定。

