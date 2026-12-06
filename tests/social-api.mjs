// 社群互動的後台檢查（業主版-FR-018）：貼文與影片的留言、回覆、置頂、創作者的愛心、刪除、心情反應（最多三種）、
// 誰看得到誰能留言（跟著影片的權限走）、站內 GIF 庫（上傳、找、熱門、收藏）、外部 GIF 服務（KLIPY、GIPHY 用假的回應）、業主的開關、刪會員一起清掉
// 用法：node tests/social-api.mjs
// 不連網路、不需要鑰匙圈、不開伺服器：暫時的資料庫、模擬的 R2、可以往後撥的時鐘（tests/fixtures/club-kit.mjs）。外部 GIF 服務一律用假的回應。
import { makeSite } from './fixtures/club-kit.mjs';
import { makeGifSearch } from '../backend/gif-search.js';
import { gifKind } from '../backend/gif-files.js';
import { gifOf, fromTenor, fromGiphy, socialOf, socialPublic, QUICK, EMOJI, MAX_REACTIONS, commentChars } from '../backend/social-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 純規則 ---------- */
ok('快速反應是六個，而且都在完整的表情清單裡', QUICK.length === 6 && QUICK.every((e) => EMOJI.has(e)));
ok('表情清單不收任意文字（只收清單裡的）', !EMOJI.has('abc') && !EMOJI.has('<b>') && !EMOJI.has(''));
ok('留言的字：控制字元拿掉、行尾空白拿掉、三行以上的空行收成兩行', commentChars('a\u0000b  \n\n\n\nc').join('') === 'ab\n\nc', commentChars('a\u0000b  \n\n\n\nc').join(''));
ok('GIF：站內 GIF 庫的網址可以用', !!gifOf({ id: 'g0123456789', src: '/api/gif/f/g0123456789.gif', from: 'site' }));
ok('GIF：別的網站的網址不能用（只收站內、KLIPY、GIPHY）', !gifOf({ id: 'x1', src: 'https://evil.example/a.gif', from: 'klipy' }) && !gifOf({ id: 'x1', src: 'https://media.giphy.com.evil.example/a.gif', from: 'giphy' }));
ok('GIF：KLIPY、GIPHY 只收 https', !gifOf({ id: 'x1', src: 'http://static.klipy.com/a.gif', from: 'klipy' }) && !!gifOf({ id: 'x1', src: 'https://static.klipy.com/a.gif', from: 'klipy' }) && !!gifOf({ id: 'x2', src: 'https://media2.giphy.com/a.mp4', from: 'giphy' }));
ok('GIF：站內的檔名不合規定就不能用（不能指到別的網址）', !gifOf({ id: 'g1', src: '/api/admin/state', from: 'site' }) && !gifOf({ id: 'g1', src: '/api/gif/f/../../x.gif', from: 'site' }));
ok('GIF：不認得的來源不能用', !gifOf({ id: 'x1', src: 'https://static.klipy.com/a.gif', from: 'tenor' }));
ok('設定：KLIPY、GIPHY 沒有金鑰就不算開著', !socialOf({ klipy: { on: true, key: '' } }).klipy.on && socialOf({ klipy: { on: true, key: 'k' } }).klipy.on);
ok('設定：KLIPY 的網址只能是 KLIPY 自己的 https 網址（不能拿金鑰去別的地方）', socialOf({ klipy: { on: true, key: 'k', base: 'https://evil.example/v2' } }).klipy.base === 'https://api.klipy.com/v2');
const pub = socialPublic(socialOf({ klipy: { on: true, key: 'secret-key-1' }, giphy: { on: true, key: 'secret-key-2' } }));
ok('給網站的設定不含任何金鑰；KLIPY 優先', !JSON.stringify(pub).includes('secret-key') && pub.gifFrom === 'klipy', pub);

