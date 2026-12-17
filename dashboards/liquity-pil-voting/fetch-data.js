// Liquity V2 - PIL (Protocol Incentivized Liquidity) voting dashboard - data puller
//
// Pulls, decodes and aggregates onchain governance data with NO paid service (no Dune, no
// Graph API key, no Etherscan key). Sources, all verified against liquity/bold + liquity/V2-gov
// on GitHub at build time:
//   - api.liquity.org/v2/governance/*  (Liquity's own static JSON API, GitHub Pages, CORS-open)
//   - api.liquity.org/v2/known-initiatives/ethereum.json  (human labels)
//   - eth_getLogs against the Governance contract via free public RPCs (register/unregister/claim history),
//     kept in data/governance-logs.json so each run only scans the new blocks
//
// Run: node fetch-data.js
// Output: data/pil-voting-data.json

const GOVERNANCE_ADDRESS = "0x807def5e7d057df05c796f4bc75c3fe82bd6eee1";
const GOVERNANCE_DEPLOY_BLOCK = 22496547; // from liquity/bold subgraph/networks.json
const RPC_URLS = [
  require("../../shared/chains").RPC.ethereum[0],
  ...require("../../shared/chains").RPC.ethereum.slice(1),
  "https://eth.drpc.org", // archive eth_call fallback (its free plan has no eth_getLogs over 100 blocks)
];

// Deploy-time constants, verified against liquity/bold contracts/addresses/1.json ("governance.constants")
const CONFIG = {
  epochStart: 1746662400,
  epochDurationSeconds: 604800,
  epochVotingCutoffSeconds: 518400,
  votingThresholdFactor: 0.02, // VOTING_THRESHOLD_FACTOR = 20000000000000000 / 1e18
  registrationFeeBOLD: 100,
  registrationThresholdFactor: 0.0001,
  unregistrationThresholdFactor: 1.000000000000000001,
  unregistrationAfterEpochs: 4,
  minClaim: 0,
  minAccrual: 0,
};

// Topic0 hashes, computed via keccak256(signature) with js-sha3 and cross-checked against a real
// RegisterInitiative log observed on mainnet (exact match) before trusting the other two.
const TOPICS = {
  REGISTER: "0x40318a3f9214cb8917bf252f11a84a919bf9acee5e9b12049e1c99cb52b3b71c",
  UNREGISTER: "0x4b2a06fb31ab5670eed8302066f58582b640ec5a17d06ddd383d30e3e11f1b64",
  CLAIM: "0x023acf63ebe0add874abd78d1a9b96f3384a3128bfdb97bf6c23e91f3d2e6e5a",
};

const API_BASE = "https://api.liquity.org/v2";
const WAD = 10n ** 18n;

function word(data, i) {
  const start = 2 + i * 64;
  return data.slice(start, start + 64);
}
function addrFromWord(w) {
  return ("0x" + w.slice(24)).toLowerCase();
}
function uintFromWord(w) {
  return BigInt("0x" + w);
}

async function rpcCall(method, params) {
  let lastErr;
  for (const url of RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const json = await res.json();
      if (json.error) throw new Error(`${url}: ${JSON.stringify(json.error)}`);
      return json.result;
    } catch (err) {
      lastErr = err;
      console.warn(`  RPC ${method} failed on ${url}: ${err.message}`);
    }
  }
  throw lastErr;
}

// ---- PIL that is allocated but not yet claimed -------------------------------------------------
// PIL for epoch E is only *paid* when someone calls claimForInitiative(initiative) during epoch E+1
// (a manual call, hours to days after E closes) - but the amount is already fixed onchain the moment
// E closes. Governance.getInitiativeState(initiative) returns (status, lastEpochClaim, claimableAmount)
// and can be eth_call'ed without sending a transaction. Validated 2026-10-01 by replaying it at the
// block just before each of the 162 historical ClaimForInitiative events: it reproduced every event's
// amount to 4 decimals. So the latest completed epoch no longer has to wait for the claims.
// Only meaningful for epoch() - 1 (the state is always "last epoch's votes"); an already-claimed
// initiative reads (CLAIMED, claimable 0) and keeps its ClaimForInitiative event amount.
const GOV_EPOCH_SELECTOR = "0x900cf0cf"; // epoch()
const GOV_INITIATIVE_STATE_SELECTOR = "0x972e6d66"; // getInitiativeState(address)
const INITIATIVE_STATUS = ["NONEXISTENT", "WARM_UP", "SKIP", "CLAIMABLE", "CLAIMED", "UNREGISTERABLE", "DISABLED"];

