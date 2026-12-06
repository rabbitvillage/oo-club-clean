//! 匯入（《匯入格式標準》creator-leads 1.x）：整個檔的檢查、每一筆的檢查與正規化、檔內去重，
//! 以及對照名單現況的「計畫」（新增／更新／不變／略過／排除）。
//! 純函式：要查資料庫的東西由呼叫端查好放進 `Lookup`（預覽與提交共用同一套計畫）。

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;
use serde_json::value::RawValue;
use serde_json::{Map, Value, json};

use crate::codes;
use crate::crypto;
use crate::normalize::{self, Contact};

/// 代碼表：和《匯入格式標準》第 9.2 節一字不差（meta-tests/risk/crm-rules.mjs 會比對）
pub const CODES: &[(&str, &str)] = &[
    ("E001", "不是 UTF-8，或不是合法的 JSON"),
    ("E002", "`format` 不是 `creator-leads`，或 `format_version` 的大版本不是 1"),
    ("E003", "`record_count` 和實際筆數不一樣（檔案可能被截斷）"),
    ("E004", "超過 10,000 筆或 25 MB"),
    ("E005", "`batch_id` 已經用過，但內容不一樣"),
    ("E006", "最外層或 `batch` 缺欄位、格式不對"),
    ("E009", "錯誤的筆數超過 20%"),
    ("E010", "缺少必填欄位"),
    ("E011", "型別或格式不對：超出範圍、時間格式、時間晚於上傳時間、網址、超過長度、`extra` 超過 4 KB、出現不准放的欄位"),
    ("E012", "平台代碼不在第 7.1 節的表上"),
    ("E013", "帳號編號或帳號名稱不符合該平台的格式（例如 X 的 `user_id` 不是數字）"),
    ("E020", "同一個帳號在這個檔裡出現兩次（留蒐集時間較新的那一筆）"),
    ("E021", "`record_key` 在這個檔裡重複"),
    ("E030", "聯絡方式無法正規化或無效"),
    ("W001", "有不認得的欄位：已放進 `extra`（疑似未成年的那種直接丟掉）"),
    ("W010", "帳號改名了"),
    ("W020", "聯絡方式已經屬於名單上另一個人：兩邊都標「疑似重複」"),
    ("W021", "這一筆的幾個帳號，在名單上分屬不同的人：都標「疑似重複」"),
    ("W030", "命中不再聯絡：整筆略過，什麼都沒存"),
    ("W040", "疑似未成年：已排除，只留帳號的雜湊"),
    ("W041", "疑似未成年的這一筆帶了不准帶的資料：已丟掉，請修蒐集程式"),
    ("W050", "資料比名單上現有的舊：整筆略過"),
    ("W060", "沒有 `user_id`，靠帳號名稱對上名單裡的人：已更新，標「待人工確認」"),
    ("W070", "這一批已經匯入過（同一個 `batch_id`、同樣內容）：每一筆都會是「不變」"),
];

/// CRM 認得的最新小版本（1.0）
pub const KNOWN_MINOR: u32 = 0;
const EXTRA_MAX_BYTES: usize = 4096;
const FUTURE_TOLERANCE_MS: i64 = 3_600_000;

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_records: usize,
    pub max_bytes: usize,
    pub error_ratio: f64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_records: 10_000, max_bytes: 25 * 1024 * 1024, error_ratio: 0.2 }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Issue {
    pub row: Option<usize>,
    pub record_key: Option<String>,
    pub pointer: String,
    pub level: &'static str,
    pub code: &'static str,
    pub message: String,
    pub params: Value,
}

#[derive(Debug, Clone)]
pub struct BatchError {
    pub code: &'static str,
    pub message: String,
    /// 整批不收時附上的逐筆錯誤（E009：讓蒐集程式知道是哪幾筆錯；最多 REJECT_ISSUES_MAX 筆）
    pub issues: Vec<Issue>,
}

/// 整批不收的報告最多附幾筆逐筆錯誤
pub const REJECT_ISSUES_MAX: usize = 200;

