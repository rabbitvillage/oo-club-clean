// 檢查「招募 CRM 規則」的檢查本身（業主版-FR-024）：故意把規則弄壞一處，確認測試真的會抓到。
// 用法（在專案根目錄）：
//   node meta-tests/risk/crm-rules.mjs           全部（Rust 那幾條第一次要編譯套件，約 2～4 分鐘；之後約 1～2 分鐘）
//   node meta-tests/risk/crm-rules.mjs --quick   跳過還原演練與 Rust，只跑對照與資料庫（幾秒）
//   node meta-tests/risk/crm-rules.mjs --find    只確認要弄壞的那幾行在原檔裡都還找得到、而且只出現一次（改了原檔就跑這個）
// 做法：把 crm（不含編譯產物、畫面與本機資料）和匯入標準複製到 crm/target/rules-check/copy，每次只弄壞一處，
//       在複本上跑對應的測試，應該要「沒通過」，而且沒通過的要是預期的那一項；跑完把那一處改回來再換下一處。
//       專案裡的檔案完全不動，不連網路（Rust 用 --offline，編譯快取放在 crm/target/rules-check/cargo-target）。
//       複本資料夾每次沿用、只覆蓋檔案，不整個刪除。
//       複本、編譯快取、Rust 套件都在外接碟（2026-12-03 使用者決定這個專案的建置檔不放內建磁碟；
//       crm/target 是編譯產物資料夾，不進版本控管；套件位置跟 crm/tools/deploy.sh 同一個）。
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const STD = 'Docs/plan/業主交付版-創作者招募CRM-匯入格式標準.md';
// site 要帶：對照測試第 8 段會讀畫面字典（crm/site/i18n）
const SKIP = new Set(['target', 'build', '.wrangler', 'node_modules']);
const scratch = join(root, 'crm', 'target', 'rules-check');
const work = join(scratch, 'copy');
const cargoTarget = join(scratch, 'cargo-target');
const CARGO_HOME = process.env.CARGO_HOME || join(process.env.HOME || '', '.cargo');
const args = new Set(process.argv.slice(2));

