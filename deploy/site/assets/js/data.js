/* SteamScope data layer, shared by every dashboard.
 *
 *   SteamScope.loadGames()   -> Promise<{refreshed_at, refresh_running, games[], stores[]}>
 *       Live data from api.py (/api/games), which refreshes it from Steam and SteamSpy.
 *       If api.py is not running, the dashboards show a notice saying how to start it.
 *   SteamScope.api(path)     -> Promise<json>   raw call to api.py
 *   SteamScope.kpi.*         -> the KPI definitions the paper uses (one place only)
 *   SteamScope.fmt.*         -> number formatting
 *
 * To add a dashboard: write assets/js/dash-<name>.js, call SteamScope.loadGames()
 * and render into your own section. See README.md.
 */
(function () {
  // Change this when api.py is hosted somewhere else.
  var API_BASE = (window.STEAMSCOPE_API_BASE || "http://127.0.0.1:8000").replace(/\/$/, "");

  // Two ways to get the data:
  //   live   - from api.py (your own computer: localhost, 127.0.0.1 or a file opened from disk)
  //   static - from the JSON files in data/, written every few hours by tools/export_snapshot.py
  //            (the published website). Add ?static to the address to try it on your computer.
  // To force one, set window.STEAMSCOPE_MODE = "live" or "static" before this script.
  var LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === "file:";
  var STATIC = window.STEAMSCOPE_MODE ? window.STEAMSCOPE_MODE === "static"
    : /[?&]static\b/.test(location.search) || (!window.STEAMSCOPE_API_BASE && !LOCAL);

  function getFile(name) {
    return fetch("data/" + name, { cache: "no-cache" }).then(function (res) {
      if (!res.ok) throw new Error("data/" + name + " returned " + res.status);
      return res.json();
    });
  }
  // Answers the same calls as api.py, from the JSON files.
  function staticApi(path) {
    var u = new URL(path, "http://x"), cc = (u.searchParams.get("cc") || "us").toLowerCase();
    if (u.pathname === "/api/games") return getFile("games.json");
    if (u.pathname === "/api/refresh-status") {
      return getFile("status.json").then(function (s) {
        return { running: false, last_error: null, last_success_at: s.refreshed_at, refresh_hours: s.refresh_hours, data_to: s.data_to };
      });
    }
    if (u.pathname === "/api/steam-specials") return getFile("specials-" + cc + ".json");
    if (u.pathname === "/api/live-prices") {
      var want = (u.searchParams.get("appids") || "").split(",").filter(Boolean);
      return getFile("prices-" + cc + ".json").then(function (all) {
        var prices = {};
        want.forEach(function (id) { if (all.prices[id] !== undefined) prices[id] = all.prices[id]; });
        return { cc: all.cc, fetched_at: all.fetched_at, prices: prices };
      });
    }
    return Promise.reject(new Error("Not available on the published site: " + u.pathname));
  }

  function api(path, timeoutMs) {
    if (STATIC) return staticApi(path);
    var ctrl = "AbortController" in window ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 8000) : null;
    return fetch(API_BASE + path, ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (!res.ok) {
          return res.json().catch(function () { return {}; }).then(function (b) {
            throw new Error(b.detail || ("API returned " + res.status));
          });
        }
        return res.json();
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  var gamesPromise = null;
  function showOffline() {
    var main = document.querySelector(".dash-main");
    if (!main || document.getElementById("api-offline")) return;
    var box = document.createElement("div");
    box.id = "api-offline";
    box.className = "api-offline";
    box.setAttribute("role", "alert");
    box.innerHTML = STATIC
      ? "<strong>The dashboard data could not be loaded.</strong> Please reload the page in a moment."
      : "<strong>The SteamScope API is not running.</strong> All data on these dashboards is live " +
        "and comes from it. Start it with <code>python api.py</code> in the website folder, then reload this page.";
    main.insertBefore(box, main.firstChild);
  }
  function loadGames() {
    if (gamesPromise) return gamesPromise;
    gamesPromise = api("/api/games", 8000).catch(function (err) {
      showOffline();
      throw err;
    }).then(function (data) {
      data.games.forEach(function (g) {
        g.is_paid = Number(g.is_paid) === 1;
        // Trust the two prices over Steam's rounded discount field when they disagree
        if (g.price_usd > 0 && g.us_final != null && g.us_final <= g.price_usd) {
          var d = Math.round((1 - g.us_final / g.price_usd) * 100);
          if (Math.abs(d - (g.us_discount || 0)) > 1) g.us_discount = d;
        }
        g.on_epic = Number(g.on_epic) === 1;
        if (!Array.isArray(g.genres)) g.genres = [];
        g.stores = Array.isArray(g.stores) ? g.stores.map(Number) : [1];
        g.publisher_on_epic = Number(g.publisher_on_epic) === 1;
        g.giveaway_profile = Number(g.giveaway_profile) === 1;
      });
      if (!data.stores) data.stores = [{ store_id: 1, store: "Steam", role: "client", owner: "Valve" }];
      return data;
    });
    return gamesPromise;
  }

  // ------------------------------------------------------------------ KPI definitions
  // Agreed with the team (see the KPI spec doc). Keep the paper and the site in step:
  //   paid      = apps.is_free = 0 AND SteamSpy initial price > 0  (vw_dim_game.is_paid) -> 747 games
  //   price     = app_prices US initial price, falling back to the SteamSpy list price
  //   revenue   = est_revenue_owners_usd = owners midpoint x US price (gross, before Steam's cut)
  //   top 10    = rank by revenue, tie-break on total_reviews (owner brackets tie)
  //   genre medians only for genres with 10 or more games
  var MIN_GENRE_GAMES = 10;

  function median(values) {
    var v = values.filter(function (x) { return x !== null && x !== undefined && !isNaN(x); })
      .sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  function sum(values) {
    return values.reduce(function (a, b) { return a + (b || 0); }, 0);
  }
  function byRevenue(a, b) {
    return (b.est_revenue_owners_usd || 0) - (a.est_revenue_owners_usd || 0) ||
           (b.total_reviews || 0) - (a.total_reviews || 0);
  }
  function paid(games) { return games.filter(function (g) { return g.is_paid; }); }
  function topByRevenue(games, n) { return paid(games).slice().sort(byRevenue).slice(0, n || 10); }
  function topShare(games, n) {
    var p = paid(games);
    var total = sum(p.map(function (g) { return g.est_revenue_owners_usd; }));
    return total ? sum(topByRevenue(games, n).map(function (g) { return g.est_revenue_owners_usd; })) / total : null;
  }
  function genreMedians(games, field, minGames) {
    var groups = {};
    games.forEach(function (g) {
      g.genres.forEach(function (genre) { (groups[genre] = groups[genre] || []).push(g); });
    });
    return Object.keys(groups)
      .filter(function (k) { return groups[k].length >= (minGames || MIN_GENRE_GAMES); })
      .map(function (k) {
        return { genre: k, n: groups[k].length, value: median(groups[k].map(function (g) { return g[field]; })) };
      })
      .sort(function (a, b) { return b.value - a.value; });
  }

  // ------------------------------------------------------------------ formatting
  function compact(n, digits) {
    if (n === null || n === undefined || isNaN(n)) return "N/A";
    var abs = Math.abs(n), d = digits === undefined ? 1 : digits;
    function f(x) { return x.toFixed(d).replace(/\.0+$/, ""); }
    if (abs >= 1e9) return f(n / 1e9) + "B";
    if (abs >= 1e6) return f(n / 1e6) + "M";
    if (abs >= 1e3) return f(n / 1e3) + "K";
    return String(Math.round(n));
  }
  var CURRENCY = { us: "USD", gb: "GBP", de: "EUR", jp: "JPY", br: "BRL", ph: "PHP" };
  var LOCALE = { us: "en-US", gb: "en-GB", de: "de-DE", jp: "ja-JP", br: "pt-BR", ph: "en-PH" };
  function money(n, cc) {
    if (n === null || n === undefined || isNaN(n)) return "N/A";
    cc = cc || "us";
    return new Intl.NumberFormat(LOCALE[cc], { style: "currency", currency: CURRENCY[cc] }).format(n);
  }
  var fmt = {
    compact: compact,
    usd: function (n) { return n === null || n === undefined || isNaN(n) ? "N/A" : "$" + compact(n); },
    money: money,
    pct: function (p, d) { return p === null || p === undefined || isNaN(p) ? "N/A" : (p * 100).toFixed(d || 0) + "%"; },
    int: function (n) { return n === null || n === undefined || isNaN(n) ? "N/A" : Math.round(n).toLocaleString("en-US"); },
    owners: function (g) { return g.owners_min == null ? "N/A" : compact(g.owners_min, 0) + " to " + compact(g.owners_max, 0); },
    text: function (v) { return v === null || v === undefined || v === "" ? "N/A" : String(v); },
    date: function (iso) {
      if (!iso) return "";
      var d = new Date(iso + "T00:00:00");
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    }
  };

  function when(iso) {
    var d = new Date(iso);
    return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function setSourceBadge(el, data) {
    if (!el) return;
    if (STATIC) {
      el.dataset.state = data.refreshed_at ? "live" : "snapshot";
      el.textContent = data.refreshed_at
        ? "Updated " + when(data.refreshed_at) + (data.refresh_hours ? " · refreshed every " + data.refresh_hours + " hours" : "")
        : "Data as of " + (data.data_to || "the last export");
    } else if (data.refreshed_at) {
      el.dataset.state = "live";
      el.textContent = "Live data · updated " + when(data.refreshed_at);
    } else {
      el.dataset.state = "snapshot";
      el.textContent = "First live update running · numbers change when it finishes";
    }
  }

  // ------------------------------------------------------------------ live data status (sidebar)
  // Shows when the data was last refreshed from Steam and SteamSpy, and lets you refresh now.
  function initDataStatus() {
    var box = document.getElementById("data-status");
    if (!box) return;
    var text = box.querySelector(".ds-text"), btn = box.querySelector("button");
    var wasRunning = false;
    if (STATIC) {
      btn.hidden = true;
      api("/api/refresh-status").then(function (st) {
        box.hidden = false;
        box.dataset.state = "live";
        text.textContent = st.last_success_at
          ? "Data updated " + when(st.last_success_at) + (st.refresh_hours ? ". Refreshed every " + st.refresh_hours + " hours." : ".")
          : "Data as of " + (st.data_to || "the last export") + ". Live refresh has not run yet.";
      }).catch(function () { box.hidden = true; });
      return;
    }

    function post(path) {
      return fetch(API_BASE + path, { method: "POST" }).then(function (r) { return r.json(); });
    }
    function show(st) {
      box.hidden = false;
      if (st.running) {
        wasRunning = true;
        box.dataset.state = "running";
        text.textContent = "Updating: " + (st.step || "starting") +
          (st.total ? " (" + st.done + " of " + st.total + ")" : "");
        btn.hidden = true;
        setTimeout(poll, 5000);
        return;
      }
      btn.hidden = false;
      if (wasRunning && !st.last_error) { location.reload(); return; }
      box.dataset.state = st.last_success_at ? "live" : "snapshot";
      text.textContent = st.last_error ? "Last update failed. Showing the previous data."
        : st.last_success_at ? "Live data, updated " + when(st.last_success_at) +
          (st.refresh_hours ? ". Updates every " + st.refresh_hours + " h." : ".")
        : "First live update has not finished yet.";
    }
    function poll() {
      api("/api/refresh-status", 4000).then(show).catch(function () {
        box.hidden = false;
        box.dataset.state = "snapshot";
        text.textContent = "Offline: start api.py for live data.";
        btn.hidden = true;
      });
    }
    btn.addEventListener("click", function () {
      btn.disabled = true;
      post("/api/refresh").then(function () { btn.disabled = false; poll(); })
        .catch(function () { btn.disabled = false; });
    });
    poll();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initDataStatus);
  else initDataStatus();

  window.SteamScope = {
    API_BASE: API_BASE,
    STATIC: STATIC,
    api: api,
    loadGames: loadGames,
    setSourceBadge: setSourceBadge,
    CURRENCY: CURRENCY,
    kpi: {
      MIN_GENRE_GAMES: MIN_GENRE_GAMES,
      median: median, sum: sum, paid: paid, byRevenue: byRevenue,
      topByRevenue: topByRevenue, topShare: topShare, genreMedians: genreMedians
    },
    fmt: fmt,
    storeUrl: function (id) { return "https://store.steampowered.com/app/" + id; }
  };
})();
