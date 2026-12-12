# Liquity PIL Voting — dashboard onchain

Tableau de bord "fait maison" sur l'utilisation du PIL voting (Protocol Incentivized
Liquidity) de Liquity V2 et sur les pools de liquidité BOLD — alternative gratuite à Dune,
sans clé API, sans service payant.

Artifact publié : https://claude.ai/artifact/4MM2zFrYq9jHNpuLc8bY7X

Trois volets : **gouvernance PIL** (qui vote pour quoi), **venues BOLD** (DEX, lending, coffres, Stability Pools :
TVL, volume, revenus, APR, côté emprunteur) et **Liquidity Initiatives** (vote, rewards, bribes par epoch), plus la page
« Friendly fork venues » produite par `../fork-pools-dashboard`.

## Suivi en temps réel (depuis le 05/12/2026)

La carte « Epoch N in progress » en tête de page lit la chaîne elle-même (`live-core.js`, un seul appel Multicall3) :
votes de l'epoch en cours, PIL accumulé, TVL des venues BOLD ; et depuis le 07/12 (v73) volume, frais LP et APR
frais de l'epoch en cours pour les 9 venues à swaps (`scanTrades` : logs Swap depuis le 1er bloc de l'epoch, incrémental).
Depuis le 10/12 (v75), la carte n'affiche plus que les votes : TVL et volume/frais LP **par jour** partent vers la page BOLD venues (événement `pil-live`), qui prolonge ses plages de dates jusqu'au dernier bloc.
- **Copie GitHub Pages** : lecture directe d'un RPC public toutes les 30 s, sans backend.
- **Artifact claude.ai** : sa CSP bloque toute requête sortante, la carte lit donc `live.json`, publié à côté
  d'`index.html` par la tâche planifiée Claude `pil-live-snapshot` (toutes les heures, app desktop ouverte :
  `node live-snapshot.js` puis `publish_files` de `live.json` seul).
- Après une modification de `live-core.js` : `node inline-live-core.js` (région `LIVE-CORE` de `dashboard.html`).

Le refresh complet ci-dessous reste manuel (le refresh horaire GitHub Actions a été retiré le 03/12). Ce dossier vit
dans le dépôt `Stengarl/Liquity-V2-PIL-dashboard` (jonction depuis l'ancien chemin) : `git pull` avant de toucher
aux données.

## Page BOLD venues : plages de dates (depuis le 10/12/2026)

Chaque venue est aussi mesurée **jour par jour** (UTC) avec la même méthode que ses lignes d'epoch (`node fetch-daily.js`, 7 jours = l'epoch). Le choix du type (DEX / lending / vaults / SP) et de la plage (1W, 1M, 3M, 6M, 1Y, All ou deux dates) pilote le graphique (métrique au choix) et le tableau. Au-delà du dernier refresh, la carte live envoie TVL et volume/frais LP par jour (logs) à la page. Le premier `fetch-daily.js` lit chaque jour depuis mai 2025 (long) ; ensuite le cache RPC répond sauf pour les nouveaux jours.

## Liste des venues : découverte et retrait automatiques (depuis le 12/12/2026)

Chaque `refresh.js` commence par `discover-venues.js` (~2,5 min, `--skip-discovery` pour s'en passer, `--dry` en
direct pour un rapport sans rien écrire). Règles dans `lib-venue-status.js` :
- **Ajout** : toute pool DEX (GeckoTerminal, par adresse de jeton : BOLD sur Ethereum / Optimism / Base / Arbitrum /
  Sonic, ysyBOLD, les 5 stablecoins des forks) ou tout marché de prêt / coffre (DefiLlama yields) qui n'est pas déjà
  au tableau et détient **≥ 20 000 $ (BOLD) / ≥ 10 000 $ (fork)**. Garde-fous contre les TVL fictives : solde du
  jeton suivi dans la pool ≥ 10 % du seuil (lu on-chain), sinon (v4, Balancer : pas de solde propre) volume 30 j ≥ 5 %
  de la TVL. Exclus : wrappers (Convex, Stake DAO, Beefy, Yearn…), Stability Pools, venues déjà couvertes (`KNOWN_LLAMA`).
  Les venues trouvées vont dans `data/venue-registry.json` (source `auto`) ; `"status": "blocked"` à la main = exclue pour de bon.
- **Mesure** : `fetch-pools-auto.js` (BOLD ; `--side=fork` pour les forks, lancé par leur `refresh-all.js`) — TVL et APY
  journaliers DefiLlama, volume journalier GeckoTerminal, frais = volume × fee tier. Seules données non lues on-chain du dashboard.
