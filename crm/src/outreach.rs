//! 模板、外聯草稿、寄出、回覆、收件匣（API.md 第 7、8 節）。

use serde::Deserialize;
use serde_json::{json, Value};
use worker::Request;

use crate::codes;
use crate::creators::{self, Change, TxIn};
use crate::crypto;
use crate::db::{self, Row, RowExt, P};
use crate::mail;
use crate::p;
use crate::rules::Stage;
use crate::template;
use crate::web::{self, ApiError, Ctx, R};

// ───── 模板 ─────

fn template_json(r: &Row) -> Value {
    let check = template::check(r.os("subject").as_deref(), &r.s("body"));
    json!({ "id": r.i("id"), "name": r.s("name"), "language": r.s("language"), "kind": r.s("kind"), "channel": r.s("channel"),
            "subject": r.os("subject"), "body": r.s("body"), "version": r.i("version"), "is_active": r.b("is_active"),
            "updated_at": r.i("updated_at"), "check": check })
}

const TEMPLATE_COLS: &str = "id, name, language, kind, channel, subject, body, version, is_active, updated_at";

pub async fn templates(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(
        &ctx.db,
        &format!("SELECT {TEMPLATE_COLS} FROM message_templates ORDER BY is_active DESC, kind, channel, language, id"),
        p![],
    )
    .await?;
    let items: Vec<Value> = rows.iter().map(template_json).collect();
    Ok(json!({ "items": items, "placeholders": template::PLACEHOLDERS }))
}

#[derive(Deserialize)]
struct TemplateIn {
    name: Option<String>,
    language: Option<String>,
    kind: Option<String>,
    channel: Option<String>,
    #[serde(default, deserialize_with = "creators::double")]
    subject: Option<Option<String>>,
    body: Option<String>,
    is_active: Option<bool>,
}

fn check_template(name: &str, language: &str, kind: &str, channel: &str, subject: Option<&str>, body: &str) -> R<()> {
    if name.trim().is_empty() || !web::text_len_ok(name, 60) {
        return Err(ApiError::invalid("name", "名稱要 1～60 字"));
    }
    if !codes::is_one_of(codes::LOCALES, language) {
        return Err(ApiError::invalid("language", "語言只能是繁體或簡體"));
    }
    if !codes::is_one_of(codes::TEMPLATE_KINDS, kind) {
        return Err(ApiError::invalid("kind", "種類只能是首訊或跟進"));
    }
    if !codes::is_one_of(codes::TEMPLATE_CHANNELS, channel) {
        return Err(ApiError::invalid("channel", "管道只能是 email 或通訊軟體"));
    }
    if channel == "email" && subject.map(|s| s.trim().is_empty()).unwrap_or(true) {
        return Err(ApiError::invalid("subject", "email 模板要有主旨"));
    }
    if subject.map(|s| !web::text_len_ok(s, 200)).unwrap_or(false) || !web::text_len_ok(body, 5000) || body.trim().is_empty() {
        return Err(ApiError::invalid("body", "主旨最多 200 字、內文 1～5000 字"));
    }
    let c = template::check(subject, body);
    if !c.ok {
        return Err(ApiError::new(422, "template_invalid", "模板缺少必填的占位符或有不認得的占位符").with("missing", &c.missing).with("unknown", &c.unknown));
    }
    Ok(())
}

pub async fn template_create(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: TemplateIn = web::read_json(req).await?;
    let name = b.name.unwrap_or_default();
    let language = b.language.unwrap_or_default();
    let kind = b.kind.unwrap_or_default();
    let channel = b.channel.unwrap_or_default();
    let subject = b.subject.flatten().filter(|_| channel == "email");
    let body = b.body.unwrap_or_default();
    check_template(&name, &language, &kind, &channel, subject.as_deref(), &body)?;
    let d = db::run(
        &ctx.db,
        "INSERT INTO message_templates (name, language, kind, channel, subject, body, version, is_active, created_by, updated_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,1,?,?,?,?,?)",
        p![name.trim(), language.as_str(), kind.as_str(), channel.as_str(), subject, body.as_str(), b.is_active.unwrap_or(true),
           ctx.uid(), ctx.uid(), ctx.now, ctx.now],
    )
    .await?;
    ctx.audit("template_created", Some("template"), Some(d.last_row_id.to_string()), Value::Null, None).await?;
    template_by_id(ctx, d.last_row_id).await
}

async fn template_by_id(ctx: &Ctx, id: i64) -> R<Value> {
    let r = db::first(&ctx.db, &format!("SELECT {TEMPLATE_COLS} FROM message_templates WHERE id = ?"), p![id])
        .await?
        .ok_or_else(ApiError::not_found)?;
    Ok(template_json(&r))
}

