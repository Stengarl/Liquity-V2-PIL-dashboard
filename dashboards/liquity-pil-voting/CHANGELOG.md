# Liquity PIL Voting — history (CHANGELOG)

Release notes and method decisions, oldest first, moved out of the README on 2026-11-11
(the README only keeps the how-to). The commands quoted here predate `refresh.js`: some files
(`build.js`, `fetch-pools-velodrome.js`, `patches/`) are now in `../../_archive/`.


> **⚠️ Current pipeline (since 09-24): `dashboard-template.html` + `build.js` lag behind the
> published artifact.** A series of edits (English, custom font, sortable cards, removed-initiatives
> filter, JS hardening) was made directly on the Artifact and never carried back
> into the template. **Do NOT run `node build.js` to refresh the data** — it would regenerate
> an obsolete version and overwrite all of that. Instead: run the usual `fetch-*.js`, then
> `node fetch-crv-gauge-emissions.js` (CRV emissions per epoch, read onchain), then
> `node apply-vault-site-rates.js` (corrects the 5 vaults + Curve's CRV with the current rates
> of the external sites), then `node splice-live-data.js` (re-injects the fresh data directly
> into `dashboard.html` without touching the rest, and computes the "settled" epoch — see below).
> Full details in the project memory (`project_liquity_pil_voting.md`, passes of 09-24, 09-29
> and 10-01).
>
> **Since 10-05, 18 pools**: `fetch-pools-curve-optimism.js` (Curve HAI/BOLD on Optimism →
> `data/pools-curve-optimism.json`) and `fetch-pools-asymmetry.js` (USDaf's ysyBOLD branch →
> `data/pools-asymmetry.json`). Both stop at the `generatedAt` of `data/pil-voting-data.json`:
> run them **after** `fetch-data.js`. Nothing to update by hand for USDaf (ysyBOLD yield read
> onchain); for HAI/BOLD, the KITE rate (50/day, HAI governance) is a constant at the top of the script,
> to recheck on tally.xyz/gov/hai if a new proposal passes. `splice-live-data.js` merges
> every `data/pools-*.json` by itself.
>
> **Since 10-13, 19 pools**: `fetch-pools-inverse.js` (Inverse Finance's FiRM ysyBOLD market,
> `0xa956…f02d` → `data/pools-inverse.json`), also pinned to the `generatedAt` of
> `data/pil-voting-data.json` → run it **after** `fetch-data.js`. TVL = ysyBOLD in the escrows (ysyBOLD
> transfers, checked = `balanceOf`) × ysyBOLD price; "LP fees" = ysyBOLD yield measured onchain, in
> daily steps; "Other incentives" = BOLD from the Merkl FIRM_DEBT campaigns (funded by Inverse, not
> PIL), terms read from the Merkl API, amounts recomputed from the onchain DOLA debt (MAX_APR rule) and
> cross-checked with the amounts accrued by Merkl when they cover the snapshot. Nothing to update by
> hand; a new Merkl campaign on this market is picked up automatically. First deposit on
> 2026-10-13 09:52 UTC; first filled row at the 10-15 refresh (epoch 75: TVL $1.04M,
> APR 7.1 % on the time-weighted TVL). `node fetch-pools-inverse.js --live --out=<file>` ignores the
> snapshot (checks only). Page patch: `patches/inverse-firm-2026-10-13.js` (one-off).
>
> **Since 10-22 (v30): three tables (DEX / Lending / Vault) and the borrow side.** New batch
> `fetch-borrow-rates.js` → `data/borrow-rates.json` (gross borrow rate + debt per epoch of the 5 lending
> markets: Euler eBOLD-1 `interestRate()`, Tangent `irCheckpoints` from its IRCalculator, Flexmeow
> `total_weighted_debt/total_debt`, Asymmetry ActivePool, Inverse = DefiLlama DBR price), pinned to the snapshot →
> run it **after** the pool batches; `splice-live-data.js` requires it (error if missing) and flags these pools
> `borrowSide`. `fetch-pools-inverse.js` now files the Merkl BOLD as `incentivesBorrowersUsd` (no longer as
> "Other incentives") and adds `avgDebtUsd`; the lender APR no longer includes this Merkl (ep. 76: 7.1 % → 4.2 %).
> The page computes Borrow APR = gross rate − (PIL + borrower incentives) × 52 / debt. Page patch:
> `patches/lending-tables-2026-10-22.js` (one-off). Backups: `dashboard.html.v29-before-lending-tables.bak`,
> `*.v29.bak`, `data-backup-2026-10-22/pools-inverse.before-borrow-side.json`.
>
> **Since 10-22 (v32), 16 pools: Velodrome BOLD/USDC, Velodrome BOLD/LUSD and Aerodrome BOLD/USDC removed** (Aero.xyz has
> launched, these pools are outdated; the Aero.xyz pools will be added once they are big enough). `data/pools-velodrome.json`
> moved to `data-retired/pools-velodrome.2026-10-22.json` → **no longer run `fetch-pools-velodrome.js`** (it would recreate the file and
> `splice-live-data.js` would bring the 3 pools back). Page patch: `patches/remove-velo-aero-2026-10-22.js` (one-off). Backup:
> `dashboard.html.v31-before-velo-removal.bak`.
>
> **v36 (10-29, same day)**: "Vote share evolution" chart removed (the BOLD-per-epoch chart has a % mode); Incentive flows
> opens on the last settled epoch; Borrow APR colored by the text only; **live weekly projection of the xAERO** of Aero BOLD/USDC
> (`incentivesProjection` in `fetch-pools-aero.js`: the voter's `projectedCumulativeRewardShare(gauge)` over the last hour before the current
> block × 7 d, today's xAERO price, the pool's TVL at that block) shown under the measured values ("≈ … live"), outside sorting/ranking. Rerun
> `fetch-pools-aero.js` just before publishing for a fresh projection. Patch: `patches/v36-layout-aero-projection-2026-10-29.js`.
> **v37 (10-29)**: the projection now averages over **24 h** (`PROJECTION_WINDOW_S` = 86,400). Aero's emission cap
> is recomputed every ~10 min, jumps after each swap and falls back to the floor within a few hours: the 1 h window
> had landed on a spike (490 xAERO/week, against 108 over 24 h). Dashboard text adapted by
> `patches/aero-projection-24h-2026-10-29.js`. Backups: `*.v36.bak`, `dashboard.html.v36-before-proj24h.bak`.
>
> **Since 10-29 (v35): Aero BOLD/USDC added, Euler Liquity Hub BOLD removed, links to the apps.** New batch
> `fetch-pools-aero.js` → `data/pools-aero.json` (Aero.xyz CL pool 0x82CC…5362 on Ethereum, not on DefiLlama: TVL = the pool's BOLD+USDC
> balances, APR on time-weighted TVL; LP fees = unstaked share, 100 % staked → 0; incentives = xAERO
> accrued by the stakers, `earned()` end − start + claim/deferred emissions, cross-checked with the voter's
> `projectedCumulativeRewardShare`), pinned to the snapshot → run it **after** `fetch-data.js`. Euler eBOLD-1 (~$500 left) removed at the source:
> `fetch-pools-vaults.js`, `fetch-borrow-rates.js` (its rate is still read for the esBOLD-1 borrowers) and `apply-vault-site-rates.js`.
> Links: `VENUE_URL` in the page (provided by the team; Asymmetry and Inverse without a link). Page patch:
> `patches/epoch77-aero-links-2026-10-29.js` (one-off, epoch 77 + footer). Backups: `data-backup-2026-10-29/`,
> `dashboard.html.v34-before-epoch77.bak`, `*.v34.bak`; logs `logs-2026-10-29/`.
>
> **Refresh of 10-15 (epoch 75, v28)**: `mainnet.base.org` answered `-32011 request limit
> reached` to every call → `fetch-pools-velodrome.js` now reads Base through the public Tenderly gateway
> (`gateway.tenderly.co/public/base`, 1,000 blocks per `eth_getLogs`, concurrency 3, -32011 added to the
> retried codes). Euler esBOLD-1 now only shows its "Lending APY" (0.00 %): the rate applied is
> now sBOLD's own yield (`api.liquity.org` `sBOLD.weekly_apr`), see
> `apply-vault-site-rates.js`. Footer patch: `patches/epoch75-footer-2026-10-15.js` (one-off).
> Backups: `data-backup-2026-10-15/`, `dashboard.html.v27-before-epoch75.bak`, `*.v27.bak`.
>
> **Refresh of 10-22 (epoch 76, v29)**: pipeline unchanged, no RPC down. Rates: Euler eBOLD 0.70 %, sBOLD 4.62 %, Tangent "Current vAPR" 6.05 %, Pendle +0.11 pt, KITE 50/day (no HAI proposal since 10-14). Footer patch: `patches/epoch76-footer-2026-10-22.js` (one-off). Backups: `data-backup-2026-10-22/`, `dashboard.html.v28-before-epoch76.bak`, `*.v28.bak`; logs `logs-2026-10-22/`.
>
> **"Settled" epoch (since 10-01)**: an epoch E's PIL only appears onchain once
> every qualified initiative has gone through `claimForInitiative`, a *manual* call made during epoch
> E+1 (hours to days after the close). As long as `claims < qualified initiatives`, the epoch is
> "pending": `splice-live-data.js` writes `DATA.latestSettledEpoch` (= E−1) and
> `DATA.pendingClaimsEpoch` (= E), the page's cards/ranks read `SETTLED_EPOCH` instead of
> `latestCompletedEpoch`, and bar E of the BOLD chart is faded. Rerunning the pipeline once
> the claims are in switches the cards to E without changing anything else. To remember: **a
> refresh made right after a Thursday 00:00 UTC will not move the cards forward**.
>
> **Refreshing right after the Thursday 00:00 UTC rollover (since 10-08)**: the Liquity API is
> rebuilt every hour (GitHub Action, ~:08-:30) and misses the latest vote changes
> for ~1.5 h. `fetch-data.js` therefore reads the allocation directly from the contract
> (`Governance.initiativeStates`) at the last block of the epoch that just ended and at the current
> block, and takes `latestCompletedEpoch` from the clock. Validated: identical to the wei to the contract's vote
> snapshot. No more need to wait for the API.
>
> **"Site" rate sources** (to recheck on every pass, constants at the top of
> `apply-vault-site-rates.js`): Euler (`app.euler.finance/lend/<addr>?network=1`, Supply APY),
> Tangent (`app.tangent.finance/<market>/deposit-borrow`, "Collateral vAPR"), Pendle
> (`api-v2.pendle.finance`, `aggregatedApy − underlyingApy` floored at 0). Curve's CRV is no longer a
> site rate: `fetch-crv-gauge-emissions.js`. **Flexmeow is no longer a site rate since 10-06**:
> TVL = ysyBOLD collateral × ysyBOLD price in BOLD, yield = rise of that price measured onchain
> (`ysyBoldPriceAt` in `lib-onchain.js`, same method as the USDaf branch). `fetch-pools-vaults.js`
> also stops at the governance `generatedAt` since 10-06 → run it after `fetch-data.js`.

