// 版面的共用規則檢查（業主版-FR-013）：預設的版面、怎樣算合規、補上方案區塊、草稿和發佈的差幾處、全站規則裡「版面」那一組；
//   查核點 3：十一種區塊各自的欄位、文字區塊的格式（寫進來的 HTML 不會被執行）、加刪複製搬移區塊、換欄數
//   查核點 4：顏色——對比的算法、現成的六組、對比不夠不能存、區塊的底色、在每一種底色上字都看得清楚
// 用法：node tests/page-math.mjs
// 只檢查 site/js/page-kit.js 的純計算（經 backend/page-rules.js，後台用的就是這一條路）：不開伺服器、不碰資料庫、不連網路，一秒內跑完。
import { LIMITS, COLS, BLOCKS, SPACES, IMAGES, goodUrl, newId, defaultPage, blocksOf, hasBlock, blockById, imageIds, videoIds, colsCss, richHtml, cleanPage, normalise, diffCount,
  locate, newBlock, cannotAdd, addBlock, removeBlock, dupBlock, moveBlock, moveUp, moveDown, canShift, setCols,
  CONTRAST, SITE_THEME, PRESETS, BG_ROLES, hex, contrast, mix, themeShape, themeProblem, cleanTheme, presetOf, blockBg, tone, toneCss, stripColors, stripLinks } from '../backend/page-rules.js';
import { DEFAULT_RULES, rulesOf } from '../backend/club-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 不合規：回傳丟出來的錯誤（{ message, field, status }）；合規回傳 null
const bad = (page, rules) => { try { cleanPage(page, { rules }); return null; } catch (e) { return { message: e.message, field: e.field, status: e.status, at: e.at }; } };
const R = DEFAULT_RULES.page;
// 預設的版面改掉一部分
const page = (change) => { const p = defaultPage(); change(p); return p; };
const blk = (id, type) => ({ id, type });

/* ---------- 預設的版面 ---------- */
const D = defaultPage();
ok('預設的版面：三列，介紹與我的等級同一欄、方案、影片', same(D.rows.map((r) => r.cells.map((c) => c.map((b) => b.type))), [[['about', 'level']], [['plans']], [['videos']]]), D.rows);
ok('預設的版面：沒有連結、沒有自訂顏色', same(D.links, []) && D.theme === null);
ok('預設的版面本身合規，整理之後一模一樣', same(cleanPage(D, { rules: R }), D), cleanPage(D, { rules: R }));
ok('每次拿到的預設版面是新的一份（改了不會影響下一次）', (() => { const a = defaultPage(); a.rows.pop(); return defaultPage().rows.length === 3; })());
ok('區塊的種類：介紹、我的等級、方案只能放一個；影片可以好幾個', BLOCKS.about.once && BLOCKS.level.once && BLOCKS.plans.once && !BLOCKS.videos.once);
ok('欄寬只有五種：1、1:1、2:1、1:2、1:1:1', same(COLS, [[1], [1, 1], [2, 1], [1, 2], [1, 1, 1]]));
ok('欄寬的樣式：2:1 → 兩欄，每一欄都可以縮到 0', colsCss([2, 1]) === 'minmax(0, 2fr) minmax(0, 1fr)', colsCss([2, 1]));

/* ---------- 連結的網址 ---------- */
ok('網址：https 與 http 開頭的完整網址收', goodUrl('https://example.com/a?b=1') === 'https://example.com/a?b=1' && goodUrl('http://x.tw') === 'http://x.tw/', [goodUrl('https://example.com/a?b=1'), goodUrl('http://x.tw')]);
ok('網址：前後的空白拿掉、大小寫整理好', goodUrl('  HTTPS://Example.com  ') === 'https://example.com/', goodUrl('  HTTPS://Example.com  '));
for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'file:///etc/passwd', '//example.com', 'example.com', '/creator.html', 'https://', 'https://exa mple.com', 'https://example.com/"onmouseover="x', "https://example.com/'x", 'https://example.com/<b>', '', null, undefined, 'https://example.com/' + 'a'.repeat(LIMITS.url)]) {
  ok(`網址不收：${String(u).slice(0, 40)}`, goodUrl(u) === '', goodUrl(u));
}

/* ---------- 代號 ---------- */
const ids = Array.from({ length: 200 }, () => newId('b'));
ok('新的代號：一個字母加 6 個小寫字母或數字', ids.every((x) => /^b[0-9a-z]{6}$/.test(x)), ids.slice(0, 3));
ok('新的代號不重複（200 個）', new Set(ids).size === 200, new Set(ids).size);
ok('新的代號可以指定開頭的字母', /^r[0-9a-z]{6}$/.test(newId('r')), newId('r'));

/* ---------- 不合規的：結構 ---------- */
ok('不是版面的東西不收', [null, undefined, 'x', 3, [], {}].every((x) => bad(x, R) && bad(x, R).status === 400), bad({}, R));
ok('版本不是 1 不收', !!bad({ ...D, v: 2 }, R));
ok('rows 不是清單不收（欄位 rows）', bad({ v: 1, rows: 'x' }, R)?.field === 'rows', bad({ v: 1, rows: 'x' }, R));
ok('列的代號不對不收', ['', 'R123456', '1abcdef', 'ab', 'a'.repeat(13), 'abc"def', 'abc def'].every((id) => bad(page((p) => { p.rows[0].id = id; }), R)?.field === 'rows'));
ok('兩列的代號一樣不收', bad(page((p) => { p.rows[1].id = p.rows[0].id; }), R)?.field === 'rows');
ok('沒有這種欄寬不收（3:1、四欄、空的）', [[3, 1], [1, 1, 1, 1], [], [2], '2:1', null].every((cols) => bad(page((p) => { p.rows[0].cols = cols; }), R)?.field === 'rows'));
ok('欄數和內容對不上不收', bad(page((p) => { p.rows[0].cols = [1, 1]; }), R)?.field === 'rows' && bad(page((p) => { p.rows[0].cells = [[], []]; }), R)?.field === 'rows');
ok('欄裡面不是清單不收', bad(page((p) => { p.rows[0].cells = ['x']; }), R)?.field === 'rows');
ok('沒有這一種區塊不收（script、html、空的）', ['script', 'html', '', undefined, 'About', '__proto__', 'constructor'].every((type) => bad(page((p) => { p.rows[0].cells[0][0] = { id: 'bxxxxx1', type }; }), R)?.field === 'rows'));
ok('區塊的代號不對不收', ['', 'B123456', 'abc', 'x"><script>', 'a b c d e f'].every((id) => bad(page((p) => { p.rows[0].cells[0][0].id = id; }), R)?.field === 'rows'));
ok('區塊和列不能用同一個代號', bad(page((p) => { p.rows[0].cells[0][0].id = p.rows[0].id; }), R)?.field === 'rows');
ok('兩個區塊的代號一樣不收', bad(page((p) => { p.rows[2].cells[0][0].id = 'bplans0'; }), R)?.field === 'rows');
ok('「方案」放兩個不收，說明寫出是哪一種', /「方案」一頁只能放一個/.test(bad(page((p) => { p.rows[2].cells[0].push(blk('bplans9', 'plans')); }), R)?.message || ''), bad(page((p) => { p.rows[2].cells[0].push(blk('bplans9', 'plans')); }), R));
ok('「介紹」「我的等級」放兩個也不收', !!bad(page((p) => { p.rows[1].cells[0].push(blk('babout9', 'about')); }), R) && !!bad(page((p) => { p.rows[1].cells[0].push(blk('blevel9', 'level')); }), R));
ok('「影片」可以放好幾個', !bad(page((p) => { p.rows[2].cells[0].push(blk('bvideo9', 'videos')); }), R));
ok('分成兩欄、三欄，每欄各放區塊：合規', !bad(page((p) => { p.rows[0] = { id: 'rintro0', cols: [2, 1], cells: [[blk('babout0', 'about')], [blk('blevel0', 'level')]] }; p.rows.push({ id: 'rthree1', cols: [1, 1, 1], cells: [[blk('bvid001', 'videos')], [], [blk('bvid002', 'videos')]] }); }), R));
ok('超過區塊上限不收（規則是 4 個，放 5 個）', /一頁最多 4 個區塊/.test(bad(page((p) => { p.rows[2].cells[0].push(blk('bvideo9', 'videos')); }), { ...R, maxBlocks: 4 })?.message || ''));
ok('剛好等於上限：收', !bad(D, { ...R, maxBlocks: 4 }));
ok(`列數超過 ${LIMITS.rows} 不收`, !!bad({ v: 1, links: [], rows: Array.from({ length: LIMITS.rows + 1 }, (_, i) => ({ id: 'rrow' + String(i).padStart(3, '0'), cols: [1], cells: [[]] })) }, R));

/* ---------- 不合規的：連結 ---------- */
const withLinks = (links) => ({ ...defaultPage(), links });
ok('連結：名稱與網址都有，收；網址整理過', same(cleanPage(withLinks([{ label: ' Instagram ', url: ' https://instagram.com/x ' }]), { rules: R }).links, [{ label: 'Instagram', url: 'https://instagram.com/x' }]));
ok(`連結最多 ${LIMITS.links} 個`, !bad(withLinks(Array.from({ length: LIMITS.links }, (_, i) => ({ label: 'L' + i, url: 'https://example.com/' + i }))), R) && bad(withLinks(Array.from({ length: LIMITS.links + 1 }, (_, i) => ({ label: 'L' + i, url: 'https://example.com/' + i }))), R)?.field === 'links');
const badLink = bad(withLinks([{ label: 'A', url: 'https://example.com' }, { label: '壞的', url: 'javascript:alert(1)' }]), R);
ok('連結的網址不對：不收，說是哪一個（第 2 個）', badLink?.field === 'links' && badLink.at === 1, badLink);
ok('連結沒有名稱：不收', bad(withLinks([{ label: '   ', url: 'https://example.com' }]), R)?.field === 'links');
ok('全站規則關掉站外連結：有連結就不收；沒有連結照樣合規', bad(withLinks([{ label: 'A', url: 'https://example.com' }]), { ...R, links: false })?.field === 'links' && !bad(D, { ...R, links: false }));
ok('連結的名稱太長：截到上限', [...cleanPage(withLinks([{ label: '長'.repeat(50), url: 'https://example.com' }]), { rules: R }).links[0].label].length === LIMITS.linkLabel);

