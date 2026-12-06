//! 寄信（Cloudflare 寄信綁定）、自動暫停、收信（example.net 收信轉寄交給這裡）。

use js_sys::{Object, Reflect};
use mail_parser::{MessageParser, MimeHeaders};
use serde_json::{json, Value};
use wasm_bindgen::{JsCast, JsValue};
use worker::{EmailAddress, ForwardableEmailMessage, SendEmailBuilder};

use crate::db::{self, RowExt};
use crate::normalize;
use crate::outreach;
use crate::p;
use crate::web::{self, ApiError, Ctx, R};

// ───── 寄出 ─────

pub enum FailKind {
    /// 暫時的問題：放回草稿，可以再寄
    Retry,
    /// 收件人的問題：算退信
    Recipient,
    /// 這一則寄不出去
    Failed,
}

pub struct SendError {
    pub kind: FailKind,
    pub code: String,
    pub message: String,
    /// 要自動暫停寄信
    pub pause: bool,
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// 純文字內文轉成簡單的 HTML（退訂網址變連結）
pub fn html_body(body: &str, optout_url: &str) -> String {
    let esc = html_escape(body);
    let link = html_escape(optout_url);
    let esc = esc.replace(&link, &format!("<a href=\"{link}\">{link}</a>"));
    format!(
        "<!doctype html><html><body><div style=\"font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC',sans-serif;\
font-size:15px;line-height:1.7;color:#1d1d1f;white-space:pre-wrap\">{esc}</div></body></html>"
    )
}

fn error_code(e: &JsValue) -> (String, String) {
    let message = Reflect::get(e, &JsValue::from_str("message")).ok().and_then(|v| v.as_string()).unwrap_or_else(|| format!("{e:?}"));
    let code = Reflect::get(e, &JsValue::from_str("code"))
        .ok()
        .and_then(|v| v.as_string())
        .filter(|c| c.starts_with("E_"))
        .or_else(|| {
            let i = message.find("E_")?;
            let rest = &message[i..];
            let end = rest.find(|c: char| !(c.is_ascii_uppercase() || c == '_')).unwrap_or(rest.len());
            Some(rest[..end].to_string())
        })
        .unwrap_or_else(|| "E_UNKNOWN".into());
    (code, message.chars().take(300).collect())
}

pub fn classify(code: &str) -> (FailKind, bool) {
    match code {
        "E_RECIPIENT_SUPPRESSED" | "E_DELIVERY_FAILED" => (FailKind::Recipient, false),
        "E_ACCOUNT_SUSPENDED" => (FailKind::Failed, true),
        "E_VALIDATION_ERROR" => (FailKind::Failed, false),
        c if c.starts_with("E_HEADER") => (FailKind::Failed, false),
        _ => (FailKind::Retry, false),
    }
}

/// 寄一則外聯（成功回傳信件編號）
pub async fn send_outreach(ctx: &Ctx, oid: i64, to: &str, subject: &str, body: &str, optout_url: &str) -> Result<Option<String>, SendError> {
    let fail = |code: &str, message: String| {
        let (kind, pause) = classify(code);
        SendError { kind, code: code.to_string(), message, pause }
    };
    let mailer = ctx.env.send_email("MAIL").map_err(|e| fail("E_BINDING", e.to_string()))?;
    let s = &ctx.settings;
    let from_addr = normalize::normalize_email(&s.sender_address).unwrap_or_else(|| s.sender_address.clone());
    let from = EmailAddress::new(s.sender_name.trim(), &from_addr);
    let msg = SendEmailBuilder::new_with_email_address_and_str(&from, to, subject);
    msg.set_text(body);
    msg.set_html(&html_body(body, optout_url));
    let headers = Object::new();
    let set = |k: &str, v: &str| Reflect::set(&headers, &JsValue::from_str(k), &JsValue::from_str(v));
    let _ = set("List-Unsubscribe", &format!("<{optout_url}>"));
    let _ = set("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
    let _ = set("X-CRM-Ref", &format!("o-{oid}"));
    msg.set_headers(headers.unchecked_ref());
    match mailer.send_with_builder(&msg).await {
        Ok(r) => {
            let id = r.message_id();
            let id = clean_msgid(&id);
            Ok(if id.is_empty() { None } else { Some(id) })
        }
        Err(e) => {
            let (code, message) = error_code(e.as_ref());
            Err(fail(&code, message))
        }
    }
}

pub fn clean_msgid(s: &str) -> String {
    s.trim().trim_start_matches('<').trim_end_matches('>').trim().to_string()
}

// ───── 暫停 ─────

pub async fn pause(ctx: &Ctx, reason: &str, auto: bool) -> R<()> {
    let cur = outreach::sending_state(ctx).await?;
    if cur.paused {
        return Ok(());
    }
    let prev = web::app_state(&ctx.db, "sending").await?;
    let state = json!({ "paused": true, "reason": reason, "at": ctx.now, "by": ctx.actor_id(), "auto": auto,
                        "resumed_at": prev.get("resumed_at").cloned().unwrap_or(Value::Null) });
    let mut stmts = vec![web::set_app_state(&ctx.db, "sending", &state, ctx.now)?];
    if auto {
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT INTO notices (kind, detail, created_at) VALUES ('sending_paused', ?, ?)",
            p![json!({ "reason": reason }).to_string(), ctx.now],
        )?);
    }
    stmts.push(ctx.audit_stmt("sending_paused", Some("sending"), None, json!({ "reason": reason, "auto": auto }), None)?);
    db::batch(&ctx.db, stmts).await?;
    Ok(())
}

