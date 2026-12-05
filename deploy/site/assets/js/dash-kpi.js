/* Executive KPI dashboard (#dash-kpi). Snapshot data; KPI definitions live in data.js. */
(function () {
  var root = document.getElementById("dash-kpi");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt, C = window.SSCharts;

  function tile(label, value, sub) {
    var li = C.el("li", "kpi");
    li.appendChild(C.el("p", "kpi-label", label));
    li.appendChild(C.el("p", "kpi-value", value));
    if (sub) li.appendChild(C.el("p", "kpi-sub", sub));
    return li;
  }

  function openInExplorer(id) {
    return function () {
      if (window.SteamScope.explorer) window.SteamScope.explorer.focus(id);
    };
  }

  function render(data) {
    var games = data.games;
    var paid = K.paid(games);
    var revenue = function (g) { return g.est_revenue_owners_usd; };
    var totalRev = K.sum(paid.map(revenue));

    S.setSourceBadge(document.getElementById("kpi-source"), data);

    var tiles = document.getElementById("kpi-tiles");
    tiles.textContent = "";
    tiles.appendChild(tile("Games analysed", F.int(games.length),
      F.int(paid.length) + " paid · " + F.int(games.length - paid.length) + " free or unpriced"));
    tiles.appendChild(tile("Est. gross revenue, paid games", F.usd(totalRev),
      "Owners midpoint × US price"));
    tiles.appendChild(tile("Median revenue per paid game", F.usd(K.median(paid.map(revenue))),
      "Half of paid games earn less"));
    tiles.appendChild(tile("Top-10 share of revenue", F.pct(K.topShare(games, 10)),
      "Ranked by revenue, ties broken by reviews"));
    tiles.appendChild(tile("Median US price, paid", F.money(K.median(paid.map(function (g) { return g.price_usd; })), "us"),
      "Launch (initial) price"));
    tiles.appendChild(tile("Median positive reviews",
      F.pct(K.median(games.filter(function (g) { return g.total_reviews > 0; }).map(function (g) { return g.pct_positive_rated; }))),
      "Share of reviews that recommend"));

    // Key findings, written from the data so they stay true if the data changes
    var tiersAll = ["<$10", "$10-19.99", "$20-39.99", "$40+"].map(function (t) {
      var inTier = paid.filter(function (g) { return g.price_tier === t; });
      return { t: t, games: inTier.length / paid.length, rev: K.sum(inTier.map(revenue)) / totalRev };
    }).sort(function (a, b) { return b.rev - a.rev; });
    var bestTier = tiersAll[0];
    var genreRank = K.genreMedians(paid, "est_revenue_owners_usd", K.MIN_GENRE_GAMES);
    var top1 = K.topByRevenue(games, 1)[0];
    var findings = [
      "Revenue is concentrated: the top 10 paid games earn " + F.pct(K.topShare(games, 10)) +
        " of all estimated revenue, led by " + top1.name + " (" + F.usd(top1.est_revenue_owners_usd) + ").",
      "Premium pricing pays: games priced " + bestTier.t.replace("-", " to ") + " are " + F.pct(bestTier.games) +
        " of paid games but earn " + F.pct(bestTier.rev) + " of revenue.",
      genreRank.length ? genreRank[0].genre + " has the highest median revenue per game (" + F.usd(genreRank[0].value) +
        ", " + genreRank[0].n + " games); " + genreRank[genreRank.length - 1].genre + " has the lowest (" +
        F.usd(genreRank[genreRank.length - 1].value) + ")." : null,
      "A typical paid game earns " + F.usd(K.median(paid.map(revenue))) + " (the median), far below the average of " +
        F.usd(totalRev / paid.length) + ", because a few hits pull the average up."
    ].filter(Boolean);
    var fl = document.getElementById("kpi-findings");
    fl.textContent = "";
    findings.forEach(function (f) { fl.appendChild(C.el("li", "", f)); });

    // Top 10 by revenue
    C.hbar(document.getElementById("kpi-top10"), K.topByRevenue(games, 10).map(function (g) {
      return {
        label: g.name, value: g.est_revenue_owners_usd, display: F.usd(g.est_revenue_owners_usd),
        tip: [["Owners", F.owners(g)], ["US price", F.money(g.price_usd, "us")],
              ["Reviews", F.compact(g.total_reviews)], ["Positive", F.pct(g.pct_positive_rated)]],
        onClick: openInExplorer(g.app_id)
      };
    }), { title: "Top 10 paid games by estimated revenue", valueLabel: "Est. revenue", labelHeader: "Game" });

    // Median revenue by genre (paid games, genres with 10+ games)
    var genres = K.genreMedians(paid, "est_revenue_owners_usd", K.MIN_GENRE_GAMES).slice(0, 10);
    C.hbar(document.getElementById("kpi-genre"), genres.map(function (r) {
      return { label: r.genre, value: r.value, display: F.usd(r.value), tip: [["Paid games", F.int(r.n)]] };
    }), { title: "Median estimated revenue by genre", valueLabel: "Median revenue", labelHeader: "Genre" });

    // Share of paid revenue by launch price tier
    var tiers = ["<$10", "$10-19.99", "$20-39.99", "$40+"];
    C.hbar(document.getElementById("kpi-tier"), tiers.map(function (t) {
      var inTier = paid.filter(function (g) { return g.price_tier === t; });
      var rev = K.sum(inTier.map(revenue));
      return {
        label: t.replace("-", " to "), value: rev / totalRev, display: F.pct(rev / totalRev),
        tip: [["Paid games", F.int(inTier.length) + " (" + F.pct(inTier.length / paid.length) + ")"],
              ["Median revenue", F.usd(K.median(inTier.map(revenue)))]]
      };
    }), { title: "Share of paid revenue by price tier", valueLabel: "Revenue share", labelHeader: "Price tier" });
  }

  S.loadGames().then(render).catch(function (err) {
    console.error(err);
    var b = document.getElementById("kpi-source");
    b.dataset.state = "error";
    b.textContent = "Data could not be loaded";
  });
})();