const MIG = 'crm/migrations/0001_init.sql';
const MIG3 = 'crm/migrations/0003_minor_lock.sql';
// kind：跑哪一個測試；rule：防的是什麼；file／from／to：怎麼弄壞（from 在原檔要剛好出現一次）；expect：應該沒通過的那一項
const CASES = [
  // ───── 對照測試（crm/tests/consistency.mjs）─────
  { kind: 'consistency', rule: 'API.md 把「依本人要求刪除」寫成兩種角色都能用', file: 'crm/API.md',
    from: '| `POST /api/creators/{id}/erase` | 管理員 |', to: '| `POST /api/creators/{id}/erase` | 兩種 |',
    expect: '角色不一致：POST /api/creators/{id}/erase' },
  { kind: 'consistency', rule: '路由表把設定改成誰都能看', file: 'crm/src/routes.rs',
    from: 'r("GET", "/api/settings", Admin),', to: 'r("GET", "/api/settings", Any),', expect: '角色不一致：GET /api/settings' },
  { kind: 'consistency', rule: 'API.md 漏寫一個網址', file: 'crm/API.md',
    from: '| `POST /api/outreach/{id}/cancel` | 兩種 | — | `{ ok: true }` |\n', to: '',
    expect: 'ROUTES 有、API.md 沒有：POST /api/outreach/{id}/cancel' },
  { kind: 'consistency', rule: 'API.md 寫了程式沒有的網址', file: 'crm/API.md',
    from: '| `GET /api/team` | 兩種 |', to: '| `GET /api/team`、`GET /api/team/export` | 兩種 |',
    expect: 'API.md 有、ROUTES 沒有：GET /api/team/export' },
  { kind: 'consistency', rule: '路由表有、分派漏了分支', file: 'crm/src/routes.rs',
    from: '        ("POST", "/api/outreach/{id}/cancel") => outreach::cancel(ctx, p0).await,\n', to: '',
    expect: 'ROUTES 有、dispatch 沒有分支：POST /api/outreach/{id}/cancel' },
  { kind: 'consistency', rule: '程式的狀態機少一條路（資料表還有）', file: 'crm/src/rules.rs',
    from: '    e(Declined, Negotiating, Via::Normal, true, false, &[G::NewReply, G::NotDnc], &[]),\n', to: '',
    expect: '狀態機：rules.rs 的 EDGES ↔ 資料表 stage_edges' },
  { kind: 'consistency', rule: '資料表的狀態機多一條路（程式沒有）', file: MIG,
    from: "  ('declined', 'negotiating'),\n", to: "  ('declined', 'negotiating'),\n  ('declined', 'agreed'),\n",
    expect: '狀態機：rules.rs 的 EDGES ↔ 資料表 stage_edges' },
  { kind: 'consistency', rule: '程式多一個分級、資料表沒跟上', file: 'crm/src/codes.rs',
    from: 'pub const TIERS: &[&str] = &["A", "B", "C"];', to: 'pub const TIERS: &[&str] = &["A", "B", "C", "D"];',
    expect: '代碼表「分級」：程式 ↔ 資料表 creators.tier' },
  { kind: 'consistency', rule: '資料表的不再聯絡原因少一個', file: MIG,
    from: "'deletion_request', 'manual', 'optout_link')),", to: "'deletion_request', 'manual')),",
    expect: '代碼表「不再聯絡原因」：程式 ↔ 資料表 suppressions.reason' },
  { kind: 'consistency', rule: 'API.md 的平台代碼少一個', file: 'crm/API.md',
    from: '`fantia`、`patreon`、`other` |', to: '`fantia`、`other` |', expect: '代碼表「平台」：程式 ↔ API.md' },
  { kind: 'consistency', rule: '匯入用的 JSON Schema 和標準文件不一樣', file: 'crm/schema/creator-leads-1.0.schema.json',
    from: '"tier": { "enum": ["A", "B", "C"] },', to: '"tier": { "enum": ["A", "B"] },',
    expect: 'JSON Schema：crm/schema 的檔 ↔ 匯入標準第 10 節' },
  { kind: 'consistency', rule: '標準文件的警告代碼和程式不一樣', file: STD,
    from: '| W070 |', to: '| W071 |', expect: '匯入代碼：標準第 9.2 節' },
  { kind: 'consistency', rule: '有一個匯入代碼沒有測試會觸發', file: 'crm/tests/api.mjs',
    from: "i.code === 'W070'", to: "i.code === 'W071'", expect: '匯入代碼都有測試觸發：W070' },
  { kind: 'consistency', rule: '設定的預設值和 API.md 不一樣', file: 'crm/src/settings.rs',
    from: '            send_cap_team: 60,', to: '            send_cap_team: 80,', expect: '設定預設值不一致：send_cap_team' },
  { kind: 'consistency', rule: '每天的排程從 wrangler.toml 漏掉', file: 'crm/wrangler.toml',
    from: '"40 19 * * *"]', to: '"40 20 * * *"]', expect: '排程：wrangler.toml 有每天那一條' },
  { kind: 'consistency', rule: '先建的表參照後建的表（備份會還原不回去）', file: MIG,
    from: '  creator_id   INTEGER,\n', to: '  creator_id   INTEGER REFERENCES creators(id),\n',
    expect: '資料表的建立順序：notices 參照的 creators 要先建' },
  { kind: 'consistency', rule: '畫面的繁體字典少一個操作名稱', file: 'crm/site/i18n/zh-Hant.js',
    from: "  'act.creator_transition': '轉換狀態',\n", to: '', expect: '畫面字典：繁體 ↔ 簡體的鍵' },
  { kind: 'consistency', rule: '後端改了操作名稱、畫面字典沒跟上', file: 'crm/src/admin.rs',
    from: 'audit("tag_updated"', to: 'audit("tag_renamed"', expect: '畫面字典「act.」↔ 後端代碼' },
  { kind: 'consistency', rule: '後端多一個錯誤代碼、畫面字典沒有字', file: 'crm/src/admin.rs',
    from: '"system_tag", "系統標籤不能刪"', to: '"system_tag_locked", "系統標籤不能刪"', expect: '畫面字典缺「err.system_tag_locked」' },

  // ───── 資料庫規則（crm/tests/sql-constraints.mjs）─────
  { kind: 'sql', rule: '資料表多一條「待審直接到已聯絡」的路', file: MIG,
    from: "  ('pending', 'qualified'),\n", to: "  ('pending', 'qualified'),\n  ('pending', 'contacted'),\n", expect: '待審直接跳到已聯絡' },
  { kind: 'sql', rule: '改狀態可以沿用上一次的 tx_req（直接改資料庫）', file: MIG,
    from: '  OR NEW.tx_req IS NULL\n  OR NEW.tx_req IS OLD.tx_req\n', to: '  OR NEW.tx_req IS NULL\n', expect: '沿用上一次的 tx_req' },
  { kind: 'sql', rule: '新建的人可以不經過程式（不帶 tx_req）', file: MIG,
    from: "WHEN NEW.stage <> 'pending' OR NEW.tx_req IS NULL", to: "WHEN NEW.stage <> 'pending'", expect: '新建的人沒帶 tx_req' },
  { kind: 'sql', rule: '合格可以沒有負責人', file: MIG,
    from: "  CHECK (stage <> 'qualified' OR owner_id IS NOT NULL),\n", to: '', expect: '合格卻沒有負責人' },
  { kind: 'sql', rule: '疑似未成年可以不在已排除', file: MIG,
    from: "  CHECK (suspected_minor = 0 OR stage = 'excluded'),\n", to: '', expect: '疑似未成年卻不在已排除' },
  { kind: 'sql', rule: '狀態歷史可以改', file: MIG,
    from: 'AND NEW.from_stage IS OLD.from_stage AND NEW.to_stage = OLD.to_stage', to: 'AND NEW.from_stage IS OLD.from_stage', expect: '改狀態歷史' },
  { kind: 'sql', rule: '稽核可以刪', file: MIG,
    from: 'BEFORE DELETE ON audit_logs', to: 'BEFORE DELETE ON audit_logs WHEN 0', expect: '刪稽核' },
  { kind: 'sql', rule: '模板可以沒有退訂連結', file: MIG,
    from: "CHECK ((instr(body, '{退訂連結}') > 0 OR instr(body, '{退订链接}') > 0)", to: 'CHECK ((1)', expect: '模板沒有退訂連結' },
  { kind: 'sql', rule: '解除不再聯絡可以同一位管理員自己確認', file: MIG,
    from: '(decided_by IS NOT NULL AND decided_by <> requested_by)', to: '(decided_by IS NOT NULL)', expect: '同一位管理員自己申請自己解除' },
  { kind: 'sql', rule: '命中不再聯絡的那一筆可以存原文', file: MIG,
    from: "  CHECK (result <> 'excluded' OR raw IS NULL),\n", to: '', expect: '命中不再聯絡的那一筆還存原文' },
  // 疑似未成年的雜湊鎖（migration 0003，FR-024 第 12 節）
  { kind: 'sql', rule: '原因是疑似未成年的可以不鎖', file: MIG3,
    from: "WHEN NEW.reason = 'suspected_minor' AND NEW.minor_lock IS NULL", to: 'WHEN 0', expect: '原因是疑似未成年卻沒有鎖' },
  { kind: 'sql', rule: '被疑似未成年鎖住的雜湊可以刪（一般解除就刪得掉）', file: MIG3,
    from: 'WHEN OLD.minor_lock IS NOT NULL\n', to: 'WHEN 0\n', expect: '一般解除刪掉被鎖住的退訂雜湊' },
  { kind: 'sql', rule: '還是疑似未成年就能解鎖（不用管理員確認誤標）', file: MIG3,
    from: '\n      AND EXISTS (SELECT 1 FROM creators c WHERE c.id = OLD.minor_lock AND c.suspected_minor = 0)', to: '',
    expect: '還是疑似未成年時解鎖' },
  { kind: 'sql', rule: '解鎖的條件寫成 = 0（新值是 NULL 時得到「不知道」，擋不住）', file: MIG3,
    from: 'NEW.minor_lock IS 0', to: 'NEW.minor_lock = 0', expect: '永久鎖不能解開' },
  { kind: 'sql', rule: '已經被標疑似未成年的人，名下退訂的雜湊沒補鎖', file: MIG3,
    from: 'UPDATE suppressions SET minor_lock = creator_id\n WHERE minor_lock IS NULL AND creator_id IN (SELECT id FROM creators WHERE suspected_minor = 1);\n',
    to: '', expect: '補鎖：疑似未成年的人名下退訂的那筆也鎖住' },
  { kind: 'sql', rule: '匯入時標過的帳號撞到別的原因，沒補鎖', file: MIG3,
    from: 'UPDATE suppressions SET minor_lock = 0\n WHERE minor_lock IS NULL AND identifier_hash IN (',
    to: 'UPDATE suppressions SET minor_lock = 0\n WHERE 0 AND identifier_hash IN (', expect: '補鎖：匯入時標過的帳號撞到別的原因 → 永久鎖' },

  // ───── 還原演練（crm/tests/restore.mjs，要本機的 wrangler）─────
  { kind: 'restore', rule: '先建的表參照後建的表：備份灌回全新的資料庫會失敗', file: MIG,
    from: '  creator_id   INTEGER,\n', to: '  creator_id   INTEGER REFERENCES creators(id),\n',
    expect: 'B：把備份灌進全新的資料庫成功' },
  { kind: 'restore', rule: '被疑似未成年鎖住的雜湊可以刪：備份還原後也擋不住', file: MIG3,
    from: 'WHEN OLD.minor_lock IS NOT NULL\n', to: 'WHEN 0\n', expect: 'B：還原後一樣擋「刪掉疑似未成年鎖住的雜湊」' },

  // ───── Rust 規則（cargo test --lib）─────
  { kind: 'rust', rule: '路由表把「依本人要求刪除」改成兩種角色都能用', file: 'crm/src/routes.rs',
    from: 'r("POST", "/api/creators/{id}/erase", Admin),', to: 'r("POST", "/api/creators/{id}/erase", Any),',
    expect: 'routes::tests::sensitive_routes_are_admin_only' },
  { kind: 'rust', rule: '首頁改成不用登入', file: 'crm/src/routes.rs',
    from: 'r("GET", "/api/home", Any),', to: 'r("GET", "/api/home", Public),', expect: 'routes::tests::sensitive_routes_are_admin_only' },
  { kind: 'rust', rule: '待審 → 合格不再要求負責人', file: 'crm/src/rules.rs',
    from: '&[G::ReviewOk, G::HasOwner]', to: '&[G::ReviewOk]', expect: 'rules::tests::each_guard_blocks' },
  { kind: 'rust', rule: '同意加入不再要求寫證據', file: 'crm/src/rules.rs',
    from: 'e(Negotiating, Agreed, Via::Normal, true, false, &[G::HasNote], &[N::Note])',
    to: 'e(Negotiating, Agreed, Via::Normal, true, false, &[], &[])', expect: 'rules::tests::each_guard_blocks' },
  { kind: 'rust', rule: '疑似未成年離開已排除不再要求管理員確認誤標', file: 'crm/src/rules.rs',
    from: '&[G::HasNote, G::MinorMislabelConfirmed]', to: '&[G::HasNote]', expect: 'rules::tests::minor_lock' },
  { kind: 'rust', rule: '招募員可以把已排除的人解回待審', file: 'crm/src/rules.rs',
    from: 'e(Excluded, Pending, Via::Normal, false, false,', to: 'e(Excluded, Pending, Via::Normal, true, false,', expect: 'rules::tests::roles' },
  { kind: 'rust', rule: '程式的狀態機多一條「待審直接到已聯絡」', file: 'crm/src/rules.rs',
    from: '    e(Qualified, Contacted, Via::Normal, true, true,',
    to: '    e(Pending, Contacted, Via::Normal, true, true, &[], &[]),\n    e(Qualified, Contacted, Via::Normal, true, true,',
    expect: 'rules::tests::edges_match_the_plan_table' },
];

