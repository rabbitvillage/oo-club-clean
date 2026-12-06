# 招募 CRM　介面欄位說明（給畫面對照）

規劃書第 4.13 節要的那份：「介面欄位以 Rust 的型別為準，另寫一份欄位說明給畫面對照」。後端（`crm/src/`）與畫面（`crm/site/`）都照這份；改介面先改這份。

## 0. 通則

- 團隊網址 `desk.example.net`：畫面＋`/api/…`。對外網址 `optout.example.net`：只有退訂頁（第 12 節），沒有 `/api`。
- 本機開發：團隊 `http://localhost:8787`、對外 `http://optout.localhost:8787`。
- 登入狀態放在 HttpOnly 的 cookie（`crm_session`），畫面碰不到也不用碰。
- **所有不是 GET 的請求都要帶標頭 `X-CRM: 1`**（擋跨站請求）；有內容的用 `Content-Type: application/json`（匯入例外，見第 9 節）。
- 時間一律是「1970 年起的毫秒數」（整數，UTC）；畫面依瀏覽器時區顯示。
- 分頁：`?cursor=…&limit=…`，回 `{ "items": [...], "next_cursor": "…" | null }`。
- 錯誤：HTTP 4xx／5xx，內容 `{ "code": "…", "message": "繁中說明", …其他欄位 }`。**畫面用 `code` 查自己的字典顯示（繁／簡），查不到才顯示 `message`**。
  - `401 auth_required`：沒登入或逾時 → 回登入頁。
  - `403 forbidden`：角色不夠。`403 ip_blocked`：不在 IP 白名單。
  - `404 not_found`。`409 version_conflict`：別人剛改過，重新載入。
  - `422 guard_failed`：狀態轉換被守衛擋下，附 `guards`（第 5 節）。
  - `422 invalid`：欄位不對，附 `field`。
  - `429 rate_limited`：太頻繁，附 `retry_after`（秒）。
- 角色：`admin`（管理員）、`recruiter`（招募員）。每個網址的角色寫在 `crm/src/routes.rs`。

## 1. 代碼表（畫面字典要有）

| 種類 | 代碼 |
|---|---|
| 狀態 `stage` | `pending` 待審、`qualified` 合格、`contacted` 已聯絡、`replied` 已回覆、`negotiating` 洽談中、`agreed` 同意加入、`declined` 婉拒、`do_not_contact` 不再聯絡、`excluded` 已排除 |
| 進行中的欄（看板順序） | `pending` → `qualified` → `contacted` → `replied` → `negotiating` → `agreed`；已結束：`declined`、`do_not_contact`、`excluded` |
| 婉拒原因 `decline_reason` | `not_interested` 沒興趣、`competitor_contract` 已和別家簽約、`privacy_concern` 擔心隱私、`terms` 條件談不攏、`no_response` 無回應、`other` 其他 |
| 排除原因 `exclude_reason` | `not_original` 非原創、`not_target` 不是要找的類型、`inactive` 帳號不活躍、`low_quality` 品質不符、`duplicate` 重複、`suspected_minor` 疑似未成年（只能走第 4 節的標記）、`other` 其他 |
| 疑似未成年原因 | `stated_age_under_18` 自己寫未滿 18、`school_level` 提到國高中、`birth_date_under_18` 生日推算未滿 18、`other_signal` 其他跡象 |
| 不再聯絡原因 `reason` | `refused` 對方拒絕、`complained` 對方抱怨、`hard_bounce` 退信、`suspected_minor` 疑似未成年、`deletion_request` 本人要求刪除、`manual` 手動加入、`optout_link` 點了退訂連結 |
| 回覆分類 `reply_class` | `interested` 有興趣、`question` 有疑問、`not_now` 現在不要、`refuse` 拒絕、`complaint` 抱怨／檢舉、`unknown` 未分類 |
| 聯絡管道 `type` | `email`、`telegram`、`line`、`whatsapp`、`discord`、`wechat`、`signal`、`other` |
| 管道狀態 `status` | `unverified` 未確認、`active` 可用、`bounced` 退信、`invalid` 無效、`opted_out` 已退訂、`suppressed` 不再聯絡 |
| 名單來源 `source` | `x_import` X 匯入、`other_import` 其他平台匯入、`manual` 手動新增、`referral` 轉介 |
| 平台 `platform` | `x`、`instagram`、`threads`、`bluesky`、`tiktok`、`youtube`、`twitch`、`facebook`、`pixiv`、`fanbox`、`fantia`、`patreon`、`other` |
| 分級 `tier` | `A`、`B`、`C` |
| 語言 `language` | `zh-Hant`、`zh-Hans`、`mixed`、`other`、`unknown`（模板與外聯只有 `zh-Hant`、`zh-Hans`） |
| 外聯狀態 | `draft` 草稿、`sending` 寄送中、`sent` 已寄出、`failed` 失敗、`bounced` 退信、`cancelled` 已取消 |
| 外聯方式 `send_method` | `cloudflare` 由 CRM 經 Cloudflare 寄出、`manual` 手動在通訊軟體送出 |
| 寄送結果 `delivery` | `queued` Cloudflare 已接收、`delivered` 已送達（收到對方回信）、`bounced` 退信 |
| 模板種類 `kind` | `first` 首訊、`follow_up` 跟進；`channel`：`email`（有主旨）、`messaging`（通訊軟體） |

