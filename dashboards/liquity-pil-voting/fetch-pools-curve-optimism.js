// BOLD liquidity pools - Curve on Optimism: HAI/BOLD (batch 8, added 2026-10-05)
//
// Pool 0xC4ea...4fd5 (factory-stable-ng-81, created 2025-05-22): HAI (Let's Get HAI's stablecoin)
// against bridged BOLD (0x0356...b01d on OP). Same TokenExchange decoding as fetch-pools-curve.js, with
// three differences found by reading the pool before writing this, not assumed:
//
// 1. USD side = BOLD. HAI floats (~$1.23 on 2026-10-05, and the pool prices it through a rate
//    oracle: stored_rates()[0] = 1.334), so "average both sides at ~$1" would be wrong here. BOLD is
//    taken at $1 (stableRef), like USDC in the other Curve batch.
// 2. Fee = the pool's DYNAMIC fee, not fee(). Base fee is 0.04% but offpeg_fee_multiplier is 12.5x and
//    the pool sits far from balance (36.8k HAI vs 7.1k BOLD on 2026-10-05), so dynamic_fee(0,1)
//    read 0.0776% that day - about 2x the base fee. Per epoch, the rate used is the average of
//    dynamic_fee(0,1) read at the epoch's first and last block (historical eth_call), which also
//    picks up any fee change. admin_fee() is read live (50%, the stableswap-ng constant): LPs keep half.
// 3. Other incentives = KITE paid by HAI to LPs who stake in HAI's StakingManager 0x70BF...3E93
//    (99.9% of LP tokens were staked there on 2026-10-05). The rate is set by HAI governance, not
//    read from a gauge: Tally proposal "Update KITE Incentives for HAI Minting & Staking", executed
//    2026-02-18, raised HAI/BOLD Curve LP incentives from 25 to 50 KITE/day; a 2026-09-20 proposal to
//    raise them again failed quorum, and the daily RewardDistributor 0xfEd2...3D4D was refilled
//    2026-09-21 and was still paying HAI/BOLD stakers on 2026-09-30. Applied as 350 KITE/week from
//    2026-02-18 onward (the epoch holding that day counts its earlier days at the previous 25/day),
//    priced at the median of each epoch's daily DefiLlama KITE prices; left null before that epoch
//    (the 25 KITE/day program existed, but its start date is not known).
//    Not counted: Curve's own "base APY" for this pool (~12%), which is virtual-price growth driven
//    mostly by the HAI rate oracle repricing HAI inside the pool, not by trading fees.
//
// TVL: DefiLlama daily history (yields.llama.fi/chart/0267255d-...), like every other DEX batch. Its
// history starts 2025-11-21; earlier epochs keep their volume but have no TVL (so no APR).
//
// Snapshot: rows stop at data/pil-voting-data.json's generatedAt, like fetch-pools-asymmetry.js.
//
// Run: node fetch-pools-curve-optimism.js
// Output: data/pools-curve-optimism.json

const fs = require("fs");

const RPC_URL = require("../../shared/chains").RPC.optimism[0];
const LOG_CHUNK = 400_000; // same window fetch-pools-velodrome.js uses on this gateway
const OP_BLOCK_TIME = 2; // seconds, fixed since Bedrock - block <-> timestamp is linear

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;

const POOL = {
  id: "curve-hai-bold",
  label: "Curve HAI/BOLD",
  chainLabel: "Optimism",
  address: "0xc4ea2ed83bc9207398fa5db31ee4e7477dc34fd5",
  creationTs: 1747927819,
  coins: [
    { symbol: "HAI", decimals: 18, stableRef: false },
    { symbol: "BOLD", decimals: 18, stableRef: true },
  ],
  defillamaPool: "0267255d-9858-43b4-859b-1770a0f61426",
};

const KITE = "optimism:0xf467C7d5a4A9C4687fFc7986aC6aD5A4c81E1404";
const KITE_PER_DAY = 50;
const KITE_PREVIOUS_PER_DAY = 25;
const KITE_RATE_SINCE_TS = 1771372800; // 2026-02-18 00:00 UTC, execution day of the Tally proposal