pub async fn template_patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: TemplateIn = web::read_json(req).await?;
    let cur = db::first(&ctx.db, &format!("SELECT {TEMPLATE_COLS} FROM message_templates WHERE id = ?"), p![id])
        .await?
        .ok_or_else(ApiError::not_found)?;
    let name = b.name.unwrap_or_else(|| cur.s("name"));
    let language = b.language.unwrap_or_else(|| cur.s("language"));
    let kind = b.kind.unwrap_or_else(|| cur.s("kind"));
    let channel = b.channel.unwrap_or_else(|| cur.s("channel"));
    let subject = match b.subject {
        Some(s) => s,
        None => cur.os("subject"),
    }
    .filter(|_| channel == "email");
    let body = b.body.unwrap_or_else(|| cur.s("body"));
    let active = b.is_active.unwrap_or_else(|| cur.b("is_active"));
    check_template(&name, &language, &kind, &channel, subject.as_deref(), &body)?;
    let content_changed = subject != cur.os("subject") || body != cur.s("body") || language != cur.s("language");
    db::run(
        &ctx.db,
        "UPDATE message_templates SET name = ?, language = ?, kind = ?, channel = ?, subject = ?, body = ?, is_active = ?,
           version = version + ?, updated_by = ?, updated_at = ? WHERE id = ?",
        p![name.trim(), language.as_str(), kind.as_str(), channel.as_str(), subject, body.as_str(), active,
           if content_changed { 1 } else { 0 }, ctx.uid(), ctx.now, id],
    )
    .await?;
    ctx.audit("template_updated", Some("template"), Some(id.to_string()), json!({ "content_changed": content_changed, "is_active": active }), None)
        .await?;
    template_by_id(ctx, id).await
}

// ───── 草稿 ─────

/// 每一則外聯的退訂代碼（由編號算出來，不用另外存；資料庫只存它的雜湊）
pub fn optout_token(outreach_id: i64) -> String {
    crypto::ident_hash(&format!("optout:{outreach_id}"))[..40].to_string()
}

pub fn is_email_channel(t: &str) -> bool {
    t == "email"
}

/// 開 App 的連結
pub fn open_url(kind: &str, value: &str, subject: Option<&str>, body: &str) -> Option<String> {
    let enc = crypto::url_encode;
    match kind {
        "email" => Some(format!("mailto:{}?subject={}&body={}", value, enc(subject.unwrap_or("")), enc(body))),
        "telegram" => {
            let u = value.trim_start_matches('@');
            if u.is_empty() || u.contains('/') {
                None
            } else {
                Some(format!("https://t.me/{u}"))
            }
        }
        "whatsapp" => {
            let digits: String = value.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                None
            } else {
                Some(format!("https://wa.me/{digits}?text={}", enc(body)))
            }
        }
        "line" => {
            if value.starts_with("https://") {
                Some(value.to_string())
            } else {
                let id = value.trim_start_matches('@');
                if id.is_empty() {
                    None
                } else {
                    Some(format!("https://line.me/R/ti/p/~{}", enc(id)))
                }
            }
        }
        "discord" => value.strip_prefix("invite:").map(|c| format!("https://discord.gg/{c}")),
        "signal" => {
            let digits: String = value.chars().filter(|c| c.is_ascii_digit()).collect();
            if value.starts_with('+') && !digits.is_empty() {
                Some(format!("https://signal.me/#p/+{digits}"))
            } else {
                None
            }
        }
        _ => None,
    }
}

const DRAFT_SQL: &str = "SELECT o.id, o.creator_id, o.channel_id, o.channel_type, o.to_value, o.template_id, o.language, o.sequence_no,
   o.subject, o.body, o.status, o.created_by, o.sent_at, o.send_method,
   ch.value_norm AS ch_value, ch.status AS ch_status, ch.value_hash AS ch_hash,
   c.stage, c.is_dnc, c.suspected_minor, c.cooldown_until, c.deleted_at, c.version,
   (SELECT COUNT(*) FROM suppressions s WHERE s.identifier_hash = ch.value_hash) AS ch_suppressed
 FROM outreach_messages o JOIN creators c ON c.id = o.creator_id LEFT JOIN contact_channels ch ON ch.id = o.channel_id
 WHERE o.id = ?";

pub struct Sending {
    pub paused: bool,
    pub reason: Value,
    pub at: Value,
}

pub async fn sending_state(ctx: &Ctx) -> R<Sending> {
    Ok(sending_from(&web::app_state(&ctx.db, "sending").await?))
}

/// app_state 的 sending 那一列 → 寄信暫停的狀態（首頁把讀取併進自己的那一批）
pub fn sending_from(s: &Value) -> Sending {
    Sending {
        paused: s.get("paused").and_then(Value::as_bool).unwrap_or(false),
        reason: s.get("reason").cloned().unwrap_or(Value::Null),
        at: s.get("at").cloned().unwrap_or(Value::Null),
    }
}

/// 今天寄了幾封（只算 CRM 經 Cloudflare 寄的 email）
pub async fn today_counts(ctx: &Ctx) -> R<(i64, i64)> {
    Ok(today_counts_from(&today_counts_stmt(ctx)?.all().await?)?)
}

pub fn today_counts_stmt(ctx: &Ctx) -> worker::Result<worker::D1PreparedStatement> {
    db::stmt(
        &ctx.db,
        "SELECT COUNT(*) AS team, COALESCE(SUM(sent_by = ?), 0) AS me FROM outreach_messages WHERE send_method = 'cloudflare' AND sent_at >= ?",
        p![ctx.actor_id().unwrap_or(0), ctx.settings.day_start(ctx.now)],
    )
}

