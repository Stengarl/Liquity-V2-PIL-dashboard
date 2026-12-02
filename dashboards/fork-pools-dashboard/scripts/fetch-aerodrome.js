// Aerodrome BD/USDC (Base, stable "sAMM" pool, 0.05 % fee).
//
// Volume = USDC leg of every Swap event. Fees = the pool's own Fees events (exact amounts per swap).
// In Aerodrome's ve(3,3) model, LP tokens staked in the gauge (needed to earn AERO) send their trading fees
// to veAERO voters, not to the LPs: LP fees = fees × the unstaked share, read at each epoch end
// (pool.balanceOf(gauge) / totalSupply, ~99.99 % staked on 2026-10-20).
// Incentives = AERO notified to the gauge in each epoch (gauge NotifyReward events: Aerodrome epochs also
// flip on Thursday 00:00 UTC, so one notification funds one Liquity epoch), valued at the daily AERO price.
// TVL = reserves at each epoch end; USDC at its DefiLlama price, BD at the pool's own quote
// (getAmountOut of 1 BD -> USDC; BD has no DefiLlama price).
//
// Run: node scripts/fetch-aerodrome.js    Output: data/pools-aerodrome.json

const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS } = require("./pools-config");
const k = require("../../../shared/keccak");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);

const VOTER = "0x16613524e02ad97edfef371bc883f2f5d6c480a5";
const AERO = "0x940181a94a35a4569e4529a3cdfb74e38fd98631";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const T = {
  SWAP: "0xb3e2773606abfd36b5bd91394b3a54d1398336c65005baf7bf7a05efeffaf75b",
  FEES: "0x112c256902bf554b6ed882d2936687aaeb4225e8cd5b51303c90ca6cf43a8602",
  NOTIFY: "0x095667752957714306e1a6ad83495404412df6fdb932fca6dc849a7ee910d4c1",
};

