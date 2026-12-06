//! 狀態機、守衛、權限（規劃書第 9 節）。
//! 純函式，不碰資料庫：後端的唯一入口和 `cargo test` 共用同一份規則。
//! 資料庫那一層另有 `stage_edges` 表與觸發器擋非法轉換（migrations/0001_init.sql），
//! 兩邊的邊必須一致（meta-tests/risk/crm-rules.mjs 會比對）。

use serde::{Deserialize, Serialize};

use crate::codes;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Pending,
    Qualified,
    Contacted,
    Replied,
    Negotiating,
    Agreed,
    Declined,
    DoNotContact,
    Excluded,
}

use Stage::*;

impl Stage {
    /// 看板順序：進行中六欄，再來是三個終態
    pub const ALL: [Stage; 9] =
        [Pending, Qualified, Contacted, Replied, Negotiating, Agreed, Declined, DoNotContact, Excluded];

    pub const fn as_str(self) -> &'static str {
        match self {
            Pending => "pending",
            Qualified => "qualified",
            Contacted => "contacted",
            Replied => "replied",
            Negotiating => "negotiating",
            Agreed => "agreed",
            Declined => "declined",
            DoNotContact => "do_not_contact",
            Excluded => "excluded",
        }
    }

    pub fn parse(s: &str) -> Option<Stage> {
        Stage::ALL.into_iter().find(|x| x.as_str() == s)
    }

    pub const fn label(self) -> &'static str {
        match self {
            Pending => "待審",
            Qualified => "合格",
            Contacted => "已聯絡",
            Replied => "已回覆",
            Negotiating => "洽談中",
            Agreed => "同意加入",
            Declined => "婉拒",
            DoNotContact => "不再聯絡",
            Excluded => "已排除",
        }
    }

    /// 三個終態：婉拒、不再聯絡、已排除（「同意加入」不是終態）
    pub const fn is_terminal(self) -> bool {
        matches!(self, Declined | DoNotContact | Excluded)
    }

    /// 這個狀態能不能排外聯（寄前檢查 `stage_ok`）
    pub const fn can_outreach(self) -> bool {
        matches!(self, Qualified | Contacted | Replied | Negotiating | Agreed)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Admin,
    Recruiter,
}

impl Role {
    pub const fn as_str(self) -> &'static str {
        match self {
            Role::Admin => "admin",
            Role::Recruiter => "recruiter",
        }
    }
    pub fn parse(s: &str) -> Option<Role> {
        match s {
            "admin" => Some(Role::Admin),
            "recruiter" => Some(Role::Recruiter),
            _ => None,
        }
    }
}

/// 誰在做這個轉換
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    User(Role),
    /// 系統自己做的：CRM 寄出成功、自動收到回信、對方點退訂、匯入
    System,
}

/// 這條路要從哪個入口走
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Via {
    /// 一般轉換（看板拖曳、詳情頁按鈕）
    Normal,
    /// 只能用「標疑似未成年」
    MinorFlow,
    /// 只能用「不再聯絡名單」的解除申請
    DncLift,
}

/// 送出前畫面要先問的欄位
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Need {
    Owner,
    DeclineReason,
    ExcludeReason,
    DncReason,
    Note,
    MinorMislabel,
}

/// 守衛：都是「要成立的事」
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Guard {
    ReviewOk,
    HasOwner,
    HasSentOutreach,
    UsableChannel,
    NotDnc,
    NotCooldown,
    HasReply,
    InterestConfirmed,
    NewReply,
    HasReason,
    HasNote,
    MinorMislabelConfirmed,
}