/// 回傳（我、全隊）
pub fn today_counts_from(r: &worker::D1Result) -> worker::Result<(i64, i64)> {
    let r = db::rows(r)?.into_iter().next().unwrap_or_default();
    Ok((r.i("me"), r.i("team")))
}

/// 寄前檢查
async fn draft_checks(ctx: &Ctx, r: &Row) -> R<Vec<Value>> {
    let email = is_email_channel(&r.s("channel_type"));
    let mut items: Vec<Value> = vec![];
    let mut push = |name: &str, ok: bool, code: &str| {
        items.push(json!({ "name": name, "ok": ok, "code": if ok { Value::Null } else { json!(code) } }));
    };
    let s = &ctx.settings;
    push("sender_ready", s.sender_ready(), "sender_not_ready");
    let paused = if email { sending_state(ctx).await?.paused } else { false };
    push("not_paused", !paused, "sending_paused");
    push("not_dnc", !r.b("is_dnc"), "dnc");
    push("not_minor", !r.b("suspected_minor"), "suspected_minor");
    let stage_ok = Stage::parse(&r.s("stage")).map(|x| x.can_outreach()).unwrap_or(false);
    push("stage_ok", stage_ok, "stage_not_ok");
    let cool = r.oi("cooldown_until").map(|c| c > ctx.now).unwrap_or(false);
    push("not_cooldown", !cool, "cooldown");
    let ch_status = r.s("ch_status");
    let ch_ok = r.oi("channel_id").is_some() && !r.s("ch_value").is_empty() && !["bounced", "invalid", "opted_out"].contains(&ch_status.as_str());
    push("channel_ok", ch_ok, "channel_unusable");
    push("channel_not_suppressed", ch_status != "suppressed" && r.i("ch_suppressed") == 0, "channel_suppressed");
    let text = format!("{}\n{}", r.s("subject"), r.s("body"));
    push("placeholders_filled", !template::unfilled(&text), "placeholder_left");
    push("has_optout_link", r.s("body").contains(&ctx.optout_url(&optout_token(r.i("id")))), "optout_link_missing");
    push("has_sender_info", !s.sender_info.trim().is_empty() && r.s("body").contains(s.sender_info.trim()), "sender_info_missing");
    if email {
        let (me, team) = today_counts(ctx).await?;
        push("cap_me", me < s.send_cap_per_user, "cap_me");
        push("cap_team", team < s.send_cap_team, "cap_team");
    } else {
        push("cap_me", true, "");
        push("cap_team", true, "");
    }
    Ok(items)
}

async fn draft_row(ctx: &Ctx, id: i64) -> R<Row> {
    let r = db::first(&ctx.db, DRAFT_SQL, p![id]).await?.ok_or_else(ApiError::not_found)?;
    if r.oi("deleted_at").is_some() {
        return Err(ApiError::not_found());
    }
    Ok(r)
}

async fn draft_json(ctx: &Ctx, id: i64) -> R<Value> {
    let r = draft_row(ctx, id).await?;
    let items = draft_checks(ctx, &r).await?;
    let ok = items.iter().all(|i| i.get("ok").and_then(Value::as_bool).unwrap_or(false));
    let value = r.os("ch_value").or_else(|| r.os("to_value")).unwrap_or_default();
    Ok(json!({
        "id": r.i("id"), "creator_id": r.i("creator_id"), "channel_id": r.oi("channel_id"), "channel_type": r.s("channel_type"),
        "channel_value": value, "template_id": r.oi("template_id"), "language": r.s("language"), "sequence_no": r.i("sequence_no"),
        "subject": r.os("subject"), "body": r.s("body"), "status": r.s("status"),
        "optout_url": ctx.optout_url(&optout_token(r.i("id"))),
        "open_url": open_url(&r.s("channel_type"), &value, r.os("subject").as_deref(), &r.s("body")),
        "check": { "ok": ok, "items": items },
    }))
}

#[derive(Deserialize)]
struct DraftIn {
    channel_id: Option<i64>,
    template_id: Option<i64>,
    language: Option<String>,
}

