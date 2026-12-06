/*
 * 付款視窗（業主版-FR-017）：買方案、單片解鎖影片、打賞、客製影片（業主版-FR-026）共用這一個
 * ------------------------------------------------------------
 * 點數制作廢之後，買東西是開一張訂單：選付款方式 → 照畫面付款 → 按「我已付款」→ 業主確認收款之後才生效（backend/pay-store.js）。
 * 視窗從按下去的按鈕展開（和登入視窗同一種過渡），每換一步內容都是形變過去的：
 *   pick  選：買法（方案）或金額與留言（打賞）、付款方式，按「前往付款」開單
 *   pay   付款：要付的金額（可以複製）、收款碼或收款地址、訂單號、付款期限；填交易序號（選填）按「我已付款」，或取消這張訂單。
 *         「換付款方式」（業主版-FR-023）：這張訂單取消，回到 pick 重選（買法、金額、留言都留著）；要按兩次。
 *         在這一步直接關掉視窗：訂單還開著，提示去「我的」接著付
 *   wait  等業主確認：可以關掉視窗，「我的」看得到進度；視窗開著時隔幾秒問一次，確認了就換成 done
 *   done  已生效
 *   over  被退回（寫業主的原因）
 * 用法：
 *   Pay.open({ kind: 'plan', plan, creator: { id, name }, trigger, onPaid, to })   to：關掉時要縮回哪裡（回傳一個元素；按鈕重畫過時用）
 *   Pay.open({ kind: 'video', video, creator, trigger, onPaid })
 *   Pay.open({ kind: 'tip', creator, live?, trigger, onPaid })
 *   Pay.open({ kind: 'custom', request, trigger, onPaid, onChange, to })：客製影片（業主版-FR-026）。request 是 GET /api/fan/custom 的那一筆
 *     （至少要有 id）；打開時一律重讀一次，不是「已報價」就不打開、提示原因，並叫 onChange(null)（業主版-FR-026 段 3b：「我的」重新讀清單）
 *   Pay.resume(訂單, trigger, { onPaid, onChange, to })：「我的」的接著付款（客製影片的「接著付款」也是這個：先 GET /api/fan/orders/訂單號 拿到那一張）
 * onPaid(訂單)：生效之後各頁重新讀片庫清單、換上新的畫面；onChange(訂單)：訂單變了（取消、回報付款）
 * 金額一律是計價貨幣的分；SITE.money(分) 寫成 'US$9.99'。
 */
