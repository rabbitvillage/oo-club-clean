-- 招募 CRM 資料表（規劃書第 8 節、API.md）
-- 時間一律是 1970 年起的毫秒數（UTC）。布林值存 0／1。JSON 欄位存文字。
-- 第三層防線：CHECK 與觸發器（狀態只能走合法的路、疑似未成年一定在「已排除」、狀態歷史與稽核只增不改）。

-- ───── 帳號與登入 ─────

CREATE TABLE users (
  id              INTEGER PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name    TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('admin', 'recruiter')),
  password_hash   TEXT,
  totp_secret_enc TEXT,
  totp_enabled    INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
  totp_last_step  INTEGER NOT NULL DEFAULT 0,
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  locale          TEXT NOT NULL DEFAULT 'zh-Hant' CHECK (locale IN ('zh-Hant', 'zh-Hans')),
  failed_logins   INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER,
  last_login_at   INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  -- 開了兩步驟就一定有密鑰
  CHECK (totp_enabled = 0 OR totp_secret_enc IS NOT NULL)
);

-- 一次性連結：第一位管理員（setup）、邀請（invite）。只存雜湊
CREATE TABLE auth_tokens (
  id          INTEGER PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL CHECK (kind IN ('setup', 'invite')),
  user_id     INTEGER REFERENCES users(id),
  created_by  INTEGER REFERENCES users(id),
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  created_at  INTEGER NOT NULL,
  CHECK (kind = 'setup' OR user_id IS NOT NULL)
);

-- 登入狀態：totp（密碼對了、還沒過兩步驟）、enroll（正在設定兩步驟）、full（登入完成）
CREATE TABLE sessions (
  id            INTEGER PRIMARY KEY,
  token_hash    TEXT NOT NULL UNIQUE,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  stage         TEXT NOT NULL CHECK (stage IN ('totp', 'enroll', 'full')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  ip            TEXT,
  user_agent    TEXT,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER
);
CREATE INDEX sessions_user ON sessions(user_id, revoked_at);

-- 限流計數（登入）
CREATE TABLE rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
) WITHOUT ROWID;

-- ───── 設定與系統狀態 ─────

-- 管理員改過的設定（沒改過的用程式裡的預設值）。value 是 JSON
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  INTEGER NOT NULL
) WITHOUT ROWID;

-- 系統自己的狀態：寄信暫停、上次備份時間等。value 是 JSON
CREATE TABLE app_state (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
) WITHOUT ROWID;

-- 給管理員看的系統通知（不含聯絡方式）
CREATE TABLE notices (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('minor_marked', 'sending_paused', 'optout', 'complaint', 'import_minor')),
  creator_id   INTEGER,
  detail       TEXT,
  created_at   INTEGER NOT NULL,
  resolved_at  INTEGER,
  resolved_by  INTEGER REFERENCES users(id)
);
CREATE INDEX notices_open ON notices(resolved_at, created_at);

-- ───── 匯入（照《匯入格式標準》）─────

CREATE TABLE import_batches (
  id                 INTEGER PRIMARY KEY,
  batch_id           TEXT NOT NULL UNIQUE,
  content_hash       TEXT NOT NULL,
  format_version     TEXT NOT NULL,
  collector          TEXT NOT NULL,
  collector_version  TEXT NOT NULL,
  generated_at       INTEGER NOT NULL,
  record_count       INTEGER NOT NULL,
  campaign           TEXT,
  notes              TEXT,
  filename           TEXT,
  status             TEXT NOT NULL CHECK (status IN ('previewed', 'committing', 'committed', 'reverted')),
  report             TEXT NOT NULL,          -- 最近一次報告的 summary 與整批的問題（JSON）
  uploaded_by        INTEGER NOT NULL REFERENCES users(id),
  committed_by       INTEGER REFERENCES users(id),
  reverted_by        INTEGER REFERENCES users(id),
  created_at         INTEGER NOT NULL,
  committed_at       INTEGER,
  reverted_at        INTEGER
);

