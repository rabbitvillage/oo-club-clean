#!/usr/bin/env node
/*
 * 儲值服務的本機開發伺服器（業主版-FR-006）
 * ------------------------------------------------------------
 * 用法：node point/tools/dev.mjs [連接埠]       預設 4290，只接受這台電腦自己的連線（127.0.0.1）
 *
 * 和 club 接起來：club 的開發伺服器要帶上這個網址，「儲值」才會轉過來：
 *   POINT_ORIGIN=http://localhost:4290 node tools/dev.mjs 4175
 *   node point/tools/dev.mjs 4290
 * 正式站兩個服務之間是 Cloudflare 的服務連線；這台電腦沒有，改成直接打開 club 的資料庫檔，
 * 用同一份 backend/point-bridge.js 換登入、查餘額、入點（OO_DB 換 club 的資料庫檔，和 club 的開發伺服器一致）。
 *
 * 鏈：一律用假鏈（point/tools/fake-chain.mjs），不連任何區塊鏈。收款地址是假的（畫面上會標「開發用的假地址」）。
 *   替訂單付款：node point/tools/fake-chain.mjs pay 訂單號 → confirm 訂單號。每 3 秒對帳一次。
 * 資料：.local/oo-point.sqlite（POINT_DB 可以換）、.local/point-fake-chain.json。
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openD1 } from '../../backend/sqlite-d1.js';
import { makeStore } from '../../backend/store.js';
import { makePointBridge } from '../../backend/point-bridge.js';
import { createPointApp } from '../backend/app.js';
import { makeWatcher } from '../backend/watch.js';
import { openChains } from '../backend/chains.js';
import { makeFakeChain, DEV_RECEIVE } from './fake-chain.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const site = resolve(root, 'point/site');
const port = Number(process.argv[2]) || 4290;
const local = (f) => resolve(root, '.local', f);
mkdirSync(resolve(root, '.local'), { recursive: true });

const clubDb = openD1(process.env.OO_DB || local('oo-video.sqlite'));
const club = makePointBridge({ db: clubDb, store: makeStore(clubDb) });
const fake = makeFakeChain(process.env.POINT_FAKE || local('point-fake-chain.json'));
const chains = openChains(DEV_RECEIVE);
const app = createPointApp({ db: openD1(process.env.POINT_DB || local('oo-point.sqlite')), club, chains, dev: true });
const watcher = makeWatcher({ store: app.store, chains, providers: fake.providers, club, log: (m) => console.log(m) });
setInterval(() => watcher.sweep().catch((e) => console.log('[對帳] 出錯', e.message)), Number(process.env.SWEEP_MS) || 3000);

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

createServer(async (req, res) => {
  const headers = {};
  for (const k of ['cookie', 'content-type', 'origin']) if (req.headers[k]) headers[k] = req.headers[k];
  let body;
  if (!['GET', 'HEAD'].includes(req.method)) { const parts = []; for await (const c of req) parts.push(c); body = Buffer.concat(parts); }
  let out;
  try {
    out = await app.serve(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body }), async (request) => {
      // 網站檔案：只送 point/site 裡面的
      let path = decodeURIComponent(new URL(request.url).pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(site, path));
      if (!file.startsWith(site + sep)) return new Response('not found', { status: 404 });
      try { return new Response(await readFile(file), { headers: { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' } }); }
      catch { return new Response('not found', { status: 404 }); }
    });
  } catch { out = new Response('error', { status: 500 }); }
  const h = {};
  out.headers.forEach((v, k) => { h[k] = v; });
  const cookies = out.headers.getSetCookie ? out.headers.getSetCookie() : [];
  if (cookies.length) h['set-cookie'] = cookies;
  res.writeHead(out.status, h);
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`儲值頁（開發）：http://localhost:${port}　假鏈、假地址，不連任何區塊鏈`));
