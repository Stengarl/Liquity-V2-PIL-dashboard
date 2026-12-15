// BOLD non-DEX vaults - Euler (x2), IPOR, Tangent, Flexmeow (batch 4), Yearn ysyBOLD (2026-12-15)
//
// No volume / vol-TVL here per explicit instruction: these aren't DEXes, there's nothing to
// measure as "trading volume". TVL + revenue only.
//
// Unlike the DEX pools, none of these emit per-action events carrying a timestamp we can just
// read off - historical tracking here means reading contract state AT specific past blocks, so
// this batch shares one epoch->block mapping (via lib-onchain's iteratively-refined block finder,
// validated to converge to exact-second precision) across all 5 vaults instead of redoing it per
// vault, unlike the standalone fetch-pools-*.js DEX scripts.
//
// Revenue methodology: for the three ERC-4626-style vaults (Euler x2, IPOR), revenue = the
// vault's OWN share-price growth this epoch x last epoch's dollar TVL - i.e. specifically the
// yield attributable to using this product, not the baseline yield of whatever's deposited (e.g.
// esBOLD-1 holds sBOLD, which itself appreciates against BOLD independent of Euler - that's
// sBOLD's yield, not Euler's, so it's excluded by using Euler's own share price ratio rather than
// raw TVL deltas). Tangent's revenue is left unverified (null, not a guessed 0) - see the Curve
// CRV / Pendle fee notes for the same reasoning: its reward-cut is a dynamic function of its own
// stablecoin's peg, not a fixed rate. Flexmeow (since 2026-10-06): its collateral is ysyBOLD, so TVL =
// collateral x the ysyBOLD price in BOLD (it used to count ysyBOLD at $1, ~10% low), and revenue = the
// growth of that price x the previous TVL - the native yield the deposited ysyBOLD earns, measured
// onchain each epoch exactly like the Asymmetry USDaf branch (fetch-pools-asymmetry.js), instead of the
// earlier unclaimed_protocol_fees delta and then the site "Collateral APY" applied flat from epoch 70.
//
// Snapshot (since 2026-10-06): rows stop at data/pil-voting-data.json's generatedAt, like the newer
// batches, so re-running this batch later doesn't move it past the rest of POOLS_DATA. Run it after
// fetch-data.js.
//
// IMPORTANT decimals correction found while verifying (not assumed): IPOR's PlasmaVault uses
// OpenZeppelin's standard ERC-4626 decimals-offset anti-inflation pattern - decimals()=20 is the
// SHARE token's precision, but totalAssets() still returns a value in the UNDERLYING asset's own
// decimals (18, WETH). Confirmed empirically via convertToAssets(1e20 shares) returning ~0.97e18,
// not ~0.97e20 - dividing totalAssets() by 1e20 (as a first pass, pre-verification, did) understated
// this vault's TVL by 100x.
//
// Run: node fetch-pools-vaults.js
// Output: data/pools-vaults.json

const { ethCall, findBlockAtTimestamp, getAnchor, fetchJson, ysyBoldPriceAt, snapshotTs } = require("./lib-onchain");

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;
const SBOLD_ADDRESS = "0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11";
const WETH_PRICE_COIN = "ethereum:0x0000000000000000000000000000000000000000"; // DefiLlama's native-ETH convention

const SELECTORS = {
  totalAssets: "0x01e1d114",
  totalSupply: "0x18160ddd",
  totalCollateral: "0x4ac8eb5f",
  collateralBalance: "0x10d6f857",
  totalDebt: "0x31dc3ca8",
};

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

// Returns null (rather than throwing) on revert/empty - the standard signal that a contract
// wasn't deployed yet at this historical block, which we treat as "no data for this epoch".
async function safeCall(to, selector, blockTag) {
  try {
    const r = await ethCall(to, selector, blockTag);
    if (!r || r === "0x") return null;
    return BigInt(r);
  } catch {
    return null;
  }
}

