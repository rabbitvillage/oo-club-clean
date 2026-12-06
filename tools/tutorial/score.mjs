#!/usr/bin/env node
/*
 * 教學影片的背景音樂（業主版-FR-025 第 8 節）
 * ------------------------------------------------------------
 * 用法：node tools/tutorial/score.mjs <錄影資料夾> <無聲.mp4> <輸出（有配樂）.mp4>
 *   錄影資料夾裡要有 timeline.json（tools/tutorial/record.mjs 錄影時記下的：每張卡、每一場、每次點擊在影片裡第幾秒）。
 *   配樂另存一份 配樂.wav 在錄影資料夾裡。
 *
 * 原創、全部用程式合成：電鋼琴、Pad（鋪底的長音）、低音、鼓、木琴琶音、鐘琴、上揚與落點。沒有用任何現成的音樂或取樣，
 * 雜訊用固定種子，每次跑出來都一樣。D 大調、每分鐘 96 拍（跟錄影的拍子一樣，一小節 2.5 秒）。段落跟著畫面走：
 *   開場卡、承諾總覽    Pad＋電鋼琴＋鐘琴（開場三行字、清單一行一聲），沒有鼓
 *   第 N 步標題卡       落點＋鐘琴上行（每一章同一個記號），鼓點進來
 *   操作畫面            輕鬆的律動；各步的能量不同，第六步（重點）一路往上堆；「核准」「發佈」前有上揚，按下去的那一拍落下
 *   承諾卡              鼓在前一小節慢慢收掉（低音、電鋼琴、Pad 繼續，不會整拍沒聲音），清單一行一聲鐘琴
 *   總結卡              IV → V → I 收尾，最後一個和弦慢慢淡出到影片結束
 * 參考另一個工作階段的投資人影片配樂（影視站 mockups/investor-video/scripts/music.mjs）與它修過的坑：
 *   不要整拍靜音；換段落時鼓、旋律、低音不在同一刻一起切掉；和弦交疊著換；做完掃一遍整首有沒有斷掉、突然變小聲的地方。
 * 只用數字檢查（響度、峰值、每 50 毫秒的音量），不在這台電腦上播放聲音。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const [DIR, SILENT, OUT] = process.argv.slice(2);
if (!DIR || !SILENT || !OUT) { console.log('用法：node tools/tutorial/score.mjs <錄影資料夾> <無聲.mp4> <輸出（有配樂）.mp4>'); process.exit(1); }
const TL = JSON.parse(readFileSync(join(DIR, 'timeline.json'), 'utf8'));
const SR = 48000;
const BEAT = TL.beat, BAR = TL.bar;
const TOTAL = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', SILENT]).toString().trim();
const N = Math.ceil(TOTAL * SR);
const LOUDNESS = -18; // 整首的響度目標（LUFS）：背景音樂，聽得到又不吵
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(2026);
const panLR = (p) => { const a = (Math.max(-1, Math.min(1, p)) + 1) * Math.PI / 4; return [Math.cos(a) * Math.SQRT2, Math.sin(a) * Math.SQRT2]; };

// ---------- 時間軸：卡片、核准、發佈都在小節線上。萬一錄影有一點偏差，用它們的實際秒數當錨點，中間照比例拉 ----------
const cards = TL.cues.filter((c) => c.kind === 'card');
const keyTap = (name) => TL.cues.find((c) => c.kind === 'tap' && c.name === name);
const check = [];
const anchors = [[0, 0]];
for (const c of [...cards, keyTap('approve'), keyTap('publish')].filter(Boolean)) {
  const g = Math.round(c.v / BAR), err = c.v - g * BAR;
  check.push({ what: c.kind === 'card' ? `${c.name}${c.title ? '「' + c.title + '」' : ''}` : c.name, v: c.v, err });
  if (g > 0 && !anchors.some((a) => a[0] === g * 4)) anchors.push([g * 4, Math.abs(err) <= 0.03 ? g * BAR : c.v]);
}
anchors.sort((a, b) => a[0] - b[0]);
function beatTime(b) {
  let k = 0;
  while (k + 1 < anchors.length && anchors[k + 1][0] <= b) k++;
  const [b0, t0] = anchors[k], nx = anchors[k + 1];
  return nx ? t0 + (b - b0) * (nx[1] - t0) / (nx[0] - b0) : t0 + (b - b0) * BEAT;
}
const bt = (g, x = 0) => beatTime(4 * g + x);

// ---------- 段落：每張卡一段，卡片後面到下一張卡之前是操作畫面（scene） ----------
const G_END = Math.max(Math.round(TOTAL / BAR), 1);
const secs = [];
let chapter = 0;
cards.forEach((c, k) => {
  const g0 = Math.round(c.v / BAR), g1 = g0 + c.bars;
  if (c.name === 'step') chapter++;
  secs.push({ kind: c.name, g0, g1, chapter, items: c.items || 0, every: c.every || 1 });
  const gn = k + 1 < cards.length ? Math.round(cards[k + 1].v / BAR) : g1;
  if (gn > g1) secs.push({ kind: 'scene', g0: g1, g1: gn, chapter });
});
const NB = Math.max(G_END, secs.at(-1).g1);
const bars = Array.from({ length: NB }, (_, g) => ({ g, kind: null }));
for (const s of secs) for (let g = s.g0; g < s.g1 && g < NB; g++) Object.assign(bars[g], { kind: s.kind, sec: s, i: g - s.g0, n: s.g1 - s.g0, chapter: s.chapter });
const gA = keyTap('approve') ? Math.round(keyTap('approve').v / BAR) : null;
const gP = keyTap('publish') ? Math.round(keyTap('publish').v / BAR) : null;

// ---------- 和弦（D 大調）：bass 低音、ep 電鋼琴（不放根音的開放排法）、pad 長音、arp 琶音與鐘琴用的音 ----------
const CH = {
  Dmaj9: { bass: 38, ep: [54, 57, 61, 64], pad: [50, 57, 61, 64, 66], arp: [62, 66, 69, 73, 76] },
  'D/F#': { bass: 42, ep: [54, 57, 61, 64], pad: [54, 57, 62, 64, 69], arp: [62, 66, 69, 73, 76] },
  'A/C#': { bass: 37, ep: [52, 57, 61, 64], pad: [52, 57, 61, 64, 69], arp: [61, 64, 69, 71, 76] },
  Bm9: { bass: 35, ep: [57, 61, 62, 66], pad: [50, 54, 57, 61, 66], arp: [62, 66, 69, 71, 73] },
  Gmaj9: { bass: 43, ep: [59, 62, 66, 69], pad: [55, 59, 62, 66, 69], arp: [62, 66, 67, 71, 74] },
  Em9: { bass: 40, ep: [55, 59, 62, 66], pad: [52, 55, 59, 62, 66], arp: [64, 66, 67, 71, 74] },
  'F#m7': { bass: 42, ep: [52, 57, 61, 66], pad: [54, 57, 61, 64, 69], arp: [61, 64, 66, 69, 73] },
  A9sus: { bass: 45, ep: [55, 59, 62, 64], pad: [52, 55, 59, 62, 64], arp: [62, 64, 67, 69, 71] },
  A7: { bass: 45, ep: [55, 61, 64, 69], pad: [55, 57, 61, 64, 67], arp: [61, 64, 67, 69, 73] },
};
const PROG = {
  open: ['Dmaj9', 'Gmaj9', 'Dmaj9'],
  overview: ['Bm9', 'Gmaj9', 'D/F#', 'Em9', 'F#m7'],
  step: ['Gmaj9', 'A9sus'],
  scene: ['Dmaj9', 'A/C#', 'Bm9', 'Gmaj9', 'Em9', 'F#m7', 'Gmaj9', 'A9sus'],
  promise: ['Gmaj9', 'D/F#', 'Em9', 'Bm9', 'Gmaj9', 'F#m7'],
  summary: [['Gmaj9'], ['A9sus', 'A7'], ['Dmaj9'], ['Dmaj9']],
};
const E_CH = { 1: 0.5, 2: 0.52, 3: 0.54, 4: 0.55, 5: 0.58, 6: 0.6, 7: 0.62, 8: 0.58 };
for (const b of bars) {
  const { kind, i = 0, n = 1 } = b;
  let c;
  if (kind === 'summary') c = PROG.summary[Math.min(i, 3)];
  else if (kind === 'promise') { const p = n <= 4 ? PROG.promise.slice(0, 4) : PROG.promise; let x = p[i % p.length]; if (i === n - 1 && x === 'Gmaj9') x = 'F#m7'; c = [x]; }
  else if (kind === 'scene') { let x = PROG.scene[i % 8]; if (i === n - 1 && x === 'A9sus') x = 'D/F#'; c = [x]; }
  else c = [(PROG[kind] || PROG.scene)[i % (PROG[kind] || PROG.scene).length]];
  b.ch = [c[0], c[1] || c[0]];
  // 能量 0～1：決定鼓與琶音的密度、Pad 亮不亮
  b.E = { open: 0.15, overview: 0.25, step: 0.5, promise: 0.3, summary: 0.25 }[kind] ?? 0.4;
  if (kind === 'scene') {
    let e = E_CH[b.chapter] ?? 0.55;
    if (gA != null && bars[gA]?.chapter === b.chapter && b.g >= gA) e += 0.1;
    if (gP != null && bars[gP]?.chapter === b.chapter) e = b.g < gP ? 0.6 + 0.25 * Math.min(1, (b.g - b.sec.g0) / Math.max(1, gP - b.sec.g0)) : 0.92;
    b.E = e;
  }
}
const chordAt = (g, x = 0) => CH[bars[Math.max(0, Math.min(NB - 1, g))].ch[x < 2 ? 0 : 1]];

// ---------- 樂器（寫進目前這一軌 stL/stR） ----------
const stL = new Float32Array(N), stR = new Float32Array(N);
const put = (i, v, pl, pr) => { if (i >= 0 && i < N) { stL[i] += v * pl; stR[i] += v * pr; } };
// 每個聲音的最後 fade 秒慢慢收到 0（不要在緩衝區的盡頭一刀切，會「喀」一聲）
const tail = (x, len, fade) => (x < len - fade ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (x - (len - fade)) / fade)));
const CTL = 64, NC = Math.ceil(N / CTL) + 1; // 控制速率：每 64 個取樣算一次（Pad 的音量、亮度、音高微晃）
const WOW = new Float32Array(NC);
for (let c = 0; c < NC; c++) WOW[c] = 1 + 0.0011 * Math.sin(2 * Math.PI * 0.55 * (c * CTL) / SR); // 磁帶式的微微走音，聽起來比較暖

function epNote(t, dur, m, vel, pan = 0) { // 電鋼琴：兩個運算子的 FM＋一點高頻「叮」，左右輕微晃動
  const f = mtof(m), i0 = Math.round(t * SR), rel = 0.3, n = Math.ceil((dur + rel) * SR);
  const [pl, pr] = panLR(pan);
  const kd = Math.exp(-1 / ((1.2 + Math.max(0, 72 - m) * 0.045) * SR)), ki = Math.exp(-1 / (0.35 * SR)), kt = Math.exp(-1 / (0.012 * SR));
  const I0 = 0.5 + 1.4 * vel;
  let ph = 0, ed = 1, ei = 1, et = 1;
  const dph = 2 * Math.PI * f / SR;
  for (let k = 0; k < n; k++) {
    const i = i0 + k; if (i >= N) break;
    const x = k / SR;
    const gate = x < dur ? 1 : (1 - (x - dur) / rel) ** 2;
    const env = Math.min(1, x / 0.0025) * ed * gate;
    const v = Math.sin(ph + (0.25 + I0 * ei) * Math.sin(ph)) + 0.15 * vel * Math.sin(2 * ph) * ei + 0.1 * vel * Math.sin(14 * ph) * et;
    const trem = 0.16 * Math.sin(2 * Math.PI * 3.1 * i / SR);
    if (i >= 0) { stL[i] += v * env * vel * pl * (1 + trem); stR[i] += v * env * vel * pr * (1 - trem); }
    ph += dph * WOW[i >> 6]; if (ph > 6.283185307) ph -= 6.283185307;
    ed *= kd; ei *= ki; et *= kt;
  }
}
const PADG = new Float32Array(NC), PADC = new Float32Array(NC);
function padSeg(t0, t1, notes, att, rel, seed) { // Pad：每個音三把微微走音的鋸齒波，經過 12dB 的低通（亮度跟著段落變）
  const r = rng(seed);
  const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR), iEnd = Math.min(N, i1 + Math.round(rel * SR));
  for (const m of notes) for (const dv of [-1, 0, 1]) {
    const dph = mtof(m + dv * 0.1) / SR;
    const [pl, pr] = panLR(dv * 0.55);
    let ph = r(), y1 = 0, y2 = 0;
    for (let i = i0; i < iEnd; i++) {
      const inc = dph * WOW[i >> 6];
      ph += inc; if (ph >= 1) ph -= 1;
      // PolyBLEP：把鋸齒波每一圈的斷崖修圓（少掉尖點與混疊）
      let saw = 2 * ph - 1;
      if (ph < inc) { const q = ph / inc; saw -= q + q - q * q - 1; } else if (ph > 1 - inc) { const q = (ph - 1) / inc; saw -= q * q + q + q + 1; }
      const c = PADC[i >> 6];
      y1 += c * (saw - y1); y2 += c * (y1 - y2);
      const xa = (i - i0) / (att * SR);
      const a = xa < 1 ? xa * xa * (3 - 2 * xa) : 1;
      const rr = i < i1 ? 1 : (1 - (i - i1) / (iEnd - i1)) ** 2;
      const v = y2 * a * rr * PADG[i >> 6] * 0.03;
      stL[i] += v * pl; stR[i] += v * pr;
    }
  }
}
function bassNote(t, dur, m, vel) { // 低音：正弦波加一點二、三次泛音（小喇叭也聽得到），起音 6 毫秒、放開 60 毫秒，不會喀一聲
  const f = mtof(m), i0 = Math.round(t * SR), rel = 0.06, n = Math.ceil((dur + rel) * SR);
  const dph = 2 * Math.PI * f / SR;
  let ph = 0;
  for (let k = 0; k < n; k++) {
    const x = k / SR;
    const sus = (y) => 0.75 + 0.25 * Math.exp(-y / 0.18);
    const env = Math.min(1, x / 0.006) * (x < dur ? sus(x) : sus(dur) * (1 - (x - dur) / rel));
    const v = 0.82 * Math.sin(ph) + 0.13 * Math.sin(2 * ph) + 0.05 * Math.sin(3 * ph);
    put(i0 + k, v * env * vel * 0.35, 1, 1);
    ph += dph;
  }
}
const KICKS = [];
function kick(t, vel) {
  KICKS.push(t);
  const i0 = Math.round(t * SR), r = rng(i0);
  let ph = 0;
  for (let k = 0; k < 0.6 * SR; k++) {
    const x = k / SR;
    ph += (46 + 95 * Math.exp(-x * 32)) / SR;
    const v = Math.sin(2 * Math.PI * ph) * Math.exp(-x * 7.5) * Math.min(1, x / 0.002) + (r() * 2 - 1) * Math.exp(-x * 450) * Math.min(1, x / 0.0005) * 0.05;
    put(i0 + k, v * vel * 0.8 * tail(x, 0.6, 0.1), 1, 1);
  }
}
function snare(t, vel) {
  const i0 = Math.round(t * SR), r = rng(i0 + 7);
  let prev = 0, lp = 0;
  const [pl, pr] = panLR(0.06);
  for (let k = 0; k < 0.35 * SR; k++) {
    const x = k / SR, nz = r() * 2 - 1;
    const hp = nz - prev; prev = nz; lp += 0.5 * (hp - lp);
    const v = (Math.sin(2 * Math.PI * 185 * x) * Math.exp(-x * 28) * 0.5 + Math.sin(2 * Math.PI * 330 * x) * Math.exp(-x * 40) * 0.2 + lp * Math.exp(-x * 16) * 0.55) * Math.min(1, x / 0.001);
    put(i0 + k, v * vel * 0.45 * tail(x, 0.35, 0.05), pl, pr);
  }
}
function hat(t, vel, open = false) {
  const i0 = Math.round(t * SR), r = rng(i0 + 11);
  let p1 = 0, p2 = 0, lp = 0;
  const [pl, pr] = panLR(0.25);
  const dec = open ? 9 : 55;
  for (let k = 0; k < (open ? 0.4 : 0.09) * SR; k++) {
    const x = k / SR, nz = r() * 2 - 1;
    const h1 = nz - p1; p1 = nz; const h2 = h1 - p2; p2 = h1; lp += 0.6 * (h2 - lp);
    put(i0 + k, lp * Math.exp(-x * dec) * Math.min(1, x / 0.0008) * vel * 0.1 * tail(x, open ? 0.4 : 0.09, 0.01), pl, pr);
  }
}
function shaker(t, vel) {
  const i0 = Math.round(t * SR), r = rng(i0 + 13);
  let a = 0, b2 = 0;
  const [pl, pr] = panLR(-0.3);
  for (let k = 0; k < 0.12 * SR; k++) {
    const x = k / SR, nz = r() * 2 - 1;
    a += 0.55 * (nz - a); b2 += 0.3 * (nz - b2);
    put(i0 + k, (a - b2) * Math.min(1, x / 0.006) * Math.exp(-x * 35) * vel * 0.06 * tail(x, 0.12, 0.01), pl, pr);
  }
}
function pluck(t, m, vel, pan) { // 木琴般的撥音：基音＋第 4、10 泛音（很快消失）
  const f = mtof(m), i0 = Math.round(t * SR);
  const [pl, pr] = panLR(pan);
  for (let k = 0; k < 1.2 * SR; k++) {
    const x = k / SR, w = 2 * Math.PI * f * x;
    const v = (Math.sin(w) + 0.3 * Math.sin(4 * w) * Math.exp(-x * 25) + 0.12 * Math.sin(10 * w) * Math.exp(-x * 60)) * Math.exp(-x * 6.5) * Math.min(1, x / 0.0015);
    put(i0 + k, v * vel * 0.12 * tail(x, 1.2, 0.2), pl, pr);
  }
}
function bell(t, m, vel, pan = 0) { // 鐘琴：幾個（有一點不整數倍的）泛音，各自消失得不一樣快
  const f = mtof(m), i0 = Math.round(t * SR);
  const [pl, pr] = panLR(pan);
  const P = [[1, 1, 2.2], [2, 0.35, 1.2], [3.01, 0.12, 0.8], [4.17, 0.1, 0.5], [5.43, 0.05, 0.3]];
  for (let k = 0; k < 6 * SR; k++) {
    const x = k / SR;
    let v = 0;
    for (const [rt, a, d] of P) v += a * Math.sin(2 * Math.PI * f * rt * x) * Math.exp(-x / d);
    put(i0 + k, v * Math.min(1, x / 0.0015) * vel * 0.09 * tail(x, 6, 1.5), pl, pr);
  }
}
function riser(t0, t1, lvl) { // 上揚：雜訊越來越亮、越來越大，到落點前 15 毫秒收掉（落點會蓋過去）
  const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR), rl = rng(i0 + 3), rr = rng(i0 + 4);
  let a = 0, b2 = 0;
  for (let i = i0; i < i1; i++) {
    const p = (i - i0) / (i1 - i0);
    const c = 1 - Math.exp(-2 * Math.PI * (400 * (4000 / 400) ** p) / SR);
    a += c * (rl() * 2 - 1 - a); b2 += c * (rr() * 2 - 1 - b2);
    const g = p ** 2.2 * Math.min(1, (i1 - i) / (0.015 * SR)) * lvl * 0.16;
    if (i >= 0 && i < N) { stL[i] += a * g; stR[i] += b2 * g; }
  }
}
function swell(t0, t1, lvl) { // 反向的「刷」：進承諾卡、總結卡前兩拍，高頻雜訊慢慢變大
  const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR), rl = rng(i0 + 5), rr = rng(i0 + 6);
  let la = 0, lb = 0, ra = 0, rb = 0;
  for (let i = i0; i < i1; i++) {
    const p = (i - i0) / (i1 - i0), nl = rl() * 2 - 1, nr = rr() * 2 - 1;
    la += 0.5 * (nl - la); lb += 0.08 * (nl - lb); ra += 0.5 * (nr - ra); rb += 0.08 * (nr - rb);
    const g = p ** 3 * Math.min(1, (i1 - i) / (0.02 * SR)) * lvl * 0.12;
    if (i >= 0 && i < N) { stL[i] += (la - lb) * g; stR[i] += (ra - rb) * g; }
  }
}
function impact(t, lvl) { // 落點：低沉的「咚」＋空氣聲＋很輕的鈸（交給殘響拖尾）
  const i0 = Math.round(t * SR), rl = rng(i0 + 8), rr = rng(i0 + 9);
  let ph = 0, al = 0, ar = 0, hl = 0, hr = 0, pl = 0, pr = 0, hl2 = 0, hr2 = 0;
  for (let k = 0; k < 3 * SR; k++) {
    const x = k / SR, i = i0 + k; if (i >= N) break;
    const tl = tail(x, 3, 0.5);
    ph += (38 + 30 * Math.exp(-x * 5)) / SR;
    const boom = Math.sin(2 * Math.PI * ph) * Math.exp(-x * 2.8) * Math.min(1, x / 0.003) * 0.55;
    const nl = rl() * 2 - 1, nr = rr() * 2 - 1;
    al += 0.2 * (nl - al); ar += 0.2 * (nr - ar);
    const h1l = nl - pl; pl = nl; hl += 0.7 * (h1l - hl); hl2 = hl;
    const h1r = nr - pr; pr = nr; hr += 0.7 * (h1r - hr); hr2 = hr;
    const air = Math.exp(-x * 2.2) * Math.min(1, x / 0.004) * 0.12, cr = Math.exp(-x * 1.6) * Math.min(1, x / 0.002) * 0.035;
    if (i >= 0) { stL[i] += (boom + al * air + hl2 * cr) * lvl * tl; stR[i] += (boom + ar * air + hr2 * cr) * lvl * tl; }
  }
}

// ---------- 編曲 ----------
const sw = (x) => { const f = ((x % 1) + 1) % 1; return Math.abs(f - 0.5) < 1e-6 ? 0.06 : Math.abs(f - 0.25) < 1e-6 || Math.abs(f - 0.75) < 1e-6 ? 0.03 : 0; }; // 搖擺：反拍晚一點點
const quietNext = (g) => ['promise', 'summary'].includes(bars[g + 1]?.kind);
const events = { drums: [], bass: [], ep: [], pad: [], pluck: [], bell: [], fx: [] };
const ev = (k, f) => events[k].push(f);

for (let g = 0; g < NB; g++) {
  const b = bars[g]; if (!b.kind) continue;
  const at = (x) => bt(g, x + sw(x));
  const len = (x, d) => bt(g, x + d) - bt(g, x);
  const E = b.E, last = b.i === b.n - 1;
  const intoQuiet = b.kind === 'scene' && last && quietNext(g);
  const intoStep = b.kind === 'scene' && last && bars[g + 1]?.kind === 'step';
  const c0 = chordAt(g, 0), c1 = chordAt(g, 2);
  // 電鋼琴
  const chord = (x, d, c, vel, roll = 0) => c.ep.forEach((m, k) => { const hv = 0.95 + 0.1 * R(); ev('ep', () => epNote(bt(g, x) + k * roll, len(x, d), m, vel * (1 - 0.04 * k) * hv, (m - 60) / 28)); });
  if (b.kind === 'open') chord(0, 4.2, c0, b.i === 0 ? 0.55 : 0.48, 0.012);
  else if (b.kind === 'overview') { chord(0, 2.1, c0, 0.5, 0.01); chord(2, 2.2, c1, 0.42, 0.01); }
  else if (b.kind === 'step') { if (b.i === 0) chord(0, 3.8, c0, 0.72, 0.008); else { chord(0, 1.4, c0, 0.6); chord(1.5, 1.2, c0, 0.5); chord(3, 1.1, c1, 0.52); } }
  else if (b.kind === 'scene') {
    if (intoQuiet) chord(0, 4.4, c0, 0.55, 0.01);
    else if (E < 0.7) { chord(0, 1.4, c0, 0.62); chord(1.5, 1.3, c0, 0.5); chord(3, 1.05, c1, 0.52); }
    else { chord(0, 0.7, c0, 0.66); chord(0.75, 0.6, c0, 0.45); chord(1.5, 0.9, c0, 0.55); chord(2.5, 0.6, c1, 0.5); chord(3.25, 0.75, c1, 0.48); }
  } else if (b.kind === 'promise') chord(0, 4.3, c0, 0.5, 0.015);
  else if (b.kind === 'summary') {
    if (b.i === 0) chord(0, 4.2, c0, 0.5, 0.015);
    else if (b.i === 1) { chord(0, 2.1, c0, 0.48); chord(2, 2.3, c1, 0.5); }
    else if (b.i === 2) chord(0, 7.5, c0, 0.55, 0.04);
  }
  // 低音（legato：下一個音進來前 30 毫秒交疊，不留縫）
  const bass = (x, d, c, vel, iv = 0) => ev('bass', () => bassNote(bt(g, x), len(x, d) + 0.03, c.bass + iv, vel));
  const S1 = [[0, 1.5, 0, 0.9], [1.75, 0.25, 0, 0.5], [2, 1.5, 0, 0.8], [3.5, 0.5, 12, 0.55]];
  const S2 = [[0, 0.75, 0, 0.92], [0.75, 0.25, 0, 0.5], [1.5, 0.5, 0, 0.7], [2, 0.75, 0, 0.85], [2.75, 0.25, 7, 0.5], [3.5, 0.5, 12, 0.6]];
  const groove = (P) => P.forEach(([x, d, iv, v]) => bass(x, d, x < 2 ? c0 : c1, v, iv));
  if (b.kind === 'open') { if (b.i === 2) bass(0, 4, c0, 0.45); }
  else if (b.kind === 'overview') bass(0, 4, c0, 0.6);
  else if (b.kind === 'step') { if (b.i === 0) bass(0, 4, c0, 0.85); else groove(S1); }
  else if (b.kind === 'scene') { if (intoQuiet) bass(0, 4, c0, 0.8); else groove(E < 0.75 ? S1 : S2); }
  else if (b.kind === 'promise') bass(0, 4, c0, 0.62);
  else if (b.kind === 'summary') { if (b.i === 0) bass(0, 4, c0, 0.6); else if (b.i === 1) { bass(0, 2, c0, 0.6); bass(2, 2, c1, 0.62); } else if (b.i === 2) bass(0, 7.6, c0, 0.65); }
  // 鼓
  if (b.kind === 'step') {
    if (b.i === 0) { ev('drums', () => kick(at(0), 0.95)); [[2, 0.35], [2.5, 0.25], [3, 0.4], [3.5, 0.28]].forEach(([x, v]) => ev('drums', () => hat(at(x), v))); ev('drums', () => snare(at(3), 0.35)); }
    else {
      ev('drums', () => { kick(at(0), 0.9); kick(at(2.5), 0.75); snare(at(1), 0.5); snare(at(3), 0.55); snare(at(3.5), 0.25); snare(at(3.75), 0.35); });
      for (let x = 0; x < 4; x += 0.5) { const xx = x; ev('drums', () => hat(at(xx), xx % 1 === 0 ? 0.45 : 0.28)); }
    }
  } else if (b.kind === 'scene') {
    if (intoQuiet) { // 進承諾卡前一小節：鼓慢慢收（不在同一刻切掉）
      ev('drums', () => { kick(at(0), 0.85); snare(at(1), 0.38); kick(at(2), 0.5); });
      [0, 0.5, 1, 1.5].forEach((x, k) => ev('drums', () => hat(at(x), 0.42 - 0.07 * k)));
    } else {
      const e = E;
      ev('drums', () => {
        kick(at(0), 0.95); if (e >= 0.62) kick(at(1.5), 0.6); kick(at(2.5), 0.78); if (e >= 0.85) kick(at(3), 0.5);
        snare(at(1), 0.52 + 0.2 * (e - 0.5)); snare(at(3), 0.55 + 0.2 * (e - 0.5));
      });
      const six = e >= 0.78;
      for (let x = 0; x < 4; x += six ? 0.25 : 0.5) {
        const xx = x, on = x % 1 === 0, half = x % 0.5 === 0;
        if (e >= 0.7 && x === 3.5 && b.i % 4 === 3) ev('drums', () => hat(at(xx), 0.4, true));
        else ev('drums', () => hat(at(xx), on ? 0.48 : half ? 0.3 : 0.2));
      }
      if (e >= 0.7) for (let x = 0; x < 4; x += 0.25) { const xx = x; ev('drums', () => shaker(at(xx), (xx % 1 === 0 ? 0.5 : xx % 0.5 === 0 ? 0.35 : 0.25) * Math.min(1, (e - 0.6) * 3))); }
      if (gP != null && g === gP - 1) [[2, 0.2], [2.5, 0.25], [3, 0.3], [3.25, 0.33], [3.5, 0.38], [3.75, 0.45]].forEach(([x, v]) => ev('drums', () => snare(at(x), v))); // 發佈前一小節：小鼓越打越密
      else if (intoStep || b.i % 8 === 7 || (gA != null && g === gA - 1)) ev('drums', () => { snare(at(3.5), 0.28); snare(at(3.75), 0.38); }); // 段落尾巴的小過門
      else if (e >= 0.6 && b.i % 2 === 1) ev('drums', () => snare(at(3.75), 0.14));
    }
  }
  // 木琴琶音（操作畫面，能量夠才有；進承諾卡前一小節只彈前半）
  if (b.kind === 'scene' && E >= 0.52) {
    const six = E >= 0.8, step = six ? 0.25 : 0.5;
    const pat = six ? [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 1, 3, 2, 4, 3, 2] : [0, 1, 2, 3, 4, 3, 2, 1];
    const rev = Math.floor(b.i / 4) % 2 === 1;
    for (let k = 0, x = 0; x < 4; k++, x += step) {
      if (intoQuiet && x >= 2) break;
      const idx = pat[k % pat.length], m = chordAt(g, x).arp[rev ? 4 - idx : idx] + 12;
      const vel = (x % 1 === 0 ? 0.7 : 0.5) * (0.7 + 0.8 * (E - 0.5)), xx = x, pan = k % 2 ? 0.3 : -0.3;
      ev('pluck', () => pluck(at(xx), m, vel, pan));
    }
  }
}
// 每段的開頭：鐘琴、上揚、落點
const SCALE = [74, 76, 78, 81, 83, 86];
secs.forEach((s, k) => {
  const t = (x) => beatTime(4 * s.g0 + x);
  const next = secs[k + 1];
  if (s.kind === 'open') ev('bell', () => { bell(t(0), 74, 0.5, -0.2); bell(t(0.5), 78, 0.42, 0.1); bell(t(1), 81, 0.45, 0.25); bell(t(8), 76, 0.3, -0.1); });
  if (s.kind === 'step') { ev('bell', () => [74, 78, 79, 83, 86].forEach((m, j) => bell(t(j * 0.25), m, 0.5 - 0.035 * j, -0.3 + 0.15 * j))); ev('fx', () => impact(t(0), 0.5)); }
  if (['overview', 'promise', 'summary'].includes(s.kind)) ev('bell', () => { for (let j = 0; j < s.items; j++) bell(t(2 + j * s.every), SCALE[Math.min(j, SCALE.length - 1)], 0.36 + 0.015 * j, -0.25 + 0.1 * j); });
  if (s.kind === 'summary') ev('bell', () => [74, 78, 81, 85, 88].forEach((m, j) => bell(t(8 + j * 0.5), m, 0.4 - 0.025 * j, -0.2 + 0.1 * j)));
  if ((s.kind === 'overview' || s.kind === 'promise') && next?.kind === 'step') ev('fx', () => riser(t(4 * (s.g1 - s.g0 - 1)), t(4 * (s.g1 - s.g0)), 0.6));
  if (s.kind === 'promise' || s.kind === 'summary') ev('fx', () => { swell(t(-2), t(0), 0.45); impact(t(0), 0.28); });
});
if (gA != null) {
  ev('fx', () => { riser(bt(gA - 1), bt(gA), 0.7); impact(bt(gA), 0.75); });
  ev('bell', () => [...chordAt(gA).arp].reverse().forEach((m, j) => bell(bt(gA, j * 0.25), m + 12, 0.45 - 0.04 * j, 0.3 - 0.15 * j)));
}
if (gP != null) {
  ev('fx', () => { riser(bt(gP - 2), bt(gP), 0.9); impact(bt(gP), 1); });
  ev('bell', () => [0, 1, 2, 3, 4, 3, 2, 1].forEach((n, j) => bell(bt(gP, j * 0.25), chordAt(gP).arp[n] + 12, 0.5 - 0.03 * j, -0.35 + 0.1 * j)));
}
// Pad：同一個和弦連著的小節合成一段，換和弦時新的 0.25 秒淡入、舊的 0.6 秒淡出（交疊，不留縫）；開場第一段慢慢浮上來
{
  const segs = [];
  for (let g = 0; g < NB; g++) for (const h of [0, 1]) {
    if (!bars[g].kind) continue;
    const name = bars[g].ch[h], t0 = bt(g, 2 * h), t1 = bt(g, 2 * h + 2);
    const lastSeg = segs.at(-1);
    if (lastSeg && lastSeg.name === name && Math.abs(lastSeg.t1 - t0) < 1e-6) lastSeg.t1 = t1; else segs.push({ name, t0, t1 });
  }
  segs.forEach((s, k) => ev('pad', () => padSeg(s.t0, Math.min(s.t1, TOTAL), CH[s.name].pad, k === 0 ? 2.5 : 0.25, 0.6, 100 + k)));
  // Pad 的音量與亮度：每小節一個目標值，平滑地過去（時間常數 0.6 秒）
  const tg = (g) => { const b = bars[Math.min(g, NB - 1)]; return {
    open: [[0.55, 500], [0.8, 800], [0.9, 1100]][Math.min(b.i, 2)], overview: [0.8, 1300], step: [0.55, 1900], promise: [0.95, 1500], summary: [0.9, 1200],
    scene: [0.42 + 0.15 * (b.E - 0.5), 1100 + 1700 * b.E] }[b.kind] || [0.6, 1200]; };
  const a = 1 - Math.exp(-(CTL / SR) / 0.6);
  let gv = 0, cv = 500;
  for (let c = 0; c < NC; c++) {
    const [G, C] = tg(Math.floor(bars.length && (c * CTL / SR) / BAR));
    gv += a * (G - gv); cv += a * (C - cv);
    PADG[c] = gv; PADC[c] = 1 - Math.exp(-2 * Math.PI * cv / SR);
  }
}

// ---------- 一軌一軌合成、量音量、照目標配平，加進總線（Pad、低音、電鋼琴跟著大鼓微微「呼吸」） ----------
const mixL = new Float32Array(N), mixR = new Float32Array(N), revL = new Float32Array(N), revR = new Float32Array(N), dly = new Float32Array(N);
const TARGET = { drums: -17, bass: -18, ep: -19, pad: -23, pluck: -26, bell: -22, fx: -24 }; // 各軌「有在響的時候」的平均音量（相對值）
const levels = [];
function activeDb() { // 每 0.1 秒一格，只算跟最大聲那格差 30 dB 以內的格子（有在響的時候）
  const W = Math.round(0.1 * SR), nW = Math.floor(N / W), ws = new Float64Array(nW);
  let mx = 0;
  for (let w = 0; w < nW; w++) { let s = 0; for (let i = w * W; i < (w + 1) * W; i++) { const m = (stL[i] + stR[i]) * 0.5; s += m * m; } ws[w] = s / W; if (ws[w] > mx) mx = ws[w]; }
  let s = 0, c = 0; for (const v of ws) if (v > mx * 1e-3) { s += v; c++; }
  return c ? 10 * Math.log10(s / c) : -200;
}
function commit(name, { pump = 0, rev = 0, del = 0 } = {}) {
  for (const f of events[name]) f();
  const db = activeDb(), gain = 10 ** ((TARGET[name] - db) / 20);
  // 除錯用：PROBE=秒數 會印出每一軌在那附近 ±10 毫秒最尖的一點（找爆音是哪一軌來的）
  if (process.env.PROBE) for (const t of process.env.PROBE.split(',').map(Number)) {
    let best = [0, 0];
    for (let i = Math.round((t - 0.01) * SR); i < Math.round((t + 0.01) * SR); i++) { const d = Math.abs(stL[i] - 2 * stL[i - 1] + stL[i - 2]) * gain; if (d > best[0]) best = [d, i / SR]; }
    console.log(`  PROBE ${t}: ${name.padEnd(6)} 最尖 ${best[0].toFixed(5)} @ ${best[1].toFixed(4)}`);
  }
  KICKS.sort((x, y) => x - y);
  let kp = 0;
  for (let i = 0; i < N; i++) {
    let gg = gain;
    if (pump && KICKS.length) {
      const t = i / SR;
      while (kp + 1 < KICKS.length && KICKS[kp + 1] <= t) kp++;
      const d = t - KICKS[kp];
      if (d >= 0 && d < 0.6) gg *= 1 - pump * (1 - Math.exp(-d / 0.004)) * Math.exp(-d / 0.12);
    }
    const l = stL[i] * gg, r = stR[i] * gg;
    mixL[i] += l; mixR[i] += r;
    if (rev) { revL[i] += l * rev; revR[i] += r * rev; }
    if (del) dly[i] += (l + r) * 0.5 * del;
  }
  levels.push(`${name.padEnd(6)} 有在響時 ${db.toFixed(1)} dB → ${TARGET[name]} dB（×${gain.toFixed(2)}）`);
  stL.fill(0); stR.fill(0);
}
commit('drums', { rev: 0.08 });
commit('bass', { pump: 0.18 });
commit('ep', { pump: 0.12, rev: 0.22 });
commit('pad', { pump: 0.32, rev: 0.25 });
commit('pluck', { pump: 0.1, rev: 0.28, del: 0.25 });
commit('bell', { rev: 0.45, del: 0.35 });
commit('fx', { rev: 0.5 });

// ---------- 殘響（Freeverb 的做法：8 個梳狀＋4 個全通），輸出的音量調到送進去的 0.7 倍 ----------
{
  const sc = SR / 44100, spread = Math.round(23 * sc);
  const CL = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], AL = [556, 441, 341, 225];
  const fb = 0.6 * 0.28 + 0.7, d1 = 0.45 * 0.4, d2 = 1 - d1;
  const bank = (extra) => ({
    c: CL.map((n) => ({ b: new Float32Array(Math.round(n * sc) + extra), i: 0, s: 0 })),
    a: AL.map((n) => ({ b: new Float32Array(Math.round(n * sc) + extra), i: 0 })),
  });
  const L = bank(0), Rb = bank(spread);
  const run1 = (bk, x) => {
    let y = 0;
    for (const c of bk.c) { const o = c.b[c.i]; c.s = o * d2 + c.s * d1; c.b[c.i] = x + c.s * fb; if (++c.i >= c.b.length) c.i = 0; y += o; }
    for (const a of bk.a) { const o = a.b[a.i]; const v = -y + o; a.b[a.i] = y + o * 0.5; if (++a.i >= a.b.length) a.i = 0; y = v; }
    return y;
  };
  let sIn = 0, sOut = 0;
  for (let i = 0; i < N; i++) {
    const x = (revL[i] + revR[i]) * 0.015;
    sIn += revL[i] * revL[i] + revR[i] * revR[i];
    revL[i] = run1(L, x); revR[i] = run1(Rb, x);
    sOut += revL[i] * revL[i] + revR[i] * revR[i];
  }
  const k = sOut > 0 ? 0.7 * Math.sqrt(sIn / sOut) : 0;
  for (let i = 0; i < N; i++) { mixL[i] += revL[i] * k; mixR[i] += revR[i] * k; }
}
// ---------- 左右來回的延遲（附點八分音符），只給鐘琴與木琴 ----------
{
  const dt = Math.round(0.75 * BEAT * SR), fb = 0.32, c = 1 - Math.exp(-2 * Math.PI * 3500 / SR);
  const bl = new Float32Array(dt), br = new Float32Array(dt);
  let p = 0, lpl = 0, lpr = 0;
  for (let i = 0; i < N; i++) {
    const yl = bl[p], yr = br[p];
    lpl += c * (yr - lpl); lpr += c * (yl - lpr);
    bl[p] = dly[i] + fb * lpl; br[p] = fb * lpr;
    if (++p >= dt) p = 0;
    mixL[i] += yl * 0.3; mixR[i] += yr * 0.3;
  }
}

// ---------- 總線：段落音量（像混音師推拉推子）、去掉 25Hz 以下、8.5kHz 以上柔一點、只壓最尖的峰、頭尾淡入淡出、峰值 -1 dBFS ----------
// 段落音量（dB）：開場最輕 → 操作畫面 → 第六步一路推到「發佈」→ 承諾卡、總結收一點。變化在前一拍裡慢慢推，到小節線剛好到位
const SEC_DB = { open: -4, overview: -2.5, step: 0, scene: -1, promise: -2, summary: -2 };
const secDb = (g) => {
  const b = bars[Math.max(0, Math.min(NB - 1, g))];
  let d = SEC_DB[b.kind] ?? -1;
  if (b.kind === 'scene' && gP != null && bars[gP]?.chapter === b.chapter) d = b.g < gP ? -1 + 1.5 * Math.min(1, (b.g - b.sec.g0) / Math.max(1, gP - b.sec.g0)) : 1;
  return d;
};
{
  const a = Math.exp(-2 * Math.PI * 25 / SR), lpc = 1 - Math.exp(-2 * Math.PI * 8500 / SR);
  let xl = 0, yl = 0, xr = 0, yr = 0, pk = 0, l1 = 0, l2 = 0, r1 = 0, r2 = 0, gdb = secDb(0), gi = 0;
  for (let i = 0; i < N; i++) {
    if ((i & 63) === 0) { // 控制速率算段落音量
      const t = i / SR, g = Math.floor(t / BAR), into = (g + 1) * BAR - t;
      gdb = into < BEAT ? secDb(g + 1) + (secDb(g) - secDb(g + 1)) * (into / BEAT) : secDb(g);
      gi = 10 ** (gdb / 20);
    }
    const nl = a * (yl + mixL[i] - xl), nr = a * (yr + mixR[i] - xr); xl = mixL[i]; xr = mixR[i]; yl = nl; yr = nr;
    l1 += lpc * (nl - l1); l2 += lpc * (l1 - l2); r1 += lpc * (nr - r1); r2 += lpc * (r1 - r2);
    mixL[i] = l2 * gi; mixR[i] = r2 * gi;
    pk = Math.max(pk, Math.abs(mixL[i]), Math.abs(mixR[i]));
  }
  const knee = 0.7, fadeOut = 2.8;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const f = Math.min(1, t / 0.03) * (t > TOTAL - fadeOut ? 0.5 + 0.5 * Math.cos(Math.PI * (t - (TOTAL - fadeOut)) / fadeOut) : 1);
    for (const ch of [mixL, mixR]) {
      let v = ch[i] / pk;
      const s = Math.abs(v);
      if (s > knee) v = Math.sign(v) * (knee + (1 - knee) * Math.tanh((s - knee) / (1 - knee)));
      ch[i] = v * f;
    }
  }
  let p2 = 0; for (let i = 0; i < N; i++) p2 = Math.max(p2, Math.abs(mixL[i]), Math.abs(mixR[i]));
  const k = 0.891 / p2;
  for (let i = 0; i < N; i++) { mixL[i] *= k; mixR[i] *= k; }
}

// ---------- 自己檢查：有沒有斷掉（突然掉很多、整段太小聲）----------
const scan = [];
{
  const W = Math.round(0.05 * SR), nW = Math.floor(N / W), db = new Float64Array(nW);
  for (let w = 0; w < nW; w++) { let s = 0; for (let i = w * W; i < (w + 1) * W; i++) s += mixL[i] * mixL[i] + mixR[i] * mixR[i]; db[w] = 10 * Math.log10(s / (2 * W) + 1e-12); }
  const sorted = [...db].sort((x, y) => x - y), med = sorted[Math.floor(nW / 2)];
  for (let w = 0; w < nW; w++) {
    const t = w * 0.05; if (t < 0.5 || t > TOTAL - 3.2) continue;
    if (db[w] < med - 30) scan.push(`${t.toFixed(2)} 秒太小聲（${(db[w] - med).toFixed(1)} dB）`);
    if (w >= 4) { const prev = Math.max(db[w - 4], db[w - 3]); if (db[w] < prev - 15) scan.push(`${t.toFixed(2)} 秒突然掉 ${(prev - db[w]).toFixed(1)} dB`); }
  }
}

// ---------- 寫 WAV、量響度、接進影片 ----------
const wav = join(DIR, '配樂.wav');
{
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mixL[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mixR[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(wav, buf);
}
const loud = (file) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  const tail = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  return { I: +(/I:\s+(-?[\d.]+) LUFS/.exec(tail)?.[1]), LRA: +(/LRA:\s+(-?[\d.]+) LU/.exec(tail)?.[1]), TP: +(/Peak:\s+(-?[\d.]+) dBFS/.exec(tail)?.[1]) };
};
const before = loud(wav);
const gainDb = Math.min(LOUDNESS - before.I, -1.5 - before.TP);
const enc = (codec) => spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', SILENT, '-i', wav, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
  '-af', `volume=${gainDb.toFixed(2)}dB`, '-c:a', codec, '-b:a', '192k', '-ar', String(SR), '-movflags', '+faststart', '-shortest', OUT], { stdio: 'inherit' });
if (enc('aac_at').status !== 0 && enc('aac').status !== 0) throw new Error('接配樂失敗');
const after = loud(OUT);
const dur = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', OUT]).toString().trim();

console.log(`配樂：${TOTAL.toFixed(2)} 秒、${NB} 小節（每分鐘 ${TL.bpm} 拍）`);
console.log('對拍（卡片、核准、發佈離小節線多遠）：');
for (const c of check) console.log(`  ${c.v.toFixed(3).padStart(8)} 秒  ${(c.err * 1000).toFixed(0).padStart(4)} 毫秒  ${c.what}`);
console.log(`  最大偏差 ${(Math.max(...check.map((c) => Math.abs(c.err))) * 1000).toFixed(0)} 毫秒（一格是 33 毫秒）`);
console.log('各軌配平：\n  ' + levels.join('\n  '));
console.log(scan.length ? `斷音檢查：${scan.length} 處\n  ` + scan.slice(0, 20).join('\n  ') : '斷音檢查：沒有突然掉音或整段太小聲的地方');
console.log(`響度：配樂 ${before.I} LUFS → 影片裡 ${after.I} LUFS（目標 ${LOUDNESS}），真實峰值 ${after.TP} dBFS，起伏 ${after.LRA} LU`);
console.log(`長度：無聲版 ${TOTAL.toFixed(2)} 秒、配樂版 ${dur.toFixed(2)} 秒 → ${OUT}`);
