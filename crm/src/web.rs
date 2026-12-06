//! 請求的共用部分：錯誤格式、回應標頭、請求內容、登入的人。

use std::collections::HashMap;

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};
use worker::{console_error, D1Database, D1PreparedStatement, D1Result, Env, Headers, Request, Response};

use crate::crypto;
use crate::db::{self, RowExt};
use crate::p;
use crate::rules::{Actor, Role};
use crate::settings::Settings;

// ───── 錯誤 ─────

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: u16,
    pub code: String,
    pub message: String,
    pub extra: Map<String, Value>,
}

impl ApiError {
    pub fn new(status: u16, code: &str, message: impl Into<String>) -> Self {
        ApiError { status, code: code.into(), message: message.into(), extra: Map::new() }
    }
    pub fn with(mut self, k: &str, v: impl Serialize) -> Self {
        self.extra.insert(k.into(), serde_json::to_value(v).unwrap_or(Value::Null));
        self
    }
    pub fn invalid(field: &str, message: impl Into<String>) -> Self {
        ApiError::new(422, "invalid", message).with("field", field)
    }
    pub fn not_found() -> Self {
        ApiError::new(404, "not_found", "找不到")
    }
    pub fn forbidden() -> Self {
        ApiError::new(403, "forbidden", "你的角色不能做這件事")
    }
    pub fn conflict() -> Self {
        ApiError::new(409, "version_conflict", "別人剛改過，請重新載入")
    }
    pub fn auth() -> Self {
        ApiError::new(401, "auth_required", "請先登入")
    }
    pub fn body(&self) -> Value {
        let mut m = self.extra.clone();
        m.insert("code".into(), Value::String(self.code.clone()));
        m.insert("message".into(), Value::String(self.message.clone()));
        Value::Object(m)
    }
}

impl From<worker::Error> for ApiError {
    fn from(e: worker::Error) -> Self {
        let t = db::err_text(&e);
        if t.contains("crm:edge_not_allowed") || t.contains("crm:insert_must_be_pending") {
            return ApiError::new(422, "guard_failed", "狀態不能這樣改").with("blocked_code", "edge_not_allowed").with("guards", json!([]));
        }
        // 疑似未成年鎖住的雜湊（migration 0003）：程式本來就會避開，萬一碰到也給看得懂的錯誤，不要變成系統錯誤
        if t.contains("crm:minor_locked") || t.contains("crm:minor_lock_required") {
            return ApiError::new(422, "not_liftable", "名單上沒有可以解除的項目（疑似未成年要從創作者頁由管理員確認誤標）");
        }
        if t.contains("UNIQUE constraint failed") {
            return ApiError::new(409, "duplicate", "已經有一樣的資料");
        }
        if t.contains("CHECK constraint failed") {
            console_error!("CHECK: {t}");
            return ApiError::new(422, "invalid", "資料不符合規則").with("field", Value::Null);
        }
        console_error!("internal: {t}");
        ApiError::new(500, "internal", "系統出錯了，請稍後再試")
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        ApiError::new(422, "invalid", format!("內容格式不對：{e}")).with("field", Value::Null)
    }
}

pub type R<T> = std::result::Result<T, ApiError>;

// ───── 回應 ─────

pub const CSP: &str = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

pub fn secure_headers(h: &Headers, no_store: bool) -> worker::Result<()> {
    h.set("X-Content-Type-Options", "nosniff")?;
    h.set("Referrer-Policy", "no-referrer")?;
    h.set("X-Frame-Options", "DENY")?;
    h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")?;
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")?;
    h.set("Cross-Origin-Opener-Policy", "same-origin")?;
    h.set("Cross-Origin-Resource-Policy", "same-origin")?;
    h.set("Content-Security-Policy", CSP)?;
    if no_store {
        h.set("Cache-Control", "no-store")?;
    }
    Ok(())
}

pub fn json_response(status: u16, v: &Value, cookies: &[String]) -> worker::Result<Response> {
    let h = Headers::new();
    h.set("Content-Type", "application/json; charset=utf-8")?;
    secure_headers(&h, true)?;
    for c in cookies {
        h.append("Set-Cookie", c)?;
    }
    Ok(Response::from_json(v)?.with_status(status).with_headers(h))
}