## 2. 登入（不用先登入的）

| 方法與網址 | 送 | 回 |
|---|---|---|
| `POST /api/auth/login` | `{ email, password }` | `{ next: "totp" }`；兩步驟還沒開好的帳號回 `{ next: "enroll", enroll: Enroll }`（接著走 `/api/auth/enroll`）；錯：`401 bad_credentials`、`429 rate_limited`、`423 locked`（附 `retry_after`） |
| `POST /api/auth/totp` | `{ code }`（6 位數） | `{ ok: true }`；錯：`401 bad_totp` |
| `POST /api/auth/logout` | — | `{ ok: true }` |
| `GET /api/auth/setup/{token}` | — | `{ ok: true }`；錯 `404 invalid_token`。第一位管理員用的一次性連結：畫面網址 `#/setup/{token}` |
| `POST /api/auth/setup` | `{ token, email, display_name, password }` | `{ enroll: Enroll }` |
| `GET /api/auth/invite/{token}` | — | `{ email, display_name, role }`；畫面網址 `#/invite/{token}` |
| `POST /api/auth/invite` | `{ token, password, display_name? }` | `{ enroll: Enroll }` |
| `POST /api/auth/enroll` | `{ code }` | `{ ok: true }`（開好兩步驟、直接登入） |

- `Enroll` = `{ secret, otpauth_uri, qr_svg }`：`qr_svg` 是一段 SVG 文字，直接放進畫面；`secret` 給不能掃描的人手動輸入。
- 密碼至少 12 個字（`422 weak_password`）。
- 每個人都要兩步驟；沒開好兩步驟的帳號登不進來。

## 3. 自己

| 方法與網址 | 送 | 回 |
|---|---|---|
| `GET /api/me` | — | `Me`（沒登入：`401 auth_required`） |
| `PATCH /api/me` | `{ display_name?, locale? }`（`zh-Hant`／`zh-Hans`） | `Me` |
| `POST /api/me/password` | `{ current, next, code }` | `{ ok: true }`（其他裝置會被登出） |
| `GET /api/me/sessions` | — | `{ items: [{ id, created_at, last_seen_at, ip, user_agent, current }] }` |
| `POST /api/me/sessions/{id}/revoke` | — | `{ ok: true }` |

`Me` = `{ user: { id, email, display_name, role, locale }, app: { env, desk_host, optout_host, sender_ready, sending_paused, paused_reason, today_me, today_team, cap_me, cap_team } }`。`env` 是 `production` 或 `dev`。`sender_ready` 為 false 時，首頁要提示「先到設定填寄件者名稱與資訊」。

## 4. 創作者

`CreatorSummary`（名單、看板卡片）：

