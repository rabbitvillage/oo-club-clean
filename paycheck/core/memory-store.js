/*
 * 放在記憶體的 store（業主版-FR-027）：給檢查用，也當作正式環境（D1）要實作哪些東西的範本。
 * 正式環境：驗證服務與開通服務各用自己的資料庫；開通服務對帳本只需要讀。
 */
export function memoryStore() {
  const links = new Map(), trades = new Map(), grants = new Map();
  const outbox = [], alerts = [];
  const set = () => { const s = new Set(); return { has: async (k) => s.has(k), add: async (k) => { s.add(k); } }; };
  return {
    eyeSeen: set(),
    grantSeen: set(),
    put: (link) => links.set(link.token, link),
    get: (token) => links.get(token),
    links: async () => [...links.values()],
    trade: async (tradeNo) => trades.get(tradeNo) || null,
    async commit({ trade, link, outbox: msg, alert }) {
      if (trade) {
        if (trades.has(trade.tradeNo)) throw Object.assign(new Error('同一筆交易寫兩次'), { code: 'dup' });   // 正式環境是 PRIMARY KEY
        trades.set(trade.tradeNo, trade);
      }
      if (link) links.set(link.token, link);
      if (msg) outbox.push(msg);
      if (alert) alerts.push(alert);
    },
    granted: async (orderId) => grants.has(orderId),
    markGranted: async (g) => { grants.set(g.orderId, g); },
    outbox,
    alerts,
    grants,
  };
}
