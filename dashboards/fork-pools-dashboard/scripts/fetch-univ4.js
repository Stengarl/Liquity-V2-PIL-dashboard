// Uniswap v4 pools on Ethereum: JPYdf/USDC, JPYdf/JPYC (added 2026-11-24), USDaf/USDT. v4 pools live in the PoolManager
// singleton and are identified by their poolId (topic 1 of Swap / Initialize / ModifyLiquidity / ProtocolFeeUpdated).
// Volume = USD leg of every Swap; a pool with no USD leg (JPYdf/JPYC) is valued on its JPYdf leg at the JPYdf price of
// the epoch (end-of-epoch spot of the JPYdf/USDC pool, so that pool must come first in the config).
// Fees = the swap's own `fee` field (pips: v4 emits the fee actually applied, LP + protocol) × input amount; protocol
// cut from ProtocolFeeUpdated.
// TVL: v4 keeps no per-pool balance. Pools with a DefiLlama yield pool keep its daily TVL (last point before each epoch
// end); the others (JPYdf/JPYC) are rebuilt onchain: every ModifyLiquidity position (tick range × liquidity) turned
// into token amounts at the pool's last price of the epoch (uncollected fees left out). That onchain figure is also
// written for every pool (`tvlPositionsUsd`) as a cross-check of DefiLlama.
//
// Run: node scripts/fetch-univ4.js    Output: data/pools-univ4.json

const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS, TOKENS } = require("./pools-config");

const PM = "0x000000000004444c5dc75cb358380d2e3de08a90";
const T = {
  SWAP: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  INIT: "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438",
  PFEE: "0xe9c42593e71f84403b84352cd168d693e2c9fcd1fdbcc3feb21d92b43e6696f9",
  MODL: "0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec", // ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)
};
const Q96 = 2 ** 96;

// token amounts (raw units) of a position of liquidity `liq` on [tl, tu] at sqrt price `sp` (raw, not X96)
function amounts(liq, tl, tu, sp) {
  const sa = Math.pow(1.0001, tl / 2), sb = Math.pow(1.0001, tu / 2);
  if (sp <= sa) return [liq * (sb - sa) / (sa * sb), 0];
  if (sp >= sb) return [0, liq * (sb - sa)];
  return [liq * (sb - sp) / (sp * sb), liq * (sp - sa)];
}

