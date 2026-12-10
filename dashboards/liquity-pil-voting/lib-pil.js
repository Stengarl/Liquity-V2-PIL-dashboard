// PIL received by a venue, per epoch of the BOLD venues rows (2026-12-03).
//
// The PIL gathered during epoch N is voted during epoch N, claimed by the initiative during epoch N+1
// (claimForInitiative, forEpoch = N) and paid out to the venue's LPs / lenders during epoch N+1. So a
// pool's epoch-N+1 row carries the boldClaimed of epoch N from data/pil-voting-data.json, not epoch N's.
// The epoch in progress counts only the days elapsed up to the governance snapshot, like every other
// "so far" figure (the page annualizes that row over those days); epochs after it count nothing.
//
// Daily rows (--daily, lib-period.js, 2026-12-10): the epoch's PIL is spread evenly over its 7 days, and
// the day of the snapshot counts only the part elapsed; days after it count nothing. 7 days = the epoch row.
//
// pilReceivedByEpoch(govData) -> { [initiativeAddress]: { [period]: BOLD } }, keyed like the dataset.

const P = require("./lib-period");

function pilReceivedByEpoch(govData) {
  const current = govData.currentEpoch.number;
  const snapTs = P.START + (current - 1) * P.WEEK + govData.currentEpoch.secondsWithinEpoch;
  const out = {};
  for (const ini of govData.initiatives) {
    const map = {};
    for (const h of ini.epochHistory) {
      const e = h.epoch + 1;
      if (!h.boldClaimed) continue;
      const e0 = P.START + (e - 1) * P.WEEK;
      // one period of LEN seconds inside epoch e: its share of the epoch, up to the snapshot
      for (let t = e0; t < e0 + P.WEEK; t += P.LEN) {
        const share = Math.max(0, Math.min(t + P.LEN, snapTs) - t) / P.WEEK;
        if (share > 0) map[P.of(t)] = h.boldClaimed * share;
      }
    }
    out[ini.address] = map;
  }
  return out;
}

module.exports = { pilReceivedByEpoch };
