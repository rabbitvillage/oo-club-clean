//! 不再聯絡名單（API.md 第 10 節）：只存雜湊；解除要另一位管理員確認。

use serde::Deserialize;
use serde_json::{json, Value};
use worker::Request;

use crate::codes;
use crate::creators::{self, Change, NewAccount, NewContact, TxIn};
use crate::db::{self, RowExt, P};
use crate::p;
use crate::rules::{Stage, Via};
use crate::web::{self, ApiError, Ctx, R};

/// 不再聯絡的原因 → 名單上的原因
pub fn reason_for_dnc(r: &str) -> &'static str {
    match r {
        "refused" => "refused",
        "complained" => "complained",
        "optout_link" => "optout_link",
        "deletion_request" => "deletion_request",
        "hard_bounce" => "hard_bounce",
        "suspected_minor" => "suspected_minor",
        _ => "manual",
    }
}

/// 把這個人所有的帳號與聯絡方式寫進名單（在同一個交易，轉換成功才做）
///
/// 疑似未成年（`reason` 是 `suspected_minor`）：新寫的雜湊直接鎖住，名單上已經有的也一併鎖住（`lock_minor`），
/// 一般的解除流程刪不掉（migration 0003）。要在清掉帳號與聯絡方式「之前」呼叫。
pub fn suppress_all(ch: &mut Change, ctx: &Ctx, id: i64, reason: &str, note: Option<String>) {
    let by = ctx.actor_id();
    let lock: Option<i64> = (reason == "suspected_minor").then_some(id);
    ch.side(
        "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, creator_id, reason, note, created_by, created_at, minor_lock)
         SELECT 'account:' || a.platform_key, a.id_hash, a.creator_id, ?, ?, ?, ?, ? FROM creator_accounts a
         WHERE a.creator_id = ? AND a.id_hash IS NOT NULL",
        p![reason, note.clone(), by, ctx.now, lock, id],
    );
    ch.side(
        "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, creator_id, reason, note, created_by, created_at, minor_lock)
         SELECT 'account:' || a.platform_key, a.handle_hash, a.creator_id, ?, ?, ?, ?, ? FROM creator_accounts a
         WHERE a.creator_id = ?",
        p![reason, note.clone(), by, ctx.now, lock, id],
    );
    ch.side(
        "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, creator_id, reason, note, created_by, created_at, minor_lock)
         SELECT ch.type, ch.value_hash, ch.creator_id, ?, ?, ?, ?, ? FROM contact_channels ch
         WHERE ch.creator_id = ? AND ch.value_norm <> ''",
        p![reason, note, by, ctx.now, lock, id],
    );
    if lock.is_some() {
        lock_minor(ch, id);
    }
    ch.side(
        "UPDATE contact_channels SET status = 'suppressed', updated_at = ? WHERE creator_id = ? AND status <> 'opted_out'",
        p![ctx.now, id],
    );
}

/// 疑似未成年：名單上已經有的雜湊也鎖住（他名下的，以及和他的帳號、聯絡方式一樣的）。
/// 原本沒鎖的鎖在他身上；已經被別人鎖住的升成永久鎖（0）。
fn lock_minor(ch: &mut Change, id: i64) {
    ch.side(
        "UPDATE suppressions SET minor_lock = CASE WHEN minor_lock IS NULL OR minor_lock = ? THEN ? ELSE 0 END
         WHERE (creator_id = ?
           OR identifier_hash IN (SELECT id_hash FROM creator_accounts WHERE creator_id = ? AND id_hash IS NOT NULL)
           OR identifier_hash IN (SELECT handle_hash FROM creator_accounts WHERE creator_id = ?)
           OR identifier_hash IN (SELECT value_hash FROM contact_channels WHERE creator_id = ? AND value_norm <> ''))",
        p![id, id, id, id, id, id],
    );
}

/// 確認誤標、解除疑似未成年時：解開這個人鎖住的雜湊，再刪掉只因為疑似未成年才寫進去的那幾筆。
/// 要在同一個交易裡先把 `suspected_minor` 改成 0（觸發器只准解開「已經不是疑似未成年」的人鎖住的）。
/// 永久鎖（0）不動：例如同一個帳號也被蒐集程式標過。
pub fn unlock_minor(ch: &mut Change, id: i64) {
    ch.side("UPDATE suppressions SET minor_lock = NULL WHERE minor_lock = ?", p![id]);
    ch.side("DELETE FROM suppressions WHERE creator_id = ? AND reason = 'suspected_minor' AND minor_lock IS NULL", p![id]);
}

