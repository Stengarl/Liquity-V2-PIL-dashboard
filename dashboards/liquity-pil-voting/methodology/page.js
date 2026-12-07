<script>
'use strict';
// Methodology page (#methodology): fills the figures that come from the data (key figures, the votes of the
// last settled epoch, a worked revenue example, the fork coins). Runs once every data script has run.
(function methodologyPage() {
  function render() {
    const $m = (id) => document.getElementById(id);
    const thr = DATA.config && DATA.config.votingThresholdFactor != null ? DATA.config.votingThresholdFactor : 0.02;
    const E = SETTLED_EPOCH;
    const nFork = typeof FORK_DATA !== 'undefined' ? FORK_DATA.pools.length : 0;

    // key figures
    const stats = [
      ['7 days', 'Epoch, from Thursday 00:00 UTC'],
      [fmtPctD(thr, 0), 'Votes needed to receive PIL'],
      ['25%', 'Of borrower interest goes to PIL'],
      ['Epoch ' + E, 'Last settled epoch'],
      [String(POOLS_DATA.pools.length + nFork), 'Venues tracked (' + POOLS_DATA.pools.length + ' BOLD, ' + nFork + ' forks)'],
    ];
    $m('mStats').innerHTML = stats.map(([v, l]) => '<div class="m-stat"><b>' + esc(v) + '</b><span>' + esc(l) + '</span></div>').join('');

    // section buttons (no #anchors: the hash selects the page)
    const secs = [...document.querySelectorAll('#section-methodology .m-sec')];
    $m('mToc').innerHTML = secs.map((s, i) => '<button type="button" data-go="' + s.id + '"><span>' + (i + 1) + '</span>' +
      esc(s.querySelector('.m-kicker').textContent.replace(/^\d+ · /, '')) + '</button>').join('');
    $m('mToc').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-go]');
      if (b) document.getElementById(b.dataset.go).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // figure 2: votes of the last settled epoch against the threshold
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
      '<h4 style="margin:0 0 12px;font-size:13.5px;font-weight:600">Epoch ' + E + ': ' + fmtInt(pot) + ' BOLD paid to ' +(rows.length - nOut) + ' initiatives</h4>' +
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

    // figure 4: worked example, the DEX venue with the most revenue in the last settled epoch
    const cands = POOLS_DATA.pools.filter((p) => poolCategory(p) === 'dex')
      .map((p) => ({ p, r: p.epochRows.find((x) => x.epoch === E) }))
      .filter((c) => c.r && c.r.totalRevenueUsd > 0 && c.r.tvlUsd > 0)
      .sort((a, b) => b.r.totalRevenueUsd - a.r.totalRevenueUsd);
    if (cands.length) {
      const { p, r } = cands[0];
      const parts = [['LP fees', r.feesUsd || 0, 'var(--m-fee)'], ['PIL', r.pilUsd || 0, 'var(--m-pil)'], ['Other incentives', r.otherIncentivesUsd || 0, 'var(--m-inc)']];
      const tot = parts.reduce((s, x) => s + Math.max(0, x[1]), 0) || 1;
      const apr = r.totalRevenueUsd * 52 / r.tvlUsd;
      $m('mRevFig').innerHTML = '<h4>Worked example: ' + esc(p.label) + ', epoch ' + E + '</h4>' +
        '<div class="m-stack" role="img" aria-label="Revenue split">' + parts.map((x) => '<div style="flex:' + Math.max(0, x[1]) / tot + ';background:' + x[2] + '" title="' + x[0] + '"></div>').join('') + '</div>' +
        '<div class="m-leg">' + parts.map((x) => '<div><i style="background:' + x[2] + '"></i><span>' + x[0] + '</span><span class="num">$' + fmtInt(x[1]) + '</span></div>').join('') +
        '<div class="tot"><i></i><span>Revenue</span><span class="num">$' + fmtInt(r.totalRevenueUsd) + '</span></div></div>' +
        '<p class="m-cap" style="font-size:13px;color:var(--ink-2)">$' + fmtInt(r.totalRevenueUsd) + ' × 52 ÷ $' + fmtInt(r.tvlUsd) + ' TVL = <b style="color:var(--ink)">' + fmtPctD(apr, 1) + ' APR</b>' +
        (r.pilUsd > 0 ? ' · $' + (r.totalRevenueUsd / r.pilUsd).toFixed(2) + ' of revenue per $1 of PIL' : '') + '</p>';
    }

    // section 8: fork coins and venue counts
    if (typeof FORK_DATA !== 'undefined') {
      const chainName = { ethereum: 'Ethereum', base: 'Base', hyperevm: 'HyperEVM', flare: 'Flare' };
      const byCoin = {};
      FORK_DATA.pools.forEach((p) => { byCoin[p.coin] = (byCoin[p.coin] || 0) + 1; });
      $m('mForkChips').innerHTML = Object.entries(FORK_DATA.coins)
        .map(([c, o]) => '<span><b>' + esc(c) + '</b> · ' + esc(o.fork) + ', ' + esc(chainName[o.chain] || o.chain) + ' · ' + (byCoin[c] || 0) + ' venues</span>').join('');
    }
  }
  const run = () => { try { render(); } catch (err) { console.error('methodology page failed:', err); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
</script>
