// One command for the whole PIL dashboard refresh (BOLD page + Friendly fork venues), replacing the 15 manual steps.
//
//   node refresh.js [--checked=kite,merkl] [--tangent=<pct>] [--skip-forks] [--github]
//
//   --checked=kite,merkl  you re-checked HAI's KITE rate (tally.xyz/gov/hai) / Merkl campaigns: stamps today in the footer
//   --tangent=6.36        only if api.tangent.finance stops answering (value of "Current vAPR" in the app, in %)
//   --skip-forks          leave the Friendly fork venues page as it is (saves ~13 min)
//   --github              also writes the GitHub Pages page, <repo root>/_site/index.html (copy it over
//                         index.html, then commit and push: Pages serves index.html from main)
//   --forks-optional      a failed fork refresh does not count as a failure (the fork page keeps its previous data)
//   --strict              exit 1 also when an epoch known before is missing now (useful to gate a publish)
//   --skip-discovery      do not look for new venues this time (discover-venues.js, ~2.5 min of GeckoTerminal calls)
//
// Order (same as the hand-run refreshes up to v48, plus venue discovery since 2026-12-12):
//   backup -> venue discovery (new venues join data/venue-registry.json, so the batches below fetch them) -> [forks refresh-all, in parallel from the start] -> fetch-data -> pool batches (4 at a time, Tenderly
//   rate-limits beyond that; a failed batch is retried alone at the end) -> site rates -> CRV emissions -> Convex CRV
//   -> borrow rates -> apply site rates -> daily rows (fetch-daily.js) -> splice -> forks build + merge -> headless Edge check -> report.
// Everything goes to logs/<stamp>/; only a ~20-line report is printed. Publishing the artifact stays a separate step.
// Takes ~15 min with the forks: run it in the background.

const fs = require("fs");
const path = require("path");
const { Steps, stamp, copyDir } = require("../../shared/steps");

process.chdir(__dirname);
const argv = process.argv.slice(2);
const flag = (k) => argv.includes(`--${k}`);
const opt = (k) => (argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1];
const FORKS = path.join(__dirname, "..", "fork-pools-dashboard");
const POOL_FETCHERS = [
  "fetch-pools-curve.js", "fetch-pools-uniswap-v3.js", "fetch-pools-uniswap-v4.js", // fetch-pools-pendle.js: sBOLD drained on 2026-11-18 12:32 UTC (block 26441965): Euler esBOLD-1 and Pendle sBOLD removed 2026-11-19
  "fetch-pools-vaults.js", "fetch-pools-asymmetry.js", "fetch-pools-curve-optimism.js", "fetch-pools-inverse.js",
  "fetch-pools-liquity-sp.js", "fetch-pools-aero.js", "fetch-liquidity-initiatives.js",
  "fetch-pools-auto.js", // venues found by discover-venues.js (2026-12-12)
];

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const id = stamp();
const steps = new Steps(path.join(__dirname, "logs", id));

// ---------- snapshot of the numbers we compare against afterwards ----------
function snapshot(dataDir) {
  const gov = readJson(path.join(dataDir, "pil-voting-data.json"));
  const pools = [];
  for (const f of fs.readdirSync(dataDir).filter((f) => /^pools-.*\.json$/.test(f))) pools.push(...readJson(path.join(dataDir, f)).pools);
  return { gov, pools };
}

