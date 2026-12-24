// Headless-Edge check of a published page: wraps it in the Artifact skeleton, loads it once per hash, and reports
// JS errors plus "undefined"/"NaN" leaking into the visible text or the <footer>s. Exit 1 if anything is wrong.
//   node shared/edge-check.js <page.html> [--hash=#forks ...] [--footer=<out.txt>] [--wait=4000]
// --footer writes the first load's footer text (handy to diff two versions of a page). CHECK_DEBUG=1 prints text.
// Windows: headless Edge, which only answers when started through PowerShell's Start-Process (a direct spawn returns
// empty at once). Elsewhere (the GitHub Actions runner): Chrome/Chromium spawned directly. CHROME_PATH overrides both.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const WIN = process.platform === "win32";
const EDGE = process.env.CHROME_PATH || (WIN
  ? ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
  : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]).find((p) => fs.existsSync(p));
const SKELETON = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><style>:root{color-scheme:light}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#faf9f5;color:#141413}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>\n';

function checkPage(file, { hashes = [""], footerOut, wait = 4000 } = {}) {
  if (!EDGE) throw new Error(WIN ? "msedge.exe not found" : "no Chrome/Chromium found (set CHROME_PATH)");
  const hook = "<script>window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)+' @'+e.lineno));addEventListener('unhandledrejection',e=>__errs.push('rejection: '+e.reason));</script>\n";
  const report = `<script>setTimeout(function(){var f=document.querySelectorAll('footer');var r={errs:__errs,text:document.body.innerText,footer:Array.prototype.map.call(f,function(x){return x.textContent}).join('\\n')};document.documentElement.setAttribute('data-check',btoa(unescape(encodeURIComponent(JSON.stringify(r)))));},${wait});</script>\n`;
  const page = fs.readFileSync(file, "utf8");
  const tmp = path.join(os.tmpdir(), `edge-check-${process.pid}.html`);
  fs.writeFileSync(tmp, (/^\s*<!doctype/i.test(page) ? page.replace(/<\/body>/i, report + "</body>").replace(/<head>/i, "<head>" + hook) : SKELETON + hook + page + report + "</body></html>\n"));
  // A public RPC that never answers freezes --virtual-time-budget (2026-12-24): after LIMIT the load is stopped and the
  // page is checked again with fetch refused, which also exercises its fallbacks. Such a result carries `offline`.
  const LIMIT = 40000, tmpOff = tmp.replace(/\.html$/, "-offline.html");
  fs.writeFileSync(tmpOff, "<!doctype html><script>window.fetch=()=>Promise.reject(new TypeError('offline check'))</script>\n" + fs.readFileSync(tmp, "utf8").replace(/^\s*<!doctype[^>]*>/i, ""));
  const results = [];
  const queue = hashes.map((hash) => ({ hash, src: tmp }));
  while (queue.length) {
    const { hash, src } = queue.shift();
    const out = tmp + ".dom";
    try { fs.unlinkSync(out); } catch {}
    const args = ["--headless=new", "--disable-gpu", "--no-first-run", `--virtual-time-budget=${wait + 16000}`, "--dump-dom", "file:///" + src.replace(/\\/g, "/").replace(/^\/+/, "") + hash];
    try {
    if (WIN && !process.env.CHROME_PATH) {
      const ps = `Start-Process -FilePath '${EDGE}' -ArgumentList ${args.map((a) => `'${a}'`).join(",")} -Wait -NoNewWindow -RedirectStandardOutput '${out}' -RedirectStandardError '${out}.err'`;
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: LIMIT, stdio: "ignore" });
    } else {
      const extra = WIN ? [] : ["--no-sandbox", "--disable-dev-shm-usage"]; // CI containers: no user namespaces, small /dev/shm
      fs.writeFileSync(out, execFileSync(EDGE, [...extra, ...args], { timeout: LIMIT, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
    }
    } catch (err) {
      if (WIN) try { // Start-Process outlives PowerShell: stop the Edge of this very check, found by its temp file name
        execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*edge-check-${process.pid}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { timeout: 20000, stdio: "ignore" });
      } catch {}
      if (src === tmpOff) throw err;
      queue.unshift({ hash, src: tmpOff });
      continue;
    }
    const m = fs.readFileSync(out, "utf8").match(/data-check="([^"]+)"/);
    const r = m ? JSON.parse(Buffer.from(m[1], "base64").toString("utf8")) : { errs: ["page never reported (script crashed before the timer?)"], text: "", footer: "" };
    r.hash = hash;
    r.offline = src === tmpOff;
    r.leaks = [r.text, r.footer].join("\n").match(/.{0,40}\b(undefined|NaN)\b.{0,40}/g) || [];
    r.ok = r.errs.length === 0 && r.leaks.length === 0 && r.text.length > 200;
    if (footerOut && results.length === 0) fs.writeFileSync(footerOut, r.footer);
    results.push(r);
    for (const f of [out, out + ".err"]) try { fs.unlinkSync(f); } catch {}
  }
  for (const f of [tmp, tmpOff]) try { fs.unlinkSync(f); } catch {}
  return results;
}

module.exports = { checkPage };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const file = argv.find((a) => !a.startsWith("--"));
  const hashes = argv.filter((a) => a.startsWith("--hash=")).map((a) => a.slice(7));
  const footerOut = (argv.find((a) => a.startsWith("--footer=")) || "").slice(9) || undefined;
  const wait = Number((argv.find((a) => a.startsWith("--wait=")) || "").slice(7)) || 4000;
  const res = checkPage(file, { hashes: ["", ...hashes], footerOut, wait });
  for (const r of res) {
    console.log(`${r.ok ? "ok  " : "FAIL"} ${path.basename(file)}${r.hash}: ${r.errs.length} JS error(s), ${r.leaks.length} undefined/NaN, ${Math.round(r.text.length / 1000)}k chars visible${r.offline ? " (offline: a request hung)" : ""}`);
    for (const e of r.errs.slice(0, 5)) console.log("     error: " + e);
    for (const l of r.leaks.slice(0, 5)) console.log("     leak: " + l.replace(/\s+/g, " "));
    if (process.env.CHECK_DEBUG) console.log(r.text.slice(0, 1500));
  }
  process.exit(res.every((r) => r.ok) ? 0 : 1);
}
