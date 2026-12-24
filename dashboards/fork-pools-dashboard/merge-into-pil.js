// Turns the PIL dashboard (../liquity-pil-voting/dashboard.html) into pages with header tabs:
//   "PIL voting" (live card, BOLD distributed, Liquidity Initiatives: left as they are), "BOLD venues" (#venues, the
//   PIL dashboard's own page, spliced by ../liquity-pil-voting/splice-venues.js), "BOLD Strategies" (#strategies, the
//   PIL dashboard's own page, spliced by ../liquity-pil-voting/splice-strategies.js),
//   "Friendly fork venues" (this project's section, address #forks) and "Methodology" (#methodology, the
//   PIL dashboard's own page, spliced by ../liquity-pil-voting/splice-methodology.js; both technical notes sit in it).
// Run after build.js; running it again replaces its own regions, nothing else in the file is touched.
// Marked regions (<!-- FORK-VENUES:<NAME>:START/END -->):
//   CSS      - tab styles, before the first </style>;
//   TABS     - the five tabs, at the start of the topbar (the theme button stays on the right);
//   PAGEOPEN - opens the "PIL voting" page container, before the first PIL section;
//   SECTION  - closes it, then the "Friendly fork venues" page (hidden unless #forks), before <footer>;
//   FOOTER   - the fork technical notes, after the PIL notes' own <div id="footer"> (on the Methodology page);
//   SCRIPT   - the tab switcher, then FORK_DATA + this section's code, as <script>s after the PIL dashboard's.
// The section code uses the PIL dashboard's shared components and keeps its own names in a block, so the PIL
// code and splice-live-data.js's markers (const DATA / POOLS_DATA / LI_DATA, function assert) stay as they are.
// A copy of the file before each run is kept as dashboard.html.before-fork-merge.bak.
//
// Run: node merge-into-pil.js [path/to/dashboard.html]

const fs = require("fs");
const path = require("path");

const target = process.argv[2] || path.join(__dirname, "..", "liquity-pil-voting", "dashboard.html");
let html = fs.readFileSync(target, "utf8");
fs.writeFileSync(target + ".before-fork-merge.bak", html);
const section = fs.readFileSync(path.join(__dirname, "dist", "fork-section.html"), "utf8").trim();
const script = fs.readFileSync(path.join(__dirname, "dist", "fork-script.html"), "utf8").trim();

function region(name, content, insert) {
  const start = `<!-- FORK-VENUES:${name}:START -->`, end = `<!-- FORK-VENUES:${name}:END -->`;
  const block = start + "\n" + content + "\n" + end;
  const i = html.indexOf(start), j = html.indexOf(end);
  if (i >= 0 && j > i) { html = html.slice(0, i) + block + html.slice(j + end.length); return "replaced"; }
  if (i >= 0 || j >= 0) throw new Error(`${name}: only one of its two markers found`);
  html = insert(block);
  return "inserted";
}
const once = (needle) => {
  const n = html.split(needle).length - 1;
  if (n !== 1) throw new Error(`expected exactly one "${needle}", found ${n}`);
  return html.indexOf(needle);
};
const before = (needle, block, indent = "") => { const k = once(needle); return html.slice(0, k) + indent + block + "\n" + html.slice(k); };
const after = (needle, block, indent = "") => { const k = once(needle) + needle.length; return html.slice(0, k) + "\n" + indent + block + html.slice(k); };

const CSS = `  /* page tabs (PIL voting / Friendly fork venues) */
  .fork-marker-guard {} /* the region marker (an HTML comment inside <style>) makes CSS drop the next rule */
  /* fork venues: one table per venue type, spaced like the BOLD venues tables */
  #forkTable > .pools-subhead:first-child { margin-top: 6px; }
  /* fork date ranges (2026-12-10): type picker + stablecoin filter on one row; the rest is the BOLD venues CSS (VENUES:CSS) */
  .vr-catrow { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
  #forkChart .cc-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
  .topbar { justify-content: space-between; align-items: center; gap: 12px; flex-wrap: nowrap; }
  #themeToggle { flex: none; }
  .page-tabs { display: inline-flex; min-width: 0; max-width: 100%; overflow-x: auto; gap: 3px; padding: 3px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 11px; }
  /* narrow screens (2026-12-17): the tabs shrink and scroll beside the theme button instead of pushing it to its own
     row, and their right edge fades while more tabs lie beyond it */
  @media (max-width: 700px) { .page-tabs { padding-right: 28px; -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); } }
  .page-tab {
    height: 32px; padding: 0 14px; border: 1px solid transparent; border-radius: 8px; background: none; cursor: pointer;
    color: var(--ink-muted); font-size: 13.5px; white-space: nowrap; transition: background .12s ease, color .12s ease;
  }
  .page-tab:hover { color: var(--ink); }
  .page-tab[aria-selected="true"] { background: var(--surface); border-color: var(--accent); color: var(--accent); font-weight: 600; }
  @media (max-width: 420px) { .page-tab { padding: 0 10px; font-size: 13px; } }`;
