// The fork-stablecoin pools tracked by the dashboard. One entry per venue; `family` picks the fetcher.
// Selection (2026-10-20; USDaf added 2026-10-22): every DEX pool or lending market holding a Liquity V2 fork stablecoin with
// more than ~$5k of TVL, found on GeckoTerminal, DefiLlama, Merkl, the Curve API and the protocols' own
// front-ends. Stability Pools are left out (as Liquity's own SPs are in the PIL dashboard's BOLD table).

const COINS = {
  JPYdf: { fork: "JPY DeFi", chain: "ethereum", address: "0xb122f4a154f84708407213d6a715181180012f45", decimals: 18 },
  feUSD: { fork: "Felix", chain: "hyperevm", address: "0x02c6a2fa58cc01a18b8d9e00ea48d65e4df26c70", decimals: 18 },
  CDP: { fork: "Ēnosys Loans", chain: "flare", address: "0x6cd3a5ba46fa254d4d2e3c2b37350ae337e94a0f", decimals: 18 },
  BD: { fork: "Base Dollar", chain: "base", address: "0x252d36f435582ecb01686448d21e8c9ea0b2ca65", decimals: 18 },
  USDaf: { fork: "Asymmetry", chain: "ethereum", address: "0x9cf12ccd6020b6888e4d4c4e4c7aca33c1eb91f8", decimals: 18 },
};

// Token metadata per chain (symbol, decimals, DefiLlama price key; `usd: true` = a USD stablecoin whose
// leg is used to value swaps when the pool has one).
const TOKENS = {
  hyperevm: {
    "0x02c6a2fa58cc01a18b8d9e00ea48d65e4df26c70": { symbol: "feUSD", decimals: 18, fork: true },
    "0x5555555555555555555555555555555555555555": { symbol: "WHYPE", decimals: 18 },
    "0xca79db4b49f608ef54a5cb813fbed3a6387bc645": { symbol: "USDXL", decimals: 18, usd: true },
    "0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb": { symbol: "USDT0", decimals: 6, usd: true },
    "0xb50a96253abdf803d85efcdce07ad8becbc52bd5": { symbol: "USDHL", decimals: 6, usd: true },
    "0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34": { symbol: "USDe", decimals: 18, usd: true },
  },
  flare: {
    "0x6cd3a5ba46fa254d4d2e3c2b37350ae337e94a0f": { symbol: "CDP", decimals: 18, fork: true },
    "0xe7cd86e13ac4309349f30b3435a9d337750fc82d": { symbol: "USDT0", decimals: 6, usd: true },
    "0xad552a648c74d49e10027ab8a618a3ad4901c5be": { symbol: "FXRP", decimals: 6 },
    "0x1d80c49bbbcd1c0911346656b529df9e5c2f783d": { symbol: "WFLR", decimals: 18 },
  },
  base: {
    "0x252d36f435582ecb01686448d21e8c9ea0b2ca65": { symbol: "BD", decimals: 18, fork: true },
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": { symbol: "USDC", decimals: 6, usd: true },
  },
  ethereum: {
    "0xb122f4a154f84708407213d6a715181180012f45": { symbol: "JPYdf", decimals: 18, fork: true },
    "0xe7c3d8c9a439fede00d2600032d5db0be71c3c29": { symbol: "JPYC", decimals: 18 }, // yen stablecoin, valued through JPYdf
    "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": { symbol: "USDC", decimals: 6, usd: true },
    "0x9cf12ccd6020b6888e4d4c4e4c7aca33c1eb91f8": { symbol: "USDaf", decimals: 18, fork: true },
    "0xdac17f958d2ee523a2206206994597c13d831ec7": { symbol: "USDT", decimals: 6, usd: true },
    "0x0655977feb2f289a4ab78af67bab0d17aab84367": { symbol: "scrvUSD", decimals: 18 }, // yield-bearing, ~$1.1: priced, not a $1 leg
    "0xcacd6fd266af91b8aed52accc382b4e165586e29": { symbol: "frxUSD", decimals: 18, usd: true },
    "0x085780639cc2cacd35e474e71f4d000e2405d8f6": { symbol: "fxUSD", decimals: 18, usd: true },
    "0x6440f144b7e50d6a8439336510312d2f54beb01d": { symbol: "BOLD", decimals: 18, usd: true },
  },
};

