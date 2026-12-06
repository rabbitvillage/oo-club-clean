/*
 * 對帳：看鏈上的轉入，配上訂單，確認夠了就到 club 入點（業主版-FR-006）
 * ------------------------------------------------------------
 * Cloudflare 的排程每分鐘跑一次 sweep()（point/backend/worker.js）；這台電腦由開發伺服器與檢查呼叫。
 *
 * 一筆轉入要「全部」符合才會配上訂單、入點：
 *   1. 代幣合約是 chains.js 寫死的官方 USDT／USDC（假幣、仿冒幣的合約不同，直接略過，不記錄）
 *   2. 收款人是那條鏈的收款地址
 *   3. 金額換成萬分之一之後，剛好等於某一張訂單的金額（沒有更細的零頭）
 *   4. 轉帳時間（區塊時間）在那張訂單建立之後；在到期之前才算準時
 *   5. 確認數夠（chains.js 的 confirm；Solana 要 finalized）
 *   6. 這筆轉帳沒有配過別的訂單（transfers.key 是主鍵、orders.transfer 唯一）
 * 配不上的（金額不對、早於訂單、同一張訂單付了第二次）記成 unmatched；準時以外的（逾時、取消之後才付）訂單轉 manual，都交給業主處理（P3 的管理端）。
 *
 * providers：每條鏈一個「讀轉入」的零件，回傳
 *   [{ tx, index, contract, from, to, raw, at, confirmations, final }]
 *   tx 交易雜湊、index 同一筆交易裡第幾次轉帳、raw 最小單位的整數（字串）、at 區塊時間（毫秒）
 * 真的鏈上零件是 P2；這台電腦與檢查用 point/tools/fake-chain.mjs。零件給的資料一律當成不可信，這裡再檢查一次。
 */
import { CHAINS, sameAddress, confirmed } from './chains.js';
import { toAmount4, show } from './amount.js';
import { LOCK_MS } from './store.js';

export const LATE_MS = 24 * 3600 * 1000;   // 訂單到期後還繼續看 24 小時（逾時才付的錢，要記下來給業主）

// 這筆轉入是哪一種幣（照合約認，不照名字）
const tokenOf = (chain, contract) => Object.entries(CHAINS[chain].tokens).find(([, t]) => sameAddress(chain, t.contract, contract))?.[0] || null;
const shape = (t) => t && typeof t.tx === 'string' && /^[\w-]{8,128}$/.test(t.tx) && Number.isInteger(t.index ?? 0) && (t.index ?? 0) >= 0 && (t.index ?? 0) < 100000
  && typeof t.to === 'string' && typeof t.contract === 'string' && /^\d{1,78}$/.test(String(t.raw)) && Number.isFinite(t.at);

/*
 * club：{ credit({ orderId, memberId, points, note }) }，正式站是服務連線、這台電腦是 backend/point-bridge.js。
 * 錯誤可能是丟出來的例外，也可能是回傳的 { error, status }（跨服務呼叫用這種），兩種都接
 */
