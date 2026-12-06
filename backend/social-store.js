/*
 * 社群互動的資料存取（業主版-FR-018）：留言與回覆、心情反應、收藏的 GIF、站內 GIF 庫、社群的設定
 * ------------------------------------------------------------
 * 由 backend/store.js 併進去，用它的資料庫小工具（q、all、one、run、batch、hex、fail）。規則在 backend/social-rules.js。
 * 誰看得到、誰能管（影片的權限、貼文屬於哪位創作者）由 backend/social-api.js 先查好；這裡只管讀寫。
 * 時間用 clock()（檢查可以往後撥，「10 秒內不能再留言」才檢查得到）。
 */
import { EMOJI, TARGET, THREAD, MAX_REACTIONS, COMMENT_MAX, COMMENT_GAP_MS, commentChars, lineText, gifOf, socialOf } from './social-rules.js';

const PAGE = 20, REPLY_PAGE = 50;
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
const withField = (e, field) => Object.assign(e, { field });
const sizeOf = (n, dflt, max) => Math.min(Math.max(Number(n) || dflt, 1), max);
const offsetOf = (v) => Math.max(0, Math.floor(Number(v) || 0));
// D1 一句最多綁 100 個參數：很多個對象時分批問
const chunks = (list, n = 90) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

export function makeSocialStore({ init, q, all, one, run, batch, hex, fail, clock }) {
  const iso = (t) => new Date(t).toISOString();
  const now = () => iso(clock());

  /* ---------- 設定 ---------- */
  async function socialSettings() {
    await init();
    const r = await one("SELECT value FROM settings WHERE key = 'social'");
    return socialOf(parse(r && r.value));
  }
  // 業主存設定：送來的幾欄合進原本的（外部服務的金鑰沒送就留著）
  async function setSocialSettings(body) {
    const old = await socialSettings();
    const b = body && typeof body === 'object' ? body : {};
    const next = socialOf({ ...old, ...b, klipy: { ...old.klipy, ...(b.klipy || {}) }, giphy: { ...old.giphy, ...(b.giphy || {}) } });
    if (b.klipy && b.klipy.on === true && !next.klipy.on) throw withField(fail('要用 KLIPY，先填它給你的金鑰。'), 'klipy.key');
    if (b.giphy && b.giphy.on === true && !next.giphy.on) throw withField(fail('要用 GIPHY，先填它給你的金鑰。'), 'giphy.key');
    await run("INSERT INTO settings (key, value) VALUES ('social', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
    return next;
  }

  /* ---------- 心情反應 ---------- */
  /*
   * 一批對象的反應：Map 對象 → { counts: [[表情, 人數]…]（照第一個人按下去的先後排：Discord 的做法，按了之後表情不會換位置）, mine: [我按過的表情] }。
   * 沒有任何反應的對象也有一份（空的），畫面不用另外判斷
   */
  async function reactionsOf(targets, memberId) {
    await init();
    const list = [...new Set((targets || []).filter((t) => TARGET.test(t)))];
    const out = new Map(list.map((t) => [t, { counts: [], mine: [] }]));
    for (const part of chunks(list)) {
      const marks = part.map(() => '?').join(', ');
      const rows = await all(`SELECT target, emoji, COUNT(*) AS n, MIN(rowid) AS first FROM reactions WHERE target IN (${marks}) GROUP BY target, emoji ORDER BY first ASC`, ...part);
      for (const r of rows) out.get(r.target).counts.push([r.emoji, r.n]);
      if (memberId) for (const r of await all(`SELECT target, emoji FROM reactions WHERE member_id = ? AND target IN (${marks}) ORDER BY rowid`, memberId, ...part)) out.get(r.target).mine.push(r.emoji);
    }
    return out;
  }
  // 對象還在不在（貼文沒被刪、留言沒被刪）。回傳留言那一列（貼文回傳 { post: true }），不在回傳 null
  async function targetRow(target) {
    const [kind, id] = target.split(':');
    if (kind === 'post') return (await one('SELECT id FROM creator_posts WHERE id = ? AND removed_at IS NULL', id)) ? { post: true, id } : null;
    return one('SELECT * FROM comments WHERE id = ? AND removed_at IS NULL', id);
  }
  /*
   * 按一個反應（add：true 加入、false 拿掉）。同一個人同一個表情只有一列（再按一次不會變兩個）；
   * 一個人對同一則最多 MAX_REACTIONS 種：寫的那一句自己數（同時按好幾個也不會超過）。回傳這個對象現在的反應
   */
  async function react(memberId, target, emoji, add) {
    await init();
    if (!TARGET.test(String(target || ''))) throw fail('沒有這個對象。', 404);
    if (!EMOJI.has(emoji)) throw withField(fail('只能用清單裡的表情。'), 'emoji');
    if (!(await targetRow(target))) throw fail('這則已經不在了。', 404);
    if (add) {
      await q(`INSERT INTO reactions (target, member_id, emoji, created_at) SELECT ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM reactions WHERE target = ? AND member_id = ? AND emoji <> ?) < ?
        ON CONFLICT (target, member_id, emoji) DO NOTHING`, target, memberId, emoji, now(), target, memberId, emoji, MAX_REACTIONS).run();
      const has = await one('SELECT 1 AS x FROM reactions WHERE target = ? AND member_id = ? AND emoji = ?', target, memberId, emoji);
      if (!has) throw Object.assign(fail(`同一則最多 ${MAX_REACTIONS} 種反應。`, 409), { code: 'max' });
    } else await run('DELETE FROM reactions WHERE target = ? AND member_id = ? AND emoji = ?', target, memberId, emoji);
    // 留言的反應總數（熱門排序用）
    if (target.startsWith('comment:')) await run('UPDATE comments SET score = (SELECT COUNT(*) FROM reactions WHERE target = ?) WHERE id = ?', target, target.slice(8));
    return (await reactionsOf([target], memberId)).get(target);
  }

  /* ---------- 留言 ---------- */
  // 貼文屬於哪位創作者（他的會員代號、停權了沒有）。沒有這則或被刪了：null
  async function postOwner(postId) {
    await init();
    return one('SELECT p.id, p.creator_id, c.member_id, c.status FROM creator_posts p JOIN creators c ON c.id = p.creator_id WHERE p.id = ? AND p.removed_at IS NULL', postId);
  }
  async function commentById(id) { await init(); return one('SELECT * FROM comments WHERE id = ?', id); }

  const SELECT = 'SELECT c.*, c.rowid AS rid, m.name AS author FROM comments c LEFT JOIN members m ON m.id = c.member_id';
  /*
   * 給畫面的一則留言。ownerMember：這個地方的創作者的會員代號（作者是他就標「創作者」）；viewerId：看的人（標「我的」）。
   * 刪掉的（還有回覆所以留著位置）只給「這則留言已經刪除」
   */
  function view(c, rx, ownerMember, viewerId) {
    const gone = !!c.removed_at;
    return {
      id: c.id, on: c.on_target, parent: c.parent_id || null,
      author: gone ? '' : c.author || '已刪除的會員', creator: !gone && !!ownerMember && c.member_id === ownerMember, mine: !gone && !!viewerId && c.member_id === viewerId,
      body: gone ? '' : c.body, gif: gone ? null : parse(c.gif), replyTo: gone ? '' : c.reply_to || '',
      pinned: !!c.pinned, hearted: !gone && !!c.hearted, replies: c.replies, removed: gone,
      rx: gone ? { counts: [], mine: [] } : rx || { counts: [], mine: [] }, at: c.created_at,
    };
  }
  // 一個地方的留言（第一層）。sort：top 熱門（置頂的在最前，再來反應多的）、new 最新。offset 分頁；total 是這裡全部的留言數（含回覆）
  async function listComments(on, viewerId, ownerMember, { sort = 'top', offset = 0, limit } = {}) {
    await init();
    const n = sizeOf(limit, PAGE, 50), from = offsetOf(offset);
    const order = sort === 'new' ? 'c.pinned DESC, c.created_at DESC, c.rowid DESC' : 'c.pinned DESC, c.score DESC, c.created_at DESC, c.rowid DESC';
    const rows = await all(`${SELECT} WHERE c.on_target = ? AND c.parent_id IS NULL AND (c.removed_at IS NULL OR c.replies > 0) ORDER BY ${order} LIMIT ? OFFSET ?`, on, n + 1, from);
    const page = rows.slice(0, n);
    const rx = await reactionsOf(page.map((c) => 'comment:' + c.id), viewerId);
    const total = (await one('SELECT COUNT(*) AS n FROM comments WHERE on_target = ? AND removed_at IS NULL', on)).n;
    return { items: page.map((c) => view(c, rx.get('comment:' + c.id), ownerMember, viewerId)), next: rows.length > n ? String(from + n) : null, total };
  }
  // 一則留言的回覆：舊的在前（和 YouTube 一樣，照對話的順序讀）
  async function listReplies(parentId, viewerId, ownerMember, { offset = 0, limit } = {}) {
    await init();
    const n = sizeOf(limit, REPLY_PAGE, 100), from = offsetOf(offset);
    const rows = await all(`${SELECT} WHERE c.parent_id = ? AND c.removed_at IS NULL ORDER BY c.created_at ASC, c.rowid ASC LIMIT ? OFFSET ?`, parentId, n + 1, from);
    const page = rows.slice(0, n);
    const rx = await reactionsOf(page.map((c) => 'comment:' + c.id), viewerId);
    return { items: page.map((c) => view(c, rx.get('comment:' + c.id), ownerMember, viewerId)), next: rows.length > n ? String(from + n) : null };
  }
  /*
   * 留一則留言。on：留在哪裡（API 那一層已經確認看得到）；creatorId：那個地方的創作者（他可以管）。
   * b：{ body 文字, gif GIF, parent 回覆哪一則 }。回覆一則回覆時，掛在它的第一層下面，並記「@那一則的作者」（回覆只有一層）
   */
  async function addComment(memberId, on, creatorId, b, ownerMember) {
    await init();
    if (!THREAD.test(String(on || ''))) throw fail('沒有這個地方。', 404);
    const chars = commentChars(b && b.body);
    const gif = b && b.gif ? gifOf(b.gif) : null;
    if (b && b.gif && !gif) throw withField(fail('這張 GIF 不能用。'), 'gif');
    if (!chars.length && !gif) throw withField(fail('留言還沒有內容。'), 'body');
    if (chars.length > COMMENT_MAX) throw withField(fail(`留言最多 ${COMMENT_MAX} 個字，現在是 ${chars.length} 個字。`), 'body');
    const last = await one('SELECT created_at FROM comments WHERE member_id = ? ORDER BY created_at DESC LIMIT 1', memberId);
    if (last && clock() - Date.parse(last.created_at) < COMMENT_GAP_MS) throw Object.assign(fail('留言太快了，等幾秒再送。', 429), { code: 'fast' });
    let parent = null, replyTo = '';
    if (b && b.parent) {
      const p = await one(`${SELECT} WHERE c.id = ? AND c.on_target = ?`, String(b.parent), on);
      if (!p || (p.removed_at && !p.replies)) throw fail('要回覆的那一則已經不在了。', 404);
      parent = p.parent_id || p.id;
      if (p.parent_id) replyTo = lineText(p.author || '', 40);
    }
    const id = 'c' + hex(), at = now();
    const list = [q('INSERT INTO comments (id, on_target, creator_id, member_id, parent_id, reply_to, body, gif, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, on, creatorId || '', memberId, parent, replyTo, chars.join(''), gif ? JSON.stringify(gif) : null, at)];
    if (parent) list.push(q('UPDATE comments SET replies = replies + 1 WHERE id = ?', parent));
    // 站內 GIF 庫的 GIF 用過一次：熱門照它排
    if (gif && gif.from === 'site') list.push(q('UPDATE gif_library SET uses = uses + 1 WHERE id = ?', gif.id));
    await batch(list);
    return view(await one(`${SELECT} WHERE c.id = ?`, id), null, ownerMember, memberId);
  }
  // 刪一則（作者自己、這裡的創作者、業主：API 那一層確認過）。回覆被刪，第一層的回覆數跟著少一；置頂的跟著取消
  async function removeComment(id, actor) {
    await init();
    const c = await one('SELECT * FROM comments WHERE id = ?', id);
    if (!c || c.removed_at) throw fail('沒有這則留言。', 404);
    const r = await q('UPDATE comments SET removed_at = ?, removed_by = ?, pinned = 0 WHERE id = ? AND removed_at IS NULL', now(), String(actor || '').slice(0, 40), id).run();
    if (r.meta && r.meta.changes && c.parent_id) await run('UPDATE comments SET replies = MAX(replies - 1, 0) WHERE id = ?', c.parent_id);
    await run('DELETE FROM reactions WHERE target = ?', 'comment:' + id);
  }
  // 置頂（同一個地方只有一則；只能置頂第一層、沒被刪的）
  async function pinComment(id, on) {
    await init();
    const c = await one('SELECT * FROM comments WHERE id = ? AND removed_at IS NULL', id);
    if (!c) throw fail('沒有這則留言。', 404);
    if (c.parent_id) throw fail('只能置頂第一層的留言。', 409);
    if (on) await batch([q('UPDATE comments SET pinned = 0 WHERE on_target = ? AND pinned = 1', c.on_target), q('UPDATE comments SET pinned = 1 WHERE id = ?', id)]);
    else await run('UPDATE comments SET pinned = 0 WHERE id = ?', id);
  }
  // 創作者的愛心（YouTube 的 Creator heart）
  async function heartComment(id, on) {
    await init();
    const r = await q('UPDATE comments SET hearted = ? WHERE id = ? AND removed_at IS NULL', on ? 1 : 0, id).run();
    if (!r.meta || !r.meta.changes) throw fail('沒有這則留言。', 404);
  }
  // 好幾個地方各有幾則留言（含回覆、不含刪掉的）：貼文的「留言 N」
  async function commentCounts(ons) {
    await init();
    const list = [...new Set((ons || []).filter((o) => THREAD.test(o)))];
    const out = new Map(list.map((o) => [o, 0]));
    for (const part of chunks(list)) {
      for (const r of await all(`SELECT on_target, COUNT(*) AS n FROM comments WHERE on_target IN (${part.map(() => '?').join(', ')}) AND removed_at IS NULL GROUP BY on_target`, ...part)) out.set(r.on_target, r.n);
    }
    return out;
  }
  // 貼文多帶反應與留言數（創作者頁一次問好）
  async function postExtras(posts, viewerId) {
    const list = posts || [];
    const rx = await reactionsOf(list.map((p) => 'post:' + p.id), viewerId);
    const cm = await commentCounts(list.map((p) => 'post:' + p.id));
    return list.map((p) => ({ ...p, rx: rx.get('post:' + p.id), comments: cm.get('post:' + p.id) || 0 }));
  }
  // 業主看最近的留言（全站；可以只看某位創作者的地方）。內容照樣給（業主要判斷刪不刪）
  async function recentComments({ offset = 0, limit, creatorId = null } = {}) {
    await init();
    const n = sizeOf(limit, 30, 100), from = offsetOf(offset);
    const rows = await all(`${SELECT} WHERE c.removed_at IS NULL${creatorId ? ' AND c.creator_id = ?' : ''} ORDER BY c.created_at DESC, c.rowid DESC LIMIT ? OFFSET ?`, ...(creatorId ? [creatorId] : []), n + 1, from);
    return { items: rows.slice(0, n).map((c) => ({ ...view(c, null, null, null), memberId: c.member_id, creatorId: c.creator_id })), next: rows.length > n ? String(from + n) : null };
  }

  /* ---------- 收藏的 GIF（Telegram 的「已存 GIF」） ---------- */
  const GIF_SAVE_MAX = 200;
  async function gifSaves(memberId) {
    await init();
    return (await all('SELECT gif FROM gif_saves WHERE member_id = ? ORDER BY saved_at DESC LIMIT ?', memberId, GIF_SAVE_MAX)).map((r) => parse(r.gif)).filter(Boolean);
  }
  async function saveGif(memberId, input, on) {
    await init();
    const g = gifOf(input);
    if (!g) throw withField(fail('這張 GIF 不能收藏。'), 'gif');
    const key = `${g.from}:${g.id}`;
    if (!on) { await run('DELETE FROM gif_saves WHERE member_id = ? AND gif_key = ?', memberId, key); return { saved: false }; }
    const n = (await one('SELECT COUNT(*) AS n FROM gif_saves WHERE member_id = ? AND gif_key <> ?', memberId, key)).n;
    if (n >= GIF_SAVE_MAX) throw fail(`最多收藏 ${GIF_SAVE_MAX} 張，先拿掉幾張舊的。`, 409);
    await run('INSERT INTO gif_saves (member_id, gif_key, gif, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT (member_id, gif_key) DO UPDATE SET gif = excluded.gif, saved_at = excluded.saved_at', memberId, key, JSON.stringify(g), now());
    return { saved: true };
  }

  /* ---------- 站內 GIF 庫（業主上傳） ---------- */
  const libGif = (r) => ({ id: r.id, src: `/api/gif/f/${r.id}.${r.ext}`, still: `/api/gif/f/${r.id}.${r.ext}`, w: r.w, h: r.h, from: 'site', title: r.tags });
  // 找 GIF：q 有字就照關鍵字找（空白分開的每一個字都要有）；沒有就照用過的次數排（熱門）
  async function gifLibrary({ q: words = '', offset = 0, limit } = {}) {
    await init();
    const n = sizeOf(limit, 24, 100), from = offsetOf(offset);
    const terms = lineText(words, 60).toLowerCase().split(' ').filter(Boolean).slice(0, 5);
    const where = ['removed_at IS NULL', ...terms.map(() => "LOWER(tags) LIKE ? ESCAPE '\\'")];
    const args = terms.map((t) => `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    const rows = await all(`SELECT * FROM gif_library WHERE ${where.join(' AND ')} ORDER BY uses DESC, created_at DESC LIMIT ? OFFSET ?`, ...args, n + 1, from);
    return { items: rows.slice(0, n).map(libGif), next: rows.length > n ? String(from + n) : null };
  }
  async function addLibraryGif({ id, ext, w, h, bytes, tags }) {
    await init();
    await run('INSERT INTO gif_library (id, ext, w, h, bytes, tags, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, ext, w || 0, h || 0, bytes || 0, lineText(tags, 120), now());
    return libGif(await one('SELECT * FROM gif_library WHERE id = ?', id));
  }
  async function setGifTags(id, tags) {
    await init();
    const r = await q('UPDATE gif_library SET tags = ? WHERE id = ? AND removed_at IS NULL', lineText(tags, 120), id).run();
    if (!r.meta || !r.meta.changes) throw fail('沒有這張 GIF。', 404);
  }
  // 拿掉一張（資料庫那一列留著記錄；檔案由 API 那一層從儲存桶刪掉）。回傳檔名
  async function removeLibraryGif(id) {
    await init();
    const r = await one('SELECT * FROM gif_library WHERE id = ? AND removed_at IS NULL', id);
    if (!r) throw fail('沒有這張 GIF。', 404);
    await run('UPDATE gif_library SET removed_at = ? WHERE id = ?', now(), id);
    return `${r.id}.${r.ext}`;
  }

  /*
   * 刪除會員時一起做（backend/store.js 的 removeMember，和刪會員同一批送出）：
   *   他的留言標成刪掉（有回覆的留著「這則留言已經刪除」的位置；第一層的回覆數跟著扣）、別人對他留言的反應拿掉、
   *   他按過的反應拿掉（那幾則留言的熱門分數重算）、他收藏的 GIF 拿掉
   */
  const socialCleanup = (memberId) => [
    q(`UPDATE comments SET replies = MAX(replies - (SELECT COUNT(*) FROM comments r WHERE r.parent_id = comments.id AND r.member_id = ? AND r.removed_at IS NULL), 0)
      WHERE id IN (SELECT parent_id FROM comments WHERE member_id = ? AND parent_id IS NOT NULL AND removed_at IS NULL)`, memberId, memberId),
    q("DELETE FROM reactions WHERE target IN (SELECT 'comment:' || id FROM comments WHERE member_id = ?)", memberId),
    q("UPDATE comments SET removed_at = ?, removed_by = 'member-removed', pinned = 0 WHERE member_id = ? AND removed_at IS NULL", now(), memberId),
    q(`UPDATE comments SET score = (SELECT COUNT(*) FROM reactions r WHERE r.target = 'comment:' || comments.id AND r.member_id <> ?)
      WHERE id IN (SELECT substr(target, 9) FROM reactions WHERE member_id = ? AND target LIKE 'comment:%')`, memberId, memberId),
    q('DELETE FROM reactions WHERE member_id = ?', memberId),
    q('DELETE FROM gif_saves WHERE member_id = ?', memberId),
  ];

  return {
    socialSettings, setSocialSettings,
    reactionsOf, react,
    postOwner, commentById, listComments, listReplies, addComment, removeComment, pinComment, heartComment, commentCounts, postExtras, recentComments,
    gifSaves, saveGif, gifLibrary, addLibraryGif, setGifTags, removeLibraryGif,
    socialCleanup,
  };
}
