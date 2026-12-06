#!/bin/sh
# 招募 CRM 上架（業主版-FR-024）：只用這支。先預演給你看，你當次同意才正式上。
# ------------------------------------------------------------
# 用法（在專案根目錄）：
#   sh crm/tools/deploy.sh --dry-run     預演：不帶鑰匙打包，列出這次會上去的東西、資料庫還沒套用的版本，不改任何東西
#   sh crm/tools/deploy.sh --keys-init   第一次才要：產生兩把鑰匙放進鑰匙圈（已經有就不動）
#   sh crm/tools/deploy.sh               正式上架
#
# 正式上架做的事：
#   1. 從鑰匙圈拿兩把鑰匙（oo-crm-hash-salt：不再聯絡名單的雜湊；oo-crm-totp-key：兩步驟密鑰的加密）。
#      沒有就停，不會自己產生新的（鑰匙換了，以前的不再聯絡名單就比對不到人）。
#   2. 找 D1 資料庫 oo-crm 的編號，填進 wrangler.toml（只有第一次；資料庫用 crm/tools/cf-setup.sh 建）。
#   3. 套用還沒套用的資料庫版本（migrations）。
#   4. 帶鑰匙打包、上架（desk.example.net、optout.example.net；第一次會自動加這兩個網址的 DNS 與憑證）。
#   5. 不帶鑰匙重新打包一次，蓋掉本機打包結果裡的鑰匙。
#   6. 檢查兩個網址的 /healthz。
# 鑰匙只在打包的那幾秒放在環境變數裡，不寫進任何檔案，也不用 Cloudflare 的密鑰設定。
CRM=$(cd "$(dirname "$0")/.." && pwd)
WRANGLER="$CRM/../node_modules/.bin/wrangler"
SALT_ITEM=oo-crm-hash-salt
TOTP_ITEM=oo-crm-totp-key
DB=oo-crm
PLACEHOLDER=00000000-0000-0000-0000-000000000000
export CI=1
# 這個專案的 Rust 套件放外接碟（2026-12-03 使用者決定，不放內建磁碟）；已經自己指定 CARGO_HOME 的就照你的
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
cd "$CRM" || exit 1
[ -x "$WRANGLER" ] || { echo "找不到 wrangler：$WRANGLER"; exit 1; }

has_key() { security find-generic-password -s "$1" >/dev/null 2>&1; }
db_id() {
  "$WRANGLER" d1 list --json 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const db = JSON.parse(s.slice(s.indexOf("["))).find((x) => x.name === process.argv[1]); if (db) console.log(db.uuid); } catch {}
    });' "$DB"
}
# 正式那一段（第一個 [[d1_databases]]）現在填的編號
toml_id() { sed -n 's/^database_id = "\(.*\)"$/\1/p' wrangler.toml | head -1; }

case "$1" in
--keys-init)
  for item in $SALT_ITEM $TOTP_ITEM; do
    if has_key "$item"; then
      echo "鑰匙圈已經有 $item，不動它。"
    else
      security add-generic-password -s "$item" -a oo-crm -l "招募 CRM：$item" -w "$(openssl rand -hex 32)" || exit 1
      echo "已產生 $item，放在鑰匙圈。"
    fi
  done
  echo '請另外備份這兩把鑰匙（例如存進 1Password）：鑰匙不見的話，不再聯絡名單比對不到人、所有人要重新設定兩步驟。'
  echo '看鑰匙的指令在 Docs/custom-queries/業主版-招募CRM.md。'
  exit 0
  ;;
--dry-run)
  echo '── 預演：不帶鑰匙打包，不會上傳、不會改資料庫 ──'
  OUT=$(mktemp -d "${TMPDIR:-/tmp}/oo-crm-dry.XXXXXX")
  "$WRANGLER" deploy --dry-run --outdir "$OUT" || exit 1
  echo
  echo "鑰匙圈：$(has_key $SALT_ITEM && echo '有' || echo '沒有') $SALT_ITEM、$(has_key $TOTP_ITEM && echo '有' || echo '沒有') $TOTP_ITEM"
  ID=$(db_id)
  if [ -z "$ID" ]; then
    echo "D1 資料庫 $DB：還沒建（先跑 sh crm/tools/cf-setup.sh --dry-run）"
  else
    echo "D1 資料庫 $DB：$ID；wrangler.toml 現在填的是 $(toml_id)"
    echo '還沒套用到正式資料庫的版本：'
    "$WRANGLER" d1 migrations list "$DB" --remote
  fi
  exit 0
  ;;
