// KyberSwap aggregator quote, shared by the Charts quote scripts.
// Rate-limited answers (HTTP 429 / code != 0) are retried with a growing backoff; only "no route" (4008/4011) is a
// real null. Until 2026-11-10 (BOLD Strategies) / 2026-11-11 (Fork charts, Venue edition) a rate-limited answer
// returned null at once and left up to half of a quote grid empty (BD and JPYdf priced at 0 on 11-11).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// amountInUnits: BigInt or decimal string in the input token's base units. Returns amountOut in output-token units, or null.
async function kyberOut(chain, tokenIn, tokenOut, amountInUnits, decimalsOut, { tries = 6, log = true } = {}) {
  const url = `https://aggregator-api.kyberswap.com/${chain}/api/v1/routes?tokenIn=${tokenIn}&tokenOut=${tokenOut}&amountIn=${amountInUnits}`;
  let last = "";
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "x-client-id": "liquity-charts" } });
      const j = await r.json().catch(() => ({ code: r.status }));
      if (j.code === 0 && j.data) return Number(BigInt(j.data.routeSummary.amountOut)) / 10 ** decimalsOut;
      last = `${r.status}/${j.code} ${j.message || ""}`;
      if (j.code === 4008 || j.code === 4011) return null;
    } catch (e) { last = e.message; }
    await sleep(2000 * (i + 1));
  }
  if (log) console.error(`  kyber ${chain} ${tokenIn}>${tokenOut} ${amountInUnits}: ${last}`);
  return null;
}

module.exports = { kyberOut };
