// PIL received by a venue, per epoch of the BOLD venues rows (2026-12-03).
//
// The PIL gathered during epoch N is voted during epoch N, claimed by the initiative during epoch N+1
// (claimForInitiative, forEpoch = N) and paid out to the venue's LPs / lenders during epoch N+1. So a
// pool's epoch-N+1 row carries the boldClaimed of epoch N from data/pil-voting-data.json, not epoch N's.
// The epoch in progress counts only the days elapsed up to the governance snapshot, like every other
// "so far" figure (the page annualizes that row over those days); epochs after it count nothing.
//
// pilReceivedByEpoch(govData) -> { [initiativeAddress]: { [epoch]: BOLD } }, keyed like the dataset.

function pilReceivedByEpoch(govData) {
  const current = govData.currentEpoch.number;
  const soFar = Math.max(0, Math.min(1, govData.currentEpoch.secondsWithinEpoch / (7 * 86400)));
  const share = (e) => (e < current ? 1 : e === current ? soFar : 0);
  const out = {};
  for (const ini of govData.initiatives) {
    const map = {};
    for (const h of ini.epochHistory) {
      const e = h.epoch + 1;
      if (h.boldClaimed && share(e) > 0) map[e] = h.boldClaimed * share(e);
    }
    out[ini.address] = map;
  }
  return out;
}

module.exports = { pilReceivedByEpoch };