```json
{ "id": 12, "ref": "c-12", "display_name": "範例創作者",
  "primary": { "platform": "x", "handle": "example_creator", "profile_url": "https://x.com/example_creator" },
  "stage": "qualified", "tier": "A", "score": 82.5,
  "owner": { "id": 3, "display_name": "小明" },
  "language": "zh-Hant", "channel_types": ["email", "telegram"],
  "tags": [{ "id": 1, "name": "插畫", "color": "blue" }],
  "next_follow_up_at": 1764900000000, "last_contacted_at": null, "last_reply_at": null,
  "latest_reply_class": null, "possible_duplicate": false, "needs_review_match": false,
  "is_dnc": false, "suspected_minor": false, "source": "x_import", "campaign": "2026-12 台灣原創",
  "updated_at": 1764800000000, "version": 3 }
```

`CreatorDetail` = `CreatorSummary` 再加：

```json
{ "bio": "…", "profile_url": "…", "region_hint": "TW", "topics": ["插畫"], "link_pages": ["https://…"],
  "score_breakdown": { "engagement": 27 }, "reason_codes": ["has_monetization_link"],
  "evidence": [{ "url": "https://…", "note": "近期代表作" }],
  "review_status": "approved", "reviewed_by_name": "小明", "reviewed_at": 1764800000000,
  "decline_reason": null, "exclude_reason": null, "cooldown_until": null, "notes": "…",
  "agreed_at": null, "handoff_status": "none", "last_collected_at": 1764700000000, "created_at": 1764700000000,
  "accounts": [{ "id": 5, "platform": "x", "platform_name": null, "user_id": "123", "handle": "example_creator",
     "handle_history": [{ "handle": "old_name", "seen_at": 1764000000000 }], "profile_url": "…",
     "display_name": "…", "bio": "…", "followers_count": 12800, "following_count": 310, "posts_count": 2450, "is_primary": true }],
  "channels": [{ "id": 9, "type": "email", "label": null, "value": "biz@example.com", "source": "link_page",
     "source_url": "https://…", "for_business": true, "is_primary": true, "status": "unverified", "maybe_expired": false,
     "last_seen_at": 1764700000000 }],
  "timeline": [ TimelineItem, … ],
  "transitions": [ Transition, … ] }
```

`TimelineItem`（新的在前）有三種：

- `{ "kind": "outreach", "id", "at", "status", "channel_type", "subject", "body", "sent_by_name", "send_method", "delivery", "sequence_no", "language", "error" }`
- `{ "kind": "reply", "id", "at", "body", "reply_class", "class_confirmed", "source": "email"|"manual", "channel_type" }`
- `{ "kind": "transition", "id", "at", "from", "to", "actor_name", "reason_code", "note" }`（`actor_name` 是 null 表示系統）

`Transition`（第 9 節的狀態機；畫面拿來決定看板哪些欄可以放、按鈕要不要變暗）：

```json
{ "to": "declined", "allowed": true, "needs": ["decline_reason"],
  "reason_codes": ["not_interested", "competitor_contract", "privacy_concern", "terms", "no_response", "other"],
  "guards": [{ "name": "has_reason", "ok": true }], "blocked_code": null }
```

- 每個目標狀態都會列出來（九個減掉現在這個，共八個）。
- `needs`：送出前畫面要先問的欄位。可能有 `owner`（還沒有負責人時要選）、`decline_reason`、`exclude_reason`、`dnc_reason`、`note`（必填說明）、`minor_mislabel`（解除疑似未成年：勾「確認是誤標」）。
- `guards[].name`（守衛，都是「要成立的事」；`ok` 是 false 就是卡在這裡）：

| 名稱 | 意思 |
|---|---|
| `review_ok` | 初審沒有被退回 |
| `has_owner` | 已指定負責的招募員（可以在這次轉換一起指定） |
| `has_sent_outreach` | 至少一則外聯已寄出 |
| `usable_channel` | 有可用的聯絡管道（不是退信、無效、已退訂、不再聯絡） |
| `not_dnc` | 不在不再聯絡名單 |
| `not_cooldown` | 不在冷卻期 |
| `has_reply` | 至少一筆回覆 |
| `interest_confirmed` | 最新回覆是「有興趣」或「有疑問」，而且已由人確認分類 |
| `new_reply` | 婉拒之後對方有新回覆 |
| `has_reason` | 已填原因 |
| `has_note` | 已填說明 |
| `minor_mislabel_confirmed` | 已確認疑似未成年是誤標（只有管理員能做）：解開他鎖住的不再聯絡雜湊（第 10 節）；之前因為退訂、拒絕寫進去的照舊留在名單上 |

