// Assembles fork-pools.html: the page parts in src/ (style, components shared with the PIL dashboard, this
// page's own code) + one DATA object merged from data/pools-*.json and the incentive files.
//
// Revenue per epoch = LP fees + incentives; APR = revenue / end-of-epoch TVL, annualized over 7 days
// (over the days elapsed for the epoch in progress).
//
// Run: node build.js   (after the fetch scripts, see README.md)

const fs = require("fs");
const path = require("path");
const L = require("./scripts/lib");
const { COINS, POOLS, SP_EXCLUDED } = require("./scripts/pools-config");

const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "data", f), "utf8"));
const exists = (f) => fs.existsSync(path.join(__dirname, "data", f));
const SRC = (f) => fs.readFileSync(path.join(__dirname, "src", f), "utf8");

// ---------- pools ----------
const files = ["pools-univ4.json", "pools-curve-ethereum.json", "pools-v3-flare.json", "pools-aero.json", "pools-aerodrome.json", "pools-curve-hyperevm.json", "pools-v3-hyperevm.json", "pools-hypurrfi.json", "pools-sp.json", "pools-auto.json"];
const loaded = files.filter(exists).map(read);
const missing = files.filter((f) => !exists(f));
if (missing.length) console.warn("missing data files (their pools are left out):", missing.join(", "));
const generatedAtTs = Math.min(...loaded.map((d) => Math.floor(Date.parse(d.generatedAt) / 1000)));
const CURRENT = L.epochOf(generatedAtTs);
const LAST = CURRENT - 1;
const elapsedDays = (generatedAtTs - L.epochStart(CURRENT)) / 86400;

const pools = [];
for (const d of loaded) for (const p of d.pools) {
  const cfg = POOLS.find((c) => c.id === p.id);
  // labels come from the config at fetch time; "USD₮0" is written USDT0 (the ₮ glyph renders poorly in the page font)
  const t0 = (x) => (typeof x === "string" ? x.replace(/USD₮0/g, "USDT0") : x);
  pools.push({ ...p, label: cfg.label, tokens: (p.tokens || []).map(t0), url: cfg.url, created: p.createdAt || cfg.created, epochRows: p.epochRows.map((r) => ({ ...r, incentives: (r.incentives || []).slice() })) });
}
const order = POOLS.map((p) => p.id);
pools.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
const daysOf = (r) => (r.inProgress ? elapsedDays : 7);

// ---------- incentives: Ēnosys APS (onchain) ----------
const enosysNotes = {};
if (exists("incentives-enosys.json")) {
  const inc = read("incentives-enosys.json");
  for (const p of pools.filter((x) => x.chain === "flare")) {
    const byEpoch = inc.aps[p.address] || {};
    for (const r of p.epochRows) {
      const v = byEpoch[r.epoch];
      if (v && v.aps > 0) r.incentives.push({ token: "APS", amount: v.aps, usd: v.apsUsd });
    }
    const db = inc.dualBand[p.address];
    enosysNotes[p.id] = db;
  }
}
// ---------- incentives: Ēnosys rFLR (offchain, current-rate snapshots) ----------
// A snapshot's APR is applied to the epoch it was taken in (days elapsed) and to the epoch before it when that
// one has no snapshot of its own; earlier epochs carry no rFLR figure (Ēnosys publishes no history).
const rflrSnaps = exists("enosys-rflr-snapshots.json") ? read("enosys-rflr-snapshots.json") : [];
const snapByEpoch = {};
rflrSnaps.forEach((s) => { snapByEpoch[s.epoch] = s; }); // latest snapshot of each epoch wins
const rflrEpochs = new Set();
// The APR is turned back into the fixed daily rFLR budget it comes from (APR × the pool's TVL at the time of the
// reading ÷ 365, as the Ēnosys front-end does: CDP/USDT0 = 54k + 36k rFLR/day on 2026-10-20), then that budget is
// spread over the days of each epoch, valued at the FLR price of the reading.
for (const p of pools.filter((x) => x.chain === "flare")) {
  for (const r of p.epochRows) {
    const s = snapByEpoch[r.epoch] || (snapByEpoch[r.epoch + 1] && !snapByEpoch[r.epoch] ? snapByEpoch[r.epoch + 1] : null);
    if (!s || s.apr[p.address] == null) continue;
    const atSnap = p.epochRows.find((x) => x.epoch === s.epoch);
    if (!atSnap || !atSnap.tvlUsd) continue;
    const dailyUsd = s.apr[p.address] * atSnap.tvlUsd / 365;
    const usd = dailyUsd * daysOf(r);
    r.incentives.push({ token: "rFLR", amount: Math.round(usd / s.flrPrice), usd: +usd.toFixed(2), note: Math.round(dailyUsd / s.flrPrice).toLocaleString("en-US") + " rFLR/day, Ēnosys reading of " + s.at.slice(0, 10) });
    rflrEpochs.add(r.epoch);
  }
}
// ---------- incentives: Merkl campaigns from the config (xSWAP: no market price at the time) ----------
for (const p of pools) {
  const cfg = POOLS.find((c) => c.id === p.id);
  for (const c of cfg.merkl || []) {
    const s = Date.parse(c.start) / 1000, e = Date.parse(c.end) / 1000;
    for (const r of p.epochRows) {
      const ov = Math.max(0, Math.min(e, r.endsAt) - Math.max(s, r.startsAt));
      if (ov > 0) r.incentives.push({ token: c.token, amount: +(c.amount * ov / (e - s)).toFixed(2), usd: 0, note: "Merkl campaign, escrowed HyperSwap token with no market price then: counted $0" });
    }
  }
}
// Flare pools: the incentive series changes basis when rFLR readings start - say so in the detail header.
const firstRflr = Math.min(...rflrEpochs);
for (const p of pools.filter((x) => x.chain === "flare")) {
  p.caveatShort = "Incentives: APS only before epoch " + firstRflr;
  p.caveat = "rFLR, the larger part of this pool's incentives, is distributed offchain by Ēnosys, which only publishes the current rate: it is counted from epoch " + firstRflr + " (first reading) on, and missing before. Earlier epochs show APS only, so their incentives and APR are understated. See the methodology.";
}

