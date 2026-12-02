// Per-epoch CRV emissions of the Curve gauges tracked on this dashboard, read straight from the
// GaugeController - replaces hand-copying "Emissions (CRV)" off curve.finance/dao/ethereum/gauges/*
// and, more importantly, replaces ONE flat "current" CRV/week applied to every epoch.
//
// Why per-epoch: Curve gauge weights are re-set every Thursday 00:00 UTC, which is exactly where
// Liquity's 7-day epochs roll over. On 2026-10-01 BOLD/USDC went 2,091 -> 2,790 CRV/wk and
// BOLD/avUSD 2,068 -> 1,386 right at the epoch 73 -> 74 boundary; a flat "current" figure would have
// retroactively credited epoch 73 (the card face's "last complete epoch") with emissions that only
// started in epoch 74.
//
// crvPerWeek = CRV.rate() [CRV/sec, 1e18] x GaugeController.gauge_relative_weight(gauge) [1e18]
//              x 604800. Validated 2026-10-01 against the hand-read values of the previous refresh
// (2,091 / 2,068 on-chain vs 2,090 / 2,070 read off the Curve UI).
//
// Output: data/crv-gauge-emissions.json (NOT named pools-*.json, so splice-live-data.js/build.js
// never merge it into POOLS_DATA - it is only an input for apply-vault-site-rates.js).
//
// Run AFTER fetch-data.js (needs epoch start/end timestamps from data/pil-voting-data.json),
// BEFORE apply-vault-site-rates.js.

const fs = require("fs");
const { ethCall, findBlockAtTimestamp, getAnchor, fetchJson } = require("./lib-onchain");

const EPOCH_FIRST = 70; // keep in sync with EPOCH_OVERRIDE_START in apply-vault-site-rates.js
const CRV_TOKEN = "0xD533a949740bb3306d119CC777fa900bA034cd52";
const GAUGE_CONTROLLER = "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB";
const SEL_RATE = "0x2c4e722e";           // CRV.rate()
const SEL_REL_WEIGHT = "0x6207d866";     // GaugeController.gauge_relative_weight(address)
const WEEK = 604800n;

// pool id (as in data/pools-curve.json) -> gauge. curve-bold-lusd is tracked on purpose: it is
// expected to read 0 (0% CRV weight) and this proves it rather than assuming it.
const GAUGES = {
  "curve-bold-usdc": "0x07a01471fA544D9C6531B631E6A96A79a9AD05E9",
  "curve-bold-avusd": "0x6b85a13f67279df0be3dadbbd6e8cd7d7fab9f89",
  "curve-bold-lusd": "0xa37cdce0207127204682d3235ead2c7a4c5d6c5c",
};

const pad = (a) => a.toLowerCase().replace("0x", "").padStart(64, "0");

async function crvPerWeekAt(gauge, blockTag) {
  const rate = BigInt(await ethCall(CRV_TOKEN, SEL_RATE, blockTag));
  const w = BigInt(await ethCall(GAUGE_CONTROLLER, SEL_REL_WEIGHT + pad(gauge), blockTag));
  return { crvPerWeek: Number((rate * w * WEEK) / 10n ** 36n), relWeightPct: Number(w) / 1e16 };
}

(async () => {
  const gov = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const epochs = gov.epochSummaries.filter((e) => e.epoch >= EPOCH_FIRST);
  const anchor = await getAnchor();
  const nowTs = Math.floor(Date.now() / 1000);

  const priceJson = await fetchJson("https://coins.llama.fi/prices/current/coingecko:curve-dao-token");
  const crvPriceUsd = priceJson.coins["coingecko:curve-dao-token"].price;
  console.log(`CRV price (DefiLlama): $${crvPriceUsd}`);

  const pools = {};
  for (const id of Object.keys(GAUGES)) pools[id] = { gauge: GAUGES[id], byEpoch: {} };

  for (const e of epochs) {
    // Sample 1h before the epoch ends (weights for that Curve week are certainly checkpointed by
    // then); for the in-progress epoch just read the head. Block pinned per epoch, not per gauge.
    const inProgress = e.endsAt > nowTs;
    const blockTag = inProgress ? "latest" : "0x" + (await findBlockAtTimestamp(e.endsAt - 3600, anchor)).toString(16);
    const line = [];
    for (const [id, gauge] of Object.entries(GAUGES)) {
      const r = await crvPerWeekAt(gauge, blockTag);
      pools[id].byEpoch[e.epoch] = r.crvPerWeek;
      line.push(`${id}: ${r.crvPerWeek} CRV (${r.relWeightPct.toFixed(4)}%)`);
    }
    console.log(`epoch ${e.epoch}${inProgress ? " (in progress, head)" : ""}: ${line.join(" | ")}`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    crvPriceUsd,
    priceSource: "coins.llama.fi/prices/current/coingecko:curve-dao-token (spot at generation time, applied flat)",
    method: "CRV.rate() x GaugeController.gauge_relative_weight(gauge) x 604800s, at each epoch's own block",
    pools,
  };
  fs.writeFileSync("data/crv-gauge-emissions.json", JSON.stringify(out, null, 2));
  console.log("Wrote data/crv-gauge-emissions.json");
})().catch((err) => { console.error(err); process.exit(1); });