pub async fn resume(ctx: &Ctx, note: &str) -> R<()> {
    let state = json!({ "paused": false, "reason": Value::Null, "at": Value::Null, "resumed_at": ctx.now, "resumed_by": ctx.actor_id() });
    db::batch(
        &ctx.db,
        vec![
            web::set_app_state(&ctx.db, "sending", &state, ctx.now)?,
            ctx.audit_stmt("sending_resumed", Some("sending"), None, Value::Null, Some(note))?,
        ],
    )
    .await?;
    Ok(())
}

/// 最近 N 封（上次恢復之後）裡退信達到設定的封數，就自動暫停
pub async fn check_auto_pause(ctx: &Ctx) -> R<()> {
    let state = web::app_state(&ctx.db, "sending").await?;
    if state.get("paused").and_then(Value::as_bool).unwrap_or(false) {
        return Ok(());
    }
    let since = state.get("resumed_at").and_then(Value::as_i64).unwrap_or(0);
    let r = db::first(
        &ctx.db,
        "SELECT COUNT(*) AS n, COALESCE(SUM(status = 'bounced'), 0) AS b FROM (
           SELECT status FROM outreach_messages WHERE send_method = 'cloudflare' AND sent_at IS NOT NULL AND sent_at > ?
           ORDER BY sent_at DESC LIMIT ?)",
        p![since, ctx.settings.pause_window],
    )
    .await?
    .unwrap_or_default();
    if r.i("b") >= ctx.settings.pause_bounce_count {
        pause(ctx, "bounce", true).await?;
    }
    Ok(())
}

// ───── 收信 ─────

const MAX_RAW: f64 = 5.0 * 1024.0 * 1024.0;
const MAX_TEXT: usize = 20_000;

fn header_text(m: &mail_parser::Message, name: &'static str) -> Option<String> {
    m.header_raw(name).map(|s| s.trim().to_string())
}

fn ids_of(v: &mail_parser::HeaderValue) -> Vec<String> {
    if let Some(t) = v.as_text() {
        return vec![clean_msgid(t)];
    }
    v.as_text_list().map(|l| l.iter().map(|x| clean_msgid(x)).collect()).unwrap_or_default()
}

/// 退信（DSN）裡的 X-CRM-Ref 或 Final-Recipient
fn bounce_refs(raw: &str) -> (Option<i64>, Option<String>) {
    let mut oid = None;
    let mut rcpt = None;
    for line in raw.lines() {
        let l = line.trim();
        if oid.is_none() {
            if let Some(rest) = l.strip_prefix("X-CRM-Ref:").or_else(|| l.strip_prefix("x-crm-ref:")) {
                oid = rest.trim().strip_prefix("o-").and_then(|x| x.parse().ok());
            }
        }
        if rcpt.is_none() && l.to_ascii_lowercase().starts_with("final-recipient:") {
            rcpt = l.split(';').nth(1).map(|x| x.trim().to_lowercase());
        }
    }
    (oid, rcpt)
}

