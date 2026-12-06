// 字形比對的檢查（業主版-FR-027）。用法：node --test paycheck/tests/
// 真的支付寶畫面還沒有：用一套 5×7 的假字型代替，確認「認得的照實讀、認不出的回報 ?、看錯不會變成別的字」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bitmap, binarize, segment, readLine, minGap } from '../eye/glyphs.js';

const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['0', '0', '0', '0', '0', '0', '1'],
};
const templates = new Map(Object.entries(FONT).map(([ch, rows]) => [ch, bitmap(rows[0].length, 7, Uint8Array.from(rows.join(''), Number))]));

// 把一串字畫成一行點陣（字中間空一行）
function render(text) {
  const gs = [...text].map((c) => templates.get(c));
  const w = gs.reduce((s, g) => s + g.w + 1, 1);
  const b = bitmap(w, 7);
  let x = 1;
  for (const g of gs) { for (let y = 0; y < 7; y++) for (let i = 0; i < g.w; i++) b.px[y * w + x + i] = g.px[y * g.w + i]; x += g.w + 1; }
  return b;
}

// 固定種子的亂數，每次跑結果一樣
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

test('模板彼此至少差 2 點（太像代表解析度不夠，不能上線）', () => {
  assert.ok(minGap(templates) >= 2, `最少只差 ${minGap(templates)} 點`);
});

test('乾淨的畫面：照實讀出', () => {
  for (const t of ['72.07', '0.49', '1234567.89', '9.99']) assert.deepEqual(readLine(render(t), templates, { maxGap: 2 }), { text: t, unknown: false });
});

test('少了一個字（小數點被吃掉）：整行算認不出', () => {
  const b = render('72.07');
  const segs = segment(b);
  const dot = segs[2];
  for (let y = 0; y < 7; y++) b.px[y * b.w + dot.x0] = 0;
  assert.equal(readLine(b, templates, { maxGap: 2 }).unknown, true);
});

test('不是字的東西（和數字一樣寬的方塊）：認不出，不會硬套成最像的數字', () => {
  const b = render('72.07');
  const segs = segment(b);
  const { x0, x1 } = segs[0];
  for (let y = 0; y < 7; y++) for (let x = x0; x < x1; x++) b.px[y * b.w + x] = 1;   // 實心方塊：最像 0，但差了 16 點
  const got = readLine(b, templates, { maxGap: 2 });
  assert.equal(got.unknown, true);
  assert.equal(got.text[0], '?');
});

test('切字：一個字一段', () => {
  assert.equal(segment(render('72.07')).length, 5);
});

test('有雜點：要嘛讀對、要嘛回報認不出，絕不讀成別的數字（隨機 3000 次）', () => {
  const r = rng(20261204);
  const truth = '72.07';
  let unknown = 0;
  for (let n = 0; n < 3000; n++) {
    const b = render(truth);
    const flips = 1 + Math.floor(r() * 3);
    for (let k = 0; k < flips; k++) { const i = Math.floor(r() * b.px.length); b.px[i] ^= 1; }
    const got = readLine(b, templates, { maxGap: 2 });
    if (got.unknown) { unknown++; continue; }
    assert.equal(got.text, truth, `雜點讓 ${truth} 被讀成 ${got.text}`);
  }
  assert.ok(unknown > 0);
});

test('截圖轉黑白：深色字、淺色背景', () => {
  const W = 4, H = 1;
  const rgba = Uint8ClampedArray.from([255, 255, 255, 255, 20, 20, 20, 255, 200, 200, 200, 255, 90, 90, 90, 255]);
  assert.deepEqual([...binarize(rgba, W, { x: 0, y: 0, w: 4, h: 1 }).px], [0, 1, 0, 1]);
  void H;
});
