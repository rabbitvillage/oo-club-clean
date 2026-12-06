#!/usr/bin/env node
/*
 * 把量基準的結果（tools/guard-baseline.mjs 的 .local/guard-baseline/基準-….json）整理成檢查用的重播資料（業主版-FR-021）
 * 用法：node tools/guard-fixture.mjs .local/guard-baseline/基準-….json tests/fixtures/guard-baseline.json
 * 只留影片的請求：開始與結束的時間、從第幾個位元組、幾個標頭、每秒最多一筆的「已經送出多少」。時間改成從那一段情境的第一個請求算起。
 * tests/guard-math.mjs 用它照真的請求順序重播一次，確認正常播放不會進名單、下載器會。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [src, dst] = process.argv.slice(2);
if (!src || !dst) { console.log('用法：node tools/guard-fixture.mjs 基準檔 輸出檔'); process.exit(1); }
const raw = JSON.parse(readFileSync(src, 'utf8'));
const isMedia = (r) => /^\/media\//.test(r.path.split('?')[0]);
const out = {
  _說明: `由 tools/guard-baseline.mjs（${raw.at}）量到的請求整理而來（tools/guard-fixture.mjs）。瀏覽器是 Playwright 的 Chromium 與 WebKit，下載器是 curl 模擬的。`,
  file: raw.file,
  scenes: raw.scenes.filter((s) => !s.error).map((s) => {
    const media = raw.log.filter((r) => r.label === s.name && isMedia(r)).sort((a, b) => a.t0 - b.t0);
    const base = media.length ? media[0].t0 : 0;
    return {
      name: s.name, browser: /Chromium|WebKit/.test(s.name),
      reqs: media.map((r) => {
        const marks = [];
        for (const [t, b] of r.marks) if (!marks.length || t - base - marks[marks.length - 1][0] >= 1000) marks.push([t - base, b]);
        const lastMark = r.marks[r.marks.length - 1];
        if (lastMark && (!marks.length || marks[marks.length - 1][1] !== lastMark[1])) marks.push([lastMark[0] - base, lastMark[1]]);
        return {
          t0: r.t0 - base, t1: (r.t1 ?? r.t0) - base, path: r.path.split('?')[0],
          start: Number(((r.h.range || '').match(/^bytes=(\d+)-/) || [])[1] || 0),
          h: { ua: r.h['user-agent'] || '', dest: r.h['sec-fetch-dest'] || '', mode: r.h['sec-fetch-mode'] || '', site: r.h['sec-fetch-site'] || '', ref: r.h.referer ? 'self' : '' },
          marks,
        };
      }),
    };
  }),
};
writeFileSync(dst, JSON.stringify(out));
console.log(`寫好了：${dst}（${out.scenes.length} 段情境、${out.scenes.reduce((n, s) => n + s.reqs.length, 0)} 個請求）`);
