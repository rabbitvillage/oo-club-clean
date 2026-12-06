//! 網址、角色與分派（API.md）。每個網址誰能用寫在 ROUTES；ROUTES 的每一條在 dispatch 都要有一個分支
//! （meta-tests/risk/crm-rules.mjs 會對照 API.md 與這裡）。

use serde_json::Value;
use worker::{console_error, Context, D1Database, Env, Headers, Method, Request, Response};

use crate::db::{self, Row};
use crate::p;
use crate::settings::Settings;
use crate::web::{self, ApiError, Ctx, R};
use crate::{admin, auth, creators, crypto, imports, optout, outreach, settings, suppress};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// 不用登入（登入流程本身）
    Public,
    /// 登入完成的人（兩種角色）
    Any,
    /// 只有管理員
    Admin,
}

#[derive(Debug)]
pub struct Route {
    pub method: &'static str,
    pub path: &'static str,
    pub access: Access,
}

const fn r(method: &'static str, path: &'static str, access: Access) -> Route {
    Route { method, path, access }
}

use Access::{Admin, Any, Public};

/// 固定的網址放在同層的 `{參數}` 網址前面
pub const ROUTES: &[Route] = &[
    // 第 2 節 登入
    r("POST", "/api/auth/login", Public),
    r("POST", "/api/auth/totp", Public),
    r("POST", "/api/auth/logout", Public),
    r("GET", "/api/auth/setup/{token}", Public),
    r("POST", "/api/auth/setup", Public),
    r("GET", "/api/auth/invite/{token}", Public),
    r("POST", "/api/auth/invite", Public),
    r("POST", "/api/auth/enroll", Public),
    // 第 3 節 自己
    r("GET", "/api/me", Any),
    r("PATCH", "/api/me", Any),
    r("POST", "/api/me/password", Any),
    r("GET", "/api/me/sessions", Any),
    r("POST", "/api/me/sessions/{id}/revoke", Any),
    // 第 4 節 創作者
    r("GET", "/api/creators", Any),
    r("POST", "/api/creators", Any),
    r("POST", "/api/creators/bulk", Any),
    r("GET", "/api/creators/{id}", Any),
    r("PATCH", "/api/creators/{id}", Any),
    r("GET", "/api/creators/{id}/transitions", Any),
    r("POST", "/api/creators/{id}/transition", Any),
    r("POST", "/api/creators/{id}/minor", Any),
    r("POST", "/api/creators/{id}/dnc", Any),
    r("POST", "/api/creators/{id}/erase", Admin),
    r("POST", "/api/creators/{id}/channels", Any),
    r("PATCH", "/api/channels/{id}", Any),
    r("DELETE", "/api/channels/{id}", Any),
    r("POST", "/api/creators/{id}/tags", Any),
    r("DELETE", "/api/creators/{id}/tags/{tag_id}", Any),
    r("GET", "/api/team", Any),
    // 第 5 節 看板
    r("GET", "/api/board", Any),
    r("GET", "/api/board/{stage}", Any),
    // 第 6 節 標籤
    r("GET", "/api/tags", Any),
    r("POST", "/api/tags", Any),
    r("PATCH", "/api/tags/{id}", Admin),
    r("DELETE", "/api/tags/{id}", Admin),
    // 第 7 節 模板與外聯
    r("GET", "/api/templates", Any),
    r("POST", "/api/templates", Admin),
    r("PATCH", "/api/templates/{id}", Admin),
    r("POST", "/api/creators/{id}/outreach", Any),
    r("GET", "/api/outreach/{id}", Any),
    r("PATCH", "/api/outreach/{id}", Any),
    r("POST", "/api/outreach/{id}/send", Any),
    r("POST", "/api/outreach/{id}/mark-sent", Any),
    r("POST", "/api/outreach/{id}/cancel", Any),
    r("POST", "/api/outreach/{id}/bounced", Any),
    r("GET", "/api/workbench", Any),
    // 第 8 節 回覆與收件匣
    r("POST", "/api/creators/{id}/replies", Any),
    r("PATCH", "/api/replies/{id}", Any),
    r("GET", "/api/inbox", Admin),
    r("POST", "/api/inbox/{id}/assign", Admin),
    r("POST", "/api/inbox/{id}/dismiss", Admin),
    // 第 9 節 匯入
    r("POST", "/api/imports", Any),
    r("GET", "/api/imports", Any),
    r("GET", "/api/imports/{id}", Any),
    r("POST", "/api/imports/{id}/commit", Any),
    r("POST", "/api/imports/{id}/revert", Any),
    // 第 10 節 不再聯絡
    r("GET", "/api/suppressions", Any),
    r("POST", "/api/suppressions", Any),
    r("POST", "/api/suppressions/lift", Admin),
    r("POST", "/api/suppressions/lift/{id}/approve", Admin),
    r("POST", "/api/suppressions/lift/{id}/reject", Admin),
    // 第 11 節 首頁、設定、使用者、稽核
    r("GET", "/api/home", Any),
    r("GET", "/api/notices", Admin),
    r("POST", "/api/notices/{id}/resolve", Admin),
    r("GET", "/api/settings", Admin),
    r("PATCH", "/api/settings", Admin),
    r("POST", "/api/sending/pause", Admin),
    r("POST", "/api/sending/resume", Admin),
    r("GET", "/api/users", Admin),
    r("POST", "/api/users", Admin),
    r("PATCH", "/api/users/{id}", Admin),
    r("POST", "/api/users/{id}/reset", Admin),
    r("POST", "/api/users/{id}/revoke-sessions", Admin),
    r("GET", "/api/audit", Any),
];

