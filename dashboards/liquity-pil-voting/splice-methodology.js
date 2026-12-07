// Splices the Methodology page (methodology/page.css, page.html, page.js) into dashboard.html, as three marked
// regions (<!-- METHOD:<NAME>:START/END -->). Running it again replaces its own regions, nothing else.
//   CSS    - before the fork tabs' CSS region (inside the main <style>);
//   PAGE   - the #methodology page; the first run replaces the old <footer> "Methodology" block. It holds the
//            technical notes (#footer, filled by the PIL code, and the FORK-VENUES:FOOTER region, by merge-into-pil.js);
//   SCRIPT - fills the page's data figures, before the fork script region.
// The tab itself and the page switcher live in ../fork-pools-dashboard/merge-into-pil.js (TABS / SCRIPT regions).
// Run: node splice-methodology.js [path/to/dashboard.html]
const fs = require("fs");
const path = require("path");
const target = process.argv[2] || path.join(__dirname, "dashboard.html");
const dir = path.join(__dirname, "methodology");
let html = fs.readFileSync(target, "utf8");
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\s+$/, "");

function once(needle) {
  const n = html.split(needle).length - 1;
  if (n !== 1) throw new Error(`expected exactly one "${needle.slice(0, 60)}", found ${n}`);
  return html.indexOf(needle);
}
function region(name, content, insert) {
  const start = `<!-- METHOD:${name}:START -->`, end = `<!-- METHOD:${name}:END -->`;
  const block = start + "\n" + content + "\n" + end;
  const i = html.indexOf(start), j = html.indexOf(end);
  if (i >= 0 && j > i) { html = html.slice(0, i) + block + html.slice(j + end.length); return "replaced"; }
  if (i >= 0 || j >= 0) throw new Error(`${name}: only one of its two markers found`);
  insert(block);
  return "inserted";
}
const res = {
  CSS: region("CSS", read("page.css"), (b) => { const k = once("<!-- FORK-VENUES:CSS:START -->"); html = html.slice(0, k) + b + "\n" + html.slice(k); }),
  PAGE: region("PAGE", read("page.html"), (b) => {
    const k = once("\n  <footer>"), e = html.indexOf("</footer>", k) + "</footer>".length;
    const old = html.slice(k, e);
    if (!old.includes('id="footer"') || !old.includes("FORK-VENUES:FOOTER:START")) throw new Error("unexpected <footer> block");
    html = html.slice(0, k) + "\n" + b + html.slice(e);
  }),
  SCRIPT: region("SCRIPT", read("page.js"), (b) => { const k = once("<!-- FORK-VENUES:SCRIPT:START -->"); html = html.slice(0, k) + b + "\n" + html.slice(k); }),
};
fs.writeFileSync(target, html);
console.log(`${path.basename(target)}: ${Object.entries(res).map(([k, v]) => k + " " + v).join(", ")}; ${(html.length / 1024).toFixed(0)} KB`);
