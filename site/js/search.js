/*
 * 搜尋（業主版-FR-023）：search.html，底部選單的「搜尋」、側欄最上面的「搜尋」
 * ------------------------------------------------------------
 * 最上面一個搜尋框。電腦一打開游標就在裡面；按「/」也會跳進去（shell.js）；網址帶 ?q= 就直接找。
 *   還沒打字：
 *     - 分類方格：管理端的每個分類一格（到首頁只看那個分類），另外固定一格「直播」（到直播清單），有直式影片時多一格「短片」（到首頁的短片區）
 *     - 標籤：有標籤、而且管理端沒有關掉時，列出有影片的標籤（到首頁只看那個標籤）
 *   打字之後（邊打邊找，不用按 Enter）：
 *     - 創作者：名稱裡有這些字的（頭像與名稱，到創作者頁）
 *     - 影片：和首頁的找片列同一套比對（Shell.matches：片名、集名、系列名、創作者名、標籤），用同一種影片卡片
 *     - 都沒有：「找不到符合的結果。」
 * 訪客點影片卡片：和首頁一樣由 shell.js 攔下來，先登入或註冊，成功之後接著到那支影片。
 * 過渡的原則和首頁一樣：打字造成的變化立刻更新，不等動畫；新出現的那一段、新出現的卡片用淡入。
 * 搜尋全部在瀏覽器裡比對片庫清單，不另外問後台。
 */
