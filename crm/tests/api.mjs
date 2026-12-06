// 招募 CRM 本機整體測試：對 wrangler dev（本機模擬，不會真的寄信）跑主要流程與權限。
// 跑法：先開本機伺服器（crm/ 裡：wrangler dev --env dev --port 8787 --test-scheduled），再在專案根目錄 node crm/tests/api.mjs
// 每次都用新的 email、帳號、批次編號，可以重複跑；只動本機資料庫。
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const crm = join(here, '..');
const PORT = Number(process.env.CRM_PORT || 8787);
const DESK = `localhost:${PORT}`;
const OPTOUT = `optout.localhost:${PORT}`;
const run = String(Date.now()).slice(-9);
const PW = 'correct horse battery 9';

let pass = 0;
let fail = 0;
const check = (name, cond, detail) => {
  if (cond) pass++;
  else {
    fail++;
    const d = detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log('✗', name, d.slice(0, 700));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function raw(method, path, { host = DESK, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const h = { Host: host, ...headers };
    if (body !== undefined) h['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

function b32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let val = 0;
  const out = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = A.indexOf(ch);
    if (i < 0) continue;
    val = ((val << 5) | i) & 0xffffff;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret, step) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', b32(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

class Client {
  constructor() {
    this.cookie = '';
    this.secret = null;
    this.lastStep = -1;
  }
  async call(method, path, body, { csrf = true, headers = {}, rawBody } = {}) {
    const h = { ...headers };
    if (method !== 'GET' && csrf) h['X-CRM'] = '1';
    if (this.cookie) h.Cookie = this.cookie;
    let data;
    if (rawBody !== undefined) data = rawBody;
    else if (body !== undefined) {
      data = JSON.stringify(body);
      h['Content-Type'] = 'application/json';
    }
    const res = await raw(method, path, { headers: h, body: data });
    for (const c of [].concat(res.headers['set-cookie'] || [])) {
      const m = /^crm_session=([^;]*)/.exec(c);
      if (m) this.cookie = m[1] ? `crm_session=${m[1]}` : '';
    }
    return res;
  }
  get(p) {
    return this.call('GET', p);
  }
  post(p, b = {}) {
    return this.call('POST', p, b);
  }
  patch(p, b) {
    return this.call('PATCH', p, b);
  }
  del(p) {
    return this.call('DELETE', p);
  }
  /** 下一個還沒用過的兩步驟碼（同一個 30 秒內不能重複用） */
  async code() {
    for (;;) {
      const cur = Math.floor(Date.now() / 30000);
      for (const s of [cur, cur + 1]) {
        if (s > this.lastStep) {
          this.lastStep = s;
          return totp(this.secret, s);
        }
      }
      await sleep(30000 - (Date.now() % 30000) + 300);
    }
  }
}

const mailRaw = (lines, body) => lines.join('\r\n') + '\r\n\r\n' + body + '\r\n';
async function inbound(from, to, message) {
  return raw('POST', `/cdn-cgi/handler/email?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
    headers: { 'Content-Type': 'message/rfc822' },
    body: message,
  });
}

// ───── 基本 ─────
let r = await raw('GET', '/healthz');
check('團隊網址 /healthz', r.status === 200 && r.text === 'ok', r.status);
r = await raw('GET', '/healthz', { host: OPTOUT });
check('對外網址 /healthz', r.status === 200, r.status);
r = await raw('GET', '/api/me', { host: OPTOUT });
check('對外網址沒有 /api', r.status === 404, r.status);
r = await raw('GET', '/', { host: `evil.example:${PORT}` });
check('其他網址一律 404', r.status === 404, r.status);
const anon = new Client();
r = await anon.get('/api/me');
check('沒登入 → 401 auth_required', r.status === 401 && r.json?.code === 'auth_required', r.json);
check('API 回應有安全標頭', r.headers['x-content-type-options'] === 'nosniff' && /no-store/.test(r.headers['cache-control'] || '') && !!r.headers['content-security-policy'], r.headers);
r = await anon.call('POST', '/api/auth/login', { email: 'a@b.test', password: 'x' }, { csrf: false });
check('沒帶 X-CRM → 403 csrf', r.status === 403 && r.json?.code === 'csrf', r.json);
r = await anon.call('POST', '/api/auth/login', { email: 'a@b.test', password: 'x' }, { headers: { Origin: 'https://evil.example' } });
check('其他來源 → 403 bad_origin', r.status === 403 && r.json?.code === 'bad_origin', r.json);
r = await anon.call('PUT', '/api/me', {});
check('不支援的方法 → 405', r.status === 405, r.status);
r = await anon.get('/api/nope');
check('沒有的網址 → 404', r.status === 404, r.status);
r = await raw('GET', '/');
check('畫面首頁有安全標頭', r.status === 200 && /frame-ancestors 'none'/.test(r.headers['content-security-policy'] || ''), r.status);

// ───── 第一位管理員 ─────
const sl = spawnSync(process.execPath, [join(crm, 'tools', 'setup-link.mjs'), '--local', '--json'], { encoding: 'utf8' });
const link = JSON.parse(sl.stdout.trim().split('\n').pop());
const admin = new Client();
r = await admin.get(`/api/auth/setup/${link.token}`);
check('設定連結有效', r.status === 200 && r.json?.ok === true, r.json);
r = await admin.post('/api/auth/setup', { token: link.token, email: `admin${run}@test.example`, display_name: '管理員甲', password: 'short' });
check('密碼太短 → 422 weak_password', r.status === 422 && r.json?.code === 'weak_password', r.json);
r = await admin.post('/api/auth/setup', { token: link.token, email: `admin${run}@test.example`, display_name: '管理員甲', password: PW });
check('第一位管理員建立，回兩步驟設定', r.status === 200 && !!r.json?.enroll?.secret && /^<svg/.test(r.json?.enroll?.qr_svg || '') && /^otpauth:\/\//.test(r.json?.enroll?.otpauth_uri || ''), r.json);
admin.secret = r.json?.enroll?.secret;
r = await admin.get('/api/me');
check('兩步驟還沒開好不能用', r.status === 401, r.status);
r = await admin.post('/api/auth/enroll', { code: totp(admin.secret, Math.floor(Date.now() / 30000) + 5) });
check('兩步驟碼錯 → 401', r.status === 401, r.json);
r = await admin.post('/api/auth/enroll', { code: await admin.code() });
check('開好兩步驟、登入完成', r.status === 200 && r.json?.ok === true, r.json);
r = await admin.get('/api/me');
check('/api/me 是管理員、本機環境', r.status === 200 && r.json?.user?.role === 'admin' && r.json?.app?.env === 'dev', r.json);
const adminId = r.json?.user?.id;
r = await new Client().get(`/api/auth/setup/${link.token}`);
check('設定連結只能用一次', r.status === 404 && r.json?.code === 'invalid_token', r.json);

// ───── 設定 ─────
r = await admin.get('/api/settings');
check('讀設定', r.status === 200 && r.json?.defaults?.follow_up_days === 5 && r.json?.values?.sender_address === 'hello@example.net', r.json);
r = await admin.patch('/api/settings', { follow_up_days: 0 });
check('設定超出範圍 → 422', r.status === 422 && r.json?.field === 'follow_up_days', r.json);
r = await admin.patch('/api/settings', { nope: 1 });
check('沒有的設定 → 422', r.status === 422, r.json);
r = await admin.patch('/api/settings', { sender_address: 'x@gmail.com' });
check('寄件地址要在 example.net 底下', r.status === 422, r.json);
r = await admin.patch('/api/settings', { ip_allowlist: '10.9.8.7' });
check('白名單沒有自己的 IP → 422 would_lock_out', r.status === 422 && r.json?.code === 'would_lock_out', r.json);
r = await admin.patch('/api/settings', { sender_name: 'OO 創作者平台', sender_info: 'OO 創作者平台｜hello@example.net', send_cap_per_user: 50 });
check('填寄件者', r.status === 200 && r.json?.values?.sender_name === 'OO 創作者平台' && r.json?.values?.send_cap_per_user === 50, r.json);
r = await admin.get('/api/me');
check('寄件者填好 → sender_ready', r.json?.app?.sender_ready === true, r.json?.app);

// ───── 使用者 ─────
r = await admin.get('/api/users');
for (const u of (r.json?.items || []).filter((u) => u.role === 'admin' && u.is_active && u.id !== adminId)) {
  await admin.patch(`/api/users/${u.id}`, { is_active: false }); // 先前測試留下的管理員
}
r = await admin.post('/api/users', { email: `rec${run}@test.example`, display_name: '招募員乙', role: 'recruiter' });
check('新增招募員（給邀請連結）', r.status === 200 && /#\/invite\//.test(r.json?.invite_url || '') && r.json?.user?.pending_invite === true, r.json);
const recInvite = r.json?.invite_url?.split('#/invite/')[1];
const recId = r.json?.user?.id;
r = await admin.post('/api/users', { email: `REC${run}@test.example`, display_name: 'x', role: 'recruiter' });
check('email 重複（大小寫不同）→ 409', r.status === 409, r.json);
r = await admin.post('/api/users', { email: `adm2${run}@test.example`, display_name: '管理員丙', role: 'admin' });
const adm2Invite = r.json?.invite_url?.split('#/invite/')[1];
const adm2Id = r.json?.user?.id;
const rec = new Client();
r = await rec.get(`/api/auth/invite/${recInvite}`);
check('打開邀請連結', r.status === 200 && r.json?.role === 'recruiter' && r.json?.email === `rec${run}@test.example`, r.json);
r = await rec.post('/api/auth/invite', { token: recInvite, password: PW });
rec.secret = r.json?.enroll?.secret;
check('接受邀請', r.status === 200 && !!rec.secret, r.json);
r = await rec.post('/api/auth/enroll', { code: await rec.code() });
check('招募員登入完成', r.status === 200, r.json);
const adm2 = new Client();
r = await adm2.post('/api/auth/invite', { token: adm2Invite, password: PW });
adm2.secret = r.json?.enroll?.secret;
r = await adm2.post('/api/auth/enroll', { code: await adm2.code() });
check('第二位管理員登入完成', r.status === 200, r.json);
for (const [m, p] of [
  ['GET', '/api/settings'],
  ['GET', '/api/users'],
  ['GET', '/api/notices'],
  ['GET', '/api/inbox'],
  ['POST', '/api/sending/pause'],
  ['POST', '/api/templates'],
]) {
  r = await rec.call(m, p, m === 'GET' ? undefined : { reason: 'x' });
  check(`招募員不能 ${m} ${p}`, r.status === 403 && r.json?.code === 'forbidden', r.json);
}
r = await rec.get('/api/home');
check('招募員看首頁（管理員才有的數字是 0）', r.status === 200 && r.json?.todo?.unmatched_mail === 0 && r.json?.todo?.notices === 0, r.json);
r = await rec.post('/api/auth/logout');
check('登出（cookie 清掉）', r.status === 200 && !rec.cookie, r.json);
r = await rec.get('/api/me');
check('登出後 401', r.status === 401, r.status);
r = await rec.post('/api/auth/login', { email: `rec${run}@test.example`, password: 'wrong password!!' });
check('密碼錯 → 401 bad_credentials', r.status === 401 && r.json?.code === 'bad_credentials', r.json);
r = await rec.post('/api/auth/login', { email: `REC${run}@TEST.example`, password: PW });
check('登入（email 不分大小寫）要兩步驟', r.status === 200 && r.json?.next === 'totp', r.json);
r = await rec.get('/api/me');
check('密碼對了、兩步驟還沒過不能用', r.status === 401, r.status);
r = await rec.post('/api/auth/totp', { code: await rec.code() });
check('兩步驟通過', r.status === 200, r.json);
r = await rec.get('/api/me');
check('重新登入成功', r.status === 200 && r.json?.user?.role === 'recruiter', r.json);
r = await admin.patch(`/api/users/${adm2Id}`, { role: 'recruiter' });
check('把第二位管理員改成招募員', r.status === 200 && r.json?.role === 'recruiter', r.json);
r = await admin.patch(`/api/users/${adminId}`, { role: 'recruiter' });
check('最後一位管理員不能降級 → 422 last_admin', r.status === 422 && r.json?.code === 'last_admin', r.json);
r = await admin.patch(`/api/users/${adminId}`, { is_active: false });
check('最後一位管理員不能停用 → 422 last_admin', r.status === 422 && r.json?.code === 'last_admin', r.json);
r = await admin.patch(`/api/users/${adm2Id}`, { role: 'admin' });
check('改回管理員', r.status === 200 && r.json?.role === 'admin', r.json);
r = await admin.post(`/api/users/${adminId}/reset`);
check('不能重設自己', r.status === 422 && r.json?.code === 'self_reset', r.json);

// ───── 標籤與手動新增 ─────
r = await rec.post('/api/tags', { name: `測試${run}`, color: 'blue' });
const tagId = r.json?.id;
check('新增標籤', r.status === 200 && r.json?.count === 0 && r.json?.kind === 'user', r.json);
r = await rec.patch(`/api/tags/${tagId}`, { color: 'red' });
check('招募員不能改標籤', r.status === 403, r.json);
r = await rec.post('/api/tags', { name: `測試${run}`, color: 'blue' });
check('標籤名稱重複 → 409', r.status === 409, r.json);
r = await rec.post('/api/tags', { name: 'x', color: 'neon' });
check('沒有的顏色 → 422', r.status === 422, r.json);

const mk = (handle, email, extra = {}) =>
  rec.post('/api/creators', {
    source: 'manual',
    display_name: `測試${handle}`,
    language: 'zh-Hant',
    accounts: [{ platform: 'x', handle }],
    contacts: email ? [{ type: 'email', value: email }] : [],
    ...extra,
  });
r = await rec.post('/api/creators', {
  source: 'manual',
  display_name: '手動甲',
  language: 'zh-Hant',
  accounts: [{ platform: 'x', handle: `mA${run}` }],
  contacts: [
    { type: 'email', value: `c1x${run}@test.example` },
    { type: 'telegram', value: `@tgA${run}` },
  ],
});
check('手動新增創作者（待審）', r.status === 200 && r.json?.creator?.stage === 'pending' && r.json?.creator?.channels?.length === 2, r.json);
let c1 = r.json?.creator;
const c1id = c1?.id;
r = await rec.post('/api/creators', { source: 'manual', accounts: [{ platform: 'x', handle: `MA${run}` }] });
check('同一個帳號（大小寫不同）→ 409 duplicate_account', r.status === 409 && r.json?.code === 'duplicate_account' && r.json?.creator_id === c1id, r.json);
r = await rec.post('/api/creators', { source: 'x_import', accounts: [{ platform: 'x', handle: `zz${run}` }] });
check('手動新增的來源只能是手動或轉介', r.status === 422, r.json);
r = await rec.post('/api/creators', { source: 'manual', accounts: [] });
check('至少要一個平台帳號', r.status === 422, r.json);
r = await rec.post(`/api/creators/${c1id}/tags`, { tag_id: tagId });
check('貼標籤', r.status === 200, r.json);
c1 = (await rec.get(`/api/creators/${c1id}`)).json; // 貼標籤也會讓版本 +1
r = await rec.get(`/api/creators?q=mA${run}`);
check('用帳號搜尋', r.status === 200 && r.json?.items?.some((x) => x.id === c1id) && r.json?.items?.[0]?.tags?.some((t) => t.id === tagId), r.json);
r = await rec.get(`/api/creators?q=c-${c1id}`);
check('用編號 c-N 搜尋', r.json?.items?.[0]?.id === c1id, r.json);
r = await rec.get(`/api/creators/${c1id}/transitions`);
check('列出可轉換的狀態', r.status === 200 && Array.isArray(r.json?.items) && r.json.items.some((i) => i.to === 'qualified'), r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'qualified' });
check('轉換要帶 expected_version', r.status === 422 && r.json?.field === 'expected_version', r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'qualified', expected_version: c1.version });
check('合格要有負責人 → guard_failed', r.status === 422 && r.json?.code === 'guard_failed', r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'agreed', expected_version: c1.version });
check('不能從待審跳到同意加入', r.status === 422 && r.json?.blocked_code === 'edge_not_allowed', r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'qualified', expected_version: c1.version - 1, owner_id: recId });
check('版本不對 → 409', r.status === 409 && r.json?.code === 'version_conflict', r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'qualified', expected_version: c1.version, owner_id: recId });
check('待審 → 合格', r.status === 200 && r.json?.stage === 'qualified' && r.json?.owner?.id === recId, r.json);
c1 = r.json;

// ───── 模板與外聯 ─────
r = await rec.get('/api/templates');
const tpls = r.json?.items || [];
check('預設模板 8 個（繁簡 × 首訊跟進 × email 通訊軟體）', new Set(tpls.filter((t) => /範本/.test(t.name)).map((t) => `${t.language}/${t.kind}/${t.channel}`)).size === 8, r.json);
const emailCh = c1?.channels?.find((c) => c.type === 'email');
const tgCh = c1?.channels?.find((c) => c.type === 'telegram');
for (const t of tpls.filter((t) => t.is_active)) await admin.patch(`/api/templates/${t.id}`, { is_active: false });
r = await rec.post(`/api/creators/${c1id}/outreach`, { channel_id: emailCh?.id });
check('沒有啟用的模板 → 422 no_template', r.status === 422 && r.json?.code === 'no_template', r.json);
r = await rec.patch(`/api/templates/${tpls[0]?.id}`, { is_active: true });
check('招募員不能改模板', r.status === 403, r.json);
r = await admin.patch(`/api/templates/${tpls[0]?.id}`, { body: '沒有退訂連結' });
check('模板少了退訂連結 → 422 template_invalid', r.status === 422 && r.json?.code === 'template_invalid', r.json);
for (const t of tpls.filter((t) => t.language === 'zh-Hant' && /範本/.test(t.name))) {
  r = await admin.patch(`/api/templates/${t.id}`, { is_active: true });
}
check('管理員啟用繁體模板', r.status === 200 && r.json?.is_active === true, r.json);
r = await rec.post(`/api/creators/${c1id}/outreach`, { channel_id: emailCh?.id });
const d1 = r.json;
check('建立 email 草稿（含退訂連結）', r.status === 200 && d1?.status === 'draft' && d1?.body?.includes(d1?.optout_url) && /^http:\/\/optout\.localhost/.test(d1?.optout_url || ''), r.json);
check('還沒填具體觀察 → 寄前檢查不過', d1?.check?.ok === false && d1?.check?.items?.some((i) => i.code === 'placeholder_left'), d1?.check);
r = await rec.post(`/api/outreach/${d1?.id}/send`);
check('寄前檢查沒過 → 422 send_blocked', r.status === 422 && r.json?.code === 'send_blocked', r.json);
r = await rec.patch(`/api/outreach/${d1?.id}`, { body: (d1?.body || '').replace('【請寫具體觀察】', '你的原創角色系列很有辨識度') });
check('填好具體觀察 → 檢查通過', r.status === 200 && r.json?.check?.ok === true, r.json?.check);
r = await rec.post(`/api/outreach/${d1?.id}/send`);
check('寄出（本機模擬）→ 已聯絡', r.status === 200 && r.json?.creator?.stage === 'contacted', r.json);
r = await rec.get(`/api/creators/${c1id}`);
check('寄出後有下次跟進日', r.json?.stage === 'contacted' && r.json?.next_follow_up_at > Date.now(), r.json);
r = await rec.post(`/api/outreach/${d1?.id}/send`);
check('同一封不能再寄', r.status >= 400 && r.status < 500, r.json);
r = await rec.post(`/api/creators/${c1id}/outreach`, { channel_id: tgCh?.id });
const d2 = r.json;
check('通訊軟體草稿有開啟連結', r.status === 200 && /^https:\/\/t\.me\//.test(d2?.open_url || ''), r.json);
r = await rec.post(`/api/outreach/${d2?.id}/send`);
check('通訊軟體不能用「寄出」', r.status === 422, r.json);
r = await rec.patch(`/api/outreach/${d2?.id}`, { body: (d2?.body || '').replace('【請寫具體觀察】', '作品很棒') });
r = await rec.post(`/api/outreach/${d2?.id}/mark-sent`);
check('手動送出後標記已送出', r.status === 200 && r.json?.ok === true, r.json);
r = await rec.post(`/api/creators/${c1id}/replies`, { body: '有興趣，請寄細節給我', reply_class: 'interested' });
check('記錄回覆 → 已回覆', r.status === 200, r.json);
r = await rec.get(`/api/creators/${c1id}`);
check('回覆後是已回覆、不用再跟進', r.json?.stage === 'replied' && r.json?.next_follow_up_at === null, r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'negotiating', expected_version: r.json?.version });
check('已回覆 → 洽談中', r.status === 200 && r.json?.stage === 'negotiating', r.json);
const nego = r.json;
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'agreed', expected_version: nego?.version });
check('同意加入要寫說明 → guard_failed has_note', r.status === 422 && r.json?.blocked_code === 'has_note', r.json);
r = await rec.post(`/api/creators/${c1id}/transition`, { to: 'agreed', expected_version: nego?.version, note: '條件談妥，下週開通' });
check('洽談中 → 同意加入', r.status === 200 && r.json?.stage === 'agreed' && !!r.json?.agreed_at, r.json);

// ───── 退訂頁 ─────
r = await mk(`mB${run}`, `c2x${run}@test.example`);
let c2 = r.json?.creator;
const c2id = c2?.id;
r = await rec.post(`/api/creators/${c2id}/transition`, { to: 'qualified', expected_version: c2?.version, owner_id: recId });
r = await rec.post(`/api/creators/${c2id}/outreach`, { channel_id: c2?.channels?.[0]?.id });
const d3 = r.json;
r = await rec.patch(`/api/outreach/${d3?.id}`, { body: (d3?.body || '').replace('【請寫具體觀察】', '很喜歡你的作品') });
r = await rec.post(`/api/outreach/${d3?.id}/send`);
check('第二位寄出', r.status === 200, r.json);
const ou = new URL(d3?.optout_url || 'http://x/u/x');
r = await raw('GET', ou.pathname, { host: OPTOUT });
check('退訂頁只顯示確認（打開不會退訂）', r.status === 200 && r.text.includes('確認退訂') && r.headers['x-frame-options'] === 'DENY', r.status);
r = await rec.get(`/api/creators/${c2id}`);
check('打開退訂頁不會改狀態', r.json?.stage === 'contacted', r.json?.stage);
r = await raw('GET', ou.pathname + '?lang=zh-Hans', { host: OPTOUT });
check('退訂頁可切簡體', r.status === 200 && r.text.includes('确认退订'), r.status);
r = await raw('GET', '/u/' + 'a'.repeat(40), { host: OPTOUT });
check('無效的退訂連結 → 404', r.status === 404, r.status);
r = await raw('GET', '/api/me', { host: OPTOUT });
check('對外網址只有退訂頁', r.status === 404, r.status);
r = await raw('POST', ou.pathname, { host: OPTOUT, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
check('一鍵退訂', r.status === 200 && r.text.includes('已經退訂'), r.status + ' ' + r.text.slice(0, 200));
r = await rec.get(`/api/creators/${c2id}`);
check('退訂後轉不再聯絡', r.json?.stage === 'do_not_contact' && r.json?.is_dnc === true, r.json);
r = await raw('GET', ou.pathname, { host: OPTOUT });
check('再打開顯示已退訂', r.status === 200 && r.text.includes('已經退訂'), r.status);
r = await mk(`other${run}`, `c2x${run}@test.example`);
check('退訂過的 email 不能再新增 → 422 suppressed', r.status === 422 && r.json?.code === 'suppressed', r.json);
r = await admin.get('/api/notices');
check('管理員收到退訂通知', r.status === 200 && r.json?.items?.some((n) => n.kind === 'optout' && n.creator_id === c2id), r.json);

// ───── 解除不再聯絡（另一位管理員確認）─────
r = await rec.get('/api/suppressions');
const sup = r.json?.items?.find((i) => i.creator_id === c2id);
check('不再聯絡名單有這個人（只存雜湊）', !!sup && sup.reasons.includes('optout_link'), r.json);
r = await rec.post('/api/suppressions/lift', { key: sup?.key, reason: 'x', evidence: 'y' });
check('招募員不能申請解除', r.status === 403, r.json);
r = await admin.post('/api/suppressions/lift', { key: sup?.key, reason: '本人來信說按錯了', evidence: '2026-12-03 本人來信' });
check('申請解除（等另一位確認）', r.status === 200 && r.json?.status === 'pending', r.json);
const liftId = r.json?.request_id;
r = await admin.post(`/api/suppressions/lift/${liftId}/approve`);
check('申請人自己不能確認 → 403 same_admin', r.status === 403 && r.json?.code === 'same_admin', r.json);
r = await adm2.post(`/api/suppressions/lift/${liftId}/approve`);
check('另一位管理員確認解除', r.status === 200, r.json);
r = await rec.get(`/api/creators/${c2id}`);
check('解除後回到待審', r.json?.stage === 'pending' && r.json?.is_dnc === false, r.json);

// ───── 疑似未成年 ─────
r = await mk(`mC${run}`, `c3x${run}@test.example`);
const c3 = r.json?.creator;
r = await rec.post(`/api/creators/${c3?.id}/minor`, { reason_code: 'stated_age_under_18', note: '自介寫 16 歲' });
check('標疑似未成年 → 已排除、清掉帳號與聯絡方式', r.status === 200 && r.json?.stage === 'excluded' && r.json?.suspected_minor === true && r.json?.accounts?.length === 0 && r.json?.channels?.length === 0, r.json);
r = await mk(`mC${run}`, null);
check('同一個帳號不能再新增 → 422 suppressed', r.status === 422 && r.json?.code === 'suppressed', r.json);
r = await rec.post(`/api/creators/${c3?.id}/transition`, { to: 'pending', expected_version: 999 });
check('招募員不能解除疑似未成年', r.status === 409 || r.status === 422, r.json);
r = await admin.get('/api/notices');
check('管理員收到疑似未成年通知', r.json?.items?.some((n) => n.kind === 'minor_marked' && n.creator_id === c3?.id), r.json);
const minorNotice = r.json?.items?.find((n) => n.kind === 'minor_marked' && n.creator_id === c3?.id);
r = await admin.post(`/api/notices/${minorNotice?.id}/resolve`);
check('通知標成已處理', r.status === 200, r.json);

// ───── 依本人要求刪除 ─────
r = await mk(`mD${run}`, `c4x${run}@test.example`);
const c4 = r.json?.creator;
r = await rec.post(`/api/creators/${c4?.id}/erase`, { note: 'x' });
check('招募員不能刪除', r.status === 403, r.json);
r = await admin.post(`/api/creators/${c4?.id}/erase`, { note: '本人來信要求刪除' });
check('管理員依本人要求刪除', r.status === 200, r.json);
r = await admin.get(`/api/creators/${c4?.id}`);
check('刪除後查不到', r.status === 404, r.status);
r = await mk(`mD${run}`, null);
check('刪除過的帳號不能再新增', r.status === 422 && r.json?.code === 'suppressed', r.json);

// ───── 先不再聯絡、後標疑似未成年：雜湊鎖住，一般解除解不掉（FR-024 第 12 節）─────
r = await mk(`mL${run}`, `cLx${run}@test.example`);
const cL = r.json?.creator;
r = await rec.post(`/api/creators/${cL?.id}/dnc`, { reason: 'refused', note: `本人說不要再聯絡 mL${run}` });
check('先轉不再聯絡（拒絕）', r.status === 200 && r.json?.stage === 'do_not_contact', r.json);
r = await admin.post('/api/suppressions/lift', { key: `c:${cL?.id}`, reason: `申請解除 mL${run}`, evidence: '測試' });
check('標記前先有人申請解除', r.status === 200 && r.json?.status === 'pending', r.json);
const liftL = r.json?.request_id;
r = await rec.post(`/api/creators/${cL?.id}/minor`, { reason_code: 'stated_age_under_18', note: `自介寫 15 歲 mL${run}` });
check('之後才標疑似未成年', r.status === 200 && r.json?.stage === 'excluded' && r.json?.suspected_minor === true, r.json);
r = await adm2.post(`/api/suppressions/lift/${liftL}/approve`);
check('標記前的申請，核准時再查一次 → 422 not_liftable', r.status === 422 && r.json?.code === 'not_liftable', r.json);
r = await admin.post('/api/suppressions/lift', { key: `c:${cL?.id}`, reason: 'x', evidence: 'y' });
check('疑似未成年的人不能申請解除 → 422 not_liftable', r.status === 422 && r.json?.code === 'not_liftable', r.json);
r = await rec.get('/api/suppressions');
check('名單上他的雜湊都還在', (r.json?.items?.find((i) => i.key === `c:${cL?.id}`)?.count ?? 0) >= 2, r.json?.items?.slice(0, 3));
r = await mk(`mL${run}`, null);
check('同一個帳號不能再新增（沒有變成新的待審）', r.status === 422 && r.json?.code === 'suppressed', r.json);
r = await admin.get(`/api/creators/${cL?.id}`);
r = await admin.post(`/api/creators/${cL?.id}/transition`, {
  to: 'pending',
  expected_version: r.json?.version,
  note: `確認誤標 mL${run}`,
  minor_mislabel_confirmed: true,
});
check('管理員確認誤標 → 待審', r.status === 200 && r.json?.stage === 'pending' && r.json?.suspected_minor === false, r.json);
r = await mk(`mL${run}`, null);
check('確認誤標後，原本的拒絕還在：一樣不能新增', r.status === 422 && r.json?.code === 'suppressed', r.json);
r = await admin.post(`/api/creators/${cL?.id}/erase`, { note: `本人來信要求刪除 mL${run}` });
check('依本人要求刪除（有一筆解除申請還在等）', r.status === 200, r.json);
r = await adm2.post(`/api/suppressions/lift/${liftL}/approve`);
check('刪除後，等確認的解除申請不能再核准', r.status === 404, r.json);
r = await rec.get('/api/suppressions');
const supL = r.json?.items?.find((i) => i.key === `c:${cL?.id}`);
check('刪除後名單上只剩雜湊，沒有在等的申請', !!supL && supL.erased === true && supL.lift_request === null, supL);
const auditOf = async (action, id) => (await admin.get(`/api/audit?action=${action}&limit=50`)).json?.items?.find((i) => i.entity_id === String(id));
let au = await auditOf('dnc_lift_requested', liftL);
check('刪除後：解除申請的理由清掉', !!au && au.reason === null, au);
au = await auditOf('creator_dnc', cL?.id);
check('刪除後：轉不再聯絡的說明清掉', !!au && au.reason === null, au);
au = await auditOf('minor_marked', cL?.id);
check('刪除後：標疑似未成年的說明清掉', !!au && au.reason === null, au);
au = await auditOf('minor_unmarked', cL?.id);
check('刪除後：確認誤標的說明清掉', !!au && au.reason === null, au);
au = await auditOf('creator_erased', cL?.id);
check('刪除這件事本身的紀錄留著', au?.reason === `本人來信要求刪除 mL${run}`, au);

// ───── 匯入（預覽 → 提交 → 收回）─────
const fixture = readFileSync(join(here, 'fixtures', 'sample-11-1.json'), 'utf8')
  .replaceAll('x-collector-20261203-001', `x-collector-test-${run}`)
  .replaceAll('1234567890123456789', `1${run}01`)
  .replaceAll('2233445566', `2${run}`)
  .replaceAll('2345678901234567890', `1${run}02`)
  .replaceAll('3456789012345678901', `1${run}03`)
  .replaceAll('example_creator', `ec${run}`)
  .replaceAll('example.creator', `example.creator${run}`)
  .replaceAll('sample_artist2', `sa${run}`)
  .replaceAll('sample_acct03', `sm${run}`)
  .replaceAll('biz@example.com', `biz${run}@example.com`);
const upload = (text) =>
  rec.call('POST', '/api/imports', undefined, { rawBody: text, headers: { 'Content-Type': 'application/json', 'X-File-Name': encodeURIComponent('測試樣本.json') } });
r = await upload(fixture);
const imp = r.json;
check(
  '匯入預覽：新增 2、排除 1（疑似未成年）',
  r.status === 200 && imp?.status === 'previewed' && imp?.summary?.create === 2 && imp?.summary?.excluded === 1 && imp?.can_commit === true && imp?.filename === '測試樣本.json',
  r.json,
);
r = await rec.get(`/api/creators?q=ec${run}`);
check('預覽不會改名單', r.json?.total === 0, r.json);
r = await upload(fixture);
check('同一個檔再傳 → W070', r.status === 200 && r.json?.id === imp?.id && r.json?.batch_issues?.some((i) => i.code === 'W070'), r.json);
r = await upload(fixture.replace('"tier": "C"', '"tier": "B"'));
check('同一個批次編號、內容不同 → E005 整批不收', r.status === 200 && r.json?.status === 'rejected' && r.json?.batch_issues?.some((i) => i.code === 'E005'), r.json);
r = await upload('{"format": "nope"}');
check('格式不對 → 整批不收', r.status === 200 && r.json?.status === 'rejected', r.json);
let done = false;
for (let i = 0; i < 10 && !done; i++) {
  r = await rec.post(`/api/imports/${imp?.id}/commit`);
  done = r.json?.done === true;
}
check('提交完成', done && r.json?.report?.status === 'committed' && r.json?.report?.summary?.create === 2 && r.json?.report?.can_revert === true, r.json);
r = await rec.get(`/api/creators?q=ec${run}`);
const impC = r.json?.items?.[0];
check('匯入的人在名單上（待審、X 匯入）', r.json?.total === 1 && impC?.stage === 'pending' && impC?.source === 'x_import', r.json);
r = await rec.get(`/api/creators/${impC?.id}`);
check('匯入的帳號與聯絡方式都在', r.json?.accounts?.length === 2 && r.json?.channels?.length === 2 && r.json?.tier === 'A', r.json);
r = await mk(`sm${run}`, null);
check('匯入時標疑似未成年的帳號不能新增', r.status === 422 && r.json?.code === 'suppressed', r.json);
r = await admin.get('/api/notices');
check('管理員收到匯入排除通知', r.json?.items?.some((n) => n.kind === 'import_minor'), r.json);
r = await rec.get('/api/imports');
check('匯入清單', r.json?.items?.some((b) => b.id === imp?.id && b.status === 'committed'), r.json);
r = await rec.post(`/api/imports/${imp?.id}/revert`);
check('收回這一批（沒人動過的 2 位）', r.status === 200 && r.json?.status === 'reverted' && r.json?.reverted_count === 2, r.json);
r = await rec.get(`/api/creators?q=ec${run}`);
check('收回後不在名單上', r.json?.total === 0, r.json);

// ───── 預覽之後才依本人要求刪除：預覽留下的問題說明也清掉，提交時略過（FR-024 第 12 節）─────
const baseLeads = JSON.parse(fixture);
const oneLead = (batchId, handle) => {
  const b = structuredClone(baseLeads);
  const lead = b.records[0];
  b.batch.batch_id = batchId;
  b.batch.record_count = 1;
  lead.accounts = [{ platform: 'x', user_id: `7${run}01`, handle, profile_url: `https://x.com/${handle}`, display_name: '刪除測試' }];
  lead.contacts = [];
  lead.link_pages = [];
  lead.evidence = [];
  b.records = [lead];
  return JSON.stringify(b);
};
const commitAll = async (id) => {
  let res;
  for (let i = 0; i < 10; i++) {
    res = await rec.post(`/api/imports/${id}/commit`);
    if (res.json?.done === true) break;
  }
  return res;
};
r = await upload(oneLead(`x-collector-er1-${run}`, `er${run}`));
r = await commitAll(r.json?.id);
check('先匯入一位', r.json?.report?.summary?.create === 1, r.json);
r = await rec.get(`/api/creators?q=er${run}`);
const cR = r.json?.items?.[0];
r = await upload(oneLead(`x-collector-er2-${run}`, `er${run}b`));
const impR = r.json;
check('再傳一批：同一個帳號改名了 → 更新、W010', r.status === 200 && impR?.summary?.update === 1 && impR?.issues?.some((i) => i.code === 'W010'), r.json);
r = await admin.post(`/api/creators/${cR?.id}/erase`, { note: '本人來信要求刪除' });
check('還沒提交就依本人要求刪除', r.status === 200, r.json);
r = await rec.get(`/api/imports/${impR?.id}`);
check('預覽留下的問題說明（含帳號名稱）清掉', r.status === 200 && !JSON.stringify(r.json?.issues ?? 'x').includes(`er${run}`), r.json?.issues);
r = await commitAll(impR?.id);
check(
  '提交：那一筆記成略過，不會把人加回來',
  r.json?.report?.status === 'committed' && r.json?.report?.summary?.update === 0 && r.json?.report?.summary?.skipped === 1,
  r.json,
);
r = await rec.get(`/api/creators?q=er${run}`);
check('名單上沒有這個人', r.json?.total === 0, r.json);

// ───── 收信：回覆配對、收件匣、退信 ─────
r = await inbound(
  `c1x${run}@test.example`,
  'hello@example.net',
  mailRaw(
    [`From: Creator <c1x${run}@test.example>`, 'To: hello@example.net', 'Subject: Re: 邀請', `Message-ID: <r1-${run}@test.example>`, 'Content-Type: text/plain; charset=utf-8'],
    `我再想想，下週回覆你 ${run}`,
  ),
);
check('收信（本機模擬）', r.status === 200, r.status + ' ' + r.text.slice(0, 200));
r = await rec.get(`/api/creators/${c1id}`);
check('回信配對到人（同一個 email）', JSON.stringify(r.json?.timeline || []).includes(`下週回覆你 ${run}`), r.json?.timeline);
r = await inbound(
  `stranger${run}@test.example`,
  'hello@example.net',
  mailRaw([`From: <stranger${run}@test.example>`, 'To: hello@example.net', 'Subject: 你好', `Message-ID: <r2-${run}@test.example>`], `陌生人來信 ${run}`),
);
r = await admin.get('/api/inbox');
const um = r.json?.items?.find((m) => (m.body_text || '').includes(`陌生人來信 ${run}`));
check('配不到的信進收件匣', !!um, r.json);
r = await admin.post(`/api/inbox/${um?.id}/assign`, { creator_id: c2id });
check('收件匣的信指定給某人', r.status === 200, r.json);
r = await mk(`mE${run}`, `c5x${run}@test.example`);
const c5 = r.json?.creator;
r = await rec.post(`/api/creators/${c5?.id}/transition`, { to: 'qualified', expected_version: c5?.version, owner_id: recId });
r = await rec.post(`/api/creators/${c5?.id}/outreach`, { channel_id: c5?.channels?.[0]?.id });
const d5 = r.json;
await rec.patch(`/api/outreach/${d5?.id}`, { body: (d5?.body || '').replace('【請寫具體觀察】', '很喜歡') });
r = await rec.post(`/api/outreach/${d5?.id}/send`);
check('第三封寄出', r.status === 200, r.json);
r = await inbound(
  'mailer-daemon@test.example',
  'hello@example.net',
  mailRaw(
    [
      'From: Mail Delivery System <mailer-daemon@test.example>',
      'To: hello@example.net',
      'Subject: Undelivered Mail Returned to Sender',
      `Message-ID: <b1-${run}@test.example>`,
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"',
    ],
    [
      '--b1',
      'Content-Type: text/plain',
      '',
      'The mail could not be delivered.',
      '--b1',
      'Content-Type: message/delivery-status',
      '',
      'Reporting-MTA: dns; test.example',
      '',
      `Final-Recipient: rfc822; c5x${run}@test.example`,
      'Action: failed',
      'Status: 5.1.1',
      '',
      '--b1',
      'Content-Type: text/rfc822-headers',
      '',
      `X-CRM-Ref: o-${d5?.id}`,
      '--b1--',
    ].join('\r\n'),
  ),
);
r = await rec.get(`/api/creators/${c5?.id}`);
check('退信：管道標成退信', r.json?.channels?.[0]?.status === 'bounced', r.json?.channels);

// ───── 寄信暫停 ─────
r = await admin.post('/api/sending/pause', { reason: '測試暫停' });
check('管理員暫停寄信', r.status === 200, r.json);
r = await rec.get('/api/me');
check('暫停狀態看得到', r.json?.app?.sending_paused === true, r.json?.app);
r = await mk(`mF${run}`, `c6x${run}@test.example`);
const c6 = r.json?.creator;
r = await rec.post(`/api/creators/${c6?.id}/transition`, { to: 'qualified', expected_version: c6?.version, owner_id: recId });
r = await rec.post(`/api/creators/${c6?.id}/outreach`, { channel_id: c6?.channels?.[0]?.id });
const d6 = r.json;
r = await rec.patch(`/api/outreach/${d6?.id}`, { body: (d6?.body || '').replace('【請寫具體觀察】', '很喜歡') });
check('暫停中寄前檢查不過', r.json?.check?.items?.some((i) => i.code === 'sending_paused'), r.json?.check);
r = await admin.post('/api/sending/resume', { note: '' });
check('恢復寄信要寫說明', r.status === 422, r.json);
r = await admin.post('/api/sending/resume', { note: '測試完畢' });
check('恢復寄信', r.status === 200, r.json);

// ───── 依本人要求刪除：收件匣、外聯底下的稽核也要清（FR-024 第 12 節）─────
const eAddr = `eE${run}@test.example`;
const eMail = (n, text) =>
  inbound(eAddr, 'hello@example.net', mailRaw([`From: <${eAddr}>`, 'To: hello@example.net', 'Subject: 詢問', `Message-ID: <e${n}-${run}@test.example>`], text));
await eMail(1, `刪除前來信一 ${run}`);
await eMail(2, `刪除前來信二 ${run}`);
r = await admin.get('/api/inbox');
const em1 = r.json?.items?.find((m) => (m.body_text || '').includes(`刪除前來信一 ${run}`));
const em2 = r.json?.items?.find((m) => (m.body_text || '').includes(`刪除前來信二 ${run}`));
check('還沒有人用這個 email：兩封都進收件匣', !!em1 && !!em2, r.json?.items?.length);
r = await admin.post(`/api/inbox/${em2?.id}/dismiss`);
check('其中一封按忽略', r.status === 200, r.json);
r = await mk(`mG${run}`, null, { contacts: [{ type: 'email', value: eAddr }, { type: 'telegram', value: `@tgE${run}` }] });
const cE = r.json?.creator;
check('之後才新增這個人（同一個 email）', r.status === 200 && cE?.channels?.length === 2, r.json);
r = await rec.post(`/api/creators/${cE?.id}/transition`, { to: 'qualified', expected_version: cE?.version, owner_id: recId });
r = await rec.post(`/api/creators/${cE?.id}/outreach`, { channel_id: cE?.channels?.find((c) => c.type === 'telegram')?.id });
const dE = r.json;
await rec.patch(`/api/outreach/${dE?.id}`, { body: (dE?.body || '').replace('【請寫具體觀察】', '很喜歡') });
r = await rec.post(`/api/outreach/${dE?.id}/mark-sent`);
check('通訊軟體手動送出（不算進自動暫停）', r.status === 200, r.json);
r = await rec.post(`/api/outreach/${dE?.id}/bounced`, { note: `在 Telegram 看到 @tgE${run} 已停用` });
check('人工標退信，說明裡有帳號', r.status === 200, r.json);
r = await admin.get('/api/inbox?status=all');
const hasEMail = (items) => (items || []).filter((m) => [`刪除前來信一 ${run}`, `刪除前來信二 ${run}`].some((t) => (m.body_text || '').includes(t))).length;
check('刪除前：兩封信都在（含忽略的）', hasEMail(r.json?.items) === 2, r.json?.items?.length);
r = await admin.post(`/api/creators/${cE?.id}/erase`, { note: '本人來信要求刪除' });
check('依本人要求刪除', r.status === 200, r.json);
r = await admin.get('/api/inbox?status=all');
check('刪除後：他寄來、沒配對或被忽略的信都刪掉', r.status === 200 && hasEMail(r.json?.items) === 0, r.json?.items?.length);
au = await auditOf('outreach_bounced', dE?.id);
check('刪除後：退信說明（記在外聯底下）清掉', !!au && au.reason === null, au);

// ───── 排程 ─────
r = await raw('GET', '/__scheduled?cron=17+*+*+*+*');
check('每小時排程', r.status === 200, r.status + ' ' + r.text.slice(0, 120));
r = await raw('GET', '/__scheduled?cron=40+19+*+*+*');
check('每天排程', r.status === 200, r.status + ' ' + r.text.slice(0, 120));
r = await admin.get('/api/audit?action=retention_purge&limit=1');
check('每天排程有留紀錄', r.json?.items?.length === 1, r.json);

// ───── 首頁、看板、工作台、稽核 ─────
r = await rec.get('/api/home');
check('首頁（待辦、漏斗、寄送）', r.status === 200 && r.json?.funnel?.reached?.pending >= 1 && 'backup_age_days' in (r.json?.todo || {}) && r.json?.sending?.cap_me === 50, r.json);
r = await rec.get('/api/board');
check('看板 9 欄', r.status === 200 && r.json?.columns?.length === 9, r.json);
r = await rec.get('/api/board/qualified');
check('看板單一欄', r.status === 200 && Array.isArray(r.json?.items), r.json);
r = await rec.get('/api/workbench?mode=new');
check('工作台', r.status === 200 && Array.isArray(r.json?.items), r.json);
r = await rec.get('/api/team');
check('團隊名單', r.status === 200 && r.json?.items?.some((u) => u.id === recId), r.json);
r = await rec.get('/api/audit');
check('招募員只看到自己的稽核', r.status === 200 && r.json?.items?.length > 0 && r.json.items.every((i) => i.actor_id === recId), r.json?.items?.slice(0, 3));
r = await admin.get('/api/audit?limit=5');
check('稽核分頁', r.json?.items?.length === 5 && !!r.json?.next_cursor, r.json);
r = await admin.get(`/api/audit?limit=5&cursor=${r.json?.next_cursor}`);
check('稽核下一頁', r.json?.items?.length === 5, r.json);
r = await rec.post('/api/creators/bulk', { ids: [c2id, c5?.id], action: 'add_tag', tag_id: tagId, dry_run: true });
check('批次（預演）', r.status === 200 && r.json?.affected === 2, r.json);

// ───── 鎖帳號 ─────
const locker = new Client();
for (let i = 0; i < 5; i++) await locker.post('/api/auth/login', { email: `adm2${run}@test.example`, password: 'wrong password!!' });
r = await locker.post('/api/auth/login', { email: `adm2${run}@test.example`, password: PW });
check('密碼錯 5 次 → 鎖 15 分鐘（423）', r.status === 423 && r.json?.code === 'locked', r.json);

r = await admin.post('/api/auth/logout');
r = await admin.get('/api/me');
check('管理員登出', r.status === 401, r.status);

console.log(`本機整體測試：${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
