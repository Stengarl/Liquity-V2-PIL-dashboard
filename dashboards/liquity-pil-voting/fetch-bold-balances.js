// BOLD held by each DEX pool at the end of every UTC day (2026-12-24), for the "BOLD amount" column of the BOLD venues page.
//
//   node fetch-bold-balances.js        (run by fetch-daily.js after the daily batches, whose pool list it follows)
//
// Read onchain, whatever the source of the pool's TVL:
//   - Curve: balances(i) of the BOLD coin (admin fees excluded); Uniswap v3, Aero: BOLD.balanceOf(pool);
//   - Uniswap v4 (no balance of its own, everything sits in the PoolManager): the pool's positions, replayed from its
//     ModifyLiquidity events, valued at the price of its last swap. Uncollected LP fees are not in it, and a
//     pool with a hook is left out (the hook may keep the funds outside the pool: BOLD/USDC 0.001%);
//   - Balancer v3 / Beets: the pool's raw balance in the Vault (getPoolTokenInfo);
//   - any other auto-added pool: BOLD.balanceOf(pool).
// Output: data/daily/bold-balances.json { snapshotTs, pools: { id: { day: BOLD } }, blocks: { chain: { day: last block } } }.
// Finished days are kept from one run to the next (delete the file to read them all again); a pool that fails keeps
// its previous values and is reported. Pools whose coin is not BOLD itself (ysyBOLD) are left out.

const fs = require("fs");
const path = require("path");
const { keccak256, sel } = require("../../shared/keccak");
const { RPC } = require("../../shared/chains");

process.chdir(__dirname);
const OUT = "data/daily/bold-balances.json";
const START = 1746662400, DAY = 86400;
const L2_BOLD = "0x03569cc076654f82679c4ba2124d64774781b01d";
const CHAINS = {
  ethereum: { rpc: RPC.ethereum[0], bold: "0x6440f144b7e50d6a8439336510312d2f54beb01d" },
  optimism: { rpc: RPC.optimism[0], bold: L2_BOLD, blockTime: 2 },
  base: { rpc: RPC.base[0], bold: L2_BOLD, blockTime: 2 },
  arbitrum: { rpc: "https://gateway.tenderly.co/public/arbitrum", bold: L2_BOLD },
  sonic: { rpc: "https://rpc.soniclabs.com", bold: "0xf05a207442f14e446b0e32b12d2043bfc68cb1c9" },
};
// index of BOLD among the Curve pools' coins
const CURVE_INDEX = { "curve-bold-usdc": 0, "curve-bold-lusd": 0, "curve-bold-avusd": 0, "curve-fxusd-usdc-usdaf-bold": 3, "curve-hai-bold": 1 };
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const BALANCER_V3_VAULT = "0xba1333333333a1ba1108e8412f11850a5c319ba9"; // same address on every chain
const POOL_MANAGER = "0x000000000004444c5dc75cb358380d2e3de08a90"; // Uniswap v4, Ethereum
const V4_FROM = 22483043; // as fetch-pools-uniswap-v4.js
// Tenderly stops at 1,500 blocks per eth_getLogs since 2026-12-17; MEV Blocker serves 10,000
const LOG_RPC = "https://rpc.mevblocker.io", LOG_SPAN = 10000;
const TOPIC = {
  init: "0x" + keccak256("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)"),
  mod: "0x" + keccak256("ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)"),
  swap: "0x" + keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hexN = (n) => "0x" + n.toString(16);
const pad = (h) => h.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const uint = (n) => BigInt(n).toString(16).padStart(64, "0");
const word = (h, i) => BigInt("0x" + h.slice(2 + i * 64, 2 + (i + 1) * 64));
const signed = (w) => (w >> 255n ? w - (1n << 256n) : w);
const dayOf = (ts) => Math.floor((ts - START) / DAY) + 1;
const dayEnd = (d) => START + d * DAY;

async function rpc(chain, method, params, url = CHAINS[chain].rpc) {
  let err;
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10000) }); // MEV Blocker leaves some requests hanging
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200));
      return j.result;
    } catch (e) { err = e; await sleep(1000 * (i + 1)); }
  }
  throw new Error(`${chain} ${method}: ${err.message}`);
}
const t0 = Date.now(), said = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
// f over items, n at a time (Tenderly rate-limits beyond ~4)
async function each(items, n, f, label) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { await f(items[i++]); if (label && ++done % 100 === 0) said(`${label}: ${done}/${items.length}`); } }));
}