pub async fn draft_create(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let cid = web::parse_id(id)?;
    let b: DraftIn = web::read_json(req).await?;
    let chid = b.channel_id.ok_or_else(|| ApiError::invalid("channel_id", "請選聯絡管道"))?;
    let (core, _) = creators::load(ctx, cid).await?;
    if core.suspected_minor || core.is_dnc {
        return Err(ApiError::new(422, "send_blocked", "這個人不能聯絡").with("items", json!([{ "name": if core.suspected_minor { "not_minor" } else { "not_dnc" }, "ok": false }])));
    }
    let ch = db::first(&ctx.db, "SELECT id, type, value_norm FROM contact_channels WHERE id = ? AND creator_id = ?", p![chid, cid])
        .await?
        .ok_or_else(|| ApiError::invalid("channel_id", "找不到這個聯絡管道"))?;
    // 同一個管道已經有草稿：直接用那一則
    if let Some(d) = db::first(
        &ctx.db,
        "SELECT id FROM outreach_messages WHERE creator_id = ? AND channel_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1",
        p![cid, chid],
    )
    .await?
    {
        return draft_json(ctx, d.i("id")).await;
    }
    let kind_ch = if is_email_channel(&ch.s("type")) { "email" } else { "messaging" };
    let seq = db::scalar(&ctx.db, "SELECT COUNT(*) FROM outreach_messages WHERE creator_id = ? AND sent_at IS NOT NULL", p![cid]).await? + 1;
    let kind = if seq == 1 { "first" } else { "follow_up" };
    let lang = match b.language.as_deref() {
        Some(l) if codes::is_one_of(codes::LOCALES, l) => l.to_string(),
        _ => {
            if core.language.as_deref() == Some("zh-Hans") {
                "zh-Hans".into()
            } else {
                "zh-Hant".into()
            }
        }
    };
    let tpl = match b.template_id {
        Some(t) => db::first(&ctx.db, &format!("SELECT {TEMPLATE_COLS} FROM message_templates WHERE id = ? AND is_active = 1 AND channel = ?"), p![t, kind_ch])
            .await?
            .ok_or_else(|| ApiError::invalid("template_id", "這個模板不能用在這個管道（或沒有啟用）"))?,
        None => db::first(
            &ctx.db,
            &format!(
                "SELECT {TEMPLATE_COLS} FROM message_templates WHERE is_active = 1 AND channel = ? AND kind = ?
                 ORDER BY (language = ?) DESC, updated_at DESC LIMIT 1"
            ),
            p![kind_ch, kind, lang.as_str()],
        )
        .await?
        .ok_or_else(|| ApiError::new(422, "no_template", "還沒有可以用的模板，請管理員到「模板」啟用一個"))?,
    };
    let lang = tpl.s("language");
    let primary = db::first(
        &ctx.db,
        "SELECT platform, platform_name, handle, display_name FROM creator_accounts WHERE creator_id = ? ORDER BY is_primary DESC, id LIMIT 1",
        p![cid],
    )
    .await?
    .unwrap_or_default();
    let d = db::run(
        &ctx.db,
        "INSERT INTO outreach_messages (creator_id, channel_id, channel_type, to_value, template_id, template_version, language, sequence_no,
           subject, body, status, optout_token_hash, created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,NULL,'', 'draft', ?, ?, ?, ?)",
        p![cid, chid, ch.s("type"), ch.s("value_norm"), tpl.i("id"), tpl.i("version"), lang.as_str(), seq,
           format!("tmp:{}", crypto::token()), ctx.uid(), ctx.now, ctx.now],
    )
    .await?;
    let oid = d.last_row_id;
    let token = optout_token(oid);
    let handle = primary.os("handle").map(|h| format!("@{h}")).unwrap_or_default();
    let name = core.display_name.clone().or_else(|| primary.os("display_name")).unwrap_or_else(|| handle.clone());
    let platform = match primary.s("platform").as_str() {
        "other" => primary.s("platform_name"),
        p => template::platform_label(p).to_string(),
    };
    let me = ctx.user().display_name.clone();
    let optout = ctx.optout_url(&token);
    let vals = template::Values {
        name: &name,
        handle: &handle,
        platform: &platform,
        recruiter: &me,
        signature: &ctx.settings.sender_name,
        sender_info: &ctx.settings.sender_info,
        optout_url: &optout,
        hans: lang == "zh-Hans",
    };
    let subject = tpl.os("subject").filter(|_| kind_ch == "email").map(|s| template::render(&s, &vals));
    let body = template::render(&tpl.s("body"), &vals);
    db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "UPDATE outreach_messages SET subject = ?, body = ?, optout_token_hash = ? WHERE id = ?",
                p![subject, body.as_str(), crypto::sha256_hex(token.as_bytes()), oid],
            )?,
            ctx.audit_stmt("outreach_drafted", Some("outreach"), Some(oid.to_string()), json!({ "creator_id": cid, "template_id": tpl.i("id") }), None)?,
        ],
    )
    .await?;
    draft_json(ctx, oid).await
}

pub async fn draft_get(ctx: &mut Ctx, id: &str) -> R<Value> {
    draft_json(ctx, web::parse_id(id)?).await
}

#[derive(Deserialize)]
struct DraftPatch {
    subject: Option<String>,
    body: Option<String>,
}

pub async fn draft_patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: DraftPatch = web::read_json(req).await?;
    let r = draft_row(ctx, id).await?;
    if r.s("status") != "draft" {
        return Err(ApiError::new(422, "not_draft", "只有草稿能改"));
    }
    let subject = match b.subject {
        Some(s) if is_email_channel(&r.s("channel_type")) => Some(s),
        _ => r.os("subject"),
    };
    let body = b.body.unwrap_or_else(|| r.s("body"));
    if subject.as_deref().map(|s| !web::text_len_ok(s, 200)).unwrap_or(false) || !web::text_len_ok(&body, 6000) {
        return Err(ApiError::invalid("body", "主旨最多 200 字、內文最多 6000 字"));
    }
    db::run(
        &ctx.db,
        "UPDATE outreach_messages SET subject = ?, body = ?, updated_at = ? WHERE id = ? AND status = 'draft'",
        p![subject, body.as_str(), ctx.now, id],
    )
    .await?;
    draft_json(ctx, id).await
}