- `allowed` 是 false 時，`blocked_code` 是第一個沒過的守衛名稱，或下面其中一個：`edge_not_allowed`（狀態機沒有這條路）、`role_not_allowed`（你的角色不能做）、`use_minor_flow`（要用「標疑似未成年」）、`use_dnc_lift`（要到不再聯絡名單申請解除）。
- 守衛名稱與 `blocked_code` 畫面都要有字典（繁／簡）。

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/creators` | 兩種 | 查詢參數：`q`（帳號、名稱、簡介）、`stage`（逗號分隔）、`owner`（`me`、`none` 或編號）、`tier`、`tag`、`language`、`channel`（管道類型）、`has_channel=1`、`overdue=1`、`dup=1`、`batch`、`reply_class`、`source`、`sort`（`-score`、`score`、`-updated_at`、`updated_at`、`next_follow_up_at`）、`cursor`、`limit`（≤100） | `{ items: [CreatorSummary], next_cursor, total }` |
| `POST /api/creators` | 兩種 | 手動新增：`{ source: "manual"|"referral", source_note?, display_name?, language?, notes?, accounts: [{ platform, platform_name?, user_id?, handle, profile_url? }]（至少 1 個）, contacts: [{ type, label?, value }] }` | `{ creator: CreatorDetail }`；錯：`422 suppressed`（在不再聯絡名單）、`409 duplicate_account`（附 `creator_id`）、`422 invalid_contact` |
| `GET /api/creators/{id}` | 兩種 | — | `CreatorDetail` |
| `PATCH /api/creators/{id}` | 兩種 | `{ expected_version, owner_id?, notes?, next_follow_up_at?, review_status?（pending/approved/rejected）, display_name? }` | `CreatorDetail` |
| `GET /api/creators/{id}/transitions` | 兩種 | — | `{ items: [Transition] }` |
| `POST /api/creators/{id}/transition` | 兩種 | `{ to, expected_version, reason_code?, note?, owner_id?, minor_mislabel_confirmed? }`（`reason_code` 依目標：婉拒原因、排除原因、或不再聯絡原因 `refused`／`complained`／`manual`） | `CreatorDetail`；錯：`422 guard_failed`（附 `guards`、`blocked_code`）、`409 version_conflict` |
| `POST /api/creators/{id}/minor` | 兩種 | `{ reason_code, note }`：標疑似未成年（立刻已排除、寫不再聯絡、取消待發外聯、清掉蒐集來的資料、通知管理員；名單上他的雜湊全部鎖住，包括之前因為退訂、拒絕寫進去的，第 10 節） | `CreatorDetail` |
| `POST /api/creators/{id}/dnc` | 兩種 | `{ reason: "refused"|"complained"|"manual", note }` | `CreatorDetail` |
| `POST /api/creators/{id}/erase` | 管理員 | `{ note }`：依本人要求刪除（刪個資、外聯與回覆，只留不再聯絡的雜湊。也清掉：他寄來、沒配對或被忽略的信；匯入紀錄的原文與問題說明，含還沒提交的預覽（之後提交時這一筆記成略過）；稽核裡記在他、他的外聯、回覆、名單、解除申請底下的理由；解除申請的理由與證據，還在等確認的改成不准。刪除這件事本身的稽核留著 `note`） | `{ ok: true }` |
| `POST /api/creators/bulk` | 兩種 | `{ ids, action: "assign_owner"|"add_tag"|"remove_tag"|"dnc", owner_id?, tag_id?, reason?, note?, dry_run? }` | `{ affected, blocked: [{ id, code }] }` |
| `POST /api/creators/{id}/channels` | 兩種 | `{ type, label?, value, is_primary? }` | `CreatorDetail`；錯：`422 invalid_contact`、`422 suppressed` |
| `PATCH /api/channels/{id}` | 兩種 | `{ status?: "active"|"invalid", is_primary?: true }` | `CreatorDetail` |
| `DELETE /api/channels/{id}` | 兩種 | — | `CreatorDetail` |
| `POST /api/creators/{id}/tags` | 兩種 | `{ tag_id }` | `CreatorDetail` |
| `DELETE /api/creators/{id}/tags/{tag_id}` | 兩種 | — | `CreatorDetail` |

| `GET /api/team` | 兩種 | — | `{ items: [{ id, display_name, role }] }`（還在用的帳號；選負責人用） |

## 5. 看板

| 方法與網址 | 送 | 回 |
|---|---|---|
| `GET /api/board` | 篩選：`owner`、`tag`、`tier` | `{ columns: [{ stage, count, items: [CreatorSummary]（前 50 張）, next_cursor }] }`，九個狀態都有，順序同第 1 節 |
| `GET /api/board/{stage}` | 同上＋`cursor` | `{ items, next_cursor }` |

拖曳卡片：先 `GET /api/creators/{id}/transitions`，不能放的欄變暗；放下後需要原因的跳出表單，再 `POST …/transition`。

## 6. 標籤

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/tags` | 兩種 | — | `{ items: [{ id, name, color, kind, count }] }` |
| `POST /api/tags` | 兩種 | `{ name, color }`（`color`：`gray`、`blue`、`green`、`orange`、`red`、`purple`、`teal`、`pink`） | 標籤 |
| `PATCH /api/tags/{id}`、`DELETE /api/tags/{id}` | 管理員 | `{ name?, color? }` | 標籤／`{ ok }` |

