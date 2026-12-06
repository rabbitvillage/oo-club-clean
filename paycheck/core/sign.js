/*
 * 訊息簽章（業主版-FR-027）
 * ------------------------------------------------------------
 * 兩把不同的密鑰，各管一段：
 *   EYE_KEY   偵測機 → 驗證服務（kind = 'sighting'：看到一筆入帳）
 *   GRANT_KEY 驗證服務 → 開通服務（kind = 'grant'：這張訂單可以開通）
 * 偵測機拿不到 GRANT_KEY：就算偵測機被控制，也只能「回報看到入帳」，不能直接叫開通服務開通。
 *
 * 格式：{ v: 1, kind, at（毫秒）, nonce（一次性編號）, body, sig }
 * sig = HMAC-SHA256（密鑰, 除了 sig 以外的欄位，照鍵名排序的 JSON）
 * 收的一方檢查：版本、種類、簽章、時間在 ±5 分鐘內、nonce 沒用過。任何一項不對就丟掉。
 * 只用 WebCrypto：Cloudflare Workers 與 Node.js 都能跑。
 */

const enc = new TextEncoder();
export const MAX_SKEW_MS = 5 * 60 * 1000;

// 照鍵名排序的 JSON（兩邊算出來的字一定一樣）
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => (/^[0-9a-f]{64}$/.test(s) ? Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16)) : null);

async function hmacKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('密鑰至少 32 個字');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export function newNonce() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return hex(b);
}

export async function seal(secret, kind, body, { now = Date.now(), nonce = newNonce() } = {}) {
  const msg = { v: 1, kind, at: now, nonce, body };
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(canonical(msg)));
  return { ...msg, sig: hex(sig) };
}

/*
 * 打開一則訊息：通過回傳 body，不通過丟出錯誤（error.code 說明原因）。
 * seen：記錄用過的 nonce，要有 has(nonce)、add(nonce)（正式環境放資料庫，帶過期時間）。
 */
export async function unseal(secret, msg, { kind, now = Date.now(), seen, maxSkewMs = MAX_SKEW_MS }) {
  const no = (code) => Object.assign(new Error(`訊息不收：${code}`), { code });
  if (!msg || typeof msg !== 'object' || msg.v !== 1) throw no('version');
  if (msg.kind !== kind) throw no('kind');
  if (typeof msg.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(msg.nonce)) throw no('nonce');
  const sig = unhex(msg.sig);
  if (!sig) throw no('sig');
  const { sig: _drop, ...rest } = msg;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(canonical(rest)));
  if (!ok) throw no('sig');
  if (typeof msg.at !== 'number' || Math.abs(now - msg.at) > maxSkewMs) throw no('time');
  if (!seen) throw no('seen-missing');
  if (await seen.has(msg.nonce)) throw no('replay');
  await seen.add(msg.nonce);
  return msg.body;
}
