/* Models & what-if (#dash-models). Both models are fitted in the browser on the current data,
 * so they refit by themselves whenever the data refreshes.
 *
 *   1. Purchases: linear regression of log(owners) for paid games (ordinary least squares).
 *   2. Rating:    logistic regression of "80%+ positive reviews" for games with 50+ reviews.
 *
 * The what-if form scores a game you describe with both models. */
(function () {
  var root = document.getElementById("dash-models");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, F = S.fmt, K = S.kpi;
  var $ = function (id) { return document.getElementById(id); };
  var GENRES = ["Action", "Adventure", "Indie", "RPG", "Strategy", "Simulation", "Casual"];
  var THIS_YEAR = new Date().getFullYear();

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  // ---------------------------------------------------------------- features
  // x: price, rating (0-1), year, languages, multi, macLinux, achievements, genres[]
  function describe(g, d) {
    d = d || {};
    var yr = parseInt(String(d.released || "").slice(0, 4), 10) || g.release_year || 2015;
    return {
      price: g.price_usd || 0, rating: g.pct_positive_rated, year: yr, languages: d.languages || 1,
      multi: !!d.multi, macLinux: !!(g.mac || g.linux), achievements: (d.achievements || 0) > 0,
      genres: g.genres || []
    };
  }
  // Purchases model uses rating; rating model does not (it is the outcome).
  function rowOwners(x) {
    return [1, Math.log(Math.max(x.price, 0.99)), x.rating, THIS_YEAR - x.year, x.multi ? 1 : 0,
      Math.log(1 + x.languages), x.macLinux ? 1 : 0, x.achievements ? 1 : 0]
      .concat(GENRES.map(function (k) { return x.genres.indexOf(k) >= 0 ? 1 : 0; }));
  }
  function rowRating(x) {
    return [1, Math.log(Math.max(x.price, 0.99)), THIS_YEAR - x.year, x.multi ? 1 : 0,
      Math.log(1 + x.languages), x.macLinux ? 1 : 0, x.achievements ? 1 : 0]
      .concat(GENRES.map(function (k) { return x.genres.indexOf(k) >= 0 ? 1 : 0; }));
  }
  var NAMES_O = ["Price ×2", "Rating +10 points", "1 year older", "Multiplayer", "Languages ×2", "Mac or Linux", "Has achievements"].concat(GENRES);
  var NAMES_R = ["Price ×2", "1 year older", "Multiplayer", "Languages ×2", "Mac or Linux", "Has achievements"].concat(GENRES);
  // size of the step each coefficient is shown for (in model units)
  var STEP_O = [Math.LN2, 0.1, 1, 1, Math.LN2, 1, 1].concat(GENRES.map(function () { return 1; }));
  var STEP_R = [Math.LN2, 1, 1, Math.LN2, 1, 1].concat(GENRES.map(function () { return 1; }));

  // ---------------------------------------------------------------- fitting
  function solve(A, b) {               // Gaussian elimination with partial pivoting
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      for (r = c + 1; r < n; r++) {
        var f = M[r][c] / M[c][c];
        for (var k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    var x = new Array(n);
    for (var i = n - 1; i >= 0; i--) {
      var s = M[i][n];
      for (var j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }
  function ols(X, y) {
    var p = X[0].length, A = [], b = [];
    for (var i = 0; i < p; i++) {
      A.push(new Array(p).fill(0)); b.push(0);
    }
    X.forEach(function (row, n) {
      for (var i = 0; i < p; i++) {
        b[i] += row[i] * y[n];
        for (var j = 0; j < p; j++) A[i][j] += row[i] * row[j];
      }
    });
    for (i = 1; i < p; i++) A[i][i] += 1e-6;   // tiny ridge for stability
    var beta = solve(A, b);
    var pred = X.map(function (r) { return dot(r, beta); });
    var mean = y.reduce(function (a, v) { return a + v; }, 0) / y.length;
    var sse = 0, sst = 0;
    y.forEach(function (v, n) { sse += Math.pow(v - pred[n], 2); sst += Math.pow(v - mean, 2); });
    return { beta: beta, r2: 1 - sse / sst, sigma: Math.sqrt(sse / (y.length - p)), n: y.length };
  }
  function logistic(X, y) {               // gradient descent on standardized columns
    var p = X[0].length, n = X.length, mu = [], sd = [];
    for (var j = 0; j < p; j++) {
      if (j === 0) { mu.push(0); sd.push(1); continue; }
      var m = 0; X.forEach(function (r) { m += r[j]; }); m /= n;
      var v = 0; X.forEach(function (r) { v += Math.pow(r[j] - m, 2); }); v = Math.sqrt(v / n) || 1;
      mu.push(m); sd.push(v);
    }
    var Z = X.map(function (r) { return r.map(function (x, j) { return (x - mu[j]) / sd[j]; }); });
    var w = new Array(p).fill(0), lr = 0.5, lambda = 0.01;
    for (var it = 0; it < 600; it++) {
      var g = new Array(p).fill(0);
      Z.forEach(function (r, i) {
        var e = sig(dot(r, w)) - y[i];
        for (var j = 0; j < p; j++) g[j] += e * r[j];
      });
      for (j = 0; j < p; j++) w[j] -= lr * (g[j] / n + (j ? lambda * w[j] : 0));
    }
    // back to the original scale
    var beta = w.map(function (v, j) { return j ? v / sd[j] : v; });
    beta[0] = w[0] - w.slice(1).reduce(function (a, v, k) { return a + v * mu[k + 1] / sd[k + 1]; }, 0);
    var correct = 0, base = y.reduce(function (a, v) { return a + v; }, 0) / n;
    X.forEach(function (r, i) { if ((sig(dot(r, beta)) >= 0.5 ? 1 : 0) === y[i]) correct++; });
    return { beta: beta, accuracy: correct / n, baseline: Math.max(base, 1 - base), n: n };
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function sig(z) { return 1 / (1 + Math.exp(-z)); }

  // ---------------------------------------------------------------- charts: effect bars
  function effects(el, names, steps, beta, asOdds) {
    el.textContent = "";
    var rows = names.map(function (nm, i) {
      var e = Math.exp(beta[i + 1] * steps[i]) - 1;   // % change in owners, or in the odds
      return { nm: nm, e: e };
    }).sort(function (a, b) { return b.e - a.e; });
    var max = Math.max.apply(null, rows.map(function (r) { return Math.abs(r.e); })) || 1;
    rows.forEach(function (r) {
      var row = h("div", "fx-row");
      row.appendChild(h("span", "fx-name", r.nm));
      var track = h("span", "fx-track");
      var bar = h("span", "fx-bar " + (r.e >= 0 ? "pos" : "neg"));
      bar.style.width = (Math.abs(r.e) / max * 50) + "%";
      track.appendChild(bar);
      row.appendChild(track);
      row.appendChild(h("span", "fx-val", (r.e >= 0 ? "+" : "−") + Math.abs(r.e * 100).toFixed(0) + "%"));
      el.appendChild(row);
    });
    el.setAttribute("aria-label", (asOdds ? "Change in the odds of 80%+ positive reviews" : "Change in purchases") + " for each factor");
  }

  // ---------------------------------------------------------------- what-if
  var mO = null, mR = null;
  function readForm() {
    var genres = Array.prototype.slice.call(root.querySelectorAll(".wi-genres input:checked")).map(function (c) { return c.value; });
    return {
      price: +$("wi-price").value || 0, rating: (+$("wi-rating").value || 0) / 100, year: +$("wi-year").value || THIS_YEAR,
      languages: +$("wi-lang").value || 1, multi: $("wi-multi").checked, macLinux: $("wi-mac").checked,
      achievements: $("wi-ach").checked, genres: genres
    };
  }
  function score() {
    if (!mO || !mR) return;
    var x = readForm();
    ["price", "rating", "year", "lang"].forEach(function (k) {
      var inp = $("wi-" + k), out = $("wi-" + k + "-v");
      out.textContent = k === "price" ? (inp.value > 0 ? F.money(+inp.value, "us") : "Free") : k === "rating" ? inp.value + "%" : inp.value;
    });
    var lo = dot(rowOwners(x), mO.beta);
    var owners = Math.exp(lo), low = Math.exp(lo - mO.sigma), high = Math.exp(lo + mO.sigma);
    $("wi-owners").textContent = F.compact(owners, 1);
    $("wi-owners-range").textContent = "Likely " + F.compact(low, 1) + " to " + F.compact(high, 1);
    $("wi-revenue").textContent = x.price > 0 ? F.usd(owners * x.price) : "Free to play";
    $("wi-revenue-sub").textContent = x.price > 0 ? "Owners × price, before Steam's cut" : "";
    var p = sig(dot(rowRating(x), mR.beta));
    $("wi-rated").textContent = Math.round(p * 100) + "%";
    $("wi-rated-sub").textContent = "Chance of 80%+ positive reviews";
  }
  function preset(g, d) {
    var x = describe(g, d);
    $("wi-price").value = Math.min(70, Math.round(x.price));
    $("wi-rating").value = Math.round((x.rating || 0.8) * 100);
    $("wi-year").value = Math.min(THIS_YEAR, Math.max(2000, x.year));
    $("wi-lang").value = Math.min(30, x.languages);
    $("wi-multi").checked = x.multi; $("wi-mac").checked = x.macLinux; $("wi-ach").checked = x.achievements;
    root.querySelectorAll(".wi-genres input").forEach(function (c) { c.checked = x.genres.indexOf(c.value) >= 0; });
    score();
  }

  // ---------------------------------------------------------------- start
  var detailsReady = fetch("data/details.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
  Promise.all([S.loadGames(), detailsReady]).then(function (res) {
    var data = res[0], det = res[1] || {};
    S.setSourceBadge($("md-source"), data);
    var paid = data.games.filter(function (g) { return g.is_paid && g.owners_mid > 0 && g.price_usd > 0 && g.pct_positive_rated != null; });
    var X = [], y = [];
    paid.forEach(function (g) { X.push(rowOwners(describe(g, det[g.app_id]))); y.push(Math.log(g.owners_mid)); });
    mO = ols(X, y);
    var rated = data.games.filter(function (g) { return (g.total_reviews || 0) >= 50 && g.pct_positive_rated != null; });
    var X2 = [], y2 = [];
    rated.forEach(function (g) { X2.push(rowRating(describe(g, det[g.app_id]))); y2.push(g.pct_positive_rated >= 0.8 ? 1 : 0); });
    mR = logistic(X2, y2);

    effects($("md-owners-fx"), NAMES_O, STEP_O, mO.beta, false);
    effects($("md-rating-fx"), NAMES_R, STEP_R, mR.beta, true);
    $("md-owners-fit").textContent = F.int(mO.n) + " paid games · explains " + F.pct(mO.r2) + " of the variation (R²)";
    $("md-rating-fit").textContent = F.int(mR.n) + " games with 50+ reviews · " + F.pct(mR.accuracy) + " correct (guessing the majority: " + F.pct(mR.baseline) + ")";

    // findings
    var eo = NAMES_O.map(function (n, i) { return { n: n, e: Math.exp(mO.beta[i + 1] * STEP_O[i]) - 1 }; }).sort(function (a, b) { return b.e - a.e; });
    var er = NAMES_R.map(function (n, i) { return { n: n, e: Math.exp(mR.beta[i + 1] * STEP_R[i]) - 1 }; }).sort(function (a, b) { return b.e - a.e; });
    var ul = $("md-findings"); ul.textContent = "";
    [
      "Biggest lift in purchases: " + eo[0].n + " (+" + Math.round(eo[0].e * 100) + "%), then " + eo[1].n + " (+" + Math.round(eo[1].e * 100) + "%).",
      "Biggest drag on purchases: " + eo[eo.length - 1].n + " (−" + Math.round(Math.abs(eo[eo.length - 1].e) * 100) + "%).",
      "Best odds of strong reviews: " + er[0].n + " (" + (er[0].e >= 0 ? "+" : "−") + Math.round(Math.abs(er[0].e) * 100) + "% odds); worst: " + er[er.length - 1].n + " (−" + Math.round(Math.abs(er[er.length - 1].e) * 100) + "%).",
      "Owner counts are SteamSpy ranges, so these models show direction and size of effects, not exact sales."
    ].forEach(function (t) { ul.appendChild(h("li", "", t)); });

    // presets: top paid games by revenue
    var sel = $("wi-preset");
    K.topByRevenue(data.games, 15).forEach(function (g) { var o = h("option", "", g.name); o.value = g.app_id; sel.appendChild(o); });
    var byId = {}; data.games.forEach(function (g) { byId[g.app_id] = g; });
    sel.addEventListener("change", function () { if (sel.value) preset(byId[sel.value], det[sel.value]); });
    root.querySelectorAll(".wi-form input").forEach(function (i) { i.addEventListener("input", score); i.addEventListener("change", score); });
    score();
  }).catch(function (err) { console.error(err); });
})();
