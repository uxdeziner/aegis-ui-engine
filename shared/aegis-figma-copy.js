/* AegisUI · Copy for Figma
 *
 * Turns a rendered screen into one SVG that Figma pastes as a real design:
 * rectangles with fills, borders, corner radius and drop shadows, editable
 * text layers (font, size, weight, colour), and icons and charts as vectors.
 * Layers are grouped and named after what they are ("Card / Active accounts",
 * "Button / New invoice"). No foreignObject and no pictures, so nothing lands
 * as a flat image.
 *
 *   AegisFigmaCopy.serialize(el, { name, width })   -> SVG markup (string)
 *   AegisFigmaCopy.capturePreview(previewRoot, opts) -> SVG of the whole screen,
 *                                                      laid out at full height
 *   AegisFigmaCopy.colours(record)                   -> colour-ramp SVG
 *   AegisFigmaCopy.copy(svgOrPromise)                -> Promise<{ok, size}>
 *
 * Figma reads SVG markup from the clipboard's plain text, so that is what is
 * written. Auto layout can't travel through a paste; that needs the plugin.
 */
(function (root) {
  'use strict';

  var XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return XML_ESC[c]; }); }
  function n(v) { return Math.round(v * 100) / 100; }

  /* ── Colours: whatever the browser computes (rgb, oklch, color()) → hex + alpha ── */
  var cctx = null, ccache = {};
  function rgba(c) {
    if (!c || c === 'none' || c === 'transparent') return null;
    if (ccache[c]) return ccache[c];
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(c), out;
    if (m) {
      var a = m[4] == null ? 1 : (/%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
      out = { r: +m[1], g: +m[2], b: +m[3], a: a };
    } else {
      if (!cctx) { var cv = document.createElement('canvas'); cv.width = cv.height = 1; cctx = cv.getContext('2d', { willReadFrequently: true }); }
      cctx.clearRect(0, 0, 1, 1); cctx.fillStyle = '#000'; cctx.fillStyle = c; cctx.fillRect(0, 0, 1, 1);
      var d = cctx.getImageData(0, 0, 1, 1).data;
      out = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    }
    if (out.a <= 0.001) out = null;
    ccache[c] = out;
    return out;
  }
  function hex(o) { return '#' + [o.r, o.g, o.b].map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join(''); }
  function paint(attr, c, extraAlpha) {
    var o = rgba(c);
    if (!o) return ' ' + attr + '="none"';
    var a = o.a * (extraAlpha == null ? 1 : extraAlpha);
    return ' ' + attr + '="' + hex(o) + '"' + (a < 0.999 ? ' ' + attr + '-opacity="' + n(a) + '"' : '');
  }

  /* ── Fonts: name the family the browser actually draws with ── */
  var GENERIC = /^(system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif|ui-serif|ui-monospace|sans-serif|serif|monospace|cursive|fantasy|emoji|math|fangsong)$/i;
  var fcache = {}, mctx = null;
  function measure(font) { if (!mctx) mctx = document.createElement('canvas').getContext('2d'); mctx.font = font; return mctx.measureText('mmmmmmmmmmlli1WQ@#').width; }
  function installed(fam) {
    var q = '"' + fam.replace(/"/g, '') + '"';
    return ['monospace', 'serif', 'sans-serif'].some(function (g) { return measure('40px ' + q + ', ' + g) !== measure('40px ' + g); });
  }
  var CANDIDATES = ['Segoe UI', 'SF Pro Text', 'SF Pro Display', 'Helvetica Neue', 'Roboto', 'Ubuntu', 'Cantarell', 'Noto Sans', 'DejaVu Sans', 'Liberation Sans', 'Arial', 'Inter', 'Helvetica'];
  // Which installed family does the browser really draw this generic stack with? Match by width.
  function realFamily(generic) {
    var w = measure('40px ' + generic);
    for (var i = 0; i < CANDIDATES.length; i++) {
      var f = CANDIDATES[i];
      if (Math.abs(measure('40px "' + f + '", monospace') - w) < 0.01 && Math.abs(measure('40px "' + f + '", serif') - w) < 0.01) return f;
    }
    return /Mac/.test(navigator.platform || '') ? 'SF Pro Text' : 'Inter';
  }
  function family(stack) {
    if (fcache[stack]) return fcache[stack];
    var fams = stack.split(',').map(function (f) { return f.trim().replace(/^["']|["']$/g, ''); });
    var pick = null;
    for (var i = 0; i < fams.length && !pick; i++) {
      var f = fams[i];
      if (GENERIC.test(f)) pick = realFamily(/mono/i.test(f) ? 'monospace' : /serif/i.test(f) && !/sans/i.test(f) ? 'serif' : f.toLowerCase() === '-apple-system' || f.toLowerCase() === 'blinkmacsystemfont' ? 'system-ui' : f);
      else if (installed(f)) pick = f;
    }
    if (!pick) pick = /mono/i.test(stack) ? 'Roboto Mono' : 'Inter';
    fcache[stack] = pick;
    return pick;
  }
  function fontAttrs(cs) {
    var w = parseInt(cs.fontWeight, 10) || 400;
    var ls = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
    return ' font-family="' + esc(family(cs.fontFamily)) + '" font-size="' + n(parseFloat(cs.fontSize)) + '"' +
      (w !== 400 ? ' font-weight="' + w + '"' : '') + (cs.fontStyle === 'italic' ? ' font-style="italic"' : '') +
      (ls ? ' letter-spacing="' + n(ls) + '"' : '');
  }
  function ascentRatio(cs) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    var m = mctx.measureText('Hg');
    var a = m.fontBoundingBoxAscent, d = m.fontBoundingBoxDescent;
    return a && d ? a / (a + d) : 0.8;
  }
  function transformText(t, cs) {
    if (cs.textTransform === 'uppercase') return t.toUpperCase();
    if (cs.textTransform === 'lowercase') return t.toLowerCase();
    if (cs.textTransform === 'capitalize') return t.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    return t;
  }

  /* ── Layer names ── */
  var KIND = { btn: 'Button', card: 'Card', badge: 'Badge', input: 'Input', sidebar: 'Sidebar', topbar: 'Top bar', avatar: 'Avatar',
    alert: 'Alert', kpi: 'KPI', chart: 'Chart', table: 'Table', nav: 'Navigation', brand: 'Logo', modal: 'Modal', dialog: 'Dialog',
    tab: 'Tab', switch: 'Switch', meter: 'Progress', plan: 'Plan', 'page-head': 'Page header', column: 'Column', board: 'Board',
    'input-group': 'Search', field: 'Field', checkbox: 'Checkbox', select: 'Select', spark: 'Sparkline', legend: 'Legend', toast: 'Toast' };
  function kindOf(el) {
    var tag = el.tagName.toLowerCase();
    var cls = Array.prototype.filter.call(el.classList, function (c) { return c.indexOf('--') === -1; })
      .map(function (c) { return c.replace(/^ae-/, ''); });
    for (var i = 0; i < cls.length; i++) {
      if (KIND[cls[i]]) return KIND[cls[i]];
      var base = cls[i].split('__')[0];
      if (KIND[base] && cls[i].indexOf('__') > 0) return KIND[base] + ' ' + cls[i].split('__')[1].replace(/-/g, ' ');
    }
    if (tag === 'button') return 'Button';
    if (tag === 'aside') return 'Sidebar';
    if (tag === 'header') return 'Header';
    if (tag === 'nav') return 'Navigation';
    if (tag === 'table') return 'Table';
    if (tag === 'tr') return 'Row';
    if (tag === 'section' || tag === 'article') return 'Section';
    if (cls[0]) return cls[0].replace(/__/g, ' ').replace(/-/g, ' ').replace(/^\w/, function (c) { return c.toUpperCase(); });
    return tag === 'div' || tag === 'span' ? 'Frame' : tag;
  }
  function labelOf(el) {
    var l = el.getAttribute('aria-label');
    if (l) return l;
    var h = el.querySelector && el.querySelector('h1,h2,h3,h4,[class*="__label"],[class*="title"]');
    var t = (h || el).innerText || (h || el).textContent || '';
    t = t.replace(/\s+/g, ' ').trim();
    return t.length > 32 ? t.slice(0, 31) + '…' : t;
  }
  function makeNamer() {
    var used = {};
    return function (s) {
      s = String(s || 'Layer').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Layer';
      var k = s, i = 2;
      while (used[k]) k = s + ' ' + (i++);
      used[k] = 1;
      return k;
    };
  }

  /* ── Serializer ── */
  function serialize(rootEl, opts) {
    opts = opts || {};
    var name = makeNamer();
    var defs = [];
    var gid = 0;
    var R = rootEl.getBoundingClientRect();
    var ox = R.left, oy = R.top;
    var W = Math.ceil(opts.width || R.width), H = Math.ceil(R.height);
    var stats = { rects: 0, texts: 0, vectors: 0 };

    function shadowFilter(cs) {
      var s = cs.boxShadow;
      if (!s || s === 'none') return '';
      var first = s.split(/,(?![^(]*\))/)[0].trim();
      if (/inset/.test(first)) return '';
      var col = (first.match(/(rgba?\([^)]*\)|#[0-9a-f]+|oklch\([^)]*\)|color\([^)]*\))/i) || [])[1];
      var nums = first.replace(col || '', '').trim().split(/\s+/).map(parseFloat);
      var o = rgba(col);
      if (!o) return '';
      var id = 'shadow-' + (++gid);
      var dx = nums[0] || 0, dy = nums[1] || 0, blur = nums[2] || 0;
      defs.push('<filter id="' + id + '" x="-50%" y="-50%" width="200%" height="200%" filterUnits="objectBoundingBox" color-interpolation-filters="sRGB">' +
        '<feFlood flood-opacity="0" result="BackgroundImageFix"/>' +
        '<feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>' +
        '<feOffset dx="' + n(dx) + '" dy="' + n(dy) + '"/>' +
        '<feGaussianBlur stdDeviation="' + n(blur / 2) + '"/>' +
        '<feColorMatrix type="matrix" values="0 0 0 0 ' + n(o.r / 255) + ' 0 0 0 0 ' + n(o.g / 255) + ' 0 0 0 0 ' + n(o.b / 255) + ' 0 0 0 ' + n(o.a) + ' 0"/>' +
        '<feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow"/>' +
        '<feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow" result="shape"/></filter>');
      return ' filter="url(#' + id + ')"';
    }

    function box(el, cs, r, alpha) {
      var out = '';
      var x = r.left - ox, y = r.top - oy, w = r.width, h = r.height;
      if (w < 0.5 || h < 0.5) return '';
      var rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2);
      var bg = rgba(cs.backgroundColor);
      var bw = ['Top', 'Right', 'Bottom', 'Left'].map(function (s) { return cs['border' + s + 'Style'] === 'none' ? 0 : parseFloat(cs['border' + s + 'Width']) || 0; });
      var bc = ['Top', 'Right', 'Bottom', 'Left'].map(function (s) { return cs['border' + s + 'Color']; });
      var uniform = bw[0] > 0 && bw.every(function (v) { return v === bw[0]; }) && bc.every(function (c) { return c === bc[0]; }) && rgba(bc[0]);
      var shadow = shadowFilter(cs);
      if (bg || uniform || shadow) {
        var sw = uniform ? bw[0] : 0;
        out += '<rect id="' + esc(name('Background')) + '" x="' + n(x + sw / 2) + '" y="' + n(y + sw / 2) + '" width="' + n(w - sw) + '" height="' + n(h - sw) + '"' +
          (rad ? ' rx="' + n(Math.max(0, rad - sw / 2)) + '"' : '') +
          (bg ? paint('fill', cs.backgroundColor, alpha) : (shadow ? ' fill="#ffffff" fill-opacity="0.001"' : ' fill="none"')) +
          (uniform ? paint('stroke', bc[0], alpha) + ' stroke-width="' + n(sw) + '"' : '') + shadow + '/>';
        stats.rects++;
      }
      if (!uniform) {
        // One-sided borders (dividers, table rows, sidebar edge) as thin rectangles.
        var sides = [[x, y, w, bw[0]], [x + w - bw[1], y, bw[1], h], [x, y + h - bw[2], w, bw[2]], [x, y, bw[3], h]];
        sides.forEach(function (s, i) {
          if (bw[i] > 0 && rgba(bc[i])) {
            out += '<rect id="' + esc(name(['Border top', 'Border right', 'Border bottom', 'Border left'][i])) + '" x="' + n(s[0]) + '" y="' + n(s[1]) + '" width="' + n(s[2]) + '" height="' + n(s[3]) + '"' + paint('fill', bc[i], alpha) + '/>';
            stats.rects++;
          }
        });
      }
      return out;
    }

    function textRun(node, cs, alpha) {
      var raw = node.textContent;
      if (!/\S/.test(raw)) return '';
      var pre = /^pre/.test(cs.whiteSpace);
      var start = pre ? 0 : raw.search(/\S/), end = pre ? raw.length : raw.replace(/\s+$/, '').length;
      var range = document.createRange();
      range.setStart(node, start); range.setEnd(node, end);
      var rects = Array.prototype.filter.call(range.getClientRects(), function (q) { return q.width > 0.5 && q.height > 0.5; });
      if (!rects.length) return '';
      var lines = [];
      if (rects.length === 1) {
        lines.push({ t: raw.slice(start, end), r: rects[0] });
      } else {
        var re = /\S+/g, m, cur = null;
        re.lastIndex = start;
        while ((m = re.exec(raw)) && m.index < end) {
          range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
          var q = range.getClientRects()[0];
          if (!q) continue;
          if (cur && Math.abs(q.top - cur.r.top) < 2) { cur.t += ' ' + m[0]; cur.right = q.right; }
          else { cur = { t: m[0], r: q, right: q.right }; lines.push(cur); }
        }
      }
      var fill = paint('fill', cs.color, alpha), font = fontAttrs(cs), ar = ascentRatio(cs);
      return lines.map(function (l) {
        var t = transformText(pre ? l.t : l.t.replace(/\s+/g, ' '), cs);
        stats.texts++;
        return '<text id="' + esc(name(t.length > 40 ? t.slice(0, 39) + '…' : t)) + '" x="' + n(l.r.left - ox) + '" y="' + n(l.r.top - oy + l.r.height * ar) + '"' +
          font + fill + (/underline/.test(cs.textDecorationLine || cs.textDecoration) ? ' text-decoration="underline"' : '') + ' xml:space="preserve">' + esc(t) + '</text>';
      }).join('');
    }

    function fieldText(el, cs, r, alpha) {
      var v = el.value, ph = false;
      if (el.tagName === 'SELECT') v = el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : '';
      if (!v && el.placeholder) { v = el.placeholder; ph = true; }
      if (el.type === 'checkbox' || el.type === 'radio') return toggle(el, cs, r, alpha);
      if (!v || el.type === 'range' || el.type === 'color') return '';
      if (el.type === 'password') v = v.replace(/./g, '•');
      var fs = parseFloat(cs.fontSize), ar = ascentRatio(cs);
      var lh = fs * 1.2;
      var x = r.left - ox + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
      var top = el.tagName === 'TEXTAREA' ? r.top - oy + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0) : r.top - oy + (r.height - lh) / 2;
      stats.texts++;
      return '<text id="' + esc(name(ph ? 'Placeholder' : 'Value')) + '" x="' + n(x) + '" y="' + n(top + lh * ar) + '"' + fontAttrs(cs) +
        paint('fill', cs.color, (ph ? 0.6 : 1) * alpha) + ' xml:space="preserve">' + esc(v) + '</text>';
    }

    // Native check boxes and radios have no CSS box of their own, so draw the usual control.
    function toggle(el, cs, r, alpha) {
      var s = Math.min(r.width, r.height), x = r.left - ox + (r.width - s) / 2, y = r.top - oy + (r.height - s) / 2;
      var accent = cs.accentColor && cs.accentColor !== 'auto' ? cs.accentColor : '#2563eb';
      var on = el.checked, round = el.type === 'radio';
      var shape = round ? '<circle cx="' + n(x + s / 2) + '" cy="' + n(y + s / 2) + '" r="' + n(s / 2 - 0.5) + '"' : '<rect x="' + n(x + 0.5) + '" y="' + n(y + 0.5) + '" width="' + n(s - 1) + '" height="' + n(s - 1) + '" rx="' + n(s * 0.2) + '"';
      var out = shape + (on ? paint('fill', accent, alpha) : paint('fill', cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'transparent' : cs.backgroundColor, alpha)) + paint('stroke', on ? accent : cs.color, (on ? 1 : 0.55) * alpha) + ' stroke-width="1"/>';
      if (on) out += round ? '<circle cx="' + n(x + s / 2) + '" cy="' + n(y + s / 2) + '" r="' + n(s / 5) + '" fill="#ffffff"/>' :
        '<path d="M' + n(x + s * 0.25) + ' ' + n(y + s * 0.52) + 'L' + n(x + s * 0.43) + ' ' + n(y + s * 0.7) + 'L' + n(x + s * 0.76) + ' ' + n(y + s * 0.32) + '" stroke="#ffffff" stroke-width="' + n(s / 8) + '" stroke-linecap="round" stroke-linejoin="round" fill="none"/>';
      stats.rects++;
      return '<g id="' + esc(name(round ? 'Radio' : 'Checkbox')) + '">' + out + '</g>';
    }

    /* Inline SVG (icons, sparklines, charts) → vectors with every style resolved. */
    var GEO = { path: ['d'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], text: ['x', 'y', 'dx', 'dy'] };
    function gradient(url) {
      var id = (/url\(["']?#([^"')]+)/.exec(url) || [])[1];
      var g = id && document.getElementById(id);
      if (!g) return null;
      var nid = 'grad-' + (++gid);
      var attrs = ['x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'gradientUnits'].map(function (a) { return g.hasAttribute(a) ? ' ' + a + '="' + esc(g.getAttribute(a)) + '"' : ''; }).join('');
      var stops = Array.prototype.map.call(g.querySelectorAll('stop'), function (s) {
        var scs = getComputedStyle(s), o = rgba(scs.stopColor) || { r: 0, g: 0, b: 0, a: 0 };
        var op = o.a * (parseFloat(scs.stopOpacity) || 0);
        return '<stop offset="' + esc(s.getAttribute('offset') || '0') + '" stop-color="' + hex(o) + '" stop-opacity="' + n(op) + '"/>';
      }).join('');
      defs.push('<' + g.tagName + ' id="' + nid + '"' + attrs + '>' + stops + '</' + g.tagName + '>');
      return nid;
    }
    function svgPaint(cs, alpha) {
      var a = '';
      ['fill', 'stroke'].forEach(function (p) {
        var v = cs[p];
        if (/^url\(/.test(v)) { var gidd = gradient(v); a += gidd ? ' ' + p + '="url(#' + gidd + ')"' : ' ' + p + '="none"'; }
        else a += paint(p, v, alpha * (parseFloat(cs[p + 'Opacity']) || (cs[p + 'Opacity'] === '0' ? 0 : 1)));
      });
      if (cs.stroke !== 'none') {
        a += ' stroke-width="' + n(parseFloat(cs.strokeWidth) || 1) + '"';
        if (cs.strokeLinecap !== 'butt') a += ' stroke-linecap="' + cs.strokeLinecap + '"';
        if (cs.strokeLinejoin !== 'miter') a += ' stroke-linejoin="' + cs.strokeLinejoin + '"';
        if (cs.strokeDasharray && cs.strokeDasharray !== 'none') a += ' stroke-dasharray="' + esc(cs.strokeDasharray.replace(/px/g, '')) + '"';
      }
      return a;
    }
    function svgChild(node, alpha, inherited) {
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      if (tag === 'title' || tag === 'desc' || tag === 'defs' || tag === 'symbol' || tag === 'style' || tag === 'lineargradient' || tag === 'radialgradient') return '';
      var cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden') return '';
      var a = alpha * (parseFloat(cs.opacity) || (cs.opacity === '0' ? 0 : 1));
      var tr = node.getAttribute('transform') ? ' transform="' + esc(node.getAttribute('transform')) + '"' : '';
      if (tag === 'use') {
        var href = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
        var sym = href.charAt(0) === '#' && document.getElementById(href.slice(1));
        if (!sym) return '';
        var inner = Array.prototype.map.call(sym.children, function (c) { return svgChild(c, a, cs); }).join('');
        return inner ? '<g' + tr + '>' + inner + '</g>' : '';
      }
      if (tag === 'g' || tag === 'svg') {
        var kids = Array.prototype.map.call(node.children, function (c) { return svgChild(c, a, inherited); }).join('');
        return kids ? '<g' + tr + '>' + kids + '</g>' : '';
      }
      if (!GEO[tag]) return '';
      // Shapes inside a <symbol> live in its shadow tree: their paint comes from the <use>.
      var pcs = inherited && node.closest('symbol') ? merged(cs, inherited) : cs;
      var geo = GEO[tag].map(function (k) { return node.hasAttribute(k) ? ' ' + k + '="' + esc(node.getAttribute(k)) + '"' : ''; }).join('');
      stats.vectors++;
      if (tag === 'text') {
        var anchor = cs.textAnchor && cs.textAnchor !== 'start' ? ' text-anchor="' + cs.textAnchor + '"' : '';
        stats.texts++;
        return '<text' + geo + tr + anchor + fontAttrs(cs) + paint('fill', cs.fill, a) + '>' + esc(transformText(node.textContent, cs)) + '</text>';
      }
      return '<' + tag + geo + tr + svgPaint(pcs, a) + '/>';
    }
    function merged(own, from) {
      // Presentation attributes on symbol shapes win; otherwise the <use> element's computed paint applies.
      return {
        fill: own.fill && own.fill !== 'rgb(0, 0, 0)' ? own.fill : from.fill,
        stroke: own.stroke && own.stroke !== 'none' ? own.stroke : from.stroke,
        fillOpacity: from.fillOpacity, strokeOpacity: from.strokeOpacity,
        strokeWidth: from.strokeWidth, strokeLinecap: from.strokeLinecap, strokeLinejoin: from.strokeLinejoin, strokeDasharray: own.strokeDasharray
      };
    }
    function inlineSvg(el, cs, r, alpha) {
      if (r.width < 0.5 || r.height < 0.5) return '';
      var vb = el.viewBox && el.viewBox.baseVal && el.viewBox.baseVal.width ? el.viewBox.baseVal : null;
      if (!vb) {
        // <svg><use href="#icon"/></svg>: the symbol's own viewBox sets the scale.
        var u = el.querySelector(':scope > use'), h = u && (u.getAttribute('href') || u.getAttribute('xlink:href') || '');
        var sy0 = h && h.charAt(0) === '#' && document.getElementById(h.slice(1));
        if (sy0 && sy0.viewBox && sy0.viewBox.baseVal && sy0.viewBox.baseVal.width) vb = sy0.viewBox.baseVal;
      }
      if (!vb) vb = { x: 0, y: 0, width: r.width, height: r.height };
      var par = el.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
      var sx = r.width / vb.width, sy = r.height / vb.height, tx = 0, ty = 0;
      if (!/none/.test(par)) { var s = Math.min(sx, sy); tx = (r.width - vb.width * s) / 2; ty = (r.height - vb.height * s) / 2; sx = sy = s; }
      var inner = Array.prototype.map.call(el.children, function (c) { return svgChild(c, alpha, cs); }).join('');
      if (!inner) return '';
      var useEl = el.querySelector(':scope > use'), sid = useEl && (useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '');
      var label = el.getAttribute('aria-label') || (el.querySelector('title') ? el.querySelector('title').textContent : '') ||
        (sid ? sid.replace(/^#(ae-i-)?/, '').replace(/-/g, ' ') : '');
      var k = el.classList.contains('ae-spark') ? 'Sparkline' : el.classList.contains('ae-chart') ? 'Chart' : 'Icon';
      return '<g id="' + esc(name(k + (label ? ' / ' + label : ''))) + '" transform="translate(' + n(r.left - ox + tx - vb.x * sx) + ' ' + n(r.top - oy + ty - vb.y * sy) + ') scale(' + n(sx * 1e4) / 1e4 + ' ' + n(sy * 1e4) / 1e4 + ')">' + inner + '</g>';
    }

    function walk(el, alpha) {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden) return '';
      var a = alpha * (parseFloat(cs.opacity) || (cs.opacity === '0' ? 0 : 1));
      if (a < 0.01) return '';
      var r = el.getBoundingClientRect();
      if (el.namespaceURI === 'http://www.w3.org/2000/svg') return el.tagName.toLowerCase() === 'svg' ? inlineSvg(el, cs, r, a) : '';
      if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IMG|VIDEO|CANVAS|IFRAME)$/.test(el.tagName)) return '';
      if (cs.position !== 'fixed' && (r.width < 0.5 || r.height < 0.5) && cs.overflow !== 'visible') return '';
      // Screen-reader-only text stays out of the design.
      if (r.width <= 1 && r.height <= 1 && (cs.overflow === 'hidden' || cs.clip !== 'auto')) return '';
      if (/(^|\s)(ae-sr-only|sr-only|visually-hidden)(\s|$)/.test(el.className && el.className.baseVal == null ? el.className : '')) return '';
      if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || /inset\(50%/.test(cs.clipPath)) return '';
      var own = box(el, cs, r, a);
      var parts = [], above = [];
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) { var f = fieldText(el, cs, r, a); if (f) parts.push(f); }
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { var t = textRun(c, cs, a); if (t) parts.push(t); }
        else if (c.nodeType === 1) {
          var g = walk(c, a);
          if (!g) continue;
          // Positioned children paint above their in-flow siblings (an icon inside a search field).
          var pos = getComputedStyle(c).position;
          (pos !== 'static' ? above : parts).push(g);
        }
      }
      parts = parts.concat(above);
      // Content that the element clips (a wide table in a card) is clipped in the copy too.
      if (el !== rootEl && parts.length && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && !el.classList.contains('ae-capture')) {
        var clipId = 'clip-' + (++gid);
        var rr = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
        defs.push('<clipPath id="' + clipId + '"><rect x="' + n(r.left - ox) + '" y="' + n(r.top - oy) + '" width="' + n(r.width) + '" height="' + n(r.height) + '"' + (rr ? ' rx="' + n(rr) + '"' : '') + '/></clipPath>');
        parts = ['<g clip-path="url(#' + clipId + ')">' + parts.join('') + '</g>'];
      }
      if (!own && parts.length === 0) return '';
      if (!own && parts.length === 1) return parts[0];
      var k = kindOf(el), l = labelOf(el);
      var nm = k === 'Frame' && !own ? (l ? 'Group / ' + l : 'Group') : k + (l && l.toLowerCase() !== k.toLowerCase() ? ' / ' + l : '');
      return '<g id="' + esc(name(nm)) + '">' + own + parts.join('') + '</g>';
    }

    var body = walk(rootEl, 1);
    var title = opts.name || 'AegisUI screen';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" fill="none">' +
      (defs.length ? '<defs>' + defs.join('') + '</defs>' : '') +
      '<g id="' + esc(title) + '">' + body + '</g></svg>';
    serialize.lastStats = stats;
    return svg;
  }

  /* ── Lay a preview out at full height for one synchronous read, then put it back ── */
  var CAPTURE_CSS = '.ae-capture{position:absolute!important;left:0!important;top:0!important;block-size:auto!important;height:auto!important;max-height:none!important;overflow:visible!important}' +
    '.ae-capture .ae-app,.ae-capture .ae-content,.ae-capture .ae-main,.ae-capture .ae-auth{block-size:auto!important;height:auto!important;max-height:none!important;overflow:visible!important}' +
    '.ae-capture .ae-app{min-block-size:900px}' +
    '.ae-capture *,.ae-capture *::before,.ae-capture *::after{animation:none!important;transition:none!important}' +
    '.ae-capture [data-pseudo-hide]::before,.ae-capture [data-pseudo-hide-a]::after{display:none!important}' +
    '.ae-capture .ae-toasts{display:none!important}';
  function ensureCss() {
    if (document.getElementById('aegis-capture-css')) return;
    var s = document.createElement('style'); s.id = 'aegis-capture-css'; s.textContent = CAPTURE_CSS;
    document.head.appendChild(s);
  }
  // ::before / ::after can't be measured, so copy each visible one into a real span for the read.
  function materializePseudos(rootEl) {
    var made = [];
    Array.prototype.forEach.call(rootEl.querySelectorAll('*'), function (el) {
      ['::before', '::after'].forEach(function (p) {
        var cs = getComputedStyle(el, p);
        if (!cs || cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') return;
        if (!rgba(cs.backgroundColor) && !(parseFloat(cs.borderTopWidth) || parseFloat(cs.borderBottomWidth))) return;
        var span = document.createElement('span');
        span.setAttribute('data-pseudo', '1');
        var css = '';
        for (var i = 0; i < cs.length; i++) { var k = cs[i]; if (k !== 'content') css += k + ':' + cs.getPropertyValue(k) + ';'; }
        span.style.cssText = css;
        if (p === '::before') { el.insertBefore(span, el.firstChild); el.setAttribute('data-pseudo-hide', ''); }
        else { el.appendChild(span); el.setAttribute('data-pseudo-hide-a', ''); }
        made.push([el, span]);
      });
    });
    return function () { made.forEach(function (m) { m[1].remove(); m[0].removeAttribute('data-pseudo-hide'); m[0].removeAttribute('data-pseudo-hide-a'); }); };
  }
  function capturePreview(previewRoot, opts) {
    opts = opts || {};
    ensureCss();
    var width = opts.width || 1440;
    var prevStyle = previewRoot.getAttribute('style');
    previewRoot.classList.add('ae-capture');
    previewRoot.style.width = width + 'px';
    previewRoot.style.inlineSize = width + 'px';
    var undo = materializePseudos(previewRoot);
    try {
      return serialize(previewRoot, { name: opts.name, width: width });
    } finally {
      undo();
      previewRoot.classList.remove('ae-capture');
      if (prevStyle == null) previewRoot.removeAttribute('style'); else previewRoot.setAttribute('style', prevStyle);
    }
  }

  /* ── Colour ramps (the earlier, smaller copy) ── */
  function ramps(doc) {
    var c = doc && doc.tokens && doc.tokens.primitive && doc.tokens.primitive.color;
    if (!c) return [];
    var val = function (v) { return v && (typeof v.$value === 'string' ? v.$value : v.$value && v.$value.hex); };
    return Object.keys(c).filter(function (k) { return c[k] && typeof c[k] === 'object' && !c[k].$value; }).map(function (k) {
      return { name: k, steps: Object.keys(c[k]).filter(function (s) { return /^#[0-9a-f]{3,8}$/i.test(val(c[k][s]) || ''); }).map(function (s) { return [s, val(c[k][s])]; }) };
    }).filter(function (r) { return r.steps.length; });
  }
  function colours(rec) {
    var rs = ramps(rec && rec.doc);
    if (!rs.length) return null;
    var W = 56, H = 56, pad = 24, label = 120, gap = 28;
    var cols = rs.reduce(function (m, r) { return Math.max(m, r.steps.length); }, 0);
    var width = pad * 2 + label + cols * W, height = pad * 2 + rs.length * (H + gap + 16);
    var body = rs.map(function (r, i) {
      var y = pad + i * (H + gap + 16);
      return '<g id="' + esc(r.name) + '"><text x="' + pad + '" y="' + (y + H / 2 + 5) + '" font-family="Inter" font-size="14" font-weight="600" fill="#111111">' + esc(r.name) + '</text>' +
        r.steps.map(function (s, j) {
          var x = pad + label + j * W;
          return '<g id="' + esc(r.name + '/' + s[0]) + '"><rect x="' + x + '" y="' + y + '" width="' + (W - 4) + '" height="' + H + '" rx="6" fill="' + esc(s[1]) + '"/>' +
            '<text x="' + x + '" y="' + (y + H + 14) + '" font-family="Inter" font-size="10" fill="#555555">' + esc(s[0]) + '</text></g>';
        }).join('') + '</g>';
    }).join('');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '"><g id="' + esc('AegisUI / ' + (rec.name || 'Colours')) + '"><rect width="' + width + '" height="' + height + '" fill="#ffffff"/>' + body + '</g></svg>';
  }

  /* ── Clipboard: SVG markup as plain text, which Figma turns into layers ── */
  function copy(svgOrPromise) {
    var p = Promise.resolve(svgOrPromise);
    var cb = navigator.clipboard;
    if (!cb) return Promise.resolve({ ok: false, reason: 'unsupported' });
    var done = function () { return p.then(function (s) { return { ok: true, size: s.length }; }); };
    if (cb.write && root.ClipboardItem && !(typeof svgOrPromise === 'string')) {
      try {
        var item = new root.ClipboardItem({ 'text/plain': p.then(function (s) { return new Blob([s], { type: 'text/plain' }); }) });
        return cb.write([item]).then(done, function () { return p.then(function (s) { return cb.writeText(s); }).then(done); }).catch(function () { return { ok: false, reason: 'blocked' }; });
      } catch (e) { /* fall through */ }
    }
    return p.then(function (s) { return cb.writeText(s).then(function () { return { ok: true, size: s.length }; }); }).catch(function () { return { ok: false, reason: 'blocked' }; });
  }

  root.AegisFigmaCopy = { serialize: serialize, capturePreview: capturePreview, colours: colours, copy: copy };
})(typeof window !== 'undefined' ? window : globalThis);
