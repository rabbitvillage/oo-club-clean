#!/usr/bin/env node
// 招募 CRM 的「開發用假後端」：照 crm/API.md 回應，資料全放在記憶體，重新啟動就回到初始狀態。
// 不連任何外部服務、不寄信、不需要安裝任何套件；也順便提供畫面檔（crm/site/）。
//
// 用法：node crm/tools/mock-api.mjs              → http://localhost:8788
//       PORT=9000 node crm/tools/mock-api.mjs     → 換埠號
//       MOCK_CSP=0 node crm/tools/mock-api.mjs    → 不送內容安全政策（CSP）標頭
//
// 假帳號（密碼都是 correct-horse-battery；兩步驟密鑰都是 JBSWY3DPEHPK3PXP）：
//   ming@example.com 王小明（管理員）、yijun@example.com 陳怡君（管理員）
//   zhihao@example.com 李志豪、yating@example.com 張雅婷（招募員）
//   jianhong@example.com 黃建宏（招募員，還沒開兩步驟 → 登入後走開通流程）
// 開發用捷徑（只有假後端有）：
//   /__mock/login?as=admin|admin2|recruiter|recruiter2|<email>   直接登入並回到首頁
//   /__mock/totp?email=…    看某人現在的六位驗證碼
//   /__mock/reset           資料回到初始狀態
//   /__mock/ipblock?on=1    模擬「不在 IP 白名單」（on=0 關掉）
//   第一位管理員的設定連結：#/setup/first-admin-setup-token；邀請連結：#/invite/invite-wu-peishan
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHmac, createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname, resolve, sep } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SITE_DIR = resolve(HERE, '../site');
export const MOCK = {
  password: 'correct-horse-battery',
  totpSecret: 'JBSWY3DPEHPK3PXP',
  setupToken: 'first-admin-setup-token',
  inviteToken: 'invite-wu-peishan',
  admin: 'ming@example.com',
  admin2: 'yijun@example.com',
  recruiter: 'zhihao@example.com',
  recruiter2: 'yating@example.com',
  enrollUser: 'jianhong@example.com',
};
const D = 86400e3;
const H = 3600e3;
const M = 60e3;

