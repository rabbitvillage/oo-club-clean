/*
 * 開通服務（業主版-FR-027）：全站唯一能開通的地方
 * ------------------------------------------------------------
 * 沒有公開網址，只從佇列收「開通訊息」。收到之後不盲信，自己再確認一次：
 *   1. 用 GRANT_KEY 驗簽章、時間、nonce 沒用過（偵測機沒有這把鑰匙）。
 *   2. 回頭查帳本：這筆交易確實記成 paid，而且訂單編號、金額和訊息一模一樣。
 *   3. 同一張訂單只開通一次（重送、佇列重複投遞都只算一次）。
 * 三項都過才呼叫 grant(orderId)：在業主版裡就是 FR-017 原本的「確認收款」，方案生效、影片解鎖、打賞送出都在那裡。
 *
 * store 要有：grantSeen（has/add）、trade(tradeNo)、granted(orderId)、markGranted({ orderId, tradeNo, at })
 */
import { unseal } from './sign.js';

export async function consume(msg, { grantKey, store, grant, now = Date.now() }) {
  let body;
  try {
    body = await unseal(grantKey, msg, { kind: 'grant', now, seen: store.grantSeen });
  } catch (e) {
    return { ok: false, reason: e.code || 'bad' };
  }
  const rec = await store.trade(body.tradeNo);
  if (!rec || rec.status !== 'paid' || rec.orderId !== body.orderId || rec.amount !== body.amount) return { ok: false, reason: 'ledger' };
  if (await store.granted(body.orderId)) return { ok: true, repeat: true, orderId: body.orderId };
  await grant(body.orderId);
  await store.markGranted({ orderId: body.orderId, tradeNo: body.tradeNo, at: now });
  return { ok: true, orderId: body.orderId };
}
