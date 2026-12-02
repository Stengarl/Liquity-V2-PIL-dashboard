# Liquity PIL Voting

Live dashboard: https://stengarl.github.io/Liquity-V2-PIL-dashboard/ — **refreshed every hour** by GitHub Actions.

A self-contained, single-file dashboard tracking Liquity V2's Protocol Incentivized
Liquidity (PIL) governance: BOLD distributed per epoch to each initiative, where that PIL flows,
the BOLD venues in four tables — DEX pools, lending markets, vaults and Liquity V2's own Stability Pools
(TVL, volume, fees, PIL and other incentives, lender APR, and for lending markets the
borrow side: amount borrowed, borrower incentives, net borrow APR; for Stability Pools, interest and
liquidation revenues in separate columns; each venue links to its own app, and
Aero BOLD/USDC also shows a live weekly projection of its AERO emissions),
every Liquidity Initiative that has ever received a PIL vote (vote share, bribes included). A second page,
"Friendly fork venues" (header tab, or `#forks`), covers the venues of the stablecoins of Liquity V2 forks
(feUSD, CDP, BD, USDaf, JPYdf) on Ethereum, HyperEVM, Flare and Base, in three tables like the BOLD page.

Every figure is sourced directly from onchain logs and each protocol's own free public API —
no paid data provider, no estimate where a real number could be read instead. Full
methodology, sources, and known limitations are in the page's own footer.

## How it updates

`.github/workflows/refresh.yml` runs at minute 17 of every hour (and on demand: Actions → Hourly refresh →
Run workflow):

1. restores the RPC cache and the fork raw-log cache (Actions cache);
2. `node dashboards/liquity-pil-voting/refresh.js --strict --github` — governance, BOLD venues, fork venues,
   site rates, splice into `dashboard.html`, headless-Chrome page check, then `_site/index.html`;
3. **publishes only if everything passed**: every step ok, no epoch lost since the last run, page check ok
   (no JS error, no `undefined`/`NaN`). Otherwise the site keeps its last good version and the run is marked failed
   (GitHub e-mails it);
4. commits the updated `data/` and `dashboard.html` to `main` (when they changed) and deploys `_site` to Pages.

Optional repository secrets `RPC_ETHEREUM`, `RPC_OPTIMISM`, `RPC_BASE`: private RPC URLs tried before the
public gateways (see `shared/chains.js`), for when the public ones rate-limit the runner.

## Layout

| Path | What |
|---|---|
| `dashboards/liquity-pil-voting/` | PIL page: fetchers, `data/`, `dashboard.html` (page + spliced data), `refresh.js` |
| `dashboards/fork-pools-dashboard/` | Friendly fork venues: fetchers, `data/`, `build.js`, `merge-into-pil.js` |
| `shared/` | step runner, transparent JSON-RPC cache, RPC list, page check, KyberSwap, keccak |
| `index.html` | last hand-published copy (no longer used once Pages builds from Actions) |

No npm dependency: Node 22 and a Chrome/Edge for the page check.

## Running locally

```bash
node dashboards/liquity-pil-voting/refresh.js --github   # ~2-10 min; writes _site/index.html
npx serve _site
```

The bot commits the data every hour: `git pull` before working here, and do not commit locally refreshed data
(`git restore dashboards` drops it).
