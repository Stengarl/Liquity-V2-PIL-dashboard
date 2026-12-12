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
const CHAIN_NAME = { ethereum: 'Ethereum', hyperevm: 'HyperEVM', flare: 'Flare', base: 'Base', optimism: 'Optimism', arbitrum: 'Arbitrum', sonic: 'Sonic' };
const EXPLORER = { ethereum: 'https://etherscan.io', hyperevm: 'https://hyperevmscan.io', flare: 'https://flare-explorer.flare.network', base: 'https://basescan.org', optimism: 'https://optimistic.etherscan.io', arbitrum: 'https://arbiscan.io', sonic: 'https://sonicscan.org' };
const isDex = (p) => p.isDex !== false;
const KIND_LABEL = { dex: 'DEX', lending: 'Lending', sp: 'Stability Pool' };
// Each venue's own page in its app (checked live 2026-11-04), as on the BOLD venues page: icon on the row, "Open on …"
// in the detail. The app name comes from the host; a venue without a page (the dead Aerodrome pool) gets no link.
const FORK_APP = { 'uniswap.org': 'Uniswap', 'curve.finance': 'Curve', 'enosys.global': 'Ēnosys', 'aero.xyz': 'Aero', 'hyperswap.exchange': 'HyperSwap',
  'prjx.com': 'Project X', 'hypurrfi.com': 'HypurrFi', 'usefelix.xyz': 'Felix', 'basedollar.org': 'Base Dollar', 'asymmetry.finance': 'Asymmetry', 'jpydf.com': 'JPY DeFi',
  'geckoterminal.com': 'GeckoTerminal', 'defillama.com': 'DefiLlama' };
const forkVenueLink = (p) => {
  if (!p.url) return null;
  const host = new URL(p.url).hostname;
  const app = Object.keys(FORK_APP).find((h) => host === h || host.endsWith('.' + h));
  return { url: p.url, app: app ? (host.startsWith('loans.') ? 'Ēnosys Loans' : FORK_APP[app]) : host };
};
const kindOf = (p) => p.kind || (isDex(p) ? 'dex' : 'lending');
const rowAt = (p, epoch) => p.epochRows.find((r) => r.epoch === epoch) || null;
const elapsedDays = (FORK_DATA.generatedAtTs - EPOCH_STARTS[CURRENT]) / 86400;


function poolByEpochFor(p, key) {
  const m = {};
  p.epochRows.forEach((r) => { m[r.epoch] = r[key]; });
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
  return r[m.key];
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

// ---------- type picker, date range, chart and table (src/range.js, inserted by build.js; 2026-12-10) ----------
/*FORK-RANGE*/

// ---------- footer ----------
try { (function renderFooter() {
  $('forkFooter').innerHTML = FORK_DATA.footerHtml + '<p>Friendly fork venues data generated on ' + new Date(FORK_DATA.generatedAtTs * 1000).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC.</p>';
})(); } catch (err) { console.error('renderFooter failed:', err); }
}
