// 版面的後台檢查（業主版-FR-013 查核點 1～6；查核點 3 區塊、4 顏色、5 預覽／放棄草稿／之前的版本、6 業主的鎖住與退回各有一段）：讀版面、存草稿、發佈、誰看得到、兩個分頁互相蓋、名稱與介紹、方案區塊、留幾個版本、被鎖住、全站規則；
// 頭像與封面：上傳的每一道檢查、送圖、草稿與發佈、換掉之後清掉舊的、業主拿掉一張圖、放太多
// 用法：node tests/page-api.mjs
// 不連網路、不需要鑰匙圈、不開伺服器：暫時的資料庫、模擬的 R2（tests/fixtures/club-kit.mjs）。
import { makeSite } from './fixtures/club-kit.mjs';
import { defaultPage, hasBlock, removeBlock, LIMITS } from '../backend/page-rules.js';
import { DEFAULT_RULES } from '../backend/club-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 片庫清單的每一位創作者都帶著收費方式的五個開關（業主版-FR-026）；從來沒設定過的是預設：客製影片關著，其他開著
const SW = { gate: true, single: true, custom: false, tiers: true, sub: true };

const site = await makeSite();
const { call, catalog, owner, time } = site;
const guest = site.jar('訪客');
try {
  /* ---------- 準備：卡拉是創作者，小甲是一般會員 ---------- */
  const cara = await site.member('卡拉', 'cara@example.com');
  const amy = await site.member('小甲', 'amy@example.com');
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道', about: '畫畫與直播', payout: '原本的收款資料' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const cid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const editor = async () => (await call(cara, 'GET', '/api/creator/page')).data;
  const seen = async (who = guest) => (await call(who, 'GET', '/api/creators/' + cid)).data;
  const save = (page, seq, more = {}) => call(cara, 'PUT', '/api/creator/page/draft', { page, seq, ...more });
  const publish = (seq) => call(cara, 'POST', '/api/creator/page/publish', { seq });
  // 存一份草稿再發佈；回傳發佈之後的狀態
  const ship = async (page) => { const s = await save(page, (await editor()).seq); if (s.status !== 200) return s; return publish(s.data.seq); };
  const D = () => defaultPage();
  const IG = { label: 'Instagram', url: 'https://instagram.com/cara' };

  /* ---------- 誰能用 ---------- */
  let r = await call(guest, 'GET', '/api/creator/page');
  ok('訪客讀不到版面（401）', r.status === 401, r.status);
  r = await call(amy, 'GET', '/api/creator/page');
  ok('不是創作者的會員讀不到（403）', r.status === 403, r.status);
  r = await call(amy, 'PUT', '/api/creator/page/draft', { page: D(), seq: 0 });
  ok('不是創作者的會員不能存草稿（403）', r.status === 403, r.status);
  r = await call(amy, 'POST', '/api/creator/page/publish', { seq: 0 });
  ok('不是創作者的會員不能發佈（403）', r.status === 403, r.status);

  /* ---------- 一開始：還沒自訂 ---------- */
  let e = await editor();
  ok('一開始：第 0 版、沒有草稿、序號 0、沒有差別、沒有被鎖', e.version === 0 && e.hasDraft === false && e.seq === 0 && e.changes === 0 && e.locked === false && e.liveAt === null, e);
  ok('一開始編輯的就是預設的版面（介紹與等級、方案、影片）', same(e.page, D()) && same(e.live, D()), e.page);
  ok('帶著現在的名稱、介紹、一句話（一句話是空的）；還沒有頭像與封面', same(e.head, { name: '卡拉的頻道', about: '畫畫與直播', tagline: '', avatar: null, cover: null }), e.head);
  ok('帶著全站規則裡版面那一組與字數上限', same(e.rules, DEFAULT_RULES.page) && same(e.limits, LIMITS), { rules: e.rules, limits: e.limits });
  let pub = await seen();
  ok('觀眾讀創作者：沒有自訂的版面（照原本固定的排法），一句話是空的', pub.page === undefined && pub.creator.tagline === '' && pub.creator.name === '卡拉的頻道', pub);
  ok('片庫清單裡的創作者：只有代號、名稱與收費方式的開關（預設）', same((await catalog(guest)).creators, [{ id: cid, name: '卡拉的頻道', sales: SW }]), (await catalog(guest)).creators);

  /* ---------- 存草稿：不合規的存不進去 ---------- */
  r = await call(cara, 'PUT', '/api/creator/page/draft', new TextEncoder().encode('page=x'));
  ok('存草稿一定要是 JSON（別的網站用表單偷送的會被擋下，415）', r.status === 415, r.status);
  r = await save({ ...D(), links: [{ label: '壞連結', url: 'javascript:alert(1)' }] }, 0);
  ok('連結不收 javascript:（400，欄位 links）', r.status === 400 && r.data.field === 'links', r.data);
  r = await save({ ...D(), head: { name: '  ' } }, 0);
  ok('名稱改成空的存不進去（400，欄位 name）', r.status === 400 && r.data.field === 'name', r.data);
  r = await save({ ...D(), rows: [{ id: 'rintro0', cols: [1], cells: [[{ id: 'bscript', type: 'script' }]] }] }, 0);
  ok('沒有這一種區塊存不進去（400，欄位 rows）', r.status === 400 && r.data.field === 'rows', r.data);
  r = await call(cara, 'PUT', '/api/creator/page/draft', { page: D() });
  ok('沒帶序號存不進去（400）', r.status === 400, r.data);
  ok('這幾次都沒存進去：還是沒有草稿、序號 0', (e = await editor()).hasDraft === false && e.seq === 0, e);

  /* ---------- 存草稿 ---------- */
  r = await save({ ...D(), head: { tagline: '每週五更新' }, links: [IG] }, 0);
  ok('存草稿（改一句話、加一個連結）：序號變 1，差 2 處', r.status === 200 && r.data.seq === 1 && r.data.changes === 2 && !!r.data.draftAt, r.data);
  e = await editor();
  ok('再讀：有草稿、序號 1、編輯的是草稿、差 2 處；發佈的那一份還是預設的', e.hasDraft && e.seq === 1 && same(e.page.head, { tagline: '每週五更新' }) && same(e.page.links, [{ label: 'Instagram', url: 'https://instagram.com/cara' }]) && e.changes === 2 && same(e.live, D()) && e.version === 0, e);
  ok('草稿只記改過的：名稱與介紹沒改，草稿裡就沒有', e.page.head.name === undefined && e.page.head.about === undefined, e.page.head);
  for (const [who, label] of [[guest, '訪客'], [amy, '別的會員'], [cara, '創作者本人從網站']]) {
    pub = await seen(who);
    ok(`還沒發佈：${label}看創作者頁，沒有版面、一句話是空的（草稿誰都看不到）`, pub.page === undefined && pub.creator.tagline === '', pub);
  }
  ok('還沒發佈：片庫清單裡沒有一句話、沒有「發佈過幾次」', same((await catalog(guest)).creators, [{ id: cid, name: '卡拉的頻道', sales: SW }]));

  /* ---------- 兩個分頁 ---------- */
  r = await save({ ...D(), head: { tagline: '舊分頁存的' } }, 0);
  ok('另一個分頁拿舊的序號來存：不蓋掉（409，code stale，帶現在的序號 1）', r.status === 409 && r.data.code === 'stale' && r.data.seq === 1, r.data);
  ok('草稿還是原本那一份', (await editor()).page.head.tagline === '每週五更新');
  r = await save({ ...D(), head: { tagline: '每週五晚上更新' }, links: [IG] }, 1);
  ok('拿對的序號存：成功，序號 2', r.status === 200 && r.data.seq === 2, r.data);
  r = await save({ ...D(), head: { tagline: '用這一份蓋過去' }, links: [IG] }, 0, { force: true });
  ok('明說要蓋過去（force）：成功，序號 3', r.status === 200 && r.data.seq === 3 && (await editor()).page.head.tagline === '用這一份蓋過去', r.data);

  /* ---------- 發佈 ---------- */
  r = await publish(2);
  ok('拿舊的序號發佈：不發佈（409，code stale）', r.status === 409 && r.data.code === 'stale' && (await editor()).version === 0, r.data);
  r = await publish(3);
  ok('發佈：第 1 版、草稿沒了、一句話換了、沒有差別、序號 4', r.status === 200 && r.data.version === 1 && r.data.hasDraft === false && r.data.head.tagline === '用這一份蓋過去' && r.data.changes === 0 && r.data.seq === 4 && !!r.data.liveAt, r.data);
  ok('發佈之後編輯的起點就是發佈的那一份（沒有 head）', r.data.page.head === undefined && same(r.data.page, r.data.live) && same(r.data.page.links, [IG]), r.data.page);
  pub = await seen();
  ok('觀眾看到：有版面（第 1 版）、連結、一句話', pub.page && pub.page.version === 1 && same(pub.page.links, [IG]) && pub.creator.tagline === '用這一份蓋過去' && same(pub.page.rows, D().rows), pub);
  ok('給觀眾的版面裡沒有草稿用的 head', pub.page.head === undefined, pub.page);
  ok('片庫清單裡的創作者多了一句話與「發佈過 1 次」', same((await catalog(guest)).creators, [{ id: cid, name: '卡拉的頻道', tagline: '用這一份蓋過去', pv: 1, sales: SW }]), (await catalog(guest)).creators);
  r = await publish(4);
  ok('沒有還沒發佈的修改：不能再發佈（409，code nothing）', r.status === 409 && r.data.code === 'nothing', r.data);
  r = await save({ ...D(), head: { tagline: '草稿裡的新句子' }, links: [] }, 4);
  ok('發佈之後再改：是新的草稿，觀眾看到的還是發佈的', r.status === 200 && (pub = await seen()).creator.tagline === '用這一份蓋過去' && same(pub.page.links, [IG]), pub.creator);

  /* ---------- 名稱與介紹：發佈才生效；業主改過的不會被舊草稿蓋掉 ---------- */
  r = await ship({ ...D(), head: { name: '卡拉的新名字', about: '新的介紹' } });
  pub = await seen();
  ok('在版面裡改名稱與介紹、發佈：觀眾看到新的', r.status === 200 && pub.creator.name === '卡拉的新名字' && pub.creator.about === '新的介紹', pub.creator);
  ok('片庫清單的名稱、自己的創作者身分也跟著換', (await catalog(guest)).creators[0].name === '卡拉的新名字' && (await catalog(cara)).club.creator.name === '卡拉的新名字', (await catalog(cara)).club);
  ok('沒改的一句話照舊', pub.creator.tagline === '用這一份蓋過去', pub.creator.tagline);
  r = await save({ ...D(), head: { tagline: '只改一句話' } }, (await editor()).seq);
  await call(owner, 'PATCH', '/api/admin/club/creators/' + cid, { name: '業主改的名字' });
  r = await publish(r.data.seq);
  pub = await seen();
  ok('草稿只改了一句話，這段時間業主改了名稱：發佈之後名稱是業主改的，沒有被舊草稿蓋回去', r.status === 200 && pub.creator.name === '業主改的名字' && pub.creator.tagline === '只改一句話', pub.creator);
  r = await call(cara, 'PATCH', '/api/creator/profile', { name: '想直接改名', about: '想直接改介紹', payout: '新的收款資料' });
  pub = await seen();
  ok('「收款資料」那個網址現在只收收款資料：名稱與介紹不會被它改掉', r.status === 200 && pub.creator.name === '業主改的名字' && pub.creator.about === '新的介紹' && (await call(cara, 'GET', '/api/creator/me')).data.creator.payout === '新的收款資料', pub.creator);

  /* ---------- 方案區塊：還沒決定過的自動補上；創作者自己拿掉的不補（業主版-FR-022） ---------- */
  const noPlans = () => { const p = D(); p.rows.splice(1, 1); return p; };
  r = await ship(noPlans());
  pub = await seen();
  ok('還沒開方案：版面上可以沒有方案區塊', r.status === 200 && !hasBlock(pub.page, 'plans'), pub.page.rows);
  await call(cara, 'POST', '/api/creator/plans', { name: '基本', month: 300 });
  pub = await seen();
  ok('之後開了第一個方案：觀眾看到的版面自動補上方案區塊（放最後）', hasBlock(pub.page, 'plans') && pub.page.rows[pub.page.rows.length - 1].cells[0][0].type === 'plans', pub.page.rows);
  ok('創作者後台編輯的那一份也補上了', hasBlock((await editor()).page, 'plans'));
  // 創作者在畫面上按「刪除」（removeBlock，會記下 noPlans）
  r = await ship(removeBlock(D(), 'bplans0'));
  pub = await seen();
  ok('有販售中的方案，創作者自己刪掉方案區塊：可以發佈，觀眾看到的版面沒有方案區塊', r.status === 200 && !hasBlock(pub.page, 'plans'), r.data);
  let ed = await editor();
  ok('創作者後台編輯的那一份也不會補回來', !hasBlock(ed.page, 'plans') && ed.page.noPlans === true, ed.page);
  const hiddenAt = ed.version;
  r = await ship(D());
  ok('把方案區塊放回去：觀眾又看得到', r.status === 200 && hasBlock((await seen()).page, 'plans'), r.data);
  ed = await editor();
  r = await call(cara, 'POST', '/api/creator/page/restore', { version: hiddenAt, seq: ed.seq });
  ed = await editor();
  ok('放回「拿掉了方案區塊」的那一版：草稿裡照樣沒有方案區塊', r.status === 200 && !hasBlock(ed.page, 'plans') && ed.page.noPlans === true, ed.page);
  r = await publish(ed.seq);
  ok('發佈之後觀眾也看不到方案區塊', r.status === 200 && !hasBlock((await seen()).page, 'plans'), r.data);
  r = await ship(D());
  ok('再放回去：照常', r.status === 200 && hasBlock((await seen()).page, 'plans'), r.data);

  /* ---------- 發佈過的版本只留最近 10 次 ---------- */
  for (let i = 0; i < 12; i++) await ship({ ...D(), head: { tagline: '第 ' + i + ' 次' } });
  const ver = (await editor()).version;
  const kept = await site.db.prepare('SELECT COUNT(*) AS n, MIN(version) AS lo, MAX(version) AS hi FROM creator_page_versions WHERE creator_id = ?').bind(cid).first();
  ok('發佈很多次之後：只留最近 10 個版本', kept.n === 10 && kept.hi === ver && kept.lo === ver - 9, { ...kept, ver });
  const body = JSON.parse((await site.db.prepare('SELECT body FROM creator_page_versions WHERE creator_id = ? AND version = ?').bind(cid, ver).first()).body);
  ok('每個版本記著那一版的版面與當時的名稱、介紹、一句話', same(body.head, { name: '業主改的名字', about: '新的介紹', tagline: '第 11 次', avatar: null, cover: null }) && Array.isArray(body.rows), body.head);
  ok('片庫清單的「發佈過幾次」跟著版本走', (await catalog(guest)).creators[0].pv === ver, (await catalog(guest)).creators[0]);

  /* ---------- 被業主鎖住（鎖住的網址在查核點 6；這裡直接改資料庫） ---------- */
  await save({ ...D(), head: { tagline: '鎖住之前的草稿' } }, (await editor()).seq);
  await site.db.prepare("UPDATE creator_pages SET locked = 1, lock_note = '封面不合規定，請先換掉' WHERE creator_id = ?").bind(cid).run();
  e = await editor();
  ok('被鎖住：讀得到，寫著鎖住了與業主的說明', e.locked === true && e.lockNote === '封面不合規定，請先換掉', e);
  r = await save({ ...D(), head: { tagline: '鎖住之後想改' } }, e.seq);
  ok('被鎖住：不能存草稿（423，code locked，帶業主的說明）', r.status === 423 && r.data.code === 'locked' && r.data.note === '封面不合規定，請先換掉', r.data);
  r = await save({ ...D(), head: { tagline: '鎖住之後想硬蓋' } }, e.seq, { force: true });
  ok('被鎖住：硬要蓋過去也不行（423）', r.status === 423, r.data);
  r = await publish(e.seq);
  ok('被鎖住：不能發佈（423），觀眾看到的沒變', r.status === 423 && (await seen()).creator.tagline === '第 11 次', r.data);
  await site.db.prepare("UPDATE creator_pages SET locked = 0, lock_note = '' WHERE creator_id = ?").bind(cid).run();
  r = await publish(e.seq);
  ok('解鎖之後：鎖住之前的草稿還在，可以發佈', r.status === 200 && (await seen()).creator.tagline === '鎖住之前的草稿', r.data);

  /* ---------- 全站規則裡「版面」那一組 ---------- */
  r = await call(owner, 'GET', '/api/admin/club/rules');
  ok('業主讀全站規則：有版面那一組（預設值）', same(r.data.rules.page, DEFAULT_RULES.page), r.data.rules);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page, maxBlocks: 4 } } });
  ok('只存版面那一組：一頁最多 4 個區塊；抽成、方案、等級那三組沒有被洗回預設值以外的東西', r.status === 200 && r.data.rules.page.maxBlocks === 4 && r.data.rules.commissionBp === 2000 && same(r.data.rules.plans, { ...DEFAULT_RULES.plans }), r.data.rules);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { commissionBp: 2500, plans: { ...DEFAULT_RULES.plans }, loyalty: { ...DEFAULT_RULES.loyalty } } });
  ok('管理端原本那張表單（只送抽成、方案、等級）存了之後：版面那一組還在（還是 4 個）', r.status === 200 && r.data.rules.commissionBp === 2500 && r.data.rules.page.maxBlocks === 4, r.data.rules);
  const five = D(); five.rows[2].cells[0].push({ id: 'bvideo9', type: 'videos' });
  r = await save(five, (await editor()).seq);
  ok('超過業主定的區塊上限：存不進去（400），說明寫出上限', r.status === 400 && r.data.error.includes('一頁最多 4 個區塊'), r.data);
  ok('創作者後台讀到的規則是業主改過的', (await editor()).rules.maxBlocks === 4);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page, links: false } } });
  r = await save({ ...D(), links: [IG] }, (await editor()).seq);
  ok('業主關掉站外連結：有連結的草稿存不進去（400，欄位 links）', r.status === 400 && r.data.field === 'links', r.data);
  r = await save({ ...D(), head: { tagline: '沒有連結' } }, (await editor()).seq);
  ok('沒有連結的照樣可以存', r.status === 200, r.data);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { commissionBp: 2000, page: { ...DEFAULT_RULES.page } } });

  /* ---------- 頭像與封面（查核點 2）：上傳、檢查、送圖 ---------- */
  // 測試用的圖片：只有檔頭是真的（種類、寬高、有沒有動畫、有沒有相機資料），畫面本身是雜訊。後台只看檔頭，不解開整張圖
  const noise = (n, seed) => new Uint8Array(n).map((_, i) => (i * 31 + seed) % 251);
  const cat = (...parts) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const u32 = (n) => new Uint8Array([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const str = (s) => new Uint8Array([...s].map((ch) => ch.charCodeAt(0)));
  const chunk = (type, data) => cat(u32(data.length), str(type), data, u32(0));   // PNG 的一段：長度、名稱、內容、檢查碼（後台不看檢查碼）
  const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = (w, h, { seed = 1, extra = [], fill = 600 } = {}) => cat(PNG_SIG, chunk('IHDR', cat(u32(w), u32(h), new Uint8Array([8, 6, 0, 0, 0]))), ...extra, chunk('IDAT', noise(fill, seed)), chunk('IEND', new Uint8Array(0)));
  const seg = (marker, data) => cat(new Uint8Array([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data);   // JPEG 的一段
  const jpeg = (w, h, { seed = 1, exif = false } = {}) => cat(new Uint8Array([0xff, 0xd8]), seg(0xe0, str('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')), ...(exif ? [seg(0xe1, cat(str('Exif\0\0'), noise(30, 5)))] : []),
    seg(0xc0, new Uint8Array([8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1])), seg(0xda, noise(8, 2)), noise(400, seed), new Uint8Array([0xff, 0xd9]));
  const l24 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
  const webp = (w, h, { anim = false, exif = false, kind = 'VP8X' } = {}) => { const body = cat(str('WEBP'), str(kind), new Uint8Array([10, 0, 0, 0, (anim ? 0x02 : 0) | (exif ? 0x08 : 0), 0, 0, 0, ...l24(w - 1), ...l24(h - 1)]), str('VP8 '), noise(300, 4)); return cat(str('RIFF'), new Uint8Array([body.length & 255, (body.length >> 8) & 255, 0, 0]), body); };
  const box = (type, data) => cat(u32(8 + data.length), str(type), data);
  const avif = (w, h, { brand = 'avif', exif = false } = {}) => cat(box('ftyp', cat(str(brand), u32(0), str('avifmif1miaf'))),
    box('meta', cat(u32(0), box('iprp', box('ipco', box('ispe', cat(u32(0), u32(w), u32(h))))), ...(exif ? [box('iinf', cat(u32(0), box('infe', cat(u32(0), str('Exif')))))] : []))), box('mdat', noise(300, 7)));
  const ORIGIN = 'https://site.example';   // 檢查用的網址就是這個（tests/fixtures/club-kit.mjs）
  const put = (who, kind, bytes, type, extra = { origin: ORIGIN }) => call(who, 'PUT', '/api/creator/page/images?kind=' + kind, bytes, { 'content-type': type, ...extra });
  const shipHead = (head) => ship({ ...D(), head });

  r = await put(guest, 'avatar', png(512, 512), 'image/png');
  ok('訪客不能上傳圖片（401）', r.status === 401, r.status);
  r = await put(amy, 'avatar', png(512, 512), 'image/png');
  ok('不是創作者的會員不能上傳（403）', r.status === 403, r.status);
  r = await put(cara, 'avatar', png(512, 512), 'image/png', {});
  ok('沒有說是從哪裡送來的（沒有 Origin）：不收（403）', r.status === 403, [r.status, r.data]);
  r = await put(cara, 'avatar', png(512, 512), 'image/png', { origin: 'https://evil.example' });
  ok('別的網站送來的：不收（403）', r.status === 403, [r.status, r.data]);
  r = await put(cara, 'banner', png(512, 512), 'image/png');
  ok('沒有這一種圖片（400）', r.status === 400, [r.status, r.data]);
  for (const type of ['image/gif', 'image/svg+xml', 'application/octet-stream', 'text/html']) {
    r = await put(cara, 'avatar', png(512, 512), type);
    ok(`內容類型是 ${type}：不收（415）`, r.status === 415, [r.status, r.data]);
  }
  r = await put(cara, 'avatar', jpeg(512, 512), 'image/png');
  ok('說是 PNG、其實是 JPEG：不收（400）', r.status === 400 && r.data.error.includes('不是 PNG、JPEG、WebP 或 AVIF'), [r.status, r.data]);
  r = await put(cara, 'avatar', cat(str('GIF89a'), noise(500, 9)), 'image/png');
  ok('說是 PNG、其實是 GIF：不收（400）', r.status === 400, [r.status, r.data]);
  r = await put(cara, 'avatar', cat(str('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), 'image/png');
  ok('說是 PNG、其實是帶著程式的 SVG：不收（400）', r.status === 400, [r.status, r.data]);
  r = await put(cara, 'avatar', png(512, 512, { extra: [chunk('acTL', new Uint8Array(8))] }), 'image/png');
  ok('會動的 PNG 不收（400）', r.status === 400 && r.data.error.includes('不收會動的圖片'), [r.status, r.data]);
  r = await put(cara, 'cover', webp(1200, 300, { anim: true }), 'image/webp');
  ok('會動的 WebP 不收（400）', r.status === 400 && r.data.error.includes('不收會動的圖片'), [r.status, r.data]);
  r = await put(cara, 'cover', avif(1200, 300, { brand: 'avis' }), 'image/avif');
  ok('AVIF 動畫不收（400）', r.status === 400, [r.status, r.data]);
  r = await put(cara, 'avatar', png(512, 512, { fill: 1024 * 1024 + 10 }), 'image/png');
  ok('頭像超過 1 MB：不收（413），說明寫出上限', r.status === 413 && r.data.error.includes('頭像太大了，最多 1 MB'), [r.status, r.data]);
  r = await put(cara, 'cover', png(2560, 640, { fill: 3 * 1024 * 1024 + 10 }), 'image/png');
  ok('封面超過 3 MB：不收（413）', r.status === 413 && r.data.error.includes('封面太大了，最多 3 MB'), [r.status, r.data]);
  r = await put(cara, 'cover', png(9000, 100), 'image/png');
  ok('寬超過 8192：不收（400），說明寫出這張圖多大', r.status === 400 && r.data.error.includes('9000 × 100'), [r.status, r.data]);
  r = await put(cara, 'cover', jpeg(5000, 5000), 'image/jpeg');
  ok('長寬都沒超過，但總共超過 2000 萬像素（5000 × 5000）：不收（400）', r.status === 400 && r.data.error.includes('5000 × 5000'), [r.status, r.data]);
  r = await put(cara, 'cover', webp(1200, 300, { kind: 'XXXX' }), 'image/webp');
  ok('看不出大小的圖：不收（400）', r.status === 400 && r.data.error.includes('看不出這張圖的大小'), [r.status, r.data]);
  for (const [name, bytes, type] of [['JPEG', jpeg(800, 600, { exif: true }), 'image/jpeg'], ['PNG', png(800, 600, { extra: [chunk('eXIf', noise(20, 3))] }), 'image/png'], ['WebP', webp(800, 600, { exif: true }), 'image/webp'], ['AVIF', avif(800, 600, { exif: true }), 'image/avif']]) {
    r = await put(cara, 'cover', bytes, type);
    ok(`帶著相機資料（可能有拍攝地點）的 ${name}：不收（400）`, r.status === 400 && r.data.error.includes('相機或修圖軟體寫進去的資料'), [r.status, r.data]);
  }
  ok('這些都沒有留下任何圖片', same((await editor()).images, {}), (await editor()).images);

  const A1 = png(512, 512, { seed: 11 });
  r = await put(cara, 'avatar', A1, 'image/png');
  const av1 = r.data;
  ok('放一張頭像（PNG 512 × 512）：回傳代號、網址、寬高、大小', r.status === 200 && /^i[0-9a-f]{10}$/.test(av1.id) && av1.url === `/cimg/${cid}/${av1.id}.png` && av1.kind === 'avatar' && av1.w === 512 && av1.h === 512 && av1.bytes === A1.length, r.data);
  const C1 = jpeg(2560, 640, { seed: 12 });
  const cv1 = (await put(cara, 'cover', C1, 'image/jpeg')).data;
  ok('放一張封面（JPEG 2560 × 640）', cv1 && cv1.url === `/cimg/${cid}/${cv1.id}.jpg` && cv1.w === 2560 && cv1.h === 640, cv1);
  r = await put(cara, 'cover', webp(1600, 400), 'image/webp');
  const cvWebp = r.data;
  ok('WebP、AVIF 也收，寬高讀得出來', r.status === 200 && cvWebp.w === 1600 && cvWebp.h === 400 && (r = await put(cara, 'cover', avif(1280, 320), 'image/avif')).status === 200 && r.data.w === 1280 && r.data.h === 320, r.data);
  const cvAvif = r.data;
  r = await call(guest, 'GET', av1.url);
  ok('圖片誰都拿得到：內容一模一樣、種類正確、不讓瀏覽器亂猜種類、不會被當成網頁執行、可以記一年', r.status === 200 && same([...r.bytes], [...A1]) && r.headers.get('content-type') === 'image/png' && r.headers.get('x-content-type-options') === 'nosniff'
    && r.headers.get('content-security-policy') === "default-src 'none'; sandbox" && r.headers.get('cache-control') === 'public, max-age=31536000, immutable', [r.status, r.headers.get('content-type'), r.headers.get('cache-control')]);
  r = await call(guest, 'HEAD', cv1.url);
  ok('只問有沒有（HEAD）：有，帶著大小', r.status === 200 && r.headers.get('content-length') === String(C1.length), [r.status, r.headers.get('content-length')]);
  for (const bad of [`/cimg/${cid}/i0000000000.png`, `/cimg/${cid}/${av1.id}.jpg`, `/cimg/k0000000000/${av1.id}.png`, `/cimg/${cid}/${av1.id}`, `/cimg/${cid}/../${av1.id}.png`, `/cimg/${cid}`, '/cimg/']) {
    r = await call(guest, 'GET', bad);
    ok(`沒有這張圖的網址一律 404：${bad.replace(cid, '創作者').replace(av1.id, '圖片')}`, r.status === 404, r.status);
  }
  r = await call(guest, 'POST', av1.url, {});
  ok('圖片的網址只能讀（POST 是 405）', r.status === 405, r.status);
  e = await editor();
  ok('創作者後台讀得到自己放的圖（代號 → 網址、哪一種、寬高）', same(e.images[av1.id], { url: av1.url, kind: 'avatar', w: 512, h: 512 }) && e.images[cv1.id].kind === 'cover' && Object.keys(e.images).length === 4, e.images);

  /* ---------- 頭像與封面：草稿、發佈、換掉、拿掉 ---------- */
  ok('還沒發佈之前：觀眾看不到頭像與封面，片庫清單也沒有', (pub = await seen()).creator.avatar === null && pub.creator.cover === null && (await catalog(guest)).creators[0].avatar === undefined, pub.creator);
  r = await save({ ...D(), head: { avatar: cv1.id } }, (await editor()).seq);
  ok('拿封面的圖當頭像：存不進去（400，欄位 avatar）', r.status === 400 && r.data.field === 'avatar', r.data);
  r = await save({ ...D(), head: { avatar: 'i0000000000' } }, (await editor()).seq);
  ok('沒有這張圖的代號：存不進去（400，欄位 avatar）', r.status === 400 && r.data.field === 'avatar', r.data);
  r = await save({ ...D(), head: { cover: '../../etc/passwd' } }, (await editor()).seq);
  ok('圖片的代號亂填：存不進去（400，欄位 cover）', r.status === 400 && r.data.field === 'cover', r.data);
  const draftWas = JSON.stringify((await editor()).page);
  r = await save({ ...D(), head: { avatar: [av1.id] } }, (await editor()).seq);
  ok('代號包在陣列裡送來（轉成文字剛好長得像代號）：存不進去（400，欄位 avatar），草稿沒有被動到', r.status === 400 && r.data.field === 'avatar' && JSON.stringify((await editor()).page) === draftWas, [r.data, (await editor()).page.head]);
  // 另一位創作者（小丁）放的圖，卡拉不能拿來用
  const dan = await site.member('小丁', 'dan@example.com');
  await call(dan, 'POST', '/api/creator/apply', { name: '小丁的頻道' });
  const app2 = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const did = (await call(owner, 'POST', `/api/admin/club/apps/${app2.id}/approve`, {})).data.creatorId;
  const danPic = (await put(dan, 'avatar', png(256, 256, { seed: 21 }), 'image/png')).data;
  r = await save({ ...D(), head: { avatar: danPic.id } }, (await editor()).seq);
  ok('別的創作者放的圖：存不進去（400，欄位 avatar）', danPic && r.status === 400 && r.data.field === 'avatar', r.data);
  r = await save({ ...D(), head: { avatar: av1.id, cover: cv1.id } }, (await editor()).seq);
  ok('草稿用自己的頭像與封面：存得進去，算 2 處', r.status === 200 && r.data.changes === 2, r.data);
  ok('草稿而已：觀眾還是看不到', (await seen()).creator.avatar === null);
  r = await publish(r.data.seq);
  pub = await seen();
  ok('發佈：觀眾看得到頭像與封面的網址', r.status === 200 && pub.creator.avatar === av1.url && pub.creator.cover === cv1.url, pub.creator);
  ok('片庫清單的創作者也帶著頭像與封面', same([(await catalog(guest)).creators.find((x) => x.id === cid).avatar, (await catalog(guest)).creators.find((x) => x.id === cid).cover], [av1.url, cv1.url]));
  ok('發佈之後創作者後台讀到的：頭像與封面是那兩張圖的代號', same([r.data.head.avatar, r.data.head.cover], [av1.id, cv1.id]), r.data.head);
  ok('沒用到的兩張（WebP、AVIF 的封面）剛放不到一小時：先留著', (await call(guest, 'GET', cvWebp.url)).status === 200 && (await call(guest, 'GET', cvAvif.url)).status === 200);
  time.now += 2 * 3600 * 1000;
  r = await shipHead({ tagline: '過了兩小時再發佈一次' });
  ok('放超過一小時、沒有地方用到的圖：下一次發佈之後清掉（網址 404、後台也沒有了）；用著的照樣在', r.status === 200 && (await call(guest, 'GET', cvWebp.url)).status === 404 && (await call(guest, 'GET', cvAvif.url)).status === 404
    && (await call(guest, 'GET', av1.url)).status === 200 && (await call(guest, 'GET', cv1.url)).status === 200 && Object.keys((await editor()).images).sort().join() === [av1.id, cv1.id].sort().join(), Object.keys((await editor()).images));
  // 換一張頭像：舊的那張還在保留的版本裡，不會馬上清掉；那些版本都被擠掉之後才清
  const av2 = (await put(cara, 'avatar', png(512, 512, { seed: 31 }), 'image/png')).data;
  r = await shipHead({ avatar: av2.id });
  ok('換一張頭像、發佈：觀眾看到新的', r.status === 200 && (await seen()).creator.avatar === av2.url, (await seen()).creator.avatar);
  time.now += 2 * 3600 * 1000;
  await shipHead({ tagline: '換頭像之後第 1 次' });
  ok('舊的頭像還在保留的版本裡（可以還原）：先不清', (await call(guest, 'GET', av1.url)).status === 200);
  for (let i = 2; i <= 11; i++) await shipHead({ tagline: `換頭像之後第 ${i} 次` });
  ok('用到舊頭像的版本都被擠掉之後（只留 10 版）：舊的頭像清掉了；新的頭像與封面照樣在', (await call(guest, 'GET', av1.url)).status === 404 && (await call(guest, 'GET', av2.url)).status === 200 && (await call(guest, 'GET', cv1.url)).status === 200,
    [(await call(guest, 'GET', av1.url)).status, (await call(guest, 'GET', av2.url)).status]);
  r = await shipHead({ avatar: null });
  pub = await seen();
  ok('把頭像拿掉、發佈：觀眾看到的沒有頭像了，封面照舊', r.status === 200 && pub.creator.avatar === null && pub.creator.cover === cv1.url && (await catalog(guest)).creators.find((x) => x.id === cid).avatar === undefined, pub.creator);
  r = await shipHead({ avatar: av2.id });
  ok('再放回去（那張圖還在保留的版本裡）：可以', r.status === 200 && (await seen()).creator.avatar === av2.url, r.data);

  /* ---------- 業主拿掉一張圖 ---------- */
  r = await call(cara, 'GET', `/api/admin/club/creators/${cid}/page`);
  ok('創作者自己不能用業主的網址（看不到、也拿不掉）', (r.status === 401 || r.status === 403) && [401, 403].includes((await call(cara, 'DELETE', `/api/admin/club/creators/${cid}/page/images/${cv1.id}`, {})).status), r.status);
  r = await call(owner, 'GET', `/api/admin/club/creators/${cid}/page`);
  ok('業主看一位創作者的版面：第幾版、每一張圖在哪裡用到（頭像與封面是觀眾現在看得到的）', r.status === 200 && r.data.version === (await editor()).version && r.data.locked === false
    && same(r.data.images.map((x) => [x.id, x.kind, x.where, x.url]).sort(), [[av2.id, 'avatar', 'live', av2.url], [cv1.id, 'cover', 'live', cv1.url]].sort()), r.data);
  await save({ ...D(), head: { tagline: '草稿裡還用著封面', cover: cv1.id } }, (await editor()).seq);
  r = await call(owner, 'DELETE', `/api/admin/club/creators/${cid}/page/images/${cv1.id}`, {});
  ok('業主拿掉封面：回傳的清單裡沒有它了', r.status === 200 && same(r.data.images.map((x) => x.id), [av2.id]), r.data);
  pub = await seen();
  ok('觀眾看到的封面沒了、頭像照舊；片庫清單也沒有封面', pub.creator.cover === null && pub.creator.avatar === av2.url && (await catalog(guest)).creators.find((x) => x.id === cid).cover === undefined, pub.creator);
  ok('那張圖的網址也拿不到了（404）', (await call(guest, 'GET', cv1.url)).status === 404);
  const gone = await site.db.prepare('SELECT removed_at, removed_by, purged_at FROM creator_images WHERE id = ?').bind(cv1.id).first();
  ok('資料庫記著是誰、什麼時候拿掉的，檔案已經刪了', gone && !!gone.removed_at && !!gone.removed_by && !!gone.purged_at, gone);
  e = await editor();
  ok('創作者後台：圖片清單裡沒有它；草稿裡指著它的那一項不算數（其他改的還在）', e.images[cv1.id] === undefined && e.page.head.cover === undefined && e.page.head.tagline === '草稿裡還用著封面' && e.head.cover === null, e.page.head);
  r = await publish(e.seq);
  ok('這份草稿照樣可以發佈（封面就是沒有）', r.status === 200 && (await seen()).creator.cover === null && (await seen()).creator.tagline === '草稿裡還用著封面', r.data);
  r = await save({ ...D(), head: { cover: cv1.id } }, (await editor()).seq);
  ok('被拿掉的圖不能再放回去（400，欄位 cover）', r.status === 400 && r.data.field === 'cover', r.data);
  r = await call(owner, 'DELETE', `/api/admin/club/creators/${cid}/page/images/${cv1.id}`, {});
  ok('已經拿掉的再拿一次：沒有這張圖（404）', r.status === 404, r.status);
  r = await call(owner, 'DELETE', `/api/admin/club/creators/${did}/page/images/${av2.id}`, {});
  ok('用別的創作者的網址拿不掉這張圖（404），圖還在', r.status === 404 && (await call(guest, 'GET', av2.url)).status === 200, r.status);
  r = await call(owner, 'GET', '/api/admin/club/creators/k0000000000/page');
  ok('沒有這位創作者（404）', r.status === 404, r.status);

  /* ---------- 上傳：被鎖住、放太多 ---------- */
  await site.db.prepare("UPDATE creator_pages SET locked = 1, lock_note = '先停一下' WHERE creator_id = ?").bind(cid).run();
  r = await put(cara, 'avatar', png(512, 512, { seed: 41 }), 'image/png');
  ok('版面被業主鎖住：不能上傳（423，帶業主的說明）', r.status === 423 && r.data.code === 'locked' && r.data.note === '先停一下', r.data);
  await site.db.prepare("UPDATE creator_pages SET locked = 0, lock_note = '' WHERE creator_id = ?").bind(cid).run();
  for (let i = 0; i < 199; i++) await site.db.prepare("INSERT INTO creator_images (id, creator_id, kind, ext, bytes, w, h, created_at) VALUES (?, ?, 'pic', 'png', 1000, 10, 10, ?)").bind('i' + String(i).padStart(10, 'f'), cid, new Date(time.now).toISOString()).run();
  r = await put(cara, 'avatar', png(512, 512, { seed: 42 }), 'image/png');
  ok('已經有 200 張圖：不能再放（409，code full）', r.status === 409 && r.data.code === 'full', [r.status, r.data]);
  await site.db.prepare("DELETE FROM creator_images WHERE creator_id = ? AND kind = 'pic'").bind(cid).run();
  r = await put(cara, 'avatar', png(512, 512, { seed: 43 }), 'image/png');
  ok('清掉之後又可以放了', r.status === 200, [r.status, r.data]);

  /* ---------- 區塊（查核點 3）：十一種區塊存、讀、發佈；影片與圖片只能用自己的 ---------- */
  await site.upload('旅行/旅行_S01_E01.mp4', 'page-video-1');
  await site.upload('旅行/旅行_S01_E02.mp4', 'page-video-2');
  await site.upload('城市/城市_S01_E01.mp4', 'page-video-3');
  await site.upload('城市/城市_S01_E02.mp4', 'page-video-4');
  const [va, vb, vc, vd] = await site.publishAll();
  for (const v of [va, vb]) await call(owner, 'PATCH', '/api/admin/club/videos/' + v.id, { creatorId: cid, visibility: 'public' });
  await call(owner, 'PATCH', '/api/admin/club/videos/' + vc.id, { creatorId: did, visibility: 'public' });   // vc 是小丁的；vd 不屬於任何創作者
  const pic1 = (await put(cara, 'pic', png(1200, 900, { seed: 51 }), 'image/png')).data, pic2 = (await put(cara, 'pic', png(800, 600, { seed: 52 }), 'image/png')).data;
  const danPic2 = (await put(dan, 'pic', png(640, 480, { seed: 53 }), 'image/png')).data;
  ok('（準備：卡拉有兩支影片、兩張圖片區塊用的圖；小丁有一支影片、一張圖）', /^[0-9a-f]{12}$/.test(va.id) && pic1.kind === 'pic' && pic1.w === 1200 && danPic2.kind === 'pic', [va, pic1]);
  const extra = (blocks, cols = [2, 1]) => ({ ...D(), rows: [...D().rows, { id: 'rextra1', cols, cells: [blocks, ...cols.slice(1).map(() => [])] }] });
  const all11 = [
    { id: 'btext01', type: 'text', title: '這個月在北海道', body: '11 月都在 **道東**。\n- 釧路\n- 阿寒\n[行程](https://example.com/trip)' },
    { id: 'bpics01', type: 'pics', items: [{ img: pic1.id, caption: '釧路港', url: 'https://example.com/port' }, { img: pic2.id }] },
    { id: 'bpick01', type: 'picks', videos: [vb.id, va.id] },
    { id: 'bvid001', type: 'video', video: va.id },
    { id: 'bbtn001', type: 'button', label: '加入 Discord', url: 'https://discord.gg/abc' },
    { id: 'bspace1', type: 'space', size: 'l' },
    { id: 'bline01', type: 'line' },
    { id: 'bvideo9', type: 'videos', order: 'old' },
  ];
  const rich = extra(all11);
  r = await save(rich, (await editor()).seq);
  e = await editor();
  ok('介紹、我的等級、方案、影片之外，再加八個不同的區塊：存得進草稿，讀回來每一種的欄位都在', r.status === 200 && same(e.page.rows.at(-1), rich.rows.at(-1)) && same(e.page.rows.slice(0, 3), D().rows), [r.data, e.page.rows.at(-1)]);
  ok('創作者後台拿得到圖片區塊那兩張圖的網址與寬高', same(e.images[pic1.id], { url: pic1.url, kind: 'pic', w: 1200, h: 900 }) && e.images[pic2.id].kind === 'pic', e.images[pic1.id]);
  ok('還沒發佈：觀眾看到的版面沒有這些區塊', !(await seen()).page.rows.some((x) => x.id === 'rextra1'));
  r = await publish(e.seq);
  pub = await seen();
  ok('發佈：觀眾拿到的版面有這一列（兩欄 2:1），每一種區塊的欄位都在', r.status === 200 && same(pub.page.rows.at(-1), rich.rows.at(-1)), [r.data, pub.page.rows.at(-1)]);
  ok('觀眾拿到圖片區塊那兩張圖的網址（只有圖片區塊的，頭像封面不在這裡），誰都拿得到', same(pub.page.images, { [pic1.id]: pic1.url, [pic2.id]: pic2.url }) && (await call(guest, 'GET', pic1.url)).status === 200, pub.page.images);
  ok('觀眾拿到的版面裡沒有草稿用的東西（序號、規則、全部的圖片清單）', pub.page.seq === undefined && pub.page.rules === undefined && pub.seq === undefined && pub.images === undefined);
  r = await call(owner, 'GET', `/api/admin/club/creators/${cid}/page`);
  ok('業主看圖片清單：圖片區塊的那兩張寫「頁面上正在用」', r.data.images.filter((x) => x.kind === 'pic').length === 2 && r.data.images.filter((x) => x.kind === 'pic').every((x) => x.where === 'live'), r.data.images.map((x) => [x.kind, x.where]));

  // 別人的、不存在的影片與圖片放不進來
  const tryBlock = async (b) => { const s = await save(extra([b]), (await editor()).seq); return { status: s.status, field: s.data.field, block: s.data.block, error: s.data.error }; };
  r = await tryBlock({ id: 'bpick01', type: 'picks', videos: [va.id, vc.id] });
  ok('精選影片裡放別的創作者的影片：存不進去（400），說是哪一塊', r.status === 400 && r.field === 'rows' && r.block === 'bpick01' && r.error === '「精選影片」區塊：只能放你自己的影片。', r);
  r = await tryBlock({ id: 'bvid001', type: 'video', video: vc.id });
  ok('單支影片挑別的創作者的影片：存不進去', r.status === 400 && r.block === 'bvid001' && r.error === '「單支影片」區塊：只能放你自己的影片。', r);
  r = await tryBlock({ id: 'bvid001', type: 'video', video: vd.id });
  ok('不屬於任何創作者的影片：存不進去', r.status === 400 && r.block === 'bvid001', r);
  r = await tryBlock({ id: 'bpick01', type: 'picks', videos: ['0123456789ab'] });
  ok('不存在的影片：存不進去', r.status === 400 && r.block === 'bpick01', r);
  r = await tryBlock({ id: 'bpics01', type: 'pics', items: [{ img: pic1.id }, { img: danPic2.id }] });
  ok('圖片區塊裡放別的創作者的圖：存不進去（400），說是哪一塊', r.status === 400 && r.field === 'rows' && r.block === 'bpics01' && r.error.startsWith('「圖片」區塊：有一張圖不見了'), r);
  r = await tryBlock({ id: 'bpics01', type: 'pics', items: [{ img: av2.id }] });
  ok('拿頭像的圖放進圖片區塊：存不進去（種類不對）', r.status === 400 && r.block === 'bpics01', r);
  r = await tryBlock({ id: 'bpics01', type: 'pics', items: [{ img: 'i0000000000' }] });
  ok('不存在的圖：存不進去', r.status === 400 && r.block === 'bpics01', r);
  r = await save({ ...D(), head: { avatar: pic1.id } }, (await editor()).seq);
  ok('拿圖片區塊的圖當頭像：存不進去（欄位 avatar）', r.status === 400 && r.data.field === 'avatar', r.data);
  ok('上面那些都沒有動到草稿與發佈的版面', (await editor()).hasDraft === false && same((await seen()).page.rows.at(-1), rich.rows.at(-1)));
  r = await tryBlock({ id: 'btext01', type: 'text', title: '<img src=x onerror=alert(1)>', body: '<script>alert(1)</script>' });
  ok('文字區塊裡寫 HTML：照原樣當成文字存（畫的時候才轉成安全的字），不會被拒絕也不會被偷改', r.status === 200 && (await editor()).page.rows.at(-1).cells[0][0].body === '<script>alert(1)</script>', r);
  r = await tryBlock({ id: 'bbtn001', type: 'button', label: '點我', url: 'javascript:alert(1)' });
  ok('按鈕的連結寫 javascript:：存不進去，說是哪一塊', r.status === 400 && r.block === 'bbtn001' && r.error === '「按鈕」區塊：連結要是 http:// 或 https:// 開頭的完整網址。', r);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page, links: false } } });
  r = await tryBlock({ id: 'bbtn001', type: 'button', label: '點我', url: 'https://example.com' });
  ok('業主關掉站外連結：有連結的按鈕存不進去', r.status === 400 && r.block === 'bbtn001' && r.error === '「按鈕」區塊：這個網站目前不開放放站外連結。', r);
  await call(owner, 'PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page } } });

  // 存好之後，影片被業主改給別人、圖被業主拿掉：草稿與觀眾看到的都不再有它
  r = await save(rich, (await editor()).seq);
  ok('（準備：再存一份和發佈的一樣、但多改一句話的草稿）', r.status === 200 && (await save({ ...rich, head: { tagline: '有區塊的草稿' } }, r.data.seq)).status === 200);
  await call(owner, 'PATCH', '/api/admin/club/videos/' + vb.id, { creatorId: did, visibility: 'public' });
  e = await editor();
  let last = e.page.rows.at(-1).cells[0];
  ok('影片被業主改給別的創作者之後：草稿裡精選影片只剩自己的那一支', same(last.find((b) => b.id === 'bpick01').videos, [va.id]) && last.find((b) => b.id === 'bvid001').video === va.id, last.find((b) => b.id === 'bpick01'));
  pub = await seen();
  ok('觀眾看到的（還沒重新發佈）也一樣：別人的影片不會出現在這一頁', same(pub.page.rows.at(-1).cells[0].find((b) => b.id === 'bpick01').videos, [va.id]), pub.page.rows.at(-1).cells[0].find((b) => b.id === 'bpick01'));
  await call(owner, 'PATCH', '/api/admin/club/videos/' + va.id, { creatorId: did, visibility: 'public' });
  e = await editor();
  last = e.page.rows.at(-1).cells[0];
  ok('連單支影片挑的那一支也被改給別人：那一塊變成「還沒挑」，精選影片是空的', !('video' in last.find((b) => b.id === 'bvid001')) && same(last.find((b) => b.id === 'bpick01').videos, []), last.find((b) => b.id === 'bvid001'));
  r = await call(owner, 'DELETE', `/api/admin/club/creators/${cid}/page/images/${pic1.id}`, {});
  pub = await seen();
  ok('業主拿掉圖片區塊的一張圖：觀眾拿到的網址清單裡沒有它了，檔案也拿不到', r.status === 200 && same(pub.page.images, { [pic2.id]: pic2.url }) && (await call(guest, 'GET', pic1.url)).status === 404, pub.page.images);
  e = await editor();
  ok('草稿裡那一塊只剩另一張；這份草稿照樣可以發佈', same(e.page.rows.at(-1).cells[0].find((b) => b.id === 'bpics01').items, [{ img: pic2.id }]) && (await publish(e.seq)).status === 200 && same((await seen()).page.rows.at(-1).cells[0].find((b) => b.id === 'bpics01').items, [{ img: pic2.id }]), e.page.rows.at(-1).cells[0].find((b) => b.id === 'bpics01'));
  // 圖片區塊的圖也照「沒用到、放超過一小時就清掉」的規矩
  const spare = (await put(cara, 'pic', png(300, 300, { seed: 61 }), 'image/png')).data;
  time.now += 2 * 60 * 60 * 1000;
  r = await ship({ ...rich, rows: rich.rows.slice(0, 3), head: { tagline: '把那一列整個拿掉' } });
  ok('過了兩小時再發佈：沒有地方用到的那一張清掉了；之前的版本還用著的那一張留著', r.status === 200 && (await call(guest, 'GET', spare.url)).status === 404 && (await call(guest, 'GET', pic2.url)).status === 200, [(await call(guest, 'GET', spare.url)).status, (await call(guest, 'GET', pic2.url)).status]);

  /* ---------- 顏色（查核點 4）：三個顏色、區塊的底色、對比不夠不能存、業主關掉自訂顏色 ---------- */
  const SEA = { bg: '#0f1b2b', ink: '#f3efe6', accent: '#e8b86d' };
  const PAPER = { bg: '#f6f1e7', ink: '#1f1b16', accent: '#a8431f' };
  const inList = async (who = guest) => (await catalog(who)).creators.find((x) => x.id === cid);
  const blockOf = (p, id) => p.rows.flatMap((x) => x.cells.flat()).find((b) => b.id === id);
  const setRules = (page) => call(owner, 'PUT', '/api/admin/club/rules', { rules: { page: { ...DEFAULT_RULES.page, ...page } } });
  pub = await seen();
  ok('還沒挑顏色：觀眾拿到的版面沒有顏色，片庫清單裡也沒有', pub.page.theme === null && (await inList()).theme === undefined, [pub.page.theme, await inList()]);
  r = await save({ ...D(), theme: { bg: '#0F1B2B', ink: '#F3EFE6', accent: '#E8B86D', font: 'serif' } }, (await editor()).seq);
  e = await editor();
  ok('存三個顏色：存得進草稿（大寫轉成小寫、多的欄位不留），算 1 處還沒發佈', r.status === 200 && same(e.page.theme, SEA) && r.data.changes === 1 && e.changes === 1, [r.data, e.page.theme]);
  ok('還沒發佈：觀眾拿到的版面、片庫清單都還沒有顏色', (await seen()).page.theme === null && (await inList()).theme === undefined);
  r = await publish(e.seq);
  pub = await seen();
  ok('發佈：觀眾拿到的版面有這三個顏色', r.status === 200 && same(pub.page.theme, SEA), [r.data, pub.page.theme]);
  ok('片庫清單裡這位創作者也帶著三個顏色（頁面一開始就用對的顏色畫）；別的創作者沒有', same((await inList()).theme, SEA) && (await catalog(guest)).creators.filter((x) => x.id !== cid).every((x) => x.theme === undefined), await inList());
  ok('發佈之後創作者後台：發佈的那一份有顏色、沒有還沒發佈的修改', same((e = await editor()).live.theme, SEA) && e.changes === 0 && e.hasDraft === false && e.rules.colors === true, [e.live.theme, e.changes]);
  // 對比不夠、格式不對的存不進去
  const tryTheme = async (theme) => { const s = await save({ ...D(), theme }, (await editor()).seq); return { status: s.status, field: s.data.field, error: s.data.error }; };
  r = await tryTheme({ bg: '#ffffff', ink: '#777777', accent: '#000000' });
  ok('文字和背景的對比差一點（4.48）：存不進去（400），指到顏色那一欄，說「字會看不清楚」', r.status === 400 && r.field === 'theme' && r.error.startsWith('字會看不清楚'), r);
  r = await tryTheme({ bg: '#ffffff', ink: '#767676', accent: '#000000' });
  ok('對比剛好過（4.54）：存得進去', r.status === 200, r);
  r = await tryTheme({ bg: '#101010', ink: '#151515', accent: '#ffffff' });
  ok('深色的字配深色的底：存不進去', r.status === 400 && r.field === 'theme', r);
  r = await tryTheme({ bg: '#000000', ink: '#ffffff', accent: '#333333' });
  ok('強調色和背景太接近：存不進去，說按鈕會看不出來', r.status === 400 && r.field === 'theme' && r.error.startsWith('強調色和背景太接近'), r);
  for (const [name, theme] of [['少一個顏色', { bg: '#000000', ink: '#ffffff' }], ['寫成 #fff', { bg: '#000', ink: '#fff', accent: '#fff' }], ['是陣列', ['#000000', '#ffffff', '#ffffff']], ['是文字', 'dark'], ['夾帶樣式', { bg: '#000000;background:url(https://example.com/x)', ink: '#ffffff', accent: '#ffffff' }]]) {
    r = await tryTheme(theme);
    ok(`顏色的格式不對（${name}）：存不進去`, r.status === 400 && r.field === 'theme' && r.error === '顏色的格式不對。', r);
  }
  ok('存不進去的那幾次沒有動到草稿（還是剛剛對比剛好過的那一份），觀眾看到的顏色也沒變', same((await editor()).page.theme, { bg: '#ffffff', ink: '#767676', accent: '#000000' }) && same((await seen()).page.theme, SEA), (await editor()).page.theme);
  // 區塊的底色
  const tinted = (bg, type = 'text') => ({ ...extra([{ id: 'btext01', type, ...(type === 'text' ? { title: '標題', body: '內文' } : {}), bg }], [1]), theme: SEA });
  r = await save(tinted('soft'), (await editor()).seq);
  ok('區塊設「淡淡的一層」底色：存得進去，讀回來還在', r.status === 200 && blockOf((await editor()).page, 'btext01').bg === 'soft', r.data);
  r = await save(tinted('#1B2C44'), (await editor()).seq);
  ok('區塊設自己挑的底色：存得進去（大寫轉成小寫）', r.status === 200 && blockOf((await editor()).page, 'btext01').bg === '#1b2c44', r.data);
  for (const bg of ['red', '#fff', 'url(x)', '#1b2c44;position:fixed', ['#1b2c44']]) {
    r = await save(tinted(bg), (await editor()).seq);
    ok(`區塊底色不收 ${JSON.stringify(bg)}：存不進去，說是哪一塊`, r.status === 400 && r.data.field === 'rows' && r.data.block === 'btext01' && r.data.error === '「文字」區塊：底色不對。', r.data);
  }
  r = await save(tinted('soft', 'space'), (await editor()).seq);
  ok('留白沒有底色：送來也不留', r.status === 200 && !('bg' in blockOf((await editor()).page, 'btext01')), blockOf((await editor()).page, 'btext01'));
  r = await ship(tinted('flip'));
  pub = await seen();
  ok('發佈有底色的區塊：觀眾拿到的那一塊帶著底色', r.status === 200 && blockOf(pub.page, 'btext01').bg === 'flip' && same(pub.page.theme, SEA), blockOf(pub.page, 'btext01'));
  // 業主關掉「可以自訂顏色」
  r = await setRules({ colors: false });
  pub = await seen();
  ok('業主關掉自訂顏色：觀眾拿到的版面馬上沒有顏色、區塊也沒有底色，片庫清單裡也沒有', r.status === 200 && pub.page.theme === null && !('bg' in blockOf(pub.page, 'btext01')) && (await inList()).theme === undefined, [pub.page.theme, blockOf(pub.page, 'btext01'), await inList()]);
  e = await editor();
  ok('創作者後台拿到的也沒有顏色（編輯的、發佈的兩份都是），不會多出「還沒發佈的修改」，規則寫著不開放', e.page.theme === null && e.live.theme === null && !('bg' in blockOf(e.page, 'btext01')) && e.changes === 0 && e.rules.colors === false, [e.page.theme, e.changes, e.rules]);
  r = await save({ ...tinted('soft'), head: { tagline: '關掉顏色之後改的' } }, e.seq);
  e = await editor();
  ok('這時候送來的顏色不算數（不當成錯誤，創作者照樣可以存別的東西）：草稿裡沒有顏色與底色，只算一句話那 1 處', r.status === 200 && r.data.changes === 1 && e.page.theme === null && !('bg' in blockOf(e.page, 'btext01')), [r.data, e.page.theme]);
  r = await save({ ...tinted('nope'), theme: { bg: '#ffffff', ink: '#ffffff', accent: 'x' } }, e.seq);
  ok('連對比不夠、格式不對的顏色也只是不留', r.status === 200, r.data);
  await setRules({ colors: true });
  pub = await seen();
  ok('業主再打開：還沒重新發佈的頁面，顏色與底色回來了（資料庫裡原本存著的沒有被動到）', same(pub.page.theme, SEA) && blockOf(pub.page, 'btext01').bg === 'flip' && same((await inList()).theme, SEA), [pub.page.theme, blockOf(pub.page, 'btext01')]);
  // 先存一份有顏色的草稿，業主才關掉：發佈的時候照現在的規則，發佈出去的那一份沒有顏色
  r = await save({ ...tinted('tint'), theme: PAPER }, (await editor()).seq);
  ok('（準備：顏色開著的時候存一份淺色的草稿）', r.status === 200 && same((await editor()).page.theme, PAPER));
  await setRules({ colors: false });
  r = await publish((await editor()).seq);
  await setRules({ colors: true });
  pub = await seen();
  ok('顏色關著的時候發佈：發佈出去的那一份沒有顏色與底色，之後業主再打開也不會冒出來', r.status === 200 && pub.page.theme === null && !('bg' in blockOf(pub.page, 'btext01')) && (await inList()).theme === undefined, [r.status, pub.page.theme, await inList()]);
  // 換成淺色、再換回網站原本的顏色
  r = await ship({ ...tinted('soft'), theme: PAPER });
  ok('換成淺色的一組再發佈：觀眾與片庫清單拿到的都是新的顏色', r.status === 200 && same((await seen()).page.theme, PAPER) && same((await inList()).theme, PAPER), (await seen()).page.theme);
  r = await ship({ ...tinted('soft'), theme: null });
  pub = await seen();
  ok('用回網站原本的顏色再發佈：三個顏色沒有了，區塊的底色留著（照網站原本的顏色算）', r.status === 200 && pub.page.theme === null && blockOf(pub.page, 'btext01').bg === 'soft' && (await inList()).theme === undefined, [pub.page.theme, await inList()]);
  r = await ship({ ...D(), head: { tagline: '把顏色那一列拿掉' } });
  ok('（收尾：回到沒有顏色、沒有多的那一列）', r.status === 200 && (await seen()).page.rows.length === 3);

  /* ---------- 預覽、放棄草稿、之前的版本（查核點 5） ---------- */
  const preview = async (who, query = 'preview=1') => (await call(who, 'GET', `/api/creators/${cid}?${query}`)).data;
  const drop = (who, seq) => call(who, 'DELETE', '/api/creator/page/draft', seq === undefined ? {} : { seq });
  const restore = (who, version, seq) => call(who, 'POST', '/api/creator/page/restore', { version, seq });
  const lockPage = (on, note = '') => site.db.prepare('UPDATE creator_pages SET locked = ?, lock_note = ? WHERE creator_id = ?').bind(on ? 1 : 0, note, cid).run();
  // 準備：發佈一份「甲」（有頭像、一個連結），再存一份還沒發佈的草稿「乙」（名稱、一句話、介紹、頭像都換了，多兩個區塊，換了顏色）
  const avA = (await put(cara, 'avatar', png(512, 512, { seed: 71 }), 'image/png')).data;
  r = await ship({ ...D(), head: { name: '卡拉甲', tagline: '甲的一句話', about: '甲的介紹', avatar: avA.id }, links: [IG] });
  const verA = (await editor()).version;
  const avB = (await put(cara, 'avatar', png(512, 512, { seed: 72 }), 'image/png')).data;
  const picB = (await put(cara, 'pic', png(640, 480, { seed: 73 }), 'image/png')).data;
  const pageB = { ...extra([{ id: 'btext01', type: 'text', title: '乙的標題', body: '乙的內文' }, { id: 'bpics01', type: 'pics', items: [{ img: picB.id }] }], [1]), head: { name: '卡拉乙', tagline: '乙的一句話', about: '乙的介紹', avatar: avB.id }, links: [], theme: SEA };
  const savedB = await save(pageB, (await editor()).seq);
  ok('（準備：發佈一份「甲」，再存一份還沒發佈的草稿「乙」）', r.status === 200 && savedB.status === 200 && (await seen()).creator.name === '卡拉甲' && (await editor()).hasDraft, [r.status, savedB.data]);

  // 預覽：只有創作者本人拿得到草稿
  let pv = await preview(cara);
  ok('創作者本人加 ?preview=1：拿到草稿發佈之後的樣子——名稱、一句話、介紹、頭像是草稿的，版面有草稿多的區塊與顏色；並標明這是預覽、有還沒發佈的草稿',
    same(pv.preview, { draft: true }) && pv.creator.name === '卡拉乙' && pv.creator.tagline === '乙的一句話' && pv.creator.about === '乙的介紹' && pv.creator.avatar === avB.url && same(pv.page.theme, SEA) && same(pv.page.links, []) && blockOf(pv.page, 'btext01').title === '乙的標題', [pv.preview, pv.creator, pv.page && pv.page.theme]);
  ok('預覽拿到的版面和觀眾拿到的是同一種樣子：圖片區塊的圖帶著網址，沒有草稿才有的東西（序號、規則、改過哪幾項）', same(pv.page.images, { [picB.id]: picB.url }) && pv.page.head === undefined && pv.page.seq === undefined && pv.page.rules === undefined && pv.page.version === verA && pv.seq === undefined, Object.keys(pv.page));
  for (const [name, who] of [['訪客', guest], ['別的會員', amy], ['別的創作者', dan], ['業主', owner]]) {
    const x = await preview(who);
    ok(`${name}加 ?preview=1：沒有用，拿到的還是發佈的那一份，裡面沒有草稿的任何東西`, x.preview === undefined && x.creator.name === '卡拉甲' && x.creator.tagline === '甲的一句話' && x.creator.avatar === avA.url && x.page.theme === null && !JSON.stringify(x).includes('乙') && !JSON.stringify(x).includes(avB.id) && !JSON.stringify(x).includes(picB.id), x.creator);
  }
  const mineNow = await seen(cara);
  ok('本人不加這個參數：照樣是發佈的那一份', mineNow.preview === undefined && mineNow.creator.name === '卡拉甲' && !JSON.stringify(mineNow).includes('乙'), mineNow.creator);
  for (const q of ['preview=true', 'preview=0', 'preview=', 'Preview=1', 'draft=1']) {
    const x = await preview(cara, q);
    ok(`本人把參數寫成 ?${q}：不算預覽，拿到的是發佈的那一份`, x.preview === undefined && x.creator.name === '卡拉甲', [x.preview, x.creator.name]);
  }

  // 放棄草稿
  e = await editor();
  ok('創作者後台列出之前發佈的版本：新的在前、最多 10 個、標出觀眾現在看到的那一版、每一版有發佈的時間', e.versions.length === 10 && e.versions[0].version === e.version && e.versions[0].live === true && e.versions.slice(1).every((v) => v.live === false) && e.versions.every((v, i) => i === 0 || v.version === e.versions[i - 1].version - 1) && e.versions.every((v) => /^\d{4}-\d\d-\d\dT/.test(v.at)), e.versions);
  r = await drop(guest, e.seq);
  ok('訪客不能放棄別人的草稿（401）', r.status === 401, r.status);
  r = await drop(amy, e.seq);
  ok('不是創作者的會員不能（403）', r.status === 403, r.status);
  r = await drop(cara, e.seq - 1);
  ok('序號不對（別的分頁改過）：不放棄，回 409 與現在的序號', r.status === 409 && r.data.code === 'stale' && r.data.seq === e.seq && (await editor()).hasDraft, r.data);
  r = await drop(cara);
  ok('沒帶序號：不放棄（409）', r.status === 409 && (await editor()).hasDraft, r.data);
  await lockPage(true, '先不要改');
  r = await drop(cara, e.seq);
  ok('被業主鎖住：不能放棄草稿（423，帶業主的說明）', r.status === 423 && r.data.code === 'locked' && r.data.note === '先不要改' && (await editor()).hasDraft, r.data);
  await lockPage(false);
  time.now += 2 * 60 * 60 * 1000;
  r = await drop(cara, e.seq);
  ok('放棄草稿：草稿沒了，編輯的那一份回到發佈的「甲」，序號加 1，沒有還沒發佈的修改', r.status === 200 && r.data.hasDraft === false && r.data.seq === e.seq + 1 && r.data.changes === 0 && r.data.head.name === '卡拉甲' && r.data.page.head === undefined && same(r.data.page.links, [IG]) && r.data.page.theme === null && r.data.version === verA, r.data);
  ok('觀眾看到的沒有變', (await seen()).creator.name === '卡拉甲' && (await seen()).creator.avatar === avA.url);
  pv = await preview(cara);
  ok('這時候預覽：標明「沒有還沒發佈的草稿」，內容就是發佈的那一份', same(pv.preview, { draft: false }) && pv.creator.name === '卡拉甲' && pv.creator.avatar === avA.url && pv.page.theme === null, [pv.preview, pv.creator]);
  ok('只有那份草稿用到的圖（放了超過一小時）跟著清掉：檔案拿不到了，後台的圖片清單裡也沒有；發佈的那一份用的頭像還在', (await call(guest, 'GET', avB.url)).status === 404 && (await call(guest, 'GET', picB.url)).status === 404 && (await editor()).images[avB.id] === undefined && (await call(guest, 'GET', avA.url)).status === 200, [(await call(guest, 'GET', avB.url)).status, (await call(guest, 'GET', picB.url)).status]);
  r = await drop(cara, (await editor()).seq);
  ok('沒有草稿的時候再按一次放棄：沒有事（不是錯誤），序號不變', r.status === 200 && r.data.hasDraft === false && r.data.seq === e.seq + 1, r.data);

  // 之前的版本：放回草稿
  r = await ship({ ...D(), head: { name: '卡拉丙', tagline: '', about: '丙的介紹', avatar: null }, links: [], theme: PAPER });
  e = await editor();
  const verC = e.version;
  ok('再發佈一份「丙」（沒有頭像、沒有連結、淺色）：版本清單裡丙是觀眾現在看到的，甲排在它後面', r.status === 200 && verC === verA + 1 && e.versions[0].version === verC && e.versions[0].live && e.versions[1].version === verA && !e.versions[1].live && (await seen()).creator.name === '卡拉丙', e.versions.slice(0, 3));
  r = await restore(cara, verA, e.seq);
  let d = r.data;
  ok('把「甲」那一版放回草稿：變成草稿（不是直接發佈），序號加 1；名稱、一句話、介紹、頭像、連結是甲的，顏色回到沒有', r.status === 200 && d.hasDraft && d.seq === e.seq + 1 && d.version === verC && d.changes > 0
    && d.page.head.name === '卡拉甲' && d.page.head.tagline === '甲的一句話' && d.page.head.about === '甲的介紹' && d.page.head.avatar === avA.id && same(d.page.links, [IG]) && d.page.theme === null, d.page);
  pub = await seen();
  ok('觀眾看到的還是「丙」', pub.creator.name === '卡拉丙' && pub.creator.avatar === null && same(pub.page.theme, PAPER), pub.creator);
  pv = await preview(cara);
  ok('預覽看到的是「甲」', same(pv.preview, { draft: true }) && pv.creator.name === '卡拉甲' && pv.creator.avatar === avA.url && pv.page.theme === null, pv.creator);
  r = await publish(d.seq);
  pub = await seen();
  ok('按發佈之後觀眾看到「甲」：名稱、一句話、頭像、連結都回來了；算一個新的版本', r.status === 200 && pub.creator.name === '卡拉甲' && pub.creator.tagline === '甲的一句話' && pub.creator.avatar === avA.url && same(pub.page.links, [IG]) && pub.page.theme === null && (await editor()).version === verC + 1, pub.creator);
  e = await editor();
  r = await restore(cara, verA, e.seq);
  ok('放回一版和現在一模一樣的：草稿裡不記名稱這些（沒改的不放），算 0 處還沒發佈', r.status === 200 && r.data.hasDraft && r.data.page.head === undefined && r.data.changes === 0, [r.data.page.head, r.data.changes]);
  r = await save({ ...D(), head: { tagline: '改到一半的草稿' } }, r.data.seq);
  r = await restore(cara, verC, r.data.seq);
  ok('有草稿的時候放回另一版：原本的草稿被蓋掉，換成那一版（丙：沒有頭像、沒有一句話、淺色）', r.status === 200 && r.data.page.head.name === '卡拉丙' && r.data.page.head.avatar === null && r.data.page.head.tagline === '' && same(r.data.page.theme, PAPER), r.data.page);
  e = await editor();
  r = await restore(cara, 99999, e.seq);
  ok('沒有這個版本（太舊、被清掉了，或亂寫的號碼）：404', r.status === 404 && r.data.code === 'gone' && r.data.error === '找不到這個版本（只保留最近 10 次發佈）。', r.data);
  ok('版本寫成不是數字的：404', (await restore(cara, 'abc', e.seq)).status === 404 && (await restore(cara, undefined, e.seq)).status === 404 && (await restore(cara, 1.5, e.seq)).status === 404);
  r = await restore(cara, verA, e.seq - 1);
  ok('序號不對：不放回（409），草稿還是剛剛那一份', r.status === 409 && r.data.code === 'stale' && (await editor()).page.head.name === '卡拉丙', r.data);
  ok('訪客（401）、不是創作者的會員（403）不能用；別的創作者拿自己的帳號來要卡拉的版本號碼，要不到（404）', (await restore(guest, verA, e.seq)).status === 401 && (await restore(amy, verA, e.seq)).status === 403 && (await restore(dan, verA, 0)).status === 404, [(await restore(guest, verA, e.seq)).status, (await restore(amy, verA, e.seq)).status, (await restore(dan, verA, 0)).status]);
  await lockPage(true, '先不要改');
  r = await restore(cara, verA, e.seq);
  ok('被業主鎖住：不能放回舊的版本（423）', r.status === 423 && r.data.code === 'locked' && (await editor()).page.head.name === '卡拉丙', r.data);
  await lockPage(false);
  // 被業主拿掉的圖不會跟著舊的版本回來
  await drop(cara, (await editor()).seq);
  r = await call(owner, 'DELETE', `/api/admin/club/creators/${cid}/page/images/${avA.id}`, {});
  ok('（業主把「甲」用的那張頭像拿掉：觀眾看到的頭像沒了，檔案也拿不到）', r.status === 200 && (await seen()).creator.avatar === null && (await call(guest, 'GET', avA.url)).status === 404);
  r = await restore(cara, verA, (await editor()).seq);
  pv = await preview(cara);
  ok('被業主拿掉的圖，放回舊的版本也不會回來：草稿裡沒有頭像這一項，預覽沒有頭像，檔案照樣拿不到；其他的照樣放回來', r.status === 200 && !('avatar' in (r.data.page.head || {})) && same(r.data.page.links, [IG]) && pv.creator.avatar === null && !JSON.stringify(pv).includes(avA.id) && (await call(guest, 'GET', avA.url)).status === 404, [r.data.page.head, pv.creator]);
  // 規則改過之後
  await drop(cara, (await editor()).seq);
  await setRules({ links: false });
  r = await restore(cara, verA, (await editor()).seq);
  ok('那一版有站外連結、現在業主關掉了：放不回來，照實說原因；沒有多出草稿', r.status === 400 && r.data.code === 'rules' && r.data.error === '這一版現在還原不了：這個網站目前不開放放站外連結。' && (await editor()).hasDraft === false, r.data);
  await setRules({ colors: false });
  r = await restore(cara, verC, (await editor()).seq);
  ok('那一版有顏色、現在業主關掉自訂顏色：放得回來，只是不帶顏色', r.status === 200 && r.data.page.theme === null && r.data.page.head.name === '卡拉丙', r.data.page);
  await setRules({});
  r = await drop(cara, (await editor()).seq);
  ok('（收尾：放棄草稿，規則回到預設）', r.status === 200 && r.data.hasDraft === false && r.data.rules.links === true && r.data.rules.colors === true);

  /* ---------- 業主的工具：鎖住編輯、退回預設版面；關掉站外連結馬上生效（查核點 6） ---------- */
  const lockApi = (who, locked, note) => call(who, 'PUT', `/api/admin/club/creators/${cid}/page/lock`, { locked, note });
  const resetApi = (who, note, id = cid) => call(who, 'POST', `/api/admin/club/creators/${id}/page/reset`, { note });
  const adminPg = async () => (await call(owner, 'GET', `/api/admin/club/creators/${cid}/page`)).data;
  // 準備：發佈一份有封面、頭像、一句話、頁首連結、顏色，還有文字（裡面有連結）與按鈕的版面
  const cvR = (await put(cara, 'cover', png(1200, 400, { seed: 81 }), 'image/png')).data;
  const avR = (await put(cara, 'avatar', png(512, 512, { seed: 82 }), 'image/png')).data;
  const pageR = { ...extra([{ id: 'btext01', type: 'text', title: '標題', body: '看 [筆記](https://example.com/n) 喔，[不是連結](javascript:alert(1))' }, { id: 'bbtn001', type: 'button', label: '去看', url: 'https://example.com/go' }], [1]),
    head: { name: '卡拉', tagline: '退回之前的一句話', about: '退回之前的介紹', avatar: avR.id, cover: cvR.id }, links: [IG], theme: SEA };
  r = await ship(pageR);
  const verR = (await editor()).version;
  ok('（準備：發佈一份有封面、頭像、連結、顏色的版面）', r.status === 200 && (await seen()).creator.cover === cvR.url && same((await seen()).page.theme, SEA), r.data);
  // 誰能用
  ok('創作者自己、別的會員、訪客都不能鎖住或退回（不是業主）', [401, 403].includes((await lockApi(cara, true, 'x')).status) && [401, 403].includes((await resetApi(cara, 'x')).status) && [401, 403].includes((await lockApi(amy, true, 'x')).status) && [401, 403].includes((await resetApi(guest, 'x')).status)
    && (await adminPg()).locked === false && (await seen()).page.rows.length === 4, [(await lockApi(cara, true, 'x')).status, (await resetApi(guest, 'x')).status]);
  ok('沒有這位創作者：404', (await call(owner, 'PUT', '/api/admin/club/creators/k0000000000/page/lock', { locked: true })).status === 404 && (await resetApi(owner, 'x', 'k0000000000')).status === 404);
  // 鎖住
  r = await lockApi(owner, true, '  封面\n不合規定，  請先換掉  ');
  ok('業主鎖住編輯並附說明：回來的資料寫著鎖住了，說明收成一行', r.status === 200 && r.data.locked === true && r.data.lockNote === '封面 不合規定， 請先換掉' && r.data.live === true && r.data.version === verR, r.data);
  e = await editor();
  ok('創作者後台讀得到：鎖住了，帶著業主的說明', e.locked === true && e.lockNote === '封面 不合規定， 請先換掉', [e.locked, e.lockNote]);
  r = await save({ ...pageR, head: { tagline: '鎖住之後想改' } }, e.seq);
  const tries = [r, await publish(e.seq), await put(cara, 'pic', png(640, 480, { seed: 83 }), 'image/png'), await drop(cara, e.seq), await restore(cara, verR, e.seq)];
  ok('鎖住的時候，存草稿、發佈、放圖片、放棄草稿、放回舊的版本全部被擋（423，帶業主的說明）', tries.every((x) => x.status === 423 && x.data.code === 'locked' && x.data.note === '封面 不合規定， 請先換掉'), tries.map((x) => [x.status, x.data.code]));
  ok('鎖住不影響觀眾：頁面照舊', (await seen()).creator.tagline === '退回之前的一句話' && same((await seen()).page.theme, SEA));
  r = await lockApi(owner, true, '');
  ok('已經鎖住，再鎖一次、沒有寫說明：原本的說明留著', r.status === 200 && r.data.locked && r.data.lockNote === '封面 不合規定， 請先換掉', r.data.lockNote);
  r = await lockApi(owner, true, '長'.repeat(300));
  ok('說明太長：截到 200 個字', r.status === 200 && [...r.data.lockNote].length === 200, [...r.data.lockNote].length);
  r = await lockApi(owner, false, '解鎖時寫的字不會留下來');
  ok('解鎖：不鎖了，說明一起清掉；創作者又可以存草稿', r.status === 200 && r.data.locked === false && r.data.lockNote === '' && (await save({ ...pageR, head: { tagline: '解鎖之後改的' } }, (await editor()).seq)).status === 200 && (await editor()).lockNote === '', r.data);
  ok('只送 locked: "yes" 這種不是「真」的值：當成解鎖（不會誤鎖）', (await call(owner, 'PUT', `/api/admin/club/creators/${cid}/page/lock`, { locked: 'yes' })).data.locked === false);
  // 退回預設版面
  r = await resetApi(owner, '   ');
  ok('退回預設版面沒有寫說明：不做（400），頁面照舊', r.status === 400 && r.data.field === 'note' && r.data.error === '退回預設版面要寫說明，創作者才知道為什麼。' && (await seen()).page.rows.length === 4, r.data);
  const seqBefore = (await editor()).seq;
  r = await resetApi(owner, '版面放了不能放的東西，先退回預設的樣子');
  ok('業主退回預設版面（有寫說明）：回來的資料寫著現在沒有發佈著的版面、沒有草稿、沒有鎖住，說明記下來了；發佈過幾次的數字留著', r.status === 200 && r.data.live === false && r.data.hasDraft === false && r.data.locked === false && r.data.lockNote === '版面放了不能放的東西，先退回預設的樣子' && r.data.version === verR && r.data.liveAt === null, r.data);
  pub = await seen();
  ok('觀眾看到的回到原本固定的排法：沒有自訂的版面、沒有一句話、沒有封面與頭像；名稱與介紹留著', pub.page === undefined && pub.creator.tagline === '' && pub.creator.cover === null && pub.creator.avatar === null && pub.creator.name === '卡拉' && pub.creator.about === '退回之前的介紹', pub.creator);
  ok('片庫清單裡這位創作者也回到最原本的樣子（沒有發佈次數、一句話、頭像、封面、顏色）', same(await inList(), { id: cid, name: '卡拉', sales: SW }), await inList());
  e = await editor();
  ok('創作者後台：編輯的那一份是預設的版面（三列）、沒有草稿、現在沒有發佈著的版面、帶著業主的說明、沒有被鎖', same(e.page.rows.map((x) => x.id), D().rows.map((x) => x.id)) && e.hasDraft === false && e.liveAt === null && e.locked === false && e.lockNote === '版面放了不能放的東西，先退回預設的樣子' && e.head.tagline === '' && e.head.cover === null && e.head.avatar === null && e.page.theme === null, [e.page.rows.map((x) => x.id), e.liveAt, e.lockNote]);
  ok('之前發佈的版本都留著，但沒有哪一版是「觀眾現在看到的」', e.versions.length === 10 && e.versions[0].version === verR && e.versions.every((v) => v.live === false), e.versions.slice(0, 2));
  ok('他放過的圖片檔留著（舊的版本還用得到）', (await call(guest, 'GET', avR.url)).status === 200 && (await call(guest, 'GET', cvR.url)).status === 200);
  r = await save({ ...D(), head: { tagline: '還開著舊畫面的分頁想存' } }, seqBefore);
  ok('他那邊還開著的舊編輯畫面再存：被擋下來（409，要先載入最新的），不會把退回之前的東西又存回去', r.status === 409 && r.data.code === 'stale', r.data);
  r = await restore(cara, verR, e.seq);
  ok('創作者可以把退回之前的那一版放回草稿（沒有被鎖的話）：一句話、封面、頭像、連結、顏色都在草稿裡', r.status === 200 && r.data.hasDraft && r.data.page.head.tagline === '退回之前的一句話' && r.data.page.head.cover === cvR.id && r.data.page.head.avatar === avR.id && r.data.page.links.length === 1 && same(r.data.page.theme, SEA), r.data.page && r.data.page.head);
  r = await publish(r.data.seq);
  pub = await seen();
  ok('改好再發佈：觀眾又看到自訂的版面，是新的一版；業主的說明清掉了', r.status === 200 && !!pub.page && pub.page.version === verR + 1 && pub.creator.cover === cvR.url && (await editor()).lockNote === '' && (await adminPg()).live === true && (await adminPg()).lockNote === '', [pub.page && pub.page.version, (await editor()).lockNote]);
  r = await resetApi(owner, '還沒自訂過的也可以按，沒有東西可以清', did);
  ok('對還沒自訂過版面的創作者按退回：不是錯誤，他的頁面本來就是原本的排法', r.status === 200 && r.data.live === false && (await call(guest, 'GET', '/api/creators/' + did)).data.page === undefined, r.data);
  // 鎖住的時候退回：照樣退回，鎖還在
  await lockApi(owner, true, '先鎖著');
  r = await resetApi(owner, '鎖著的時候退回');
  ok('鎖著的時候也可以退回預設版面：退回了，鎖還在，說明換成退回時寫的', r.status === 200 && r.data.live === false && r.data.locked === true && r.data.lockNote === '鎖著的時候退回' && (await seen()).page === undefined, r.data);
  ok('這時候創作者想把舊的版本放回草稿：被擋（鎖著）', (await restore(cara, verR + 1, (await editor()).seq)).status === 423);
  await lockApi(owner, false);
  r = await restore(cara, verR + 1, (await editor()).seq);
  r = await publish(r.data.seq);
  ok('（解鎖、放回、再發佈：回到有連結的那一份）', r.status === 200 && (await seen()).page.links.length === 1, r.data);
  // 關掉站外連結：觀眾看到的馬上沒有連結
  await setRules({ links: false });
  pub = await seen();
  ok('業主關掉站外連結：觀眾拿到的版面馬上沒有頁首的連結；按鈕的連結清空（頁面上不會畫這顆按鈕）；內文裡的連結只剩文字，本來就不是連結的照原樣', same(pub.page.links, []) && blockOf(pub.page, 'bbtn001').url === '' && blockOf(pub.page, 'btext01').body === '看 筆記 喔，[不是連結](javascript:alert(1))' && same(pub.page.theme, SEA), [pub.page.links, blockOf(pub.page, 'bbtn001'), blockOf(pub.page, 'btext01').body]);
  e = await editor();
  ok('創作者後台看到的還是他自己寫的（連結都在）：後台沒有替他刪；但有連結的版面現在存不進去，要他自己拿掉', e.live.links.length === 1 && blockOf(e.page, 'bbtn001').url === 'https://example.com/go' && (await save(e.page, e.seq)).status === 400, [e.live.links, blockOf(e.page, 'bbtn001')]);
  ok('這時候預覽（沒有草稿）：和觀眾看到的一樣，沒有連結', same((await preview(cara)).page.links, []) && blockOf((await preview(cara)).page, 'bbtn001').url === '');
  await setRules({});
  pub = await seen();
  ok('業主再打開：連結都回來了（存著的內容沒有被動到）', same(pub.page.links, [IG]) && blockOf(pub.page, 'bbtn001').url === 'https://example.com/go' && blockOf(pub.page, 'btext01').body.includes('[筆記](https://example.com/n)'), pub.page.links);

  /* ---------- 被停權的創作者 ---------- */
  await call(owner, 'PATCH', '/api/admin/club/creators/' + cid, { status: 'suspended' });
  r = await call(cara, 'GET', '/api/creator/page');
  ok('被停權：讀不到版面（403）', r.status === 403, r.status);
  r = await save(D(), 0);
  ok('被停權：不能存草稿（403）', r.status === 403, r.status);
  r = await call(guest, 'GET', '/api/creators/' + cid);
  ok('被停權：觀眾找不到這位創作者（404），版面也不會露出去', r.status === 404, r.status);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n版面的後台：${fail} 項沒過（共 ${pass + fail} 項）` : `\n版面的後台：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