// ===== 兩步驟驗證碼（RFC 6238：HMAC-SHA1、30 秒、6 位） =====
function base32Decode(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let val = 0;
  const out = [];
  for (const ch of String(s).replace(/=+$/, '').toUpperCase()) {
    const i = A.indexOf(ch);
    if (i < 0) continue;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export function totp(secret, at = Date.now()) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const off = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(off) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const totpOk = (secret, code) => !!secret && [-1, 0, 1].some((w) => totp(secret, Date.now() + w * 30000) === String(code || '').trim());
function newSecret() {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return [...randomBytes(16)].map((b) => A[b & 31]).join('');
}

// 假的 QR 圖：看起來像 QR code，但掃不出東西（假後端用；真的後端會給能掃的圖）
function fakeQr(seedText) {
  const n = 29;
  const h = createHash('sha256').update(seedText).digest();
  const on = (x, y) => {
    const finder = (fx, fy) => {
      const dx = x - fx;
      const dy = y - fy;
      if (dx < 0 || dy < 0 || dx > 6 || dy > 6) return null;
      return dx === 0 || dy === 0 || dx === 6 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
    };
    for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      const f = finder(fx, fy);
      if (f !== null) return f;
      if (x >= fx - 1 && x <= fx + 7 && y >= fy - 1 && y <= fy + 7) return false;
    }
    if (y === 6) return x % 2 === 0;
    if (x === 6) return y % 2 === 0;
    const i = (x * 31 + y * 17) % (h.length * 8);
    return ((h[i >> 3] >> (i & 7)) & 1) === 1;
  };
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (on(x, y)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
function enrollFor(user, secret) {
  const label = encodeURIComponent(`招募CRM:${user.email}`);
  const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('招募CRM')}&algorithm=SHA1&digits=6&period=30`;
  return { secret, otpauth_uri: uri, qr_svg: fakeQr(uri) };
}

// ===== 代碼表 =====
const STAGES = ['pending', 'qualified', 'contacted', 'replied', 'negotiating', 'agreed', 'declined', 'do_not_contact', 'excluded'];
const ACTIVE = STAGES.slice(0, 6);
const ENDED = ['declined', 'do_not_contact', 'excluded'];
const OUTREACH_STAGES = ['qualified', 'contacted', 'replied', 'negotiating', 'agreed'];
const DECLINE = ['not_interested', 'competitor_contract', 'privacy_concern', 'terms', 'no_response', 'other'];
const EXCLUDE = ['not_original', 'not_target', 'inactive', 'low_quality', 'duplicate', 'suspected_minor', 'other'];
const MINOR = ['stated_age_under_18', 'school_level', 'birth_date_under_18', 'other_signal'];
const DNC_MANUAL = ['refused', 'complained', 'manual'];
const REPLY = ['interested', 'question', 'not_now', 'refuse', 'complaint', 'unknown'];
const CH_TYPES = ['email', 'telegram', 'line', 'whatsapp', 'discord', 'wechat', 'signal', 'other'];
const BAD_CH = ['bounced', 'invalid', 'opted_out', 'suppressed'];
const PLATFORMS = ['x', 'instagram', 'threads', 'bluesky', 'tiktok', 'youtube', 'twitch', 'facebook', 'pixiv', 'fanbox', 'fantia', 'patreon', 'other'];
const PLATFORM_NAME = { x: 'X', instagram: 'Instagram', threads: 'Threads', bluesky: 'Bluesky', tiktok: 'TikTok', youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', pixiv: 'pixiv', fanbox: 'FANBOX', fantia: 'Fantia', patreon: 'Patreon', other: '其他平台' };
const LANGS = ['zh-Hant', 'zh-Hans', 'mixed', 'other', 'unknown'];
const TAG_COLORS = ['gray', 'blue', 'green', 'orange', 'red', 'purple', 'teal', 'pink'];
const PH = [
  { key: 'name', hant: '{稱呼}', hans: '{称呼}', required: false },
  { key: 'handle', hant: '{帳號}', hans: '{账号}', required: false },
  { key: 'platform', hant: '{平台}', hans: '{平台}', required: false },
  { key: 'recruiter', hant: '{招募員}', hans: '{招募员}', required: false },
  { key: 'observation', hant: '{具體觀察}', hans: '{具体观察}', required: false },
  { key: 'signature', hant: '{署名}', hans: '{署名}', required: false },
  { key: 'sender_info', hant: '{寄件者資訊}', hans: '{发件人信息}', required: true },
  { key: 'optout', hant: '{退訂連結}', hans: '{退订链接}', required: true },
];
export const DEFAULTS = {
  follow_up_days: 5, max_follow_ups: 2, cooldown_days: 90, no_response_days: 14, retention_raw_days: 90,
  import_max_records: 10000, import_max_mb: 25, import_error_ratio: 0.2, dnc_lift_second_admin: true,
  send_cap_per_user: 20, send_cap_team: 60, pause_bounce_count: 2, pause_window: 100, pause_on_complaint: true,
  sender_address: 'hello@example.net', sender_name: '', sender_info: '', ip_allowlist: '', tz_offset_minutes: 480,
  idle_timeout_minutes: 30, session_max_hours: 12,
};

// ===== 錯誤 =====
class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.body = { code, message, ...(extra || {}) };
  }
}
const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };
const RAW = Symbol('raw');
const withHeaders = (status, body, headers) => ({ [RAW]: true, status, body, headers });
const invalid = (field, message) => fail(422, 'invalid', message || `欄位不正確：${field}`, { field });
const notFound = () => fail(404, 'not_found', '找不到資料');

// ===== 狀態（全部在記憶體） =====
let S;
let PORT_FOR_LINKS = 8788;
const nid = (kind) => { S.ids[kind] = (S.ids[kind] || 1000) + 1; return S.ids[kind]; };
const sha = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const userById = (id) => S.users.find((u) => u.id === id) || null;
const userName = (id) => (userById(id) ? userById(id).display_name : null);
const creatorById = (id) => S.creators.find((c) => c.id === id) || null;
const tagById = (id) => S.tags.find((t) => t.id === id) || null;
function dayStart(at = Date.now()) {
  const off = (Number(S.settings.tz_offset_minutes) || 0) * M;
  return Math.floor((at + off) / D) * D - off;
}

// ===== 聯絡方式正規化（照匯入標準第 8 節） =====
function normContact(type, raw, label) {
  let v = String(raw ?? '').trim();
  switch (type) {
    case 'email':
      v = v.replace(/^mailto:/i, '').replace(/\s+/g, '').toLowerCase();
      return /^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v) ? { type, value: v, label: null } : null;
    case 'telegram': {
      if (/t\.me\/(joinchat\/|\+)/i.test(v)) return { type: 'other', value: v, label: 'Telegram 群組' };
      const m = /^(?:https?:\/\/)?(?:t\.me\/|@)?([A-Za-z0-9_]{4,32})\/?$/.exec(v);
      return m ? { type, value: `@${m[1].toLowerCase()}`, label: null } : null;
    }
    case 'line': {
      const m = /line\.me\/ti\/p\/~?([^/?#\s]+)/i.exec(v) || /^@?([A-Za-z0-9._-]{3,40})$/.exec(v);
      return m ? { type, value: m[1], label: null } : null;
    }
    case 'whatsapp': {
      const digits = v.replace(/^https?:\/\/wa\.me\//i, '').replace(/[^\d]/g, '');
      return digits.length >= 8 && digits.length <= 15 ? { type, value: `+${digits}`, label: null } : null;
    }
    case 'discord':
      return v ? { type, value: v, label: null, maybe_expired: /discord\.(gg|com\/invite)\//i.test(v) } : null;
    case 'other':
      v = v.replace(/\s+/g, '');
      return v && label ? { type, value: v, label: String(label).trim() } : null;
    default:
      v = v.replace(/\s+/g, '').toLowerCase();
      return v && CH_TYPES.includes(type) ? { type, value: v, label: null } : null;
  }
}
const contactHash = (type, value) => sha(`${type}:${String(value).toLowerCase()}`);
const accountHash = (platform, userId, handle) => sha(`acct:${platform}:${userId ? `id:${userId}` : `h:${String(handle || '').toLowerCase()}`}`);
function openUrl(ch) {
  const v = ch.value;
  if (ch.type === 'email') return `mailto:${v}`;
  if (ch.type === 'telegram') return `https://t.me/${v.replace(/^@/, '')}`;
  if (ch.type === 'line') return `https://line.me/ti/p/~${v}`;
  if (ch.type === 'whatsapp') return `https://wa.me/${v.replace(/\D/g, '')}`;
  return null;
}
function profileUrl(platform, handle) {
  const base = { x: 'https://x.com/', instagram: 'https://www.instagram.com/', threads: 'https://www.threads.net/@', bluesky: 'https://bsky.app/profile/', tiktok: 'https://www.tiktok.com/@', youtube: 'https://www.youtube.com/@', twitch: 'https://www.twitch.tv/', facebook: 'https://www.facebook.com/', pixiv: 'https://www.pixiv.net/users/', fanbox: 'https://www.fanbox.cc/@', fantia: 'https://fantia.jp/', patreon: 'https://www.patreon.com/' }[platform];
  return base ? `${base}${handle}` : `https://example.com/${handle}`;
}

// ===== 不再聯絡 =====
function activeSuppressions() { return S.suppressions.filter((s) => !s.lifted); }
function suppressedHash(h) { return activeSuppressions().some((s) => s.identifiers.some((i) => i.hash === h)); }
function identifiersOf(c) {
  const ids = [];
  for (const a of c.accounts) ids.push({ type: 'account', hash: accountHash(a.platform, a.user_id, a.handle) });
  for (const ch of c.channels) ids.push({ type: ch.type, hash: contactHash(ch.type, ch.value) });
  return ids;
}
function suppressCreator(c, reason, actorId, at) {
  let entry = S.suppressions.find((s) => !s.lifted && s.creator_id === c.id);
  const ids = identifiersOf(c);
  if (!entry) {
    entry = { key: `s-${sha(`${c.id}:${at}:${Math.random()}`).slice(0, 10)}`, creator_id: c.id, reasons: [], identifiers: [], created_at: at, created_by: actorId, lift: null, lifted: false };
    S.suppressions.push(entry);
  }
  if (reason && !entry.reasons.includes(reason)) entry.reasons.push(reason);
  for (const i of ids) if (!entry.identifiers.some((x) => x.hash === i.hash)) entry.identifiers.push(i);
  for (const ch of c.channels) if (!['bounced', 'invalid', 'opted_out'].includes(ch.status)) ch.status = 'suppressed';
  return entry;
}

// ===== 創作者：輸出成 API 的樣子 =====
function sentOutreach(c) { return S.outreach.filter((o) => o.creator_id === c.id && ['sent', 'bounced', 'sending'].includes(o.status)); }
function repliesOf(c) { return S.replies.filter((r) => r.creator_id === c.id).sort((a, b) => a.at - b.at); }
function latestReply(c) { const r = repliesOf(c); return r.length ? r[r.length - 1] : null; }
function primaryAccount(c) { return c.accounts.find((a) => a.is_primary) || c.accounts[0] || null; }
function usableChannels(c) { return c.channels.filter((ch) => !BAD_CH.includes(ch.status)); }

function summary(c) {
  const p = primaryAccount(c);
  const owner = userById(c.owner_id);
  const lr = latestReply(c);
  return {
    id: c.id, ref: `c-${c.id}`, display_name: c.display_name,
    primary: p ? { platform: p.platform, platform_name: p.platform_name, handle: p.handle, profile_url: p.profile_url } : null,
    stage: c.stage, tier: c.tier, score: c.score,
    owner: owner ? { id: owner.id, display_name: owner.display_name } : null,
    language: c.language, channel_types: [...new Set(c.channels.map((ch) => ch.type))],
    tags: c.tag_ids.map(tagById).filter(Boolean).map((t) => ({ id: t.id, name: t.name, color: t.color })),
    next_follow_up_at: c.next_follow_up_at, last_contacted_at: c.last_contacted_at, last_reply_at: c.last_reply_at,
    latest_reply_class: lr ? lr.reply_class : null, possible_duplicate: c.possible_duplicate, needs_review_match: c.needs_review_match,
    is_dnc: c.is_dnc, suspected_minor: c.suspected_minor, source: c.source, campaign: c.campaign,
    updated_at: c.updated_at, version: c.version,
  };
}
function channelOut(ch) {
  return { id: ch.id, type: ch.type, label: ch.label, value: ch.value, source: ch.source, source_url: ch.source_url, for_business: ch.for_business, is_primary: ch.is_primary, status: ch.status, maybe_expired: ch.maybe_expired, last_seen_at: ch.last_seen_at };
}
function timeline(c) {
  const items = [];
  for (const o of S.outreach) {
    if (o.creator_id !== c.id || o.status === 'cancelled') continue;
    items.push({ kind: 'outreach', id: o.id, at: o.at || o.created_at, status: o.status, channel_type: o.channel_type, subject: o.subject, body: o.body, sent_by_name: userName(o.sent_by || o.created_by), send_method: o.send_method, delivery: o.delivery, sequence_no: o.sequence_no, language: o.language, error: o.error });
  }
  for (const r of repliesOf(c)) {
    const ch = c.channels.find((x) => x.id === r.channel_id);
    items.push({ kind: 'reply', id: r.id, at: r.at, body: r.body, reply_class: r.reply_class, class_confirmed: r.class_confirmed, source: r.source, channel_type: ch ? ch.type : r.channel_type || null });
  }
  for (const tr of c.history) items.push({ kind: 'transition', id: tr.id, at: tr.at, from: tr.from, to: tr.to, actor_name: userName(tr.actor_id), reason_code: tr.reason_code, note: tr.note });
  return items.sort((a, b) => b.at - a.at || b.id - a.id);
}
function detail(c, user) {
  const p = primaryAccount(c);
  return {
    ...summary(c),
    bio: c.bio, profile_url: p ? p.profile_url : null, region_hint: c.region_hint, topics: c.topics, link_pages: c.link_pages,
    score_breakdown: c.score_breakdown, reason_codes: c.reason_codes, evidence: c.evidence,
    review_status: c.review_status, reviewed_by_name: userName(c.reviewed_by), reviewed_at: c.reviewed_at,
    decline_reason: c.decline_reason, exclude_reason: c.exclude_reason, cooldown_until: c.cooldown_until, notes: c.notes,
    agreed_at: c.agreed_at, handoff_status: c.handoff_status, last_collected_at: c.last_collected_at, created_at: c.created_at,
    accounts: c.accounts.map((a) => ({ ...a })),
    channels: c.channels.map(channelOut),
    timeline: timeline(c),
    transitions: transitionsFor(c, user),
  };
}

// ===== 狀態機 =====
function hasNewReplyAfterDecline(c) {
  const at = [...c.history].reverse().find((x) => x.to === 'declined');
  return !!at && repliesOf(c).some((r) => r.at > at.at);
}
function interestConfirmed(c) {
  const r = latestReply(c);
  return !!r && ['interested', 'question'].includes(r.reply_class) && r.class_confirmed;
}
function edge(c, to) {
  const G = (name, ok) => ({ name, ok: !!ok });
  const from = c.stage;
  if (from === 'do_not_contact') return { blocked: 'use_dnc_lift' };
  if (c.suspected_minor && !(from === 'excluded' && to === 'pending')) return { blocked: 'edge_not_allowed' };
  if (to === 'do_not_contact') return { needs: ['dnc_reason', 'note'], reason_codes: DNC_MANUAL, guards: [G('has_reason', true), G('has_note', true)] };
  switch (`${from}>${to}`) {
    case 'pending>qualified':
      return { needs: c.owner_id ? [] : ['owner'], guards: [G('review_ok', c.review_status !== 'rejected'), G('has_owner', true)] };
    case 'pending>excluded':
    case 'qualified>excluded':
      return { needs: ['exclude_reason'], reason_codes: EXCLUDE.filter((x) => x !== 'suspected_minor'), guards: [G('has_reason', true)] };
    case 'qualified>pending':
      return { needs: ['note'], guards: [G('has_note', true)] };
    case 'qualified>contacted':
      return { needs: [], guards: [G('has_sent_outreach', sentOutreach(c).length > 0)] };
    case 'contacted>replied':
      return { needs: [], guards: [G('has_reply', repliesOf(c).length > 0)] };
    case 'contacted>declined':
    case 'replied>declined':
    case 'negotiating>declined':
      return { needs: ['decline_reason'], reason_codes: DECLINE, guards: [G('has_reason', true)] };
    case 'replied>negotiating':
      return { needs: [], guards: [G('interest_confirmed', interestConfirmed(c))] };
    case 'negotiating>agreed':
      return { needs: ['note'], guards: [G('has_note', true)] };
    case 'declined>replied':
      return { needs: [], guards: [G('new_reply', hasNewReplyAfterDecline(c))] };
    case 'excluded>pending':
      if (c.suspected_minor) return { needs: ['minor_mislabel', 'note'], guards: [G('minor_mislabel_confirmed', true), G('has_note', true)], adminOnly: true };
      return { needs: ['note'], guards: [G('has_note', true)] };
    default:
      return { blocked: 'edge_not_allowed' };
  }
}
function transitionsFor(c, user) {
  return STAGES.filter((s) => s !== c.stage).map((to) => {
    const e = edge(c, to);
    if (e.blocked) return { to, allowed: false, needs: [], reason_codes: [], guards: [], blocked_code: e.blocked };
    if (e.adminOnly && (!user || user.role !== 'admin')) return { to, allowed: false, needs: e.needs, reason_codes: e.reason_codes || [], guards: e.guards, blocked_code: 'role_not_allowed' };
    const bad = e.guards.find((g) => !g.ok);
    return { to, allowed: !bad, needs: e.needs, reason_codes: e.reason_codes || [], guards: e.guards, blocked_code: bad ? bad.name : null };
  });
}

function touch(c, at = Date.now()) { c.version += 1; c.updated_at = Math.max(c.updated_at, at); }
function cancelDrafts(c) { for (const o of S.outreach) if (o.creator_id === c.id && o.status === 'draft') o.status = 'cancelled'; }
function setStage(c, to, actorId, { reason_code = null, note = null, at = Date.now() } = {}) {
  const from = c.stage;
  c.stage = to;
  c.history.push({ id: nid('tr'), at, from, to, actor_id: actorId, reason_code, note });
  if (to === 'declined') { c.decline_reason = reason_code; c.cooldown_until = at + S.settings.cooldown_days * D; c.next_follow_up_at = null; }
  if (to === 'excluded') { c.exclude_reason = reason_code; c.next_follow_up_at = null; cancelDrafts(c); }
  if (to === 'agreed') { c.agreed_at = at; c.next_follow_up_at = null; }
  if (to === 'do_not_contact') { c.is_dnc = true; c.next_follow_up_at = null; suppressCreator(c, reason_code, actorId, at); cancelDrafts(c); }
  if (to === 'pending') { c.review_status = 'pending'; c.reviewed_by = null; c.reviewed_at = null; if (from === 'excluded') c.exclude_reason = null; }
  if (to === 'replied' && from === 'declined') { c.decline_reason = null; c.cooldown_until = null; }
  touch(c, at);
}

// ===== 外聯：模板、草稿、寄前檢查 =====
function checkTemplate(subject, body, channel) {
  const text = `${channel === 'email' ? subject || '' : ''}\n${body || ''}`;
  const toks = [...text.matchAll(/\{([^{}\s]{1,16})\}/g)].map((m) => m[1]);
  const known = new Set(PH.flatMap((p) => [p.hant.slice(1, -1), p.hans.slice(1, -1)]));
  const unknown = [...new Set(toks.filter((x) => !known.has(x)))];
  const missing = PH.filter((p) => p.required && !toks.includes(p.hant.slice(1, -1)) && !toks.includes(p.hans.slice(1, -1))).map((p) => p.key);
  return { ok: !missing.length && !unknown.length, missing, unknown };
}
function templateOut(t) { return { ...t, check: checkTemplate(t.subject, t.body, t.channel) }; }
function optoutUrl(token) { return `http://optout.localhost:${PORT_FOR_LINKS}/u/${token}`; }
function renderText(text, c, user, d, { observation } = {}) {
  const p = primaryAccount(c);
  const map = {
    name: c.display_name || (p ? `@${p.handle}` : ''), handle: p ? `@${p.handle}` : '', platform: p ? PLATFORM_NAME[p.platform] || p.platform : '',
    recruiter: user ? user.display_name : '', signature: S.settings.sender_name, sender_info: S.settings.sender_info, optout: d.optout_url,
  };
  if (observation) map.observation = observation;
  let out = String(text || '');
  for (const ph of PH) {
    if (map[ph.key] === undefined) continue;
    out = out.split(ph.hant).join(map[ph.key]).split(ph.hans).join(map[ph.key]);
  }
  return out;
}
function draftCheck(d) {
  const c = creatorById(d.creator_id);
  const ch = c ? c.channels.find((x) => x.id === d.channel_id) : null;
  const email = d.channel_type === 'email';
  const items = [];
  const add = (name, ok, code) => items.push(ok ? { name, ok: true, code: null } : { name, ok: false, code: code || null });
  const startToday = dayStart();
  const count = (uid) => S.outreach.filter((o) => o.send_method === 'cloudflare' && o.at >= startToday && ['sent', 'bounced', 'sending'].includes(o.status) && (uid ? o.sent_by === uid : true)).length;
  add('sender_ready', S.settings.sender_name && S.settings.sender_info, 'sender_missing');
  if (email) add('not_paused', !S.sending.paused, 'paused');
  add('not_dnc', c && !c.is_dnc);
  add('not_minor', c && !c.suspected_minor);
  add('stage_ok', c && OUTREACH_STAGES.includes(c.stage));
  add('not_cooldown', c && !(c.cooldown_until && c.cooldown_until > Date.now()));
  add('channel_ok', ch && !['bounced', 'invalid', 'opted_out'].includes(ch.status));
  add('channel_not_suppressed', ch && ch.status !== 'suppressed' && !suppressedHash(contactHash(ch.type, ch.value)));
  add('placeholders_filled', !/\{[^{}\s]{1,16}\}/.test(`${email ? d.subject || '' : ''}\n${d.body || ''}`), 'placeholder_left');
  add('has_optout_link', String(d.body || '').includes(d.optout_url), 'optout_missing');
  add('has_sender_info', !!S.settings.sender_info && String(d.body || '').includes(S.settings.sender_info), 'sender_info_missing');
  if (email) {
    add('cap_me', count(d.created_by) < S.settings.send_cap_per_user, 'cap_reached');
    add('cap_team', count(null) < S.settings.send_cap_team, 'cap_reached');
  }
  return { ok: items.every((i) => i.ok), items };
}
function draftOut(d) {
  const c = creatorById(d.creator_id);
  const ch = c ? c.channels.find((x) => x.id === d.channel_id) : null;
  return {
    id: d.id, creator_id: d.creator_id, channel_id: d.channel_id, channel_type: d.channel_type, channel_value: ch ? ch.value : d.channel_value,
    template_id: d.template_id, language: d.language, sequence_no: d.sequence_no, subject: d.subject, body: d.body, status: d.status,
    optout_url: d.optout_url, open_url: ch ? openUrl(ch) : null,
    check: draftCheck(d),
  };
}
function newDraft(c, ch, user, { template_id = null, language = 'zh-Hant', at = Date.now(), observation } = {}) {
  const seq = sentOutreach(c).length + 1;
  const d = {
    id: nid('outreach'), creator_id: c.id, channel_id: ch.id, channel_type: ch.type, channel_value: ch.value, template_id, language,
    sequence_no: seq, subject: '', body: '', status: 'draft', optout_url: optoutUrl(sha(`${c.id}:${ch.id}:${at}:${Math.random()}`)),
    created_by: user ? user.id : null, created_at: at, sent_by: null, send_method: null, delivery: null, at: null, error: null,
  };
  const tpl = template_id ? S.templates.find((x) => x.id === template_id) : null;
  if (tpl) {
    d.subject = ch.type === 'email' ? renderText(tpl.subject, c, user, d, { observation }) : null;
    d.body = renderText(tpl.body, c, user, d, { observation });
    d.language = tpl.language;
  } else {
    const line = language === 'zh-Hans' ? '不想再收到这类邀请：' : '不想再收到這類邀請：';
    d.subject = ch.type === 'email' ? '' : null;
    d.body = `\n\n${S.settings.sender_info}\n${line}${d.optout_url}`;
  }
  S.outreach.push(d);
  return d;
}
function markSent(d, user, method, at = Date.now()) {
  const c = creatorById(d.creator_id);
  d.status = 'sent';
  d.send_method = method;
  d.delivery = method === 'cloudflare' ? 'queued' : null;
  d.sent_by = user ? user.id : d.created_by;
  d.at = at;
  if (c.stage === 'qualified') setStage(c, 'contacted', null, { at });
  c.last_contacted_at = at;
  c.next_follow_up_at = d.sequence_no < 1 + S.settings.max_follow_ups && ['contacted', 'qualified'].includes(c.stage) ? at + S.settings.follow_up_days * D : null;
  touch(c, at);
}
function checkAutoPause(at = Date.now()) {
  if (S.sending.paused) return;
  const recent = S.outreach.filter((o) => o.send_method === 'cloudflare' && o.at).sort((a, b) => b.at - a.at).slice(0, S.settings.pause_window);
  const bounces = recent.filter((o) => o.status === 'bounced').length;
  if (bounces >= S.settings.pause_bounce_count) pauseSending(`最近 ${recent.length} 封裡有 ${bounces} 封退信`, at, { bounces });
}
function pauseSending(reason, at = Date.now(), extra) {
  S.sending = { paused: true, paused_reason: reason, paused_at: at };
  S.notices.push({ id: nid('notice'), kind: 'sending_paused', creator_id: null, detail: { reason, ...(extra || {}) }, created_at: at, resolved: false });
}
function addReply(c, { body, reply_class, class_confirmed, source, channel_id = null, at = Date.now() }) {
  const ch = c.channels.find((x) => x.id === channel_id);
  const r = { id: nid('reply'), creator_id: c.id, body, reply_class, class_confirmed, source, channel_id: ch ? ch.id : null, channel_type: ch ? ch.type : null, at };
  S.replies.push(r);
  c.last_reply_at = Math.max(c.last_reply_at || 0, at);
  c.next_follow_up_at = null;
  if (c.stage === 'contacted') setStage(c, 'replied', null, { at });
  touch(c, at);
  if (reply_class === 'complaint' && class_confirmed) onComplaint(c, at);
  return r;
}
function onComplaint(c, at = Date.now()) {
  S.notices.push({ id: nid('notice'), kind: 'complaint', creator_id: c.id, detail: { channel: (latestReply(c) || {}).channel_type || null }, created_at: at, resolved: false });
  if (S.settings.pause_on_complaint) pauseSending(`回覆被標「抱怨／檢舉」（c-${c.id}）`, at);
}

// ===== 稽核 =====
function audit(user, action, entity_type, entity_id, detailObj = null, reason = null, ip = '127.0.0.1', at = Date.now()) {
  S.audit.push({ id: nid('audit'), occurred_at: at, actor_id: user ? user.id : null, action, entity_type, entity_id: entity_id ?? null, detail: detailObj, reason, ip });
}

// ===== 匯入 =====
const ACC_KEYS = new Set(['platform', 'platform_name', 'user_id', 'handle', 'profile_url', 'display_name', 'bio', 'followers_count', 'following_count', 'posts_count', 'account_created_at']);
const ACC_KEYS_MINOR = new Set(['platform', 'platform_name', 'user_id', 'handle']);
const REC_KEYS = new Set(['record_key', 'kind', 'collected_at', 'accounts', 'language', 'region_hint', 'topics', 'link_pages', 'contacts', 'tier', 'score', 'score_breakdown', 'reason_codes', 'evidence', 'extra']);
const REC_KEYS_MINOR = new Set(['record_key', 'kind', 'collected_at', 'accounts', 'minor_reason_codes']);
const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
const isUrl = (v) => typeof v === 'string' && /^https?:\/\/\S+$/.test(v) && v.length <= 500;

function importOut(r, withIssues = true) {
  const out = {
    id: r.id, batch_id: r.batch_id, mode: r.mode, status: r.status, filename: r.filename, collector: r.collector, collector_version: r.collector_version,
    campaign: r.campaign, record_count: r.record_count, generated_at: r.generated_at, created_at: r.created_at, uploaded_by_name: userName(r.uploaded_by),
    summary: { ...r.summary }, batch_issues: r.batch_issues.slice(),
    can_commit: r.status === 'previewed' || r.status === 'committing',
    can_revert: false, revertable_count: 0,
  };
  if (r.status === 'committed') {
    const n = S.creators.filter((c) => r.created_ids.includes(c.id) && c.stage === 'pending' && c.version === 1 && !c.owner_id).length;
    out.can_revert = n > 0;
    out.revertable_count = n;
  }
  if (withIssues) out.issues = r.issues.slice();
  return out;
}

function analyzeImport(text, filename, user) {
  const now = Date.now();
  const r = {
    id: nid('import'), batch_id: null, mode: 'dry_run', status: 'previewed', filename: filename || null, collector: null, collector_version: null, campaign: null,
    record_count: null, generated_at: null, created_at: now, uploaded_by: user.id,
    summary: { total: 0, create: 0, update: 0, unchanged: 0, skipped: 0, excluded: 0, error: 0 },
    batch_issues: [], issues: [], outcomes: [], processed: 0, created_ids: [], hash: sha(text),
  };
  S.imports.push(r);
  const reject = (code, message) => { r.status = 'rejected'; r.batch_issues.push({ code, message }); return r; };
  if (Buffer.byteLength(text) > S.settings.import_max_mb * 1024 * 1024) return reject('E004', `檔案超過 ${S.settings.import_max_mb} MB`);
  let doc;
  try { doc = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { return reject('E001', `不是合法的 JSON：${String(e.message).slice(0, 120)}`); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return reject('E006', '最外層要是一個 JSON 物件');
  if (doc.format !== 'creator-leads' || !/^1\.\d+$/.test(String(doc.format_version || ''))) return reject('E002', `format 要是 creator-leads、format_version 的大版本要是 1（收到 ${doc.format || '—'} ${doc.format_version || '—'}）`);
  const b = doc.batch;
  if (!b || typeof b !== 'object') return reject('E006', '缺少 batch');
  const bad = [];
  if (typeof b.batch_id !== 'string' || !/^[A-Za-z0-9._-]{3,100}$/.test(b.batch_id)) bad.push('batch.batch_id');
  if (typeof b.collector !== 'string' || !/^[a-z0-9-]{2,40}$/.test(b.collector)) bad.push('batch.collector');
  if (typeof b.collector_version !== 'string' || !b.collector_version) bad.push('batch.collector_version');
  if (!isIso(b.generated_at)) bad.push('batch.generated_at');
  if (!Number.isInteger(b.record_count) || b.record_count < 0) bad.push('batch.record_count');
  if (!Array.isArray(doc.records)) bad.push('records');
  r.batch_id = typeof b.batch_id === 'string' ? b.batch_id : null;
  r.collector = typeof b.collector === 'string' ? b.collector : null;
  r.collector_version = typeof b.collector_version === 'string' ? b.collector_version : null;
  r.campaign = typeof b.campaign === 'string' ? b.campaign : null;
  r.record_count = Number.isInteger(b.record_count) ? b.record_count : null;
  r.generated_at = isIso(b.generated_at) ? Date.parse(b.generated_at) : null;
  if (bad.length) return reject('E006', `缺欄位或格式不對：${bad.join('、')}`);
  const recs = doc.records;
  r.summary.total = recs.length;
  if (recs.length > S.settings.import_max_records) return reject('E004', `超過 ${S.settings.import_max_records} 筆（收到 ${recs.length} 筆）`);
  if (b.record_count !== recs.length) return reject('E003', `record_count 寫 ${b.record_count}，實際有 ${recs.length} 筆（檔案可能被截斷）`);
  const prev = S.imports.find((x) => x !== r && x.batch_id === b.batch_id && ['committed', 'committing', 'previewed'].includes(x.status));
  if (prev && prev.hash !== r.hash) return reject('E005', `batch_id ${b.batch_id} 已經用過，但內容不一樣`);
  const replay = prev && prev.hash === r.hash && prev.status === 'committed';
  if (replay) r.batch_issues.push({ code: 'W070', message: '這一批已經匯入過（同一個 batch_id、同樣內容）：每一筆都會是「不變」' });

  const issue = (row, rk, pointer, level, code, message) => r.issues.push({ row, record_key: rk || null, pointer, level, code, message, params: {} });
  const seenKeys = new Set();
  const outcomes = recs.map((rec, i) => ({ row: i + 1, rec, rk: rec && typeof rec.record_key === 'string' ? rec.record_key : null, result: null }));
  // 第一輪：格式
  for (const o of outcomes) {
    const { rec, row } = o;
    const ptr = `/records/${row - 1}`;
    const err = (code, message, p = ptr) => { if (!o.result) { o.result = 'error'; issue(row, o.rk, p, 'error', code, message); } };
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) { err('E011', '這一筆不是物件'); continue; }
    if (!o.rk) { err('E010', '缺少 record_key'); continue; }
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(o.rk)) { err('E011', `record_key 格式不對：${o.rk}`, `${ptr}/record_key`); continue; }
    if (seenKeys.has(o.rk)) { err('E021', `record_key ${o.rk} 在這個檔裡重複`, `${ptr}/record_key`); continue; }
    seenKeys.add(o.rk);
    const minor = rec.kind === 'suspected_minor';
    if (!rec.kind) { err('E010', '缺少 kind', `${ptr}/kind`); continue; }
    if (!['candidate', 'suspected_minor'].includes(rec.kind)) { err('E011', `kind 只能是 candidate 或 suspected_minor：${rec.kind}`, `${ptr}/kind`); continue; }
    if (!Array.isArray(rec.accounts) || !rec.accounts.length) { err('E010', '缺少 accounts（至少一個帳號）', `${ptr}/accounts`); continue; }
    let acctErr = false;
    rec.accounts.forEach((a, j) => {
      if (acctErr) return;
      const ap = `${ptr}/accounts/${j}`;
      if (!a || typeof a !== 'object') { err('E011', '帳號不是物件', ap); acctErr = true; return; }
      if (!a.platform) { err('E010', '帳號缺少 platform', `${ap}/platform`); acctErr = true; return; }
      if (minor) { if (!PLATFORMS.includes(a.platform) || !a.handle) { err(a.handle ? 'E012' : 'E010', '認不出帳號', ap); acctErr = true; } return; }
      if (!PLATFORMS.includes(a.platform)) { err('E012', `平台代碼不在表上：${a.platform}`, `${ap}/platform`); acctErr = true; return; }
      if (a.platform === 'other' && !a.platform_name) { err('E010', 'platform 是 other 時要填 platform_name', `${ap}/platform_name`); acctErr = true; return; }
      if (!a.handle) { err('E010', '帳號缺少 handle', `${ap}/handle`); acctErr = true; return; }
      const handle = String(a.handle).replace(/^@/, '');
      if (/[\s/]/.test(handle)) { err('E013', `帳號名稱不能有空白或 /：${a.handle}`, `${ap}/handle`); acctErr = true; return; }
      if (a.platform === 'x') {
        if (!a.user_id) { err('E010', 'X 帳號缺少 user_id', `${ap}/user_id`); acctErr = true; return; }
        if (!/^\d{1,20}$/.test(String(a.user_id))) { err('E013', `X 的 user_id 要是數字：${a.user_id}`, `${ap}/user_id`); acctErr = true; return; }
        if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) { err('E013', `X 的帳號名稱格式不對：${a.handle}`, `${ap}/handle`); acctErr = true; return; }
      }
      if (!minor && !a.profile_url) { err('E010', '帳號缺少 profile_url', `${ap}/profile_url`); acctErr = true; return; }
      if (!minor && !isUrl(a.profile_url)) { err('E011', `profile_url 不是網址：${String(a.profile_url).slice(0, 60)}`, `${ap}/profile_url`); acctErr = true; }
    });
    if (acctErr) continue;
    if (!rec.collected_at) { err('E010', '缺少 collected_at', `${ptr}/collected_at`); continue; }
    if (!isIso(rec.collected_at) || Date.parse(rec.collected_at) > now + H) { err('E011', `collected_at 格式不對或晚於上傳時間：${rec.collected_at}`, `${ptr}/collected_at`); continue; }
    if (minor) {
      const extraKeys = Object.keys(rec).filter((k) => !REC_KEYS_MINOR.has(k));
      const extraAcct = rec.accounts.some((a) => Object.keys(a).some((k) => !ACC_KEYS_MINOR.has(k)));
      if (extraKeys.length || extraAcct) issue(row, o.rk, ptr, 'warning', 'W041', '疑似未成年的這一筆帶了不准帶的資料：已丟掉，請修蒐集程式');
      continue;
    }
    const unknownKeys = Object.keys(rec).filter((k) => !REC_KEYS.has(k));
    if (unknownKeys.length) issue(row, o.rk, ptr, 'warning', 'W001', `不認得的欄位已放進 extra：${unknownKeys.join('、')}`);
    if (rec.score !== undefined && (typeof rec.score !== 'number' || rec.score < 0 || rec.score > 100)) { err('E011', `score 要在 0～100：${rec.score}`, `${ptr}/score`); continue; }
    if (rec.tier !== undefined && !['A', 'B', 'C'].includes(rec.tier)) { err('E011', `tier 只能是 A、B、C：${rec.tier}`, `${ptr}/tier`); continue; }
    if (rec.language !== undefined && !LANGS.includes(rec.language)) { err('E011', `language 不在表上：${rec.language}`, `${ptr}/language`); continue; }
    if (rec.extra !== undefined && Buffer.byteLength(JSON.stringify(rec.extra)) > 4096) { err('E011', 'extra 超過 4 KB', `${ptr}/extra`); continue; }
    o.contacts = [];
    (Array.isArray(rec.contacts) ? rec.contacts : []).forEach((ct, j) => {
      if (o.result) return;
      const cp = `${ptr}/contacts/${j}`;
      if (!ct || !CH_TYPES.includes(ct.type)) { err('E011', `聯絡方式的 type 不在表上：${ct && ct.type}`, `${cp}/type`); return; }
      if (!ct.value) { err('E010', '聯絡方式缺少 value', `${cp}/value`); return; }
      if (!ct.source_url) { err('E010', '聯絡方式缺少 source_url', `${cp}/source_url`); return; }
      const n = normContact(ct.type, ct.value, ct.label);
      if (!n) { err('E030', `${ct.type} 格式無效：${String(ct.value).slice(0, 80)}`, `${cp}/value`); return; }
      o.contacts.push({ ...n, source: ct.source || 'other', source_url: ct.source_url, for_business: !!ct.for_business });
    });
  }
  // 第二輪：同一個帳號在檔裡出現兩次（留蒐集時間較新的）
  const byAcct = new Map();
  for (const o of outcomes) {
    if (o.result) continue;
    for (const a of o.rec.accounts) {
      const k = accountHash(a.platform, a.user_id, String(a.handle).replace(/^@/, ''));
      const other = byAcct.get(k);
      if (!other) { byAcct.set(k, o); continue; }
      const [older, newer] = Date.parse(other.rec.collected_at) <= Date.parse(o.rec.collected_at) ? [other, o] : [o, other];
      if (!older.result) { older.result = 'error'; issue(older.row, older.rk, `/records/${older.row - 1}`, 'error', 'E020', `同一個帳號在這個檔裡出現兩次（留第 ${newer.row} 筆）`); }
      byAcct.set(k, newer);
    }
  }
  // 第三輪：認人、不再聯絡、疑似未成年
  for (const o of outcomes) {
    if (o.result) continue;
    const { rec, row } = o;
    const ptr = `/records/${row - 1}`;
    const accts = rec.accounts.map((a) => ({ platform: a.platform, platform_name: a.platform_name || null, user_id: a.user_id ? String(a.user_id) : null, handle: String(a.handle).replace(/^@/, '') }));
    const matches = accts.map((a) => findByAccount(a));
    const hit = matches.find(Boolean);
    if (replay) { o.result = 'unchanged'; continue; }
    if (rec.kind === 'suspected_minor') {
      o.result = 'excluded';
      o.minor = { accts, reasons: (rec.minor_reason_codes || []).filter((x) => MINOR.includes(x)), target: hit ? hit.creator.id : null };
      issue(row, o.rk, ptr, 'warning', 'W040', '疑似未成年：已排除，只留帳號的雜湊');
      continue;
    }
    const hashes = [...accts.map((a) => accountHash(a.platform, a.user_id, a.handle)), ...o.contacts.map((ct) => contactHash(ct.type, ct.value))];
    if (hashes.some(suppressedHash)) { o.result = 'skipped'; issue(row, o.rk, ptr, 'warning', 'W030', '命中不再聯絡：整筆略過，沒有存任何資料'); continue; }
    const owners = [...new Set(matches.filter(Boolean).map((m) => m.creator.id))];
    if (owners.length > 1) issue(row, o.rk, `${ptr}/accounts`, 'warning', 'W021', `這一筆的帳號在名單上分屬 ${owners.map((x) => `c-${x}`).join('、')}，都標「疑似重複」`);
    o.dupWith = owners.length > 1 ? owners : [];
    const target = matches[0] ? matches[0].creator : hit ? hit.creator : null;
    o.contactDup = [];
    o.contacts.forEach((ct, j) => {
      const h = contactHash(ct.type, ct.value);
      const owner = S.creators.find((c) => c !== target && c.channels.some((x) => contactHash(x.type, x.value) === h));
      if (owner) { o.contactDup.push(owner.id); issue(row, o.rk, `${ptr}/contacts/${j}`, 'warning', 'W020', `這個聯絡方式已經屬於名單上另一個人（c-${owner.id}），兩邊都標了「疑似重複」`); }
    });
    if (!target) { o.result = 'create'; o.accts = accts; continue; }
    o.target = target.id;
    o.accts = accts;
    const m = matches[0] || hit;
    if (target.last_collected_at && Date.parse(rec.collected_at) < target.last_collected_at) { o.result = 'skipped'; issue(row, o.rk, ptr, 'warning', 'W050', '資料比名單上現有的舊：整筆略過'); continue; }
    if (m.how === 'handle') { o.reviewMatch = true; issue(row, o.rk, `${ptr}/accounts/0`, 'warning', 'W060', `沒有 user_id，靠帳號名稱對上 c-${target.id}：已更新，標「待人工確認」`); }
    if (m.how === 'id' && m.account.handle.toLowerCase() !== accts[0].handle.toLowerCase()) { o.renamed = true; issue(row, o.rk, `${ptr}/accounts/0/handle`, 'warning', 'W010', `帳號改名了：@${m.account.handle} → @${accts[0].handle}`); }
    o.result = o.reviewMatch || o.renamed || !sameCollected(target, rec) ? 'update' : 'unchanged';
  }
  for (const o of outcomes) r.summary[o.result] += 1;
  r.outcomes = outcomes;
  if (recs.length && r.summary.error / recs.length > S.settings.import_error_ratio) {
    r.batch_issues.push({ code: 'E009', message: `錯誤 ${r.summary.error} 筆，超過 ${Math.round(S.settings.import_error_ratio * 100)}%` });
    r.status = 'rejected';
  }
  return r;
}
function findByAccount(a) {
  for (const c of S.creators) {
    for (const acc of c.accounts) {
      if (acc.platform !== a.platform) continue;
      if (a.user_id && acc.user_id && acc.user_id === a.user_id) return { creator: c, account: acc, how: 'id' };
      if (!a.user_id && acc.handle.toLowerCase() === a.handle.toLowerCase()) return { creator: c, account: acc, how: 'handle' };
    }
  }
  return null;
}
function sameCollected(c, rec) {
  const p = rec.accounts[0];
  const acc = primaryAccount(c);
  return !!acc && (p.bio || null) === (acc.bio || null) && (p.followers_count ?? null) === (acc.followers_count ?? null) && (rec.score ?? null) === (c.score ?? null);
}
function applyOutcome(r, o, user) {
  const now = Date.now();
  const rec = o.rec;
  if (o.result === 'excluded') {
    const { accts, reasons, target } = o.minor;
    const c = target ? creatorById(target) : null;
    if (c && !c.suspected_minor) applyMinor(c, null, reasons[0] || 'other_signal', `匯入 ${r.batch_id} 第 ${o.row} 筆標了疑似未成年`, now);
    else if (!c) {
      S.suppressions.push({ key: `s-${sha(`${r.batch_id}:${o.row}`).slice(0, 10)}`, creator_id: null, reasons: ['suspected_minor'], identifiers: accts.map((a) => ({ type: 'account', hash: accountHash(a.platform, a.user_id, a.handle) })), created_at: now, created_by: null, lift: null, lifted: false });
    }
    return;
  }
  if (o.result === 'create') {
    const first = rec.accounts[0];
    const c = blankCreator(nid('creator'), now);
    c.display_name = first.display_name || null;
    c.source = first.platform === 'x' ? 'x_import' : 'other_import';
    c.campaign = r.campaign;
    c.batch_id = r.batch_id;
    fillCollected(c, rec, Date.parse(rec.collected_at));
    c.accounts = rec.accounts.map((a, i) => accountFrom(a, i === 0));
    c.channels = o.contacts.map((ct, i) => ({ id: nid('channel'), type: ct.type, label: ct.label, value: ct.value, source: ct.source, source_url: ct.source_url, for_business: ct.for_business, is_primary: i === 0, status: 'unverified', maybe_expired: !!ct.maybe_expired, last_seen_at: Date.parse(rec.collected_at) }));
    c.possible_duplicate = o.contactDup.length > 0;
    c.history.push({ id: nid('tr'), at: now, from: null, to: 'pending', actor_id: null, reason_code: null, note: null });
    S.creators.push(c);
    r.created_ids.push(c.id);
    for (const id of o.contactDup) { const x = creatorById(id); if (x) x.possible_duplicate = true; }
    return;
  }
  if (o.result === 'update') {
    const c = creatorById(o.target);
    if (!c) return;
    const at = Date.parse(rec.collected_at);
    if (o.renamed) {
      const acc = primaryAccount(c);
      acc.handle_history.unshift({ handle: acc.handle, seen_at: c.last_collected_at || now });
      acc.handle = o.accts[0].handle;
      acc.profile_url = rec.accounts[0].profile_url || acc.profile_url;
    }
    fillCollected(c, rec, at);
    const acc = primaryAccount(c);
    const first = rec.accounts[0];
    for (const k of ['display_name', 'bio', 'followers_count', 'following_count', 'posts_count']) if (first[k] !== undefined) acc[k] = first[k];
    for (const ct of o.contacts) {
      const ex = c.channels.find((x) => x.type === ct.type && x.value === ct.value);
      if (ex) ex.last_seen_at = at;
      else c.channels.push({ id: nid('channel'), type: ct.type, label: ct.label, value: ct.value, source: ct.source, source_url: ct.source_url, for_business: ct.for_business, is_primary: !c.channels.length, status: 'unverified', maybe_expired: !!ct.maybe_expired, last_seen_at: at });
    }
    if (o.reviewMatch) c.needs_review_match = true;
    if (o.contactDup.length || o.dupWith.length) {
      c.possible_duplicate = true;
      for (const id of [...o.contactDup, ...o.dupWith]) { const x = creatorById(id); if (x) x.possible_duplicate = true; }
    }
    touch(c, now);
  }
}
function fillCollected(c, rec, at) {
  if (rec.language) c.language = rec.language;
  if (rec.region_hint) c.region_hint = rec.region_hint;
  if (rec.topics) c.topics = rec.topics.slice(0, 10);
  if (rec.link_pages) c.link_pages = rec.link_pages.slice(0, 10);
  if (rec.tier) c.tier = rec.tier;
  if (rec.score !== undefined) c.score = rec.score;
  if (rec.score_breakdown) c.score_breakdown = rec.score_breakdown;
  if (rec.reason_codes) c.reason_codes = rec.reason_codes;
  if (rec.evidence) c.evidence = rec.evidence.slice(0, 10);
  if (rec.accounts[0].bio) c.bio = rec.accounts[0].bio;
  if (!c.display_name && rec.accounts[0].display_name) c.display_name = rec.accounts[0].display_name;
  c.last_collected_at = at;
}
function accountFrom(a, primary) {
  const handle = String(a.handle).replace(/^@/, '');
  return {
    id: nid('account'), platform: a.platform, platform_name: a.platform_name || null, user_id: a.user_id ? String(a.user_id) : null, handle,
    handle_history: [], profile_url: a.profile_url || profileUrl(a.platform, handle), display_name: a.display_name || null, bio: a.bio || null,
    followers_count: a.followers_count ?? null, following_count: a.following_count ?? null, posts_count: a.posts_count ?? null, is_primary: primary,
  };
}
function applyMinor(c, user, reason, note, at = Date.now()) {
  suppressCreator(c, 'suspected_minor', user ? user.id : null, at);
  const from = c.stage;
  c.stage = 'excluded';
  c.exclude_reason = 'suspected_minor';
  c.history.push({ id: nid('tr'), at, from, to: 'excluded', actor_id: user ? user.id : null, reason_code: reason, note });
  c.suspected_minor = true;
  c.is_dnc = true;
  c.next_follow_up_at = null;
  cancelDrafts(c);
  c.display_name = null;
  c.bio = null;
  c.accounts = [];
  c.channels = [];
  c.topics = [];
  c.link_pages = [];
  c.evidence = [];
  c.score_breakdown = {};
  c.reason_codes = [];
  touch(c, at);
  S.notices.push({ id: nid('notice'), kind: 'minor_marked', creator_id: c.id, detail: { reason, by: user ? user.display_name : null }, created_at: at, resolved: false });
}

// ===== 初始資料 =====
function blankCreator(id, at) {
  return {
    id, display_name: null, stage: 'pending', tier: null, score: null, owner_id: null, language: 'unknown', source: 'manual', campaign: null,
    bio: null, region_hint: null, topics: [], link_pages: [], score_breakdown: {}, reason_codes: [], evidence: [],
    review_status: 'pending', reviewed_by: null, reviewed_at: null, decline_reason: null, exclude_reason: null, cooldown_until: null, notes: '',
    agreed_at: null, handoff_status: 'none', last_collected_at: null, created_at: at, updated_at: at, version: 1,
    next_follow_up_at: null, last_contacted_at: null, last_reply_at: null, possible_duplicate: false, needs_review_match: false,
    is_dnc: false, suspected_minor: false, tag_ids: [], accounts: [], channels: [], history: [], batch_id: null, source_note: null,
  };
}

const OBS = ['最近那張雨夜街景的光影很有味道。', '您畫角色表情的方式很有辨識度。', '看了您的連載，分鏡節奏抓得很好。', '您的攝影色調很一致，很有個人風格。', '直播裡跟觀眾的互動很自然。'];
const REPLY_TEXT = {
  interested: '謝謝您的邀請！我有興趣，想多了解分潤方式和合約內容。',
  question: '請問作品放上去之後，版權還是屬於我嗎？另外抽成是多少？',
  not_now: '謝謝邀請，最近案子比較多，可能過一陣子再說。',
  refuse: '不好意思，我沒有興趣，請不要再寄了。',
  complaint: '我沒有同意你們用我的資料，請立刻停止聯絡。',
  unknown: '收到。',
};

function seedCreator(sp) {
  const now = S.now;
  const created = now - (sp.age ?? 30) * D;
  const c = blankCreator(sp.id, created);
  const plat = sp.platform || 'x';
  const R = rng(sp.id * 97);
  c.display_name = sp.name;
  c.tier = sp.tier || null;
  c.score = sp.score ?? null;
  c.owner_id = sp.owner ?? null;
  c.language = sp.lang || 'zh-Hant';
  c.source = sp.source || (plat === 'x' ? 'x_import' : 'other_import');
  c.source_note = sp.sourceNote || null;
  c.campaign = sp.campaign === undefined ? '2026-12 台灣原創' : sp.campaign;
  c.region_hint = sp.region || 'TW';
  c.topics = sp.topics || [];
  c.link_pages = sp.linkPage ? [`https://lit.link/${sp.handle}`] : [];
  c.notes = sp.notes || '';
  c.last_collected_at = created;
  c.possible_duplicate = !!sp.dup;
  c.needs_review_match = !!sp.reviewMatch;
  c.tag_ids = (sp.tags || []).map((n) => S.tags.find((t) => t.name === n).id);
  c.bio = sp.bio || `${(sp.topics || ['創作'])[0]}｜${c.region_hint === 'TW' ? '台灣' : c.region_hint}｜合作請私訊`;
  if (c.score !== null) {
    const s = c.score;
    c.score_breakdown = { engagement: Math.round(s * 0.32), originality: Math.round(s * 0.28), zh_audience: Math.round(s * 0.2), monetization_signal: Math.round(s * 0.1), scale: Math.round(s * 0.1) };
    c.reason_codes = s >= 80 ? ['has_monetization_link'] : [];
  }
  const uid = sp.uid !== undefined ? sp.uid : plat === 'x' ? String(1400000000 + sp.id * 7919) : null;
  c.accounts.push({
    id: nid('account'), platform: plat, platform_name: null, user_id: uid, handle: sp.handle,
    handle_history: sp.oldHandle ? [{ handle: sp.oldHandle, seen_at: created - 40 * D }] : [], profile_url: profileUrl(plat, sp.handle),
    display_name: sp.name, bio: c.bio, followers_count: sp.followers ?? Math.round(1500 + R() * 60000), following_count: Math.round(80 + R() * 900), posts_count: Math.round(120 + R() * 4000), is_primary: true,
  });
  if (sp.pixiv) c.accounts.push({ id: nid('account'), platform: 'pixiv', platform_name: null, user_id: String(30000000 + sp.id * 131), handle: sp.pixiv, handle_history: [], profile_url: profileUrl('pixiv', String(30000000 + sp.id * 131)), display_name: sp.name, bio: null, followers_count: Math.round(800 + R() * 9000), following_count: null, posts_count: Math.round(40 + R() * 300), is_primary: false });
  c.evidence = c.accounts[0] ? [{ url: `${c.accounts[0].profile_url}${plat === 'x' ? '/status/18' + String(sp.id).padStart(16, '0') : ''}`, note: '近期代表作' }] : [];
  (sp.ch || []).forEach(([type, value, opt = {}], i) => {
    c.channels.push({
      id: nid('channel'), type, label: opt.label || null, value, source: opt.src || (i === 0 ? 'bio' : 'link_page'), source_url: opt.manual ? null : (c.link_pages[0] || c.accounts[0].profile_url),
      for_business: !!opt.biz, is_primary: i === 0, status: opt.status || (sp.ev && sp.ev.some((e) => e[0] === 'send') ? 'active' : 'unverified'), maybe_expired: false, last_seen_at: created,
    });
    if (opt.manual) c.channels[c.channels.length - 1].source = 'manual';
  });
  c.history.push({ id: nid('tr'), at: created, from: null, to: 'pending', actor_id: ['manual', 'referral'].includes(c.source) ? sp.owner || 1 : null, reason_code: null, note: null });
  S.creators.push(c);

  // 事件：照時間順序套用（跟 API 用同一套規則）
  for (const ev of sp.ev || []) {
    const [kind, ago] = ev;
    const at = now - ago * D;
    const actor = c.owner_id || 1;
    if (kind === 'q') {
      c.review_status = 'approved'; c.reviewed_by = ev[2] || actor; c.reviewed_at = at;
      setStage(c, 'qualified', ev[2] || actor, { at });
    } else if (kind === 'send' || kind === 'draft') {
      const opt = ev[2] || {};
      const ch = c.channels[opt.ch || 0];
      const seq = sentOutreach(c).length + 1;
      const kindT = seq === 1 ? 'first' : 'follow_up';
      const tpl = S.templates.find((tp) => tp.is_active && tp.language === (c.language === 'zh-Hans' ? 'zh-Hans' : 'zh-Hant') && tp.kind === kindT && tp.channel === (ch.type === 'email' ? 'email' : 'messaging'))
        || S.templates.find((tp) => tp.is_active && tp.kind === 'first' && tp.channel === (ch.type === 'email' ? 'email' : 'messaging'));
      const d = newDraft(c, ch, userById(actor), { template_id: tpl ? tpl.id : null, language: c.language === 'zh-Hans' ? 'zh-Hans' : 'zh-Hant', at, observation: kind === 'send' ? OBS[sp.id % OBS.length] : undefined });
      if (kind === 'send') markSent(d, userById(actor), ch.type === 'email' ? 'cloudflare' : 'manual', at);
    } else if (kind === 'bounce') {
      const o = sentOutreach(c).pop();
      o.status = 'bounced'; o.delivery = 'bounced';
      const ch = c.channels.find((x) => x.id === o.channel_id);
      if (ch) ch.status = 'bounced';
    } else if (kind === 'reply') {
      const cls = ev[2];
      const opt = ev[3] || {};
      addReply(c, { body: opt.body || REPLY_TEXT[cls], reply_class: cls, class_confirmed: !opt.unconfirmed, source: opt.src || 'manual', channel_id: c.channels[0] ? c.channels[0].id : null, at });
    } else if (kind === 'neg') setStage(c, 'negotiating', actor, { at });
    else if (kind === 'agree') setStage(c, 'agreed', actor, { at, note: ev[2] || '同意加入，先從每月 4 件作品開始。' });
    else if (kind === 'decline') setStage(c, 'declined', actor, { at, reason_code: ev[2] });
    else if (kind === 'dnc') setStage(c, 'do_not_contact', actor, { at, reason_code: ev[2], note: ev[3] });
    else if (kind === 'exclude') setStage(c, 'excluded', ev[3] || actor, { at, reason_code: ev[2] });
    else if (kind === 'minor') applyMinor(c, userById(ev[3] || actor), ev[2], '簡介寫「高二」，先標起來請管理員確認。', at);
    else if (kind === 'fu') c.next_follow_up_at = ev[1] === 'today' ? Math.max(now + M, Math.min(now + 30 * M, dayStart(now) + D - M)) : now + ev[2] * D;
  }
  if (sp.handoff) c.handoff_status = sp.handoff;
  // 初始資料的版本從 1 開始算（畫面看起來比較自然）
  const extra = c.version - 1;
  c.version = 1 + Math.min(extra, 3);
  return c;
}

function seedAll() {
  const now = Date.now();
  S = {
    now, ids: {}, users: [], sessions: new Map(), loginFails: new Map(), creators: [], outreach: [], replies: [], tags: [], templates: [],
    imports: [], suppressions: [], inbox: [], notices: [], audit: [], settings: { ...DEFAULTS }, sending: { paused: false, paused_reason: null, paused_at: null },
    ipBlocked: false, backupAt: now - 3 * D, setupUsed: false, invites: new Map(),
  };
  S.ids.creator = 100;
  S.settings.sender_name = '創作者招募小組';
  S.settings.sender_info = '創作者招募小組・hello@example.net・這是測試資料';

  const U = (id, email, display_name, role, extra = {}) => ({
    id, email, display_name, role, is_active: true, totp_enabled: true, totp_secret: MOCK.totpSecret, locale: 'zh-Hant',
    last_login_at: now - id * 5 * H, created_at: now - (60 - id * 3) * D, pending_invite: false, password: MOCK.password, ...extra,
  });
  S.users = [
    U(1, MOCK.admin, '王小明', 'admin'),
    U(2, MOCK.admin2, '陳怡君', 'admin'),
    U(3, MOCK.recruiter, '李志豪', 'recruiter'),
    U(4, MOCK.recruiter2, '張雅婷', 'recruiter', { locale: 'zh-Hans' }),
    U(5, MOCK.enrollUser, '黃建宏', 'recruiter', { totp_enabled: false, totp_secret: null, last_login_at: null }),
    U(6, 'peishan@example.com', '吳佩珊', 'recruiter', { pending_invite: true, password: null, totp_enabled: false, totp_secret: null, last_login_at: null, created_at: now - 2 * D }),
    U(7, 'kaiwen@example.com', '林凱文', 'recruiter', { is_active: false, last_login_at: now - 35 * D }),
  ];
  S.ids.user = 7;
  S.invites.set(MOCK.inviteToken, 6);
  // 王小明的另一台裝置（「登入中的裝置」那一頁看得到）
  S.sessions.set('seed-iphone', { id: 'ses-iphone', token: 'seed-iphone', user_id: 1, stage: 'full', created_at: now - 2 * D, last_seen_at: now - 3 * H, ip: '203.0.113.24', user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1' });

  S.tags = [
    ['插畫', 'blue'], ['Cosplay', 'pink'], ['優先', 'red'], ['VTuber', 'purple'], ['攝影', 'teal'], ['漫畫', 'orange'], ['轉介', 'green'], ['待追蹤', 'gray'],
  ].map(([name, color], i) => ({ id: i + 1, name, color, kind: 'team' }));
  S.ids.tag = S.tags.length;

  const T = (id, name, language, kind, channel, subject, body, extra = {}) => ({ id, name, language, kind, channel, subject: channel === 'email' ? subject : null, body, version: 1, is_active: true, updated_at: now - (20 - id) * D, ...extra });
  S.templates = [
    T(1, '首訊・Email', 'zh-Hant', 'first', 'email', '{稱呼}您好：想邀請您加入我們的創作者平台',
      '{稱呼}您好：\n\n我是{署名}的{招募員}，在{平台}上看到您的作品 {帳號}。{具體觀察}\n\n我們正在找願意長期合作的原創創作者，平台提供作品販售、會員訂閱與分潤，所有權利都屬於您本人。如果有興趣，回覆這封信就可以，我會再寄詳細說明給您。\n\n{寄件者資訊}\n不想再收到這類邀請：{退訂連結}', { version: 3 }),
    T(2, '跟進・Email', 'zh-Hant', 'follow_up', 'email', 'Re: {稱呼}您好：想邀請您加入我們的創作者平台',
      '{稱呼}您好：\n\n上週寫信給您，想再確認一下您是否看到了。{具體觀察}\n\n如果現在不方便，也歡迎之後再回覆。\n\n{招募員}\n{寄件者資訊}\n不想再收到這類邀請：{退訂連結}'),
    T(3, '首訊・通訊軟體', 'zh-Hant', 'first', 'messaging', null,
      '{稱呼}您好！我是{署名}的{招募員}，在{平台}看到您的作品 {帳號}。{具體觀察}想邀請您加入我們的創作者平台，方便的話我再傳詳細說明給您。\n{寄件者資訊}\n不想再收到：{退訂連結}', { version: 2 }),
    T(4, '跟進・通訊軟體', 'zh-Hant', 'follow_up', 'messaging', null,
      '{稱呼}您好，上次傳的訊息不知道您看到了嗎？{具體觀察}有任何問題都可以直接問我。\n{寄件者資訊}\n不想再收到：{退訂連結}'),
    T(5, '首訊・Email（简体）', 'zh-Hans', 'first', 'email', '{称呼}您好：想邀请您加入我们的创作者平台',
      '{称呼}您好：\n\n我是{署名}的{招募员}，在{平台}上看到您的作品 {账号}。{具体观察}\n\n我们正在找愿意长期合作的原创创作者，平台提供作品销售、会员订阅与分成，所有权利都归您本人所有。如果有兴趣，回复这封信就可以，我会再寄详细说明给您。\n\n{发件人信息}\n不想再收到这类邀请：{退订链接}'),
    T(6, '首訊・通訊軟體（简体）', 'zh-Hans', 'first', 'messaging', null,
      '{称呼}您好！我是{署名}的{招募员}，在{平台}看到您的作品 {账号}。{具体观察}想邀请您加入我们的创作者平台，方便的话我再发详细说明给您。\n{发件人信息}\n不想再收到：{退订链接}'),
    T(7, '首訊・舊版', 'zh-Hant', 'first', 'email', '合作邀請', '{稱呼}您好，想邀請您合作。{具體觀察}\n{寄件者資訊}\n{退訂連結}', { is_active: false }),
    T(8, '跟進・短版（還沒寫完）', 'zh-Hant', 'follow_up', 'messaging', null, '{稱呼}您好，想再跟您確認一下～{寄件者資訊}{連結}', { is_active: false }),
  ];
  S.ids.template = S.templates.length;

  // 名單：手寫的 35 位（各種狀態都有），再加一批匯入的待審
  const specs = [
    { id: 1, name: '鹿野森', handle: 'shikanomori', owner: 3, tier: 'A', score: 88, tags: ['插畫', '優先'], topics: ['插畫', '奇幻'], linkPage: true, age: 20, ch: [['email', 'shikanomori.art@example.com', { biz: true, src: 'link_page' }], ['telegram', '@shikanomori', { src: 'bio' }]], ev: [['q', 12], ['draft', 0.2]], pixiv: 'shikanomori' },
    { id: 2, name: '白貓工作室', handle: 'shironeko_std', owner: 3, tier: 'A', score: 84, tags: ['插畫'], topics: ['插畫'], age: 26, ch: [['email', 'hello@shironeko.example.com', { biz: true }]], ev: [['q', 15], ['send', 6], ['fu', 0, -1]], pixiv: 'shironeko' },
    { id: 3, name: '阿凜', handle: 'arin_draws', owner: 1, tier: 'B', score: 76, tags: ['插畫'], topics: ['插畫', '同人'], age: 22, ch: [['email', 'arin.works@example.com', { biz: true, src: 'link_page' }]], ev: [['q', 14], ['send', 9], ['reply', 0.05, 'interested', { unconfirmed: true, src: 'email' }]] },
    { id: 4, name: '夜雨', handle: 'yau_night', owner: 1, tier: 'A', score: 90, tags: ['插畫', '優先'], topics: ['插畫', '城市'], age: 35, ch: [['email', 'yau.night@example.com', { biz: true }]], ev: [['q', 30], ['send', 20], ['reply', 15, 'interested'], ['neg', 12]] },
    { id: 5, name: '小島日和', handle: 'kojima_biyori', platform: 'instagram', uid: '5120044871', owner: 4, tier: 'A', score: 86, tags: ['攝影'], topics: ['攝影', '旅行'], age: 40, ch: [['email', 'biyori.photo@example.com', { biz: true }]], ev: [['q', 32], ['send', 25], ['reply', 21, 'question'], ['neg', 18], ['agree', 3]], handoff: 'sent' },
    { id: 6, name: 'Momo醬', handle: 'momo_cos', platform: 'instagram', uid: null, owner: 4, tier: 'B', score: 72, tags: ['Cosplay'], topics: ['Cosplay'], age: 18, ch: [['email', 'momo.cos@example.com']], ev: [['q', 12], ['send', 8], ['fu', 0, -3]] },
    { id: 7, name: '墨色', handle: 'sumi_iro', tier: 'B', score: 70, topics: ['書法', '插畫'], age: 6, dup: true, ch: [['email', 'sumi.ink@example.com']] },
    { id: 8, name: '青柚', handle: 'aoyuzu_art', tier: 'B', score: 68, topics: ['插畫'], age: 4, reviewMatch: true, oldHandle: 'aoyuzu', ch: [['telegram', '@aoyuzu']] },
    { id: 9, name: '星屑', handle: 'hoshikuzu_cc', owner: 3, tier: 'C', score: 60, topics: ['插畫'], age: 50, ch: [['email', 'hoshikuzu@example.com']], ev: [['q', 45], ['send', 40], ['reply', 32, 'not_now'], ['decline', 30, 'not_interested']] },
    { id: 10, name: '雲朵', handle: 'kumo_puff', owner: 4, tier: 'B', score: 65, topics: ['插畫'], age: 33, ch: [['email', 'kumo.puff@example.com']], ev: [['q', 28], ['send', 25], ['reply', 22, 'refuse'], ['dnc', 22, 'refused', '對方回信說不要再聯絡。']] },
    { id: 11, name: '（已清除）', handle: 'minor_case', owner: 3, tier: 'B', score: 62, age: 18, ch: [['email', 'student.draws@example.com']], ev: [['minor', 10, 'school_level', 3]] },
    { id: 12, name: '阿哲3D', handle: 'azhe3d', tier: 'C', score: 45, topics: ['3D'], age: 24, ch: [], ev: [['exclude', 20, 'not_target', 2]] },
    { id: 13, name: '貓頭鷹', handle: 'owl_reads', owner: 3, tier: 'B', score: 74, topics: ['漫畫', '讀書'], age: 14, ch: [['telegram', '@owl_reads', { src: 'bio' }]], ev: [['q', 8]] },
    { id: 14, name: '綠洲', handle: 'oasis_vlog', platform: 'youtube', uid: 'UC3k-oasis', owner: 1, tier: 'A', score: 82, tags: ['待追蹤'], topics: ['Vlog', '旅行'], age: 16, ch: [['email', 'oasis.vlog@example.com', { biz: true, src: 'link_page' }]], ev: [['q', 7], ['draft', 1]] },
    { id: 15, name: '柴柴', handle: 'shiba_doodle', owner: 1, tier: 'B', score: 71, topics: ['插畫', '日常'], age: 40, ch: [['email', 'shiba.doodle@example.com']], ev: [['q', 35], ['send', 30], ['send', 25], ['send', 20]] },
    { id: 16, name: '霧島', handle: 'kirishima_ink', owner: 3, tier: 'A', score: 87, tags: ['漫畫'], topics: ['漫畫'], age: 21, ch: [['email', 'kirishima.ink@example.com', { biz: true }]], ev: [['q', 16], ['send', 12], ['reply', 10, 'question']] },
    { id: 17, name: '糖霜', handle: 'frosting_bakes', platform: 'instagram', uid: '6630021187', owner: 4, tier: 'C', score: 58, topics: ['甜點', '攝影'], age: 13, ch: [['email', 'frosting@example.com'], ['line', 'frosting_bakes']], ev: [['q', 10], ['send', 0.2]] },
    { id: 18, name: 'Leo 畫畫', handle: 'leo_paints', tier: 'A', score: 91, topics: ['插畫', '水彩'], age: 3, linkPage: true, ch: [['email', 'leo.paints@example.com', { biz: true, src: 'link_page' }]] },
    { id: 19, name: '蒼', handle: 'sou.bsky.social', platform: 'bluesky', uid: 'did:plc:sou42', tier: 'C', score: 52, topics: ['插畫'], age: 5, ch: [] },
    { id: 20, name: '栗子', handle: 'kuri_chestnut', owner: 1, tier: 'B', score: 69, topics: ['手作'], age: 19, ch: [['email', 'kuri@example.com'], ['telegram', '@kuri_chestnut']], ev: [['q', 12], ['send', 7], ['bounce', 6.5], ['send', 6, { ch: 1 }], ['fu', 0, -2]] },
    { id: 21, name: '洛可可', handle: 'rococo_dress', platform: 'instagram', uid: '7781200345', owner: 3, tier: 'A', score: 85, tags: ['Cosplay', '優先'], topics: ['Cosplay', '服裝'], age: 30, ch: [['email', 'rococo.dress@example.com', { biz: true }]], ev: [['q', 25], ['send', 21], ['reply', 17, 'interested'], ['neg', 9]] },
    { id: 22, name: '河豚', handle: 'fugu_games', platform: 'twitch', uid: '889912', owner: 4, tier: 'B', score: 73, tags: ['VTuber'], topics: ['遊戲', '直播'], age: 17, ch: [['discord', 'fugu_games']], ev: [['q', 13], ['send', 9], ['reply', 4, 'not_now']] },
    { id: 23, name: '南風', handle: 'nanfeng_music', owner: 3, tier: 'B', score: 70, lang: 'zh-Hans', region: 'CN', topics: ['音樂'], age: 9, ch: [['email', 'nanfeng@example.com'], ['wechat', 'nanfeng_music']], ev: [['q', 5]] },
    { id: 24, name: '一顆橘子', handle: 'one_orange', owner: 4, tier: 'C', score: 57, topics: ['插畫'], age: 45, ch: [['email', 'one.orange@example.com']], ev: [['q', 40], ['send', 36], ['reply', 33, 'question'], ['neg', 30], ['decline', 26, 'terms']] },
    { id: 25, name: 'Pixel 熊', handle: 'pixelbear', owner: 1, tier: 'A', score: 89, tags: ['插畫'], topics: ['像素畫'], age: 55, ch: [['email', 'pixelbear@example.com', { biz: true }]], ev: [['q', 50], ['send', 46], ['reply', 44, 'interested'], ['neg', 40], ['agree', 34]], handoff: 'active' },
    { id: 26, name: '晚霞', handle: 'wanxia_photo', platform: 'instagram', uid: '6120098812', owner: 1, tier: 'B', score: 75, tags: ['攝影'], topics: ['攝影'], age: 11, ch: [['email', 'wanxia@example.com'], ['whatsapp', '+886912345678']], ev: [['q', 6], ['send', 0.1]] },
    { id: 27, name: '竹子', handle: 'bamboo_comic', owner: 1, tier: 'B', score: 77, tags: ['漫畫'], topics: ['漫畫', '四格'], age: 15, ch: [['email', 'bamboo.comic@example.com']], ev: [['q', 9], ['send', 5], ['fu', 'today']] },
    { id: 28, name: '秋刀魚', handle: 'sanma_fish', platform: 'threads', uid: null, owner: null, tier: null, score: null, source: 'referral', sourceNote: '張雅婷的朋友介紹（12/1 聚會）', campaign: null, age: 2, ch: [['line', 'sanma_fish', { manual: true }]], notes: '說下個月比較有空。' },
    { id: 29, name: '桃桃', handle: 'taotao_peach', owner: 3, tier: null, score: null, source: 'manual', campaign: null, age: 1, ch: [['email', 'taotao.peach@example.com', { manual: true }]] },
    { id: 30, name: '雪見', handle: 'yukimi_snow', owner: 3, tier: 'B', score: 66, topics: ['插畫'], age: 18, ch: [['email', 'yukimi@example.com']], ev: [['q', 12], ['send', 8], ['reply', 0.25, 'refuse', { unconfirmed: true, src: 'email' }]] },
    { id: 31, name: '小鯨', handle: 'little_whale', owner: 3, tier: 'C', score: 55, topics: ['插畫'], age: 10, ch: [], ev: [['q', 4]] },
    { id: 32, name: '檸檬', handle: 'lemon_sour', owner: 3, tier: 'B', score: 64, topics: ['料理'], age: 38, ch: [['wechat', 'lemon_sour']], ev: [['q', 33], ['send', 28], ['send', 23], ['send', 18]] },
    { id: 33, name: '墨色工作室', handle: 'sumi_studio', platform: 'pixiv', uid: '41022870', tier: 'B', score: 67, topics: ['書法'], age: 5, dup: true, ch: [['email', 'sumi.ink@example.com']] },
    { id: 34, name: '海苔', handle: 'nori_sheet', owner: 1, tier: 'B', score: 71, topics: ['插畫'], age: 12, ch: [['email', 'studio-fail@example.com']], ev: [['q', 3]] },
    { id: 35, name: '霜月', handle: 'shimotsuki_x', owner: 1, tier: 'A', score: 83, tags: ['插畫'], topics: ['插畫', '和風'], age: 9, ch: [['email', 'shimotsuki@example.com', { biz: true, src: 'link_page' }], ['line', 'shimotsuki']], ev: [['q', 2]] },
  ];
  for (const sp of specs) seedCreator(sp);

  // 一批匯入的待審（46 位）：x-collector-20261201-001
  const R = rng(20261201);
  const words = ['橘子', '蘑菇', '海鹽', '芒果', '白熊', '青蛙', '月光', '紙鶴', '烏龍', '布丁', '花椰', '薄荷', '鬆餅', '狸貓', '山茶', '琥珀', '煙火', '夏蟬', '雪糕', '風箏', '燈塔', '蜜柑', '海獺', '羽毛', '星河', '銀杏', '麥穗', '陶土', '雲雀', '珊瑚', '葡萄', '黑糖', '咖哩', '鯨魚', '茉莉', '杏仁', '可可', '松鼠', '櫻桃', '藍莓', '石榴', '紅豆', '抹茶', '湯圓', '飯糰', '蛋捲'];
  const roman = ['orange', 'mushroom', 'seasalt', 'mango', 'polarbear', 'frog', 'moonlight', 'origami', 'oolong', 'pudding', 'broccoli', 'mint', 'pancake', 'tanuki', 'camellia', 'amber', 'fireworks', 'cicada', 'icecream', 'kite', 'lighthouse', 'mikan', 'otter', 'feather', 'galaxy', 'ginkgo', 'wheat', 'clay', 'lark', 'coral', 'grape', 'kokuto', 'curry', 'whale', 'jasmine', 'almond', 'cocoa', 'squirrel', 'cherry', 'blueberry', 'garnet', 'redbean', 'matcha', 'tangyuan', 'onigiri', 'eggroll'];
  const pre = ['', '小', '阿', '', '大'];
  const suf = ['', '醬', '工作室', '畫室', '日記', ' Art', '小舖', ''];
  const topicsPool = [['插畫'], ['漫畫'], ['Cosplay'], ['攝影'], ['插畫', '同人'], ['手作'], ['遊戲', '直播'], ['插畫', '奇幻']];
  const batchAt = now - 2 * D;
  const created = [];
  for (let i = 0; i < words.length; i++) {
    const plat = i % 9 === 4 ? 'instagram' : i % 13 === 7 ? 'pixiv' : 'x';
    const handle = `${roman[i].slice(0, 11)}_${String(10 + Math.floor(R() * 89))}`;
    const id = 41 + i;
    const sp = {
      id, name: `${pre[i % pre.length]}${words[i]}${suf[(i * 3) % suf.length]}`, handle, platform: plat, uid: plat === 'x' ? String(1500000000 + i * 104729) : plat === 'pixiv' ? String(50000000 + i * 37) : null,
      tier: ['A', 'B', 'B', 'C', 'B', 'C'][i % 6], score: Math.round(42 + R() * 52), topics: topicsPool[i % topicsPool.length], age: 2,
      ch: i % 3 === 0 ? [] : i % 3 === 1 ? [['email', `${roman[i]}.${i}@example.com`, { biz: i % 2 === 0 }]] : [['email', `${roman[i]}@example.net`], ['telegram', `@${roman[i]}_${i}`]],
    };
    const c = seedCreator(sp);
    c.batch_id = 'x-collector-20261201-001';
    c.created_at = batchAt + i * 1000;
    c.updated_at = c.created_at;
    c.history[0].at = c.created_at;
    c.last_collected_at = batchAt - 6 * H;
    created.push(c.id);
  }

  // 匯入紀錄
  const issue = (row, code, level, message, pointer) => ({ row, record_key: `r-${String(row).padStart(4, '0')}`, pointer: pointer || `/records/${row - 1}`, level, code, message, params: {} });
  S.imports.push({
    id: 1, batch_id: 'x-collector-20261201-001', mode: 'commit', status: 'committed', filename: 'x-collector-20261201-001.json', collector: 'x-collector', collector_version: '0.5.0',
    campaign: '2026-12 台灣原創', record_count: 52, generated_at: batchAt - 5 * H, created_at: batchAt - 4 * H, uploaded_by: 1,
    summary: { total: 52, create: 46, update: 2, unchanged: 0, skipped: 1, excluded: 1, error: 2 },
    batch_issues: [],
    issues: [
      issue(5, 'W001', 'warning', '不認得的欄位已放進 extra：pinned_tweet'),
      issue(12, 'W010', 'warning', '帳號改名了：@aoyuzu → @aoyuzu_art', '/records/11/accounts/0/handle'),
      issue(19, 'W060', 'warning', '沒有 user_id，靠帳號名稱對上 c-8：已更新，標「待人工確認」', '/records/18/accounts/0'),
      issue(33, 'W030', 'warning', '命中不再聯絡：整筆略過，沒有存任何資料'),
      issue(41, 'W040', 'warning', '疑似未成年：已排除，只留帳號的雜湊'),
      issue(47, 'E030', 'error', 'email 格式無效：biz@@example.com', '/records/46/contacts/0/value'),
      issue(50, 'E013', 'error', 'X 的 user_id 要是數字：12a77', '/records/49/accounts/0/user_id'),
    ],
    outcomes: [], processed: 52, created_ids: created, hash: 'seed-1',
  });
  S.imports.push({
    id: 2, batch_id: 'x-collector-20261128-002', mode: 'dry_run', status: 'rejected', filename: 'x-collector-20261128-002.json', collector: 'x-collector', collector_version: '0.4.2',
    campaign: '2026-12 台灣原創', record_count: 200, generated_at: now - 6 * D, created_at: now - 6 * D + H, uploaded_by: 3,
    summary: { total: 143, create: 0, update: 0, unchanged: 0, skipped: 0, excluded: 0, error: 0 },
    batch_issues: [{ code: 'E003', message: 'record_count 寫 200，實際有 143 筆（檔案可能被截斷）' }], issues: [], outcomes: [], processed: 0, created_ids: [], hash: 'seed-2',
  });
  S.imports.push({
    id: 3, batch_id: 'ig-collector-20261124-001', mode: 'commit', status: 'reverted', filename: 'ig-collector-20261124-001.json', collector: 'ig-collector', collector_version: '0.2.0',
    campaign: '2026-11 試跑', record_count: 5, generated_at: now - 9 * D, created_at: now - 9 * D + 2 * H, uploaded_by: 2,
    summary: { total: 5, create: 5, update: 0, unchanged: 0, skipped: 0, excluded: 0, error: 0 }, batch_issues: [], issues: [], outcomes: [], processed: 5, created_ids: [], hash: 'seed-3',
  });
  S.ids.import = 3;

  // 不再聯絡：有一筆等第二位管理員批准的解除申請（陳怡君提出，所以王小明可以批）
  S.suppressions.push({
    key: 's-manual0001', creator_id: null, reasons: ['manual'], identifiers: [{ type: 'email', hash: contactHash('email', 'again@example.net') }], created_at: now - 15 * D, created_by: 1,
    lift: { id: 901, requested_by: 2, reason: '對方來信說之前是誤按，想再收到合作邀請。', evidence: '12/1 對方從 again@example.net 來信：「之前不小心按到退訂，請再寄給我。」', created_at: now - 1 * D, status: 'pending' }, lifted: false,
  });
  S.suppressions.push({ key: 's-import0041', creator_id: null, reasons: ['suspected_minor'], identifiers: [{ type: 'account', hash: accountHash('x', '1599990041', 'x') }], created_at: batchAt, created_by: null, lift: null, lifted: false });
  S.suppressions.push({ key: 's-optout0007', creator_id: null, reasons: ['optout_link'], identifiers: [{ type: 'email', hash: contactHash('email', 'quiet.reader@example.org') }], created_at: now - 7 * D, created_by: null, lift: null, lifted: false });

  // 收件匣
  S.inbox = [
    { id: 1, received_at: now - 2 * H, from_addr: 'lin.artworks@example.net', subject: 'Re: 想邀請您加入我們的創作者平台', body_text: '您好，我是阿林。朋友轉寄了你們的邀請給我，我也有在畫插畫，可以參加嗎？\n\n作品集：https://example.net/lin', attachment_names: ['portfolio.pdf'], kind: 'reply', status: 'unmatched', matched_creator_id: null },
    { id: 2, received_at: now - 5 * H, from_addr: 'noreply@example.org', subject: '自動回覆：我正在休假', body_text: '我在 12/10 前休假中，回來後會盡快回覆。', attachment_names: [], kind: 'auto_reply', status: 'unmatched', matched_creator_id: null },
    { id: 3, received_at: now - 1 * D, from_addr: 'mailer-daemon@example.com', subject: 'Undelivered Mail Returned to Sender', body_text: 'This is the mail system at host example.com.\n\nI\'m sorry to have to inform you that your message could not be delivered.\n<old.address@example.com>: host not found', attachment_names: [], kind: 'bounce', status: 'unmatched', matched_creator_id: null },
    { id: 4, received_at: now - 0.05 * D, from_addr: 'arin.works@example.com', subject: 'Re: 阿凜您好：想邀請您加入我們的創作者平台', body_text: REPLY_TEXT.interested, attachment_names: [], kind: 'reply', status: 'matched', matched_creator_id: 3 },
    { id: 5, received_at: now - 3 * D, from_addr: 'promo@example.biz', subject: '限時優惠！', body_text: '廣告信。', attachment_names: [], kind: 'other', status: 'dismissed', matched_creator_id: null },
  ];
  S.ids.inbox = 5;

  // 系統通知（minor_marked 那筆在上面 applyMinor 時已經加了）
  S.notices.push({ id: nid('notice'), kind: 'import_minor', creator_id: null, detail: { batch_id: 'x-collector-20261201-001', count: 1 }, created_at: batchAt, resolved: false });
  S.notices.push({ id: nid('notice'), kind: 'optout', creator_id: null, detail: { channel: 'email' }, created_at: now - 7 * D, resolved: false });

  // 稽核：照上面的歷史補一些
  for (const c of S.creators) for (const tr of c.history) if (tr.actor_id) audit(userById(tr.actor_id), 'creator_transition', 'creator', c.id, { from: tr.from, to: tr.to }, tr.reason_code, '203.0.113.10', tr.at);
  for (const o of S.outreach) if (o.status !== 'draft' && o.sent_by) audit(userById(o.sent_by), o.send_method === 'cloudflare' ? 'outreach_sent' : 'outreach_sent', 'outreach', o.id, { creator_id: o.creator_id, sequence_no: o.sequence_no }, null, '203.0.113.10', o.at);
  audit(userById(1), 'import_committed', 'import', 1, { batch_id: 'x-collector-20261201-001', create: 46, update: 2 }, null, '203.0.113.10', batchAt - 3 * H);
  audit(userById(2), 'import_reverted', 'import', 3, { batch_id: 'ig-collector-20261124-001', removed: 5 }, '試跑資料，收回', '198.51.100.7', now - 8 * D);
  audit(userById(1), 'settings_changed', 'settings', null, { sender_name: '創作者招募小組' }, null, '203.0.113.10', now - 20 * D);
  audit(userById(2), 'dnc_lift_requested', 'suppression', null, { key: 's-manual0001' }, '對方來信說之前是誤按', '198.51.100.7', now - 1 * D);
  for (const u of S.users.filter((x) => x.last_login_at)) audit(u, 'login', 'user', u.id, null, null, u.id === 1 ? '203.0.113.10' : '198.51.100.7', u.last_login_at);
  S.audit.sort((a, b) => a.occurred_at - b.occurred_at);
}

// ===== HTTP =====
function send(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}
function sessionOf(req) {
  const m = /(?:^|;\s*)crm_session=([^;]+)/.exec(req.headers.cookie || '');
  return m ? S.sessions.get(m[1]) || null : null;
}
function newSession(req, user, stage, extra = {}) {
  const token = randomBytes(24).toString('hex');
  const s = { id: `ses-${token.slice(0, 8)}`, token, user_id: user.id, stage, created_at: Date.now(), last_seen_at: Date.now(), ip: clientIp(req), user_agent: req.headers['user-agent'] || '', ...extra };
  S.sessions.set(token, s);
  return s;
}
const cookieFor = (s) => `crm_session=${s.token}; HttpOnly; SameSite=Lax; Path=/`;
const clearCookie = 'crm_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
function clientIp(req) { return String(req.socket.remoteAddress || '127.0.0.1').replace(/^::ffff:/, ''); }
function meOut(user, req) {
  const startToday = dayStart();
  const count = (uid) => S.outreach.filter((o) => o.send_method === 'cloudflare' && o.at >= startToday && ['sent', 'bounced', 'sending'].includes(o.status) && (uid ? o.sent_by === uid : true)).length;
  return {
    user: { id: user.id, email: user.email, display_name: user.display_name, role: user.role, locale: user.locale },
    app: {
      env: 'dev', desk_host: req.headers.host || 'localhost', optout_host: `optout.localhost:${PORT_FOR_LINKS}`,
      sender_ready: !!(S.settings.sender_name && S.settings.sender_info), sending_paused: S.sending.paused, paused_reason: S.sending.paused_reason,
      today_me: count(user.id), today_team: count(null), cap_me: S.settings.send_cap_per_user, cap_team: S.settings.send_cap_team,
    },
  };
}
function userOut(u) {
  return { id: u.id, email: u.email, display_name: u.display_name, role: u.role, is_active: u.is_active, totp_enabled: u.totp_enabled, locale: u.locale, last_login_at: u.last_login_at, created_at: u.created_at, pending_invite: u.pending_invite };
}
function page(items, cursor, limit, max = 100) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), max);
  const start = Math.max(Number(cursor) || 0, 0);
  const slice = items.slice(start, start + n);
  return { items: slice, next_cursor: start + n < items.length ? String(start + n) : null };
}
const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const need = (body, field, msg) => { const v = str(body[field]); if (!v) invalid(field, msg || `請填 ${field}`); return v; };
const intId = (v) => { const n = Number(String(v).replace(/^c-/, '')); if (!Number.isInteger(n)) notFound(); return n; };
function getCreator(id) { const c = creatorById(intId(id)); if (!c) notFound(); return c; }
function checkVersion(c, v) { if (v === undefined || v === null) return; if (Number(v) !== c.version) fail(409, 'version_conflict', '別人剛改過，請重新載入'); }

