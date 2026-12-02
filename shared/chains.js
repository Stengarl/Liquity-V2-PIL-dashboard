// Public RPC endpoints per chain, for every script in Desktop/Liquity. The first URL is the one each script used
// before 2026-11-11 (behaviour unchanged); the others are known-good fallbacks. When an RPC dies or starts
// rate-limiting (mainnet.base.org on 2026-10-15), change it here only.
//   const { RPC } = require("../shared/chains");   RPC.ethereum[0] ...
const RPC = {
  ethereum: ["https://gateway.tenderly.co/public/mainnet", "https://ethereum-rpc.publicnode.com"],
  optimism: ["https://gateway.tenderly.co/public/optimism"],
  // mainnet.base.org answers -32011 "request limit reached" to anything heavier than a few calls
  base: ["https://gateway.tenderly.co/public/base", "https://mainnet.base.org"],
  // the Charts scripts use flare-api; fork-pools-dashboard uses ankr then enosys (eth_getLogs over 10,000 blocks)
  flare: ["https://flare-api.flare.network/ext/C/rpc", "https://rpc.ankr.com/flare", "https://rpc.enosys.global/flare/evm/14"],
  // drpc: archive eth_call, no eth_getLogs on its free plan; the next three serve eth_getLogs over <= 1,000 blocks
  hyperevm: ["https://hyperliquid.drpc.org", "https://rpc.hyperliquid.xyz/evm", "https://rpc.hypurrscan.io", "https://hyperliquid-json-rpc.stakely.io"],
};

// Optional private endpoint, put first (scripts use [0] / slice(0, 1) on these three chains): RPC_ETHEREUM,
// RPC_OPTIMISM, RPC_BASE. Set as repository secrets for the GitHub Actions refresh when the public gateways
// rate-limit the runner; unset = the public URLs above. The RPC cache is keyed by chain id, so switching is free.
for (const chain of ["ethereum", "optimism", "base"]) {
  const url = process.env["RPC_" + chain.toUpperCase()];
  if (url) RPC[chain].unshift(url.trim());
}

module.exports = { RPC };
