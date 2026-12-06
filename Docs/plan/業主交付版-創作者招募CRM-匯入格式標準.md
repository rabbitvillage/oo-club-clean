# 創作者名單匯入格式標準 v1.0（業主交付版　招募 CRM）

| 項目 | 內容 |
|---|---|
| 格式 | `creator-leads`，版本 `1.0`（2026-12-03 第一版） |
| 給誰看 | 寫「蒐集程式」的人（或 AI）；做 CRM 匯入功能的人 |
| 一句話 | 蒐集程式每跑一次，就輸出一個照這份標準寫的 JSON 檔；CRM 的匯入頁先預覽、再提交 |
| 範圍 | 只管「名單」怎麼交進 CRM。身分與年齡驗證不在這裡（對接業主版時另外做，見計畫書第 6.2 節） |
| 來源 | 原規格《創作者招募 CRM 工程規格 v0.3》第 6 節；改了哪些見第 12 節 |
| 相關 | 計畫書 `業主交付版-創作者招募CRM-規劃.md`（資料第 8 節、狀態第 9 節）；CRM 開工時，第 10 節的 Schema 會另存成 `crm/schema/creator-leads-1.0.schema.json`（CRM 後端用 Rust），程式與這份文件要一致（有「檢查的檢查」盯著） |
| 檢查 | 第 10 節的 Schema 與第 11.1 節的範例，2026-12-03 用 Ajv 8（JSON Schema 2020-12，嚴格模式）驗過：範例通過；32 種刻意寫錯的版本全部被擋、7 種合法變化全部通過 |

## 0. 為什麼有這份文件（2026-12-03）

> 好 然後 你還要幫我設計一份標準文件 讓未來的搜集資訊用程式有標準的匯入格式

之後可能有好幾支蒐集程式（不同平台、不同的人寫）。大家照同一份格式交檔，CRM 只要寫一套匯入，錯誤也能用同一套代碼回報。

## 1. 一頁看完

1. **一個檔＝一批＝蒐集程式跑一次**。UTF-8、一個 JSON 物件；最多 10,000 筆、25 MB。
2. **一筆＝一個人**。用「平台＋帳號編號」認人；同一個人在好幾個平台的帳號，放在同一筆的 `accounts` 裡，**第一個是主要帳號**。
3. **只放對方自己公開的資料**。每個聯絡方式都要附「在哪一頁看到的」網址。
4. **疑似未成年：那一筆只准放帳號編號和原因代碼**，其他什麼都不准放。CRM 只留雜湊、永遠不聯絡。
5. **命中「不再聯絡」的人，CRM 整筆略過、什麼都不存**。
6. **匯入不會動團隊填的東西**（狀態、負責人、備註、團隊標籤、外聯紀錄）。
7. **交檔前，先用第 10 節的 JSON Schema 自己驗一次**；第 14 節有檢查清單。

## 2. 檔案規則

| 規則 | 內容 |
|---|---|
| 編碼 | UTF-8，不要 BOM |
| 格式 | 一個 JSON 物件（不是一行一筆的 JSON Lines） |
| 檔名 | `{batch_id}.json`，例如 `x-collector-20261203-001.json` |
| 大小 | 最多 10,000 筆、25 MB；超過就拆成好幾個檔，每個檔有自己的 `batch_id` |
| 時間 | ISO 8601 而且一定要帶時區；建議一律用 UTC，例如 `2026-12-03T02:20:00Z` |
| 欄位名稱 | 英文小寫＋底線，照這份標準拼；自己要加的東西放 `extra` |
| 沒有的資料 | 整個欄位不要寫；不要用 `null`、空字串或 0 充數 |
| 帳號編號 | 一律用字串（JavaScript 存不了 19 位數的整數，會失真） |

上限（10,000 筆、25 MB、第 9 節的 20%）是預設值，CRM 的設定頁可以調。

## 3. 最外層與 `batch`

```json
{
  "format": "creator-leads",
  "format_version": "1.0",
  "batch": { "…": "這一批的資訊" },
  "records": [ { "…": "一筆一個人" } ]
}
```

| 欄位 | 必填 | 說明 |
|---|---|---|
| `format` | 是 | 固定寫 `creator-leads` |
| `format_version` | 是 | 這份標準的版本，現在是 `1.0`（規則見第 13 節） |
| `batch` | 是 | 這一批的資訊（下表） |
| `records` | 是 | 名單，1～10,000 筆 |

`batch`：

| 欄位 | 必填 | 說明 |
|---|---|---|
| `batch_id` | 是 | 這一批的編號，**永遠不能重複用**。建議 `{蒐集程式名稱}-{日期}-{序號}`。3～100 字：英數字與 `.` `_` `-` |
| `collector` | 是 | 蒐集程式名稱，例如 `x-collector`。2～40 字：小寫英數字與 `-` |
| `collector_version` | 是 | 蒐集程式的版本，例如 `0.5.0`（出問題時才查得到是哪一版產的） |
| `generated_at` | 是 | 這個檔產生的時間 |
| `record_count` | 是 | `records` 有幾筆。CRM 用它抓「檔案被截斷」 |
| `campaign` | 否 | 這批屬於哪個招募活動，例如 `2026-12 台灣原創`；漏斗可以依它分開算。≤ 100 字 |
| `notes` | 否 | 給人看的說明，例如「這批是測試」。≤ 500 字 |