// ===== 名單查詢 =====
function filterCreators(q, user) {
  let list = S.creators.slice();
  const term = str(q.get('q')).toLowerCase();
  if (term) list = list.filter((c) => [c.display_name, c.bio, ...c.accounts.map((a) => a.handle), ...c.accounts.map((a) => a.display_name), ...c.channels.map((ch) => ch.value), `c-${c.id}`].some((x) => x && String(x).toLowerCase().includes(term)));
  const stages = str(q.get('stage')).split(',').filter(Boolean);
  if (stages.length) list = list.filter((c) => stages.includes(c.stage));
  const owner = str(q.get('owner'));
  if (owner === 'me') list = list.filter((c) => c.owner_id === user.id);
  else if (owner === 'none') list = list.filter((c) => !c.owner_id);
  else if (owner) list = list.filter((c) => c.owner_id === Number(owner));
  if (q.get('tier')) list = list.filter((c) => c.tier === q.get('tier'));
  if (q.get('tag')) list = list.filter((c) => c.tag_ids.includes(Number(q.get('tag'))));
  if (q.get('language')) list = list.filter((c) => c.language === q.get('language'));
  if (q.get('channel')) list = list.filter((c) => c.channels.some((ch) => ch.type === q.get('channel')));
  if (q.get('has_channel') === '1') list = list.filter((c) => usableChannels(c).length > 0);
  if (q.get('overdue') === '1') list = list.filter((c) => c.next_follow_up_at && c.next_follow_up_at < Date.now());
  if (q.get('dup') === '1') list = list.filter((c) => c.possible_duplicate);
  if (q.get('review_match') === '1') list = list.filter((c) => c.needs_review_match);
  if (q.get('batch')) list = list.filter((c) => c.batch_id === q.get('batch'));
  if (q.get('reply_class')) list = list.filter((c) => (latestReply(c) || {}).reply_class === q.get('reply_class'));
  if (q.get('source')) list = list.filter((c) => c.source === q.get('source'));
  if (q.get('campaign')) list = list.filter((c) => c.campaign === q.get('campaign'));
  return list;
}
function sortCreators(list, sort) {
  const by = {
    '-score': (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.id - a.id,
    score: (a, b) => (a.score ?? 999) - (b.score ?? 999) || a.id - b.id,
    '-updated_at': (a, b) => b.updated_at - a.updated_at || b.id - a.id,
    updated_at: (a, b) => a.updated_at - b.updated_at || a.id - b.id,
    next_follow_up_at: (a, b) => (a.next_follow_up_at ?? Infinity) - (b.next_follow_up_at ?? Infinity) || a.id - b.id,
  }[sort] || ((a, b) => b.updated_at - a.updated_at || b.id - a.id);
  return list.sort(by);
}
function columnSort(stage) { return stage === 'pending' || stage === 'qualified' ? '-score' : stage === 'contacted' ? 'next_follow_up_at' : '-updated_at'; }

// ===== 首頁 =====
function homeOut(user, q) {
  const now = Date.now();
  const endToday = dayStart(now) + D;
  const mine = S.creators.filter((c) => c.owner_id === user.id);
  const admin = user.role === 'admin';
  const due = mine.filter((c) => c.next_follow_up_at && c.next_follow_up_at < endToday && ['contacted', 'replied'].includes(c.stage));
  const newReplies = mine.filter((c) => repliesOf(c).some((r) => !r.class_confirmed));
  const noResp = mine.filter((c) => c.stage === 'contacted' && !c.next_follow_up_at && sentOutreach(c).length >= 1 + S.settings.max_follow_ups && c.last_contacted_at && c.last_contacted_at < now - S.settings.no_response_days * D);
  let fun = filterCreators(new URLSearchParams({ owner: q.get('owner') || '', source: q.get('source') || '', campaign: q.get('campaign') || '' }), user);
  const reached = Object.fromEntries(ACTIVE.map((s) => [s, 0]));
  const ended = Object.fromEntries(ENDED.map((s) => [s, 0]));
  const current = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const c of fun) {
    const been = new Set([c.stage, ...c.history.map((x) => x.to)]);
    for (const s of ACTIVE) if (been.has(s)) reached[s] += 1;
    for (const s of ENDED) if (been.has(s)) ended[s] += 1;
    current[c.stage] += 1;
  }
  const me = meOut(user, { headers: {} }).app;
  return {
    todo: {
      follow_up_due: due.length,
      overdue: mine.filter((c) => c.next_follow_up_at && c.next_follow_up_at < now).length,
      new_replies: newReplies.length,
      unmatched_mail: admin ? S.inbox.filter((m) => m.status === 'unmatched').length : 0,
      no_response_suggest: noResp.length,
      drafts: S.outreach.filter((o) => o.status === 'draft' && o.created_by === user.id).length,
      lift_requests: admin ? activeSuppressions().filter((s) => s.lift && s.lift.status === 'pending').length : 0,
      duplicates: S.creators.filter((c) => c.possible_duplicate).length,
      review_match: S.creators.filter((c) => c.needs_review_match).length,
      notices: admin ? S.notices.filter((n) => !n.resolved).length : 0,
      backup_age_days: S.backupAt ? Math.floor((now - S.backupAt) / D) : null,
    },
    lists: {
      follow_up: sortCreators(due, 'next_follow_up_at').slice(0, 8).map(summary),
      new_replies: newReplies.sort((a, b) => (b.last_reply_at || 0) - (a.last_reply_at || 0)).slice(0, 8).map(summary),
      no_response: noResp.slice(0, 8).map(summary),
    },
    funnel: { reached, ended, current },
    sending: { paused: S.sending.paused, paused_reason: S.sending.paused_reason, paused_at: S.sending.paused_at, today_me: me.today_me, today_team: me.today_team, cap_me: me.cap_me, cap_team: me.cap_team, sender_ready: me.sender_ready },
  };
}

