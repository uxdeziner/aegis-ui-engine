/* Preset Vault · "My presets": the member's own saved Studio presets. */
(function () {
  'use strict';
  var M = window.AegisMyPresets, box = document.getElementById('my-presets');
  if (!M || !box) return;
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function render() {
    var all = M.list();
    box.innerHTML = '<h2 class="g-mine__head">My presets <span>' + all.length + '</span></h2>' + (all.length
      ? '<ul class="g-mine__list">' + all.map(function (p) {
          return '<li data-id="' + esc(p.id) + '"><a href="../index.html?mine=' + encodeURIComponent(p.id) + '">' + esc(p.name) + '</a>' +
            '<button type="button" data-act="ren" aria-label="Rename ' + esc(p.name) + '">Rename</button>' +
            '<button type="button" data-act="del" aria-label="Delete ' + esc(p.name) + '">Delete</button></li>';
        }).join('') + '</ul>'
      : '<p class="g-mine__empty">Save your own in the Studio with Save, next to Preset.</p>');
  }
  box.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]'); if (!b) return;
    var li = b.closest('li'), p = M.get(li.dataset.id); if (!p) return;
    if (b.dataset.act === 'del') { if (window.confirm('Delete "' + p.name + '"?')) { M.remove(p.id); render(); } return; }
    var name = window.prompt('New name', p.name); if (name && M.rename(p.id, name)) render();
  });
  window.addEventListener('storage', function (e) { if (e.key === M.KEY) render(); });
  render();
})();