impl Guard {
    pub const ALL: [Guard; 12] = [
        Guard::ReviewOk,
        Guard::HasOwner,
        Guard::HasSentOutreach,
        Guard::UsableChannel,
        Guard::NotDnc,
        Guard::NotCooldown,
        Guard::HasReply,
        Guard::InterestConfirmed,
        Guard::NewReply,
        Guard::HasReason,
        Guard::HasNote,
        Guard::MinorMislabelConfirmed,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Guard::ReviewOk => "review_ok",
            Guard::HasOwner => "has_owner",
            Guard::HasSentOutreach => "has_sent_outreach",
            Guard::UsableChannel => "usable_channel",
            Guard::NotDnc => "not_dnc",
            Guard::NotCooldown => "not_cooldown",
            Guard::HasReply => "has_reply",
            Guard::InterestConfirmed => "interest_confirmed",
            Guard::NewReply => "new_reply",
            Guard::HasReason => "has_reason",
            Guard::HasNote => "has_note",
            Guard::MinorMislabelConfirmed => "minor_mislabel_confirmed",
        }
    }

    /// 由這次送出的表單滿足的守衛（列出可走的路時不擋，真的送出時才擋）
    pub const fn is_input(self) -> bool {
        matches!(self, Guard::HasReason | Guard::HasNote | Guard::MinorMislabelConfirmed | Guard::HasOwner)
    }
}

/// 一條合法的路
#[derive(Debug, Clone, Copy)]
pub struct Edge {
    pub from: Stage,
    pub to: Stage,
    pub via: Via,
    /// 招募員能不能做（管理員一律能做）
    pub recruiter: bool,
    /// 系統能不能自己做
    pub system: bool,
    pub guards: &'static [Guard],
    pub needs: &'static [Need],
}

const fn e(
    from: Stage,
    to: Stage,
    via: Via,
    recruiter: bool,
    system: bool,
    guards: &'static [Guard],
    needs: &'static [Need],
) -> Edge {
    Edge { from, to, via, recruiter, system, guards, needs }
}

use Guard as G;
use Need as N;

const DECLINE: (&[Guard], &[Need]) = (&[G::HasReason], &[N::DeclineReason]);
const EXCLUDE: (&[Guard], &[Need]) = (&[G::HasReason], &[N::ExcludeReason]);
const DNC: (&[Guard], &[Need]) = (&[G::HasReason], &[N::DncReason]);
const MINOR: (&[Guard], &[Need]) = (&[G::HasReason], &[]);

