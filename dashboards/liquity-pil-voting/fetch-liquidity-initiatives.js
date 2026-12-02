// Liquidity Initiatives table (batch 3rd stage) - bribe-market data layered on top of the
// existing governance (Part 1) and pools (Part 2) datasets. Doesn't recompute TVL/volume/PIL/APR
// at all - those are already correct in data/pil-voting-data.json and data/pools-*.json and get
// joined at render time in the dashboard. This script's only job is the genuinely new metric:
// real bribe-market activity read directly from each initiative's own contract.
//
// Liquity ships every initiative as (or alongside) a standard BribeInitiative wrapper: any address
// can permissionlessly depositBribe(boldAmount, bribeTokenAmount, epoch) to pay LQTY voters who
// allocate to that initiative - a bribe market native to the protocol, not a third-party platform.
// Verified which of the 12 known initiatives implement it by probing bribeByEpoch(1) live (7 do:
// both Curve pools, IPOR Carry Vault, Bribes BOLD/USDC, SMARDEX, Ekubo, BOLD/kpkUSDC - Uniswap v4's
// Merkl-campaign contract and the others do not and revert).
//
// "Bribes BOLD/USDC" (group: Convex) is a special case: its whole purpose is the *opposite* flow -
// it forwards its own claimed PIL onward as a bribe on Votium to direct Convex/vlCVX gauge-weight
// votes toward the Curve BOLD/USDC gauge (confirmed onchain: its gauge() getter returns the exact
// same address as the "Curve: USDC" initiative's gauge()). That outbound flow has its own event,
// DepositIntoVotium(uint256), read separately below and never confused with the general "Bribes"
// column (which for this initiative measures the opposite, inbound direction - has anyone bribed
// LQTY holders to vote for the *bribing* initiative itself - genuinely zero so far).
//
// Event topic0s below were NOT all resolvable via 4byte.directory (DepositIntoVotium especially is
// too project-specific to be crowd-sourced there), so they were identified empirically: pulled raw
// unfiltered logs from the Convex Bribes contract, matched each distinct topic0 to the ABI's event
// list by decoded field count/shape (DepositIntoVotium is the only event with exactly one uint256
// param -> exactly 32 bytes of data, unambiguous). DepositBribe's topic0 (4-word/128-byte payload)
// WAS found via 4byte and cross-checked by decoding real samples: word0 decodes to a plausible
// address, word3 to a small integer in the live epoch range - consistent with
// DepositBribe(address depositor, uint256 boldAmount, uint256 bribeTokenAmount, uint256 epoch).
//
// Run: node fetch-liquidity-initiatives.js
// Output: data/liquidity-initiatives.json

const { rpcCall, ethCall, getAnchor, findBlockAtTimestamp, getBlockTimestamp, word, uintFromWord, fetchJson } = require("./lib-onchain");
const fs = require("fs");

const EPOCH_START = 1746662400;
const EPOCH_DURATION = 604800;
const CHUNK = 500000;

const DEPOSIT_BRIBE_TOPIC = "0x8da751404c1c12bd225230d318ca0913aab7a5f98c004ae97cf1b7072e7f119d";
const DEPOSIT_INTO_VOTIUM_TOPIC = "0xee9bb9d64dc7a862b35597075c1e50fe65bfeb95c00fbfd71543605a5bcc005b";
const BOLD_ADDRESS = "0x6440f144b7e50d6a8439336510312d2f54beb01d";

function epochOf(ts) { return Math.floor((ts - EPOCH_START) / EPOCH_DURATION) + 1; }
function epochEndTs(e) { return EPOCH_START + e * EPOCH_DURATION; }

// Bribe-capable initiatives (confirmed live via bribeByEpoch(1) probe - see header note).
// bribeToken is fetched live per-contract below rather than hardcoded, but is listed here for
// reference: Curve x2 & Convex -> CRV, IPOR -> WETH, SMARDEX -> SDEX, Ekubo -> EKUBO,
// kpkUSDC -> a Balancer 50/50 kpkUSDC-Prime/BOLD LP token, priced by DefiLlama at ~$1 (consistent
// with a stable/stable pool token - checked, not assumed).
const BRIBE_CAPABLE = [
  { address: "0xba415afa8fcd65196764b5e08cb4dbf90bee33b4", name: "BOLD/USDC (Curve)" },
  { address: "0x0c76eae597afa2aa163a8c845f7e7e870256ac7e", name: "BOLD/LUSD (Curve)" },
  { address: "0x865c61e03b35975d25442f60ce4621db1e349a2f", name: "IPOR Carry Vault" },
  { address: "0x69efec83296c711db4a403b1ee281e87f99590d6", name: "Bribes BOLD/USDC (Convex)", isConvexBribeSender: true },
  { address: "0xa58fbe38aab33b9fadef1b5aaff4d7bc27c43ad4", name: "SMARDEX BOLD/WUSDN Balancer" },
  { address: "0xaeaa52a51e90cfe5d862568fdc99bc7510f53e04", name: "Ekubo Liquidity Inititative" },
  { address: "0x6a1d08b715a79bbb0a2d2e1927e96c18a345586a", name: "BOLD/kpkUSDC (yield-bearing LP)" },
];

