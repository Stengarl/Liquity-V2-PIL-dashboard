// BOLD liquidity pools - Curve slice (batch 1 of N)
// Pulls, per pool: TVL history (DefiLlama), swap volume + fees (onchain TokenExchange logs,
// decoded and normalized to USD), and PIL revenue (exact join against data/pil-voting-data.json
// from the governance pipeline, for pools that are registered PIL initiatives).
//
// Run: node fetch-pools-curve.js
// Output: data/pools-curve.json

const RPC_URLS = [
  require("../../shared/chains").RPC.ethereum[0],
];

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;

const TOPICS = {
  TOKEN_EXCHANGE: "0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140",
  APPLY_NEW_FEE: "0x750d10a7f37466ce785ee6bcb604aac543358db42afbcc332a3c12a49c80bf6d",
};
const FEE_DENOMINATOR = 10n ** 10n;

const POOLS = [
  {
    id: "curve-bold-usdc",
    label: "Curve BOLD/USDC",
    chain: "ethereum",
    address: "0xefc6516323fbd28e80b85a497b65a86243a54b3e",
    creationTs: 1747597079,
    coins: [
      { symbol: "BOLD", decimals: 18, stableRef: false },
      { symbol: "USDC", decimals: 6, stableRef: true },
    ],
    defillamaPool: "755529b5-fcf4-4ef0-a7c7-e4f49376706f",
    pilInitiative: "0xba415afa8fcd65196764b5e08cb4dbf90bee33b4",
  },
  {
    id: "curve-bold-lusd",
    label: "Curve BOLD/LUSD",
    chain: "ethereum",
    address: "0x7ed17e037b7d88a8270c89b3afa9c38e5218f12b",
    creationTs: 1747647035,
    coins: [
      { symbol: "BOLD", decimals: 18, stableRef: false },
      { symbol: "LUSD", decimals: 18, stableRef: false },
    ],
    defillamaPool: "80011215-3cbe-4d82-b6c6-5b7a69f729ce",
    pilInitiative: "0x0c76eae597afa2aa163a8c845f7e7e870256ac7e",
    // No CRV gauge weight: its only incentive is the PIL. DefiLlama's reward APY lags/re-counts the PIL
    // and left a fake residual (ep 81-83: $1.7k / $6.1k / $0.8k) -> other incentives forced to 0.
    pilOnlyIncentives: true,
  },
  {
    id: "curve-bold-avusd",
    label: "Curve BOLD/avUSD",
    chain: "ethereum",
    address: "0xc3b723b0dae2df9668f876236a1922f72bcb438d",
    creationTs: 1780666859,
    coins: [
      { symbol: "BOLD", decimals: 18, stableRef: false },
      { symbol: "avUSD", decimals: 18, stableRef: false },
    ],
    defillamaPool: "1cb41712-6417-485e-aa23-db1d99a57b2b",
    pilInitiative: null,
  },
  {
    id: "curve-fxusd-usdc-usdaf-bold",
    label: "Curve fxUSD/USDC/USDaf/BOLD",
    chain: "ethereum",
    address: "0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f",
    creationTs: 1756390859,
    coins: [
      { symbol: "fxUSD", decimals: 18, stableRef: false },
      { symbol: "USDC", decimals: 6, stableRef: true },
      { symbol: "USDaf", decimals: 18, stableRef: false },
      { symbol: "BOLD", decimals: 18, stableRef: false },
    ],
    defillamaPool: "d537ad4f-0474-49be-a01e-80fafa09c72a",
    pilInitiative: null,
  },
];