- **Retrait** : une venue (manuelle ou auto) dont la TVL journalière est restée sous le seuil les 14 derniers jours,
  sans PIL reçu, sort des tableaux (`splice-live-data.js` / `build.js` des forks) et est listée sous le tableau ; elle
  revient seule dès qu'elle repasse au-dessus. Ses données restent dans `data/` et elle reste mesurée. Une venue auto
  sous le seuil 90 jours n'est plus mesurée (`dropped`).
- Rapport : `data/venue-discovery-report.json`, `data/venue-status.json` (+ celui des forks) ; résumé dans le rapport de `refresh.js`.

## Rafraîchir à la main : une seule commande

```
node refresh.js [--checked=kite,merkl] [--skip-forks] [--github]
```

~15 min avec les forks (à lancer en arrière-plan). Sauvegarde dans `backups/<horodatage>/` (sans le cache `data/raw`
des forks), logs dans `logs/<horodatage>/`, puis un rapport d'une vingtaine de lignes : étapes ok/échec, epoch
réglée ou non, PIL, TVL des venues avant/après, APR qui ont bougé de plus de 2 pt sur une epoch déjà connue,
taux des sites, projection Aero, contrôle Edge. Il reste à publier `dashboard.html` (et `--github` écrit
`<dépôt>/_site/index.html`, la page GitHub Pages, sans commit ; `--strict` = échec aussi si une epoch a été perdue).

- **Taux des sites automatiques** : `fetch-site-rates.js` → `data/site-rates.json` (sBOLD `weekly_apr` de l'API
  Liquity, Tangent = somme des `currentAPR` de `api.tangent.finance/aprs`, Pendle `aggregatedApy − underlyingApy`).
  `apply-vault-site-rates.js` n'a plus de constantes à modifier.
- **Footer généré depuis les données** : `splice-live-data.js` embarque `SITE_RATES` (`lib-site-rates.js`), que la
  méthodologie lit. **Plus de patch de footer à chaque epoch.** Seules les vérifications manuelles (taux KITE de HAI,
  campagnes Merkl) se datent avec `--checked=kite,merkl`.
- `check-page.js` : contrôle Edge headless des deux pages (`../../shared/edge-check.js`).
- **Cache RPC** (depuis le 11/11, `../../shared/rpc-cache.js`, détails dans `../../shared/README.md`) : toute réponse RPC
  fixée sur un bloc passé est gardée dans `../.rpc-cache/`, un refresh ne redemande que les nouveaux blocs.
  `RPC_CACHE=off` pour s'en passer. Le rapport donne le nombre d'appels envoyés / servis par le cache, et signale
  toute epoch **perdue** depuis la passe précédente (un RPC qui renvoie `null` fait sauter une ligne en silence).
- Adresses RPC : `../../shared/chains.js` (un seul endroit à changer si un RPC tombe).

## Fichiers

