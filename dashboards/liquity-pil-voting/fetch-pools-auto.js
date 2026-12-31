// Venues found by discover-venues.js (2026-12-12): one batch for all of them, whatever the protocol.
//
//   node fetch-pools-auto.js [--daily]                         BOLD venues  -> data/pools-auto.json (data/daily/ with --daily)
//   node fetch-pools-auto.js --side=fork  (FORK_PERIOD=day)    fork venues  -> ../fork-pools-dashboard/data[/daily]/pools-auto.json
//
// No hand-written reader exists for these venues, so the method is generic, from two free sources:
//   - DefiLlama yields (`/chart/<pool>`, daily): TVL, base APY (the fee or lending yield) and reward APY; for lending
//     markets also `/lendBorrow`: amount borrowed and borrow APY now. Their history (`/chartLendBorrow`) needs a paid key
//     since late December 2026, so each run adds today's reading to data/auto-borrow-history.json.
//     A pool DefiLlama stopped updating (it drops those under $10k) is not carried forward for more than STALE_DAYS.
//   - GeckoTerminal (`/ohlcv/day`, about the last 6 months): daily swap volume of DEX pools.
// Per day: LP fees = volume × the pool's fee tier when both are known, else TVL × base APY / 365 (DefiLlama derives
// that APY from the same volume); other incentives = TVL × reward APY / 365; lender revenue = TVL × base APY / 365.
// TVL = DefiLlama's daily TVL, or, for a pool DefiLlama does not list, the TVL GeckoTerminal showed at each
// discovery run (data/venue-registry.json `tvlSnapshots`, carried forward). Protocol fee cuts are not known here:
// LP fees are the whole fee. No PIL (no auto venue is a PIL initiative; a new initiative gets a hand-written batch).
// Rows are written in the format of the side's other batches, epochs or days.

const fs = require("fs");
const path = require("path");

process.chdir(__dirname);
const SIDE = (process.argv.find((a) => a.startsWith("--side=")) || "--side=bold").slice(7);
const DAILY = process.argv.includes("--daily") || (SIDE === "fork" && process.env.FORK_PERIOD === "day");
const START = 1746662400; // epoch 1 / day 1: 2025-05-08 00:00 UTC
const DAY = 86400;
const STALE_DAYS = 3;
const BORROW_FILE = "data/auto-borrow-history.json"; // { venue id: { day index: [debt $, borrow APY %, reward APY % or null] } }
const LEN = DAILY ? DAY : 7 * DAY;
const PER_YEAR = DAILY ? 365 : 52;
const FORK_DATA = path.join(__dirname, "..", "fork-pools-dashboard", "data");
const OUT = SIDE === "fork" ? path.join(FORK_DATA, DAILY ? "daily" : "", "pools-auto.json") : path.join("data", DAILY ? "daily" : "", "pools-auto.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dayOf = (ts) => Math.floor((ts - START) / DAY) + 1;
const periodOf = (ts) => Math.floor((ts - START) / LEN) + 1;
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const CHAIN_NAME = { ethereum: "Ethereum", optimism: "Optimism", base: "Base", arbitrum: "Arbitrum", sonic: "Sonic", hyperevm: "HyperEVM", flare: "Flare" };

async function getJson(url, headers) {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(url, { headers: headers || {} });
      if (r.status === 429) { await sleep(20000); continue; }
      if (r.status === 404) return null;
      if (r.ok) return r.json();
    } catch (e) { /* retry */ }
    await sleep(3000 * (i + 1));
  }
  throw new Error("no answer: " + url);
}
let lastGt = 0;
async function gt(p) {
  const wait = lastGt + 2200 - Date.now();
  if (wait > 0) await sleep(wait);
  lastGt = Date.now();
  return getJson("https://api.geckoterminal.com/api/v2" + p, { accept: "application/json" });
}

// Debt and borrow rate per day: what earlier runs stored, plus today's reading
let lendNow = null;
async function borrowHistory(id, v) {
  const all = fs.existsSync(BORROW_FILE) ? JSON.parse(fs.readFileSync(BORROW_FILE, "utf8")) : {};
  const h = (all[id] = all[id] || {});
  lendNow = lendNow || (await getJson("https://yields.llama.fi/lendBorrow"));
  const x = (lendNow || []).find((y) => y.pool === v.llama);
  if (x) {
    h[dayOf(Date.now() / 1000)] = [x.totalBorrowUsd, x.apyBaseBorrow, x.apyRewardBorrow];
    fs.writeFileSync(BORROW_FILE, JSON.stringify(all));
  } else console.warn(`${id}: not in DefiLlama's lendBorrow list, debt and borrow rate stay at the last reading`);
  return h;
}

