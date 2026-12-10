// Borrow side of the lending markets (batch 9, added 2026-10-22)
//
// The BOLD pools table now splits the non-DEX rows into "Lending" (someone borrows in that market) and
// "Vault" (nobody does). For each lending market this batch reads, per epoch, what borrowers pay - the
// gross borrow rate, before any incentive - and how much is borrowed. Incentives paid to borrowers are
// NOT read here: they come with each market's own batch (Inverse FiRM's Merkl BOLD in
// fetch-pools-inverse.js, `incentivesBorrowersUsd`), and the page nets them off the rate.
//
// One rate per market, read the way its own app shows it (each checked live on 2026-10-22):
// - Euler Liquity Hub BOLD (eBOLD-1): EVK `interestRate()` = per-second borrow rate in 1e27, shown as an
//   APY by app.euler.finance -> exp(rate x year) - 1 (2.35 % on 10-22). Debt = `totalBorrows()` (BOLD).
// - Tangent Curve BOLD/USDC: the market's rate lives in its IRCalculator (`irCalculator()` on the market):
//   `irCheckpoints(market).ir` = continuously compounded rate in 1e18, last updated at the checkpoint
//   (4.35 % -> app "Borrow APY" 4.44 %, so exp(ir) - 1). Debt = `totalDebtShares()` x
//   `debtIndexes(market)` / 1e27 (USG, ~$1).
// - Flexmeow ysyBOLD/USDC: Vyper trove manager, `total_weighted_debt()` / `total_debt()` = debt-weighted
//   average of the borrowers' own annual rates, in units of 1e-6 (`one_pct()` = 10,000) - 2.899 % on
//   10-22, equal to the `avg_borrow_rate` of api.flexmeow.com. Simple rate (no compounding shown). Debt is
//   already in pools-vaults.json.
// - Asymmetry ysyBOLD/USDaf (Liquity V2 fork): ActivePool `(aggWeightedDebtSum() +
//   aggWeightedBatchManagementFeeSum()) / aggRecordedDebt()` = debt-weighted average interest rate plus the
//   batch managers' fees, 1e18 (0.60 % on 10-22). Debt is already in pools-asymmetry.json.
// - Inverse Finance FiRM ysyBOLD/DOLA: fixed-rate borrowing paid in DBR (1 DBR = the right to borrow 1 DOLA
//   for a year), so the rate is the DBR price in $ - DefiLlama 4-hourly prices averaged over the part of
//   the epoch when the market had debt. Debt (and its time-weighted average) is in pools-inverse.json.
// - Euler Liquity Hub sBOLD (esBOLD-1, added the same day): nobody can borrow sBOLD from this vault (empty
//   LTVList, no interest rate model) - it is collateral, for BOLD (eBOLD-1) and USDC (eUSDC-42). Read like the
//   ysyBOLD rows, where the depositor is the borrower: Debt = what the accounts holding esBOLD-1 owe to eBOLD-1
//   and eUSDC-42 (`debtOf`), split pro rata of collateral value when an account also posts eBOLD-1 or a PT;
//   rate = those debts' eBOLD-1 / eUSDC-42 APYs, debt-weighted (eBOLD-1's when nothing is borrowed). Accounts =
//   every Borrow on those two vaults that also received esBOLD-1 shares (Transfer), read with one Multicall3
//   per block.
//
// Rate of an epoch = average of the readings at the epoch's start and end blocks (one reading when the
// market did not exist yet at the start). Pinned to data/pil-voting-data.json's generatedAt like the other
// batches; run after fetch-data.js and the pools batches. splice-live-data.js merges the result into
// POOLS_DATA rows as `borrowRate` (and `debtUsd` where the batch had none).
//
// Run: node fetch-borrow-rates.js
// Output: data/borrow-rates.json

const fs = require("fs");
const { ethCall, findBlockAtTimestamp, getAnchor, fetchJson, snapshotTs } = require("./lib-onchain");

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;
const YEAR = 365 * 86400;
function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }
const hex = (n) => "0x" + n.toString(16);
const addrArg = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