// ---------- revenue + APR ----------
for (const p of pools) for (const r of p.epochRows) {
  r.otherIncentivesUsd = +r.incentives.reduce((s, x) => s + (x.usd || 0), 0).toFixed(2);
  // Stability Pools: total revenue = interest + liquidation revenues; their APR stays on interest alone (a steady
  // rate, like the Liquity V2 pools of the BOLD venues page), the liquidation premium being lumpy.
  const liq = p.kind === "sp" ? (r.liqRevenueUsd || 0) : 0;
  r.totalRevenueUsd = r.feesUsd != null ? +(r.feesUsd + r.otherIncentivesUsd + liq).toFixed(2) : null;
  const aprBase = r.totalRevenueUsd != null ? r.totalRevenueUsd - liq : null;
  r.estApr = aprBase != null && r.tvlUsd > 0 && daysOf(r) > 0 ? +(aprBase * 365 / daysOf(r) / r.tvlUsd).toFixed(4) : null;
  if (!r.incentives.length) delete r.incentives;
}

// ---------- data/strategy-base.json (2026-12-24): what the BOLD Strategies tab needs to consider the forks ----------
// Each fork venue's last full epoch (TVL, APR), the Stability Pools' contracts for the live reader (live-core.js,
// readStrategies), and the two flows of Ēnosys CDP/USDT0 no browser can read: LP fees per day and the rFLR budget.
// ../liquity-pil-voting/splice-strategies.js puts it in the page as STRAT_BASE.
{
  const venues = pools.map((p) => {
    const r = p.epochRows.find((x) => x.epoch === LAST);
    if (!r || !(r.tvlUsd > 0) || r.estApr == null) return null;
    return { id: p.id, label: p.label, coin: p.coin, chain: p.chain, kind: p.kind === "sp" ? "sp" : p.isDex === false ? "lending" : "dex", url: p.url,
      tvl: r.tvlUsd, apr: r.estApr, ...(p.kind === "sp" ? { address: p.address, activePool: p.activePool, getter: p.depositGetter } : {}) };
  }).filter(Boolean);
  const c = pools.find((p) => p.id === "enosys-cdp-usdt0"), last = c && c.epochRows.find((r) => r.epoch === LAST), s = rflrSnaps[rflrSnaps.length - 1];
  const at = s && c && c.epochRows.find((r) => r.epoch === s.epoch); // the TVL Ēnosys's APR was quoted on
  const rflr = at && at.tvlUsd && s.apr[c.address] != null ? { rflrPerDay: Math.round(s.apr[c.address] * at.tvlUsd / 365 / s.flrPrice), rflrAt: Math.floor(Date.parse(s.at) / 1000) } : {};
  const out = { at: generatedAtTs, epoch: LAST, venues, cdp: last ? { feesPerDay: +(last.feesUsd / 7).toFixed(2), ...rflr } : null };
  fs.writeFileSync(path.join(__dirname, "data", "strategy-base.json"), JSON.stringify(out, null, 1));
  console.log(`strategy-base.json: ${venues.length} fork venues, epoch ${LAST}, rFLR ${rflr.rflrPerDay || "n/a"}/day`);
}

const firstEpoch = Math.min(...pools.flatMap((p) => p.epochRows.map((r) => r.epoch)));
const epochs = [];
for (let e = firstEpoch; e <= CURRENT; e++) epochs.push({ epoch: e, startsAt: L.epochStart(e), endsAt: L.epochEnd(e), inProgress: e === CURRENT });

// ---------- footer (methodology) ----------
const P = (id) => pools.find((p) => p.id === id);
const lastRow = (id) => { const p = P(id); return p ? p.epochRows.find((r) => r.epoch === LAST) : null; };
const fmt$ = (v) => "$" + Math.round(v).toLocaleString("en-US");
const aero = lastRow("aerodrome-bd-usdc");
const aeroNow = P("aerodrome-bd-usdc") ? P("aerodrome-bd-usdc").epochRows.find((r) => r.epoch === CURRENT) : null;
const aeroNew = lastRow("aero-bd-usdc");
const aeroNewNow = P("aero-bd-usdc") ? P("aero-bd-usdc").epochRows.find((r) => r.epoch === CURRENT) : null;
const cdp = lastRow("enosys-cdp-usdt0");
const jpyc = lastRow("univ4-jpydf-jpyc");
const rflrSnap = snapByEpoch[CURRENT] || rflrSnaps[rflrSnaps.length - 1];
const dbn = enosysNotes["enosys-cdp-usdt0"];
// ---- Stability Pool figures quoted in the methodology ----
const spRows = pools.filter((p) => p.kind === "sp");
const spSkipped = SP_EXCLUDED;
const spGetters = [...new Set(spRows.map((p) => p.depositGetter))].map((g) => "<code>" + g + "</code>").join(", ");
const spSplits = [...new Set(spRows.filter((p) => p.spYieldSplit != null).map((p) => (p.spYieldSplit * 100).toFixed(0) + "%"))].join(", ") || "75% where the constant is public";
const spCheck = { label: "epoch 77", text: "JPYdf dUSDC, 20,433 JPYdf estimated vs 20,424 measured (+0.04&nbsp;%), and USDaf ysyBOLD, 14.70 vs 14.76 (−0.4&nbsp;%)" };
const spMintsCount = spRows.filter((p) => p.method === "mints").length;
// Pools earning only accrued (not yet minted) yield in the epoch in progress, quoted in the methodology
const spWaiting = spRows.map((p) => ({ p, r: p.epochRows.find((r) => r.epoch === CURRENT) }))
  .filter((x) => x.r && x.r.mintedAmount === 0 && x.r.pendingDelta > 0)
  .sort((a, b) => b.r.pendingDelta - a.r.pendingDelta)[0];
