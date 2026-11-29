/* AegisUI landing page
 * 1. Theme toggle (shares the "aegis-theme" key with the other AegisUI pages).
 * 2. Studio teaser: runs the real engine (js/color.js, js/tokens.js,
 *    js/compiler.js) on one brand colour and paints two previews with it.
 * 3. Early-access form: validates, then hands off to SIGNUP.submit().
 */
(function () {
  'use strict';

  /* ---------------- 1. Theme ---------------- */
  var root = document.documentElement;
  var toggle = document.getElementById('themeToggle');
  function currentTheme() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function syncToggle() { toggle.setAttribute('aria-pressed', String(currentTheme() === 'dark')); }
  toggle.addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('aegis-theme', next); } catch (e) {}
    syncToggle();
  });
  syncToggle();

  /* ---------------- 2. Studio teaser ---------------- */
  var A = window.Aegis || {};
  var hexInput = document.getElementById('brandHex');
  var picker = document.getElementById('brandPicker');
  var help = document.getElementById('brandHexHelp');
  var scaleList = document.getElementById('scaleList');
  var checks = document.getElementById('checks');
  var checksNum = document.getElementById('checksNum');
  var checksLabel = document.getElementById('checksLabel');
  var engineNote = document.getElementById('engineNote');
  var peek = document.getElementById('peek');
  var presets = Array.prototype.slice.call(document.querySelectorAll('.lp-preset'));
  var PEEK_LINES = 14;

  // Semantic roles the previews read, mapped to CSS custom properties.
  var ROLES = ['bg', 'surface', 'border', 'border-strong', 'text', 'text-muted', 'primary', 'on-primary', 'link', 'focus-ring', 'success-subtle', 'success-subtle-text'];
  var VAR = { 'focus-ring': '--t-focus' };

  function render(hex) {
    if (!A.tokens || !A.color) { engineNote.textContent = 'The live engine did not load. Refresh the page to try again.'; return; }
    var base = A.tokens.DEFAULT_STATE;
    var state = JSON.parse(JSON.stringify(base));
    state.color.primary = hex;
    var tk = A.tokens.build(state);

    // Scale strip
    scaleList.textContent = '';
    A.color.STOPS.forEach(function (stop) {
      var c = tk.scales.primary[stop];
      var li = document.createElement('li');
      li.style.background = c;
      li.style.color = A.color.contrast(c, '#ffffff') >= A.color.contrast(c, '#0d1626') ? '#ffffff' : '#0d1626';
      li.textContent = stop;
      li.title = stop + ' · ' + c;
      if (stop === tk.anchor) { li.className = 'is-anchor'; li.title += ' (your colour)'; }
      scaleList.appendChild(li);
    });

    // Previews
    ['light', 'dark'].forEach(function (mode) {
      var el = document.getElementById(mode === 'light' ? 'miniLight' : 'miniDark');
      var S = tk.semantic[mode];
      ROLES.forEach(function (r) { if (S[r]) el.style.setProperty(VAR[r] || '--t-' + r, S[r].hex); });
    });

    // Audit
    var rows = tk.audit || [];
    var pass = rows.filter(function (r) { return r.pass; }).length;
    checksNum.textContent = pass + ' / ' + rows.length;
    checksLabel.textContent = pass === rows.length ? 'WCAG AA contrast checks pass, light and dark' : 'contrast checks pass. The full Studio shows which pairs need work.';
    checks.classList.toggle('is-warn', pass !== rows.length);
    engineNote.textContent = (tk.notes && tk.notes.length) ? tk.notes[0] : '';

    // CLAUDE.md peek (first lines only; the full file is an early-access feature)
    if (A.compiler && A.compiler.claudeMd) {
      peek.textContent = A.compiler.claudeMd(tk).split('\n').slice(0, PEEK_LINES).join('\n');
    }
  }

  function apply(hex, from) {
    var norm = A.color && A.color.isHex(hex) ? A.color.normalizeHex(hex) : null;
    if (!norm) {
      hexInput.setAttribute('aria-invalid', 'true');
      help.textContent = 'That isn’t a hex colour. Try something like #1d63d8.';
      help.classList.add('is-error');
      return;
    }
    hexInput.removeAttribute('aria-invalid');
    help.textContent = 'Six-digit hex, like #1d63d8.';
    help.classList.remove('is-error');
    if (from !== 'text') hexInput.value = norm;
    if (from !== 'picker') picker.value = norm;
    presets.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-hex') === norm)); });
    render(norm);
  }

  var typing;
  hexInput.addEventListener('input', function () {
    clearTimeout(typing);
    var v = hexInput.value.trim();
    if (v && v[0] !== '#') v = '#' + v;
    if (/^#[0-9a-f]{6}$/i.test(v)) apply(v, 'text');
    else typing = setTimeout(function () { if (v.length >= 4) apply(v, 'text'); }, 700);
  });
  hexInput.addEventListener('change', function () { var v = hexInput.value.trim(); apply(v[0] === '#' ? v : '#' + v); });
  picker.addEventListener('input', function () { apply(picker.value, 'picker'); });
  presets.forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-hex'), 'preset'); }); });

  apply(hexInput.value, 'init');

  /* ---------------- 3. Early access ---------------- */
  /* Placeholder until sign-in exists. Replace submit() with the real call
   * (Supabase: insert { email, role, source: 'landing' } into the leads
   * table, then send the magic link). Keep the return shape. */
  var SIGNUP = {
    configured: false,
    submit: function (data) {
      void data;
      return Promise.resolve({ ok: false, reason: 'not-configured' });
    }
  };
  window.AegisSignup = SIGNUP;

  var form = document.getElementById('signupForm');
  var email = document.getElementById('suEmail');
  var err = document.getElementById('suEmailErr');
  var status = document.getElementById('suStatus');
  var submitBtn = form.querySelector('button[type="submit"]');

  function showError(msg) {
    err.textContent = msg;
    err.hidden = false;
    email.setAttribute('aria-invalid', 'true');
    email.focus();
  }
  email.addEventListener('input', function () {
    if (!err.hidden) { err.hidden = true; email.removeAttribute('aria-invalid'); }
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    status.textContent = '';
    var v = email.value.trim();
    if (!v) return showError('Enter your email so we can send your invite.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return showError('That email doesn’t look right. Check for typos.');
    submitBtn.disabled = true;
    SIGNUP.submit({ email: v, role: form.role.value }).then(function (res) {
      submitBtn.disabled = false;
      if (res && res.ok) {
        status.textContent = 'You’re on the list. We’ll email ' + v + ' when your invite is ready.';
        form.reset();
      } else {
        status.textContent = 'Thanks for your interest. Sign-up isn’t switched on in this preview yet, so nothing was saved.';
      }
    });
  });
})();
