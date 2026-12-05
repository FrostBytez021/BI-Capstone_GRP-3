/* Dashboard overview (#dashboard): one card per question Steam asks, each with its headline answer. */
(function () {
  var root = document.getElementById("dashboard");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt;

  var form = document.getElementById("q-search-form");
  var input = document.getElementById("q-search");
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (S.explorer) S.explorer.search(input.value.trim());
  });

  function answer(id, big, rest) {
    var el = document.getElementById(id);
    el.textContent = "";
    var b = document.createElement("strong");
    b.textContent = big;
    el.appendChild(b);
    el.appendChild(document.createTextNode(rest));
  }

  function renderSale() {
    var s = S.live && S.live.nextSale();
    if (s) answer("q-sale", s.on ? "On now" : s.text.replace("starts in ", ""), s.on ? s.name + " " + s.text + "." : "until the " + s.name + " starts.");
    else answer("q-sale", "No sale announced", "");
  }

  S.loadGames().then(function (data) {
    S.setSourceBadge(document.getElementById("start-source"), data);
    answer("q-revenue", F.pct(K.topShare(data.games, 10)), " of estimated revenue comes from just 10 games.");
    document.getElementById("q-games").textContent =
      F.int(data.games.length) + " games: estimated owners, revenue, price, reviews and rank for each.";
    var paidG = K.paid(data.games), rev = function (g) { return g.est_revenue_owners_usd || 0; };
    var tot = K.sum(paidG.map(rev)), gen = {};
    paidG.forEach(function (g) { g.genres.forEach(function (x) { gen[x] = (gen[x] || 0) + rev(g); }); });
    var lead = Object.keys(gen).sort(function (a, b) { return gen[b] - gen[a]; })[0];
    if (lead) answer("q-market", F.pct(gen[lead] / tot), " of revenue comes from games listed as " + lead + ", the largest genre.");
    var rivals = paidG.filter(function (g) { return g.stores.some(function (s) { return s !== 1; }); });
    answer("q-rivals", F.pct(K.sum(rivals.map(rev)) / tot), " of Steam's revenue comes from games also sold on rival stores.");
    var list = document.createElement("datalist");
    list.id = "q-search-list";
    K.paid(data.games).slice().sort(K.byRevenue).slice(0, 300).forEach(function (g) {
      var o = document.createElement("option"); o.value = g.name; list.appendChild(o);
    });
    document.body.appendChild(list);
    input.setAttribute("list", "q-search-list");
  });
  renderSale();
  setInterval(renderSale, 60000);
})();
