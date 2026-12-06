/*
 * 點數儲值（業主版-FR-006、FR-008）
 * ------------------------------------------------------------
 * 一頁三個畫面，原地接續：
 *   選擇（點數包、付款方式 → 建立訂單）→ 付款（金額、地址、倒數、進度）→ 已入點
 * 付款方式全部列出（穩定幣四條鏈、USD、NTD、RMB）；還沒接通的照樣看得到、選得到，按鈕寫「尚未開放」。
 * 從會員的帳號頁面進來時網址是 /#t=一次性憑證：一拿到就從網址列清掉，再用 POST 換成這裡自己的登入。
 *
 * 安全：
 *   - 金額、點數由後台算；這裡只送「點數包代號、付款方式、這一筆的編號」
 *   - 後台給的文字一律經過 esc() 才放進畫面
 *   - 頁面沒有寫在 HTML 裡的程式或樣式（CSP 不准）；動態的位置用 class 或 CSSOM 設
 *
 * 過場：
 *   - 選點數包、選鏈、切幣別、切付款方式：外框、圓點、切換鈕的底色都有 CSS 過渡；換付款方式時下面那一塊用形變過渡換
 *   - 建立訂單：按鈕擴張成付款卡片（view-transition-name: pay）；付款卡片再變成「已入點」
 *   - 進度一格一格亮、上方的餘額換數字
 */