const EULER_BOLD = "0xC1C51C5c9EfaF0c485Aa1097AE9690B5e102975A";
const TANGENT_MARKET = "0xC9c80e8481c2B6f979AFc155bc3F979cfAD19c56";
const FLEX_TROVE_MANAGER = "0xadf4e0226d59aac20272023c04b4dcf5ade7fc6e";
const ASYM_ACTIVE_POOL = "0xB87E1e1c4CC2DEcaDa13025a8DC8A94bdB77fB63";
const DBR = "ethereum:0xAD038Eb671c44b853887A7E32528FaB35dC5D710";
const SEL = {
  interestRate: "0x7c3a00fd", totalBorrows: "0x47bd3718", // Euler EVK
  irCalculator: "0xa043d6d7", totalDebtShares: "0x1b859e41", irCheckpoints: "0xa76ad68e", debtIndexes: "0xfb97fd3b", // Tangent
  totalWeightedDebt: "0xfac7aae5", totalDebt: "0x31dc3ca8", // Flexmeow
  aggWeightedDebtSum: "0x42635a95", aggWeightedBatchManagementFeeSum: "0x10a985c1", aggRecordedDebt: "0x8d5c1d4c", // Liquity V2 ActivePool
  balanceOf: "0x70a08231", debtOf: "0xd283e75f", convertToAssets: "0x07a2d13a", // Euler esBOLD-1 accounts
};

async function readWords(to, data, blockTag) {
  try {
    const r = await ethCall(to, data, blockTag);
    if (!r || r === "0x") return null;
    return r.slice(2).match(/.{64}/g).map((w) => BigInt("0x" + w));
  } catch {
    return null; // reverts before the contract existed
  }
}
const read1 = async (to, data, blockTag) => { const w = await readWords(to, data, blockTag); return w ? w[0] : null; };

// Multicall3 aggregate3((address target, bool allowFailure, bytes callData)[]) -> (bool success, bytes data)[].
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const w32 = (n) => BigInt(n).toString(16).padStart(64, "0");
async function multicall(calls, blockTag) {
  const tuples = calls.map(({ target, data }) => {
    const body = data.replace(/^0x/, "");
    return addrArg(target) + w32(1) + w32(0x60) + w32(body.length / 2) + body.padEnd(Math.ceil(body.length / 64) * 64, "0");
  });
  let offset = calls.length * 32;
  const offsets = tuples.map((t) => { const o = offset; offset += t.length / 2; return w32(o); });
  const r = await ethCall(MULTICALL3, "0x82ad56cb" + w32(0x20) + w32(calls.length) + offsets.join("") + tuples.join(""), blockTag);
  const h = r.slice(2), word = (i) => BigInt("0x" + h.slice(i * 64, i * 64 + 64));
  const arr = Number(word(0)) / 32, n = Number(word(arr));
  return [...Array(n)].map((_, i) => {
    const t = arr + 1 + Number(word(arr + 1 + i)) / 32;
    const ok = word(t) === 1n, d = t + Number(word(t + 1)) / 32, len = Number(word(d));
    return ok && len >= 32 ? BigInt("0x" + h.slice((d + 1) * 64, (d + 1) * 64 + 64)) : null;
  });
}

// Euler Liquity Hub: the accounts that may hold debt backed by esBOLD-1 (filled in main(), see the header).
const EULER = {
  esBOLD: "0xEc91B109817b20d4Ebd364A181666327194763F0", eBOLD: EULER_BOLD, eUSDC: "0xc6137bc1378c2396051e06417704d31615f77cb9",
  sBOLD: "0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11",
  ePTs: ["0x5e4cfce564d741373bd0078cb256e94696354c46", "0x5bca378719ad01bb8e490d09e2326edfee66b954"],
  firstBlock: 22680000, accounts: [],
};
async function findEulerSboldAccounts(toBlock) {
  const { rpcCall } = require("./lib-onchain");
  const logs = async (address, topic) => {
    const out = [];
    for (let from = EULER.firstBlock; from <= toBlock; from += 500000) {
      out.push(...await rpcCall("eth_getLogs", [{ address, topics: [topic], fromBlock: hex(from), toBlock: hex(Math.min(toBlock, from + 499999)) }]));
    }
    return out;
  };
  const BORROW = "0xcbc04eca7e9da35cb1393a6135a199ca52e450d5e9251cbd99f7847d33a36750";
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const borrowers = new Set();
  for (const v of [EULER.eBOLD, EULER.eUSDC]) for (const l of await logs(v, BORROW)) borrowers.add("0x" + l.topics[1].slice(-40));
  const holders = new Set((await logs(EULER.esBOLD, TRANSFER)).map((l) => "0x" + l.topics[2].slice(-40)));
  return [...borrowers].filter((a) => holders.has(a));
}

