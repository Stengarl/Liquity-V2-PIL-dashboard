// Runs every fetcher in the right order, chains in parallel, logs in logs/<date>/. Then: node build.js.
// Usage: node scripts/refresh-all.js [--daily-only]
// Then the same fetchers again with FORK_PERIOD=day (2026-12-10): one row per UTC day in data/daily/, for the date
// ranges of the fork page (build.js packs them). --daily-only skips the epoch pass.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const logDir = path.join(root, "logs", new Date().toISOString().slice(0, 10));
fs.mkdirSync(logDir, { recursive: true });

function run(script, args = [], daily = false) {
  const name = [path.basename(script, ".js"), ...args].join("-") + (daily ? "-daily" : "");
  return new Promise((resolve, reject) => {
    const t = Date.now();
    const out = fs.openSync(path.join(logDir, name + ".log"), "w");
    const p = spawn(process.execPath, [path.join("scripts", script), ...args], { cwd: root, stdio: ["ignore", out, out], env: daily ? { ...process.env, FORK_PERIOD: "day" } : process.env });
    p.on("exit", (code) => {
      console.log(`${code === 0 ? "ok  " : "FAIL"} ${name} (${Math.round((Date.now() - t) / 1000)}s)`);
      code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}, see ${path.join(logDir, name + ".log")}`));
    });
  });
}
const seq = async (...steps) => { for (const s of steps) await s(); };

// One pass: chains in parallel, then the Stability Pools. The Ēnosys incentive readings are per epoch (build.js
// spreads each epoch's incentives over its days), so the daily pass leaves them out.
async function pass(daily) {
  const r = (script, args) => run(script, args, daily);
  await Promise.all([
    seq(() => r("fetch-v3.js", ["hyperevm"]), () => r("fetch-curve.js", ["hyperevm"]), () => r("fetch-hypurrfi.js")),
    daily ? r("fetch-v3.js", ["flare"]) : seq(() => r("fetch-v3.js", ["flare"]), () => r("fetch-enosys-incentives.js")),
    seq(() => r("fetch-aero.js"), () => r("fetch-aerodrome.js")),
    seq(() => r("fetch-univ4.js"), () => r("fetch-curve.js", ["ethereum"])),
    // venues found by ../liquity-pil-voting/discover-venues.js (2026-12-12): DefiLlama + GeckoTerminal, any chain
    r("../../liquity-pil-voting/fetch-pools-auto.js", ["--side=fork"]),
  ]);
  // The Stability Pools touch all four chains (and read the BD quote from the Aero files), so they run last, alone.
  await r("fetch-sp.js");
}

(async () => {
  if (!process.argv.includes("--daily-only")) await pass(false);
  await pass(true);
  console.log("all fetchers done; next: node build.js");
})().catch((e) => { console.error(e.message); process.exit(1); });
