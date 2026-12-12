# Liquity PIL Voting — historique (CHANGELOG)

Notes de version et décisions de méthode, des plus anciennes aux plus récentes, sorties du README le 11/11/2026
(le README ne garde que le mode d'emploi). Les commandes citées ici datent d'avant `refresh.js` : certains fichiers
(`build.js`, `fetch-pools-velodrome.js`, `patches/`) sont maintenant dans `../../_archive/`.


> **⚠️ Pipeline actuel (depuis le 24/09) : `dashboard-template.html` + `build.js` sont en retard sur
> l'artifact publié.** Une série de retouches (anglais, police custom, cartes triables, filtre
> initiatives retirées, durcissement JS) a été faite directement sur l'Artifact et jamais reportée
> dans le template. **Ne PAS lancer `node build.js` pour rafraîchir les données** — ça régénérerait
> une version obsolète et écraserait tout ça. À la place : lancer les `fetch-*.js` habituels, puis
> `node fetch-crv-gauge-emissions.js` (émissions CRV par epoch, lues on-chain), puis
> `node apply-vault-site-rates.js` (corrige les 5 coffres + le CRV de Curve avec les taux actuels
> des sites externes), puis `node splice-live-data.js` (réinjecte les données fraîches directement
> dans `dashboard.html` sans toucher au reste, et calcule l'epoch « settled » — voir plus bas).
> Détails complets dans la mémoire du projet (`project_liquity_pil_voting.md`, passes du 24, 29/09
> et 01/10).
>
> **Depuis le 05/10, 18 pools** : `fetch-pools-curve-optimism.js` (Curve HAI/BOLD sur Optimism → 
> `data/pools-curve-optimism.json`) et `fetch-pools-asymmetry.js` (branche ysyBOLD d'USDaf →
> `data/pools-asymmetry.json`). Les deux s'arrêtent au `generatedAt` de `data/pil-voting-data.json` :
> les lancer **après** `fetch-data.js`. Rien à mettre à jour à la main pour USDaf (rendement ysyBOLD lu
> onchain) ; pour HAI/BOLD, le taux KITE (50/jour, gouvernance HAI) est une constante en tête du script,
> à revérifier sur tally.xyz/gov/hai si une nouvelle proposition passe. `splice-live-data.js` fusionne
> tout `data/pools-*.json` tout seul.
>
> **Depuis le 13/10, 19 pools** : `fetch-pools-inverse.js` (marché FiRM ysyBOLD d'Inverse Finance,
> `0xa956…f02d` → `data/pools-inverse.json`), lui aussi calé sur le `generatedAt` de
> `data/pil-voting-data.json` → à lancer **après** `fetch-data.js`. TVL = ysyBOLD des escrows (transferts
> ysyBOLD, vérifiés = `balanceOf`) × prix ysyBOLD ; « LP fees » = rendement ysyBOLD mesuré onchain, au
> pas journalier ; « Other incentives » = BOLD des campagnes Merkl FIRM_DEBT (financées par Inverse, pas
> du PIL), termes lus sur l'API Merkl, montants recalculés depuis la dette DOLA onchain (règle MAX_APR) et
> recoupés avec les montants accumulés par Merkl quand ils couvrent le snapshot. Rien à mettre à jour à
> la main ; une nouvelle campagne Merkl sur ce marché est prise automatiquement. Premier dépôt le
> 13/10/2026 09:52 UTC ; première ligne remplie au rafraîchissement du 15/10 (epoch 75 : TVL 1,04 M$,
> APR 7,1 % sur la TVL pondérée dans le temps). `node fetch-pools-inverse.js --live --out=<fichier>` ignore le
> snapshot (contrôles seulement). Patch de page : `patches/inverse-firm-2026-10-13.js` (one-off).
>
> **Depuis le 22/10 (v30) : trois tableaux (DEX / Lending / Vault) et côté emprunteur.** Nouveau lot
> `fetch-borrow-rates.js` → `data/borrow-rates.json` (taux d'emprunt brut + dette par epoch des 5 marchés
> de lending : Euler eBOLD-1 `interestRate()`, Tangent `irCheckpoints` de son IRCalculator, Flexmeow
> `total_weighted_debt/total_debt`, Asymmetry ActivePool, Inverse = prix DBR DefiLlama), calé sur le snapshot →
> à lancer **après** les lots pools ; `splice-live-data.js` l'exige (erreur s'il manque) et marque ces pools
> `borrowSide`. `fetch-pools-inverse.js` range désormais le Merkl BOLD en `incentivesBorrowersUsd` (plus en
> « Other incentives ») et ajoute `avgDebtUsd` ; l'APR prêteur n'inclut plus ce Merkl (ep. 76 : 7,1 % → 4,2 %).
> La page calcule Borrow APR = taux brut − (PIL + incentives emprunteurs) × 52 / dette. Patch de page :
> `patches/lending-tables-2026-10-22.js` (one-off). Sauvegardes : `dashboard.html.v29-before-lending-tables.bak`,
> `*.v29.bak`, `data-backup-2026-10-22/pools-inverse.before-borrow-side.json`.
>
> **Depuis le 22/10 (v32), 16 pools : Velodrome BOLD/USDC, Velodrome BOLD/LUSD et Aerodrome BOLD/USDC retirées** (Aero.xyz est
> sorti, ces pools sont périmées ; les pools Aero.xyz seront ajoutées quand leur taille sera suffisante). `data/pools-velodrome.json`
> déplacé dans `data-retired/pools-velodrome.2026-10-22.json` → **ne plus lancer `fetch-pools-velodrome.js`** (il recréerait le fichier et
> `splice-live-data.js` remettrait les 3 pools). Patch de page : `patches/remove-velo-aero-2026-10-22.js` (one-off). Sauvegarde :
> `dashboard.html.v31-before-velo-removal.bak`.
>
> **v36 (29/10, même jour)** : graphique « Vote share evolution » retiré (le graphique BOLD par epoch a un mode %) ; Incentive flows
> s'ouvre sur la dernière epoch réglée ; Borrow APR coloré par le texte seul ; **projection hebdomadaire live des xAERO** d'Aero BOLD/USDC
> (`incentivesProjection` dans `fetch-pools-aero.js` : `projectedCumulativeRewardShare(gauge)` du voter sur la dernière heure avant le bloc
> courant × 7 j, prix xAERO du jour, TVL du pool à ce bloc) affichée sous les valeurs mesurées (« ≈ … live »), hors tri/classement. Relancer
> `fetch-pools-aero.js` juste avant de publier pour une projection fraîche. Patch : `patches/v36-layout-aero-projection-2026-10-29.js`.
> **v37 (29/10)** : la projection moyenne désormais sur **24 h** (`PROJECTION_WINDOW_S` = 86 400). Le cap d'émission d'Aero
> est recalculé toutes les ~10 min, bondit après chaque swap et retombe au plancher en quelques heures : la fenêtre d'1 h
> était tombée sur un pic (490 xAERO/sem, contre 108 sur 24 h). Texte du dashboard adapté par
> `patches/aero-projection-24h-2026-10-29.js`. Sauvegardes : `*.v36.bak`, `dashboard.html.v36-before-proj24h.bak`.
>
> **Depuis le 29/10 (v35) : Aero BOLD/USDC ajoutée, Euler Liquity Hub BOLD retirée, liens vers les apps.** Nouveau lot
> `fetch-pools-aero.js` → `data/pools-aero.json` (pool CL Aero.xyz 0x82CC…5362 sur Ethereum, pas sur DefiLlama : TVL = soldes
> BOLD+USDC du pool, APR sur TVL pondérée dans le temps ; LP fees = part non stakée, 100 % stakée → 0 ; incitations = xAERO
> accumulés par les stakers, `earned()` fin − début + émissions claim/deferred, recoupé avec `projectedCumulativeRewardShare` du
> voter), calé sur le snapshot → à lancer **après** `fetch-data.js`. Euler eBOLD-1 (~500 $ restants) retirée à la source :
> `fetch-pools-vaults.js`, `fetch-borrow-rates.js` (son taux reste lu pour les emprunteurs esBOLD-1) et `apply-vault-site-rates.js`.
> Liens : `VENUE_URL` dans la page (fournis par l'équipe ; Asymmetry et Inverse sans lien). Patch de page :
> `patches/epoch77-aero-links-2026-10-29.js` (one-off, epoch 77 + footer). Sauvegardes : `data-backup-2026-10-29/`,
> `dashboard.html.v34-before-epoch77.bak`, `*.v34.bak` ; logs `logs-2026-10-29/`.
>
> **Rafraîchissement du 15/10 (epoch 75, v28)** : `mainnet.base.org` répondait `-32011 request limit
> reached` à tout appel → `fetch-pools-velodrome.js` lit désormais Base via la passerelle publique Tenderly
> (`gateway.tenderly.co/public/base`, 1 000 blocs par `eth_getLogs`, concurrence 3, -32011 ajouté aux codes
> réessayés). Euler esBOLD-1 n'affiche plus que son « Lending APY » (0,00 %) : le taux appliqué est
> maintenant le rendement propre de sBOLD (`api.liquity.org` `sBOLD.weekly_apr`), voir
> `apply-vault-site-rates.js`. Patch du footer : `patches/epoch75-footer-2026-10-15.js` (one-off).
> Sauvegardes : `data-backup-2026-10-15/`, `dashboard.html.v27-before-epoch75.bak`, `*.v27.bak`.
>
> **Rafraîchissement du 22/10 (epoch 76, v29)** : pipeline inchangé, aucun RPC en panne. Taux : Euler eBOLD 0,70 %, sBOLD 4,62 %, Tangent « Current vAPR » 6,05 %, Pendle +0,11 pt, KITE 50/jour (aucune proposition HAI depuis le 14/10). Patch du footer : `patches/epoch76-footer-2026-10-22.js` (one-off). Sauvegardes : `data-backup-2026-10-22/`, `dashboard.html.v28-before-epoch76.bak`, `*.v28.bak` ; logs `logs-2026-10-22/`.
>
> **Epoch « settled » (depuis le 01/10)** : le PIL d'une epoch E n'apparaît on-chain qu'une fois
> chaque initiative qualifiée passée par `claimForInitiative`, appel *manuel* fait pendant l'epoch
> E+1 (heures à jours après la clôture). Tant que `claims < initiatives qualifiées`, l'epoch est
> « pending » : `splice-live-data.js` écrit `DATA.latestSettledEpoch` (= E−1) et
> `DATA.pendingClaimsEpoch` (= E), les cartes/rangs de la page lisent `SETTLED_EPOCH` au lieu de
> `latestCompletedEpoch`, la barre E du graphique BOLD est estompée. Re-lancer le pipeline une fois
> les claims arrivés bascule les cartes sur E sans rien changer d'autre. À mémoriser : **un
> rafraîchissement fait juste après un jeudi 00:00 UTC ne fera pas avancer les cartes**.
>
> **Rafraîchir juste après la bascule du jeudi 00:00 UTC (depuis le 08/10)** : l'API Liquity est
> reconstruite toutes les heures (GitHub Action, ~:08-:30) et rate les derniers changements de vote
> pendant ~1,5 h. `fetch-data.js` lit donc l'allocation directement dans le contrat
> (`Governance.initiativeStates`) au dernier bloc de l'epoch qui vient de se terminer et au bloc
> courant, et prend `latestCompletedEpoch` sur l'horloge. Validé : identique au wei au snapshot de votes
> du contrat. Plus besoin d'attendre l'API.
>
> **Sources de taux « de site »** (à re-vérifier à chaque passe, constantes en tête de
> `apply-vault-site-rates.js`) : Euler (`app.euler.finance/lend/<addr>?network=1`, Supply APY),
> Tangent (`app.tangent.finance/<market>/deposit-borrow`, « Collateral vAPR »), Pendle
> (`api-v2.pendle.finance`, `aggregatedApy − underlyingApy` plancher 0). Le CRV de Curve n'est plus un
> taux de site : `fetch-crv-gauge-emissions.js`. **Flexmeow n'est plus un taux de site depuis le 06/10** :
> TVL = collatéral ysyBOLD × prix ysyBOLD en BOLD, rendement = hausse de ce prix mesurée onchain
> (`ysyBoldPriceAt` dans `lib-onchain.js`, même méthode que la branche USDaf). `fetch-pools-vaults.js`
> s'arrête aussi au `generatedAt` de la gouvernance depuis le 06/10 → le lancer après `fetch-data.js`.

> **Depuis le 04/11 (v42), 4ᵉ tableau « Stability Pools » : les 3 SP de Liquity V2** (ETH `0x5721…f9bf`, wstETH `0x9502…e56b`,
> rETH `0xd442…8695`). Lot `fetch-pools-liquity-sp.js` → `data/pools-liquity-sp.json` (`kind: "sp"`), calé sur le snapshot →
> à lancer **après** `fetch-data.js` ; il réutilise `../fork-pools-dashboard/scripts/{lib,epochs,keccak}.js` (RPC, cache des blocs
> d'epoch Ethereum) et cache ses mints dans `data/raw-sp-ethereum.json` (incrémental, ~41 k mints). TVL = `getTotalBoldDeposits()`
> (BOLD à 1 $) ; rendement = BOLD **minté** vers la SP (`Transfer` depuis 0x0) + Δ `ActivePool.calcPendingSPYield()` sur l'epoch,
> rangé en `feesUsd` ; gains de liquidation non comptés (`spCollBalance` dans le détail). Epoch 77 : 22,6 M$, 20,8 k$ de rendement,
> 4,5–5,5 % APR. Page : `poolCategory` → 'sp', métriques PIL/Other/Total/Rev-per-PIL exclues (`only`), libellés `sp`, couleurs des
> pools existantes inchangées (SP classées après pour les 7 couleurs), liens liquity.app/earn/<branche>. Patch :
> `patches/liquity-sp-2026-11-04.js` (one-off, limité à la partie avant `const FORK_DATA = `). Sauvegarde : `dashboard.html.v41-before-liquity-sp.bak`.
> Même jour : **liens « Open on … » pour chaque venue des forks** (voir le README de `../fork-pools-dashboard`).

> **Depuis le 26/10 (v33), section « Friendly fork venues »** sous les BOLD venues : pools des stablecoins des forks
> (feUSD, CDP, BD, USDaf, JPYdf). Elle est produite par `../fork-pools-dashboard/` et injectée par
> `node ../fork-pools-dashboard/merge-into-pil.js` dans trois zones balisées `<!-- FORK-VENUES:… -->` (voir le README
> de ce dossier). `splice-live-data.js` n'y touche pas ; relancer le merge après chaque rafraîchissement des forks.

Trois volets, un seul dashboard :
1. **Gouvernance PIL** — qui vote pour quoi (`fetch-data.js`)
2. **Pools BOLD** — TVL/volume/fees/revenus par pool, construit protocole par protocole
   (`fetch-pools-<protocole>.js`, un fichier par lot)
3. **Liquidity Initiatives** — une carte par initiative, détail epoch par epoch (vote %, rewards,
   bribes reçus/envoyés), en reprenant les stats du volet 2 (`fetch-liquidity-initiatives.js`)

Volets 2 et 3 se naviguent en lignes cliquables pleine largeur (une par pool / par initiative,
TVL + APR ou Vote % + Rewards en aperçu, pas de graphique sur la ligne elle-même) plutôt qu'en
tableau. Cliquer une ligne ouvre son détail : un seul graphique, avec une liste de métriques
cochables juste au-dessus (une seule cochée = axe en unités réelles ; plusieurs = normalisées
sur 0-100% de leur propre plage pour rester comparables malgré des unités différentes, la vraie
valeur restant lisible au survol). Cocher plusieurs lignes fait apparaître un outil de
comparaison équivalent, mais entre pools/initiatives sur une seule métrique au choix.

La méthodologie complète (sources, formules, limites connues) est repliée par défaut en bas de
page, dépliable via un simple `<details>`.


## Rafraîchir les données

```bash
node fetch-data.js              # volet 1 : gouvernance -> data/pil-voting-data.json
node fetch-pools-curve.js       # volet 2, lot Curve -> data/pools-curve.json
node fetch-pools-velodrome.js   # volet 2, lot Velodrome/Aerodrome -> data/pools-velodrome.json
node fetch-pools-uniswap-v3.js  # volet 2, lot Uniswap v3 -> data/pools-uniswap-v3.json
node fetch-pools-uniswap-v4.js  # volet 2, lot Uniswap v4 -> data/pools-uniswap-v4.json
node fetch-pools-pendle.js      # volet 2, lot Pendle -> data/pools-pendle.json
node fetch-pools-vaults.js      # volet 2, lot coffres non-DEX -> data/pools-vaults.json
node fetch-liquidity-initiatives.js  # volet 3 : bribes -> data/liquidity-initiatives.json
node fetch-crv-gauge-emissions.js # CRV/semaine par epoch (GaugeController) -> data/crv-gauge-emissions.json
node fetch-borrow-rates.js       # taux d'emprunt + dette des marchés de lending -> data/borrow-rates.json (après les lots pools)
node apply-vault-site-rates.js   # taux de site + CRV par epoch -> patch data/pools-*.json en place
node splice-live-data.js         # réinjecte les données dans dashboard.html (PAS build.js, voir ⚠️)
```

(`node build.js` = ancien pipeline, **ne pas utiliser** tant que `dashboard-template.html` n'a pas
été resynchronisé avec l'artifact.) Puis republier `dashboard.html` via l'outil Artifact (même
URL, nouvelle version). `fetch-pools-velodrome.js` ne rescanne plus tout l'historique de Base depuis le
08/10 (les RPC Base publics plafonnent `eth_getLogs` : 500 blocs sur mainnet.base.org, qui a ensuite
bloqué nos appels le 15/10 ; 1 000 sur Tenderly, utilisé depuis) : il reprend les epochs déjà
terminées dans le `data/pools-velodrome.json` précédent et ne scanne que la suite (~3 min pour une
semaine). Ne pas supprimer ce fichier avant de le relancer, sinon il retombe sur un scan complet
(~33 000 appels). Les autres lots durent quelques secondes à une minute et peuvent tourner en
parallèle (fichiers de sortie distincts).

## Fichiers

- `fetch-data.js` — volet 1 : collecte + calcul (formule de vote onchain
  `votes(t) = LQTY*t - offset`, seuil 2 %, exclusion des initiatives désinscrites du
  dénominateur)
- `fetch-pools-curve.js` — volet 2, lot Curve : TVL + volume/fees onchain + jointure PIL
- `fetch-pools-velodrome.js` — volet 2, lot Velodrome/Aerodrome : idem + ratio staké/gauge +
  taux d'émission VELO/AERO réel
- `fetch-pools-uniswap-v3.js` — volet 2, lot Uniswap v3 : idem + `feeProtocol` historique
- `fetch-pools-uniswap-v4.js` — volet 2, lot Uniswap v4 : PoolManager singleton, poolId indexé,
  PIL vérifié via `UNIV4_POOL_ID()`
- `fetch-pools-pendle.js` — volet 2, lot Pendle : API propre de Pendle (pas de scan de logs)
- `fetch-pools-vaults.js` — volet 2, lot coffres non-DEX (Euler×2, IPOR, Tangent, Flexmeow) :
  TVL + revenu par lecture d'état historique, pas d'évènements ; jointure PIL vérifiée pour IPOR
- `fetch-liquidity-initiatives.js` — volet 3 : scan `DepositBribe`/`DepositIntoVotium` sur les
  initiatives qui les implémentent -> `data/liquidity-initiatives.json`
- `lib-onchain.js` — helpers partagés par `fetch-pools-vaults.js` et
  `fetch-liquidity-initiatives.js` (recherche de bloc par timestamp notamment) ; les scripts DEX
  restent volontairement autonomes
- `fetch-crv-gauge-emissions.js` — émissions CRV/semaine des gauges Curve suivies, par epoch ≥ 70
  (`CRV.rate() × gauge_relative_weight × 7 j`, au bloc de chaque epoch) + prix CRV spot DefiLlama
  -> `data/crv-gauge-emissions.json` (volontairement hors du motif `pools-*.json`). Remplace le
  taux CRV plat recopié à la main : les poids de gauge changent chaque jeudi 00:00 UTC, pile sur
  la frontière d'epoch (BOLD/USDC : 3 432 CRV ep. 70 → 2 091 ep. 73 → 2 790 ep. 74).
- `apply-vault-site-rates.js` — lit ce fichier + les constantes de taux de site, patche
  `data/pools-curve.json` / `pools-vaults.json` / `pools-pendle.json` (epochs ≥ 70)
- `splice-live-data.js` — injecte les données dans le `dashboard.html` vivant + calcule
  `latestSettledEpoch` / `pendingClaimsEpoch`
- `data-backup-2026-09-29/` — copie des `data/*.json` + `dashboard.html` d'avant la passe du 01/10
  (supprimable)
- `build.js` — fusionne `data/pil-voting-data.json` + tous les `data/pools-*.json` +
  `data/liquidity-initiatives.json`, injecte dans `dashboard-template.html` -> `dashboard.html`
- `dashboard-template.html` — template avec placeholders `__PIL_DATA_JSON__` /
  `__POOLS_DATA_JSON__` / `__LI_DATA_JSON__`
- `dashboard.html` — fichier généré, publié tel quel
- `data/pil-voting-data.json`, `data/pools-*.json`, `data/liquidity-initiatives.json` —
  datasets bruts (réutilisables pour Excel/Sheets)
- `.claude/launch.json` (à la racine `ARTIIIIIIIICLES/`) — sert `liquity-pil-voting/` en
  local sur `:5173` pour prévisualiser avant de publier (`serve`)


## 12/11/2026 — Vol/TVL des pools récents, période libre sur Incentive flows

- **Vol/TVL** : un pool de moins de 30 jours (2 à 4 epochs, ex. Aero BOLD/USDC depuis l'epoch 77) n'avait pas de
  ratio (il fallait 5 epochs). Son volume cumulé est maintenant ramené à 30 jours : total × (30/7) ÷ nb d'epochs
  (Aero BOLD/USDC epoch 79 : 11,6×). Calcul dans la page (bloc « 30-day volume precompute »), hors zone de splice.
- **Incentive flows** : 4e bouton « Custom… » → deux listes From / To (dates de début/fin de chaque epoch réglée)
  + bouton « Single epoch ». Les dates sont arrondies à l'epoch entière (le PIL est payé par epoch hebdomadaire).
  `buildFlowModel` accepte maintenant un intervalle `[e0, e1]`.
- Sauvegarde avant modif : `dashboard.html.before-flows-period.bak`.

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

## 12/12/2026 — liste des venues automatique

Demande : « le dashboard doit chercher les nouvelles venues, les intégrer, et retirer les venues obsolètes de façon
automatique » (venue intéressante = ≥ 20 000 $ de TVL pour Liquity, ≥ 10 000 $ pour un fork). Ajout de
`discover-venues.js`, `fetch-pools-auto.js`, `lib-venue-status.js`, `data/venue-registry.json` ; méthodologie 2.7.
Premier passage : 3 venues BOLD ajoutées (Uniswap v4 BOLD/USDC 0,001 % à hook, Beets v3 waSonUSDC/ONE/BOLD sur Sonic,
Frankencoin ysyBOLD) ; écartées par les garde-fous : Balancer v3 BOLD/USDT/USDaf/USDC (282 k$ affichés, 0 volume),
Bunni BOLD/USND (Arbitrum, 0 volume depuis août 2025), Uniswap v4 BOARDED/BD (mèmecoin). 12 venues de forks retirées
(SP Base Dollar ×4, SP USDaf tBTC, HyperSwap ×3, Project X, HypurrFi, Aerodrome BD/USDC, Curve USDaf/scrvUSD), aucune BOLD.
