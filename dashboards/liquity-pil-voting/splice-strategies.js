// Splices the "BOLD Strategies" tab (strategies/strategies.css, section.html, strategies.js; 2026-12-16) into
// dashboard.html, as three marked regions. Running it again replaces its own regions, nothing else.
//   CSS  (<!-- STRATEGIES:CSS:START/END -->) - before the fork tabs' CSS region (inside the main <style>);
//   PAGE (<!-- STRATEGIES:PAGE:START/END -->) - the #strategies page, right after the Friendly fork venues page;
//   JS   (// STRATEGIES:JS:START/END)        - the page code, right after the BOLD venues code (VENUES:JS), whose
//          VenuesApi it reads and whose 'pil-live' listener must run first.
// The tab and the page switcher live in ../fork-pools-dashboard/merge-into-pil.js (TABS / SCRIPT regions).
// Run: node splice-strategies.js [path/to/dashboard.html]
const fs = require("fs");
const path = require("path");
const target = process.argv[2] || path.join(__dirname, "dashboard.html");
const dir = path.join(__dirname, "strategies");
let html = fs.readFileSync(target, "utf8");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").replace(/\s+$/, "");

function once(needle) {
  const n = html.split(needle).length - 1;
  if (n !== 1) throw new Error(`expected exactly one "${needle.slice(0, 60)}", found ${n}`);
  return html.indexOf(needle);
}
function region(name, content, insert, js) {
  const start = js ? `// STRATEGIES:${name}:START` : `<!-- STRATEGIES:${name}:START -->`, end = js ? `// STRATEGIES:${name}:END` : `<!-- STRATEGIES:${name}:END -->`;
  const block = start + "\n" + content + "\n" + end;
  const i = html.indexOf(start), j = html.indexOf(end);
  if (i >= 0 && j > i) { html = html.slice(0, i) + block + html.slice(j + end.length); return "replaced"; }
  if (i >= 0 || j >= 0) throw new Error(`${name}: only one of its two markers found`);
  insert(block);
  return "inserted";
}
const baseFile = path.join(__dirname, "..", "fork-pools-dashboard", "data", "strategy-base.json");
const base = JSON.stringify(fs.existsSync(baseFile) ? JSON.parse(fs.readFileSync(baseFile, "utf8")) : { at: 0, epoch: 0, venues: [], cdp: null }).replace(/<\/script/gi, "<\\/script");
const res = {
  CSS: region("CSS", read("strategies.css"), (b) => { const k = once("<!-- FORK-VENUES:CSS:START -->"); html = html.slice(0, k) + b + "\n" + html.slice(k); }),
  PAGE: region("PAGE", read("section.html"), (b) => {
    const m = "<!-- FORK-VENUES:SECTION:END -->", k = once(m) + m.length;
    html = html.slice(0, k) + "\n\n" + b + html.slice(k);
  }),
  // STRAT_BASE (2026-12-24): the forks' last full epoch, written by ../fork-pools-dashboard/build.js
  JS: region("JS", "const STRAT_BASE = " + base + ";\n" + read("strategies.js"), (b) => {
    const m = "// VENUES:JS:END", k = once(m) + m.length;
    html = html.slice(0, k) + "\n" + b + html.slice(k);
  }, true),
};
fs.writeFileSync(target, html);
console.log(`${path.basename(target)}: ${Object.entries(res).map(([k, v]) => k + " " + v).join(", ")}; ${(html.length / 1024).toFixed(0)} KB`);