// ===== 路由表 =====
const routes = [];
const route = (method, pattern, fn, opts = {}) => {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/\{(\w+)\}/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, fn, auth: opts.auth !== false, admin: !!opts.admin });
};

// --- 登入 ---
route('POST', '/api/auth/login', ({ req, body }) => {
  const email = str(body.email).toLowerCase();
  const fails = S.loginFails.get(email) || { n: 0, until: 0 };
  if (fails.until > Date.now()) fail(423, 'locked', '嘗試太多次，帳號暫時鎖住', { retry_after: Math.ceil((fails.until - Date.now()) / 1000) });
  const u = S.users.find((x) => x.email === email);
  if (!u || !u.is_active || !u.password || u.password !== body.password) {
    fails.n += 1;
    if (fails.n >= 5) { fails.until = Date.now() + 5 * M; fails.n = 0; }
    S.loginFails.set(email, fails);
    audit(u || null, 'login_failed', 'user', u ? u.id : null, { email }, null, clientIp(req));
    fail(401, 'bad_credentials', 'Email 或密碼不對');
  }
  S.loginFails.delete(email);
  if (!u.totp_enabled) {
    const secret = newSecret();
    const s = newSession(req, u, 'enroll', { enroll_secret: secret });
    return withHeaders(200, { next: 'enroll', enroll: enrollFor(u, secret) }, { 'Set-Cookie': cookieFor(s) });
  }
  const s = newSession(req, u, 'totp');
  return withHeaders(200, { next: 'totp' }, { 'Set-Cookie': cookieFor(s) });
}, { auth: false });

