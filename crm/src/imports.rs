//! 匯入（API.md 第 9 節、《匯入格式標準》）：上傳＝預覽（不改名單）→ 分段提交 → 可收回。

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};
use worker::{D1PreparedStatement, Request};

use crate::creators;
use crate::db::{self, Row, RowExt, P};
use crate::importer::{self, AccountAction, Data, ExistingAccount, ExistingCreator, Issue, Keys, Lookup, Outcome, Plan, Summary};
use crate::p;
use crate::web::{self, ApiError, Ctx, R};

/// 一次提交處理幾筆
const CHUNK: i64 = 80;
/// 一個 JSON 參數最多多大（D1 一個值上限 2 MB）
const PARAM_BYTES: usize = 1_500_000;

fn issue_json(i: &Issue) -> Value {
    json!({ "row": i.row, "record_key": i.record_key, "pointer": i.pointer, "level": i.level, "code": i.code,
            "message": i.message, "params": i.params })
}

fn rejected(code: &str, message: &str, filename: Option<&str>, issues: &[Issue]) -> Value {
    json!({ "id": Value::Null, "batch_id": Value::Null, "mode": "dry_run", "status": "rejected", "filename": filename,
            "summary": Summary::default(), "batch_issues": [{ "code": code, "message": message, "level": "error" }],
            "issues": issues.iter().map(issue_json).collect::<Vec<_>>(), "can_commit": false, "can_revert": false, "revertable_count": 0 })
}

/// 把很多值切成幾個 JSON 參數
fn chunks<T: serde::Serialize>(items: &[T]) -> Vec<P> {
    let mut out = vec![];
    let mut cur: Vec<&T> = vec![];
    let mut size = 2;
    for it in items {
        let s = serde_json::to_string(it).map(|x| x.len()).unwrap_or(16) + 1;
        if size + s > PARAM_BYTES && !cur.is_empty() {
            out.push(db::json_param(&cur));
            cur.clear();
            size = 2;
        }
        cur.push(it);
        size += s;
    }
    if !cur.is_empty() {
        out.push(db::json_param(&cur));
    }
    out
}

/// 查名單現況（認人、查重、查不再聯絡）
pub async fn build_lookup(ctx: &Ctx, keys: &Keys) -> R<Lookup> {
    let mut lk = Lookup::default();
    let acc = |r: &Row| ExistingAccount {
        id: r.i("id"),
        creator_id: r.i("creator_id"),
        platform_key: r.s("platform_key"),
        user_id: r.os("user_id"),
        handle: r.s("handle"),
        handle_lower: r.s("handle_lower"),
    };
    let ids: Vec<[&str; 2]> = keys.ids.iter().map(|(a, b)| [a.as_str(), b.as_str()]).collect();
    for prm in chunks(&ids) {
        for r in db::all(
            &ctx.db,
            "SELECT a.id, a.creator_id, a.platform_key, a.user_id, a.handle, a.handle_lower FROM creator_accounts a JOIN creators c ON c.id = a.creator_id
             WHERE c.deleted_at IS NULL AND (a.platform_key, a.user_id) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))",
            vec![prm],
        )
        .await?
        {
            let a = acc(&r);
            lk.by_id.insert((a.platform_key.clone(), a.user_id.clone().unwrap_or_default()), a);
        }
    }
    let handles: Vec<[&str; 2]> = keys.handles.iter().map(|(a, b)| [a.as_str(), b.as_str()]).collect();
    for prm in chunks(&handles) {
        for r in db::all(
            &ctx.db,
            "SELECT a.id, a.creator_id, a.platform_key, a.user_id, a.handle, a.handle_lower FROM creator_accounts a JOIN creators c ON c.id = a.creator_id
             WHERE c.deleted_at IS NULL AND (a.platform_key, a.handle_lower) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))",
            vec![prm],
        )
        .await?
        {
            let a = acc(&r);
            lk.by_handle.entry((a.platform_key.clone(), a.handle_lower.clone())).or_default().push(a);
        }
    }
    for prm in chunks(&keys.contact_hashes) {
        for r in db::all(
            &ctx.db,
            "SELECT ch.value_hash, ch.creator_id FROM contact_channels ch JOIN creators c ON c.id = ch.creator_id
             WHERE c.deleted_at IS NULL AND ch.value_hash IN (SELECT value FROM json_each(?))",
            vec![prm],
        )
        .await?
        {
            let v = lk.channels.entry(r.s("value_hash")).or_default();
            if !v.contains(&r.i("creator_id")) {
                v.push(r.i("creator_id"));
            }
        }
    }
    for prm in chunks(&keys.suppression_hashes) {
        for r in db::all(&ctx.db, "SELECT identifier_hash FROM suppressions WHERE identifier_hash IN (SELECT value FROM json_each(?))", vec![prm]).await? {
            lk.suppressed.insert(r.s("identifier_hash"));
        }
    }
    let mut cids: HashSet<i64> = HashSet::new();
    cids.extend(lk.by_id.values().map(|a| a.creator_id));
    cids.extend(lk.by_handle.values().flatten().map(|a| a.creator_id));
    cids.extend(lk.channels.values().flatten().copied());
    let cids: Vec<i64> = cids.into_iter().collect();
    for prm in chunks(&cids) {
        for r in db::all(
            &ctx.db,
            "SELECT id, stage, last_collected_at, collected_hash FROM creators WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))",
            vec![prm],
        )
        .await?
        {
            lk.creators.insert(
                r.i("id"),
                ExistingCreator { id: r.i("id"), stage: r.s("stage"), last_collected_at: r.oi("last_collected_at"), collected_hash: r.os("collected_hash") },
            );
        }
    }
    Ok(lk)
}

