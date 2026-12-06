/*
 * 創作者版面的資料存取（業主版-FR-013）：草稿、發佈、發佈過的版本、創作者上傳的圖片的紀錄
 * ------------------------------------------------------------
 * 由 backend/store.js 的 makeStore 併進去，用它的資料庫小工具（q、one、all、run、batch、fail）。
 * 版面合不合規、預設的版面、差幾處，都交給 site/js/page-kit.js（經 backend/page-rules.js）；這裡只管「讀出來、一次寫完」。
 * 圖片的檔案（R2 儲存桶）不在這裡，在 backend/creator-images.js；這裡只管資料庫裡每張圖的那一列。
 *
 * 兩份資料：
 *   - 發佈的那一份（creator_pages.live）：觀眾看到的。名稱、介紹、一句話、頭像、封面以 creators 那一列為準，發佈時一起寫回去。
 *   - 草稿（creator_pages.draft）：只有創作者本人看得到。裡面的 head 只記他這一次改過的那幾項。
 * 存草稿與發佈都是同一個寫法：先讀，檢查，再用一批（batch）寫完；那一批任何一步失敗，整批不算：
 *   - 讀完之後別的分頁存過：寫的時候比對序號（draft_seq），不一樣就讓 stale = 1，page_fresh 規定它一定是 0 → 失敗，回 409（code: stale）
 *   - 寫的同時被業主鎖住：shut = 1，page_open 規定它一定是 0 → 失敗，回 423（code: locked）
 * 圖片：版面裡只記圖片代號（head.avatar、head.cover，圖片區塊的每一張）。creators 的 avatar、cover 欄位存的是發佈的那一張的檔名（代號.副檔名），
 *   片庫清單直接拿它組網址，不用再查一次圖片的表。被業主拿掉的圖，讀的時候就當它不存在（草稿裡指著它的那一項不算數）。
 * 區塊用到的東西（查核點 3）：精選影片、單支影片挑的影片，圖片區塊的圖，都只能是這位創作者自己的。
 *   存草稿、發佈時對資料庫檢查；讀出來的時候，已經不是他的影片、已經不在的圖先拿掉（不然他改別的東西也會一直存不進去）。
 * 顏色（查核點 4）：三個顏色（theme）與區塊的底色都在版面的 JSON 裡；對比不夠的存不進去（cleanPage）。
 *   發佈時三個顏色另外抄一份到 creators.theme：片庫清單一開始就帶著，創作者頁不會先畫網站原本的顏色再跳成自訂的。
 *   全站規則關掉「可以自訂顏色」的時候：讀出來的每一份（觀眾看的、創作者編輯的）都先把顏色拿掉，存的時候也不留（stripColors）。
 *   資料庫裡原本存著的不動：業主再打開，還沒重新存過的頁面顏色會回來。
 * 預覽、放棄草稿、之前的版本（查核點 5）：
 *   - 預覽（previewPage）：創作者本人看「草稿發佈之後觀眾會看到的樣子」。只有本人拿得到，誰來問由 backend/club-api.js 把關。
 *   - 放棄草稿（discardDraft）：把草稿清掉，回到發佈的那一份。和存草稿同一種把關（序號、鎖住）。
 *   - 之前的版本：每發佈一次留一份（creator_page_versions，最近 10 次）。還原（restoreVersion）是把那一版放回「草稿」，
 *     不是直接變成觀眾看到的：創作者看過、按發佈才生效。被業主拿掉的圖、已經不是自己的影片不會跟著回來。
 * 業主的工具與全站規則（查核點 6）：
 *   - 鎖住編輯（lockPage）：創作者不能存草稿、發佈、放圖片、放棄草稿、放回舊的版本；觀眾看到的不受影響。可以附一段說明。
 *   - 退回預設版面（resetPage）：發佈的版面、草稿、一句話、三個顏色、封面、頭像清掉，觀眾看到的回到原本固定的排法；
 *     名稱、介紹、之前發佈的版本留著（創作者可以把舊的版本放回草稿再改）。一定要寫說明。
 *   - 說明存在 creator_pages.lock_note：鎖著的時候是「為什麼鎖」；沒鎖的時候有字就是「退回預設版面時留的話」，
 *     創作者打開「版面」頁會看到，下一次發佈之後清掉。解鎖的時候也清掉。
 *   - 全站規則關掉「可以放站外連結」：和顏色一樣，觀眾看到的那一份先把連結拿掉（stripLinks），業主一關就生效；
 *     創作者那邊照舊是「有連結就存不進去」，他得自己拿掉（連結是他寫的內容，不替他刪）。
 * c 一律是 creators 的那一列（SELECT *）。
 */
