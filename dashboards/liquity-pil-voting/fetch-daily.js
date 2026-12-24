// Daily series of the BOLD venues (2026-12-10), for the date-range charts and tables of the "BOLD venues" page.
//
//   node fetch-daily.js [--build-only]
//
// Runs every venue batch again with --daily (lib-period.js: same method, periods of one UTC day, output in
// data/daily/), then the borrow rates and the site-rate patch the same way, and packs the result into
// data/daily-venues.json, which splice-live-data.js embeds as DAILY_DATA. Run it after the epoch batches (it uses
// the same governance snapshot, data/pil-voting-data.json); refresh.js does. The first run reads every day since
// May 2025 (long: run it in the background); afterwards the RPC cache answers all but the new days.
// --build-only skips the batches and only repacks data/daily/*.json.

const fs = require("fs");
const path = require("path");
const { Steps, stamp } = require("../../shared/steps");
const P = require("./lib-period");

process.chdir(__dirname);
const BATCHES = [
  "fetch-pools-curve.js", "fetch-pools-uniswap-v3.js", "fetch-pools-uniswap-v4.js", "fetch-pools-vaults.js",
  "fetch-pools-asymmetry.js", "fetch-pools-curve-optimism.js", "fetch-pools-inverse.js", "fetch-pools-liquity-sp.js",
  "fetch-pools-aero.js", "fetch-pools-auto.js",
];

// Packed per venue: d0 = day index of the first value, then one array per field, one value per day.
const FIELDS = {
  tvl: "tvlUsd", debt: "debtUsd", vol: "volumeUsd", fees: "feesUsd", liq: "liqRevenueUsd", pil: "pilUsd",
  oth: "otherIncentivesUsd", pilB: "pilBorrowersUsd", incB: "incentivesBorrowersUsd", rate: "borrowRate",
  // Aero-style gauge pools only (stakedSharePct present): all swap fees and the staked share, for the staked/unstaked APR
  bold: "boldAmount", // DEX pools only: BOLD tokens in the pool at the end of the day (fetch-bold-balances.js)
  swap: "totalSwapFeesUsd", stk: "stakedSharePct",
};
const round = (k, v) => (v == null ? null : k === "tvl" || k === "debt" || k === "bold" ? Math.round(v) : k === "rate" ? Math.round(v * 1e6) / 1e6 : k === "stk" ? Math.round(v * 100) / 100 : Math.round(v * 100) / 100);

function build() {
  const dir = path.join("data", "daily");
  const gov = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const br = fs.existsSync(path.join(dir, "borrow-rates.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "borrow-rates.json"), "utf8")).pools : {};
  const bf = path.join(dir, "bold-balances.json"), bold = fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf, "utf8")).pools : {};
  const pools = {};
  for (const f of fs.readdirSync(dir).filter((x) => /^pools-.*\.json$/.test(x))) {
    for (const p of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).pools) {
      const rows = [...p.epochRows].sort((a, b) => a.epoch - b.epoch);
      if (!rows.length) continue;
      const byDay = new Map(rows.map((r) => [r.epoch, r]));
      const b = br[p.id] ? br[p.id].byEpoch : null;
      if (b) for (const r of rows) {
        const x = b[r.epoch];
        r.borrowRate = x ? x.borrowRate : null;
        if (r.debtUsd == null && x && x.debtUsd != null) r.debtUsd = x.debtUsd;
        if (r.pilBorrowersUsd == null) r.pilBorrowersUsd = 0;
        if (r.incentivesBorrowersUsd == null) r.incentivesBorrowersUsd = 0;
      }
      if (bold[p.id]) for (const r of rows) r.boldAmount = bold[p.id][r.epoch] ?? null;
      const d0 = rows[0].epoch, d1 = rows[rows.length - 1].epoch;
      const out = { d0 };
      for (const [k, field] of Object.entries(FIELDS)) {
        if (!rows.some((r) => r[field] != null)) continue;
        if ((k === "swap" || k === "stk") && !rows.some((r) => r.stakedSharePct != null)) continue;
        const arr = [];
        for (let d = d0; d <= d1; d++) { const r = byDay.get(d); arr.push(r ? round(k, r[field]) : null); }
        out[k] = arr;
      }
      pools[p.id] = out;
    }
  }
  const packed = { generatedAt: new Date().toISOString(), snapshotAt: gov.generatedAt, start: P.START, day: P.DAY, pools };
  fs.writeFileSync("data/daily-venues.json", JSON.stringify(packed));
  const days = Object.values(pools).map((p) => (p.tvl || p.vol || p.fees || []).length);
  console.log(`data/daily-venues.json: ${Object.keys(pools).length} venues, ${Math.min(...days)}-${Math.max(...days)} days, ${Math.round(fs.statSync("data/daily-venues.json").size / 1024)} KB`);
}

(async () => {
  if (!process.argv.includes("--build-only")) {
    const steps = new Steps(path.join(__dirname, "logs", "daily-" + stamp()));
    await steps.pool(BATCHES.map((f) => () => steps.run(f, ["--daily"], { tries: 2 })), 3);
    for (const s of ["fetch-borrow-rates.js", "apply-vault-site-rates.js"]) await steps.run(s, ["--daily"], { tries: s.startsWith("fetch") ? 2 : 1 });
    await steps.run("fetch-bold-balances.js", [], { tries: 2 }); // follows the pool list of data/daily/pools-*.json
    console.log(steps.report());
    if (steps.failed().length) { process.exitCode = 1; return; }
  }
  build();
})().catch((e) => { console.error(e.stack); process.exit(1); });
