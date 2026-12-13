/*
 * AegisUI first-open tips. The first time a member opens a module page, a small
 * card says what the page is for and gives one use case. "Tip" in the menu bar
 * brings it back. Seen pages are kept per member in this browser under
 * localStorage["aegis-tour:tips:v1:<user id>"] ({ all: true } hides every tip).
 * The Studio uses its own tour (shared/aegis-tour.js) instead.
 */
(function () {
  'use strict';
  var TIPS = {
    'auditor': ['Auditor', 'Paste UI code from Claude, Cursor or v0. It finds colours and spacing that break your system and accessibility problems, then rewrites the code with your tokens.', 'Clean up AI-made UI before it ships.'],
    'presets': ['Preset Vault', '12 ready design systems, each checked for WCAG contrast in light and dark. Open one in the Studio to make it yours.', 'Start a client project in one click.'],
    'figma-plugin': ['Figma Bridge', 'Copy your preview into Figma as layers, or import your tokens as Figma variables and styles with the AegisUI Token Sync plugin.', 'Designers keep working in Figma with the same system.'],
    'showcase': ['Showcase', 'The same prompt and data, built with and without AegisUI, side by side.', 'Show a team or client why a design system matters for AI.'],
    'simulator': ['Simulator', 'See a real screen through colour vision types and keyboard-only use, then download a review report.', 'Prove accessibility to a client with a report.'],
    'playground': ['Playground', 'Pick a component template and get its HTML, CSS, JS and a ready AI prompt, built on your tokens.', 'Give a developer or an AI one accessible component.'],
    'cli': ['CLI', 'Build an aegis-init command that writes your tokens and AI rule files into a code project.', 'Start a new repo already set up with your system.']
  };
  var seg = location.pathname.split('/').filter(Boolean);
  var page = seg.length > 1 ? seg[seg.length - 2] : '';
  var tip = TIPS[page];
  if (!tip) return;
  function key() {
    var id = 'guest';
    try { var s = JSON.parse(localStorage.getItem('aegis-auth') || 'null'); id = (s && s.user && s.user.id) || id; } catch (e) {}
    return 'aegis-tour:tips:v1:' + id;
  }
  function seen() { try { var v = JSON.parse(localStorage.getItem(key()) || '{}'); return v.all || v[page]; } catch (e) { return true; } }
  function mark() { try { var v = JSON.parse(localStorage.getItem(key()) || '{}'); v[page] = 1; localStorage.setItem(key(), JSON.stringify(v)); } catch (e) {} }
  var card = null, btn = null;
  function close() { if (card && card.parentNode) card.parentNode.removeChild(card); card = null; mark(); if (btn) btn.focus(); }
  function show(focus) {
    if (card) return;
    card = document.createElement('aside');
    card.className = 'aegis-tip';
    card.setAttribute('aria-label', 'Tip for this page');
    var h = document.createElement('h2'); h.textContent = tip[0];
    var p = document.createElement('p'); p.textContent = tip[1];
    var u = document.createElement('p'); u.className = 'aegis-tip__use'; u.textContent = 'Use it for: ' + tip[2];
    var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Got it'; b.addEventListener('click', close);
    card.append(h, p, u, b);
    card.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.body.appendChild(card);
    if (focus) b.focus();
  }
  function init() {
    var nav = document.querySelector('nav.aegis-nav');
    if (nav) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'aegis-nav__tip'; btn.textContent = 'Tip';
      btn.setAttribute('aria-label', 'Show the tip for this page');
      btn.addEventListener('click', function () { show(true); });
      nav.insertBefore(btn, nav.querySelector('.aegis-nav__fb, .aegis-nav__mini'));
    }
    if (!seen()) show(false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
