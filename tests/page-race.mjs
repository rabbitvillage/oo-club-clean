// 版面：同時送出的時候（業主版-FR-013 查核點 1；查核點 5 多了放棄草稿、把舊的版本放回草稿；查核點 6 多了業主的鎖住、退回預設版面）。
// 好幾個分頁同時存、同時發佈、存和發佈撞在一起、發佈的同時被業主鎖住、放棄和存撞在一起、放回舊版本和發佈撞在一起，
// 都只有一個算數，其他的被擋下來，不會互相蓋掉，也不會讓後台出錯
// 用法：node tests/page-race.mjs
// 不連網路、不需要鑰匙圈、不開伺服器（tests/fixtures/club-kit.mjs）。
// 資料庫每一句故意晚幾毫秒才回應（latency），像正式站隔著網路的 D1：同時送出的幾筆，讀與寫之間才真的會被別人插進來
import { makeSite } from './fixtures/club-kit.mjs';
import { defaultPage } from '../backend/page-rules.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const site = await makeSite({ latency: 4 });
const { call, owner } = site;
const guest = site.jar('訪客');
try {
  const cara = await site.member('卡拉', 'cara@example.com');
  await call(cara, 'POST', '/api/creator/apply', { name: '卡拉的頻道' });
  const app = (await call(owner, 'GET', '/api/admin/club/apps')).data.items[0];
  const cid = (await call(owner, 'POST', `/api/admin/club/apps/${app.id}/approve`, {})).data.creatorId;
  const editor = async () => (await call(cara, 'GET', '/api/creator/page')).data;
  const tagged = (t) => ({ ...defaultPage(), head: { tagline: t } });
  const codes = (list) => list.map((r) => `${r.status}${r.data && r.data.code ? ':' + r.data.code : ''}`);
  const versions = async () => (await site.db.prepare('SELECT COUNT(*) AS n FROM creator_page_versions WHERE creator_id = ?').bind(cid).first()).n;

  // 12 個分頁拿同一個序號同時存
  let e = await editor();
  let res = await Promise.all(Array.from({ length: 12 }, (_, i) => call(cara, 'PUT', '/api/creator/page/draft', { page: tagged(`第 ${i} 個分頁`), seq: e.seq })));
  const won = res.findIndex((r) => r.status === 200);
  ok('12 個分頁同時存同一個序號：只有 1 個存進去，其餘是 409（別的地方改過），沒有後台出錯', res.filter((r) => r.status === 200).length === 1 && res.every((r) => r.status === 200 || (r.status === 409 && r.data.code === 'stale')), codes(res));
  let after = await editor();
  ok('序號只加 1，草稿就是存進去的那一份', after.seq === e.seq + 1 && after.page.head.tagline === `第 ${won} 個分頁`, { seq: after.seq, tagline: after.page.head.tagline, won });
  ok('被擋下來的每一個都拿到現在的序號，可以選「載入最新的」', res.filter((r) => r.status === 409).every((r) => Number.isInteger(r.data.seq) && r.data.seq >= e.seq), res.filter((r) => r.status === 409).map((r) => r.data.seq));

  // 同一個序號同時發佈 6 次
  res = await Promise.all(Array.from({ length: 6 }, () => call(cara, 'POST', '/api/creator/page/publish', { seq: after.seq })));
  ok('同時按 6 次發佈：只發佈 1 次，其餘是 409（已經不是那一份，或沒有東西可以發佈）', res.filter((r) => r.status === 200).length === 1 && res.every((r) => r.status === 200 || (r.status === 409 && ['stale', 'nothing'].includes(r.data.code))), codes(res));
  after = await editor();
  ok('版本只加 1、只留下 1 個版本的備份', after.version === 1 && (await versions()) === 1, { version: after.version, versions: await versions() });
  ok('觀眾看到的就是發佈的那一份', (await call(guest, 'GET', '/api/creators/' + cid)).data.creator.tagline === `第 ${won} 個分頁`);

  // 存草稿和發佈同時送（同一個序號）：只有一個成功
  const s = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('準備發佈的'), seq: after.seq })).data.seq;
  res = await Promise.all([
    call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('同時又改了一次'), seq: s }),
    call(cara, 'POST', '/api/creator/page/publish', { seq: s }),
  ]);
  after = await editor();
  const live = (await call(guest, 'GET', '/api/creators/' + cid)).data.creator.tagline;
  ok('存草稿和發佈同時送：只有一個成功，另一個 409', res.filter((r) => r.status === 200).length === 1 && res.some((r) => r.status === 409), codes(res));
  ok('結果說得通：發佈成功 → 觀眾看到「準備發佈的」、沒有草稿；存成功 → 觀眾看到的沒變、草稿是新改的', res[1].status === 200
    ? live === '準備發佈的' && after.hasDraft === false && after.version === 2
    : live === `第 ${won} 個分頁` && after.hasDraft && after.page.head.tagline === '同時又改了一次' && after.version === 1, { codes: codes(res), live, hasDraft: after.hasDraft, version: after.version });

  // 發佈的同時被業主鎖住（鎖住的網址在查核點 6；這裡直接改資料庫）。跑幾輪，兩種先後都可能發生
  let published = 0, blocked = 0, wrong = [];
  for (let i = 0; i < 8; i++) {
    await site.db.prepare("UPDATE creator_pages SET locked = 0, lock_note = '' WHERE creator_id = ?").bind(cid).run();
    const before = await editor();
    const sv = await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('第 ' + i + ' 輪'), seq: before.seq, force: true });
    const [p] = await Promise.all([
      call(cara, 'POST', '/api/creator/page/publish', { seq: sv.data.seq }),
      site.db.prepare("UPDATE creator_pages SET locked = 1, lock_note = '先停一下', draft_seq = draft_seq + 1 WHERE creator_id = ?").bind(cid).run(),
    ]);
    const now = await editor();
    const shown = (await call(guest, 'GET', '/api/creators/' + cid)).data.creator.tagline;
    if (p.status === 200) { published++; if (now.version !== before.version + 1 || shown !== '第 ' + i + ' 輪') wrong.push({ i, why: '說發佈了但版本或內容不對', version: [before.version, now.version], shown }); }
    else if (p.status === 423 || p.status === 409) { blocked++; if (now.version !== before.version || shown === '第 ' + i + ' 輪') wrong.push({ i, why: '說沒發佈但其實發佈了', status: p.status, version: [before.version, now.version], shown }); }
    else wrong.push({ i, why: '後台出錯', status: p.status, data: p.data });
    if (!now.locked) wrong.push({ i, why: '鎖沒有留下來' });
  }
  ok('發佈的同時被業主鎖住（8 輪）：要嘛發佈成功，要嘛被擋下來（423 或 409）；說的和實際的一致，鎖都留著', wrong.length === 0 && published + blocked === 8, { published, blocked, wrong });

  /* ---------- 查核點 5：放棄草稿、把舊的版本放回草稿 ---------- */
  await site.db.prepare("UPDATE creator_pages SET locked = 0, lock_note = '' WHERE creator_id = ?").bind(cid).run();
  // 放棄草稿和存草稿同時送（同一個序號）：只有一個成功
  let odd = [], dropped = 0, kept = 0;
  for (let i = 0; i < 8; i++) {
    const b4 = await editor();
    const s0 = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('要被放棄的 ' + i), seq: b4.seq, force: true })).data.seq;
    res = await Promise.all([
      call(cara, 'DELETE', '/api/creator/page/draft', { seq: s0 }),
      call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('同時又存了 ' + i), seq: s0 }),
    ]);
    const now = await editor();
    if (res.filter((r) => r.status === 200).length !== 1 || !res.some((r) => r.status === 409 && r.data.code === 'stale')) odd.push({ i, why: '不是剛好一個成功、一個 409', codes: codes(res) });
    else if (res[0].status === 200) { dropped++; if (now.hasDraft) odd.push({ i, why: '說放棄了但草稿還在' }); }
    else { kept++; if (!(now.hasDraft && now.page.head.tagline === '同時又存了 ' + i)) odd.push({ i, why: '說存了但草稿不是新存的', hasDraft: now.hasDraft }); }
    if (now.seq !== s0 + 1) odd.push({ i, why: '序號沒有剛好加 1', seq: [s0, now.seq] });
    if (now.version !== b4.version) odd.push({ i, why: '觀眾看到的那一版被動到了', version: [b4.version, now.version] });
  }
  ok('放棄草稿和存草稿同時送（8 輪）：每一輪只有一個成功、另一個 409；放棄成功就沒有草稿，存成功草稿就是新存的；序號只加 1，觀眾看到的那一版沒有被動到', odd.length === 0 && dropped + kept === 8, { dropped, kept, odd });
  // 把舊的版本放回草稿，和發佈同時送（同一個序號）：只有一個成功
  odd = [];
  let restored = 0, shipped = 0;
  for (let i = 0; i < 8; i++) {
    const b4 = await editor();
    const s0 = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('要發佈的 ' + i), seq: b4.seq, force: true })).data.seq;
    const old = b4.versions.find((v) => !v.live) || b4.versions[0];
    res = await Promise.all([
      call(cara, 'POST', '/api/creator/page/restore', { version: old.version, seq: s0 }),
      call(cara, 'POST', '/api/creator/page/publish', { seq: s0 }),
    ]);
    const now = await editor();
    const shown = (await call(guest, 'GET', '/api/creators/' + cid)).data.creator.tagline;
    if (res.filter((r) => r.status === 200).length !== 1 || !res.some((r) => r.status === 409)) odd.push({ i, why: '不是剛好一個成功、一個 409', codes: codes(res) });
    else if (res[1].status === 200) { shipped++; if (now.version !== b4.version + 1 || shown !== '要發佈的 ' + i || now.hasDraft) odd.push({ i, why: '說發佈了但版本、內容或草稿不對', version: [b4.version, now.version], shown, hasDraft: now.hasDraft }); }
    else { restored++; if (now.version !== b4.version || shown === '要發佈的 ' + i || !now.hasDraft) odd.push({ i, why: '說放回去了但其實發佈了，或沒有草稿', version: [b4.version, now.version], shown, hasDraft: now.hasDraft }); }
    if (now.seq !== s0 + 1) odd.push({ i, why: '序號沒有剛好加 1', seq: [s0, now.seq] });
  }
  ok('把舊的版本放回草稿和發佈同時送（8 輪）：每一輪只有一個成功、另一個 409；發佈成功觀眾就看到新的，放回成功觀眾看到的不變；序號只加 1', odd.length === 0 && restored + shipped === 8, { restored, shipped, odd });
  // 同一個序號同時放棄 6 次：只算一次，其他的不是錯誤就是 409，後台不會出錯
  const b5 = await editor();
  const s5 = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('連按放棄'), seq: b5.seq, force: true })).data.seq;
  res = await Promise.all(Array.from({ length: 6 }, () => call(cara, 'DELETE', '/api/creator/page/draft', { seq: s5 })));
  after = await editor();
  ok('同時按 6 次放棄：草稿沒了、序號只加 1；每一次不是成功就是 409，沒有後台出錯', after.hasDraft === false && after.seq === s5 + 1 && res.every((r) => r.status === 200 || r.status === 409) && res.some((r) => r.status === 200), codes(res));

  /* ---------- 查核點 6：業主的網址（鎖住、退回預設版面）和創作者的發佈撞在一起 ---------- */
  const lockApi = (locked, note) => call(owner, 'PUT', `/api/admin/club/creators/${cid}/page/lock`, { locked, note });
  const adminPg = async () => (await call(owner, 'GET', `/api/admin/club/creators/${cid}/page`)).data;
  // 發佈的同時業主按「鎖住編輯」（真的網址；它不會動草稿的序號，擋得住靠的是資料庫的 page_open 條件）
  odd = [];
  let went = 0, stopped = 0;
  for (let i = 0; i < 8; i++) {
    await lockApi(false);
    const b4 = await editor();
    const s0 = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('鎖住那一刻 ' + i), seq: b4.seq, force: true })).data.seq;
    const [p, l] = await Promise.all([call(cara, 'POST', '/api/creator/page/publish', { seq: s0 }), lockApi(true, '先停一下 ' + i)]);
    const now = await editor();
    const shown = (await call(guest, 'GET', '/api/creators/' + cid)).data.creator.tagline;
    if (l.status !== 200 || !now.locked || now.lockNote !== '先停一下 ' + i) odd.push({ i, why: '鎖沒有留下來，或說明不對', lock: l.status, locked: now.locked, note: now.lockNote });
    if (p.status === 200) { went++; if (now.version !== b4.version + 1 || shown !== '鎖住那一刻 ' + i) odd.push({ i, why: '說發佈了但版本或內容不對', version: [b4.version, now.version], shown }); }
    else if (p.status === 423 && p.data.code === 'locked') { stopped++; if (now.version !== b4.version || shown === '鎖住那一刻 ' + i || !now.hasDraft) odd.push({ i, why: '說被鎖住了但其實發佈了，或草稿不見了', version: [b4.version, now.version], shown, hasDraft: now.hasDraft }); }
    else odd.push({ i, why: '不是發佈成功也不是被鎖住擋下', status: p.status, data: p.data });
  }
  ok('發佈的同時業主按「鎖住編輯」（8 輪）：要嘛先發佈出去，要嘛被擋下來（423）、草稿留著；說的和實際的一致，鎖與說明都留著', odd.length === 0 && went + stopped === 8, { went, stopped, odd });
  // 發佈的同時業主按「退回預設版面」：不管誰先，最後觀眾看到的一定是原本固定的排法（不會退回之後又冒出剛發佈的那一份）
  await lockApi(false);
  odd = [];
  let lost = 0, late = 0;
  for (let i = 0; i < 8; i++) {
    const b4 = await editor();
    const s0 = (await call(cara, 'PUT', '/api/creator/page/draft', { page: tagged('退回那一刻 ' + i), seq: b4.seq, force: true })).data.seq;
    const [p, x] = await Promise.all([call(cara, 'POST', '/api/creator/page/publish', { seq: s0 }), call(owner, 'POST', `/api/admin/club/creators/${cid}/page/reset`, { note: '退回 ' + i })]);
    const now = await editor(), ad = await adminPg(), pub = (await call(guest, 'GET', '/api/creators/' + cid)).data;
    if (x.status !== 200) odd.push({ i, why: '退回沒有成功', status: x.status, data: x.data });
    if (p.status === 200) lost++; else if (p.status === 409) late++; else odd.push({ i, why: '發佈不是成功也不是 409', status: p.status, data: p.data });
    if (now.version !== b4.version + (p.status === 200 ? 1 : 0)) odd.push({ i, why: '版本的數字和「有沒有發佈出去」對不上', version: [b4.version, now.version], publish: p.status });
    if (pub.page !== undefined || pub.creator.tagline !== '' || ad.live !== false || now.liveAt !== null || now.hasDraft) odd.push({ i, why: '退回之後觀眾還看得到自訂的版面，或草稿還在', page: !!pub.page, tagline: pub.creator.tagline, live: ad.live, hasDraft: now.hasDraft });
    if (now.lockNote !== '退回 ' + i || now.locked) odd.push({ i, why: '業主的說明不對，或多鎖了', note: now.lockNote, locked: now.locked });
  }
  ok('發佈的同時業主按「退回預設版面」（8 輪）：不管誰先，最後觀眾看到的都是原本的排法、沒有草稿、說明留著；版本的數字和有沒有發佈出去對得上，沒有後台出錯', odd.length === 0 && lost + late === 8, { lost, late, odd });
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await site.close();
}
console.log(fail ? `\n版面同時送出：${fail} 項沒過（共 ${pass + fail} 項）` : `\n版面同時送出：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
