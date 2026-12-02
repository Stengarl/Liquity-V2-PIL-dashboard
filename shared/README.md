# shared/ — code commun aux dashboards Liquity

| Fichier | Rôle | Utilisé par |
|---|---|---|
| `steps.js` | Lanceur d'étapes des `refresh.js` : un log par étape, nouvel essai, concurrence limitée, rapport court (avec le total d'appels RPC servis par le cache). Charge `rpc-cache.js` dans chaque processus lancé (`NODE_OPTIONS`). | `liquity-pil-voting/refresh.js`, `charts-refresh.js` |
| `rpc-cache.js` | **Cache JSON-RPC transparent** (voir plus bas). | tout script lancé par un `refresh.js` |
| `charts-refresh.js` | Refresh commun des dashboards « Charts » : sauvegarde, étapes, build, contrôle Node, contrôle Edge, PNG, rapport des valeurs qui ont bougé > 5 %. | `liquity-charts`, `fork-charts`, `liquity-charts-venues`, `enosys-charts` |
| `edge-check.js` | Contrôle Edge headless d'une page publiée (erreurs JS, `undefined`/`NaN`), `--hash=#forks`, `--footer=`. Edge n'est lancé que via `Start-Process` de PowerShell. | `refresh.js`, `check-page.js` |
| `chains.js` | Adresses RPC publiques par chaîne (Ethereum, Optimism, Base, Flare, HyperEVM). **Un RPC tombe → le changer ici seulement.** | 15 scripts |
| `kyber.js` | Cotation KyberSwap avec nouvel essai sur limite de débit (seuls 4008/4011 = pas de route). | `fork-charts/scripts/quotes.js`, `liquity-charts-venues/scripts/venue-quotes.js` |
| `keccak.js` | Keccak-256 sans dépendance (sélecteurs, topics). Remplace 6 copies identiques. | ~25 scripts |

## Le cache RPC (depuis le 11/11/2026)

Un appel fixé sur un bloc passé (`eth_call`, `eth_getBalance`, `eth_getCode`, `eth_getStorageAt` au bloc N,
`eth_getLogs` de `fromBlock` à `toBlock`, `eth_getBlockByNumber` N) renvoie toujours la même chose une fois le bloc
définitif. Ces réponses sont gardées, compressées, dans `../.rpc-cache/rpc.sqlite`. Le refresh suivant ne demande aux RPC
que les blocs qu'il n'a jamais vus.

- Rien à changer dans les fetchers : `fetch()` est enveloppé, seules les requêtes POST JSON-RPC sont examinées.
- « Définitif » = au moins N blocs sous la tête annoncée par ce même RPC (64 sur Ethereum ~13 min, 600 sur
  Optimism/Base, 400 sur Flare, 1 200 sur HyperEVM). `latest`/`pending`, les erreurs et les blocs vides ne sont jamais gardés.
- `RPC_CACHE=off node refresh.js` le désactive pour une passe ; `node shared/rpc-cache.js --stats` donne sa taille ;
  `--clear [chainId]` le vide (une chaîne ou tout). Il peut être supprimé à tout moment : il se reconstruit.
- Lancer un fetcher à la main avec le cache : `node --require ../../shared/rpc-cache.js fetch-xxx.js` (depuis un dossier de `dashboards/`).
- Pages de logs d'explorateur (`?module=logs&action=getLogs`, Blockscout/Etherscan) : une page pleine (1 000 logs) dont
  le dernier log a plus d'une heure est gardée aussi (pagination d'Ēnosys APS : 63 s → 8 s).
- Après chaque appel, `globalThis.__rpcCacheLastHit` dit s'il a été servi par le cache : les pauses de politesse entre
  appels (`pace()` de `lib-onchain.js`) sautent alors, puisqu'aucun RPC n'a été sollicité.

Mesures du 11/11/2026 (refresh complet du PIL dashboard + forks, données des epochs terminées identiques) :

| | avant | à froid (cache vide) | à chaud |
|---|---|---|---|
| durée totale | 15,2 min | 7,9 min | **1,4 min** |
| forks `refresh-all` | 899 s | 428 s | 48 s |
| appels RPC envoyés | ~6 000 | 3 959 | 217 (95 % servis par le cache) |

Un refresh hebdomadaire (une epoch de blocs nouveaux) se situe entre les deux colonnes.

Deux corrections trouvées en mesurant, sans rapport avec le cache :
- `fork-pools-dashboard/scripts/lib.js` réessayait 8 fois un **revert** (~29 s de pauses par appel) : `fetch-curve.js`
  sondait `dynamic_fee()` sur des pools qui n'en ont pas → 2 min perdues à chaque passe (147 s → 24 s). Un revert est
  maintenant renvoyé tout de suite, même format de message. Idem dans `lib-onchain.js` et `fetch-pools-curve-optimism.js`.
- Un fetcher qui reçoit `null` d'un RPC saute l'epoch en silence (Euler epoch 67 perdue au refresh du 11/11 à 15h18) :
  le rapport de `refresh.js` signale maintenant toute epoch perdue depuis la passe précédente.
