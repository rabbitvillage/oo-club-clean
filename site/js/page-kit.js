/*
 * 版面的共用規則（業主版-FR-013）：創作者頁的版面怎樣算合規、預設的版面、草稿和發佈的那一份差幾處、
 *                                 加刪搬移區塊、文字區塊的格式
 * ------------------------------------------------------------
 * 瀏覽器與後台用同一份：
 *   - 瀏覽器：一般的 <script src="js/page-kit.js">，載入之後是 window.PageKit。
 *     創作者頁一載入就要用它畫畫面（不能等），所以不是模組（site/js/mkv.js 那種要用時才載入的寫法在這裡不合用）。
 *   - 後台：backend/page-rules.js 載入這個檔，把 globalThis.PageKit 轉交出去。
 * 所以這裡只能用到處都有的東西：不碰 document、不碰網路、不碰資料庫。
 *
 * 版面的樣子（存進資料庫的 JSON）：
 *   { v: 1,
 *     head:  { name, about, tagline, avatar, cover }
 *                                       只有草稿有：創作者這一次改過的那幾項（沒改的不放）。發佈時才寫回創作者的資料，
 *                                       所以業主改過的名稱不會被舊的草稿蓋掉。avatar 頭像、cover 封面是圖片代號（null = 拿掉）
 *     links: [{ label, url }]           頁首的連結，最多 5 個
 *     theme: { bg, ink, accent }        自訂的三個顏色（查核點 4）：背景、文字、強調色，都是 #rrggbb。null = 網站原本的顏色
 *     rows:  [{ id, cols: [2, 1], cells: [[區塊…], [區塊…]] }]
 *                                       一列一列；cols 是每一欄的寬度比例；cells 是每一欄由上到下的區塊
 *     noPlans: true                     創作者自己把「方案」區塊拿掉了（業主版-FR-022）：有販售中的方案也不再自動補回來。
 *                                       只在頁面上沒有方案區塊時才有；把方案區塊加回去就拿掉這個記號
 *   }
 * 區塊（查核點 3）：{ id, type, bg, …各種區塊自己的欄位 }
 *   bg 底色（查核點 4，選填；留白與分隔線沒有）：'soft' 淡淡的一層、'tint' 帶一點強調色、'flip' 用文字色當底，
 *      這三種跟著整頁的顏色算；或是自己挑的 #rrggbb
 *   內建的（內容是系統的資料）：
 *     about  介紹        —
 *     plans  方案        —
 *     videos 影片        series 只放哪個系列（不放 = 全部）、order: 'old' 舊的在前（不放 = 新的在前）
 *     picks  精選影片    videos: [影片代號…]，最多 6 支，照這個順序
 *     level  我的等級    —
 *   自訂的：
 *     text   文字        title 標題（可以空）、body 內文（格式見 richHtml）
 *     pics   圖片        items: [{ img 圖片代號, caption 說明, url 連結 }]，最多 4 張
 *     video  單支影片    video 影片代號
 *     button 按鈕        label 文字、url 連結
 *     space  留白        size: 's' | 'm' | 'l'（24、48、96）
 *     line   分隔線      —
 *   這裡只檢查「長得對不對」。影片、圖片是不是這位創作者自己的，由後台對資料庫檢查（backend/page-store.js）。
 * 代號（列與區塊的 id）會寫進網頁的屬性與樣式裡，所以只收「小寫字母開頭、後面 5～11 個小寫字母或數字」。
 */