> **Since 11-04 (v42), 4th table "Stability Pools": Liquity V2's 3 SPs** (ETH `0x5721…f9bf`, wstETH `0x9502…e56b`,
> rETH `0xd442…8695`). Batch `fetch-pools-liquity-sp.js` → `data/pools-liquity-sp.json` (`kind: "sp"`), pinned to the snapshot →
> run it **after** `fetch-data.js`; it reuses `../fork-pools-dashboard/scripts/{lib,epochs,keccak}.js` (RPC, Ethereum epoch-block
> cache) and caches its mints in `data/raw-sp-ethereum.json` (incremental, ~41k mints). TVL = `getTotalBoldDeposits()`
> (BOLD at $1); yield = BOLD **minted** to the SP (`Transfer` from 0x0) + Δ `ActivePool.calcPendingSPYield()` over the epoch,
> filed as `feesUsd`; liquidation gains not counted (`spCollBalance` in the detail). Epoch 77: $22.6M, $20.8k of yield,
> 4.5–5.5 % APR. Page: `poolCategory` → 'sp', PIL/Other/Total/Rev-per-PIL metrics excluded (`only`), `sp` labels, colors of the
> existing pools unchanged (SPs ranked after them for the 7 colors), links liquity.app/earn/<branch>. Patch:
> `patches/liquity-sp-2026-11-04.js` (one-off, limited to the part before `const FORK_DATA = `). Backup: `dashboard.html.v41-before-liquity-sp.bak`.
> Same day: **"Open on …" links for every fork venue** (see the README of `../fork-pools-dashboard`).