## 4. 一筆紀錄

### 4.1 兩種紀錄

| `kind` | 用在 | 可以放的欄位 |
|---|---|---|
| `candidate` | 一般候選人 | 第 4.2～4.5 節的欄位 |
| `suspected_minor` | 疑似未成年 | **只有** `record_key`、`kind`、`collected_at`、`accounts`（每個帳號只能有 `platform`、`platform_name`、`user_id`、`handle`）、`minor_reason_codes` |

### 4.2 共同欄位

| 欄位 | 必填 | 說明 |
|---|---|---|
| `record_key` | 是 | 這一筆在檔案裡的編號，**同一個檔裡不能重複**；錯誤報告用它指出是哪一筆。1～64 字：英數字與 `.` `_` `-`，例如 `r-0001` |
| `kind` | 是 | `candidate` 或 `suspected_minor` |
| `collected_at` | 是 | 這一筆是什麼時候蒐集的。CRM 靠它判斷資料新舊，**不能晚於上傳時間**（容許 1 小時誤差） |
| `accounts` | 是 | 平台帳號，1～10 個。**第一個是主要帳號**：在哪個帳號找到他，就放第一個 |

### 4.3 `accounts`（平台帳號）

| 欄位 | 必填 | 說明 |
|---|---|---|
| `platform` | 是 | 平台代碼（第 7.1 節） |
| `platform_name` | `platform` 是 `other` 時必填 | 平台名稱，≤ 50 字 |
| `user_id` | **X 必填**；其他平台拿得到就要給 | 平台給的、改名也不會變的編號，一律用字串。X 是 1～20 位數字。沒有它，對方一改名就對不上人 |
| `handle` | 是 | 帳號名稱，開頭有沒有 `@` 都可以（CRM 會拿掉）；不能有空白或 `/`。X 是 1～15 個英數字或底線 |
| `profile_url` | 候選人必填；疑似未成年**不准放** | 帳號頁面的網址，`http://` 或 `https://` 開頭，≤ 500 字 |
| `display_name` | 否 | 顯示名稱，≤ 100 字 |
| `bio` | 否 | 自我介紹，≤ 1,000 字 |
| `followers_count`、`following_count`、`posts_count` | 否 | 追蹤者、追蹤中、貼文數；0 以上的整數 |
| `account_created_at` | 否 | 帳號建立時間 |

同一個人在別的平台的帳號，**確定是同一人**才放進 `accounts`；只是個人連結彙整頁（像 lit.link、Linktree 那種）放 `link_pages`。

### 4.4 `candidate` 的其他欄位（都是選填）

| 欄位 | 說明 |
|---|---|
| `language` | 主要使用的語言：`zh-Hant`（繁中）、`zh-Hans`（簡中）、`mixed`（混用）、`other`、`unknown` |
| `region_hint` | 地區線索，建議用兩碼國家代碼（例如 `TW`）；只當參考。≤ 50 字 |
| `topics` | 內容主題，例如 `插畫`、`cosplay`；最多 10 個，每個 ≤ 30 字。CRM 當成「蒐集程式標籤」顯示，和團隊自己的標籤分開 |
| `link_pages` | 個人連結彙整頁的網址，最多 10 個 |
| `contacts` | 聯絡方式（第 4.5 節），最多 20 個 |
| `tier` | 蒐集程式給的分級：`A`、`B`、`C` |
| `score` | 蒐集程式給的分數，0～100。CRM 只拿來排序，**不會**自動把人轉「合格」 |
| `score_breakdown` | 分數明細，例如 `{"engagement": 27}`；值一定是數字，最多 20 項 |
| `reason_codes` | 判斷理由代碼，最多 20 個；小寫英數字與底線，≤ 50 字。第一次用新代碼前，先補進第 7.2 節的表 |
| `evidence` | 佐證（例如代表作貼文），最多 10 個；每個有 `url`（必填）與 `note`（≤ 300 字） |
| `extra` | 蒐集程式自己的其他資料。CRM 照存（跟原始資料一起 90 天後清掉）、不解讀。≤ 4 KB |

### 4.5 `contacts`（聯絡方式）

| 欄位 | 必填 | 說明 |
|---|---|---|
| `type` | 是 | `email`、`telegram`、`line`、`whatsapp`、`discord`、`wechat`、`signal`、`other` |
| `label` | `type` 是 `other` 時必填 | 是什麼管道，例如 `KakaoTalk`；≤ 50 字 |
| `value` | 是 | **照原樣抄下來**的值（帳號或網址都可以），≤ 300 字；CRM 會自己正規化（第 8 節） |
| `source_url` | 是 | 看到它的那一頁的網址，給人工查證，也證明是對方自己公開的 |
| `source` | 否 | 在哪裡看到：`bio`（自我介紹）、`link_page`（連結彙整頁）、`pinned_post`（置頂貼文）、`post`（一般貼文）、`other` |
| `for_business` | 否 | 對方有寫明這是合作或商務聯絡用（例如「合作請洽」），就填 `true` |

### 4.6 `suspected_minor`（疑似未成年）

| 欄位 | 必填 | 說明 |
|---|---|---|
| `minor_reason_codes` | 是 | 1～4 個原因代碼（下表），不能重複 |