fn summary_of(plans: &[Plan]) -> Summary {
    let mut s = Summary::default();
    for p in plans {
        s.add(p.outcome.result());
    }
    s
}

/// 疑似未成年的雜湊：[[類型, 雜湊], …]
fn minor_pairs(m: &importer::Minor) -> Vec<[String; 2]> {
    let mut out = vec![];
    for a in &m.accounts {
        for h in a.hashes() {
            out.push([format!("account:{}", a.platform_key), h]);
        }
    }
    out
}

// ───── 報告 ─────

const BATCH_COLS: &str = "b.id, b.batch_id, b.status, b.filename, b.collector, b.collector_version, b.campaign, b.record_count, b.generated_at,
  b.created_at, b.committed_at, b.reverted_at, b.report, u.display_name AS uploaded_by_name, cu.display_name AS committed_by_name";

async fn revertable(ctx: &Ctx, id: i64) -> R<i64> {
    Ok(db::scalar(
        &ctx.db,
        "SELECT COUNT(*) FROM creators WHERE first_batch_ref = ? AND stage = 'pending' AND touched = 0 AND deleted_at IS NULL",
        p![id],
    )
    .await?)
}

async fn report(ctx: &Ctx, id: i64, mode: &str, with_issues: bool) -> R<Value> {
    let b = db::first(
        &ctx.db,
        &format!("SELECT {BATCH_COLS} FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by LEFT JOIN users cu ON cu.id = b.committed_by WHERE b.id = ?"),
        p![id],
    )
    .await?
    .ok_or_else(ApiError::not_found)?;
    batch_json(ctx, &b, mode, with_issues).await
}

async fn batch_json(ctx: &Ctx, b: &Row, mode: &str, with_issues: bool) -> R<Value> {
    let id = b.i("id");
    let rep = b.j("report");
    let summary = rep.get("summary").cloned().unwrap_or_else(|| json!(Summary::default()));
    let batch_issues = rep.get("batch_issues").cloned().unwrap_or_else(|| json!([]));
    let mut issues: Vec<Value> = vec![];
    if with_issues {
        for r in db::all(
            &ctx.db,
            "SELECT issues FROM import_rows WHERE batch_ref = ? AND issues IS NOT NULL AND issues <> '[]' ORDER BY row_no LIMIT 3000",
            p![id],
        )
        .await?
        {
            if let Value::Array(a) = r.j("issues") {
                issues.extend(a);
            }
        }
    }
    let status = b.s("status");
    let rev = if status == "committed" { revertable(ctx, id).await? } else { 0 };
    let n = |k: &str| summary.get(k).and_then(Value::as_i64).unwrap_or(0);
    let can_commit = (status == "previewed" || status == "committing") && n("create") + n("update") + n("unchanged") + n("excluded") > 0;
    Ok(json!({
        "id": id, "batch_id": b.s("batch_id"), "mode": mode, "status": status, "filename": b.os("filename"),
        "collector": b.s("collector"), "collector_version": b.s("collector_version"), "campaign": b.os("campaign"),
        "record_count": b.i("record_count"), "generated_at": b.i("generated_at"), "created_at": b.i("created_at"),
        "committed_at": b.oi("committed_at"), "reverted_at": b.oi("reverted_at"),
        "uploaded_by_name": b.os("uploaded_by_name"), "committed_by_name": b.os("committed_by_name"),
        "summary": summary, "batch_issues": batch_issues, "issues": issues,
        "can_commit": can_commit, "can_revert": status == "committed" && rev > 0, "revertable_count": rev,
    }))
}

