// 版面的畫面檢查共用的兩段「在網頁裡執行的程式」（業主版-FR-013 查核點 4）：tests/page-ui.mjs 與 tests/page-mobile.mjs 都用。
// 兩段都是文字：檢查把它送進瀏覽器（或送進畫布那個小頁面）執行，拿回結果。
// 這裡不放任何會改資料的東西，只讀畫面。

/*
 * 一頁實際畫出來的顏色（創作者頁與畫布都能用）：
 *   themed 卡片有沒有套自訂的顏色；bg、ink 卡片的底與字；about 介紹那一段的字（次要的字）；btn 方案卡上那一顆主按鈕的 [底, 字]；
 *   link 頁首連結的字；lock 縮圖上鎖頭標籤的字；plus、ring 畫布上的「＋」與選取的外框（只有畫布有）；
 *   main 畫布外面那一層有沒有帶著顏色；boxes 哪幾種區塊有自己的底色
 */
export const PAINTED = `(() => { const p = document.querySelector('.cpage'), cs = (el) => (el ? getComputedStyle(el) : null), btn = document.querySelector('.plan .btn--primary'), link = document.querySelector('.cpage__links a'), lock = document.querySelector('.thumb__lock'), add = document.querySelector('.pe__add span'), ring = document.querySelector('.pe__ring'), main = document.querySelector('.main'), about = document.querySelector('.creator__about');
  return { themed: p.classList.contains('has-theme'), bg: cs(p).backgroundColor, ink: cs(p).color, about: about ? cs(about).color : '', btn: btn ? [cs(btn).backgroundColor, cs(btn).color] : null, link: link ? cs(link).color : '', lock: lock ? cs(lock).color : '',
    plus: add ? cs(add).color : '', ring: ring ? cs(ring).outlineColor : '', main: !!main && main.classList.contains('has-theme'), boxes: [...document.querySelectorAll('.cblk.has-bg')].map((x) => x.className.replace('cblk cblk--', '').replace(' has-bg', '')) }; })()`;

/*
 * 頁面上（卡片 .cpage 裡）每一段字，和它底下實際的顏色比對比。
 * 對比照 WCAG 的算法在這裡自己算一次，不用網站的程式（site/js/page-kit.js）：兩邊各算各的，才是真的互相檢查。
 * 字的顏色、一層一層半透明的底，都照瀏覽器實際畫出來的值疊起來算。壓在縮圖上的字（鎖頭標籤）不算：它的底是圖片。
 * 回傳 { n 一共幾段字, min 最低的對比, weak 不到 4.5 的那幾段（最多六段：對比、開頭幾個字、是什麼元素） }
 */
export const READ = `(() => {
  const parse = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s); if (!m) return null; const p = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (top, base) => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3]));
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const bgOf = (el) => { const layers = []; for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } let base = [11, 11, 12]; for (const c of layers.reverse()) base = over(c, base); return base; };
  const out = [];
  for (const el of document.querySelectorAll('.cpage *')) {
    if (el.closest('.thumb, svg') || !el.getClientRects().length) continue;
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('');
    if (!text) continue;
    const c = parse(getComputedStyle(el).color);
    if (!c) continue;
    const bg = bgOf(el);
    out.push({ r: Math.round(ratio(over(c, bg), bg) * 100) / 100, text: text.slice(0, 14), cls: String(el.className || el.tagName).slice(0, 32) });
  }
  out.sort((x, y) => x.r - y.r);
  return { n: out.length, min: out.length ? out[0].r : 0, weak: out.filter((x) => x.r < 4.5).slice(0, 6) };
})()`;

// #rrggbb → 瀏覽器回報顏色的寫法（rgb(15, 27, 43)）
export const RGB = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
