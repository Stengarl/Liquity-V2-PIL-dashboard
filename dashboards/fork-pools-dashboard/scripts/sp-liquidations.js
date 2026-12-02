// Liquidation revenues of a Liquity V2 Stability Pool (added 2026-11-05), shared by scripts/fetch-sp.js (forks) and
// ../liquity-pil-voting/fetch-pools-liquity-sp.js (Liquity V2's own pools).
//
// When a trove is liquidated, the pool burns `_debtOffsetBySP` of its stablecoin and receives `_collSentToSP` of
// collateral (after the liquidator's gas compensation, before the borrower's surplus, which is not the pool's).
// TroveManager emits, per liquidation call (one event for a whole batch):
//   Liquidation(_debtOffsetBySP, _debtRedistributed, _boldGasCompensation, _collGasCompensation, _collSentToSP,
//               _collRedistributed, _collSurplus, _L_ETH, _L_boldDebt, _price)
// with `_price` the branch oracle price (stablecoin per collateral unit, 18 decimals) used for that liquidation.
// Liquidation revenue = _collSentToSP × _price − _debtOffsetBySP, in stablecoin units: the premium depositors get
// on the conversion, valued at the liquidation's own price (it can be negative if a trove was liquidated under
// 100 % collateral).
//
// Finding the events:
//  - "logs": eth_getLogs on the TroveManager over the whole range (Ethereum, Base, Flare: cheap chunks).
//  - "bisect" (HyperEVM, where logs come 1,000 blocks at a time): StabilityPool.P() only changes when the pool
//    absorbs a liquidation, so P is read at both ends of each epoch, ranges where it moved are halved down to the
//    single blocks where it changed, and only those blocks' logs are fetched (~20 calls per liquidation instead of
//    ~45,000 for a full scan).
// Results are cached per pool ({ scannedTo, events: [[block, debtOffset, collSent, price]] }), so later runs only
// look at new blocks.

const L = require("./lib");
const k = require("../../../shared/keccak");
const sel = (s) => "0x" + k.keccak256(s).slice(0, 8);

const LIQUIDATION = "0x" + k.keccak256("Liquidation(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)");
const w = (data, i) => BigInt("0x" + data.slice(2 + 64 * i, 66 + 64 * i));
const decode = (l) => [parseInt(l.blockNumber, 16), w(l.data, 0).toString(), w(l.data, 4).toString(), w(l.data, 9).toString()];

async function troveManagerOf(chain, sp) {
  const r = await L.ethCall(chain, sp, sel("troveManager()"));
  return "0x" + r.slice(26);
}

// Decimals of the branch collateral (FXRP and stXRP on Flare have 6): _collSentToSP is in the token's own units,
// _price is stablecoin per whole token with 18 decimals.
async function collDecimalsOf(chain, sp) {
  const tok = "0x" + (await L.ethCall(chain, sp, sel("collToken()"))).slice(26);
  return Number(BigInt(await L.ethCall(chain, tok, sel("decimals()"))));
}

// Blocks in (a, b] where P changed, given P(a) and P(b).
async function changeBlocks(chain, sp, a, b, pa, pb, out) {
  if (pa === pb) return;
  if (b - a === 1) { out.push(b); return; }
  const m = Math.floor((a + b) / 2);
  const pm = await L.ethCall(chain, sp, sel("P()"), m);
  await changeBlocks(chain, sp, a, m, pa, pm, out);
  await changeBlocks(chain, sp, m, b, pm, pb, out);
}

// cache: { scannedTo, events } (mutated). `bounds`: block boundaries to check P at in bisect mode (epoch firsts).
async function updateLiquidations(chain, sp, tm, cache, fromBlock, toBlock, { mode = "logs", bounds = [] } = {}) {
  cache.events ??= [];
  const from = cache.scannedTo != null ? cache.scannedTo + 1 : fromBlock;
  if (from > toBlock) return cache;
  if (mode === "logs") {
    const logs = await L.getLogs(chain, { address: tm, topics: [LIQUIDATION] }, from, toBlock, { conc: chain === "base" ? 3 : 4 });
    cache.events.push(...logs.map(decode));
  } else {
    const pts = [...new Set([from - 1, ...bounds.filter((b) => b > from && b < toBlock), toBlock])].sort((x, y) => x - y);
    const Ps = [];
    for (let i = 0; i < pts.length; i += 10) Ps.push(...(await Promise.all(pts.slice(i, i + 10).map((b) => L.ethCall(chain, sp, sel("P()"), b)))));
    const blocks = [];
    const segs = [];
    for (let i = 1; i < pts.length; i++) if (Ps[i] !== Ps[i - 1]) segs.push(i);
    for (let i = 0; i < segs.length; i += 5) {
      await Promise.all(segs.slice(i, i + 5).map(async (j) => { const o = []; await changeBlocks(chain, sp, pts[j - 1], pts[j], Ps[j - 1], Ps[j], o); blocks.push(...o); }));
    }
    for (const b of blocks.sort((x, y) => x - y)) {
      const hex = "0x" + b.toString(16);
      const logs = await L.rpc(chain, "eth_getLogs", [{ address: tm, topics: [LIQUIDATION], fromBlock: hex, toBlock: hex }]);
      cache.events.push(...logs.map(decode));
    }
  }
  cache.events.sort((x, y) => x[0] - y[0]);
  cache.scannedTo = toBlock;
  return cache;
}

// Sum over the events in [b0, b1]: { gain, debtOffset, collSent, count } in stablecoin / collateral units.
function liquidationSums(events, b0, b1, collDecimals = 18) {
  let gain = 0, debt = 0, coll = 0, count = 0;
  for (const [b, d, c, p] of events || []) {
    if (b < b0 || b > b1) continue;
    const dN = Number(d) / 1e18, cN = Number(c) / 10 ** collDecimals, pN = Number(p) / 1e18;
    if (dN === 0 && cN === 0) continue; // fully redistributed: nothing went through the pool
    gain += cN * pN - dN; debt += dN; coll += cN; count++;
  }
  return { gain, debtOffset: debt, collSent: coll, count };
}

module.exports = { LIQUIDATION, troveManagerOf, collDecimalsOf, updateLiquidations, liquidationSums };