| 代碼 | 意思 |
|---|---|
| `stated_age_under_18` | 自己寫的年齡未滿 18（例如簡介寫「16 歲」） |
| `school_level` | 提到自己是國中、高中（或同等學校）的學生 |
| `birth_date_under_18` | 寫出來的生日，推算起來未滿 18 |
| `other_signal` | 其他讓人懷疑未成年的跡象（CRM 會請管理員看） |

規則：

1. **有一點懷疑就標**：寧可錯標，不可漏標。
2. **除了上面那幾個欄位，什麼都不要放**：沒有簡介、帳號網址、聯絡方式、連結、分數、`extra`。
3. CRM 收到後：
   - 名單上**沒有**這個人：不建名單，只把每個帳號的雜湊（平台＋`user_id`；沒有 `user_id` 就用平台＋帳號名稱）寫進「不再聯絡」，理由是「疑似未成年」；原文不存。
   - 名單上**已經有**這個人：轉「已排除」、寫進不再聯絡、取消還沒寄的外聯、清掉蒐集來的資料（簡介、聯絡方式等），並通知管理員。
4. **就算這一筆有錯，CRM 也照疑似未成年處理**，只要認得出帳號；多帶的資料直接丟掉、不存，記 W041 請你修蒐集程式。認不出任何帳號才記錯誤。
5. 誤標了怎麼辦：管理員在「不再聯絡」名單把它解除（必填說明、留稽核紀錄）；之後的匯入才會再把這個人收進來。

## 5. 可以蒐集什麼、不准放什麼

可以：

- 對方自己公開在平台上的資料：帳號、顯示名稱、自我介紹、公開的數字、公開貼文的網址。
- 對方自己公開留下、用來聯絡的方式。

不准：

- 私訊內容；不公開或上鎖的帳號的任何資料。
- 猜出來的聯絡方式（例如用名字拼出 email）、外洩的資料、買來或別人轉來的名單。
- 證件、真實姓名（除非那就是他公開用的顯示名稱）、生日、住址、沒有公開拿來聯絡的電話。
- 照片、影片或任何檔案（只放網址）。
- 第三人的資料（粉絲、留言的人、朋友）。
- 疑似未成年者的任何資料（只能用第 4.6 節的格式）。
- 密碼、權杖等任何登入用的東西。

另外：蒐集時要遵守各平台的使用條款與流量限制，不繞過平台的存取限制。

## 6. CRM 怎麼處理

### 6.1 流程

1. 蒐集程式輸出檔案，先用第 10 節的 Schema 自己驗過。
2. 團隊成員登入 CRM，在「匯入」頁上傳。（之後如果要讓蒐集程式直接把檔送進來，會另外開收檔的網址，格式不變。）
3. CRM 檢查並產生預覽報告（第 9 節）。**這一步不改名單。**
4. 確認後按「提交」：用剛剛預覽的**同一個檔**寫入，避免預覽和實際不一樣。
5. 錯誤的筆數超過 20% 時，整批不收（E009），多半是蒐集程式出錯，先修好再交。報告會列出前 200 筆錯誤（第幾筆、哪個欄位、什麼代碼）。
6. 收回：這一批新建、而且還在「待審」沒人動過的，可以整批收回；已經更新的資料不還原（下一批會再更新）。
7. 原始資料：每一筆的原文存 90 天後自動清掉；命中不再聯絡、疑似未成年的那幾筆**不存原文**。

### 6.2 認人（去重）

| 情況 | CRM 怎麼做 | 代碼 |
|---|---|---|
| 同一個帳號在這個檔裡出現兩次（同平台＋同 `user_id`；沒有 `user_id` 時同平台＋同帳號名稱，不分大小寫） | 留蒐集時間較新的那一筆，其他筆不收 | E020 |
| 名單上已經有「同平台＋同 `user_id`」 | 當作同一個人，更新 | — |
| 沒有 `user_id`，但「同平台＋同帳號名稱」對上名單裡的人 | 當作同一個人，更新，標「待人工確認」 | W060 |
| 同一個 `user_id`，帳號名稱不一樣 | 當作改名：更新帳號名稱，舊名稱留在改名紀錄 | W010 |
| 這一筆的幾個帳號，在名單上分屬不同的人 | 不自動合併；只更新主要帳號（第一個）所屬的那個人，相關的人都標「疑似重複」 | W021 |
| 聯絡方式已經屬於名單上另一個人 | 不自動合併，兩邊都標「疑似重複」，由管理員合併 | W020 |
| 任何一個帳號或聯絡方式命中「不再聯絡」 | 整筆略過，什麼都不存 | W030 |
| 疑似未成年 | 見第 4.6 節 | W040 |
| 這一筆的資料比名單上的舊（`collected_at` 比較早） | 整筆略過 | W050 |
| 這個人在「婉拒」或「已排除」 | 只更新蒐集來的欄位，不改狀態 | — |

匯入新建的人，狀態一律是「待審」。**匯入永遠不會改任何人的狀態**，唯一的例外是疑似未成年（轉「已排除」）。

### 6.3 哪些欄位會被覆寫