## 7. 模板與外聯

`Template` = `{ id, name, language, kind, channel, subject, body, version, is_active, updated_at, check: { ok, missing: [...], unknown: [...] } }`

占位符（繁、簡兩種寫法都認得）：

| 繁 | 簡 | 意思 | 必填 |
|---|---|---|---|
| `{稱呼}` | `{称呼}` | 顯示名稱（沒有就用帳號） | |
| `{帳號}` | `{账号}` | 主要帳號（含 @） | |
| `{平台}` | `{平台}` | 主要帳號的平台 | |
| `{招募員}` | `{招募员}` | 寄的人的名字 | |
| `{具體觀察}` | `{具体观察}` | 招募員自己寫的觀察；沒改掉就不能送 | |
| `{署名}` | `{署名}` | 設定裡的寄件者名稱 | |
| `{寄件者資訊}` | `{发件人信息}` | 設定裡的寄件者資訊（是誰、怎麼聯絡） | 是 |
| `{退訂連結}` | `{退订链接}` | 這一則的退訂網址 | 是 |

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/templates` | 兩種 | — | `{ items: [Template], placeholders: [{ hant, hans, key, required }] }` |
| `POST /api/templates` | 管理員 | `{ name, language, kind, channel, subject?, body, is_active? }` | `Template`；錯：`422 template_invalid`（附 `missing`、`unknown`） |
| `PATCH /api/templates/{id}` | 管理員 | 同上（任一欄）；內容有改就版本 +1 | `Template` |

`Draft`（外聯草稿）=

```json
{ "id": 31, "creator_id": 12, "channel_id": 9, "channel_type": "email", "channel_value": "biz@example.com",
  "template_id": 2, "language": "zh-Hant", "sequence_no": 1, "subject": "…", "body": "…", "status": "draft",
  "optout_url": "https://optout.example.net/u/…", "open_url": "mailto:…" ,
  "check": { "ok": false, "items": [{ "name": "placeholders_filled", "ok": false, "code": "placeholder_left" }] } }