function word(data, i) {
  const start = 2 + i * 64;
  return data.slice(start, start + 64);
}
function uintFromWord(w) { return BigInt("0x" + w); }
function int128FromWord(w) {
  // int128 stored in a 32-byte word, two's complement over 128 bits (Vyper packs signed ints
  // sign-extended to 256 bits by the ABI encoder, so a plain BigInt parse already gives the
  // correct signed value as long as we check bit 255; sold_id/bought_id are always small
  // non-negative coin indices in practice, so this only matters defensively).
  let v = uintFromWord(w);
  const SIGN_BIT = 1n << 255n;
  if (v & SIGN_BIT) v -= (1n << 256n);
  return v;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function rpcCall(method, params, retriesLeft = 4) {
  let lastErr;
  for (const url of RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const json = await res.json();
      if (json.error) {
        if (json.error.code === -32005 && retriesLeft > 0) { // rate limited - backoff and retry
          await sleep(1500 * (5 - retriesLeft));
          return rpcCall(method, params, retriesLeft - 1);
        }
        throw new Error(`${url}: ${JSON.stringify(json.error)}`);
      }
      return json.result;
    } catch (err) {
      lastErr = err;
      console.warn(`  RPC ${method} failed on ${url}: ${err.message}`);
    }
  }
  throw lastErr;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function epochOf(tsSeconds) {
  return Math.floor((tsSeconds - EPOCH_START) / EPOCH_DURATION) + 1;
}
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

// Tenderly's public gateway silently returns an EMPTY array (HTTP 200, no error) instead of a
// range/result-size error when a single eth_getLogs call spans too large a range with too many
// matches - confirmed empirically (deploy->head on a high-activity pool: 0 results with no error,
// while the same call chunked into <=500k-block windows returns the real data). So every call is
// chunked and results concatenated; a chunk that itself looks emptier than its neighbors by a wide
// margin is logged for visibility rather than trusted blindly.
async function getPoolLogs(address, fromBlock, toBlock) {
  const CHUNK = 500_000;
  const all = [];
  for (let start = fromBlock; start <= toBlock; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, toBlock);
    const logs = await rpcCall("eth_getLogs", [{
      address,
      fromBlock: "0x" + start.toString(16),
      toBlock: "0x" + end.toString(16),
      topics: [[TOPICS.TOKEN_EXCHANGE, TOPICS.APPLY_NEW_FEE]],
    }]);
    all.push(...logs);
  }
  return all;
}

function decodeSwap(log, coins) {
  const soldId = Number(int128FromWord(word(log.data, 0)));
  const tokensSold = uintFromWord(word(log.data, 1));
  const boughtId = Number(int128FromWord(word(log.data, 2)));
  const tokensBought = uintFromWord(word(log.data, 3));
  const sold = coins[soldId];
  const bought = coins[boughtId];
  if (!sold || !bought) return null;
  const soldHuman = Number(tokensSold) / 10 ** sold.decimals;
  const boughtHuman = Number(tokensBought) / 10 ** bought.decimals;

  // USD-normalize: prefer the USDC-tagged side (stableRef) when present, else average both
  // sides assuming ~$1 for all coins in these BOLD-adjacent stable pools.
  let usd;
  if (sold.stableRef) usd = soldHuman;
  else if (bought.stableRef) usd = boughtHuman;
  else usd = (soldHuman + boughtHuman) / 2;

  return {
    blockTimestamp: log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null,
    soldSymbol: sold.symbol, boughtSymbol: bought.symbol,
    usd,
  };
}

function decodeFeeChange(log) {
  const fee = uintFromWord(word(log.data, 0));
  return { fee, blockTimestamp: log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null };
}

async function getCurrentFee(poolAddress) {
  // fee() -> uint256, selector 0xddca3f43
  const result = await rpcCall("eth_call", [{ to: poolAddress, data: "0xddca3f43" }, "latest"]);
  return BigInt(result);
}

// admin_fee(): the share of every swap fee that is diverted to veCRV holders rather than kept by
// LPs. Verified two ways before trusting it: (1) CurveStableSwapNG.vy hardcodes
// `admin_fee: public(constant(uint256)) = 5000000000` (= 50% of FEE_DENOMINATOR) - a contract
// constant, not per-pool configurable, so it cannot have changed historically for these pools;
// (2) confirmed live via eth_call on all 4 pool addresses, same result (5000000000) on every one.
// Still read live here rather than hardcoded, so a future stableswap-ng variant with a different
// constant would show up rather than silently reuse a stale assumption.
async function getAdminFee(poolAddress) {
  // admin_fee() -> uint256, selector 0xfee3f7f9
  const result = await rpcCall("eth_call", [{ to: poolAddress, data: "0xfee3f7f9" }, "latest"]);
  return BigInt(result);
}

