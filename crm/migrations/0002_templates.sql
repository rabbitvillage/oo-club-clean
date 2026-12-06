-- 預設的外聯模板：繁簡 × 首訊／跟進 × email／通訊軟體，共 8 個。
-- 都是「未啟用」的範本：措辭要由你或業主先改寫、再到「模板」頁啟用才會被用到（規劃書：措辭由業主提供）。
-- 每一個都已經有寄件者資訊與退訂連結（資料表的 CHECK 要求）。

INSERT INTO message_templates (name, language, kind, channel, subject, body, version, is_active, created_at, updated_at) VALUES
('首訊・Email・繁體（範本，請先改寫）', 'zh-Hant', 'first', 'email',
 '{稱呼}你好，想邀請你加入我們的創作者平台',
 '{稱呼}你好：

我是{署名}的{招募員}。在{平台}看到你的帳號 {帳號}，{具體觀察}。

我們正在邀請創作者加入我們的平台合作。如果你有興趣，直接回覆這封信就可以，我會把細節和條件寄給你；沒有興趣也沒關係，不用回覆。

{署名}
{寄件者資訊}

不想再收到我們的訊息：{退訂連結}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('跟進・Email・繁體（範本，請先改寫）', 'zh-Hant', 'follow_up', 'email',
 '{稱呼}，再跟你確認一次合作邀請',
 '{稱呼}你好：

前幾天寫信給你，想邀請你加入我們的創作者平台。怕你漏看了，再寫一次。

如果有興趣，直接回覆這封信就可以；沒有興趣的話也不用回覆。

{署名}的{招募員}
{寄件者資訊}

不想再收到我們的訊息：{退訂連結}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('首訊・通訊軟體・繁體（範本，請先改寫）', 'zh-Hant', 'first', 'messaging', NULL,
 '{稱呼}你好，我是{署名}的{招募員}。在{平台}看到你的作品，{具體觀察}。我們在邀請創作者加入我們的平台，有興趣的話回我一下，我把細節傳給你。
{寄件者資訊}
不想再收到訊息：{退訂連結}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('跟進・通訊軟體・繁體（範本，請先改寫）', 'zh-Hant', 'follow_up', 'messaging', NULL,
 '{稱呼}你好，之前傳過訊息邀請你加入我們的創作者平台，想再確認一下你有沒有興趣。有興趣回我一下就好。
{寄件者資訊}
不想再收到訊息：{退訂連結}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('首訊・Email・簡體（範本，請先改寫）', 'zh-Hans', 'first', 'email',
 '{称呼}你好，想邀请你加入我们的创作者平台',
 '{称呼}你好：

我是{署名}的{招募员}。在{平台}看到你的账号 {账号}，{具体观察}。

我们正在邀请创作者加入我们的平台合作。如果你有兴趣，直接回复这封邮件就可以，我会把细节和条件发给你；没有兴趣也没关系，不用回复。

{署名}
{发件人信息}

不想再收到我们的消息：{退订链接}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('跟進・Email・簡體（範本，請先改寫）', 'zh-Hans', 'follow_up', 'email',
 '{称呼}，再跟你确认一次合作邀请',
 '{称呼}你好：

前几天给你写过邮件，想邀请你加入我们的创作者平台。怕你漏看了，再写一次。

如果有兴趣，直接回复这封邮件就可以；没有兴趣的话也不用回复。

{署名}的{招募员}
{发件人信息}

不想再收到我们的消息：{退订链接}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('首訊・通訊軟體・簡體（範本，請先改寫）', 'zh-Hans', 'first', 'messaging', NULL,
 '{称呼}你好，我是{署名}的{招募员}。在{平台}看到你的作品，{具体观察}。我们在邀请创作者加入我们的平台，有兴趣的话回我一下，我把细节发给你。
{发件人信息}
不想再收到消息：{退订链接}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000),

('跟進・通訊軟體・簡體（範本，請先改寫）', 'zh-Hans', 'follow_up', 'messaging', NULL,
 '{称呼}你好，之前发过消息邀请你加入我们的创作者平台，想再确认一下你有没有兴趣。有兴趣回我一下就好。
{发件人信息}
不想再收到消息：{退订链接}',
 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