// ───── 名單 ─────

pub async fn list(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let limit = creators::page_limit(&q, 50);
    let offset = creators::cursor_offset(&q);
    let rows = db::all(
        &ctx.db,
        "SELECT g.key, g.creator_id, c.display_name, c.erased_at, g.reasons, g.types, g.n, g.created_at, u.display_name AS created_by_name
         FROM (SELECT CASE WHEN creator_id IS NOT NULL THEN 'c:' || creator_id ELSE 's:' || id END AS key,
                 MAX(creator_id) AS creator_id, group_concat(DISTINCT reason) AS reasons,
                 group_concat(DISTINCT identifier_type) AS types, COUNT(*) AS n, MIN(created_at) AS created_at, MIN(created_by) AS created_by
               FROM suppressions GROUP BY key) g
         LEFT JOIN creators c ON c.id = g.creator_id LEFT JOIN users u ON u.id = g.created_by
         ORDER BY g.created_at DESC LIMIT ? OFFSET ?",
        p![limit + 1, offset],
    )
    .await?;
    let keys: Vec<String> = rows.iter().map(|r| r.s("key")).collect();
    let lifts = db::all(
        &ctx.db,
        "SELECT l.id, l.key, l.reason, l.evidence, l.created_at, l.status, u.display_name AS requested_by_name, l.requested_by
         FROM dnc_lift_requests l LEFT JOIN users u ON u.id = l.requested_by
         WHERE l.key IN (SELECT value FROM json_each(?)) AND l.status = 'pending' ORDER BY l.created_at DESC",
        vec![db::json_param(&keys)],
    )
    .await?;
    let more = rows.len() as i64 > limit;
    let items: Vec<Value> = rows
        .iter()
        .take(limit as usize)
        .map(|r| {
            let key = r.s("key");
            let lift = lifts.iter().find(|l| l.s("key") == key).map(|l| {
                json!({ "id": l.i("id"), "requested_by_name": l.os("requested_by_name"), "requested_by": l.i("requested_by"),
                        "reason": l.s("reason"), "evidence": l.s("evidence"), "created_at": l.i("created_at"), "status": l.s("status") })
            });
            let split = |k: &str| -> Vec<String> { r.s(k).split(',').filter(|x| !x.is_empty()).map(str::to_string).collect() };
            json!({ "key": key, "creator_id": r.oi("creator_id"), "creator_ref": r.oi("creator_id").map(|c| format!("c-{c}")),
                    "display_name": r.os("display_name"), "erased": r.oi("erased_at").is_some(),
                    "reasons": split("reasons"), "identifier_types": split("types"), "count": r.i("n"),
                    "created_at": r.i("created_at"), "created_by_name": r.os("created_by_name"), "lift_request": lift })
        })
        .collect();
    Ok(json!({ "items": items, "next_cursor": if more { Some((offset + limit).to_string()) } else { None } }))
}

#[derive(Deserialize)]
struct AddIn {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    value: String,
    platform: Option<String>,
    platform_name: Option<String>,
    user_id: Option<String>,
    label: Option<String>,
    #[serde(default)]
    reason: String,
    note: Option<String>,
}