(function () {
  const app = document.querySelector('#app');
  const meBox = document.querySelector('#me');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const two = (n) => String(n).padStart(2, '0');
  const when = (t) => { const d = new Date(t); return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const short = (s) => (s && s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s || '—');

  // 畫面變化交給瀏覽器做形變過渡；不支援或使用者要減少動態時直接換
  function morph(update) {
    if (!document.startViewTransition || reduce.matches) { update(); return Promise.resolve(); }
    return document.startViewTransition(update).finished.catch(() => {});
  }

  async function api(method, path, body) {
    const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin', cache: 'no-store' });
    let data = {};
    try { data = await r.json(); } catch { data = {}; }
    if (!r.ok) throw Object.assign(new Error(data.error || '連不上，請稍後再試。'), { status: r.status, code: data.code, field: data.field });
    return data;
  }

  let toastTimer = 0;
  function toast(text) {
    document.querySelector('.toast')?.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = text;
    document.body.append(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 250); }, 2600);
  }

  /* ---------- 狀態 ---------- */
  let S = null;                 // GET /api/state 的結果
  let orders = [];              // 我的訂單
  // group：crypto（穩定幣）或法幣代號 USD／NTD／RMB
  const pick = { pack: null, group: 'crypto', token: 'USDT', chain: null };
  let current = null;           // 付款畫面上的那一張訂單
  let poll = 0, tick = 0;

  const STATUS = {
    open: ['等待付款', 'is-wait'], seen: ['看到轉帳，等確認', 'is-wait'], paid: ['確認了，正在入點', 'is-wait'],
    credited: ['已入點', ''], expired: ['已逾時', 'is-off'], cancelled: ['已取消', 'is-off'], manual: ['業主處理中', 'is-bad'], dismissed: ['業主已結案', 'is-off'],
  };
  const live = (o) => o && ['open', 'seen', 'paid'].includes(o.status);

  let shownBalance = null;
  function header() {
    if (S && S.me) {
      const changed = shownBalance !== null && shownBalance !== S.balance;
      meBox.innerHTML = `<span class="avatar">${esc((S.me.name || '?').slice(0, 1))}</span><span>${esc(S.me.name)}</span><span class="sep">·</span><b${changed ? ' class="is-new"' : ''}>${num(S.balance)}</b>點`;
      shownBalance = S.balance;
    } else meBox.innerHTML = '';
    document.querySelector('#dev-note').hidden = !(S && S.dev);
  }
  const steps = (n) => `<ol class="steps">${['選點數包', '選付款方式', '付款'].map((t, i) =>
    `<li class="${i + 1 === n ? 'is-on' : i + 1 < n ? 'is-done' : ''}"><i>${i + 1}</i><span>${t}</span></li>`).join('')}</ol>`;

  /* ---------- 直接打開（沒有帶著憑證進來）：說明怎麼儲值，列出點數包與全部的付款方式（不能選） ---------- */
  function renderGate(message) {
    clearTimers();
    const P = S ? S.packs : [];
    const M = S && S.methods;
    app.innerHTML = `<h1>儲值點數</h1>
      <p class="pt__lead">${esc(message || '請從你的帳號頁面按「儲值」進來，這一頁不另外登入。')}</p>
      <ol class="how">
        <li><i>1</i><div><b>從帳號頁面按「儲值」</b><span>會自動帶著你的帳號過來，不用再輸入密碼。</span></div></li>
        <li><i>2</i><div><b>選點數包與付款方式</b><span>穩定幣或法幣，下面列出全部的選項。</span></div></li>
        <li><i>3</i><div><b>付款，自動入點</b><span>付款確認之後，點數馬上加到你的帳號。</span></div></li>
      </ol>
      ${P.length ? `<section class="blk"><h2>點數包</h2><div class="packs packs--show">${P.map((p) => `<div class="pack">
          <span class="pack__pts">${num(p.points)}<small>點</small></span><span class="pack__bonus">${p.bonus ? `加送 ${num(p.bonus)} 點` : ''}</span>
          <span class="pack__price"><b>${num(p.price)}</b>USDT／USDC</span></div>`).join('')}</div></section>` : ''}
      ${M ? `<section class="blk"><h2>付款方式</h2><ul class="mlist">
          <li><b>穩定幣</b><span>${M.crypto.map((c) => `${esc(c.name)}（${esc(c.tokens.join('、'))}）`).join('、')}</span></li>
          ${M.fiat.map((f) => `<li><b>${esc(f.name)}（${esc(f.code)}）</b><span>${f.open ? '可以使用' : '尚未開放'}</span></li>`).join('')}
        </ul></section>` : ''}`;
  }

  /* ---------- 我的儲值紀錄 ---------- */
  function ordersHtml() {
    if (!orders.length) return '';
    return `<section class="blk" id="orders"><h2>我的儲值紀錄</h2><ol class="orders">${orders.map((o) => {
      const [label, cls] = STATUS[o.status] || [o.status, ''];
      const tag = live(o) ? 'button' : 'li';
      return `<${tag} class="ord"${live(o) ? ` type="button" data-order="${esc(o.id)}"` : ''}>
        <span class="ord__what">${num(o.total)} 點</span><span class="ord__st ${cls}">${esc(label)}</span>
        <span class="ord__sub">${when(o.createdAt)} · ${esc(o.chainName)} · ${esc(o.amount)} ${esc(o.token)}</span><span class="ord__tx">${esc(short(o.tx))}</span>
      </${tag}>`;
    }).join('')}</ol></section>`;
  }

  /* ---------- 選擇：點數包、付款方式 ---------- */
  const GROUPS = () => [['crypto', '穩定幣'], ...S.methods.fiat.map((f) => [f.code, f.name])];
  const packOf = () => S.packs.find((p) => p.id === pick.pack);
  const chainOf = () => S.methods.crypto.find((c) => c.id === pick.chain);
  const fiatOf = () => S.methods.fiat.find((f) => f.code === pick.group);
  // 一個點數包在現在選的付款方式下的價格（文字）。法幣沒定價時是 null
  function priceText(p) {
    if (pick.group === 'crypto') return { big: num(p.price), unit: 'USDT／USDC' };
    const f = fiatOf(), v = p.fiat && p.fiat[pick.group];
    if (v == null) return null;
    return { big: f.symbol + v.toLocaleString('en-US', { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals }), unit: f.code };
  }
  function defaults() {
    if (!S.packs.some((p) => p.id === pick.pack)) pick.pack = (S.packs[1] || S.packs[0] || {}).id || null;
    if (!GROUPS().some(([k]) => k === pick.group)) pick.group = 'crypto';
    const ok = (c) => c.tokens.includes(pick.token);
    // 預設挑開著的鏈（BNB Chain 優先）；一條都沒開就照順序挑第一條收這種幣的
    if (!S.methods.crypto.some((c) => c.id === pick.chain && ok(c))) {
      const open = S.methods.crypto.filter((c) => c.open && ok(c));
      pick.chain = (open.find((c) => c.id === 'bsc') || open[0] || S.methods.crypto.find((c) => c.id === 'bsc' && ok(c)) || S.methods.crypto.find(ok) || {}).id || null;
    }
  }
  const tag = (open) => (open ? '' : '<span class="tag">尚未開放</span>');
  function panelHtml() {
    if (pick.group === 'crypto') {
      const tokens = [...new Set(S.methods.crypto.flatMap((c) => c.tokens))];
      return `<p class="blk__note">USDT 或 USDC，錢直接轉到收款錢包，鏈上確認後自動入點。轉帳時鏈要選一樣的，轉錯鏈無法自動入點。</p>
        <div class="seg coin" role="radiogroup" aria-label="幣別"><span class="seg__blob"></span>${tokens.map((t) => `<button class="seg__item" type="button" role="radio" data-token="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <div class="chains" role="radiogroup" aria-label="鏈">${S.methods.crypto.map((c) => `
          <button class="chain" type="button" role="radio" data-chain="${esc(c.id)}">
            <span class="chain__dot"></span><span class="chain__name">${esc(c.name)}<small>${esc(c.std)}</small>${tag(c.open)}</span><span class="chain__fee">${esc(c.note)}</span>
          </button>`).join('')}</div>`;
    }
    const f = fiatOf();
    return `<div class="fiat">
        <div class="fiat__head"><span class="fiat__name">${esc(f.name)}付款<small>${esc(f.code)}</small></span>${f.open ? '<span class="tag tag--ok">可以使用</span>' : tag(false)}</div>
        <p class="fiat__note">${f.open ? '按「建立訂單」之後，會轉到付款服務完成付款，付款確認後自動入點。' : '這個付款方式還在準備中。開放之後，按「建立訂單」會轉到付款服務完成付款，付款確認後自動入點。'}</p>
      </div>`;
  }
  function renderPick() {
    clearTimers();
    scrollTo(0, 0);   // 換畫面一律從最上面開始
    current = null;
    defaults();
    app.innerHTML = `<h1>儲值點數</h1>
      <p class="pt__lead">選一個點數包和付款方式。點數永久有效，用了就不退。</p>
      ${steps(2)}
      <section class="blk"><h2>點數包</h2>
        <div class="packs" role="radiogroup" aria-label="點數包">${S.packs.map((p) => `
          <button class="pack" type="button" role="radio" data-pack="${esc(p.id)}">
            <span class="pack__pts">${num(p.points)}<small>點</small></span>
            <span class="pack__bonus">${p.bonus ? `加送 ${num(p.bonus)} 點` : ''}</span>
            <span class="pack__price" data-pack-price></span>
          </button>`).join('')}</div>
      </section>
      <section class="blk"><h2>付款方式</h2>
        <div class="seg methods" role="radiogroup" aria-label="付款方式"><span class="seg__blob"></span>${GROUPS().map(([k, n]) => `<button class="seg__item" type="button" role="radio" data-group="${esc(k)}">${esc(n)}</button>`).join('')}</div>
        <div class="panel" id="panel">${panelHtml()}</div>
      </section>
      <div class="sum">
        <dl><dt>得到</dt><dd id="sum-get"></dd><dt>要付</dt><dd id="sum-pay"></dd></dl>
        <button class="btn btn--primary" type="button" id="create">建立訂單</button>
      </div>
      <p class="sum__hint" id="sum-hint"></p>
      <p class="err" id="create-err" hidden></p>
      ${ordersHtml()}`;
    syncPick();
  }
  // 切換鈕的底色：量出選中那一顆的位置與寬度（CSSOM，CSP 允許），滑過去
  function syncSeg(seg, attr, value) {
    if (!seg) return;
    const items = [...seg.querySelectorAll(`[data-${attr}]`)];
    items.forEach((b) => { const on = b.dataset[attr] === value; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
    const it = items.find((b) => b.dataset[attr] === value) || items[0];
    const blob = seg.querySelector('.seg__blob');
    if (it && blob) { blob.style.setProperty('--x', `${it.offsetLeft}px`); blob.style.width = `${it.offsetWidth}px`; }
  }
  // 換文字時淡入（價格從 USDT 換成 NT$ 之類），不是瞬間換掉；第一次畫出來不動
  function swap(el, html) {
    if (!el || el.innerHTML === html) return;
    const first = el.innerHTML === '';
    el.innerHTML = html;
    if (first || reduce.matches) return;
    el.classList.remove('is-fresh');
    void el.offsetWidth;   // 讓同一個動畫可以再播一次
    el.classList.add('is-fresh');
  }
  // 選擇改變：原地換 class 與文字（不重畫），外框、圓點、底色才有過渡
  function syncPick() {
    defaults();
    app.querySelectorAll('[data-pack]').forEach((b) => {
      const on = b.dataset.pack === pick.pack; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on);
      const pr = priceText(S.packs.find((p) => p.id === b.dataset.pack));
      swap(b.querySelector('[data-pack-price]'), pr ? `<b>${esc(pr.big)}</b>${esc(pr.unit)}` : '<b>—</b>還沒定價');
    });
    syncSeg(app.querySelector('.methods'), 'group', pick.group);
    syncSeg(app.querySelector('.coin'), 'token', pick.token);
    app.querySelectorAll('[data-chain]').forEach((b) => {
      const c = S.methods.crypto.find((x) => x.id === b.dataset.chain);
      const usable = c.tokens.includes(pick.token);
      b.disabled = !usable;
      b.querySelector('.chain__fee').textContent = usable ? c.note : `不收 ${pick.token}`;
      const on = usable && c.id === pick.chain;
      b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on);
    });
    const p = packOf(), crypto = pick.group === 'crypto', c = chainOf(), f = !crypto && fiatOf();
    const pr = p && priceText(p);
    const open = crypto ? !!(c && c.open) : !!(f && f.open);
    swap(app.querySelector('#sum-get'), p ? `${num(p.points + p.bonus)}<small>點</small>` : '—');
    swap(app.querySelector('#sum-pay'), !p ? '—' : crypto ? (c ? `約 ${esc(pr.big)}<small>${esc(pick.token)} · ${esc(c.name)}</small>` : '—') : pr ? `${esc(pr.big)}<small>${esc(f.name)}</small>` : '—<small>還沒定價</small>');
    const btn = app.querySelector('#create');
    btn.disabled = !(p && open && pr);
    btn.textContent = open ? '建立訂單' : '尚未開放';
    app.querySelector('#sum-hint').textContent = !open ? '這個付款方式還在準備中，開放之後就能使用。可以先換別的付款方式。'
      : crypto ? '下一步會給你精確的金額（多幾位小數，用來辨識是你這一筆）與收款地址，30 分鐘內有效。' : '下一步會轉到付款服務完成付款。';
  }
  /*
   * 換付款方式（穩定幣 ↔ 法幣）：底色先滑過去；下面那一塊的高度從舊的平滑變成新的（量出來的像素），新內容淡入。
   * 不用瀏覽器的形變過渡：那個過渡進行中，真的滑鼠點擊會被吞掉（切完馬上點 USDC 會沒反應，畫面檢查抓到的）
   */
  let swapEnd = null;
  function setGroup(g) {
    if (g === pick.group) return;
    pick.group = g;
    syncSeg(app.querySelector('.methods'), 'group', g);
    const panel = app.querySelector('#panel');
    if (swapEnd) swapEnd();
    const h0 = panel.offsetHeight;
    panel.innerHTML = panelHtml();
    syncPick();
    if (reduce.matches) return;
    const h1 = panel.offsetHeight;
    panel.style.height = `${h0}px`;
    void panel.offsetHeight;   // 先讓瀏覽器記住舊的高度，下一行才會有過渡
    panel.classList.add('is-swap');
    panel.style.height = `${h1}px`;
    const timer = setTimeout(() => swapEnd && swapEnd(), 600);
    swapEnd = () => { clearTimeout(timer); panel.style.height = ''; panel.classList.remove('is-swap'); swapEnd = null; };
    panel.addEventListener('transitionend', (e) => { if (e.target === panel && swapEnd) swapEnd(); }, { once: true });
  }

  let creating = false;
  async function create(btn) {
    if (creating) return;
    creating = true;
    btn.disabled = true;
    const err = app.querySelector('#create-err');
    err.hidden = true;
    try {
      const body = pick.group === 'crypto' ? { pack: pick.pack, chain: pick.chain, token: pick.token } : { pack: pick.pack, method: 'fiat', currency: pick.group };
      const r = await api('POST', '/api/orders', { ...body, idem: crypto.randomUUID() });
      btn.classList.add('vt-pay');   // 按鈕擴張成付款卡片
      orders = [r.order, ...orders.filter((o) => o.id !== r.order.id)];
      await morph(() => renderPay(r.order));
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      btn.disabled = false;
      if (e.status === 401) loadState();
    }
    creating = false;
  }

  /* ---------- 付款 ---------- */
  function trackHtml(o) {
    const stage = { open: 0, expired: 0, cancelled: 0, seen: 1, manual: 1, paid: 2, credited: 3 }[o.status] ?? 0;
    const need = o.need === 'finalized' ? '要等到最終確定' : `要 ${o.need} 次確認`;
    const first = o.status === 'dismissed' ? ['業主已結案', '這筆訂單沒有入點，業主已經處理過。有問題請聯絡業主。'] : stage >= 1 ? ['已轉帳', `交易 ${esc(short(o.tx))}`] : o.status === 'expired' ? ['已逾時', '這筆訂單已經失效。已經轉了的話，業主會人工處理。'] : o.status === 'cancelled' ? ['已取消', '這筆訂單已經取消。'] : ['等待付款', `剩 <span class="left" id="left"></span>，時間到這筆訂單就失效`];
    const second = o.status === 'manual' ? ['業主處理中', '這筆轉帳需要業主確認（例如逾時才付），確認後會幫你入點。'] : ['看到轉帳，等鏈上確認', o.status === 'seen' ? `${o.chainName} ${need}，目前 ${o.need === 'finalized' ? '還沒最終確定' : `${o.confirmations} 次`}` : `${o.chainName} ${need}`];
    const rows = [first, second, ['已入點', `${num(o.total)} 點加到你的帳號，馬上就能用`]];
    const cls = (i) => {
      if (o.status === 'manual') return i === 0 ? 'is-done' : i === 1 ? 'is-bad' : '';
      if (o.status === 'expired' || o.status === 'cancelled' || o.status === 'dismissed') return '';
      if (i < stage) return 'is-done';
      return i === stage ? (stage === 3 ? 'is-done' : 'is-now') : '';
    };
    return rows.map((r, i) => `<div class="tr ${cls(i)}"><span class="tr__dot"></span><div><div class="tr__t">${r[0]}</div><div class="tr__s">${r[1]}</div></div></div>`).join('');
  }
  // 金額：小數四位畫底線（用來辨識是哪一筆的就是這四位）
  function amountHtml(o) {
    const [whole, frac = ''] = o.amount.split('.');
    return `${esc(whole)}.<em>${esc(frac)}</em><small>${esc(o.token)}</small>`;
  }
  function addrHtml(a) { return a.length > 12 ? `<b>${esc(a.slice(0, 6))}</b>${esc(a.slice(6, -6))}<b>${esc(a.slice(-6))}</b>` : esc(a); }
  function renderPay(o) {
    clearTimers();
    scrollTo(0, 0);   // 換畫面一律從最上面開始
    current = o;
    const open = o.status === 'open';
    app.innerHTML = `<h1>付款</h1>
      <p class="pt__lead">${open ? '在你的錢包轉出下面的金額。看到轉帳之後，這一頁會自己更新，不用重新整理。' : '這一頁會自己更新，不用重新整理。'}</p>
      ${steps(3)}
      <section class="pay vt-pay">
        <div><div class="pay__k">轉帳金額</div>
          <div class="pay__v"><span class="pay__amt">${amountHtml(o)}</span><button class="copy" type="button" data-copy="${esc(o.amount)}">複製</button></div>
          <p class="pay__warn">小數也要一模一樣。少了、多了都無法自動入點。</p></div>
        <div><div class="pay__k">鏈</div><div class="pay__v pay__chain"><b>${esc(o.chainName)}</b><span>${esc(o.std)}，只能用這條鏈</span></div></div>
        <div><div class="pay__k">收款地址</div>
          <div class="pay__v"><span class="addr">${addrHtml(o.address)}</span><button class="copy" type="button" data-copy="${esc(o.address)}">複製</button></div>
          <p class="pay__warn">貼到錢包之後，核對前 6 碼與後 6 碼。</p></div>
      </section>
      <div class="track" id="track">${trackHtml(o)}</div>
      <div class="pay__foot"><span>訂單 ${esc(o.id)}</span>
        <button class="text-btn" type="button" id="to-pick">${open ? '換一個點數包' : '回到儲值'}</button>
        ${open ? '<button class="text-btn grow" type="button" id="cancel">取消這筆訂單</button>' : ''}</div>`;
    countdown();
    tick = setInterval(countdown, 1000);
    if (live(o)) poll = setInterval(refresh, 4000);
  }
  function countdown() {
    const el = app.querySelector('#left');
    if (!el || !current) return;
    const ms = Math.max(0, current.expiresAt - Date.now());
    el.textContent = `${two(Math.floor(ms / 60000))}:${two(Math.floor(ms / 1000) % 60)}`;
    if (!ms && current.status === 'open') refresh();
  }
  let refreshing = false;
  async function refresh() {
    if (!current || refreshing) return;
    refreshing = true;
    try {
      const r = await api('GET', '/api/orders/' + current.id);
      const o = r.order;
      orders = orders.map((x) => (x.id === o.id ? o : x));
      if (o.status === 'credited') {
        const before = S.balance;
        if (typeof r.balance === 'number') S.balance = r.balance;
        await morph(() => { header(); renderDone(o, before); });
      } else if (o.status !== current.status || o.confirmations !== current.confirmations) {
        const was = current.status;
        current = o;
        if (!live(o)) clearTimers();
        // 進度原地換（點一格一格亮）；狀態從「等待」變成別的時，說明與按鈕也換
        if (was === 'open' && o.status !== 'open') morph(() => renderPay(o));
        else { const t = app.querySelector('#track'); if (t) t.innerHTML = trackHtml(o); }
      }
    } catch (e) {
      if (e.status === 401) { clearTimers(); loadState(); }
    }
    refreshing = false;
  }

  /* ---------- 已入點 ---------- */
  function renderDone(o, before) {
    clearTimers();
    scrollTo(0, 0);   // 換畫面一律從最上面開始
    current = null;
    app.innerHTML = `<h1>已入點</h1>
      <p class="pt__lead">謝謝。點數已經加到你的帳號。</p>
      ${steps(4)}
      <section class="done vt-pay">
        <div class="done__num">+${num(o.total)}<small>點</small></div>
        <p class="done__was">${typeof before === 'number' ? `餘額 ${num(before)} → ${num(S.balance)} 點 · ` : ''}交易 ${esc(short(o.tx))}</p>
        <div class="done__acts"><button class="btn btn--primary" type="button" id="to-pick">再儲值一筆</button></div>
      </section>
      ${ordersHtml()}`;
  }

  function clearTimers() { clearInterval(poll); clearInterval(tick); poll = tick = 0; }

  /* ---------- 操作 ---------- */
  let cancelArmed = false;
  app.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.pack) { pick.pack = b.dataset.pack; syncPick(); return; }
    if (b.dataset.token) { pick.token = b.dataset.token; syncPick(); return; }
    if (b.dataset.chain) { pick.chain = b.dataset.chain; syncPick(); return; }
    if (b.dataset.group) { setGroup(b.dataset.group); return; }
    if (b.id === 'create') { create(b); return; }
    if (b.dataset.copy) {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '已複製'; b.classList.add('is-done'); setTimeout(() => { b.textContent = '複製'; b.classList.remove('is-done'); }, 1600); }
      catch { toast('複製不了，請手動選取。'); }
      return;
    }
    if (b.dataset.order) {
      const o = orders.find((x) => x.id === b.dataset.order);
      if (o) { b.classList.add('vt-pay'); morph(() => renderPay(o)); }
      return;
    }
    if (b.id === 'to-pick') { morph(() => renderPick()); return; }
    if (b.id === 'cancel') {
      // 取消要按兩次：第一次變成「確定取消？」
      if (!cancelArmed) { cancelArmed = true; b.textContent = '確定取消？再按一次'; setTimeout(() => { cancelArmed = false; if (b.isConnected) b.textContent = '取消這筆訂單'; }, 3000); return; }
      cancelArmed = false;
      try {
        const r = await api('POST', `/api/orders/${current.id}/cancel`, {});
        orders = orders.map((x) => (x.id === r.order.id ? r.order : x));
        toast('已取消這筆訂單');
        morph(() => renderPick());
      } catch (err) { toast(err.message); refresh(); }
    }
  });

  /* ---------- 開始 ---------- */
  async function loadState() {
    try {
      S = await api('GET', '/api/state');
    } catch (e) {
      app.innerHTML = `<h1>儲值點數</h1><p class="pt__lead">${esc(e.message)}</p>`;
      return;
    }
    header();
    if (!S.me) { renderGate(S.code === 'inactive' ? '這個帳號目前不能儲值。' : ''); return; }
    try { orders = (await api('GET', '/api/orders')).items; } catch { orders = []; }
    renderPick();
  }

  async function boot() {
    // 帶來的一次性憑證：先從網址列清掉（不留在瀏覽紀錄、不被別的程式讀到），再換成登入
    const m = location.hash.match(/^#t=([A-Za-z0-9_-]{43})$/);
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    if (m) {
      try { await api('POST', '/api/session', { token: m[1] }); }
      catch (e) {
        try { S = await api('GET', '/api/state'); } catch { S = null; }
        header();
        if (!S || !S.me) { renderGate(e.message); return; }
      }
    }
    loadState();
  }
  // 回到這個分頁時，正在付款的那一張馬上更新一次
  document.addEventListener('visibilitychange', () => { if (!document.hidden && current) refresh(); });
  boot();
})();