fn blocked(items: Vec<Value>) -> ApiError {
    let failed: Vec<Value> = items.into_iter().filter(|i| !i.get("ok").and_then(Value::as_bool).unwrap_or(false)).collect();
    ApiError::new(422, "send_blocked", "寄前檢查沒有過").with("items", failed)
}

/// 寄出（或手動送出）之後：更新外聯、跟進時間；合格的人轉「已聯絡」
async fn after_sent(ctx: &Ctx, r: &Row) -> R<()> {
    let cid = r.i("creator_id");
    let seq = r.i("sequence_no");
    let stage = Stage::parse(&r.s("stage")).unwrap_or(Stage::Pending);
    let s = &ctx.settings;
    let next = if seq <= s.max_follow_ups { Some(ctx.now + s.follow_up_days * 86_400_000) } else { None };
    let mut extra = Change::new();
    extra.sets.push(("last_contacted_at", P::I(ctx.now)));
    if stage == Stage::Qualified || stage == Stage::Contacted {
        extra.sets.push(("next_follow_up_at", P::from(next)));
        extra.sets.push(("follow_up_count", P::I((seq - 1).max(0))));
    }
    if stage == Stage::Qualified {
        let mut t = TxIn::to(Stage::Contacted);
        t.extra = extra;
        creators::transition(ctx, cid, t).await
    } else {
        let (core, _) = creators::load(ctx, cid).await?;
        creators::apply(ctx, cid, core.version, extra).await
    }
}

pub async fn send(ctx: &mut Ctx, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let r = draft_row(ctx, id).await?;
    if r.s("status") != "draft" {
        return Err(ApiError::new(422, "not_draft", "這一則已經處理過了"));
    }
    if !is_email_channel(&r.s("channel_type")) {
        return Err(ApiError::new(422, "use_mark_sent", "通訊軟體請自己送出，再按「已寄出」"));
    }
    let items = draft_checks(ctx, &r).await?;
    if !items.iter().all(|i| i.get("ok").and_then(Value::as_bool).unwrap_or(false)) {
        return Err(blocked(items));
    }
    // 先占住：同一則不會寄兩次
    let claim = db::run(&ctx.db, "UPDATE outreach_messages SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'draft'", p![ctx.now, id]).await?;
    if claim.changes != 1 {
        return Err(ApiError::new(422, "not_draft", "這一則已經處理過了"));
    }
    let to = r.s("ch_value");
    let token = optout_token(id);
    let result = mail::send_outreach(ctx, id, &to, r.os("subject").as_deref().unwrap_or(""), &r.s("body"), &ctx.optout_url(&token)).await;
    match result {
        Ok(message_id) => {
            db::batch(
                &ctx.db,
                vec![
                    db::stmt(
                        &ctx.db,
                        "UPDATE outreach_messages SET status = 'sent', send_method = 'cloudflare', delivery = 'queued', message_id_header = ?,
                           sent_by = ?, sent_at = ?, to_value = ?, error = NULL, updated_at = ? WHERE id = ?",
                        p![message_id, ctx.uid(), ctx.now, to.as_str(), ctx.now, id],
                    )?,
                    ctx.audit_stmt("outreach_sent", Some("outreach"), Some(id.to_string()), json!({ "creator_id": r.i("creator_id"), "method": "cloudflare" }), None)?,
                ],
            )
            .await?;
            after_sent(ctx, &r).await?;
            Ok(json!({ "ok": true, "creator": creators::detail(ctx, r.i("creator_id")).await? }))
        }
        Err(e) => {
            let (status, channel_status) = match e.kind {
                mail::FailKind::Retry => ("draft", None),
                mail::FailKind::Recipient => ("bounced", Some("bounced")),
                mail::FailKind::Failed => ("failed", None),
            };
            let mut stmts = vec![db::stmt(
                &ctx.db,
                "UPDATE outreach_messages SET status = ?, error = ?, updated_at = ?,
                   sent_at = CASE WHEN ? = 'bounced' THEN ? ELSE sent_at END,
                   send_method = CASE WHEN ? = 'bounced' THEN 'cloudflare' ELSE send_method END,
                   sent_by = CASE WHEN ? = 'bounced' THEN ? ELSE sent_by END,
                   delivery = CASE WHEN ? = 'bounced' THEN 'bounced' ELSE delivery END,
                   bounced_at = CASE WHEN ? = 'bounced' THEN ? ELSE bounced_at END
                 WHERE id = ?",
                p![status, e.code.as_str(), ctx.now, status, ctx.now, status, status, ctx.uid(), status, status, ctx.now, id],
            )?];
            if let (Some(cs), Some(chid)) = (channel_status, r.oi("channel_id")) {
                stmts.push(db::stmt(&ctx.db, "UPDATE contact_channels SET status = ?, updated_at = ? WHERE id = ? AND status NOT IN ('opted_out','suppressed')", p![cs, ctx.now, chid])?);
            }
            stmts.push(ctx.audit_stmt("outreach_send_failed", Some("outreach"), Some(id.to_string()), json!({ "code": e.code }), None)?);
            db::batch(&ctx.db, stmts).await?;
            if e.pause {
                mail::pause(ctx, &format!("cloudflare:{}", e.code), true).await?;
            }
            if status == "bounced" {
                mail::check_auto_pause(ctx).await?;
            }
            Err(ApiError::new(502, "send_failed", "寄信失敗").with("detail", e.code).with("message_detail", e.message))
        }
    }
}

