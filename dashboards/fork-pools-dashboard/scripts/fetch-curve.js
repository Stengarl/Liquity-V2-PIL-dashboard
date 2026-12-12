// Curve stableswap-ng pools holding a fork stablecoin: feUSD/USDe (HyperEVM); USDaf/scrvUSD, USDaf/frxUSD and
// fxUSD/USDC/USDaf/BOLD (Ethereum).
// Volume = every TokenExchange event, valued on a USD-stablecoin leg (the non-fork side when there is one,
// else the sold side) at its DefiLlama daily price. Fees = volume × the pool's fee for that epoch:
// dynamic_fee(0,1) averaged over the epoch's first and last block (stableswap-ng raises the fee when the pool
// drifts off balance; falls back to fee() when the call reverts), LPs keep (1 − admin_fee) of it.
// TVL = balances(i) at each epoch end × DefiLlama prices.
// Incentives (Ethereum only): CRV emitted to the pool's gauge in each epoch, read onchain as
// CRV.rate() × GaugeController.gauge_relative_weight(gauge, epoch start) × 7 days (Curve gauge weights flip on
// Thursday 00:00 UTC, like Liquity epochs; the epoch in progress counts the days elapsed), valued at the CRV
// price at the start of the epoch. The HyperEVM gauge of feUSD/USDe carries no CRV and no reward token.
//
// Logs: HyperEVM TokenExchange events come from the chain scan of fetch-v3.js (run it first); Ethereum
// ones are scanned here (cache data/raw/curve-ethereum.json, incremental).
//
// Run: node scripts/fetch-curve.js [hyperevm|ethereum]    Output: data/pools-curve-<chain>.json

const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS, TOKENS } = require("./pools-config");
const k = require("../../../shared/keccak");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);
const EXCHANGE = "0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140";
const CRV = "0xd533a949740bb3306d119cc777fa900ba034cd52";
const GAUGE_CONTROLLER = "0x2f50d538606fa9edd2b11e2446beb18c9d5846bb";

