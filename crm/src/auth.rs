//! 登入、兩步驟、一次性連結、自己的帳號（API.md 第 2、3 節）。

use serde::Deserialize;
use serde_json::{json, Value};
use worker::{D1Database, D1PreparedStatement, Request};

use crate::crypto;
use crate::db::{self, Row, RowExt};
use crate::normalize;
use crate::p;
use crate::rules::Role;
use crate::web::{self, ApiError, Ctx, Session, User, R};

/// 密碼對了、兩步驟還沒過的登入，有效 10 分鐘
const PARTIAL_MS: i64 = 10 * 60_000;
const MAX_TOTP_ATTEMPTS: i64 = 5;
const LOCK_AFTER: i64 = 5;
const LOCK_MS: i64 = 15 * 60_000;
pub const INVITE_MS: i64 = 7 * 24 * 3_600_000;

// ───── 限流 ─────

/// 計一次；超過回傳要等幾秒
pub async fn rate_hit(ctx: &Ctx, key: &str, window_ms: i64, max: i64) -> R<()> {
    let r = db::first(
        &ctx.db,
        "INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN window_start <= ?2 - ?3 THEN 1 ELSE count + 1 END,
           window_start = CASE WHEN window_start <= ?2 - ?3 THEN ?2 ELSE window_start END
         RETURNING window_start, count",
        p![key, ctx.now, window_ms],
    )
    .await?;
    if let Some(r) = r {
        if r.i("count") > max {
            let retry = ((r.i("window_start") + window_ms - ctx.now) / 1000).max(1);
            return Err(ApiError::new(429, "rate_limited", "太頻繁了，請稍後再試").with("retry_after", retry));
        }
    }
    Ok(())
}

// ───── 登入狀態 ─────

/// 這個請求帶的登入 cookie 換成雜湊（沒帶、長度不對＝沒登入）
pub fn session_token_hash(req: &Request) -> Option<String> {
    let tok = web::cookie(req, web::SESSION_COOKIE)?;
    if tok.len() < 20 || tok.len() > 100 {
        return None;
    }
    Some(crypto::sha256_hex(tok.as_bytes()))
}

/// 查登入狀態的那一句：routes.rs 把它跟讀設定併成同一批送，少等一趟資料庫
pub fn session_stmt(db: &D1Database, token_hash: &str) -> worker::Result<D1PreparedStatement> {
    db::stmt(
        db,
        "SELECT s.id, s.user_id, s.stage, s.attempts, s.last_seen_at, s.expires_at,
                u.email, u.display_name, u.role, u.locale, u.is_active
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL",
        p![token_hash],
    )
}

