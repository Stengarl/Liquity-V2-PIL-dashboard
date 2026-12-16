// Builds the SITE_RATES object that splice-live-data.js embeds in dashboard.html (since 2026-11-11).
// The methodology footer reads SITE_RATES.html.<key> instead of hard-coded dated figures, so a refresh no longer
// needs a one-off footer patch. Inputs: data/site-rates.json (fetch-site-rates.js), data/crv-gauge-emissions.json
// (fetch-crv-gauge-emissions.js), and the governance data (settled / completed epochs).
const fs = require("fs");

const NB = "&nbsp;";
const pct = (x) => (x * 100).toFixed(2) + NB + "%";
const mmdd = (d) => d.slice(5);
const n0 = (x) => Math.round(x).toLocaleString("en-US");
const usd = (x) => "$" + n0(x);
const signedPt = (x) => (x < 0 ? "−" : "+") + Math.abs(x * 100).toFixed(2) + NB + "pt";
const spreadOf = (e) => (e.agg != null ? e.agg - e.und : e.spread);
function smallPct(x) {
  const v = x * 100;
  if (v === 0) return "0" + NB + "%";
  const s = v >= 0.1 ? v.toFixed(2) : String(Number(v.toPrecision(2)));
  return s + NB + "%";
}

function siteRatesForPage(govData) {
  const sr = JSON.parse(fs.readFileSync("data/site-rates.json", "utf8"));
  const crv = JSON.parse(fs.readFileSync("data/crv-gauge-emissions.json", "utf8"));
  const settled = govData.latestSettledEpoch ?? govData.latestCompletedEpoch;
  const completed = govData.latestCompletedEpoch;
  const last = (k) => sr[k][sr[k].length - 1];
  const older = (k, n) => sr[k].slice(0, -1).reverse().slice(0, n);

  const sb = last("sbold"), tg = last("tangent"), pe = last("pendle");
  const date = [sb.date, tg.date, pe.date].sort().at(-1);

  const tangentTrail =
    `"${tg.label}" (` +
    [tg, ...older("tangent", 7)].map((e) => `${pct(e.apr)} on ${e.date}` + (e.label !== tg.label ? `, then labelled "${e.label}"` : "")).join("; ") +
    ")";

  const P = crv.crvPriceUsd;
  const usdc = crv.pools["curve-bold-usdc"].byEpoch, avusd = crv.pools["curve-bold-avusd"].byEpoch;
  if (usdc[settled] == null || avusd[settled] == null) throw new Error(`crv-gauge-emissions.json has no epoch ${settled}`);
  const epochs = Object.keys(usdc).map(Number).sort((a, b) => a - b).slice(-10);
  const usdcParts = epochs.map((e, i) => (i === 0 ? `${n0(usdc[e])} CRV in epoch ${e}` : `${n0(usdc[e])} in epoch ${e}`) + (e > completed ? " (in progress)" : ""));

  return {
    date,
    rates: { sbold: sb, tangent: tg, pendle: pe, crvPriceUsd: P, lst: sr.lst ? sr.lst[sr.lst.length - 1] : null },
    checks: sr.checks,
    html: {
      date,
      sboldTrail: `${pct(sb.apr)}; ` + older("sbold", 6).map((e) => `${pct(e.apr)} on ${mmdd(e.date)}`).join(", "),
      tangentTrail,
      tangentRate: pct(tg.apr),
      pendleAgg: pct(pe.agg),
      pendleUnd: pct(pe.und),
      pendleSpread: signedPt(spreadOf(pe)),
      pendleApplied: pct(Math.max(0, spreadOf(pe))),
      pendleTrail: sr.pendle.slice(0, -1).map((e) => `${signedPt(spreadOf(e))} on ${mmdd(e.date)}`).concat(`${signedPt(spreadOf(pe))} now`).join(", "),
      pendleSwapFee: `${smallPct(pe.swapFeeApy)} (` + older("pendle", 5).map((e) => `${smallPct(e.swapFeeApy)} on ${mmdd(e.date)}`).join(", ") + ")",
      kiteChecked: sr.checks.kite,
      merklChecked: sr.checks.merkl,
      crvDate: crv.generatedAt.slice(0, 10),
      crvPrice: "$" + P.toFixed(3),
      crvUsdcSettled: `${n0(usdc[settled])} CRV in epoch ${settled} ≈ ${usd(usdc[settled] * P)} at $${P.toFixed(3)}/CRV`,
      crvAvusdSettled: `${n0(avusd[settled])} CRV in epoch ${settled} ≈ ${usd(avusd[settled] * P)}`,
      crvUsdcList: usdcParts.slice(0, -1).join(", ") + " and " + usdcParts.at(-1),
      crvAvusdList: epochs.map((e) => n0(avusd[e])).join(" → "),
    },
  };
}

module.exports = { siteRatesForPage };
