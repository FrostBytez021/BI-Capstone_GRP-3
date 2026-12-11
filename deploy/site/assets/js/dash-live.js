/* Live Steam pricing and sale view (#dash-live).
 * Live prices come from api.py (/api/live-prices), which calls Steam's store API and caches for
 * 10 minutes; browsers cannot call Steam directly because Steam does not allow cross-site requests.
 * Without the API the view says so; there is no offline copy of prices. */
(function () {
  var root = document.getElementById("dash-live");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt, C = window.SSCharts;
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    cc: $("live-cc"), list: $("live-list"), refresh: $("live-refresh"), updated: $("live-updated"),
source: $("live-source"), tiles: $("live-tiles"), sales: $("live-sales"),
    dist: $("live-dist"), specials: $("live-specials"), specialsNote: $("live-specials-note"),
    head: $("live-head"), body: $("live-body"), summary: $("live-summary")
  };

  // Steam's seasonal sales (Valve's published schedule). Sales start and end at 10 AM Pacific.
  // Add new dates here when Valve announces them.
  var SALES = [
    { name: "Steam Winter Sale 2026", start: "2026-12-17T18:00:00Z", end: "2027-01-04T18:00:00Z" },
    { name: "Steam Spring Sale 2027", start: "2027-03-18T17:00:00Z", end: "2027-03-25T17:00:00Z" },
    { name: "Steam Summer Sale 2027", start: "2027-06-24T17:00:00Z", end: "2027-07-08T17:00:00Z" }
  ];
  var REFRESH_MS = 10 * 60 * 1000;
  var games = [], byId = {}, custom = [], refreshTimer = null, busy = false;
  if (S.STATIC && els.refresh) els.refresh.hidden = true;

  // ---------------------------------------------------------------- sale calendar
  function until(ms) {
    var d = Math.floor(ms / 86400000), h = Math.floor(ms % 86400000 / 3600000), m = Math.floor(ms % 3600000 / 60000);
    if (d > 0) return d + " day" + (d === 1 ? "" : "s") + " " + h + " h";
    return h + " h " + m + " min";
  }
  function when(s) {
    var o = { month: "short", day: "numeric", year: "numeric" };
    return new Date(s.start).toLocaleDateString(undefined, o) + " to " + new Date(s.end).toLocaleDateString(undefined, o) +
      " · " + new Date(s.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  }
  function renderSales() {
    var now = Date.now();
    var upcoming = SALES.filter(function (s) { return new Date(s.end) > now; }).slice(0, 3);
    els.sales.textContent = "";
    if (!upcoming.length) {
      els.sales.appendChild(C.el("p", "note", "No announced Steam sales. Add new dates to SALES in dash-live.js."));
      return;
    }
    upcoming.forEach(function (s, i) {
      var card = C.el("div", "sale-card" + (i === 0 ? " is-next" : ""));
      var live = new Date(s.start) <= now;
      card.appendChild(C.el("h3", "", s.name));
      card.appendChild(C.el("p", "when", when(s)));
      if (i === 0) {
        card.appendChild(C.el("p", "countdown", live ? "On now · ends in " + until(new Date(s.end) - now)
          : "Starts in " + until(new Date(s.start) - now)));
      }
      els.sales.appendChild(card);
    });
  }

  // ---------------------------------------------------------------- watchlists
  function watchlist() {
    var paid = K.paid(games);
    switch (els.list.value) {
      case "reviews":
        return paid.slice().sort(function (a, b) { return (b.total_reviews || 0) - (a.total_reviews || 0); }).slice(0, 100);
      case "explorer":
        return S.explorer ? K.paid(S.explorer.selection()).slice(0, 200) : paid.slice(0, 50);
      case "custom":
        return custom.map(function (id) { return byId[id]; }).filter(Boolean);
      default:
        return paid.slice().sort(K.byRevenue).slice(0, 50);
    }
  }

  // ---------------------------------------------------------------- render
  function tile(label, value, sub) {
    var li = C.el("li", "kpi");
    li.appendChild(C.el("p", "kpi-label", label));
    li.appendChild(C.el("p", "kpi-value", value));
    if (sub) li.appendChild(C.el("p", "kpi-sub", sub));
    return li;
  }

  function render(rows, cc, isLive) {
    var priced = rows.filter(function (r) { return r.price != null; });
    var onSale = priced.filter(function (r) { return r.discount > 0; });
    var deepest = onSale.slice().sort(function (a, b) { return b.discount - a.discount; })[0];

    els.tiles.textContent = "";
    els.tiles.appendChild(tile("Games tracked", F.int(rows.length), F.int(priced.length) + " with a price in this region"));
    els.tiles.appendChild(tile("On sale now", F.int(onSale.length),
      priced.length ? F.pct(onSale.length / priced.length) + " of priced games" : ""));
    els.tiles.appendChild(tile("Average discount", onSale.length ? Math.round(K.sum(onSale.map(function (r) { return r.discount; })) / onSale.length) + "%" : "0%",
      "Among games on sale"));
    els.tiles.appendChild(tile("Deepest discount", deepest ? "−" + deepest.discount + "%" : "None",
      deepest ? deepest.g.name : "No discounts right now"));

    var buckets = [["No discount", 0, 0], ["1 to 24% off", 1, 24], ["25 to 49% off", 25, 49], ["50 to 74% off", 50, 74], ["75% off or more", 75, 100]];
    C.hbar(els.dist, buckets.map(function (b) {
      var n = priced.filter(function (r) { return r.discount >= b[1] && r.discount <= b[2]; }).length;
      return { label: b[0], value: n, display: F.int(n), tip: [["Share", priced.length ? F.pct(n / priced.length) : "N/A"]] };
    }), { title: "Tracked games by discount depth", valueLabel: "Games", labelHeader: "Discount" });

    rows.sort(function (a, b) {
      return (b.discount || 0) - (a.discount || 0) || K.byRevenue(a.g, b.g);
    });
    els.body.textContent = "";
    rows.forEach(function (r) {
      var tr = document.createElement("tr");
      tr.addEventListener("click", function () { if (S.explorer) S.explorer.focus(r.g.app_id); });
      var name = C.el("td", "game", r.g.name); name.title = r.g.name;
      tr.appendChild(name);
      tr.appendChild(C.el("td", "num muted", r.regular == null ? "N/A" : F.money(r.regular, cc)));
      tr.appendChild(C.el("td", "num", r.price == null ? (r.liveMissing ? "Not sold here" : "N/A") : F.money(r.price, cc)));
      var dtd = C.el("td", "num");
      dtd.appendChild(C.el("span", "badge" + (r.discount > 0 ? " sale" : ""), r.discount > 0 ? "−" + r.discount + "%" : "Full price"));
      tr.appendChild(dtd);
      var saved = (r.regular != null && r.price != null) ? r.regular - r.price : null;
      tr.appendChild(C.el("td", "num " + (saved > 0 ? "delta-down" : "muted"), saved > 0 ? F.money(saved, cc) : "None"));
      var ltd = C.el("td");
      var a = C.el("a", "", "Store");
      a.href = S.storeUrl(r.g.app_id); a.target = "_blank"; a.rel = "noopener";
      a.addEventListener("click", function (e) { e.stopPropagation(); });
      ltd.appendChild(a);
      tr.appendChild(ltd);
      els.body.appendChild(tr);
    });
    // Show the first 10 rows; the rest behind "Show all"
    var more = document.getElementById("live-more");
    var trs = Array.prototype.slice.call(els.body.children);
    var expanded = false;
    function applyCap() {
      trs.forEach(function (tr, i) { tr.hidden = !expanded && i >= 10; });
      more.hidden = trs.length <= 10;
      more.textContent = expanded ? "Show top 10 only" : "Show all " + trs.length + " games";
    }
    more.onclick = function () { expanded = !expanded; applyCap(); };
    applyCap();
    els.summary.textContent = "Sorted by discount, then by estimated revenue. Click a row to open the game in the explorer.";
  }

  function renderSpecials(cc) {
    S.api("/api/steam-specials?cc=" + cc, 15000).then(function (r) {
      els.specials.textContent = "";
      var items = r.items.filter(function (it) { return it.discount_percent > 0; }).slice(0, 10);
      items.forEach(function (it) {
        var li = document.createElement("li");
        var n = C.el("span", "name");
        var a = C.el("a", "", it.name); a.href = S.storeUrl(it.app_id); a.target = "_blank"; a.rel = "noopener";
        n.appendChild(a);
        if (byId[it.app_id]) n.appendChild(C.el("span", "red", " · in our data"));
        li.appendChild(n);
        li.appendChild(C.el("span", "badge sale", "−" + it.discount_percent + "%"));
        li.appendChild(C.el("span", "", F.money(it.final, cc)));
        els.specials.appendChild(li);
      });
      els.specialsNote.textContent = items.length ? "Whole Steam store, from Steam's featured specials." : "Steam was not featuring any specials at the last update.";
    }).catch(function () {
      els.specials.textContent = "";
      els.specialsNote.textContent = S.STATIC ? "Featured specials are not available right now." : "Needs the API (python api.py) to read Steam's featured specials.";
    });
  }

  // ---------------------------------------------------------------- load
  function load() {
    if (busy) return;
    busy = true;
    els.refresh.disabled = true;
    els.updated.textContent = "Loading prices…";
    var cc = els.cc.value;
    var list = watchlist();
    var ids = list.map(function (g) { return g.app_id; });

    (ids.length ? S.api("/api/live-prices?cc=" + cc + "&appids=" + ids.join(","), 45000)
      .then(function (r) { return r; }, function (err) { return { error: err }; }) : Promise.resolve({ prices: {} })
    ).then(function (live) {
      var isLive = !live.error;
      if (!isLive) {
        console.info("SteamScope live prices unavailable:", live.error && live.error.message);
        els.source.dataset.state = "error";
        els.source.textContent = "Steam not reachable";
        els.updated.textContent = S.STATIC ? "Price data could not be loaded. Please reload the page." : "Could not reach Steam through api.py. Try Refresh in a minute.";
        return;
      }
      var rows = list.map(function (g) {
        var row = { g: g, price: null, regular: null, discount: 0 };
        var p = live.prices[String(g.app_id)];
        if (p) { row.price = p.final; row.regular = p.initial; row.discount = p.discount_percent || 0; }
        else row.liveMissing = true;
        return row;
      });
      els.source.dataset.state = "live";
      if (S.STATIC) {
        els.source.textContent = "Steam prices";
        els.updated.textContent = "Updated " + new Date(live.fetched_at * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " · refreshed every few hours";
      } else {
        els.source.textContent = "Live from Steam";
        els.updated.textContent = "Updated " + new Date(live.fetched_at * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) + " · refreshes every 10 minutes";
      }
      render(rows, cc, isLive);
      renderSpecials(cc);
      clearTimeout(refreshTimer);
      if (isLive && !S.STATIC) refreshTimer = setTimeout(function () { refreshTimer = null; if (!document.hidden) load(); }, REFRESH_MS);
    }).finally(function () {
      busy = false;
      els.refresh.disabled = false;
    });
  }

  S.live = {
    sales: function () { return SALES.slice(); },
    nextSale: function () {
      var now = Date.now();
      var s = SALES.filter(function (x) { return new Date(x.end) > now; })[0];
      if (!s) return null;
      var on = new Date(s.start) <= now;
      return { name: s.name, on: on, text: on ? "ends in " + until(new Date(s.end) - now) : "starts in " + until(new Date(s.start) - now) };
    },
    track: function (ids) {
      ids.forEach(function (id) { if (custom.indexOf(id) < 0) custom.unshift(id); });
      els.list.value = "custom";
      load();
    }
  };

  els.cc.addEventListener("change", load);
  els.list.addEventListener("change", load);
  els.refresh.addEventListener("click", load);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && els.source.dataset.state === "live" && !refreshTimer) load();
  });

  renderSales();
  setInterval(renderSales, 60000);
  S.loadGames().then(function (data) {
    games = data.games;
    games.forEach(function (g) { byId[g.app_id] = g; });
    load();
  }).catch(function (err) {
    console.error(err);
    els.updated.textContent = "Data could not be loaded.";
  });
})();
