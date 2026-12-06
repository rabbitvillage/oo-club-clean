// 上架後的冒煙測試：只讀、不登入、不寫任何資料。確認兩個網址都在、畫面拿得到、鑰匙有帶、該擋的有擋。
// 跑法（在專案根目錄）：
//   node crm/tests/smoke.mjs           正式（https://desk.example.net、https://optout.example.net）
//   node crm/tests/smoke.mjs --local   本機開發（http://localhost:8787、http://optout.localhost:8787，要先開本機 CRM）
// 新網址這台電腦可能還記著「查不到」，所以正式的網址直接問 1.1.1.1 拿位址再連（不改這台電腦的設定）。
import { Resolver } from 'node:dns';
import http from 'node:http';
import https from 'node:https';

const local = process.argv.includes('--local');
const DESK = local ? 'http://localhost:8787' : 'https://desk.example.net';
const OPTOUT = local ? 'http://optout.localhost:8787' : 'https://optout.example.net';

const resolver = new Resolver();
resolver.setServers(['1.1.1.1']);
const lookup = (hostname, opts, cb) =>
  resolver.resolve4(hostname, (err, addrs) => {
    if (err || !addrs?.length) return cb(err ?? new Error(`查不到 ${hostname}`));
    if (opts?.all) cb(null, addrs.map((address) => ({ address, family: 4 })));
    else cb(null, addrs[0], 4);
  });

function request(url, { method = 'GET', headers = {}, body } = {}) {
  const u = new URL(url);
  const isLocal = u.hostname === 'localhost' || u.hostname.endsWith('.localhost');
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve) => {
    const req = mod.request(
      {
        method,
        host: isLocal ? '127.0.0.1' : u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { Host: u.host, 'User-Agent': 'oo-crm-smoke', ...headers },
        ...(isLocal ? {} : { lookup, servername: u.hostname }),
        timeout: 15000,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* 不是 JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('逾時')));
    req.on('error', (e) => resolve({ status: 0, headers: {}, text: String(e.message), json: null }));
    if (body) req.write(body);
    req.end();
  });
}

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('✗', name, '　實際：', typeof got === 'string' ? got.slice(0, 200) : JSON.stringify(got)?.slice(0, 200));
  }
};
const brief = (r) => `${r.status} ${r.json ? JSON.stringify(r.json) : r.text}`;

console.log(`冒煙測試：${DESK}、${OPTOUT}`);

// 兩個網址都活著
let r = await request(`${DESK}/healthz`);
ok('團隊網址 /healthz 回 ok', r.status === 200 && r.text === 'ok', brief(r));
r = await request(`${OPTOUT}/healthz`);
ok('退訂網址 /healthz 回 ok', r.status === 200 && r.text === 'ok', brief(r));

// 畫面
r = await request(`${DESK}/`);
ok('團隊首頁是畫面（HTML）', r.status === 200 && /text\/html/.test(r.headers['content-type'] ?? '') && /<html/i.test(r.text), brief(r));
ok('畫面有安全標頭（CSP、不能被嵌入、不猜檔案類型）',
  !!r.headers['content-security-policy'] && r.headers['x-frame-options'] === 'DENY' && r.headers['x-content-type-options'] === 'nosniff', r.headers);
for (const p of ['/js/app.js', '/css/app.css', '/i18n/zh-Hant.js', '/i18n/zh-Hans.js']) {
  r = await request(`${DESK}${p}`);
  ok(`畫面檔案拿得到：${p}`, r.status === 200 && r.text.length > 100, `${r.status}`);
}

// 介面：鑰匙有帶（沒帶的話正式環境回 503 keys_missing）、沒登入要擋
r = await request(`${DESK}/api/me`);
ok('沒登入看「自己」回 401 auth_required（不是 503：鑰匙有帶）', r.status === 401 && r.json?.code === 'auth_required', brief(r));
ok('介面回應不能被快取', /no-store/.test(r.headers['cache-control'] ?? ''), r.headers['cache-control']);
r = await request(`${DESK}/api/settings`);
ok('沒登入看設定回 401', r.status === 401, brief(r));
r = await request(`${DESK}/api/auth/setup/not-a-real-token`);
ok('假的設定連結回 404 invalid_token', r.status === 404 && r.json?.code === 'invalid_token', brief(r));
r = await request(`${DESK}/api/nope`);
ok('沒有的網址回 404', r.status === 404, brief(r));

// 擋跨站請求
const login = JSON.stringify({ email: 'nobody@example.com', password: 'x' });
r = await request(`${DESK}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: login });
ok('沒帶 X-CRM 的登入回 403 csrf', r.status === 403 && r.json?.code === 'csrf', brief(r));
r = await request(`${DESK}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-CRM': '1', Origin: 'https://evil.example' },
  body: login,
});
ok('別的網站送來的登入回 403 bad_origin', r.status === 403 && r.json?.code === 'bad_origin', brief(r));

// 退訂網址只有退訂頁
r = await request(`${OPTOUT}/`);
ok('退訂網址的首頁回 404', r.status === 404, brief(r));
r = await request(`${OPTOUT}/api/me`);
ok('退訂網址沒有介面（/api 回 404）', r.status === 404, brief(r));
r = await request(`${OPTOUT}/u/not-a-real-token`);
ok('假的退訂連結回 404 的說明頁（HTML）', r.status === 404 && /text\/html/.test(r.headers['content-type'] ?? ''), brief(r));

console.log(`冒煙測試：${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