// One entry per UTC day: { tvl, vol, apyBase, apyReward, debt, rateB, rewB }
async function dailySeries(id, v) {
  const days = new Map();
  const at = (d) => { if (!days.has(d)) days.set(d, {}); return days.get(d); };
  if (v.llama) {
    const c = await getJson("https://yields.llama.fi/chart/" + v.llama);
    for (const x of (c && c.data) || []) { // several readings a day: the last one wins
      const o = at(dayOf(Date.parse(x.timestamp) / 1000));
      o.tvl = x.tvlUsd; o.apyBase = x.apyBase; o.apyReward = x.apyReward;
    }
    if (v.kind === "lending") {
      for (const [d, x] of Object.entries(await borrowHistory(id, v))) Object.assign(at(+d), { debt: x[0], rateB: x[1], rewB: x[2] });
    }
  }
  if (v.kind === "dex" && v.net && v.address) {
    const o = await gt(`/networks/${v.net}/pools/${v.address}/ohlcv/day?limit=1000&currency=usd`);
    for (const x of (o && o.data && o.data.attributes.ohlcv_list) || []) at(dayOf(x[0])).vol = +x[5] || 0;
    // GeckoTerminal has no candle on a day without trade: inside the covered span, such a day traded 0
    const ds = [...days.keys()].filter((d) => days.get(d).vol != null);
    if (ds.length) for (let d = Math.min(...ds); d <= dayOf(Date.now() / 1000); d++) if (at(d).vol == null) at(d).vol = 0;
  }
  // GeckoTerminal's TVL at each discovery run: the only source for a pool DefiLlama does not list, and the one that takes
  // over when DefiLlama stops updating a DEX pool (Uniswap v4 BOLD/USDC 0.001 %: $231,910 shown for weeks after it emptied)
  const lastLlama = v.llama ? Math.max(0, ...[...days.keys()].filter((d) => days.get(d).tvl != null)) : 0;
  const over = v.llama && lastLlama + STALE_DAYS < dayOf(Date.now() / 1000);
  if (!v.llama || (over && v.kind === "dex")) for (const s of v.tvlSnapshots || []) {
    const d = dayOf(Date.parse(s.d + "T00:00:00Z") / 1000);
    if (d > lastLlama) at(d).tvl = s.tvl;
  }
  days.snapshots = !!over && v.kind === "dex"; // readings a week apart: carried until the next one
  return days;
}

