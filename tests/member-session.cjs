/*
 * The app pages sit behind the private-beta gate (shared/aegis-gate.js), so
 * browser tests of those pages run as a signed-in member.
 *
 *   const { asMembers } = require('../../tests/member-session.cjs');
 *   const browser = asMembers(await chromium.launch());
 *
 * Every new context or page then starts with a member session saved in the
 * browser (on app pages only; the landing page starts signed out, as a real
 * visitor would), and Supabase's "who is this?" check answers locally with that
 * member. Tests never reach the real Supabase project.
 * Pass { member: false } to newContext/newPage for a signed-out visitor, and
 * { tour: true } for a member who has not seen the first-run tour yet.
 */
'use strict';

const SUPABASE = 'https://iplkxenbxplaxgfscoal.supabase.co';
const USER = { id: '99999999-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'member@example.com', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-12-01T00:00:00Z' };

function session(expiresInSec = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: USER.id, email: USER.email, role: 'authenticated', aud: 'authenticated', exp: now + expiresInSec, iat: now }) + '.c2lnbmF0dXJl';
  return { access_token: token, token_type: 'bearer', expires_in: expiresInSec, expires_at: now + expiresInSec, refresh_token: 'member-refresh', user: USER };
}

/** Save a member session in the browser before any app page script runs (only if none is there). */
async function seed(target, s = session(), opts = {}) {
  await target.addInitScript(({ value, tour }) => {
    try {
      if (/\/landing\//.test(location.pathname)) return;
      if (!localStorage.getItem('aegis-auth')) localStorage.setItem('aegis-auth', value);
      // Members in these tests have already seen the first-run tour (shared/aegis-tour.js),
      // so it does not cover the page; the tour has its own tests with { tour: true }.
      if (!tour) {
        const id = JSON.parse(localStorage.getItem('aegis-auth')).user.id;
        if (!localStorage.getItem('aegis-tour:v1:' + id)) localStorage.setItem('aegis-tour:v1:' + id, '{"how":"test"}');
        if (!localStorage.getItem('aegis-tour:tips:v1:' + id)) localStorage.setItem('aegis-tour:tips:v1:' + id, '{"all":true}');
      }
    } catch (e) {}
  }, { value: JSON.stringify(s), tour: !!opts.tour });
}

/** Answer the gate's check (GET /auth/v1/user) with the member; other Supabase calls fall through. */
async function answerUser(target, status = 200) {
  await target.route(SUPABASE + '/auth/v1/user', (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': req.headers()['access-control-request-headers'] || 'apikey, authorization, x-client-info' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.method() !== 'GET') return route.fallback();
    return route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(status === 200 ? USER : { code: status, msg: 'invalid JWT' }) });
  });
}

async function makeMember(target, opts = {}) { await seed(target, session(), opts); await answerUser(target); }

/** Wrap a Playwright browser so new contexts and pages are signed-in members by default. */
function asMembers(browser) {
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = async (opts = {}) => {
    const { member = true, tour = false, ...rest } = opts;
    const ctx = await newContext(rest);
    if (member) await makeMember(ctx, { tour });
    return ctx;
  };
  browser.newPage = async (opts = {}) => {
    const { member = true, tour = false, ...rest } = opts;
    const page = await newPage(rest);
    if (member) await makeMember(page, { tour });
    return page;
  };
  return browser;
}

module.exports = { asMembers, makeMember, seed, answerUser, session, USER, SUPABASE };
