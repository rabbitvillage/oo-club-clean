//! 首頁、系統通知、設定、寄信暫停、使用者、稽核、標籤（API.md 第 6、11 節）。

use serde::Deserialize;
use serde_json::{json, Map, Value};
use worker::Request;

use crate::auth;
use crate::codes;
use crate::creators::{self, Where};
use crate::db::{self, Row, RowExt, P};
use crate::mail;
use crate::normalize;
use crate::outreach;
use crate::p;
use crate::rules::{Role, Stage};
use crate::settings::{self, Settings};
use crate::web::{self, ApiError, Ctx, R};

const DAY: i64 = 86_400_000;
const ACTIVE: &str = "c.stage NOT IN ('declined', 'do_not_contact', 'excluded')";

// ───── 首頁 ─────

/// 首頁待辦的範圍：招募員看自己負責的，管理員看全部
fn scope(ctx: &Ctx) -> Where {
    let mut w = Where::default();
    w.add("c.deleted_at IS NULL", p![]);
    if !ctx.is_admin() {
        w.add("c.owner_id = ?", p![ctx.uid()]);
    }
    w
}

fn follow_up_where(ctx: &Ctx, from: Option<i64>, to: i64) -> Where {
    let mut w = scope(ctx);
    w.add(ACTIVE, p![]);
    w.add("c.next_follow_up_at IS NOT NULL AND c.next_follow_up_at < ?", p![to]);
    if let Some(f) = from {
        w.add("c.next_follow_up_at >= ?", p![f]);
    }
    w
}

fn new_replies_where(ctx: &Ctx) -> Where {
    let mut w = scope(ctx);
    w.add("EXISTS (SELECT 1 FROM replies r WHERE r.creator_id = c.id AND r.class_confirmed = 0)", p![]);
    w
}

/// 跟進都做完了、過了設定的天數還沒回：建議轉「婉拒（無回應）」
fn no_response_where(ctx: &Ctx) -> Where {
    let mut w = scope(ctx);
    w.add(
        "c.stage = 'contacted' AND c.next_follow_up_at IS NULL AND c.last_contacted_at IS NOT NULL AND c.last_contacted_at <= ?
         AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_contacted_at)",
        p![ctx.now - ctx.settings.no_response_days * DAY],
    );
    w
}

fn flag_where(ctx: &Ctx, col: &str) -> Where {
    let mut w = scope(ctx);
    w.add(&format!("c.{col} = 1"), p![]);
    w
}

fn count_stmt(ctx: &Ctx, w: &Where) -> worker::Result<worker::D1PreparedStatement> {
    db::stmt(&ctx.db, &format!("SELECT COUNT(*) AS n FROM creators c{}", w.sql()), w.params.clone())
}

fn first_n(r: &worker::D1Result) -> worker::Result<i64> {
    Ok(db::rows(r)?.first().map(|x| x.i("n")).unwrap_or(0))
}

