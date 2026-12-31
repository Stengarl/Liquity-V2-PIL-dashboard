// Venue discovery (2026-12-12): finds new BOLD and friendly-fork venues, adds them to the dashboard, and drops the
// auto-added ones that have been dead for a long time. Run by refresh.js before the venue batches.
//
//   node discover-venues.js [--dry]       --dry = report only, data/venue-registry.json left as it is
//
// Sources, both free and keyless:
//   - GeckoTerminal: every DEX pool holding one of the tracked tokens (BOLD on Ethereum and its bridged copies,
//     ysyBOLD, and the five fork stablecoins on their own chains), whatever the DEX.
//   - DefiLlama yields: every non-DEX pool (lending market, CDP, vault...) built on one of those tokens.
// A pool not yet in the dashboard is added when it holds at least MIN_TVL (lib-venue-status.js: $20,000 for BOLD,
// $10,000 for a fork), after two sanity checks against fake TVL (GeckoTerminal showed $250k on empty Balancer
// pools): the tracked token's own balance in the pool must be at least 10 % of the line, read onchain where the
// pool holds its tokens, and otherwise the pool must have traded in the last 30 days.
// Left out on purpose: wrappers of venues already counted (Convex, Stake DAO, Beefy, Yearn...), the Stability
// Pools (tracked by their own batches) and anything listed in `known` (venues the hand-written batches cover).
//
// New venues are written to data/venue-registry.json with source "auto" and measured by fetch-pools-auto.js
// (DefiLlama daily TVL and APY, GeckoTerminal daily volume). Retirement of a dead venue is not decided here but
// from the daily TVL at build time (lib-venue-status.js), for every venue, hand-written or auto.

const fs = require("fs");
const path = require("path");
const S = require("./lib-venue-status");
const { RPC } = require("../../shared/chains");

process.chdir(__dirname);
const DRY = process.argv.includes("--dry");
const REG_FILE = "data/venue-registry.json";
const FORK_DIR = path.join(__dirname, "..", "fork-pools-dashboard");

// ---- what to look for ----
const BOLD_L2 = "0x03569cc076654f82679c4ba2124d64774781b01d"; // BOLD bridged to OP / Base / Arbitrum (same address)
const NETS = {
  // GeckoTerminal network id -> our chain name, DefiLlama chain name, RPC (for the balance check), app slug
  eth: { chain: "ethereum", llama: "Ethereum", rpc: RPC.ethereum, label: "" },
  optimism: { chain: "optimism", llama: "OP Mainnet", rpc: RPC.optimism, label: "Optimism" },
  base: { chain: "base", llama: "Base", rpc: RPC.base, label: "Base" },
  arbitrum: { chain: "arbitrum", llama: "Arbitrum", rpc: ["https://arbitrum-one-rpc.publicnode.com"], label: "Arbitrum" },
  sonic: { chain: "sonic", llama: "Sonic", rpc: ["https://rpc.soniclabs.com"], label: "Sonic" },
  hyperevm: { chain: "hyperevm", llama: "Hyperliquid L1", rpc: RPC.hyperevm, label: "HyperEVM" },
  flare: { chain: "flare", llama: "Flare", rpc: RPC.flare, label: "Flare" },
};
const forkCoins = require(path.join(FORK_DIR, "scripts", "pools-config.js")).COINS;
const NET_OF_CHAIN = Object.fromEntries(Object.entries(NETS).map(([k, v]) => [v.chain, k]));
const TOKENS = [
  { side: "bold", coin: "BOLD", net: "eth", address: "0x6440f144b7e50d6a8439336510312d2f54beb01d" },
  { side: "bold", coin: "BOLD", net: "optimism", address: BOLD_L2 },
  { side: "bold", coin: "BOLD", net: "base", address: BOLD_L2 },
  { side: "bold", coin: "BOLD", net: "arbitrum", address: BOLD_L2 },
  { side: "bold", coin: "BOLD", net: "sonic", address: "0xf05a207442f14e446b0e32b12d2043bfc68cb1c9" },
  { side: "bold", coin: "ysyBOLD", net: "eth", address: "0x23346b04a7f55b8760e5860aa5a77383d63491cd" },
  ...Object.entries(forkCoins).map(([coin, c]) => ({ side: "fork", coin, net: NET_OF_CHAIN[c.chain], address: c.address })),
];