// One reading per market at a block: { rate, debtUsd } or null when the market wasn't live / had no debt.
const READERS = {
  // "euler-liquity-hub-bold" (eBOLD-1 as a lending market) removed on 2026-10-29 with the venue (~$500 TVL left);
  // eBOLD-1's rate is still read below, inside the esBOLD-1 reader, for the debt its depositors owe.
  "tangent-curve-bold-usdc": async (b) => {
    const calc = await read1(TANGENT_MARKET, SEL.irCalculator, b);
    if (calc == null) return null;
    const calcAddr = "0x" + calc.toString(16).padStart(40, "0");
    const [cp, idx, shares] = await Promise.all([
      readWords(calcAddr, SEL.irCheckpoints + addrArg(TANGENT_MARKET), b),
      read1(calcAddr, SEL.debtIndexes + addrArg(TANGENT_MARKET), b),
      read1(TANGENT_MARKET, SEL.totalDebtShares, b),
    ]);
    if (!cp || idx == null || shares == null) return null;
    return { rate: Math.exp(Number(cp[0]) / 1e18) - 1, debtUsd: (Number(shares) / 1e18) * (Number(idx) / 1e27) };
  },
  "flexmeow-ysybold-usdc": async (b) => {
    const [w, d] = await Promise.all([read1(FLEX_TROVE_MANAGER, SEL.totalWeightedDebt, b), read1(FLEX_TROVE_MANAGER, SEL.totalDebt, b)]);
    if (w == null || d == null || d === 0n) return null;
    return { rate: Number(w) / Number(d) / 1e6, debtUsd: Number(d) / 1e6 };
  },
  "asymmetry-ysybold-usdaf": async (b) => {
    const [w, f, d] = await Promise.all([
      read1(ASYM_ACTIVE_POOL, SEL.aggWeightedDebtSum, b),
      read1(ASYM_ACTIVE_POOL, SEL.aggWeightedBatchManagementFeeSum, b),
      read1(ASYM_ACTIVE_POOL, SEL.aggRecordedDebt, b),
    ]);
    if (w == null || d == null || d === 0n) return null;
    return { rate: (Number(w) + Number(f || 0n)) / Number(d) / 1e18, debtUsd: Number(d) / 1e18 };
  },
  "euler-liquity-hub-sbold": async (b) => {
    const one = w32(10n ** 18n);
    const head = [
      { target: EULER.eBOLD, data: SEL.interestRate }, { target: EULER.eUSDC, data: SEL.interestRate },
      { target: EULER.esBOLD, data: SEL.convertToAssets + one }, { target: EULER.sBOLD, data: SEL.convertToAssets + one },
      { target: EULER.eBOLD, data: SEL.convertToAssets + one },
    ];
    const per = (a) => [
      { target: EULER.esBOLD, data: SEL.balanceOf + addrArg(a) }, { target: EULER.eBOLD, data: SEL.balanceOf + addrArg(a) },
      ...EULER.ePTs.map((v) => ({ target: v, data: SEL.balanceOf + addrArg(a) })),
      { target: EULER.eBOLD, data: SEL.debtOf + addrArg(a) }, { target: EULER.eUSDC, data: SEL.debtOf + addrArg(a) },
    ];
    const res = await multicall([...head, ...EULER.accounts.flatMap(per)], b);
    const [rB, rU, esShare, sboldPx, eBoldShare] = res;
    if (esShare == null || rB == null) return null;
    const apy = (r) => (r == null ? 0 : Math.exp((Number(r) / 1e27) * YEAR) - 1);
    const rateB = apy(rB), rateU = apy(rU);
    const esPx = (Number(esShare) / 1e18) * (Number(sboldPx) / 1e18), eBoldPx = Number(eBoldShare) / 1e18;
    let debt = 0, weighted = 0;
    EULER.accounts.forEach((_, i) => {
      const [es, eb, pt1, pt2, dB, dU] = res.slice(head.length + i * 6, head.length + i * 6 + 6).map((x) => Number(x || 0n));
      const sbold = (es / 1e18) * esPx;
      const debtB = dB / 1e18, debtU = dU / 1e6;
      if (!sbold || !(debtB + debtU)) return;
      const share = sbold / (sbold + (eb / 1e18) * eBoldPx + (pt1 + pt2) / 1e18); // PTs taken at ~1 BOLD
      debt += (debtB + debtU) * share;
      weighted += (debtB * rateB + debtU * rateU) * share;
    });
    return { rate: debt > 0 ? weighted / debt : rateB, debtUsd: debt };
  },
};

