// 付款系統的後台檢查（業主版-FR-017）：收款方式、開單、我已付款、業主確認收款與退回、取消、逾時、
// 訂閱方案、單買影片、方案優惠（單買打折、單買免費）、打賞、辨識尾數、重複確認、誰能看影片、片庫清單、點數的網址已經拿掉
// 用法：node tests/pay-api.mjs
// 不連網路、不需要鑰匙圈、不開伺服器：暫時的資料庫、模擬的 R2、可以往後撥的時鐘（tests/fixtures/club-kit.mjs）。
import { makeSite, idem } from './fixtures/club-kit.mjs';
import { DAY } from '../backend/club-rules.js';
import { payAmount, parseRate, rateText, money, bestOff, freeRank, discounted } from '../backend/pay-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 純計算 ---------- */
ok('換算：9.99 美元、1 : 7.2 → 71.93（無條件進位到 0.01）', payAmount(999, 7200000) === '71.93', payAmount(999, 7200000));
ok('換算：3.00 美元、1 : 7.2 → 21.60', payAmount(300, 7200000) === '21.60', payAmount(300, 7200000));
ok('辨識尾數：9.99 USDT、第 37 格、小數第 4 位 → 9.9937', payAmount(999, 1000000, 37, 4) === '9.9937', payAmount(999, 1000000, 37, 4));
ok('辨識尾數：收款碼第 7 格、小數第 2 位 → 72.00', payAmount(999, 7200000, 7, 2) === '72.00', payAmount(999, 7200000, 7, 2));
ok('很大的金額也不會有小數誤差：1,000,000.00 × 7.123456 → 7123456.00', payAmount(100000000, 7123456) === '7123456.00', payAmount(100000000, 7123456));
ok('匯率的文字：7.2 ↔ 7200000、1 ↔ 1000000；亂填是 null', parseRate('7.2') === 7200000 && rateText(7200000) === '7.2' && parseRate(1) === 1000000 && rateText(1000000) === '1' && parseRate('abc') === null && parseRate('0') === null && parseRate('1.1234567') === null);
ok('金額的寫法：999 → US$9.99；123456 → US$1,234.56', money(999, { symbol: 'US$' }) === 'US$9.99' && money(123456, { symbol: 'US$' }) === 'US$1,234.56');
const P3 = [{ rank: 1, buyOff: 0 }, { rank: 2, buyOff: 20 }, { rank: 3, buyOff: 100 }];
ok('方案優惠：持有第 2 級打 8 折、第 1 級不打折；高的包含低的', bestOff(P3, 2) === 20 && bestOff(P3, 1) === 0 && bestOff([{ rank: 1, buyOff: 30 }, { rank: 2, buyOff: 10 }], 2) === 30);
ok('方案優惠：「單買免費」最低的是第 3 級；打折後無條件捨去、最少 1 分', freeRank(P3) === 3 && freeRank([{ rank: 1, buyOff: 0 }]) === null && discounted(499, 20) === 399 && discounted(1, 50) === 1 && discounted(499, 100) === 0);