// DefiLlama projects that only wrap a venue already counted, or are Stability Pools (own batches).
const EXCLUDED_PROJECTS = {
  "convex-finance": "wrapper of a Curve pool", "stake-dao-yield": "wrapper of a Curve pool", "stake-dao": "wrapper of a Curve pool",
  beefy: "wrapper of a DEX pool", "yearn-finance": "wrapper (yBOLD: BOLD in the Stability Pools)", aura: "wrapper of a Balancer pool",
  concentrator: "wrapper of a Curve pool", "llama-airforce": "wrapper of a Curve pool", "cian-yield-layer": "wrapper",
  "liquity-v2": "Stability Pool (own batch)", "felix-cdp": "Stability Pool (own batch)", "enosys-loans": "Stability Pool (own batch)",
  "base-dollar": "Stability Pool (own batch)", "jpy-defi": "Stability Pool (own batch)",
};
// Venues the hand-written batches already cover, as DefiLlama lists them (project + symbol on a chain, or a pool id).
const KNOWN_LLAMA = [
  { project: "inverse-finance-firm", symbol: "YSYBOLD", id: "inverse-firm-ysybold" },
  { project: "asymmetry-usdaf", symbol: "YSYBOLD", id: "asymmetry-ysybold-usdaf" },
  { project: "asymmetry-usdaf", symbol: "USDAF", id: "sp (USDaf Stability Pools)" },
  { project: "ipor-fusion", id: "ipor-liquity-eth-carry" },
  { project: "tangent", id: "tangent-curve-bold-usdc" },
  { project: "flexmeow", id: "flexmeow-ysybold-usdc" },
  { project: "flex", symbol: "YSYBOLD", id: "flexmeow-ysybold-usdc" }, // DefiLlama renamed it (seen 2026-12-31)
  { project: "hypurrfi", id: "hypurrfi-feusd" },
];
const VOL_MIN = 0.05; // 30-day volume over TVL, for the pools whose own token balance cannot be read
const LLAMA_DEX_CATEGORIES =new Set(["Dexs", "DEX", "Dexes", "Derivatives"]);
const LENDING_CATEGORIES = new Set(["Lending", "CDP", "Uncollateralized Lending", "NFT Lending", "RWA Lending"]);