pub async fn add(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: AddIn = web::read_json(req).await?;
    if !codes::is_one_of(codes::DNC_USER_REASONS, &b.reason) {
        return Err(ApiError::invalid("reason", "請選原因"));
    }
    if let Some(n) = &b.note {
        if !web::text_len_ok(n, 2000) {
            return Err(ApiError::invalid("note", "說明最多 2000 字"));
        }
    }
    // 算出雜湊，順便找名單上的人
    let (entries, creator): (Vec<(String, String)>, Option<i64>) = if b.kind == "account" {
        let a = creators::clean_account(
            &NewAccount {
                platform: b.platform.clone().unwrap_or_default(),
                platform_name: b.platform_name.clone(),
                user_id: b.user_id.clone(),
                handle: b.value.clone(),
                profile_url: None,
            },
            "account",
        )?;
        let t = format!("account:{}", a.platform_key);
        let mut e = vec![(t.clone(), a.handle_hash.clone())];
        if let Some(h) = &a.id_hash {
            e.push((t, h.clone()));
        }
        (e, creators::find_account_owner(ctx, &a).await?)
    } else {
        let c = creators::clean_contact(&NewContact { kind: b.kind.clone(), label: b.label.clone(), value: b.value.clone() }, "contact")?;
        let h = c.hash();
        let owner = db::first(
            &ctx.db,
            "SELECT ch.creator_id FROM contact_channels ch JOIN creators c ON c.id = ch.creator_id WHERE ch.value_hash = ? AND c.deleted_at IS NULL LIMIT 1",
            p![h.as_str()],
        )
        .await?
        .map(|r| r.i("creator_id"));
        (vec![(c.kind.clone(), h)], owner)
    };
    if let Some(cid) = creator {
        creators::make_dnc(ctx, cid, &b.reason, b.note.as_deref(), false).await?;
    }
    let mut stmts = vec![];
    for (t, h) in &entries {
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, creator_id, reason, note, created_by, created_at) VALUES (?,?,?,?,?,?,?)",
            p![t.as_str(), h.as_str(), creator, b.reason.as_str(), web::clean(b.note.as_deref()), ctx.actor_id(), ctx.now],
        )?);
    }
    stmts.push(ctx.audit_stmt("suppression_added", Some("suppression"), creator.map(|c| format!("c:{c}")), json!({ "type": b.kind, "reason": b.reason }), b.note.as_deref())?);
    db::batch(&ctx.db, stmts).await?;
    Ok(json!({ "ok": true, "creator_id": creator }))
}

// ───── 解除 ─────

#[derive(Deserialize)]
struct LiftIn {
    #[serde(default)]
    key: String,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    evidence: String,
}

fn parse_key(key: &str) -> R<(char, i64)> {
    let (k, n) = key.split_once(':').ok_or_else(|| ApiError::invalid("key", "編號不對"))?;
    let n: i64 = n.parse().map_err(|_| ApiError::invalid("key", "編號不對"))?;
    match k {
        "c" => Ok(('c', n)),
        "s" => Ok(('s', n)),
        _ => Err(ApiError::invalid("key", "編號不對")),
    }
}

pub async fn lift(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: LiftIn = web::read_json(req).await?;
    let (k, n) = parse_key(&b.key)?;
    let reason = web::clean(Some(&b.reason)).ok_or_else(|| ApiError::invalid("reason", "請寫解除的理由"))?;
    let evidence = web::clean(Some(&b.evidence)).ok_or_else(|| ApiError::invalid("evidence", "請附本人書面要求的紀錄"))?;
    if !web::text_len_ok(&reason, 2000) || !web::text_len_ok(&evidence, 4000) {
        return Err(ApiError::invalid("reason", "文字太長"));
    }
    ensure_liftable(ctx, k, n).await?;
    if db::scalar(&ctx.db, "SELECT COUNT(*) FROM dnc_lift_requests WHERE key = ? AND status = 'pending'", p![b.key.as_str()]).await? > 0 {
        return Err(ApiError::new(409, "duplicate", "已經有一個申請在等確認"));
    }
    let single = !ctx.settings.dnc_lift_second_admin;
    let creator = if k == 'c' { Some(n) } else { None };
    let d = db::run(
        &ctx.db,
        "INSERT INTO dnc_lift_requests (key, creator_id, reason, evidence, status, single_admin, requested_by, created_at) VALUES (?,?,?,?, 'pending', ?, ?, ?)",
        p![b.key.as_str(), creator, reason.as_str(), evidence.as_str(), single, ctx.uid(), ctx.now],
    )
    .await?;
    let rid = d.last_row_id;
    ctx.audit("dnc_lift_requested", Some("dnc_lift"), Some(rid.to_string()), json!({ "key": b.key }), Some(&reason)).await?;
    if single {
        do_lift(ctx, rid).await?;
        return Ok(json!({ "request_id": rid, "status": "lifted" }));
    }
    Ok(json!({ "request_id": rid, "status": "pending" }))
}

