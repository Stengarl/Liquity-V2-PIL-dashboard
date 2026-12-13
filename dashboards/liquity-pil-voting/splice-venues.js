// Splices the "BOLD venues" page (venues/venues.css, section.html, venues.js; 2026-12-10) into dashboard.html, as
// three marked regions. Running it again replaces its own regions, nothing else.
//   CSS  (<!-- VENUES:CSS:START/END -->)  - before the fork tabs' CSS region (inside the main <style>);
//   PAGE (<!-- VENUES:PAGE:START/END -->) - closes the "PIL voting" page and opens #venues, just before the fork page
//          region (whose leading </div> then closes #venues). The first run takes the old BOLD venues section out of
//          the PIL voting page;
//   JS   (// VENUES:JS:START/END)          - the page code; the first run replaces the old renderPools() block;
//   BAR  (<!-- VENUES:BAR:START/END -->)  - the shared chart range bar (2026-12-13), sticky, right after the page tabs;
//   RANGE (// VENUES:RANGE:START/END)      - its code (venues/range-bar.js), before the PIL voting charts that use it.
// The tab and the page switcher live in ../fork-pools-dashboard/merge-into-pil.js (TABS / SCRIPT regions); the
// daily data (DAILY_DATA) is embedded by splice-live-data.js.
// Run: node splice-venues.js [path/to/dashboard.html]
const fs = require("fs");
const path = require("path");
const target = process.argv[2] || path.join(__dirname, "dashboard.html");
const dir = path.join(__dirname, "venues");
let html = fs.readFileSync(target, "utf8");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").replace(/\s+$/, "");

function once(needle) {
  const n = html.split(needle).length - 1;
  if (n !== 1) throw new Error(`expected exactly one "${needle.slice(0, 60)}", found ${n}`);
  return html.indexOf(needle);
}
function region(name, content, insert, js) {
  const start = js ? `// VENUES:${name}:START` : `<!-- VENUES:${name}:START -->`, end = js ? `// VENUES:${name}:END` : `<!-- VENUES:${name}:END -->`;
  const block = start + "\n" + content + "\n" + end;
  const i = html.indexOf(start), j = html.indexOf(end);
  if (i >= 0 && j > i) { html = html.slice(0, i) + block + html.slice(j + end.length); return "replaced"; }
  if (i >= 0 || j >= 0) throw new Error(`${name}: only one of its two markers found`);
  insert(block);
  return "inserted";
}
const res = {
  CSS: region("CSS", read("venues.css"), (b) => { const k = once("<!-- FORK-VENUES:CSS:START -->"); html = html.slice(0, k) + b + "\n" + html.slice(k); }),
  PAGE: region("PAGE", read("section.html"), (b) => {
    const s = once('  <section class="page-section" id="section-pools">'), e = html.indexOf("</section>", s) + "</section>".length;
    html = html.slice(0, s) + html.slice(e).replace(/^\n+/, "\n");
    const k = once("<!-- FORK-VENUES:SECTION:START -->");
    html = html.slice(0, k) + b + "\n" + html.slice(k);
  }),
  JS: region("JS", read("venues.js"), (b) => {
    // the PIL one: the fork page has its own renderPools(), in its script region further down
    const s = html.indexOf("try { (function renderPools() {");
    if (s < 0 || s > once("<!-- FORK-VENUES:SCRIPT:START -->")) throw new Error("PIL renderPools() not found");
    const endMark = "})(); } catch (err) { console.error('renderPools failed:', err); }";
    const e = html.indexOf(endMark, s);
    if (e < 0) throw new Error("end of renderPools() not found");
    html = html.slice(0, s) + b + html.slice(e + endMark.length);
  }, true),
  BAR: region("BAR", '  <div class="range-bar" id="rangeBar" role="toolbar" aria-label="Chart range" hidden></div>', (b) => {
    const k = once("<!-- FORK-VENUES:PAGEOPEN:START -->");
    html = html.slice(0, k) + b + "\n\n  " + html.slice(k);
  }),
  RANGE: region("RANGE", read("range-bar.js"), (b) => {
    const k = once("// PIL voting follows the shared chart range");
    html = html.slice(0, k) + b + "\n\n" + html.slice(k);
  }, true),
};
fs.writeFileSync(target, html);
console.log(`${path.basename(target)}: ${Object.entries(res).map(([k, v]) => k + " " + v).join(", ")}; ${(html.length / 1024).toFixed(0)} KB`);