export function makeWatcher({ store, chains, providers, club, log = () => {} }) {
  const byId = new Map(chains.map((c) => [c.id, c]));

  // 一筆轉入（已經確認過形狀、合約、收款人）：記下來；新的就配訂單；舊的就更新確認數
  async function take(chain, t, token) {
    const key = `${chain}:${t.tx}:${t.index ?? 0}`;
    const now = store.now();
    const conf = Math.max(0, Math.floor(Number(t.confirmations) || 0)), fin = t.final === true ? 1 : 0;
    const old = await store.transferOf(key);
    if (old) {
      await store.run('UPDATE transfers SET confirmations = MAX(confirmations, ?), final = MAX(final, ?), updated_at = ? WHERE key = ?', conf, fin, now, key);
      if (old.state === 'matched' && old.order_id && confirmed(chain, { confirmations: Math.max(conf, old.confirmations), final: fin === 1 || old.final === 1 })) {
        await store.run("UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ? AND status = 'seen' AND transfer = ?", now, now, old.order_id, key);
      }
      return;
    }
    const decimals = CHAINS[chain].tokens[token].decimals;
    const amount4 = toAmount4(t.raw, decimals);
    // 同一條鏈、同一種幣、同一個地址、同一個金額、轉帳前 7 天內開的訂單（尾數 7 天內不重複，所以最多一張）
    const order = amount4 === null ? null : await store.one('SELECT * FROM orders WHERE chain = ? AND token = ? AND address = ? AND amount4 = ? AND created_at <= ? AND created_at > ? ORDER BY created_at DESC LIMIT 1',
      chain, token, byId.get(chain).address, amount4, t.at, t.at - LOCK_MS);
    let state = 'unmatched', reason = 'amount', orderId = null;
    if (!order) {
      // 金額配得上、但轉帳比訂單早：不是這張訂單的錢
      if (amount4 !== null && (await store.one('SELECT 1 AS x FROM orders WHERE chain = ? AND token = ? AND address = ? AND amount4 = ? AND created_at > ?', chain, token, byId.get(chain).address, amount4, t.at))) reason = 'before';
    } else if (order.transfer) {
      reason = 'again';   // 這張訂單已經配過一筆了：第二次付款交給業主
    } else {
      orderId = order.id;
      const onTime = t.at <= order.expires_at && order.status !== 'cancelled';
      state = onTime ? 'matched' : 'late';
      reason = onTime ? '' : order.status === 'cancelled' ? 'cancelled' : 'late';
    }
    // 先記轉入（主鍵擋掉同一筆被兩次排程同時記），再換訂單的狀態
    try {
      await store.run(`INSERT INTO transfers (key, chain, token, tx, from_addr, to_addr, raw, amount4, at, confirmations, final, state, reason, order_id, seen_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, key, chain, token, t.tx, String(t.from || '').slice(0, 128), t.to, String(t.raw), amount4, t.at, conf, fin, state, reason, orderId, now, now);
    } catch (e) {
      if (/transfers\.key|UNIQUE/.test(e.message)) return;   // 另一次排程剛好先記了
      throw e;
    }
    if (!orderId) { log(`[對帳] 配不上的轉入 ${key}（${reason}）`); return; }
    const next = state === 'late' ? 'manual' : confirmed(chain, { confirmations: conf, final: fin === 1 }) ? 'paid' : 'seen';
    const note = state === 'late' ? (reason === 'cancelled' ? '取消之後才付款，請業主確認' : '逾時才付款，請業主確認') : '';
    const n = await store.run(`UPDATE orders SET transfer = ?, tx = ?, status = ?, seen_at = ?, paid_at = ?, note = CASE WHEN ? = '' THEN note ELSE ? END, updated_at = ?
      WHERE id = ? AND transfer IS NULL AND status IN ('open', 'expired', 'cancelled')`, key, t.tx, next, now, next === 'paid' ? now : null, note, note, now, orderId);
    if (!n) await store.run("UPDATE transfers SET state = 'unmatched', reason = 'again', order_id = NULL WHERE key = ?", key);
    else log(`[對帳] 訂單 ${orderId} 配上轉入 ${key} → ${next}`);
  }

  // 確認了的訂單到 club 入點。club 拒絕（內容不對、沒有這位會員）→ 轉 manual；連不上 → 留著下次再試
  async function credit(o) {
    let r, err = null;
    try { r = await club.credit({ orderId: o.id, memberId: o.member_id, points: o.points + o.bonus, note: `${(o.points + o.bonus).toLocaleString('en-US')} 點（${show(o.amount4)} ${o.token}，${CHAINS[o.chain].name}，訂單 ${o.id}）` }); }
    catch (e) { err = e; }
    if (!err && r && r.error) err = { message: r.error, status: r.status };
    const now = store.now();
    if (err) {
      if (err.status >= 400 && err.status < 500) {
        await store.run("UPDATE orders SET status = 'manual', note = ?, updated_at = ? WHERE id = ? AND status = 'paid'", `club 拒絕入點：${String(err.message).slice(0, 120)}`, now, o.id);
      }
      log(`[對帳] 訂單 ${o.id} 入點沒成功：${err.message}`);
      return false;
    }
    await store.run("UPDATE orders SET status = 'credited', credited_at = ?, ledger_id = ?, updated_at = ? WHERE id = ? AND status = 'paid'", now, String(r.id || ''), now, o.id);
    log(`[對帳] 訂單 ${o.id} 已入點`);
    return true;
  }

  // 一輪：逾時的訂單標成 expired → 每條鏈看轉入 → 確認夠的入點。回傳這一輪做了什麼（檢查用）
  async function sweep() {
    await store.init();
    const now = store.now();
    await store.run("UPDATE orders SET status = 'expired', updated_at = ? WHERE status = 'open' AND expires_at <= ?", now, now);
    const out = { chains: 0, transfers: 0, credited: 0, errors: [] };
    for (const c of chains) {
      // 這條鏈有要等的訂單才看：還沒付的、等確認的，與 24 小時內到期或取消的（逾時才付的錢）
      const since = await store.one(`SELECT MIN(created_at) AS t FROM orders WHERE chain = ? AND (status IN ('open', 'seen') OR (status IN ('expired', 'cancelled') AND expires_at > ?))`, c.id, now - LATE_MS);
      const pending = await store.one("SELECT COUNT(*) AS n FROM transfers WHERE chain = ? AND state = 'matched' AND order_id IN (SELECT id FROM orders WHERE status = 'seen')", c.id);
      if (!since?.t && !pending?.n) continue;
      const provider = providers[c.id];
      if (!provider) { out.errors.push(`${c.id}：沒有讀轉入的零件`); continue; }
      out.chains++;
      let list;
      try {
        list = await provider.transfers({ address: c.address, contracts: Object.values(CHAINS[c.id].tokens).map((t) => t.contract), since: (since?.t || now - LATE_MS) - 60000 });
      } catch (e) { out.errors.push(`${c.id}：${e.message}`); continue; }
      for (const t of Array.isArray(list) ? list : []) {
        if (!shape(t)) continue;
        const token = tokenOf(c.id, t.contract);
        if (!token || !sameAddress(c.id, t.to, c.address)) continue;
        try { await take(c.id, t, token); out.transfers++; }
        catch (e) { out.errors.push(`${c.id}：${e.message}`); }
      }
    }
    for (const o of await store.all("SELECT * FROM orders WHERE status = 'paid' ORDER BY paid_at LIMIT 50")) if (await credit(o)) out.credited++;
    return out;
  }

  return { sweep, credit };
}
