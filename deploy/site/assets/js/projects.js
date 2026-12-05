// Picture slideshows on the Other Projects page: arrows, dots, keyboard and swipe.
(function () {
  document.querySelectorAll('.slideshow').forEach(function (show) {
    var slides = Array.prototype.slice.call(show.querySelectorAll('.slide'));
    var cap = show.querySelector('.cap');
    var dots = show.querySelector('.dots');
    var full = show.querySelector('.full');
    var frame = show.querySelector('.frame');
    var i = 0;

    slides.forEach(function (_, n) {
      var d = document.createElement('span');
      d.className = 'dot';
      dots.appendChild(d);
    });

    function go(n) {
      i = (n + slides.length) % slides.length;
      slides.forEach(function (s, k) {
        s.classList.toggle('is-active', k === i);
        s.setAttribute('aria-hidden', String(k !== i));
      });
      Array.prototype.forEach.call(dots.children, function (d, k) { d.classList.toggle('on', k === i); });
      cap.textContent = (i + 1) + ' / ' + slides.length + '  ' + slides[i].getAttribute('data-caption');
      full.href = slides[i].querySelector('img').getAttribute('src');
    }

    show.querySelector('.prev').addEventListener('click', function () { go(i - 1); });
    show.querySelector('.next').addEventListener('click', function () { go(i + 1); });
    show.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { go(i - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { go(i + 1); e.preventDefault(); }
    });

    // swipe on touch screens
    var x0 = null;
    frame.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') x0 = e.clientX; });
    frame.addEventListener('pointerup', function (e) {
      if (x0 === null) return;
      var dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1));
    });
    frame.addEventListener('pointercancel', function () { x0 = null; });

    go(0);
  });
})();