pub async fn home(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let day = ctx.settings.day_start(ctx.now);
    let admin = ctx.is_admin();
    // 首頁要的全部放進同一批、一趟問完：Worker 在使用者附近的機房跑，到資料庫每一趟都要等
    //（2026-12-03 正式站一趟約 240 毫秒；原本分 8 趟，首頁要 2.5 秒）
    // 待辦的數字
    let mut stmts = vec![
        count_stmt(ctx, &follow_up_where(ctx, Some(day), day + DAY))?,
        count_stmt(ctx, &follow_up_where(ctx, None, day))?,
        count_stmt(ctx, &new_replies_where(ctx))?,
        count_stmt(ctx, &no_response_where(ctx))?,
        count_stmt(ctx, &flag_where(ctx, "possible_duplicate"))?,
        count_stmt(ctx, &flag_where(ctx, "needs_review_match"))?,
    ];
    if admin {
        stmts.push(db::stmt(
            &ctx.db,
            "SELECT COUNT(*) AS n FROM outreach_messages o JOIN creators c ON c.id = o.creator_id WHERE o.status = 'draft' AND c.deleted_at IS NULL",
            p![],
        )?);
        stmts.push(db::stmt(&ctx.db, "SELECT COUNT(*) AS n FROM inbound_mail WHERE status = 'unmatched'", p![])?);
        stmts.push(db::stmt(&ctx.db, "SELECT COUNT(*) AS n FROM dnc_lift_requests WHERE status = 'pending'", p![])?);
        stmts.push(db::stmt(&ctx.db, "SELECT COUNT(*) AS n FROM notices WHERE resolved_at IS NULL", p![])?);
    } else {
        stmts.push(db::stmt(
            &ctx.db,
            "SELECT COUNT(*) AS n FROM outreach_messages o JOIN creators c ON c.id = o.creator_id
             WHERE o.status = 'draft' AND c.deleted_at IS NULL AND o.created_by = ?",
            p![ctx.uid()],
        )?);
    }
    let k = stmts.len();
    // 上次備份、三份清單
    stmts.push(web::app_state_stmt(&ctx.db, "backup")?);
    stmts.push(creators::summaries_stmt(ctx, &follow_up_where(ctx, None, day + DAY), "c.next_follow_up_at ASC, c.id", 20, 0)?);
    stmts.push(creators::summaries_stmt(ctx, &new_replies_where(ctx), "c.last_reply_at DESC, c.id DESC", 20, 0)?);
    stmts.push(creators::summaries_stmt(ctx, &no_response_where(ctx), "c.last_contacted_at ASC, c.id", 20, 0)?);
    // 漏斗：照狀態歷史算「曾到達」（收回的匯入不算；依本人要求刪除的還算）
    let mut f = Where::default();
    f.add("(c.deleted_at IS NULL OR c.erased_at IS NOT NULL)", p![]);
    if let Some(s) = q.get("source").filter(|s| codes::is_one_of(codes::SOURCES, s)) {
        f.add("c.source = ?", p![s.as_str()]);
    }
    if let Some(cp) = q.get("campaign").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        f.add("c.campaign = ?", p![cp]);
    }
    match q.get("owner").map(String::as_str) {
        Some("me") => f.add("c.owner_id = ?", p![ctx.uid()]),
        Some("none") => f.add("c.owner_id IS NULL", p![]),
        Some(x) => {
            if let Ok(id) = x.parse::<i64>() {
                f.add("c.owner_id = ?", p![id]);
            }
        }
        None => {}
    }
    stmts.push(db::stmt(
        &ctx.db,
        &format!(
            "SELECT t.to_stage AS stage, COUNT(DISTINCT t.creator_id) AS n FROM stage_transitions t JOIN creators c ON c.id = t.creator_id{} GROUP BY t.to_stage",
            f.sql()
        ),
        f.params.clone(),
    )?);
    stmts.push(db::stmt(&ctx.db, &format!("SELECT c.stage AS stage, COUNT(*) AS n FROM creators c{} GROUP BY c.stage", f.sql()), f.params.clone())?);
    // 寄信暫停的狀態、今天寄了幾封
    stmts.push(web::app_state_stmt(&ctx.db, "sending")?);
    stmts.push(outreach::today_counts_stmt(ctx)?);

    let res = db::batch(&ctx.db, stmts).await?;
    let at = |i: usize| -> worker::Result<&worker::D1Result> { res.get(i).ok_or_else(|| worker::Error::RustError(format!("首頁第 {i} 句沒有回應"))) };
    let n = |i: usize| -> worker::Result<i64> { first_n(at(i)?) };
    let (unmatched, lifts, notices) = if admin { (n(7)?, n(8)?, n(9)?) } else { (0, 0, 0) };
    let backup = web::app_state_from(at(k)?)?;
    let backup_age = backup.get("at").and_then(db::as_i64).map(|at| (ctx.now - at).max(0) / DAY);
    let todo = json!({
        "follow_up_due": n(0)?, "overdue": n(1)?, "new_replies": n(2)?, "no_response_suggest": n(3)?,
        "duplicates": n(4)?, "review_match": n(5)?, "drafts": n(6)?,
        "unmatched_mail": unmatched, "lift_requests": lifts, "notices": notices, "backup_age_days": backup_age,
    });
    let lists = json!({
        "follow_up": creators::summaries_from(at(k + 1)?)?,
        "new_replies": creators::summaries_from(at(k + 2)?)?,
        "no_response": creators::summaries_from(at(k + 3)?)?,
    });
    let to_map = |r: &worker::D1Result| -> worker::Result<Map<String, Value>> {
        let mut m = Map::new();
        for x in db::rows(r)? {
            m.insert(x.s("stage"), json!(x.i("n")));
        }
        Ok(m)
    };
    let reached_all = to_map(at(k + 4)?)?;
    let current_all = to_map(at(k + 5)?)?;
    let mut reached = Map::new();
    let mut ended = Map::new();
    let mut current = Map::new();
    for s in Stage::ALL {
        let k = s.as_str();
        let cur = current_all.get(k).cloned().unwrap_or(json!(0));
        current.insert(k.into(), cur.clone());
        if s.is_terminal() {
            ended.insert(k.into(), cur);
        } else {
            reached.insert(k.into(), reached_all.get(k).cloned().unwrap_or(json!(0)));
        }
    }
    let s = outreach::sending_from(&web::app_state_from(at(k + 6)?)?);
    let (me, team) = outreach::today_counts_from(at(k + 7)?)?;
    Ok(json!({
        "todo": todo, "lists": lists,
        "funnel": { "reached": reached, "ended": ended, "current": current },
        "sending": { "paused": s.paused, "paused_reason": s.reason, "paused_at": s.at, "today_me": me, "today_team": team,
                     "cap_me": ctx.settings.send_cap_per_user, "cap_team": ctx.settings.send_cap_team,
                     "sender_ready": ctx.settings.sender_ready() },
    }))
}