(async () => {
  const out = [];
  const jpydfPx = {}; // epoch -> USD price of JPYdf, from the JPYdf/USDC pool
  let EB;
  for (const p of POOLS.filter((x) => x.family === "univ4")) {
  const chain = p.chain;
  const nowTs = Math.floor(Date.now() / 1000);
  const createdTs = Date.parse(p.created) / 1000;
  const fromEpoch = L.epochOf(createdTs);
  EB = await epochBlocks(chain, fromEpoch, nowTs);
  const from = await L.blockAt(chain, createdTs - 600);
  const logs = (await L.getLogs(chain, { address: PM, topics: [[T.SWAP, T.INIT, T.PFEE, T.MODL], p.address] }, from, EB.head, { conc: 2 }))
    .sort((a, b) => parseInt(a.blockNumber, 16) - parseInt(b.blockNumber, 16) || parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
  const init = logs.find((l) => l.topics[0] === T.INIT);
  if (!init) throw new Error("Initialize event not found");
  const c0 = "0x" + init.topics[2].slice(26), c1 = "0x" + init.topics[3].slice(26);
  const fee = Number(L.uint(init.data, 0)), tickSpacing = Number(L.int(init.data, 1)), hooks = "0x" + L.word(init.data, 2).slice(24);
  const m0 = TOKENS.ethereum[c0], m1 = TOKENS.ethereum[c1];
  if (!m0 || !m1) throw new Error(`${p.id}: unknown token ${!m0 ? c0 : c1} (add it to TOKENS.ethereum)`);
  console.log(`${p.id}: ${m0.symbol}/${m1.symbol}, fee ${fee} pips, tickSpacing ${tickSpacing}, hooks ${hooks}`);
  // anchor leg = the leg with a known USD price: a USD stablecoin ($1), else JPYdf (price of the epoch)
  const usdLeg = m0.usd && !m0.fork ? 0 : m1.usd && !m1.fork ? 1 : null;
  const anchor = usdLeg != null ? usdLeg : m0.symbol === "JPYdf" ? 0 : m1.symbol === "JPYdf" ? 1 : null;
  if (anchor == null) throw new Error(`${p.id}: no leg with a known price`);
  const anchorPx = (e) => (usdLeg != null ? 1 : jpydfPx[e]);
  const pfees = logs.filter((l) => l.topics[0] === T.PFEE).map((l) => { const v = Number(L.uint(l.data, 0)); return { block: parseInt(l.blockNumber, 16), fee0: v & 0xfff, fee1: (v >> 12) & 0xfff }; });
  const protocolFeeAt = (b, zeroForOne) => { const x = pfees.filter((f) => f.block <= b).pop(); return x ? (zeroForOne ? x.fee0 : x.fee1) : 0; };
  let chart = [];
  if (p.defillamaPool) chart = (await (await fetch(`https://yields.llama.fi/chart/${p.defillamaPool}`)).json()).data || [];
  const tvlAt = (ts) => { const pts = chart.filter((x) => Date.parse(x.timestamp) / 1000 <= ts); return pts.length ? pts[pts.length - 1].tvlUsd : null; };
  const positions = new Map(); // "tl:tu" -> liquidity (BigInt)
  let sqrtP = Number(L.uint(init.data, 3)) / Q96, li = 0;
  const rows = [];
  for (let e = fromEpoch; e <= EB.toEpoch; e++) {
    const endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
    const epochLogs = logs.filter((x) => EB.epochOfBlock(parseInt(x.blockNumber, 16)) <= e).slice(li);
    li += epochLogs.length;
    // pool price and positions at the end of the epoch
    for (const l of epochLogs) {
      if (l.topics[0] === T.SWAP) sqrtP = Number(L.uint(l.data, 2)) / Q96;
      else if (l.topics[0] === T.MODL) {
        const k = Number(L.int(l.data, 0)) + ":" + Number(L.int(l.data, 1));
        const v = (positions.get(k) || 0n) + L.int(l.data, 2);
        if (v === 0n) positions.delete(k); else positions.set(k, v);
      }
    }
    // human price of token0 in token1, then USD prices of both legs
    const p01 = sqrtP * sqrtP * Math.pow(10, m0.decimals - m1.decimals);
    let px0, px1;
    if (anchor === 1) { px1 = anchorPx(e); px0 = px1 != null ? p01 * px1 : null; }
    else { px0 = anchorPx(e); px1 = px0 != null ? px0 / p01 : null; }
    if (m0.symbol === "JPYdf" && usdLeg != null) jpydfPx[e] = px0;
    if (m1.symbol === "JPYdf" && usdLeg != null) jpydfPx[e] = px1;
    let a0 = 0, a1 = 0;
    for (const [k, liq] of positions) { const [tl, tu] = k.split(":").map(Number); const [x, y] = amounts(Number(liq), tl, tu, sqrtP); a0 += x; a1 += y; }
    const tvlPositions = px0 != null ? (a0 / 10 ** m0.decimals) * px0 + (a1 / 10 ** m1.decimals) * px1 : null;
    let vol = 0, fees = 0, prot = 0, n = 0;
    for (const l of epochLogs.filter((x) => x.topics[0] === T.SWAP && EB.epochOfBlock(parseInt(x.blockNumber, 16)) === e)) {
      const s0 = L.int(l.data, 0), s1 = L.int(l.data, 1), f = Number(L.uint(l.data, 5));
      const usd = anchor === 0 ? Math.abs(L.toNum(s0, m0.decimals)) * px0 : Math.abs(L.toNum(s1, m1.decimals)) * px1;
      const zeroForOne = s0 < 0n;
      vol += usd; fees += usd * f / 1e6; prot += usd * protocolFeeAt(parseInt(l.blockNumber, 16), zeroForOne) / 1e6; n++;
    }
    const llamaTvl = tvlAt(endTs);
    const tvl = p.defillamaPool ? llamaTvl : tvlPositions;
    const row = { epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch, tvlUsd: tvl != null ? Math.round(tvl) : null,
      tvlPositionsUsd: tvlPositions != null ? Math.round(tvlPositions) : null,
      volumeUsd: +vol.toFixed(2), swapCount: n, totalSwapFeesUsd: +fees.toFixed(2), protocolFeesUsd: +prot.toFixed(2), feesUsd: +(fees - prot).toFixed(2), incentives: [] };
    if (m0.symbol === "JPYdf" || m1.symbol === "JPYdf") row.jpydfPrice = jpydfPx[e] != null ? +jpydfPx[e].toFixed(6) : null;
    rows.push(row);
  }
  console.log(rows.slice(-4).map((r) => `epoch ${r.epoch}: TVL $${r.tvlUsd} (positions $${r.tvlPositionsUsd}), vol $${Math.round(r.volumeUsd)} (${r.swapCount}), fees $${r.feesUsd}${r.jpydfPrice ? ", JPYdf $" + r.jpydfPrice : ""}`).join("\n"), `\nprotocol fee updates: ${JSON.stringify(pfees)}`);
  out.push({ id: p.id, label: p.label, coin: p.coin, chain, dex: "Uniswap v4", address: p.address, poolManager: PM, feePips: fee, hooks, protocolFees: pfees,
    tvlSource: p.defillamaPool ? "defillama" : "positions", tokens: [m0.symbol, m1.symbol], isDex: true, epochRows: rows });
  }
  L.writeJson("pools-univ4.json", { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head, pools: out });
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
