// BOLD liquidity pools - Uniswap v3 slice (batch 3a)
//
// Fee split verified before writing this: Uniswap v3 pools have an optional `feeProtocol` cut,
// governance-set per pool (0 or packed 4-10 per side), read live via slot0(). BOLD/USDC currently
// has feeProtocol packed as (4,4) -> 1/4 of the LP fee (25%) diverted to the Uniswap protocol,
// LPs keep 75%. This is a THIRD distinct fee-split mechanism found across the pools tracked so
// far (Curve: 50/50 constant; Velodrome/Aerodrome: ~100% to voters when staked; Uniswap v3:
// governance-set fraction, can change over time via SetFeeProtocol - tracked here the same way
// ApplyNewFee was tracked for Curve).
//
// Run: node fetch-pools-uniswap-v3.js
// Output: data/pools-uniswap-v3.json

const RPC_URLS = require("../../shared/chains").RPC.ethereum.slice(0, 1);

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;

const TOPICS = {
  SWAP: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
  SET_FEE_PROTOCOL: "0x973d8d92bb299f4af6ce49b52a8adb85ae46b9f214c4c4fc06ac77401237b133",
};

const POOLS = [
  {
    id: "uniswap-v3-bold-usdc",
    label: "Uniswap v3 BOLD/USDC",
    address: "0x1e4dbb639ebbf725fd243a6190df5440ee38740e",
    creationTs: null, // discovered from first Swap log
    coins: [
      { symbol: "BOLD", decimals: 18, stableRef: false },
      { symbol: "USDC", decimals: 6, stableRef: true },
    ],
    defillamaPool: "8d4931e1-b573-4802-856d-244645926b19",
    pilInitiative: null, // checked against all 12 known PIL initiatives - no match
  },
];

