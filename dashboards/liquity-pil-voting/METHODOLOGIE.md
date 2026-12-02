# Liquity PIL Voting — sources et méthode par volet

Détail des sources de données et des formules, pool par pool (sorti du README le 11/11/2026). La méthodologie
publiée est aussi dans le pied de page du dashboard (`<details>`).

## Volet 1 — Gouvernance PIL : sources de données (toutes gratuites)

- `api.liquity.org/v2/known-initiatives/ethereum.json` — noms/labels des initiatives
- `api.liquity.org/v2/governance/initiatives.json` — infos bribe
- `api.liquity.org/v2/governance/allocation/total/{address}.json` — historique des votes par initiative, epoch par epoch
- `api.liquity.org/v2/governance/latest_completed_epoch.json`
- `eth_getLogs` sur le contrat Governance (`0x807DeF5E7d057Df05C796F4bc75C3Fe82Bd6EeE1`) via
  le RPC public `https://gateway.tenderly.co/public/mainnet` — événements
  `RegisterInitiative` / `UnregisterInitiative` / `ClaimForInitiative` décodés directement
  (pas d'estimation pour les montants BOLD)

Constantes de config (seuil 2 %, durée d'epoch 7 j, etc.) lues dans
`liquity/bold/contracts/addresses/1.json` sur GitHub — pas d'appel RPC nécessaire pour ça.

## Volet 2 — Pools BOLD : sources de données

- TVL : `yields.llama.fi/chart/{pool}` (DefiLlama, historique quotidien complet depuis le
  lancement de chaque pool)
- Volume + fees : `eth_getLogs` directement sur le contrat de chaque pool (`TokenExchange`
  pour Curve), décodés et normalisés en $ — recoupé contre le volume 24h de DefiLlama
  (écart < 3 % sur BOLD/USDC)
- PIL : jointure exacte avec `data/pil-voting-data.json` (volet 1) via l'adresse de
  l'initiative, quand le pool en est une
- Autres incitations : résidu implicite (APY reward DefiLlama × TVL / 52) moins le PIL
  exact — c'est une approximation, pas une mesure directe (contrairement à tout le reste)

**Pièges découverts en cours de route** (les deux dangereux car silencieux) :
- Le RPC public (Tenderly gateway) renvoie un tableau vide, sans erreur, quand une requête
  `eth_getLogs` couvre une trop grande plage de blocs avec trop de résultats. Repéré parce
  que la pool Curve BOLD/USDC (la plus active) montrait 0 swap alors qu'elle a plusieurs
  centaines de milliers de $ de volume par jour. `fetch-pools-curve.js` et
  `fetch-pools-velodrome.js` découpent donc toujours en tranches (500k blocs sur
  mainnet/Optimism ; Base plafonne bien plus bas selon le RPC — voir `LOG_CHUNK_SIZE`).
- **"100 % des fees → LPs" est faux partout, mais jamais pour la même raison.** Quatre
  mécanismes de répartition trouvés jusqu'ici, chacun vérifié en direct onchain avant d'écrire
  du code, jamais supposé :
  - **Curve** : `admin_fee` constant à 50 % vers les holders de veCRV (`CurveStableSwapNG.vy`).
  - **Velodrome/Aerodrome** : le plus radical — staker ses LP tokens dans la Gauge (obligatoire
    pour toucher les émissions VELO/AERO) route 100 % des fees vers les *voters*, pas les LPs
    (`Gauge._claimFees()` → `feesVotingReward`). Les 3 pools couverts sont stakés à 91-100 %.
  - **Uniswap v3** : `feeProtocol` gouvernance-défini, lu sur `slot0()` — 25 % au protocole sur
    BOLD/USDC, LPs gardent 75 %.
  - **Uniswap v4** : même idée mais par pool (`ProtocolFeeUpdated`, poolId indexé) — 0,0125 %
    vers le protocole sur BOLD/USDC. Piège différent ici : le *swap fee* lui-même a changé en
    cours de route (500→625 pips) ; chaque `Swap` v4 inclut son taux appliqué, donc lu par swap
    plutôt que supposé constant — v3 n'a pas ce champ, donc un hardcode y aurait été invisible
    mais aurait aussi été correct puisque v3's fee tier ne change pas après déploiement (v4's peut).
  - **Pendle** : `reserveFeePercent` lu via `readState()` — 80 % vers la réserve protocole,
    seulement 20 % aux LPs. Le montant $ exact n'est pas reproduit (`feesUsd: null` plutôt
    qu'un 0 ou une estimation) : la courbe de taux de Pendle dépend du temps-jusqu'à-maturité
    par trade, même complexité que les émissions CRV de Curve. TVL/volume restent réels
    (API propre de Pendle), seuls fees/revenus/APR sont laissés non-vérifiés.

  Toujours vérifier qui touche vraiment les fees avant de coder une colonne "Fees LP" — ne
  jamais supposer que 100 % va aux LPs, et ne jamais supposer qu'un taux lu une fois reste
  constant si l'event le réémet à chaque fois (v4).
- **Un `int128` ABI-encodé n'est pas un `int256` tronqué.** Solidity sign-extend les entiers
  signés plus petits que 256 bits sur tout le mot — un `int128` négatif remplit les 128 bits
  du haut de `1` aussi, pas seulement ses propres 128 bits. Lire le mot entier comme un
  `int256` (vérifier le bit 255) marche toujours ; ne vérifier que le bit 127 comme si le
  reste était à zéro donne des montants ~2^128 fois trop grands. Repéré parce que
  `fetch-pools-uniswap-v4.js` sortait un volume à 1e73 $ au premier essai.

**Couverture : 16/16 pools — terminé.**
- **Lot Curve** (`fetch-pools-curve.js`) : BOLD/USDC, BOLD/LUSD, BOLD/avUSD, fxUSD/USDC/USDaf/BOLD
- **Lot Velodrome/Aerodrome** (`fetch-pools-velodrome.js`) : Velodrome BOLD/USDC, Velodrome
  BOLD/LUSD (Optimism), Aerodrome BOLD/USDC (Base)
- **Lot Uniswap v3** (`fetch-pools-uniswap-v3.js`) : BOLD/USDC
- **Lot Uniswap v4** (`fetch-pools-uniswap-v4.js`) : BOLD/USDC + BOLD/ETH — pools identifiés
  par poolId (bytes32) sur le PoolManager singleton, pas par adresse de contrat ; PIL de
  BOLD/USDC confirmé en lisant `UNIV4_POOL_ID()` en direct sur le contrat de l'initiative
  (pas une déduction par le nom)
- **Lot Pendle** (`fetch-pools-pendle.js`) : sBOLD — TVL + volume via l'API propre de Pendle
  (`api-v2.pendle.finance/core`, gratuite, sans clé), pas de scan de logs (AMM PT/YT trop
  complexe à reproduire pour un marché de cette taille)
- **Lot coffres non-DEX** (`fetch-pools-vaults.js`) : Euler eBOLD-1, Euler esBOLD-1, IPOR
  "rETHLPC", Tangent BOLD/USDC, Flexmeow ysyBOLD/USDC — pas de volume/vol-TVL (pas des DEX).
  Historique reconstruit en lisant l'état de chaque contrat à un bloc précis par epoch (pas
  d'évènements à horodater comme sur les DEX) :
  - Euler×2 et IPOR (coffres ERC-4626) : revenu = croissance du *share price* propre au coffre
    (`totalAssets/totalSupply`) × TVL précédente — isole le rendement du produit, pas celui de
    l'actif déposé (esBOLD-1 détient du sBOLD, qui s'apprécie tout seul).
  - **Piège trouvé en vérifiant plutôt qu'en supposant** : IPOR utilise le pattern standard
    ERC-4626 "decimals offset" — `decimals()=20` est la précision des *parts*, mais
    `totalAssets()` reste en décimales de l'actif sous-jacent (18, WETH). Diviser par 1e20 au
    lieu de 1e18 (mon premier réflexe) sous-évaluait la TVL de ce coffre d'un facteur 100 —
    confirmé via `convertToAssets()` avant d'écrire le pipeline complet, pas après coup.
  - Tangent : TVL propre, fees/revenus laissés non-vérifiés (même "reward cut" dynamique déjà
    signalé pour ce protocole).
  - Flexmeow (depuis le 06/10) : TVL = `collateral_balance()` × prix ysyBOLD en BOLD, revenu =
    hausse de ce prix entre deux fins d'epoch × TVL précédente (avant : delta de
    `unclaimed_protocol_fees()`, puis taux « Collateral APY » du site appliqué à plat).
  - Bloc trouvé par epoch via interpolation linéaire (bloc ≈ ancre + Δt / 12,06s) puis 2-4
    corrections itératives, validé empiriquement à la seconde près (une pente unique longue
    durée dérivait de ~2,5h sur 60 jours — insuffisant pour un échantillonnage hebdomadaire).
    Trouvé une seule fois et réutilisé pour les 5 coffres plutôt que refait pour chacun.
  - **IPOR a été rejoint après coup** : PIL était à $0 en dur au premier passage — l'initiative
    "IPOR Carry Vault" qui reçoit le vote n'est pas le coffre lui-même mais un contrat séparé
    qui échange le BOLD réclamé en WETH et le transmet à un "rewards manager". Jointure
    vérifiée en direct (pas par nom) : `getRewardsClaimManagerAddress()` sur le coffre ==
    `rewardsManager()` sur l'initiative. Les fees du coffre sont maintenant nettes du PIL
    (résidu de la croissance du share price), pour ne plus le compter deux fois.

