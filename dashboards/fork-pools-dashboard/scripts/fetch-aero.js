// Aero BD/USDC (Base, "sAMMV2" stable pool) — the pool that replaced Aerodrome BD/USDC when Aerodrome
// migrated to Aero (aero.xyz) on 2026-10-22. Same pool ABI as Aerodrome v2 (getReserves, getAmountOut,
// Swap/Fees events), new emission plumbing:
//
// Volume = USDC leg of every Swap event. Fees = the pool's own Fees events. As on Aerodrome, LP tokens staked
// in the gauge (required to earn emissions) send their trading fees away from the LPs (ClaimFees pushes them to
// the gauge's fee receiver, i.e. the sAERO allocators): LP fees = fees × the unstaked share, read at each epoch
// end (gauge.balanceOf(LP) / pool.totalSupply; ~100 % staked since the pool opened).
// Incentives = AERO actually emitted to the gauge, read from the LeafVoter's GaugeCapSettled events
// (effectiveShare; the surplus is what the emission cap refused to mint, kept here for information). Aero mints
// on claim, so the gauge holds no AERO and there is no NotifyReward to read as on Aerodrome.
// TVL = reserves at each epoch end; USDC at its DefiLlama price, BD at the pool's own quote (getAmountOut).
//
// Run: node scripts/fetch-aero.js    Output: data/pools-aero.json

const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS } = require("./pools-config");
const k = require("../../../shared/keccak");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);

const VOTER = "0x382409fad8503fbcdbb27a4211551fa03e884078"; // LeafVoter (same address on Base and Ethereum)
const AERO = "0x940181a94a35a4569e4529a3cdfb74e38fd98631";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const BD = "0x252d36f435582ecb01686448d21e8c9ea0b2ca65";
const T = {
  SWAP: "0xb3e2773606abfd36b5bd91394b3a54d1398336c65005baf7bf7a05efeffaf75b",
  FEES: "0x112c256902bf554b6ed882d2936687aaeb4225e8cd5b51303c90ca6cf43a8602",
  SETTLED: "0x" + k.keccak256("GaugeCapSettled(address,uint128,uint128,uint128,uint256)"),
};

(async () => {
  const p = POOLS.find((x) => x.family === "aero");
  const chain = "base";
  const nowTs = Math.floor(Date.now() / 1000);
  const fromEpoch = L.epochOf(Date.parse(p.created) / 1000);
  const EB = await epochBlocks(chain, fromEpoch, nowTs);
  const token0 = "0x" + (await L.ethCall(chain, p.address, "0x0dfe1681")).slice(26);
  const usdcIs1 = token0 !== USDC;
  console.log(`gauge ${p.gauge}, token0 ${token0}, epochs ${fromEpoch}..${EB.toEpoch}`);

  const rawFile = path.join(L.DATA_DIR, "raw", "aero.json");
  const cache = fs.existsSync(rawFile) ? JSON.parse(fs.readFileSync(rawFile, "utf8")) : { lastBlock: EB.first[fromEpoch] - 1, swaps: [], fees: [], settled: [] };
  const t0 = Date.now();
  const [poolLogs, voterLogs] = await Promise.all([
    L.getLogs(chain, { address: [p.address], topics: [[T.SWAP, T.FEES]] }, cache.lastBlock + 1, EB.head, {
      conc: 3, onProgress: (d, n) => console.log(`  pool logs ${d}/${n} (${Math.round((Date.now() - t0) / 1000)}s)`) }),
    L.getLogs(chain, { address: [VOTER], topics: [T.SETTLED, L.addrTopic(p.gauge)] }, cache.lastBlock + 1, EB.head, {
      conc: 3, onProgress: (d, n) => console.log(`  voter logs ${d}/${n} (${Math.round((Date.now() - t0) / 1000)}s)`) }),
  ]);
  for (const l of poolLogs) {
    const b = parseInt(l.blockNumber, 16);
    if (l.topics[0] === T.SWAP) cache.swaps.push([b, ...[0, 1, 2, 3].map((i) => L.uint(l.data, i).toString())]);
    else cache.fees.push([b, L.uint(l.data, 0).toString(), L.uint(l.data, 1).toString()]);
  }
  for (const l of voterLogs) cache.settled.push([parseInt(l.blockNumber, 16), L.uint(l.data, 0).toString(), L.uint(l.data, 1).toString()]);
  cache.lastBlock = EB.head;
  fs.mkdirSync(path.dirname(rawFile), { recursive: true });
  fs.writeFileSync(rawFile, JSON.stringify(cache));
  console.log(`  ${poolLogs.length + voterLogs.length} new logs; cache: ${cache.swaps.length} swaps, ${cache.fees.length} fee events, ${cache.settled.length} settlements`);

  const aeroPx = await L.priceSeries(`base:${AERO}`, L.epochStart(fromEpoch), nowTs);
  const usdcPx = await L.priceSeries(`base:${USDC}`, L.epochStart(fromEpoch), nowTs);
  const rows = [];
  for (let e = fromEpoch; e <= EB.toEpoch; e++) {
    const b = EB.lastBlockOf(e), endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
    const r = await L.ethCall(chain, p.address, sel("getReserves()"), b);
    const [r0, r1] = [L.uint(r, 0), L.uint(r, 1)];
    const supply = BigInt(await L.ethCall(chain, p.address, sel("totalSupply()"), b));
    const staked = await L.balanceOf(chain, p.address, p.gauge, b);
    const stakedShare = supply > 0n ? Number((staked * 1000000n) / supply) / 1e6 : 0;
    let bdPx = 1;
    try { bdPx = L.toNum(BigInt(await L.ethCall(chain, p.address, sel("getAmountOut(uint256,address)") + L.pad(10n ** 18n) + L.pad(BD), b)), 6); } catch {}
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
    let aero = 0, surplus = 0;
    for (const x of cache.settled.filter(inE)) { aero += L.toNum(BigInt(x[1]), 18); surplus += L.toNum(BigInt(x[2]), 18); }
    const aeroUsd = aero * (aeroPx.at(L.epochStart(e) + 3600) ?? 0);
    rows.push({ epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch,
      tvlUsd: Math.round(tvlUsd), balances: [+bd.toFixed(2), +usdc.toFixed(2)], bdPrice: +bdPx.toFixed(5),
      volumeUsd: +vol.toFixed(2), swapCount: n, totalSwapFeesUsd: +fees.toFixed(2),
      votersFeesUsd: +(fees * stakedShare).toFixed(2), feesUsd: +(fees * (1 - stakedShare)).toFixed(2), stakedSharePct: +(stakedShare * 100).toFixed(2),
      cappedAeroAmount: +surplus.toFixed(2),
      incentives: aero ? [{ token: "AERO", amount: +aero.toFixed(2), usd: +aeroUsd.toFixed(2) }] : [] });
    console.log(`  epoch ${e}: TVL $${Math.round(tvlUsd)}, vol $${Math.round(vol)} (${n} swaps), fees $${fees.toFixed(2)}, staked ${(stakedShare * 100).toFixed(2)}%, ${aero.toFixed(1)} AERO ($${aeroUsd.toFixed(0)}, ${surplus.toFixed(1)} capped), BD $${bdPx.toFixed(4)}`);
  }
  L.writeJson("pools-aero.json", { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head,
    pools: [{ id: p.id, label: p.label, coin: p.coin, chain: p.chain, dex: "Aero", address: p.address, gauge: p.gauge, tokens: ["BD", "USDC"], isDex: true, epochRows: rows }] });
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