async function fetchClaimablePil(roster) {
  const epochHex = await rpcCall("eth_call", [{ to: GOVERNANCE_ADDRESS, data: GOV_EPOCH_SELECTOR }, "latest"]);
  const claimEpoch = Number(BigInt(epochHex)) - 1;
  const byInitiative = {};
  for (const addr of roster) {
    const data = GOV_INITIATIVE_STATE_SELECTOR + addr.slice(2).toLowerCase().padStart(64, "0");
    let r = null, lastErr = null;
    // The public RPCs rate-limit bursts (-32005): retry with a growing pause. A read that never
    // succeeds must NOT be skipped - that would silently under-report the epoch's PIL - so throw.
    for (let attempt = 1; attempt <= 8 && r === null; attempt++) {
      try { r = await rpcCall("eth_call", [{ to: GOVERNANCE_ADDRESS, data }, "latest"]); }
      catch (err) { lastErr = err; await new Promise((res) => setTimeout(res, 1500 * attempt)); }
    }
    if (r === null) throw new Error(`getInitiativeState(${addr}) failed after 8 attempts: ${lastErr && lastErr.message}`);
    const status = INITIATIVE_STATUS[Number(uintFromWord(word(r, 0)))];
    const claimable = Number(uintFromWord(word(r, 2))) / 1e18;
    if (status === "CLAIMABLE" && claimable > 0) byInitiative[addr] = claimable;
    await new Promise((res) => setTimeout(res, 400)); // stay under the rate limit
  }
  return { claimEpoch, byInitiative };
}

// ---- Allocation state read onchain, for the two epochs the API can lag on ------------------------
// api.liquity.org is rebuilt by an hourly GitHub Action (lands ~:08-:30 past the hour), so for up
// to ~1.5 h after a Thursday 00:00 UTC boundary it misses the last allocation changes of the epoch
// that just closed (2026-10-08: IPOR read 4.39% instead of 3.60%). Governance.initiativeStates(x)
// = (voteLQTY, voteOffset, vetoLQTY, vetoOffset, lastEpochClaim): read at the LAST block of epoch
// curEpoch-1 and at the latest block, it gives the exact allocation behind both epochs' votes.
// Validated 2026-10-08: voteLQTY x epochEnd - voteOffset at the last block of epoch 74 equals the
// votesForInitiativeSnapshot() the contract froze for epoch 74, to the wei, for all 5 qualifying
// initiatives, and their sum equals votesSnapshot().
const GOV_INITIATIVE_STATES_SELECTOR = "0x524fcc80"; // initiativeStates(address)

async function lastBlockBefore(ts) {
  const blockTs = async (b) => parseInt((await rpcCall("eth_getBlockByNumber", ["0x" + b.toString(16), false])).timestamp, 16);
  const head = parseInt(await rpcCall("eth_blockNumber", []), 16);
  let b = head - Math.ceil((await blockTs(head) - ts) / 12);
  for (let i = 0; i < 40; i++) {
    const t = await blockTs(b);
    if (t >= ts) { b -= Math.max(1, Math.ceil((t - ts + 1) / 12)); continue; }
    const tNext = await blockTs(b + 1);
    if (tNext < ts) { b += Math.max(1, Math.floor((ts - tNext) / 12)); continue; }
    return b;
  }
  throw new Error(`lastBlockBefore(${ts}) did not converge`);
}

