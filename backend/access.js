/*
 * 誰能看這支影片（業主版-FR-002）：影片內容、字幕、水印分段、片庫清單都照這一套判斷，不再各寫一份
 * ------------------------------------------------------------
 * v 是 store.accessOf 查出來的那一列（沒有這支影片是 null）；me 是登入的會員（沒登入是 null）；admin 是不是管理員。
 * 回傳 { ok: true } 或 { ok: false, status }：401 要先登入、403 要先買方案或單買、404 當作沒有這支影片。
 * 判斷的順序：
 *   1. 管理員：看得到（管理端要預覽草稿、還沒匯入的檔案）
 *   2. 沒有這支影片：404
 *   3. 影片的創作者本人：看得到自己的影片
 *   4. 還沒上架，或創作者被停權：404
 *   4.5 客製專屬（custom，業主版-FR-026）：只有買到它的人（交付時寫了一列 video_buys）看得到；其他人一律 404（訪客也是 404，
 *       不是 401「請先登入」：401 等於告訴他這支存在）。業主與創作者本人在 1、3 已經放行
 *   5. 公開的：看得到（訪客也行）
 *   6. 沒登入：401
 *   7. 登入就能看的：看得到
 *   8. 要方案的（plan）：持有那個方案或更高的方案看得到
 *   9. 單買過這支（業主版-FR-017）：看得到（永久）
 *  10. 標了單買價、而且持有「單買免費」的方案或更高的（方案的單買折扣 100%，業主版-FR-017）：看得到
 *  11. 其他：403（要方案的影片指定的方案不見了也是 403；「單買」的影片一定要買）
 * 之後的「等級限定」排在 403 之前。
 */
import { bestOff, freeRank, discounted } from './pay-rules.js';

export function decide(v, { me, admin }) {
  if (admin) return { ok: true };
  if (!v) return { ok: false, status: 404 };
  if (me && v.creator_member && v.creator_member === me.id) return { ok: true };
  if (v.status !== 'published' || (v.creator_id && v.creator_status !== 'active')) return { ok: false, status: 404 };
  if (v.visibility === 'custom') return v.bought ? { ok: true } : { ok: false, status: 404 };
  if (v.visibility === 'public') return { ok: true };
  if (!me) return { ok: false, status: 401 };
  if (v.visibility !== 'plan' && v.visibility !== 'paid') return { ok: true };
  const have = v.have_rank || 0;
  if (v.visibility === 'plan' && v.need_rank != null && have >= v.need_rank) return { ok: true };
  if (v.bought) return { ok: true };
  if (v.price != null && v.free_rank != null && have >= v.free_rank) return { ok: true };
  return { ok: false, status: 403 };
}

// 擋下來時回給瀏覽器的回應
export function denied(status) {
  const text = { 401: '請先登入', 403: '要先買方案或單片解鎖才看得到' }[status];
  return text ? new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }) : new Response('not found', { status: 404 });
}

/*
 * 片庫清單用：這支影片對這個人鎖不鎖、怎麼解鎖（沒登入、還沒上架這些照舊由送影片時把關）。和上面的 decide 是同一套規則。
 * v 是片庫清單裡的一支（creatorId、visibility、minPlan、price）；plans、creators 是代號 → 那一列，byCreator 是創作者代號 → 他的方案（含停售的）；
 * sales（業主版-FR-026）是創作者代號 → 收費方式的開關（club-rules.js 的 salesOf；沒給就當作單片解鎖開著）。
 * viewer 是 { admin, meId, ranks 在每位創作者那裡持有的最高等級, bought 買過的影片代號（Set） }。
 * 回傳 null（不鎖），或 lock：
 *   plan：要哪個方案（「某方案以上」的影片）
 *   price：這個人單買要付多少（分，已經照他持有的方案打折）；base、off：原價與折扣（有打折才有）。單片解鎖關著時都不帶（畫面就沒有解鎖按鈕）
 *   free：持有哪個方案以上就直接看（有方案設了「單買免費」才有；單片解鎖關著也照樣有效，那是方案的福利，不是賣）
 *   custom：客製專屬的影片（業主版-FR-026），沒有任何解鎖方式
 */
export function lockOf(v, { plans, creators, byCreator, sales }, viewer) {
  if ((v.visibility !== 'plan' && v.visibility !== 'paid' && v.visibility !== 'custom') || viewer.admin) return null;
  const c = creators.get(v.creatorId);
  if (c && viewer.meId && c.member_id === viewer.meId) return null;
  if (viewer.bought && viewer.bought.has(v.id)) return null;
  // 客製專屬（業主版-FR-026）：業主、創作者本人、買到的人上面已經放行；其他人回一個沒有任何解鎖方式的鎖（不能回 null）。
  // 片庫清單本來就不列它（library.js 的 live 那一步拿掉了），萬一漏濾，也是「上鎖、不給播放網址」，不是外流
  if (v.visibility === 'custom') return { custom: true };
  const held = (viewer.ranks && viewer.ranks[v.creatorId]) || 0;
  const mine = (byCreator && byCreator.get(v.creatorId)) || [];
  const need = v.visibility === 'plan' ? plans.get(v.minPlan) : null;
  if (need && need.creator_id === v.creatorId && held >= need.rank) return null;
  const lock = {};
  if (v.visibility === 'plan') lock.plan = v.minPlan;
  if (v.price != null) {
    const fr = freeRank(mine);
    if (fr != null && held >= fr) return null;
    // 單片解鎖關著（業主版-FR-026）：鎖頭不帶價錢。上面「持有單片解鎖免費的方案就直接看」那一行照樣先跑（不能當作沒有價錢，不然會連免費一起跳過）
    const sw = sales && sales.get(v.creatorId);
    if (!sw || sw.single) {
      const off = bestOff(mine, held);
      lock.price = discounted(v.price, off);
      if (off) { lock.base = v.price; lock.off = off; }
    }
    if (fr != null) lock.free = (mine.find((p) => p.rank === fr) || {}).id;
  }
  return lock;
}
// 舊的寫法（只回答鎖不鎖）：照 lockOf 算
export const lockedFor = (v, ref, viewer) => !!lockOf(v, ref, viewer);
