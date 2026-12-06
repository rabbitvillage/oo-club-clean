// 把錄下來的每一格（JPG + 時間）接成固定每秒 30 格的 mp4（業主版-FR-025）。沒有聲音。
// 瀏覽器只有畫面有變才送一格，畫面不動的那幾秒靠「這一格要停多久」補上（ffmpeg 的 concat 清單）。
// 用法：node tools/tutorial/assemble.mjs <錄影資料夾> <輸出.mp4>
//   錄影資料夾裡要有 frames.json：[{ t: 秒, file: 絕對路徑 }, …, { t: 結束的秒, end: true }]
import { readFileSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.log('用法：node tools/tutorial/assemble.mjs <錄影資料夾> <輸出.mp4>'); process.exit(1); }
const raw = JSON.parse(readFileSync(join(dir, 'frames.json'), 'utf8'));
// 清單裡除了畫面，還有 { cut: true }（暫停錄影的那一刻：前一格停到這裡為止，暫停的那段時間剪掉）與 { end: true }
const end = raw.find((f) => f.end)?.t ?? raw.filter((f) => f.file).at(-1).t + 2;
// 保險：時間落在下一個剪接點（或結尾）之後的格子不要，接起來的長度才會剛好等於錄影時算的影片時間（FR-025 第 8 節，配樂靠它對拍）
const list = raw.filter((f, i) => !f.file || !(f.t >= (raw.slice(i + 1).find((x) => x.cut || x.end)?.t ?? end)));
const frames = list.filter((f) => f.file);
// 每一格的大小要一樣：瀏覽器即時送來的格子是 1280×720，但「繼續錄影」時補拍的那一張是 1920×1080（乘了 1.5 倍）。
// 大小不同的格子混在一起，ffmpeg 換大小時會重設濾鏡、把那一張吃掉，前一個畫面（例如卡片）就多停到下一格進來為止，
// 剪接點會晚到半秒多、不在拍上。所以先把大小不同的格子縮成和大多數格子一樣大（另存一份，原檔不動）再接。
function jpegSize(file) { // 只讀檔頭，找 SOF 區段裡的寬高
  const fd = openSync(file, 'r'), b = Buffer.alloc(65536), n = readSync(fd, b, 0, b.length, 0);
  closeSync(fd);
  for (let i = 2; i + 9 < n;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`;
    i += 2 + b.readUInt16BE(i + 2);
  }
  return '?';
}
const sizes = frames.map((f) => jpegSize(f.file)), count = {};
for (const s of sizes) count[s] = (count[s] || 0) + 1;
const main = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
let resized = 0;
frames.forEach((f, i) => {
  if (sizes[i] === main) return;
  const fixed = f.file.replace(/\.jpg$/i, `-${main}.jpg`);
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', f.file, '-vf', `scale=${main.replace('x', ':')}:flags=lanczos`, '-q:v', '2', fixed]);
  f.file = fixed;
  resized++;
});
// 每一格「從第幾秒開始」先四捨五入到微秒，停多久 = 下一格的開始 − 這一格的開始。
// 不要每一格的長度各自四捨五入：瀏覽器每 16.667 毫秒一格，各自進位到 0.0167 秒，七千多格會多出 0.2 秒，整支片慢慢跟配樂錯開。
// option framerate 1000：每張圖的時間單位是千分之一秒（預設是 1/25 秒，每一格的時間會被擠到 40 毫秒的格線上，動作會一頓一頓）
let txt = 'ffconcat version 1.0\n', total = 0;
const us = (s) => Math.round(s * 1e6) / 1e6;
list.forEach((f, i) => {
  if (!f.file) return;
  const next = list.slice(i + 1).find((x) => x.t !== undefined)?.t ?? end;
  const s0 = us(total);
  total += Math.max(0.001, next - f.t);
  txt += `file '${f.file.replace(/'/g, "'\\''")}'\noption framerate 1000\nduration ${(us(total) - s0).toFixed(6)}\n`;
});
// concat 規定最後一格要再寫一次；但這一格會再多停一次最後一格的時間，所以下面用 -t 切在正確的長度
txt += `file '${frames.at(-1).file.replace(/'/g, "'\\''")}'\noption framerate 1000\n`;
const listFile = join(dir, 'concat.txt');
writeFileSync(listFile, txt);
console.log(`共 ${frames.length} 格（丟掉 ${raw.filter((f) => f.file).length - frames.length} 格超過剪接點的；${resized} 格大小不同，已縮成 ${main}）、${total.toFixed(3)} 秒 → ${out}`);
// -r 30：固定每秒 30 格（不動的畫面也一格一格寫，播放器、剪輯軟體都好處理）
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
  '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p', '-r', '30', '-t', total.toFixed(4), '-c:v', 'libx264', '-preset', 'slow', '-crf', '20',
  '-movflags', '+faststart', '-an', out], { stdio: 'inherit' });
