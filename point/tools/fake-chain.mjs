#!/usr/bin/env node
/*
 * 假的鏈（只給這台電腦與檢查用，業主版-FR-006）：不連任何區塊鏈，轉入是自己寫進一個 JSON 檔（或記憶體）。
 * ------------------------------------------------------------
 * 當模組用：
 *   const fake = makeFakeChain(檔案路徑或 null);
 *   fake.providers        給 watch.js 的 makeWatcher（四條鏈都是讀這一份）
 *   fake.add({ chain, tx, index, contract, from, to, raw, at, confirmations, final })
 *   fake.confirm(chain, tx, confirmations, final)
 *
 * 當指令用（開發伺服器開著時，替一張訂單「付款」，看畫面怎麼變）：
 *   node point/tools/fake-chain.mjs pay 訂單號            照訂單金額轉入，0 次確認（畫面變「等確認」）
 *   node point/tools/fake-chain.mjs pay 訂單號 --amount 10.5   轉一個不對的金額（應該配不上）
 *   node point/tools/fake-chain.mjs confirm 訂單號        把那筆轉入的確認數補滿（下一輪對帳就入點）
 *   假鏈的檔案：.local/point-fake-chain.json；訂單從 .local/oo-point.sqlite 讀（可以用 POINT_DB 換）。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAINS, CHAIN_ORDER } from '../backend/chains.js';

// 開發與檢查用的假收款地址：樣子對，但不是任何人的錢包，不要轉帳
export const DEV_RECEIVE = {
  tron: 'TPointDevTestAddressDoNotPay111111',
  bsc: '0x00000000000000000000000000000000000De7e5',
  sol: 'PointDevTestAddressDoNotPay11111111111111',
  eth: '0x00000000000000000000000000000000000De7e5',
};

export function makeFakeChain(file = null) {
  let mem = [];
  const load = () => (file ? (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []) : mem);
  const save = (list) => { if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(list, null, 1)); } else mem = list; };
  const providers = {};
  for (const chain of CHAIN_ORDER) {
    providers[chain] = {
      // 故意不照收款地址篩：真的零件給的資料也不可信，收款人要由 watch.js 自己再檢查一次（meta-tests/risk/point-rules.mjs 靠這個抓得到）
      async transfers({ since }) {
        return load().filter((t) => t.chain === chain && t.at >= since).map((t) => ({ ...t }));
      },
    };
  }
  return {
    providers,
    add(t) { const list = load(); list.push({ index: 0, from: 'FAKE-SENDER', confirmations: 0, final: false, ...t }); save(list); },
    confirm(chain, tx, confirmations = 999, final = true) {
      const list = load();
      for (const t of list) if (t.chain === chain && t.tx === tx) { t.confirmations = confirmations; t.final = final; }
      save(list);
    },
    list: () => load(),
  };
}

// 鏈上的整數：金額（萬分之一的整數）× 10^(小數位數 − 4)
export const rawOf = (amount4, decimals) => (BigInt(amount4) * 10n ** BigInt(decimals - 4)).toString();

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [cmd, id, ...rest] = process.argv.slice(2);
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const fake = makeFakeChain(resolve(root, '.local/point-fake-chain.json'));
  const { openD1 } = await import('../../backend/sqlite-d1.js');
  const db = openD1(process.env.POINT_DB || resolve(root, '.local/oo-point.sqlite'));
  const o = id && (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first());
  if (!o || !['pay', 'confirm'].includes(cmd)) { console.log('用法：node point/tools/fake-chain.mjs pay|confirm 訂單號 [--amount 金額]'); process.exit(1); }
  const tx = 'FAKE' + o.id;
  if (cmd === 'pay') {
    const i = rest.indexOf('--amount');
    const amount4 = i >= 0 ? Math.round(Number(rest[i + 1]) * 10000) : o.amount4;
    const tok = CHAINS[o.chain].tokens[o.token];
    fake.add({ chain: o.chain, tx, contract: tok.contract, to: o.address, raw: rawOf(amount4, tok.decimals), at: Date.now() });
    console.log(`假鏈：${CHAINS[o.chain].name} 轉入 ${amount4 / 10000} ${o.token} 到收款地址（0 次確認）`);
  } else {
    fake.confirm(o.chain, tx);
    console.log('假鏈：確認數補滿');
  }
}