import { LIMITS, BLOCKS, cleanPage, defaultPage, normalise, diffCount, blocksOf, imageIds, videoIds, stripColors, stripLinks } from './page-rules.js';
import { salesOf, shapeOf, sellable } from './club-rules.js';

const KEEP = 10;   // 發佈過的版本留最近幾次
const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
// creators.avatar、cover 存的是檔名（代號.副檔名）→ 圖片代號；沒有就是 null
const idOfFile = (file) => (file ? String(file).split('.')[0] : null);
const urlOf = (creatorId, file) => (file ? `/cimg/${creatorId}/${file}` : null);
const HEAD_PIC = { avatar: '頭像', cover: '封面' };
const NOTE_MAX = 200;   // 業主寫給創作者的說明最多幾個字
// 說明：收成一行、去掉前後的空白、太長的截掉
const clip = (v) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, NOTE_MAX).join('');

export function makePageStore({ init, q, one, all, run, batch, fail, clock, rules }) {
  const now = () => new Date(clock()).toISOString();
  const rowOf = (creatorId) => one('SELECT * FROM creator_pages WHERE creator_id = ?', creatorId);
  // 有沒有東西要放方案區塊（沒有方案區塊就自動補一塊）：收費方式五種（業主版-FR-026，規格第 7.2 節）之後是
  // 「照收費方式的開關，至少有一個方案現在有一種買法在賣（club-rules.js 的 sellable），或客製影片開著」（客製影片卡也放在方案區塊裡）。
  // 創作者後台版面頁（site/js/studio-page.js）的同一個判斷，段 2 改成一樣
  const onSale = async (creatorId) => {
    const c = await one('SELECT sales FROM creators WHERE id = ?', creatorId);
    const sw = salesOf(parse(c && c.sales), await rules());
    if (sw.custom) return true;
    const active = (await all("SELECT id, rank, status, sub_on, month_price, year_price, life_price FROM plans WHERE creator_id = ? AND status = 'active'", creatorId)).map(shapeOf);
    return active.some((p) => sellable(p, sw));
  };
  const headOf = (c) => ({ name: c.name, about: c.about || '', tagline: c.tagline || '', avatar: idOfFile(c.avatar), cover: idOfFile(c.cover) });
  const pageRules = async () => (await rules()).page;
  // 網站不開放自訂顏色的時候，讀出來的版面先把顏色拿掉
  const plain = (page, R) => (page && R.colors === false ? stripColors(page) : page);
  // 給觀眾看的那一份：顏色照上面那一條；網站不開放站外連結的時候，連結也先拿掉
  const forViewer = (page, R) => { const p = plain(page, R); return p && R.links === false ? stripLinks(p) : p; };
  // 這位創作者還在的圖（沒被業主拿掉、檔案還在）
  const activeImages = (creatorId) => all('SELECT * FROM creator_images WHERE creator_id = ? AND removed_at IS NULL AND purged_at IS NULL ORDER BY created_at, rowid', creatorId);

  const lockedError = (row) => Object.assign(fail('業主暫時鎖住了這一頁的編輯。', 423), { code: 'locked', note: (row && row.lock_note) || '' });
  const staleError = (row) => Object.assign(fail('這份版面剛剛在別的地方改過了。', 409), { code: 'stale', seq: row ? row.draft_seq : 0 });
  // 那一批寫不進去的原因 → 給人看的錯誤（不是這兩種就照原樣丟出去）
  async function guard(e, creatorId) {
    if (!/page_fresh|page_open/.test(e.message)) return e;
    const row = await rowOf(creatorId);
    return row && row.locked ? lockedError(row) : staleError(row);
  }
  // 這位創作者自己的影片（代號）。精選影片、單支影片只能挑這裡面的。客製專屬的不算（業主版-FR-026：只有買到的人看得到，不能放在頁面上）
  const ownVideos = async (creatorId) => new Set((await all("SELECT id FROM videos WHERE creator_id = ? AND visibility <> 'custom'", creatorId)).map((v) => v.id));
  // 把每一個區塊換成 change(區塊) 回傳的那一個（列與欄的樣子不動）
  const mapBlocks = (page, change) => ({ ...page, rows: (page.rows || []).map((r) => ({ ...r, cells: r.cells.map((cell) => cell.map(change)) })) });
  // 草稿裡指著「已經不在的圖」的那一項不算數（被業主拿掉了）：讀出來給人編輯之前先拿掉。圖片區塊裡不在的那幾張也拿掉
  function dropLostImages(page, rows) {
    if (!page) return page;
    const have = new Map(rows.map((r) => [r.id, r]));
    const out = mapBlocks(page, (b) => (b.type === 'pics' && Array.isArray(b.items) ? { ...b, items: b.items.filter((it) => it && have.has(it.img) && have.get(it.img).kind === 'pic') } : b));
    if (page.head) {
      const head = { ...page.head };
      for (const k of ['avatar', 'cover']) if (typeof head[k] === 'string' && !have.has(head[k])) delete head[k];
      if (Object.keys(head).length) out.head = head; else delete out.head;
    }
    return out;
  }
  // 已經不是這位創作者的影片（被業主改了歸屬、刪掉了）：精選影片、單支影片裡的那幾支先拿掉
  function dropLostVideos(page, owned) {
    if (!page) return page;
    return mapBlocks(page, (b) => {
      if (b.type === 'picks' && Array.isArray(b.videos)) return { ...b, videos: b.videos.filter((v) => owned.has(v)) };
      if (b.type === 'video' && b.video && !owned.has(b.video)) { const { video, ...rest } = b; return rest; }
      return b;
    });
  }
  // 版面裡的圖片是不是這位創作者自己的、種類對不對（頭像要用頭像的圖，圖片區塊要用圖片的圖）。不對就丟出錯誤
  function checkImages(page, rows) {
    const mine = new Map(rows.map((r) => [r.id, r]));
    for (const k of ['avatar', 'cover']) {
      const id = page.head && page.head[k];
      if (!id) continue;
      const r = mine.get(id);
      if (!r || r.kind !== k) throw Object.assign(fail(`${HEAD_PIC[k]}的圖片不見了（可能被拿掉了），請重新放一張。`), { field: k });
    }
    for (const b of blocksOf(page)) {
      if (b.type !== 'pics') continue;
      for (const it of b.items || []) {
        const r = mine.get(it.img);
        if (!r || r.kind !== 'pic') throw Object.assign(fail('「圖片」區塊：有一張圖不見了（可能被拿掉了），請重新放一張。'), { field: 'rows', block: b.id });
      }
    }
    return mine;
  }
  // 區塊挑的影片是不是這位創作者自己的。不是就丟出錯誤（說是哪一塊）
  function checkVideos(page, owned) {
    for (const b of blocksOf(page)) {
      const list = b.type === 'picks' ? b.videos || [] : b.type === 'video' && b.video ? [b.video] : [];
      if (list.some((v) => !owned.has(v))) throw Object.assign(fail(`「${BLOCKS[b.type].name}」區塊：只能放你自己的影片。`), { field: 'rows', block: b.id });
    }
  }
  // 發佈的版面裡圖片區塊用到的圖：代號 → 網址（只有還在的；被拿掉的不在裡面，畫面就不畫那一張）
  function picUrls(page, creatorId, rows) {
    const have = new Map(rows.map((r) => [r.id, r]));
    const out = {};
    for (const b of blocksOf(page)) if (b.type === 'pics') for (const it of b.items || []) {
      const r = have.get(it.img);
      if (r && r.kind === 'pic') out[r.id] = urlOf(creatorId, `${r.id}.${r.ext}`);
    }
    return out;
  }

  // 發佈的那一份（給觀眾看）。還沒自訂過是 null：創作者頁照原本固定的排法
  async function publicPage(c) {
    await init();
    if (!c.page_v) return null;
    const row = await rowOf(c.id);
    let live = forViewer(parse(row && row.live), await pageRules());
    if (!live) return null;
    // 精選影片、單支影片裡已經不是這位創作者的影片（發佈之後被業主改了歸屬）：不給觀眾
    if (videoIds(live).length) live = dropLostVideos(live, await ownVideos(c.id));
    // 圖片區塊的圖：版面裡只有代號，這裡附上網址（images）。沒有圖片區塊就不用查
    const images = imageIds({ rows: live.rows }).length ? picUrls(live, c.id, await activeImages(c.id)) : {};
    return { ...normalise(live, { plans: await onSale(c.id) }), version: row.version, images };
  }

  // 創作者後台「版面」頁要的全部：現在編輯的這一份（有草稿就是草稿，沒有就是發佈的或預設的）、發佈的那一份、差幾處、序號、規則、圖片
  async function editorPage(c) {
    await init();
    const row = await rowOf(c.id), plans = await onSale(c.id), rows = await activeImages(c.id), R = await pageRules();
    const live = normalise(plain(parse(row && row.live), R) || defaultPage(), { plans });
    const draft = plain(dropLostVideos(dropLostImages(parse(row && row.draft), rows), await ownVideos(c.id)), R);
    return {
      page: draft ? normalise(draft, { plans }) : live,
      live,
      head: headOf(c),
      seq: row ? row.draft_seq : 0,
      hasDraft: !!draft, draftAt: (row && row.draft_at) || null,
      version: row ? row.version : 0, liveAt: (row && row.live_at) || null,
      changes: draft ? diffCount(draft, live, headOf(c)) : 0,
      locked: !!(row && row.locked), lockNote: (row && row.lock_note) || '',
      rules: R, limits: LIMITS,
      onSale: plans,   // 有沒有東西要放方案區塊（上面的 onSale，業主版-FR-026）：頁面編輯器刪「方案」區塊時的提示照這個寫，不另外判斷
      // 之前發佈過的版本（最近 10 次，新的在前）：第幾版、什麼時候發佈的、是不是觀眾現在看到的那一版
      // 被業主退回預設版面之後，沒有哪一版是觀眾現在看到的（row.live 是空的）
      versions: (await all('SELECT version, published_at FROM creator_page_versions WHERE creator_id = ? ORDER BY version DESC', c.id)).map((v) => ({ version: v.version, at: v.published_at, live: !!row && !!row.live && v.version === row.version })),
      // 自己還在的圖：代號 → 網址、哪一種、寬高（畫面用代號查網址）
      images: Object.fromEntries(rows.map((r) => [r.id, { url: urlOf(c.id, `${r.id}.${r.ext}`), kind: r.kind, w: r.w, h: r.h }])),
    };
  }

  /*
   * 存草稿。seq 是讀的時候的序號；force：明知道別的地方改過，還是用這一份蓋過去。
   * 「方案」區塊要不要放由創作者決定（業主版-FR-022），存草稿、發佈都不檢查
   */
  async function saveDraft(c, { page, seq, force = false } = {}) {
    await init();
    const R = await pageRules();
    const clean = cleanPage(page, { rules: R });
    const json = JSON.stringify(clean);
    if (json.length > LIMITS.bytes) throw fail('版面的內容太多了，請刪掉一些區塊或文字。', 413);
    if (imageIds(clean).length) checkImages(clean, await activeImages(c.id));
    if (videoIds(clean).length) checkVideos(clean, await ownVideos(c.id));
    const row = await rowOf(c.id);
    if (row && row.locked) throw lockedError(row);
    const expect = force ? (row ? row.draft_seq : 0) : Number(seq);
    if (!Number.isInteger(expect)) throw fail('少了草稿的序號（seq）。');
    const at = now();
    try {
      await batch([
        q('INSERT OR IGNORE INTO creator_pages (creator_id, updated_at) VALUES (?, ?)', c.id, at),
        q('UPDATE creator_pages SET draft = ?, draft_at = ?, stale = (draft_seq <> ?), shut = (locked <> 0), draft_seq = draft_seq + 1, updated_at = ? WHERE creator_id = ?', json, at, expect, at, c.id),
      ]);
    } catch (e) { throw await guard(e, c.id); }
    const live = normalise(plain(parse(row && row.live), R) || defaultPage(), { plans: await onSale(c.id) });
    return { seq: expect + 1, draftAt: at, changes: diffCount(clean, live, headOf(c)) };
  }

  /*
   * 發佈：把存好的草稿變成觀眾看到的那一份。只收序號，發佈的一定是後台存著的那一份（不是畫面另外送來的）。
   * 一批寫完：版面與版本號、這一版的備份、創作者的名稱／介紹／一句話／頭像／封面、太舊的版本刪掉
   */
  async function publish(c, { seq } = {}) {
    await init();
    const row = await rowOf(c.id);
    if (row && row.locked) throw lockedError(row);
    const rows = await activeImages(c.id), owned = await ownVideos(c.id);
    const draft = dropLostVideos(dropLostImages(parse(row && row.draft), rows), owned);
    if (!draft) throw Object.assign(fail('沒有還沒發佈的修改。', 409), { code: 'nothing' });
    if (Number(seq) !== row.draft_seq) throw staleError(row);
    // 規則可能在存草稿之後被業主改過：發佈前照現在的規則再檢查一次
    const clean = cleanPage(draft, { rules: await pageRules() });
    const mine = checkImages(clean, rows);
    checkVideos(clean, owned);
    const h = clean.head || {};
    // 頭像、封面：草稿裡有改就用草稿的（null = 拿掉），沒改就照舊。寫進 creators 的是檔名（代號.副檔名）
    const fileOf = (k) => (h[k] === undefined ? c[k] || null : h[k] === null ? null : `${h[k]}.${mine.get(h[k]).ext}`);
    const next = { name: h.name !== undefined ? h.name : c.name, about: h.about !== undefined ? h.about : c.about || '', tagline: h.tagline !== undefined ? h.tagline : c.tagline || '', avatar: fileOf('avatar'), cover: fileOf('cover') };
    const live = { v: 1, links: clean.links, theme: clean.theme, rows: clean.rows };
    if (clean.noPlans) live.noPlans = true;   // 創作者自己拿掉了方案區塊：觀眾那一份也不補回來（業主版-FR-022）
    const at = now();
    // 這一版的備份：版面，加上當時的名稱、介紹、一句話與頭像、封面的圖片代號（還原舊版本、清圖片時都看它）
    const backup = { ...live, head: { name: next.name, about: next.about, tagline: next.tagline, avatar: idOfFile(next.avatar), cover: idOfFile(next.cover) } };
    try {
      await batch([
        // lock_note 清掉：能發佈代表沒有被鎖住，這時候留著的說明是「退回預設版面時業主留的話」，重新發佈之後不用再顯示
        q("UPDATE creator_pages SET live = ?, live_at = ?, version = version + 1, draft = NULL, draft_at = NULL, lock_note = '', stale = (draft_seq <> ?), shut = (locked <> 0), draft_seq = draft_seq + 1, updated_at = ? WHERE creator_id = ?",
          JSON.stringify(live), at, row.draft_seq, at, c.id),
        q('INSERT INTO creator_page_versions (creator_id, version, body, published_at) SELECT creator_id, version, ?, live_at FROM creator_pages WHERE creator_id = ?', JSON.stringify(backup), c.id),
        q('UPDATE creators SET name = ?, about = ?, tagline = ?, avatar = ?, cover = ?, theme = ?, page_v = (SELECT version FROM creator_pages WHERE creator_id = ?), updated_at = ? WHERE id = ?',
          next.name, next.about, next.tagline, next.avatar, next.cover, live.theme ? JSON.stringify(live.theme) : null, c.id, at, c.id),
        q('DELETE FROM creator_page_versions WHERE creator_id = ? AND version <= (SELECT version FROM creator_pages WHERE creator_id = ?) - ?', c.id, c.id, KEEP),
      ]);
    } catch (e) { throw await guard(e, c.id); }
    return editorPage(await one('SELECT * FROM creators WHERE id = ?', c.id));
  }

  /*
   * 預覽（查核點 5）：草稿發佈之後，觀眾會看到的樣子。只給創作者本人（backend/club-api.js 先確認是本人才呼叫）。
   * 回傳 { page 版面（和 publicPage 同一種樣子）, creator 名稱／介紹／一句話／頭像與封面的網址（草稿改過的已經換上）, draft 有沒有還沒發佈的草稿 }。
   * 沒有草稿：page 就是發佈的那一份（還沒自訂過是 null），creator 是 null（照現在的）
   */
  async function previewPage(c) {
    await init();
    const row = await rowOf(c.id), rows = await activeImages(c.id);
    const draft = forViewer(dropLostVideos(dropLostImages(parse(row && row.draft), rows), await ownVideos(c.id)), await pageRules());
    if (!draft) return { page: await publicPage(c), creator: null, draft: false };
    const h = { ...headOf(c), ...(draft.head || {}) };
    const have = new Map(rows.map((r) => [r.id, r]));
    const picOf = (id, kind) => { const r = id ? have.get(id) : null; return r && r.kind === kind ? urlOf(c.id, `${r.id}.${r.ext}`) : null; };
    const { head, ...body } = normalise(draft, { plans: await onSale(c.id) });
    return {
      page: { ...body, version: row.version, images: picUrls(draft, c.id, rows) },
      creator: { name: h.name, about: h.about, tagline: h.tagline, avatar: picOf(h.avatar, 'avatar'), cover: picOf(h.cover, 'cover') },
      draft: true,
    };
  }

  /*
   * 放棄草稿（查核點 5）：回到發佈的那一份。seq 是讀的時候的序號：別的分頁改過就不放棄（409），被業主鎖住也不行（423）。
   * 本來就沒有草稿：什麼都不做。回傳和 editorPage 一樣的那一份（畫面直接換上）
   */
  async function discardDraft(c, { seq } = {}) {
    await init();
    const row = await rowOf(c.id);
    if (row && row.locked) throw lockedError(row);
    if (row && row.draft) {
      if (Number(seq) !== row.draft_seq) throw staleError(row);
      const at = now();
      try {
        await batch([q('UPDATE creator_pages SET draft = NULL, draft_at = NULL, stale = (draft_seq <> ?), shut = (locked <> 0), draft_seq = draft_seq + 1, updated_at = ? WHERE creator_id = ?', row.draft_seq, at, c.id)]);
      } catch (e) { throw await guard(e, c.id); }
    }
    return editorPage(c);
  }

  /*
   * 把之前發佈過的某一版放回草稿（查核點 5）。原本的草稿會被蓋掉（畫面先問過）；觀眾看到的不變，按發佈才生效。
   *   - 那一版當時的名稱、介紹、一句話、頭像、封面：和現在的一樣就不放進草稿（草稿只記改過的那幾項）。
   *   - 已經不在的圖（被業主拿掉的）、已經不是自己的影片：不會回來（草稿裡沒有那一項）。
   *   - 現在的規則不允許的內容（例如那一版有站外連結、現在關掉了）：還原不了，照實說原因。
   */
  async function restoreVersion(c, { version, seq } = {}) {
    await init();
    const row = await rowOf(c.id);
    if (row && row.locked) throw lockedError(row);
    const n = Number(version);
    const v = Number.isInteger(n) && row ? await one('SELECT body FROM creator_page_versions WHERE creator_id = ? AND version = ?', c.id, n) : null;
    const body = parse(v && v.body);
    if (!body) throw Object.assign(fail('找不到這個版本（只保留最近 10 次發佈）。', 404), { code: 'gone' });
    if (Number(seq) !== row.draft_seq) throw staleError(row);
    const cur = headOf(c), old = body.head || {}, head = {};
    for (const k of ['name', 'about', 'tagline']) if (typeof old[k] === 'string' && old[k] !== (cur[k] || '')) head[k] = old[k];
    for (const k of ['avatar', 'cover']) if ((old[k] || null) !== (cur[k] || null)) head[k] = old[k] || null;
    const rows = await activeImages(c.id);
    let draft = { v: 1, links: body.links || [], theme: body.theme || null, rows: body.rows || [] };
    if (body.noPlans === true) draft.noPlans = true;   // 那一版是創作者拿掉了方案區塊的：放回來也照樣不補（業主版-FR-022）
    if (Object.keys(head).length) draft.head = head;
    draft = dropLostVideos(dropLostImages(draft, rows), await ownVideos(c.id));
    let clean;
    try { clean = cleanPage(draft, { rules: await pageRules() }); }
    catch (e) { throw Object.assign(fail(`這一版現在還原不了：${e.message}`), { code: 'rules' }); }
    const at = now();
    try {
      await batch([q('UPDATE creator_pages SET draft = ?, draft_at = ?, stale = (draft_seq <> ?), shut = (locked <> 0), draft_seq = draft_seq + 1, updated_at = ? WHERE creator_id = ?', JSON.stringify(clean), at, row.draft_seq, at, c.id)]);
    } catch (e) { throw await guard(e, c.id); }
    return editorPage(c);
  }

  /* ---------- 業主的工具（查核點 6） ---------- */
  // 鎖住／解鎖一位創作者的版面編輯。note：寫給創作者看的說明（選填；鎖住時沒寫就留著原本的）。解鎖時說明一起清掉。
  // 正要發佈的那一刻被鎖住：發佈那一批的檢查條件（page_open）會擋下來，不會發佈出去
  async function lockPage(c, { locked, note } = {}) {
    await init();
    const at = now(), text = clip(note);
    await batch([
      q('INSERT OR IGNORE INTO creator_pages (creator_id, updated_at) VALUES (?, ?)', c.id, at),
      locked
        ? q("UPDATE creator_pages SET locked = 1, lock_note = CASE WHEN ? <> '' THEN ? ELSE lock_note END, updated_at = ? WHERE creator_id = ?", text, text, at, c.id)
        : q("UPDATE creator_pages SET locked = 0, lock_note = '', updated_at = ? WHERE creator_id = ?", at, c.id),
    ]);
    return adminPage(c);
  }
  /*
   * 把一位創作者的版面退回預設：觀眾看到的回到原本固定的排法（和還沒自訂過的創作者一樣）。
   * 清掉：發佈的版面（連結在裡面）、草稿、一句話、三個顏色、封面、頭像。
   * 留著：名稱、介紹、之前發佈的版本（他可以自己放回草稿再改）、他放過的圖片檔（舊的版本還用得到）。
   * note 一定要寫：創作者打開「版面」頁會看到這段話，不然他只會發現頁面變回去了、不知道為什麼。
   * 不會順便鎖住；要他暫時不能改，另外鎖。草稿的序號加 1：他那邊開著的編輯畫面再存的時候會被擋下來，要他先載入最新的
   */
  async function resetPage(c, { note } = {}) {
    await init();
    const text = clip(note);
    if (!text) throw Object.assign(fail('退回預設版面要寫說明，創作者才知道為什麼。'), { field: 'note' });
    const at = now();
    await batch([
      q('INSERT OR IGNORE INTO creator_pages (creator_id, updated_at) VALUES (?, ?)', c.id, at),
      q('UPDATE creator_pages SET live = NULL, live_at = NULL, draft = NULL, draft_at = NULL, draft_seq = draft_seq + 1, lock_note = ?, updated_at = ? WHERE creator_id = ?', text, at, c.id),
      q("UPDATE creators SET tagline = '', avatar = NULL, cover = NULL, theme = NULL, page_v = 0, updated_at = ? WHERE id = ?", at, c.id),
    ]);
    return adminPage(await one('SELECT * FROM creators WHERE id = ?', c.id));
  }

  /* ---------- 圖片在資料庫裡的那一列（檔案在 backend/creator-images.js） ---------- */
  // 這位創作者的版面有沒有被業主鎖住：鎖住回傳那一列（裡面有業主的說明），沒有回傳 null
  async function pageLocked(creatorId) { await init(); const row = await rowOf(creatorId); return row && row.locked ? row : null; }
  async function imageAdd({ id, creatorId, kind, ext, bytes, w, h }) {
    await run('INSERT INTO creator_images (id, creator_id, kind, ext, bytes, w, h, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, creatorId, kind, ext, bytes, w, h, now());
  }
  async function imageDrop(id) { await run('DELETE FROM creator_images WHERE id = ?', id); }
  async function imageRow(id) { await init(); return one('SELECT * FROM creator_images WHERE id = ?', id); }
  async function imageRows(creatorId) { await init(); return activeImages(creatorId); }
  // 現在占了幾張、多大（之後算儲存空間也看這裡）
  async function imageUsage(creatorId) {
    await init();
    const r = await one('SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes FROM creator_images WHERE creator_id = ? AND removed_at IS NULL AND purged_at IS NULL', creatorId);
    return { count: r.n, bytes: r.bytes };
  }
  // 這位創作者還用得到的圖（代號）：草稿、發佈的版面、保留的每一個版本、現在的頭像與封面
  async function imageRefs(creatorId) {
    await init();
    const used = new Set();
    const c = await one('SELECT avatar, cover FROM creators WHERE id = ?', creatorId);
    for (const f of [c && c.avatar, c && c.cover]) if (f) used.add(idOfFile(f));
    const row = await rowOf(creatorId);
    const bodies = [row && row.draft, row && row.live, ...(await all('SELECT body FROM creator_page_versions WHERE creator_id = ?', creatorId)).map((v) => v.body)];
    for (const b of bodies) for (const id of imageIds(parse(b))) used.add(id);
    return used;
  }
  // 業主拿掉一張圖：記下誰、什麼時候拿掉的；現在的頭像或封面用的是它，就一起清空（一批寫完）
  async function imageRemove(r, by) {
    const at = now(), file = `${r.id}.${r.ext}`;
    await batch([
      q('UPDATE creator_images SET removed_at = ?, removed_by = ? WHERE id = ? AND removed_at IS NULL', at, String(by || '').slice(0, 40), r.id),
      q('UPDATE creators SET avatar = NULL, updated_at = ? WHERE id = ? AND avatar = ?', at, r.creator_id, file),
      q('UPDATE creators SET cover = NULL, updated_at = ? WHERE id = ? AND cover = ?', at, r.creator_id, file),
    ]);
  }
  async function imagePurged(id) { await run('UPDATE creator_images SET purged_at = ? WHERE id = ?', now(), id); }
  // 業主看一位創作者的版面：第幾版、有沒有被鎖、他放的每一張圖（現在哪裡用到）
  async function adminPage(c) {
    await init();
    const row = await rowOf(c.id), rows = await activeImages(c.id), used = await imageRefs(c.id);
    // 觀眾現在看得到的圖：頭像、封面，加上發佈的版面裡圖片區塊的每一張
    const shown = new Set([idOfFile(c.avatar), idOfFile(c.cover), ...imageIds({ rows: (parse(row && row.live) || {}).rows })].filter(Boolean));
    return {
      // live：現在有沒有發佈著的自訂版面（發佈過、後來被退回預設的，version 還在但 live 是 false）
      version: row ? row.version : 0, live: !!(row && row.live), liveAt: (row && row.live_at) || null, hasDraft: !!(row && row.draft),
      locked: !!(row && row.locked), lockNote: (row && row.lock_note) || '',
      // where：live 觀眾現在看得到、kept 草稿或舊版本裡還留著、idle 沒有地方用到（之後會被清掉）
      images: rows.map((r) => ({ id: r.id, kind: r.kind, url: urlOf(c.id, `${r.id}.${r.ext}`), bytes: r.bytes, w: r.w, h: r.h, createdAt: r.created_at, where: shown.has(r.id) ? 'live' : used.has(r.id) ? 'kept' : 'idle' })),
    };
  }

  return { publicPage, editorPage, saveDraft, publishPage: publish, previewPage, discardDraft, restoreVersion, lockPage, resetPage, pageLocked, imageAdd, imageDrop, imageRow, imageRows, imageUsage, imageRefs, imageRemove, imagePurged, adminPage };
}
