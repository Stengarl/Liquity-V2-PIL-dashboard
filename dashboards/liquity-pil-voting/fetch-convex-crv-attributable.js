// CRV emissions ATTRIBUTABLE TO CONVEX on the Curve BOLD/USDC gauge, one figure per Liquity epoch.
// Feeds the "Revenue / $1 PIL" metric of the "Bribes BOLD/USDC (Convex)" initiative:
//
//     Rev / $1 PIL = (CRV attributable to Convex in epoch E x CRV price) / PIL rewards of epoch E
//
// Same measurement as the Convex bribes study (convex-bribes-etude/scripts/curve1.js + analysis.js),
// restricted to one sample per epoch so the numbers on this dashboard reproduce the study's weekly
// series exactly:
//   crvPerWeek   = CRV.rate() x GaugeController.gauge_relative_weight(gauge) x 604800
//   shareConvex  = (slope x (end - time_weight)) / points_weight(gauge, time_weight).bias
//                  where (slope, power, end) = GaugeController.vote_user_slopes(ConvexVoterProxy, gauge)
//   crvConvex    = crvPerWeek x shareConvex          <- "CRV attributable to Convex"
//   price        = DefiLlama historical CRV price at epoch start + 2h (the study's weekly convention)
//
// Curve re-sets gauge weights every Thursday 00:00 UTC, exactly where Liquity's epochs roll over, so
// one epoch = one Curve week. Everything is read at epoch start + 2h (block pinned per epoch); the
// in-progress epoch is read the same way (its weight is already set for the whole week).
//
// Before Convex's first vote on the gauge (2026-07-21) shareConvex is 0, so those epochs read 0 CRV.
//
// Output: data/convex-crv-attributable.json (NOT pools-*.json -> never merged into POOLS_DATA; it is
// merged into the Convex initiative's LI_DATA entry by splice-live-data.js).
//
// Run AFTER fetch-data.js (needs epoch timestamps from data/pil-voting-data.json), any time before
// splice-live-data.js.

const fs = require("fs");
const { ethCall, findBlockAtTimestamp, getAnchor, fetchJson, word } = require("./lib-onchain");

const CONVEX_INITIATIVE = "0x69efec83296c711db4a403b1ee281e87f99590d6";
const GAUGE = "0x07a01471fA544D9C6531B631E6A96A79a9AD05E9"; // Curve BOLD/USDC gauge
const CONVEX_VOTER_PROXY = "0x989AEb4d175e16225E39E87d0D97A3360524AD80";
const CRV_TOKEN = "0xD533a949740bb3306d119CC777fa900bA034cd52";
const GAUGE_CONTROLLER = "0x2F50D538606Fa9EDD2B11E2446BEb18C9D5846bB";
const SEL_RATE = "0x2c4e722e"; // CRV.rate()
const SEL_REL_WEIGHT = "0x6207d866"; // GaugeController.gauge_relative_weight(address)
const SEL_VOTE_USER_SLOPES = "0x0f467f98"; // GaugeController.vote_user_slopes(address,address)
const SEL_TIME_WEIGHT = "0xa4d7a250"; // GaugeController.time_weight(address)
const SEL_POINTS_WEIGHT = "0xedba5273"; // GaugeController.points_weight(address,uint256)
const WEEK = 604800;
const SAMPLE_OFFSET = 7200; // 2h after the Thursday 00:00 UTC boundary, as in the study

const pad = (v) => (typeof v === "bigint" ? v.toString(16) : String(v).replace(/^0x/, "")).toLowerCase().padStart(64, "0");