function word(data, i) { return data.slice(2 + i * 64, 2 + (i + 1) * 64); }
function uintFromWord(w) { return BigInt("0x" + w); }
function int256FromWord(w) {
  let v = uintFromWord(w);
  const SIGN_BIT = 1n << 255n;
  if (v & SIGN_BIT) v -= (1n << 256n);
  return v;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function rpcCall(method, params, retriesLeft = 6) {
  let lastErr;
  for (const url of RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const json = await res.json();
      if (json.error) {
        if ((json.error.code === -32005 || json.error.code === -32016) && retriesLeft > 0) {
          await sleep(1500 * (7 - retriesLeft));
          return rpcCall(method, params, retriesLeft - 1);
        }
        throw new Error(`${url}: ${JSON.stringify(json.error)}`);
      }
      return json.result;
    } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

async function getLogsChunked(address, fromBlock, toBlock, topics) {
  const CHUNK = 400_000; // same safe chunk size proven on mainnet for Curve; never trust a single full-range call
  const all = [];
  for (let start = fromBlock; start <= toBlock; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, toBlock);
    const logs = await rpcCall("eth_getLogs", [{
      address, fromBlock: "0x" + start.toString(16), toBlock: "0x" + end.toString(16), topics,
    }]);
    all.push(...logs);
  }
  return all;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

async function getSlot0FeeProtocol(poolAddress) {
  const result = await rpcCall("eth_call", [{ to: poolAddress, data: "0x3850c7bd" }, "latest"]); // slot0()
  const feeProtocolWord = word(result, 5);
  const packed = Number(uintFromWord(feeProtocolWord));
  return { feeProtocol0: packed % 16, feeProtocol1: packed >> 4 };
}
async function getFeeTier(poolAddress) {
  const result = await rpcCall("eth_call", [{ to: poolAddress, data: "0xddca3f43" }, "latest"]); // fee()
  return Number(BigInt(result));
}

function decodeSetFeeProtocol(log) {
  // uint8,uint8,uint8,uint8 old0,old1,new0,new1 - none indexed, all in data
  const new0 = Number(uintFromWord(word(log.data, 2)));
  const new1 = Number(uintFromWord(word(log.data, 3)));
  return { feeProtocol0: new0, feeProtocol1: new1, blockTimestamp: log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null };
}

async function processPool(pool, headBlock) {
  console.log(`\n=== ${pool.label} (${pool.address}) ===`);
  const feeTier = await getFeeTier(pool.address); // hundredths of a bip, e.g. 500 = 0.05%
  const currentProtocol = await getSlot0FeeProtocol(pool.address);
  console.log(`  fee tier: ${(feeTier / 1e6 * 100).toFixed(4)}%  |  current feeProtocol: (${currentProtocol.feeProtocol0},${currentProtocol.feeProtocol1})`);

  const deployBlock = 22483043; // BoldToken deploy block, safe lower bound
  const rawLogs = await getLogsChunked(pool.address, deployBlock, headBlock, [[TOPICS.SWAP, TOPICS.SET_FEE_PROTOCOL]]);
  const swapLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.SWAP);
  const feeProtoLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.SET_FEE_PROTOCOL)
    .map(decodeSetFeeProtocol).sort((a, b) => a.blockTimestamp - b.blockTimestamp);
  console.log(`  ${swapLogs.length} swaps, ${feeProtoLogs.length} SetFeeProtocol events`);

  function feeProtocolAt(ts, side) {
    const applicable = feeProtoLogs.filter((f) => f.blockTimestamp <= ts).slice(-1)[0];
    const v = applicable ? applicable[side] : currentProtocol[side];
    return v; // 0 means no protocol cut; else divisor is 1/v
  }

  const swaps = swapLogs.map((l) => {
    const amount0 = int256FromWord(word(l.data, 0));
    const amount1 = int256FromWord(word(l.data, 1));
    const c0 = pool.coins[0], c1 = pool.coins[1];
    const h0 = Number(amount0 < 0n ? -amount0 : amount0) / 10 ** c0.decimals;
    const h1 = Number(amount1 < 0n ? -amount1 : amount1) / 10 ** c1.decimals;
    // Positive amount = flowed INTO the pool (what the trader paid, fee included).
    let usd, feeUsd = 0;
    const ts = l.blockTimestamp ? parseInt(l.blockTimestamp, 16) : null;
    if (amount0 > 0n) {
      usd = c0.stableRef ? h0 : (c1.stableRef ? h1 : (h0 + h1) / 2);
      const totalFee = h0 * (feeTier / 1e6);
      const fp = ts !== null ? feeProtocolAt(ts, "feeProtocol0") : currentProtocol.feeProtocol0;
      feeUsd = c0.stableRef ? totalFee : totalFee * (usd / h0 || 1);
      var protocolFeeUsd = fp > 0 ? feeUsd / fp : 0;
    } else {
      usd = c1.stableRef ? h1 : (c0.stableRef ? h0 : (h0 + h1) / 2);
      const totalFee = h1 * (feeTier / 1e6);
      const fp = ts !== null ? feeProtocolAt(ts, "feeProtocol1") : currentProtocol.feeProtocol1;
      feeUsd = c1.stableRef ? totalFee : totalFee * (usd / h1 || 1);
      var protocolFeeUsd = fp > 0 ? feeUsd / fp : 0;
    }
    return { blockTimestamp: ts, usd, totalFeeUsd: feeUsd, protocolFeeUsd, lpFeeUsd: feeUsd - protocolFeeUsd };
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const firstEpoch = swaps.length ? epochOf(Math.min(...swaps.map((s) => s.blockTimestamp).filter(Boolean))) : epochOf(nowSec);
  const lastEpoch = epochOf(nowSec);
  const epochRows = [];
  for (let e = firstEpoch; e <= lastEpoch; e++) {
    const start = epochStartTs(e), end = epochEndTs(e);
    const epochSwaps = swaps.filter((s) => s.blockTimestamp !== null && s.blockTimestamp >= start && s.blockTimestamp < end);
    epochRows.push({
      epoch: e, startsAt: start, endsAt: end,
      swapCount: epochSwaps.length,
      volumeUsd: Math.round(epochSwaps.reduce((s, x) => s + x.usd, 0) * 100) / 100,
      totalSwapFeesUsd: Math.round(epochSwaps.reduce((s, x) => s + x.totalFeeUsd, 0) * 100) / 100,
      protocolFeesUsd: Math.round(epochSwaps.reduce((s, x) => s + x.protocolFeeUsd, 0) * 100) / 100,
      feesUsd: Math.round(epochSwaps.reduce((s, x) => s + x.lpFeeUsd, 0) * 100) / 100, // LP share only
    });
  }
  return { pool, epochRows };
}

async function main() {
  const fs = require("fs");
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  // PIL voted in epoch N is claimed and paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  const pilByInitiative = require("./lib-pil").pilReceivedByEpoch(govData);

  const latestHex = await rpcCall("eth_blockNumber", []);
  const latestBlock = parseInt(latestHex, 16);
  console.log(`head block: ${latestBlock}`);

  const tvlByPool = {};
  for (const pool of POOLS) {
    const chart = await fetchJson(`https://yields.llama.fi/chart/${pool.defillamaPool}`);
    tvlByPool[pool.id] = (chart.data || []).map((d) => ({ ts: Math.floor(new Date(d.timestamp).getTime() / 1000), tvlUsd: d.tvlUsd }));
    console.log(`${pool.label}: ${tvlByPool[pool.id].length} daily TVL points from DefiLlama`);
  }

  const results = [];
  for (const pool of POOLS) results.push(await processPool(pool, latestBlock));

  const output = { generatedAt: new Date().toISOString(), pools: [] };
  for (const r of results) {
    const { pool, epochRows } = r;
    const tvlSeries = tvlByPool[pool.id];
    const pilMap = pool.pilInitiative ? (pilByInitiative[pool.pilInitiative] || {}) : {};
    const rows = epochRows.map((row) => {
      const tvlPoint = tvlSeries.filter((p) => p.ts <= row.endsAt).slice(-1)[0];
      const tvlUsd = tvlPoint ? tvlPoint.tvlUsd : null;
      const pilUsd = pilMap[row.epoch] || 0;
      // No independently-verified "other incentives" source found yet for this pool (no Merkl
      // campaign or gauge identified) - left at 0 rather than guessing.
      const otherIncentivesUsd = 0;
      const totalRevenueUsd = Math.round((row.feesUsd + pilUsd + otherIncentivesUsd) * 100) / 100;
      return {
        epoch: row.epoch, startsAt: row.startsAt, endsAt: row.endsAt,
        tvlUsd: tvlUsd !== null ? Math.round(tvlUsd) : null,
        volumeUsd: row.volumeUsd, swapCount: row.swapCount,
        volumeToTvlMonthly: tvlUsd ? Math.round((row.volumeUsd * PERIOD.MONTH / tvlUsd) * 10000) / 10000 : null,
        feesUsd: row.feesUsd, totalSwapFeesUsd: row.totalSwapFeesUsd, protocolFeesUsd: row.protocolFeesUsd,
        pilUsd: Math.round(pilUsd * 100) / 100, otherIncentivesUsd, totalRevenueUsd,
        revenuePerDollarPil: pilUsd > 0 ? Math.round((totalRevenueUsd / pilUsd) * 100) / 100 : null,
        estApr: tvlUsd ? Math.round((totalRevenueUsd * PERIOD.PER_YEAR / tvlUsd) * 10000) / 10000 : null,
      };
    });
    output.pools.push({ id: pool.id, label: pool.label, chain: "Ethereum", address: pool.address, pilInitiative: pool.pilInitiative, epochRows: rows });
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(PERIOD.out("data/pools-uniswap-v3.json"), JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pools-uniswap-v3.json (${output.pools.length} pools)`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
