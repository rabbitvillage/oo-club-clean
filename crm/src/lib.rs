//! 招募 CRM（業主版附屬系統）：Cloudflare Worker，Rust。
//! 規劃書：Docs/plan/業主交付版-創作者招募CRM-規劃.md；介面欄位：crm/API.md

pub mod codes;
pub mod crypto;
pub mod importer;
pub mod normalize;
pub mod rules;
pub mod template;

pub mod db;
pub mod settings;
pub mod web;

pub mod admin;
pub mod auth;
pub mod creators;
pub mod cron;
pub mod imports;
pub mod mail;
pub mod optout;
pub mod outreach;
pub mod routes;
pub mod suppress;

#[cfg(target_arch = "wasm32")]
mod entry {
    use worker::{console_error, event, Context, Env, ForwardableEmailMessage, Request, Response, Result, ScheduleContext, ScheduledEvent};

    use crate::{cron, mail, routes};

    /// 兩個網址：desk.example.net（團隊畫面與 /api）、optout.example.net（退訂頁）
    #[event(fetch)]
    async fn fetch(req: Request, env: Env, ctx: Context) -> Result<Response> {
        routes::handle(req, env, &ctx).await
    }

    /// 排程：每小時、每天（wrangler.toml 的 [triggers]）
    #[event(scheduled)]
    async fn scheduled(event: ScheduledEvent, env: Env, _ctx: ScheduleContext) {
        let which = event.cron();
        let ctx = match routes::system_ctx(env).await {
            Ok(c) => c,
            Err(e) => {
                console_error!("cron {which}: {e}");
                return;
            }
        };
        let r = if which == cron::DAILY_CRON { cron::daily(&ctx).await } else { cron::hourly(&ctx).await };
        if let Err(e) = r {
            console_error!("cron {which}: {e}");
        }
    }

    /// 收信：example.net 的收信轉寄（全部地址）交給這裡，配對回覆與退信
    #[event(email)]
    async fn email(message: ForwardableEmailMessage, env: Env, _ctx: Context) -> Result<()> {
        let ctx = routes::system_ctx(env).await?;
        if let Err(e) = mail::receive(&ctx, message).await {
            // 收下不退回（退回會讓對方收到一封錯誤信）；錯誤留在記錄裡
            console_error!("email: {} {}", e.code, e.message);
        }
        Ok(())
    }
}