// ───── 系統通知 ─────

pub async fn notices(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(
        &ctx.db,
        "SELECT id, kind, creator_id, detail, created_at FROM notices WHERE resolved_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 200",
        p![],
    )
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let cid = r.oi("creator_id");
            json!({ "id": r.i("id"), "kind": r.s("kind"), "creator_id": cid, "creator_ref": cid.map(|c| format!("c-{c}")),
                    "detail": r.j("detail"), "created_at": r.i("created_at") })
        })
        .collect();
    Ok(json!({ "items": items }))
}

pub async fn notice_resolve(ctx: &mut Ctx, id: &str) -> R<Value> {
    let nid = web::parse_id(id)?;
    let d = db::run(&ctx.db, "UPDATE notices SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL", p![ctx.now, ctx.uid(), nid]).await?;
    if d.changes == 0 {
        if db::scalar(&ctx.db, "SELECT COUNT(*) FROM notices WHERE id = ?", p![nid]).await? == 0 {
            return Err(ApiError::not_found());
        }
        return Ok(json!({ "ok": true }));
    }
    ctx.audit("notice_resolved", Some("notice"), Some(nid.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}

// ───── 設定 ─────

pub async fn settings_get(ctx: &mut Ctx) -> R<Value> {
    Ok(json!({ "values": ctx.settings.as_map(), "defaults": Settings::default().as_map() }))
}

/// 稽核裡只記「有改」的鍵（不是創作者資料，但也不必留原文）
const QUIET_KEYS: &[&str] = &["sender_name", "sender_info", "ip_allowlist"];

pub async fn settings_patch(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let body: Map<String, Value> = web::read_json(req).await?;
    if body.is_empty() {
        return Err(ApiError::invalid("settings", "沒有要改的設定"));
    }
    let defaults = Settings::default().as_map();
    let mut stmts = vec![];
    let mut changes = Map::new();
    for (k, v) in &body {
        if !defaults.contains_key(k) {
            return Err(ApiError::invalid(k, "沒有這個設定"));
        }
        settings::validate(k, v).map_err(|m| ApiError::invalid(k, m))?;
        if k == "ip_allowlist" && !settings::ip_allowed(v.as_str().unwrap_or(""), &ctx.ip) {
            return Err(ApiError::new(422, "would_lock_out", "白名單沒有包含你現在的 IP，存了你自己也會被擋在外面")
                .with("field", "ip_allowlist")
                .with("ip", ctx.ip.as_str()));
        }
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(key) DO UPDATE SET value = ?2, updated_by = ?3, updated_at = ?4",
            p![k.as_str(), v.to_string(), ctx.uid(), ctx.now],
        )?);
        changes.insert(k.clone(), if QUIET_KEYS.contains(&k.as_str()) { json!("changed") } else { v.clone() });
    }
    stmts.push(ctx.audit_stmt("settings_changed", Some("settings"), None, json!({ "changes": changes }), None)?);
    db::batch(&ctx.db, stmts).await?;
    ctx.settings = web::load_settings(&ctx.db).await?;
    settings_get(ctx).await
}

