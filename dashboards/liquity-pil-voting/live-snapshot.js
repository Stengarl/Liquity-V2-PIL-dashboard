// Writes live.json: the "Live" card's data for the claude.ai artifact. That page cannot reach an RPC (the
// artifact's content security policy blocks every outside request), so it reads this file, published beside
// index.html, instead; the GitHub Pages copy reads the chain itself every 30 s and never needs it.
// Same reader as the page (live-core.js): one Multicall3 call at the latest block (~1 s), then the epoch's swap logs (~30 s).
// Usage: node live-snapshot.js [--out=<path>]     (default: live.json next to this script)
const fs = require('fs');
const path = require('path');
const { readLive, scanTrades, readPastDays, readStrategies } = require('./live-core.js');

const outArg = process.argv.find((a) => a.startsWith('--out='));
const out = outArg ? path.resolve(outArg.slice(6)) : path.join(__dirname, 'live.json');
const gov = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'pil-voting-data.json'), 'utf8'));
const roster = gov.initiatives.map((i) => i.address);
// live readings start with the refresh's own UTC day, as on the page (renderLive in dashboard.html)
const since = Math.floor(Date.parse(gov.generatedAt) / 86400000) * 86400;

(async () => {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const s = await readLive(roster, { startAt: attempt, timeoutMs: 20000 });
      s.source = 'snapshot';
      // Volume and fees per day since the refresh (swap logs, a few seconds); a failure here keeps
      // the rest of the snapshot, the card then shows the refresh figures only.
      try {
        const { trades } = await scanTrades(null, { epoch: s.epoch, epochStart: s.epochStart, since });
        s.trades = trades;
        if (trades.errors.length) console.warn('trades: ' + trades.errors.join(' | '));
      } catch (err) { console.warn('trades FAILED: ' + err.message); }
      // TVL and BOLD at the end of each day since the refresh
      try {
        s.past = await readPastDays(null, { since });
        if (s.past.errors.length) console.warn('past days: ' + s.past.errors.join(' | '));
      } catch (err) { console.warn('past days FAILED: ' + err.message); }
      // Rates of every candidate strategy (forks included), for the BOLD Strategies tab's own selection
      try {
        s.strategies = await readStrategies(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fork-pools-dashboard', 'data', 'strategy-base.json'), 'utf8')));
        if (s.strategies.errors.length) console.warn('strategies: ' + s.strategies.errors.join(' | '));
      } catch (err) { console.warn('strategies FAILED: ' + err.message); }
      fs.writeFileSync(out, JSON.stringify(s));
      const q = s.initiatives.filter((i) => i.qualifies).length;
      console.log(`live.json: epoch ${s.epoch}, block ${s.block} (${new Date(s.blockTs * 1000).toISOString()}), ` +
        `PIL so far ${s.pil.accrued.toFixed(0)} BOLD, ${q}/${s.initiatives.length} qualifying, ` +
        `${Object.keys(s.tvl).length} venue TVLs, ${s.trades ? Object.keys(s.trades.venues).length : 0} venue volumes, via ${s.rpc} -> ${out}`);
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
  console.error('live-snapshot FAILED: ' + (lastErr && lastErr.message));
  process.exit(1);
})();