const POOLS = [
  // ---- Ethereum: JPY DeFi ----
  { id: "univ4-jpydf-usdc", label: "Uniswap v4 JPYdf/USDC", coin: "JPYdf", chain: "ethereum", family: "univ4",
    address: "0x09a7a021c3bee7bb98ce64e17f060968ed0c95c4dde5a7136511bebf1c6a8370", created: "2026-10-15T06:19:59Z",
    defillamaPool: "3d2e528a-1161-56d1-9c2b-f9639146a57c", url: "https://app.uniswap.org/explore/pools/ethereum/0x09a7a021c3bee7bb98ce64e17f060968ed0c95c4dde5a7136511bebf1c6a8370" },
  // Added 2026-11-24 (venue scan): opened 2026-10-28, no hook, 0.05 %. No USD leg and no DefiLlama pool → fetch-univ4.js
  // values it at the JPYdf price of the pool above (keep that one first) and rebuilds its TVL from the LP positions.
  { id: "univ4-jpydf-jpyc", label: "Uniswap v4 JPYdf/JPYC", coin: "JPYdf", chain: "ethereum", family: "univ4",
    address: "0x494f4e8eec256d10c5cb00f0a706230bb997fb0794ada53b4a60397969582e27", created: "2026-10-28T11:32:47Z",
    url: "https://app.uniswap.org/explore/pools/ethereum/0x494f4e8eec256d10c5cb00f0a706230bb997fb0794ada53b4a60397969582e27" },
  // ---- Ethereum: Asymmetry (USDaf), added 2026-10-22 ----
  { id: "univ4-usdaf-usdt", label: "Uniswap v4 USDaf/USDT", coin: "USDaf", chain: "ethereum", family: "univ4",
    address: "0xcd799508ddaa319e608547d3291a1a512da9a9acdd40599d89019ec82e3cf1e8", created: "2025-08-04T14:52:47Z",
    defillamaPool: "5a608607-8c8f-495f-93b6-a5582791270b", url: "https://app.uniswap.org/explore/pools/ethereum/0xcd799508ddaa319e608547d3291a1a512da9a9acdd40599d89019ec82e3cf1e8" },
  { id: "curve-usdaf-scrvusd", label: "Curve USDaf/scrvUSD", coin: "USDaf", chain: "ethereum", family: "curve",
    address: "0x3be454c4391690ab4ddae3fb987c8147b8ecc08a", gauge: "0x3e56ec9bd2992d9220ed615ceaec59613ccac730", created: "2025-07-23T10:57:11Z", url: "https://www.curve.finance/dex/ethereum/pools/0x3be454c4391690ab4ddae3fb987c8147b8ecc08a/deposit" },
  { id: "curve-usdaf-frxusd", label: "Curve USDaf/frxUSD", coin: "USDaf", chain: "ethereum", family: "curve",
    address: "0x20d4c49a873eaeff76efbd0cf19002f6e19ef52c", gauge: "0xe424b21a40cad025b2f806b9a2d32fdeaa78ee58", created: "2025-10-03T15:09:11Z", url: "https://www.curve.finance/dex/ethereum/pools/0x20d4c49a873eaeff76efbd0cf19002f6e19ef52c/deposit" },
  { id: "curve-fxusd-usdc-usdaf-bold", label: "Curve fxUSD/USDC/USDaf/BOLD", coin: "USDaf", chain: "ethereum", family: "curve",
    address: "0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f", gauge: "0xb91ce18be6e3c04a8d22e350551e4313de23527d", created: "2025-08-28T14:20:59Z", url: "https://www.curve.finance/dex/ethereum/pools/0x8b878afe454e31cf0a79c6d7cf2f077dd286c12f/deposit" },
  // ---- Flare: Ēnosys Loans (CDP), Ēnosys DEX v3 ----
  { id: "enosys-cdp-usdt0", label: "Ēnosys DEX CDP/USDT0", coin: "CDP", chain: "flare", family: "v3", dex: "Ēnosys DEX v3", feeTier: 500,
    address: "0x975f0369d31f1dd79abf057ad369ae7d5b9f6fb4", created: "2025-12-10T09:29:34Z", url: "https://dex.enosys.global/liquidity/0x975f0369d31f1dD79ABF057Ad369AE7d5B9F6FB4" },
  { id: "enosys-cdp-fxrp", label: "Ēnosys DEX CDP/FXRP", coin: "CDP", chain: "flare", family: "v3", dex: "Ēnosys DEX v3", feeTier: 3000,
    address: "0xf42a78ae4d16fde28ef6be2899561954bf6d958c", created: "2026-03-27T22:04:43Z", url: "https://dex.enosys.global/liquidity/0xf42a78Ae4D16Fde28Ef6Be2899561954bF6d958c" },
  { id: "enosys-cdp-wflr", label: "Ēnosys DEX CDP/WFLR", coin: "CDP", chain: "flare", family: "v3", dex: "Ēnosys DEX v3", feeTier: 3000,
    address: "0x3596702a8bac8a8cff36f5c10a86db0e99f02984", created: "2026-03-27T22:04:56Z", url: "https://dex.enosys.global/liquidity/0x3596702a8bAc8A8Cff36f5c10a86db0E99F02984" },
  // ---- Base: Base Dollar ----
  // Aero (aero.xyz) replaced Aerodrome on 2026-10-22: the Aerodrome gauge was killed and the liquidity moved to
  // this new sAMMV2 pool (first mint 2026-10-26 09:28 UTC). Gauge read once from FactoryRegistry
  // 0x7b2a…8f3e (gaugeToTarget) and hardcoded: the new LeafVoter has no gauges(pool) getter.
  { id: "aero-bd-usdc", label: "Aero BD/USDC", coin: "BD", chain: "base", family: "aero",
    address: "0x11cc6f32930c20e3cfb01fc35bd37ed20d3ed82f", gauge: "0xfc3e0bb01b4c395eb9b4ab3aa9d068938b31c8e4",
    created: "2026-10-26T09:00:00Z", url: "https://app.aero.xyz/deposit/8453-0x11cc6f32930c20e3cfb01fc35bd37ed20d3ed82f?rewards=aero" },
  { id: "aerodrome-bd-usdc", label: "Aerodrome BD/USDC", coin: "BD", chain: "base", family: "aerodrome",
    address: "0xffdf1e3160b60c2e499fa25e51b5c192b9b15e3b", created: "2026-08-11T18:36:41Z", url: null },
  // ---- HyperEVM: Felix (feUSD) ----
  { id: "curve-feusd-usde", label: "Curve feUSD/USDe", coin: "feUSD", chain: "hyperevm", family: "curve",
    address: "0xaa00bf46394774938922e282f6c4b07f5059651f", created: "2025-05-27T11:36:40Z", url: "https://www.curve.finance/dex/hyperliquid/pools/0xaa00bf46394774938922e282f6c4b07f5059651f/deposit" },
  { id: "hyperswap-feusd-whype", label: "HyperSwap feUSD/WHYPE", coin: "feUSD", chain: "hyperevm", family: "v3", dex: "HyperSwap v3", feeTier: 3000,
    address: "0xc53f8ea77fad9a896440675d4e21abe50f40321f", created: "2025-03-16T16:08:00Z", url: "https://app.hyperswap.exchange/explore/pools/0xc53f8ea77fad9a896440675d4e21abe50f40321f",
    merkl: [{ start: "2025-07-28T17:00:00Z", end: "2025-08-27T17:00:00Z", amount: 1413, token: "xSWAP", campaign: "0xab691e25" }] },
  { id: "hyperswap-feusd-usdxl", label: "HyperSwap feUSD/USDXL", coin: "feUSD", chain: "hyperevm", family: "v3", dex: "HyperSwap v3", feeTier: 100,
    address: "0x97a4f83a383b560b92f7c6a80056abdca4495ef2", created: "2025-03-21T03:00:00Z", url: "https://app.hyperswap.exchange/explore/pools/0x97a4f83a383b560b92f7c6a80056abdca4495ef2" },
  { id: "hyperswap-feusd-usdt0", label: "HyperSwap feUSD/USDT0", coin: "feUSD", chain: "hyperevm", family: "v3", dex: "HyperSwap v3", feeTier: 100,
    address: "0x7d31b4a859d73532741cf19153cafe2c21ef03c4", created: "2025-05-09T13:56:00Z", url: "https://app.hyperswap.exchange/explore/pools/0x7d31b4a859d73532741cf19153cafe2c21ef03c4" },
  { id: "hyperswap-feusd-usdhl", label: "HyperSwap feUSD/USDHL", coin: "feUSD", chain: "hyperevm", family: "v3", dex: "HyperSwap v3", feeTier: 100,
    address: "0x2effc5cb7ca6a299cc68b79c5e21dd3d4f29c585", created: "2025-06-06T18:54:00Z", url: "https://app.hyperswap.exchange/explore/pools/0x2effc5cb7ca6a299cc68b79c5e21dd3d4f29c585",
    merkl: [{ start: "2025-07-28T17:00:00Z", end: "2025-08-27T17:00:00Z", amount: 2008.8, token: "xSWAP", campaign: "0x901cae1c" }] },
  { id: "projectx-feusd-usdt0", label: "Project X feUSD/USDT0", coin: "feUSD", chain: "hyperevm", family: "v3", dex: "Project X", feeTier: 100,
    address: "0x44a59f7859f199768e585133e0a5ab2da1350600", created: "2025-08-05T22:05:04Z", url: "https://www.prjx.com/deposit?tokenA=0x02c6a2fa58cc01a18b8d9e00ea48d65e4df26c70&tokenB=0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb&fee=100" },
  { id: "hypurrfi-feusd", label: "HypurrFi feUSD", coin: "feUSD", chain: "hyperevm", family: "aave", isDex: false,
    address: "0xaea02692f502b47e116bdfa9a4ceb3138bd8b516", pool: "0xcecce0eb9dd2ef7996e01e25dd70e461f918a14b", created: "2025-05-01T00:00:00Z", url: "https://app.hypurrfi.com/dashboard/pooled" },
];