pub async fn mark_sent(ctx: &mut Ctx, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let r = draft_row(ctx, id).await?;
    if r.s("status") != "draft" {
        return Err(ApiError::new(422, "not_draft", "這一則已經處理過了"));
    }
    if is_email_channel(&r.s("channel_type")) {
        return Err(ApiError::new(422, "use_send", "email 請用「寄出」，由 CRM 寄"));
    }
    let items = draft_checks(ctx, &r).await?;
    if !items.iter().all(|i| i.get("ok").and_then(Value::as_bool).unwrap_or(false)) {
        return Err(blocked(items));
    }
    let d = db::run(
        &ctx.db,
        "UPDATE outreach_messages SET status = 'sent', send_method = 'manual', sent_by = ?, sent_at = ?, to_value = ?, updated_at = ?
         WHERE id = ? AND status = 'draft'",
        p![ctx.uid(), ctx.now, r.s("ch_value"), ctx.now, id],
    )
    .await?;
    if d.changes != 1 {
        return Err(ApiError::new(422, "not_draft", "這一則已經處理過了"));
    }
    ctx.audit("outreach_sent", Some("outreach"), Some(id.to_string()), json!({ "creator_id": r.i("creator_id"), "method": "manual" }), None).await?;
    after_sent(ctx, &r).await?;
    Ok(json!({ "ok": true, "creator": creators::detail(ctx, r.i("creator_id")).await? }))
}