```

- `open_url`：通訊軟體用的「開 App」連結（Telegram `https://t.me/…`、LINE、WhatsApp `https://wa.me/…`、email `mailto:`）；開不了的是 null，畫面只給「複製」。
- 寄前檢查 `check.items[].name`：`sender_ready`（設定裡有寄件者名稱與資訊）、`not_paused`（沒有自動暫停）、`not_dnc`、`not_minor`、`stage_ok`（狀態可以外聯：合格、已聯絡、已回覆、洽談中、同意加入）、`not_cooldown`、`channel_ok`（管道不是退信、無效、已退訂）、`channel_not_suppressed`、`placeholders_filled`、`has_optout_link`、`has_sender_info`、`cap_me`、`cap_team`（每日上限，只算 CRM 寄的 email）。

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `POST /api/creators/{id}/outreach` | 兩種 | `{ channel_id, template_id?, language? }` | `Draft` |
| `GET /api/outreach/{id}` | 兩種 | — | `Draft` |
| `PATCH /api/outreach/{id}` | 兩種 | `{ subject?, body? }`（只有草稿能改） | `Draft` |
| `POST /api/outreach/{id}/send` | 兩種 | —（只限 email） | `{ ok: true, creator: CreatorDetail }`；錯：`422 send_blocked`（附 `items`：沒過的檢查）、`502 send_failed`（附 `detail`） |
| `POST /api/outreach/{id}/mark-sent` | 兩種 | —（通訊軟體送完按的） | `{ ok: true, creator: CreatorDetail }`；錯：`422 send_blocked` |
| `POST /api/outreach/{id}/cancel` | 兩種 | — | `{ ok: true }` |
| `POST /api/outreach/{id}/bounced` | 兩種 | `{ note? }`：人工標「退信」（在別處看到退信通知時）；管道會標成退信，也算進自動暫停 | `{ ok: true, creator: CreatorDetail }` |
| `GET /api/workbench` | 兩種 | `mode=new`（合格、還沒聯絡）或 `follow_up`（跟進到期）；`owner=me`（預設）或 `all` | `{ items: [CreatorSummary + { channels: [...] }] }`（最多 50） |

## 8. 回覆與收件匣

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `POST /api/creators/{id}/replies` | 兩種 | `{ body, reply_class, channel_id?, received_at? }`（人工登錄） | `CreatorDetail` |
| `PATCH /api/replies/{id}` | 兩種 | `{ reply_class, confirm: true }` | `CreatorDetail` |
| `GET /api/inbox` | 管理員 | `status=unmatched`（預設）或 `all` | `{ items: [{ id, received_at, from_addr, subject, body_text, attachment_names, kind, status, matched_creator_id }] }`；`kind`：`reply`、`bounce`、`auto_reply`、`other` |
| `POST /api/inbox/{id}/assign` | 管理員 | `{ creator_id }` | `{ ok: true }` |
| `POST /api/inbox/{id}/dismiss` | 管理員 | — | `{ ok: true }` |

## 9. 匯入（照《匯入格式標準》）

- `POST /api/imports`：**內容就是檔案本身**（`Content-Type: application/json`），檔名放標頭 `X-File-Name`。回預覽報告 `ImportReport`（`mode: "dry_run"`），不改名單。
- `POST /api/imports/{id}/commit`：一次處理一段，回 `{ done, processed, report: ImportReport }`；**`done` 是 false 就再叫一次**，直到 true。
- `POST /api/imports/{id}/revert`：收回這一批新建、還在待審、沒人動過的人。回 `ImportReport`。
- `GET /api/imports` → `{ items: [ImportReport（不含 issues）] }`；`GET /api/imports/{id}` → `ImportReport`。

`ImportReport` =

```json
{ "id": 7, "batch_id": "x-collector-20261203-001", "mode": "dry_run", "status": "previewed",
  "filename": "x-collector-20261203-001.json", "collector": "x-collector", "collector_version": "0.5.0",
  "campaign": "2026-12 台灣原創", "record_count": 3, "generated_at": 1764728400000, "created_at": 1764729000000,
  "uploaded_by_name": "小明",
  "summary": { "total": 3, "create": 2, "update": 0, "unchanged": 0, "skipped": 0, "excluded": 1, "error": 0 },
  "batch_issues": [{ "code": "E003", "message": "…" }],
  "issues": [{ "row": 3, "record_key": "r-0003", "pointer": "/records/2", "level": "warning", "code": "W040", "message": "…", "params": {} }],
  "can_commit": true, "can_revert": false, "revertable_count": 0 }
```

`status`：`rejected`（整批不收：沒有存成批次，`id` 是 null；E009 時 `issues` 列出前 200 筆錯誤）、`previewed`、`committing`、`committed`、`reverted`。代碼的意思照標準第 9.2 節（畫面字典要有 E001～E030、W001～W070）。