-- ───── 名單 ─────

-- 狀態機的合法路線（和 crm/src/rules.rs 的 EDGES 一樣，27 條）
CREATE TABLE stage_edges (
  from_stage  TEXT NOT NULL,
  to_stage    TEXT NOT NULL,
  PRIMARY KEY (from_stage, to_stage)
) WITHOUT ROWID;

INSERT INTO stage_edges (from_stage, to_stage) VALUES
  ('pending', 'qualified'),
  ('pending', 'excluded'),
  ('qualified', 'excluded'),
  ('qualified', 'contacted'),
  ('contacted', 'replied'),
  ('replied', 'negotiating'),
  ('negotiating', 'agreed'),
  ('contacted', 'declined'),
  ('replied', 'declined'),
  ('negotiating', 'declined'),
  ('agreed', 'declined'),
  ('declined', 'negotiating'),
  ('pending', 'do_not_contact'),
  ('qualified', 'do_not_contact'),
  ('contacted', 'do_not_contact'),
  ('replied', 'do_not_contact'),
  ('negotiating', 'do_not_contact'),
  ('agreed', 'do_not_contact'),
  ('declined', 'do_not_contact'),
  ('contacted', 'excluded'),
  ('replied', 'excluded'),
  ('negotiating', 'excluded'),
  ('agreed', 'excluded'),
  ('declined', 'excluded'),
  ('do_not_contact', 'excluded'),
  ('do_not_contact', 'pending'),
  ('excluded', 'pending');