const spPendingNote = spWaiting
  ? " (" + spWaiting.p.label + " has had none since epoch " + LAST + ", with " + Math.round(spWaiting.r.pendingDelta).toLocaleString("en-US") + " " + spWaiting.p.coin + " waiting)"
  : "";
// Pools holding collateral from past liquidations, quoted in the methodology
const spLiquidated = spRows.map((p) => ({ p, r: p.epochRows.find((r) => r.epoch === LAST) }))
  .filter((x) => x.r && x.r.spCollBalance > 0)
  .sort((a, b) => b.r.spCollBalance - a.r.spCollBalance)
  .map((x) => ({ label: x.p.label, amount: (x.r.spCollBalance >= 1000 ? Math.round(x.r.spCollBalance / 1000) + "k" : x.r.spCollBalance.toFixed(x.r.spCollBalance < 10 ? 2 : 0)) + " " + x.p.tokens[1] }));

// Liquidation revenues per fork over the completed epochs (premium as a % of the stablecoin absorbed), for the methodology
const spLiqByCoin = {};
for (const p of spRows) for (const r of p.epochRows) if (r.epoch <= LAST && r.liqCount) {
  const o = (spLiqByCoin[p.coin] ??= { n: 0, usd: 0, debt: 0, gain: 0 });
  o.n += r.liqCount; o.usd += r.liqRevenueUsd || 0; o.debt += r.liqDebtOffset || 0; o.gain += r.liqAmount || 0;
}
const spLiqText = Object.entries(spLiqByCoin).sort((a, b) => b[1].usd - a[1].usd)
  .map(([c, o]) => c + " " + o.n.toLocaleString("en-US") + " liquidations, " + fmt$(o.usd) + " (" + (o.gain / o.debt * 100).toFixed(1) + "&nbsp;% of the " + c + " absorbed)").join("; ");

