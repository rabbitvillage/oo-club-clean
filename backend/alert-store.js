/*
 * 下載警示的名單（業主版-FR-021）：看門後台（backend/guard.js）判斷到「疑似」以上的那一次觀看，存一列在 download_alerts（資料庫第 17 組）
 * ------------------------------------------------------------
 * 一位會員 × 一支影片 × 一次觀看，只有一列；同一次觀看等級升高時更新那一列（升高時如果業主已經標過，重新變成「沒處理」）。
 * 業主在管理端「會員制度 → 下載警示」看、標「誤判」或「已處理」（backend/club-api.js 的 /api/admin/club/alerts）。
 * 留 90 天（和流量統計一樣），管理端讀名單時順手清掉更舊的。
 * 存的東西：等級、分數、中了哪幾項與數字、國家、網路業者的編號、瀏覽器的自我介紹。不存 IP。
 */
export const ALERT_KEEP_DAYS = 90;
export const ALERT_STATUS = ['open', 'false', 'done'];   // 沒處理、誤判、已處理

export function makeAlertStore({ init, q, all, one, run, hex, fail, clock }) {
  const iso = (ms) => new Date(ms).toISOString();
  const json = (x) => { try { return JSON.parse(x); } catch { return null; } };
  const rowOut = (r) => ({
    id: r.id, memberId: r.member_id, memberName: r.member_name || '', memberEmail: r.member_email || '', videoId: r.video_id, watch: r.watch,
    level: r.level, score: r.score, signals: json(r.signals) || {}, facts: json(r.facts) || {}, status: r.status, note: r.note,
    firstAt: r.first_at, lastAt: r.last_at, handledAt: r.handled_at,
  });

  // 看門後台判斷到「疑似」以上：寫進名單（同一次觀看更新同一列）。out 是 backend/guard-rules.js 的 apply 回傳的那一包
  async function saveAlert(memberId, out) {
    await init();
    const t = iso(clock());
    await run(`INSERT INTO download_alerts (id, member_id, video_id, watch, level, score, signals, facts, status, note, first_at, last_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)
      ON CONFLICT (member_id, video_id, watch) DO UPDATE SET
        status = CASE WHEN excluded.level > download_alerts.level THEN 'open' ELSE download_alerts.status END,
        handled_at = CASE WHEN excluded.level > download_alerts.level THEN NULL ELSE download_alerts.handled_at END,
        level = MAX(download_alerts.level, excluded.level), score = MAX(download_alerts.score, excluded.score),
        signals = excluded.signals, facts = excluded.facts, last_at = excluded.last_at`,
      'g' + hex(), memberId, out.video, out.watch, out.level, out.score, JSON.stringify(out.sig || {}), JSON.stringify(out.facts || {}), iso(out.first || clock()), t);
  }

  // 名單：status = open（沒處理的）或 all；新的在上面。cursor 是上一頁最後一列的 last_at|id
  async function listAlerts({ status = 'open', cursor = '', limit = 50 } = {}) {
    await init();
    const n = Math.max(1, Math.min(100, Number(limit) || 50));
    await run('DELETE FROM download_alerts WHERE last_at < ?', iso(clock() - ALERT_KEEP_DAYS * 86400e3));
    const [cAt, cId] = String(cursor || '').split('|');
    const rows = await all(`SELECT a.*, m.name AS member_name, m.email AS member_email FROM download_alerts a LEFT JOIN members m ON m.id = a.member_id
      WHERE (? = 'all' OR a.status = 'open') AND (? = '' OR a.last_at < ? OR (a.last_at = ? AND a.id < ?))
      ORDER BY a.last_at DESC, a.id DESC LIMIT ?`, status === 'all' ? 'all' : 'open', cAt || '', cAt || '', cAt || '', cId || '', n + 1);
    const items = rows.slice(0, n).map(rowOut);
    const last = rows.length > n ? rows[n - 1] : null;
    return { items, next: last ? `${last.last_at}|${last.id}` : null };
  }

  // 業主標一列：false 誤判、done 已處理、open 改回沒處理。note 是給自己看的備註
  async function markAlert(id, { status, note } = {}) {
    if (!/^g[0-9a-f]{10}$/.test(String(id))) throw fail('沒有這一列。', 404);
    if (!ALERT_STATUS.includes(status)) throw fail('狀態不對。');
    await init();
    const row = await one('SELECT id FROM download_alerts WHERE id = ?', id);
    if (!row) throw fail('沒有這一列。', 404);
    await run('UPDATE download_alerts SET status = ?, note = ?, handled_at = ? WHERE id = ?', status, String(note || '').slice(0, 200), status === 'open' ? null : iso(clock()), id);
    return rowOut(await one('SELECT a.*, m.name AS member_name, m.email AS member_email FROM download_alerts a LEFT JOIN members m ON m.id = a.member_id WHERE a.id = ?', id));
  }

  // 沒處理的有幾列（管理端「下載警示」分頁旁邊的數字）
  async function alertPending() {
    await init();
    return (await one("SELECT COUNT(*) AS n FROM download_alerts WHERE status = 'open'"))?.n || 0;
  }

  return { saveAlert, listAlerts, markAlert, alertPending };
}
