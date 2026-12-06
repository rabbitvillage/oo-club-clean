/*
 * 畫布裡編輯用的東西（業主版-FR-013 查核點 3）：只有 site/canvas.html 載入，排在 creator.js 後面
 * ------------------------------------------------------------
 * 畫布本身是 creator.js 照草稿畫的創作者頁。這一支在它上面疊一層（#pe），放：
 *   - 選取的外框與小工具列（把手與區塊的種類、上移、下移、複製、刪除）
 *   - 列與列之間的「＋」（按了在那個位置加一個區塊；最後面那一顆一直看得到，其他的滑鼠移過去才出現）
 *   - 拖曳時的插入線
 * 這裡不改版面：草稿由外面的「版面」頁（site/js/studio-page.js）保管。這裡只回報「使用者做了什麼」：
 *   { oo: 'pick', id, part }           點了哪一塊。點的不是區塊時 id 是 null：part 是頁首的哪一樣（cover 封面、avatar 頭像、name 名稱、
 *                                      tagline 一句話、links 連結、head 頁首的其他地方）；點到空白 part 是空的（業主版-FR-023）
 *   { oo: 'act', act, id }             小工具列：up、down、dup、del
 *   { oo: 'add', to, at }              按了「＋」。to：{ row: 第幾列的前面 } 或 { rowId, cell }；at：那一顆在這個小頁面裡的位置（外面要放區塊清單）
 *   { oo: 'drop', id, to }             拖曳放開。to 和 PageKit.moveBlock 的一樣
 *   { oo: 'key', key }                 焦點在畫布裡的時候按了 ⌘Z（undo）或 ⇧⌘Z（redo）：復原的紀錄在外面，轉給它
 * 外面改好之後把新的草稿送回來，creator.js 重畫，重畫完呼叫這裡的 sync，外框與「＋」照新的畫面就位。
 * 外面另外會送 { oo: 'edit', edit }：只有選取換了（不用重畫），外框滑到新選的那一塊。
 *
 * edit（外面給的編輯狀態）：{ sel 選了哪一塊, k 畫布被縮小了幾倍的倒數（這一層的東西放大 k 倍，看起來才和後台其他地方一樣大）,
 *                            max 一頁最多幾個區塊,
 *                            head 外面的設定欄現在是「頁首」（頁首畫出選取的外框，沒有小工具列）,
 *                            locked 被業主鎖住了（不顯示小工具列與「＋」，也不能選、不能拖） }
 * 「方案」區塊和其他區塊一樣可以刪（業主版-FR-022：要不要給觀眾看方案，由創作者決定）。
 * 拖曳只給滑鼠：手指拖是捲動畫面，手機上用上移、下移。
 */
