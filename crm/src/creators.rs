//! 創作者：名單、詳情、狀態轉換、手動新增、管道、標籤、看板、工作台（API.md 第 4、5 節）。

use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use worker::Request;

use crate::codes;
use crate::db::{self, Row, RowExt, P};
use crate::normalize;
use crate::p;
use crate::rules::{self, Actor, Evaluation, Facts, Input, Mode, Stage, Via};
use crate::suppress;
use crate::web::{self, ApiError, Ctx, R};

pub fn double<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Some(Option::deserialize(d)?))
}

// ───── 卡片（CreatorSummary）─────

pub const SUMMARY_SELECT: &str = "SELECT c.id, c.display_name, c.stage, c.tier, c.score, c.owner_id, ou.display_name AS owner_name, c.language,
  (SELECT json_object('platform', a.platform, 'platform_name', a.platform_name, 'handle', a.handle, 'profile_url', a.profile_url)
     FROM creator_accounts a WHERE a.creator_id = c.id ORDER BY a.is_primary DESC, a.id LIMIT 1) AS primary_json,
  (SELECT json_group_array(t) FROM (SELECT DISTINCT ch.type AS t FROM contact_channels ch
     WHERE ch.creator_id = c.id AND ch.value_norm <> '' ORDER BY ch.type)) AS channel_types_json,
  (SELECT json_group_array(json_object('id', tg.id, 'name', tg.name, 'color', tg.color))
     FROM creator_tags ct JOIN tags tg ON tg.id = ct.tag_id WHERE ct.creator_id = c.id) AS tags_json,
  c.next_follow_up_at, c.last_contacted_at, c.last_reply_at, c.latest_reply_class, c.possible_duplicate,
  c.needs_review_match, c.is_dnc, c.suspected_minor, c.source, c.campaign, c.updated_at, c.version
FROM creators c LEFT JOIN users ou ON ou.id = c.owner_id";

fn arr(v: Value) -> Value {
    if v.is_array() {
        v
    } else {
        json!([])
    }
}

pub fn summary_json(r: &Row) -> Value {
    let id = r.i("id");
    let owner = match r.oi("owner_id") {
        Some(o) => json!({ "id": o, "display_name": r.os("owner_name") }),
        None => Value::Null,
    };
    let primary = r.j("primary_json");
    json!({
        "id": id, "ref": format!("c-{id}"), "display_name": r.os("display_name"),
        "primary": if primary.is_object() { primary } else { Value::Null },
        "stage": r.s("stage"), "tier": r.os("tier"), "score": r.f("score"), "owner": owner,
        "language": r.os("language"), "channel_types": arr(r.j("channel_types_json")), "tags": arr(r.j("tags_json")),
        "next_follow_up_at": r.oi("next_follow_up_at"), "last_contacted_at": r.oi("last_contacted_at"),
        "last_reply_at": r.oi("last_reply_at"), "latest_reply_class": r.os("latest_reply_class"),
        "possible_duplicate": r.b("possible_duplicate"), "needs_review_match": r.b("needs_review_match"),
        "is_dnc": r.b("is_dnc"), "suspected_minor": r.b("suspected_minor"), "source": r.s("source"),
        "campaign": r.os("campaign"), "updated_at": r.i("updated_at"), "version": r.i("version"),
    })
}

/// 動態條件
#[derive(Default)]
pub struct Where {
    pub parts: Vec<String>,
    pub params: Vec<P>,
}

impl Where {
    pub fn add(&mut self, sql: &str, ps: Vec<P>) {
        self.parts.push(sql.to_string());
        self.params.extend(ps);
    }
    pub fn sql(&self) -> String {
        if self.parts.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", self.parts.join(" AND "))
        }
    }
}

pub fn like(q: &str) -> String {
    let esc = q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{esc}%")
}

pub async fn summaries(ctx: &Ctx, w: &Where, order: &str, limit: i64, offset: i64) -> R<Vec<Value>> {
    Ok(summaries_from(&summaries_stmt(ctx, w, order, limit, offset)?.all().await?)?)
}

/// 名單摘要那一句：要跟別的查詢併成同一批送時用（首頁）
pub fn summaries_stmt(ctx: &Ctx, w: &Where, order: &str, limit: i64, offset: i64) -> worker::Result<worker::D1PreparedStatement> {
    let sql = format!("{SUMMARY_SELECT}{} ORDER BY {order} LIMIT ? OFFSET ?", w.sql());
    let mut ps = w.params.clone();
    ps.push(P::I(limit));
    ps.push(P::I(offset));
    db::stmt(&ctx.db, &sql, ps)
}

pub fn summaries_from(r: &worker::D1Result) -> worker::Result<Vec<Value>> {
    Ok(db::rows(r)?.iter().map(summary_json).collect())
}

pub async fn count(ctx: &Ctx, w: &Where) -> R<i64> {
    Ok(db::scalar(&ctx.db, &format!("SELECT COUNT(*) FROM creators c{}", w.sql()), w.params.clone()).await?)
}

pub fn cursor_offset(q: &std::collections::HashMap<String, String>) -> i64 {
    q.get("cursor").and_then(|c| c.parse::<i64>().ok()).filter(|x| *x >= 0).unwrap_or(0)
}

pub fn page_limit(q: &std::collections::HashMap<String, String>, def: i64) -> i64 {
    q.get("limit").and_then(|c| c.parse::<i64>().ok()).map(|x| x.clamp(1, 100)).unwrap_or(def)
}

/// 共用篩選：owner、tag、tier
pub fn common_filters(ctx: &Ctx, q: &std::collections::HashMap<String, String>, w: &mut Where) {
    match q.get("owner").map(String::as_str) {
        Some("me") => w.add("c.owner_id = ?", p![ctx.uid()]),
        Some("none") => w.add("c.owner_id IS NULL", p![]),
        Some(x) if x.parse::<i64>().is_ok() => w.add("c.owner_id = ?", p![x.parse::<i64>().unwrap_or(0)]),
        _ => {}
    }
    if let Some(t) = q.get("tag").and_then(|x| x.parse::<i64>().ok()) {
        w.add("EXISTS (SELECT 1 FROM creator_tags ct WHERE ct.creator_id = c.id AND ct.tag_id = ?)", p![t]);
    }
    if let Some(t) = q.get("tier").filter(|x| codes::is_one_of(codes::TIERS, x)) {
        w.add("c.tier = ?", p![t.as_str()]);
    }
}

pub async fn list(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let mut w = Where::default();
    w.add("c.deleted_at IS NULL", p![]);
    if let Some(s) = q.get("q").map(|x| x.trim().trim_start_matches('@').to_string()).filter(|x| !x.is_empty()) {
        if let Some(id) = s.strip_prefix("c-").and_then(|x| x.parse::<i64>().ok()) {
            w.add("c.id = ?", p![id]);
        } else {
            let l = like(&s.to_lowercase());
            let l2 = like(&s);
            w.add(
                "(c.display_name LIKE ? ESCAPE '\\' OR c.notes LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM creator_accounts a WHERE a.creator_id = c.id
                  AND (a.handle_lower LIKE ? ESCAPE '\\' OR a.display_name LIKE ? ESCAPE '\\' OR a.bio LIKE ? ESCAPE '\\')))",
                p![l2.as_str(), l2.as_str(), l.as_str(), l2.as_str(), l2.as_str()],
            );
        }
    }
    if let Some(st) = q.get("stage") {
        let list: Vec<&str> = st.split(',').map(str::trim).filter(|x| Stage::parse(x).is_some()).collect();
        if !list.is_empty() {
            w.add("c.stage IN (SELECT value FROM json_each(?))", vec![db::json_param(&list)]);
        }
    }
    common_filters(ctx, &q, &mut w);
    if let Some(l) = q.get("language").filter(|x| codes::is_one_of(codes::LANGUAGES, x)) {
        w.add("c.language = ?", p![l.as_str()]);
    }
    if let Some(t) = q.get("channel").filter(|x| codes::is_one_of(codes::CHANNEL_TYPES, x)) {
        w.add("EXISTS (SELECT 1 FROM contact_channels ch WHERE ch.creator_id = c.id AND ch.type = ? AND ch.value_norm <> '')", p![t.as_str()]);
    }
    if q.get("has_channel").map(String::as_str) == Some("1") {
        w.add(
            "EXISTS (SELECT 1 FROM contact_channels ch WHERE ch.creator_id = c.id AND ch.value_norm <> '' AND ch.status NOT IN ('bounced','invalid','opted_out','suppressed'))",
            p![],
        );
    }
    if q.get("overdue").map(String::as_str) == Some("1") {
        w.add("c.next_follow_up_at IS NOT NULL AND c.next_follow_up_at < ?", p![ctx.now]);
    }
    if q.get("dup").map(String::as_str) == Some("1") {
        w.add("c.possible_duplicate = 1", p![]);
    }
    if q.get("review_match").map(String::as_str) == Some("1") {
        w.add("c.needs_review_match = 1", p![]);
    }
    if let Some(b) = q.get("batch").and_then(|x| x.parse::<i64>().ok()) {
        w.add("(c.first_batch_ref = ? OR c.last_batch_ref = ?)", p![b, b]);
    }
    if let Some(rc) = q.get("reply_class").filter(|x| codes::is_one_of(codes::REPLY_CLASSES, x)) {
        w.add("c.latest_reply_class = ?", p![rc.as_str()]);
    }
    if let Some(s) = q.get("source").filter(|x| codes::is_one_of(codes::SOURCES, x)) {
        w.add("c.source = ?", p![s.as_str()]);
    }
    if let Some(cp) = q.get("campaign").filter(|x| !x.is_empty()) {
        w.add("c.campaign = ?", p![cp.as_str()]);
    }
    let order = match q.get("sort").map(String::as_str) {
        Some("-score") => "c.score IS NULL, c.score DESC, c.id DESC",
        Some("score") => "c.score IS NULL, c.score ASC, c.id ASC",
        Some("updated_at") => "c.updated_at ASC, c.id ASC",
        Some("next_follow_up_at") => "c.next_follow_up_at IS NULL, c.next_follow_up_at ASC, c.id ASC",
        _ => "c.updated_at DESC, c.id DESC",
    };
    let limit = page_limit(&q, 50);
    let offset = cursor_offset(&q);
    let mut items = summaries(ctx, &w, order, limit + 1, offset).await?;
    let more = items.len() as i64 > limit;
    items.truncate(limit as usize);
    let total = count(ctx, &w).await?;
    Ok(json!({ "items": items, "next_cursor": if more { Some((offset + limit).to_string()) } else { None }, "total": total }))
}

