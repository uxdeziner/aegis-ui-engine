/* AegisUI private-beta gate: the app pages open only for signed-in members.
 *
 * Load it in <head>, before anything else, right after aegis-config.js:
 *   <script src="../shared/aegis-config.js"></script>
 *   <script src="../shared/aegis-gate.js"></script>
 *
 * 1. Straight away (before the page paints) it reads the session that the
 *    sign-in on the landing page saved (localStorage "aegis-auth", written by
 *    supabase-js). No session: the visitor is sent to the landing page, which
 *    offers sign-in or the early-access list, and brings them back here after.
 *    An expired session also goes to the landing page, which renews it and
 *    sends them straight back.
 * 2. Then it asks Supabase whether the session is real. If Supabase says no
 *    (401/403), the session is removed and the visitor is sent to sign in.
 *    A network failure doesn't lock anyone out.
 * 3. Signing out in another tab closes the app pages too.
 *
 * Honest limit: the site is static, so someone who reads the source can still
 * fetch the files. This gate keeps the app out of reach for visitors and
 * shared links. Paid features need the server-side checks planned for the
 * 7-day trial before anything is charged.
 */
(function () {
  'use strict';
  var KEY = 'aegis-auth';
  var me = document.currentScript;
  var src = (me && me.src) || '';
  var base = src.replace(/shared\/aegis-gate\.js(?:[?#].*)?$/, '');
  if (!base || base === src) return; // loaded in an unexpected way: leave the page alone
  var basePath = base.replace(/^[a-z]+:\/\/[^/]+/i, '');
  var cfg = window.AegisConfig || {};

  function readSession() {
    try { var s = JSON.parse(localStorage.getItem(KEY)); return s && s.access_token && s.user ? s : null; }
    catch (e) { return null; }
  }
  function leave(reason) {
    var here = location.pathname.indexOf(basePath) === 0 ? location.pathname.slice(basePath.length) : '';
    var next = here + location.search + location.hash;
    document.documentElement.setAttribute('data-aegis-gate', 'leaving');
    location.replace(base + 'landing/index.html?next=' + encodeURIComponent(next) + '&gate=' + reason);
  }

  var session = readSession();
  if (!session) { leave('signin'); return; }
  if (session.expires_at && session.expires_at * 1000 < Date.now() + 30000) { leave('renew'); return; }

  if (cfg.supabaseUrl && cfg.supabaseKey && window.fetch) {
    fetch(cfg.supabaseUrl + '/auth/v1/user', {
      headers: { apikey: cfg.supabaseKey, Authorization: 'Bearer ' + session.access_token }
    }).then(function (res) {
      if (res.status === 401 || res.status === 403) {
        try { localStorage.removeItem(KEY); } catch (e) {}
        leave('signin');
      }
    }, function () { /* offline: keep working */ });
  }

  window.addEventListener('storage', function (e) {
    if (e.key === KEY && !e.newValue) leave('signin');
    if (e.key === null) { if (!readSession()) leave('signin'); } // storage cleared
  });
})();
