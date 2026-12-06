#!/bin/sh
# 招募 CRM：Cloudflare 帳號上「只做一次」的設定（業主版-FR-024）。cf 直接改正式帳號，所以一律先預演給你看。
# ------------------------------------------------------------
# 用法（在專案根目錄）：
#   sh crm/tools/cf-setup.sh --dry-run                預演：每一步都加 --dry-run，只印出會送出的請求，什麼都不改
#   sh crm/tools/cf-setup.sh                          真的做（你看過預演、當次同意之後）
#   sh crm/tools/cf-setup.sh --mail-route --dry-run   上架之後才做（Worker 要先存在）：預演「example.net 的來信全部交給 oo-crm」
#   sh crm/tools/cf-setup.sh --mail-route             真的做（同上，同意之後）
# 已經做過的步驟會跳過（先唯讀查一次，再決定要不要做）。
#
# 做的事：
#   1. 建 D1 資料庫 oo-crm（放在亞太區）
#   2. example.net 開「寄信」（Email Sending）：Cloudflare 會在 cf-bounce.example.net 加退信用的 MX、SPF、DKIM，
#      並在 _dmarc.example.net 加 DMARC（p=reject：別人冒用 example.net 寄的信會被拒收；已經有 DMARC 就不動）
#   3. example.net 開「收信」（Email Routing）：在 example.net 本身加收信用的 MX 與 SPF
#      （example.net 現在沒有任何信件紀錄，不會蓋掉東西）
#   4. --mail-route：所有寄到 @example.net 的信交給 oo-crm 這個 Worker（回信、退信通知、其他來信都進 CRM）
ZONE=example.net
DB=oo-crm
WORKER=oo-crm
DRY=''
MAIL_ROUTE=''
for a in "$@"; do
  case "$a" in
    --dry-run) DRY='--dry-run' ;;
    --mail-route) MAIL_ROUTE=1 ;;
    *) echo "不認得的參數：$a"; exit 2 ;;
  esac
done
command -v cf >/dev/null 2>&1 || { echo '找不到 cf（Cloudflare 的命令列工具）'; exit 1; }

# 印出要跑的指令再跑；預演時加 --dry-run（cf 只會印出請求，不會送出）
run() {
  echo "＞ cf $* $DRY"
  if ! cf "$@" $DRY; then
    echo '這一步失敗，停下來（上面是 Cloudflare 回的訊息）'
    exit 1
  fi
  echo
}

if [ -n "$MAIL_ROUTE" ]; then
  echo '── 收到的信交給 oo-crm ──'
  if cf email-routing rules catch-all get --zone "$ZONE" 2>/dev/null | tr -d ' \n' | grep -q "\"type\":\"worker\",\"value\":\[\"$WORKER\"\]"; then
    echo "已經設好：寄到 @$ZONE 的信會交給 $WORKER，跳過。"
    exit 0
  fi
  run email-routing rules catch-all update --zone "$ZONE" --name "全部交給招募 CRM" --enabled \
    --matchers '[{"type":"all"}]' --actions "[{\"type\":\"worker\",\"value\":[\"$WORKER\"]}]"
  [ -z "$DRY" ] && echo "好了：寄到 @$ZONE 的信會交給 $WORKER。"
  exit 0
fi

echo "── 1. D1 資料庫 $DB ──"
if cf d1 list 2>/dev/null | grep -q "\"name\": \"$DB\""; then
  echo "已經有 $DB，跳過。"
  echo
else
  run d1 create --name "$DB" --primary-location-hint apac
fi

echo "── 2. $ZONE 開寄信（Email Sending）──"
if cf email-sending subdomains list --zone "$ZONE" 2>/dev/null | grep -q "\"name\": \"$ZONE\""; then
  echo '已經開了，跳過。'
  echo
else
  run email-sending subdomains create --zone "$ZONE" --name "$ZONE"
fi
if [ -z "$DRY" ]; then
  echo '寄信要的 DNS 紀錄（errors 是空的才算好；剛加的要幾分鐘生效）：'
  cf email-sending subdomains preview --zone "$ZONE" --name "$ZONE" 2>&1 | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const j = JSON.parse(s); console.log(`  應有 ${j.records.length} 筆、還缺 ${j.errors.length} 筆`); for (const e of j.errors) console.log("  缺：", e.code, e.missing?.name ?? ""); }
      catch { console.log(s.slice(0, 800)); }
    });'
  echo
fi

echo "── 3. $ZONE 開收信（Email Routing）──"
if cf email-routing settings get --zone "$ZONE" 2>/dev/null | grep -q '"enabled": true'; then
  echo '已經開了，跳過。'
  echo
else
  # 不帶 --name：那個欄位只給子網域用，根網域帶了會被拒（2026-12-03 實測：2007 must be a subdomains of example.net）
  run email-routing enable --zone "$ZONE"
fi

if [ -n "$DRY" ]; then
  echo '以上是預演，什麼都沒改。'
else
  echo "好了。接著：sh crm/tools/deploy.sh --dry-run（上架預演）；上架之後再跑 sh crm/tools/cf-setup.sh --mail-route --dry-run。"
fi