const LABEL = {
  consistency: '對照測試（crm/tests/consistency.mjs）',
  sql: '資料庫規則測試（crm/tests/sql-constraints.mjs）',
  restore: '還原演練測試（crm/tests/restore.mjs）',
  rust: 'Rust 單元測試（cargo test --lib）',
};

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => {
  cond ? pass++ : fail++;
  console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + got}`);
};
const count = (s, part) => s.split(part).length - 1;

// ───── 只確認要弄壞的地方還找得到 ─────
if (args.has('--find')) {
  for (const c of CASES) {
    const n = count(readFileSync(join(root, c.file), 'utf8'), c.from);
    ok(`${c.rule}：${c.file} 裡找得到要弄壞的那一段`, n === 1, `出現 ${n} 次（應該剛好 1 次）`);
  }
  console.log(fail ? `招募 CRM 規則：${fail} 處找不到或不只一處，請更新 meta-tests/risk/crm-rules.mjs 的清單` : `招募 CRM 規則：${pass} 處都找得到`);
  process.exit(fail ? 1 : 0);
}

// ───── 複本 ─────
const listFiles = (dir, base = dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return SKIP.has(d.name) ? [] : listFiles(p, base);
    return d.isFile() ? [relative(base, p)] : [];
  });
const copy = () => {
  const src = new Set(listFiles(join(root, 'crm')));
  // 上次留下、原檔這次已經沒有的檔：一個一個刪（例如改名的 migration，不然資料庫測試會多讀一個）
  if (existsSync(join(work, 'crm'))) {
    for (const f of listFiles(join(work, 'crm'))) if (!src.has(f)) unlinkSync(join(work, 'crm', f));
  }
  for (const f of src) {
    mkdirSync(dirname(join(work, 'crm', f)), { recursive: true });
    copyFileSync(join(root, 'crm', f), join(work, 'crm', f));
  }
  mkdirSync(dirname(join(work, STD)), { recursive: true });
  copyFileSync(join(root, STD), join(work, STD));
};
const apply = ({ file, from, to }) => {
  const p = join(work, file);
  const s = readFileSync(p, 'utf8');
  const n = count(s, from);
  if (n !== 1) throw new Error(`${file} 裡要弄壞的那一段出現 ${n} 次（應該剛好 1 次）`);
  writeFileSync(p, s.replace(from, () => to));
  return () => writeFileSync(p, s);
};

const node = (f, env = {}) => spawnSync(process.execPath, [join(work, f)], { encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, ...env } });
const RUN = {
  consistency: () => node('crm/tests/consistency.mjs'),
  sql: () => node('crm/tests/sql-constraints.mjs'),
  restore: () => node('crm/tests/restore.mjs', { CRM_WRANGLER: join(root, 'node_modules', '.bin', 'wrangler') }),
  rust: () =>
    spawnSync('cargo', ['test', '--lib', '--offline', '--quiet'], {
      cwd: join(work, 'crm'),
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      env: { ...process.env, CARGO_TARGET_DIR: cargoTarget, CARGO_HOME },
    }),
};
const output = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`;
const failures = (kind, r) => {
  const out = output(r);
  if (kind === 'rust') {
    if (/^error(\[E\d+\])?:/m.test(out) && !/---- \S+ stdout ----/.test(out)) return ['（編譯不過：改法要更新）'];
    return [...out.matchAll(/^---- (\S+) stdout ----$/gm)].map((m) => m[1]);
  }
  return out.split('\n').filter((l) => l.startsWith('✗'));
};
const tail = (r) => output(r).trim().split('\n').slice(-3).join(' ／ ');

