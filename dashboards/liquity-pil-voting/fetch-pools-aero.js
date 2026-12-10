// BOLD liquidity pools - Aero (Aero.xyz, the Velodrome/Aerodrome merger launched 2026-10-22) slice.
//
// Aero BOLD/USDC on Ethereum: concentrated-liquidity pool 0x82CC…5362 (EIP-1167 clone of 0x1642…89f8, factory
// 0xf4fd…14c2), token0 BOLD / token1 USDC, fee() 350 pips, tick spacing 1, gauge 0x839f…3a86, voter ("LeafVoter")
// 0x3824…4078. Initialized 2026-10-21, first liquidity 2026-10-22 (epoch 77). Not on DefiLlama yet, so everything
// is read onchain here.
//
// - Volume = USDC leg of every Swap event (same event as Uniswap v3). Swap fees = |amount in| x fee()/1e6, fee()
//   read at the epoch's last block.
// - Fee split, same ve(3,3) rule as the old Velodrome/Aerodrome rows: fees earned by liquidity staked in the gauge
//   go to the voters, only unstaked liquidity keeps its fees. Staked share = stakedLiquidity()/liquidity() (active
//   liquidity) at the epoch's last block - 100 % on 2026-10-29.
// - TVL = BOLD + USDC held by the pool at the epoch's last block, at DefiLlama's price for that moment. APR uses the
//   TIME-WEIGHTED TVL (daily samples inside the epoch) because the pool filled up mid-epoch (most liquidity came on
//   2026-10-27), like the Inverse FiRM row.
// - Other incentives = xAERO emitted to the gauge's stakers in the epoch. Aero gauges have no rewardRate() /
//   NotifyReward any more (emissions are allocated by sAERO "Predictive Allocation" and accrue per staker), so the
//   amount is measured per staker: earned(account) at the epoch's end - earned at its start + EmissionsClaimed and
//   EmissionsDeferred in the epoch (both move tokens out of earned()). Stakers = every _user of a gauge Deposit
//   event. xAERO (0x9e14…29e2) priced at DefiLlama's xAERO price at the epoch's end (= AERO's price).
// - Live projection (2026-10-29, user request: emissions move in real time): the gauge-wide emission rate over the
//   last PROJECTION_WINDOW_S before the LATEST block (not the snapshot - it is meant to be live), from the voter's
//   own cumulative counter projectedCumulativeRewardShare(gauge), x 7 days -> xAERO per week for the whole pool,
//   valued at today's xAERO price and set against the pool's TVL at that block. The window is 24 h, not 1 h
//   (fix of 2026-10-29): the gauge's emissionCap is reset by Aero's cap operator every ~50 blocks, jumps after each
//   swap and decays to its 60.5 xAERO/week floor within hours, and the counter only grows by min(allocation, cap).
//   The first 1 h window landed on such a jump and read 490 xAERO/week while the day's real rate was ~165.
//
// Pinned to the governance snapshot (data/pil-voting-data.json generatedAt) like the other batches -> run after
// fetch-data.js.
//
// Run: node fetch-pools-aero.js
// Output: data/pools-aero.json

const fs = require("fs");
const { rpcCall, ethCall, getBlockTimestamp, findBlockAtTimestamp, getAnchor, word, uintFromWord, fetchJson, sleep, pace, snapshotTs } = require("./lib-onchain");

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;
const epochOf = (ts) => Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1;
const epochStartTs = (e) => EPOCH_START + (e - 1) * EPOCH_DURATION;
const epochEndTs = (e) => EPOCH_START + e * EPOCH_DURATION;

const POOL = {
  id: "aero-bold-usdc",
  label: "Aero BOLD/USDC",
  address: "0x82ccbb91c69e75037bb972f28cc01e704e325362",
  gauge: "0x839fffbc1935b6add150d08403970d240ed13a86",
  initBlock: 26238880, // Initialize event
};
const BOLD = "0x6440f144b7e50d6a8439336510312d2f54beb01d";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const XAERO = "0x9e148c5716b5aadcfd3b71ceae9ee7a9e22c29e2";
const VOTER = "0x382409fad8503fbcdbb27a4211551fa03e884078";
const PROJECTION_WINDOW_S = 86400;

