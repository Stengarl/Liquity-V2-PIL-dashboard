<script>
'use strict';
// Methodology page (#methodology), two parts (2026-12-10): Part 1 "PIL voting" and Part 2 "BOLD venues", each with
// its key figures and section buttons. Fills the figures that come from the data (votes of the last settled epoch,
// a worked revenue example and its 7 daily rows from DAILY_DATA, the refresh snapshot, the fork coins).
// Runs once every data script has run.
(function methodologyPage() {
  function render() {
    const $m = (id) => document.getElementById(id);
    const thr = DATA.config && DATA.config.votingThresholdFactor != null ? DATA.config.votingThresholdFactor : 0.02;
    const E = SETTLED_EPOCH;
    const nFork = typeof FORK_DATA !== 'undefined' ? FORK_DATA.pools.length : 0;
    const D = typeof DAILY_DATA !== 'undefined' ? DAILY_DATA : null;
    const SNAP = D && D.snapshotAt ? Math.floor(Date.parse(D.snapshotAt) / 1000) : null;
    const stat = (v, l) => '<div class="m-stat"><b>' + esc(v) + '</b><span>' + esc(l) + '</span></div>';

    // key figures, per part
    $m('mStatsPil').innerHTML = [
      ['7 days', 'Epoch, from Thursday 00:00 UTC'],
      ['25%', 'Of borrower interest goes to PIL'],
      [fmtPctD(thr, 0), 'Votes needed to receive PIL'],
      ['Epoch ' + E, 'Last settled epoch'],
    ].map(([v, l]) => stat(v, l)).join('');
    const nCats = new Set(POOLS_DATA.pools.map((p) => poolCategory(p))).size;
    const firstD = D ? Math.min(...Object.values(D.pools).map((s) => s.d0)) : null;
    const nDays = D && SNAP ? Math.floor((SNAP - (D.start + (firstD - 1) * 86400)) / 86400) + 1 : null;
    $m('mStatsVenues').innerHTML = [
      [String(POOLS_DATA.pools.length), 'BOLD venues, ' + nCats + ' types'],
      [nDays ? fmtInt(nDays) : '—', 'Days of daily rows'],
      [SNAP ? fmtDateShort(SNAP) : '—', 'Last refresh, then live'],
      [String(nFork), 'Friendly fork venues'],
    ].map(([v, l]) => stat(v, l)).join('');

    // 2.7 venue list: what the rules do today (POOLS_DATA.venueRules from splice-live-data.js, FORK_DATA.venueRules)
    if ($m('mVenueListNow')) {
      const autoB = POOLS_DATA.pools.filter((p) => p.auto), autoF = typeof FORK_DATA !== 'undefined' ? FORK_DATA.pools.filter((p) => p.auto) : [];
      const retB = (POOLS_DATA.venueRules || { retired: [] }).retired, retF = typeof FORK_DATA !== 'undefined' && FORK_DATA.venueRules ? FORK_DATA.venueRules.retired : [];
      const names = (xs) => xs.map((x) => esc(x.label)).join(', ');
      $m('mVenueListNow').innerHTML = 'At this refresh: ' +
        (autoB.length + autoF.length ? (autoB.length + autoF.length) + ' auto-added (' + names(autoB.concat(autoF)) + ')' : 'no auto-added venue') + '; ' +
        (retB.length ? retB.length + ' BOLD venue' + (retB.length > 1 ? 's' : '') + ' retired (' + names(retB) + ')' : 'no BOLD venue retired') + '; ' +
        (retF.length ? retF.length + ' fork venue' + (retF.length > 1 ? 's' : '') + ' retired (' + names(retF) + ').' : 'no fork venue retired.');
    }

    // section buttons, one list per part (no #anchors: the hash selects the page)
    document.querySelectorAll('#section-methodology [data-toc]').forEach((nav) => {
      const secs = [...document.querySelectorAll('#' + nav.dataset.toc + ' .m-sec')];
      nav.innerHTML = secs.map((s) => {
        const k = s.querySelector('.m-kicker').textContent, m = k.match(/^([\d.]+) · (.*)$/);
        return '<button type="button" data-go="' + s.id + '"><span>' + esc(m ? m[1] : '') + '</span>' + esc(m ? m[2] : k) + '</button>';
      }).join('');
    });
    // "How to read this tab" links on each tab: open Methodology at that tab's block
    document.addEventListener('click', (ev) => {
      const h = ev.target.closest('button[data-method]');
      if (!h || !$m('tabMethod')) return;
      $m('tabMethod').click();
      const t = $m(h.dataset.method);
      if (t) t.scrollIntoView({ block: 'start' });
    });
    $m('section-methodology').addEventListener('click', (ev) => {
      const go = ev.target.closest('button[data-go]');
      if (go) { document.getElementById(go.dataset.go).scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const tab = ev.target.closest('button[data-tab]');
      if (tab && $m(tab.dataset.tab)) { $m(tab.dataset.tab).click(); window.scrollTo({ top: 0 }); }
    });

    // 1.2: votes of the last settled epoch against the threshold
    const name = (i) => (i.group && !i.name.toLowerCase().includes(i.group.toLowerCase()) ? i.group + ' ' : '') + i.name;
    const rows = DATA.initiatives
      .map((i) => ({ i, h: (i.epochHistory || []).find((x) => x.epoch === E) }))
      .filter((r) => r.h && r.h.voteShare > 0.0001)
      .sort((a, b) => b.h.voteShare - a.h.voteShare);
    const maxShare = Math.max(thr * 3, ...rows.map((r) => r.h.voteShare));
    const pct = (x) => (x / maxShare * 100).toFixed(2) + '%';
    const pot = rows.reduce((s, r) => s + (r.h.boldClaimed || 0) + (r.h.boldPending || 0), 0);
    const nOut = rows.filter((r) => !r.h.passedThreshold).length;
    $m('mVotesFig').innerHTML =
      '<h4 style="margin:0 0 12px;font-size:13.5px;font-weight:600">Epoch ' + E + ': ' + fmtInt(pot) + ' BOLD paid to ' + (rows.length - nOut) + ' initiatives</h4>' +
      '<div class="m-votes">' +
      '<div class="m-vrow head"><span>Initiative</span><span><span class="m-thr-lab">┆ ' + fmtPctD(thr, 0) + ' threshold</span></span><span class="num">Votes</span><span class="num">PIL, BOLD</span></div>' +
      rows.map((r) => {
        const out = !r.h.passedThreshold, bold = (r.h.boldClaimed || 0) + (r.h.boldPending || 0);
        return '<div class="m-vrow' + (out ? ' out' : '') + '"><span class="nm" title="' + esc(name(r.i)) + '">' + esc(name(r.i)) + '</span>' +
          '<div class="m-vtrack"><div class="m-vbar" style="width:' + pct(r.h.voteShare) + '"></div><div class="m-thr" style="left:' + pct(thr) + '"></div></div>' +
          '<span class="num">' + fmtPctD(r.h.voteShare, 2) + '</span><span class="num">' + (out ? '0 · below' : fmtInt(bold)) + '</span></div>';
      }).join('') + '</div>' +
      '<p class="m-cap">Read from the Governance contract at the end of epoch ' + E + '. ' +
      (nOut ? nOut + (nOut > 1 ? ' initiatives' : ' initiative') + ' under ' + fmtPctD(thr, 0) + ' got nothing; ' + (nOut > 1 ? 'their shares' : 'its share') + ' rolled into the next pot.' : 'Every initiative with votes cleared the threshold.') + '</p>';

    // Part 2 figures read the 7 daily rows of epoch E (days 7E-6 … 7E), as the BOLD venues tab does for that range
    const d1 = (E - 1) * 7 + 1, d7 = E * 7;
    const days = (id, k) => {
      const s = D && D.pools[id];
      if (!s || !s[k]) return null;
      const out = [];
      for (let d = d1; d <= d7; d++) { const v = s[k][d - s.d0]; out.push(v == null ? null : v); }
      return out.some((v) => v != null) ? out : null;
    };
    const sum = (a) => (a || []).reduce((s, v) => s + (v || 0), 0);
    const avg = (a) => { const v = (a || []).filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
    const dex = POOLS_DATA.pools.filter((p) => poolCategory(p) === 'dex');

    // 2.1: worked example, the DEX venue with the most revenue over epoch E's 7 days
    const cands = dex.map((p) => {
      const fees = sum(days(p.id, 'fees')), pil = sum(days(p.id, 'pil')), oth = sum(days(p.id, 'oth')), tvl = avg(days(p.id, 'tvl'));
      return { p, fees, pil, oth, tot: fees + pil + oth, tvl };
    }).filter((c) => c.tot > 0 && c.tvl > 0).sort((a, b) => b.tot - a.tot);
    if (cands.length) {
      const c = cands[0];
      const parts = [['LP fees', c.fees, 'var(--m-fee)'], ['PIL', c.pil, 'var(--m-pil)'], ['Other incentives', c.oth, 'var(--m-inc)']];
      const tot = parts.reduce((s, x) => s + Math.max(0, x[1]), 0) || 1;
      const apr = c.tot * 365 / 7 / c.tvl;
      $m('mRevFig').innerHTML = '<h4>Worked example: ' + esc(c.p.label) + ', epoch ' + E + ' (7 days)</h4>' +
        '<div class="m-stack" role="img" aria-label="Revenue split">' + parts.map((x) => '<div style="flex:' + Math.max(0, x[1]) / tot + ';background:' + x[2] + '" title="' + x[0] + '"></div>').join('') + '</div>' +
        '<div class="m-leg">' + parts.map((x) => '<div><i style="background:' + x[2] + '"></i><span>' + x[0] + '</span><span class="num">$' + fmtInt(x[1]) + '</span></div>').join('') +
        '<div class="tot"><i></i><span>Revenue</span><span class="num">$' + fmtInt(c.tot) + '</span></div></div>' +
        '<p class="m-cap" style="font-size:13px;color:var(--ink-2)">$' + fmtInt(c.tot) + ' × 365 ÷ 7 days ÷ $' + fmtInt(c.tvl) + ' average TVL = <b style="color:var(--ink)">' + fmtPctD(apr, 1) + ' APR</b>' +
        (c.pil > 0 ? ' · $' + (c.tot / c.pil).toFixed(2) + ' of revenue per $1 of PIL' : '') + '</p>';
    } else $m('mRevFig').closest('.m-two').classList.add('one');

    // 2.3: the 7 daily volumes of epoch E's busiest DEX pool add up to its epoch row
    const busiest = dex.map((p) => ({ p, v: days(p.id, 'vol'), r: (p.epochRows || []).find((x) => x.epoch === E) }))
      .filter((c) => c.v && sum(c.v) > 0).sort((a, b) => sum(b.v) - sum(a.v))[0];
    if (busiest) {
      const v = busiest.v, mx = Math.max(...v.map((x) => x || 0)) || 1, total = sum(v);
      const wd = ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'];
      const epochVol = busiest.r && busiest.r.volumeUsd;
      $m('mDailyFig').innerHTML = '<h4>' + esc(busiest.p.label) + ': volume of epoch ' + E + ', day by day</h4>' +
        '<div class="m-dbars" role="img" aria-label="Seven daily volumes">' + v.map((x, i) =>
          '<div class="m-dbar"><span class="val">' + (x == null ? '—' : '$' + fmtCompact(x)) + '</span><div class="col"><i style="height:' + ((x || 0) / mx * 100).toFixed(1) + '%"></i></div><span class="wd">' + wd[i] + '</span></div>').join('') + '</div>' +
        '<div class="m-dsum"><span>7 days summed</span><b>$' + fmtInt(total) + '</b></div>' +
        (epochVol != null ? '<p class="m-cap">The epoch row, measured in one go over the week: $' + fmtInt(epochVol) + (Math.abs(epochVol - total) <= Math.max(1, epochVol * 0.001) ? ', the same.' : '.') + '</p>' : '');
    } else $m('mDailyFig').closest('.m-two').classList.add('one');

    // 2.4: the refresh snapshot on the live timeline
    if (SNAP) $m('mSnapLab').textContent = 'Refresh of ' + fmtDate(SNAP);

    // 2.6: fork coins and venue counts
    if (typeof FORK_DATA !== 'undefined') {
      const chainName = { ethereum: 'Ethereum', base: 'Base', hyperevm: 'HyperEVM', flare: 'Flare' };
      const byCoin = {};
      FORK_DATA.pools.forEach((p) => { byCoin[p.coin] = (byCoin[p.coin] || 0) + 1; });
      $m('mForkChips').innerHTML = Object.entries(FORK_DATA.coins)
        .map(([c, o]) => '<span><b>' + esc(c) + '</b> · ' + esc(o.fork) + ', ' + esc(chainName[o.chain] || o.chain) + ' · ' + (byCoin[c] || 0) + ' venues</span>').join('');
    }
  }
  function fmtCompact(x) {
    const a = Math.abs(x);
    return a >= 1e6 ? (x / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M' : a >= 1e3 ? (x / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k' : Math.round(x).toString();
  }
  const run = () => { try { render(); } catch (err) { console.error('methodology page failed:', err); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
</script>
