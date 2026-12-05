/* Small chart helpers shared by the dashboards (no library needed).
 *
 *   SSCharts.hbar(container, rows, opts)
 *     rows: [{ label, value, display, tip: [[name, value], ...], onClick }]
 *     opts: { title, valueLabel }   -- title is used for the data-table caption
 *   SSCharts.tip.show(event, title, rows) / SSCharts.tip.hide()
 */
(function () {
  var tipEl = null;
  function ensureTip() {
    if (tipEl) return tipEl;
    tipEl = document.createElement("div");
    tipEl.className = "viz-tip";
    tipEl.setAttribute("role", "tooltip");
    document.body.appendChild(tipEl);
    return tipEl;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  var tip = {
    show: function (evt, title, rows) {
      var t = ensureTip();
      t.textContent = "";
      t.appendChild(el("b", "", title));
      (rows || []).forEach(function (r) {
        var row = el("div", "row");
        row.appendChild(el("span", "", r[0]));
        row.appendChild(el("span", "", r[1]));
        t.appendChild(row);
      });
      t.classList.add("show");
      tip.move(evt);
    },
    move: function (evt) {
      if (!tipEl) return;
      var x, y;
      if (evt && evt.clientX !== undefined && evt.type.indexOf("mouse") === 0) {
        x = evt.clientX + 16; y = evt.clientY + 16;
      } else if (evt && evt.currentTarget && evt.currentTarget.getBoundingClientRect) {
        var r = evt.currentTarget.getBoundingClientRect();
        x = r.left + r.width * 0.5; y = r.bottom + 6;
      } else return;
      var w = tipEl.offsetWidth, h = tipEl.offsetHeight;
      if (x + w > window.innerWidth - 8) x = Math.max(8, x - w - 32);
      if (y + h > window.innerHeight - 8) y = Math.max(8, y - h - 32);
      tipEl.style.left = x + "px";
      tipEl.style.top = y + "px";
    },
    hide: function () { if (tipEl) tipEl.classList.remove("show"); }
  };

  function dataTable(rows, opts) {
    var d = el("details", "data-view");
    d.appendChild(el("summary", "", "View as table"));
    var table = el("table");
    if (opts.title) table.appendChild(el("caption", "sr-only", opts.title));
    var head = el("tr");
    head.appendChild(el("th", "", opts.labelHeader || "Item"));
    head.appendChild(el("th", "num", opts.valueLabel || "Value"));
    var extra = (rows[0] && rows[0].tip) ? rows[0].tip.map(function (t) { return t[0]; }) : [];
    extra.forEach(function (h) { head.appendChild(el("th", "num", h)); });
    var thead = el("thead"); thead.appendChild(head); table.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", "", r.label));
      tr.appendChild(el("td", "num", r.display));
      (r.tip || []).forEach(function (t) { tr.appendChild(el("td", "num", t[1])); });
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    d.appendChild(table);
    return d;
  }

  function hbar(container, rows, opts) {
    opts = opts || {};
    container.textContent = "";
    if (!rows.length) {
      container.appendChild(el("p", "note", "No data for this selection."));
      return;
    }
    var max = Math.max.apply(null, rows.map(function (r) { return r.value || 0; })) || 1;
    var list = el("ul", "hbar");
    if (opts.title) list.setAttribute("aria-label", opts.title);
    rows.forEach(function (r) {
      var li = el("li");
      li.tabIndex = 0;
      li.setAttribute("aria-label", r.label + ": " + r.display);
      li.appendChild(el("span", "lbl", r.label));
      var track = el("span", "track");
      var bar = el("span", "bar");
      bar.style.width = "0%";
      track.appendChild(bar);
      li.appendChild(track);
      li.appendChild(el("span", "val", r.display));
      function show(e) { tip.show(e, r.label, [[opts.valueLabel || "Value", r.display]].concat(r.tip || [])); }
      li.addEventListener("mouseenter", show);
      li.addEventListener("mousemove", tip.move);
      li.addEventListener("mouseleave", tip.hide);
      li.addEventListener("focus", show);
      li.addEventListener("blur", tip.hide);
      if (r.onClick) {
        li.style.cursor = "pointer";
        li.addEventListener("click", r.onClick);
        li.addEventListener("keydown", function (e) { if (e.key === "Enter") r.onClick(e); });
      }
      list.appendChild(li);
      requestAnimationFrame(function () {
        bar.style.width = Math.max(0.4, (r.value || 0) / max * 100) + "%";
      });
    });
    container.appendChild(list);
    container.appendChild(dataTable(rows, opts));
  }

  // Vertical columns, for values over time (e.g. release year). rows as for hbar.
  function vbar(container, rows, opts) {
    opts = opts || {};
    container.textContent = "";
    if (!rows.length) { container.appendChild(el("p", "note", "No data for this selection.")); return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.value || 0; })) || 1;
    var wrap = el("div", "vbar");
    if (opts.title) wrap.setAttribute("aria-label", opts.title);
    var every = Math.ceil(rows.length / 14);
    rows.forEach(function (r, i) {
      var col = el("div", "col");
      col.tabIndex = 0;
      col.setAttribute("aria-label", r.label + ": " + r.display);
      var bar = el("span", "bar");
      bar.style.height = "0%";
      col.appendChild(bar);
      col.appendChild(el("span", "x", i % every === 0 ? r.label : ""));
      function show(e) { tip.show(e, r.label, [[opts.valueLabel || "Value", r.display]].concat(r.tip || [])); }
      col.addEventListener("mouseenter", show);
      col.addEventListener("mousemove", tip.move);
      col.addEventListener("mouseleave", tip.hide);
      col.addEventListener("focus", show);
      col.addEventListener("blur", tip.hide);
      wrap.appendChild(col);
      requestAnimationFrame(function () { bar.style.height = Math.max(0.5, (r.value || 0) / max * 100) + "%"; });
    });
    container.appendChild(wrap);
    container.appendChild(dataTable(rows, opts));
  }

  window.SSCharts = { hbar: hbar, vbar: vbar, tip: tip, el: el };
})();
