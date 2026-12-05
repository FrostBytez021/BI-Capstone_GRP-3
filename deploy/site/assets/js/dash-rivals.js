/* Steam vs competing stores (#dash-rivals).
 * Store availability comes from bridge_game_store (store_id per game, stores listed in dim_store).
 * Any competitor store that gets rows there (e.g. GOG after epic_integration.py runs locally)
 * appears here automatically. */
(function () {
  var root = document.getElementById("dash-rivals");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt, C = window.SSCharts;
  var $ = function (id) { return document.getElementById(id); };
  var all = [], stores = [];

  function tile(label, value, sub) {
    var li = C.el("li", "kpi");
    li.appendChild(C.el("p", "kpi-label", label));
    li.appendChild(C.el("p", "kpi-value", value));
    if (sub) li.appendChild(C.el("p", "kpi-sub", sub));
    return li;
  }

  function onStore(g, sel) {
    if (sel === "any") return g.stores.some(function (s) { return s !== 1; });
    return g.stores.indexOf(Number(sel)) >= 0;
  }

  function render() {
    var sel = $("rv-store").value;
    var name = sel === "any" ? "a competing store" : stores.filter(function (s) { return String(s.store_id) === sel; })[0].store;
    var paid = K.paid(all);
    var revenue = function (g) { return g.est_revenue_owners_usd || 0; };
    var totalRev = K.sum(paid.map(revenue));
    var there = all.filter(function (g) { return onStore(g, sel); });
    var paidThere = paid.filter(function (g) { return onStore(g, sel); });
    var exposed = K.sum(paidThere.map(revenue));
    var top20 = paid.slice().sort(K.byRevenue).slice(0, 20);
    var top20There = top20.filter(function (g) { return onStore(g, sel); }).length;
    var give = all.filter(function (g) { return g.giveaway_profile; });
    var giveThere = give.filter(function (g) { return onStore(g, sel); }).length;

    var banner = $("rv-banner");
    banner.hidden = there.length > 0;
    banner.textContent = there.length ? "" : "No " + name + " data yet. Which games are on " + name +
      ", and at what price, comes from epic_integration.py run on a team computer (GOG catalogue and IsThereAnyDeal are blocked from our cloud). " +
      "Once its rows are in bridge_game_store, this view fills in by itself.";

    var tiles = $("rv-tiles");
    tiles.textContent = "";
    tiles.appendChild(tile("Steam games also on " + name, F.int(there.length), F.pct(there.length / all.length) + " of the 990 games"));
    tiles.appendChild(tile("Steam revenue exposed", F.usd(exposed), F.pct(totalRev ? exposed / totalRev : 0) + " of Steam's estimated revenue"));
    tiles.appendChild(tile("Of Steam's top 20 earners", top20There + " of 20", "are also sold on " + name));
    tiles.appendChild(tile("Giveaway-type games there", F.int(giveThere), "of " + F.int(give.length) + " that fit the free-giveaway profile"));

    // Revenue exposed by genre
    var rows = K.genreMedians(paid, "app_id", K.MIN_GENRE_GAMES).map(function (r) {
      var list = paid.filter(function (g) { return g.genres.indexOf(r.genre) >= 0; });
      var tot = K.sum(list.map(revenue)), exp = K.sum(list.filter(function (g) { return onStore(g, sel); }).map(revenue));
      return { genre: r.genre, n: list.length, share: tot ? exp / tot : 0, exp: exp,
               games: list.filter(function (g) { return onStore(g, sel); }).length };
    }).sort(function (a, b) { return b.share - a.share; });
    C.hbar($("rv-genre"), rows.slice(0, 10).map(function (r) {
      return { label: r.genre, value: r.share, display: F.pct(r.share),
               tip: [["Revenue exposed", F.usd(r.exp)], ["Games there", F.int(r.games) + " of " + F.int(r.n)]] };
    }), { title: "Share of genre revenue exposed", valueLabel: "Revenue exposed", labelHeader: "Genre" });

    // Publishers by revenue exposed
    var pubs = {};
    paidThere.forEach(function (g) { (pubs[g.publisher] = pubs[g.publisher] || []).push(g); });
    var pRows = Object.keys(pubs).map(function (k) { return { k: k, list: pubs[k], v: K.sum(pubs[k].map(revenue)) }; })
      .sort(function (a, b) { return b.v - a.v; }).slice(0, 10);
    C.hbar($("rv-pub"), pRows.map(function (r) {
      var allPub = paid.filter(function (g) { return g.publisher === r.k; });
      return { label: r.k, value: r.v, display: F.usd(r.v),
               tip: [["Games there", F.int(r.list.length) + " of " + F.int(allPub.length) + " on Steam"]] };
    }), { title: "Publishers with the most revenue exposed", valueLabel: "Revenue exposed", labelHeader: "Publisher" });

    // Steam-only hits at risk (poach risk score is computed against Epic)
    var risk = all.filter(function (g) { return g.poach_risk_score != null && !onStore(g, sel); })
      .sort(function (a, b) { return b.poach_risk_score - a.poach_risk_score; }).slice(0, 10);
    var body = $("rv-risk");
    body.textContent = "";
    risk.forEach(function (g) {
      var tr = document.createElement("tr");
      tr.addEventListener("click", function () { if (S.explorer) S.explorer.focus(g.app_id); });
      var n = C.el("td", "game", g.name); n.title = g.name; tr.appendChild(n);
      tr.appendChild(C.el("td", "muted", F.text(g.publisher)));
      tr.appendChild(C.el("td", "num", F.owners(g)));
      tr.appendChild(C.el("td", "num", F.pct(g.pct_positive_rated)));
      tr.appendChild(C.el("td", "num", g.publisher_on_epic ? "Yes" : "No"));
      tr.appendChild(C.el("td", "num", Math.round(g.poach_risk_score)));
      body.appendChild(tr);
    });

    // Findings
    var f = [];
    if (there.length) {
      f.push(F.pct(there.length / all.length) + " of Steam's games are also on " + name + ", but they carry " +
        F.pct(exposed / totalRev) + " of Steam's estimated revenue: rivals overlap with Steam's biggest earners, not its long tail.");
      if (rows[0]) f.push(rows[0].genre + " is the most exposed genre (" + F.pct(rows[0].share) + " of its revenue); " +
        rows[rows.length - 1].genre + " is the least (" + F.pct(rows[rows.length - 1].share) + ").");
      if (pRows[0]) f.push(pRows[0].k + " has the most Steam revenue also on " + name + " (" + F.usd(pRows[0].v) + ").");
    }
    if (risk[0]) f.push("Steam-only hits a rival would most want to sign: " + risk.slice(0, 4).map(function (g) { return g.name; }).join(", ") + ".");
    var fl = $("rv-findings");
    fl.textContent = "";
    (f.length ? f : ["No overlap data for this store yet."]).forEach(function (t) { fl.appendChild(C.el("li", "", t)); });
  }

  S.loadGames().then(function (data) {
    all = data.games;
    stores = data.stores.filter(function (s) { return s.role === "competitor"; });
    S.setSourceBadge($("rv-source"), data);
    var select = $("rv-store");
    stores.forEach(function (s) {
      var n = all.filter(function (g) { return g.stores.indexOf(Number(s.store_id)) >= 0; }).length;
      var o = document.createElement("option");
      o.value = String(s.store_id);
      o.textContent = s.store + (n ? " (" + n + " games)" : " (no data yet)");
      select.appendChild(o);
    });
    var any = document.createElement("option");
    any.value = "any"; any.textContent = "Any competing store";
    select.appendChild(any);
    select.addEventListener("change", render);
    render();
  });
})();
