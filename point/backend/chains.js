/*
 * 收哪幾條鏈、哪幾種幣（業主版-FR-006）
 * ------------------------------------------------------------
 * 使用者 2026-11-21：「四條鏈全部」。TRON 只收 USDT（USDC 的發行商已經停止在 TRON 上發行）。
 *
 * contract 是官方代幣的合約（Solana 是代幣的 mint『發行位址』）。認一筆轉帳時「合約一定要完全等於這裡寫的」：
 * 名字叫 USDT 的假幣、別人發的仿冒幣，合約都不一樣，不會被當成付款。
 * ⚠ 上線（P4）前要逐一向發行商官方頁面查證這 7 個合約（Tether：tether.to；Circle：developers.circle.com 的 USDC 合約清單），
 *   查證的日期與網址寫進 FR。這份清單由程式寫死、跟著部署走，網頁上改不了。
 *
 * decimals 是代幣的小數位數：轉帳在鏈上記的是整數（例如 6 位小數的 10.0137 USDT 記成 10013700）。
 * BNB Chain 上的 USDT、USDC 是 18 位小數，和另外三條不同。
 *
 * confirm：要幾次確認才算數（之後再被鏈改寫的機會已經很小）。Solana 不數次數，要等到 finalized『最終確定』。
 * evm：地址是 0x 開頭的那一種（以太坊、BNB Chain）；比對地址時不分大小寫。
 */
export const CHAINS = {
  tron: {
    name: 'TRON', std: 'TRC-20', note: '只收 USDT', confirm: 20, evm: false,
    tokens: { USDT: { contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6 } },
  },
  bsc: {
    name: 'BNB Chain', std: 'BEP-20', note: '手續費低', confirm: 15, evm: true,
    tokens: {
      USDT: { contract: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      USDC: { contract: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    },
  },
  sol: {
    name: 'Solana', std: 'SPL', note: '手續費低、入帳快', confirm: 'finalized', evm: false,
    tokens: {
      USDT: { contract: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
      USDC: { contract: 'EPjFWJd5AufqSSqeM2qJt1MEJ7jfBMx8g1BGR3hhR8s', decimals: 6 },
    },
  },
  eth: {
    name: 'Ethereum', std: 'ERC-20', note: '手續費可能好幾美元，小額不划算', confirm: 12, evm: true,
    tokens: {
      USDT: { contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      USDC: { contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
    },
  },
};
export const CHAIN_ORDER = ['tron', 'bsc', 'sol', 'eth'];   // 畫面上的順序
export const TOKENS = ['USDT', 'USDC'];

// 地址的樣子（只擋明顯打錯的；真正的對錯由鏈決定）
const ADDRESS = {
  tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  bsc: /^0x[0-9a-fA-F]{40}$/,
  eth: /^0x[0-9a-fA-F]{40}$/,
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
};
export const validAddress = (chain, a) => typeof a === 'string' && !!ADDRESS[chain] && ADDRESS[chain].test(a);

// 兩個地址（或合約）是不是同一個：0x 那一種不分大小寫；其他的大小寫有意義
export const sameAddress = (chain, a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return CHAINS[chain]?.evm ? a.toLowerCase() === b.toLowerCase() : a === b;
};

// 這一筆轉帳的確認夠不夠：Solana 看 final；其他看確認次數
export const confirmed = (chain, t) => (CHAINS[chain].confirm === 'finalized' ? t.final === true : Number(t.confirmations) >= CHAINS[chain].confirm);

/*
 * 這個服務實際開了哪幾條鏈：設定檔（point.config.json 的 receive）有填收款地址的才開。
 * 地址不對的樣子 → 整個設定不能用（啟動時就停下來），不會悄悄關掉某一條鏈
 */
export function openChains(receive = {}) {
  const out = [];
  for (const id of CHAIN_ORDER) {
    const addr = receive[id];
    if (!addr) continue;
    if (!validAddress(id, addr)) throw new Error(`收款地址的樣子不對：${id}（請檢查 point.config.json 的 receive）`);
    out.push({ id, ...CHAINS[id], address: addr, tokenList: Object.keys(CHAINS[id].tokens) });
  }
  return out;
}
