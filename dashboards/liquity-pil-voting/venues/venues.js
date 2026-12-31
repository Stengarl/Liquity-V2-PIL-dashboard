// ---------- BOLD venues page (2026-12-10): one venue type at a time, over any date range ----------
// Chain names as shown: some fetchers store "ethereum", others "Ethereum" (2026-12-17)
function chainLabel(c) { return String(c || '').replace(/^./, (x) => x.toUpperCase()); }
// DAILY_DATA (fetch-daily.js) holds one value per venue per UTC day, measured exactly like the epoch rows (7 days =
// 1 epoch). The type picker (DEX pools / lending markets / vaults / Stability Pools) and the date range scope both the
// chart and the table below them. The days after the refresh come from the live card (renderLive, 'pil-live' event):
// TVL now for the venues it reads, volume and LP fees per day for the swap venues; PIL and other incentives of those
// days are the refresh's own per-day figures for the same epoch.
try { (function renderVenues() {
  const D = typeof DAILY_DATA !== 'undefined' ? DAILY_DATA : null;
  const DAY = 86400, START = D ? D.start : 1746662400;
  const dayStart = (d) => START + (d - 1) * DAY;
  const dayOf = (ts) => Math.floor((ts - START) / DAY) + 1;
  const epochOfDay = (d) => Math.floor((d - 1) / 7) + 1;
  const isoDay = (d) => new Date(dayStart(d) * 1000).toISOString().slice(0, 10);
  const fmtDay = (d) => fmtDate(dayStart(d) + 43200);
  const SNAP_TS = D ? Math.floor(Date.parse(D.snapshotAt) / 1000) : 0;
  const byId = {};
  POOLS_DATA.pools.forEach((p) => { byId[p.id] = p; });
  if ($('poolsCount')) $('poolsCount').textContent = POOLS_DATA.pools.length;

  // ---------- live overlay (filled by the live card) ----------
  // live.tvl[id] = TVL at live.ts, live.bold[id] = BOLD in the pool at live.ts; live.days[id][day] = [volume, lpFees, all swap fees] for the swap venues, read from the logs
  // since live.since; live.past[day] = { tvl, bold } at the end of each full day since the refresh (2026-12-31).
  const live = { ts: null, tvl: {}, bold: {}, days: {}, past: {}, since: null, toTs: {}, borrow: {}, strat: null };
  let liveTimer = null;
  const series = (id, k) => (D && D.pools[id] ? D.pools[id][k] : null);
  function raw(id, k, d) {
    const s = D && D.pools[id];
    if (!s || !s[k]) return null;
    const i = d - s.d0;
    return i >= 0 && i < s[k].length ? s[k][i] : null;
  }
  const lastRawDay = (id) => { const s = D && D.pools[id]; if (!s) return null; const a = s.tvl || s.vol || s.fees; return a ? s.d0 + a.length - 1 : null; };
  // Flows are known up to this time: the refresh snapshot, or the live log scan for the swap venues.
  const flowEnd = (id) => Math.max(SNAP_TS, live.toTs[id] || 0);
  function frac(id, d) { // part of day d whose flows are known
    const e = flowEnd(id), a = dayStart(d);
    return Math.max(0, Math.min(1, (e - a) / DAY));
  }
  // The refresh's per-day amount of a flat-rate flow (PIL, other incentives) for a live day: a full day of the same epoch,
  // else the refresh's own day scaled to 24 h (a refresh taken on the first day of an epoch). Null in a later epoch.
  function flatDay(id, k, d) {
    const snapDay = dayOf(SNAP_TS), ep = epochOfDay(d);
    for (let x = snapDay - 1; x >= 1 && epochOfDay(x) === ep; x--) { const v = raw(id, k, x); if (v != null) return v; }
    if (epochOfDay(snapDay) === ep) { const v = raw(id, k, snapDay), f = (SNAP_TS - dayStart(snapDay)) / DAY; if (v != null && f > 0.01) return v / f; }
    return null;
  }
  // The live log reading of one day; a day read without any swap is a zero, not a hole.
  function liveDay(id, d) {
    const days = live.days[id];
    if (!days) return null;
    return days[d] || (live.since && dayStart(d) >= live.since && dayStart(d) < live.toTs[id] ? [0, 0, 0] : null);
  }
  function get(id, k, d) {
    const snapDay = dayOf(SNAP_TS), ld = liveDay(id, d), past = d >= snapDay ? live.past[d] : null;
    if (k === 'tvl') {
      if (live.ts && d === dayOf(live.ts) && live.tvl[id] != null) return live.tvl[id];
      if (past && past.tvl && past.tvl[id] != null) return past.tvl[id];
      return d <= snapDay ? raw(id, k, d) : null;
    }
    if (k === 'bold' && live.ts && d === dayOf(live.ts) && live.bold[id] != null) return live.bold[id];
    if (k === 'bold' && past && past.bold && past.bold[id] != null) return past.bold[id];
    if (ld && d >= snapDay) {
      if (k === 'vol') return ld[0];
      if (k === 'fees') return ld[1];
      if (k === 'pil' || k === 'oth') { const f = flatDay(id, k, d); return f == null ? (d === snapDay ? raw(id, k, d) : null) : f * frac(id, d); }
      if (k === 'swap' && series(id, 'swap') && ld[2] != null) return ld[2];
      if (k === 'stk') return raw(id, k, snapDay);
    }
    return d <= snapDay ? raw(id, k, d) : null;
  }
  const firstDay = (id) => (D && D.pools[id] ? D.pools[id].d0 : null);
  const lastDay = (id) => {
    let d = lastRawDay(id);
    if (d == null) return null;
    if (live.tvl[id] != null && live.ts) d = Math.max(d, dayOf(live.ts));
    if (live.days[id]) d = Math.max(d, ...Object.keys(live.days[id]).map(Number));
    return d;
  };

  // ---------- one venue over [a, b] ----------
  const isSp = (p) => poolCategory(p) === 'sp';
  function agg(p, a, b) {
    const id = p.id, f0 = firstDay(id), l0 = lastDay(id);
    const snapDay = dayOf(SNAP_TS);
    const o = { days: 0, incDays: 0, tvlSum: 0, tvlW: 0, stkSum: 0, debtSum: 0, debtW: 0, rateSum: 0, rateW: 0, tvlEnd: null, debtEnd: null, boldEnd: null,
      vol: 0, fees: 0, liq: 0, pil: 0, oth: 0, pilB: 0, incB: 0, swap: 0, any: false, feesKnown: false };
    if (f0 == null) return o;
    for (let d = Math.max(a, f0); d <= Math.min(b, l0); d++) {
      const tvl = get(id, 'tvl', d);
      if (tvl != null) o.tvlEnd = tvl;
      const bold = get(id, 'bold', d);
      if (bold != null) o.boldEnd = bold;
      const debt = get(id, 'debt', d);
      if (debt != null) o.debtEnd = debt;
      const f = frac(id, d);
      if (f <= 0) continue;
      const vals = {};
      ['vol', 'fees', 'liq', 'pil', 'oth', 'pilB', 'incB', 'swap'].forEach((k) => { vals[k] = get(id, k, d); });
      if (tvl == null && vals.fees == null && vals.vol == null) continue;
      o.any = true; o.days += f;
      // a live day in an epoch the refresh did not reach: its PIL and incentives are unknown, not zero
      if (d <= snapDay || vals.pil != null || vals.oth != null) o.incDays += f;
      Object.keys(vals).forEach((k) => { if (vals[k] != null) o[k] += vals[k]; });
      if (vals.fees != null) o.feesKnown = true;
      if (tvl != null) {
        o.tvlSum += tvl * f; o.tvlW += f;
        const stk = get(id, 'stk', d);
        if (stk != null) o.stkSum += tvl * stk / 100 * f;
      }
      if (debt != null) { o.debtSum += debt * f; o.debtW += f; }
      const rate = get(id, 'rate', d);
      if (rate != null) { const w = (debt != null && debt > 0 ? debt : 1) * f; o.rateSum += rate * w; o.rateW += w; }
    }
    o.avgTvl = o.tvlW > 0 ? o.tvlSum / o.tvlW : null;
    o.avgDebt = o.debtW > 0 ? o.debtSum / o.debtW : null;
    o.avgRate = o.rateW > 0 ? o.rateSum / o.rateW : null;
    o.lender = o.fees + o.pil + o.oth;
    o.total = isSp(p) ? o.fees + o.liq : o.lender + o.pilB + o.incB;
    const ann = o.days > 0 ? 365 / o.days : null, incScale = o.incDays > 0 ? o.days / o.incDays : 1;
    o.lenderRun = o.fees + (o.pil + o.oth) * incScale; // lender revenue at the pace of the days whose incentives are known
    o.apr = ann && o.avgTvl > 0 && o.feesKnown ? (isSp(p) ? o.fees : o.lenderRun) * ann / o.avgTvl : null;
    if (series(id, 'stk') && ann && o.avgTvl > 0) { // Aero: an LP stakes (xAERO) or not (swap fees), never both
      const stakedAvg = o.tvlW > 0 ? o.stkSum / o.tvlW : 0;
      o.aprUnstaked = o.swap * ann / o.avgTvl;
      o.aprStaked = stakedAvg > 0 ? o.oth * incScale * ann / stakedAvg : null;
      o.aprPoolWide = o.apr;
      const best = [o.aprStaked, o.aprUnstaked].filter((x) => x != null);
      if (best.length) { o.apr = Math.max(...best); o.aprMode = o.apr === o.aprUnstaked ? 'unstaked' : 'staked'; }
    }
    o.volTvl = o.avgTvl > 0 && series(id, 'vol') ? o.vol / o.avgTvl : null;
    o.revPerPil = o.pil > 0 ? o.total / o.pil : null;
    o.backApr = ann && o.avgDebt > 0 ? (o.pilB + o.incB) * ann / o.avgDebt : 0;
    o.borrowApr = o.avgRate != null ? o.avgRate - o.backApr : null;
    return o;
  }

  // ---------- APR now (2026-12-12): today's rate, whatever the chart range ----------
  // Revenue of the last 24 h over TVL now, annualized. Fees (LP fees, lender revenues, SP interest): the 24 h to the
  // latest live log reading for the swap venues, else the last full UTC day before the refresh (the refresh day itself
  // is cut part-way). PIL and other incentives are paid at a flat rate per epoch: the current epoch's amount per day.
  // Vaults (2026-12-16): their share price moves in steps, so one day annualized means nothing; their depositor APR now
  // is the last 7 days (agg over lastFlowDay-6 .. lastFlowDay), over TVL now. The BOLD Strategies tab reads these same figures.
  // Last day whose flows are known, at least in part: the refresh's, or the live log scan's. Live TVL alone goes further,
  // and windows counted back from it emptied themselves a week after a refresh (2026-12-31).
  const lastFlowDay = (id) => { const l = lastDay(id); return l == null ? null : Math.min(l, dayOf(flowEnd(id) - 1)); };
  function vaultNow(p) {
    const l = lastFlowDay(p.id);
    if (l == null) return null;
    const o = agg(p, l - 6, l);
    if (o.apr == null || !(o.avgTvl > 0)) return null;
    // ysyBOLD (2026-12-24): the same 7 days read live from its share price, so the figure does not wait for a refresh
    const lv = live.strat && live.strat.vault && live.strat.vault[p.id];
    const tvl = live.ts && live.tvl[p.id] != null ? live.tvl[p.id] : o.tvlEnd;
    const ann = o.days > 0 ? 365 / o.days / o.avgTvl : 0;
    if (lv && lv.apr != null) {
      const at = live.strat.fetchedAt, extra = (o.pil + o.oth) * ann;
      return { vault: true, apr: lv.apr + extra, tvl, avgTvl: o.avgTvl, days: lv.days, a: dayOf(at) - 7, b: dayOf(at), live: true, basis: 'last 7 days, live',
        fee: lv.apr, pil: o.pil * ann, oth: o.oth * ann };
    }
    return { vault: true, apr: o.apr, tvl, avgTvl: o.avgTvl, days: o.days, a: l - 6, b: l, live: false, basis: 'last 7 days',
      fee: o.fees * ann, pil: o.pil * ann, oth: o.oth * ann };
  }
  function aprNow(p) {
    if (poolCategory(p) === 'vault') return vaultNow(p);
    const id = p.id, snapDay = dayOf(SNAP_TS), sp = isSp(p);
    const liveEnd = live.toTs[id] > SNAP_TS ? live.toTs[id] : null;
    let dEnd, from, to, flow;
    if (liveEnd) {
      dEnd = dayOf(liveEnd - 1);
      const f = frac(id, dEnd);
      flow = (k) => { const a = get(id, k, dEnd), b = get(id, k, dEnd - 1); return a == null && b == null ? null : (a || 0) + (b || 0) * (1 - f); };
      from = liveEnd - DAY; to = liveEnd;
    } else {
      dEnd = snapDay - 1;
      flow = (k) => raw(id, k, dEnd);
      from = dayStart(dEnd); to = from + DAY;
    }
    const perDay = (k) => { const f = flatDay(id, k, dEnd); return f != null ? f : raw(id, k, snapDay - 1); };
    let tvl = live.ts && live.tvl[id] != null ? live.tvl[id] : null;
    for (let d = Math.min(lastRawDay(id) ?? -1, snapDay); tvl == null && d >= snapDay - 7 && d >= 0; d--) tvl = raw(id, 'tvl', d);
    const fees = flow('fees');
    if (!(tvl > 0) || fees == null) return null;
    const ann = 365 / tvl;
    const o = { tvl, from, to, live: !!liveEnd, basis: liveEnd ? 'last 24 h, live' : 'last full day', fee: fees * ann, pil: sp ? 0 : (perDay('pil') || 0) * ann, oth: sp ? 0 : (perDay('oth') || 0) * ann };
    o.apr = o.fee + o.pil + o.oth;
    if (series(id, 'stk')) { // Aero: an LP stakes (xAERO) or not (swap fees), never both - as in the range APR
      const stk = (get(id, 'stk', dEnd) ?? raw(id, 'stk', snapDay - 1)) || 0;
      let swap = flow('swap');
      if (swap == null) { swap = raw(id, 'swap', snapDay - 1); o.swapDay = snapDay - 1; } // the live card has no staked/unstaked split
      o.unstaked = swap != null ? swap * ann : null;
      o.staked = stk > 0 ? (perDay('oth') || 0) * ann / (stk / 100) : null;
      const best = [o.staked, o.unstaked].filter((x) => x != null);
      if (best.length) { o.apr = Math.max(...best); o.mode = o.apr === o.unstaked ? 'unstaked' : 'staked'; }
    }
    return o;
  }

  // ---------- Borrow APR now (2026-12-16), lending markets ----------
  // The rate borrowers pay now: live where the live card reads it (Flexmeow's debt-weighted average, snap.borrow), else
  // the refresh's last daily rate (FiRM's DBR price, ...), minus what borrowers got back in PIL or incentives on the last
  // full day only (an incentive that just ended, like FiRM's Merkl rebate on 12-12, must not linger in a 7-day average).
  function lastDaily(id, k) {
    const l = lastRawDay(id);
    for (let d = l; d != null && d > l - 14; d--) { const v = raw(id, k, d); if (v != null) return v; }
    return null;
  }
  function borrowNow(p) {
    if (!p) return null;
    const lv = Object.assign({}, live.borrow[p.id], live.strat && live.strat.borrow && live.strat.borrow[p.id]), hasLive = lv.rate != null;
    const rate = hasLive ? lv.rate : lastDaily(p.id, 'rate');
    if (rate == null) return null;
    const l = lastFlowDay(p.id);
    const back = l != null ? (agg(p, l - 1, l - 1).backApr || 0) : 0;
    return { rate, eff: rate - back, back, backDay: l != null ? l - 1 : null, live: hasLive,
      debt: lv.debt != null ? lv.debt : lastDaily(p.id, 'debt'), avail: lv.available != null ? lv.available : null, paused: !!lv.paused };
  }
  // The rates readStrategies() reads (ysyBOLD's 7 days, FiRM's DBR price and debt): from the Strategies tab's own poll on
  // GitHub Pages, from live.json in the claude.ai artifact. A reading older than 3 days is dropped, the refresh's rows count again.
  function setStrat(r) {
    live.strat = r && Date.now() / 1000 - r.fetchedAt < 3 * DAY ? r : null;
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { if (detailHost.hidden) RangeBar.refresh('venues'); }, 300);
  }
  // Has this venue just emptied? Its TVL (or its borrowers' debt) now against the highest of its last 14 days: a fall of
  // more than half on a lending market, a vault or a Stability Pool, 80 % on a DEX pool, whose liquidity comes and goes.
  // Flexmeow's ysyBOLD market lost all its debt in one redemption on 2026-12-17: this is what catches the next one.
  function emptied(id) {
    const p = byId[id], keep = p && poolCategory(p) === 'dex' ? 0.2 : 0.5, l = lastRawDay(id);
    const lv = { tvl: live.tvl[id], debt: ((live.strat && live.strat.borrow && live.strat.borrow[id]) || live.borrow[id] || {}).debt };
    for (const k of ['tvl', 'debt']) {
      const past = [];
      for (let d = l - 14; l != null && d <= l; d++) { const v = raw(id, k, d); if (v != null) past.push(v); }
      const cur = lv[k] != null ? lv[k] : past[past.length - 1], top = Math.max(0, ...past);
      if (top > 0 && cur < top * keep) return { what: k, from: top, to: cur };
    }
    return null;
  }

  // ---------- metrics: table columns and chart choices, per venue type ----------
  // kind: 'stock' (value at the end of each bar), 'flow' (sum over each bar), 'rate' (whole type, one line).
  const M = {
    tvl: { label: 'TVL', short: 'TVL', kind: 'stock', fmt: money, v: (o) => o.tvlEnd, k: 'tvl' },
    bold: { label: 'BOLD amount', short: 'BOLD amount', kind: 'stock', fmt: fmtInt, v: (o) => o.boldEnd, k: 'bold' },
    debt: { label: 'Borrowed', short: 'Borrowed', kind: 'stock', fmt: money, v: (o) => o.debtEnd, k: 'debt' },
    vol: { label: 'Volume', short: 'Volume', kind: 'flow', fmt: money, v: (o) => (o.any ? o.vol : null) },
    volTvl: { label: 'Vol/TVL (volume over the average TVL)', short: 'Vol/TVL', kind: 'none', fmt: (v) => nf2.format(v) + '×', v: (o) => o.volTvl },
    fees: { label: 'LP fees', short: 'LP fees', kind: 'flow', fmt: money, v: (o) => (o.feesKnown ? o.fees : null) },
    liq: { label: 'Liquidation revenues', short: 'Liquidation rev.', kind: 'flow', fmt: money, v: (o) => (o.any ? o.liq : null) },
    pil: { label: 'PIL', short: 'PIL', kind: 'flow', fmt: money, v: (o) => (o.any ? o.pil : null) },
    oth: { label: 'Other incentives', short: 'Other inc.', kind: 'flow', fmt: money, v: (o) => (o.any ? o.oth : null) },
    pilB: { label: 'PIL for borrowers', short: 'PIL borrowers', kind: 'flow', fmt: money, v: (o) => (o.any ? o.pilB : null) },
    incB: { label: 'Incentives for borrowers', short: 'Inc. borrowers', kind: 'flow', fmt: money, v: (o) => (o.any ? o.incB : null) },
    total: { label: 'Total revenue', short: 'Total rev.', kind: 'flow', fmt: money, v: (o) => (o.feesKnown ? o.total : null) },
    revPerPil: { label: 'Revenue / $1 PIL', short: 'Rev/$1 PIL', kind: 'none', fmt: (v) => nf1.format(v) + 'x', v: (o) => o.revPerPil },
    apr: { label: 'APR', short: 'APR', kind: 'rate', fmt: (v) => fmtPctD(v, 1), v: (o) => o.apr },
    now: { label: 'APR now (last 24 h of fees + this epoch\'s PIL and incentives, over TVL now; ignores the chart range)', short: 'APR now', kind: 'none', fmt: (v) => fmtPctD(v, 1), v: (o) => (o.now ? o.now.apr : null) },
    borrowApr: { label: 'Borrow APR (rate minus borrower PIL and incentives)', short: 'Borrow APR', kind: 'rate', fmt: (v) => fmtPctD(v, 2), v: (o) => o.borrowApr, heat: true },
    bnow: { label: 'Borrow APR now (rate borrowers pay now, live where read, minus the last full day\'s borrower PIL and incentives; ignores the chart range)', short: 'Borrow APR now', kind: 'none', fmt: (v) => fmtPctD(v, 2), v: (o) => (o.bnow ? o.bnow.eff : null), heat: true },
  };
  const metric = (key, over) => Object.assign({ key }, M[key], over || {});
  const CATS = {
    dex: { cols: ['tvl', 'bold', 'vol', 'volTvl', 'fees', 'pil', 'oth', 'total', 'revPerPil', 'apr', 'now'].map((k) => metric(k)), chartDefault: 'vol' },
    // no PIL columns (2026-12-16, user): no lending market gets PIL; total revenue still counts it if one ever does
    lending: { cols: [metric('tvl'), metric('debt'), metric('fees', { label: 'Lender revenues', short: 'Lender rev.' }),
      metric('oth', { label: 'Incentives for lenders', short: 'Inc. lenders' }), metric('incB'), metric('total'), metric('revPerPil'),
      metric('apr', { label: 'Lender APR', short: 'Lender APR' }),
      metric('now', { label: 'Lender APR now (last 24 h of lender revenues + this epoch\'s PIL and incentives, over TVL now; ignores the chart range)', short: 'Lender APR now' }), metric('borrowApr'), metric('bnow')], chartDefault: 'tvl' },
    vault: { cols: [metric('tvl'), metric('fees', { label: 'Depositor revenues', short: 'Depositor rev.' }), metric('pil', { label: 'PIL for depositors', short: 'PIL depositors' }),
      metric('oth', { label: 'Incentives for depositors', short: 'Inc. depositors' }), metric('total'), metric('revPerPil'), metric('apr', { label: 'Depositor APR', short: 'Depositor APR' }),
      metric('now', { label: 'Depositor APR now (last 7 days of depositor revenues, PIL and incentives over their average TVL: a vault\'s share price moves in steps; ignores the chart range)', short: 'Depositor APR now' })], chartDefault: 'tvl' },
    sp: { cols: [metric('tvl'), metric('fees', { label: 'Interest revenues (borrower interest)', short: 'Interest rev.' }), metric('liq'),
      metric('total'), metric('apr', { label: 'APR (interest only)', short: 'APR' }),
      metric('now', { label: 'APR now (last 24 h of interest over TVL now, liquidations left out; ignores the chart range)' })], chartDefault: 'tvl' },
  };

  // ---------- state ----------
  const cats = POOL_CATEGORIES.filter((c) => POOLS_DATA.pools.some((p) => poolCategory(p) === c.key));
  const state = { cat: cats.length ? cats[0].key : 'dex', a: null, b: null, unit: 'auto', metric: {} };
  const venuesOf = (cat) => POOLS_DATA.pools.filter((p) => poolCategory(p) === cat && D && D.pools[p.id])
    .sort((x, y) => (POOL_TVL_RANK[x.id] ?? 99) - (POOL_TVL_RANK[y.id] ?? 99));
  // Colors per type, by TVL rank (fixed, whatever the range): 7 named hues, the rest share "Other".
  const slot = {};
  cats.forEach((c) => venuesOf(c.key).forEach((p, i) => { slot[p.id] = i < 7 ? i + 1 : 0; }));
  const colorOf = (p) => colorVar(slot[p.id] ?? 0);
  const allLast = () => Math.max(...POOLS_DATA.pools.map((p) => lastDay(p.id) ?? -Infinity));
  const allFirst = () => Math.min(...POOLS_DATA.pools.map((p) => firstDay(p.id) ?? Infinity));
  // Ticked rows are charted (2026-12-13): every venue starts ticked; unticking a row (or its legend entry) takes it off the chart.
  const ticked = new Set((POOLS_DATA.pools).map((p) => p.id));

  // ---------- filters ----------
  const catHost = $('venueCatPick');
  if (!D) {
    $('venueChart').replaceChildren(el('p', { class: 'vr-empty', text: 'No daily data in this copy: run node fetch-daily.js, then splice-live-data.js.' }));
    return;
  }
  const catBtns = cats.map((c) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(c.key === state.cat) }, el('span', { text: c.title }), el('span', { class: 'cnt', text: String(venuesOf(c.key).length) }));
    b.addEventListener('click', () => { state.cat = c.key; catBtns.forEach((x, i) => x.setAttribute('aria-pressed', String(cats[i].key === c.key))); update(); });
    return b;
  });
  catHost.replaceChildren(el('div', { class: 'vr-cats', role: 'group', 'aria-label': 'Venue type' }, catBtns));

  // ---------- chart ----------
  const card = chartCard({ level: 'h3', title: '', subtitle: '',
    info: 'Each bar is one UTC day (or one Liquity epoch, Thursday to Thursday, for ranges over 3 months). TVL, BOLD amount and Borrowed: value at the end of the bar. Volume, fees, PIL, incentives and revenues: summed over the bar. APR: the whole type\'s revenue over its average TVL, annualized. Days after the last refresh are read live from the chain where the live card can (TVL, swap volume and LP fees).' });
  $('venueChart').replaceChildren(card.root);
  const metricSel = el('select', { 'aria-label': 'Metric to chart' });
  metricSel.addEventListener('change', () => { state.metric[state.cat] = metricSel.value; drawChart(); });
  const unitSeg = el('span');
  card.toolbar.append(el('span', { class: 'pill' }, metricSel, el('span', { html: ICON.chevron, 'aria-hidden': 'true', style: 'display:contents' })), unitSeg);
  const resp = responsive(card.plot);

  function buckets(a, b, unit) {
    const out = [];
    if (unit === 'day') { for (let d = a; d <= b; d++) out.push({ a: d, b: d, key: d, startsAt: dayStart(d), label: fmtDay(d) }); return out; }
    for (let d = a; d <= b;) {
      const e = epochOfDay(d), end = Math.min(b, e * 7);
      out.push({ a: d, b: end, key: 'e' + e, epoch: e, startsAt: dayStart(d),
        label: 'Epoch ' + e + ' · ' + fmtDay(d) + (end > d ? ' → ' + fmtDay(end) : '') + (end - d + 1 < 7 ? ' (' + (end - d + 1) + ' of 7 days in range)' : '') });
      d = end + 1;
    }
    return out;
  }
  const unitFor = () => (state.unit !== 'auto' ? state.unit : state.b - state.a + 1 > 92 ? 'epoch' : 'day');

  function chartModel() {
    const cfg = CATS[state.cat], venuesAll = venuesOf(state.cat), venues = venuesAll.filter((p) => ticked.has(p.id));
    const chartable = cfg.cols.filter((m) => m.kind !== 'none');
    const key = state.metric[state.cat] && chartable.some((m) => m.key === state.metric[state.cat]) ? state.metric[state.cat] : cfg.chartDefault;
    const m = chartable.find((x) => x.key === key);
    const unit = unitFor(), bks = buckets(state.a, state.b, unit);
    const per = bks.map((bk) => { const r = {}; venues.forEach((p) => { r[p.id] = agg(p, bk.a, bk.b); }); return r; });
    let ser;
    if (m.kind === 'rate') {
      // the whole type: revenue x 365 / (average TVL x days), summed over venues before dividing
      const value = (i) => {
        let num = 0, den = 0;
        venues.forEach((p) => {
          const o = per[i][p.id];
          if (!o.days) return;
          if (m.key === 'borrowApr') { if (o.avgRate != null && o.avgDebt > 0) { num += (o.avgRate * o.avgDebt * o.days / 365) - (o.pilB + o.incB); den += o.avgDebt * o.days / 365; } }
          else if (o.avgTvl > 0 && o.feesKnown) { num += isSp(p) ? o.fees : o.lenderRun; den += o.avgTvl * o.days / 365; }
        });
        return den > 0 ? num / den : null;
      };
      ser = [{ key: 'all', name: (POOL_CATEGORIES.find((c) => c.key === state.cat) || {}).title || 'All', color: 'var(--accent)', vals: bks.map((_, i) => value(i)) }];
    } else {
      const named = venues.filter((p) => slot[p.id] > 0), rest = venues.filter((p) => !slot[p.id]);
      ser = named.map((p) => ({ key: p.id, name: p.label, color: colorOf(p), vals: per.map((r) => m.v(r[p.id])) }));
      if (rest.length) ser.push({ key: 'other', name: 'Other (' + rest.length + ')', color: colorVar(0), members: rest.map((p) => p.label),
        vals: per.map((r) => { const xs = rest.map((p) => m.v(r[p.id])).filter((x) => x != null); return xs.length ? xs.reduce((s, x) => s + x, 0) : null; }) });
    }
    return { m, unit, bks, ser, chartable, key, venuesAll, venues };
  }

  function drawChart() {
    const model = chartModel(), { m, bks, ser } = model;
    metricSel.replaceChildren(...model.chartable.map((x) => el('option', { value: x.key, text: x.label, selected: x.key === model.key })));
    unitSeg.replaceChildren(segmented([{ key: 'auto', label: 'Auto', title: 'Days up to 3 months, epochs beyond' }, { key: 'day', label: 'Days' }, { key: 'epoch', label: 'Epochs' }],
      state.unit, (k) => { state.unit = k; drawChart(); }, 'Bar width'));
    const catTitle = (POOL_CATEGORIES.find((c) => c.key === state.cat) || {}).title;
    card.setTitle(catTitle + ': ' + m.label + (m.kind === 'rate' ? '' : ', by venue'));
    card.setSubtitle(fmtDay(state.a) + ' → ' + fmtDay(state.b) + ' · ' + (state.b - state.a + 1) + ' days · one ' + (model.unit === 'day' ? 'bar per day' : 'bar per epoch') +
      (m.kind === 'stock' ? ', value at the end of each bar' : m.kind === 'flow' ? ', summed over each bar' : m.key === 'borrowApr' ? ', every market of this type: debt-weighted borrow rate minus what borrowers get back' : ', every venue of this type: revenue over their average TVL, annualized'));
    const vis = () => ser;
    const isRate = m.kind === 'rate';
    const tot = (i) => vis().reduce((s, x) => s + (x.vals[i] || 0), 0);

    function draw(W) {
      const host = card.plot, H = host.clientHeight || 360, n = bks.length;
      if (!model.venues.length) { host.replaceChildren(el('p', { class: 'vr-empty', text: 'No venue ticked: tick rows in the table below to chart them.' })); return; }
      let lo = 0, hi;
      const vals = isRate ? ser[0].vals.filter((v) => v != null) : [];
      if (isRate) { lo = Math.min(0, ...vals); hi = Math.max(0.0001, ...vals); }
      else {
        hi = Math.max(0, ...bks.map((_, i) => vis().reduce((s, x) => s + Math.max(0, x.vals[i] || 0), 0)));
        lo = Math.min(0, ...bks.map((_, i) => vis().reduce((s, x) => s + Math.min(0, x.vals[i] || 0), 0)));
      }
      const nt = niceTicks(lo, hi || 1, 4), ticks = nt.ticks;
      const fmtTick = isRate ? (v) => fmtPctD(v, Math.abs(nt.hi - nt.lo) < 0.05 ? 1 : 0) : m.key === 'bold' ? (v) => compactNum(v) : axisFormatFor(m.fmt);
      const mL = Math.max(40, Math.max(...ticks.map((t) => fmtTick(t).length)) * 6.8 + 14), mR = 18, mT = 8, mB = 40;
      const plotW = W - mL - mR, plotH = H - mT - mB;
      const y = (v) => mT + plotH * (1 - (v - nt.lo) / (nt.hi - nt.lo));
      const slotW = plotW / n, bw = Math.max(1, Math.min(24, slotW - 2));
      let g = '';
      ticks.forEach((t) => {
        g += '<line class="' + (t === 0 ? 'axis-line' : 'grid-line') + '" x1="' + mL + '" x2="' + (W - mR) + '" y1="' + r1(y(t)) + '" y2="' + r1(y(t)) + '"/>' +
          '<text class="tick" x="' + (mL - 8) + '" y="' + r1(y(t) + 4) + '" text-anchor="end">' + esc(fmtTick(t)) + '</text>';
      });
      let marks = '';
      if (isRate) {
        let path = '', open = false;
        ser[0].vals.forEach((v, i) => {
          if (v == null) { open = false; return; }
          const cx = r1(mL + (i + 0.5) * slotW), cy = r1(y(v));
          path += (open ? 'L' : 'M') + cx + ',' + cy; open = true;
        });
        marks = '<path d="' + path + '" fill="none" stroke="' + ser[0].color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
        if (n <= 40) ser[0].vals.forEach((v, i) => { if (v != null) marks += '<circle cx="' + r1(mL + (i + 0.5) * slotW) + '" cy="' + r1(y(v)) + '" r="3" fill="' + ser[0].color + '" stroke="var(--surface)" stroke-width="2"/>'; });
      } else {
        bks.forEach((bk, i) => {
          const x = r1(mL + i * slotW + (slotW - bw) / 2);
          let up = 0, dn = 0;
          const segs = [];
          vis().forEach((s) => {
            const v = s.vals[i];
            if (!v) return;
            if (v > 0) { segs.push({ s, y0: y(up), y1: y(up + v), pos: true }); up += v; }
            else { segs.push({ s, y0: y(dn), y1: y(dn + v), pos: false }); dn += v; }
          });
          const posSegs = segs.filter((sg) => sg.pos);
          segs.forEach((sg) => {
            const top = Math.min(sg.y0, sg.y1), hs = Math.abs(sg.y0 - sg.y1);
            if (hs < 0.2) return;
            const isTop = sg.pos && sg === posSegs[posSegs.length - 1];
            const gap = !isTop && hs > 3 && bw > 3 ? 1 : 0; // 2px of surface between stacked segments
            const yy = r1(top + gap), hh = r1(Math.max(0.5, hs - 2 * gap)), rad = isTop ? Math.min(3, bw / 2, hh) : 0;
            marks += rad > 0
              ? '<path d="M' + x + ',' + r1(yy + hh) + 'V' + r1(yy + rad) + 'Q' + x + ',' + yy + ' ' + r1(x + rad) + ',' + yy + 'H' + r1(x + bw - rad) + 'Q' + r1(x + bw) + ',' + yy + ' ' + r1(x + bw) + ',' + r1(yy + rad) + 'V' + r1(yy + hh) + 'Z" fill="' + sg.s.color + '"/>'
              : '<rect x="' + x + '" y="' + yy + '" width="' + bw + '" height="' + hh + '" fill="' + sg.s.color + '"/>';
          });
        });
      }
      host.innerHTML = '<svg class="chart-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" tabindex="0" aria-label="' + esc(card.root.querySelector('.cc-title').textContent) + '. Use the arrow keys to read each bar.">' +
        g + '<rect class="hover-band" x="' + mL + '" y="' + mT + '" width="' + r1(slotW) + '" height="' + plotH + '"/>' + marks +
        xLabelsSvg(bks, mL, slotW, plotW, H - mB, true) +
        '<rect class="hit" x="' + mL + '" y="' + mT + '" width="' + plotW + '" height="' + plotH + '" fill="transparent"/></svg>';
      const svg = host.querySelector('svg'), band = svg.querySelector('.hover-band'), hit = svg.querySelector('.hit');
      const tt = makeTooltip(host);
      wireCursor({ svg, hit, mL, slot: slotW, n,
        show(i, px, py) {
          band.setAttribute('x', r1(mL + i * slotW)); band.style.opacity = 1;
          let rows;
          if (isRate) rows = [ttRow(ser[0].name, ser[0].vals[i] == null ? '—' : m.fmt(ser[0].vals[i]), ser[0].color)];
          else {
            rows = vis().map((s) => ({ s, v: s.vals[i] })).filter((o) => o.v != null && o.v !== 0).sort((p, q) => q.v - p.v).map((o) => ttRow(o.s.name, m.fmt(o.v), o.s.color));
            if (vis().length > 1) rows.push(el('div', { class: 'tt-sep' }), ttRow('Total', m.fmt(tot(i))));
          }
          const liveDay = bks[i].b > dayOf(SNAP_TS);
          if (liveDay) rows.push(el('div', { class: 'tt-sep' }), el('div', { class: 'tt-row' }, el('span', { class: 'tt-name', text: 'After the refresh of ' + fmtDate(SNAP_TS) + ': live readings where available' })));
          fillTooltip(tt, bks[i].label, rows);
          placeTooltip(tt, host, px, py);
        },
        hide() { band.style.opacity = 0; tt.classList.remove('show'); } });
    }
    card.tableProvider = () => ({
      head: [model.unit === 'day' ? 'Day' : 'Epoch'].concat(ser.map((s) => s.name), isRate || ser.length < 2 ? [] : ['Total']),
      rows: bks.map((bk, i) => [model.unit === 'day' ? isoDay(bk.a) : bk.label].concat(ser.map((s) => (s.vals[i] == null ? '—' : m.fmt(s.vals[i]))), isRate || ser.length < 2 ? [] : [m.fmt(ser.reduce((t, s) => t + (s.vals[i] || 0), 0))])).reverse(),
    });
    if (isRate) card.side.replaceChildren(el('p', { class: 'cc-foot', text: 'One line for the whole type. Per venue: the table below.' }));
    else {
      // legend = every venue of the type (ticked or not), clicking one ticks or unticks its table row
      const all = model.venuesAll, named = all.filter((p) => slot[p.id] > 0), rest = all.filter((p) => !slot[p.id]);
      const legend = named.map((p) => ({ key: p.id, name: p.label, color: colorOf(p) }));
      if (rest.length) legend.push({ key: 'other', name: 'Other (' + rest.length + ')', color: colorVar(0), members: rest.map((p) => p.label) });
      const retick = () => { drawChart(); if (table) table.render(); };
      const chartApi = {
        isHidden: (k) => (k === 'other' ? rest.every((p) => !ticked.has(p.id)) : !ticked.has(k)),
        toggle(k) {
          if (k === 'other') { const on = rest.some((p) => ticked.has(p.id)); rest.forEach((p) => (on ? ticked.delete(p.id) : ticked.add(p.id))); }
          else if (ticked.has(k)) ticked.delete(k); else ticked.add(k);
          retick();
        },
        showAll() { all.forEach((p) => ticked.add(p.id)); retick(); },
        hiddenCount: () => all.filter((p) => !ticked.has(p.id)).length,
      };
      const other = legend.find((x) => x.key === 'other');
      mountSeriesLegend(card, chartApi, legend, other ? 'Other: ' + other.members.join(', ') + '.' : null);
      [...card.side.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); }); // mountSeriesLegend appends "null" without a foot note
    }
    resp.set(draw);
    card.refreshTable();
  }

  // ---------- table ----------
  const listView = $('poolsListView'), detailHost = $('poolDetail');
  let table = null;
  function cell(p, m, o) {
    const v = m.v(o);
    if (v == null && m.key === 'bold') return '<span class="na" title="Not readable from the pool: its funds may sit in a hook contract outside it.">—</span>';
    if (v == null) return '<span class="na">—</span>';
    const span = fmtDay(state.a) + ' → ' + fmtDay(state.b) + ': ';
    if (m.key === 'borrowApr') {
      const tip = span + 'average borrow rate ' + fmtPctD(o.avgRate, 2) + (o.backApr > 0 ? ' minus ' + fmtPctD(o.backApr, 2) + ' paid back to borrowers (PIL + incentives)' : ', no PIL or incentive for borrowers');
      return '<span class="heat" style="' + heatStyle(v) + '" title="' + esc(tip) + '">' + m.fmt(v) + '</span>';
    }
    if (m.key === 'bnow') {
      const n = o.bnow;
      const tip = 'Today\'s rate, not tied to the chart range. ' + fmtPctD(n.rate, 2) + (n.live ? ' read live from the chain' : ' from the refresh\'s last daily reading') +
        (n.back > 0 ? ' minus ' + fmtPctD(n.back, 2) + ' paid back to borrowers on ' + fmtDay(n.backDay) + ' (PIL + incentives)' : ', no PIL or incentive for borrowers on the last full day') +
        (n.debt != null ? '. Debt: ' + money(n.debt) : '') + (n.avail != null ? ', left to lend: ' + money(n.avail) : '') + '.';
      return '<span class="heat" style="' + heatStyle(v) + '" title="' + esc(tip) + '">' + m.fmt(v) + '</span>';
    }
    if (m.key === 'now' && o.now.vault) {
      const n = o.now;
      const tip = 'Not tied to the chart range: the last 7 days (' + fmtDay(n.a) + ' → ' + fmtDay(n.b) + '), since a vault\'s share price moves in steps. ' +
        fmtPctD(n.fee, 2) + ' from depositor revenues + ' + fmtPctD(n.pil, 2) + ' from PIL + ' + fmtPctD(n.oth, 2) + ' from other incentives, over the average TVL of ' + money(n.avgTvl) + '. TVL now: ' + money(n.tvl) + '.';
      return '<span title="' + esc(tip) + '">' + m.fmt(v) + '</span>';
    }
    if (m.key === 'now') {
      const n = o.now, t = (ts) => new Date(ts * 1000).toISOString().slice(11, 16) + ' UTC';
      const when = n.live ? 'the 24 h to ' + fmtDateShort(n.to) + ' ' + t(n.to) + ', live' : fmtDay(dayOf(n.from)) + ', the last full day before the refresh';
      const feeName = isSp(p) ? 'interest' : poolCategory(p) === 'dex' ? 'LP fees' : 'lender revenues';
      let tip = 'Today\'s rate, not tied to the chart range. ';
      if (n.mode) tip += 'An LP either stakes or not, never both. Unstaked: ' + (n.unstaked != null ? fmtPctD(n.unstaked, 1) : 'n/a') + ' (swap fees of ' + (n.swapDay ? fmtDay(n.swapDay) + ', the last full day before the refresh' : when) + '). Staked: ' + (n.staked != null ? fmtPctD(n.staked, 1) : 'n/a') + ' (this epoch\'s xAERO on the staked liquidity). The column shows the better one.';
      else tip += fmtPctD(n.fee, 2) + ' from ' + feeName + ' (' + when + ')' + (isSp(p) ? '' : ' + ' + fmtPctD(n.pil, 2) + ' from PIL + ' + fmtPctD(n.oth, 2) + ' from other incentives (this epoch\'s daily rate)') + '.';
      tip += ' Over TVL now: ' + money(n.tvl) + '.';
      return '<span title="' + esc(tip) + '">' + m.fmt(v) + (n.mode ? '<span class="proj">' + n.mode + '</span>' : '') + '</span>';
    }
    if (m.key === 'apr' && o.aprMode) {
      const tip = span + 'an LP either stakes or not, never both. Unstaked: ' + fmtPctD(o.aprUnstaked, 1) + ' (swap fees, no xAERO). Staked: ' +
        (o.aprStaked != null ? fmtPctD(o.aprStaked, 1) : 'n/a') + ' (xAERO on the staked liquidity; its swap fees go to the voters). The column shows the better one.';
      return '<span title="' + esc(tip) + '">' + m.fmt(v) + '<span class="proj">' + o.aprMode + '</span></span>';
    }
    if (m.key === 'incB' && v > 0) { // a borrower incentive that has ended (Inverse FiRM's Merkl rebate, 12-12)
      const ld = lastRawDay(p.id), on = (d) => (raw(p.id, m.key, d) || 0) >= 1;
      if (ld != null && !on(ld) && !on(ld - 1)) {
        let d = ld; while (d > ld - 400 && !on(d)) d--;
        const tip = span + money(v) + ', all paid on or before ' + fmtDay(d) + '. Nothing since: this incentive has ended.';
        return '<span title="' + esc(tip) + '">' + m.fmt(v) + '<span class="proj">ended</span></span>';
      }
    }
    if (m.key === 'fees' && v < 0) return '<span title="' + esc(span + 'the vault\'s share price fell over the range, net of the PIL it received: depositors lost ' + money(-v) + '.') + '">' + m.fmt(v) + '</span>';
    if (m.key === 'bold') return '<span title="' + esc('BOLD tokens in the pool at the end of the range, read onchain.' + (o.tvlEnd > 0 ? ' About ' + fmtPctD(v / o.tvlEnd, 0) + ' of its TVL, BOLD at $1.' : '')) + '">' + m.fmt(v) + '</span>';
    if (m.key === 'tvl' && o.avgTvl != null) return '<span title="' + esc('At the end of the range. Average over the range: ' + money(o.avgTvl)) + '">' + m.fmt(v) + '</span>';
    return m.fmt(v);
  }
  function drawTable() {
    const cfg = CATS[state.cat], cat = POOL_CATEGORIES.find((c) => c.key === state.cat);
    const venues = venuesOf(state.cat), aggs = {};
    venues.forEach((p) => { aggs[p.id] = agg(p, state.a, state.b); aggs[p.id].now = aprNow(p); aggs[p.id].bnow = state.cat === 'lending' ? borrowNow(p) : null; });
    const host = el('div');
    $('poolsTable').replaceChildren(el('div', { class: 'subhead-row pools-subhead' }, el('h3', { class: 'subhead', text: cat.title })), host);
    table = createEntityTable({
      host, selected: ticked, checkAll: true, checkLabel: (name) => 'Show ' + name + ' in the chart', nameHeader: cat.nameHeader,
      columns: cfg.cols.map((m) => ({ key: m.key, label: m.short, title: m.label, rank: !m.heat, sortValue: (p) => m.v(aggs[p.id]), cell: (p) => cell(p, m, aggs[p.id]) })),
      allItems: () => venues, visibleItems: () => venues,
      idOf: (p) => p.id, nameOf: (p) => p.label, colorOf,
      subOf: (p) => { const n = poolOpeningNote(p); return chainLabel(p.chain) + (p.auto ? ' · auto-added ' + fmtDateShort(Date.parse(p.auto.addedAt) / 1000) : '') + (n ? ' · ' + n.short : ''); },
      defaultOrder: (list) => list.sort((x, y) => (POOL_TVL_RANK[x.id] ?? 99) - (POOL_TVL_RANK[y.id] ?? 99)),
      linkOf: venueLink, onOpen: openDetail, onSelect: () => drawChart(),
    });
    $('poolsTableNote').innerHTML = venueListNote(state.cat);
  }
  // Venue list rules (2026-12-12, lib-venue-status.js): retired venues of this type, and the rule in one sentence.
  function venueListNote(catKey) {
    const R = POOLS_DATA.venueRules;
    if (!R) return '';
    const line = money(R.min);
    // retired venues of this type, plus those of a type left with no venue at all (it has no tab any more)
    const shown = new Set(POOLS_DATA.pools.map((p) => poolCategory(p)));
    const out = R.retired.filter((x) => x.kind === catKey || !shown.has(x.kind));
    const auto = POOLS_DATA.pools.filter((p) => p.auto && poolCategory(p) === catKey);
    const parts = [];
    if (out.length) parts.push('<b>Not shown</b>, TVL under ' + line + ' for ' + R.days + ' days: ' + out.map((x) => esc(x.label) + ' (since ' + fmtDateShort(Date.parse(x.since) / 1000) + ')').join(', ') + '.');
    if (auto.length) parts.push('<b>Auto-added</b>: ' + auto.map((p) => esc(p.label)).join(', ') + ', measured from DefiLlama and GeckoTerminal.');
    if (parts.length) parts.push('How venues join and leave: Methodology 2.7.');
    return parts.join(' ');
  }

  function liveSummary() {
    const nTvl = Object.keys(live.tvl).length, nVol = Object.keys(live.days).length;
    return [nTvl ? 'TVL of ' + nTvl + ' venues' : null, nVol ? 'volume and LP fees of ' + nVol + ' swap venues' : null].filter(Boolean).join(', ') || 'none yet';
  }

  function update() {
    drawChart();
    drawTable();
  }

  // ---------- detail (epoch by epoch), as before ----------
  const detail = createDetailPanel(detailHost, 'Back to venues', () => back());
  function back() { detailHost.hidden = true; listView.hidden = false; }
  let redrawDetail = null; // the open detail chart follows the chart range
  function openDetail(id) {
    const p = byId[id];
    if (!p) return;
    const slotColor = colorOf(p);
    // auto-added lending markets / vaults come from DefiLlama without an address; v4 pool ids point to the PoolManager
    const explorerAddr = !p.address ? null : p.address.length > 42 ? (p.chain === 'Ethereum' ? '0x000000000004444c5dc75cb358380d2e3de08a90' : null) : p.address;
    const base = { Base: 'https://basescan.org', Optimism: 'https://optimistic.etherscan.io', Arbitrum: 'https://arbiscan.io', Sonic: 'https://sonicscan.org' }[p.chain] || 'https://etherscan.io';
    detail.card.setTitle(p.label + ', epoch by epoch', slotColor);
    const venue = venueLink(p);
    detail.card.setSubtitle([chainLabel(p.chain) + (explorerAddr ? ' · ' : ''), explorerAddr ? explorerLink(base, explorerAddr) : null,
      p.auto ? el('span', { class: 'warn-note', style: 'margin-left:10px', text: 'Auto-added ' + fmtDate(Date.parse(p.auto.addedAt) / 1000) + ': measured from ' + p.auto.source + ' (Methodology 2.7)' }) : null,
      venue ? el('a', { class: 'venue-link', href: venue.url, target: '_blank', rel: 'noopener' }, 'Open on ' + venue.app, el('span', { html: ICON.ext, style: 'display:contents' })) : null,
      projectionOf(p) ? el('div', { class: 'proj-note', text: projectionText(p) }) : null,
      poolOpeningNote(p) ? el('span', { class: 'warn-note', style: 'margin-left:10px' }, el('span', { html: ICON.warn, style: 'display:contents' }), poolOpeningNote(p).long) : null]);
    const metrics = metricsFor(poolCategory(p), false);
    const checked = new Set(['tvlUsd']);
    const redraw = (focusKey) => renderDetailChart(detail, metrics, checked, slotColor, (key) => RangeBar.clip(poolByEpochFor(p, key), state.a, state.b), redraw, focusKey);
    redrawDetail = () => redraw();
    showView(detailHost, [listView]);
    redraw();
  }

  // ---------- live readings from the live card ----------
  window.addEventListener('pil-live', (ev) => {
    const s = ev.detail && ev.detail.snap, t = ev.detail && ev.detail.trades, h = ev.detail && ev.detail.past;
    if (!s) return;
    live.ts = s.blockTs || s.fetchedAt;
    live.tvl = {};
    Object.keys(s.tvl || {}).forEach((id) => { if (s.tvl[id] != null && D.pools[id]) live.tvl[id] = s.tvl[id]; });
    live.bold = {};
    Object.keys(s.bold || {}).forEach((id) => { if (D.pools[id]) live.bold[id] = s.bold[id]; });
    live.borrow = s.borrow || {};
    live.days = {}; live.toTs = {};
    live.since = t && t.since || null;
    live.past = h && h.days || {};
    if (t && t.venues) Object.keys(t.venues).forEach((id) => {
      const v = t.venues[id];
      if (!v.days || !D.pools[id]) return;
      live.days[id] = {};
      Object.keys(v.days).forEach((d) => { live.days[id][+d] = v.days[d]; });
      live.toTs[id] = v.toTs;
    });
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { if (detailHost.hidden) RangeBar.refresh('venues'); }, 300);
  });

  // The BOLD Strategies tab (2026-12-16) reads venue rates through this; it listens to 'pil-live' too, after this page.
  window.VenuesApi = { aprNow, borrowNow, setStrat, emptied, lastDaily, agg, raw, byId, dayOf, lastDay, lastRawDay, isSp, snapTs: SNAP_TS, liveTs: () => live.ts, liveTvl: (id) => live.tvl[id] };

  // the shared range bar (range-bar.js) drives the dates
  RangeBar.register('venues', {
    bounds: () => [allFirst(), allLast()],
    apply(a, b) { state.a = a; state.b = b; update(); if (redrawDetail && !detailHost.hidden) redrawDetail(); },
    note: () => (live.ts ? el('span', null, 'Live to ', el('b', { text: new Date(live.ts * 1000).toISOString().slice(11, 16) + ' UTC' }), ' · refresh of ' + fmtDateShort(SNAP_TS))
      : 'Data to the refresh of ' + fmtDate(SNAP_TS)),
  });
})(); } catch (err) { console.error('renderVenues failed:', err); }
