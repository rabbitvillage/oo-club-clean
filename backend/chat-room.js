/*
 * 聊天室：一場直播一間（Cloudflare Durable Objects『可以保持連線的小型後台』）
 * ------------------------------------------------------------
 * 只跑在 Cloudflare 的執行環境裡（這台電腦開發與檢查時，由 miniflare 用同一個執行環境跑，見 tools/dev.mjs、tests/chat-api.mjs）。
 * 外面連不到它：一律先經過後台的入口（backend/worker-core.js 的 /api/chat/直播代號），
 * 入口用會員的登入狀態查出「這個人是誰、能不能發言」，放在標頭裡交進來。所以這裡相信標頭的內容。
 *
 * 連線是 WebSocket『瀏覽器和後台之間一直開著的連線』，用「休眠」的做法：沒有人說話時聊天室會休眠、不計費，連線照樣留著。
 * 休眠之後記憶體裡的東西會不見，所以：每條連線自己的資料放在連線的附件上（serializeAttachment），訊息放在聊天室自己的資料庫裡。
 *
 * 訊息的格式（都是一行 JSON 文字）：
 *   瀏覽器 → 聊天室   { t: 'say', text, re?, gif? }   發言。re：回覆哪一則（訊息代號）；gif：一張 GIF（業主版-FR-018），有 GIF 時文字可以空著
 *                     { t: 'react', id, emoji, on }   對一則訊息按心情反應（on: false 是拿掉；業主版-FR-018）
 *                     { t: 'burst', emoji }           飄一個 emoji（業主版-FR-018）
 *                     { t: 'del', id }                刪除一則（只有管理員可以）
 *                     ping                            瀏覽器每隔一陣子送一次，聊天室不用醒來就會回 pong，讓連線不被中途的設備切掉
 *   聊天室 → 瀏覽器   { t: 'hello', you, list, n, mine } 剛連上：你是誰、能做哪些事、最近的訊息、聊天室裡現在有幾個人、你按過的反應（{ 訊息代號: [表情…] }）
 *                     { t: 'n', n }               有人進來或離開：現在有幾個人
 *                     { t: 'msg', m }             有人發言。m = { id, at, name, role, text, re?, gif?, rx? }；打賞（業主版-FR-017）的 role 是 tip，多一個 amount（例如 'US$5.00'）
 *                                                 re = { id, name, text } 回覆的那一則（當時的名字與開頭幾個字；那一則被刪了是 { id, gone: true }）
 *                                                 rx = [[表情, 人數]…] 這一則的反應（照第一個人按下去的先後排）
 *                     { t: 'rx', list }           反應變了：[{ id, counts: [[表情, 人數]…], mine? }]（mine 只給按的那個人，是他現在按著的表情）
 *                     { t: 'burst', list }        大家飄的 emoji：[[表情, 幾個]…]（不含你自己飄的，你自己的畫面上已經飄過了）
 *                     { t: 'del', id }            有一則被刪掉了（引用它的回覆，畫面上也把引用換成「已刪除」）
 *                     { t: 'err', why, id? }      你剛才那一則沒有送出：fast 太快、long 太長、empty 空的、guest 還沒登入、gone 帳號不能用了、
 *                                                 re 要回覆的那一則不在了、gif 這張 GIF 不能用、max 同一則最多三種反應、missing 那一則不在了
 * role：host 主播、admin 管理員、member 會員、guest 訪客（只能看）；tip 是打賞的那一則（不是哪個人發言，是後台送進來的）。
 *
 * 打賞（業主版-FR-017）：業主確認收款之後，後台用 POST …/announce 把它送進來（{ name 打賞的人, amount 金額, text 留言, session 這一場 }）。
 * 外面連不到這裡：後台的入口只把 WebSocket 連線交進來（backend/worker-core.js 的 openChat 一律改成 GET），所以這個 POST 只有後台自己送得出來。
 *
 * 規則（使用者 2026-11-17 同意的方案）：一則最多 200 個字；同一個人兩則之間至少隔 2 秒；保留最近 200 則；
 * 換了一場直播（session 不同）就把上一場的內容清掉；最後一個人離開一小時後也清掉。
 * 社群互動（業主版-FR-018）：心情反應、GIF、飄 emoji 由業主在管理端「社群」開關，入口放在標頭的 fx 裡交進來（{ rx, gif, burst }）。
 * 反應與飄 emoji 不是每按一下就送給每一個人：先記著，每 0.4 秒合成一次送出（人多的時候聊天室才不會被按爆）。
 */