const SEL = {
  fee: "0xddca3f43", liquidity: "0x1a686502", balanceOf: "0x70a08231",
};
const TOPICS = {
  SWAP: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
};
// selectors / topics computed with the project's keccak helper (no keccak in Node's crypto)
const { keccak256 } = require("../../shared/keccak");
const sel = (sig) => "0x" + keccak256(sig).slice(0, 8);
const topic = (sig) => "0x" + keccak256(sig);
SEL.stakedLiquidity = sel("stakedLiquidity()");
SEL.earned = sel("earned(address)");
const G_TOPICS = {
  DEPOSIT: topic("Deposit(address,address,uint256,uint128)"),
  CLAIMED: topic("EmissionsClaimed(address,uint256,address,uint256)"),
  DEFERRED: topic("EmissionsDeferred(address,uint256,uint256)"),
};

const pad = (a) => a.slice(2).toLowerCase().padStart(64, "0");
const hex = (n) => "0x" + n.toString(16);
function int256(w) { let v = uintFromWord(w); if (v & (1n << 255n)) v -= 1n << 256n; return v; }
async function num(to, data, blockTag) {
  try { const r = await ethCall(to, data, blockTag); return r && r !== "0x" ? BigInt(r) : null; } catch { return null; }
}

async function getLogs(address, topics, from, to) {
  const out = [];
  for (let s = from; s <= to; s += 10000) {
    const e = Math.min(to, s + 9999);
    out.push(...await rpcCall("eth_getLogs", [{ address, topics, fromBlock: hex(s), toBlock: hex(e) }]));
  }
  return out;
}

async function pricesAt(ts) {
  const ids = [`ethereum:${BOLD}`, `ethereum:${USDC}`, `ethereum:${XAERO}`];
  const r = await fetchJson(`https://coins.llama.fi/prices/historical/${ts}/${ids.join(",")}?searchWidth=6h`);
  const p = (k) => r.coins[k]?.price ?? null;
  return { bold: p(ids[0]) ?? 1, usdc: p(ids[1]) ?? 1, xaero: p(ids[2]) };
}

async function tvlAt(blockTag, px) {
  const [b, u] = await Promise.all([
    num(BOLD, SEL.balanceOf + pad(POOL.address), blockTag),
    num(USDC, SEL.balanceOf + pad(POOL.address), blockTag),
  ]);
  if (b == null || u == null) return null;
  return { bold: Number(b) / 1e18, usdc: Number(u) / 1e6, usd: (Number(b) / 1e18) * px.bold + (Number(u) / 1e6) * px.usdc };
}

