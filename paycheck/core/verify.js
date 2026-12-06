/*
 * 驗證服務（業主版-FR-027）：收偵測機的回報 → 判斷是誰付的 → 寫帳 → 送出開通訊息
 * ------------------------------------------------------------
 * 驗證服務自己不開通任何東西。它只做三件事，而且寫帳與「要送的開通訊息」放進同一批寫入（store.commit），
 * 不會發生「記了已付款、開通訊息卻沒送」（outbox：訊息先存起來，再由背景送出）。
 *
 * store 要有（正式環境用 D1 實作，檢查用 memory-store.js）：
 *   eyeSeen：has/add（偵測機訊息用過的 nonce）
 *   links()：全部還有用的收款連結
 *   trade(tradeNo)：這筆交易處理過沒（帳本）
 *   commit({ trade, link, outbox, alert })：同一批寫入
 */
import { unseal, seal } from './sign.js';
import { checkSighting } from './read.js';
import { decide, move } from './machine.js';

export async function receive(msg, { eyeKey, grantKey, store, now = Date.now(), autoCapCents, tzOffsetMs }) {
  let body;
  try {
    body = await unseal(eyeKey, msg, { kind: 'sighting', now, seen: store.eyeSeen });
  } catch (e) {
    return { action: 'drop', reason: e.code || 'bad' };            // 簽章、時間、重送不對：連帳都不記（不能信它說的任何東西）
  }
  const c = checkSighting(body, { now, tzOffsetMs });
  if (!c.ok) {
    await store.commit({ alert: { at: now, reason: c.reason, raw: body } });
    return { action: 'manual', reason: c.reason };
  }
  const s = c.sighting;
  if (await store.trade(s.tradeNo)) return { action: 'ignore', reason: '這筆入帳已經處理過' };

  const d = decide(s, await store.links(), { autoCapCents });
  if (d.action === 'auto') {
    const link = move(d.link, 'paid', now, { tradeNo: s.tradeNo });
    const grant = await seal(grantKey, 'grant', { orderId: link.orderId, memberId: link.memberId, tradeNo: s.tradeNo, amount: s.amount }, { now });
    await store.commit({
      trade: { tradeNo: s.tradeNo, method: s.method, amount: s.amount, paidAt: s.paidAt, orderId: link.orderId, status: 'paid', reason: d.reason, at: now },
      link,
      outbox: grant,
    });
    return { action: 'auto', orderId: link.orderId };
  }
  const link = d.link && d.link.state === 'opened' ? move(d.link, 'manual', now, { tradeNo: s.tradeNo }) : null;
  await store.commit({
    trade: { tradeNo: s.tradeNo, method: s.method, amount: s.amount, paidAt: s.paidAt, orderId: d.link ? d.link.orderId : null, status: 'manual', reason: d.reason, at: now },
    link,
    alert: { at: now, reason: d.reason, tradeNo: s.tradeNo },
  });
  return { action: 'manual', reason: d.reason, orderId: d.link ? d.link.orderId : null };
}
