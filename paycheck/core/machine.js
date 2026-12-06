/*
 * 收款連結與狀態機（業主版-FR-027）
 * ------------------------------------------------------------
 * 顧客不會直接拿到收款碼：每張訂單發一個「收款連結」（只有一串隨機代碼，不含任何個資或金額），
 * 打開連結才看到收款碼與要付的金額。連結把「收款碼、哪位會員、哪張訂單、應付金額、什麼時候打開」綁在一起。
 * 偵測機看到一筆入帳時，就靠這些綁定推斷是誰付的（decide）：只有答案唯一才自動，其他一律轉人工。
 *
 * 連結的狀態：
 *   issued 已發連結 → opened 已打開收款碼 → paid 已確認付款 → granted 已開通
 *   旁支：expired 逾時、cancelled 已取消、manual 轉人工、rejected 已退回、revoked 已撤銷
 */
import { toCents } from './amount.js';

export const STATES = ['issued', 'opened', 'paid', 'granted', 'expired', 'cancelled', 'manual', 'rejected', 'revoked'];

// 每個狀態可以走到哪裡；表上沒有的一律不准
export const NEXT = {
  issued: ['opened', 'expired', 'cancelled'],
  opened: ['paid', 'manual', 'expired', 'cancelled'],
  expired: ['manual'],            // 錢在逾時後才到：只能人工
  manual: ['paid', 'rejected'],   // 業主決定
  paid: ['granted', 'revoked'],
  granted: ['revoked'],
  cancelled: [],
  rejected: [],
  revoked: [],
};

export function move(link, to, now, extra = {}) {
  if (!NEXT[link.state]?.includes(to)) throw Object.assign(new Error(`連結 ${link.token.slice(0, 6)}… 不能從 ${link.state} 變成 ${to}`), { code: 'state' });
  return { ...link, ...extra, state: to, updatedAt: now };
}

function newToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// 發一個收款連結。amount 是已經加好辨識尾數的金額文字（pickTail 挑的）
export function issue({ orderId, memberId, method, qrId, amount, now, ttlMs = 30 * 60 * 1000 }) {
  if (toCents(amount) === null) throw new Error('金額格式不對');
  for (const [k, v] of Object.entries({ orderId, memberId, method, qrId })) if (typeof v !== 'string' || !v) throw new Error(`缺少 ${k}`);
  return { token: newToken(), orderId, memberId, method, qrId, amount, state: 'issued', createdAt: now, expiresAt: now + ttlMs, openedAt: null, updatedAt: now };
}

/*
 * 顧客打開連結：第一次打開時記下時間（之後重新整理照樣給同一張碼、同一個金額）。
 * 回傳 { ok, link, reason }；ok 時 link 是更新後的連結，呼叫的人存回去，再把 qrId 對應的收款碼與 amount 顯示給顧客。
 */
export function open(link, now) {
  if (!link) return { ok: false, reason: '沒有這個收款連結' };
  if (link.state === 'opened') return now > link.expiresAt ? { ok: false, reason: '這個收款連結已經逾時，請重新下單' } : { ok: true, link };
  if (link.state !== 'issued') return { ok: false, reason: '這個收款連結已經不能用了' };
  if (now > link.expiresAt) return { ok: false, reason: '這個收款連結已經逾時，請重新下單' };
  return { ok: true, link: move(link, 'opened', now, { openedAt: now }) };
}

// 時間到的連結改成逾時（定時跑）
export function expireDue(links, now) {
  return links.filter((l) => (l.state === 'issued' || l.state === 'opened') && now > l.expiresAt).map((l) => move(l, 'expired', now));
}

/*
 * 挑尾數時要避開的金額：還在等付款的，加上逾時不到 holdMs 的（錢可能晚到，不能馬上把同一個金額給下一個人）。
 */
export function reservedAmounts(links, method, now, holdMs = 24 * 60 * 60 * 1000) {
  return links
    .filter((l) => l.method === method && (l.state === 'issued' || l.state === 'opened' || l.state === 'manual' || (l.state === 'expired' && now - l.expiresAt <= holdMs)))
    .map((l) => l.amount);
}

/*
 * 一筆入帳是誰付的。sighting：{ method, amount, paidAt }（已經通過 read.js 的檢查）
 * 回傳 { action: 'auto' | 'manual', reason, link }。只有「剛好一張、已打開、沒逾時、金額完全一樣、在上限內」才 auto。
 * cfg：autoCapCents 自動開通上限（分）；clockSkewMs 畫面上的時間只到分鐘、兩邊時鐘也可能差一點，給的寬限。
 */
export function decide(sighting, links, { autoCapCents, clockSkewMs = 2 * 60 * 1000 }) {
  if (!Number.isInteger(autoCapCents) || autoCapCents < 0) throw new Error('要設自動開通上限');
  const same = links.filter((l) => l.method === sighting.method && l.amount === sighting.amount);
  const live = same.filter((l) => l.state === 'opened' && l.openedAt !== null && l.openedAt <= sighting.paidAt + clockSkewMs && sighting.paidAt <= l.expiresAt + clockSkewMs);
  if (live.length > 1) return { action: 'manual', reason: '同時有好幾張訂單符合這個金額', link: null };
  if (live.length === 1) {
    const link = live[0];
    if (toCents(sighting.amount) > autoCapCents) return { action: 'manual', reason: '金額超過自動開通上限', link };
    return { action: 'auto', reason: '剛好一張已打開的訂單符合', link };
  }
  const late = same.filter((l) => l.state === 'expired' && l.openedAt !== null);
  if (late.length === 1) return { action: 'manual', reason: '錢在訂單逾時之後才到', link: late[0] };
  if (late.length > 1) return { action: 'manual', reason: '好幾張逾時的訂單符合這個金額', link: null };
  if (same.some((l) => l.state === 'issued')) return { action: 'manual', reason: '符合的訂單還沒打開過收款碼', link: null };
  return { action: 'manual', reason: '對不上任何訂單', link: null };
}
