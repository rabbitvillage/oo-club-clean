// 支付寶收款機的收款規則檢查（業主版-FR-027）。用法：node --test paycheck/tests/
// 真的支付寶還沒接：這裡用假的入帳代替，把每一條規則都走過一次。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCents, toText, editDistance, pickTail } from '../core/amount.js';
import { seal, unseal } from '../core/sign.js';
import { issue, open, move, expireDue, reservedAmounts, decide } from '../core/machine.js';
import { checkSighting } from '../core/read.js';
import { receive } from '../core/verify.js';
import { consume } from '../core/provision.js';
import { memoryStore } from '../core/memory-store.js';

const EYE = 'eye-key-for-tests-only-0123456789abcdef';
const GRANT = 'grant-key-for-tests-only-0123456789abcdef';
const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);   // 2026-12-04 17:00 北京時間
const MIN = 60 * 1000;
const CAP = 10000;                            // 自動開通上限 100.00
const TRADE = (n) => `20261204${String(n).padStart(20, '0')}`;

function setSet() { const s = new Set(); return { has: async (k) => s.has(k), add: async (k) => { s.add(k); } }; }

// 開好一張已打開收款碼的訂單
function openedLink(store, { orderId = 'o1', memberId = 'm1', amount = '72.07', at = T0 } = {}) {
  const l = issue({ orderId, memberId, method: 'alipay', qrId: 'qr-72.07', amount, now: at });
  const r = open(l, at + MIN);
  store.put(r.link);
  return r.link;
}

const sighting = (over = {}) => {
  const one = { tradeNo: TRADE(1), amount: '72.07', paidAt: T0 + 3 * MIN, ...over };
  return { method: 'alipay', unknown: false, reads: [one, { ...one }] };
};

// ---------- 金額與尾數 ----------
test('金額：文字與分互換，格式不對回 null', () => {
  assert.equal(toCents('72.07'), 7207);
  assert.equal(toText(7207), '72.07');
  for (const bad of ['72.7', '7207', '072.07', '72.070', '-1.00', '1,000.00', '+72.07', '']) assert.equal(toCents(bad), null, bad);
});

test('尾數：新的金額和每一張待付訂單的編輯距離至少 2', () => {
  const pending = [];
  for (let i = 0; i < 12; i++) {
    const p = pickTail(7193, pending);
    if (!p) break;
    for (const q of pending) assert.ok(editDistance(p.amount, q) >= 2, `${p.amount} 太像 ${q}`);
    pending.push(p.amount);
  }
  assert.ok(pending.length >= 4, '同一個價錢至少要能同時放 4 張');
});

test('尾數：看錯一個字（改、多、少）不會變成另一張待付訂單', () => {
  const pending = [];
  for (let p = pickTail(7193, pending); p; p = pickTail(7193, pending)) pending.push(p.amount);
  const chars = '0123456789.';
  for (const a of pending) {
    const variants = new Set();
    for (let i = 0; i <= a.length; i++) {
      for (const c of chars) { variants.add(a.slice(0, i) + c + a.slice(i)); if (i < a.length) variants.add(a.slice(0, i) + c + a.slice(i + 1)); }
      if (i < a.length) variants.add(a.slice(0, i) + a.slice(i + 1));
    }
    variants.delete(a);
    for (const v of variants) assert.ok(!pending.includes(v), `${a} 看錯一個字成 ${v}，剛好是另一張`);
  }
});

test('尾數：滿了回 null（交給呼叫的人：請顧客稍等或只能人工）', () => {
  const pending = [];
  for (let p = pickTail(500, pending); p; p = pickTail(500, pending)) pending.push(p.amount);
  assert.equal(pickTail(500, pending), null);
});

// ---------- 簽章 ----------
test('簽章：正確的收、改過的不收、重送不收、過時不收、種類不對不收、鑰匙不對不收', async () => {
  const seen = setSet();
  const m = await seal(EYE, 'sighting', { a: 1 }, { now: T0 });
  assert.deepEqual(await unseal(EYE, m, { kind: 'sighting', now: T0, seen }), { a: 1 });
  await assert.rejects(unseal(EYE, m, { kind: 'sighting', now: T0, seen }), { code: 'replay' });
  const m2 = await seal(EYE, 'sighting', { a: 1 }, { now: T0 });
  await assert.rejects(unseal(EYE, { ...m2, body: { a: 2 } }, { kind: 'sighting', now: T0, seen: setSet() }), { code: 'sig' });
  await assert.rejects(unseal(EYE, m2, { kind: 'sighting', now: T0 + 6 * MIN, seen: setSet() }), { code: 'time' });
  await assert.rejects(unseal(EYE, m2, { kind: 'grant', now: T0, seen: setSet() }), { code: 'kind' });
  await assert.rejects(unseal(GRANT, m2, { kind: 'sighting', now: T0, seen: setSet() }), { code: 'sig' });
});