/// 這個請求的登入狀態（不管是哪一段）。`row` 是 session_stmt 先查好的那一列（沒帶 cookie、查不到＝None）
pub async fn load_session(ctx: &mut Ctx, row: Option<Row>) -> R<()> {
    let Some(r) = row else { return Ok(()) };
    if r.i("expires_at") <= ctx.now || !r.b("is_active") {
        return Ok(());
    }
    let stage = r.s("stage");
    let idle_ms = ctx.settings.idle_timeout_minutes * 60_000;
    if stage == "full" && r.i("last_seen_at") + idle_ms <= ctx.now {
        db::run(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE id = ?", p![ctx.now, r.i("id")]).await?;
        return Ok(());
    }
    let Some(role) = Role::parse(&r.s("role")) else { return Ok(()) };
    if stage == "full" && ctx.now - r.i("last_seen_at") > 60_000 {
        // 一分鐘記一次「最後活動」：回應送出之後才在背景寫（routes.rs 的 touch_later），這一頁不用多等一趟
        ctx.touch_session = Some(r.i("id"));
    }
    ctx.session = Some(Session {
        id: r.i("id"),
        stage,
        attempts: r.i("attempts"),
        user: User { id: r.i("user_id"), email: r.s("email"), display_name: r.s("display_name"), role, locale: r.s("locale") },
    });
    Ok(())
}

pub fn full_session(ctx: &Ctx) -> bool {
    ctx.session.as_ref().map(|s| s.stage == "full").unwrap_or(false)
}

/// 開一個新的登入狀態，cookie 放進回應
async fn open_session(ctx: &mut Ctx, user_id: i64, stage: &str) -> R<()> {
    let tok = crypto::token();
    let h = crypto::sha256_hex(tok.as_bytes());
    let ttl = if stage == "full" { ctx.settings.session_max_hours * 3_600_000 } else { PARTIAL_MS };
    let ua: String = ctx.ua.chars().take(200).collect();
    db::run(
        &ctx.db,
        "INSERT INTO sessions (token_hash, user_id, stage, attempts, ip, user_agent, created_at, last_seen_at, expires_at) VALUES (?,?,?,0,?,?,?,?,?)",
        p![h, user_id, stage, ctx.ip.as_str(), ua, ctx.now, ctx.now, ctx.now + ttl],
    )
    .await?;
    ctx.cookies.push(web::session_cookie(&tok, ttl / 1000));
    Ok(())
}

async fn revoke_current(ctx: &Ctx) -> R<()> {
    if let Some(s) = &ctx.session {
        db::run(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", p![ctx.now, s.id]).await?;
    }
    Ok(())
}

fn enroll_json(secret: &[u8], email: &str) -> Value {
    let uri = crypto::otpauth_uri(secret, email);
    json!({ "secret": crypto::base32_encode(secret), "otpauth_uri": uri, "qr_svg": crypto::qr_svg(&uri) })
}

/// 產生新的兩步驟密鑰（還沒開），回傳給畫面掃描
async fn new_enrollment(ctx: &Ctx, user_id: i64, email: &str) -> R<Value> {
    let secret = crypto::new_totp_secret();
    db::run(
        &ctx.db,
        "UPDATE users SET totp_secret_enc = ?, totp_enabled = 0, totp_last_step = 0, updated_at = ? WHERE id = ?",
        p![crypto::seal_totp_secret(&secret), ctx.now, user_id],
    )
    .await?;
    Ok(enroll_json(&secret, email))
}

// ───── 第 2 節：登入 ─────

#[derive(Deserialize)]
struct LoginIn {
    #[serde(default)]
    email: String,
    #[serde(default)]
    password: String,
}

pub async fn login(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: LoginIn = web::read_json(req).await?;
    let email = normalize::normalize_email(&b.email).unwrap_or_else(|| b.email.trim().to_lowercase());
    rate_hit(ctx, &format!("login:ip:{}", ctx.ip), 15 * 60_000, 30).await?;
    rate_hit(ctx, &format!("login:em:{}", &crypto::sha256_hex(email.as_bytes())[..24]), 15 * 60_000, 15).await?;
    let u = db::first(
        &ctx.db,
        "SELECT id, email, password_hash, totp_enabled, is_active, locked_until FROM users WHERE email = ?",
        p![email.as_str()],
    )
    .await?;
    if let Some(u) = &u {
        if let Some(until) = u.oi("locked_until") {
            if until > ctx.now {
                return Err(ApiError::new(423, "locked", "密碼錯太多次，請稍後再試").with("retry_after", (until - ctx.now) / 1000 + 1));
            }
        }
    }
    let ok = match &u {
        Some(u) if u.b("is_active") && u.os("password_hash").is_some() => crypto::verify_password(&b.password, &u.s("password_hash")),
        _ => {
            // 不讓人從回應時間猜出帳號存不存在
            let _ = crypto::verify_password(&b.password, "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
            false
        }
    };
    let Some(u) = u.filter(|_| ok) else {
        if let Some(uid) = db::first(&ctx.db, "SELECT id FROM users WHERE email = ?", p![email.as_str()]).await?.map(|r| r.i("id")) {
            db::run(
                &ctx.db,
                "UPDATE users SET failed_logins = failed_logins + 1,
                   locked_until = CASE WHEN failed_logins + 1 >= ?1 THEN ?2 ELSE locked_until END,
                   updated_at = ?3 WHERE id = ?4",
                p![LOCK_AFTER, ctx.now + LOCK_MS, ctx.now, uid],
            )
            .await?;
            db::run(&ctx.db, "UPDATE users SET failed_logins = 0 WHERE id = ? AND failed_logins >= ?", p![uid, LOCK_AFTER]).await?;
            ctx.audit("login_failed", Some("user"), Some(uid.to_string()), Value::Null, None).await?;
        }
        return Err(ApiError::new(401, "bad_credentials", "帳號或密碼不對"));
    };
    let uid = u.i("id");
    db::run(&ctx.db, "UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?", p![uid]).await?;
    revoke_current(ctx).await?;
    if u.b("totp_enabled") {
        open_session(ctx, uid, "totp").await?;
        Ok(json!({ "next": "totp" }))
    } else {
        let enroll = new_enrollment(ctx, uid, &u.s("email")).await?;
        open_session(ctx, uid, "enroll").await?;
        Ok(json!({ "next": "enroll", "enroll": enroll }))
    }
}

#[derive(Deserialize)]
struct CodeIn {
    #[serde(default)]
    code: String,
}

/// 兩步驟（登入的第二段，或第一次設定）。成功就換成完整登入
async fn second_step(ctx: &mut Ctx, req: &mut Request, stage: &str) -> R<Value> {
    let b: CodeIn = web::read_json(req).await?;
    let Some(s) = ctx.session.clone().filter(|s| s.stage == stage) else {
        return Err(ApiError::auth());
    };
    if s.attempts >= MAX_TOTP_ATTEMPTS {
        revoke_current(ctx).await?;
        ctx.cookies.push(web::clear_cookie());
        return Err(ApiError::new(401, "auth_required", "錯太多次，請重新登入"));
    }
    let u = db::first(&ctx.db, "SELECT totp_secret_enc, totp_last_step, totp_enabled FROM users WHERE id = ?", p![s.user.id])
        .await?
        .ok_or_else(ApiError::auth)?;
    let secret = u.os("totp_secret_enc").and_then(|x| crypto::open_totp_secret(&x)).ok_or_else(ApiError::auth)?;
    let last = if stage == "enroll" { 0 } else { u.i("totp_last_step") };
    let code: String = b.code.chars().filter(|c| c.is_ascii_digit()).collect();
    let Some(step) = crypto::verify_totp(&secret, &code, ctx.now, last) else {
        db::run(&ctx.db, "UPDATE sessions SET attempts = attempts + 1 WHERE id = ?", p![s.id]).await?;
        return Err(ApiError::new(401, "bad_totp", "驗證碼不對"));
    };
    let changed = db::run(
        &ctx.db,
        "UPDATE users SET totp_enabled = 1, totp_last_step = ?1, last_login_at = ?2, updated_at = ?2 WHERE id = ?3 AND totp_last_step < ?1",
        p![step, ctx.now, s.user.id],
    )
    .await?;
    if changed.changes != 1 {
        return Err(ApiError::new(401, "bad_totp", "這組驗證碼已經用過了，請等下一組"));
    }
    revoke_current(ctx).await?;
    open_session(ctx, s.user.id, "full").await?;
    let action = if stage == "enroll" { "totp_enrolled" } else { "login" };
    ctx.audit(action, Some("user"), Some(s.user.id.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}

pub async fn totp(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    second_step(ctx, req, "totp").await
}

pub async fn enroll(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    second_step(ctx, req, "enroll").await
}

pub async fn logout(ctx: &mut Ctx) -> R<Value> {
    if let Some(s) = &ctx.session {
        ctx.audit("logout", Some("user"), Some(s.user.id.to_string()), Value::Null, None).await?;
    }
    revoke_current(ctx).await?;
    ctx.cookies.push(web::clear_cookie());
    Ok(json!({ "ok": true }))
}

async fn token_row(ctx: &Ctx, token: &str, kind: &str) -> R<db::Row> {
    rate_hit(ctx, &format!("token:ip:{}", ctx.ip), 15 * 60_000, 60).await?;
    let h = crypto::sha256_hex(token.trim().as_bytes());
    db::first(
        &ctx.db,
        "SELECT t.id, t.user_id, u.email, u.display_name, u.role, u.is_active
         FROM auth_tokens t LEFT JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.kind = ? AND t.used_at IS NULL AND t.expires_at > ?",
        p![h, kind, ctx.now],
    )
    .await?
    .filter(|r| kind == "setup" || r.b("is_active"))
    .ok_or_else(|| ApiError::new(404, "invalid_token", "連結無效或已過期"))
}

pub async fn setup_check(ctx: &mut Ctx, token: &str) -> R<Value> {
    token_row(ctx, token, "setup").await?;
    Ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct SetupIn {
    #[serde(default)]
    token: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    password: String,
}

pub fn check_name(name: &str) -> R<String> {
    let n = name.trim();
    if n.is_empty() || !web::text_len_ok(n, 40) {
        return Err(ApiError::invalid("display_name", "名稱要 1～40 字"));
    }
    Ok(n.to_string())
}

fn check_password(pw: &str) -> R<()> {
    if !crypto::password_ok(pw) {
        return Err(ApiError::new(422, "weak_password", "密碼至少 12 個字").with("field", "password"));
    }
    Ok(())
}

/// 第一位管理員（一次性連結）
pub async fn setup(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: SetupIn = web::read_json(req).await?;
    let t = token_row(ctx, &b.token, "setup").await?;
    let email = normalize::normalize_email(&b.email).ok_or_else(|| ApiError::invalid("email", "email 格式不對"))?;
    let name = check_name(&b.display_name)?;
    check_password(&b.password)?;
    if db::first(&ctx.db, "SELECT id FROM users WHERE email = ?", p![email.as_str()]).await?.is_some() {
        return Err(ApiError::new(409, "email_taken", "這個 email 已經有帳號了").with("field", "email"));
    }
    let res = db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL",
                p![ctx.now, t.i("id")],
            )?,
            db::stmt(
                &ctx.db,
                "INSERT INTO users (email, display_name, role, password_hash, created_at, updated_at)
                 SELECT ?, ?, 'admin', ?, ?, ? WHERE changes() = 1",
                p![email.as_str(), name.as_str(), crypto::hash_password(&b.password), ctx.now, ctx.now],
            )?,
        ],
    )
    .await?;
    let created = db::done(&res[1])?;
    if created.changes != 1 {
        return Err(ApiError::new(404, "invalid_token", "連結無效或已過期"));
    }
    let uid = created.last_row_id;
    ctx.audit("admin_setup", Some("user"), Some(uid.to_string()), Value::Null, None).await?;
    let enroll = new_enrollment(ctx, uid, &email).await?;
    revoke_current(ctx).await?;
    open_session(ctx, uid, "enroll").await?;
    Ok(json!({ "enroll": enroll }))
}

pub async fn invite_check(ctx: &mut Ctx, token: &str) -> R<Value> {
    let t = token_row(ctx, token, "invite").await?;
    Ok(json!({ "email": t.s("email"), "display_name": t.s("display_name"), "role": t.s("role") }))
}

#[derive(Deserialize)]
struct InviteIn {
    #[serde(default)]
    token: String,
    #[serde(default)]
    password: String,
    display_name: Option<String>,
}

pub async fn invite_accept(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: InviteIn = web::read_json(req).await?;
    let t = token_row(ctx, &b.token, "invite").await?;
    check_password(&b.password)?;
    let name = match b.display_name.as_deref().map(str::trim).filter(|x| !x.is_empty()) {
        Some(n) => check_name(n)?,
        None => t.s("display_name"),
    };
    let uid = t.i("user_id");
    let res = db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL", p![ctx.now, t.i("id")])?,
            db::stmt(
                &ctx.db,
                "UPDATE users SET password_hash = ?, display_name = ?, failed_logins = 0, locked_until = NULL, updated_at = ?
                 WHERE id = ? AND changes() = 1",
                p![crypto::hash_password(&b.password), name.as_str(), ctx.now, uid],
            )?,
        ],
    )
    .await?;
    if db::done(&res[1])?.changes != 1 {
        return Err(ApiError::new(404, "invalid_token", "連結無效或已過期"));
    }
    ctx.audit("invite_accepted", Some("user"), Some(uid.to_string()), Value::Null, None).await?;
    let enroll = new_enrollment(ctx, uid, &t.s("email")).await?;
    revoke_current(ctx).await?;
    open_session(ctx, uid, "enroll").await?;
    Ok(json!({ "enroll": enroll }))
}

/// 產生邀請連結（新帳號、重設）
pub async fn new_invite(ctx: &Ctx, user_id: i64) -> R<String> {
    let tok = crypto::token();
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND kind = 'invite' AND used_at IS NULL", p![ctx.now, user_id])?,
            db::stmt(
                &ctx.db,
                "INSERT INTO auth_tokens (token_hash, kind, user_id, created_by, expires_at, created_at) VALUES (?, 'invite', ?, ?, ?, ?)",
                p![crypto::sha256_hex(tok.as_bytes()), user_id, ctx.actor_id(), ctx.now + INVITE_MS, ctx.now],
            )?,
        ],
    )
    .await?;
    Ok(format!("{}/#/invite/{}", ctx.desk_url(), tok))
}

