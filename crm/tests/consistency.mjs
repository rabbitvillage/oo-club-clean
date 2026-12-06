// 對照測試：同一條規則寫在好幾個地方（介面說明 API.md、路由表、狀態機、資料表、代碼表、設定、匯入標準），
// 這裡確認它們彼此一致。只讀檔案，不開伺服器、不連網路，一秒內跑完。
// 跑法（在專案根目錄）：node crm/tests/consistency.mjs
// 「檢查的檢查」在 meta-tests/risk/crm-rules.mjs：會在複本裡故意改壞一處，確認這裡抓得到。
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const crm = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(crm, p), 'utf8');
const api = read('API.md');
const routesRs = read('src/routes.rs');
const rulesRs = read('src/rules.rs');
const codesRs = read('src/codes.rs');
const settingsRs = read('src/settings.rs');
const cronRs = read('src/cron.rs');
const importRs = read('src/importer.rs') + read('src/imports.rs');
const wranglerToml = read('wrangler.toml');
// 所有 migration 照順序接起來（等於正式資料庫的樣子）
const sql = readdirSync(join(crm, 'migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => read(`migrations/${f}`))
  .join('\n');
const schema = JSON.parse(read('schema/creator-leads-1.0.schema.json'));
const standard = readFileSync(join(crm, '..', 'Docs/plan/業主交付版-創作者招募CRM-匯入格式標準.md'), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) pass++;
  else {
    fail++;
    console.log('✗', name, detail);
  }
};
const sameSet = (name, a, b) => {
  const A = new Set(a);
  const B = new Set(b);
  const onlyA = [...A].filter((x) => !B.has(x));
  const onlyB = [...B].filter((x) => !A.has(x));
  ok(name, A.size > 0 && !onlyA.length && !onlyB.length, `（只在前者：${onlyA.join('、') || '無'}；只在後者：${onlyB.join('、') || '無'}）`);
};
/** 從 start 那一段開始、到 end 之前（end 找不到就到檔尾） */
const between = (text, start, end) => {
  const i = text.indexOf(start);
  if (i < 0) throw new Error(`找不到「${start}」`);
  const j = text.indexOf(end, i + start.length);
  return text.slice(i, j < 0 ? undefined : j);
};
const quoted = (s, q = '"') => [...s.matchAll(new RegExp(`${q}([^${q}]*)${q}`, 'g'))].map((m) => m[1]);
const ticks = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

// ───── 1. 網址與角色：API.md ↔ routes.rs 的 ROUTES ↔ dispatch ─────
const ROLE = [
  ['管理員', 'Admin'],
  ['兩種', 'Any'],
];
const doc = new Map(); // "GET /api/x" → 角色
let section = '';
let roleCol = false;
for (const line of api.split('\n')) {
  const h = line.match(/^## (\d+)\./);
  if (h) {
    section = h[1];
    roleCol = false;
  }
  if (line.startsWith('| 方法與網址')) {
    roleCol = line.includes('| 角色 |');
    continue;
  }
  // 表格只看第一欄（回傳欄裡提到別的網址不算）
  const cells = line.split('|');
  const scan = line.startsWith('|') ? cells[1] : line;
  const found = [...scan.matchAll(/`(GET|POST|PATCH|PUT|DELETE) (\/api\/[^`\s]*)`/g)];
  if (!found.length) continue;
  let access = 'Any';
  if (section === '2') access = 'Public';
  else if (line.startsWith('|') && roleCol) {
    const cell = cells[2].trim();
    access = ROLE.find(([k]) => cell.startsWith(k))?.[1] ?? `看不懂的角色「${cell}」`;
  }
  for (const [, m, p] of found) {
    const key = `${m} ${p}`;
    ok(`API.md 同一個網址寫了兩種角色：${key}`, !doc.has(key) || doc.get(key) === access);
    doc.set(key, access);
  }
}
const routes = new Map(
  [...between(routesRs, 'pub const ROUTES', '];').matchAll(/r\("(\w+)", "([^"]+)", (\w+)\)/g)].map(([, m, p, a]) => [`${m} ${p}`, a]),
);
const arms = new Set([...between(routesRs, 'async fn dispatch', '_ => Err').matchAll(/\("(\w+)", "([^"]+)"\) =>/g)].map(([, m, p]) => `${m} ${p}`));
ok('讀得到 API.md 的網址', doc.size >= 60, `（${doc.size}）`);
ok('讀得到 routes.rs 的 ROUTES', routes.size >= 60, `（${routes.size}）`);
for (const [k, a] of doc) {
  ok(`API.md 有、ROUTES 沒有：${k}`, routes.has(k));
  if (routes.has(k)) ok(`角色不一致：${k}`, routes.get(k) === a, `（API.md：${a}；routes.rs：${routes.get(k)}）`);
}
for (const k of routes.keys()) {
  ok(`ROUTES 有、API.md 沒有：${k}`, doc.has(k));
  ok(`ROUTES 有、dispatch 沒有分支：${k}`, arms.has(k));
}
for (const k of arms) ok(`dispatch 有、ROUTES 沒有：${k}`, routes.has(k));

// ───── 2. 狀態機：rules.rs 的 EDGES ↔ 資料表 stage_edges；狀態 ↔ CHECK ↔ API.md ─────
const snake = (s) => s.replace(/[A-Z]/g, (c, i) => (i ? '_' : '') + c.toLowerCase());
const edgesRs = [...between(rulesRs, 'pub const EDGES', '];').matchAll(/e\((\w+), (\w+), Via::/g)].map(([, a, b]) => `${snake(a)}→${snake(b)}`);
const edgesSql = [...between(sql, 'INSERT INTO stage_edges', ';').matchAll(/\('(\w+)', '(\w+)'\)/g)].map(([, a, b]) => `${a}→${b}`);
ok('狀態機：rules.rs 的 EDGES 是 27 條、沒有重複', edgesRs.length === 27 && new Set(edgesRs).size === 27, `（${edgesRs.length}）`);
ok('狀態機：資料表 stage_edges 是 27 條、沒有重複', edgesSql.length === 27 && new Set(edgesSql).size === 27, `（${edgesSql.length}）`);
sameSet('狀態機：rules.rs 的 EDGES ↔ 資料表 stage_edges', edgesRs, edgesSql);
const stagesRs = [...between(rulesRs, 'impl Stage', 'pub fn parse').matchAll(/ => "(\w+)",/g)].map((m) => m[1]);

// ───── 2b. 建表順序：參照的表要先建 ─────
// D1 匯出的備份照建表順序寫，還原時參照的表還沒建就會失敗（「no such table」），備份等於還原不回去
const created = [];
for (const [, table, body] of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\)[^;\n]*;/g)) {
  for (const [, ref] of body.matchAll(/REFERENCES (\w+)/g)) {
    ok(`資料表的建立順序：${table} 參照的 ${ref} 要先建`, ref === table || created.includes(ref));
  }
  created.push(table);
}
ok('讀得到所有資料表', created.length >= 20, `（${created.length}）`);

// ───── 3. 代碼表：codes.rs ↔ 資料表 CHECK ↔ API.md 第 1 節 ↔ 匯入標準 ─────
const consts = new Map(
  [...codesRs.matchAll(/pub const (\w+): &\[&str\] =\s*&\[([^\]]*)\]/g)].map(([, n, body]) => [n, quoted(body)]),
);
const C = (n) => {
  if (!consts.has(n)) throw new Error(`codes.rs 沒有 ${n}`);
  return consts.get(n);
};
const minorReason = codesRs.match(/pub const EXCLUDE_REASON_MINOR: &str = "(\w+)"/)?.[1];
const checks = new Map();
// 表的結尾是「);」或「) WITHOUT ROWID;」
for (const [, table, body] of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\)[^;\n]*;/g)) {
  for (const [, col, checked, list] of body.matchAll(/^\s+(\w+)\s+TEXT[^\n]*?CHECK \((\w+) IN \(([^)]*)\)\)/gm)) {
    if (col === checked) checks.set(`${table}.${col}`, quoted(list, "'"));
  }
}
const S = (k) => {
  if (!checks.has(k)) throw new Error(`資料表沒有 ${k} 的代碼 CHECK`);
  return checks.get(k);
};
const dict = new Map(); // API.md 第 1 節：列名 → 代碼
for (const line of between(api, '## 1.', '## 2.').split('\n')) {
  if (!line.startsWith('| ') || line.startsWith('| 種類')) continue;
  const [, label, codes] = line.split('|').map((s) => s.trim());
  const name = label.replace(/`[^`]*`/g, '').trim();
  codes
    .replace(/（[^）]*）/g, '')
    .split('；')
    .forEach((part, i) => {
      const sub = part.match(/^`(\w+)`：/);
      dict.set(sub ? sub[1] : i ? `${name}#${i}` : name, ticks(part.replace(/^`\w+`：/, '')));
    });
}
const D = (k) => {
  if (!dict.has(k)) throw new Error(`API.md 第 1 節沒有「${k}」這一列`);
  return dict.get(k);
};
const colorLine = api.split('\n').find((l) => l.includes('`POST /api/tags`')) ?? '';
const apiColors = ticks(colorLine.match(/`color`：([^）]*)/)?.[1] ?? '');
const kindsAfter = (route) => {
  const line = api.split('\n').find((l) => l.includes(route)) ?? '';
  return ticks((line.match(/`kind`：(.*)$/)?.[1] ?? '').replace(/（[^）]*）/g, '').split('|')[0]);
};
const roles = [...between(rulesRs, 'impl Role', 'pub fn parse').matchAll(/ => "(\w+)",/g)].map((m) => m[1]);

// [名稱, 程式的代碼, [資料表欄位...], API.md 第 1 節的列（或直接給清單）]
const CODES = [
  ['狀態', stagesRs, ['creators.stage'], D('狀態')],
  ['平台', C('PLATFORMS'), ['creator_accounts.platform'], D('平台')],
  ['聯絡管道類型', C('CHANNEL_TYPES'), ['contact_channels.type', 'outreach_messages.channel_type'], D('聯絡管道')],
  ['管道狀態', C('CHANNEL_STATUSES'), ['contact_channels.status'], D('管道狀態')],
  ['聯絡方式出處', C('CONTACT_SOURCES'), ['contact_channels.source'], null],
  ['名單來源', C('SOURCES'), ['creators.source'], D('名單來源')],
  ['語言', C('LANGUAGES'), ['creators.language'], D('語言')],
  ['介面與模板語言', C('LOCALES'), ['users.locale', 'message_templates.language', 'outreach_messages.language'], null],
  ['分級', C('TIERS'), ['creators.tier'], D('分級')],
  ['婉拒原因', C('DECLINE_REASONS'), ['creators.decline_reason'], D('婉拒原因')],
  ['排除原因', [...C('EXCLUDE_REASONS'), minorReason], ['creators.exclude_reason'], D('排除原因')],
  ['疑似未成年原因', C('MINOR_REASONS'), [], D('疑似未成年原因')],
  ['不再聯絡原因', C('SUPPRESSION_REASONS'), ['suppressions.reason'], D('不再聯絡原因')],
  ['回覆分類', C('REPLY_CLASSES'), ['creators.latest_reply_class', 'replies.reply_class'], D('回覆分類')],
  ['外聯狀態', C('OUTREACH_STATUSES'), ['outreach_messages.status'], D('外聯狀態')],
  ['外聯方式', S('outreach_messages.send_method'), [], D('外聯方式')],
  ['寄送結果', S('outreach_messages.delivery'), [], D('寄送結果')],
  ['標籤顏色', C('TAG_COLORS'), ['tags.color'], apiColors],
  ['模板種類', C('TEMPLATE_KINDS'), ['message_templates.kind'], D('模板種類')],
  ['模板管道', C('TEMPLATE_CHANNELS'), ['message_templates.channel'], D('channel')],
  ['角色', roles, ['users.role'], null],
  ['系統通知種類', S('notices.kind'), [], kindsAfter('`GET /api/notices`')],
  ['收件匣種類', S('inbound_mail.kind'), [], kindsAfter('`GET /api/inbox`')],
];
for (const [name, code, cols, doc1] of CODES) {
  for (const col of cols) sameSet(`代碼表「${name}」：程式 ↔ 資料表 ${col}`, code, S(col));
  if (doc1) sameSet(`代碼表「${name}」：程式 ↔ API.md`, code, doc1);
}
for (const n of ['DNC_USER_REASONS', 'DNC_SYSTEM_REASONS']) {
  ok(`代碼表「${n}」都在不再聯絡原因裡`, C(n).every((x) => C('SUPPRESSION_REASONS').includes(x)));
}
ok('代碼表：不能外聯的管道狀態都是管道狀態', C('CHANNEL_UNUSABLE').every((x) => C('CHANNEL_STATUSES').includes(x)));

// 匯入標準：第 7.1 節的平台、JSON Schema 的 enum
const stdPlatforms = [...between(standard, '### 7.1', '### 7.2').matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
sameSet('代碼表「平台」：程式 ↔ 匯入標準第 7.1 節', C('PLATFORMS'), stdPlatforms);
const enums = [];
const walk = (v) => {
  if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === 'object') {
    if (Array.isArray(v.enum)) enums.push(v.enum);
    Object.values(v).forEach(walk);
  }
};
walk(schema);
const hasEnum = (list) => enums.some((e) => e.length === list.length && list.every((x) => e.includes(x)));
for (const [name, list] of [
  ['平台', C('PLATFORMS')],
  ['聯絡管道類型', C('CHANNEL_TYPES')],
  ['聯絡方式出處（manual 是 CRM 自己用的）', C('CONTACT_SOURCES').filter((x) => x !== 'manual')],
  ['語言', C('LANGUAGES')],
  ['分級', C('TIERS')],
  ['疑似未成年原因', C('MINOR_REASONS')],
]) {
  ok(`代碼表「${name}」：程式 ↔ JSON Schema 的 enum`, hasEnum(list));
}

// ───── 4. JSON Schema：crm/schema ↔ 匯入標準第 10 節 ─────
const sec10 = between(standard, '## 10.', '\n## 11.').match(/```json\n([\s\S]*?)\n```/);
ok('匯入標準第 10 節有 JSON Schema', !!sec10);
ok('JSON Schema：crm/schema 的檔 ↔ 匯入標準第 10 節（內容要一樣）', !!sec10 && isDeepStrictEqual(JSON.parse(sec10[1]), schema));

// ───── 5. 匯入的錯誤與警告代碼：標準第 9.2 節 ↔ 程式 ─────
const stdCodes = [...between(standard, '### 9.2', '\n## 10.').matchAll(/^\| ([EW]\d{3}) \|/gm)].map((m) => m[1]);
const usedCodes = [...importRs.matchAll(/"([EW]\d{3})"/g)].map((m) => m[1]);
sameSet('匯入代碼：標準第 9.2 節 ↔ importer.rs／imports.rs 用到的', stdCodes, usedCodes);
// 規劃書 P1 驗收：「第 9.2 節的每個代碼，都有一份會觸發它的樣本」——Rust 單元測試或整體測試裡要有人檢查這個代碼
const importerTests = read('src/importer.rs').split('#[cfg(test)]').slice(1).join('\n');
const triggered = new Set([...`${importerTests}\n${read('tests/api.mjs')}`.matchAll(/["']([EW]\d{3})["']/g)].map((m) => m[1]));
for (const c of stdCodes) ok(`匯入代碼都有測試觸發：${c}`, triggered.has(c));

// ───── 6. 設定：settings.rs 的預設值 ↔ API.md 第 11 節 ─────
const rsDefaults = new Map(
  [...between(settingsRs, 'impl Default for Settings', '\n}\n').matchAll(/^\s+(\w+): (.+),$/gm)].map(([, k, v]) => [
    k,
    v.replace(/^"(.*)"\.into\(\)$/, '$1').replace('String::new()', ''),
  ]),
);
const apiSettings = new Map(
  [...between(api, '設定的鍵', '## 12.').matchAll(/^\| `(\w+)` \| ([^|]+) \|/gm)].map(([, k, v]) => [
    k,
    v.trim().replace(/^`(.*)`$/, '$1').replace(/^空$/, ''),
  ]),
);
sameSet('設定的鍵：settings.rs ↔ API.md 第 11 節', [...rsDefaults.keys()], [...apiSettings.keys()]);
for (const [k, v] of rsDefaults) {
  if (apiSettings.has(k)) ok(`設定預設值不一致：${k}`, apiSettings.get(k) === v, `（程式：${v}；API.md：${apiSettings.get(k)}）`);
}

// ───── 7. 排程：cron.rs ↔ wrangler.toml ─────
const daily = cronRs.match(/DAILY_CRON: &str = "([^"]+)"/)?.[1];
const crons = quoted(wranglerToml.match(/^crons = \[(.*)\]$/m)?.[1] ?? '');
ok('排程：wrangler.toml 有每天那一條（cron.rs 的 DAILY_CRON）', !!daily && crons.includes(daily), `（${daily}；${crons.join('、')}）`);
ok('排程：wrangler.toml 有每小時那一條', crons.some((c) => c !== daily && /^\d+ \* \* \* \*$/.test(c)));

// ───── 8. 畫面字典（crm/site/i18n）↔ 後端代碼 ─────
// 後端回給畫面的代碼（狀態、原因、操作名稱、錯誤…），繁簡兩份字典都要有字；
// 查不到的話畫面只能顯示英文原文或後端的繁體訊息，簡體使用者就會看到英文或繁體。
const srcRs = readdirSync(join(crm, 'src'))
  .filter((f) => f.endsWith('.rs'))
  .sort()
  .map((f) => read(`src/${f}`))
  .join('\n');
const dictKeys = (f) => [...read(f).matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]);
const hant = dictKeys('site/i18n/zh-Hant.js');
const hans = dictKeys('site/i18n/zh-Hans.js');
ok('畫面字典：讀得到繁體與簡體的鍵', hant.length > 100 && hans.length > 100, `（${hant.length}、${hans.length}）`);
sameSet('畫面字典：繁體 ↔ 簡體的鍵', hant, hans);
const under = (p) => hant.filter((k) => k.startsWith(`${p}.`)).map((k) => k.slice(p.length + 1));
const uniq = (a) => [...new Set(a)];
// 稽核的操作名稱與對象：所有稽核都經過 web.rs 的 audit／audit_sql／audit_stmt
const auditActions = uniq([
  ...[...srcRs.matchAll(/\baudit(?:_sql|_stmt)?\(\s*"(\w+)"/g)].map((m) => m[1]),
  ...[...srcRs.matchAll(/let action = if [^{]*\{ "(\w+)" \} else \{ "(\w+)" \}/g)].flatMap((m) => [m[1], m[2]]),
]);
const auditEntities = uniq([...srcRs.matchAll(/\baudit(?:_sql|_stmt)?\(\s*(?:"\w+"|\w+),\s*Some\("(\w+)"\)/g)].map((m) => m[1]));
const guardNames = [...between(rulesRs, 'pub enum Guard', '}').matchAll(/^\s+(\w+),$/gm)].map((m) => snake(m[1]));
const blockCodes = uniq([...rulesRs.matchAll(/blocked_code = Some\("(\w+)"\)|Via::\w+ => "(\w+)"/g)].map((m) => m[1] ?? m[2]));
const errCodes = uniq([...srcRs.matchAll(/ApiError::new\(\d+, "(\w+)"/g)].map((m) => m[1]));
// 整批不收的匯入報告的狀態（imports.rs 的 rejected()：只在回應裡，不存進資料表）
const rejectedStatus = importRs.match(/fn rejected\([\s\S]*?"status": "(\w+)"/)?.[1];
const phKeys = [...read('src/template.rs').matchAll(/Placeholder \{ key: "(\w+)"/g)].map((m) => m[1]);
// [字典前綴, 後端代碼, 這個前綴底下是不是只放代碼（是：要一模一樣，多的是猜錯的；否：前綴底下也有別的字，只要求代碼都在）]
const UI = [
  ['stage', stagesRs, true],
  ['platform', C('PLATFORMS'), true],
  ['idtype', C('CHANNEL_TYPES'), false],
  ['chs', C('CHANNEL_STATUSES'), true],
  ['chsrc', C('CONTACT_SOURCES'), true],
  ['source', C('SOURCES'), true],
  ['lang', C('LANGUAGES'), true],
  ['decline', C('DECLINE_REASONS'), true],
  ['exclude', [...C('EXCLUDE_REASONS'), minorReason], true],
  ['minor', C('MINOR_REASONS'), false],
  ['dnc', C('SUPPRESSION_REASONS'), false],
  ['reply', C('REPLY_CLASSES'), false],
  ['ostatus', C('OUTREACH_STATUSES'), true],
  ['method', S('outreach_messages.send_method'), true],
  ['delivery', S('outreach_messages.delivery'), true],
  ['color', C('TAG_COLORS'), true],
  ['tkind', C('TEMPLATE_KINDS'), true],
  ['tchan', C('TEMPLATE_CHANNELS'), true],
  ['role', roles, true],
  ['nkind', S('notices.kind'), true],
  ['mkind', S('inbound_mail.kind'), true],
  ['mstatus', S('inbound_mail.status'), true],
  // 匯入批次的狀態，再加上整批不收時報告的 rejected（imports.rs 的 rejected()：只在回應裡，不存進資料表）
  ['istatus', [...S('import_batches.status'), rejectedStatus].filter(Boolean), true],
  ['isum', S('import_rows.result'), false],
  ['liftst', S('dnc_lift_requests.status'), true],
  ['handoff', S('creators.handoff_status'), true],
  ['review', S('creators.review_status'), false],
  ['rsource', S('replies.source'), true],
  ['guard', guardNames, true],
  ['guardfail', guardNames, true],
  ['blocked', blockCodes, true],
  ['act', auditActions, true],
  ['entity', auditEntities, true],
  ['icode', stdCodes, true],
  ['ph', phKeys, true],
  ['err', errCodes, false],
];
for (const [p, codes, exact] of UI) {
  if (!codes.length) {
    ok(`畫面字典「${p}.」：後端那邊抓不到任何代碼（這段檢查的寫法要更新）`, false);
    continue;
  }
  if (exact) sameSet(`畫面字典「${p}.」↔ 後端代碼`, under(p), codes);
  else for (const c of codes) ok(`畫面字典缺「${p}.${c}」`, hant.includes(`${p}.${c}`));
}

console.log(`對照：${pass} 項通過、${fail} 項失敗`);
process.exit(fail ? 1 : 0);