/// 網址比對：`{參數}` 對一段不是空的路徑
pub fn match_path(pattern: &str, path: &str) -> Option<Vec<String>> {
    let ps: Vec<&str> = pattern.split('/').collect();
    let xs: Vec<&str> = path.split('/').collect();
    if ps.len() != xs.len() {
        return None;
    }
    let mut out = vec![];
    for (p, x) in ps.iter().zip(xs.iter()) {
        if p.starts_with('{') && p.ends_with('}') {
            if x.is_empty() || x.len() > 200 {
                return None;
            }
            out.push((*x).to_string());
        } else if p != x {
            return None;
        }
    }
    Some(out)
}

pub enum Found {
    Route(&'static Route, Vec<String>),
    WrongMethod,
    Missing,
}

pub fn find(method: &str, path: &str) -> Found {
    let mut path_hit = false;
    for rt in ROUTES {
        if let Some(a) = match_path(rt.path, path) {
            if rt.method == method {
                return Found::Route(rt, a);
            }
            path_hit = true;
        }
    }
    if path_hit { Found::WrongMethod } else { Found::Missing }
}

async fn dispatch(ctx: &mut Ctx, req: &mut Request, rt: &Route, a: &[String]) -> R<Value> {
    let p0 = a.first().map(String::as_str).unwrap_or("");
    let p1 = a.get(1).map(String::as_str).unwrap_or("");
    match (rt.method, rt.path) {
        ("POST", "/api/auth/login") => auth::login(ctx, req).await,
        ("POST", "/api/auth/totp") => auth::totp(ctx, req).await,
        ("POST", "/api/auth/logout") => auth::logout(ctx).await,
        ("GET", "/api/auth/setup/{token}") => auth::setup_check(ctx, p0).await,
        ("POST", "/api/auth/setup") => auth::setup(ctx, req).await,
        ("GET", "/api/auth/invite/{token}") => auth::invite_check(ctx, p0).await,
        ("POST", "/api/auth/invite") => auth::invite_accept(ctx, req).await,
        ("POST", "/api/auth/enroll") => auth::enroll(ctx, req).await,
        ("GET", "/api/me") => auth::me_json(ctx).await,
        ("PATCH", "/api/me") => auth::me_patch(ctx, req).await,
        ("POST", "/api/me/password") => auth::me_password(ctx, req).await,
        ("GET", "/api/me/sessions") => auth::me_sessions(ctx).await,
        ("POST", "/api/me/sessions/{id}/revoke") => auth::me_session_revoke(ctx, p0).await,
        ("GET", "/api/creators") => creators::list(ctx, req).await,
        ("POST", "/api/creators") => creators::create(ctx, req).await,
        ("POST", "/api/creators/bulk") => creators::bulk(ctx, req).await,
        ("GET", "/api/creators/{id}") => creators::get(ctx, p0).await,
        ("PATCH", "/api/creators/{id}") => creators::patch(ctx, req, p0).await,
        ("GET", "/api/creators/{id}/transitions") => creators::transitions(ctx, p0).await,
        ("POST", "/api/creators/{id}/transition") => creators::do_transition(ctx, req, p0).await,
        ("POST", "/api/creators/{id}/minor") => creators::minor(ctx, req, p0).await,
        ("POST", "/api/creators/{id}/dnc") => creators::dnc(ctx, req, p0).await,
        ("POST", "/api/creators/{id}/erase") => creators::erase(ctx, req, p0).await,
        ("POST", "/api/creators/{id}/channels") => creators::add_channel(ctx, req, p0).await,
        ("PATCH", "/api/channels/{id}") => creators::patch_channel(ctx, req, p0).await,
        ("DELETE", "/api/channels/{id}") => creators::delete_channel(ctx, p0).await,
        ("POST", "/api/creators/{id}/tags") => creators::add_tag(ctx, req, p0).await,
        ("DELETE", "/api/creators/{id}/tags/{tag_id}") => creators::remove_tag(ctx, p0, p1).await,
        ("GET", "/api/team") => creators::team(ctx).await,
        ("GET", "/api/board") => creators::board(ctx, req).await,
        ("GET", "/api/board/{stage}") => creators::board_stage(ctx, req, p0).await,
        ("GET", "/api/tags") => admin::tags(ctx).await,
        ("POST", "/api/tags") => admin::tag_create(ctx, req).await,
        ("PATCH", "/api/tags/{id}") => admin::tag_patch(ctx, req, p0).await,
        ("DELETE", "/api/tags/{id}") => admin::tag_delete(ctx, p0).await,
        ("GET", "/api/templates") => outreach::templates(ctx).await,
        ("POST", "/api/templates") => outreach::template_create(ctx, req).await,
        ("PATCH", "/api/templates/{id}") => outreach::template_patch(ctx, req, p0).await,
        ("POST", "/api/creators/{id}/outreach") => outreach::draft_create(ctx, req, p0).await,
        ("GET", "/api/outreach/{id}") => outreach::draft_get(ctx, p0).await,
        ("PATCH", "/api/outreach/{id}") => outreach::draft_patch(ctx, req, p0).await,
        ("POST", "/api/outreach/{id}/send") => outreach::send(ctx, p0).await,
        ("POST", "/api/outreach/{id}/mark-sent") => outreach::mark_sent(ctx, p0).await,
        ("POST", "/api/outreach/{id}/cancel") => outreach::cancel(ctx, p0).await,
        ("POST", "/api/outreach/{id}/bounced") => outreach::bounced(ctx, req, p0).await,
        ("GET", "/api/workbench") => creators::workbench(ctx, req).await,
        ("POST", "/api/creators/{id}/replies") => outreach::reply_add(ctx, req, p0).await,
        ("PATCH", "/api/replies/{id}") => outreach::reply_patch(ctx, req, p0).await,
        ("GET", "/api/inbox") => outreach::inbox(ctx, req).await,
        ("POST", "/api/inbox/{id}/assign") => outreach::inbox_assign(ctx, req, p0).await,
        ("POST", "/api/inbox/{id}/dismiss") => outreach::inbox_dismiss(ctx, p0).await,
        ("POST", "/api/imports") => imports::upload(ctx, req).await,
        ("GET", "/api/imports") => imports::list(ctx).await,
        ("GET", "/api/imports/{id}") => imports::get(ctx, p0).await,
        ("POST", "/api/imports/{id}/commit") => imports::commit(ctx, p0).await,
        ("POST", "/api/imports/{id}/revert") => imports::revert(ctx, p0).await,
        ("GET", "/api/suppressions") => suppress::list(ctx, req).await,
        ("POST", "/api/suppressions") => suppress::add(ctx, req).await,
        ("POST", "/api/suppressions/lift") => suppress::lift(ctx, req).await,
        ("POST", "/api/suppressions/lift/{id}/approve") => suppress::approve(ctx, p0).await,
        ("POST", "/api/suppressions/lift/{id}/reject") => suppress::reject(ctx, p0).await,
        ("GET", "/api/home") => admin::home(ctx, req).await,
        ("GET", "/api/notices") => admin::notices(ctx).await,
        ("POST", "/api/notices/{id}/resolve") => admin::notice_resolve(ctx, p0).await,
        ("GET", "/api/settings") => admin::settings_get(ctx).await,
        ("PATCH", "/api/settings") => admin::settings_patch(ctx, req).await,
        ("POST", "/api/sending/pause") => admin::sending_pause(ctx, req).await,
        ("POST", "/api/sending/resume") => admin::sending_resume(ctx, req).await,
        ("GET", "/api/users") => admin::users(ctx).await,
        ("POST", "/api/users") => admin::user_create(ctx, req).await,
        ("PATCH", "/api/users/{id}") => admin::user_patch(ctx, req, p0).await,
        ("POST", "/api/users/{id}/reset") => admin::user_reset(ctx, p0).await,
        ("POST", "/api/users/{id}/revoke-sessions") => admin::user_revoke_sessions(ctx, p0).await,
        ("GET", "/api/audit") => admin::audit_list(ctx, req).await,
        _ => Err(ApiError::not_found()),
    }
}

// ───── 請求進來 ─────

fn var(env: &Env, k: &str, def: &str) -> String {
    env.var(k).map(|v| v.to_string()).unwrap_or_else(|_| def.to_string())
}

/// 建請求情境（排程與收信也用：沒有登入的人＝系統）
pub async fn make_ctx(env: Env, ip: String, ua: String, req_id: Option<String>) -> worker::Result<Ctx> {
    let db = env.d1("DB")?;
    let settings = web::load_settings(&db).await?;
    Ok(new_ctx(env, db, settings, ip, ua, req_id))
}

fn new_ctx(env: Env, db: D1Database, settings: Settings, ip: String, ua: String, req_id: Option<String>) -> Ctx {
    Ctx {
        app_env: var(&env, "APP_ENV", "production"),
        desk_host: var(&env, "DESK_HOST", "desk.example.net"),
        optout_host: var(&env, "OPTOUT_HOST", "optout.example.net"),
        env,
        db,
        now: crypto::now_ms(),
        req_id: req_id.unwrap_or_else(|| crypto::hex_encode(&crypto::random_bytes(8))),
        ip,
        ua,
        settings,
        session: None,
        cookies: vec![],
        touch_session: None,
    }
}

/// 介面用的請求情境：讀設定與查登入狀態併成同一批，一趟問完
/// （Worker 在使用者附近的機房跑、資料庫在固定的地方，每一趟都要等；2026-12-03 正式站一趟約 240 毫秒）
async fn api_ctx(env: Env, req: &Request) -> worker::Result<(Ctx, Option<Row>)> {
    let h = req.headers();
    let ip = h.get("CF-Connecting-IP")?.unwrap_or_default();
    let ua = h.get("User-Agent")?.unwrap_or_default();
    let ray = h.get("cf-ray")?.filter(|r| !r.is_empty() && r.len() <= 64);
    let token_hash = auth::session_token_hash(req);
    let db = env.d1("DB")?;
    let mut stmts = vec![web::settings_stmt(&db)?];
    if let Some(t) = &token_hash {
        stmts.push(auth::session_stmt(&db, t)?);
    }
    let res = db::batch(&db, stmts).await?;
    let settings = web::settings_from(res.first().ok_or_else(|| worker::Error::RustError("讀設定沒有回應".into()))?)?;
    let sess = match res.get(1) {
        Some(r) => db::rows(r)?.into_iter().next(),
        None => None,
    };
    Ok((new_ctx(env, db, settings, ip, ua, ray), sess))
}

/// 回應送出之後才記「最後活動」（一分鐘最多一次），不讓畫面多等一趟資料庫
fn touch_later(ctx: &Ctx, wctx: &Context) {
    let Some(id) = ctx.touch_session else { return };
    let env = ctx.env.clone();
    let now = ctx.now;
    wctx.wait_until(async move {
        let r = match env.d1("DB") {
            Ok(db) => db::run(&db, "UPDATE sessions SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL", p![now, id]).await.map(|_| ()),
            Err(e) => Err(e),
        };
        if let Err(e) = r {
            console_error!("記錄最後活動失敗：{e}");
        }
    });
}

pub async fn system_ctx(env: Env) -> worker::Result<Ctx> {
    make_ctx(env, String::new(), String::new(), None).await
}

fn keys_missing(app_env: &str) -> bool {
    app_env != "dev" && !crypto::keys_configured()
}

pub async fn handle(mut req: Request, env: Env, wctx: &Context) -> worker::Result<Response> {
    let url = req.url()?;
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let host = match url.port() {
        Some(p) => format!("{host}:{p}"),
        None => host,
    };
    let path = url.path().to_string();
    let app_env = var(&env, "APP_ENV", "production");
    let is_desk = host == var(&env, "DESK_HOST", "desk.example.net");
    let is_optout = host == var(&env, "OPTOUT_HOST", "optout.example.net");
    if !is_desk && !is_optout {
        return web::text_response(404, "not found");
    }
    if path == "/healthz" {
        return web::text_response(200, "ok");
    }
    if is_optout {
        let tok = path.strip_prefix("/u/").filter(|t| !t.is_empty() && !t.contains('/')).map(str::to_string);
        let method_ok = matches!(req.method(), Method::Get | Method::Head | Method::Post);
        let (Some(tok), true) = (tok, method_ok) else { return web::text_response(404, "not found") };
        if keys_missing(&app_env) {
            return web::text_response(503, "service unavailable");
        }
        let mut ctx = request_ctx(env, &req).await?;
        return optout::handle(&mut ctx, &mut req, &tok).await;
    }
    if path == "/api" || path.starts_with("/api/") {
        if keys_missing(&app_env) {
            return web::error_response(&ApiError::new(503, "keys_missing", "系統還沒設定好鑰匙，暫停服務"), &[]);
        }
        let (mut ctx, sess) = api_ctx(env, &req).await?;
        let out = api(&mut ctx, &mut req, &path, sess).await;
        touch_later(&ctx, wctx);
        return match out {
            Ok(v) => web::json_response(200, &v, &ctx.cookies),
            Err(e) => web::error_response(&e, &ctx.cookies),
        };
    }
    asset(&env, req).await
}

async fn request_ctx(env: Env, req: &Request) -> worker::Result<Ctx> {
    let h = req.headers();
    let ip = h.get("CF-Connecting-IP")?.unwrap_or_default();
    let ua = h.get("User-Agent")?.unwrap_or_default();
    let ray = h.get("cf-ray")?.filter(|r| !r.is_empty() && r.len() <= 64);
    make_ctx(env, ip, ua, ray).await
}

async fn api(ctx: &mut Ctx, req: &mut Request, path: &str, sess: Option<Row>) -> R<Value> {
    if !settings::ip_allowed(&ctx.settings.ip_allowlist, &ctx.ip) {
        return Err(ApiError::new(403, "ip_blocked", "你現在的網路不在允許的 IP 名單裡"));
    }
    let method = req.method().to_string();
    let (rt, args) = match find(&method, path) {
        Found::Route(rt, a) => (rt, a),
        Found::WrongMethod => return Err(ApiError::new(405, "method_not_allowed", "這個網址不能用這個方法")),
        Found::Missing => return Err(ApiError::not_found()),
    };
    if method != "GET" && method != "HEAD" {
        // 擋跨站請求：一定要帶 X-CRM，來源（有帶的話）一定是團隊網址
        if req.headers().get("X-CRM")?.as_deref() != Some("1") {
            return Err(ApiError::new(403, "csrf", "請求少了 X-CRM 標頭"));
        }
        if let Some(o) = req.headers().get("Origin")? {
            if o != ctx.desk_url() {
                return Err(ApiError::new(403, "bad_origin", "請求不是從團隊網址送出的"));
            }
        }
    }
    auth::load_session(ctx, sess).await?;
    match rt.access {
        Access::Public => {}
        Access::Any => {
            if !auth::full_session(ctx) {
                return Err(ApiError::auth());
            }
        }
        Access::Admin => {
            if !auth::full_session(ctx) {
                return Err(ApiError::auth());
            }
            if !ctx.is_admin() {
                return Err(ApiError::forbidden());
            }
        }
    }
    dispatch(ctx, req, rt, &args).await
}

/// 畫面檔案（crm/site）：加上安全標頭；HTML 不快取
async fn asset(env: &Env, req: Request) -> worker::Result<Response> {
    let resp = env.assets("ASSETS")?.fetch_request(req).await?;
    let status = resp.status_code();
    let h = Headers::new();
    for (k, v) in resp.headers().entries() {
        h.append(&k, &v)?;
    }
    let html = h.get("Content-Type")?.map(|c| c.starts_with("text/html")).unwrap_or(false);
    web::secure_headers(&h, false)?;
    if html {
        h.set("Cache-Control", "no-cache")?;
    }
    Ok(resp.with_headers(h).with_status(status))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_are_unique() {
        for (i, a) in ROUTES.iter().enumerate() {
            for b in &ROUTES[i + 1..] {
                assert!(!(a.method == b.method && a.path == b.path), "重複：{} {}", a.method, a.path);
            }
        }
    }

    #[test]
    fn every_route_finds_itself() {
        for rt in ROUTES {
            let sample: String = rt.path.split('/').map(|s| if s.starts_with('{') { "7" } else { s }).collect::<Vec<_>>().join("/");
            match find(rt.method, &sample) {
                Found::Route(got, args) => {
                    assert_eq!((got.method, got.path), (rt.method, rt.path), "{} {} 被前面的網址蓋掉", rt.method, sample);
                    assert_eq!(args.len(), rt.path.matches('{').count());
                }
                _ => panic!("找不到 {} {}", rt.method, sample),
            }
        }
    }

    #[test]
    fn matching_rules() {
        assert!(match_path("/api/creators/{id}", "/api/creators/").is_none());
        assert!(match_path("/api/creators/{id}", "/api/creators/1/x").is_none());
        assert_eq!(match_path("/api/creators/{id}/tags/{tag_id}", "/api/creators/c-3/tags/9"), Some(vec!["c-3".into(), "9".into()]));
        assert!(matches!(find("PUT", "/api/me"), Found::WrongMethod));
        assert!(matches!(find("GET", "/api/nope"), Found::Missing));
        assert!(matches!(find("POST", "/api/creators/bulk"), Found::Route(r, _) if r.path == "/api/creators/bulk"));
    }

    #[test]
    fn sensitive_routes_are_admin_only() {
        let admin_only = [
            ("POST", "/api/creators/{id}/erase"),
            ("GET", "/api/settings"),
            ("PATCH", "/api/settings"),
            ("POST", "/api/users"),
            ("POST", "/api/suppressions/lift"),
            ("POST", "/api/suppressions/lift/{id}/approve"),
            ("GET", "/api/inbox"),
            ("POST", "/api/sending/resume"),
        ];
        for (m, p) in admin_only {
            let rt = ROUTES.iter().find(|r| r.method == m && r.path == p).expect("有這條");
            assert_eq!(rt.access, Access::Admin, "{m} {p}");
        }
        for rt in ROUTES.iter().filter(|r| r.access == Access::Public) {
            assert!(rt.path.starts_with("/api/auth/"), "只有登入流程可以不用登入：{}", rt.path);
        }
    }
}
