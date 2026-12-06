// 檢查「收費方式五種的檢查」本身（業主版-FR-026；規格：Docs/plan/業主交付版-收費方式五種-規格.md 第 10.3 節）：
// 把「不賣的買法一定回不賣」「開關擋問價與開單」「客製專屬只有買到的人看得到」「作廢的花費不算錢」這幾條把關一條一條故意改壞，確認檢查真的會抓到。
// 用法：node meta-tests/risk/sales-rules.mjs          （約 15 秒～2 分鐘，看機器忙不忙）
//       node meta-tests/risk/sales-rules.mjs --find   （幾秒：只確認每一條要改壞的那幾段都還找得到，不跑檢查）
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則。跟錢有關的把關（不會算出 0 元、關掉的買法真的不賣），每一條都要確定有檢查盯著。
// 做法：把 backend/、tools/r2-local.mjs、收費方式的檢查（tests/sales-api.mjs、tests/club-math.mjs 與 tests/fixtures/club-kit.mjs）複製到暫時的資料夾，
//       改壞其中幾段，在那裡跑指定的那一支檢查，應該要「沒通過」，而且沒通過的要是預期的那一項。專案裡的檔案完全不動，不連網路。
// 有的把關是好幾層（例如只賣門檻費的方案：讀資料表時 30 天先變成 null、算的時候再看一次 sub），只改壞一層檢查抓不到：edits 裡幾層一起改壞。
// 規格第 10.3 節的第 1～9 條都在下面（第 1、2 條與同一類的幾條是段 1a；客製影片的第 3～9 條是段 1b），加上幾條同一類的。
// 最後兩段是段 1 後台的對手檢查、後台第二輪找到的漏洞：修正時補了抓得到的檢查，這裡確認改壞之後真的會沒過。
// 改壞的寫法要讓那一句照樣跑得動（例如拿掉一個 ? 時換成一樣帶一個 ? 的條件），檢查抓到的才是「少了那條把關」，不是 SQL 壞掉。
// 規則的寫法改了（找不到要改壞的那一段）時，這裡會說是哪一條，請跟著更新下面的清單。
// 付款系統、會員制度原本的把關在 meta-tests/risk/pay-rules.mjs、club-rules.mjs（它們只複製固定幾支檢查，所以收費方式的規則放在這裡）。
import { spawn } from 'node:child_process';
import { copyShared } from './copy-shared.mjs';   // 後台與瀏覽器共用的程式（site/js/），要一起複製
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SALES = 'tests/sales-api.mjs', MATH = 'tests/club-math.mjs';
const NOT_SOLD_TERM = "  if (target.month == null) return { error: 'not-sold', status: 400 };\n";
// setVideoAccess 的「已交付不能改」兩層。一開始先查的那一行連下一行一起找：重讀時那一行（多兩格縮排）的字一樣，只找那一行會對到兩處
const SET_ACCESS_EARLY = "    if (await deliveredOf(videoId)) throw fail(DELIVERED_LOCKED, 409);\n    const owner = byCreator";
const SET_ACCESS_SQL = "AND NOT EXISTS (SELECT 1 FROM custom_requests WHERE video_id = videos.id AND status = 'delivered')";

