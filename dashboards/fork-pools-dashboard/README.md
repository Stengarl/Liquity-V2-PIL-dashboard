# Fork Stablecoin Pools — venues of the Liquity V2 forks

The "Friendly fork venues" page of the PIL dashboard (`#forks` tab): the venues of the stablecoins of the Liquity V2 forks
— **feUSD** (Felix, HyperEVM), **CDP** (Ēnosys, Flare), **BD** (Base Dollar, Base), **USDaf** (Asymmetry, Ethereum),
**JPYdf** (JPY DeFi, Ethereum) — in the same tables as the BOLD venues (DEX, lending, Stability Pools), same
epochs, without the PIL columns. It is injected into `../liquity-pil-voting/dashboard.html` by `merge-into-pil.js`.

## Refreshing

Nothing to run here: the PIL dashboard's `node refresh.js` (`../liquity-pil-voting`) runs `scripts/refresh-all.js`
(all collectors, chains in parallel, logs in `logs/<date>/`), then `build.js` and `merge-into-pil.js`.
By hand: `node scripts/refresh-all.js && node build.js && node merge-into-pil.js`.

- **Never delete `data/enosys-rflr-snapshots.json`**: rFLR is offchain, and this file is its only history.
- `data/raw/` = incremental log caches (186 MB): can be deleted, but rebuilding HyperEVM takes ~1 h.
- Details per chain and per source (Stability Pools, links, HyperEVM, Ēnosys APS/rFLR, Aero, CRV…): `METHODOLOGY.md`.
  Version history: `CHANGELOG.md`.

## Pools tracked (18 + 16 Stability Pools)

| Coin | Pool | Chain | Method |
|---|---|---|---|
| JPYdf | Uniswap v4 JPYdf/USDC (opened 2026-10-15) | Ethereum | `fetch-univ4.js`: PoolManager Swap, DefiLlama TVL |
| JPYdf | Uniswap v4 JPYdf/JPYC (opened 2026-10-28, added 2026-11-24) | Ethereum | `fetch-univ4.js`: volume at the JPYdf price of the JPYdf/USDC pool, TVL rebuilt from the positions (`ModifyLiquidity`) |
| USDaf | Uniswap v4 USDaf/USDT; Curve USDaf/scrvUSD, USDaf/frxUSD, fxUSD/USDC/USDaf/BOLD | Ethereum | `fetch-univ4.js`, `fetch-curve.js ethereum` (CRV per gauge, onchain) |
| CDP | Ēnosys DEX v3 CDP/USDT0, CDP/FXRP, CDP/WFLR | Flare | `fetch-v3.js flare` + `fetch-enosys-incentives.js` |
| BD | Aero BD/USDC (`0x11cc…d82f`, opened 2026-10-26) | Base | `fetch-aero.js`: the pool's Swap/Fees + the LeafVoter's `GaugeCapSettled` |
| BD | Aerodrome BD/USDC (dead since 10-22, kept for history) | Base | `fetch-aerodrome.js` |
| feUSD | Curve feUSD/USDe | HyperEVM | scan by `fetch-v3.js hyperevm`, then `fetch-curve.js` |
| feUSD | HyperSwap v3 feUSD/WHYPE, /USDXL, /USDT0, /USDHL; Project X feUSD/USDT0 | HyperEVM | `fetch-v3.js hyperevm` |
| feUSD | HypurrFi feUSD (lending, Aave v3) | HyperEVM | `fetch-hypurrfi.js` |

Selection: > ~$5k TVL on 2026-10-20 (rescanned on 2026-11-03 and 2026-11-24) (GeckoTerminal, DefiLlama, Merkl, Curve API, front-ends). Excluded: SP,
pools < $5k, Beefy vault (wrapper), HyperCore FEUSD/USDC spot order book (no LP).