async function run(chain) {
  const pools = POOLS.filter((x) => x.family === "curve" && x.chain === chain);
  if (!pools.length) return;
  const nowTs = Math.floor(Date.now() / 1000);
  const fromEpoch = Math.max(1, Math.min(...pools.map((p) => L.epochOf(Date.parse(p.created) / 1000))));
  const EB = await epochBlocks(chain, fromEpoch, nowTs);

  // exchanges: [block, pool, sold_id, tokens_sold, bought_id, tokens_bought]
  let ex;
  if (chain === "hyperevm") {
    const raw = JSON.parse(fs.readFileSync(path.join(L.DATA_DIR, "raw", `swaps-${chain}.json`), "utf8"));
    for (const p of pools) if (!raw.pools.includes(p.address)) throw new Error(`run fetch-v3.js ${chain} first (${p.id} not in its scan)`);
    ex = raw.swaps.filter((x) => pools.some((p) => p.address === x[1]));
    console.log(`[${chain}] ${ex.length} exchanges from the fetch-v3 scan (up to block ${raw.lastBlock})`);
  } else {
    const rawFile = path.join(L.DATA_DIR, "raw", `curve-${chain}.json`);
    let cache = fs.existsSync(rawFile) ? JSON.parse(fs.readFileSync(rawFile, "utf8")) : null;
    if (!cache || pools.some((p) => !cache.pools.includes(p.address))) cache = { lastBlock: EB.first[fromEpoch] - 1, pools: pools.map((p) => p.address), ex: [] };
    const logs = await L.getLogs(chain, { address: pools.map((p) => p.address), topics: [EXCHANGE] }, cache.lastBlock + 1, EB.head, { conc: 3 });
    for (const l of logs) cache.ex.push([parseInt(l.blockNumber, 16), l.address.toLowerCase(), Number(L.int(l.data, 0)), L.uint(l.data, 1).toString(), Number(L.int(l.data, 2)), L.uint(l.data, 3).toString()]);
    cache.lastBlock = EB.head;
    fs.mkdirSync(path.dirname(rawFile), { recursive: true });
    fs.writeFileSync(rawFile, JSON.stringify(cache));
    ex = cache.ex;
    console.log(`[${chain}] ${logs.length} new exchanges, ${ex.length} in cache`);
  }

  const llama = L.CHAINS[chain].llama;
  const prices = {};
  const crvPx = chain === "ethereum" ? await L.priceSeries(`ethereum:${CRV}`, L.epochStart(fromEpoch), nowTs) : null;
  const crvRate = chain === "ethereum" ? {} : null; // epoch -> CRV per second
  const out = [];
  for (const p of pools) {
    const coins = [];
    for (let i = 0; i < 8; i++) {
      try { const r = await L.ethCall(chain, p.address, sel("coins(uint256)") + L.pad(i)); if (!r || r === "0x") break; coins.push("0x" + r.slice(26)); } catch { break; }
    }
    const meta = coins.map((c) => { const m = TOKENS[chain][c]; if (!m) throw new Error(`${p.id}: unknown coin ${c}`); return m; });
    for (const c of coins) if (!prices[c]) prices[c] = await L.priceSeries(`${llama}:${c}`, L.epochStart(fromEpoch), nowTs);
    const px = coins.map((c) => prices[c]);
    const adminFee = Number(BigInt(await L.ethCall(chain, p.address, sel("admin_fee()")))) / 1e10;
    const baseFee = Number(BigInt(await L.ethCall(chain, p.address, sel("fee()")))) / 1e10;
    const dynFee = async (b) => { try { return Number(BigInt(await L.ethCall(chain, p.address, sel("dynamic_fee(int128,int128)") + L.pad(0) + L.pad(1), b))) / 1e10; } catch { return baseFee; } };
    // leg used to value an exchange: a non-fork USD stablecoin if either side is one, else the sold side
    const legOf = (i, j) => { const ok = (x) => meta[x].usd && !meta[x].fork; return ok(i) ? i : ok(j) ? j : i; };
    const mine = ex.filter((x) => x[1] === p.address);
    // exchanges bucketed by epoch once (2026-11-11): scanning all of them for each epoch cost ~2 min of CPU per run
    const byEpoch = new Map();
    for (const x of mine) { const e = EB.epochOfBlock(x[0]); if (!byEpoch.has(e)) byEpoch.set(e, []); byEpoch.get(e).push(x); }
    const pFrom = Math.max(1, L.epochOf(Date.parse(p.created) / 1000));
    const rows = [];
    for (let e = pFrom; e <= EB.toEpoch; e++) {
      const b = EB.lastBlockOf(e), endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
      let bal = coins.map(() => 0);
      try { bal = await Promise.all(coins.map(async (c, i) => L.toNum(BigInt(await L.ethCall(chain, p.address, sel("balances(uint256)") + L.pad(i), b)), meta[i].decimals))); }
      catch (err) { if (!/revert/i.test(err.message)) throw err; }
      const tvl = bal.reduce((s, v, i) => s + v * (px[i].at(endTs) ?? 1), 0);
      const feeRate = tvl > 0 ? ((await dynFee(EB.first[e])) + (await dynFee(b))) / 2 : baseFee;
      let vol = 0, n = 0;
      for (const x of byEpoch.get(e) || []) {
        const i = x[2], j = x[4], leg = legOf(i, j);
        const amt = L.toNum(BigInt(leg === i ? x[3] : x[5]), meta[leg].decimals);
        vol += amt * (px[leg].at(EB.tsOfBlock(x[0])) ?? 1); n++;
      }
      const fees = vol * feeRate;
      const incentives = [];
      if (p.gauge && chain === "ethereum") {
        const t = L.epochStart(e) + 3600;
        if (crvRate[e] == null) { const bb = await L.blockAt(chain, Math.min(t, EB.headTs)); crvRate[e] = L.toNum(BigInt(await L.ethCall(chain, CRV, "0x2c4e722e", bb)), 18); }
        let w = 0;
        try { w = L.toNum(BigInt(await L.ethCall(chain, GAUGE_CONTROLLER, "0xd3078c94" + L.pad(p.gauge) + L.pad(L.epochStart(e)), "latest")), 18); } catch {}
        const days = e < EB.toEpoch ? L.EPOCH_LEN / 86400 : (EB.headTs - L.epochStart(e)) / 86400;
        const crv = crvRate[e] * w * days * 86400;
        if (crv > 0) incentives.push({ token: "CRV", amount: +crv.toFixed(2), usd: +(crv * (crvPx.at(t) ?? 0)).toFixed(2), note: (w * 100).toFixed(3) + " % of CRV emissions" });
      }
      rows.push({ epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch, tvlUsd: Math.round(tvl),
        balances: bal.map((v) => +v.toFixed(2)), feeRate: +feeRate.toFixed(6), volumeUsd: +vol.toFixed(2), swapCount: n,
        totalSwapFeesUsd: +fees.toFixed(2), protocolFeesUsd: +(fees * adminFee).toFixed(2), feesUsd: +(fees * (1 - adminFee)).toFixed(2), incentives });
    }
    const last = rows[rows.length - 1];
    console.log(`  ${p.id}: ${meta.map((m) => m.symbol).join("/")}, fee ${(baseFee * 100).toFixed(3)}%, admin ${adminFee * 100}%, ${mine.length} exchanges, TVL now $${last.tvlUsd}`);
    out.push({ id: p.id, label: p.label, coin: p.coin, chain, dex: "Curve", address: p.address, gauge: p.gauge || null, tokens: meta.map((m) => m.symbol), adminFee, baseFee, isDex: true, epochRows: rows });
  }
  L.writeJson(`pools-curve-${chain}.json`, { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head, pools: out });
}

const chains = process.argv[2] ? [process.argv[2]] : ["hyperevm", "ethereum"];
(async () => { for (const c of chains) await run(c); })().catch((e) => { console.error("FATAL", e); process.exit(1); });
