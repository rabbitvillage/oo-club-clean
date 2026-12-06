/*
 * 訂單金額（業主版-FR-006）
 * ------------------------------------------------------------
 * 每一筆訂單要轉的金額 = 點數包的價格（整數，例如 10 USDT）＋ 一個 4 位數的小數尾數（0.0001～0.9999）。
 * 網站只看得到業主收款地址的轉入，分不出是誰轉的，所以靠「金額完全一樣」認出是哪一張訂單。
 *
 * 金額一律用「萬分之一」為單位的整數存（amount4）：10.0137 → 100137。不用小數，避免 0.1 + 0.2 那種誤差。
 * 鏈上的金額是代幣最小單位的整數（6 位小數：10.0137 → 10013700；18 位小數：再多 12 個 0），比對一律用 BigInt『大整數』。
 */
export const TAIL = 10000;   // 尾數的範圍：1～9999（0 不用：整數金額太容易和別人的轉帳撞）

export const amount4Of = (price, tail) => price * TAIL + tail;

// 給人看的金額：100137 → '10.0137'
export const show = (amount4) => `${Math.floor(amount4 / TAIL)}.${String(amount4 % TAIL).padStart(4, '0')}`;

// 鏈上的整數（字串或 BigInt）是不是剛好等於這個金額。decimals 至少 4（四條鏈的 USDT、USDC 都是 6 或 18）
export function exactly(raw, decimals, amount4) {
  let v;
  try { v = BigInt(raw); } catch { return false; }
  if (!Number.isInteger(decimals) || decimals < 4) return false;
  return v === BigInt(amount4) * 10n ** BigInt(decimals - 4);
}

// 鏈上的整數換成「萬分之一」的整數；有比萬分之一更細的零頭時回傳 null（不可能是任何一張訂單）
export function toAmount4(raw, decimals) {
  let v;
  try { v = BigInt(raw); } catch { return null; }
  const unit = 10n ** BigInt(decimals - 4);
  if (v <= 0n || v % unit !== 0n) return null;
  const a = v / unit;
  return a > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(a);
}

// 隨機挑一個沒被佔用的尾數。used：已經被佔用的尾數（Set）。全部被佔用時回傳 null
export function pickTail(used) {
  if (used.size >= TAIL - 1) return null;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 64; i++) {
    crypto.getRandomValues(buf);
    const t = (buf[0] % (TAIL - 1)) + 1;
    if (!used.has(t)) return t;
  }
  for (let t = 1; t < TAIL; t++) if (!used.has(t)) return t;   // 幾乎滿了：照順序找
  return null;
}