/* ---------- 名稱、介紹、一句話（草稿只記改過的那幾項） ---------- */
const withHead = (head) => ({ ...defaultPage(), head });
ok('草稿沒有改名稱這些：整理之後沒有 head', cleanPage(D, { rules: R }).head === undefined && cleanPage(withHead({}), { rules: R }).head === undefined);
ok('只改一句話：head 裡只有一句話', same(cleanPage(withHead({ tagline: '每週五更新' }), { rules: R }).head, { tagline: '每週五更新' }));
ok('名稱改成空的：不收（欄位 name）', bad(withHead({ name: '   ' }), R)?.field === 'name');
ok('一句話、介紹可以改成空的', same(cleanPage(withHead({ tagline: '', about: '' }), { rules: R }).head, { about: '', tagline: '' }), cleanPage(withHead({ tagline: '', about: '' }), { rules: R }).head);
ok('名稱與一句話是一行：換行與連續的空白收成一個空白', same(cleanPage(withHead({ name: ' 卡拉\n的   旅行 ', tagline: '第一行\n第二行' }), { rules: R }).head, { name: '卡拉 的 旅行', tagline: '第一行 第二行' }));
ok('介紹可以換行；連續三行以上的空行收成兩行、行尾的空白拿掉', cleanPage(withHead({ about: '第一段  \r\n\r\n\r\n\r\n第二段\n結尾   ' }), { rules: R }).head.about === '第一段\n\n第二段\n結尾');
ok(`名稱最多 ${LIMITS.name} 字、一句話 ${LIMITS.tagline} 字、介紹 ${LIMITS.about} 字：太長的截掉`, (() => { const h = cleanPage(withHead({ name: '名'.repeat(99), tagline: '句'.repeat(999), about: '介'.repeat(9999) }), { rules: R }).head; return [...h.name].length === LIMITS.name && [...h.tagline].length === LIMITS.tagline && [...h.about].length === LIMITS.about; })());
ok('字數照看到的字算：表情符號一個算一個字', [...cleanPage(withHead({ tagline: '😀'.repeat(200) }), { rules: R }).head.tagline].length === LIMITS.tagline);
ok('看不見的控制字元拿掉', cleanPage(withHead({ tagline: 'a\u0000b\u0007c\u007fd' }), { rules: R }).head.tagline === 'abcd');
ok('HTML 不會被執行也不會被偷偷改掉：原樣當成文字存（畫的時候才轉成安全的字）', cleanPage(withHead({ tagline: '<script>alert(1)</script>' }), { rules: R }).head.tagline === '<script>alert(1)</script>');

/* ---------- 頭像與封面（查核點 2）：草稿只記圖片代號；null 是「拿掉」 ---------- */
const A = 'i0123456789', C = 'iabcdef0123';
ok('頭像與封面記的是圖片代號', same(cleanPage(withHead({ avatar: A, cover: C }), { rules: R }).head, { avatar: A, cover: C }), cleanPage(withHead({ avatar: A, cover: C }), { rules: R }).head);
ok('null 是「拿掉」：照樣留在草稿裡（和「沒改」不一樣）', same(cleanPage(withHead({ avatar: null, cover: null }), { rules: R }).head, { avatar: null, cover: null }));
const junk = ['https://evil.example/a.png', '/cimg/k0123456789/i0123456789.jpg', 'i012345678', 'i01234567890', 'I0123456789', 'i0123456789.jpg', 'i0123456789\n', '../i0123456789', '', 0, 123, true, {}, [A], { id: A }];
const leaked = junk.filter((v) => bad(withHead({ avatar: v }), R)?.field !== 'avatar' || bad(withHead({ cover: v }), R)?.field !== 'cover');
ok('不是圖片代號的一律不收：網址、路徑、長度不對、大寫、帶副檔名、數字、物件、陣列（欄位 avatar、cover）', leaked.length === 0, leaked);
ok('不收的原因寫得出是哪一個：頭像、封面', bad(withHead({ avatar: 'x' }), R)?.message === '頭像的圖片不對。' && bad(withHead({ cover: 'x' }), R)?.message === '封面的圖片不對。');
ok('草稿用到哪些圖：頭像與封面的代號（拿掉的、沒放的、不是代號的都不算）', same(imageIds({ head: { avatar: A, cover: C } }), [A, C]) && same(imageIds({ head: { avatar: null, cover: C } }), [C]) && same(imageIds({ head: { tagline: 'x' } }), []) && same(imageIds(D), []) && same(imageIds(null), []) && same(imageIds({ head: { avatar: [A], cover: 'https://x' } }), []));
ok('圖片的規矩：四種格式、三種用途、頭像 512 見方、長邊最多 2560、後台最多收 8192 × 8192 與 2000 萬像素', same(IMAGES, { types: ['image/png', 'image/jpeg', 'image/webp', 'image/avif'], kinds: ['avatar', 'cover', 'pic'], side: 512, long: 2560, maxSide: 8192, maxPixels: 20000000 }), IMAGES);

/* ---------- 多餘的東西一律丟掉 ---------- */
const dirty = cleanPage({ v: 1, evil: 1, head: { tagline: 'x', role: 'admin', payout: '偷改收款資料' }, links: [{ label: 'A', url: 'https://example.com', onclick: 'x' }], theme: { bg: '#0F1B2B', ink: '#f3efe6', accent: '#E8B86D', font: 'Comic Sans', radius: 40 },
  rows: [{ id: 'rintro0', cols: [1], cells: [[{ id: 'babout0', type: 'about', html: '<script>', style: 'x' }]], style: 'color:red' }] }, { rules: R });
ok('不認得的欄位全部丟掉（版面、head、連結、顏色、列、區塊各一個）', same(dirty, { v: 1, head: { tagline: 'x' }, links: [{ label: 'A', url: 'https://example.com/' }], theme: { bg: '#0f1b2b', ink: '#f3efe6', accent: '#e8b86d' }, rows: [{ id: 'rintro0', cols: [1], cells: [[{ id: 'babout0', type: 'about' }]] }] }), dirty);
ok('顏色只有三個（背景、文字、強調色）：字型、圓角這些送來也不收', same(Object.keys(dirty.theme), ['bg', 'ink', 'accent']), dirty.theme);

/* ---------- 方案區塊：還沒決定過的自動補上；創作者自己拿掉的不補（業主版-FR-022） ---------- */
const noPlans = page((p) => { p.rows.splice(1, 1); });
ok('小工具：這份版面有哪些區塊、有沒有某一種', same(blocksOf(D).map((b) => b.type), ['about', 'level', 'plans', 'videos']) && hasBlock(D, 'plans') && !hasBlock(noPlans, 'plans'));
ok('沒有販售中的方案：不補', !hasBlock(normalise(noPlans, { plans: false }), 'plans') && normalise(noPlans, {}).rows.length === 2);
const fixed = normalise(noPlans, { plans: true });
ok('有販售中的方案、頁面上沒有方案區塊：補一列在最後', fixed.rows.length === 3 && fixed.rows[2].cells[0][0].type === 'plans' && !bad(fixed, R), fixed.rows);
ok('本來就有方案區塊：不動', same(normalise(D, { plans: true }).rows, D.rows));
const clash = normalise(page((p) => { p.rows[1].cells[0][0] = blk('bvideo8', 'videos'); }), { plans: true });   // rplans0 這個代號已經被用掉
ok('補的那一列，代號不會和原本的撞在一起', new Set([...clash.rows.map((r) => r.id), ...blocksOf(clash).map((b) => b.id)]).size === clash.rows.length + blocksOf(clash).length && !bad(clash, R), clash.rows.map((r) => r.id));
ok('整理不會改到原本那一份', noPlans.rows.length === 2);
ok('草稿的 head 整理之後還在', same(normalise({ ...D, head: { tagline: 'x' } }, { plans: true }).head, { tagline: 'x' }));
// 創作者自己拿掉（業主版-FR-022）
const gone = removeBlock(D, 'bplans0');
ok('刪掉「方案」區塊：記下「創作者自己拿掉了」（noPlans），原本那一份不動', gone.noPlans === true && !hasBlock(gone, 'plans') && D.noPlans === undefined, gone);
ok('刪掉別的區塊：不會記這個', removeBlock(D, 'bvideo0').noPlans === undefined);
ok('創作者自己拿掉的：有販售中的方案也不補，記號留著', !hasBlock(normalise(gone, { plans: true }), 'plans') && normalise(gone, { plans: true }).noPlans === true, normalise(gone, { plans: true }));
ok('記號經過合規整理還在，存得進去', cleanPage(gone, { rules: R }).noPlans === true && !bad(gone, R), cleanPage(gone, { rules: R }));
ok('拿掉之後搬別的區塊、換欄數：記號還在', moveUp(gone, 'bvideo0').noPlans === true && setCols(gone, gone.rows[0].id, [1, 1]).noPlans === true);
const back = addBlock(gone, 'plans').page;
ok('把方案區塊加回去：記號拿掉，又照常顯示', back.noPlans === undefined && hasBlock(back, 'plans'), back);
ok('記號只收 true；頁面上明明有方案區塊時不留', cleanPage({ ...D, noPlans: 'yes' }, { rules: R }).noPlans === undefined && cleanPage({ ...D, noPlans: true }, { rules: R }).noPlans === undefined && normalise({ ...D, noPlans: true }, { plans: true }).noPlans === undefined);
ok('記號在，但有人塞了方案區塊：照常顯示那一塊', hasBlock(normalise({ ...gone, rows: D.rows }, { plans: true }), 'plans'));
ok('業主關掉自訂顏色、站外連結：記號照樣留著', stripColors(gone).noPlans === true && stripLinks(gone).noPlans === true);

