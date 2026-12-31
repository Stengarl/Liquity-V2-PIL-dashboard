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
    'https://1rpc.io/eth', // eth.llamarpc.com answered HTTP 525 on 2026-12-31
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
    convertToAssets: '0x07a2d13a', latestRoundData: '0xfeaf968c', totalSupply: '0x18160ddd',
    // Liquity V2 ActivePool (branches and the Asymmetry fork) and Flexmeow's trove manager: borrow side, for the
    // BOLD Strategies tab (2026-12-16)
    aggRecordedDebt: '0x8d5c1d4c', aggWeightedDebtSum: '0x42635a95', aggWeightedBatchManagementFeeSum: '0x10a985c1',
    totalWeightedDebt: '0xfac7aae5', totalDebt: '0x31dc3ca8',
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
    { id: 'curve-fxusd-usdc-usdaf-bold', address: '0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f', dec: [18, 6, 18, 18], bold: 3 },
  ];
  const PAIR_BOLD_USDC = [
    { id: 'uniswap-v3-bold-usdc', address: '0x1e4dbb639ebbf725fd243a6190df5440ee38740e' },
    { id: 'aero-bold-usdc', address: '0x82ccbb91c69e75037bb972f28cc01e704e325362' },
  ];
  const SP = [
    { id: 'liquity-sp-weth', coll: 'WETH', address: '0x5721cbbd64fc7ae3ef44a0a3f9a790a9264cf9bf', activePool: '0xeb5a8c825582965f1d84606e078620a84ab16afe' },
    { id: 'liquity-sp-wsteth', coll: 'wstETH', address: '0x9502b7c397e9aa22fe9db7ef7daf21cd2aebe56b', activePool: '0x531a8f99c70d6a56a7cee02d6b4281650d7919a0' },
    { id: 'liquity-sp-reth', coll: 'rETH', address: '0xd442e41019b7f5c4dd78f50dc03726c446148695', activePool: '0x9074d72cc82dad1e13e454755aa8f144c479532f' },
  ];
  const IPOR = '0xb9e806e8f2d94c015ffefa90cd24ecce18f1663c';
  const TANGENT = '0xc9c80e8481c2b6f979afc155bc3f979cfad19c56';
  const FLEXMEOW = '0xadf4e0226d59aac20272023c04b4dcf5ade7fc6e';
  const ASYM_ACTIVE = '0xb87e1e1c4cc2decada13025a8dc8a94bdb77fb63';
  const FIRM_YSYBOLD = '0xa95605313eb4544f784e699de93e9232dbfcf02d', DOLA = '0x865377367054516e17014ccded1e7d814edc9ce4';
  const FLEX_LENDER = '0xf4996ca4190a1a3e7cf19abe2f6eb712abd4a03c'; // Flexmeow trove manager's lender() (ERC-4626, USDC)
  const ASYM_DEFAULT = '0x27f539ec3fa3e548e10d4ac883534eba891bb212';
  const LIVE_VENUES = CURVE.map((c) => c.id).concat(PAIR_BOLD_USDC.map((p) => p.id), SP.map((s) => s.id),
    ['ipor-liquity-eth-carry', 'tangent-curve-bold-usdc', 'flexmeow-ysybold-usdc', 'asymmetry-ysybold-usdaf', 'yearn-ysybold']);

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
  // startAt = index of the RPC to try first (the page rotates after a failure). tag = a past block (hex) instead of the latest.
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
    add('ysySupply', YSYBOLD, SEL.totalSupply);
    // borrow side (BOLD Strategies): each branch's debt and debt-weighted average rate (+ batch fees), same for
    // Asymmetry's ysyBOLD branch; Flexmeow's debt-weighted average rate
    const activePools = SP.map((s) => [s.coll, s.activePool]).concat([['asymmetry', ASYM_ACTIVE]]);
    activePools.forEach(([k, a]) => {
      add('ap:' + k + ':debt', a, SEL.aggRecordedDebt);
      add('ap:' + k + ':w', a, SEL.aggWeightedDebtSum);
      add('ap:' + k + ':f', a, SEL.aggWeightedBatchManagementFeeSum);
    });
    // what each lender can still lend: DOLA sitting in the FiRM ysyBOLD market, USDC idle in Flexmeow's lender vault
    add('firmDola', DOLA, SEL.balanceOf + pad(FIRM_YSYBOLD));
    add('flexIdle', USDC, SEL.balanceOf + pad(FLEX_LENDER));
    add('flexW', FLEXMEOW, SEL.totalWeightedDebt);
    add('flexD', FLEXMEOW, SEL.totalDebt);
    const data = encodeAggregate3(calls);

    let raw = null, used = null, lastErr = null;
    const first = (opts.startAt || 0) % urls.length;
    for (let k = 0; k < urls.length && raw == null; k++) {
      const url = urls[(first + k) % urls.length];
      try { raw = await rpc(url, 'eth_call', [{ to: MULTICALL3, data }, opts.tag || 'latest'], opts.timeoutMs); used = url; }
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
    if (w('ysySupply') != null && ysyPrice) tvl['yearn-ysybold'] = toNum(w('ysySupply'), 18) * ysyPrice;
    // BOLD held by the DEX pools read above (BOLD is coin 0 of the Curve pairs, coin 3 of the fxUSD pool)
    const bold = {};
    CURVE.forEach((c) => { const b = w(c.id + ':' + (c.bold || 0)); if (b != null) bold[c.id] = Math.round(toNum(b, 18)); });
    PAIR_BOLD_USDC.forEach((p) => { const b = w(p.id + ':bold'); if (b != null) bold[p.id] = Math.round(toNum(b, 18)); });
    Object.keys(tvl).forEach((k) => { tvl[k] = Math.round(tvl[k]); });

    // borrow side: rate = (weighted debt + weighted batch fees) / debt, a fraction (0.042 = 4.2 %)
    const apRate = (k) => {
      const d = w('ap:' + k + ':debt'), x = w('ap:' + k + ':w');
      if (d == null || x == null || d === 0n) return null;
      return { debt: Math.round(toNum(d, 18)), rate: Number((x + (w('ap:' + k + ':f') || 0n)) * 1000000n / d) / 1e6 / 1e18 };
    };
    const branches = {};
    SP.forEach((s) => { const r = apRate(s.coll); if (r) branches[s.coll] = Object.assign(r, { sp: tvl[s.id] != null ? tvl[s.id] : null }); });
    const borrow = {};
    const asym = apRate('asymmetry');
    if (asym) borrow['asymmetry-ysybold-usdaf'] = asym;
    const fw = w('flexW'), fd = w('flexD');
    if (fw != null && fd != null && fd > 0n) borrow['flexmeow-ysybold-usdc'] = { debt: Math.round(toNum(fd, 6)), rate: Number(fw * 1000000n / fd) / 1e6 / 1e6 }; // one_pct() = 10,000
    if (borrow['flexmeow-ysybold-usdc'] && w('flexIdle') != null) borrow['flexmeow-ysybold-usdc'].available = Math.round(toNum(w('flexIdle'), 6));
    if (w('firmDola') != null) borrow['inverse-firm-ysybold'] = { available: Math.round(toNum(w('firmDola'), 18)) };

    return {
      v: 1, rpc: used.replace(/^https?:\/\//, '').split('/')[0], block, blockTs, fetchedAt: Math.floor(Date.now() / 1000),
      epoch, epochStart, epochEnd, votingEnds: epochStart + VOTING_CUTOFF, threshold: THRESHOLD,
      pil: { accrued: Math.round(accrued * 100) / 100, govBold: toNum(govBold, 18), outstandingLastEpoch: toNum(outstanding, 18) },
      totalVotingLqty: toNum(w('global', 0) || 0n, 18),
      initiatives, tvl, bold, ethUsd, ysyBoldPrice: ysyPrice, branches, borrow,
    };
  }

  // ---------- Trading since the last refresh: volume and fees from the venues' swap logs ----------
  // Same method as the refresh (fetch-pools-curve / -curve-optimism / -uniswap-v3 / -uniswap-v4 / -aero.js), on the
  // days the refresh does not cover: every swap event from opts.since (the start of the refresh's day) to the latest
  // block, whatever epochs that spans (until 2026-12-31 it was the epoch in progress only, so every day between the
  // refresh and the new epoch vanished from the page each Thursday), USD = the stable leg
  // (USDC, or BOLD where the pool has no USDC) else the average of both legs, fees at the pool's current fee settings.
  // scanTrades() is incremental: give it back the state it returned and it only reads the blocks since then (the page
  // keeps that state in localStorage, so a reload does not rescan the week). The last few blocks are left out
  // (LAG) so a lagging RPC or a reorg cannot skew the totals.
  const OP_RPCS = ['https://gateway.tenderly.co/public/optimism', 'https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'];
  const ETH_RPCS = ['https://gateway.tenderly.co/public/mainnet', 'https://eth.drpc.org', 'https://rpc.mevblocker.io', 'https://ethereum-rpc.publicnode.com'];
  // eth_getLogs: each public RPC has its own widest window, in blocks (measured 2026-12-31, same logs on each). Each is
  // asked for windows it accepts, in this order. MEV Blocker sometimes hangs, publicnode only serves recent blocks;
  // drpc's free plan stops at 100 blocks and 1rpc at 50 (not listed).
  const CHAINS = {
    eth: { rpcs: ETH_RPCS, lag: 3, logs: [['https://gateway.tenderly.co/public/mainnet', 1500], ['https://rpc.flashbots.net', 1500],
      ['https://rpc.mevblocker.io', 10000], ['https://ethereum-rpc.publicnode.com', 1500]] },
    op: { rpcs: OP_RPCS, lag: 15, logs: [['https://gateway.tenderly.co/public/optimism', 9000], ['https://mainnet.optimism.io', 9000],
      ['https://optimism-rpc.publicnode.com', 9000]] },
  };
  const MAX_BACK = 35 * 86400; // a page left without a refresh for longer reads the last 35 days only
  const T = {
    curve: '0x8b3e96f2b889fa771c53c981b40daf005f63f637f1869f707052d15a3dd97140', // TokenExchange
    v3: '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67', // Swap (Uniswap v3, Aero CL)
    v4: '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', // Swap (Uniswap v4 PoolManager)
  };
  const POOL_MANAGER = '0x000000000004444c5dc75cb358380d2e3de08a90';
  const c = (d, ref) => ({ d, ref: !!ref });
  // v4 slot: keccak256(poolId . 6), the pool's Slot0 in the PoolManager (protocolFee = bits 184-207), read by extsload.
  const DEX = [
    { id: 'curve-bold-usdc', chain: 'eth', kind: 'curve', address: '0xefc6516323fbd28e80b85a497b65a86243a54b3e', coins: [c(18), c(6, 1)] },
    { id: 'curve-bold-lusd', chain: 'eth', kind: 'curve', address: '0x7ed17e037b7d88a8270c89b3afa9c38e5218f12b', coins: [c(18), c(18)] },
    { id: 'curve-bold-avusd', chain: 'eth', kind: 'curve', address: '0xc3b723b0dae2df9668f876236a1922f72bcb438d', coins: [c(18), c(18)] },
    { id: 'curve-fxusd-usdc-usdaf-bold', chain: 'eth', kind: 'curve', address: '0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f', coins: [c(18), c(6, 1), c(18), c(18)] },
    { id: 'uniswap-v3-bold-usdc', chain: 'eth', kind: 'v3', address: '0x1e4dbb639ebbf725fd243a6190df5440ee38740e', coins: [c(18), c(6, 1)] },
    { id: 'aero-bold-usdc', chain: 'eth', kind: 'aero', address: '0x82ccbb91c69e75037bb972f28cc01e704e325362', coins: [c(18), c(6, 1)] },
    { id: 'uniswap-v4-bold-usdc', chain: 'eth', kind: 'v4', poolId: '0x5d0ed52610c76d7bf729130ce7ddc0488b2f4bd0a0db1f12adbe6a32deaff893',
      slot: '9d89cb8f602c6132683531ed9b21099b0f2dff14843916c750bc0f1daa3ac69d', coins: [c(18), c(6, 1)] },
    { id: 'uniswap-v4-bold-eth', chain: 'eth', kind: 'v4', poolId: '0x695a5fbc047543cd09e00cbfe239becc9bfbffd41f6ac4b6f1a36caf4829d75e',
      slot: '1b926a4d9a62ecdccb8fe49489780748f42b59e8a1377b3c6f09624e732bd377', coins: [c(18), c(18, 1)] }, // ETH / BOLD at $1
    { id: 'uniswap-v4-bold-eth-09', chain: 'eth', kind: 'v4', poolId: '0x7f69ad1e4d0a56abc4869504a9ee43496118bb7e330723c28ead215523c17798',
      slot: 'f27334c5ab4c185864304fda219028f504c1797a90273bf287b707c7c77fc047', coins: [c(18), c(18, 1)] }, // 0.9 %, since 2026-12-22
    { id: 'curve-hai-bold', chain: 'op', kind: 'curve', dynamicFee: true, address: '0xc4ea2ed83bc9207398fa5db31ee4e7477dc34fd5', coins: [c(18), c(18, 1)] }, // HAI floats: BOLD leg
  ];
  const TRADE_VENUES = DEX.map((p) => p.id);
  const FSEL = { fee: '0xddca3f43', adminFee: '0xfee3f7f9', slot0: '0x3850c7bd', liquidity: '0x1a686502', stakedLiquidity: '0x3ab04b20',
    extsload: '0x1e2eaeaf', dynamicFee01: '0x76a9cd3e' + uint(0) + uint(1) };
  const signed = (w) => (w >= 1n << 255n ? w - (1n << 256n) : w);
  const abs = (x) => (x < 0n ? -x : x);

  async function rpcAny(urls, method, params, start, timeoutMs) {
    let lastErr = null;
    for (let k = 0; k < urls.length; k++) {
      const i = ((start || 0) + k) % urls.length;
      try { return { result: await rpc(urls[i], method, params, timeoutMs), idx: i }; } catch (err) { lastErr = err; }
    }
    throw new Error(method + ': every RPC failed (' + (lastErr && lastErr.message) + ')');
  }
  const hexN = (n) => '0x' + n.toString(16);

  // First block with timestamp >= ts: secant steps from the head, at the chain's measured block time.
  async function blockAtOrAfter(ch, ts, head, headTs, at) {
    const tsOf = async (b) => Number(BigInt((await rpcAny(ch.rpcs, 'eth_getBlockByNumber', [hexN(b), false], at)).result.timestamp));
    const back = Math.min(head - 1, 20000);
    const bt = (headTs - (await tsOf(head - back))) / back;
    let b = Math.max(1, head - Math.ceil((headTs - ts) / bt));
    for (let k = 0; k < 40; k++) {
      const t = await tsOf(b);
      if (t >= ts) {
        if ((await tsOf(b - 1)) < ts) return b;
        b -= Math.max(1, Math.floor((t - ts) / bt));
      } else b += Math.max(1, Math.floor((ts - t) / bt));
    }
    throw new Error('block at ' + ts + ' not found');
  }

  // Current fee settings, read only when a chain has new swaps.
  async function feeParams(chain, at) {
    const pools = DEX.filter((p) => p.chain === chain), out = {};
    const calls = [], slot = {};
    const add = (key, to, data) => { slot[key] = calls.length; calls.push([to, data]); };
    pools.forEach((p) => {
      if (p.kind === 'curve') { add(p.id + ':fee', p.address, p.dynamicFee ? FSEL.dynamicFee01 : FSEL.fee); add(p.id + ':admin', p.address, FSEL.adminFee); }
      if (p.kind === 'v3') { add(p.id + ':fee', p.address, FSEL.fee); add(p.id + ':slot0', p.address, FSEL.slot0); }
      if (p.kind === 'aero') { add(p.id + ':fee', p.address, FSEL.fee); add(p.id + ':liq', p.address, FSEL.liquidity); add(p.id + ':staked', p.address, FSEL.stakedLiquidity); }
      if (p.kind === 'v4') add(p.id + ':slot0', POOL_MANAGER, FSEL.extsload + p.slot);
    });
    const raw = (await rpcAny(CHAINS[chain].rpcs, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, 'latest'], at)).result;
    const res = decodeAggregate3(raw);
    const w = (key, i) => { const r = res[slot[key]]; return r ? word(r, i || 0) : null; };
    pools.forEach((p) => {
      if (p.kind === 'curve') out[p.id] = { rate: Number(w(p.id + ':fee')) / 1e10, lpShare: 1 - Number(w(p.id + ':admin') || 5000000000n) / 1e10 };
      if (p.kind === 'v3') { const fp = Number(w(p.id + ':slot0', 5) || 0n); out[p.id] = { rate: Number(w(p.id + ':fee')) / 1e6, fp: [fp % 16, fp >> 4] }; }
      if (p.kind === 'aero') {
        const liq = w(p.id + ':liq'), st = w(p.id + ':staked');
        out[p.id] = { rate: Number(w(p.id + ':fee')) / 1e6, lpShare: liq && liq > 0n && st != null ? 1 - Number(st * 1000000n / liq) / 1e6 : 0 };
      }
      if (p.kind === 'v4') { const pf = Number((w(p.id + ':slot0') >> 184n) & 0xffffffn); out[p.id] = { pf: [pf & 0xfff, pf >> 12] }; }
    });
    return out;
  }

  // One swap log -> { usd, fee (all LPs + protocol), lp (what liquidity providers keep) }. The rules of the refresh scripts.
  function decodeTrade(p, log, fp) {
    const d = log.data;
    const human = (x, coin) => Number(abs(x)) / 10 ** coin.d;
    let a, b, inIdx, outIdx, aIn, aOut;
    if (p.kind === 'curve') {
      inIdx = Number(signed(word(d, 0))); aIn = word(d, 1); outIdx = Number(signed(word(d, 2))); aOut = word(d, 3);
    } else {
      a = signed(word(d, 0)); b = signed(word(d, 1));
      // positive = flowed into the pool: what the trader paid (the refresh's convention, v3, v4 and Aero alike)
      if (a > 0n) { inIdx = 0; aIn = a; outIdx = 1; aOut = b; } else { inIdx = 1; aIn = b; outIdx = 0; aOut = a; }
    }
    const ci = p.coins[inIdx], co = p.coins[outIdx];
    if (!ci || !co) return null;
    const hIn = human(aIn, ci), hOut = human(aOut, co);
    const usd = ci.ref ? hIn : co.ref ? hOut : (hIn + hOut) / 2;
    const base = ci.ref ? hIn : usd; // fees are charged on the input
    if (p.kind === 'curve') { const fee = usd * fp.rate; return { usd, fee, lp: fee * fp.lpShare }; }
    if (p.kind === 'v3') { const fee = base * fp.rate, cut = fp.fp[inIdx]; return { usd, fee, lp: fee - (cut > 0 ? fee / cut : 0) }; }
    if (p.kind === 'aero') { const fee = base * fp.rate; return { usd, fee, lp: fee * fp.lpShare }; }
    const pips = Number(word(d, 5)); // v4: the swap fee actually charged, in the event
    const fee = base * pips / 1e6;
    return { usd, fee, lp: fee - base * fp.pf[inIdx] / 1e6 };
  }

  // Logs of [from, to], 4 windows at a time. One window that no RPC serves fails the read: a partial list would pass for quiet days.
  async function getLogsChunked(ch, filter, from, to) {
    const get = async (s, e, k) => { // [s, e] from provider k on, cut to what that provider accepts
      let lastErr = null;
      for (; k < ch.logs.length; k++) {
        const [url, max] = ch.logs[k];
        try {
          const out = [];
          for (let a = s; a <= e; a += max) {
            const r = await rpc(url, 'eth_getLogs', [Object.assign({ fromBlock: hexN(a), toBlock: hexN(Math.min(e, a + max - 1)) }, filter)], 10000);
            if (!Array.isArray(r)) throw new Error('no log list');
            out.push(...r);
          }
          return out;
        } catch (err) { lastErr = err; }
      }
      throw new Error('eth_getLogs: every RPC failed (' + (lastErr && lastErr.message) + ')');
    };
    const step = ch.logs[0][1], starts = [], parts = [];
    for (let s = from; s <= to; s += step) starts.push(s);
    let next = 0;
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (next < starts.length) { const i = next++; parts[i] = await get(starts[i], Math.min(to, starts[i] + step - 1), 0); }
    }));
    return [].concat(...parts);
  }

  // state: what the last call returned (or null). opts: { since } = first timestamp wanted (the page: start of the
  // refresh's UTC day; default: the epoch's start), { epoch, epochStart } from readLive, { chains } to limit.
  async function scanTrades(state, opts) {
    const epoch = opts.epoch, epochStart = opts.epochStart;
    const since = Math.max(opts.since || epochStart, Math.floor((Date.now() / 1000 - MAX_BACK) / 86400) * 86400);
    // per UTC day: acc.days[day index] = [volume, lpFees, all swap fees]. v3 (2026-12-31): kept across epochs, restarted
    // only when the start moves (a new refresh)
    if (!state || state.v !== 3 || state.since !== since) {
      state = { v: 3, since, chains: {}, acc: {} };
      DEX.forEach((p) => { state.acc[p.id] = { volume: 0, swaps: 0, fees: 0, lpFees: 0, days: {} }; });
    }
    const errors = [];
    await Promise.all((opts.chains || Object.keys(CHAINS)).map(async (chain) => {
      const ch = CHAINS[chain], pools = DEX.filter((p) => p.chain === chain);
      try {
        const hb = await rpcAny(ch.rpcs, 'eth_getBlockByNumber', ['latest', false], opts.startAt || 0);
        const at = hb.idx, head = Number(BigInt(hb.result.number)), headTs = Number(BigInt(hb.result.timestamp));
        let cs = state.chains[chain];
        if (!cs) cs = { from: await blockAtOrAfter(ch, since, head, headTs, at), to: null, toTs: null };
        const from = cs.to == null ? cs.from : cs.to + 1;
        // opts.until (a timestamp, for checks against a closed epoch of the refresh): stop before that block
        const to = opts.until ? Math.min(head - ch.lag, (await blockAtOrAfter(ch, opts.until, head, headTs, at)) - 1) : head - ch.lag;
        if (to >= from) {
          const plain = pools.filter((p) => p.kind !== 'v4'), v4 = pools.filter((p) => p.kind === 'v4');
          const parts = await Promise.all([
            plain.length ? getLogsChunked(ch, { address: plain.map((p) => p.address), topics: [[T.curve, T.v3]] }, from, to) : [],
            v4.length ? getLogsChunked(ch, { address: POOL_MANAGER, topics: [T.v4, v4.map((p) => p.poolId)] }, from, to) : [],
          ]);
          const logs = parts[0].concat(parts[1]);
          if (logs.length) {
            const fp = await feeParams(chain, at);
            logs.forEach((l) => {
              const addr = l.address.toLowerCase();
              const p = addr === POOL_MANAGER ? v4.find((x) => x.poolId === l.topics[1].toLowerCase()) : plain.find((x) => x.address === addr);
              const t = p && decodeTrade(p, l, fp[p.id]);
              if (!t || !isFinite(t.usd)) return;
              const a = state.acc[p.id];
              a.volume += t.usd; a.swaps++; a.fees += t.fee; a.lpFees += t.lp;
              const ts = l.blockTimestamp ? Number(BigInt(l.blockTimestamp)) : headTs - (head - Number(BigInt(l.blockNumber))) * (chain === 'op' ? 2 : 12);
              const day = Math.floor((ts - EPOCH0) / 86400) + 1, dd = (a.days[day] = a.days[day] || [0, 0, 0]);
              dd[0] += t.usd; dd[1] += t.lp; dd[2] += t.fee;
            });
          }
          cs.to = to;
          cs.toTs = headTs - Math.round((head - to) * (chain === 'op' ? 2 : 12));
        }
        state.chains[chain] = cs;
      } catch (err) { errors.push(chain + ': ' + err.message); }
    }));
    const venues = {};
    DEX.forEach((p) => {
      const cs = state.chains[p.chain], a = state.acc[p.id];
      if (!cs || cs.to == null) return;
      venues[p.id] = { volume: Math.round(a.volume * 100) / 100, swaps: a.swaps, fees: Math.round(a.fees * 100) / 100,
        lpFees: Math.round(a.lpFees * 100) / 100, toBlock: cs.to, toTs: cs.toTs, chain: p.chain,
        days: Object.fromEntries(Object.entries(a.days).map(([d, v]) => [d, v.map((x) => Math.round(x * 100) / 100)])) };
    });
    return { state, trades: { epoch, epochStart, since, venues, errors } };
  }

  // ---------- Past days since the refresh (2026-12-31): TVL and BOLD at the end of each UTC day ----------
  // readLive at a block of the last two minutes of every full day from `since` to yesterday, on RPCs that keep old states. cache = what
  // the last call returned (or null): days already read are kept. A day that cannot be read is left out, tried again next time.
  async function readPastDays(cache, opts) {
    const now = Math.floor(Date.now() / 1000), dayIdx = (ts) => Math.floor((ts - EPOCH0) / 86400) + 1;
    const since = Math.max(opts.since, Math.floor((now - MAX_BACK) / 86400) * 86400);
    const out = { v: 1, days: {}, errors: [] }, had = cache && cache.v === 1 ? cache.days : {}, todo = [];
    for (let d = dayIdx(since); EPOCH0 + d * 86400 <= now - 120; d++) { if (had[d]) out.days[d] = had[d]; else todo.push(d); }
    if (!todo.length) return out;
    const ch = CHAINS.eth, hb = (await rpcAny(ch.rpcs, 'eth_getBlockByNumber', ['latest', false], 0)).result;
    const head = Number(BigInt(hb.number)), headTs = Number(BigInt(hb.timestamp));
    const lastBlockOf = async (end) => { // two or three block reads: 12 s slots, a few of them empty
      let b = head - Math.ceil((headTs - end) / 12) - 5;
      for (let k = 0; k < 8; k++) {
        const t = Number(BigInt((await rpcAny(ch.rpcs, 'eth_getBlockByNumber', [hexN(b), false], 0)).result.timestamp));
        if (t < end && t >= end - 120) return b;
        b -= Math.round((t - (end - 48)) / 12);
      }
      throw new Error('last block not found');
    };
    await Promise.all([0, 1].map(async () => {
      while (todo.length) {
        const d = todo.pop();
        for (let k = 0; k < 2 && !out.days[d]; k++) try {
          const b = await lastBlockOf(EPOCH0 + d * 86400);
          const s = await readLive([], { rpcs: ch.rpcs.slice(0, 3), tag: hexN(b) }); // publicnode keeps no old state
          out.days[d] = { block: b, tvl: s.tvl, bold: s.bold };
        } catch (err) { if (k) out.errors.push('day ' + d + ': ' + err.message); }
      }
    }));
    return out;
  }

  // ---------- BOLD Strategies: every candidate strategy's rates, on four chains (2026-12-24) ----------
  // One Multicall3 call per chain + one DefiLlama price call, all readable from a browser, so the tab can rank its
  // strategies (friendly forks included) without a refresh. `base` = STRAT_BASE (fork-pools-dashboard/build.js writes it
  // to data/strategy-base.json): the forks' Stability Pools and what only the refresh can read (rFLR budget, LP fees).
  // A chain or source that fails is listed in `errors` and its rates are left out: the page then falls back on the base.
  const STRAT_RPCS = {
    ethereum: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://gateway.tenderly.co/public/mainnet'],
    flare: ['https://flare-api.flare.network/ext/C/rpc', 'https://rpc.ankr.com/flare', 'https://flare.drpc.org'],
    base: ['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'],
    hyperevm: ['https://rpc.hyperliquid.xyz/evm', 'https://hyperliquid.drpc.org', 'https://rpc.hyperlend.finance'],
  };
  const ARCHIVE_RPCS = ['https://eth.drpc.org', 'https://gateway.tenderly.co/public/mainnet', 'https://rpc.mevblocker.io'];
  const SP_GETTER = { 'getTotalBoldDeposits()': '0xf71c6940', 'getTotalfeUSDDeposits()': '0x2d02cf6a', 'getTotalJpydfDeposits()': '0x72f19ff0' };
  const SP_SPLIT = 0.75; // share of the borrowers' interest that goes to the Stability Pool, on Liquity V2 and all five forks
  const CDP_POOL = '0x975f0369d31f1dd79abf057ad369ae7d5b9f6fb4', CDP = '0x6cd3a5ba46fa254d4d2e3c2b37350ae337e94a0f', USDT0 = '0xe7cd86e13ac4309349f30b3435a9d337750fc82d';
  const DBRM = '0x582ce34022668223c4f450ff654ed8fa9584e7ab', APS = '0xff56eb5b1a7faa972291117e5e9565da29bc808d'; // Ēnosys DualBandRewardManager, APS
  const PRICE_KEYS = {
    FLR: 'flare:0x1d80c49bbbcd1c0911346656b529df9e5c2f783d', APS: 'flare:' + APS, CDP: 'flare:' + CDP,
    BOLD: 'ethereum:' + BOLD, DOLA: 'ethereum:' + DOLA, ETH: 'coingecko:ethereum', HYPE: 'coingecko:hyperliquid', // ETH, HYPE, FLR also price the gas
    feUSD: 'hyperliquid:0x02c6a2fa58cc01a18b8d9e00ea48d65e4df26c70', BD: 'base:0x252d36f435582ecb01686448d21e8c9ea0b2ca65',
    USDaf: 'ethereum:0x9cf12ccd6020b6888e4d4c4e4c7aca33c1eb91f8', JPYdf: 'ethereum:0xb122f4a154f84708407213d6a715181180012f45',
  };
  const TRI_DBR = '0xc7de47b9ca2fc753d6a2f167d8b3e19c6d18b19a'; // Curve DOLA/DBR/INV: price_oracle(0) = DOLA per DBR
  const BLOCKS_7D = 50400; // 7 days of 12 s slots; the exact elapsed time is read with the block

  // Named reads in one eth_call -> get(key, wordIndex) as a BigInt (null when that read reverted)
  async function multi(urls, calls, tag) {
    const keys = calls.map((x) => x[0]), data = encodeAggregate3(calls.map((x) => [x[1], x[2]]));
    const res = decodeAggregate3((await rpcAny(urls, 'eth_call', [{ to: MULTICALL3, data }, tag || 'latest'], 0, 4000)).result);
    return (key, i) => { const r = res[keys.indexOf(key)]; return r ? word(r, i || 0) : null; };
  }

  async function readStrategies(base) {
    const out = { v: 1, fetchedAt: Math.floor(Date.now() / 1000), prices: {}, gas: {}, forks: {}, vault: {}, borrow: {}, cdp: null, errors: [] };
    const sps = (base && base.venues || []).filter((x) => x.kind === 'sp' && x.activePool && SP_GETTER[x.getter]);
    const spCalls = (chain) => sps.filter((x) => x.chain === chain).flatMap((x) => [
      [x.id + ':dep', x.address, SP_GETTER[x.getter]], [x.id + ':debt', x.activePool, SEL.aggRecordedDebt], [x.id + ':w', x.activePool, SEL.aggWeightedDebtSum]]);
    const spRead = (chain, get) => sps.filter((x) => x.chain === chain).forEach((x) => {
      const dep = get(x.id + ':dep'), debt = get(x.id + ':debt'), w = get(x.id + ':w');
      if (dep == null || debt == null || w == null) return;
      const d = toNum(dep, 18), yearly = toNum(w, 36); // debt x rate = interest of a year
      out.forks[x.id] = { dep: Math.round(d * 100) / 100, debt: Math.round(toNum(debt, 18)), apr: d > 0 ? yearly * SP_SPLIT / d : null };
    });
    // a source that hangs is dropped after 9 s, so it never holds back the others
    const job = (name, f) => Promise.race([f(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 9000))]).catch((err) => { out.errors.push(name + ': ' + (err && err.message)); });
    await Promise.all([
      job('prices', async () => {
        const ctl = new AbortController();
        setTimeout(() => ctl.abort(), 8000);
        const res = await fetch('https://coins.llama.fi/prices/current/' + Object.values(PRICE_KEYS).join(','), { signal: ctl.signal });
        const coins = (await res.json()).coins || {}, low = {};
        Object.keys(coins).forEach((k) => { low[k.toLowerCase()] = coins[k]; });
        Object.keys(PRICE_KEYS).forEach((k) => {
          const q = low[PRICE_KEYS[k].toLowerCase()];
          if (q && q.price > 0 && out.fetchedAt - q.timestamp < 86400) out.prices[k] = q.price; // a day-old quote is no quote
        });
        if (!Object.keys(out.prices).length) throw new Error('no price returned');
      }),
      job('gas', async () => { // gwei per chain; a chain that fails keeps its previous or default price on the page
        await Promise.all(Object.keys(STRAT_RPCS).map(async (c) => {
          try { const g = Number(BigInt((await rpcAny(STRAT_RPCS[c], 'eth_gasPrice', [], 0, 4000)).result)) / 1e9; if (g > 0) out.gas[c] = g; } catch (err) { /* checked below */ }
        }));
        if (!out.gas.ethereum) throw new Error('no gas price');
      }),
      job('ethereum', async () => {
        const get = await multi(STRAT_RPCS.ethereum, spCalls('ethereum').concat([
          ['firmDebt', FIRM_YSYBOLD, '0xfc7b9c18'], ['firmPaused', FIRM_YSYBOLD, '0xbcb4bbea'], ['firmDola', DOLA, SEL.balanceOf + pad(FIRM_YSYBOLD)],
          ['dbr', TRI_DBR, '0x68727653' + uint(0)]]));
        spRead('ethereum', get);
        const debt = get('firmDebt'), paused = get('firmPaused'), dola = get('firmDola'), dbr = get('dbr');
        if (debt != null) out.borrow['inverse-firm-ysybold'] = { debt: Math.round(toNum(debt, 18)), paused: paused === 1n, available: dola != null ? Math.round(toNum(dola, 18)) : null };
        if (debt != null && dbr) out.borrow['inverse-firm-ysybold'].rate = toNum(dbr, 18); // 1 DBR = 1 DOLA borrowed for a year
      }),
      job('ysyBOLD', async () => { // 7-day growth of the share price, both ends read onchain
        const q = [['ts', MULTICALL3, SEL.blockTs], ['ysy', YSYBOLD, SEL.convertToAssets + uint(E18)], ['ybold', YBOLD, SEL.convertToAssets + uint(E18)]];
        const head = Number(BigInt((await rpcAny(ARCHIVE_RPCS, 'eth_blockNumber', [], 0, 3000)).result)) - 2;
        const both = await Promise.all([head, head - BLOCKS_7D].map((b) => multi(ARCHIVE_RPCS, q, hexN(b))));
        const px = both.map((g) => toNum(g('ysy'), 18) * toNum(g('ybold'), 18)), days = Number(both[0]('ts') - both[1]('ts')) / 86400;
        if (!(px[1] > 0) || !(days > 5)) throw new Error('unreadable share price');
        out.vault['yearn-ysybold'] = { apr: (px[0] / px[1] - 1) * 365 / days, days };
      }),
      job('flare', async () => {
        const get = await multi(STRAT_RPCS.flare, spCalls('flare').concat([
          ['slot0', CDP_POOL, FSEL.slot0], ['liq', CDP_POOL, FSEL.liquidity],
          ['cdp', CDP, SEL.balanceOf + pad(CDP_POOL)], ['usdt0', USDT0, SEL.balanceOf + pad(CDP_POOL)],
          ['aps', DBRM, '0xccb586b3' + pad(CDP_POOL) + pad(APS)], ['info', DBRM, '0x06bfa938' + pad(CDP_POOL)]]));
        spRead('flare', get);
        const sq = get('slot0', 0), tick = get('slot0', 1), liq = get('liq'), a = get('cdp'), b = get('usdt0');
        if (sq == null || liq == null || a == null || b == null) throw new Error('CDP/USDT0 pool unreadable');
        const r = Number(sq) / 2 ** 96, price = r * r * 1e12; // USDT0 per CDP
        const active = get('aps', 2) === 1n && get('info', 0) === 1n && get('info', 1) === 0n; // rate on, pool registered, not paused
        out.cdp = { price, tick: Number(BigInt.asIntN(256, tick)), liq: Number(liq) / 1e12, tvl: Math.round(toNum(a, 18) * price + toNum(b, 6)),
          apsPerDay: active ? toNum(get('aps', 0), 18) * 2 : 0 }; // the rate is per 12-hour Ēnosys epoch
      }),
      job('base', async () => { const x = spCalls('base'); if (x.length) spRead('base', await multi(STRAT_RPCS.base, x)); }),
      job('hyperevm', async () => { const x = spCalls('hyperevm'); if (x.length) spRead('hyperevm', await multi(STRAT_RPCS.hyperevm, x)); }),
    ]);
    if (out.errors.length >= 7) throw new Error(out.errors.join(' | '));
    return out;
  }

  const api = { readLive, scanTrades, readPastDays, readStrategies, RPCS, LIVE_VENUES, TRADE_VENUES };
  root.LiveCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
