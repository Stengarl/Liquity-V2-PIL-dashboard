// BOLD non-DEX vault - Asymmetry USDaf, ysyBOLD collateral branch (batch 7, added 2026-10-05)
//
// USDaf (usdaf.asymmetry.finance) is a Liquity-V2 fork. One of its collateral branches takes
// ysyBOLD (Yearn "Staked yBOLD", 0x2334...91cD) - the same collateral as the Flexmeow row, and listed
// by liquity.org/earn among the BOLD "Yield Venues". Same nature as Flexmeow: borrowers deposit ysyBOLD
// and mint USDaf against it, so what the deposited collateral earns is ysyBOLD's own yield (the Liquity
// Stability Pool yield that Yearn's strategy collects), independent of the leverage taken.
//
// Branch addresses, verified live 2026-10-05 (not name-matched): ActivePool 0xB87E...fB63 reports
// collToken() == ysyBOLD, troveManagerAddress() 0xF8a2...1718, defaultPoolAddress() 0x27F5...B212.
// TroveManager.getEntireBranchColl() == ActivePool.getCollBalance() + DefaultPool.getCollBalance()
// (212,489.74 ysyBOLD that day, DefaultPool empty), so both pools are summed here.
//
// Revenue: ysyBOLD's yield is MEASURED onchain epoch by epoch (the Flexmeow row uses the same method
// since 2026-10-06): price P = BOLD per ysyBOLD = ysyBOLD.convertToAssets(1e18) [-> yBOLD] x yBOLD.convertToAssets(1e18) [-> BOLD] (yBOLD itself
// stays at 1.0 - Yearn streams the yield to the staked wrapper), read at each epoch-end block;
// revenue(e) = (P_e / P_e-1 - 1) x TVL_e-1, the same share-price-growth method as IPOR / Euler. BOLD is
// taken at $1, like the Euler eBOLD row. Borrower interest on USDaf is NOT counted (it goes to USDaf's
// own Stability Pool / protocol, same exclusion as Flexmeow's average borrow rate).
//
// Snapshot: rows stop at data/pil-voting-data.json's generatedAt (the governance snapshot every other
// batch was fetched at), so this batch lines up with the rest of POOLS_DATA even when it is fetched
// days later. Re-run after fetch-data.js on a full refresh and it follows the new snapshot.
//
// Run: node fetch-pools-asymmetry.js
// Output: data/pools-asymmetry.json

const fs = require("fs");
const { ethCall, findBlockAtTimestamp, getAnchor, ysyBoldPriceAt, YSYBOLD } = require("./lib-onchain");

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;

const ACTIVE_POOL = "0xB87E1e1c4CC2DEcaDa13025a8DC8A94bdB77fB63";
const DEFAULT_POOL = "0x27f539ec3fa3e548e10d4ac883534eba891bb212";

const SELECTORS = {
  getCollBalance: "0x0367b302",
  getBoldDebt: "0x45507998",
};

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

// null on revert/empty = contract not deployed yet at that block (same convention as fetch-pools-vaults.js)
async function safeCall(to, data, blockTag) {
  try {
    const r = await ethCall(to, data, blockTag);
    if (!r || r === "0x") return null;
    return BigInt(r);
  } catch {
    return null;
  }
}

