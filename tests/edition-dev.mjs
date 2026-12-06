// 業主交付版的開發伺服器從頭到尾（業主版-FR-001）：沒有 PikPak 帳密，只用 R2。
// 用法：node tests/edition-dev.mjs
// 做法：開一台開發伺服器（4179；暫時的資料庫、模擬的 R2 儲存桶放在暫時的資料夾、測試用的管理員密碼、完全不給 PikPak 帳密），
//       用上片工具（tools/r2-upload.mjs）把一個作品資料夾傳上去，管理端上架，再用訪客與會員的身分拿影片。
// 不連網路、不需要鑰匙圈、不碰 Cloudflare。跑完把暫時的資料夾收掉。
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4179, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-密碼';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-edition-dev-'));

// 這台電腦上的作品資料夾：一支影片、一張 logo
const folder = join(tmp, '作品丁');
mkdirSync(folder, { recursive: true });
const CLIP = Buffer.from('edition-dev-clip-'.repeat(64));
writeFileSync(join(folder, '作品丁_S01_E01.mp4'), CLIP);
writeFileSync(join(folder, 'logo.webp'), Buffer.from('edition-dev-logo'));

// 開發伺服器：把 PikPak 相關的環境變數全部拿掉，確定它不靠 PikPak 也能起來
const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 業主版借用 APP 版的 PikPak 帳密（業主版-FR-012）：這支檢查不能連到真的 PikPak
let log = '';
const server = await new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; if (log.includes('管理端：')) good(p); });
  p.stderr.on('data', (d) => { log += d; });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）：' + log)));
  setTimeout(() => bad(new Error('開發伺服器啟動太久：' + log)), 20000);
});

const jar = () => ({ cookie: '' });
const owner = jar(), guest = jar(), fan = jar();
const site = async (who, method, path, body, headers = {}) => {
  const r = await fetch(SITE + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: who.cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) who.cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return r;
};
const tool = (args) => new Promise((done) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/r2-upload.mjs', import.meta.url)), ...args], { env: { ...env, OO_ADMIN_PASSWORD: PASSWORD }, stdio: ['ignore', 'pipe', 'pipe'] });
  let all = '';
  p.stdout.on('data', (d) => { all += d; });
  p.stderr.on('data', (d) => { all += d; });
  p.on('exit', (code) => done({ code, all }));
});

try {
  ok('開發伺服器沒有 PikPak 帳密也啟動了，啟動訊息寫明「只用 R2」', log.includes('網站＋後台') && log.includes('只用 R2'), log);

  const up = await tool(['put', folder, '--site', SITE]);
  ok('上片工具把作品資料夾傳上去並同步（結束碼 0）', up.code === 0, up.all.slice(-400));

  await site(owner, 'POST', '/api/admin/login', { password: PASSWORD });
  let s = await (await site(owner, 'GET', '/api/admin/state')).json();
  const v = s.videos.find((x) => x.source === 'r2');
  ok('管理端：R2 有 1 支影片（草稿）；來源狀態正常、沒有接 PikPak', s.videos.length === 1 && v?.status === 'draft' && s.source.ok === true && s.source.pikpak === false && s.source.r2?.files === 1, { n: s.videos.length, v: v && v.status, source: s.source });

  await site(owner, 'PATCH', '/api/admin/videos/' + v.id, { status: 'published' });
  let r = await site(guest, 'GET', '/media/' + v.id, null, { range: 'bytes=0-' });
  ok('上架之後：訪客拿影片被擋（401）', r.status === 401, r.status);

  r = await site(fan, 'POST', '/api/auth/register', { email: 'fan@example.com', name: '觀眾', password: 'password123' });
  ok('註冊一位會員', r.status === 200, r.status);
  r = await site(fan, 'GET', '/media/' + v.id, null, { range: 'bytes=0-' });
  const body = Buffer.from(await r.arrayBuffer());
  ok('會員拿影片：206，內容和這台電腦上的檔案一樣', r.status === 206 && body.equals(CLIP), { status: r.status, len: body.length });

  const cat = await (await site(fan, 'GET', '/api/catalog.js')).text();
  ok('網站的片庫清單有這支影片，沒有錯誤，也沒有檔名與儲存桶的位置', cat.includes('/media/' + v.id) && !cat.includes('"error"') && !/r2:|lib\/|作品丁_S01/.test(cat), cat.slice(0, 200));

  /* ---------- 會員制度（業主版-FR-002）：在真的開發伺服器上走一次 ---------- */
  const maker = jar();
  await site(maker, 'POST', '/api/auth/register', { email: 'maker@example.com', name: '創作者', password: 'password123' });
  r = await site(maker, 'POST', '/api/creator/apply', { name: '創作者的頻道', payout: '銀行帳戶' });
  ok('會員申請成為創作者', r.status === 200, r.status);
  const appId = (await (await site(owner, 'GET', '/api/admin/club/apps')).json()).items[0]?.id;
  const kid = (await (await site(owner, 'POST', `/api/admin/club/apps/${appId}/approve`, {})).json()).creatorId;
  const silver = (await (await site(maker, 'POST', '/api/creator/plans', { name: '銀牌', month: 600 })).json()).id;
  r = await site(owner, 'PATCH', '/api/admin/club/videos/' + v.id, { creatorId: kid, visibility: 'plan', minPlan: silver });
  ok('業主核准、創作者開了銀牌、這支影片設成「銀牌以上」', !!kid && !!silver && r.status === 200, { kid, silver, status: r.status });
  r = await site(fan, 'GET', '/media/' + v.id, null, { range: 'bytes=0-' });
  ok('沒有方案的會員：403', r.status === 403, r.status);
  // 付款（業主版-FR-017，點數制作廢）：業主打開一種收款方式 → 會員開單、按已付款 → 業主確認收款
  r = await site(owner, 'PUT', '/api/admin/club/pay', { pay: { crypto: { on: true, chains: { 'usdt-trc20': { on: true, address: 'T' + 'A'.repeat(33) } } } } });
  ok('業主打開 USDT（TRON）收款', r.status === 200, r.status);
  r = await site(fan, 'POST', '/api/fan/orders', { kind: 'plan', plan: silver, term: 'month', method: 'usdt-trc20', idem: 'edition-dev-order-1', expect: 600 });
  const order = r.status === 200 ? (await r.json()).order : null;
  ok('會員開單：銀牌一個月 US$6.00，待付款', !!order && order.status === 'open' && order.amount === 600, r.status);
  await site(fan, 'POST', `/api/fan/orders/${order.id}/paid`, { ref: 'edition-dev' });
  r = await site(owner, 'POST', `/api/admin/club/orders/${order.id}/confirm`, {});
  ok('業主確認收款：已生效', r.status === 200 && (await r.json()).order.status === 'paid', r.status);
  r = await site(fan, 'GET', '/media/' + v.id, null, { range: 'bytes=0-' });
  ok('買了之後播得到（206，內容正確）', r.status === 206 && Buffer.from(await r.arrayBuffer()).equals(CLIP), r.status);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tmp, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