(function (root) {
  'use strict';

  // 上限。字數照「看到的字」算（一個中文字、一個表情符號都算 1）
  const LIMITS = { name: 40, about: 2000, tagline: 80, links: 5, linkLabel: 20, url: 500, rows: 40, bytes: 60000,
    title: 60, body: 2000, caption: 80, button: 20, pics: 4, picks: 6 };
  // 一列可以分成的欄寬比例
  const COLS = [[1], [1, 1], [2, 1], [1, 2], [1, 1, 1]];
  // 區塊的種類（照「區塊清單」裡的順序）。once：一頁只能放一個；group：built 內建、own 自訂
  const BLOCKS = {
    about: { name: '介紹', once: true, group: 'built' },
    plans: { name: '方案', once: true, group: 'built' },
    videos: { name: '影片', group: 'built' },
    picks: { name: '精選影片', group: 'built' },
    level: { name: '我的等級', once: true, group: 'built' },
    text: { name: '文字', group: 'own' },
    pics: { name: '圖片', group: 'own' },
    video: { name: '單支影片', group: 'own' },
    button: { name: '按鈕', group: 'own' },
    space: { name: '留白', group: 'own', bg: false },
    line: { name: '分隔線', group: 'own', bg: false },
  };
  // 留白的三種大小（像素）
  const SPACES = { s: 24, m: 48, l: 96 };
  const ID = /^[a-z][0-9a-z]{5,11}$/;
  // 圖片（查核點 2）。代號是 i 加 10 個十六進位的字（後台給的）。
  // 上傳前瀏覽器先重新壓一次：頭像裁成正方形、邊長最多 side；封面與圖片長邊最多 long。後台不收超過 maxSide、maxPixels 的圖
  const IMG = /^i[0-9a-f]{10}$/;
  const IMAGES = { types: ['image/png', 'image/jpeg', 'image/webp', 'image/avif'], kinds: ['avatar', 'cover', 'pic'], side: 512, long: 2560, maxSide: 8192, maxPixels: 20000000 };
  // 影片的代號（12 個十六進位的字）、系列的代號
  const VID = /^[0-9a-f]{12}$/;
  const SERIES = /^[0-9a-z]{1,24}$/;
  // 只認自己列出來的那幾種：不這樣查的話，種類寫成 constructor、__proto__ 這類每個物件天生就有的名字，也會被當成「有這一種」
  const own = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // 不合規時丟出的錯誤：status 400；field 是哪一欄（name、links、rows…），畫面用它決定寫在哪裡
  const fail = (message, field) => Object.assign(new Error(message), { status: 400, field });
  const cut = (s, max) => [...s].slice(0, max).join('');
  const plain = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  // 一行的文字：換行與連續的空白收成一個空白
  const oneLine = (v, max) => cut(plain(v).replace(/\s+/g, ' ').trim(), max);
  // 可以換行的文字：行尾的空白拿掉，連續三行以上的空行收成兩行
  const multi = (v, max) => cut(plain(v).replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(), max);
  const filled = (v) => v !== undefined && v !== null && v !== '';

  // 連結只收 http、https 開頭的完整網址。合規就回傳整理過的網址，不合規回傳空字串
  function goodUrl(v) {
    const s = String(v ?? '').trim();
    if (!s || s.length > LIMITS.url || /[\s<>"'`\\]/.test(s)) return '';
    let u;
    try { u = new URL(s); } catch (e) { return ''; }
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : '';
  }

  // 新的代號：一個字母加 6 個小寫字母或數字（例如 b3k9x0q）
  function newId(prefix) {
    const b = new Uint8Array(6);
    root.crypto.getRandomValues(b);
    return (prefix || 'b') + [...b].map((x) => (x % 36).toString(36)).join('');
  }

  // 預設的版面：原本固定的排法（介紹、我的等級、方案、影片）。還沒自訂過的創作者，編輯就從這一份開始
  const defaultPage = () => ({
    v: 1, links: [], theme: null,
    rows: [
      { id: 'rintro0', cols: [1], cells: [[{ id: 'babout0', type: 'about' }, { id: 'blevel0', type: 'level' }]] },
      { id: 'rplans0', cols: [1], cells: [[{ id: 'bplans0', type: 'plans' }]] },
      { id: 'rvideo0', cols: [1], cells: [[{ id: 'bvideo0', type: 'videos' }]] },
    ],
  });

  const blocksOf = (page) => ((page && page.rows) || []).flatMap((r) => r.cells.flat());
  const hasBlock = (page, type) => blocksOf(page).some((b) => b.type === type);
  const blockById = (page, id) => blocksOf(page).find((b) => b.id === id) || null;
  // 這份版面用到哪些圖片（代號）：頭像、封面、圖片區塊的每一張。清掉沒人用的圖、檢查是不是自己的圖，都靠它
  const imageIds = (page) => [
    page && page.head && page.head.avatar, page && page.head && page.head.cover,
    ...blocksOf(page).filter((b) => b.type === 'pics' && Array.isArray(b.items)).flatMap((b) => b.items.map((it) => it && it.img)),
  ].filter((x) => typeof x === 'string' && IMG.test(x));
  // 這份版面用到哪些影片（代號）：精選影片與單支影片挑的那幾支。後台用它檢查是不是這位創作者自己的影片
  const videoIds = (page) => blocksOf(page).flatMap((b) => (b.type === 'picks' && Array.isArray(b.videos) ? b.videos : b.type === 'video' ? [b.video] : []))
    .filter((x) => typeof x === 'string' && VID.test(x));
  // 欄寬比例 → 樣式（grid-template-columns）。每一欄都可以縮到 0，內容太寬也不會把整列撐破
  const colsCss = (cols) => cols.map((n) => `minmax(0, ${n}fr)`).join(' ');

  /* ---------- 顏色（查核點 4） ----------
     創作者挑的是三個顏色（背景、文字、強調色）和每個區塊的底色；其他的顏色都由這裡算，所以不管怎麼挑，字都看得清楚：
       - 對比照 WCAG 的算法（兩個顏色的相對亮度，1 : 1 到 21 : 1）。
       - 文字和背景的對比不到 4.5 : 1 不能存（「字會看不清楚」）；強調色和背景不到 3 : 1 不能存（按鈕、進度條會看不出來）。
       - 次要的文字是文字色變淡（網站原本是 56%、最淡的 45%）；變淡之後對比不到 4.5 : 1，就淡得少一點，直到夠為止。
       - 按鈕上的字、連結的顏色、設了底色的區塊裡的字，照那一塊的底色挑看得清楚的（tone）。
     次要的文字要在兩種地方都夠：直接放在底色上，和「方案卡那種再疊一層淡淡的底（文字色的 8%）」上（通常後者比較不利，
     但文字色與底色的色相差很多的時候不一定，所以兩種都算）。
     只有一種情況卡片上的字會略低於 4.5：創作者挑的文字與背景本身就只有 4.5～5 : 1（存得進去的最低限度），
     這時候卡片上連主要的文字都只有 4.1 左右——次要的文字就不再變淡，和主要的文字一樣濃。 */
  const HEX = /^#[0-9a-f]{6}$/;
  // 只收 #rrggbb 這種文字（大寫會轉成小寫）。先看是不是文字再比對：陣列、物件轉成文字可能剛好長得像
  const hex = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return HEX.test(s) ? s : ''; };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const toHex = (list) => '#' + list.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  // 相對亮度（0 黑～1 白）與對比（1～21）
  const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  function contrast(a, b) {
    const x = hex(a), y = hex(b);
    if (!x || !y) return 0;
    const la = lum(x), lb = lum(y);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  // 把 over 用 alpha 的透明度疊在 under 上面，看起來是什麼顏色
  const mix = (under, over, alpha) => { const u = rgb(under), o = rgb(over); return toHex(u.map((n, i) => n + (o[i] - n) * alpha)); };
  const CONTRAST = { text: 4.5, mark: 3 };
  // 網站原本的顏色（glass.css 開頭）。沒有自訂顏色的頁面，區塊的底色照它算
  const SITE_THEME = Object.freeze({ bg: '#0b0b0c', ink: '#ffffff', accent: '#ffffff' });
  const FADE = { ink2: 0.56, ink3: 0.45 };   // 網站原本的：次要文字、最淡的文字，各是文字色的幾成
  const FILL = 0.08;                          // 方案卡、等級條那種淡淡的底：文字色的幾成（和 page.css 的 --fill 同一個數字）
  const FOCUS = '#0a84ff';                    // 網站原本鍵盤操作的外框（藍色）；畫布裡選取的外框也是它
  // 現成的六組（前四組深色、後兩組淺色）
  const PRESETS = [
    { id: 'sea', name: '深海', bg: '#0f1b2b', ink: '#f3efe6', accent: '#e8b86d' },
    { id: 'forest', name: '森林', bg: '#0f1f1a', ink: '#eef2ea', accent: '#8fd3a2' },
    { id: 'wine', name: '酒紅', bg: '#241016', ink: '#f7ece8', accent: '#ff9d85' },
    { id: 'graphite', name: '石墨', bg: '#1c1c1e', ink: '#f5f5f7', accent: '#7cc4ff' },
    { id: 'paper', name: '米白', bg: '#f6f1e7', ink: '#1f1b16', accent: '#a8431f' },
    { id: 'mist', name: '霧灰', bg: '#eef1f4', ink: '#14181d', accent: '#1f5fd1' },
  ];
  // 區塊底色裡「跟著整頁的顏色算」的三種
  const BG_ROLES = ['soft', 'tint', 'flip'];

  // 三個顏色的格式對不對（不看對比）。對就回傳整理過的那一份，不對回傳 null
  function themeShape(v) {
    if (!v || typeof v !== 'object') return null;
    const out = { bg: hex(v.bg), ink: hex(v.ink), accent: hex(v.accent) };
    return out.bg && out.ink && out.accent ? out : null;
  }
  // 這三個顏色能不能存：回傳不能存的原因（可以存是空字串）
  function themeProblem(theme) {
    const t = themeShape(theme);
    if (!t) return '顏色的格式不對。';
    if (contrast(t.ink, t.bg) < CONTRAST.text) return '字會看不清楚：文字和背景的顏色太接近了，請把其中一個調深或調淺一點。';
    if (contrast(t.accent, t.bg) < CONTRAST.mark) return '強調色和背景太接近，按鈕會看不出來，請換一個深淺差多一點的。';
    return '';
  }
  // 送來的三個顏色 → 合規的一份（null、沒給 = 網站原本的顏色）；不合規丟出錯誤（field: 'theme'）
  function cleanTheme(v) {
    if (v === null || v === undefined) return null;
    const why = themeProblem(v);
    if (why) throw fail(why, 'theme');
    return themeShape(v);
  }
  // 現在的三個顏色是不是現成的某一組：回傳那一組的代號；沒有自訂是 'site'；自己挑的是空字串
  function presetOf(theme) {
    if (!theme) return 'site';
    const t = themeShape(theme);
    const hit = t && PRESETS.find((p) => p.bg === t.bg && p.ink === t.ink && p.accent === t.accent);
    return hit ? hit.id : '';
  }
  // 區塊的底色實際上是什麼顏色（#rrggbb）。沒有、不對回傳空字串
  function blockBg(theme, bg) {
    const t = themeShape(theme) || SITE_THEME;
    if (bg === 'soft') return mix(t.bg, t.ink, 0.08);
    if (bg === 'tint') return mix(t.bg, t.accent, 0.22);
    if (bg === 'flip') return t.ink;
    return hex(bg);
  }
  // 文字色最少要幾成濃，疊在 grounds 這幾種底上都有 4.5 : 1（從 floor 起跳，一次加 1%；到十成還不夠就是十成）
  function needFade(ink, grounds, floor) {
    for (let n = Math.round(floor * 100); n < 100; n += 1) if (grounds.every((g) => contrast(mix(g, ink, n / 100), g) >= CONTRAST.text)) return n / 100;
    return 1;
  }
  /*
   * 在某個底色上要用哪些顏色畫。surface 不給 = 整頁（底色是背景色）；給 = 設了底色的區塊。
   * 回傳 { bg 底色, ink 文字, a2 次要文字幾成濃, a3 最淡的文字幾成濃, accent 按鈕與進度條, on 按鈕上的字, link 連結, focus 鍵盤操作的外框 }
   *   - 區塊裡的字：整頁的文字色看不清楚，就換成整頁的背景色（淺底配深字）；兩個都不行用黑或白（一定有一個夠）
   *   - 區塊裡的強調色：和這個底色太接近（不到 3 : 1），按鈕改用這一塊的文字色
   *   - 按鈕上的字：底色、文字色裡挑一個在強調色上看得清楚的，都不行用黑或白
   *   - 連結：強調色夠清楚（4.5 : 1）就用強調色，不夠用文字色（連結都有底線，不只靠顏色分辨）
   *   - 鍵盤操作的外框：網站原本的藍色在這個底色上看得出來（3 : 1）就用藍色，不然用文字色
   * 整頁的文字色照創作者挑的畫（對比不夠也照畫：編輯的時候要看得到自己挑成什麼樣子，存的時候才擋）
   */
  function tone(theme, surface) {
    const t = themeShape(theme) || SITE_THEME;
    const bg = surface === undefined || surface === null ? t.bg : hex(surface);
    if (!bg) return null;
    const blackOrWhite = (on) => (contrast('#000000', on) >= contrast('#ffffff', on) ? '#000000' : '#ffffff');
    const ink = bg === t.bg ? t.ink : [t.ink, t.bg].find((c) => contrast(c, bg) >= CONTRAST.text) || blackOrWhite(bg);
    const accent = contrast(t.accent, bg) >= CONTRAST.mark || bg === t.bg ? t.accent : ink;
    const on = [bg, ink].find((c) => contrast(c, accent) >= CONTRAST.text) || blackOrWhite(accent);
    const link = contrast(accent, bg) >= CONTRAST.text ? accent : ink;
    // 次要的文字：照網站原本的濃度（56%）；在卡片那種淡淡的底上不夠清楚，就濃一點。
    // 最淡的文字（只用在直接放在底色上的小字與線條）：照網站原本的做法對底色算（45% 起跳），而且不會比次要的文字濃
    const a2 = needFade(ink, [bg, mix(bg, ink, FILL)], FADE.ink2);
    const a3 = Math.min(a2, needFade(ink, [bg], FADE.ink3));
    return { bg, ink, a2, a3, accent, on, link, focus: contrast(FOCUS, bg) >= CONTRAST.mark ? FOCUS : ink };
  }
  // tone 的結果 → 寫在元素上的樣式（style 屬性）。裡面只有這裡自己組出來的 #rrggbb 與數字
  const toneCss = (tn) => (tn ? `--pg-bg:${tn.bg};--pg-ink:${rgb(tn.ink).join(', ')};--pg-a2:${tn.a2};--pg-a3:${tn.a3};--pg-accent:${tn.accent};--pg-on:${tn.on};--pg-link:${tn.link};--pg-focus:${tn.focus}` : '');
  // 把顏色都拿掉（全站規則不開放自訂顏色的時候）：三個顏色變回網站原本的、每個區塊的底色拿掉
  function stripColors(page) {
    if (!page) return page;
    return { ...page, theme: null, rows: (page.rows || []).map((r) => ({ ...r, cells: r.cells.map((cell) => cell.map((b) => { if (!b || b.bg === undefined) return b; const { bg, ...rest } = b; return rest; })) })) };
  }

  /* ---------- 文字區塊的格式 ----------
     只有四樣：**粗體**、[文字](https://網址)、每行開頭「- 」是清單、空一行是新的一段（一段裡的換行照樣換行）。
     其他一律當成文字：先把每個字轉成安全的字（< 變成 &lt;…），再加上自己的標籤，所以寫進來的 HTML 不會被執行。
     連結只收 http、https（goodUrl），一律另開分頁、不帶來源。 */
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LINK = /^\[([^\[\]\n]{1,200})\]\(([^()\s]{1,500})\)/;
  function inline(s, links) {
    let out = '';
    for (let i = 0; i < s.length;) {
      if (s.startsWith('**', i)) {
        const j = s.indexOf('**', i + 2);
        if (j > i + 2) { out += '<strong>' + inline(s.slice(i + 2, j), links) + '</strong>'; i = j + 2; continue; }
      }
      if (links && s[i] === '[') {
        const m = LINK.exec(s.slice(i));
        const url = m ? goodUrl(m[2]) : '';
        if (url) { out += `<a href="${escHtml(url)}" target="_blank" rel="noopener nofollow">${inline(m[1], false)}</a>`; i += m[0].length; continue; }
      }
      out += escHtml(s[i]);
      i += 1;
    }
    return out;
  }
  // 內文 → 安全的 HTML。o.links === false：連結不變成可以點的（網站不開放站外連結時）
  function richHtml(text, o) {
    const links = !(o && o.links === false);
    const out = [];
    let para = [], list = [];
    const endPara = () => { if (para.length) out.push('<p>' + para.map((l) => inline(l, links)).join('<br>') + '</p>'); para = []; };
    const endList = () => { if (list.length) out.push('<ul>' + list.map((l) => '<li>' + inline(l, links) + '</li>').join('') + '</ul>'); list = []; };
    for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      const l = raw.trim();
      const item = /^[-*•]\s+(.+)$/.exec(l);
      if (item) { endPara(); list.push(item[1]); }
      else if (!l) { endPara(); endList(); }
      else { endList(); para.push(l); }
    }
    endPara(); endList();
    return out.join('');
  }
  // 內文裡有沒有寫連結
  const hasLink = (text) => /\[[^\[\]\n]{1,200}\]\(\s*https?:/i.test(String(text ?? ''));
  // 內文裡的連結 [文字](網址) 換回只剩文字（和 richHtml 認同一種寫法：網址合規的才算連結）
  const unlink = (text) => String(text ?? '').replace(/\[([^\[\]\n]{1,200})\]\(([^()\s]{1,500})\)/g, (all, label, url) => (goodUrl(url) ? label : all));
  /*
   * 把站外連結都拿掉（查核點 6）：全站規則關掉「可以放站外連結」的時候，觀眾看到的那一份先過這裡，所以業主一關就生效。
   * 頁首的連結全部拿掉；按鈕的連結清空（沒有連結的按鈕頁面上不畫）；圖片的連結拿掉；內文裡的連結只留文字。
   * 創作者存的資料不動：業主再打開，連結就回來
   */
  function stripLinks(page) {
    if (!page) return page;
    return { ...page, links: [], rows: (page.rows || []).map((r) => ({ ...r, cells: r.cells.map((cell) => cell.map((b) => {
      if (!b) return b;
      if (b.type === 'button') return { ...b, url: '' };
      if (b.type === 'text') return { ...b, body: unlink(b.body) };
      if (b.type === 'pics' && Array.isArray(b.items)) return { ...b, items: b.items.map((it) => { if (!it || it.url === undefined) return it; const { url, ...rest } = it; return rest; }) };
      return b;
    })) })) };
  }

  /* ---------- 整理與檢查 ---------- */
  const NO_LINKS = '這個網站目前不開放放站外連結。';
  function cleanBlock(b, seen, R) {
    if (!b || typeof b !== 'object') throw fail('區塊的格式不對。', 'rows');
    const spec = own(BLOCKS, b.type) ? BLOCKS[b.type] : null;
    if (!spec) throw fail('沒有這一種區塊。', 'rows');
    if (!ID.test(String(b.id || '')) || seen.ids.has(b.id)) throw fail('區塊的代號不對。', 'rows');
    seen.ids.add(b.id);
    if (spec.once) {
      if (seen.once.has(b.type)) throw fail(`「${spec.name}」一頁只能放一個。`, 'rows');
      seen.once.add(b.type);
    }
    const out = { id: b.id, type: b.type };
    // 哪一塊不合規：畫面用 block 找到那一塊（錯誤訊息裡也寫出是哪一種區塊）
    const bad = (message) => Object.assign(fail(`「${spec.name}」區塊：${message}`, 'rows'), { block: b.id });
    // 底色（查核點 4）：三種跟著整頁算的，或自己挑的 #rrggbb。留白與分隔線沒有底色；網站不開放自訂顏色時一律不留
    if (filled(b.bg) && spec.bg !== false && R.colors !== false) {
      const bg = typeof b.bg === 'string' && BG_ROLES.includes(b.bg) ? b.bg : hex(b.bg);
      if (!bg) throw bad('底色不對。');
      out.bg = bg;
    }
    const link = (v, what) => {
      const url = goodUrl(v);
      if (!url) throw bad(`${what}要是 http:// 或 https:// 開頭的完整網址。`);
      if (R.links === false) throw bad(NO_LINKS);
      return url;
    };
    if (b.type === 'videos') {
      if (filled(b.series)) {
        if (!(typeof b.series === 'string' && SERIES.test(b.series))) throw bad('沒有這個系列。');
        out.series = b.series;
      }
      if (b.order === 'old') out.order = 'old';
    } else if (b.type === 'picks') {
      const list = Array.isArray(b.videos) ? b.videos : [];
      if (list.length > LIMITS.picks) throw bad(`最多挑 ${LIMITS.picks} 支。`);
      const got = new Set();
      out.videos = list.map((v) => {
        if (!(typeof v === 'string' && VID.test(v)) || got.has(v)) throw bad('挑的影片不對。');
        got.add(v);
        return v;
      });
    } else if (b.type === 'video') {
      if (filled(b.video)) {
        if (!(typeof b.video === 'string' && VID.test(b.video))) throw bad('挑的影片不對。');
        out.video = b.video;
      }
    } else if (b.type === 'text') {
      out.title = oneLine(b.title, LIMITS.title);
      out.body = multi(b.body, LIMITS.body);
      if (R.links === false && hasLink(out.body)) throw bad(NO_LINKS);
    } else if (b.type === 'pics') {
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length > LIMITS.pics) throw bad(`最多放 ${LIMITS.pics} 張。`);
      out.items = items.map((it) => {
        if (!it || typeof it !== 'object' || !(typeof it.img === 'string' && IMG.test(it.img))) throw bad('圖片不對。');
        const o = { img: it.img };
        const caption = oneLine(it.caption, LIMITS.caption);
        if (caption) o.caption = caption;
        if (filled(it.url)) o.url = link(it.url, '圖片的連結');
        return o;
      });
    } else if (b.type === 'button') {
      out.label = oneLine(b.label, LIMITS.button);
      out.url = filled(b.url) ? link(b.url, '連結') : '';
    } else if (b.type === 'space') {
      out.size = own(SPACES, b.size) ? b.size : 'm';
    }
    return out;
  }

  /*
   * 把送來的版面整理成合規的一份；不合規就丟出錯誤（message 給人看，field 是哪一欄，block 是哪一塊）。
   * 文字太長的直接截掉（和網站其他欄位一樣）；結構不對的（太多連結、沒有這種區塊、網址不對…）不猜，直接說。
   * rules：全站規則裡「版面」那一組（backend/club-rules.js 的 page）：maxBlocks 一頁最多幾個區塊、links 可不可以放站外連結、
   *        colors 可不可以自訂顏色（不可以的時候，送來的顏色不算數，直接拿掉，不當成錯誤：創作者不用為了存別的東西先去清顏色）
   */
  function cleanPage(input, opts) {
    const R = (opts && opts.rules) || {};
    const p = input && typeof input === 'object' ? input : null;
    if (!p || p.v !== 1) throw fail('版面的格式不對。');
    const out = { v: 1 };

    if (p.head && typeof p.head === 'object') {
      const h = {};
      if (p.head.name !== undefined) {
        h.name = oneLine(p.head.name, LIMITS.name);
        if (!h.name) throw fail('創作者的名稱不能是空的。', 'name');
      }
      if (p.head.about !== undefined) h.about = multi(p.head.about, LIMITS.about);
      if (p.head.tagline !== undefined) h.tagline = oneLine(p.head.tagline, LIMITS.tagline);
      for (const k of ['avatar', 'cover']) {
        if (p.head[k] === undefined) continue;
        // 只收「圖片代號」這種文字。先看是不是文字再比對：不然陣列 ['i0123…'] 轉成文字剛好長得像代號，會被當成合規的存進去
        if (p.head[k] !== null && !(typeof p.head[k] === 'string' && IMG.test(p.head[k]))) throw fail(k === 'avatar' ? '頭像的圖片不對。' : '封面的圖片不對。', k);
        h[k] = p.head[k];
      }
      if (Object.keys(h).length) out.head = h;
    }

    const links = Array.isArray(p.links) ? p.links : [];
    if (links.length > LIMITS.links) throw fail(`連結最多 ${LIMITS.links} 個。`, 'links');
    if (links.length && R.links === false) throw fail(NO_LINKS, 'links');
    out.links = links.map((l, at) => {
      const label = oneLine(l && l.label, LIMITS.linkLabel), url = goodUrl(l && l.url);
      if (!url) throw Object.assign(fail('連結的網址要是 http:// 或 https:// 開頭的完整網址。', 'links'), { at });
      if (!label) throw Object.assign(fail('連結要有名稱。', 'links'), { at });
      return { label, url };
    });

    // 三個顏色（查核點 4）：對比不夠的存不進去
    out.theme = R.colors === false ? null : cleanTheme(p.theme);

    if (!Array.isArray(p.rows) || p.rows.length > LIMITS.rows) throw fail('版面的格式不對。', 'rows');
    const seen = { ids: new Set(), once: new Set() };
    let count = 0;
    out.rows = p.rows.map((r) => {
      if (!r || typeof r !== 'object' || !ID.test(String(r.id || '')) || seen.ids.has(r.id)) throw fail('列的代號不對。', 'rows');
      seen.ids.add(r.id);
      const cols = COLS.find((c) => Array.isArray(r.cols) && c.length === r.cols.length && c.every((n, i) => n === r.cols[i]));
      if (!cols) throw fail('沒有這種欄寬。', 'rows');
      if (!Array.isArray(r.cells) || r.cells.length !== cols.length || !r.cells.every(Array.isArray)) throw fail('欄數和內容對不上。', 'rows');
      return { id: r.id, cols: [...cols], cells: r.cells.map((cell) => cell.map((b) => { count += 1; return cleanBlock(b, seen, R); })) };
    });
    const max = Number.isInteger(R.maxBlocks) ? R.maxBlocks : 40;
    if (count > max) throw fail(`一頁最多 ${max} 個區塊。`, 'rows');
    // 創作者自己拿掉了方案區塊（業主版-FR-022）：只收 true，而且頁面上真的沒有方案區塊才留著
    if (p.noPlans === true && !hasBlock(out, 'plans')) out.noPlans = true;
    return out;
  }

  /*
   * 讀出來要給人看、給人編輯之前的整理。
   * plans：方案區塊現在有沒有東西要放（業主版-FR-026：有現在在賣的方案，或客製影片開著——客製影片卡也放在方案區塊裡）。
   *        由呼叫的人照 API 的值給（後台 backend/page-store.js 的 onSale：照收費方式的開關算，和創作者後台版面頁、創作者頁看到的是同一個判斷），這裡不另外判斷。
   *        有、而頁面上沒有「方案」區塊（發佈之後才開第一個方案、才打開客製影片），就在最後補一列：觀眾要找得到怎麼訂、怎麼提出需求。
   *        創作者自己拿掉的（noPlans，業主版-FR-022）不補：要不要給觀眾看方案，由創作者決定
   */
  function normalise(page, opts) {
    const p = { v: 1, links: (page && page.links) || [], theme: (page && page.theme) || null, rows: (page && page.rows) || [] };
    if (page && page.head) p.head = page.head;
    if (page && page.noPlans === true && !hasBlock(p, 'plans')) p.noPlans = true;
    if (opts && opts.plans && !p.noPlans && !hasBlock(p, 'plans')) {
      const used = new Set([...p.rows.map((r) => r.id), ...blocksOf(p).map((b) => b.id)]);
      const free = (base) => { for (let i = 0; ; i++) if (!used.has(base + i)) return base + i; };
      p.rows = [...p.rows, { id: free('rplans'), cols: [1], cells: [[{ id: free('bplans'), type: 'plans' }]] }];
    }
    return p;
  }

  /*
   * 草稿和發佈的那一份差幾處（畫面寫「有 3 處還沒發佈」）。
   * draft：草稿；live：發佈的那一份（還沒自訂過就拿預設版面來比）；now：創作者現在的 { name, about, tagline }
   * 算法：名稱、介紹、一句話、頭像、封面各算一處；連結算一處；顏色算一處；新增、改過、刪掉的區塊各算一處；只有搬位置或換欄數，算一處
   */
  function diffCount(draft, live, now) {
    let n = 0;
    const h = (draft && draft.head) || {}, cur = now || {};
    for (const k of ['name', 'about', 'tagline']) if (h[k] !== undefined && h[k] !== (cur[k] || '')) n += 1;
    for (const k of ['avatar', 'cover']) if (h[k] !== undefined && (h[k] || null) !== (cur[k] || null)) n += 1;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (!same((draft && draft.links) || [], (live && live.links) || [])) n += 1;
    if (!same((draft && draft.theme) || null, (live && live.theme) || null)) n += 1;
    const a = new Map(blocksOf(draft).map((b) => [b.id, JSON.stringify(b)]));
    const b = new Map(blocksOf(live).map((x) => [x.id, JSON.stringify(x)]));
    let blocks = 0;
    for (const [id, s] of a) if (b.get(id) !== s) blocks += 1;
    for (const id of b.keys()) if (!a.has(id)) blocks += 1;
    const shape = (p) => ((p && p.rows) || []).map((r) => [r.cols, r.cells.map((c) => c.map((x) => x.id))]);
    if (!blocks && !same(shape(draft), shape(live))) blocks = 1;
    return n + blocks;
  }

  /* ---------- 加、刪、複製、搬移區塊，換欄數（查核點 3） ----------
     每一個都不動傳進來的那一份，回傳新的一份（改到一半出錯，原本的還在）。
     整列都沒有區塊的列會自動拿掉；一列裡空著的欄留著（之後可以把區塊放進去）。 */
  // 一個區塊在哪裡：{ ri 第幾列, ci 第幾欄, bi 這一欄裡第幾個 }；找不到回傳 null
  function locate(page, id) {
    const rows = (page && page.rows) || [];
    for (let ri = 0; ri < rows.length; ri++) for (let ci = 0; ci < rows[ri].cells.length; ci++) {
      const bi = rows[ri].cells[ci].findIndex((b) => b.id === id);
      if (bi >= 0) return { ri, ci, bi };
    }
    return null;
  }
  const usedIds = (page) => new Set([...((page && page.rows) || []).map((r) => r.id), ...blocksOf(page).map((b) => b.id)]);
  function freshId(page, prefix) {
    const used = usedIds(page);
    for (;;) { const id = newId(prefix); if (!used.has(id)) return id; }
  }
  const tidy = (page) => ({ ...page, rows: page.rows.filter((r) => r.cells.some((c) => c.length)) });
  const rowOf = (page, b) => ({ id: freshId(page, 'r'), cols: [1], cells: [[b]] });
  // 這一種區塊一開始的樣子
  function newBlock(page, type) {
    const b = { id: freshId(page, 'b'), type };
    if (type === 'text') { b.title = ''; b.body = ''; }
    if (type === 'pics') b.items = [];
    if (type === 'picks') b.videos = [];
    if (type === 'button') { b.label = ''; b.url = ''; }
    if (type === 'space') b.size = 'm';
    return b;
  }
  // 能不能再放這一種：回傳不能放的原因（可以放是空字串）
  function cannotAdd(page, type, max) {
    if (!own(BLOCKS, type)) return '沒有這一種區塊。';
    if (BLOCKS[type].once && hasBlock(page, type)) return `「${BLOCKS[type].name}」已經在頁面上了，一頁只能放一個。`;
    if (blocksOf(page).length >= (Number.isInteger(max) ? max : 40)) return `一頁最多 ${Number.isInteger(max) ? max : 40} 個區塊。`;
    if (((page && page.rows) || []).length >= LIMITS.rows) return `一頁最多 ${LIMITS.rows} 列。`;
    return '';
  }
  // 放在哪裡：{ row: 第幾列的前面（等於列數 = 放在最後） } 開新的一列；{ rowId, cell, at } 放進那一列的那一欄（at 不給 = 放在最下面）
  function place(page, b, to) {
    const p = clone(page);
    if (to && typeof to.rowId === 'string') {
      const r = p.rows.find((x) => x.id === to.rowId);
      const cell = r && r.cells[to.cell];
      if (!cell) throw fail('沒有這個位置。', 'rows');
      cell.splice(Number.isInteger(to.at) ? Math.max(0, Math.min(to.at, cell.length)) : cell.length, 0, b);
    } else {
      const at = to && Number.isInteger(to.row) ? Math.max(0, Math.min(to.row, p.rows.length)) : p.rows.length;
      p.rows.splice(at, 0, rowOf(p, b));
    }
    return p;
  }
  // 加一個區塊。回傳 { page, id }
  function addBlock(page, type, to, max) {
    const why = cannotAdd(page, type, max);
    if (why) throw fail(why, 'rows');
    const b = newBlock(page, type);
    const out = place(page, b, to);
    if (type === 'plans') delete out.noPlans;   // 把方案區塊加回去：又照常顯示（業主版-FR-022）
    return { page: out, id: b.id };
  }
  // 拿掉一塊。拿掉的是「方案」就記下來（noPlans，業主版-FR-022）：之後有販售中的方案也不自動補回來
  function removeBlock(page, id) {
    const at = locate(page, id);
    if (!at) return page;
    const p = clone(page);
    const [gone] = p.rows[at.ri].cells[at.ci].splice(at.bi, 1);
    if (gone && gone.type === 'plans') p.noPlans = true;
    return tidy(p);
  }
  // 複製一塊，放在它的正下方。回傳 { page, id }
  function dupBlock(page, id, max) {
    const at = locate(page, id);
    if (!at) throw fail('找不到這一塊。', 'rows');
    const src = page.rows[at.ri].cells[at.ci][at.bi];
    const why = cannotAdd(page, src.type, max);
    if (why) throw fail(why, 'rows');
    const b = { ...clone(src), id: freshId(page, 'b') };
    const p = clone(page);
    p.rows[at.ri].cells[at.ci].splice(at.bi + 1, 0, b);
    return { page: p, id: b.id };
  }
  /*
   * 把一塊搬到別的位置（拖曳放開時用）。to 和 place 的一樣，位置都是照「搬之前」的版面算的：
   *   { row: n }             變成新的一列，放在原本第 n 列的前面（n = 列數：放在最後）
   *   { rowId, cell, at }    放進那一列那一欄的第 at 個前面（at 不給：放在最下面）
   */
  function moveBlock(page, id, to) {
    const from = locate(page, id);
    if (!from) return page;
    const p = clone(page);
    const [b] = p.rows[from.ri].cells[from.ci].splice(from.bi, 1);
    if (to && typeof to.rowId === 'string') {
      const r = p.rows.find((x) => x.id === to.rowId);
      const cell = r && r.cells[to.cell];
      if (!cell) throw fail('沒有這個位置。', 'rows');
      let at = Number.isInteger(to.at) ? to.at : cell.length + 1;
      // 同一欄裡往下搬：拿掉自己之後，後面的位置都往前一格
      if (r === p.rows[from.ri] && to.cell === from.ci && at > from.bi) at -= 1;
      cell.splice(Math.max(0, Math.min(at, cell.length)), 0, b);
      return tidy(p);
    }
    // 開新的一列：先記住「要放在哪一列的前面」（那一列的代號），整理完空的列再找它的位置
    const n = to && Number.isInteger(to.row) ? Math.max(0, Math.min(to.row, page.rows.length)) : page.rows.length;
    const before = n < page.rows.length ? page.rows[n].id : null;
    const q = tidy(p);
    const at = before ? q.rows.findIndex((r) => r.id === before) : q.rows.length;
    q.rows.splice(at < 0 ? Math.min(n, q.rows.length) : at, 0, rowOf(q, b));
    return q;
  }
  /*
   * 上移、下移（沒有拖曳的地方用，例如手機）。照看的順序走：
   *   同一欄裡還有上（下）一塊：和它對調
   *   不然，這一列還有左（右）邊的欄：搬到那一欄的最下面（最上面）
   *   不然，這一列還有別的區塊：自己變成新的一列，放在這一列的上面（下面）
   *   不然（這一列只有它）：整列和上（下）一列對調
   * 已經在最上面（最下面）就原樣回傳。
   */
  function shift(page, id, dir) {
    const at = locate(page, id);
    if (!at) return page;
    const p = clone(page), row = p.rows[at.ri], cell = row.cells[at.ci], up = dir < 0;
    const next = at.bi + dir;
    if (next >= 0 && next < cell.length) { [cell[at.bi], cell[next]] = [cell[next], cell[at.bi]]; return p; }
    const side = at.ci + dir;
    if (side >= 0 && side < row.cells.length) {
      const [b] = cell.splice(at.bi, 1);
      if (up) row.cells[side].push(b); else row.cells[side].unshift(b);
      return p;
    }
    if (row.cells.reduce((n, c) => n + c.length, 0) > 1) {
      const [b] = cell.splice(at.bi, 1);
      p.rows.splice(up ? at.ri : at.ri + 1, 0, rowOf(p, b));
      return p;
    }
    const other = at.ri + dir;
    if (other < 0 || other >= p.rows.length) return page;
    [p.rows[at.ri], p.rows[other]] = [p.rows[other], p.rows[at.ri]];
    return p;
  }
  const moveUp = (page, id) => shift(page, id, -1);
  const moveDown = (page, id) => shift(page, id, 1);
  // 這一塊還能不能往上（下）移
  const canShift = (page, id, dir) => shift(page, id, dir) !== page;
  // 換一列的欄數或欄寬。欄變少：多出來的那幾欄的區塊，接在剩下的最後一欄下面；欄變多：多的欄是空的
  function setCols(page, rowId, cols) {
    const want = COLS.find((c) => Array.isArray(cols) && c.length === cols.length && c.every((n, i) => n === cols[i]));
    if (!want) throw fail('沒有這種欄寬。', 'rows');
    const p = clone(page), r = p.rows.find((x) => x.id === rowId);
    if (!r) throw fail('找不到這一列。', 'rows');
    const cells = r.cells.slice(0, want.length);
    while (cells.length < want.length) cells.push([]);
    for (const extra of r.cells.slice(want.length)) cells[want.length - 1].push(...extra);
    r.cols = [...want];
    r.cells = cells;
    return p;
  }

  root.PageKit = { LIMITS, COLS, BLOCKS, SPACES, IMAGES, goodUrl, newId, defaultPage, blocksOf, hasBlock, blockById, imageIds, videoIds, colsCss, richHtml, cleanPage, normalise, diffCount,
    locate, newBlock, cannotAdd, addBlock, removeBlock, dupBlock, moveBlock, moveUp, moveDown, canShift, setCols,
    CONTRAST, SITE_THEME, PRESETS, BG_ROLES, hex, contrast, mix, themeShape, themeProblem, cleanTheme, presetOf, blockBg, tone, toneCss, stripColors, stripLinks };
})(globalThis);