// ---- small helpers ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lc = (s) => (s || "").toLowerCase();
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s) => lc(s).replace(/₮/g, "t").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
let lastGt = 0;
async function gt(p) {
  for (let i = 0; i < 8; i++) {
    const wait = lastGt + 2200 - Date.now(); // free API: 30 calls a minute
    if (wait > 0) await sleep(wait);
    lastGt = Date.now();
    let r;
    try { r = await fetch("https://api.geckoterminal.com/api/v2" + p, { headers: { accept: "application/json" } }); } catch (e) { await sleep(5000); continue; }
    if (r.status === 429) { await sleep(20000); continue; }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GeckoTerminal ${p}: HTTP ${r.status}`);
    return r.json();
  }
  throw new Error(`GeckoTerminal ${p}: no answer after 8 tries`);
}
async function getJson(url) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url); if (r.ok) return r.json(); } catch (e) { /* retry */ }
    await sleep(3000 * (i + 1));
  }
  throw new Error("fetch failed: " + url);
}
async function rpcCall(urls, method, params) {
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json();
      if (j.result !== undefined) return j.result;
    } catch (e) { /* next url */ }
  }
  return null;
}
async function balanceOf(net, token, holder) {
  const data = "0x70a08231" + holder.replace(/^0x/, "").padStart(64, "0");
  const dec = await rpcCall(NETS[net].rpc, "eth_call", [{ to: token, data: "0x313ce567" }, "latest"]);
  const bal = await rpcCall(NETS[net].rpc, "eth_call", [{ to: token, data }, "latest"]);
  if (bal == null || dec == null || bal === "0x") return null;
  return Number(BigInt(bal)) / 10 ** Number(BigInt(dec));
}

// ---- what the dashboard already shows ----
function trackedVenues() {
  const addr = new Map(); // address/poolId -> venue id
  for (const f of fs.readdirSync("data").filter((x) => /^pools-.*\.json$/.test(x) && x !== "pools-auto.json")) {
    for (const p of JSON.parse(fs.readFileSync(path.join("data", f), "utf8")).pools) if (p.address) addr.set(lc(p.address), p.id);
  }
  for (const p of require(path.join(FORK_DIR, "scripts", "pools-config.js")).POOLS) if (!p.auto && p.address) addr.set(lc(p.address), p.id);
  return addr;
}

function loadRegistry() {
  if (fs.existsSync(REG_FILE)) return JSON.parse(fs.readFileSync(REG_FILE, "utf8"));
  return { note: "Venues found by discover-venues.js (source auto). Edit `status` to \"blocked\" to keep a venue out for good.", updatedAt: null, venues: {} };
}

// Latest daily TVL of a venue already fetched (BOLD: data/daily-venues.json; forks: data/daily/pools-auto.json).
function dailyTvl(id, side) {
  try {
    if (side === "bold") {
      const d = JSON.parse(fs.readFileSync("data/daily-venues.json", "utf8")).pools[id];
      return d && d.tvl ? d.tvl : null;
    }
    const f = path.join(FORK_DIR, "data", "daily", "pools-auto.json");
    const p = JSON.parse(fs.readFileSync(f, "utf8")).pools.find((x) => x.id === id);
    return p ? p.epochRows.sort((a, b) => a.epoch - b.epoch).map((r) => r.tvlUsd) : null;
  } catch (e) { return null; }
}

(async () => {
  const reg = loadRegistry();
  const tracked = trackedVenues();
  const byKey = new Map(Object.entries(reg.venues).map(([id, v]) => [v.key, id]));
  const report = { added: [], updated: 0, rejected: [], dropped: [], errors: [] };
  const now = today();

  // ---------- 1. GeckoTerminal: DEX pools of every tracked token ----------
  const gtPools = new Map(); // gt pool id -> { attrs, dex, side, coin, net, tokenAddr }
  for (const t of TOKENS) {
    for (let page = 1; page <= 5; page++) {
      let j;
      try { j = await gt(`/networks/${t.net}/tokens/${t.address}/pools?include=dex&page=${page}`); } catch (e) { report.errors.push(e.message); break; }
      if (!j || !j.data || !j.data.length) break;
      const dexName = Object.fromEntries((j.included || []).filter((x) => x.type === "dex").map((x) => [x.id, x.attributes.name]));
      for (const p of j.data) {
        const prev = gtPools.get(p.id);
        if (prev && prev.side === "bold") continue; // a BOLD/fork pool belongs to the BOLD side (Curve fxUSD/USDC/USDaf/BOLD)
        const base = p.relationships.base_token.data.id.split("_")[1], quote = p.relationships.quote_token.data.id.split("_")[1];
        // "Uniswap V4 (Base)" -> "Uniswap v4": the chain goes at the end of the label
        const dex = (dexName[p.relationships.dex.data.id] || p.relationships.dex.data.id).replace(/\s*\([^)]*\)\s*$/, "").replace(/\bV(\d)\b/g, "v$1");
        gtPools.set(p.id, { attrs: p.attributes, dexId: p.relationships.dex.data.id, dex,
          side: t.side, coin: t.coin, net: t.net, tokenAddr: t.address, isBase: lc(base) === t.address, tokens: [base, quote] });
      }
      if (j.data.length < 20 || Math.min(...j.data.map((p) => +p.attributes.reserve_in_usd || 0)) < 1000) break; // sorted by liquidity
    }
  }

  // ---------- 2. DefiLlama: non-DEX pools on the tracked tokens ----------
  let llamaPools = [], categories = {};
  try {
    llamaPools = (await getJson("https://yields.llama.fi/pools")).data;
    for (const p of await getJson("https://api.llama.fi/protocols")) categories[p.slug] = p.category;
  } catch (e) { report.errors.push("DefiLlama: " + e.message); }
  const tokenOnChain = (p) => TOKENS.find((t) => NETS[t.net].llama === p.chain && ((p.underlyingTokens || []).some((u) => lc(u) === t.address) ||
    lc(p.symbol).split(/[-_ /]/).includes(lc(t.coin))));

  const add = (id, v) => {
    if (!reg.venues[id]) { reg.venues[id] = v; report.added.push(v); }
  };
  const rememberTvl = (id, tvl) => {
    const v = reg.venues[id];
    v.tvlNow = Math.round(tvl); v.lastSeen = now;
    v.tvlSnapshots = (v.tvlSnapshots || []).filter((s) => s.d !== now).concat([{ d: now, tvl: Math.round(tvl) }]).slice(-400);
    report.updated++;
  };

  // ---------- 3. DEX candidates ----------
  for (const [gid, g] of gtPools) {
    const [net, address] = gid.split(/_(.+)/);
    const tvl = +g.attrs.reserve_in_usd || 0;
    const min = S.MIN_TVL[g.side];
    if (tracked.has(lc(address))) continue;
    const key = "gt:" + gid;
    if (byKey.has(key)) { rememberTvl(byKey.get(key), tvl); continue; }
    if (tvl < min) { if (tvl >= min / 4) report.rejected.push({ side: g.side, name: g.dex + " " + g.attrs.name, net, tvl, why: "under the line" }); continue; }
    // sanity check 1: the tracked token's own balance in the pool (pools that hold their tokens, 20-byte address)
    let check = null;
    if (/^0x[0-9a-f]{40}$/i.test(address)) {
      const bal = await balanceOf(net, g.tokenAddr, address);
      const price = +(g.isBase ? g.attrs.base_token_price_usd : g.attrs.quote_token_price_usd) || 1;
      // 0 = the pool keeps no tokens itself (Balancer vault, Uniswap v4 PoolManager, hooks): fall through to the volume check
      if (bal > 0) check = { coinUsd: Math.round(bal * price) };
      if (bal > 0 && bal * price < min / 10) { report.rejected.push({ side: g.side, name: g.dex + " " + g.attrs.name, net, tvl, why: `only $${Math.round(bal * price)} of ${g.coin} in the pool` }); continue; }
    }
    // sanity check 2 (v4 / vault-held pools, or when the balance could not be read): real trading over the last 30
    // days, at least VOL_MIN of the TVL (a pool whose TVL is a memecoin priced off its own pool barely trades)
    if (!check) {
      const o = await gt(`/networks/${net}/pools/${address}/ohlcv/day?limit=30&currency=usd`).catch(() => null);
      // the last 30 candles may be months old (a pool with no trade has no candle): keep the last 30 calendar days
      const since = Date.now() / 1000 - 30 * 86400;
      const vol = o && o.data ? o.data.attributes.ohlcv_list.filter((x) => x[0] >= since).reduce((s, x) => s + (+x[5] || 0), 0) : 0;
      if (!(vol >= VOL_MIN * tvl)) { report.rejected.push({ side: g.side, name: g.dex + " " + g.attrs.name, net, tvl, why: `$${Math.round(vol)} traded in 30 days (under ${VOL_MIN * 100} % of the TVL)` }); continue; }
      check = { vol30d: Math.round(vol) };
    }
    // DefiLlama twin (same chain, same tokens, TVL within 40 %): daily TVL history and fee/reward APY
    const twin = llamaPools.find((p) => p.chain === NETS[net].llama && LLAMA_DEX_CATEGORIES.has(categories[p.project]) &&
      g.tokens.every((tk) => (p.underlyingTokens || []).some((u) => lc(u) === lc(tk))) && Math.abs(p.tvlUsd - tvl) <= 0.4 * Math.max(tvl, p.tvlUsd));
    const name = g.attrs.name.replace(/\s+[\d.]+%$/, "");
    const fee = (g.attrs.name.match(/\s([\d.]+%)$/) || [])[1]; // tells apart two pools of the same pair
    const id = `auto-${slug(g.dex)}-${NETS[net].label ? slug(NETS[net].label) + "-" : ""}${slug(name)}${fee ? "-" + slug(fee) : ""}`;
    add(id, { key, side: g.side, source: "auto", status: "active", kind: "dex", addedAt: now,
      label: `${g.dex} ${name.replace(/ \/ /g, "/")}${fee ? " " + fee : ""}${NETS[net].label ? " (" + NETS[net].label + ")" : ""}`,
      coin: g.coin, chain: NETS[net].chain, net, address, dex: g.dex, tokens: g.attrs.name.replace(/\s+[\d.]+%$/, "").split(" / "),
      feeRate: g.attrs.pool_fee_percentage != null ? +g.attrs.pool_fee_percentage / 100
        : fee ? parseFloat(fee) / 100 : null, // GeckoTerminal's token lists only carry the fee in the pool's name (2026-12-31)
      created: g.attrs.pool_created_at || null, llama: twin ? twin.pool : null,
      url: `https://www.geckoterminal.com/${net}/pools/${address}`, check, foundTvl: Math.round(tvl) });
    rememberTvl(id, tvl);
  }

  // ---------- 4. lending / vault candidates ----------
  for (const p of llamaPools) {
    const t = tokenOnChain(p);
    if (!t) continue;
    const cat = categories[p.project] || "";
    if (LLAMA_DEX_CATEGORIES.has(cat)) continue; // DEX pools come from GeckoTerminal
    const key = "llama:" + p.pool;
    if (byKey.has(key)) { rememberTvl(byKey.get(key), p.tvlUsd); continue; }
    const min = S.MIN_TVL[t.side];
    if (p.tvlUsd < min / 4) continue;
    const name = `${p.project} ${p.symbol}${p.poolMeta ? " " + p.poolMeta : ""}`;
    if (EXCLUDED_PROJECTS[p.project]) { if (p.tvlUsd >= min) report.rejected.push({ side: t.side, name, net: t.net, tvl: p.tvlUsd, why: EXCLUDED_PROJECTS[p.project] }); continue; }
    const known = KNOWN_LLAMA.find((k) => k.project === p.project && (!k.symbol || k.symbol === p.symbol.toUpperCase()));
    if (known) continue;
    if (p.tvlUsd < min) { report.rejected.push({ side: t.side, name, net: t.net, tvl: p.tvlUsd, why: "under the line" }); continue; }
    const lending = LENDING_CATEGORIES.has(cat);
    const proj = p.project.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    const id = `auto-${slug(p.project)}-${NETS[t.net].label ? slug(NETS[t.net].label) + "-" : ""}${slug(p.symbol)}${p.poolMeta ? "-" + slug(p.poolMeta).slice(0, 24) : ""}`;
    add(id, { key, side: t.side, source: "auto", status: "active", kind: lending ? "lending" : "vault", addedAt: now,
      label: `${proj} ${p.symbol}${p.poolMeta ? " (" + p.poolMeta + ")" : ""}${NETS[t.net].label ? " (" + NETS[t.net].label + ")" : ""}`,
      coin: t.coin, chain: NETS[t.net].chain, net: t.net, address: null, dex: proj, category: cat, llama: p.pool,
      url: p.url || `https://defillama.com/yields/pool/${p.pool}`, foundTvl: Math.round(p.tvlUsd) });
    rememberTvl(id, p.tvlUsd);
  }

  // ---------- 5. auto venues dead for DROP_DAYS: no longer fetched ----------
  for (const [id, v] of Object.entries(reg.venues)) {
    if (v.status !== "active" || v.source !== "auto") continue;
    const tvl = dailyTvl(id, v.side);
    if (tvl && tvl.length >= S.DROP_DAYS && tvl.slice(-S.DROP_DAYS).every((x) => x != null && x < S.MIN_TVL[v.side])) {
      v.status = "dropped"; v.droppedAt = now; report.dropped.push(v);
    }
  }

  reg.updatedAt = new Date().toISOString();
  if (!DRY) fs.writeFileSync(REG_FILE, JSON.stringify(reg, null, 1) + "\n");
  fs.writeFileSync("data/venue-discovery-report.json", JSON.stringify({ at: reg.updatedAt, dry: DRY, ...report, added: report.added.map((v) => ({ label: v.label, side: v.side, kind: v.kind, tvl: v.foundTvl })) }, null, 1));

  const $ = (v) => "$" + Math.round(v).toLocaleString("en-US");
  console.log(`GeckoTerminal: ${gtPools.size} pools on ${TOKENS.length} tokens · DefiLlama: ${llamaPools.length} pools read`);
  console.log(`Added ${report.added.length}${DRY ? " (dry run, not saved)" : ""}:`);
  for (const v of report.added) console.log(`  + [${v.side}] ${v.label} (${v.kind}) ${$(v.foundTvl)}${v.llama ? " · DefiLlama " + v.llama : ""}${v.check ? " · " + JSON.stringify(v.check) : ""}`);
  if (report.dropped.length) console.log(`Dropped (under the line for ${S.DROP_DAYS} days): ${report.dropped.map((v) => v.label).join(", ")}`);
  const rej = report.rejected.sort((a, b) => b.tvl - a.tvl).slice(0, 25);
  if (rej.length) { console.log("Left out:"); for (const r of rej) console.log(`  - [${r.side}] ${r.name} (${r.net}) ${$(r.tvl)}: ${r.why}`); }
  if (report.errors.length) { console.log("Errors:"); report.errors.forEach((e) => console.log("  ! " + e)); }
})().catch((e) => { console.error(e.stack); process.exit(1); });