pub async fn list(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(
        &ctx.db,
        &format!(
            "SELECT {BATCH_COLS} FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by LEFT JOIN users cu ON cu.id = b.committed_by
             ORDER BY b.created_at DESC LIMIT 100"
        ),
        p![],
    )
    .await?;
    let mut items = vec![];
    for r in &rows {
        items.push(batch_json(ctx, r, "dry_run", false).await?);
    }
    Ok(json!({ "items": items }))
}

pub async fn get(ctx: &mut Ctx, id: &str) -> R<Value> {
    report(ctx, web::parse_id(id)?, "dry_run", true).await
}

// ───── 上傳＝預覽 ─────

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() + 0 && i + 2 <= b.len() - 1 {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

pub async fn upload(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let filename = req.headers().get("X-File-Name")?.map(|f| percent_decode(&f)).map(|f| f.chars().take(200).collect::<String>());
    let s = ctx.settings.clone();
    let limits = importer::Limits {
        max_records: s.import_max_records.max(1) as usize,
        max_bytes: (s.import_max_mb.max(1) as usize) * 1024 * 1024,
        error_ratio: s.import_error_ratio,
    };
    let bytes = req.bytes().await.map_err(|_| ApiError::invalid("body", "讀不到檔案"))?;
    let pf = match importer::parse_file(&bytes, ctx.now, &limits) {
        Ok(x) => x,
        Err(e) => {
            ctx.audit("import_rejected", Some("import"), None, json!({ "code": e.code }), None).await?;
            return Ok(rejected(e.code, &e.message, filename.as_deref(), &e.issues));
        }
    };
    drop(bytes);
    // 同一個 batch_id：內容不一樣就整批不收（E005）；一樣就是已經匯入過（W070）
    if let Some(ex) = db::first(&ctx.db, "SELECT id, content_hash FROM import_batches WHERE batch_id = ?", p![pf.batch.batch_id.as_str()]).await? {
        if ex.s("content_hash") != pf.content_hash {
            return Ok(rejected("E005", "batch_id 已經用過，但內容不一樣", filename.as_deref(), &[]));
        }
        let mut rep = report(ctx, ex.i("id"), "dry_run", true).await?;
        if let Some(Value::Array(a)) = rep.get_mut("batch_issues") {
            a.push(json!({ "code": "W070", "level": "warning", "message": "這一批已經匯入過（同一個 batch_id、同樣內容）：每一筆都會是「不變」" }));
        }
        if let Value::Object(m) = &mut rep {
            m.insert("can_commit".into(), json!(m.get("status").and_then(Value::as_str) == Some("previewed")));
        }
        return Ok(rep);
    }
    let keys = importer::lookup_keys(pf.rows.iter());
    let lk = build_lookup(ctx, &keys).await?;
    let plans: Vec<Plan> = pf.rows.iter().map(|r| importer::plan_row(r, &lk)).collect();
    let summary = summary_of(&plans);
    let batch_issues: Vec<Value> = pf.batch_issues.iter().map(issue_json).collect();
    let b = &pf.batch;
    let d = db::run(
        &ctx.db,
        "INSERT INTO import_batches (batch_id, content_hash, format_version, collector, collector_version, generated_at, record_count, campaign, notes,
           filename, status, report, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'previewed', ?, ?, ?)",
        p![b.batch_id.as_str(), pf.content_hash.as_str(), b.format_version.as_str(), b.collector.as_str(), b.collector_version.as_str(),
           b.generated_at, b.record_count, b.campaign.clone(), b.notes.clone(), filename.clone(),
           json!({ "summary": summary, "batch_issues": batch_issues }).to_string(), ctx.uid(), ctx.now],
    )
    .await?;
    let bid = d.last_row_id;
    // 每一筆：結果、問題、原文（命中不再聯絡、疑似未成年、錯誤的不存原文）
    let mut rows: Vec<Value> = Vec::with_capacity(plans.len());
    for (r, pl) in pf.rows.iter().zip(plans.iter()) {
        let res = pl.outcome.result();
        let keep_raw = matches!(pl.outcome, Outcome::Create | Outcome::Update { .. } | Outcome::Unchanged { .. });
        let minor = match &r.data {
            Data::Minor(m) => Some(json!(minor_pairs(m)).to_string()),
            _ => None,
        };
        let issues: Vec<Value> = pl.issues.iter().map(issue_json).collect();
        // 對到名單上的人（更新、不變）：先記下是誰。這一筆還沒提交前，那個人被標疑似未成年或依本人要求刪除時，
        // 才清得到這裡存的原文與問題說明（creators::wipe_collected）；提交時會照實際結果改寫
        let target = match pl.outcome {
            Outcome::Update { creator_id } | Outcome::Unchanged { creator_id } => Some(creator_id),
            _ => None,
        };
        rows.push(json!({
            "r": r.row, "k": r.record_key, "t": r.kind, "res": res,
            "i": if issues.is_empty() { Value::Null } else { json!(json!(issues).to_string()) },
            "raw": if keep_raw { json!(r.raw) } else { Value::Null }, "m": minor, "c": target,
        }));
    }
    let mut stmts: Vec<D1PreparedStatement> = vec![];
    for prm in chunks(&rows) {
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT INTO import_rows (batch_ref, row_no, record_key, kind, result, issues, raw, minor_hashes, creator_id, committed, created_at)
             SELECT ?, json_extract(value, '$.r'), json_extract(value, '$.k'), json_extract(value, '$.t'), json_extract(value, '$.res'),
               json_extract(value, '$.i'), json_extract(value, '$.raw'), json_extract(value, '$.m'), json_extract(value, '$.c'), 0, ? FROM json_each(?)",
            vec![P::I(bid), P::I(ctx.now), prm],
        )?);
    }
    stmts.push(ctx.audit_stmt("import_previewed", Some("import"), Some(bid.to_string()), json!({ "batch_id": b.batch_id, "summary": summary }), None)?);
    for part in stmts.chunks(20) {
        db::batch(&ctx.db, part.to_vec()).await?;
    }
    report(ctx, bid, "dry_run", true).await
}

