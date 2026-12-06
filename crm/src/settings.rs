//! 設定（API.md 第 11 節）。資料庫只存管理員改過的鍵，其他用這裡的預設值。

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::normalize;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub follow_up_days: i64,
    pub max_follow_ups: i64,
    pub cooldown_days: i64,
    pub no_response_days: i64,
    pub retention_raw_days: i64,
    pub import_max_records: i64,
    pub import_max_mb: i64,
    pub import_error_ratio: f64,
    pub dnc_lift_second_admin: bool,
    pub send_cap_per_user: i64,
    pub send_cap_team: i64,
    pub pause_bounce_count: i64,
    pub pause_window: i64,
    pub pause_on_complaint: bool,
    pub sender_address: String,
    pub sender_name: String,
    pub sender_info: String,
    pub ip_allowlist: String,
    pub tz_offset_minutes: i64,
    pub idle_timeout_minutes: i64,
    pub session_max_hours: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            follow_up_days: 5,
            max_follow_ups: 2,
            cooldown_days: 90,
            no_response_days: 14,
            retention_raw_days: 90,
            import_max_records: 10000,
            import_max_mb: 25,
            import_error_ratio: 0.2,
            dnc_lift_second_admin: true,
            send_cap_per_user: 20,
            send_cap_team: 60,
            pause_bounce_count: 2,
            pause_window: 100,
            pause_on_complaint: true,
            sender_address: "hello@example.net".into(),
            sender_name: String::new(),
            sender_info: String::new(),
            ip_allowlist: String::new(),
            tz_offset_minutes: 480,
            idle_timeout_minutes: 30,
            session_max_hours: 12,
        }
    }
}

/// 寄件網域：寄件地址一定要在這底下
pub const SENDER_DOMAIN: &str = "example.net";

impl Settings {
    /// 從資料庫讀出的鍵值（JSON 文字）蓋過預設值；壞掉的鍵忽略
    pub fn from_pairs(pairs: &[(String, String)]) -> Settings {
        let mut base = serde_json::to_value(Settings::default()).unwrap_or(Value::Null);
        if let Value::Object(m) = &mut base {
            for (k, raw) in pairs {
                if !m.contains_key(k) {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(raw) {
                    if validate(k, &v).is_ok() {
                        m.insert(k.clone(), v);
                    }
                }
            }
        }
        serde_json::from_value(base).unwrap_or_default()
    }

    pub fn sender_ready(&self) -> bool {
        !self.sender_name.trim().is_empty() && !self.sender_info.trim().is_empty() && sender_address_ok(&self.sender_address)
    }

    pub fn as_map(&self) -> Map<String, Value> {
        match serde_json::to_value(self) {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        }
    }

    /// 「今天」從幾點開始（依設定的時區）
    pub fn day_start(&self, now: i64) -> i64 {
        let off = self.tz_offset_minutes * 60_000;
        ((now + off).div_euclid(86_400_000)) * 86_400_000 - off
    }
}

pub fn sender_address_ok(addr: &str) -> bool {
    match normalize::normalize_email(addr) {
        Some(n) => n.ends_with(&format!("@{SENDER_DOMAIN}")),
        None => false,
    }
}

fn int_in(v: &Value, lo: i64, hi: i64) -> Result<(), String> {
    match v.as_i64() {
        Some(x) if x >= lo && x <= hi => Ok(()),
        _ => Err(format!("要是 {lo}～{hi} 的整數")),
    }
}

fn text_max(v: &Value, max: usize) -> Result<(), String> {
    match v.as_str() {
        Some(s) if s.chars().count() <= max => Ok(()),
        _ => Err(format!("要是 {max} 字以內的文字")),
    }
}

/// 檢查一個 IP 白名單項目（單一 IP，或 IPv4 的 CIDR）
pub fn ip_entry_ok(e: &str) -> bool {
    let (ip, bits) = match e.split_once('/') {
        Some((a, b)) => (a, Some(b)),
        None => (e, None),
    };
    if let Some(b) = bits {
        let Ok(n) = b.parse::<u8>() else { return false };
        return n <= 32 && parse_v4(ip).is_some();
    }
    parse_v4(ip).is_some() || (ip.contains(':') && ip.chars().all(|c| c.is_ascii_hexdigit() || c == ':'))
}

fn parse_v4(s: &str) -> Option<u32> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut out = 0u32;
    for p in parts {
        let n: u8 = p.parse().ok()?;
        out = (out << 8) | n as u32;
    }
    Some(out)
}