async function main() {
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const snapshotTs = Math.floor(Date.parse(govData.generatedAt) / 1000);
  const anchor = await getAnchor();
  const lastTs = Math.min(snapshotTs, anchor.ts);
  const lastEpoch = epochOf(lastTs);
  console.log(`snapshot ${govData.generatedAt} -> rows up to epoch ${lastEpoch}`);

  // Not a registered initiative today - checked against the governance dataset rather than assumed,
  // so an initiative registered later for this branch would be picked up on refresh.
  const knownIni = govData.initiatives.find((i) => [ACTIVE_POOL, YSYBOLD].map((a) => a.toLowerCase()).includes(i.address.toLowerCase()));
  const pilMap = {};
  // PIL voted in epoch N is paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  if (knownIni) Object.assign(pilMap, require("./lib-pil").pilReceivedByEpoch(govData)[knownIni.address]);

  const rows = [];
  let prev = null; // { price, tvlUsd }
  for (let e = 1; e <= lastEpoch; e++) {
    const targetTs = Math.min(epochEndTs(e), lastTs);
    const block = await findBlockAtTimestamp(targetTs, anchor);
    const tag = "0x" + block.toString(16);
    const [collActive, collDefault, debt, price] = await Promise.all([
      safeCall(ACTIVE_POOL, SELECTORS.getCollBalance, tag),
      safeCall(DEFAULT_POOL, SELECTORS.getCollBalance, tag),
      safeCall(ACTIVE_POOL, SELECTORS.getBoldDebt, tag),
      ysyBoldPriceAt(tag), // BOLD per ysyBOLD (lib-onchain, shared with the Flexmeow row)
    ]);
    if (collActive == null || price == null) { prev = null; continue; }
    const coll = (Number(collActive) + Number(collDefault || 0n)) / 1e18;
    if (coll === 0 && rows.length === 0) { prev = null; continue; } // branch deployed but still empty
    const tvlUsd = coll * price;
    const feesUsd = prev ? Math.round((price / prev.price - 1) * prev.tvlUsd * 100) / 100 : null;
    const pilUsd = pilMap[e] || 0;
    const total = feesUsd != null ? Math.round((feesUsd + pilUsd) * 100) / 100 : null;
    rows.push({
      epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
      tvlUsd: Math.round(tvlUsd),
      debtUsd: debt != null ? Math.round(Number(debt) / 1e18) : null, // USDaf, ~$1
      collateralYsyBold: Math.round(coll * 100) / 100,
      ysyBoldPriceBold: Math.round(price * 1e6) / 1e6,
      feesUsd,
      pilUsd: Math.round(pilUsd * 100) / 100,
      otherIncentivesUsd: 0,
      totalRevenueUsd: total,
      revenuePerDollarPil: pilUsd > 0 && total != null ? Math.round((total / pilUsd) * 100) / 100 : null,
      // Lender APR = ysyBOLD's own yield (price growth, annualized) + PIL on the end TVL. Not total / end TVL:
      // feesUsd is earned on the previous epoch's TVL, so deposits/withdrawals skewed the ratio (fix 2026-11-05).
      estApr: prev && tvlUsd ? Math.round(((price / prev.price - 1) * PERIOD.PER_YEAR + pilUsd * PERIOD.PER_YEAR / tvlUsd) * 10000) / 10000 : null,
    });
    prev = { price, tvlUsd };
  }

  for (const r of rows.slice(-6)) {
    console.log(`  epoch ${r.epoch}: coll ${r.collateralYsyBold} ysyBOLD @ ${r.ysyBoldPriceBold} = $${r.tvlUsd}, debt ${r.debtUsd}, fees $${r.feesUsd}, APR ${r.estApr != null ? (r.estApr * 100).toFixed(2) + "%" : "n/a"}`);
  }
  console.log(`  ${rows.length} epochs with data (first: ${rows[0] && rows[0].epoch})`);

  const output = {
    generatedAt: new Date().toISOString(),
    snapshotAt: govData.generatedAt,
    pools: [{
      id: "asymmetry-ysybold-usdaf",
      label: "Asymmetry ysyBOLD/USDaf",
      chain: "Ethereum",
      address: ACTIVE_POOL,
      pilInitiative: knownIni ? knownIni.address : null,
      epochRows: rows,
      isDex: false,
    }],
  };
  fs.writeFileSync(PERIOD.out("data/pools-asymmetry.json"), JSON.stringify(output, null, 2));
  console.log("Wrote data/pools-asymmetry.json");
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
