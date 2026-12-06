/*
 * 付款系統的計算規則（業主版-FR-017）：純計算，不碰資料庫、不碰網路
 * ------------------------------------------------------------
 * 點數制作廢（使用者 2026-11-29）：價錢直接用錢標。系統裡的金額一律是「計價貨幣的分」（0.01 元）的整數，
 * 舊的點數數字直接沿用（1 點 = 0.01 元；舊規格的例子本來就是 100 點 = 1 美元）。規格：Docs/plan/業主交付版-付款系統規格.md。
 *
 * 這裡回答：
 *   - 收款方式的設定合不合理（payOf：業主存的設定 → 一份完整的設定；payProblem：業主要存的設定哪裡不對）
 *   - 這張訂單要付多少（payAmount：換成收款方式的貨幣、無條件進位到 0.01、加上辨識尾數）
 *   - 單買影片打幾折（bestOff、freeRank、discounted）
 * 收款貨幣的換算用整數算（百萬分之一為單位、BigInt），不會有小數誤差。
 */
export const KINDS = ['plan', 'video', 'tip', 'custom'];             // 方案、單買影片、打賞、客製影片（業主版-FR-026）
export const OPEN = 'open', CLAIMED = 'claimed', PAID = 'paid', CANCELLED = 'cancelled', REJECTED = 'rejected', EXPIRED = 'expired';
export const STATUSES = [OPEN, CLAIMED, PAID, CANCELLED, REJECTED, EXPIRED];
export const CONFIRMABLE = [OPEN, CLAIMED, EXPIRED];                 // 業主還可以確認收款的（逾時的錢如果其實有到，照樣可以確認）
export const MAX_RATE = 100000 * 1000000;                           // 匯率最多 1 : 100,000（百萬分之一為單位）
export const TAIL_SLOTS = { 2: 49, 4: 99 };                         // 辨識尾數有幾格：收款碼加 0.01～0.49，穩定幣加 0.0001～0.0099
export const PIC = /^q[0-9a-f]{10}\.(png|jpg|webp)$/;               // 收款碼圖片的檔名（存在 R2 的 pay/ 底下）

// 收穩定幣的鏈（規格第 7 節）：TRON 只收 USDT
export const CHAINS = Object.freeze([
  { id: 'usdt-trc20', token: 'USDT', chain: 'TRON', std: 'TRC-20', addr: 'tron' },
  { id: 'usdt-bep20', token: 'USDT', chain: 'BNB Chain', std: 'BEP-20', addr: 'evm' },
  { id: 'usdc-bep20', token: 'USDC', chain: 'BNB Chain', std: 'BEP-20', addr: 'evm' },
  { id: 'usdt-erc20', token: 'USDT', chain: 'Ethereum', std: 'ERC-20', addr: 'evm' },
  { id: 'usdc-erc20', token: 'USDC', chain: 'Ethereum', std: 'ERC-20', addr: 'evm' },
  { id: 'usdt-sol', token: 'USDT', chain: 'Solana', std: 'SPL', addr: 'sol' },
  { id: 'usdc-sol', token: 'USDC', chain: 'Solana', std: 'SPL', addr: 'sol' },
]);
// 地址的格式（只擋打錯字，不代表這個地址真的屬於業主）
const ADDR = { tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, evm: /^0x[0-9a-fA-F]{40}$/, sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ };
const ADDR_NAME = { tron: 'TRON 的地址是 T 開頭、共 34 個字', evm: '地址是 0x 開頭、後面 40 個 0-9 與 a-f', sol: 'Solana 的地址是 32～44 個字' };
export const addressOk = (kind, s) => ADDR[kind].test(String(s || ''));

/* ---------- 錢的寫法 ---------- */
const comma = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// 分 → 給人看的金額，例如 999 → 'US$9.99'
export function money(cents, cur) {
  const n = Math.abs(Math.trunc(Number(cents) || 0));
  return `${Number(cents) < 0 ? '−' : ''}${(cur && cur.symbol) || ''}${comma(String(Math.floor(n / 100)))}.${String(n % 100).padStart(2, '0')}`;
}
// 匯率的文字（'7.2'、'1'）→ 百萬分之一的整數；不合格式回傳 null
export function parseRate(v) {
  const s = typeof v === 'number' ? String(v) : String(v ?? '').trim();
  const m = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) return null;
  const micro = Number(m[1]) * 1000000 + Number((m[2] || '').padEnd(6, '0'));
  return micro > 0 && micro <= MAX_RATE ? micro : null;
}
// 百萬分之一的整數 → 匯率的文字（尾巴的 0 拿掉）
export function rateText(micro) {
  const s = String(micro).padStart(7, '0');
  const frac = s.slice(-6).replace(/0+$/, '');
  return String(Number(s.slice(0, -6))) + (frac ? '.' + frac : '');
}
// 百萬分之一 → 小數第 digits 位的文字（不加千分位：要讓人照著打進付款畫面）
function microText(m, digits) {
  const s = m.toString().padStart(7, '0');
  return `${BigInt(s.slice(0, -6)).toString()}.${s.slice(-6).slice(0, digits)}`;
}
/*
 * 這張訂單要付多少：amount 是計價貨幣的分，rate 是「1 元計價貨幣 = 多少收款貨幣」（百萬分之一）。
 * 先換算、無條件進位到 0.01；有辨識尾數（tail 是第幾格，0 = 沒有）再加上去：digits 是尾數在小數第幾位（2 或 4）。
 * 例子：9.99 美元、1 : 7.2 → '71.93'；9.99 美元換 USDT、尾數第 37 格、第 4 位 → '9.9937'
 */
