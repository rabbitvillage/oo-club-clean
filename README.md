# oo-club

A self-hosted **creator video membership site** on Cloudflare Workers: a video catalogue with
player and subtitles, members and creators, subscription plans / single purchases / tips,
creator pages and studio, comments and reactions, live streaming chat, ads slots, traffic stats,
download-abuse early warning, plus three companion sub-projects (a top-up page, a creator
recruiting CRM written in Rust, and an experimental payment-confirmation "paycheck" module).

> This is a sanitized public copy of a client-delivery edition. It contains **no videos, no user
> data and no production endpoints**: domains are `example.com` / `example.net`, Cloudflare IDs are
> `YOUR_..._HERE` placeholders, and all credentials are kept outside the repository.

## Architecture

| Path | What it is |
|---|---|
| `site/` | Static front-end (home, watch, live, creator pages, studio, wallet, admin). Without a backend it shows fictional demo data from `site/js/catalog.js`. Vendored players/subtitle renderer in `site/vendor/` (hls.js, video.js, JASSUB + Noto Sans CJK; licenses included). |
| `backend/` | Cloudflare Worker (`backend/worker.js`): catalogue, members & creators, orders/payments, social, R2 and PikPak (WebDAV) media sources, subtitles, invisible watermark, first-frame thumbnails, live chat (Durable Object `ChatRoom`), download guard (Durable Object `WatchGuard`), stats. D1 schema is created automatically (`backend/schema.js`). |
| `point/` | Separate Worker for a crypto top-up page (USDT/USDC on TRON/BSC/ETH/SOL), talking to the main Worker only through a service binding. |
| `crm/` | Creator recruiting CRM (Rust → Wasm Worker, D1, Cloudflare Email). Has its own `wrangler.toml`, `API.md`, migrations and tests. |
| `paycheck/` | Experimental, isolated payment-confirmation module (rule engine + screen reader + example host configs). Off by default; see `Docs/plan/` before using. |
| `tools/` | Local dev server (`tools/dev.mjs`, local SQLite + simulated R2 via Miniflare), static preview, deploy, upload, watermark tools, keychain login helpers. |
| `apps/wm/` | Source of a small macOS watermarking app (`sh tools/build-wm-app.sh`). |
| `tests/`, `point/tests/`, `crm/tests/` | Functional tests (most run offline with a temp database). |
| `meta-tests/` | "Tests of the tests": mutate the project on purpose and check the tests catch it. |
| `Docs/` | Feature refinement records (`Docs/FR/`), plans/specs (`Docs/plan/`), custom query recipes (`Docs/custom-queries/`) — written in Traditional Chinese. |

## Install

Requirements: Node.js 26+, npm. Optional: Chrome (UI tests), ffmpeg (subtitle/watermark tests),
Rust + `worker-build` (CRM), macOS Keychain (`security`) for the credential helpers.

```bash
npm ci
```

## Configuration

Per-deployment settings are files, not environment variables:

| File | Keys |
|---|---|
| `instance.config.json` | `name` (Worker name), `domain`, `point` (top-up domain, optional), `d1.name` / `d1.id`, `r2`, `cloudflareAccount`, `appId`, `pikpak.borrow` / `pikpak.root` — see `Docs/版本設定.md` |
| `point/point.config.json` | `name`, `domain`, `club.service`, `d1`, `receive` (public receiving address per chain), `fiat` |
| `crm/wrangler.toml` | routes / `DESK_HOST` / `OPTOUT_HOST`, D1 binding (`database_id` is filled in by `crm/tools/deploy.sh`) |
| `crm/src/settings.rs` | `SENDER_DOMAIN` (mail sender domain) |

Secrets are never stored in the repository:

| Secret | Where |
|---|---|
| Admin password | macOS Keychain via `sh tools/admin-login.sh`; hashed and injected only during `sh tools/deploy.sh` |
| PikPak WebDAV account | Keychain via `sh tools/dav-login.sh`; injected at deploy (`tools/deploy.sh`) or as Worker secrets (`tools/cf-secrets.sh`) |
| Cloudflare Stream token | Keychain via `sh tools/stream-login.sh` |
| CRM keys | Worker secrets set by `crm/tools/deploy.sh` |

Optional environment variables for local tools and tests are listed in `.env.example`.

## Run

```bash
node tools/serve.mjs 4273          # static preview with demo data
node tools/dev.mjs 4275            # full local backend (temp SQLite + simulated R2)
node tests/club-api.mjs            # examples of offline tests
node --test paycheck/tests/
cd crm && cargo test --lib         # CRM unit tests
```

Deploying uses the Cloudflare `cf` CLI for the main site (`cloudflare.config.ts`,
`sh tools/deploy.sh --dry-run` first) and Wrangler for `crm/`. Fill in your own config first;
with placeholders the build refuses or targets nothing real.

## Authors and license

Original code by **takahashiyosuke** (author of all commits in the private source repository),
published by **rabbitvillage**. MIT — see [LICENSE](LICENSE).

---

## 繁體中文說明

oo-club『創作者影音會員站』：跑在 Cloudflare Workers 上的影視站，包含片庫與播放（字幕、隱形水印、第一幀縮圖）、會員與創作者、訂閱方案／單買／打賞、創作者頁與創作者後台、留言與心情反應、直播聊天室、廣告版位、流量統計、偷偷下載預警；另有三個附屬子專案：儲值頁 `point/`、創作者招募 CRM `crm/`（Rust）、實驗性的收款確認模組 `paycheck/`。

- 這是業主交付版去敏後的公開版：沒有影片、沒有使用者資料、不指向任何正式站。網域都是 `example.com`／`example.net`，Cloudflare 編號是 `YOUR_..._HERE` 佔位字。
- 帳密一律放 macOS 鑰匙圈，上架時才帶入，不寫進任何檔案；每個部署自己的設定在 `instance.config.json`、`point/point.config.json`、`crm/wrangler.toml`。
- 安裝：`npm ci`；本機預覽：`node tools/serve.mjs 4273`；完整本機後台：`node tools/dev.mjs 4275`；檢查：`tests/`、`meta-tests/`、`crm/tests/`、`paycheck/tests/`。
- 文件（繁體中文）：`Docs/版本設定.md`、`Docs/FR/`（功能修訂紀錄）、`Docs/plan/`（規格）、`Docs/custom-queries/`（常用查詢）。原本的母版說明保留在 `Docs/母版說明-原README.md`。
- 原作者：takahashiyosuke；發布：rabbitvillage。授權：MIT。
