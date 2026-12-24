// ---------- shared chart range (2026-12-13) ----------
// One range bar for PIL voting, BOLD venues and Friendly fork venues, sticky at the top of the screen. A preset
// (1W ... All; PIL voting shows "Epoch N-1" in place of 1W) is read against each tab's own last day: the latest PIL epoch, the BOLD venues refresh plus live
// readings, the fork refresh. Two picked dates mean the same days on every tab, clamped to that tab's data. Days are
// UTC days counted from the start of epoch 1 (day 1), as in DAILY_DATA.
// A tab joins with RangeBar.register(key, { bounds() -> [firstDay, lastDay], apply(a, b), note(a, b) -> text|node });
// the page switcher calls RangeBar.setPage(key); RangeBar.refresh(key) re-reads a tab whose data moved (live readings).
const RangeBar = (function () {
  const DAY = 86400, START = 1746662400;
  const dayStart = (d) => START + (d - 1) * DAY;
  const dayOf = (ts) => Math.floor((ts - START) / DAY) + 1;
  const epochOfDay = (d) => Math.floor((d - 1) / 7) + 1;
  const isoDay = (d) => new Date(dayStart(d) * 1000).toISOString().slice(0, 10);
  const dayFromIso = (s) => { const t = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(t) ? dayOf(t / 1000) : null; };
  const PRESETS = [{ key: '1W', days: 7 }, { key: '1M', days: 30 }, { key: '3M', days: 91 }, { key: '6M', days: 182 }, { key: '1Y', days: 365 }, { key: 'All', days: null }];
  const state = { preset: '1M', a: null, b: null };
  const pages = {};
  let active = null;

  const host = document.getElementById('rangeBar');
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Range presets' });
  const btns = PRESETS.map((pr) => {
    const b = el('button', { type: 'button', text: pr.key, title: pr.days ? 'Last ' + pr.days + ' days' : 'Every day with data' });
    b.addEventListener('click', () => { state.preset = pr.key; applyAll(); });
    return b;
  });
  seg.append(...btns);
  const inFrom = el('input', { type: 'date', 'aria-label': 'From (UTC day)' }), inTo = el('input', { type: 'date', 'aria-label': 'To (UTC day, included)' });
  function onDates() {
    const a = dayFromIso(inFrom.value), b = dayFromIso(inTo.value);
    if (a == null || b == null) return;
    state.preset = null; state.a = Math.min(a, b); state.b = Math.max(a, b);
    applyAll();
  }
  inFrom.addEventListener('change', onDates); inTo.addEventListener('change', onDates);
  const note = el('span', { class: 'vr-live' });
  if (host) host.replaceChildren(el('span', { class: 'vr-label', text: 'Chart range' }), seg,
    el('span', { class: 'vr-dates' }, inFrom, el('span', { 'aria-hidden': 'true', text: '→' }), inTo), note);

  // A tab can replace a preset with its own (2026-12-16: PIL voting shows "Epoch N-1" in place of 1W):
  // pg.presets = { '1W': () => ({ label, title, a, b }) }; other tabs keep the plain preset.
  const own = (pg, key) => (pg && pg.presets && pg.presets[key] ? pg.presets[key]() : null);
  function resolve(pg) {
    const bd = pg.bounds(), first = bd[0], last = bd[1];
    if (state.preset) {
      const o = own(pg, state.preset);
      if (o) { const b = Math.max(first, Math.min(last, o.b)); return { a: Math.min(b, Math.max(first, o.a)), b }; }
      const pr = PRESETS.find((x) => x.key === state.preset);
      return { a: pr.days ? Math.max(first, last - pr.days + 1) : first, b: last };
    }
    const b = Math.max(first, Math.min(last, state.b));
    return { a: Math.min(b, Math.max(first, state.a)), b };
  }
  function applyPage(key) {
    const pg = pages[key];
    pg.range = resolve(pg);
    try { pg.apply(pg.range.a, pg.range.b); } catch (err) { console.error('range ' + key + ' failed:', err); }
  }
  function sync() {
    const pg = pages[active];
    btns.forEach((b, i) => {
      const pr = PRESETS[i], o = own(pg, pr.key);
      b.textContent = o ? o.label : pr.key;
      b.title = o ? o.title : pr.days ? 'Last ' + pr.days + ' days' : 'Every day with data';
      b.setAttribute('aria-pressed', String(pr.key === state.preset));
    });
    if (host) host.hidden = !pg;
    if (!pg) return;
    const bd = pg.bounds();
    inFrom.min = inTo.min = isoDay(bd[0]); inFrom.max = inTo.max = isoDay(bd[1]);
    inFrom.value = isoDay(pg.range.a); inTo.value = isoDay(pg.range.b);
    const n = pg.note ? pg.note(pg.range.a, pg.range.b) : '';
    note.replaceChildren(n == null ? '' : n);
  }
  function applyAll() { Object.keys(pages).forEach(applyPage); sync(); }

  // its height, for the table headers that stick right under it (.et-headwrap)
  if (host && typeof ResizeObserver !== 'undefined') new ResizeObserver(() => document.documentElement.style.setProperty('--range-h', host.offsetHeight + 'px')).observe(host);

  // a thin rule under the bar once it sticks
  if (host && typeof IntersectionObserver !== 'undefined') {
    const probe = el('div', { class: 'range-probe', 'aria-hidden': 'true' });
    host.before(probe);
    new IntersectionObserver((en) => host.classList.toggle('stuck', !en[0].isIntersecting)).observe(probe);
  }

  return {
    dayStart, dayOf, epochOfDay, isoDay,
    register(key, pg) { pages[key] = pg; applyPage(key); if (key === active) sync(); },
    refresh(key) { if (!pages[key]) return; applyPage(key); if (key === active) sync(); },
    setPage(key) { active = key; sync(); },
    get: (key) => (pages[key] ? pages[key].range : null),
    // { epoch: value } cut to the epochs that days a..b touch (the venue detail charts, 2026-12-24)
    clip(byEpoch, a, b) {
      const e0 = epochOfDay(a), e1 = epochOfDay(b);
      return Object.fromEntries(Object.entries(byEpoch).filter(([e]) => +e >= e0 && +e <= e1));
    },
  };
})();
