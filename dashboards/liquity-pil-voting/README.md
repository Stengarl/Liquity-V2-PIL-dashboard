# Liquity PIL Voting — onchain dashboard

A home-made dashboard on the use of Liquity V2's PIL voting (Protocol Incentivized
Liquidity) and on the BOLD liquidity pools — a free alternative to Dune,
no API key, no paid service.

Published artifact: https://claude.ai/artifact/4MM2zFrYq9jHNpuLc8bY7X

Three parts: **PIL governance** (who votes for what), **BOLD venues** (DEX, lending, vaults, Stability Pools:
TVL, volume, revenue, APR, borrow side) and **Liquidity Initiatives** (votes, rewards, bribes per epoch), plus the
"Friendly fork venues" page produced by `../fork-pools-dashboard`.

## Live tracking (since 2026-12-05)

The "Epoch N in progress" card at the top of the page reads the chain itself (`live-core.js`, a single Multicall3 call):
votes of the current epoch, PIL accrued, TVL of the BOLD venues; and since 12-07 (v73) volume, LP fees and fee
APR of the current epoch for the 9 swap venues (`scanTrades`: Swap logs since the refresh's day, across epochs, incremental; `readPastDays` adds TVL and BOLD at the end of each day in between).
Since 12-10 (v75), the card only shows the votes: TVL and volume/LP fees **per day** go to the BOLD venues page (`pil-live` event), which extends its date ranges up to the latest block.
- **GitHub Pages copy**: reads a public RPC directly every 30 s, no backend.
- **claude.ai artifact**: its CSP blocks every outgoing request, so the card reads `live.json`, published next to
  `index.html` by the Claude scheduled task `pil-live-snapshot` (hourly, desktop app open:
  `node live-snapshot.js` then `publish_files` of `live.json` alone).
- After changing `live-core.js`: `node inline-live-core.js` (`LIVE-CORE` region of `dashboard.html`).

The full refresh below stays manual (the hourly GitHub Actions refresh was removed on 12-03). This folder lives
in the `Stengarl/Liquity-V2-PIL-dashboard` repo (junction from the old path): `git pull` before touching
the data.

## BOLD venues page: date ranges (since 2026-12-10)

Each venue is also measured **day by day** (UTC) with the same method as its epoch rows (`node fetch-daily.js`, 7 days = the epoch). The choice of type (DEX / lending / vaults / SP) and of range (1W, 1M, 3M, 6M, 1Y, All or two dates) drives the chart (metric of your choice) and the table. Beyond the last refresh, the live card sends TVL and volume/LP fees per day (logs) to the page. The first `fetch-daily.js` reads every day since May 2025 (long); after that the RPC cache answers except for new days.

## BOLD Strategies tab (since 2026-12-16, self-selecting since 2026-12-24)

`#strategies`: the tab holds 8 candidate strategies (`STRATS` in `strategies/strategies.js`) and shows only those that
work and pay: Straight deposit (the benchmark, always shown), Inverse Fixed Rate (FiRM), Ēnosys CDP/USDT0, and one per
friendly fork (feUSD, CDP, BD, USDaf, JPYdf). `verdict()` decides at each reading: +1 point of net APR over Straight
deposit on $10k, lender funded and not paused, nothing emptied (`VenuesApi.emptied`), coin within 2 % of its peg, rates
recent. No list to maintain by hand; to force one out, add `blocked: 'reason'` to its entry.
- **Live rates**: `LiveCore.readStrategies` (one Multicall3 per chain: Ethereum, Flare, Base, HyperEVM + DefiLlama prices)
  every 5 min on GitHub Pages; written into `live.json` by `live-snapshot.js` for the claude.ai artifact.
- **From the refresh only**: `../fork-pools-dashboard/data/strategy-base.json` (fork venues' last full epoch, rFLR budget and
  LP fees of CDP/USDT0; Ēnosys's API has no CORS). Older than 28 days, the rFLR budget takes CDP/USDT0 off the page.
- **Order and gas** (2026-12-24): lowest `risk` first, then net APR. Last leg of each strategy = gas, `GAS` units (measured from
  receipts, see the comments) × live `eth_gasPrice` × DefiLlama price of ETH / FLR / HYPE, one way in and out over a year.
- **See every verdict**: `StrategiesApi.shown` in the browser console.
- After a change to `strategies/`: `node splice-strategies.js` (also run by `refresh.js`). Methodology Part 3.

## Venue list: automatic discovery and retirement (since 2026-12-12)

Every `refresh.js` starts with `discover-venues.js` (~2.5 min, `--skip-discovery` to skip it, `--dry` when run
directly for a report that writes nothing). Rules in `lib-venue-status.js`:
- **Added**: any DEX pool (GeckoTerminal, by token address: BOLD on Ethereum / Optimism / Base / Arbitrum /
  Sonic, ysyBOLD, the 5 fork stablecoins) or any lending market / vault (DefiLlama yields) that is not already
  in the table and holds **≥ $20,000 (BOLD) / ≥ $10,000 (fork)**. Guards against fake TVLs: balance of the
  tracked token in the pool ≥ 10 % of the threshold (read onchain), otherwise (v4, Balancer: no balance of its own) 30-day volume ≥ 5 %
  of TVL. Excluded: wrappers (Convex, Stake DAO, Beefy, Yearn…), Stability Pools, venues already covered (`KNOWN_LLAMA`).
  Venues found go into `data/venue-registry.json` (source `auto`); `"status": "blocked"` set by hand = excluded for good.
- **Measurement**: `fetch-pools-auto.js` (BOLD; `--side=fork` for the forks, run by their `refresh-all.js`) — daily DefiLlama
  TVL and APY, daily GeckoTerminal volume, fees = volume × fee tier. The only data in the dashboard not read onchain.
- **Retirement**: a venue (manual or auto) whose daily TVL stayed under the threshold for the last 14 days,
  with no PIL received, leaves the tables (`splice-live-data.js` / the forks' `build.js`) and is listed under the table; it
  comes back by itself as soon as it goes back above. Its data stays in `data/` and it is still measured. An auto venue
  under the threshold for 90 days is no longer measured (`dropped`).
- Report: `data/venue-discovery-report.json`, `data/venue-status.json` (+ the forks' one); summary in the `refresh.js` report.

## Refreshing by hand: a single command

```
node refresh.js [--checked=kite,merkl] [--skip-forks] [--github]
```

~15 min with the forks (run it in the background). Backup in `backups/<timestamp>/` (without the forks' `data/raw`
cache), logs in `logs/<timestamp>/`, then a report of about twenty lines: steps ok/failed, epoch
settled or not, PIL, venue TVL before/after, APRs that moved by more than 2 pt on an already-known epoch,
site rates, Aero projection, Edge check. What remains is publishing `dashboard.html` (and `--github` writes
`<repo>/_site/index.html`, the GitHub Pages page, without committing; `--strict` = also fail if an epoch was lost).

- **Automatic site rates**: `fetch-site-rates.js` → `data/site-rates.json` (sBOLD `weekly_apr` from the Liquity
  API, Tangent = sum of the `currentAPR` of `api.tangent.finance/aprs`, Pendle `aggregatedApy − underlyingApy`).
  `apply-vault-site-rates.js` no longer has constants to edit.
- **Footer generated from the data**: `splice-live-data.js` embeds `SITE_RATES` (`lib-site-rates.js`), which the
  methodology reads. **No more footer patch every epoch.** Only the manual checks (HAI's KITE rate,
  Merkl campaigns) are dated, with `--checked=kite,merkl`.
- `check-page.js`: headless Edge check of the two pages (`../../shared/edge-check.js`).
- **RPC cache** (since 11-11, `../../shared/rpc-cache.js`, details in `../../shared/README.md`): every RPC response
  pinned to a past block is kept in `../.rpc-cache/`, and a refresh only asks again for new blocks.
  `RPC_CACHE=off` to do without it. The report gives the number of calls sent / served by the cache, and flags
  any epoch **lost** since the previous run (an RPC that returns `null` silently drops a row).
- RPC URLs: `../../shared/chains.js` (the only place to change if an RPC goes down).

## Files

| File | Role |
|---|---|
| `refresh.js` | the whole update in one command (see above) |
| `fetch-data.js` | part 1, governance (reads `Governance.initiativeStates` at the epoch's last block) → `data/pil-voting-data.json` |
| `fetch-pools-{curve,uniswap-v3,uniswap-v4,pendle,vaults,asymmetry,curve-optimism,inverse,liquity-sp,aero}.js` | part 2, one batch per protocol → `data/pools-<batch>.json`; all stop at the governance `generatedAt`, so run them **after** `fetch-data.js` |
| `fetch-liquidity-initiatives.js` | part 3, bribes → `data/liquidity-initiatives.json` |
| `fetch-site-rates.js` | sBOLD / Tangent / Pendle rates (API) → `data/site-rates.json` |
| `fetch-crv-gauge-emissions.js`, `fetch-convex-crv-attributable.js` | CRV per epoch of the Curve gauges; CRV attributable to Convex |
| `fetch-borrow-rates.js` | borrow side of the 5 lending markets → `data/borrow-rates.json` |
| `apply-vault-site-rates.js` | applies site rates + CRV to epochs ≥ 70 (Curve, vaults, Pendle) |
| `splice-live-data.js` + `lib-site-rates.js` | re-injects DATA / POOLS_DATA / LI_DATA / SITE_RATES into `dashboard.html`, computes the settled epoch |
| `lib-onchain.js` | RPC, block search by timestamp, ysyBOLD price, `pace()` |
| `check-page.js` | Edge check of the three pages (PIL, #forks, #methodology) |
| `splice-strategies.js` + `strategies/` | BOLD Strategies page (`#strategies` tab, since 2026-12-16): `STRATEGIES` regions of `dashboard.html`, rerun after a change to `strategies/` |
| `splice-venues.js` + `venues/` | BOLD venues page (`#venues` tab, since 2026-12-10): `VENUES` regions of `dashboard.html`, rerun after a change to `venues/` |
| `discover-venues.js` + `lib-venue-status.js` + `fetch-pools-auto.js` | venue list: discovery (GeckoTerminal + DefiLlama → `data/venue-registry.json`), generic measurement of auto venues, retirement rule (see above) |
| `fetch-daily.js` + `lib-period.js` | **daily** venue rows (`--daily` on each batch → `data/daily/`, then `data/daily-venues.json` = DAILY_DATA) for the date ranges of the BOLD venues page; run by `refresh.js`; `--build-only` = only repackages |
| `fetch-bold-balances.js` | BOLD held by each DEX pool at the end of each day, read onchain (v4: positions replayed from events) → `data/daily/bold-balances.json`, the "BOLD amount" column; run by `fetch-daily.js`, finished days are kept |
| `splice-methodology.js` + `methodology/` | Methodology page (`#methodology` tab): `METHOD` regions of `dashboard.html`, rerun after a change to `methodology/` |
| `live-core.js`, `live-snapshot.js`, `inline-live-core.js` | Live card: shared onchain reader (page + Node), `live.json` for the artifact, injection into `dashboard.html` |
| `make-preview.js` | `_preview.html` = page wrapped like the Artifact (this is the GitHub repo's `index.html`) |
| `dashboard.html` | the published page; its `FORK-VENUES` regions come from `../fork-pools-dashboard/merge-into-pil.js` |
| `backups/`, `logs/` | latest backup and last two `refresh.js` logs (the rest in `../../_archive/`) |

**Never regenerate the page from a template**: the old `build.js` + `dashboard-template.html` (archived)
produced an outdated version. The page evolves through `splice-live-data.js` (data) and, for the code, through
targeted edits of `dashboard.html`.

## Pitfalls

- **"Settled" epoch**: an epoch's PIL is only complete once every qualified initiative has claimed or can claim;
  otherwise `splice-live-data.js` leaves the cards on the previous epoch (`DATA.pendingClaimsEpoch`).
- **Right after Thursday 00:00 UTC**: `fetch-data.js` reads the allocation from the contract, no need to wait for the Liquity API.
- **HAI's KITE rate** (Curve HAI/BOLD, Optimism): constant at the top of `fetch-pools-curve-optimism.js` (50/day), to
  recheck on tally.xyz/gov/hai, then `refresh.js --checked=kite`. Same for Merkl (`--checked=merkl`).
- **Aero projection**: 24-hour average (the emission cap jumps after each swap); rerun `fetch-pools-aero.js`
  just before publishing for a fresh projection.
- **GitHub copy** (Stengarl/Liquity-V2-PIL-dashboard): `refresh.js --github` writes
  `index.html`; commit + push only on request.
- Full history of versions, decisions and per-pool sources: `CHANGELOG.md`.

## Sources and method

Details per part and per pool in `METHODOLOGY.md`; version history in `CHANGELOG.md`.

## Known limitations

- The PIL qualification threshold (2 %) is recomputed epoch by epoch on the total actually
  counted that epoch — a reasonable approximation of the contract's `calculateVotingThreshold`,
  not a bit-for-bit replay of its exact historical state.
- Only one initiative (`Test initiative (do not vote)`) has never received a vote — expected,
  given its name.
- Pool volume: ~$1 peg assumed for the non-USDC sides (BOLD, LUSD, avUSD, USDaf,
  fxUSD) when no USDC side is available in the pair. Reasonable for
  stablecoins but not exact if one of them depegs significantly.
- "Other incentives" is derived (reward APY − known PIL), not observed directly like
  the rest — treat it with more caution than the other columns. On Curve BOLD/USDC in
  particular, this residual is $0 on almost every epoch (69/71) — probably a
  blind spot of the DefiLlama API on that specific gauge rather than a real absence of incentives,
  hence "Revenue / $1 PIL" being hidden on the "Bribes BOLD/USDC" row of part 3 most of the
  time: better to show nothing than divide by a residual known to be unreliable.
- Part 3: initiatives with no pool tracked in part 2 (Gyroscope, SMARDEX, Ekubo, DeFi
  Collective, Balancer Boosted) show "—" for TVL/Vol/APR — not covered by the initial list
  of 16 pools, not a missed join.
