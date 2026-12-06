//! 聯絡方式與帳號的正規化（《匯入格式標準》第 8 節）。匯入、手動新增、不再聯絡名單都用這裡。

use crate::crypto::ident_hash;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Contact {
    /// 正規化後的類型（Telegram 群組邀請會改成 other）
    pub kind: String,
    pub label: Option<String>,
    pub value_norm: String,
    /// Discord 邀請碼：可能過期
    pub maybe_expired: bool,
}

impl Contact {
    /// 雜湊用的字串（類型＋值；other 再加上標籤）
    pub fn identifier(&self) -> String {
        match self.kind.as_str() {
            "other" => format!("other:{}:{}", self.label.as_deref().unwrap_or("").trim().to_lowercase(), self.value_norm),
            k => format!("{k}:{}", self.value_norm),
        }
    }
    pub fn hash(&self) -> String {
        ident_hash(&self.identifier())
    }
}

fn strip_ws(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// 去掉 http(s)://、www.，回傳「網域/路徑」（小寫網域）
fn strip_prefix_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let head = s.get(..prefix.len())?;
    if head.eq_ignore_ascii_case(prefix) { Some(&s[prefix.len()..]) } else { None }
}

fn url_rest(s: &str) -> Option<(String, String)> {
    let t = s.trim();
    let body = strip_prefix_ci(t, "https://").or_else(|| strip_prefix_ci(t, "http://")).unwrap_or(t);
    let mut it = body.splitn(2, '/');
    let host = it.next()?.to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    if !host.contains('.') {
        return None;
    }
    Some((host, it.next().unwrap_or("").to_string()))
}

fn first_segment(path: &str) -> &str {
    path.split(['/', '?', '#']).find(|x| !x.is_empty()).unwrap_or("")
}

