// Shared helpers for the fork-pools dashboard: one RPC client per chain (with retries), chunked
// eth_getLogs, block-at-timestamp search, Liquity-epoch calendar and DefiLlama price series.
//
// Epochs are Liquity V2 governance epochs (7 days, Thursday 00:00 UTC; epoch 1 started 2025-05-08)
// so this table lines up with the PIL dashboard's BOLD pools if the two are merged later.

const fs = require("fs");
const path = require("path");

const { RPC } = require("../../../shared/chains");
const CHAINS = {
  ethereum: { rpc: RPC.ethereum.slice(0, 1), logSpan: 50000, blockTime: 12.0, llama: "ethereum" },
  // HyperEVM: drpc serves archive eth_call but no eth_getLogs on its free plan; the three public RPCs below
  // serve eth_getLogs over 1,000 blocks (= 1,000 s) at most, so logs are spread across all of them. Their
  // "invalid block range" means too many results (busy weeks of 2025): getLogs halves the range.
  hyperevm: { rpc: ["https://hyperliquid.drpc.org"], logRpc: ["https://rpc.hypurrscan.io", "https://hyperliquid-json-rpc.stakely.io", "https://rpc.hyperliquid.xyz/evm"], smallLogRpc: "https://hyperliquid.drpc.org", logSpan: 1000, blockTime: 1.0, llama: "hyperliquid" },
  flare: { rpc: RPC.flare.slice(1), logSpan: 10000, blockTime: 1.8, llama: "flare" },
  base: { rpc: RPC.base.slice(0, 1), logSpan: 1000, blockTime: 2.0, llama: "base" },
};

const EPOCH1_START = 1746662400; // 2025-05-08 00:00 UTC (Liquity governance epoch 1)
// FORK_PERIOD=day (2026-12-10, refresh-all.js's daily pass): periods of one UTC day instead of 7-day epochs, same
// reads, outputs in data/daily/ (day d sits in epoch ceil(d / 7)). An environment variable, not --daily: the BOLD
// page's fetch-pools-liquity-sp.js loads this file too and has its own --daily.
const DAILY = process.env.FORK_PERIOD === "day";
const EPOCH_LEN = DAILY ? 86400 : 604800;
const epochStart = (e) => EPOCH1_START + (e - 1) * EPOCH_LEN;
const epochEnd = (e) => epochStart(e + 1);
const epochOf = (ts) => Math.floor((ts - EPOCH1_START) / EPOCH_LEN) + 1;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_CODES = new Set([-32005, -32016, -32011, -32603, -32000, 429, 35]);

let rpcId = 0;
async function rpc(chain, method, params, attempt = 0, urlsOverride = null, offset = 0) {
  const urls = urlsOverride || CHAINS[chain].rpc;
  const url = urls[(attempt + offset) % urls.length];
  try {
    const res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
      signal: AbortSignal.timeout(45000),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { throw Object.assign(new Error(`HTTP ${res.status} ${text.slice(0, 120)}`), { retry: true }); }
    if (json.error) {
      const msg = JSON.stringify(json.error);
      // "too many results" style errors must reach the caller (it halves the range); rate limits retry here
      if (/range|too many|exceed|limit.*result|response size/i.test(msg) && !/rate|request limit|timeout/i.test(msg)) throw Object.assign(new Error(msg), { tooBig: true });
      throw Object.assign(new Error(msg), { retry: RETRY_CODES.has(json.error.code) || /rate|timeout|upstream|busy/i.test(msg) });
    }
    return json.result;
  } catch (err) {
    if (err.tooBig) throw err;
    // A revert is the contract's answer, not a network hiccup: retrying it 8 times cost ~29 s of sleeps per call
    // (fetch-curve's dynamic_fee() probe on pools without it: 2 min per run). Fail at once, same message format.
    if (/revert/i.test(err.message)) throw new Error(`${chain} ${method} failed: ${err.message}`);
    if (attempt < (urlsOverride ? 14 : 8)) { await sleep(Math.min(8000, 800 * (attempt + 1))); return rpc(chain, method, params, attempt + 1, urlsOverride, offset); }
    throw new Error(`${chain} ${method} failed: ${err.message}`);
  }
}