> **Since 10-26 (v33), "Friendly fork venues" section** under the BOLD venues: pools of the fork stablecoins
> (feUSD, CDP, BD, USDaf, JPYdf). It is produced by `../fork-pools-dashboard/` and injected by
> `node ../fork-pools-dashboard/merge-into-pil.js` into three `<!-- FORK-VENUES:… -->` marked zones (see the README
> of that folder). `splice-live-data.js` doesn't touch it; rerun the merge after every refresh of the forks.

Three parts, one dashboard:
1. **PIL governance** — who votes for what (`fetch-data.js`)
2. **BOLD pools** — TVL/volume/fees/revenue per pool, built protocol by protocol
   (`fetch-pools-<protocol>.js`, one file per batch)
3. **Liquidity Initiatives** — one card per initiative, epoch-by-epoch detail (vote %, rewards,
   bribes received/sent), reusing the stats of part 2 (`fetch-liquidity-initiatives.js`)

Parts 2 and 3 are browsed as full-width clickable rows (one per pool / per initiative,
TVL + APR or Vote % + Rewards as a preview, no chart on the row itself) rather than as a
table. Clicking a row opens its detail: a single chart, with a list of checkable metrics
just above it (one checked = axis in real units; several = normalized
to 0-100% of their own range to stay comparable despite different units, the real
value staying readable on hover). Checking several rows brings up an equivalent
comparison tool, but across pools/initiatives on a single metric of your choice.

The full methodology (sources, formulas, known limitations) is folded by default at the bottom of the
page, expandable through a simple `<details>`.


## Refreshing the data

```bash
node fetch-data.js              # part 1: governance -> data/pil-voting-data.json
node fetch-pools-curve.js       # part 2, Curve batch -> data/pools-curve.json
node fetch-pools-velodrome.js   # part 2, Velodrome/Aerodrome batch -> data/pools-velodrome.json
node fetch-pools-uniswap-v3.js  # part 2, Uniswap v3 batch -> data/pools-uniswap-v3.json
node fetch-pools-uniswap-v4.js  # part 2, Uniswap v4 batch -> data/pools-uniswap-v4.json
node fetch-pools-pendle.js      # part 2, Pendle batch -> data/pools-pendle.json
node fetch-pools-vaults.js      # part 2, non-DEX vaults batch -> data/pools-vaults.json
node fetch-liquidity-initiatives.js  # part 3: bribes -> data/liquidity-initiatives.json
node fetch-crv-gauge-emissions.js # CRV/week per epoch (GaugeController) -> data/crv-gauge-emissions.json
node fetch-borrow-rates.js       # borrow rate + debt of the lending markets -> data/borrow-rates.json (after the pool batches)
node apply-vault-site-rates.js   # site rates + CRV per epoch -> patches data/pools-*.json in place
node splice-live-data.js         # re-injects the data into dashboard.html (NOT build.js, see ⚠️)
```

(`node build.js` = old pipeline, **do not use** until `dashboard-template.html` has
been resynced with the artifact.) Then republish `dashboard.html` through the Artifact tool (same
URL, new version). `fetch-pools-velodrome.js` no longer rescans Base's whole history since
10-08 (public Base RPCs cap `eth_getLogs`: 500 blocks on mainnet.base.org, which then
blocked our calls on 10-15; 1,000 on Tenderly, used since): it takes the already
finished epochs from the previous `data/pools-velodrome.json` and only scans what follows (~3 min for a
week). Don't delete that file before rerunning it, or it falls back to a full scan
(~33,000 calls). The other batches take a few seconds to a minute and can run in
parallel (separate output files).

## Files

- `fetch-data.js` — part 1: collection + computation (onchain vote formula
  `votes(t) = LQTY*t - offset`, 2 % threshold, unregistered initiatives excluded from the
  denominator)
- `fetch-pools-curve.js` — part 2, Curve batch: TVL + onchain volume/fees + PIL join
- `fetch-pools-velodrome.js` — part 2, Velodrome/Aerodrome batch: same + staked/gauge ratio +
  real VELO/AERO emission rate
- `fetch-pools-uniswap-v3.js` — part 2, Uniswap v3 batch: same + historical `feeProtocol`
- `fetch-pools-uniswap-v4.js` — part 2, Uniswap v4 batch: singleton PoolManager, indexed poolId,
  PIL checked via `UNIV4_POOL_ID()`
- `fetch-pools-pendle.js` — part 2, Pendle batch: Pendle's own API (no log scan)
- `fetch-pools-vaults.js` — part 2, non-DEX vaults batch (Euler×2, IPOR, Tangent, Flexmeow):
  TVL + revenue from reading historical state, no events; PIL join checked for IPOR
- `fetch-liquidity-initiatives.js` — part 3: scan of `DepositBribe`/`DepositIntoVotium` on the
  initiatives that implement them -> `data/liquidity-initiatives.json`
- `lib-onchain.js` — helpers shared by `fetch-pools-vaults.js` and
  `fetch-liquidity-initiatives.js` (block search by timestamp in particular); the DEX scripts
  deliberately stay self-contained
