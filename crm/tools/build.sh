#!/bin/sh
# 打包 Worker：wrangler.toml 的 [build]（wrangler dev／deploy）和 crm/tools/deploy.sh 都叫這支，不要直接叫 worker-build。
# ------------------------------------------------------------
# 這個專案的建置檔都放外接碟（2026-12-03 使用者決定，不放內建磁碟，業主版-FR-024 第 11 節）：
#   - Rust 套件：CARGO_HOME=<CARGO_HOME>（已經自己指定的就照你的）
#   - 打包要用的三個輔助程式（wasm-bindgen、wasm-opt、esbuild）：worker-build 自己會下載到內建磁碟的
#     ~/Library/Caches/worker-build，所以改放 $CARGO_HOME/worker-build/（資料夾名稱跟 worker-build 自己的快取一樣），
#     再用 WASM_BINDGEN_BIN、WASM_OPT_BIN、ESBUILD_BIN 指給 worker-build，它就不會再碰內建磁碟的快取。
#   - 版本：wasm-bindgen 照 Cargo.lock；wasm-opt、esbuild 照 worker-build 的版本（它原始碼 src/versions.rs 寫死的）。
#     外接碟上缺哪一個就停下來、印出從哪裡補，不會自己下載。
set -eu
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
CRM=$(cd "$(dirname "$0")/.." && pwd)
TOOLS="$CARGO_HOME/worker-build"

VER=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' "$CRM/Cargo.lock")
[ -n "$VER" ] || { echo "Cargo.lock 裡找不到 wasm-bindgen 的版本，沒有打包" >&2; exit 1; }

WB=$(worker-build --version 2>/dev/null | awk '{print $NF}')
case "$WB" in
  0.9.0) OPT_VER=133; ESB_VER=0.28.2 ;;
  *) echo "worker-build 是「$WB」，這支只認得 0.9.0 要的 wasm-opt、esbuild 版本；請先照它原始碼的 src/versions.rs 更新這裡，沒有打包" >&2; exit 1 ;;
esac

case "$(uname -sm)" in
  'Darwin arm64') T_WB=aarch64-apple-darwin; T_OPT=arm64-macos; T_ESB=darwin-arm64 ;;
  'Darwin x86_64') T_WB=x86_64-apple-darwin; T_OPT=x86_64-macos; T_ESB=darwin-x64 ;;
  *) echo "不認得這台電腦（$(uname -sm)），沒有打包" >&2; exit 1 ;;
esac

# need 環境變數名 資料夾 資料夾裡的程式 下載網址
need() {
  if [ ! -x "$TOOLS/$2/$3" ]; then
    echo "外接碟上沒有 $TOOLS/$2/$3，沒有打包。" >&2
    echo "補的方法（先問過使用者）：下載 $4，解開後把最外面那一層資料夾裡的東西放進 $TOOLS/$2/（跟 worker-build 自己下載的是同一個檔）。" >&2
    exit 1
  fi
  export "$1=$TOOLS/$2/$3"
}
need WASM_BINDGEN_BIN "wasm-bindgen-$T_WB-$VER" wasm-bindgen \
  "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$VER/wasm-bindgen-$VER-$T_WB.tar.gz"
need WASM_OPT_BIN "wasm-opt-$T_OPT-$OPT_VER" bin/wasm-opt \
  "https://github.com/WebAssembly/binaryen/releases/download/version_$OPT_VER/binaryen-version_$OPT_VER-$T_OPT.tar.gz"
need ESBUILD_BIN "esbuild-$T_ESB-$ESB_VER" bin/esbuild \
  "https://registry.npmjs.org/@esbuild/$T_ESB/-/$T_ESB-$ESB_VER.tgz"

exec worker-build "$@"