// ───── 事實與狀態機 ─────

pub struct Core {
    pub id: i64,
    pub stage: Stage,
    pub version: i64,
    pub owner_id: Option<i64>,
    pub is_dnc: bool,
    pub suspected_minor: bool,
    pub language: Option<String>,
    pub display_name: Option<String>,
}

const FACTS_SQL: &str = "SELECT c.id, c.stage, c.version, c.owner_id, c.review_status, c.is_dnc, c.cooldown_until, c.suspected_minor,
  c.stage_changed_at, c.language, c.display_name,
  (SELECT COUNT(*) FROM outreach_messages o WHERE o.creator_id = c.id AND o.sent_at IS NOT NULL) AS sent,
  (SELECT COUNT(*) FROM contact_channels ch WHERE ch.creator_id = c.id AND ch.value_norm <> ''
      AND ch.status NOT IN ('bounced','invalid','opted_out','suppressed')) AS usable,
  (SELECT COUNT(*) FROM replies r WHERE r.creator_id = c.id) AS replies,
  (SELECT r.reply_class || ':' || r.class_confirmed FROM replies r WHERE r.creator_id = c.id
      ORDER BY r.received_at DESC, r.id DESC LIMIT 1) AS latest,
  (SELECT COUNT(*) FROM replies r WHERE r.creator_id = c.id AND r.received_at > c.stage_changed_at) AS after_stage
FROM creators c WHERE c.id = ? AND c.deleted_at IS NULL";

fn core_facts(r: &Row, now: i64) -> (Core, Facts) {
    let latest = r.s("latest");
    let core = Core {
        id: r.i("id"),
        stage: Stage::parse(&r.s("stage")).unwrap_or(Stage::Pending),
        version: r.i("version"),
        owner_id: r.oi("owner_id"),
        is_dnc: r.b("is_dnc"),
        suspected_minor: r.b("suspected_minor"),
        language: r.os("language"),
        display_name: r.os("display_name"),
    };
    let facts = Facts {
        review_rejected: r.s("review_status") == "rejected",
        has_owner: core.owner_id.is_some(),
        sent_outreach: r.i("sent") as u32,
        usable_channel: r.i("usable") > 0,
        is_dnc: core.is_dnc,
        in_cooldown: r.oi("cooldown_until").map(|c| c > now).unwrap_or(false),
        reply_count: r.i("replies") as u32,
        interest_confirmed: latest == "interested:1" || latest == "question:1",
        reply_after_stage_change: r.i("after_stage") > 0,
        suspected_minor: core.suspected_minor,
    };
    (core, facts)
}

pub async fn load(ctx: &Ctx, id: i64) -> R<(Core, Facts)> {
    let r = db::first(&ctx.db, FACTS_SQL, p![id]).await?.ok_or_else(ApiError::not_found)?;
    Ok(core_facts(&r, ctx.now))
}

pub fn eval_json(ev: &Evaluation) -> Value {
    json!({ "to": ev.to.as_str(), "allowed": ev.allowed, "needs": ev.needs, "reason_codes": ev.reason_codes,
            "guards": ev.guards, "blocked_code": ev.blocked_code })
}

fn guard_failed(ev: &Evaluation) -> ApiError {
    ApiError::new(422, "guard_failed", "還不能改成這個狀態")
        .with("guards", &ev.guards)
        .with("blocked_code", ev.blocked_code)
        .with("needs", &ev.needs)
}