// rule：這條規則在防什麼；edits：[[檔案, 改壞前, 改壞後], …]（每一段都要剛好出現一次）；test：跑哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  // 第 10.3 節第 1 條：quoteUpgrade 的 target.month == null → not-sold
  { rule: '手上是訂閱、升級的目標沒有賣 30 天：不賣（不會算出 0 元直接生效）', test: SALES, expect: '三條 0 元升級的路都回「不賣」',
    edits: [['backend/club-rules.js', NOT_SOLD_TERM, '']] },
  { rule: '同一條（純計算）：quoteUpgrade(month: null) 回 not-sold', test: MATH, expect: '要升級的方案現在沒有賣 30 天',
    edits: [['backend/club-rules.js', NOT_SOLD_TERM, '']] },
  // 第 10.3 節第 2 條：priced 裡門檻費、單片解鎖、訂閱制的開關判斷（門檻費、訂閱制在 priced 呼叫的 saleOf 裡，只寫這一次）
  { rule: '門檻費關著：門檻費不賣（問價與開單）', test: SALES, expect: '門檻費關著：VIP、鑽石的門檻費問價與開單都回「不賣」',
    edits: [['backend/club-rules.js', 'const gateOn = sw.gate && p.life != null;', 'const gateOn = p.life != null;']] },
  { rule: '單片解鎖關著：影片不能問價、不能開單', test: SALES, expect: '單片解鎖關著：問價回「這位創作者現在不開放單片解鎖。」',
    edits: [['backend/pay-store.js', "      if (!salesOf(parse(v.creator_sales), R).single) throw fail('這位創作者現在不開放單片解鎖。', 409);\n", '']] },
  { rule: '訂閱制關著：30 天、365 天不賣（問價與開單）', test: SALES, expect: '訂閱制關著（問價與開單）：30 天、365 天都不賣',
    edits: [['backend/club-rules.js', 'const subOn = sw.sub && p.sub;', 'const subOn = p.sub;']] },
  // 同一類，多盯幾條
  { rule: '普通／VIP 關著：只賣排在最低、有在賣的那一個', test: SALES, expect: '普通／VIP 關著：VIP、鑽石每一種買法都不賣',
    edits: [['backend/club-rules.js', 'if (!sw.tiers && theOneOf(sw, active)?.id !== p.id) return none;', '']] },
  { rule: '只賣門檻費的方案（sub_on = 0）不會用資料表裡的那一格當 30 天賣（讀的時候變 null、算的時候再看 sub，兩層）', test: SALES, expect: '只賣門檻費的方案：30 天、365 天問價與開單都不賣',
    edits: [
      ['backend/club-rules.js', 'month: sub ? r.month_price : null, year: sub ? r.year_price ?? null : null', 'month: r.month_price, year: r.year_price ?? null'],
      ['backend/club-rules.js', 'const subOn = sw.sub && p.sub;', 'const subOn = sw.sub;'],
    ] },
  { rule: '升級的路線變了（開單時走門檻費之間、確認時變成走訂閱）：不照原樣生效', test: SALES, expect: '確認升級單：路線變了',
    edits: [['backend/pay-store.js', 'if (snap.via && qt.via !== snap.via) throw mismatch(', 'if (false) throw mismatch(']] },
  { rule: '單片解鎖關著：片庫的鎖頭不帶價錢（畫面就沒有解鎖按鈕）', test: SALES, expect: '單片解鎖關著：鎖頭拿掉價錢、原價、折扣',
    edits: [['backend/access.js', 'if (!sw || sw.single) {', 'if (true) {']] },
  { rule: '改成不用訂閱賣時，365 天的價錢自動清掉', test: SALES, expect: '改回不用訂閱賣：365 天自動清掉',
    edits: [['backend/club-store.js', 'year: was && sub ? p.year_price : null', 'year: was ? p.year_price : null']] },
  { rule: '不用訂閱賣的方案一定要有門檻費（不然 30 天那一格存不進去）', test: SALES, expect: '新增只賣門檻費的方案：門檻費必填',
    edits: [['backend/club-rules.js', 'if (plan.life == null || gateOut(plan.life)) return', 'if (false) return']] },
  // 第 10.3 節第 3～9 條：客製影片（段 1b）
  { rule: '客製專屬：decide 只放行買到的人（別的會員、訪客一律 404）', test: SALES, expect: '客製專屬：decide',
    edits: [['backend/access.js', "  if (v.visibility === 'custom') return v.bought ? { ok: true } : { ok: false, status: 404 };\n", '']] },
  { rule: '片庫清單在 live 那一步拿掉客製專屬（別人的 videos、系列、標籤、精選、置頂、熱門都不會有它）', test: SALES, expect: '別人的片庫清單',
    edits: [['backend/library.js', "const live = shown.filter((v) => v.visibility !== 'custom');", 'const live = shown;']] },
  { rule: '確認收款認得 custom_state：讀完之後報價才變 → mismatch（409），不是 500', test: SALES, expect: '模擬：讀完之後報價才變',
    edits: [['backend/pay-store.js', '        if (/custom_state/.test(e.message)) throw mismatch(CUSTOM_LATE);\n', '']] },
  { rule: '收入的四格不算作廢的花費（earningsOf 的 void = 0）', test: SALES, expect: '作廢的花費不算進收入',
    edits: [['backend/club-store.js', 'AS unsettled FROM spends WHERE creator_id = ? AND void = 0', 'AS unsettled FROM spends WHERE creator_id = ?']] },
  { rule: '確認單片解鎖的訂單時，影片已經是客製專屬 → mismatch（不寫 video_buys）', test: SALES, expect: '模擬：交付之前開的單片解鎖訂單',
    edits: [['backend/pay-store.js', "      if (v && v.visibility === 'custom') throw mismatch('這支影片已經改成客製專屬，這張單片解鎖的訂單不能生效。請退回這張並退款。');\n", '']] },
  // 這一段帶一個 ?：換成一樣帶一個 ? 的條件（永遠成立），那一句照樣跑得動
  { rule: '交付的 guard：這支影片沒有任何人買過', test: SALES, expect: '有人買過的影片（改回草稿也一樣）不能交付',
    edits: [['backend/club-store.js', ' AND NOT EXISTS (SELECT 1 FROM video_buys WHERE video_id = ?)', ' AND (? IS NOT NULL)']] },
  // 已交付的不能改有兩層：一開始先查（業主清掉歸屬時說對原因）、UPDATE 的條件（讀完之後才交付的也擋）。兩層一起改壞看整條，下面再各自只改壞一層
  { rule: '已交付的客製影片不能改歸屬、公開程度、方案、價錢（setVideoAccess，兩層一起改壞）', test: SALES, expect: '交付之後：創作者與業主都不能改',
    edits: [['backend/club-store.js', SET_ACCESS_EARLY, '    const owner = byCreator'], ['backend/club-store.js', SET_ACCESS_SQL, '']] },
  { rule: '同一條只改壞「一開始先查」：業主清掉歸屬時回的是欄位錯誤（400），不是「已交付的客製影片」（409）', test: SALES, expect: '交付之後：創作者與業主都不能改歸屬（包括清掉歸屬）',
    edits: [['backend/club-store.js', SET_ACCESS_EARLY, '    const owner = byCreator']] },
  { rule: '同一條只改壞 UPDATE 的條件：讀完之後才交付的照樣改得到', test: SALES, expect: '讀完之後才交付（寫入時 UPDATE 的條件擋）',
    edits: [['backend/club-store.js', SET_ACCESS_SQL, '']] },
  // 同一類：「已交付的不能刪除」的另一個入口（R2 那一頁刪檔）
  { rule: 'R2 刪檔時，已交付的客製影片留著資料庫那一筆（不然同一個位置重新上傳，會用同一個代號登記成「登入就能看」的草稿）', test: SALES, expect: 'R2 刪掉已交付的客製影片檔',
    edits: [['backend/admin.js', '            if (await store.deliveredOf(x.id)) { await store.setWm(x.id, null); kept++; continue; }\n', '']] },

  // ---- 段 1 後台的對手檢查找到的（修正時一起補的檢查；每一條都是先確認改壞之後原本的檢查抓不到，才補上抓得到的那一項） ----
  { rule: 'R2 刪檔時，留著的那一筆把水印設定一起清掉（不然重新上傳之後，買到的人拿到已經刪掉的分段、原檔也 404）', test: SALES, expect: '刪檔時水印設定一起清掉',
    edits: [['backend/admin.js', '{ await store.setWm(x.id, null); kept++; continue; }', '{ kept++; continue; }']] },
  // 交付 guard 的另外幾個條件（規格第 6.5 節）：交付之前沒有程式先擋，只靠 guard。帶 ? 的換成一樣帶一個 ? 的條件
  { rule: '交付 guard：影片要是這位創作者的', test: SALES, expect: '別的創作者的影片不能交付',
    edits: [['backend/club-store.js', "EXISTS (SELECT 1 FROM videos WHERE id = ? AND creator_id = ? AND status IN ('draft','published')", "EXISTS (SELECT 1 FROM videos WHERE id = ? AND ? IS NOT NULL AND status IN ('draft','published')"]] },
  { rule: '交付 guard：已下架的影片不能交付', test: SALES, expect: '已下架的影片直接拿去交付',
    edits: [['backend/club-store.js', "AND status IN ('draft','published') AND (visibility = 'custom' OR status = 'draft'))", "AND 1 AND (visibility = 'custom' OR status = 'draft'))"]] },
  { rule: '交付 guard：已上架的一般影片（不是客製專屬、也不是草稿）不能交付', test: SALES, expect: '已上架的一般影片（不是客製專屬、也不是草稿）直接拿去交付',
    edits: [['backend/club-store.js', "AND (visibility = 'custom' OR status = 'draft')) AND NOT EXISTS (SELECT 1 FROM video_buys", 'AND 1) AND NOT EXISTS (SELECT 1 FROM video_buys']] },
  { rule: '交付 guard：請求還是製作中（業主同時標成已退款時，不會把已退款的請求改成已交付）', test: SALES, expect: '交付與標成已退款同時按',
    edits: [['backend/club-store.js', "guard = CASE WHEN status = 'paid' AND creator_id = ? AND EXISTS", 'guard = CASE WHEN 1 AND creator_id = ? AND EXISTS']] },
  { rule: '交付失敗時分得出「這支影片已經交付給別的請求了」（guard 先擋下時重讀一次）', test: SALES, expect: '影片已經交付給別的請求（有人買到了',
    edits: [['backend/club-store.js', "      if (await one('SELECT 1 AS x FROM custom_requests WHERE video_id = ? AND id <> ?', videoId, requestId)) throw withField(fail(DELIVERED_ELSEWHERE, 409), 'video');\n", '']] },
  // 同一個請求有兩張單（逾時的 A、後來開的 B）：確認其中一張時另一張怎麼處理（規格第 12 節：唯一索引是用來擋重複付款的）
  { rule: '確認收款時，同一個請求其他待付款、逾時的單同一批改成已取消（不留一張給觀眾再付一次）', test: SALES, expect: '逾時的那一張（A）被確認',
    edits: [['backend/pay-store.js', "WHERE request_id = ? AND id <> ? AND status IN ('open', 'expired')\"", "WHERE request_id = ? AND id <> ? AND status IN ('open', 'expired') AND 0\""]] },
  { rule: '另一張已經是等確認（觀眾付了兩次）：確認的回應附上那一張與提示', test: SALES, expect: '逾時的那一張被確認時，另一張已經是等確認',
    edits: [['backend/pay-store.js', "const twice = o.kind === 'custom' ? (await all(", 'const twice = false ? (await all(']] },
  { rule: '同上：業主的待處理清單，那一張也帶提示「請退回並退款」', test: SALES, expect: '逾時的那一張被確認時，另一張已經是等確認',
    edits: [['backend/pay-store.js', 'o.request_order && o.request_order !== o.id && CONFIRMABLE.includes(o.status) ?', 'false ?']] },
  { rule: '請求不是已報價時，粉絲看到的請求不帶訂單（製作中以後那張等確認的單是業主要退回的，不是要觀眾接著付的）', test: SALES, expect: '逾時的那一張被確認時，另一張已經是等確認',
    edits: [['backend/club-store.js', "(r.cur_order && r.status === 'quoted' ?", '(r.cur_order ?']] },
  { rule: '同上：創作者看到的請求也不帶（不寫成「逾時」）', test: SALES, expect: '逾時的那一張被確認時，另一張已經是等確認',
    edits: [['backend/club-store.js', "r.live_orders && r.status === 'quoted' ? { status: 'expired' }", "r.live_orders ? { status: 'expired' }"]] },
  { rule: '客製訂單跟著請求取消（婉拒、取消請求、另一張先確認了）之後再確認：mismatch，寫出真正的原因', test: SALES, expect: '婉拒之後再確認那一張：mismatch',
    edits: [['backend/pay-store.js', "      if (o.kind === 'custom' && o.status === 'cancelled' && o.request_status && o.request_status !== 'quoted') throw mismatch(CUSTOM_CLOSED[o.request_status] || CUSTOM_PAID_ELSEWHERE);\n", '']] },
  // 客製專屬不透露存在（規格第 6.4 節）的另外幾個出口
  { rule: '觀看進度不給沒買到的人客製專屬影片的代號（片庫清單與登入的回應）', test: SALES, expect: '觀看進度：看過、但沒買到的人',
    edits: [['backend/store.js', "AND (v.visibility IS NULL OR v.visibility <> 'custom' OR c.member_id = p.member_id", "AND (1 OR v.visibility IS NULL OR v.visibility <> 'custom' OR c.member_id = p.member_id"]] },
  { rule: '觀眾自己的訂單不帶他沒買到的客製專屬影片的代號', test: SALES, expect: '訂單：沒買到的人自己的訂單',
    edits: [['backend/pay-store.js', 'video: (!Number(o.video_hidden) && o.video_id) || null', 'video: o.video_id || null']] },
  { rule: '客製專屬影片問單片解鎖的價錢、開單：和不存在的代號一樣 404（不是「沒有單賣」）', test: SALES, expect: '沒買到的人拿客製專屬影片的代號問單片解鎖的價錢',
    edits: [['backend/pay-store.js', " || v.visibility === 'custom') throw fail('沒有這支影片。', 404);", ") throw fail('沒有這支影片。', 404);"]] },
  { rule: 'lockOf 對客製專屬回 { custom: true }，不回 null（片庫清單漏濾時的第二道）', test: SALES, expect: '客製專屬：lockOf',
    edits: [['backend/access.js', "  if (v.visibility === 'custom') return { custom: true };\n", "  if (v.visibility === 'custom') return null;\n"]] },
  // 送出需求與報價
  { rule: '同一位粉絲進行中的需求上限：寫入的那一句裡再數一次（讀完之後另一個先寫進去也不會超過）', test: SALES, expect: '同時送：讀完「進行中有幾個」',
    edits: [['backend/club-store.js', "AND status IN ('pending', 'quoted', 'paid')) < ?`, id, memberId", "AND status IN ('pending', 'quoted', 'paid')) < ? + 100`, id, memberId"]] },
  { rule: '預算只收數字本身（true、[1500]、"1500" 都不收；先轉成數字的話 true 會變成 1 分）', test: SALES, expect: '需求內容 1～1,000 字、預算是正的整數',
    edits: [['backend/club-store.js', "body.budget === '' ? null : body.budget;", "body.budget === '' ? null : Number(body.budget);"]] },
  { rule: '報價的金額與幾天交付只收數字本身', test: SALES, expect: '報價要在範圍內（不允許 0 元）',
    edits: [['backend/club-store.js', 'const price = body.price;', 'const price = Number(body.price);'], ['backend/club-store.js', 'const days = body.days;', 'const days = Number(body.days);']] },
  { rule: '開單那一批帶請求的 guard（讀完請求之後報價才變，寫入時擋）', test: SALES, expect: '開單：讀完請求之後報價才變',
    edits: [['backend/pay-store.js', "const pre = it.kind === 'custom' ? [q(", 'const pre = false ? [q(']] },
  // 客製影片關掉只擋新的請求（規格第 3.2 節）：已經付款的照樣確認、交付
  { rule: '客製影片關著：確認收款照常（不多擋一道開關）', test: SALES, expect: '確認收款（客製影片關著也照常）',
    edits: [['backend/pay-store.js', "      if (!r || r.status !== 'quoted' || r.price !== o.amount) throw mismatch(CUSTOM_LATE);\n",
      "      if (!r || r.status !== 'quoted' || r.price !== o.amount) throw mismatch(CUSTOM_LATE);\n      const cs = await one('SELECT sales FROM creators WHERE id = ?', o.creator_id);\n      if (!salesOf(parse(cs && cs.sales), R).custom) throw mismatch('off');\n"]] },
  { rule: '客製影片關著：交付照常（不多擋一道開關）', test: SALES, expect: '交付（客製影片關著也照常）',
    edits: [['backend/club-store.js', "    const r = await requestOf(requestId, 'creator_id', creatorId);\n    const body = b && typeof b === 'object' ? b : {};\n    const videoId = String(body.video || '');\n",
      "    const r = await requestOf(requestId, 'creator_id', creatorId);\n    if (!salesOf(parse((await one('SELECT sales FROM creators WHERE id = ?', creatorId))?.sales), await rules()).custom) throw fail('off', 409);\n    const body = b && typeof b === 'object' ? b : {};\n    const videoId = String(body.video || '');\n"]] },
  // 作廢的花費（規格第 10.2 節第 9 條）
  { rule: '支持者名單的加總不算作廢的花費', test: SALES, expect: '支持者名單的加總',
    edits: [['backend/club-store.js', 's.creator_id = ? AND s.void = 0), 0) AS spent', 's.creator_id = ? AND s.void >= 0), 0) AS spent']] },
  { rule: '只有作廢花費的會員也算有紀錄（不能刪除，帳才對得起來）', test: SALES, expect: '只有一筆作廢花費（沒有訂單、沒有方案）的會員照樣不能刪除',
    edits: [['backend/club-store.js', '(SELECT COUNT(*) FROM spends WHERE member_id = ? OR to_member = ?)', '(SELECT COUNT(*) FROM spends WHERE (member_id = ? OR to_member = ?) AND void = 0)']] },
  // 方案區塊什麼時候自動補上（規格第 7.2 節的 onSale）
  { rule: '只開客製影片、沒有方案：補上方案區塊（客製影片卡放在裡面）', test: SALES, expect: '沒有方案、只開客製影片：補上方案區塊',
    edits: [['backend/page-store.js', '    if (sw.custom) return true;\n', '']] },
  { rule: '方案一種買法都不賣、客製影片也關著：不補方案區塊（照收費方式的開關看有沒有在賣）', test: SALES, expect: '有販售中的方案，但門檻費與訂閱制都關著',
    edits: [['backend/page-store.js', 'return active.some((p) => sellable(p, sw));', 'return active.length > 0;']] },

  // ---- 後台第二輪的對手檢查找到的（修正時一起補的檢查） ----
  // 金額只收數字本身（和預算、報價一樣）：先 Number() 的話 [900]、'1000' 會被當成 900、1000 存下來
  { rule: '收費方式頁的起價只收數字本身', test: SALES, expect: '起價只收數字本身',
    edits: [['backend/club-store.js', "body.min === '' ? null : body.min;", "body.min === '' ? null : Number(body.min);"]] },
  { rule: '方案的價錢（30 天、365 天、門檻費）只收數字本身', test: SALES, expect: '方案的價錢只收數字本身',
    edits: [['backend/club-store.js', ": typeof v === 'number' ? v : NaN);", ': Number(v));']] },
  // 影片歸屬與公開程度：物件、陣列直接綁進 SQL，D1 會丟 D1_TYPE_ERROR（500）。本機的資料庫遇到陣列也會丟錯，所以這裡用陣列那一項抓（物件的在 tests/club-worker.mjs）
  { rule: '業主送來的歸屬（creatorId）只收文字，不綁進 SQL', test: SALES, expect: '影片歸屬與公開程度：代號是陣列',
    edits: [['backend/club-store.js', "    if (!byCreator && b.creatorId !== undefined && b.creatorId !== null && b.creatorId !== '' && typeof b.creatorId !== 'string') throw withField(fail('沒有這位創作者。', 404), 'creatorId');\n", '']] },
  { rule: '方案代號（minPlan）只收文字，不綁進 SQL', test: SALES, expect: '影片歸屬與公開程度：代號是陣列',
    edits: [['backend/club-store.js', "|| typeof minPlan !== 'string' ||", '||']] },
  // 觀看進度：管理員看得到每一支客製專屬影片（decide 第 1 條、片庫清單的 customs），進度也要照給。這一段帶一個 ?：換成一樣帶一個 ? 的條件
  { rule: '觀看進度：管理員看得到的客製專屬影片，進度照給（progressOf 的 admin）', test: SALES, expect: '「管理員」身分的會員看得到客製專屬',
    edits: [['backend/store.js', 'b.video_id = p.video_id) OR ? = 1)', 'b.video_id = p.video_id) OR ? = 2)']] },
  { rule: '同上：登入的回應照會員的身分傳 admin', test: SALES, expect: '「管理員」身分的會員看得到客製專屬',
    edits: [['backend/members.js', "store.progressOf(row.id, { admin: row.role === 'admin' })", 'store.progressOf(row.id)']] },
  { rule: '同上：片庫清單傳和 customs 同一個 admin（業主的管理端登入也算）', test: SALES, expect: '業主的管理端登入、同一個瀏覽器也登入一般會員',
    edits: [['backend/app.js', 'store.progressOf(me.id, { admin })', 'store.progressOf(me.id)']] },
];

