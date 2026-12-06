// 會員制度的後台檢查（業主版-FR-002）：申請與核准、方案、買與續買、升級、到期、誰能看影片、片庫清單、忠誠等級、隱私
// 業主版-FR-017：點數制作廢，買方案改成開訂單、業主確認收款才生效（付款本身的檢查在 tests/pay-api.mjs）。金額是計價貨幣的分（600 = US$6.00）
// 用法：node tests/club-api.mjs
// 不連網路、不需要鑰匙圈、不開伺服器：暫時的資料庫、模擬的 R2、可以往後撥的時鐘（tests/fixtures/club-kit.mjs）。
import { makeSite, idem } from './fixtures/club-kit.mjs';
import { DAY, DEFAULT_RULES } from '../backend/club-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const site = await makeSite();
const { call, catalog, owner, time, day } = site;
const guest = site.jar('訪客');
try {
  /* ---------- 準備：兩支影片（第 1 集有字幕），全部上架 ---------- */
  await site.upload('作品甲/作品甲_S01_E01.mp4', 'club-video-1');
  await site.upload('作品甲/作品甲_S01_E01.tc.ass', '[Script Info]\n');
  await site.upload('作品甲/作品甲_S01_E02.mp4', 'club-video-2');
  const [v1, v2] = await site.publishAll();
  const sub1 = v1.subs[0].src;
  const amy = await site.member('小甲', 'amy@example.com');
  const bob = await site.member('小乙', 'bob@example.com');
  const cara = await site.member('卡拉', 'cara@example.com');
  const dan = await site.member('小丁', 'dan@example.com');

  /* ---------- 申請成為創作者 ---------- */
  let r = await call(guest, 'POST', '/api/creator/apply', { name: '訪客' });
  ok('訪客不能申請成為創作者（401）', r.status === 401, r.status);
  r = await call(cara, 'POST', '/api/creator/apply', { name: '', about: 'x' });
  ok('申請：沒填名稱被拒（欄位 name）', r.status === 400 && r.data.field === 'name', r.data);
  r = await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道', about: '畫畫與直播', payout: 'USDT（TRC-20）錢包地址' });
  ok('申請送出', r.status === 200 && /^a[0-9a-f]{10}$/.test(r.data.id), r.data);
  r = await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  ok('同一個人同時只能有一份待審的申請（409）', r.status === 409, r.status);
  r = await call(cara, 'GET', '/api/creator/me');
  ok('還沒核准：我的申請是待審，還不是創作者', r.data.application?.status === 'pending' && r.data.creator === null, r.data);
  let club = (await catalog(cara)).club;
  // orders：還沒結案的訂單幾張（業主版-FR-017；點數不再送出）
  ok('片庫清單也帶著（業主版-FR-003）：沒有訂單、申請待審、還不是創作者', JSON.stringify(club) === JSON.stringify({ orders: 0, creator: null, application: { status: 'pending', note: '' } }), club);
  r = await call(cara, 'GET', '/api/creator/plans');
  ok('還沒核准：不能管理方案（403）', r.status === 403, r.status);
  r = await call(amy, 'GET', '/api/admin/club/apps');
  ok('一般會員看不到管理端的申請清單（401）', r.status === 401, r.status);
  r = await call(owner, 'GET', '/api/admin/club/apps');
  const app = r.data.items?.[0];
  ok('業主看得到待審的申請，含申請人的信箱與收款資料', r.data.items.length === 1 && app.email === 'cara@example.com' && app.payout.includes('USDT'), r.data);
  r = await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, { note: '歡迎' });
  const kid = r.data.creatorId;
  ok('業主核准：開通創作者', r.status === 200 && /^k[0-9a-f]{10}$/.test(kid), r.data);
  r = await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {});
  ok('同一份申請不能核准兩次（409）', r.status === 409, r.status);
  r = await call(cara, 'GET', '/api/creator/me');
  ok('核准之後：我是創作者，申請標成已核准', r.data.creator?.id === kid && r.data.application.status === 'approved', r.data);
  ok('核准之後的「我」多帶全站規則（創作者後台寫出價錢範圍與等級門檻，業主版-FR-003）', r.data.rules?.plans?.minMonth === DEFAULT_RULES.plans.minMonth && r.data.rules.loyalty.levels.length === DEFAULT_RULES.loyalty.levels.length && JSON.stringify(r.data.rules.loyalty.adjust) === JSON.stringify(DEFAULT_RULES.loyalty.adjust), r.data.rules);
  ok('還不是創作者的人問「我」：沒有規則', (await call(amy, 'GET', '/api/creator/me')).data.rules === undefined);
  club = (await catalog(cara)).club;
  ok('核准之後的片庫清單：帶著我的創作者代號與名稱，不再帶申請', club?.creator?.id === kid && club.creator.name === '卡拉的頻道' && club.creator.status === 'active' && club.application === null, club);
  // 沒通過的申請：片庫清單帶著原因；之後可以再申請一次
  const eve = await site.member('小戊', 'eve@example.com');
  await call(eve, 'POST', '/api/creator/apply', { name: '小戊的頻道' });
  const eveApp = (await call(owner, 'GET', '/api/admin/club/apps')).data.items.find((a) => a.email === 'eve@example.com');
  r = await call(owner, 'POST', `/api/admin/club/apps/${eveApp.id}/reject`, { note: '介紹請再寫清楚一點' });
  club = (await catalog(eve)).club;
  ok('業主退回申請：片庫清單帶著「沒通過」與原因', r.status === 200 && JSON.stringify(club.application) === JSON.stringify({ status: 'rejected', note: '介紹請再寫清楚一點' }) && club.creator === null, club);
  r = await call(eve, 'POST', '/api/creator/apply', { name: '小戊的頻道', about: '每週一支料理影片' });
  ok('沒通過之後可以再申請一次（片庫清單又是待審）', r.status === 200 && (await catalog(eve)).club.application.status === 'pending', r.data);

  /* ---------- 方案 ---------- */
  r = await call(cara, 'POST', '/api/creator/plans', { name: '太便宜', month: 50 });
  ok('方案：月價低於下限（100 點）被拒，欄位 month', r.status === 400 && r.data.field === 'month', r.data);
  r = await call(cara, 'POST', '/api/creator/plans', { name: '銀牌', month: 600, year: 3000 });
  ok('方案：年繳打超過 5 折被拒，欄位 year', r.status === 400 && r.data.field === 'year', r.data);
  const plan = {};
  for (const [key, name, month, year, life] of [['bronze', '銅牌', 300, 2880, 6000], ['silver', '銀牌', 600, 5760, 12000], ['gold', '黃金', 1200, 11520, 24000]]) {
    r = await call(cara, 'POST', '/api/creator/plans', { name, about: name + '的介紹', month, year, life });
    plan[key] = r.data.id;
  }
  ok('新增銅牌、銀牌、黃金：由低到高排好', r.status === 200 && JSON.stringify(r.data.items.map((p) => [p.name, p.rank])) === '[["銅牌",1],["銀牌",2],["黃金",3]]', r.data);
  await call(cara, 'POST', '/api/creator/plans', { name: '第四個', month: 100 });
  r = await call(cara, 'POST', '/api/creator/plans', { name: '第五個', month: 100 });
  const extra = r.data.items.filter((p) => p.rank > 3).map((p) => p.id);
  r = await call(cara, 'POST', '/api/creator/plans', { name: '第六個', month: 100 });
  ok('方案最多 5 個販售中的（第 6 個 409）', r.status === 409, r.status);
  for (const id of extra) await call(cara, 'PATCH', '/api/creator/plans/' + id, { status: 'retired' });
  r = await call(guest, 'GET', '/api/creators/' + kid);
  ok('公開的創作者頁：只列販售中的 3 個方案，沒有收款資料', r.status === 200 && r.data.plans.length === 3 && !r.text.includes('USDT') && r.data.me === undefined, r.data);
  r = await call(guest, 'GET', '/api/creators');
  ok('創作者清單有卡拉，沒有收款資料與會員代號', r.data.items.some((c) => c.id === kid) && !r.text.includes('USDT') && !r.text.includes(cara.id), r.data);

  /* ---------- 影片屬於誰、公開程度 ---------- */
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + v1.id, { creatorId: kid, visibility: 'plan' });
  ok('設成「某方案以上」卻沒指定方案：被拒，欄位 minPlan', r.status === 400 && r.data.field === 'minPlan', r.data);
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + v1.id, { creatorId: kid, visibility: 'plan', minPlan: plan.silver });
  ok('第 1 集：屬於卡拉，銀牌以上才看得到', r.status === 200, r.data);
  r = await call(owner, 'PATCH', '/api/admin/club/videos/' + v2.id, { creatorId: kid, visibility: 'public' });
  ok('第 2 集：屬於卡拉，公開', r.status === 200, r.data);
  r = await call(cara, 'GET', '/api/creator/videos');
  ok('卡拉的影片清單：兩支，公開程度正確', r.data.items.length === 2 && r.data.items.find((v) => v.id === v1.id)?.minPlan === plan.silver, r.data);

  const media = async (who, id) => (await call(who, 'GET', '/media/' + id, undefined, { range: 'bytes=0-' })).status;
  ok('沒有方案：影片內容 403（會員小甲）', (await media(amy, v1.id)) === 403);
  ok('沒有方案：字幕也 403', (await call(amy, 'GET', sub1)).status === 403);
  ok('訪客拿要方案的影片：401（先登入）', (await media(guest, v1.id)) === 401);
  ok('創作者本人看得到自己的影片', (await media(cara, v1.id)) === 206);
  ok('業主看得到', (await media(owner, v1.id)) === 206);
  ok('公開的影片：訪客也看得到', (await media(guest, v2.id)) === 206);
  let c = await catalog(amy);
  let e1 = c.videos.find((v) => v.id === v1.id), e2 = c.videos.find((v) => v.id === v2.id);
  ok('鎖住的影片沒有播放網址與字幕，改帶「屬於誰、要哪個方案」', !!e1 && e1.src === undefined && e1.subs === undefined && e1.creator === kid && e1.lock?.plan === plan.silver, e1);
  ok('公開的影片照常有播放網址', !!e2 && e2.src === '/media/' + v2.id && e2.lock === undefined && e2.access === 'public', e2);
  c = await catalog(guest);
  ok('訪客的片庫清單：鎖住的影片一樣沒有播放網址', c.videos.find((v) => v.id === v1.id)?.src === undefined);
  ok('片庫清單帶著創作者與方案（給畫面用，沒有收款資料）', c.creators?.some((x) => x.id === kid && x.name === '卡拉的頻道') && c.plans?.some((p) => p.id === plan.silver && p.rank === 2) && !JSON.stringify(c).includes('USDT'), { creators: c.creators, plans: c.plans });
  ok('訪客的片庫清單：club 是 null（沒有點數與身分）', c.club === null, c.club);

  /* ---------- 付款：買東西是開訂單、業主確認收款才生效（業主版-FR-017） ---------- */
  const spendOf = (orderId) => site.db.prepare('SELECT * FROM spends WHERE idem = ?').bind('order:' + orderId).first();
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.silver, term: 'month', method: 'usdt-trc20', idem: idem('a'), expect: 600 });
  ok('還沒有開任何收款方式：不能開單（400），什麼都沒寫', r.status === 400 && r.data.field === 'method' && (await call(amy, 'GET', '/api/fan/subs')).data.items.length === 0 && (await call(amy, 'GET', '/api/fan/orders')).data.items.length === 0, r.data);
  await site.enablePay();

  /* ---------- 買、續買、升級 ---------- */
  r = await call(amy, 'GET', `/api/fan/quote?plan=${plan.silver}&term=month`);
  ok('問價：銀牌一個月 600（US$6.00），30 天', r.data.price === 600 && Date.parse(r.data.schedule[0].end) - Date.parse(r.data.schedule[0].start) === 30 * DAY, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.silver, term: 'month', method: 'usdt-trc20', idem: idem('b'), expect: 999 });
  ok('畫面上的價錢和現在的不一樣：不開單，409（code price，帶著現在的價錢）', r.status === 409 && r.data.code === 'price' && r.data.price === 600, r.data);
  const b1 = idem('b');
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.silver, term: 'month', method: 'usdt-trc20', idem: b1, expect: 600 });
  const o1 = r.data.order;
  ok('開單：銀牌一個月 600，待付款；還沒確認收款前看不到', r.status === 200 && o1.amount === 600 && o1.status === 'open' && (await media(amy, v1.id)) === 403, r.data);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.silver, term: 'month', method: 'usdt-trc20', idem: b1, expect: 600 });
  ok('同一筆送兩次只開一張', r.status === 200 && r.data.repeat === true && r.data.order.id === o1.id, r.data);
  await call(amy, 'POST', `/api/fan/orders/${o1.id}/paid`, { ref: 'tx1' });
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, {});
  let s1 = await spendOf(o1.id);
  ok('業主確認收款：記一筆 600，抽成 120、創作者實收 480', r.status === 200 && s1.points === 600 && s1.commission === 120 && s1.net === 480, s1);
  r = await call(owner, 'POST', `/api/admin/club/orders/${o1.id}/confirm`, {});
  ok('同一張確認兩次只記一次', r.status === 200 && r.data.repeat === true && (await site.db.prepare("SELECT COUNT(*) AS n FROM spends WHERE member_id = ?").bind(amy.id).first()).n === 1, r.data);
  ok('買了之後：要銀牌的影片與字幕看得到', (await media(amy, v1.id)) === 206 && (await call(amy, 'GET', sub1)).status === 200);
  c = await catalog(amy);
  ok('買了之後：片庫清單有播放網址與字幕，沒有鎖', c.videos.find((v) => v.id === v1.id)?.src === '/media/' + v1.id && !!c.videos.find((v) => v.id === v1.id)?.subs && c.videos.find((v) => v.id === v1.id)?.lock === undefined);
  let p = await site.purchase(amy, { kind: 'plan', plan: plan.silver, term: 'month', expect: 600 });
  const s2 = p.confirm.data.effect?.schedule?.[0];
  ok('續買：接在後面（第 30 到 60 天）', p.confirm.status === 200 && s2 && s2.start === new Date(day(30)).toISOString() && s2.end === new Date(day(60)).toISOString(), p.confirm.data);
  r = await call(cara, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.silver, term: 'month', method: 'usdt-trc20', idem: idem('b') });
  ok('創作者不能買自己的方案（409）', r.status === 409, r.data);

  time.now = day(10);
  r = await call(amy, 'POST', '/api/fan/orders', { kind: 'plan', plan: plan.gold, term: 'month', method: 'usdt-trc20', idem: idem('b') });
  ok('銀牌還在用時直接買黃金一個月：409，要走升級（帶著要補多少）', r.status === 409 && r.data.code === 'upgrade' && r.data.upgrade === 1000, r.data);
  r = await call(amy, 'GET', `/api/fan/quote?plan=${plan.gold}&term=upgrade`);
  ok('升級問價：連同續買的那一段一起換成黃金，補 1,000（剩 20 天＋30 天）', r.data.price === 1000 && r.data.schedule.length === 2 && r.data.schedule[1].end === new Date(day(60)).toISOString(), r.data);
  p = await site.purchase(amy, { kind: 'plan', plan: plan.gold, term: 'upgrade', expect: 1000 });
  ok('升級：補 1,000，確認收款後生效', p.confirm.status === 200 && (await spendOf(p.order.id)).points === 1000, p.confirm.data);
  r = await call(amy, 'GET', '/api/fan/subs');
  const h = r.data.items[0];
  ok('我持有的方案：現在是黃金，第 60 天到期；銀牌不見了（截斷、取消）', r.data.items.length === 1 && h.now?.plan === plan.gold && h.later.length === 1 && h.later[0].end === new Date(day(60)).toISOString() && !JSON.stringify(r.data).includes(plan.silver), r.data);

  // 小乙買銅牌：有兩個人分別持有銅牌與黃金時，這兩個方案的高低不能對調
  p = await site.purchase(bob, { kind: 'plan', plan: plan.bronze, term: 'month', expect: 300 });
  ok('小乙買銅牌一個月', p.confirm.status === 200, p.confirm.data);
  ok('銅牌看不到銀牌以上的影片（403）', (await media(bob, v1.id)) === 403);
  r = await call(cara, 'PUT', '/api/creator/plans/order', { ids: [plan.gold, plan.silver, plan.bronze, ...extra] });
  ok('有人正在持有的銅牌與黃金不能對調高低（409）', r.status === 409, r.data);
  r = await call(cara, 'PUT', '/api/creator/plans/order', { ids: [plan.bronze, plan.silver, ...extra, plan.gold] });
  ok('沒有人持有的方案可以換位置（停售的兩個排到黃金下面）', r.status === 200 && r.data.items.find((p) => p.id === plan.gold).rank === 5, r.data);
  ok('換位置之後：黃金照樣看得到銀牌以上的影片', (await media(amy, v1.id)) === 206);

  /* ---------- 訂單紀錄（取代原本的點數帳本） ---------- */
  r = await call(amy, 'GET', '/api/fan/orders');
  const items = r.data.items;
  ok('我的訂單：三張都已生效（600、600、1,000），新的在前', items.length === 3 && items.every((x) => x.status === 'paid') && JSON.stringify(items.map((x) => x.amount)) === '[1000,600,600]', items.map((x) => [x.status, x.amount]));
  ok('訂單帶著是哪位創作者的方案', items.every((x) => x.creator.id === kid && x.creator.name === '卡拉的頻道'), items.map((x) => x.creator));
  ok('片庫清單：沒有還沒結案的訂單', (await catalog(amy)).club?.orders === 0, (await catalog(amy)).club);
  const p1 = (await call(amy, 'GET', '/api/fan/orders?limit=2')).data;
  const p2 = (await call(amy, 'GET', `/api/fan/orders?limit=2&cursor=${encodeURIComponent(p1.next)}`)).data;
  ok('訂單分頁：一頁 2 張，第二頁接著拿，不重複、不漏，最後一頁沒有下一頁', p1.items.length === 2 && p2.items.length === 1 && p2.next === null && JSON.stringify([...p1.items, ...p2.items].map((x) => x.id)) === JSON.stringify(items.map((x) => x.id)), { p1: p1.items.map((x) => x.id), p2: p2.items.map((x) => x.id), next: p2.next });

  /* ---------- 創作者看得到的：支持者與收入 ---------- */
  r = await call(cara, 'GET', '/api/creator/fans');
  ok('支持者名單：有小甲與小乙的暱稱、方案、等級、花了多少；沒有信箱', r.data.items.length === 2 && r.data.items[0].name === '小甲' && r.data.items[0].spent === 2200 && r.data.items.find((x) => x.name === '小乙')?.plan === '銅牌' && !r.text.includes('@') && !r.text.includes(amy.id), r.data);
  r = await call(cara, 'GET', '/api/creator/earnings');
  ok('收入：總共 2,500（US$25.00），抽成 500（20%），實收 2,000，都還沒結算', r.data.points === 2500 && r.data.commission === 500 && r.data.net === 2000 && r.data.unsettled === 2000, r.data);
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { commissionBp: 1000 });
  p = await site.purchase(bob, { kind: 'plan', plan: plan.bronze, term: 'month', expect: 300 });
  const s3 = await spendOf(p.order.id);
  ok('業主把卡拉的抽成改成 10%：之後的花費照新的比例（300 → 抽成 30、實收 270）', s3.commission === 30 && s3.net === 270, s3);

  /* ---------- 到期 ---------- */
  time.now = day(60) - 1;
  ok('到期前一刻：還看得到', (await media(amy, v1.id)) === 206);
  time.now = day(60);
  ok('到期的下一刻就看不到（403）', (await media(amy, v1.id)) === 403);
  ok('到期之後：片庫清單又鎖起來', (await catalog(amy)).videos.find((v) => v.id === v1.id)?.src === undefined);

  /* ---------- 忠誠分數與等級 ---------- */
  r = await call(amy, 'GET', `/api/fan/creators/${kid}/level`);
  ok('忠誠分數：花了 2,200（每 0.01 元 1 分）、訂了 2 個月 → 2,400 分，第 4 級；到期了徽章變灰', r.data.spent === 2200 && r.data.months === 2 && r.data.score === 2400 && r.data.level === 4 && r.data.next === 3000 && r.data.need === 600 && r.data.grey === true, r.data);
  r = await call(cara, 'PUT', '/api/creator/levels', { levels: DEFAULT_RULES.loyalty.levels.map((n) => n * 3) });
  ok('門檻調到超過範圍（3 倍）被拒，欄位 levels', r.status === 400 && r.data.field === 'levels', r.data);
  r = await call(cara, 'PUT', '/api/creator/levels', { levels: DEFAULT_RULES.loyalty.levels.map((n) => n * 2), names: ['新手', '常客', '熟客', '鐵粉', '老朋友', '親衛隊', '元老', '傳說', '神話', '殿堂'] });
  ok('門檻調成 2 倍、取了等級名稱', r.status === 200 && r.data.creator.levelNames?.[3] === '鐵粉', r.data);
  r = await call(amy, 'GET', `/api/fan/creators/${kid}/level`);
  ok('門檻調高之後不掉級：還是第 4 級，名稱是「鐵粉」', r.data.level === 4 && r.data.name === '鐵粉', r.data);
  r = await call(amy, 'PUT', `/api/fan/creators/${kid}/badge`, { hidden: true });
  ok('觀眾可以把自己的徽章藏起來', r.status === 200 && (await call(amy, 'GET', `/api/fan/creators/${kid}/level`)).data.hidden === true);

  /* ---------- 追蹤 ---------- */
  r = await call(amy, 'PUT', `/api/fan/creators/${kid}/follow`, {});
  ok('免費追蹤', r.status === 200 && (await call(amy, 'GET', '/api/creators/' + kid)).data.me.following === true);
  r = await call(amy, 'DELETE', `/api/fan/creators/${kid}/follow`, {});
  ok('取消追蹤', r.status === 200 && (await call(amy, 'GET', '/api/creators/' + kid)).data.me.following === false);

  /* ---------- 停權 ---------- */
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'suspended' });
  ok('創作者被停權：公開頁 404、公開的影片也看不到、片庫清單不列', (await call(guest, 'GET', '/api/creators/' + kid)).status === 404 && (await media(guest, v2.id)) === 404 && !(await catalog(guest)).videos.some((v) => v.id === v2.id));
  ok('被停權的創作者不能改方案（403）', (await call(cara, 'POST', '/api/creator/plans', { name: '新的', month: 100 })).status === 403);
  await call(owner, 'PATCH', `/api/admin/club/creators/${kid}`, { status: 'active' });
  ok('恢復之後：公開的影片又看得到', (await media(guest, v2.id)) === 206);

  /* ---------- 刪除會員 ---------- */
  r = await call(owner, 'DELETE', '/api/admin/members/' + amy.id, {});
  ok('有訂單或消費紀錄的會員不能刪除（409），只能停用', r.status === 409, r.status);
  r = await call(owner, 'DELETE', '/api/admin/members/' + dan.id, {});
  ok('沒有任何紀錄的會員照常可以刪除', r.status === 200, r.status);

  /* ---------- 業主查訂單與全站規則 ---------- */
  r = await call(owner, 'GET', `/api/admin/club/orders?status=paid&member=${amy.id}`);
  ok('業主查小甲已生效的訂單：3 張，記著是業主確認的', r.data.items.length === 3 && r.data.items.every((x) => x.decidedBy === 'admin' && x.member.id === amy.id), r.data.items.map((x) => [x.status, x.decidedBy]));
  r = await call(owner, 'GET', '/api/admin/club/rules');
  ok('全站規則：沒改過是預設值', JSON.stringify(r.data.rules) === JSON.stringify(DEFAULT_RULES), r.data);
  r = await call(owner, 'PUT', '/api/admin/club/rules', { rules: { ...DEFAULT_RULES, loyalty: { ...DEFAULT_RULES.loyalty, monthPoints: 0 } } });
  ok('業主把每月分數改成 0（分數會變少）', r.status === 200 && r.data.rules.loyalty.monthPoints === 0, r.data);
  r = await call(amy, 'GET', `/api/fan/creators/${kid}/level`);
  ok('改了全站規則（分數變少）也不掉級：小甲還是第 4 級', r.data.level === 4 && r.data.score === 2200, r.data);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n會員制度的後台：${fail} 項沒過（共 ${pass + fail} 項）` : `\n會員制度的後台：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