CREATE TABLE creators (
  id                  INTEGER PRIMARY KEY,
  stage               TEXT NOT NULL CHECK (stage IN ('pending', 'qualified', 'contacted', 'replied', 'negotiating', 'agreed', 'declined', 'do_not_contact', 'excluded')),
  stage_changed_at    INTEGER NOT NULL,
  source              TEXT NOT NULL CHECK (source IN ('x_import', 'other_import', 'manual', 'referral')),
  source_note         TEXT,
  display_name        TEXT,
  language            TEXT CHECK (language IN ('zh-Hant', 'zh-Hans', 'mixed', 'other', 'unknown')),
  region_hint         TEXT,
  topics              TEXT,      -- 蒐集程式給的主題（JSON 陣列）
  link_pages          TEXT,      -- JSON 陣列
  tier                TEXT CHECK (tier IN ('A', 'B', 'C')),
  score               REAL CHECK (score >= 0 AND score <= 100),
  score_breakdown     TEXT,      -- JSON 物件
  reason_codes        TEXT,      -- JSON 陣列
  evidence            TEXT,      -- JSON 陣列
  extra               TEXT,      -- 蒐集程式自己的資料（JSON），跟原始資料一起 90 天清
  extra_until         INTEGER,
  collected_hash      TEXT,      -- 蒐集來的資料的指紋：一樣就是「不變」
  review_status       TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  reviewed_by         INTEGER REFERENCES users(id),
  reviewed_at         INTEGER,
  owner_id            INTEGER REFERENCES users(id),
  decline_reason      TEXT CHECK (decline_reason IN ('not_interested', 'competitor_contract', 'privacy_concern', 'terms', 'no_response', 'other')),
  exclude_reason      TEXT CHECK (exclude_reason IN ('not_original', 'not_target', 'inactive', 'low_quality', 'duplicate', 'suspected_minor', 'other')),
  last_contacted_at   INTEGER,
  last_reply_at       INTEGER,
  latest_reply_class  TEXT CHECK (latest_reply_class IN ('interested', 'question', 'not_now', 'refuse', 'complaint', 'unknown')),
  next_follow_up_at   INTEGER,
  follow_up_count     INTEGER NOT NULL DEFAULT 0,
  cooldown_until      INTEGER,
  is_dnc              INTEGER NOT NULL DEFAULT 0 CHECK (is_dnc IN (0, 1)),
  suspected_minor     INTEGER NOT NULL DEFAULT 0 CHECK (suspected_minor IN (0, 1)),
  possible_duplicate  INTEGER NOT NULL DEFAULT 0 CHECK (possible_duplicate IN (0, 1)),
  needs_review_match  INTEGER NOT NULL DEFAULT 0 CHECK (needs_review_match IN (0, 1)),
  notes               TEXT,
  campaign            TEXT,
  first_batch_ref     INTEGER REFERENCES import_batches(id),
  last_batch_ref      INTEGER REFERENCES import_batches(id),
  last_collected_at   INTEGER,
  touched             INTEGER NOT NULL DEFAULT 0 CHECK (touched IN (0, 1)),   -- 有人動過（匯入收回只收沒人動過的）
  -- 對接預留（規劃書第 6.2 節，現在都是空的）
  agreed_at           INTEGER,
  club_member_id      TEXT,
  club_creator_id     TEXT,
  handoff_status      TEXT NOT NULL DEFAULT 'none' CHECK (handoff_status IN ('none', 'sent', 'activated', 'suspended')),
  handoff_at          INTEGER,
  -- 刪除：收回的、依本人要求刪除的（只留空殼與狀態歷史）
  deleted_at          INTEGER,
  erased_at           INTEGER,
  -- 狀態轉換的附帶資料：程式在同一個 UPDATE 裡填，觸發器拿來寫狀態歷史
  tx_req              TEXT,
  tx_actor_id         INTEGER,
  tx_reason           TEXT,
  tx_note             TEXT,
  tx_guards           TEXT,
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  CHECK (suspected_minor = 0 OR stage = 'excluded'),
  CHECK (stage <> 'declined' OR decline_reason IS NOT NULL),
  CHECK (stage <> 'excluded' OR exclude_reason IS NOT NULL),
  CHECK (stage <> 'do_not_contact' OR is_dnc = 1),
  CHECK (stage <> 'agreed' OR agreed_at IS NOT NULL),
  CHECK (stage <> 'qualified' OR owner_id IS NOT NULL),
  CHECK (suspected_minor = 0 OR exclude_reason = 'suspected_minor')
);
CREATE INDEX creators_stage ON creators(stage, deleted_at, updated_at);
CREATE INDEX creators_owner ON creators(owner_id, stage);
CREATE INDEX creators_follow ON creators(next_follow_up_at) WHERE next_follow_up_at IS NOT NULL;
CREATE INDEX creators_tx ON creators(tx_req);
CREATE INDEX creators_batch ON creators(first_batch_ref);

-- 新建的人一定從「待審」開始，而且要經過程式（帶 tx_req）
CREATE TRIGGER creators_insert_guard BEFORE INSERT ON creators
WHEN NEW.stage <> 'pending' OR NEW.tx_req IS NULL
BEGIN
  SELECT RAISE(ABORT, 'crm:insert_must_be_pending');
END;

CREATE TRIGGER creators_insert_history AFTER INSERT ON creators
BEGIN
  INSERT INTO stage_transitions (creator_id, from_stage, to_stage, actor_id, reason_code, note, guards, occurred_at)
  VALUES (NEW.id, NULL, NEW.stage, NEW.tx_actor_id, NEW.tx_reason, NEW.tx_note, NEW.tx_guards, NEW.stage_changed_at);
END;

-- 狀態只能走 stage_edges 裡的路，而且每次都要帶新的 tx_req（直接改資料庫會被擋）
CREATE TRIGGER creators_stage_guard BEFORE UPDATE OF stage ON creators
WHEN NEW.stage IS NOT OLD.stage AND (
  NOT EXISTS (SELECT 1 FROM stage_edges WHERE from_stage = OLD.stage AND to_stage = NEW.stage)
  OR NEW.tx_req IS NULL
  OR NEW.tx_req IS OLD.tx_req
)
BEGIN
  SELECT RAISE(ABORT, 'crm:edge_not_allowed');