// ───── 第 3 節：自己 ─────

pub async fn me_json(ctx: &Ctx) -> R<Value> {
    let u = ctx.user();
    let sending = web::app_state(&ctx.db, "sending").await?;
    let day = ctx.settings.day_start(ctx.now);
    let r = db::first(
        &ctx.db,
        "SELECT COUNT(*) AS team, COALESCE(SUM(sent_by = ?), 0) AS me FROM outreach_messages
         WHERE send_method = 'cloudflare' AND sent_at >= ?",
        p![u.id, day],
    )
    .await?
    .unwrap_or_default();
    Ok(json!({
        "user": { "id": u.id, "email": u.email, "display_name": u.display_name, "role": u.role.as_str(), "locale": u.locale },
        "app": {
            "env": if ctx.is_dev() { "dev" } else { "production" },
            "desk_host": ctx.desk_host, "optout_host": ctx.optout_host,
            "sender_ready": ctx.settings.sender_ready(),
            "sending_paused": sending.get("paused").and_then(Value::as_bool).unwrap_or(false),
            "paused_reason": sending.get("reason").cloned().unwrap_or(Value::Null),
            "today_me": r.i("me"), "today_team": r.i("team"),
            "cap_me": ctx.settings.send_cap_per_user, "cap_team": ctx.settings.send_cap_team,
        }
    }))
}