// ───── 提交 ─────

fn txt(v: &Option<String>) -> P {
    P::from(v.clone())
}

fn json_opt<T: serde::Serialize>(v: &T, empty: bool) -> P {
    if empty {
        P::Null
    } else {
        P::S(serde_json::to_string(v).unwrap_or_default())
    }
}

/// 一筆候選人的寫入句子
fn candidate_stmts(ctx: &Ctx, bid: i64, campaign: &Option<String>, row_id: i64, r: &importer::Row, plan: &Plan, tx: &str) -> worker::Result<(Vec<D1PreparedStatement>, &'static str)> {
    let Data::Candidate(c) = &r.data else { return Ok((vec![], "error")) };
    let mut st: Vec<D1PreparedStatement> = vec![];
    let now = ctx.now;
    let extra_until = c.extra.as_ref().map(|_| now + ctx.settings.retention_raw_days * 86_400_000);
    let issues = json!(plan.issues.iter().map(issue_json).collect::<Vec<_>>()).to_string();
    let dup = !plan.dup_creators.is_empty();
    match &plan.outcome {
        Outcome::Create => {
            let primary = c.accounts.first();
            let source = if primary.map(|a| a.platform.as_str()) == Some("x") { "x_import" } else { "other_import" };
            st.push(db::stmt(
                &ctx.db,
                "INSERT INTO creators (stage, stage_changed_at, source, display_name, language, region_hint, topics, link_pages, tier, score,
                   score_breakdown, reason_codes, evidence, extra, extra_until, collected_hash, campaign, first_batch_ref, last_batch_ref,
                   last_collected_at, possible_duplicate, needs_review_match, tx_req, tx_actor_id, tx_reason, created_at, updated_at)
                 VALUES ('pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?)",
                vec![
                    P::I(now),
                    P::from(source),
                    P::from(primary.and_then(|a| a.display_name.clone())),
                    txt(&c.language),
                    txt(&c.region_hint),
                    json_opt(&c.topics, c.topics.is_empty()),
                    json_opt(&c.link_pages, c.link_pages.is_empty()),
                    txt(&c.tier),
                    P::from(c.score),
                    json_opt(&c.score_breakdown, c.score_breakdown.is_none()),
                    json_opt(&c.reason_codes, c.reason_codes.is_empty()),
                    json_opt(&c.evidence, c.evidence.is_empty()),
                    json_opt(&c.extra, c.extra.is_none()),
                    P::from(extra_until),
                    P::from(plan.collected_hash.clone()),
                    txt(campaign),
                    P::I(bid),
                    P::I(bid),
                    P::I(c.collected_at),
                    P::from(dup),
                    P::from(plan.needs_review_match),
                    P::from(tx),
                    P::from(ctx.actor_id()),
                    P::I(now),
                    P::I(now),
                ],
            )?);
            let sub = "(SELECT id FROM creators WHERE tx_req = ?)";
            for (i, a) in c.accounts.iter().enumerate() {
                st.push(account_insert(ctx, sub, P::from(tx), a, i == 0, c.collected_at)?);
            }
            for (i, x) in c.contacts.iter().enumerate() {
                st.push(contact_insert(ctx, sub, P::from(tx), x, i == 0)?);
            }
            if dup {
                st.push(db::stmt(
                    &ctx.db,
                    "UPDATE creators SET possible_duplicate = 1 WHERE id IN (SELECT value FROM json_each(?))",
                    vec![db::json_param(&plan.dup_creators)],
                )?);
            }
            st.push(db::stmt(
                &ctx.db,
                "UPDATE import_rows SET committed = 1, result = 'create', creator_id = (SELECT id FROM creators WHERE tx_req = ?), issues = ? WHERE id = ?",
                p![tx, issues, row_id],
            )?);
            Ok((st, "create"))
        }
        Outcome::Update { creator_id } => {
            let t = *creator_id;
            st.push(db::stmt(
                &ctx.db,
                "UPDATE creators SET display_name = COALESCE(display_name, ?), language = COALESCE(?, language), region_hint = ?, topics = ?,
                   link_pages = ?, tier = ?, score = ?, score_breakdown = ?, reason_codes = ?, evidence = ?, extra = ?, extra_until = ?,
                   collected_hash = ?, last_batch_ref = ?, last_collected_at = ?, possible_duplicate = MAX(possible_duplicate, ?),
                   needs_review_match = MAX(needs_review_match, ?), version = version + 1, updated_at = ?
                 WHERE id = ? AND deleted_at IS NULL AND suspected_minor = 0",
                vec![
                    P::from(c.accounts.first().and_then(|a| a.display_name.clone())),
                    txt(&c.language),
                    txt(&c.region_hint),
                    json_opt(&c.topics, c.topics.is_empty()),
                    json_opt(&c.link_pages, c.link_pages.is_empty()),
                    txt(&c.tier),
                    P::from(c.score),
                    json_opt(&c.score_breakdown, c.score_breakdown.is_none()),
                    json_opt(&c.reason_codes, c.reason_codes.is_empty()),
                    json_opt(&c.evidence, c.evidence.is_empty()),
                    json_opt(&c.extra, c.extra.is_none()),
                    P::from(extra_until),
                    P::from(plan.collected_hash.clone()),
                    P::I(bid),
                    P::I(c.collected_at),
                    P::from(dup),
                    P::from(plan.needs_review_match),
                    P::I(now),
                    P::I(t),
                ],
            )?);
            for (i, a) in c.accounts.iter().enumerate() {
                match plan.accounts.get(i) {
                    Some(AccountAction::Insert) => st.push(account_insert(ctx, "?", P::I(t), a, false, c.collected_at)?),
                    Some(AccountAction::Update { account_id, renamed_from }) => st.push(db::stmt(
                        &ctx.db,
                        "UPDATE creator_accounts SET handle = ?, handle_lower = ?,
                           handle_history = CASE WHEN ? IS NOT NULL THEN json_insert(COALESCE(handle_history, '[]'), '$[#]', json_object('handle', ?, 'seen_at', ?)) ELSE handle_history END,
                           user_id = COALESCE(user_id, ?), id_hash = COALESCE(id_hash, ?), handle_hash = ?, profile_url = COALESCE(?, profile_url),
                           display_name = ?, bio = ?, followers_count = ?, following_count = ?, posts_count = ?, account_created_at = ?,
                           last_collected_at = ?, updated_at = ? WHERE id = ?",
                        vec![
                            P::from(a.handle.as_str()),
                            P::from(a.handle_lower.as_str()),
                            P::from(renamed_from.clone()),
                            P::from(renamed_from.clone()),
                            P::I(now),
                            P::from(a.user_id.clone()),
                            P::from(a.id_hash()),
                            P::from(a.handle_hash()),
                            P::from(a.profile_url.clone()),
                            P::from(a.display_name.clone()),
                            P::from(a.bio.clone()),
                            P::from(a.followers_count),
                            P::from(a.following_count),
                            P::from(a.posts_count),
                            P::from(a.account_created_at),
                            P::I(c.collected_at),
                            P::I(now),
                            P::I(*account_id),
                        ],
                    )?),
                    _ => {}
                }
            }
            for (i, x) in c.contacts.iter().enumerate() {
                if plan.contact_exists.get(i).copied().unwrap_or(false) {
                    st.push(db::stmt(
                        &ctx.db,
                        "UPDATE contact_channels SET last_seen_at = ?, updated_at = ? WHERE creator_id = ? AND value_hash = ?",
                        p![now, now, t, x.hash.as_str()],
                    )?);
                } else {
                    st.push(contact_insert(ctx, "?", P::I(t), x, false)?);
                }
            }
            if dup {
                st.push(db::stmt(
                    &ctx.db,
                    "UPDATE creators SET possible_duplicate = 1 WHERE id IN (SELECT value FROM json_each(?))",
                    vec![db::json_param(&plan.dup_creators)],
                )?);
            }
            st.push(db::stmt(
                &ctx.db,
                "UPDATE import_rows SET committed = 1, result = 'update', creator_id = ?, issues = ? WHERE id = ?",
                p![t, issues, row_id],
            )?);
            Ok((st, "update"))
        }
        Outcome::Unchanged { creator_id } => {
            st.push(db::stmt(&ctx.db, "UPDATE creators SET last_batch_ref = ? WHERE id = ?", p![bid, *creator_id])?);
            st.push(db::stmt(
                &ctx.db,
                "UPDATE import_rows SET committed = 1, result = 'unchanged', creator_id = ?, issues = ? WHERE id = ?",
                p![*creator_id, issues, row_id],
            )?);
            Ok((st, "unchanged"))
        }
        other => {
            let res = other.result();
            st.push(db::stmt(
                &ctx.db,
                "UPDATE import_rows SET committed = 1, result = ?, raw = NULL, issues = ? WHERE id = ?",
                p![res, issues, row_id],
            )?);
            Ok((st, res))
        }
    }
}

