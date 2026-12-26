/* AegisUI landing page: theme and accounts (the demos live in home.js)
 * 1. Theme switch (shares the "aegis-theme" key with the other AegisUI pages).
 * 2. Early-access form: validates, then saves through AegisAuth.joinList().
 * 3. Sign in / account: passwordless email link (AegisAuth), signed-in state.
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
  var themeMeta = document.querySelector('meta[name="theme-color"]');
  function syncToggle() {
    var dark = currentTheme() === 'dark';
    toggle.setAttribute('aria-pressed', String(dark));
    if (themeMeta) themeMeta.setAttribute('content', dark ? '#0b1017' : '#ffffff');
  }
  toggle.addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('aegis-theme', next); } catch (e) {}
    syncToggle();
  });
  syncToggle();

  /* ---------------- 2. Early access ---------------- */
  /* Saves to the Supabase "signups" table via shared/aegis-auth.js.
   * submit() resolves to { ok, status }, see aegis-auth.js for the statuses. */
  var AUTH = window.AegisAuth || null;
  var SIGNUP = {
    configured: !!(AUTH && AUTH.configured),
    submit: function (data) {
      if (!AUTH) return Promise.resolve({ ok: false, status: 'not-configured' });
      return AUTH.joinList({ email: data.email, role: data.role, source: 'landing' });
    }
  };
  window.AegisSignup = SIGNUP;

  var form = document.getElementById('signupForm');
  var email = document.getElementById('suEmail');
  var err = document.getElementById('suEmailErr');
  var status = document.getElementById('suStatus');
  var submitBtn = form.querySelector('button[type="submit"]');
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function fieldError(input, errEl, msg) {
    errEl.textContent = msg;
    errEl.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
  function clearOnInput(input, errEl) {
    input.addEventListener('input', function () {
      if (!errEl.hidden) { errEl.hidden = true; input.removeAttribute('aria-invalid'); }
    });
  }
  function setStatus(el, msg, isError) {
    el.textContent = msg;
    el.classList.toggle('is-error', !!isError);
  }
  clearOnInput(email, err);

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    setStatus(status, '');
    var v = email.value.trim();
    if (!v) return fieldError(email, err, 'Enter your email so we can send your invite.');
    if (!EMAIL_RE.test(v)) return fieldError(email, err, 'That email doesn’t look right. Check for typos.');
    submitBtn.disabled = true;
    submitBtn.setAttribute('aria-busy', 'true');
    SIGNUP.submit({ email: v, role: form.role.value }).then(function (res) {
      submitBtn.disabled = false;
      submitBtn.removeAttribute('aria-busy');
      var s = res && res.status;
      if (s === 'added') {
        setStatus(status, 'You’re on the list. We’ll email ' + v + ' when your invite is ready.');
        form.reset();
      } else if (s === 'exists') {
        setStatus(status, v + ' is already on the list. We’ll email you when your invite is ready.');
        form.reset();
      } else if (s === 'invalid') {
        fieldError(email, err, 'That email doesn’t look right. Check for typos.');
      } else if (s === 'not-configured') {
        setStatus(status, 'Sign-up isn’t switched on here yet, so nothing was saved.', true);
      } else if (s === 'offline') {
        setStatus(status, 'We couldn’t reach the server, so nothing was saved. Check your connection and try again.', true);
      } else {
        setStatus(status, 'Something went wrong on our side, so nothing was saved. Please try again in a minute.', true);
      }
    });
  });

  /* ---------------- 3. Sign in / account ---------------- */
  var accountBtn = document.getElementById('accountBtn');
  var accountBtnText = document.getElementById('accountBtnText');
  var dialog = document.getElementById('accountDialog');
  var dialogTitle = document.getElementById('accountTitle');
  var siForm = document.getElementById('signinForm');
  var siEmail = document.getElementById('siEmail');
  var siErr = document.getElementById('siEmailErr');
  var siStatus = document.getElementById('siStatus');
  var siSubmit = siForm.querySelector('button[type="submit"]');
  var sentView = document.getElementById('signinSent');
  var accountView = document.getElementById('accountView');
  var announce = document.getElementById('authAnnounce');
  var currentUser = null;
  clearOnInput(siEmail, siErr);

  if (!AUTH || !AUTH.configured) accountBtn.hidden = true;

  function show(view) {
    siForm.hidden = view !== 'signed-out';
    sentView.hidden = view !== 'sent';
    accountView.hidden = view !== 'signed-in';
    dialogTitle.textContent = view === 'signed-in' ? 'Your AegisUI account' : 'Sign in to AegisUI';
  }
  function focusFirst() {
    var target = !siForm.hidden ? siEmail : !sentView.hidden ? document.getElementById('siAgain') : document.getElementById('signOutBtn');
    target.focus();
  }
  function openDialog(view) {
    show(view || (currentUser ? 'signed-in' : 'signed-out'));
    if (!dialog.open) {
      if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    }
    focusFirst();
  }
  function closeDialog() {
    if (dialog.close) dialog.close(); else dialog.removeAttribute('open');
  }
  function renderAccount(user) {
    currentUser = user;
    var label = user ? 'Account' : 'Sign in';
    accountBtnText.textContent = label;
    accountBtn.setAttribute('aria-label', user ? 'Account, signed in as ' + (user.email || '') : 'Sign in');
    accountBtn.classList.toggle('is-signed-in', !!user);
    var accessCta = document.getElementById('accessCta');
    var openAppBtn = document.getElementById('openAppBtn');
    if (accessCta) accessCta.hidden = !!user;
    if (openAppBtn) openAppBtn.hidden = !user;
    document.getElementById('accountEmail').textContent = user ? user.email || '' : '';
    if (dialog.open) {
      if (user && siForm.hidden === false) show('signed-in');
      if (!user && !accountView.hidden) show('signed-out');
    }
  }

  accountBtn.addEventListener('click', function () { openDialog(); });
  document.getElementById('accountClose').addEventListener('click', closeDialog);
  var focusAfterClose = null;
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) closeDialog(); // click on the backdrop
    var link = e.target.closest && e.target.closest('[data-close]');
    if (link) {
      // Do the jump ourselves: the browser's own jump to #access would run after
      // the dialog closes and drop keyboard focus.
      e.preventDefault();
      focusAfterClose = email;
      closeDialog();
      email.scrollIntoView({ block: 'center', behavior: 'instant' });
      email.focus({ preventScroll: true });
    }
  });
  dialog.addEventListener('close', function () {
    var t = focusAfterClose || accountBtn;
    focusAfterClose = null;
    t.focus();
  });
  document.getElementById('siAgain').addEventListener('click', function () {
    show('signed-out');
    setStatus(siStatus, '');
    siEmail.select();
    siEmail.focus();
  });

  siForm.addEventListener('submit', function (e) {
    e.preventDefault();
    setStatus(siStatus, '');
    var v = siEmail.value.trim();
    if (!v) return fieldError(siEmail, siErr, 'Enter the email you want to sign in with.');
    if (!EMAIL_RE.test(v)) return fieldError(siEmail, siErr, 'That email doesn’t look right. Check for typos.');
    siSubmit.disabled = true;
    siSubmit.setAttribute('aria-busy', 'true');
    AUTH.sendLink(v).then(function (res) {
      siSubmit.disabled = false;
      siSubmit.removeAttribute('aria-busy');
      var s = res && res.status;
      if (s === 'sent') {
        document.getElementById('siSentTo').textContent = v;
        show('sent');
        focusFirst();
      } else if (s === 'invalid') {
        fieldError(siEmail, siErr, 'That email doesn’t look right. Check for typos.');
      } else if (s === 'invite-only') {
        setStatus(siStatus, 'Sign-in is invite-only during the private beta. Join the list on this page and we’ll email your invite.', true);
      } else if (s === 'rate-limited') {
        setStatus(siStatus, 'Too many sign-in emails were sent just now. Please try again in an hour.', true);
      } else if (s === 'offline') {
        setStatus(siStatus, 'We couldn’t reach the server. Check your connection and try again.', true);
      } else {
        setStatus(siStatus, 'Something went wrong sending your link. Please try again in a minute.', true);
      }
    });
  });

  document.getElementById('signOutBtn').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    AUTH.signOut().then(function (res) {
      btn.disabled = false;
      if (res.ok) {
        renderAccount(null);
        closeDialog();
        announce.textContent = 'You’re signed out.';
      }
    });
  });

  /* Visitors sent here by the beta gate on an app page carry ?next=<page>.
     Members go straight back there; everyone else is offered sign-in. Only
     plain relative paths to pages of this site are accepted. */
  var nextMatch = /[?&]next=([^&#]*)/.exec(location.search);
  var nextPage = null;
  if (nextMatch) {
    try { nextPage = decodeURIComponent(nextMatch[1]); } catch (e) { nextPage = null; }
    if (nextPage === '' || /^[?#]/.test(nextPage)) nextPage = 'index.html' + (nextPage || '');
    if (nextPage && (!/^[A-Za-z0-9][\w\-./]*\.html(?:[?#][^\s]*)?$/.test(nextPage) || /\.\.|\/\//.test(nextPage) || /^landing\//.test(nextPage))) nextPage = null;
  }
  var siteRoot = new URL('../', location.href).href;
  if (nextPage) {
    ['openAppBtn', 'accountOpenApp'].forEach(function (id) { var el = document.getElementById(id); if (el) el.setAttribute('href', '../' + nextPage); });
  }
  var tryMoreSignin = document.getElementById('tryMoreSignin');
  if (tryMoreSignin) tryMoreSignin.addEventListener('click', function (e) { e.preventDefault(); openDialog(); });

  if (AUTH && AUTH.configured) {
    var greeted = false;
    var firstState = true;
    AUTH.onChange(function (user, event) {
      renderAccount(user);
      var first = firstState;
      firstState = false;
      if (nextPage && user) {
        location.replace(siteRoot + nextPage);
        return;
      }
      if (nextMatch && !user && first && !AUTH.linkError) {
        openDialog('signed-out');
        setStatus(siStatus, 'AegisUI is in private beta. Sign in with your invited email to open it, or join the list on this page.');
      }
      if (user && AUTH.arrivedFromLink && !greeted && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        greeted = true;
        if (/access_token=/.test(location.hash) && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
        announce.textContent = 'You’re signed in as ' + (user.email || '') + '.';
        openDialog('signed-in');
      }
    });
    if (AUTH.linkError) {
      openDialog('signed-out');
      var expired = /expired|invalid/i.test(AUTH.linkError.code + ' ' + AUTH.linkError.message);
      setStatus(siStatus, expired
        ? 'That sign-in link has expired or was already used. Enter your email and we’ll send a new one.'
        : 'That sign-in link didn’t work. Enter your email and we’ll send a new one.', true);
    }
  }
})();