// aggregate3 with allowFailure: one entry per call, null when it reverted or the contract did not exist yet
async function multicall(chain, calls, block) {
  let heads = "", tails = "", off = calls.length * 32;
  for (const [to, data] of calls) {
    const d = data.slice(2), t = pad(to) + uint(1) + uint(96) + uint(d.length / 2) + d.padEnd(Math.ceil(d.length / 64) * 64, "0");
    heads += uint(off); tails += t; off += t.length / 2;
  }
  const raw = await rpc(chain, "eth_call", [{ to: MULTICALL3, data: sel("aggregate3((address,bool,bytes)[])") + uint(32) + uint(calls.length) + heads + tails }, hexN(block)]);
  const h = raw.slice(2), at = (b) => Number(BigInt("0x" + h.slice(b * 2, b * 2 + 64)));
  const base = at(0) + 32;
  return calls.map((_, i) => {
    const t = base + at(base + i * 32), len = at(t + at(t + 32)), s = t + at(t + 32) + 32;
    return at(t) === 1 && len ? "0x" + h.slice(s * 2, (s + len) * 2) : null;
  });
}

// Last block of each day d0..d1 (the snapshot's block for the day in progress), kept in the output file once final.
async function lastBlocks(chain, d0, d1, snapTs, saved) {
  const seed = chain === "ethereum" && fs.existsSync("data/daily/day-blocks-ethereum.json") ? JSON.parse(fs.readFileSync("data/daily/day-blocks-ethereum.json", "utf8")) : {};
  const tsOf = async (b) => parseInt((await rpc(chain, "eth_getBlockByNumber", [hexN(b), false])).timestamp, 16);
  const head = parseInt(await rpc(chain, "eth_blockNumber", []), 16), headTs = await tsOf(head);
  const out = {}, todo = [];
  for (let d = d1; d >= d0; d--) {
    if (dayEnd(d) <= snapTs && (saved[d] || seed[d + 1])) out[d] = saved[d] || seed[d + 1] - 1;
    else todo.push(d);
  }
  const target = (d) => Math.min(dayEnd(d) - 1, snapTs), fixed = CHAINS[chain].blockTime;
  if (fixed) { // constant block time: no search, one old block checked
    for (const d of todo) out[d] = head - Math.ceil((headTs - target(d)) / fixed);
    const x = todo[todo.length - 1];
    if (x && Math.abs((await tsOf(out[x])) - target(x)) > fixed) throw new Error(chain + ": block time is not constant");
    return out;
  }
  // else a bracketed secant per day, to at most 10 minutes before the target and never after it. Every 30th day first:
  // the blocks met on the way narrow the search of the days between.
  const known = [{ b: head, ts: headTs }];
  const find = async (d) => {
    const t = target(d);
    let lo = null, hi = known[0];
    for (const x of known) { if (x.ts <= t) { if (!lo || x.ts > lo.ts) lo = x; } else if (x.ts < hi.ts) hi = x; }
    let step = Math.max(20, Math.ceil((headTs - t) / 0.35));
    for (let k = 0; k < 40; k++) {
      let b;
      if (!lo) b = Math.max(1, head - step);
      else {
        if (t - lo.ts <= 600 || hi.b - lo.b <= 1) break;
        b = Math.floor(lo.b + (hi.b - lo.b) * (t - 200 - lo.ts) / (hi.ts - lo.ts));
        if (k % 4 === 3) b = Math.floor((lo.b + hi.b) / 2);
        b = Math.min(hi.b - 1, Math.max(lo.b + 1, b));
      }
      const ts = await tsOf(b);
      known.push({ b, ts });
      if (ts <= t) lo = { b, ts }; else { hi = { b, ts }; if (!lo) step *= 2; }
    }
    if (!lo || t - lo.ts > 3600) throw new Error(chain + ": no block found for day " + d);
    out[d] = lo.b;
  };
  await each(todo.filter((_, i) => i % 30 === 0 || i === todo.length - 1), 6, find);
  await each(todo.filter((d) => out[d] == null), 6, find, chain + " day blocks");
  return out;
}

