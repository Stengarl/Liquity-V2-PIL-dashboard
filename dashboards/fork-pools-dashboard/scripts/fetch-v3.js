// Uniswap-v3-style pools (HyperSwap v3, Project X on HyperEVM; Ēnosys DEX v3 on Flare): every Swap event
// since the pool opened (or since Liquity epoch 1), TVL = the pool's own token balances at each epoch end.
//
// Fees: the pool's fee tier (fixed per pool in v3, read with fee()) × the swap's input amount. The protocol
// cut comes from slot0().feeProtocol, read at each epoch's last block: low nibble = token0, high nibble =
// token1, protocol keeps 1/n of the fee on that side (0 = none) - HyperSwap 1/6, Project X 1/7, Ēnosys 1/5
// as of 2026-10-20. LPs keep the rest.
// Volume in $: the USD-stablecoin leg when the pair has one (USD₮0, USDC, USDHL, USDXL), else the fork
// stablecoin leg at its DefiLlama daily price (feUSD/WHYPE, CDP/FXRP, CDP/WFLR).
//
// Run: node scripts/fetch-v3.js [hyperevm|flare]   Output: data/pools-v3-<chain>.json

const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS, TOKENS } = require("./pools-config");

const SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const EXCHANGE = "0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140"; // Curve TokenExchange, scanned here too (see below)
const SEL = { token0: "0x0dfe1681", token1: "0xd21220a7", fee: "0xddca3f43", slot0: "0x3850c7bd" };

