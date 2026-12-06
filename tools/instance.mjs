// 讀這個版本的設定（專案根目錄的 instance.config.json）。工具、檢查、上架指令都從這裡拿名字與網址，不要再把正式站的值寫死在程式裡。
// 母版的設定全部是空的：要用到哪一項卻沒填，就停下來說要填什麼，不會猜、也不會連到別的網站。
//
// 在程式裡：import { instance, site, keychainName, need } from './instance.mjs';
// 在指令列（給 .sh 用）：
//   node tools/instance.mjs keychain admin      印出鑰匙圈項目名稱，例如 oo-video-admin
//   node tools/instance.mjs get name            印出某一項（沒填就停下來）
//   node tools/instance.mjs pikpak borrow       印出借用哪個版本的 PikPak 帳密（沒借用就印空白）
//   node tools/instance.mjs pikpak root         印出 PikPak 只讀哪個資料夾
//
// 換一份設定檔：環境變數 OO_INSTANCE=設定檔的路徑（檢查用）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = process.env.OO_INSTANCE || fileURLToPath(new URL('../instance.config.json', import.meta.url));
export const instance = JSON.parse(readFileSync(file, 'utf8'));

const stop = (msg) => { console.error(msg); process.exit(1); };

// 取一項設定；沒填就停下來（what 是給人看的說明）
export function need(key, what = key) {
  const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), instance);
  if (!v) stop(`這個版本還沒設定「${what}」：請在 instance.config.json 填 ${key}（說明見 Docs/版本設定.md）。`);
  return v;
}

// 正式網址；沒填網域時是空字串（工具只能連這台電腦的開發伺服器）
export const site = instance.domain ? 'https://' + instance.domain : '';

// 鑰匙圈項目名稱：「服務名稱-種類」。種類：pikpak-webdav（PikPak 帳密）、admin（管理端密碼）、cf-stream（Stream 金鑰）
// PikPak 例外（業主版-FR-012）：設定裡 pikpak.borrow 填了別的版本的服務名稱時，借用那個版本的 PikPak 帳密
export const pikpakBorrow = instance.pikpak?.borrow || '';
export const keychainName = (kind) => (kind === 'pikpak-webdav' && pikpakBorrow ? pikpakBorrow : need('name', '服務名稱')) + '-' + kind;

// PikPak 只讀哪個資料夾（業主版-FR-012）：設定裡的 pikpak.root，沒填是網路硬碟最上層的 Video
export const pikpakRoot = instance.pikpak?.root || '/Video';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'keychain' && arg) console.log(keychainName(arg));
  else if (cmd === 'get' && arg) console.log(need(arg));
  else if (cmd === 'pikpak' && arg === 'borrow') console.log(pikpakBorrow);
  else if (cmd === 'pikpak' && arg === 'root') console.log(pikpakRoot);
  else stop('用法：node tools/instance.mjs keychain 種類 ｜ node tools/instance.mjs get 項目 ｜ node tools/instance.mjs pikpak borrow|root');
}
