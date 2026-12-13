/*
 * AegisUI "Get started" (Studio). A new member sets up their system one small
 * step at a time, and the Studio's live preview updates behind the card as they
 * choose:
 *   1. Brand colour (required): six swatches, a colour picker or a hex value.
 *   2. Logo (optional): read in this browser only, never uploaded; offers the
 *      logo's main colours as the brand colour.
 *   3. Font style (optional)   4. Feel: corners and spacing (optional)
 *   5. Where it's going (optional): Claude Code, Cursor, other agents or Figma,
 *      so the matching export shows first.
 * Shown only to members who have not finished the tour or this step yet, and
 * never when the Studio is opened with ?preset= or ?tour=0. Then the tour runs.
 * Done is kept per member under localStorage["aegis-tour:start:v1:<user id>"].
 */
(function () {
  'use strict';
  var SWATCHES = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];
  var FONTS = [
    { id: 'modern', label: 'Modern', h: 'neo-grotesque', b: 'neo-grotesque', css: 'Inter, Roboto, Arial, sans-serif' },
    { id: 'classic', label: 'Classic', h: 'transitional', b: 'system-sans', css: 'Charter, Cambria, Georgia, serif' },
    { id: 'friendly', label: 'Friendly', h: 'geometric', b: 'humanist', css: 'Avenir, Montserrat, Corbel, sans-serif' },
    { id: 'technical', label: 'Technical', h: 'industrial', b: 'system-sans', css: 'Bahnschrift, "DIN Alternate", "Franklin Gothic Medium", sans-serif' }
  ];
  var CORNERS = [['Sharp', 2], ['Soft', 8], ['Round', 16]];
  var SPACING = [['Dense', 4, 'For data-heavy apps'], ['Airy', 8, 'For roomy, marketing-style pages']];
  var TOOLS = [['claude', 'Claude Code'], ['cursor', 'Cursor'], ['agents', 'Other AI agents'], ['figma', 'Figma']];

  function uid() { try { var s = JSON.parse(localStorage.getItem('aegis-auth') || 'null'); return (s && s.user && s.user.id) || 'guest'; } catch (e) { return 'guest'; } }
  function key() { return 'aegis-tour:start:v1:' + uid(); }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return '1'; } }
  var q = new URLSearchParams(location.search);
  var pending = !get(key()) && !get('aegis-tour:v1:' + uid()) && !q.get('preset') && q.get('tour') !== '0';
  var waiters = [];
  var choice = { tool: null };
  function finish() {
    pending = false;
    try { localStorage.setItem(key(), JSON.stringify({ at: new Date().toISOString(), tool: choice.tool })); } catch (e) {}
    waiters.splice(0).forEach(function (f) { f(); });
  }

  var $ = function (id) { return document.getElementById(id); };
  var isHex = function (v) { return /^#[0-9a-f]{6}$/i.test(v); };
  function setControl(id, value, evt) {
    var el = $(id); if (!el) return;
    el.value = value; el.dispatchEvent(new Event(evt || 'input', { bubbles: true }));
  }
  function showPreview() { var t = $('tab-preview'), p = $('panel-preview'); if (t && p && p.hidden) t.click(); }
  function applyColour(hex) { setControl('c-primary-hex', hex.toLowerCase(), 'input'); }
  function applyFont(f) { setControl('t-heading', f.h, 'change'); setControl('t-body', f.b, 'change'); }
  function applyRadius(px) { setControl('r-base', String(px), 'input'); }
  function applyGrid(px) {
    var r = document.querySelector('input[name="grid"][value="' + px + '"]');
    if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  function applyTool(t) { choice.tool = t; var b = $('fmt-tab-' + t); if (b) b.click(); }

  /* Main colours of a logo, read in this browser only. */
  function logoColours(img) {
    var c = document.createElement('canvas'), n = 48;
    c.width = n; c.height = n;
    var x = c.getContext('2d'); x.drawImage(img, 0, 0, n, n);
    var d = x.getImageData(0, 0, n, n).data, buckets = {};
    for (var i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      var r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx > 240 && mn > 240) continue;            // skip white backgrounds
      if (mx < 20) continue;                          // skip near-black
      var k = (r >> 5) + ',' + (g >> 5) + ',' + (b >> 5);
      var o = buckets[k] || (buckets[k] = { n: 0, r: 0, g: 0, b: 0, sat: 0 });
      o.n++; o.r += r; o.g += g; o.b += b; o.sat += mx - mn;
    }
    return Object.keys(buckets).map(function (k) { return buckets[k]; })
      .sort(function (a, b) { return (b.n * (1 + b.sat / b.n / 64)) - (a.n * (1 + a.sat / a.n / 64)); })
      .slice(0, 4)
      .map(function (o) { var h = function (v) { return ('0' + Math.round(v / o.n).toString(16)).slice(-2); }; return '#' + h(o.r) + h(o.g) + h(o.b); });
  }

  function open() {
    var step = 0, last = 4, root = document.createElement('div');
    root.className = 'aegis-start';
    root.innerHTML = '<div class="aegis-start__card" role="dialog" aria-modal="true" aria-labelledby="aegis-start-title">' +
      '<div class="aegis-start__dots" aria-hidden="true"></div><p class="aegis-start__step" id="aegis-start-count"></p>' +
      '<h2 id="aegis-start-title" tabindex="-1"></h2><p id="aegis-start-lede"></p><div id="aegis-start-body"></div>' +
      '<p class="aegis-start__err" id="aegis-start-err" aria-live="polite"></p>' +
      '<div class="aegis-start__nav"><button type="button" class="aegis-start__back" id="aegis-start-back">Back</button>' +
      '<button type="button" class="aegis-start__go" id="aegis-start-go"></button></div>' +
      '<button type="button" class="aegis-start__skip" id="aegis-start-skip">Skip this step</button></div>';
    var el = function (s) { return root.querySelector(s); };
    var dots = el('.aegis-start__dots');
    for (var i = 0; i <= last; i++) dots.appendChild(document.createElement('span'));
    var colour = ($('c-primary-hex') || {}).value || SWATCHES[0];

    function cards(items, onPick, isOn, render) {
      var w = document.createElement('div'); w.className = 'aegis-start__cards'; w.setAttribute('role', 'group');
      items.forEach(function (it) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'aegis-start__opt';
        render(b, it); b.setAttribute('aria-pressed', String(!!isOn(it)));
        b.addEventListener('click', function () { onPick(it); Array.prototype.forEach.call(w.children, function (c) { c.setAttribute('aria-pressed', String(c === b)); }); });
        w.appendChild(b);
      });
      return w;
    }

    var STEPS = [
      { t: 'What’s your brand colour?', l: 'That’s all AegisUI needs. Watch the preview update as you pick.', go: 'Next', required: true, body: function (b) {
        var sw = document.createElement('div'); sw.className = 'aegis-start__sw'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Suggested colours');
        var pick = document.createElement('div'); pick.className = 'aegis-start__pick';
        pick.innerHTML = '<label class="aegis-start__hex">Or pick any colour <input type="color" id="aegis-start-picker"></label>' +
          '<label class="aegis-start__hex"><span class="aegis-start__sr">Hex value</span><input id="aegis-start-hex" maxlength="7" spellcheck="false" autocomplete="off"></label>';
        b.append(sw, pick);
        var picker = pick.querySelector('#aegis-start-picker'), hex = pick.querySelector('#aegis-start-hex');
        function sync(v, from) {
          if (from !== 'hex') hex.value = v;
          if (isHex(v)) { colour = v.toLowerCase(); if (from !== 'picker') picker.value = colour; applyColour(colour); el('#aegis-start-err').textContent = ''; }
          Array.prototype.forEach.call(sw.children, function (s) { s.setAttribute('aria-pressed', String(s.dataset.c === colour)); });
        }
        SWATCHES.forEach(function (c) {
          var s = document.createElement('button'); s.type = 'button'; s.style.background = c; s.dataset.c = c; s.setAttribute('aria-label', 'Use ' + c);
          s.addEventListener('click', function () { sync(c); }); sw.appendChild(s);
        });
        picker.addEventListener('input', function () { sync(picker.value, 'picker'); });
        hex.addEventListener('input', function () { var v = hex.value.trim(); if (v && v[0] !== '#') v = '#' + v; sync(v, 'hex'); });
        hex.value = colour; picker.value = isHex(colour) ? colour : SWATCHES[0];
        Array.prototype.forEach.call(sw.children, function (s) { s.setAttribute('aria-pressed', String(s.dataset.c === colour)); });
      }, valid: function () { var v = el('#aegis-start-hex').value.trim(); if (v && v[0] !== '#') v = '#' + v; return isHex(v); } },
      { t: 'Have a logo?', l: 'Optional. It stays in your browser and is never uploaded. We’ll offer its main colours.', go: 'Next', body: function (b) {
        b.innerHTML = '<label class="aegis-start__file">Choose a logo image<input type="file" id="aegis-start-logo" accept="image/png,image/jpeg,image/svg+xml,image/webp"></label><div class="aegis-start__logo" id="aegis-start-logo-out"></div>';
        b.querySelector('#aegis-start-logo').addEventListener('change', function (e) {
          var f = e.target.files && e.target.files[0], out = b.querySelector('#aegis-start-logo-out');
          if (!f) return;
          var url = URL.createObjectURL(f), img = new Image();
          img.onload = function () {
            var cols = [];
            try { cols = logoColours(img); } catch (err) { cols = []; }
            out.innerHTML = '';
            var pic = document.createElement('img'); pic.src = url; pic.alt = 'Your logo'; out.appendChild(pic);
            if (!cols.length) { var p = document.createElement('p'); p.textContent = 'No clear colours found. Your brand colour stays as it is.'; out.appendChild(p); return; }
            var p2 = document.createElement('p'); p2.textContent = 'Use a colour from your logo:'; out.appendChild(p2);
            out.appendChild(cards(cols, function (c) { colour = c; applyColour(c); }, function (c) { return c === colour; }, function (btn, c) { btn.classList.add('aegis-start__chip'); btn.style.setProperty('--c', c); btn.textContent = c; }));
          };
          img.onerror = function () { out.textContent = 'That file could not be read as an image.'; };
          img.src = url;
        });
      } },
      { t: 'Pick a font style', l: 'Optional. You can fine-tune fonts later in the Studio.', go: 'Next', body: function (b) {
        b.appendChild(cards(FONTS, applyFont, function () { return false; }, function (btn, f) { btn.innerHTML = '<span class="aegis-start__aa" style="font-family:' + f.css + '">Aa</span><span>' + f.label + '</span>'; }));
      } },
      { t: 'How should it feel?', l: 'Optional. Corners and spacing.', go: 'Next', body: function (b) {
        var h1 = document.createElement('p'); h1.className = 'aegis-start__sub'; h1.textContent = 'Corners';
        var h2 = document.createElement('p'); h2.className = 'aegis-start__sub'; h2.textContent = 'Spacing';
        b.append(h1, cards(CORNERS, function (c) { applyRadius(c[1]); }, function () { return false; }, function (btn, c) { btn.innerHTML = '<span class="aegis-start__corner" style="border-radius:' + c[1] + 'px"></span><span>' + c[0] + '</span>'; }),
          h2, cards(SPACING, function (s) { applyGrid(s[1]); }, function () { return false; }, function (btn, s) { btn.innerHTML = '<span class="aegis-start__gap" style="gap:' + (s[1] / 2) + 'px"><i></i><i></i><i></i></span><span>' + s[0] + '</span><small>' + s[2] + '</small>'; }));
      } },
      { t: 'Where is your design going?', l: 'Optional. We’ll show the matching files first.', go: 'Finish', body: function (b) {
        b.appendChild(cards(TOOLS, function (t) { choice.tool = t[0]; }, function (t) { return t[0] === choice.tool; }, function (btn, t) { btn.innerHTML = '<span>' + t[1] + '</span>'; }));
      } }
    ];

    function render() {
      var s = STEPS[step];
      Array.prototype.forEach.call(dots.children, function (d, k) { d.className = k === step ? 'is-on' : (k < step ? 'is-done' : ''); });
      el('#aegis-start-count').textContent = 'Get started · Step ' + (step + 1) + ' of ' + (last + 1);
      el('#aegis-start-title').textContent = s.t;
      el('#aegis-start-lede').textContent = s.l;
      el('#aegis-start-err').textContent = '';
      var body = el('#aegis-start-body'); body.innerHTML = ''; s.body(body);
      el('#aegis-start-go').textContent = s.go;
      el('#aegis-start-back').hidden = step === 0;
      el('#aegis-start-skip').hidden = !!s.required;
      el('#aegis-start-title').focus({ preventScroll: true });
    }
    var inert = Array.prototype.filter.call(document.body.children, function (n) { return n.tagName !== 'SCRIPT' && !n.hasAttribute('inert'); });
    function close() {
      inert.forEach(function (n) { n.removeAttribute('inert'); });
      if (root.parentNode) root.parentNode.removeChild(root);
      showPreview();
      if (choice.tool && choice.tool !== 'figma') applyTool(choice.tool);
      finish();
    }
    function next() {
      var s = STEPS[step];
      if (s.valid && !s.valid()) { el('#aegis-start-err').textContent = 'Enter a 6-digit hex colour, like #4f46e5.'; return; }
      if (step === last) close(); else { step++; render(); }
    }
    el('#aegis-start-go').addEventListener('click', next);
    el('#aegis-start-skip').addEventListener('click', function () { if (step === last) close(); else { step++; render(); } });
    el('#aegis-start-back').addEventListener('click', function () { if (step > 0) { step--; render(); } });
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.body.appendChild(root);
    inert.forEach(function (n) { n.setAttribute('inert', ''); });
    showPreview();
    render();
  }

  window.AegisStart = {
    get pending() { return pending; },
    onDone: function (f) { if (pending) waiters.push(f); else f(); },
    _logoColours: logoColours
  };
  function init() { if (pending) requestAnimationFrame(open); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
