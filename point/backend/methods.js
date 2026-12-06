/*
 * 付款方式（業主版-FR-008）：規格裡講過的全部列出來，接通的可以付、還沒接通的標「尚未開放」
 * ------------------------------------------------------------
 * 使用者 2026-11-22：「把文件裡面講過的所有幣種的支付方式、所有支付方式都列出來。有沒有接通無所謂，預留接通管道就好。」
 * 規格（Docs/plan/業主交付版-訂閱會員系統規格.md）第 7、8 節：
 *   穩定幣：USDT、USDC，四條鏈（TRON 只收 USDT），錢直接進業主的錢包 → chains.js；有填收款地址的鏈才開放
 *   法幣：USD、NTD、RMB，經金流公司（還沒定，做成可以替換的零件）→ 下面的 FIAT 與 PROVIDERS
 *
 * 金流的接通管道：point.config.json 的 fiat 寫「這種貨幣用哪一家」（例如 { "NTD": "某家的代號" }），
 * PROVIDERS 裡要有那一家的零件（開單、收付款通知、對帳），那種貨幣才開放。現在一家都還沒有：全部是「尚未開放」。
 * 零件要做的事（之後接的時候照這個介面寫）：
 *   create({ order, amount, currency, returnUrl }) → { redirect }   開單，回傳讓會員去付款的網址
 *   verify(request) → { orderId, amount, currency, paid, ref }      收到金流公司的付款通知時，核對簽章與內容
 * 入點一律走和穩定幣同一條路（watch.js 的 credit：club 帳本 topup:訂單號 只記一次）。
 */
import { CHAINS, CHAIN_ORDER } from './chains.js';

export const FIAT = {
  USD: { code: 'USD', name: '美元', symbol: 'US$', decimals: 2 },
  NTD: { code: 'NTD', name: '新台幣', symbol: 'NT$', decimals: 0 },
  RMB: { code: 'RMB', name: '人民幣', symbol: '¥', decimals: 2 },
};
export const FIAT_ORDER = ['USD', 'NTD', 'RMB'];

// 已經寫好的金流零件（代號 → 零件）。現在是空的
export const PROVIDERS = {};

// 全部的付款方式與能不能用。chains：開著的鏈（chains.js 的 openChains）；fiatConfig：point.config.json 的 fiat
export function listMethods(chains = [], fiatConfig = {}) {
  const open = new Set(chains.map((c) => c.id));
  return {
    crypto: CHAIN_ORDER.map((id) => ({ id, name: CHAINS[id].name, std: CHAINS[id].std, note: CHAINS[id].note, tokens: Object.keys(CHAINS[id].tokens), open: open.has(id) })),
    fiat: FIAT_ORDER.map((code) => ({ ...FIAT[code], open: !!(fiatConfig[code] && PROVIDERS[fiatConfig[code]]) })),
  };
}
