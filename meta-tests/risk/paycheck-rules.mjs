// 檢查「支付寶收款機收款規則的檢查」本身（業主版-FR-027）：把每一條把關故意改壞，確認 paycheck/tests/ 真的會抓到。
// 用法：node meta-tests/risk/paycheck-rules.mjs          （約 10 秒）
//       node meta-tests/risk/paycheck-rules.mjs --find   （只確認每一條要改壞的那一行都還找得到）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒碰到那條規則。決定「誰付的、能不能開通」的每一條，都要確定有檢查盯著。
// 做法：把 paycheck/ 複製到系統暫存資料夾，改壞其中幾行，在那裡跑 node --test，應該要「沒通過」，而且沒通過的要是預期的那一項。
//       專案裡的檔案完全不動，不連網路。暫存資料夾不主動刪（每次約 100 KB，系統會清）。
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：在防什麼；edits：[[檔案, 改壞前, 改壞後]]（改壞前的字要剛好出現一次）；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '尾數之間的距離至少 2', expect: '看錯一個字', edits: [['core/amount.js', 'export const MIN_DISTANCE = 2;', 'export const MIN_DISTANCE = 1;']] },
  { rule: '逾時後 24 小時內同一個金額不能再給人', expect: '尾數保留', edits: [['core/machine.js', " || (l.state === 'expired' && now - l.expiresAt <= holdMs)", '']] },
  { rule: '簽章：同一則訊息不能用兩次', expect: '簽章', edits: [['core/sign.js', "  if (await seen.has(msg.nonce)) throw no('replay');\n", '']] },
  { rule: '簽章：時間要在 ±5 分鐘內', expect: '簽章', edits: [['core/sign.js', "  if (typeof msg.at !== 'number' || Math.abs(now - msg.at) > maxSkewMs) throw no('time');\n", '']] },
  { rule: '簽章：要檢查種類（偵測機的鑰匙簽不出開通訊息）', expect: '簽章', edits: [['core/sign.js', "  if (msg.kind !== kind) throw no('kind');\n", '']] },
  { rule: '狀態機：逾時的不能直接變成已付款', expect: '狀態機', edits: [['core/machine.js', "  expired: ['manual'],", "  expired: ['manual', 'paid'],"]] },
  // 真實的錯法：拿掉「好幾張」那一行，又把「剛好一張」寫成「至少一張」（等於挑第一張）
  { rule: '判斷：好幾張同金額 → 人工', expect: '其他情況一律轉人工', edits: [
    ['core/machine.js', "  if (live.length > 1) return { action: 'manual', reason: '同時有好幾張訂單符合這個金額', link: null };\n", ''],
    ['core/machine.js', '  if (live.length === 1) {', '  if (live.length >= 1) {']] },
  { rule: '判斷：超過上限 → 人工', expect: '其他情況一律轉人工', edits: [['core/machine.js', "    if (toCents(sighting.amount) > autoCapCents) return { action: 'manual', reason: '金額超過自動開通上限', link };\n", '']] },
  { rule: '判斷：付款不能比打開收款碼還早', expect: '其他情況一律轉人工', edits: [['core/machine.js', ' && l.openedAt <= sighting.paidAt + clockSkewMs', '']] },
  { rule: '判斷：收款方式要一樣', expect: '其他情況一律轉人工', edits: [['core/machine.js', 'l.method === sighting.method && l.amount', 'l.amount']] },
  { rule: '入帳要讀兩次以上', expect: '入帳檢查', edits: [['core/read.js', "  if (reads.length < 2) return bad('只讀到一次，要至少兩次一樣才算');\n", '']] },
  { rule: '交易編號的日期要對得上', expect: '入帳檢查', edits: [['core/read.js', "  if (Math.abs(localDay - day) > DAY) return bad('交易編號的日期和入帳時間對不上');\n", '']] },
  { rule: '同一筆入帳只處理一次', expect: '只開通一次', edits: [['core/verify.js', "  if (await store.trade(s.tradeNo)) return { action: 'ignore', reason: '這筆入帳已經處理過' };\n", '']] },
  { rule: '開通服務：回頭對帳本', expect: '帳本對不上', edits: [['core/provision.js', "  if (!rec || rec.status !== 'paid' || rec.orderId !== body.orderId || rec.amount !== body.amount) return { ok: false, reason: 'ledger' };\n", '']] },
  { rule: '開通服務：同一張訂單只開通一次', expect: '也只開通一次', edits: [['core/provision.js', "  if (await store.granted(body.orderId)) return { ok: true, repeat: true, orderId: body.orderId };\n", '']] },
  { rule: '字形：差太多就不認', expect: '不是字的東西', edits: [['eye/glyphs.js', 'bestD > tolerance || ', '']] },
  { rule: '字形：空隙太大（少了字）整行不認', expect: '小數點被吃掉', edits: [['eye/glyphs.js', '  for (let i = 1; i < segs.length; i++) if (segs[i].x0 - segs[i - 1].x1 > maxGap) unknown = true;\n', '']] },
];

const findOnly = process.argv.includes('--find');
let bad = 0;
for (const r of RULES) {
  for (const [file, before] of r.edits) {
    const text = readFileSync(join(root, 'paycheck', file), 'utf8');
    const n = text.split(before).length - 1;
    if (n !== 1) { console.log(`✖ 找不到（或不只一處）：${r.rule} → ${file}（出現 ${n} 次），請更新這裡的清單`); bad++; }
  }
}
if (bad || findOnly) { console.log(bad ? `\n${bad} 處要更新` : '每一條要改壞的地方都找得到'); process.exit(bad ? 1 : 0); }

// 先確認沒改壞時全部通過
const clean = spawnSync(process.execPath, ['--test', 'paycheck/tests/'], { cwd: root, encoding: 'utf8' });
if (clean.status !== 0) { console.log('✖ 沒改壞時檢查就沒通過，先修好 paycheck/tests/'); process.exit(1); }

for (const r of RULES) {
  const dir = mkdtempSync(join(tmpdir(), 'paycheck-meta-'));
  cpSync(join(root, 'paycheck'), join(dir, 'paycheck'), { recursive: true });
  for (const [file, before, after] of r.edits) {
    const p = join(dir, 'paycheck', file);
    writeFileSync(p, readFileSync(p, 'utf8').replace(before, after));
  }
  const run = spawnSync(process.execPath, ['--test', 'paycheck/tests/'], { cwd: dir, encoding: 'utf8' });
  const failed = (run.stdout || '').split('\n').filter((l) => l.startsWith('✖')).join('\n');
  if (run.status !== 0 && failed.includes(r.expect)) console.log(`✔ ${r.rule}`);
  else { console.log(`✖ ${r.rule}：改壞了檢查卻${run.status === 0 ? '全部通過' : `沒在「${r.expect}」抓到`}\n${failed}`); bad++; }
}
console.log(bad ? `\n${bad} 條規則沒有檢查盯著` : `\n${RULES.length} 條規則都有檢查盯著`);
process.exit(bad ? 1 : 0);
