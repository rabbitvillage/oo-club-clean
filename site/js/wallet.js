/*
 * 我的（業主版-FR-023；網址還是 wallet.html，原本是業主版-FR-017 的「我的購買」）：底部選單與側欄的「我的」
 * ------------------------------------------------------------
 * 原本散在帳號選單（我的購買、我追蹤的創作者、成為創作者、更改密碼、登出）的東西，集中成這一頁。會員由上到下：
 *   1. 帳號卡：頭像字、暱稱
 *   2. 創作者卡（一張可以按的卡）：創作者後台／申請審核中／上次的申請沒有通過／成為創作者；被停權只寫一行
 *   3. 要付款的訂單：待付款（還沒逾時）與等業主確認的。按一張打開付款視窗（site/js/pay.js）。沒有的時候整段不出現
 *   4. 我的方案：每位創作者一列，目前用的方案到哪一天（門檻費寫「方案名 · 門檻費 · 永久」）；排在後面才開始的也寫出來。按一列到那位創作者的頁面
 *   5. 客製影片（業主版-FR-026）：我提出的需求，一個一列；有才出現。按一列長出那個需求的視窗（見下面「客製影片」那一段）
 *   6. 繼續觀看：和首頁同一份清單、同一種卡片（有才出現）
 *   7. 買過的影片：單片解鎖過的，永久能看。按一列到播放頁
 *   8. 追蹤中：我追蹤的創作者（頭像字與名稱），「看全部」到創作者清單的「我追蹤的」（有才出現）
 *   9. 全部訂單：先列最近 3 張，「看全部」展開；後面照舊一次 20 張，「再看 20 張」接著拿。請求已退款的客製影片訂單寫灰色的「已退款」
 *  10. 更改密碼、登出
 * 資料向後台要，到了再換上（有過渡）。訪客：一句說明與「登入或註冊」；登入之後這一頁自己換上內容。
 * 示範網站（沒有後台）：只有帳號卡、繼續觀看與登出。
 */
