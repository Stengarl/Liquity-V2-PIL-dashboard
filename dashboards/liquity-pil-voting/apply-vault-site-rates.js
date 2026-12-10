// Post-processing pass applied AFTER the raw fetch-pools-*.js scripts, on top of their output.
//
// Five data points in this project can't be reconstructed from onchain events the way the other
// 11 pools' fees/PIL are (see README "Non-DEX vault methodology" / memory project_liquity_pil_voting.md):
//   - Curve BOLD/USDC & BOLD/avUSD "other incentives" (CRV gauge emissions): the CRV/week count is
//     read off curve.finance/dao/ethereum/gauges/{gauge}, converted to $ at today's CRV price - a
//     FLAT $ figure (the emission rate doesn't scale with this pool's own TVL), applied across every
//     epoch from EPOCH_OVERRIDE_START onward. BOLD/LUSD is deliberately left alone: its gauge sits at
//     0% CRV weight (confirmed via api.curve.finance/api/getPools/all/ethereum -> gaugeCrvApy:[0,0]).
//   - Euler eBOLD-1 / esBOLD-1 Supply APY (app.euler.finance/vault/<addr>), Tangent BOLD/USDC
//     Collateral vAPR (app.tangent.finance), Pendle sBOLD's LP-vs-underlying APY spread
//     (api-v2.pendle.finance/core/v1/1/markets/<addr>, aggregatedApy - underlyingApy, floored at 0 -
//     it can go negative some weeks, which isn't a real "the pool paid you negative fees" event, just
//     this proxy's noise): each a rate that DOES scale with that epoch's own TVL
//     (weeklyUsd = tvlUsd(epoch) x rate x 7/365), applied the same way.
//   - Flexmeow is no longer patched here (2026-10-06): fetch-pools-vaults.js now measures its yield
//     onchain (growth of the ysyBOLD price, same as the Asymmetry USDaf branch), for every epoch.
//
// None of this touches the underlying fetch-pools-*.js scripts' own onchain-derived numbers (TVL,
// volume, swap-fee splits, PIL) - only the specific fields listed per pool below, and only for
// epochs >= EPOCH_OVERRIDE_START (earlier epochs keep whatever the base script already computed -
// for Euler/Tangent/Pendle that's `null`/share-price-derived, never this flat-rate estimate).
//
// Run AFTER fetch-pools-curve.js, fetch-pools-vaults.js and fetch-pools-pendle.js, BEFORE build.js.

const fs = require("fs");
const PERIOD = require("./lib-period"); // --daily: patches data/daily/*.json, one UTC day per row (2026-12-10)

const EPOCH_OVERRIDE_START = 70;

// Curve CRV emissions are now READ PER EPOCH from data/crv-gauge-emissions.json (written by
// fetch-crv-gauge-emissions.js: CRV.rate() x GaugeController.gauge_relative_weight, at each epoch's
// own block) instead of one hand-copied flat CRV/week - gauge weights flip every Thursday 00:00 UTC,
// exactly on Liquity's epoch boundary, so a flat "current" figure misattributes whole epochs.
// CRV *price* stays one flat spot value (as before). Run fetch-crv-gauge-emissions.js first.
const CRV_EMISSIONS = JSON.parse(fs.readFileSync("data/crv-gauge-emissions.json", "utf8"));
const CRV_PRICE_USD = CRV_EMISSIONS.crvPriceUsd;

// --- per-run inputs: since 2026-11-11 read from data/site-rates.json (written by fetch-site-rates.js, which
// reads Liquity's sBOLD.weekly_apr, Tangent's api.tangent.finance/aprs and Pendle's market API). Nothing to edit here.
// Flat "current rate" snapshots applied to every epoch >= 70 (a site's displayed APY can't be reconstructed
// historically), unlike the CRV emissions above.
const SITE = JSON.parse(fs.readFileSync("data/site-rates.json", "utf8"));
const lastOf = (k) => SITE[k][SITE[k].length - 1];
const VAULT_WEEKLY_RATE = {
  // sBOLD drained on 2026-11-18 12:32 UTC (block 26441965): Euler esBOLD-1 and Pendle sBOLD removed 2026-11-19.
  "tangent-curve-bold-usdc": lastOf("tangent").apr, // market header "Current vAPR" = sum of api.tangent.finance/aprs currentAPR
};
console.log(`Site rates of ${lastOf("tangent").date}: Tangent ${(VAULT_WEEKLY_RATE["tangent-curve-bold-usdc"] * 100).toFixed(2)} %`);
// --- end of per-run inputs ---