async function getLogs(address, topics, fromBlock, toBlock) {
  const out = [];
  for (let from = fromBlock; from <= toBlock; from += CHUNK) {
    const to = Math.min(from + CHUNK - 1, toBlock);
    const logs = await rpcCall("eth_getLogs", [{ address, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16), topics }]);
    out.push(...logs);
  }
  return out;
}

// Weekly historical price series from DefiLlama, same pattern used for ETH pricing in
// fetch-pools-vaults.js. Returns a lookup function; null coin (unpriceable token) -> always null.
async function priceSeriesFor(chainAddr) {
  if (!chainAddr) return () => null;
  try {
    const resp = await fetchJson(`https://coins.llama.fi/chart/${chainAddr}?start=${EPOCH_START}&span=80&period=7d`);
    const series = resp.coins[chainAddr]?.prices;
    if (!series || !series.length) return () => null;
    return (ts) => {
      const applicable = series.filter((p) => p.timestamp <= ts).slice(-1)[0];
      return applicable ? applicable.price : series[0].price;
    };
  } catch {
    return () => null;
  }
}

async function main() {
  const anchor = await getAnchor();
  const startBlock = await findBlockAtTimestamp(EPOCH_START - 7 * 86400, anchor);
  console.log(`Scanning blocks ${startBlock} -> ${anchor.block} for bribe-market events`);

  const output = { generatedAt: new Date().toISOString(), initiatives: {} };

  for (const ini of BRIBE_CAPABLE) {
    console.log(`\n=== ${ini.name} ===`);
    const bribeTokenAddr = "0x" + (await ethCall(ini.address, "0x58c93f78")).slice(-40);
    const chainAddr = `ethereum:${bribeTokenAddr}`;
    const priceAt = bribeTokenAddr === "0x0000000000000000000000000000000000000000" ? () => null : await priceSeriesFor(chainAddr);

    const logs = await getLogs(ini.address, [DEPOSIT_BRIBE_TOPIC], startBlock, anchor.block);
    console.log(`  bribeToken=${bribeTokenAddr}  DepositBribe events=${logs.length}`);

    const bribesUsdByEpoch = {};
    let unpricedTokenAmount = 0;
    for (const log of logs) {
      const boldAmount = Number(uintFromWord(word(log.data, 1))) / 1e18;
      const bribeTokenAmount = Number(uintFromWord(word(log.data, 2))) / 1e18;
      const epoch = Number(uintFromWord(word(log.data, 3)));
      const ts = epochEndTs(epoch);
      const bribeTokenPrice = bribeTokenAmount > 0 ? priceAt(ts) : 0;
      if (bribeTokenAmount > 0 && bribeTokenPrice == null) {
        unpricedTokenAmount += bribeTokenAmount; // e.g. the Balancer LP token on kpkUSDC - no reliable price found
        continue;
      }
      const usd = boldAmount * 1 + bribeTokenAmount * (bribeTokenPrice || 0);
      bribesUsdByEpoch[epoch] = (bribesUsdByEpoch[epoch] || 0) + usd;
    }
    for (const e in bribesUsdByEpoch) bribesUsdByEpoch[e] = Math.round(bribesUsdByEpoch[e] * 100) / 100;
    if (unpricedTokenAmount > 0) console.log(`  NOTE: ${unpricedTokenAmount} units of bribeToken left unpriced (no reliable $ source) - excluded, not guessed`);
    console.log(`  epochs with a bribe: ${Object.keys(bribesUsdByEpoch).join(", ") || "none"}`);

    output.initiatives[ini.address] = { name: ini.name, bribeToken: bribeTokenAddr, bribesUsdByEpoch };

    if (ini.isConvexBribeSender) {
      const votiumLogs = await getLogs(ini.address, [DEPOSIT_INTO_VOTIUM_TOPIC], startBlock, anchor.block);
      console.log(`  DepositIntoVotium events=${votiumLogs.length}`);
      const votiumUsdByEpoch = {};
      for (const log of votiumLogs) {
        const amountBold = Number(uintFromWord(word(log.data, 0))) / 1e18;
        const ts = await getBlockTimestamp(parseInt(log.blockNumber, 16));
        const epoch = epochOf(ts);
        votiumUsdByEpoch[epoch] = (votiumUsdByEpoch[epoch] || 0) + amountBold; // BOLD ~$1
      }
      for (const e in votiumUsdByEpoch) votiumUsdByEpoch[e] = Math.round(votiumUsdByEpoch[e] * 100) / 100;
      console.log(`  epochs with a Votium deposit: ${Object.keys(votiumUsdByEpoch).join(", ") || "none"}`);
      output.initiatives[ini.address].votiumBribeUsdByEpoch = votiumUsdByEpoch;
    }
  }

  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/liquidity-initiatives.json", JSON.stringify(output, null, 2));
  console.log(`\nWrote data/liquidity-initiatives.json`);
}

main().catch((err) => { console.error("FATAL:", err); process.exit(1); });