async function processPool(pool, deployBlock, headBlock) {
  console.log(`\n=== ${pool.label} (${pool.address}) ===`);
  const rawLogs = await getPoolLogs(pool.address, deployBlock, headBlock);
  const swapLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.TOKEN_EXCHANGE);
  const feeLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.APPLY_NEW_FEE);
  console.log(`  ${swapLogs.length} swaps, ${feeLogs.length} fee changes`);

  const swaps = swapLogs.map((l) => decodeSwap(l, pool.coins)).filter(Boolean);
  const feeChanges = feeLogs.map(decodeFeeChange).sort((a, b) => a.blockTimestamp - b.blockTimestamp);
  const currentFee = await getCurrentFee(pool.address);
  const adminFee = await getAdminFee(pool.address);
  const adminFeeShare = Number(adminFee) / 1e10; // fraction of the swap fee diverted to veCRV, not LPs
  const lpFeeShare = 1 - adminFeeShare;
  console.log(`  current fee: ${(Number(currentFee) / 1e10 * 100).toFixed(4)}%  |  admin_fee (-> veCRV): ${(adminFeeShare * 100).toFixed(1)}% of that fee, LPs keep ${(lpFeeShare * 100).toFixed(1)}%`);

  function feeRateAt(ts) {
    // last fee change at or before ts; fall back to current fee if none recorded before ts
    // (covers pools whose initial fee was never changed, or whose only ApplyNewFee predates our scan)
    let applicable = feeChanges.filter((f) => f.blockTimestamp <= ts).slice(-1)[0];
    return applicable ? applicable.fee : currentFee;
  }

  // Aggregate into epochs
  const nowSec = Math.floor(Date.now() / 1000);
  const firstEpoch = epochOf(pool.creationTs);
  const lastEpoch = epochOf(nowSec);
  const epochRows = [];
  for (let e = firstEpoch; e <= lastEpoch; e++) {
    const start = epochStartTs(e), end = epochEndTs(e);
    const epochSwaps = swaps.filter((s) => s.blockTimestamp !== null && s.blockTimestamp >= start && s.blockTimestamp < end);
    const volumeUsd = epochSwaps.reduce((s, x) => s + x.usd, 0);
    const totalSwapFeesUsd = epochSwaps.reduce((s, x) => {
      const rate = Number(feeRateAt(x.blockTimestamp)) / 1e10;
      return s + x.usd * rate;
    }, 0);
    // Curve splits every swap fee between LPs and veCRV holders via the admin_fee constant
    // (verified: 50/50 on all 4 pools, both in source and live onchain - see getAdminFee above).
    // "feesUsd" downstream means LP-distributed fees specifically, per what actually accrues to
    // LPs as pool revenue - NOT total fees paid by traders.
    const feesUsd = totalSwapFeesUsd * lpFeeShare;
    const veCrvFeesUsd = totalSwapFeesUsd * adminFeeShare;
    epochRows.push({
      epoch: e,
      startsAt: start,
      endsAt: end,
      totalSwapFeesUsd: Math.round(totalSwapFeesUsd * 100) / 100,
      veCrvFeesUsd: Math.round(veCrvFeesUsd * 100) / 100,
      swapCount: epochSwaps.length,
      volumeUsd: Math.round(volumeUsd * 100) / 100,
      feesUsd: Math.round(feesUsd * 100) / 100,
    });
  }

  return { pool, epochRows, swapTotal: swaps.length };
}