(function () {
  const { SITE, ICON, Shell } = window;
  const { esc, card } = Shell;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const app = $('#app');
  const MAX = 60;   // 一次最多列幾支影片（再多就請他多打幾個字）
  let q = (new URLSearchParams(location.search).get('q') || '').trim();
  let onScreen = new Set();   // 現在畫面上有哪些影片：再出現的不重新淡入
  let mode = '';              // 現在畫的是哪一種：browse（還沒打字）、hits（有結果）、none（找不到）

  const show = (key) => !SITE.sections || SITE.sections[key] !== false;   // 管理端可以關掉的區塊
  const hasShorts = () => show('shorts') && SITE.videos.some((v) => v.orient === 'v');
  // 有影片的標籤，影片多的在前，最多 40 個
  function tags() {
    if (!show('tags')) return [];
    const n = {};
    SITE.tagGroups.forEach((g) => g.tags.forEach((t) => { n[t] = 0; }));
    SITE.videos.forEach((v) => v.tags.forEach((t) => { if (t in n) n[t] += 1; }));
    return Object.keys(n).filter((t) => n[t] > 0).sort((a, b) => n[b] - n[a]).slice(0, 40);
  }

  const head = (title, more) => `<div class="sec__head"><h2>${title}</h2>${more || ''}</div>`;
  // 還沒打字：分類方格與標籤
  function browseHtml(fresh) {
    const cls = fresh ? ' is-new' : '';
    const tiles = SITE.shelves.map((s) => {
      const n = SITE.videos.filter((v) => SITE.shelfOf(v) === s.id).length;
      return `<a class="tile" href="index.html?series=${encodeURIComponent(s.id)}#videos" data-tile="${esc(s.id)}"><span class="tile__name">${esc(s.name)}</span><span class="tile__n">${n ? n + ' 支' : '還沒有影片'}</span></a>`;
    });
    if (SITE.liveMenu) tiles.push(`<a class="tile" href="live.html" data-tile="live"><span class="tile__name">${ICON('live')}${esc(SITE.labels.live)}${SITE.streams.length ? '<i class="live-dot" role="img" aria-label="直播中"></i>' : ''}</span><span class="tile__n">${SITE.streams.length ? SITE.streams.length + ' 場正在播' : '現在沒有人在播'}</span></a>`);
    if (hasShorts()) tiles.push(`<a class="tile" href="index.html#shorts" data-tile="shorts"><span class="tile__name">${ICON('phone')}短片</span><span class="tile__n">${SITE.videos.filter((v) => v.orient === 'v').length} 支</span></a>`);
    const tg = tags();
    return (tiles.length ? `<div class="search__sec${cls}" id="cats">${head(esc(SITE.labels.group))}<div class="tiles">${tiles.join('')}</div></div>` : '')
      + (tg.length ? `<div class="search__sec${cls}" id="tags">${head('標籤')}<div class="search__tags">${tg.map((t) => `<a class="tag" href="index.html?tag=${encodeURIComponent(t)}#videos" data-tag-link="${esc(t)}">${esc(t)}</a>`).join('')}</div></div>` : '');
  }
  // 打字之後：先創作者，再影片
  function hitsHtml(people, videos, fresh) {
    const cls = fresh ? ' is-new' : '';
    const list = videos.slice(0, MAX);
    return (people.length ? `<div class="search__sec${cls}" id="hit-creators">${head('創作者', `<span class="sec__note">${people.length} 位</span>`)}<div class="me__people">${people.map((c) => `<a class="me__person" href="creator.html?id=${encodeURIComponent(c.id)}" data-hit-creator="${esc(c.id)}">
          <span class="avatar${c.avatar ? ' has-pic' : ''}" aria-hidden="true">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" loading="lazy" decoding="async">` : esc((c.name || '?').slice(0, 1))}</span>
          <span class="me__person-name">${esc(c.name)}</span>
        </a>`).join('')}</div></div>` : '')
      + (list.length ? `<div class="search__sec${cls}" id="hit-videos">${head('影片', `<span class="sec__note">${videos.length > MAX ? `前 ${MAX} 支（共 ${videos.length} 支）` : `共 ${videos.length} 支`}</span>`)}<div class="grid" id="hit-grid">${list.map((v) => card(v, { fresh: !onScreen.has(v.id) })).join('')}</div></div>` : '');
  }

  function render() {
    const body = $('#search-body');
    const was = mode;
    if (!q) {
      mode = 'browse';
      onScreen = new Set();
      body.innerHTML = browseHtml(was !== 'browse') || '<p class="search__none">還沒有可以逛的分類。</p>';
    } else {
      const low = q.toLowerCase();
      const people = SITE.creators.filter((c) => (c.name || '').toLowerCase().includes(low));
      const videos = SITE.videos.filter((v) => Shell.matches(v, q));
      mode = people.length || videos.length ? 'hits' : 'none';
      body.innerHTML = mode === 'hits' ? hitsHtml(people, videos, was !== 'hits') : `<p class="search__none${was !== 'none' ? ' is-new' : ''}" id="search-empty" role="status">找不到符合的結果。</p>`;
      onScreen = new Set(videos.slice(0, MAX).map((v) => v.id));
    }
    $('#q-clear').hidden = !q;
    document.title = `${q ? q + ' · ' : ''}搜尋 · ${SITE.name}`;
  }

  const hint = SITE.hasClub ? '搜尋影片、創作者' : '搜尋影片';
  app.innerHTML = `<section class="sec search" id="search">
      <div class="search__bar" id="search-bar">
        ${ICON('search')}
        <input data-search id="q" type="search" inputmode="search" enterkeyhint="search" placeholder="${hint}" autocomplete="off" aria-label="${hint}">
        <button class="search__clear" type="button" id="q-clear" aria-label="清除" hidden>${ICON('x')}</button>
      </div>
      <div id="search-body"></div>
    </section>`;
  const input = $('#q');

  // 網址跟著換（重新整理、從播放頁按上一頁回來，都回到同一個結果）
  const keepUrl = () => { try { history.replaceState(history.state, '', q ? '?q=' + encodeURIComponent(q) : location.pathname); } catch (e) { /* 換不了就算了 */ } };
  // shell.js 在搜尋框有輸入時發出 search 這個通知（首頁的找片列用的是同一個）
  document.addEventListener('search', (e) => { q = (e.detail || '').trim(); keepUrl(); render(); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#q-clear')) { Shell.setQuery(''); q = ''; keepUrl(); render(); input.focus(); return; }
    if (e.target.closest('#search-bar') && !e.target.closest('button')) { input.focus(); return; }
    // 已經在搜尋頁，再按一次底部或側欄的「搜尋」：游標進搜尋框
    if (e.target.closest('#dock [data-nav="search"], #side [data-nav="search"]')) input.focus({ preventScroll: true });
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); Shell.setQuery(''); q = ''; keepUrl(); render(); } });
  // 登入、登出、片庫清單重新讀過：卡片上的鎖頭跟著換
  document.addEventListener('catalog:change', () => Shell.morph(render, { flat: true }));

  if (q) Shell.setQuery(q);
  render();
  // 電腦：一打開游標就在搜尋框裡（手機不自動跳出鍵盤）
  if (matchMedia('(hover: hover) and (min-width: 901px)').matches) input.focus({ preventScroll: true });
})();
