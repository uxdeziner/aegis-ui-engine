/* AegisUI landing page: the demos
 * 1. Try it: runs the real engine (js/color.js, js/tokens.js) on one brand
 *    colour and repaints every preview on the page with the result.
 * 2. Tour: clips recorded in the real app. They start when scrolled into view,
 *    never when the visitor prefers reduced motion or has pressed pause.
 * 3. One-click fix, accessibility views and the savings estimate.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  var press = function (list, on) { list.forEach(function (b) { b.setAttribute('aria-pressed', String(b === on)); }); };

  /* ---------------- 1. Try it ---------------- */
  var A = window.Aegis || {};
  var hexInput = $('brandHex');
  var picker = $('brandPicker');
  var help = $('brandHexHelp');
  var presets = all('.lp-preset');
  var ROLES = ['bg', 'text', 'border', 'border-strong', 'primary', 'on-primary', 'primary-subtle', 'primary-subtle-text'];
  // The lines of variables.css shown on the page.
  var CSS_LINES = ['primary-50', 'primary-400', 'primary-600', 'primary-950', 'color-primary', 'color-primary-hover', 'color-on-primary', 'font-size-lg', 'space-4', 'radius-md'];

  function lines(el, list) {
    el.textContent = '';
    list.forEach(function (t) { var s = document.createElement('span'); s.textContent = t; el.appendChild(s); });
  }

  function render(hex, name) {
    var state = JSON.parse(JSON.stringify(A.tokens.DEFAULT_STATE));
    state.color.primary = hex;
    var tk = A.tokens.build(state);

    all('[data-ramp]').forEach(function (el) {
      var scale = tk.scales[el.getAttribute('data-ramp')];
      el.textContent = '';
      A.color.STOPS.forEach(function (stop) {
        var s = document.createElement('span');
        s.style.background = scale[stop];
        el.appendChild(s);
      });
    });

    [['light', 'miniLight', 300], ['dark', 'miniDark', 800]].forEach(function (m) {
      var el = $(m[1]), S = tk.semantic[m[0]];
      ROLES.forEach(function (r) { if (S[r]) el.style.setProperty('--t-' + r, S[r].hex); });
      el.style.setProperty('--t-bar', tk.scales.primary[m[2]]);
    });

    var root = document.documentElement.style;
    root.setProperty('--pick', hex);
    root.setProperty('--pick-fill', tk.semantic.light.primary.hex);
    root.setProperty('--pick-on', tk.semantic.light['on-primary'].hex);

    var pass = tk.audit.filter(function (r) { return r.pass; }).length;
    var ok = pass === tk.audit.length;
    $('checksNum').textContent = pass + ' of ' + tk.audit.length;
    $('checksLabel').textContent = ok ? 'contrast checks pass, light and dark' : 'contrast checks pass. The Studio shows which pairs need work.';
    $('checks').classList.toggle('is-warn', !ok);

    $('cssName').textContent = name || hex;
    $('stepHex').textContent = hex;
    var css = A.tokens.toCSS(tk).split('\n').map(function (l) { return l.trim(); });
    lines($('cssLines'), CSS_LINES.map(function (k) {
      return css.filter(function (l) { return l.indexOf('--ae-' + k + ':') === 0; })[0];
    }).filter(Boolean).map(function (l) { return l.replace(/ \/\*.*/, ''); }));
  }

  function apply(value, from) {
    var hex = A.color.isHex(value) ? A.color.normalizeHex(value) : null;
    if (!hex) {
      hexInput.setAttribute('aria-invalid', 'true');
      help.textContent = 'That isn’t a hex colour. Try something like #1d63d8.';
      return;
    }
    hexInput.removeAttribute('aria-invalid');
    help.textContent = '';
    if (from !== 'text') hexInput.value = hex;
    if (from !== 'picker') picker.value = hex;
    var match = presets.filter(function (b) { return b.getAttribute('data-hex') === hex; })[0];
    press(presets, match);
    render(hex, match && match.getAttribute('data-name'));
  }

  if (A.tokens && A.color) {
    var typed = function () { var v = hexInput.value.trim(); return v && v[0] !== '#' ? '#' + v : v; };
    hexInput.addEventListener('input', function () { if (/^#[0-9a-f]{6}$/i.test(typed())) apply(typed(), 'text'); });
    hexInput.addEventListener('change', function () { apply(typed()); });
    picker.addEventListener('input', function () { apply(picker.value, 'picker'); });
    presets.forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-hex')); }); });
    apply(hexInput.value);
  } else {
    $('try').hidden = true; // the engine did not load, so there is nothing true to show
  }

  /* ---------------- 2. Tour ---------------- */
  var video = $('tourVideo');
  var clips = all('[data-clip]');
  var still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var inView = false, paused = still, ours = false;

  function play() { var p = video.play(); if (p && p.catch) p.catch(function () {}); }
  function clip(btn) {
    var k = btn.getAttribute('data-clip');
    press(clips, btn);
    $('tourNote').textContent = btn.getAttribute('data-note');
    video.poster = 'media/tour/' + k + '.jpg';
    video.src = 'media/tour/' + k + '.mp4';
    if (!paused) play();
  }
  clips.forEach(function (b) { b.addEventListener('click', function () { paused = still; clip(b); }); });
  video.addEventListener('ended', function () {
    if (paused) return;
    var i = clips.findIndex(function (b) { return b.getAttribute('aria-pressed') === 'true'; });
    clip(clips[(i + 1) % clips.length]);
  });
  // A pause we did not make is the visitor's: respect it until they press play or pick a clip.
  video.addEventListener('pause', function () { if (!ours && !video.ended) paused = true; ours = false; });
  video.addEventListener('play', function () { if (!still) paused = false; });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) {
      inView = es[es.length - 1].isIntersecting;
      if (inView && !paused) play();
      else if (!inView && !video.paused) { ours = true; video.pause(); }
    }, { threshold: 0.4 }).observe(video);
  }

  /* ---------------- 3. Fix, views, savings ---------------- */
  var fixer = $('fixer');
  $('fixBtn').addEventListener('click', function () {
    var fixed = fixer.classList.toggle('is-fixed');
    $('fixScore').textContent = fixed ? '99' : '67';
    $('fixFound').textContent = fixed ? 'out of 100, 1 problem left' : 'out of 100, 27 problems found';
    this.textContent = fixed ? 'Show the original' : 'Fix in one click';
    all('#fixer [data-when]').forEach(function (el) { el.hidden = (el.getAttribute('data-when') === 'after') !== fixed; });
  });

  var views = all('button[data-view]');
  views.forEach(function (b) {
    b.addEventListener('click', function () {
      var v = b.getAttribute('data-view');
      press(views, b);
      $('seeDemo').setAttribute('data-view', v);
      $('seeDemo').dir = v === 'rtl' ? 'rtl' : 'ltr';
      $('seeNote').textContent = b.getAttribute('data-note');
    });
  });

  var WEEKS = 46, HOURS = 8;
  var fields = ['people', 'screens', 'mins', 'rate', 'cut'];
  var show = { mins: function (v) { return v + ' min'; }, rate: function (v) { return '$' + v; }, cut: function (v) { return v + '%'; } };
  var teams = all('[data-people]');
  var num = function (x) { return Math.round(x).toLocaleString('en-US'); };
  var say;
  function calc(quiet) {
    var v = {};
    fields.forEach(function (k) {
      var el = $('calc-' + k);
      v[k] = Number(el.value);
      el.style.setProperty('--fill', (v[k] - el.min) / (el.max - el.min) * 100 + '%');
      $('calc-' + k + '-out').textContent = show[k] ? show[k](v[k]) : v[k];
      if (show[k]) el.setAttribute('aria-valuetext', show[k](v[k]));
    });
    press(teams, teams.filter(function (b) { return Number(b.getAttribute('data-people')) === v.people; })[0]);
    var now = v.people * v.screens * WEEKS * v.mins / 60;
    var back = now * v.cut / 100;
    $('hoursNow').textContent = num(now);
    $('costNow').textContent = '$' + num(now * v.rate);
    $('hoursBack').textContent = num(back);
    $('daysBack').textContent = num(back / HOURS);
    $('moneyBack').textContent = '$' + num(back * v.rate);
    clearTimeout(say);
    if (!quiet) say = setTimeout(function () { $('calcSay').textContent = 'You could get back ' + num(back) + ' hours a year, worth about $' + num(back * v.rate) + '.'; }, 600);
  }
  fields.forEach(function (k) { $('calc-' + k).addEventListener('input', function () { calc(); }); });
  teams.forEach(function (b) { b.addEventListener('click', function () { $('calc-people').value = b.getAttribute('data-people'); calc(); }); });
  calc(true);
})();