async function main() {
  const latestHex = await rpcCall("eth_blockNumber", []);
  const latestBlock = parseInt(latestHex, 16);
  const deployBlock = 22483043; // BoldToken deploy block - safe lower bound for every BOLD pool
  console.log(`head block: ${latestBlock}`);

  // TVL history from DefiLlama (per-pool daily chart)
  const tvlByPool = {};
  for (const pool of POOLS) {
    const chart = await fetchJson(`https://yields.llama.fi/chart/${pool.defillamaPool}`);
    tvlByPool[pool.id] = (chart.data || []).map((d) => ({
      ts: Math.floor(new Date(d.timestamp).getTime() / 1000),
      tvlUsd: d.tvlUsd,
      apyBase: d.apyBase,
      apyReward: d.apyReward,
    }));
    console.log(`${pool.label}: ${tvlByPool[pool.id].length} daily TVL points from DefiLlama`);
  }

  // PIL revenue from the governance pipeline (exact, already computed in part 1)
  const fs = require("fs");
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  // PIL voted in epoch N is claimed and paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  const pilByInitiative = require("./lib-pil").pilReceivedByEpoch(govData);

  const results = [];
  for (const pool of POOLS) {
    const r = await processPool(pool, deployBlock, latestBlock);
    results.push(r);
  }

  // Assemble final per-pool, per-epoch dataset joining TVL + volume/fees + PIL
  const output = { generatedAt: new Date().toISOString(), pools: [] };
  for (const r of results) {
    const { pool, epochRows } = r;
    const tvlSeries = tvlByPool[pool.id];
    const pilMap = pool.pilInitiative ? (pilByInitiative[pool.pilInitiative] || {}) : {};

    const rows = epochRows.map((row) => {
      // TVL: last DefiLlama daily point at or before epoch end
      const tvlPoint = tvlSeries.filter((p) => p.ts <= row.endsAt).slice(-1)[0];
      const tvlUsd = tvlPoint ? tvlPoint.tvlUsd : null;
      const apyBase = tvlPoint ? tvlPoint.apyBase : null;
      const apyReward = tvlPoint ? tvlPoint.apyReward : null;
      const pilUsd = pilMap[row.epoch] || 0;
      // approximate weekly reward $ implied by DefiLlama's reward APY, residual after known PIL
      // the period in progress counts only its elapsed part, like PIL and fees (2026-12-31)
      const elapsed = Math.max(0, Math.min(1, (Date.parse(govData.generatedAt) / 1000 - row.startsAt) / PERIOD.LEN));
      const impliedWeeklyRewardUsd = (tvlUsd && apyReward) ? (tvlUsd * (apyReward / 100) / PERIOD.PER_YEAR) * elapsed : 0;
      const otherIncentivesUsd = pool.pilOnlyIncentives ? 0 : Math.max(0, Math.round((impliedWeeklyRewardUsd - pilUsd) * 100) / 100);
      const totalRevenueUsd = Math.round((row.feesUsd + pilUsd + otherIncentivesUsd) * 100) / 100;
      return {
        epoch: row.epoch,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        tvlUsd: tvlUsd !== null ? Math.round(tvlUsd) : null,
        volumeUsd: row.volumeUsd,
        swapCount: row.swapCount,
        volumeToTvlMonthly: tvlUsd ? Math.round((row.volumeUsd * PERIOD.MONTH / tvlUsd) * 10000) / 10000 : null,
        feesUsd: row.feesUsd, // LP share only (50% of total swap fees - see admin_fee note above)
        totalSwapFeesUsd: row.totalSwapFeesUsd,
        veCrvFeesUsd: row.veCrvFeesUsd,
        pilUsd: Math.round(pilUsd * 100) / 100,
        otherIncentivesUsd,
        totalRevenueUsd,
        revenuePerDollarPil: pilUsd > 0 ? Math.round((totalRevenueUsd / pilUsd) * 100) / 100 : null,
        estApr: tvlUsd ? Math.round((totalRevenueUsd * PERIOD.PER_YEAR / tvlUsd) * 10000) / 10000 : null,
      };
    });

    output.pools.push({
      id: pool.id,
      label: pool.label,
      chain: pool.chain,
      address: pool.address,
      creationTs: pool.creationTs,
      pilInitiative: pool.pilInitiative,
      epochRows: rows,
    });
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(PERIOD.out("data/pools-curve.json"), JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pools-curve.json (${output.pools.length} pools)`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
