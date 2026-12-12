/* AegisUI accounts: one small module every page can use.
 *
 * Needs, in this order:
 *   <script src="../vendor/supabase.js"></script>      (window.supabase)
 *   <script src="../shared/aegis-config.js"></script>  (window.AegisConfig)
 *   <script src="../shared/aegis-auth.js"></script>    (window.AegisAuth)
 *
 * Everything returns a Promise of a plain result object with a `status`
 * string, never throws, so pages only have to map statuses to copy.
 *
 *   AegisAuth.joinList({ email, role, source })
 *     -> { ok, status: 'added' | 'exists' | 'invalid' | 'offline' | 'error' | 'not-configured' }
 *   AegisAuth.sendLink(email)
 *     -> { ok, status: 'sent' | 'invite-only' | 'rate-limited' | 'invalid' | 'offline' | 'error' | 'not-configured' }
 *   AegisAuth.signOut()          -> { ok, status: 'signed-out' | 'error' }
 *   AegisAuth.getUser()          -> user object or null
 *   AegisAuth.onChange(fn)       -> fn(user|null, event); returns an unsubscribe function
 *   AegisAuth.arrivedFromLink    -> true when this page load came from a sign-in link
 *   AegisAuth.linkError          -> { code, message } when a sign-in link failed (expired, used)
 *
 * Sign-in is passwordless: we email a one-time link (Supabase "magic link").
 */
(function (root) {
  'use strict';

  var cfg = root.AegisConfig || {};
  var lib = root.supabase;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var STORAGE_KEY = 'aegis-auth';

  /* Read what a sign-in link put in the address before the library consumes it. */
  var hash = (root.location && root.location.hash || '').replace(/^#/, '');
  var params = {};
  hash.split('&').forEach(function (kv) {
    var i = kv.indexOf('=');
    if (i > 0) { try { params[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); } catch (e) {} }
  });
  var arrivedFromLink = !!params.access_token;
  var linkError = params.error_code || params.error_description
    ? { code: params.error_code || params.error || 'link-error', message: params.error_description || '' }
    : null;
  if (linkError && root.history && root.history.replaceState) {
    // Don't leave the error in the address bar (or let a refresh show it again).
    root.history.replaceState(null, '', root.location.pathname + root.location.search);
  }

  var client = null;
  function getClient() {
    if (client) return client;
    if (!lib || !lib.createClient || !cfg.supabaseUrl || !cfg.supabaseKey) return null;
    client = lib.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true, storageKey: STORAGE_KEY }
    });
    return client;
  }

  function isNetwork(err) {
    var m = String(err && (err.message || err.details || err) || '');
    return /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(m) || (err && err.name === 'AuthRetryableFetchError') || (err && err.status === 0);
  }

  function joinList(data) {
    var c = getClient();
    if (!c) return Promise.resolve({ ok: false, status: 'not-configured' });
    var email = String(data && data.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 254) return Promise.resolve({ ok: false, status: 'invalid' });
    var row = { email: email, role: (data && data.role) || null, source: (data && data.source) || 'landing' };
    // No .select(): visitors may add a row but never read one back.
    return c.from('signups').insert(row).then(function (res) {
      var err = res && res.error;
      if (!err) return { ok: true, status: 'added' };
      if (err.code === '23505') return { ok: true, status: 'exists' };
      if (err.code === '23514' || err.code === '22001') return { ok: false, status: 'invalid' };
      return { ok: false, status: isNetwork(err) ? 'offline' : 'error' };
    }, function (err) {
      return { ok: false, status: isNetwork(err) ? 'offline' : 'error' };
    });
  }

  function sendLink(emailIn) {
    var c = getClient();
    if (!c) return Promise.resolve({ ok: false, status: 'not-configured' });
    var email = String(emailIn || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 254) return Promise.resolve({ ok: false, status: 'invalid' });
    var back;
    if (root.location) {
      back = root.location.origin + root.location.pathname;
      // Keep where the visitor was heading (an app page behind the beta gate) so the link brings them there.
      var nm = /[?&]next=([^&#]*)/.exec(root.location.search || '');
      if (nm) back += '?next=' + nm[1];
    }
    return c.auth.signInWithOtp({ email: email, options: { emailRedirectTo: back, shouldCreateUser: true } }).then(function (res) {
      var err = res && res.error;
      if (!err) return { ok: true, status: 'sent' };
      var code = err.code || '';
      // Supabase's built-in email only reaches the project's own team, so everyone
      // else gets this until a proper email sender is connected. It also fits a private beta.
      if (code === 'email_address_not_authorized' || code === 'signup_disabled' || code === 'otp_disabled') return { ok: false, status: 'invite-only' };
      if (err.status === 429 || /rate_limit/.test(code)) return { ok: false, status: 'rate-limited' };
      if (code === 'email_address_invalid' || code === 'validation_failed') return { ok: false, status: 'invalid' };
      return { ok: false, status: isNetwork(err) ? 'offline' : 'error' };
    }, function (err) {
      return { ok: false, status: isNetwork(err) ? 'offline' : 'error' };
    });
  }

  function signOut() {
    var c = getClient();
    if (!c) return Promise.resolve({ ok: true, status: 'signed-out' });
    // scope 'local' signs out this browser even if the network call fails.
    return c.auth.signOut({ scope: 'local' }).then(function (res) {
      return res && res.error ? { ok: false, status: 'error' } : { ok: true, status: 'signed-out' };
    }, function () { return { ok: false, status: 'error' }; });
  }

  function getUser() {
    var c = getClient();
    if (!c) return Promise.resolve(null);
    return c.auth.getSession().then(function (res) {
      return (res && res.data && res.data.session && res.data.session.user) || null;
    }, function () { return null; });
  }

  function onChange(fn) {
    var c = getClient();
    if (!c) { fn(null, 'INITIAL_SESSION'); return function () {}; }
    var sub = c.auth.onAuthStateChange(function (event, session) {
      // Run outside the library's lock so handlers may call other auth methods.
      setTimeout(function () { fn(session ? session.user : null, event); }, 0);
    });
    return function () { try { sub.data.subscription.unsubscribe(); } catch (e) {} };
  }

  root.AegisAuth = {
    configured: !!(lib && lib.createClient && cfg.supabaseUrl && cfg.supabaseKey),
    arrivedFromLink: arrivedFromLink,
    linkError: linkError,
    joinList: joinList,
    sendLink: sendLink,
    signOut: signOut,
    getUser: getUser,
    onChange: onChange,
    _client: getClient
  };
  // Create the client now so a sign-in link in the address is picked up straight away.
  getClient();
})(typeof window !== 'undefined' ? window : globalThis);