| 歸誰 | 有哪些 | 匯入時 |
|---|---|---|
| 蒐集程式 | 帳號資料（顯示名稱、自我介紹、數字、網址、帳號名稱）、語言、地區、主題、連結彙整頁、分級、分數與明細、理由代碼、佐證、`extra` | 資料比較新就覆寫 |
| 聯絡方式 | `contacts` | **只新增、不刪除**；這次沒出現的舊聯絡方式保留，只更新「最後看到的時間」；要刪由人工刪 |
| 團隊 | 狀態、負責的招募員、初審結果、備註、團隊標籤、手動新增的聯絡方式、外聯與回覆、不再聯絡 | **匯入永遠不動** |

### 6.4 結果分類

| 結果 | 意思 |
|---|---|
| `create` 新增 | 名單上沒有這個人，新建一筆，狀態「待審」 |
| `update` 更新 | 已經有這個人，蒐集來的資料有變 |
| `unchanged` 不變 | 已經有這個人，資料一樣 |
| `skipped` 略過 | 命中不再聯絡（W030），或資料比較舊（W050） |
| `excluded` 排除 | 疑似未成年（W040） |
| `error` 錯誤 | 這一筆有錯，沒收（E010～E030） |

## 7. 代碼表

### 7.1 平台

| 代碼 | 平台 |
|---|---|
| `x` | X（推特） |
| `instagram` | Instagram |
| `threads` | Threads |
| `bluesky` | Bluesky |
| `tiktok` | TikTok |
| `youtube` | YouTube |
| `twitch` | Twitch |
| `facebook` | Facebook |
| `pixiv` | pixiv |
| `fanbox` | pixivFANBOX |
| `fantia` | Fantia |
| `patreon` | Patreon |
| `other` | 其他（要填 `platform_name`） |

要加新平台：先補進這張表、升小版本（第 13 節），蒐集程式再開始用。

### 7.2 理由代碼（`reason_codes`）登記表

代碼由蒐集程式定義。第一次用新代碼前，補一列在這裡就好（不用升版本），讓 CRM 的篩選和報表看得懂。

| 代碼 | 意思 | 誰加的 |
|---|---|---|
| `has_monetization_link` | 有販售、贊助或付費內容的連結 | 原規格範例 |
| `has_price_listing` | 簡介直接寫出價格（例：入门99、门槛199、🚪188） | x-collector 1.0.0 |
| `has_gate_phrase` | 簡介出現付費門檻話術（解鎖／訂閱／打賞／入會…） | x-collector 1.0.0 |
| `has_door_emoji` | 簡介用 🚪 當門檻提示（含 `\ud83d\udeaa` 轉義與 HTML 實體寫法） | x-collector 1.0.0 |
| `has_onlyfans_link` | 簡介含 OnlyFans 字樣或連結（含全形／零寬／同形字／leet 變體） | x-collector 1.0.0 |
| `has_private_channel` | 簡介引流到私域（tg／telegram／微信／QQ） | x-collector 1.0.0 |
| `has_backup_account` | 簡介提到小號／防走丢／備用號（封號壓力下持續運營的訊號） | x-collector 1.0.0 |
| `has_price_menu` | 簡介指向價目表或連結彙整頁 | x-collector 1.0.0 |
| `kink_audience` | 簡介含圈內用語（主奴／調教／反差／暖手寶…） | x-collector 1.0.0 |
| `adult_explicit` | 成人相關性高（採集程式的成人分 ≥70） | x-collector 1.0.0 |
| `high_reach` | 追蹤數 ≥10 萬 | x-collector 1.0.0 |
| `zh_audience` | 華語受眾 | x-collector 1.0.0 |
| `verified_account` | 平台已驗證帳號 | x-collector 1.0.0 |

> 2026-12-04：上表後 12 個代碼由 `x-collector` 1.0.0（`<x-collector 專案資料夾>`）第一次使用，依第 7.2 節規定先補進來，未升版本。

## 8. 聯絡方式正規化（CRM 做，蒐集程式照原樣抄就好）

| 類型 | CRM 怎麼正規化 | 算無效（E030） |
|---|---|---|
| `email` | 去掉空白與 `mailto:`、轉成小寫；不處理 Gmail 的點號那種別名 | 沒有 `@`、網域不對、含空白 |
| `telegram` | 從 `t.me/xxx` 或 `@xxx` 取出帳號名稱，轉成小寫 | 群組邀請連結（`t.me/joinchat/…`、`t.me/+…`）不算無效，改記成 `other` |
| `line` | 從 `line.me/ti/p/…` 或 `@id` 取出 ID | 取不出 ID |
| `whatsapp` | 從 `wa.me/號碼` 取出，轉成「+國碼號碼」 | 位數不合理 |
| `discord` | 使用者名稱，或邀請碼（標記「可能過期」） | 空的 |
| `wechat`、`signal`、`other` | 去掉空白、轉成小寫 | 空的 |

正規化之後的值會再算一個雜湊，用來查重複和比對「不再聯絡」。

## 9. 錯誤與警告

### 9.1 報告格式

預覽和提交都會產生報告；匯入頁用表格顯示，也可以下載 JSON。命中不再聯絡、疑似未成年的那幾筆，報告**只列 `record_key` 和代碼**，不重複任何資料。

