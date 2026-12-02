// Common refresh for the "Charts" artifacts (BOLD Strategies, Fork charts, Venue edition, The CDP Tick):
// backup data/ -> fetch steps in order -> build.js -> optional Node check -> headless Edge check -> optional PNGs,
// then a short report: steps, the numbers that moved in the data files, page check. Logs in <dir>/logs/<stamp>/.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { Steps, stamp, copyDir } = require("./steps");
const { checkPage } = require("./edge-check");

// Numeric leaves that moved by more than `rel` (relative) between two JSON values.
function moved(a, b, rel = 0.05, pfx = "", out = []) {
  if (typeof a === "number" && typeof b === "number") {
    const d = Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9);
    if (d > rel) out.push({ d, s: `${pfx} ${+a.toPrecision(4)}→${+b.toPrecision(4)}` });
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of Object.keys(b)) if (k in a) moved(a[k], b[k], rel, pfx ? `${pfx}.${k}` : k, out);
  }
  return out;
}

async function refreshCharts({ dir, title, url, steps: plan, page, check, before = [], compare = [], png }) {
  process.chdir(dir);
  const argv = process.argv.slice(2);
  const id = stamp();
  const S = new Steps(path.join(dir, "logs", id));
  const bdir = path.join(dir, "data", `backup-${id}`);
  copyDir(path.join(dir, "data"), bdir, /^backup-|\.log$/);
  const old = Object.fromEntries(compare.map((f) => [f, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null]));
  for (const fn of before) fn();

  let fatal;
  for (const [script, ...args] of plan) {
    if (!(await S.run(script, args, { tries: 2 }))) { fatal = `${script} failed: page not rebuilt (backup in data/backup-${id})`; break; }
  }
  if (!fatal && !(await S.run("build.js"))) fatal = "build.js failed";
  if (!fatal && check) await S.run(check[0], check.slice(1), { name: "node check" });

  const L = [];
  let pageLine = "", pageOk = true;
  if (!fatal) {
    const r = checkPage(path.join(dir, page))[0];
    pageOk = r.ok;
    pageLine = `page check: ${r.ok ? "ok" : "FAIL"} (${r.errs.length} JS error(s), ${r.leaks.length} undefined/NaN)` + (r.errs[0] ? ` - ${r.errs[0]}` : "");
    if (png && argv.includes("--png")) {
      const exp = path.join(require("os").tmpdir(), `${path.basename(dir)}-export.html`);
      if (await S.run("scripts/make-export.js", [page, exp], { name: "png export" })) {
        try {
          execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(dir, "scripts", "render-pngs.ps1"), "-Export", exp], { stdio: "ignore", timeout: 900000 });
          pageLine += "; PNGs rendered in png/";
        } catch (e) { pageLine += "; PNG rendering FAILED: " + e.message.split("\n")[0]; }
      }
    }
  }

  if (fatal) L.push("STOPPED: " + fatal);
  L.push(S.report());
  for (const f of compare) {
    if (!old[f] || !fs.existsSync(f)) continue;
    // biggest relative moves first: a value falling to 0 (a source that failed) comes out on top
    const m = moved(old[f], JSON.parse(fs.readFileSync(f, "utf8"))).sort((x, y) => y.d - x.d);
    L.push(`${f}: ${m.length} value(s) moved > 5 %` + (m.length ? ", biggest: " + m.slice(0, 8).map((x) => x.s).join("; ") : ""));
  }
  // Plausibility (2026-11-11: a dead Aerodrome pool gave an 8,286,661 % AERO APR that the move report missed, being
  // absurd on both sides): any rate field (apr/apy) outside [-50, 200] %, and any value that fell to exactly 0.
  const odd = [];
  const scan = (o, pfx, prev) => {
    if (typeof o === "number") {
      if (/(apr|apy)[^.]*$/i.test(pfx) && (o > 200 || o < -50)) odd.push(`${pfx} = ${+o.toPrecision(4)}`);
      if (o === 0 && typeof prev === "number" && prev !== 0) odd.push(`${pfx} fell to 0 (was ${+prev.toPrecision(4)})`);
    } else if (o && typeof o === "object") for (const k of Object.keys(o)) scan(o[k], pfx ? `${pfx}.${k}` : k, prev && typeof prev === "object" ? prev[k] : undefined);
  };
  for (const f of compare) if (fs.existsSync(f)) scan(JSON.parse(fs.readFileSync(f, "utf8")), "", old[f]);
  if (odd.length) L.push(`CHECK these values before publishing: ${odd.slice(0, 10).join("; ")}${odd.length > 10 ? ` … ${odd.length - 10} more` : ""}`);
  if (pageLine) L.push(pageLine);
  const bad = fatal || S.failed().length || !pageOk;
  L.push(bad ? "fix the failures before publishing" : `ready to publish ${page} (${title}, ${url})`);
  console.log("\n" + L.join("\n"));
  process.exitCode = bad ? 1 : 0;
}

module.exports = { refreshCharts, moved };