const TABS = `    <nav class="page-tabs" role="tablist" aria-label="Pages">
      <button class="page-tab" type="button" role="tab" id="tabPil" data-page="pil" aria-controls="pagePil" aria-selected="true">PIL voting</button>
      <button class="page-tab" type="button" role="tab" id="tabVenues" data-page="venues" aria-controls="pageVenues" aria-selected="false">BOLD venues</button>
      <button class="page-tab" type="button" role="tab" id="tabStrategies" data-page="strategies" aria-controls="pageStrategies" aria-selected="false">BOLD Strategies</button>
      <button class="page-tab" type="button" role="tab" id="tabForks" data-page="forks" aria-controls="pageForks" aria-selected="false">Friendly fork venues</button>
      <button class="page-tab" type="button" role="tab" id="tabMethod" data-page="method" aria-controls="pageMethod" aria-selected="false">Methodology</button>
    </nav>`;
const SWITCHER = `<script>
'use strict';
// Page tabs: "PIL voting" (default), "BOLD venues" (#venues), "BOLD Strategies" (#strategies, 2026-12-16), "Friendly fork venues" (#forks) and "Methodology" (#methodology).
try { (function pageTabs() {
  const tabs = [...document.querySelectorAll('.page-tab')];
  const pages = { pil: document.getElementById('pagePil'), venues: document.getElementById('pageVenues'), strategies: document.getElementById('pageStrategies'), forks: document.getElementById('pageForks'), method: document.getElementById('pageMethod') };
  const hashOf = { pil: '', venues: '#venues', strategies: '#strategies', forks: '#forks', method: '#methodology' };
  const keyFromHash = () => Object.keys(hashOf).find((k) => hashOf[k] && hashOf[k] === location.hash) || 'pil';
  // fromClick: 'push' (a tab clicked: Back returns to the previous tab, 2026-12-17), 'replace' (arrow keys), false (hash/back)
  function show(key, fromClick) {
    tabs.forEach((t) => { const on = t.dataset.page === key; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    Object.keys(pages).forEach((k) => { if (pages[k]) pages[k].hidden = k !== key; });
    // phones: bring the open tab into the scrolling strip (scrollLeft, so the page itself does not move)
    const on = tabs.find((t) => t.dataset.page === key), strip = on && on.parentElement;
    if (strip) { const a = on.getBoundingClientRect(), b = strip.getBoundingClientRect(); strip.scrollLeft += a.left - b.left - (b.width - a.width) / 2; }
    if (typeof RangeBar !== 'undefined') RangeBar.setPage(key); // the shared chart range shows on the tabs that use it
    if (fromClick) {
      const hash = hashOf[key];
      const url = location.pathname + location.search + hash;
      try { if (fromClick === 'push' && location.hash !== hash) history.pushState(null, '', url); else history.replaceState(null, '', url); } catch (e) { if (hash) location.hash = hash.slice(1); }
      window.scrollTo(0, 0);
    }
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t.dataset.page, 'push'));
    t.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      const next = tabs[(i + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus(); show(next.dataset.page, 'replace');
    });
  });
  window.addEventListener('hashchange', () => show(keyFromHash(), false));
  window.addEventListener('popstate', () => show(keyFromHash(), false));
  show(keyFromHash(), false);
})(); } catch (err) { console.error('page tabs failed:', err); }
</script>`;

const results = {
  CSS: region("CSS", CSS, (b) => { const k = html.indexOf("</style>"); if (k < 0) throw new Error("no </style>"); return html.slice(0, k) + b + "\n" + html.slice(k); }),
  TABS: region("TABS", TABS, (b) => after('<div class="topbar">', b, "    ")),
  PAGEOPEN: region("PAGEOPEN", '  <div class="page" id="pagePil" role="tabpanel" aria-labelledby="tabPil">',
    (b) => before('<section class="page-section" id="section-evolution">', b + "\n  ")),
  SECTION: region("SECTION", '  </div>\n\n  <div class="page" id="pageForks" role="tabpanel" aria-labelledby="tabForks" hidden>\n  ' + section + "\n  </div>",
    (b) => { const k = once("\n  <footer>"); return html.slice(0, k) + "\n\n  " + b + "\n" + html.slice(k); }),
  FOOTER: region("FOOTER", '      <div class="footer-body" id="forkFooter"></div>', (b) => after('<div class="footer-body" id="footer"></div>', b, "      ")),
  SCRIPT: region("SCRIPT", SWITCHER + "\n" + script, (b) => {
    const k = html.lastIndexOf("</script>");
    if (k < 0) throw new Error("no </script> found");
    return html.slice(0, k + 9) + "\n" + b + html.slice(k + 9);
  }),
};
fs.writeFileSync(target, html);
console.log(`${path.basename(target)}: ${Object.entries(results).map(([k, v]) => k + " " + v).join(", ")}; ${(html.length / 1024).toFixed(0)} KB`);