function poolRows(id) {
  const dir = PERIOD.DAILY ? "data/daily" : "data";
  for (const f of fs.readdirSync(dir).filter((x) => /^pools-.*\.json$/.test(x))) {
    const p = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")).pools.find((pp) => pp.id === id);
    if (p) return p.epochRows;
  }
  throw new Error(`pool ${id} not found in data/pools-*.json`);
}
const r4 = (x) => Math.round(x * 1e6) / 1e6;

async function main() {
  const anchor = await getAnchor();
  const lastTs = Math.min(snapshotTs(), anchor.ts);
  console.log(`snapshot ${new Date(lastTs * 1000).toISOString()}, epoch ${epochOf(lastTs)}`);
  const out = { generatedAt: new Date().toISOString(), snapshotAt: new Date(lastTs * 1000).toISOString(), pools: {} };

  // Epoch-end blocks, shared by the onchain markets (end of e-1 = start of e).
  const blockCache = {};
  const blockAtEnd = async (e) => {
    if (!(e in blockCache)) blockCache[e] = hex(await findBlockAtTimestamp(Math.min(epochEndTs(e), lastTs), anchor));
    return blockCache[e];
  };

  // sBOLD drained on 2026-11-18 12:32 UTC (block 26441965): Euler esBOLD-1 and Pendle sBOLD removed 2026-11-19: the esBOLD-1 reader is no longer run.
  delete READERS["euler-liquity-hub-sbold"];

  for (const [id, reader] of Object.entries(READERS)) {
    const epochs = poolRows(id).map((r) => r.epoch);
    const byEpoch = {};
    const ends = {};
    for (const e of [epochs[0] - 1, ...epochs]) ends[e] = await reader(await blockAtEnd(e));
    for (const e of epochs) {
      const a = ends[e - 1], b = ends[e];
      if (!b && !a) continue;
      const rates = [a, b].filter(Boolean).map((x) => x.rate);
      byEpoch[e] = { borrowRate: r4(rates.reduce((s, x) => s + x, 0) / rates.length), debtUsd: b ? Math.round(b.debtUsd) : null };
    }
    out.pools[id] = { byEpoch };
    const last = Object.entries(byEpoch).slice(-3).map(([e, v]) => `ep${e} ${(v.borrowRate * 100).toFixed(2)}% on $${v.debtUsd}`).join(", ");
    console.log(`${id}: ${Object.keys(byEpoch).length} epochs - ${last}`);
  }

  // Inverse FiRM: DBR price, averaged over the part of each epoch when the market had debt.
  {
    const id = "inverse-firm-ysybold";
    const rows = poolRows(id);
    const firstTs = rows.length ? Date.parse(JSON.parse(fs.readFileSync(PERIOD.out("data/pools-inverse.json"), "utf8")).pools[0].firstDepositAt) / 1000 : null;
    const byEpoch = {};
    if (firstTs) {
      const start = firstTs - 4 * 3600;
      const span = Math.ceil((lastTs - start) / 14400) + 2;
      const chart = await fetchJson(`https://coins.llama.fi/chart/${DBR}?start=${start}&span=${span}&period=4h&searchWidth=4h`);
      const prices = chart.coins[DBR].prices;
      for (const r of rows) {
        const e0 = Math.max(epochStartTs(r.epoch), firstTs), e1 = Math.min(epochEndTs(r.epoch), lastTs);
        const inWin = prices.filter((p) => p.timestamp >= e0 && p.timestamp <= e1);
        const pts = inWin.length ? inWin : prices.filter((p) => p.timestamp <= e1).slice(-1);
        if (!pts.length) continue;
        byEpoch[r.epoch] = { borrowRate: r4(pts.reduce((s, p) => s + p.price, 0) / pts.length), dbrPricePoints: pts.length };
      }
    }
    out.pools[id] = { byEpoch };
    console.log(`${id}: ${Object.entries(byEpoch).map(([e, v]) => `ep${e} DBR $${v.borrowRate.toFixed(4)} (${v.dbrPricePoints} pts)`).join(", ")}`);
  }

  fs.writeFileSync(PERIOD.out("data/borrow-rates.json"), JSON.stringify(out, null, 2));
  console.log("Wrote data/borrow-rates.json");
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