async function run(chain) {
  const pools = POOLS.filter((p) => p.family === "v3" && p.chain === chain);
  const nowTs = Math.floor(Date.now() / 1000);
  const startTs = Math.max(L.EPOCH1_START, Math.min(...pools.map((p) => Date.parse(p.created) / 1000)));
  const fromEpoch = L.epochOf(startTs);
  console.log(`[${chain}] ${pools.length} pools, epochs ${fromEpoch}..${L.epochOf(nowTs)}`);
  const EB = await epochBlocks(chain, fromEpoch, nowTs);

  // static metadata
  for (const p of pools) {
    p.token0 = "0x" + (await L.ethCall(chain, p.address, SEL.token0)).slice(26);
    p.token1 = "0x" + (await L.ethCall(chain, p.address, SEL.token1)).slice(26);
    p.fee = Number(BigInt(await L.ethCall(chain, p.address, SEL.fee)));
    if (p.fee !== p.feeTier) throw new Error(`${p.id}: fee() ${p.fee} != configured ${p.feeTier}`);
    p.t0 = TOKENS[chain][p.token0]; p.t1 = TOKENS[chain][p.token1];
    if (!p.t0 || !p.t1) throw new Error(`${p.id}: unknown token ${p.token0}/${p.token1}`);
    p.fromEpoch = Math.max(fromEpoch, L.epochOf(Math.max(L.EPOCH1_START, Date.parse(p.created) / 1000)));
  }

  // prices (daily) for every token involved
  const prices = {};
  for (const addr of new Set(pools.flatMap((p) => [p.token0, p.token1]))) {
    prices[addr] = await L.priceSeries(`${L.CHAINS[chain].llama}:${addr}`, startTs, nowTs);
    console.log(`  price ${TOKENS[chain][addr].symbol}: ${prices[addr].points.length} days`);
  }

  // one log scan for all pools of the chain, cached in data/raw/swaps-<chain>.json (block, pool, amount0,
  // amount1) so a refresh only scans the blocks added since the last run
  const rawFile = require("path").join(L.DATA_DIR, "raw", `swaps-${chain}.json`);
  const cache = require("fs").existsSync(rawFile) ? JSON.parse(require("fs").readFileSync(rawFile, "utf8")) : { lastBlock: EB.first[fromEpoch] - 1, swaps: [] };
  // Curve pools of the same chain ride along in the same scan (one pass over the chain's blocks); their
  // TokenExchange rows are stored as [block, pool, sold_id, tokens_sold, bought_id, tokens_bought] and read by fetch-curve.js
  const scanned = POOLS.filter((p) => p.chain === chain && (p.family === "v3" || p.family === "curve")).map((p) => p.address);
  const known = new Set(scanned);
  if (cache.swaps.some((x) => !known.has(x[1])) || scanned.some((a) => !cache.pools || !cache.pools.includes(a))) {
    if (cache.swaps.length) console.log("  pool list changed: full rescan");
    cache.lastBlock = EB.first[fromEpoch] - 1; cache.swaps = [];
  }
  // scanned in segments of 1,000 log chunks, the cache saved after each one, so a crash loses one segment at most
  const t = Date.now();
  const span = L.CHAINS[chain].logSpan * 1000;
  let fresh = 0;
  require("fs").mkdirSync(require("path").dirname(rawFile), { recursive: true });
  for (let a = cache.lastBlock + 1; a <= EB.head; a += span) {
    const z = Math.min(EB.head, a + span - 1);
    const logs = await L.getLogs(chain, { address: scanned, topics: [[SWAP, EXCHANGE]] }, a, z, { conc: chain === "hyperevm" ? 40 : 4 });
    for (const l of logs) {
      const row = [parseInt(l.blockNumber, 16), l.address.toLowerCase()];
      if (l.topics[0] === SWAP) row.push(L.int(l.data, 0).toString(), L.int(l.data, 1).toString());
      else row.push(Number(L.int(l.data, 0)), L.uint(l.data, 1).toString(), Number(L.int(l.data, 2)), L.uint(l.data, 3).toString());
      cache.swaps.push(row);
    }
    fresh += logs.length;
    cache.lastBlock = z; cache.pools = scanned;
    require("fs").writeFileSync(rawFile, JSON.stringify(cache));
    const pct = ((z - (EB.first[fromEpoch] - 1)) / (EB.head - EB.first[fromEpoch] + 1)) * 100;
    console.log(`  scanned to block ${z} (${pct.toFixed(1)}%), ${fresh} new logs, ${Math.round((Date.now() - t) / 1000)}s`);
  }
  console.log(`  ${fresh} new swaps in ${Math.round((Date.now() - t) / 1000)}s, ${cache.swaps.length} in cache`);

  const out = [];
  for (const p of pools) {
    const rows = {};
    const mine = cache.swaps.filter((x) => x[1] === p.address);
    // feeProtocol per epoch (slot0 word 5), TVL per epoch
    const fp = {};
    for (let e = p.fromEpoch; e <= EB.toEpoch; e++) {
      const b = EB.lastBlockOf(e);
      const endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
      let bal0 = 0n, bal1 = 0n, f = 0;
      try {
        const s0 = await L.ethCall(chain, p.address, SEL.slot0, b);
        f = Number(L.uint(s0, 5));
        bal0 = await L.balanceOf(chain, p.token0, p.address, b);
        bal1 = await L.balanceOf(chain, p.token1, p.address, b);
      } catch (err) { if (!/execution reverted|revert/i.test(err.message)) throw err; } // pool not deployed yet
      fp[e] = f;
      const a0 = L.toNum(bal0, p.t0.decimals), a1 = L.toNum(bal1, p.t1.decimals);
      const px0 = prices[p.token0].at(endTs), px1 = prices[p.token1].at(endTs);
      rows[e] = { epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch,
        tvlUsd: px0 != null && px1 != null ? Math.round(a0 * px0 + a1 * px1) : null,
        balances: [+a0.toFixed(2), +a1.toFixed(2)], feeProtocol: f,
        volumeUsd: 0, swapCount: 0, totalSwapFeesUsd: 0, protocolFeesUsd: 0, feesUsd: 0 };
    }
    const usdLeg = p.t0.usd ? 0 : p.t1.usd ? 1 : null;
    const forkLeg = p.t0.fork ? 0 : 1;
    for (const [b, , s0, s1] of mine) {
      const e = EB.epochOfBlock(b);
      const r = rows[e];
      if (!r) continue;
      const am0 = BigInt(s0), am1 = BigInt(s1);
      const amt = [Math.abs(L.toNum(am0, p.t0.decimals)), Math.abs(L.toNum(am1, p.t1.decimals))];
      const ts = EB.tsOfBlock(b);
      const leg = usdLeg != null ? usdLeg : forkLeg;
      const px = prices[leg === 0 ? p.token0 : p.token1].at(ts);
      const usd = amt[leg] * (px ?? 1);
      const fee = usd * (p.fee / 1e6);
      const inputIs0 = am0 > 0n;
      const nib = inputIs0 ? fp[e] & 0x0f : fp[e] >> 4;
      const prot = nib ? fee / nib : 0;
      r.volumeUsd += usd; r.swapCount++; r.totalSwapFeesUsd += fee; r.protocolFeesUsd += prot; r.feesUsd += fee - prot;
    }
    const epochRows = Object.values(rows).map((r) => ({ ...r,
      volumeUsd: Math.round(r.volumeUsd * 100) / 100, totalSwapFeesUsd: Math.round(r.totalSwapFeesUsd * 100) / 100,
      protocolFeesUsd: Math.round(r.protocolFeesUsd * 100) / 100, feesUsd: Math.round(r.feesUsd * 100) / 100 }));
    const last = epochRows[epochRows.length - 1];
    console.log(`  ${p.id}: ${mine.length} swaps, TVL now $${last.tvlUsd}, feeProtocol 0x${last.feeProtocol.toString(16)}`);
    out.push({ id: p.id, label: p.label, coin: p.coin, chain: p.chain, dex: p.dex, address: p.address, feeTier: p.fee,
      tokens: [p.t0.symbol, p.t1.symbol], isDex: true, epochRows });
  }
  L.writeJson(`pools-v3-${chain}.json`, { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head, pools: out });
}

const chains = process.argv[2] ? [process.argv[2]] : ["flare", "hyperevm"];
(async () => { for (const c of chains) await run(c); })().catch((e) => { console.error("FATAL", e); process.exit(1); });