import { DurableObject } from 'cloudflare:workers';
import { EMOJI, MAX_REACTIONS, gifOf } from './social-rules.js';

const KEEP = 200, MAX_LEN = 200, GAP_MS = 2000, IDLE_MS = 60 * 60 * 1000;
const FLUSH_MS = 400, QUOTE_LEN = 60;
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };

export class ChatRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // 還沒送出的反應與飄 emoji（見 flush）。都在 FLUSH_MS 之內送完，休眠前不會有東西留在這裡
    this.bursts = new Map();   // 表情 → { n 總共幾個, by: Map(連線 → 這條連線飄的幾個) }
    this.dirty = new Map();    // 訊息代號 → Set(改過反應的人的代號)
    this.timer = null;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec('CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL)');
      this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      // 打賞的金額（業主版-FR-017）、回覆與 GIF（業主版-FR-018）：之前就開過的聊天室沒有這幾欄，補上（已經有了會出錯，略過）
      for (const col of ['extra TEXT', 're_id INTEGER', 're TEXT', 'gif TEXT']) { try { this.sql.exec(`ALTER TABLE messages ADD COLUMN ${col}`); } catch { /* 已經有了 */ } }
      // 訊息的心情反應（業主版-FR-018）：同一個人同一個表情只有一列
      this.sql.exec('CREATE TABLE IF NOT EXISTS reactions (msg INTEGER NOT NULL, uid TEXT NOT NULL, emoji TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (msg, uid, emoji))');
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // 最近的訊息，舊的在前。不含會員代號（瀏覽器用不到）；打賞的那幾則多一個 amount，回覆、GIF、反應有的才帶
  recent() {
    const rx = this.countsAll();
    return this.sql.exec('SELECT id, at, name, role, text, extra, re, gif FROM messages ORDER BY id DESC LIMIT ?', KEEP).toArray().reverse()
      .map(({ extra, re, gif, ...m }) => {
        const out = m.role === 'tip' ? { ...m, amount: extra || '' } : m;
        if (re) out.re = parse(re);
        if (gif) out.gif = parse(gif);
        if (rx.has(m.id)) out.rx = rx.get(m.id);
        return out;
      });
  }
  // 反應的人數：每一則 [[表情, 人數]…]，照第一個人按下去的先後排（寫進去的順序 rowid）：按了之後表情不會換位置（Discord 的做法）
  countsAll() {
    const out = new Map();
    for (const r of this.sql.exec('SELECT msg, emoji, COUNT(*) AS n, MIN(rowid) AS first FROM reactions GROUP BY msg, emoji ORDER BY msg, first').toArray()) {
      if (!out.has(r.msg)) out.set(r.msg, []);
      out.get(r.msg).push([r.emoji, r.n]);
    }
    return out;
  }
  countsOf(id) { return this.sql.exec('SELECT emoji, COUNT(*) AS n, MIN(rowid) AS first FROM reactions WHERE msg = ? GROUP BY emoji ORDER BY first', id).toArray().map((r) => [r.emoji, r.n]); }
  mineOf(id, uid) { return this.sql.exec('SELECT emoji FROM reactions WHERE msg = ? AND uid = ? ORDER BY rowid', id, uid).toArray().map((r) => r.emoji); }
  mineAll(uid) {
    const out = {};
    if (uid) for (const r of this.sql.exec('SELECT msg, emoji FROM reactions WHERE uid = ? ORDER BY rowid', uid).toArray()) (out[r.msg] ||= []).push(r.emoji);
    return out;
  }
  // 只留最近 KEEP 則（反應跟著它的訊息走）
  prune(id) {
    this.sql.exec('DELETE FROM messages WHERE id <= ?', id - KEEP);
    this.sql.exec('DELETE FROM reactions WHERE msg <= ?', id - KEEP);
  }
  // 換了一場直播：上一場的內容清掉，從空的開始
  useSession(session) {
    const last = this.sql.exec("SELECT value FROM meta WHERE key = 'session'").toArray()[0];
    if (session && (!last || last.value !== session)) {
      this.sql.exec('DELETE FROM messages');
      this.sql.exec('DELETE FROM reactions');
      this.dirty.clear();
      this.sql.exec("INSERT INTO meta (key, value) VALUES ('session', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", session);
    }
  }

  async fetch(request) {
    if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/announce')) return this.announce(request);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('要用 WebSocket 連線', { status: 426 });
    let who;
    try { who = JSON.parse(decodeURIComponent(request.headers.get('x-oo-who') || '')); } catch { return new Response('bad request', { status: 400 }); }
    if (!who || typeof who !== 'object') return new Response('bad request', { status: 400 });
    this.useSession(request.headers.get('x-oo-session') || '');
    // fx：業主開著哪幾樣社群功能（業主版-FR-018）。訪客也拿得到（看得到大家的反應），但不能按
    const fx = { rx: !!(who.fx && who.fx.rx), gif: !!(who.fx && who.fx.gif), burst: !!(who.fx && who.fx.burst) };
    const me = { id: String(who.id || ''), name: String(who.name || '').slice(0, 32), role: ['host', 'admin', 'member'].includes(who.role) ? who.role : 'guest', post: !!who.post, mod: !!who.mod, fx, at: 0 };
    if (me.role === 'guest') me.post = me.mod = false;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);      // 休眠式的接法：不要呼叫 server.accept()，那樣聊天室就不能休眠
    server.serializeAttachment(me);
    await this.ctx.storage.deleteAlarm();  // 有人在了，取消「沒有人就清掉」的鬧鐘
    const n = this.people();
    server.send(JSON.stringify({ t: 'hello', you: { name: me.name, role: me.role, post: me.post, mod: me.mod, fx }, list: this.recent(), n, mine: me.post ? this.mineAll(me.id) : {} }));
    this.everyone({ t: 'n', n }, server);  // 告訴原本就在的人：人數變了
    return new Response(null, { status: 101, webSocket: client });
  }

  // 聊天室裡現在有幾個人（直播頁的資訊區顯示）。同一位會員開好幾個分頁只算一個；訪客沒有身分，一條連線算一個。
  // except 是正要離開的那一條連線，不算在內
  people(except) {
    const ids = new Set();
    let guests = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment();
      if (a && a.id) ids.add(a.id); else guests += 1;
    }
    return ids.size + guests;
  }

  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch { /* 這條連線剛好斷了 */ } }
  everyone(data, except) { const text = JSON.stringify(data); for (const ws of this.ctx.getWebSockets()) { if (ws === except) continue; try { ws.send(text); } catch { /* 同上 */ } } }
  // 一條連線在一段時間內最多做幾次（桶子：最多 cap 次，每秒補回 rate 次）。連按幾下沒關係，一直按就擋下來
  take(ws, me, key, cap, rate) {
    const now = Date.now(), b = me[key] || { t: cap, at: now };
    b.t = Math.min(cap, b.t + ((now - b.at) / 1000) * rate);
    b.at = now;
    const ok = b.t >= 1;
    if (ok) b.t -= 1;
    me[key] = b;
    ws.serializeAttachment(me);
    return ok;
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4000) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment();
    if (!me || !msg || typeof msg !== 'object') return;

    if (msg.t === 'del') {
      const id = Number(msg.id);
      if (!me.mod || !Number.isInteger(id)) return;
      this.sql.exec('DELETE FROM messages WHERE id = ?', id);
      this.sql.exec('DELETE FROM reactions WHERE msg = ?', id);
      // 回覆了這一則的訊息：引用的內容一起拿掉（被刪掉的話，不能從別人的引用裡還看得到）
      this.sql.exec('UPDATE messages SET re = ? WHERE re_id = ?', JSON.stringify({ id, gone: true }), id);
      this.dirty.delete(id);
      this.everyone({ t: 'del', id });
      return;
    }
    if (msg.t === 'react') { this.react(ws, me, msg); return; }
    if (msg.t === 'burst') { this.burst(ws, me, msg); return; }
    if (msg.t !== 'say') return;
    if (!me.post) { this.send(ws, { t: 'err', why: 'guest' }); return; }
    // 連續的空白與換行收成一個空白；字數照「看到的字」算，不是照位元組
    const text = String(msg.text ?? '').replace(/\s+/g, ' ').trim();
    // GIF（業主版-FR-018）：業主開著才收；只收站內 GIF 庫與 KLIPY、GIPHY 的網址（backend/social-rules.js 的 gifOf）
    let gif = null;
    if (msg.gif) {
      gif = me.fx && me.fx.gif ? gifOf(msg.gif) : null;
      if (!gif) { this.send(ws, { t: 'err', why: 'gif' }); return; }
    }
    if (!text && !gif) { this.send(ws, { t: 'err', why: 'empty' }); return; }
    if ([...text].length > MAX_LEN) { this.send(ws, { t: 'err', why: 'long' }); return; }
    // 回覆哪一則（Twitch、Discord 的回覆）：那一則要還在；記下當時的名字與開頭幾個字，畫面上顯示成一行引用
    let reId = null, re = null;
    if (msg.re !== undefined && msg.re !== null) {
      const r = Number.isInteger(Number(msg.re)) ? this.sql.exec('SELECT id, name, text, gif FROM messages WHERE id = ?', Number(msg.re)).toArray()[0] : null;
      if (!r) { this.send(ws, { t: 'err', why: 're' }); return; }
      reId = r.id;
      re = { id: r.id, name: r.name, text: [...r.text].slice(0, QUOTE_LEN).join('') || (r.gif ? 'GIF' : '') };
    }
    const now = Date.now();
    if (now - (me.at || 0) < GAP_MS) { this.send(ws, { t: 'err', why: 'fast' }); return; }
    me.at = now;
    ws.serializeAttachment(me);            // 先記下這一次的時間，後面就算要等資料庫，連續送也擋得住
    // 會員被停用、被刪掉之後，原本開著的連線不能再發言（管理員用管理端密碼登入、沒有會員身分的，不用查）
    if (this.env.DB && /^m[0-9a-f]{10}$/.test(me.id)) {
      const row = await this.env.DB.prepare('SELECT status FROM members WHERE id = ?').bind(me.id).first();
      if (!row || row.status !== 'active') { this.send(ws, { t: 'err', why: 'gone' }); try { ws.close(4001, 'gone'); } catch { /* 已經關了 */ } return; }
    }
    const id = this.sql.exec('INSERT INTO messages (at, uid, name, role, text, re_id, re, gif) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
      now, me.id, me.name, me.role, text, reId, re ? JSON.stringify(re) : null, gif ? JSON.stringify(gif) : null).one().id;
    this.prune(id);
    const m = { id, at: now, name: me.name, role: me.role, text };
    if (re) m.re = re;
    if (gif) m.gif = gif;
    this.everyone({ t: 'msg', m });
  }

  /*
   * 對一則訊息按心情反應（Discord 的做法：表情加在訊息下面，別人點同一個就是跟著按）。
   * 一個人對同一則最多 MAX_REACTIONS 種（和留言的規則一樣）；寫的那一句自己數，同時按好幾個也不會超過
   */
  react(ws, me, msg) {
    if (!me.post || !me.id) { this.send(ws, { t: 'err', why: 'guest' }); return; }
    if (!me.fx || !me.fx.rx) return;
    const id = Number(msg.id), emoji = String(msg.emoji || '');
    if (!Number.isInteger(id) || !EMOJI.has(emoji)) return;
    // 現在這一則的樣子（被擋下來時給他，畫面上先加上去的那一個要拿掉）
    const now_ = () => ({ t: 'rx', list: [{ id, counts: this.countsOf(id), mine: this.mineOf(id, me.id) }] });
    if (!this.take(ws, me, 'rxb', 8, 4)) { this.send(ws, { t: 'err', why: 'fast', id }); this.send(ws, now_()); return; }
    if (!this.sql.exec('SELECT id FROM messages WHERE id = ?', id).toArray().length) { this.send(ws, { t: 'err', why: 'missing', id }); return; }
    if (msg.on === false) this.sql.exec('DELETE FROM reactions WHERE msg = ? AND uid = ? AND emoji = ?', id, me.id, emoji);
    else {
      this.sql.exec(`INSERT INTO reactions (msg, uid, emoji, at) SELECT ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM reactions WHERE msg = ? AND uid = ? AND emoji <> ?) < ?
        ON CONFLICT (msg, uid, emoji) DO NOTHING`, id, me.id, emoji, Date.now(), id, me.id, emoji, MAX_REACTIONS);
      if (!this.sql.exec('SELECT 1 AS x FROM reactions WHERE msg = ? AND uid = ? AND emoji = ?', id, me.id, emoji).toArray().length) {
        this.send(ws, { t: 'err', why: 'max', id });
        this.send(ws, now_());
        return;
      }
    }
    if (!this.dirty.has(id)) this.dirty.set(id, new Set());
    this.dirty.get(id).add(me.id);
    this.queue();
  }
  // 飄一個 emoji（YouTube 直播的做法：按一下，畫面邊上飄上去一個）。只能用清單裡的表情；一直按會被擋（每秒補回 5 個，最多連按 10 個）
  burst(ws, me, msg) {
    if (!me.post || !me.fx || !me.fx.burst) return;
    const emoji = String(msg.emoji || '');
    if (!EMOJI.has(emoji) || !this.take(ws, me, 'bb', 10, 5)) return;
    const x = this.bursts.get(emoji) || { n: 0, by: new Map() };
    x.n += 1;
    x.by.set(ws, (x.by.get(ws) || 0) + 1);
    this.bursts.set(emoji, x);
    this.queue();
  }
  queue() { if (!this.timer) this.timer = setTimeout(() => this.flush(), FLUSH_MS); }
  // 把這 0.4 秒的反應與飄 emoji 一次送給每一個人：反應是那幾則現在的人數（按的那個人多帶他自己按著的）；飄的不含他自己飄的
  flush() {
    this.timer = null;
    const bursts = this.bursts, dirty = this.dirty;
    this.bursts = new Map();
    this.dirty = new Map();
    const counts = new Map([...dirty.keys()].map((id) => [id, this.countsOf(id)]));
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment() || {};
      if (dirty.size) this.send(ws, { t: 'rx', list: [...dirty].map(([id, by]) => (a.id && by.has(a.id) ? { id, counts: counts.get(id), mine: this.mineOf(id, a.id) } : { id, counts: counts.get(id) })) });
      const list = [];
      for (const [e, x] of bursts) { const n = x.n - (x.by.get(ws) || 0); if (n > 0) list.push([e, Math.min(n, 30)]); }
      if (list.length) this.send(ws, { t: 'burst', list });
    }
  }

  // 確認收款的打賞（業主版-FR-017）：記成一則 role 為 tip 的訊息，送給現在在聊天室的每一個人（直播頁也讓它飛過彈幕）
  async announce(request) {
    let d;
    try { d = await request.json(); } catch { return new Response('bad request', { status: 400 }); }
    if (!d || typeof d !== 'object') return new Response('bad request', { status: 400 });
    this.useSession(String(d.session || ''));
    const name = String(d.name || '').slice(0, 32) || '一位觀眾';
    const text = [...String(d.text ?? '').replace(/\s+/g, ' ').trim()].slice(0, 100).join('');
    const amount = String(d.amount || '').slice(0, 24);
    const now = Date.now();
    const id = this.sql.exec('INSERT INTO messages (at, uid, name, role, text, extra) VALUES (?, ?, ?, ?, ?, ?) RETURNING id', now, 'tip', name, 'tip', text, amount).one().id;
    this.prune(id);
    this.everyone({ t: 'msg', m: { id, at: now, name, role: 'tip', text, amount } });
    return new Response(JSON.stringify({ ok: true, id }), { headers: { 'Content-Type': 'application/json' } });
  }

  // 有人離開：告訴還在的人現在剩幾個。最後一個人離開的話，一小時後還是沒有人，就把內容清掉
  async left(ws) {
    this.everyone({ t: 'n', n: this.people(ws) }, ws);
    if (this.ctx.getWebSockets().filter((x) => x !== ws && x.readyState === 1).length === 0) await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }
  async webSocketClose(ws, code, reason) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch { /* 已經關了 */ }
    await this.left(ws);
  }
  async webSocketError(ws) { await this.left(ws); }
  async alarm() {
    if (this.ctx.getWebSockets().length > 0) return;
    this.sql.exec('DELETE FROM messages');
    this.sql.exec('DELETE FROM reactions');
    this.sql.exec('DELETE FROM meta');
  }
}