```json
{
  "batch_id": "x-collector-20261204-001",
  "mode": "dry_run",
  "summary": { "total": 500, "create": 410, "update": 62, "unchanged": 15, "skipped": 4, "excluded": 2, "error": 7 },
  "issues": [
    { "row": 12, "record_key": "r-0012", "pointer": "/records/11/accounts/0", "level": "error", "code": "E010", "message": "X 帳號缺少 user_id" },
    { "row": 48, "record_key": "r-0048", "pointer": "/records/47/contacts/1/value", "level": "error", "code": "E030", "message": "email 格式無效：biz@@example.com" },
    { "row": 90, "record_key": "r-0090", "pointer": "/records/89/contacts/0", "level": "warning", "code": "W020", "message": "這個聯絡方式已經屬於名單上另一個人（#c-1042），兩邊都標了「疑似重複」" },
    { "row": 131, "record_key": "r-0131", "pointer": "/records/130", "level": "warning", "code": "W030", "message": "命中不再聯絡：整筆略過，沒有存任何資料" }
  ]
}
```

- `mode`：`dry_run`（預覽）或 `commit`（提交）。
- `row`：第幾筆（從 1 算）；`pointer`：出問題的位置（JSON Pointer）。
- `summary` 的各項加起來等於 `total`。

### 9.2 代碼

整批（整個檔案不收）：

| 代碼 | 意思 |
|---|---|
| E001 | 不是 UTF-8，或不是合法的 JSON |
| E002 | `format` 不是 `creator-leads`，或 `format_version` 的大版本不是 1 |
| E003 | `record_count` 和實際筆數不一樣（檔案可能被截斷） |
| E004 | 超過 10,000 筆或 25 MB |
| E005 | `batch_id` 已經用過，但內容不一樣 |
| E006 | 最外層或 `batch` 缺欄位、格式不對 |
| E009 | 錯誤的筆數超過 20% |

單筆（這一筆不收，其他照收）：

| 代碼 | 意思 |
|---|---|
| E010 | 缺少必填欄位 |
| E011 | 型別或格式不對：超出範圍、時間格式、時間晚於上傳時間、網址、超過長度、`extra` 超過 4 KB、出現不准放的欄位 |
| E012 | 平台代碼不在第 7.1 節的表上 |
| E013 | 帳號編號或帳號名稱不符合該平台的格式（例如 X 的 `user_id` 不是數字） |
| E020 | 同一個帳號在這個檔裡出現兩次（留蒐集時間較新的那一筆） |
| E021 | `record_key` 在這個檔裡重複 |
| E030 | 聯絡方式無法正規化或無效 |

警告（照收，提醒你看一下）：

| 代碼 | 意思 |
|---|---|
| W001 | 有不認得的欄位：已放進 `extra`（疑似未成年的那種直接丟掉） |
| W010 | 帳號改名了 |
| W020 | 聯絡方式已經屬於名單上另一個人：兩邊都標「疑似重複」 |
| W021 | 這一筆的幾個帳號，在名單上分屬不同的人：都標「疑似重複」 |
| W030 | 命中不再聯絡：整筆略過，什麼都沒存 |
| W040 | 疑似未成年：已排除，只留帳號的雜湊 |
| W041 | 疑似未成年的這一筆帶了不准帶的資料：已丟掉，請修蒐集程式 |
| W050 | 資料比名單上現有的舊：整筆略過 |
| W060 | 沒有 `user_id`，靠帳號名稱對上名單裡的人：已更新，標「待人工確認」 |
| W070 | 這一批已經匯入過（同一個 `batch_id`、同樣內容）：每一筆都會是「不變」 |

說明：

- W001 和 E011 的分別：檔案的小版本比 CRM 認得的新時，不認得的欄位是 W001（照收、放進 `extra`）；版本一樣卻多出欄位，多半是拼錯，第 10 節的 Schema 會先擋下來。
- 原規格的 E001、E010、E011、E020、E030、W001、W010～W050 意思不變，照用。

## 10. JSON Schema（交檔前自己驗）

照 JSON Schema 2020-12 寫。用 Ajv 驗的話用 `ajv/dist/2020` 加 `ajv-formats`，開嚴格模式也能編譯。

Schema 檢查不到、CRM 會另外檢查的：