// Epoch in progress (2026-11-16): the flat weekly figures below (CRV emissions, site rates) are counted only for the
// days elapsed up to the governance snapshot, so that row is "so far" like the onchain fees and volumes next to it;
// the page annualizes its APR over those days ("Epoch N so far" view of the BOLD venues tables).
const GOV = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
const CURRENT_EPOCH = GOV.currentEpoch.number;
const SO_FAR = Math.max(0, Math.min(1, GOV.currentEpoch.secondsWithinEpoch / (7 * 86400)));
// Share of a row's period elapsed by the governance snapshot (1 for a finished period, 0 after the snapshot).
const SNAP_TS = PERIOD.START + (CURRENT_EPOCH - 1) * PERIOD.WEEK + GOV.currentEpoch.secondsWithinEpoch;
const weekShare = (row) => Math.max(0, Math.min(1, (SNAP_TS - PERIOD.startTs(row.epoch)) / PERIOD.LEN));
const epochOfRow = (row) => PERIOD.epochOfPeriod(row.epoch);
console.log(`Epoch ${CURRENT_EPOCH} in progress: flat weekly figures x ${SO_FAR.toFixed(4)} (${(SO_FAR * 7).toFixed(2)} of 7 days)`);

function recompute(row) {
  const pilUsd = row.pilUsd || 0;
  const total = Math.round((row.feesUsd + pilUsd + row.otherIncentivesUsd) * 100) / 100;
  row.totalRevenueUsd = total;
  row.revenuePerDollarPil = pilUsd > 0 ? Math.round((total / pilUsd) * 100) / 100 : null;
  row.estApr = row.tvlUsd ? Math.round((total * PERIOD.PER_YEAR / row.tvlUsd) * 10000) / 10000 : null;
}

function patchCurveFile() {
  const path = PERIOD.out("data/pools-curve.json");
  const data = JSON.parse(fs.readFileSync(path, "utf8"));
  for (const pool of data.pools) {
    const perEpoch = CRV_EMISSIONS.pools[pool.id];
    if (perEpoch == null) continue;
    if (pool.id === "curve-bold-lusd") continue; // gauge at 0% CRV weight in every epoch (see fetch-crv-gauge-emissions.js output)
    let touched = 0;
    const summary = [];
    for (const row of pool.epochRows) {
      if (epochOfRow(row) < EPOCH_OVERRIDE_START) continue;
      const crvPerWeek = perEpoch.byEpoch[epochOfRow(row)];
      if (crvPerWeek == null) {
        throw new Error(`${pool.id}: no CRV emission for epoch ${row.epoch} in data/crv-gauge-emissions.json - rerun fetch-crv-gauge-emissions.js`);
      }
      row.otherIncentivesUsd = Math.round(crvPerWeek * (PERIOD.DAYS / 7) * weekShare(row) * CRV_PRICE_USD * 100) / 100;
      recompute(row);
      summary.push(`${row.epoch}:${crvPerWeek}CRV=$${row.otherIncentivesUsd}`);
      touched++;
    }
    console.log(`  ${pool.id}: otherIncentivesUsd per epoch @ $${CRV_PRICE_USD}/CRV on ${touched} epoch(s) >= ${EPOCH_OVERRIDE_START}  [${summary.join(", ")}]`);
  }
  fs.writeFileSync(path, JSON.stringify(data, null, 2));
}

function patchTvlScaledFile(path) {
  const data = JSON.parse(fs.readFileSync(path, "utf8"));
  for (const pool of data.pools) {
    const rate = VAULT_WEEKLY_RATE[pool.id];
    if (rate == null) continue;
    let touched = 0;
    for (const row of pool.epochRows) {
      if (epochOfRow(row) < EPOCH_OVERRIDE_START || row.tvlUsd == null) continue;
      row.feesUsd = Math.round(row.tvlUsd * rate * (PERIOD.DAYS * weekShare(row) / 365) * 100) / 100;
      row.otherIncentivesUsd = row.otherIncentivesUsd || 0;
      recompute(row);
      touched++;
    }
    console.log(`  ${pool.id}: feesUsd -> tvl x ${(rate * 100).toFixed(2)}% x 7/365 on ${touched} epoch(s) >= ${EPOCH_OVERRIDE_START}`);
  }
  fs.writeFileSync(path, JSON.stringify(data, null, 2));
}

console.log("Curve (CRV gauge emissions, per epoch from data/crv-gauge-emissions.json, flat spot CRV price):");
patchCurveFile();
console.log("Vaults (site Supply APY / vAPR, scales with each epoch's own TVL):");
patchTvlScaledFile(PERIOD.out("data/pools-vaults.json"));
patchTvlScaledFile(PERIOD.out("data/pools-curve.json")); // no-op if no TVL-scaled ids present there, kept for symmetry
console.log("\nDone.");