fn account_insert(ctx: &Ctx, sub: &str, cp: P, a: &importer::Account, primary: bool, collected_at: i64) -> worker::Result<D1PreparedStatement> {
    db::stmt(
        &ctx.db,
        &format!(
            "INSERT INTO creator_accounts (creator_id, platform, platform_name, platform_key, user_id, handle, handle_lower, profile_url,
               display_name, bio, followers_count, following_count, posts_count, account_created_at, is_primary, id_hash, handle_hash,
               last_collected_at, created_at, updated_at) VALUES ({sub}, ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
        ),
        vec![
            cp,
            P::from(a.platform.as_str()),
            P::from(a.platform_name.clone()),
            P::from(a.platform_key.as_str()),
            P::from(a.user_id.clone()),
            P::from(a.handle.as_str()),
            P::from(a.handle_lower.as_str()),
            P::from(a.profile_url.clone()),
            P::from(a.display_name.clone()),
            P::from(a.bio.clone()),
            P::from(a.followers_count),
            P::from(a.following_count),
            P::from(a.posts_count),
            P::from(a.account_created_at),
            P::from(primary),
            P::from(a.id_hash()),
            P::from(a.handle_hash()),
            P::I(collected_at),
            P::I(ctx.now),
            P::I(ctx.now),
        ],
    )
}

