// Updates the DATA / POOLS_DATA / LI_DATA embedded in the live-derived dashboard.html IN PLACE,
// leaving every other byte (CSS, the embedded font, the English/sortable-cards/retired-filter/
// NASA-hardening JS logic added directly on the Artifact) untouched.
//
// dashboard-template.html + build.js are the OLD pipeline and are known stale (no English, no
// custom font, no sortable cards, no retired-initiative filter - see memory
// project_liquity_pil_voting.md) - running build.js would regress all of that. This script exists
// specifically so a data refresh doesn't require re-deriving any of it by hand.
//
// Finds each const by literal marker text (NOT line numbers - dashboard.html has two ~150-220KB
// single-line blobs, POOLS_DATA and the base64 font, that make line-based tools unreliable; plain
// string.indexOf on the raw file has no such issue) and swaps only the JSON value between them.
//
// Run: node apply-vault-site-rates.js   (must run first - patches data/pools-*.json in place)
//      node splice-live-data.js

const fs = require("fs");
const { siteRatesForPage } = require("./lib-site-rates");

const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
const liData = JSON.parse(fs.readFileSync("data/liquidity-initiatives.json", "utf8"));

// "Bribes BOLD/USDC (Convex)" Revenue / $1 PIL = (CRV attributable to Convex x CRV price) / PIL of the
// epoch. The numerator comes from fetch-convex-crv-attributable.js (kept out of
// data/liquidity-initiatives.json so re-running fetch-liquidity-initiatives.js can't erase it); it is
// attached to the Convex initiative's LI_DATA entry here, as `crvAttributableByEpoch`.
{
  const f = "data/convex-crv-attributable.json";
  if (!fs.existsSync(f)) throw new Error(`${f} missing - run node fetch-convex-crv-attributable.js first`);
  const cv = JSON.parse(fs.readFileSync(f, "utf8"));
  const entry = liData.initiatives[cv.initiative];
  if (!entry) throw new Error(`Convex initiative ${cv.initiative} not found in data/liquidity-initiatives.json`);
  entry.crvAttributableByEpoch = cv.byEpoch;
  console.log(`Attached ${Object.keys(cv.byEpoch).length} epochs of Convex-attributable CRV to LI_DATA`);
}

// "Settled" epoch = the latest completed epoch whose PIL has actually been claimed onchain.
// BOLD/PIL for epoch E only shows up once each qualifying initiative calls claimForInitiative -
// a manual step that happens DURING epoch E+1, hours-to-days after E closes. First hit on
// 2026-10-01: epoch 73 had closed 9h earlier with 1 of 5 claims in (591 of ~10,000 BOLD), so the
// pool/initiative cards - which read "the last complete epoch" - would have shown PIL $0 and
// collapsed APRs. The page's cards/ranks now read DATA.latestSettledEpoch (falling back to
// latestCompletedEpoch if absent); the BOLD bar chart dims DATA.pendingClaimsEpoch.
// Rule: the latest completed epoch is pending iff covered < qualifying initiatives, where "covered" =
// has a ClaimForInitiative event OR a claimable amount read from Governance.getInitiativeState()
// (fetch-data.js folds both into epochHistory[].boldClaimed; the unclaimed part is boldPending).
// Since 2026-10-01 (pm) the claimable amount is known the moment the epoch closes, so a pending epoch
// is now only an anomaly (a qualifying initiative with neither) - not the normal 1-2 days of waiting.
// Only the latest epoch is tested - an older epoch whose claim window is long closed is never "pending".
{
  const latest = govData.latestCompletedEpoch;
  const summary = govData.epochSummaries.find((e) => e.epoch === latest);
  const covered = govData.initiatives.filter((i) => (i.epochHistory || []).some((h) => h.epoch === latest && h.boldClaimed > 0)).length;
  const unclaimed = govData.initiatives.filter((i) => (i.epochHistory || []).some((h) => h.epoch === latest && h.boldPending > 0)).length;
  const qualifying = summary ? summary.qualifyingInitiatives : 0;
  const pending = qualifying > 0 && covered < qualifying;
  govData.latestSettledEpoch = pending ? latest - 1 : latest;
  govData.pendingClaimsEpoch = pending ? latest : null;
  console.log(`Epoch ${latest}: ${covered}/${qualifying} initiatives covered (${covered - unclaimed} claimed onchain, ${unclaimed} claimable) -> ${pending ? `PENDING, cards stay on epoch ${latest - 1}` : "settled"}`);
}

const poolBatchFiles = fs.readdirSync("data").filter((f) => /^pools-.*\.json$/.test(f));
const poolsMerged = [];
for (const f of poolBatchFiles) {
  const batch = JSON.parse(fs.readFileSync(`data/${f}`, "utf8"));
  poolsMerged.push(...batch.pools);
}
console.log(`Merged ${poolsMerged.length} pools from ${poolBatchFiles.length} batch file(s): ${poolBatchFiles.join(", ")}`);

