// Token Radar v4 dashboard: static page, no network. All data comes from
// window.RADAR in ../data.js, written by main.ts from the same board, plus
// dashboard/attribution.json for the watchlist panel. Rank = expected value
// (fitted implied x 12-month launch odds); the gross implied sits beside it.
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) { document.body.innerHTML = '<p style="padding:20px">Radar data failed to load.</p>'; return; }
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    if (n >= 1) return '$' + n.toFixed(0);
    return '$' + n.toFixed(2);
  }
  function pct(n, d) { return (n * 100).toFixed(d == null ? 1 : d) + '%'; }
  function ageFmt(a) { return a == null ? 'unknown' : a.toFixed(1) + 'y'; }
  function growthFmt(g) { return g == null ? '—' : (g > 0 ? '+' : '') + g.toFixed(1) + '%'; }

  var state = { tab: 'board', sort: 'ev', dir: -1, q: '', chain: '', cat: '', verdict: '', wl: false, minTvl: 0, pins: [], sandbox: null, wlSet: new Set(R.watchlist || []) };
  var rows = R.rows;

  // ---- header facts ---------------------------------------------------------
  (function facts() {
    var el = $('facts');
    var items = [
      [rows.length + ' rows', 'ranked candidates'],
      [money(R.totals.rankedExpectedUsd), 'total expected value'],
      [money(R.totals.liveMcapUsd), 'live tokens’ market cap'],
      [R.verdictCounts.FARM + ' FARM', R.verdictCounts['FARM SMALL'] + ' FARM SMALL · ' + R.verdictCounts.SKIP + ' SKIP'],
    ];
    el.innerHTML = items.map(function (it) { return '<div class="fact"><b>' + esc(it[0]) + '</b><span>' + esc(it[1]) + '</span></div>'; }).join('');
  })();

  // ---- filters ---------------------------------------------------------------
  var chainSet = {}, catSet = {};
  rows.forEach(function (r) { r.chains.forEach(function (c) { chainSet[c] = 1; }); if (r.category) catSet[r.category] = 1; });
  function fillSelect(el, values, label) {
    el.innerHTML = '<option value="">' + label + '</option>' + Object.keys(values).sort().map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
  }
  fillSelect($('chainF'), chainSet, 'All chains');
  fillSelect($('catF'), catSet, 'All categories');

  function filtered() {
    var q = state.q.toLowerCase();
    return rows.filter(function (r) {
      if (state.wl && !state.wlSet.has(r.slug)) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.verdict && r.verdict !== state.verdict) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function sorted(list) {
    var key = state.sort, dir = state.dir;
    var val = function (r) {
      if (key === 'ev') return r.expected_usd;
      if (key === 'implied') return r.implied_usd;
      if (key === 'odds') return r.odds_12m;
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'age') return r.age_years == null ? -1 : r.age_years;
      if (key === 'name') return r.name.toLowerCase();
      return r.rank;
    };
    return list.slice().sort(function (a, b) {
      var va = val(a), vb = val(b);
      if (va < vb) return -dir; if (va > vb) return dir; return a.rank - b.rank;
    });
  }
  function pill(v) { return '<span class="pill ' + (v === 'FARM' ? 'FARM' : v === 'FARM SMALL' ? 'SMALL' : 'SKIP') + '">' + esc(v) + '</span>'; }
  function wlBadge(r) { return state.wlSet && state.wlSet.has(r.slug) ? '<span class="wl">WATCH</span>' : ''; }

  function boardTable(list) {
    var head = '<table><thead><tr>'
      + '<th data-sort="rank">#</th><th data-sort="name">Protocol</th>'
      + '<th class="num" data-sort="tvl">TVL</th><th class="num" data-sort="implied">Implied</th>'
      + '<th class="num" data-sort="odds">12m odds</th><th class="num" data-sort="ev">Expected value</th>'
      + '<th class="num" data-sort="age">Age</th><th>Farm verdict</th><th></th></tr></thead><tbody>';
    var body = list.map(function (r) {
      return '<tr class="' + (r.rank <= 3 ? 'top' : '') + '"><td>' + r.rank + '</td>'
        + '<td><span class="nm">' + esc(r.name) + '</span>' + wlBadge(r) + '<br><span class="sl">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</span></td>'
        + '<td class="num">' + money(r.tvl_usd) + '<br><span class="sl">' + growthFmt(r.change_7d) + ' 7d</span></td>'
        + '<td class="num">' + money(r.implied_usd) + '<br><span class="sl">P10–P90 ' + money(r.p10_usd) + '–' + money(r.p90_usd) + '</span></td>'
        + '<td class="num">' + pct(r.odds_12m) + '</td>'
        + '<td class="num"><b>' + money(r.expected_usd) + '</b></td>'
        + '<td class="num">' + ageFmt(r.age_years) + '</td>'
        + '<td>' + pill(r.verdict) + '<br><span class="sl">' + money(r.net_per_hour_20k) + '/h @20k</span></td>'
        + '<td><button type="button" data-detail="' + esc(r.slug) + '">Details</button> <button type="button" data-pin="' + esc(r.slug) + '">Pin</button></td></tr>';
    }).join('');
    return head + body + '</tbody></table><p class="muted small">' + list.length + ' of ' + rows.length + ' rows. Rank = expected value (implied × 12-month odds). Implied is the fitted median; P10–P90 is the fitted interval.</p>';
  }

  function liveTable() {
    var head = '<table><thead><tr><th>#</th><th>Protocol</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">mcap / TVL</th></tr></thead><tbody>';
    var body = R.liveRows.map(function (r, i) {
      return '<tr><td>' + (i + 1) + '</td><td><span class="nm">' + esc(r.name) + '</span><br><span class="sl">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + '</span></td>'
        + '<td class="num">' + money(r.mcapUsd) + '</td><td class="num">' + money(r.tvlUsd) + '</td>'
        + '<td class="num">' + (r.mcapUsd / r.tvlUsd).toFixed(3) + '×</td></tr>';
    }).join('');
    return head + body + '</tbody></table><p class="muted small">' + R.liveRows.length + ' protocols record a token with a market cap above $0. These are the peers the value model is fitted on — their market values, never mixed into the ranking.</p>';
  }

  function laneTable(title, note, entries) {
    var body = entries.map(function (e) {
      return '<tr><td><span class="nm">' + esc(e.name) + '</span><br><span class="sl">' + esc(e.slug) + '</span></td>'
        + '<td>' + esc(e.reason) + '</td><td class="num">' + money(e.tvlUsd) + '</td><td class="num">' + money(e.fittedUsd) + '</td></tr>';
    }).join('');
    return '<div class="lane-table"><h3>' + esc(title) + ' <span>— ' + esc(note) + '</span></h3>'
      + '<div style="max-height:320px;overflow:auto"><table><thead><tr><th>Protocol</th><th>Why it is set aside</th><th class="num">TVL</th><th class="num">Fitted price</th></tr></thead><tbody>'
      + body + '</tbody></table></div></div>';
  }
  function lanesView() {
    return '<p>Every one of the snapshot’s ' + R.rows.length + ' + ' + R.liveRows.length + ' + '
      + (R.setAsideExcluded.length + R.setAsideTokenRecorded.length + R.deadRows.length)
      + ' = ' + (R.rows.length + R.liveRows.length + R.setAsideExcluded.length + R.setAsideTokenRecorded.length + R.deadRows.length)
      + ' protocols sits in exactly one lane. Fitted prices are the same log-log fit as the board; set-aside rows are priced, never ranked.</p>'
      + laneTable('Set aside — already-traded product class (' + R.setAsideExcluded.length + ')', 'records no token but fails the house exclusion clauses', R.setAsideExcluded)
      + laneTable('Set aside — records a token (' + R.setAsideTokenRecorded.length + ')', 'symbol or gecko_id present, no market cap in the snapshot', R.setAsideTokenRecorded)
      + laneTable('Set aside — token worth $0 or less (' + R.deadRows.length + ')', 'records a token whose snapshot market cap is $0 or less', R.deadRows);
  }

  function render() {
    $('tabBoard').setAttribute('aria-selected', state.tab === 'board' ? 'true' : 'false');
    $('tabLive').setAttribute('aria-selected', state.tab === 'live' ? 'true' : 'false');
    $('tabLanes').setAttribute('aria-selected', state.tab === 'lanes' ? 'true' : 'false');
    var wrap = $('tableWrap');
    if (state.tab === 'live') wrap.innerHTML = liveTable();
    else if (state.tab === 'lanes') wrap.innerHTML = lanesView();
    else wrap.innerHTML = boardTable(sorted(filtered()));
    renderCompare();
    renderSignals();
  }

  // ---- detail view ------------------------------------------------------------
  function showDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    var host = $('detail');
    if (!r) { host.hidden = true; return; }
    host.hidden = false;
    host.innerHTML = '<div class="detail-head"><h3>' + esc(r.name) + '</h3><span>' + pill(r.verdict) + '</span>' + wlBadge(r)
      + '<span class="muted">rank #' + r.rank + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</span></div>'
      + '<div class="kv"><div><b>' + money(r.expected_usd) + '</b><span>expected value</span></div>'
      + '<div><b>' + money(r.implied_usd) + '</b><span>implied (P10–P90 ' + money(r.p10_usd) + '–' + money(r.p90_usd) + ')</span></div>'
      + '<div><b>' + pct(r.odds_12m) + '</b><span>12-month launch odds · age ' + ageFmt(r.age_years) + '</span></div>'
      + '<div><b>' + money(r.tvl_usd) + '</b><span>TVL · ' + growthFmt(r.change_7d) + ' over 7 days</span></div>'
      + '<div><b>' + money(r.deposit_usd) + '</b><span>deposit rung (TVL tier)</span></div>'
      + '<div><b>' + money(r.gas_per_tx_usd) + ' / tx</b><span>typical gas on ' + esc(r.chains[0] || 'main chain') + '</span></div>'
      + '<div><b>' + money(r.net_per_hour_1k) + ' / h</b><span>net if 1,000 farmers share the pool</span></div>'
      + '<div><b>' + money(r.net_per_hour_20k) + ' / h</b><span>net if 20,000 farmers share the pool</span></div></div>'
      + '<h4>Farm plan — 12 weeks, costed</h4><ol class="steps">'
      + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>'
      + '<p class="muted small">Farm economics assume a 5% airdrop share, 7 hours and 8 transactions per plan, 5% forgone yield on the deposit. Net $/hour = (5% × implied ÷ farmers − 12-week cost) ÷ 7 hours.</p>';
    host.scrollIntoView();
  }

  // ---- compare + signals --------------------------------------------------------
  function renderCompare() {
    var bar = $('compareBar');
    if (state.pins.length === 0) { bar.hidden = true; return; }
    var picked = state.pins.map(function (s) { return rows.filter(function (r) { return r.slug === s; })[0]; }).filter(Boolean);
    bar.hidden = false;
    bar.innerHTML = '<b>Compare:</b> ' + picked.map(function (r) {
      return esc(r.name) + ' — EV ' + money(r.expected_usd) + ' (implied ' + money(r.implied_usd) + ' × ' + pct(r.odds_12m) + '), ' + r.verdict;
    }).join(' &nbsp;·&nbsp; ') + ' <button type="button" id="clearPins">Clear</button>';
    $('clearPins').onclick = function () { state.pins = []; render(); };
  }
  function renderSignals() {
    var host = $('signals');
    var farms = rows.filter(function (r) { return r.verdict === 'FARM'; });
    var top = rows.slice(0, 3);
    var maxOdds = rows.reduce(function (a, b) { return b.odds_12m > a.odds_12m ? b : a; }, rows[0]);
    host.innerHTML = '<h3 class="small" style="margin:14px 0 6px">Top signals</h3><p class="muted small" style="margin-top:0">'
      + 'Highest expected value: <b>' + esc(top[0].name) + '</b> (' + money(top[0].expected_usd) + '). '
      + (farms.length ? 'Full-farm verdicts: ' + farms.map(function (r) { return esc(r.name) + ' (' + money(r.net_per_hour_20k) + '/h at 20,000 farmers)'; }).join(', ') + '. ' : '')
      + 'Highest 12-month odds on the board: <b>' + esc(maxOdds.name) + '</b> at ' + pct(maxOdds.odds_12m) + '.</p>';
  }

  // ---- category table (fitted adjustments) -------------------------------------
  (function catTable() {
    var adj = R.fit.catAdj;
    var list = Object.keys(adj).map(function (c) { return [c, adj[c]]; }).sort(function (a, b) { return Math.abs(b[1]) - Math.abs(a[1]); }).slice(0, 10);
    $('catTable').innerHTML = '<p class="muted small">Largest shrunk category residuals (log points, k = 30 — a category with few peers is pulled most of the way to the global mean):</p><p>'
      + list.map(function (kv) { return esc(kv[0]) + ' ' + (kv[1] >= 0 ? '+' : '') + kv[1].toFixed(2); }).join(' · ') + '</p>';
  })();

  // ---- sandbox: fitted sliders re-rank live -------------------------------------
  (function sandbox() {
    var host = $('sandbox');
    host.innerHTML = '<label>Log-log slope β <output id="sbBeta"></output><input id="sbBetaR" type="range" min="0.30" max="0.70" step="0.01" value="' + R.fit.beta + '"></label>'
      + '<label>Odds horizon (months) <output id="sbHor"></output><input id="sbHorR" type="range" min="3" max="24" step="3" value="12"></label>'
      + '<label>Category shrinkage k <output id="sbK"></output><input id="sbKR" type="range" min="5" max="100" step="5" value="30"></label>';
    var note = $('sandboxNote');
    function apply() {
      var beta = parseFloat($('sbBetaR').value), hor = parseFloat($('sbHorR').value) / 12, k = parseFloat($('sbKR').value);
      $('sbBeta').textContent = beta.toFixed(2); $('sbHor').textContent = hor * 12 + ' mo'; $('sbK').textContent = 'k=' + k;
      var surv = function (a) { return Math.exp(-((Math.max(a, 0.01) / R.odds.lambdaYears) ** R.odds.shapeK)); };
      var re = rows.map(function (r) {
        var adj = R.fit.catAdj[r.category || '(none)'] || 0;
        // The k slider scales the stored (k=30) adjustment: stronger
        // shrinkage pulls it toward zero, weaker shrinkage lets it grow,
        // capped so one slider cannot invent a category effect.
        var scale = Math.min(1.5, Math.max(0.3, 30 / k));
        var imp = Math.exp(R.fit.alpha + beta * Math.log(r.tvl_usd) + adj * scale);
        var age = r.age_years == null ? R.meanAge : r.age_years;
        var odds = 1 - surv(age + hor) / surv(age);
        return { r: r, ev: imp * odds };
      }).sort(function (a, b) { return b.ev - a.ev; });
      state.sandbox = { beta: beta, hor: hor, k: k };
      note.textContent = 'Sandbox top: ' + re[0].r.name + ' at ' + money(re[0].ev) + ' (base model: ' + rows[0].name + ' at ' + money(rows[0].expected_usd) + '). Sliders change the ranking only in this view; the board file keeps the fitted model.';
    }
    $('sbBetaR').oninput = apply; $('sbHorR').oninput = apply; $('sbKR').oninput = apply;
    $('sandboxReset').onclick = function () { $('sbBetaR').value = R.fit.beta; $('sbHorR').value = 12; $('sbKR').value = 30; apply(); };
    apply();
  })();

  // ---- attribution panel ----------------------------------------------------------
  function attributionPanel(report) {
    var host = $('attribution-body');
    var head = '<p class="attribution-head">' + report.watchlist.entries.length + ' watched protocols hold ' + money(report.watchlist.entries.reduce(function (a, e) { return a + e.tvlUsd; }, 0))
      + ' TVL and ' + money(report.watchlist.entries.reduce(function (a, e) { return a + e.expectedUsd; }, 0)) + ' expected value.</p>';
    var top = report.watchlist.entries.slice(0, 10);
    var list = '<div class="attribution-rows">' + top.map(function (e) {
      return '<div class="attribution-row"><span>#' + e.rank + '</span><span class="a-name">' + esc(e.name) + '</span><span class="a-val">' + money(e.expectedUsd) + '</span><span class="a-val">' + (e.evShare * 100).toFixed(1) + '%</span></div>';
    }).join('') + '</div>';
    var foot = '<p class="attribution-foot">Top five hold ' + (report.watchlist.concentration.topFive * 100).toFixed(1)
      + '% of watched expected value; top ten hold ' + (report.watchlist.concentration.topTen * 100).toFixed(1) + '%. Full list in attribution.json.</p>';
    host.innerHTML = head + list + foot;
    state.wlSet = new Set(report.watchlist.entries.map(function (e) { return e.slug; }));
    render();
  }
  fetch('attribution.json').then(function (res) { return res.json(); }).then(attributionPanel).catch(function () {
    // Served without the JSON (plain file open): rebuild the panel from data.js.
    var wl = R.rows.filter(function (r) { return (R.watchlist || []).indexOf(r.slug) >= 0; });
    var tot = wl.reduce(function (a, r) { return a + r.expected_usd; }, 0);
    attributionPanel({ watchlist: { entries: wl.map(function (r) { return { rank: r.rank, slug: r.slug, name: r.name, tvlUsd: r.tvl_usd, expectedUsd: r.expected_usd, evShare: tot > 0 ? r.expected_usd / tot : 0 }; }), concentration: { topFive: 0, topTen: 0 } } });
  });

  // ---- events ----------------------------------------------------------------------
  $('tabBoard').onclick = function () { state.tab = 'board'; render(); };
  $('tabLive').onclick = function () { state.tab = 'live'; render(); };
  $('tabLanes').onclick = function () { state.tab = 'lanes'; render(); };
  $('q').oninput = function (e) { state.q = e.target.value; render(); };
  $('chainF').onchange = function (e) { state.chain = e.target.value; render(); };
  $('catF').onchange = function (e) { state.cat = e.target.value; render(); };
  $('verdictF').onchange = function (e) { state.verdict = e.target.value; render(); };
  $('wlF').onchange = function (e) { state.wl = e.target.checked; render(); };
  $('minTvl').oninput = function (e) { state.minTvl = parseFloat(e.target.value) || 0; render(); };
  $('tableWrap').addEventListener('click', function (e) {
    var t = e.target;
    var sortKey = t.getAttribute && t.getAttribute('data-sort');
    if (sortKey) { if (state.sort === sortKey) state.dir = -state.dir; else { state.sort = sortKey; state.dir = sortKey === 'name' ? 1 : -1; } render(); return; }
    var detail = t.getAttribute && t.getAttribute('data-detail');
    if (detail) { showDetail(detail); location.hash = 'detail=' + detail; return; }
    var pin = t.getAttribute && t.getAttribute('data-pin');
    if (pin) {
      var i = state.pins.indexOf(pin);
      if (i >= 0) state.pins.splice(i, 1);
      else { state.pins.push(pin); if (state.pins.length > 2) state.pins.shift(); }
      render();
    }
  });
  $('csvBtn').onclick = function () {
    var csv = 'rank,slug,name,category,tvl_usd,implied_usd,odds_12m,expected_usd,verdict\n'
      + rows.map(function (r) { return [r.rank, r.slug, '"' + r.name + '"', r.category || '', r.tvl_usd, r.implied_usd, r.odds_12m.toFixed(4), r.expected_usd, r.verdict].join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'token-radar-v4.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };
  var pal = $('palette');
  function openPalette() {
    pal.hidden = false;
    pal.innerHTML = '<input id="palQ" type="search" placeholder="Jump to a protocol…" aria-label="Jump to a protocol"><ul id="palList"></ul>';
    var input = $('palQ');
    input.focus();
    var draw = function () {
      var q = input.value.toLowerCase();
      var hits = rows.filter(function (r) { return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0; }).slice(0, 8);
      $('palList').innerHTML = hits.map(function (r) { return '<li data-pal="' + esc(r.slug) + '">#' + r.rank + ' ' + esc(r.name) + ' — EV ' + money(r.expected_usd) + '</li>'; }).join('');
    };
    input.oninput = draw; draw();
    $('palList').onclick = function (e) {
      var li = e.target.closest('li');
      if (li) { pal.hidden = true; showDetail(li.getAttribute('data-pal')); }
    };
  }
  $('palBtn').onclick = openPalette;
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    if (e.key === 'Escape') pal.hidden = true;
  });

  // ---- hash state: #detail=<slug>, #tab=live|lanes, #cat=<name>, #wl=1 -------
  (function hashState() {
    var h = location.hash.slice(1);
    if (!h) return;
    var parts = {};
    h.split('&').forEach(function (kv) { var p = kv.split('='); parts[p[0]] = decodeURIComponent(p[1] || ''); });
    if (parts.tab) state.tab = parts.tab;
    if (parts.cat) { state.cat = parts.cat; $('catF').value = parts.cat; }
    if (parts.wl) { state.wl = true; $('wlF').checked = true; }
    if (parts.q) { state.q = parts.q; $('q').value = parts.q; }
    render();
    if (parts.detail) showDetail(parts.detail);
  })();
  if (!location.hash) render();
})();
