// 繁簡切換：預設繁體；選了就記在這台電腦（localStorage），登入後也存到帳號（PATCH /api/me）
import hant from '../i18n/zh-Hant.js';
import hans from '../i18n/zh-Hans.js';

const DICTS = { 'zh-Hant': hant, 'zh-Hans': hans };
export const LOCALES = ['zh-Hant', 'zh-Hans'];

function initial() {
  try {
    const saved = localStorage.getItem('crm.locale');
    if (saved && DICTS[saved]) return saved;
  } catch { /* 無痕模式可能讀不到 */ }
  return 'zh-Hant';
}

let locale = initial();
document.documentElement.lang = locale;

export const getLocale = () => locale;

export function setLocale(next, { silent = false } = {}) {
  if (!DICTS[next] || next === locale) return false;
  locale = next;
  try { localStorage.setItem('crm.locale', next); } catch { /* 存不了就算了 */ }
  document.documentElement.lang = next;
  if (!silent) window.dispatchEvent(new CustomEvent('localechange', { detail: next }));
  return true;
}

export function has(key) {
  return DICTS[locale][key] != null || hant[key] != null;
}

// t('key', { n: 3 })：字串裡的 {n} 換成參數（只換英文名稱的參數，中文占位符像 {退訂連結} 原樣保留）
export function t(key, params) {
  let s = DICTS[locale][key];
  if (s == null) s = hant[key];
  if (s == null) return key;
  if (params) s = s.replace(/\{([a-z_][a-z0-9_]*)\}/gi, (m, k) => (params[k] !== undefined && params[k] !== null ? String(params[k]) : m));
  return s;
}

// 某個前綴底下的所有代碼（照繁體字典的順序），例如 codesUnder('act.') → 稽核的所有操作名稱
export function codesUnder(prefix) {
  return Object.keys(hant).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

// 代碼查字典：查不到就顯示代碼本身（後端新增代碼時畫面不會壞）
export function tc(prefix, code) {
  if (code === null || code === undefined || code === '') return '—';
  const key = prefix + code;
  return has(key) ? t(key) : String(code);
}

// ===== 格式 =====
const fmtCache = new Map();
function fmt(kind, opts) {
  const k = `${locale}|${kind}|${JSON.stringify(opts)}`;
  if (!fmtCache.has(k)) {
    const F = kind === 'date' ? Intl.DateTimeFormat : kind === 'rel' ? Intl.RelativeTimeFormat : Intl.NumberFormat;
    fmtCache.set(k, new F(locale, opts));
  }
  return fmtCache.get(k);
}

export function fmtDateTime(ms) {
  if (ms === null || ms === undefined) return '—';
  return fmt('date', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
}

export function fmtDate(ms) {
  if (ms === null || ms === undefined) return '—';
  return fmt('date', { year: 'numeric', month: 'numeric', day: 'numeric' }).format(ms);
}

export function fmtShort(ms) {
  if (ms === null || ms === undefined) return '—';
  const d = new Date(ms);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return fmt('date', sameYear ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false } : { year: 'numeric', month: 'numeric', day: 'numeric' }).format(ms);
}

export function fmtToday() {
  return fmt('date', { month: 'long', day: 'numeric', weekday: 'long' }).format(Date.now());
}

export function fmtRelative(ms) {
  if (ms === null || ms === undefined) return '—';
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  const rtf = fmt('rel', { numeric: 'auto' });
  const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
  if (abs < MIN) return t('time.just_now');
  if (abs < HOUR) return rtf.format(Math.round(diff / MIN), 'minute');
  if (abs < DAY) return rtf.format(Math.round(diff / HOUR), 'hour');
  if (abs < 30 * DAY) return rtf.format(Math.round(diff / DAY), 'day');
  return fmtDate(ms);
}

export function fmtNumber(n, { compact = false, digits } = {}) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const opts = compact ? { notation: 'compact', maximumFractionDigits: 1 } : {};
  if (digits !== undefined) { opts.maximumFractionDigits = digits; opts.minimumFractionDigits = 0; }
  return fmt('num', opts).format(n);
}

export function fmtPercent(x) {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return fmt('num', { style: 'percent', maximumFractionDigits: 0 }).format(x);
}