## 10. 不再聯絡

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/suppressions` | 兩種 | `cursor` | `{ items: [{ key, creator_id, creator_ref, display_name, reasons, identifier_types, count, created_at, created_by_name, lift_request }], next_cursor }`；`lift_request` = `{ id, requested_by, requested_by_name, reason, evidence, created_at, status }` 或 null（`requested_by` 是提出人的編號：畫面用它藏「核准」鈕） |
| `POST /api/suppressions` | 兩種 | `{ type, value, platform?, user_id?, label?, reason: "manual"|"refused"|"complained", note }`：`type` 是聯絡管道類型（`email`…`other`，`other` 要 `label`），或 `account`（平台帳號：要 `platform`，`value` 是帳號名稱，`user_id` 選填）。名單上已經有這個人的話，也會把那個人轉「不再聯絡」 | `{ ok: true, creator_id }` |
| `POST /api/suppressions/lift` | 管理員 | `{ key, reason, evidence }`（`evidence`：本人書面要求的紀錄）。解除後，名單上的那個人回到「待審」（要重新初審才能再聯絡）。疑似未成年的人、被疑似未成年鎖住的雜湊不能從這裡解除（見下面） | `{ request_id, status: "pending"|"lifted" }`（設定關掉第二人確認時直接 `lifted`）；錯：`422 not_liftable`（沒有可以解除的項目）、`409 duplicate`（已經有一個在等確認） |
| `POST /api/suppressions/lift/{id}/approve` | 管理員（不能是提出的人） | — | `{ ok: true }`；錯：`422 not_liftable`（核准時再查一次：申請之後才被標疑似未成年）、`404 not_found`（已經處理過，或那個人已依本人要求刪除） |
| `POST /api/suppressions/lift/{id}/reject` | 管理員 | — | `{ ok: true }` |

疑似未成年的雜湊鎖（migration 0003）：名單上每一筆另外記「被誰的疑似未成年標記鎖住」（`minor_lock`，不回給畫面）。

- 標疑似未成年時，名單上這個人的雜湊都鎖住：包括之前因為退訂、拒絕寫進去的，以及別人名下、但和他的帳號或聯絡方式一樣的。
  鎖住的不能解除、也不能刪（資料庫觸發器擋，直接改資料庫也一樣）。`key` 是這個人（`c:`）時，他還標著疑似未成年就整個不能申請。
- 管理員確認誤標（第 4 節 `minor_mislabel_confirmed`）時，才解開這個人鎖住的；之前因為退訂、拒絕寫進去的照舊留在名單上，要解除再走一般流程。
- 匯入時蒐集程式標的疑似未成年（名單上沒有對應的人）永久鎖住；同一筆被兩個以上的人鎖住也是永久鎖住。

## 11. 首頁、設定、使用者、稽核

`GET /api/home`（兩種；查詢參數 `source`、`campaign`、`owner` 篩漏斗）→

```json
{ "todo": { "follow_up_due": 3, "overdue": 1, "new_replies": 2, "unmatched_mail": 0, "no_response_suggest": 1,
            "drafts": 4, "lift_requests": 0, "duplicates": 2, "review_match": 0 },
  "lists": { "follow_up": [CreatorSummary], "new_replies": [CreatorSummary], "no_response": [CreatorSummary] },
  "funnel": { "reached": { "pending": 40, "qualified": 25, "contacted": 18, "replied": 7, "negotiating": 4, "agreed": 1 },
              "ended": { "declined": 3, "do_not_contact": 1, "excluded": 5 },
              "current": { "pending": 15, "qualified": 7, "…": 0 } },
  "sending": { "paused": false, "paused_reason": null, "paused_at": null, "today_me": 4, "today_team": 9,
               "cap_me": 20, "cap_team": 60, "sender_ready": true } }
