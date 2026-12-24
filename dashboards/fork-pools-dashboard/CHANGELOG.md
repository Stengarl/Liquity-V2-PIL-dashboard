# Fork Stablecoin Pools — history

Moved out of the README on 2026-11-11 (the commands from before `refresh-all.js` / `refresh.js` are kept for the record).

## 2026-12-13 — shared chart range, ticked rows

The range bar is shared with the PIL dashboard (`../liquity-pil-voting/venues/range-bar.js`, included in the standalone `fork-pools.html` by build.js); `src/range.js` registers as the `forks` page. Rows start ticked; unticked rows leave the chart; the compare bar is gone. `src/_table.txt`: tick-all header box (`checkAll`, `checkLabel`).

## 2026-11-24 — Uniswap v4 JPYdf/JPYC added (18 DEX/lending venues + 16 SPs)

Venue scan of 11-24 (GeckoTerminal, DefiLlama, Morpho, Euler, Merkl, Pendle, liquity.org/earn, onchain branches): the only new venue kept is **Uniswap v4 JPYdf/JPYC** 0.05 % (poolId `0x494f…2e27`, opened 10-28, no hook, protocol fee 125/125 pips). No USD side and no DefiLlama pool → `fetch-univ4.js` values it at the **epoch's JPYdf price** (last price of the JPYdf/USDC pool, which must stay first in the config) and **rebuilds its TVL from the positions** (`ModifyLiquidity`: tick range × liquidity, converted at the epoch's last price, uncollected fees excluded). A `tvlPositionsUsd` field is written for the three v4 pools as a check on DefiLlama: JPYdf/USDC ~$500k in positions against $383–419k at DefiLlama (GeckoTerminal $495k), USDaf/USDT $88k on both sides. JPYdf/JPYC checks: TVL $47.1k (GT $46.5k), epoch 80 volume $82.3k (sum of GT OHLCV $82.0k). JPYC (`0xe7c3…3c29`, 18 dec.) added to `TOKENS.ethereum`.

# Fork Stablecoin Pools — table of the Liquity V2 fork pools

The PIL dashboard's "BOLD pools" table (`../liquity-pil-voting/`), applied to the stablecoins of the Liquity V2
forks: **feUSD** (Felix, HyperEVM), **CDP** (Ēnosys Loans, Flare), **BD** (Base Dollar, Base), **USDaf**
(Asymmetry, Ethereum, added 10-22), **JPYdf** (JPY DeFi, Ethereum). Same components (sortable table, per-epoch detail, comparison), same epochs (Liquity
governance, Thursday 00:00 UTC), but **without the PIL columns**: none of these forks has turned it on. Page in English,
standalone for now (designed to be merged into the PIL dashboard later: same CSS, same font, same
functions, same per-epoch fields).

Published artifact: https://claude.ai/artifact/JbCYqJgfo6RXVVJrfG4DQV (v1, 2026-10-20; v2, 2026-10-22: USDaf added, epoch 76;
v3, 2026-11-03: refresh, epochs up to 78 — last complete one 77; merged into PIL dashboard v38;
v4, 2026-11-03: **Aero BD/USDC added** (17 venues), PIL dashboard v39;
v5, 2026-11-03: **16 fork Stability Pools added** (33 venues, "Venue type" filter), PIL dashboard v40;
v6, 2026-11-04: SP yield = minted **+ accrued interest not yet minted**, PIL dashboard v41;
v7, 2026-11-04: **an "Open on <app>" link per venue** (icon on the row + link in the detail, like the BOLD venues), PIL dashboard v42 — the standalone artifact was not republished).

Page: `fork-pools.html` (page content, no skeleton: this is what is published as an Artifact).


## Refreshing

Order (from this folder):

1. `node scripts/fetch-v3.js flare` (≈ 2 min; cache `data/raw/swaps-flare.json`, incremental)
2. `node scripts/fetch-v3.js hyperevm` (first run ≈ 45-60 min: at most 1,000 blocks per `eth_getLogs`;
   incremental afterwards, segments saved as they go in `data/raw/swaps-hyperevm.json`)
3. `node scripts/fetch-curve.js hyperevm` (reads the HyperEVM scan from step 2) and `node scripts/fetch-curve.js ethereum` (its own scan, cache `data/raw/curve-ethereum.json`)
4. `node scripts/fetch-hypurrfi.js`, `node scripts/fetch-aerodrome.js`, `node scripts/fetch-univ4.js`
5. `node scripts/fetch-sp.js` (Stability Pools of the 5 forks; ~15 min the first time, then only the last two epochs are recomputed)
6. `node scripts/fetch-enosys-incentives.js` (APS onchain + **today's rFLR reading**, appended to
   `data/enosys-rflr-snapshots.json`: do not delete this file, it is the only rFLR history)