route('POST', '/api/auth/totp', ({ req, body }) => {
  const s = sessionOf(req);
  if (!s || s.stage !== 'totp') fail(401, 'auth_required', '請先輸入密碼');
  const u = userById(s.user_id);
  if (!totpOk(u.totp_secret, body.code)) fail(401, 'bad_totp', '驗證碼不對或過期');
  s.stage = 'full';
  u.last_login_at = Date.now();
  audit(u, 'login', 'user', u.id, null, null, clientIp(req));
  return { ok: true };
}, { auth: false });

route('POST', '/api/auth/enroll', ({ req, body }) => {
  const s = sessionOf(req);
  if (!s || s.stage !== 'enroll') fail(401, 'auth_required', '請重新登入');
  const u = userById(s.user_id);
  if (!totpOk(s.enroll_secret, body.code)) fail(401, 'bad_totp', '驗證碼不對或過期');
  u.totp_enabled = true;
  u.totp_secret = s.enroll_secret;
  u.pending_invite = false;
  u.last_login_at = Date.now();
  s.stage = 'full';
  audit(u, 'totp_enrolled', 'user', u.id, null, null, clientIp(req));
  return { ok: true };
}, { auth: false });

route('POST', '/api/auth/logout', ({ req }) => {
  const s = sessionOf(req);
  if (s) { S.sessions.delete(s.token); audit(userById(s.user_id), 'logout', 'user', s.user_id, null, null, clientIp(req)); }
  return withHeaders(200, { ok: true }, { 'Set-Cookie': clearCookie });
}, { auth: false });