/// 一次改動：creators 的一個 UPDATE（帶新的 tx_req），加上「這個 UPDATE 成功才做」的其他句子，全部在同一個交易
pub struct Change {
    pub stage: Option<Stage>,
    pub reason: Option<String>,
    pub note: Option<String>,
    pub guards: Option<Value>,
    pub sets: Vec<(&'static str, P)>,
    pub raw_sets: Vec<&'static str>,
    /// SQL 要以 WHERE 子句結尾（會自動加上條件）
    pub side: Vec<(String, Vec<P>)>,
}

impl Change {
    pub fn new() -> Self {
        Change { stage: None, reason: None, note: None, guards: None, sets: vec![], raw_sets: vec![], side: vec![] }
    }
    pub fn set(mut self, col: &'static str, v: impl Into<P>) -> Self {
        self.sets.push((col, v.into()));
        self
    }
    pub fn side(&mut self, sql: impl Into<String>, ps: Vec<P>) {
        self.side.push((sql.into(), ps));
    }
    /// 稽核：和其他句子一樣，名單改動成功才寫
    pub fn audit(&mut self, a: (String, Vec<P>)) {
        self.side.push(a);
    }
}

impl Default for Change {
    fn default() -> Self {
        Change::new()
    }
}

const GUARD_SQL: &str = " AND EXISTS (SELECT 1 FROM creators WHERE id = ? AND tx_req = ?)";

pub async fn apply(ctx: &Ctx, id: i64, version: i64, ch: Change) -> R<()> {
    let tx = ctx.tx_req();
    let mut cols: Vec<String> = ["tx_req = ?", "tx_actor_id = ?", "tx_reason = ?", "tx_note = ?", "tx_guards = ?", "version = version + 1", "updated_at = ?", "touched = 1"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let mut ps = p![tx.as_str(), ctx.actor_id(), ch.reason, ch.note, ch.guards.map(|g| g.to_string()), ctx.now];
    if let Some(st) = ch.stage {
        cols.push("stage = ?".into());
        ps.push(P::from(st.as_str()));
        cols.push("stage_changed_at = ?".into());
        ps.push(P::I(ctx.now));
    }
    for (c, v) in ch.sets {
        cols.push(format!("{c} = ?"));
        ps.push(v);
    }
    for raw in ch.raw_sets {
        cols.push(raw.to_string());
    }
    ps.push(P::I(id));
    ps.push(P::I(version));
    let sql = format!("UPDATE creators SET {} WHERE id = ? AND version = ? AND deleted_at IS NULL", cols.join(", "));
    let mut stmts = vec![db::stmt(&ctx.db, &sql, ps)?];
    for (sql, mut ps) in ch.side {
        ps.push(P::I(id));
        ps.push(P::S(tx.clone()));
        stmts.push(db::stmt(&ctx.db, &format!("{sql}{GUARD_SQL}"), ps)?);
    }
    let res = db::batch(&ctx.db, stmts).await?;
    // 改狀態時觸發器會另外寫狀態歷史，D1 回報的筆數可能大於 1；0 筆才是版本不對
    if db::done(&res[0])?.changes == 0 {
        return Err(ApiError::conflict());
    }
    Ok(())
}

/// 取消待發外聯
pub fn cancel_drafts(ch: &mut Change, ctx: &Ctx, id: i64) {
    ch.side("UPDATE outreach_messages SET status = 'cancelled', updated_at = ? WHERE creator_id = ? AND status = 'draft'", p![ctx.now, id]);
}

pub struct TxIn<'a> {
    pub to: Stage,
    pub via: Via,
    pub reason: Option<&'a str>,
    pub note: Option<&'a str>,
    pub owner_id: Option<i64>,
    pub mislabel: bool,
    pub expected_version: Option<i64>,
    /// 用系統的身分判斷（退訂、依本人要求刪除）
    pub system: bool,
    pub extra: Change,
}

impl<'a> TxIn<'a> {
    pub fn to(to: Stage) -> Self {
        TxIn { to, via: Via::Normal, reason: None, note: None, owner_id: None, mislabel: false, expected_version: None, system: false, extra: Change::new() }
    }
}

/// 狀態轉換的唯一入口：判斷守衛 → 一個交易寫進去
pub async fn transition(ctx: &Ctx, id: i64, t: TxIn<'_>) -> R<()> {
    let (core, facts) = load(ctx, id).await?;
    if let Some(v) = t.expected_version {
        if v != core.version {
            return Err(ApiError::conflict());
        }
    }
    let actor = if t.system { Actor::System } else { ctx.actor() };
    let input = Input { reason: t.reason, note: t.note, owner_given: t.owner_id.is_some(), mislabel_confirmed: t.mislabel };
    let ev = rules::evaluate(core.stage, t.to, actor, t.via, &facts, &input, Mode::Execute);
    if !ev.allowed {
        return Err(guard_failed(&ev));
    }
    let mut ch = t.extra;
    ch.stage = Some(t.to);
    ch.reason = t.reason.map(str::to_string);
    ch.note = t.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    ch.guards = Some(json!(ev.guards));
    match (t.to, t.via) {
        (Stage::Qualified, _) => {
            if let Some(o) = t.owner_id {
                ch.sets.push(("owner_id", P::I(o)));
            }
            ch.sets.push(("review_status", P::from("approved")));
            ch.sets.push(("reviewed_by", P::from(ctx.actor_id())));
            ch.sets.push(("reviewed_at", P::I(ctx.now)));
        }
        (Stage::Excluded, Via::MinorFlow) => {
            ch.sets.push(("exclude_reason", P::from(codes::EXCLUDE_REASON_MINOR)));
            ch.sets.push(("suspected_minor", P::I(1)));
            ch.sets.push(("next_follow_up_at", P::Null));
            cancel_drafts(&mut ch, ctx, id);
        }
        (Stage::Excluded, _) => {
            ch.sets.push(("exclude_reason", P::from(t.reason)));
            ch.sets.push(("next_follow_up_at", P::Null));
            cancel_drafts(&mut ch, ctx, id);
        }
        (Stage::Replied, _) => ch.sets.push(("next_follow_up_at", P::Null)),
        (Stage::Negotiating, _) => {
            ch.sets.push(("decline_reason", P::Null));
            ch.sets.push(("cooldown_until", P::Null));
            ch.sets.push(("next_follow_up_at", P::Null));
        }
        (Stage::Agreed, _) => ch.sets.push(("agreed_at", P::I(ctx.now))),
        (Stage::Declined, _) => {
            ch.sets.push(("decline_reason", P::from(t.reason)));
            ch.sets.push(("cooldown_until", P::I(ctx.now + ctx.settings.cooldown_days * 86_400_000)));
            ch.sets.push(("next_follow_up_at", P::Null));
            cancel_drafts(&mut ch, ctx, id);
        }
        (Stage::DoNotContact, _) => {
            ch.sets.push(("is_dnc", P::I(1)));
            ch.sets.push(("next_follow_up_at", P::Null));
            cancel_drafts(&mut ch, ctx, id);
            let reason = suppress::reason_for_dnc(t.reason.unwrap_or("manual"));
            let note = ch.note.clone();
            suppress::suppress_all(&mut ch, ctx, id, reason, note);
        }
        (Stage::Pending, _) if core.stage == Stage::Excluded => {
            ch.sets.push(("suspected_minor", P::I(0)));
            ch.sets.push(("exclude_reason", P::Null));
            ch.sets.push(("review_status", P::from("pending")));
            if core.suspected_minor {
                // 確認誤標：解開他鎖住的雜湊（上面先把 suspected_minor 改成 0，觸發器才放行）
                suppress::unlock_minor(&mut ch, id);
            }
        }
        (Stage::Pending, _) => {
            ch.sets.push(("is_dnc", P::I(0)));
            ch.sets.push(("review_status", P::from("pending")));
        }
        _ => {}
    }
    apply(ctx, id, core.version, ch).await
}

// ───── 詳情（CreatorDetail）─────

pub async fn detail(ctx: &Ctx, id: i64) -> R<Value> {
    let d = &ctx.db;
    let res = db::batch(
        d,
        vec![
            db::stmt(d, &format!("{SUMMARY_SELECT} WHERE c.id = ? AND c.deleted_at IS NULL"), p![id])?,
            db::stmt(
                d,
                "SELECT c.region_hint, c.topics, c.link_pages, c.score_breakdown, c.reason_codes, c.evidence, c.review_status,
                   c.reviewed_at, ru.display_name AS reviewed_by_name, c.decline_reason, c.exclude_reason, c.cooldown_until, c.notes,
                   c.agreed_at, c.handoff_status, c.last_collected_at, c.created_at, c.source_note, c.follow_up_count, c.stage_changed_at,
                   c.erased_at
                 FROM creators c LEFT JOIN users ru ON ru.id = c.reviewed_by WHERE c.id = ?",
                p![id],
            )?,
            db::stmt(
                d,
                "SELECT id, platform, platform_name, user_id, handle, handle_history, profile_url, display_name, bio,
                   followers_count, following_count, posts_count, is_primary
                 FROM creator_accounts WHERE creator_id = ? ORDER BY is_primary DESC, id",
                p![id],
            )?,
            db::stmt(
                d,
                "SELECT id, type, label, value_norm, source, source_url, for_business, is_primary, status, maybe_expired, last_seen_at
                 FROM contact_channels WHERE creator_id = ? ORDER BY is_primary DESC, id",
                p![id],
            )?,
            db::stmt(
                d,
                "SELECT o.id, COALESCE(o.sent_at, o.created_at) AS at, o.status, o.channel_type, o.subject, o.body,
                   u.display_name AS sent_by_name, o.send_method, o.delivery, o.sequence_no, o.language, o.error
                 FROM outreach_messages o LEFT JOIN users u ON u.id = COALESCE(o.sent_by, o.created_by)
                 WHERE o.creator_id = ? ORDER BY at DESC, o.id DESC LIMIT 100",
                p![id],
            )?,
            db::stmt(
                d,
                "SELECT id, received_at AS at, body, reply_class, class_confirmed, source, channel_type
                 FROM replies WHERE creator_id = ? ORDER BY received_at DESC, id DESC LIMIT 100",
                p![id],
            )?,
            db::stmt(
                d,
                "SELECT t.id, t.occurred_at AS at, t.from_stage, t.to_stage, u.display_name AS actor_name, t.reason_code, t.note
                 FROM stage_transitions t LEFT JOIN users u ON u.id = t.actor_id
                 WHERE t.creator_id = ? ORDER BY t.occurred_at DESC, t.id DESC LIMIT 100",
                p![id],
            )?,
            db::stmt(d, FACTS_SQL, p![id])?,
        ],
    )
    .await?;
    let s = db::rows(&res[0])?.into_iter().next().ok_or_else(ApiError::not_found)?;
    let x = db::rows(&res[1])?.into_iter().next().unwrap_or_default();
    let accounts = db::rows(&res[2])?;
    let channels = db::rows(&res[3])?;
    let mut out = summary_json(&s);
    let primary = accounts.first();
    let acc_json: Vec<Value> = accounts
        .iter()
        .map(|a| {
            json!({ "id": a.i("id"), "platform": a.s("platform"), "platform_name": a.os("platform_name"), "user_id": a.os("user_id"),
                    "handle": a.s("handle"), "handle_history": arr(a.j("handle_history")), "profile_url": a.os("profile_url"),
                    "display_name": a.os("display_name"), "bio": a.os("bio"), "followers_count": a.oi("followers_count"),
                    "following_count": a.oi("following_count"), "posts_count": a.oi("posts_count"), "is_primary": a.b("is_primary") })
        })
        .collect();
    let ch_json: Vec<Value> = channels
        .iter()
        .map(|c| {
            json!({ "id": c.i("id"), "type": c.s("type"), "label": c.os("label"), "value": c.s("value_norm"), "source": c.os("source"),
                    "source_url": c.os("source_url"), "for_business": c.b("for_business"), "is_primary": c.b("is_primary"),
                    "status": c.s("status"), "maybe_expired": c.b("maybe_expired"), "last_seen_at": c.oi("last_seen_at") })
        })
        .collect();
    let mut timeline: Vec<(i64, i64, Value)> = vec![];
    for o in db::rows(&res[4])? {
        timeline.push((o.i("at"), 3, json!({ "kind": "outreach", "id": o.i("id"), "at": o.i("at"), "status": o.s("status"),
            "channel_type": o.s("channel_type"), "subject": o.os("subject"), "body": o.s("body"), "sent_by_name": o.os("sent_by_name"),
            "send_method": o.os("send_method"), "delivery": o.os("delivery"), "sequence_no": o.i("sequence_no"),
            "language": o.s("language"), "error": o.os("error") })));
    }
    for r in db::rows(&res[5])? {
        timeline.push((r.i("at"), 2, json!({ "kind": "reply", "id": r.i("id"), "at": r.i("at"), "body": r.s("body"),
            "reply_class": r.s("reply_class"), "class_confirmed": r.b("class_confirmed"), "source": r.s("source"),
            "channel_type": r.os("channel_type") })));
    }
    for t in db::rows(&res[6])? {
        timeline.push((t.i("at"), 1, json!({ "kind": "transition", "id": t.i("id"), "at": t.i("at"), "from": t.os("from_stage"),
            "to": t.s("to_stage"), "actor_name": t.os("actor_name"), "reason_code": t.os("reason_code"), "note": t.os("note") })));
    }
    timeline.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    let tl: Vec<Value> = timeline.into_iter().map(|(_, _, v)| v).collect();
    let fr = db::rows(&res[7])?.into_iter().next().ok_or_else(ApiError::not_found)?;
    let (core, facts) = core_facts(&fr, ctx.now);
    let transitions: Vec<Value> = rules::list_transitions(core.stage, ctx.actor(), &facts).iter().map(eval_json).collect();
    if let Value::Object(m) = &mut out {
        let ext = json!({
            "bio": primary.and_then(|a| a.os("bio")), "profile_url": primary.and_then(|a| a.os("profile_url")),
            "region_hint": x.os("region_hint"), "topics": arr(x.j("topics")), "link_pages": arr(x.j("link_pages")),
            "score_breakdown": x.j("score_breakdown"), "reason_codes": arr(x.j("reason_codes")), "evidence": arr(x.j("evidence")),
            "review_status": x.s("review_status"), "reviewed_by_name": x.os("reviewed_by_name"), "reviewed_at": x.oi("reviewed_at"),
            "decline_reason": x.os("decline_reason"), "exclude_reason": x.os("exclude_reason"), "cooldown_until": x.oi("cooldown_until"),
            "notes": x.os("notes"), "agreed_at": x.oi("agreed_at"), "handoff_status": x.s("handoff_status"),
            "last_collected_at": x.oi("last_collected_at"), "created_at": x.i("created_at"), "source_note": x.os("source_note"),
            "follow_up_count": x.i("follow_up_count"), "stage_changed_at": x.i("stage_changed_at"), "erased": x.oi("erased_at").is_some(),
            "accounts": acc_json, "channels": ch_json, "timeline": tl, "transitions": transitions,
        });
        if let Value::Object(e) = ext {
            m.extend(e);
        }
    }
    Ok(out)
}

pub async fn get(ctx: &mut Ctx, id: &str) -> R<Value> {
    detail(ctx, web::parse_id(id)?).await
}

pub async fn transitions(ctx: &mut Ctx, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let (core, facts) = load(ctx, id).await?;
    let items: Vec<Value> = rules::list_transitions(core.stage, ctx.actor(), &facts).iter().map(eval_json).collect();
    Ok(json!({ "items": items }))
}

#[derive(Deserialize)]
struct TransitionIn {
    #[serde(default)]
    to: String,
    expected_version: Option<i64>,
    reason_code: Option<String>,
    note: Option<String>,
    owner_id: Option<i64>,
    #[serde(default)]
    minor_mislabel_confirmed: bool,
}

pub async fn ensure_user(ctx: &Ctx, uid: i64) -> R<()> {
    let r = db::first(&ctx.db, "SELECT id FROM users WHERE id = ? AND is_active = 1", p![uid]).await?;
    if r.is_none() {
        return Err(ApiError::invalid("owner_id", "找不到這位成員"));
    }
    Ok(())
}

pub async fn do_transition(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: TransitionIn = web::read_json(req).await?;
    let to = Stage::parse(&b.to).ok_or_else(|| ApiError::invalid("to", "沒有這個狀態"))?;
    let v = b.expected_version.ok_or_else(|| ApiError::invalid("expected_version", "缺少 expected_version"))?;
    if let Some(o) = b.owner_id {
        ensure_user(ctx, o).await?;
    }
    if let Some(n) = &b.note {
        if !web::text_len_ok(n, 2000) {
            return Err(ApiError::invalid("note", "說明最多 2000 字"));
        }
    }
    let (core, _) = load(ctx, id).await?;
    let mut t = TxIn::to(to);
    t.reason = b.reason_code.as_deref();
    t.note = b.note.as_deref();
    t.owner_id = b.owner_id;
    t.mislabel = b.minor_mislabel_confirmed;
    t.expected_version = Some(v);
    t.extra.audit(ctx.audit_sql(
        "creator_transition",
        Some("creator"),
        Some(id.to_string()),
        json!({ "from": core.stage.as_str(), "to": to.as_str(), "reason_code": b.reason_code }),
        None,
    ));
    transition(ctx, id, t).await?;
    if to == Stage::Pending && core.stage == Stage::Excluded && core.suspected_minor {
        ctx.audit("minor_unmarked", Some("creator"), Some(id.to_string()), Value::Null, b.note.as_deref()).await?;
    }
    detail(ctx, id).await
}

// ───── 疑似未成年、不再聯絡、依本人要求刪除 ─────

/// 清掉蒐集來的資料與聯絡方式（雜湊已經先寫進不再聯絡）
pub fn wipe_collected(ch: &mut Change, ctx: &Ctx, id: i64) {
    for (col, v) in [
        ("display_name", P::Null),
        ("region_hint", P::Null),
        ("topics", P::Null),
        ("link_pages", P::Null),
        ("score_breakdown", P::Null),
        ("reason_codes", P::Null),
        ("evidence", P::Null),
        ("extra", P::Null),
        ("extra_until", P::Null),
        ("collected_hash", P::Null),
        ("possible_duplicate", P::I(0)),
        ("needs_review_match", P::I(0)),
    ] {
        ch.sets.push((col, v));
    }
    // 匯入紀錄：原文，以及問題說明（例如 W010「帳號改名了：舊 → 新」含帳號名稱）。
    // 還沒提交的預覽也算：上傳時就記下這一筆對到的人（imports.rs 的 upload）
    ch.side("UPDATE import_rows SET raw = NULL, issues = NULL WHERE creator_id = ?", p![id]);
    ch.side("UPDATE outreach_messages SET channel_id = NULL, updated_at = ? WHERE creator_id = ?", p![ctx.now, id]);
    ch.side("UPDATE replies SET channel_id = NULL WHERE creator_id = ?", p![id]);
    ch.side("DELETE FROM contact_channels WHERE creator_id = ?", p![id]);
    ch.side("DELETE FROM creator_accounts WHERE creator_id = ?", p![id]);
}

/// 標疑似未成年（任何狀態都可以）。`system`：匯入時由系統標
pub async fn mark_minor(ctx: &Ctx, id: i64, reason_code: &str, note: Option<&str>, system: bool) -> R<()> {
    let (core, facts) = load(ctx, id).await?;
    if core.suspected_minor {
        return Ok(());
    }
    if !codes::is_one_of(codes::MINOR_REASONS, reason_code) {
        return Err(ApiError::invalid("reason_code", "請選疑似未成年的原因"));
    }
    let mut ch = Change::new();
    suppress::suppress_all(&mut ch, ctx, id, "suspected_minor", None);
    wipe_collected(&mut ch, ctx, id);
    ch.side(
        "INSERT INTO notices (kind, creator_id, detail, created_at) SELECT 'minor_marked', ?, ?, ? WHERE 1",
        p![id, json!({ "reason_code": reason_code, "by": if system { Value::Null } else { json!(ctx.actor_id()) } }).to_string(), ctx.now],
    );
    ch.audit(ctx.audit_sql("minor_marked", Some("creator"), Some(id.to_string()), json!({ "reason_code": reason_code }), note));
    if core.stage == Stage::Excluded {
        // 已經是「已排除」：不用轉狀態，直接加標記
        ch.reason = Some(reason_code.to_string());
        ch.note = note.map(str::to_string);
        ch.sets.push(("exclude_reason", P::from(codes::EXCLUDE_REASON_MINOR)));
        ch.sets.push(("suspected_minor", P::I(1)));
        ch.sets.push(("next_follow_up_at", P::Null));
        cancel_drafts(&mut ch, ctx, id);
        return apply(ctx, id, core.version, ch).await;
    }
    let _ = facts;
    // 匯入時也用提交的人的身分判斷（系統不能走「待審、合格 → 已排除」）
    let mut t = TxIn::to(Stage::Excluded);
    t.via = Via::MinorFlow;
    t.reason = Some(reason_code);
    t.note = note;
    t.extra = ch;
    transition(ctx, id, t).await
}

#[derive(Deserialize)]
struct MinorIn {
    #[serde(default)]
    reason_code: String,
    note: Option<String>,
}

pub async fn minor(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: MinorIn = web::read_json(req).await?;
    mark_minor(ctx, id, &b.reason_code, b.note.as_deref(), false).await?;
    detail(ctx, id).await
}

/// 不再聯絡（使用者按的、或退訂、或刪除要求）。已經是不再聯絡就什麼都不做
pub async fn make_dnc(ctx: &Ctx, id: i64, reason: &str, note: Option<&str>, system: bool) -> R<()> {
    let (core, _) = load(ctx, id).await?;
    if core.stage == Stage::DoNotContact {
        return Ok(());
    }
    if core.stage == Stage::Excluded {
        // 已排除的人沒有路可以轉，只加上不再聯絡
        let mut ch = Change::new();
        ch.reason = Some(reason.to_string());
        ch.note = note.map(str::to_string);
        ch.sets.push(("is_dnc", P::I(1)));
        cancel_drafts(&mut ch, ctx, id);
        suppress::suppress_all(&mut ch, ctx, id, suppress::reason_for_dnc(reason), note.map(str::to_string));
        return apply(ctx, id, core.version, ch).await;
    }
    let mut t = TxIn::to(Stage::DoNotContact);
    t.reason = Some(reason);
    t.note = note;
    t.system = system;
    transition(ctx, id, t).await
}

#[derive(Deserialize)]
struct DncIn {
    #[serde(default)]
    reason: String,
    note: Option<String>,
}

pub async fn dnc(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: DncIn = web::read_json(req).await?;
    if !codes::is_one_of(codes::DNC_USER_REASONS, &b.reason) {
        return Err(ApiError::invalid("reason", "請選不再聯絡的原因"));
    }
    make_dnc(ctx, id, &b.reason, b.note.as_deref(), false).await?;
    ctx.audit("creator_dnc", Some("creator"), Some(id.to_string()), json!({ "reason": b.reason }), b.note.as_deref()).await?;
    detail(ctx, id).await
}

#[derive(Deserialize)]
struct EraseIn {
    note: Option<String>,
}

/// 依本人要求刪除：寫進不再聯絡（只留雜湊），刪掉個資、外聯與回覆的內容
pub async fn erase(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: EraseIn = web::read_json(req).await?;
    let note = web::clean(b.note.as_deref()).ok_or_else(|| ApiError::invalid("note", "請寫說明（本人在哪裡、什麼時候要求的）"))?;
    let (core, _) = load(ctx, id).await?;
    // 先轉不再聯絡（能轉的話），雜湊在這一步寫進去
    if core.stage != Stage::DoNotContact && core.stage != Stage::Excluded {
        make_dnc(ctx, id, "deletion_request", None, true).await?;
    }
    let (core, _) = load(ctx, id).await?;
    let mut ch = Change::new();
    ch.reason = Some("deletion_request".into());
    ch.sets.push(("is_dnc", P::I(1)));
    suppress::suppress_all(&mut ch, ctx, id, "deletion_request", None);
    // 還沒配對、或被忽略的來信，寄件地址是他的 email：整筆刪掉（要在清掉聯絡方式之前；已經掛在回覆上的不動）
    ch.side(
        "DELETE FROM inbound_mail WHERE matched_creator_id IS NULL
           AND from_addr IN (SELECT value_norm FROM contact_channels WHERE creator_id = ? AND type = 'email' AND value_norm <> '')
           AND id NOT IN (SELECT inbound_id FROM replies WHERE inbound_id IS NOT NULL)",
        p![id],
    );
    wipe_collected(&mut ch, ctx, id);
    ch.sets.push(("notes", P::Null));
    ch.sets.push(("source_note", P::Null));
    ch.sets.push(("campaign", P::Null));
    ch.sets.push(("erased_at", P::I(ctx.now)));
    ch.sets.push(("deleted_at", P::I(ctx.now)));
    ch.side("UPDATE outreach_messages SET body = '', subject = NULL, to_value = NULL, error = NULL WHERE creator_id = ?", p![id]);
    ch.side("UPDATE replies SET body = '', subject = NULL, inbound_id = NULL WHERE creator_id = ?", p![id]);
    ch.side("DELETE FROM inbound_mail WHERE matched_creator_id = ?", p![id]);
    ch.side("UPDATE stage_transitions SET note = NULL WHERE creator_id = ?", p![id]);
    ch.side("UPDATE suppressions SET note = NULL WHERE creator_id = ?", p![id]);
    ch.side("DELETE FROM creator_tags WHERE creator_id = ?", p![id]);
    ch.side("DELETE FROM notices WHERE creator_id = ? AND resolved_at IS NULL", p![id]);
    // 稽核的理由：記在這個人底下的，以及記在他的外聯、回覆、名單、解除申請底下的（例如手動標退信時寫的說明）
    //（編號用文字比對：稽核的 entity_id 是文字）
    ch.side("UPDATE audit_logs SET reason = NULL WHERE entity_type = 'creator' AND entity_id = ? AND reason IS NOT NULL", p![id.to_string()]);
    ch.side("UPDATE audit_logs SET reason = NULL WHERE entity_type = 'suppression' AND entity_id = ? AND reason IS NOT NULL", p![format!("c:{id}")]);
    for (kind, table) in [("outreach", "outreach_messages"), ("reply", "replies"), ("dnc_lift", "dnc_lift_requests")] {
        ch.side(
            format!(
                "UPDATE audit_logs SET reason = NULL WHERE entity_type = '{kind}'
                   AND entity_id IN (SELECT CAST(id AS TEXT) FROM {table} WHERE creator_id = ?) AND reason IS NOT NULL"
            ),
            p![id],
        );
    }
    // 解除申請：理由與本人書面要求的紀錄清空；還在等確認的改成不准（人已經刪了）
    ch.side(
        "UPDATE dnc_lift_requests SET reason = '', evidence = '',
           decided_by = CASE WHEN status = 'pending' THEN ? ELSE decided_by END,
           decided_at = CASE WHEN status = 'pending' THEN ? ELSE decided_at END,
           status = CASE WHEN status = 'pending' THEN 'rejected' ELSE status END
         WHERE creator_id = ?",
        p![ctx.uid(), ctx.now, id],
    );
    ch.audit(ctx.audit_sql("creator_erased", Some("creator"), Some(id.to_string()), Value::Null, Some(&note)));
    apply(ctx, id, core.version, ch).await?;
    Ok(json!({ "ok": true }))
}

// ───── 手動新增 ─────

#[derive(Deserialize)]
pub struct NewAccount {
    #[serde(default)]
    pub platform: String,
    pub platform_name: Option<String>,
    pub user_id: Option<String>,
    #[serde(default)]
    pub handle: String,
    pub profile_url: Option<String>,
}

#[derive(Deserialize)]
pub struct NewContact {
    #[serde(rename = "type", default)]
    pub kind: String,
    pub label: Option<String>,
    #[serde(default)]
    pub value: String,
}

#[derive(Deserialize)]
struct NewCreator {
    #[serde(default)]
    source: String,
    source_note: Option<String>,
    display_name: Option<String>,
    language: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    accounts: Vec<NewAccount>,
    #[serde(default)]
    contacts: Vec<NewContact>,
}

pub struct CleanAccount {
    pub platform: String,
    pub platform_name: Option<String>,
    pub platform_key: String,
    pub user_id: Option<String>,
    pub handle: String,
    pub handle_lower: String,
    pub profile_url: Option<String>,
    pub id_hash: Option<String>,
    pub handle_hash: String,
}

pub fn clean_account(a: &NewAccount, field: &str) -> R<CleanAccount> {
    if !codes::is_one_of(codes::PLATFORMS, &a.platform) {
        return Err(ApiError::invalid(&format!("{field}.platform"), "請選平台"));
    }
    let platform_name = web::clean(a.platform_name.as_deref());
    if a.platform == "other" && platform_name.is_none() {
        return Err(ApiError::invalid(&format!("{field}.platform_name"), "平台是「其他」時要填平台名稱"));
    }
    let handle = normalize::clean_handle(&a.handle);
    if handle.is_empty() || !web::text_len_ok(&handle, 100) {
        return Err(ApiError::invalid(&format!("{field}.handle"), "請填帳號名稱"));
    }
    let user_id = web::clean(a.user_id.as_deref());
    if let Some(u) = &user_id {
        if !web::text_len_ok(u, 64) || (a.platform == "x" && !u.bytes().all(|c| c.is_ascii_digit())) {
            return Err(ApiError::invalid(&format!("{field}.user_id"), "帳號編號格式不對"));
        }
    }
    let profile_url = web::clean(a.profile_url.as_deref());
    if let Some(u) = &profile_url {
        if !(u.starts_with("https://") || u.starts_with("http://")) || u.len() > 500 || u.contains(char::is_whitespace) {
            return Err(ApiError::invalid(&format!("{field}.profile_url"), "網址要是 http(s):// 開頭"));
        }
    }
    let key = normalize::platform_key(&a.platform, platform_name.as_deref());
    let handle_lower = handle.to_lowercase();
    Ok(CleanAccount {
        id_hash: user_id.as_ref().map(|u| normalize::account_id_hash(&key, u)),
        handle_hash: normalize::account_handle_hash(&key, &handle_lower),
        platform: a.platform.clone(),
        platform_name,
        platform_key: key,
        user_id,
        handle,
        handle_lower,
        profile_url,
    })
}

pub fn clean_contact(c: &NewContact, field: &str) -> R<normalize::Contact> {
    if !codes::is_one_of(codes::CHANNEL_TYPES, &c.kind) {
        return Err(ApiError::new(422, "invalid_contact", "請選聯絡方式的類型").with("field", format!("{field}.type")));
    }
    let label = web::clean(c.label.as_deref());
    if c.kind == "other" && label.is_none() {
        return Err(ApiError::new(422, "invalid_contact", "類型是「其他」時要填名稱").with("field", format!("{field}.label")));
    }
    if !web::text_len_ok(&c.value, 300) {
        return Err(ApiError::new(422, "invalid_contact", "聯絡方式太長").with("field", format!("{field}.value")));
    }
    normalize::normalize_contact(&c.kind, label.as_deref(), &c.value)
        .ok_or_else(|| ApiError::new(422, "invalid_contact", "這個聯絡方式格式不對").with("field", format!("{field}.value")))
}

/// 這些雜湊有沒有在不再聯絡名單上
pub async fn any_suppressed(ctx: &Ctx, hashes: &[String]) -> R<bool> {
    if hashes.is_empty() {
        return Ok(false);
    }
    let n = db::scalar(&ctx.db, "SELECT COUNT(*) FROM suppressions WHERE identifier_hash IN (SELECT value FROM json_each(?))", vec![db::json_param(&hashes)])
        .await?;
    Ok(n > 0)
}

/// 名單上已經有這個帳號的人（沒刪除的）
pub async fn find_account_owner(ctx: &Ctx, a: &CleanAccount) -> R<Option<i64>> {
    let r = db::first(
        &ctx.db,
        "SELECT a.creator_id FROM creator_accounts a JOIN creators c ON c.id = a.creator_id
         WHERE c.deleted_at IS NULL AND a.platform_key = ?1 AND ((?2 IS NOT NULL AND a.user_id = ?2) OR a.handle_lower = ?3)
         LIMIT 1",
        p![a.platform_key.as_str(), a.user_id.clone(), a.handle_lower.as_str()],
    )
    .await?;
    Ok(r.map(|r| r.i("creator_id")))
}

pub fn insert_account_sql(now: i64, creator_sql: &str, creator_param: P, a: &CleanAccount, primary: bool) -> (String, Vec<P>) {
    (
        format!(
            "INSERT INTO creator_accounts (creator_id, platform, platform_name, platform_key, user_id, handle, handle_lower, profile_url,
               is_primary, id_hash, handle_hash, created_at, updated_at) SELECT {creator_sql}, ?,?,?,?,?,?,?,?,?,?,?,? WHERE 1"
        ),
        vec![
            creator_param,
            P::from(a.platform.as_str()),
            P::from(a.platform_name.clone()),
            P::from(a.platform_key.as_str()),
            P::from(a.user_id.clone()),
            P::from(a.handle.as_str()),
            P::from(a.handle_lower.as_str()),
            P::from(a.profile_url.clone()),
            P::from(primary),
            P::from(a.id_hash.clone()),
            P::from(a.handle_hash.as_str()),
            P::I(now),
            P::I(now),
        ],
    )
}

