// Live layer of the PIL dashboard: one Multicall3 eth_call reads, at a single block, everything the
// "Live" card shows - the epoch in progress (LQTY votes per initiative, PIL accrued so far) and the TVL of
// the BOLD venues that can be read in one call. Same code in the browser (GitHub Pages: polled every 30 s,
// straight from a public RPC) and in Node (live-snapshot.js writes live.json for the claude.ai artifact,
// whose page cannot reach an RPC). No dependency, global fetch only.
//
// Edit this file, then `node inline-live-core.js` copies it into dashboard.html (region LIVE-CORE).
(function (root) {
  'use strict';

  const RPCS = [
    'https://ethereum-rpc.publicnode.com',
    'https://eth.drpc.org',
    'https://gateway.tenderly.co/public/mainnet',
    'https://eth.llamarpc.com',
  ];
  const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
  const GOV = '0x807def5e7d057df05c796f4bc75c3fe82bd6eee1';
  const BOLD = '0x6440f144b7e50d6a8439336510312d2f54beb01d';
  const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const YSYBOLD = '0x23346b04a7f55b8760e5860aa5a77383d63491cd';
  const YBOLD = '0x9f4330700a36b29952869fac9b33f45eedd8a3d8';
  const ETH_USD_FEED = '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419'; // Chainlink ETH/USD, 8 decimals
  const EPOCH0 = 1746662400, EPOCH_LEN = 604800, VOTING_CUTOFF = 518400, THRESHOLD = 0.02;

  const SEL = {
    aggregate3: '0x82ad56cb', blockNumber: '0x42cbb15c', blockTs: '0x0f28c97d',
    epoch: '0x900cf0cf', globalState: '0xe76c01e4', initiativeStates: '0x524fcc80', getInitiativeState: '0x972e6d66',
    balanceOf: '0x70a08231', balances: '0x4903b0d1', spDeposits: '0xf71c6940', totalAssets: '0x01e1d114',
    totalCollateral: '0x4ac8eb5f', collateralBalance: '0x10d6f857', getCollBalance: '0x0367b302',
    convertToAssets: '0x07a2d13a', latestRoundData: '0xfeaf968c',
  };
  const STATUS = ['NONEXISTENT', 'WARM_UP', 'SKIP', 'CLAIMABLE', 'CLAIMED', 'UNREGISTERABLE', 'DISABLED'];

  const pad = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  const uint = (n) => BigInt(n).toString(16).padStart(64, '0');
  const word = (hex, i) => BigInt('0x' + (hex.slice(2 + i * 64, 2 + (i + 1) * 64) || '0'));
  const E18 = 10n ** 18n;
  const toNum = (big, dec) => Number(big) / 10 ** dec;

  // BOLD venues read live. Every stable counts at $1 (as in the refresh); ETH at Chainlink, ysyBOLD at its
  // vault price. Venues not listed here (Uniswap v4, Inverse FiRM, Curve HAI/BOLD on Optimism) keep the
  // TVL of the last refresh: v4 liquidity sits in the PoolManager, FiRM in hundreds of escrows.
  const CURVE = [
    { id: 'curve-bold-usdc', address: '0xefc6516323fbd28e80b85a497b65a86243a54b3e', dec: [18, 6] },
    { id: 'curve-bold-lusd', address: '0x7ed17e037b7d88a8270c89b3afa9c38e5218f12b', dec: [18, 18] },
    { id: 'curve-bold-avusd', address: '0xc3b723b0dae2df9668f876236a1922f72bcb438d', dec: [18, 18] },
    { id: 'curve-fxusd-usdc-usdaf-bold', address: '0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f', dec: [18, 6, 18, 18] },
  ];
  const PAIR_BOLD_USDC = [
    { id: 'uniswap-v3-bold-usdc', address: '0x1e4dbb639ebbf725fd243a6190df5440ee38740e' },
    { id: 'aero-bold-usdc', address: '0x82ccbb91c69e75037bb972f28cc01e704e325362' },
  ];
  const SP = [
    { id: 'liquity-sp-weth', address: '0x5721cbbd64fc7ae3ef44a0a3f9a790a9264cf9bf' },
    { id: 'liquity-sp-wsteth', address: '0x9502b7c397e9aa22fe9db7ef7daf21cd2aebe56b' },
    { id: 'liquity-sp-reth', address: '0xd442e41019b7f5c4dd78f50dc03726c446148695' },
  ];
  const IPOR = '0xb9e806e8f2d94c015ffefa90cd24ecce18f1663c';
  const TANGENT = '0xc9c80e8481c2b6f979afc155bc3f979cfad19c56';
  const FLEXMEOW = '0xadf4e0226d59aac20272023c04b4dcf5ade7fc6e';
  const ASYM_ACTIVE = '0xb87e1e1c4cc2decada13025a8dc8a94bdb77fb63';
  const ASYM_DEFAULT = '0x27f539ec3fa3e548e10d4ac883534eba891bb212';
  const LIVE_VENUES = CURVE.map((c) => c.id).concat(PAIR_BOLD_USDC.map((p) => p.id), SP.map((s) => s.id),
    ['ipor-liquity-eth-carry', 'tangent-curve-bold-usdc', 'flexmeow-ysybold-usdc', 'asymmetry-ysybold-usdaf']);

  // aggregate3((address target, bool allowFailure, bytes callData)[]) -> (bool success, bytes returnData)[]
  function encodeAggregate3(calls) {
    const tuples = calls.map(([to, data]) => {
      const d = data.replace(/^0x/, '');
      const padded = d.padEnd(Math.ceil(d.length / 64) * 64, '0');
      return pad(to) + uint(1) + uint(96) + uint(d.length / 2) + padded;
    });
    let offset = calls.length * 32, heads = '';
    tuples.forEach((t) => { heads += uint(offset); offset += t.length / 2; });
    return SEL.aggregate3 + uint(32) + uint(calls.length) + heads + tuples.join('');
  }
  function decodeAggregate3(hex) {
    const h = hex.replace(/^0x/, '');
    const at = (byte) => BigInt('0x' + h.slice(byte * 2, byte * 2 + 64));
    const arr = Number(at(0)), n = Number(at(arr)), base = arr + 32, out = [];
    for (let i = 0; i < n; i++) {
      const t = base + Number(at(base + i * 32));
      const ok = at(t) === 1n, len = Number(at(t + Number(at(t + 32))));
      const start = t + Number(at(t + 32)) + 32;
      out.push(ok && len ? '0x' + h.slice(start * 2, (start + len) * 2) : null);
    }
    return out;
  }

  async function rpc(url, method, params, timeoutMs) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs || 12000) : null;
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl ? ctl.signal : undefined,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const j = await res.json();
      if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
      return j.result;
    } finally { if (timer) clearTimeout(timer); }
  }

  // roster = initiative addresses to read (the page passes DATA.initiatives, Node the same from the JSON).
  // startAt = index of the RPC to try first (the page rotates after a failure).
  async function readLive(roster, opts) {
    opts = opts || {};
    const urls = opts.rpcs || RPCS;
    const addrs = roster.map((a) => a.toLowerCase());
    const calls = [], slot = {};
    const add = (key, to, data) => { slot[key] = calls.length; calls.push([to, data]); };
    add('block', MULTICALL3, SEL.blockNumber);
    add('ts', MULTICALL3, SEL.blockTs);
    add('epoch', GOV, SEL.epoch);
    add('global', GOV, SEL.globalState);
    add('govBold', BOLD, SEL.balanceOf + pad(GOV));
    addrs.forEach((a) => { add('st:' + a, GOV, SEL.initiativeStates + pad(a)); add('is:' + a, GOV, SEL.getInitiativeState + pad(a)); });
    CURVE.forEach((c) => c.dec.forEach((_, i) => add(c.id + ':' + i, c.address, SEL.balances + uint(i))));
    PAIR_BOLD_USDC.forEach((p) => { add(p.id + ':bold', BOLD, SEL.balanceOf + pad(p.address)); add(p.id + ':usdc', USDC, SEL.balanceOf + pad(p.address)); });
    SP.forEach((s) => add(s.id, s.address, SEL.spDeposits));
    add('ethUsd', ETH_USD_FEED, SEL.latestRoundData);
    add('ipor', IPOR, SEL.totalAssets);
    add('tangent', TANGENT, SEL.totalCollateral);
    add('flexmeow', FLEXMEOW, SEL.collateralBalance);
    add('asymA', ASYM_ACTIVE, SEL.getCollBalance);
    add('asymD', ASYM_DEFAULT, SEL.getCollBalance);
    add('ysy', YSYBOLD, SEL.convertToAssets + uint(E18));
    add('ybold', YBOLD, SEL.convertToAssets + uint(E18));
    const data = encodeAggregate3(calls);

    let raw = null, used = null, lastErr = null;
    const first = (opts.startAt || 0) % urls.length;
    for (let k = 0; k < urls.length && raw == null; k++) {
      const url = urls[(first + k) % urls.length];
      try { raw = await rpc(url, 'eth_call', [{ to: MULTICALL3, data }, 'latest'], opts.timeoutMs); used = url; }
      catch (err) { lastErr = err; }
    }
    if (raw == null) throw new Error('every RPC failed: ' + (lastErr && lastErr.message));
    const res = decodeAggregate3(raw);
    const get = (key) => res[slot[key]];
    const w = (key, i) => { const r = get(key); return r ? word(r, i || 0) : null; };

    const block = Number(w('block')), blockTs = Number(w('ts')), epoch = Number(w('epoch'));
    const epochStart = EPOCH0 + (epoch - 1) * EPOCH_LEN, epochEnd = epochStart + EPOCH_LEN;
    const tEnd = BigInt(epochEnd);
    const votes = (lqty, offset) => { const v = lqty * tEnd - offset; return v > 0n ? v : 0n; };

    // Votes counted at the end of the epoch if no allocation changes (the contract snapshots lqty x epochEnd -
    // offset), against globalState's counted total: the denominator the contract itself will use.
    const totalVotes = votes(w('global', 0) || 0n, w('global', 1) || 0n);
    let outstanding = 0n;
    const initiatives = [];
    addrs.forEach((a) => {
      const st = get('st:' + a), is = get('is:' + a);
      const status = is ? STATUS[Number(word(is, 0))] || 'UNKNOWN' : 'UNKNOWN';
      const claimable = is ? word(is, 2) : 0n;
      if (status === 'CLAIMABLE') outstanding += claimable; // last epoch's PIL still in the contract
      if (!st || status === 'NONEXISTENT' || status === 'DISABLED') return;
      const vLqty = word(st, 0), vOff = word(st, 1), xLqty = word(st, 2), xOff = word(st, 3);
      if (vLqty === 0n && xLqty === 0n) return;
      const v = votes(vLqty, vOff), x = votes(xLqty, xOff);
      const share = totalVotes > 0n ? Number(v * 1000000n / totalVotes) / 1e6 : 0;
      initiatives.push({
        address: a, status, voteLqty: toNum(vLqty, 18), vetoLqty: toNum(xLqty, 18), share,
        qualifies: share >= THRESHOLD && x < v,
      });
    });
    initiatives.sort((p, q) => q.share - p.share);

    // BOLD in Governance = last epoch's pot not yet claimed + this epoch's PIL so far (+ shares voted to
    // initiatives under the threshold, which roll over into this pot by design).
    const govBold = w('govBold') || 0n;
    const accrued = toNum(govBold > outstanding ? govBold - outstanding : 0n, 18);

    const ethUsd = w('ethUsd', 1) != null ? toNum(w('ethUsd', 1), 8) : null;
    const ysyPrice = w('ysy') != null && w('ybold') != null ? toNum(w('ysy'), 18) * toNum(w('ybold'), 18) : null;
    const tvl = {};
    CURVE.forEach((c) => {
      let s = 0, ok = true;
      c.dec.forEach((d, i) => { const b = w(c.id + ':' + i); if (b == null) ok = false; else s += toNum(b, d); });
      if (ok) tvl[c.id] = s;
    });
    PAIR_BOLD_USDC.forEach((p) => { const b = w(p.id + ':bold'), u = w(p.id + ':usdc'); if (b != null && u != null) tvl[p.id] = toNum(b, 18) + toNum(u, 6); });
    SP.forEach((s) => { const b = w(s.id); if (b != null) tvl[s.id] = toNum(b, 18); });
    if (w('ipor') != null && ethUsd) tvl['ipor-liquity-eth-carry'] = toNum(w('ipor'), 18) * ethUsd;
    if (w('tangent') != null) tvl['tangent-curve-bold-usdc'] = toNum(w('tangent'), 18);
    if (w('flexmeow') != null && ysyPrice) tvl['flexmeow-ysybold-usdc'] = toNum(w('flexmeow'), 18) * ysyPrice;
    if (w('asymA') != null && ysyPrice) tvl['asymmetry-ysybold-usdaf'] = (toNum(w('asymA'), 18) + toNum(w('asymD') || 0n, 18)) * ysyPrice;
    Object.keys(tvl).forEach((k) => { tvl[k] = Math.round(tvl[k]); });

    return {
      v: 1, rpc: used.replace(/^https?:\/\//, '').split('/')[0], block, blockTs, fetchedAt: Math.floor(Date.now() / 1000),
      epoch, epochStart, epochEnd, votingEnds: epochStart + VOTING_CUTOFF, threshold: THRESHOLD,
      pil: { accrued: Math.round(accrued * 100) / 100, govBold: toNum(govBold, 18), outstandingLastEpoch: toNum(outstanding, 18) },
      totalVotingLqty: toNum(w('global', 0) || 0n, 18),
      initiatives, tvl, ethUsd, ysyBoldPrice: ysyPrice,
    };
  }

  const api = { readLive, RPCS, LIVE_VENUES };
  root.LiveCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