// Borrow side of the lending markets (fetch-borrow-rates.js, 2026-10-22): gross borrow rate per epoch, plus
// the debt where the market's own batch has none (Euler, Tangent). A lending market without any PIL or
// incentive for borrowers reads 0 there, not n/a - the page tells lending markets from vaults by this.
{
  const f = "data/borrow-rates.json";
  if (!fs.existsSync(f)) throw new Error(`${f} missing - run node fetch-borrow-rates.js first`);
  const br = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const [id, { byEpoch }] of Object.entries(br.pools)) {
    const pool = poolsMerged.find((p) => p.id === id);
    if (!pool) throw new Error(`${f}: pool ${id} not found in data/pools-*.json`);
    pool.borrowSide = true;
    for (const r of pool.epochRows) {
      const b = byEpoch[r.epoch];
      r.borrowRate = b ? b.borrowRate : null;
      if (r.debtUsd == null && b && b.debtUsd != null) r.debtUsd = b.debtUsd;
      if (r.pilBorrowersUsd == null) r.pilBorrowersUsd = 0;
      if (r.incentivesBorrowersUsd == null) r.incentivesBorrowersUsd = 0;
    }
  }
  console.log(`Attached borrow rates to ${Object.keys(br.pools).length} lending market(s) (snapshot ${br.snapshotAt})`);
}
// Venue list rules (2026-12-12, lib-venue-status.js): a venue whose daily TVL stayed under $20,000 on each of the
// last 14 days, with no PIL over those days, leaves POOLS_DATA and DAILY_DATA and is listed in
// POOLS_DATA.venueRules.retired (shown under the tables). It comes back on its own once above the line again.
const VS = require("./lib-venue-status");
const daily = fs.existsSync("data/daily-venues.json") ? JSON.parse(fs.readFileSync("data/daily-venues.json", "utf8")) : null;
const retired = [];
if (daily) for (const p of poolsMerged.slice()) {
  const d = daily.pools[p.id];
  const r = d && VS.retirement(d.tvl, d.pil, VS.MIN_TVL.bold, d.d0);
  if (!r) continue;
  retired.push({ id: p.id, label: p.label, chain: p.chain, kind: p.kind === "sp" ? "sp" : p.isDex === false ? (p.borrowSide ? "lending" : "vault") : "dex",
    since: VS.dayIso(daily.start, r.since), maxTvl: r.maxTvl == null ? null : Math.round(r.maxTvl), auto: !!p.auto });
  poolsMerged.splice(poolsMerged.indexOf(p), 1);
  delete daily.pools[p.id];
}
const venueRules = { min: VS.MIN_TVL.bold, forkMin: VS.MIN_TVL.fork, days: VS.RETIRE_DAYS, retired };
fs.writeFileSync("data/venue-status.json", JSON.stringify({ at: new Date().toISOString(), ...venueRules }, null, 1));
console.log(retired.length ? `Retired (TVL under $${VS.MIN_TVL.bold} for ${VS.RETIRE_DAYS} days): ${retired.map((x) => x.label).join(", ")}` : "No venue retired");
const poolsData = { generatedAt: new Date().toISOString(), pools: poolsMerged, venueRules };

const html = fs.readFileSync("dashboard.html", "utf8");

const DATA_MARKER = "const DATA = ";
const POOLS_MARKER = "\nconst POOLS_DATA = ";
const LI_MARKER = "\nconst LI_DATA = ";
const END_MARKER = "\nfunction assert(";

const dataStart = html.indexOf(DATA_MARKER);
const poolsStart = html.indexOf(POOLS_MARKER, dataStart);
const liStart = html.indexOf(LI_MARKER, poolsStart);
const endIdx = html.indexOf(END_MARKER, liStart);

if (dataStart < 0) throw new Error("marker not found: const DATA = ");
if (poolsStart < 0) throw new Error("marker not found: \\nconst POOLS_DATA = ");
if (liStart < 0) throw new Error("marker not found: \\nconst LI_DATA = ");
if (endIdx < 0) throw new Error("marker not found: \\nfunction assert(");
if (!(dataStart < poolsStart && poolsStart < liStart && liStart < endIdx)) {
  throw new Error(`markers out of expected order: ${dataStart}, ${poolsStart}, ${liStart}, ${endIdx}`);
}

// Same guard build.js's own escapeForInlineScript() exists for - defends against a pool/token/
// initiative name that happens to contain "</script" or "<!--" breaking the inline <script> tag.
function escapeForInlineScript(json) {
  return json.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
}

const before = html.slice(0, dataStart + DATA_MARKER.length);
const after = html.slice(endIdx);

// DATA and LI_DATA stay pretty-printed (2-space indent, matching how they already read in
// dashboard.html - real newlines, grep-able); POOLS_DATA stays minified on one line, matching
// build.js's own convention and the live file's existing style for that one blob.
const spliced =
  before +
  escapeForInlineScript(JSON.stringify(govData, null, 2)) +
  ";\nconst POOLS_DATA = " +
  escapeForInlineScript(JSON.stringify(poolsData)) +
  ";\nconst LI_DATA = " +
  escapeForInlineScript(JSON.stringify(liData, null, 2)) +
  // SITE_RATES (2026-11-11): dated site rates + CRV figures quoted by the methodology footer, which reads
  // SITE_RATES.html.<key> (lib-site-rates.js) instead of hard-coded text - no more per-refresh footer patch.
  ";\nconst SITE_RATES = " +
  escapeForInlineScript(JSON.stringify(siteRatesForPage(govData))) +
  // DAILY_DATA (2026-12-10): one value per BOLD venue per UTC day (fetch-daily.js -> data/daily-venues.json), for the
  // date ranges of the BOLD venues page; null when that file was never built (the page then says so).
  ";\nconst DAILY_DATA = " +
  (daily ? escapeForInlineScript(JSON.stringify(daily)) : "null") +
  ";" +
  after;

fs.writeFileSync("dashboard.html", spliced);
console.log(`Spliced fresh data into dashboard.html (${(spliced.length / 1024).toFixed(0)} KB)`);
