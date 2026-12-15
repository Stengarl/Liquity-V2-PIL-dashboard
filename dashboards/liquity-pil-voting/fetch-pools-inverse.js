// BOLD non-DEX vault - Inverse Finance FiRM, ysyBOLD market (batch 8, added 2026-10-13)
//
// FiRM (firm.inverse.finance) is Inverse Finance's isolated lending protocol: a borrower deposits a
// collateral token into a Market, which keeps it in a personal escrow (one minimal-proxy clone of
// SimpleERC20Escrow per user, so the token just sits there), and borrows DOLA against it. The rate is
// fixed by holding/spending DBR (DOLA Borrowing Rights), so borrowers pay DBR, not an interest accrual.
// This market takes ysyBOLD (Yearn "Staked yBOLD", 0x2334...91cD) - the same collateral as the Flexmeow
// and Asymmetry rows - so it is read the same way: what the deposited collateral earns is ysyBOLD's own
// yield (Liquity Stability Pool yield collected by Yearn's strategy). The DBR borrowers pay is Inverse's
// revenue, not the depositors', so it is NOT counted (same exclusion as Flexmeow/Asymmetry borrow rates).
//
// Verified live 2026-10-13 (not name-matched): Market 0xa956...Fcf02d reports collateral() == ysyBOLD,
// oracle() 0xaBe1...cce8, borrowController() 0x01EC...4ce8, escrowImplementation() 0xc060...010f,
// collateralFactorBps 8500. First block with code: 26,140,631 (2026-10-07 12:52 UTC); first escrow /
// deposit 2026-10-13 09:52 UTC. Each escrow is a 45-byte EIP-1167 clone of the implementation and its
// balance() == ysyBOLD.balanceOf(escrow). The oracle's viewPrice(ysyBOLD) = our BOLD-per-ysyBOLD price x
// BOLD/USD (1.0936 vs 1.0989 x ~$0.995 that day); BOLD is taken at $1 here, like every other row.
//
// What is measured, all onchain except the Merkl campaign definitions:
// - Collateral (ysyBOLD shares) = running sum of ysyBOLD Transfer events into / out of the escrows
//   (escrows listed from the Market's CreateEscrow events) - catches deposits, withdrawals, liquidations
//   and plain transfers alike. Checked against the sum of balanceOf(escrow) at the last block.
// - DOLA debt = running sum of the Market's Borrow (+), Repay (-), ForceReplenish (+replenishmentCost)
//   and Liquidate (-repaidDebt) events - the only places totalDebt changes. Checked against totalDebt().
// - ysyBOLD price P (BOLD per ysyBOLD, lib-onchain ysyBoldPriceAt) read once a day and at every epoch
//   boundary, linear in between.
// - "LP fees" = ysyBOLD yield earned by the collateral: sum over sub-intervals of shares x (P_b - P_a).
//   Daily sub-intervals (plus every collateral change) rather than one weekly step, because this market
//   opened mid-epoch and its TVL moves fast while it fills up - a weekly "growth x previous TVL" would
//   read 0 for its first epoch.
// - "Incentives for borrowers" (`incentivesBorrowersUsd`; "Other incentives" until 2026-10-22, when the
//   table split lender and borrower incentives) = the BOLD that Merkl campaigns pay DOLA borrowers on this market (FIRM_DEBT
//   campaigns, not PIL: created by Inverse - Merkl creator tag "inverse" - and not tied to any governance
//   initiative). Campaign terms come from Merkl's public API; the amount per sub-interval is rebuilt from
//   the onchain debt with Merkl's rule: a MAX_APR campaign pays min(target APR x debt, budget / duration)
//   per second, a plain campaign pays budget / duration while anyone borrows. DOLA and BOLD both at $1.
//   Cross-checked against Merkl's own accrued totals (/v4/rewards?campaignId=) when they are available.
//   These incentives are why FiRM showed negative borrow rates on this market: DBR cost minus a 5 % BOLD APR.
//   The only campaign ended on 2026-12-12 00:01 UTC (no rate reduction since; rows after it get $0).
// - Lender APR (`estApr`) = the depositors' side only (ysyBOLD yield + PIL) / time-weighted TVL, annualized
//   over 52 epochs - so a partial first epoch (the market existed for only part of it) is not diluted by the
//   days before it opened. The Merkl BOLD is the borrowers' and is netted off the borrow rate on the page
//   (rate = DBR price, fetch-borrow-rates.js), over `avgDebtUsd` (debt time-weighted the same way).
//
// Snapshot: rows stop at data/pil-voting-data.json's generatedAt (the governance snapshot every other
// batch was fetched at), so this batch lines up with the rest of POOLS_DATA even when it is fetched
// days later. Epochs before the first deposit are skipped (no row), like Asymmetry's empty branch.
// `--live` ignores the snapshot (rows up to the current block) - for checks only, never for the page.
//
// Run: node fetch-pools-inverse.js [--live] [--out=path]
// Output: data/pools-inverse.json

