// BOLD liquidity pools - Pendle slice (batch 3c)
//
// Pendle's PT/YT AMM uses a time-decaying rate curve (Notional-style), not a simple
// constant-product/stableswap formula - not worth reverse-engineering from raw events for a
// market this size. Pendle's own public API (api-v2.pendle.finance/core, keyless, confirmed
// working) already computes what's needed in USD directly:
//   - /v3/1/markets/{addr}/historical-data -> daily TVL
//   - /v5/1/transactions/{addr}            -> every trade/liquidity tx with a USD `value` field
//
// Fee split verified before building (same discipline as every other batch): the market
// contract's readState() exposes `reserveFeePercent` (base 100) - read live: 80. So 80% of
// Pendle's swap fee goes to the protocol reserve, LPs keep only 20% - a fourth distinct
// fee-split mechanism, on top of Curve's 50/50, Velodrome/Aerodrome's ~100%-to-voters-when-
// staked, and Uniswap v3's governance-set cut. Computing the actual $ fee amount would require
// replicating Pendle's lnFeeRateRoot / time-to-expiry rate curve per trade - same complexity
// class as Curve's CRV emissions. Left unverified rather than guessed (see README).
//
// Run: node fetch-pools-pendle.js
// Output: data/pools-pendle.json

const API_BASE = "https://api-v2.pendle.finance/core";
const EPOCH_START = 1746662400;
const EPOCH_DURATION = 604800;

const POOLS = [
  {
    id: "pendle-sbold",
    label: "Pendle sBOLD",
    address: "0xeb603c5a42d49d3b2e078191c23bf3f5d25bc219",
    pilInitiative: null, // checked against all 12 known PIL initiatives - no match
  },
];

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

async function fetchAllTransactions(marketAddress) {
  // Only 60 total for this market at time of writing; a single large-limit call covers it, but
  // paginate defensively via skip in case the market grows.
  const all = [];
  let skip = 0;
  const limit = 500;
  while (true) {
    const page = await fetchJson(`${API_BASE}/v5/1/transactions/${marketAddress}?limit=${limit}&skip=${skip}`);
    all.push(...page.results);
    if (all.length >= page.total || page.results.length === 0) break;
    skip += limit;
  }
  return all;
}

async function main() {
  const fs = require("fs");
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const pilByInitiative = {};
  for (const ini of govData.initiatives) {
    const map = {};
    for (const h of ini.epochHistory) map[h.epoch] = h.boldClaimed;
    pilByInitiative[ini.address] = map;
  }

  const output = { generatedAt: new Date().toISOString(), pools: [] };

  for (const pool of POOLS) {
    console.log(`\n=== ${pool.label} (${pool.address}) ===`);

    const hist = await fetchJson(`${API_BASE}/v3/1/markets/${pool.address}/historical-data?time_frame=day`);
    const tvlSeries = (hist.results || []).map((d) => ({ ts: Math.floor(new Date(d.timestamp).getTime() / 1000), tvlUsd: d.tvl }));
    console.log(`  ${tvlSeries.length} daily TVL points from Pendle's own API`);

    const txs = await fetchAllTransactions(pool.address);
    const trades = txs.filter((t) => t.type === "TRADES");
    console.log(`  ${txs.length} total transactions (${trades.length} trades, ${txs.length - trades.length} liquidity add/remove)`);

    const nowSec = Math.floor(Date.now() / 1000);
    const firstTs = txs.length ? Math.min(...txs.map((t) => Math.floor(new Date(t.timestamp).getTime() / 1000))) : nowSec;
    const firstEpoch = epochOf(firstTs);
    const lastEpoch = epochOf(nowSec);

    const pilMap = pool.pilInitiative ? (pilByInitiative[pool.pilInitiative] || {}) : {};
    const rows = [];
    for (let e = firstEpoch; e <= lastEpoch; e++) {
      const start = epochStartTs(e), end = epochEndTs(e);
      const epochTrades = trades.filter((t) => {
        const ts = Math.floor(new Date(t.timestamp).getTime() / 1000);
        return ts >= start && ts < end;
      });
      const volumeUsd = epochTrades.reduce((s, t) => s + Math.abs(t.value), 0);
      const tvlPoint = tvlSeries.filter((p) => p.ts <= end).slice(-1)[0];
      const tvlUsd = tvlPoint ? tvlPoint.tvlUsd : null;
      const pilUsd = pilMap[e] || 0;
      rows.push({
        epoch: e, startsAt: start, endsAt: end,
        tvlUsd: tvlUsd !== null ? Math.round(tvlUsd) : null,
        volumeUsd: Math.round(volumeUsd * 100) / 100,
        swapCount: epochTrades.length,
        volumeToTvlMonthly: tvlUsd ? Math.round((volumeUsd * (30 / 7) / tvlUsd) * 10000) / 10000 : null,
        feesUsd: null, // not independently verified - see file header; deliberately not a guessed 0
        pilUsd: Math.round(pilUsd * 100) / 100,
        otherIncentivesUsd: null,
        totalRevenueUsd: null,
        revenuePerDollarPil: null,
        estApr: null,
      });
    }

    output.pools.push({ id: pool.id, label: pool.label, chain: "Ethereum", address: pool.address, pilInitiative: pool.pilInitiative, epochRows: rows });
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/pools-pendle.json", JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pools-pendle.json (${output.pools.length} pools)`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
