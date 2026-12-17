// Transparent JSON-RPC cache for every fetcher, loaded with `node --require shared/rpc-cache.js script.js`
// (shared/steps.js sets it through NODE_OPTIONS, so scripts started by refresh.js - and their children - all use it).
//
// Why it is safe: a call pinned to an explicit past block (eth_call/eth_getBalance/eth_getCode/eth_getStorageAt at
// block N, eth_getLogs with fromBlock..toBlock, eth_getBlockByNumber N) returns the same answer forever once N is
// final. Such answers are kept in .rpc-cache/rpc.sqlite (compressed) and served on the next run, so a refresh only
// asks the RPCs for blocks it has never seen. Calls on "latest"/"pending", errors and empty block answers never enter
// the cache. "Final" = at least CONFIRMATIONS[chainId] blocks under the head that same RPC URL reported.
//
// Nothing in the fetchers changes: global fetch() is wrapped, and only POST bodies that are JSON-RPC are looked at.
//   RPC_CACHE=off        disables it for one run
//   node shared/rpc-cache.js --stats | --clear [chainId]
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const DB_FILE = path.join(__dirname, "..", ".rpc-cache", "rpc.sqlite");
// ~10-20 min of blocks per chain: far beyond any reorg, and beyond a load-balanced node lagging behind its peers.
const CONFIRMATIONS = { 1: 64, 10: 600, 8453: 600, 14: 400, 999: 1200, 42161: 4000 };
const DEFAULT_CONFIRMATIONS = 600;
const BLOCK_PARAM = { eth_call: 1, eth_getBalance: 1, eth_getCode: 1, eth_getStorageAt: 2, eth_getBlockByNumber: 0 };

let db;
function open() {
  if (db) return db;
  require("fs").mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const emit = process.emitWarning; // node:sqlite prints an ExperimentalWarning on load: keep the logs clean
  process.emitWarning = () => {};
  const { DatabaseSync } = require("node:sqlite");
  process.emitWarning = emit;
  db = new DatabaseSync(DB_FILE);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=60000; PRAGMA synchronous=NORMAL;" +
    "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, chain INTEGER, block INTEGER, v BLOB);" +
    "CREATE TABLE IF NOT EXISTS urls (url TEXT PRIMARY KEY, chain INTEGER);");
  return db;
}

function stats() {
  const d = open();
  return d.prepare("SELECT chain, COUNT(*) n, SUM(LENGTH(v)) bytes FROM kv GROUP BY chain").all();
}