'') ;;
*)
  echo "不認得的參數：$1（用 --dry-run、--keys-init，或不加參數正式上架）"
  exit 2
  ;;
esac

# ───── 正式上架 ─────
SALT=$(security find-generic-password -s "$SALT_ITEM" -w 2>/dev/null)
TOTP=$(security find-generic-password -s "$TOTP_ITEM" -w 2>/dev/null)
if [ ${#SALT} -lt 64 ] || [ ${#TOTP} -ne 64 ]; then
  echo "鑰匙圈裡沒有完整的鑰匙（$SALT_ITEM、$TOTP_ITEM）。第一次請先跑：sh crm/tools/deploy.sh --keys-init"
  exit 1
fi

ID=$(db_id)
[ -n "$ID" ] || { echo "找不到 D1 資料庫 $DB：先跑 sh crm/tools/cf-setup.sh"; exit 1; }
NOW_ID=$(toml_id)
if [ "$NOW_ID" = "$PLACEHOLDER" ]; then
  # 只換第一個（正式那一段）；本機開發那一段的編號不用
  node -e '
    const fs = require("fs"); const f = "wrangler.toml"; const s = fs.readFileSync(f, "utf8");
    fs.writeFileSync(f, s.replace(`database_id = "${process.argv[1]}"`, () => `database_id = "${process.argv[2]}"`));' "$PLACEHOLDER" "$ID" || exit 1
  echo "wrangler.toml 填好正式資料庫的編號：$ID"
elif [ "$NOW_ID" != "$ID" ]; then
  echo "wrangler.toml 填的資料庫編號（$NOW_ID）和 Cloudflare 上的 $DB（$ID）不一樣，停下來（請先確認是哪一個）"
  exit 1
fi

echo '── 套用資料庫版本 ──'
"$WRANGLER" d1 migrations apply "$DB" --remote || { echo '套用資料庫版本失敗，沒有上架'; exit 1; }

# 不管成功或失敗，最後都用不帶鑰匙的設定重新打包，蓋掉本機打包結果裡的鑰匙
SCRUBBED=''
scrub() {
  [ -n "$SCRUBBED" ] && return
  SCRUBBED=1
  echo '── 重新打包（不帶鑰匙），清掉本機打包結果裡的鑰匙 ──'
  if env -u CRM_HASH_SALT -u CRM_TOTP_KEY sh tools/build.sh --release > /dev/null 2>&1; then
    echo '已清掉。'
  else
    echo '提醒：重新打包失敗，請在 crm/ 裡手動跑一次 sh tools/build.sh --release。'
  fi
}
trap scrub EXIT
trap 'scrub; exit 1' INT TERM

echo '── 帶鑰匙打包並上架 ──'
CRM_HASH_SALT="$SALT" CRM_TOTP_KEY="$TOTP" "$WRANGLER" deploy
STATUS=$?
SALT=''
TOTP=''
[ $STATUS -eq 0 ] || { echo '上架失敗（上面是 wrangler 的訊息）'; exit 1; }

echo '── 檢查兩個網址 ──'
# 新網址這台電腦可能還記著「查不到」，所以直接問 1.1.1.1 拿位址再連
for host in desk.example.net optout.example.net; do
  ok=''
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    IP=$(dig +short @1.1.1.1 "$host" A | grep -E '^[0-9.]+$' | head -1)
    if [ -n "$IP" ] && [ "$(curl -s --max-time 10 --resolve "$host:443:$IP" "https://$host/healthz")" = 'ok' ]; then
      ok=1
      break
    fi
    sleep 10
  done
  [ -n "$ok" ] && echo "$host：正常" || echo "$host：兩分鐘內還連不上（新網址的憑證可能還在發，稍後再試：curl https://$host/healthz）"
done
echo '上架完成。第一次上架接著要做：node crm/tools/setup-link.mjs --remote（產生第一位管理員的連結），以及 sh crm/tools/cf-setup.sh --mail-route --dry-run'