fn contact_insert(ctx: &Ctx, sub: &str, cp: P, x: &importer::ContactIn, primary: bool) -> worker::Result<D1PreparedStatement> {
    db::stmt(
        &ctx.db,
        &format!(
            "INSERT OR IGNORE INTO contact_channels (creator_id, type, label, value_raw, value_norm, value_hash, maybe_expired, source, source_url,
               for_business, is_primary, status, first_seen_at, last_seen_at, created_at, updated_at)
             VALUES ({sub}, ?,?,?,?,?,?,?,?,?,?, 'unverified', ?,?,?,?)"
        ),
        vec![
            cp,
            P::from(x.contact.kind.as_str()),
            P::from(x.contact.label.clone()),
            P::from(x.raw.as_str()),
            P::from(x.contact.value_norm.as_str()),
            P::from(x.hash.as_str()),
            P::from(x.contact.maybe_expired),
            P::from(x.source.clone()),
            P::from(x.source_url.as_str()),
            P::from(x.for_business),
            P::from(primary),
            P::I(ctx.now),
            P::I(ctx.now),
            P::I(ctx.now),
            P::I(ctx.now),
        ],
    )
}

pub async fn commit(ctx: &mut Ctx, id: &str) -> R<Value> {
    let bid = web::parse_id(id)?;
    let b = db::first(&ctx.db, "SELECT id, status, format_version, campaign, batch_id FROM import_batches WHERE id = ?", p![bid])
        .await?
        .ok_or_else(ApiError::not_found)?;
    match b.s("status").as_str() {
        "committed" => return Ok(json!({ "done": true, "processed": 0, "report": report(ctx, bid, "commit", false).await? })),
        "previewed" | "committing" => {}
        _ => return Err(ApiError::new(422, "not_committable", "這一批不能再提交")),
    }
    if b.s("status") == "previewed" {
        db::batch(
            &ctx.db,
            vec![
                db::stmt(&ctx.db, "UPDATE import_batches SET status = 'committing', committed_by = ? WHERE id = ? AND status = 'previewed'", p![ctx.uid(), bid])?,
                ctx.audit_stmt("import_commit_started", Some("import"), Some(bid.to_string()), Value::Null, None)?,
            ],
        )
        .await?;
    }
    let newer = b.s("format_version").split('.').nth(1).and_then(|x| x.parse::<u32>().ok()).map(|m| m > importer::KNOWN_MINOR).unwrap_or(false);
    let campaign = b.os("campaign");
    let rows = db::all(
        &ctx.db,
        "SELECT id, row_no, kind, result, raw, minor_hashes FROM import_rows WHERE batch_ref = ? AND committed = 0 ORDER BY row_no LIMIT ?",
        p![bid, CHUNK],
    )
    .await?;
    if rows.is_empty() {
        return finish(ctx, bid).await;
    }
    let processed = rows.len();
    // 重新檢查（名單可能在預覽之後變了）
    let mut checked: Vec<(i64, importer::Row)> = vec![];
    let mut minors: Vec<(i64, Vec<[String; 2]>)> = vec![];
    let mut skip_ids: Vec<i64> = vec![];
    for r in &rows {
        let res = r.s("result");
        if r.s("kind") == "suspected_minor" && res == "excluded" {
            let pairs: Vec<[String; 2]> = serde_json::from_value(r.j("minor_hashes")).unwrap_or_default();
            minors.push((r.i("id"), pairs));
        } else if let (Some(raw), true) = (r.os("raw"), ["create", "update", "unchanged"].contains(&res.as_str())) {
            checked.push((r.i("id"), importer::check_record(&raw, r.i("row_no") as usize, newer, ctx.now)));
        } else {
            skip_ids.push(r.i("id"));
        }
    }
    if !skip_ids.is_empty() {
        // 預覽時要新增、更新的，原文已經不在（過了保存期限，或那個人在預覽之後被標疑似未成年、依本人要求刪除）：記成略過
        db::run(
            &ctx.db,
            "UPDATE import_rows SET committed = 1, raw = NULL,
               result = CASE WHEN result IN ('create', 'update', 'unchanged') THEN 'skipped' ELSE result END
             WHERE id IN (SELECT value FROM json_each(?))",
            vec![db::json_param(&skip_ids)],
        )
        .await?;
    }
    let keys = importer::lookup_keys(checked.iter().map(|(_, r)| r));
    let lk = build_lookup(ctx, &keys).await?;
    let base_tx = ctx.tx_req();
    for (row_id, r) in &checked {
        let plan = importer::plan_row(r, &lk);
        let tx = format!("{base_tx}:{}", r.row);
        let (stmts, _) = candidate_stmts(ctx, bid, &campaign, *row_id, r, &plan, &tx)?;
        if let Err(e) = db::batch(&ctx.db, stmts).await {
            // 這一筆寫不進去：記成錯誤，不擋其他筆
            let msg = format!("寫入名單時失敗：{}", db::err_text(&e).chars().take(200).collect::<String>());
            let iss = json!([{ "row": r.row, "record_key": r.record_key, "pointer": format!("/records/{}", r.row - 1), "level": "error",
                               "code": "E_COMMIT", "message": msg, "params": {} }]);
            db::run(&ctx.db, "UPDATE import_rows SET committed = 1, result = 'error', raw = NULL, issues = ? WHERE id = ?", p![iss.to_string(), *row_id])
                .await?;
        }
    }
    // 疑似未成年：寫雜湊、名單上已經有的人標起來
    for (row_id, pairs) in &minors {
        let hashes: Vec<&String> = pairs.iter().map(|p| &p[1]).collect();
        let existing = db::all(
            &ctx.db,
            "SELECT DISTINCT a.creator_id FROM creator_accounts a JOIN creators c ON c.id = a.creator_id
             WHERE c.deleted_at IS NULL AND c.suspected_minor = 0 AND (a.id_hash IN (SELECT value FROM json_each(?1)) OR a.handle_hash IN (SELECT value FROM json_each(?1)))",
            vec![db::json_param(&hashes)],
        )
        .await?;
        for e in &existing {
            creators::mark_minor(ctx, e.i("creator_id"), "other_signal", Some("匯入時被蒐集程式標為疑似未成年"), true).await?;
        }
        // 名單上沒有的寫進去、永久鎖住（0）；已經有、但原因是別的（例如退訂）那幾筆也永久鎖住，一般解除刪不掉
        //（上面標起來的人，他的雜湊已經鎖在他身上，不受影響）
        let mut stmts = vec![];
        for [t, h] in pairs {
            stmts.push(db::stmt(
                &ctx.db,
                "INSERT OR IGNORE INTO suppressions (identifier_type, identifier_hash, reason, note, created_by, created_at, minor_lock) VALUES (?, ?, 'suspected_minor', NULL, ?, ?, 0)",
                p![t.as_str(), h.as_str(), ctx.actor_id(), ctx.now],
            )?);
        }
        stmts.push(db::stmt(
            &ctx.db,
            "UPDATE suppressions SET minor_lock = 0 WHERE minor_lock IS NULL AND identifier_hash IN (SELECT value FROM json_each(?))",
            vec![db::json_param(&hashes)],
        )?);
        stmts.push(db::stmt(&ctx.db, "UPDATE import_rows SET committed = 1 WHERE id = ?", p![*row_id])?);
        db::batch(&ctx.db, stmts).await?;
    }
    let left = db::scalar(&ctx.db, "SELECT COUNT(*) FROM import_rows WHERE batch_ref = ? AND committed = 0", p![bid]).await?;
    if left == 0 {
        let mut out = finish(ctx, bid).await?;
        if let Value::Object(m) = &mut out {
            m.insert("processed".into(), json!(processed));
        }
        return Ok(out);
    }
    Ok(json!({ "done": false, "processed": processed, "report": report(ctx, bid, "commit", false).await? }))
}