async function sampleAt(blockTag) {
  const rate = Number(BigInt(await ethCall(CRV_TOKEN, SEL_RATE, blockTag))) / 1e18;
  const relWeight = Number(BigInt(await ethCall(GAUGE_CONTROLLER, SEL_REL_WEIGHT + pad(GAUGE), blockTag))) / 1e18;
  const vs = await ethCall(GAUGE_CONTROLLER, SEL_VOTE_USER_SLOPES + pad(CONVEX_VOTER_PROXY) + pad(GAUGE), blockTag);
  const slope = BigInt("0x" + word(vs, 0));
  const power = Number(BigInt("0x" + word(vs, 1)));
  const end = Number(BigInt("0x" + word(vs, 2)));
  const tw = Number(BigInt(await ethCall(GAUGE_CONTROLLER, SEL_TIME_WEIGHT + pad(GAUGE), blockTag)));
  const pw = await ethCall(GAUGE_CONTROLLER, SEL_POINTS_WEIGHT + pad(GAUGE) + pad(BigInt(tw)), blockTag);
  const gaugeBias = Number(BigInt("0x" + word(pw, 0))) / 1e18;
  const convexBias = Number(slope * BigInt(Math.max(end - tw, 0))) / 1e18;
  const shareConvex = gaugeBias > 0 ? convexBias / gaugeBias : 0;
  const gaugeCrv = rate * relWeight * WEEK;
  return { gaugeCrv, shareConvex, convexPowerBps: power, relWeightPct: relWeight * 100 };
}

(async () => {
  const gov = JSON.parse(fs.readFileSync("data/pil-voting-data.json", "utf8"));
  const ini = gov.initiatives.find((i) => i.address === CONVEX_INITIATIVE);
  if (!ini) throw new Error("Convex initiative not found in data/pil-voting-data.json");
  const firstEpoch = ini.epochHistory.length ? Math.min(...ini.epochHistory.map((h) => h.epoch)) : ini.registeredAtEpoch;
  const epochs = gov.epochSummaries.filter((e) => e.epoch >= firstEpoch);
  const anchor = await getAnchor();
  const nowTs = Math.floor(Date.now() / 1000);

  const byEpoch = {};
  for (const e of epochs) {
    const t = e.startsAt + SAMPLE_OFFSET;
    const blockTag = t > nowTs - 300 ? "latest" : "0x" + (await findBlockAtTimestamp(t, anchor)).toString(16);
    const s = await sampleAt(blockTag);
    const j = await fetchJson(`https://coins.llama.fi/prices/historical/${t}/coingecko:curve-dao-token?searchWidth=12h`);
    const px = j.coins["coingecko:curve-dao-token"]?.price;
    if (!(px > 0)) throw new Error(`no CRV price for epoch ${e.epoch} (ts ${t})`);
    const crv = s.gaugeCrv * s.shareConvex;
    byEpoch[e.epoch] = {
      gaugeCrv: +s.gaugeCrv.toFixed(2),
      shareConvex: +s.shareConvex.toFixed(6),
      convexPowerBps: s.convexPowerBps,
      crv: +crv.toFixed(2),
      crvPriceUsd: +px.toFixed(5),
      usd: +(crv * px).toFixed(2),
    };
    console.log(`epoch ${e.epoch}: gauge ${s.gaugeCrv.toFixed(1)} CRV x Convex share ${(s.shareConvex * 100).toFixed(1)}% (${s.convexPowerBps} bps) = ${crv.toFixed(1)} CRV x $${px.toFixed(4)} = $${(crv * px).toFixed(1)}${blockTag === "latest" ? "  [head]" : ""}`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    initiative: CONVEX_INITIATIVE,
    gauge: GAUGE,
    voter: CONVEX_VOTER_PROXY,
    method: "gaugeCrv = CRV.rate() x gauge_relative_weight x 604800; shareConvex = vote_user_slopes(ConvexVoterProxy).slope x (end - time_weight) / points_weight.bias; crv = gaugeCrv x shareConvex; read at epoch start + 2h",
    priceSource: "coins.llama.fi/prices/historical/<epoch start + 2h>/coingecko:curve-dao-token (price at the start of each epoch, not spot)",
    byEpoch,
  };
  fs.writeFileSync("data/convex-crv-attributable.json", JSON.stringify(out, null, 2));
  console.log("Wrote data/convex-crv-attributable.json");
})().catch((err) => { console.error(err); process.exit(1); });
