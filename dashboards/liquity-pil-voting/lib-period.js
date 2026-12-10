// Period length of the BOLD venue batches (2026-12-10).
//
// Every fetch-pools-*.js batch cuts time into periods numbered from 1, starting at epoch 1 (Thursday
// 2025-05-08 00:00 UTC). By default a period is a Liquity epoch (7 days) and the batch writes
// data/<file>. Run with --daily and a period is one UTC day: same method, same reads, rows of 1 day,
// written to data/daily/<file>. Day d belongs to epoch ceil(d / 7), so 7 daily rows sum to their epoch's
// row for every flow (volume, fees, PIL, incentives) - the BOLD venues page sums them over any date range.
//
// In daily mode a row's `epoch` field is the day index (kept under that name so the batches' code is
// unchanged); `day` (YYYY-MM-DD) is added by the page builder, not here.

const path = require("path");

const DAILY = process.argv.includes("--daily");
const START = 1746662400; // epoch 1 starts 2025-05-08 00:00 UTC
const DAY = 86400;
const WEEK = 7 * DAY;
const LEN = DAILY ? DAY : WEEK;

const of = (ts) => Math.floor((ts - START) / LEN) + 1;
const startTs = (i) => START + (i - 1) * LEN;
const endTs = (i) => START + i * LEN;

module.exports = {
  DAILY, START, LEN, DAY, WEEK,
  PER_YEAR: DAILY ? 365 : 52, // annualization of one period's revenue (52 weeks, as before; 365 days)
  MONTH: 30 / (LEN / DAY), // periods in 30 days (the old "monthly" vol/TVL ratio)
  DAYS: LEN / DAY,
  of, startTs, endTs,
  epochOfPeriod: (i) => (DAILY ? Math.floor((i - 1) / 7) + 1 : i),
  // data/pools-x.json -> data/daily/pools-x.json in daily mode (the folder is created)
  out(file) {
    if (!DAILY) return file;
    const p = path.join(path.dirname(file), "daily", path.basename(file));
    require("fs").mkdirSync(path.dirname(p), { recursive: true });
    return p;
  },
};
