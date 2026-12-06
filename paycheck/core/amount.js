/*
 * 金額與辨識尾數（業主版-FR-027）
 * ------------------------------------------------------------
 * 金額一律用「分」的整數算，對外是兩位小數的文字（'72.07'）。
 * 辨識尾數的分配規則：同一個收款方式所有「還在等付款」的金額，兩兩之間的編輯距離至少 2。
 * 編輯距離 = 把一串字改成另一串最少要改、插、刪幾個字。至少 2 的意思是：畫面辨識就算看錯、多看、少看一個字，
 * 讀出來的金額也不會剛好等於另一張待付訂單，只會「對不上」→ 轉人工。
 */

const AMOUNT = /^(0|[1-9]\d{0,6})\.\d{2}$/;

// '72.07' → 7207；格式不對回 null
export function toCents(text) {
  if (typeof text !== 'string' || !AMOUNT.test(text)) return null;
  const [a, b] = text.split('.');
  return Number(a) * 100 + Number(b);
}

// 7207 → '72.07'
export function toText(cents) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error('金額要是不小於 0 的整數分');
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

// 兩串字的編輯距離
export function editDistance(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export const MIN_DISTANCE = 2;
export const TAIL_SLOTS = 49; // 和 FR-017 一樣：收款碼加 0.01～0.49

/*
 * 幫一張新訂單挑辨識尾數。baseCents：還沒加尾數的金額（分）；pending：同一個收款方式還在等付款的金額文字。
 * 回傳 { tail, amount }；挑不到（每一格都離某張待付訂單太近）回 null：這時這張訂單不能自動確認，交給呼叫的人決定（請顧客稍等或只能人工）。
 */
export function pickTail(baseCents, pending, { slots = TAIL_SLOTS, minDistance = MIN_DISTANCE } = {}) {
  for (let tail = 1; tail <= slots; tail++) {
    const amount = toText(baseCents + tail);
    if (pending.every((p) => editDistance(amount, p) >= minDistance)) return { tail, amount };
  }
  return null;
}