const kinds = args.has('--quick') ? ['consistency', 'sql'] : ['consistency', 'sql', 'restore', 'rust'];
copy();
const usable = new Set();
for (const kind of kinds) {
  if (kind === 'rust') console.log('（Rust：編譯複本中，第一次要幾分鐘）');
  const r = RUN[kind]();
  const good = r.status === 0;
  ok(`沒弄壞的複本：${LABEL[kind]}全部通過（不然下面這一類都不算數）`, good, failures(kind, r).join(' ／ ') || tail(r));
  if (good) usable.add(kind);
}

for (const c of CASES.filter((x) => usable.has(x.kind))) {
  let undo;
  try {
    undo = apply(c);
    const r = RUN[c.kind]();
    const failed = failures(c.kind, r);
    ok(`${c.rule} → 抓到「${c.expect}」`, r.status !== 0 && failed.some((l) => l.includes(c.expect)), failed.join(' ／ ') || '全部通過（沒抓到）');
  } catch (e) {
    ok(`${c.rule}（找不到要弄壞的地方：原檔改過了，請更新這份清單）`, false, e.message);
  } finally {
    undo?.();
  }
}
if (!kinds.includes('rust')) console.log('（加了 --quick：還原演練與 Rust 那幾條沒跑）');

console.log(fail ? `招募 CRM 規則的檢查：${fail} 項沒過（共 ${pass + fail} 項）` : `招募 CRM 規則的檢查：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