END;

CREATE TRIGGER creators_stage_history AFTER UPDATE OF stage ON creators
WHEN NEW.stage IS NOT OLD.stage
BEGIN
  INSERT INTO stage_transitions (creator_id, from_stage, to_stage, actor_id, reason_code, note, guards, occurred_at)
  VALUES (NEW.id, OLD.stage, NEW.stage, NEW.tx_actor_id, NEW.tx_reason, NEW.tx_note, NEW.tx_guards, NEW.stage_changed_at);
END;

-- （放在 creators 後面：它參照 creators，D1 匯出的備份照建表順序還原，參照的表要先建）
-- 匯入每一筆的處理結果。命中不再聯絡、疑似未成年的不存原文（raw 是 NULL）
CREATE TABLE import_rows (
  id            INTEGER PRIMARY KEY,
  batch_ref     INTEGER NOT NULL REFERENCES import_batches(id),
  row_no        INTEGER NOT NULL,
  record_key    TEXT,
  kind          TEXT,
  result        TEXT NOT NULL CHECK (result IN ('create', 'update', 'unchanged', 'skipped', 'excluded', 'error')),
  issues        TEXT,          -- 這一筆的問題（JSON 陣列）
  raw           TEXT,          -- 原文（90 天後清掉）
  minor_hashes  TEXT,          -- 疑似未成年：帳號雜湊（JSON 陣列）
  creator_id    INTEGER REFERENCES creators(id),
  committed     INTEGER NOT NULL DEFAULT 0 CHECK (committed IN (0, 1)),
  created_at    INTEGER NOT NULL,
  UNIQUE (batch_ref, row_no),
  CHECK (result <> 'excluded' OR raw IS NULL),
  CHECK (kind IS NOT 'suspected_minor' OR raw IS NULL)
);
CREATE INDEX import_rows_pending ON import_rows(batch_ref, committed, row_no);
CREATE INDEX import_rows_raw ON import_rows(created_at) WHERE raw IS NOT NULL;

-- 平台帳號：一個人可以有好幾個平台
CREATE TABLE creator_accounts (
  id                  INTEGER PRIMARY KEY,
  creator_id          INTEGER NOT NULL REFERENCES creators(id),
  platform            TEXT NOT NULL CHECK (platform IN ('x', 'instagram', 'threads', 'bluesky', 'tiktok', 'youtube', 'twitch', 'facebook', 'pixiv', 'fanbox', 'fantia', 'patreon', 'other')),
  platform_name       TEXT,
  platform_key        TEXT NOT NULL,       -- 平台代碼；other 是「other:名稱小寫」
  user_id             TEXT,
  handle              TEXT NOT NULL,
  handle_lower        TEXT NOT NULL,
  handle_history      TEXT,                -- JSON [{handle, seen_at}]
  profile_url         TEXT,
  display_name        TEXT,
  bio                 TEXT,
  followers_count     INTEGER,
  following_count     INTEGER,
  posts_count         INTEGER,
  account_created_at  INTEGER,
  is_primary          INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  id_hash             TEXT,                -- 比對不再聯絡用（平台＋編號）
  handle_hash         TEXT NOT NULL,       -- 比對不再聯絡用（平台＋帳號名稱）
  last_collected_at   INTEGER,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  CHECK (platform <> 'x' OR user_id IS NOT NULL OR id_hash IS NULL),
  CHECK (platform <> 'other' OR platform_name IS NOT NULL)
);
CREATE UNIQUE INDEX accounts_platform_user ON creator_accounts(platform_key, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX accounts_platform_handle ON creator_accounts(platform_key, handle_lower);
CREATE INDEX accounts_creator ON creator_accounts(creator_id);
CREATE UNIQUE INDEX accounts_primary ON creator_accounts(creator_id) WHERE is_primary = 1;

-- 聯絡管道
CREATE TABLE contact_channels (
  id             INTEGER PRIMARY KEY,
  creator_id     INTEGER NOT NULL REFERENCES creators(id),
  type           TEXT NOT NULL CHECK (type IN ('email', 'telegram', 'line', 'whatsapp', 'discord', 'wechat', 'signal', 'other')),
  label          TEXT,
  value_raw      TEXT,
  value_norm     TEXT NOT NULL,
  value_hash     TEXT NOT NULL,
  maybe_expired  INTEGER NOT NULL DEFAULT 0 CHECK (maybe_expired IN (0, 1)),
  source         TEXT CHECK (source IN ('bio', 'link_page', 'pinned_post', 'post', 'other', 'manual')),
  source_url     TEXT,
  for_business   INTEGER NOT NULL DEFAULT 0 CHECK (for_business IN (0, 1)),
  is_primary     INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  status         TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'active', 'bounced', 'invalid', 'opted_out', 'suppressed')),
  added_by       INTEGER REFERENCES users(id),     -- NULL：匯入來的
  first_seen_at  INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (creator_id, type, value_hash),
  CHECK (type <> 'other' OR label IS NOT NULL)
);
CREATE INDEX channels_hash ON contact_channels(value_hash);
CREATE INDEX channels_email ON contact_channels(type, value_norm);
CREATE UNIQUE INDEX channels_primary ON contact_channels(creator_id) WHERE is_primary = 1;