function rowsFor(v, days, cutTs) {
  const dayList = [...days.keys()].filter((d) => d >= 1).sort((a, b) => a - b);
  if (!dayList.length) return [];
  const firstDay = dayList[0], lastDay = dayOf(cutTs - 1);
  // carry TVL / debt / rates forward over days without a reading (snapshots: until the next one; DefiLlama: gaps)
  // but not past STALE_DAYS after DefiLlama's last reading: a pool it dropped would show its last TVL for ever
  const lastRead = v.llama && !days.snapshots ? Math.max(...dayList.filter((d) => days.get(d).tvl != null)) : Infinity;
  if (lastRead + STALE_DAYS < lastDay) console.warn(`${v.label}: no DefiLlama reading for ${lastDay - lastRead} days`);
  let prev = {};
  const filled = new Map();
  for (let d = firstDay; d <= lastDay; d++) {
    const o = { ...(days.get(d) || {}) };
    for (const k of ["tvl", "apyBase", "apyReward", "debt", "rateB", "rewB"]) if (o[k] == null && prev[k] != null) o[k] = prev[k];
    if (d > lastRead + STALE_DAYS) { prev = {}; for (const k of ["tvl", "apyBase", "apyReward", "debt", "rateB", "rewB"]) o[k] = null; }
    else prev = o;
    filled.set(d, o);
  }
  const flows = (o) => {
    const tvl = o.tvl || 0;
    let fees = null;
    if (v.kind === "dex") fees = o.vol != null && v.feeRate != null ? o.vol * v.feeRate : o.apyBase != null ? tvl * o.apyBase / 100 / 365 : null;
    else fees = tvl * (o.apyBase || 0) / 100 / 365;
    return { fees, oth: tvl * (o.apyReward || 0) / 100 / 365, incB: (o.debt || 0) * (o.rewB || 0) / 100 / 365 };
  };
  const rows = [];
  for (let i = periodOf(START + (firstDay - 1) * DAY); START + (i - 1) * LEN < cutTs; i++) {
    const s = START + (i - 1) * LEN, e = s + LEN;
    const ds = [];
    for (let d = dayOf(s); d < dayOf(e) && d <= lastDay; d++) if (filled.has(d)) ds.push(filled.get(d));
    if (!ds.length) continue;
    const lastOf = (k) => { for (let j = ds.length - 1; j >= 0; j--) if (ds[j][k] != null) return ds[j][k]; return null; };
    const sum = (f) => { const xs = ds.map(f).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
    const tvl = lastOf("tvl");
    const vol = v.kind === "dex" ? sum((o) => o.vol) : null;
    const fees = sum((o) => flows(o).fees), oth = sum((o) => flows(o).oth) || 0;
    const rateKnown = ds.filter((o) => o.rateB != null);
    const borrowRate = rateKnown.length ? rateKnown.reduce((a, o) => a + o.rateB, 0) / rateKnown.length / 100 : null;
    const total = fees != null ? fees + oth : null;
    if (SIDE === "fork") {
      const row = { epoch: i, startsAt: s, endsAt: e, inProgress: e > cutTs, tvlUsd: tvl == null ? null : Math.round(tvl), feesUsd: r2(fees), incentives: oth > 0 ? [{ token: "rewards", usd: r2(oth), note: "DefiLlama reward APY × TVL" }] : [] };
      if (v.kind === "dex") row.volumeUsd = r2(vol);
      if (v.kind === "lending") { row.borrowApr = borrowRate; row.debtUsd = lastOf("debt"); }
      rows.push(row);
      continue;
    }
    const row = { epoch: i, startsAt: s, endsAt: e, tvlUsd: tvl == null ? null : Math.round(tvl) };
    if (v.kind === "dex") Object.assign(row, { volumeUsd: r2(vol), swapCount: null, volumeToTvlMonthly: tvl > 0 && vol != null ? +(vol * (30 * DAY / LEN) / tvl).toFixed(3) : null, totalSwapFeesUsd: r2(fees) });
    Object.assign(row, { feesUsd: r2(fees), pilUsd: 0, otherIncentivesUsd: r2(oth), totalRevenueUsd: r2(total), revenuePerDollarPil: null,
      estApr: total != null && tvl > 0 ? +(total * PER_YEAR / tvl).toFixed(4) : null });
    if (v.kind === "lending") Object.assign(row, { debtUsd: lastOf("debt") == null ? null : Math.round(lastOf("debt")), borrowRate, pilBorrowersUsd: 0, incentivesBorrowersUsd: r2(sum((o) => flows(o).incB)) || 0 });
    rows.push(row);
  }
  return rows;
}

(async () => {
  const reg = fs.existsSync("data/venue-registry.json") ? JSON.parse(fs.readFileSync("data/venue-registry.json", "utf8")) : { venues: {} };
  // BOLD rows stop at the governance snapshot, like every other BOLD batch; fork rows at the time of the run
  const gov = SIDE === "bold" && fs.existsSync("data/pil-voting-data.json") ? JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8")) : null;
  const cutTs = Math.floor((gov ? Date.parse(gov.generatedAt) : Date.now()) / 1000);
  const venues = Object.entries(reg.venues).filter(([, v]) => v.side === SIDE && v.status === "active");
  const pools = [];
  for (const [id, v] of venues) {
    try {
      const rows = rowsFor(v, await dailySeries(id, v), cutTs);
      const base = { id, label: v.label, chain: SIDE === "fork" ? v.chain : CHAIN_NAME[v.chain] || v.chain, address: v.address, auto: { addedAt: v.addedAt, source: v.llama ? (v.kind === "dex" ? "DefiLlama + GeckoTerminal" : "DefiLlama") : "GeckoTerminal" }, url: v.url };
      if (SIDE === "fork") pools.push({ ...base, coin: v.coin, dex: v.dex, tokens: v.tokens || [], isDex: v.kind === "dex", epochRows: rows });
      else pools.push({ ...base, pilInitiative: null, ...(v.kind === "dex" ? {} : { isDex: false }), ...(v.kind === "lending" ? { borrowSide: true } : {}), epochRows: rows });
      const last = rows[rows.length - 1];
      console.log(`${id}: ${rows.length} ${DAILY ? "days" : "epochs"}, last TVL ${last ? "$" + Math.round(last.tvlUsd || 0).toLocaleString("en-US") : "n/a"}`);
    } catch (e) {
      console.error(`${id}: ${e.message} (left out of this run)`);
      process.exitCode = 1;
    }
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date(cutTs * 1000).toISOString(), pools }, null, 1));
  console.log(`${OUT}: ${pools.length} venue(s)`);
})().catch((e) => { console.error(e.stack); process.exit(1); });
