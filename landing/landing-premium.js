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
  /* 3. Real generated files, previewed in tabs (first lines only; full files need an account). */
  var A = window.Aegis || {};
  var peek = document.getElementById('peek');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.pm-tab'));
  var hexInput = document.getElementById('brandHex');
  var scaleList = document.getElementById('scaleList');
  var current = 'claude';
  var LINES = 14;
  function build() {
    if (!A.tokens || !A.color || !hexInput) return null;
    var hex = A.color.isHex(hexInput.value) ? A.color.normalizeHex(hexInput.value) : null;
    if (!hex) return null;
    var state = JSON.parse(JSON.stringify(A.tokens.DEFAULT_STATE));
    state.color.primary = hex;
    return A.tokens.build(state);
  }
  function out(kind, tk) {
    var C = A.compiler || {}, T = A.tokens;
    if (kind === 'cursor' && C.cursorRules) return C.cursorRules(tk);
    if (kind === 'agents' && C.agentsMd) return C.agentsMd(tk);
    if (kind === 'css' && T.toCSS) return T.toCSS(tk);
    if (kind === 'json' && T.toDTCG) return JSON.stringify(T.toDTCG(tk), null, 2);
    return C.claudeMd ? C.claudeMd(tk) : '';
  }
  function show() {
    if (!peek || current === 'claude') return; // landing.js already writes CLAUDE.md
    var tk = build();
    if (!tk) return;
    try { peek.textContent = out(current, tk).split('\n').slice(0, LINES).join('\n'); } catch (e) {}
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () {
      current = t.getAttribute('data-out');
      tabs.forEach(function (o) { var on = o === t; o.setAttribute('aria-selected', on ? 'true' : 'false'); o.tabIndex = on ? 0 : -1; });
      if (current === 'claude') { var tk = build(); if (tk) peek.textContent = out('claude', tk).split('\n').slice(0, LINES).join('\n'); }
      else show();
    });
    t.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      var n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click();
    });
    if (i) t.tabIndex = -1;
  });
  if (scaleList && 'MutationObserver' in window) new MutationObserver(show).observe(scaleList, { childList: true });

  /* 4. "Get free access" buttons take visitors to the early-access form (sign-in emails only reach invited addresses for now). */
  Array.prototype.forEach.call(document.querySelectorAll('.pm-join'), function (b) {
    b.addEventListener('click', function () {
      var f = document.getElementById('suEmail');
      var sec = document.getElementById('access');
      if (sec) sec.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      if (f) setTimeout(function () { f.focus({ preventScroll: true }); }, reduce ? 0 : 450);
    });
  });
})();