// ---- Stability Pools of the five forks (added 2026-11-03) ----
// Branches enumerated onchain: stablecoin.collateralRegistryAddress() → CollateralRegistry.getTroveManager(i) →
// TroveManager.stabilityPool()/activePool(). Kept here (not re-derived at every refresh) so a refresh makes no
// reverting call: each fork renamed the deposit getter after its own stablecoin, and a wrong name costs ~30 s of
// retries per call. Verified live 2026-11-03.
//   `method`: "mints" = yield measured exactly, as the stablecoin minted to the pool (Transfer from 0x0), on the
//   chains where eth_getLogs is affordable; "interest" = the branch's interest clock × SP_YIELD_SPLIT on HyperEVM,
//   where a full log scan costs ~45,000 calls (the two methods agree within ~1 % on USDaf and JPYdf).
const SP_DEPOSIT_GETTERS = { feUSD: "getTotalfeUSDDeposits()", JPYdf: "getTotalJpydfDeposits()", CDP: "getTotalBoldDeposits()", BD: "getTotalBoldDeposits()", USDaf: "getTotalBoldDeposits()" };
const SP_POOLS = [
  // feUSD — Felix (HyperEVM), 4 branches, all above $5k
  { id: "sp-felix-whype", coin: "feUSD", collSym: "WHYPE", address: "0x576c9c501473e01ae23748de28415a74425efd6b", activePool: "0x39ebba742b6917d49d4a9ac7cf5c70f84d34cc9e", method: "interest" },
  { id: "sp-felix-feubtc", coin: "feUSD", collSym: "feUBTC", address: "0xabf0369530205ae56dd4c49629474c65d1168924", activePool: "0x8d99575ebbbda038a626ca769561c16fdd7a5939", method: "interest" },
  { id: "sp-felix-khype", coin: "feUSD", collSym: "kHYPE", address: "0x56a346e0730cb209a93964c41cd36098030779ab", activePool: "0xbfd0b103a49faf426f36864d19f5d871bf411a5a", method: "interest" },
  { id: "sp-felix-wsthype", coin: "feUSD", collSym: "wstHYPE", address: "0xadfba621a75beced7dd1727b2067047b7eeedc8b", activePool: "0x7abca40474d6b5f000f801d7fe7e0df4c89425ff", method: "interest" },
  // CDP — Ēnosys Loans (Flare), 4 branches, all above $5k
  { id: "sp-enosys-fxrp", coin: "CDP", collSym: "FXRP", address: "0x2c817f7159c08d94f09764086330c96bb3265a2f", activePool: "0x65c378bf4a68491436c84d8da020b14fefe03d17", method: "mints" },
  { id: "sp-enosys-wflr", coin: "CDP", collSym: "WFLR", address: "0x0dd6daab4cb9a0ba6707cf59dbfbc28cc33ca24a", activePool: "0xe4fc0543990128612d8112c90cdecc252165d255", method: "mints" },
  { id: "sp-enosys-stxrp", coin: "CDP", collSym: "stXRP", address: "0x3faec256dcfdb9eba882b5f71e020fa128081f56", activePool: "0x6988515b4e69ab8afa56e6079a1787f5a0a71be7", method: "mints" },
  { id: "sp-enosys-sflr", coin: "CDP", collSym: "sFLR", address: "0xe6b23b97a9058b88e6d068d57d8a69fb07ab2a61", activePool: "0x8fc9996d9b7c88f84e21fccf46397ce534a2b17b", method: "mints" },
  // BD — Base Dollar (Base), 4 of 5 branches (rETH holds 400 BD, left out)
  { id: "sp-bd-weth", coin: "BD", collSym: "WETH", address: "0x7d837bf114785642d225d1101145ddb8af4ba438", activePool: "0x254a8267d4e12a8c0f283274632a18a33e49f7c0", method: "mints" },
  { id: "sp-bd-wsteth", coin: "BD", collSym: "wstETH", address: "0xc65a05737d31e0f42c0806c739f3c88dd009c05f", activePool: "0x1021fefc406c9573ab3579fc55be13e3300ef6b1", method: "mints" },
  { id: "sp-bd-wcbbtc", coin: "BD", collSym: "wcbBTC", address: "0x6bd55dd953507641c84a03956760f83d29d65726", activePool: "0xcaa72df531554087318eaf24646958500668b230", method: "mints" },
  { id: "sp-bd-cbeth", coin: "BD", collSym: "cbETH", address: "0x25afbb09d9804482ed8e24295be4a12704fe93ea", activePool: "0xddac84ab417677f553cced8ababf497226112218", method: "mints" },
  // USDaf — Asymmetry (Ethereum), 2 of 6 branches above $5k (sUSDS $1.2k, sfrxUSD $1.0k, scrvUSD $102, WBTC18 $1 left out)
  { id: "sp-usdaf-ysybold", coin: "USDaf", collSym: "ysyBOLD", address: "0x83e5bde77d7477ecd972e338541b90af57675536", activePool: "0xb87e1e1c4cc2decada13025a8dc8a94bdb77fb63", method: "mints" },
  { id: "sp-usdaf-tbtc", coin: "USDaf", collSym: "tBTC", address: "0x545a7ddfd863bd7ea0bfc689125169598085f75e", activePool: "0xb00d1d5dfd72a440b8c04a5f7b5bc3c8159a7f44", method: "mints" },
  // JPYdf — JPY DeFi (Ethereum), 2 of 8 branches funded (the other six hold nothing)
  { id: "sp-jpydf-dwsteth", coin: "JPYdf", collSym: "dwstETH", address: "0x040bec45a24afcc3fe35e0230c1fa6db772c0b4e", activePool: "0xcdc86e2b6ba7ec314b96aadaf6c1d65e1b63bc24", method: "mints" },
  { id: "sp-jpydf-dusdc", coin: "JPYdf", collSym: "dUSDC", address: "0x4eac642110b81192f1065f240c5b425c336f43af", activePool: "0x23e7582cc75c10bce92adbb6fb4909747f6282b8", method: "mints" },
];
// Branches left out for holding less than ~$5k of their fork's stablecoin on 2026-11-03 (deposits as read then).
const SP_EXCLUDED = "Base Dollar rETH (400 BD), USDaf sUSDS ($1.2k), sfrxUSD ($1.0k), scrvUSD ($102) and WBTC18 ($1), and the six empty JPYdf branches";
// First epoch to look at per fork (earlier epochs are skipped anyway: the fetcher checks eth_getCode first).
const SP_FROM = { feUSD: 1, USDaf: 11, CDP: 31, BD: 65, JPYdf: 1 };

