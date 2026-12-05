// Site navigation: mobile menu, dropdowns, scroll reveal and section highlighting.
// Mobile menu toggle
(function () {
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (!toggle || !nav) return;

  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('open', open);
  }

  toggle.addEventListener('click', function () {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });
  nav.addEventListener('click', function (e) {
    if (e.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') setOpen(false);
  });
})();

// Scroll reveal + highlight the nav link for the section in view
(function () {
  document.documentElement.classList.add('js');
  if (!('IntersectionObserver' in window)) {
    document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
    return;
  }

  var reveal = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('in'); reveal.unobserve(e.target); }
    });
  }, { threshold: 0.15 });
  document.querySelectorAll('.reveal').forEach(function (el) { reveal.observe(el); });

  var links = document.querySelectorAll('.dropdown a');
  var spy = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      links.forEach(function (a) {
        if (a.getAttribute('href') === '#' + e.target.id) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      });
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  document.querySelectorAll('main .section').forEach(function (s) { spy.observe(s); });
})();

// Dropdowns: open on hover (desktop), click or tap, or keyboard focus
(function () {
  var items = Array.prototype.slice.call(document.querySelectorAll('.has-dropdown'));
  if (!items.length) return;

  function setOpen(item, open) {
    item.classList.toggle('open', open);
    var t = item.querySelector('.nav-trigger');
    if (t) t.setAttribute('aria-expanded', String(open));
  }
  function closeAll(except) {
    items.forEach(function (i) { if (i !== except) setOpen(i, false); });
  }

  items.forEach(function (item) {
    var trigger = item.querySelector('.nav-trigger');
    trigger.addEventListener('click', function () {
      var open = !item.classList.contains('open');
      closeAll(item);
      setOpen(item, open);
    });
    item.addEventListener('mouseleave', function () { setOpen(item, false); });
    item.addEventListener('click', function (e) {
      if (e.target.closest('.dropdown a')) { setOpen(item, false); trigger.blur(); }
    });
  });

  document.addEventListener('click', function (e) {
    if (!e.target.closest('.has-dropdown')) closeAll();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeAll();
  });
})();

// Pages: the company home page and the SteamScope dashboard are separate views of this file.
// #dashboard and #dash-* show one dashboard at a time; every other hash shows the home page.
(function () {
  var home = document.getElementById('view-home');
  var dash = document.getElementById('view-dash');
  if (!home || !dash) return;
  var sections = Array.prototype.slice.call(dash.querySelectorAll('.dash-main > section'));
  var tabs = Array.prototype.slice.call(dash.querySelectorAll('.side-nav a'));
  var homeTrigger = document.querySelector('[aria-controls="dd-home"]');
  var dashTrigger = document.querySelector('[aria-controls="dd-dashboard"]');
  // extra pages (About SteamScope, Other Projects): shown when the hash is the id of one of their sections
  var pages = [['view-about', 'dd-steamscope', 'About SteamScope · McReg Analytics'],
               ['view-projects', 'dd-projects', 'Other Projects · McReg Analytics']].map(function (p) {
    var el = document.getElementById(p[0]);
    return el && { el: el, trigger: document.querySelector('[aria-controls="' + p[1] + '"]'), title: p[2],
      ids: Array.prototype.map.call(el.querySelectorAll('section'), function (s) { return s.id; }) };
  }).filter(Boolean);
  function pageFor(id) {
    for (var i = 0; i < pages.length; i++) if (pages[i].ids.indexOf(id) > -1) return pages[i];
    return null;
  }

  function isDash(id) {
    return sections.some(function (s) { return s.id === id; });
  }

  function route() {
    var id = decodeURIComponent(location.hash.slice(1));
    var page = pageFor(id);
    pages.forEach(function (p) {
      p.el.hidden = p !== page;
      if (p.trigger) p.trigger.classList.toggle('is-current', p === page);
    });
    if (page) {
      home.hidden = true;
      dash.hidden = true;
      if (homeTrigger) homeTrigger.classList.remove('is-current');
      if (dashTrigger) dashTrigger.classList.remove('is-current');
      document.title = page.title;
      document.getElementById(id).scrollIntoView();
      return;
    }
    if (isDash(id)) {
      home.hidden = true;
      dash.hidden = false;
      sections.forEach(function (s) { s.hidden = s.id !== id; });
      tabs.forEach(function (a) {
        if (a.getAttribute('href') === '#' + id) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      });
      if (homeTrigger) homeTrigger.classList.remove('is-current');
      if (dashTrigger) dashTrigger.classList.add('is-current');
      document.title = 'SteamScope dashboard · McReg Analytics';
      window.scrollTo(0, 0);
      if (window.matchMedia('(max-width: 900px)').matches) setSide(false);
      document.dispatchEvent(new CustomEvent('steamscope:view', { detail: id }));
    } else {
      var wasHidden = home.hidden;
      dash.hidden = true;
      home.hidden = false;
      if (homeTrigger) homeTrigger.classList.add('is-current');
      if (dashTrigger) dashTrigger.classList.remove('is-current');
      document.title = 'McReg Analytics Inc.';
      var target = id && document.getElementById(id);
      if (target) target.scrollIntoView();
      else if (wasHidden) window.scrollTo(0, 0);
    }
  }

  // Sidebar: expand / collapse, remembered in this browser
  var layout = dash.querySelector('.dash-layout');
  var toggle = document.getElementById('side-toggle');
  var narrow = window.matchMedia('(max-width: 900px)');
  function setSide(open, remember) {
    layout.classList.toggle('side-collapsed', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('.side-hint').textContent = open ? 'Hide' : 'Show';
    if (remember && !narrow.matches) { try { localStorage.setItem('ss-side', open ? 'open' : 'closed'); } catch (e) {} }
  }
  var saved = null;
  try { saved = localStorage.getItem('ss-side'); } catch (e) {}
  setSide(narrow.matches ? false : saved !== 'closed');
  toggle.addEventListener('click', function () { setSide(layout.classList.contains('side-collapsed'), true); });
  narrow.addEventListener('change', function (e) { setSide(!e.matches && saved !== 'closed'); });

  window.addEventListener('hashchange', route);
  // the browser jumps to the #anchor after load; put dashboard pages back at the top
  window.addEventListener('load', function () { if (!dash.hidden) setTimeout(function () { window.scrollTo(0, 0); }, 0); });
  route();
})();