const footerHtml =
  "<h3>Friendly fork venues — what is tracked</h3><ul>" +
  "<li>Every DEX pool and lending market holding the stablecoin of a Liquity V2 fork with more than ~$5k of TVL on 2026-10-20 (re-scanned 2026-11-03 and 2026-11-24), found by scanning GeckoTerminal, DefiLlama, Merkl, the Curve API, Morpho's and Balancer's APIs and each protocol's front-end: <b>feUSD</b> (Felix, HyperEVM, <code>0x02c6…6c70</code>), <b>CDP</b> (Ēnosys Loans, Flare, <code>0x6Cd3…4a0F</code>), <b>BD</b> (Base Dollar, Base, <code>0x252D…Ca65</code>), <b>USDaf</b> (Asymmetry, Ethereum, <code>0x9Cf1…91f8</code>, added 2026-10-22), <b>JPYdf</b> (JPY DeFi, Ethereum, <code>0xB122…2f45</code>). Same tables as the BOLD venues of the PIL dashboard, minus the PIL columns (none of these forks has PIL turned on): since 2026-11-05 one table per venue type, as on the BOLD page — <b>DEX pools</b> (TVL, volume, Vol/TVL, LP fees, incentives, total revenue, APR), <b>lending markets</b> (TVL, lender revenues, incentives, total revenue, lender APR, borrow rate) and <b>Stability Pools</b> (TVL, interest revenues, liquidation revenues, APR on interest), each ranked column by column on its own; the stablecoin filter and the epoch picker apply to all three, and rows ticked in different tables can be compared on a metric they share. <b>Each fork's own Stability Pools are tracked since 2026-11-03</b>: they are where most of a fork's stablecoin actually sits — " + fmt$(spRows.reduce((s, p) => s + ((p.epochRows.find((r) => r.epoch === LAST) || {}).tvlUsd || 0), 0)) + " in epoch " + LAST + " across " + spRows.length + " pools, against " + fmt$(pools.filter((p) => p.kind !== "sp").reduce((s, p) => s + ((p.epochRows.find((r) => r.epoch === LAST) || {}).tvlUsd || 0), 0)) + " in all the DEX pools and the one lending market.</li>" +
  "<li>Left out: pools under ~$5k (Laminar and Kittenswap feUSD/WHYPE, Curve USDT0/feUSD/BOLD, Uniswap v4 BOLD/USDaf, Curve USDFI/USDaf/ebUSD/BOLD and the Uniswap v4 BD pools); the Balancer v3 BOLD/USDT/USDaf/USDC boosted pool (listed at ~$280k on GeckoTerminal, empty according to Balancer's own API); the Beefy vault on Aerodrome BD/USDC (it wraps a pool already counted); feUSD's main exit liquidity, the FEUSD/USDC spot order book on HyperCore (an order book, no LP position to earn on); HyperLend (no feUSD market) and Morpho (no market lending feUSD).</li>" +
  "<li>Checked again on 2026-11-03 and still left out: the three Balancer v3 feUSD pools on HyperEVM that GeckoTerminal lists at $236k–254k (Balancer's own API knows a single feUSD pool there, <code>Stable USDT-feUSD</code> <code>0x278e…ac00</code>, with $0 in it); Felix's Morpho vaults, which carry the biggest numbers on DefiLlama for the \"feUSD\" name (feUSDC $3.2M at 4.8&nbsp;%, feUSDC Frontier $6.0M, feUSDT0 $2.2M at 10.5&nbsp;%) but are USDC, USDT0, USDe and USDHL vaults — no feUSD inside, and none of the 208 Morpho markets on HyperEVM uses feUSD as loan or collateral asset; the Stake DAO and f(x) wrappers of Curve pools already counted here (USDaf/frxUSD $40k, fxUSD/USDC/USDaf/BOLD $25k); Uniswap v4 BOARDED/BD on Base (listed at ~$94k, a memecoin pair with zero volume). No lending market or vault anywhere holds CDP, BD, USDaf or JPYdf: HypurrFi feUSD remains the only non-DEX venue of the five forks.</li>" +
  "<li>Epochs are Liquity V2 governance epochs (7 days from Thursday 00:00 UTC; epoch 1 = 2025-05-08), so the rows line up with the PIL dashboard. History starts at epoch 1 or at the pool's creation if later. The table shows the last completed epoch (" + LAST + ") by default, or the epoch in progress (" + CURRENT + ", " + elapsedDays.toFixed(1) + " days in).</li>" +
  "</ul>" +
  "<h3>Friendly fork venues — volume, fees, TVL</h3><ul>" +
  "<li><b>Uniswap v3 forks</b> (Ēnosys DEX v3 on Flare, HyperSwap v3 and Project X on HyperEVM): every <code>Swap</code> event since the pool opened, read onchain. Volume in $ = the USD-stablecoin leg (USDT0, USDC, USDHL, USDXL) or, for CDP/FXRP, CDP/WFLR and feUSD/WHYPE, the fork-stablecoin leg at its DefiLlama daily price. Fee = the pool's fee tier (<code>fee()</code>) × the swap's input; the protocol cut comes from <code>slot0().feeProtocol</code> read at each epoch's last block (protocol keeps 1/n of the fee: Ēnosys 1/5, HyperSwap 1/6, Project X 1/7), LPs keep the rest. TVL = the pool's own token balances at each epoch's last block × DefiLlama prices (CDP at its market price, ~$0.99, not $1).</li>" +
  "<li><b>Aerodrome BD/USDC</b> (stable pool, 0.05&nbsp;% fee): volume = USDC leg of each <code>Swap</code>, fees = the pool's own <code>Fees</code> events. In Aerodrome's ve(3,3) model, LP tokens staked in the gauge (required to earn AERO) send their trading fees to veAERO voters, not to LPs: <b>LP fees = fees × unstaked share</b>, read at each epoch end (" + (aero ? aero.stakedSharePct + "&nbsp;% staked in epoch " + LAST : "n/a") + ", so LP fees are close to $0). TVL = reserves, BD valued at the pool's own quote (<code>getAmountOut</code> of 1 BD; BD has no DefiLlama price).</li>" +
  "<li><b>Aero BD/USDC</b> (added 2026-11-03): the pool that replaced the Aerodrome one when Aerodrome migrated to Aero (aero.xyz) on 2026-10-22. New <code>sAMMV2</code> pool <code>0x11cc…d82f</code> (factory <code>0x7858…ef2d</code>), first liquidity 2026-10-26 09:28 UTC, read exactly like the Aerodrome pool (same <code>Swap</code>/<code>Fees</code> events, same <code>getReserves</code> and <code>getAmountOut</code> quote for BD). Its gauge <code>0xfc3e…c8e4</code> holds " + (aeroNewNow ? aeroNewNow.stakedSharePct + "&nbsp;%" : "~100&nbsp;%") + " of the LP tokens, and the pool's <code>ClaimFees</code> events push those LPs' trading fees to the gauge's fee receiver (the sAERO allocators), so <b>LP fees are again ~$0</b> and the emissions below are the whole LP yield.</li>" +
  "<li><b>Curve feUSD/USDe</b> (HyperEVM, stableswap-ng): volume = USDe leg of each <code>TokenExchange</code>; fee = <code>dynamic_fee(0,1)</code> averaged over the epoch's first and last block (the pool raises its fee when it drifts off balance), 50&nbsp;% to the Curve DAO (<code>admin_fee</code>). Its gauge carries no CRV on HyperEVM and no reward token.</li>" +
  "<li><b>Curve on Ethereum</b> (USDaf/scrvUSD, USDaf/frxUSD, fxUSD/USDC/USDaf/BOLD; stableswap-ng): same reading as feUSD/USDe below — volume valued on the non-USDaf stablecoin leg (the sold side when both are), fee = <code>dynamic_fee(0,1)</code> averaged over the epoch's first and last block, 50&nbsp;% admin fee. scrvUSD is valued at its own price (~$1.1, it accrues crvUSD savings yield); that underlying yield is not counted as LP revenue. fxUSD/USDC/USDaf/BOLD also appears in the PIL dashboard's BOLD table, where its \"other incentives\" come from DefiLlama; here its CRV is read onchain.</li>" +
  "<li><b>Uniswap v4</b> (JPYdf/USDC opened 2026-10-15, JPYdf/JPYC opened 2026-10-28 and added 2026-11-24, USDaf/USDT opened 2025-08-04): <code>Swap</code> events of each poolId on the PoolManager. Each v4 swap carries the fee it actually paid (625 pips = 0.05&nbsp;% LP fee + 0.0125&nbsp;% protocol fee, Uniswap's fee switch, <code>ProtocolFeeUpdated</code> 125/125 pips on all three pools), LPs keep the LP part. No hook. v4 keeps no per-pool balance: TVL is DefiLlama's daily TVL for JPYdf/USDC and USDaf/USDT. JPYdf/JPYC has neither a USD leg nor a DefiLlama pool: its volume is its JPYdf leg valued at the JPYdf price of the epoch (the JPYdf/USDC pool's last price of the epoch, ~$0.0063), and its TVL is rebuilt onchain from every <code>ModifyLiquidity</code> position (tick range × liquidity) turned into token amounts at the pool's last price of the epoch, uncollected fees left out (" + (jpyc ? "$" + Math.round(jpyc.tvlUsd / 1000) + "k at the end of epoch " + LAST + ", ~$46.5k on GeckoTerminal on 2026-11-24" : "n/a") + ").</li>" +
  "<li><b>HypurrFi feUSD</b> (Aave v3 fork, lending): TVL = feUSD supplied (<code>totalSupply</code> of hyfeUSD); lender revenue = growth of the reserve's <code>liquidityIndex</code> over the epoch × the supply at its start (interest actually credited to suppliers). No volume.</li>" +
  "<li><b>Stability Pools</b> (added 2026-11-03, " + spRows.length + " of them): each fork's own Stability Pool is a venue for its stablecoin like any other — you deposit the fork's stablecoin and earn the share of borrower interest that Liquity V2 routes to the SP. Branches are enumerated onchain from each stablecoin's <code>collateralRegistryAddress()</code> → <code>CollateralRegistry.getTroveManager(i)</code> → <code>TroveManager.stabilityPool()</code>/<code>activePool()</code>, and the ones holding less than ~$5k are left out (" + spSkipped + "). TVL = the pool's deposits at the epoch's last block (each fork renamed the getter after its own stablecoin: " + spGetters + "). Two revenue columns since 2026-11-05. <b>Interest revenues</b> = the interest the depositors <b>earned</b> over the epoch, read two ways. <b>Measured</b> for the " + spMintsCount + " pools on Ethereum, Base and Flare as the stablecoin <b>minted to the pool</b> (<code>Transfer</code> from <code>0x0</code>, how Liquity V2 pays the SP its share of interest and of the upfront borrowing fee; one log scan per chain covers all its pools) <b>plus the change in interest accrued but not yet minted</b> (<code>ActivePool.calcPendingSPYield</code>, which exists on all five forks and is already net of the 25&nbsp;% the fork keeps). That second half matters: the SP is only credited when a trove interacts, so a fork can go a whole epoch without a single payment" + spPendingNote + ", and counting only what was paid in would show 0&nbsp;% on a pool that is in fact earning. <b>Estimated</b> for Felix's four pools on HyperEVM, where the log scan would cost ~45,000 calls: the same quantity from the branch's interest clock, <code>ActivePool.aggWeightedDebtSum</code> (Σ debt × rate, 36 decimals) at the epoch's first and last block, averaged, × the epoch's length ÷ 1 year × <code>SP_YIELD_SPLIT</code> (" + spSplits + " — and the ratio <code>calcPendingSPYield</code> ÷ <code>calcPendingAggInterest</code> confirms the same 75&nbsp;% on the three forks that keep the constant private). One catch with the exact method: Liquity V2 credits the pool when a trove interacts, so a quiet epoch in progress can show nothing yet and an APR of 0&nbsp;% — the last completed epoch is the figure to read (that is what the tables show by default). The estimated method has the opposite bias: it misses the upfront borrowing fee (7 days of interest charged when a trove opens or is adjusted, split the same way), so it is a floor. <b>Liquidation revenues</b> = the premium depositors get when the pool absorbs a liquidated trove: it burns stablecoin (<code>_debtOffsetBySP</code>) and receives the trove's collateral (<code>_collSentToSP</code>, after the liquidator's gas compensation; the borrower's surplus is not the pool's). Read from every <code>TroveManager</code> <code>Liquidation</code> event and valued at that liquidation's own oracle price (<code>_price</code>): collateral × price − stablecoin burned, summed per epoch, then × the stablecoin's USD price. Events found with a log scan on Ethereum, Base and Flare, and on HyperEVM by halving block ranges on <code>StabilityPool.P()</code>, which only moves when the pool absorbs a liquidation (~20 calls per liquidation instead of the 45,000-call scan). Completed epochs so far: " + (spLiqText || "none") + ". Lumpy, so the <b>APR column counts interest only</b>; Total revenue counts both. The value is at the liquidation's price: depositors who keep the collateral carry its price moves afterwards (the collateral left in each pool at the end of the epoch is charted in the pool's detail, <code>getCollBalance</code>" + (spLiquidated.length ? ": " + spLiquidated.map((x) => x.label + " holds " + x.amount).join(", ") : "") + "). Both methods were run side by side on " + (spCheck ? spCheck.label + " where logs are available: " + spCheck.text : "n/a") + ", which is what the estimate for Felix rests on.</li>" +
  "<li>Cross-check (2026-10-20, epoch 75): onchain volume vs GeckoTerminal's daily OHLCV summed over the epoch — Ēnosys CDP/USDT0 $851,889 vs $851,788, Project X feUSD/USDT0 $53,732 vs $53,757, Curve feUSD/USDe $22,472 vs $22,492, HyperSwap feUSD/USDHL $5,364 vs $5,358 (all within 0.2&nbsp;%).</li>" +
  "<li>Since 2026-12-10 every fork venue is also measured day by day (UTC, same reads), for the date ranges of the page: volume, fees, interest, liquidations and incentives summed over the range (incentives: each epoch's amount spread over its days), TVL at its end, APR = revenue over the range's average TVL × 365 ÷ days, Vol/TVL = volume over that average TVL.</li>" +
  "</ul>" +
  "<h3>Friendly fork venues — incentives</h3><ul>" +
  "<li><b>Ēnosys DEX (CDP pools): APS, onchain.</b> Ēnosys pays its APS token to in-range LPs through successive reward contracts running on 12-hour epochs: RewardManagers <code>0xfeFf…3Db2</code>, <code>0x38B5…B77a</code> (CDP/USDT0, 0.25 APS per 12&nbsp;h) and <code>0x2Ee9…94A</code> (CDP/FXRP and CDP/WFLR, 0.05 APS), whose <code>RewardsSetForPool</code> events set the rate, then since 2026-05-16 the DualBandRewardManager <code>0x582c…e7aB</code> (same rates, split 60/40 between two price bands). That last contract emits no rate event, so its rate is read in archive at each epoch; 12-hour epochs settled without any swap pay nothing and are subtracted. Cross-check: " + (dbn ? dbn.apsAccrued.toFixed(2) + " APS accrued on CDP/USDT0 by the dual-band contract, " + dbn.apsClaimed.toFixed(2) + " already claimed (<code>RewardsClaimed</code>)" : "n/a") + ". Valued at APS's DefiLlama daily price (APS fell from ~$2,100 in December 2025 to ~$470, so the same 3.5 APS per week went from ~$7.4k to ~$1.6k).</li>" +
  "<li><b>Ēnosys DEX: rFLR, offchain.</b> The three CDP pools also earn rFLR (Flare's reward FLR, vested over 12 months, half forfeited on early withdrawal), computed and distributed by Ēnosys outside these contracts. Only its <i>current</i> APR per pool is published (<code>dex.enosys.global</code> API): " + (rflrSnap ? Object.entries(rflrSnap.apr).map(([a, v]) => (pools.find((p) => p.address === a) || { label: a }).label.replace("Ēnosys DEX ", "") + " " + (v * 100).toFixed(1) + "&nbsp;%").join(", ") + " on " + rflrSnap.at.slice(0, 10) + " (FLR $" + rflrSnap.flrPrice.toFixed(5) + ")" : "n/a") + ". That APR is turned back into the daily rFLR budget behind it (APR × the pool's TVL at the time of the reading ÷ 365 — 90k rFLR/day on CDP/USDT0, as the Ēnosys front-end shows), and the budget is applied to the epoch of the reading and to the epoch before it (epochs " + [...rflrEpochs].sort((a, b) => a - b).join(", ") + "), valued at the FLR price as Ēnosys does; earlier epochs carry APS only, so their incentives are <b>understated</b>. Each refresh stores a new reading, so the series fills in going forward. rFLR is the bulk of the CDP pools' yield: " + (cdp ? "in epoch " + LAST + ", CDP/USDT0 earned " + fmt$((cdp.incentives || []).filter((x) => x.token === "rFLR").reduce((s, x) => s + x.usd, 0)) + " of rFLR vs " + fmt$((cdp.incentives || []).filter((x) => x.token === "APS").reduce((s, x) => s + x.usd, 0)) + " of APS and " + fmt$(cdp.feesUsd) + " of LP fees" : "") + ".</li>" +
  "<li><b>Aerodrome: AERO.</b> AERO notified to the pool's gauge (<code>NotifyReward</code>) in each epoch — Aerodrome epochs also flip on Thursday 00:00 UTC — valued at the AERO price at the start of the epoch" + (aero && aero.incentives ? " (epoch " + LAST + ": " + aero.incentives.map((x) => Math.round(x.amount).toLocaleString("en-US") + " AERO = " + fmt$(x.usd)).join("") + ")" : "") + ". Paid to staked LPs only. <b>Epoch 76 was the last one:</b> at Aerodrome's migration to Aero on 2026-10-22 the gauge was killed (<code>Voter.isAlive(gauge)</code> = false) and nothing was notified for epoch 77; LPs left (TVL $185k at the end of epoch 76, $44k a few hours later, " + (aeroNow ? fmt$(aeroNow.tvlUsd) + " on " + new Date(generatedAtTs * 1000).toISOString().slice(0, 10) : "n/a") + "). The pool is kept in the table for its history.</li>" +
  "<li><b>Aero: AERO.</b> Aero mints on claim, so its gauge holds no AERO and notifies nothing: the emissions actually credited are read from the LeafVoter <code>0x3824…4078</code> (same address as on Ethereum), event <code>GaugeCapSettled(gauge, effective, surplus, cap, weight)</code>, summing <code>effective</code> over the epoch and valuing it at the AERO price at the start of the epoch" + (aeroNew && aeroNew.incentives ? " (epoch " + LAST + ": " + aeroNew.incentives.map((x) => x.amount.toLocaleString("en-US") + " AERO = " + fmt$(x.usd)).join("") + ")" : "") + ". <code>surplus</code> is what the gauge's emission cap refused to mint (<code>FactoryRegistry.emissionCap</code>, " + (Math.round(60.48)) + " AERO/week here, the protocol floor): " + (aeroNewNow && aeroNewNow.cappedAeroAmount > 0 ? aeroNewNow.cappedAeroAmount.toFixed(1) + " AERO lost to the cap in epoch " + CURRENT : "nothing lost to the cap so far, the votes ask for less than the floor") + ". Paid to staked LPs; the pool has no Liquidity Payment (<code>incentiveCount</code> = 0 on its VotingRewardsManager <code>0x4e7f…aae3</code>), which on Aero would go to allocators, not to LPs.</li>" +
  "<li><b>Curve on Ethereum: CRV.</b> CRV emitted to each pool's gauge per epoch, read onchain: <code>CRV.rate()</code> × <code>GaugeController.gauge_relative_weight(gauge, epoch start)</code> × 7 days (gauge weights flip on Thursday 00:00 UTC, like Liquity epochs; the epoch in progress counts the days elapsed), valued at the CRV price at the start of the epoch. It is what the gauge pays out in total, to LPs who stake there; individual boosts (veCRV) change each LP's share, not the total. The USDaf/scrvUSD gauge also lists a DAI reward at ~0&nbsp;%: not counted.</li>" +
  "<li><b>HyperSwap feUSD pools: xSWAP.</b> Two Merkl campaigns (2025-07-28 → 08-27: 1,413 xSWAP on feUSD/WHYPE, 2,009 xSWAP on feUSD/USDHL), paid in HyperSwap's escrowed pre-launch token, which had no market price then: shown in the breakdown, counted $0. HypurrFi's Merkl campaigns on feUSD (August 2025) paid HypurrScore points: not counted.</li>" +
  "<li>No incentive found on the other pools (Curve feUSD/USDe, HyperSwap feUSD/USDT0 and feUSD/USDXL, Project X, both Uniswap v4 pools; no Merkl campaign on USDaf): their revenue is LP fees only. None of the five forks has PIL-like voting turned on.</li>" +
  "<li>Hover an incentive figure for its breakdown (token amount and $), or a liquidation figure for the number of liquidations and the collateral received.</li>" +
  "</ul>" +
  "<h3>Friendly fork venues — APR</h3><ul><li>Estimated APR = (LP fees + incentives over the epoch) ÷ TVL at the end of the epoch × 365 ÷ 7 (÷ days elapsed for the epoch in progress). A snapshot of what an LP earned that week, not a forecast; concentrated-liquidity pools pay in-range positions more and out-of-range ones nothing.</li></ul>" +
  "<h3>Friendly fork venues — sources (none paid)</h3><ul>" +
  "<li>Onchain logs and archive calls through public RPCs: Ethereum and Base via <code>gateway.tenderly.co</code>; Flare via <code>rpc.ankr.com/flare</code> (10,000 blocks per <code>eth_getLogs</code>); HyperEVM calls via <code>hyperliquid.drpc.org</code>, logs via <code>rpc.hypurrscan.io</code>, <code>hyperliquid-json-rpc.stakely.io</code> and <code>rpc.hyperliquid.xyz</code> (1,000 blocks = 1,000 seconds per call, ~45,000 calls for the history); Ēnosys reward-contract events via the Flare explorer API (<code>flare-explorer.flare.network/api</code>).</li>" +
  "<li>Prices: DefiLlama (<code>coins.llama.fi</code>, daily). TVL of the Uniswap v4 pools: DefiLlama yields (<code>yields.llama.fi/chart</code>). rFLR APR and FLR price: Ēnosys (<code>dex.enosys.global/api</code>). Merkl campaigns: <code>api.merkl.xyz</code>. Pool inventory: GeckoTerminal, DefiLlama, Curve API.</li>" +
  "</ul>";

