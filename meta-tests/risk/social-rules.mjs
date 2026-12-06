// 檢查「社群互動的檢查」本身（業主版-FR-018）：把反應、留言、GIF、聊天室的把關一條一條故意改壞，確認檢查真的會抓到。
// 用法：node meta-tests/risk/social-rules.mjs          （約 1～2 分鐘）
//       node meta-tests/risk/social-rules.mjs --find   （幾秒：只確認每一條要改壞的那幾行都還找得到，不跑檢查）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。誰看得到、誰能管、金鑰不外流這幾條，每一條都要確定有檢查盯著。
// 做法：把 backend/、tools/r2-local.mjs、tools/chat-local.mjs、社群的檢查（tests/social-api.mjs、tests/chat-social.mjs，與它們用到的
//       tests/fixtures/club-kit.mjs、tests/chat-worker.mjs）複製到暫時的資料夾，改壞其中幾行，在那裡跑指定的那一支檢查，
//       應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const API = 'tests/social-api.mjs', CHAT = 'tests/chat-social.mjs';

// rule：這條規則在防什麼；edits：[[檔案, 改壞前, 改壞後], …]（每一段都要剛好出現一次）；test：跑哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '一個人對同一則最多三種反應（寫的那一句自己數）', test: API, expect: '同一則最多三種反應：第四種被拒',
    edits: [['backend/social-store.js', 'AND emoji <> ?) < ?\n        ON CONFLICT (target, member_id, emoji)', 'AND emoji <> ?) < ? + 100\n        ON CONFLICT (target, member_id, emoji)']] },
  { rule: '聊天室：一個人對同一則最多三種反應', test: CHAT, expect: '同一則最多三種：第四種被擋下',
    edits: [['backend/chat-room.js', 'AND emoji <> ?) < ?\n        ON CONFLICT (msg, uid, emoji)', 'AND emoji <> ?) < ? + 100\n        ON CONFLICT (msg, uid, emoji)']] },
  { rule: '反應只收清單裡的表情（擋掉亂送的字）', test: API, expect: '清單以外的表情被拒',
    edits: [['backend/social-store.js', "    if (!EMOJI.has(emoji)) throw withField(fail('只能用清單裡的表情。'), 'emoji');\n", '']] },
  { rule: '看不到影片的人，看不到也留不了那裡的留言', test: API, expect: '要方案的影片：沒有方案的人看不到留言',
    edits: [['backend/social-api.js', '    const d = decide(v, { me, admin });\n    if (!d.ok) return { ok: false, status: d.status };\n', '']] },
  { rule: '只能刪自己的留言（這裡的創作者、業主除外）', test: API, expect: '不能刪別人的留言',
    edits: [['backend/social-api.js', "          if (!r.author && !r.owner && !admin) return json({ error: '只能刪自己的留言。' }, 403);\n", '']] },
  { rule: '只有這裡的創作者（與業主）可以置頂', test: API, expect: '一般會員不能置頂',
    edits: [['backend/social-api.js', "          if (!r.owner && !admin) return json({ error: '只有創作者可以置頂。' }, 403);\n", '']] },
  { rule: '創作者的愛心只有創作者本人能按', test: API, expect: '愛心只有創作者本人能按',
    edits: [['backend/social-api.js', "          if (!r.owner) return json({ error: '只有創作者可以按愛心。' }, 403);\n", '']] },
  { rule: '同一個人兩則留言之間至少隔 10 秒', test: API, expect: '10 秒內再留言被擋',
    edits: [['backend/social-store.js', 'if (last && clock() - Date.parse(last.created_at) < COMMENT_GAP_MS)', 'if (false && last && clock() - Date.parse(last.created_at) < COMMENT_GAP_MS)']] },
  { rule: 'GIF 只收站內與 KLIPY、GIPHY 的網址（https）', test: API, expect: 'GIF：別的網站的網址不能用',
    edits: [['backend/social-rules.js', "return x.protocol === 'https:' && !x.username && !x.password && !!HOSTS[from] && HOSTS[from](x.hostname);", 'return true;']] },
  { rule: '業主關掉留言：留不了', test: API, expect: '留言、反應關掉',
    edits: [['backend/social-api.js', "        if (!S.comments) return json({ error: '留言暫時關閉。', code: 'closed' }, 403);\n", '']] },
  { rule: '外部 GIF 服務的金鑰不會送到網站', test: API, expect: '給網站的設定不含任何金鑰',
    edits: [['backend/social-rules.js', 'export const socialPublic = (s) => ({ on: {', 'export const socialPublic = (s) => ({ keys: [s.klipy.key, s.giphy.key], on: {']] },
  { rule: '刪除會員時，他的留言、反應、收藏的 GIF 一起清掉', test: API, expect: '刪會員：他的留言標成刪掉',
    edits: [['backend/store.js', '...club.memberCleanup(id), ...social.socialCleanup(id),', '...club.memberCleanup(id),']] },
  { rule: '站內 GIF 庫只收真的 GIF、WebP（看檔案開頭，不只看它自己說的）', test: API, expect: '說是 GIF 但不是：被拒',
    edits: [['backend/gif-files.js', "      if (!k || TYPES[k.ext] !== type) throw fail('這個檔案不是 GIF 或 WebP。');\n", "      if (!k) return { id: name(), ext: 'gif', w: 1, h: 1, bytes: buf.length };\n"]] },
  { rule: '聊天室：業主關掉 GIF 就不收 GIF', test: CHAT, expect: 'GIF 關掉：送 GIF 被擋下',
    edits: [['backend/chat-room.js', 'gif = me.fx && me.fx.gif ? gifOf(msg.gif) : null;', 'gif = gifOf(msg.gif);']] },
  { rule: '聊天室：訪客不能按反應', test: CHAT, expect: '訪客按反應：被擋下',
    edits: [['backend/chat-room.js', "    if (!me.post || !me.id) { this.send(ws, { t: 'err', why: 'guest' }); return; }\n", '']] },
  { rule: '聊天室：刪掉一則時，別人引用它的內容一起拿掉', test: CHAT, expect: '引用了它的回覆：引用換成「已經刪除」',
    edits: [['backend/chat-room.js', "      this.sql.exec('UPDATE messages SET re = ? WHERE re_id = ?', JSON.stringify({ id, gone: true }), id);\n", '']] },
];

const find = process.argv.includes('--find');
// 在暫時的資料夾裡改壞、跑檢查。stale：找不到要改壞的那一段（或不只一處）
function trial(rule, test) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-social-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  for (const f of ['tools/r2-local.mjs', 'tools/chat-local.mjs', API, CHAT, 'tests/chat-worker.mjs', 'tests/fixtures/club-kit.mjs']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    for (const [f, from, to] of rule.edits) {
      const file = join(dir, f), text = readFileSync(file, 'utf8');
      if (text.split(from).length !== 2) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ stale: f }); }
      writeFileSync(file, text.replace(from, to));
    }
    if (find) { rmSync(dir, { recursive: true, force: true }); return Promise.resolve({ found: true }); }
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [rule ? rule.test : test], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

if (!find) for (const test of [API, CHAT]) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
// 一次跑四條，省時間（每一條各用自己的暫時資料夾）
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${got.stale} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    if (got.found) { ok(`找得到「${r.rule}」要改壞的那幾段`, true); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條社群的規則${find ? '都找得到要改壞的地方' : '改壞之後，檢查都抓得到'}`);
process.exit(fail ? 1 : 0);