### UI du deuxième volet : lignes pleine largeur avec toutes les métriques

Chaque pool est une ligne pleine largeur (comme une rangée de tableau, mais en rectangle) qui
affiche ses 10 métriques (TVL, volume, volume 30j, vol/TVL, fees LP, PIL, autres incitations,
total revenus, revenus/1$ PIL, APR) pour la dernière epoch complète, avec le même code couleur
qu'avant : 1ère place en jaune, 2ᵉ-5ᵉ en vert, par métrique, sur les 16 pools ("n/a"/"—"/$0
exclus du classement). Les 10 restent sur une seule ligne à toutes les tailles d'écran — la
bande de métriques défile horizontalement plutôt que de passer à la ligne quand ça ne tient pas
(mobile essentiellement ; sur desktop les 10 tiennent sans défiler).

Cliquer la ligne ouvre son détail epoch-par-epoch : un seul graphique, avec la liste des mêmes
métriques cochables en colonne à droite (empilée au-dessus du graphique sur petit écran). Une
seule cochée : axe en unités réelles. Plusieurs : chaque métrique est normalisée indépendamment
sur 0-100% de sa propre plage (sinon $ et % et × se mélangeraient sur un même axe linéaire), la
vraie valeur restant lisible au survol. "Volume 30j" reste une approximation : pas une vraie
somme quotidienne puisque le volume n'est mesuré que par epoch hebdomadaire — 4 epochs complètes
+ fraction au prorata de la 5ᵉ, 30/7 ≈ 4,29 epochs. Cocher plusieurs lignes fait apparaître un
outil de comparaison équivalent, mais entre pools sur une seule métrique au choix.

