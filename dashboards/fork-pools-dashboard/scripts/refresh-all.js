// Runs every fetcher in the right order, chains in parallel, logs in logs/<date>/. Then: node build.js.
// Usage: node scripts/refresh-all.js
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const logDir = path.join(root, "logs", new Date().toISOString().slice(0, 10));
fs.mkdirSync(logDir, { recursive: true });

function run(script, args = []) {
  const name = [path.basename(script, ".js"), ...args].join("-");
  return new Promise((resolve, reject) => {
    const t = Date.now();
    const out = fs.openSync(path.join(logDir, name + ".log"), "w");
    const p = spawn(process.execPath, [path.join("scripts", script), ...args], { cwd: root, stdio: ["ignore", out, out] });
    p.on("exit", (code) => {
      console.log(`${code === 0 ? "ok  " : "FAIL"} ${name} (${Math.round((Date.now() - t) / 1000)}s)`);
      code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}, see ${path.join(logDir, name + ".log")}`));
    });
  });
}
const seq = async (...steps) => { for (const s of steps) await s(); };

(async () => {
  await Promise.all([
    seq(() => run("fetch-v3.js", ["hyperevm"]), () => run("fetch-curve.js", ["hyperevm"]), () => run("fetch-hypurrfi.js")),
    seq(() => run("fetch-v3.js", ["flare"]), () => run("fetch-enosys-incentives.js")),
    seq(() => run("fetch-aero.js"), () => run("fetch-aerodrome.js")),
    seq(() => run("fetch-univ4.js"), () => run("fetch-curve.js", ["ethereum"])),
  ]);
  // The Stability Pools touch all four chains (and read the BD quote from the Aero files), so they run last, alone.
  await run("fetch-sp.js");
  console.log("all fetchers done; next: node build.js");
})().catch((e) => { console.error(e.message); process.exit(1); });