async function fetchInitiativeStates(roster, blockTag) {
  const out = {};
  for (const addr of roster) {
    const data = GOV_INITIATIVE_STATES_SELECTOR + addr.slice(2).toLowerCase().padStart(64, "0");
    let r = null, lastErr = null;
    for (let attempt = 1; attempt <= 8 && r === null; attempt++) {
      try { r = await rpcCall("eth_call", [{ to: GOVERNANCE_ADDRESS, data }, blockTag]); }
      catch (err) { lastErr = err; await new Promise((res) => setTimeout(res, 1500 * attempt)); }
    }
    if (r === null) throw new Error(`initiativeStates(${addr}) @${blockTag} failed after 8 attempts: ${lastErr && lastErr.message}`);
    out[addr] = {
      voteLQTY: uintFromWord(word(r, 0)).toString(), voteOffset: uintFromWord(word(r, 1)).toString(),
      vetoLQTY: uintFromWord(word(r, 2)).toString(), vetoOffset: uintFromWord(word(r, 3)).toString(),
    };
    await new Promise((res) => setTimeout(res, 400));
  }
  return out;
}

// Governance logs are kept in data/governance-logs.json (raw logs + the last block scanned), so a run only scans
// the blocks since the previous one. Since 2026-12-17 no free public Ethereum RPC returns the full history in
// one eth_getLogs call any more (Tenderly public: 1,500 blocks max without a key; Cloudflare: 800; dRPC free: 100;
// publicnode/ankr: key required), so the old single-shot call failed and the weekly epoch refresh with it.
const GOV_LOGS_FILE = require("path").join(__dirname, "data", "governance-logs.json");
// Endpoints that serve eth_getLogs over a range, with their max range. RPC_ETHEREUM (a private key) goes first.
const LOG_ENDPOINTS = [
  ...(process.env.RPC_ETHEREUM ? [{ url: process.env.RPC_ETHEREUM.trim(), span: 10000 }] : []),
  { url: "https://gateway.tenderly.co/public/mainnet", span: 1500 },
];
// Not Cloudflare (800-block cap): on 2026-12-17 a scan mixing it with Tenderly came out short (claims of
// epochs 21 and 54 missing), so only endpoints checked against the published history go here.
const LOG_CHUNK = Math.min(...LOG_ENDPOINTS.map((e) => e.span));
const LOG_PACE_MS = 300; // Tenderly public answers -32005 to bursts
const SAFE_LAG = 12; // re-scan the last blocks next time (reorg margin)

