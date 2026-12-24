// Stability Pools of the five forks (added 2026-11-03).
//
// A fork's Stability Pool is a venue for its own stablecoin like any other: you deposit the stablecoin and earn
// the share of borrower interest that Liquity V2 routes to the SP (SP_YIELD_SPLIT, 75 % on every fork read here),
// plus collateral bought at a discount when troves are liquidated.
//
// TVL = the pool's deposits at each epoch's last block (archive call; each fork renamed the getter after its own
// stablecoin, so the name comes from pools-config.js and no call ever reverts).
// Yield, two methods (per pool, `method` in the config):
//  - "mints" (Ethereum, Base, Flare): the exact amount credited, read as the stablecoin MINTED to the pool over
//    the epoch (Transfer from 0x0 to the pool — how Liquity V2 pays the SP its share of interest and of the
//    upfront borrowing fee). One log scan per chain covers all its pools, cached in data/raw/sp-<chain>.json.
//  - "interest" (HyperEVM, where a full log scan would cost ~45,000 calls): the branch's own interest clock,
//    ActivePool.aggWeightedDebtSum (Σ debt × rate, 36 decimals) read at the epoch's first and last block and
//    averaged, × the epoch's length ÷ 1 year × SP_YIELD_SPLIT. Checked against the exact method on epoch 77:
//    USDaf ysyBOLD 14.70 vs 14.87 minted (−1.2 %), JPYdf dUSDC 20,433 vs 20,344 (+0.4 %).
// Liquidation revenues (since 2026-11-05, scripts/sp-liquidations.js): per TroveManager `Liquidation` event,
// collateral sent to the pool × the liquidation's oracle price − the debt the pool absorbed = the premium depositors
// got on the conversion, summed per epoch (liqAmount, in stablecoin; liqRevenueUsd). Events are found with a log
// scan on Ethereum/Base/Flare and by bisection on StabilityPool.P() on HyperEVM; cached in data/raw/sp-liq-<id>.json.
// `feesUsd` stays the interest revenue alone. The collateral sitting in the pool at the end of the epoch is still
// reported as spCollBalance.
//
// Order and failures (2026-12-24: the Felix daily history used up drpc's free quota and blocked every pool after it):
// - HyperEVM goes last, and on each chain the pools that already have rows go before the ones without any;
// - a chain that fails does not stop the others: its pools keep their previous rows, and the script exits 1 at the end;
// - daily pass, pool without rows: its history is filled oldest first, at most BACKFILL_DAYS days per run over all pools,
//   saved after every batch in data/raw/sp-backfill-<id>.json. It joins pools-sp.json once complete ("no daily rows yet"
//   on the page until then). Stopping there, by the cap or by a rate limit, is not a failure.
//   FORK_SP_BACKFILL=<days> changes the cap for one run (0 = no backfill).
//
// Run: node scripts/fetch-sp.js    Output: data/pools-sp.json

const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS, COINS } = require("./pools-config");
const k = require("../../../shared/keccak");
const LQ = require("./sp-liquidations");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);

const TRANSFER = "0x" + k.keccak256("Transfer(address,address,uint256)");
const ZERO_TOPIC = "0x" + "0".repeat(64);
const YEAR = 365 * 86400;
// JPYdf is a yen stablecoin with no DefiLlama price; GeckoTerminal quotes it at $0.006345 (2026-11-03), used for
// every epoch (the yen moved by a few % over the period, immaterial on a ~$130k pool).
const JPYDF_USD = 0.006345;

const BACKFILL_DAYS = process.env.FORK_SP_BACKFILL != null ? Number(process.env.FORK_SP_BACKFILL) || 0 : 150; // ~600 archive calls

const u = (h, i = 0) => L.uint(h, i);
// an archive call on a block before the contract existed answers "0x" on some RPCs instead of reverting
const u0 = (h, i = 0) => (h && h !== "0x" ? L.uint(h, i) : null);
const e18 = (b) => Number(b) / 1e18;

// BD has no DefiLlama price: reuse the per-epoch quote already measured on the Aero / Aerodrome pools.
function bdPrices() {
  const out = {};
  for (const f of ["pools-aerodrome.json", "pools-aero.json"]) {
    try { for (const p of L.readJson(f).pools) for (const r of p.epochRows) if (r.bdPrice) out[r.epoch] = r.bdPrice; } catch {}
  }
  return out;
}

// First block where the contract has code, between two bounds (eth_getCode never reverts).
async function deployBlock(chain, addr, lo, hi) {
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const code = await L.rpc(chain, "eth_getCode", [addr, "0x" + mid.toString(16)]);
    if (code && code !== "0x") hi = mid; else lo = mid + 1;
  }
  return lo;
}