route('GET', '/api/auth/setup/{token}', ({ params }) => {
  if (decodeURIComponent(params.token) !== MOCK.setupToken || S.setupUsed) fail(404, 'invalid_token', '連結無效或已經用過');
  return { ok: true };
}, { auth: false });

route('POST', '/api/auth/setup', ({ req, body }) => {
  if (str(body.token) !== MOCK.setupToken || S.setupUsed) fail(404, 'invalid_token', '連結無效或已經用過');
  const email = need(body, 'email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('email', 'Email 格式不對');
  if (S.users.some((u) => u.email === email)) invalid('email', '這個 Email 已經有帳號');
  if (String(body.password || '').length < 12) fail(422, 'weak_password', '密碼至少 12 個字');
  const u = { id: nid('user'), email, display_name: need(body, 'display_name'), role: 'admin', is_active: true, totp_enabled: false, totp_secret: null, locale: 'zh-Hant', last_login_at: null, created_at: Date.now(), pending_invite: false, password: body.password };
  S.users.push(u);
  S.setupUsed = true;
  const secret = newSecret();
  const s = newSession(req, u, 'enroll', { enroll_secret: secret });
  audit(u, 'admin_setup', 'user', u.id, null, null, clientIp(req));
  return withHeaders(200, { enroll: enrollFor(u, secret) }, { 'Set-Cookie': cookieFor(s) });
}, { auth: false });

route('GET', '/api/auth/invite/{token}', ({ params }) => {
  const uid = S.invites.get(decodeURIComponent(params.token));
  const u = uid && userById(uid);
  if (!u) fail(404, 'invalid_token', '連結無效或已經用過');
  return { email: u.email, display_name: u.display_name, role: u.role };
}, { auth: false });

route('POST', '/api/auth/invite', ({ req, body }) => {
  const token = str(body.token);
  const uid = S.invites.get(token);
  const u = uid && userById(uid);
  if (!u) fail(404, 'invalid_token', '連結無效或已經用過');
  if (String(body.password || '').length < 12) fail(422, 'weak_password', '密碼至少 12 個字');
  if (str(body.display_name)) u.display_name = str(body.display_name, 100);
  u.password = body.password;
  S.invites.delete(token);
  const secret = newSecret();
  const s = newSession(req, u, 'enroll', { enroll_secret: secret });
  audit(u, 'invite_accepted', 'user', u.id, null, null, clientIp(req));
  return withHeaders(200, { enroll: enrollFor(u, secret) }, { 'Set-Cookie': cookieFor(s) });
}, { auth: false });

// --- 自己 ---
route('GET', '/api/me', ({ user, req }) => meOut(user, req));
route('PATCH', '/api/me', ({ user, req, body }) => {
  if (body.display_name !== undefined) user.display_name = need(body, 'display_name').slice(0, 100);
  if (body.locale !== undefined) { if (!['zh-Hant', 'zh-Hans'].includes(body.locale)) invalid('locale'); user.locale = body.locale; }
  audit(user, 'user_updated', 'user', user.id, { display_name: body.display_name, locale: body.locale }, null, clientIp(req));
  return meOut(user, req);
});
route('POST', '/api/me/password', ({ user, req, body, session }) => {
  if (body.current !== user.password) invalid('current', '目前的密碼不對');
  if (String(body.next || '').length < 12) fail(422, 'weak_password', '密碼至少 12 個字');
  if (!totpOk(user.totp_secret, body.code)) fail(422, 'bad_totp', '驗證碼不對或過期');
  user.password = body.next;
  for (const [k, s] of S.sessions) if (s.user_id === user.id && s !== session) S.sessions.delete(k);
  audit(user, 'password_changed', 'user', user.id, null, null, clientIp(req));
  return { ok: true };
});
route('GET', '/api/me/sessions', ({ user, session }) => ({
  items: [...S.sessions.values()].filter((s) => s.user_id === user.id && s.stage === 'full').sort((a, b) => b.last_seen_at - a.last_seen_at)
    .map((s) => ({ id: s.id, created_at: s.created_at, last_seen_at: s.last_seen_at, ip: s.ip, user_agent: s.user_agent, current: s === session })),
}));
route('POST', '/api/me/sessions/{id}/revoke', ({ user, params, req }) => {
  const s = [...S.sessions.values()].find((x) => x.id === params.id && x.user_id === user.id);
  if (!s) notFound();
  S.sessions.delete(s.token);
  audit(user, 'session_revoked', 'session', null, { session: s.id }, null, clientIp(req));
  return { ok: true };
});

// --- 團隊、標籤 ---
route('GET', '/api/team', () => ({ items: S.users.filter((u) => u.is_active && !u.pending_invite).map((u) => ({ id: u.id, display_name: u.display_name, role: u.role })) }));
const tagOut = (t) => ({ ...t, count: S.creators.filter((c) => c.tag_ids.includes(t.id)).length });
route('GET', '/api/tags', () => ({ items: S.tags.map(tagOut) }));
route('POST', '/api/tags', ({ user, body, req }) => {
  const name = need(body, 'name', '請填標籤名稱').slice(0, 30);
  if (S.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) invalid('name', '已經有同名的標籤');
  const color = TAG_COLORS.includes(body.color) ? body.color : 'gray';
  const t = { id: nid('tag'), name, color, kind: 'team' };
  S.tags.push(t);
  audit(user, 'tag_created', 'tag', t.id, { name, color }, null, clientIp(req));
  return tagOut(t);
});
route('PATCH', '/api/tags/{id}', ({ user, params, body, req }) => {
  const t = tagById(Number(params.id));
  if (!t) notFound();
  if (body.name !== undefined) t.name = need(body, 'name').slice(0, 30);
  if (body.color !== undefined) { if (!TAG_COLORS.includes(body.color)) invalid('color'); t.color = body.color; }
  audit(user, 'tag_updated', 'tag', t.id, body, null, clientIp(req));
  return tagOut(t);
}, { admin: true });
route('DELETE', '/api/tags/{id}', ({ user, params, req }) => {
  const t = tagById(Number(params.id));
  if (!t) notFound();
  S.tags = S.tags.filter((x) => x !== t);
  for (const c of S.creators) c.tag_ids = c.tag_ids.filter((x) => x !== t.id);
  audit(user, 'tag_deleted', 'tag', t.id, { name: t.name }, null, clientIp(req));
  return { ok: true };
}, { admin: true });

// --- 創作者 ---
route('GET', '/api/creators', ({ user, query }) => {
  const list = sortCreators(filterCreators(query, user), str(query.get('sort')));
  const p = page(list, query.get('cursor'), query.get('limit'));
  return { items: p.items.map(summary), next_cursor: p.next_cursor, total: list.length };
});
route('POST', '/api/creators', ({ user, body, req }) => {
  const now = Date.now();
  const source = body.source === 'referral' ? 'referral' : 'manual';
  const accounts = Array.isArray(body.accounts) ? body.accounts : [];
  if (!accounts.length) invalid('accounts', '至少要一個平台帳號');
  const accts = accounts.map((a, i) => {
    if (!a || !PLATFORMS.includes(a.platform)) invalid(`accounts.${i}.platform`, '平台不對');
    const handle = str(a.handle).replace(/^@/, '');
    if (!handle || /[\s/]/.test(handle)) invalid(`accounts.${i}.handle`, '帳號名稱不對');
    if (a.platform === 'other' && !str(a.platform_name)) invalid(`accounts.${i}.platform_name`, '請填平台名稱');
    return { platform: a.platform, platform_name: str(a.platform_name) || null, user_id: str(a.user_id) || null, handle, profile_url: str(a.profile_url) || null };
  });
  for (const a of accts) {
    if (suppressedHash(accountHash(a.platform, a.user_id, a.handle))) fail(422, 'suppressed', '這個帳號在不再聯絡名單上');
    const m = findByAccount(a) || S.creators.map((c) => ({ c, acc: c.accounts.find((x) => x.platform === a.platform && x.handle.toLowerCase() === a.handle.toLowerCase()) })).find((x) => x.acc);
    if (m) fail(409, 'duplicate_account', '名單上已經有這個帳號', { creator_id: (m.creator || m.c).id });
  }
  const contacts = (Array.isArray(body.contacts) ? body.contacts : []).filter((x) => x && str(x.value)).map((ct, i) => {
    const n = normContact(ct.type, ct.value, ct.label);
    if (!n) fail(422, 'invalid_contact', `聯絡方式格式不對：${str(ct.value, 80)}`, { field: `contacts.${i}.value` });
    if (suppressedHash(contactHash(n.type, n.value))) fail(422, 'suppressed', '這個聯絡方式在不再聯絡名單上');
    return n;
  });
  const c = blankCreator(nid('creator'), now);
  c.display_name = str(body.display_name, 100) || null;
  c.source = source;
  c.source_note = str(body.source_note, 500) || null;
  c.language = LANGS.includes(body.language) ? body.language : 'unknown';
  c.notes = str(body.notes, 5000);
  c.owner_id = user.role === 'recruiter' ? user.id : null;
  c.accounts = accts.map((a, i) => accountFrom({ ...a, profile_url: a.profile_url || undefined }, i === 0));
  c.channels = contacts.map((n, i) => ({ id: nid('channel'), type: n.type, label: n.label, value: n.value, source: 'manual', source_url: null, for_business: false, is_primary: i === 0, status: 'unverified', maybe_expired: !!n.maybe_expired, last_seen_at: now }));
  c.history.push({ id: nid('tr'), at: now, from: null, to: 'pending', actor_id: user.id, reason_code: null, note: null });
  S.creators.push(c);
  audit(user, 'creator_created', 'creator', c.id, { source, handle: accts[0].handle }, null, clientIp(req));
  return { creator: detail(c, user) };
});
route('POST', '/api/creators/bulk', ({ user, body, req }) => {
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger);
  if (!ids.length) invalid('ids', '沒有選人');
  const action = body.action;
  if (!['assign_owner', 'add_tag', 'remove_tag', 'dnc'].includes(action)) invalid('action');
  const owner = action === 'assign_owner' ? userById(Number(body.owner_id)) : null;
  if (action === 'assign_owner' && (!owner || !owner.is_active)) invalid('owner_id', '請選負責人');
  const tagId = Number(body.tag_id);
  if ((action === 'add_tag' || action === 'remove_tag') && !tagById(tagId)) invalid('tag_id', '請選標籤');
  if (action === 'dnc' && !body.dry_run) { if (!DNC_MANUAL.includes(body.reason)) invalid('reason', '請選原因'); need(body, 'note', '請寫說明'); }
  const blocked = [];
  const ok = [];
  for (const id of ids) {
    const c = creatorById(id);
    if (!c) { blocked.push({ id, code: 'not_found' }); continue; }
    let code = null;
    if (c.suspected_minor) code = 'minor';
    else if (action === 'assign_owner' && ENDED.includes(c.stage)) code = 'ended';
    else if (action === 'add_tag' && c.tag_ids.includes(tagId)) code = 'already_tagged';
    else if (action === 'remove_tag' && !c.tag_ids.includes(tagId)) code = 'not_tagged';
    else if (action === 'dnc' && c.is_dnc) code = 'already_dnc';
    if (code) blocked.push({ id, code }); else ok.push(c);
  }
  if (!body.dry_run) {
    for (const c of ok) {
      if (action === 'assign_owner') c.owner_id = owner.id;
      if (action === 'add_tag') c.tag_ids.push(tagId);
      if (action === 'remove_tag') c.tag_ids = c.tag_ids.filter((x) => x !== tagId);
      if (action === 'dnc') setStage(c, 'do_not_contact', user.id, { reason_code: body.reason, note: str(body.note) });
      else touch(c);
    }
    audit(user, 'creators_bulk', 'creator', null, { action, ids: ok.map((c) => c.id), owner_id: body.owner_id, tag_id: body.tag_id }, str(body.note) || null, clientIp(req));
  }
  return { affected: ok.length, blocked };
});
route('GET', '/api/creators/{id}', ({ user, params }) => detail(getCreator(params.id), user));
route('PATCH', '/api/creators/{id}', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  checkVersion(c, body.expected_version);
  const changed = {};
  if (body.owner_id !== undefined) {
    if (body.owner_id === null) c.owner_id = null;
    else { const o = userById(Number(body.owner_id)); if (!o || !o.is_active) invalid('owner_id', '負責人不對'); c.owner_id = o.id; }
    changed.owner_id = body.owner_id;
  }
  if (body.notes !== undefined) { c.notes = typeof body.notes === 'string' ? body.notes.slice(0, 5000) : ''; changed.notes = true; }
  if (body.next_follow_up_at !== undefined) {
    if (body.next_follow_up_at !== null && !Number.isFinite(Number(body.next_follow_up_at))) invalid('next_follow_up_at');
    c.next_follow_up_at = body.next_follow_up_at === null ? null : Number(body.next_follow_up_at);
    changed.next_follow_up_at = c.next_follow_up_at;
  }
  if (body.review_status !== undefined) {
    if (!['pending', 'approved', 'rejected'].includes(body.review_status)) invalid('review_status');
    c.review_status = body.review_status;
    c.reviewed_by = body.review_status === 'pending' ? null : user.id;
    c.reviewed_at = body.review_status === 'pending' ? null : Date.now();
    changed.review_status = body.review_status;
  }
  if (body.display_name !== undefined) { c.display_name = str(body.display_name, 100) || null; changed.display_name = c.display_name; }
  touch(c);
  audit(user, 'creator_updated', 'creator', c.id, changed, null, clientIp(req));
  return detail(c, user);
});
route('GET', '/api/creators/{id}/transitions', ({ user, params }) => ({ items: transitionsFor(getCreator(params.id), user) }));
route('POST', '/api/creators/{id}/transition', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  checkVersion(c, body.expected_version);
  if (!STAGES.includes(body.to) || body.to === c.stage) invalid('to', '目標狀態不對');
  if (body.to === 'excluded' && body.reason_code === 'suspected_minor') fail(422, 'guard_failed', '要用「標疑似未成年」', { guards: [], blocked_code: 'use_minor_flow' });
  const tr = transitionsFor(c, user).find((x) => x.to === body.to);
  if (!tr.allowed) fail(422, 'guard_failed', '還不能轉到這個狀態', { guards: tr.guards, blocked_code: tr.blocked_code });
  const guards = tr.guards.map((g) => ({ ...g }));
  const setG = (name, ok) => { const g = guards.find((x) => x.name === name); if (g) g.ok = ok; };
  const codes = tr.needs.includes('decline_reason') ? DECLINE : tr.needs.includes('exclude_reason') ? EXCLUDE : tr.needs.includes('dnc_reason') ? DNC_MANUAL : null;
  if (codes) setG('has_reason', codes.includes(body.reason_code));
  if (tr.needs.includes('note')) setG('has_note', !!str(body.note));
  if (tr.needs.includes('minor_mislabel')) setG('minor_mislabel_confirmed', body.minor_mislabel_confirmed === true);
  let owner = null;
  if (tr.needs.includes('owner')) { owner = userById(Number(body.owner_id)); setG('has_owner', !!(owner && owner.is_active)); }
  const bad = guards.find((g) => !g.ok);
  if (bad) fail(422, 'guard_failed', '還不能轉到這個狀態', { guards, blocked_code: bad.name });
  if (owner) c.owner_id = owner.id;
  if (body.to === 'qualified' && c.review_status === 'pending') { c.review_status = 'approved'; c.reviewed_by = user.id; c.reviewed_at = Date.now(); }
  const from = c.stage;
  if (from === 'excluded' && c.suspected_minor) {
    c.suspected_minor = false;
    c.is_dnc = false;
    for (const s of S.suppressions) if (s.creator_id === c.id && !s.lifted) s.lifted = true;
  }
  setStage(c, body.to, user.id, { reason_code: codes ? body.reason_code : null, note: str(body.note) || null });
  audit(user, 'creator_transition', 'creator', c.id, { from, to: body.to }, body.reason_code || str(body.note) || null, clientIp(req));
  return detail(c, user);
});
route('POST', '/api/creators/{id}/minor', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  if (!MINOR.includes(body.reason_code)) invalid('reason_code', '請選原因');
  const note = need(body, 'note', '請寫說明');
  if (c.suspected_minor) return detail(c, user);
  applyMinor(c, user, body.reason_code, note);
  audit(user, 'minor_marked', 'creator', c.id, { reason_code: body.reason_code }, note, clientIp(req));
  return detail(c, user);
});
route('POST', '/api/creators/{id}/dnc', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  if (!DNC_MANUAL.includes(body.reason)) invalid('reason', '請選原因');
  const note = need(body, 'note', '請寫說明');
  if (c.stage !== 'do_not_contact') setStage(c, 'do_not_contact', user.id, { reason_code: body.reason, note });
  else suppressCreator(c, body.reason, user.id, Date.now());
  audit(user, 'creator_dnc', 'creator', c.id, { reason: body.reason }, note, clientIp(req));
  return detail(c, user);
});
route('POST', '/api/creators/{id}/erase', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  const note = need(body, 'note', '請寫本人要求的紀錄');
  const entry = suppressCreator(c, 'deletion_request', user.id, Date.now());
  entry.creator_id = null;
  for (const s of S.suppressions) if (s.creator_id === c.id) s.creator_id = null;
  S.creators = S.creators.filter((x) => x !== c);
  S.outreach = S.outreach.filter((o) => o.creator_id !== c.id);
  S.replies = S.replies.filter((r) => r.creator_id !== c.id);
  for (const n of S.notices) if (n.creator_id === c.id) n.creator_id = null;
  for (const m of S.inbox) if (m.matched_creator_id === c.id) m.matched_creator_id = null;
  audit(user, 'creator_erased', 'creator', c.id, null, note, clientIp(req));
  return { ok: true };
}, { admin: true });
route('POST', '/api/creators/{id}/channels', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  if (!CH_TYPES.includes(body.type)) invalid('type', '管道類型不對');
  const n = normContact(body.type, body.value, body.label);
  if (!n) fail(422, 'invalid_contact', '聯絡方式格式不對', { field: 'value' });
  if (suppressedHash(contactHash(n.type, n.value))) fail(422, 'suppressed', '這個聯絡方式在不再聯絡名單上');
  if (c.channels.some((x) => x.type === n.type && x.value === n.value)) invalid('value', '已經有這個聯絡方式');
  const primary = body.is_primary === true || !c.channels.length;
  if (primary) for (const x of c.channels) x.is_primary = false;
  c.channels.push({ id: nid('channel'), type: n.type, label: n.label || str(body.label) || null, value: n.value, source: 'manual', source_url: null, for_business: false, is_primary: primary, status: c.is_dnc ? 'suppressed' : 'unverified', maybe_expired: !!n.maybe_expired, last_seen_at: Date.now() });
  touch(c);
  audit(user, 'channel_added', 'creator', c.id, { type: n.type }, null, clientIp(req));
  return detail(c, user);
});
function channelOwner(id) {
  for (const c of S.creators) { const ch = c.channels.find((x) => x.id === id); if (ch) return { c, ch }; }
  return notFound();
}
route('PATCH', '/api/channels/{id}', ({ user, params, body, req }) => {
  const { c, ch } = channelOwner(Number(params.id));
  if (body.status !== undefined) {
    if (!['active', 'invalid'].includes(body.status)) invalid('status');
    if (ch.status === 'suppressed' || ch.status === 'opted_out') fail(422, 'suppressed', '這個聯絡方式在不再聯絡名單上');
    ch.status = body.status;
  }
  if (body.is_primary === true) for (const x of c.channels) x.is_primary = x === ch;
  touch(c);
  audit(user, 'channel_updated', 'creator', c.id, { channel: ch.id, ...body }, null, clientIp(req));
  return detail(c, user);
});
route('DELETE', '/api/channels/{id}', ({ user, params, req }) => {
  const { c, ch } = channelOwner(Number(params.id));
  c.channels = c.channels.filter((x) => x !== ch);
  if (ch.is_primary && c.channels[0]) c.channels[0].is_primary = true;
  touch(c);
  audit(user, 'channel_deleted', 'creator', c.id, { channel: ch.id, type: ch.type }, null, clientIp(req));
  return detail(c, user);
});
route('POST', '/api/creators/{id}/tags', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  const t = tagById(Number(body.tag_id));
  if (!t) invalid('tag_id', '標籤不存在');
  if (!c.tag_ids.includes(t.id)) c.tag_ids.push(t.id);
  touch(c);
  audit(user, 'creator_updated', 'creator', c.id, { tag: t.name }, null, clientIp(req));
  return detail(c, user);
});
route('DELETE', '/api/creators/{id}/tags/{tag}', ({ user, params, req }) => {
  const c = getCreator(params.id);
  const tid = Number(params.tag);
  c.tag_ids = c.tag_ids.filter((x) => x !== tid);
  touch(c);
  audit(user, 'creator_updated', 'creator', c.id, { tag: (tagById(tid) || {}).name }, null, clientIp(req));
  return detail(c, user);
});

