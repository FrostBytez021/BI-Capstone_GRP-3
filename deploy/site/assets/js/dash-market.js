/* Market & genres (#dash-market): which genres, publishers and release years lead Steam's market. */
(function () {
  var root = document.getElementById("dash-market");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt, C = window.SSCharts;
  var $ = function (id) { return document.getElementById(id); };
  var all = [];

  var ERAS = {
    all: function () { return true; },
    old: function (g) { return g.release_year && g.release_year < 2015; },
    mid: function (g) { return g.release_year >= 2015 && g.release_year <= 2019; },
    new: function (g) { return g.release_year >= 2020; }
  };
  var MEASURES = {
    revenue: { label: "Est. revenue", paidOnly: true, value: function (g) { return g.est_revenue_owners_usd || 0; }, fmt: F.usd },
    owners: { label: "Est. owners", value: function (g) { return g.owners_mid || 0; }, fmt: function (v) { return F.compact(v); } },
    games: { label: "Games", value: function () { return 1; }, fmt: F.int }
  };

  function groupBy(games, keyFn) {
    var groups = {};
    games.forEach(function (g) {
      [].concat(keyFn(g)).forEach(function (k) { if (k) (groups[k] = groups[k] || []).push(g); });
    });
    return groups;
  }

  function render() {
    var era = $("mk-era").value, mKey = $("mk-measure").value, M = MEASURES[mKey];
    var games = all.filter(ERAS[era]);
    var base = M.paidOnly ? K.paid(games) : games;
    var total = K.sum(base.map(M.value));
    var revenue = function (g) { return g.est_revenue_owners_usd; };

    // Genre share (a game counts in each of its genres, so shares can add up to more than 100%)
    var genres = groupBy(base, function (g) { return g.genres; });
    var gRows = Object.keys(genres).map(function (k) {
      var list = genres[k];
      return { k: k, list: list, v: K.sum(list.map(M.value)) };
    }).sort(function (a, b) { return b.v - a.v; });
    C.hbar($("mk-genre"), gRows.slice(0, 10).map(function (r) {
      var paid = K.paid(r.list);
      return {
        label: r.k, value: r.v / total, display: F.pct(r.v / total),
        tip: [[M.label, M.fmt(r.v)], ["Games", F.int(r.list.length)],
              ["Median revenue", paid.length ? F.usd(K.median(paid.map(revenue))) : "N/A"]]
      };
    }), { title: "Share by genre", valueLabel: "Share", labelHeader: "Genre" });

    // Publishers
    var pubs = groupBy(base, function (g) { return g.publisher; });
    var pRows = Object.keys(pubs).map(function (k) { return { k: k, list: pubs[k], v: K.sum(pubs[k].map(M.value)) }; })
      .sort(function (a, b) { return b.v - a.v; }).slice(0, 10);
    C.hbar($("mk-pub"), pRows.map(function (r) {
      return {
        label: r.k, value: r.v, display: M.fmt(r.v),
        tip: [["Share", F.pct(r.v / total)], ["Games", F.int(r.list.length)],
              ["Median positive", F.pct(K.median(r.list.map(function (g) { return g.pct_positive_rated; })))]]
      };
    }), { title: "Top publishers", valueLabel: M.label, labelHeader: "Publisher" });

    // Release years
    var years = groupBy(base, function (g) { return g.release_year ? String(g.release_year) : null; });
    var yKeys = Object.keys(years).map(Number).sort(function (a, b) { return a - b; });
    var yRows = [];
    if (yKeys.length) {
      for (var y = Math.max(yKeys[0], 1998); y <= yKeys[yKeys.length - 1]; y++) {
        var list = years[String(y)] || [];
        var v = K.sum(list.map(M.value));
        yRows.push({ label: String(y), value: v, display: M.fmt(v), tip: [["Games", F.int(list.length)]] });
      }
    }
    C.vbar($("mk-year"), yRows, { title: "By release year", valueLabel: M.label, labelHeader: "Year" });

    // Ratings by genre (all games in the era, genres with 10+ games)
    var rated = games.filter(function (g) { return g.total_reviews > 0; });
    var ratingRows = K.genreMedians(rated, "pct_positive_rated", K.MIN_GENRE_GAMES).slice(0, 10);
    C.hbar($("mk-rating"), ratingRows.map(function (r) {
      return { label: r.genre, value: r.value, display: F.pct(r.value), tip: [["Games", F.int(r.n)]] };
    }), { title: "Median positive reviews by genre", valueLabel: "Median positive", labelHeader: "Genre" });

    $("mk-genre-title").textContent = "Share of " + M.label.toLowerCase() + " by genre";
    $("mk-pub-title").textContent = "Top 10 publishers by " + M.label.toLowerCase();
    $("mk-year-title").textContent = M.label + " by release year";

    // Findings
    var topPub = pRows[0], top3 = K.sum(pRows.slice(0, 3).map(function (r) { return r.v; }));
    var peak = yRows.slice().sort(function (a, b) { return b.value - a.value; })[0];
    var bestRated = ratingRows[0];
    var eraText = { all: "", old: " among games released before 2015", mid: " among games released 2015 to 2019", new: " among games released since 2020" }[era];
    var f = [];
    if (gRows[0]) f.push(gRows[0].k + " leads with " + F.pct(gRows[0].v / total) + " of " + M.label.toLowerCase() + eraText +
      (gRows[1] ? ", ahead of " + gRows[1].k + " (" + F.pct(gRows[1].v / total) + ")." : "."));
    if (topPub) f.push(topPub.k + " is the biggest publisher (" + F.pct(topPub.v / total) + "); the top 3 publishers hold " + F.pct(top3 / total) + ".");
    if (peak && peak.value) f.push("Games released in " + peak.label + " account for the most " + M.label.toLowerCase() + " (" + peak.display + ").");
    if (bestRated) f.push(bestRated.genre + " games are the best rated, with a median of " + F.pct(bestRated.value) + " positive reviews.");
    var fl = $("mk-findings");
    fl.textContent = "";
    f.forEach(function (t) { fl.appendChild(C.el("li", "", t)); });
    $("mk-note").textContent = F.int(games.length) + " games in this selection" +
      (M.paidOnly ? " (" + F.int(base.length) + " paid; revenue counts paid games only)." : ".") +
      " A game counts in every genre it lists, so genre shares can add up to more than 100%.";
  }

  $("mk-era").addEventListener("change", render);
  $("mk-measure").addEventListener("change", render);
  S.loadGames().then(function (data) {
    all = data.games;
    S.setSourceBadge($("mk-source"), data);
    render();
  });
})();
