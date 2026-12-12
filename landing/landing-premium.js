/* AegisUI landing · premium motion
   1. The hero's 3D layer stack tilts toward the pointer.
   2. Sections fade up as they scroll into view.
   Both stand down when the visitor prefers reduced motion. */
(function () {
  'use strict';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var stage = document.getElementById('pmStage');
  var stack = document.getElementById('pmStack');
  var hero = document.getElementById('top');
  if (stage && stack && hero && !reduce) {
    var frame = 0;
    hero.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      if (frame) return;
      frame = requestAnimationFrame(function () {
        frame = 0;
        var r = hero.getBoundingClientRect();
        var x = (e.clientX - r.left) / r.width - 0.5;
        var y = (e.clientY - r.top) / r.height - 0.5;
        stack.style.setProperty('--ry', Math.round(x * 36) + 'deg');
        stack.style.setProperty('--rx', Math.round(10 - y * 20) + 'deg');
      });
    });
    hero.addEventListener('pointerleave', function () {
      stack.style.removeProperty('--ry');
      stack.style.removeProperty('--rx');
    });
  }

  if (!reduce && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('pm-js');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    Array.prototype.forEach.call(document.querySelectorAll('.pm-reveal'), function (el) { io.observe(el); });
  }
})();