export function payAmount(amount, rate, tail = 0, digits = 2) {
  const micro = (BigInt(amount) * BigInt(rate) + 99n) / 100n;
  let m = ((micro + 9999n) / 10000n) * 10000n;
  if (tail) m += BigInt(tail) * 10n ** BigInt(6 - digits);
  return microText(m, tail ? digits : 2);
}

/* ---------- 方案優惠（規格第 5 節） ---------- */
// 持有第 rank 級方案的人，單買這位創作者的影片打幾折（%）：rank 以下（含）每個方案的單買折扣取最大的（高的方案包含低的）
export const bestOff = (plans, rank) => (plans || []).reduce((m, p) => (p.rank <= rank && (p.buyOff || 0) > m ? p.buyOff : m), 0);
// 最低的「單買免費」方案（折扣 100%）的等級：持有它或更高的，標了單買價的影片直接看。沒有是 null
export function freeRank(plans) {
  let r = null;
  for (const p of plans || []) if ((p.buyOff || 0) >= 100 && (r == null || p.rank < r)) r = p.rank;
  return r;
}
// 打折之後的價錢：無條件捨去到分，最少 1 分（100% 是直接看，不走買的，這裡回傳 0）
export const discounted = (price, off) => (off >= 100 ? 0 : Math.max(1, Math.floor((price * (100 - (off || 0))) / 100)));

/* ---------- 打賞的一句話 ---------- */
export const TIP_TEXT_MAX = 100;
// 控制字元拿掉、連續的空白與換行收成一個空白、頭尾的空白拿掉；回傳一個一個看到的字（照看到的字算長度）
export const tipChars = (v) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()];

/* ---------- 收款方式（規格第 7 節）----------
   存在 settings 的 pay（JSON）。三種：
     qr     微信／支付寶收款碼：兩張圖各自開關；預留 Stripe 自動確認（還沒申請，先不接）
     agent  代收商家二維碼：名稱、一張圖、說明；預留代收商家的自動通知
     crypto USDT／USDC：每條鏈一個收款地址（可以附那個地址的二維碼圖）；預留自動查區塊鏈
   rate：1 元計價貨幣 = 多少收款貨幣（百萬分之一的整數）；tail：要不要辨識尾數；note：給付款的人看的說明。
   圖片欄位是 R2 裡 pay/ 底下的檔名（PIC），由 /api/pay/qr/檔名 送出 */
export const DEFAULT_PAY = Object.freeze({
  expireMin: 30,
  qr: { on: false, currency: 'CNY', rate: 7200000, tail: false, note: '', wechat: { on: false, img: null }, alipay: { on: false, img: null } },
  agent: { on: false, name: '代收商家', currency: 'CNY', rate: 7200000, tail: false, note: '', img: null },
  crypto: { on: false, rate: 1000000, tail: true, note: '', chains: Object.fromEntries(CHAINS.map((c) => [c.id, { on: false, address: '', img: null }])) },
});
const yes = (v, d) => (typeof v === 'boolean' ? v : d);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const curOk = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
const rateOk = (v) => Number.isInteger(v) && v > 0 && v <= MAX_RATE;
const picOf = (v) => (typeof v === 'string' && PIC.test(v) ? v : null);

