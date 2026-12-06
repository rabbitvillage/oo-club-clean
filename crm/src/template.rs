//! 外聯模板的占位符（API.md 第 7 節）。繁、簡兩種寫法都認得。

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Placeholder {
    pub key: &'static str,
    pub hant: &'static str,
    pub hans: &'static str,
    pub required: bool,
}

pub const PLACEHOLDERS: &[Placeholder] = &[
    Placeholder { key: "name", hant: "{稱呼}", hans: "{称呼}", required: false },
    Placeholder { key: "handle", hant: "{帳號}", hans: "{账号}", required: false },
    Placeholder { key: "platform", hant: "{平台}", hans: "{平台}", required: false },
    Placeholder { key: "recruiter", hant: "{招募員}", hans: "{招募员}", required: false },
    Placeholder { key: "observation", hant: "{具體觀察}", hans: "{具体观察}", required: false },
    Placeholder { key: "signature", hant: "{署名}", hans: "{署名}", required: false },
    Placeholder { key: "sender_info", hant: "{寄件者資訊}", hans: "{发件人信息}", required: true },
    Placeholder { key: "optout", hant: "{退訂連結}", hans: "{退订链接}", required: true },
];

/// 「具體觀察」沒填時留在草稿裡的提示；草稿裡還有它就不能送
pub const OBSERVATION_MARK_HANT: &str = "【請寫具體觀察】";
pub const OBSERVATION_MARK_HANS: &str = "【请写具体观察】";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Check {
    pub ok: bool,
    /// 缺了哪些必填占位符（key）
    pub missing: Vec<&'static str>,
    /// 不認得的 {…}
    pub unknown: Vec<String>,
}

/// 找出文字裡所有 {…}
pub fn tokens(text: &str) -> Vec<String> {
    let mut out = vec![];
    let mut rest = text;
    while let Some(start) = rest.find('{') {
        let after = &rest[start + 1..];
        match after.find(['}', '{', '\n']) {
            Some(end) if after[end..].starts_with('}') => {
                out.push(format!("{{{}}}", &after[..end]));
                rest = &after[end + 1..];
            }
            Some(end) => rest = &after[end..],
            None => break,
        }
    }
    out
}

fn known(token: &str) -> bool {
    PLACEHOLDERS.iter().any(|p| p.hant == token || p.hans == token)
}

/// 模板檢查：內文要有退訂連結與寄件者資訊；主旨與內文不能有不認得的占位符
pub fn check(subject: Option<&str>, body: &str) -> Check {
    let missing: Vec<&'static str> = PLACEHOLDERS
        .iter()
        .filter(|p| p.required && !body.contains(p.hant) && !body.contains(p.hans))
        .map(|p| p.key)
        .collect();
    let mut unknown: Vec<String> =
        tokens(body).into_iter().chain(subject.map(tokens).unwrap_or_default()).filter(|t| !known(t)).collect();
    unknown.sort();
    unknown.dedup();
    // 主旨不能放退訂連結、寄件者資訊以外的必填欄位沒關係，但主旨裡放退訂連結沒有意義
    Check { ok: missing.is_empty() && unknown.is_empty(), missing, unknown }
}

pub struct Values<'a> {
    pub name: &'a str,
    pub handle: &'a str,
    pub platform: &'a str,
    pub recruiter: &'a str,
    pub signature: &'a str,
    pub sender_info: &'a str,
    pub optout_url: &'a str,
    pub hans: bool,
}

/// 把占位符換成值；「具體觀察」留一個提示，招募員自己改掉
pub fn render(text: &str, v: &Values) -> String {
    let observation = if v.hans { OBSERVATION_MARK_HANS } else { OBSERVATION_MARK_HANT };
    let mut out = text.to_string();
    for p in PLACEHOLDERS {
        let value = match p.key {
            "name" => v.name,
            "handle" => v.handle,
            "platform" => v.platform,
            "recruiter" => v.recruiter,
            "observation" => observation,
            "signature" => v.signature,
            "sender_info" => v.sender_info,
            "optout" => v.optout_url,
            _ => "",
        };
        out = out.replace(p.hant, value).replace(p.hans, value);
    }
    out
}

/// 草稿裡還有沒填的東西（沒換掉的占位符、具體觀察的提示）
pub fn unfilled(text: &str) -> bool {
    text.contains(OBSERVATION_MARK_HANT) || text.contains(OBSERVATION_MARK_HANS) || tokens(text).iter().any(|t| known(t))
}

pub fn platform_label(platform: &str) -> &'static str {
    match platform {
        "x" => "X",
        "instagram" => "Instagram",
        "threads" => "Threads",
        "bluesky" => "Bluesky",
        "tiktok" => "TikTok",
        "youtube" => "YouTube",
        "twitch" => "Twitch",
        "facebook" => "Facebook",
        "pixiv" => "pixiv",
        "fanbox" => "pixivFANBOX",
        "fantia" => "Fantia",
        "patreon" => "Patreon",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_requires_optout_and_sender() {
        let c = check(Some("你好"), "{稱呼} 你好 {退訂連結}");
        assert_eq!(c.missing, vec!["sender_info"]);
        assert!(!c.ok);
        let c = check(Some("你好"), "{称呼} {发件人信息} {退订链接}");
        assert!(c.ok, "{c:?}");
        let c = check(Some("{名字}"), "{寄件者資訊} {退訂連結} {abc}");
        assert_eq!(c.unknown, vec!["{abc}".to_string(), "{名字}".to_string()]);
    }

    #[test]
    fn render_and_unfilled() {
        let v = Values {
            name: "小明",
            handle: "@ming",
            platform: "X",
            recruiter: "阿華",
            signature: "某某團隊",
            sender_info: "某某團隊 hello@example.net",
            optout_url: "https://optout.example.net/u/abc",
            hans: false,
        };
        let out = render("{稱呼}，{具體觀察}\n{寄件者資訊}\n{退訂連結}", &v);
        assert_eq!(out, "小明，【請寫具體觀察】\n某某團隊 hello@example.net\nhttps://optout.example.net/u/abc");
        assert!(unfilled(&out));
        assert!(!unfilled(&out.replace(OBSERVATION_MARK_HANT, "你的畫很棒")));
        assert!(unfilled("還有 {稱呼}"));
        assert!(!unfilled("JSON 範例 {\"a\":1}"));
        assert_eq!(tokens("a {b} {c d} {e"), vec!["{b}".to_string(), "{c d}".to_string()]);
    }
}