pub fn normalize_email(raw: &str) -> Option<String> {
    let t = raw.trim();
    let t = match t.get(..7) {
        Some(head) if head.eq_ignore_ascii_case("mailto:") => &t[7..],
        _ => t,
    };
    let t = t.split('?').next().unwrap_or("");
    let t = t.trim().to_lowercase();
    if t.is_empty() || t.chars().any(char::is_whitespace) {
        return None;
    }
    let mut parts = t.split('@');
    let (local, domain) = (parts.next()?, parts.next()?);
    if parts.next().is_some() || local.is_empty() || local.len() > 64 || domain.len() > 253 {
        return None;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 {
        return None;
    }
    for l in &labels {
        if l.is_empty() || l.starts_with('-') || l.ends_with('-') || !l.chars().all(|c| c.is_alphanumeric() || c == '-') {
            return None;
        }
    }
    let tld = labels[labels.len() - 1];
    if tld.chars().count() < 2 || tld.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(t)
}

fn username_ok(s: &str, min: usize, max: usize) -> bool {
    let n = s.chars().count();
    n >= min && n <= max && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
}

/// 正規化一個聯絡方式。值無效時回傳 None（E030）
pub fn normalize_contact(kind: &str, label: Option<&str>, raw: &str) -> Option<Contact> {
    let mk = |k: &str, v: String, label: Option<String>, exp: bool| Some(Contact { kind: k.to_string(), label, value_norm: v, maybe_expired: exp });
    match kind {
        "email" => normalize_email(raw).and_then(|v| mk("email", v, None, false)),
        "telegram" => {
            let t = raw.trim();
            if let Some((host, path)) = url_rest(t) {
                if host != "t.me" && host != "telegram.me" && host != "telegram.dog" {
                    return None;
                }
                let seg = first_segment(&path);
                // 群組邀請連結不算無效，改記成 other
                if seg.eq_ignore_ascii_case("joinchat") || seg.starts_with('+') {
                    let v = format!("t.me/{}", path.trim_end_matches('/'));
                    return mk("other", v.to_lowercase(), Some("Telegram 群組".to_string()), true);
                }
                let user = seg.trim_start_matches('@').to_lowercase();
                if username_ok(&user, 3, 64) { mk("telegram", user, None, false) } else { None }
            } else {
                let user = strip_ws(t).trim_start_matches('@').to_lowercase();
                if username_ok(&user, 3, 64) { mk("telegram", user, None, false) } else { None }
            }
        }
        "line" => {
            let t = raw.trim();
            let id = if let Some((host, path)) = url_rest(t) {
                if !host.ends_with("line.me") && !host.ends_with("line.naver.jp") {
                    return None;
                }
                // line.me/ti/p/~id、line.me/R/ti/p/@id
                let lower_path = path.to_ascii_lowercase();
                let pos = lower_path.find("/p/").map(|i| i + 3).or_else(|| lower_path.strip_prefix("p/").map(|_| 2))?;
                first_segment(&path[pos..]).to_string()
            } else {
                strip_ws(t)
            };
            let id = id.trim_start_matches('~').to_lowercase();
            let bare = id.trim_start_matches('@');
            if bare.is_empty() || bare.chars().count() > 64 || !bare.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
                return None;
            }
            mk("line", id, None, false)
        }
        "whatsapp" => {
            let t = raw.trim();
            let digits_src = if let Some((host, path)) = url_rest(t) {
                if host == "wa.me" {
                    first_segment(&path).to_string()
                } else if host.ends_with("whatsapp.com") {
                    path.split(['?', '&']).find_map(|kv| kv.strip_prefix("phone=")).unwrap_or("").to_string()
                } else {
                    return None;
                }
            } else {
                t.to_string()
            };
            let digits: String = digits_src.chars().filter(|c| c.is_ascii_digit()).collect();
            let digits = digits.trim_start_matches("00").to_string();
            if !(8..=15).contains(&digits.len()) || digits.starts_with('0') {
                return None;
            }
            mk("whatsapp", format!("+{digits}"), None, false)
        }
        "discord" => {
            let t = raw.trim();
            if let Some((host, path)) = url_rest(t) {
                let code = if host == "discord.gg" {
                    first_segment(&path).to_string()
                } else if host.ends_with("discord.com") || host.ends_with("discordapp.com") {
                    let p = path.trim_start_matches('/');
                    let p = p.strip_prefix("invite/").unwrap_or("");
                    first_segment(p).to_string()
                } else {
                    return None;
                };
                if code.is_empty() {
                    return None;
                }
                return mk("discord", format!("invite:{code}"), None, true);
            }
            let v = strip_ws(t).trim_start_matches('@').to_lowercase();
            if v.is_empty() { None } else { mk("discord", v, None, false) }
        }
        "wechat" | "signal" => {
            let v = strip_ws(raw).to_lowercase();
            if v.is_empty() { None } else { mk(kind, v, None, false) }
        }
        "other" => {
            let v = strip_ws(raw).to_lowercase();
            let label = label.map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
            if v.is_empty() || label.is_none() { None } else { mk("other", v, label, false) }
        }
        _ => None,
    }
}

/// 平台的比對鍵：平台代碼；other 是「other:名稱小寫」
pub fn platform_key(platform: &str, platform_name: Option<&str>) -> String {
    if platform == "other" {
        format!("other:{}", platform_name.unwrap_or("").trim().to_lowercase())
    } else {
        platform.to_string()
    }
}

/// 帳號名稱：去掉開頭的 @
pub fn clean_handle(handle: &str) -> String {
    handle.trim().trim_start_matches('@').to_string()
}

pub fn account_id_hash(platform_key: &str, user_id: &str) -> String {
    ident_hash(&format!("acct:{platform_key}:id:{}", user_id.trim()))
}

pub fn account_handle_hash(platform_key: &str, handle_lower: &str) -> String {
    ident_hash(&format!("acct:{platform_key}:h:{handle_lower}"))
}