pub fn insert_channel_sql(
    now: i64,
    creator_sql: &str,
    creator_param: P,
    c: &normalize::Contact,
    raw: &str,
    primary: bool,
    added_by: Option<i64>,
) -> (String, Vec<P>) {
    (
        format!(
            "INSERT OR IGNORE INTO contact_channels (creator_id, type, label, value_raw, value_norm, value_hash, maybe_expired, source,
               is_primary, status, added_by, first_seen_at, last_seen_at, created_at, updated_at)
             SELECT {creator_sql}, ?,?,?,?,?,?, 'manual', ?, 'unverified', ?, ?,?,?,? WHERE 1"
        ),
        vec![
            creator_param,
            P::from(c.kind.as_str()),
            P::from(c.label.clone()),
            P::from(raw.trim()),
            P::from(c.value_norm.as_str()),
            P::from(c.hash()),
            P::from(c.maybe_expired),
            P::from(primary),
            P::from(added_by),
            P::I(now),
            P::I(now),
            P::I(now),
            P::I(now),
        ],
    )
}

pub async fn create(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: NewCreator = web::read_json(req).await?;
    if b.source != "manual" && b.source != "referral" {
        return Err(ApiError::invalid("source", "來源要選手動新增或轉介"));
    }
    if b.accounts.is_empty() || b.accounts.len() > 10 {
        return Err(ApiError::invalid("accounts", "至少要有一個平台帳號（最多 10 個）"));
    }
    if b.contacts.len() > 10 {
        return Err(ApiError::invalid("contacts", "聯絡方式最多 10 個"));
    }
    if let Some(l) = &b.language {
        if !codes::is_one_of(codes::LANGUAGES, l) {
            return Err(ApiError::invalid("language", "語言代碼不對"));
        }
    }
    for (f, v, max) in [("display_name", &b.display_name, 100), ("notes", &b.notes, 5000), ("source_note", &b.source_note, 500)] {
        if let Some(s) = v {
            if !web::text_len_ok(s, max) {
                return Err(ApiError::invalid(f, format!("最多 {max} 字")));
            }
        }
    }
    let accounts: Vec<CleanAccount> = b.accounts.iter().enumerate().map(|(i, a)| clean_account(a, &format!("accounts.{i}"))).collect::<R<_>>()?;
    let contacts: Vec<normalize::Contact> =
        b.contacts.iter().enumerate().map(|(i, c)| clean_contact(c, &format!("contacts.{i}"))).collect::<R<_>>()?;
    let mut hashes: Vec<String> = vec![];
    for a in &accounts {
        hashes.extend(a.id_hash.clone());
        hashes.push(a.handle_hash.clone());
    }
    hashes.extend(contacts.iter().map(|c| c.hash()));
    if any_suppressed(ctx, &hashes).await? {
        return Err(ApiError::new(422, "suppressed", "這個人在不再聯絡名單上，不能新增"));
    }
    for a in &accounts {
        if let Some(cid) = find_account_owner(ctx, a).await? {
            return Err(ApiError::new(409, "duplicate_account", "名單上已經有這個帳號").with("creator_id", cid));
        }
    }
    let tx = ctx.tx_req();
    let mut stmts = vec![db::stmt(
        &ctx.db,
        "INSERT INTO creators (stage, stage_changed_at, source, source_note, display_name, language, notes, touched,
           tx_req, tx_actor_id, tx_reason, created_at, updated_at)
         VALUES ('pending', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)",
        p![
            ctx.now,
            b.source.as_str(),
            web::clean(b.source_note.as_deref()),
            web::clean(b.display_name.as_deref()),
            b.language.clone(),
            web::clean(b.notes.as_deref()),
            tx.as_str(),
            ctx.actor_id(),
            b.source.as_str(),
            ctx.now,
            ctx.now
        ],
    )?];
    let sub = "(SELECT id FROM creators WHERE tx_req = ?)";
    for (i, a) in accounts.iter().enumerate() {
        let (sql, ps) = insert_account_sql(ctx.now, sub, P::from(tx.as_str()), a, i == 0);
        stmts.push(db::stmt(&ctx.db, &sql, ps)?);
    }
    for (i, c) in contacts.iter().enumerate() {
        let (sql, ps) = insert_channel_sql(ctx.now, sub, P::from(tx.as_str()), c, &b.contacts[i].value, i == 0, ctx.actor_id());
        stmts.push(db::stmt(&ctx.db, &sql, ps)?);
    }
    stmts.push(ctx.audit_stmt("creator_created", Some("creator"), None, json!({ "source": b.source, "tx": tx }), None)?);
    db::batch(&ctx.db, stmts).await?;
    let id = db::scalar(&ctx.db, "SELECT id FROM creators WHERE tx_req = ?", p![tx.as_str()]).await?;
    // 聯絡方式已經屬於名單上別人：兩邊都標疑似重複
    mark_contact_dups(ctx, id).await?;
    Ok(json!({ "creator": detail(ctx, id).await? }))
}

