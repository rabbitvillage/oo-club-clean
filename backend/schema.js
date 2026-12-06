/*
 * 資料庫的結構
 * ------------------------------------------------------------
 * 正式網站用 Cloudflare 的 D1，這台電腦用內建的 SQLite（backend/sqlite-d1.js），寫法完全相同。
 * 後台第一次碰到資料庫時，會自動補做還沒做過的結構變更（migrate），不用另外下指令。
 *
 * 要改結構：在 MIGRATIONS 最後面加一組（不要改已經存在的組），每一句是一個獨立的 SQL 指令。
 * 以後加會員、觀看進度，就是在這裡加新的一組。
 */
export const MIGRATIONS = [
  // 第 1 組（2026-11-15）：管理端
  [
    // 影片：PikPak 裡的一個影片檔，加上管理端的設定。
    // 文字欄位是 NULL 代表「沿用影片旁邊的 .nfo」；空字串代表「刻意留白」。
    `CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      form TEXT,
      title TEXT,
      ep_title TEXT,
      series_id TEXT,
      season INTEGER,
      episode INTEGER,
      plot TEXT,
      year TEXT,
      secs REAL,
      width INTEGER,
      height INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS tag_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, group_id TEXT, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS video_tags (video_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (video_id, tag_id))`,
    // 版位：slot 是位置的名稱（featured 首頁主打、pinned 置頂），sort 是順序
    `CREATE TABLE IF NOT EXISTS placements (slot TEXT NOT NULL, video_id TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (slot, video_id))`,
    // 其他設定：一個名稱對一段 JSON
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
  // 第 2 組（2026-11-15）：會員
  [
    // 會員：status 是 active（可以登入）、pending（等管理員核准）、disabled（停用）；role 是 member 或 admin
    // 密碼只存雜湊值。fail_count、locked_until：連續輸入錯誤密碼時暫時鎖住，防止有人一直猜
    `CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      role TEXT NOT NULL DEFAULT 'member',
      invite TEXT,
      fail_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    )`,
    // 觀看進度：哪位會員、哪支影片、看到第幾秒、片長、是否看完
    `CREATE TABLE IF NOT EXISTS progress (
      member_id TEXT NOT NULL,
      video_id TEXT NOT NULL,
      at REAL NOT NULL DEFAULT 0,
      secs REAL NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (member_id, video_id)
    )`,
    // 邀請碼：max_uses 是最多可以用幾次（0 = 不限），used 是已經用了幾次
    `CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, note TEXT, max_uses INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  ],
  // 第 3 組（2026-11-15）：分類
  [
    // 分類：首頁左側選單用的大類（動畫、短片、電影、其他…），在管理端新增、改名、刪除、排順序。每支影片最多屬於一個分類
    `CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `ALTER TABLE videos ADD COLUMN category_id TEXT`,
    // 一開始先放四個，之後都可以在管理端改
    `INSERT OR IGNORE INTO categories (id, name, sort) VALUES ('c-anime', '動畫', 0), ('c-short', '短片', 1), ('c-movie', '電影', 2), ('c-other', '其他', 3)`,
  ],
  // 第 4 組（2026-11-16）：從 AniList 帶入的介紹資料（backend/anilist.js 整理好的一段 JSON；NULL = 沒有連結 AniList）
  // 系列中的一集連結在系列上（整部作品共用）；單支影片連結在影片上
  [
    `ALTER TABLE series ADD COLUMN anilist TEXT`,
    `ALTER TABLE videos ADD COLUMN anilist TEXT`,
  ],
  // 第 5 組（2026-11-17）：直播。做法是「一個帳號一個直播」：一位會員最多綁一個直播，一個直播輸入也只能綁在一位會員上
  [
    // member_id 是這個直播屬於哪位會員（當主鍵，所以同一位會員不可能有第二筆）
    // id 是直播自己的代號（之後網站的網址用它，不用把會員代號露出去）
    // input_id 是 Cloudflare Stream「即時輸入」的識別碼（32 個字，0-9、a-f）；不能重複，所以一個直播輸入只屬於一個帳號
    // title 是節目名稱，空字串代表還沒填
    // 開播用的金鑰不存在這裡，只留在 Cloudflare 後台
    `CREATE TABLE IF NOT EXISTS lives (
      member_id TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      input_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  ],
  // 第 6 組（2026-11-17）：即時輸入的清單。Cloudflare 上有哪些即時輸入，由這台電腦的 tools/stream-inputs.mjs 整份交過來；
  // 管理端「綁定直播」從裡面還沒綁給帳號的（待用的）挑一個，不用再到 Cloudflare 後台複製識別碼
  [
    // input_id 是 Cloudflare 的即時輸入識別碼（32 個字）；name 是在 Cloudflare 上取的名字（例如 oo-video-live-01）；
    // created_at 是它在 Cloudflare 上建立的時間。有沒有綁給帳號不記在這裡，看 lives 就知道。
    // 開播用的金鑰不存在這裡，只留在 Cloudflare 後台
    `CREATE TABLE IF NOT EXISTS live_inputs (input_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '')`,
  ],
  // 第 7 組（2026-11-17）：直播頁的資訊區（FR-035）。都加在 lives 上：一個帳號一個直播，這一列就是他的頻道
  [
    `ALTER TABLE lives ADD COLUMN about TEXT NOT NULL DEFAULT ''`,   // 節目介紹（管理端填，空字串 = 沒填）
    `ALTER TABLE lives ADD COLUMN bio TEXT NOT NULL DEFAULT ''`,     // 主播的自我介紹（同上）
    // 下面兩欄由後台自己記（backend/streams.js）：發現開播時寫入，發現停播時清掉。
    // video_uid 是現在這一場的影片代號（Cloudflare 每一場給一個）；started_at 是「網站第一次發現這一場在播」的時間，
    // 直播頁用它顯示幾點開播、播了多久。Cloudflare 公開的網址問不到真正的開播時間，所以可能比實際晚一點
    `ALTER TABLE lives ADD COLUMN video_uid TEXT`,
    `ALTER TABLE lives ADD COLUMN started_at TEXT`,
  ],
  // 第 8 組（2026-11-17）：分類與標籤改成「整個系列共用」（FR-038）。
  // 系列中的一集不再各自記分類與標籤，改記在系列上；單支影片照舊記在影片上（videos.category_id、video_tags）
  [
    `ALTER TABLE series ADD COLUMN category_id TEXT`,
    `CREATE TABLE IF NOT EXISTS series_tags (series_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (series_id, tag_id))`,
    // 把現有的資料接過來：系列的分類 = 這個系列裡最多集選的那個分類；系列的標籤 = 各集標籤全部合在一起。
    // 各集原本的那一份留著不刪（之後不再使用；改回單支影片時還在）
    `UPDATE series SET category_id = (SELECT v.category_id FROM videos v WHERE v.series_id = series.id AND v.form = 'episode' AND v.category_id IS NOT NULL GROUP BY v.category_id ORDER BY COUNT(*) DESC, v.category_id LIMIT 1)`,
    `INSERT OR IGNORE INTO series_tags (series_id, tag_id) SELECT DISTINCT v.series_id, t.tag_id FROM video_tags t JOIN videos v ON v.id = t.video_id JOIN series s ON s.id = v.series_id WHERE v.form = 'episode'`,
  ],
  // 第 9 組（2026-11-18）：隱形水印（FR-043）。R2 影片的可選項目，一支一支決定要不要開
  [
    // wm：這支影片的水印設定（JSON；NULL = 沒有）。{ on 管理員要不要開, ready 做好的那一批 { rev 批號, n 幾段, durs 每一段幾秒, secs, bytes, at } }
    // 樣子與用法見 backend/wm.js。每位會員的 A/B 順序不存在這裡，是用 meta 裡的 wm_secret 現算的
    `ALTER TABLE videos ADD COLUMN wm TEXT`,
  ],
  // 第 10 組（2026-11-19）：沒有縮圖的影片，用影片的第一幀當縮圖（FR-047）
  [
    // frame：截好的那一張在 R2 儲存桶裡的名字（frames/這個名字.jpg；NULL = 還沒有）。
    // 名字跟著這一列走，所以 PikPak 裡搬檔、影片代號變了也還接得上。截圖與上傳由管理端頁面做，見 backend/frames.js
    `ALTER TABLE videos ADD COLUMN frame TEXT`,
  ],
  // 第 11 組（2026-11-19）：影片編號（FR-049）。管理端自己填的文字（例如 OO-0001），播放頁的「檔案資訊」顯示；
  // NULL = 沿用影片旁邊 .nfo 的 <uniqueid type="oo">（和其他文字欄位相同）
  [
    `ALTER TABLE videos ADD COLUMN code TEXT`,
  ],
  // 第 12 組（2026-11-21）：業主交付版的訂閱會員制度（業主版-FR-002）。規則在 backend/club-rules.js，讀寫在 backend/club-store.js。
  // 時間一律是 ISO 字串（UTC，可以直接比大小）；買斷的到期時間是 9999-12-31T00:00:00.000Z，不用 NULL。
  [
    // 創作者：一位會員最多一個。payout 是收款資料（只有業主看得到）；commission_bp 是個別抽成（萬分之幾，NULL = 用全站的）；
    // levels、level_names 是自己調過的等級門檻與名稱（JSON，NULL = 用全站的門檻、沒有名稱）
    `CREATE TABLE IF NOT EXISTS creators (id TEXT PRIMARY KEY, member_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', payout TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', commission_bp INTEGER, levels TEXT, level_names TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    // 成為創作者的申請：pending 待審、approved 核准、rejected 退回。同一位會員同時只能有一份待審的
    `CREATE TABLE IF NOT EXISTS creator_apps (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', payout TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS creator_apps_open ON creator_apps (member_id) WHERE status = 'pending'`,
    // 方案：rank 越大越高級（高的包含低的），同一位創作者不重複；三種買法的價錢都是點數，沒有賣的是 NULL；status：active 販售中、retired 停售
    `CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, creator_id TEXT NOT NULL, rank INTEGER NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', month_price INTEGER NOT NULL CHECK (month_price > 0), year_price INTEGER CHECK (year_price > 0), life_price INTEGER CHECK (life_price > 0), status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS plans_rank ON plans (creator_id, rank)`,
    // 免費追蹤
    `CREATE TABLE IF NOT EXISTS follows (member_id TEXT NOT NULL, creator_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (member_id, creator_id))`,
    `CREATE INDEX IF NOT EXISTS follows_creator ON follows (creator_id)`,
    // 觀眾對一位創作者：記下來的最高等級（門檻調高時不掉級）、要不要藏徽章
    `CREATE TABLE IF NOT EXISTS fans (member_id TEXT NOT NULL, creator_id TEXT NOT NULL, peak_level INTEGER NOT NULL DEFAULT 0, hide_badge INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (member_id, creator_id))`,
    // 點數餘額。wallet_funds：餘額不能小於 0，扣不夠那一批整批失敗；wallet_fresh：stale 一定是 0（寫的時候版本號不對就變 1 → 整批失敗，見 club-store.js）
    `CREATE TABLE IF NOT EXISTS wallets (member_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0 CONSTRAINT wallet_funds CHECK (balance >= 0), seq INTEGER NOT NULL DEFAULT 0, stale INTEGER NOT NULL DEFAULT 0 CONSTRAINT wallet_fresh CHECK (stale = 0), updated_at TEXT NOT NULL)`,
    // 點數帳本：每一筆加減與加減之後的餘額。kind：grant 入點、correct 更正、spend 花費；actor 是經手人；idem 是這一筆的編號（只能記一次）
    `CREATE TABLE IF NOT EXISTS points_ledger (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, delta INTEGER NOT NULL CHECK (delta <> 0), balance INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT, note TEXT NOT NULL DEFAULT '', actor TEXT, idem TEXT, created_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS ledger_member ON points_ledger (member_id, created_at)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ledger_idem ON points_ledger (idem) WHERE idem IS NOT NULL`,
    // 每一筆花費：誰、給哪位創作者、什麼用途、幾點、當時的抽成比例、抽成、創作者實收（實收 + 抽成一定等於總點數）。
    // settlement_id 是哪一次結算付掉的（第 5 段才用；NULL = 還沒結算）
    `CREATE TABLE IF NOT EXISTS spends (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, creator_id TEXT NOT NULL, kind TEXT NOT NULL, plan_id TEXT, item_id TEXT, to_member TEXT, points INTEGER NOT NULL CHECK (points >= 0), rate_bp INTEGER NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000), commission INTEGER NOT NULL, net INTEGER NOT NULL, idem TEXT NOT NULL, settlement_id TEXT, created_at TEXT NOT NULL, CONSTRAINT spend_split CHECK (commission >= 0 AND net >= 0 AND commission + net = points))`,
    `CREATE UNIQUE INDEX IF NOT EXISTS spends_idem ON spends (member_id, idem)`,
    `CREATE INDEX IF NOT EXISTS spends_fan ON spends (member_id, creator_id)`,
    `CREATE INDEX IF NOT EXISTS spends_creator ON spends (creator_id, created_at)`,
    // 觀眾持有方案的時段：哪個方案、從哪天到哪天（買斷到 9999 年）、這一段花了多少點與原本多長（升級折抵用）。
    // 升級時正在用的那一段截斷在當下（cut_by 是那一筆花費），排在後面的同方案續買取消（void = 1，不算持有、不算月數）
    `CREATE TABLE IF NOT EXISTS entitlements (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, creator_id TEXT NOT NULL, plan_id TEXT NOT NULL, term TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, length_ms INTEGER, value INTEGER NOT NULL DEFAULT 0, spend_id TEXT, cut_by TEXT, void INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, CHECK (ends_at > starts_at))`,
    `CREATE INDEX IF NOT EXISTS ent_fan ON entitlements (member_id, creator_id, ends_at)`,
    `CREATE INDEX IF NOT EXISTS ent_creator ON entitlements (creator_id, ends_at)`,
    // 影片屬於哪位創作者、公開程度（public 公開、member 登入會員、plan 某方案以上；原有的影片是 member，和以前一樣）、最低方案
    `ALTER TABLE videos ADD COLUMN creator_id TEXT`,
    `ALTER TABLE videos ADD COLUMN visibility TEXT NOT NULL DEFAULT 'member'`,
    `ALTER TABLE videos ADD COLUMN min_plan TEXT`,
    `CREATE INDEX IF NOT EXISTS videos_creator ON videos (creator_id)`,
  ],
  // 第 13 組（2026-11-23）：創作者自己排的版面（業主版-FR-013）。規則在 site/js/page-kit.js（後台經 backend/page-rules.js 用同一份），讀寫在 backend/page-store.js。
  [
    // 創作者的身分資料多幾樣，都是「發佈的那一份」：tagline 一句話、avatar 頭像與 cover 封面（圖片代號，見 creator_images；NULL = 沒有）、
    // theme 自訂的三個顏色（JSON；NULL = 網站原本的顏色）、page_v 發佈過幾次自訂版面（0 = 還沒自訂，創作者頁照原本固定的排法）。
    // 放在 creators 上：片庫清單一開始就帶得到，頁面不用先畫舊的再換成新的
    `ALTER TABLE creators ADD COLUMN tagline TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE creators ADD COLUMN avatar TEXT`,
    `ALTER TABLE creators ADD COLUMN cover TEXT`,
    `ALTER TABLE creators ADD COLUMN theme TEXT`,
    `ALTER TABLE creators ADD COLUMN page_v INTEGER NOT NULL DEFAULT 0`,
    // 版面：live 是發佈的那一份（JSON；NULL = 還沒自訂），version 是第幾版；draft 是還沒發佈的草稿（NULL = 沒有），draft_seq 每存一次加一。
    // locked：業主鎖住編輯（lock_note 是寫給創作者看的說明）。
    // page_fresh：寫的時候 draft_seq 和讀的時候不一樣（別的分頁存過）就讓 stale = 1，整批失敗；page_open：被鎖住時 shut = 1，整批失敗。
    // 和點數錢包的 wallet_fresh 同一種做法：UPDATE 改到 0 列不會讓整批失敗，所以用 CHECK 規定
    `CREATE TABLE IF NOT EXISTS creator_pages (creator_id TEXT PRIMARY KEY, live TEXT, live_at TEXT, version INTEGER NOT NULL DEFAULT 0, draft TEXT, draft_at TEXT, draft_seq INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, lock_note TEXT NOT NULL DEFAULT '', stale INTEGER NOT NULL DEFAULT 0 CONSTRAINT page_fresh CHECK (stale = 0), shut INTEGER NOT NULL DEFAULT 0 CONSTRAINT page_open CHECK (shut = 0), updated_at TEXT NOT NULL)`,
    // 發佈過的版本（留最近 10 次）：body 是那一版的版面與當時的名稱、介紹、一句話（JSON），可以還原到草稿
    `CREATE TABLE IF NOT EXISTS creator_page_versions (creator_id TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, published_at TEXT NOT NULL, PRIMARY KEY (creator_id, version))`,
    // 創作者上傳的圖片：kind 是 avatar 頭像、cover 封面、pic 圖片區塊；檔案在 R2 的 creators/創作者代號/圖片代號.副檔名。
    // bytes、w、h：大小與寬高（之後算儲存空間、畫面先留位置用）。removed_at、removed_by：被拿掉（業主下架）；purged_at：檔案已經從儲存桶刪掉
    `CREATE TABLE IF NOT EXISTS creator_images (id TEXT PRIMARY KEY, creator_id TEXT NOT NULL, kind TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL, w INTEGER, h INTEGER, created_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT, purged_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS creator_images_creator ON creator_images (creator_id)`,
  ],
  // 第 14 組（2026-11-24）：創作者的貼文（業主版-FR-014）。讀寫在 backend/club-store.js 的「貼文」那一段。
  // 第一版只有文字（格式和版面的文字區塊一樣：粗體、連結、清單、換行），大家都看得到。
  // removed_at、removed_by：刪掉的時間與誰刪的（創作者自己刪是他的會員代號）；刪掉的不再送出，資料留著
  [
    `CREATE TABLE IF NOT EXISTS creator_posts (id TEXT PRIMARY KEY, creator_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS creator_posts_creator ON creator_posts (creator_id, created_at)`,
  ],
  // 第 15 組（2026-11-29）：付款系統（業主版-FR-017）。點數制作廢：價錢直接用錢（計價貨幣的「分」，0.01 元的整數），
  // 買東西是開一張訂單，業主確認收款才生效。規則在 backend/pay-rules.js，讀寫在 backend/pay-store.js。
  // 原本的 wallets、points_ledger 留著不刪（儲值服務 point.example.com 的接口還在用），網站上不再有任何入口。
  [
    // 影片單買的價錢（分；NULL = 不單賣）
    `ALTER TABLE videos ADD COLUMN price INTEGER CHECK (price IS NULL OR price > 0)`,
    // 方案的單買折扣（%，0～100）：持有這個方案以上，單買這位創作者的影片打這個折；100 = 直接看
    `ALTER TABLE plans ADD COLUMN buy_off INTEGER NOT NULL DEFAULT 0 CHECK (buy_off BETWEEN 0 AND 100)`,
    // 訂單：kind 是 plan 方案、video 單買影片、tip 打賞。amount 是計價貨幣的分（currency 是當時的貨幣代碼）；
    // method 是收款方式（wechat、alipay、agent、usdt-trc20…），pay_currency、pay_amount 是要付的貨幣與金額（文字，例如 '71.93'），
    // tail 是辨識尾數第幾格（0 = 沒有）。quote 是開單時的報價（JSON：方案當時的三種價錢、時間表、折扣），確認收款時照它再算一次。
    // status：open 待付款、claimed 等確認（觀眾按了已付款）、paid 已生效、cancelled 已取消、rejected 已退回、expired 逾時。
    // ref 是觀眾填的交易序號或付款人；note 是業主寫的（退回的原因）。spend_id 是確認收款時記下的那一筆花費。
    // order_state：確認或退回的那一句同時把 guard 設成「原本的狀態是不是還能動」，不能動就是 1，整批失敗（和 wallet_fresh 同一種做法）
    `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, creator_id TEXT NOT NULL, kind TEXT NOT NULL,
      plan_id TEXT, term TEXT, video_id TEXT, live_id TEXT, message TEXT NOT NULL DEFAULT '', title TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount >= 0), currency TEXT NOT NULL, method TEXT NOT NULL, pay_currency TEXT NOT NULL, pay_amount TEXT NOT NULL,
      tail INTEGER NOT NULL DEFAULT 0, quote TEXT, status TEXT NOT NULL DEFAULT 'open', ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      idem TEXT NOT NULL, spend_id TEXT, guard INTEGER NOT NULL DEFAULT 0 CONSTRAINT order_state CHECK (guard = 0),
      created_at TEXT NOT NULL, expires_at TEXT NOT NULL, claimed_at TEXT, decided_at TEXT, decided_by TEXT)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS orders_idem ON orders (member_id, idem)`,
    `CREATE INDEX IF NOT EXISTS orders_member ON orders (member_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created_at)`,
    // 還在等付款的訂單，同一個收款方式的辨識金額不能重複（業主看入帳金額就知道是哪一張）
    `CREATE UNIQUE INDEX IF NOT EXISTS orders_tail ON orders (method, pay_amount) WHERE tail > 0 AND status = 'open'`,
    // 買過的影片：同一個人同一支只有一列（第二張訂單確認時被擋下）
    `CREATE TABLE IF NOT EXISTS video_buys (member_id TEXT NOT NULL, video_id TEXT NOT NULL, creator_id TEXT NOT NULL, order_id TEXT NOT NULL, spend_id TEXT NOT NULL, price INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (member_id, video_id))`,
    // 每位會員一個版本號：確認收款時，讀完持有的時段之後如果別的確認先寫了，member_fresh 讓整批失敗、重算一次（取代原本錢包的 seq）
    `CREATE TABLE IF NOT EXISTS member_seq (member_id TEXT PRIMARY KEY, seq INTEGER NOT NULL DEFAULT 0, stale INTEGER NOT NULL DEFAULT 0 CONSTRAINT member_fresh CHECK (stale = 0))`,
  ],
  // 第 16 組（2026-11-30）：社群互動（業主版-FR-018）。規則在 backend/social-rules.js，讀寫在 backend/social-store.js。
  [
    // 留言：on 是留在哪裡（'post:貼文代號' 或 'video:影片代號'），creator_id 是那個地方屬於哪位創作者（他可以管；沒有創作者的影片是空字串）。
    // parent_id：回覆哪一則（NULL = 第一層；回覆只有一層）；reply_to：回覆的是誰（暱稱，畫面寫「@某某」）。
    // body 是文字（可以空：只有 GIF）；gif 是 GIF（JSON，見 social-rules.js 的 gifOf；NULL = 沒有）。
    // pinned：創作者置頂（同一個地方只有一則）；hearted：創作者按了愛心；replies：回覆幾則（第一層的才用）；score：反應總數（熱門排序用）。
    // removed_at、removed_by：刪掉的時間與誰刪的（作者自己、創作者、業主）；刪掉的不再送出內容
    `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, on_target TEXT NOT NULL, creator_id TEXT NOT NULL DEFAULT '', member_id TEXT NOT NULL,
      parent_id TEXT, reply_to TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', gif TEXT,
      pinned INTEGER NOT NULL DEFAULT 0, hearted INTEGER NOT NULL DEFAULT 0, replies INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS comments_on ON comments (on_target, parent_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS comments_member ON comments (member_id, created_at)`,
    // 心情反應：對象（'post:…' 或 'comment:…'）、誰、哪一個表情。同一個人同一個表情只有一列
    `CREATE TABLE IF NOT EXISTS reactions (target TEXT NOT NULL, member_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (target, member_id, emoji))`,
    `CREATE INDEX IF NOT EXISTS reactions_member ON reactions (member_id, target)`,
    // 收藏的 GIF（Telegram 的「已存 GIF」，跨裝置）：每位會員最多 200 張；gif 是整理好的那一份（JSON）
    `CREATE TABLE IF NOT EXISTS gif_saves (member_id TEXT NOT NULL, gif_key TEXT NOT NULL, gif TEXT NOT NULL, saved_at TEXT NOT NULL, PRIMARY KEY (member_id, gif_key))`,
    // 站內 GIF 庫：業主上傳的 GIF（檔案在 R2 的 gif/代號.副檔名）。tags 是搜尋用的關鍵字；uses 用過幾次（熱門照它排）
    `CREATE TABLE IF NOT EXISTS gif_library (id TEXT PRIMARY KEY, ext TEXT NOT NULL, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
      tags TEXT NOT NULL DEFAULT '', uses INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, removed_at TEXT)`,
  ],
  // 第 17 組（2026-12-01）：下載警示的名單（業主版-FR-021）。讀寫在 backend/alert-store.js，判斷在 backend/guard-rules.js。
  [
    // 一位會員 × 一支影片 × 一次觀看（watch 是看門後台給的代號）一列。level：2 疑似、3 很可能；signals：中了哪幾項與數字（JSON）；
    // facts：國家、網路業者、瀏覽器的自我介紹（JSON，不含 IP）；status：open 沒處理、false 誤判、done 已處理；note：業主的備註
    `CREATE TABLE IF NOT EXISTS download_alerts (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, video_id TEXT NOT NULL, watch TEXT NOT NULL,
      level INTEGER NOT NULL, score REAL NOT NULL, signals TEXT NOT NULL, facts TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT '', first_at TEXT NOT NULL, last_at TEXT NOT NULL, handled_at TEXT)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS download_alerts_watch ON download_alerts (member_id, video_id, watch)`,
    `CREATE INDEX IF NOT EXISTS download_alerts_status ON download_alerts (status, last_at)`,
  ],
  // 第 18 組（2026-12-04）：收費方式五種（業主版-FR-026）。規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 9 節。
  // 只用 ADD COLUMN 與 CREATE … IF NOT EXISTS，不改舊的資料（正式站已經有資料：重建表要搬資料、改錯誤文字的辨識，風險大）。
  // 開關與「現在有沒有賣」的規則在 backend/club-rules.js（salesOf、saleOf）
  [
    // 收費方式的開關（JSON：gate 門檻費、single 單片解鎖、custom 客製影片、tiers 普通／VIP、sub 訂閱制，五個真假；
    // note 客製影片的一句說明、min 客製影片的起價（分）。NULL = 從來沒設定過 = 預設（客製影片關著，其他開著）
    `ALTER TABLE creators ADD COLUMN sales TEXT`,
    // 這個方案有沒有用訂閱（30 天、365 天）賣。0 = 只賣門檻費：year_price 一定是 NULL、life_price 一定有；
    // month_price 因為資料表規定不能空，存成和門檻費一樣的數字，程式一律不拿它算錢、也不輸出
    `ALTER TABLE plans ADD COLUMN sub_on INTEGER NOT NULL DEFAULT 1 CHECK (sub_on IN (0, 1))`,
    // 客製影片的訂單對應的請求（custom_requests 的代號）
    `ALTER TABLE orders ADD COLUMN request_id TEXT`,
    // 作廢的花費（客製影片交付之前業主標成已退款）：收入、累計、等級都不算，列表照樣列出、標「已退款」
    `ALTER TABLE spends ADD COLUMN void INTEGER NOT NULL DEFAULT 0 CHECK (void IN (0, 1))`,
    // 客製影片的請求（規格第 6 節）：粉絲 member_id 向創作者 creator_id 提出 body（需求）、budget（預算，分，可以空）。
    // status：pending 等回覆、quoted 已報價、declined 已婉拒、cancelled 已取消、paid 製作中、delivered 已交付、refunded 已退款。
    // price、days、quote_note：報價（分）、幾天交付、一句說明；reason：婉拒或退款的原因；order_id：生效的那張訂單；
    // video_id、deliver_note：交付的影片與一句話；closed_at、closed_by：結束（婉拒、取消、退款）的時間與誰。
    // custom_state：每一種轉換的那一批同時把 guard 設成「原本的狀態是不是還能這樣轉」，不能就是 1，整批失敗（和 order_state 同一種做法；
    // 名稱不能含 order_state、member_fresh：錯誤是用名稱的一部分辨識的）。報價、預算一定是正的（0 元的訂單會直接生效）
    `CREATE TABLE IF NOT EXISTS custom_requests (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, creator_id TEXT NOT NULL, body TEXT NOT NULL,
      budget INTEGER CHECK (budget IS NULL OR budget > 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'quoted', 'declined', 'cancelled', 'paid', 'delivered', 'refunded')),
      price INTEGER CHECK (price IS NULL OR price > 0), days INTEGER CHECK (days IS NULL OR days BETWEEN 1 AND 365),
      quote_note TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', order_id TEXT, video_id TEXT, deliver_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, quoted_at TEXT, paid_at TEXT, delivered_at TEXT, closed_at TEXT, closed_by TEXT,
      guard INTEGER NOT NULL DEFAULT 0 CONSTRAINT custom_state CHECK (guard = 0))`,
    `CREATE INDEX IF NOT EXISTS custom_requests_creator ON custom_requests (creator_id, status)`,
    `CREATE INDEX IF NOT EXISTS custom_requests_member ON custom_requests (member_id, created_at)`,
    // 一支影片只能交付給一個請求
    `CREATE UNIQUE INDEX IF NOT EXISTS custom_requests_video ON custom_requests (video_id) WHERE video_id IS NOT NULL`,
    // 同一個請求同時只能有一張待付款或等確認的訂單（先例：orders_tail）
    `CREATE UNIQUE INDEX IF NOT EXISTS orders_request ON orders (request_id) WHERE request_id IS NOT NULL AND status IN ('open', 'claimed')`,
  ],
];

export async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'schema'").first();
  for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
    await db.batch([
      ...MIGRATIONS[v].map((sql) => db.prepare(sql)),
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(v + 1)),
    ]);
  }
}