-- 團隊標籤（蒐集程式的主題放在 creators.topics，分開）
CREATE TABLE tags (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL CHECK (color IN ('gray', 'blue', 'green', 'orange', 'red', 'purple', 'teal', 'pink')),
  kind        TEXT NOT NULL DEFAULT 'user' CHECK (kind IN ('user', 'system')),
  created_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL
);

CREATE TABLE creator_tags (
  creator_id  INTEGER NOT NULL REFERENCES creators(id),
  tag_id      INTEGER NOT NULL REFERENCES tags(id),
  added_by    INTEGER REFERENCES users(id),
  added_at    INTEGER NOT NULL,
  PRIMARY KEY (creator_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX creator_tags_tag ON creator_tags(tag_id);

-- ───── 外聯與回覆 ─────

CREATE TABLE message_templates (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  language    TEXT NOT NULL CHECK (language IN ('zh-Hant', 'zh-Hans')),
  kind        TEXT NOT NULL CHECK (kind IN ('first', 'follow_up')),
  channel     TEXT NOT NULL CHECK (channel IN ('email', 'messaging')),
  subject     TEXT,
  body        TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by  INTEGER REFERENCES users(id),
  updated_by  INTEGER REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  CHECK (channel <> 'email' OR subject IS NOT NULL),
  -- 每個模板都必須有退訂連結與寄件者資訊（繁或簡的寫法都算）
  CHECK ((instr(body, '{退訂連結}') > 0 OR instr(body, '{退订链接}') > 0)
     AND (instr(body, '{寄件者資訊}') > 0 OR instr(body, '{发件人信息}') > 0))
);

CREATE TABLE outreach_messages (
  id                 INTEGER PRIMARY KEY,
  creator_id         INTEGER NOT NULL REFERENCES creators(id),
  channel_id         INTEGER REFERENCES contact_channels(id),
  channel_type       TEXT NOT NULL CHECK (channel_type IN ('email', 'telegram', 'line', 'whatsapp', 'discord', 'wechat', 'signal', 'other')),
  to_value           TEXT,                -- 寄出當下的對象（正規化後）
  template_id        INTEGER REFERENCES message_templates(id),
  template_version   INTEGER,
  language           TEXT NOT NULL CHECK (language IN ('zh-Hant', 'zh-Hans')),
  sequence_no        INTEGER NOT NULL,
  subject            TEXT,
  body               TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'bounced', 'cancelled')),
  send_method        TEXT CHECK (send_method IN ('cloudflare', 'manual')),
  delivery           TEXT CHECK (delivery IN ('queued', 'delivered', 'bounced')),
  optout_token_hash  TEXT NOT NULL UNIQUE,
  message_id_header  TEXT,
  error              TEXT,
  created_by         INTEGER NOT NULL REFERENCES users(id),
  sent_by            INTEGER REFERENCES users(id),
  sent_at            INTEGER,
  bounced_at         INTEGER,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  CHECK (status NOT IN ('sent', 'bounced') OR (sent_at IS NOT NULL AND send_method IS NOT NULL))
);
CREATE INDEX outreach_creator ON outreach_messages(creator_id, created_at);
CREATE INDEX outreach_sent ON outreach_messages(send_method, sent_at);
CREATE INDEX outreach_msgid ON outreach_messages(message_id_header) WHERE message_id_header IS NOT NULL;

