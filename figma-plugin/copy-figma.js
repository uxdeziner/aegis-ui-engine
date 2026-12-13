/* Figma Bridge: "Copy for Figma". Builds an SVG of the active colour ramps with
 * named groups, so a paste in Figma gives tidy layers. Reads only the active
 * Studio tokens (shared/aegis-contract.js); writes nothing. */
(function () {
  'use strict';
  var btn = document.getElementById('copy-figma'), out = document.getElementById('copy-figma-status');
  if (!btn) return;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function ramps(doc) {
    var c = doc && doc.tokens && doc.tokens.primitive && doc.tokens.primitive.color;
    if (!c) return [];
    return Object.keys(c).filter(function (k) { return !c[k].$value; }).map(function (k) {
      return { name: k, steps: Object.keys(c[k]).filter(function (s) { return c[k][s] && /^#[0-9a-f]{3,8}$/i.test(c[k][s].$value); }).map(function (s) { return [s, c[k][s].$value]; }) };
    }).filter(function (r) { return r.steps.length; });
  }
  function svg(rec) {
    var rs = ramps(rec.doc), W = 64, H = 56, pad = 24, label = 120;
    var cols = rs.reduce(function (m, r) { return Math.max(m, r.steps.length); }, 0);
    var width = pad * 2 + label + cols * W, height = pad * 2 + rs.length * (H + 16) + 80;
    var body = rs.map(function (r, i) {
      var y = pad + i * (H + 16);
      return '<g id="Color / ' + esc(r.name) + '"><text x="' + pad + '" y="' + (y + 32) + '" font-family="Inter, Arial" font-size="14" font-weight="600" fill="#111827">' + esc(r.name) + '</text>' +
        r.steps.map(function (s, j) { return '<rect id="' + esc(r.name + '/' + s[0]) + '" x="' + (pad + label + j * W) + '" y="' + y + '" width="' + (W - 4) + '" height="' + H + '" rx="6" fill="' + esc(s[1]) + '"/>'; }).join('') + '</g>';
    }).join('');
    var primary = rs.filter(function (r) { return /primary|brand/.test(r.name); })[0] || rs[0];
    var mid = primary ? (primary.steps[Math.floor(primary.steps.length / 2)] || primary.steps[0])[1] : '#4f46e5';
    var by = pad + rs.length * (H + 16) + 12;
    body += '<g id="Button / Primary"><rect x="' + pad + '" y="' + by + '" width="160" height="44" rx="8" fill="' + esc(mid) + '"/><text x="' + (pad + 80) + '" y="' + (by + 27) + '" text-anchor="middle" font-family="Inter, Arial" font-size="15" font-weight="600" fill="#ffffff">Get started</text></g>';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '"><g id="' + esc('AegisUI / ' + rec.name) + '"><rect width="' + width + '" height="' + height + '" fill="#ffffff"/>' + body + '</g></svg>';
  }
  if (btn) btn.addEventListener('click', function () {
    var K = window.AegisContract, r = K ? K.readBaseline() : { status: 'unavailable' };
    if (r.status !== 'ok') { out.textContent = 'No active tokens yet. Open the Studio once, then come back.'; return; }
    var text = svg(r.record);
    var ok = function () { out.textContent = 'Copied ' + r.record.name + '. Paste it into a Figma file with Cmd+V or Ctrl+V.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () { out.textContent = 'Your browser blocked the copy. Allow clipboard access and try again.'; });
    else out.textContent = 'This browser cannot copy from here.';
  });
  window.AegisCopyFigma = { svg: svg };
})();