(function () {
  const { SITE, Shell, ICON } = window;
  const { esc, api, morph, toast, card, Member, lend, shown } = Shell;
  const app = document.querySelector('#app');
  const $ = (s) => document.querySelector(s);
  const PAGE = 20, FIRST = 3, REQ_PAGE = 50;
  let open = null;      // 還沒完成的訂單；還沒到是 null
  let orders = null;    // 全部訂單 { items, next }
  let holds = null;     // 我持有的方案（GET /api/fan/subs 的 items）
  let reqs = null;      // 我的客製影片需求 { items, next }（GET /api/fan/custom，新的在前；業主版-FR-026）
  let bought = null;    // 買過的影片（GET /api/fan/videos 的 items）
  let follows = null;   // 我追蹤的創作者代號，新追蹤的在前（GET /api/fan/follows 的 items）
  let failed = false;
  let busy = false;     // 正在拿下一頁
  let allOrders = false;   // 「全部訂單」展開了沒有

  const date = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  const two = (n) => String(n).padStart(2, '0');
  const when = (iso) => { const d = new Date(iso); return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const STATUS = { open: '待付款', claimed: '等業主確認', paid: '已生效', cancelled: '已取消', rejected: '已退回', expired: '逾時' };
  const skel = (n) => `<div class="holds" aria-hidden="true">${Array.from({ length: n }, () => '<div class="hold is-skel"><span class="skel__line"></span><span class="skel__line skel__line--short"></span></div>').join('')}</div>`;
  const note = (text) => `<p class="sec__note">${text}</p>`;
  const sec = (id, title, body, more) => `<section class="sec" id="${id}"><div class="sec__head"><h2>${title}</h2>${more || ''}</div>${body}</section>`;

  // 創作者卡：照我的創作者身分與最新一份申請寫（片庫清單的 SITE.club）。申請的三種都是按了打開申請視窗（shell.js 的 data-apply）
  function creatorHtml() {
    if (!SITE.hasClub || !SITE.auth) return '';
    const c = SITE.club, me = c && c.creator, a = c && c.application;
    const row = (tag, attrs, title, sub) => `<${tag} class="hold me__creator" id="me-creator" ${attrs}>
        <span class="hold__avatar" aria-hidden="true">${ICON('sparkle')}</span>
        <span class="hold__text"><span class="hold__name">${title}</span>${sub ? `<span class="hold__plan">${sub}</span>` : ''}</span>
        ${ICON('chevR')}
      </${tag}>`;
    if (me) return me.status === 'active' ? row('a', 'href="studio.html"', '創作者後台', esc(me.name || '')) : '<p class="me__line" id="me-creator">創作者身分目前被停權</p>';
    if (a && a.status === 'pending') return row('button', 'type="button" data-apply', '創作者申請審核中', '業主還在審核。按這裡看送出的內容');
    if (a && a.status === 'rejected') return row('button', 'type="button" data-apply', '上次的申請沒有通過', `${a.note ? '原因：' + esc(a.note) + '。' : ''}按這裡再申請一次`);
    return row('button', 'type="button" data-apply', '成為創作者', '有自己的頁面，可以用五種方式收費：門檻費、單片解鎖、客製影片、普通／VIP、訂閱制');
  }
  // 要付款的訂單：一張一列，按了打開付款視窗
  function openHtml() {
    return `<div class="holds">${open.map((o) => `<button class="hold order" type="button" data-order="${esc(o.id)}">
        <span class="hold__text">
          <span class="hold__name">${esc(o.title)}</span>
          <span class="hold__plan">${esc(o.creator.name)} · ${esc(SITE.money(o.amount))} · ${esc(o.method.name)}</span>
        </span>
        <span class="order__state is-${o.status}">${STATUS[o.status] || o.status}</span>
        ${ICON('chevR')}
      </button>`).join('')}</div>`;
  }
  // 我的方案：一位創作者一列。門檻費寫「方案名 · 門檻費 · 永久」（業主版-FR-026，規格第 2.1 節）
  function holdsHtml() {
    if (!holds) return failed ? note('暫時讀不到，請稍後再重新整理。') : skel(1);
    if (!holds.length) return note('還沒有方案。<a class="link" href="creators.html">看看有哪些創作者</a>');
    return `<div class="holds">${holds.map((h) => {
      const now = h.now ? `${h.now.name} · ${h.now.life ? '門檻費 · 永久' : '到 ' + date(h.now.end)}` : '';
      const later = (h.later || []).map((x) => `之後：${x.name}，${date(x.start)} 起${x.life ? '，永久' : `到 ${date(x.end)}`}`);
      return `<a class="hold" href="creator.html?id=${encodeURIComponent(h.creator.id)}">
        <span class="hold__avatar" aria-hidden="true">${esc((h.creator.name || '?').slice(0, 1))}</span>
        <span class="hold__text">
          <span class="hold__name">${esc(h.creator.name)}</span>
          ${now ? `<span class="hold__plan">${esc(now)}</span>` : ''}
          ${later.map((t) => `<span class="hold__later">${esc(t)}</span>`).join('')}
        </span>
        ${ICON('chevR')}
      </a>`;
    }).join('')}</div>`;
  }
  // 買過的影片：片名照片庫清單寫（下架了、找不到的寫「已經下架的影片」，不連過去）
  function boughtHtml() {
    if (!bought) return failed ? '' : skel(1);
    if (!bought.length) return note('還沒有單片解鎖過影片。');
    return `<div class="holds">${bought.map((b) => {
      const v = SITE.byId(b.video);
      const inner = `<span class="hold__text"><span class="hold__name">${esc(v ? SITE.nameOf(v) : '已經下架的影片')}</span><span class="hold__plan">${esc(SITE.money(b.price))} · ${date(b.at)} 買的 · 永久能看</span></span>${v ? ICON('chevR') : ''}`;
      return v ? `<a class="hold" href="watch.html?v=${encodeURIComponent(v.id)}">${inner}</a>` : `<div class="hold">${inner}</div>`;
    }).join('')}</div>`;
  }
  // 追蹤中：我追蹤的創作者，新追蹤的在前。已經不在清單上的（例如被停權）不列
  const followed = () => (follows || []).map((id) => SITE.creatorById(id)).filter(Boolean);
  function followsHtml(list) {
    return `<div class="me__people">${list.map((c) => `<a class="me__person" href="creator.html?id=${encodeURIComponent(c.id)}" data-follow="${esc(c.id)}">
        <span class="hold__avatar${c.avatar ? ' has-pic' : ''}" aria-hidden="true">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" loading="lazy" decoding="async">` : esc((c.name || '?').slice(0, 1))}</span>
        <span class="me__person-name">${esc(c.name)}</span>
      </a>`).join('')}</div>`;
  }
  // 全部訂單的一張：內容與創作者、時間、金額、狀態；退回的寫原因。
  // 客製影片的訂單、請求已經是「已退款」（業主版-FR-026，規格第 6.6 節）：訂單照舊是已生效，這裡寫灰色的「已退款」
  function rowHtml(o) {
    const refunded = o.kind === 'custom' && !!o.request && o.request.status === 'refunded';
    return `<li class="led" data-led="${esc(o.id)}">
      <span class="led__what">${esc(o.title)}<span class="led__sub">${esc(o.creator.name)}</span></span>
      <span class="led__delta">${esc(SITE.money(o.amount))}</span>
      <span class="led__when">${when(o.createdAt)} · ${esc(o.id)}${o.status === 'rejected' && o.note ? ` · 原因：${esc(o.note)}` : ''}</span>
      <span class="led__left${refunded ? ' is-void' : ''}">${refunded ? '已退款' : STATUS[o.status] || o.status}</span>
    </li>`;
  }

  /* ---------- 客製影片（業主版-FR-026，規格第 7.2 節） ----------
     「我的方案」後面一段（id="custom"：送出需求之後「到『我的』看回覆」連到 wallet.html#custom），有需求才出現。
     一個需求一列，整列可以按、右邊有箭頭（和其他段一樣）：創作者、需求的開頭、狀態與金額（例如「已報價 US$x · N 天」）。
     按一列長出那個需求的視窗（和付款視窗同一種外框與過渡：從那一列展開，關掉縮回那一列）：
       需求全文、預算、報價、天數、創作者的說明、交付時的話、婉拒或退款的原因。
       等回覆：文字按鈕「取消需求」
       已報價：白色「付款 US$x」（付款視窗 kind custom）；已經有待付款（或付款逾時）的訂單時改成「接著付款」，打開那一張；文字按鈕「取消需求」
       等業主確認（已經按了「我已付款」）：寫「等業主確認收款」，不能取消
       製作中：「付款確認後 N 天內交付」
       已交付：白色「去看」（到播放頁）；影片被下架了寫「已下架」
       已婉拒、已取消、已退款：只看內容與原因
     「取消需求」按兩次：第一次變紅、寫出會發生什麼事，3 秒內再按才送出（和付款視窗的「取消這張訂單」同一種）。
     製作中以後後台不帶訂單（order 是 null）：照請求的狀態寫，不當成錯誤。
     需求、說明、原因都是使用者打的字：一律 esc 成文字，不當成 HTML。 */
  const headOf = (s) => { const a = [...String(s || '').replace(/\s+/g, ' ').trim()]; return a.length > 30 ? a.slice(0, 30).join('') + '…' : a.join(''); };
  const reqById = (id) => (reqs && reqs.items.find((x) => x.id === id)) || null;
  const reqRow = (id) => document.querySelector(`[data-req="${CSS.escape(id)}"]`);
  // 一個需求現在的狀態：cls 給樣式用，text 是那一列（與視窗的「狀態」）寫的字
  function reqState(r) {
    const amt = r.price != null ? ' ' + SITE.money(r.price) : '';
    if (r.status === 'pending') return { cls: 'pending', text: '等回覆' };
    if (r.status === 'quoted') {
      const o = r.order;
      if (o && o.status === 'claimed') return { cls: 'claimed', text: `等業主確認收款${amt}` };
      if (o) return { cls: 'open', text: `${o.status === 'expired' ? '付款逾時' : '待付款'}${amt}` };
      return { cls: 'quoted', text: `已報價${amt}${r.days ? ` · ${r.days} 天` : ''}` };
    }
    if (r.status === 'paid') return { cls: 'paid', text: `製作中${amt}` };
    if (r.status === 'delivered') return r.video && r.video.on ? { cls: 'delivered', text: `已交付${amt}` } : { cls: 'gone', text: '已交付 · 已下架' };
    return { cls: r.status, text: { declined: '已婉拒', cancelled: '已取消', refunded: `已退款${amt}` }[r.status] || '' };
  }
  function reqsHtml() {
    return `<div class="holds">${reqs.items.map((r) => {
      const s = reqState(r);
      return `<button class="hold creq" type="button" data-req="${esc(r.id)}">
        <span class="hold__avatar" aria-hidden="true">${esc((r.creator.name || '?').slice(0, 1))}</span>
        <span class="hold__text">
          <span class="hold__name">${esc(r.creator.name)}</span>
          <span class="hold__plan creq__head">${esc(headOf(r.body))}</span>
          <span class="creq__state is-${esc(s.cls)}">${esc(s.text)}</span>
        </span>
        ${ICON('chevR')}
      </button>`;
    }).join('')}</div>${reqs.next ? `<button class="btn btn--quiet ledger__more" type="button" id="custom-more">再看 ${REQ_PAGE} 筆</button>` : ''}`;
  }
  // 視窗的內容
  function reqSheetHtml(r) {
    const s = reqState(r), money = (n) => SITE.money(n);
    const rows = [['狀態', s.text], ['預算', r.budget != null ? money(r.budget) : '沒有填'],
      r.price != null ? ['報價', money(r.price)] : null, r.days ? ['天數', `${r.days} 天`] : null].filter(Boolean);
    const block = (id, label, text) => (text ? `<div class="creq__block" id="${id}"><p class="creq__label">${label}</p><p class="creq__text">${esc(text)}</p></div>` : '');
    const cancel = '<button class="text-btn creq__cancel" id="creq-cancel" type="button">取消需求</button>';
    let acts = '';
    if (r.status === 'pending') acts = `<p class="creq__line">等創作者回覆，報價之後才能付款。</p>${cancel}`;
    else if (r.status === 'quoted' && r.order && r.order.status === 'claimed') acts = '<p class="creq__line">等業主確認收款</p><p class="creq__sub">已經回報付款，不能取消。</p>';
    else if (r.status === 'quoted' && r.order) acts = `<button class="btn btn--primary btn--block" id="creq-resume" type="button">接著付款</button>${cancel}`;
    else if (r.status === 'quoted') acts = `<button class="btn btn--primary btn--block" id="creq-pay" type="button">付款 ${esc(money(r.price))}</button>${cancel}`;
    else if (r.status === 'paid') acts = `<p class="creq__line">${r.days ? `付款確認後 ${esc(r.days)} 天內交付` : '付款確認後交付'}</p>`;
    else if (r.status === 'delivered') acts = r.video && r.video.on ? `<a class="btn btn--primary btn--block" id="creq-watch" href="watch.html?v=${encodeURIComponent(r.video.id)}">去看</a>` : '<p class="creq__line">已下架</p>';
    return `<h2 id="creq-title">客製影片</h2>
      <p class="sheet__lead">給 ${esc(r.creator.name)} · ${esc(date(r.createdAt))} 提出</p>
      <dl class="creq__sum">${rows.map(([k, v]) => `<div class="creq__row"><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${block('creq-body-text', '需求', r.body)}
      ${block('creq-note', '創作者的說明', r.quoteNote)}
      ${block('creq-deliver', '交付時的話', r.deliverNote)}
      ${r.status === 'declined' ? block('creq-reason', '婉拒的原因', r.reason) : r.status === 'refunded' ? block('creq-reason', '退款的原因', r.reason) : ''}
      <p class="sheet__err" id="creq-error" role="alert" hidden></p>
      ${acts ? `<div class="creq__acts">${acts}</div>` : ''}`;
  }
  let req = null;   // 開著的需求視窗：{ id, trigger 按下去的那一列, focus, busy }
  function openReq(row) {
    if ($('#creq-modal') || $('#pay-modal') || $('#auth-modal')) return;
    const r = reqById(row.dataset.req);
    if (!r) return;
    req = { id: r.id, trigger: row, focus: document.activeElement, busy: false };
    const giveBack = lend(row, 'sheet');   // 變化前：名字在按下去的那一列上
    morph(() => {
      giveBack();                          // 變化後：名字回到視窗上
      $('#modal-root').innerHTML = `<div class="modal" id="creq-modal">
        <div class="modal__dim" data-creq-close></div>
        <div class="sheet panel creq" role="dialog" aria-modal="true" aria-labelledby="creq-title" tabindex="-1">
          <button class="sheet__x" data-creq-close aria-label="關閉">${ICON('x')}</button>
          <div id="creq-body">${reqSheetHtml(r)}</div>
        </div></div>`;
      $('#creq-modal .sheet').focus({ preventScroll: true });
    }, { flat: true });
  }
  // 關掉：縮回那一列（清單重畫過就縮回新的那一列）。change：和關掉同一段過渡裡要做的事（例如照新的狀態重畫清單）
  function closeReq(o = {}) {
    const modal = $('#creq-modal');
    if (!modal || !req) return Promise.resolve();
    hushReq(false);   // 付款視窗沒有打開時，名字收起來過：縮回去要靠它，先還原
    const { id, trigger, focus } = req;
    let giveBack = () => {};
    const done = morph(() => {
      modal.remove();
      if (o.change) o.change();
      giveBack = lend([reqRow(id), trigger].find(shown), 'sheet');
      req = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack());   // vt-close：縮回去時的淡出節奏和展開時相反（glass.css）
    if (focus && focus.isConnected) focus.focus({ preventScroll: true });
    return done;
  }
  function reqErr(msg) {
    const el = $('#creq-error');
    if (el) morph(() => { el.textContent = msg || ''; el.hidden = !msg; }, { flat: true });
  }
  // 付款之後的變化（開單、回報付款、取消訂單、生效、請求已經不是已報價）：重新讀這一頁，「我的」旁邊的數字也跟著換（片庫清單的 club.orders）。
  // 付款視窗沒有打開（請求已經不是已報價）時這個視窗還開著：內容換成現在的樣子
  async function changed() {
    SITE.refresh();
    await load();
    const r = $('#creq-modal') && req && reqById(req.id);
    if (r) { hushReq(false); morph(() => { const b = $('#creq-body'); if (b) b.innerHTML = reqSheetHtml(r); }, { flat: true }); }
  }
  // 付款視窗從這個視窗裡的按鈕長出來時：這個視窗本身的形變名字也是 sheet（glass.css 的 .sheet），
  // 變化前畫面上會有兩個 sheet，瀏覽器就略過整段過渡（視窗直接跳出來）。所以先把這個視窗的名字收起來（on）；
  // 付款視窗打開時這個視窗會被換掉，不用還原；沒有打開（請求已經不是已報價等）時，關掉或重畫之前還原（off）
  function hushReq(on) {
    const s = $('#creq-modal .sheet');
    if (s) s.style.viewTransitionName = on ? 'none' : '';
  }
  // 「付款 US$x」：付款視窗從這一顆長出來（換掉這個視窗）；關掉時縮回清單上的那一列
  function payReq(btn) {
    const r = req && reqById(req.id);
    if (!r || !window.Pay) return;
    hushReq(true);
    window.Pay.open({ kind: 'custom', request: { id: r.id }, trigger: btn, to: () => reqRow(r.id), onChange: changed, onPaid: changed });
  }
  // 「接著付款」：先拿到那一張訂單，再打開它現在的那一步
  async function resumeReq(btn) {
    const r = req && reqById(req.id);
    if (!r || !r.order || !window.Pay || btn.dataset.busy) return;
    btn.dataset.busy = '1';
    let order;
    try { ({ order } = await api('GET', '/api/fan/orders/' + encodeURIComponent(r.order.id))); }
    catch (e) { delete btn.dataset.busy; reqErr(e.message); return; }
    delete btn.dataset.busy;
    if (!$('#creq-modal')) return;
    hushReq(true);
    window.Pay.resume(order, btn, { to: () => reqRow(r.id), onChange: changed, onPaid: changed });
  }
  // 取消需求：按兩次
  async function cancelReq(btn) {
    const r = req && reqById(req.id);
    if (!r || req.busy) return;
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.textContent = r.order ? '再按一次：需求與還沒付的訂單一起取消，不能復原' : '再按一次：這個需求會取消，不能復原';
      clearTimeout(btn._disarm);
      btn._disarm = setTimeout(() => { btn.classList.remove('is-armed'); btn.textContent = '取消需求'; }, 3000);
      return;
    }
    clearTimeout(btn._disarm);
    req.busy = true;
    btn.disabled = true;
    try {
      const { request } = await api('POST', `/api/fan/custom/${encodeURIComponent(r.id)}/cancel`, {});
      const i = reqs.items.findIndex((x) => x.id === request.id);
      if (i >= 0) reqs.items[i] = request;
      await closeReq({ change: render });
      toast('已取消這個需求');
      changed();
    } catch (e) {
      if (req) req.busy = false;
      btn.disabled = false;
      btn.classList.remove('is-armed');
      btn.textContent = '取消需求';
      reqErr(e.message);
    }
  }
  // 再看 50 筆：接在後面
  async function moreReqs(btn) {
    if (!reqs || !reqs.next || btn.dataset.busy) return;
    btn.dataset.busy = '1';
    try {
      const r = await api('GET', `/api/fan/custom?limit=${REQ_PAGE}&cursor=${encodeURIComponent(reqs.next)}`);
      reqs = { items: reqs.items.concat(r.items), next: r.next };
      morph(() => { const el = $('#custom'); if (el) el.outerHTML = sec('custom', '客製影片', reqsHtml()); }, { flat: true });
    } catch (err) { delete btn.dataset.busy; toast(err.message); }
  }
  // 先列最近 3 張；按「看全部」展開手上的全部，後面有更多時接「再看 20 張」
  function ordersHtml() {
    if (!orders) return failed ? '' : skel(2);
    if (!orders.items.length) return note('還沒有任何訂單。');
    const list = allOrders ? orders.items : orders.items.slice(0, FIRST);
    const more = !allOrders
      ? (orders.items.length > FIRST || orders.next ? '<button class="btn btn--quiet ledger__more" type="button" id="ledger-all">看全部</button>' : '')
      : (orders.next ? `<button class="btn btn--quiet ledger__more" type="button" id="ledger-more">再看 ${PAGE} 張</button>` : '');
    return `<ol class="ledger">${list.map(rowHtml).join('')}</ol>${more}`;
  }
  const ledgerHtml = () => `<div class="sec__head"><h2>全部訂單</h2></div>
      <p class="wallet__note">付款之後由業主確認收款，確認了才生效。方案到期不會自動扣款，要繼續看就再買一次。</p>${ordersHtml()}`;

  function render() {
    document.title = `我的 · ${SITE.name}`;
    const m = Member.get();
    if (!m) {
      app.innerHTML = `<section class="lost me-guest"><h1>我的</h1><p>登入之後，這裡有你的方案、買過的影片、追蹤的創作者與訂單。</p><button class="btn btn--primary" type="button" id="wallet-login" data-auth="login">登入或註冊</button></section>`;
      return;
    }
    const resume = SITE.resume;
    const people = followed();
    const real = SITE.auth;
    app.innerHTML = `<section class="sec club-list me" id="wallet">
        <div class="me__who"><span class="me__avatar" aria-hidden="true">${esc(m.name.slice(0, 1))}</span><h1 class="me__name">${esc(m.name)}</h1></div>
        ${creatorHtml()}
      </section>`
      + (real && open && open.length ? sec('open', '要付款的訂單', openHtml(), `<span class="sec__note">${open.length} 張</span>`) : '')
      + (real ? sec('holds', '我的方案', holdsHtml()) : '')
      + (real && reqs && reqs.items.length ? sec('custom', '客製影片', reqsHtml()) : '')
      + (resume.length ? sec('resume', '繼續觀看', `<div class="grid" id="resume-grid">${resume.map((r) => card(SITE.byId(r.id), { at: r.at })).join('')}</div>`) : '')
      + (real ? sec('bought', '買過的影片', boughtHtml()) : '')
      + (real && people.length ? sec('following', '追蹤中', followsHtml(people.slice(0, 12)), `<span class="sec__note">${people.length} 位</span><a class="text-btn me__all" href="creators.html?show=following">看全部</a>`) : '')
      + (real ? `<section class="sec" id="ledger">${ledgerHtml()}</section>` : '')
      + `<section class="sec me__acts" id="me-acts"><div class="holds">
          ${real ? `<button class="hold" type="button" id="me-password" data-auth="password"><span class="hold__text"><span class="hold__name">更改密碼</span></span>${ICON('chevR')}</button>` : ''}
          <button class="hold" type="button" id="me-logout" data-logout><span class="hold__text"><span class="hold__name">登出</span></span></button>
        </div></section>`;
  }

  let seq = 0, jumped = false;
  async function load() {
    const my = ++seq;
    if (!SITE.auth || !Member.get()) { open = orders = holds = reqs = bought = follows = null; allOrders = false; morph(render, { flat: true }); return; }
    try {
      const [o, all, s, c, b, f] = await Promise.all([api('GET', '/api/fan/orders?open=1&limit=50'), api('GET', `/api/fan/orders?limit=${PAGE}`), api('GET', '/api/fan/subs'), api('GET', `/api/fan/custom?limit=${REQ_PAGE}`), api('GET', '/api/fan/videos'), api('GET', '/api/fan/follows').catch(() => ({ items: [] }))]);
      if (my !== seq) return;   // 等的時候又重新要了一次（登入、登出、訂單變了）：用後面那一次的
      open = o.items; orders = all; holds = s.items || []; reqs = { items: c.items || [], next: c.next || null }; bought = b.items || []; follows = f.items || [];
      failed = false;
    } catch (e) { if (my !== seq) return; failed = true; }
    await morph(render, { flat: true });
    // 從送出需求的完成畫面來的（wallet.html#custom）：那一段是資料到了才畫的，畫好之後捲過去一次
    if (!jumped && location.hash === '#custom' && $('#custom')) { jumped = true; $('#custom').scrollIntoView({ block: 'start' }); }
  }

  // 「全部訂單」那一段重畫（展開、接下一頁）：按鈕留在原地
  const paintLedger = () => morph(() => { const el = document.querySelector('#ledger'); if (el) el.innerHTML = ledgerHtml(); }, { flat: true });
  // 再看 20 張：接在後面（拿完沒有下一頁，按鈕就消失）
  async function more() {
    if (!orders || !orders.next || busy) return;
    busy = true;
    try {
      const r = await api('GET', `/api/fan/orders?limit=${PAGE}&cursor=${encodeURIComponent(orders.next)}`);
      orders = { items: orders.items.concat(r.items), next: r.next };
      paintLedger();
    } catch (err) { toast(err.message); }
    busy = false;
  }

  document.addEventListener('click', (e) => {
    // 客製影片的視窗開著（業主版-FR-026）：關掉、付款、接著付款、取消需求
    if ($('#creq-modal')) {
      if (e.target.closest('[data-creq-close]')) { e.preventDefault(); closeReq(); return; }
      const pay = e.target.closest('#creq-pay');
      if (pay) { payReq(pay); return; }
      const re = e.target.closest('#creq-resume');
      if (re) { resumeReq(re); return; }
      const cc = e.target.closest('#creq-cancel');
      if (cc) { cancelReq(cc); return; }
      return;
    }
    if (e.target.closest('#ledger-all')) { allOrders = true; paintLedger(); return; }
    if (e.target.closest('#ledger-more')) { more(); return; }
    const cm = e.target.closest('#custom-more');
    if (cm) { moreReqs(cm); return; }
    const rq = e.target.closest('[data-req]');
    if (rq && !$('#pay-modal')) { openReq(rq); return; }
    const row = e.target.closest('[data-order]');
    if (row && window.Pay && open) {
      const o = open.find((x) => x.id === row.dataset.order);
      // 訂單變了（付了、取消、生效）：重新讀這一頁；生效的同時片庫清單也重新讀（鎖頭會消失）
      if (o) window.Pay.resume(o, row, { onChange: load, onPaid: () => { SITE.refresh(); load(); } });
    }
  });
  // 客製影片的視窗開著時：Esc 關掉；Tab 只在視窗裡面繞（和送出需求的視窗一樣）
  document.addEventListener('keydown', (e) => {
    const modal = $('#creq-modal');
    if (!modal) return;
    if (e.key === 'Escape') { closeReq(); return; }
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('a[href], button')].filter((x) => shown(x) && !x.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  });
  // 登入、登出：換成這個人的內容（或訪客的說明）
  document.addEventListener('member:change', load);
  // 片庫清單重新讀過（送出申請、被核准、買了東西）：創作者卡與繼續觀看跟著換
  document.addEventListener('catalog:change', () => morph(render, { flat: true }));

  render();
  load();
})();