/// 不再聯絡名單上顯示的類型
pub fn account_type(platform: &str) -> String {
    format!("account:{platform}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(kind: &str, raw: &str) -> Option<(String, String)> {
        normalize_contact(kind, Some("KakaoTalk"), raw).map(|c| (c.kind, c.value_norm))
    }

    #[test]
    fn email() {
        assert_eq!(n("email", " MailTo:Biz@Example.COM "), Some(("email".into(), "biz@example.com".into())));
        assert_eq!(n("email", "mailto:a.b+c@ex.co?subject=hi"), Some(("email".into(), "a.b+c@ex.co".into())));
        assert_eq!(n("email", "biz@@example.com"), None);
        assert_eq!(n("email", "no-at.example.com"), None);
        assert_eq!(n("email", "a b@example.com"), None);
        assert_eq!(n("email", "a@localhost"), None);
        assert_eq!(n("email", "a@-bad.com"), None);
        assert_eq!(n("email", "a@例子.台灣"), Some(("email".into(), "a@例子.台灣".into())));
    }

    #[test]
    fn telegram() {
        assert_eq!(n("telegram", "https://t.me/Example_Creator"), Some(("telegram".into(), "example_creator".into())));
        assert_eq!(n("telegram", "@Example_Creator"), Some(("telegram".into(), "example_creator".into())));
        assert_eq!(n("telegram", "t.me/example_creator/"), Some(("telegram".into(), "example_creator".into())));
        let g = normalize_contact("telegram", None, "https://t.me/+AbCdEf123").unwrap();
        assert_eq!((g.kind.as_str(), g.label.as_deref()), ("other", Some("Telegram 群組")));
        assert_eq!(n("telegram", "https://t.me/joinchat/XYZ").map(|x| x.0), Some("other".into()));
        assert_eq!(n("telegram", "https://example.com/abc"), None);
        assert_eq!(n("telegram", "@a b"), None);
        assert_eq!(n("telegram", "@abc def"), Some(("telegram".into(), "abcdef".into())));
    }

    #[test]
    fn line() {
        assert_eq!(n("line", "https://line.me/ti/p/~Creator.01"), Some(("line".into(), "creator.01".into())));
        assert_eq!(n("line", "https://line.me/R/ti/p/@shop123"), Some(("line".into(), "@shop123".into())));
        assert_eq!(n("line", "@shop123"), Some(("line".into(), "@shop123".into())));
        assert_eq!(n("line", "https://line.me/ti/p/"), None);
        assert_eq!(n("line", "https://line.me/en/"), None);
    }

    #[test]
    fn whatsapp() {
        assert_eq!(n("whatsapp", "https://wa.me/886912345678"), Some(("whatsapp".into(), "+886912345678".into())));
        assert_eq!(n("whatsapp", "+886 912-345-678"), Some(("whatsapp".into(), "+886912345678".into())));
        assert_eq!(n("whatsapp", "https://api.whatsapp.com/send?phone=886912345678"), Some(("whatsapp".into(), "+886912345678".into())));
        assert_eq!(n("whatsapp", "12345"), None);
        assert_eq!(n("whatsapp", "+1234567890123456"), None);
    }

    #[test]
    fn discord_and_others() {
        let d = normalize_contact("discord", None, "https://discord.gg/AbCd").unwrap();
        assert_eq!((d.value_norm.as_str(), d.maybe_expired), ("invite:AbCd", true));
        assert_eq!(n("discord", "Creator#0001"), Some(("discord".into(), "creator#0001".into())));
        assert_eq!(n("discord", "   "), None);
        assert_eq!(n("wechat", " WX_id 01 "), Some(("wechat".into(), "wx_id01".into())));
        assert_eq!(n("other", " Kakao ID "), Some(("other".into(), "kakaoid".into())));
        assert_eq!(normalize_contact("other", None, "x"), None);
        assert_eq!(n("fax", "123"), None);
    }

    #[test]
    fn identifiers() {
        let a = normalize_contact("email", None, "Biz@Example.com").unwrap();
        let b = normalize_contact("email", None, "mailto:biz@example.com").unwrap();
        assert_eq!(a.hash(), b.hash());
        let o = normalize_contact("other", Some("KakaoTalk"), "abc").unwrap();
        assert_eq!(o.identifier(), "other:kakaotalk:abc");
        assert_eq!(platform_key("other", Some(" Plurk ")), "other:plurk");
        assert_eq!(platform_key("x", None), "x");
        assert_eq!(clean_handle("@Example"), "Example");
        assert_ne!(account_id_hash("x", "1"), account_handle_hash("x", "1"));
    }
}
