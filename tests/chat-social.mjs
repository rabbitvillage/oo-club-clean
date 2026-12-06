// 直播聊天室的社群互動檢查（業主版-FR-018）：訊息的心情反應（最多三種、合在一起送）、回覆的引用、GIF、飄 emoji、
// 業主關掉的功能聊天室不收、刪掉一則時反應與引用一起拿掉、換一場就清掉
// 用法：node tests/chat-social.mjs      （不用開任何伺服器；不連網；不會動到任何資料庫）
// 聊天室用 miniflare（和 Cloudflare 上同一個執行環境）開起來，身分直接放在標頭裡（等於正式站入口驗證完之後的那一步，見 tests/chat-api.mjs）。
import { startChat } from '../tools/chat-local.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const { mf } = await startChat();

// 一個人連進某一間聊天室。回傳 { got 收到的每一則, send 送任意內容, of(t) 某一種的全部, last(t) 某一種的最後一則, close }
async function join_(room, who, session = 's1') {
  const res = await mf.dispatchFetch(`http://chat/${room}`, { headers: { Upgrade: 'websocket', 'x-oo-who': encodeURIComponent(JSON.stringify(who)), 'x-oo-session': session } });
  if (res.status !== 101) return { status: res.status };
  const ws = res.webSocket, got = [];
  ws.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { got.push(e.data); } });
  ws.accept();
  await wait(150);
  const of = (t) => got.filter((x) => x && x.t === t);
  return { got, ws, send: (data) => ws.send(JSON.stringify(data)), of, last: (t) => of(t).at(-1), close: () => ws.close(1000, 'bye') };
}
const FX = { rx: true, gif: true, burst: true };
const A = { id: 'm00000000a1', name: '小甲', role: 'host', post: true, mod: false, fx: FX };
const B = { id: 'm00000000b2', name: '阿明', role: 'member', post: true, mod: false, fx: FX };
const C = { id: 'm00000000c3', name: '小丙', role: 'member', post: true, mod: false, fx: FX };
const BOSS = { id: 'admin', name: '管理員', role: 'admin', post: true, mod: true, fx: FX };
const GUEST = { id: '', name: '', role: 'guest', post: false, mod: false, fx: FX };
const GIF = { id: 'g0123456789', src: '/api/gif/f/g0123456789.gif', w: 220, h: 124, from: 'site', title: '開心' };

