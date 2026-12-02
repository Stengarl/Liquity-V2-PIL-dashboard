// HypurrFi feUSD lending market (Aave v3 fork on HyperEVM). Not a DEX: no volume.
// TVL = feUSD supplied (hyfeUSD totalSupply) at each epoch end × feUSD price.
// Lender revenue ("LP fees") = growth of the reserve's liquidityIndex over the epoch × the supply at the
// start of the epoch (the ERC-4626 share-price method used for the vaults of the PIL dashboard): interest
// actually credited to suppliers. Its Merkl campaigns (Aug 2025) paid HypurrScore points, which have no $
// value: not counted.
//
// Run: node scripts/fetch-hypurrfi.js    Output: data/pools-hypurrfi.json

const L = require("./lib");
const { epochBlocks } = require("./epochs");
const { POOLS, COINS } = require("./pools-config");

(async () => {
  const p = POOLS.find((x) => x.family === "aave");
  const chain = p.chain;
  const nowTs = Math.floor(Date.now() / 1000);
  // first epoch with supply: search from epoch 1
  const EB = await epochBlocks(chain, 1, nowTs);
  const fe = COINS.feUSD.address;
  const px = await L.priceSeries(`hyperliquid:${fe}`, L.epochStart(1), nowTs);
  const reserve = async (b) => {
    try {
      const r = await L.ethCall(chain, p.pool, "0x35ea6a75" + L.pad(fe), b);
      const ts = await L.ethCall(chain, p.address, "0x18160ddd", b);
      if (!r || r === "0x" || !ts || ts === "0x") return null; // market not deployed yet at this block
      const supply = L.toNum(BigInt(ts), 18);
      return { index: Number(L.uint(r, 1)) / 1e27, supplyRate: Number(L.uint(r, 2)) / 1e27, borrowRate: Number(L.uint(r, 4)) / 1e27, supply };
    } catch (err) { if (/revert/i.test(err.message)) return null; throw err; }
  };
  const rows = [];
  let prev = await reserve(EB.first[1]);
  for (let e = 1; e <= EB.toEpoch; e++) {
    const b = EB.lastBlockOf(e), endTs = e < EB.toEpoch ? L.epochEnd(e) : EB.headTs;
    const cur = await reserve(b);
    if (!cur || (!cur.supply && !(prev && prev.supply))) { prev = cur; continue; }
    const price = px.at(endTs) ?? 1;
    const growth = prev && prev.index ? cur.index / prev.index - 1 : 0;
    const fees = (prev ? prev.supply : 0) * growth * price;
    rows.push({ epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === EB.toEpoch,
      tvlUsd: Math.round(cur.supply * price), supplied: +cur.supply.toFixed(2), liquidityIndex: +cur.index.toFixed(9),
      supplyApr: +cur.supplyRate.toFixed(5), borrowApr: +cur.borrowRate.toFixed(5), feesUsd: +fees.toFixed(2), incentives: [] });
    prev = cur;
  }
  console.log(rows.slice(-6).map((r) => `epoch ${r.epoch}: $${r.tvlUsd}, fees $${r.feesUsd}, supply APR ${(r.supplyApr * 100).toFixed(2)}%`).join("\n"));
  L.writeJson("pools-hypurrfi.json", { generatedAt: new Date(EB.headTs * 1000).toISOString(), headBlock: EB.head,
    pools: [{ id: p.id, label: p.label, coin: p.coin, chain, dex: "HypurrFi", address: p.address, isDex: false, epochRows: rows }] });
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