// ───── 寄信暫停 ─────

#[derive(Deserialize, Default)]
struct ReasonIn {
    #[serde(default)]
    reason: String,
    #[serde(default)]
    note: String,
}

pub async fn sending_pause(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: ReasonIn = web::read_json(req).await?;
    let r = b.reason.trim();
    if r.is_empty() || !web::text_len_ok(r, 500) {
        return Err(ApiError::invalid("reason", "請寫暫停的原因（500 字內）"));
    }
    mail::pause(ctx, r, false).await?;
    Ok(json!({ "ok": true }))
}

pub async fn sending_resume(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: ReasonIn = web::read_json(req).await?;
    let n = b.note.trim();
    if n.is_empty() || !web::text_len_ok(n, 500) {
        return Err(ApiError::invalid("note", "請寫恢復寄信的說明（例如處理了什麼，500 字內）"));
    }
    mail::resume(ctx, n).await?;
    Ok(json!({ "ok": true }))
}

// ───── 使用者 ─────

const USER_SELECT: &str = "SELECT u.id, u.email, u.display_name, u.role, u.is_active, u.totp_enabled, u.locale, u.last_login_at, u.created_at,
  EXISTS (SELECT 1 FROM auth_tokens t WHERE t.user_id = u.id AND t.kind = 'invite' AND t.used_at IS NULL AND t.expires_at > ?) AS pending_invite
FROM users u";

fn user_json(r: &Row) -> Value {
    json!({
        "id": r.i("id"), "email": r.s("email"), "display_name": r.s("display_name"), "role": r.s("role"),
        "is_active": r.b("is_active"), "totp_enabled": r.b("totp_enabled"), "locale": r.s("locale"),
        "last_login_at": r.oi("last_login_at"), "created_at": r.i("created_at"), "pending_invite": r.b("pending_invite"),
    })
}

async fn load_user(ctx: &Ctx, id: i64) -> R<Row> {
    db::first(&ctx.db, &format!("{USER_SELECT} WHERE u.id = ?"), p![ctx.now, id]).await?.ok_or_else(ApiError::not_found)
}

pub async fn users(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(&ctx.db, &format!("{USER_SELECT} ORDER BY u.is_active DESC, u.role, u.created_at"), p![ctx.now]).await?;
    Ok(json!({ "items": rows.iter().map(user_json).collect::<Vec<_>>() }))
}

#[derive(Deserialize)]
struct NewUser {
    #[serde(default)]
    email: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    role: String,
}

fn parse_role(r: &str) -> R<Role> {
    Role::parse(r).ok_or_else(|| ApiError::invalid("role", "角色只能是 admin（管理員）或 recruiter（招募員）"))
}

pub async fn user_create(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: NewUser = web::read_json(req).await?;
    let email = normalize::normalize_email(&b.email).ok_or_else(|| ApiError::invalid("email", "email 格式不對"))?;
    let name = auth::check_name(&b.display_name)?;
    let role = parse_role(&b.role)?;
    let d = db::run(
        &ctx.db,
        "INSERT INTO users (email, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        p![email.as_str(), name.as_str(), role.as_str(), ctx.now, ctx.now],
    )
    .await?;
    let uid = d.last_row_id;
    let url = auth::new_invite(ctx, uid).await?;
    ctx.audit("user_created", Some("user"), Some(uid.to_string()), json!({ "role": role.as_str() }), None).await?;
    Ok(json!({ "user": user_json(&load_user(ctx, uid).await?), "invite_url": url }))
}

#[derive(Deserialize)]
struct UserPatch {
    role: Option<String>,
    is_active: Option<bool>,
    display_name: Option<String>,
}

