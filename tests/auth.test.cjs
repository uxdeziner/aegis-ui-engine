#!/usr/bin/env node
/*
 * Unit tests for shared/aegis-auth.js with a fake Supabase client (no network).
 * Checks every status the landing page maps to copy, that sign-ups are written
 * insert-only (no read-back), and that a failed sign-in link is read from the URL.
 *
 *   node tests/auth.test.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'shared', 'aegis-auth.js'), 'utf8');
const CONFIG = fs.readFileSync(path.join(__dirname, '..', 'shared', 'aegis-config.js'), 'utf8');

function load({ hash = '', insert, otp, signOut } = {}) {
  const calls = { insert: [], otp: [], create: [], replaced: [] };
  const fakeLib = {
    createClient(url, key, opts) {
      calls.create.push({ url, key, opts });
      return {
        from(table) {
          return {
            insert(row) {
              calls.insert.push({ table, row });
              const p = Promise.resolve(typeof insert === 'function' ? insert(row) : (insert || { error: null }));
              // A real query builder has .select(); the module must not call it.
              p.select = () => { throw new Error('signups must never be read back'); };
              return p;
            }
          };
        },
        auth: {
          signInWithOtp(args) { calls.otp.push(args); return typeof otp === 'function' ? otp(args) : Promise.resolve(otp || { data: {}, error: null }); },
          signOut() { return Promise.resolve(signOut || { error: null }); },
          getSession() { return Promise.resolve({ data: { session: null } }); },
          onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
        }
      };
    }
  };
  const win = {
    supabase: fakeLib,
    location: { hash, pathname: '/aegis-ui-engine/landing/', search: '', origin: 'https://uxdeziner.github.io' },
    history: { replaceState: (a, b, url) => calls.replaced.push(url) },
    setTimeout
  };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(CONFIG, ctx);
  vm.runInContext(SRC, ctx);
  return { auth: win.AegisAuth, calls, win };
}

const plain = (v) => JSON.parse(JSON.stringify(v));
let passes = 0, failures = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log('✓ ' + name); }
  catch (e) { failures++; console.log('✗ ' + name + '\n    ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n    ') : e)); }
}

(async () => {
  await test('config: only the public project URL and publishable key are present', () => {
    const { calls } = load();
    assert.strictEqual(calls.create.length, 1);
    assert.match(calls.create[0].url, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
    assert.match(calls.create[0].key, /^sb_publishable_/);
    assert.ok(!/sb_secret_[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(CONFIG), 'a secret key or JWT must never be in the repo');
    assert.strictEqual(calls.create[0].opts.auth.storageKey, 'aegis-auth');
  });

  await test('joinList: lower-cases the email, sends role and source, never reads back', async () => {
    const { auth, calls } = load();
    const r = await auth.joinList({ email: '  Ana@Example.COM ', role: 'designer', source: 'landing' });
    assert.deepStrictEqual(plain(r), { ok: true, status: 'added' });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.insert)), [{ table: 'signups', row: { email: 'ana@example.com', role: 'designer', source: 'landing' } }]);
  });

  await test('joinList: empty role is stored as null', async () => {
    const { auth, calls } = load();
    await auth.joinList({ email: 'a@example.com', role: '' });
    assert.strictEqual(calls.insert[0].row.role, null);
    assert.strictEqual(calls.insert[0].row.source, 'landing');
  });

  await test('joinList: duplicate (23505) counts as already on the list', async () => {
    const { auth } = load({ insert: { error: { code: '23505', message: 'duplicate key' } } });
    assert.deepStrictEqual(plain(await auth.joinList({ email: 'a@example.com' })), { ok: true, status: 'exists' });
  });

  await test('joinList: database format check (23514) is reported as invalid', async () => {
    const { auth } = load({ insert: { error: { code: '23514' } } });
    assert.strictEqual((await auth.joinList({ email: 'a@example.com' })).status, 'invalid');
  });

  await test('joinList: bad email is caught before any request', async () => {
    const { auth, calls } = load();
    assert.strictEqual((await auth.joinList({ email: 'nope' })).status, 'invalid');
    assert.strictEqual(calls.insert.length, 0);
  });

  await test('joinList: network failure is "offline", anything else is "error"', async () => {
    let r = await load({ insert: { error: { code: '', message: 'TypeError: Failed to fetch' } } }).auth.joinList({ email: 'a@example.com' });
    assert.strictEqual(r.status, 'offline');
    r = await load({ insert: { error: { code: '42501', message: 'permission denied' } } }).auth.joinList({ email: 'a@example.com' });
    assert.strictEqual(r.status, 'error');
    r = await load({ insert: () => Promise.reject(new TypeError('Failed to fetch')) }).auth.joinList({ email: 'a@example.com' });
    assert.strictEqual(r.status, 'offline');
  });

  await test('sendLink: asks for a link back to the same page', async () => {
    const { auth, calls } = load();
    const r = await auth.sendLink(' Me@Example.com ');
    assert.deepStrictEqual(plain(r), { ok: true, status: 'sent' });
    assert.strictEqual(calls.otp[0].email, 'me@example.com');
    assert.strictEqual(calls.otp[0].options.emailRedirectTo, 'https://uxdeziner.github.io/aegis-ui-engine/landing/');
  });

  await test('sendLink: maps not-authorised, rate limit, invalid and network errors', async () => {
    const cases = [
      [{ error: { code: 'email_address_not_authorized', status: 400 } }, 'invite-only'],
      [{ error: { code: 'over_email_send_rate_limit', status: 429 } }, 'rate-limited'],
      [{ error: { code: '', status: 429 } }, 'rate-limited'],
      [{ error: { code: 'email_address_invalid', status: 400 } }, 'invalid'],
      [{ error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } }, 'offline'],
      [{ error: { code: 'unexpected_failure', status: 500 } }, 'error']
    ];
    for (const [res, want] of cases) {
      assert.strictEqual((await load({ otp: res }).auth.sendLink('a@example.com')).status, want, JSON.stringify(res));
    }
    assert.strictEqual((await load().auth.sendLink('bad')).status, 'invalid');
  });

  await test('a failed sign-in link is read from the address and removed from it', () => {
    const { auth, calls } = load({ hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired' });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(auth.linkError)), { code: 'otp_expired', message: 'Email link is invalid or has expired' });
    assert.deepStrictEqual(calls.replaced, ['/aegis-ui-engine/landing/']);
    assert.strictEqual(auth.arrivedFromLink, false);
  });

  await test('a successful sign-in link is detected', () => {
    const { auth } = load({ hash: '#access_token=abc&refresh_token=def&type=magiclink' });
    assert.strictEqual(auth.arrivedFromLink, true);
    assert.strictEqual(auth.linkError, null);
  });

  await test('without the library the module reports not-configured instead of throwing', async () => {
    const win = { location: { hash: '', pathname: '/', search: '', origin: 'http://x' }, history: {}, setTimeout };
    win.window = win;
    const ctx = vm.createContext(win);
    vm.runInContext(CONFIG, ctx);
    vm.runInContext(SRC, ctx);
    assert.strictEqual(win.AegisAuth.configured, false);
    assert.strictEqual((await win.AegisAuth.joinList({ email: 'a@example.com' })).status, 'not-configured');
    assert.strictEqual((await win.AegisAuth.sendLink('a@example.com')).status, 'not-configured');
  });

  console.log(`\n${failures ? failures + ' failed, ' : ''}${passes} auth checks passed`);
  process.exit(failures ? 1 : 0);
})();