async function getLogsOnce(endpoint, fromBlock, toBlock) {
  const res = await fetch(endpoint.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{
      address: GOVERNANCE_ADDRESS,
      fromBlock: "0x" + fromBlock.toString(16),
      toBlock: "0x" + toBlock.toString(16),
      topics: [[TOPICS.REGISTER, TOPICS.UNREGISTER, TOPICS.CLAIM]],
    }] }),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${endpoint.url}: HTTP ${res.status} ${text.slice(0, 80)}`); }
  if (json.error) throw new Error(`${endpoint.url}: ${JSON.stringify(json.error)}`);
  if (!Array.isArray(json.result)) throw new Error(`${endpoint.url}: no result`);
  return json.result;
}

// One chunk, rotating endpoints and backing off on rate limits; throws only after ~5 min of failures.
async function getLogsChunk(fromBlock, toBlock, state) {
  let lastErr;
  for (let attempt = 0; attempt < 40; attempt++) {
    const ep = LOG_ENDPOINTS[(state.next + attempt) % LOG_ENDPOINTS.length];
    try {
      const logs = await getLogsOnce(ep, fromBlock, toBlock);
      state.next = (state.next + attempt + 1) % LOG_ENDPOINTS.length; // spread the load
      return logs;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, Math.min(10000, 500 * (attempt + 1))));
    }
  }
  throw new Error(`eth_getLogs ${fromBlock}-${toBlock} failed on every endpoint: ${lastErr && lastErr.message}`);
}

async function getGovernanceLogs() {
  const latestBlock = parseInt(await rpcCall("eth_blockNumber", []), 16);
  let cache = { address: GOVERNANCE_ADDRESS, scannedTo: GOVERNANCE_DEPLOY_BLOCK - 1, logs: [] };
  try {
    const c = JSON.parse(require("fs").readFileSync(GOV_LOGS_FILE, "utf8"));
    if (c.address === GOVERNANCE_ADDRESS && Array.isArray(c.logs)) cache = c;
  } catch { /* first run: full scan from the deploy block */ }
  const from = Math.max(GOVERNANCE_DEPLOY_BLOCK, cache.scannedTo - SAFE_LAG + 1);
  const to = latestBlock;
  console.log(`Governance logs: ${cache.logs.length} cached up to block ${cache.scannedTo}, scanning ${from}-${to} (${to - from + 1} blocks)...`);
  const fresh = [];
  const state = { next: 0 };
  const t0 = Date.now();
  for (let start = from, n = 0; start <= to; start += LOG_CHUNK, n++) {
    const end = Math.min(start + LOG_CHUNK - 1, to);
    fresh.push(...await getLogsChunk(start, end, state));
    await new Promise((r) => setTimeout(r, LOG_PACE_MS));
    if (n % 250 === 249) console.log(`    scanned up to block ${end} (${fresh.length} new logs, ${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  // Merge: drop cached logs inside the re-scanned range, keep only the fields decodeLogs needs.
  const slim = (l) => ({ blockNumber: l.blockNumber, transactionHash: l.transactionHash, logIndex: l.logIndex,
    blockTimestamp: l.blockTimestamp || null, topics: l.topics, data: l.data });
  const logs = cache.logs.filter((l) => parseInt(l.blockNumber, 16) < from).concat(fresh.map(slim));
  logs.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
  // Some endpoints (Cloudflare) leave out blockTimestamp: fill it from the block header (few logs per week).
  for (const l of logs) {
    if (l.blockTimestamp) continue;
    const blk = await rpcCall("eth_getBlockByNumber", [l.blockNumber, false]);
    l.blockTimestamp = blk.timestamp;
  }
  require("fs").writeFileSync(GOV_LOGS_FILE, JSON.stringify({ address: GOVERNANCE_ADDRESS, scannedTo: to, logs }, null, 0) + "\n");
  console.log(`  ${fresh.length} new logs, ${logs.length} in all (${Math.round((Date.now() - t0) / 1000)} s)`);
  return logs;
}

function decodeLogs(rawLogs) {
  const registerEvents = []; // {initiative, registrant, atEpoch, blockTimestamp, txHash}
  const unregisterEvents = []; // {initiative, atEpoch, blockTimestamp, txHash}
  const claimEvents = []; // {initiative, bold, forEpoch, blockTimestamp, txHash}

  for (const log of rawLogs) {
    const topic0 = log.topics[0].toLowerCase();
    const blockTimestamp = log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null;
    const txHash = log.transactionHash;

    if (topic0 === TOPICS.REGISTER) {
      const initiative = addrFromWord(word(log.data, 0));
      const registrant = addrFromWord(word(log.data, 1));
      const atEpoch = Number(uintFromWord(word(log.data, 2)));
      registerEvents.push({ initiative, registrant, atEpoch, blockTimestamp, txHash });
    } else if (topic0 === TOPICS.UNREGISTER) {
      const initiative = addrFromWord(word(log.data, 0));
      const atEpoch = Number(uintFromWord(word(log.data, 1)));
      unregisterEvents.push({ initiative, atEpoch, blockTimestamp, txHash });
    } else if (topic0 === TOPICS.CLAIM) {
      const initiative = addrFromWord(log.topics[1].slice(2)); // indexed; topics[] keeps the 0x prefix, unlike word(data,i)
      const bold = Number(uintFromWord(word(log.data, 0))) / 1e18;
      const forEpoch = Number(uintFromWord(word(log.data, 1)));
      claimEvents.push({ initiative, bold, forEpoch, blockTimestamp, txHash });
    }
  }
  return { registerEvents, unregisterEvents, claimEvents };
}

async function fetchJson(url, { optional = false } = {}) {
  const res = await fetch(url);
  if (!res.ok) {
    if (optional && (res.status === 404 || res.status === 301)) return null;
    throw new Error(`${url} -> HTTP ${res.status}`);
  }
  return res.json();
}

// known-initiatives/ethereum.json mixes lowercase and EIP-55 checksummed keys depending on how
// each entry was added; governance/initiatives.json is consistently lowercase. Normalize both so
// lookups by our lowercased roster addresses never silently miss.
function lowercaseKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k.toLowerCase()] = v;
  return out;
}