/// 這個 IP 在不在白名單（空的白名單＝不限制）
pub fn ip_allowed(list: &str, ip: &str) -> bool {
    let entries: Vec<&str> = list.split([',', '\n', ' ']).map(str::trim).filter(|x| !x.is_empty()).collect();
    if entries.is_empty() {
        return true;
    }
    let ip = ip.trim();
    for e in entries {
        if let Some((net, bits)) = e.split_once('/') {
            if let (Some(n), Ok(b), Some(x)) = (parse_v4(net), bits.parse::<u32>(), parse_v4(ip)) {
                let mask = if b == 0 { 0 } else { u32::MAX << (32 - b.min(32)) };
                if n & mask == x & mask {
                    return true;
                }
            }
        } else if e.eq_ignore_ascii_case(ip) {
            return true;
        }
    }
    false
}

/// 檢查一個鍵的值；錯了回傳說明
pub fn validate(key: &str, v: &Value) -> Result<(), String> {
    match key {
        "follow_up_days" => int_in(v, 1, 60),
        "max_follow_ups" => int_in(v, 0, 5),
        "cooldown_days" => int_in(v, 0, 3650),
        "no_response_days" => int_in(v, 1, 365),
        "retention_raw_days" => int_in(v, 7, 3650),
        "import_max_records" => int_in(v, 1, 10000),
        "import_max_mb" => int_in(v, 1, 25),
        "import_error_ratio" => match v.as_f64() {
            Some(x) if (0.0..=1.0).contains(&x) => Ok(()),
            _ => Err("要是 0～1 的數字".into()),
        },
        "dnc_lift_second_admin" | "pause_on_complaint" => {
            if v.is_boolean() {
                Ok(())
            } else {
                Err("要是 true 或 false".into())
            }
        }
        "send_cap_per_user" => int_in(v, 0, 500),
        "send_cap_team" => int_in(v, 0, 1000),
        "pause_bounce_count" => int_in(v, 1, 100),
        "pause_window" => int_in(v, 10, 1000),
        "sender_address" => match v.as_str() {
            Some(s) if sender_address_ok(s) => Ok(()),
            _ => Err(format!("要是 @{SENDER_DOMAIN} 底下的地址")),
        },
        "sender_name" => text_max(v, 60),
        "sender_info" => text_max(v, 500),
        "ip_allowlist" => {
            text_max(v, 2000)?;
            let s = v.as_str().unwrap_or("");
            let bad: Vec<&str> = s.split([',', '\n', ' ']).map(str::trim).filter(|x| !x.is_empty() && !ip_entry_ok(x)).collect();
            if bad.is_empty() {
                Ok(())
            } else {
                Err(format!("看不懂的 IP：{}", bad.join("、")))
            }
        }
        "tz_offset_minutes" => int_in(v, -720, 840),
        "idle_timeout_minutes" => int_in(v, 5, 1440),
        "session_max_hours" => int_in(v, 1, 72),
        _ => Err("沒有這個設定".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_and_overrides() {
        let s = Settings::from_pairs(&[
            ("follow_up_days".into(), "7".into()),
            ("send_cap_team".into(), "\"x\"".into()),
            ("nope".into(), "1".into()),
        ]);
        assert_eq!(s.follow_up_days, 7);
        assert_eq!(s.send_cap_team, 60);
        assert!(!s.sender_ready());
        assert!(validate("sender_address", &json!("hello@example.net")).is_ok());
        assert!(validate("sender_address", &json!("hello@example.com")).is_err());
        assert!(validate("import_max_records", &json!(20000)).is_err());
    }

    #[test]
    fn ip_list() {
        assert!(ip_allowed("", "1.2.3.4"));
        assert!(ip_allowed("1.2.3.4, 10.0.0.0/8", "10.9.8.7"));
        assert!(!ip_allowed("1.2.3.4", "1.2.3.5"));
        assert!(ip_allowed("2001:db8::1", "2001:DB8::1"));
        assert!(validate("ip_allowlist", &json!("1.2.3.4, 10.0.0.0/8")).is_ok());
        assert!(validate("ip_allowlist", &json!("abc")).is_err());
    }

    #[test]
    fn day_start_utc8() {
        let s = Settings::default();
        // 2026-12-03T15:59:59Z = 台灣 23:59:59 → 當天 00:00 台灣 = 2026-12-02T16:00:00Z
        let now = 1_796_313_599_000;
        assert_eq!(s.day_start(now), 1_796_227_200_000);
    }
}
