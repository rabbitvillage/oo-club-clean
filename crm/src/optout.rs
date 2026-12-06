//! 對外的退訂頁（optout.example.net/u/{代碼}）：打開只顯示確認，按了（或信頭的一鍵退訂）才生效。

use serde_json::json;
use worker::{Method, Request, Response};

use crate::auth;
use crate::creators;
use crate::crypto;
use crate::db::{self, RowExt};
use crate::p;
use crate::web::{self, Ctx};

struct Text {
    lang: &'static str,
    title: &'static str,
    ask: &'static str,
    button: &'static str,
    done_title: &'static str,
    done: &'static str,
    invalid_title: &'static str,
    invalid: &'static str,
    error: &'static str,
    from: &'static str,
    switch: &'static str,
    switch_lang: &'static str,
}

const HANT: Text = Text {
    lang: "zh-Hant",
    title: "不想再收到我們的訊息？",
    ask: "按下「確認退訂」之後，我們就不會再寄信或傳訊息給你。",
    button: "確認退訂",
    done_title: "已經退訂",
    done: "我們不會再聯絡你。如果是按錯了，回覆原來那封信告訴我們就可以。",
    invalid_title: "連結無效",
    invalid: "這個退訂連結無效或已經過期。",
    error: "現在無法處理，請稍後再試一次。",
    from: "寄件者",
    switch: "简体",
    switch_lang: "zh-Hans",
};

const HANS: Text = Text {
    lang: "zh-Hans",
    title: "不想再收到我们的消息？",
    ask: "按下“确认退订”之后，我们就不会再给你发邮件或消息。",
    button: "确认退订",
    done_title: "已经退订",
    done: "我们不会再联系你。如果是误操作，回复原来那封邮件告诉我们即可。",
    invalid_title: "链接无效",
    invalid: "这个退订链接无效或已经过期。",
    error: "现在无法处理，请稍后再试一次。",
    from: "发件人",
    switch: "繁體",
    switch_lang: "zh-Hant",
};

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

const STYLE: &str = "*{box-sizing:border-box}html,body{margin:0;height:100%}\
body{font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang TC','PingFang SC','Noto Sans TC','Noto Sans SC',sans-serif;\
background:#f5f5f7;color:#1d1d1f;display:flex;align-items:center;justify-content:center;padding:24px;-webkit-font-smoothing:antialiased}\
main{background:#fff;border-radius:22px;box-shadow:0 2px 24px rgba(0,0,0,.06);padding:40px 32px;max-width:420px;width:100%;text-align:center}\
h1{font-size:24px;font-weight:600;letter-spacing:-.01em;margin:0 0 12px}p{font-size:16px;line-height:1.6;color:#424245;margin:0 0 28px}\
button{appearance:none;border:0;border-radius:980px;background:#0071e3;color:#fff;font:inherit;font-size:17px;font-weight:500;\
padding:13px 28px;cursor:pointer;width:100%;transition:background .2s ease,transform .1s ease}button:hover{background:#0077ed}\
button:active{transform:scale(.98)}.ok{width:56px;height:56px;border-radius:50%;background:#e8f5ec;color:#1a7f37;font-size:28px;\
line-height:56px;margin:0 auto 18px}.from{font-size:13px;color:#86868b;margin:24px 0 0}nav{margin-top:18px}\
nav a{font-size:13px;color:#0066cc;text-decoration:none}\
@media (prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}main{background:#1c1c1e;box-shadow:none}p{color:#c7c7cc}\
.ok{background:#16351f;color:#4cd964}}@media (prefers-reduced-motion:reduce){button{transition:none}}";

fn page(t: &Text, inner: &str, sender: &str, switch_href: Option<&str>) -> String {
    let from = if sender.trim().is_empty() { String::new() } else { format!("<p class=\"from\">{}：{}</p>", t.from, esc(sender)) };
    let nav = match switch_href {
        Some(h) => format!("<nav><a href=\"{}\" lang=\"{}\">{}</a></nav>", esc(h), t.switch_lang, t.switch),
        None => String::new(),
    };
    format!(
        "<!doctype html><html lang=\"{}\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<meta name=\"robots\" content=\"noindex\"><title>{}</title><style>{STYLE}</style></head><body><main>{inner}{from}{nav}</main></body></html>",
        t.lang, t.title
    )
}

