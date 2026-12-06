//! 代碼表（API.md 第 1 節）。畫面字典、資料表的 CHECK、匯入檢查都對照這裡。

pub const PLATFORMS: &[&str] = &[
    "x", "instagram", "threads", "bluesky", "tiktok", "youtube", "twitch", "facebook", "pixiv", "fanbox",
    "fantia", "patreon", "other",
];

pub const CHANNEL_TYPES: &[&str] = &["email", "telegram", "line", "whatsapp", "discord", "wechat", "signal", "other"];

/// 管道狀態：後四種不能拿來外聯
pub const CHANNEL_STATUSES: &[&str] = &["unverified", "active", "bounced", "invalid", "opted_out", "suppressed"];
pub const CHANNEL_UNUSABLE: &[&str] = &["bounced", "invalid", "opted_out", "suppressed"];

pub const CONTACT_SOURCES: &[&str] = &["bio", "link_page", "pinned_post", "post", "other", "manual"];

pub const SOURCES: &[&str] = &["x_import", "other_import", "manual", "referral"];

pub const LANGUAGES: &[&str] = &["zh-Hant", "zh-Hans", "mixed", "other", "unknown"];
pub const LOCALES: &[&str] = &["zh-Hant", "zh-Hans"];

pub const TIERS: &[&str] = &["A", "B", "C"];

pub const DECLINE_REASONS: &[&str] =
    &["not_interested", "competitor_contract", "privacy_concern", "terms", "no_response", "other"];

/// 一般的排除原因；`suspected_minor` 只能走「標疑似未成年」
pub const EXCLUDE_REASONS: &[&str] = &["not_original", "not_target", "inactive", "low_quality", "duplicate", "other"];
pub const EXCLUDE_REASON_MINOR: &str = "suspected_minor";

pub const MINOR_REASONS: &[&str] = &["stated_age_under_18", "school_level", "birth_date_under_18", "other_signal"];

/// 人可以選的「不再聯絡」原因
pub const DNC_USER_REASONS: &[&str] = &["refused", "complained", "manual"];
/// 系統轉「不再聯絡」時用的原因
pub const DNC_SYSTEM_REASONS: &[&str] = &["optout_link", "deletion_request"];
/// 不再聯絡名單（雜湊）上的原因
pub const SUPPRESSION_REASONS: &[&str] =
    &["refused", "complained", "hard_bounce", "suspected_minor", "deletion_request", "manual", "optout_link"];

pub const REPLY_CLASSES: &[&str] = &["interested", "question", "not_now", "refuse", "complaint", "unknown"];

pub const OUTREACH_STATUSES: &[&str] = &["draft", "sending", "sent", "failed", "bounced", "cancelled"];

pub const TAG_COLORS: &[&str] = &["gray", "blue", "green", "orange", "red", "purple", "teal", "pink"];

pub const TEMPLATE_KINDS: &[&str] = &["first", "follow_up"];
pub const TEMPLATE_CHANNELS: &[&str] = &["email", "messaging"];

pub fn is_one_of(list: &[&str], v: &str) -> bool {
    list.contains(&v)
}