async fn finish(ctx: &Ctx, bid: i64) -> R<Value> {
    let counts = db::all(&ctx.db, "SELECT result, COUNT(*) AS n FROM import_rows WHERE batch_ref = ? GROUP BY result", p![bid]).await?;
    let mut s = Summary::default();
    let mut map: HashMap<String, i64> = HashMap::new();
    for c in &counts {
        map.insert(c.s("result"), c.i("n"));
        for _ in 0..c.i("n") {
            s.add(&c.s("result"));
        }
    }
    let b = db::first(&ctx.db, "SELECT report FROM import_batches WHERE id = ?", p![bid]).await?.unwrap_or_default();
    let mut rep = b.j("report");
    if let Value::Object(m) = &mut rep {
        m.insert("summary".into(), json!(s));
    }
    let mut stmts = vec![db::stmt(
        &ctx.db,
        "UPDATE import_batches SET status = 'committed', committed_at = ?, report = ? WHERE id = ? AND status = 'committing'",
        p![ctx.now, rep.to_string(), bid],
    )?];
    if s.excluded > 0 {
        stmts.push(db::stmt(
            &ctx.db,
            "INSERT INTO notices (kind, detail, created_at) VALUES ('import_minor', ?, ?)",
            p![json!({ "import_id": bid, "count": s.excluded }).to_string(), ctx.now],
        )?);
    }
    stmts.push(ctx.audit_stmt("import_committed", Some("import"), Some(bid.to_string()), json!({ "summary": s }), None)?);
    db::batch(&ctx.db, stmts).await?;
    Ok(json!({ "done": true, "processed": 0, "report": report(ctx, bid, "commit", false).await? }))
}