pub async fn user_patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let uid = web::parse_id(id)?;
    let b: UserPatch = web::read_json(req).await?;
    let cur = load_user(ctx, uid).await?;
    let role = match &b.role {
        Some(r) => Some(parse_role(r)?),
        None => None,
    };
    let name = match &b.display_name {
        Some(n) => Some(auth::check_name(n)?),
        None => None,
    };
    let was_admin = cur.s("role") == "admin" && cur.b("is_active");
    let stays_admin = role.map(|r| r == Role::Admin).unwrap_or(cur.s("role") == "admin") && b.is_active.unwrap_or(cur.b("is_active"));
    let demote = was_admin && !stays_admin;
    // 至少留一位啟用中的管理員（條件寫在同一句裡，兩位同時互降也擋得住）
    let d = db::run(
        &ctx.db,
        "UPDATE users SET role = COALESCE(?, role), is_active = COALESCE(?, is_active), display_name = COALESCE(?, display_name), updated_at = ?
         WHERE id = ? AND (? = 0 OR (SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?) > 0)",
        p![role.map(|r| r.as_str()), b.is_active, name.clone(), ctx.now, uid, demote, uid],
    )
    .await?;
    if d.changes == 0 {
        return Err(ApiError::new(422, "last_admin", "至少要留一位啟用中的管理員"));
    }
    if b.is_active == Some(false) {
        db::run(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", p![ctx.now, uid]).await?;
    }
    let mut detail = Map::new();
    if let Some(r) = role {
        detail.insert("role".into(), json!(r.as_str()));
    }
    if let Some(a) = b.is_active {
        detail.insert("is_active".into(), json!(a));
    }
    if name.is_some() {
        detail.insert("display_name".into(), json!("changed"));
    }
    ctx.audit("user_updated", Some("user"), Some(uid.to_string()), Value::Object(detail), None).await?;
    Ok(user_json(&load_user(ctx, uid).await?))
}

/// 重設：清掉密碼與兩步驟、登出所有裝置，給一個新的邀請連結
pub async fn user_reset(ctx: &mut Ctx, id: &str) -> R<Value> {
    let uid = web::parse_id(id)?;
    if uid == ctx.uid() {
        return Err(ApiError::new(422, "self_reset", "不能重設自己的帳號；要換密碼請到「我的帳號」"));
    }
    load_user(ctx, uid).await?;
    db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "UPDATE users SET password_hash = NULL, totp_secret_enc = NULL, totp_enabled = 0, totp_last_step = 0, failed_logins = 0,
                   locked_until = NULL, updated_at = ? WHERE id = ?",
                p![ctx.now, uid],
            )?,
            db::stmt(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", p![ctx.now, uid])?,
            ctx.audit_stmt("user_reset", Some("user"), Some(uid.to_string()), Value::Null, None)?,
        ],
    )
    .await?;
    let url = auth::new_invite(ctx, uid).await?;
    Ok(json!({ "invite_url": url }))
}

pub async fn user_revoke_sessions(ctx: &mut Ctx, id: &str) -> R<Value> {
    let uid = web::parse_id(id)?;
    load_user(ctx, uid).await?;
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", p![ctx.now, uid])?,
            ctx.audit_stmt("user_sessions_revoked", Some("user"), Some(uid.to_string()), Value::Null, None)?,
        ],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

// ───── 稽核 ─────

pub async fn audit_list(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let mut w = Where::default();
    if !ctx.is_admin() {
        w.add("l.actor_id = ?", p![ctx.uid()]);
    } else if let Some(a) = q.get("actor") {
        if a == "system" {
            w.add("l.actor_id IS NULL", p![]);
        } else if let Ok(n) = a.parse::<i64>() {
            w.add("l.actor_id = ?", p![n]);
        }
    }
    if let Some(a) = q.get("action").map(|s| s.trim()).filter(|s| !s.is_empty() && s.len() <= 60) {
        w.add("l.action = ?", p![a]);
    }
    if let Some(c) = q.get("cursor").and_then(|c| c.parse::<i64>().ok()) {
        w.add("l.id < ?", p![c]);
    }
    let limit = creators::page_limit(&q, 50);
    let mut ps = w.params.clone();
    ps.push(P::I(limit));
    let rows = db::all(
        &ctx.db,
        &format!(
            "SELECT l.id, l.occurred_at, l.actor_id, u.display_name AS actor_name, l.action, l.entity_type, l.entity_id, l.detail, l.reason, l.ip
             FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id{} ORDER BY l.id DESC LIMIT ?",
            w.sql()
        ),
        ps,
    )
    .await?;
    let next = if rows.len() as i64 == limit { rows.last().map(|r| r.i("id").to_string()) } else { None };
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({ "id": r.i("id"), "occurred_at": r.i("occurred_at"), "actor_id": r.oi("actor_id"), "actor_name": r.os("actor_name"),
                    "action": r.s("action"), "entity_type": r.os("entity_type"), "entity_id": r.os("entity_id"),
                    "detail": r.j("detail"), "reason": r.os("reason"), "ip": r.os("ip") })
        })
        .collect();
    Ok(json!({ "items": items, "next_cursor": next }))
}

