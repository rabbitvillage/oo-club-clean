/*
 * 業主處理儲值的入口（業主版-FR-006 P3）：只給 club 的管理端呼叫
 * ------------------------------------------------------------
 * 正式站：point/backend/admin-entry.js 的 PointAdmin 專用入口，只有綁了它的服務（club 的 POINT）呼叫得到，網路上沒有網址。
 * club 那邊先確認是管理員（backend/admin.js），再經服務連線呼叫這裡；point 這邊不另外開登入。
 * 這台電腦：club 的開發伺服器直接用這一份（tools/dev.mjs 的 POINT_DB）。
 *
 *   overview()                     要處理的（manual 訂單、配不上的轉入）、最近的訂單、點數包、開著的鏈
 *   setPacks(packs)                改點數包（只影響之後開的訂單；已經開的照開單時的價格）
 *   approve(訂單號, { actor, note })  業主確認錢收到了 → 入點（同一張訂單只入一次，走和對帳同一條路）
 *   dismiss(訂單號, { actor, note })  業主結案、不入點（例如已經退款給對方）
 *   handled(轉入代號, { actor, note }) 配不上的轉入：業主處理完了（例如另外手動入點、退回）
 * 每一個動作一定要寫原因；所有回傳都是一般的值（跨服務呼叫丟例外會掉欄位），錯誤是 { error, status }。
 */
import { CHAINS } from './chains.js';
import { show } from './amount.js';
import { ORDER_ID } from './store.js';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const bad = (error, status = 400) => ({ error, status });

export function makePointAdmin({ store, watcher, chains }) {
  const orderView = (o) => ({
    id: o.id, memberId: o.member_id, status: o.status, points: o.points, bonus: o.bonus, total: o.points + o.bonus, price: o.price,
    chain: o.chain, chainName: CHAINS[o.chain]?.name || o.chain, token: o.token, amount: show(o.amount4), address: o.address,
    tx: o.tx || null, createdAt: o.created_at, expiresAt: o.expires_at, creditedAt: o.credited_at || null, note: o.note || '', handledBy: o.handled_by || null,
  });
  const transferView = (t) => ({
    key: t.key, chain: t.chain, chainName: CHAINS[t.chain]?.name || t.chain, token: t.token, tx: t.tx, from: t.from_addr, amount: t.amount4 == null ? null : show(t.amount4),
    raw: t.raw, at: t.at, state: t.state, reason: t.reason, orderId: t.order_id || null, confirmations: t.confirmations, final: t.final === 1,
    handledAt: t.handled_at || null, handledBy: t.handled_by || null, handledNote: t.handled_note || '',
  });

  async function overview({ limit = 50 } = {}) {
    await store.init();
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const manual = await store.all("SELECT * FROM orders WHERE status = 'manual' ORDER BY updated_at DESC LIMIT 100");
    // 配不上的轉入（金額不對、早於訂單、付第二次）。逾時或取消後才付的（late）不列在這裡：它的訂單已經是 manual，處理訂單就好
    const stray = await store.all("SELECT * FROM transfers WHERE state = 'unmatched' AND handled_at IS NULL ORDER BY seen_at DESC LIMIT 100");
    const recent = await store.all('SELECT * FROM orders ORDER BY created_at DESC, rowid DESC LIMIT ?', n);
    const handled = await store.all('SELECT * FROM transfers WHERE handled_at IS NOT NULL ORDER BY handled_at DESC LIMIT 20');
    return {
      packs: await store.packs(),
      chains: chains.map((c) => ({ id: c.id, name: c.name, std: c.std, tokens: c.tokenList, address: c.address })),
      manual: manual.map(orderView), stray: stray.map(transferView), recent: recent.map(orderView), handled: handled.map(transferView),
    };
  }

  async function setPacks(list) {
    try { return { packs: await store.setPacks(list) }; } catch (e) { return bad(e.message, e.status || 400); }
  }

  async function approve(id, { actor, note } = {}) {
    if (!ORDER_ID.test(String(id))) return bad('訂單號不對。');
    const memo = clean(note, 200);
    if (!memo) return bad('一定要寫原因（例如：在區塊鏈瀏覽器確認過交易）。');
    const now = store.now();
    // 只有「要業主處理」的訂單可以確認；換成 paid 與寫原因是同一句（兩位業主同時按只有一位成功）
    const n = await store.run("UPDATE orders SET status = 'paid', paid_at = ?, note = ?, handled_by = ?, updated_at = ? WHERE id = ? AND status = 'manual'",
      now, `業主確認：${memo}`, clean(actor, 40), now, id);
    if (!n) return bad('這張訂單現在不是「要業主處理」的狀態。', 409);
    const ok = await watcher.credit(await store.orderById(id));   // 和對帳同一條路：club 帳本 topup:訂單號 只記一次
    const o = await store.orderById(id);
    return ok ? { order: orderView(o) } : bad(o.status === 'manual' ? `club 沒有入點：${o.note}` : '暫時連不上 club，下一輪對帳會再試。', 502);
  }

  async function dismiss(id, { actor, note } = {}) {
    if (!ORDER_ID.test(String(id))) return bad('訂單號不對。');
    const memo = clean(note, 200);
    if (!memo) return bad('一定要寫原因（例如：已經退款給對方）。');
    const now = store.now();
    const n = await store.run("UPDATE orders SET status = 'dismissed', note = ?, handled_by = ?, updated_at = ? WHERE id = ? AND status = 'manual'", `業主結案：${memo}`, clean(actor, 40), now, id);
    if (!n) return bad('這張訂單現在不是「要業主處理」的狀態。', 409);
    return { order: orderView(await store.orderById(id)) };
  }

  async function handled(key, { actor, note } = {}) {
    if (typeof key !== 'string' || !/^(tron|bsc|sol|eth):[\w-]{8,128}:\d{1,5}$/.test(key)) return bad('轉入的代號不對。');
    const memo = clean(note, 200);
    if (!memo) return bad('一定要寫怎麼處理的（例如：已經手動入點給某某、已經退回）。');
    const now = store.now();
    const n = await store.run("UPDATE transfers SET handled_at = ?, handled_by = ?, handled_note = ?, updated_at = ? WHERE key = ? AND state = 'unmatched' AND handled_at IS NULL", now, clean(actor, 40), memo, now, key);
    if (!n) return bad('這筆轉入已經處理過，或不需要處理。', 409);
    return { transfer: transferView(await store.transferOf(key)) };
  }

  return { overview, setPacks, approve, dismiss, handled };
}
