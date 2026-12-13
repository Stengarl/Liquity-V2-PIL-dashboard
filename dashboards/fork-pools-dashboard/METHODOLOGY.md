# Fork Stablecoin Pools — sources and method

Moved out of the README on 2026-11-11.

## Fork Stability Pools (added 2026-11-03)

The SPs of the five forks are in the same table (type "Stability Pool", "Venue type" filter on the page):
that is where most of each fork stablecoin sits. Branches enumerated onchain
(`stablecoin.collateralRegistryAddress()` → `CollateralRegistry.getTroveManager(i)` → `TroveManager.stabilityPool()`
/`activePool()`) then **frozen in `scripts/pools-config.js`** (`SP_POOLS`): each fork renamed the deposits
getter after its stablecoin, and a wrong name costs ~30 s of retries per call (`lib.rpc` retries even
reverts). Getters checked on 11-03: `getTotalfeUSDDeposits()` (Felix), `getTotalJpydfDeposits()` (JPY DeFi),
`getTotalBoldDeposits()` (Ēnosys, Base Dollar, USDaf).

- **TVL** = deposits at the epoch's last block (archive). Prices: DefiLlama for feUSD/CDP/USDaf, the Aero pool's
  quote for BD (reused from `pools-aero.json`/`pools-aerodrome.json`), **$0.006345 for JPYdf**
  (GeckoTerminal, no DefiLlama price; the yen moved only a few % over the period).
