# shared/ — code shared by the Liquity dashboards

| File | Role | Used by |
|---|---|---|
| `steps.js` | Step runner for the `refresh.js` scripts: one log per step, retry, limited concurrency, short report (including the total number of RPC calls served by the cache). Loads `rpc-cache.js` into every child process (`NODE_OPTIONS`). | `liquity-pil-voting/refresh.js`, `charts-refresh.js` |
| `rpc-cache.js` | **Transparent JSON-RPC cache** (see below). | every script launched by a `refresh.js` |
| `charts-refresh.js` | Common refresh for the "Charts" dashboards: backup, steps, build, Node check, Edge check, PNG, report of values that moved > 5 %. | `liquity-charts`, `fork-charts`, `liquity-charts-venues`, `enosys-charts` |
| `edge-check.js` | Headless Edge check of a published page (JS errors, `undefined`/`NaN`), `--hash=#forks`, `--footer=`. Edge is only launched through PowerShell's `Start-Process`. | `refresh.js`, `check-page.js` |
| `chains.js` | Public RPC URLs per chain (Ethereum, Optimism, Base, Flare, HyperEVM). **An RPC goes down → change it here only.** | 15 scripts |
| `kyber.js` | KyberSwap quotes with retry on rate limits (only 4008/4011 = no route). | `fork-charts/scripts/quotes.js`, `liquity-charts-venues/scripts/venue-quotes.js` |
| `keccak.js` | Dependency-free Keccak-256 (selectors, topics). Replaces 6 identical copies. | ~25 scripts |

## The RPC cache (since 2026-11-11)

A call pinned to a past block (`eth_call`, `eth_getBalance`, `eth_getCode`, `eth_getStorageAt` at block N,
`eth_getLogs` from `fromBlock` to `toBlock`, `eth_getBlockByNumber` N) always returns the same thing once the block is
final. These responses are kept, compressed, in `../.rpc-cache/rpc.sqlite`. The next refresh only asks the RPCs for
blocks it has never seen.

- Nothing to change in the fetchers: `fetch()` is wrapped, and only POST JSON-RPC requests are examined.
- "Final" = at least N blocks below the head reported by that same RPC (64 on Ethereum ~13 min, 600 on
  Optimism/Base, 400 on Flare, 1,200 on HyperEVM). `latest`/`pending`, errors and empty blocks are never kept.
- `RPC_CACHE=off node refresh.js` disables it for one run; `node shared/rpc-cache.js --stats` gives its size;
  `--clear [chainId]` empties it (one chain or all). It can be deleted at any time: it rebuilds itself.
- To run a fetcher by hand with the cache: `node --require ../../shared/rpc-cache.js fetch-xxx.js` (from a folder under `dashboards/`).
- Explorer log pages (`?module=logs&action=getLogs`, Blockscout/Etherscan): a full page (1,000 logs) whose
  last log is more than an hour old is kept too (Ēnosys APS pagination: 63 s → 8 s).
- After each call, `globalThis.__rpcCacheLastHit` says whether it was served by the cache: the politeness pauses between
  calls (`pace()` in `lib-onchain.js`) are then skipped, since no RPC was hit.

Measurements of 2026-11-11 (full refresh of the PIL dashboard + forks, data of finished epochs identical):

| | before | cold (empty cache) | warm |
|---|---|---|---|
| total duration | 15.2 min | 7.9 min | **1.4 min** |
| forks `refresh-all` | 899 s | 428 s | 48 s |
| RPC calls sent | ~6,000 | 3,959 | 217 (95 % served by the cache) |

A weekly refresh (one epoch of new blocks) falls between the two columns.

Two fixes found while measuring, unrelated to the cache:
- `fork-pools-dashboard/scripts/lib.js` retried a **revert** 8 times (~29 s of pauses per call): `fetch-curve.js`
  probed `dynamic_fee()` on pools that don't have it → 2 min lost on every run (147 s → 24 s). A revert is
  now returned at once, same message format. Same in `lib-onchain.js` and `fetch-pools-curve-optimism.js`.
- A fetcher that gets `null` from an RPC silently skips the epoch (Euler epoch 67 lost in the 2026-11-11 15:18 refresh):
  the `refresh.js` report now flags any epoch lost since the previous run.
