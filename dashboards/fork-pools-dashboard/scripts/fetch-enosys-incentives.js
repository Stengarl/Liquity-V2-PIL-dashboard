// Incentives paid to LPs of the three Ēnosys DEX CDP pools, per Liquity epoch.
//
// 1. APS (Ēnosys' own token), onchain. Ēnosys runs 12-hour reward epochs (EpochManager 0x389D…74f7:
//    period 43,200 s from 1726575516; the same calendar for every manager below) and has paid APS through
//    successive contracts, all listed by the DEX front-end for these pools:
//      - RewardManager 0x02e5…6e16 (epochs 853-1031), 0xfeFf…3Db2 (900-1031), 0x38B5…B77a (1031-1211),
//        0x2Ee9…94A (1120-1211): `RewardsSetForPool(pool, rewardsPerEpoch)` sets the APS per 12-h epoch,
//        paid for every epoch in [epochLowest, epochHighest];
//      - DualBandRewardManager 0x582c…e7aB (from epoch 1211, 2026-05-16): APS per epoch set per pool, split
//        60/40 between two price bands; rate read in archive, epochs without swaps not paid (see below).
//    Valued at the DefiLlama APS price of each day.
// 2. rFLR, offchain: Flare's rFLR program is computed and distributed by Ēnosys outside these contracts.
//    Only its current APR per pool is published (dex.enosys.global API). Each run stores a snapshot in
//    data/enosys-rflr-snapshots.json; build.js applies a snapshot to the epoch it was taken in and to the
//    epoch just before it, and leaves rFLR out of earlier epochs (not measurable).
//
// Run: node scripts/fetch-enosys-incentives.js    Output: data/incentives-enosys.json (+ rFLR snapshot)

const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { POOLS } = require("./pools-config");

const EXPLORER = "https://flare-explorer.flare.network/api";
const EN_START = 1726575516, EN_PERIOD = 43200;
const enStart = (k) => EN_START + (k - 1) * EN_PERIOD;
const APS = "0xff56eb5b1a7faa972291117e5e9565da29bc808d";
const RMS = ["0x02e55904f4bbb4ef6cf036bd203dd2b0d4b86e16", "0xfeff766dd2420d13dccc3baf15fb0e69dc163db2",
  "0x38b542b05198ae2c8a16520b9f8a208b6552b77a", "0x2ee9974821bf6fe9d8e52ca5dfc6352bb6f8a94a"];
const DBRM = "0x582ce34022668223c4f450ff654ed8fa9584e7ab";
const T = {
  RewardsSetForPool: "0xa4086d2e1d5503865590735a64ffcb186bc8ac07ca8518cfd96d6228c79d3dec",
  RewardTokenAdded: "0xda7a418421c3ca5cae51ece6b1ecf2b232e2090305711ca8a3276e394dc499f9",
  RateQueued: "0x18f6d82bc57cb6ac6b8fc3a02b4efdc91bad577c3544522fa0b6b294f7728ca3",
  EpochForfeitedNoActivity: "0xe1d4e1033287fe5419549e7febf51fc2dad8c3e4ad69dc86e40ed4932644477e",
  UnallocatableRecovered: "0xec4ea7d908fa53223a2e98937583493d7bea3fde097c40d2e1214547e6cfe7e2",
  PoolPausedSet: "0x23b3691baf363a4d79d52f76b503e11ce1bcece5657dc07dac34e108c7acc546",
};