#[derive(Deserialize)]
struct MePatch {
    display_name: Option<String>,
    locale: Option<String>,
}

pub async fn me_patch(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: MePatch = web::read_json(req).await?;
    let uid = ctx.uid();
    if let Some(n) = &b.display_name {
        let n = check_name(n)?;
        db::run(&ctx.db, "UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?", p![n.as_str(), ctx.now, uid]).await?;
        if let Some(s) = ctx.session.as_mut() {
            s.user.display_name = n;
        }
    }
    if let Some(l) = &b.locale {
        if !crate::codes::is_one_of(crate::codes::LOCALES, l) {
            return Err(ApiError::invalid("locale", "語言只能是 zh-Hant 或 zh-Hans"));
        }
        db::run(&ctx.db, "UPDATE users SET locale = ?, updated_at = ? WHERE id = ?", p![l.as_str(), ctx.now, uid]).await?;
        if let Some(s) = ctx.session.as_mut() {
            s.user.locale = l.clone();
        }
    }
    me_json(ctx).await
}

#[derive(Deserialize)]
struct PasswordIn {
    #[serde(default)]
    current: String,
    #[serde(default)]
    next: String,
    #[serde(default)]
    code: String,
}

pub async fn me_password(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: PasswordIn = web::read_json(req).await?;
    let uid = ctx.uid();
    rate_hit(ctx, &format!("pw:{uid}"), 15 * 60_000, 10).await?;
    let u = db::first(&ctx.db, "SELECT password_hash, totp_secret_enc, totp_last_step FROM users WHERE id = ?", p![uid])
        .await?
        .ok_or_else(ApiError::auth)?;
    if !crypto::verify_password(&b.current, &u.s("password_hash")) {
        return Err(ApiError::new(401, "bad_credentials", "目前的密碼不對").with("field", "current"));
    }
    let secret = u.os("totp_secret_enc").and_then(|x| crypto::open_totp_secret(&x)).ok_or_else(ApiError::auth)?;
    let code: String = b.code.chars().filter(|c| c.is_ascii_digit()).collect();
    let step = crypto::verify_totp(&secret, &code, ctx.now, u.i("totp_last_step"))
        .ok_or_else(|| ApiError::new(401, "bad_totp", "驗證碼不對").with("field", "code"))?;
    check_password(&b.next)?;
    let sid = ctx.session.as_ref().map(|s| s.id).unwrap_or(0);
    db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "UPDATE users SET password_hash = ?, totp_last_step = ?, updated_at = ? WHERE id = ?",
                p![crypto::hash_password(&b.next), step, ctx.now, uid],
            )?,
            db::stmt(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL", p![ctx.now, uid, sid])?,
            ctx.audit_stmt("password_changed", Some("user"), Some(uid.to_string()), Value::Null, None)?,
        ],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

pub async fn me_sessions(ctx: &mut Ctx) -> R<Value> {
    let cur = ctx.session.as_ref().map(|s| s.id).unwrap_or(0);
    let rows = db::all(
        &ctx.db,
        "SELECT id, created_at, last_seen_at, ip, user_agent FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? AND stage = 'full' ORDER BY last_seen_at DESC LIMIT 50",
        p![ctx.uid(), ctx.now],
    )
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({ "id": r.i("id"), "created_at": r.i("created_at"), "last_seen_at": r.i("last_seen_at"),
                    "ip": r.os("ip"), "user_agent": r.os("user_agent"), "current": r.i("id") == cur })
        })
        .collect();
    Ok(json!({ "items": items }))
}

pub async fn me_session_revoke(ctx: &mut Ctx, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let d = db::run(
        &ctx.db,
        "UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
        p![ctx.now, id, ctx.uid()],
    )
    .await?;
    if d.changes == 0 {
        return Err(ApiError::not_found());
    }
    if ctx.session.as_ref().map(|s| s.id) == Some(id) {
        ctx.cookies.push(web::clear_cookie());
    }
    ctx.audit("session_revoked", Some("session"), Some(id.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}
