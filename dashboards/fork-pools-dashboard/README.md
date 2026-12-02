# Fork Stablecoin Pools — venues des forks de Liquity V2

Page « Friendly fork venues » du PIL dashboard (onglet `#forks`) : les venues des stablecoins des forks de Liquity V2
— **feUSD** (Felix, HyperEVM), **CDP** (Ēnosys, Flare), **BD** (Base Dollar, Base), **USDaf** (Asymmetry, Ethereum),
**JPYdf** (JPY DeFi, Ethereum) — dans les mêmes tableaux que les venues BOLD (DEX, lending, Stability Pools), mêmes
epochs, sans les colonnes PIL. Elle est injectée dans `../liquity-pil-voting/dashboard.html` par `merge-into-pil.js`.

## Rafraîchir

Rien à lancer ici : `node refresh.js` du PIL dashboard (`../liquity-pil-voting`) exécute `scripts/refresh-all.js`
(tous les collecteurs, chaînes en parallèle, logs dans `logs/<date>/`), puis `build.js` et `merge-into-pil.js`.
À la main : `node scripts/refresh-all.js && node build.js && node merge-into-pil.js`.

- **Ne jamais supprimer `data/enosys-rflr-snapshots.json`** : rFLR est hors chaîne, ce fichier est son seul historique.
- `data/raw/` = caches de logs incrémentaux (186 Mo) : supprimables, mais la reconstruction HyperEVM prend ~1 h.
- Détails par chaîne et par source (Stability Pools, liens, HyperEVM, Ēnosys APS/rFLR, Aero, CRV…) : `METHODOLOGIE.md`.
  Historique des versions : `CHANGELOG.md`.

## Pools suivies (18 + 16 Stability Pools)

| Coin | Pool | Chaîne | Méthode |
|---|---|---|---|
| JPYdf | Uniswap v4 JPYdf/USDC (ouverte le 15/10/2026) | Ethereum | `fetch-univ4.js` : Swap du PoolManager, TVL DefiLlama |
| JPYdf | Uniswap v4 JPYdf/JPYC (ouverte le 28/10, ajoutée le 24/11/2026) | Ethereum | `fetch-univ4.js` : volume au prix JPYdf de la pool JPYdf/USDC, TVL reconstruite depuis les positions (`ModifyLiquidity`) |
| USDaf | Uniswap v4 USDaf/USDT ; Curve USDaf/scrvUSD, USDaf/frxUSD, fxUSD/USDC/USDaf/BOLD | Ethereum | `fetch-univ4.js`, `fetch-curve.js ethereum` (CRV par gauge onchain) |
| CDP | Ēnosys DEX v3 CDP/USDT0, CDP/FXRP, CDP/WFLR | Flare | `fetch-v3.js flare` + `fetch-enosys-incentives.js` |
| BD | Aero BD/USDC (`0x11cc…d82f`, ouverte le 26/10/2026) | Base | `fetch-aero.js` : Swap/Fees du pool + `GaugeCapSettled` du LeafVoter |
| BD | Aerodrome BD/USDC (morte depuis le 22/10, gardée pour l'historique) | Base | `fetch-aerodrome.js` |
| feUSD | Curve feUSD/USDe | HyperEVM | scan de `fetch-v3.js hyperevm`, puis `fetch-curve.js` |
| feUSD | HyperSwap v3 feUSD/WHYPE, /USDXL, /USDT0, /USDHL ; Project X feUSD/USDT0 | HyperEVM | `fetch-v3.js hyperevm` |
| feUSD | HypurrFi feUSD (prêt, Aave v3) | HyperEVM | `fetch-hypurrfi.js` |

Sélection : > ~5 k$ de TVL le 20/10/2026 (rebalayé les 03/11 et 24/11/2026) (GeckoTerminal, DefiLlama, Merkl, API Curve, front-ends). Exclus : SP,
pools < 5 k$, vault Beefy (wrapper), carnet spot HyperCore FEUSD/USDC (pas de LP).

