// 教學影片用的示範網站（業主版-FR-025）：開一台這台電腦的開發伺服器，資料庫與模擬的 R2 放在新的資料夾，
// 放進示範資料（卡拉、阿哲、小明，卡拉有自訂的頁面）。不連 PikPak（NO_PIKPAK）、不連網路、不碰 Cloudflare、不動原本的 .local/oo-video.sqlite。
// 單獨執行：node tools/tutorial/demo-server.mjs [連接埠]  → 開著，按 Ctrl+C 結束
// 資料夾：.local/教學影片/站-時間/（每次新的一份；不用的話自己移到垃圾桶）
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seed } from '../club-seed.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const PASSWORD = 'tutorial-only-管理';

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

export async function startDemo({ port = 0 } = {}) {
  const PORT = port || await freePort();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dir = join(ROOT, '.local', '教學影片', '站-' + stamp);
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, OO_DB: join(dir, 'site.sqlite'), OO_R2: join(dir, 'bucket'), POINT_DB: join(dir, 'point.sqlite'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NO_GUARD: '1', NODE_NO_WARNINGS: '1' };
  for (const k of ['DAV_URL', 'DAV_AUTH', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
  env.NO_PIKPAK = '1';
  let log = '';
  const proc = await new Promise((good, bad) => {
    const p = spawn(process.execPath, [join(ROOT, 'tools/dev.mjs'), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
    p.stderr.on('data', (d) => { log += d; });
    p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
    setTimeout(() => bad(new Error('開發伺服器啟動太久：' + log)), 30000);
  });
  const base = `http://localhost:${PORT}`;
  await seed({ site: base, password: PASSWORD, page: true });
  return { base, dir, password: PASSWORD, stop: () => proc.kill('SIGTERM') };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const d = await startDemo({ port: Number(process.argv[2]) || 0 });
  console.log(`示範網站：${d.base}/　管理端密碼：${d.password}　資料夾：${d.dir}`);
  console.log('示範帳號 creator@demo.test、viewer@demo.test，密碼 demo-password。Ctrl+C 結束。');
  process.on('SIGINT', () => { d.stop(); process.exit(0); });
  process.on('SIGTERM', () => { d.stop(); process.exit(0); });
}