// ---------- daily rows (2026-12-10): data/daily/, written by refresh-all.js's FORK_PERIOD=day pass ----------
// One value per venue per UTC day, packed as on the BOLD venues page (d0 = day index of the first value, then one
// array per field). Incentives are this build's epoch figures (APS, rFLR, AERO, CRV, Merkl...) spread evenly over the
// epoch's days, the epoch in progress over the days elapsed. Read by the page's date ranges (FORK_DATA.daily).
let daily = null;
{
  const DD = path.join(__dirname, "data", "daily");
  const dpools = {};
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  if (fs.existsSync(DD)) for (const f of files) {
    const fp = path.join(DD, f);
    if (!fs.existsSync(fp)) continue;
    for (const p of JSON.parse(fs.readFileSync(fp, "utf8")).pools) {
      const ep = pools.find((x) => x.id === p.id);
      const rows = p.epochRows.filter((r) => r.startsAt < generatedAtTs).sort((x, y) => x.epoch - y.epoch);
      if (!ep || !rows.length) continue;
      const inc = {};
      ep.epochRows.forEach((r) => { inc[r.epoch] = { usd: r.otherIncentivesUsd || 0, days: daysOf(r) }; });
      const byDay = new Map(rows.map((r) => [r.epoch, r]));
      const d0 = rows[0].epoch, d1 = rows[rows.length - 1].epoch;
      const out = { d0 };
      const col = (k, f) => { const arr = []; for (let d = d0; d <= d1; d++) { const r = byDay.get(d); arr.push(r ? f(r, d) : null); } if (arr.some((v) => v != null)) out[k] = arr; };
      col("tvl", (r) => (r.tvlUsd == null ? null : Math.round(r.tvlUsd)));
      if (ep.isDex !== false) col("vol", (r) => r2(r.volumeUsd));
      col("fees", (r) => r2(r.feesUsd));
      if (p.kind === "sp") col("liq", (r) => r2(r.liqRevenueUsd || 0));
      col("rate", (r) => (r.borrowApr == null ? null : Math.round(r.borrowApr * 1e6) / 1e6));
      col("oth", (r, d) => {
        const e = Math.floor((d - 1) / 7) + 1, x = inc[e], dayStart = L.EPOCH1_START + (d - 1) * 86400;
        const share = Math.max(0, Math.min(1, (generatedAtTs - dayStart) / 86400));
        return x && x.days > 0 ? r2((x.usd / x.days) * share) : 0;
      });
      dpools[p.id] = out;
    }
  }
  if (Object.keys(dpools).length) daily = { start: L.EPOCH1_START, snapshotAt: new Date(generatedAtTs * 1000).toISOString(), pools: dpools };
  console.log(daily ? `daily rows: ${Object.keys(dpools).length} venues` : "no daily rows (data/daily missing): the fork page's date ranges stay empty");
}
// ---------- venue list rules (2026-12-12, ../liquity-pil-voting/lib-venue-status.js) ----------
// A venue whose daily TVL stayed under $10,000 on each of the last 14 days is retired: out of the tables, charts and
// daily rows, listed under the tables instead. It comes back on its own the first day it is above the line again.
const VS = require("../liquity-pil-voting/lib-venue-status");
const retired = [];
if (daily) for (const p of pools.slice()) {
  const d = daily.pools[p.id];
  const r = d && VS.retirement(d.tvl, null, VS.MIN_TVL.fork, d.d0);
  if (!r) continue;
  retired.push({ id: p.id, label: p.label, coin: p.coin, chain: p.chain, kind: p.kind === "sp" ? "sp" : p.isDex === false ? "lending" : "dex", since: VS.dayIso(daily.start, r.since), maxTvl: r.maxTvl == null ? null : Math.round(r.maxTvl), auto: !!p.auto });
  pools.splice(pools.indexOf(p), 1);
  delete daily.pools[p.id];
}
if (retired.length) console.log(`retired (TVL under $${VS.MIN_TVL.fork} for ${VS.RETIRE_DAYS} days): ${retired.map((x) => x.label).join(", ")}`);
const venueRules = { min: VS.MIN_TVL.fork, days: VS.RETIRE_DAYS, retired };
fs.writeFileSync(path.join(__dirname, "data", "venue-status.json"), JSON.stringify({ at: new Date().toISOString(), ...venueRules }, null, 1));
const FORK_DATA = { generatedAtTs, currentEpoch: CURRENT, latestCompletedEpoch: LAST, coins: COINS, epochs, pools, footerHtml, daily, venueRules };
const json = JSON.stringify(FORK_DATA).replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
// Two outputs from the same parts:
// - fork-pools.html: the standalone page (shared components + this section);
// - dist/fork-section.html + dist/fork-script.html: the section and its script alone, which merge-into-pil.js
//   puts into the PIL dashboard (whose own copy of the shared components they use).
const section = SRC("section.html");
const forkScript = "<script>\n'use strict';\nconst FORK_DATA = " + json + ";\n" + SRC("app.js").replace("/*FORK-RANGE*/", () => SRC("range.js")) + "</script>\n";
const html = SRC("_style.txt").replace("<title>Liquity PIL Voting</title>", "<title>Fork Stablecoin Pools</title>") + "\n" +
  SRC("body.html").replace("  <!-- FORK-SECTION -->", "  <div class=\"range-bar\" id=\"rangeBar\" role=\"toolbar\" aria-label=\"Chart range\" hidden></div>\n  " + section.trim()) + "<script>\n'use strict';\n" +
  SRC("_assert.txt") + "\n" + SRC("_colorVar.txt") + "\n" + SRC("_helpers.txt") + "\n" + SRC("_rank.txt") + "\n" + SRC("_table.txt") + "\n" +
  fs.readFileSync(path.join(__dirname, "..", "liquity-pil-voting", "venues", "range-bar.js"), "utf8") + "\nconst EPOCH_STARTS = {};\n</script>\n" + forkScript +
  "<script>RangeBar.setPage('forks');</script>\n"; // the shared chart range (range-bar.js), standalone: always the forks tab
fs.writeFileSync(path.join(__dirname, "fork-pools.html"), html);
fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "dist", "fork-section.html"), section);
fs.writeFileSync(path.join(__dirname, "dist", "fork-script.html"), forkScript);
console.log(`fork-pools.html: ${(html.length / 1024).toFixed(0)} KB, ${pools.length} pools, epochs ${firstEpoch}-${CURRENT} (last completed ${LAST}), data at ${new Date(generatedAtTs * 1000).toISOString()}`);
for (const p of pools) {
  const r = p.epochRows.find((x) => x.epoch === LAST);
  console.log(`  ${p.label.padEnd(28)} ${r ? `TVL ${fmt$(r.tvlUsd).padStart(9)} vol ${fmt$(r.volumeUsd || 0).padStart(10)} fees ${fmt$(r.feesUsd).padStart(6)} inc ${fmt$(r.otherIncentivesUsd).padStart(6)} APR ${r.estApr != null ? (r.estApr * 100).toFixed(1) + "%" : "—"}` : "no row for epoch " + LAST}`);
}