// ---------- 收款連結 ----------
test('收款連結：只有隨機代碼，打開才記時間，重新整理給同一個金額，逾時不能打開', () => {
  const l = issue({ orderId: 'o1', memberId: 'm1', method: 'alipay', qrId: 'q', amount: '72.07', now: T0 });
  assert.match(l.token, /^[A-Za-z0-9_-]{32}$/);
  const a = open(l, T0 + MIN);
  assert.equal(a.ok, true); assert.equal(a.link.openedAt, T0 + MIN);
  const b = open(a.link, T0 + 2 * MIN);
  assert.equal(b.ok, true); assert.equal(b.link.openedAt, T0 + MIN); assert.equal(b.link.amount, '72.07');
  assert.equal(open(l, T0 + 31 * MIN).ok, false);
  assert.equal(open(a.link, T0 + 31 * MIN).ok, false);
});

test('狀態機：表上沒有的走法一律不准', () => {
  const l = issue({ orderId: 'o1', memberId: 'm1', method: 'alipay', qrId: 'q', amount: '72.07', now: T0 });
  assert.throws(() => move(l, 'paid', T0), { code: 'state' });          // 沒打開過不能直接付款
  assert.throws(() => move(l, 'granted', T0), { code: 'state' });
  const g = move(move(open(l, T0).link, 'paid', T0), 'granted', T0);
  assert.throws(() => move(g, 'paid', T0), { code: 'state' });
  const e = expireDue([open(l, T0).link], T0 + 31 * MIN)[0];
  assert.equal(e.state, 'expired');
  assert.throws(() => move(e, 'paid', T0), { code: 'state' });          // 逾時的只能轉人工
});

test('尾數保留：逾時之後 24 小時內，同一個金額還不能給下一個人', () => {
  const s = memoryStore();
  const l = openedLink(s);
  const e = expireDue([l], T0 + 31 * MIN)[0];
  assert.ok(reservedAmounts([e], 'alipay', T0 + 60 * MIN).includes('72.07'));
  assert.ok(!reservedAmounts([e], 'alipay', T0 + 31 * MIN + 25 * 60 * MIN).includes('72.07'));
});

// ---------- 讀得可不可靠 ----------
test('入帳檢查：兩次一樣、格式對、日期對得上才過', () => {
  const now = T0 + 4 * MIN;
  assert.equal(checkSighting(sighting(), { now }).ok, true);
  const one = sighting(); one.reads = one.reads.slice(0, 1);
  assert.equal(checkSighting(one, { now }).ok, false);
  const diff = sighting(); diff.reads[1] = { ...diff.reads[1], amount: '72.01' };
  assert.equal(checkSighting(diff, { now }).ok, false);
  assert.equal(checkSighting({ ...sighting(), unknown: true }, { now }).ok, false);
  assert.equal(checkSighting(sighting({ amount: '7207' }), { now }).ok, false);
  assert.equal(checkSighting(sighting({ tradeNo: '20261304' + '0'.repeat(20) }), { now }).ok, false);   // 13 月
  assert.equal(checkSighting(sighting({ tradeNo: TRADE(1).replace('20261204', '20261130') }), { now }).ok, false);
  assert.equal(checkSighting(sighting({ paidAt: now + 10 * MIN }), { now }).ok, false);
  assert.equal(checkSighting(sighting({ paidAt: now - 3 * 24 * 60 * MIN }), { now }).ok, false);
});

// ---------- 誰付的 ----------
test('判斷：剛好一張已打開、金額一樣、在上限內 → 自動', () => {
  const s = memoryStore(); const l = openedLink(s);
  const d = decide({ method: 'alipay', amount: '72.07', paidAt: T0 + 3 * MIN }, [l], { autoCapCents: CAP });
  assert.equal(d.action, 'auto'); assert.equal(d.link.orderId, 'o1');
});

test('判斷：其他情況一律轉人工', () => {
  const s = memoryStore(); const l = openedLink(s);
  const at = T0 + 3 * MIN;
  const cases = [
    ['金額不一樣', { amount: '72.08', paidAt: at }, [l]],
    ['超過上限', { amount: '72.07', paidAt: at }, [l], 5000],
    ['兩張同金額', { amount: '72.07', paidAt: at }, [l, { ...l, token: 'x', orderId: 'o2' }]],
    ['付款比打開收款碼還早', { amount: '72.07', paidAt: T0 - 10 * MIN }, [l]],
    ['逾時後才到', { amount: '72.07', paidAt: T0 + 40 * MIN }, expireDue([l], T0 + 35 * MIN)],
    ['連結沒打開過', { amount: '72.07', paidAt: at }, [issue({ orderId: 'o3', memberId: 'm', method: 'alipay', qrId: 'q', amount: '72.07', now: T0 })]],
    ['別的收款方式', { amount: '72.07', paidAt: at }, [{ ...l, method: 'wechat' }]],
  ];
  for (const [name, s2, links, cap = CAP] of cases) assert.equal(decide({ method: 'alipay', ...s2 }, links, { autoCapCents: cap }).action, 'manual', name);
});

