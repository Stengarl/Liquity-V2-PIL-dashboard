// BOLD liquidity pools - Uniswap v4 slice (batch 3b)
//
// v4 uses a SINGLETON PoolManager (one contract for every pool on the chain); individual pools
// are identified by a bytes32 poolId, and the Swap/ProtocolFeeUpdated events index that poolId
// (topics[1]), so eth_getLogs can filter to one specific pool directly on the shared contract.
// Verified before building: both pool IDs against real Initialize events (confirms currencies -
// BOLD/USDC pool 0 is BOLD, pool 1 is USDC; BOLD/ETH pool 0 is address(0) = v4's native-ETH
// convention, pool 1 is BOLD), neither pool has a hook attached, and the PIL link for BOLD/USDC
// is not just a name match: the "Uniswap v4 BOLD/USDC" initiative contract's immutable
// UNIV4_POOL_ID (source: liquity/V2-gov UniV4MerklRewards.sol) was read live on-chain and matches
// this pool ID exactly. It funds a Merkl campaign on this pool each epoch, not a gauge - same
// economics as the Curve join (BOLD claimed by the initiative = PIL revenue for the pool), just a
// different delivery mechanism.
//
// Fee split: v4 pools have their own governance-settable protocolFee (packed 12-bit fee0/fee1,
// tracked historically via ProtocolFeeUpdated the same way SetFeeProtocol was tracked for v3).
// Confirmed in Pool.sol: the Swap event's `fee` field is the actual combined swapFee applied to
// that swap; the protocol's absolute cut = grossAmountIn * protocolFee / 1e6, taken out of that
// same swapFee (not stacked on top) - LP keeps the remainder.
//
// TVL comes from DefiLlama, except for a pool it does not list (no `defillamaPool`: BOLD/ETH 0.9 %, added
// 2026-12-31): there it is rebuilt from the pool's ModifyLiquidity positions at the price of its last swap, with BOLD
// at $1 as for the volume. Uncollected fees are not in it.
//
// Run: node fetch-pools-uniswap-v4.js
// Output: data/pools-uniswap-v4.json

const { keccak256 } = require("../../shared/keccak");
const RPC_URLS = require("../../shared/chains").RPC.ethereum.slice(0, 1);
const POOL_MANAGER = "0x000000000004444c5dc75cb358380d2e3de08a90";

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;

const TOPICS = {
  SWAP: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  PROTOCOL_FEE_UPDATED: "0xe9c42593e71f84403b84352cd168d693e2c9fcd1fdbcc3feb21d92b43e6696f9",
  INITIALIZE: "0x" + keccak256("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)"),
  MODIFY: "0x" + keccak256("ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)"),
};

const POOLS = [
  {
    id: "uniswap-v4-bold-usdc",
    label: "Uniswap v4 BOLD/USDC",
    poolId: "0x5d0ed52610c76d7bf729130ce7ddc0488b2f4bd0a0db1f12adbe6a32deaff893",
    coins: [
      { symbol: "BOLD", decimals: 18, stableRef: false },
      { symbol: "USDC", decimals: 6, stableRef: true },
    ],
    defillamaPool: "d0c42a48-871a-4e83-9ef2-b3f60b3e0e90",
    pilInitiative: "0xb42448852a1bfc99d66ed53c65e2b49cf954f615", // verified live: UNIV4_POOL_ID() matches this pool exactly
  },
  {
    id: "uniswap-v4-bold-eth",
    label: "Uniswap v4 BOLD/ETH",
    poolId: "0x695a5fbc047543cd09e00cbfe239becc9bfbffd41f6ac4b6f1a36caf4829d75e",
    coins: [
      { symbol: "ETH", decimals: 18, stableRef: false }, // currency0 = address(0), v4's native-ETH convention
      { symbol: "BOLD", decimals: 18, stableRef: true }, // using BOLD's own ~$1 peg as the USD proxy (no USDC side on this pool)
    ],
    defillamaPool: "5bf5569b-2e3c-4ee2-b587-64f52ca0efaf",
    pilInitiative: null, // no initiative's UNIV4_POOL_ID matches this pool - checked, not assumed
  },
  {
    id: "uniswap-v4-bold-eth-09",
    label: "Uniswap v4 BOLD/ETH 0.9%",
    poolId: "0x7f69ad1e4d0a56abc4869504a9ee43496118bb7e330723c28ead215523c17798",
    coins: [
      { symbol: "ETH", decimals: 18, stableRef: false },
      { symbol: "BOLD", decimals: 18, stableRef: true },
    ],
    fromBlock: 26685000, // Initialize at block 26685525 (2026-12-22), no hook
    defillamaPool: null, // not listed by DefiLlama on 2026-12-31: TVL from positions
    pilInitiative: null,
  },
];