// --- 看板 ---
route('GET', '/api/board', ({ user, query }) => {
  const base = filterCreators(new URLSearchParams({ owner: query.get('owner') || '', tag: query.get('tag') || '', tier: query.get('tier') || '' }), user);
  return {
    columns: STAGES.map((stage) => {
      const list = sortCreators(base.filter((c) => c.stage === stage), columnSort(stage));
      const p = page(list, 0, 50);
      return { stage, count: list.length, items: p.items.map(summary), next_cursor: p.next_cursor };
    }),
  };
});
route('GET', '/api/board/{stage}', ({ user, params, query }) => {
  if (!STAGES.includes(params.stage)) notFound();
  const base = filterCreators(new URLSearchParams({ owner: query.get('owner') || '', tag: query.get('tag') || '', tier: query.get('tier') || '' }), user);
  const list = sortCreators(base.filter((c) => c.stage === params.stage), columnSort(params.stage));
  const p = page(list, query.get('cursor'), 50);
  return { items: p.items.map(summary), next_cursor: p.next_cursor };
});

// --- 模板與外聯 ---
route('GET', '/api/templates', () => ({ items: S.templates.slice().sort((a, b) => a.id - b.id).map(templateOut), placeholders: PH.map((p) => ({ ...p })) }));
function templateFields(body, t) {
  const out = {};
  if (body.name !== undefined) out.name = need(body, 'name', '請填模板名稱').slice(0, 60);
  if (body.language !== undefined) { if (!['zh-Hant', 'zh-Hans'].includes(body.language)) invalid('language'); out.language = body.language; }
  if (body.kind !== undefined) { if (!['first', 'follow_up'].includes(body.kind)) invalid('kind'); out.kind = body.kind; }
  if (body.channel !== undefined) { if (!['email', 'messaging'].includes(body.channel)) invalid('channel'); out.channel = body.channel; }
  if (body.subject !== undefined) out.subject = typeof body.subject === 'string' ? body.subject.slice(0, 200) : null;
  if (body.body !== undefined) out.body = typeof body.body === 'string' ? body.body.slice(0, 5000) : '';
  if (body.is_active !== undefined) out.is_active = body.is_active === true;
  const next = { ...(t || { is_active: true }), ...out };
  if (!next.body || !String(next.body).trim()) invalid('body', '請寫內容');
  if (next.channel === 'email' && !str(next.subject)) invalid('subject', 'Email 模板要有主旨');
  const ck = checkTemplate(next.subject, next.body, next.channel);
  if (!ck.ok) fail(422, 'template_invalid', '模板有缺少或打錯的占位符', { missing: ck.missing, unknown: ck.unknown });
  return out;
}
route('POST', '/api/templates', ({ user, body, req }) => {
  for (const k of ['name', 'language', 'kind', 'channel', 'body']) if (body[k] === undefined) invalid(k, `請填 ${k}`);
  const out = templateFields(body, null);
  const t = { id: nid('template'), name: out.name, language: out.language, kind: out.kind, channel: out.channel, subject: out.channel === 'email' ? out.subject || '' : null, body: out.body, version: 1, is_active: out.is_active !== false, updated_at: Date.now() };
  S.templates.push(t);
  audit(user, 'template_created', 'template', t.id, { name: t.name }, null, clientIp(req));
  return templateOut(t);
}, { admin: true });
route('PATCH', '/api/templates/{id}', ({ user, params, body, req }) => {
  const t = S.templates.find((x) => x.id === Number(params.id));
  if (!t) notFound();
  const out = templateFields(body, t);
  const contentChanged = ['subject', 'body', 'language', 'kind', 'channel'].some((k) => out[k] !== undefined && out[k] !== t[k]);
  Object.assign(t, out);
  if (t.channel !== 'email') t.subject = null;
  if (contentChanged) t.version += 1;
  t.updated_at = Date.now();
  audit(user, 'template_updated', 'template', t.id, Object.keys(out), null, clientIp(req));
  return templateOut(t);
}, { admin: true });

function getDraft(id) { const d = S.outreach.find((o) => o.id === Number(id)); if (!d) notFound(); return d; }
route('POST', '/api/creators/{id}/outreach', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  const ch = c.channels.find((x) => x.id === Number(body.channel_id));
  if (!ch) invalid('channel_id', '請選聯絡管道');
  const tplId = body.template_id ? Number(body.template_id) : null;
  if (tplId) {
    const tp = S.templates.find((x) => x.id === tplId);
    if (!tp || !tp.is_active) invalid('template_id', '模板不存在或已停用');
  }
  const d = newDraft(c, ch, user, { template_id: tplId, language: ['zh-Hant', 'zh-Hans'].includes(body.language) ? body.language : 'zh-Hant' });
  audit(user, 'outreach_drafted', 'outreach', d.id, { creator_id: c.id, channel: ch.type, template_id: tplId }, null, clientIp(req));
  return draftOut(d);
});
route('GET', '/api/outreach/{id}', ({ params }) => draftOut(getDraft(params.id)));
route('PATCH', '/api/outreach/{id}', ({ user, params, body, req }) => {
  const d = getDraft(params.id);
  if (d.status !== 'draft') invalid('status', '只有草稿能改');
  if (body.subject !== undefined && d.channel_type === 'email') d.subject = String(body.subject || '').slice(0, 200);
  if (body.body !== undefined) d.body = String(body.body || '').slice(0, 10000);
  audit(user, 'outreach_drafted', 'outreach', d.id, null, null, clientIp(req));
  return draftOut(d);
});
function sendCommon(user, d, method) {
  if (d.status !== 'draft') invalid('status', '這一則已經不是草稿');
  const ck = draftCheck(d);
  if (!ck.ok) fail(422, 'send_blocked', '寄前檢查沒過', { items: ck.items.filter((i) => !i.ok) });
  return creatorById(d.creator_id);
}
route('POST', '/api/outreach/{id}/send', ({ user, params, req }) => {
  const d = getDraft(params.id);
  if (d.channel_type !== 'email') invalid('channel', '只有 email 能由 CRM 寄出');
  const c = sendCommon(user, d, 'cloudflare');
  if (/fail/i.test(d.channel_value)) {
    d.error = 'Cloudflare 回應 550：收件信箱不存在（假後端模擬）';
    fail(502, 'send_failed', '寄送失敗', { detail: '550 mailbox unavailable' });
  }
  markSent(d, user, 'cloudflare');
  audit(user, 'outreach_sent', 'outreach', d.id, { creator_id: c.id, sequence_no: d.sequence_no }, null, clientIp(req));
  return { ok: true, creator: detail(c, user) };
});
route('POST', '/api/outreach/{id}/mark-sent', ({ user, params, req }) => {
  const d = getDraft(params.id);
  const c = sendCommon(user, d, 'manual');
  markSent(d, user, 'manual');
  audit(user, 'outreach_sent', 'outreach', d.id, { creator_id: c.id, sequence_no: d.sequence_no }, null, clientIp(req));
  return { ok: true, creator: detail(c, user) };
});
route('POST', '/api/outreach/{id}/cancel', ({ user, params, req }) => {
  const d = getDraft(params.id);
  if (d.status !== 'draft') invalid('status', '只有草稿能取消');
  d.status = 'cancelled';
  audit(user, 'outreach_cancelled', 'outreach', d.id, { creator_id: d.creator_id }, null, clientIp(req));
  return { ok: true };
});
route('POST', '/api/outreach/{id}/bounced', ({ user, params, body, req }) => {
  const d = getDraft(params.id);
  if (!['sent', 'sending'].includes(d.status)) invalid('status', '只有已寄出的能標退信');
  const c = creatorById(d.creator_id);
  d.status = 'bounced';
  d.delivery = 'bounced';
  const ch = c.channels.find((x) => x.id === d.channel_id);
  if (ch) ch.status = 'bounced';
  touch(c);
  audit(user, 'outreach_bounced', 'outreach', d.id, { creator_id: c.id }, str(body.note) || null, clientIp(req));
  checkAutoPause();
  return { ok: true, creator: detail(c, user) };
});
route('GET', '/api/workbench', ({ user, query }) => {
  const mode = query.get('mode') === 'follow_up' ? 'follow_up' : 'new';
  const all = query.get('owner') === 'all';
  const endToday = dayStart() + D;
  let list = S.creators.filter((c) => (all ? true : c.owner_id === user.id) && !c.is_dnc && !c.suspected_minor);
  if (mode === 'new') list = sortCreators(list.filter((c) => c.stage === 'qualified' && !c.last_contacted_at), '-score');
  else list = sortCreators(list.filter((c) => c.next_follow_up_at && c.next_follow_up_at < endToday && ['contacted', 'replied'].includes(c.stage)), 'next_follow_up_at');
  return { items: list.slice(0, 50).map((c) => ({ ...summary(c), channels: c.channels.map(channelOut) })) };
});

// --- 回覆與收件匣 ---
route('POST', '/api/creators/{id}/replies', ({ user, params, body, req }) => {
  const c = getCreator(params.id);
  const text = need(body, 'body', '請貼上回覆內容');
  if (!REPLY.includes(body.reply_class)) invalid('reply_class', '分類不對');
  const at = body.received_at ? Number(body.received_at) : Date.now();
  if (!Number.isFinite(at) || at > Date.now() + 5 * M) invalid('received_at', '時間不對');
  const r = addReply(c, { body: text.slice(0, 10000), reply_class: body.reply_class, class_confirmed: body.reply_class !== 'unknown', source: 'manual', channel_id: body.channel_id ? Number(body.channel_id) : null, at });
  audit(user, 'reply_added', 'reply', r.id, { creator_id: c.id, reply_class: r.reply_class }, null, clientIp(req));
  return detail(c, user);
});
route('PATCH', '/api/replies/{id}', ({ user, params, body, req }) => {
  const r = S.replies.find((x) => x.id === Number(params.id));
  if (!r) notFound();
  if (!REPLY.includes(body.reply_class)) invalid('reply_class', '分類不對');
  const c = creatorById(r.creator_id);
  const wasComplaint = r.reply_class === 'complaint' && r.class_confirmed;
  r.reply_class = body.reply_class;
  r.class_confirmed = body.confirm !== false;
  touch(c);
  if (r.reply_class === 'complaint' && r.class_confirmed && !wasComplaint) onComplaint(c);
  audit(user, 'reply_classified', 'reply', r.id, { creator_id: c.id, reply_class: r.reply_class }, null, clientIp(req));
  return detail(c, user);
});
route('GET', '/api/inbox', ({ query }) => {
  const all = query.get('status') === 'all';
  return { items: S.inbox.filter((m) => all || m.status === 'unmatched').sort((a, b) => b.received_at - a.received_at).map((m) => ({ ...m })) };
}, { admin: true });
route('POST', '/api/inbox/{id}/assign', ({ user, params, body, req }) => {
  const m = S.inbox.find((x) => x.id === Number(params.id));
  if (!m) notFound();
  const c = creatorById(Number(body.creator_id));
  if (!c) invalid('creator_id', '找不到這位創作者');
  m.status = 'matched';
  m.matched_creator_id = c.id;
  if (m.kind === 'reply') addReply(c, { body: m.body_text, reply_class: 'unknown', class_confirmed: false, source: 'email', channel_id: (c.channels.find((x) => x.type === 'email') || {}).id || null, at: m.received_at });
  audit(user, 'inbox_assigned', 'inbound_mail', m.id, { creator_id: c.id }, null, clientIp(req));
  return { ok: true };
}, { admin: true });
route('POST', '/api/inbox/{id}/dismiss', ({ user, params, req }) => {
  const m = S.inbox.find((x) => x.id === Number(params.id));
  if (!m) notFound();
  m.status = 'dismissed';
  audit(user, 'inbox_dismissed', 'inbound_mail', m.id, null, null, clientIp(req));
  return { ok: true };
}, { admin: true });

// --- 匯入 ---
route('POST', '/api/imports', ({ user, raw, req }) => {
  let filename = String(req.headers['x-file-name'] || '');
  try { filename = decodeURIComponent(filename); } catch { /* 原樣 */ }
  const r = analyzeImport(raw, filename.slice(0, 200) || null, user);
  audit(user, 'import_previewed', 'import', r.id, { batch_id: r.batch_id, status: r.status }, null, clientIp(req));
  return importOut(r);
});
route('GET', '/api/imports', () => ({ items: S.imports.slice().sort((a, b) => b.created_at - a.created_at).map((r) => importOut(r, false)) }));
route('GET', '/api/imports/{id}', ({ params }) => {
  const r = S.imports.find((x) => x.id === Number(params.id));
  if (!r) notFound();
  return importOut(r);
});
route('POST', '/api/imports/{id}/commit', ({ user, params, req }) => {
  const r = S.imports.find((x) => x.id === Number(params.id));
  if (!r) notFound();
  if (!['previewed', 'committing'].includes(r.status)) invalid('status', '這一批不能提交');
  if (r.status === 'previewed') { r.status = 'committing'; r.mode = 'commit'; r.processed = 0; }
  const total = r.outcomes.length;
  const chunk = Math.max(2, Math.ceil(total / 5));
  const end = Math.min(total, r.processed + chunk);
  for (let i = r.processed; i < end; i++) applyOutcome(r, r.outcomes[i], user);
  r.processed = end;
  const done = r.processed >= total;
  if (done) {
    r.status = 'committed';
    const minors = r.outcomes.filter((o) => o.result === 'excluded').length;
    if (minors) S.notices.push({ id: nid('notice'), kind: 'import_minor', creator_id: null, detail: { batch_id: r.batch_id, count: minors }, created_at: Date.now(), resolved: false });
    audit(user, 'import_committed', 'import', r.id, { batch_id: r.batch_id, create: r.summary.create, update: r.summary.update }, null, clientIp(req));
  }
  return { done, processed: r.processed, report: importOut(r) };
});
route('POST', '/api/imports/{id}/revert', ({ user, params, req }) => {
  const r = S.imports.find((x) => x.id === Number(params.id));
  if (!r) notFound();
  if (r.status !== 'committed') invalid('status', '只有已匯入的能收回');
  const gone = S.creators.filter((c) => r.created_ids.includes(c.id) && c.stage === 'pending' && c.version === 1 && !c.owner_id);
  const ids = new Set(gone.map((c) => c.id));
  S.creators = S.creators.filter((c) => !ids.has(c.id));
  S.outreach = S.outreach.filter((o) => !ids.has(o.creator_id));
  S.replies = S.replies.filter((x) => !ids.has(x.creator_id));
  r.status = 'reverted';
  audit(user, 'import_reverted', 'import', r.id, { batch_id: r.batch_id, removed: gone.length }, null, clientIp(req));
  return importOut(r);
});

