/*
 * 找 GIF（業主版-FR-018）：GIF 面板的「熱門」與搜尋
 * ------------------------------------------------------------
 * 來源（業主在管理端「社群」設定）：
 *   1. 站內 GIF 庫（預設、免費）：業主上傳的 GIF，照關鍵字找、照用過的次數排熱門
 *   2. KLIPY（目前免費，要申請金鑰、要標示來源）：Discord 換過去用的 GIF 服務，介面和 Tenor 相容（/search、/featured）
 *   3. GIPHY（備案：正式使用要收費）：程式留著，業主填了金鑰、打開才用
 * KLIPY 優先；兩家都沒開就是站內 GIF 庫。瀏覽器一律問我們的後台（金鑰不會到瀏覽器），結果記 10 分鐘（測試金鑰每小時只有 100 次）。
 * 外部服務連不上：改給站內 GIF 庫，並說一聲（note）。回傳 { items, next, from 'site'|'klipy'|'giphy', note? }
 */
import { fromTenor, fromGiphy } from './social-rules.js';

const TTL = 10 * 60 * 1000, MAX_CACHE = 300, LIMIT = 24;
// 分級 → Tenor 相容介面的 contentfilter（越嚴越乾淨）
const FILTER = { g: 'high', pg: 'medium', 'pg-13': 'low', r: 'off' };

export function makeGifSearch({ store, fetcher }) {
  const ask = fetcher || ((url, init) => fetch(url, init));
  const cache = new Map();   // 網址 → { at, data }
  async function getJson(url) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < TTL) return hit.data;
    const r = await ask(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`GIF 服務回 ${r.status}`);
    const data = await r.json();
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(url, { at: Date.now(), data });
    return data;
  }
  // 外部服務問一次。q 空的是熱門
  async function external(s, q, pos) {
    if (s.klipy.on) {
      const p = new URLSearchParams({ key: s.klipy.key, client_key: 'oo-club', limit: String(LIMIT), media_filter: 'tinymp4,mp4,tinygif,gif', contentfilter: FILTER[s.rating] || 'medium', locale: 'zh_TW' });
      if (q) p.set('q', q);
      if (pos) p.set('pos', pos);
      return { ...fromTenor(await getJson(`${s.klipy.base}/${q ? 'search' : 'featured'}?${p}`)), from: 'klipy' };
    }
    const p = new URLSearchParams({ api_key: s.giphy.key, limit: String(LIMIT), rating: s.rating, lang: 'zh-TW' });
    if (q) p.set('q', q);
    if (pos) p.set('offset', String(Math.max(0, Math.floor(Number(pos) || 0))));
    return { ...fromGiphy(await getJson(`https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}?${p}`)), from: 'giphy' };
  }
  async function find({ q = '', pos = null } = {}) {
    const s = await store.socialSettings();
    const words = String(q || '').trim().slice(0, 60);
    if (s.klipy.on || s.giphy.on) {
      try { return await external(s, words, pos); }
      catch (e) {
        const local = await store.gifLibrary({ q: words, offset: pos });
        return { ...local, from: 'site', note: '外部 GIF 服務暫時連不上，先給站內的 GIF。' };
      }
    }
    return { ...(await store.gifLibrary({ q: words, offset: pos })), from: 'site' };
  }
  return { find, clear: () => cache.clear() };
}
