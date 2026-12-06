//! 排程（wrangler.toml 的 [triggers]）：
//! 每小時：清過期的登入與限流計數、把卡在「寄送中」太久的外聯標成失敗；
//! 每天：清超過保存天數的匯入原始資料、到期的蒐集程式額外資料、用過或過期很久的一次性連結。

use serde_json::json;

use crate::db;
use crate::p;
use crate::web::Ctx;

const DAY: i64 = 86_400_000;
/// 寄送中超過這麼久就當作結果不明
const STUCK_MS: i64 = 15 * 60_000;

/// 每天那一次的 cron（台灣 03:40）
pub const DAILY_CRON: &str = "40 19 * * *";

pub async fn hourly(ctx: &Ctx) -> worker::Result<()> {
    let res = db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)", p![ctx.now, ctx.now - DAY])?,
            db::stmt(&ctx.db, "DELETE FROM rate_limits WHERE window_start < ?", p![ctx.now - DAY])?,
            db::stmt(
                &ctx.db,
                "UPDATE outreach_messages SET status = 'failed', error = ?, updated_at = ? WHERE status = 'sending' AND updated_at < ?",
                p!["stuck_sending", ctx.now, ctx.now - STUCK_MS],
            )?,
        ],
    )
    .await?;
    let stuck = res.get(2).map(db::done).transpose()?.map(|d| d.changes).unwrap_or(0);
    if stuck > 0 {
        // 寄送結果不明：留紀錄，畫面會請人先確認對方有沒有收到再決定要不要重寄
        ctx.audit_stmt("outreach_stuck", Some("outreach"), None, json!({ "count": stuck }), None)?.run().await?;
    }
    Ok(())
}

pub async fn daily(ctx: &Ctx) -> worker::Result<()> {
    let keep = ctx.settings.retention_raw_days.max(1) * DAY;
    let res = db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "UPDATE import_rows SET raw = NULL WHERE raw IS NOT NULL AND created_at < ?", p![ctx.now - keep])?,
            db::stmt(&ctx.db, "UPDATE creators SET extra = NULL, extra_until = NULL WHERE extra_until IS NOT NULL AND extra_until < ?", p![ctx.now])?,
            db::stmt(
                &ctx.db,
                "DELETE FROM auth_tokens WHERE (used_at IS NOT NULL OR expires_at < ?) AND created_at < ?",
                p![ctx.now, ctx.now - 30 * DAY],
            )?,
        ],
    )
    .await?;
    let n = |i: usize| res.get(i).map(db::done).transpose().ok().flatten().map(|d| d.changes).unwrap_or(0);
    ctx.audit_stmt(
        "retention_purge",
        None,
        None,
        json!({ "import_raw": n(0), "creator_extra": n(1), "auth_tokens": n(2) }),
        None,
    )?
    .run()
    .await?;
    Ok(())
}