/// 這個人的聯絡方式也在別人身上：兩邊都標疑似重複
pub async fn mark_contact_dups(ctx: &Ctx, id: i64) -> R<()> {
    db::run(
        &ctx.db,
        "UPDATE creators SET possible_duplicate = 1, updated_at = ?1 WHERE deleted_at IS NULL AND possible_duplicate = 0 AND id IN (
           SELECT o.creator_id FROM contact_channels mine JOIN contact_channels o ON o.value_hash = mine.value_hash AND o.creator_id <> mine.creator_id
           WHERE mine.creator_id = ?2 AND mine.value_norm <> ''
           UNION SELECT ?2 WHERE EXISTS (SELECT 1 FROM contact_channels mine JOIN contact_channels o
             ON o.value_hash = mine.value_hash AND o.creator_id <> mine.creator_id WHERE mine.creator_id = ?2 AND mine.value_norm <> ''))",
        p![ctx.now, id],
    )
    .await?;
    Ok(())
}

// ───── 修改 ─────

#[derive(Deserialize)]
struct CreatorPatch {
    expected_version: Option<i64>,
    #[serde(default, deserialize_with = "double")]
    owner_id: Option<Option<i64>>,
    #[serde(default, deserialize_with = "double")]
    notes: Option<Option<String>>,
    #[serde(default, deserialize_with = "double")]
    next_follow_up_at: Option<Option<i64>>,
    review_status: Option<String>,
    #[serde(default, deserialize_with = "double")]
    display_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "double")]
    tier: Option<Option<String>>,
    #[serde(default, deserialize_with = "double")]
    language: Option<Option<String>>,
    needs_review_match: Option<bool>,
    possible_duplicate: Option<bool>,
}

