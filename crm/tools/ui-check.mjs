#!/usr/bin/env node
// 招募 CRM 畫面檢查：用無畫面瀏覽器（repo 的 tools/browser.mjs）把每一頁在電腦（1440×900）與手機（390×844）各走一遍，
// 截圖，並打開主要的表單、拖曳看板、上傳匯入檔。頁面上有程式錯誤、CSP 擋下東西、畫面出現沒翻譯的字典鍵，就算失敗。
//
// 用法：
//   node crm/tools/ui-check.mjs
//       自己在隨機埠號啟動假後端（crm/tools/mock-api.mjs），整套流程都跑，包含會改資料的動作（假資料，跑完就丟）
//   CRM_URL=http://localhost:8787 CRM_EMAIL=… CRM_PASSWORD=… CRM_TOTP_SECRET=… node crm/tools/ui-check.mjs
//       檢查真的後端：只看畫面、打開表單再關掉，不送出任何會改資料的動作。
//       要連招募員的畫面一起看，再給 CRM_RECRUITER_EMAIL、CRM_RECRUITER_PASSWORD、CRM_RECRUITER_TOTP_SECRET
//   CRM_SHOTS=/某個資料夾   截圖放哪裡（預設：系統暫存資料夾/crm-ui-check）
//   ONLY=static|desktop|phone|recruiter|enroll|hans   只跑其中一段（可以用逗號連起來）
//       hans：用簡體把每一頁在電腦與手機各走一遍（主要流程是繁體）
// 全部通過回傳 0，有問題回傳 1，並列出每個問題發生在哪一步；最後印出電腦／手機 × 繁體／简体各幾張截圖通過。
import { mkdirSync, readdirSync, unlinkSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { open } from '../../tools/browser.mjs';
import { createMock, MOCK, totp } from './mock-api.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(HERE, '../site');
const REAL = !!process.env.CRM_URL;
const ONLY = new Set(String(process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean));
const want = (part) => !ONLY.size || ONLY.has(part);
const SHOTS = process.env.CRM_SHOTS || join(tmpdir(), 'crm-ui-check');
const CRED = {
  admin: { email: process.env.CRM_EMAIL || MOCK.admin, password: process.env.CRM_PASSWORD || MOCK.password, secret: process.env.CRM_TOTP_SECRET || MOCK.totpSecret },
  recruiter: process.env.CRM_RECRUITER_EMAIL
    ? { email: process.env.CRM_RECRUITER_EMAIL, password: process.env.CRM_RECRUITER_PASSWORD || '', secret: process.env.CRM_RECRUITER_TOTP_SECRET || '' }
    : REAL ? null : { email: MOCK.recruiter, password: MOCK.password, secret: MOCK.totpSecret },
};
if (REAL && (!process.env.CRM_EMAIL || !process.env.CRM_PASSWORD || !process.env.CRM_TOTP_SECRET)) {
  console.error('檢查真的後端時要給 CRM_EMAIL、CRM_PASSWORD、CRM_TOTP_SECRET');
  process.exit(2);
}

const HANT = (await import(pathToFileURL(join(SITE, 'i18n/zh-Hant.js')).href)).default;
const HANS = (await import(pathToFileURL(join(SITE, 'i18n/zh-Hans.js')).href)).default;
// 字典鍵的第一段（nav、stage、err…）：畫面上出現「這些開頭.xxx」的字，就是忘了翻譯
const KEY_PREFIXES = [...new Set(Object.keys(HANT).map((k) => k.split('.')[0]))];

const problems = [];
const shots = [];
const problem = (where, msg) => problems.push({ where, msg: String(msg).slice(0, 700) });
// 每張截圖一筆：哪種螢幕、哪個語言、這張（連同它之前的動作）有沒有出問題
const results = [];
// 繁體字典裡的一段字 → 同一個鍵的簡體字（簡體畫面上找按鈕用）
const hs = (hant) => { const k = Object.keys(HANT).find((x) => HANT[x] === hant); return k ? HANS[k] : hant; };

// 簡體字典裡不該出現只有繁體才用的字（挑兩邊寫法不同的常用字）
const TRAD_ONLY = '們這個來說時開關與為對會發後讓點號裡還過進動錄單聯絡審標籤匯設帳戶將從無應該處數據機構員級視訊頁網際護閱讀寫輸傳狀態選擇刪編輯儲確認種類條總計劃題範圍項顯隱預覽紀資憑證驗碼許權複製擁轉換頭幫鍵間週約東現實體學習測試環載語簡區況閉細節則規雜湊濾篩尋給錯誤廣場經營歡觀書館爭議兩邊誰並願請團隊產業報導舊佈負責統遞減壓縮歷蹤異務讚閒鐘線濃層';
function hansScriptCheck() {
  for (const [k, v] of Object.entries(HANS)) {
    const hit = [...new Set([...String(v)].filter((c) => TRAD_ONLY.includes(c)))];
    if (hit.length) problem('static/簡體字典', `${k} 有繁體字「${hit.join('')}」：${v}`);
  }
}

// ===== 1. 字典檢查（不用瀏覽器） =====
async function staticChecks() {
  const hant = HANT;
  const hans = HANS;
  const a = new Set(Object.keys(hant));
  const b = new Set(Object.keys(hans));
  for (const k of a) if (!b.has(k)) problem('static/i18n', `簡體字典少了：${k}`);
  for (const k of b) if (!a.has(k)) problem('static/i18n', `繁體字典少了：${k}`);
  const params = (s) => [...String(s).matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort().join(',');
  for (const k of a) if (b.has(k) && params(hant[k]) !== params(hans[k])) problem('static/i18n', `繁簡參數不一樣：${k}`);
  for (const [k, v] of Object.entries(hans)) if (!String(v).trim()) problem('static/i18n', `簡體是空的：${k}`);
  for (const [k, v] of Object.entries(hant)) if (!String(v).trim()) problem('static/i18n', `繁體是空的：${k}`);
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js')) files.push(p); } };
  walk(join(SITE, 'js'));
  let used = 0;
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/(^|\s)\/\/.*$/gm, '$1');
    for (const m of src.matchAll(/\b(?:t|has)\(\s*'([^']+)'/g)) {
      used += 1;
      if (!a.has(m[1])) problem('static/i18n', `程式用到但字典沒有：${m[1]}（${f.slice(SITE.length + 1)}）`);
    }
    if (/\son[a-z]+\s*=\s*["']/.test(src) && /innerHTML|insertAdjacentHTML/.test(src)) problem('static/csp', `可能有寫在 HTML 字串裡的事件（CSP 會擋）：${f.slice(SITE.length + 1)}`);
  }
  const html = readFileSync(join(SITE, 'index.html'), 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) problem('static/csp', 'index.html 有內嵌的 <script>（CSP 會擋）');
  if (/\son[a-z]+=/i.test(html)) problem('static/csp', 'index.html 有內嵌的事件處理（CSP 會擋）');
  console.log(`字典：繁 ${a.size} 鍵、簡 ${b.size} 鍵；程式裡直接寫出的鍵 ${used} 處`);
}

// ===== 2. 瀏覽器 =====
// 每頁載入時先放好：收集錯誤、找按鈕、檢查畫面上有沒有沒翻譯的鍵
const INIT = String.raw`(() => {
  if (window.__errs) return;
  const KEY_RE = new RegExp('^(' + ${JSON.stringify(KEY_PREFIXES.join('|'))} + ')[.][A-Za-z0-9_.-]+$');
  window.__errs = [];
  const fmt = (a) => a.map((x) => (x && x.stack) ? x.stack : (x && typeof x === 'object') ? (() => { try { return JSON.stringify(x); } catch (e) { return String(x); } })() : String(x)).join(' ').slice(0, 600);
  for (const k of ['error', 'warn']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => { window.__errs.push('console.' + k + ': ' + fmt(a)); orig(...a); };
  }
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) window.__errs.push('資源載入失敗：' + (t.src || t.href || t.tagName));
    else window.__errs.push('error: ' + ((e.error && e.error.stack) || e.message));
  }, true);
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('unhandledrejection: ' + ((e.reason && e.reason.stack) || e.reason)));
  document.addEventListener('securitypolicyviolation', (e) => window.__errs.push('CSP 擋下：' + e.violatedDirective + ' ' + (e.blockedURI || '') + ' ' + (e.sourceFile || '') + ':' + (e.lineNumber || '')));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none';
  };
  window.__scope = (within) => {
    if (within === 'sheet') { const s = [...document.querySelectorAll('.sheet-root.open')].pop(); return s ? [s] : []; }
    if (within === 'menu') { const s = [...document.querySelectorAll('.menu-root')].pop(); return s ? [s] : []; }
    if (within) return [...document.querySelectorAll(within)];
    return [document];
  };
  window.__find = (text, within, exact) => {
    const sel = 'button, a[href], [role=tab], [role=menuitem], [role=button], label, .lrow, .tile, .action-opt, .chip, summary';
    const hits = [];
    for (const sc of window.__scope(within)) for (const el of sc.querySelectorAll(sel)) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (el.closest('.sheet-root.closing, .view-exit, [hidden]')) continue;
      if (!visible(el)) continue;
      const txt = norm(el.textContent);
      const al = el.getAttribute('aria-label') || '';
      if (exact ? (txt === text || al === text) : (txt.includes(text) || al === text)) hits.push(el);
    }
    hits.sort((a, b) => norm(a.textContent).length - norm(b.textContent).length);
    return hits[0] || null;
  };
  // 畫面上不該出現的字：沒翻譯的字典鍵、undefined、NaN、[object Object]
  window.__lint = () => {
    const bad = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const s = n.nodeValue.trim();
      if (!s || !n.parentElement || !visible(n.parentElement)) continue;
      if (n.parentElement.closest('textarea, input, script, style, .tpl-preview, .mail-body, .tl-body, pre, code, .audit-detail')) continue;
      const shut = n.parentElement.closest('details:not([open])');
      if (shut && !n.parentElement.closest('summary')) continue;
      if (KEY_RE.test(s)) bad.add('沒翻譯的鍵：' + s);
      if (/(^|[^\w@.])(undefined|NaN|null)([^\w@.]|$)|\[object Object\]/.test(s)) bad.add('怪字：' + s.slice(0, 80));
    }
    return [...bad];
  };
})();`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastWindow = new Map();
async function freshCode(cred) {
  // 同一個 30 秒裡用過的驗證碼，真的後端可能不收第二次：等到下一個 30 秒
  const w = Math.floor(Date.now() / 30000);
  if (lastWindow.get(cred.email) === w) await sleep(30000 - (Date.now() % 30000) + 300);
  else if (Date.now() % 30000 > 28500) await sleep(30000 - (Date.now() % 30000) + 300);
  lastWindow.set(cred.email, Math.floor(Date.now() / 30000));
  return totp(cred.secret);
}

async function startPage(prefix, { width, height, dpr = 1, url, locale }) {
  // locale：開頁前先把繁簡寫進 localStorage（跟使用者在這台電腦切換一樣，不會改到帳號設定）
  const init = locale ? `try { localStorage.setItem('crm.locale', ${JSON.stringify(locale)}); } catch { /* 存不了 */ }\n;${INIT}` : INIT;
  const b = await open({ url, width, height, dpr, wait: 300, init });
  const vp = width >= 760 ? 'desktop' : 'phone';
  let mark = problems.length;
  let last = null;
  let n = 0;
  let step = 'open';
  const P = {
    b,
    get step() { return step; },
    set step(v) { step = v; },
    run: (js) => b.run(js),
    async waitFor(expr, timeout = 8000, label) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        try { if (await b.run(`return !!(${expr});`)) return true; } catch { /* 頁面換頁中 */ }
        await sleep(80);
      }
      problem(`${prefix}/${step}`, `等不到：${label || expr}`);
      return false;
    },
    async settle(extra = 400) {
      await P.waitFor(`!document.querySelector('#app.booting') && !(document.querySelector('#view-host > .view:not(.view-exit)') || document.body).querySelector('.spinner, .skel')`, 12000, '載入完成');
      await sleep(extra);
    },
    async go(hash, name) {
      step = name || hash;
      await b.run(`document.querySelectorAll('#view-host > .view').forEach((v) => { v.dataset.old = '1'; });
        if (location.hash === ${JSON.stringify(hash)}) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = ${JSON.stringify(hash)};`);
      await P.waitFor(`[...document.querySelectorAll('#view-host > .view')].some((v) => !v.dataset.old && !v.classList.contains('view-exit')) && !document.querySelector('#view-host > .view.view-exit')`, 12000, `換到 ${hash}`);
      await P.settle();
      await P.collect();
    },
    async load(url, name) {
      step = name || url;
      // 只差 # 後面的話，設定 location.href 不會重新載入：那時要自己 reload
      await b.run(`setTimeout(() => { const u = new URL(${JSON.stringify(url)}, location.href);
        if (u.origin === location.origin && u.pathname === location.pathname && u.search === location.search) { history.replaceState(null, '', u.href); location.reload(); }
        else location.href = u.href; }, 0); return true;`).catch(() => {});
      await sleep(600);
      await P.waitFor(`document.readyState === 'complete' && !document.querySelector('#app.booting') && (document.querySelector('#view-host > .view') || document.querySelector('.auth-card'))`, 15000, `載入 ${url}`);
      await P.settle();
      await P.collect();
    },
    async shot(name) {
      n += 1;
      const file = join(SHOTS, `${prefix}-${String(n).padStart(2, '0')}-${name}.png`);
      await b.shot(file);
      shots.push(file);
      const lint = await b.run('return window.__lint ? window.__lint() : [];').catch(() => []);
      for (const m of lint) problem(`${prefix}/${name}`, m);
      await P.collect(name);
      const lang = await b.run('return document.documentElement.lang;').catch(() => '?');
      last = { vp, lang, file: `${prefix}-${String(n).padStart(2, '0')}-${name}`, bad: problems.length - mark };
      results.push(last);
      mark = problems.length;
      return file;
    },
    async clickEl(jsExpr, label) {
      const p = await b.run(`const el = (${jsExpr}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`).catch(() => null);
      if (!p) { problem(`${prefix}/${step}`, `找不到可以按的：${label}`); return false; }
      await sleep(80);
      await b.click(p.x, p.y);
      return true;
    },
    click: (text, { within, exact } = {}) => P.clickEl(`window.__find(${JSON.stringify(text)}, ${JSON.stringify(within || null)}, ${!!exact})`, text),
    clickSel: (sel) => P.clickEl(`document.querySelector(${JSON.stringify(sel)})`, sel),
    async fill(sel, value, within) {
      const ok = await b.run(`const sc = window.__scope(${JSON.stringify(within || null)}); let el = null; for (const s of sc) { el = s.querySelector(${JSON.stringify(sel)}); if (el) break; }
        if (!el) return false; el.focus();
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
      if (!ok) problem(`${prefix}/${step}`, `找不到欄位：${sel}`);
      return ok;
    },
    async sheet(label = '對話框打開') {
      const ok = await P.waitFor(`document.querySelector('.sheet-root.open .sheet')`, 5000, label);
      await sleep(460);
      return ok;
    },
    async closeSheets() {
      for (let i = 0; i < 5; i++) {
        const left = await b.run(`return document.querySelectorAll('.sheet-root.open, .menu-root').length;`).catch(() => 0);
        if (!left) break;
        await b.key('Escape');
        await sleep(420);
      }
      await P.collect();
    },
    async scrollShot(name, frac = 0.8) {
      const more = await b.run(`const before = scrollY; window.scrollTo(0, scrollY + innerHeight * ${frac}); return scrollY > before;`);
      if (!more) return;
      await sleep(350);
      await P.shot(name);
      await b.run('window.scrollTo(0, 0);');
      await sleep(250);
    },
    // 用頁面自己的 cookie 叫 API（只讀）
    api: (path) => b.run(`const r = await fetch(${JSON.stringify(path)}, { headers: { Accept: 'application/json' }, credentials: 'same-origin' }); return r.ok ? r.json() : null;`),
    async collect(where) {
      const errs = await b.run('return (window.__errs || []).splice(0);').catch(() => []);
      const ex = b.errors.splice(0);
      for (const m of new Set([...errs, ...ex])) problem(`${prefix}/${where || step}`, m);
    },
    close() {
      // 最後一張截圖之後才出的問題，算在最後一張頭上
      if (problems.length > mark) {
        if (last) last.bad += problems.length - mark;
        else results.push({ vp, lang: locale || 'zh-Hant', file: `${prefix}（沒有截圖）`, bad: problems.length - mark });
        mark = problems.length;
      }
      b.close();
    },
  };
  return P;
}

// 深色：把 CSS 裡 prefers-color-scheme: dark 的規則直接套上（無畫面瀏覽器這裡沒辦法切系統深色模式）
const FORCE_DARK = `for (const sheet of document.styleSheets) {
  let rules; try { rules = sheet.cssRules; } catch { continue; }
  const add = [];
  for (const r of rules) if (r.media && /prefers-color-scheme:\\s*dark/.test(r.media.mediaText)) for (const x of r.cssRules) add.push(x.cssText);
  for (const css of add) sheet.insertRule(css, sheet.cssRules.length);
}
document.documentElement.style.colorScheme = 'dark';
return true;`;

async function login(P, cred, { shotTotp = true } = {}) {
  P.step = 'login';
  await P.waitFor(`document.querySelector('.auth-card input[type=email]')`, 10000, '登入表單');
  await P.fill('input[type=email]', cred.email);
  await P.fill('input[type=password]', cred.password);
  await P.clickSel('.auth-card form button[type=submit]');
  await P.waitFor(`document.querySelector('.auth-card .code-input')`, 10000, '驗證碼欄位');
  await sleep(450);
  if (shotTotp) await P.shot('login-totp');
  await P.fill('.code-input', await freshCode(cred));
  await P.waitFor(`!document.querySelector('#app.bare') && !location.hash.startsWith('#/login') && document.querySelector('#view-host > .view:not(.view-exit)')`, 12000, '登入後進首頁');
  await P.settle();
}

async function safely(P, name, fn) {
  try { P.step = name; await fn(); } catch (e) { problem(`${P ? P.step : name}`, `檢查程式自己出錯：${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`); }
}

// 匯入用的測試檔：新增、錯誤、靠帳號名稱對上、疑似未成年、命中不再聯絡都有
function importFixture() {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const at = iso(Date.now() - 2 * 3600e3);
  const stamp = Date.now().toString(36);
  const rec = (i, extra) => ({ record_key: `r-${String(i).padStart(4, '0')}`, kind: 'candidate', collected_at: at, ...extra });
  const x = (uid, handle, extra = {}) => ({ platform: 'x', user_id: uid, handle, profile_url: `https://x.com/${handle}`, ...extra });
  const records = [
    rec(1, { accounts: [x('1777000001', 'ink_lantern', { display_name: '墨燈', bio: '插畫｜台北', followers_count: 15200 })], contacts: [{ type: 'email', value: 'Ink.Lantern@Example.com ', source_url: 'https://x.com/ink_lantern', source: 'bio', for_business: true }], language: 'zh-Hant', tier: 'A', score: 86, topics: ['插畫'] }),
    rec(2, { accounts: [x('1777000002', 'paper_moon_tw', { display_name: '紙月亮' })], contacts: [{ type: 'telegram', value: 't.me/PaperMoonTW', source_url: 'https://x.com/paper_moon_tw', source: 'link_page' }], tier: 'B', score: 71 }),
    rec(3, { accounts: [x('1777000003', 'bad_mail_artist')], contacts: [{ type: 'email', value: 'biz@@example.com', source_url: 'https://x.com/bad_mail_artist' }] }),
    rec(4, { accounts: [{ platform: 'instagram', handle: 'momo_cos', profile_url: 'https://www.instagram.com/momo_cos', bio: 'Cosplay｜接案請私訊（新簡介）' }] }),
    { record_key: 'r-0005', kind: 'suspected_minor', collected_at: at, accounts: [{ platform: 'x', user_id: '1777000005', handle: 'little_sketch' }], minor_reason_codes: ['school_level'] },
    rec(6, { accounts: [x('1777000006', 'again_person')], contacts: [{ type: 'email', value: 'again@example.net', source_url: 'https://x.com/again_person' }] }),
    rec(7, { accounts: [x('1777000007', 'cloud_atelier', { display_name: '雲工坊' })], contacts: [{ type: 'line', value: 'https://line.me/ti/p/~cloudatelier', source_url: 'https://x.com/cloud_atelier' }], tier: 'B', score: 66, pinned_note: '這是沒定義的欄位' }),
    rec(8, { accounts: [x('1777000008', 'night_tram', { display_name: '夜行電車' })], tier: 'C', score: 52 }),
  ];
  const doc = { format: 'creator-leads', format_version: '1.0', batch: { batch_id: `x-collector-uicheck-${stamp}`, collector: 'x-collector', collector_version: '0.5.1', generated_at: iso(Date.now() - 3600e3), record_count: records.length, campaign: '2026-12 台灣原創' }, records };
  const file = join(tmpdir(), `${doc.batch.batch_id}.json`);
  writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
}

// ===== 電腦版：管理員 =====
async function desktopAdmin(base) {
  const P = await startPage('d', { width: 1440, height: 900, url: `${base}/#/login` });
  try {
    await safely(P, 'login', async () => {
      await P.settle();
      await P.shot('login');
      await login(P, CRED.admin);
      await P.shot('home');
      await P.scrollShot('home-2');
    });
    const ids = (await P.run(`const j = async (u) => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); return r.ok ? r.json() : { items: [] }; };
      const rep = (await j('/api/creators?stage=replied&limit=1&sort=-updated_at')).items[0];
      const qual = (await j('/api/creators?stage=qualified&has_channel=1&limit=1&sort=-score')).items[0];
      const any = (await j('/api/creators?limit=1')).items[0];
      const imps = (await j('/api/imports')).items || [];
      return { replied: (rep || any || {}).id, qualified: (qual || any || {}).id, imported: (imps.find((i) => i.status === 'committed') || imps[0] || {}).id, rejected: (imps.find((i) => i.status === 'rejected') || {}).id };`).catch(() => null)) || {};

    for (const [name, hash] of [
      ['workbench', '#/workbench'], ['workbench-follow-up', '#/workbench?mode=follow_up'], ['board', '#/board'], ['list', '#/creators'],
      ['list-filtered', '#/creators?stage=contacted,replied&sort=-score'],
      ['imports', '#/imports'], ...(ids.imported ? [['import-report', `#/imports/${ids.imported}`]] : []), ...(ids.rejected ? [['import-rejected', `#/imports/${ids.rejected}`]] : []),
      ['templates', '#/templates'], ['dnc', '#/dnc'], ['dnc-lifts', '#/dnc?tab=lifts'], ['inbox', '#/inbox'], ['notices', '#/notices'],
      ['users', '#/users'], ['settings', '#/settings'], ['audit', '#/audit'], ['me', '#/me'],
    ]) {
      await safely(P, name, async () => { await P.go(hash, name); await P.shot(name); });
    }
    await safely(P, 'settings-2', () => P.go('#/settings', 'settings').then(() => P.scrollShot('settings-2')));

    // 創作者：六個分頁
    if (ids.replied) {
      await safely(P, 'creator', async () => {
        await P.go(`#/creators/${ids.replied}`, 'creator');
        await P.shot('creator');
        await P.scrollShot('creator-2');
        for (const [label, name] of [['平台帳號', 'accounts'], ['聯絡管道', 'channels'], ['外聯與回覆', 'outreach'], ['標籤與備註', 'tags'], ['歷史', 'history']]) {
          P.step = `creator-${name}`;
          await P.click(label, { within: '.view:not(.view-exit) .segmented' });
          await sleep(500);
          await P.shot(`creator-${name}`);
        }
        await P.click('概覽', { within: '.view:not(.view-exit) .segmented' });
        await sleep(300);
        P.step = 'creator-more-menu';
        await P.click('更多動作', { within: '.view:not(.view-exit)' });
        await sleep(350);
        await P.shot('creator-more-menu');
        await P.closeSheets();
      });
    }
    // 寫外聯：選管道與模板 → 草稿 → 寄出（假後端才真的寄）
    if (ids.qualified) {
      await safely(P, 'composer', async () => {
        await P.go(`#/creators/${ids.qualified}`, 'creator-qualified');
        await P.shot('creator-qualified');
        await P.click('寫外聯');
        await P.sheet('外聯視窗');
        await P.shot('composer-pick');
        if (!REAL) {
          await P.click('建立草稿', { within: 'sheet' });
          await P.waitFor(`document.querySelector('.sheet-root.open textarea.body')`, 6000, '草稿編輯');
          await sleep(500);
          await P.shot('composer-draft');
          await P.run(`const ta = document.querySelector('.sheet-root.open textarea.body'); ta.value = ta.value.split('{具體觀察}').join('最近那張雨夜街景的光影很有味道。'); ta.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
          await P.waitFor(`(() => { const b = [...document.querySelectorAll('.sheet-root.open .sheet-foot button')].find((x) => /寄出|已寄出/.test(x.textContent)); return b && !b.disabled; })()`, 8000, '寄出按鈕可以按');
          await sleep(300);
          await P.shot('composer-ready');
          const isEmail = await P.run(`return !![...document.querySelectorAll('.sheet-root.open .sheet-foot button')].find((x) => x.textContent.trim().endsWith('寄出') && !x.textContent.includes('已'));`);
          await P.click(isEmail ? '寄出' : '已寄出', { within: '.sheet-root.open .sheet-foot', exact: true });
          await P.waitFor(`!document.querySelector('.sheet-root.open')`, 8000, '寄出後關閉視窗');
          await P.settle();
          await P.shot('creator-after-send');
        } else {
          await P.closeSheets();
        }
        await P.click('移到…');
        await P.sheet('移到…');
        await P.shot('transition-picker');
        await P.closeSheets();
      });
    }
    // 名單：篩選、手動新增、批次
    await safely(P, 'list-sheets', async () => {
      await P.go('#/creators', 'list');
      await P.click('篩選', { within: '.view:not(.view-exit) .toolbar' });
      await P.sheet('篩選');
      await P.shot('list-filters');
      await P.closeSheets();
      await P.click('新增創作者');
      await P.sheet('手動新增');
      await P.shot('add-creator');
      await P.closeSheets();
      await P.clickSel('.view:not(.view-exit) table.table tbody tr:nth-child(1) td.cb input');
      await P.clickSel('.view:not(.view-exit) table.table tbody tr:nth-child(2) td.cb input');
      await sleep(500);
      await P.shot('list-bulk');
      if (!REAL) {
        await P.click('加標籤', { within: '.bulkbar' });
        await P.sheet('批次加標籤');
        await P.shot('bulk-tag');
        await P.closeSheets();
      }
      await P.click('取消選取', { within: '.bulkbar' });
      await sleep(300);
    });
    // 看板：拖到不能放的欄（變暗、寫原因），再拖到「婉拒」（跳出原因表單）
    await safely(P, 'board-drag', async () => {
      await P.go('#/board', 'board');
      const g = await P.run(`const card = document.querySelector('.col[data-stage="contacted"] .bcard');
        const col = document.querySelector('.col[data-stage="replied"]');
        if (!card || !col) return null;
        card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const r = card.getBoundingClientRect(); const c = col.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + 20, tx: c.left + c.width / 2, ty: Math.min(c.top + 160, innerHeight - 90) };`);
      if (!g) { problem('d/board-drag', '看板上找不到「已聯絡」的卡片或「已回覆」欄'); return; }
      const dragging = P.b.drag(g.x, g.y, g.tx, g.ty, 40);
      await sleep(560);
      await P.shot('board-dragging');
      await dragging;
      await sleep(700);
      await P.shot('board-drop-blocked');
      if (REAL) return;
      const g2 = await P.run(`const card = document.querySelector('.col[data-stage="replied"] .bcard');
        const zone = document.querySelector('.ended-zone[data-stage="declined"]');
        if (!card || !zone) return null;
        zone.scrollIntoView({ block: 'nearest', inline: 'end', behavior: 'instant' });
        const r = card.getBoundingClientRect(); const z = zone.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + 20, tx: z.left + z.width / 2, ty: z.top + z.height / 2, seen: r.left >= 0 && r.right <= innerWidth };`);
      if (!g2) { problem('d/board-drag', '找不到「已回覆」的卡片或「婉拒」區'); return; }
      if (!g2.seen) problem('d/board-drag', '「已回覆」欄和「已結束」欄在 1440 寬的畫面上沒辦法同時看到');
      await P.b.drag(g2.x, g2.y, g2.tx, g2.ty, 30);
      await P.sheet('婉拒原因表單');
      await P.shot('board-drop-form');
      await P.closeSheets();
      await sleep(500);
      await P.shot('board-after-cancel');
    });
    // 匯入：上傳 → 預覽報告 → 提交（分段）→ 收回
    if (!REAL) {
      await safely(P, 'import-flow', async () => {
        await P.go('#/imports', 'imports');
        await P.b.files('#import-file', [importFixture()]);
        await P.waitFor(`/^#\\/imports\\/\\d+/.test(location.hash) && document.querySelector('#view-host > .view:not(.view-exit) .sumgrid, #view-host > .view:not(.view-exit) .stackbar')`, 12000, '預覽報告');
        await P.settle();
        await P.shot('import-preview');
        await P.scrollShot('import-preview-2');
        await P.click('確認匯入', { within: '.view:not(.view-exit)' });
        await P.sheet('確認匯入');
        await P.click('確認匯入', { within: 'sheet' });
        await P.waitFor(`document.querySelector('#view-host > .view:not(.view-exit)') && /已匯入/.test(document.querySelector('#view-host > .view:not(.view-exit)').textContent) && !document.querySelector('.sheet-root.open')`, 15000, '匯入完成');
        await P.settle();
        await P.shot('import-committed');
        await P.click('收回這一批', { within: '.view:not(.view-exit)' });
        await P.sheet('收回確認');
        await P.shot('import-revert-confirm');
        await P.closeSheets();
      });
    }
    // 其他頁的表單
    await safely(P, 'templates-sheet', async () => {
      await P.go('#/templates', 'templates');
      await P.click('首訊・Email', { within: '.view:not(.view-exit)' }) || await P.clickSel('.view:not(.view-exit) .lrow');
      await P.sheet('模板編輯');
      await P.shot('template-editor');
      await P.closeSheets();
      await P.click('新增模板');
      await P.sheet('新增模板');
      await P.shot('template-new');
      await P.closeSheets();
    });
    await safely(P, 'dnc-sheet', async () => {
      await P.go('#/dnc', 'dnc');
      await P.click('加入不再聯絡', { within: '.view:not(.view-exit) .page-actions' });
      await P.sheet('加入不再聯絡');
      await P.shot('dnc-add');
      await P.closeSheets();
    });
    await safely(P, 'inbox-assign', async () => {
      await P.go('#/inbox', 'inbox');
      const has = await P.run(`return !!window.__find('配對', '.view:not(.view-exit)');`);
      if (!has) return;
      await P.click('配對', { within: '.view:not(.view-exit)' });
      await P.sheet('配對');
      await P.fill('input[type=search], input', 'arin', 'sheet');
      await sleep(900);
      await P.shot('inbox-assign');
      await P.closeSheets();
    });
    await safely(P, 'users-invite', async () => {
      await P.go('#/users', 'users');
      await P.click('邀請成員');
      await P.sheet('邀請成員');
      await P.shot('users-invite');
      await P.closeSheets();
    });
    await safely(P, 'settings-change', async () => {
      await P.go('#/settings', 'settings');
      await P.run(`const el = document.querySelector('#view-host > .view:not(.view-exit) input[type=number], #view-host > .view:not(.view-exit) input[inputmode=numeric]'); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.value = String(Number(el.value || 0) + 1); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
      await sleep(500);
      await P.shot('settings-changed');
      await P.click('還原');
      await sleep(400);
    });
    // 簡體
    await safely(P, 'hans', async () => {
      await P.click('简', { within: '.sidebar-foot', exact: true });
      await sleep(700);
      await P.settle();
      await P.go('#/', 'home-hans');
      await P.shot('home-hans');
      await P.go('#/board', 'board-hans');
      await P.shot('board-hans');
      if (ids.replied) { await P.go(`#/creators/${ids.replied}`, 'creator-hans'); await P.shot('creator-hans'); }
      await P.click('繁', { within: '.sidebar-foot', exact: true });
      await sleep(700);
      await P.settle();
    });
    // 找不到的人
    await safely(P, 'creator-404', async () => {
      await P.run(`location.hash = '#/creators/987654'; return true;`);
      await sleep(1200);
      await P.settle();
      await P.shot('creator-404');
    });
    // 深色
    await safely(P, 'dark', async () => {
      await P.go('#/', 'home');
      await P.run(FORCE_DARK);
      await sleep(300);
      await P.shot('dark-home');
      await P.go('#/board', 'board');
      await P.shot('dark-board');
      if (ids.replied) { await P.go(`#/creators/${ids.replied}`, 'creator'); await P.shot('dark-creator'); }
      await P.go('#/creators', 'list');
      await P.click('新增創作者');
      await P.sheet();
      await P.shot('dark-add-creator');
      await P.closeSheets();
      await P.go('#/settings', 'settings');
      await P.shot('dark-settings');
    });
    // 不在 IP 白名單（只有假後端能模擬）
    if (!REAL) {
      await safely(P, 'ip-blocked', async () => {
        await P.run(`await fetch('/__mock/ipblock?on=1'); return true;`);
        await P.load(`${base}/#/`, 'ip-blocked');
        await P.shot('ip-blocked');
        await P.run(`await fetch('/__mock/ipblock?on=0'); return true;`);
      });
    }
  } finally { P.close(); }
}

// ===== 電腦版：招募員 =====
async function desktopRecruiter(base) {
  if (!CRED.recruiter) { console.log('（沒給招募員帳號，跳過招募員的畫面）'); return; }
  const P = await startPage('r', { width: 1440, height: 900, url: REAL ? `${base}/#/login` : `${base}/__mock/login?as=recruiter` });
  try {
    await safely(P, 'login', async () => {
      if (REAL) { await P.settle(); await login(P, CRED.recruiter, { shotTotp: false }); } else await P.settle();
      await P.shot('home');
    });
    for (const [name, hash] of [['workbench', '#/workbench'], ['list-mine', '#/creators?owner=me'], ['board', '#/board'], ['templates', '#/templates'], ['dnc', '#/dnc'], ['audit', '#/audit'], ['imports', '#/imports'], ['me', '#/me']]) {
      await safely(P, name, async () => { await P.go(hash, name); await P.shot(name); });
    }
    await safely(P, 'template-readonly', async () => {
      await P.go('#/templates', 'templates');
      await P.clickSel('#view-host > .view:not(.view-exit) .lrow');
      await P.sheet('模板預覽');
      await P.shot('template-preview');
      await P.closeSheets();
    });
    await safely(P, 'admin-only', async () => {
      await P.go('#/settings', 'settings-as-recruiter');
      const hash = await P.run('return location.hash;');
      if (hash.startsWith('#/settings')) problem('r/settings-as-recruiter', `招募員打開 #/settings 沒被擋（現在在 ${hash}）`);
      await P.shot('settings-redirect');
    });
  } finally { P.close(); }
}

// ===== 開通兩步驟、第一位管理員、邀請（只有假後端） =====
async function enrollPages(base) {
  if (REAL) return;
  const P = await startPage('e', { width: 1440, height: 900, url: `${base}/#/setup/${MOCK.setupToken}` });
  try {
    await safely(P, 'setup', async () => { await P.settle(); await P.shot('setup'); });
    await safely(P, 'setup-bad', async () => { await P.go('#/setup/not-a-real-token', 'setup-bad'); await P.shot('setup-bad'); });
    await safely(P, 'invite', async () => { await P.go(`#/invite/${MOCK.inviteToken}`, 'invite'); await P.shot('invite'); });
    await safely(P, 'enroll', async () => {
      await P.go('#/login', 'login');
      await P.fill('input[type=email]', MOCK.enrollUser);
      await P.fill('input[type=password]', MOCK.password);
      await P.clickSel('.auth-card form button[type=submit]');
      await P.waitFor(`document.querySelector('.auth-card img[src^="data:image/svg"]')`, 8000, '開通兩步驟的 QR code');
      await sleep(500);
      await P.shot('enroll');
      const secret = await P.run(`const m = document.querySelector('.auth-card').innerText.replace(/\\s+/g, '').match(/[A-Z2-7]{16,}/); return m ? m[0] : null;`);
      if (!secret) { problem('e/enroll', '畫面上找不到密鑰'); return; }
      await P.fill('.code-input', totp(secret));
      await P.waitFor(`!document.querySelector('#app.bare') && document.querySelector('#view-host > .view:not(.view-exit)')`, 10000, '開通後進首頁');
      await P.settle();
      await P.shot('enroll-done');
    });
  } finally { P.close(); }
}

// ===== 手機版 =====
async function phone(base) {
  const P = await startPage('p', { width: 390, height: 844, dpr: 2, url: REAL ? `${base}/#/login` : `${base}/__mock/login?as=admin` });
  try {
    await safely(P, 'login', async () => {
      await P.settle();
      if (REAL) { await P.shot('login'); await login(P, CRED.admin, { shotTotp: false }); }
      await P.shot('home');
      await P.scrollShot('home-2');
      await P.scrollShot('home-3', 1.6);
    });
    const ids = await pickIds(P);
    // 下方分頁列
    for (const [label, name] of [['工作台', 'workbench'], ['看板', 'board'], ['名單', 'list'], ['更多', 'more'], ['首頁', 'home-tab']]) {
      await safely(P, name, async () => {
        P.step = name;
        await P.run(`document.querySelectorAll('#view-host > .view').forEach((v) => { v.dataset.old = '1'; }); return true;`);
        await P.click(label, { within: '.tabbar' });
        await P.waitFor(`[...document.querySelectorAll('#view-host > .view')].some((v) => !v.dataset.old && !v.classList.contains('view-exit'))`, 10000, `分頁 ${label}`);
        await P.settle();
        await P.shot(name);
      });
    }
    await safely(P, 'workbench-swipe', async () => {
      await P.go('#/workbench', 'workbench');
      const g = await P.run(`const c = document.querySelector('#view-host > .view:not(.view-exit) .wb-card'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(120, r.height / 2) };`);
      if (!g) return;
      await P.b.drag(g.x, g.y, g.x - 230, g.y + 8, 14);
      await sleep(650);
      await P.shot('workbench-swiped');
    });
    await safely(P, 'board-scroll', async () => {
      await P.go('#/board', 'board');
      await P.run(`const b = document.querySelector('#view-host .board'); if (b) b.scrollLeft = b.scrollWidth; return true;`);
      await sleep(500);
      await P.shot('board-ended');
    });
    await safely(P, 'list-filter', async () => {
      await P.go('#/creators', 'list');
      await P.click('篩選', { within: '.view:not(.view-exit) .toolbar' });
      await P.sheet('篩選');
      await P.shot('list-filters');
      await P.closeSheets();
    });
    if (ids.replied) {
      await safely(P, 'creator', async () => {
        await P.go(`#/creators/${ids.replied}`, 'creator');
        await P.shot('creator');
        await P.scrollShot('creator-2');
        await P.click('外聯與回覆', { within: '.view:not(.view-exit) .segmented' });
        await sleep(500);
        await P.shot('creator-outreach');
      });
    }
    if (ids.qualified) {
      await safely(P, 'composer', async () => {
        await P.go(`#/creators/${ids.qualified}`, 'creator-qualified');
        await P.click('寫外聯');
        await P.sheet('外聯視窗');
        await P.shot('composer');
        await P.closeSheets();
        await P.click('更多動作', { within: '.view:not(.view-exit)' });
        await P.sheet('更多動作');
        await P.shot('creator-actions');
        await P.closeSheets();
      });
    }
    for (const [name, hash] of [
      ['imports', '#/imports'], ...(ids.imported ? [['import-report', `#/imports/${ids.imported}`]] : []), ['templates', '#/templates'], ['dnc', '#/dnc'],
      ['inbox', '#/inbox'], ['notices', '#/notices'], ['users', '#/users'], ['settings', '#/settings'], ['audit', '#/audit'], ['me', '#/me'],
    ]) {
      await safely(P, name, async () => { await P.go(hash, name); await P.shot(name); });
    }
    await safely(P, 'dark', async () => {
      await P.go('#/', 'home');
      await P.run(FORCE_DARK);
      await sleep(300);
      await P.shot('dark-home');
      if (ids.replied) { await P.go(`#/creators/${ids.replied}`, 'creator'); await P.shot('dark-creator'); }
      await P.go('#/workbench', 'workbench');
      await P.shot('dark-workbench');
    });
  } finally { P.close(); }
}

// 挑幾筆資料來開詳細頁：有回覆的、可以寫外聯的、匯入過的批次（只讀）
async function pickIds(P) {
  return (await P.run(`const j = async (u) => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); return r.ok ? r.json() : { items: [] }; };
      const rep = (await j('/api/creators?stage=replied&limit=1&sort=-updated_at')).items[0];
      const qual = (await j('/api/creators?stage=qualified&has_channel=1&limit=1&sort=-score')).items[0];
      const imps = (await j('/api/imports')).items || [];
      return { replied: rep && rep.id, qualified: qual && qual.id, imported: (imps.find((i) => i.status === 'committed') || imps[0] || {}).id };`).catch(() => null)) || {};
}

// ===== 简体：每一頁在電腦與手機各走一遍（主要流程用繁體跑；這裡看簡體的字、長度與排版）。只看、只開關視窗，不改資料 =====
async function hansSweep(base) {
  for (const [prefix, size] of [['hd', { width: 1440, height: 900 }], ['hp', { width: 390, height: 844, dpr: 2 }]]) {
    const P = await startPage(prefix, { ...size, locale: 'zh-Hans', url: REAL ? `${base}/#/login` : `${base}/__mock/login?as=admin` });
    try {
      await safely(P, 'login', async () => {
        await P.settle();
        if (REAL) await login(P, CRED.admin, { shotTotp: false });
        const lang = await P.run('return document.documentElement.lang;');
        if (lang !== 'zh-Hans') problem(`${prefix}/login`, `沒有切到簡體（現在是 ${lang}）`);
        await P.shot('home');
        await P.scrollShot('home-2');
      });
      const ids = await pickIds(P);
      const pages = [['workbench', '#/workbench'], ['board', '#/board'], ['list', '#/creators'],
        ...(ids.replied ? [['creator', `#/creators/${ids.replied}`]] : []),
        ['imports', '#/imports'], ...(ids.imported ? [['import-report', `#/imports/${ids.imported}`]] : []),
        ['templates', '#/templates'], ['dnc', '#/dnc'], ['inbox', '#/inbox'], ['notices', '#/notices'],
        ['users', '#/users'], ['settings', '#/settings'], ['audit', '#/audit'], ['me', '#/me'],
        ...(prefix === 'hp' ? [['more', '#/more']] : [])];
      for (const [name, hash] of pages) await safely(P, name, async () => { await P.go(hash, name); await P.shot(name); });
      // 創作者頁的每個分頁
      if (ids.replied) {
        await safely(P, 'creator-tabs', async () => {
          await P.go(`#/creators/${ids.replied}`, 'creator');
          const tabSel = `document.querySelector('#view-host > .view:not(.view-exit) .segmented').querySelectorAll('[role=tab]')`;
          const count = await P.run(`return ${tabSel}.length;`).catch(() => 0);
          for (let i = 1; i < count; i++) {
            P.step = `creator-tab${i + 1}`;
            await P.clickEl(`${tabSel}[${i}]`, `第 ${i + 1} 個分頁`);
            await sleep(500);
            await P.shot(`creator-tab${i + 1}`);
          }
        });
      }
      await safely(P, 'list-sheets', async () => {
        await P.go('#/creators', 'list');
        if (await P.click(hs('篩選'), { within: '.view:not(.view-exit) .toolbar' })) { await P.sheet('篩選'); await P.shot('list-filters'); await P.closeSheets(); }
        if (await P.click(hs('新增創作者'), { within: '.view:not(.view-exit)' })) { await P.sheet('新增創作者'); await P.shot('add-creator'); await P.closeSheets(); }
      });
      if (ids.qualified) {
        await safely(P, 'composer', async () => {
          await P.go(`#/creators/${ids.qualified}`, 'creator-qualified');
          if (await P.click(hs('寫外聯'), { within: '.view:not(.view-exit)' })) { await P.sheet('外聯視窗'); await P.shot('composer'); await P.closeSheets(); }
          if (await P.click(hs('更多動作'), { within: '.view:not(.view-exit)' })) {
            await P.waitFor(`document.querySelector('.sheet-root.open .sheet, .menu-root')`, 5000, '更多動作');
            await sleep(460);
            await P.shot('creator-actions');
            await P.closeSheets();
          }
        });
      }
    } finally { P.close(); }
  }
}

// ===== 執行 =====
async function main() {
  mkdirSync(SHOTS, { recursive: true });
  // 只清掉上一次這個工具自己產生的截圖（檔名格式固定），資料夾裡其他東西不動
  for (const f of readdirSync(SHOTS)) if (/^(?:[dprse]|hd|hp)-\d{2,3}-[\w-]+\.png$/.test(f)) unlinkSync(join(SHOTS, f));
  let staticBad = null;
  if (want('static')) {
    const before = problems.length;
    await staticChecks();
    hansScriptCheck();
    staticBad = problems.length - before;
  }
  let mock = null;
  let base = process.env.CRM_URL ? process.env.CRM_URL.replace(/\/+$/, '') : '';
  const browserParts = ['desktop', 'recruiter', 'enroll', 'phone', 'hans'].filter(want);
  if (browserParts.length && !base) {
    mock = createMock({ quiet: true });
    base = await mock.listen(0);
    console.log(`假後端：${base}`);
  }
  const t0 = Date.now();
  try {
    if (want('desktop')) await desktopAdmin(base);
    if (want('recruiter')) await desktopRecruiter(base);
    if (want('enroll')) await enrollPages(base);
    if (want('phone')) await phone(base);
    if (want('hans')) await hansSweep(base);
  } finally {
    if (mock) await mock.close();
  }
  if (browserParts.length) console.log(`截圖 ${shots.length} 張（${Math.round((Date.now() - t0) / 1000)} 秒）：${SHOTS}`);
  if (staticBad !== null) console.log(`字典、簡體用字、CSP 靜態檢查：${staticBad ? `${staticBad} 個問題` : '通過'}`);
  if (results.length) {
    const cell = (vp, lang) => {
      const rs = results.filter((r) => r.vp === vp && r.lang === lang);
      if (!rs.length) return '沒跑';
      return `${rs.filter((r) => !r.bad).length}/${rs.length} 張通過`;
    };
    console.log('畫面檢查（每張截圖連同它之前的操作算一筆）：');
    console.log(`  電腦 1440×900　繁體 ${cell('desktop', 'zh-Hant')}　简体 ${cell('desktop', 'zh-Hans')}`);
    console.log(`  手機 390×844　 繁體 ${cell('phone', 'zh-Hant')}　简体 ${cell('phone', 'zh-Hans')}`);
    const failed = results.filter((r) => r.bad);
    if (failed.length) console.log(`  沒通過的截圖：${failed.map((r) => r.file).join('、')}`);
  }
  if (problems.length) {
    console.log(`\n有 ${problems.length} 個問題：`);
    for (const p of problems) console.log(`  [${p.where}] ${p.msg}`);
    process.exitCode = 1;
  } else console.log('沒有發現問題');
}

main().catch((e) => { console.error(e); process.exit(1); });