/// 還有沒有可以解除的雜湊。疑似未成年的人，以及被疑似未成年鎖住的雜湊（`minor_lock`），一律不能從這裡解除：
/// 要從創作者頁由管理員確認誤標。申請時、核准時各查一次（中間可能被標了疑似未成年）。
async fn ensure_liftable(ctx: &Ctx, k: char, n: i64) -> R<()> {
    let left = if k == 'c' {
        db::scalar(
            &ctx.db,
            "SELECT CASE WHEN EXISTS (SELECT 1 FROM creators WHERE id = ? AND suspected_minor = 1) THEN 0
               ELSE (SELECT COUNT(*) FROM suppressions WHERE creator_id = ? AND minor_lock IS NULL AND reason <> 'suspected_minor') END",
            p![n, n],
        )
        .await?
    } else {
        db::scalar(
            &ctx.db,
            "SELECT COUNT(*) FROM suppressions WHERE id = ? AND creator_id IS NULL AND minor_lock IS NULL AND reason <> 'suspected_minor'",
            p![n],
        )
        .await?
    };
    if left == 0 {
        return Err(ApiError::new(422, "not_liftable", "名單上沒有可以解除的項目（疑似未成年要從創作者頁由管理員確認誤標）"));
    }
    Ok(())
}

/// 真的解除：刪掉雜湊（被疑似未成年鎖住的除外）；名單上的人回到「待審」
async fn do_lift(ctx: &Ctx, rid: i64) -> R<()> {
    let l = db::first(&ctx.db, "SELECT key, reason, requested_by FROM dnc_lift_requests WHERE id = ? AND status = 'pending'", p![rid])
        .await?
        .ok_or_else(ApiError::not_found)?;
    let (k, n) = parse_key(&l.s("key"))?;
    let reason = l.s("reason");
    ensure_liftable(ctx, k, n).await?;
    if k == 'c' {
        let (core, _) = creators::load(ctx, n).await?;
        let mut ch = Change::new();
        ch.side("DELETE FROM suppressions WHERE creator_id = ? AND minor_lock IS NULL AND reason <> 'suspected_minor'", p![n]);
        // 管道改回「未確認」：還被別人鎖在名單上的那幾個除外
        ch.side(
            "UPDATE contact_channels SET status = 'unverified', updated_at = ? WHERE creator_id = ? AND status IN ('suppressed', 'opted_out')
               AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.identifier_hash = contact_channels.value_hash)",
            p![ctx.now, n],
        );
        ch.side(
            "UPDATE dnc_lift_requests SET status = 'lifted', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
            p![ctx.uid(), ctx.now, rid],
        );
        ch.audit(ctx.audit_sql("dnc_lifted", Some("creator"), Some(n.to_string()), json!({ "request_id": rid }), Some(&reason)));
        if core.stage == Stage::DoNotContact {
            let mut t = TxIn::to(Stage::Pending);
            t.via = Via::DncLift;
            t.note = Some(&reason);
            t.extra = ch;
            creators::transition(ctx, n, t).await?;
        } else {
            ch.sets.push(("is_dnc", P::I(0)));
            creators::apply(ctx, n, core.version, ch).await?;
        }
    } else {
        db::batch(
            &ctx.db,
            vec![
                db::stmt(
                    &ctx.db,
                    "DELETE FROM suppressions WHERE id = ? AND creator_id IS NULL AND minor_lock IS NULL AND reason <> 'suspected_minor'",
                    p![n],
                )?,
                db::stmt(
                    &ctx.db,
                    "UPDATE dnc_lift_requests SET status = 'lifted', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
                    p![ctx.uid(), ctx.now, rid],
                )?,
                ctx.audit_stmt("dnc_lifted", Some("suppression"), Some(format!("s:{n}")), json!({ "request_id": rid }), Some(&reason))?,
            ],
        )
        .await?;
    }
    Ok(())
}

pub async fn approve(ctx: &mut Ctx, id: &str) -> R<Value> {
    let rid = web::parse_id(id)?;
    let l = db::first(&ctx.db, "SELECT requested_by FROM dnc_lift_requests WHERE id = ? AND status = 'pending'", p![rid])
        .await?
        .ok_or_else(ApiError::not_found)?;
    if l.i("requested_by") == ctx.uid() {
        return Err(ApiError::new(403, "same_admin", "要由另一位管理員確認"));
    }
    do_lift(ctx, rid).await?;
    Ok(json!({ "ok": true }))
}

pub async fn reject(ctx: &mut Ctx, id: &str) -> R<Value> {
    let rid = web::parse_id(id)?;
    let d = db::run(
        &ctx.db,
        "UPDATE dnc_lift_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
        p![ctx.uid(), ctx.now, rid],
    )
    .await?;
    if d.changes == 0 {
        return Err(ApiError::not_found());
    }
    ctx.audit("dnc_lift_rejected", Some("dnc_lift"), Some(rid.to_string()), Value::Null, None).await?;
    Ok(json!({ "ok": true }))
}
