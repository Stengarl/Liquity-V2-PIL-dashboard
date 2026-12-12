// Epoch-boundary blocks per chain, cached in data/epoch-blocks-<chain>.json (a past boundary never moves, so
// only new epochs are searched on a refresh). Also turns a block number into an approximate timestamp
// by interpolating between the two boundaries around it (used to pick a daily price for a swap).
const fs = require("fs");
const path = require("path");
const L = require("./lib");


async function epochBlocks(chain, fromEpoch, nowTs) {
  const FILE = path.join(L.OUT_DIR, `${L.DAILY ? "day" : "epoch"}-blocks-${chain}.json`); // one file per chain: fetchers for different chains run in parallel
  const cache = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
  cache[chain] = cache[chain] || {};
  const toEpoch = L.epochOf(nowTs);
  const out = {}; // epoch -> first block of that epoch (block at start ts + 1)
  for (let e = fromEpoch; e <= toEpoch; e++) {
    const ts = L.epochStart(e);
    if (cache[chain][e] == null) cache[chain][e] = (await L.blockAt(chain, ts - 1)) + 1; // first block with ts >= epoch start
    out[e] = cache[chain][e];
  }
  fs.writeFileSync(FILE, JSON.stringify(cache, null, 1));
  const head = await L.blockNumber(chain);
  const headTs = await L.blockTs(chain, head);
  return {
    first: out, head, headTs, toEpoch,
    lastBlockOf: (e) => (e < toEpoch ? out[e + 1] - 1 : head),
    epochOfBlock(b) { let e = toEpoch; while (e > fromEpoch && out[e] > b) e--; return e; },
    tsOfBlock(b) {
      const e = this.epochOfBlock(b);
      const b0 = out[e], t0 = L.epochStart(e);
      const b1 = e < toEpoch ? out[e + 1] : head, t1 = e < toEpoch ? L.epochEnd(e) : headTs;
      return b1 > b0 ? t0 + ((b - b0) / (b1 - b0)) * (t1 - t0) : t0;
    },
  };
}

module.exports = { epochBlocks };
