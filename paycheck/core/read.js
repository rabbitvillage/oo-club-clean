/*
 * 偵測機回報的入帳，先檢查讀得可不可靠（業主版-FR-027）
 * ------------------------------------------------------------
 * 偵測機每筆入帳至少讀兩次（隔一小段時間），每次讀出 { tradeNo 交易編號, amount 金額, paidAt 入帳時間 }。
 * 這裡檢查：
 *   1. 每個字都認得（unknown = false）。偵測機遇到認不出的字不會猜，會標 unknown。
 *   2. 至少兩次，而且每次讀到的完全一樣。
 *   3. 金額是「數字＋兩位小數」，大於 0。
 *   4. 交易編號全是數字、長度在範圍內，開頭 8 碼是日期，而且和入帳時間是同一天（前後差一天內，處理跨午夜與時區）。
 *   5. 入帳時間不在未來、也不是太久以前（太舊的交給每日對帳，不自動）。
 * 任何一項不過 → 不自動，轉人工（理由寫清楚）。
 * 支付寶畫面上交易編號的實際長度，拿到真的收款碼後再校正 TRADE_NO（現在先放寬到 24～40 碼）。
 */
import { toCents } from './amount.js';

export const TRADE_NO = /^\d{24,40}$/;
const DAY = 24 * 60 * 60 * 1000;

// 交易編號開頭的日期（yyyyMMdd）→ 那天 0 點（UTC 毫秒）；不是合理日期回 null
function tradeDay(tradeNo) {
  const y = +tradeNo.slice(0, 4), m = +tradeNo.slice(4, 6), d = +tradeNo.slice(6, 8);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t : null;
}

export function checkSighting(s, { now, maxAgeMs = 48 * 60 * 60 * 1000, futureMs = 2 * 60 * 1000, tzOffsetMs = 8 * 60 * 60 * 1000 }) {
  const bad = (reason) => ({ ok: false, reason });
  if (!s || typeof s.method !== 'string' || !s.method) return bad('沒有寫收款方式');
  if (s.unknown) return bad('畫面上有認不出的字');
  const reads = Array.isArray(s.reads) ? s.reads : [];
  if (reads.length < 2) return bad('只讀到一次，要至少兩次一樣才算');
  const [first] = reads;
  if (!reads.every((r) => r && r.tradeNo === first.tradeNo && r.amount === first.amount && r.paidAt === first.paidAt)) return bad('前後讀到的不一樣');
  const { tradeNo, amount, paidAt } = first;
  const cents = toCents(amount);
  if (cents === null || cents <= 0) return bad('金額格式不對');
  if (typeof tradeNo !== 'string' || !TRADE_NO.test(tradeNo)) return bad('交易編號格式不對');
  const day = tradeDay(tradeNo);
  if (day === null) return bad('交易編號開頭不是日期');
  if (!Number.isInteger(paidAt)) return bad('入帳時間讀不出來');
  const localDay = Math.floor((paidAt + tzOffsetMs) / DAY) * DAY;
  if (Math.abs(localDay - day) > DAY) return bad('交易編號的日期和入帳時間對不上');
  if (paidAt > now + futureMs) return bad('入帳時間在未來');
  if (now - paidAt > maxAgeMs) return bad('入帳時間太久以前，交給每日對帳');
  return { ok: true, sighting: { method: s.method, tradeNo, amount, paidAt } };
}
