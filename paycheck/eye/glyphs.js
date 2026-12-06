/*
 * 畫面上的字：用字形比對，不用一般 OCR（業主版-FR-027）
 * ------------------------------------------------------------
 * 收款機的畫面是直接從虛擬機拿的，每個字每次長得一模一樣。所以先把 0～9、小數點等字的樣子存成模板，
 * 讀的時候逐字比對像素：完全一樣（或差在容許的點數內、而且和第二像的差夠多）才算認得，否則回報「認不出」，絕不猜。
 * 這樣錯誤會變成「認不出 → 轉人工」，而不是安靜地讀錯。
 *
 * 點陣：{ w, h, px: Uint8Array（0 = 背景、1 = 字）}，一列一列排。
 */

export function bitmap(w, h, px = new Uint8Array(w * h)) {
  if (px.length !== w * h) throw new Error('點陣大小不對');
  return { w, h, px };
}

// 從截圖（RGBA）切一塊、轉成黑白。字比背景暗：亮度低於 threshold 算字
export function binarize(rgba, width, { x, y, w, h }, threshold = 128) {
  const px = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = ((y + j) * width + (x + i)) * 4;
    const lum = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    px[j * w + i] = lum < threshold ? 1 : 0;
  }
  return bitmap(w, h, px);
}

// 依空白的直行切成一個一個字：[{ x0, x1 }]
export function segment(bmp) {
  const on = (x) => { for (let y = 0; y < bmp.h; y++) if (bmp.px[y * bmp.w + x]) return true; return false; };
  const out = [];
  let start = -1;
  for (let x = 0; x <= bmp.w; x++) {
    const v = x < bmp.w && on(x);
    if (v && start < 0) start = x;
    if (!v && start >= 0) { out.push({ x0: start, x1: x }); start = -1; }
  }
  return out;
}

function crop(bmp, x0, x1) {
  const w = x1 - x0, px = new Uint8Array(w * bmp.h);
  for (let y = 0; y < bmp.h; y++) for (let x = 0; x < w; x++) px[y * w + x] = bmp.px[y * bmp.w + x0 + x];
  return bitmap(w, bmp.h, px);
}

function diff(a, b) {
  let d = 0;
  for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) d++;
  return d;
}

// 模板之間最少差幾點：校正時用，太像的兩個字（差太少）代表解析度不夠，不能上線
export function minGap(templates) {
  const list = [...templates.entries()].map(([c, t]) => [c, trim(t)]);
  let min = Infinity;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [, a] = list[i], [, b] = list[j];
    if (a.w === b.w && a.h === b.h) min = Math.min(min, diff(a, b));
  }
  return min;
}

// 模板左右的空白直行裁掉（畫面上切出來的字也是裁過的，兩邊才比得起來）
function trim(t) {
  const segs = segment(t);
  if (!segs.length) return t;
  return crop(t, segs[0].x0, segs[segs.length - 1].x1);
}

/*
 * 讀一整行。templates：Map(字 → 點陣)，高度要和 bmp 一樣。
 * tolerance：容許差幾點（預設 0：要完全一樣）。margin：最像的和第二像的至少要差幾點。
 * maxGap：字和字之間最多空幾行；空太多代表中間有字不見了（例如小數點被吃掉），整行算認不出。校正時依實際字型設定。
 * 回傳 { text, unknown }；unknown = true 時 text 裡認不出的字是 '?'。
 */
export function readLine(bmp, templates, { tolerance = 0, margin = 2, maxGap = Infinity } = {}) {
  let text = '', unknown = false;
  const trimmed = [...templates].map(([ch, t]) => [ch, trim(t)]);
  const segs = segment(bmp);
  for (let i = 1; i < segs.length; i++) if (segs[i].x0 - segs[i - 1].x1 > maxGap) unknown = true;
  for (const { x0, x1 } of segs) {
    const g = crop(bmp, x0, x1);
    let best = null, bestD = Infinity, secondD = Infinity;
    for (const [ch, t] of trimmed) {
      if (t.w !== g.w || t.h !== g.h) continue;
      const d = diff(g, t);
      if (d < bestD) { secondD = bestD; bestD = d; best = ch; } else if (d < secondD) secondD = d;
    }
    if (best === null || bestD > tolerance || secondD - bestD < margin) { text += '?'; unknown = true; } else text += best;
  }
  return { text, unknown };
}