/* ---------- 草稿和發佈的那一份差幾處 ---------- */
const NOW = { name: '卡拉的旅行日記', about: '介紹', tagline: '' };
ok('一樣：0 處', diffCount(D, D, NOW) === 0, diffCount(D, D, NOW));
ok('改了一句話：1 處', diffCount({ ...D, head: { tagline: '每週五更新' } }, D, NOW) === 1);
ok('草稿裡的名稱和現在的一樣：不算', diffCount({ ...D, head: { name: NOW.name } }, D, NOW) === 0);
ok('名稱、介紹、一句話都改：3 處', diffCount({ ...D, head: { name: '新名字', about: '新介紹', tagline: '新的一句話' } }, D, NOW) === 3);
ok('連結不管加幾個都算 1 處', diffCount({ ...D, links: [{ label: 'A', url: 'https://a.example/' }, { label: 'B', url: 'https://b.example/' }] }, D, NOW) === 1);
ok('刪掉一個區塊：1 處', diffCount(page((p) => { p.rows[0].cells[0].pop(); }), D, NOW) === 1);
ok('多一個區塊：1 處', diffCount(page((p) => { p.rows[2].cells[0].push(blk('bvideo9', 'videos')); }), D, NOW) === 1);
ok('只是把兩列對調：1 處', diffCount(page((p) => { p.rows.reverse(); }), D, NOW) === 1);
ok('只是換欄數：1 處', diffCount(page((p) => { p.rows[0] = { id: 'rintro0', cols: [1, 1], cells: [[blk('babout0', 'about')], [blk('blevel0', 'level')]] }; }), D, NOW) === 1);
ok('改一句話、加連結、刪一個區塊：3 處', diffCount({ ...page((p) => { p.rows[0].cells[0].pop(); }), head: { tagline: 'x' }, links: [{ label: 'A', url: 'https://a.example/' }] }, D, NOW) === 3);
const NOW2 = { ...NOW, avatar: A, cover: null };   // 現在：有頭像、沒有封面
ok('放了頭像與封面：2 處', diffCount({ ...D, head: { avatar: A, cover: C } }, D, NOW) === 2);
ok('草稿的頭像和現在的一樣：不算；換一張：1 處；拿掉現在的：1 處', diffCount({ ...D, head: { avatar: A } }, D, NOW2) === 0 && diffCount({ ...D, head: { avatar: C } }, D, NOW2) === 1 && diffCount({ ...D, head: { avatar: null } }, D, NOW2) === 1, [diffCount({ ...D, head: { avatar: A } }, D, NOW2), diffCount({ ...D, head: { avatar: C } }, D, NOW2), diffCount({ ...D, head: { avatar: null } }, D, NOW2)]);
ok('本來就沒有封面，草稿寫「拿掉」：不算', diffCount({ ...D, head: { cover: null } }, D, NOW2) === 0 && diffCount({ ...D, head: { cover: null } }, D, NOW) === 0);

/* ==================== 查核點 3：區塊 ==================== */
/* ---------- 區塊的種類 ---------- */
ok('區塊有十一種，照區塊清單的順序：內建五種、自訂六種', same(Object.entries(BLOCKS).map(([k, v]) => [k, v.name, v.group]), [['about', '介紹', 'built'], ['plans', '方案', 'built'], ['videos', '影片', 'built'], ['picks', '精選影片', 'built'], ['level', '我的等級', 'built'],
  ['text', '文字', 'own'], ['pics', '圖片', 'own'], ['video', '單支影片', 'own'], ['button', '按鈕', 'own'], ['space', '留白', 'own'], ['line', '分隔線', 'own']]), Object.keys(BLOCKS));
ok('只有介紹、方案、我的等級一頁只能放一個', same(Object.keys(BLOCKS).filter((k) => BLOCKS[k].once), ['about', 'plans', 'level']));
ok('留白三種大小：24、48、96', same(SPACES, { s: 24, m: 48, l: 96 }));

/* ---------- 各種區塊自己的欄位 ---------- */
const V1 = '0123456789ab', V2 = 'abcdef012345', V3 = 'ffffffffffff', P1 = 'i0123456789', P2 = 'iabcdef0123';
const one = (b) => ({ v: 1, links: [], theme: null, rows: [{ id: 'rtest01', cols: [1], cells: [[{ id: 'btest01', ...b }]] }] });
const cleanB = (b, rules = R) => cleanPage(one(b), { rules }).rows[0].cells[0][0];
const badB = (b, rules = R) => { try { cleanPage(one(b), { rules }); return null; } catch (e) { return { message: e.message, field: e.field, block: e.block }; } };
ok('影片：什麼都不設就只有代號與種類（和原本的預設版面一樣）', same(cleanB({ type: 'videos' }), { id: 'btest01', type: 'videos' }) && same(cleanB({ type: 'videos', series: '', order: 'new' }), { id: 'btest01', type: 'videos' }));
ok('影片：可以只放一個系列、可以改成舊的在前；別的順序不認', same(cleanB({ type: 'videos', series: 's0123456789', order: 'old' }), { id: 'btest01', type: 'videos', series: 's0123456789', order: 'old' }) && cleanB({ type: 'videos', order: 'random' }).order === undefined);
ok('影片：系列的代號亂填不收（說是哪一塊）', [{ a: 1 }, 'a b', 'x'.repeat(30), '../etc', ['s1']].every((s) => badB({ type: 'videos', series: s })?.block === 'btest01'), badB({ type: 'videos', series: 'a b' }));
ok('精選影片：照挑的順序存', same(cleanB({ type: 'picks', videos: [V2, V1, V3] }).videos, [V2, V1, V3]) && same(cleanB({ type: 'picks' }).videos, []) && same(cleanB({ type: 'picks', videos: 'x' }).videos, []));
ok(`精選影片：最多 ${LIMITS.picks} 支；重複的、不是影片代號的不收`, badB({ type: 'picks', videos: Array.from({ length: 7 }, (_, i) => `00000000000${i}`) })?.message.includes('最多挑 6 支') && [[V1, V1], ['0123456789AB'], ['0123456789a'], [[V1]], [123], ['../../x']].every((v) => badB({ type: 'picks', videos: v })?.field === 'rows'), badB({ type: 'picks', videos: [V1, V1] }));
ok('單支影片：一個影片代號；沒挑就沒有這一項；亂填不收', cleanB({ type: 'video', video: V1 }).video === V1 && !('video' in cleanB({ type: 'video' })) && !('video' in cleanB({ type: 'video', video: '' })) && [[V1], 'abc', 12, { id: V1 }].every((v) => badB({ type: 'video', video: v })?.block === 'btest01'));
ok('文字：標題是一行、內文可以換行；太長的截掉', (() => { const t = cleanB({ type: 'text', title: ' 這個月\n在北海道 ', body: '第一段  \n\n\n\n第二段' }); const long = cleanB({ type: 'text', title: '標'.repeat(99), body: '文'.repeat(9999) });
  return t.title === '這個月 在北海道' && t.body === '第一段\n\n第二段' && [...long.title].length === LIMITS.title && [...long.body].length === LIMITS.body; })(), cleanB({ type: 'text', title: ' a\nb ', body: 'x' }));
ok('文字：空的也可以存（還沒寫）；寫進來的 HTML 原樣當成文字存', same(cleanB({ type: 'text' }), { id: 'btest01', type: 'text', title: '', body: '' }) && cleanB({ type: 'text', body: '<script>alert(1)</script>' }).body === '<script>alert(1)</script>');
ok('圖片：每一張是圖片代號，可以加說明與連結', same(cleanB({ type: 'pics', items: [{ img: P1, caption: ' 釧路港\n下午四點 ', url: 'https://example.com/a' }, { img: P2 }] }).items, [{ img: P1, caption: '釧路港 下午四點', url: 'https://example.com/a' }, { img: P2 }]) && same(cleanB({ type: 'pics' }).items, []));
ok(`圖片：最多 ${LIMITS.pics} 張；不是圖片代號的、連結不是 http(s) 的不收`, badB({ type: 'pics', items: Array.from({ length: 5 }, () => ({ img: P1 })) })?.message.includes('最多放 4 張')
  && [{ img: 'https://evil.example/a.png' }, { img: [P1] }, { img: null }, null, 'x', { img: P1, url: 'javascript:alert(1)' }, { img: P1, url: '/creator.html' }].every((it) => badB({ type: 'pics', items: [it] })?.block === 'btest01'), badB({ type: 'pics', items: [{ img: P1, url: 'javascript:alert(1)' }] }));
