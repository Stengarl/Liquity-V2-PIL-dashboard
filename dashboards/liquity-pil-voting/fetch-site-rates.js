// Reads the three "site" rates that used to be copied by hand into apply-vault-site-rates.js and the footer,
// and appends them to data/site-rates.json (one entry per day; a same-day re-run replaces that day's entry).
//   sBOLD   : api.liquity.org/v2/ethereum.json -> sBOLD.weekly_apr (Euler esBOLD-1 depositors get exactly this).
//   Tangent : api.tangent.finance/aprs -> market BOLD/USDC, sum of currentAPR (APY + CRV + BOLD, in %) = the
//             "Current vAPR" / "Collateral vAPR" shown in the app's market header (5.42 % = 0.61 + 1.13 + 3.68 on 2026-11-11).
//   Pendle  : api-v2.pendle.finance/core/v1/1/markets/<sBOLD market> -> aggregatedApy, underlyingApy, swapFeeApy.
//   LST     : yields.llama.fi/chart/<pool> -> latest apy of Lido stETH and Rocket Pool rETH (since 2026-12-16: the
//             staking leg of the BOLD Strategies tab's ETH Carry; wstETH earns the stETH rate).
// Overrides: --tangent=6.36 (percent, if the API disappears). --checked=kite,merkl stamps those manual checks with today.
// Usage: node fetch-site-rates.js [--tangent=6.36] [--checked=kite,merkl]

const fs = require("fs");
const FILE = "data/site-rates.json";
const TANGENT_MARKET = "0xc9c80e8481c2b6f979afc155bc3f979cfad19c56";
const PENDLE_MARKET = "0xeb603c5a42d49d3b2e078191c23bf3f5d25bc219";

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1];

async function getJson(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 1500 * i));
    }
  }
}

function upsert(list, entry) {
  const last = list[list.length - 1];
  if (last && last.date === entry.date) list[list.length - 1] = entry;
  else list.push(entry);
}

(async () => {
  const sr = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const date = new Date().toISOString().slice(0, 10);
  const prev = { sbold: sr.sbold.at(-1), tangent: sr.tangent.at(-1), pendle: sr.pendle.at(-1) };

  // sBOLD drained on 2026-11-18 12:32 UTC (block 26441965): Euler esBOLD-1 and Pendle sBOLD removed 2026-11-19: sBOLD and Pendle rates no longer fetched (their history stays in the file).

  let tangent;
  if (arg("tangent")) tangent = Number(arg("tangent")) / 100;
  else {
    const aprs = await getJson("https://api.tangent.finance/aprs");
    const m = aprs.find((x) => (x.marketAddress || "").toLowerCase() === TANGENT_MARKET);
    if (!m) throw new Error(`Tangent market ${TANGENT_MARKET} not in api.tangent.finance/aprs - pass --tangent=<% from the app>`);
    tangent = Object.values(m.currentAPR).reduce((s, v) => s + Number(v || 0), 0) / 100;
  }
  if (!(tangent >= 0 && tangent < 1)) throw new Error(`Tangent APR looks wrong: ${tangent}`);
  upsert(sr.tangent, { date, apr: tangent, label: prev.tangent ? prev.tangent.label : "Current vAPR" });


  // LST staking yields (BOLD Strategies, 2026-12-16)
  const LST_POOLS = { steth: "747c1d2a-c668-4682-b9f9-296708a3dd90", reth: "d4b3c522-6127-4b89-bedf-83641cdcd2eb" };
  const lst = { date };
  for (const [k, id] of Object.entries(LST_POOLS)) {
    const pts = (await getJson(`https://yields.llama.fi/chart/${id}`)).data || [];
    const apy = pts.length ? Number(pts[pts.length - 1].apy) / 100 : NaN;
    if (!(apy >= 0 && apy < 0.2)) throw new Error(`${k} staking APY looks wrong: ${apy}`);
    lst[k] = apy;
  }
  sr.lst = sr.lst || [];
  upsert(sr.lst, lst);
  for (const k of (arg("checked") || "").split(",").filter(Boolean)) {
    if (!(k in sr.checks)) throw new Error(`--checked: unknown check "${k}" (known: ${Object.keys(sr.checks).filter((c) => c !== "_doc").join(", ")})`);
    sr.checks[k] = date;
  }

  fs.writeFileSync(FILE, JSON.stringify(sr, null, 2) + "\n");
  const pct = (x) => (x * 100).toFixed(2) + " %";
  const was = (p, now) => (p ? `(was ${p} on ${now})` : "");
  console.log(`site rates ${date}:`);
  console.log(`  stETH ${pct(lst.steth)}, rETH ${pct(lst.reth)} (staking)`);
  console.log(`  Tangent ${pct(tangent)} ${was(prev.tangent && pct(prev.tangent.apr), prev.tangent && prev.tangent.date)}${arg("tangent") ? " [manual]" : ""}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