function epochEndTimestamp(epoch) {
  return CONFIG.epochStart + epoch * CONFIG.epochDurationSeconds;
}
function epochStartTimestamp(epoch) {
  return CONFIG.epochStart + (epoch - 1) * CONFIG.epochDurationSeconds;
}
function currentEpochNumber(nowSeconds) {
  return Math.floor((nowSeconds - CONFIG.epochStart) / CONFIG.epochDurationSeconds) + 1;
}

// votes(t) = lqty * t - offset   (contract: _lqtyToVotes / IGovernance.lqtyToVotes)
function votesAt(lqty, offset, tSeconds) {
  const v = BigInt(lqty) * BigInt(tSeconds) - BigInt(offset);
  return v < 0n ? 0n : v;
}

// Whether an initiative is registered as of epoch e. Mirrors Governance.sol::unregisterInitiative,
// which subtracts the initiative's voteLQTY/voteOffset from globalState.countedVoteLQTY the instant
// it is unregistered - so an unregistered initiative must drop out of both the numerator AND the
// share denominator from that epoch on, not just stop qualifying for the threshold.
function isRegisteredAtEpoch(lc, e) {
  const events = [
    ...lc.registrations.map((r) => ({ epoch: r.atEpoch, registered: true })),
    ...lc.unregistrations.map((u) => ({ epoch: u.atEpoch, registered: false })),
  ].sort((a, b) => a.epoch - b.epoch);
  let status = false;
  for (const ev of events) {
    if (ev.epoch > e) break;
    status = ev.registered;
  }
  return status;
}

