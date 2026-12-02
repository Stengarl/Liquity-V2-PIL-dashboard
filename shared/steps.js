// Tiny step runner shared by the refresh.js scripts: runs node scripts with their output in one log file each,
// keeps a one-line result per step, retries, limits concurrency, and prints a short report at the end.
// Only the report reaches the terminal - the logs stay on disk (that is what keeps a refresh cheap to follow).
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

// Every script started from here (and every process it starts) loads the JSON-RPC cache (see rpc-cache.js).
const CHILD_ENV = { ...process.env };
if (process.env.RPC_CACHE !== "off") {
  const pre = "--require=" + path.join(__dirname, "rpc-cache.js").replace(/\\/g, "/");
  if (!(CHILD_ENV.NODE_OPTIONS || "").includes("rpc-cache.js")) CHILD_ENV.NODE_OPTIONS = ((CHILD_ENV.NODE_OPTIONS || "") + " " + pre).trim();
}

class Steps {
  constructor(logDir) {
    this.logDir = logDir;
    fs.mkdirSync(logDir, { recursive: true });
    this.results = [];
    this.t0 = Date.now();
  }

  // Runs `node script ...args` in cwd. Resolves to true/false (never throws), so a batch can carry on.
  run(script, args = [], { cwd = process.cwd(), name, tries = 1, quiet = false } = {}) {
    name = name || [path.basename(script, ".js"), ...args.filter((a) => !a.startsWith("--"))].join(" ");
    const logFile = path.join(this.logDir, name.replace(/[^\w.-]+/g, "_") + ".log");
    const once = (attempt) => new Promise((resolve) => {
      const t = Date.now();
      const out = fs.openSync(logFile, attempt === 1 ? "w" : "a");
      const p = spawn(process.execPath, [script, ...args], { cwd, stdio: ["ignore", out, out], env: CHILD_ENV });
      p.on("exit", (code) => {
        fs.closeSync(out);
        resolve({ ok: code === 0, s: Math.round((Date.now() - t) / 1000) });
      });
    });
    return (async () => {
      let r;
      for (let attempt = 1; attempt <= tries; attempt++) {
        r = await once(attempt);
        if (r.ok) break;
        if (attempt < tries) await new Promise((res) => setTimeout(res, 20000 * attempt));
      }
      const res = { name, ok: r.ok, s: r.s, log: logFile, tail: r.ok ? "" : this.tail(logFile, 4) };
      this.results.push(res);
      if (!quiet) console.log(`${r.ok ? "ok  " : "FAIL"} ${name} (${r.s}s)`);
      return r.ok;
    })();
  }

  // Runs thunks with at most `n` in flight.
  async pool(thunks, n) {
    const queue = thunks.slice();
    const out = [];
    await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
      while (queue.length) out.push(await queue.shift()());
    }));
    return out;
  }

  tail(file, n) {
    try { return fs.readFileSync(file, "utf8").trim().split(/\r?\n/).slice(-n).join("\n      "); } catch { return ""; }
  }

  failed() { return this.results.filter((r) => !r.ok); }

  report() {
    const f = this.failed();
    const mins = ((Date.now() - this.t0) / 60000).toFixed(1);
    const lines = [`${this.results.length - f.length}/${this.results.length} steps ok in ${mins} min (logs: ${this.logDir})`];
    // RPC cache totals, from the "[rpc-cache] …" line each process writes to its log on exit
    let hit = 0, sent = 0;
    for (const r of this.results) {
      try {
        for (const m of fs.readFileSync(r.log, "utf8").matchAll(/\[rpc-cache\] (\d+) served from cache, (\d+) sent/g)) { hit += +m[1]; sent += +m[2]; }
      } catch {}
    }
    if (hit + sent) lines.push(`RPC calls: ${sent.toLocaleString("en-US")} sent, ${hit.toLocaleString("en-US")} served from the cache (${Math.round((100 * hit) / (hit + sent))} %)`);
    for (const r of f) lines.push(`  FAIL ${r.name} -> ${r.log}\n      ${r.tail}`);
    return lines.join("\n");
  }
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(":", "h").replace("T", "_");

// Copies a directory, skipping names that match `skip` (regex), e.g. caches that rebuild themselves.
function copyDir(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip && skip.test(e.name)) continue;
    const a = path.join(src, e.name), b = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(a, b, skip);
    else fs.copyFileSync(a, b);
  }
}

module.exports = { Steps, stamp, copyDir };