(function () {
  const { SITE, Shell, ICON } = window;
  const { esc, api, morph, lend, shown, toast, Member } = Shell;
  const $ = (s, el) => (el || document).querySelector(s);
  const money = (n) => SITE.money(n);
  const date = (iso) => (iso ? iso.slice(0, 10).replace(/-/g, '.') : '');
  const two = (n) => String(n).padStart(2, '0');
  // 收款貨幣的寫法：人民幣寫 ¥，其他照代碼寫在後面（例如 9.9937 USDT）
  const SIGN = { CNY: '¥', TWD: 'NT$', HKD: 'HK$', USD: 'US$', EUR: '€', JPY: '¥' };
  const payText = (amt, cur) => (SIGN[cur] ? `${SIGN[cur]}${amt}` : `${amt} ${cur}`);
  // 畫面先估一個大概（真正的金額開單時才算，有辨識尾數的會多一點點）
  const preview = (cents, m) => (Math.ceil((cents * m.rate) / 1e6) / 100).toFixed(2);
  // 買法：代碼、三種以下時的寫法、四種都有時的短字（業主版-FR-026：切換鈕在手機上放得下）
  const TERMS = [['upgrade', '升級補差價', '升級'], ['month', '訂閱 30 天', '30 天'], ['year', '訂閱 365 天', '365 天'], ['life', '門檻費', '門檻費']];
  const newIdem = () => `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  /* 客製影片（業主版-FR-026）：重讀一個請求現在的樣子（我的客製影片清單 GET /api/fan/custom，新的在前，一頁一頁往下找）。找不到是 null */
  async function requestNow(rid) {
    if (!rid) return null;
    let cursor = '';
    for (let i = 0; i < 20; i++) {
      const r = await api('GET', '/api/fan/custom?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      const hit = (r.items || []).find((x) => x.id === rid);
      if (hit) return hit;
      if (!r.next) return null;
      cursor = r.next;
    }
    return null;
  }
  // 請求不是「已報價」：為什麼不能付款
  const notQuoted = (r) => (!r ? '找不到這個客製影片的需求。' : ({
    pending: '創作者還沒有報價，報價之後才能付款。',
    declined: '創作者婉拒了這個需求，不能付款了。',
    cancelled: '這個需求已經取消了，不能付款了。',
    paid: '這個需求已經付款，正在製作中。',
    delivered: '這個需求已經交付了。',
    refunded: '這個需求已經退款了。',
  })[r.status] || '這個需求現在不能付款。');
  // 需求的開頭：前 30 個字，超過加「…」（和訂單帶的一樣，backend/pay-store.js 的 requestOf）
  const headOf = (s) => { const a = [...String(s || '')]; return a.length > 30 ? a.slice(0, 30).join('') + '…' : a.join(''); };

  let st = null;            // 開著的這一個視窗的一切
  let tick = 0, poll = 0;   // 付款期限的倒數、等確認時的詢問
  const stopTimers = () => { clearInterval(tick); clearTimeout(poll); tick = poll = 0; };

  /* ---------- 打開 ---------- */
  async function open(cfg) {
    const host = $('#modal-root');
    const trigger = cfg.trigger;
    if (!host || $('#pay-modal') || $('#auth-modal') || (trigger && trigger.dataset.busy)) return;
    if (!Member.get()) { Shell.openAuth('register', cfg.kind === 'plan' || cfg.kind === 'video' ? 'plan' : null, trigger); return; }
    if (trigger) trigger.dataset.busy = '1';   // 問價的時候不理會連按
    const next = { ...cfg, step: 'pick', method: null, err: '', busy: false };
    try {
      await prepare(next);
    } catch (err) {
      if (trigger) delete trigger.dataset.busy;
      toast(err.message);
      // 已經買過、方案已經可以看：片庫清單舊了，重新讀一次（鎖頭會消失）
      if (err.code === 'owned' || err.code === 'free') SITE.refresh();
      // 客製影片（業主版-FR-026）：打開時重讀到請求已經不是已報價（視窗沒有打開）：叫 onChange(null)，「我的」重新讀清單
      if (cfg.kind === 'custom' && cfg.onChange) cfg.onChange(null);
      return;
    }
    if (trigger) delete trigger.dataset.busy;
    show(next, trigger);
  }
  // 問價與付款方式，填進 next（「選」那一步要用的東西）。
  // from：從一張訂單回推原本選的買法、金額、留言、付款方式（從「我的」接著付的那一張要換付款方式時，這個視窗沒有經過「選」那一步）
  async function prepare(next, from) {
    if (from && from.kind === 'plan') {
      const c = await api('GET', '/api/creators/' + encodeURIComponent(from.creator.id));
      next.plan = (c.plans || []).find((x) => x.id === from.plan);
      if (!next.plan) throw new Error('這個方案現在沒有在賣了。');
    }
    if (from && from.kind === 'video') next.video = { id: from.video, title: from.title };
    if (from && from.kind === 'tip') next.live = from.live || undefined;
    // 客製影片（業主版-FR-026）：一律重讀請求（從訂單換付款方式時，從訂單的 request 回推）；不是「已報價」就不往下，原因寫給他看
    if (next.kind === 'custom') {
      const rid = (from && from.request && from.request.id) || (next.request && next.request.id) || '';
      const r = await requestNow(rid);
      if (!r || r.status !== 'quoted' || !(r.price > 0)) throw new Error(notQuoted(r));
      next.request = r;
      next.creator = r.creator;
    }
    const jobs = [api('GET', '/api/fan/methods')];
    if (next.kind === 'plan') jobs.push(Promise.all(TERMS.map(([term]) => api('GET', `/api/fan/quote?plan=${encodeURIComponent(next.plan.id)}&term=${term}`).catch(() => null))));
    if (next.kind === 'video') jobs.push(api('GET', '/api/fan/video-quote?video=' + encodeURIComponent(next.video.id)));
    const [m, q] = await Promise.all(jobs);
    next.methods = m.items || [];
    next.expireMin = m.expireMin;
    if (next.kind === 'plan') {
      const found = TERMS.map(([term, long, short], i) => ({ term, long, short, quote: q[i] })).filter((o) => o.quote);
      // 切換鈕的字（業主版-FR-026）：四種都有（手上是門檻費、要升級時）只寫短字；三種以下可以寫「訂閱 30 天」「升級補差價」
      next.options = found.map((o) => ({ term: o.term, label: found.length > 3 ? o.short : o.long, quote: o.quote }));
      if (!next.options.length) throw new Error('這個方案現在沒有可以買的方式。');
      next.term = from && next.options.some((o) => o.term === from.term) ? from.term : next.options[0].term;
    }
    if (next.kind === 'video') next.quote = q;
    if (next.kind === 'tip') {
      const T = SITE.tips;
      next.amount = from ? from.amount : T.presets[Math.min(1, T.presets.length - 1)] || T.min;
      next.message = from ? from.message || '' : '';
      next.custom = from && !T.presets.includes(from.amount) ? String(from.amount / 100) : '';
    }
    const was = from && from.method && next.methods.find((x) => x.id === from.method.id);
    next.method = was ? was.id : next.methods[0] ? next.methods[0].id : null;
  }
  // 「我的購買」的繼續付款：直接打開那一張訂單現在的那一步
  function resume(order, trigger, more = {}) {
    if (!$('#modal-root') || $('#pay-modal')) return;
    const step = { open: 'pay', expired: 'pay', claimed: 'wait', paid: 'done', rejected: 'over', cancelled: 'over' }[order.status] || 'pay';
    show({ kind: order.kind, order, step, creator: order.creator, err: '', busy: false, ...more }, trigger);
  }
  function show(next, trigger) {
    st = { ...next, trigger, focus: document.activeElement };
    const giveBack = lend(trigger, 'sheet');   // 變化前：名字在按下去的按鈕上
    morph(() => {
      giveBack();                              // 變化後：名字回到視窗上
      $('#modal-root').innerHTML = `<div class="modal" id="pay-modal">
        <div class="modal__dim" data-pay-close></div>
        <div class="sheet panel pay" role="dialog" aria-modal="true" aria-labelledby="pay-title" tabindex="-1">
          <button class="sheet__x" data-pay-close aria-label="關閉">${ICON('x')}</button>
          <div id="pay-body">${body()}</div>
        </div></div>`;
      if (window.Seg) window.Seg.init($('#pay-modal'));
      // 焦點放在視窗本身，不放在主按鈕上：跟錢有關，不能讓人一按 Enter 就送出
      $('#pay-modal .sheet').focus({ preventScroll: true });
    }, { flat: true });
    started();
  }
  // 換一步：內容形變過去（視窗的高度變了也有過渡）
  function go(step, extra) {
    if (!st) return Promise.resolve();
    Object.assign(st, extra || {}, { step });
    const done = morph(() => { const b = $('#pay-body'); if (b) b.innerHTML = body(); if (window.Seg) window.Seg.init($('#pay-modal')); }, { flat: true });
    started();
    return done;
  }
  // 每一步開始時要跑的：付款這一步倒數，等確認這一步隔幾秒問一次
  function started() {
    stopTimers();
    if (!st) return;
    if (st.step === 'pay' && st.order) { tick = setInterval(left, 1000); left(); }
    if (st.step === 'wait' && st.order) poll = setTimeout(check, 6000);
  }

  /* ---------- 每一步的內容 ---------- */
  const optionOf = () => (st.options || []).find((o) => o.term === st.term);
  const priceNow = () => (st.kind === 'plan' ? optionOf().quote.price : st.kind === 'video' ? st.quote.price : st.kind === 'custom' ? st.request.price : st.amount);
  const lead = () => {
    if (st.kind === 'plan') return `${esc(st.creator.name)}${st.plan.about ? ' · ' + esc(st.plan.about) : ''}`;
    if (st.kind === 'video') return `${esc(st.creator.name)} 的影片 · 買了永久能看`;
    if (st.kind === 'custom') return `給 ${esc(st.creator.name)} 的客製影片`;   // 和訂單的標題一樣（backend/pay-store.js）
    return st.live ? `給 ${esc(st.creator.name)}，業主確認收款之後會出現在直播的聊天室` : `給 ${esc(st.creator.name)}`;
  };
  const title = () => (st.kind === 'plan' ? esc(st.plan.name) : st.kind === 'video' ? `單片解鎖「${esc(st.video.title || '未命名影片')}」` : st.kind === 'custom' ? '客製影片' : '打賞');
  function body() {
    if (st.step === 'pick') return pickHtml();
    if (st.step === 'pay') return payHtml();
    if (st.step === 'wait') return waitHtml();
    if (st.step === 'done') return doneHtml();
    return overHtml();
  }
  const err = () => `<p class="sheet__err" id="pay-error" role="alert"${st.err ? '' : ' hidden'}>${esc(st.err || '')}</p>`;

  // 選：要買的東西（買法、金額）與付款方式
  function pickHtml() {
    let top = '', rows = '', why = '', note = '付款之後由業主確認收款，確認之後才生效。', tag = '';
    if (st.kind === 'plan') {
      top = st.options.length < 2 ? '' : `<div class="seg buy__seg" data-name="pay-term" role="tablist" aria-label="買法"><span class="seg__blob"></span>${st.options.map((o) => `<button class="seg__item${o.term === st.term ? ' is-on' : ''}" type="button" role="tab" data-value="${o.term}" aria-selected="${o.term === st.term}">${o.label}</button>`).join('')}</div>`;
      const q = optionOf().quote, s = q.schedule, first = s[0], last = s[s.length - 1];
      // 手上是門檻費時的升級（業主版-FR-026，後台 quoteUpgrade 的 via 'life'）：換成的那一段也是永久（不會寫成 9999 年到期）
      const forever = st.term === 'upgrade' && last.term === 'life';
      // 門檻費寫「付一次，永久能看」（業主版-FR-026，規格第 2 節：門檻費的說明一律這樣寫）
      const when = st.term === 'life' ? '付一次，永久能看' : forever ? '永久（不變）' : st.term === 'upgrade' ? `到 ${date(last.end)}（不變）` : Date.parse(first.start) > Date.now() + 60000 ? `${date(first.start)} 起，到 ${date(last.end)}` : '確認收款之後起算 ' + (st.term === 'year' ? '365' : '30') + ' 天';
      rows = `<div class="buy__row"><dt>時間</dt><dd>${esc(when)}</dd></div>`;
      why = forever ? `確認收款之後馬上換成${esc(st.plan.name)}；只補兩個門檻費的差價。` : st.term === 'upgrade' ? `確認收款之後馬上換成${esc(st.plan.name)}；目前方案剩下的天數會折抵，只補差價。` : st.term !== 'life' && Date.parse(first.start) > Date.now() + 60000 ? '接在你目前的方案之後才開始。' : '';
      // 「到期不會自動扣款」只在訂閱 30 天、365 天，以及手上是訂閱時的升級補差價（業主版-FR-026）
      if (st.term === 'month' || st.term === 'year' || (st.term === 'upgrade' && !forever)) note = '付款之後由業主確認收款，確認之後才生效；到期不會自動扣款。';
    }
    if (st.kind === 'video' && st.quote.off) rows = `<div class="buy__row"><dt>原價</dt><dd><s>${money(st.quote.base)}</s> · 你的方案打 ${(100 - st.quote.off) / 10} 折</dd></div>`;
    // 客製影片（業主版-FR-026，規格第 7.2 節）：金額是創作者的報價、幾天內交付、需求的開頭（使用者打的字，一律當成文字）
    if (st.kind === 'custom') {
      const r = st.request;
      tag = '（報價）';
      rows = `<div class="buy__row"><dt>交付</dt><dd>${r.days ? `付款確認後 ${esc(r.days)} 天內交付` : '付款確認後交付'}</dd></div>
        <div class="buy__row"><dt>需求</dt><dd class="buy__ask">${esc(headOf(r.body))}</dd></div>`;
      note = '付款之後由業主確認；沒交付由業主退款。';
    }
    if (st.kind === 'tip') {
      const T = SITE.tips, n = [...st.message].length;
      top = `<div class="pay__chips" role="radiogroup" aria-label="打賞金額">${T.presets.map((c) => `<button class="pay__chip${!st.custom && st.amount === c ? ' is-on' : ''}" type="button" role="radio" aria-checked="${!st.custom && st.amount === c}" data-tip="${c}">${money(c)}</button>`).join('')}</div>
        <label class="field pay__custom"><span>其他金額<i>${money(T.min)}～${money(T.max)}</i></span><input id="pay-amount" inputmode="decimal" autocomplete="off" value="${esc(st.custom)}" placeholder="自己填，例如 20"></label>
        <label class="field pay__msg"><span>想說的話（選填）<i id="pay-count">${n} / 100</i></span><textarea id="pay-message" rows="2" maxlength="140" placeholder="會跟打賞一起送出">${esc(st.message)}</textarea></label>`;
    }
    const methods = st.methods.length
      ? `<div class="pay__methods" role="radiogroup" aria-label="付款方式">${st.methods.map((m) => `<button class="pay__method${m.id === st.method ? ' is-on' : ''}" type="button" role="radio" aria-checked="${m.id === st.method}" data-method="${esc(m.id)}">
          <span class="pay__mname">${esc(m.name)}</span><span class="pay__mamt">約 ${esc(payText(preview(priceNow(), m), m.currency))}</span></button>`).join('')}</div>`
      : '<p class="pay__none">目前還沒有開放付款方式，請稍後再來。</p>';
    return `<h2 id="pay-title">${title()}</h2>
      <p class="sheet__lead">${lead()}</p>
      ${top}
      <dl class="buy__sum"><div class="buy__row buy__price"><dt>金額</dt><dd><b>${money(priceNow())}</b>${tag}</dd></div>${rows}</dl>
      ${why ? `<p class="buy__why">${why}</p>` : ''}
      <p class="pay__label">付款方式</p>
      ${methods}
      ${err()}
      <button class="btn btn--primary btn--block pay__go" id="pay-go" type="button"${st.methods.length && !st.busy ? '' : ' disabled'}>前往付款</button>
      <p class="sheet__note">${note}</p>`;
  }
  // 付款：金額、收款碼或地址、訂單號、期限
  function payHtml() {
    const o = st.order, m = o.method, amt = payText(o.pay.amount, o.pay.currency);
    const late = o.status === 'expired' || Date.parse(o.expiresAt) <= Date.now();
    const where = m.address
      ? `<div class="pay__addr"><span>${esc(m.token || o.pay.currency)}（${esc(m.chain)}${m.std ? ' · ' + esc(m.std) : ''}）收款地址</span><p><b id="pay-address">${esc(m.address)}</b><button class="text-btn" type="button" data-copy="${esc(m.address)}">複製</button></p>
          <small>只能轉 ${esc(m.token || o.pay.currency)}，而且一定要用 ${esc(m.chain)}；轉錯鏈的錢會找不回來。</small></div>${m.img ? `<img class="pay__qr" src="${esc(m.img)}" alt="收款地址的二維碼">` : ''}`
      : m.img ? `<img class="pay__qr" src="${esc(m.img)}" alt="${esc(m.name)}的收款碼">` : '';
    return `<h2 id="pay-title">請付款</h2>
      <p class="sheet__lead">${o.kind === 'custom' ? esc(o.title) : `${esc(o.title)} · ${esc(o.creator.name)}`}</p>
      <div class="pay__amount"><span>要付</span><b>${esc(amt)}</b><button class="text-btn" type="button" data-copy="${esc(o.pay.amount)}">複製金額</button></div>
      ${o.pay.tail ? '<p class="pay__hint">金額最後幾位是這張訂單的辨識碼，請照這個金額付，業主才對得上。</p>' : ''}
      ${!o.methodOn ? '<p class="sheet__err">這個付款方式已經關閉，請取消這張訂單、重新選一個。</p>' : ''}
      <p class="pay__via">${esc(m.name)}</p>
      ${where}
      <div class="pay__no"><span>訂單號</span><b>${esc(o.id)}</b><button class="text-btn" type="button" data-copy="${esc(o.id)}">複製</button></div>
      <p class="pay__hint">${m.address ? '轉帳之後把交易序號（TxID）貼在下面，業主比較快對得上。' : '付款時請在備註寫上訂單號。'}</p>
      ${m.note ? `<p class="pay__note">${esc(m.note)}</p>` : ''}
      <label class="field pay__ref"><span>${m.address ? '交易序號（TxID）' : '付款人名稱或帳號末幾碼'}<i>選填</i></span><input id="pay-ref" maxlength="120" autocomplete="off" value="${esc(st.ref || '')}"></label>
      <p class="pay__left" id="pay-left">${late ? '已經超過付款時間。如果你已經付款，照樣按「我已付款」，業主確認之後一樣會生效。' : ''}</p>
      ${err()}
      <button class="btn btn--primary btn--block" id="pay-claim" type="button"${st.busy ? ' disabled' : ''}>我已付款</button>
      <button class="text-btn pay__swap" id="pay-swap" type="button">換付款方式</button>
      <button class="text-btn pay__cancel" id="pay-cancel" type="button">取消這張訂單</button>`;
  }
  function waitHtml() {
    const o = st.order;
    return `<h2 id="pay-title">等業主確認收款</h2>
      <p class="sheet__lead">已經收到你的付款回報。業主確認之後就會生效；不用一直開著這個視窗，進度在『我的』看得到。</p>
      <dl class="buy__sum">
        <div class="buy__row"><dt>訂單號</dt><dd>${esc(o.id)}</dd></div>
        <div class="buy__row"><dt>內容</dt><dd>${esc(o.title)}</dd></div>
        <div class="buy__row"><dt>付了</dt><dd>${esc(payText(o.pay.amount, o.pay.currency))}</dd></div>
      </dl>
      <button class="btn btn--primary btn--block pay__go" type="button" data-pay-close>好</button>`;
  }
  function doneHtml() {
    const o = st.order;
    // 客製影片（業主版-FR-026）：付款確認了，請求變成製作中；交付之後在「我的」看得到
    const days = o.kind === 'custom' ? (o.request && o.request.days) || (st.request && st.request.days) : null;
    const what = o.kind === 'plan' ? `${esc(o.title)}已經生效。` : o.kind === 'video' ? '這支影片已經解鎖，永久能看。'
      : o.kind === 'custom' ? `${esc(o.creator.name)} 會在${days ? ` ${esc(days)} 天內` : ''}交付，交付之後在『我的』看得到。` : `謝謝你的打賞，${esc(o.creator.name)} 收到了。`;
    return `<h2 id="pay-title">付款已確認</h2>
      <p class="sheet__lead">${what}</p>
      <button class="btn btn--primary btn--block pay__go" type="button" data-pay-close>好</button>`;
  }
  function overHtml() {
    const o = st.order;
    return `<h2 id="pay-title">${o.status === 'cancelled' ? '這張訂單已經取消' : '業主退回了這張訂單'}</h2>
      <p class="sheet__lead">${o.note ? '原因：' + esc(o.note) : '如果你已經付款，請聯絡網站的業主。'}</p>
      <button class="btn btn--primary btn--block pay__go" type="button" data-pay-close>好</button>`;
  }

  /* ---------- 動作 ---------- */
  function setErr(msg) {
    st.err = msg || '';
    const el = $('#pay-error');
    if (el) morph(() => { el.textContent = st.err; el.hidden = !st.err; }, { flat: true });
  }
  // 打賞自己填的金額 → 分；不合格式是 null
  const centsOf = (s) => { const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(String(s).trim().replace(/,/g, '')); return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : null; };
  async function place() {
    if (!st || st.busy) return;
    if (!st.method) { setErr('請先選一個付款方式。'); return; }
    if (st.kind === 'tip') {
      const T = SITE.tips;
      if (st.custom) { const c = centsOf(st.custom); if (c == null) { setErr('金額要是數字，最多兩位小數。'); return; } st.amount = c; }
      if (st.amount < T.min || st.amount > T.max) { setErr(`打賞的金額要在 ${money(T.min)}～${money(T.max)} 之間。`); return; }
      if ([...st.message.trim()].length > 100) { setErr('想說的話最多 100 個字。'); return; }
    }
    st.busy = true;
    const go_ = $('#pay-go');
    if (go_) go_.disabled = true;
    const b = { kind: st.kind, method: st.method, idem: newIdem(), expect: priceNow() };
    if (st.kind === 'plan') Object.assign(b, { plan: st.plan.id, term: st.term });
    if (st.kind === 'video') b.video = st.video.id;
    if (st.kind === 'tip') Object.assign(b, { creator: st.creator.id, amount: st.amount, message: st.message, live: st.live || undefined });
    if (st.kind === 'custom') b.request = st.request.id;   // 客製影片（業主版-FR-026）：{ kind: 'custom', request: 請求代號 }
    try {
      const { order } = await api('POST', '/api/fan/orders', b);
      st.busy = false;
      if (order.status === 'paid') { await go('done', { order, err: '' }); paid(order); return; }
      await go('pay', { order, err: '' });
      if (st.onChange) st.onChange(order);
    } catch (e) {
      st.busy = false;
      // 客製影片（業主版-FR-026）：報價變了（創作者改了報價）、或請求已經不是已報價：重讀請求。
      // 還是已報價 → 換上現在的報價，再確認一次；不是了 → 關掉視窗，說明原因
      if (st.kind === 'custom' && (e.code === 'price' || e.code === 'request')) {
        let r = null;
        try { r = await requestNow(st.request.id); } catch (x) { /* 讀不到：照後台的字寫 */ }
        if (r && r.status === 'quoted' && r.price > 0) {
          const moved = r.price !== st.request.price || r.days !== st.request.days;
          st.request = r;
          await go('pick', { err: moved ? '創作者改了報價，請再確認一次。' : e.message });
          return;
        }
        if (r) {
          const onChange = st.onChange;
          await close({ quiet: true });
          toast(notQuoted(r));
          if (onChange) onChange(null);
          return;
        }
      }
      // 價錢變了（例如創作者剛改價）：換上新的價錢，再讓使用者確認一次
      if (e.code === 'price' && st.kind === 'plan') { try { optionOf().quote = await api('GET', `/api/fan/quote?plan=${encodeURIComponent(st.plan.id)}&term=${st.term}`); } catch (x) { /* 照舊 */ } }
      if (e.code === 'price' && st.kind === 'video') { try { st.quote = await api('GET', '/api/fan/video-quote?video=' + encodeURIComponent(st.video.id)); } catch (x) { /* 照舊 */ } }
      await go('pick', { err: e.code === 'price' ? '價錢變了，請再確認一次。' : e.message });
    }
  }
  async function claim() {
    if (!st || st.busy || !st.order) return;
    st.busy = true;
    const btn = $('#pay-claim');
    if (btn) btn.disabled = true;
    const ref = ($('#pay-ref') || {}).value || '';
    try {
      const { order } = await api('POST', `/api/fan/orders/${encodeURIComponent(st.order.id)}/paid`, { ref });
      st.busy = false;
      await go('wait', { order, err: '' });
      if (st && st.onChange) st.onChange(order);
    } catch (e) { st.busy = false; if (btn) btn.disabled = false; setErr(e.message); }
  }
  async function cancel(btn) {
    if (!st || st.busy || !st.order) return;
    // 按兩次才取消：第一次按鈕寫「再按一次取消」，3 秒內再按才真的取消
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.textContent = '再按一次取消這張訂單';
      clearTimeout(btn._disarm);
      btn._disarm = setTimeout(() => { btn.classList.remove('is-armed'); btn.textContent = '取消這張訂單'; }, 3000);
      return;
    }
    clearTimeout(btn._disarm);
    st.busy = true;
    try {
      const { order } = await api('POST', `/api/fan/orders/${encodeURIComponent(st.order.id)}/cancel`, {});
      const onChange = st.onChange;
      await close({ quiet: true });
      toast('已取消這張訂單');
      if (onChange) onChange(order);
    } catch (e) { st.busy = false; setErr(e.message); }
  }
  // 換付款方式（業主版-FR-023）：這張訂單取消，回到「選」那一步重選；原本選的買法、金額、留言都留著。
  // 用的就是「取消這張訂單」那個網址，沒有別的。和取消一樣要按兩次：第一次按鈕寫出會發生什麼事，3 秒內再按才做
  async function swap(btn) {
    if (!st || st.busy || !st.order) return;
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.textContent = '再按一次：這張訂單會取消，回到上一步重選';
      clearTimeout(btn._disarm);
      btn._disarm = setTimeout(() => { btn.classList.remove('is-armed'); btn.textContent = '換付款方式'; }, 3000);
      return;
    }
    clearTimeout(btn._disarm);
    st.busy = true;
    btn.disabled = true;
    const was = st.order;
    let order;
    try { ({ order } = await api('POST', `/api/fan/orders/${encodeURIComponent(was.id)}/cancel`, {})); }
    catch (e) { st.busy = false; btn.disabled = false; setErr(e.message); return; }
    const onChange = st.onChange;
    try {
      // 客製影片（業主版-FR-026）：一律從訂單的 request 回推、重讀請求（不是已報價了就到下面關掉視窗、說明原因）
      if (!st.methods || st.kind === 'custom') await prepare(st, was);
    } catch (e) {
      // 訂單已經取消了，但回不到「選」那一步（例如方案剛好停售、客製影片的請求已經不是已報價）：關掉視窗，說明原因
      st.busy = false;
      await close({ quiet: true });
      toast('已取消這張訂單。' + e.message);
      if (onChange) onChange(order);
      return;
    }
    st.busy = false;
    await go('pick', { order: null, err: '', ref: '' });
    if (onChange) onChange(order);
  }
  // 等確認的時候隔幾秒問一次；確認了換成「付款已確認」，被退回換成退回的說明
  async function check() {
    if (!st || st.step !== 'wait' || document.hidden) { if (st && st.step === 'wait') poll = setTimeout(check, 6000); return; }
    try {
      const { order } = await api('GET', '/api/fan/orders/' + encodeURIComponent(st.order.id));
      if (!st || st.step !== 'wait') return;
      if (order.status === 'paid') { await go('done', { order }); paid(order); return; }
      if (order.status === 'rejected' || order.status === 'cancelled') { await go('over', { order }); if (st.onChange) st.onChange(order); return; }
    } catch (e) { /* 網路一時不通：等一下再問 */ }
    if (st && st.step === 'wait') poll = setTimeout(check, 8000);
  }
  function paid(order) {
    if (st && st.onPaid) st.onPaid(order);
    else SITE.refresh();
  }
  // 付款期限的倒數（只換字，不做過場：每秒一次）
  function left() {
    const el = $('#pay-left');
    if (!el || !st || !st.order) return;
    const ms = Date.parse(st.order.expiresAt) - Date.now();
    if (ms <= 0) { el.textContent = '已經超過付款時間。如果你已經付款，照樣按「我已付款」，業主確認之後一樣會生效。'; clearInterval(tick); return; }
    const s = Math.floor(ms / 1000);
    el.textContent = `請在 ${Math.floor(s / 60)}:${two(s % 60)} 內付款`;
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('已複製'); } catch (e) { toast('沒辦法自動複製，請長按選取'); }
  }
  // 關掉：縮回按下去的那顆按鈕（to：要縮回別的地方時給一個函式，回傳那個元素）
  function close(o = {}) {
    const modal = $('#pay-modal');
    if (!modal || !st) return Promise.resolve();
    stopTimers();
    // 在「請付款」這一步直接關掉：這張訂單還開著，說一聲去哪裡接著付（取消訂單、換付款方式失敗的那幾次不用說）
    if (!o.quiet && st.step === 'pay' && st.order && st.order.status === 'open') toast('這張訂單還沒付完：到『我的』的『要付款的訂單』可以接著付。');
    const { trigger, focus, to } = st;
    let giveBack = () => {};
    const done = morph(() => {
      modal.remove();
      if (o.change) o.change();
      // 縮回去的目標：呼叫的人指定的 → 打開時說的（按鈕可能已經重畫過，例如方案卡變成「使用中」）→ 原本按下去的那一顆
      const target = [o.to && o.to(), to && to(), trigger].find(shown);
      giveBack = lend(target, 'sheet');
      st = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack());   // vt-close：縮回去時的淡出節奏和展開時相反（glass.css）
    if (focus && focus.isConnected) focus.focus({ preventScroll: true });
    return done;
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    if (!$('#pay-modal')) return;
    if (e.target.closest('[data-pay-close]')) { close(); return; }
    const m = e.target.closest('[data-method]');
    if (m && st && st.step === 'pick') {
      st.method = m.dataset.method;
      document.querySelectorAll('#pay-modal [data-method]').forEach((b) => { const on = b.dataset.method === st.method; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); });
      if (st.err) setErr('');
      return;
    }
    const chip = e.target.closest('[data-tip]');
    if (chip && st && st.step === 'pick') {
      st.amount = Number(chip.dataset.tip);
      st.custom = '';
      morph(() => { $('#pay-body').innerHTML = body(); }, { flat: true });
      return;
    }
    const c = e.target.closest('[data-copy]');
    if (c) { copy(c.dataset.copy); return; }
    if (e.target.closest('#pay-go')) { place(); return; }
    if (e.target.closest('#pay-claim')) { claim(); return; }
    const sw = e.target.closest('#pay-swap');
    if (sw) { swap(sw); return; }
    const x = e.target.closest('#pay-cancel');
    if (x) cancel(x);
  });
  document.addEventListener('input', (e) => {
    if (!st || st.step !== 'pick') return;
    if (e.target.id === 'pay-message') {
      st.message = e.target.value;
      const n = [...st.message.trim()].length, cnt = $('#pay-count');
      if (cnt) { cnt.textContent = `${n} / 100`; cnt.classList.toggle('is-over', n > 100); }
    }
    if (e.target.id === 'pay-amount') {
      st.custom = e.target.value;
      const c = centsOf(st.custom);
      if (c != null) st.amount = c;
      // 自己填金額時，快速選項都不亮；每個付款方式「大約要付」跟著換（只換字）
      document.querySelectorAll('#pay-modal [data-tip]').forEach((b) => { b.classList.toggle('is-on', !st.custom && Number(b.dataset.tip) === st.amount); b.setAttribute('aria-checked', String(!st.custom && Number(b.dataset.tip) === st.amount)); });
      document.querySelectorAll('#pay-modal [data-method]').forEach((b) => { const mm = st.methods.find((x) => x.id === b.dataset.method); const a = b.querySelector('.pay__mamt'); if (mm && a) a.textContent = `約 ${payText(preview(st.amount, mm), mm.currency)}`; });
      const p = $('#pay-modal .buy__price b');
      if (p) p.textContent = money(st.amount);
    }
    if (e.target.id === 'pay-ref') st.ref = e.target.value;
    if (st.err) setErr('');
  });
  // 換買法：內容換成那一種的價錢與時間
  document.addEventListener('seg:change', (e) => {
    if (e.detail.name !== 'pay-term' || !st) return;
    st.term = e.detail.value;
    st.err = '';
    morph(() => { $('#pay-body').innerHTML = body(); if (window.Seg) window.Seg.init($('#pay-modal')); }, { flat: true });
  });
  // 視窗開著時：Esc 關掉；Tab 只在視窗裡面繞
  document.addEventListener('keydown', (e) => {
    const modal = $('#pay-modal');
    if (!modal) return;
    if (e.key === 'Escape') { close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('button, input, textarea')].filter((x) => shown(x) && !x.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  });
  // 回到這個分頁時，等確認的那一步馬上問一次
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st && st.step === 'wait') { clearTimeout(poll); check(); } });

  window.Pay = { open, resume, close, isOpen: () => !!st };
})();