- `fetch-crv-gauge-emissions.js` — CRV/week emissions of the tracked Curve gauges, per epoch ≥ 70
  (`CRV.rate() × gauge_relative_weight × 7 d`, at each epoch's block) + DefiLlama spot CRV price
  -> `data/crv-gauge-emissions.json` (deliberately outside the `pools-*.json` pattern). Replaces the
  flat CRV rate copied by hand: gauge weights change every Thursday 00:00 UTC, right on
  the epoch boundary (BOLD/USDC: 3,432 CRV ep. 70 → 2,091 ep. 73 → 2,790 ep. 74).
- `apply-vault-site-rates.js` — reads that file + the site-rate constants, patches
  `data/pools-curve.json` / `pools-vaults.json` / `pools-pendle.json` (epochs ≥ 70)
- `splice-live-data.js` — injects the data into the live `dashboard.html` + computes
  `latestSettledEpoch` / `pendingClaimsEpoch`
- `data-backup-2026-09-29/` — copy of the `data/*.json` + `dashboard.html` from before the 10-01 pass
  (can be deleted)
- `build.js` — merges `data/pil-voting-data.json` + every `data/pools-*.json` +
  `data/liquidity-initiatives.json`, injects into `dashboard-template.html` -> `dashboard.html`
- `dashboard-template.html` — template with placeholders `__PIL_DATA_JSON__` /
  `__POOLS_DATA_JSON__` / `__LI_DATA_JSON__`
- `dashboard.html` — generated file, published as is
- `data/pil-voting-data.json`, `data/pools-*.json`, `data/liquidity-initiatives.json` —
  raw datasets (reusable in Excel/Sheets)
- `.claude/launch.json` (at the root of `ARTIIIIIIIICLES/`) — serves `liquity-pil-voting/`
  locally on `:5173` to preview before publishing (`serve`)


## 2026-11-12 — Vol/TVL of recent pools, free period on Incentive flows

- **Vol/TVL**: a pool younger than 30 days (2 to 4 epochs, e.g. Aero BOLD/USDC since epoch 77) had no
  ratio (it needed 5 epochs). Its cumulative volume is now scaled to 30 days: total × (30/7) ÷ number of epochs
  (Aero BOLD/USDC epoch 79: 11.6×). Computed in the page ("30-day volume precompute" block), outside the splice zone.
- **Incentive flows**: 4th button "Custom…" → two From / To lists (start/end dates of each settled epoch)
  + a "Single epoch" button. Dates are rounded to whole epochs (PIL is paid per weekly epoch).
  `buildFlowModel` now accepts a range `[e0, e1]`.
- Backup before the change: `dashboard.html.before-flows-period.bak`.

## v57 — 2026-11-16 · BOLD venues: "Epoch N so far" switch
- The BOLD venues tables get an **Epoch 79 / Epoch 80 so far** switch, like Friendly fork venues: the epoch in progress shows volume, fees, interest, liquidations and incentives so far, APR annualized over the days elapsed, TVL at the snapshot (note under the switch).
- Data: flat weekly figures are pro-rated to the days elapsed on the epoch in progress (CRV emissions and site rates in `apply-vault-site-rates.js`, KITE in `fetch-pools-curve-optimism.js`), so that row is "so far" everywhere.
- Page: 30-day volume counts the epoch in progress for its elapsed days (also for young pools); APR / borrower-incentive APR of that epoch annualized over the elapsed days (rows with a time-weighted TVL/debt, Aero and Inverse, already were). Hover on a Stability Pool's liquidation revenue = count, collateral received, BOLD absorbed.

## v58 — 2026-11-16 · Aero BOLD/USDC: staked or unstaked APR
- An Aero LP either stakes (xAERO, its swap fees go to the voters) or not (swap fees, no xAERO). The APR column no longer blends the two: it shows the better option, labelled `staked` / `unstaked`, both in the hover. Staked APR = xAERO / (time-weighted TVL × staked share at the epoch's end); unstaked APR = all swap fees / time-weighted TVL. Epoch 79: 13.3 % unstaked (staked 12.5 %); epoch 80 so far: 20.3 % unstaked (staked 13.7 %).
- Live projection now on the staked TVL: ≈ 10.9 % staked (was 8.8 % on the whole TVL).
- The LP fees / Other inc. / Total rev. columns stay pool-wide (what the unstaked LPs, resp. the stakers, earned together).

## v60 — 2026-11-19 · Epoch 80 settled, sBOLD removed
- Epoch 80 (12/11 → 19/11) settled: PIL 114,601 BOLD (9,424 in ep 79), 5 qualifying initiatives; SP wstETH $325k of interest in the epoch.
- **sBOLD drained on 2026-11-18 12:32 UTC** (Ethereum block 26441965, one tx from 0x1adf…0709: totalAssets ~$3.4M → $15k, share price → 0; api.liquity.org `sBOLD` = null). Removed: Euler Liquity Hub sBOLD (esBOLD-1, vault + borrow-side reader) and Pendle sBOLD (`fetch-pools-pendle.js` out of `refresh.js`, data moved to `_archive/data-retired-sbold-2026-11-19/`). `fetch-site-rates.js` reads only Tangent now (sBOLD/Pendle history kept in `data/site-rates.json`). Page methodology texts updated.

## v61 — 2026-11-19 · IPOR lender revenues can be negative
- IPOR Liquity ETH Carry showed **$0** of lender revenues for epoch 80: the vault's share price fell (0.978035 → 0.977604 WETH/share), and `fetch-pools-vaults.js` floored the residual (share-price growth − PIL) at 0. The floor is gone: epoch 80 = **−$7,734** lender rev., $2,335 PIL, **−$5,399** total, −2.3× per $ of PIL, −2.3 % APR; epoch 81 so far −$2,482.
- This also un-floors 15 earlier epochs (44–64, 68: largest −$8,630 in epoch 62), so cumulative IPOR figures and the IPOR Carry Vault's revenue per $ of PIL drop accordingly.
- Page: `money()` writes negatives as `−$7,734` (was `$-7,734`); hover on a negative lender revenue splits share-price loss and PIL; IPOR methodology text says so. Backups: `fetch-pools-vaults.js.before-negative.bak`, `dashboard.html.before-negative.bak`. Artifact not republished.

## v68 — 2026-12-03 · PIL counted in the epoch it is paid out
- The PIL gathered during epoch N is voted during N, claimed by the initiative (`claimForInitiative`, forEpoch = N) and paid out to LPs / lenders during N+1. BOLD venues rows used to carry N's `boldClaimed` on epoch N; `lib-pil.js` (`pilReceivedByEpoch`) now shifts it to N+1 in the 7 fetchers that join PIL (Curve, Uniswap v3/v4, vaults incl. IPOR, Asymmetry, Curve HAI/BOLD, Inverse).
- The epoch in progress counts the elapsed share of N−1's PIL (like CRV and site rates), annualized by the page. Curve BOLD/USDC: ep 82 = 49,943 BOLD (voted in 81; was 6,018), ep 83 so far = 441 BOLD (7.3 % of 6,018). IPOR lender rev. = share-price growth − previous epoch's PIL.
- Methodology text gets a "Timing" sentence; the "so far" note no longer says PIL reads $0.

## v69 — 2026-12-05 · Live card: the epoch in progress, read from the chain
- New card at the top of the PIL page, "Epoch N in progress", modelled on boldbot.io's "updated X ago · block N": PIL accrued so far (+ pace for the full epoch), voting / epoch countdowns, qualifying initiatives, live vote shares with the 2 % threshold and each initiative's PIL so far, and the TVL of the BOLD venues now vs the last refresh.
- `live-core.js` = one Multicall3 `eth_call` at the latest block (~0.2 s): `Governance.globalState()` + `initiativeStates(x)` (votes counted at the epoch end, LQTY × end − offset, over the counted total: shares sum to 100 %), `getInitiativeState(x)` (last epoch's PIL not yet claimed), BOLD `balanceOf(Governance)` (PIL so far = balance − unclaimed), Curve `balances(i)`, Uni v3 / Aero token balances, SP `getTotalBoldDeposits()`, IPOR `totalAssets` × Chainlink ETH/USD, Tangent `totalCollateral`, Flexmeow / Asymmetry collateral × ysyBOLD price. Checked at the 12-03 refresh block: Curve BOLD/USDC 10.56M (DefiLlama 10.58M), SP ETH 6,734,550 and Aero BOLD 513,577 = the refresh exactly. Uniswap v4, Inverse FiRM and Curve HAI/BOLD keep the refresh TVL (marked *).
- Two sources: the GitHub Pages copy reads public RPCs from the browser every 30 s ("Live · block … · 3 s ago"); the claude.ai artifact cannot (its CSP blocks outside requests), so it falls back to `live.json` published beside index.html ("Snapshot · … · Live version ↗"), written by `live-snapshot.js` and republished hourly by the Claude scheduled task `pil-live-snapshot` (Claude desktop app, runs while the app is open).
- `inline-live-core.js` copies live-core.js into dashboard.html (region `LIVE-CORE`, untouched by splice / fork merge); the render code sits after `function assert(`, so refreshes keep it.

## v70 — 2026-12-05 · Explanatory texts removed
- At the user's request: Live card subtitle and method note, the "Threshold" / "Counted votes" sub-lines, the BOLD venues category notes, venue counts and the settled / so-far table note (PIL page only; the fork page keeps its own).

## v73 — 2026-12-07 · Live card: trading so far this epoch
- New table under the live card: "BOLD venues: trading so far this epoch", per swap venue (Curve BOLD/USDC, BOLD/LUSD, BOLD/avUSD, fxUSD/USDC/USDaf/BOLD, HAI/BOLD on Optimism, Uniswap v3 BOLD/USDC, v4 BOLD/USDC and BOLD/ETH, Aero BOLD/USDC): volume so far, pace (× 7 days ÷ days elapsed) vs the last full epoch of the refresh, LP fees so far, fee APR (annualized over TVL now). Header line: total volume, total pace vs last epoch.
- `LiveCore.scanTrades` reads the venues' swap events (`eth_getLogs`) from the epoch's first block, same decoding and fee rules as the refresh fetchers, at the pools' current fee settings (Curve `fee()` / HAI `dynamic_fee(0,1)` × (1 − admin_fee), Uni v3 fee tier − feeProtocol, Uni v4 per-swap fee − PoolManager slot0 protocolFee, Aero fee × unstaked share). Checked against the refresh: epoch 82 and epoch 83 up to 12-03 12:18 give the same swap counts, volumes and fees on all 9 venues (Aero LP fees differ: staked share now vs at the epoch's end).
- Incremental: the page keeps the scan state in localStorage (`pil-live-trades-v1`) and reads only new blocks every 30 s (cold scan of a week ≈ 25 s); the last 3 blocks (Optimism 15) are left out. Log RPCs: MEV Blocker, Tenderly, publicnode (recent blocks only) on Ethereum, 10k-block windows; Tenderly, mainnet.optimism.io on Optimism, 40k windows (drpc's free plan stops at 100 blocks).
- `live-snapshot.js` adds `trades` to `live.json` (~30 s), so the artifact shows the hourly figures.

## v74 — 2026-12-07 · Methodology tab (boldbot-style)
- "Methodology" is now a third header tab (`#methodology`), next to PIL voting and Friendly fork venues; the footer "Methodology" fold is gone.
- New page: lead + key figures + key terms, then 9 numbered sections (where PIL comes from, votes and the 2 % threshold, timing N → N+1, venue revenue and APR, lending/vaults/SPs, initiatives and bribes, live card, forks, pipeline), each a short text with one figure. Figures read the data: the last settled epoch's votes vs the threshold, a worked revenue example (top DEX venue of that epoch), fork coins and venue counts.
- The old detailed bullets (PIL and forks) are kept, folded under "Technical notes, venue by venue" at the end of the page.
- Source: `methodology/page.css|html|js`, spliced by `splice-methodology.js` (regions `METHOD:CSS/PAGE/SCRIPT`). Tab and switcher in `../fork-pools-dashboard/merge-into-pil.js`. CSS gotcha: an `<!-- … -->` region marker inside `<style>` invalidates the next rule, hence `.m-css-guard {}` first.

## v75 — 2026-12-10 · BOLD venues page: daily rows and date ranges
- New header tab **BOLD venues** (`#venues`), between PIL voting and Friendly fork venues; the BOLD venues section left the PIL voting page.
- Type picker (DEX pools / Lending markets / Vaults / Stability Pools, with counts) and a **chart range** (1W, 1M, 3M, 6M, 1Y, All, or two UTC dates) scoping a chart and the table below it. The chart: one metric picked by the reader (TVL, volume, fees, PIL, incentives, revenue, APR; Borrowed and Borrow APR for lending), stacked by venue (top 7 by TVL + "Other"), one bar per day up to 3 months and per epoch beyond (Auto / Days / Epochs); APR = one line for the whole type. Table: flows summed over the range, TVL/Borrowed at its end, APR on the range's average TVL (365 days), Vol/TVL = volume / average TVL.
- Daily rows: `lib-period.js` + `--daily` on every venue batch (same reads, periods of one UTC day, output `data/daily/`), `fetch-borrow-rates.js --daily`, `apply-vault-site-rates.js --daily`; `fetch-daily.js` runs them and packs `data/daily-venues.json` (DAILY_DATA, ~0.2 MB, embedded by `splice-live-data.js`); `refresh.js` runs it before the splice. PIL of an epoch spread evenly over its 7 days (`lib-pil.js`). 7 daily rows = the epoch row for volume, LP fees and PIL; Curve HAI/BOLD fees, KITE and the ysyBOLD yields differ slightly (daily fee rate, daily KITE price, daily compounding).
- Real time past the refresh: the live card keeps reading the chain and sends its readings to the page (`pil-live` event): TVL now, and volume + LP fees per day of the swap venues (`LiveCore.scanTrades` now buckets per UTC day; localStorage key `pil-live-trades-v2`). PIL and other incentives of those days = the refresh's per-day figure of the same epoch.
- Removed: the 30-day volume (and its 30-day Vol/TVL) and the epoch picker of the tables; the live card's "BOLD venues: TVL, top 5 rises" and "BOLD venues: trading so far this epoch". The epoch-by-epoch detail and compare views stay.
- Source: `venues/section.html|venues.css|venues.js`, spliced by `splice-venues.js` (regions `VENUES:CSS/PAGE/JS`). Fix in passing: the compare bars ("0 venues selected") are hidden until two rows are ticked.
- IPOR Liquity ETH Carry: `fetch-pools-vaults.js` priced ETH with DefiLlama's weekly points, taking the last one at or before the epoch end; those points sit 3 s after each boundary, so every epoch used the previous week's ETH price. Now daily points, the one nearest the reading. 21 of 42 IPOR epoch rows change (ep 81 TVL 9.25M → 7.61M, ep 83 4.09M → 3.00M, lender APR 45.6 → 49.7 %); found by checking the daily rows against the epoch rows.

## v76 — 2026-12-10 · Methodology in two parts: PIL voting, BOLD venues
- The Methodology tab is split in two, one part per page: **Part 1 · PIL voting** (1.1 where PIL comes from, 1.2 votes and the 2 % threshold, 1.3 timing N → N+1, 1.4 initiatives and bribes, 1.5 the live epoch card) and **Part 2 · BOLD venues** (2.1 DEX revenue and APR, 2.2 lending/vaults/SPs, 2.3 daily rows and date ranges, 2.4 after the last refresh, 2.5 friendly fork venues, 2.6 from chain to table). Each part has a header band with an "Open … →" button to its tab, its own key figures and key terms; the hero shows both parts as cards with their section buttons.
- Formulas follow the v75 venues page: APR = revenue over the range × 365 ÷ days ÷ average daily TVL (was × 52 ÷ end-of-epoch TVL). The worked example now sums the 7 daily rows of the last settled epoch. New figures: the 7 daily volumes of that epoch's busiest DEX pool against its epoch row (equal), a flow/stock/rate/ratio table, and the refresh-rows → live-readings timeline with the snapshot date.
- `<meta name="claude:search">` added after the `<title>` of dashboard.html.

## 2026-12-12 — automatic venue list

Request: "the dashboard should look for new venues, add them, and retire obsolete venues
automatically" (an interesting venue = ≥ $20,000 of TVL for Liquity, ≥ $10,000 for a fork). Added
`discover-venues.js`, `fetch-pools-auto.js`, `lib-venue-status.js`, `data/venue-registry.json`; methodology 2.7.
First pass: 3 BOLD venues added (Uniswap v4 BOLD/USDC 0.001 % with a hook, Beets v3 waSonUSDC/ONE/BOLD on Sonic,
Frankencoin ysyBOLD); rejected by the guards: Balancer v3 BOLD/USDT/USDaf/USDC ($282k shown, 0 volume),
Bunni BOLD/USND (Arbitrum, 0 volume since August 2025), Uniswap v4 BOARDED/BD (memecoin). 12 fork venues retired
(Base Dollar SP ×4, USDaf tBTC SP, HyperSwap ×3, Project X, HypurrFi, Aerodrome BD/USDC, Curve USDaf/scrvUSD), no BOLD ones.

## 2026-12-13 — one chart range for every tab, venue rows tick in and out of the chart

- **Shared chart range** (`venues/range-bar.js`, spliced by `splice-venues.js` as regions BAR + RANGE): a single
  1W/1M/3M/6M/1Y/All + two-date bar, sticky at the top of the screen on PIL voting, BOLD venues and Friendly fork
  venues (hidden on Methodology). A preset is read against each tab's own last day; picked dates are the same days
  everywhere. The page switcher (`../fork-pools-dashboard/merge-into-pil.js`) calls `RangeBar.setPage`.
- **PIL voting follows the range**: every epoch it touches. BOLD distributed per epoch shows those epochs (the
  "All epochs / Last 26 / Last 12" picker is gone). Incentive flows and the Initiatives table count the settled ones
  (the flows' Epoch / Last 4 / Since launch / Custom picker is gone): Rewards, Bribes, Volume summed; TVL of the last
  epoch; Vote share and APR averaged; Rev/$1 PIL and Rewards/Bribes = summed numerator ÷ summed denominator. The
  initiative detail and compare charts show the range's epochs.
- **BOLD and fork venues: rows tick in and out of the chart.** Every row starts ticked, a header box ticks or unticks
  all, unticked rows leave the chart (and the type APR line); legend entries tick and untick the same rows. The
  venue compare bar/view is removed (the chart compares the ticked rows); Initiatives keep theirs.
- Type picker, stablecoin filter, range presets and date fields share one size (40 px, like the page tabs).
- Fix: the region markers (`<!-- … -->` inside `<style>`) made CSS drop the rule after them, e.g. the type picker's
  bottom margin; empty guard rules now sit after each marker.
- Links: Inverse Finance ysyBOLD/DOLA → firm.inverse.finance/markets/ysyBOLD, Asymmetry ysyBOLD/USDaf →
  usdaf.asymmetry.finance/borrow/ysybold.

## 2026-12-15 — Yearn ysyBOLD vault, Inverse rate reduction ended

- **Yearn ysyBOLD** (Staked yBOLD, Yearn's auto-compounder of the Liquity V2 Stability Pool yield) joins the Vaults
  table (`yearn-ysybold`, fetch-pools-vaults.js): TVL = ysyBOLD `totalSupply()` × its price in BOLD
  (ysyBOLD → yBOLD → BOLD), revenue = the price growth × the previous TVL, APR = price growth annualized. Live TVL in
  live-core.js. Its TVL overlaps the Stability Pool rows and the ysyBOLD collateral of Flexmeow, Asymmetry and Inverse
  (said in the methodology). Link: yearn.fi.
- **Inverse FiRM:** the only Merkl campaign paying BOLD to DOLA borrowers ended on 2026-12-12 00:01 UTC; the page now
  says the rate reduction has ended and borrowers pay the full DBR rate (past epochs keep their incentives).

## 2026-12-16 — BOLD Strategies tab

New `#strategies` tab between BOLD venues and Friendly fork venues, after the 10-14 "BOLD Strategies" artifact
(ex Liquity Charts), but priced live: Straight deposit, ETH Carry (branch and rate auto-picked from the live
redemption routing: floor 0.5 % only when a branch's SP covers its debt), ysyBOLD Lever (Asymmetry, Flexmeow, Inverse
FiRM, Frankencoin; looping when the BOLD goes back into ysyBOLD) and Tangent Lever. live-core.js now also reads each
branch's ActivePool (aggRecordedDebt, aggWeightedDebtSum + batch fees), Asymmetry's ActivePool and Flexmeow's
total_weighted_debt / total_debt. fetch-site-rates.js adds the stETH and rETH staking APY (DefiLlama). Methodology
Part 3 (Reading the tab, 3.1 Rates, 3.2 Your size, 3.3 Left out). Not modelled: lenders' available liquidity
(Flexmeow idle USDC, FiRM DOLA, Frankencoin clone limit), quoted swap costs.

Same day, v2 (user): kept Straight deposit, replaced ETH Carry / ysyBOLD Lever / Tangent Lever with **Inverse Fixed
Rate** (FiRM, DOLA at the DBR price) and **Flexmeow USDC** (rate: average now or the 0.1 % minimum); live-core.js also
reads DOLA.balanceOf(FiRM ysyBOLD market) and USDC.balanceOf(Flexmeow lender 0xf499…a03c) as lending caps; "Best now"
falls back from the loop to a venue when the cap binds (Flexmeow had $6.8k idle USDC). Borrower incentives netted on
the last full day only. Amount bar sticky. Branch / Asymmetry reads stay in live-core.js (unused by the page).

Same day, rates at time t on BOLD venues (user): lending markets get **Borrow APR now** (live rate where read, else
the last daily rate, minus the last full day's borrower PIL and incentives) and vaults get **Depositor APR now** (last
7 days, over their average TVL); vault columns say "depositor" instead of "lender". `VenuesApi.aprNow` / `borrowNow`
fill these columns and the Strategies tab reads the same functions, so each leg can be checked against the table.
Lending drops the PIL lenders / PIL borrowers columns (no lending market gets PIL); an Inc. borrowers figure whose
incentive has stopped is tagged "ended" (Inverse FiRM, $0 since 2026-12-12). Methodology 2.5 and 3.1 updated.

Same day, PIL voting range (user): on the PIL voting tab the first range preset is **Epoch N-1** (N = the epoch of
today from the clock: "Epoch 83" during epoch 84, its 7 days) in place of 1W; BOLD venues and fork venues keep 1W.
range-bar.js lets a tab replace a preset (`presets: { '1W': () => ({ label, title, a, b }) }`), set in pilRange().

## 2026-12-24 — BOLD Strategies picks its own list

User: Flexmeow no longer works (disclosure of 2026-12-17: 99.6 % of its ysyBOLD market's debt redeemed in one transaction),
and the tab did not update its strategies. Flexmeow USDC removed; Ēnosys CDP/USDT0 added (range 0.1–2.1 %, rFLR kept or
claimed at −50 %); five friendly-fork strategies added as candidates, hidden until they beat Straight deposit by 1 point.
`verdict()` in strategies.js decides what shows at each reading. New `LiveCore.readStrategies` (4 chains) reads the forks'
Stability Pool rates, the CDP/USDT0 pool, ysyBOLD's 7-day growth, FiRM's debt, pause flag and DBR price (Curve
DOLA/DBR/INV oracle); BOLD venues shows the same live ysyBOLD and FiRM figures. Fix: venue discovery's Uniswap v4 BOLD/ETH
0.9 % could be picked as a deposit; DEX pools now need every coin to be a stablecoin. The Methodology gains 3.3.

## 2026-12-24 — Eight interface fixes (whole-site review)

- Incentive flows: no scroll box from 600 px up; a stray scrollbar covered the last initiative.
- Venue details (BOLD and forks) follow the chart range (`RangeBar.clip`); before, they always showed the full history.
- A chart whose range changed while it showed as a table is redrawn when the chart comes back (`responsive`).
- BOLD Strategies: the ranking cards carry the risk label; the detailed cards follow the ranking (never while a control in them is in use).
- Fork data over 7 days old: a dated warning in the range bar, kept on phones.
- Date fields follow the theme button (calendar icons vanished when it differed from the system theme).
- Phones: the open tab is scrolled into view in the tab strip.
- Live card: vote bars run on 0–100 % of the counted votes, not on the leader; space above the votes heading.

Same day, DEX pools get a **BOLD amount** column between TVL and Volume (user): BOLD tokens in the pool at the end of the
range, also a chart metric. New `fetch-bold-balances.js`, run by `fetch-daily.js`: Curve balances(i), BOLD.balanceOf(pool)
for Uniswap v3 and Aero, the Balancer v3 Vault for Beets, and for Uniswap v4 the positions replayed from ModifyLiquidity
at the last swap's price (no uncollected fees; a pool with a hook shows —). Live for the Curve, v3 and Aero pools on
Ethereum (`bold` in live-core.js / live.json).

## 2026-12-24 — Tables easier to read (BOLD venues, fork venues, initiatives)

- Only the highest value of each column is marked (gold, "1st"; equal values share it); places 2 to 5 are no longer green. Zeros are muted, and a value shown as 0 is never first.
- Full names: they wrap instead of being cut, and column widths follow their content (`createEntityTable` estimates them), which leaves more room for the name.
- Figures are right-aligned, sort icon on the left of the label.
- The header sticks under the range bar (`--range-h`, set by range-bar.js) and the name column stays in view; on phones a sideways swipe settles on whole columns.

## 2026-12-24 — BOLD Strategies: gas leg, lowest risk first

- Every strategy ends with a gas leg: one way in and one way out over a year, at the live gas price of each chain
  (`readStrategies` → `gas`, in gwei). "Best now" picks the venue that pays the most after gas.
- Cards and summary tiles go from the lowest risk to the highest, then by net APR; the "#1" rank numbers are gone.
- Phones: tighter rows and a one-line subtitle, since the wrapped names had made the tables up to 53 % taller.

## 2026-12-24 — BOLD Strategies: larger flow diagrams

- The route of each strategy is drawn at the full width of its card, with larger boxes and text (`drawFlow`), and redrawn when the width changes. Phones keep the compact drawing.

## 2026-12-24 — BOLD Strategies: price impact on the Inverse loop

- Inverse's app showed a price impact of 1.46 % on 17,500 DOLA; the tab only had a flat 0.08 % swap each way. Quotes show
  that 1.40 % of it is BOLD's premium ($1.014, counted at $1 by Inverse) and 0.07 % the swap.
- New leg "BOLD bought at $…, counted at $1": DOLA price × (1 − 1 ÷ BOLD price), live from DefiLlama (`PRICE_KEYS.DOLA`
  in `live-core.js`), charged in full in year 1. The swap leg now grows with the debt (0.04 % + 0.015 % per $10k, each way).
- Debt and exposure follow the BOLD actually received per DOLA (×2.41 instead of ×2.50 at 60 % LTV).
- Flow diagrams are redrawn on the next frame: the ResizeObserver warning made the Edge check fail.

## 2026-12-31: days between the refresh and a new epoch no longer vanish (BOLD venues)

Reported: no data from Dec 25 to Dec 30. The last refresh was Dec 24 and the page completed it with the swap logs of the
epoch in progress only, so when epoch 87 began (Dec 31, 00:00 UTC) the days of epoch 86 dropped out. TVL was read live for
today only. The public RPCs had also cut their `eth_getLogs` windows (Tenderly 1,500 blocks on Ethereum, 9,000 on Optimism).

- `scanTrades` starts at the UTC day of the refresh, across epochs (35 days at most); its state restarts only after a new refresh.
- `readPastDays` (new): TVL and BOLD amount at the end of each full day since the refresh, for the venues of the live card.
- Log windows are sized per RPC, 4 at a time; `eth.llamarpc.com` (HTTP 525) replaced by `1rpc.io/eth`.
- A live day without a swap counts as zero. In an epoch the refresh did not reach, PIL and incentives are unknown, not zero:
  the APR takes their pace from the days where they are known.
- A refresh made on the first day of an epoch scales its own partial day to get the daily PIL.
- Vault "APR now" and "Borrow APR now" count back from the last day with known flows; they emptied a week after a refresh.
- Still only filled by a refresh: TVL of Uniswap v4, FiRM and HAI/BOLD, auto-added venues, and the revenues of lending
  markets, vaults and Stability Pools.
- Auto-added venues: DefiLlama's borrow history now needs a paid key, so each run stores today's free reading in
  `data/auto-borrow-history.json`. A pool DefiLlama stops listing no longer keeps its last TVL for ever: GeckoTerminal's
  readings take over for DEX pools, else no value after 3 days and retirement after 14. This retired Uniswap v4
  BOLD/USDC 0.001 % ($198 left since mid-December, shown at $231,910) and Frankencoin ysyBOLD (main position closed).
  "Flex ysyBOLD", found today, is Flexmeow under DefiLlama's new name: excluded as a duplicate.

## 2026-12-31: Uniswap v4 BOLD/ETH 0.9 % measured onchain

Discovery had added this pool on Dec 24, but GeckoTerminal's token lists give its fee only in the pool's name: the fee
rate was stored as null, so the page showed no LP fees and no APR for it.

- The pool (`0x7f69ad1e…7798`, no hook, opened 2026-12-22) moves to `fetch-pools-uniswap-v4.js` as
  `uniswap-v4-bold-eth-09`: fee read on each swap, protocol fee removed. DefiLlama does not list it, so its TVL is
  rebuilt every day from its positions. It also joins the live swap scan.
- `discover-venues.js` now takes the fee from the pool's name when GeckoTerminal's field is missing.