// Uniswap v4: BOLD of all positions at the price of the last swap, at the end of each day
async function v4Logs(ids, last) { // one scan for all the pools; fixed windows, so the RPC cache answers the finished ones
  const from = [], logs = [];
  for (let a = V4_FROM; a <= last; a += LOG_SPAN) from.push(a);
  await each(from, 4, async (a) => {
    const part = (await rpc("ethereum", "eth_getLogs", [{ address: POOL_MANAGER, fromBlock: hexN(a), toBlock: hexN(Math.min(a + LOG_SPAN - 1, last)), topics: [[TOPIC.init, TOPIC.mod, TOPIC.swap], ids] }], LOG_RPC));
    for (const l of part) logs.push(l);
  }, "v4 logs");
  return logs;
}
function v4Amounts(pool, all, blocks, days) {
  const logs = all.filter((l) => l.topics[1].toLowerCase() === pool.address);
  const pos = (l) => parseInt(l.blockNumber, 16) * 1e5 + parseInt(l.logIndex, 16);
  logs.sort((x, y) => pos(x) - pos(y));
  const init = logs.find((l) => l.topics[0] === TOPIC.init);
  if (!init) throw new Error("Initialize event not found");
  if (word(init.data, 2) !== 0n) return null; // fee, tickSpacing, hooks: a hook may hold the funds outside the pool
  const bold = pad(CHAINS.ethereum.bold), side = pad(init.topics[2]) === bold ? 0 : pad(init.topics[3]) === bold ? 1 : null;
  if (side == null) throw new Error("BOLD is not one of the pool's currencies");
  const Q96 = 2 ** 96, sqrtAt = (t) => Math.pow(1.0001, t / 2);
  const ranges = new Map(); // "lower:upper" -> liquidity
  let sp = null, k = 0;
  const out = {};
  for (const d of days) {
    for (; k < logs.length && parseInt(logs[k].blockNumber, 16) <= blocks[d]; k++) {
      const l = logs[k];
      if (l.topics[0] === TOPIC.init) sp = Number(word(l.data, 3)) / Q96; // fee, tickSpacing, hooks, sqrtPriceX96, tick
      else if (l.topics[0] === TOPIC.swap) sp = Number(word(l.data, 2)) / Q96;
      else {
        const key = signed(word(l.data, 0)) + ":" + signed(word(l.data, 1)), liq = (ranges.get(key) || 0n) + signed(word(l.data, 2));
        if (liq < 0n) throw new Error("negative liquidity: a ModifyLiquidity event is missing");
        if (liq === 0n) ranges.delete(key); else ranges.set(key, liq);
      }
    }
    if (sp == null) continue;
    let sum = 0;
    for (const [key, liq] of ranges) {
      const [lo, up] = key.split(":").map((t) => sqrtAt(Number(t))), p = Math.min(Math.max(sp, lo), up);
      sum += Number(liq) * (side === 0 ? 1 / p - 1 / up : p - lo);
    }
    out[d] = sum / 1e18;
  }
  return out;
}