const TOPICS = {
  TOKEN_EXCHANGE: "0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140",
  APPLY_NEW_FEE: "0x750d10a7f37466ce785ee6bcb604aac543358db42afbcc332a3c12a49c80bf6d",
};
const SEL = {
  dynamicFee01: "0x76a9cd3e" + "0".repeat(64) + "1".padStart(64, "0"), // dynamic_fee(int128,int128) with (0,1)
  adminFee: "0xfee3f7f9",
  baseFee: "0xddca3f43", // fee()
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
// Politeness pause between RPC calls, skipped when the call was answered by ../../shared/rpc-cache.js (no RPC was hit).
const pace = (ms) => (globalThis.__rpcCacheLastHit ? null : sleep(ms));

async function rpcCall(method, params, retriesLeft = 8) {
  try {
    const res = await fetch(RPC_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const json = await res.json();
    if (json.error) {
      if ((json.error.code === -32005 || json.error.code === -32016) && retriesLeft > 0) {
        await sleep(2000 * (9 - retriesLeft));
        return rpcCall(method, params, retriesLeft - 1);
      }
      throw new Error(JSON.stringify(json.error));
    }
    return json.result;
  } catch (err) {
    if (/revert/i.test(err.message)) throw err; // the contract's answer: retrying it only added sleeps (2026-11-11)
    if (retriesLeft > 0) { await sleep(1000); return rpcCall(method, params, retriesLeft - 1); }
    throw err;
  }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function word(data, i) { return data.slice(2 + i * 64, 2 + (i + 1) * 64); }
function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

async function main() {
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const snapshotTs = Math.floor(Date.parse(govData.generatedAt) / 1000);

  const head = parseInt(await rpcCall("eth_blockNumber", []), 16);
  const headTs = parseInt((await rpcCall("eth_getBlockByNumber", ["0x" + head.toString(16), false])).timestamp, 16);
  const blockAt = (ts) => head - Math.ceil((headTs - ts) / OP_BLOCK_TIME); // last block at or before ts
  const tsOf = (block) => headTs - (head - block) * OP_BLOCK_TIME;
  // Check the linear mapping on one old block before trusting it everywhere.
  const probe = blockAt(POOL.creationTs);
  const probeTs = parseInt((await rpcCall("eth_getBlockByNumber", ["0x" + probe.toString(16), false])).timestamp, 16);
  if (Math.abs(probeTs - tsOf(probe)) > 2) throw new Error(`OP block/time mapping off by ${probeTs - tsOf(probe)}s at block ${probe}`);
  const lastTs = Math.min(snapshotTs, headTs);
  const lastBlock = blockAt(lastTs);
  const lastEpoch = epochOf(lastTs);
  console.log(`OP head ${head}; snapshot ${govData.generatedAt} -> block ${lastBlock}, epoch ${lastEpoch}`);

  // ---- swaps + fee changes ----
  const fromBlock = blockAt(POOL.creationTs) - 10;
  const logs = [];
  for (let start = fromBlock; start <= lastBlock; start += LOG_CHUNK) {
    const end = Math.min(start + LOG_CHUNK - 1, lastBlock);
    const part = await rpcCall("eth_getLogs", [{
      address: POOL.address, fromBlock: "0x" + start.toString(16), toBlock: "0x" + end.toString(16),
      topics: [[TOPICS.TOKEN_EXCHANGE, TOPICS.APPLY_NEW_FEE]],
    }]);
    logs.push(...part);
    await pace(250);
  }
  const swapLogs = logs.filter((l) => l.topics[0].toLowerCase() === TOPICS.TOKEN_EXCHANGE);
  const feeLogs = logs.filter((l) => l.topics[0].toLowerCase() === TOPICS.APPLY_NEW_FEE);
  console.log(`${swapLogs.length} swaps, ${feeLogs.length} fee changes`);

  const swaps = swapLogs.map((l) => {
    const soldId = Number(BigInt("0x" + word(l.data, 0)));
    const sold = Number(BigInt("0x" + word(l.data, 1)));
    const boughtId = Number(BigInt("0x" + word(l.data, 2)));
    const bought = Number(BigInt("0x" + word(l.data, 3)));
    const s = POOL.coins[soldId], b = POOL.coins[boughtId];
    if (!s || !b) return null;
    const usd = s.stableRef ? sold / 10 ** s.decimals : bought / 10 ** b.decimals; // the BOLD leg
    return { ts: tsOf(parseInt(l.blockNumber, 16)), usd };
  }).filter(Boolean);

  const adminFeeShare = Number(BigInt(await rpcCall("eth_call", [{ to: POOL.address, data: SEL.adminFee }, "latest"]))) / 1e10;
  console.log(`admin_fee ${(adminFeeShare * 100).toFixed(1)}% -> LPs keep ${((1 - adminFeeShare) * 100).toFixed(1)}%`);

  // dynamic_fee() reverts while the pool is empty (its first days: zero balances), so a revert is
  // read as "no rate at this block" and the epoch falls back on its other endpoint, then on fee().
  async function dynamicFeeAt(block) {
    try {
      const r = await rpcCall("eth_call", [{ to: POOL.address, data: SEL.dynamicFee01 }, "0x" + block.toString(16)]);
      return Number(BigInt(r)) / 1e10;
    } catch (err) {
      if (!/execution reverted/.test(err.message)) throw err;
      return null;
    } finally {
      await pace(200);
    }
  }
  const baseFee = Number(BigInt(await rpcCall("eth_call", [{ to: POOL.address, data: SEL.baseFee }, "latest"]))) / 1e10;

  // ---- TVL (DefiLlama) + KITE price history ----
  const chart = await fetchJson(`https://yields.llama.fi/chart/${POOL.defillamaPool}`);
  const tvlSeries = (chart.data || []).map((d) => ({ ts: Math.floor(Date.parse(d.timestamp) / 1000), tvlUsd: d.tvlUsd }));
  console.log(`${tvlSeries.length} daily TVL points from DefiLlama (from ${chart.data[0].timestamp.slice(0, 10)})`);

  // KITE price per epoch = median of the epoch's daily DefiLlama prices, not one point: a single
  // weekly point read $1.04 for the epoch starting 2026-08-06, between $0.60 and $0.49 on either side.
  const firstKiteEpoch = epochOf(KITE_RATE_SINCE_TS);
  const kiteDays = (lastEpoch - firstKiteEpoch + 1) * PERIOD.DAYS;
  const kiteChart = await fetchJson(`https://coins.llama.fi/chart/${KITE}?start=${epochStartTs(firstKiteEpoch)}&span=${kiteDays}&period=1d`);
  const kitePrices = kiteChart.coins[KITE].prices; // [{timestamp, price}], one per day
  function kitePriceForEpoch(e) {
    const inEpoch = kitePrices.filter((p) => p.timestamp >= epochStartTs(e) && p.timestamp < epochEndTs(e)).map((p) => p.price).sort((a, b) => a - b);
    if (!inEpoch.length) return null;
    const mid = Math.floor(inEpoch.length / 2);
    return inEpoch.length % 2 ? inEpoch[mid] : (inEpoch[mid - 1] + inEpoch[mid]) / 2;
  }
  // KITE per week: 50/day from 2026-02-18; the epoch holding that day gets 25/day for its earlier days
  // (the rate the proposal raised from), counted in whole days.
  function kiteForEpoch(e) {
    const start = epochStartTs(e);
    if (epochEndTs(e) <= KITE_RATE_SINCE_TS) return null;
    if (start >= KITE_RATE_SINCE_TS) return KITE_PER_DAY * PERIOD.DAYS;
    const daysBefore = Math.round((KITE_RATE_SINCE_TS - start) / 86400);
    return KITE_PREVIOUS_PER_DAY * daysBefore + KITE_PER_DAY * (PERIOD.DAYS - daysBefore);
  }

  const pilIni = govData.initiatives.find((i) => i.address.toLowerCase() === POOL.address);
  const pilMap = {};
  // PIL voted in epoch N is paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  if (pilIni) Object.assign(pilMap, require("./lib-pil").pilReceivedByEpoch(govData)[pilIni.address]);

  // ---- per-epoch rows ----
  const rows = [];
  for (let e = epochOf(POOL.creationTs); e <= lastEpoch; e++) {
    const start = epochStartTs(e), end = epochEndTs(e);
    const epochSwaps = swaps.filter((s) => s.ts >= start && s.ts < end && s.ts <= lastTs);
    const volumeUsd = epochSwaps.reduce((a, s) => a + s.usd, 0);
    let feeRate = null;
    if (epochSwaps.length) {
      const b0 = blockAt(Math.max(start, POOL.creationTs + 60)), b1 = blockAt(Math.min(end - 1, lastTs));
      const ends = [await dynamicFeeAt(b0), await dynamicFeeAt(b1)].filter((f) => f != null);
      feeRate = ends.length ? ends.reduce((a, f) => a + f, 0) / ends.length : baseFee;
    }
    const totalSwapFeesUsd = feeRate != null ? volumeUsd * feeRate : 0;
    const feesUsd = Math.round(totalSwapFeesUsd * (1 - adminFeeShare) * 100) / 100;
    const tvlPoint = tvlSeries.filter((p) => p.ts <= Math.min(end, lastTs)).slice(-1)[0];
    const tvlUsd = tvlPoint ? tvlPoint.tvlUsd : null;
    const pilUsd = pilMap[e] || 0;
    const kitePerWeek = kiteForEpoch(e);
    const kitePriceUsd = kitePerWeek != null ? kitePriceForEpoch(e) : null;
    // Epoch in progress: only the KITE streamed so far (days elapsed up to the snapshot), like every other "so far" figure.
    const soFar = Math.max(0, Math.min(1, (Math.min(end, lastTs) - start) / (end - start)));
    const otherIncentivesUsd = kitePerWeek != null && kitePriceUsd != null ? Math.round(kitePerWeek * soFar * kitePriceUsd * 100) / 100 : null;
    const totalRevenueUsd = Math.round((feesUsd + pilUsd + (otherIncentivesUsd || 0)) * 100) / 100;
    rows.push({
      epoch: e, startsAt: start, endsAt: end,
      tvlUsd: tvlUsd != null ? Math.round(tvlUsd) : null,
      volumeUsd: Math.round(volumeUsd * 100) / 100,
      swapCount: epochSwaps.length,
      volumeToTvlMonthly: tvlUsd ? Math.round((volumeUsd * PERIOD.MONTH / tvlUsd) * 10000) / 10000 : null, // overwritten in-page by 30d vol / TVL
      dynamicFeeRate: feeRate != null ? Math.round(feeRate * 1e8) / 1e8 : null,
      feesUsd,
      totalSwapFeesUsd: Math.round(totalSwapFeesUsd * 100) / 100,
      adminFeesUsd: Math.round(totalSwapFeesUsd * adminFeeShare * 100) / 100,
      pilUsd: Math.round(pilUsd * 100) / 100,
      kitePerWeek: otherIncentivesUsd != null ? kitePerWeek : null,
      kitePriceUsd: kitePriceUsd != null ? Math.round(kitePriceUsd * 10000) / 10000 : null,
      otherIncentivesUsd,
      totalRevenueUsd,
      revenuePerDollarPil: pilUsd > 0 ? Math.round((totalRevenueUsd / pilUsd) * 100) / 100 : null,
      estApr: tvlUsd ? Math.round((totalRevenueUsd * PERIOD.PER_YEAR / tvlUsd) * 10000) / 10000 : null,
    });
  }

  for (const r of rows.slice(-6)) {
    console.log(`  epoch ${r.epoch}: TVL $${r.tvlUsd}, vol $${r.volumeUsd} (${r.swapCount} swaps), fee ${r.dynamicFeeRate != null ? (r.dynamicFeeRate * 100).toFixed(4) + "%" : "-"}, LP fees $${r.feesUsd}, KITE $${r.otherIncentivesUsd} @ ${r.kitePriceUsd}, APR ${r.estApr != null ? (r.estApr * 100).toFixed(1) + "%" : "n/a"}`);
  }

  const output = {
    generatedAt: new Date().toISOString(),
    snapshotAt: govData.generatedAt,
    pools: [{
      id: POOL.id, label: POOL.label, chain: POOL.chainLabel, address: POOL.address,
      creationTs: POOL.creationTs, pilInitiative: pilIni ? pilIni.address : null,
      stakedIn: "0x70BF153870E405097eEEc57d0B800fe7EE279E93",
      epochRows: rows,
    }],
  };
  fs.writeFileSync(PERIOD.out("data/pools-curve-optimism.json"), JSON.stringify(output, null, 2));
  console.log(`Wrote data/pools-curve-optimism.json (${rows.length} epochs)`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
