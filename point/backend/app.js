/*
 * 儲值服務 point.example.com 的後台（業主版-FR-006）
 * ------------------------------------------------------------
 *   POST /api/session         { token }  從會員的帳號頁面帶過來的一次性憑證 → 這裡自己的登入
 *   POST /api/logout
 *   GET  /api/state           我是誰、餘額（向會員系統問）、點數包、全部的付款方式（methods）與開著的鏈（chains）
 *   GET  /api/orders          我的訂單（新的在前，最多 20 張）
 *   POST /api/orders          { pack, chain, token, idem } 開一張訂單（金額由這裡算，瀏覽器送來的價格一律不看）
 *                             { pack, method: 'fiat', currency, idem }：法幣。金流還沒接通時回 503（code: closed），見 methods.js
 *   GET  /api/orders/訂單號    一張訂單（只有本人看得到；別人的一律 404）
 *   POST /api/orders/訂單號/cancel   取消還沒付的
 * 其他網址：交給網站檔案（point/site/）。不論是誰回應，一律加上 harden() 的安全標頭。
 *
 * 安全的規矩：
 *   - 登入小餅乾：正式站叫 __Host-pt（只屬於 point.example.com、不能被子網域蓋掉）、Secure、HttpOnly、SameSite=Strict、12 小時。
 *     小餅乾裡是 32 位元組的隨機值，資料庫只存它的 SHA-256。club 的登入不會帶過來，point 也讀不到 club 的小餅乾
 *   - 會改東西的請求：一定要是 JSON、Origin 一定要是 point 自己（別的網站偷送的擋下）
 *   - 錯誤訊息不帶內部細節；記錄只寫會員代號與訂單號，不寫憑證、不寫小餅乾
 *
 * cfg：
 *   db          D1（或 backend/sqlite-d1.js）
 *   club        { redeem, balance, credit }：正式站是服務連線（env.CLUB），這台電腦是 backend/point-bridge.js
 *   chains      開著的鏈（chains.js 的 openChains）
 *   fiat        point.config.json 的 fiat：每種法幣用哪一家金流（還沒接通是 null）
 *   now         毫秒時間（檢查可以往後撥）
 *   dev         這台電腦的開發模式：畫面上標出「開發用的假地址，不要轉帳」
 */
import { makePointStore, SESSION_MS } from './store.js';
import { show } from './amount.js';
import { CHAINS } from './chains.js';
import { listMethods, FIAT } from './methods.js';

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const IDEM = /^[\w-]{8,64}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/*
 * 每一個回應都加的安全標頭（網頁、樣式、程式、API 都一樣）
 *   CSP：只准跑、只准載入 point 自己的檔案；不准被任何網站嵌進去（防騙點擊）；表單只能送回自己
 *   不送來源網址、不准瀏覽器猜檔案類型、不開相機麥克風定位與付款介面
 *   HSTS（只在 https）：瀏覽器記住這個網址一律用 https
 */
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
export function harden(res, { https = true } = {}) {
  const out = new Response(res.body, res);
  const h = out.headers;
  h.set('Content-Security-Policy', CSP);
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  if (https) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return out;
}

