/*
 * 社群互動的後台網址（業主版-FR-018）。改東西的請求一定要是 JSON（別的網站用表單偷送的會被擋下）
 * ------------------------------------------------------------
 * 任何人（看得到那個地方的人）
 *   GET  /api/social/comments?on=post:代號|video:代號&sort=top|new&offset   留言（第一層）；can：我能不能留言、能不能管
 *   GET  /api/social/replies?of=留言代號&offset                              一則留言的回覆
 *   GET  /api/gif/f/檔名                                                    站內 GIF 庫的檔案
 * 會員（要登入）
 *   POST   /api/social/comments                { on, body, gif, parent }   留一則（parent：回覆哪一則）
 *   DELETE /api/social/comments/代號                                      刪（作者自己、這裡的創作者、業主）
 *   PUT    /api/social/comments/代號/pin       { on }                      置頂（這裡的創作者、業主）
 *   PUT    /api/social/comments/代號/heart     { on }                      創作者的愛心（這裡的創作者）
 *   PUT    /api/social/react                   { target, emoji, on }       心情反應（target：post:代號、comment:代號）
 *   GET    /api/social/gifs?tab=trending|saved&q&pos                       GIF 面板（熱門與搜尋、我收藏的）
 *   PUT    /api/social/gifs/saved              { gif, on }                 收藏、取消收藏一張 GIF
 * 業主（管理端，/api/admin/social/…，見 backend/admin.js；用 admin()）
 *   GET  /social                 設定、站內 GIF 庫、最近的留言
 *   PUT  /social { settings }    存設定（留言、反應、GIF、直播飄 emoji 的開關；KLIPY、GIPHY 的金鑰）
 *   PUT  /social/gif?tags=       放一張 GIF 進站內 GIF 庫（內容就是檔案本身）；PATCH /social/gif/代號 { tags }；DELETE /social/gif/代號
 *   GET  /social/comments?offset&creator   最近的留言；DELETE /social/comments/代號 刪一則
 * 錯誤一律回 { error, field?, code? }
 */
import { decide } from './access.js';
import { THREAD, TARGET } from './social-rules.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const errorOf = (e) => json({ error: e.status ? e.message : '後台出錯了，請稍後再試。', field: e.field, code: e.code }, e.status || 500);
const COMMENT_ID = /^c[0-9a-f]{10}$/;

