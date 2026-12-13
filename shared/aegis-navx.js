/* AegisUI · side menu extras: an icon per module and a collapse toggle.
 * Desktop only (the menu is a top bar on phones). The choice is kept per
 * browser under the aegis-tour: prefix, so pages that limit storage keys
 * still pass. Link text stays in the DOM, so screen readers and tests read
 * the same labels when the menu is collapsed. */
(function () {
  var KEY = 'aegis-tour:nav-mini:v1';
  var nav = document.querySelector('nav.aegis-nav');
  if (!nav) return;
  var P = '<svg class="aegis-nav__ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">';
  var ICONS = {
    'index.html': P + '<path d="M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16z"/><path d="M14 7l3 3"/></svg>',
    'presets': P + '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    'playground': P + '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 10l-2 2 2 2M16 10l2 2-2 2"/></svg>',
    'auditor': P + '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
    'simulator': P + '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>',
    'figma-plugin': P + '<path d="M12 3H9a3 3 0 0 0 0 6h3zM12 9H9a3 3 0 0 0 0 6h3zM12 15H9a3 3 0 1 0 3 3zM12 3h3a3 3 0 0 1 0 6h-3z"/><circle cx="15" cy="12" r="3"/></svg>',
    'cli': P + '<path d="M5 7l4 4-4 4M11 17h8"/></svg>',
    'showcase': P + '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>'
  };
  Array.prototype.forEach.call(nav.querySelectorAll('.aegis-nav__list a'), function (a) {
    var href = a.getAttribute('href') || '';
    var key = Object.keys(ICONS).filter(function (k) { return k === 'index.html' ? /(^|\/)index\.html$/.test(href) && !/(presets|figma-plugin|cli)\//.test(href) || href === '../index.html' : href.indexOf(k + '/') !== -1; })[0];
    var label = a.textContent.trim();
    a.innerHTML = (key ? ICONS[key] : '') + '<span class="aegis-nav__txt">' + label + '</span>';
    a.setAttribute('title', label);
  });
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aegis-nav__mini';
  btn.innerHTML = P + '<path d="M15 6l-6 6 6 6"/></svg><span class="aegis-nav__txt">Collapse menu</span>';
  nav.appendChild(btn);
  var root = document.documentElement;
  function set(on, save) {
    root.classList.toggle('aegis-nav-is-mini', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Expand menu' : 'Collapse menu');
    btn.title = on ? 'Expand menu' : 'Collapse menu';
    if (save) { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* private mode */ } }
  }
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { saved = null; }
  set(saved === '1', false);
  btn.addEventListener('click', function () { set(!root.classList.contains('aegis-nav-is-mini'), true); });
})();