async function main() {
  const snap = snapshotTs();
  const anchor = await getAnchor();
  const snapBlock = await findBlockAtTimestamp(snap, anchor);
  console.log(`snapshot ${new Date(snap * 1000).toISOString()} -> block ${snapBlock}`);

  const swapLogs = await getLogs(POOL.address, [TOPICS.SWAP], POOL.initBlock, snapBlock);
  const gaugeLogs = await getLogs(POOL.gauge, [[G_TOPICS.DEPOSIT, G_TOPICS.CLAIMED, G_TOPICS.DEFERRED]], POOL.initBlock, snapBlock);
  const tsCache = {};
  const tsOf = async (bn) => (tsCache[bn] ??= await getBlockTimestamp(bn));
  const swaps = [];
  for (const l of swapLogs) {
    const a0 = int256(word(l.data, 0)), a1 = int256(word(l.data, 1));
    const bn = parseInt(l.blockNumber, 16);
    swaps.push({ bn, ts: l.blockTimestamp ? parseInt(l.blockTimestamp, 16) : await tsOf(bn), a0, a1 });
  }
  const stakers = new Set(), outflows = [];
  for (const l of gaugeLogs) {
    const bn = parseInt(l.blockNumber, 16);
    if (l.topics[0] === G_TOPICS.DEPOSIT) stakers.add("0x" + l.topics[2].slice(26));
    else outflows.push({ bn, ts: l.blockTimestamp ? parseInt(l.blockTimestamp, 16) : await tsOf(bn), amount: Number(uintFromWord(word(l.data, 0))) / 1e18 /* _rewardAmount, the only non-indexed field of both */ });
  }
  console.log(`${swaps.length} swaps, ${stakers.size} staker(s), ${outflows.length} claimed/deferred emission event(s)`);
  if (!swaps.length) throw new Error("no Swap events - wrong pool address or RPC returned an empty range");

  const firstTs = await getBlockTimestamp(POOL.initBlock);
  const fromEpoch = epochOf(firstTs), toEpoch = epochOf(snap);
  const earnedAt = async (blockTag) => {
    let s = 0;
    for (const a of stakers) { s += Number((await num(POOL.gauge, SEL.earned + pad(a), blockTag)) ?? 0n) / 1e18; await pace(100); }
    return s;
  };

  const rows = [];
  let prevEarned = 0;
  for (let e = fromEpoch; e <= toEpoch; e++) {
    const start = epochStartTs(e), end = Math.min(epochEndTs(e), snap);
    const endBlock = end === snap ? snapBlock : (await findBlockAtTimestamp(end, anchor)) - 1;
    const tag = hex(endBlock);
    const px = await pricesAt(end);
    const [fee, liq, staked] = await Promise.all([num(POOL.address, SEL.fee, tag), num(POOL.address, SEL.liquidity, tag), num(POOL.address, SEL.stakedLiquidity, tag)]);
    const stakedShare = liq && liq > 0n ? Number((staked * 1000000n) / liq) / 1e6 : 1;
    const tvl = await tvlAt(tag, px);
    // time-weighted TVL: daily samples from max(epoch start, first liquidity) to the epoch end
    const samples = [];
    for (let t = Math.max(start, firstTs) + 86400; t < end; t += 86400) samples.push(t);
    samples.push(end);
    let twSum = 0, twN = 0;
    for (const t of samples) {
      const b = t === end ? endBlock : await findBlockAtTimestamp(t, anchor);
      const v = await tvlAt(hex(b), px);
      if (v) { twSum += v.usd; twN++; }
    }
    const avgTvlUsd = twN ? twSum / twN * (Math.min(end, epochEndTs(e)) - Math.max(start, firstTs)) / EPOCH_DURATION : null;

    const inE = (x) => x.ts >= start && x.ts < end;
    let volumeUsd = 0, feesTotal = 0, n = 0;
    const feeRate = fee != null ? Number(fee) / 1e6 : 0;
    for (const s of swaps.filter(inE)) {
      const usd = Math.abs(Number(s.a1)) / 1e6 * px.usdc;
      volumeUsd += usd; n++;
      // fee is charged on the input token: the positive amount
      feesTotal += (s.a1 > 0n ? Number(s.a1) / 1e6 * px.usdc : Number(s.a0) / 1e18 * px.bold) * feeRate;
    }
    const earnedEnd = await earnedAt(tag);
    const emitted = earnedEnd - prevEarned + outflows.filter(inE).reduce((a, x) => a + x.amount, 0);
    prevEarned = earnedEnd;
    const otherIncentivesUsd = px.xaero != null ? Math.round(emitted * px.xaero * 100) / 100 : null;
    const feesUsd = Math.round(feesTotal * (1 - stakedShare) * 100) / 100;
    const totalRevenueUsd = Math.round((feesUsd + (otherIncentivesUsd || 0)) * 100) / 100;
    const aprBase = avgTvlUsd != null && avgTvlUsd > 0 ? avgTvlUsd : tvl?.usd;
    rows.push({
      epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e), inProgress: end < epochEndTs(e),
      tvlUsd: tvl ? Math.round(tvl.usd) : null,
      avgTvlUsd: avgTvlUsd != null ? Math.round(avgTvlUsd) : null,
      balances: tvl ? { BOLD: +tvl.bold.toFixed(2), USDC: +tvl.usdc.toFixed(2) } : null,
      volumeUsd: Math.round(volumeUsd * 100) / 100,
      swapCount: n,
      volumeToTvlMonthly: tvl?.usd ? Math.round((volumeUsd * PERIOD.MONTH / tvl.usd) * 10000) / 10000 : null,
      feesUsd,
      totalSwapFeesUsd: Math.round(feesTotal * 100) / 100,
      votersFeesUsd: Math.round(feesTotal * stakedShare * 100) / 100,
      stakedSharePct: +(stakedShare * 100).toFixed(2),
      feePips: fee != null ? Number(fee) : null,
      pilUsd: 0,
      otherIncentivesUsd,
      incentives: [{ token: "xAERO", amount: +emitted.toFixed(4), priceUsd: px.xaero }],
      totalRevenueUsd,
      revenuePerDollarPil: null,
      estApr: aprBase ? Math.round((totalRevenueUsd * PERIOD.PER_YEAR / aprBase) * 10000) / 10000 : null,
    });
    console.log(`  epoch ${e}${end < epochEndTs(e) ? " (to snapshot)" : ""}: TVL $${tvl ? Math.round(tvl.usd) : "?"} (time-weighted $${avgTvlUsd != null ? Math.round(avgTvlUsd) : "?"}), ${n} swaps $${Math.round(volumeUsd)}, fees $${feesTotal.toFixed(2)} (staked ${(stakedShare * 100).toFixed(1)}% -> voters), ${emitted.toFixed(3)} xAERO ($${otherIncentivesUsd})`);
  }

  // The pool was initialized with dust ($50) just before epoch 77: leading epochs below $1k of TVL are left out.
  while (rows.length && (rows[0].tvlUsd ?? 0) < 1000) rows.shift();

  // live weekly projection for the whole pool (see header)
  const head = parseInt(await rpcCall("eth_blockNumber", []), 16);
  const headTs = await getBlockTimestamp(head);
  const fromBlock = await findBlockAtTimestamp(headTs - PROJECTION_WINDOW_S, { block: head, ts: headTs });
  const fromTs = await getBlockTimestamp(fromBlock);
  const cum = async (b) => Number((await num(VOTER, sel("projectedCumulativeRewardShare(address)") + pad(POOL.gauge), hex(b))) ?? 0n) / 1e18;
  const [c0, c1] = [await cum(fromBlock), await cum(head)];
  const pxNow = (await fetchJson(`https://coins.llama.fi/prices/current/ethereum:${XAERO},ethereum:${BOLD},ethereum:${USDC}`)).coins;
  const pxLive = { xaero: pxNow[`ethereum:${XAERO}`]?.price ?? null, bold: pxNow[`ethereum:${BOLD}`]?.price ?? 1, usdc: pxNow[`ethereum:${USDC}`]?.price ?? 1 };
  const tvlNow = await tvlAt(hex(head), pxLive);
  const xaeroPerWeek = (c1 - c0) / (headTs - fromTs) * PERIOD.WEEK;
  const usdPerWeek = pxLive.xaero != null ? xaeroPerWeek * pxLive.xaero : null;
  const incentivesProjection = {
    measuredAt: new Date(headTs * 1000).toISOString(), windowSeconds: headTs - fromTs, block: head,
    xaeroPerWeek: +xaeroPerWeek.toFixed(1), xaeroPriceUsd: pxLive.xaero, usdPerWeek: usdPerWeek != null ? Math.round(usdPerWeek) : null,
    tvlUsd: tvlNow ? Math.round(tvlNow.usd) : null, aprOnTvl: usdPerWeek != null && tvlNow ? +(usdPerWeek * 52 / tvlNow.usd).toFixed(4) : null,
  };
  console.log(`  live projection: ${xaeroPerWeek.toFixed(1)} xAERO/week (${((headTs - fromTs) / 60).toFixed(0)} min to ${incentivesProjection.measuredAt}) = $${incentivesProjection.usdPerWeek}/week, ${(incentivesProjection.aprOnTvl * 100).toFixed(2)}% on $${incentivesProjection.tvlUsd}`);

  const gov = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const pilInitiative = gov.initiatives.some((i) => i.address.toLowerCase() === POOL.address) ? POOL.address : null;
  if (pilInitiative) throw new Error("Aero BOLD/USDC is now a PIL initiative - add the PIL join (see fetch-pools-velodrome.js)");
  const out = {
    generatedAt: new Date(snap * 1000).toISOString(),
    pools: [{
      id: POOL.id, label: POOL.label, chain: "Ethereum", address: POOL.address, gauge: POOL.gauge,
      dex: "Aero", emissionsToken: "xAERO", pilInitiative: null, isDex: true,
      incentivesProjection,
      firstDepositAt: new Date(swaps[0].ts * 1000).toISOString(), // first swap = same block as the first Mint
      epochRows: rows,
    }],
  };
  fs.writeFileSync(PERIOD.out("data/pools-aero.json"), JSON.stringify(out, null, 2));
  console.log("Wrote data/pools-aero.json");
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