pub fn html_response(status: u16, html: &str) -> worker::Result<Response> {
    let h = Headers::new();
    h.set("Content-Type", "text/html; charset=utf-8")?;
    secure_headers(&h, true)?;
    Ok(Response::from_html(html)?.with_status(status).with_headers(h))
}

pub fn text_response(status: u16, text: &str) -> worker::Result<Response> {
    let h = Headers::new();
    h.set("Content-Type", "text/plain; charset=utf-8")?;
    secure_headers(&h, true)?;
    Ok(Response::ok(text)?.with_status(status).with_headers(h))
}

pub fn error_response(e: &ApiError, cookies: &[String]) -> worker::Result<Response> {
    json_response(e.status, &e.body(), cookies)
}

// ───── 請求內容 ─────

pub const MAX_JSON_BYTES: usize = 256 * 1024;

pub async fn read_json<T: DeserializeOwned>(req: &mut Request) -> R<T> {
    let bytes = req.bytes().await.map_err(|_| ApiError::invalid("body", "讀不到內容"))?;
    if bytes.len() > MAX_JSON_BYTES {
        return Err(ApiError::new(413, "too_large", "內容太大"));
    }
    if bytes.is_empty() {
        return Ok(serde_json::from_str("{}")?);
    }
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn query_map(req: &Request) -> HashMap<String, String> {
    match req.url() {
        Ok(u) => u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect(),
        Err(_) => HashMap::new(),
    }
}

pub fn cookie(req: &Request, name: &str) -> Option<String> {
    let raw = req.headers().get("Cookie").ok().flatten()?;
    raw.split(';').map(str::trim).find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        if k.trim() == name {
            Some(v.trim().to_string())
        } else {
            None
        }
    })
}

pub const SESSION_COOKIE: &str = "crm_session";

pub fn session_cookie(token: &str, max_age_secs: i64) -> String {
    format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age={max_age_secs}")
}

pub fn clear_cookie() -> String {
    format!("{SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0")
}

/// 去掉頭尾空白；空字串當成沒填
pub fn clean(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|x| !x.is_empty()).map(str::to_string)
}

pub fn text_len_ok(s: &str, max: usize) -> bool {
    s.chars().count() <= max
}

pub fn parse_id(s: &str) -> R<i64> {
    let t = s.strip_prefix("c-").unwrap_or(s);
    t.parse::<i64>().ok().filter(|x| *x > 0).ok_or_else(ApiError::not_found)
}

// ───── 登入的人與請求情境 ─────

#[derive(Debug, Clone)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub display_name: String,
    pub role: Role,
    pub locale: String,
}

#[derive(Debug, Clone)]
pub struct Session {
    pub id: i64,
    pub stage: String,
    pub user: User,
    pub attempts: i64,
}

pub struct Ctx {
    pub env: Env,
    pub db: D1Database,
    pub now: i64,
    pub req_id: String,
    pub ip: String,
    pub ua: String,
    pub app_env: String,
    pub desk_host: String,
    pub optout_host: String,
    pub settings: Settings,
    pub session: Option<Session>,
    /// 回應要帶的 Set-Cookie
    pub cookies: Vec<String>,
    /// 要在回應送出後記「最後活動」的登入狀態編號（auth::load_session 設，routes.rs 在背景寫）
    pub touch_session: Option<i64>,
}

