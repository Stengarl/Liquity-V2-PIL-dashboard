# Fork Stablecoin Pools — sources et méthode

Sorti du README le 11/11/2026.

## Stability Pools des forks (ajoutées le 03/11/2026)

Les SP des cinq forks sont dans le même tableau (type « Stability Pool », filtre « Venue type » dans la page) :
c'est là que dort l'essentiel de chaque stablecoin de fork. Branches énumérées onchain
(`stablecoin.collateralRegistryAddress()` → `CollateralRegistry.getTroveManager(i)` → `TroveManager.stabilityPool()`
/`activePool()`) puis **figées dans `scripts/pools-config.js`** (`SP_POOLS`) : chaque fork a renommé le getter de
dépôts d'après son stablecoin et un mauvais nom coûte ~30 s de retries par appel (`lib.rpc` réessaie même les
reverts). Getters vérifiés le 03/11 : `getTotalfeUSDDeposits()` (Felix), `getTotalJpydfDeposits()` (JPY DeFi),
`getTotalBoldDeposits()` (Ēnosys, Base Dollar, USDaf).

- **TVL** = dépôts au dernier bloc de l'epoch (archive). Prix : DefiLlama pour feUSD/CDP/USDaf, cote de la pool
  Aero pour BD (réutilisée depuis `pools-aero.json`/`pools-aerodrome.json`), **0,006345 $ pour JPYdf**
  (GeckoTerminal, pas de prix DefiLlama ; le yen n'a bougé que de quelques % sur la période).
- **Rendement** = part des intérêts emprunteurs versée à la SP. Deux méthodes (`method` dans la config) :
  - `mints` (Ethereum, Base, Flare) : stablecoin **minté vers la SP** (`Transfer` depuis `0x0` ; un seul scan de
    logs par chaîne, caché dans `data/raw/sp-<chain>.json`) **+ variation des intérêts courus non encore mintés**
    (`ActivePool.calcPendingSPYield()`, présent sur les cinq forks, déjà net des 25 % gardés par le fork, lu aux
    premier et dernier blocs de l'epoch). Sans ce second terme une epoch sans aucune interaction de trove affiche
    0 % alors que la SP gagne : **JPY DeFi n'a eu aucune interaction depuis l'epoch 77** (23 135 JPYdf en attente
    sur dUSDC le 04/11) — c'est le bug signalé par l'utilisateur le 04/11.
  - `interest` (HyperEVM, où un scan complet coûterait ~45 000 appels) : horloge d'intérêts de la branche,
    `ActivePool.aggWeightedDebtSum` (Σ dette × taux, 36 décimales) aux premier et dernier blocs de l'epoch,
    moyennés, × durée ÷ 1 an × `SP_YIELD_SPLIT` (75 % lu onchain sur Felix et Ēnosys).
  - Écart des deux méthodes sur l'epoch 77, une fois le terme « courus » ajouté : JPYdf dUSDC 20 433 estimé vs
    20 424 mesuré (+0,04 %), USDaf ysyBOLD 14,70 vs 14,76 (−0,4 %). `SP_YIELD_SPLIT` n'est public que chez Felix et
    Ēnosys (75 %) ; le ratio `calcPendingSPYield` ÷ `calcPendingAggInterest` vaut 0,75 sur les trois autres forks.
- **Gains de liquidation non comptés** (irréguliers, il faudrait un prix par liquidation) : le collatéral présent
  dans la SP en fin d'epoch est reporté (`spCollBalance`) comme signal qu'il y a eu des liquidations
  (ex. la SP WFLR d'Ēnosys détient 664 k WFLR).
- Branches écartées (< ~5 k$ de dépôts le 03/11) : Base Dollar rETH (400 BD), USDaf sUSDS/sfrxUSD/scrvUSD/WBTC18,
  et les six branches JPYdf vides.
- Les epochs antérieures au déploiement d'une branche sont sautées via `eth_getCode` (jamais de revert) et la date
  de déploiement est trouvée par recherche binaire ; les epochs déjà complètes sont relues depuis
  `data/pools-sp.json` et seules les deux dernières sont recalculées.

## Liens vers les apps (04/11/2026)

`url` de chaque venue dans `scripts/pools-config.js` (SP : table `SP_URL`), tous ouverts et vérifiés le 04/11. Formats : Curve
`/dex/<chaîne>/pools/<adresse>/deposit`, Ēnosys DEX `/liquidity/<adresse>`, HyperSwap `/explore/pools/<adresse>`, Project X
`/deposit?tokenA=…&tokenB=…&fee=100`, Aero `app.aero.xyz/deposit/8453-<adresse>`, SP `/earn/<collatéral>` sur chaque front-end
(Ēnosys Loans, **app.basedollar.org**, usdaf.asymmetry.finance, **app.jpydf.com** ; wcbBTC → `cbbtc`, dwstETH → `wsteth`, dUSDC → `usdc`).
Felix : une seule page pour ses 4 SP (**www.usefelix.xyz/cdp/lend** ; app.felix.finance ne répond plus). HypurrFi a migré vers
**app.hypurrfi.com** et ses marchés vers Euler : l'ancien marché « pooled » n'a plus de page publique → lien vers `/dashboard/pooled`.
Aerodrome BD/USDC : **pas de lien** (pool introuvable sur Aero). Nom de l'app = hôte (`FORK_APP` dans `src/app.js`). Les copies de
`src/_table.txt` / `_helpers.txt` / `_style.txt` ont été alignées sur le PIL dashboard (`linkOf`, `ICON.ext`, `.et-ext`, `.venue-link`).

## Points de vigilance

- **HyperEVM** : drpc fait les `eth_call` archive mais refuse `eth_getLogs` (offre gratuite) ; les logs passent par
  `rpc.hypurrscan.io`, `hyperliquid-json-rpc.stakely.io`, `rpc.hyperliquid.xyz` (1 000 blocs = 1 000 s par appel,
  ~45 000 appels pour l'historique, concurrence 40). thirdweb refuse les vieux blocs (« invalid block range »).
  GeckoTerminal OHLCV ne remonte que 6 mois (inutilisable pour l'historique).
- **DefiLlama `coins.llama.fi/chart`** : `searchWidth` doit être large (43 200 s) sinon des jours manquent pour les
  tokens peu cotés (APS) ; requêtes par tranches de 60 jours.
- **Ēnosys** : APS via 4 RewardManager successifs (`RewardsSetForPool`) puis le DualBandRewardManager
  `0x582c…e7aB` (depuis le 16/05/2026) qui **n'émet aucun événement de taux** → taux lu en archive à chaque epoch ;
  époques de 12 h sans swap non payées (`EpochSettled.hadSwaps`). Contrôle : APS réclamés < APS accumulés.
  **rFLR est hors chaîne** : seul l'APR courant est publié (`dex.enosys.global/api/flr/proxy/v2/stats/apy/incentives/rflr/batch`) ;
  converti en budget quotidien (APR × TVL ÷ 365, 90 k rFLR/jour sur CDP/USDT0 le 20/10) et appliqué à l'epoch du
  relevé et à la précédente. Avant : APS seulement (incitations sous-estimées, signalé dans la page).
- **Aero (aero.xyz)** : la pool qui a remplacé l'Aerodrome le 22/10. `sAMMV2-BD/USDC` `0x11cc…d82f` (factory `0x7858…ef2d`,
  premier mint 26/10 09:28 UTC), même ABI que les pools Aerodrome v2 (`getReserves`, `getAmountOut`, événements `Swap`/`Fees`).
  Gauge `0xfc3e…c8e4` (lue une fois via `FactoryRegistry 0x7b2a…8f3e` `gaugeToTarget`, puis codée en dur : le nouveau LeafVoter
  n'a pas de `gauges(pool)`) ; ~100 % des LP y sont stakés et `ClaimFees` envoie leurs frais aux allocateurs sAERO → frais LP ≈ 0.
  Aero mintant à la réclamation, la gauge ne détient aucun AERO et n'émet pas de `NotifyReward` : les émissions se lisent sur le
  LeafVoter `0x3824…4078` (même adresse que sur Ethereum), `GaugeCapSettled(gauge, effective, surplus, cap, weight)`.
  Cap = plancher du protocole (60,5 AERO/sem) et les votes demandent moins → surplus 0 pour l'instant. Aucun Liquidity Payment
  (`incentiveCount` = 0 sur le VotingRewardsManager `0x4e7f…aae3`).
- **Aerodrome** : ~100 % des LP stakés → frais aux votants, « LP fees » ≈ 0 ; AERO = `NotifyReward` du gauge par
  epoch. **Gauge tué à la migration vers Aero (22/10/2026)** : plus d'AERO dès l'epoch 77, TVL 185 k$ → 44 k$. Si BD
  réapparaît sur Aero, ajouter la nouvelle pool.
- **CRV (Curve Ethereum)** : sélecteur `gauge_relative_weight(address,uint256)` = `0xd3078c94` (pas `0x6207d866`, version sans date).
  Les APY CRV de l'API Curve sont calculés sur la seule liquidité stakée : fxUSD/USDC/USDaf/BOLD y affiche 13 % alors que
  son gauge a un poids nul depuis sa création. La pool Balancer v3 BOLD/USDT/USDaf/USDC est vide (282 k$ sur GeckoTerminal, à tort).
- **Uniswap v4 JPYdf/USDC** : fee switch Uniswap actif (`ProtocolFeeUpdated` 125/125 pips) ; montants des Swap
  signés côté swapper (amount0 < 0 = currency0 payé).
- CDP valorisé à son prix DefiLlama (~0,99 $), BD au prix coté par le pool Aerodrome (`getAmountOut`).

