# Fork Stablecoin Pools — historique

Sorti du README le 11/11/2026 (les commandes d'avant `refresh-all.js` / `refresh.js` sont gardées pour mémoire).

## 24/11/2026 — Uniswap v4 JPYdf/JPYC ajoutée (18 venues DEX/lending + 16 SP)

Balayage des venues du 24/11 (GeckoTerminal, DefiLlama, Morpho, Euler, Merkl, Pendle, liquity.org/earn, branches onchain) : seule nouvelle venue retenue, **Uniswap v4 JPYdf/JPYC** 0,05 % (poolId `0x494f…2e27`, ouverte le 28/10, sans hook, frais protocole 125/125 pips). Pas de côté USD ni de pool DefiLlama → `fetch-univ4.js` la valorise au **prix JPYdf de l'epoch** (dernier prix de la pool JPYdf/USDC, qui doit rester en premier dans la config) et **reconstruit sa TVL depuis les positions** (`ModifyLiquidity` : plage de ticks × liquidité, convertie au dernier prix de l'epoch, frais non collectés exclus). Champ `tvlPositionsUsd` écrit pour les trois pools v4 en contrôle de DefiLlama : JPYdf/USDC ~500 k$ en positions contre 383–419 k$ chez DefiLlama (GeckoTerminal 495 k$), USDaf/USDT 88 k$ des deux côtés. Contrôles JPYdf/JPYC : TVL 47,1 k$ (GT 46,5 k$), volume epoch 80 82,3 k$ (somme OHLCV GT 82,0 k$). Ajout de JPYC (`0xe7c3…3c29`, 18 déc.) dans `TOKENS.ethereum`.

# Fork Stablecoin Pools — tableau des pools des forks de Liquity V2

Le tableau « BOLD pools » du PIL dashboard (`../liquity-pil-voting/`), appliqué aux stablecoins des forks de
Liquity V2 : **feUSD** (Felix, HyperEVM), **CDP** (Ēnosys Loans, Flare), **BD** (Base Dollar, Base), **USDaf**
(Asymmetry, Ethereum, ajouté le 22/10), **JPYdf** (JPY DeFi, Ethereum). Mêmes composants (tableau triable, détail par epoch, comparaison), mêmes epochs (gouvernance
Liquity, jeudi 00:00 UTC), mais **sans les colonnes PIL** : aucun de ces forks ne l'a activé. Page en anglais,
standalone pour l'instant (pensée pour être intégrée au PIL dashboard plus tard : même CSS, même police, mêmes
fonctions, mêmes champs par epoch).

Artifact publié : https://claude.ai/artifact/JbCYqJgfo6RXVVJrfG4DQV (v1, 20/10/2026 ; v2, 22/10/2026 : USDaf ajouté, epoch 76 ;
v3, 03/11/2026 : rafraîchissement, epochs jusqu'à 78 — dernière complète 77 ; fusionné dans le PIL dashboard v38 ;
v4, 03/11/2026 : **Aero BD/USDC ajoutée** (17 venues), PIL dashboard v39 ;
v5, 03/11/2026 : **16 Stability Pools des forks ajoutées** (33 venues, filtre « Venue type »), PIL dashboard v40 ;
v6, 04/11/2026 : rendement des SP = minté **+ intérêts courus non encore mintés**, PIL dashboard v41 ;
v7, 04/11/2026 : **un lien « Open on <app> » par venue** (icône sur la ligne + lien dans le détail, comme les BOLD venues), PIL dashboard v42 — l'artifact autonome n'a pas été republié).