impl Ctx {
    pub fn is_dev(&self) -> bool {
        self.app_env == "dev"
    }
    pub fn scheme(&self) -> &'static str {
        if self.is_dev() {
            "http"
        } else {
            "https"
        }
    }
    pub fn desk_url(&self) -> String {
        format!("{}://{}", self.scheme(), self.desk_host)
    }
    pub fn optout_url(&self, token: &str) -> String {
        format!("{}://{}/u/{}", self.scheme(), self.optout_host, token)
    }
    /// 已完成登入的人（只在要登入的網址用）
    pub fn user(&self) -> &User {
        &self.session.as_ref().expect("已登入").user
    }
    pub fn uid(&self) -> i64 {
        self.user().id
    }
    pub fn is_admin(&self) -> bool {
        self.session.as_ref().map(|s| s.user.role == Role::Admin).unwrap_or(false)
    }
    pub fn actor(&self) -> Actor {
        match &self.session {
            Some(s) => Actor::User(s.user.role),
            None => Actor::System,
        }
    }
    pub fn actor_id(&self) -> Option<i64> {
        self.session.as_ref().map(|s| s.user.id)
    }
    /// 新的轉換編號（狀態觸發器要的）
    pub fn tx_req(&self) -> String {
        format!("{}-{}", self.req_id, crypto::hex_encode(&crypto::random_bytes(4)))
    }

    /// 稽核的 INSERT（以 WHERE 結尾，可以放進「名單改動成功才做」的句子）
    pub fn audit_sql(
        &self,
        action: &str,
        entity_type: Option<&str>,
        entity_id: Option<String>,
        detail: Value,
        reason: Option<&str>,
    ) -> (String, Vec<db::P>) {
        let ua_hash = if self.ua.is_empty() { None } else { Some(crypto::sha256_hex(self.ua.as_bytes())[..16].to_string()) };
        let role = self.session.as_ref().map(|s| s.user.role.as_str());
        let detail = if detail.is_null() { None } else { Some(detail.to_string()) };
        (
            "INSERT INTO audit_logs (occurred_at, actor_id, actor_role, ip, user_agent_hash, action, entity_type, entity_id, detail, reason, request_id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE 1".to_string(),
            p![self.now, self.actor_id(), role, self.ip.as_str(), ua_hash, action, entity_type, entity_id, detail, reason, self.req_id.as_str()],
        )
    }

    pub fn audit_stmt(
        &self,
        action: &str,
        entity_type: Option<&str>,
        entity_id: Option<String>,
        detail: Value,
        reason: Option<&str>,
    ) -> worker::Result<D1PreparedStatement> {
        let (sql, ps) = self.audit_sql(action, entity_type, entity_id, detail, reason);
        db::stmt(&self.db, &sql, ps)
    }

    pub async fn audit(&self, action: &str, entity_type: Option<&str>, entity_id: Option<String>, detail: Value, reason: Option<&str>) -> R<()> {
        let st = self.audit_stmt(action, entity_type, entity_id, detail, reason)?;
        st.run().await?;
        Ok(())
    }
}

/// 從資料庫讀設定
pub async fn load_settings(db: &D1Database) -> worker::Result<Settings> {
    settings_from(&settings_stmt(db)?.all().await?)
}

/// 讀設定的那一句：要跟別的查詢併成同一批送時用（每多一批就多等一趟資料庫，2026-12-03 正式站一趟約 240 毫秒）
pub fn settings_stmt(db: &D1Database) -> worker::Result<D1PreparedStatement> {
    db::stmt(db, "SELECT key, value FROM settings", p![])
}

pub fn settings_from(r: &D1Result) -> worker::Result<Settings> {
    let pairs: Vec<(String, String)> = db::rows(r)?.iter().map(|r| (r.s("key"), r.s("value"))).collect();
    Ok(Settings::from_pairs(&pairs))
}

/// 系統狀態（寄信暫停、上次備份時間）
pub async fn app_state(db: &D1Database, key: &str) -> worker::Result<Value> {
    app_state_from(&app_state_stmt(db, key)?.all().await?)
}

pub fn app_state_stmt(db: &D1Database, key: &str) -> worker::Result<D1PreparedStatement> {
    db::stmt(db, "SELECT value FROM app_state WHERE key = ?", p![key])
}

pub fn app_state_from(r: &D1Result) -> worker::Result<Value> {
    Ok(db::rows(r)?.first().map(|r| r.j("value")).unwrap_or(Value::Null))
}

pub fn set_app_state(db: &D1Database, key: &str, value: &Value, now: i64) -> worker::Result<D1PreparedStatement> {
    db::stmt(
        db,
        "INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3",
        p![key, value.to_string(), now],
    )
}