export function createPointApp(cfg) {
  const now = cfg.now || Date.now;
  const store = makePointStore(cfg.db, { now });
  const chains = cfg.chains || [];
  const byId = new Map(chains.map((c) => [c.id, c]));

  const cookieName = (https) => (https ? '__Host-pt' : 'pt');   // __Host- 只能用在 https；這台電腦的 http 用 pt
  const cookie = (https, value, age) => `${cookieName(https)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${https ? '; Secure' : ''}`;
  const tokenOf = (request, https) => {
    const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${cookieName(https).replace(/[-_]/g, '\\$&')}=([A-Za-z0-9_-]{43})(?:;|$)`));
    return m ? m[1] : null;
  };

  // 給畫面的訂單：不帶會員代號、不帶內部欄位
  async function view(o) {
    const c = CHAINS[o.chain];
    const t = o.transfer ? await store.transferOf(o.transfer) : null;
    const status = o.status === 'open' && o.expires_at <= now() ? 'expired' : o.status;
    return {
      id: o.id, status, points: o.points, bonus: o.bonus, total: o.points + o.bonus, price: o.price,
      chain: o.chain, chainName: c.name, std: c.std, token: o.token, amount: show(o.amount4), address: o.address,
      createdAt: o.created_at, expiresAt: o.expires_at, tx: o.tx || null,
      confirmations: t ? t.confirmations : 0, need: c.confirm, final: t ? t.final === 1 : false,
      creditedAt: o.credited_at || null, manual: status === 'manual',
    };
  }
  const chainsView = () => chains.map((c) => ({ id: c.id, name: c.name, std: c.std, note: c.note, tokens: c.tokenList }));

  async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname, method = request.method;
    if (!path.startsWith('/api/')) return null;
    const https = url.protocol === 'https:';
    try {
      // 會改東西的：一定要 JSON、一定要是 point 自己的頁面送的
      if (method !== 'GET' && method !== 'HEAD') {
        if (!(request.headers.get('content-type') || '').includes('application/json')) return json({ error: '格式不對。' }, 415);
        if (request.headers.get('origin') !== url.origin) return json({ error: '請從儲值頁操作。' }, 403);
      }
      let body = {};
      if (method === 'POST') { try { body = await request.json(); } catch { body = {}; } }

      if (path === '/api/session' && method === 'POST') {
        const token = typeof body.token === 'string' && TOKEN.test(body.token) ? body.token : null;
        const who = token ? await cfg.club.redeem(token) : null;
        if (!who || !who.memberId) return json({ error: '這個連結已經用過或過期了，請回到你的帳號頁面，重新按「儲值」。', code: 'pass' }, 401);
        const value = b64(crypto.getRandomValues(new Uint8Array(32)));
        await store.openSession(who.memberId, who.name, value);
        return json({ ok: true }, 200, { 'Set-Cookie': cookie(https, value, SESSION_MS / 1000) });
      }
      if (path === '/api/logout' && method === 'POST') {
        await store.closeSession(tokenOf(request, https));
        return json({ ok: true }, 200, { 'Set-Cookie': cookie(https, '', 0) });
      }

      const token = tokenOf(request, https);
      const me = token ? await store.session(token) : null;

      if (path === '/api/state' && method === 'GET') {
        // 這裡不放會員系統的網址或名字（使用者 2026-11-22：兩個站在網頁上不能有明面的連接、不能提到另一個站）
        const base = { packs: await store.packs(), chains: chainsView(), methods: listMethods(chains, cfg.fiat || {}), dev: !!cfg.dev };
        if (!me) return json({ ...base, me: null });
        const b = await cfg.club.balance(me.memberId);
        if (!b || !b.active) return json({ ...base, me: null, code: 'inactive' });
        return json({ ...base, me: { name: b.name || me.name }, balance: b.balance });
      }

      if (!me) return json({ error: '請從你的帳號頁面按「儲值」進來。', code: 'login' }, 401);

      if (path === '/api/orders' && method === 'GET') return json({ items: await Promise.all((await store.myOrders(me.memberId)).map(view)) });
      if (path === '/api/orders' && method === 'POST') {
        const pack = (await store.packs()).find((p) => p.id === body.pack);
        if (!pack) return json({ error: '請選一個點數包。', field: 'pack' }, 400);
        // 法幣：金流還沒接通（methods.js 的 PROVIDERS 是空的），一律尚未開放
        if (body.method === 'fiat') {
          if (!FIAT[body.currency]) return json({ error: '請選一種付款方式。', field: 'method' }, 400);
          return json({ error: `${FIAT[body.currency].name}付款尚未開放。`, code: 'closed' }, 503);
        }
        const chain = byId.get(body.chain);
        if (!chain && CHAINS[body.chain]) return json({ error: `${CHAINS[body.chain].name} 尚未開放。`, code: 'closed' }, 503);
        if (!chain) return json({ error: '請選一條鏈。', field: 'chain' }, 400);
        if (!chain.tokenList.includes(body.token)) return json({ error: `${chain.name} 不收 ${String(body.token || '').slice(0, 8)}。`, field: 'token' }, 400);
        if (typeof body.idem !== 'string' || !IDEM.test(body.idem)) return json({ error: '少了這一筆的編號。' }, 400);
        const b = await cfg.club.balance(me.memberId);
        if (!b || !b.active) return json({ error: '這個帳號目前不能儲值。', code: 'inactive' }, 403);
        const { order, repeat } = await store.createOrder({ memberId: me.memberId, pack, chain: chain.id, token: body.token, address: chain.address, idem: body.idem });
        return json({ order: await view(order), repeat });
      }
      const one = path.match(/^\/api\/orders\/(P[0-9A-HJKMNP-TV-Z]{12})(\/cancel)?$/);
      if (one && !one[2] && method === 'GET') {
        const o = await store.myOrder(me.memberId, one[1]);
        if (!o) return json({ error: '沒有這張訂單。' }, 404);
        const out = { order: await view(o) };
        if (o.status === 'credited') { const b = await cfg.club.balance(me.memberId); if (b && b.active) out.balance = b.balance; }
        return json(out);
      }
      if (one && one[2] && method === 'POST') {
        if (!(await store.myOrder(me.memberId, one[1]))) return json({ error: '沒有這張訂單。' }, 404);
        return json({ order: await view(await store.cancelOrder(me.memberId, one[1])) });
      }
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      if (!e.status) (cfg.log || console.error)('[point] 後台出錯', e && e.message);
      return json({ error: e.status ? e.message : '後台出錯了，請稍後再試。', code: e.code }, e.status || 500);
    }
  }

  // 對外的入口：/api/ 由上面回應，其他交給 files（網站檔案）；不論誰回應，一律加安全標頭。正式站與開發伺服器都走這一個
  async function serve(request, files) {
    const res = (await handle(request)) || (await files(request));
    return harden(res, { https: new URL(request.url).protocol === 'https:' });
  }

  return { handle, serve, store };
}