pub async fn cancel(ctx: &mut Ctx, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let d = db::run(&ctx.db, "UPDATE outreach_messages SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'draft'", p![ctx.now, id]).await?;
    if d.changes != 1 {
        return Err(ApiError::new(422, "not_draft", "只有草稿能取消"));
    }
    ctx.audit("outreach_cancelled", Some("outreach"), Some(id.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct BouncedIn {
    note: Option<String>,
}

/// 人工標退信
pub async fn bounced(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: BouncedIn = web::read_json(req).await?;
    let r = draft_row(ctx, id).await?;
    if r.s("status") != "sent" {
        return Err(ApiError::new(422, "not_sent", "只有已寄出的能標退信"));
    }
    mark_bounced(ctx, id, r.oi("channel_id"), b.note.as_deref()).await?;
    Ok(json!({ "ok": true, "creator": creators::detail(ctx, r.i("creator_id")).await? }))
}

pub async fn mark_bounced(ctx: &Ctx, oid: i64, channel_id: Option<i64>, note: Option<&str>) -> R<()> {
    let mut stmts = vec![db::stmt(
        &ctx.db,
        "UPDATE outreach_messages SET status = 'bounced', delivery = 'bounced', bounced_at = ?, updated_at = ? WHERE id = ? AND status = 'sent'",
        p![ctx.now, ctx.now, oid],
    )?];
    if let Some(chid) = channel_id {
        stmts.push(db::stmt(
            &ctx.db,
            "UPDATE contact_channels SET status = 'bounced', updated_at = ? WHERE id = ? AND status NOT IN ('opted_out','suppressed')",
            p![ctx.now, chid],
        )?);
    }
    stmts.push(ctx.audit_stmt("outreach_bounced", Some("outreach"), Some(oid.to_string()), Value::Null, note)?);
    db::batch(&ctx.db, stmts).await?;
    mail::check_auto_pause(ctx).await
}

// ───── 回覆 ─────

#[derive(Deserialize)]
struct ReplyIn {
    #[serde(default)]
    body: String,
    #[serde(default)]
    reply_class: String,
    channel_id: Option<i64>,
    received_at: Option<i64>,
}

/// 新增一筆回覆之後：更新最後回覆、取消跟進、已聯絡 → 已回覆；抱怨就暫停寄信
pub async fn after_reply(ctx: &Ctx, cid: i64, reply_class: &str, received_at: i64) -> R<()> {
    let (core, facts) = creators::load(ctx, cid).await?;
    let mut extra = Change::new();
    extra.sets.push(("next_follow_up_at", P::Null));
    // 只有比現在記的還新，才算「最新回覆」
    extra.side(
        "UPDATE creators SET last_reply_at = ?, latest_reply_class = ? WHERE id = ? AND (last_reply_at IS NULL OR last_reply_at <= ?)",
        p![received_at, reply_class, cid, received_at],
    );
    if core.stage == Stage::Contacted && facts.reply_count > 0 {
        let mut t = TxIn::to(Stage::Replied);
        t.extra = extra;
        creators::transition(ctx, cid, t).await?;
    } else {
        creators::apply(ctx, cid, core.version, extra).await?;
    }
    if reply_class == "complaint" {
        db::run(&ctx.db, "INSERT INTO notices (kind, creator_id, created_at) VALUES ('complaint', ?, ?)", p![cid, ctx.now]).await?;
        if ctx.settings.pause_on_complaint {
            mail::pause(ctx, "complaint", true).await?;
        }
    }
    Ok(())
}

pub async fn reply_add(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let cid = web::parse_id(id)?;
    let b: ReplyIn = web::read_json(req).await?;
    let body = web::clean(Some(&b.body)).ok_or_else(|| ApiError::invalid("body", "請貼上回覆內容"))?;
    if !web::text_len_ok(&body, 10000) {
        return Err(ApiError::invalid("body", "回覆最多 10000 字"));
    }
    if !codes::is_one_of(codes::REPLY_CLASSES, &b.reply_class) {
        return Err(ApiError::invalid("reply_class", "請選回覆分類"));
    }
    let (core, _) = creators::load(ctx, cid).await?;
    if core.suspected_minor {
        return Err(ApiError::new(422, "minor_locked", "疑似未成年的人不能登錄回覆"));
    }
    let at = b.received_at.filter(|t| *t > 0 && *t <= ctx.now + 60_000).unwrap_or(ctx.now);
    let ch = match b.channel_id {
        Some(chid) => Some(
            db::first(&ctx.db, "SELECT id, type FROM contact_channels WHERE id = ? AND creator_id = ?", p![chid, cid])
                .await?
                .ok_or_else(|| ApiError::invalid("channel_id", "找不到這個聯絡管道"))?,
        ),
        None => None,
    };
    let confirmed = b.reply_class != "unknown";
    db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "INSERT INTO replies (creator_id, channel_id, received_at, source, channel_type, body, reply_class, class_confirmed,
                   confirmed_by, confirmed_at, created_by, created_at) VALUES (?,?,?, 'manual', ?,?,?,?,?,?,?,?)",
                p![cid, ch.as_ref().map(|c| c.i("id")), at, ch.as_ref().map(|c| c.s("type")), body.as_str(), b.reply_class.as_str(),
                   confirmed, if confirmed { ctx.actor_id() } else { None }, if confirmed { Some(ctx.now) } else { None }, ctx.uid(), ctx.now],
            )?,
            db::stmt(
                &ctx.db,
                "UPDATE outreach_messages SET delivery = 'delivered', updated_at = ? WHERE id = (SELECT id FROM outreach_messages
                   WHERE creator_id = ? AND status = 'sent' AND (? IS NULL OR channel_id = ?) ORDER BY sent_at DESC LIMIT 1)",
                p![ctx.now, cid, b.channel_id, b.channel_id],
            )?,
            ctx.audit_stmt("reply_added", Some("creator"), Some(cid.to_string()), json!({ "reply_class": b.reply_class }), None)?,
        ],
    )
    .await?;
    after_reply(ctx, cid, &b.reply_class, at).await?;
    creators::detail(ctx, cid).await
}

#[derive(Deserialize)]
struct ReplyPatch {
    #[serde(default)]
    reply_class: String,
    #[serde(default)]
    confirm: bool,
}

pub async fn reply_patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let rid = web::parse_id(id)?;
    let b: ReplyPatch = web::read_json(req).await?;
    if !codes::is_one_of(codes::REPLY_CLASSES, &b.reply_class) {
        return Err(ApiError::invalid("reply_class", "請選回覆分類"));
    }
    let r = db::first(
        &ctx.db,
        "SELECT r.creator_id, r.reply_class, (SELECT r2.id FROM replies r2 WHERE r2.creator_id = r.creator_id ORDER BY r2.received_at DESC, r2.id DESC LIMIT 1) AS latest_id
         FROM replies r JOIN creators c ON c.id = r.creator_id WHERE r.id = ? AND c.deleted_at IS NULL",
        p![rid],
    )
    .await?
    .ok_or_else(ApiError::not_found)?;
    let cid = r.i("creator_id");
    let confirm = b.confirm && b.reply_class != "unknown";
    db::run(
        &ctx.db,
        "UPDATE replies SET reply_class = ?, class_confirmed = ?, confirmed_by = ?, confirmed_at = ? WHERE id = ?",
        p![b.reply_class.as_str(), confirm, if confirm { ctx.actor_id() } else { None }, if confirm { Some(ctx.now) } else { None }, rid],
    )
    .await?;
    let (core, _) = creators::load(ctx, cid).await?;
    let mut ch = Change::new();
    if r.i("latest_id") == rid {
        ch.sets.push(("latest_reply_class", P::from(b.reply_class.as_str())));
    }
    ch.audit(ctx.audit_sql("reply_classified", Some("reply"), Some(rid.to_string()), json!({ "from": r.s("reply_class"), "to": b.reply_class }), None));
    creators::apply(ctx, cid, core.version, ch).await?;
    if b.reply_class == "complaint" && r.s("reply_class") != "complaint" {
        db::run(&ctx.db, "INSERT INTO notices (kind, creator_id, created_at) VALUES ('complaint', ?, ?)", p![cid, ctx.now]).await?;
        if ctx.settings.pause_on_complaint {
            mail::pause(ctx, "complaint", true).await?;
        }
    }
    creators::detail(ctx, cid).await
}