| Fichier | Rôle |
|---|---|
| `refresh.js` | toute la mise à jour en une commande (voir plus haut) |
| `fetch-data.js` | volet 1, gouvernance (lit `Governance.initiativeStates` au dernier bloc de l'epoch) → `data/pil-voting-data.json` |
| `fetch-pools-{curve,uniswap-v3,uniswap-v4,pendle,vaults,asymmetry,curve-optimism,inverse,liquity-sp,aero}.js` | volet 2, un lot par protocole → `data/pools-<lot>.json` ; tous s'arrêtent au `generatedAt` de la gouvernance, donc **après** `fetch-data.js` |
| `fetch-liquidity-initiatives.js` | volet 3, bribes → `data/liquidity-initiatives.json` |
| `fetch-site-rates.js` | taux sBOLD / Tangent / Pendle (API) → `data/site-rates.json` |
| `fetch-crv-gauge-emissions.js`, `fetch-convex-crv-attributable.js` | CRV par epoch des gauges Curve ; CRV attribuable à Convex |
| `fetch-borrow-rates.js` | côté emprunteur des 5 marchés de lending → `data/borrow-rates.json` |
| `apply-vault-site-rates.js` | applique taux de sites + CRV aux epochs ≥ 70 (Curve, coffres, Pendle) |
| `splice-live-data.js` + `lib-site-rates.js` | réinjecte DATA / POOLS_DATA / LI_DATA / SITE_RATES dans `dashboard.html`, calcule l'epoch réglée |
| `lib-onchain.js` | RPC, recherche de bloc par timestamp, prix ysyBOLD, `pace()` |
| `check-page.js` | contrôle Edge des trois pages (PIL, #forks, #methodology) |
| `splice-venues.js` + `venues/` | page BOLD venues (onglet `#venues`, depuis le 10/12/2026) : régions `VENUES` de `dashboard.html`, à relancer après une modif de `venues/` |
| `discover-venues.js` + `lib-venue-status.js` + `fetch-pools-auto.js` | liste des venues : découverte (GeckoTerminal + DefiLlama → `data/venue-registry.json`), mesure générique des venues auto, règle de retrait (voir plus haut) |
| `fetch-daily.js` + `lib-period.js` | lignes **journalières** des venues (`--daily` sur chaque lot → `data/daily/`, puis `data/daily-venues.json` = DAILY_DATA) pour les plages de dates de la page BOLD venues ; lancé par `refresh.js` ; `--build-only` = ne fait que reconditionner |
| `splice-methodology.js` + `methodology/` | page Méthodologie (onglet `#methodology`) : régions `METHOD` de `dashboard.html`, à relancer après une modif de `methodology/` |
| `live-core.js`, `live-snapshot.js`, `inline-live-core.js` | carte Live : lecteur on-chain commun (page + Node), `live.json` pour l'artifact, injection dans `dashboard.html` |
| `make-preview.js` | `_preview.html` = page enveloppée comme l'Artifact (c'est l'`index.html` du dépôt GitHub) |
| `dashboard.html` | la page publiée ; ses régions `FORK-VENUES` viennent de `../fork-pools-dashboard/merge-into-pil.js` |
| `backups/`, `logs/` | dernière sauvegarde et deux derniers journaux de `refresh.js` (le reste dans `../../_archive/`) |

**Ne jamais régénérer la page depuis un template** : l'ancien `build.js` + `dashboard-template.html` (archivés)
produisaient une version périmée. La page évolue par `splice-live-data.js` (données) et, pour le code, par des
modifications ciblées de `dashboard.html`.

## Pièges à connaître

- **Epoch « réglée »** : le PIL d'une epoch n'est complet qu'une fois chaque initiative qualifiée réclamée ou réclamable ;
  sinon `splice-live-data.js` laisse les cartes sur l'epoch précédente (`DATA.pendingClaimsEpoch`).
- **Juste après le jeudi 00:00 UTC** : `fetch-data.js` lit l'allocation dans le contrat, pas besoin d'attendre l'API Liquity.
- **Taux KITE de HAI** (Curve HAI/BOLD, Optimism) : constante en tête de `fetch-pools-curve-optimism.js` (50/jour), à
  revérifier sur tally.xyz/gov/hai, puis `refresh.js --checked=kite`. Idem Merkl (`--checked=merkl`).
- **Projection Aero** : moyenne sur 24 h (le cap d'émission bondit après chaque swap) ; relancer `fetch-pools-aero.js`
  juste avant de publier pour une projection fraîche.
- **Copie GitHub** (Stengarl/Liquity-V2-PIL-dashboard, dossier `../pil-voting-dashboard`) : `refresh.js --github` écrit
  `index.html` ; commit + push seulement sur demande.
- Historique complet des versions, des décisions et des sources par pool : `CHANGELOG.md`.

## Sources et méthode

Détail par volet et par pool dans `METHODOLOGIE.md` ; historique des versions dans `CHANGELOG.md`.

## Limites connues

- Le seuil de qualification PIL (2 %) est recalculé epoch par epoch sur le total réellement
  comptabilisé cette epoch-là — approximation raisonnable de `calculateVotingThreshold`
  côté contrat, pas une relecture bit-à-bit de son état historique exact.
- Une seule initiative (`Test initiative (do not vote)`) n'a jamais reçu de vote — normal,
  c'est son nom.
- Volume des pools : hypothèse peg ~1$ pour les côtés non-USDC (BOLD, LUSD, avUSD, USDaf,
  fxUSD) quand aucun côté USDC n'est disponible dans la paire. Raisonnable pour des
  stablecoins mais pas exact si l'un d'eux dépegue significativement.
- "Autres incitations" est dérivé (APY reward − PIL connu), pas observé directement comme
  le reste — à traiter avec plus de prudence que les autres colonnes. Sur Curve BOLD/USDC en
  particulier, ce résidu est à $0 sur la quasi-totalité des epochs (69/71) — probablement un
  angle mort de l'API DefiLlama sur ce gauge précis plutôt qu'une absence réelle d'incitation,
  d'où le "Revenus / 1$ PIL" masqué sur la ligne "Bribes BOLD/USDC" du volet 3 la plupart du
  temps : mieux vaut ne rien afficher que diviser par un résidu qu'on sait peu fiable.
- Volet 3 : les initiatives sans pool suivi au volet 2 (Gyroscope, SMARDEX, Ekubo, DeFi
  Collective, Balancer Boosted) affichent "—" sur TVL/Vol/APR — non couvertes par la liste
  initiale de 16 pools, pas un oubli de jointure.