export function makeSocialApi({ store, members, isAdmin, gifFiles = null, gifSearch = null }) {
  async function bodyOf(request) { try { return await request.json(); } catch { return {}; } }
  /*
   * 一個地方（on）看不看得到、屬於誰：{ ok, status, creatorId, ownerMember 創作者的會員代號 }。
   * 貼文：創作者被停權時，只有他本人與業主看得到；影片：照 backend/access.js（看不到影片的人也看不到留言）
   */
  async function placeOf(on, me, admin) {
    const [kind, id] = on.split(':');
    if (kind === 'post') {
      const p = await store.postOwner(id);
      if (!p || (p.status !== 'active' && !admin && !(me && me.id === p.member_id))) return { ok: false, status: 404 };
      return { ok: true, creatorId: p.creator_id, ownerMember: p.member_id };
    }
    const v = await store.accessOf(id, me ? me.id : null);
    if (!v) return { ok: false, status: 404 };
    const d = decide(v, { me, admin });
    if (!d.ok) return { ok: false, status: d.status };
    return { ok: true, creatorId: v.creator_id || '', ownerMember: v.creator_member || null };
  }
  // 一則留言能不能管：作者自己（只能刪）、這裡的創作者、業主
  async function rightsOn(c, me, admin) {
    const place = await placeOf(c.on_target, me, admin);
    const owner = !!me && !!place.ownerMember && place.ownerMember === me.id;
    return { place, owner, admin, author: !!me && me.id === c.member_id };
  }

  async function handle(request, url) {
    const path = url.pathname, method = request.method;
    try {
      // 站內 GIF 庫的檔案
      const f = path.match(/^\/api\/gif\/f\/([\w.]+)$/);
      if (f && (method === 'GET' || method === 'HEAD')) return gifFiles ? gifFiles.send(request, f[1]) : new Response('not found', { status: 404 });
      if (path.startsWith('/api/gif/')) return json({ error: '沒有這個功能。' }, 404);
      if (method !== 'GET' && !(request.headers.get('content-type') || '').includes('application/json')) return json({ error: '格式不對。' }, 415);
      const me = await members.memberOf(request);
      const admin = await isAdmin(request, me);
      const S = await store.socialSettings();
      const sub = path.slice('/api/social'.length);

      /* ---------- 看留言 ---------- */
      if (sub === '/comments' && method === 'GET') {
        const on = String(url.searchParams.get('on') || '');
        if (!THREAD.test(on)) return json({ error: '沒有這個地方。' }, 404);
        const place = await placeOf(on, me, admin);
        if (!place.ok) return json({ error: place.status === 401 ? '登入之後才看得到留言。' : place.status === 403 ? '看得到這支影片的人才看得到留言。' : '沒有這個地方。', code: 'locked' }, place.status);
        const out = await store.listComments(on, me ? me.id : null, place.ownerMember, { sort: url.searchParams.get('sort') === 'new' ? 'new' : 'top', offset: url.searchParams.get('offset') });
        const owner = !!me && place.ownerMember === me.id;
        return json({ ...out, can: { comment: !!me && S.comments, moderate: owner || admin, owner, react: !!me && S.reactions, gif: S.gif }, open: S.comments });
      }
      if (sub === '/replies' && method === 'GET') {
        const id = String(url.searchParams.get('of') || '');
        const c = COMMENT_ID.test(id) ? await store.commentById(id) : null;
        if (!c) return json({ error: '沒有這則留言。' }, 404);
        const place = await placeOf(c.on_target, me, admin);
        if (!place.ok) return json({ error: '看不到這則留言。' }, place.status);
        return json(await store.listReplies(id, me ? me.id : null, place.ownerMember, { offset: url.searchParams.get('offset') }));
      }

      if (!me && !admin) return json({ error: '請先登入。' }, 401);
      const body = method === 'GET' ? {} : await bodyOf(request);

      /* ---------- 管理一則留言：刪除、置頂（業主用管理端密碼登入、沒有會員身分也可以）、愛心 ---------- */
      const cm = sub.match(/^\/comments\/(c[0-9a-f]{10})(?:\/(pin|heart))?$/);
      if (cm) {
        const c = await store.commentById(cm[1]);
        if (!c || c.removed_at) return json({ error: '沒有這則留言。' }, 404);
        const r = await rightsOn(c, me, admin);
        if (!r.place.ok) return json({ error: '沒有這則留言。' }, 404);
        if (!cm[2] && method === 'DELETE') {
          if (!r.author && !r.owner && !admin) return json({ error: '只能刪自己的留言。' }, 403);
          await store.removeComment(c.id, me ? me.id : 'admin');
          return json({ ok: true });
        }
        if (cm[2] === 'pin' && method === 'PUT') {
          if (!r.owner && !admin) return json({ error: '只有創作者可以置頂。' }, 403);
          await store.pinComment(c.id, body.on !== false);
          return json({ ok: true, pinned: body.on !== false });
        }
        if (cm[2] === 'heart' && method === 'PUT') {
          if (!r.owner) return json({ error: '只有創作者可以按愛心。' }, 403);
          await store.heartComment(c.id, body.on !== false);
          return json({ ok: true, hearted: body.on !== false });
        }
        return json({ error: '沒有這個功能。' }, 404);
      }

      // 下面的都要是會員（留言、反應、GIF 都記在會員名下）
      if (!me) return json({ error: '請用會員帳號登入。' }, 401);

      /* ---------- 留言、回覆 ---------- */
      if (sub === '/comments' && method === 'POST') {
        if (!S.comments) return json({ error: '留言暫時關閉。', code: 'closed' }, 403);
        if (body.gif && !S.gif) return json({ error: 'GIF 暫時關閉。', field: 'gif' }, 403);
        const on = String(body.on || '');
        if (!THREAD.test(on)) return json({ error: '沒有這個地方。' }, 404);
        const place = await placeOf(on, me, admin);
        if (!place.ok) return json({ error: '看得到這則內容的人才能留言。' }, place.status === 404 ? 404 : 403);
        return json({ comment: await store.addComment(me.id, on, place.creatorId, { body: body.body, gif: body.gif, parent: body.parent }, place.ownerMember) });
      }

      /* ---------- 心情反應 ---------- */
      if (sub === '/react' && method === 'PUT') {
        if (!S.reactions) return json({ error: '心情反應暫時關閉。', code: 'closed' }, 403);
        const target = String(body.target || '');
        if (!TARGET.test(target)) return json({ error: '沒有這個對象。' }, 404);
        // 留言的反應：要看得到那則留言所在的地方
        if (target.startsWith('comment:')) {
          const c = await store.commentById(target.slice(8));
          if (!c || c.removed_at || !(await placeOf(c.on_target, me, admin)).ok) return json({ error: '這則已經不在了。' }, 404);
        } else if (!(await placeOf(target, me, admin)).ok) return json({ error: '這則已經不在了。' }, 404);
        return json({ target, rx: await store.react(me.id, target, String(body.emoji || ''), body.on !== false) });
      }

      /* ---------- GIF ---------- */
      if (sub === '/gifs' && method === 'GET') {
        if (!S.gif) return json({ error: 'GIF 暫時關閉。', code: 'closed' }, 403);
        if (url.searchParams.get('tab') === 'saved') return json({ items: await store.gifSaves(me.id), next: null, from: 'saved' });
        if (!gifSearch) return json({ items: [], next: null, from: 'site' });
        return json(await gifSearch.find({ q: url.searchParams.get('q') || '', pos: url.searchParams.get('pos') }));
      }
      if (sub === '/gifs/saved' && method === 'PUT') return json(await store.saveGif(me.id, body.gif, body.on !== false));
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return errorOf(e);
    }
  }

  // 業主的入口：backend/admin.js 已經確認是管理員；path 是 /social 後面那一段
  async function admin(request, path, actor, url) {
    const method = request.method;
    try {
      // 放一張 GIF 進站內 GIF 庫：內容是檔案本身，不能當 JSON 讀（backend/admin.js 已經放行這一個網址）
      if (path === '/gif' && method === 'PUT') {
        if (!gifFiles) return json({ error: '這個網站還沒有接上放檔案的地方。' }, 503);
        const meta = await gifFiles.save(request);
        const gif = await store.addLibraryGif({ ...meta, tags: url.searchParams.get('tags') || '' });
        if (gifSearch) gifSearch.clear();
        return json({ gif });
      }
      const body = method === 'GET' ? {} : await bodyOf(request);
      if (path === '/' && method === 'GET') {
        const [settings, library, comments] = await Promise.all([store.socialSettings(), store.gifLibrary({ limit: 100 }), store.recentComments({ limit: 30 })]);
        return json({ settings, library, comments });
      }
      if (path === '/' && method === 'PUT') { const s = await store.setSocialSettings(body.settings); if (gifSearch) gifSearch.clear(); return json({ settings: s }); }
      const g = path.match(/^\/gif\/(g[0-9a-f]{10})$/);
      if (g && method === 'PATCH') { await store.setGifTags(g[1], body.tags); if (gifSearch) gifSearch.clear(); return json({ ok: true }); }
      if (g && method === 'DELETE') {
        const file = await store.removeLibraryGif(g[1]);
        if (gifFiles) await gifFiles.drop(file);
        if (gifSearch) gifSearch.clear();
        return json({ ok: true });
      }
      if (path === '/comments' && method === 'GET') return json(await store.recentComments({ offset: url.searchParams.get('offset'), creatorId: url.searchParams.get('creator') }));
      const c = path.match(/^\/comments\/(c[0-9a-f]{10})$/);
      if (c && method === 'DELETE') { await store.removeComment(c[1], actor); return json({ ok: true }); }
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return errorOf(e);
    }
  }
  return { handle, admin };
}

export const isSocialPath = (p) => p.startsWith('/api/social/') || p.startsWith('/api/gif/');