const fs = require("fs");
const { rpcCall, ethCall, getBlockTimestamp, findBlockAtTimestamp, getAnchor, fetchJson, sleep, pace, ysyBoldPriceAt, snapshotTs, YSYBOLD } = require("./lib-onchain");

const PERIOD = require("./lib-period"); // periods = epochs, or UTC days with --daily (2026-12-10)
const EPOCH_START = PERIOD.START;
const EPOCH_DURATION = PERIOD.LEN;
const DAY = 86400;
const YEAR = 365 * DAY; // Merkl annualizes APR campaigns over 365 days

const MARKET = "0xa95605313EB4544f784e699dE93e9232DbFcf02d";
const DEPLOY_BLOCK = 26140631;
const BOLD = "0x6440f144b7e50D6a8439336510312d2F54beB01D";
const LOG_CHUNK = 10000; // blocks per eth_getLogs (Tenderly public mainnet accepts it)
const ESCROWS_PER_FILTER = 40;

const TOPIC = {
  CreateEscrow: "0x1cfd6e6fe6d92716198ef80381fd40e4338b9a461cc4fc235c51b152f7f83015",
  Deposit: "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c",
  Withdraw: "0x9b1bfa7fa9ee420a16e124f794c35ac9f90472acc99140eb2f6447c714cad8eb",
  Borrow: "0xcbc04eca7e9da35cb1393a6135a199ca52e450d5e9251cbd99f7847d33a36750",
  Repay: "0x05f2eeda0e08e4b437f487c8d7d29b14537d15e3488170dc3de5dbdf8dac4684",
  ForceReplenish: "0x4698a1ec7cccc25dc05f3bca2a39b8c5b34ef0bed1f9fc6ee939154fec5e244d",
  Liquidate: "0xf3fa0eaee8f258c23b013654df25d1527f98a5c7ccd5e951dd77caca400ef972",
  Transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
};
const SELECTORS = { totalDebt: "0xfc7b9c18", balanceOf: "0x70a08231" };

const args = process.argv.slice(2);
const LIVE = args.includes("--live");
const OUT = (args.find((a) => a.startsWith("--out=")) || "--out=" + PERIOD.out("data/pools-inverse.json")).slice(6);

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochStartTs(e) { return EPOCH_START + (e - 1) * EPOCH_DURATION; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }
const hex = (n) => "0x" + n.toString(16);
const topicAddr = (a) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
const dataWord = (log, i) => BigInt("0x" + log.data.slice(2 + i * 64, 66 + i * 64));
const wad = (x) => Number(x) / 1e18;
const r2 = (x) => Math.round(x * 100) / 100;

async function getLogs(filter, fromBlock, toBlock) {
  const out = [];
  for (let from = fromBlock; from <= toBlock; from += LOG_CHUNK) {
    const to = Math.min(toBlock, from + LOG_CHUNK - 1);
    out.push(...(await rpcCall("eth_getLogs", [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }])));
  }
  return out;
}

const tsCache = new Map();
async function blockTs(block) {
  if (!tsCache.has(block)) tsCache.set(block, await getBlockTimestamp(block));
  return tsCache.get(block);
}

// Every Merkl campaign on this market (opportunity identifier = market address), past and live.
async function fetchMerklCampaigns() {
  const opps = await fetchJson(`https://api.merkl.xyz/v4/opportunities?chainId=1&identifier=${MARKET}&items=50`);
  const campaigns = [];
  for (const o of opps.filter((x) => x.identifier.toLowerCase() === MARKET.toLowerCase())) {
    const full = await fetchJson(`https://api.merkl.xyz/v4/opportunities/${o.id}?campaigns=true`);
    for (const c of full.campaigns || []) {
      const dm = (c.params && c.params.distributionMethodParameters) || {};
      const isMaxApr = dm.distributionMethod === "MAX_APR";
      const token = c.rewardToken || {};
      const isBold = (token.address || "").toLowerCase() === BOLD.toLowerCase();
      const amount = Number(BigInt(c.amount)) / 10 ** token.decimals;
      campaigns.push({
        campaignId: c.campaignId,
        opportunity: full.name,
        type: c.type,
        start: Number(c.startTimestamp),
        end: Number(c.endTimestamp),
        amount,
        rewardToken: token.symbol,
        rewardPriceUsd: isBold ? 1 : token.price, // BOLD at $1 like everywhere else; any other token at Merkl's spot price
        distributionMethod: dm.distributionMethod || "UNIFORM",
        targetApr: isMaxApr ? Number(dm.distributionSettings.apr) : null,
        creator: c.creatorAddress,
        creatorTag: c.creator && c.creator.creatorId ? c.creator.creatorId : null,
        computedUntil: c.campaignStatus ? Number(c.campaignStatus.computedUntil) : null,
      });
    }
  }
  return campaigns.sort((a, b) => a.start - b.start);
}

