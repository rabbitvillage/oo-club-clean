#!/usr/bin/env node
/*
 * 還沒有主打影片時，側欄與底部選單的「首頁」（業主版-FR-010；業主版-FR-023 改成新的導覽）
 * ------------------------------------------------------------
 * 網站是空的（測試站剛開、還沒放影片）時，主打區是藏起來的。
 * 以前（業主版-FR-010）：側欄有「首頁、影片」兩項同一頁的位置，光標跟著捲動位置換；那時的毛病是點「首頁」不會捲回最上面、光標永遠停在「影片」。
 * 現在（業主版-FR-023）：側欄與底部選單只放「頁面」，沒有「影片」「直式短片」；在首頁就亮「首頁」，選了分類才亮那個分類。
 * 這裡開一個全空的開發伺服器（暫時的資料庫與模擬的 R2），用真的滑鼠點，確認空的網站上：
 *   - 一打開亮的是「首頁」；選了分類亮那個分類；再點「首頁」回到最上面、亮回「首頁」（主打區藏著也一樣）
 *   - 手機寬度：底部四格，首頁亮著；按「首頁」回到最上面
 * 用法：node tests/home-top-nav.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const tmp = mkdtempSync(join(tmpdir(), 'oo-home-top-'));
const env = { ...process.env, OO_DB: join(tmp, 'site.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: 'home-top-check', NO_AI: '1', NODE_NO_WARNINGS: '1' };
for (const k of ['DAV_URL', 'DAV_AUTH', 'NO_PIKPAK', 'PIKPAK_ROOT', 'OO_INSTANCE']) delete env[k];
env.NO_PIKPAK = '1';   // 業主版借用 APP 版的 PikPak 帳密（業主版-FR-012）：這支檢查不能連到真的 PikPak
const dev = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('開發伺服器沒有啟動')), 15000); dev.stdout.on('data', (d) => { if (String(d).includes('localhost')) { clearTimeout(t); ok(); } }); });

let pass = 0, fail = 0;
const check = (name, ok, got) => { if (ok) { pass += 1; console.log('✓ ' + name); } else { fail += 1; console.log('✗ ' + name + '　實際：' + JSON.stringify(got)); } };

const b = await open({ url: `http://localhost:${PORT}/`, width: 1280, height: 720, wait: 2500 });
let m = null;
try {
  const st = () => b.run("return { y: Math.round(scrollY), on: [...document.querySelectorAll('#side .nav__item.is-on')].map((a) => a.dataset.nav || a.dataset.series), navs: [...document.querySelectorAll('#side .nav [data-nav]')].map((a) => a.dataset.nav), hidden: !document.getElementById('top').getClientRects().length }");
  const at = (sel) => b.run(`const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);
  let s = await st();
  check('網站是空的：主打區藏起來', s.hidden, s);
  check('側欄只放頁面：搜尋、首頁、創作者、直播（沒有「影片」「直式短片」）', s.navs.join() === 'search,home,creators,live', s);
  check('一打開：光標在「首頁」', s.on.join() === 'home', s);
  const first = await b.run("return document.querySelector('#side [data-series]').dataset.series");
  await b.click(...(await at('#side [data-series]')));
  await b.sleep(1200);
  s = await st();
  check('點分類：光標換到那個分類', s.on.join() === first, s);
  await b.click(...(await at('#side [data-nav="home"]')));
  await b.sleep(1200);
  s = await st();
  check('點「首頁」：回到最上面（主打區藏著也一樣）', s.y === 0, s);
  check('點「首頁」：光標回到「首頁」，離開剛才的分類', s.on.join() === 'home' && (await b.run("return document.querySelector('#lib-title').textContent")) === '影片', s);
  check('頁面沒有程式錯誤', !b.errors.length, b.errors);

  // 手機寬度：底部四格
  m = await open({ url: `http://localhost:${PORT}/`, width: 390, height: 844, wait: 2500 });
  const dock = () => m.run("return { items: [...document.querySelectorAll('#dock .dock__item')].map((a) => a.dataset.nav), on: [...document.querySelectorAll('#dock .is-on')].map((a) => a.dataset.nav), y: Math.round(scrollY) }");
  let d = await dock();
  check('手機：底部四格（首頁、創作者、搜尋、我的），首頁亮著', d.items.join() === 'home,creators,search,me' && d.on.join() === 'home', d);
  const [x, y] = await m.run("const r = document.querySelector('#dock [data-nav=\"home\"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]");
  await m.click(x, y);
  await m.sleep(900);
  d = await dock();
  check('手機：按「首頁」留在首頁最上面，那一格還亮著', d.y === 0 && d.on.join() === 'home' && (await m.run("return /\\/(index\\.html)?$/.test(location.pathname)")), d);
  check('手機：頁面沒有程式錯誤', !m.errors.length, m.errors);
} finally {
  b.close();
  if (m) m.close();
  dev.kill();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${pass} 項通過，${fail} 項沒過`);
process.exit(fail ? 1 : 0);