// ───── 標籤 ─────

const TAG_SELECT: &str = "SELECT t.id, t.name, t.color, t.kind,
  (SELECT COUNT(*) FROM creator_tags ct JOIN creators c ON c.id = ct.creator_id WHERE ct.tag_id = t.id AND c.deleted_at IS NULL) AS n
FROM tags t";

fn tag_json(r: &Row) -> Value {
    json!({ "id": r.i("id"), "name": r.s("name"), "color": r.s("color"), "kind": r.s("kind"), "count": r.i("n") })
}

async fn load_tag(ctx: &Ctx, id: i64) -> R<Row> {
    db::first(&ctx.db, &format!("{TAG_SELECT} WHERE t.id = ?"), p![id]).await?.ok_or_else(ApiError::not_found)
}

pub async fn tags(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(&ctx.db, &format!("{TAG_SELECT} ORDER BY t.kind DESC, t.name"), p![]).await?;
    Ok(json!({ "items": rows.iter().map(tag_json).collect::<Vec<_>>() }))
}

#[derive(Deserialize)]
struct TagIn {
    name: Option<String>,
    color: Option<String>,
}

fn tag_name(n: &str) -> R<String> {
    let n = n.trim();
    if n.is_empty() || !web::text_len_ok(n, 30) || n.chars().any(char::is_control) {
        return Err(ApiError::invalid("name", "標籤名稱要 1～30 字"));
    }
    Ok(n.to_string())
}

fn tag_color(c: &str) -> R<String> {
    if !codes::is_one_of(codes::TAG_COLORS, c) {
        return Err(ApiError::invalid("color", "沒有這個顏色"));
    }
    Ok(c.to_string())
}

pub async fn tag_create(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: TagIn = web::read_json(req).await?;
    let name = tag_name(b.name.as_deref().unwrap_or(""))?;
    let color = tag_color(b.color.as_deref().unwrap_or("gray"))?;
    let d = db::run(
        &ctx.db,
        "INSERT INTO tags (name, color, kind, created_by, created_at) VALUES (?, ?, 'user', ?, ?)",
        p![name.as_str(), color.as_str(), ctx.uid(), ctx.now],
    )
    .await?;
    ctx.audit("tag_created", Some("tag"), Some(d.last_row_id.to_string()), Value::Null, None).await?;
    Ok(tag_json(&load_tag(ctx, d.last_row_id).await?))
}

pub async fn tag_patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let tid = web::parse_id(id)?;
    let b: TagIn = web::read_json(req).await?;
    let cur = load_tag(ctx, tid).await?;
    let name = match &b.name {
        Some(n) => Some(tag_name(n)?),
        None => None,
    };
    if name.is_some() && cur.s("kind") == "system" {
        return Err(ApiError::new(422, "system_tag", "系統標籤不能改名"));
    }
    let color = match &b.color {
        Some(c) => Some(tag_color(c)?),
        None => None,
    };
    db::run(&ctx.db, "UPDATE tags SET name = COALESCE(?, name), color = COALESCE(?, color) WHERE id = ?", p![name, color, tid]).await?;
    ctx.audit("tag_updated", Some("tag"), Some(tid.to_string()), Value::Null, None).await?;
    Ok(tag_json(&load_tag(ctx, tid).await?))
}

pub async fn tag_delete(ctx: &mut Ctx, id: &str) -> R<Value> {
    let tid = web::parse_id(id)?;
    let cur = load_tag(ctx, tid).await?;
    if cur.s("kind") == "system" {
        return Err(ApiError::new(422, "system_tag", "系統標籤不能刪"));
    }
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "DELETE FROM creator_tags WHERE tag_id = ?", p![tid])?,
            db::stmt(&ctx.db, "DELETE FROM tags WHERE id = ?", p![tid])?,
            ctx.audit_stmt("tag_deleted", Some("tag"), Some(tid.to_string()), json!({ "count": cur.i("n") }), None)?,
        ],
    )
    .await?;
    Ok(json!({ "ok": true }))
}