pub async fn patch(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: CreatorPatch = web::read_json(req).await?;
    let v = b.expected_version.ok_or_else(|| ApiError::invalid("expected_version", "缺少 expected_version"))?;
    let (core, _) = load(ctx, id).await?;
    if core.suspected_minor {
        return Err(ApiError::new(422, "minor_locked", "疑似未成年的人不能修改"));
    }
    let mut ch = Change::new();
    let mut changed: Vec<&str> = vec![];
    if let Some(o) = b.owner_id {
        if let Some(uid) = o {
            ensure_user(ctx, uid).await?;
        } else if core.stage == Stage::Qualified {
            return Err(ApiError::invalid("owner_id", "合格的人一定要有負責人"));
        }
        ch.sets.push(("owner_id", P::from(o)));
        changed.push("owner_id");
    }
    if let Some(n) = b.notes {
        if n.as_deref().map(|x| !web::text_len_ok(x, 5000)).unwrap_or(false) {
            return Err(ApiError::invalid("notes", "備註最多 5000 字"));
        }
        ch.sets.push(("notes", P::from(n.and_then(|x| web::clean(Some(&x))))));
        changed.push("notes");
    }
    if let Some(n) = b.next_follow_up_at {
        ch.sets.push(("next_follow_up_at", P::from(n)));
        changed.push("next_follow_up_at");
    }
    if let Some(rs) = &b.review_status {
        if !["pending", "approved", "rejected"].contains(&rs.as_str()) {
            return Err(ApiError::invalid("review_status", "初審狀態不對"));
        }
        if core.stage != Stage::Pending {
            return Err(ApiError::invalid("review_status", "只有待審的人能改初審"));
        }
        ch.sets.push(("review_status", P::from(rs.as_str())));
        ch.sets.push(("reviewed_by", P::from(ctx.actor_id())));
        ch.sets.push(("reviewed_at", P::I(ctx.now)));
        changed.push("review_status");
    }
    if let Some(n) = b.display_name {
        if n.as_deref().map(|x| !web::text_len_ok(x, 100)).unwrap_or(false) {
            return Err(ApiError::invalid("display_name", "名稱最多 100 字"));
        }
        ch.sets.push(("display_name", P::from(n.and_then(|x| web::clean(Some(&x))))));
        changed.push("display_name");
    }
    if let Some(t) = b.tier {
        if t.as_deref().map(|x| !codes::is_one_of(codes::TIERS, x)).unwrap_or(false) {
            return Err(ApiError::invalid("tier", "分級只能是 A、B、C"));
        }
        ch.sets.push(("tier", P::from(t)));
        changed.push("tier");
    }
    if let Some(l) = b.language {
        if l.as_deref().map(|x| !codes::is_one_of(codes::LANGUAGES, x)).unwrap_or(false) {
            return Err(ApiError::invalid("language", "語言代碼不對"));
        }
        ch.sets.push(("language", P::from(l)));
        changed.push("language");
    }
    if let Some(x) = b.needs_review_match {
        ch.sets.push(("needs_review_match", P::from(x)));
        changed.push("needs_review_match");
    }
    if let Some(x) = b.possible_duplicate {
        ch.sets.push(("possible_duplicate", P::from(x)));
        changed.push("possible_duplicate");
    }
    ch.audit(ctx.audit_sql("creator_updated", Some("creator"), Some(id.to_string()), json!({ "fields": changed }), None));
    if v != core.version {
        return Err(ApiError::conflict());
    }
    apply(ctx, id, v, ch).await?;
    detail(ctx, id).await
}

