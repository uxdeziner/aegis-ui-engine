/*
 * AegisUI first-run tour (Studio).
 *
 * Shows a short guided tour the first time a signed-in member opens the
 * Studio, and again whenever they press "Tour" in the top bar.
 *
 * - Done is remembered per member, in this browser, under
 *   localStorage["aegis-tour:v1:<user id>"] (skip counts as done).
 * - ?tour=1 forces the tour; ?tour=0 suppresses it for that visit.
 * - Keyboard: focus stays in the tour card, Esc skips, Enter/Space on the
 *   buttons. The rest of the page is inert while the tour is open.
 * - No dependencies. Styles in shared/aegis-tour.css use the Studio tokens.
 */
(function () {
  'use strict';

  var VERSION = 'v1';
  var AUTH_KEY = 'aegis-auth';

  function userId() {
    try {
      var s = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
      return (s && s.user && s.user.id) || 'guest';
    } catch (e) { return 'guest'; }
  }
  function doneKey() { return 'aegis-tour:' + VERSION + ':' + userId(); }
  function isDone() { try { return !!localStorage.getItem(doneKey()); } catch (e) { return true; } }
  function markDone(how) { try { localStorage.setItem(doneKey(), JSON.stringify({ how: how, at: new Date().toISOString() })); } catch (e) {} }

  function showPreview() {
    var tab = document.getElementById('tab-preview');
    var panel = document.getElementById('panel-preview');
    if (tab && panel && panel.hidden) tab.click();
  }

  var STEPS = [
    {
      title: 'Welcome to AegisUI',
      body: 'Turn one brand colour into a full design system your AI agents follow. This short tour shows the five places you’ll use most.',
      next: 'Start tour'
    },
    {
      target: '#controls .cfield',
      title: 'Start with your brand colour',
      body: 'Pick a primary colour here, or choose a preset at the top. Every scale and WCAG check updates as you go.'
    },
    {
      target: '#mode-toggle',
      before: showPreview,
      title: 'Preview light and dark',
      body: 'Live Preview shows your tokens on real screens. Flip this switch to check dark mode.'
    },
    {
      target: '#tab-compiler',
      title: 'Write rules for your AI agent',
      body: 'The AI Context Compiler turns your tokens into CLAUDE.md, .cursorrules and AGENTS.md, so Claude Code and Cursor build on your system.'
    },
    {
      target: '#btn-quick-zip',
      title: 'Download what you need',
      body: 'Download opens one short menu: everything as a .zip, or just CSS, Tailwind, tokens, AI rules or Figma variables.'
    },
    {
      target: '.aegis-nav a[href$="auditor/auditor.html"]',
      title: 'Check what your agent built',
      body: 'Paste generated UI into the Auditor to score it and rewrite it onto your tokens. You can replay this tour any time from Tour in the top bar.',
      next: 'Finish'
    }
  ];

  var el = {}, index = 0, open = false, returnFocus = null, inerted = [];

  function build() {
    if (el.root) return;
    var root = document.createElement('div');
    root.className = 'aegis-tour';
    root.setAttribute('data-aegis-tour', '');
    root.innerHTML =
      '<div class="aegis-tour__veil"></div>' +
      '<div class="aegis-tour__spot" aria-hidden="true"></div>' +
      '<div class="aegis-tour__card" role="dialog" aria-modal="true" aria-labelledby="aegis-tour-title" aria-describedby="aegis-tour-body">' +
        '<p class="aegis-tour__count" id="aegis-tour-count"></p>' +
        '<h2 class="aegis-tour__title" id="aegis-tour-title" tabindex="-1"></h2>' +
        '<p class="aegis-tour__body" id="aegis-tour-body"></p>' +
        '<ol class="aegis-tour__dots" aria-hidden="true"></ol>' +
        '<div class="aegis-tour__actions">' +
          '<button type="button" class="btn btn--ghost btn--sm aegis-tour__skip" data-tour="skip">Skip tour</button>' +
          '<button type="button" class="btn btn--ghost btn--sm" data-tour="back">Back</button>' +
          '<button type="button" class="btn btn--accent btn--sm" data-tour="next">Next</button>' +
        '</div>' +
      '</div>';
    el.root = root;
    el.spot = root.querySelector('.aegis-tour__spot');
    el.card = root.querySelector('.aegis-tour__card');
    el.count = root.querySelector('.aegis-tour__count');
    el.title = root.querySelector('.aegis-tour__title');
    el.body = root.querySelector('.aegis-tour__body');
    el.dots = root.querySelector('.aegis-tour__dots');
    el.back = root.querySelector('[data-tour="back"]');
    el.next = root.querySelector('[data-tour="next"]');
    el.skip = root.querySelector('[data-tour="skip"]');
    el.dots.innerHTML = STEPS.map(function () { return '<li></li>'; }).join('');

    el.skip.addEventListener('click', function () { close('skipped'); });
    el.back.addEventListener('click', function () { go(index - 1); });
    el.next.addEventListener('click', function () { index >= STEPS.length - 1 ? close('finished') : go(index + 1); });
    root.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close('skipped'); return; }
    if (e.key !== 'Tab') return;
    var f = Array.prototype.filter.call(el.card.querySelectorAll('button'), function (b) { return !b.hidden; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === el.title)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function targetOf(step) {
    if (!step.target) return null;
    var t = document.querySelector(step.target);
    if (!t) return null;
    var r = t.getBoundingClientRect();
    return (r.width || r.height) ? t : null;
  }

  function place() {
    if (!open) return;
    var step = STEPS[index];
    var t = targetOf(step);
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    var narrow = vw < 640;
    el.card.classList.toggle('aegis-tour__card--sheet', narrow);
    el.card.classList.toggle('aegis-tour__card--center', !t && !narrow);

    if (!t) {
      el.spot.hidden = true;
      el.root.classList.add('aegis-tour--dim');
      el.card.style.left = el.card.style.top = '';
      return;
    }
    el.root.classList.remove('aegis-tour--dim');
    el.spot.hidden = false;
    var r = t.getBoundingClientRect(), pad = 6;
    // Keep the spotlight inside the window (a tall panel can be taller than the screen).
    var top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
    var bottom = Math.min(vh - 4, r.bottom + pad), right = Math.min(vw - 4, r.right + pad);
    el.spot.style.top = top + 'px';
    el.spot.style.left = left + 'px';
    el.spot.style.width = Math.max(0, right - left) + 'px';
    el.spot.style.height = Math.max(0, bottom - top) + 'px';

    if (narrow) { el.card.style.left = el.card.style.top = ''; return; }

    var cw = el.card.offsetWidth, ch = el.card.offsetHeight, gap = 12, m = 12;
    var y;
    if (bottom + gap + ch <= vh - m) y = bottom + gap;            // below
    else if (top - gap - ch >= m) y = top - gap - ch;              // above
    else if (right + gap + cw <= vw - m) {                         // beside, right
      el.card.style.left = (right + gap) + 'px';
      el.card.style.top = Math.min(Math.max(m, top), vh - ch - m) + 'px';
      return;
    } else y = vh - ch - m;
    var x = Math.min(Math.max(m, r.left + r.width / 2 - cw / 2), vw - cw - m);
    el.card.style.left = x + 'px';
    el.card.style.top = Math.max(m, y) + 'px';
  }

  function go(i) {
    if (i < 0 || i >= STEPS.length) return;
    index = i;
    var step = STEPS[i];
    if (step.before) { try { step.before(); } catch (e) {} }
    el.count.textContent = 'Step ' + (i + 1) + ' of ' + STEPS.length;
    el.title.textContent = step.title;
    el.body.textContent = step.body;
    el.back.hidden = i === 0;
    el.next.textContent = step.next || 'Next';
    Array.prototype.forEach.call(el.dots.children, function (d, k) { d.className = k === i ? 'is-on' : ''; });
    var t = targetOf(step);
    if (t && t.scrollIntoView) t.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
    place();
    el.title.focus({ preventScroll: true });
  }

  function setInert(on) {
    if (on) {
      inerted = Array.prototype.filter.call(document.body.children, function (n) {
        return n !== el.root && !n.hasAttribute('inert') && n.tagName !== 'SCRIPT';
      });
      inerted.forEach(function (n) { n.setAttribute('inert', ''); });
    } else {
      inerted.forEach(function (n) { n.removeAttribute('inert'); });
      inerted = [];
    }
  }

  function start() {
    if (open || document.documentElement.getAttribute('data-aegis-gate') === 'leaving') return;
    build();
    returnFocus = document.activeElement;
    document.body.appendChild(el.root);
    open = true;
    setInert(true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    go(0);
  }

  function close(how) {
    if (!open) return;
    open = false;
    markDone(how);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    setInert(false);
    if (el.root.parentNode) el.root.parentNode.removeChild(el.root);
    var back = document.getElementById('btn-tour');
    var to = (returnFocus && document.contains(returnFocus) && returnFocus !== document.body) ? returnFocus : back;
    if (to && to.focus) to.focus();
  }

  function init() {
    var btn = document.getElementById('btn-tour');
    if (btn) btn.addEventListener('click', start);
    var q = new URLSearchParams(location.search).get('tour');
    if (q === '0') return;
    if (q === '1' || !isDone()) {
      // Let the Studio finish its first render so every target is in place.
      // A new member answers "Get started" (shared/aegis-start.js) first.
      var run = function () { requestAnimationFrame(function () { requestAnimationFrame(start); }); };
      if (window.AegisStart && window.AegisStart.pending) window.AegisStart.onDone(run); else run();
    }
  }

  window.AegisTour = { start: start, close: close, isDone: isDone, key: doneKey, steps: STEPS.length };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