function word(data, i) { return data.slice(2 + i * 64, 2 + (i + 1) * 64); }
function uintFromWord(w) { return BigInt("0x" + w); }
function int128FromWord(w) {
  // Solidity ABI-encodes signed ints smaller than 256 bits with full sign-extension: a negative
  // int128 fills the WHOLE 256-bit word with 1s in the high bits, not just its own 128. That
  // means reading the full word as int256 always recovers the right value regardless of the
  // Solidity type's declared width - checking bit 127 instead (as if only the low 128 bits
  // mattered) silently produced values off by ~2^128 for every negative amount. Verified by
  // testing: PIL join (using an independent join key) was correct while volumeUsd was ~1e73
  // before this fix, isolating the bug to this decode rather than anything downstream.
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
  const CHUNK = 400_000;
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

function decodeProtocolFee(raw) {
  const v = Number(raw);
  return { fee0: v & 0xfff, fee1: (v >> 12) & 0xfff };
}

function decodeSwap(log, coins) {
  const amount0 = int128FromWord(word(log.data, 0));
  const amount1 = int128FromWord(word(log.data, 1));
  // Read per-swap, never assumed constant: BOLD/USDC's fee genuinely changed from 500 to 625
  // pips at some point in its history (confirmed directly against raw logs - every swap in a
  // recent epoch shows 625, every swap in an early sample shows 500). A hardcoded fee tier
  // (fine for v3, which has no per-swap fee field) would have silently mispriced everything
  // after the change; v4 emitting `fee` on every Swap event avoids that trap entirely.
  const swapFeePips = Number(uintFromWord(word(log.data, 5)));
  const c0 = coins[0], c1 = coins[1];
  const h0 = Number(amount0 < 0n ? -amount0 : amount0) / 10 ** c0.decimals;
  const h1 = Number(amount1 < 0n ? -amount1 : amount1) / 10 ** c1.decimals;
  const blockTimestamp = log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null;

  // amount0/amount1 are pool balance deltas: the positive side is what the trader paid in,
  // gross of fee (the fee stays in the pool's balance either way - see Pool.sol notes above).
  const zeroForOne = amount0 > 0n; // true: trader paid in currency0, received currency1
  const grossInHuman = zeroForOne ? h0 : h1;
  const grossInStable = zeroForOne ? c0.stableRef : c1.stableRef;
  // USD volume for display: prefer whichever side is the stable reference (input or output -
  // for a well-priced swap the two are within the fee's sliver of each other either way).
  const usd = c0.stableRef ? h0 : (c1.stableRef ? h1 : (h0 + h1) / 2);
  // Fee base MUST be the actual input side specifically (that's what Pool.sol charges the fee
  // against) - only usable directly when the input side is itself the stable one; otherwise fall
  // back to the blended usd figure as a close approximation (input ~= output + a sliver of fee).
  const grossInUsd = grossInStable ? grossInHuman : usd;
  const totalFeeUsd = grossInUsd * (swapFeePips / 1e6);
  return { blockTimestamp, usd, totalFeeUsd, zeroForOne, grossInUsd, swapFeePips };
}

// TVL in USD at a given time, from the pool's positions (coins[1] = BOLD at $1, coins[0] priced by the pool itself)
function positionsTvl(logs, coins) {
  const Q96 = 2 ** 96, sqrtAt = (t) => Math.pow(1.0001, t / 2);
  const pos = (l) => parseInt(l.blockNumber, 16) * 1e5 + parseInt(l.logIndex, 16);
  const sorted = [...logs].sort((a, b) => pos(a) - pos(b));
  const init = sorted.find((l) => l.topics[0].toLowerCase() === TOPICS.INITIALIZE);
  if (!init) throw new Error("Initialize event not found");
  if (uintFromWord(word(init.data, 2)) !== 0n) throw new Error("the pool has a hook: positions may not be its whole TVL");
  if (!coins[1].stableRef) throw new Error("positionsTvl expects the $1 coin as currency1");
  return (ts) => {
    const ranges = new Map();
    let sp = null;
    for (const l of sorted) {
      if (parseInt(l.blockTimestamp, 16) >= ts) break;
      const t = l.topics[0].toLowerCase();
      if (t === TOPICS.INITIALIZE) sp = Number(uintFromWord(word(l.data, 3))) / Q96;
      else if (t === TOPICS.SWAP) sp = Number(uintFromWord(word(l.data, 2))) / Q96;
      else if (t === TOPICS.MODIFY) {
        const key = int128FromWord(word(l.data, 0)) + ":" + int128FromWord(word(l.data, 1));
        ranges.set(key, (ranges.get(key) || 0n) + int128FromWord(word(l.data, 2)));
      }
    }
    if (sp == null) return null;
    let a0 = 0, a1 = 0;
    for (const [key, liq] of ranges) {
      if (liq < 0n) throw new Error("negative liquidity: a ModifyLiquidity event is missing");
      const [lo, up] = key.split(":").map((t) => sqrtAt(Number(t))), p = Math.min(Math.max(sp, lo), up);
      a0 += Number(liq) * (1 / p - 1 / up);
      a1 += Number(liq) * (p - lo);
    }
    return (a0 * sp * sp + a1) / 10 ** coins[1].decimals;
  };
}

async function processPool(pool, headBlock) {
  console.log(`\n=== ${pool.label} (${pool.poolId}) ===`);
  const rawLogs = await getLogsChunked(POOL_MANAGER, pool.fromBlock || 22483043, headBlock, [
    [TOPICS.SWAP, TOPICS.PROTOCOL_FEE_UPDATED, ...(pool.defillamaPool ? [] : [TOPICS.INITIALIZE, TOPICS.MODIFY])], pool.poolId,
  ]);
  const swapLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.SWAP);
  const feeLogs = rawLogs.filter((l) => l.topics[0].toLowerCase() === TOPICS.PROTOCOL_FEE_UPDATED)
    .map((l) => ({ ...decodeProtocolFee(uintFromWord(word(l.data, 0))), blockTimestamp: l.blockTimestamp ? parseInt(l.blockTimestamp, 16) : null }))
    .sort((a, b) => a.blockTimestamp - b.blockTimestamp);
  console.log(`  ${swapLogs.length} swaps, ${feeLogs.length} ProtocolFeeUpdated events`);

  function protocolFeeAt(ts, zeroForOne) {
    const applicable = feeLogs.filter((f) => f.blockTimestamp <= ts).slice(-1)[0];
    if (!applicable) return 0;
    return zeroForOne ? applicable.fee0 : applicable.fee1; // pips, comparable directly to swapFeePips
  }

  const swaps = swapLogs.map((l) => decodeSwap(l, pool.coins)).map((s) => {
    const pf = s.blockTimestamp !== null ? protocolFeeAt(s.blockTimestamp, s.zeroForOne) : 0;
    const protocolFeeUsd = s.grossInUsd * (pf / 1e6);
    return { ...s, protocolFeeUsd };
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const firstEpoch = swaps.length ? epochOf(Math.min(...swaps.map((s) => s.blockTimestamp).filter(Boolean))) : epochOf(nowSec);
  const lastEpoch = epochOf(nowSec);
  const epochRows = [];
  for (let e = firstEpoch; e <= lastEpoch; e++) {
    const start = epochStartTs(e), end = epochEndTs(e);
    const epochSwaps = swaps.filter((s) => s.blockTimestamp !== null && s.blockTimestamp >= start && s.blockTimestamp < end);
    const volumeUsd = epochSwaps.reduce((s, x) => s + x.usd, 0);
    const totalSwapFeesUsd = epochSwaps.reduce((s, x) => s + x.totalFeeUsd, 0);
    const protocolFeesUsd = epochSwaps.reduce((s, x) => s + x.protocolFeeUsd, 0);
    epochRows.push({
      epoch: e, startsAt: start, endsAt: end, swapCount: epochSwaps.length,
      volumeUsd: Math.round(volumeUsd * 100) / 100,
      totalSwapFeesUsd: Math.round(totalSwapFeesUsd * 100) / 100,
      protocolFeesUsd: Math.round(protocolFeesUsd * 100) / 100,
      feesUsd: Math.round((totalSwapFeesUsd - protocolFeesUsd) * 100) / 100,
    });
  }
  return { pool, epochRows, tvlAt: pool.defillamaPool ? null : positionsTvl(rawLogs, pool.coins) };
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
  for (const pool of POOLS.filter((p) => p.defillamaPool)) {
    const chart = await fetchJson(`https://yields.llama.fi/chart/${pool.defillamaPool}`);
    tvlByPool[pool.id] = (chart.data || []).map((d) => ({ ts: Math.floor(new Date(d.timestamp).getTime() / 1000), tvlUsd: d.tvlUsd }));
    console.log(`${pool.label}: ${tvlByPool[pool.id].length} daily TVL points from DefiLlama`);
  }

  const results = [];
  for (const pool of POOLS) results.push(await processPool(pool, latestBlock));

  const output = { generatedAt: new Date().toISOString(), pools: [] };
  for (const r of results) {
    const { pool, epochRows, tvlAt } = r;
    const tvlSeries = tvlByPool[pool.id];
    const pilMap = pool.pilInitiative ? (pilByInitiative[pool.pilInitiative] || {}) : {};
    const rows = epochRows.map((row) => {
      const tvlPoint = tvlAt ? { tvlUsd: tvlAt(row.endsAt) } : tvlSeries.filter((p) => p.ts <= row.endsAt).slice(-1)[0];
      const tvlUsd = tvlPoint ? tvlPoint.tvlUsd : null;
      const pilUsd = pilMap[row.epoch] || 0;
      const otherIncentivesUsd = 0; // no independently-verified non-PIL incentive source found for either pool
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
    output.pools.push({ id: pool.id, label: pool.label, chain: "Ethereum", address: pool.poolId, pilInitiative: pool.pilInitiative, epochRows: rows });
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(PERIOD.out("data/pools-uniswap-v4.json"), JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pools-uniswap-v4.json (${output.pools.length} pools)`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
