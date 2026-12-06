// 給「檢查的檢查」用的小工具：把後台與瀏覽器共用的程式一起複製到暫時的資料夾。
// 共用的程式放在 site/js/（例如讀 MKV 字幕的 site/js/mkv.js），backend/ 裡只有一行轉接（backend/mkv.js）。
// 只複製 backend/ 的檢查如果沒帶上它們，後台一載入就出錯：每一條規則都變成「檢查沒抓到」，其實是檢查根本沒跑起來
// （業主版-FR-011 帶入字幕統一之後就是這樣，業主版-FR-013 查核點 0 發現並補上）。
// 做法：看 backend/ 的每個 .js 有沒有 import '../site/js/某檔.js'，有就把那個檔複製過去。之後再多共用的檔也不用改這裡。
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function copyShared(root, dir) {
  const found = new Set();
  for (const f of readdirSync(join(root, 'backend'))) {
    if (!f.endsWith('.js')) continue;
    for (const m of readFileSync(join(root, 'backend', f), 'utf8').matchAll(/^\s*(?:import|export)\b[^'"\n]*['"]\.\.\/(site\/js\/[\w.-]+\.js)['"]/gm)) found.add(m[1]);
  }
  mkdirSync(join(dir, 'site/js'), { recursive: true });
  for (const p of found) cpSync(join(root, p), join(dir, p));
  return [...found];
}