// 外部服務的回應 → 同一個樣子
const tenor = { results: [{ id: 'k1', title: '開心', media_formats: { tinymp4: { url: 'https://static.klipy.com/1.mp4', dims: [220, 124] }, tinygif: { url: 'https://static.klipy.com/1.gif', dims: [220, 124] } } }, { id: 'bad', media_formats: { gif: { url: 'https://evil.example/2.gif' } } }], next: 'p2' };
const tv = fromTenor(tenor);
ok('KLIPY（Tenor 相容）的回應：動的用小 mp4、預覽用小 GIF、寬高帶著；別的網站的那一張丟掉', tv.items.length === 1 && tv.items[0].src.endsWith('1.mp4') && tv.items[0].still.endsWith('1.gif') && tv.items[0].w === 220 && tv.items[0].from === 'klipy' && tv.next === 'p2', tv);
const gv = fromGiphy({ data: [{ id: 'G1', title: 'wow', images: { fixed_width: { mp4: 'https://media1.giphy.com/media/G1/200w.mp4', url: 'https://media1.giphy.com/media/G1/200w.gif', width: '200', height: '150' }, fixed_width_small_still: { url: 'https://media1.giphy.com/media/G1/100w_s.gif' } } }], pagination: { offset: 0, count: 1, total_count: 5 } });
ok('GIPHY 的回應：一樣的樣子；還有更多時給下一頁的位置', gv.items.length === 1 && gv.items[0].from === 'giphy' && gv.items[0].src.endsWith('.mp4') && gv.items[0].w === 200 && gv.next === '1', gv);
// 一張最小的 GIF（1×1）
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0xff, 0xff, 0xff, 0, 0, 0, 0x21, 0xf9, 4, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
ok('看檔案開頭認得出 GIF 與它的寬高', JSON.stringify(gifKind(GIF)) === JSON.stringify({ ext: 'gif', w: 1, h: 1 }));

/* ---------- 找 GIF：外部服務用假的回應 ---------- */
{
  const asked = [];
  let down = false;
  const settings = { ...socialOf({ klipy: { on: true, key: 'KEY-1' } }) };
  const fakeStore = { socialSettings: async () => settings, gifLibrary: async ({ q }) => ({ items: [{ id: 'g0000000001', src: '/api/gif/f/g0000000001.gif', from: 'site', title: q }], next: null }) };
  const fetcher = async (url) => { asked.push(url); if (down) throw new Error('斷線'); return new Response(JSON.stringify(tenor), { headers: { 'content-type': 'application/json' } }); };
  const s = makeGifSearch({ store: fakeStore, fetcher });
  let r = await s.find({ q: '' });
  ok('KLIPY：沒有字是熱門（featured），帶金鑰、分級、繁體中文', asked.length === 1 && asked[0].startsWith('https://api.klipy.com/v2/featured?') && asked[0].includes('key=KEY-1') && asked[0].includes('contentfilter=low') && asked[0].includes('locale=zh_TW') && r.from === 'klipy' && r.items.length === 1, { asked, r });
  r = await s.find({ q: '開心' });
  ok('KLIPY：有字是搜尋（search）', asked.length === 2 && asked[1].includes('/search?') && asked[1].includes('q=%E9%96%8B%E5%BF%83'), asked);
  await s.find({ q: '開心' });
  ok('同一個問題 10 分鐘內不再問外部服務（記著）', asked.length === 2, asked.length);
  down = true;
  r = await s.find({ q: '難過' });
  ok('外部服務連不上：改給站內 GIF 庫，並說一聲', r.from === 'site' && r.items.length === 1 && /連不上/.test(r.note || ''), r);
  down = false;
  settings.klipy = { ...settings.klipy, on: false };
  settings.giphy = { on: true, key: 'GKEY' };
  r = await s.find({ q: '' });
  ok('只開 GIPHY（備案）：問 GIPHY 的熱門（trending），帶它的金鑰與分級', asked.at(-1).startsWith('https://api.giphy.com/v1/gifs/trending?') && asked.at(-1).includes('api_key=GKEY') && asked.at(-1).includes('rating=pg-13'), asked.at(-1));
  settings.giphy = { on: false, key: '' };
  const n = asked.length;
  r = await s.find({ q: '哈' });
  ok('兩家都沒開：只用站內 GIF 庫，不問外面', asked.length === n && r.from === 'site', { r, n: asked.length });
}