(async () => {
  const sps = POOLS.filter((p) => p.family === "sp");
  const bdPx = bdPrices();
  const previous = {};
  try { for (const p of L.readJson("pools-sp.json").pools) previous[p.id] = p; } catch {}
  const byChain = {};
  for (const p of sps) (byChain[p.chain] ??= []).push(p);
  const out = [], failed = [];
  let backfillLeft = BACKFILL_DAYS;
  const isKnown = (id) => !!(previous[id] && (previous[id].epochRows || []).length);
  // pools not read in this run keep the rows of the previous one; always in the order of pools-config.js
  const save = () => L.writeJson("pools-sp.json", { generatedAt: new Date().toISOString(), pools: sps.map((p) => out.find((o) => o.id === p.id) || previous[p.id]).filter(Boolean) });

  const chains = Object.entries(byChain).sort((a, b) => (a[0] === "hyperevm") - (b[0] === "hyperevm"));
  for (const [chain, pools] of chains) {
   try {
    pools.sort((a, b) => isKnown(b.id) - isKnown(a.id));
    // FORK_SP_SKIP=hyperevm,... leaves those chains' pools as they were (their previous rows are kept): used when a
    // public RPC's quota is spent, e.g. the first daily backfill of the four Felix pools on drpc (2026-12-10).
    if ((process.env.FORK_SP_SKIP || "").split(",").includes(chain)) { console.log(`[${chain}] skipped (FORK_SP_SKIP)`); continue; }
    const nowTs = Math.floor(Date.now() / 1000);
    const fromEpoch = Math.max(1, Math.min(...pools.map((p) => p.fromEpoch)));
    const EB = await epochBlocks(chain, fromEpoch, nowTs);
    console.log(`[${chain}] ${pools.length} stability pools, epochs ${fromEpoch}..${EB.toEpoch}`);

    // ---- one cached log scan per chain for the pools measured from mints ----
    const mintPools = pools.filter((p) => p.method === "mints");
    const mints = {}; // sp -> [[block, amount]]
    if (mintPools.length) {
      const rawFile = path.join(L.DATA_DIR, "raw", `sp-${chain}.json`);
      const cache = fs.existsSync(rawFile) ? JSON.parse(fs.readFileSync(rawFile, "utf8")) : { lastBlock: EB.first[fromEpoch] - 1, mints: {} };
      const tokens = [...new Set(mintPools.map((p) => COINS[p.coin].address))];
      const t0 = Date.now();
      const logs = await L.getLogs(chain, { address: tokens, topics: [TRANSFER, ZERO_TOPIC, mintPools.map((p) => L.addrTopic(p.address))] }, cache.lastBlock + 1, EB.head, {
        conc: chain === "base" ? 3 : 4, onProgress: (d, n) => console.log(`  [${chain}] mint logs ${d}/${n} (${Math.round((Date.now() - t0) / 1000)}s)`) });
      for (const l of logs) {
        const sp = "0x" + l.topics[2].slice(26);
        (cache.mints[sp] ??= []).push([parseInt(l.blockNumber, 16), u(l.data).toString()]);
      }
      cache.lastBlock = EB.head;
      fs.mkdirSync(path.dirname(rawFile), { recursive: true });
      fs.writeFileSync(rawFile, JSON.stringify(cache));
      Object.assign(mints, cache.mints);
      console.log(`  [${chain}] ${logs.length} new mints to the pools; cache: ${Object.values(cache.mints).reduce((s, x) => s + x.length, 0)}`);
    }

    const readPool = async (p) => {
      const backfill = L.DAILY && !isKnown(p.id);
      const backfillFile = path.join(L.DATA_DIR, "raw", `sp-backfill-${p.id}.json`);
      const coin = COINS[p.coin];
      let px = null;
      if (p.coin !== "BD" && p.coin !== "JPYdf") {
        try { px = await L.priceSeries(`${L.CHAINS[chain].llama}:${coin.address}`, L.epochStart(p.fromEpoch), nowTs); } catch { px = null; }
      }
      const splitRaw = p.method === "interest" ? await L.ethCall(chain, p.activePool, sel("SP_YIELD_SPLIT()")) : null;
      const split = splitRaw ? e18(u(splitRaw)) : null;
      // collateral decimals (FXRP and stXRP have 6) for spCollBalance and the liquidation sums; cached with the events
      const liqFile = path.join(L.DATA_DIR, "raw", `sp-liq-${p.id}.json`);
      const liqCache = fs.existsSync(liqFile) ? JSON.parse(fs.readFileSync(liqFile, "utf8")) : {};
      liqCache.troveManager ??= await LQ.troveManagerOf(chain, p.address);
      liqCache.collDecimals ??= await LQ.collDecimalsOf(chain, p.address);
      const dec = liqCache.collDecimals;
      const myMints = (mints[p.address.toLowerCase()] || []).map(([b, a]) => [b, BigInt(a)]);
      // Completed epochs never move: keep the rows of a previous run and recompute only the last two.
      const prev = isKnown(p.id) ? previous[p.id] : backfill && fs.existsSync(backfillFile) ? JSON.parse(fs.readFileSync(backfillFile, "utf8")) : {};
      // A row saved while its period was still running is redone too, with all that follow: with a weekly run, the day of
      // the previous run is 7 days back and stayed half counted (2026-12-24).
      const redoFrom = Math.min(EB.toEpoch - 1, ...(prev.epochRows || []).filter((r) => r.inProgress).map((r) => r.epoch));
      const keptRows = (prev.epochRows || []).filter((r) => r.epoch < redoFrom);
      const rows = keptRows.slice();
      let createdAt = prev.createdAt || null;
      const startEpoch = keptRows.length ? keptRows[keptRows.length - 1].epoch + 1 : Math.max(fromEpoch, p.fromEpoch);
      // Deployment block once per pool, so no epoch is read before the contract existed (archive calls on those
      // blocks either revert — ~30 s of retries in lib.rpc — or answer "0x").
      let firstEpoch = null;
      if (createdAt == null && !prev.epochRows) {
        const lo = EB.first[startEpoch];
        const dep = await deployBlock(chain, p.address, lo, EB.head);
        // Already live at the first block searched (Felix's pools predate epoch 1): leave the date unknown
        // rather than report the start of the search window as a deployment date.
        createdAt = dep <= lo ? null : new Date((await L.blockTs(chain, dep)) * 1000).toISOString();
        firstEpoch = Math.max(startEpoch, EB.epochOfBlock(dep));
      }
      const from = firstEpoch ?? startEpoch;
      const epochList = [];
      for (let e = from; e <= EB.toEpoch; e++) epochList.push(e);
      // One epoch = 2 to 4 independent archive calls; 5 epochs at a time keeps a full history under a few minutes.
      const CONC = backfill ? 3 : 5;
      const total = epochList.length;
      if (backfill && total > backfillLeft) epochList.length = Math.max(0, backfillLeft);
      for (let i = 0; i < epochList.length; i += CONC) {
        const batch = await Promise.all(epochList.slice(i, i + CONC).map(async (e) => {
          const bEnd = EB.lastBlockOf(e), bStart = EB.first[e];
          const endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
          const calls = [L.ethCall(chain, p.address, sel(p.depositGetter), bEnd), L.ethCall(chain, p.address, sel("getCollBalance()"), bEnd)];
          // pending = interest accrued on the branch but not yet minted to the pool (ActivePool.calcPendingSPYield,
          // present on every fork and already net of the 25 % the fork keeps)
          if (p.method === "mints") calls.push(L.ethCall(chain, p.activePool, sel("calcPendingSPYield()"), bStart), L.ethCall(chain, p.activePool, sel("calcPendingSPYield()"), bEnd));
          else calls.push(L.ethCall(chain, p.activePool, sel("aggWeightedDebtSum()"), bStart), L.ethCall(chain, p.activePool, sel("aggWeightedDebtSum()"), bEnd));
          const [depRaw, collRaw, wS, wE] = (await Promise.all(calls)).map((x) => u0(x)); // map passes an index: u0 must not read it as a word offset
          if (depRaw == null) return null; // not live yet at that block
          const deposits = e18(depRaw);
          let yieldAmount, minted = null, pendingDelta = null;
          if (p.method === "mints") {
            // What the depositors earned over the epoch = what was credited (minted to the pool when a trove
            // interacts) + the change in what is accrued and waiting. A fork can go a whole epoch without a single
            // trove interaction (JPY DeFi since epoch 77) — the yield is real, it just has not been paid in yet.
            minted = e18(myMints.filter((m) => EB.epochOfBlock(m[0]) === e).reduce((s, m) => s + m[1], 0n));
            pendingDelta = (wE == null ? 0 : e18(wE)) - (wS == null ? 0 : e18(wS));
            yieldAmount = Math.max(0, minted + pendingDelta);
          } else {
            const n = (x) => (x == null ? null : Number(x) / 1e36);
            const [nS, nE] = [n(wS), n(wE)];
            const perYear = nS != null && nE != null ? (nS + nE) / 2 : (nE ?? nS ?? 0);
            yieldAmount = deposits > 0 ? (perYear * (endTs - L.epochStart(e))) / YEAR * (split ?? 0.75) : 0;
          }
          const price = p.coin === "BD" ? (bdPx[e] ?? 1) : p.coin === "JPYdf" ? JPYDF_USD : (px ? px.at(endTs) ?? 1 : 1);
          return { epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch,
            tvlUsd: Math.round(deposits * price), deposits: +deposits.toFixed(2), coinPrice: +price.toFixed(6),
            feesUsd: +(yieldAmount * price).toFixed(2), yieldAmount: +yieldAmount.toFixed(2),
            mintedAmount: minted == null ? null : +minted.toFixed(2), pendingDelta: pendingDelta == null ? null : +pendingDelta.toFixed(2),
            spCollBalance: collRaw == null ? null : +(Number(collRaw) / 10 ** dec).toFixed(4), incentives: [] };
        }));
        for (const r of batch) if (r) rows.push(r);
        if (backfill) {
          backfillLeft -= batch.length;
          fs.mkdirSync(path.dirname(backfillFile), { recursive: true });
          fs.writeFileSync(backfillFile, JSON.stringify({ createdAt, epochRows: rows }));
        }
      }
      if (epochList.length < total) {
        console.log(`  ${p.label.padEnd(22)} history: ${rows.length} days saved, ${total - epochList.length} to go, continued at the next run`);
        return;
      }
      // ---- liquidation revenues: update the pool's event cache, then (re)apply it to every row ----
      const liqFrom = Math.max(EB.first[Math.max(fromEpoch, p.fromEpoch)], rows.length ? EB.first[rows[0].epoch] : 0);
      const bounds = [];
      for (let e = Math.max(fromEpoch, p.fromEpoch); e <= EB.toEpoch; e++) bounds.push(EB.first[e]);
      await LQ.updateLiquidations(chain, p.address, liqCache.troveManager, liqCache, liqFrom, EB.head, { mode: chain === "hyperevm" ? "bisect" : "logs", bounds });
      fs.mkdirSync(path.dirname(liqFile), { recursive: true });
      fs.writeFileSync(liqFile, JSON.stringify(liqCache));
      for (const r of rows) {
        const q = LQ.liquidationSums(liqCache.events, EB.first[r.epoch], EB.lastBlockOf(r.epoch), dec);
        r.liqAmount = +q.gain.toFixed(2); r.liqRevenueUsd = +(q.gain * r.coinPrice).toFixed(2);
        r.liqDebtOffset = +q.debtOffset.toFixed(2); r.liqCollSent = +q.collSent.toFixed(6); r.liqCount = q.count;
      }
      const last = rows[rows.length - 1];
      console.log(`  ${p.label.padEnd(22)} ${rows.length} epochs, deployed ${createdAt ? createdAt.slice(0, 10) : "?"}, now ${last ? Math.round(last.deposits).toLocaleString("en-US") + " " + p.coin + " ($" + last.tvlUsd.toLocaleString("en-US") + "), yield " + last.yieldAmount.toFixed(1) + " (" + p.method + "), liquidations " + liqCache.events.length + " total" : "no row"}`);
      out.push({ id: p.id, label: p.label, coin: p.coin, chain, dex: p.dex, kind: "sp", isDex: false,
        address: p.address, activePool: p.activePool, createdAt, tokens: [p.coin, p.collSym],
        method: p.method, troveManager: liqCache.troveManager, collDecimals: dec, spYieldSplit: split, depositGetter: p.depositGetter, epochRows: rows });
      // Saved as we go: a full first run costs ~1 h of archive calls, and a later failure must not throw it away.
      save();
      if (backfill) fs.rmSync(backfillFile, { force: true });
    };

    for (const p of pools) {
      if (!L.DAILY || isKnown(p.id)) { await readPool(p); continue; }
      if (backfillLeft <= 0) { console.log(`  ${p.label.padEnd(22)} history: left for a later run (${BACKFILL_DAYS} days per run)`); continue; }
      try { await readPool(p); } catch (e) {
        console.log(`  ${p.label.padEnd(22)} history: stopped, continued at the next run (${e.message.slice(0, 160)})`);
        break; // the other pools without rows would hit the same limit
      }
    }
   } catch (e) {
    console.error(`[${chain}] FAILED, its remaining pools keep their previous rows:`, e);
    failed.push(chain);
   }
  }
  save();
  if (failed.length) throw new Error("chains not refreshed: " + failed.join(", "));
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