async function main() {
  const fs = require("fs");
  const anchor = await getAnchor();
  const lastTs = Math.min(snapshotTs(), anchor.ts);
  const currentEpoch = epochOf(lastTs);
  console.log(`head block ${anchor.block} @ ${new Date(anchor.ts * 1000).toISOString()}; snapshot ${new Date(lastTs * 1000).toISOString()}, epoch ${currentEpoch}`);

  // PIL for IPOR: the vault itself never appears in governance - the initiative that receives PIL
  // votes is a separate contract (0x865c61e0...) which swaps claimed BOLD to WETH and forwards it
  // to a "rewards manager". Verified (not name-matched) by calling getRewardsClaimManagerAddress()
  // live on the vault and confirming it returns that exact same forwarding address the initiative
  // reports via rewardsManager() - same live-cross-check standard as Uniswap v4's UNIV4_POOL_ID().
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const IPOR_INITIATIVE = "0x865c61e03b35975d25442f60ce4621db1e349a2f";
  // PIL voted in epoch N is claimed and paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  const pilByInitiative = require("./lib-pil").pilReceivedByEpoch(govData);
  const iporPilMap = pilByInitiative[IPOR_INITIATIVE] || {};

  console.log("Finding one block per epoch boundary (shared across all 5 vaults)...");
  const epochBlock = {}; // epoch -> {block, ts} at epoch END (or now, for the in-progress epoch)
  for (let e = 1; e <= currentEpoch; e++) {
    const targetTs = Math.min(epochEndTs(e), lastTs);
    const block = await findBlockAtTimestamp(targetTs, anchor);
    epochBlock[e] = { block, ts: targetTs };
    if (e % 10 === 0) console.log(`  epoch ${e}/${currentEpoch} -> block ${block}`);
  }

  // ETH price: DefiLlama daily points (00:00:03 UTC each day), 400 days per request (a span of 800 is refused),
  // and the point NEAREST the reading's time. Until 2026-12-10 epoch rows used weekly points and the last one at
  // or before the epoch's end: its points sit 3 s after each boundary, so that was the previous week's price
  // (IPOR TVL 9.25M instead of 7.61M at the end of epoch 81).
  const ethPrices = []; // [{timestamp, price}]
  for (let t = EPOCH_START; t < lastTs; t += 400 * 86400) {
    const part = (await fetchJson(`https://coins.llama.fi/chart/${WETH_PRICE_COIN}?start=${t}&span=400&period=1d`)).coins[WETH_PRICE_COIN].prices;
    ethPrices.push(...part.filter((p) => !ethPrices.length || p.timestamp > ethPrices[ethPrices.length - 1].timestamp));
  }
  function ethPriceAt(ts) {
    let best = ethPrices[0];
    for (const p of ethPrices) if (Math.abs(p.timestamp - ts) < Math.abs(best.timestamp - ts)) best = p;
    if (Math.abs(best.timestamp - ts) > 2 * 86400) throw new Error(`no ETH price within 2 days of ${new Date(ts * 1000).toISOString()}`);
    return best.price;
  }

  // sBOLD's own share price (BOLD per sBOLD) at each epoch, needed to convert esBOLD-1's holdings
  // (denominated in sBOLD) into BOLD/$ terms.
  async function sboldPriceAt(blockTag) {
    const [assets, supply] = await Promise.all([
      safeCall(SBOLD_ADDRESS, SELECTORS.totalAssets, blockTag),
      safeCall(SBOLD_ADDRESS, SELECTORS.totalSupply, blockTag),
    ]);
    if (assets == null || supply == null || supply === 0n) return null;
    return Number(assets) / Number(supply); // both 18dp, ratio is dp-independent
  }

  const output = { generatedAt: new Date().toISOString(), pools: [] };

  // ---------- Euler esBOLD-1 (ERC-4626, totalAssets/totalSupply @ 18dp) ----------
  // eBOLD-1 (Euler Liquity Hub BOLD, 0xC1C51C5c9EfaF0c485Aa1097AE9690B5e102975A) removed on 2026-10-29 at the
  // user's request: about $500 of TVL left. fetch-borrow-rates.js still reads its rate for the esBOLD-1 borrowers.
  const eulerVaults = [
    // sBOLD drained on 2026-11-18 12:32 UTC (block 26441965): Euler esBOLD-1 and Pendle sBOLD removed 2026-11-19.
    // { id: "euler-liquity-hub-sbold", label: "Euler Liquity Hub sBOLD", address: "0xEc91B109817b20d4Ebd364A181666327194763F0", assetIsSbold: true },
  ];
  for (const vault of eulerVaults) {
    console.log(`\n=== ${vault.label} ===`);
    const rows = [];
    let prevSharePrice = null, prevDollarTvl = null;
    for (let e = 1; e <= currentEpoch; e++) {
      const blockTag = "0x" + epochBlock[e].block.toString(16);
      const [assets, supply] = await Promise.all([
        safeCall(vault.address, SELECTORS.totalAssets, blockTag),
        safeCall(vault.address, SELECTORS.totalSupply, blockTag),
      ]);
      if (assets == null || supply == null || supply === 0n) { prevSharePrice = null; prevDollarTvl = null; continue; }
      const assetsHuman = Number(assets) / 1e18;
      const sharePrice = Number(assets) / Number(supply);
      let dollarTvl = assetsHuman; // eBOLD-1: asset is BOLD, ~$1
      if (vault.assetIsSbold) {
        const sboldPrice = await sboldPriceAt(blockTag); // BOLD per sBOLD
        dollarTvl = sboldPrice != null ? assetsHuman * sboldPrice : null;
      }
      let revenueUsd = null;
      if (prevSharePrice != null && prevDollarTvl != null && dollarTvl != null) {
        revenueUsd = (sharePrice / prevSharePrice - 1) * prevDollarTvl;
      }
      rows.push({
        epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
        tvlUsd: dollarTvl != null ? Math.round(dollarTvl) : null,
        feesUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        pilUsd: 0, otherIncentivesUsd: 0,
        totalRevenueUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        revenuePerDollarPil: null,
        estApr: (revenueUsd != null && dollarTvl) ? Math.round((revenueUsd * PERIOD.PER_YEAR / dollarTvl) * 10000) / 10000 : null,
      });
      prevSharePrice = sharePrice; prevDollarTvl = dollarTvl;
    }
    console.log(`  ${rows.length} epochs with data`);
    output.pools.push({ id: vault.id, label: vault.label, chain: "Ethereum", address: vault.address, pilInitiative: null, epochRows: rows, isDex: false });
  }

  // ---------- IPOR "rETHLPC" (PlasmaVault, totalAssets@18dp WETH / totalSupply@20dp shares) ----------
  {
    const addr = "0xb9e806e8f2d94c015ffefa90cd24ecce18f1663c";
    console.log(`\n=== IPOR Liquity ETH Carry ===`);
    const claimMgr = "0x" + (await ethCall(addr, "0xa81b0b42")).slice(-40); // getRewardsClaimManagerAddress()
    const initiativeMgr = "0x" + (await ethCall(IPOR_INITIATIVE, "0xdefe2053")).slice(-40); // rewardsManager()
    if (claimMgr.toLowerCase() !== initiativeMgr.toLowerCase()) {
      throw new Error(`IPOR PIL link broken: vault's rewards-claim manager (${claimMgr}) != initiative's rewardsManager (${initiativeMgr})`);
    }
    console.log(`  PIL link verified live: vault.getRewardsClaimManagerAddress() == initiative.rewardsManager() == ${claimMgr}`);
    const rows = [];
    let prevSharePrice = null, prevDollarTvl = null;
    for (let e = 1; e <= currentEpoch; e++) {
      const blockTag = "0x" + epochBlock[e].block.toString(16);
      const [assets, supply] = await Promise.all([
        safeCall(addr, SELECTORS.totalAssets, blockTag),
        safeCall(addr, SELECTORS.totalSupply, blockTag),
      ]);
      if (assets == null || supply == null || supply === 0n) { prevSharePrice = null; prevDollarTvl = null; continue; }
      const wethHuman = Number(assets) / 1e18; // totalAssets in the underlying asset's own decimals
      const sharePrice = (Number(assets) / 1e18) / (Number(supply) / 1e20); // WETH per share, each normalized first
      const ethPrice = ethPriceAt(epochBlock[e].ts);
      const dollarTvl = wethHuman * ethPrice;
      // Gross yield from share-price growth blends THREE things indiscriminately: the vault's own
      // Liquity-strategy yield, its Curve BOLD/USDC LP position's fee income, AND any PIL streamed
      // in via the rewards-claim manager (PIL raises totalAssets exactly like organic yield does,
      // from the share-price math's point of view). Subtract the now-verified real PIL figure to
      // avoid double-counting it as if it were organic "fees". Since 2026-11-19 the residual is NOT
      // clamped at 0: in epoch 80 the share price fell (0.978035 -> 0.977604 WETH/share) and a $0 hid a
      // ~$7.6k loss (and showed 1x revenue per $ of PIL). A negative feesUsd is a real loss for depositors.
      let grossRevenueUsd = null;
      if (prevSharePrice != null && prevDollarTvl != null) {
        grossRevenueUsd = (sharePrice / prevSharePrice - 1) * prevDollarTvl;
      }
      const pilUsd = iporPilMap[e] || 0;
      const feesUsd = grossRevenueUsd != null ? Math.round((grossRevenueUsd - pilUsd) * 100) / 100 : null;
      const totalRevenueUsd = grossRevenueUsd != null ? Math.round((feesUsd + pilUsd) * 100) / 100 : (pilUsd > 0 ? Math.round(pilUsd * 100) / 100 : null);
      rows.push({
        epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
        tvlUsd: Math.round(dollarTvl),
        feesUsd,
        pilUsd: Math.round(pilUsd * 100) / 100,
        otherIncentivesUsd: 0,
        totalRevenueUsd,
        revenuePerDollarPil: (pilUsd > 0 && totalRevenueUsd != null) ? Math.round((totalRevenueUsd / pilUsd) * 100) / 100 : null,
        estApr: (totalRevenueUsd != null && dollarTvl) ? Math.round((totalRevenueUsd * PERIOD.PER_YEAR / dollarTvl) * 10000) / 10000 : null,
      });
      prevSharePrice = sharePrice; prevDollarTvl = dollarTvl;
    }
    console.log(`  ${rows.length} epochs with data`);
    output.pools.push({ id: "ipor-liquity-eth-carry", label: "IPOR Liquity ETH Carry", chain: "Ethereum", address: addr, pilInitiative: IPOR_INITIATIVE, epochRows: rows, isDex: false });
  }

  // ---------- Tangent BOLD/USDC (StakeDaoVaultV2Market - TVL only, revenue unverified) ----------
  {
    const addr = "0xC9c80e8481c2B6f979AFc155bc3F979cfAD19c56";
    console.log(`\n=== Tangent Curve BOLD/USDC ===`);
    const rows = [];
    for (let e = 1; e <= currentEpoch; e++) {
      const blockTag = "0x" + epochBlock[e].block.toString(16);
      const collateral = await safeCall(addr, SELECTORS.totalCollateral, blockTag);
      if (collateral == null) continue;
      const dollarTvl = Number(collateral) / 1e18; // StakeDAO-wrapped Curve BOLD/USDC LP, ~$1/unit (stable pool)
      rows.push({
        epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
        tvlUsd: Math.round(dollarTvl),
        feesUsd: null, pilUsd: 0, otherIncentivesUsd: null, totalRevenueUsd: null,
        revenuePerDollarPil: null, estApr: null,
      });
    }
    console.log(`  ${rows.length} epochs with data`);
    output.pools.push({ id: "tangent-curve-bold-usdc", label: "Tangent Curve BOLD/USDC", chain: "Ethereum", address: addr, pilInitiative: null, epochRows: rows, isDex: false });
  }

  // ---------- Flexmeow ysyBOLD/USDC (independent Trove system) ----------
  {
    const addr = "0xadf4e0226d59aac20272023c04b4dcf5ade7fc6e";
    console.log(`\n=== Flexmeow ysyBOLD/USDC ===`);
    // collateral_token() verified = ysyBOLD and collateral_balance() == ysyBOLD.balanceOf(trove manager)
    // (240,626.66 both, 2026-10-06), so the collateral is valued at the ysyBOLD price, not at $1.
    const rows = [];
    let prev = null; // { price, tvlUsd } at the previous epoch end
    for (let e = 1; e <= currentEpoch; e++) {
      const blockTag = "0x" + epochBlock[e].block.toString(16);
      const [collateral, debt, price] = await Promise.all([
        safeCall(addr, SELECTORS.collateralBalance, blockTag),
        safeCall(addr, SELECTORS.totalDebt, blockTag),
        ysyBoldPriceAt(blockTag),
      ]);
      if (collateral == null || price == null) { prev = null; continue; }
      const tvlUsd = (Number(collateral) / 1e18) * price; // ysyBOLD x BOLD per ysyBOLD, BOLD at $1
      const debtUsd = debt != null ? Number(debt) / 1e6 : null; // USDC
      const revenueUsd = prev ? (price / prev.price - 1) * prev.tvlUsd : null;
      rows.push({
        epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
        tvlUsd: Math.round(tvlUsd),
        debtUsd: debtUsd != null ? Math.round(debtUsd) : null,
        collateralYsyBold: Math.round(Number(collateral) / 1e16) / 100,
        ysyBoldPriceBold: Math.round(price * 1e6) / 1e6,
        feesUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        pilUsd: 0, otherIncentivesUsd: 0,
        totalRevenueUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        revenuePerDollarPil: null,
        // Lender APR = ysyBOLD's own yield over the epoch (price growth, annualized). Not revenueUsd / end TVL:
        // revenueUsd is earned on the previous epoch's TVL, so deposits/withdrawals skewed the ratio (fix 2026-11-05).
        estApr: prev ? Math.round(((price / prev.price - 1) * PERIOD.PER_YEAR) * 10000) / 10000 : null,
      });
      prev = { price, tvlUsd };
    }
    for (const r of rows.slice(-4)) console.log(`  epoch ${r.epoch}: ${r.collateralYsyBold} ysyBOLD @ ${r.ysyBoldPriceBold} = $${r.tvlUsd}, fees $${r.feesUsd}, APR ${r.estApr != null ? (r.estApr * 100).toFixed(2) + "%" : "n/a"}`);
    console.log(`  ${rows.length} epochs with data`);
    output.pools.push({ id: "flexmeow-ysybold-usdc", label: "Flexmeow ysyBOLD/USDC", chain: "Ethereum", address: addr, pilInitiative: null, epochRows: rows, isDex: false });
  }

  // ---------- Yearn ysyBOLD (Staked yBOLD auto-compounder, added 2026-12-15) ----------
  // ysyBOLD (0x2334...91cD) is the ERC-4626 vault where yBOLD is staked; Yearn streams the yield of yBOLD's
  // Stability Pool strategy to it, so its price in BOLD (ysyBOLD -> yBOLD -> BOLD, lib-onchain ysyBoldPriceAt)
  // is the whole yield. TVL = ysyBOLD totalSupply x that price, BOLD at $1; revenue = price growth x the previous
  // TVL, APR = price growth annualized (same reading as the Flexmeow/Asymmetry/Inverse rows, whose collateral is
  // ysyBOLD - so the ysyBOLD those three hold is also inside this TVL, and its BOLD sits in the Stability Pools).
  {
    const addr = "0x23346B04a7f55b8760E5860AA5A77383D63491cD";
    console.log(`\n=== Yearn ysyBOLD ===`);
    const rows = [];
    let prev = null;
    for (let e = 1; e <= currentEpoch; e++) {
      const blockTag = "0x" + epochBlock[e].block.toString(16);
      const [supply, price] = await Promise.all([safeCall(addr, SELECTORS.totalSupply, blockTag), ysyBoldPriceAt(blockTag)]);
      if (supply == null || supply === 0n || price == null) { prev = null; continue; }
      const tvlUsd = (Number(supply) / 1e18) * price;
      const revenueUsd = prev ? (price / prev.price - 1) * prev.tvlUsd : null;
      rows.push({
        epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
        tvlUsd: Math.round(tvlUsd),
        ysyBoldPriceBold: Math.round(price * 1e6) / 1e6,
        feesUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        pilUsd: 0, otherIncentivesUsd: 0,
        totalRevenueUsd: revenueUsd != null ? Math.round(revenueUsd * 100) / 100 : null,
        revenuePerDollarPil: null,
        estApr: prev ? Math.round(((price / prev.price - 1) * PERIOD.PER_YEAR) * 10000) / 10000 : null,
      });
      prev = { price, tvlUsd };
    }
    for (const r of rows.slice(-4)) console.log(`  epoch ${r.epoch}: ${r.ysyBoldPriceBold} BOLD/ysyBOLD, TVL $${r.tvlUsd}, fees $${r.feesUsd}, APR ${r.estApr != null ? (r.estApr * 100).toFixed(2) + "%" : "n/a"}`);
    console.log(`  ${rows.length} epochs with data`);
    output.pools.push({ id: "yearn-ysybold", label: "Yearn ysyBOLD", chain: "Ethereum", address: addr, pilInitiative: null, epochRows: rows, isDex: false });
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(PERIOD.out("data/pools-vaults.json"), JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pools-vaults.json (${output.pools.length} pools)`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