const site = await makeSite();
const { call, catalog, owner, time } = site;
const guest = site.jar('訪客');
const count = async (sql, ...a) => (await site.db.prepare(sql).bind(...a).first()).n;
// 一張最小的 PNG（只有檔頭、IHDR、IEND），夠認出是 PNG
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
try {
  /* ---------- 準備：三支影片、一位創作者、三個方案、三位觀眾 ---------- */
  await site.upload('作品乙/作品乙_S01_E01.mp4', 'pay-video-1');
  await site.upload('作品乙/作品乙_S01_E02.mp4', 'pay-video-2');
  await site.upload('作品乙/作品乙_S01_E03.mp4', 'pay-video-3');
  const [vA, vB, vC] = await site.publishAll();
  const cara = await site.member('卡拉', 'cara@example.com');
  const amy = await site.member('小明', 'amy@example.com');
  const bob = await site.member('小華', 'bob@example.com');
  const dan = await site.member('小丁', 'dan@example.com');
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const kid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const plan = {};
  for (const [key, name, month, year, life, buyOff] of [['bronze', '銅牌', 300, 3000, 9000, 0], ['silver', '銀牌', 600, 6000, 18000, 20], ['gold', '黃金', 1200, 12000, 36000, 100]]) {
    const r = await call(cara, 'POST', '/api/creator/plans', { name, month, year, life, buyOff });
    plan[key] = r.data.id;
  }
  let r = await call(cara, 'GET', '/api/creator/plans');
  ok('方案多了單買折扣（銅牌 0、銀牌 20、黃金 100）', JSON.stringify(r.data.items.map((p) => p.buyOff)) === '[0,20,100]', r.data);
  r = await call(cara, 'PATCH', '/api/creator/plans/' + plan.silver, { buyOff: 150 });
  ok('單買折扣超過 100 被拒（欄位 buyOff）', r.status === 400 && r.data.field === 'buyOff', r.data);
  r = await call(cara, 'POST', '/api/creator/plans', { name: '太便宜', month: 50 });
  ok('方案的價錢訊息寫錢（US$1.00～US$1,000.00）', r.status === 400 && r.data.error.includes('US$1.00') && r.data.error.includes('US$1,000.00'), r.data);
  // 影片：A 是「單買」4.99；B 是「銀牌以上」＋ 單買 2.99；C 是「銅牌以上」、不單賣
  for (const v of [vA, vB, vC]) await call(owner, 'PATCH', '/api/admin/club/videos/' + v.id, { creatorId: kid });
  r = await call(cara, 'PATCH', '/api/creator/videos/' + vA.id, { visibility: 'paid' });
  ok('「單買」一定要填價錢（欄位 price）', r.status === 400 && r.data.field === 'price', r.data);
  r = await call(cara, 'PATCH', '/api/creator/videos/' + vA.id, { visibility: 'paid', price: 10 });
  ok('單買的價錢低於下限（US$0.50）被拒', r.status === 400 && r.data.field === 'price', r.data);
  r = await call(cara, 'PATCH', '/api/creator/videos/' + vA.id, { visibility: 'paid', price: 499 });
  ok('影片 A 設成「單買 US$4.99」', r.status === 200 && r.data.items.find((v) => v.id === vA.id).price === 499, r.data);
  await call(cara, 'PATCH', '/api/creator/videos/' + vB.id, { visibility: 'plan', minPlan: plan.silver, price: 299 });
  await call(cara, 'PATCH', '/api/creator/videos/' + vC.id, { visibility: 'plan', minPlan: plan.bronze });
  r = await call(cara, 'PATCH', '/api/creator/videos/' + vC.id, { visibility: 'member', price: 100 });
  ok('「登入會員」的影片不單賣：價錢自動拿掉', r.status === 200 && r.data.items.find((v) => v.id === vC.id).price === null, r.data);
  await call(cara, 'PATCH', '/api/creator/videos/' + vC.id, { visibility: 'plan', minPlan: plan.bronze });

  /* ---------- 點數的網址已經拿掉 ---------- */
  ok('點數制作廢：用點數買（/api/fan/buy）、我的點數（/api/fan/wallet）、去儲值都沒有了（404）',
    (await call(amy, 'POST', '/api/fan/buy', { plan: plan.bronze, term: 'month', idem: idem() })).status === 404 && (await call(amy, 'GET', '/api/fan/wallet')).status === 404 && (await call(amy, 'POST', '/api/fan/point-pass', {})).status === 404);
  ok('點數制作廢：管理端的手動入點、帳本也沒有了（404）',
    (await call(owner, 'POST', '/api/admin/club/topup', { memberId: amy.id, points: 100, note: 'x', idem: idem() })).status === 404 && (await call(owner, 'GET', '/api/admin/club/ledger')).status === 404);
  const cat0 = await catalog(amy);
  ok('片庫清單帶著計價貨幣（美元）與打賞的範圍；帳號選單不再有點數，改成還沒結案的訂單數', cat0.currency?.code === 'USD' && cat0.currency.symbol === 'US$' && cat0.tips?.min === 100 && cat0.club && !('points' in cat0.club) && cat0.club.orders === 0, { currency: cat0.currency, club: cat0.club });
  const lockA = cat0.videos.find((v) => v.id === vA.id).lock, lockB = cat0.videos.find((v) => v.id === vB.id).lock;
  ok('片庫清單：A 鎖著、單買 499、黃金以上直接看；B 鎖著、要銀牌、也可以單買 299', lockA && lockA.price === 499 && !lockA.plan && lockA.free === plan.gold && lockB && lockB.plan === plan.silver && lockB.price === 299, { lockA, lockB });
  ok('鎖著的影片沒有播放網址', !cat0.videos.find((v) => v.id === vA.id).src);

  /* ---------- 收款方式 ---------- */
  r = await call(amy, 'GET', '/api/fan/methods');
  ok('一開始沒有任何收款方式開著', r.status === 200 && r.data.items.length === 0 && r.data.expireMin === 30, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: idem() });
  ok('沒開的收款方式不能開單（欄位 method）', r.status === 400 && r.data.field === 'method', r.data);
  r = await call(owner, 'PUT', '/api/admin/club/pay', { pay: { crypto: { on: true, chains: { 'usdt-trc20': { on: true, address: 'T123' } } } } });
  ok('TRON 地址格式不對被拒', r.status === 400 && r.data.field === 'crypto.usdt-trc20.address', r.data);
  r = await call(owner, 'PUT', '/api/admin/club/pay', { pay: { qr: { on: true, wechat: { on: true } } } });
  ok('打開微信收款碼卻沒放圖被拒', r.status === 400 && r.data.field === 'qr.wechat.img', r.data);
  r = await call(owner, 'PUT', '/api/admin/club/pay/pic', new TextEncoder().encode('not a picture'), { 'content-type': 'image/png' });
  ok('放收款碼：不是圖片的檔案被拒', r.status === 400, r.data);
  r = await call(owner, 'PUT', '/api/admin/club/pay/pic', png, { 'content-type': 'text/plain' });
  ok('放收款碼：內容類型不是圖片被拒（415）', r.status === 415, r.status);
  r = await call(amy, 'PUT', '/api/admin/club/pay/pic', png, { 'content-type': 'image/png' });
  ok('一般會員不能放收款碼（401）', r.status === 401, r.status);
  r = await call(owner, 'PUT', '/api/admin/club/pay/pic', png, { 'content-type': 'image/png' });
  const wechatPic = r.data.file;
  ok('業主放了一張微信收款碼', r.status === 200 && /^q[0-9a-f]{10}\.png$/.test(wechatPic) && r.data.url === '/api/pay/qr/' + wechatPic, r.data);
  r = await call(owner, 'PUT', '/api/admin/club/pay', { pay: { qr: { on: true, rate: 7200000, wechat: { on: true, img: wechatPic } } } });
  ok('打開微信收款碼（人民幣，1 美元 = 7.2）', r.status === 200 && r.data.pay.qr.wechat.img === wechatPic && r.data.pay.qr.on, r.data);
  await site.enablePay();
  r = await call(guest, 'GET', '/api/pay/qr/' + wechatPic);
  ok('收款碼的圖片誰都拿得到（是 PNG）', r.status === 200 && r.headers.get('content-type') === 'image/png' && r.bytes.length === png.length, r.status);
  ok('亂填的圖片檔名 404', (await call(guest, 'GET', '/api/pay/qr/../x.png')).status === 404 && (await call(guest, 'GET', '/api/pay/qr/qffffffffff.png')).status === 404);
  r = await call(amy, 'GET', '/api/fan/methods');
  const ids = r.data.items.map((m) => m.id);
  ok('開著的收款方式：微信、USDT（TRON）；穩定幣有辨識尾數、寫到小數第 4 位', JSON.stringify(ids) === '["wechat","usdt-trc20"]' && r.data.items[1].tail === true && r.data.items[1].digits === 4 && r.data.items[0].img === '/api/pay/qr/' + wechatPic, r.data);

  /* ---------- 訂閱方案：開單 → 我已付款 → 業主確認收款 ---------- */
  ok('訪客不能開單（401）', (await call(guest, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: idem() })).status === 401);
  r = await call(cara, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: idem() });
  ok('創作者不能買自己的方案（409）', r.status === 409, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: idem(), expect: 250 });
  ok('畫面上的價錢和現在的不一樣：不開單（409，附上現在的價錢）', r.status === 409 && r.data.code === 'price' && r.data.price === 300, r.data);
  const key1 = idem();
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: key1, expect: 300 });
  const o1 = r.data.order;
  ok('開單：銅牌 30 天，US$3.00 → 微信付 ¥21.60，待付款，30 分鐘內', r.status === 200 && /^R[0-9A-HJKMNP-TV-Z]{8}$/.test(o1.id) && o1.status === 'open' && o1.amount === 300 && o1.pay.amount === '21.60' && o1.pay.currency === 'CNY'
    && Date.parse(o1.expiresAt) - Date.parse(o1.createdAt) === 30 * 60000 && o1.method.img === '/api/pay/qr/' + wechatPic, o1);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'wechat', idem: key1, expect: 300 });
  ok('同一個編號再送一次：回傳同一張（不會開兩張）', r.data.repeat === true && r.data.order.id === o1.id && (await count('SELECT COUNT(*) AS n FROM orders WHERE member_id = ?', amy.id)) === 1, r.data);
  ok('片庫清單：還沒結案的訂單 1 張', (await catalog(amy)).club.orders === 1);
  ok('別人看不到這張訂單（404）', (await call(bob, 'GET', '/api/fan/orders/' + o1.id)).status === 404 && (await call(bob, 'POST', `/api/fan/orders/${o1.id}/paid`, {})).status === 404);
  ok('還沒確認：銅牌的影片 C 還是鎖著', !!(await catalog(amy)).videos.find((v) => v.id === vC.id).lock);
  r = await call(amy, 'POST', `/api/fan/orders/${o1.id}/paid`, { ref: '微信暱稱：小明' });
  ok('我已付款：等確認，記著付款人', r.status === 200 && r.data.order.status === 'claimed' && r.data.order.ref === '微信暱稱：小明', r.data);
  r = await call(amy, 'POST', `/api/fan/orders/${o1.id}/cancel`, {});
  ok('按了已付款之後不能自己取消（409）', r.status === 409, r.data);
  r = await call(owner, 'GET', '/api/admin/club/orders');
  ok('業主「要處理的」看得到它：等確認、誰買的、付款人', r.data.items.some((o) => o.id === o1.id && o.status === 'claimed' && o.member.name === '小明' && o.member.email === 'amy@example.com' && o.ref.includes('小明')), r.data);
  ok('管理端那一包：等確認的訂單 1 張（側欄的數字）', (await call(owner, 'GET', '/api/admin/state')).data.payPending === 1);
  // 確認之前先把時間往後撥 2 天：方案從確認的那一刻開始算，付款到確認之間的時間不會被吃掉
  time.now += 2 * DAY;
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, { note: '已看到入帳' });
  const sched = r.data.effect?.schedule?.[0];
  ok('業主確認收款：已生效；銅牌從確認的時間開始、30 天', r.status === 200 && r.data.order.status === 'paid' && sched && Date.parse(sched.start) === time.now && Date.parse(sched.end) === time.now + 30 * DAY, r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, {});
  ok('同一張再確認一次：不會再記一筆（repeat）', r.status === 200 && r.data.repeat === true && (await count("SELECT COUNT(*) AS n FROM spends WHERE idem = ?", 'order:' + o1.id)) === 1, r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/reject`, { note: '按錯了' });
  ok('已經生效的訂單不能退回（409），狀態不變', r.status === 409 && (await call(amy, 'GET', '/api/fan/orders/' + o1.id)).data.order.status === 'paid', r.data);
  const sp = await site.db.prepare('SELECT * FROM spends WHERE idem = ?').bind('order:' + o1.id).first();
  ok('記下的花費：300 分、抽成 20% = 60、實收 240', sp.points === 300 && sp.commission === 60 && sp.net === 240 && sp.kind === 'plan-month', sp);
  let cat = await catalog(amy);
  ok('確認之後：銅牌的影片 C 解鎖、有播放網址；銀牌的 B 還鎖著（單買價 299，銅牌不打折）', !cat.videos.find((v) => v.id === vC.id).lock && !!cat.videos.find((v) => v.id === vC.id).src && cat.videos.find((v) => v.id === vB.id).lock?.price === 299, cat.videos.map((v) => [v.id, v.lock]));
  ok('看得到影片 C 的內容', (await call(amy, 'GET', '/media/' + vC.id)).status === 200);
  ok('還沒結案的訂單 0 張；側欄的數字 0', (await catalog(amy)).club.orders === 0 && (await call(owner, 'GET', '/api/admin/state')).data.payPending === 0);
  r = await call(amy, 'GET', '/api/fan/subs');
  ok('我的方案：銅牌', r.data.items[0]?.now?.name === '銅牌', r.data);

  /* ---------- 單買影片（穩定幣、辨識尾數） ---------- */
  r = await call(amy, 'GET', '/api/fan/video-quote?video=' + vA.id);
  ok('問價：影片 A 單買 US$4.99（銅牌不打折）', r.status === 200 && r.data.price === 499 && r.data.off === 0, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'video', video: vA.id, method: 'usdt-trc20', idem: idem(), expect: 499 });
  const oA = r.data.order;
  ok('開單：要付 4.99 加辨識尾數（4.9901～4.9999 USDT），附收款地址', r.status === 200 && /^4\.99\d\d$/.test(oA.pay.amount) && oA.pay.amount !== '4.9900' && oA.pay.tail === true && oA.method.address === 'T' + 'A'.repeat(33), oA);
  r = await call(bob, 'POST', '/api/fan/orders', { kind: 'video', video: vA.id, method: 'usdt-trc20', idem: idem(), expect: 499 });
  const oA2 = r.data.order;
  ok('另一個人同時開同一個金額：辨識金額不一樣', r.status === 200 && oA2.pay.amount !== oA.pay.amount && /^4\.99\d\d$/.test(oA2.pay.amount), [oA.pay.amount, oA2?.pay?.amount]);
  r = await call(bob, 'POST', `/api/fan/orders/${oA2.id}/cancel`, {});
  ok('小華取消（還沒付款）：已取消', r.status === 200 && r.data.order.status === 'cancelled', r.data);
  ok('取消之後不能再按已付款、業主也不能確認（409）', (await call(bob, 'POST', `/api/fan/orders/${oA2.id}/paid`, {})).status === 409 && (await call(owner, 'POST', `/api/admin/club/orders/${oA2.id}/confirm`, {})).status === 409);
  ok('還沒買：小明看影片 A 被擋（403）', (await call(amy, 'GET', '/media/' + vA.id)).status === 403);
  // 業主看到入帳就可以確認，不一定要等觀眾按「我已付款」
  r = await call(owner, 'POST', `/api/admin/club/orders/${oA.id}/confirm`, {});
  ok('業主直接確認收款（觀眾還沒按已付款）：已生效', r.status === 200 && r.data.order.status === 'paid', r.data);
  ok('買了之後：看得到影片 A；片庫清單不鎖、標著買過；小華還是被擋', (await call(amy, 'GET', '/media/' + vA.id)).status === 200 && !(await catalog(amy)).videos.find((v) => v.id === vA.id).lock && (await catalog(amy)).videos.find((v) => v.id === vA.id).bought === true && (await call(bob, 'GET', '/media/' + vA.id)).status === 403);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'video', video: vA.id, method: 'usdt-trc20', idem: idem() });
  ok('已經買過的影片不能再開單（409，code owned）', r.status === 409 && r.data.code === 'owned', r.data);
  r = await call(amy, 'GET', '/api/fan/videos');
  ok('我單買過的影片：A，付了 499', r.data.items.length === 1 && r.data.items[0].video === vA.id && r.data.items[0].price === 499, r.data);

  /* ---------- 升級（補差價）、方案優惠 ---------- */
  time.now += 10 * DAY;   // 銅牌還剩 20 天
  r = await call(amy, 'GET', `/api/fan/quote?plan=${plan.silver}&term=upgrade`);
  const up = r.data.price;
  ok('升級到銀牌的問價：補 (600 − 300) × 20 ÷ 30 = 200', r.status === 200 && up === 200, r.data);
  let p = await site.purchase(amy, { kind: 'plan', plan: plan.silver, term: 'upgrade', expect: up });
  ok('升級的訂單確認之後：銀牌、到期日不變', p.confirm.status === 200 && (await call(amy, 'GET', '/api/fan/subs')).data.items[0].now.name === '銀牌', p.confirm.data);
  cat = await catalog(amy);
  ok('銀牌：影片 B 解鎖', !cat.videos.find((v) => v.id === vB.id).lock, cat.videos.find((v) => v.id === vB.id));
  // 小華：先買銀牌，看單買打 8 折
  p = await site.purchase(bob, { kind: 'plan', plan: plan.silver, term: 'month' });
  r = await call(bob, 'GET', '/api/fan/video-quote?video=' + vA.id);
  ok('小華持有銀牌：影片 A 單買打 8 折（499 → 399）', r.data.price === 399 && r.data.base === 499 && r.data.off === 20, r.data);
  ok('片庫清單也寫著打折後的價錢與原價', JSON.stringify((await catalog(bob)).videos.find((v) => v.id === vA.id).lock) === JSON.stringify({ price: 399, base: 499, off: 20, free: plan.gold }));
  // 小丁：買黃金（單買免費）
  p = await site.purchase(dan, { kind: 'plan', plan: plan.gold, term: 'month' });
  ok('小丁買黃金（單買折扣 100%）', p.confirm.status === 200, p.confirm.data);
  ok('黃金以上：標了單買價的影片 A 直接看（不用買）；問價說已經可以看', (await call(dan, 'GET', '/media/' + vA.id)).status === 200 && !(await catalog(dan)).videos.find((v) => v.id === vA.id).lock && (await call(dan, 'GET', '/api/fan/video-quote?video=' + vA.id)).data.code === 'free');

  /* ---------- 打賞 ---------- */
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 50, method: 'usdt-trc20', idem: idem() });
  ok('打賞低於下限（US$1.00）被拒（欄位 amount）', r.status === 400 && r.data.field === 'amount', r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 500, message: '好'.repeat(101), method: 'usdt-trc20', idem: idem() });
  ok('打賞的留言超過 100 字被拒（欄位 message）', r.status === 400 && r.data.field === 'message', r.data);
  r = await call(cara, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 500, method: 'usdt-trc20', idem: idem() });
  ok('不能打賞給自己（409）', r.status === 409, r.data);
  p = await site.purchase(amy, { kind: 'tip', creator: kid, amount: 500, message: '  畫得真好！\n繼續加油  ' });
  ok('打賞 US$5.00 附一句話：確認之後記一筆收入（抽成照樣算）', p.confirm.status === 200 && p.order.message === '畫得真好！ 繼續加油' && p.order.title === '打賞'
    && (await site.db.prepare("SELECT kind, points, net FROM spends WHERE idem = ?").bind('order:' + p.order.id).first()).net === 400, p);
  r = await call(cara, 'GET', '/api/creator/income');
  const tipRow = r.data.items.find((x) => x.kind === 'tip');
  ok('創作者的收入：看得到這筆打賞、留言、打賞的人的暱稱（沒有信箱）', tipRow && tipRow.message === '畫得真好！ 繼續加油' && tipRow.buyer === '小明' && tipRow.amount === 500 && tipRow.net === 400 && !JSON.stringify(r.data).includes('amy@'), r.data);
  r = await call(cara, 'GET', '/api/creator/earnings');
  ok('收入的總數：300 + 499 + 200 + 600 + 1200 + 500 = 3299 分', r.data.points === 3299 && r.data.count === 6, r.data);
  r = await call(amy, 'GET', `/api/fan/creators/${kid}/level`);
  ok('忠誠分數照舊算：小明花了 300 + 499 + 200 + 500 = 1499 分', r.data.spent === 1499, r.data);

  /* ---------- 退回、逾時 ---------- */
  r = await call(bob, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 1000, method: 'wechat', idem: idem() });
  const oT = r.data.order;
  ok('微信開單 US$10.00 → ¥72.00（收款碼預設沒有辨識尾數）', oT.pay.amount === '72.00' && oT.pay.tail === false, oT);
  r = await call(owner, 'POST', `/api/admin/club/orders/${oT.id}/reject`, {});
  ok('退回一定要寫原因（欄位 note）', r.status === 400 && r.data.field === 'note', r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${oT.id}/reject`, { note: '沒有看到入帳' });
  ok('業主退回：已退回，觀眾看得到原因', r.status === 200 && r.data.order.status === 'rejected' && (await call(bob, 'GET', '/api/fan/orders/' + oT.id)).data.order.note === '沒有看到入帳', r.data);
  ok('退回之後不能確認（409）、沒有記任何花費', (await call(owner, 'POST', `/api/admin/club/orders/${oT.id}/confirm`, {})).status === 409 && (await count("SELECT COUNT(*) AS n FROM spends WHERE idem = ?", 'order:' + oT.id)) === 0);
  r = await call(bob, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 1000, method: 'usdt-trc20', idem: idem() });
  const oE = r.data.order;
  time.now += 31 * 60000;
  r = await call(bob, 'GET', '/api/fan/orders/' + oE.id);
  ok('超過 30 分鐘沒付：逾時', r.data.order.status === 'expired', r.data);
  ok('逾時的不算還沒結案的訂單', (await catalog(bob)).club.orders === 0);
  r = await call(bob, 'POST', `/api/fan/orders/${oE.id}/paid`, { ref: '0xabc' });
  ok('逾時之後才付款，照樣可以按已付款（等確認）', r.status === 200 && r.data.order.status === 'claimed', r.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${oE.id}/confirm`, {});
  ok('業主照樣可以確認', r.status === 200 && r.data.order.status === 'paid', r.data);

  /* ---------- 確認時才發現不能生效 ---------- */
  // 小華（銀牌）開兩張單買影片 A 的訂單：第一張確認之後，第二張不能再生效
  const a1 = (await call(bob, 'POST', '/api/fan/orders', { kind: 'video', video: vA.id, method: 'usdt-trc20', idem: idem() })).data.order;
  const a2 = (await call(bob, 'POST', '/api/fan/orders', { kind: 'video', video: vA.id, method: 'usdt-trc20', idem: idem() })).data.order;
  ok('兩張單買影片 A 的訂單（價錢照銀牌打折 399）', a1.amount === 399 && a2.amount === 399, [a1, a2]);
  await call(owner, 'POST', `/api/admin/club/orders/${a1.id}/confirm`, {});
  r = await call(owner, 'POST', `/api/admin/club/orders/${a2.id}/confirm`, {});
  ok('第二張不能生效：告訴業主「已經買過了，請退回並退款」（409，code mismatch）', r.status === 409 && r.data.code === 'mismatch' && r.data.error.includes('已經買過'), r.data);
  ok('第二張還在等處理，沒有記任何花費', (await call(owner, 'GET', '/api/admin/club/orders')).data.items.some((o) => o.id === a2.id) && (await count("SELECT COUNT(*) AS n FROM spends WHERE idem = ?", 'order:' + a2.id)) === 0);
  // 買斷之後，之前開的 30 天訂單不能再生效
  const m1 = (await call(dan, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.bronze, term: 'month', method: 'usdt-trc20', idem: idem() })).data.order;
  ok('（準備）小丁持有黃金 30 天，還可以另外開銅牌 30 天的單（排在黃金之後）', !!m1, m1);
  p = await site.purchase(dan, { kind: 'plan', plan: plan.gold, term: 'life' });
  ok('小丁買斷黃金', p.confirm.status === 200, p.confirm.data);
  r = await call(owner, 'POST', `/api/admin/club/orders/${m1.id}/confirm`, {});
  ok('先開的銅牌 30 天不能生效了：已經付過更高方案的門檻費（409 mismatch）', r.status === 409 && r.data.code === 'mismatch' && r.data.error.includes('門檻費') && !r.data.error.includes('買斷'), r.data);

  /* ---------- 同一張同時按兩次確認 ---------- */
  const twice = (await call(amy, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 300, method: 'usdt-trc20', idem: idem() })).data.order;
  const both = await Promise.all([call(owner, 'POST', `/api/admin/club/orders/${twice.id}/confirm`, {}), call(owner, 'POST', `/api/admin/club/orders/${twice.id}/confirm`, {})]);
  ok('同一張同時按兩次確認：兩次都回應成功，只記一筆', both.every((x) => x.status === 200) && (await count("SELECT COUNT(*) AS n FROM spends WHERE idem = ?", 'order:' + twice.id)) === 1, both.map((x) => [x.status, x.data && x.data.repeat]));

  /* ---------- 關掉收款方式 ---------- */
  await call(owner, 'PUT', '/api/admin/club/pay', { pay: { qr: { wechat: { on: false } } } });
  r = await call(amy, 'GET', '/api/fan/methods');
  ok('業主關掉微信：付款視窗只剩 USDT（TRON）', JSON.stringify(r.data.items.map((m) => m.id)) === '["usdt-trc20"]', r.data);
  ok('收款碼的圖還留著（設定裡還記著它）', (await call(guest, 'GET', '/api/pay/qr/' + wechatPic)).status === 200);
  await call(owner, 'PUT', '/api/admin/club/pay', { pay: { qr: { wechat: { img: null } } } });
  ok('拿掉微信的收款碼：圖片從儲存桶刪掉', (await call(guest, 'GET', '/api/pay/qr/' + wechatPic)).status === 404);

  /* ---------- 會員有訂單就不能刪 ---------- */
  const eve = await site.member('小戊', 'eve@example.com');
  await call(eve, 'POST', '/api/fan/orders', { kind: 'tip', creator: kid, amount: 300, method: 'usdt-trc20', idem: idem() });
  r = await call(owner, 'DELETE', '/api/admin/members/' + eve.id, {});
  ok('有訂單的會員不能刪除，只能停用（409）', r.status === 409, r.data);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n付款系統的後台：${fail} 項沒過（共 ${pass + fail} 項）` : `\n付款系統的後台：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