(async () => {
  const snapTs = Math.floor(Date.parse(JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8")).generatedAt) / 1000), today = dayOf(snapTs);
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { snapshotTs: 0, pools: {}, blocks: {} };
  const reg = JSON.parse(fs.readFileSync("data/venue-registry.json", "utf8")).venues;
  const byChain = {};
  for (const f of fs.readdirSync("data/daily").filter((x) => /^pools-.*\.json$/.test(x))) {
    for (const p of JSON.parse(fs.readFileSync("data/daily/" + f, "utf8")).pools) {
      if (p.isDex === false || !p.epochRows.length || !p.address) continue;
      if (reg[p.id] && reg[p.id].coin !== "BOLD") continue;
      const dex = reg[p.id] ? reg[p.id].dex : "";
      const kind = p.address.length === 66 ? "v4" : CURVE_INDEX[p.id] != null ? "curve" : /^(balancer|beets).*v3/i.test(dex) ? "balancer" : "balance";
      const chain = p.chain.toLowerCase();
      (byChain[chain] = byChain[chain] || []).push({ id: p.id, address: p.address.toLowerCase(), kind, d0: Math.max(1, Math.min(...p.epochRows.map((r) => r.epoch))) });
    }
  }
  const out = { snapshotTs: snapTs, pools: {}, blocks: {} }, failed = [];
  const round = (v) => Math.round(v * 100) / 100;
  await Promise.all(Object.entries(byChain).map(async ([chain, pools]) => {
    try {
      if (!CHAINS[chain]) throw new Error("no RPC for this chain");
      const d0 = Math.min(...pools.map((p) => p.d0));
      const blocks = await lastBlocks(chain, d0, today, snapTs, (prev.blocks || {})[chain] || {});
      out.blocks[chain] = Object.fromEntries(Object.entries(blocks).filter(([d]) => dayEnd(+d) <= snapTs));
      prev.blocks = { ...prev.blocks, [chain]: out.blocks[chain] };
      fs.writeFileSync(OUT, JSON.stringify(prev)); // an interrupted run keeps the blocks it found
      const bold = CHAINS[chain].bold;
      said(`${chain}: ${Object.keys(blocks).length} day blocks`);
      const direct = pools.filter((p) => p.kind !== "v4");
      const fresh = Object.fromEntries(direct.map((p) => [p.id, {}]));
      await each(Array.from({ length: today - d0 + 1 }, (_, i) => d0 + i), 3, async (d) => {
        const calls = [], who = [];
        for (const p of direct) {
          const old = (prev.pools[p.id] || {})[d];
          if (d < p.d0) continue;
          if (old != null && dayEnd(d) <= prev.snapshotTs) { fresh[p.id][d] = old; continue; }
          who.push(p);
          calls.push(p.kind === "curve" ? [p.address, sel("balances(uint256)") + uint(CURVE_INDEX[p.id])]
            : p.kind === "balancer" ? [BALANCER_V3_VAULT, sel("getPoolTokenInfo(address)") + pad(p.address)]
              : [bold, sel("balanceOf(address)") + pad(p.address)]);
        }
        if (!calls.length) return;
        const res = await multicall(chain, calls, blocks[d]);
        res.forEach((h, i) => {
          if (h == null) return;
          let v = null;
          if (who[i].kind === "balancer") { // (tokens[], tokenInfo[], balancesRaw[], lastLive[])
            const arr = (n) => { const o = Number(word(h, n)) / 32, len = Number(word(h, o)); return Array.from({ length: len }, (_, j) => word(h, o + 1 + j)); };
            const j = arr(0).findIndex((t) => t === BigInt(bold));
            if (j >= 0) v = arr(2)[j];
          } else v = word(h, 0);
          if (v != null) fresh[who[i].id][d] = round(Number(v) / 1e18);
        });
      });
      Object.assign(out.pools, fresh);
      said(chain + ": balances read");
      const v4 = pools.filter((x) => x.kind === "v4");
      const logs = v4.length && chain === "ethereum" ? await v4Logs(v4.map((p) => p.address).sort(), blocks[today]) : [];
      for (const p of v4) {
        try {
          if (chain !== "ethereum") throw new Error("Uniswap v4 is only read on Ethereum");
          const days = Object.keys(blocks).map(Number).sort((a, b) => a - b), all = v4Amounts(p, logs, blocks, days);
          if (!all) { said(p.id + ": pool with a hook, left out"); continue; }
          out.pools[p.id] = Object.fromEntries(Object.entries(all).filter(([d]) => +d >= p.d0).map(([d, v]) => [d, round(v)]));
        } catch (e) { failed.push(`${p.id}: ${e.message}`); if (prev.pools[p.id]) out.pools[p.id] = prev.pools[p.id]; }
        said(p.id + ": positions replayed");
      }
    } catch (e) {
      failed.push(`${chain} (${pools.map((p) => p.id).join(", ")}): ${e.message}`);
      if ((prev.blocks || {})[chain]) out.blocks[chain] = prev.blocks[chain];
      for (const p of pools) if (!out.pools[p.id] && prev.pools[p.id]) out.pools[p.id] = prev.pools[p.id];
    }
  }));
  // Days that a failed pool still misses are read next time: prev.snapshotTs only vouches for values that are there.
  fs.writeFileSync(OUT, JSON.stringify(out));
  for (const [id, v] of Object.entries(out.pools)) { const ds = Object.keys(v); console.log(`${id}: ${ds.length} days, last ${ds.length ? Math.round(v[ds[ds.length - 1]]).toLocaleString("en-US") + " BOLD" : "n/a"}`); }
  if (failed.length) console.log("WARNING BOLD amounts not refreshed (previous values kept): " + failed.join("; "));
})().catch((e) => { console.error(e.stack); process.exit(1); });