async function main() {
  const now = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();
  const curEpoch = currentEpochNumber(now);

  console.log(`Now: ${nowIso}  |  current epoch: ${curEpoch}`);

  const [knownInitiativesRaw, initiativeBribeInfoRaw, apiLatestCompletedEpoch, rawLogs] = await Promise.all([
    fetchJson(`${API_BASE}/known-initiatives/ethereum.json`),
    fetchJson(`${API_BASE}/governance/initiatives.json`),
    fetchJson(`${API_BASE}/governance/latest_completed_epoch.json`),
    getGovernanceLogs(),
  ]);
  const knownInitiatives = lowercaseKeys(knownInitiativesRaw);
  const initiativeBribeInfo = lowercaseKeys(initiativeBribeInfoRaw);

  console.log(`known-initiatives: ${Object.keys(knownInitiatives).length} entries`);
  console.log(`governance/initiatives.json: ${Object.keys(initiativeBribeInfo).length} entries`);
  console.log(`latest_completed_epoch.json: ${apiLatestCompletedEpoch}`);
  // The clock is the truth here (an epoch is complete once its end has passed); the API file lags
  // up to ~1.5 h after the boundary, like the allocation history (see fetchInitiativeStates).
  const latestCompletedEpoch = Math.max(apiLatestCompletedEpoch, curEpoch - 1);
  if (latestCompletedEpoch !== apiLatestCompletedEpoch) console.log(`  -> using ${latestCompletedEpoch} (clock), the API has not caught up yet`);

  const { registerEvents, unregisterEvents, claimEvents } = decodeLogs(rawLogs);
  console.log(`decoded: ${registerEvents.length} register, ${unregisterEvents.length} unregister, ${claimEvents.length} claim events`);

  // Full historical roster = union of known-initiatives keys, initiatives.json keys, and anything
  // ever seen in a RegisterInitiative log (covers initiatives later unregistered / delisted).
  const rosterSet = new Set([
    ...Object.keys(knownInitiatives).map((a) => a.toLowerCase()),
    ...Object.keys(initiativeBribeInfo).map((a) => a.toLowerCase()),
    ...registerEvents.map((e) => e.initiative),
  ]);
  const roster = [...rosterSet];
  console.log(`full historical roster: ${roster.length} initiative addresses`);

  // lifecycle per initiative from register/unregister logs
  const lifecycle = {};
  for (const addr of roster) lifecycle[addr] = { registrations: [], unregistrations: [] };
  for (const e of registerEvents) lifecycle[e.initiative]?.registrations.push(e);
  for (const e of unregisterEvents) lifecycle[e.initiative]?.unregistrations.push(e);

  // claims per initiative, keyed by epoch
  const claimsByInitiative = {};
  for (const addr of roster) claimsByInitiative[addr] = {};
  for (const c of claimEvents) {
    if (!claimsByInitiative[c.initiative]) claimsByInitiative[c.initiative] = {};
    claimsByInitiative[c.initiative][c.forEpoch] = (claimsByInitiative[c.initiative][c.forEpoch] || 0) + c.bold;
  }

  // PIL already allocated but not yet claimed, for the latest completed epoch (see fetchClaimablePil).
  // `boldClaimed` below = onchain claims + this pending amount; `boldPending` isolates the pending part.
  const pendingByInitiative = {}; // addr -> { [epoch]: bold }
  {
    const { claimEpoch, byInitiative } = await fetchClaimablePil(roster);
    if (claimEpoch !== curEpoch - 1) {
      console.warn(`  Governance.epoch()-1 = ${claimEpoch} but the clock says ${curEpoch - 1}: skipping claimable PIL (epoch rolled over mid-run, re-run)`);
    } else {
      for (const [addr, bold] of Object.entries(byInitiative)) pendingByInitiative[addr] = { [claimEpoch]: bold };
      const total = Object.values(byInitiative).reduce((s, x) => s + x, 0);
      console.log(`  claimable-but-unclaimed PIL for epoch ${claimEpoch}: ${Object.keys(byInitiative).length} initiative(s), ${total.toFixed(2)} BOLD`);
      // Sanity check: claimed + claimable should be ~ Governance.boldAccrued() (the BOLD snapshot this
      // epoch's allocation is split from), minus only the share voted to initiatives under the threshold.
      const accruedHex = await rpcCall("eth_call", [{ to: GOVERNANCE_ADDRESS, data: "0xa5e8455d" }, "latest"]);
      const accrued = Number(BigInt(accruedHex)) / 1e18;
      const claimedOnchain = claimEvents.filter((c) => c.forEpoch === claimEpoch).reduce((s, c) => s + c.bold, 0);
      console.log(`  epoch ${claimEpoch}: claimed ${claimedOnchain.toFixed(2)} + claimable ${total.toFixed(2)} = ${(claimedOnchain + total).toFixed(2)} BOLD vs boldAccrued() ${accrued.toFixed(2)} (${((claimedOnchain + total) / accrued * 100).toFixed(2)}%)`);
    }
  }

  console.log(`Fetching per-initiative allocation history from ${API_BASE}/governance/allocation/total/*.json ...`);
  const allocationHistories = {};
  for (const addr of roster) {
    try {
      const data = await fetchJson(`${API_BASE}/governance/allocation/total/${addr}.json`, { optional: true });
      allocationHistories[addr] = (data || []).slice().sort((a, b) => a.epoch - b.epoch);
    } catch (err) {
      console.warn(`  allocation history failed for ${addr}: ${err.message}`);
      allocationHistories[addr] = [];
    }
  }
  const withHistory = roster.filter((a) => allocationHistories[a].length > 0).length;
  console.log(`  got allocation history for ${withHistory}/${roster.length} initiatives`);

  // Overwrite the API's entries for epochs curEpoch-1 and curEpoch with the onchain state (see
  // fetchInitiativeStates). Initiatives with no API history and nothing allocated are left alone.
  {
    const apiHistories = Object.fromEntries(roster.map((a) => [a, allocationHistories[a].slice()]));
    const lastBlock = await lastBlockBefore(epochEndTimestamp(curEpoch - 1));
    const snapshots = [
      { epoch: curEpoch - 1, blockTag: "0x" + lastBlock.toString(16), label: `last block of epoch ${curEpoch - 1} (${lastBlock})` },
      { epoch: curEpoch, blockTag: "latest", label: "latest block" },
    ];
    for (const s of snapshots) {
      const states = await fetchInitiativeStates(roster, s.blockTag);
      let changed = 0;
      for (const addr of roster) {
        const st = states[addr];
        const hist = allocationHistories[addr];
        if (!hist.length && st.voteLQTY === "0" && st.vetoLQTY === "0") continue;
        const prev = apiHistories[addr].filter((h) => h.epoch <= s.epoch).slice(-1)[0];
        if (!prev || prev.voteLQTY !== st.voteLQTY || prev.voteOffset !== st.voteOffset) changed++;
        const entry = { epoch: s.epoch, ...st };
        const i = hist.findIndex((h) => h.epoch === s.epoch);
        if (i >= 0) hist[i] = entry; else { hist.push(entry); hist.sort((a, b) => a.epoch - b.epoch); }
      }
      console.log(`  epoch ${s.epoch}: allocation read onchain at ${s.label}; ${changed} initiative(s) differ from the API`);
    }
  }

  // Build per-epoch, per-initiative time-decayed vote/veto totals via carry-forward of the last
  // allocation entry at or before that epoch (matches the frontend's own carry-forward logic).
  const epochs = [];
  for (let e = 1; e <= curEpoch; e++) epochs.push(e);

  const perInitiativeEpoch = {}; // addr -> epoch -> {voteLQTY, vetoLQTY, voteShare, vetoShare, passedThreshold, boldClaimed}
  for (const addr of roster) perInitiativeEpoch[addr] = {};

  const epochSummaries = [];

  for (const e of epochs) {
    const isCurrent = e === curEpoch;
    const t = isCurrent ? now : epochEndTimestamp(e);

    const votesRawByAddr = {};
    let totalVotes = 0n;

    for (const addr of roster) {
      if (!isRegisteredAtEpoch(lifecycle[addr], e)) continue; // unregistered initiatives drop out of the count entirely, per contract
      const hist = allocationHistories[addr];
      // last entry with entry.epoch <= e
      let entry = null;
      for (let i = hist.length - 1; i >= 0; i--) {
        if (hist[i].epoch <= e) { entry = hist[i]; break; }
      }
      if (!entry) continue;
      const voteLQTY = BigInt(entry.voteLQTY);
      const voteOffset = BigInt(entry.voteOffset);
      const votesRaw = votesAt(voteLQTY, voteOffset, t);
      votesRawByAddr[addr] = { votesRaw, voteLQTY, entryEpoch: entry.epoch };
      totalVotes += votesRaw;
    }

    const threshold = (totalVotes * 2n) / 100n; // 2% of this epoch's counted votes (VOTING_THRESHOLD_FACTOR)
    const shares = [];

    for (const addr of roster) {
      const v = votesRawByAddr[addr];
      const boldPending = pendingByInitiative[addr]?.[e] || 0;
      const boldClaimed = (claimsByInitiative[addr]?.[e] || 0) + boldPending; // claimed onchain + claimable now
      if (!v) {
        if (boldClaimed) {
          perInitiativeEpoch[addr][e] = {
            voteLQTY: 0, voteShare: 0, passedThreshold: false, boldClaimed, boldPending,
          };
        }
        continue;
      }
      const voteLQTYHuman = Number(v.voteLQTY) / 1e18;
      const share = totalVotes > 0n ? Number((v.votesRaw * 1000000n) / totalVotes) / 1000000 : 0;
      const passedThreshold = v.votesRaw >= threshold && totalVotes > 0n;
      perInitiativeEpoch[addr][e] = { voteLQTY: voteLQTYHuman, voteShare: share, passedThreshold, boldClaimed, boldPending };
      if (v.votesRaw > 0n) shares.push({ addr, share });
    }

    shares.sort((a, b) => b.share - a.share);
    const top1 = shares[0]?.share || 0;
    const top3 = shares.slice(0, 3).reduce((s, x) => s + x.share, 0);
    const hhi = Math.round(shares.reduce((s, x) => s + x.share * x.share, 0) * 10000); // 0-10000 scale
    const qualifying = shares.filter((x) => perInitiativeEpoch[x.addr][e].passedThreshold).length;
    const totalBoldPendingThisEpoch = roster.reduce((s, a) => s + (pendingByInitiative[a]?.[e] || 0), 0);
    const totalBoldClaimedThisEpoch = roster.reduce((s, a) => s + (claimsByInitiative[a]?.[e] || 0), 0) + totalBoldPendingThisEpoch;

    epochSummaries.push({
      epoch: e,
      startsAt: epochStartTimestamp(e),
      endsAt: epochEndTimestamp(e),
      inProgress: isCurrent,
      activeInitiatives: shares.length,
      qualifyingInitiatives: qualifying,
      top1Share: top1,
      top3Share: top3,
      hhi,
      totalBoldClaimed: Math.round(totalBoldClaimedThisEpoch * 100) / 100, // claimed + claimable (see boldPending)
      totalBoldPending: Math.round(totalBoldPendingThisEpoch * 100) / 100, // allocated, claim not yet made
    });
  }

  // Assemble per-initiative output
  const initiatives = roster.map((addr) => {
    const known = knownInitiatives[addr] || null;
    const bribeInfo = initiativeBribeInfo[addr] || null;
    const lc = lifecycle[addr];
    const firstReg = lc.registrations.sort((a, b) => a.atEpoch - b.atEpoch)[0] || null;
    const lastUnreg = lc.unregistrations.sort((a, b) => a.atEpoch - b.atEpoch).slice(-1)[0] || null;
    const status = lastUnreg && (!firstReg || lastUnreg.atEpoch >= firstReg.atEpoch) ? "unregistered" : "active";

    const epochHistory = epochs
      .filter((e) => perInitiativeEpoch[addr][e])
      .map((e) => ({ epoch: e, ...perInitiativeEpoch[addr][e] }));

    const totalBoldClaimed = Object.values(claimsByInitiative[addr] || {}).reduce((s, x) => s + x, 0)
      + Object.values(pendingByInitiative[addr] || {}).reduce((s, x) => s + x, 0);
    const claims = Object.entries(claimsByInitiative[addr] || {})
      .map(([epoch, bold]) => ({ epoch: Number(epoch), bold: Math.round(bold * 100) / 100 }))
      .sort((a, b) => a.epoch - b.epoch);

    return {
      address: addr,
      name: known?.name || null,
      group: known?.group || null,
      url: known?.url || null,
      isBribeInitiative: bribeInfo?.isBribeInitiative ?? null,
      bribeToken: bribeInfo?.bribeToken || null,
      status,
      registeredAtEpoch: firstReg?.atEpoch ?? null,
      registeredAt: firstReg?.blockTimestamp ? new Date(firstReg.blockTimestamp * 1000).toISOString() : null,
      unregisteredAtEpoch: status === "unregistered" ? lastUnreg.atEpoch : null,
      unregisteredAt: status === "unregistered" && lastUnreg.blockTimestamp
        ? new Date(lastUnreg.blockTimestamp * 1000).toISOString() : null,
      totalBoldClaimed: Math.round(totalBoldClaimed * 100) / 100,
      claims,
      epochHistory,
    };
  });

  // order: currently active + has votes first (by current share desc), then unregistered/inactive
  const curEpochData = perInitiativeEpoch;
  initiatives.sort((a, b) => {
    const sa = curEpochData[a.address][curEpoch]?.voteShare || 0;
    const sb = curEpochData[b.address][curEpoch]?.voteShare || 0;
    return sb - sa;
  });

  const output = {
    generatedAt: nowIso,
    chain: "ethereum",
    governanceAddress: GOVERNANCE_ADDRESS,
    dataSources: [
      "api.liquity.org/v2/known-initiatives/ethereum.json",
      "api.liquity.org/v2/governance/initiatives.json",
      "api.liquity.org/v2/governance/allocation/total/{address}.json",
      "api.liquity.org/v2/governance/latest_completed_epoch.json",
      `eth_getLogs on Governance ${GOVERNANCE_ADDRESS} (Register/Unregister/ClaimForInitiative)`,
      `eth_call Governance.getInitiativeState(initiative) - PIL allocated for epoch() - 1 but not yet claimed`,
      `eth_call Governance.initiativeStates(initiative) - LQTY allocation at the last block of epoch() - 1 and at generation time`,
    ],
    config: CONFIG,
    currentEpoch: {
      number: curEpoch,
      startsAt: epochStartTimestamp(curEpoch),
      endsAt: epochEndTimestamp(curEpoch),
      secondsWithinEpoch: now - epochStartTimestamp(curEpoch),
      isVotingPhase: (now - epochStartTimestamp(curEpoch)) <= CONFIG.epochVotingCutoffSeconds,
    },
    latestCompletedEpoch,
    initiatives,
    epochSummaries,
  };

  const fs = require("fs");
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/pil-voting-data.json", JSON.stringify(output, null, 2));
  console.log(`\nWrote data/pil-voting-data.json (${initiatives.length} initiatives, ${epochSummaries.length} epochs)`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