const site = await makeSite();
const { call, catalog, owner, time } = site;
const guest = site.jar('訪客');
const count = async (sql, ...a) => (await site.db.prepare(sql).bind(...a).first()).n;
const tick = () => { time.now += 11000; };   // 兩則留言之間要隔 10 秒
try {
  /* ---------- 準備：三支影片、一位創作者、一個方案、三位觀眾 ---------- */
  await site.upload('作品丙/作品丙_S01_E01.mp4', 'social-video-1');
  await site.upload('作品丙/作品丙_S01_E02.mp4', 'social-video-2');
  await site.upload('作品丙/作品丙_S01_E03.mp4', 'social-video-3');
  const [vA, vB, vC] = await site.publishAll();
  const cara = await site.member('卡拉', 'cara@example.com');
  const amy = await site.member('小明', 'amy@example.com');
  const bob = await site.member('小華', 'bob@example.com');
  const dan = await site.member('小丁', 'dan@example.com');
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const kid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const bronze = (await call(cara, 'POST', '/api/creator/plans', { name: '銅牌', month: 300 })).data.id;
  for (const v of [vA, vB, vC]) await call(owner, 'PATCH', '/api/admin/club/videos/' + v.id, { creatorId: kid });
  await call(cara, 'PATCH', '/api/creator/videos/' + vA.id, { visibility: 'public' });
  await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: bronze });
  await call(owner, 'PATCH', '/api/admin/videos/' + vC.id, { status: 'unpublished' });
  const post = (await call(cara, 'POST', '/api/creator/posts', { body: '大家好，這是第一則貼文' })).data.post;
  const P = 'post:' + post.id;

  /* ---------- 片庫清單帶著社群的設定 ---------- */
  const cat = await catalog(amy);
  ok('片庫清單帶著社群的設定：四樣都開著、快速反應六個、完整清單、最多三種、GIF 從站內找', cat.social && cat.social.on.comments && cat.social.on.reactions && cat.social.on.gif && cat.social.on.bursts && cat.social.quick.length === 6 && cat.social.emoji.length >= 3 && cat.social.max === MAX_REACTIONS && cat.social.gifFrom === 'site', cat.social);

  /* ---------- 貼文的留言 ---------- */
  let r = await call(guest, 'GET', `/api/social/comments?on=${P}`);
  ok('訪客看得到貼文的留言（還沒有），但不能留言', r.status === 200 && r.data.items.length === 0 && r.data.total === 0 && !r.data.can.comment && r.data.open, r.data);
  r = await call(guest, 'POST', '/api/social/comments', { on: P, body: '我是訪客' });
  ok('訪客留言被擋（401）', r.status === 401, r);
  r = await call(amy, 'POST', '/api/social/comments', { on: P, body: '   ' });
  ok('空的留言被拒（欄位 body）', r.status === 400 && r.data.field === 'body', r.data);
  r = await call(amy, 'POST', '/api/social/comments', { on: P, body: '字'.repeat(501) });
  ok('超過 500 個字被拒，並說現在幾個字', r.status === 400 && r.data.field === 'body' && r.data.error.includes('501'), r.data);
  r = await call(amy, 'POST', '/api/social/comments', { on: 'post:t0000000000', body: '沒有這則' });
  ok('不存在的貼文不能留言（404）', r.status === 404, r);
  r = await call(amy, 'POST', '/api/social/comments', { on: P, body: '第一！\n換行也留著' });
  const cAmy = r.data.comment;
  ok('會員留言：名字、標成「我的」、不是創作者、換行留著', r.status === 200 && cAmy.author === '小明' && cAmy.mine && !cAmy.creator && cAmy.body === '第一！\n換行也留著', r.data);
  r = await call(amy, 'POST', '/api/social/comments', { on: P, body: '再一則' });
  ok('10 秒內再留言被擋（429，code fast）', r.status === 429 && r.data.code === 'fast', r.data);
  tick();
  r = await call(bob, 'POST', '/api/social/comments', { on: P, body: '回覆小明', parent: cAmy.id });
  const rBob = r.data.comment;
  ok('回覆：掛在那一則下面', r.status === 200 && rBob.parent === cAmy.id && rBob.replyTo === '', r.data);
  tick();
  r = await call(dan, 'POST', '/api/social/comments', { on: P, body: '回覆小華', parent: rBob.id });
  const rDan = r.data.comment;
  ok('回覆一則回覆：還是掛在第一層下面（回覆只有一層），並記下回的是誰（@小華）', r.status === 200 && rDan.parent === cAmy.id && rDan.replyTo === '小華', r.data);
  tick();
  r = await call(dan, 'POST', '/api/social/comments', { on: 'video:' + vA.id, body: '別的地方', parent: cAmy.id });
  ok('不能把別的地方的留言當成回覆的對象（404）', r.status === 404, r);
  tick();
  r = await call(cara, 'POST', '/api/social/comments', { on: P, body: '謝謝大家' });
  const cCara = r.data.comment;
  ok('創作者在自己的貼文留言：標成「創作者」', r.status === 200 && cCara.creator, r.data);
  r = await call(guest, 'GET', `/api/social/comments?on=${P}&sort=new`);
  ok('最新的在前：創作者那一則、小明那一則；回覆不在第一層；總數含回覆（4）', r.data.items.map((c) => c.id).join() === [cCara.id, cAmy.id].join() && r.data.total === 4 && r.data.items[1].replies === 2, r.data);
  r = await call(guest, 'GET', `/api/social/replies?of=${cAmy.id}`);
  ok('回覆照對話的順序（舊的在前）', r.status === 200 && r.data.items.map((c) => c.id).join() === [rBob.id, rDan.id].join(), r.data);

  /* ---------- 心情反應 ---------- */
  r = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '👍', on: true });
  ok('對貼文按 👍：人數 1、我按過', r.status === 200 && JSON.stringify(r.data.rx) === JSON.stringify({ counts: [['👍', 1]], mine: ['👍'] }), r.data);
  r = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '👍', on: true });
  ok('同一個表情再按一次不會變兩個', r.data.rx.counts[0][1] === 1, r.data);
  await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '❤️', on: true });
  await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '😂', on: true });
  r = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '🔥', on: true });
  ok('同一則最多三種反應：第四種被拒（409，code max）', r.status === 409 && r.data.code === 'max', r.data);
  r = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: 'abc', on: true });
  ok('清單以外的表情被拒（欄位 emoji）', r.status === 400 && r.data.field === 'emoji', r.data);
  const same = await Promise.all(['👍', '❤️', '😂', '🔥', '😮'].map((emoji) => call(bob, 'PUT', '/api/social/react', { target: P, emoji, on: true })));
  ok('同時按五種：最多只留三種', same.filter((x) => x.status === 200).length === 3 && (await count("SELECT COUNT(*) AS n FROM reactions WHERE target = ? AND member_id = ?", P, bob.id)) === 3, same.map((x) => x.status));
  r = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '😂', on: false });
  ok('拿掉一個反應：我按著的剩兩個', r.status === 200 && r.data.rx.mine.join() === '👍,❤️', r.data);
  r = await call(guest, 'PUT', '/api/social/react', { target: P, emoji: '👍', on: true });
  ok('訪客按反應被擋（401）', r.status === 401, r);
  r = await call(dan, 'PUT', '/api/social/react', { target: 'post:t0000000000', emoji: '👍', on: true });
  ok('不存在的貼文不能按（404）', r.status === 404, r);
  let page = (await call(amy, 'GET', `/api/creators/${kid}`)).data;
  ok('創作者頁的貼文帶著反應（照第一個人按下去的先後排）與留言數；我按過的標出來', page.posts.items[0].comments === 4 && page.posts.items[0].rx.counts[0][0] === '👍' && page.posts.items[0].rx.counts[0][1] === 2 && page.posts.items[0].rx.mine.join() === '👍,❤️', page.posts.items[0]);
  page = (await call(guest, 'GET', `/api/creators/${kid}/posts`)).data;
  ok('看更早的貼文也帶著反應與留言數（訪客沒有「我按過的」）', page.items[0].comments === 4 && page.items[0].rx.mine.length === 0, page.items[0]);
  // 留言的反應決定「熱門」的順序
  await call(dan, 'PUT', '/api/social/react', { target: 'comment:' + cAmy.id, emoji: '😂', on: true });
  await call(bob, 'PUT', '/api/social/react', { target: 'comment:' + cAmy.id, emoji: '😂', on: true });
  r = await call(amy, 'GET', `/api/social/comments?on=${P}`);
  ok('熱門：反應多的在前（小明那一則有兩個 😂，排在創作者那一則前面）', r.data.items[0].id === cAmy.id && r.data.items[0].rx.counts[0][1] === 2, r.data.items.map((c) => [c.id, c.rx]));

  /* ---------- 置頂、愛心、刪除 ---------- */
  r = await call(bob, 'PUT', `/api/social/comments/${cCara.id}/pin`, { on: true });
  ok('一般會員不能置頂（403）', r.status === 403, r);
  r = await call(cara, 'PUT', `/api/social/comments/${cCara.id}/pin`, { on: true });
  ok('創作者置頂自己那一則', r.status === 200 && r.data.pinned, r.data);
  r = await call(amy, 'GET', `/api/social/comments?on=${P}`);
  ok('置頂的永遠在最前面（就算反應比較少）', r.data.items[0].id === cCara.id && r.data.items[0].pinned, r.data.items.map((c) => [c.id, c.pinned]));
  r = await call(cara, 'PUT', `/api/social/comments/${cAmy.id}/pin`, { on: true });
  r = await call(amy, 'GET', `/api/social/comments?on=${P}`);
  ok('同一個地方只有一則置頂：換一則，原本的就取消', r.data.items.filter((c) => c.pinned).map((c) => c.id).join() === cAmy.id, r.data.items.map((c) => [c.id, c.pinned]));
  r = await call(cara, 'PUT', `/api/social/comments/${rBob.id}/pin`, { on: true });
  ok('回覆不能置頂（409）', r.status === 409, r);
  r = await call(cara, 'PUT', `/api/social/comments/${cAmy.id}/heart`, { on: true });
  ok('創作者的愛心', r.status === 200 && (await call(guest, 'GET', `/api/social/comments?on=${P}`)).data.items.find((c) => c.id === cAmy.id).hearted, r.data);
  r = await call(owner, 'PUT', `/api/social/comments/${cAmy.id}/heart`, { on: true });
  ok('愛心只有創作者本人能按（業主也不行，403）', r.status === 403, r);
  r = await call(bob, 'DELETE', `/api/social/comments/${cAmy.id}`);
  ok('不能刪別人的留言（403）', r.status === 403, r);
  r = await call(bob, 'DELETE', `/api/social/comments/${rBob.id}`);
  ok('刪自己的回覆：第一層的回覆數跟著少一', r.status === 200 && (await call(guest, 'GET', `/api/social/comments?on=${P}`)).data.items.find((c) => c.id === cAmy.id).replies === 1, r);
  r = await call(amy, 'DELETE', `/api/social/comments/${cAmy.id}`);
  let list = (await call(guest, 'GET', `/api/social/comments?on=${P}`)).data.items;
  const gone = list.find((c) => c.id === cAmy.id);
  ok('刪掉的留言還有回覆：留著位置，內容、名字、反應都不給；置頂跟著取消', r.status === 200 && gone && gone.removed && gone.body === '' && gone.author === '' && gone.rx.counts.length === 0 && !gone.pinned, gone);
  ok('刪掉的留言，它的反應一起拿掉', (await count('SELECT COUNT(*) AS n FROM reactions WHERE target = ?', 'comment:' + cAmy.id)) === 0);
  r = await call(dan, 'PUT', '/api/social/react', { target: 'comment:' + cAmy.id, emoji: '😂', on: true });
  ok('刪掉的留言不能再按反應（404）', r.status === 404, r);
  r = await call(dan, 'DELETE', `/api/social/comments/${cCara.id}`);
  ok('一般會員不能刪創作者的留言（403）', r.status === 403, r);
  tick();
  r = await call(dan, 'POST', '/api/social/comments', { on: P, body: '我要被創作者刪掉' });
  const cDan = r.data.comment;
  r = await call(cara, 'DELETE', `/api/social/comments/${cDan.id}`);
  ok('創作者可以刪自己地方的別人的留言；沒有回覆的直接不顯示', r.status === 200 && !(await call(guest, 'GET', `/api/social/comments?on=${P}`)).data.items.some((c) => c.id === cDan.id), r);

  /* ---------- 影片的留言跟著影片的權限 ---------- */
  const VA = 'video:' + vA.id, VB = 'video:' + vB.id, VC = 'video:' + vC.id;
  r = await call(guest, 'GET', `/api/social/comments?on=${VA}`);
  ok('公開的影片：訪客看得到留言', r.status === 200, r);
  tick();
  r = await call(amy, 'POST', '/api/social/comments', { on: VA, body: '好看' });
  ok('公開的影片：會員可以留言；這支影片的創作者是卡拉（他可以管）', r.status === 200 && (await site.db.prepare('SELECT creator_id FROM comments WHERE id = ?').bind(r.data.comment.id).first()).creator_id === kid, r.data);
  r = await call(amy, 'GET', `/api/social/comments?on=${VB}`);
  ok('要方案的影片：沒有方案的人看不到留言（403，code locked）', r.status === 403 && r.data.code === 'locked', r.data);
  r = await call(guest, 'GET', `/api/social/comments?on=${VB}`);
  ok('要方案的影片：訪客要先登入（401）', r.status === 401, r);
  r = await call(amy, 'POST', '/api/social/comments', { on: VB, body: '偷留' });
  ok('要方案的影片：沒有方案的人不能留言（403）', r.status === 403, r);
  tick();
  r = await call(cara, 'POST', '/api/social/comments', { on: VB, body: '銅牌以上的朋友好' });
  const cVB = r.data.comment;
  ok('創作者在自己要方案的影片留言（標成創作者）', r.status === 200 && cVB.creator, r.data);
  r = await call(amy, 'PUT', '/api/social/react', { target: 'comment:' + cVB.id, emoji: '👍', on: true });
  ok('看不到那支影片的人，也不能對那裡的留言按反應（404）', r.status === 404, r);
  r = await call(amy, 'GET', `/api/social/replies?of=${cVB.id}`);
  ok('看不到那支影片的人，也看不到那裡的回覆', r.status === 403, r);
  r = await call(owner, 'GET', `/api/social/comments?on=${VB}`);
  ok('業主看得到每一支影片的留言', r.status === 200 && r.data.items.length === 1 && r.data.can.moderate, r.data);
  r = await call(amy, 'GET', `/api/social/comments?on=${VC}`);
  ok('下架的影片：一般人看不到留言（404）', r.status === 404, r);
  r = await call(amy, 'GET', '/api/social/comments?on=video:000000000000');
  ok('不存在的影片（404）', r.status === 404, r);
  r = await call(amy, 'GET', '/api/social/comments?on=member:m0000000000');
  ok('不認得的地方（404）', r.status === 404, r);
  // 停權的創作者：他的貼文別人看不到，留言也一樣
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'suspended' });
  r = await call(amy, 'GET', `/api/social/comments?on=${P}`);
  const rc = await call(cara, 'GET', `/api/social/comments?on=${P}`);
  ok('創作者被停權：別人看不到他貼文的留言（404），他自己看得到', r.status === 404 && rc.status === 200, [r.status, rc.status]);
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'active' });

  /* ---------- 改東西一定要是 JSON ---------- */
  r = await site.app(new Request('https://site.example/api/social/comments', { method: 'POST', headers: { cookie: Object.entries(amy.cookies).map(([k, v]) => `${k}=${v}`).join('; '), 'content-type': 'text/plain' }, body: JSON.stringify({ on: P, body: '表單偷送' }) }));
  ok('不是 JSON 的請求被擋（415：別的網站用表單偷送的送不進來）', r.status === 415, r.status);

  /* ---------- 站內 GIF 庫 ---------- */
  r = await call(owner, 'GET', '/api/admin/social');
  ok('業主打開「社群」：設定是預設的（四樣都開、KLIPY 與 GIPHY 關著）、GIF 庫是空的', r.status === 200 && r.data.settings.comments && r.data.settings.gif && !r.data.settings.klipy.on && !r.data.settings.giphy.on && r.data.library.items.length === 0, r.data);
  r = await call(amy, 'GET', '/api/admin/social');
  ok('一般會員打不開管理端的社群（401）', r.status === 401, r);
  r = await call(owner, 'PUT', '/api/admin/social/gif?tags=' + encodeURIComponent('開心 哈哈'), GIF, { 'content-type': 'image/gif' });
  const g1 = r.data.gif;
  ok('業主放一張 GIF：認出寬高，網址在 /api/gif/f/', r.status === 200 && /^\/api\/gif\/f\/g[0-9a-f]{10}\.gif$/.test(g1.src) && g1.w === 1 && g1.title === '開心 哈哈', r.data);
  r = await call(owner, 'PUT', '/api/admin/social/gif', new TextEncoder().encode('不是 GIF'), { 'content-type': 'image/gif' });
  ok('說是 GIF 但不是：被拒', r.status === 400, r.data);
  r = await call(owner, 'PUT', '/api/admin/social/gif', GIF, { 'content-type': 'application/octet-stream' });
  ok('沒有標明 GIF、WebP 的：被拒（415）', r.status === 415, r.data);
  r = await call(amy, 'PUT', '/api/admin/social/gif', GIF, { 'content-type': 'image/gif' });
  ok('一般會員不能放 GIF（401）', r.status === 401, r);
  r = await call(guest, 'GET', g1.src);
  ok('GIF 的檔案誰都拿得到：類型對、內容一樣、可以記很久', r.status === 200 && r.headers.get('content-type') === 'image/gif' && r.bytes.length === GIF.length && /immutable/.test(r.headers.get('cache-control')), { status: r.status, type: r.headers.get('content-type') });
  r = await call(guest, 'GET', '/api/gif/f/g0000000000.gif');
  ok('沒有的檔案（404）', r.status === 404, r);
  r = await call(guest, 'GET', '/api/gif/f/..%2F..%2Fx.gif');
  ok('不合規定的檔名（404）', r.status === 404, r);
  await call(owner, 'PUT', '/api/admin/social/gif?tags=' + encodeURIComponent('難過'), GIF, { 'content-type': 'image/gif' });
  r = await call(amy, 'GET', '/api/social/gifs');
  ok('會員打開 GIF 面板：看到站內的兩張（來源 site）', r.status === 200 && r.data.from === 'site' && r.data.items.length === 2, r.data);
  r = await call(amy, 'GET', '/api/social/gifs?q=' + encodeURIComponent('開心'));
  ok('搜尋：照關鍵字找', r.data.items.length === 1 && r.data.items[0].id === g1.id, r.data);
  r = await call(amy, 'GET', '/api/social/gifs?q=' + encodeURIComponent('100%_'));
  ok('搜尋：% 和 _ 當成一般的字（不是萬用字元）', r.data.items.length === 0, r.data);
  r = await call(guest, 'GET', '/api/social/gifs');
  ok('訪客不能打開 GIF 面板（401）', r.status === 401, r);
  tick();
  r = await call(bob, 'POST', '/api/social/comments', { on: P, gif: g1 });
  ok('只有 GIF 的留言：可以（文字空著）', r.status === 200 && r.data.comment.gif && r.data.comment.gif.id === g1.id && r.data.comment.body === '', r.data);
  r = await call(amy, 'GET', '/api/social/gifs');
  ok('熱門：用過的排在前面', r.data.items[0].id === g1.id, r.data.items.map((g) => g.id));
  tick();
  r = await call(bob, 'POST', '/api/social/comments', { on: P, body: '看這個', gif: { id: 'x1', src: 'https://evil.example/a.gif', from: 'klipy' } });
  ok('別的網站的 GIF 不能留（欄位 gif）', r.status === 400 && r.data.field === 'gif', r.data);
  r = await call(amy, 'PUT', '/api/social/gifs/saved', { gif: g1, on: true });
  const saved = (await call(amy, 'GET', '/api/social/gifs?tab=saved')).data;
  ok('收藏一張 GIF：「收藏」裡有它', r.status === 200 && r.data.saved && saved.items.length === 1 && saved.items[0].id === g1.id, saved);
  await call(amy, 'PUT', '/api/social/gifs/saved', { gif: g1, on: true });
  ok('同一張收藏兩次還是一張', (await call(amy, 'GET', '/api/social/gifs?tab=saved')).data.items.length === 1);
  ok('別人的收藏是空的', (await call(bob, 'GET', '/api/social/gifs?tab=saved')).data.items.length === 0);
  await call(amy, 'PUT', '/api/social/gifs/saved', { gif: g1, on: false });
  ok('取消收藏', (await call(amy, 'GET', '/api/social/gifs?tab=saved')).data.items.length === 0);
  r = await call(owner, 'PATCH', `/api/admin/social/gif/${g1.id}`, { tags: '大笑' });
  ok('業主改關鍵字：找得到新的字', r.status === 200 && (await call(amy, 'GET', '/api/social/gifs?q=' + encodeURIComponent('大笑'))).data.items.length === 1, r.data);
  r = await call(owner, 'DELETE', `/api/admin/social/gif/${g1.id}`);
  ok('業主拿掉一張：面板裡沒有了，檔案也拿不到了', r.status === 200 && (await call(amy, 'GET', '/api/social/gifs')).data.items.length === 1 && (await call(guest, 'GET', g1.src)).status === 404, r.data);

  /* ---------- 業主的開關與外部服務的金鑰 ---------- */
  const FAKE_KLIPY = ['klipy', 'test', 'only'].join('-'); // 檢查用的假金鑰
  r = await call(owner, 'PUT', '/api/admin/social', { settings: { klipy: { on: true } } });
  ok('要用 KLIPY 但沒填金鑰：被拒（欄位 klipy.key）', r.status === 400 && r.data.field === 'klipy.key', r.data);
  r = await call(owner, 'PUT', '/api/admin/social', { settings: { klipy: { on: true, key: FAKE_KLIPY } } });
  ok('填了金鑰就開得起來', r.status === 200 && r.data.settings.klipy.on, r.data);
  const cat2 = await catalog(amy);
  ok('片庫清單改說 GIF 從 KLIPY 找，但金鑰不在裡面', cat2.social.gifFrom === 'klipy' && !JSON.stringify(cat2).includes(FAKE_KLIPY), cat2.social);
  r = await call(owner, 'PUT', '/api/admin/social', { settings: { gif: false } });
  ok('只改一樣：KLIPY 的金鑰還留著', r.status === 200 && r.data.settings.klipy.key === FAKE_KLIPY && !r.data.settings.gif, r.data.settings);
  r = await call(amy, 'GET', '/api/social/gifs');
  tick();
  const r2 = await call(amy, 'POST', '/api/social/comments', { on: P, gif: { id: 'g0000000001', src: '/api/gif/f/g0000000001.gif', from: 'site' } });
  ok('GIF 關掉：面板與 GIF 留言都被擋', r.status === 403 && r2.status === 403, [r.status, r2.status]);
  await call(owner, 'PUT', '/api/admin/social', { settings: { comments: false, reactions: false } });
  tick();
  r = await call(amy, 'POST', '/api/social/comments', { on: P, body: '關掉了嗎' });
  const rr = await call(amy, 'PUT', '/api/social/react', { target: P, emoji: '🔥', on: true });
  const look = await call(guest, 'GET', `/api/social/comments?on=${P}`);
  ok('留言、反應關掉：留不了也按不了（403，code closed），原本的留言還看得到', r.status === 403 && r.data.code === 'closed' && rr.status === 403 && look.status === 200 && look.data.items.length > 0 && look.data.open === false, [r.data, rr.data, look.data.open]);
  const cat3 = await catalog(amy);
  ok('片庫清單也說關掉了', !cat3.social.on.comments && !cat3.social.on.reactions && !cat3.social.on.gif, cat3.social.on);
  await call(owner, 'PUT', '/api/admin/social', { settings: { comments: true, reactions: true, gif: true, klipy: { on: false } } });

  /* ---------- 業主看最近的留言、刪一則 ---------- */
  r = await call(owner, 'GET', '/api/admin/social/comments');
  ok('業主看最近的留言（全站）：有會員代號與創作者代號', r.status === 200 && r.data.items.length >= 3 && r.data.items.every((c) => c.memberId && 'creatorId' in c), r.data.items.length);
  r = await call(owner, 'GET', `/api/admin/social/comments?creator=${kid}`);
  ok('只看某位創作者的地方', r.status === 200 && r.data.items.every((c) => c.creatorId === kid), r.data.items.map((c) => c.creatorId));
  r = await call(owner, 'DELETE', `/api/admin/social/comments/${rDan.id}`);
  ok('業主刪一則回覆', r.status === 200 && (await site.db.prepare('SELECT removed_at FROM comments WHERE id = ?').bind(rDan.id).first()).removed_at, r.data);

  /* ---------- 刪除會員：他的社群資料一起清掉 ---------- */
  tick();
  const cD1 = (await call(dan, 'POST', '/api/social/comments', { on: VA, body: '小丁的留言' })).data.comment;
  tick();
  const rAmy = (await call(amy, 'POST', '/api/social/comments', { on: VA, body: '回小丁', parent: cD1.id })).data.comment;
  tick();
  const rD2 = (await call(dan, 'POST', '/api/social/comments', { on: VA, body: '小丁回自己', parent: cD1.id })).data.comment;
  await call(amy, 'PUT', '/api/social/react', { target: 'comment:' + cD1.id, emoji: '👍', on: true });
  await call(dan, 'PUT', '/api/social/react', { target: 'comment:' + cCara.id, emoji: '👍', on: true });
  await call(dan, 'PUT', '/api/social/gifs/saved', { gif: { id: 'g0000000009', src: '/api/gif/f/g0000000009.gif', from: 'site' }, on: true });
  const before = (await site.db.prepare('SELECT score FROM comments WHERE id = ?').bind(cCara.id).first()).score;
  r = await call(owner, 'DELETE', `/api/admin/members/${dan.id}`);
  const head = (await call(guest, 'GET', `/api/social/comments?on=${VA}`)).data.items.find((c) => c.id === cD1.id);
  ok('刪會員：他的留言標成刪掉（還有別人的回覆，留著位置），回覆數只剩別人的那一則', r.status === 200 && head && head.removed && head.replies === 1, { status: r.status, head });
  ok('刪會員：他按的反應拿掉、那一則的熱門分數跟著扣；別人對他留言的反應也拿掉；他收藏的 GIF 拿掉',
    (await count('SELECT COUNT(*) AS n FROM reactions WHERE member_id = ?', dan.id)) === 0 && (await site.db.prepare('SELECT score FROM comments WHERE id = ?').bind(cCara.id).first()).score === before - 1
    && (await count('SELECT COUNT(*) AS n FROM reactions WHERE target = ?', 'comment:' + cD1.id)) === 0 && (await count('SELECT COUNT(*) AS n FROM gif_saves WHERE member_id = ?', dan.id)) === 0);
  ok('刪會員：別人的回覆還在', !(await site.db.prepare('SELECT removed_at FROM comments WHERE id = ?').bind(rAmy.id).first()).removed_at && !!(await site.db.prepare('SELECT removed_at FROM comments WHERE id = ?').bind(rD2.id).first()).removed_at);
} finally {
  await site.close();
}
console.log(fail ? `\n社群互動的後台：${fail} 項沒通過（共 ${pass + fail} 項）` : `\n社群互動的後台：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