// Each branch's own page on its fork's frontend (checked live 2026-11-04). Felix shows its four pools on one page.
const SP_URL = {
  "sp-felix-whype": "https://www.usefelix.xyz/cdp/lend", "sp-felix-feubtc": "https://www.usefelix.xyz/cdp/lend",
  "sp-felix-khype": "https://www.usefelix.xyz/cdp/lend", "sp-felix-wsthype": "https://www.usefelix.xyz/cdp/lend",
  "sp-enosys-fxrp": "https://loans.enosys.global/earn/fxrp", "sp-enosys-wflr": "https://loans.enosys.global/earn/wflr",
  "sp-enosys-stxrp": "https://loans.enosys.global/earn/stxrp", "sp-enosys-sflr": "https://loans.enosys.global/earn/sflr",
  "sp-bd-weth": "https://app.basedollar.org/earn/eth", "sp-bd-wsteth": "https://app.basedollar.org/earn/wsteth",
  "sp-bd-wcbbtc": "https://app.basedollar.org/earn/cbbtc", "sp-bd-cbeth": "https://app.basedollar.org/earn/cbeth",
  "sp-usdaf-ysybold": "https://usdaf.asymmetry.finance/earn/ysybold", "sp-usdaf-tbtc": "https://usdaf.asymmetry.finance/earn/tbtc",
  "sp-jpydf-dwsteth": "https://app.jpydf.com/earn/wsteth", "sp-jpydf-dusdc": "https://app.jpydf.com/earn/usdc",
};
for (const p of SP_POOLS) {
  const coin = COINS[p.coin];
  POOLS.push({ ...p, family: "sp", kind: "sp", isDex: false, chain: coin.chain, dex: coin.fork + " Stability Pool",
    label: coin.fork.replace("Ēnosys Loans", "Ēnosys") + " SP " + p.collSym, created: null,
    depositGetter: SP_DEPOSIT_GETTERS[p.coin], fromEpoch: SP_FROM[p.coin],
    url: SP_URL[p.id] });
}

// ---- Venues found by discover-venues.js (2026-12-12), measured by ../liquity-pil-voting/fetch-pools-auto.js ----
// Family "auto": no fetcher of this folder reads them; build.js takes their rows from data/pools-auto.json.
{
  const f = require("path").join(__dirname, "..", "..", "liquity-pil-voting", "data", "venue-registry.json");
  const reg = require("fs").existsSync(f) ? JSON.parse(require("fs").readFileSync(f, "utf8")) : { venues: {} };
  for (const [id, v] of Object.entries(reg.venues)) {
    if (v.side !== "fork" || v.status !== "active") continue;
    POOLS.push({ id, label: v.label, coin: v.coin, chain: v.chain, family: "auto", auto: true, dex: v.dex, isDex: v.kind === "dex",
      address: v.address, created: v.created || v.addedAt + "T00:00:00Z", url: v.url });
  }
}

module.exports = { COINS, TOKENS, POOLS, SP_EXCLUDED };