(function () {
  'use strict';
  if (document.body.dataset.page !== 'canvas' || parent === window) return;
  const K = window.PageKit;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const say = (msg) => parent.postMessage(msg, location.origin);
  const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    grip: svg('<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>'),
    up: svg('<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>'),
    down: svg('<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/>'),
    copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
    trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
  };

  let st = { sel: null, k: 1 };   // 外面給的編輯狀態
  let page = null;                // 現在畫的這一份版面（算「還能不能上移」用）
  let shown = null;               // 外框現在框著哪一塊

  /* ---------- 疊在畫布上的那一層 ---------- */
  const layer = document.createElement('div');
  layer.id = 'pe';
  layer.className = 'pe';
  layer.innerHTML = `<div class="pe__ring" hidden></div>
    <div class="pe__bar" hidden role="toolbar" aria-label="選取的區塊"><b class="pe__name" data-grip title="抓著拖到別的位置"></b><i></i>
      <button type="button" data-act="up" aria-label="上移">${IC.up}</button><button type="button" data-act="down" aria-label="下移">${IC.down}</button>
      <button type="button" data-act="dup" aria-label="複製">${IC.copy}</button><button type="button" data-act="del" aria-label="刪除">${IC.trash}</button></div>
    <div class="pe__adds"></div><div class="pe__line" hidden></div>`;
  $('.main').appendChild(layer);
  const ring = $('.pe__ring', layer), bar = $('.pe__bar', layer), adds = $('.pe__adds', layer), line = $('.pe__line', layer);
  const blockEl = (id) => (id ? $(`.cblk[data-blk="${id}"]`) : null);
  // 畫面上的位置 → 這一層裡的位置
  const local = (r) => { const o = layer.getBoundingClientRect(); return { left: r.left - o.left, top: r.top - o.top, width: r.width, height: r.height }; };
  const px = (n) => Math.round(n * 10) / 10 + 'px';
  // 頁首（業主版-FR-023）：封面、頭像與名稱那一行、一句話、連結。點了回報是哪一樣；外面的設定欄在「頁首」時，外框框住這幾樣
  const HEAD = [['.cpage__cover', 'cover'], ['.creator__avatar', 'avatar'], ['.creator__name', 'name'], ['.cpage__tag', 'tagline'], ['.cpage__links', 'links'], ['.creator__head', 'head']];
  function headPart(e) {
    const t = e.target;
    for (const [s, k] of HEAD) if (t.closest(s)) return k;
    // 有封面的時候，內容那一層往上壓住封面的下半（page.css）：點在封面的範圍裡、底下沒有別的東西，算點了封面
    const cover = $('.cpage__cover'), r = cover ? cover.getBoundingClientRect() : null;
    if (r && e.clientY >= r.top && e.clientY <= r.bottom && t.closest('.cpage') && !t.closest('.cposts, .cpage__rows')) return 'cover';
    return '';
  }
  function headBox() {
    const rs = $$('.cpage__cover, .creator__head, .cpage__tag, .cpage__links').map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return null;
    const left = Math.min(...rs.map((r) => r.left)), top = Math.min(...rs.map((r) => r.top));
    return { left, top, width: Math.max(...rs.map((r) => r.right)) - left, height: Math.max(...rs.map((r) => r.bottom)) - top, edge: !!$('.cpage__cover') };
  }

  // 外框與小工具列放到選取的那一塊上。slide：選取換了，外框滑過去（重畫之後的就位不用滑：有過場時瀏覽器會自己接）
  function placeRing(slide) {
    const el = st.locked ? null : blockEl(st.sel), k = st.k || 1;
    // 外面的設定欄在「頁首」：外框框住頁首，沒有小工具列。有封面的時候頁首貼著畫面的邊，外框畫在裡面一點才看得到
    const hb = !el && st.head && !st.locked ? headBox() : null;
    if (hb) {
      const r = local(hb), pad = (hb.edge ? -3 : 6) * k, low = 8 * k;   // 下面多留一點：不要壓在最後一行字上
      ring.classList.toggle('is-sliding', !!slide && !!shown && shown !== 'head');
      Object.assign(ring.style, { left: px(r.left - pad), top: px(r.top - pad), width: px(r.width + pad * 2), height: px(r.height + pad + low) });
      ring.hidden = false; bar.hidden = true;
      shown = 'head';
      return;
    }
    if (!el) { ring.hidden = bar.hidden = true; shown = null; return; }
    const r = local(el.getBoundingClientRect()), pad = 6 * k;
    const b = page ? K.blockById(page, st.sel) : null, spec = b ? K.BLOCKS[b.type] : null;
    ring.classList.toggle('is-sliding', !!slide && !!shown && shown !== st.sel);
    bar.classList.toggle('is-sliding', !!slide && !!shown && shown !== st.sel);
    Object.assign(ring.style, { left: px(r.left - pad), top: px(r.top - pad), width: px(r.width + pad * 2), height: px(r.height + pad * 2) });
    // 小工具列在外框的左上方；上面沒有位置（這一塊在最上面）就放在外框裡面
    const barH = 34 * k, gap = 8 * k, above = r.top - pad - gap - barH;
    Object.assign(bar.style, { left: px(r.left - pad), top: px(above >= 0 ? above : r.top + pad) });
    $('.pe__name', bar).innerHTML = IC.grip + (spec ? spec.name : '區塊');
    const off = { up: !page || !K.canShift(page, st.sel, -1), down: !page || !K.canShift(page, st.sel, 1),
      dup: !page || !b || !!K.cannotAdd(page, b.type, st.max), del: !b };
    $$('[data-act]', bar).forEach((x) => { x.disabled = !!off[x.dataset.act]; });
    ring.hidden = bar.hidden = false;
    shown = st.sel;
  }
  // 列與列之間、最前面、最後面各一顆「＋」
  function placeAdds() {
    const box = $('.cpage__rows');
    if (!box || st.locked) { adds.innerHTML = ''; return; }
    const rows = $$(':scope > .cpage__row', box).map((el) => local(el.getBoundingClientRect()));
    const b = local(box.getBoundingClientRect()), k = st.k || 1;
    const ys = rows.length ? [rows[0].top - 28, ...rows.slice(1).map((r, i) => (rows[i].top + rows[i].height + r.top) / 2), rows.at(-1).top + rows.at(-1).height + 40 * k] : [b.top + 20 * k];
    // 顆數沒變就只改位置，不重做：正要按下去的那一顆不會被換掉（換掉的話那一下會落空）
    if (adds.children.length !== ys.length) {
      adds.innerHTML = ys.map((y, i) => `<button class="pe__add${i === ys.length - 1 ? ' is-last' : ''}" type="button" data-add-row="${i}" aria-label="${i === ys.length - 1 ? '在最後加一個區塊' : '在這裡加一個區塊'}"><span>${IC.plus}</span></button>`).join('');
    }
    ys.forEach((y, i) => Object.assign(adds.children[i].style, { left: px(b.left), top: px(y), width: px(b.width) }));
  }
  function place(slide) { placeRing(slide); placeAdds(); }
  // creator.js 每重畫一次就呼叫：edit 是外面給的編輯狀態，p 是這一次畫的版面
  let keep = null;   // 剛按了上移或下移：{ id 哪一塊, top 它那時候在畫面上多高 }
  function sync(edit, p) {
    st = edit || { sel: null, k: 1 };
    page = p || null;
    document.documentElement.style.setProperty('--pe-k', String(st.k || 1));
    document.documentElement.classList.toggle('pe-locked', !!st.locked);
    // 頁面外面那一層（.main）也帶著整頁的顏色（查核點 4）：疊在頁面上的「＋」、選取的外框是畫在這一層的，
    // 不帶的話，淺色的頁面上白色的「＋」會看不見（樣式在 page.css 的 .main.has-theme）
    const main = $('#app').parentElement, th = window.PageKit.themeShape(p && p.theme);
    main.classList.toggle('has-theme', !!th);
    main.style.cssText = th ? window.PageKit.toneCss(window.PageKit.tone(th)) : '';
    // 上移、下移之後，把畫面捲到「被搬的那一塊還在原本的高度」：小工具列留在游標底下，可以連按；看起來是別的區塊讓開
    if (keep) {
      const el = keep.id === st.sel ? blockEl(keep.id) : null;
      if (el) scrollBy({ top: el.getBoundingClientRect().top - keep.top, behavior: 'instant' });
      keep = null;
    }
    place(false);
  }
  // 內容的大小變了（圖片載入、後台的資料到了、視窗換寬度）：重新就位
  new ResizeObserver(() => { if (!drag || !drag.on) place(false); }).observe($('#app'));
  addEventListener('resize', () => place(false));
  // 只有選取換了（外面沒有要重畫）
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.oo !== 'edit') return;
    st = e.data.edit || { sel: null, k: 1 };
    document.documentElement.style.setProperty('--pe-k', String(st.k || 1));
    document.documentElement.classList.toggle('pe-locked', !!st.locked);
    place(true);
    // reveal（查核點 5）：把選中的那一塊捲到看得到的地方。手機上設定欄滑上來、畫布變矮之後，選中的那一塊可能被擠到畫面外
    if (e.data.reveal && st.sel) { const el = blockEl(st.sel); if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  });

  /* ---------- 點：選取、小工具列、「＋」 ----------
     掛在最外層（window）、最早的階段：creator.js 會在 document 把畫布裡所有的點擊攔下來（按鈕與連結都不會動），這裡要比它早拿到 */
  let justDragged = false;
  const centre = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  // 有沒有過場正在跑：問 <html> 是不是在過場中（:active-view-transition）。
  // 不用 document.getAnimations()（業主版-FR-020）：Safari 的核心（iPhone 上每一種瀏覽器都是它）在頁面上有剛被拿掉、還帶著動畫的元素時，
  // 呼叫它會讓整頁當掉（「重複出現問題」）。不認得這個寫法的舊瀏覽器當成沒有過場
  const inMorph = () => { try { return document.documentElement.matches(':active-view-transition'); } catch { return false; } };
  addEventListener('click', (e) => {
    if (justDragged) { justDragged = false; return; }
    const t = e.target;
    // 過場進行中，點擊會落在整頁（<html>）上，不是真正的按鈕（不處理的話，連按兩次「上移」，第二下會被當成「點到空白」而取消選取）。
    // 把過場跳到結尾，等游標底下的東西回來（畫布是縮小顯示的，要等的格數比一般頁面多），再把這一下送給它
    // （外面那一頁的過渡也在跑的時候，這一下是外面轉送進來的，不是瀏覽器直接給的：一樣要處理，所以不看 isTrusted）
    if (t === document.documentElement && inMorph()) {
      const vt = document.activeViewTransition;
      if (!vt) return;   // 舊一點的瀏覽器問不到正在跑的過場：交給 shell.js（它會跳到結尾、再把點擊送過去）
      e.stopImmediatePropagation();
      e.preventDefault();
      try { vt.skipTransition(); } catch (err) { /* 已經結束了 */ }
      const x = e.clientX, y = e.clientY;
      const pass = (tries) => {
        const el = document.elementFromPoint(x, y);
        if (el && el !== document.documentElement && el !== document.body) { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y })); return; }
        if (tries > 0) requestAnimationFrame(() => pass(tries - 1));
      };
      pass(10);
      return;
    }
    if (!t.closest || st.locked) return;   // 被業主鎖住了：畫布只能看
    const act = t.closest('.pe__bar [data-act]');
    if (act) {
      if (act.disabled || !st.sel) return;
      const el = blockEl(st.sel);
      keep = el && (act.dataset.act === 'up' || act.dataset.act === 'down') ? { id: st.sel, top: el.getBoundingClientRect().top } : null;
      say({ oo: 'act', act: act.dataset.act, id: st.sel });
      return;
    }
    if (t.closest('.pe__bar')) return;
    const row = t.closest('[data-add-row]');
    if (row) { say({ oo: 'add', to: { row: Number(row.dataset.addRow) }, at: centre($('span', row)) }); return; }
    const cell = t.closest('[data-add-cell]');
    if (cell) { const c = cell.closest('.cpage__cell'); say({ oo: 'add', to: { rowId: c.closest('.cpage__row').dataset.row, cell: Number(c.dataset.cell) }, at: centre(cell) }); return; }
    const blk = t.closest('.cblk');
    if (blk) say({ oo: 'pick', id: blk.dataset.blk });
    else say({ oo: 'pick', id: null, part: headPart(e) });
  }, true);
  // 鍵盤（焦點在畫布裡的時候）：Esc 取消選取、Delete 刪掉選取的區塊
  addEventListener('keydown', (e) => {
    if (drag && e.key === 'Escape') { endDrag(false); return; }
    // ⌘Z 復原、⇧⌘Z（或 Ctrl+Y）重做：復原的紀錄在外面那一頁，轉給它（業主版-FR-023）
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) { e.preventDefault(); say({ oo: 'key', key: e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo' }); return; }
    if (!st.sel || st.locked) return;
    if (e.key === 'Escape') say({ oo: 'pick', id: null });
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !$('[data-act="del"]', bar).disabled) { e.preventDefault(); say({ oo: 'act', act: 'del', id: st.sel }); }
  }, true);

  /* ---------- 拖曳（滑鼠）----------
     按住把手（或直接按住一個區塊）移動超過 6 才算拖：拖的時候其他區塊都不動，只有一條插入線跟著游標；
     放開之後回報要放到哪裡，外面改好版面再送回來，所有區塊一起滑到新的位置。 */
  let drag = null;   // { id, x0, y0, on 開始拖了沒, slot 現在會放到哪裡, chip 跟著游標的小標籤, raf 自動捲動 }
  function slotAt(x, y) {
    const rows = $$('.cpage__rows > .cpage__row').map((el) => ({ el, r: el.getBoundingClientRect() }));
    const box = $('.cpage__rows');
    if (!box) return null;
    const hit = rows.find((w) => y >= w.r.top && y <= w.r.bottom);
    if (hit) {
      // 游標在某一列裡：看是哪一欄，再看落在那一欄的哪兩塊中間
      const cells = $$(':scope > .cpage__cell', hit.el);
      let ci = cells.findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right; });
      if (ci < 0) ci = x < cells[0].getBoundingClientRect().left ? 0 : cells.length - 1;
      const cr = cells[ci].getBoundingClientRect(), blocks = $$(':scope > .cblk', cells[ci]);
      let at = blocks.length, ly = blocks.length ? blocks.at(-1).getBoundingClientRect().bottom + 12 : cr.top + Math.min(48, cr.height / 2);
      for (let i = 0; i < blocks.length; i++) { const r = blocks[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { at = i; ly = r.top - 12; break; } }
      return { to: { rowId: hit.el.dataset.row, cell: ci, at }, x: cr.left, w: cr.width, y: ly };
    }
    // 游標在列與列之間（或最上面、最下面）：變成新的一列。線和整個內容一樣寬，和「放進某一欄」分得出來
    let n = rows.findIndex((w) => y < w.r.top);
    if (n < 0) n = rows.length;
    const prev = rows[n - 1], next = rows[n], b = box.getBoundingClientRect();
    const ly = prev && next ? (prev.r.bottom + next.r.top) / 2 : next ? next.r.top - 28 : prev ? prev.r.bottom + 36 : b.top + 20;
    return { to: { row: n }, x: b.left, w: b.width, y: ly };
  }
  function showLine(s) {
    if (!s) { line.hidden = true; return; }
    const r = local({ left: s.x, top: s.y, width: s.w, height: 0 });
    Object.assign(line.style, { left: px(r.left), top: px(r.top), width: px(r.width) });
    line.hidden = false;
  }
  function startDrag(e) {
    drag.on = true;
    document.documentElement.classList.add('pe-dragging');
    const el = blockEl(drag.id), b = page ? K.blockById(page, drag.id) : null;
    if (el) el.classList.add('is-dragged');
    ring.hidden = bar.hidden = true;
    drag.chip = document.createElement('div');
    drag.chip.className = 'pe__chip';
    drag.chip.textContent = b && K.BLOCKS[b.type] ? K.BLOCKS[b.type].name : '區塊';
    document.body.appendChild(drag.chip);
    // 游標靠近畫面的上下邊：畫面跟著捲
    const tick = () => {
      if (!drag || !drag.on) return;
      const edge = 72, y = drag.y, step = y < edge ? -Math.ceil((edge - y) / 6) : y > innerHeight - edge ? Math.ceil((y - (innerHeight - edge)) / 6) : 0;
      if (step) { scrollBy({ top: step, behavior: 'instant' }); drag.slot = slotAt(drag.x, drag.y); showLine(drag.slot); }
      drag.raf = requestAnimationFrame(tick);
    };
    drag.raf = requestAnimationFrame(tick);
    moveDrag(e);
  }
  function moveDrag(e) {
    drag.x = e.clientX; drag.y = e.clientY;
    Object.assign(drag.chip.style, { left: px(e.clientX + 14), top: px(e.clientY + 14) });
    drag.slot = slotAt(e.clientX, e.clientY);
    showLine(drag.slot);
  }
  function endDrag(drop) {
    const d = drag;
    drag = null;
    if (!d) return;
    if (!d.on) return;
    cancelAnimationFrame(d.raf);
    document.documentElement.classList.remove('pe-dragging');
    if (d.chip) d.chip.remove();
    line.hidden = true;
    const el = blockEl(d.id);
    if (el) el.classList.remove('is-dragged');
    justDragged = true;                                   // 放開之後瀏覽器還會送一個點擊：那一下不算
    setTimeout(() => { justDragged = false; }, 0);
    if (drop && d.slot) say({ oo: 'drop', id: d.id, to: d.slot.to });
    else placeRing(false);
  }
  // 瀏覽器自己的「拖圖片、拖連結」要關掉：不然按住卡片或圖片一拖，瀏覽器接手去拖那張圖，這裡的拖曳就被打斷了
  addEventListener('dragstart', (e) => e.preventDefault(), true);
  addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType === 'touch' || !e.target.closest || st.locked) return;
    const onBar = e.target.closest('.pe__bar');
    if (onBar && !e.target.closest('[data-grip]')) return;                    // 小工具列上的按鈕
    const blk = e.target.closest('.cblk');
    const id = onBar ? st.sel : blk ? blk.dataset.blk : null;
    if (!id) return;
    drag = { id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false };
  }, true);
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.on) { if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return; startDrag(e); return; }
    moveDrag(e);
  }, true);
  addEventListener('pointerup', () => endDrag(true), true);
  addEventListener('pointercancel', () => endDrag(false), true);
  addEventListener('blur', () => endDrag(false));

  window.PageEdit = { sync };
})();