ok(`圖片的說明最多 ${LIMITS.caption} 字`, [...cleanB({ type: 'pics', items: [{ img: P1, caption: '說'.repeat(200) }] }).items[0].caption].length === LIMITS.caption);
ok('按鈕：文字與連結；連結可以先空著；不是 http(s) 的不收', same(cleanB({ type: 'button', label: ' 加入我的 Discord ', url: 'https://discord.gg/abc' }), { id: 'btest01', type: 'button', label: '加入我的 Discord', url: 'https://discord.gg/abc' }) && cleanB({ type: 'button' }).url === '' && cleanB({ type: 'button' }).label === ''
  && ['javascript:alert(1)', 'data:text/html,x', '//example.com', 'example.com'].every((u) => badB({ type: 'button', label: 'x', url: u })?.message === '「按鈕」區塊：連結要是 http:// 或 https:// 開頭的完整網址。'), badB({ type: 'button', label: 'x', url: 'example.com' }));
ok(`按鈕的文字最多 ${LIMITS.button} 字`, [...cleanB({ type: 'button', label: '按'.repeat(99) }).label].length === LIMITS.button);
ok('留白：小、中、大；亂填的當成中', cleanB({ type: 'space', size: 's' }).size === 's' && cleanB({ type: 'space', size: 'l' }).size === 'l' && cleanB({ type: 'space' }).size === 'm' && cleanB({ type: 'space', size: 'constructor' }).size === 'm' && cleanB({ type: 'space', size: 999 }).size === 'm');
ok('分隔線、介紹、方案、我的等級：只有代號與種類', ['line', 'about', 'plans', 'level'].every((t) => same(cleanB({ type: t, size: 'l', body: 'x', videos: [V1] }), { id: 'btest01', type: t })));
ok('每一種區塊多帶的欄位都丟掉（樣式、程式、不認得的）', Object.keys(BLOCKS).every((t) => { const b = cleanB({ type: t, style: 'color:red', html: '<script>', onclick: 'x', evil: 1, class: 'x' }); return !('style' in b) && !('html' in b) && !('onclick' in b) && !('evil' in b) && !('class' in b); }));
const NOLINK = { ...R, links: false };
ok('網站不開放站外連結時：按鈕的連結、圖片的連結、內文裡的連結都不收', badB({ type: 'button', label: 'x', url: 'https://example.com' }, NOLINK)?.message === '「按鈕」區塊：這個網站目前不開放放站外連結。' && badB({ type: 'pics', items: [{ img: P1, url: 'https://example.com' }] }, NOLINK)?.block === 'btest01'
  && badB({ type: 'text', body: '看這裡 [我的網站](https://example.com)' }, NOLINK)?.message === '「文字」區塊：這個網站目前不開放放站外連結。', badB({ type: 'text', body: '[a](https://example.com)' }, NOLINK));
ok('網站不開放站外連結時：沒有連結的照樣可以存', !badB({ type: 'button', label: 'x' }, NOLINK) && !badB({ type: 'pics', items: [{ img: P1, caption: 'x' }] }, NOLINK) && !badB({ type: 'text', body: '只有 **粗體** 與 [方括號]（沒有網址）' }, NOLINK));
const mixed = { v: 1, links: [], theme: null, head: { avatar: P1 }, rows: [{ id: 'rtest01', cols: [1, 1], cells: [[{ id: 'bpics01', type: 'pics', items: [{ img: P2 }, { img: 'iffffffffff' }] }, { id: 'bpick01', type: 'picks', videos: [V1, V2] }], [{ id: 'bvid001', type: 'video', video: V3 }, { id: 'bvid002', type: 'video' }]] }] };
ok('這份版面用到哪些圖：頭像、封面，加上圖片區塊的每一張', same(imageIds(mixed), [P1, P2, 'iffffffffff']), imageIds(mixed));
ok('這份版面用到哪些影片：精選影片與單支影片挑的', same(videoIds(mixed), [V1, V2, V3]) && same(videoIds(D), []), videoIds(mixed));
ok('用代號找區塊', blockById(mixed, 'bvid001')?.video === V3 && blockById(mixed, 'nope') === null);