// Blockscout etherscan-style getLogs: max 1,000 per call, paged by moving fromBlock past the last block seen.
async function explorerLogs(address, topic0) {
  const out = [];
  let from = 0;
  for (;;) {
    const url = `${EXPLORER}?module=logs&action=getLogs&address=${address}&topic0=${topic0}&fromBlock=${from}&toBlock=latest`;
    let j;
    for (let k = 0; k < 5; k++) { try { j = await (await fetch(url)).json(); break; } catch (e) { await L.sleep(2000); } }
    const r = (j && j.result) || [];
    out.push(...r);
    if (r.length < 1000) break;
    from = parseInt(r[r.length - 1].blockNumber, 16); // may re-read that block: dedupe below
  }
  const seen = new Set();
  return out.filter((l) => { const k = l.transactionHash + l.logIndex; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((l) => ({ ...l, ts: parseInt(l.timeStamp, 16), block: parseInt(l.blockNumber, 16) }));
}
const topicAddr = (t) => "0x" + t.slice(26).toLowerCase();

(async () => {
  const pools = POOLS.filter((p) => p.chain === "flare" && p.family !== "sp").map((p) => p.address);
  const nowTs = Math.floor(Date.now() / 1000);
  const curEn = Math.floor((nowTs - EN_START) / EN_PERIOD) + 1;
  const perEnEpoch = {}; // pool -> {enEpoch -> APS}
  pools.forEach((p) => { perEnEpoch[p] = {}; });
  const add = (p, k, v, src) => { if (!perEnEpoch[p]) return; perEnEpoch[p][k] = (perEnEpoch[p][k] || 0) + v; };

  // ---- RewardManagers ----
  const k = require("../../../shared/keccak");
  const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);
  const managers = [];
  for (const m of RMS) {
    const lo = Number(BigInt(await L.ethCall("flare", m, sel("epochLowest()"))));
    const hi = Number(BigInt(await L.ethCall("flare", m, sel("epochHighest()"))));
    const sets = (await explorerLogs(m, T.RewardsSetForPool)).map((l) => ({ pool: topicAddr(l.topics[1]), rewards: L.toNum(L.uint(l.data, 0), 18), ts: l.ts }));
    managers.push({ m, lo, hi, sets: sets.filter((s) => pools.includes(s.pool)) });
    for (const p of pools) {
      const mine = sets.filter((s) => s.pool === p).sort((a, b) => a.ts - b.ts);
      if (!mine.length) continue;
      for (let e = lo; e <= Math.min(hi, curEn); e++) {
        const endTs = enStart(e + 1);
        const cur = mine.filter((s) => s.ts < endTs).pop();
        if (cur && cur.rewards > 0) add(p, e, cur.rewards);
      }
    }
    console.log(`RM ${m.slice(0, 6)} epochs ${lo}-${hi}: ${sets.length} RewardsSetForPool (${sets.filter((s) => pools.includes(s.pool)).map((s) => s.pool.slice(0, 6) + "=" + s.rewards).join(", ")})`);
  }

  // ---- DualBandRewardManager ----
  // The deployed contract emits no rate event (the rate was set at registration), so the APS rate is read in
  // archive (rewardTokenConfigs(pool, APS).rewardsPerEpoch) at the middle of each Liquity epoch. An Ēnosys
  // epoch is paid only once settled with swaps (EpochSettled.hadSwaps); epochs not settled yet (the last
  // few, settled lazily on the next claim or swap) are counted as accruing. Cross-check: the APS actually
  // claimed (RewardsClaimed) must stay below the APS accrued.
  const settled = await explorerLogs(DBRM, "0x267b8f79ea23d6e14377d143b232b847d5c4866b75927bea9b886bf71c48dea4");
  const claims = await explorerLogs(DBRM, "0x4deecdce5511fb89a55cc4e554f2608d80b824d559cec0c728fc313d6c8ab7ea");
  const dbCur = Number(BigInt(await L.ethCall("flare", DBRM, sel("currentEpoch()"))));
  const dbInfo = {};
  for (const p of pools) {
    const r = await L.ethCall("flare", DBRM, sel("getPoolInfo(address)") + L.pad(p));
    dbInfo[p] = { registered: L.uint(r, 0) === 1n, paused: L.uint(r, 1) === 1n, bandSplitBps: Number(L.uint(r, 2)), firstEpoch: Number(L.uint(r, 6)), lastSettledEpoch: Number(L.uint(r, 4)) };
    const settledMap = {};
    settled.filter((l) => topicAddr(l.topics[1]) === p).forEach((l) => { settledMap[Number(L.uint(l.data, 0))] = L.uint(l.data, 4) === 1n; });
    const rateAt = {}; // Liquity epoch -> APS per Ēnosys epoch
    const firstLe = L.epochOf(enStart(dbInfo[p].firstEpoch)), lastLe = L.epochOf(nowTs);
    for (let le = firstLe; le <= lastLe; le++) {
      const ts = Math.min(nowTs - 60, L.epochStart(le) + 3.5 * 86400);
      const b = await L.blockAt("flare", Math.max(ts, enStart(dbInfo[p].firstEpoch) + 60));
      const c = await L.ethCall("flare", DBRM, sel("rewardTokenConfigs(address,address)") + L.pad(p) + L.pad(APS), b);
      rateAt[le] = L.uint(c, 2) === 1n ? L.toNum(L.uint(c, 0), 18) : 0;
    }
    let n = 0, sum = 0, noSwap = 0;
    for (let e = dbInfo[p].firstEpoch; e < dbCur; e++) {
      const rate = rateAt[L.epochOf(enStart(e) + EN_PERIOD / 2)] || 0;
      if (rate <= 0) continue;
      if (settledMap[e] === false) { noSwap++; continue; }
      add(p, e, rate); n++; sum += rate;
    }
    const claimed = claims.filter((l) => topicAddr(l.topics[2]) === APS && "0x" + L.word(l.data, 0).slice(24) === p).reduce((s, l) => s + L.toNum(L.uint(l.data, 1), 18), 0);
    dbInfo[p].apsAccrued = +sum.toFixed(4); dbInfo[p].apsClaimed = +claimed.toFixed(4);
    console.log(`DBRM ${p.slice(0, 6)}: epochs ${dbInfo[p].firstEpoch}-${dbCur - 1}, rates ${[...new Set(Object.values(rateAt))].join("/")} APS/12h, ${n} paid, ${noSwap} without swaps = ${sum.toFixed(2)} APS accrued, ${claimed.toFixed(2)} claimed`);
  }

  // ---- APS -> Liquity epochs, valued daily ----
  const firstTs = Math.min(...Object.values(perEnEpoch).flatMap((m) => Object.keys(m).map((e) => enStart(+e))));
  const apsPx = await L.priceSeries(`flare:${APS}`, firstTs, nowTs);
  const result = {};
  for (const p of pools) {
    const byEpoch = {};
    for (const [e, aps] of Object.entries(perEnEpoch[p])) {
      const mid = enStart(+e) + EN_PERIOD / 2;
      if (enStart(+e) > nowTs) continue;
      const le = L.epochOf(mid);
      const px = apsPx.at(mid);
      byEpoch[le] = byEpoch[le] || { aps: 0, apsUsd: 0 };
      byEpoch[le].aps += aps; byEpoch[le].apsUsd += aps * px;
    }
    Object.values(byEpoch).forEach((v) => { v.aps = +v.aps.toFixed(4); v.apsUsd = +v.apsUsd.toFixed(2); });
    result[p] = byEpoch;
  }

  // ---- rFLR snapshot (current APR per pool from Ēnosys) ----
  const rflr = (await (await fetch("https://dex.enosys.global/api/flr/proxy/v2/stats/apy/incentives/rflr/batch")).json()).apy || {};
  const prices = await (await fetch("https://dex.enosys.global/api/prices/batch?symbols=FLR,APSIS,CDP")).json();
  const snapFile = path.join(L.DATA_DIR, "enosys-rflr-snapshots.json");
  const snaps = fs.existsSync(snapFile) ? JSON.parse(fs.readFileSync(snapFile, "utf8")) : [];
  const snap = { at: new Date(nowTs * 1000).toISOString(), epoch: L.epochOf(nowTs), flrPrice: prices.FLR, apr: {} };
  for (const [a, v] of Object.entries(rflr)) if (pools.includes(a.toLowerCase())) snap.apr[a.toLowerCase()] = v;
  snaps.push(snap);
  fs.writeFileSync(snapFile, JSON.stringify(snaps, null, 1));
  console.log("rFLR APR now:", JSON.stringify(snap.apr));

  L.writeJson("incentives-enosys.json", { generatedAt: new Date(nowTs * 1000).toISOString(), aps: result, dualBand: dbInfo,
    managers: managers.map((m) => ({ address: m.m, epochLowest: m.lo, epochHighest: m.hi, sets: m.sets })) });
  for (const p of pools) console.log(p.slice(0, 8), Object.entries(result[p]).map(([e, v]) => `${e}:${v.aps.toFixed(2)}APS/$${Math.round(v.apsUsd)}`).join(" "));
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