pub async fn receive(ctx: &Ctx, message: ForwardableEmailMessage) -> R<()> {
    if message.raw_size() > MAX_RAW {
        message.set_reject("Message too large");
        return Ok(());
    }
    let raw = message.raw_bytes().await?;
    let envelope_to = message.to();
    let Some(m) = MessageParser::default().parse(&raw) else {
        return Ok(());
    };
    let from = m
        .from()
        .and_then(|a| a.first())
        .and_then(|a| a.address())
        .map(str::to_string)
        .unwrap_or_else(|| message.from());
    let from_norm = normalize::normalize_email(&from).unwrap_or_else(|| from.to_lowercase());
    let subject = m.subject().map(|s| s.chars().take(300).collect::<String>());
    let msgid = m.message_id().map(clean_msgid);
    let mut refs = ids_of(m.in_reply_to());
    refs.extend(ids_of(m.references()));
    let in_reply_to = refs.first().cloned();
    let body: String = m.body_text(0).map(|b| b.chars().take(MAX_TEXT).collect()).unwrap_or_default();
    let attachments: Vec<String> = m.attachments().filter_map(|p| p.attachment_name().map(str::to_string)).take(50).collect();
    let local = from_norm.split('@').next().unwrap_or("");
    let is_report = m.content_type().map(|ct| {
        ct.c_type.eq_ignore_ascii_case("multipart")
            && ct.c_subtype.as_deref().map(|s| s.eq_ignore_ascii_case("report")).unwrap_or(false)
    }) == Some(true);
    let auto_sub = header_text(&m, "Auto-Submitted").map(|v| !v.eq_ignore_ascii_case("no")).unwrap_or(false);
    let precedence = header_text(&m, "Precedence").map(|v| v.to_lowercase()).unwrap_or_default();
    let subj_l = subject.clone().unwrap_or_default().to_lowercase();
    let kind = if is_report || local == "mailer-daemon" || local == "postmaster" {
        "bounce"
    } else if auto_sub
        || header_text(&m, "X-Autoreply").is_some()
        || header_text(&m, "X-Autorespond").is_some()
        || ["auto_reply", "bulk", "junk", "list"].contains(&precedence.as_str())
        || ["auto:", "automatic reply", "out of office", "自動回覆", "自动回复"].iter().any(|p| subj_l.starts_with(p))
    {
        "auto_reply"
    } else {
        "reply"
    };

    // 重複送來的同一封信
    if let Some(id) = &msgid {
        if db::first(&ctx.db, "SELECT id FROM inbound_mail WHERE message_id_header = ?", p![id.as_str()]).await?.is_some() {
            return Ok(());
        }
    }

    // 配對：退信看原信的編號；回信看 In-Reply-To／References，再看寄件地址
    let mut creator: Option<i64> = None;
    let mut bounce_outreach: Option<(i64, Option<i64>)> = None;
    if kind == "bounce" {
        let text = String::from_utf8_lossy(&raw);
        let (oid, rcpt) = bounce_refs(&text);
        let o = match (oid, rcpt) {
            (Some(oid), _) => db::first(&ctx.db, "SELECT id, creator_id, channel_id FROM outreach_messages WHERE id = ? AND status = 'sent'", p![oid]).await?,
            (None, Some(r)) => db::first(
                &ctx.db,
                "SELECT id, creator_id, channel_id FROM outreach_messages WHERE to_value = ? AND status = 'sent' AND send_method = 'cloudflare'
                 ORDER BY sent_at DESC LIMIT 1",
                p![r.as_str()],
            )
            .await?,
            _ => None,
        };
        if let Some(o) = o {
            creator = Some(o.i("creator_id"));
            bounce_outreach = Some((o.i("id"), o.oi("channel_id")));
        }
    } else {
        for r in &refs {
            if let Some(o) = db::first(
                &ctx.db,
                "SELECT o.creator_id FROM outreach_messages o JOIN creators c ON c.id = o.creator_id WHERE o.message_id_header = ? AND c.deleted_at IS NULL",
                p![r.as_str()],
            )
            .await?
            {
                creator = Some(o.i("creator_id"));
                break;
            }
        }
        if creator.is_none() {
            let rows = db::all(
                &ctx.db,
                "SELECT DISTINCT ch.creator_id FROM contact_channels ch JOIN creators c ON c.id = ch.creator_id
                 WHERE ch.type = 'email' AND ch.value_norm = ? AND c.deleted_at IS NULL LIMIT 2",
                p![from_norm.as_str()],
            )
            .await?;
            if rows.len() == 1 {
                creator = Some(rows[0].i("creator_id"));
            }
        }
    }
    let status = if creator.is_some() { "matched" } else { "unmatched" };
    let d = db::run(
        &ctx.db,
        "INSERT OR IGNORE INTO inbound_mail (received_at, from_addr, to_addr, subject, body_text, attachment_names, message_id_header,
           in_reply_to, kind, status, matched_creator_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        p![ctx.now, from_norm.as_str(), envelope_to.to_lowercase(), subject, body.as_str(),
           if attachments.is_empty() { None } else { Some(json!(attachments).to_string()) }, msgid, in_reply_to, kind, status, creator],
    )
    .await?;
    if d.changes == 0 {
        return Ok(());
    }
    let mail_id = d.last_row_id;
    if let Some((oid, chid)) = bounce_outreach {
        outreach::mark_bounced(ctx, oid, chid, Some("退信通知")).await?;
    } else if kind == "reply" {
        if let Some(cid) = creator {
            // 回到「未配對」交給管理員：這個人已經不在名單上或資料被清掉
            match outreach::attach_inbound(ctx, mail_id, cid).await {
                Ok(()) => {}
                Err(ApiError { status: 404, .. }) => {
                    db::run(&ctx.db, "UPDATE inbound_mail SET status = 'unmatched', matched_creator_id = NULL WHERE id = ?", p![mail_id]).await?;
                }
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}
