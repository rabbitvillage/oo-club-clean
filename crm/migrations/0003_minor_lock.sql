-- 疑似未成年的雜湊鎖（2026-12-04，FR-024 第 12 節）
--
-- 原本的漏洞：一個人先轉「不再聯絡」（例如點了退訂），之後才被標疑似未成年。
-- 他的雜湊早就在名單上、原因是退訂；標記時用 INSERT OR IGNORE 再寫一次會被忽略，原因不會變。
-- 解除流程只保護原因是 suspected_minor 的雜湊，所以這些雜湊能被一般解除刪掉，
-- 刪掉後同一個人再被匯入，會變成一位新的「待審」。
--
-- 改成：名單上每一筆另外記「被誰的疑似未成年標記鎖住」，鎖住的不能刪。
--   minor_lock IS NULL  沒鎖（一般的不再聯絡）
--   minor_lock = N（>0）被創作者 N 的疑似未成年標記鎖住；N 被管理員確認誤標時才解開
--   minor_lock = 0      永久鎖住：匯入時蒐集程式標的，或同一筆被兩個以上的人鎖住
ALTER TABLE suppressions ADD COLUMN minor_lock INTEGER CHECK (minor_lock IS NULL OR minor_lock >= 0);

-- 既有資料一起補鎖
-- 1. 原因是疑似未成年的：鎖在名下的人身上；沒有名下的人（匯入時寫的）就永久鎖住
UPDATE suppressions SET minor_lock = COALESCE(creator_id, 0) WHERE reason = 'suspected_minor';
-- 2. 現在標著疑似未成年的人：他名下其他原因（退訂、拒絕…）的雜湊也鎖住
UPDATE suppressions SET minor_lock = creator_id
 WHERE minor_lock IS NULL AND creator_id IN (SELECT id FROM creators WHERE suspected_minor = 1);
-- 3. 匯入時被標疑似未成年的帳號雜湊（匯入紀錄裡還留著的），撞到別的原因的那幾筆：永久鎖住
UPDATE suppressions SET minor_lock = 0
 WHERE minor_lock IS NULL AND identifier_hash IN (
   SELECT json_extract(p.value, '$[1]') FROM import_rows r, json_each(r.minor_hashes) p WHERE r.minor_hashes IS NOT NULL
 );

CREATE INDEX suppressions_minor_lock ON suppressions(minor_lock) WHERE minor_lock IS NOT NULL;

-- 原因是疑似未成年的，寫進來時一定要鎖
CREATE TRIGGER suppressions_minor_insert BEFORE INSERT ON suppressions
WHEN NEW.reason = 'suspected_minor' AND NEW.minor_lock IS NULL
BEGIN
  SELECT RAISE(ABORT, 'crm:minor_lock_required');
END;

-- 鎖住的不能刪（一般解除、直接改資料庫都一樣）
CREATE TRIGGER suppressions_minor_no_delete BEFORE DELETE ON suppressions
WHEN OLD.minor_lock IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'crm:minor_locked');
END;

-- 鎖只能加、或升成永久（0）；只有鎖住它的那個人已經不是疑似未成年（管理員確認誤標）時才能解開
-- （要用 IS 0，不能用 = 0：新值是 NULL 時 = 0 得到「不知道」，整個條件就不成立、擋不住解鎖）
CREATE TRIGGER suppressions_minor_unlock BEFORE UPDATE OF minor_lock ON suppressions
WHEN OLD.minor_lock IS NOT NULL AND NEW.minor_lock IS NOT OLD.minor_lock AND NOT (
  NEW.minor_lock IS 0
  OR (NEW.minor_lock IS NULL AND OLD.minor_lock > 0
      AND EXISTS (SELECT 1 FROM creators c WHERE c.id = OLD.minor_lock AND c.suspected_minor = 0))
)
BEGIN
  SELECT RAISE(ABORT, 'crm:minor_locked');
END;