const ethCall = (chain, to, data, block = "latest") => rpc(chain, "eth_call", [{ to, data }, typeof block === "number" ? "0x" + block.toString(16) : block]);
const blockNumber = async (chain) => parseInt(await rpc(chain, "eth_blockNumber", []), 16);
const blockTs = async (chain, n) => parseInt((await rpc(chain, "eth_getBlockByNumber", ["0x" + n.toString(16), false])).timestamp, 16);

// Last block with timestamp <= ts (binary search after a linear guess).
const blockCache = {};
const headCache = {};
async function blockAt(chain, ts) {
  const key = chain + ":" + ts;
  if (blockCache[key]) return blockCache[key];
  if (!headCache[chain]) { const h = await blockNumber(chain); headCache[chain] = { b: h, t: await blockTs(chain, h) }; }
  const { b: head, t: headTs } = headCache[chain];
  if (ts >= headTs) return (blockCache[key] = head);
  // interpolation search: keep a bracket [lo, hi] with ts(lo) <= ts < ts(hi), probe where the local slope points
  let lo = 1, loTs = 0, hi = head, hiTs = headTs;
  let guess = Math.max(1, Math.round(head - (headTs - ts) / CHAINS[chain].blockTime));
  for (let i = 0; i < 60 && hi - lo > 1; i++) {
    guess = Math.min(hi - 1, Math.max(lo + 1, guess));
    const t = await blockTs(chain, guess);
    if (t <= ts) { lo = guess; loTs = t; } else { hi = guess; hiTs = t; }
    if (hi - lo <= 1) break;
    const est = loTs ? lo + Math.round(((ts - loTs) / Math.max(1, hiTs - loTs)) * (hi - lo)) : Math.round(hi - (hiTs - ts) / CHAINS[chain].blockTime);
    // bias the probe slightly toward each side so the bracket keeps shrinking even on uneven block times
    guess = est === lo ? lo + 1 : est >= hi ? hi - 1 : (t <= ts ? est + 2 : est - 2);
    if (i > 12) guess = Math.floor((lo + hi) / 2); // fall back to bisection if interpolation stalls
  }
  return (blockCache[key] = lo);
}

// Chunked getLogs over [from, to]; halves the span on "too many results"; runs `conc` chunks at once.
async function getLogs(chain, filter, from, to, { conc = 4, onProgress } = {}) {
  const span = CHAINS[chain].logSpan;
  const ranges = [];
  for (let a = from; a <= to; a += span) ranges.push([a, Math.min(to, a + span - 1)]);
  const out = [];
  let done = 0;
  const urls = CHAINS[chain].logRpc || null;
  async function one([a, b]) {
    const params = [{ ...filter, fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }];
    try {
      let r;
      try { r = await rpc(chain, "eth_getLogs", params, 0, urls, Math.floor(a / span)); }
      catch (err) {
        // "invalid block range" also comes from HyperEVM nodes that miss a block of the range: ask every other
        // RPC for the same range before treating it as too many results
        if (!(err.tooBig && /invalid block range/i.test(err.message) && urls)) throw err;
        for (const u of urls.slice(0, 2)) { if (r) break; try { r = await rpc(chain, "eth_getLogs", params, 12, [u]); } catch (e2) { /* next RPC */ } }
        // last resort: drpc serves eth_getLogs over 100 blocks at most, from a complete archive
        if (!r && CHAINS[chain].smallLogRpc) {
          r = [];
          for (let x = a; x <= b; x += 100) {
            const p2 = [{ ...filter, fromBlock: "0x" + x.toString(16), toBlock: "0x" + Math.min(b, x + 99).toString(16) }];
            r.push(...(await rpc(chain, "eth_getLogs", p2, 0, [CHAINS[chain].smallLogRpc])));
          }
        }
        if (!r) throw err;
      }
      out.push(...r);
    } catch (err) {
      if (err.tooBig && b > a) { const m = Math.floor((a + b) / 2); await one([a, m]); await one([m + 1, b]); }
      else throw new Error(`${err.message} [range ${a}-${b}]`);
    }
  }
  let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < ranges.length) { const r = ranges[i++]; await one(r); done++; if (onProgress && done % 200 === 0) onProgress(done, ranges.length); }
  }));
  out.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
  return out;
}

