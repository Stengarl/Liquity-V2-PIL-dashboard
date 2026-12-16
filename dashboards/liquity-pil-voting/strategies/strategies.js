// ---------- BOLD Strategies tab (2026-12-16): yield loops priced with the rates of the moment ----------
// Three strategies since 2026-12-16 (v2): Straight deposit, Inverse Fixed Rate (ysyBOLD on FiRM, DOLA) and Flexmeow
// USDC (ysyBOLD on Flexmeow). Each is a chain of legs (borrow, swap, deposit). Every leg's rate comes from this page's
// own readings: deposit legs use the BOLD venues' "APR now" (VenuesApi.aprNow, the 24 h to the latest live log
// reading) or, for vaults, their "Depositor APR now" (last 7 days); borrow legs read "Borrow APR now" (borrowNow); the Flexmeow rate, FiRM's DOLA and Flexmeow's idle USDC come from the
// live card's Multicall ('pil-live' event, every 30 s on GitHub Pages, the published live.json in the claude.ai
// artifact). FiRM's rate (DBR price) is the last daily reading of the refresh.
// "Best now" picks are recomputed on every reading, so a strategy can switch venue on its own.
// Net APR = sum over legs of (size per $1 of your capital) x (rate after your own deposit dilutes it).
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
  // Each lending strategy's market: maxLtv = 1 / MCR or the collateral factor; swap = estimated one-way cost of turning
  // the borrowed coin into BOLD at a retail size (fee + slippage), paid twice (in and out).
  // Not a place to park BOLD for these strategies: the other side is ETH or a floating coin
  const NOT_DEPOSIT = new Set(['uniswap-v4-bold-eth', 'curve-hai-bold', 'ipor-liquity-eth-carry']);
  const YSY = 'yearn-ysybold';

  // ---------- live readings ----------
  const live = { snap: null, branches: null };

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
      if (c === 'lending' || NOT_DEPOSIT.has(p.id)) return false;
      if (!state.otherChains && String(p.chain).toLowerCase() !== 'ethereum') return false;
      if (opts.noYsy && p.id === YSY) return false;
      return true;
    }).map((p) => ({ p, r: depositRate(p, add) }))
      .filter((x) => x.r && x.r.tvl >= 20000)
      .sort((a, b) => b.r.rate - a.r.rate);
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

  // ysyBOLD as collateral on one lending market: borrow, swap to BOLD, deposit it. When the BOLD goes back into
  // ysyBOLD the position loops: exposure L = 1 / (1 - LTV), debt L - 1 per $1 of capital; otherwise debt = LTV and the
  // BOLD earns the chosen venue's rate. cfg: { id, name, risk, tag, m (market), cap(o), choices, rateOf(br, ch), notes(o, ch) }
  function leverStrategy(cfg) {
    const m = cfg.m;
    return {
      id: cfg.id, name: cfg.name, base: 'BOLD', risk: cfg.risk, tag: cfg.tag,
      param: { label: 'LTV', min: 10, max: Math.floor((m.maxLtv - 0.05) * 20 + 1e-9) * 5, step: 5, def: 60, fmt: (v) => v + '%' },
      choices: (E, ltv) => cfg.choices.concat([{ key: 'venue', label: 'BOLD goes to', options: venueOptions(E * ltv) }]),
      compute(E, ltv, ch) {
        // "Best now" skips the loop when the lender cannot fund it, and takes the best venue that fits instead
        const r = this.computeWith(E, ltv, ch, {});
        if (!r.ok && r.capBound && (!ch.venue || ch.venue === 'best')) {
          const r2 = this.computeWith(E, ltv, ch, { noYsy: true });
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
        const loop = v.p.id === YSY, L = loop ? 1 / (1 - ltv) : 1, debt = loop ? L - 1 : ltv;
        const ysR = loop ? depositRate(V.byId[YSY], L * E).rate : ys.rate;
        const o = { br, brDebt: br.debt, avail: br.avail, loop, L, debt };
        const debtUsd = debt * E;
        let ok = ltv <= m.maxLtv - 0.05 + 1e-9, why = m.app + ' lends up to ' + pct(m.maxLtv, 0) + ' LTV; keep a 5-point margin.';
        if (ok && m.minDebt && debtUsd < m.minDebt) { ok = false; why = m.app + ' needs at least ' + money(m.minDebt) + ' of debt: at this LTV, start from ' + money(m.minDebt / debt) + '.'; }
        let capBound = false;
        let whyShort = null;
        if (ok && o.avail != null && debtUsd > o.avail) { ok = false; capBound = true; whyShort = m.app + ' can lend only ' + money(o.avail); why = 'You would borrow ' + money(debtUsd) + ' of ' + m.asset + '; ' + cfg.cap(o) + ' At this LTV the most you can put in is ' + money(o.avail / debt) + '.'; }
        const drop = 1 - ltv / m.maxLtv;
        return {
          ok, why, whyShort, capBound, pick: m.app + ' → ' + (loop ? 'loop' : shortName(v.p)), pickKey: v.p.id, auto: v.auto,
          legs: [
            leg('ysyBOLD (Liquity SPs via Yearn)' + (loop ? ', looped' : ''), 'Yearn', loop ? L : 1, ysR, ys.basis, false),
            loop ? null : leg('BOLD deposit: ' + v.p.label, appOf(v.p), ltv, v.r.rate, v.r.basis, v.r.live),
            leg(m.asset + ' borrowing, ' + rt.label + (br.back ? ', net of borrower incentives' : ''), rt.where, debt, -rt.r, rt.src, rt.live),
            leg(m.asset + '↔BOLD swaps in and out (estimate), year 1', 'DEX', debt, -2 * m.swap, 'estimate', false),
          ].filter(Boolean),
          nodes: [
            { t: 'BOLD', s: 'your capital', cls: 'start' },
            { t: 'ysyBOLD', s: 'Yearn', r: pct(ysR), cls: 'gain' },
            { t: m.asset, s: m.app, r: '−' + pct(rt.r), cls: 'cost', live: rt.live },
            loop ? { t: 'BOLD', s: 'swap', r: '×' + nf1.format(L) + ' loop', cls: '' } : nodeOfVenue(v),
          ],
          loop: loop ? { from: 3, to: 1, label: 'back into ysyBOLD, ×' + nf1.format(L) + ' leverage' } : null,
          liq: 'At ' + Math.round(ltv * 100) + '% LTV: liquidated if ysyBOLD loses ' + nf1.format(drop * 100) + '% against ' + m.asset + '.',
          notes: [o.avail != null ? cfg.cap(o) + ' You would borrow ' + money(debtUsd) + '.' : null].concat(cfg.notes(o, ch),
            loop ? ['Looping: every turn swaps the ' + m.asset + ' into BOLD, deposits it in Yearn and posts the ysyBOLD again, for ×' + nf1.format(L) + ' exposure to the Stability Pools.'] : []).filter(Boolean),
        };
      },
    };
  }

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
          legs: [leg(v.p.label, appOf(v.p), 1, v.r.rate, v.r.basis, v.r.live)],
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
      m: { id: 'inverse-firm-ysybold', app: 'Inverse FiRM', asset: 'DOLA', maxLtv: 0.85, swap: 0.0008, minDebt: 0 },
      cap: (o) => 'FiRM has ' + money(o.avail) + ' of DOLA to lend on this market right now.',
      choices: [],
      rateOf: (br) => ({ r: br.eff, label: 'fixed, DBR price', where: 'Inverse FiRM', live: false, src: 'refresh, last day' }),
      notes: (o) => [
        'The rate is the price of DBR (DOLA Borrowing Rights) read at the refresh: you buy a year of DBR per DOLA borrowed and the rate stays fixed while you hold it. A large purchase moves the DBR price up, which is not counted here.',
        'FiRM caps new borrowing on a market at 500,000 DOLA a day. DOLA goes through a swap (often via USDC) both ways.',
        'Liquidation is set by FiRM\'s 85% collateral factor; if your DBR runs out, FiRM tops it up at a penalty.',
      ],
    }),
    leverStrategy({
      id: 'flexmeow', name: 'Flexmeow USDC', risk: 3,
      tag: 'Open a Flexmeow Trove on ysyBOLD, borrow USDC at a rate you set yourself, swap it to BOLD and put it to work again.',
      m: { id: 'flexmeow-ysybold-usdc', app: 'Flexmeow', asset: 'USDC', maxLtv: 1 / 1.10, swap: 0.0003, minDebt: 500 },
      cap: (o) => 'Flexmeow\'s lender vault has ' + money(o.avail) + ' of idle USDC right now; borrowing more waits for new deposits.',
      choices: [{ key: 'rate', label: 'Your rate', options: [['avg', 'Average now'], ['min', 'Minimum 0.1%']] }],
      rateOf: (br, ch) => ch.rate === 'min'
        ? { r: 0.001, label: 'the 0.1% minimum', where: 'Flexmeow', live: false, src: 'protocol minimum' }
        : { r: br.eff, label: 'the debt-weighted average', where: 'Flexmeow', live: br.live, src: br.live ? 'live' : 'refresh, last day' },
      notes: (o, ch) => [
        'Each borrower picks a rate (minimum 0.1%); the average now is ' + pct(o.br.rate) + ' on ' + money(o.brDebt) + ' of debt. Troves are sorted by rate, as in Liquity: a rate far under the average is the cheapest and the first exposed.',
        'Flexmeow needs 500 USDC of debt at least and lends only the USDC its lenders left idle.',
        ch.rate === 'min' ? '<b>Minimum rate</b>: shown for comparison; it is the position most at risk of being closed out.' : null,
      ].filter(Boolean),
    }),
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
          el('h3', { class: 'st-name' }, s.name, el('span', { class: 'st-pill', text: 'from ' + s.base }), el('span', { class: 'st-pill r' + s.risk, text: ['', 'low risk', 'medium risk', 'leveraged', 'high risk'][s.risk] })),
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
    ui[s.id] = { card, result, ctrls, flow, legs, why, notes, slider, out, selects: {} };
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
  function drawFlow(nodes, loop) {
    const W = 150, H = 70, G = 44, P = 6, n = nodes.length, LH = loop ? 46 : 0;
    const total = P * 2 + n * W + (n - 1) * G;
    const svg = sv('svg', { viewBox: '0 0 ' + total + ' ' + (H + P * 2 + LH), width: total, role: 'img', 'aria-label': nodes.map((x) => x.t).join(' → ') });
    const mid = 'st-arr-' + Math.random().toString(36).slice(2, 8);
    svg.append(sv('defs', {}, [sv('marker', { id: mid, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, [sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'currentColor', class: 'ed-h' })])]));
    nodes.forEach((x, i) => {
      const xx = P + i * (W + G);
      if (i > 0) svg.append(sv('line', { class: 'ed', x1: xx - G + 2, y1: P + H / 2, x2: xx - 3, y2: P + H / 2, 'marker-end': 'url(#' + mid + ')', style: 'color:var(--ink-muted)' }));
      const g = sv('g', { class: 'nd' + (x.cls === 'start' ? ' start' : '') });
      g.append(sv('rect', { x: xx, y: P, width: W, height: H, rx: 10 }));
      g.append(sv('text', { class: 't', x: xx + 12, y: P + 22 }, [x.t.length > 18 ? x.t.slice(0, 17) + '…' : x.t]));
      g.append(sv('text', { class: 's', x: xx + 12, y: P + 39 }, [(x.s || '').length > 24 ? x.s.slice(0, 23) + '…' : (x.s || '')]));
      if (x.r) g.append(sv('text', { class: 'r ' + (x.cls || ''), x: xx + 12, y: P + 58 }, [x.r]));
      if (x.live) g.append(sv('g', { class: 'lv' }, [sv('circle', { cx: xx + W - 12, cy: P + 12, r: 3.5 }), sv('title', {}, ['live rate'])]));
      svg.append(g);
    });
    if (loop) {
      const xa = P + loop.from * (W + G) + W / 2, xb = P + loop.to * (W + G) + W / 2, y0 = P + H, y1 = P + H + LH - 14;
      svg.append(sv('path', { class: 'ed', d: 'M' + xa + ',' + (y0 + 2) + ' C' + xa + ',' + y1 + ' ' + xb + ',' + y1 + ' ' + xb + ',' + (y0 + 4), 'marker-end': 'url(#' + mid + ')', style: 'color:var(--ink-muted)' }));
      svg.append(sv('text', { class: 'ed-l', x: (xa + xb) / 2, y: P + H + LH - 2, 'text-anchor': 'middle' }, [loop.label]));
    }
    return svg;
  }

  function legsTable(r) {
    const net = r.legs.reduce((s, l) => s + l.w * l.rate, 0);
    const tr = (l) => el('tr', null,
      el('td', null, l.label), el('td', { class: 'wh wh-col', text: l.where }),
      el('td', { class: 'num', text: '×' + nf2.format(l.w) }),
      el('td', { class: 'num ' + (l.rate >= 0 ? 'gain' : 'cost'), text: pct(l.rate) }),
      el('td', { class: 'num ' + (l.w * l.rate >= 0 ? 'gain' : 'cost'), text: pts(l.w * l.rate) }),
      el('td', { class: 'src-col' }, el('span', { class: 'src' + (l.live ? ' live' : ''), text: l.src })));
    return el('table', { class: 'st-legs' },
      el('thead', null, el('tr', null, el('th', { text: 'Leg' }), el('th', { class: 'wh-col', text: 'Where' }), el('th', { class: 'num', text: 'Size' }),
        el('th', { class: 'num', text: 'Rate' }), el('th', { class: 'num', text: 'Adds' }), el('th', { class: 'src-col', text: 'Source' }))),
      el('tbody', null, r.legs.map(tr), el('tr', { class: 'tot' }, el('td', { text: 'Net, per $1 of your capital' }), el('td', { class: 'wh-col' }), el('td'), el('td'),
        el('td', { class: 'num ' + (net >= 0 ? 'gain' : 'cost'), text: pct(net) }), el('td', { class: 'src-col' }))));
  }

  // ---------- update ----------
  const results = {};
  function update() {
    const E = state.amount;
    presetBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(presets[i] === E)));
    STRATS.forEach((s) => {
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
      u.flow.replaceChildren(r.nodes && r.nodes.length ? drawFlow(r.nodes, r.loop) : '');
      u.why.hidden = r.ok; u.why.textContent = r.ok ? '' : r.why;
      u.legs.replaceChildren(r.legs.length ? legsTable(r) : '');
      u.notes.replaceChildren(...[r.liq ? '<b>Liquidation:</b> ' + esc(r.liq) : null].concat(r.notes || []).filter(Boolean).map((h) => el('li', { html: h })));
    });
    drawBoard();
  }

  function drawBoard() {
    const order = STRATS.slice().sort((a, b) => {
      const x = results[a.id], y = results[b.id];
      return (y.ok ? y.net : -1) - (x.ok ? x.net : -1);
    });
    board.replaceChildren(...order.map((s, i) => {
      const r = results[s.id];
      const b = el('button', { type: 'button', class: 'st-rank' + (r.ok ? '' : ' off') },
        el('span', { class: 'hd' }, el('span', { class: 'n', text: '#' + (i + 1) }), el('span', { class: 'nm', text: s.name })),
        el('span', { class: 'apr', text: r.ok ? pct(r.net) : 'Not feasible' }),
        el('span', { class: 'via', text: r.ok ? 'from ' + s.base + (r.pick ? ' · ' + r.pick : '') : (r.whyShort || (r.why || '').split(/[;:.]/)[0]) }));
      b.addEventListener('click', () => ui[s.id].card.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return b;
    }));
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
    liveEl.replaceChildren(el('span', { class: 'live-dot' }), (fresh ? 'Live' : 'Snapshot') + ' · block ' + nf0.format(s.block) + ' · read ' + ago);
  }
  setInterval(drawLive, 5000);

  window.addEventListener('pil-live', (ev) => {
    const s = ev.detail && ev.detail.snap;
    if (!s) return;
    live.snap = s;
    if (s.branches) live.branches = s.branches;
    drawLive();
    update(); // VenuesApi has already taken this reading (its listener runs first)
  });

  const foot = $('stFoot');
  if (foot) foot.innerHTML = 'Rates are past yield measured a moment ago, not a promise: APR now moves with each day\'s fees and each epoch\'s PIL, and a borrow rate can change at any time. ' +
    'Swap costs are estimates for a retail size; liquidation gains of the Stability Pools are left out. Not financial advice. How each figure is read: Methodology, Part 3.';
  drawLive();
  update();
})(); } catch (err) { console.error('renderStrategies failed:', err); }