-- 收到的信（example.net 收信轉寄交給 CRM）：只存文字，附件只記檔名。配對到人之後內容搬到 replies
CREATE TABLE inbound_mail (
  id                 INTEGER PRIMARY KEY,
  received_at        INTEGER NOT NULL,
  from_addr          TEXT NOT NULL,
  to_addr            TEXT NOT NULL,
  subject            TEXT,
  body_text          TEXT,
  attachment_names   TEXT,
  message_id_header  TEXT UNIQUE,
  in_reply_to        TEXT,
  kind               TEXT NOT NULL CHECK (kind IN ('reply', 'bounce', 'auto_reply', 'other')),
  status             TEXT NOT NULL CHECK (status IN ('matched', 'unmatched', 'dismissed')),
  matched_creator_id INTEGER REFERENCES creators(id),
  handled_by         INTEGER REFERENCES users(id),
  handled_at         INTEGER
);
CREATE INDEX inbound_status ON inbound_mail(status, received_at);

CREATE TABLE replies (
  id                 INTEGER PRIMARY KEY,
  creator_id         INTEGER NOT NULL REFERENCES creators(id),
  channel_id         INTEGER REFERENCES contact_channels(id),
  outreach_id        INTEGER REFERENCES outreach_messages(id),
  inbound_id         INTEGER REFERENCES inbound_mail(id),
  received_at        INTEGER NOT NULL,
  source             TEXT NOT NULL CHECK (source IN ('email', 'manual')),
  channel_type       TEXT,
  subject            TEXT,
  body               TEXT NOT NULL,
  reply_class        TEXT NOT NULL DEFAULT 'unknown' CHECK (reply_class IN ('interested', 'question', 'not_now', 'refuse', 'complaint', 'unknown')),
  class_confirmed    INTEGER NOT NULL DEFAULT 0 CHECK (class_confirmed IN (0, 1)),
  confirmed_by       INTEGER REFERENCES users(id),
  confirmed_at       INTEGER,
  message_id_header  TEXT UNIQUE,
  created_by         INTEGER REFERENCES users(id),
  created_at         INTEGER NOT NULL
);
CREATE INDEX replies_creator ON replies(creator_id, received_at);

-- ───── 不再聯絡（只存雜湊）─────

CREATE TABLE suppressions (
  id               INTEGER PRIMARY KEY,
  identifier_type  TEXT NOT NULL,     -- account:平台、email、telegram…
  identifier_hash  TEXT NOT NULL UNIQUE,
  creator_id       INTEGER REFERENCES creators(id),
  reason           TEXT NOT NULL CHECK (reason IN ('refused', 'complained', 'hard_bounce', 'suspected_minor', 'deletion_request', 'manual', 'optout_link')),
  note             TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       INTEGER NOT NULL
);
CREATE INDEX suppressions_creator ON suppressions(creator_id);

