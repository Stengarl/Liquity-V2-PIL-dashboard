// Venue list rules (2026-12-12), shared by discover-venues.js, splice-live-data.js (BOLD venues page) and the fork
// page's build.js.
//
// A venue is worth showing when it holds at least MIN_TVL: $20,000 for a BOLD venue, $10,000 for a friendly-fork
// venue. Discovery adds a new venue once it is above that line (discover-venues.js). A venue already in the
// dashboard is retired when its TVL stayed under the line on every one of the last RETIRE_DAYS days, unless it
// received PIL over those days (a venue paid by the PIL stays: it is part of what the PIL dashboard follows).
// It comes back by itself on the first day it is above the line again. Retirement hides a venue from the
// tables and charts; its data stays in data/ and it keeps being fetched.

const MIN_TVL = { bold: 20000, fork: 10000 };
const RETIRE_DAYS = 14;
// An auto-discovered venue retired for this long is no longer fetched (discover-venues.js marks it dropped).
const DROP_DAYS = 90;

// tvl / pil: one value per UTC day (null = no reading), the last element being the latest day; d0 = day index of
// tvl[0] (as in DAILY_DATA: day 1 = 2025-05-08). Returns null when the venue stays, or { since, maxTvl } where
// `since` is the day index of the first day of the run of days under the line.
function retirement(tvl, pil, min, d0) {
  if (!Array.isArray(tvl) || !tvl.length) return null;
  const n = tvl.length;
  if (n < RETIRE_DAYS) return null; // too young to judge
  const last = tvl.slice(n - RETIRE_DAYS);
  if (last.every((v) => v == null)) { // no source has listed it for 14 days (2026-12-31)
    let s = n - RETIRE_DAYS;
    while (s > 0 && tvl[s - 1] == null) s--;
    return s > 0 && !(pil && pil.slice(n - RETIRE_DAYS).some((v) => v > 0)) ? { since: d0 + s, maxTvl: null } : null;
  }
  if (last.some((v) => v == null || v >= min)) return null;
  if (pil && pil.slice(n - RETIRE_DAYS).some((v) => v > 0)) return null;
  let start = n - RETIRE_DAYS;
  while (start > 0 && tvl[start - 1] != null && tvl[start - 1] < min && !(pil && pil[start - 1] > 0)) start--;
  return { since: d0 + start, maxTvl: Math.max(...last) };
}

const dayIso = (start, d) => new Date((start + (d - 1) * 86400) * 1000).toISOString().slice(0, 10);

module.exports = { MIN_TVL, RETIRE_DAYS, DROP_DAYS, retirement, dayIso };