```

`todo` 另有 `notices`（系統通知筆數）與 `backup_age_days`（距離上次每週備份幾天；從沒備份過是 null）。`unmatched_mail`、`lift_requests`、`notices` 只有管理員看得到數字（招募員是 0）。`reached` 是「曾到達」：照狀態歷史算，到過就算。

系統通知（管理員）：

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/notices` | 管理員 | — | `{ items: [{ id, kind, creator_id, creator_ref, detail, created_at }] }`；`kind`：`minor_marked`（有人被標疑似未成年）、`sending_paused`（寄信自動暫停）、`optout`（有人點退訂）、`complaint`（回覆被標抱怨）、`import_minor`（匯入時排除疑似未成年） |
| `POST /api/notices/{id}/resolve` | 管理員 | — | `{ ok: true }` |

| 方法與網址 | 角色 | 送 | 回 |
|---|---|---|---|
| `GET /api/settings` | 管理員 | — | `{ values: {…}, defaults: {…} }` |
| `PATCH /api/settings` | 管理員 | 要改的鍵值 | 同上 |
| `POST /api/sending/pause` | 管理員 | `{ reason }` | `{ ok: true }` |
| `POST /api/sending/resume` | 管理員 | `{ note }` | `{ ok: true }` |
| `GET /api/users` | 管理員 | — | `{ items: [User] }` |
| `POST /api/users` | 管理員 | `{ email, display_name, role }` | `{ user: User, invite_url }` |
| `PATCH /api/users/{id}` | 管理員 | `{ role?, is_active?, display_name? }` | `User`；錯：`422 last_admin` |
| `POST /api/users/{id}/reset` | 管理員 | —（清掉密碼與兩步驟、登出所有裝置） | `{ invite_url }` |
| `POST /api/users/{id}/revoke-sessions` | 管理員 | — | `{ ok: true }` |
| `GET /api/audit` | 兩種（招募員只看到自己的） | `actor`、`action`、`cursor` | `{ items: [{ id, occurred_at, actor_name, action, entity_type, entity_id, detail, reason, ip }], next_cursor }` |

`User` = `{ id, email, display_name, role, is_active, totp_enabled, locale, last_login_at, created_at, pending_invite }`

設定的鍵（`values`）：

| 鍵 | 預設 | 意思 |
|---|---|---|
| `follow_up_days` | 5 | 寄出後幾天要跟進 |
| `max_follow_ups` | 2 | 最多跟進幾次 |
| `cooldown_days` | 90 | 婉拒後的冷卻天數 |
| `no_response_days` | 14 | 跟進完幾天沒回，建議婉拒（無回應） |
| `retention_raw_days` | 90 | 匯入原始資料保存天數 |
| `import_max_records` | 10000 | 一個檔最多幾筆 |
| `import_max_mb` | 25 | 一個檔最大幾 MB |
| `import_error_ratio` | 0.2 | 錯誤比例超過就整批不收 |
| `dnc_lift_second_admin` | true | 解除不再聯絡要另一位管理員確認 |
| `send_cap_per_user` | 20 | 每位每天最多寄幾封 |
| `send_cap_team` | 60 | 全隊每天最多寄幾封 |
| `pause_bounce_count` | 2 | 最近 N 封裡退信達到幾封就自動暫停 |
| `pause_window` | 100 | 上面的 N |
| `pause_on_complaint` | true | 回覆被標「抱怨／檢舉」就自動暫停 |
| `sender_address` | `hello@example.net` | 寄件地址（要在 example.net 底下） |
| `sender_name` | 空 | 寄件者名稱（沒填不能寄） |
| `sender_info` | 空 | 寄件者資訊：是誰、怎麼聯絡（沒填不能寄） |
| `ip_allowlist` | 空 | IP 白名單（逗號分隔；空的＝不限制） |
| `tz_offset_minutes` | 480 | 「每天」以哪個時區切（480＝UTC+8） |
| `idle_timeout_minutes` | 30 | 閒置多久要重新登入 |
| `session_max_hours` | 12 | 一次登入最長幾小時 |

## 12. 對外：退訂頁（`optout.example.net`）

- `GET /u/{token}`：一頁確認（語言跟著那一則外聯；頁面上可切繁簡）。
- `POST /u/{token}`：確認退訂，立刻生效。信頭的一鍵退訂（`List-Unsubscribe-Post: List-Unsubscribe=One-Click`）也打這裡。
- 其他網址一律 404。

## 13. 健康檢查

`GET /healthz` → `ok`（兩個網址都有，不含任何資料）。