// Reward tokens per second a campaign pays while the market owes `debt` DOLA.
function campaignRate(c, debt) {
  if (debt <= 0) return 0;
  const budgetRate = c.amount / (c.end - c.start);
  return c.targetApr != null ? Math.min((c.targetApr * debt) / YEAR, budgetRate) : budgetRate;
}

// Merkl's own accrued total for a campaign (claimable root + pending), all recipients.
async function merklAccrued(campaignId) {
  let total = 0;
  for (let page = 0; page < 50; page++) {
    const rows = await fetchJson(`https://api.merkl.xyz/v4/rewards/?campaignId=${campaignId}&chainId=1&items=100&page=${page}`);
    for (const r of rows) total += Number(BigInt(r.amount || "0") + BigInt(r.pending || "0")) / 1e18;
    if (rows.length < 100) break;
    await pace(250);
  }
  return total;
}

// Piecewise-constant series from (ts, delta) steps: value just after `ts` (steps at ts included).
function stepper(steps) {
  const s = [...steps].sort((a, b) => a.ts - b.ts);
  return (ts) => s.reduce((v, x) => (x.ts <= ts ? v + x.delta : v), 0);
}

async function main() {
  const govData = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const anchor = await getAnchor();
  const lastTs = LIVE ? anchor.ts : Math.min(snapshotTs(), anchor.ts);
  const lastBlock = LIVE ? anchor.block : await findBlockAtTimestamp(lastTs, anchor);
  console.log(`${LIVE ? "LIVE (checks only)" : "snapshot " + govData.generatedAt} -> rows up to block ${lastBlock}, epoch ${epochOf(lastTs)}`);

  // Not a registered initiative today - checked against the governance dataset rather than assumed.
  const knownIni = govData.initiatives.find((i) => i.address.toLowerCase() === MARKET.toLowerCase());
  const pilMap = {};
  // PIL voted in epoch N is paid out in epoch N+1 -> joined to the N+1 row (see lib-pil.js).
  if (knownIni) Object.assign(pilMap, require("./lib-pil").pilReceivedByEpoch(govData)[knownIni.address]);

  // Metadata only (not rows): when the first collateral arrived, even if after the snapshot, so the page
  // can say why the row is still empty.
  const firstDeposit = (await getLogs({ address: MARKET, topics: [TOPIC.Deposit] }, DEPLOY_BLOCK, anchor.block))[0];
  const firstDepositAt = firstDeposit ? new Date((await blockTs(parseInt(firstDeposit.blockNumber, 16))) * 1000).toISOString() : null;
  const campaigns = await fetchMerklCampaigns();
  console.log(`  Merkl: ${campaigns.length} campaign(s) - ` + campaigns.map((c) => `${c.amount} ${c.rewardToken} ${new Date(c.start * 1000).toISOString().slice(0, 16)} -> ${new Date(c.end * 1000).toISOString().slice(0, 16)}, ${c.distributionMethod}${c.targetApr != null ? " " + c.targetApr * 100 + "%" : ""}, creator ${c.creatorTag || c.creator}`).join("; "));

  const rows = [];
  let escrows = [];
  let check = null;
  if (lastBlock >= DEPLOY_BLOCK) {
    // 1. Market events: escrows + debt steps.
    const mlogs = await getLogs({ address: MARKET }, DEPLOY_BLOCK, lastBlock);
    const debtSteps = [];
    for (const l of mlogs) {
      const t = l.topics[0];
      const block = parseInt(l.blockNumber, 16);
      if (t === TOPIC.CreateEscrow) escrows.push("0x" + l.data.slice(26, 66).toLowerCase());
      else if (t === TOPIC.Borrow) debtSteps.push({ block, delta: wad(dataWord(l, 0)) });
      else if (t === TOPIC.Repay) debtSteps.push({ block, delta: -wad(dataWord(l, 0)) });
      else if (t === TOPIC.ForceReplenish) debtSteps.push({ block, delta: wad(dataWord(l, 1)) }); // replenishmentCost
      else if (t === TOPIC.Liquidate) debtSteps.push({ block, delta: -wad(dataWord(l, 0)) }); // repaidDebt
    }
    // 2. ysyBOLD moving into / out of the escrows.
    const seen = new Set();
    const shareSteps = [];
    const escrowSet = new Set(escrows);
    for (let i = 0; i < escrows.length; i += ESCROWS_PER_FILTER) {
      const group = escrows.slice(i, i + ESCROWS_PER_FILTER).map(topicAddr);
      for (const topics of [[TOPIC.Transfer, null, group], [TOPIC.Transfer, group]]) {
        for (const l of await getLogs({ address: YSYBOLD, topics }, DEPLOY_BLOCK, lastBlock)) {
          const key = l.transactionHash + ":" + l.logIndex;
          if (seen.has(key)) continue;
          seen.add(key);
          const from = "0x" + l.topics[1].slice(26), to = "0x" + l.topics[2].slice(26);
          const amt = wad(dataWord(l, 0));
          const delta = (escrowSet.has(to) ? amt : 0) - (escrowSet.has(from) ? amt : 0);
          if (delta) shareSteps.push({ block: parseInt(l.blockNumber, 16), delta });
        }
      }
    }
    for (const s of [...debtSteps, ...shareSteps]) s.ts = await blockTs(s.block);
    const sharesAt = stepper(shareSteps), debtAt = stepper(debtSteps);

    // 3. Checks against direct state reads at the last block.
    const tag = hex(lastBlock);
    const balances = await Promise.all(escrows.map((e) => ethCall(YSYBOLD, SELECTORS.balanceOf + e.slice(2).padStart(64, "0"), tag)));
    const sharesRead = balances.reduce((s, b) => s + wad(BigInt(b)), 0);
    const debtRead = wad(BigInt(await ethCall(MARKET, SELECTORS.totalDebt, tag)));
    const sharesEv = shareSteps.reduce((s, x) => s + x.delta, 0), debtEv = debtSteps.reduce((s, x) => s + x.delta, 0);
    console.log(`  ${escrows.length} escrows; ysyBOLD from transfers ${sharesEv.toFixed(4)} vs balanceOf ${sharesRead.toFixed(4)}; DOLA debt from events ${debtEv.toFixed(4)} vs totalDebt() ${debtRead.toFixed(4)}`);
    if (Math.abs(sharesEv - sharesRead) > 1e-6 * Math.max(1, sharesRead)) throw new Error("collateral reconstruction does not match escrow balances");
    if (Math.abs(debtEv - debtRead) > 1e-6 * Math.max(1, debtRead)) throw new Error("debt reconstruction does not match totalDebt()");

    // 4. ysyBOLD price, daily + epoch boundaries, from the first collateral on.
    const firstTs = shareSteps.length ? Math.min(...shareSteps.map((s) => s.ts)) : null;
    if (firstTs != null) {
      const sampleTs = new Set([firstTs, lastTs]);
      for (let t = epochStartTs(epochOf(firstTs)); t < lastTs; t += DAY) if (t > firstTs) sampleTs.add(t);
      const samples = [];
      for (const t of [...sampleTs].sort((a, b) => a - b)) {
        const block = t === lastTs ? lastBlock : await findBlockAtTimestamp(t, anchor);
        const p = await ysyBoldPriceAt(hex(block));
        if (p == null) throw new Error(`ysyBOLD price unreadable at block ${block}`);
        samples.push({ ts: t, p });
      }
      const priceAt = (ts) => {
        if (ts <= samples[0].ts) return samples[0].p;
        for (let i = 1; i < samples.length; i++) {
          const a = samples[i - 1], b = samples[i];
          if (ts <= b.ts) return a.p + ((b.p - a.p) * (ts - a.ts)) / (b.ts - a.ts);
        }
        return samples[samples.length - 1].p;
      };

      // 5. Integrate epoch by epoch over every breakpoint (collateral/debt change, price sample, campaign edge).
      const allBreaks = [...shareSteps.map((s) => s.ts), ...debtSteps.map((s) => s.ts), ...samples.map((s) => s.ts),
        ...campaigns.flatMap((c) => [c.start, c.end])];
      for (let e = epochOf(firstTs); e <= epochOf(lastTs); e++) {
        const e0 = Math.max(epochStartTs(e), firstTs), e1 = Math.min(epochEndTs(e), lastTs);
        if (e1 <= e0) continue;
        const pts = [...new Set([e0, e1, ...allBreaks.filter((t) => t > e0 && t < e1)])].sort((a, b) => a - b);
        let yieldBold = 0, tvlSeconds = 0, debtSeconds = 0, merkl = 0;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          const shares = sharesAt(a), debt = debtAt(a), pa = priceAt(a), pb = priceAt(b);
          yieldBold += shares * (pb - pa);
          tvlSeconds += shares * ((pa + pb) / 2) * (b - a);
          debtSeconds += debt * (b - a);
          for (const c of campaigns) {
            const overlap = Math.min(b, c.end) - Math.max(a, c.start);
            if (overlap > 0) merkl += campaignRate(c, debt) * overlap * c.rewardPriceUsd;
          }
        }
        const shares = sharesAt(e1), price = priceAt(e1);
        const feesUsd = r2(yieldBold);
        const pilUsd = pilMap[e] || 0;
        const incentivesBorrowersUsd = r2(merkl);
        const lenderSide = feesUsd + pilUsd;
        const total = r2(lenderSide + incentivesBorrowersUsd);
        rows.push({
          epoch: e, startsAt: epochStartTs(e), endsAt: epochEndTs(e),
          tvlUsd: Math.round(shares * price),
          debtUsd: Math.round(debtAt(e1)), // DOLA, ~$1
          collateralYsyBold: r2(shares),
          ysyBoldPriceBold: Math.round(price * 1e6) / 1e6,
          avgTvlUsd: Math.round(tvlSeconds / EPOCH_DURATION), // time-weighted over the whole epoch (0 before the market opened)
          avgDebtUsd: Math.round(debtSeconds / EPOCH_DURATION), // same weighting
          feesUsd,
          pilUsd: r2(pilUsd),
          otherIncentivesUsd: 0,
          pilBorrowersUsd: 0,
          incentivesBorrowersUsd,
          totalRevenueUsd: total,
          revenuePerDollarPil: pilUsd > 0 ? r2(total / pilUsd) : null,
          estApr: tvlSeconds > 0 ? Math.round(((lenderSide * PERIOD.PER_YEAR * EPOCH_DURATION) / tvlSeconds) * 10000) / 10000 : null,
        });
      }

      // 6. Cross-check the rebuilt Merkl amounts against Merkl's own accrual, up to the time Merkl has computed.
      for (const c of campaigns.filter((x) => x.computedUntil && x.computedUntil <= lastTs && x.computedUntil > x.start)) {
        const pts = [...new Set([c.start, c.computedUntil, ...allBreaks.filter((t) => t > c.start && t < c.computedUntil)])].sort((a, b) => a - b);
        let rebuilt = 0;
        for (let i = 1; i < pts.length; i++) rebuilt += campaignRate(c, debtAt(pts[i - 1])) * (pts[i] - pts[i - 1]);
        const merklSays = await merklAccrued(c.campaignId);
        check = { campaignId: c.campaignId, until: new Date(c.computedUntil * 1000).toISOString(), rebuilt: Math.round(rebuilt * 1e4) / 1e4, merkl: Math.round(merklSays * 1e4) / 1e4 };
        console.log(`  Merkl check ${c.campaignId.slice(0, 10)}: rebuilt ${rebuilt.toFixed(4)} vs Merkl accrued ${merklSays.toFixed(4)} ${c.rewardToken} up to ${check.until}`);
      }
    }
  }

  for (const r of rows.slice(-6)) {
    console.log(`  epoch ${r.epoch}: ${r.collateralYsyBold} ysyBOLD @ ${r.ysyBoldPriceBold} = $${r.tvlUsd} (avg $${r.avgTvlUsd}), debt ${r.debtUsd} DOLA (avg ${r.avgDebtUsd}), yield $${r.feesUsd}, Merkl $${r.incentivesBorrowersUsd}, lender APR ${r.estApr != null ? (r.estApr * 100).toFixed(2) + "%" : "n/a"}`);
  }
  console.log(`  ${rows.length} epoch row(s)${rows.length ? " (first: " + rows[0].epoch + ")" : " - no collateral before the snapshot"}; first deposit ${firstDepositAt}`);

  const output = {
    generatedAt: new Date().toISOString(),
    snapshotAt: LIVE ? new Date(lastTs * 1000).toISOString() : govData.generatedAt,
    pools: [{
      id: "inverse-firm-ysybold",
      label: "Inverse Finance ysyBOLD/DOLA",
      chain: "Ethereum",
      address: MARKET,
      pilInitiative: knownIni ? knownIni.address : null,
      firstDepositAt,
      merklCampaigns: campaigns.map(({ computedUntil, ...c }) => c),
      merklCheck: check,
      epochRows: rows,
      isDex: false,
    }],
  };
  fs.writeFileSync(OUT, JSON.stringify(output, null, 2));
  console.log(`Wrote ${OUT}`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