- **Yield** = the share of borrower interest paid to the SP. Two methods (`method` in the config):
  - `mints` (Ethereum, Base, Flare): stablecoin **minted to the SP** (`Transfer` from `0x0`; a single log scan
    per chain, cached in `data/raw/sp-<chain>.json`) **+ the change in accrued interest not yet minted**
    (`ActivePool.calcPendingSPYield()`, present on all five forks, already net of the 25 % kept by the fork, read at
    the epoch's first and last blocks). Without this second term, an epoch with no trove interaction at all shows
    0 % while the SP is earning: **JPY DeFi has had no interaction since epoch 77** (23,135 JPYdf pending
    on dUSDC on 11-04) — this is the bug reported by the user on 11-04.
  - `interest` (HyperEVM, where a full scan would cost ~45,000 calls): the branch's interest clock,
    `ActivePool.aggWeightedDebtSum` (Σ debt × rate, 36 decimals) at the epoch's first and last blocks,
    averaged, × duration ÷ 1 year × `SP_YIELD_SPLIT` (75 % read onchain on Felix and Ēnosys).
  - Gap between the two methods on epoch 77, once the "accrued" term is added: JPYdf dUSDC 20,433 estimated vs
    20,424 measured (+0.04 %), USDaf ysyBOLD 14.70 vs 14.76 (−0.4 %). `SP_YIELD_SPLIT` is public only on Felix and
    Ēnosys (75 %); the ratio `calcPendingSPYield` ÷ `calcPendingAggInterest` is 0.75 on the three other forks.
- **Liquidation gains not counted** (irregular, would need a price per liquidation): the collateral held
  in the SP at the end of the epoch is reported (`spCollBalance`) as a signal that liquidations happened
  (e.g. Ēnosys's WFLR SP holds 664k WFLR).
- Branches left out (< ~$5k of deposits on 11-03): Base Dollar rETH (400 BD), USDaf sUSDS/sfrxUSD/scrvUSD/WBTC18,
  and the six empty JPYdf branches.
- Epochs before a branch was deployed are skipped via `eth_getCode` (never a revert) and the deployment date
  is found by binary search; epochs already complete are reread from
  `data/pools-sp.json` and only the last two are recomputed.

## Links to the apps (2026-11-04)

Each venue's `url` in `scripts/pools-config.js` (SPs: `SP_URL` table), all opened and checked on 11-04. Formats: Curve
`/dex/<chain>/pools/<address>/deposit`, Ēnosys DEX `/liquidity/<address>`, HyperSwap `/explore/pools/<address>`, Project X
`/deposit?tokenA=…&tokenB=…&fee=100`, Aero `app.aero.xyz/deposit/8453-<address>`, SP `/earn/<collateral>` on each front-end
(Ēnosys Loans, **app.basedollar.org**, usdaf.asymmetry.finance, **app.jpydf.com**; wcbBTC → `cbbtc`, dwstETH → `wsteth`, dUSDC → `usdc`).
Felix: a single page for its 4 SPs (**www.usefelix.xyz/cdp/lend**; app.felix.finance no longer responds). HypurrFi moved to
**app.hypurrfi.com** and its markets to Euler: the old "pooled" market no longer has a public page → link to `/dashboard/pooled`.
Aerodrome BD/USDC: **no link** (pool not found on Aero). App name = host (`FORK_APP` in `src/app.js`). The copies of
`src/_table.txt` / `_helpers.txt` / `_style.txt` were aligned with the PIL dashboard (`linkOf`, `ICON.ext`, `.et-ext`, `.venue-link`).

## Watch points

- **HyperEVM**: drpc serves archive `eth_call` but refuses `eth_getLogs` (free tier); logs go through
  `rpc.hypurrscan.io`, `hyperliquid-json-rpc.stakely.io`, `rpc.hyperliquid.xyz` (1,000 blocks = 1,000 s per call,
  ~45,000 calls for the history, concurrency 40). thirdweb refuses old blocks ("invalid block range").
  GeckoTerminal OHLCV only goes back 6 months (unusable for the history).
- **DefiLlama `coins.llama.fi/chart`**: `searchWidth` must be wide (43,200 s) or days go missing for
  thinly quoted tokens (APS); requests in 60-day slices.
- **Ēnosys**: APS via 4 successive RewardManagers (`RewardsSetForPool`) then the DualBandRewardManager
  `0x582c…e7aB` (since 2026-05-16), which **emits no rate event** → rate read from archive at each epoch;
  12-hour periods without a swap are not paid (`EpochSettled.hadSwaps`). Check: APS claimed < APS accrued.
  **rFLR is offchain**: only the current APR is published (`dex.enosys.global/api/flr/proxy/v2/stats/apy/incentives/rflr/batch`);
  turned into a daily budget (APR × TVL ÷ 365, 90k rFLR/day on CDP/USDT0 on 10-20) and applied to the epoch of the
  reading and the one before. Before that: APS only (incentives understated, flagged on the page).
- **Aero (aero.xyz)**: the pool that replaced the Aerodrome one on 10-22. `sAMMV2-BD/USDC` `0x11cc…d82f` (factory `0x7858…ef2d`,
  first mint 10-26 09:28 UTC), same ABI as the Aerodrome v2 pools (`getReserves`, `getAmountOut`, `Swap`/`Fees` events).
  Gauge `0xfc3e…c8e4` (read once via `FactoryRegistry 0x7b2a…8f3e` `gaugeToTarget`, then hard-coded: the new LeafVoter
  has no `gauges(pool)`); ~100 % of LPs are staked there and `ClaimFees` sends their fees to the sAERO allocators → LP fees ≈ 0.
  Since Aero mints on claim, the gauge holds no AERO and emits no `NotifyReward`: emissions are read from the
  LeafVoter `0x3824…4078` (same address as on Ethereum), `GaugeCapSettled(gauge, effective, surplus, cap, weight)`.
  Cap = the protocol floor (60.5 AERO/week) and the votes ask for less → surplus 0 for now. No Liquidity Payment
  (`incentiveCount` = 0 on the VotingRewardsManager `0x4e7f…aae3`).
- **Aerodrome**: ~100 % of LPs staked → fees go to voters, "LP fees" ≈ 0; AERO = the gauge's `NotifyReward` per
  epoch. **Gauge killed at the migration to Aero (2026-10-22)**: no more AERO from epoch 77, TVL $185k → $44k. If BD
  reappears on Aero, add the new pool.
- **CRV (Curve Ethereum)**: selector `gauge_relative_weight(address,uint256)` = `0xd3078c94` (not `0x6207d866`, the version without a timestamp).
  The Curve API's CRV APYs are computed on staked liquidity only: fxUSD/USDC/USDaf/BOLD shows 13 % there although
  its gauge has had zero weight since it was created. The Balancer v3 BOLD/USDT/USDaf/USDC pool is empty ($282k on GeckoTerminal, wrongly).
- **Uniswap v4 JPYdf/USDC**: Uniswap fee switch on (`ProtocolFeeUpdated` 125/125 pips); Swap amounts
  signed from the swapper's side (amount0 < 0 = currency0 paid).
- CDP valued at its DefiLlama price (~$0.99), BD at the price quoted by the Aerodrome pool (`getAmountOut`).