// ───── 收件匣（配不上的信）─────

pub async fn inbox(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let all = q.get("status").map(String::as_str) == Some("all");
    let rows = db::all(
        &ctx.db,
        &format!(
            "SELECT id, received_at, from_addr, subject, body_text, attachment_names, kind, status, matched_creator_id FROM inbound_mail
             {} ORDER BY received_at DESC LIMIT 200",
            if all { "" } else { "WHERE status = 'unmatched'" }
        ),
        p![],
    )
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({ "id": r.i("id"), "received_at": r.i("received_at"), "from_addr": r.s("from_addr"), "subject": r.os("subject"),
                    "body_text": r.os("body_text"), "attachment_names": r.j("attachment_names"), "kind": r.s("kind"),
                    "status": r.s("status"), "matched_creator_id": r.oi("matched_creator_id") })
        })
        .collect();
    Ok(json!({ "items": items }))
}

#[derive(Deserialize)]
struct AssignIn {
    creator_id: Option<i64>,
}

/// 把一封信變成某人的回覆
pub async fn attach_inbound(ctx: &Ctx, mail_id: i64, cid: i64) -> R<()> {
    let m = db::first(&ctx.db, "SELECT * FROM inbound_mail WHERE id = ?", p![mail_id]).await?.ok_or_else(ApiError::not_found)?;
    let from = m.s("from_addr");
    let ch = db::first(
        &ctx.db,
        "SELECT id FROM contact_channels WHERE creator_id = ? AND type = 'email' AND value_norm = ? LIMIT 1",
        p![cid, from.to_lowercase()],
    )
    .await?
    .map(|r| r.i("id"));
    let outreach = match m.os("in_reply_to") {
        Some(irt) => db::first(&ctx.db, "SELECT id FROM outreach_messages WHERE message_id_header = ? AND creator_id = ?", p![irt, cid])
            .await?
            .map(|r| r.i("id")),
        None => None,
    };
    let at = m.i("received_at");
    db::batch(
        &ctx.db,
        vec![
            db::stmt(
                &ctx.db,
                "INSERT OR IGNORE INTO replies (creator_id, channel_id, outreach_id, inbound_id, received_at, source, channel_type, subject, body,
                   reply_class, class_confirmed, message_id_header, created_at) VALUES (?,?,?,?,?, 'email', 'email', ?, ?, 'unknown', 0, ?, ?)",
                p![cid, ch, outreach, mail_id, at, m.os("subject"), m.s("body_text"), m.os("message_id_header"), ctx.now],
            )?,
            db::stmt(
                &ctx.db,
                "UPDATE inbound_mail SET status = 'matched', matched_creator_id = ?, handled_by = ?, handled_at = ? WHERE id = ?",
                p![cid, ctx.actor_id(), ctx.now, mail_id],
            )?,
            db::stmt(
                &ctx.db,
                "UPDATE outreach_messages SET delivery = 'delivered', updated_at = ? WHERE id = COALESCE(?, (SELECT id FROM outreach_messages
                   WHERE creator_id = ? AND status = 'sent' AND send_method = 'cloudflare' ORDER BY sent_at DESC LIMIT 1))",
                p![ctx.now, outreach, cid],
            )?,
        ],
    )
    .await?;
    after_reply(ctx, cid, "unknown", at).await
}

pub async fn inbox_assign(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let mid = web::parse_id(id)?;
    let b: AssignIn = web::read_json(req).await?;
    let cid = b.creator_id.ok_or_else(|| ApiError::invalid("creator_id", "請選是哪一位創作者"))?;
    let m = db::first(&ctx.db, "SELECT status, kind FROM inbound_mail WHERE id = ?", p![mid]).await?.ok_or_else(ApiError::not_found)?;
    if m.s("status") == "matched" {
        return Err(ApiError::new(422, "already_matched", "這封信已經配對過了"));
    }
    creators::load(ctx, cid).await?;
    attach_inbound(ctx, mid, cid).await?;
    ctx.audit("inbox_assigned", Some("inbound_mail"), Some(mid.to_string()), json!({ "creator_id": cid }), None).await?;
    Ok(json!({ "ok": true }))
}

pub async fn inbox_dismiss(ctx: &mut Ctx, id: &str) -> R<Value> {
    let mid = web::parse_id(id)?;
    let d = db::run(
        &ctx.db,
        "UPDATE inbound_mail SET status = 'dismissed', handled_by = ?, handled_at = ? WHERE id = ? AND status = 'unmatched'",
        p![ctx.uid(), ctx.now, mid],
    )
    .await?;
    if d.changes == 0 {
        return Err(ApiError::not_found());
    }
    ctx.audit("inbox_dismissed", Some("inbound_mail"), Some(mid.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}
