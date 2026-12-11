/* Game Explorer (#dash-games), game details (a pop-up opened from any dashboard) and
 * favorites with sale alerts (#dash-favorites).
 *
 *   SteamScope.openGame(appId)   open the details pop-up for a game
 *   SteamScope.favs              { has(id), toggle(id), list() } kept in this browser (localStorage)
 *
 * Numbers (owners, players, price, reviews) come from games.json / api.py and are refreshed with the
 * rest of the data. Description, cover, release date, tags and screenshots come from data/details.json
 * (tools/build_details.py). */
(function () {
  if (!window.SteamScope) return;
  var S = window.SteamScope, K = S.kpi, F = S.fmt;
  var $ = function (id) { return document.getElementById(id); };
  var CDN = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/";
  var PAGE = 24;

  var games = [], byId = {}, details = {}, revRank = {};
  var state = { genre: null, q: "", sort: "players", shown: PAGE };

  // ---------------------------------------------------------------- small helpers
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  function pic(path) { return !path ? "" : /^https?:/.test(path) ? path : CDN + path; }
  function cover(g, cls) {
    var box = h("div", "gx-cover " + (cls || ""));
    var d = details[g.app_id];
    var fallback = h("span", "gx-cover-name", g.name);
    box.appendChild(fallback);
    if (d && d.img) {
      var img = new Image();
      img.alt = "";
      img.loading = "lazy";
      img.onload = function () { box.classList.add("has-img"); };
      img.src = pic(d.img);
      box.appendChild(img);
    }
    return box;
  }
  function dateText(s) {
    if (!s) return "N/A";
    var p = s.split("-").map(Number);
    if (p.length < 3 || !p[0]) return s;
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  function dayDiff(iso) { return Math.ceil((new Date(iso) - Date.now()) / 86400000); }
  function priceNow(g) { return g.us_final != null ? g.us_final : g.price_usd; }

  // ---------------------------------------------------------------- favorites (this browser only)
  var KEY = "ss-favs";
  var favSet = {};
  try { (JSON.parse(localStorage.getItem(KEY)) || []).forEach(function (id) { favSet[id] = true; }); } catch (e) { /* no storage */ }
  var listeners = [];
  var favs = {
    has: function (id) { return !!favSet[id]; },
    list: function () { return Object.keys(favSet).map(Number).filter(function (id) { return byId[id]; }); },
    toggle: function (id) {
      if (favSet[id]) delete favSet[id]; else favSet[id] = true;
      try { localStorage.setItem(KEY, JSON.stringify(Object.keys(favSet).map(Number))); } catch (e) { /* no storage */ }
      listeners.forEach(function (fn) { fn(id); });
      if (favSet[id] && byId[id]) {
        var st = saleStatus(byId[id]);
        toast(byId[id].name + " added to My games. " + st.text, st.kind);
      }
    },
    onChange: function (fn) { listeners.push(fn); }
  };
  S.favs = favs;

  function starButton(g, big) {
    var b = h("button", "gx-star" + (big ? " big" : ""));
    b.type = "button";
    function paint() {
      var on = favs.has(g.app_id);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", (on ? "Remove " : "Add ") + g.name + (on ? " from" : " to") + " My games");
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>' +
        (big ? "<span></span>" : "");
      if (big) b.querySelector("span").textContent = on ? "In My games" : "Add to My games";
    }
    b.addEventListener("click", function (e) { e.stopPropagation(); favs.toggle(g.app_id); });
    favs.onChange(function (id) { if (id === g.app_id) paint(); });
    paint();
    return b;
  }

  // ---------------------------------------------------------------- sale status
  function sales() { return (S.live && S.live.sales) ? S.live.sales() : []; }
  function nextSale() {
    var now = Date.now();
    return sales().filter(function (s) { return new Date(s.end) > now; })[0] || null;
  }
  // kind: now | soon | later | free
  function saleStatus(g) {
    if (!g.is_paid) return { kind: "free", text: "Free to play." };
    if (g.us_discount > 0) {
      return { kind: "now", text: "On sale now: −" + g.us_discount + "%, " + F.money(g.us_final, "us") +
        " (was " + F.money(g.price_usd, "us") + ")." };
    }
    var s = nextSale();
    if (!s) return { kind: "later", text: "Full price. No Steam sale announced yet." };
    if (new Date(s.start) <= Date.now()) return { kind: "soon", text: s.name + " is on, but this game is not discounted." };
    var d = dayDiff(s.start);
    if (d <= 14) return { kind: "soon", text: "Sale soon: " + s.name + " starts in " + d + " day" + (d === 1 ? "" : "s") + " (" + dateText(s.start.slice(0, 10)) + ")." };
    return { kind: "later", text: "Next chance: " + s.name + ", " + dateText(s.start.slice(0, 10)) + "." };
  }

  // ---------------------------------------------------------------- toasts and browser notifications
  function toast(text, kind) {
    var box = $("toasts");
    if (!box) return;
    var t = h("div", "toast " + (kind || ""), text);
    box.appendChild(t);
    setTimeout(function () { t.classList.add("out"); }, 5200);
    setTimeout(function () { t.remove(); }, 5800);
  }
  function canNotify() { return "Notification" in window; }
  function systemNotify(title, body) {
    try { if (canNotify() && Notification.permission === "granted") new Notification(title, { body: body, icon: "assets/img/favicon.png" }); }
    catch (e) { /* blocked */ }
  }
  var SEEN = "ss-alerted";
  function alertFavorites() {
    var seen = {};
    try { seen = JSON.parse(localStorage.getItem(SEEN)) || {}; } catch (e) { /* no storage */ }
    var onSale = favs.list().map(function (id) { return byId[id]; }).filter(function (g) { return g.us_discount > 0; });
    onSale.forEach(function (g) {
      var k = g.app_id + ":" + g.us_discount;
      if (seen[k]) return;
      seen[k] = Date.now();
      toast(g.name + " is on sale now: −" + g.us_discount + "%", "now");
      systemNotify(g.name + " is on sale", "−" + g.us_discount + "%, now " + F.money(g.us_final, "us"));
    });
    var s = nextSale();
    if (s && favs.list().length && new Date(s.start) > Date.now() && dayDiff(s.start) <= 14) {
      var sk = "sale:" + s.name;
      if (!seen[sk]) {
        seen[sk] = Date.now();
        toast(s.name + " starts in " + dayDiff(s.start) + " days. Your favorites may drop in price.", "soon");
        systemNotify(s.name + " is coming", "Starts " + dateText(s.start.slice(0, 10)) + ".");
      }
    }
    try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch (e) { /* no storage */ }
  }

  // ---------------------------------------------------------------- details pop-up
  var modal = $("gm"), body = $("gm-body"), lastFocus = null;
  function stat(label, value, sub) {
    var li = h("li", "kpi");
    li.appendChild(h("p", "kpi-label", label));
    li.appendChild(h("p", "kpi-value", value));
    if (sub) li.appendChild(h("p", "kpi-sub", sub));
    return li;
  }
  function openGame(id) {
    var g = byId[id];
    if (!g || !modal) return;
    var d = details[id] || {};
    body.textContent = "";

    var hero = h("div", "gm-hero");
    hero.appendChild(cover(g, "gm-cover"));
    var head = h("div", "gm-head");
    var t = h("h2", "", g.name); t.id = "gm-title";
    head.appendChild(t);
    head.appendChild(h("p", "gm-by", [g.developer, g.publisher !== g.developer ? g.publisher : null].filter(Boolean).join(" · ")));
    var chips = h("div", "gm-chips");
    var seenChip = {};
    (g.genres || []).concat(d.tags || []).filter(function (x) {
      var k = x.toLowerCase(); if (seenChip[k]) return false; seenChip[k] = true; return true;
    }).slice(0, 8).forEach(function (x) { chips.appendChild(h("span", "chip", x)); });
    head.appendChild(chips);
    if (d.desc) head.appendChild(h("p", "gm-desc", d.desc));
    var act = h("div", "gm-actions");
    act.appendChild(starButton(g, true));
    var a = h("a", "btn-small", "Steam store page");
    a.href = S.storeUrl(g.app_id); a.target = "_blank"; a.rel = "noopener";
    act.appendChild(a);
    head.appendChild(act);
    hero.appendChild(head);
    body.appendChild(hero);

    var st = saleStatus(g);
    body.appendChild(h("p", "gm-sale " + st.kind, st.text));

    var tiles = h("ul", "kpi-row gm-tiles");
    tiles.appendChild(stat("Price now", g.is_paid ? F.money(priceNow(g), "us") : "Free",
      g.us_discount > 0 ? "−" + g.us_discount + "% off " + F.money(g.price_usd, "us") : (g.is_paid ? "US store" : "")));
    tiles.appendChild(stat("Purchases (owners)", F.owners(g), "SteamSpy estimate"));
    tiles.appendChild(stat("Players online", F.int(g.steam_ccu_now), "At the last refresh"));
    tiles.appendChild(stat("Rating", g.total_reviews ? F.pct(g.pct_positive_rated) + " positive" : "No reviews",
      [g.review_score_desc, g.total_reviews ? F.int(g.total_reviews) + " reviews" : null].filter(Boolean).join(" · ")));
    tiles.appendChild(stat("Est. revenue", g.is_paid ? F.usd(g.est_revenue_owners_usd) : "Free to play",
      revRank[id] ? "#" + revRank[id] + " of " + F.int(K.paid(games).length) + " paid games" : ""));
    tiles.appendChild(stat("Metacritic", g.metacritic_score ? String(Math.round(g.metacritic_score)) : "N/A", ""));
    body.appendChild(tiles);

    var facts = [
      ["Released", dateText(d.released)],
      ["Platforms", ["Windows", "Mac", "Linux"].filter(function (p, i) { return [g.windows, g.mac, g.linux][i]; }).join(", ") || "N/A"],
      ["Languages", d.languages ? F.int(d.languages) : "N/A"],
      ["Achievements", d.achievements ? F.int(d.achievements) : "None"],
      ["DLC", d.dlc ? F.int(d.dlc) : "None"],
      ["Age rating", d.age ? d.age + "+" : "All ages"],
      ["Also on", (g.stores || []).length > 1 ? "Epic Games Store" : "Steam only"]
    ];
    var dl = h("dl", "gm-facts");
    facts.forEach(function (f) {
      var w = h("div", "gm-fact"); w.appendChild(h("dt", "", f[0])); w.appendChild(h("dd", "", f[1])); dl.appendChild(w);
    });
    body.appendChild(dl);

    if (d.shots && d.shots.length) {
      var strip = h("div", "gm-shots");
      d.shots.forEach(function (sp) {
        var img = new Image(); img.alt = "Screenshot of " + g.name; img.loading = "lazy";
        img.onerror = function () { img.remove(); if (!strip.children.length) strip.remove(); };
        img.src = pic(sp);
        strip.appendChild(img);
      });
      body.appendChild(strip);
    }

    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("gm-open");
    modal.querySelector(".gm").scrollTop = 0;
    modal.querySelector(".gm").focus();
  }
  function closeGame() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("gm-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  if (modal) {
    $("gm-close").addEventListener("click", closeGame);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeGame(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeGame(); });
  }
  S.openGame = openGame;

  // ---------------------------------------------------------------- Game Explorer
  var GENRES = [
    { key: "Action", img: "action" }, { key: "Adventure", img: "adventure" }, { key: "Indie", img: "indie" },
    { key: "RPG", img: "rpg" }, { key: "FPS", img: "fps", tag: true }, { key: "Simulation", img: "simulation" },
    { key: "Casual", img: "casual" }, { key: "Multiplayer", img: "multiplayer", multi: true }
  ];
  function inGenre(g, gen) {
    var d = details[g.app_id] || {};
    if (gen.multi) return !!d.multi;
    if (gen.tag) return (d.tags || []).indexOf(gen.key) >= 0;
    return (g.genres || []).indexOf(gen.key) >= 0;
  }
  function renderGenres() {
    var box = $("gx-genres");
    box.textContent = "";
    GENRES.forEach(function (gen) {
      var b = h("button", "gx-genre");
      b.type = "button";
      b.setAttribute("role", "listitem");
      b.setAttribute("aria-pressed", state.genre === gen.key ? "true" : "false");
      var fr = h("span", "gx-genre-img");
      var img = new Image(); img.alt = ""; img.src = "assets/img/genres/" + gen.img + ".jpg";
      fr.appendChild(img);
      b.appendChild(fr);
      b.appendChild(h("span", "gx-genre-name", gen.key));
      b.addEventListener("click", function () {
        state.genre = state.genre === gen.key ? null : gen.key;
        state.shown = PAGE;
        renderGenres(); renderGrid();
      });
      box.appendChild(b);
    });
  }
  var SORTS = {
    players: function (a, b) { return (b.steam_ccu_now || 0) - (a.steam_ccu_now || 0); },
    revenue: K.byRevenue,
    rating: function (a, b) { return (b.pct_positive_rated || 0) - (a.pct_positive_rated || 0) || (b.total_reviews || 0) - (a.total_reviews || 0); },
    discount: function (a, b) { return (b.us_discount || 0) - (a.us_discount || 0) || SORTS.players(a, b); },
    newest: function (a, b) { return String((details[b.app_id] || {}).released || "").localeCompare(String((details[a.app_id] || {}).released || "")); },
    price: function (a, b) { return (a.is_paid ? priceNow(a) : 0) - (b.is_paid ? priceNow(b) : 0) || SORTS.players(a, b); }
  };
  function card(g) {
    var c = h("article", "gx-card");
    c.tabIndex = 0;
    c.setAttribute("aria-label", g.name);
    c.appendChild(cover(g));
    var info = h("div", "gx-info");
    info.appendChild(h("h4", "", g.name));
    var line = h("p", "gx-line");
    if (!g.is_paid) line.appendChild(h("span", "", "Free"));
    else if (g.us_discount > 0) {
      line.appendChild(h("span", "badge sale", "−" + g.us_discount + "%"));
      line.appendChild(h("span", "", " " + F.money(g.us_final, "us")));
    } else line.appendChild(h("span", "", F.money(priceNow(g), "us")));
    line.appendChild(h("span", "gx-players", F.compact(g.steam_ccu_now || 0, 0) + " playing"));
    info.appendChild(line);
    c.appendChild(info);
    c.appendChild(starButton(g));
    c.addEventListener("click", function () { openGame(g.app_id); });
    c.addEventListener("keydown", function (e) { if (e.key === "Enter") openGame(g.app_id); });
    return c;
  }
  function renderGrid() {
    var q = state.q.toLowerCase();
    var gen = GENRES.filter(function (x) { return x.key === state.genre; })[0];
    var list = games.filter(function (g) {
      if (gen && !inGenre(g, gen)) return false;
      if (q && (g.name + " " + (g.developer || "") + " " + (g.publisher || "")).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(SORTS[state.sort]);
    var sortLabel = $("gx-sort").selectedOptions[0].textContent.toLowerCase();
    $("gx-title").textContent = (q ? "Results for “" + state.q + "”" : gen ? gen.key + " games" : "All games") +
      " · " + F.int(list.length) + " · by " + sortLabel;
    var grid = $("gx-grid");
    grid.textContent = "";
    list.slice(0, state.shown).forEach(function (g) { grid.appendChild(card(g)); });
    if (!list.length) grid.appendChild(h("p", "note", "No games found."));
    var more = $("gx-more");
    more.hidden = list.length <= state.shown;
    more.textContent = "Show more (" + F.int(list.length - state.shown) + " left)";
  }

  // ---------------------------------------------------------------- My games
  function renderFavorites() {
    var ids = favs.list(), list = ids.map(function (id) { return byId[id]; });
    var stats = { now: 0, soon: 0, later: 0, free: 0 };
    list.forEach(function (g) { stats[saleStatus(g).kind]++; });
    var tiles = $("fav-tiles");
    tiles.textContent = "";
    var s = nextSale();
    tiles.appendChild(stat("Saved games", F.int(list.length)));
    tiles.appendChild(stat("On sale now", F.int(stats.now)));
    tiles.appendChild(stat("Next Steam sale", s ? s.name.replace("Steam ", "") : "None announced",
      s ? (new Date(s.start) <= Date.now() ? "On now" : "Starts in " + dayDiff(s.start) + " days · " + dateText(s.start.slice(0, 10))) : ""));
    var box = $("fav-list");
    box.textContent = "";
    if (!list.length) {
      var empty = h("div", "fav-empty");
      empty.appendChild(h("p", "", "No saved games yet. Tap the star on any game to get sale alerts."));
      var go = h("a", "btn-small", "Open the Game Explorer"); go.href = "#dash-games";
      empty.appendChild(go);
      box.appendChild(empty);
      return;
    }
    var order = { now: 0, soon: 1, later: 2, free: 3 };
    list.sort(function (a, b) { return order[saleStatus(a).kind] - order[saleStatus(b).kind] || SORTS.players(a, b); });
    list.forEach(function (g) {
      var st = saleStatus(g);
      var row = h("div", "fav-row " + st.kind);
      row.tabIndex = 0;
      row.appendChild(cover(g, "fav-cover"));
      var mid = h("div", "fav-mid");
      mid.appendChild(h("h4", "", g.name));
      mid.appendChild(h("p", "fav-status", st.text));
      row.appendChild(mid);
      row.appendChild(h("span", "fav-tag " + st.kind, { now: "On sale now", soon: "Soon", later: "Later", free: "Free" }[st.kind]));
      row.appendChild(starButton(g));
      row.addEventListener("click", function () { openGame(g.app_id); });
      row.addEventListener("keydown", function (e) { if (e.key === "Enter") openGame(g.app_id); });
      box.appendChild(row);
    });
  }
  function paintNotifyButton() {
    var b = $("fav-notify"), note = $("fav-notify-note");
    if (!b) return;
    if (!canNotify()) { b.hidden = true; note.textContent = "Alerts show on this page when you visit."; return; }
    var p = Notification.permission;
    b.hidden = p !== "default";
    note.textContent = p === "granted" ? "Sale alerts are on for this browser." :
      p === "denied" ? "Browser alerts are blocked; alerts show on this page instead." : "";
  }
  if ($("fav-notify")) $("fav-notify").addEventListener("click", function () {
    try {
      var r = Notification.requestPermission(function () { paintNotifyButton(); });
      if (r && r.then) r.then(paintNotifyButton, paintNotifyButton);
    } catch (e) { paintNotifyButton(); }
  });
  function paintNavCount() {
    var el = document.querySelector(".nav-fav-count");
    if (!el) return;
    var n = favs.list().filter(function (id) { return byId[id].us_discount > 0; }).length;
    el.textContent = n;
    el.hidden = !n;
  }

  // ---------------------------------------------------------------- start
  var dq = $("gx-q");
  if (dq) {
    var timer = null;
    dq.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { state.q = dq.value.trim(); state.shown = PAGE; renderGrid(); }, 150);
    });
    $("gx-search").addEventListener("submit", function (e) { e.preventDefault(); state.q = dq.value.trim(); renderGrid(); });
    $("gx-clear").addEventListener("click", function () { dq.value = ""; state.q = ""; state.genre = null; renderGenres(); renderGrid(); dq.focus(); });
    $("gx-sort").addEventListener("change", function () { state.sort = this.value; state.shown = PAGE; renderGrid(); });
    $("gx-more").addEventListener("click", function () { state.shown += PAGE; renderGrid(); });
  }
  S.gameSearch = function (q) {
    if (dq) { dq.value = q; state.q = q; state.genre = null; state.shown = PAGE; if (games.length) { renderGenres(); renderGrid(); } }
    location.hash = "#dash-games";
  };

  var detailsReady = fetch("data/details.json").then(function (r) { return r.ok ? r.json() : {}; })
    .catch(function () { return {}; });
  Promise.all([S.loadGames(), detailsReady]).then(function (res) {
    var data = res[0];
    details = res[1] || {};
    games = data.games;
    games.forEach(function (g) { byId[g.app_id] = g; });
    K.paid(games).slice().sort(K.byRevenue).forEach(function (g, i) { revRank[g.app_id] = i + 1; });
    S.setSourceBadge($("gx-source"), data);
    S.setSourceBadge($("fav-source"), data);
    if ($("gx-grid")) { renderGenres(); renderGrid(); }
    renderFavorites(); paintNotifyButton(); paintNavCount();
    favs.onChange(function () { renderFavorites(); paintNavCount(); });
    alertFavorites();
  }).catch(function (err) { console.error(err); });
})();

// Copy buttons in the contact section
document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("button.copy[data-copy]");
  if (!b) return;
  var done = function (ok) { var t = b.textContent; b.textContent = ok ? "Copied" : "Press Ctrl+C"; setTimeout(function () { b.textContent = "Copy"; }, 1500); };
  try { navigator.clipboard.writeText(b.dataset.copy).then(function () { done(true); }, function () { done(false); }); }
  catch (err) { done(false); }
});
