// 跟後端說話的唯一入口。規則照 crm/API.md 第 0 節：
// ・不是 GET 的請求一律帶 X-CRM: 1（擋跨站請求）
// ・錯誤一律是 { code, message, …}，這裡轉成 ApiError，畫面用 code 查字典
// ・401 代表沒登入或逾時：通知外框回登入頁

export class ApiError extends Error {
  constructor(status, body) {
    super((body && body.message) || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body && typeof body === 'object' ? body : {};
    this.code = this.body.code || (status === 0 ? 'network' : `http_${status}`);
  }
}

const authListeners = new Set();
export function onAuthRequired(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

export async function request(method, path, { body, raw, headers: extra, quiet401 = false, signal } = {}) {
  const headers = { Accept: 'application/json', ...(extra || {}) };
  if (method !== 'GET' && method !== 'HEAD') headers['X-CRM'] = '1';
  let payload;
  if (raw !== undefined) {
    payload = raw;
    headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store', signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError(0, { code: 'network' });
  }
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) {
    try { data = await res.json(); } catch { data = null; }
  } else {
    const text = await res.text().catch(() => '');
    data = text ? { message: text.slice(0, 300) } : null;
  }
  if (!res.ok) {
    const err = new ApiError(res.status, data);
    if (res.status === 401 && !quiet401) authListeners.forEach((fn) => fn(err));
    throw err;
  }
  return data;
}

export const api = {
  get: (path, opts) => request('GET', path, opts),
  post: (path, body, opts) => request('POST', path, { ...opts, body }),
  patch: (path, body, opts) => request('PATCH', path, { ...opts, body }),
  del: (path, opts) => request('DELETE', path, opts),
};

// 組查詢字串：空值不送
export function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v)) { if (v.length) u.set(k, v.join(',')); continue; }
    u.set(k, v === true ? '1' : String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}