/// 全部 27 條路（規劃書第 9 節的表）。資料庫的 `stage_edges` 要和這裡一樣
pub const EDGES: &[Edge] = &[
    // 初審
    e(Pending, Qualified, Via::Normal, true, false, &[G::ReviewOk, G::HasOwner], &[]),
    e(Pending, Excluded, Via::Normal, true, false, EXCLUDE.0, EXCLUDE.1),
    e(Qualified, Excluded, Via::Normal, true, false, EXCLUDE.0, EXCLUDE.1),
    // 外聯與回覆
    e(Qualified, Contacted, Via::Normal, true, true, &[G::HasSentOutreach, G::UsableChannel, G::NotDnc, G::NotCooldown], &[]),
    e(Contacted, Replied, Via::Normal, true, true, &[G::HasReply], &[]),
    e(Replied, Negotiating, Via::Normal, true, false, &[G::InterestConfirmed], &[]),
    e(Negotiating, Agreed, Via::Normal, true, false, &[G::HasNote], &[N::Note]),
    // 婉拒（含無回應）
    e(Contacted, Declined, Via::Normal, true, false, DECLINE.0, DECLINE.1),
    e(Replied, Declined, Via::Normal, true, false, DECLINE.0, DECLINE.1),
    e(Negotiating, Declined, Via::Normal, true, false, DECLINE.0, DECLINE.1),
    e(Agreed, Declined, Via::Normal, true, false, DECLINE.0, DECLINE.1),
    e(Declined, Negotiating, Via::Normal, true, false, &[G::NewReply, G::NotDnc], &[]),
    // 不再聯絡：任何非終態、婉拒
    e(Pending, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Qualified, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Contacted, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Replied, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Negotiating, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Agreed, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    e(Declined, DoNotContact, Via::Normal, true, true, DNC.0, DNC.1),
    // 疑似未成年：任何狀態 → 已排除（待審、合格用上面的一般路）
    e(Contacted, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    e(Replied, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    e(Negotiating, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    e(Agreed, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    e(Declined, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    e(DoNotContact, Excluded, Via::MinorFlow, true, true, MINOR.0, MINOR.1),
    // 解除
    e(DoNotContact, Pending, Via::DncLift, false, false, &[G::HasNote], &[N::Note]),
    e(Excluded, Pending, Via::Normal, false, false, &[G::HasNote, G::MinorMislabelConfirmed], &[N::Note]),
];

pub fn find_edge(from: Stage, to: Stage) -> Option<&'static Edge> {
    EDGES.iter().find(|x| x.from == from && x.to == to)
}

/// 判斷守衛需要的事實（從資料庫讀出來的）
#[derive(Debug, Clone, Copy, Default)]
pub struct Facts {
    pub review_rejected: bool,
    pub has_owner: bool,
    pub sent_outreach: u32,
    pub usable_channel: bool,
    pub is_dnc: bool,
    pub in_cooldown: bool,
    pub reply_count: u32,
    /// 最新回覆是「有興趣」或「有疑問」，而且已由人確認分類
    pub interest_confirmed: bool,
    /// 進入目前這個狀態之後有新回覆（婉拒 → 洽談中用）
    pub reply_after_stage_change: bool,
    pub suspected_minor: bool,
}

/// 這次送出的內容
#[derive(Debug, Clone, Copy)]
pub struct Input<'a> {
    pub reason: Option<&'a str>,
    pub note: Option<&'a str>,
    pub owner_given: bool,
    pub mislabel_confirmed: bool,
}

impl Input<'_> {
    pub const EMPTY: Input<'static> = Input { reason: None, note: None, owner_given: false, mislabel_confirmed: false };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// 列出可走的路：表單欄位（原因、說明）還沒填不算擋
    List,
    /// 真的要轉：全部守衛都要成立
    Execute,
}

#[derive(Debug, Clone, Serialize)]
pub struct GuardResult {
    pub name: &'static str,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Evaluation {
    pub to: Stage,
    pub allowed: bool,
    pub needs: Vec<Need>,
    pub reason_codes: &'static [&'static str],
    pub guards: Vec<GuardResult>,
    pub blocked_code: Option<&'static str>,
}

/// 這個轉換要的原因要從哪張代碼表選
pub fn reason_codes_for(edge: &Edge, actor: Actor) -> &'static [&'static str] {
    if edge.via == Via::MinorFlow || (edge.to == Excluded && edge.needs.is_empty() && edge.guards == MINOR.0) {
        return codes::MINOR_REASONS;
    }
    if edge.needs.contains(&Need::DeclineReason) {
        codes::DECLINE_REASONS
    } else if edge.needs.contains(&Need::ExcludeReason) {
        codes::EXCLUDE_REASONS
    } else if edge.needs.contains(&Need::DncReason) {
        match actor {
            Actor::System => codes::DNC_SYSTEM_REASONS,
            Actor::User(_) => codes::DNC_USER_REASONS,
        }
    } else {
        &[]
    }
}

fn role_ok(edge: &Edge, actor: Actor, via: Via) -> bool {
    match actor {
        Actor::User(Role::Admin) => true,
        Actor::User(Role::Recruiter) => edge.recruiter || via == Via::MinorFlow,
        Actor::System => edge.system,
    }
}

fn nonempty(s: Option<&str>) -> bool {
    s.map(|x| !x.trim().is_empty()).unwrap_or(false)
}

/// 判斷一條路能不能走。`via` 是呼叫的入口。
pub fn evaluate(from: Stage, to: Stage, actor: Actor, via: Via, facts: &Facts, input: &Input, mode: Mode) -> Evaluation {
    let mut ev = Evaluation { to, allowed: false, needs: vec![], reason_codes: &[], guards: vec![], blocked_code: None };
    if from == to {
        ev.blocked_code = Some("edge_not_allowed");
        return ev;
    }
    // 標疑似未成年：任何狀態都可以走到「已排除」（待審、合格走一般那條）
    let edge = match find_edge(from, to) {
        Some(x) => x,
        None => {
            ev.blocked_code = Some("edge_not_allowed");
            return ev;
        }
    };
    let via_ok = edge.via == via || (via == Via::MinorFlow && to == Excluded);
    if !via_ok {
        ev.blocked_code = Some(match edge.via {
            Via::MinorFlow => "use_minor_flow",
            Via::DncLift => "use_dnc_lift",
            Via::Normal => "edge_not_allowed",
        });
        return ev;
    }
    ev.reason_codes = if via == Via::MinorFlow { codes::MINOR_REASONS } else { reason_codes_for(edge, actor) };
    // 要問的欄位
    let mut needs: Vec<Need> = edge.needs.to_vec();
    if via == Via::MinorFlow {
        needs.retain(|n| *n != Need::ExcludeReason);
    }
    if edge.guards.contains(&Guard::HasOwner) && !facts.has_owner {
        needs.insert(0, Need::Owner);
    }
    if edge.guards.contains(&Guard::MinorMislabelConfirmed) && facts.suspected_minor {
        needs.push(Need::MinorMislabel);
    }
    ev.needs = needs;

    if !role_ok(edge, actor, via) {
        ev.blocked_code = Some("role_not_allowed");
        return ev;
    }

    let is_admin = actor == Actor::User(Role::Admin);
    let reason_valid = |r: Option<&str>| match r {
        Some(code) => ev.reason_codes.contains(&code),
        None => false,
    };
    let mut first_fail: Option<&'static str> = None;
    let mut ok_all = true;
    for g in edge.guards.iter().copied() {
        let ok = match g {
            Guard::ReviewOk => !facts.review_rejected,
            Guard::HasOwner => facts.has_owner || input.owner_given,
            Guard::HasSentOutreach => facts.sent_outreach > 0,
            Guard::UsableChannel => facts.usable_channel,
            Guard::NotDnc => !facts.is_dnc,
            Guard::NotCooldown => !facts.in_cooldown,
            Guard::HasReply => facts.reply_count > 0,
            Guard::InterestConfirmed => facts.interest_confirmed,
            Guard::NewReply => facts.reply_after_stage_change,
            Guard::HasReason => reason_valid(input.reason),
            Guard::HasNote => nonempty(input.note),
            Guard::MinorMislabelConfirmed => !facts.suspected_minor || (is_admin && input.mislabel_confirmed),
        };
        ev.guards.push(GuardResult { name: g.as_str(), ok });
        let counts = mode == Mode::Execute || !g.is_input();
        if !ok && counts {
            ok_all = false;
            if first_fail.is_none() {
                first_fail = Some(g.as_str());
            }
        }
    }
    // 疑似未成年離不開「已排除」：只有管理員確認誤標才能回「待審」
    if facts.suspected_minor && to != Excluded && !(from == Excluded && to == Pending) {
        ok_all = false;
        first_fail = first_fail.or(Some("minor_mislabel_confirmed"));
    }
    ev.allowed = ok_all;
    ev.blocked_code = if ok_all { None } else { first_fail };
    ev
}

/// 列出從 `from` 出發的八個目標（給看板與詳情頁）
pub fn list_transitions(from: Stage, actor: Actor, facts: &Facts) -> Vec<Evaluation> {
    Stage::ALL
        .into_iter()
        .filter(|s| *s != from)
        .map(|to| evaluate(from, to, actor, Via::Normal, facts, &Input::EMPTY, Mode::List))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// 規劃書第 9 節的表，手寫一份（和 EDGES 分開寫，才抓得到打錯）
    fn expected() -> HashSet<(Stage, Stage)> {
        let rows: &[(Stage, &[Stage])] = &[
            (Pending, &[Qualified, Excluded, DoNotContact]),
            (Qualified, &[Contacted, Excluded, DoNotContact]),
            (Contacted, &[Replied, Declined, DoNotContact, Excluded]),
            (Replied, &[Negotiating, Declined, DoNotContact, Excluded]),
            (Negotiating, &[Agreed, Declined, DoNotContact, Excluded]),
            (Agreed, &[Declined, DoNotContact, Excluded]),
            (Declined, &[Negotiating, DoNotContact, Excluded]),
            (DoNotContact, &[Pending, Excluded]),
            (Excluded, &[Pending]),
        ];
        rows.iter().flat_map(|(f, ts)| ts.iter().map(move |t| (*f, *t))).collect()
    }

    fn all_true() -> Facts {
        Facts {
            review_rejected: false,
            has_owner: true,
            sent_outreach: 1,
            usable_channel: true,
            is_dnc: false,
            in_cooldown: false,
            reply_count: 1,
            interest_confirmed: true,
            reply_after_stage_change: true,
            suspected_minor: false,
        }
    }

    /// 給一條路填好它要的原因
    fn input_for(from: Stage, to: Stage, actor: Actor, via: Via) -> Input<'static> {
        let reason = match find_edge(from, to) {
            Some(edge) => {
                let list = if via == Via::MinorFlow { codes::MINOR_REASONS } else { reason_codes_for(edge, actor) };
                list.first().copied()
            }
            None => None,
        }
        .or(Some("manual"));
        Input { reason, note: Some("說明"), owner_given: true, mislabel_confirmed: true }
    }

    fn via_of(from: Stage, to: Stage) -> Via {
        find_edge(from, to).map(|x| x.via).unwrap_or(Via::Normal)
    }

    #[test]
    fn edges_match_the_plan_table() {
        let got: HashSet<(Stage, Stage)> = EDGES.iter().map(|x| (x.from, x.to)).collect();
        assert_eq!(got.len(), EDGES.len(), "EDGES 有重複的路");
        assert_eq!(got, expected());
        assert_eq!(EDGES.len(), 27);
    }

    #[test]
    fn all_81_pairs() {
        let exp = expected();
        let admin = Actor::User(Role::Admin);
        for from in Stage::ALL {
            for to in Stage::ALL {
                let via = via_of(from, to);
                let ev = evaluate(from, to, admin, via, &all_true(), &input_for(from, to, admin, via), Mode::Execute);
                let should = from != to && exp.contains(&(from, to));
                assert_eq!(ev.allowed, should, "{from:?} → {to:?}：{:?}", ev.blocked_code);
                if !should {
                    assert!(ev.blocked_code.is_some());
                }
            }
        }
    }

    #[test]
    fn wrong_entry_point_is_refused() {
        let admin = Actor::User(Role::Admin);
        let ev = evaluate(Contacted, Excluded, admin, Via::Normal, &all_true(), &input_for(Contacted, Excluded, admin, Via::MinorFlow), Mode::Execute);
        assert_eq!(ev.blocked_code, Some("use_minor_flow"));
        let ev = evaluate(DoNotContact, Pending, admin, Via::Normal, &all_true(), &input_for(DoNotContact, Pending, admin, Via::DncLift), Mode::Execute);
        assert_eq!(ev.blocked_code, Some("use_dnc_lift"));
        // 待審、合格標疑似未成年走一般那條也可以
        let ev = evaluate(Pending, Excluded, Actor::User(Role::Recruiter), Via::MinorFlow, &all_true(), &Input { reason: Some("school_level"), ..Input::EMPTY }, Mode::Execute);
        assert!(ev.allowed, "{:?}", ev.blocked_code);
    }

    #[test]
    fn roles() {
        let rec = Actor::User(Role::Recruiter);
        let sys = Actor::System;
        let f = all_true();
        // 招募員不能解除已排除，也不能解除不再聯絡
        let ev = evaluate(Excluded, Pending, rec, Via::Normal, &f, &input_for(Excluded, Pending, rec, Via::Normal), Mode::Execute);
        assert_eq!(ev.blocked_code, Some("role_not_allowed"));
        let ev = evaluate(DoNotContact, Pending, rec, Via::DncLift, &f, &input_for(DoNotContact, Pending, rec, Via::DncLift), Mode::Execute);
        assert_eq!(ev.blocked_code, Some("role_not_allowed"));
        // 系統只能做：已聯絡、已回覆、不再聯絡、疑似未成年
        for edge in EDGES {
            let ev = evaluate(edge.from, edge.to, sys, edge.via, &f, &input_for(edge.from, edge.to, sys, edge.via), Mode::Execute);
            let should = matches!((edge.from, edge.to), (Qualified, Contacted) | (Contacted, Replied) | (_, DoNotContact)) || edge.via == Via::MinorFlow;
            assert_eq!(ev.allowed, should, "系統 {:?} → {:?}", edge.from, edge.to);
        }
        // 招募員可以做所有「一般」路，除了解除已排除
        for edge in EDGES.iter().filter(|x| x.via == Via::Normal) {
            let ev = evaluate(edge.from, edge.to, rec, Via::Normal, &f, &input_for(edge.from, edge.to, rec, Via::Normal), Mode::Execute);
            assert_eq!(ev.allowed, !(edge.from == Excluded && edge.to == Pending), "招募員 {:?} → {:?}", edge.from, edge.to);
        }
    }

    #[test]
    fn each_guard_blocks() {
        let admin = Actor::User(Role::Admin);
        let cases: &[(Stage, Stage, fn(&mut Facts), &str)] = &[
            (Pending, Qualified, |f| f.review_rejected = true, "review_ok"),
            (Qualified, Contacted, |f| f.sent_outreach = 0, "has_sent_outreach"),
            (Qualified, Contacted, |f| f.usable_channel = false, "usable_channel"),
            (Qualified, Contacted, |f| f.is_dnc = true, "not_dnc"),
            (Qualified, Contacted, |f| f.in_cooldown = true, "not_cooldown"),
            (Contacted, Replied, |f| f.reply_count = 0, "has_reply"),
            (Replied, Negotiating, |f| f.interest_confirmed = false, "interest_confirmed"),
            (Declined, Negotiating, |f| f.reply_after_stage_change = false, "new_reply"),
            (Declined, Negotiating, |f| f.is_dnc = true, "not_dnc"),
        ];
        for (from, to, tweak, code) in cases {
            let mut f = all_true();
            tweak(&mut f);
            let ev = evaluate(*from, *to, admin, Via::Normal, &f, &input_for(*from, *to, admin, Via::Normal), Mode::Execute);
            assert!(!ev.allowed);
            assert_eq!(ev.blocked_code, Some(*code), "{from:?} → {to:?}");
        }
        // 沒有負責人、這次也沒指定
        let mut f = all_true();
        f.has_owner = false;
        let ev = evaluate(Pending, Qualified, admin, Via::Normal, &f, &Input::EMPTY, Mode::Execute);
        assert_eq!(ev.blocked_code, Some("has_owner"));
        assert_eq!(ev.needs, vec![Need::Owner]);
        // 列出來時，表單欄位還沒填不擋
        let ev = evaluate(Pending, Qualified, admin, Via::Normal, &f, &Input::EMPTY, Mode::List);
        assert!(ev.allowed);
        // 原因要在代碼表裡
        let ev = evaluate(Contacted, Declined, admin, Via::Normal, &all_true(), &Input { reason: Some("bogus"), ..Input::EMPTY }, Mode::Execute);
        assert_eq!(ev.blocked_code, Some("has_reason"));
        let ev = evaluate(Contacted, Declined, admin, Via::Normal, &all_true(), &Input { reason: Some("no_response"), ..Input::EMPTY }, Mode::Execute);
        assert!(ev.allowed);
        // 同意加入要寫證據
        let ev = evaluate(Negotiating, Agreed, admin, Via::Normal, &all_true(), &Input { note: Some("  "), ..Input::EMPTY }, Mode::Execute);
        assert_eq!(ev.blocked_code, Some("has_note"));
        // 人選的不再聯絡原因不能用系統的
        let rec = Actor::User(Role::Recruiter);
        let ev = evaluate(Pending, DoNotContact, rec, Via::Normal, &all_true(), &Input { reason: Some("optout_link"), ..Input::EMPTY }, Mode::Execute);
        assert_eq!(ev.blocked_code, Some("has_reason"));
        let ev = evaluate(Pending, DoNotContact, Actor::System, Via::Normal, &all_true(), &Input { reason: Some("optout_link"), ..Input::EMPTY }, Mode::Execute);
        assert!(ev.allowed);
    }

    #[test]
    fn minor_lock() {
        let admin = Actor::User(Role::Admin);
        let rec = Actor::User(Role::Recruiter);
        let mut f = all_true();
        f.suspected_minor = true;
        // 招募員解不開
        let ev = evaluate(Excluded, Pending, rec, Via::Normal, &f, &input_for(Excluded, Pending, rec, Via::Normal), Mode::Execute);
        assert!(!ev.allowed);
        // 管理員沒勾誤標也不行
        let ev = evaluate(Excluded, Pending, admin, Via::Normal, &f, &Input { note: Some("誤標"), ..Input::EMPTY }, Mode::Execute);
        assert_eq!(ev.blocked_code, Some("minor_mislabel_confirmed"));
        assert!(ev.needs.contains(&Need::MinorMislabel));
        let ev = evaluate(Excluded, Pending, admin, Via::Normal, &f, &Input { note: Some("誤標"), mislabel_confirmed: true, ..Input::EMPTY }, Mode::Execute);
        assert!(ev.allowed);
    }

    /// 10 步以內的所有路徑都窮舉一遍（規劃書第 11 節）。
    /// 先把每個狀態（含「疑似未成年」旗標）能走到哪裡算好，單步的規則在這裡檢查；再沿著算好的圖窮舉路徑。
    #[test]
    fn all_paths_up_to_10_steps() {
        type St = (Stage, bool); // （狀態, 疑似未成年）
        let actors = [Actor::User(Role::Admin), Actor::User(Role::Recruiter), Actor::System];
        let states: Vec<St> = Stage::ALL.iter().map(|s| (*s, false)).chain([(Excluded, true)]).collect();
        let mut next: std::collections::HashMap<St, Vec<St>> = Default::default();
        for &(stage, minor) in &states {
            let mut out: Vec<St> = vec![];
            for actor in actors {
                for to in Stage::ALL {
                    for via in [Via::Normal, Via::MinorFlow, Via::DncLift] {
                        let mut f = all_true();
                        f.suspected_minor = minor;
                        let ev = evaluate(stage, to, actor, via, &f, &input_for(stage, to, actor, via), Mode::Execute);
                        if !ev.allowed {
                            continue;
                        }
                        // 已經是疑似未成年：只有管理員確認誤標才能離開
                        if minor {
                            assert_eq!((stage, to), (Excluded, Pending));
                            assert_eq!(actor, Actor::User(Role::Admin));
                        }
                        // 同意加入之後只能轉婉拒、不再聯絡、已排除
                        if stage == Agreed {
                            assert!(matches!(to, Declined | DoNotContact | Excluded), "同意加入 → {to:?}");
                        }
                        let m = if via == Via::MinorFlow { true } else if to == Pending { false } else { minor };
                        if !out.contains(&(to, m)) {
                            out.push((to, m));
                        }
                    }
                }
            }
            next.insert((stage, minor), out);
        }
        let mut paths = 0u64;
        let mut seen: std::collections::HashSet<St> = Default::default();
        let mut stack: Vec<(St, u32, bool)> = vec![((Pending, false), 0, false)];
        while let Some(((stage, minor), depth, visited_qualified)) = stack.pop() {
            paths += 1;
            seen.insert((stage, minor));
            // 不再聯絡、已排除、婉拒、待審的人排不進外聯
            if matches!(stage, DoNotContact | Excluded | Declined | Pending) {
                assert!(!stage.can_outreach());
            }
            if minor {
                assert_eq!(stage, Excluded, "疑似未成年一定在已排除");
            }
            if stage == Contacted {
                assert!(visited_qualified, "沒經過合格就到了已聯絡");
            }
            if depth == 10 {
                continue;
            }
            for &(to, m) in &next[&(stage, minor)] {
                stack.push(((to, m), depth + 1, visited_qualified || to == Qualified));
            }
        }
        assert_eq!(seen.len(), states.len(), "有狀態走不到：{seen:?}");
        assert!(paths > 1_000, "路徑太少，窮舉可能沒跑到：{paths}");
    }

    #[test]
    fn list_has_eight_targets() {
        for from in Stage::ALL {
            let list = list_transitions(from, Actor::User(Role::Admin), &all_true());
            assert_eq!(list.len(), 8);
            assert!(list.iter().all(|x| x.to != from));
        }
    }

    #[test]
    fn stage_strings_round_trip() {
        for s in Stage::ALL {
            assert_eq!(Stage::parse(s.as_str()), Some(s));
            let json = serde_json::to_string(&s).unwrap();
            assert_eq!(json, format!("\"{}\"", s.as_str()));
        }
        assert_eq!(Stage::parse("verifying"), None);
    }
}
