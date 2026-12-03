# Liquity PIL Voting

Live dashboard: https://stengarl.github.io/Liquity-V2-PIL-dashboard/ — refreshed by hand, at least once per epoch.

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

By hand, from a local clone:

1. `node dashboards/liquity-pil-voting/refresh.js --github` — governance, BOLD venues, fork venues, site rates,
   splice into `dashboard.html`, headless-Chrome/Edge page check, then `_site/index.html`. Rerun it if a public
   RPC rate-limits a step: what already succeeded is cached, so the rerun picks up where it stopped;
2. copy `_site/index.html` over `index.html`, commit `dashboards/` and `index.html` to `main` and push;
   Pages serves `index.html` from the branch.

Optional environment variables `RPC_ETHEREUM`, `RPC_OPTIMISM`, `RPC_BASE`: private RPC URLs tried before the
public gateways (see `shared/chains.js`).

## Layout

| Path | What |
|---|---|
| `dashboards/liquity-pil-voting/` | PIL page: fetchers, `data/`, `dashboard.html` (page + spliced data), `refresh.js` |
| `dashboards/fork-pools-dashboard/` | Friendly fork venues: fetchers, `data/`, `build.js`, `merge-into-pil.js` |
| `shared/` | step runner, transparent JSON-RPC cache, RPC list, page check, KyberSwap, keccak |
| `index.html` | the published page (served by GitHub Pages from `main`) |

No npm dependency: Node 22 and a Chrome/Edge for the page check.

The hourly GitHub Actions refresh was removed on 2026-12-03: public RPCs kept rate-limiting it.
