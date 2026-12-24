# Liquity PIL Voting — sources and method per part

Data sources and formulas, pool by pool (moved out of the README on 2026-11-11). The published
methodology is also in the dashboard (Methodology tab, `#methodology`).

## Part 1 — PIL governance: data sources (all free)

- `api.liquity.org/v2/known-initiatives/ethereum.json` — initiative names/labels
- `api.liquity.org/v2/governance/initiatives.json` — bribe info
- `api.liquity.org/v2/governance/allocation/total/{address}.json` — vote history per initiative, epoch by epoch
- `api.liquity.org/v2/governance/latest_completed_epoch.json`
- `eth_getLogs` on the Governance contract (`0x807DeF5E7d057Df05C796F4bc75C3Fe82Bd6EeE1`) via
  the public RPC `https://gateway.tenderly.co/public/mainnet` — events
  `RegisterInitiative` / `UnregisterInitiative` / `ClaimForInitiative` decoded directly
  (no estimate for the BOLD amounts)

Config constants (2 % threshold, 7-day epoch, etc.) read from
`liquity/bold/contracts/addresses/1.json` on GitHub — no RPC call needed for those.

## Part 2 — BOLD pools: data sources

- TVL: `yields.llama.fi/chart/{pool}` (DefiLlama, full daily history since each
  pool's launch)
- Volume + fees: `eth_getLogs` directly on each pool's contract (`TokenExchange`
  for Curve), decoded and normalized to $ — cross-checked against DefiLlama's 24h volume
  (gap < 3 % on BOLD/USDC)
- PIL: exact join with `data/pil-voting-data.json` (part 1) via the initiative's
  address, when the pool is one
- Other incentives: implied residual (DefiLlama reward APY × TVL / 52) minus the exact
  PIL — this is an approximation, not a direct measurement (unlike everything else)

**Pitfalls found along the way** (the first two are dangerous because they are silent):
- The public RPC (Tenderly gateway) returns an empty array, with no error, when an
  `eth_getLogs` request covers too wide a block range with too many results. Spotted because
  the Curve BOLD/USDC pool (the most active one) showed 0 swaps while it does several
  hundred thousand $ of volume a day. `fetch-pools-curve.js` and
  `fetch-pools-velodrome.js` therefore always split into chunks (500k blocks on
  mainnet/Optimism; Base caps much lower depending on the RPC — see `LOG_CHUNK_SIZE`).