// ---------- the fetch wrapper ----------
function install() {
  if (process.env.RPC_CACHE === "off" || globalThis.__rpcCacheInstalled) return;
  globalThis.__rpcCacheInstalled = true;
  const realFetch = globalThis.fetch;
  const count = { hit: 0, miss: 0, stored: 0 };
  const chainOfUrl = new Map(), headOfUrl = new Map();
  let get, put, putUrl;
  const prep = () => {
    if (get) return;
    const d = open();
    get = d.prepare("SELECT v FROM kv WHERE k = ?");
    put = d.prepare("INSERT OR IGNORE INTO kv (k, chain, block, v) VALUES (?, ?, ?, ?)");
    putUrl = d.prepare("INSERT OR REPLACE INTO urls (url, chain) VALUES (?, ?)");
    for (const r of d.prepare("SELECT url, chain FROM urls").all()) chainOfUrl.set(r.url, r.chain);
  };

  async function raw(url, method, params = []) {
    const r = await realFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  }
  // URLs are stored hashed: a private RPC URL carries its API key, and the cache travels (GitHub Actions cache).
  const urlKey = (url) => "sha1:" + crypto.createHash("sha1").update(url).digest("hex");
  async function chainOf(url) {
    const u = urlKey(url);
    if (!chainOfUrl.has(u)) {
      const id = parseInt(await raw(url, "eth_chainId"), 16);
      chainOfUrl.set(u, id);
      putUrl.run(u, id);
    }
    return chainOfUrl.get(u);
  }
  async function safeHead(url, chain) {
    const h = headOfUrl.get(url);
    if (h && Date.now() - h.at < 120000) return h.safe;
    const head = parseInt(await raw(url, "eth_blockNumber"), 16);
    const safe = head - (CONFIRMATIONS[chain] ?? DEFAULT_CONFIRMATIONS);
    headOfUrl.set(url, { at: Date.now(), safe });
    return safe;
  }
  const hexBlock = (x) => (typeof x === "string" && /^0x[0-9a-f]+$/i.test(x) ? parseInt(x, 16) : null);
  // Highest block the request depends on, or null if it cannot be cached.
  function pinnedBlock(req) {
    const p = req.params || [];
    if (req.method === "eth_getLogs") {
      const f = p[0] || {};
      if (f.blockHash) return null;
      const from = hexBlock(f.fromBlock), to = hexBlock(f.toBlock);
      return from != null && to != null ? to : null;
    }
    if (req.method in BLOCK_PARAM) {
      const b = p[BLOCK_PARAM[req.method]];
      return hexBlock(typeof b === "object" && b ? b.blockNumber : b);
    }
    return null;
  }
  const keyOf = (chain, req) => crypto.createHash("sha1").update(chain + "|" + req.method + "|" + JSON.stringify(req.params || [])).digest("hex");
  const storable = (req, res) => res && !res.error && res.result !== undefined && !(req.method === "eth_getBlockByNumber" && res.result == null);

  // Block-explorer log pages (Blockscout/Etherscan style "?module=logs&action=getLogs", 1,000 logs per page): a
  // full page whose last log is over an hour old never changes (callers page on from the last block they got).
  async function explorerLogs(url, init) {
    prep();
    const k = crypto.createHash("sha1").update("GET|" + url).digest("hex");
    const row = get.get(k);
    if (row) { count.hit++; return new Response(zlib.inflateRawSync(row.v), { status: 200, headers: { "content-type": "application/json" } }); }
    count.miss++;
    const res = await realFetch(url, init);
    try {
      const j = await res.clone().json();
      const r = j && j.result;
      const lastTs = Array.isArray(r) && r.length ? parseInt(r[r.length - 1].timeStamp, 16) : 0;
      if (Array.isArray(r) && r.length >= 1000 && lastTs && lastTs < Date.now() / 1000 - 3600) {
        put.run(k, 0, parseInt(r[r.length - 1].blockNumber, 16), zlib.deflateRawSync(JSON.stringify(j)));
        count.stored++;
      }
    } catch {}
    return res;
  }

  // ---------- eth_getLogs range splitter ----------
  // Since 2026-12-17 Tenderly's public gateways cap eth_getLogs without an access key (Ethereum and Base 1,500
  // blocks, Optimism 9,000) and answer "Block range too large: maximum N blocks". Fetchers ask for much wider
  // ranges, so a single eth_getLogs (not a batch) over a capped URL is cut here into ranges the URL accepts; every
  // piece goes through the cache below, paced, with backoff on rate limits, and the logs come back merged.
  // The cap of a URL is learnt from its first refusal; the known ones are seeded to save that round trip.
  const maxSpanOfUrl = new Map([
    ["https://gateway.tenderly.co/public/mainnet", 1500],
    ["https://gateway.tenderly.co/public/base", 1500],
    ["https://gateway.tenderly.co/public/optimism", 9000],
  ]);
  const SPAN_RE = /maximum (\d+) blocks/i;
  const RATE_RE = /rate limit|-32005|429|too many/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rpcResponse = (id, payload) => new Response(JSON.stringify({ jsonrpc: "2.0", id, ...payload }), { status: 200, headers: { "content-type": "application/json" } });

  async function splitGetLogs(url, req, span) {
    const f = req.params[0];
    const resolve = async (b) => (b === "latest" || b === "safe" || b === "finalized" || b == null ? parseInt(await raw(url, "eth_blockNumber"), 16) : b === "earliest" ? 0 : hexBlock(b));
    const from = await resolve(f.fromBlock), to = await resolve(f.toBlock);
    if (from == null || to == null) return null;
    const logs = [];
    for (let s = from; s <= to; s += span) {
      const e = Math.min(s + span - 1, to);
      const sub = { jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{ ...f, fromBlock: "0x" + s.toString(16), toBlock: "0x" + e.toString(16) }] };
      let j, lastErr;
      for (let attempt = 0; attempt < 30; attempt++) {
        try {
          const r = await cachedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub) });
          const text = await r.text();
          j = JSON.parse(text);
          if (j.error) throw new Error(JSON.stringify(j.error));
          if (!Array.isArray(j.result)) throw new Error("no result");
          break;
        } catch (err) {
          j = null; lastErr = err;
          if (!RATE_RE.test(String(err.message)) && !/Unexpected token|JSON/.test(String(err.message))) return rpcResponse(req.id, { error: { code: -32000, message: `split eth_getLogs ${s}-${e}: ${err.message}` } });
          await sleep(Math.min(15000, 1000 * (attempt + 1)));
        }
      }
      if (!j) return rpcResponse(req.id, { error: { code: -32005, message: `split eth_getLogs ${s}-${e} still rate-limited: ${lastErr && lastErr.message}` } });
      logs.push(...j.result);
      if (!globalThis.__rpcCacheLastHit) await sleep(250);
    }
    return rpcResponse(req.id, { result: logs });
  }

  globalThis.fetch = async function (input, init) {
    let body, url;
    try {
      url = typeof input === "string" ? input : input && input.url;
      if (init && typeof init.body === "string" && (init.method || "GET").toUpperCase() === "POST") body = JSON.parse(init.body);
    } catch { body = null; }
    if (!body || Array.isArray(body) || body.method !== "eth_getLogs" || !Array.isArray(body.params) || !body.params[0] || body.params[0].blockHash)
      return cachedFetch(input, init);
    const span = maxSpanOfUrl.get(url);
    if (span) {
      const f = body.params[0];
      const from = hexBlock(f.fromBlock), to = hexBlock(f.toBlock);
      if (from == null || to == null || to - from + 1 > span) {
        try { const r = await splitGetLogs(url, body, span); if (r) return r; } catch {}
      }
      return cachedFetch(input, init);
    }
    const res = await cachedFetch(input, init);
    try {
      const j = await res.clone().json();
      const m = j && j.error && SPAN_RE.exec(JSON.stringify(j.error));
      if (m) {
        maxSpanOfUrl.set(url, Number(m[1]));
        const r = await splitGetLogs(url, body, Number(m[1]));
        if (r) return r;
      }
    } catch {}
    return res;
  };

  async function cachedFetch(input, init) {
    let body, url;
    try {
      url = typeof input === "string" ? input : input && input.url;
      if (typeof url === "string" && /[?&]module=logs&action=getLogs/.test(url) && (!init || !init.method || init.method.toUpperCase() === "GET")) return explorerLogs(url, init);
      if (!init || !init.body || typeof init.body !== "string" || (init.method || "GET").toUpperCase() !== "POST") return realFetch(input, init);
      body = JSON.parse(init.body);
    } catch { return realFetch(input, init); }
    const reqs = Array.isArray(body) ? body : [body];
    if (!reqs.length || !reqs.every((r) => r && r.jsonrpc && r.method)) return realFetch(input, init);
    const pins = reqs.map(pinnedBlock);
    if (pins.every((b) => b == null)) return realFetch(input, init);

    let chain, safe;
    try { prep(); chain = await chainOf(url); safe = await safeHead(url, chain); } catch { return realFetch(input, init); }
    const keys = reqs.map((r, i) => (pins[i] != null && pins[i] <= safe ? keyOf(chain, r) : null));

    // all answers known: answer locally
    const hits = keys.map((k) => { if (!k) return undefined; const row = get.get(k); return row ? JSON.parse(zlib.inflateRawSync(row.v).toString()) : undefined; });
    if (hits.every((h) => h !== undefined)) {
      count.hit += reqs.length;
      globalThis.__rpcCacheLastHit = true; // lets callers skip their politeness pause (no RPC was hit)
      const out = reqs.map((r, i) => ({ jsonrpc: "2.0", id: r.id, result: hits[i] }));
      return new Response(JSON.stringify(Array.isArray(body) ? out : out[0]), { status: 200, headers: { "content-type": "application/json" } });
    }
    count.miss += reqs.length;
    globalThis.__rpcCacheLastHit = false;
    const res = await realFetch(input, init);
    try {
      const j = await res.clone().json();
      const arr = Array.isArray(j) ? j : [j];
      const byId = new Map(arr.map((x) => [x && x.id, x]));
      reqs.forEach((r, i) => {
        if (!keys[i]) return;
        const a = Array.isArray(body) ? byId.get(r.id) : arr[0];
        if (storable(r, a)) { put.run(keys[i], chain, pins[i], zlib.deflateRawSync(JSON.stringify(a.result))); count.stored++; }
      });
    } catch {}
    return res;
  };

  process.on("exit", () => {
    if (count.hit + count.miss) process.stderr.write(`[rpc-cache] ${count.hit} served from cache, ${count.miss} sent (${count.stored} stored)\n`);
  });
}

install();
module.exports = { stats, DB_FILE };

if (require.main === module) {
  const a = process.argv[2];
  if (a === "--clear") {
    const chain = process.argv[3];
    const d = open();
    if (chain) d.prepare("DELETE FROM kv WHERE chain = ?").run(Number(chain)); else d.exec("DELETE FROM kv");
    d.exec("VACUUM");
    console.log("cleared" + (chain ? ` chain ${chain}` : ""));
  } else {
    for (const r of stats()) console.log(`chain ${r.chain}: ${r.n} answers, ${(r.bytes / 1e6).toFixed(1)} MB`);
  }
}
