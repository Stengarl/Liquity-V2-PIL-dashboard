// ---------- BOLD Strategies tab (2026-12-16): yield loops priced with the rates of the moment ----------
// The list picks itself (2026-12-24). Every entry of STRATS is a candidate, recomputed at each reading; verdict() decides
// which are on the page. Straight deposit is the benchmark and always there; any other shows only while it works (the
// lender can lend, nothing emptied, coin at its peg, rates recent) and pays MARGIN more than Straight deposit on REF
// dollars, at its default settings. The friendly forks are candidates like the rest: they appear the day they pay enough.
// To take a strategy out for good (an exploit, a deprecated market), give it `blocked: 'reason'` or delete it: Flexmeow
// USDC was deleted on 2026-12-24 after the redemption of 2026-12-17 (flexmeow/flex-security, disclosures/2026-12-17.md).
// Each strategy is a chain of legs (borrow, swap, deposit). Rates: the BOLD venues' "APR now" / "Depositor APR now" /
// "Borrow APR now" (VenuesApi), the live card's Multicall ('pil-live' event), and LiveCore.readStrategies (four chains,
// every 5 min on GitHub Pages; inside live.json for the claude.ai artifact), with STRAT_BASE, the forks' last full epoch,
// underneath until a live reading arrives.
// "Best now" picks are recomputed on every reading, so a strategy can switch venue on its own.
// Net APR = sum over legs of (size per $1 of your capital) x (rate after your own deposit dilutes it). The last leg is gas
// (2026-12-24): a fixed amount of dollars, so it weighs on small amounts. Cards are ordered by risk, lowest first.
try { (function renderStrategies() {
  const V = window.VenuesApi;
  const board = $('stBoard'), cards = $('stCards');
  if (!V || !board || !cards) return;
  const SR = (typeof SITE_RATES !== 'undefined' && SITE_RATES.rates) || {};
  const pct = (x, d) => (x == null || !isFinite(x) ? '—' : fmtPctD(x, d == null ? 2 : d));
  const pts = (x) => (x == null || !isFinite(x) ? '—' : (x < 0 ? '−' : '+') + nf2.format(Math.abs(x * 100)) + ' pt');
  const appOf = (p) => { const l = venueLink(p); return l ? l.app : p.chain; };
  const nowS = () => Date.now() / 1000;

  // ---------- protocol parameters (read onchain or from each app on 2026-12-16) ----------
  // Stability Pools, over which ysyBOLD's yield dilutes
  const SPS = ['liquity-sp-weth', 'liquity-sp-wsteth', 'liquity-sp-reth'];
  const SP_COLL = { 'liquity-sp-weth': 'WETH', 'liquity-sp-wsteth': 'wstETH', 'liquity-sp-reth': 'rETH' };
  // Each lending strategy's market: maxLtv = 1 / MCR or the collateral factor; swap(usd) = one-way cost of turning the
  // borrowed coin into BOLD (fee + slippage) for that many dollars, paid twice (in and out); px0 = its price before any reading.
  // Not a place to park BOLD for these strategies: the other side is ETH or a floating coin
  const NOT_DEPOSIT = new Set(['curve-hai-bold', 'ipor-liquity-eth-carry']);
  // DEX pools: every coin of the pair must be a stablecoin, read off the label, so a pool that venue discovery adds by
  // itself (BOLD/ETH 0.9 %...) never becomes the best "deposit"
  const STABLE = /usd|^(BOLD|DOLA|CDP|BD|JPYdf|JPYC|DAI|USDS|GHO|EURC)$/i;
  const allStable = (label) => { const w = label.split(' ').find((x) => x.includes('/')); return !!w && w.split('/').every((c) => STABLE.test(c)); };
  const YSY = 'yearn-ysybold';

  // ---------- gas (2026-12-24) ----------
  // Gas units of one way in and one way out, approvals and one reward claim included, spread over a year like the swaps.
  // Read from receipts of recent transactions on 2026-12-24 (median of plain user calls) where marked *, else typical values.
  const GAS = {
    approve: 46e3,      // *
    swap: 250e3,        // retail route through an aggregator
    ysy: 424e3,         // * BOLD <-> ysyBOLD through Yearn's zap (378k) + approval, each way
    sp: 210e3,          // * Stability Pool deposit or withdrawal, no approval needed
    dex: 1700e3,        // swap half, approvals, add, stake, claim, unstake, remove, swap back
    vault: 850e3,       // any other vault, both ways
    bridge: 378e3,      // * USDT0 sent from Ethereum (332k) + approval
    far: 3000e3,        // everything done on the other chain: swaps, deposit, withdrawal, bridge back
    loopOpen: 3460e3, loopClose: 2840e3, // * FiRM's one-transaction leverage (ALE)
    firmIn: 170e3 + 46e3 + 273e3 + 250e3, // * deposit, approval, borrow + buying DBR
    firmOut: 95e3 + 46e3 + 170e3,         // * repay, approval, withdraw
  };
  // before any reading: gas and coin prices of 2026-12-24
  const GWEI0 = { ethereum: 0.11, flare: 526, base: 0.006, hyperevm: 0.1 }, COIN0 = { ETH: 1566, FLR: 0.004, HYPE: 69 };
  const NATIVE = { ethereum: 'ETH', base: 'ETH', flare: 'FLR', hyperevm: 'HYPE' };
  const gwei = (c) => (live.strat && live.strat.gas && live.strat.gas[c]) || null;
  // units = { chain: gas } -> dollars; a chain whose gas price is not read (Sonic, other L2s: cents) counts for nothing
  const gasUsd = (units) => Object.keys(units).reduce((s, c) => {
    const coin = NATIVE[c];
    return coin ? s + units[c] * (gwei(c) || GWEI0[c]) * 1e-9 * ((live.strat && live.strat.prices[coin]) || COIN0[coin]) : s;
  }, 0);
  function gasLeg(units, E) {
    const usd = gasUsd(units), chains = Object.keys(units).filter((c) => NATIVE[c]);
    const names = { ethereum: 'Ethereum', flare: 'Flare', base: 'Base', hyperevm: 'HyperEVM' }, isLive = chains.every(gwei);
    return Object.assign(leg('Gas, in and out, year 1: ' + (usd < 0.01 ? 'under $0.01' : '$' + nf2.format(usd)), chains.map((c) => names[c]).join(', '), 1, -usd / E,
      isLive ? 'live, ' + (gwei('ethereum') < 1 ? nf2.format(gwei('ethereum')) : nf1.format(gwei('ethereum'))) + ' gwei' : 'gas price of Dec 24', isLive), { gas: true });
  }
  function venueGas(p) { // BOLD into this venue and back
    const c = String(p.chain).toLowerCase();
    if (c !== 'ethereum') return { ethereum: GAS.bridge, [c]: GAS.far };
    return { ethereum: p.id === YSY ? 2 * GAS.ysy : SPS.includes(p.id) ? 2 * GAS.sp : poolCategory(p) === 'dex' ? GAS.dex : GAS.vault };
  }
  const plusGas = (units, more) => Object.assign({}, units, { ethereum: (units.ethereum || 0) + more });

  // ---------- live readings ----------
  const live = { snap: null, branches: null, strat: null };
  const BASE = typeof STRAT_BASE !== 'undefined' ? STRAT_BASE : { at: 0, venues: [], cdp: null };
  const DAY = 86400, REF = 10000, MARGIN = 0.01;
  const STALE = { live: 3 * DAY, base: 10 * DAY, budget: 28 * DAY }; // older than this, a rate no longer supports a strategy

  const lastDaily = V.lastDaily;
  const spTotal = () => SPS.reduce((s, id) => s + (spTvl(id) || 0), 0);
  function spTvl(id) {
    const br = live.branches && live.branches[SP_COLL[id]];
    if (br && br.sp != null) return br.sp;
    const t = V.liveTvl(id); return t != null ? t : lastDaily(id, 'tvl');
  }

  // Rate a deposit of `add` dollars earns in venue p: the BOLD venues' APR now / Depositor APR now (vaults: last 7
  // days), the very figure of that table's column, diluted by the deposit itself.
  function depositRate(p, add) {
    const n = V.aprNow(p);
    if (!n) return null;
    const apr = n.apr, tvl = n.tvl, isLive = n.live, basis = n.basis;
    if (apr == null || !isFinite(apr) || !(tvl > 0)) return null;
    // ysyBOLD's yield is the Stability Pools' interest, so a deposit dilutes it over all SP deposits
    const pool = p.id === YSY ? Math.max(spTotal(), tvl) : tvl;
    return { apr, tvl, rate: apr * pool / (pool + Math.max(0, add)), live: isLive, basis };
  }
  function candidates(add, opts) {
    opts = opts || {};
    return POOLS_DATA.pools.filter((p) => {
      const c = poolCategory(p);
      if (c === 'lending' || NOT_DEPOSIT.has(p.id) || (c === 'dex' && !allStable(p.label)) || V.emptied(p.id)) return false;
      if (!state.otherChains && String(p.chain).toLowerCase() !== 'ethereum') return false;
      if (opts.noYsy && p.id === YSY) return false;
      return true;
    }).map((p) => ({ p, r: depositRate(p, add) }))
      .filter((x) => x.r && x.r.tvl >= 20000)
      .map((x) => Object.assign(x, { net: x.r.rate - gasUsd((opts.gasOf || venueGas)(x.p)) / Math.max(1, add) })) // best after gas
      .sort((a, b) => b.net - a.net);
  }
  function pickVenue(choice, add, opts) {
    const list = candidates(add, opts);
    if (choice && choice !== 'best') {
      const p = V.byId[choice];
      const r = p && depositRate(p, add);
      if (r) return { p, r, list };
    }
    return list.length ? { p: list[0].p, r: list[0].r, list, auto: true } : { list };
  }

  // Borrow cost of a lending market = the BOLD venues' "Borrow APR now" column (VenuesApi.borrowNow): live rate
  // (Flexmeow) or the refresh's last daily rate (FiRM's DBR price), minus the last full day's borrower PIL/incentives.
  const borrowRate = (m) => V.borrowNow(V.byId[m.id]);

  // ---------- strategies ----------
  // compute(E, ltv, ch) -> { legs:[{label, where, w, rate, live, src}], nodes:[{t, s, r, cls, live}], loop, ok, why,
  //   notes:[html], pickNote } ; w = size per $1 of your capital, rate = signed annual rate (fraction)
  const leg = (label, where, w, rate, src, isLive) => ({ label, where, w, rate, src, live: !!isLive });
  const nodeOfVenue = (v, w) => ({ t: shortName(v.p), s: appOf(v.p), r: pct(v.r.rate), cls: 'gain', live: v.r.live });
  function shortName(p) { return p.label.replace(/^Liquity V2 /, '').replace(/ \(.*\)$/, ''); }
  const venueOptions = (add, opts) => [['best', 'Best now']].concat(candidates(add, opts).map((x) => [x.p.id, shortName(x.p) + ' · ' + appOf(x.p) + ' · ' + pct(x.r.rate)]));

  // What the borrowed coin buys (2026-12-24). BOLD trades above $1 and lenders count it at $1, so each swap into BOLD
  // books a loss at once: Inverse's app calls it "price impact" (1.46 % on 17,500 DOLA that day = 1.40 % of premium +
  // 0.07 % of swap). It comes back only if BOLD is still that dear on the way out, so it is counted in full, once.
  const BOLD0 = 1.0142; // BOLD on 2026-12-24
  function entry(m, usd) {
    const px = (live.strat && live.strat.prices) || {}, isLive = !!(px.BOLD && px[m.asset]);
    const bold = isLive ? px.BOLD : BOLD0, coin = isLive ? px[m.asset] : m.px0, swap = m.swap(usd);
    return { bold, swap, live: isLive, got: coin / bold * (1 - swap), premium: Math.max(0, coin * (1 - 1 / bold)) };
  }

  // ysyBOLD as collateral on one lending market: borrow, swap to BOLD, deposit it. When the BOLD goes back into
  // ysyBOLD the position loops: with `got` BOLD per coin borrowed, debt = LTV / (1 - LTV x got) per $1 of capital and
  // exposure L = 1 + debt x got; otherwise debt = LTV and the BOLD earns the chosen venue's rate. cfg: { id, name, risk, tag, m (market), cap(o), choices, rateOf(br, ch), notes(o, ch) }
  function leverStrategy(cfg) {
    const m = cfg.m;
    // the ysyBOLD deposit, then the leverage in one transaction each way, or borrow, swap, deposit and all of it back
    const gasOf = (p) => (p.id === YSY ? { ethereum: 2 * GAS.ysy + GAS.loopOpen + GAS.loopClose }
      : plusGas(venueGas(p), 2 * GAS.ysy + GAS.firmIn + GAS.firmOut + 2 * (GAS.swap + GAS.approve)));
    return {
      id: cfg.id, name: cfg.name, base: 'BOLD', risk: cfg.risk, tag: cfg.tag,
      param: { label: 'LTV', min: 10, max: Math.floor((m.maxLtv - 0.05) * 20 + 1e-9) * 5, step: 5, def: 60, fmt: (v) => v + '%' },
      market: m.id,
      choices: (E, ltv) => cfg.choices.concat([{ key: 'venue', label: 'BOLD goes to', options: venueOptions(E * ltv, { gasOf }) }]),
      compute(E, ltv, ch) {
        // "Best now" skips the loop when the lender cannot fund it, and takes the best venue that fits instead
        const r = this.computeWith(E, ltv, ch, { gasOf });
        if (!r.ok && r.capBound && (!ch.venue || ch.venue === 'best')) {
          const r2 = this.computeWith(E, ltv, ch, { noYsy: true, gasOf });
          if (r2.ok) { r2.notes.unshift('The loop would need more ' + m.asset + ' than ' + m.app + ' can lend now, so Best now deposits the BOLD instead.'); return r2; }
        }
        return r;
      },
      computeWith(E, ltv, ch, vopts) {
        const ys = depositRate(V.byId[YSY], E), br = borrowRate(m);
        if (!ys || !br) return { ok: false, why: 'No ' + (ys ? m.app + ' borrow rate' : 'ysyBOLD yield') + ' in this copy.', legs: [], nodes: [] };
        const v = pickVenue(vopts.noYsy ? 'best' : ch.venue, E * ltv, vopts);
        if (!v.p) return { ok: false, why: 'No venue rate available yet.', legs: [], nodes: [] };
        const rt = cfg.rateOf(br, ch);
        const loop = v.p.id === YSY, en = entry(m, E * (loop ? ltv / (1 - ltv) : ltv));
        const debt = loop ? ltv / (1 - ltv * en.got) : ltv, L = loop ? 1 + debt * en.got : 1;
        const ysR = loop ? depositRate(V.byId[YSY], L * E).rate : ys.rate;
        const o = { br, brDebt: br.debt, avail: br.avail, loop, L, debt };
        const debtUsd = debt * E;
        let ok = ltv <= m.maxLtv - 0.05 + 1e-9, why = m.app + ' lends up to ' + pct(m.maxLtv, 0) + ' LTV; keep a 5-point margin.';
        if (ok && m.minDebt && debtUsd < m.minDebt) { ok = false; why = m.app + ' needs at least ' + money(m.minDebt) + ' of debt: at this LTV, start from ' + money(m.minDebt / debt) + '.'; }
        if (ok && br.paused) { ok = false; why = m.app + ' has paused borrowing on this market.'; }
        let capBound = false;
        let whyShort = null;
        if (ok && o.avail != null && debtUsd > o.avail) { ok = false; capBound = true; whyShort = m.app + ' can lend only ' + money(o.avail); why = 'You would borrow ' + money(debtUsd) + ' of ' + m.asset + '; ' + cfg.cap(o) + ' At this LTV the most you can put in is ' + money(o.avail / debt) + '.'; }
        const drop = 1 - ltv / m.maxLtv;
        return {
          ok, why, whyShort, capBound, pick: m.app + ' → ' + (loop ? 'loop' : shortName(v.p)), pickKey: v.p.id, auto: v.auto,
          legs: [
            leg('ysyBOLD (Liquity SPs via Yearn)' + (loop ? ', looped' : ''), 'Yearn', loop ? L : 1, ysR, ys.basis, false),
            loop ? null : leg('BOLD deposit: ' + v.p.label, appOf(v.p), ltv * en.got, v.r.rate, v.r.basis, v.r.live),
            leg(m.asset + ' borrowing, ' + rt.label + (br.back ? ', net of borrower incentives' : ''), rt.where, debt, -rt.r, rt.src, rt.live),
            leg(m.asset + '↔BOLD swaps in and out (estimate for ' + money(debtUsd) + '), year 1', 'DEX', debt, -2 * en.swap, 'estimate', false),
            en.premium > 0 ? leg('BOLD bought at $' + en.bold.toFixed(3) + ', counted at $1, year 1', 'DEX', debt, -en.premium, en.live ? 'live' : 'price of Dec 24', en.live) : null,
            gasLeg(gasOf(v.p), E),
          ].filter(Boolean),
          nodes: [
            { t: 'BOLD', s: 'your capital', cls: 'start' },
            { t: 'ysyBOLD', s: 'Yearn', r: pct(ysR), cls: 'gain' },
            { t: m.asset, s: m.app, r: '−' + pct(rt.r), cls: 'cost', live: rt.live },
            loop ? { t: 'BOLD', s: 'swap', r: '×' + nf1.format(L) + ' loop', cls: '' } : nodeOfVenue(v),
          ],
          loop: loop ? { from: 3, to: 1, label: 'back into ysyBOLD, ×' + nf1.format(L) + ' leverage' } : null,
          liq: 'At ' + Math.round(ltv * 100) + '% LTV: liquidated if ysyBOLD loses ' + nf1.format(drop * 100) + '% against ' + m.asset + '.',
          notes: [o.avail != null ? cfg.cap(o) + ' You would borrow ' + money(debtUsd) + '.' : null,
            en.premium > 0 ? '<b>Price impact</b>: BOLD costs $' + en.bold.toFixed(3) + ' and ' + m.app + ' counts it at $1, so the swap shows a loss of about ' + pct(1 - (1 - en.swap) / en.bold) + ' (' + money(debtUsd * (en.premium + en.swap)) + ') as soon as you enter. You get the premium back only if BOLD is still that dear when you leave; the net APR assumes it is not.' : null].concat(cfg.notes(o, ch),
            loop ? ['Looping: the ' + m.asset + ' is swapped into BOLD, deposited in Yearn and posted again as ysyBOLD, for ×' + nf1.format(L) + ' exposure to the Stability Pools. Gas assumes ' + m.app + '\'s own leverage tool, which does it all in one transaction.'] : []).filter(Boolean),
        };
      },
    };
  }

  // ---------- Ēnosys DEX CDP/USDT0 (2026-12-24) ----------
  // LP fees, APS and rFLR are a daily budget shared by the liquidity in range, so what a position earns depends on how
  // narrow it is: budget x your liquidity / (active liquidity + yours). Pool price, liquidity and APS rate are live; the
  // rFLR budget and LP fees are the refresh's (Ēnosys's API does not answer browsers).
  function cdpPool() {
    const ID = 'enosys-cdp-usdt0', SP = 10, sq = (t) => Math.sqrt(Math.pow(1.0001, t) * 1e12);
    return {
      id: 'enosys-cdp-usdt0', name: 'Ēnosys CDP/USDT0', base: 'BOLD', risk: 2,
      tag: 'Swap BOLD to USDT0, bridge it to Flare, turn part of it into CDP, the stablecoin of the Liquity V2 fork Ēnosys Loans, and provide both on Ēnosys DEX. No debt.',
      param: { label: 'Range', min: 1, max: 21, step: 2, def: 1, fmt: (v) => nf1.format(v / 10) + '%' },
      choices: () => [{ key: 'rflr', label: 'rFLR', options: [['full', 'Kept 12 months, full value'], ['early', 'Claimed at once, −50%']] }],
      sources: () => [live.strat && live.strat.cdp ? live.strat.fetchedAt + STALE.live : BASE.at + STALE.base, ((BASE.cdp || {}).rflrAt || 0) + STALE.budget],
      gone() { const b = baseOf(ID), c = live.strat && live.strat.cdp; return b && c && c.tvl < b.tvl * 0.4 ? { what: 'tvl', from: b.tvl, to: c.tvl } : null; },
      peg: () => (live.strat && live.strat.cdp ? live.strat.cdp.price : null),
      compute(E, x, ch) {
        const n = Math.max(1, Math.round(x * 100)), c = live.strat && live.strat.cdp, px = (live.strat && live.strat.prices) || {}, b = baseOf(ID), B = BASE.cdp;
        const cost = leg('BOLD→USDT0→CDP swaps and bridge, in and out (estimate), year 1', 'DEX, LayerZero', 1, -0.003, 'estimate', false);
        const cut = ch.rflr === 'early' ? 0.5 : 1, src = 'refresh of ' + fmtDateShort(BASE.at);
        let legs, share = null, lo = null, hi = null;
        if (c && B && B.rflrPerDay && px.FLR && (px.APS || !c.apsPerDay)) {
          const bottom = Math.floor(c.tick / SP) * SP - (n - 1) / 2 * SP, s = Math.sqrt(c.price), sa = sq(bottom), sb = sq(bottom + n * SP);
          const perL = (1 / s - 1 / sb) * c.price + (s - sa); // dollars per unit of liquidity over this range
          const L = E / perL; share = L / (c.liq + L); lo = sa * sa; hi = sb * sb;
          const apr = (usdDay) => usdDay * 365 * share / E;
          legs = [
            leg('rFLR rewards' + (cut < 1 ? ', half given up' : ''), 'Ēnosys DEX', 1, apr(B.rflrPerDay * px.FLR) * cut, 'budget: ' + src, false),
            leg('APS rewards', 'Ēnosys DEX', 1, apr(c.apsPerDay * (px.APS || 0)), 'live', true),
            leg('LP fees', 'Ēnosys DEX', 1, apr(B.feesPerDay), src, false), cost];
        } else if (b) { // no live reading: the pool's last full epoch, which is what a one-tick position earns
          legs = [leg('LP fees, APS and rFLR, last full epoch', 'Ēnosys DEX', 1, b.apr * b.tvl / (b.tvl + E) / n * (cut < 1 ? 0.6 : 1), src, false), cost];
        } else return { ok: false, why: 'No reading of the pool yet.', legs: [], nodes: [] };
        const gross = legs.slice(0, -1).reduce((a, l) => a + l.rate, 0);
        legs.push(gasLeg({ ethereum: 2 * (GAS.swap + GAS.approve) + GAS.bridge, flare: GAS.far + GAS.dex }, E));
        return {
          ok: true, pick: 'Flare, ' + nf1.format(n / 10) + '% range', pickKey: ID, legs,
          nodes: [{ t: 'BOLD', s: 'your capital', cls: 'start' }, { t: 'USDT0', s: 'swap, bridge to Flare' }, { t: 'CDP + USDT0', s: 'part swapped to CDP' },
            { t: 'CDP/USDT0 LP', s: 'Ēnosys DEX', r: pct(gross), cls: 'gain', live: !!c }],
          liq: 'No debt, no liquidation.',
          notes: [
            lo != null ? '<b>Range</b>: ' + lo.toFixed(4) + ' to ' + hi.toFixed(4) + ' USDT0 per CDP, price now ' + c.price.toFixed(4) + '. Outside it the position earns nothing until you move it. A wider range stays in longer and earns less.' : null,
            share != null ? 'You would hold ' + pct(share, 1) + ' of the liquidity in range, in a pool of ' + money(c.tvl) + '.' : null,
            '<b>rFLR</b> is most of the yield. It vests over 12 months; claiming early gives up half. Ēnosys sets the budget and can change it.',
            '<b>Coins</b>: you leave BOLD for CDP and USDT0. If CDP falls, the position ends up all in CDP; if BOLD gains on the dollar, buying it back costs more.',
          ].filter(Boolean),
        };
      },
    };
  }

  // ---------- friendly forks (2026-12-24): BOLD into the fork's stablecoin, then its best Stability Pool or stable pool ----------
  const baseOf = (id) => BASE.venues.find((x) => x.id === id);
  // Live rate of a fork venue: Stability Pools from their branch's interest, DEX pools from the last full epoch
  function forkRate(x, add) {
    const lv = live.strat && live.strat.forks[x.id], px = live.strat && live.strat.prices[x.coin];
    if (lv && lv.apr != null) {
      const p = px || (x.coin === 'JPYdf' ? 0.0063 : 1), tvl = lv.dep * p;
      return { apr: lv.apr, tvl, rate: lv.apr * tvl / (tvl + add), live: true, basis: 'live', until: live.strat.fetchedAt + STALE.live };
    }
    return { apr: x.apr, tvl: x.tvl, rate: x.apr * x.tvl / (x.tvl + add), live: false, basis: 'epoch ' + BASE.epoch, until: BASE.at + STALE.base };
  }
  function forkStrategy(cfg) {
    const id = 'fork-' + cfg.coin.toLowerCase(), url = (x) => { try { return new URL(x.url).hostname.replace(/^(www|app)\./, ''); } catch (e) { return cfg.fork; } };
    const gasOf = (x) => { // two swaps on Ethereum, then the venue there, or the bridge and everything on the other chain
      const swaps = 2 * (GAS.swap + GAS.approve);
      return x.chain === 'ethereum' ? { ethereum: swaps + (x.kind === 'sp' ? 2 * GAS.sp : GAS.dex) } : { ethereum: swaps + GAS.bridge, [x.chain]: GAS.far };
    };
    const after = (v, E) => v.r.rate - gasUsd(gasOf(v.x)) / E;
    const list = (E) => BASE.venues.filter((x) => x.coin === cfg.coin && x.kind !== 'lending' && !(cfg.not || []).includes(x.id) && (x.kind === 'sp' || allStable(x.label)))
      .map((x) => ({ x, r: forkRate(x, E) })).filter((v) => v.r.tvl >= 20000 && v.r.tvl >= v.x.tvl * 0.4).sort((a, b) => after(b, E) - after(a, E));
    return {
      id, name: cfg.fork + ' ' + cfg.coin, base: 'BOLD', risk: cfg.risk || 2, param: null,
      tag: 'Swap BOLD to ' + cfg.coin + ', the stablecoin of the Liquity V2 fork ' + cfg.fork + ' (' + cfg.chain + '), and deposit it where it pays the most. No debt.',
      choices: (E) => [{ key: 'venue', label: 'Venue', options: [['best', 'Best now']].concat(list(E).map((v) => [v.x.id, v.x.label + ' · ' + pct(v.r.rate)])) }],
      sources() { const v = list(REF)[0]; return v ? [v.r.until] : []; },
      peg: cfg.coin === 'JPYdf' ? null : () => (live.strat ? live.strat.prices[cfg.coin] || null : null),
      compute(E, ltv, ch) {
        const all = list(E), v = (ch.venue && ch.venue !== 'best' && all.find((a) => a.x.id === ch.venue)) || all[0];
        if (!v) return { ok: false, why: 'No ' + cfg.coin + ' venue holds $20k or more.', legs: [], nodes: [] };
        return {
          ok: true, pick: v.x.label, pickKey: v.x.id, auto: !ch.venue || ch.venue === 'best',
          legs: [leg(v.x.label, url(v.x), 1, v.r.rate, v.r.basis, v.r.live),
            leg('BOLD↔' + cfg.coin + ' swaps' + (cfg.chain === 'Ethereum' ? '' : ' and bridge') + ', in and out (estimate), year 1', 'DEX', 1, -2 * cfg.swap, 'estimate', false), gasLeg(gasOf(v.x), E)],
          nodes: [{ t: 'BOLD', s: 'your capital', cls: 'start' }, { t: cfg.coin, s: cfg.chain === 'Ethereum' ? 'swap' : 'swap, bridge to ' + cfg.chain },
            { t: v.x.label.replace(cfg.fork.split(' ')[0] + ' ', ''), s: url(v.x), r: pct(v.r.rate), cls: 'gain', live: v.r.live }],
          liq: 'No debt, no liquidation.' + (v.x.kind === 'sp' ? ' The Stability Pool can turn part of your ' + cfg.coin + ' into collateral when it absorbs a liquidation.' : ''),
          notes: [cfg.note, 'You leave BOLD for ' + cfg.coin + ': its peg and the fork\'s contracts are extra risks.'].filter(Boolean),
        };
      },
    };
  }

  // ---------- which candidates are on the page ----------
  // Returns { show, why }: the first test a candidate fails. Straight deposit is the benchmark and is never tested.
  function verdict(s, bench) {
    if (s.id === 'deposit') return { show: true, why: 'benchmark' };
    if (s.blocked) return { show: false, why: 'blocked: ' + s.blocked };
    const now = nowS();
    if (s.sources && s.sources().some((until) => until < now)) return { show: false, why: 'rates too old' };
    const e = s.market ? V.emptied(s.market) || V.emptied(YSY) : s.gone ? s.gone() : null;
    if (e) return { show: false, why: 'emptied: ' + e.what + ' ' + money(e.from) + ' → ' + money(e.to) };
    if (s.peg) { const p = s.peg(); if (p != null && Math.abs(p - 1) > 0.02) return { show: false, why: 'off its peg: $' + p.toFixed(4) }; if (p == null && live.strat) return { show: false, why: 'no price for its coin' }; }
    const r = s.compute(REF, (s.param ? s.param.def : 0) / 100, {});
    if (!r.ok) return { show: false, why: r.whyShort || r.why };
    const net = netOf(r);
    return { show: net >= bench + MARGIN, net, why: pct(net) + (net >= bench + MARGIN ? ' beats ' : ' does not beat ') + pct(bench) + ' by 1 point' };
  }
  const netOf = (r) => r.legs.reduce((a, l) => a + l.w * l.rate, 0);

  const STRATS = [
    {
      id: 'deposit', name: 'Straight deposit', base: 'BOLD', risk: 1,
      tag: 'No borrowing: BOLD goes to the venue that pays the most right now, after your own deposit dilutes it.',
      param: null,
      choices: (E) => [{ key: 'venue', label: 'Venue', options: venueOptions(E) }],
      compute(E, ltv, ch) {
        const v = pickVenue(ch.venue, E);
        if (!v.p) return { ok: false, why: 'No venue rate available yet.', legs: [], nodes: [] };
        return {
          ok: true, pick: shortName(v.p) + ' (' + appOf(v.p) + ')', pickKey: v.p.id, auto: v.auto,
          legs: [leg(v.p.label, appOf(v.p), 1, v.r.rate, v.r.basis, v.r.live), gasLeg(venueGas(v.p), E)],
          nodes: [{ t: 'BOLD', s: 'your capital', cls: 'start' }, nodeOfVenue(v)],
          notes: [
            'Runner-up: ' + (v.list[1] ? '<b>' + esc(shortName(v.list[1].p)) + '</b> at ' + pct(v.list[1].r.rate) : 'none') + '. APR now moves with each day\'s fees and each epoch\'s PIL.',
            poolCategory(v.p) === 'dex' ? 'A DEX deposit is half the other coin (USDC or another stable): count a small swap, and price risk if that coin loses its peg.' : null,
          ].filter(Boolean),
          liq: 'No debt, no liquidation.',
        };
      },
    },
    leverStrategy({
      id: 'inverse', name: 'Inverse Fixed Rate', risk: 3,
      tag: 'Post ysyBOLD on Inverse Finance\'s FiRM, borrow DOLA at a rate fixed for as long as you hold the DBR you bought, turn it into BOLD and put it to work again.',
      m: { id: 'inverse-firm-ysybold', app: 'Inverse FiRM', asset: 'DOLA', maxLtv: 0.85, minDebt: 0, px0: 0.989,
        // half the DOLA -> BOLD -> DOLA round trip quoted on KyberSwap on 2026-12-24: 0.05 % at $10k, 0.11 % at $50k, 0.25 % at $150k, 0.42 % at $250k
        swap: (usd) => 0.0004 + 1.5e-8 * usd },
      cap: (o) => 'FiRM has ' + money(o.avail) + ' of DOLA to lend on this market right now.',
      choices: [],
      rateOf: (br) => ({ r: br.eff, label: 'fixed, DBR price', where: 'Inverse FiRM', live: br.live, src: br.live ? 'live' : 'refresh, last day' }),
      notes: (o) => [
        'The rate is the price of DBR (DOLA Borrowing Rights) now (Curve\'s DBR oracle): you buy a year of DBR per DOLA borrowed and the rate stays fixed while you hold it. A large purchase moves the DBR price up, which is not counted here.',
        'FiRM caps new borrowing on a market at 500,000 DOLA a day. DOLA goes through a swap (often via USDC) both ways.',
        'Liquidation is set by FiRM\'s 85% collateral factor; if your DBR runs out, FiRM tops it up at a penalty.',
      ],
    }),
    cdpPool(),
    forkStrategy({ coin: 'feUSD', fork: 'Felix', chain: 'HyperEVM', swap: 0.002 }),
    forkStrategy({ coin: 'CDP', fork: 'Ēnosys Loans', chain: 'Flare', swap: 0.002, not: ['enosys-cdp-usdt0'] }),
    forkStrategy({ coin: 'BD', fork: 'Base Dollar', chain: 'Base', swap: 0.002 }),
    forkStrategy({ coin: 'USDaf', fork: 'Asymmetry', chain: 'Ethereum', swap: 0.001 }),
    forkStrategy({ coin: 'JPYdf', fork: 'JPY DeFi', chain: 'Ethereum', swap: 0.0015, risk: 4,
      note: '<b>Yen risk</b>: JPYdf follows the yen, so your dollars move with USD/JPY.' }),
  ];

  // ---------- state and controls ----------
  const state = { amount: 10000, otherChains: false, ltv: {}, ch: {}, first: {}, lastPick: {}, change: {} };
  STRATS.forEach((s) => { state.ltv[s.id] = s.param ? s.param.def : null; state.ch[s.id] = {}; });
  const inAmount = $('stAmount');
  const presets = [1000, 10000, 100000, 1000000];
  const presetBtns = presets.map((a) => {
    const b = el('button', { type: 'button', text: a >= 1e6 ? '$' + a / 1e6 + 'M' : '$' + a / 1e3 + 'k' });
    b.addEventListener('click', () => { state.amount = a; inAmount.value = a; update(); });
    return b;
  });
  if ($('stAmountPresets')) $('stAmountPresets').append(...presetBtns);
  inAmount.addEventListener('change', () => { const a = Number(inAmount.value); if (a > 0) { state.amount = a; update(); } });
  $('stOtherChains').addEventListener('change', (ev) => { state.otherChains = ev.target.checked; update(); });

  // one card per strategy; controls persist, the outputs are redrawn
  const RISK = ['', 'low risk', 'medium risk', 'leveraged', 'high risk'];
  const riskPill = (s) => el('span', { class: 'st-pill r' + s.risk, text: RISK[s.risk] });
  const ui = {};
  STRATS.forEach((s) => {
    const result = el('div', { class: 'st-result' });
    const ctrls = el('div', { class: 'st-ctrls' });
    const flow = el('div', { class: 'st-flow' });
    const legs = el('div', { class: 'st-legs-wrap' });
    const why = el('div', { class: 'st-why', hidden: true });
    const notes = el('ul', { class: 'st-notes' });
    const card = el('article', { class: 'card st-card', id: 'st-' + s.id },
      el('div', { class: 'st-head' },
        el('div', null,
          el('h3', { class: 'st-name' }, s.name, el('span', { class: 'st-pill', text: 'from ' + s.base }), riskPill(s)),
          el('p', { class: 'st-tag', text: s.tag })),
        result),
      ctrls, flow, why, legs, notes);
    cards.append(card);
    let slider = null, out = null;
    if (s.param) {
      slider = el('input', { type: 'range', min: s.param.min, max: s.param.max, step: s.param.step, value: s.param.def, 'aria-label': s.param.label });
      out = el('output', { text: s.param.fmt(s.param.def) });
      slider.addEventListener('input', () => { state.ltv[s.id] = Number(slider.value); out.textContent = s.param.fmt(slider.value); update(); });
    }
    const u = ui[s.id] = { card, result, ctrls, flow, legs, why, notes, slider, out, selects: {} };
    new ResizeObserver(() => { if (flow.clientWidth !== u.flowW) requestAnimationFrame(() => paintFlow(u)); }).observe(flow);
    // controls are built once (the slider must not move in the DOM while it is dragged); update() only refreshes options
    s.choices(state.amount, (s.param ? s.param.def : 0) / 100).forEach((c) => {
      const sel = el('select', { 'aria-label': c.label });
      sel.addEventListener('change', () => { state.ch[s.id][c.key] = sel.value; update(); });
      ui[s.id].selects[c.key] = sel;
      ctrls.append(el('label', null, c.label, sel));
    });
    if (slider) ctrls.append(el('label', null, s.param.label, slider, out));
  });

  function syncControls(s) {
    const u = ui[s.id], E = state.amount, ltv = (state.ltv[s.id] || 0) / 100;
    s.choices(E, ltv).forEach((c) => {
      const sel = u.selects[c.key];
      if (!sel || document.activeElement === sel) return; // never rebuild a list the reader has open
      const cur = state.ch[s.id][c.key] || c.options[0][0];
      sel.replaceChildren(...c.options.map(([v, t]) => el('option', { value: v, text: t })));
      sel.value = c.options.some((o) => o[0] === cur) ? cur : c.options[0][0];
    });
    if (u.slider) {
      if (s.maxFor) { // the slider stops 5 points under the chosen market's maximum LTV
        const mx = Math.floor((s.maxFor(state.ch[s.id]) - 0.05) * 20 + 1e-9) * 5;
        u.slider.max = String(Math.max(s.param.min, Math.min(s.param.max, mx)));
        if (Number(u.slider.value) > Number(u.slider.max)) { u.slider.value = u.slider.max; state.ltv[s.id] = Number(u.slider.max); u.out.textContent = s.param.fmt(u.slider.max); }
      }
    }
  }

  // ---------- flow diagram (SVG) ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs, kids) => {
    const n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k]));
    (kids || []).forEach((c) => c && n.append(c.nodeType ? c : document.createTextNode(String(c))));
    return n;
  };
  // Drawn at the card's own width, so the boxes and arrows fill it and the text keeps its size. Too narrow for
  // the large boxes (phones): the compact drawing, scaled down to fit.
  function drawFlow(nodes, loop, width) {
    const n = nodes.length, P = 2, GAP = 0.3; // gap between two boxes, as a share of a box
    const wide = (width - P * 2) / (n + (n - 1) * GAP), big = wide >= 185;
    const Z = big ? { H: 104, x: 18, t: 32, s: 55, r: 84, ft: 18, fs: 13.5, fr: 16, fl: 13.5, LH: 62, rx: 12, dot: 4.5 }
      : { H: 70, x: 12, t: 22, s: 39, r: 58, ft: 14, fs: 11, fr: 12, fl: 11, LH: 46, rx: 10, dot: 3.5 };
    const W = Math.max(150, wide), G = W * GAP, H = Z.H, LH = loop ? Z.LH : 0;
    const total = P * 2 + n * W + (n - 1) * G;
    const cut = (s, font) => { const max = Math.floor((W - Z.x * 2) / (font * 0.52)); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
    const svg = sv('svg', { viewBox: '0 0 ' + total + ' ' + (H + P * 2 + LH), width: total, role: 'img', 'aria-label': nodes.map((x) => x.t).join(' → ') });
    const mid = 'st-arr-' + Math.random().toString(36).slice(2, 8);
    svg.append(sv('defs', {}, [sv('marker', { id: mid, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, [sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'currentColor', class: 'ed-h' })])]));
    nodes.forEach((x, i) => {
      const xx = P + i * (W + G);
      if (i > 0) svg.append(sv('line', { class: 'ed', x1: xx - G + 2, y1: P + H / 2, x2: xx - 3, y2: P + H / 2, 'marker-end': 'url(#' + mid + ')', style: 'color:var(--ink-muted)' }));
      const g = sv('g', { class: 'nd' + (x.cls === 'start' ? ' start' : '') });
      g.append(sv('rect', { x: xx, y: P, width: W, height: H, rx: Z.rx }));
      g.append(sv('text', { class: 't', x: xx + Z.x, y: P + Z.t, style: 'font-size:' + Z.ft + 'px' }, [cut(x.t, Z.ft)]));
      g.append(sv('text', { class: 's', x: xx + Z.x, y: P + Z.s, style: 'font-size:' + Z.fs + 'px' }, [cut(x.s || '', Z.fs)]));
      if (x.r) g.append(sv('text', { class: 'r ' + (x.cls || ''), x: xx + Z.x, y: P + Z.r, style: 'font-size:' + Z.fr + 'px' }, [x.r]));
      if (x.live) g.append(sv('g', { class: 'lv' }, [sv('circle', { cx: xx + W - Z.x, cy: P + Z.x, r: Z.dot }), sv('title', {}, ['live rate'])]));
      svg.append(g);
    });
    if (loop) {
      const xa = P + loop.from * (W + G) + W / 2, xb = P + loop.to * (W + G) + W / 2, y0 = P + H, y1 = P + H + LH - 14;
      svg.append(sv('path', { class: 'ed', d: 'M' + xa + ',' + (y0 + 2) + ' C' + xa + ',' + y1 + ' ' + xb + ',' + y1 + ' ' + xb + ',' + (y0 + 4), 'marker-end': 'url(#' + mid + ')', style: 'color:var(--ink-muted)' }));
      svg.append(sv('text', { class: 'ed-l', x: (xa + xb) / 2, y: P + H + LH - 3, 'text-anchor': 'middle', style: 'font-size:' + Z.fl + 'px' }, [loop.label]));
    }
    return svg;
  }
  // a hidden tab has no width: the observer draws the flow when the tab opens, and again when the width changes
  function paintFlow(u) {
    const w = u.flow.clientWidth;
    u.flowW = w;
    if (!w) return;
    u.flow.replaceChildren(u.route && u.route.nodes && u.route.nodes.length ? drawFlow(u.route.nodes, u.route.loop, w) : '');
  }

  // gas is often under 0.005%: more digits rather than a zero
  const small = (x, f, unit) => { const a = Math.abs(x) * 100; return a >= 0.005 ? f(x) : a < 0.0001 ? 'under 0.0001' + unit : '−' + a.toFixed(4) + unit; };
  function legsTable(r) {
    const net = r.legs.reduce((s, l) => s + l.w * l.rate, 0);
    const tr = (l) => el('tr', null,
      el('td', null, l.label), el('td', { class: 'wh wh-col', text: l.where }),
      el('td', { class: 'num', text: '×' + nf2.format(l.w) }),
      el('td', { class: 'num ' + (l.rate >= 0 && !l.gas ? 'gain' : 'cost'), text: l.gas ? small(l.rate, pct, '%') : pct(l.rate) }),
      el('td', { class: 'num ' + (l.w * l.rate >= 0 && !l.gas ? 'gain' : 'cost'), text: l.gas ? small(l.rate, pts, ' pt') : pts(l.w * l.rate) }),
      el('td', { class: 'src-col' }, el('span', { class: 'src' + (l.live ? ' live' : ''), text: l.src })));
    return el('table', { class: 'st-legs' },
      el('thead', null, el('tr', null, el('th', { text: 'Leg' }), el('th', { class: 'wh-col', text: 'Where' }), el('th', { class: 'num', text: 'Size' }),
        el('th', { class: 'num', text: 'Rate' }), el('th', { class: 'num', text: 'Adds' }), el('th', { class: 'src-col', text: 'Source' }))),
      el('tbody', null, r.legs.map(tr), el('tr', { class: 'tot' }, el('td', { text: 'Net, per $1 of your capital' }), el('td', { class: 'wh-col' }), el('td'), el('td'),
        el('td', { class: 'num ' + (net >= 0 ? 'gain' : 'cost'), text: pct(net) }), el('td', { class: 'src-col' }))));
  }

  // ---------- update ----------
  const results = {}, shown = {};
  function pickShown() {
    let bench = 0;
    try { bench = netOf(STRATS[0].compute(REF, 0, {})); } catch (err) { console.error('benchmark failed:', err); }
    STRATS.forEach((s) => {
      try { shown[s.id] = verdict(s, bench); } catch (err) { console.error('strategy ' + s.id + ' not judged:', err); shown[s.id] = { show: false, why: 'error' }; }
      ui[s.id].card.hidden = !shown[s.id].show;
    });
    window.StrategiesApi = { shown, bench, live }; // every candidate's verdict, for the console and the page check
  }
  function update() {
    pickShown();
    const E = state.amount;
    presetBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(presets[i] === E)));
    STRATS.filter((s) => shown[s.id].show).forEach((s) => {
      syncControls(s);
      const ltv = (state.ltv[s.id] || 0) / 100, u = ui[s.id];
      let r;
      try { r = s.compute(E, ltv, state.ch[s.id]); } catch (err) { console.error('strategy ' + s.id + ' failed:', err); r = { ok: false, why: 'Could not compute this strategy.', legs: [], nodes: [] }; }
      r.net = r.legs.reduce((a, l) => a + l.w * l.rate, 0);
      results[s.id] = r;
      // moves since the page opened, for the same settings
      const key = s.id + '|' + E + '|' + ltv + '|' + JSON.stringify(state.ch[s.id]);
      if (state.first[key] == null && r.legs.length) state.first[key] = { net: r.net, at: nowS(), live: !!live.snap, pick: r.pickKey };
      const prev = u.lastNet;
      u.lastNet = r.net;
      const big = el('div', { class: 'big', text: r.ok ? pct(r.net) : 'Not feasible' });
      if (r.ok && prev != null && Math.abs(r.net - prev) > 1e-6) { big.classList.add(r.net > prev ? 'up' : 'down'); setTimeout(() => big.classList.remove('up', 'down'), 1600); }
      const f0 = state.first[key], mv = f0 && r.ok && f0.pick === r.pickKey ? r.net - f0.net : null; // same route only
      // an automatic pick that switches (another venue or market became the best) stays flagged for 15 minutes
      const lp = state.lastPick[s.id];
      if (lp && lp.live && r.pickKey && lp.key !== r.pickKey && r.auto && lp.key.split('|').length === r.pickKey.split('|').length) state.change[s.id] = { from: lp.label, at: nowS() };
      if (r.pickKey) state.lastPick[s.id] = { key: r.pickKey, label: r.pick, live: !!live.snap }; // picks made before any live reading don't count
      const chg = state.change[s.id];
      const pickChanged = chg && r.auto && nowS() - chg.at < 900 ? chg.from + ', ' + new Date(chg.at * 1000).toISOString().slice(11, 16) + ' UTC' : null;
      u.result.className = 'st-result' + (r.ok ? '' : ' off');
      u.result.replaceChildren(big,
        el('div', { class: 'sub', text: r.ok ? 'per year on your ' + s.base + ' · ≈ ' + money(r.net * E) + ' on ' + money(E) : '' }),
        r.ok && mv != null && Math.abs(mv) >= 0.00005 ? el('div', { class: 'mv', text: pts(mv) + (f0.live ? ' since ' + new Date(f0.at * 1000).toISOString().slice(11, 16) + ' UTC' : ' vs the rates of the last refresh') }) : '',
        pickChanged ? el('div', { class: 'mv', text: 'New best pick (was ' + pickChanged + ')' }) : '');
      u.route = r; paintFlow(u);
      u.why.hidden = r.ok; u.why.textContent = r.ok ? '' : r.why;
      u.legs.replaceChildren(r.legs.length ? legsTable(r) : '');
      u.notes.replaceChildren(...[r.liq ? '<b>Liquidation:</b> ' + esc(r.liq) : null].concat(r.notes || []).filter(Boolean).map((h) => el('li', { html: h })));
    });
    drawBoard();
  }

  function drawBoard() {
    // lowest risk first; at equal risk, the highest net APR first
    const order = STRATS.filter((s) => shown[s.id].show).sort((a, b) => {
      if (a.risk !== b.risk) return a.risk - b.risk;
      const x = results[a.id], y = results[b.id];
      return (y.ok ? y.net : -1) - (x.ok ? x.net : -1);
    });
    board.replaceChildren(...order.map((s) => {
      const r = results[s.id];
      const b = el('button', { type: 'button', class: 'st-rank' + (r.ok ? '' : ' off') },
        el('span', { class: 'hd' }, el('span', { class: 'nm', text: s.name }), riskPill(s)),
        el('span', { class: 'apr', text: r.ok ? pct(r.net) : 'Not feasible' }),
        el('span', { class: 'via', text: r.ok ? 'from ' + s.base + (r.pick ? ' · ' + r.pick : '') : (r.whyShort || (r.why || '').split(/[;:.]/)[0]) }));
      b.addEventListener('click', () => ui[s.id].card.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return b;
    }));
    // the cards follow the same order, but never move while the reader is using a control inside one
    const want = order.map((s) => ui[s.id].card), now = [...cards.children].filter((c) => want.includes(c));
    if (want.some((c, i) => c !== now[i]) && !cards.contains(document.activeElement) && !cards.querySelector(':active')) cards.append(...want);
  }

  // ---------- live status ----------
  const liveEl = $('stLive');
  function drawLive() {
    if (!liveEl) return;
    const s = live.snap;
    if (!s) { liveEl.dataset.mode = 'connecting'; liveEl.replaceChildren(el('span', { class: 'live-dot' }), 'Rates of the refresh of ' + fmtDateShort(V.snapTs) + ', waiting for live readings'); return; }
    const age = nowS() - s.fetchedAt, fresh = age < 600;
    liveEl.dataset.mode = fresh ? 'live' : 'snapshot';
    const ago = age < 60 ? Math.round(age) + ' s ago' : age < 3600 ? Math.floor(age / 60) + ' min ago' : Math.floor(age / 3600) + ' h ago';
    drawAuto();
    liveEl.replaceChildren(el('span', { class: 'live-dot' }), (fresh ? 'Live' : 'Snapshot') + ' · block ' + nf0.format(s.block) + ' · read ' + ago);
  }
  setInterval(drawLive, 5000);
  function drawAuto() {
    const a = $('stAuto'), n = STRATS.filter((s) => shown[s.id] && shown[s.id].show).length;
    if (!a) return;
    const at = live.strat ? new Date(live.strat.fetchedAt * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null;
    a.textContent = STRATS.length + ' strategies checked' + (at ? ', rates of ' + at : '') + ': ' + n + ' shown, lowest risk first, then by net APR. One appears when it pays at least 1 point more than Straight deposit on $10k, and leaves when it stops working or stops paying.';
  }

  // Rates on the four chains: every 5 minutes, straight from public RPCs, once the live card has shown the chain is reachable
  let polling = null;
  function takeStrat(r) {
    if (!r || nowS() - r.fetchedAt > STALE.live) return;
    // a chain that failed this time keeps its previous reading, as long as that one is recent
    const old = live.strat;
    if (old && r.errors && r.errors.length && nowS() - old.fetchedAt < 3600) {
      r = Object.assign({}, r, { cdp: r.cdp || old.cdp }); ['prices', 'gas', 'forks', 'vault', 'borrow'].forEach((k) => { r[k] = Object.assign({}, old[k], r[k]); });
    }
    live.strat = r;
    V.setStrat(r);
  }
  async function poll() {
    let wait = 300000;
    if (!document.hidden || !live.strat) {
      try {
        const r = await LiveCore.readStrategies(BASE);
        if (r.errors.length) wait = 45000; // a source missing: ask again soon
        takeStrat(r); update(); drawLive();
      } catch (err) { wait = 45000; console.warn('strategy rates:', err.message); }
    }
    polling = setTimeout(poll, wait);
  }

  window.addEventListener('pil-live', (ev) => {
    const s = ev.detail && ev.detail.snap;
    if (!s) return;
    live.snap = s;
    if (s.branches) live.branches = s.branches;
    if (s.source === 'snapshot') takeStrat(s.strategies);
    else if (!polling && typeof LiveCore !== 'undefined' && LiveCore.readStrategies) { polling = true; poll(); }
    drawLive();
    update(); // VenuesApi has already taken this reading (its listener runs first)
  });

  const foot = $('stFoot');
  if (foot) foot.innerHTML = 'Rates are past yield measured a moment ago, not a promise: APR now moves with each day\'s fees and each epoch\'s PIL, and a borrow rate can change at any time. ' +
    'Swap costs are estimates; gas is one way in and one way out at the current gas price; liquidation gains of the Stability Pools are left out. Not financial advice. How each figure is read: Methodology, Part 3.';
  update();
  drawLive();
  drawAuto();
})(); } catch (err) { console.error('renderStrategies failed:', err); }