// --- 不再聯絡 ---
function suppressionOut(s) {
  const c = s.creator_id ? creatorById(s.creator_id) : null;
  const types = [...new Set(s.identifiers.map((i) => i.type))];
  return {
    key: s.key, creator_id: c ? c.id : null, creator_ref: c ? `c-${c.id}` : null, display_name: c ? c.display_name : null,
    reasons: s.reasons.slice(), identifier_types: types, count: s.identifiers.length, created_at: s.created_at, created_by_name: userName(s.created_by),
    lift_request: s.lift ? { id: s.lift.id, requested_by: s.lift.requested_by, requested_by_name: userName(s.lift.requested_by), reason: s.lift.reason, evidence: s.lift.evidence, created_at: s.lift.created_at, status: s.lift.status } : null,
  };
}
route('GET', '/api/suppressions', ({ query }) => {
  const list = activeSuppressions().sort((a, b) => b.created_at - a.created_at);
  const p = page(list, query.get('cursor'), 30);
  return { items: p.items.map(suppressionOut), next_cursor: p.next_cursor };
});
route('POST', '/api/suppressions', ({ user, body, req }) => {
  const now = Date.now();
  const reason = DNC_MANUAL.includes(body.reason) ? body.reason : invalid('reason', '請選原因');
  const note = need(body, 'note', '請寫說明');
  let ident;
  let found = null;
  if (body.type === 'account') {
    if (!PLATFORMS.includes(body.platform)) invalid('platform', '請選平台');
    const handle = need(body, 'value', '請填帳號名稱').replace(/^@/, '');
    const uid = str(body.user_id) || null;
    ident = { type: 'account', hash: accountHash(body.platform, uid, handle) };
    const m = findByAccount({ platform: body.platform, user_id: uid, handle }) || findByAccount({ platform: body.platform, user_id: null, handle });
    found = m ? m.creator : null;
  } else {
    if (!CH_TYPES.includes(body.type)) invalid('type', '種類不對');
    const n = normContact(body.type, body.value, body.label);
    if (!n) fail(422, 'invalid_contact', '聯絡方式格式不對', { field: 'value' });
    ident = { type: n.type, hash: contactHash(n.type, n.value) };
    found = S.creators.find((c) => c.channels.some((ch) => contactHash(ch.type, ch.value) === ident.hash)) || null;
  }
  if (found) {
    if (found.stage !== 'do_not_contact') setStage(found, 'do_not_contact', user.id, { reason_code: reason, note, at: now });
    const e = suppressCreator(found, reason, user.id, now);
    if (!e.identifiers.some((i) => i.hash === ident.hash)) e.identifiers.push(ident);
  } else if (!suppressedHash(ident.hash)) {
    S.suppressions.push({ key: `s-${sha(`${ident.hash}:${now}`).slice(0, 10)}`, creator_id: null, reasons: [reason], identifiers: [ident], created_at: now, created_by: user.id, lift: null, lifted: false });
  }
  audit(user, 'suppression_added', 'suppression', null, { type: body.type, creator_id: found ? found.id : null }, note, clientIp(req));
  return { ok: true, creator_id: found ? found.id : null };
});
function liftNow(s, at = Date.now()) {
  s.lifted = true;
  const c = s.creator_id ? creatorById(s.creator_id) : null;
  if (c) {
    c.is_dnc = false;
    c.suspected_minor = false;
    for (const ch of c.channels) if (ch.status === 'suppressed') ch.status = 'unverified';
    if (c.stage !== 'pending') setStage(c, 'pending', null, { at, note: '解除不再聯絡，回到待審' });
  }
}
route('POST', '/api/suppressions/lift', ({ user, body, req }) => {
  const s = activeSuppressions().find((x) => x.key === body.key);
  if (!s) notFound();
  if (s.lift && s.lift.status === 'pending') invalid('key', '已經有一筆待批准的申請');
  const reason = need(body, 'reason', '請寫原因');
  const evidence = need(body, 'evidence', '請寫本人書面要求的紀錄');
  s.lift = { id: nid('lift'), requested_by: user.id, reason, evidence, created_at: Date.now(), status: 'pending' };
  audit(user, 'dnc_lift_requested', 'suppression', null, { key: s.key }, reason, clientIp(req));
  if (!S.settings.dnc_lift_second_admin) { s.lift.status = 'lifted'; liftNow(s); return { request_id: s.lift.id, status: 'lifted' }; }
  return { request_id: s.lift.id, status: 'pending' };
}, { admin: true });
route('POST', '/api/suppressions/lift/{id}/approve', ({ user, params, req }) => {
  const s = S.suppressions.find((x) => x.lift && x.lift.id === Number(params.id));
  if (!s || s.lift.status !== 'pending') notFound();
  if (s.lift.requested_by === user.id) fail(403, 'same_admin', '要由另一位管理員確認');
  s.lift.status = 'lifted';
  liftNow(s);
  audit(user, 'dnc_lifted', 'suppression', null, { key: s.key }, null, clientIp(req));
  return { ok: true };
}, { admin: true });
route('POST', '/api/suppressions/lift/{id}/reject', ({ user, params, req }) => {
  const s = S.suppressions.find((x) => x.lift && x.lift.id === Number(params.id));
  if (!s || s.lift.status !== 'pending') notFound();
  s.lift.status = 'rejected';
  audit(user, 'dnc_lift_rejected', 'suppression', null, { key: s.key }, null, clientIp(req));
  return { ok: true };
}, { admin: true });

// --- 首頁、通知、設定、寄送 ---
route('GET', '/api/home', ({ user, query }) => homeOut(user, query));
route('GET', '/api/notices', () => ({
  items: S.notices.filter((n) => !n.resolved).sort((a, b) => b.created_at - a.created_at)
    .map((n) => ({ id: n.id, kind: n.kind, creator_id: n.creator_id, creator_ref: n.creator_id ? `c-${n.creator_id}` : null, detail: n.detail, created_at: n.created_at })),
}), { admin: true });
route('POST', '/api/notices/{id}/resolve', ({ user, params, req }) => {
  const n = S.notices.find((x) => x.id === Number(params.id));
  if (!n) notFound();
  n.resolved = true;
  audit(user, 'notice_resolved', 'notice', n.id, { kind: n.kind }, null, clientIp(req));
  return { ok: true };
}, { admin: true });
route('GET', '/api/settings', () => ({ values: { ...S.settings }, defaults: { ...DEFAULTS } }), { admin: true });
route('PATCH', '/api/settings', ({ user, body, req }) => {
  const next = { ...S.settings };
  for (const [k, v] of Object.entries(body || {})) {
    if (!(k in DEFAULTS)) invalid(k, `不認得的設定：${k}`);
    const def = DEFAULTS[k];
    if (typeof def === 'boolean') { if (typeof v !== 'boolean') invalid(k); next[k] = v; }
    else if (typeof def === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) invalid(k, '要是 0 以上的數字');
      if (k === 'import_error_ratio' && n > 1) invalid(k, '要在 0～1 之間');
      if (k !== 'import_error_ratio' && !Number.isInteger(n)) invalid(k, '要是整數');
      next[k] = n;
    } else {
      const s = typeof v === 'string' ? v.trim() : '';
      if (k === 'sender_address' && !/^[^\s@]+@([a-z0-9-]+\.)*example\.net$/i.test(s)) invalid(k, '寄件地址要在 example.net 底下');
      next[k] = s;
    }
  }
  S.settings = next;
  audit(user, 'settings_changed', 'settings', null, body, null, clientIp(req));
  return { values: { ...S.settings }, defaults: { ...DEFAULTS } };
}, { admin: true });
route('POST', '/api/sending/pause', ({ user, body, req }) => {
  const reason = need(body, 'reason', '請寫原因');
  S.sending = { paused: true, paused_reason: reason, paused_at: Date.now() };
  audit(user, 'sending_paused', 'settings', null, null, reason, clientIp(req));
  return { ok: true };
}, { admin: true });
route('POST', '/api/sending/resume', ({ user, body, req }) => {
  const note = need(body, 'note', '請寫確認過什麼');
  S.sending = { paused: false, paused_reason: null, paused_at: null };
  audit(user, 'sending_resumed', 'settings', null, null, note, clientIp(req));
  return { ok: true };
}, { admin: true });

// --- 使用者 ---
route('GET', '/api/users', () => ({ items: S.users.map(userOut) }), { admin: true });
function inviteUrl(req, token) { return `http://${req.headers.host || `localhost:${PORT_FOR_LINKS}`}/#/invite/${token}`; }
route('POST', '/api/users', ({ user, body, req }) => {
  const email = need(body, 'email', '請填 Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('email', 'Email 格式不對');
  if (S.users.some((u) => u.email === email)) invalid('email', '這個 Email 已經有帳號');
  if (!['admin', 'recruiter'].includes(body.role)) invalid('role', '角色不對');
  const u = { id: nid('user'), email, display_name: need(body, 'display_name', '請填名稱').slice(0, 100), role: body.role, is_active: true, totp_enabled: false, totp_secret: null, locale: 'zh-Hant', last_login_at: null, created_at: Date.now(), pending_invite: true, password: null };
  S.users.push(u);
  const token = randomBytes(16).toString('hex');
  S.invites.set(token, u.id);
  audit(user, 'user_created', 'user', u.id, { email, role: u.role }, null, clientIp(req));
  return { user: userOut(u), invite_url: inviteUrl(req, token) };
}, { admin: true });
const activeAdmins = () => S.users.filter((u) => u.role === 'admin' && u.is_active && !u.pending_invite);
route('PATCH', '/api/users/{id}', ({ user, params, body, req }) => {
  const u = userById(Number(params.id));
  if (!u) notFound();
  const losingAdmin = u.role === 'admin' && ((body.role && body.role !== 'admin') || body.is_active === false);
  if (losingAdmin && activeAdmins().filter((x) => x.id !== u.id).length === 0) fail(422, 'last_admin', '至少要留一位啟用中的管理員');
  if (body.is_active === false && u.id === user.id) invalid('is_active', '不能停用自己');
  if (body.role !== undefined) { if (!['admin', 'recruiter'].includes(body.role)) invalid('role'); u.role = body.role; }
  if (body.display_name !== undefined) u.display_name = need(body, 'display_name').slice(0, 100);
  if (body.is_active !== undefined) {
    u.is_active = body.is_active === true;
    if (!u.is_active) for (const [k, s] of S.sessions) if (s.user_id === u.id) S.sessions.delete(k);
  }
  audit(user, 'user_updated', 'user', u.id, body, null, clientIp(req));
  return userOut(u);
}, { admin: true });
route('POST', '/api/users/{id}/reset', ({ user, params, req }) => {
  const u = userById(Number(params.id));
  if (!u) notFound();
  u.password = null;
  u.totp_enabled = false;
  u.totp_secret = null;
  u.pending_invite = true;
  for (const [k, s] of S.sessions) if (s.user_id === u.id) S.sessions.delete(k);
  for (const [k, v] of S.invites) if (v === u.id) S.invites.delete(k);
  const token = randomBytes(16).toString('hex');
  S.invites.set(token, u.id);
  audit(user, 'user_reset', 'user', u.id, null, null, clientIp(req));
  return { invite_url: inviteUrl(req, token) };
}, { admin: true });
route('POST', '/api/users/{id}/revoke-sessions', ({ user, params, req }) => {
  const u = userById(Number(params.id));
  if (!u) notFound();
  for (const [k, s] of S.sessions) if (s.user_id === u.id) S.sessions.delete(k);
  audit(user, 'user_sessions_revoked', 'user', u.id, null, null, clientIp(req));
  return { ok: true };
}, { admin: true });

// --- 稽核 ---
route('GET', '/api/audit', ({ user, query }) => {
  let list = S.audit.slice().reverse();
  if (user.role !== 'admin') list = list.filter((a) => a.actor_id === user.id);
  else if (query.get('actor')) list = list.filter((a) => String(a.actor_id) === String(query.get('actor')));
  const action = str(query.get('action')).toLowerCase();
  if (action) list = list.filter((a) => a.action.toLowerCase().includes(action));
  const p = page(list, query.get('cursor'), 30);
  return {
    items: p.items.map((a) => ({ id: a.id, occurred_at: a.occurred_at, actor_name: userName(a.actor_id), action: a.action, entity_type: a.entity_type, entity_id: a.entity_id, detail: a.detail, reason: a.reason, ip: a.ip })),
    next_cursor: p.next_cursor,
  };
});

// ===== 開發用捷徑 =====
function mockRoute(req, res, url) {
  const p = url.pathname;
  if (p === '/__mock/reset') { seedAll(); return send(res, 200, { ok: true }); }
  if (p === '/__mock/ipblock') { S.ipBlocked = url.searchParams.get('on') !== '0'; return send(res, 200, { ok: true, ip_blocked: S.ipBlocked }); }
  if (p === '/__mock/totp') {
    const u = S.users.find((x) => x.email === (url.searchParams.get('email') || MOCK.admin));
    return send(res, 200, { email: u ? u.email : null, code: u && u.totp_secret ? totp(u.totp_secret) : null });
  }
  if (p === '/__mock/login') {
    const as = url.searchParams.get('as') || 'admin';
    const email = MOCK[as] || as;
    const u = S.users.find((x) => x.email === email && x.is_active);
    if (!u) return send(res, 404, { code: 'not_found', message: `沒有這個帳號：${email}` });
    const s = newSession(req, u, 'full');
    u.last_login_at = Date.now();
    const next = url.searchParams.get('next') || '/#/';
    res.writeHead(302, { Location: next.startsWith('/') ? next : '/#/', 'Set-Cookie': cookieFor(s), 'Cache-Control': 'no-store' });
    return res.end();
  }
  return send(res, 404, { code: 'not_found', message: '沒有這個捷徑' });
}

// ===== 畫面檔 =====
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
async function serveStatic(req, res, url, useCsp) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/'; }
  if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(SITE_DIR, rel));
  if (!file.startsWith(SITE_DIR + sep)) return send(res, 404, { code: 'not_found', message: '找不到' });
  let buf;
  let type = TYPES[extname(file)] || 'application/octet-stream';
  try { buf = await readFile(file); } catch {
    if (extname(rel)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('not found'); }
    buf = await readFile(join(SITE_DIR, 'index.html'));
    type = TYPES['.html'];
  }
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (useCsp && type.startsWith('text/html')) headers['Content-Security-Policy'] = CSP;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

// ===== 伺服器 =====
export function createMock({ quiet = false, csp = process.env.MOCK_CSP !== '0' } = {}) {
  seedAll();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const started = Date.now();
    let status = 200;
    const log = () => { if (!quiet && url.pathname.startsWith('/api/')) console.log(`${req.method} ${url.pathname}${url.search} → ${status} (${Date.now() - started}ms)`); };
    try {
      if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
      if (url.pathname.startsWith('/__mock/')) return mockRoute(req, res, url);
      if (!url.pathname.startsWith('/api/')) return await serveStatic(req, res, url, csp);
      if (S.ipBlocked) { status = 403; return send(res, 403, { code: 'ip_blocked', message: '這個網路不在允許清單' }); }
      const chunks = [];
      let size = 0;
      for await (const ch of req) { size += ch.length; if (size > 30 * 1024 * 1024) fail(413, 'too_large', '內容太大'); chunks.push(ch); }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-crm'] !== '1') fail(403, 'forbidden', '缺少 X-CRM 標頭');
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) {
        if (routes.some((x) => x.re.test(url.pathname))) fail(405, 'method_not_allowed', '不支援這個方法');
        notFound();
      }
      const m = r.re.exec(url.pathname);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      let body = {};
      if (raw && url.pathname !== '/api/imports') {
        try { body = JSON.parse(raw); } catch { fail(422, 'invalid', '內容不是 JSON', { field: null }); }
        if (!body || typeof body !== 'object') body = {};
      }
      let user = null;
      const session = sessionOf(req);
      if (r.auth) {
        if (!session || session.stage !== 'full') fail(401, 'auth_required', '請先登入');
        user = userById(session.user_id);
        if (!user || !user.is_active) { S.sessions.delete(session.token); fail(401, 'auth_required', '請先登入'); }
        session.last_seen_at = Date.now();
        if (r.admin && user.role !== 'admin') fail(403, 'forbidden', '這件事要管理員才能做');
      }
      const out = await r.fn({ req, res, url, query: url.searchParams, params, body, raw, user, session });
      if (out && out[RAW]) {
        status = out.status;
        send(res, out.status, out.body, out.headers);
      } else send(res, 200, out);
    } catch (e) {
      if (e instanceof HttpError) { status = e.status; send(res, e.status, e.body); }
      else { status = 500; console.error(e); send(res, 500, { code: 'internal', message: String(e && e.message) }); }
    } finally { log(); }
  });
  return {
    server,
    listen(port = 8788, host = '127.0.0.1') {
      return new Promise((resolveListen, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          PORT_FOR_LINKS = server.address().port;
          seedAll();
          resolveListen(`http://${host === '127.0.0.1' ? 'localhost' : host}:${server.address().port}`);
        });
      });
    },
    close() { return new Promise((r) => server.close(() => r())); },
    reset() { seedAll(); },
  };
}

const isMain = !!process.argv[1] && resolve(process.argv[1]).normalize('NFC') === fileURLToPath(import.meta.url).normalize('NFC');
if (isMain) {
  const port = Number(process.env.PORT || 8788);
  const mock = createMock();
  mock.listen(port).then((base) => {
    console.log(`招募 CRM 假後端：${base}`);
    console.log(`  登入：${MOCK.admin}／${MOCK.password}，驗證碼看 ${base}/__mock/totp`);
    console.log(`  直接登入：${base}/__mock/login?as=admin（管理員）、?as=recruiter（招募員）`);
    console.log(`  開通兩步驟：${MOCK.enrollUser}；第一位管理員：${base}/#/setup/${MOCK.setupToken}；邀請：${base}/#/invite/${MOCK.inviteToken}`);
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
