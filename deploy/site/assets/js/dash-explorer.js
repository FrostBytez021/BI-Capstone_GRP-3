/* Interactive game explorer (#dash-explorer): filter, sort, page, inspect and export the 990 games.
 * Exposes SteamScope.explorer.focus(appId) and SteamScope.explorer.selection() for other dashboards. */
(function () {
  var root = document.getElementById("dash-explorer");
  if (!root || !window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt, C = window.SSCharts;

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    q: $("ex-q"), genre: $("ex-genre"), tier: $("ex-tier"), type: $("ex-type"),
    pos: $("ex-pos"), reset: $("ex-reset"), csv: $("ex-csv"),
    head: $("ex-head"), body: $("ex-body"), summary: $("ex-summary"),
    prev: $("ex-prev"), next: $("ex-next"), page: $("ex-page"),
    detail: $("ex-detail"), source: $("ex-source")
  };
  var PAGE = 10;
  var state = { sort: "est_revenue_owners_usd", dir: -1, page: 0, selected: null };
  var all = [], filtered = [];

  var columns = [
    { key: "name", label: "Game", cls: "game", value: function (g) { return g.name; } },
    { key: "genres", label: "Genres", cls: "muted", sortable: false,
      value: function (g) { return g.genres.slice(0, 2).join(", ") || "N/A"; } },
    { key: "price_usd", label: "US price", num: true, value: function (g) { return g.is_paid ? F.money(g.price_usd, "us") : "Free"; } },
    { key: "owners_mid", label: "Owners", num: true, value: function (g) { return F.owners(g); } },
    { key: "est_revenue_owners_usd", label: "Est. revenue", num: true,
      value: function (g) { return g.is_paid ? F.usd(g.est_revenue_owners_usd) : "N/A"; } },
    { key: "pct_positive_rated", label: "Positive", num: true, value: function (g) { return F.pct(g.pct_positive_rated); } },
    { key: "total_reviews", label: "Reviews", num: true, value: function (g) { return F.compact(g.total_reviews); } },
    { key: "release_year", label: "Released", num: true, value: function (g) { return F.text(g.release_year); } }
  ];

  function option(select, value, label) {
    var o = document.createElement("option");
    o.value = value; o.textContent = label;
    select.appendChild(o);
  }

  function buildFilters() {
    var counts = {};
    all.forEach(function (g) { g.genres.forEach(function (x) { counts[x] = (counts[x] || 0) + 1; }); });
    Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).forEach(function (x) {
      option(els.genre, x, x + " (" + counts[x] + ")");
    });
  }

  function apply() {
    var q = els.q.value.trim().toLowerCase();
    var genre = els.genre.value, tier = els.tier.value, type = els.type.value;
    var pos = Number(els.pos.value) || 0;
    filtered = all.filter(function (g) {
      if (q && (g.name + " " + (g.developer || "") + " " + (g.publisher || "")).toLowerCase().indexOf(q) < 0) return false;
      if (genre && g.genres.indexOf(genre) < 0) return false;
      if (tier && g.price_tier !== tier) return false;
      if (type === "paid" && !g.is_paid) return false;
      if (type === "free" && g.is_paid) return false;
      if (pos && !(g.pct_positive_rated >= pos)) return false;
      return true;
    });
    var key = state.sort, dir = state.dir;
    filtered.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (key === "est_revenue_owners_usd") { x = a.is_paid ? x : null; y = b.is_paid ? y : null; }
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      if (typeof x === "string") return dir * x.localeCompare(y);
      return dir * (x - y) || (b.total_reviews || 0) - (a.total_reviews || 0);
    });
    var maxPage = Math.max(0, Math.ceil(filtered.length / PAGE) - 1);
    if (state.page > maxPage) state.page = maxPage;
    renderTable();
    renderSummary();
  }

  function renderHead() {
    var tr = document.createElement("tr");
    columns.forEach(function (c) {
      var th = C.el("th", (c.num ? "num " : "") + (c.sortable === false ? "" : "sortable"), c.label);
      th.scope = "col";
      if (c.sortable !== false) {
        th.tabIndex = 0;
        th.setAttribute("aria-sort", state.sort === c.key ? (state.dir > 0 ? "ascending" : "descending") : "none");
        var go = function () {
          if (state.sort === c.key) state.dir = -state.dir;
          else { state.sort = c.key; state.dir = c.key === "name" ? 1 : -1; }
          state.page = 0;
          renderHead(); apply();
        };
        th.addEventListener("click", go);
        th.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      }
      tr.appendChild(th);
    });
    els.head.textContent = "";
    els.head.appendChild(tr);
  }

  function renderTable() {
    els.body.textContent = "";
    var start = state.page * PAGE;
    filtered.slice(start, start + PAGE).forEach(function (g) {
      var tr = document.createElement("tr");
      tr.tabIndex = 0;
      if (state.selected === g.app_id) tr.className = "is-selected";
      columns.forEach(function (c) {
        var td = C.el("td", (c.num ? "num " : "") + (c.cls || ""), c.value(g));
        if (c.key === "name") td.title = g.name;
        tr.appendChild(td);
      });
      var open = function () { if (S.openGame) S.openGame(g.app_id); else showDetail(g); };
      tr.addEventListener("click", open);
      tr.addEventListener("keydown", function (e) { if (e.key === "Enter") open(); });
      els.body.appendChild(tr);
    });
    if (!filtered.length) {
      var tr = document.createElement("tr");
      var td = C.el("td", "muted", "No games match these filters. Try clearing one.");
      td.colSpan = columns.length;
      tr.appendChild(td);
      els.body.appendChild(tr);
    }
    var pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    els.page.textContent = "Page " + (state.page + 1) + " of " + pages;
    els.prev.disabled = state.page === 0;
    els.next.disabled = state.page >= pages - 1;
  }

  function renderSummary() {
    var paid = K.paid(filtered);
    var parts = [F.int(filtered.length) + " of " + F.int(all.length) + " games"];
    if (paid.length) parts.push("median revenue " + F.usd(K.median(paid.map(function (g) { return g.est_revenue_owners_usd; }))) + " (" + F.int(paid.length) + " paid)");
    var rated = filtered.filter(function (g) { return g.total_reviews > 0; });
    if (rated.length) parts.push("median positive " + F.pct(K.median(rated.map(function (g) { return g.pct_positive_rated; }))));
    els.summary.textContent = parts.join(" · ");
  }

  function showDetail(g) {
    state.selected = g.app_id;
    renderTable();
    var d = els.detail;
    d.hidden = false;
    d.textContent = "";
    d.appendChild(C.el("h3", "", g.name));
    d.appendChild(C.el("p", "panel-sub", [g.developer, g.publisher !== g.developer ? g.publisher : null, g.release_year]
      .filter(Boolean).join(" · ")));
    var rank = g.is_paid ? K.paid(all).slice().sort(K.byRevenue).indexOf(g) + 1 : null;
    var facts = [
      ["Est. revenue", g.is_paid ? F.usd(g.est_revenue_owners_usd) : "Free to play"],
      ["Revenue rank", rank ? "#" + rank + " of " + K.paid(all).length + " paid" : "N/A"],
      ["Owners (SteamSpy)", F.owners(g)],
      ["US launch price", g.is_paid ? F.money(g.price_usd, "us") : "Free"],
      ["US price (latest)", g.us_final == null ? "N/A" : F.money(g.us_final, "us") + (g.us_discount ? " (−" + g.us_discount + "%)" : "")],
      ["Reviews", F.int(g.total_reviews) + " · " + F.pct(g.pct_positive_rated) + " positive"],
      ["Review score", F.text(g.review_score_desc)],
      ["Metacritic", F.text(g.metacritic_score)],
      ["Players online (latest)", F.int(g.steam_ccu_now)],
      ["Genres", g.genres.join(", ") || "N/A"],
      ["Platforms", ["Windows", "Mac", "Linux"].filter(function (p) { return Number(g[p.toLowerCase()]) === 1; }).join(", ") || "N/A"],
      ["Also on Epic", g.on_epic ? "Yes" : "No"]
    ];
    var dl = C.el("dl", "detail-grid");
    facts.forEach(function (f) {
      var w = document.createElement("div");
      w.appendChild(C.el("dt", "", f[0]));
      w.appendChild(C.el("dd", "", f[1]));
      dl.appendChild(w);
    });
    d.appendChild(dl);
    var actions = C.el("div", "detail-actions");
    var store = C.el("a", "btn btn-ghost", "Open on Steam");
    store.href = S.storeUrl(g.app_id); store.target = "_blank"; store.rel = "noopener";
    actions.appendChild(store);
    if (g.is_paid) {
      var live = C.el("a", "btn btn-solid", "Check live price");
      live.href = "#dash-live";
      live.addEventListener("click", function () {
        if (S.live) S.live.track([g.app_id]);
      });
      actions.appendChild(live);
    }
    d.appendChild(actions);
  }

  function exportCsv() {
    var cols = ["app_id", "name", "is_paid", "price_tier", "price_usd", "owners_min", "owners_max",
                "est_revenue_owners_usd", "total_reviews", "pct_positive_rated", "release_year",
                "developer", "publisher", "genres"];
    var esc = function (v) {
      if (v === null || v === undefined) return "";
      if (Array.isArray(v)) v = v.join("; ");
      v = String(v);
      return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    var lines = [cols.join(",")].concat(filtered.map(function (g) {
      return cols.map(function (c) { return esc(g[c]); }).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "steamscope_games_" + filtered.length + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  var timer;
  els.q.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(function () { state.page = 0; apply(); }, 200); });
  [els.genre, els.tier, els.type, els.pos].forEach(function (s) { s.addEventListener("change", function () { state.page = 0; apply(); }); });
  els.reset.addEventListener("click", function () {
    els.q.value = ""; els.genre.value = ""; els.tier.value = ""; els.type.value = ""; els.pos.value = "";
    state.page = 0; apply();
  });
  els.csv.addEventListener("click", exportCsv);
  els.prev.addEventListener("click", function () { state.page--; renderTable(); });
  els.next.addEventListener("click", function () { state.page++; renderTable(); });

  S.explorer = {
    focus: function (id) {
      if (S.openGame) { S.openGame(id); return; }
      var g = all.filter(function (x) { return x.app_id === id; })[0];
      if (!g) return;
      els.q.value = g.name; els.genre.value = ""; els.tier.value = ""; els.type.value = ""; els.pos.value = "";
      state.page = 0; apply(); showDetail(g);
      if (location.hash !== "#dash-explorer") location.hash = "#dash-explorer";
      else root.scrollIntoView({ behavior: "smooth" });
    },
    search: function (q) {
      if (S.gameSearch) { S.gameSearch(q); return; }
      els.q.value = q; els.genre.value = ""; els.tier.value = ""; els.type.value = ""; els.pos.value = "";
      state.page = 0;
      if (all.length) {
        apply();
        if (filtered.length === 1) showDetail(filtered[0]);
      }
      location.hash = "#dash-explorer";
    },
    selection: function () { return filtered.slice(); }
  };

  S.loadGames().then(function (data) {
    all = data.games;
    S.setSourceBadge(els.source, data);
    buildFilters(); renderHead(); apply();
  }).catch(function (err) {
    console.error(err);
    els.summary.textContent = "Data could not be loaded.";
  });
})();