// ───── 批次 ─────

#[derive(Deserialize)]
struct BulkIn {
    #[serde(default)]
    ids: Vec<i64>,
    #[serde(default)]
    action: String,
    owner_id: Option<i64>,
    tag_id: Option<i64>,
    reason: Option<String>,
    note: Option<String>,
    #[serde(default)]
    dry_run: bool,
}

pub async fn bulk(ctx: &mut Ctx, req: &mut Request) -> R<Value> {
    let b: BulkIn = web::read_json(req).await?;
    if b.ids.is_empty() || b.ids.len() > 100 {
        return Err(ApiError::invalid("ids", "一次 1～100 位"));
    }
    match b.action.as_str() {
        "assign_owner" => ensure_user(ctx, b.owner_id.ok_or_else(|| ApiError::invalid("owner_id", "請選負責人"))?).await?,
        "add_tag" | "remove_tag" => {
            let t = b.tag_id.ok_or_else(|| ApiError::invalid("tag_id", "請選標籤"))?;
            if db::first(&ctx.db, "SELECT id FROM tags WHERE id = ?", p![t]).await?.is_none() {
                return Err(ApiError::invalid("tag_id", "找不到這個標籤"));
            }
        }
        "dnc" => {
            if !b.reason.as_deref().map(|r| codes::is_one_of(codes::DNC_USER_REASONS, r)).unwrap_or(false) {
                return Err(ApiError::invalid("reason", "請選不再聯絡的原因"));
            }
        }
        _ => return Err(ApiError::invalid("action", "沒有這個動作")),
    }
    let mut affected = 0;
    let mut blocked: Vec<Value> = vec![];
    for id in b.ids.iter().copied() {
        let (core, _) = match load(ctx, id).await {
            Ok(x) => x,
            Err(_) => {
                blocked.push(json!({ "id": id, "code": "not_found" }));
                continue;
            }
        };
        let r: R<()> = match b.action.as_str() {
            "assign_owner" => {
                if core.suspected_minor || core.stage.is_terminal() {
                    Err(ApiError::new(422, "terminal", "已結束的人不改負責人"))
                } else if b.dry_run {
                    Ok(())
                } else {
                    apply(ctx, id, core.version, Change::new().set("owner_id", b.owner_id)).await
                }
            }
            "add_tag" | "remove_tag" if b.dry_run => Ok(()),
            "add_tag" => db::run(
                &ctx.db,
                "INSERT OR IGNORE INTO creator_tags (creator_id, tag_id, added_by, added_at) VALUES (?,?,?,?)",
                p![id, b.tag_id, ctx.actor_id(), ctx.now],
            )
            .await
            .map(|_| ())
            .map_err(ApiError::from),
            "remove_tag" => db::run(&ctx.db, "DELETE FROM creator_tags WHERE creator_id = ? AND tag_id = ?", p![id, b.tag_id])
                .await
                .map(|_| ())
                .map_err(ApiError::from),
            "dnc" => {
                if b.dry_run {
                    if core.stage == Stage::DoNotContact {
                        Ok(())
                    } else {
                        let (_, facts) = load(ctx, id).await?;
                        let ev = rules::evaluate(
                            core.stage,
                            Stage::DoNotContact,
                            ctx.actor(),
                            Via::Normal,
                            &facts,
                            &Input { reason: b.reason.as_deref(), ..Input::EMPTY },
                            Mode::Execute,
                        );
                        if ev.allowed || core.stage == Stage::Excluded {
                            Ok(())
                        } else {
                            Err(guard_failed(&ev))
                        }
                    }
                } else {
                    make_dnc(ctx, id, b.reason.as_deref().unwrap_or("manual"), b.note.as_deref(), false).await
                }
            }
            _ => Ok(()),
        };
        match r {
            Ok(()) => affected += 1,
            Err(e) => blocked.push(json!({ "id": id, "code": e.extra.get("blocked_code").and_then(Value::as_str).unwrap_or(&e.code) })),
        }
    }
    if !b.dry_run {
        ctx.audit("creators_bulk", Some("creator"), None, json!({ "action": b.action, "count": affected, "ids": b.ids }), b.note.as_deref())
            .await?;
    }
    Ok(json!({ "affected": affected, "blocked": blocked }))
}

// ───── 聯絡管道 ─────

#[derive(Deserialize)]
struct ChannelIn {
    #[serde(rename = "type", default)]
    kind: String,
    label: Option<String>,
    #[serde(default)]
    value: String,
    #[serde(default)]
    is_primary: bool,
}

pub async fn add_channel(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: ChannelIn = web::read_json(req).await?;
    let (core, _) = load(ctx, id).await?;
    if core.suspected_minor {
        return Err(ApiError::new(422, "minor_locked", "疑似未成年的人不能加聯絡方式"));
    }
    let c = clean_contact(&NewContact { kind: b.kind.clone(), label: b.label.clone(), value: b.value.clone() }, "contact")?;
    if any_suppressed(ctx, &[c.hash()]).await? {
        return Err(ApiError::new(422, "suppressed", "這個聯絡方式在不再聯絡名單上"));
    }
    let has_any = db::scalar(&ctx.db, "SELECT COUNT(*) FROM contact_channels WHERE creator_id = ?", p![id]).await? > 0;
    let primary = b.is_primary || !has_any;
    let mut ch = Change::new();
    if primary {
        ch.side("UPDATE contact_channels SET is_primary = 0 WHERE creator_id = ?", p![id]);
    }
    let (sql, ps) = insert_channel_sql(ctx.now, "?", P::I(id), &c, &b.value, primary, ctx.actor_id());
    ch.side(sql, ps);
    ch.audit(ctx.audit_sql("channel_added", Some("creator"), Some(id.to_string()), json!({ "type": c.kind }), None));
    apply(ctx, id, core.version, ch).await?;
    mark_contact_dups(ctx, id).await?;
    detail(ctx, id).await
}