// ---------- 整條流程 ----------
test('流程：偵測機回報 → 驗證服務自動判斷 → 開通服務再確認一次才開通', async () => {
  const store = memoryStore(); openedLink(store);
  const granted = [];
  const msg = await seal(EYE, 'sighting', sighting(), { now: T0 + 4 * MIN });
  const r = await receive(msg, { eyeKey: EYE, grantKey: GRANT, store, now: T0 + 4 * MIN, autoCapCents: CAP });
  assert.equal(r.action, 'auto');
  assert.equal(store.outbox.length, 1);
  const g = await consume(store.outbox[0], { grantKey: GRANT, store, grant: async (id) => granted.push(id), now: T0 + 5 * MIN });
  assert.deepEqual(g, { ok: true, orderId: 'o1' });
  assert.deepEqual(granted, ['o1']);
  assert.equal((await store.links())[0].state, 'paid');
});

test('流程：同一筆入帳回報兩次、開通訊息投遞兩次，都只開通一次', async () => {
  const store = memoryStore(); openedLink(store);
  const granted = [];
  const now = T0 + 4 * MIN;
  await receive(await seal(EYE, 'sighting', sighting(), { now }), { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP });
  const again = await receive(await seal(EYE, 'sighting', sighting(), { now }), { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP });
  assert.equal(again.action, 'ignore');
  assert.equal(store.outbox.length, 1);
  const grant = async (id) => granted.push(id);
  await consume(store.outbox[0], { grantKey: GRANT, store, grant, now });
  const dup = { ...store.outbox[0] };
  const r = await consume(dup, { grantKey: GRANT, store, grant, now });
  assert.equal(r.ok, false);                    // 同一則訊息：nonce 用過
  assert.deepEqual(granted, ['o1']);
});

test('流程：同一張訂單收到兩則都合法的開通訊息（例如重送時重新簽過），也只開通一次', async () => {
  const store = memoryStore(); openedLink(store);
  const now = T0 + 4 * MIN;
  await receive(await seal(EYE, 'sighting', sighting(), { now }), { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP });
  const granted = [];
  const grant = async (id) => granted.push(id);
  const body = { orderId: 'o1', memberId: 'm1', tradeNo: TRADE(1), amount: '72.07' };
  assert.equal((await consume(await seal(GRANT, 'grant', body, { now }), { grantKey: GRANT, store, grant, now })).ok, true);
  const r = await consume(await seal(GRANT, 'grant', body, { now }), { grantKey: GRANT, store, grant, now });
  assert.equal(r.repeat, true);
  assert.deepEqual(granted, ['o1']);
});

test('流程：偵測機的簽章不對、或偵測機直接假造開通訊息，都開通不了', async () => {
  const store = memoryStore(); openedLink(store);
  const now = T0 + 4 * MIN;
  const forged = await seal('someone-else-key-0123456789abcdef0123', 'sighting', sighting(), { now });
  assert.equal((await receive(forged, { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP })).action, 'drop');
  // 偵測機只有 EYE 鑰匙：拿它簽 grant，開通服務不收
  const fake = await seal(EYE, 'grant', { orderId: 'o1', memberId: 'm1', tradeNo: TRADE(1), amount: '72.07' }, { now });
  const granted = [];
  const r = await consume(fake, { grantKey: GRANT, store, grant: async (id) => granted.push(id), now });
  assert.equal(r.ok, false); assert.deepEqual(granted, []);
});

test('流程：開通訊息簽章正確，但帳本對不上（沒記 paid、金額或訂單不同）就不開通', async () => {
  const store = memoryStore(); openedLink(store);
  const now = T0 + 4 * MIN;
  const granted = [];
  const grant = async (id) => granted.push(id);
  const noLedger = await seal(GRANT, 'grant', { orderId: 'o1', memberId: 'm1', tradeNo: TRADE(9), amount: '72.07' }, { now });
  assert.equal((await consume(noLedger, { grantKey: GRANT, store, grant, now })).reason, 'ledger');
  await receive(await seal(EYE, 'sighting', sighting(), { now }), { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP });
  const otherOrder = await seal(GRANT, 'grant', { orderId: 'o2', memberId: 'm1', tradeNo: TRADE(1), amount: '72.07' }, { now });
  assert.equal((await consume(otherOrder, { grantKey: GRANT, store, grant, now })).reason, 'ledger');
  const otherAmount = await seal(GRANT, 'grant', { orderId: 'o1', memberId: 'm1', tradeNo: TRADE(1), amount: '99.07' }, { now });
  assert.equal((await consume(otherAmount, { grantKey: GRANT, store, grant, now })).reason, 'ledger');
  assert.deepEqual(granted, []);
});

test('流程：轉人工的入帳記帳、發警示，不送開通訊息', async () => {
  const store = memoryStore(); openedLink(store);
  const now = T0 + 4 * MIN;
  const r = await receive(await seal(EYE, 'sighting', sighting({ amount: '72.08' }), { now }), { eyeKey: EYE, grantKey: GRANT, store, now, autoCapCents: CAP });
  assert.equal(r.action, 'manual');
  assert.equal(store.outbox.length, 0);
  assert.equal(store.alerts.length, 1);
  assert.equal((await store.trade(TRADE(1))).status, 'manual');
});