Page : `fork-pools.html` (contenu de page, sans squelette : c'est ce qui est publié comme Artifact).


## Rafraîchir

Ordre (depuis ce dossier) :

1. `node scripts/fetch-v3.js flare` (≈ 2 min ; cache `data/raw/swaps-flare.json`, incrémental)
2. `node scripts/fetch-v3.js hyperevm` (premier passage ≈ 45-60 min : 1 000 blocs max par `eth_getLogs` ;
   ensuite incrémental, segments sauvegardés au fil de l'eau dans `data/raw/swaps-hyperevm.json`)
3. `node scripts/fetch-curve.js hyperevm` (lit le scan HyperEVM de l'étape 2) et `node scripts/fetch-curve.js ethereum` (scan propre, cache `data/raw/curve-ethereum.json`)
4. `node scripts/fetch-hypurrfi.js`, `node scripts/fetch-aerodrome.js`, `node scripts/fetch-univ4.js`
5. `node scripts/fetch-sp.js` (Stability Pools des 5 forks ; ~15 min la première fois, puis seules les deux dernières epochs sont recalculées)
6. `node scripts/fetch-enosys-incentives.js` (APS onchain + **relevé rFLR du jour**, ajouté à
   `data/enosys-rflr-snapshots.json` : ne pas supprimer ce fichier, c'est le seul historique rFLR)
7. `node build.js` → `fork-pools.html` ; `node scripts/make-preview.js` → `_preview.html` pour `npx serve`
   (config `fork-pools` dans `.claude/launch.json`, port 5176)

Les étapes 1, 2 et 4 peuvent tourner en parallèle (RPC différents ; un cache de blocs d'epoch par chaîne).


## Fusion dans le PIL dashboard (depuis le 26/10/2026)

Depuis le 27/10 (v34), le PIL dashboard (`../liquity-pil-voting/dashboard.html`, artifact
https://claude.ai/artifact/4MM2zFrYq9jHNpuLc8bY7X) a deux pages et deux onglets dans le header : « PIL voting » et
« Friendly fork venues » (adresse `#forks`), chacune avec sa méthodologie. Rafraîchir :

1. `node scripts/refresh-all.js` (tous les collecteurs, chaînes en parallèle, logs dans `logs/<date>/`)
2. `node build.js` → `fork-pools.html` (page autonome) + `dist/fork-section.html` + `dist/fork-script.html`
3. `node merge-into-pil.js` → insère ou remplace les six zones balisées `<!-- FORK-VENUES:… -->` de `dashboard.html`
   (CSS des onglets, onglets du header, ouverture/fermeture des deux pages, méthodologie `#forkFooter`, scripts). Le
   contenu PIL entre ces zones n'est pas modifié (vérifié égal à la v32 une fois les zones retirées). Copie v32 d'origine :
   `dashboard.html.v32-before-forks.bak`.
   Sauvegarde `dashboard.html.before-fork-merge.bak`.

Le code de la section est dans un bloc `{ … }` (données `FORK_DATA`, identifiants `fork…`) et réutilise les composants
partagés du PIL dashboard (identiques au 26/10) : aucun nom ne se télescope, et les marqueurs de `splice-live-data.js`
(`const DATA = `, `POOLS_DATA`, `LI_DATA`, `function assert(`) restent uniques. Ordre conseillé lors d'un rafraîchissement
commun : pipeline PIL habituel (splice + patches de footer), puis étapes 1-3 ci-dessus.


## 2026-12-10 · Date ranges, as on the BOLD venues tab
- The page now works like the BOLD venues tab: venue-type picker (DEX pools / Lending markets / Stability Pools, with counts) + stablecoin filter, a chart range (1W, 1M, 3M, 6M, 1Y, All or two UTC dates) scoping a chart of a picked metric (stacked by venue, top 7 by TVL + "Other"; days up to 3 months, epochs beyond) and the table below it (flows summed over the range, TVL at its end, APR on the range's average TVL, Vol/TVL = volume / average TVL). Epoch-by-epoch detail and compare views unchanged.
- Removed: the 30-day volume (and 30-day Vol/TVL), the epoch picker, and the summary chart "Fork stablecoin pools, epoch by epoch" (the type chart replaces it).
- Daily rows: `scripts/lib.js` reads `FORK_PERIOD=day` (an env variable: the BOLD SP fetcher loads this lib too) → periods of one UTC day, `data/daily/`; `refresh-all.js` runs a daily pass after the epoch pass (`--daily-only` for that pass alone; the Ēnosys incentive readings stay per epoch). `build.js` packs them as `FORK_DATA.daily`, incentives = each epoch's figure spread over its days. Page code: `src/range.js` (adapted from ../liquity-pil-voting/venues/venues.js), inserted into app.js at `/*FORK-RANGE*/`.
- Checked: 7 daily rows = the epoch row (volume, fees, TVL) for every DEX and lending venue, epochs 81-83; SP interest within rounding, liquidations within 0.1 % (daily collateral price).
- First backfill: the four Felix SPs (HyperEVM) are missing — drpc's free quota ran out; `FORK_SP_SKIP=hyperevm` skips a chain and keeps its previous pools. They show "no daily rows yet" until a later run fills them. Fix in passing: an RPC "timeout ... exceeded" was read as "range too big" (lib.js) and not retried.