(async () => {
  const p = POOLS.find((x) => x.family === "aerodrome");
  const chain = "base";
  const nowTs = Math.floor(Date.now() / 1000);
  const fromEpoch = L.epochOf(Date.parse(p.created) / 1000);
  const EB = await epochBlocks(chain, fromEpoch, nowTs);
  const gauge = "0x" + (await L.ethCall(chain, VOTER, "0xb9a09fd5" + L.pad(p.address))).slice(26);
  const token0 = "0x" + (await L.ethCall(chain, p.address, "0x0dfe1681")).slice(26);
  const usdcIs1 = token0 !== USDC;
  console.log(`gauge ${gauge}, token0 ${token0}, epochs ${fromEpoch}..${EB.toEpoch}`);

  // logs (cached like the v3 swaps)
  const rawFile = path.join(L.DATA_DIR, "raw", "aerodrome.json");
  const cache = fs.existsSync(rawFile) ? JSON.parse(fs.readFileSync(rawFile, "utf8")) : { lastBlock: EB.first[fromEpoch] - 1, swaps: [], fees: [], notify: [] };
  const t0 = Date.now();
  const logs = await L.getLogs(chain, { address: [p.address, gauge], topics: [[T.SWAP, T.FEES, T.NOTIFY]] }, cache.lastBlock + 1, EB.head, {
    conc: 3, onProgress: (d, n) => console.log(`  logs ${d}/${n} (${Math.round((Date.now() - t0) / 1000)}s)`) });
  for (const l of logs) {
    const b = parseInt(l.blockNumber, 16), a = l.address.toLowerCase(), t = l.topics[0];
    if (a === p.address && t === T.SWAP) cache.swaps.push([b, ...[0, 1, 2, 3].map((i) => L.uint(l.data, i).toString())]);
    else if (a === p.address && t === T.FEES) cache.fees.push([b, L.uint(l.data, 0).toString(), L.uint(l.data, 1).toString()]);
    else if (a === gauge && t === T.NOTIFY) cache.notify.push([b, L.uint(l.data, 0).toString()]);
  }
  cache.lastBlock = EB.head;
  fs.mkdirSync(path.dirname(rawFile), { recursive: true });
  fs.writeFileSync(rawFile, JSON.stringify(cache));
  console.log(`  ${logs.length} new logs; cache: ${cache.swaps.length} swaps, ${cache.fees.length} fee events, ${cache.notify.length} notifies`);

  const aeroPx = await L.priceSeries(`base:${AERO}`, L.epochStart(fromEpoch), nowTs);
  const usdcPx = await L.priceSeries(`base:${USDC}`, L.epochStart(fromEpoch), nowTs);
  const dec = usdcIs1 ? [18, 6] : [6, 18];
  const rows = [];
  for (let e = fromEpoch; e <= EB.toEpoch; e++) {
    const b = EB.lastBlockOf(e), endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
    const [r0, r1] = await (async () => { const r = await L.ethCall(chain, p.address, sel("getReserves()"), b); return [L.uint(r, 0), L.uint(r, 1)]; })();
    const supply = BigInt(await L.ethCall(chain, p.address, sel("totalSupply()"), b));
    const staked = await L.balanceOf(chain, p.address, gauge, b);
    const stakedShare = supply > 0n ? Number((staked * 1000000n) / supply) / 1e6 : 0;
    let bdPx = 1;
    try { bdPx = L.toNum(BigInt(await L.ethCall(chain, p.address, sel("getAmountOut(uint256,address)") + L.pad(10n ** 18n) + L.pad(usdcIs1 ? token0 : "0x252d36f435582ecb01686448d21e8c9ea0b2ca65"), b)), 6); } catch {}
    const bd = L.toNum(usdcIs1 ? r0 : r1, 18), usdc = L.toNum(usdcIs1 ? r1 : r0, 6);
    const tvlUsd = bd * bdPx + usdc * (usdcPx.at(endTs) ?? 1);
    const inE = (x) => EB.epochOfBlock(x[0]) === e;
    let vol = 0, n = 0;
    for (const s of cache.swaps.filter(inE)) {
      const v = s.slice(1).map(BigInt); // a0In a1In a0Out a1Out
      vol += usdcIs1 ? L.toNum(v[1] + v[3], 6) : L.toNum(v[0] + v[2], 6); n++;
    }
    let fees = 0;
    for (const f of cache.fees.filter(inE)) fees += usdcIs1 ? L.toNum(BigInt(f[1]), 18) * bdPx + L.toNum(BigInt(f[2]), 6) : L.toNum(BigInt(f[1]), 6) + L.toNum(BigInt(f[2]), 18) * bdPx;
    const aero = cache.notify.filter(inE).reduce((s, x) => s + L.toNum(BigInt(x[1]), 18), 0);
    const aeroUsd = aero * (aeroPx.at(L.epochStart(e) + 3600) ?? 0);
    rows.push({ epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch,
      tvlUsd: Math.round(tvlUsd), balances: [+bd.toFixed(2), +usdc.toFixed(2)], bdPrice: +bdPx.toFixed(5),
      volumeUsd: +vol.toFixed(2), swapCount: n, totalSwapFeesUsd: +fees.toFixed(2),
      votersFeesUsd: +(fees * stakedShare).toFixed(2), feesUsd: +(fees * (1 - stakedShare)).toFixed(2), stakedSharePct: +(stakedShare * 100).toFixed(2),
      incentives: aero ? [{ token: "AERO", amount: +aero.toFixed(2), usd: +aeroUsd.toFixed(2) }] : [] });
    console.log(`  epoch ${e}: TVL $${Math.round(tvlUsd)}, vol $${Math.round(vol)} (${n} swaps), fees $${fees.toFixed(2)}, staked ${(stakedShare * 100).toFixed(2)}%, ${aero.toFixed(0)} AERO ($${aeroUsd.toFixed(0)}), BD $${bdPx.toFixed(4)}`);
  }
  L.writeJson("pools-aerodrome.json", { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head,
    pools: [{ id: p.id, label: p.label, coin: p.coin, chain: p.chain, dex: "Aerodrome", address: p.address, gauge, tokens: ["BD", "USDC"], isDex: true, epochRows: rows }] });
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
