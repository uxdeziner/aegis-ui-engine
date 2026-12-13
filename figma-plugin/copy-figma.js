/* Figma Bridge: "Copy this screen" and "Copy colours only".
 * Draws the Studio preview off-screen in the active tokens (shared/aegis-contract.js),
 * then copies it as layered SVG with shared/aegis-figma-copy.js, the same code the
 * Studio's Download menu uses. Reads only; writes nothing but the clipboard. */
(function () {
  'use strict';
  var btn = document.getElementById('copy-figma'), btnC = document.getElementById('copy-figma-colours');
  var out = document.getElementById('copy-figma-status');
  var rootEl = document.getElementById('copy-preview-root');
  if (!btn || !rootEl) return;
  var F = window.AegisFigmaCopy, K = window.AegisContract, T = window.Aegis && window.Aegis.tokens, P = window.Aegis && window.Aegis.preview;
  var NAMES = { dashboard: 'Dashboard', table: 'Customers', kanban: 'Roadmap', auth: 'Sign in' };
  var api = null;

  function baseline() { var r = K ? K.readBaseline() : { status: 'unavailable' }; return r.status === 'ok' ? r.record : null; }
  function prepare(rec) {
    var state = T.sanitizeState(K.toStudioState(rec.doc));
    var tk = T.build(state);
    document.getElementById('ae-live-tokens').textContent = T.toCSS(tk, { prefix: 'ae', root: '.ae-preview', dark: '.ae-preview[data-mode="dark"]', media: false, header: false });
    if (!api) api = P.mount(rootEl);
    return state;
  }
  function say(t) { out.textContent = t; }

  btn.addEventListener('click', function () {
    var rec = baseline();
    if (!rec) { say('No active tokens yet. Open the Studio once, then come back.'); return; }
    if (!F || !T || !P) { say('Copy for Figma is still loading. Try again in a second.'); return; }
    var screen = document.getElementById('copy-screen-pick').value;
    var mode = document.getElementById('copy-mode-pick').value;
    var width = parseInt(document.getElementById('copy-width-pick').value, 10) || 1440;
    var svg;
    try {
      var state = prepare(rec);
      rootEl.dataset.mode = mode;
      api.setScreen(screen);
      svg = F.capturePreview(rootEl, { width: width, name: (state.name || rec.name) + ' / ' + NAMES[screen] + ' · ' + (mode === 'dark' ? 'Dark' : 'Light') });
    } catch (e) {
      say('Copy for Figma could not draw this screen. Please send feedback so I can fix it.');
      return;
    }
    F.copy(svg).then(function (r) {
      say(r.ok ? NAMES[screen] + ' copied as layers. Paste it into a Figma file with Cmd+V or Ctrl+V.' : 'Your browser blocked the copy. Allow clipboard access and try again.');
    });
  });

  if (btnC) btnC.addEventListener('click', function () {
    var rec = baseline();
    var svg = rec && F ? F.colours(rec) : null;
    if (!svg) { say('No active colours yet. Open the Studio once, then come back.'); return; }
    F.copy(svg).then(function (r) { say(r.ok ? 'Colours copied. Paste them into Figma with Cmd+V or Ctrl+V.' : 'Your browser blocked the copy. Allow clipboard access and try again.'); });
  });
})();