/* ---------- 文字區塊的格式：只有粗體、連結、清單、換行；其他都是文字 ---------- */
ok('一段文字、換行、空一行是新的一段', richHtml('第一行\n第二行\n\n第二段') === '<p>第一行<br>第二行</p><p>第二段</p>', richHtml('第一行\n第二行\n\n第二段'));
ok('粗體', richHtml('這是 **重點**，這不是') === '<p>這是 <strong>重點</strong>，這不是</p>', richHtml('這是 **重點**，這不是'));
ok('連結：另開分頁、不帶來源', richHtml('看 [我的網站](https://example.com/a?b=1)') === '<p>看 <a href="https://example.com/a?b=1" target="_blank" rel="noopener nofollow">我的網站</a></p>', richHtml('看 [我的網站](https://example.com/a?b=1)'));
ok('清單：每行開頭「- 」', richHtml('要帶的：\n- 相機\n- **腳架**\n- 外套\n回來再說') === '<p>要帶的：</p><ul><li>相機</li><li><strong>腳架</strong></li><li>外套</li></ul><p>回來再說</p>', richHtml('要帶的：\n- 相機\n- **腳架**\n- 外套\n回來再說'));
ok('粗體裡可以有連結；連結的文字裡可以有粗體，但不會再包一層連結', richHtml('**[a](https://a.example/)**') === '<p><strong><a href="https://a.example/" target="_blank" rel="noopener nofollow">a</a></strong></p>' && richHtml('[**a** [b](https://b.example/)](https://a.example/)').split('<a ').length === 2, richHtml('[**a** [b](https://b.example/)](https://a.example/)'));
ok('空的、只有空白的：什麼都沒有', richHtml('') === '' && richHtml('  \n\n ') === '' && richHtml(null) === '' && richHtml(undefined) === '');
ok('寫進來的 HTML 是文字，不會被執行', richHtml('<script>alert(1)</script><img src=x onerror=alert(1)>') === '<p>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;</p>', richHtml('<script>alert(1)</script>'));
ok('連結只收 http、https：javascript:、data: 這些不會變成連結', ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html,<b>)', '[x](vbscript:x)', '[x](//evil.example)', '[x](/creator.html)'].every((t) => !richHtml(t).includes('<a ')), richHtml('[x](javascript:alert(1))'));
ok('連結的網址、文字裡夾引號想塞屬性：不會變成屬性', !richHtml('[x](https://a.example/"onmouseover="alert(1))').includes('<a ') && richHtml('[" onmouseover="alert(1)](https://a.example/)') === '<p><a href="https://a.example/" target="_blank" rel="noopener nofollow">&quot; onmouseover=&quot;alert(1)</a></p>', richHtml('[" onmouseover="alert(1)](https://a.example/)'));
ok('不開放站外連結時：連結照原樣是文字', richHtml('[我的網站](https://example.com)', { links: false }) === '<p>[我的網站](https://example.com)</p>');
// 不管寫什麼，出來的東西只會有這幾種標籤；把它們拿掉之後不能再有 < 或 >
const onlySafeTags = (html) => !/[<>]/.test(html.replace(/<\/?(?:p|br|strong|ul|li)>|<a href="https?:\/\/[^"<>\s]*" target="_blank" rel="noopener nofollow">|<\/a>/g, ''));
const PARTS = ['<script>', '</script>', '<img src=x onerror=alert(1)>', '**', '*', '[', ']', '(', ')', 'https://a.example/', 'javascript:alert(1)', '"', "'", '`', '&', '&lt;', '<', '>', '\n', '\n\n', '- ', '• ', ' ', '文字', 'onmouseover=', '<a href="x">', '</a>', '<p>', '\u0000', '😀', '\\', '\r\n', '<svg/onload=alert(1)>', '](', ')['];
let seed = 20261123;
const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const leaks = [];
for (let i = 0; i < 3000 && leaks.length < 3; i++) { const t = Array.from({ length: 1 + rand(14) }, () => PARTS[rand(PARTS.length)]).join(''); const h = richHtml(t); if (!onlySafeTags(h)) leaks.push([t, h]); }
ok('亂湊 3000 種寫法：出來的只有段落、換行、粗體、清單、合規的連結，沒有別的標籤', leaks.length === 0, leaks);
ok('（確認上面那個檢查抓得到東西：直接放一個 <script> 會被它認出來）', !onlySafeTags('<p><script>x</script></p>') && !onlySafeTags('<p><a href="javascript:x" target="_blank" rel="noopener nofollow">x</a></p>') && onlySafeTags(richHtml('**a** [b](https://b.example/)\n- c')));

/* ---------- 加、刪、複製、搬移區塊，換欄數 ---------- */
const types = (p) => p.rows.map((r) => r.cells.map((c) => c.map((b) => b.type)));
const idsOf = (p) => blocksOf(p).map((b) => b.id).sort();
const frozen = JSON.stringify(D);
ok('找一個區塊在哪裡：第幾列、第幾欄、第幾個', same(locate(D, 'blevel0'), { ri: 0, ci: 0, bi: 1 }) && same(locate(D, 'bvideo0'), { ri: 2, ci: 0, bi: 0 }) && locate(D, 'nope') === null);
let got = addBlock(D, 'text', { row: 1 });
ok('加一個區塊（開新的一列，放在第 2 列的位置）：回傳新的版面與新區塊的代號', same(types(got.page), [[['about', 'level']], [['text']], [['plans']], [['videos']]]) && blockById(got.page, got.id)?.type === 'text' && same(got.page.rows[1].cols, [1]) && !bad(got.page, R), types(got.page));
ok('不給位置：放在最後', same(types(addBlock(D, 'line').page).at(-1), [['line']]) && same(types(addBlock(D, 'line', { row: 99 }).page).at(-1), [['line']]) && same(types(addBlock(D, 'line', { row: 0 }).page)[0], [['line']]));
ok('加進某一列的某一欄：放在那一欄的最下面（也可以指定第幾個）', same(types(addBlock(D, 'space', { rowId: 'rintro0', cell: 0 }).page)[0], [['about', 'level', 'space']]) && same(types(addBlock(D, 'space', { rowId: 'rintro0', cell: 0, at: 1 }).page)[0], [['about', 'space', 'level']]));
ok('新區塊一開始的樣子：文字是空的、圖片與精選影片沒有東西、留白是中', same([newBlock(D, 'text'), newBlock(D, 'pics'), newBlock(D, 'picks'), newBlock(D, 'button'), newBlock(D, 'space'), newBlock(D, 'line')].map(({ id, ...rest }) => rest),
  [{ type: 'text', title: '', body: '' }, { type: 'pics', items: [] }, { type: 'picks', videos: [] }, { type: 'button', label: '', url: '' }, { type: 'space', size: 'm' }, { type: 'line' }]));
ok('一頁只能一個的（介紹、方案、我的等級）已經有了：不能再加，說得出原因', cannotAdd(D, 'about') === '「介紹」已經在頁面上了，一頁只能放一個。' && cannotAdd(D, 'videos') === '' && cannotAdd(D, 'text') === '' && (() => { try { addBlock(D, 'plans'); return false; } catch (e) { return e.field === 'rows'; } })());
ok('區塊到上限：不能再加', cannotAdd(D, 'text', 4) === '一頁最多 4 個區塊。' && cannotAdd(D, 'text', 5) === '' && cannotAdd(D, 'nope') === '沒有這一種區塊。' && cannotAdd(D, 'constructor') === '沒有這一種區塊。');
ok('沒有這個位置：不收', (() => { try { addBlock(D, 'text', { rowId: 'rnope00', cell: 0 }); return false; } catch (e) { return true; } })() && (() => { try { addBlock(D, 'text', { rowId: 'rintro0', cell: 3 }); return false; } catch (e) { return true; } })());
ok('刪掉一個區塊；整列都沒有東西了，那一列也拿掉', same(types(removeBlock(D, 'blevel0')), [[['about']], [['plans']], [['videos']]]) && same(types(removeBlock(D, 'bplans0')), [[['about', 'level']], [['videos']]]) && removeBlock(D, 'nope') === D);
got = dupBlock(D, 'bvideo0');
ok('複製：放在正下方，是新的代號，內容一樣', same(types(got.page)[2], [['videos', 'videos']]) && got.id !== 'bvideo0' && got.page.rows[2].cells[0][1].id === got.id && !bad(got.page, R));
ok('一頁只能一個的不能複製', (() => { try { dupBlock(D, 'babout0'); return false; } catch (e) { return e.message.includes('一頁只能放一個'); } })());
const two = setCols(addBlock(addBlock(D, 'text', { row: 0 }).page, 'line', { row: 0 }).page, 'rvideo0', [1, 1]);   // 列：線、文字、介紹+等級、方案、影片（兩欄，右欄空著）
const T = two.rows.map((r) => r.id), tid = two.rows[1].cells[0][0].id, lid = two.rows[0].cells[0][0].id;
ok('（準備：五列，最後一列兩欄、右欄空著）', same(types(two), [[['line']], [['text']], [['about', 'level']], [['plans']], [['videos'], []]]), types(two));
ok('拖到別的列的某一欄（指定第幾個的前面）', same(types(moveBlock(two, tid, { rowId: 'rintro0', cell: 0, at: 1 })), [[['line']], [['about', 'text', 'level']], [['plans']], [['videos'], []]]));
ok('拖到空的欄裡', same(types(moveBlock(two, tid, { rowId: 'rvideo0', cell: 1 })), [[['line']], [['about', 'level']], [['plans']], [['videos'], ['text']]]));
ok('同一欄裡往下拖：位置照「拖之前」算，不會差一格', same(types(moveBlock(D, 'babout0', { rowId: 'rintro0', cell: 0, at: 2 }))[0], [['level', 'about']]) && same(types(moveBlock(D, 'blevel0', { rowId: 'rintro0', cell: 0, at: 0 }))[0], [['level', 'about']]));
ok('拖回自己原本的位置（前面或後面那一格）：沒有變', same(types(moveBlock(D, 'babout0', { rowId: 'rintro0', cell: 0, at: 0 })), types(D)) && same(types(moveBlock(D, 'babout0', { rowId: 'rintro0', cell: 0, at: 1 })), types(D)));
ok('拖成新的一列（放在某一列的前面、放在最後）', same(types(moveBlock(two, 'blevel0', { row: 0 })), [[['level']], [['line']], [['text']], [['about']], [['plans']], [['videos'], []]]) && same(types(moveBlock(two, 'blevel0', { row: 5 })).at(-1), [['level']]) && same(types(moveBlock(two, 'blevel0', {})).at(-1), [['level']]));
ok('整列只有它的區塊拖成新的一列：原本那一列拿掉，位置對', same(types(moveBlock(two, lid, { row: 3 })), [[['text']], [['about', 'level']], [['line']], [['plans']], [['videos'], []]]) && same(types(moveBlock(two, lid, { row: 0 })), types(two)) && same(types(moveBlock(two, lid, { row: 1 })), types(two)));
ok('拖到不存在的位置：不收；找不到的區塊：原樣', (() => { try { moveBlock(two, tid, { rowId: 'rnope00', cell: 0 }); return false; } catch (e) { return true; } })() && moveBlock(two, 'nope', { row: 0 }) === two);
ok('上移、下移：同一欄裡和上下那一塊對調', same(types(moveDown(D, 'babout0'))[0], [['level', 'about']]) && same(types(moveUp(D, 'blevel0'))[0], [['level', 'about']]));
ok('這一列還有別的區塊、已經在這一欄的最上面：自己變成新的一列，放在上面（最下面的往下也一樣）', same(types(moveUp(D, 'babout0')), [[['about']], [['level']], [['plans']], [['videos']]]) && same(types(moveDown(D, 'blevel0')), [[['about']], [['level']], [['plans']], [['videos']]]));
ok('整列只有它：整列和上（下）一列對調', same(types(moveUp(D, 'bplans0')), [[['plans']], [['about', 'level']], [['videos']]]) && same(types(moveDown(D, 'bplans0')), [[['about', 'level']], [['videos']], [['plans']]]));
ok('兩欄的列：往下移先到右邊那一欄的最上面，往上移到左邊那一欄的最下面', (() => { const p = setCols(D, 'rintro0', [1, 1]); const q = moveDown(p, 'blevel0'); return same(types(q)[0], [['about'], ['level']]) && same(types(moveDown(q, 'babout0'))[0], [[], ['about', 'level']]) && same(types(moveUp(q, 'blevel0'))[0], [['about', 'level'], []]); })());
ok('已經在最上面、最下面：不動（按鈕會變成不能按）', moveUp(removeBlock(D, 'blevel0'), 'babout0').rows[0].cells[0][0].id === 'babout0' && !canShift(removeBlock(D, 'blevel0'), 'babout0', -1) && !canShift(D, 'bvideo0', 1) && canShift(D, 'bvideo0', -1) && canShift(D, 'babout0', -1));
ok('一直往下移一定會到底，中間不會掉東西', (() => { let p = two, n = 0; while (canShift(p, lid, 1) && n < 60) { p = moveDown(p, lid); n += 1; if (!same(idsOf(p), idsOf(two)) || bad(p, R)) return false; } return n > 3 && n < 60 && locate(p, lid).ri === p.rows.length - 1; })());
ok('換欄數：1 欄變 2 欄、3 欄，多的欄是空的', same(types(setCols(D, 'rintro0', [1, 1]))[0], [['about', 'level'], []]) && same(types(setCols(D, 'rintro0', [1, 1, 1]))[0], [['about', 'level'], [], []]) && same(setCols(D, 'rintro0', [2, 1]).rows[0].cols, [2, 1]));
ok('欄變少：多出來的欄裡的區塊，照順序接在剩下的最後一欄下面', (() => { const p = moveBlock(moveBlock(setCols(D, 'rintro0', [1, 1, 1]), 'blevel0', { rowId: 'rintro0', cell: 1 }), 'bvideo0', { rowId: 'rintro0', cell: 2 }); return same(types(p)[0], [['about'], ['level'], ['videos']]) && same(types(setCols(p, 'rintro0', [1, 2]))[0], [['about'], ['level', 'videos']]) && same(types(setCols(p, 'rintro0', [1]))[0], [['about', 'level', 'videos']]); })());
ok('只換欄寬（1:1 換 2:1、1:2）：每一欄的內容不動', (() => { const p = moveBlock(setCols(D, 'rintro0', [1, 1]), 'blevel0', { rowId: 'rintro0', cell: 1 }); return same(types(setCols(p, 'rintro0', [2, 1])), types(p)) && same(setCols(p, 'rintro0', [1, 2]).rows[0].cols, [1, 2]); })());
ok('沒有這種欄寬、沒有這一列：不收', [[3, 1], [1, 1, 1, 1], [], 'x', [0]].every((c) => { try { setCols(D, 'rintro0', c); return false; } catch (e) { return e.field === 'rows'; } }) && (() => { try { setCols(D, 'rnope00', [1]); return false; } catch (e) { return true; } })());
ok('這些動作都不會改到傳進來的那一份', JSON.stringify(D) === frozen && same(types(two), [[['line']], [['text']], [['about', 'level']], [['plans']], [['videos'], []]]));
// 亂做 400 個動作：每一步之後版面都合規、代號不重複、一頁只能一個的沒有變成兩個
(() => {
  let p = defaultPage(), bad1 = null;
  const pick = (arr) => arr[rand(arr.length)];
  for (let i = 0; i < 400 && !bad1; i++) {
    const all = blocksOf(p), act = rand(7), id = all.length ? pick(all).id : '';
    try {
      if (act === 0) p = addBlock(p, pick(Object.keys(BLOCKS)), rand(2) ? { row: rand(p.rows.length + 1) } : (p.rows.length ? (() => { const r = pick(p.rows); return { rowId: r.id, cell: rand(r.cells.length) }; })() : {}), 12).page;
      else if (act === 1 && id) p = removeBlock(p, id);
      else if (act === 2 && id) p = dupBlock(p, id, 12).page;
      else if (act === 3 && id) p = rand(2) ? moveUp(p, id) : moveDown(p, id);
      else if (act === 4 && id) p = moveBlock(p, id, rand(2) ? { row: rand(p.rows.length + 1) } : (() => { const r = pick(p.rows); const c = rand(r.cells.length); return { rowId: r.id, cell: c, at: rand(r.cells[c].length + 1) }; })());
      else if (act === 5 && p.rows.length) p = setCols(p, pick(p.rows).id, pick(COLS));
    } catch (e) { if (e.field !== 'rows') bad1 = ['丟出不該有的錯誤', e.message]; }
    const err = bad(p, { ...R, maxBlocks: 12 });
    if (err) bad1 = ['不合規', err, types(p)];
    else if (p.rows.some((r) => !r.cells.some((c) => c.length))) bad1 = ['留下空的列', types(p)];
  }
  ok('亂做 400 個動作（加、刪、複製、上下移、拖曳、換欄數）：每一步之後版面都合規，沒有空的列', !bad1, bad1);
})();
ok('改了區塊的內容算 1 處；多一個區塊 1 處；只搬位置 1 處', diffCount(page((p) => { p.rows[2].cells[0][0] = { id: 'bvideo0', type: 'videos', order: 'old' }; }), D, NOW) === 1 && diffCount(addBlock(D, 'text').page, D, NOW) === 1 && diffCount(moveUp(D, 'bplans0'), D, NOW) === 1 && diffCount(setCols(D, 'rintro0', [1, 1]), D, NOW) === 1);

/* ---------- 顏色（查核點 4） ---------- */
const errOf = (fn) => { try { fn(); return null; } catch (e) { return { message: e.message, field: e.field, status: e.status, block: e.block }; } };
const SEA = PRESETS[0];
const near = (a, b) => Math.abs(a - b) < 0.005;
// 對比的算法（WCAG）
ok('對比：黑配白 21 : 1，同一個顏色 1 : 1，前後對調一樣', near(contrast('#000000', '#ffffff'), 21) && contrast('#3a7bd5', '#3a7bd5') === 1 && contrast('#0f1b2b', '#f3efe6') === contrast('#f3efe6', '#0f1b2b'), contrast('#000000', '#ffffff'));
ok('對比：白底上 #767676 是 4.54、#777777 是 4.48（大家常用的那條線，剛好一個過、一個不過）', near(contrast('#ffffff', '#767676'), 4.54) && near(contrast('#ffffff', '#777777'), 4.48), [contrast('#ffffff', '#767676'), contrast('#ffffff', '#777777')]);
ok('對比：不是顏色的東西算 0（一定不過）', contrast('red', '#ffffff') === 0 && contrast('#ffffff', null) === 0 && contrast(['#000000'], '#ffffff') === 0);
ok('門檻：文字 4.5、按鈕與進度條 3', same(CONTRAST, { text: 4.5, mark: 3 }), CONTRAST);
ok('顏色的寫法：只收 #rrggbb，大寫轉成小寫、前後的空白拿掉', hex('#0F1B2B') === '#0f1b2b' && hex(' #e8b86d ') === '#e8b86d', [hex('#0F1B2B'), hex(' #e8b86d ')]);
for (const v of ['#fff', 'red', 'rgb(0,0,0)', '#12345g', '0f1b2b', '#0f1b2b80', '#ffffff;background:url(x)', '#ffffff"onload="x', '', null, undefined, 16777215, ['#ffffff'], { toString: () => '#ffffff' }]) {
  ok(`顏色不收：${JSON.stringify(v) || String(v)}`, hex(v) === '', hex(v));
}
ok('疊色：黑上面疊五成的白是 #808080；零成是底下的、十成是上面的', mix('#000000', '#ffffff', 0.5) === '#808080' && mix('#0f1b2b', '#f3efe6', 0) === '#0f1b2b' && mix('#0f1b2b', '#f3efe6', 1) === '#f3efe6', mix('#000000', '#ffffff', 0.5));
// 現成的六組
ok('現成的顏色有六組，代號與名稱都不重複', PRESETS.length === 6 && new Set(PRESETS.map((p) => p.id)).size === 6 && new Set(PRESETS.map((p) => p.name)).size === 6, PRESETS.map((p) => p.name));
ok('現成的六組：四組深色、兩組淺色', PRESETS.filter((p) => contrast(p.bg, '#000000') < contrast(p.bg, '#ffffff')).length === 4, PRESETS.map((p) => [p.name, contrast(p.bg, '#000000') < contrast(p.bg, '#ffffff')]));
for (const p of PRESETS) {
  ok(`現成的「${p.name}」：存得進去；文字和背景 7 : 1 以上；強調色 4.5 : 1 以上（連結可以直接用強調色）`, themeProblem(p) === '' && contrast(p.ink, p.bg) >= 7 && contrast(p.accent, p.bg) >= 4.5, [themeProblem(p), contrast(p.ink, p.bg), contrast(p.accent, p.bg)]);
}
ok('現在是哪一組：現成的回傳它的代號、沒有自訂是 site、自己挑的是空的', PRESETS.every((p) => presetOf({ bg: p.bg, ink: p.ink, accent: p.accent }) === p.id) && presetOf(null) === 'site' && presetOf({ ...SEA, accent: '#ffffff' }) === '', PRESETS.map((p) => presetOf(p)));
ok('網站原本的顏色：背景 #0b0b0c、文字與強調色是白的', same(SITE_THEME, { bg: '#0b0b0c', ink: '#ffffff', accent: '#ffffff' }), SITE_THEME);
// 對比不夠不能存
const C3 = (bg, ink, accent) => ({ bg, ink, accent });
ok('文字和背景的對比剛好過（4.54）：存得進去', themeProblem(C3('#ffffff', '#767676', '#000000')) === '', themeProblem(C3('#ffffff', '#767676', '#000000')));
const dim = errOf(() => cleanTheme(C3('#ffffff', '#777777', '#000000')));
ok('文字和背景的對比差一點（4.48）：存不進去，說「字會看不清楚」，指到顏色那一欄', !!dim && dim.status === 400 && dim.field === 'theme' && dim.message.startsWith('字會看不清楚'), dim);
ok('文字和背景同一個顏色：存不進去', (errOf(() => cleanTheme(C3('#123456', '#123456', '#ffffff'))) || {}).field === 'theme');
ok('淺色的字配淺色的底、深色的字配深色的底：都存不進去', !!themeProblem(C3('#f6f1e7', '#e8b86d', '#1f1b16')) && !!themeProblem(C3('#0f1b2b', '#1f5fd1', '#f3efe6')), [themeProblem(C3('#f6f1e7', '#e8b86d', '#1f1b16')), themeProblem(C3('#0f1b2b', '#1f5fd1', '#f3efe6'))]);
ok('強調色和背景太接近（黑底配 #595959，差一點點不到 3）：存不進去，說按鈕會看不出來', themeProblem(C3('#000000', '#ffffff', '#595959')).startsWith('強調色和背景太接近') && contrast('#000000', '#595959') > 2.99 && contrast('#000000', '#595959') < 3, [themeProblem(C3('#000000', '#ffffff', '#595959')), contrast('#000000', '#595959')]);
ok('強調色和背景剛好過（黑底配 #5a5a5a，3.04）：存得進去', themeProblem(C3('#000000', '#ffffff', '#5a5a5a')) === '', contrast('#000000', '#5a5a5a'));
for (const [name, v] of [['少一個顏色', { bg: '#000000', ink: '#ffffff' }], ['寫成 #fff', C3('#000', '#fff', '#fff')], ['寫成顏色的名字', C3('black', 'white', 'gold')], ['不是物件', '#000000'], ['是陣列', ['#000000', '#ffffff', '#ffffff']], ['夾帶樣式', C3('#000000', '#ffffff', '#ffffff;position:fixed')]]) {
  const e = errOf(() => cleanTheme(v));
  ok(`顏色的格式不對（${name}）：存不進去`, !!e && e.field === 'theme' && e.message === '顏色的格式不對。', e);
}
ok('沒有給顏色、給 null：就是網站原本的顏色', cleanTheme(null) === null && cleanTheme(undefined) === null);
ok('三個顏色的格式對就回傳整理過的那一份（不看對比）；不對回傳 null', same(themeShape(C3('#FFFFFF', '#FEFEFE', '#ffffff')), C3('#ffffff', '#fefefe', '#ffffff')) && themeShape({ bg: '#000000' }) === null && themeShape(null) === null);
const themed = (theme, change) => page((p) => { p.theme = theme; if (change) change(p); });
ok('版面：合規的三個顏色存得進去', same(cleanPage(themed(C3(SEA.bg, SEA.ink, SEA.accent)), { rules: R }).theme, C3(SEA.bg, SEA.ink, SEA.accent)));
ok('版面：對比不夠的顏色存不進去（指到顏色那一欄）', (bad(themed(C3('#ffffff', '#cccccc', '#000000')), R) || {}).field === 'theme', bad(themed(C3('#ffffff', '#cccccc', '#000000')), R));
ok('版面：預設版面沒有顏色，照樣合規', cleanPage(defaultPage(), { rules: R }).theme === null);
// 區塊的底色
ok('區塊底色跟著整頁算的有三種：soft、tint、flip', same(BG_ROLES, ['soft', 'tint', 'flip']), BG_ROLES);
const withBg = (type, bg) => ({ v: 1, links: [], theme: null, rows: [{ id: 'rtest01', cols: [1], cells: [[{ ...newBlock(defaultPage(), type), id: 'btest01', bg }]] }] });
for (const bg of ['soft', 'tint', 'flip']) ok(`區塊底色「${bg}」：存得進去`, cleanPage(withBg('text', bg), { rules: R }).rows[0].cells[0][0].bg === bg);
ok('區塊底色自己挑的 #rrggbb：存得進去（大寫轉成小寫）', cleanPage(withBg('text', '#1B2C44'), { rules: R }).rows[0].cells[0][0].bg === '#1b2c44');
for (const bg of ['red', '#fff', 'SOFT', 5, ['#ffffff'], 'url(x)', '#ffffff;x', '#ffffff" onmouseover="x', { soft: 1 }]) {
  const e = errOf(() => cleanPage(withBg('text', bg), { rules: R }));
  ok(`區塊底色不收：${JSON.stringify(bg)}`, !!e && e.field === 'rows' && e.block === 'btest01' && e.message === '「文字」區塊：底色不對。', e);
}
ok('沒有設底色的區塊：存起來的那一份裡沒有底色這一欄', !('bg' in cleanPage(withBg('text', undefined), { rules: R }).rows[0].cells[0][0]) && !('bg' in cleanPage(withBg('text', ''), { rules: R }).rows[0].cells[0][0]) && !('bg' in cleanPage(withBg('text', null), { rules: R }).rows[0].cells[0][0]));
for (const type of Object.keys(BLOCKS)) {
  const out = cleanPage(withBg(type, 'soft'), { rules: R }).rows[0].cells[0][0];
  if (type === 'space' || type === 'line') ok(`「${BLOCKS[type].name}」沒有底色：送來也不留`, !('bg' in out), out);
  else ok(`「${BLOCKS[type].name}」可以設底色`, out.bg === 'soft', out);
}
ok('底色實際的顏色：soft 是背景疊 8% 的文字色、tint 是背景疊 22% 的強調色、flip 就是文字色', blockBg(SEA, 'soft') === mix(SEA.bg, SEA.ink, 0.08) && blockBg(SEA, 'tint') === mix(SEA.bg, SEA.accent, 0.22) && blockBg(SEA, 'flip') === SEA.ink, [blockBg(SEA, 'soft'), blockBg(SEA, 'tint'), blockBg(SEA, 'flip')]);
ok('底色實際的顏色：沒有自訂顏色的頁面照網站原本的顏色算；自己挑的就是那個顏色；不對的是空的', blockBg(null, 'soft') === mix('#0b0b0c', '#ffffff', 0.08) && blockBg(null, 'flip') === '#ffffff' && blockBg(SEA, '#1B2C44') === '#1b2c44' && blockBg(SEA, 'pink') === '' && blockBg(SEA, undefined) === '', [blockBg(null, 'soft'), blockBg(SEA, 'pink')]);
ok('換了整頁的顏色，跟著算的底色也跟著換', blockBg(PRESETS[4], 'soft') !== blockBg(SEA, 'soft') && blockBg(PRESETS[4], 'flip') === PRESETS[4].ink);
// 網站不開放自訂顏色
const NOC = { ...R, colors: false };
const coloured = themed(C3(SEA.bg, SEA.ink, SEA.accent), (p) => { p.rows[0].cells[0][0].bg = 'soft'; p.rows[2].cells[0][0].bg = '#1b2c44'; });
const plainOut = cleanPage(coloured, { rules: NOC });
ok('網站不開放自訂顏色：送來的三個顏色與區塊底色都不留，也不當成錯誤', plainOut.theme === null && blocksOf(plainOut).every((b) => !('bg' in b)), plainOut);
ok('網站不開放自訂顏色：連對比不夠、格式不對的顏色也只是不留（創作者不用為了存別的東西先去清顏色）', bad(themed(C3('#ffffff', '#ffffff', 'x'), (p) => { p.rows[0].cells[0][0].bg = 'nope'; }), NOC) === null, bad(themed(C3('#ffffff', '#ffffff', 'x')), NOC));
const stripped = stripColors(coloured);
ok('拿掉顏色：三個顏色變回沒有、每個區塊的底色都拿掉，其他的不動', stripped.theme === null && blocksOf(stripped).every((b) => !('bg' in b)) && same(stripped.rows.map((r) => r.id), coloured.rows.map((r) => r.id)) && same(blocksOf(stripped).map((b) => b.type), blocksOf(coloured).map((b) => b.type)), stripped);
ok('拿掉顏色：原本那一份沒有被改到', coloured.theme.bg === SEA.bg && coloured.rows[0].cells[0][0].bg === 'soft' && stripColors(null) === null);
// 網站不開放站外連結的時候，給觀眾看的那一份先把連結拿掉（查核點 6：業主一關就生效，創作者存的內容不動）
const linked = { v: 1, links: [{ label: 'IG', url: 'https://instagram.com/x' }], theme: null, rows: [{ id: 'rlink01', cols: [1, 1], cells: [
  [{ id: 'btxt001', type: 'text', title: '標題', body: '看 [筆記](https://example.com/n) 與 **[粗體裡的](https://example.com/b)**\n- [清單](http://example.com/l)\n[不是連結](javascript:alert(1)) [也不是](example.com) [沒有網址]' }, { id: 'bbtn001', type: 'button', label: '去看', url: 'https://example.com/go' }],
  [{ id: 'bpic001', type: 'pics', items: [{ img: P1, caption: '說明', url: 'https://example.com/p' }, { img: P2 }] }, { id: 'babout1', type: 'about' }]] }] };
const unlinked = stripLinks(linked);
ok('拿掉站外連結：頁首的連結沒了、按鈕的連結清空（文字留著）、圖片的連結拿掉（說明留著）', same(unlinked.links, []) && blockById(unlinked, 'bbtn001').url === '' && blockById(unlinked, 'bbtn001').label === '去看' && same(blockById(unlinked, 'bpic001').items, [{ img: P1, caption: '說明' }, { img: P2 }]), unlinked);
ok('拿掉站外連結：內文裡的連結只留文字（粗體、清單照舊）；本來就不會變成連結的寫法照原樣', blockById(unlinked, 'btxt001').body === '看 筆記 與 **粗體裡的**\n- 清單\n[不是連結](javascript:alert(1)) [也不是](example.com) [沒有網址]', blockById(unlinked, 'btxt001').body);
ok('拿掉之後的那一份，照「不開放站外連結」的規則檢查是合規的，畫出來一個連結都沒有', bad(unlinked, NOLINK) === null && !/<a /.test(richHtml(blockById(unlinked, 'btxt001').body)) && bad(linked, NOLINK) !== null, [bad(unlinked, NOLINK), bad(linked, NOLINK)]);
ok('拿掉站外連結：原本那一份沒有被改到；列與區塊的樣子不變；沒有版面（null）照樣是 null', linked.links.length === 1 && blockById(linked, 'bbtn001').url === 'https://example.com/go' && linked.rows[0].cells[1][0].items[0].url === 'https://example.com/p'
  && same(blocksOf(unlinked).map((b) => b.id), blocksOf(linked).map((b) => b.id)) && same(unlinked.rows[0].cols, [1, 1]) && stripLinks(null) === null);
// 在每一種底色上要用哪些顏色畫
const siteTone = tone(null);
ok('沒有自訂顏色：算出來的就是網站原本的樣子（次要文字 56%、最淡的 45%、白色的按鈕配深色的字、藍色的外框）', same(siteTone, { bg: '#0b0b0c', ink: '#ffffff', a2: 0.56, a3: 0.45, accent: '#ffffff', on: '#0b0b0c', link: '#ffffff', focus: '#0a84ff' }), siteTone);
// 一份算出來的顏色是不是每一樣都看得清楚：回傳第一個不夠的（都夠回傳 null）
const weak = (tn) => {
  if (!tn) return 'null';
  if (contrast(tn.ink, tn.bg) < 4.5) return ['字', contrast(tn.ink, tn.bg)];
  if (contrast(mix(tn.bg, tn.ink, tn.a2), tn.bg) < 4.5) return ['次要的字', tn.a2, contrast(mix(tn.bg, tn.ink, tn.a2), tn.bg)];
  // 方案卡那種再疊一層淡淡的底（文字色的 8%）的地方：主要的字在那裡看得清楚的話，次要的字也要；主要的字在那裡都不夠（文字與背景只有 4.5～5 : 1），次要的字就不能再變淡
  const card = mix(tn.bg, tn.ink, 0.08);
  if (contrast(tn.ink, card) >= 4.5 ? contrast(mix(card, tn.ink, tn.a2), card) < 4.5 : tn.a2 !== 1) return ['卡片上次要的字', tn.a2, contrast(tn.ink, card), contrast(mix(card, tn.ink, tn.a2), card)];
  if (contrast(mix(tn.bg, tn.ink, tn.a3), tn.bg) < 4.5) return ['最淡的字', tn.a3, contrast(mix(tn.bg, tn.ink, tn.a3), tn.bg)];
  if (!(tn.a3 <= tn.a2 && tn.a2 <= 1 && tn.a2 >= 0.56 && tn.a3 >= 0.45)) return ['濃度', tn.a2, tn.a3];
  if (contrast(tn.on, tn.accent) < 4.5) return ['按鈕上的字', contrast(tn.on, tn.accent)];
  if (contrast(tn.link, tn.bg) < 4.5) return ['連結', contrast(tn.link, tn.bg)];
  if (contrast(tn.accent, tn.bg) < 3) return ['按鈕', contrast(tn.accent, tn.bg)];
  if (contrast(tn.focus, tn.bg) < 3) return ['外框', contrast(tn.focus, tn.bg)];
  return null;
};
for (const p of PRESETS) {
  const tn = tone(p);
  ok(`「${p.name}」整頁：字是挑的文字色、按鈕是強調色、連結用強調色，每一樣都看得清楚`, tn.bg === p.bg && tn.ink === p.ink && tn.accent === p.accent && tn.link === p.accent && !weak(tn), [tn, weak(tn)]);
  ok(`「${p.name}」三種跟著算的底色上：每一樣都看得清楚`, BG_ROLES.every((r) => !weak(tone(p, blockBg(p, r)))), BG_ROLES.map((r) => weak(tone(p, blockBg(p, r)))));
}
const flipTone = tone(SEA, blockBg(SEA, 'flip'));
ok('用文字色當底的區塊：字換成整頁的背景色；強調色在這個底上太接近，按鈕改用字的顏色', flipTone.bg === SEA.ink && flipTone.ink === SEA.bg && flipTone.accent === SEA.bg && flipTone.on === SEA.ink, flipTone);
const softTone = tone(SEA, blockBg(SEA, 'soft'));
ok('淡淡一層底的區塊：字與強調色都和整頁的一樣', softTone.ink === SEA.ink && softTone.accent === SEA.accent && softTone.link === SEA.accent, softTone);
const midTone = tone(C3('#000000', '#ffffff', '#ffffff'), '#777777');
ok('整頁的文字色與背景色在這個底上都看不清楚（中間的灰）：字用黑或白裡比較清楚的那一個', midTone.ink === '#000000' && !weak(midTone), midTone);
ok('底色不是顏色：算不出來（不畫底色）', tone(SEA, 'pink') === null && tone(SEA, '#12') === null && tone(SEA, '') === null);
const edge = tone(C3('#ffffff', '#767676', '#000000'));
ok('文字與背景只有剛好過的 4.54：次要的字不再變淡（和主要的字一樣濃）——這種顏色在方案卡上連主要的字都只有 4.1 左右，是存得進去的最低限度', edge.a2 === 1 && edge.a3 === 1 && contrast('#767676', mix('#ffffff', '#767676', 0.08)) > 4.1 && contrast('#767676', mix('#ffffff', '#767676', 0.08)) < 4.2, [edge, contrast('#767676', mix('#ffffff', '#767676', 0.08))]);
ok('淺色的「米白」：次要的字比網站原本的濃一點（深字配淺底，要濃一點才看得清楚），最淡的字不會比它濃', tone(PRESETS[4]).a2 > 0.56 && tone(PRESETS[4]).a2 < 0.8 && tone(PRESETS[4]).a3 <= tone(PRESETS[4]).a2, tone(PRESETS[4]));
ok('鍵盤操作的外框：深色與淺色的底上都用網站原本的藍色；藍色的底上看不出來，改用文字色', tone(SEA).focus === '#0a84ff' && tone(PRESETS[4]).focus === '#0a84ff' && tone(C3('#0a84ff', '#ffffff', '#ffffff'), '#1f7af0').focus !== '#0a84ff' && tone(C3('#000000', '#ffffff', '#ffffff'), '#0a84ff').focus === '#000000', [tone(SEA).focus, tone(PRESETS[4]).focus, tone(C3('#000000', '#ffffff', '#ffffff'), '#0a84ff')]);
ok('三個顏色的格式不對：照網站原本的顏色算（亂寫的東西不會進到樣式裡）', same(tone({ bg: '"><script>', ink: 'x', accent: 'y' }), siteTone) && same(tone('nope'), siteTone));
const dimTone = tone(C3('#ffffff', '#cccccc', '#000000'));
ok('對比不夠的顏色（還在挑、存不進去的那一種）：照挑的畫出來給創作者看，次要的字不再變淡', dimTone.ink === '#cccccc' && dimTone.a2 === 1 && dimTone.a3 === 1, dimTone);
// 亂挑 3000 組：只要三個顏色存得進去，不管區塊的底色挑什麼，每一樣都看得清楚
(() => {
  let seed = 20261123;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const any = () => '#' + [0, 0, 0].map(() => rand(256).toString(16).padStart(2, '0')).join('');
  let tried = 0, wrong = null;
  for (let i = 0; i < 400000 && tried < 3000; i++) {
    const th = C3(any(), any(), any());
    if (themeProblem(th)) continue;
    tried += 1;
    const cases = [[undefined, tone(th)], ...BG_ROLES.map((r) => [r, tone(th, blockBg(th, r))]), ...[any(), any(), any()].map((c) => [c, tone(th, c)])];
    for (const [where, tn] of cases) { const w = weak(tn); if (w && !wrong) wrong = { th, where, tn, w }; }
  }
  ok('亂挑 3000 組存得進去的顏色，各配 7 種底色（整頁、三種跟著算的、三個亂挑的）：字、次要的字、按鈕上的字、連結全部 4.5 : 1 以上', tried === 3000 && !wrong, { tried, wrong });
})();
// 寫進網頁的樣式
const css = toneCss(tone(SEA));
ok('寫進網頁的樣式只有八個變數，值只有 #rrggbb 與數字', /^--pg-bg:#[0-9a-f]{6};--pg-ink:\d{1,3}, \d{1,3}, \d{1,3};--pg-a2:[0-9.]+;--pg-a3:[0-9.]+;--pg-accent:#[0-9a-f]{6};--pg-on:#[0-9a-f]{6};--pg-link:#[0-9a-f]{6};--pg-focus:#[0-9a-f]{6}$/.test(css), css);
ok('文字色寫成三個數字（紅、綠、藍）：#f3efe6 → 243, 239, 230', css.includes('--pg-ink:243, 239, 230;'), css);
ok('沒有算出顏色：樣式是空的', toneCss(null) === '' && toneCss(tone(SEA, 'x')) === '');
// 草稿和發佈的差幾處
const NOW4 = { name: '卡拉', about: '', tagline: '' };
ok('換了顏色算 1 處；改了一個區塊的底色算 1 處；兩樣都改算 2 處', diffCount(themed(C3(SEA.bg, SEA.ink, SEA.accent)), defaultPage(), NOW4) === 1
  && diffCount(page((p) => { p.rows[0].cells[0][0].bg = 'soft'; }), defaultPage(), NOW4) === 1
  && diffCount(themed(C3(SEA.bg, SEA.ink, SEA.accent), (p) => { p.rows[0].cells[0][0].bg = 'soft'; }), defaultPage(), NOW4) === 2);
ok('顏色和發佈的一樣：不算', diffCount(themed(C3(SEA.bg, SEA.ink, SEA.accent)), themed(C3(SEA.bg, SEA.ink, SEA.accent)), NOW4) === 0);
ok('補上方案區塊的時候顏色留著', same(normalise(themed(C3(SEA.bg, SEA.ink, SEA.accent), (p) => { p.rows.splice(1, 1); }), { plans: true }).theme, C3(SEA.bg, SEA.ink, SEA.accent)));
ok('複製一塊：底色跟著複製；搬移、換欄數之後底色還在', (() => {
  const p = page((x) => { x.rows[2].cells[0][0].bg = 'tint'; });
  const d = dupBlock(p, 'bvideo0');
  return blockById(d.page, d.id).bg === 'tint' && blockById(moveUp(p, 'bvideo0'), 'bvideo0').bg === 'tint' && blockById(setCols(p, 'rvideo0', [1, 1]), 'bvideo0').bg === 'tint';
})());

/* ---------- 全站規則裡「版面」那一組 ---------- */
ok('預設：一頁 40 個區塊、頭像 1 MB、封面與圖片 3 MB、可以放站外連結、可以自訂顏色', same(DEFAULT_RULES.page, { maxBlocks: 40, avatarKb: 1024, coverKb: 3072, picKb: 3072, links: true, colors: true }), DEFAULT_RULES.page);
ok('沒存過、亂填的：用預設值', same(rulesOf(null).page, DEFAULT_RULES.page) && same(rulesOf({ page: { maxBlocks: -3, avatarKb: 'x', coverKb: 99999999, picKb: 1.5, links: 'yes', colors: 1 } }).page, DEFAULT_RULES.page), rulesOf({ page: { maxBlocks: -3 } }).page);
ok('業主改過的照存的', same(rulesOf({ page: { maxBlocks: 12, avatarKb: 512, coverKb: 2048, picKb: 1024, links: false, colors: false } }).page, { maxBlocks: 12, avatarKb: 512, coverKb: 2048, picKb: 1024, links: false, colors: false }));
ok('多了「版面」這一組，原本的三組不受影響', same({ plans: rulesOf(null).plans, loyalty: rulesOf(null).loyalty, commissionBp: rulesOf(null).commissionBp }, { plans: { ...DEFAULT_RULES.plans }, loyalty: { monthPoints: 100, levels: [...DEFAULT_RULES.loyalty.levels], adjust: [50, 200] }, commissionBp: 2000 }));

console.log(fail ? `\n版面的共用規則：${fail} 項沒過（共 ${pass + fail} 項）` : `\n版面的共用規則：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
