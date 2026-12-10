// Liquity V2's own Stability Pools (WETH, wstETH, rETH branches) as BOLD venues - added 2026-11-04.
//
// Same method as the forks' Stability Pools in ../fork-pools-dashboard/scripts/fetch-sp.js (the code is Liquity
// V2's, the forks only renamed the getters), reusing that folder's RPC/log helpers and its Ethereum epoch-block
// cache:
//  - TVL = StabilityPool.getTotalBoldDeposits() at the epoch's last block (BOLD counted at $1, like every other
//    BOLD venue of this dashboard).
//  - Yield = the borrower interest the protocol routes to the pool (SP_YIELD_SPLIT, 75 %; the constant is not
//    public, the ratio calcPendingSPYield / calcPendingAggInterest reads 0.75): BOLD MINTED to the pool over the
//    epoch (Transfer from 0x0 - how ActivePool pays the SP each time a trove of the branch is touched) + the change
//    in ActivePool.calcPendingSPYield() between the epoch's first and last block (accrued, not yet minted).
//    Stored as `feesUsd` so the page's revenue/APR logic treats it like any lender revenue.
//    `feesUsd` = this interest revenue alone.
//  - Liquidation revenues (since 2026-11-05, ../fork-pools-dashboard/scripts/sp-liquidations.js): per TroveManager
//    `Liquidation` event, collateral sent to the pool × the liquidation's oracle price − BOLD burned from the pool
//    = the premium depositors got on the conversion, summed per epoch (`liqRevenueUsd`). Log scan cached in
//    data/raw-sp-liq-<id>.json. The collateral held at the end of the epoch is still reported (`spCollBalance`).
//  - No PIL and no other incentive goes to a Stability Pool.
// Stops at the governance snapshot (generatedAt of data/pil-voting-data.json) like the other batches: run it
// AFTER fetch-data.js. The mint scan is cached in data/raw-sp-ethereum.json (incremental).
//
// Run: node fetch-pools-liquity-sp.js     Output: data/pools-liquity-sp.json

const fs = require("fs");
const path = require("path");
const L = require("../fork-pools-dashboard/scripts/lib");
const { epochBlocks } = require("../fork-pools-dashboard/scripts/epochs");
const k = require("../../shared/keccak");
const LQ = require("../fork-pools-dashboard/scripts/sp-liquidations");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);

const CHAIN = "ethereum";
const BOLD = "0x6440f144b7e50d6a8439336510312d2f54beb01d";
const POOLS = [
  { id: "liquity-sp-weth", label: "Liquity V2 SP ETH", collSym: "WETH", address: "0x5721cbbd64fc7ae3ef44a0a3f9a790a9264cf9bf", activePool: "0xeb5a8c825582965f1d84606e078620a84ab16afe" },
  { id: "liquity-sp-wsteth", label: "Liquity V2 SP wstETH", collSym: "wstETH", address: "0x9502b7c397e9aa22fe9db7ef7daf21cd2aebe56b", activePool: "0x531a8f99c70d6a56a7cee02d6b4281650d7919a0" },
  { id: "liquity-sp-reth", label: "Liquity V2 SP rETH", collSym: "rETH", address: "0xd442e41019b7f5c4dd78f50dc03726c446148695", activePool: "0x9074d72cc82dad1e13e454755aa8f144c479532f" },
];
const TRANSFER = "0x" + k.keccak256("Transfer(address,address,uint256)");
const ZERO_TOPIC = "0x" + "0".repeat(64);
const PERIOD = require("./lib-period"); // epochs, or UTC days with --daily (2026-12-10)
const OUT = path.join(__dirname, PERIOD.out("data/pools-liquity-sp.json"));
const RAW = path.join(__dirname, "data", "raw-sp-ethereum.json");

// "0x" (no code yet at that block) -> null; otherwise the first 32-byte word
const word0 = (h) => (h && h !== "0x" ? BigInt("0x" + h.slice(2, 66)) : null);
const e18 = (b) => Number(b) / 1e18;