- **⚠️ dans l'en-tête du détail de Uniswap v4 BOLD/ETH** : PIL épisodique (pas garanti chaque
  epoch), aucune autre incitation identifiée, TVL peu profonde — l'APR y est un instantané
  epoch par epoch, pas un rendement stable à extrapoler.

## Volet 3 — Liquidity Initiatives : sources de données

Même principe que le deuxième volet : une ligne pleine largeur par initiative (les 12 jamais
enregistrées en gouvernance, retirées comprises), avec ses 8 métriques (vote %, rewards, bribes,
TVL/volume/APR du pool financé, revenus/1$ PIL, rewards/bribes) et le même code couleur — classé
séparément des pools, entre les 11 initiatives qui ont un jour reçu du vote. Cliquable vers son
détail epoch-par-epoch (un graphique, métriques cochables à droite), plus le même outil de
comparaison. Ne recalcule rien du volet 2 — joint TVL/volume/revenus/APR du pool ciblé par
chaque initiative, quand il y en a un ; sinon "—" sur ces métriques, ligne comme détail.

- **Bribes** : Liquity fournit un marché de bribes natif à chaque initiative (contrat
  `BribeInitiative` : `depositBribe(boldAmount, bribeTokenAmount, epoch)`, réclamable au
  pro-rata du LQTY alloué). Vérifié quelle initiative l'implémente en sondant `bribeByEpoch(1)`
  en direct sur les 12 initiatives connues (7 répondent, 5 non — dont Uniswap v4, un contrat de
  campagne Merkl différent). Lu ensuite via l'évènement `DepositBribe`, converti en $ (BOLD ~1$,
  second token via l'historique de prix DefiLlama). Topic0 de `DepositBribe` trouvé via
  4byte.directory puis vérifié en décodant un échantillon réel (adresse plausible en mot 0,
  petit entier d'epoch en mot 3) ; `DepositIntoVotium` (voir plus bas) n'était pas dans la base
  4byte — identifié empiriquement en isolant le seul évènement à exactement 32 octets de data
  (un seul paramètre `uint256`) sur les logs bruts du contrat.
- **Uniswap v4** : `Rewards` = PIL réclamé onchain ÷ 0,97 (Merkl retient 3 % des rewards
  distribuées) — ajustement donné, appliqué à un chiffre déjà vérifié.
- **"Bribes BOLD/USDC" (Convex)** — cas particulier, ne reçoit pas de bribe mais en *envoie* un :
  transmet le BOLD réclamé vers Votium pour inciter les votes de gauge-weight Convex/vlCVX vers
  le gauge Curve BOLD/USDC (confirmé : `gauge()` renvoie la même adresse sur les deux contrats).
  Montant réel lu via `DepositIntoVotium`, pas supposé égal au PIL. "Revenus / 1$ PIL" = valeur
  des émissions CRV obtenues ÷ valeur du bribe envoyé — mais affiché "—" quand le résidu CRV du
  pool Curve ciblé est à $0 (ce qui arrive sur la quasi-totalité des epochs, y compris certaines
  où un bribe actif est prouvé onchain : le résidu DefiLlama est un trou de données ici, pas une
  mesure de zéro — voir la limite "Autres incitations" ci-dessus). Jamais divisé par un chiffre
  connu pour ne pas être fiable ce jour-là.