7. `node build.js` → `fork-pools.html`; `node scripts/make-preview.js` → `_preview.html` for `npx serve`
   (`fork-pools` config in `.claude/launch.json`, port 5176)

Steps 1, 2 and 4 can run in parallel (different RPCs; one epoch-block cache per chain).


## Merge into the PIL dashboard (since 2026-10-26)

Since 10-27 (v34), the PIL dashboard (`../liquity-pil-voting/dashboard.html`, artifact
https://claude.ai/artifact/4MM2zFrYq9jHNpuLc8bY7X) has two pages and two tabs in the header: "PIL voting" and
"Friendly fork venues" (address `#forks`), each with its own methodology. To refresh:

1. `node scripts/refresh-all.js` (all collectors, chains in parallel, logs in `logs/<date>/`)
2. `node build.js` → `fork-pools.html` (standalone page) + `dist/fork-section.html` + `dist/fork-script.html`
3. `node merge-into-pil.js` → inserts or replaces the six `<!-- FORK-VENUES:… -->` marked zones of `dashboard.html`
   (tab CSS, header tabs, opening/closing of the two pages, `#forkFooter` methodology, scripts). The
   PIL content between these zones is not changed (checked equal to v32 once the zones are removed). Original v32 copy:
   `dashboard.html.v32-before-forks.bak`.
   Backup `dashboard.html.before-fork-merge.bak`.

The section's code sits in a `{ … }` block (data `FORK_DATA`, identifiers `fork…`) and reuses the PIL dashboard's
shared components (identical as of 10-26): no names collide, and the `splice-live-data.js` markers
(`const DATA = `, `POOLS_DATA`, `LI_DATA`, `function assert(`) stay unique. Recommended order for a joint
refresh: the usual PIL pipeline (splice + footer patches), then steps 1-3 above.


## 2026-12-10 · Date ranges, as on the BOLD venues tab
- The page now works like the BOLD venues tab: venue-type picker (DEX pools / Lending markets / Stability Pools, with counts) + stablecoin filter, a chart range (1W, 1M, 3M, 6M, 1Y, All or two UTC dates) scoping a chart of a picked metric (stacked by venue, top 7 by TVL + "Other"; days up to 3 months, epochs beyond) and the table below it (flows summed over the range, TVL at its end, APR on the range's average TVL, Vol/TVL = volume / average TVL). Epoch-by-epoch detail and compare views unchanged.
- Removed: the 30-day volume (and 30-day Vol/TVL), the epoch picker, and the summary chart "Fork stablecoin pools, epoch by epoch" (the type chart replaces it).
- Daily rows: `scripts/lib.js` reads `FORK_PERIOD=day` (an env variable: the BOLD SP fetcher loads this lib too) → periods of one UTC day, `data/daily/`; `refresh-all.js` runs a daily pass after the epoch pass (`--daily-only` for that pass alone; the Ēnosys incentive readings stay per epoch). `build.js` packs them as `FORK_DATA.daily`, incentives = each epoch's figure spread over its days. Page code: `src/range.js` (adapted from ../liquity-pil-voting/venues/venues.js), inserted into app.js at `/*FORK-RANGE*/`.
- Checked: 7 daily rows = the epoch row (volume, fees, TVL) for every DEX and lending venue, epochs 81-83; SP interest within rounding, liquidations within 0.1 % (daily collateral price).
- First backfill: the four Felix SPs (HyperEVM) are missing — drpc's free quota ran out; `FORK_SP_SKIP=hyperevm` skips a chain and keeps its previous pools. They show "no daily rows yet" until a later run fills them. Fix in passing: an RPC "timeout ... exceeded" was read as "range too big" (lib.js) and not retried.

## 2026-12-24 — Stability Pools: one missing history no longer blocks the rest

- The daily history of three Felix pools (feUBTC, kHYPE, wstHYPE) used up drpc's free HyperEVM quota at each refresh, and every pool after them was left behind: the fork page had stayed on Dec 10. `fetch-sp.js` now reads HyperEVM last and known pools first, a failing chain no longer stops the others (exit 1 at the end), and a missing daily history is filled 150 days per run (`FORK_SP_BACKFILL`), saved as it goes in `data/raw/sp-backfill-<id>.json`; the pool gets daily rows once complete.
- Fix: the day a refresh ran on stayed half counted when the next one came more than a day later (13 rows, days 582 and 589). Unfinished rows are now redone.
