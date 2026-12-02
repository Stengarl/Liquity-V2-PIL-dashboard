// ====================================================================================================
// Friendly fork venues. Uses the shared components of the PIL dashboard (chart card, sortable table,
// detail/compare views) and keeps everything of its own inside this block, so its names never clash with
// the PIL dashboard's when the two are merged into one page.
// ====================================================================================================
{
assert(Array.isArray(FORK_DATA.pools) && FORK_DATA.pools.length > 0, 'FORK_DATA.pools is empty or missing');
assert(Array.isArray(FORK_DATA.epochs) && FORK_DATA.epochs.length > 0, 'FORK_DATA.epochs is empty or missing');

// EPOCH_STARTS is the page-level epoch -> start date map the shared line charts read (the PIL dashboard's own
// when merged, an empty one in the standalone page): fill in any epoch it lacks.
FORK_DATA.epochs.forEach((e) => { if (EPOCH_STARTS[e.epoch] == null) EPOCH_STARTS[e.epoch] = e.startsAt; });
const LAST = FORK_DATA.latestCompletedEpoch, CURRENT = FORK_DATA.currentEpoch;
const COIN_ORDER = ['feUSD', 'CDP', 'BD', 'USDaf', 'JPYdf'];
const COIN_SLOT = { feUSD: 1, CDP: 2, BD: 3, USDaf: 5, JPYdf: 7 };
const coinColor = (c) => colorVar(COIN_SLOT[c] || 0);
const CHAIN_NAME = { ethereum: 'Ethereum', hyperevm: 'HyperEVM', flare: 'Flare', base: 'Base' };
const EXPLORER = { ethereum: 'https://etherscan.io', hyperevm: 'https://hyperevmscan.io', flare: 'https://flare-explorer.flare.network', base: 'https://basescan.org' };
const isDex = (p) => p.isDex !== false;
const KIND_LABEL = { dex: 'DEX', lending: 'Lending', sp: 'Stability Pool' };
// Each venue's own page in its app (checked live 2026-11-04), as on the BOLD venues page: icon on the row, "Open on …"
// in the detail. The app name comes from the host; a venue without a page (the dead Aerodrome pool) gets no link.
const FORK_APP = { 'uniswap.org': 'Uniswap', 'curve.finance': 'Curve', 'enosys.global': 'Ēnosys', 'aero.xyz': 'Aero', 'hyperswap.exchange': 'HyperSwap',
  'prjx.com': 'Project X', 'hypurrfi.com': 'HypurrFi', 'usefelix.xyz': 'Felix', 'basedollar.org': 'Base Dollar', 'asymmetry.finance': 'Asymmetry', 'jpydf.com': 'JPY DeFi' };
const forkVenueLink = (p) => {
  if (!p.url) return null;
  const host = new URL(p.url).hostname;
  const app = Object.keys(FORK_APP).find((h) => host === h || host.endsWith('.' + h));
  return { url: p.url, app: app ? (host.startsWith('loans.') ? 'Ēnosys Loans' : FORK_APP[app]) : host };
};
const kindOf = (p) => p.kind || (isDex(p) ? 'dex' : 'lending');
const rowAt = (p, epoch) => p.epochRows.find((r) => r.epoch === epoch) || null;
const elapsedDays = (FORK_DATA.generatedAtTs - EPOCH_STARTS[CURRENT]) / 86400;

// Trailing 30-day volume, summed over weekly epochs back from `epoch` until 30 days are covered (the epoch in
// progress counts for the days it has run; the oldest epoch is pro-rated).
function trailing30dVolumeUsd(p, epoch) {
  if (!isDex(p)) return null;
  let left = 30, sum = 0, any = false;
  for (let e = epoch; e >= 1 && left > 0; e--) {
    const r = rowAt(p, e);
    if (!r) break;
    const days = r.inProgress ? Math.max(elapsedDays, 1e-6) : 7;
    const take = Math.min(days, left);
    if (r.volumeUsd != null) { sum += r.volumeUsd * (take / days); any = true; }
    left -= take;
  }
  return any && left <= 1e-9 ? sum : null; // null while the pool is younger than 30 days
}
try {
  FORK_DATA.pools.forEach((p) => {
    p._vol30d = {};
    p.epochRows.forEach((r) => {
      p._vol30d[r.epoch] = trailing30dVolumeUsd(p, r.epoch);
      const v = p._vol30d[r.epoch];
      r.volumeToTvlMonthly = isDex(p) && v != null && r.tvlUsd > 0 ? v / r.tvlUsd : null;
    });
  });
} catch (err) { console.error('30-day volume precompute failed:', err); }

function poolByEpochFor(p, key) {
  const m = {};
  p.epochRows.forEach((r) => { m[r.epoch] = key === 'vol30d' ? p._vol30d[r.epoch] : r[key]; });
  return m;
}

// One table per venue type, as on the BOLD venues page (DEX pools, lending markets, Stability Pools; no fork has
// a vault). Each table has its own columns and its own gold/green ranking; the compare selection spans all three.
const FORK_CATEGORIES = [
  { key: 'dex', title: 'DEX pools', nameHeader: 'Pool', colMin: 74,
    note: 'Swap pools: LPs earn trading fees, plus the incentives each venue pays.' },
  { key: 'lending', title: 'Lending markets', nameHeader: 'Market', colMin: 84,
    note: 'Markets where the fork stablecoin is lent: suppliers earn the interest borrowers pay, plus incentives.' },
  { key: 'sp', title: 'Stability Pools', nameHeader: 'Stability Pool', colMin: 96,
    note: 'Each fork’s own Stability Pools, one per collateral branch. Depositors earn two revenues, shown apart: <b>interest revenues</b>, the share of the branch’s borrower interest routed to the pool, and <b>liquidation revenues</b>, the premium on the collateral of liquidated troves, received at a discount to the stablecoin it replaces (lumpy, only in the epochs with liquidations). The APR counts interest only.' },
];
// `only`: the tables that show a metric (default: all). `lend` / `sp`: [label, shortLabel] in those tables.
// `compareLabel`: name in the compare menu, which spans every table. `detailOnly`: in the detail chart, not a column.
const POOL_METRICS = [
  { key: 'tvlUsd', label: 'TVL', shortLabel: 'TVL', fmt: money },
  { key: 'volumeUsd', label: 'Volume (epoch)', shortLabel: 'Volume', fmt: money, only: ['dex'] },
  { key: 'vol30d', label: '30-day volume', shortLabel: '30d vol.', fmt: money, only: ['dex'] },
  { key: 'volumeToTvlMonthly', label: '30-day Vol/TVL', shortLabel: 'Vol/TVL', fmt: (v) => nf2.format(v) + '×', only: ['dex'] },
  { key: 'feesUsd', label: 'LP fees', shortLabel: 'LP fees', fmt: money, lend: ['Lender revenues (interest)', 'Lender rev.'], sp: ['Interest revenues (borrower interest)', 'Interest rev.'], compareLabel: 'LP fees / lender revenues / SP interest revenues' },
  { key: 'liqRevenueUsd', label: 'Liquidation revenues (premium on the collateral received)', shortLabel: 'Liquidation rev.', fmt: money, only: ['sp'], compareLabel: 'SP liquidation revenues' },
  { key: 'otherIncentivesUsd', label: 'Incentives', shortLabel: 'Incentives', fmt: money, lend: ['Incentives for lenders', 'Incentives'], compareLabel: 'Incentives (LPs / lenders)', only: ['dex', 'lending'] },
  { key: 'totalRevenueUsd', label: 'Total revenue', shortLabel: 'Total rev.', fmt: money, only: ['dex', 'lending'] },
  { key: 'estApr', label: 'Estimated APR', shortLabel: 'APR', fmt: (v) => fmtPctD(v, 1), lend: ['Lender APR', 'Lender APR'], sp: ['SP APR (interest only)', 'APR'], compareLabel: 'APR (LP / lender / SP interest)' },
  { key: 'borrowApr', label: 'Borrow rate', shortLabel: 'Borrow rate', fmt: (v) => fmtPctD(v, 2), only: ['lending'] },
  // Stability Pools only: collateral sitting in the pool at the end of the epoch (in collateral tokens), the
  // trace of liquidations. Shown in a pool's detail and in comparisons, not as a table column.
  { key: 'spCollBalance', label: 'Collateral held (token units)', shortLabel: 'Coll.', fmt: (v) => nf2.format(v), only: ['sp'], detailOnly: true },
];
const metricApplies = (m, p) => !m.only || m.only.includes(kindOf(p));
function metricsFor(cat, forTable) {
  return POOL_METRICS.filter((m) => (!m.only || m.only.includes(cat)) && !(forTable && m.detailOnly))
    .map((m) => (m.sp && cat === 'sp' ? Object.assign({}, m, { label: m.sp[0], shortLabel: m.sp[1] })
      : m.lend && cat === 'lending' ? Object.assign({}, m, { label: m.lend[0], shortLabel: m.lend[1] }) : m));
}
function poolMetricValue(p, m, epoch) {
  if (!metricApplies(m, p)) return null;
  const r = rowAt(p, epoch);
  if (!r) return null;
  return m.key === 'vol30d' ? p._vol30d[epoch] : r[m.key];
}
function incentivesTitle(r) {
  if (!r || !r.incentives || !r.incentives.length) return '';
  return r.incentives.map((x) => (x.amount != null ? nf2.format(x.amount) + ' ' : '') + x.token + ' = $' + fmtInt(x.usd) + (x.note ? ' (' + x.note + ')' : '')).join(' + ');
}
// A pool that opened after the epoch on display has no row for it: say so instead of a silent line of dashes.
function poolOpeningNote(p, epoch) {
  const first = p.epochRows.length ? p.epochRows[0].epoch : null;
  if (first == null || first <= epoch) return null;
  const ts = Date.parse(p.created) / 1000;
  return { short: 'opened ' + fmtDateShort(ts), long: 'Opened ' + fmtDate(ts) + ': its first full epoch (' + first + ') closes on ' + fmtDate(EPOCH_STARTS[first] + 604800) };
}

// ---------- summary: all pools per epoch, stacked by stablecoin ----------
try { (function renderSummary() {
  const SUM_METRICS = [
    { key: 'tvlUsd', label: 'TVL', title: 'TVL at the end of each epoch' },
    { key: 'volumeUsd', label: 'Volume', title: 'Trading volume over each epoch' },
    { key: 'totalRevenueUsd', label: 'Revenue', title: 'Fees or interest earned + incentives paid over each epoch' },
  ];
  let metric = 'tvlUsd';
  const firstEpoch = Math.min(...FORK_DATA.pools.flatMap((p) => p.epochRows.filter((r) => r.tvlUsd > 0).map((r) => r.epoch)));
  const epochs = FORK_DATA.epochs.filter((e) => e.epoch >= firstEpoch).map((e) => Object.assign({}, e, { dim: e.inProgress }));
  const sums = {};
  FORK_DATA.pools.forEach((p) => p.epochRows.forEach((r) => {
    SUM_METRICS.forEach((m) => {
      const k = m.key + '|' + p.coin + '|' + r.epoch;
      if (r[m.key] != null) sums[k] = (sums[k] || 0) + r[m.key];
    });
  }));
  const card = chartCard({
    level: 'h2', title: 'Fork stablecoin pools, epoch by epoch',
    subtitle: 'All tracked pools and markets, stacked by stablecoin. Weekly epochs aligned on Liquity V2 governance (Thursday 00:00 UTC).',
    info: 'Sum of every tracked pool per stablecoin, epoch by epoch. TVL is read at the end of each epoch; volume and LP revenue are totals over the epoch. The faded bar is the epoch in progress (TVL as of the data snapshot, volume and revenue so far). Switch to Share to see how each epoch splits between the five forks.',
  });
  $('forkSummaryCard').replaceChildren(card.root);
  const series = COIN_ORDER.map((c) => ({ key: c, name: c + ' · ' + FORK_DATA.coins[c].fork, color: coinColor(c), value: (epoch) => sums[metric + '|' + c + '|' + epoch] || 0 }));
  const chart = barChart(card, {
    epochs, series, mode: 'absolute', ariaLabel: 'Fork stablecoin pools per epoch, by stablecoin',
    valFmt: money, axisFmt: (v) => compactNum(v, '$'),
    tipExtra: (e) => (e.inProgress ? [el('div', { class: 'tt-note', text: 'Epoch in progress: ' + nf1.format(elapsedDays) + ' of 7 days' })] : []),
  });
  card.toolbar.append(
    segmented(SUM_METRICS.map((m) => ({ key: m.key, label: m.label, title: m.title })), metric, (k) => { metric = k; chart.redraw(); }, 'Metric'),
    segmented([{ key: 'absolute', icon: ICON.stack, title: 'Dollar amount' }, { key: 'share', icon: ICON.percent, title: 'Share of each epoch' }], 'absolute', (k) => chart.setMode(k), 'Chart mode'),
    rangePill((n) => chart.setRange(n)));
  mountSeriesLegend(card, chart, series, 'Faded bar: epoch in progress.');
})(); } catch (err) { console.error('renderSummary failed:', err); }

// ---------- pools table / detail / compare ----------
try { (function renderPools() {
  const selected = new Set();
  const listView = $('forkListView'), detailHost = $('forkDetail'), compareHost = $('forkCompareView');
  let coin = 'all', epoch = LAST;
  let tables = [];
  const tvlNow = (p) => { const r = rowAt(p, CURRENT) || p.epochRows[p.epochRows.length - 1]; return (r && r.tvlUsd) || 0; };
  $('forkCount').textContent = FORK_DATA.pools.length;

  const compareMetrics = POOL_METRICS.map((m) => Object.assign({}, m, { label: m.compareLabel || m.label }));
  const compareBar = createCompareBar($('forkCompareBar'), 'pools', compareMetrics, showCompare, () => {
    selected.clear(); tables.forEach((t) => t.render()); compareBar.update(0);
  });
  function cellOf(p, m) {
    const v = poolMetricValue(p, m, epoch);
    if (v == null) return '<span class="na">—</span>';
    const r = rowAt(p, epoch);
    if (m.key === 'liqRevenueUsd' && r && r.liqCount) return '<span title="' + esc(r.liqCount + ' liquidation' + (r.liqCount > 1 ? 's' : '') + ': ' + nf2.format(r.liqCollSent) + ' ' + p.tokens[1] + ' received for ' + nf2.format(r.liqDebtOffset) + ' ' + p.coin + ' absorbed') + '">' + m.fmt(v) + '</span>';
    if (m.key === 'otherIncentivesUsd') { const t = incentivesTitle(r); return t ? '<span title="' + esc(t) + '">' + m.fmt(v) + '</span>' : m.fmt(v); }
    return m.fmt(v);
  }
  // One table per venue type; a type with no venue for the stablecoin picked is left out.
  function build() {
    tables = [];
    $('forkTable').replaceChildren();
    FORK_CATEGORIES.forEach((cat) => {
      const pools = FORK_DATA.pools.filter((p) => kindOf(p) === cat.key && (coin === 'all' || p.coin === coin));
      if (!pools.length) return;
      const host = el('div');
      $('forkTable').append(
        el('div', { class: 'subhead-row pools-subhead' }, el('h3', { class: 'subhead', text: cat.title }), el('span', { class: 'section-note', text: pools.length + (pools.length > 1 ? ' venues' : ' venue') })),
        el('p', { class: 'section-note pools-note', html: cat.note }), host);
      const columns = [{
        key: 'coin', label: 'Coin', title: 'Fork stablecoin',
        sortValue: (p) => COIN_ORDER.indexOf(p.coin),
        cell: (p) => '<span class="tag">' + esc(p.coin) + '</span>',
      }].concat(metricsFor(cat.key, true).map((m) => ({
        key: m.key, label: m.shortLabel, title: m.label, rank: true,
        sortValue: (p) => poolMetricValue(p, m, epoch),
        cell: (p) => cellOf(p, m),
      })));
      tables.push(createEntityTable({
        host, columns, selected, nameHeader: cat.nameHeader, colMin: cat.colMin,
        allItems: () => pools, visibleItems: () => pools,
        idOf: (p) => p.id, nameOf: (p) => p.label, colorOf: (p) => coinColor(p.coin),
        subOf: (p) => { const n = poolOpeningNote(p, epoch); return CHAIN_NAME[p.chain] + ' · ' + p.dex + (n ? ' · ' + n.short : ''); },
        defaultOrder: (list) => list.sort((a, b) => tvlNow(b) - tvlNow(a)),
        linkOf: forkVenueLink,
        onOpen: openDetail, onSelect: () => compareBar.update(selected.size),
      }));
    });
    const ep = FORK_DATA.epochs.find((e) => e.epoch === epoch);
    $('forkTableNote').textContent = epoch === CURRENT
      ? 'Epoch ' + epoch + ' in progress (' + fmtDate(ep.startsAt) + ', ' + nf1.format(elapsedDays) + ' of 7 days): volume, fees, interest and incentives so far, APR annualized over the days elapsed, TVL as of ' + fmtDate(FORK_DATA.generatedAtTs) + '. Ranking (gold = 1st, green = 2nd-5th) computed column by column within each table, among the venues shown.'
      : 'Epoch ' + epoch + ' (' + fmtDate(ep.startsAt) + ' – ' + fmtDate(ep.endsAt) + '): TVL at the end of the epoch, volume / fees / interest / incentives over the epoch. Ranking (gold = 1st, green = 2nd-5th) computed column by column within each table, among the venues shown. Hover an incentive or liquidation figure for its breakdown.';
  }
  $('forkCoinFilter').replaceChildren(segmented(
    [{ key: 'all', label: 'All' }].concat(COIN_ORDER.map((c) => ({ key: c, label: c, title: FORK_DATA.coins[c].fork + ' · ' + CHAIN_NAME[FORK_DATA.coins[c].chain] }))),
    coin, (k) => { coin = k; build(); }, 'Stablecoin'));
  $('forkPeriodPick').replaceChildren(segmented(
    [{ key: String(LAST), label: 'Epoch ' + LAST, title: 'Last completed epoch' }, { key: String(CURRENT), label: 'Epoch ' + CURRENT + ' so far', title: 'Epoch in progress' }],
    String(epoch), (k) => { epoch = +k; build(); }, 'Epoch'));
  build();

  const detail = createDetailPanel(detailHost, 'Back to pools', () => back());
  const compare = createDetailPanel(compareHost, 'Back to pools', () => back());
  function back() { detailHost.hidden = true; compareHost.hidden = true; listView.hidden = false; compareBar.update(selected.size); }

  function openDetail(id) {
    const p = FORK_DATA.pools.find((pp) => pp.id === id);
    if (!p) return;
    const color = coinColor(p.coin);
    const explorerAddr = p.address.length > 42 ? p.poolManager : p.address;
    const note = poolOpeningNote(p, LAST);
    detail.card.setTitle(p.label, color);
    detail.card.setSubtitle([CHAIN_NAME[p.chain] + ' · ' + p.dex + ' · ' + p.coin + ' (' + FORK_DATA.coins[p.coin].fork + ') · ', explorerLink(EXPLORER[p.chain], explorerAddr),
      forkVenueLink(p) ? el('a', { class: 'venue-link', href: p.url, target: '_blank', rel: 'noopener' }, 'Open on ' + forkVenueLink(p).app, el('span', { html: ICON.ext, style: 'display:contents' })) : null,
      note ? el('span', { class: 'warn-note', style: 'margin-left:10px' }, el('span', { html: ICON.warn, style: 'display:contents' }), note.long) : null,
      p.caveat ? el('span', { class: 'warn-note', style: 'margin-left:10px', title: p.caveat }, el('span', { html: ICON.warn, style: 'display:contents' }), p.caveatShort || 'Read the note') : null]);
    const metrics = metricsFor(kindOf(p), false);
    const checked = new Set(['tvlUsd']);
    const redraw = (focusKey) => renderDetailChart(detail, metrics, checked, color, (key) => poolByEpochFor(p, key), redraw, focusKey);
    showView(detailHost, [listView, compareHost]);
    redraw();
  }

  function showCompare(metricKey) {
    const metric = compareMetrics.find((m) => m.key === metricKey);
    const ids = [...selected];
    const withMetric = ids.filter((id) => metricApplies(metric, FORK_DATA.pools.find((pp) => pp.id === id)));
    const series = withMetric.map((id, i) => {
      const p = FORK_DATA.pools.find((pp) => pp.id === id);
      return { name: p.label, color: colorVar((i % 7) + 1), byEpoch: poolByEpochFor(p, metricKey) };
    });
    compare.card.setTitle('Comparison: ' + metric.label);
    compare.card.setSubtitle(withMetric.length < ids.length ? (ids.length - withMetric.length) + ' of the selected venues don’t have this metric (it belongs to another table), so they get no line.' : '');
    renderCompareLegend(compare.card, series);
    showView(compareHost, [listView, detailHost]);
    showLines(compare.card, compare.resp, { lines: series, opts: { yFormat: metric.fmt, axisFmt: axisFormatFor(metric.fmt), ariaLabel: metric.label + ' by pool' } });
  }
})(); } catch (err) { console.error('renderPools failed:', err); }

// ---------- footer ----------
try { (function renderFooter() {
  $('forkFooter').innerHTML = FORK_DATA.footerHtml + '<p>Friendly fork venues data generated on ' + new Date(FORK_DATA.generatedAtTs * 1000).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC.</p>';
})(); } catch (err) { console.error('renderFooter failed:', err); }
}
