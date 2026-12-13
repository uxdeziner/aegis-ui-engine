/* AegisUI · Feedback: one short form on every app page.
 * Rating (one tap), what it's about (optional chip), an optional note.
 * Page name and the signed-in member come along automatically; the row is
 * added straight through Supabase's REST API with the member's own session,
 * and row-level security only lets a member add their own feedback. */
(function () {
  'use strict';
  var nav = document.querySelector('nav.aegis-nav');
  var cfg = window.AegisConfig || {};
  if (!nav || !cfg.supabaseUrl || !cfg.supabaseKey) return;
  var FACES = ['Very poor', 'Poor', 'Okay', 'Good', 'Great'];
  var KINDS = [['feature', 'Feature idea'], ['bug', 'Something broke'], ['design', 'Design'], ['other', 'Other']];
  var page = (document.title.split(/[·|—-]/)[0] || 'App').trim().slice(0, 60);

  var P = '<svg class="aegis-nav__ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">';
  var navBtn = document.createElement('button');
  navBtn.type = 'button'; navBtn.className = 'aegis-nav__mini aegis-nav__fb'; navBtn.id = 'aegis-fb-open';
  navBtn.innerHTML = P + '<path d="M4 5h16v11H9l-5 4z"/></svg><span class="aegis-nav__txt">Feedback</span>';
  navBtn.title = 'Feedback';
  var mini = nav.querySelector('.aegis-nav__mini');
  nav.insertBefore(navBtn, mini || null);

  var fab = document.createElement('button');
  fab.type = 'button'; fab.className = 'aegis-fb-fab'; fab.textContent = 'Feedback';
  document.body.appendChild(fab);

  var dlg = document.createElement('dialog');
  dlg.className = 'aegis-fb'; dlg.setAttribute('aria-labelledby', 'aegis-fb-title');
  dlg.innerHTML =
    '<form method="dialog" class="aegis-fb__form" novalidate>' +
      '<h2 id="aegis-fb-title">How is AegisUI working for you?</h2>' +
      '<fieldset class="aegis-fb__rate"><legend>Your experience</legend>' +
        FACES.map(function (l, i) {
          return '<label><input type="radio" name="rating" value="' + (i + 1) + '"><span aria-hidden="true">' + (i + 1) + '</span><span class="aegis-fb__sr">' + (i + 1) + ' of 5, ' + l + '</span></label>';
        }).join('') +
        '<span class="aegis-fb__scale" aria-hidden="true"><span>Poor</span><span>Great</span></span>' +
      '</fieldset>' +
      '<fieldset class="aegis-fb__kinds"><legend>What is it about? <span>(optional)</span></legend>' +
        KINDS.map(function (k) { return '<label><input type="radio" name="kind" value="' + k[0] + '"><span>' + k[1] + '</span></label>'; }).join('') +
      '</fieldset>' +
      '<label class="aegis-fb__note" for="aegis-fb-msg">What should we add or improve? <span>(optional)</span></label>' +
      '<textarea id="aegis-fb-msg" name="message" rows="3" maxlength="2000" placeholder="A feature you want, something that confused you…"></textarea>' +
      '<p class="aegis-fb__status" id="aegis-fb-status" role="status" aria-live="polite"></p>' +
      '<div class="aegis-fb__actions">' +
        '<button type="button" class="aegis-fb__cancel" value="cancel">Cancel</button>' +
        '<button type="submit" class="aegis-fb__send" id="aegis-fb-send">Send feedback</button>' +
      '</div>' +
    '</form>';
  document.body.appendChild(dlg);
  var form = dlg.querySelector('form'), status = dlg.querySelector('#aegis-fb-status'), send = dlg.querySelector('#aegis-fb-send');

  function open() {
    form.reset(); status.textContent = ''; send.disabled = false;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    var first = dlg.querySelector('input[name="rating"]'); if (first) first.focus();
  }
  function close() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  navBtn.addEventListener('click', open);
  fab.addEventListener('click', open);
  dlg.querySelector('.aegis-fb__cancel').addEventListener('click', close);

  function session() {
    try { var s = JSON.parse(localStorage.getItem('aegis-auth')); return s && s.access_token ? s : null; } catch (e) { return null; }
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var r = form.querySelector('input[name="rating"]:checked');
    if (!r) { status.textContent = 'Pick a number from 1 to 5 first.'; form.querySelector('input[name="rating"]').focus(); return; }
    var k = form.querySelector('input[name="kind"]:checked');
    var msg = form.message.value.trim().slice(0, 2000);
    var s = session();
    if (!s) { status.textContent = 'Please sign in again, then send your feedback.'; return; }
    send.disabled = true; status.textContent = 'Sending…';
    fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/feedback', {
      method: 'POST',
      headers: { apikey: cfg.supabaseKey, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ rating: Number(r.value), kind: k ? k.value : null, message: msg || null, page: page })
    }).then(function (res) {
      if (res.ok) { status.textContent = 'Thank you. We read every one.'; setTimeout(close, 1200); return; }
      send.disabled = false;
      status.textContent = res.status === 401 ? 'Your sign-in has expired. Sign in again, then send it.' : 'That did not send. Please try again in a moment.';
    }, function () {
      send.disabled = false;
      status.textContent = 'You seem to be offline. Try again when you are back online.';
    });
  });
  window.AegisFeedback = { open: open };
})();