// ───── 收回 ─────

pub async fn revert(ctx: &mut Ctx, id: &str) -> R<Value> {
    let bid = web::parse_id(id)?;
    let b = db::first(&ctx.db, "SELECT status FROM import_batches WHERE id = ?", p![bid]).await?.ok_or_else(ApiError::not_found)?;
    if b.s("status") != "committed" {
        return Err(ApiError::new(422, "not_revertable", "只有提交完成的批次能收回"));
    }
    let ids: Vec<i64> = db::all(
        &ctx.db,
        "SELECT id FROM creators WHERE first_batch_ref = ? AND stage = 'pending' AND touched = 0 AND deleted_at IS NULL",
        p![bid],
    )
    .await?
    .iter()
    .map(|r| r.i("id"))
    .collect();
    let mut stmts = vec![];
    for part in ids.chunks(5000) {
        let prm = db::json_param(&part);
        for sql in [
            "DELETE FROM creator_tags WHERE creator_id IN (SELECT value FROM json_each(?))",
            "DELETE FROM contact_channels WHERE creator_id IN (SELECT value FROM json_each(?))",
            "DELETE FROM creator_accounts WHERE creator_id IN (SELECT value FROM json_each(?))",
            "UPDATE import_rows SET raw = NULL WHERE creator_id IN (SELECT value FROM json_each(?))",
        ] {
            stmts.push(db::stmt(&ctx.db, sql, vec![prm.clone()])?);
        }
        stmts.push(db::stmt(
            &ctx.db,
            "UPDATE creators SET deleted_at = ?, display_name = NULL, region_hint = NULL, topics = NULL, link_pages = NULL, score_breakdown = NULL,
               reason_codes = NULL, evidence = NULL, extra = NULL, extra_until = NULL, collected_hash = NULL, updated_at = ?
             WHERE id IN (SELECT value FROM json_each(?)) AND touched = 0",
            vec![P::I(ctx.now), P::I(ctx.now), prm],
        )?);
    }
    stmts.push(db::stmt(
        &ctx.db,
        "UPDATE import_batches SET status = 'reverted', reverted_by = ?, reverted_at = ? WHERE id = ? AND status = 'committed'",
        p![ctx.uid(), ctx.now, bid],
    )?);
    stmts.push(ctx.audit_stmt("import_reverted", Some("import"), Some(bid.to_string()), json!({ "count": ids.len() }), None)?);
    db::batch(&ctx.db, stmts).await?;
    let mut rep = report(ctx, bid, "revert", false).await?;
    if let Value::Object(m) = &mut rep {
        m.insert("reverted_count".into(), json!(ids.len()));
    }
    Ok(rep)
}
