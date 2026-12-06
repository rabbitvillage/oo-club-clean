/*
 * 把版面畫成網頁（業主版-FR-013）：創作者頁與創作者後台「版面」頁的畫布共用（兩邊都是 site/js/creator.js 在畫）
 * ------------------------------------------------------------
 * 這裡只管外框：一列一列、每列幾欄、每欄由上到下有哪些區塊。
 * 每一種區塊裡面長什麼樣子，由呼叫的人給（blocks：區塊的種類 → 畫出這一塊的函式，拿到那一塊的資料，回傳 HTML 文字）。
 *   - 函式回傳空字串的區塊不畫（例如訪客沒有「我的等級」）；整列都沒有東西的列也不畫。
 *   - ids：區塊的種類 → 網頁上的 id（例如方案是 plans，別頁的連結靠它捲到那裡）。同一種有好幾個時，只有第一個有。
 *   - edit（查核點 3，只有畫布用）：編輯用的樣子。
 *       沒有東西的區塊也畫（一行留位），不然在畫布上看不到、選不到；
 *       空的欄、整列都空的列也畫：空的欄裡有一顆「＋」，按了把區塊加進這一欄；
 *       每一塊有自己的形變名字（blk-代號）：加、刪、搬移之後，每一塊從原本的位置滑到新的位置。
 *   - theme（查核點 4）：整頁的三個顏色（沒有自訂是 null）。設了底色的區塊照它算出「在這個底色上要用的顏色」
 *       （site/js/page-kit.js 的 tone），寫成這一塊自己的樣式變數；樣式在 site/css/page.css 的 .cblk.has-bg。
 * 列與區塊的代號只會是小寫字母與數字（site/js/page-kit.js 的規定），直接寫進屬性裡。
 */
(function () {
  const { PageKit } = window;
  const PLUS = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  function rowsHtml(page, blocks, opts) {
    const ids = (opts && opts.ids) || {}, used = new Set(), edit = !!(opts && opts.edit), theme = (opts && opts.theme) || null, fade = (opts && opts.fade) || '';
    return ((page && page.rows) || []).map((r) => {
      const cells = r.cells.map((cell) => cell.map((b) => {
        // 只畫呼叫的人自己列出來的種類（不認物件天生就有的名字，例如 constructor）
        let inner = Object.prototype.hasOwnProperty.call(blocks, b.type) ? blocks[b.type](b) : '';
        if (!inner && edit && Object.prototype.hasOwnProperty.call(PageKit.BLOCKS, b.type)) inner = `<p class="cblk__hollow">${PageKit.BLOCKS[b.type].name}：現在沒有東西可以顯示</p>`;
        if (!inner) return '';
        const id = ids[b.type] && !used.has(b.type) ? ` id="${ids[b.type]}"` : '';
        used.add(b.type);
        // 底色：只有認得的種類、而且那一種可以有底色（留白與分隔線沒有）。算不出顏色（底色寫得不對）就不畫底色
        const spec = Object.prototype.hasOwnProperty.call(PageKit.BLOCKS, b.type) ? PageKit.BLOCKS[b.type] : null;
        const tn = b.bg && spec && spec.bg !== false ? PageKit.tone(theme, PageKit.blockBg(theme, b.bg)) : null;
        // fade（只有畫布用）：這一次重畫，這一塊是「加上或拿掉底色」（多了、少了一圈內距，裡面的字都移了位置）：
        // 它在過場裡舊的先淡出、新的再淡入（page-edit.css 的 blk-fade），不然新舊兩份字會疊在一起
        const style = [tn ? PageKit.toneCss(tn) : '', edit ? `view-transition-name:blk-${b.id};view-transition-class:blk${b.id === fade ? ' blk-fade' : ''}` : ''].filter(Boolean).join(';');
        return `<div class="cblk cblk--${b.type}${tn ? ' has-bg' : ''}"${id} data-blk="${b.id}"${style ? ` style="${style}"` : ''}>${inner}</div>`;
      }).join(''));
      if (!edit && !cells.some(Boolean)) return '';
      return `<div class="cpage__row" data-row="${r.id}" style="--cols:${PageKit.colsCss(r.cols)}">${cells.map((c, i) => `<div class="cpage__cell${c ? '' : ' is-empty'}" data-cell="${i}">${
        c || (edit ? `<button class="cblk__add" type="button" data-add-cell aria-label="在這一欄加一個區塊">${PLUS}</button>` : '')}</div>`).join('')}</div>`;
    }).join('');
  }

  window.PageView = { rowsHtml };
})();