const find = process.argv.includes('--find');
const TMP = resolve(tmpdir());
// 只刪這個檢查自己開的暫時資料夾（就在系統的暫時資料夾底下、名字是 oo-sales-meta- 開頭），別的路徑一律不動
const drop = (dir) => { if (resolve(dirname(dir)) === TMP && basename(dir).startsWith('oo-sales-meta-')) rmSync(dir, { recursive: true, force: true }); };
// 在暫時的資料夾裡改壞、跑檢查。stale：找不到要改壞的那一段（或不只一處）
function trial(rule, test) {
  const dir = mkdtempSync(join(TMP, 'oo-sales-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  copyShared(root, dir);
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true });
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  for (const f of [SALES, MATH, 'tests/fixtures/club-kit.mjs']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    for (const [f, from, to] of rule.edits) {
      const file = join(dir, f), text = readFileSync(file, 'utf8');
      if (text.split(from).length !== 2) { drop(dir); return Promise.resolve({ stale: f }); }
      writeFileSync(file, text.replace(from, to));
    }
    if (find) { drop(dir); return Promise.resolve({ found: true }); }
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [rule ? rule.test : test], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      drop(dir);
      done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') });
    });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };

if (!find) for (const test of [SALES, MATH]) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過（確認這個做法本身沒問題）`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
// 一次跑四條，省時間（每一條各用自己的暫時資料夾）
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map((r) => trial(r)));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${got.stale} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    if (got.found) { ok(`找得到「${r.rule}」要改壞的那幾段`, true); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條收費方式的規則${find ? '都找得到要改壞的地方' : '改壞之後，檢查都抓得到'}`);
process.exit(fail ? 1 : 0);