// ABI word helpers
const word = (data, i) => data.slice(2 + i * 64, 2 + (i + 1) * 64);
const uint = (data, i) => BigInt("0x" + word(data, i));
const int = (data, i) => { const v = uint(data, i); return v >= 1n << 255n ? v - (1n << 256n) : v; };
const addrTopic = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const pad = (v) => BigInt(v).toString(16).padStart(64, "0");
const toNum = (big, dec) => Number(big) / 10 ** dec;
const balanceOf = async (chain, token, holder, block) => BigInt(await ethCall(chain, token, "0x70a08231" + pad(BigInt(holder)), block));

// DefiLlama coin prices: daily series per coin key ("chain:addr" or "coingecko:id"). Returns ts -> price lookup.
async function priceSeries(coinKey, fromTs, toTs) {
  const pts = [];
  // 60-day chunks: longer spans sometimes come back truncated (a 313-day request returned only its last 64 days)
  for (let start = fromTs - 86400; start < toTs + 86400; start += 86400 * 60) {
    const span = Math.min(60, Math.ceil((toTs + 86400 - start) / 86400) + 1);
    const url = `https://coins.llama.fi/chart/${coinKey}?start=${start}&span=${span}&period=1d&searchWidth=43200`;
    for (let k = 0; k < 4; k++) {
      try {
        const j = await (await fetch(url, { signal: AbortSignal.timeout(30000) })).json();
        const c = Object.values(j.coins || {})[0];
        if (c) pts.push(...c.prices);
        break;
      } catch (e) { await sleep(1500); }
    }
  }
  pts.sort((a, b) => a.timestamp - b.timestamp);
  for (let i = pts.length - 1; i > 0; i--) if (pts[i].timestamp === pts[i - 1].timestamp) pts.splice(i, 1);
  const gaps = pts.slice(1).filter((p, i) => p.timestamp - pts[i].timestamp > 3 * 86400).length;
  if (pts.length && (pts[0].timestamp > fromTs + 3 * 86400 || gaps)) console.warn(`  [price] ${coinKey}: first point ${new Date(pts[0].timestamp * 1000).toISOString().slice(0, 10)}, ${gaps} gap(s) > 3 days`);
  return {
    points: pts,
    at(ts) { // nearest point at or before ts, else first after
      if (!pts.length) return null;
      let lo = 0, hi = pts.length - 1;
      if (ts < pts[0].timestamp) return pts[0].price;
      while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (pts[m].timestamp <= ts) lo = m; else hi = m - 1; }
      return pts[lo].price;
    },
  };
}

const DATA_DIR = path.join(__dirname, "..", "data");
const OUT_DIR = DAILY ? path.join(DATA_DIR, "daily") : DATA_DIR; // pools-*.json and epoch-block caches; raw log caches stay in data/raw
if (DAILY) fs.mkdirSync(OUT_DIR, { recursive: true });
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8"));
const writeJson = (f, obj) => fs.writeFileSync(path.join(OUT_DIR, f), JSON.stringify(obj, null, 1));

module.exports = { DAILY, OUT_DIR, CHAINS, EPOCH1_START, EPOCH_LEN, epochStart, epochEnd, epochOf, sleep, rpc, ethCall, blockNumber, blockTs, blockAt, getLogs, word, uint, int, addrTopic, pad, toNum, balanceOf, priceSeries, readJson, writeJson, DATA_DIR };