// 業主存的設定（可能缺欄位、可能是舊的）→ 一份完整的設定。不合理的欄位用預設值
export function payOf(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const D = DEFAULT_PAY, q = s.qr || {}, a = s.agent || {}, c = s.crypto || {};
  return {
    expireMin: Number.isInteger(s.expireMin) && s.expireMin >= 5 && s.expireMin <= 1440 ? s.expireMin : D.expireMin,
    qr: {
      on: yes(q.on, false), currency: curOk(q.currency) ? q.currency : D.qr.currency, rate: rateOk(q.rate) ? q.rate : D.qr.rate, tail: yes(q.tail, D.qr.tail), note: text(q.note, 300),
      wechat: { on: yes(q.wechat && q.wechat.on, false), img: picOf(q.wechat && q.wechat.img) },
      alipay: { on: yes(q.alipay && q.alipay.on, false), img: picOf(q.alipay && q.alipay.img) },
    },
    agent: { on: yes(a.on, false), name: text(a.name, 20) || D.agent.name, currency: curOk(a.currency) ? a.currency : D.agent.currency, rate: rateOk(a.rate) ? a.rate : D.agent.rate, tail: yes(a.tail, D.agent.tail), note: text(a.note, 300), img: picOf(a.img) },
    crypto: {
      on: yes(c.on, false), rate: rateOk(c.rate) ? c.rate : D.crypto.rate, tail: yes(c.tail, D.crypto.tail), note: text(c.note, 300),
      chains: Object.fromEntries(CHAINS.map((ch) => {
        const x = (c.chains || {})[ch.id] || {}, addr = text(x.address, 64);
        return [ch.id, { on: yes(x.on, false), address: addressOk(ch.addr, addr) ? addr : '', img: picOf(x.img) }];
      })),
    },
  };
}
// 業主要存的設定哪裡不對：回傳第一個問題 { field, message }，沒問題回傳 null。打開了卻缺圖、缺地址，也算問題（不然網站上看起來開著卻付不了）
export function payProblem(b) {
  const s = b && typeof b === 'object' ? b : {};
  if (s.expireMin !== undefined && !(Number.isInteger(s.expireMin) && s.expireMin >= 5 && s.expireMin <= 1440)) return { field: 'expireMin', message: '付款期限要是 5～1440 分鐘之間的整數。' };
  const q = s.qr || {}, a = s.agent || {}, c = s.crypto || {};
  for (const [k, g, name] of [['qr', q, '微信／支付寶'], ['agent', a, '代收商家']]) {
    if (g.currency !== undefined && !curOk(g.currency)) return { field: k + '.currency', message: `${name}的貨幣代碼要是 3 個大寫英文字母，例如 CNY。` };
    if (g.rate !== undefined && !rateOk(g.rate)) return { field: k + '.rate', message: `${name}的匯率要是正的數字（最多 6 位小數）。` };
  }
  if (c.rate !== undefined && !rateOk(c.rate)) return { field: 'crypto.rate', message: '穩定幣的匯率要是正的數字（最多 6 位小數）。' };
  for (const [k, n] of [['wechat', '微信'], ['alipay', '支付寶']]) {
    const x = q[k] || {};
    if (x.img != null && !picOf(x.img)) return { field: `qr.${k}.img`, message: `${n}收款碼的圖片不對，請重新放一次。` };
    if (x.on === true && !picOf(x.img)) return { field: `qr.${k}.img`, message: `要打開${n}收款碼，先放收款碼的圖片。` };
  }
  if (a.img != null && !picOf(a.img)) return { field: 'agent.img', message: '代收商家二維碼的圖片不對，請重新放一次。' };
  if (a.on === true && !picOf(a.img)) return { field: 'agent.img', message: '要打開代收商家，先放二維碼的圖片。' };
  for (const ch of CHAINS) {
    const x = (c.chains || {})[ch.id] || {}, addr = text(x.address, 64);
    if (addr && !addressOk(ch.addr, addr)) return { field: `crypto.${ch.id}.address`, message: `${ch.token}（${ch.chain}）的地址格式不對：${ADDR_NAME[ch.addr]}。` };
    if (x.img != null && !picOf(x.img)) return { field: `crypto.${ch.id}.img`, message: `${ch.token}（${ch.chain}）的二維碼圖片不對，請重新放一次。` };
    if (x.on === true && !addr) return { field: `crypto.${ch.id}.address`, message: `要打開 ${ch.token}（${ch.chain}），先填收款地址。` };
  }
  return null;
}
/*
 * 攤平成一個一個的收款方式（付款視窗的選項）。on：現在能不能用（整組開著、這一項開著、有圖或有地址）。
 * digits：要付的金額寫到小數第幾位（有辨識尾數的穩定幣寫到第 4 位，其他第 2 位）
 */
export function methodsOf(pay) {
  const q = pay.qr, a = pay.agent, c = pay.crypto;
  const list = [
    { id: 'wechat', group: 'qr', name: '微信支付', currency: q.currency, rate: q.rate, tail: q.tail, digits: 2, img: q.wechat.img, address: '', note: q.note, on: q.on && q.wechat.on && !!q.wechat.img },
    { id: 'alipay', group: 'qr', name: '支付寶', currency: q.currency, rate: q.rate, tail: q.tail, digits: 2, img: q.alipay.img, address: '', note: q.note, on: q.on && q.alipay.on && !!q.alipay.img },
    { id: 'agent', group: 'agent', name: a.name, currency: a.currency, rate: a.rate, tail: a.tail, digits: 2, img: a.img, address: '', note: a.note, on: a.on && !!a.img },
  ];
  for (const ch of CHAINS) {
    const x = c.chains[ch.id];
    list.push({ id: ch.id, group: 'crypto', name: `${ch.token}（${ch.chain}）`, token: ch.token, chain: ch.chain, std: ch.std, currency: ch.token, rate: c.rate, tail: c.tail, digits: c.tail ? 4 : 2,
      img: x.img, address: x.address, note: c.note, on: c.on && x.on && !!x.address });
  }
  return list;
}