- **"100 % of fees → LPs" is wrong everywhere, but never for the same reason.** Four
  distribution mechanisms found so far, each checked live onchain before writing
  code, never assumed:
  - **Curve**: constant `admin_fee` of 50 % to veCRV holders (`CurveStableSwapNG.vy`).
  - **Velodrome/Aerodrome**: the most radical — staking LP tokens in the Gauge (required
    to earn VELO/AERO emissions) routes 100 % of fees to the *voters*, not the LPs
    (`Gauge._claimFees()` → `feesVotingReward`). The 3 pools covered are 91-100 % staked.
  - **Uniswap v3**: governance-set `feeProtocol`, read from `slot0()` — 25 % to the protocol on
    BOLD/USDC, LPs keep 75 %.
  - **Uniswap v4**: same idea but per pool (`ProtocolFeeUpdated`, indexed poolId) — 0.0125 %
    to the protocol on BOLD/USDC. A different trap here: the *swap fee* itself changed
    along the way (500→625 pips); each v4 `Swap` includes the rate applied, so it is read per swap
    rather than assumed constant — v3 has no such field, so a hardcode there would have been invisible
    but also correct, since a v3 fee tier never changes after deployment (a v4 one can).
  - **Pendle**: `reserveFeePercent` read via `readState()` — 80 % to the protocol reserve,
    only 20 % to LPs. The exact $ amount is not reproduced (`feesUsd: null` rather
    than a 0 or an estimate): Pendle's rate curve depends on time-to-maturity
    per trade, the same complexity as Curve's CRV emissions. TVL/volume stay real
    (Pendle's own API), only fees/revenue/APR are left unverified.

  Always check who really gets the fees before coding an "LP fees" column — never
  assume 100 % goes to LPs, and never assume a rate read once stays
  constant if the event re-emits it every time (v4).
- **An ABI-encoded `int128` is not a truncated `int256`.** Solidity sign-extends signed
  integers smaller than 256 bits over the whole word — a negative `int128` fills the top 128 bits
  with `1` too, not only its own 128 bits. Reading the whole word as an
  `int256` (checking bit 255) always works; checking only bit 127 as if the
  rest were zero gives amounts ~2^128 times too large. Spotted because
  `fetch-pools-uniswap-v4.js` output a volume of $1e73 on the first try.

**Coverage: 16/16 pools — done.**
- **Curve batch** (`fetch-pools-curve.js`): BOLD/USDC, BOLD/LUSD, BOLD/avUSD, fxUSD/USDC/USDaf/BOLD
- **Velodrome/Aerodrome batch** (`fetch-pools-velodrome.js`): Velodrome BOLD/USDC, Velodrome
  BOLD/LUSD (Optimism), Aerodrome BOLD/USDC (Base)
- **Uniswap v3 batch** (`fetch-pools-uniswap-v3.js`): BOLD/USDC
- **Uniswap v4 batch** (`fetch-pools-uniswap-v4.js`): BOLD/USDC + BOLD/ETH — pools identified
  by poolId (bytes32) on the singleton PoolManager, not by contract address; PIL of
  BOLD/USDC confirmed by reading `UNIV4_POOL_ID()` live on the initiative's contract
  (not inferred from the name)
- **Pendle batch** (`fetch-pools-pendle.js`): sBOLD — TVL + volume via Pendle's own API
  (`api-v2.pendle.finance/core`, free, no key), no log scan (PT/YT AMM too
  complex to reproduce for a market this size)
- **Non-DEX vaults batch** (`fetch-pools-vaults.js`): Euler eBOLD-1, Euler esBOLD-1, IPOR
  "rETHLPC", Tangent BOLD/USDC, Flexmeow ysyBOLD/USDC — no volume/vol-TVL (not DEXes).
  History rebuilt by reading each contract's state at a precise block per epoch (no
  events to timestamp as on the DEXes):
  - Euler×2 and IPOR (ERC-4626 vaults): revenue = growth of the vault's own *share price*
    (`totalAssets/totalSupply`) × previous TVL — isolates the product's yield, not that of
    the deposited asset (esBOLD-1 holds sBOLD, which appreciates on its own).
  - **Trap found by checking rather than assuming**: IPOR uses the standard ERC-4626
    "decimals offset" pattern — `decimals()=20` is the precision of the *shares*, but
    `totalAssets()` stays in the underlying asset's decimals (18, WETH). Dividing by 1e20
    instead of 1e18 (my first reflex) understated this vault's TVL by a factor of 100 —
    confirmed via `convertToAssets()` before writing the full pipeline, not afterwards.
  - Tangent: own TVL, fees/revenue left unverified (same dynamic "reward cut" already
    flagged for this protocol).
  - Flexmeow (since 10-06): TVL = `collateral_balance()` × ysyBOLD price in BOLD, revenue =
    rise of that price between two epoch ends × previous TVL (before: delta of
    `unclaimed_protocol_fees()`, then the site's "Collateral APY" rate applied flat).
  - Block found per epoch by linear interpolation (block ≈ anchor + Δt / 12.06 s) then 2-4
    iterative corrections, validated empirically to the second (a single long-run
    slope drifted by ~2.5 h over 60 days — not good enough for weekly sampling).
    Found once and reused for the 5 vaults rather than redone for each.
  - **IPOR was joined afterwards**: PIL was hard-coded at $0 on the first pass — the
    "IPOR Carry Vault" initiative that receives the vote is not the vault itself but a separate contract
    that swaps the claimed BOLD for WETH and forwards it to a "rewards manager". Join
    checked live (not by name): `getRewardsClaimManagerAddress()` on the vault ==
    `rewardsManager()` on the initiative. The vault's fees are now net of PIL
    (residual of the share-price growth), so it is no longer counted twice.

### Part 2 UI: full-width rows with every metric

Each pool is a full-width row (like a table row, but as a rectangle) that
shows its 10 metrics (TVL, volume, 30d volume, vol/TVL, LP fees, PIL, other incentives,
total revenue, revenue/$1 PIL, APR) for the last complete epoch, with the highest
value of each metric in gold, marked "1st" (places 2 to 5 were green until 2026-12-24), across the 16 pools ("n/a"/"—"/$0
excluded from the ranking). The 10 stay on a single line at every screen size — the
metrics strip scrolls horizontally rather than wrapping when it doesn't fit
(mostly mobile; on desktop the 10 fit without scrolling).

Clicking the row opens its epoch-by-epoch detail: a single chart, with the list of the same
checkable metrics in a column on the right (stacked above the chart on small screens). One
checked: axis in real units. Several: each metric is normalized independently
to 0-100% of its own range (otherwise $ and % and × would mix on the same linear axis), the
real value staying readable on hover. "30d volume" remains an approximation: not a real
daily sum since volume is only measured per weekly epoch — 4 complete epochs
+ a pro-rata fraction of the 5th, 30/7 ≈ 4.29 epochs. Checking several rows brings up an
equivalent comparison tool, but across pools on a single metric of your choice.

- **⚠️ in the detail header of Uniswap v4 BOLD/ETH**: episodic PIL (not guaranteed every
  epoch), no other incentive identified, shallow TVL — its APR is an epoch-by-epoch
  snapshot, not a stable yield to extrapolate.

## Part 3 — Liquidity Initiatives: data sources

Same principle as part 2: one full-width row per initiative (the 12 ever
registered in governance, removed ones included), with its 8 metrics (vote %, rewards, bribes,
TVL/volume/APR of the funded pool, revenue/$1 PIL, rewards/bribes) and the same color code — ranked
separately from the pools, among the 11 initiatives that have ever received votes. Clickable to its
epoch-by-epoch detail (one chart, checkable metrics on the right), plus the same comparison
tool. Recomputes nothing from part 2 — joins TVL/volume/revenue/APR of the pool targeted by
each initiative, when there is one; otherwise "—" on those metrics, in the row as in the detail.

- **Bribes**: Liquity provides a native bribe market for each initiative (`BribeInitiative`
  contract: `depositBribe(boldAmount, bribeTokenAmount, epoch)`, claimable
  pro rata to the LQTY allocated). Which initiative implements it was checked by probing `bribeByEpoch(1)`
  live on the 12 known initiatives (7 respond, 5 don't — including Uniswap v4, a different Merkl
  campaign contract). Then read via the `DepositBribe` event, converted to $ (BOLD ~$1,
  second token via DefiLlama price history). `DepositBribe`'s topic0 found via
  4byte.directory then checked by decoding a real sample (plausible address in word 0,
  small epoch integer in word 3); `DepositIntoVotium` (see below) was not in the 4byte
  database — identified empirically by isolating the only event with exactly 32 bytes of data
  (a single `uint256` parameter) in the contract's raw logs.
- **Uniswap v4**: `Rewards` = PIL claimed onchain ÷ 0.97 (Merkl keeps 3 % of the rewards
  it distributes) — a given adjustment, applied to an already-verified figure.
- **"Bribes BOLD/USDC" (Convex)** — a special case, it doesn't receive a bribe but *sends* one:
  forwards the claimed BOLD to Votium to incentivize Convex/vlCVX gauge-weight votes towards
  the Curve BOLD/USDC gauge (confirmed: `gauge()` returns the same address on both contracts).
  Real amount read via `DepositIntoVotium`, not assumed equal to the PIL. "Revenue / $1 PIL" = value
  of the CRV emissions obtained ÷ value of the bribe sent — but shown as "—" when the CRV residual of the
  targeted Curve pool is $0 (which happens on almost every epoch, including some
  where an active bribe is proven onchain: the DefiLlama residual is a data gap here, not a
  measurement of zero — see the "Other incentives" limitation in the README). Never divided by a figure
  known to be unreliable that day.