-- 解除不再聯絡的申請（另一位管理員確認）
CREATE TABLE dnc_lift_requests (
  id              INTEGER PRIMARY KEY,
  key             TEXT NOT NULL,     -- c:創作者編號、s:名單編號
  creator_id      INTEGER REFERENCES creators(id),
  reason          TEXT NOT NULL,
  evidence        TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'rejected', 'lifted')),
  single_admin    INTEGER NOT NULL DEFAULT 0 CHECK (single_admin IN (0, 1)),  -- 設定關掉了第二人確認
  requested_by    INTEGER NOT NULL REFERENCES users(id),
  decided_by      INTEGER REFERENCES users(id),
  created_at      INTEGER NOT NULL,
  decided_at      INTEGER,
  -- 解除一定要另一位管理員確認，除非當時設定關掉了第二人確認
  CHECK (status <> 'lifted' OR single_admin = 1 OR (decided_by IS NOT NULL AND decided_by <> requested_by))
);
CREATE INDEX lift_open ON dnc_lift_requests(status, key);

-- ───── 狀態歷史與稽核（只增不改）─────

CREATE TABLE stage_transitions (
  id           INTEGER PRIMARY KEY,
  creator_id   INTEGER NOT NULL REFERENCES creators(id),
  from_stage   TEXT,
  to_stage     TEXT NOT NULL,
  actor_id     INTEGER REFERENCES users(id),     -- NULL：系統
  reason_code  TEXT,
  note         TEXT,
  guards       TEXT,
  occurred_at  INTEGER NOT NULL
);
CREATE INDEX transitions_creator ON stage_transitions(creator_id, occurred_at);
CREATE INDEX transitions_to ON stage_transitions(to_stage, creator_id);

-- 只准「依本人要求刪除」時把自由文字的說明清空，其他一律不准改、不准刪
CREATE TRIGGER transitions_no_update BEFORE UPDATE ON stage_transitions
WHEN NOT (
  NEW.note IS NULL AND NEW.id = OLD.id AND NEW.creator_id = OLD.creator_id
  AND NEW.from_stage IS OLD.from_stage AND NEW.to_stage = OLD.to_stage
  AND NEW.actor_id IS OLD.actor_id AND NEW.reason_code IS OLD.reason_code
  AND NEW.guards IS OLD.guards AND NEW.occurred_at = OLD.occurred_at
)
BEGIN
  SELECT RAISE(ABORT, 'crm:append_only');
END;

CREATE TRIGGER transitions_no_delete BEFORE DELETE ON stage_transitions
BEGIN
  SELECT RAISE(ABORT, 'crm:append_only');
END;

CREATE TABLE audit_logs (
  id               INTEGER PRIMARY KEY,
  occurred_at      INTEGER NOT NULL,
  actor_id         INTEGER REFERENCES users(id),     -- NULL：系統或還沒登入
  actor_role       TEXT,
  ip               TEXT,
  user_agent_hash  TEXT,
  action           TEXT NOT NULL,
  entity_type      TEXT,
  entity_id        TEXT,
  detail           TEXT,      -- 只放編號與代碼；敏感欄位只記「有改」
  reason           TEXT,
  request_id       TEXT
);
CREATE INDEX audit_time ON audit_logs(occurred_at);
CREATE INDEX audit_actor ON audit_logs(actor_id, occurred_at);
CREATE INDEX audit_entity ON audit_logs(entity_type, entity_id);

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs
WHEN NOT (
  NEW.reason IS NULL AND NEW.id = OLD.id AND NEW.occurred_at = OLD.occurred_at
  AND NEW.actor_id IS OLD.actor_id AND NEW.actor_role IS OLD.actor_role AND NEW.ip IS OLD.ip
  AND NEW.user_agent_hash IS OLD.user_agent_hash AND NEW.action = OLD.action
  AND NEW.entity_type IS OLD.entity_type AND NEW.entity_id IS OLD.entity_id
  AND NEW.detail IS OLD.detail AND NEW.request_id IS OLD.request_id
)
BEGIN
  SELECT RAISE(ABORT, 'crm:append_only');
END;

CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'crm:append_only');
END;