fn token_ok(t: &str) -> bool {
    t.len() == 40 && t.bytes().all(|c| c.is_ascii_hexdigit())
}

pub async fn handle(ctx: &mut Ctx, req: &mut Request, token: &str) -> worker::Result<Response> {
    let q = web::query_map(req);
    let forced = q.get("lang").map(String::as_str);
    if auth::rate_hit(ctx, &format!("optout:ip:{}", ctx.ip), 10 * 60_000, 60).await.is_err() {
        return web::html_response(429, &page(&HANT, &format!("<h1>{}</h1><p>{}</p>", HANT.title, HANT.error), "", None));
    }
    let row = if token_ok(token) {
        db::first(
            &ctx.db,
            "SELECT o.id, o.creator_id, o.channel_id, o.language, c.deleted_at FROM outreach_messages o JOIN creators c ON c.id = o.creator_id
             WHERE o.optout_token_hash = ?",
            p![crypto::sha256_hex(token.as_bytes())],
        )
        .await?
    } else {
        None
    };
    let lang = forced.map(str::to_string).or_else(|| row.as_ref().map(|r| r.s("language"))).unwrap_or_else(|| "zh-Hant".into());
    let t = if lang == "zh-Hans" { &HANS } else { &HANT };
    let switch = format!("/u/{}?lang={}", if token_ok(token) { token } else { "" }, t.switch_lang);
    let sender = ctx.settings.sender_name.clone();
    let Some(r) = row else {
        return web::html_response(404, &page(t, &format!("<h1>{}</h1><p>{}</p>", t.invalid_title, t.invalid), &sender, None));
    };
    let done_html = format!("<div class=\"ok\" aria-hidden=\"true\">✓</div><h1>{}</h1><p>{}</p>", t.done_title, t.done);
    if req.method() == Method::Post {
        match opt_out(ctx, &r).await {
            Ok(()) => web::html_response(200, &page(t, &done_html, &sender, None)),
            Err(e) => {
                worker::console_error!("optout: {} {}", e.code, e.message);
                web::html_response(500, &page(t, &format!("<h1>{}</h1><p>{}</p>", t.title, t.error), &sender, None))
            }
        }
    } else {
        let already = match r.oi("channel_id") {
            Some(ch) => db::scalar(&ctx.db, "SELECT COUNT(*) FROM contact_channels WHERE id = ? AND status = 'opted_out'", p![ch]).await? > 0,
            None => r.oi("deleted_at").is_some(),
        };
        if already {
            return web::html_response(200, &page(t, &done_html, &sender, Some(&switch)));
        }
        let form = format!(
            "<h1>{}</h1><p>{}</p><form method=\"post\" action=\"/u/{}?lang={}\"><button type=\"submit\">{}</button></form>",
            t.title, t.ask, token, t.lang, t.button
        );
        web::html_response(200, &page(t, &form, &sender, Some(&switch)))
    }
}

/// 退訂：這個人轉「不再聯絡」（所有帳號與聯絡方式都寫進名單）、取消待發外聯、通知管理員
async fn opt_out(ctx: &Ctx, r: &db::Row) -> web::R<()> {
    let cid = r.i("creator_id");
    let oid = r.i("id");
    if r.oi("deleted_at").is_none() {
        creators::make_dnc(ctx, cid, "optout_link", None, true).await?;
    }
    let mut stmts = vec![];
    if let Some(ch) = r.oi("channel_id") {
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, creator_id, reason, created_at)
             SELECT type, value_hash, creator_id, 'optout_link', ? FROM contact_channels WHERE id = ? AND value_norm <> ''",
            p![ctx.now, ch],
        )?);
        stmts.push(db::stmt(&ctx.db, "UPDATE contact_channels SET status = 'opted_out', updated_at = ? WHERE id = ?", p![ctx.now, ch])?);
    }
    stmts.push(db::stmt(
        &ctx.db,
        "INSERT INTO notices (kind, creator_id, detail, created_at) VALUES ('optout', ?, ?, ?)",
        p![cid, json!({ "outreach_id": oid }).to_string(), ctx.now],
    )?);
    stmts.push(ctx.audit_stmt("optout", Some("creator"), Some(cid.to_string()), json!({ "outreach_id": oid }), None)?);
    db::batch(&ctx.db, stmts).await?;
    Ok(())
}
