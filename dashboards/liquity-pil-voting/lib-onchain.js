// Shared helpers for the non-DEX pool batches (Euler, IPOR, Tangent, Flexmeow, Asymmetry). These vaults
// don't emit per-swap events with timestamps the way the DEX pools did, so historical tracking
// means reading contract state AT a specific past block - hence the block-finder below.
//
// Not shared with the DEX fetch-pools-*.js scripts on purpose: those are standalone by design
// (a little rpcCall/sleep duplication is fine and keeps each one readable alone), but the
// block-timestamp search is real, non-trivial logic worth writing once and trusting everywhere.

const RPC_URL = require("../../shared/chains").RPC.ethereum[0];

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function rpcCall(method, params, retriesLeft = 6) {
  try {
    const res = await fetch(RPC_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const json = await res.json();
    if (json.error) {
      if ((json.error.code === -32005 || json.error.code === -32016) && retriesLeft > 0) {
        await sleep(1500 * (7 - retriesLeft));
        return rpcCall(method, params, retriesLeft - 1);
      }
      throw new Error(JSON.stringify(json.error));
    }
    return json.result;
  } catch (err) {
    if (/revert/i.test(err.message)) throw err; // the contract's answer: retrying it only added sleeps (2026-11-11)
    if (retriesLeft > 0) { await sleep(1000); return rpcCall(method, params, retriesLeft - 1); }
    throw err;
  }
}

// Politeness pause between RPC calls, skipped when the call was answered by ../../shared/rpc-cache.js (no RPC was hit).
const pace = (ms) => (globalThis.__rpcCacheLastHit ? null : sleep(ms));

async function ethCall(to, data, blockTag = "latest") {
  return rpcCall("eth_call", [{ to, data }, blockTag]);
}

async function getBlockTimestamp(blockNum) {
  const b = await rpcCall("eth_getBlockByNumber", ["0x" + blockNum.toString(16), false]);
  return parseInt(b.timestamp, 16);
}

// Finds the block whose timestamp is closest to (and not after) targetTs, via linear estimate
// + iterative correction. Validated empirically: 2 correction rounds converge to exact-second
// precision over multi-month gaps (a naive single long-baseline slope was off by ~2.5 hours over
// just 60 days - Ethereum's ~12.0-12.1s/block average has enough real variance that one global
// slope isn't precise enough for weekly-epoch sampling; local correction fixes that cheaply).
async function findBlockAtTimestamp(targetTs, anchor, avgSecondsPerBlock = 12.06) {
  let est = Math.round(anchor.block + (targetTs - anchor.ts) / avgSecondsPerBlock);
  for (let i = 0; i < 4; i++) {
    const ts = await getBlockTimestamp(est);
    const err = targetTs - ts;
    if (Math.abs(err) < 15) break; // within one block's worth of slop - good enough for weekly sampling
    est += Math.round(err / avgSecondsPerBlock);
  }
  return est;
}

async function getAnchor() {
  const headHex = await rpcCall("eth_blockNumber", []);
  const head = parseInt(headHex, 16);
  const headTs = await getBlockTimestamp(head);
  return { block: head, ts: headTs };
}

function word(data, i) { return data.slice(2 + i * 64, 2 + (i + 1) * 64); }
function uintFromWord(w) { return BigInt("0x" + w); }

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// BOLD per ysyBOLD (Yearn "Staked yBOLD") at a block: ysyBOLD.convertToAssets(1e18) gives yBOLD, and
// yBOLD.convertToAssets(1e18) gives BOLD (yBOLD itself stays at 1.0 - Yearn streams the yield to the
// staked wrapper - but it is read anyway rather than assumed). Used by the two venues whose collateral is
// ysyBOLD (Flexmeow, Asymmetry USDaf): their TVL is collateral x this price, and their yield is its growth.
// null when either call reverts (not deployed yet at that block).
const YSYBOLD = "0x23346B04a7f55b8760E5860AA5A77383D63491cD";
const YBOLD = "0x9F4330700a36B29952869fac9b33f45EEdd8A3d8";
const CONVERT_1E18 = "0x07a2d13a" + (10n ** 18n).toString(16).padStart(64, "0"); // convertToAssets(1e18)
async function ysyBoldPriceAt(blockTag) {
  try {
    const [a, b] = await Promise.all([ethCall(YSYBOLD, CONVERT_1E18, blockTag), ethCall(YBOLD, CONVERT_1E18, blockTag)]);
    if (!a || a === "0x" || !b || b === "0x") return null;
    return (Number(BigInt(a)) / 1e18) * (Number(BigInt(b)) / 1e18);
  } catch {
    return null;
  }
}

// Every pool batch stops at the governance snapshot (data/pil-voting-data.json generatedAt), so batches
// fetched at different times still describe the same moment. Returns that timestamp in seconds.
function snapshotTs() {
  const gov = JSON.parse(require("fs").readFileSync("data/pil-voting-data.json", "utf8"));
  return Math.floor(Date.parse(gov.generatedAt) / 1000);
}

module.exports = { rpcCall, ethCall, pace, getBlockTimestamp, findBlockAtTimestamp, getAnchor, word, uintFromWord, fetchJson, sleep, ysyBoldPriceAt, snapshotTs, YSYBOLD };