(async () => {
  // 1. Backup (fork caches in data/raw rebuild themselves: not copied, they weigh 186 MB)
  const bdir = path.join(__dirname, "backups", id);
  copyDir("data", path.join(bdir, "data"), /\.bak$/);
  fs.copyFileSync("dashboard.html", path.join(bdir, "dashboard.html"));
  if (!flag("skip-forks")) copyDir(path.join(FORKS, "data"), path.join(bdir, "fork-data"), /^raw$|\.bak$/);
  const before = snapshot("data");
  console.log(`backup -> backups/${id}`);

  // 2. Venue discovery (2026-12-12): new BOLD / fork venues are written to data/venue-registry.json before any batch
  // runs (the fork config reads it at start). A failure is not fatal: the venues already known are refreshed.
  // Governance runs meanwhile (it does not depend on the venue list).
  const govRun = steps.run("fetch-data.js", [], { tries: 2 });
  if (!flag("skip-discovery")) await steps.run("discover-venues.js", [], { name: "venue discovery" });

  // Forks run on their own chains/RPCs: start them now, join them before the merge.
  const forks = flag("skip-forks") ? Promise.resolve(true)
    : steps.run("scripts/refresh-all.js", [], { cwd: FORKS, name: "forks refresh-all" });

  // 3. Governance first: every pool batch stops at its generatedAt.
  const siteRates = steps.run("fetch-site-rates.js", argv.filter((a) => /^--(checked|tangent)=/.test(a)), { tries: 2 });
  if (!(await govRun)) return finish("fetch-data failed: nothing else can run");

  // 4. Pool batches, 4 at a time; failures retried once, alone.
  await steps.pool(POOL_FETCHERS.map((f) => () => steps.run(f)), 4);
  for (const f of POOL_FETCHERS) {
    const name = path.basename(f, ".js");
    if (!steps.failed().some((r) => r.name === name)) continue;
    steps.results = steps.results.filter((r) => r.name !== name); // the retry's result replaces the failure
    await steps.run(f, [], { name, tries: 2 });
  }

  // 5. Post-processing chain (each needs the previous one)
  await siteRates;
  // fetch-daily.js (2026-12-10): the same batches again, one row per UTC day, for the BOLD venues date ranges
  for (const s of ["fetch-crv-gauge-emissions.js", "fetch-convex-crv-attributable.js", "fetch-borrow-rates.js", "apply-vault-site-rates.js", "fetch-daily.js", "splice-live-data.js"]) {
    if (!(await steps.run(s, [], { tries: s.startsWith("fetch") ? 2 : 1 }))) return finish(`${s} failed: dashboard.html not updated (backup intact)`);
  }

  // 6. Forks page
  if (!flag("skip-forks")) {
    if (await forks) {
      (await steps.run("build.js", [], { cwd: FORKS, name: "forks build" })) &&
        (await steps.run("merge-into-pil.js", [], { cwd: FORKS, name: "forks merge" }));
    } else console.log("forks refresh failed: the fork page keeps its previous data");
  }

  // The Strategies tab embeds the forks' last epoch and the rFLR budget (data/strategy-base.json, written by the forks build)
  await steps.run("splice-strategies.js", [], { name: "strategies splice" });

  // 7. Page check, GitHub copy
  await steps.run("check-page.js", [], { name: "edge check" });
  if (flag("github")) {
    if (await steps.run("make-preview.js", [], { name: "github preview" })) {
      const site = path.join(__dirname, "..", "..", "_site");
      fs.mkdirSync(site, { recursive: true });
      fs.copyFileSync("_preview.html", path.join(site, "index.html"));
    }
  }
  finish();

  // ---------- report ----------
  function finish(fatal) {
    const after = snapshot("data");
    const g = after.gov;
    const settled = g.latestSettledEpoch ?? g.latestCompletedEpoch;
    const L = [];
    if (fatal) L.push("STOPPED: " + fatal);
    L.push(steps.report());
    const es = g.epochSummaries.find((e) => e.epoch === settled) || {};
    const pil = (es.totalBoldClaimed || 0) + (es.totalBoldPending || 0);
    L.push(`epoch ${g.latestCompletedEpoch} ${g.pendingClaimsEpoch ? `PENDING (claims missing) -> cards stay on ${settled}` : "settled"}; ` +
      `PIL epoch ${settled}: ${Math.round(pil).toLocaleString("en-US")} BOLD, ${es.qualifyingInitiatives} qualifying initiatives`);
    const tvl = (pools) => pools.reduce((s, p) => s + ((p.epochRows.find((r) => r.epoch === settled) || {}).tvlUsd || 0), 0);
    const m = (x) => "$" + (x / 1e6).toFixed(2) + "M";
    L.push(`BOLD venues: ${after.pools.length} (was ${before.pools.length}); TVL epoch ${settled} ${m(tvl(after.pools))} (before: ${m(tvl(before.pools))})`);
    const holes = after.pools.filter((p) => !p.epochRows.some((r) => r.epoch === settled) && !/velodrome|aerodrome/.test(p.id)).map((p) => p.id);
    if (holes.length) L.push(`  no row for epoch ${settled}: ${holes.join(", ")}`);
    const moved = [];
    for (const p of after.pools) {
      const a = p.epochRows.find((r) => r.epoch === settled), b = ((before.pools.find((q) => q.id === p.id) || {}).epochRows || []).find((r) => r.epoch === settled);
      if (a && b && a.estApr != null && b.estApr != null && Math.abs(a.estApr - b.estApr) > 0.02) moved.push(`${p.id} ${(b.estApr * 100).toFixed(1)}→${(a.estApr * 100).toFixed(1)} %`);
    }
    if (moved.length) L.push(`  APR moved > 2 pt on an already-known epoch: ${moved.join("; ")}`);
    // A fetcher that gets null from a flaky RPC skips the epoch silently (seen 11-11: Euler epoch 67 dropped):
    // any epoch present before and missing now is reported, so it can be re-run before publishing.
    const lost = [];
    for (const p of before.pools) {
      const now = after.pools.find((q) => q.id === p.id);
      const gone = now ? p.epochRows.filter((r) => !now.epochRows.some((x) => x.epoch === r.epoch)).map((r) => r.epoch) : ["all"];
      if (gone.length) lost.push(`${p.id} (${gone.join(", ")})`);
    }
    if (lost.length) L.push(`  WARNING epochs lost since the last refresh, re-run their fetcher: ${lost.join("; ")}`);
    try {
      const sr = readJson("data/site-rates.json");
      const two = (k, f) => { const [p, c] = sr[k].slice(-2); return `${f(c)}${p ? ` (${f(p)} on ${p.date.slice(5)})` : ""}`; };
      const pc = (x) => (x * 100).toFixed(2) + "%";
      const sp = (e) => ((e.agg != null ? e.agg - e.und : e.spread) * 100).toFixed(2) + "pt";
      L.push(`site rates: Tangent ${two("tangent", (e) => pc(e.apr))}`);
      const crv = readJson("data/crv-gauge-emissions.json");
      L.push(`CRV $${crv.crvPriceUsd.toFixed(3)}; footer checks: KITE ${sr.checks.kite}, Merkl ${sr.checks.merkl}`);
    } catch {}
    try {
      const pr = readJson("data/pools-aero.json").pools[0].incentivesProjection;
      L.push(`Aero live: ${Math.round(pr.xaeroPerWeek).toLocaleString("en-US")} xAERO/wk ≈ $${pr.usdPerWeek}/wk, ${(pr.aprOnTvl * 100).toFixed(1)} % on $${Math.round(pr.tvlUsd / 1000)}k`);
    } catch {}
    // venue list: what discovery added this run, what the TVL rule keeps out of the tables (lib-venue-status.js)
    try {
      const dr = readJson("data/venue-discovery-report.json");
      if (Date.parse(dr.at) > Date.parse(id.replace(/_(\d\d)h(\d\d)/, "T$1:$2Z"))) L.push(`venue discovery: ${dr.added.length ? "added " + dr.added.map((v) => `${v.label} [${v.side}] $${Math.round(v.tvl / 1000)}k`).join(", ") : "nothing new"}${dr.dropped.length ? "; dropped " + dr.dropped.map((v) => v.label).join(", ") : ""}${dr.errors.length ? "; ERRORS " + dr.errors.length : ""}`);
      for (const [side, f] of [["BOLD", "data/venue-status.json"], ["forks", path.join(FORKS, "data", "venue-status.json")]]) {
        if (!fs.existsSync(f)) continue;
        const vs = readJson(f);
        if (vs.retired.length) L.push(`  retired ${side} venues (TVL < $${vs.min / 1000}k for ${vs.days} days): ${vs.retired.map((x) => x.label).join(", ")}`);
      }
    } catch {}
    const check = steps.results.find((r) => r.name === "edge check");
    if (check) L.push(`page check: ${steps.tail(check.log, 2).replace(/\n\s*/g, " | ")}`);
    // --forks-optional: a failed fork refresh leaves the fork page as it was and does not hold back the BOLD page
    const FORK_STEPS = ["forks refresh-all", "forks build", "forks merge"];
    const failures = steps.failed().filter((r) => !(flag("forks-optional") && FORK_STEPS.includes(r.name)));
    if (failures.length < steps.failed().length) L.push("  fork page NOT updated (fork refresh failed, --forks-optional): it keeps its previous data");
    const blocked = fatal || failures.length || (flag("strict") && lost.length);
    L.push(`dashboard.html ${Math.round(fs.statSync("dashboard.html").size / 1024)} KB` +
      (blocked ? " - fix the failures before publishing" : " - ready to publish (artifact 4MM2zFrYq9jHNpuLc8bY7X)") +
      (flag("github") ? "; _site/index.html written" : ""));
    console.log("\n" + L.join("\n"));
    process.exitCode = blocked ? 1 : 0;
  }
})().catch((e) => { console.error(e.stack); process.exit(1); });