// Daily mode: first block of each UTC day since epoch 1, cached in data/daily/day-blocks-ethereum.json (a past
// boundary never moves), with the same shape as the fork pages' epochBlocks().
async function dayBlocks(nowTs) {
  const FILE = path.join(__dirname, PERIOD.out("data/day-blocks-ethereum.json"));
  const cache = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
  const toEpoch = PERIOD.of(nowTs);
  for (let d = 1; d <= toEpoch; d++) if (cache[d] == null) {
    cache[d] = (await L.blockAt(CHAIN, PERIOD.startTs(d) - 1)) + 1;
    if (d % 50 === 0) { fs.writeFileSync(FILE, JSON.stringify(cache)); console.log(`  day blocks ${d}/${toEpoch}`); }
  }
  fs.writeFileSync(FILE, JSON.stringify(cache));
  return { first: cache, toEpoch, epochOfBlock(b) { let e = toEpoch; while (e > 1 && cache[e] > b) e--; return e; } };
}

async function deployBlock(addr, lo, hi) {
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const code = await L.rpc(CHAIN, "eth_getCode", [addr, "0x" + mid.toString(16)]);
    if (code && code !== "0x") hi = mid; else lo = mid + 1;
  }
  return lo;
}

(async () => {
  const gov = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "pil-voting-data.json"), "utf8"));
  const snapTs = Math.floor(Date.parse(gov.generatedAt) / 1000);
  const EB = PERIOD.DAILY ? await dayBlocks(snapTs) : await epochBlocks(CHAIN, 1, snapTs);
  const snapBlock = await L.blockAt(CHAIN, snapTs);
  const lastBlockOf = (e) => (e < EB.toEpoch ? EB.first[e + 1] - 1 : snapBlock);
  console.log(`Snapshot ${gov.generatedAt} = block ${snapBlock}, epochs 1..${EB.toEpoch} (${EB.toEpoch} in progress)`);

  // ---- deployment blocks (the three pools were deployed together; searched once each, cached with the mints) ----
  const cache = fs.existsSync(RAW) ? JSON.parse(fs.readFileSync(RAW, "utf8")) : { deploy: {}, lastBlock: null, mints: {} };
  for (const p of POOLS) if (cache.deploy[p.address] == null) cache.deploy[p.address] = await deployBlock(p.address, EB.first[1], snapBlock);
  const firstBlock = Math.min(...POOLS.map((p) => cache.deploy[p.address]));

  // ---- one log scan for the BOLD minted to the three pools ----
  const from = cache.lastBlock == null ? firstBlock : cache.lastBlock + 1;
  if (from <= snapBlock) {
    const t0 = Date.now();
    const logs = await L.getLogs(CHAIN, { address: BOLD, topics: [TRANSFER, ZERO_TOPIC, POOLS.map((p) => L.addrTopic(p.address))] }, from, snapBlock, {
      conc: 4, onProgress: (d, n) => { if (d % 10 === 0 || d === n) console.log(`  mint logs ${d}/${n} (${Math.round((Date.now() - t0) / 1000)}s)`); } });
    for (const l of logs) (cache.mints["0x" + l.topics[2].slice(26)] ??= []).push([parseInt(l.blockNumber, 16), word0(l.data).toString()]);
    cache.lastBlock = snapBlock;
    fs.writeFileSync(RAW, JSON.stringify(cache));
    console.log(`  ${logs.length} new mints; cache ${Object.values(cache.mints).reduce((s, x) => s + x.length, 0)}`);
  }

  const out = [];
  for (const p of POOLS) {
    const dep = cache.deploy[p.address];
    const firstEpoch = EB.epochOfBlock(dep);
    const myMints = (cache.mints[p.address] || []).filter((m) => m[0] <= snapBlock).map(([b, a]) => [b, BigInt(a)]);
    const epochs = [];
    for (let e = firstEpoch; e <= EB.toEpoch; e++) epochs.push(e);
    const liqFile = path.join(__dirname, "data", `raw-sp-liq-${p.id}.json`);
    const liqCache = fs.existsSync(liqFile) ? JSON.parse(fs.readFileSync(liqFile, "utf8")) : {};
    liqCache.troveManager ??= await LQ.troveManagerOf(CHAIN, p.address);
    await LQ.updateLiquidations(CHAIN, p.address, liqCache.troveManager, liqCache, dep, snapBlock, { mode: "logs" });
    fs.writeFileSync(liqFile, JSON.stringify(liqCache));
    const rows = [];
    for (let i = 0; i < epochs.length; i += 5) {
      const batch = await Promise.all(epochs.slice(i, i + 5).map(async (e) => {
        const bEnd = lastBlockOf(e), bStart = Math.max(EB.first[e], dep);
        const [depRaw, collRaw, pS, pE] = (await Promise.all([
          L.ethCall(CHAIN, p.address, sel("getTotalBoldDeposits()"), bEnd),
          L.ethCall(CHAIN, p.address, sel("getCollBalance()"), bEnd),
          L.ethCall(CHAIN, p.activePool, sel("calcPendingSPYield()"), bStart),
          L.ethCall(CHAIN, p.activePool, sel("calcPendingSPYield()"), bEnd),
        ])).map((x) => word0(x));
        if (depRaw == null) return null;
        const deposits = e18(depRaw);
        const minted = e18(myMints.filter((m) => m[0] >= EB.first[e] && m[0] <= bEnd).reduce((s, m) => s + m[1], 0n));
        const pendingDelta = (pE == null ? 0 : e18(pE)) - (pS == null ? 0 : e18(pS));
        const yieldBold = Math.max(0, minted + pendingDelta);
        const tvlUsd = Math.round(deposits);
        const fees = +yieldBold.toFixed(2);
        const q = LQ.liquidationSums(liqCache.events.filter((x) => x[0] <= snapBlock), EB.first[e], bEnd);
        const liq = +q.gain.toFixed(2);
        return { epoch: e, startsAt: PERIOD.startTs(e), endsAt: PERIOD.endTs(e), inProgress: e === EB.toEpoch,
          tvlUsd, deposits: +deposits.toFixed(2), feesUsd: fees, mintedBold: +minted.toFixed(2), pendingDelta: +pendingDelta.toFixed(2),
          spCollBalance: collRaw == null ? null : +e18(collRaw).toFixed(4), pilUsd: 0, otherIncentivesUsd: 0,
          liqRevenueUsd: liq, liqDebtOffset: +q.debtOffset.toFixed(2), liqCollSent: +q.collSent.toFixed(6), liqCount: q.count,
          totalRevenueUsd: +(fees + liq).toFixed(2), revenuePerDollarPil: null,
          estApr: tvlUsd > 0 ? Math.round((fees * PERIOD.PER_YEAR / tvlUsd) * 10000) / 10000 : null };
      }));
      for (const r of batch) if (r) rows.push(r);
    }
    const last = rows[rows.length - 1], prev = rows[rows.length - 2];
    console.log(`${p.label.padEnd(22)} deployed block ${dep} (epoch ${firstEpoch}), ${rows.length} epochs; epoch ${prev.epoch}: ${Math.round(prev.deposits).toLocaleString("en-US")} BOLD, yield ${prev.feesUsd} BOLD, APR ${(prev.estApr * 100).toFixed(2)} %, liq ${prev.liqRevenueUsd} BOLD (${liqCache.events.length} events total), coll ${prev.spCollBalance} ${p.collSym}`);
    out.push({ id: p.id, label: p.label, chain: "Ethereum", address: p.address, activePool: p.activePool, kind: "sp", isDex: false,
      collSym: p.collSym, troveManager: liqCache.troveManager, pilInitiative: null, epochRows: rows });
  }
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), snapshotAt: gov.generatedAt, snapshotBlock: snapBlock, pools: out }, null, 1));
  console.log("wrote", OUT);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