#[derive(Deserialize)]
struct ChannelPatch {
    status: Option<String>,
    is_primary: Option<bool>,
}

async fn channel_owner(ctx: &Ctx, cid: i64) -> R<(i64, String)> {
    let r = db::first(
        &ctx.db,
        "SELECT ch.creator_id, ch.status FROM contact_channels ch JOIN creators c ON c.id = ch.creator_id WHERE ch.id = ? AND c.deleted_at IS NULL",
        p![cid],
    )
    .await?
    .ok_or_else(ApiError::not_found)?;
    Ok((r.i("creator_id"), r.s("status")))
}

pub async fn patch_channel(ctx: &mut Ctx, req: &mut Request, cid: &str) -> R<Value> {
    let cid = web::parse_id(cid)?;
    let b: ChannelPatch = web::read_json(req).await?;
    let (id, status) = channel_owner(ctx, cid).await?;
    let (core, _) = load(ctx, id).await?;
    let mut ch = Change::new();
    if let Some(s) = &b.status {
        if s != "active" && s != "invalid" {
            return Err(ApiError::invalid("status", "只能改成可用或無效"));
        }
        if status == "opted_out" || status == "suppressed" {
            return Err(ApiError::new(422, "suppressed", "已退訂或不再聯絡的管道不能改"));
        }
        ch.side("UPDATE contact_channels SET status = ?, updated_at = ? WHERE id = ?", p![s.as_str(), ctx.now, cid]);
    }
    if b.is_primary == Some(true) {
        ch.side("UPDATE contact_channels SET is_primary = 0 WHERE creator_id = ? AND id <> ?", p![id, cid]);
        ch.side("UPDATE contact_channels SET is_primary = 1, updated_at = ? WHERE id = ?", p![ctx.now, cid]);
    }
    ch.audit(ctx.audit_sql("channel_updated", Some("channel"), Some(cid.to_string()), json!({ "status": b.status }), None));
    apply(ctx, id, core.version, ch).await?;
    detail(ctx, id).await
}

pub async fn delete_channel(ctx: &mut Ctx, cid: &str) -> R<Value> {
    let cid = web::parse_id(cid)?;
    let (id, _) = channel_owner(ctx, cid).await?;
    let (core, _) = load(ctx, id).await?;
    let mut ch = Change::new();
    ch.side("UPDATE outreach_messages SET channel_id = NULL WHERE channel_id = ?", p![cid]);
    ch.side("UPDATE replies SET channel_id = NULL WHERE channel_id = ?", p![cid]);
    ch.side("DELETE FROM contact_channels WHERE id = ?", p![cid]);
    ch.audit(ctx.audit_sql("channel_deleted", Some("channel"), Some(cid.to_string()), json!({ "creator_id": id }), None));
    apply(ctx, id, core.version, ch).await?;
    detail(ctx, id).await
}

// ───── 標籤（貼在人身上）─────

#[derive(Deserialize)]
struct TagRef {
    tag_id: Option<i64>,
}

pub async fn add_tag(ctx: &mut Ctx, req: &mut Request, id: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let b: TagRef = web::read_json(req).await?;
    let t = b.tag_id.ok_or_else(|| ApiError::invalid("tag_id", "請選標籤"))?;
    if db::first(&ctx.db, "SELECT id FROM tags WHERE id = ?", p![t]).await?.is_none() {
        return Err(ApiError::invalid("tag_id", "找不到這個標籤"));
    }
    let (core, _) = load(ctx, id).await?;
    let mut ch = Change::new();
    ch.side("INSERT OR IGNORE INTO creator_tags (creator_id, tag_id, added_by, added_at) SELECT ?,?,?,? WHERE 1", p![id, t, ctx.actor_id(), ctx.now]);
    apply(ctx, id, core.version, ch).await?;
    detail(ctx, id).await
}

pub async fn remove_tag(ctx: &mut Ctx, id: &str, tag: &str) -> R<Value> {
    let id = web::parse_id(id)?;
    let t = web::parse_id(tag)?;
    let (core, _) = load(ctx, id).await?;
    let mut ch = Change::new();
    ch.side("DELETE FROM creator_tags WHERE creator_id = ? AND tag_id = ?", p![id, t]);
    apply(ctx, id, core.version, ch).await?;
    detail(ctx, id).await
}

pub async fn team(ctx: &mut Ctx) -> R<Value> {
    let rows = db::all(&ctx.db, "SELECT id, display_name, role FROM users WHERE is_active = 1 ORDER BY display_name", p![]).await?;
    let items: Vec<Value> = rows.iter().map(|r| json!({ "id": r.i("id"), "display_name": r.s("display_name"), "role": r.s("role") })).collect();
    Ok(json!({ "items": items }))
}

// ───── 看板 ─────

fn board_where(ctx: &Ctx, q: &std::collections::HashMap<String, String>, stage: Stage) -> Where {
    let mut w = Where::default();
    w.add("c.deleted_at IS NULL", p![]);
    w.add("c.stage = ?", p![stage.as_str()]);
    common_filters(ctx, q, &mut w);
    w
}

const BOARD_ORDER: &str = "c.updated_at DESC, c.id DESC";

pub async fn board(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let mut stmts = vec![];
    for st in Stage::ALL {
        let w = board_where(ctx, &q, st);
        let mut ps = w.params.clone();
        ps.push(P::I(51));
        stmts.push(db::stmt(&ctx.db, &format!("{SUMMARY_SELECT}{} ORDER BY {BOARD_ORDER} LIMIT ?", w.sql()), ps)?);
        stmts.push(db::stmt(&ctx.db, &format!("SELECT COUNT(*) AS n FROM creators c{}", w.sql()), w.params.clone())?);
    }
    let res = db::batch(&ctx.db, stmts).await?;
    let mut cols = vec![];
    for (i, st) in Stage::ALL.iter().enumerate() {
        let mut items: Vec<Value> = db::rows(&res[i * 2])?.iter().map(summary_json).collect();
        let n = db::rows(&res[i * 2 + 1])?.first().map(|r| r.i("n")).unwrap_or(0);
        let more = items.len() > 50;
        items.truncate(50);
        cols.push(json!({ "stage": st.as_str(), "count": n, "items": items, "next_cursor": if more { Some("50") } else { None } }));
    }
    Ok(json!({ "columns": cols }))
}

pub async fn board_stage(ctx: &mut Ctx, req: &Request, stage: &str) -> R<Value> {
    let st = Stage::parse(stage).ok_or_else(ApiError::not_found)?;
    let q = web::query_map(req);
    let w = board_where(ctx, &q, st);
    let limit = page_limit(&q, 50);
    let offset = cursor_offset(&q);
    let mut items = summaries(ctx, &w, BOARD_ORDER, limit + 1, offset).await?;
    let more = items.len() as i64 > limit;
    items.truncate(limit as usize);
    Ok(json!({ "items": items, "next_cursor": if more { Some((offset + limit).to_string()) } else { None } }))
}

// ───── 手機外聯工作台 ─────

pub async fn workbench(ctx: &mut Ctx, req: &Request) -> R<Value> {
    let q = web::query_map(req);
    let mut w = Where::default();
    w.add("c.deleted_at IS NULL AND c.is_dnc = 0 AND c.suspected_minor = 0", p![]);
    if q.get("owner").map(String::as_str) != Some("all") {
        w.add("c.owner_id = ?", p![ctx.uid()]);
    }
    let order = if q.get("mode").map(String::as_str) == Some("follow_up") {
        w.add("c.stage = 'contacted' AND c.next_follow_up_at IS NOT NULL AND c.next_follow_up_at <= ?", p![ctx.now]);
        "c.next_follow_up_at ASC, c.id ASC"
    } else {
        w.add("c.stage = 'qualified' AND (c.cooldown_until IS NULL OR c.cooldown_until <= ?)", p![ctx.now]);
        "c.score IS NULL, c.score DESC, c.id ASC"
    };
    let items = summaries(ctx, &w, order, 50, 0).await?;
    let ids: Vec<i64> = items.iter().filter_map(|v| v.get("id").and_then(Value::as_i64)).collect();
    let chans = db::all(
        &ctx.db,
        "SELECT id, creator_id, type, label, value_norm, status, is_primary, maybe_expired FROM contact_channels
         WHERE creator_id IN (SELECT value FROM json_each(?)) AND value_norm <> '' ORDER BY is_primary DESC, id",
        vec![db::json_param(&ids)],
    )
    .await?;
    let out: Vec<Value> = items
        .into_iter()
        .map(|mut v| {
            let id = v.get("id").and_then(Value::as_i64).unwrap_or(0);
            let cs: Vec<Value> = chans
                .iter()
                .filter(|c| c.i("creator_id") == id)
                .map(|c| {
                    json!({ "id": c.i("id"), "type": c.s("type"), "label": c.os("label"), "value": c.s("value_norm"),
                            "status": c.s("status"), "is_primary": c.b("is_primary"), "maybe_expired": c.b("maybe_expired") })
                })
                .collect();
            if let Value::Object(m) = &mut v {
                m.insert("channels".into(), Value::Array(cs));
            }
            v
        })
        .collect();
    Ok(json!({ "items": out }))
}