fn batch_err(code: &'static str, message: impl Into<String>) -> BatchError {
    BatchError { code, message: message.into(), issues: vec![] }
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchInfo {
    pub batch_id: String,
    pub format_version: String,
    #[serde(skip)]
    pub minor: u32,
    pub collector: String,
    pub collector_version: String,
    pub generated_at: i64,
    pub record_count: usize,
    pub campaign: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub platform: String,
    pub platform_name: Option<String>,
    pub platform_key: String,
    pub user_id: Option<String>,
    pub handle: String,
    pub handle_lower: String,
    pub profile_url: Option<String>,
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub followers_count: Option<i64>,
    pub following_count: Option<i64>,
    pub posts_count: Option<i64>,
    pub account_created_at: Option<i64>,
}

impl Account {
    pub fn id_hash(&self) -> Option<String> {
        self.user_id.as_ref().map(|u| normalize::account_id_hash(&self.platform_key, u))
    }
    pub fn handle_hash(&self) -> String {
        normalize::account_handle_hash(&self.platform_key, &self.handle_lower)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContactIn {
    pub contact: Contact,
    pub raw: String,
    pub source: Option<String>,
    pub source_url: String,
    pub for_business: bool,
    pub hash: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub collected_at: i64,
    pub accounts: Vec<Account>,
    pub language: Option<String>,
    pub region_hint: Option<String>,
    pub topics: Vec<String>,
    pub link_pages: Vec<String>,
    pub contacts: Vec<ContactIn>,
    pub tier: Option<String>,
    pub score: Option<f64>,
    pub score_breakdown: Option<Map<String, Value>>,
    pub reason_codes: Vec<String>,
    pub evidence: Vec<Value>,
    pub extra: Option<Map<String, Value>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MinorAccount {
    pub platform_key: String,
    pub user_id: Option<String>,
    pub handle_lower: Option<String>,
}

impl MinorAccount {
    pub fn hashes(&self) -> Vec<String> {
        let mut out = vec![];
        if let Some(u) = &self.user_id {
            out.push(normalize::account_id_hash(&self.platform_key, u));
        }
        if let Some(h) = &self.handle_lower {
            out.push(normalize::account_handle_hash(&self.platform_key, h));
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Minor {
    pub collected_at: Option<i64>,
    pub accounts: Vec<MinorAccount>,
}

impl Minor {
    pub fn hashes(&self) -> Vec<String> {
        let mut v: Vec<String> = self.accounts.iter().flat_map(|a| a.hashes()).collect();
        v.sort();
        v.dedup();
        v
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Data {
    Candidate(Box<Candidate>),
    Minor(Minor),
    /// 有錯，不收
    Invalid,
}

#[derive(Debug, Clone)]
pub struct Row {
    pub row: usize,
    pub record_key: Option<String>,
    pub kind: Option<String>,
    pub issues: Vec<Issue>,
    pub data: Data,
    /// 這一筆的原文（疑似未成年是 None）
    pub raw: Option<String>,
}

impl Row {
    pub fn has_error(&self) -> bool {
        self.issues.iter().any(|i| i.level == "error") && !matches!(self.data, Data::Minor(_))
    }
}

#[derive(Debug, Clone)]
pub struct ParsedFile {
    pub batch: BatchInfo,
    pub content_hash: String,
    pub rows: Vec<Row>,
    pub batch_issues: Vec<Issue>,
}

// ───── 時間 ─────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        _ => 28,
    }
}

/// ISO 8601（一定要帶時區）→ 毫秒。格式照標準第 10 節的 datetime
pub fn parse_datetime(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let num = |a: usize, z: usize| -> Option<i64> {
        let t = s.get(a..z)?;
        if t.bytes().all(|c| c.is_ascii_digit()) { t.parse().ok() } else { None }
    };
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let mut i = 19;
    let mut ms = 0i64;
    if b.get(i) == Some(&b'.') {
        let start = i + 1;
        let mut j = start;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == start {
            return None;
        }
        let f3: String = s[start..j].chars().chain("000".chars()).take(3).collect();
        ms = f3.parse().ok()?;
        i = j;
    }
    let off_min = match b.get(i) {
        Some(b'Z') if i + 1 == b.len() => 0,
        Some(c @ (b'+' | b'-')) if i + 6 == b.len() && b[i + 3] == b':' => {
            let (oh, om) = (num(i + 1, i + 3)?, num(i + 4, i + 6)?);
            if oh > 23 || om > 59 {
                return None;
            }
            if *c == b'+' { oh * 60 + om } else { -(oh * 60 + om) }
        }
        _ => return None,
    };
    if !(1..=12).contains(&mo) || d < 1 || d > days_in_month(y, mo) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    Some((days_from_civil(y, mo, d) * 86_400 + h * 3_600 + mi * 60 + se.min(59)) * 1_000 + ms - off_min * 60_000)
}

fn url_ok(s: &str) -> bool {
    // 標準第 10 節的樣式：^https?://[^\s]+$，最多 500 字
    match s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")) {
        Some(rest) => !rest.is_empty() && !s.chars().any(char::is_whitespace) && clen(s) <= 500,
        None => false,
    }
}

fn re_record_key(s: &str) -> bool {
    let n = s.len();
    (1..=64).contains(&n)
        && s.bytes().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
        && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn re_batch_id(s: &str) -> bool {
    let n = s.len();
    (3..=100).contains(&n)
        && s.bytes().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
        && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn re_collector(s: &str) -> bool {
    let n = s.len();
    (2..=40).contains(&n)
        && s.bytes().next().map(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).unwrap_or(false)
        && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn re_handle_general(s: &str) -> bool {
    let body = s.strip_prefix('@').unwrap_or(s);
    let n = body.chars().count();
    (1..=100).contains(&n) && !body.chars().any(|c| c == '@' || c == '/' || c.is_whitespace())
}

fn re_handle_x(s: &str) -> bool {
    let body = s.strip_prefix('@').unwrap_or(s);
    (1..=15).contains(&body.len()) && body.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

fn re_x_user_id(s: &str) -> bool {
    (1..=20).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_digit())
}

fn re_reason_code(s: &str) -> bool {
    (1..=50).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

fn clen(s: &str) -> usize {
    s.chars().count()
}

// ───── 每一筆的檢查 ─────

struct V {
    row: usize,
    key: Option<String>,
    base: String,
    issues: Vec<Issue>,
    newer: bool,
    moved: Map<String, Value>,
}

impl V {
    fn push(&mut self, level: &'static str, code: &'static str, ptr: &str, message: String, params: Value) {
        self.issues.push(Issue {
            row: Some(self.row),
            record_key: self.key.clone(),
            pointer: format!("{}{}", self.base, ptr),
            level,
            code,
            message,
            params,
        });
    }
    fn err(&mut self, code: &'static str, ptr: &str, message: impl Into<String>) {
        self.push("error", code, ptr, message.into(), json!({ "field": ptr }));
    }
    fn warn(&mut self, code: &'static str, ptr: &str, message: impl Into<String>) {
        self.push("warning", code, ptr, message.into(), json!({ "field": ptr }));
    }
    fn errors(&self) -> usize {
        self.issues.iter().filter(|i| i.level == "error").count()
    }
    /// 不認得的欄位：新的小版本 → W001 放進 extra；同版本 → E011
    fn unknown(&mut self, ptr: &str, name: &str, value: &Value) {
        if self.newer {
            self.moved.insert(format!("{ptr}/{name}"), value.clone());
            self.warn("W001", &format!("{ptr}/{name}"), format!("不認得的欄位「{name}」，已放進 extra"));
        } else {
            self.err("E011", &format!("{ptr}/{name}"), format!("出現不准放的欄位「{name}」"));
        }
    }
}

/// 取字串欄位：沒有 → None；有但不是字串 → 記 E011
fn opt_str<'a>(v: &mut V, m: &'a Map<String, Value>, ptr: &str, name: &str, min: usize, max: usize) -> Option<&'a str> {
    match m.get(name) {
        None => None,
        Some(Value::String(s)) => {
            let n = clen(s);
            if n < min || n > max {
                v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」長度要在 {min}～{max} 字之間"));
                None
            } else {
                Some(s.as_str())
            }
        }
        Some(_) => {
            v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」要是文字"));
            None
        }
    }
}

fn opt_count(v: &mut V, m: &Map<String, Value>, ptr: &str, name: &str) -> Option<i64> {
    match m.get(name) {
        None => None,
        Some(Value::Number(n)) if n.as_i64().map(|x| x >= 0).unwrap_or(false) => n.as_i64(),
        Some(_) => {
            v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」要是 0 以上的整數"));
            None
        }
    }
}

fn opt_time(v: &mut V, m: &Map<String, Value>, ptr: &str, name: &str) -> Option<i64> {
    match m.get(name) {
        None => None,
        Some(Value::String(s)) => match parse_datetime(s) {
            Some(t) => Some(t),
            None => {
                v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」的時間格式不對（要 ISO 8601 並帶時區）"));
                None
            }
        },
        Some(_) => {
            v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」要是時間文字"));
            None
        }
    }
}

fn str_list(v: &mut V, m: &Map<String, Value>, ptr: &str, name: &str, max_items: usize, check: impl Fn(&str) -> bool, what: &str) -> Vec<String> {
    match m.get(name) {
        None => vec![],
        Some(Value::Array(a)) => {
            if a.len() > max_items {
                v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」最多 {max_items} 個"));
                return vec![];
            }
            let mut out = vec![];
            for (i, x) in a.iter().enumerate() {
                match x.as_str() {
                    Some(s) if check(s) => out.push(s.to_string()),
                    _ => v.err("E011", &format!("{ptr}/{name}/{i}"), format!("「{name}」第 {} 個不對：{what}", i + 1)),
                }
            }
            out
        }
        Some(_) => {
            v.err("E011", &format!("{ptr}/{name}"), format!("「{name}」要是陣列"));
            vec![]
        }
    }
}

const CANDIDATE_KEYS: &[&str] = &[
    "record_key", "kind", "collected_at", "accounts", "language", "region_hint", "topics", "link_pages", "contacts",
    "tier", "score", "score_breakdown", "reason_codes", "evidence", "extra",
];
const ACCOUNT_KEYS: &[&str] = &[
    "platform", "platform_name", "user_id", "handle", "profile_url", "display_name", "bio", "followers_count",
    "following_count", "posts_count", "account_created_at",
];
const CONTACT_KEYS: &[&str] = &["type", "label", "value", "source", "source_url", "for_business"];
const EVIDENCE_KEYS: &[&str] = &["url", "note"];
const MINOR_KEYS: &[&str] = &["record_key", "kind", "collected_at", "accounts", "minor_reason_codes"];
const MINOR_ACCOUNT_KEYS: &[&str] = &["platform", "platform_name", "user_id", "handle"];
const CONTACT_SOURCES: &[&str] = &["bio", "link_page", "pinned_post", "post", "other"];

fn check_account(v: &mut V, m: &Map<String, Value>, ptr: &str) -> Option<Account> {
    let before = v.errors();
    for (k, val) in m {
        if !ACCOUNT_KEYS.contains(&k.as_str()) {
            v.unknown(ptr, k, val);
        }
    }
    let platform = match m.get("platform") {
        None => {
            v.err("E010", &format!("{ptr}/platform"), "帳號缺少 platform");
            None
        }
        Some(Value::String(p)) if codes::PLATFORMS.contains(&p.as_str()) => Some(p.clone()),
        Some(Value::String(p)) => {
            v.err("E012", &format!("{ptr}/platform"), format!("平台代碼「{p}」不在表上"));
            None
        }
        Some(_) => {
            v.err("E012", &format!("{ptr}/platform"), "平台代碼要是文字");
            None
        }
    };
    let platform_name = opt_str(v, m, ptr, "platform_name", 1, 50).map(str::to_string);
    if platform.as_deref() == Some("other") && platform_name.is_none() && !m.contains_key("platform_name") {
        v.err("E010", &format!("{ptr}/platform_name"), "平台是 other 時要填 platform_name");
    }
    let is_x = platform.as_deref() == Some("x");
    let user_id = match m.get("user_id") {
        None => {
            if is_x {
                v.err("E010", &format!("{ptr}/user_id"), "X 帳號缺少 user_id");
            }
            None
        }
        Some(Value::String(u)) => {
            if clen(u) < 1 || clen(u) > 100 {
                v.err("E011", &format!("{ptr}/user_id"), "user_id 長度要在 1～100 字之間");
                None
            } else if is_x && !re_x_user_id(u) {
                v.err("E013", &format!("{ptr}/user_id"), "X 的 user_id 要是 1～20 位數字");
                None
            } else {
                Some(u.clone())
            }
        }
        Some(_) => {
            v.err("E011", &format!("{ptr}/user_id"), "user_id 一律用字串");
            None
        }
    };
    let handle = match m.get("handle") {
        None => {
            v.err("E010", &format!("{ptr}/handle"), "帳號缺少 handle");
            None
        }
        Some(Value::String(h)) => {
            if !re_handle_general(h) {
                v.err("E013", &format!("{ptr}/handle"), "帳號名稱不能有空白、/ 或中間的 @，長度 1～100 字");
                None
            } else if is_x && !re_handle_x(h) {
                v.err("E013", &format!("{ptr}/handle"), "X 的帳號名稱要是 1～15 個英數字或底線");
                None
            } else {
                Some(normalize::clean_handle(h))
            }
        }
        Some(_) => {
            v.err("E011", &format!("{ptr}/handle"), "handle 要是文字");
            None
        }
    };
    let profile_url = match m.get("profile_url") {
        None => {
            v.err("E010", &format!("{ptr}/profile_url"), "候選人的帳號要有 profile_url");
            None
        }
        Some(Value::String(u)) if url_ok(u) => Some(u.clone()),
        Some(_) => {
            v.err("E011", &format!("{ptr}/profile_url"), "profile_url 要是 http:// 或 https:// 開頭的網址（500 字內）");
            None
        }
    };
    let display_name = opt_str(v, m, ptr, "display_name", 1, 100).map(str::to_string);
    let bio = opt_str(v, m, ptr, "bio", 0, 1000).map(str::to_string);
    let followers_count = opt_count(v, m, ptr, "followers_count");
    let following_count = opt_count(v, m, ptr, "following_count");
    let posts_count = opt_count(v, m, ptr, "posts_count");
    let account_created_at = opt_time(v, m, ptr, "account_created_at");
    if v.errors() > before {
        return None;
    }
    let platform = platform?;
    let handle = handle?;
    let platform_key = normalize::platform_key(&platform, platform_name.as_deref());
    Some(Account {
        handle_lower: handle.to_lowercase(),
        platform,
        platform_name,
        platform_key,
        user_id,
        handle,
        profile_url,
        display_name,
        bio,
        followers_count,
        following_count,
        posts_count,
        account_created_at,
    })
}

fn check_contact(v: &mut V, m: &Map<String, Value>, ptr: &str) -> Option<ContactIn> {
    let before = v.errors();
    for (k, val) in m {
        if !CONTACT_KEYS.contains(&k.as_str()) {
            v.unknown(ptr, k, val);
        }
    }
    let kind = match m.get("type") {
        None => {
            v.err("E010", &format!("{ptr}/type"), "聯絡方式缺少 type");
            None
        }
        Some(Value::String(t)) if codes::CHANNEL_TYPES.contains(&t.as_str()) => Some(t.clone()),
        Some(_) => {
            v.err("E011", &format!("{ptr}/type"), "聯絡方式的 type 不在代碼表上");
            None
        }
    };
    let label = opt_str(v, m, ptr, "label", 1, 50).map(str::to_string);
    if kind.as_deref() == Some("other") && label.is_none() && !m.contains_key("label") {
        v.err("E010", &format!("{ptr}/label"), "type 是 other 時要填 label");
    }
    let value = match m.get("value") {
        None => {
            v.err("E010", &format!("{ptr}/value"), "聯絡方式缺少 value");
            None
        }
        Some(Value::String(s)) if (1..=300).contains(&clen(s)) => Some(s.clone()),
        Some(_) => {
            v.err("E011", &format!("{ptr}/value"), "value 要是 1～300 字的文字");
            None
        }
    };
    let source = match m.get("source") {
        None => None,
        Some(Value::String(s)) if CONTACT_SOURCES.contains(&s.as_str()) => Some(s.clone()),
        Some(_) => {
            v.err("E011", &format!("{ptr}/source"), "source 不在代碼表上");
            None
        }
    };
    let source_url = match m.get("source_url") {
        None => {
            v.err("E010", &format!("{ptr}/source_url"), "聯絡方式要附 source_url（在哪一頁看到的）");
            None
        }
        Some(Value::String(u)) if url_ok(u) => Some(u.clone()),
        Some(_) => {
            v.err("E011", &format!("{ptr}/source_url"), "source_url 要是 http:// 或 https:// 開頭的網址（500 字內）");
            None
        }
    };
    let for_business = match m.get("for_business") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => {
            v.err("E011", &format!("{ptr}/for_business"), "for_business 要是 true 或 false");
            false
        }
    };
    if v.errors() > before {
        return None;
    }
    let (kind, value, source_url) = (kind?, value?, source_url?);
    match normalize::normalize_contact(&kind, label.as_deref(), &value) {
        Some(contact) => {
            let hash = contact.hash();
            Some(ContactIn { contact, raw: value, source, source_url, for_business, hash })
        }
        None => {
            v.err("E030", &format!("{ptr}/value"), format!("{kind} 格式無效：{value}"));
            None
        }
    }
}

fn check_candidate(v: &mut V, m: &Map<String, Value>, now: i64) -> Option<Candidate> {
    for (k, val) in m {
        if !CANDIDATE_KEYS.contains(&k.as_str()) {
            if k == "minor_reason_codes" {
                v.err("E011", &format!("/{k}"), "候選人不能有 minor_reason_codes（疑似未成年要用 kind: suspected_minor）");
            } else {
                v.unknown("", k, val);
            }
        }
    }
    let collected_at = check_collected_at(v, m, now);
    let mut accounts = vec![];
    match m.get("accounts") {
        None => v.err("E010", "/accounts", "缺少 accounts"),
        Some(Value::Array(a)) if (1..=10).contains(&a.len()) => {
            for (i, x) in a.iter().enumerate() {
                let p = format!("/accounts/{i}");
                match x.as_object() {
                    Some(o) => {
                        if let Some(acc) = check_account(v, o, &p) {
                            accounts.push(acc);
                        }
                    }
                    None => v.err("E011", &p, "帳號要是物件"),
                }
            }
        }
        Some(_) => v.err("E011", "/accounts", "accounts 要是 1～10 個帳號的陣列"),
    }
    let language = match m.get("language") {
        None => None,
        Some(Value::String(s)) if codes::LANGUAGES.contains(&s.as_str()) => Some(s.clone()),
        Some(_) => {
            v.err("E011", "/language", "language 不在代碼表上");
            None
        }
    };
    let region_hint = opt_str(v, m, "", "region_hint", 1, 50).map(str::to_string);
    let topics = str_list(v, m, "", "topics", 10, |s| (1..=30).contains(&clen(s)), "每個 1～30 字");
    let link_pages = str_list(v, m, "", "link_pages", 10, url_ok, "要是網址");
    let mut contacts = vec![];
    match m.get("contacts") {
        None => {}
        Some(Value::Array(a)) if a.len() <= 20 => {
            for (i, x) in a.iter().enumerate() {
                let p = format!("/contacts/{i}");
                match x.as_object() {
                    Some(o) => {
                        if let Some(c) = check_contact(v, o, &p) {
                            contacts.push(c);
                        }
                    }
                    None => v.err("E011", &p, "聯絡方式要是物件"),
                }
            }
        }
        Some(_) => v.err("E011", "/contacts", "contacts 最多 20 個"),
    }
    let tier = match m.get("tier") {
        None => None,
        Some(Value::String(s)) if codes::TIERS.contains(&s.as_str()) => Some(s.clone()),
        Some(_) => {
            v.err("E011", "/tier", "tier 只能是 A、B、C");
            None
        }
    };
    let score = match m.get("score") {
        None => None,
        Some(Value::Number(n)) if n.as_f64().map(|x| (0.0..=100.0).contains(&x)).unwrap_or(false) => n.as_f64(),
        Some(_) => {
            v.err("E011", "/score", "score 要是 0～100 的數字");
            None
        }
    };
    let score_breakdown = match m.get("score_breakdown") {
        None => None,
        Some(Value::Object(o)) if o.len() <= 20 && o.values().all(Value::is_number) => Some(o.clone()),
        Some(_) => {
            v.err("E011", "/score_breakdown", "score_breakdown 最多 20 項，值都要是數字");
            None
        }
    };
    let reason_codes = str_list(v, m, "", "reason_codes", 20, re_reason_code, "小寫英數字與底線，50 字內");
    let mut evidence = vec![];
    match m.get("evidence") {
        None => {}
        Some(Value::Array(a)) if a.len() <= 10 => {
            for (i, x) in a.iter().enumerate() {
                let p = format!("/evidence/{i}");
                let Some(o) = x.as_object() else {
                    v.err("E011", &p, "佐證要是物件");
                    continue;
                };
                for (k, val) in o {
                    if !EVIDENCE_KEYS.contains(&k.as_str()) {
                        v.unknown(&p, k, val);
                    }
                }
                let url = match o.get("url") {
                    None => {
                        v.err("E010", &format!("{p}/url"), "佐證缺少 url");
                        None
                    }
                    Some(Value::String(u)) if url_ok(u) => Some(u.clone()),
                    Some(_) => {
                        v.err("E011", &format!("{p}/url"), "佐證的 url 要是網址");
                        None
                    }
                };
                let note = opt_str(v, o, &p, "note", 0, 300).map(str::to_string);
                if let Some(url) = url {
                    let mut e = Map::new();
                    e.insert("url".into(), Value::String(url));
                    if let Some(n) = note {
                        e.insert("note".into(), Value::String(n));
                    }
                    evidence.push(Value::Object(e));
                }
            }
        }
        Some(_) => v.err("E011", "/evidence", "evidence 最多 10 個"),
    }
    let mut extra = match m.get("extra") {
        None => None,
        Some(Value::Object(o)) => Some(o.clone()),
        Some(_) => {
            v.err("E011", "/extra", "extra 要是物件");
            None
        }
    };
    if !v.moved.is_empty() {
        let e = extra.get_or_insert_with(Map::new);
        for (k, val) in std::mem::take(&mut v.moved) {
            e.entry(k).or_insert(val);
        }
    }
    if let Some(e) = &extra {
        if serde_json::to_string(e).map(|s| s.len()).unwrap_or(0) > EXTRA_MAX_BYTES {
            v.err("E011", "/extra", "extra 超過 4 KB");
        }
    }
    if v.errors() > 0 {
        return None;
    }
    Some(Candidate {
        collected_at: collected_at?,
        accounts,
        language,
        region_hint,
        topics,
        link_pages,
        contacts,
        tier,
        score,
        score_breakdown,
        reason_codes,
        evidence,
        extra,
    })
}

fn check_collected_at(v: &mut V, m: &Map<String, Value>, now: i64) -> Option<i64> {
    match m.get("collected_at") {
        None => {
            v.err("E010", "/collected_at", "缺少 collected_at");
            None
        }
        Some(Value::String(s)) => match parse_datetime(s) {
            Some(t) if t > now + FUTURE_TOLERANCE_MS => {
                v.err("E011", "/collected_at", "collected_at 晚於上傳時間");
                None
            }
            Some(t) => Some(t),
            None => {
                v.err("E011", "/collected_at", "collected_at 的時間格式不對（要 ISO 8601 並帶時區）");
                None
            }
        },
        Some(_) => {
            v.err("E011", "/collected_at", "collected_at 要是時間文字");
            None
        }
    }
}

/// 疑似未成年：只要認得出帳號就照疑似未成年處理；多帶的資料丟掉、記 W041
fn check_minor(v: &mut V, m: &Map<String, Value>, now: i64) -> Option<Minor> {
    let mut dropped: Vec<String> = vec![];
    for k in m.keys() {
        if !MINOR_KEYS.contains(&k.as_str()) {
            dropped.push(format!("/{k}"));
        }
    }
    let collected_at = match m.get("collected_at") {
        Some(Value::String(s)) => parse_datetime(s).filter(|t| *t <= now + FUTURE_TOLERANCE_MS),
        _ => None,
    };
    if collected_at.is_none() {
        dropped.push("/collected_at（缺少或格式不對）".into());
    }
    let mut accounts = vec![];
    let mut first_err: Option<(&'static str, String, String)> = None;
    match m.get("accounts").and_then(Value::as_array) {
        Some(a) if !a.is_empty() => {
            for (i, x) in a.iter().take(10).enumerate() {
                let p = format!("/accounts/{i}");
                let Some(o) = x.as_object() else {
                    first_err.get_or_insert(("E011", p.clone(), "帳號要是物件".into()));
                    continue;
                };
                for k in o.keys() {
                    if !MINOR_ACCOUNT_KEYS.contains(&k.as_str()) {
                        dropped.push(format!("{p}/{k}"));
                    }
                }
                let platform = o.get("platform").and_then(Value::as_str);
                let Some(platform) = platform.filter(|p| codes::PLATFORMS.contains(p)) else {
                    first_err.get_or_insert(("E012", format!("{p}/platform"), "平台代碼不在表上".into()));
                    continue;
                };
                let pname = o.get("platform_name").and_then(Value::as_str);
                if platform == "other" && pname.map(|x| x.trim().is_empty()).unwrap_or(true) {
                    first_err.get_or_insert(("E010", format!("{p}/platform_name"), "平台是 other 時要填 platform_name".into()));
                    continue;
                }
                let pk = normalize::platform_key(platform, pname);
                let user_id = o
                    .get("user_id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|u| !u.is_empty() && clen(u) <= 100 && (platform != "x" || re_x_user_id(u)))
                    .map(str::to_string);
                let handle = o
                    .get("handle")
                    .and_then(Value::as_str)
                    .filter(|h| re_handle_general(h))
                    .map(|h| normalize::clean_handle(h).to_lowercase());
                if user_id.is_none() && handle.is_none() {
                    first_err.get_or_insert(("E013", p.clone(), "認不出這個帳號（沒有可用的 user_id 或 handle）".into()));
                    continue;
                }
                accounts.push(MinorAccount { platform_key: pk, user_id, handle_lower: handle });
            }
        }
        _ => {
            first_err.get_or_insert(("E010", "/accounts".into(), "缺少 accounts".into()));
        }
    }
    match m.get("minor_reason_codes").and_then(Value::as_array) {
        Some(a) if (1..=4).contains(&a.len()) => {
            let mut seen = HashSet::new();
            if !a.iter().all(|x| x.as_str().map(|s| codes::MINOR_REASONS.contains(&s) && seen.insert(s)).unwrap_or(false)) {
                dropped.push("/minor_reason_codes（代碼不對或重複）".into());
            }
        }
        _ => dropped.push("/minor_reason_codes（缺少或格式不對）".into()),
    }
    if accounts.is_empty() {
        let (code, ptr, msg) = first_err.unwrap_or(("E010", "/accounts".into(), "認不出任何帳號".into()));
        v.err(code, &ptr, format!("疑似未成年：{msg}"));
        return None;
    }
    if !dropped.is_empty() || first_err.is_some() {
        // 只列位置，不重複任何資料
        let mut fields = dropped.clone();
        if let Some((_, p, _)) = &first_err {
            fields.push(p.clone());
        }
        v.push("warning", "W041", "", "疑似未成年的這一筆帶了不准帶的資料或有錯：已丟掉，請修蒐集程式".into(), json!({ "fields": fields }));
    }
    Some(Minor { collected_at, accounts })
}

/// 檢查一筆紀錄（預覽與提交共用；提交時拿存下來的原文重跑一次）
pub fn check_record(raw: &str, row: usize, newer: bool, now: i64) -> Row {
    let base = format!("/records/{}", row - 1);
    let parsed: Result<Value, _> = serde_json::from_str(raw);
    let m = match parsed {
        Ok(Value::Object(m)) => m,
        _ => {
            let mut v = V { row, key: None, base, issues: vec![], newer, moved: Map::new() };
            v.err("E011", "", "這一筆要是 JSON 物件");
            return Row { row, record_key: None, kind: None, issues: v.issues, data: Data::Invalid, raw: Some(raw.to_string()) };
        }
    };
    let key = m.get("record_key").and_then(Value::as_str).filter(|k| re_record_key(k)).map(str::to_string);
    let kind = m.get("kind").and_then(Value::as_str).map(str::to_string);
    let mut v = V { row, key: key.clone(), base, issues: vec![], newer, moved: Map::new() };
    if kind.as_deref() == Some("suspected_minor") {
        let data = match check_minor(&mut v, &m, now) {
            Some(minor) => Data::Minor(minor),
            None => Data::Invalid,
        };
        // 疑似未成年永遠不存原文
        return Row { row, record_key: key, kind, issues: v.issues, data, raw: None };
    }
    match m.get("record_key") {
        None => v.err("E010", "/record_key", "缺少 record_key"),
        Some(Value::String(k)) if re_record_key(k) => {}
        Some(_) => v.err("E011", "/record_key", "record_key 要是 1～64 字的英數字與 . _ -"),
    }
    match kind.as_deref() {
        None if !m.contains_key("kind") => v.err("E010", "/kind", "缺少 kind"),
        Some("candidate") => {}
        _ => v.err("E011", "/kind", "kind 只能是 candidate 或 suspected_minor"),
    }
    let data = match check_candidate(&mut v, &m, now) {
        Some(c) if v.errors() == 0 => Data::Candidate(Box::new(c)),
        _ => Data::Invalid,
    };
    Row { row, record_key: key, kind, issues: v.issues, data, raw: Some(raw.to_string()) }
}

// ───── 整個檔 ─────

fn field_str<'a>(m: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    m.get(k).and_then(Value::as_str)
}

/// 檢查整個檔。整批不收時回傳 Err（E001～E006、E009；E005 與 W070 要查資料庫，由呼叫端判斷）
pub fn parse_file(bytes: &[u8], now: i64, limits: &Limits) -> Result<ParsedFile, BatchError> {
    if bytes.len() > limits.max_bytes {
        return Err(batch_err("E004", format!("檔案超過 {} MB", limits.max_bytes / 1024 / 1024)));
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return Err(batch_err("E001", "檔案開頭有 BOM（要存成不帶 BOM 的 UTF-8）"));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| batch_err("E001", "不是 UTF-8"))?;
    let top: BTreeMap<String, &RawValue> = match serde_json::from_str(text) {
        Ok(x) => x,
        Err(e) => {
            return Err(if e.is_data() {
                batch_err("E006", "最外層要是一個 JSON 物件")
            } else {
                batch_err("E001", format!("不是合法的 JSON（第 {} 行）", e.line()))
            });
        }
    };
    let format: Option<String> = top.get("format").and_then(|r| serde_json::from_str(r.get()).ok());
    if format.as_deref() != Some("creator-leads") {
        return Err(batch_err("E002", "format 不是 creator-leads"));
    }
    let version: Option<String> = top.get("format_version").and_then(|r| serde_json::from_str(r.get()).ok());
    let Some(version) = version else {
        return Err(batch_err("E006", "缺少 format_version"));
    };
    let mut vparts = version.splitn(2, '.');
    let (major, minor) = (vparts.next().unwrap_or(""), vparts.next().unwrap_or(""));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
    if !digits(major) || !digits(minor) {
        return Err(batch_err("E006", "format_version 要是「大版本.小版本」"));
    }
    if major != "1" {
        return Err(batch_err("E002", format!("format_version 的大版本是 {major}，CRM 只收 1")));
    }
    let minor: u32 = minor.parse().unwrap_or(u32::MAX);
    let newer = minor > KNOWN_MINOR;
    let mut batch_issues = vec![];
    for k in top.keys() {
        if !["format", "format_version", "batch", "records"].contains(&k.as_str()) {
            if newer {
                batch_issues.push(Issue {
                    row: None,
                    record_key: None,
                    pointer: format!("/{k}"),
                    level: "warning",
                    code: "W001",
                    message: format!("最外層有不認得的欄位「{k}」，已略過"),
                    params: json!({ "field": format!("/{k}") }),
                });
            } else {
                return Err(batch_err("E006", format!("最外層有不准放的欄位「{k}」")));
            }
        }
    }
    let batch: Map<String, Value> = top
        .get("batch")
        .and_then(|r| serde_json::from_str(r.get()).ok())
        .ok_or_else(|| batch_err("E006", "缺少 batch，或 batch 不是物件"))?;
    let records: Vec<&RawValue> = top
        .get("records")
        .and_then(|r| serde_json::from_str(r.get()).ok())
        .ok_or_else(|| batch_err("E006", "缺少 records，或 records 不是陣列"))?;
    if records.is_empty() {
        return Err(batch_err("E006", "records 是空的"));
    }
    if records.len() > limits.max_records {
        return Err(batch_err("E004", format!("超過 {} 筆", limits.max_records)));
    }
    // batch 的欄位
    for k in batch.keys() {
        if !["batch_id", "collector", "collector_version", "generated_at", "record_count", "campaign", "notes"].contains(&k.as_str()) && !newer {
            return Err(batch_err("E006", format!("batch 有不准放的欄位「{k}」")));
        }
    }
    let batch_id = field_str(&batch, "batch_id").filter(|s| re_batch_id(s)).ok_or_else(|| batch_err("E006", "batch_id 缺少或格式不對（3～100 字：英數字與 . _ -）"))?;
    let collector = field_str(&batch, "collector").filter(|s| re_collector(s)).ok_or_else(|| batch_err("E006", "collector 缺少或格式不對（2～40 字：小寫英數字與 -）"))?;
    let collector_version = field_str(&batch, "collector_version").filter(|s| (1..=50).contains(&clen(s))).ok_or_else(|| batch_err("E006", "collector_version 缺少或格式不對"))?;
    let generated_at = field_str(&batch, "generated_at").and_then(parse_datetime).ok_or_else(|| batch_err("E006", "generated_at 缺少或時間格式不對"))?;
    let record_count = batch
        .get("record_count")
        .and_then(Value::as_u64)
        .filter(|n| (1..=10_000).contains(n))
        .ok_or_else(|| batch_err("E006", "record_count 缺少或不是 1～10,000 的整數"))? as usize;
    let campaign = match batch.get("campaign") {
        None => None,
        Some(Value::String(s)) if (1..=100).contains(&clen(s)) => Some(s.clone()),
        Some(_) => return Err(batch_err("E006", "campaign 要是 1～100 字的文字")),
    };
    let notes = match batch.get("notes") {
        None => None,
        Some(Value::String(s)) if clen(s) <= 500 => Some(s.clone()),
        Some(_) => return Err(batch_err("E006", "notes 要是 500 字內的文字")),
    };
    if record_count != records.len() {
        return Err(batch_err("E003", format!("record_count 寫 {record_count}，實際有 {} 筆", records.len())));
    }
    let batch = BatchInfo {
        batch_id: batch_id.to_string(),
        format_version: version.clone(),
        minor,
        collector: collector.to_string(),
        collector_version: collector_version.to_string(),
        generated_at,
        record_count,
        campaign,
        notes,
    };

    let mut rows: Vec<Row> = records.iter().enumerate().map(|(i, r)| check_record(r.get(), i + 1, newer, now)).collect();
    dedupe_in_file(&mut rows);

    let errors = rows.iter().filter(|r| r.has_error()).count();
    if errors as f64 > limits.error_ratio * rows.len() as f64 {
        let mut e = batch_err(
            "E009",
            format!("錯誤的筆數 {errors}／{}，超過 {}%", rows.len(), (limits.error_ratio * 100.0).round()),
        );
        e.issues = rows.iter().flat_map(|r| r.issues.iter().filter(|i| i.level == "error").cloned()).take(REJECT_ISSUES_MAX).collect();
        return Err(e);
    }
    Ok(ParsedFile { batch, content_hash: crypto::sha256_hex(bytes), rows, batch_issues })
}

/// 檔內去重：record_key 重複（E021）；同一個帳號出現兩次（E020，留蒐集時間較新的；疑似未成年一律留）
pub fn dedupe_in_file(rows: &mut [Row]) {
    let mut seen_keys: HashMap<String, usize> = HashMap::new();
    for i in 0..rows.len() {
        if let Some(k) = rows[i].record_key.clone() {
            if let Some(first) = seen_keys.get(&k) {
                let first_row = rows[*first].row;
                let r = &mut rows[i];
                r.issues.push(Issue {
                    row: Some(r.row),
                    record_key: r.record_key.clone(),
                    pointer: format!("/records/{}/record_key", r.row - 1),
                    level: "error",
                    code: "E021",
                    message: format!("record_key 和第 {first_row} 筆重複"),
                    params: json!({ "other_row": first_row }),
                });
                if !matches!(r.data, Data::Minor(_)) {
                    r.data = Data::Invalid;
                }
            } else {
                seen_keys.insert(k, i);
            }
        }
    }
    // 帳號鍵：有 user_id 用「平台＋編號」；沒有就用「平台＋帳號名稱」
    #[derive(Clone)]
    struct Owner {
        idx: usize,
        minor: bool,
        at: i64,
    }
    let keys_of = |r: &Row| -> Vec<(String, bool)> {
        match &r.data {
            Data::Candidate(c) => c
                .accounts
                .iter()
                .flat_map(|a| {
                    let mut v = vec![(format!("{}|h|{}", a.platform_key, a.handle_lower), a.user_id.is_some())];
                    if let Some(u) = &a.user_id {
                        v.push((format!("{}|id|{}", a.platform_key, u), true));
                    }
                    v
                })
                .collect(),
            Data::Minor(m) => m
                .accounts
                .iter()
                .flat_map(|a| {
                    let mut v = vec![];
                    if let Some(h) = &a.handle_lower {
                        v.push((format!("{}|h|{}", a.platform_key, h), a.user_id.is_some()));
                    }
                    if let Some(u) = &a.user_id {
                        v.push((format!("{}|id|{}", a.platform_key, u), true));
                    }
                    v
                })
                .collect(),
            Data::Invalid => vec![],
        }
    };
    let mut by_key: HashMap<String, Owner> = HashMap::new();
    let mut losers: HashMap<usize, usize> = HashMap::new(); // 輸的那筆 → 留下來的那筆
    for i in 0..rows.len() {
        let (minor, at) = match &rows[i].data {
            Data::Candidate(c) => (false, c.collected_at),
            Data::Minor(m) => (true, m.collected_at.unwrap_or(i64::MAX)),
            Data::Invalid => continue,
        };
        for (key, _has_id) in keys_of(&rows[i]) {
            // 兩邊都有 user_id 而且不同的人，帳號名稱一樣不算重複（改名後被別人用走）
            if key.contains("|h|") {
                let both_have_id = match by_key.get(&key) {
                    Some(o) => {
                        let mine = account_has_id_for_handle(&rows[i], &key);
                        let theirs = account_has_id_for_handle(&rows[o.idx], &key);
                        mine && theirs
                    }
                    None => false,
                };
                if both_have_id {
                    continue;
                }
            }
            match by_key.get(&key).cloned() {
                None => {
                    by_key.insert(key, Owner { idx: i, minor, at });
                }
                Some(o) if o.idx == i => {}
                Some(o) => {
                    // 疑似未成年一律留；都是候選人就留蒐集時間較新的，一樣新就留前面那筆
                    let new_wins = (minor && !o.minor) || (minor == o.minor && at > o.at);
                    if new_wins {
                        losers.insert(o.idx, i);
                        by_key.insert(key, Owner { idx: i, minor, at });
                    } else {
                        losers.insert(i, o.idx);
                    }
                }
            }
        }
    }
    for (loser, winner) in losers {
        if matches!(rows[loser].data, Data::Minor(_)) {
            continue; // 兩筆都是疑似未成年：都照疑似未成年處理
        }
        let winner_row = rows[winner].row;
        let r = &mut rows[loser];
        r.issues.push(Issue {
            row: Some(r.row),
            record_key: r.record_key.clone(),
            pointer: format!("/records/{}/accounts", r.row - 1),
            level: "error",
            code: "E020",
            message: format!("同一個帳號在第 {winner_row} 筆也有，留了蒐集時間較新的那一筆"),
            params: json!({ "kept_row": winner_row }),
        });
        r.data = Data::Invalid;
    }
}

fn account_has_id_for_handle(r: &Row, key: &str) -> bool {
    let mut it = key.splitn(3, "|h|");
    let (pk, h) = (it.next().unwrap_or(""), it.next().unwrap_or(""));
    match &r.data {
        Data::Candidate(c) => c.accounts.iter().any(|a| a.platform_key == pk && a.handle_lower == h && a.user_id.is_some()),
        Data::Minor(m) => m.accounts.iter().any(|a| a.platform_key == pk && a.handle_lower.as_deref() == Some(h) && a.user_id.is_some()),
        Data::Invalid => false,
    }
}

// ───── 對照名單現況的計畫 ─────

#[derive(Debug, Clone)]
pub struct ExistingAccount {
    pub id: i64,
    pub creator_id: i64,
    pub platform_key: String,
    pub user_id: Option<String>,
    pub handle: String,
    pub handle_lower: String,
}

#[derive(Debug, Clone)]
pub struct ExistingCreator {
    pub id: i64,
    pub stage: String,
    pub last_collected_at: Option<i64>,
    pub collected_hash: Option<String>,
}

/// 呼叫端查好的名單現況
#[derive(Debug, Clone, Default)]
pub struct Lookup {
    pub by_id: HashMap<(String, String), ExistingAccount>,
    pub by_handle: HashMap<(String, String), Vec<ExistingAccount>>,
    /// 聯絡方式雜湊 → 有這個聯絡方式的人
    pub channels: HashMap<String, Vec<i64>>,
    /// 不再聯絡名單上的雜湊
    pub suppressed: HashSet<String>,
    pub creators: HashMap<i64, ExistingCreator>,
}

/// 查資料庫要用的鍵
#[derive(Debug, Clone, Default, Serialize)]
pub struct Keys {
    pub ids: Vec<(String, String)>,
    pub handles: Vec<(String, String)>,
    pub contact_hashes: Vec<String>,
    pub suppression_hashes: Vec<String>,
}

pub fn lookup_keys<'a>(rows: impl IntoIterator<Item = &'a Row>) -> Keys {
    let mut k = Keys::default();
    for r in rows {
        match &r.data {
            Data::Candidate(c) => {
                for a in &c.accounts {
                    if let Some(u) = &a.user_id {
                        k.ids.push((a.platform_key.clone(), u.clone()));
                    }
                    k.handles.push((a.platform_key.clone(), a.handle_lower.clone()));
                    k.suppression_hashes.extend(a.id_hash());
                    k.suppression_hashes.push(a.handle_hash());
                }
                for x in &c.contacts {
                    k.contact_hashes.push(x.hash.clone());
                    k.suppression_hashes.push(x.hash.clone());
                }
            }
            Data::Minor(m) => {
                for a in &m.accounts {
                    if let Some(u) = &a.user_id {
                        k.ids.push((a.platform_key.clone(), u.clone()));
                    }
                    if let Some(h) = &a.handle_lower {
                        k.handles.push((a.platform_key.clone(), h.clone()));
                    }
                }
            }
            Data::Invalid => {}
        }
    }
    for v in [&mut k.contact_hashes, &mut k.suppression_hashes] {
        v.sort();
        v.dedup();
    }
    k.ids.sort();
    k.ids.dedup();
    k.handles.sort();
    k.handles.dedup();
    k
}

#[derive(Debug, Clone, PartialEq)]
pub enum AccountAction {
    Insert,
    /// 更新名單上這個帳號；有改名就帶舊名稱
    Update { account_id: i64, renamed_from: Option<String> },
    /// 屬於名單上另一個人，不動
    Skip,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Create,
    Update { creator_id: i64 },
    Unchanged { creator_id: i64 },
    Skipped,
    Excluded { creator_ids: Vec<i64> },
    Error,
}

impl Outcome {
    pub fn result(&self) -> &'static str {
        match self {
            Outcome::Create => "create",
            Outcome::Update { .. } => "update",
            Outcome::Unchanged { .. } => "unchanged",
            Outcome::Skipped => "skipped",
            Outcome::Excluded { .. } => "excluded",
            Outcome::Error => "error",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Plan {
    pub row: usize,
    pub outcome: Outcome,
    pub issues: Vec<Issue>,
    pub accounts: Vec<AccountAction>,
    /// 每個聯絡方式：名單上這個人已經有了（只更新最後看到的時間）
    pub contact_exists: Vec<bool>,
    pub dup_creators: Vec<i64>,
    pub needs_review_match: bool,
    pub collected_hash: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Summary {
    pub total: usize,
    pub create: usize,
    pub update: usize,
    pub unchanged: usize,
    pub skipped: usize,
    pub excluded: usize,
    pub error: usize,
}

impl Summary {
    pub fn add(&mut self, result: &str) {
        self.total += 1;
        match result {
            "create" => self.create += 1,
            "update" => self.update += 1,
            "unchanged" => self.unchanged += 1,
            "skipped" => self.skipped += 1,
            "excluded" => self.excluded += 1,
            _ => self.error += 1,
        }
    }
}

/// 蒐集來的資料的指紋：一樣就是「不變」
pub fn collected_hash(c: &Candidate) -> String {
    let mut contacts: Vec<Value> = c
        .contacts
        .iter()
        .map(|x| json!([x.contact.kind, x.contact.label, x.contact.value_norm, x.source, x.source_url, x.for_business]))
        .collect();
    contacts.sort_by_key(|v| v.to_string());
    let accounts: Vec<Value> = c
        .accounts
        .iter()
        .map(|a| {
            json!([a.platform_key, a.user_id, a.handle, a.profile_url, a.display_name, a.bio,
                   a.followers_count, a.following_count, a.posts_count, a.account_created_at])
        })
        .collect();
    let v = json!({
        "accounts": accounts, "language": c.language, "region_hint": c.region_hint, "topics": c.topics,
        "link_pages": c.link_pages, "contacts": contacts, "tier": c.tier, "score": c.score,
        "score_breakdown": c.score_breakdown, "reason_codes": c.reason_codes, "evidence": c.evidence, "extra": c.extra,
    });
    crypto::sha256_hex(v.to_string().as_bytes())
}

fn issue(r: &Row, level: &'static str, code: &'static str, pointer: String, message: String, params: Value) -> Issue {
    Issue { row: Some(r.row), record_key: r.record_key.clone(), pointer, level, code, message, params }
}

/// 一筆的計畫
pub fn plan_row(r: &Row, lk: &Lookup) -> Plan {
    let base = format!("/records/{}", r.row - 1);
    let mut p = Plan {
        row: r.row,
        outcome: Outcome::Error,
        issues: r.issues.clone(),
        accounts: vec![],
        contact_exists: vec![],
        dup_creators: vec![],
        needs_review_match: false,
        collected_hash: None,
    };
    match &r.data {
        Data::Invalid => p,
        Data::Minor(m) => {
            let mut ids: Vec<i64> = vec![];
            for a in &m.accounts {
                if let Some(u) = &a.user_id {
                    if let Some(x) = lk.by_id.get(&(a.platform_key.clone(), u.clone())) {
                        ids.push(x.creator_id);
                    }
                }
                if let Some(h) = &a.handle_lower {
                    for x in lk.by_handle.get(&(a.platform_key.clone(), h.clone())).into_iter().flatten() {
                        // 兩邊都有編號而且不同：不是同一個人
                        if a.user_id.is_some() && x.user_id.is_some() && a.user_id != x.user_id {
                            continue;
                        }
                        ids.push(x.creator_id);
                    }
                }
            }
            ids.sort();
            ids.dedup();
            // 只列 record_key 和代碼，不重複任何資料
            p.issues.push(issue(r, "warning", "W040", base, "疑似未成年：已排除，只留帳號的雜湊".into(), json!({ "existing": ids.len() })));
            p.outcome = Outcome::Excluded { creator_ids: ids };
            p
        }
        Data::Candidate(c) => {
            // 1. 命中不再聯絡：整筆略過、什麼都不存
            let hit = c.accounts.iter().any(|a| a.id_hash().map(|h| lk.suppressed.contains(&h)).unwrap_or(false) || lk.suppressed.contains(&a.handle_hash()))
                || c.contacts.iter().any(|x| lk.suppressed.contains(&x.hash));
            if hit {
                p.issues.push(issue(r, "warning", "W030", base, "命中不再聯絡：整筆略過，沒有存任何資料".into(), json!({})));
                p.outcome = Outcome::Skipped;
                return p;
            }
            // 2. 認人
            let mut matched: Vec<(usize, ExistingAccount, bool)> = vec![]; // (帳號序號, 名單上的帳號, 靠帳號名稱對上的)
            for (i, a) in c.accounts.iter().enumerate() {
                if let Some(u) = &a.user_id {
                    if let Some(x) = lk.by_id.get(&(a.platform_key.clone(), u.clone())) {
                        matched.push((i, x.clone(), false));
                        continue;
                    }
                    // 名單上同平台同名稱、但沒有編號的帳號：補上編號
                    if let Some(x) = lk.by_handle.get(&(a.platform_key.clone(), a.handle_lower.clone())).and_then(|v| v.iter().find(|x| x.user_id.is_none())) {
                        matched.push((i, x.clone(), true));
                    }
                } else if let Some(list) = lk.by_handle.get(&(a.platform_key.clone(), a.handle_lower.clone())) {
                    if let Some(x) = list.iter().find(|x| lk.creators.contains_key(&x.creator_id)) {
                        matched.push((i, x.clone(), true));
                    }
                }
            }
            let mut creators: Vec<i64> = matched.iter().map(|(_, x, _)| x.creator_id).collect();
            creators.sort();
            creators.dedup();
            let target: Option<i64> = matched
                .iter()
                .find(|(i, _, _)| *i == 0)
                .map(|(_, x, _)| x.creator_id)
                .or_else(|| matched.first().map(|(_, x, _)| x.creator_id));
            if creators.len() > 1 {
                p.dup_creators.extend(creators.iter().copied());
                p.issues.push(issue(
                    r,
                    "warning",
                    "W021",
                    format!("{base}/accounts"),
                    format!("這一筆的帳號在名單上分屬 {} 個人：只更新主要帳號那個人，都標了「疑似重複」", creators.len()),
                    json!({ "creators": creators.iter().map(|id| format!("c-{id}")).collect::<Vec<_>>() }),
                ));
            }
            // 每個帳號要做什麼
            for (i, a) in c.accounts.iter().enumerate() {
                let act = match matched.iter().find(|(j, _, _)| *j == i) {
                    Some((_, x, by_handle)) if Some(x.creator_id) == target => {
                        if *by_handle && a.user_id.is_none() {
                            p.needs_review_match = true;
                            p.issues.push(issue(
                                r,
                                "warning",
                                "W060",
                                format!("{base}/accounts/{i}"),
                                format!("沒有 user_id，靠帳號名稱對上名單裡的人（#c-{}）：已更新，標「待人工確認」", x.creator_id),
                                json!({ "creator": format!("c-{}", x.creator_id) }),
                            ));
                        }
                        let renamed = if x.handle_lower != a.handle_lower { Some(x.handle.clone()) } else { None };
                        if renamed.is_some() {
                            p.issues.push(issue(
                                r,
                                "warning",
                                "W010",
                                format!("{base}/accounts/{i}/handle"),
                                format!("帳號改名了：{} → {}", x.handle, a.handle),
                                json!({ "from": x.handle, "to": a.handle }),
                            ));
                        }
                        AccountAction::Update { account_id: x.id, renamed_from: renamed }
                    }
                    Some(_) => AccountAction::Skip,
                    None => AccountAction::Insert,
                };
                p.accounts.push(act);
            }
            let hash = collected_hash(c);
            p.collected_hash = Some(hash.clone());
            // 聯絡方式：屬於別人的標疑似重複
            let mut contact_new = false;
            for (i, x) in c.contacts.iter().enumerate() {
                let owners = lk.channels.get(&x.hash).cloned().unwrap_or_default();
                let mine = target.map(|t| owners.contains(&t)).unwrap_or(false);
                p.contact_exists.push(mine);
                if !mine {
                    contact_new = true;
                }
                let others: Vec<i64> = owners.into_iter().filter(|id| Some(*id) != target).collect();
                if !others.is_empty() {
                    p.dup_creators.extend(others.iter().copied());
                    if let Some(t) = target {
                        p.dup_creators.push(t);
                    }
                    p.issues.push(issue(
                        r,
                        "warning",
                        "W020",
                        format!("{base}/contacts/{i}"),
                        format!("這個聯絡方式已經屬於名單上另一個人（{}），兩邊都標了「疑似重複」", others.iter().map(|id| format!("#c-{id}")).collect::<Vec<_>>().join("、")),
                        json!({ "creators": others.iter().map(|id| format!("c-{id}")).collect::<Vec<_>>() }),
                    ));
                }
            }
            p.dup_creators.sort();
            p.dup_creators.dedup();
            match target {
                None => p.outcome = Outcome::Create,
                Some(t) => {
                    let ex = lk.creators.get(&t);
                    let last = ex.and_then(|e| e.last_collected_at);
                    if last.map(|l| c.collected_at < l).unwrap_or(false) {
                        p.issues.push(issue(r, "warning", "W050", base, "資料比名單上現有的舊：整筆略過".into(), json!({ "creator": format!("c-{t}") })));
                        p.outcome = Outcome::Skipped;
                        p.dup_creators.clear();
                        return p;
                    }
                    let same = ex.and_then(|e| e.collected_hash.as_deref()) == Some(hash.as_str());
                    let accounts_new = p.accounts.iter().any(|a| matches!(a, AccountAction::Insert));
                    p.outcome = if same && !accounts_new && !contact_new && !p.needs_review_match {
                        Outcome::Unchanged { creator_id: t }
                    } else {
                        Outcome::Update { creator_id: t }
                    };
                }
            }
            p
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../tests/fixtures/sample-11-1.json");
    const NOW: i64 = 1_796_256_000_000; // 2026-12-03T00:00:00Z 之後一點

    fn now() -> i64 {
        parse_datetime("2026-12-03T03:00:00Z").unwrap()
    }

    fn summary(plans: &[Plan]) -> Summary {
        let mut s = Summary::default();
        for p in plans {
            s.add(p.outcome.result());
        }
        s
    }

    fn codes_of(plans: &[Plan]) -> Vec<&'static str> {
        let mut v: Vec<&'static str> = plans.iter().flat_map(|p| p.issues.iter().map(|i| i.code)).collect();
        v.sort();
        v
    }

    #[test]
    fn codes_table_is_complete() {
        assert_eq!(CODES.len(), 24);
        assert!(NOW > 0);
    }

    #[test]
    fn datetime() {
        assert_eq!(parse_datetime("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_datetime("2026-12-03T02:20:00Z"), Some(1_796_264_400_000));
        assert_eq!(parse_datetime("2026-12-03T10:20:00+08:00"), Some(1_796_264_400_000));
        assert_eq!(parse_datetime("2026-12-03T02:20:00.5Z"), Some(1_796_264_400_500));
        assert_eq!(parse_datetime("2024-02-29T00:00:00Z").is_some(), true);
        assert_eq!(parse_datetime("2026-02-29T00:00:00Z"), None);
        assert_eq!(parse_datetime("2026-12-03 02:20:00Z"), None);
        assert_eq!(parse_datetime("2026-12-03T02:20:00"), None);
        assert_eq!(parse_datetime("2026-12-03T02:20:00z"), None);
    }

    #[test]
    fn sample_11_1_on_empty_list() {
        let f = parse_file(SAMPLE.as_bytes(), now(), &Limits::default()).unwrap();
        assert_eq!(f.batch.batch_id, "x-collector-20261203-001");
        assert_eq!(f.rows.len(), 3);
        assert!(f.rows[2].raw.is_none(), "疑似未成年不存原文");
        let plans: Vec<Plan> = f.rows.iter().map(|r| plan_row(r, &Lookup::default())).collect();
        let s = summary(&plans);
        assert_eq!((s.total, s.create, s.excluded, s.error), (3, 2, 1, 0));
        assert_eq!(codes_of(&plans), vec!["W040"]);
        // 第 1 筆的聯絡方式都正規化了
        let Data::Candidate(c) = &f.rows[0].data else { panic!() };
        assert_eq!(c.contacts[0].contact.value_norm, "biz@example.com");
        assert_eq!(c.contacts[1].contact.kind, "telegram");
        assert_eq!(c.contacts[1].contact.value_norm, "example_creator");
        assert_eq!(c.accounts[1].platform, "instagram");
    }

    fn sample_value() -> Value {
        serde_json::from_str(SAMPLE).unwrap()
    }

    fn run(v: &Value) -> Result<(ParsedFile, Vec<Plan>), BatchError> {
        let f = parse_file(v.to_string().as_bytes(), now(), &Limits { error_ratio: 1.0, ..Limits::default() })?;
        let plans = f.rows.iter().map(|r| plan_row(r, &Lookup::default())).collect();
        Ok((f, plans))
    }

    #[test]
    fn batch_level_codes() {
        let bad = |bytes: &[u8]| parse_file(bytes, now(), &Limits::default()).unwrap_err().code;
        assert_eq!(bad(b"\xff\xfe"), "E001");
        assert_eq!(bad(b"{not json"), "E001");
        assert_eq!(bad(b"\xEF\xBB\xBF{}"), "E001");
        let mut v = sample_value();
        v["format"] = json!("leads");
        assert_eq!(run(&v).unwrap_err().code, "E002");
        let mut v = sample_value();
        v["format_version"] = json!("2.0");
        assert_eq!(run(&v).unwrap_err().code, "E002");
        let mut v = sample_value();
        v["batch"]["record_count"] = json!(4);
        assert_eq!(run(&v).unwrap_err().code, "E003");
        let mut v = sample_value();
        v["batch"].as_object_mut().unwrap().remove("collector");
        assert_eq!(run(&v).unwrap_err().code, "E006");
        let mut v = sample_value();
        v["surprise"] = json!(1);
        assert_eq!(run(&v).unwrap_err().code, "E006");
        assert_eq!(parse_file(SAMPLE.as_bytes(), now(), &Limits { max_records: 2, ..Limits::default() }).unwrap_err().code, "E004");
        assert_eq!(parse_file(SAMPLE.as_bytes(), now(), &Limits { max_bytes: 100, ..Limits::default() }).unwrap_err().code, "E004");
        // 3 筆壞 1 筆（33%）> 20%
        let mut v = sample_value();
        v["records"][1]["accounts"][0].as_object_mut().unwrap().remove("user_id");
        let e = parse_file(v.to_string().as_bytes(), now(), &Limits::default()).unwrap_err();
        assert_eq!(e.code, "E009");
        // 整批不收也要說是哪一筆錯（第 2 筆），蒐集程式才知道要修哪裡
        assert!(e.issues.iter().any(|i| i.row == Some(2) && i.level == "error"), "{:?}", e.issues);
    }

    fn row_codes(v: &Value) -> Vec<&'static str> {
        let (_, plans) = run(v).unwrap();
        codes_of(&plans)
    }

    #[test]
    fn record_level_codes() {
        let mut v = sample_value();
        v["records"][1]["accounts"][0].as_object_mut().unwrap().remove("user_id");
        assert!(row_codes(&v).contains(&"E010"));
        let mut v = sample_value();
        v["records"][1]["collected_at"] = json!("2099-01-01T00:00:00Z");
        assert!(row_codes(&v).contains(&"E011"));
        let mut v = sample_value();
        v["records"][1]["accounts"][0]["platform"] = json!("myspace");
        assert!(row_codes(&v).contains(&"E012"));
        let mut v = sample_value();
        v["records"][1]["accounts"][0]["user_id"] = json!("abc");
        assert!(row_codes(&v).contains(&"E013"));
        let mut v = sample_value();
        v["records"][1]["accounts"][0]["user_id"] = json!("1234567890123456789");
        v["records"][1]["accounts"][0]["handle"] = json!("example_creator");
        assert!(row_codes(&v).contains(&"E020"));
        let mut v = sample_value();
        v["records"][1]["record_key"] = json!("r-0001");
        assert!(row_codes(&v).contains(&"E021"));
        let mut v = sample_value();
        v["records"][0]["contacts"][0]["value"] = json!("biz@@example.com");
        assert!(row_codes(&v).contains(&"E030"));
        let mut v = sample_value();
        v["records"][1]["extra"] = json!({ "blob": "x".repeat(5000) });
        assert!(row_codes(&v).contains(&"E011"));
        let mut v = sample_value();
        v["records"][1]["nickname"] = json!("x");
        assert!(row_codes(&v).contains(&"E011"));
        // null 不能充數
        let mut v = sample_value();
        v["records"][1]["tier"] = Value::Null;
        assert!(row_codes(&v).contains(&"E011"));
    }

    #[test]
    fn newer_minor_version_moves_unknown_fields() {
        let mut v = sample_value();
        v["format_version"] = json!("1.1");
        v["records"][1]["nickname"] = json!("小二");
        let (f, plans) = run(&v).unwrap();
        assert!(codes_of(&plans).contains(&"W001"));
        let Data::Candidate(c) = &f.rows[1].data else { panic!() };
        assert_eq!(c.extra.as_ref().unwrap()["/nickname"], json!("小二"));
    }

    #[test]
    fn minor_with_extra_data_is_still_excluded() {
        let mut v = sample_value();
        v["records"][2]["bio"] = json!("16 歲");
        v["records"][2]["accounts"][0]["profile_url"] = json!("https://x.com/sample_acct03");
        let (f, plans) = run(&v).unwrap();
        assert!(f.rows[2].raw.is_none());
        assert_eq!(plans[2].outcome.result(), "excluded");
        let cs = codes_of(&plans);
        assert!(cs.contains(&"W040") && cs.contains(&"W041"), "{cs:?}");
        // 認不出任何帳號才算錯
        let mut v = sample_value();
        v["records"][2]["accounts"] = json!([{ "platform": "nowhere" }]);
        let (_, plans) = run(&v).unwrap();
        assert_eq!(plans[2].outcome.result(), "error");
    }

    fn lookup_with_existing() -> Lookup {
        let mut lk = Lookup::default();
        let acc = ExistingAccount { id: 10, creator_id: 1, platform_key: "x".into(), user_id: Some("1234567890123456789".into()), handle: "old_name".into(), handle_lower: "old_name".into() };
        lk.by_id.insert(("x".into(), "1234567890123456789".into()), acc.clone());
        lk.by_handle.insert(("x".into(), "old_name".into()), vec![acc]);
        lk.creators.insert(1, ExistingCreator { id: 1, stage: "qualified".into(), last_collected_at: Some(0), collected_hash: None });
        lk
    }

    #[test]
    fn planning_codes() {
        let f = parse_file(SAMPLE.as_bytes(), now(), &Limits::default()).unwrap();
        // 改名、更新
        let lk = lookup_with_existing();
        let p = plan_row(&f.rows[0], &lk);
        assert_eq!(p.outcome, Outcome::Update { creator_id: 1 });
        assert!(p.issues.iter().any(|i| i.code == "W010"));
        assert_eq!(p.accounts[0], AccountAction::Update { account_id: 10, renamed_from: Some("old_name".into()) });
        assert_eq!(p.accounts[1], AccountAction::Insert);
        // 資料比較舊
        let mut lk2 = lookup_with_existing();
        lk2.creators.get_mut(&1).unwrap().last_collected_at = Some(i64::MAX);
        let p = plan_row(&f.rows[0], &lk2);
        assert_eq!(p.outcome, Outcome::Skipped);
        assert!(p.issues.iter().any(|i| i.code == "W050"));
        // 不變：指紋一樣
        let mut lk3 = lookup_with_existing();
        {
            let Data::Candidate(c) = &f.rows[0].data else { panic!() };
            lk3.creators.get_mut(&1).unwrap().collected_hash = Some(collected_hash(c));
            // 兩個帳號都已經在名單上、聯絡方式也都有
            let acc2 = ExistingAccount { id: 11, creator_id: 1, platform_key: "instagram".into(), user_id: Some("2233445566".into()), handle: "example.creator".into(), handle_lower: "example.creator".into() };
            lk3.by_id.insert(("instagram".into(), "2233445566".into()), acc2);
            let a0 = lk3.by_id.get_mut(&("x".into(), "1234567890123456789".into())).unwrap();
            a0.handle = "example_creator".into();
            a0.handle_lower = "example_creator".into();
            for x in &c.contacts {
                lk3.channels.insert(x.hash.clone(), vec![1]);
            }
        }
        let p = plan_row(&f.rows[0], &lk3);
        assert_eq!(p.outcome, Outcome::Unchanged { creator_id: 1 });
        // 命中不再聯絡
        let mut lk4 = Lookup::default();
        let Data::Candidate(c) = &f.rows[0].data else { panic!() };
        lk4.suppressed.insert(c.contacts[0].hash.clone());
        let p = plan_row(&f.rows[0], &lk4);
        assert_eq!(p.outcome, Outcome::Skipped);
        assert_eq!(p.issues.iter().map(|i| i.code).collect::<Vec<_>>(), vec!["W030"]);
        // 聯絡方式屬於別人
        let mut lk5 = Lookup::default();
        lk5.channels.insert(c.contacts[0].hash.clone(), vec![42]);
        let p = plan_row(&f.rows[0], &lk5);
        assert_eq!(p.outcome, Outcome::Create);
        assert!(p.issues.iter().any(|i| i.code == "W020"));
        assert_eq!(p.dup_creators, vec![42]);
        // 帳號分屬不同的人
        let mut lk6 = lookup_with_existing();
        let other = ExistingAccount { id: 20, creator_id: 2, platform_key: "instagram".into(), user_id: Some("2233445566".into()), handle: "example.creator".into(), handle_lower: "example.creator".into() };
        lk6.by_id.insert(("instagram".into(), "2233445566".into()), other);
        lk6.creators.insert(2, ExistingCreator { id: 2, stage: "pending".into(), last_collected_at: None, collected_hash: None });
        let p = plan_row(&f.rows[0], &lk6);
        assert!(p.issues.iter().any(|i| i.code == "W021"));
        assert_eq!(p.outcome, Outcome::Update { creator_id: 1 });
        assert_eq!(p.accounts[1], AccountAction::Skip);
        // 沒有 user_id、靠名稱對上
        let mut v = sample_value();
        v["records"][1]["accounts"][0] = json!({ "platform": "instagram", "handle": "Known.One", "profile_url": "https://instagram.com/known.one" });
        let (f2, _) = run(&v).unwrap();
        let mut lk7 = Lookup::default();
        let acc = ExistingAccount { id: 30, creator_id: 3, platform_key: "instagram".into(), user_id: None, handle: "known.one".into(), handle_lower: "known.one".into() };
        lk7.by_handle.insert(("instagram".into(), "known.one".into()), vec![acc]);
        lk7.creators.insert(3, ExistingCreator { id: 3, stage: "pending".into(), last_collected_at: None, collected_hash: None });
        let p = plan_row(&f2.rows[1], &lk7);
        assert!(p.issues.iter().any(|i| i.code == "W060"));
        assert!(p.needs_review_match);
        assert_eq!(p.outcome, Outcome::Update { creator_id: 3 });
        // 疑似未成年對上名單上的人
        let mut lk8 = Lookup::default();
        let acc = ExistingAccount { id: 40, creator_id: 4, platform_key: "x".into(), user_id: Some("3456789012345678901".into()), handle: "sample_acct03".into(), handle_lower: "sample_acct03".into() };
        lk8.by_id.insert(("x".into(), "3456789012345678901".into()), acc);
        let p = plan_row(&f.rows[2], &lk8);
        assert_eq!(p.outcome, Outcome::Excluded { creator_ids: vec![4] });
    }

    #[test]
    fn check_record_round_trip_for_commit() {
        // 提交時拿存下來的原文重跑：結果要和預覽一樣
        let f = parse_file(SAMPLE.as_bytes(), now(), &Limits::default()).unwrap();
        let again = check_record(f.rows[0].raw.as_ref().unwrap(), 1, false, now());
        assert_eq!(again.data, f.rows[0].data);
    }
}