- `record_count` 等不等於實際筆數（E003）、檔案大小（E004）、`batch_id` 有沒有用過（E005、W070）。
- `record_key` 在檔裡重複（E021）、同一個帳號出現兩次（E020）。
- 時間晚於上傳時間、`extra` 超過 4 KB（E011）。
- 聯絡方式能不能正規化（E030）。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:oo-crm:creator-leads:1.0",
  "title": "creator-leads 1.0（創作者名單匯入格式）",
  "type": "object",
  "required": ["format", "format_version", "batch", "records"],
  "additionalProperties": false,
  "properties": {
    "format": { "const": "creator-leads" },
    "format_version": { "type": "string", "pattern": "^1\\.[0-9]+$" },
    "batch": { "$ref": "#/$defs/batch" },
    "records": {
      "type": "array",
      "minItems": 1,
      "maxItems": 10000,
      "items": { "$ref": "#/$defs/record" }
    }
  },
  "$defs": {
    "datetime": {
      "type": "string",
      "format": "date-time",
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$"
    },
    "url": { "type": "string", "maxLength": 500, "pattern": "^https?://[^\\s]+$" },
    "record_key": { "type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" },
    "platform": {
      "enum": ["x", "instagram", "threads", "bluesky", "tiktok", "youtube", "twitch", "facebook", "pixiv", "fanbox", "fantia", "patreon", "other"]
    },
    "handle": { "type": "string", "pattern": "^@?[^@\\s/]{1,100}$" },
    "batch": {
      "type": "object",
      "required": ["batch_id", "collector", "collector_version", "generated_at", "record_count"],
      "additionalProperties": false,
      "properties": {
        "batch_id": { "type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$" },
        "collector": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{1,39}$" },
        "collector_version": { "type": "string", "minLength": 1, "maxLength": 50 },
        "generated_at": { "$ref": "#/$defs/datetime" },
        "record_count": { "type": "integer", "minimum": 1, "maximum": 10000 },
        "campaign": { "type": "string", "minLength": 1, "maxLength": 100 },
        "notes": { "type": "string", "maxLength": 500 }
      }
    },
    "platform_rules": {
      "type": "object",
      "allOf": [
        {
          "if": { "required": ["platform"], "properties": { "platform": { "const": "x" } } },
          "then": {
            "required": ["user_id"],
            "properties": {
              "user_id": { "type": "string", "pattern": "^[0-9]{1,20}$" },
              "handle": { "type": "string", "pattern": "^@?[A-Za-z0-9_]{1,15}$" }
            }
          }
        },
        {
          "if": { "required": ["platform"], "properties": { "platform": { "const": "other" } } },
          "then": {
            "required": ["platform_name"],
            "properties": { "platform_name": { "type": "string", "minLength": 1, "maxLength": 50 } }
          }
        }
      ]
    },
    "account": {
      "type": "object",
      "required": ["platform", "handle", "profile_url"],
      "additionalProperties": false,
      "properties": {
        "platform": { "$ref": "#/$defs/platform" },
        "platform_name": { "type": "string", "minLength": 1, "maxLength": 50 },
        "user_id": { "type": "string", "minLength": 1, "maxLength": 100 },
        "handle": { "$ref": "#/$defs/handle" },
        "profile_url": { "$ref": "#/$defs/url" },
        "display_name": { "type": "string", "minLength": 1, "maxLength": 100 },
        "bio": { "type": "string", "maxLength": 1000 },
        "followers_count": { "type": "integer", "minimum": 0 },
        "following_count": { "type": "integer", "minimum": 0 },
        "posts_count": { "type": "integer", "minimum": 0 },
        "account_created_at": { "$ref": "#/$defs/datetime" }
      },
      "allOf": [{ "$ref": "#/$defs/platform_rules" }]
    },
    "minor_account": {
      "type": "object",
      "required": ["platform", "handle"],
      "additionalProperties": false,
      "properties": {
        "platform": { "$ref": "#/$defs/platform" },
        "platform_name": { "type": "string", "minLength": 1, "maxLength": 50 },
        "user_id": { "type": "string", "minLength": 1, "maxLength": 100 },
        "handle": { "$ref": "#/$defs/handle" }
      },
      "allOf": [{ "$ref": "#/$defs/platform_rules" }]
    },
    "contact": {
      "type": "object",
      "required": ["type", "value", "source_url"],
      "additionalProperties": false,
      "properties": {
        "type": { "enum": ["email", "telegram", "line", "whatsapp", "discord", "wechat", "signal", "other"] },
        "label": { "type": "string", "minLength": 1, "maxLength": 50 },
        "value": { "type": "string", "minLength": 1, "maxLength": 300 },
        "source": { "enum": ["bio", "link_page", "pinned_post", "post", "other"] },
        "source_url": { "$ref": "#/$defs/url" },
        "for_business": { "type": "boolean" }
      },
      "if": { "required": ["type"], "properties": { "type": { "const": "other" } } },
      "then": {
        "required": ["label"],
        "properties": { "label": { "type": "string", "minLength": 1, "maxLength": 50 } }
      }
    },
    "evidence": {
      "type": "object",
      "required": ["url"],
      "additionalProperties": false,
      "properties": {
        "url": { "$ref": "#/$defs/url" },
        "note": { "type": "string", "maxLength": 300 }
      }
    },
    "candidate": {
      "type": "object",
      "required": ["record_key", "kind", "collected_at", "accounts"],
      "additionalProperties": false,
      "properties": {
        "record_key": { "$ref": "#/$defs/record_key" },
        "kind": { "const": "candidate" },
        "collected_at": { "$ref": "#/$defs/datetime" },
        "accounts": { "type": "array", "minItems": 1, "maxItems": 10, "items": { "$ref": "#/$defs/account" } },
        "language": { "enum": ["zh-Hant", "zh-Hans", "mixed", "other", "unknown"] },
        "region_hint": { "type": "string", "minLength": 1, "maxLength": 50 },
        "topics": { "type": "array", "maxItems": 10, "items": { "type": "string", "minLength": 1, "maxLength": 30 } },
        "link_pages": { "type": "array", "maxItems": 10, "items": { "$ref": "#/$defs/url" } },
        "contacts": { "type": "array", "maxItems": 20, "items": { "$ref": "#/$defs/contact" } },
        "tier": { "enum": ["A", "B", "C"] },
        "score": { "type": "number", "minimum": 0, "maximum": 100 },
        "score_breakdown": { "type": "object", "maxProperties": 20, "additionalProperties": { "type": "number" } },
        "reason_codes": { "type": "array", "maxItems": 20, "items": { "type": "string", "pattern": "^[a-z0-9_]{1,50}$" } },
        "evidence": { "type": "array", "maxItems": 10, "items": { "$ref": "#/$defs/evidence" } },
        "extra": { "type": "object" }
      }
    },
    "suspected_minor": {
      "type": "object",
      "required": ["record_key", "kind", "collected_at", "accounts", "minor_reason_codes"],
      "additionalProperties": false,
      "properties": {
        "record_key": { "$ref": "#/$defs/record_key" },
        "kind": { "const": "suspected_minor" },
        "collected_at": { "$ref": "#/$defs/datetime" },
        "accounts": { "type": "array", "minItems": 1, "maxItems": 10, "items": { "$ref": "#/$defs/minor_account" } },
        "minor_reason_codes": {
          "type": "array",
          "minItems": 1,
          "maxItems": 4,
          "uniqueItems": true,
          "items": { "enum": ["stated_age_under_18", "school_level", "birth_date_under_18", "other_signal"] }
        }
      }
    },
    "record": {
      "type": "object",
      "required": ["kind"],
      "properties": { "kind": { "enum": ["candidate", "suspected_minor"] } },
      "if": { "required": ["kind"], "properties": { "kind": { "const": "suspected_minor" } } },
      "then": { "$ref": "#/$defs/suspected_minor" },
      "else": { "$ref": "#/$defs/candidate" }
    }
  }
}
```

## 11. 範例

### 11.1 一個完整的檔（3 筆）

第 1 筆：有 X 和 Instagram 兩個帳號、兩個聯絡方式的候選人。第 2 筆：資料很少的候選人（沒有聯絡方式也可以）。第 3 筆：疑似未成年，只有帳號編號和原因代碼。以下全是虛構資料。

```json
{
  "format": "creator-leads",
  "format_version": "1.0",
  "batch": {
    "batch_id": "x-collector-20261203-001",
    "collector": "x-collector",
    "collector_version": "0.5.0",
    "generated_at": "2026-12-03T02:20:00Z",
    "record_count": 3,
    "campaign": "2026-12 台灣原創"
  },
  "records": [
    {
      "record_key": "r-0001",
      "kind": "candidate",
      "collected_at": "2026-12-03T02:10:00Z",
      "accounts": [
        {
          "platform": "x",
          "user_id": "1234567890123456789",
          "handle": "example_creator",
          "profile_url": "https://x.com/example_creator",
          "display_name": "範例創作者",
          "bio": "原創插畫 / 合作請見連結",
          "followers_count": 12800,
          "following_count": 310,
          "posts_count": 2450,
          "account_created_at": "2019-05-14T03:12:00Z"
        },
        {
          "platform": "instagram",
          "user_id": "2233445566",
          "handle": "example.creator",
          "profile_url": "https://www.instagram.com/example.creator/",
          "followers_count": 5400
        }
      ],
      "language": "zh-Hant",
      "region_hint": "TW",
      "topics": ["插畫", "原創角色"],
      "link_pages": ["https://links.example.com/example_creator"],
      "contacts": [
        {
          "type": "email",
          "value": "biz@example.com",
          "source": "link_page",
          "source_url": "https://links.example.com/example_creator",
          "for_business": true
        },
        {
          "type": "telegram",
          "value": "https://t.me/example_creator",
          "source": "bio",
          "source_url": "https://x.com/example_creator"
        }
      ],
      "tier": "A",
      "score": 82.5,
      "score_breakdown": { "engagement": 27, "originality": 21, "zh_audience": 17, "monetization_signal": 10, "scale": 7.5 },
      "reason_codes": ["has_monetization_link"],
      "evidence": [{ "url": "https://x.com/example_creator/status/1", "note": "近期代表作" }]
    },
    {
      "record_key": "r-0002",
      "kind": "candidate",
      "collected_at": "2026-12-03T02:12:30Z",
      "accounts": [
        {
          "platform": "x",
          "user_id": "2345678901234567890",
          "handle": "sample_artist2",
          "profile_url": "https://x.com/sample_artist2",
          "display_name": "範例二號"
        }
      ],
      "language": "mixed",
      "tier": "C",
      "score": 41
    },
    {
      "record_key": "r-0003",
      "kind": "suspected_minor",
      "collected_at": "2026-12-03T02:15:00Z",
      "accounts": [
        { "platform": "x", "user_id": "3456789012345678901", "handle": "sample_acct03" }
      ],
      "minor_reason_codes": ["stated_age_under_18"]
    }
  ]
}
```

CRM 預覽這個檔（名單原本是空的）的結果：新增 2、排除 1；第 3 筆記 W040。

## 12. 和原規格第 6 節的差別

### 12.1 改了什麼

| # | 原規格 v0.3 第 6 節 | 這份標準 | 為什麼 |
|---|---|---|---|
| 1 | 只收 X：`x_user_id`、`handle` 必填，放在每一筆的最外層 | 帳號放進 `accounts`，可以有好幾個平台；第一個是主要帳號 | 名單不只來自 X；同一個人常有好幾個平台的帳號 |
| 2 | `schema_version` | `format`＋`format_version` | 一眼看出是什麼檔、哪一版 |
| 3 | `source`（`name`、`run_id`、`collected_at`、`tool_version`） | `batch`（`batch_id`、`collector`、`collector_version`、`generated_at`、`record_count`）；`collected_at` 改到每一筆 | 一批常常跑好幾個小時，每筆自己的時間才準；`record_count` 用來抓被截斷的檔 |
| 4 | 每一筆沒有編號 | `record_key` | 錯誤報告能指出是哪一筆 |
| 5 | `suspected_minor: true`，其他資料照放 | `kind: "suspected_minor"`，只准放帳號編號和原因代碼 | 疑似未成年的人，資料一點都不該留 |
| 6 | 命中不再聯絡：照樣匯入，鎖成「不再聯絡」 | 整筆略過，什麼都不存 | 對方要求不再聯絡或刪資料之後，不該又被存回來 |
| 7 | 聯絡方式的 `source_url` 選填 | 必填 | 證明是對方自己公開的 |
| 8 | 最多 10,000 筆 | 一樣，另加 25 MB 上限 | CRM 一次處理的記憶體有限 |
| 9 | `bio` 最多 500 字 | 最多 1,000 字 | 其他平台的自我介紹比較長 |
| 10 | 不認得的欄位：放進 `extra` 並警告 | 一樣；但疑似未成年的那種直接丟掉 | 同第 5 項 |
| 11 | 錯誤碼 E001、E010、E011、E020、E030、W001、W010～W050 | 原碼照用；新增 E002～E009、E012、E013、E021、W021、W041、W060、W070 | 多平台與整個檔的檢查 |
| 12 | — | 新增選填：`topics`、`for_business`、`label`、`platform_name`、`campaign`、`notes` | 給招募員篩選；`for_business` 也是合規的佐證 |

`language`、`region_hint`、`tier`、`score`、`score_breakdown`、`reason_codes`、`contacts` 的 `type`／`value`／`source`、`link_pages`、`evidence`、`extra` 的名稱與意思都沒變。

### 12.2 舊格式怎麼轉

已經照原規格寫好的蒐集程式，加一段轉換就能用：

| 原規格 | 這份標準 |
|---|---|
| `schema_version: "1.0"` | `format: "creator-leads"`、`format_version: "1.0"` |
| `source.name` | `batch.collector` |
| `source.run_id` | `batch.batch_id`，前面加蒐集程式名稱，例如 `x-collector-2026-12-03-001` |
| `source.tool_version` | `batch.collector_version` |
| `source.collected_at` | 每一筆的 `collected_at`（整批同一個時間，就每筆都填一樣） |
| （沒有） | 補上 `batch.generated_at`、`batch.record_count`、每一筆的 `record_key` |
| `x_user_id`、`handle`、`display_name`、`bio`、`profile_url`、`followers_count`、`following_count`、`posts_count` | 放進 `accounts[0]`，`platform: "x"`，`x_user_id` 改叫 `user_id` |
| `x_account_created_at` | `accounts[0].account_created_at` |
| `suspected_minor: true` | `kind: "suspected_minor"`；只留 `accounts`（`platform`、`user_id`、`handle`）和 `minor_reason_codes`（不知道原因就填 `other_signal`） |
| `suspected_minor: false` 或沒寫 | `kind: "candidate"` |
| 聯絡方式沒有 `source_url` | 在自我介紹看到的，填帳號頁網址；在連結彙整頁看到的，填那一頁的網址 |
| 其他欄位 | 同名，放在每一筆的最外層 |

## 13. 版本規則

- `format_version` 是「大版本.小版本」。
- **小版本**（1.0 → 1.1）只會加選填欄位或加代碼；舊的蒐集程式不用改。CRM 收到比自己新的小版本時，不認得的欄位放進 `extra`（W001）。
- **大版本**（1 → 2）才會改必填欄位或改名稱。換大版本時，CRM 至少同時收新舊兩版 90 天。
- 每次改版都記在第 15 節，並同步更新第 10 節的 Schema。

## 14. 交檔前檢查清單

- [ ] 檔案是 UTF-8、一個 JSON 物件，檔名是 `{batch_id}.json`
- [ ] 有 `format`、`format_version`、`batch`；`record_count` 等於筆數
- [ ] `batch_id` 以前沒用過
- [ ] 每一筆都有 `record_key`（檔裡不重複）、`kind`、`collected_at`、`accounts`
- [ ] X 的帳號都有 `user_id`
- [ ] 每個聯絡方式都附了 `source_url`，而且是對方自己公開的
- [ ] 疑似未成年的那幾筆，只有帳號編號和原因代碼
- [ ] 沒有第 5 節不准放的資料
- [ ] 用第 10 節的 Schema 驗過
- [ ] 檔案只放在團隊的私人資料夾，不貼在聊天群組；匯入後 90 天內刪掉本機的檔

## 15. 改版紀錄

| 版本 | 日期 | 改了什麼 |
|---|---|---|
| 1.0 | 2026-12-03 | 第一版。以原規格 v0.3 第 6 節為底：改成多平台、疑似未成年只帶帳號編號、命中不再聯絡整筆不存、加上整個檔的檢查與錯誤碼（第 12 節） |
| 1.0 | 2026-12-03 | 只改文件、格式沒變：Schema 在 CRM 程式裡的存放路徑改成 `crm/schema/`（CRM 後端改用 Rust） |