try {
  const a = await join_('r1', A), b = await join_('r1', B), g = await join_('r1', GUEST);
  ok('剛連上：告訴你業主開著哪幾樣（反應、GIF、飄 emoji），訪客也知道（看得到大家的反應）', a.got[0].you.fx.rx && a.got[0].you.fx.gif && a.got[0].you.fx.burst && g.got[0].you.fx.rx && !g.got[0].you.post, [a.got[0].you, g.got[0].you]);

  /* ---------- GIF ---------- */
  a.send({ t: 'say', text: '', gif: GIF }); await wait(250);
  const mg = b.last('msg');
  ok('只有 GIF 的訊息：每個人都收到 GIF（文字空著）', mg && mg.m.gif && mg.m.gif.id === GIF.id && mg.m.text === '' && g.last('msg')?.m.gif, mg);
  await wait(2000);
  b.send({ t: 'say', text: '看這個', gif: { ...GIF, src: 'https://evil.example/x.gif', from: 'klipy' } }); await wait(200);
  ok('別的網站的 GIF：被擋下（err gif），別人沒收到', b.last('err')?.why === 'gif' && a.last('msg').m.id === mg.m.id, b.last('err'));

  /* ---------- 回覆 ---------- */
  b.send({ t: 'say', text: '小甲你好', re: mg.m.id }); await wait(250);
  const mr = a.last('msg');
  ok('回覆一則：帶著那一則的引用（名字與內容；只有 GIF 的寫 GIF）', mr.m.re && mr.m.re.id === mg.m.id && mr.m.re.name === '小甲' && mr.m.re.text === 'GIF' && mr.m.text === '小甲你好', mr.m);
  await wait(2000);
  b.send({ t: 'say', text: '回一則不存在的', re: 99999 }); await wait(200);
  ok('回覆不存在的一則：被擋下（err re）', b.last('err')?.why === 're', b.last('err'));

  /* ---------- 心情反應 ---------- */
  const id = mr.m.id;
  a.send({ t: 'react', id, emoji: '😂', on: true });
  b.send({ t: 'react', id, emoji: '😂', on: true });
  b.send({ t: 'react', id, emoji: '🔥', on: true });
  await wait(150);
  ok('反應不是馬上一個一個送：先合起來（0.4 秒內還沒送出）', !g.last('rx'), g.got.map((x) => x.t));
  await wait(500);
  const gr = g.last('rx'), ar = a.last('rx'), br = b.last('rx');
  ok('合起來送給每一個人：😂 兩個、🔥 一個（照先按的排）', gr && JSON.stringify(gr.list) === JSON.stringify([{ id, counts: [['😂', 2], ['🔥', 1]] }]), gr);
  ok('按的人多帶他自己按著的（小甲 😂、阿明 😂 🔥）；訪客沒有', ar.list[0].mine.join() === '😂' && br.list[0].mine.join() === '😂,🔥' && !('mine' in gr.list[0]), [ar, br]);
  b.send({ t: 'react', id, emoji: '👍', on: true });
  b.send({ t: 'react', id, emoji: '❤️', on: true }); await wait(600);
  ok('同一則最多三種：第四種被擋下（err max），並把現在的樣子給他（畫面上先加的拿掉）', b.of('err').some((e) => e.why === 'max' && e.id === id) && b.of('rx').some((x) => x.list[0].mine.join() === '😂,🔥,👍'), b.got.slice(-4));
  b.send({ t: 'react', id, emoji: '🔥', on: false }); await wait(600);
  ok('拿掉一個反應：大家看到 🔥 沒有了', JSON.stringify(g.last('rx').list[0].counts) === JSON.stringify([['😂', 2], ['👍', 1]]), g.last('rx'));
  b.send({ t: 'react', id, emoji: 'abc', on: true }); b.send({ t: 'react', id: 'x', emoji: '😂', on: true }); await wait(600);
  ok('清單以外的表情、看不懂的代號：不理會', JSON.stringify(g.last('rx').list[0].counts) === JSON.stringify([['😂', 2], ['👍', 1]]), g.last('rx'));
  g.send({ t: 'react', id, emoji: '😂', on: true }); await wait(200);
  ok('訪客按反應：被擋下（err guest）', g.last('err')?.why === 'guest', g.last('err'));
  a.send({ t: 'react', id: 99999, emoji: '😂', on: true }); await wait(200);
  ok('對不存在的一則按：被擋下（err missing）', a.last('err')?.why === 'missing', a.last('err'));
  // 一直按：桶子用完就擋（連按 8 下沒關係，再按就擋）
  for (let i = 0; i < 12; i++) a.send({ t: 'react', id, emoji: '😮', on: i % 2 === 0 });
  await wait(600);
  ok('一直按同一則：連按的前幾下收，後面的被擋下（err fast）', a.of('err').some((e) => e.why === 'fast'), a.of('err').map((e) => e.why));
  const late = await join_('r1', C);
  ok('後來才進來的人：訊息帶著反應的人數；他自己按過的是空的', late.got[0].list.find((m) => m.id === id)?.rx?.some(([e, n]) => e === '😂' && n === 2) && Object.keys(late.got[0].mine).length === 0, late.got[0].list.find((m) => m.id === id));
  const back = await join_('r1', B);
  ok('同一位會員再開一個分頁：知道自己按過哪些', (back.got[0].mine[id] || []).join() === '😂,👍', back.got[0].mine);

  /* ---------- 飄 emoji ---------- */
  for (let i = 0; i < 3; i++) a.send({ t: 'burst', emoji: '❤️' });
  b.send({ t: 'burst', emoji: '🔥' });
  await wait(700);
  ok('飄 emoji：合起來送；別人看到小甲的 3 個 ❤️ 和阿明的 1 個 🔥', JSON.stringify(g.last('burst')?.list) === JSON.stringify([['❤️', 3], ['🔥', 1]]), g.last('burst'));
  ok('自己飄的不再送回給自己（畫面上已經飄過了）', JSON.stringify(a.last('burst')?.list) === JSON.stringify([['🔥', 1]]) && JSON.stringify(b.last('burst')?.list) === JSON.stringify([['❤️', 3]]), [a.last('burst'), b.last('burst')]);
  const before = g.of('burst').length;
  g.send({ t: 'burst', emoji: '❤️' }); a.send({ t: 'burst', emoji: 'abc' }); await wait(600);
  ok('訪客飄的、清單以外的表情：不理會', g.of('burst').length === before && (b.last('burst').list || []).every(([e]) => e !== 'abc'), g.of('burst').length);
  for (let i = 0; i < 30; i++) b.send({ t: 'burst', emoji: '🎉' });
  await wait(700);
  const many = (a.last('burst').list.find(([e]) => e === '🎉') || [])[1];
  ok('一直按：最多連飄 10 個，後面的不收', many === 10, a.last('burst'));

  /* ---------- 刪掉一則：反應與引用一起拿掉 ---------- */
  const boss = await join_('r1', BOSS);
  boss.send({ t: 'del', id: mg.m.id }); await wait(250);
  ok('管理員刪掉那張 GIF：大家都收到刪除', a.last('del')?.id === mg.m.id && g.last('del')?.id === mg.m.id);
  const after = await join_('r1', C);
  const quoted = after.got[0].list.find((m) => m.id === id);
  ok('引用了它的回覆：引用換成「已經刪除」，看不到原本的內容', quoted && quoted.re && quoted.re.gone && !quoted.re.text && !quoted.re.name, quoted);
  boss.send({ t: 'del', id }); await wait(250);
  const after2 = await join_('r1', C);
  ok('刪掉一則：它的反應一起拿掉（新進來的人看不到；按過的也清掉）', !after2.got[0].list.some((m) => m.id === id) && !Object.keys((await join_('r1', B)).got[0].mine).includes(String(id)));

  /* ---------- 業主關掉的功能 ---------- */
  const OFF = { rx: false, gif: false, burst: false };
  const x = await join_('r1', { ...C, fx: OFF }), y = await join_('r1', { ...B, fx: OFF });
  ok('業主關掉：剛連上就知道三樣都關著', !x.got[0].you.fx.rx && !x.got[0].you.fx.gif && !x.got[0].you.fx.burst, x.got[0].you);
  x.send({ t: 'say', text: '', gif: GIF }); await wait(200);
  ok('GIF 關掉：送 GIF 被擋下（err gif）', x.last('err')?.why === 'gif', x.last('err'));
  const last = y.last('msg') || a.last('msg');
  const rxBefore = y.of('rx').length, bBefore = y.of('burst').length;
  x.send({ t: 'react', id: last.m.id, emoji: '😂', on: true }); x.send({ t: 'burst', emoji: '❤️' }); await wait(700);
  ok('反應、飄 emoji 關掉：送了也不理會', y.of('rx').length === rxBefore && y.of('burst').length === bBefore, [y.of('rx').length, y.of('burst').length]);

  /* ---------- 換一場直播：反應也清掉 ---------- */
  a.send({ t: 'say', text: '新的一則' }); await wait(2300);
  const lastId = a.last('msg').m.id;
  b.send({ t: 'react', id: lastId, emoji: '👍', on: true }); await wait(600);
  const next = await join_('r1', B, 's2');
  ok('換了一場：訊息與反應都從空的開始', next.got[0].list.length === 0 && Object.keys(next.got[0].mine).length === 0, next.got[0]);
} finally {
  await mf.dispose();
}
console.log(fail ? `\n聊天室的社群互動：${fail} 項沒通過（共 ${pass + fail} 項）` : `\n聊天室的社群互動：全部通過（共 ${pass} 項）`);
process.exit(fail ? 1 : 0);
