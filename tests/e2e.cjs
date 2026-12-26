#!/usr/bin/env node
/*
 * Browser integration tests. Serves the repo under /aegis-ui-engine/ (like a
 * GitHub Pages project site) and drives Chromium with Playwright.
 *
 *   node tests/e2e.cjs            (needs Playwright + Chromium installed locally;
 *                                  they are dev tooling, not a dependency of the app)
 *   SHOTS=dir node tests/e2e.cjs  also saves desktop/mobile screenshots
 *
 * Covers: every page at desktop and mobile (console errors, missing assets,
 * horizontal overflow, shared navigation), theme selection for all 12 presets,
 * state persistence, empty/corrupt storage, cross-tab sync, the Auditor's token
 * baseline, canonical JSON export + Figma Bridge validation, the zip bundle and
 * the Preset Vault → Studio hand-off.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { start } = require('./serve.cjs');
const member = require('./member-session.cjs');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  // CI sets AEGIS_REQUIRE_BROWSER=1 so a missing Playwright fails the job instead of passing silently.
  if (process.env.AEGIS_REQUIRE_BROWSER) {
    console.error('Playwright is required (AEGIS_REQUIRE_BROWSER is set) but could not be loaded.');
    process.exit(2);
  }
  console.log('Playwright is not installed; skipping browser tests. Install it locally (npm i -D playwright) to run them.');
  process.exit(0);
}
const K = require('../shared/aegis-contract.js');
const schema = require('../presets/schema/aegis-tokens.schema.json');
const VAULT = require('../presets/aegis-presets.js');

const PAGES = [
  { path: 'index.html', nav: 'Studio', ready: '#preview-root .ae-app' },
  { path: 'presets/index.html', nav: 'Preset Vault', ready: '#g-stage .g-frame' },
  { path: 'playground/playground.html', nav: 'Playground', ready: '#pg-list li' },
  { path: 'auditor/auditor.html', nav: 'Auditor', ready: '#score-num' },
  { path: 'simulator/simulator.html', nav: 'Simulator', ready: '#ws[data-aegis-theme]' },
  { path: 'figma-plugin/index.html', nav: 'Figma Bridge', ready: '#validate' },
  { path: 'cli/index.html', nav: 'CLI', ready: '#cl-files tr' },
  // Showcase moved out of the menu (its story now lives on the landing page); the page still works.
  { path: 'showcase/showcase.html', nav: 'Showcase', inNav: false, ready: '#main' },
];
const NAV_LABELS = PAGES.filter((p) => p.inNav !== false).map((p) => p.nav);
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } };
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0, passes = 0;
const external = new Set();
async function test(name, fn) {
  try { await fn(); passes++; console.log('✓ ' + name); }
  catch (e) { failures++; console.log('✗ ' + name + '\n    ' + String(e && e.stack ? e.stack.split('\n').slice(0, 8).join('\n    ') : e)); }
}

(async () => {
  const t0 = Date.now();
  const { server, log, base } = await start(0);
  // App pages are members-only (shared/aegis-gate.js): contexts start as a signed-in member unless { member: false }.
  const browser = member.asMembers(await chromium.launch());

  /** New isolated context: external hosts (Google Fonts) are answered locally so runs are deterministic. */
  async function context(vp = 'desktop', extra = {}) {
    const ctx = await browser.newContext({ ...extra, viewport: { width: VIEWPORTS[vp].width, height: VIEWPORTS[vp].height }, isMobile: !!VIEWPORTS[vp].isMobile, hasTouch: !!VIEWPORTS[vp].hasTouch, acceptDownloads: true });
    await ctx.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === '127.0.0.1' || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
      if (u.origin === member.SUPABASE) return route.fallback(); // the member-session check answers these
      external.add(u.hostname);
      return route.fulfill({ status: 200, contentType: /css/.test(u.pathname) || u.hostname === 'fonts.googleapis.com' ? 'text/css' : 'application/octet-stream', body: '' });
    });
    return ctx;
  }
  /** Open a page and collect problems. */
  async function open(ctx, rel) {
    const page = await ctx.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
    page.on('response', (r) => { const u = r.url(); if (u.startsWith(base.replace(/\/aegis-ui-engine\/$/, '')) && r.status() >= 400) problems.push('HTTP ' + r.status() + ' ' + u); });
    page.on('requestfailed', (r) => { if (r.url().startsWith('http://127.0.0.1')) problems.push('failed ' + r.url()); });
    await page.goto(base + rel, { waitUntil: 'load' });
    page.problems = problems;
    return page;
  }
  const noProblems = (page) => assert.deepStrictEqual(page.problems, [], page.problems.join('\n'));

  /* ───────── Every page × viewport: errors, assets, overflow, navigation ───────── */
  for (const vp of Object.keys(VIEWPORTS)) {
    for (const p of PAGES) {
      await test(`${p.path} @ ${vp}: loads under /aegis-ui-engine/ with no errors, no missing assets, no sideways scroll`, async () => {
        const ctx = await context(vp);
        const page = await open(ctx, p.path);
        await page.waitForSelector(p.ready, { state: 'attached', timeout: 8000 });
        await wait(700);
        const nav = await page.evaluate(() => {
          const n = document.querySelector('nav.aegis-nav[aria-label="AegisUI modules"]');
          if (!n) return null;
          const links = Array.from(n.querySelectorAll('a'));
          return { labels: links.map((a) => a.textContent.trim()), current: links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent.trim()), hrefs: links.map((a) => a.href), rawHrefs: links.map((a) => a.getAttribute('href')), first: document.body.firstElementChild && document.body.firstElementChild.tagName };
        });
        assert.ok(nav, 'shared navigation missing');
        assert.deepStrictEqual(nav.labels, NAV_LABELS);
        assert.deepStrictEqual(nav.current, p.inNav === false ? [] : [p.nav], 'aria-current should mark exactly the current module');
        nav.rawHrefs.forEach((h) => assert.ok(!/^(\/|https?:)/.test(h), 'nav link is not relative: ' + h));
        for (const h of nav.hrefs) { const r = await page.request.get(h); assert.strictEqual(r.status(), 200, 'nav link broken: ' + h); }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 1, 'page scrolls sideways by ' + overflow + 'px');
        const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('nav.aegis-nav a')).filter((a) => { const r = a.getBoundingClientRect(); return r.right > window.innerWidth + 0.5 || r.left < -0.5 || r.width < 24 || r.height < 24; }).map((a) => a.textContent.trim()));
        assert.deepStrictEqual(clipped, [], 'nav links off-screen or under 24px: ' + clipped.join(', '));
        const navBox = await page.locator('nav.aegis-nav').boundingBox();
        assert.ok(navBox && navBox.y < 5 && navBox.height >= 40, 'nav is not at the top of the page');
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${p.nav.toLowerCase().replace(/\s+/g, '-')}-${vp}.png`) }); }
        noProblems(page);
        await ctx.close();
      });
    }
  }

  await test('navigation: keyboard order (skip link, then modules) and links move between modules', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html');
    await page.keyboard.press('Tab');
    assert.match(await page.evaluate(() => document.activeElement.textContent.trim()), /Skip to/);
    await page.keyboard.press('Tab');
    assert.strictEqual(await page.evaluate(() => document.activeElement.textContent.trim()), 'Studio');
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.notStrictEqual(outline, 'none', 'nav link has no visible focus outline');
    await page.click('nav.aegis-nav >> text=Auditor');
    await page.waitForURL(/auditor\/auditor\.html$/);
    await page.click('nav.aegis-nav >> text=Figma Bridge');
    await page.waitForURL(/figma-plugin\/index\.html$/);
    await page.click('nav.aegis-nav >> text=Preset Vault');
    await page.waitForURL(/presets\/index\.html/);
    await page.click('nav.aegis-nav >> text=Simulator');
    await page.waitForURL(/simulator\/simulator\.html$/);
    await page.click('nav.aegis-nav >> text=Playground');
    await page.waitForURL(/playground\/playground\.html/);
    await page.click('nav.aegis-nav >> text=CLI');
    await page.waitForURL(/cli\/index\.html/);
    await page.click('nav.aegis-nav >> text=Studio');
    await page.waitForURL(/aegis-ui-engine\/index\.html$/);
    noProblems(page);
    await ctx.close();
  });

  /* ───────── Studio: theme selection + persistence ───────── */
  await test('Studio: all 12 presets apply (name, brand fill, default mode, baseline) with no errors', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html');
    const opts = await page.$$eval('#ds-preset optgroup:nth-of-type(2) option', (os) => os.map((o) => o.value));
    assert.strictEqual(opts.length, 12, 'preset menu lists ' + opts.length + ' AegisUI presets');
    for (const v of opts) {
      const id = v.slice(6);
      const doc = VAULT.get(id);
      await page.selectOption('#ds-preset', v);
      await wait(120);
      const got = await page.evaluate(() => ({ name: document.querySelector('#ds-name').value, primary: window.Aegis.app.state.color.primary, mode: document.querySelector('#preview-root').dataset.mode, key: window.Aegis.app.presetKey, audit: window.Aegis.app.tokens.audit.every((r) => r.pass) }));
      assert.strictEqual(got.name, doc.meta.name);
      assert.strictEqual(got.primary, K.resolvePath(doc, 'semantic.color.brand.default', 'light'));
      assert.strictEqual(got.mode, doc.meta.defaultMode, id + ' preview mode');
      assert.strictEqual(got.key, v);
      assert.ok(got.audit, id + ' fails the Studio contrast audit');
    }
    await wait(600);
    const rec = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), K.BASELINE_KEY);
    assert.strictEqual(rec.presetId, opts[opts.length - 1].slice(6));
    assert.deepStrictEqual(K.validateForPlugin(rec.doc), []);
    noProblems(page);
    await ctx.close();
  });

  await test('Studio: settings persist across reloads (preset, edits, preview mode)', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html');
    await page.selectOption('#ds-preset', 'vault:fintech-terminal');
    await wait(400);
    await page.reload(); await page.waitForSelector('#preview-root .ae-app');
    assert.strictEqual(await page.inputValue('#ds-preset'), 'vault:fintech-terminal');
    assert.strictEqual(await page.inputValue('#ds-name'), 'Fintech Terminal');
    assert.strictEqual(await page.getAttribute('#preview-root', 'data-mode'), 'dark');
    await page.fill('#ds-name', 'Terminal Edited');
    await page.fill('#c-primary-hex', '#0f766e');
    await wait(500);
    await page.reload(); await page.waitForSelector('#preview-root .ae-app');
    assert.strictEqual(await page.inputValue('#ds-name'), 'Terminal Edited');
    assert.strictEqual(await page.inputValue('#c-primary-hex'), '#0f766e');
    assert.strictEqual(await page.inputValue('#ds-preset'), 'custom', 'edited preset should read as Custom');
    noProblems(page);
    await ctx.close();
  });

  await test('Studio + Auditor: empty and corrupt storage fall back safely', async () => {
    const ctx = await context();
    const page = await open(ctx, 'auditor/auditor.html');
    await page.waitForSelector('#baseline-info');
    assert.match(await page.textContent('#baseline-info'), /No active tokens/);
    assert.ok(!(await page.isVisible('#baseline-clear')), 'clear button shown without corrupt storage');
    await page.evaluate((k) => { localStorage.setItem(k, '{broken'); localStorage.setItem('aegisui:v1', '{oops'); localStorage.setItem('aegisui:prefs:v1', '{"fmt":"nope","tab":42,"panelW":"wide"}'); }, K.BASELINE_KEY);
    await page.reload(); await page.waitForSelector('#baseline-info');
    assert.match(await page.textContent('#baseline-info'), /ignored/);
    assert.ok(await page.isVisible('#baseline-clear'));
    await page.click('#baseline-clear');
    assert.match(await page.textContent('#baseline-info'), /No active tokens/);
    assert.ok(!(await page.isVisible('#baseline-clear')), 'clear button still shown after clearing');
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await studio.waitForSelector('.toast');
    const toasts = await studio.$$eval('.toast', (t) => t.map((x) => x.textContent));
    assert.ok(toasts.some((t) => /unreadable/.test(t)), 'no recovery notice: ' + toasts.join(' | '));
    assert.strictEqual(await studio.inputValue('#ds-name'), 'Aegis');
    assert.strictEqual(await studio.getAttribute('#tab-preview', 'aria-selected'), 'true');
    await wait(600);
    assert.strictEqual(await studio.evaluate((k) => JSON.parse(localStorage.getItem(k)).schema, K.BASELINE_KEY), 'aegis-active-tokens@1', 'Studio did not rewrite the baseline');
    noProblems(page); noProblems(studio);
    await ctx.close();
  });

  await test('cross-tab: a preset chosen in one Studio tab updates another Studio tab and the Auditor', async () => {
    const ctx = await context();
    const a = await open(ctx, 'index.html');
    const b = await open(ctx, 'index.html');
    const aud = await open(ctx, 'auditor/auditor.html');
    await a.waitForSelector('#preview-root .ae-app'); await b.waitForSelector('#preview-root .ae-app');
    await a.selectOption('#ds-preset', 'vault:legal-slate');
    await b.waitForFunction(() => document.querySelector('#ds-name').value === 'Legal & Compliance Slate', null, { timeout: 4000 });
    await aud.waitForFunction(() => /Legal & Compliance Slate/.test(document.querySelector('#baseline-info').textContent), null, { timeout: 4000 });
    assert.match(await aud.textContent('#baseline-info'), /seeded from legal-slate/);
    noProblems(a); noProblems(b); noProblems(aud);
    await ctx.close();
  });

  /* ───────── Auditor baseline ───────── */
  await test('Auditor validates against the active baseline and renders with its tokens', async () => {
    const ctx = await context();
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await wait(600);
    const expected = await studio.evaluate(() => { const d = window.Aegis.app.canonicalDoc(); return window.AegisContract.resolvePath(d, 'semantic.color.fg.default', 'light'); });
    const aud = await open(ctx, 'auditor/auditor.html');
    await aud.waitForSelector('#baseline-info');
    const src = '<!doctype html><html lang="en"><head><title>T</title><style>.a{color:var(--aegis-fg-default);background:var(--ae-color-surface)}.b{color:#ff00aa}.c{color:var(--aegis-nope)}</style></head><body><main><h1 class="a">Hello</h1><p class="b">Pink</p><p class="c">Missing</p></main></body></html>';
    const run = () => aud.evaluate(async (s) => {
      const frame = document.querySelector('#sandbox');
      const r = await window.AegisAuditor.runAuditOn(s, frame);
      const h1 = frame.contentDocument.querySelector('h1');
      return { titles: r.issues.map((i) => i.title), color: getComputedStyle(h1).color, tokens: r.scores.tokens };
    }, src);
    const withBl = await run();
    assert.ok(withBl.titles.includes('Colors outside the active token baseline'), withBl.titles.join(' | '));
    assert.ok(withBl.titles.includes('Token not in the active baseline'), 'unknown --aegis- token not reported');
    assert.ok(!withBl.titles.includes('Undefined custom property'), 'baseline tokens reported as undefined');
    const rgb = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
    assert.strictEqual(withBl.color, rgb(expected), 'sandbox did not render with the baseline tokens');
    await aud.selectOption('#baseline-mode', 'none');
    const without = await run();
    assert.ok(!without.titles.some((t) => /baseline/i.test(t)), 'baseline checks still active with mode "none"');
    assert.ok(without.titles.includes('Undefined custom property'));
    await aud.reload(); await aud.waitForSelector('#baseline-info');
    assert.strictEqual(await aud.inputValue('#baseline-mode'), 'none', 'baseline mode not remembered');
    noProblems(studio); noProblems(aud);
    await ctx.close();
  });

  /* ───────── Exports + Figma Bridge ───────── */
  await test('Studio exports aegis-tokens.json that passes plugin validation and the schema; old exports remain', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html');
    await page.selectOption('#ds-preset', 'vault:gov-accessible');
    await page.click('#tab-export');
    const files = await page.$$eval('#export-files [data-exp]', (b) => b.map((x) => x.querySelector('.file-btn__name').textContent));
    assert.deepStrictEqual(files, ['variables.css', 'tokens.json', 'aegis-tokens.json', 'aegis.config.json']);
    await page.click('[data-exp="canonical"]');
    const doc = JSON.parse(await page.textContent('#exp-output'));
    assert.deepStrictEqual(K.validateForPlugin(doc), []);
    assert.deepStrictEqual(K.validateSchema(doc, schema), []);
    assert.ok(doc.meta.tags.includes('preset:gov-accessible'));
    await page.click('[data-exp="css"]');
    assert.match(await page.textContent('#exp-output'), /--ga-color-bg:/);
    await page.click('[data-exp="json"]');
    assert.ok(JSON.parse(await page.textContent('#exp-output')).semantic, 'DTCG export changed shape');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-zip')]);
    const buf = fs.readFileSync(await dl.path());
    ['README.md', 'styles/variables.css', 'tokens/tokens.json', 'tokens/aegis-tokens.json', 'CLAUDE.md', '.cursorrules', 'AGENTS.md', 'SYSTEM_PROMPT.md', 'aegis.config.json']
      .forEach((f) => assert.ok(buf.includes(Buffer.from('-design-system/' + f)), 'zip is missing ' + f));
    noProblems(page);
    await ctx.close();
  });

  await test('Figma Bridge validates the active Studio tokens (plugin checks + schema over HTTP) and rejects bad input', async () => {
    const ctx = await context();
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await wait(600);
    const page = await open(ctx, 'figma-plugin/index.html');
    await page.click('#use-active');
    await page.waitForSelector('#results h3');
    const text = await page.textContent('#results');
    assert.match(text, /Ready for the plugin/);
    assert.match(text, /Schema check passed/);
    await page.fill('#json-input', '{"aegis":{"format":"aegis-tokens","version":"1.0.0"},"meta":{"id":"x","name":"X"},"modes":["light"],"tokens":{"primitive":{},"semantic":{"a":{"$type":"color","$value":"{primitive.nope}"}}}}');
    await page.click('#validate');
    await page.waitForFunction(() => /reject/.test(document.querySelector('#results').textContent));
    assert.match(await page.textContent('#results'), /Unresolved alias \{primitive\.nope\}/);
    await page.fill('#json-input', 'not json');
    await page.click('#validate');
    assert.match(await page.textContent('#results'), /Not valid JSON/);
    noProblems(studio); noProblems(page);
    await ctx.close();
  });

  await test('Preset Vault "Open in Studio" seeds the Studio from the chosen preset', async () => {
    const ctx = await context();
    const page = await open(ctx, 'presets/index.html#theme=healthcare-clean&mode=light&view=dashboard');
    await page.waitForSelector('#g-stage .g-frame');
    assert.match(await page.getAttribute('#g-open-studio', 'href'), /^\.\.\/index\.html\?preset=healthcare-clean$/);
    await page.click('#g-open-studio');
    await page.waitForSelector('#preview-root .ae-app');
    await page.waitForFunction(() => document.querySelector('#ds-name').value === 'Healthcare Clean');
    assert.ok(!/preset=/.test(page.url()), 'query parameter left in the URL');
    noProblems(page);
    await ctx.close();
  });

  await test('Studio: unknown ?preset= is reported, not applied', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html?preset=does-not-exist');
    await page.waitForSelector('.toast');
    assert.match((await page.$$eval('.toast', (t) => t.map((x) => x.textContent))).join(' '), /Unknown preset/);
    assert.strictEqual(await page.inputValue('#ds-name'), 'Aegis');
    noProblems(page);
    await ctx.close();
  });

  await test('Studio: saved state naming a preset that no longer exists loads as Custom', async () => {
    const ctx = await context();
    const page = await open(ctx, 'index.html');
    await page.evaluate(() => localStorage.setItem('aegisui:v1', JSON.stringify({ name: 'Stale', _preset: 'vault:retired-theme', source: { presetId: 'retired-theme' } })));
    await page.reload(); await page.waitForSelector('#preview-root .ae-app');
    assert.strictEqual(await page.inputValue('#ds-name'), 'Stale');
    assert.strictEqual(await page.inputValue('#ds-preset'), 'custom');
    noProblems(page);
    await ctx.close();
  });

  await test('Preset Vault mobile: the preset drawer opens below the top bar, not under it', async () => {
    const ctx = await context('mobile');
    const page = await open(ctx, 'presets/index.html');
    await page.waitForSelector('#g-stage .g-frame');
    await page.click('#g-menu');
    const gap = await page.evaluate(() => document.querySelector('#g-sidebar').getBoundingClientRect().top - document.querySelector('.g-topbar').getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap) <= 1, 'drawer is offset from the top bar by ' + gap + 'px');
    assert.strictEqual(await page.getAttribute('#g-menu', 'aria-expanded'), 'true');
    noProblems(page);
    await ctx.close();
  });

  await test('Simulator reads the canonical active tokens (aegis:active-tokens:v1) and follows changes from other tabs', async () => {
    const ctx = await context();
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await studio.selectOption('#ds-preset', 'vault:fintech-terminal');
    await studio.waitForFunction((k) => { try { return JSON.parse(localStorage.getItem(k)).presetId === 'fintech-terminal'; } catch (e) { return false; } }, K.BASELINE_KEY);
    const sim = await open(ctx, 'simulator/simulator.html');
    await sim.waitForSelector('#ws[data-aegis-theme]');
    const p1 = await sim.evaluate(() => window.AegisSimulator.getPreset());
    assert.deepStrictEqual([p1.id, p1.mode, p1.source], ['fintech-terminal', 'dark', 'active-tokens']);
    assert.strictEqual(await sim.getAttribute('#ws', 'data-aegis-theme'), 'fintech-terminal');
    await studio.selectOption('#ds-preset', 'vault:healthcare-clean');
    await sim.waitForFunction(() => document.querySelector('#ws').getAttribute('data-aegis-theme') === 'healthcare-clean', null, { timeout: 4000 });
    assert.strictEqual((await sim.evaluate(() => window.AegisSimulator.getPreset())).source, 'active-tokens');
    // A Studio system not seeded from a preset, or a corrupt record, falls back safely.
    await studio.evaluate((k) => localStorage.setItem(k, '{corrupt'), K.BASELINE_KEY);
    await sim.reload(); await sim.waitForSelector('#ws[data-aegis-theme]');
    assert.strictEqual((await sim.evaluate(() => window.AegisSimulator.getPreset())).source, 'default');
    noProblems(studio); noProblems(sim);
    await ctx.close();
  });

  await test('Playground reads the canonical active tokens, follows other tabs, and a newer pick in the Playground wins', async () => {
    const ctx = await context();
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await studio.selectOption('#ds-preset', 'vault:fintech-terminal');
    await studio.waitForFunction((k) => { try { return JSON.parse(localStorage.getItem(k)).presetId === 'fintech-terminal'; } catch (e) { return false; } }, K.BASELINE_KEY);
    const pg = await open(ctx, 'playground/playground.html');
    await pg.waitForSelector('#pg-list li');
    let st = await pg.evaluate(() => window.AegisPlayground.getState());
    assert.deepStrictEqual([st.preset, st.mode], ['fintech-terminal', 'dark']);
    assert.match(await pg.textContent('#pg-preset-note'), /inherited from active Studio tokens/);
    assert.strictEqual(await pg.getAttribute('html', 'data-aegis-theme'), 'fintech-terminal');
    // Studio changes in another tab are followed live.
    await studio.selectOption('#ds-preset', 'vault:healthcare-clean');
    await pg.waitForFunction(() => window.AegisPlayground.getState().preset === 'healthcare-clean', null, { timeout: 4000 });
    // A pick made in the Playground afterwards survives a reload (newest choice wins) and drops the "inherited" note.
    await pg.selectOption('#pg-preset', 'legal-slate');
    assert.doesNotMatch(await pg.textContent('#pg-preset-note'), /inherited/);
    await pg.reload(); await pg.waitForSelector('#pg-list li');
    assert.strictEqual((await pg.evaluate(() => window.AegisPlayground.getState())).preset, 'legal-slate');
    // A later Studio choice wins again on the next load.
    await studio.selectOption('#ds-preset', 'vault:gov-accessible');
    await pg.waitForFunction(() => window.AegisPlayground.getState().preset === 'gov-accessible', null, { timeout: 4000 });
    await pg.reload(); await pg.waitForSelector('#pg-list li');
    assert.strictEqual((await pg.evaluate(() => window.AegisPlayground.getState())).preset, 'gov-accessible');
    // The Playground never writes the canonical record, and a corrupt record falls back safely.
    assert.strictEqual(await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).origin, K.BASELINE_KEY), 'studio');
    await pg.evaluate(() => localStorage.removeItem('aegisui:playground:v1'));
    await studio.evaluate((k) => localStorage.setItem(k, '{corrupt'), K.BASELINE_KEY);
    await pg.reload(); await pg.waitForSelector('#pg-list li');
    assert.strictEqual((await pg.evaluate(() => window.AegisPlayground.getState())).preset, 'enterprise-saas');
    noProblems(studio); noProblems(pg);
    await ctx.close();
  });

  await test('CLI page: builds the command, shows the CLI\'s exact dry-run output, validates the folder like the CLI', async () => {
    const { execFileSync } = require('child_process');
    const os = require('os');
    const ctx = await context();
    const page = await open(ctx, 'cli/index.html?preset=fintech');
    await page.waitForSelector('#cl-files tr');
    assert.strictEqual(await page.getAttribute('html', 'data-aegis-theme'), 'fintech-terminal');
    assert.strictEqual(await page.textContent('#cl-cmd'), 'node cli/aegis-init.js --preset=fintech-terminal --out=./my-app');
    await page.fill('#cl-out', './apps/trading');
    await page.check('#cl-mode input[value="light"]');
    await page.check('#cl-nofonts');
    await page.check('#cl-dry');
    const cmd = await page.textContent('#cl-cmd');
    assert.strictEqual(cmd, 'node cli/aegis-init.js --preset=fintech-terminal --out=./apps/trading --mode=light --no-fonts --dry-run');
    // Run the same command for real (dry run) and compare with what the page shows.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cli-page-'));
    const real = execFileSync(process.execPath, [path.join(__dirname, '..', 'cli', 'aegis-init.js')].concat(cmd.split(' ').slice(2)), { cwd: tmp, encoding: 'utf8' }).trimEnd();
    fs.rmSync(tmp, { recursive: true, force: true });
    const shown = (await page.textContent('#cl-term')).split('\n').slice(1).join('\n');
    assert.strictEqual(shown, real);
    assert.strictEqual(await page.textContent('#cl-exit'), 'Exit 0');
    // Invalid folders get the CLI's own message and exit code.
    for (const [bad, re] of [['../outside', /must not contain "\.\." segments/], ['/etc/app', /must be inside the current directory/], ['', /--out is required/]]) {
      await page.fill('#cl-out', bad);
      assert.match(await page.textContent('#cl-term'), re);
      assert.strictEqual(await page.textContent('#cl-exit'), 'Exit 1');
      assert.strictEqual(await page.getAttribute('#cl-out', 'aria-invalid'), 'true');
    }
    // Aliases resolve, unknown ids don't, and the page writes no storage (the sign-in session is the gate's, not the page's).
    assert.deepStrictEqual(await page.evaluate(() => [window.AegisCliPage.resolveId('gov'), window.AegisCliPage.resolveId('nope')]), ['gov-accessible', null]);
    assert.deepStrictEqual(await page.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'aegis-auth' && !k.startsWith('aegis-tour:'))), []);
    noProblems(page);
    await ctx.close();
  });

  await test('CLI page starts on the preset behind the active Studio tokens', async () => {
    const ctx = await context();
    const studio = await open(ctx, 'index.html');
    await studio.waitForSelector('#preview-root .ae-app');
    await studio.selectOption('#ds-preset', 'vault:developer-console');
    await studio.waitForFunction((k) => { try { return JSON.parse(localStorage.getItem(k)).presetId === 'developer-console'; } catch (e) { return false; } }, K.BASELINE_KEY);
    const page = await open(ctx, 'cli/index.html');
    await page.waitForSelector('#cl-files tr');
    const st = await page.evaluate(() => window.AegisCliPage.getState());
    assert.deepStrictEqual([st.preset, st.source], ['developer-console', 'active-tokens']);
    assert.match(await page.textContent('#cl-preset-help'), /from your active Studio tokens/);
    noProblems(studio); noProblems(page);
    await ctx.close();
  });

  /* ───────── Landing page (private beta; not a module, so no shared module nav) ───────── */
  /** In-page: every visible text run in <main> must meet WCAG AA against its painted background. */
  const contrastScan = (sel) => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const bgOf = (el) => {
      const stack = [];
      for (let n = el; n; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return null; // gradients/images: skip
        const c = parse(cs.backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = stack.length - 1; i >= 0; i--) out = blend(stack[i], out);
      return out;
    };
    const bad = [];
    const walker = document.createTreeWalker(document.querySelector(sel || 'main'), NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      if (!walker.currentNode.textContent.trim() || seen.has(el)) continue;
      seen.add(el);
      if (el.closest('[aria-hidden="true"], .lp-scale__list') || !el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
      const bg = bgOf(el); if (!bg) continue;
      const fg = blend(parse(cs.color), bg);
      const L1 = lum(fg), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(cs.fontSize), weight = +cs.fontWeight || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.01) bad.push(`${ratio.toFixed(2)}:1 "${walker.currentNode.textContent.trim().slice(0, 40)}" (${el.className || el.tagName})`);
    }
    return bad;
  };

  for (const vp of Object.keys(VIEWPORTS)) {
    await test(`landing/index.html @ ${vp}: loads with no errors or missing assets, no sideways scroll, AA text contrast in light and dark`, async () => {
      const ctx = await context(vp);
      const page = await open(ctx, 'landing/index.html');
      await page.waitForSelector('#cssLines span', { timeout: 8000 });
      await wait(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, 'page scrolls sideways by ' + overflow + 'px');
      assert.strictEqual(await page.locator('h1').count(), 1);
      assert.strictEqual(await page.getAttribute('meta[name="robots"]', 'content'), 'noindex, nofollow', 'beta page should stay out of search until launch');
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        await wait(500); // let colour transitions (120–220ms) finish before measuring
        const bad = await page.evaluate(contrastScan);
        assert.deepStrictEqual(bad, [], `${theme}: text below WCAG AA:\n` + bad.join('\n'));
      }
      await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
      for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.href).filter((h) => !h.includes('#')))) {
        const r = await page.request.get(href); assert.strictEqual(r.status(), 200, 'link broken: ' + href);
      }
      for (const k of await page.$$eval('[data-clip]', (bs) => bs.map((b) => b.dataset.clip))) {
        for (const ext of ['mp4', 'jpg']) assert.strictEqual((await page.request.get(base + `landing/media/tour/${k}.${ext}`)).status(), 200, `tour ${k}.${ext} missing`);
      }
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(SHOTS, `landing-${vp}-full.png`), fullPage: true });
        await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
        await wait(500);
        await page.screenshot({ path: path.join(SHOTS, `landing-${vp}-dark-full.png`), fullPage: true });
      }
      noProblems(page);
      await ctx.close();
    });
  }

  await test('landing: starts light whatever the system prefers; the switch turns it dark and is remembered', async () => {
    const ctx = await context('desktop', { colorScheme: 'dark' });
    const page = await open(ctx, 'landing/index.html');
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.strictEqual(await bg(), 'rgb(255, 255, 255)');
    assert.strictEqual(await page.getAttribute('#themeToggle', 'aria-pressed'), 'false');
    await page.click('#themeToggle');
    assert.strictEqual(await bg(), 'rgb(11, 16, 23)');
    await page.reload();
    assert.strictEqual(await page.getAttribute('#themeToggle', 'aria-pressed'), 'true');
    assert.strictEqual(await bg(), 'rgb(11, 16, 23)');
    noProblems(page);
    await ctx.close();
  });

  await test('landing: the colour picker runs the real engine; presets, typed hex and bad input all behave', async () => {
    const ctx = await context();
    const page = await open(ctx, 'landing/index.html');
    await page.waitForSelector('#cssLines span');
    assert.strictEqual(await page.locator('#scaleList span').count(), 11);
    assert.strictEqual(await page.textContent('#checksNum'), '32 of 32');
    const primary = () => page.evaluate(() => getComputedStyle(document.getElementById('miniLight')).getPropertyValue('--t-primary').trim());
    const before = await primary();
    await page.click('.lp-preset[data-hex="#7c3aed"]');
    assert.strictEqual(await page.inputValue('#brandHex'), '#7c3aed');
    assert.strictEqual(await page.getAttribute('.lp-preset[data-hex="#7c3aed"]', 'aria-pressed'), 'true');
    assert.notStrictEqual(await primary(), before, 'preview did not repaint');
    assert.strictEqual(await page.textContent('#cssName'), 'violet');
    assert.match(await page.textContent('#cssLines'), /--ae-primary-600: #7c3aed;/);
    await page.fill('#brandHex', '0f766e');
    await page.waitForFunction(() => document.querySelector('.lp-preset[data-hex="#0f766e"]').getAttribute('aria-pressed') === 'true');
    await page.fill('#brandHex', '#zzz');
    await page.dispatchEvent('#brandHex', 'change');
    assert.strictEqual(await page.getAttribute('#brandHex', 'aria-invalid'), 'true');
    assert.match(await page.textContent('#brandHexHelp'), /isn.t a hex colour/);
    noProblems(page);
    await ctx.close();
  });

  await test('landing: claims match the product (variable count, CLAUDE.md lines, the 67 to 99 Auditor fix)', async () => {
    const ctx = await context();
    const page = await open(ctx, 'landing/index.html');
    await page.waitForSelector('#cssLines span');
    await page.addScriptTag({ url: base + 'js/compiler.js' });
    const got = await page.evaluate(() => {
      const A = window.Aegis, tk = A.tokens.build(A.tokens.DEFAULT_STATE), md = A.compiler.claudeMd(tk);
      return { vars: new Set(A.tokens.toCSS(tk).match(/--[\w-]+(?=\s*:)/g)).size, title: document.getElementById('system-title').textContent, missing: Array.from(document.querySelectorAll('#ruleLines span')).map((s) => s.textContent).filter((t) => !md.includes(t)) };
    });
    assert.ok(got.title.startsWith(got.vars + ' variables'), `engine writes ${got.vars} variables, page says "${got.title}"`);
    assert.deepStrictEqual(got.missing, [], 'rule lines not in the generated CLAUDE.md');
    const aud = await open(ctx, 'auditor/auditor.html');
    await aud.fill('#code', '<style>\n.card{background:#fff;border-radius:13px;padding:22px;width:320px;font-family:Poppins;box-shadow:0 0 25px rgba(120,60,255,.35)}\n.t{color:#b9b9c6;font-size:13px}\n.p{color:#a78bfa;font-size:34px;font-weight:800}\n.b{background:linear-gradient(90deg,#c084fc,#f0abfc);color:#fff;padding:11px 19px;border-radius:50px;margin-top:17px;cursor:pointer}\n.i{border:1px solid #eee;padding:9px;border-radius:7px;color:#ccc;outline:none;margin-top:15px}\n</style>\n<div class="card">\n<div class="t">Pro plan</div>\n<div class="p">$24</div>\n<input class="i" placeholder="Work email">\n<div class="b" onclick="buy()">Start now</div>\n</div>\n');
    await aud.click('#run-audit');
    await aud.waitForFunction(() => document.getElementById('score-num').textContent.trim() === '67', null, { timeout: 8000 });
    await aud.click('#refactor-btn');
    await aud.waitForFunction(() => document.getElementById('rf-before').textContent.trim() === '67' && document.getElementById('rf-after').textContent.trim() === '99', null, { timeout: 8000 });
    noProblems(page);
    await ctx.close();
  });

  await test('landing: tour, one-click fix, accessibility views and savings estimate work; no sideways scroll', async () => {
    for (const vp of Object.keys(VIEWPORTS)) {
      const ctx = await context(vp);
      const page = await open(ctx, 'landing/index.html');
      const video = page.locator('#tourVideo');
      assert.strictEqual(await video.evaluate((v) => v.paused), true, 'video plays before it is in view');
      await video.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => { const v = document.getElementById('tourVideo'); return !v.paused && v.currentTime > 0; }, null, { timeout: 8000 });
      await page.click('[data-clip="figma"]');
      await page.waitForFunction(() => { const v = document.getElementById('tourVideo'); return /figma\.mp4$/.test(v.currentSrc) && v.currentTime > 0; }, null, { timeout: 8000 });
      assert.match(await page.textContent('#tourNote'), /Figma/);
      await video.evaluate((v) => { v.currentTime = v.duration - 0.2; });
      await page.waitForFunction(() => document.querySelector('[data-clip="code"]').getAttribute('aria-pressed') === 'true', null, { timeout: 8000 });
      await page.waitForFunction(() => !document.getElementById('tourVideo').paused);
      await video.evaluate((v) => v.pause());
      await page.evaluate(() => window.scrollTo(0, 0)); await wait(300);
      await video.scrollIntoViewIfNeeded(); await wait(400);
      assert.strictEqual(await video.evaluate((v) => v.paused), true, 'a clip the visitor paused must stay paused');

      await page.click('#fixBtn');
      assert.strictEqual(await page.textContent('#fixScore'), '99');
      assert.ok(await page.isVisible('text=What it fixed'));
      assert.ok(!(await page.isVisible('text=What it found')));
      await page.click('#fixBtn');
      assert.strictEqual(await page.textContent('#fixScore'), '67');

      for (const v of await page.$$eval('button[data-view]', (bs) => bs.map((b) => b.dataset.view))) {
        await page.click(`button[data-view="${v}"]`);
        const over = await page.evaluate(() => { const d = document.getElementById('seeDemo'); return Math.max(d.scrollWidth - d.clientWidth, document.documentElement.scrollWidth - window.innerWidth); });
        assert.ok(over <= 1, `${vp}: "${v}" view overflows by ${over}px`);
      }

      assert.strictEqual(await page.textContent('#hoursBack'), '805');
      await page.click('[data-people="100"]');
      assert.strictEqual(await page.textContent('#hoursBack'), '8,050');
      await page.fill('#calc-cut', '50');
      assert.strictEqual(await page.textContent('#hoursBack'), '11,500');
      assert.match(await page.textContent('#savings'), /not a measured result/);
      noProblems(page);
      await ctx.close();
    }
    const ctx = await context('desktop', { reducedMotion: 'reduce' });
    const page = await open(ctx, 'landing/index.html');
    await page.locator('#tourVideo').scrollIntoViewIfNeeded(); await wait(500);
    assert.strictEqual(await page.locator('#tourVideo').evaluate((v) => v.paused), true, 'reduced motion: nothing plays by itself');
    await ctx.close();
  });

  /* Supabase is mocked: tests never touch the real project. */
  const SUPABASE = 'https://iplkxenbxplaxgfscoal.supabase.co';
  /** Route Supabase calls to handlers keyed "METHOD /path". A handler returns { status, body } or 'abort'. */
  async function mockSupabase(page, handlers) {
    const seen = [];
    await page.route(SUPABASE + '/**', async (route) => {
      const req = route.request();
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': req.headers()['access-control-request-headers'] || 'apikey, authorization, content-type, prefer, x-client-info, x-supabase-api-version',
        'access-control-expose-headers': '*'
      };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const u = new URL(req.url());
      const entry = { method: req.method(), path: u.pathname, search: u.search, headers: req.headers(), body: req.postData() };
      seen.push(entry);
      const h = handlers[req.method() + ' ' + u.pathname];
      const res = typeof h === 'function' ? h(entry) : h;
      if (res === 'abort') return route.abort('failed');
      if (!res) return route.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: '{"message":"not mocked"}' });
      return route.fulfill({ status: res.status || 200, headers: cors, contentType: 'application/json', body: res.body === undefined ? '' : JSON.stringify(res.body) });
    });
    return seen;
  }
  /** Expected 4xx answers and aborted requests show up as console errors; ignore only those. */
  const realProblems = (page) => page.problems.filter((p) => !/Failed to load resource: (the server responded with a status of 4\d\d|net::ERR_FAILED)/.test(p));
  const fakeJwt = (claims) => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(claims) + '.c2lnbmF0dXJl';
  };

  await test('landing: early-access form saves to Supabase (insert only), handles duplicates, bad emails and network failure', async () => {
    const ctx = await context();
    const page = await open(ctx, 'landing/index.html');
    let mode = 'ok';
    const seen = await mockSupabase(page, {
      'POST /rest/v1/signups': () => mode === 'dup' ? { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "signups_email_unique"' } }
        : mode === 'bad' ? { status: 400, body: { code: '23514', message: 'new row violates check constraint "signups_email_format"' } }
        : mode === 'down' ? 'abort'
        : { status: 201 }
    });
    // Client-side validation, keyboard first
    await page.click('.lp-form__submit');
    assert.strictEqual(await page.getAttribute('#suEmail', 'aria-invalid'), 'true');
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'suEmail');
    assert.match(await page.textContent('#suEmailErr'), /Enter your email/);
    await page.fill('#suEmail', 'not-an-email');
    await page.keyboard.press('Enter');
    assert.match(await page.textContent('#suEmailErr'), /doesn.t look right/);
    assert.strictEqual(seen.length, 0, 'invalid input must not reach the server');
    // Saves
    await page.fill('#suEmail', 'Beta.User@Example.com');
    assert.strictEqual(await page.getAttribute('#suEmail', 'aria-invalid'), null);
    await page.selectOption('#suRole', 'designer');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('suStatus').textContent.length > 0);
    assert.match(await page.textContent('#suStatus'), /You.re on the list\. We.ll email Beta\.User@Example\.com/);
    assert.strictEqual(await page.inputValue('#suEmail'), '', 'form resets after saving');
    assert.strictEqual(seen.length, 1);
    assert.deepStrictEqual(JSON.parse(seen[0].body), { email: 'beta.user@example.com', role: 'designer', source: 'landing' });
    assert.match(seen[0].headers.apikey, /^sb_publishable_/);
    assert.ok(!/return=representation/.test(seen[0].headers.prefer || ''), 'must not ask to read the row back');
    assert.ok(!/select=/.test(seen[0].search), 'must not select from signups');
    // Already on the list
    mode = 'dup';
    await page.fill('#suEmail', 'beta.user@example.com');
    await page.click('.lp-form__submit');
    await page.waitForFunction(() => /already on the list/.test(document.getElementById('suStatus').textContent));
    // Server-side format check
    mode = 'bad';
    await page.fill('#suEmail', 'x@example.co');
    await page.click('.lp-form__submit');
    await page.waitForFunction(() => document.getElementById('suEmail').getAttribute('aria-invalid') === 'true');
    assert.match(await page.textContent('#suEmailErr'), /doesn.t look right/);
    // Offline
    mode = 'down';
    await page.fill('#suEmail', 'later@example.com');
    await page.click('.lp-form__submit');
    await page.waitForFunction(() => /couldn.t reach the server/.test(document.getElementById('suStatus').textContent));
    assert.ok(await page.$eval('#suStatus', (el) => el.classList.contains('is-error')));
    assert.match(await page.textContent('#suStatus'), /nothing was saved/);
    assert.strictEqual(await page.isDisabled('.lp-form__submit'), false, 'button comes back after a failure');
    // Nothing personal is kept in the browser
    const stored = await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)));
    assert.ok(!/example\.com/i.test(stored), 'email must not be stored in the browser');
    assert.match(await page.getAttribute('.lp-form__fine a', 'href'), /privacy\.html$/);
    assert.deepStrictEqual(realProblems(page), [], realProblems(page).join('\n'));
    await ctx.close();
  });

  await test('landing: sign in by email link: dialog, keyboard, sent, invite-only, rate limit, offline; AA contrast light and dark', async () => {
    for (const vp of ['desktop', 'mobile']) {
      const ctx = await context(vp);
      const page = await open(ctx, 'landing/index.html');
      let mode = 'ok';
      const seen = await mockSupabase(page, {
        'POST /auth/v1/otp': () => mode === 'invite' ? { status: 400, body: { code: 400, error_code: 'email_address_not_authorized', msg: 'Email address not authorized' } }
          : mode === 'limit' ? { status: 429, body: { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' } }
          : mode === 'down' ? 'abort'
          : { status: 200, body: {} }
      });
      const btn = page.locator('#accountBtn');
      assert.ok(await btn.isVisible(), vp + ': Sign in button missing');
      assert.strictEqual(await btn.getAttribute('aria-label'), 'Sign in');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, vp + ': header scrolls sideways by ' + overflow + 'px');
      const header = await page.evaluate(() => Array.from(document.querySelectorAll('.site-header__inner > *')).filter((el) => el.getClientRects().length).map((el) => { const r = el.getBoundingClientRect(); return { right: r.right, h: r.height }; }));
      header.forEach((r) => assert.ok(r.right <= innerWidthOf(vp) + 0.5, vp + ': header item off-screen'));
      await btn.click();
      await page.waitForFunction(() => document.getElementById('accountDialog').open);
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'siEmail', 'focus goes to the email field');
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        await wait(500);
        const bad = await page.evaluate(contrastScan, '#accountDialog');
        assert.deepStrictEqual(bad, [], `${vp} ${theme}: dialog text below WCAG AA:\n` + bad.join('\n'));
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `signin-${vp}-${theme}.png`) }); }
      }
      // Empty and malformed
      await page.keyboard.press('Enter');
      assert.match(await page.textContent('#siEmailErr'), /Enter the email/);
      await page.fill('#siEmail', 'nope');
      await page.keyboard.press('Enter');
      assert.match(await page.textContent('#siEmailErr'), /doesn.t look right/);
      assert.strictEqual(seen.length, 0);
      // Link sent
      await page.fill('#siEmail', 'Me@Example.com');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#signinSent:not([hidden])');
      assert.strictEqual(await page.textContent('#siSentTo'), 'Me@Example.com');
      assert.strictEqual(JSON.parse(seen[0].body).email, 'me@example.com');
      assert.match(decodeURIComponent(seen[0].search), /redirect_to=http:\/\/127\.0\.0\.1:\d+\/aegis-ui-engine\/landing\/index\.html/);
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'siAgain');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `signin-${vp}-sent.png`) });
      // Different email, then each refusal
      await page.click('#siAgain');
      assert.ok(await page.isVisible('#signinForm'));
      for (const [m, re] of [['invite', /invite-only during the private beta/], ['limit', /try again in an hour/], ['down', /couldn.t reach the server/]]) {
        mode = m;
        await page.fill('#siEmail', 'someone@example.com');
        await page.click('#signinForm button[type="submit"]');
        await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('siStatus').textContent), re.source);
        assert.ok(await page.$eval('#siStatus', (el) => el.classList.contains('is-error')));
        assert.ok(await page.isVisible('#signinForm'), 'stays on the form after a refusal');
      }
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `signin-${vp}-error.png`) });
      // Escape closes and returns focus to the header button
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('accountDialog').open);
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'accountBtn');
      // "Join the private beta" link closes the dialog and lands on the form
      await btn.click();
      await page.click('#signinForm a[href="#access"]');
      await page.waitForFunction(() => !document.getElementById('accountDialog').open);
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'suEmail', null, { timeout: 3000 });
      await wait(300); // the dialog's close event runs after it shuts; focus must still be on the form
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'suEmail');
      await page.waitForFunction(() => { const r = document.getElementById('suEmail').getBoundingClientRect(); const h = document.querySelector('.site-header').getBoundingClientRect(); return r.top >= h.bottom && r.bottom <= innerHeight; }, null, { timeout: 3000 }).catch(() => { throw new Error('the sign-up field is not scrolled into view'); });
      assert.deepStrictEqual(realProblems(page), [], realProblems(page).join('\n'));
      await ctx.close();
    }
  });
  function innerWidthOf(vp) { return VIEWPORTS[vp].width; }

  await test('landing: arriving from a sign-in link signs you in; account state shows; sign out clears it', async () => {
    for (const theme of ['light', 'dark']) {
    const ctx = await context();
    const page = await ctx.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
    const user = { id: '11111111-2222-3333-4444-555555555555', aud: 'authenticated', role: 'authenticated', email: 'beta.tester@example.com', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-11-29T00:00:00Z' };
    const now = Math.floor(Date.now() / 1000);
    const token = fakeJwt({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: now + 3600, iat: now, session_id: 'abc' });
    const seen = await mockSupabase(page, {
      'GET /auth/v1/user': { status: 200, body: user },
      'POST /auth/v1/logout': { status: 204 }
    });
    await page.addInitScript((t) => { try { localStorage.setItem('aegis-theme', t); } catch (e) {} }, theme);
    await page.goto(base + `landing/index.html#access_token=${token}&expires_at=${now + 3600}&expires_in=3600&refresh_token=r3fresh&token_type=bearer&type=magiclink`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('accountDialog').open && !document.getElementById('accountView').hidden, null, { timeout: 8000 });
    assert.strictEqual(await page.textContent('#accountEmail'), 'beta.tester@example.com');
    assert.strictEqual(await page.textContent('#accountTitle'), 'Your AegisUI account');
    assert.ok(!/access_token/.test(await page.evaluate(() => location.href)), 'token must be removed from the address bar');
    assert.ok(seen.some((r) => r.method === 'GET' && r.path === '/auth/v1/user' && /^Bearer /.test(r.headers.authorization || '')));
    assert.match(await page.textContent('#authAnnounce'), /signed in as beta\.tester@example\.com/);
    await wait(500);
    const bad = await page.evaluate(contrastScan, '#accountDialog');
    assert.deepStrictEqual(bad, [], `${theme}: dialog text below WCAG AA:\n` + bad.join('\n'));
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `signed-in-${theme}.png`) }); }
    // Header shows the signed-in state
    await page.keyboard.press('Escape');
    assert.strictEqual(await page.textContent('#accountBtnText'), 'Account');
    assert.match(await page.getAttribute('#accountBtn', 'aria-label'), /signed in as beta\.tester@example\.com/);
    // Stays signed in after a reload
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('accountBtnText').textContent === 'Account');
    assert.strictEqual(await page.evaluate(() => document.getElementById('accountDialog').open), false, 'no pop-up on a normal visit');
    // Sign out
    await page.click('#accountBtn');
    await page.waitForSelector('#accountView:not([hidden])');
    await page.click('#signOutBtn');
    await page.waitForFunction(() => document.getElementById('accountBtnText').textContent === 'Sign in');
    assert.strictEqual(await page.evaluate(() => document.getElementById('accountDialog').open), false);
    assert.match(await page.textContent('#authAnnounce'), /signed out/);
    assert.ok(seen.some((r) => r.method === 'POST' && r.path === '/auth/v1/logout'));
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('aegis-auth')), null, 'session removed from the browser');
    await page.reload({ waitUntil: 'load' });
    await wait(400);
    assert.strictEqual(await page.textContent('#accountBtnText'), 'Sign in');
    const real = problems.filter((p) => !/Failed to load resource: (the server responded with a status of 4\d\d|net::ERR_FAILED)/.test(p));
    assert.deepStrictEqual(real, [], real.join('\n'));
    await ctx.close();
    }
  });

  await test('landing: an expired sign-in link explains itself and offers a new one', async () => {
    const ctx = await context();
    const page = await open(ctx, 'landing/index.html#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    await page.waitForFunction(() => document.getElementById('accountDialog').open);
    assert.ok(await page.isVisible('#signinForm'));
    assert.match(await page.textContent('#siStatus'), /expired or was already used/);
    assert.ok(!/error_code/.test(await page.evaluate(() => location.href)), 'error removed from the address bar');
    noProblems(page);
    await ctx.close();
  });

  for (const vp of Object.keys(VIEWPORTS)) {
    await test(`landing/privacy.html @ ${vp}: loads cleanly, covers what/why/where/deletion, AA contrast light and dark`, async () => {
      const ctx = await context(vp);
      const page = await open(ctx, 'landing/privacy.html');
      const text = await page.textContent('main');
      for (const re of [/What we collect/, /Why we use it/, /Where it is stored/, /Supabase/, /United States/, /delete/i, /How long we keep it/]) assert.match(text, re);
      assert.strictEqual(await page.getAttribute('#privacyContact a', 'href'), 'mailto:aegisui.support@gmail.com', 'privacy contact is shown');
      assert.strictEqual(await page.locator('h1').count(), 1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, 'page scrolls sideways by ' + overflow + 'px');
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        await wait(500);
        const bad = await page.evaluate(contrastScan);
        assert.deepStrictEqual(bad, [], `${theme}: text below WCAG AA:\n` + bad.join('\n'));
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `privacy-${vp}-${theme}.png`), fullPage: true }); }
      }
      for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.href).filter((h) => !h.includes('#') && !h.startsWith('mailto:')))) {
        const r = await page.request.get(href); assert.strictEqual(r.status(), 200, 'link broken: ' + href);
      }
      noProblems(page);
      await ctx.close();
    });
  }

  /* ───────── Private-beta gate: app pages are for signed-in members only ───────── */
  const nextOf = (url) => new URL(url).searchParams.get('next');
  await test('beta gate: a signed-out visitor to any app page (or the site root) lands on sign-in, never sees the app', async () => {
    const ctx = await context('desktop', { member: false });
    for (const rel of PAGES.map((p) => p.path).concat([''])) {
      const page = await ctx.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
      const rendered = [];
      page.on('framenavigated', (fr) => { if (fr === page.mainFrame()) rendered.push(fr.url()); });
      await page.goto(base + rel, { waitUntil: 'commit' });
      await page.waitForURL(/\/landing\/index\.html\?next=/, { timeout: 8000 });
      await page.waitForFunction(() => document.getElementById('accountDialog').open, null, { timeout: 8000 });
      assert.strictEqual(nextOf(page.url()), rel, 'next should name the page the visitor asked for');
      assert.match(page.url(), /gate=signin/);
      assert.match(await page.textContent('#siStatus'), /private beta/);
      assert.ok(await page.isVisible('#signinForm'), rel + ': sign-in form not offered');
      assert.strictEqual(await page.$('nav.aegis-nav'), null, rel + ': app navigation rendered');
      assert.deepStrictEqual(problems, [], rel + ':\n' + problems.join('\n'));
      await page.close();
    }
    await ctx.close();
  });

  await test('beta gate: a signed-in member is sent back to the page they asked for; unsafe "next" values are ignored', async () => {
    const ctx = await context();
    const page = await ctx.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
    await page.addInitScript((v) => { try { if (!localStorage.getItem('aegis-auth')) localStorage.setItem('aegis-auth', v); } catch (e) {} }, JSON.stringify(member.session()));
    await page.goto(base + 'landing/index.html?next=' + encodeURIComponent('auditor/auditor.html') + '&gate=signin', { waitUntil: 'commit' });
    await page.waitForURL(/\/auditor\/auditor\.html$/, { timeout: 8000 });
    await page.waitForSelector('#score-num', { state: 'attached', timeout: 8000 });
    for (const bad of ['https://evil.example/x.html', '//evil.example/x.html', '../../x.html', 'javascript:alert(1)']) {
      await page.goto(base + 'landing/index.html?next=' + encodeURIComponent(bad), { waitUntil: 'load' });
      await page.waitForFunction(() => document.getElementById('accountBtnText').textContent === 'Account', null, { timeout: 8000 });
      await wait(400);
      assert.match(page.url(), /\/landing\/index\.html\?next=/, 'followed an unsafe next: ' + bad);
    }
    assert.deepStrictEqual(problems, [], problems.join('\n'));
    await ctx.close();
  });

  await test('beta gate: an expired session is renewed and the member returns; a session Supabase rejects is removed', async () => {
    // Expired: the landing page renews it with the refresh token, then goes back.
    {
      const ctx = await context('desktop', { member: false });
      await member.answerUser(ctx);
      const fresh = member.session();
      let refreshed = 0;
      await ctx.route(member.SUPABASE + '/auth/v1/token**', (route) => {
        const req = route.request();
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': req.headers()['access-control-request-headers'] || 'apikey, authorization, content-type, x-client-info' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        refreshed++;
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(fresh) });
      });
      await member.seed(ctx, member.session(-120));
      const page = await ctx.newPage();
      await page.goto(base + 'presets/index.html', { waitUntil: 'commit' });
      await page.waitForURL(/gate=renew/, { timeout: 8000 });
      await page.waitForURL(/\/presets\/index\.html$/, { timeout: 8000 });
      await page.waitForSelector('#g-stage .g-frame', { state: 'attached', timeout: 8000 });
      assert.ok(refreshed >= 1, 'session was not renewed');
      await ctx.close();
    }
    // Rejected by the server (revoked, forged): removed, then sign-in.
    {
      const ctx = await context('desktop', { member: false });
      await member.seed(ctx);
      await member.answerUser(ctx, 401);
      const page = await ctx.newPage();
      await page.goto(base + 'auditor/auditor.html', { waitUntil: 'commit' });
      await page.waitForURL(/\/landing\/index\.html\?next=auditor%2Fauditor\.html&gate=signin/, { timeout: 8000 });
      assert.strictEqual(await page.evaluate(() => localStorage.getItem('aegis-auth')), null, 'rejected session should be removed');
      await page.waitForFunction(() => document.getElementById('accountDialog').open, null, { timeout: 8000 });
      await ctx.close();
    }
  });

  await test('beta gate: signing out in another tab closes the open app page', async () => {
    const ctx = await context();
    const app = await open(ctx, 'auditor/auditor.html');
    await app.waitForSelector('#score-num', { state: 'attached' });
    const other = await open(ctx, 'landing/index.html');
    await other.evaluate(() => localStorage.removeItem('aegis-auth'));
    await app.waitForURL(/\/landing\/index\.html\?next=auditor%2Fauditor\.html/, { timeout: 8000 });
    await ctx.close();
  });

  /* ───────── First-run tour (shared/aegis-tour.js) ───────── */
  for (const vp of Object.keys(VIEWPORTS)) {
    await test(`tour @ ${vp}: shows once for a new member, walks 6 steps with each target in view, then Tour replays it and Esc skips`, async () => {
      const ctx = await context(vp, { tour: true });
      const page = await open(ctx, 'index.html');
      // A new member answers Get started first; Esc keeps the current colour and the tour follows.
      await page.waitForSelector('.aegis-start__card', { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.aegis-tour__card', { timeout: 5000 });
      const state = () => page.evaluate(() => {
        const box = (n) => { if (!n) return null; const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
        const spot = document.querySelector('.aegis-tour__spot');
        return {
          count: document.getElementById('aegis-tour-count').textContent,
          title: document.getElementById('aegis-tour-title').textContent,
          focus: document.activeElement && document.activeElement.id,
          inert: document.getElementById('split').inert,
          card: box(document.querySelector('.aegis-tour__card')),
          spot: spot && !spot.hidden ? box(spot) : null,
          vw: document.documentElement.clientWidth, vh: window.innerHeight,
          back: document.querySelector('[data-tour="back"]').hidden,
          next: document.querySelector('[data-tour="next"]').textContent
        };
      });
      const inView = (b, s, what) => assert.ok(b.l >= -1 && b.t >= -1 && b.r <= s.vw + 1 && b.b <= s.vh + 1, `${what} is outside the window: ${JSON.stringify(b)} in ${s.vw}x${s.vh}`);
      const overlap = (a, b) => !(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t);
      // The spotlight glides between targets (200ms), so read positions once it has stopped.
      const settled = () => page.waitForFunction(() => {
        const n = document.querySelector('.aegis-tour__spot');
        const k = n.hidden ? 'hidden' : JSON.stringify(n.getBoundingClientRect());
        const same = window.__tourLast === k; window.__tourLast = k; return same;
      }, null, { polling: 100, timeout: 4000 });
      for (let i = 0; i < 6; i++) {
        await settled();
        const s = await state();
        assert.strictEqual(s.count, `Step ${i + 1} of 6`);
        assert.strictEqual(s.focus, 'aegis-tour-title', 'focus should move to the step title');
        assert.ok(s.inert, 'the page behind the tour should be inert');
        assert.strictEqual(s.back, i === 0, 'Back shows from step 2');
        inView(s.card, s, 'tour card');
        if (i === 0) {
          assert.strictEqual(s.spot, null, 'welcome step has no spotlight');
          assert.strictEqual(s.next, 'Start tour');
        } else {
          assert.ok(s.spot && s.spot.w > 8 && s.spot.h > 8, `step ${i + 1} (${s.title}) should spotlight its target`);
          inView(s.spot, s, 'spotlight');
          if (vp === 'desktop') assert.ok(!overlap(s.card, s.spot), `step ${i + 1}: card covers its target`);
          else assert.ok(s.spot.t + Math.min(s.spot.h, 40) <= s.card.t, `step ${i + 1}: bottom card covers its target`);
        }
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `tour-${vp}-step${i + 1}.png`) }); }
        if (i === 5) assert.strictEqual(s.next, 'Finish');
        // Mix mouse and keyboard: Tab from the title reaches the buttons, Enter presses Next.
        if (i % 2) await page.click('[data-tour="next"]');
        else { await page.focus('[data-tour="next"]'); await page.keyboard.press('Enter'); }
      }
      await page.waitForSelector('.aegis-tour', { state: 'detached' });
      const after = await page.evaluate(() => ({ focus: document.activeElement.id, inert: document.getElementById('split').inert, done: JSON.parse(localStorage.getItem(window.AegisTour.key()) || 'null') }));
      assert.strictEqual(after.focus, 'btn-tour', 'focus should land on the Tour button');
      assert.strictEqual(after.inert, false, 'page should be usable again');
      assert.strictEqual(after.done && after.done.how, 'finished');

      // Remembered: a reload does not show it again.
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(400);
      assert.strictEqual(await page.$('.aegis-tour'), null, 'tour showed again after it was finished');

      // Replay from the top bar; focus is trapped in the card; Esc skips.
      await page.click('#btn-tour');
      await page.waitForSelector('.aegis-tour__card');
      assert.strictEqual((await state()).count, 'Step 1 of 6');
      for (let k = 0; k < 4; k++) await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => !!document.activeElement.closest('.aegis-tour__card')), 'focus left the tour card');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.aegis-tour', { state: 'detached' });
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'btn-tour');

      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(sideways <= 1, 'Studio scrolls sideways by ' + sideways + 'px with the Tour button');
      noProblems(page);
      await ctx.close();
    });
  }

  await test('get started: five steps, colour picker and choices update the Studio, then the tour follows', async () => {
    const ctx = await context('desktop', { tour: true });
    const page = await open(ctx, 'index.html');
    await page.waitForSelector('.aegis-start__card');
    assert.match(await page.textContent('#aegis-start-count'), /Step 1 of 5/);
    assert.strictEqual(await page.isVisible('#aegis-start-skip'), false, 'the colour step is required');
    await page.fill('#aegis-start-hex', 'nope');
    await page.click('#aegis-start-go');
    assert.match(await page.textContent('#aegis-start-err'), /6-digit hex/);
    await page.fill('#aegis-start-hex', '#0ea5e9');
    assert.strictEqual(await page.inputValue('#c-primary-hex'), '#0ea5e9');
    assert.strictEqual(await page.inputValue('#aegis-start-picker'), '#0ea5e9');
    await page.click('#aegis-start-go');
    assert.match(await page.textContent('#aegis-start-count'), /Step 2 of 5/);
    await page.click('#aegis-start-skip');
    await page.click('.aegis-start__opt >> text=Classic');
    assert.strictEqual(await page.inputValue('#t-heading'), 'transitional');
    await page.click('#aegis-start-go');
    await page.click('.aegis-start__opt >> text=Round');
    assert.strictEqual(await page.inputValue('#r-base'), '16');
    await page.click('.aegis-start__opt >> text=Dense');
    assert.strictEqual(await page.isChecked('input[name="grid"][value="4"]'), true);
    await page.click('#aegis-start-go');
    await page.click('.aegis-start__opt >> text=Cursor');
    await page.click('#aegis-start-go');
    await page.waitForSelector('.aegis-start', { state: 'detached' });
    assert.strictEqual(await page.getAttribute('#fmt-tab-cursor', 'aria-selected'), 'true');
    await page.waitForSelector('.aegis-tour__card', { timeout: 5000 });
    noProblems(page);
    await ctx.close();
  });

  await test('studio: Download menu, Save as preset, collapsible side menu and Feedback', async () => {
    const ctx = await context('desktop');
    let fb = null;
    await ctx.route('**/rest/v1/feedback', (route) => { fb = JSON.parse(route.request().postData()); route.fulfill({ status: 201, body: '' }); });
    const page = await open(ctx, 'index.html');
    await page.click('#btn-quick-zip');
    assert.strictEqual(await page.getAttribute('#btn-quick-zip', 'aria-expanded'), 'true');
    const kinds = await page.$$eval('#dl-menu [data-dl]', (b) => b.map((x) => x.dataset.dl));
    assert.deepStrictEqual(kinds, ['zip', 'css', 'tailwind', 'json', 'ai', 'figma', 'copy-screen', 'copy-colours']);
    const [tw] = await Promise.all([page.waitForEvent('download'), page.click('#dl-menu [data-dl="tailwind"]')]);
    assert.strictEqual(tw.suggestedFilename(), 'tailwind.config.js');
    assert.match(require('fs').readFileSync(await tw.path(), 'utf8'), /module\.exports[\s\S]*var\(--/);
    assert.ok(await page.isHidden('#dl-menu'), 'menu closes after a pick');
    await page.click('#btn-quick-zip');
    const [fg] = await Promise.all([page.waitForEvent('download'), page.click('#dl-menu [data-dl="figma"]')]);
    assert.match(fg.suggestedFilename(), /-figma-variables\.zip$/);
    await page.click('#btn-save-preset');
    await page.fill('#mp-name', 'My Brand');
    await page.click('#mp-save');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('#mp-list input')).some((i) => i.value === 'My Brand'));
    await page.click('#mp-close');
    assert.match(await page.inputValue('#ds-preset'), /^mine:/);
    assert.ok((await page.$$eval('#ds-preset optgroup', (g) => g.map((x) => x.label))).some((l) => /My presets \(1\)/.test(l)));
    const w0 = await page.evaluate(() => document.querySelector('nav.aegis-nav').getBoundingClientRect().width);
    await page.click('.aegis-nav__mini:not(.aegis-nav__fb)');
    const w1 = await page.evaluate(() => document.querySelector('nav.aegis-nav').getBoundingClientRect().width);
    assert.ok(w1 < w0 / 2, 'collapsed menu is narrow');
    assert.deepStrictEqual(await page.$$eval('nav.aegis-nav .aegis-nav__list a', (a) => a.map((x) => x.textContent.trim())), ['Studio', 'Preset Vault', 'Playground', 'Auditor', 'Simulator', 'Figma Bridge', 'CLI']);
    await page.reload();
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('aegis-nav-is-mini')), 'collapsed choice remembered');
    await page.click('#aegis-fb-open');
    await page.click('.aegis-fb__rate label:nth-of-type(4)');
    await page.click('.aegis-fb__kinds label:nth-of-type(1)');
    await page.fill('#aegis-fb-msg', 'More presets');
    await page.click('#aegis-fb-send');
    await page.waitForFunction(() => /Thank you/.test(document.querySelector('#aegis-fb-status').textContent));
    assert.deepStrictEqual(fb, { rating: 4, kind: 'feature', message: 'More presets', page: fb.page });
    const vault = await open(ctx, 'presets/index.html');
    await vault.waitForSelector('#my-presets a');
    assert.match(await vault.textContent('#my-presets'), /My Brand/);
    await ctx.close();
  });

  await test('tour: skipping counts as done, the record is per member, and ?tour=1 / ?tour=0 force or hide it', async () => {
    const ctx = await context('desktop', { tour: true });
    const page = await open(ctx, 'index.html');
    await page.waitForSelector('.aegis-start__card');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.aegis-tour__card');
    await page.click('[data-tour="skip"]');
    await page.waitForSelector('.aegis-tour', { state: 'detached' });
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aegis-tour:')).sort());
    assert.deepStrictEqual(keys, ['aegis-tour:start:v1:' + member.USER.id, 'aegis-tour:v1:' + member.USER.id]);
    await page.goto(base + 'index.html?tour=1', { waitUntil: 'load' });
    await page.waitForSelector('.aegis-tour__card');
    await page.keyboard.press('Escape');
    // A different member in the same browser still gets the tour.
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('aegis-auth')); s.user = { ...s.user, id: 'another-member' }; localStorage.setItem('aegis-auth', JSON.stringify(s)); });
    await page.goto(base + 'index.html?tour=0', { waitUntil: 'load' });
    await page.waitForTimeout(400);
    assert.strictEqual(await page.$('.aegis-tour'), null, '?tour=0 should hide it');
    await page.goto(base + 'index.html', { waitUntil: 'load' });
    await page.waitForSelector('.aegis-start__card', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.aegis-tour__card', { timeout: 5000 });
    noProblems(page);
    await ctx.close();
  });

  // Copy for Figma: what lands on the clipboard must be a real layered SVG of the screen,
  // not a link and not just colours, and it must look like the preview when drawn.
  const recordClipboard = (page) => page.evaluate(() => {
    window.__copied = [];
    const cb = navigator.clipboard;
    const orig = cb.writeText.bind(cb);
    cb.writeText = (t) => { window.__copied.push(String(t)); return orig(t).catch(() => undefined); };
  });
  const lastCopy = async (page) => { await page.waitForFunction(() => window.__copied && window.__copied.length > 0, null, { timeout: 5000 }); return page.evaluate(() => window.__copied[window.__copied.length - 1]); };
  const checkSvg = (page, svg) => page.evaluate((svg) => {
    const d = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const err = d.querySelector('parsererror');
    const q = (s) => d.querySelectorAll(s).length;
    return {
      parseError: err ? err.textContent.slice(0, 200) : null,
      root: d.documentElement.nodeName, width: +d.documentElement.getAttribute('width'), height: +d.documentElement.getAttribute('height'),
      rects: q('rect'), texts: q('text'), paths: q('path,polyline,polygon,line,circle'), groups: q('g[id]'),
      banned: q('foreignObject,image,use,script'),
      textContent: Array.from(d.querySelectorAll('text')).map((t) => t.textContent).join(' | '),
      names: Array.from(d.querySelectorAll('g[id]')).map((g) => g.id)
    };
  }, svg);
  // Draws the SVG as an image and compares it with a screenshot of the live preview at the same size.
  async function visualDiff(ctx, refPng, svg, label) {
    const page = await ctx.newPage();
    await page.setContent('<html><body style="margin:0"></body></html>');
    const r = await page.evaluate(async ({ ref, svg }) => {
      const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('image did not load')); i.src = src; });
      const a = await load('data:image/png;base64,' + ref);
      const b = await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
      const w = a.naturalWidth, h = Math.min(a.naturalHeight, b.naturalHeight || a.naturalHeight);
      const draw = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return c; };
      const ca = draw(a), cb = draw(b);
      const da = ca.getContext('2d').getImageData(0, 0, w, h).data, db = cb.getContext('2d').getImageData(0, 0, w, h).data;
      const diff = document.createElement('canvas'); diff.width = w; diff.height = h; const dx = diff.getContext('2d'); const dd = dx.createImageData(w, h);
      let sum = 0, off = 0;
      for (let i = 0; i < da.length; i += 4) {
        const e = (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
        sum += e; if (e > 48) off++;
        dd.data[i] = e > 48 ? 255 : da[i] * 0.3; dd.data[i + 1] = da[i + 1] * 0.3; dd.data[i + 2] = da[i + 2] * 0.3; dd.data[i + 3] = 255;
      }
      dx.putImageData(dd, 0, 0);
      return { w, h, mean: sum / (da.length / 4), offShare: off / (da.length / 4), svgPng: cb.toDataURL('image/png').split(',')[1], diffPng: diff.toDataURL('image/png').split(',')[1] };
    }, { ref: refPng.toString('base64'), svg });
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, `figma-copy-${label}-preview.png`), refPng);
      fs.writeFileSync(path.join(SHOTS, `figma-copy-${label}-svg.png`), Buffer.from(r.svgPng, 'base64'));
      fs.writeFileSync(path.join(SHOTS, `figma-copy-${label}-diff.png`), Buffer.from(r.diffPng, 'base64'));
      fs.writeFileSync(path.join(SHOTS, `figma-copy-${label}.svg`), svg);
    }
    console.log(`    ${label}: ${r.w}x${r.h}, mean pixel difference ${r.mean.toFixed(2)}, pixels off ${(r.offShare * 100).toFixed(2)}%`);
    await page.close();
    return r;
  }
  // The live preview laid out exactly as the copy reads it (full height, given width), screenshotted.
  const previewShot = async (page, width) => {
    await page.evaluate((width) => {
      const r = document.getElementById('preview-root');
      document.body.appendChild(r);
      const s = document.createElement('style'); s.id = 'shot-only';
      s.textContent = 'body>*:not(#preview-root){display:none!important}body{margin:0;background:#fff}';
      document.head.appendChild(s);
      r.classList.add('ae-capture'); r.style.width = width + 'px';
    }, width);
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    return page.locator('#preview-root').screenshot({ animations: 'disabled' });
  };

  await test('studio: Copy this screen for Figma pastes the whole preview as named layers that match it', async () => {
    const ctx = await context('desktop');
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.replace(/\/aegis-ui-engine\/$/, '') });
    const page = await open(ctx, 'index.html');
    await recordClipboard(page);
    await page.click('#btn-quick-zip');
    await page.click('#dl-menu [data-dl="copy-screen"]');
    const svg = await lastCopy(page);
    assert.ok(/^<svg[\s>]/.test(svg), 'starts with <svg, got: ' + svg.slice(0, 80));
    assert.ok(!/^https?:/.test(svg.trim()), 'not a link');
    const c = await checkSvg(page, svg);
    assert.strictEqual(c.parseError, null);
    assert.strictEqual(c.root, 'svg');
    assert.strictEqual(c.banned, 0, 'no foreignObject, image, use or script');
    assert.strictEqual(c.width, 1440);
    assert.ok(c.height >= 800, 'full height, got ' + c.height);
    assert.ok(c.rects > 40, 'rects ' + c.rects);
    assert.ok(c.texts > 60, 'texts ' + c.texts);
    assert.ok(c.paths > 30, 'vectors ' + c.paths);
    for (const t of ['Revenue overview', '$184.3k', 'MRR trend', 'Revenue by plan', 'New invoice', 'Customers']) assert.ok(c.textContent.includes(t), 'missing text ' + t);
    for (const n of [/^Sidebar/, /^Button \/ New invoice/, /^Card/, /^Chart/, /^Icon/]) assert.ok(c.names.some((x) => n.test(x)), 'missing layer ' + n + ' in ' + c.names.slice(0, 30).join(', '));
    console.log('    layers: ' + c.names.slice(0, 40).join(' · '));
    assert.ok(/ \/ Dashboard · Light · desktop$/.test(c.names[0]), 'top layer is named after the screen: ' + c.names[0]);
    await page.waitForSelector('.toast >> text=Dashboard copied as layers', { timeout: 5000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
    if (clip !== null) assert.strictEqual(clip, svg, 'the real clipboard holds the same SVG');
    // The preview itself is untouched after the copy.
    assert.strictEqual(await page.evaluate(() => document.getElementById('preview-root').classList.contains('ae-capture')), false);
    assert.strictEqual(await page.evaluate(() => document.querySelectorAll('[data-pseudo]').length), 0);
    const ref = await previewShot(page, 1440);
    const v = await visualDiff(ctx, ref, svg, 'dashboard-light');
    assert.ok(v.mean < 4, 'drawn SVG should look like the preview, mean difference ' + v.mean.toFixed(2));
    assert.ok(v.offShare < 0.02, 'too many pixels differ: ' + (v.offShare * 100).toFixed(2) + '%');
    noProblems(page);
    await ctx.close();
  });

  await test('studio: Copy this screen works for dark mode, other screens and the mobile width', async () => {
    const ctx = await context('desktop');
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.replace(/\/aegis-ui-engine\/$/, '') });
    const page = await open(ctx, 'index.html');
    await recordClipboard(page);
    await page.click('#mode-toggle');
    await page.click('#screen-switch [data-screen="table"]');
    await page.click('#viewport-switch [data-vp="mobile"]');
    await page.click('#btn-quick-zip');
    await page.click('#dl-menu [data-dl="copy-screen"]');
    const svg = await lastCopy(page);
    const c = await checkSvg(page, svg);
    assert.strictEqual(c.parseError, null);
    assert.strictEqual(c.banned, 0);
    assert.strictEqual(c.width, 390);
    assert.ok(/Customers · Dark · mobile$/.test(c.names[0]), c.names[0]);
    assert.ok(c.texts > 20 && c.rects > 20, JSON.stringify({ t: c.texts, r: c.rects }));
    const ref = await previewShot(page, 390);
    const v = await visualDiff(ctx, ref, svg, 'customers-dark-mobile');
    assert.ok(v.mean < 5 && v.offShare < 0.02, 'mean difference ' + v.mean.toFixed(2));
    // Colours still copy on their own.
    await page.goto(base + 'index.html', { waitUntil: 'load' });
    await recordClipboard(page);
    await page.click('#btn-quick-zip');
    await page.click('#dl-menu [data-dl="copy-colours"]');
    const col = await lastCopy(page);
    const cc = await checkSvg(page, col);
    assert.strictEqual(cc.parseError, null);
    assert.ok(cc.rects >= 40, 'colour swatches ' + cc.rects);
    noProblems(page);
    await ctx.close();
  });

  await test('figma bridge: Copy this screen draws the chosen screen in the active tokens', async () => {
    const ctx = await context('desktop');
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.replace(/\/aegis-ui-engine\/$/, '') });
    const studio = await open(ctx, 'index.html');
    await studio.waitForTimeout(300);
    const page = await open(ctx, 'figma-plugin/index.html');
    await recordClipboard(page);
    assert.ok(await page.isHidden('#copy-preview-root') || (await page.evaluate(() => document.getElementById('copy-stage').getBoundingClientRect().right)) <= 0, 'the stage stays off-screen');
    await page.click('#copy-figma');
    const svg = await lastCopy(page);
    const c = await checkSvg(page, svg);
    assert.strictEqual(c.parseError, null);
    assert.strictEqual(c.banned, 0);
    assert.strictEqual(c.width, 1440);
    for (const t of ['Revenue overview', 'MRR trend', 'Revenue by plan']) assert.ok(c.textContent.includes(t), 'missing ' + t);
    assert.match(await page.textContent('#copy-figma-status'), /Dashboard copied as layers/);
    await page.selectOption('#copy-screen-pick', 'auth');
    await page.selectOption('#copy-mode-pick', 'dark');
    await page.click('#copy-figma');
    await page.waitForFunction(() => window.__copied.length > 1);
    const auth = await page.evaluate(() => window.__copied[1]);
    const a = await checkSvg(page, auth);
    assert.strictEqual(a.parseError, null);
    assert.ok(/Sign in · Dark$/.test(a.names[0]), a.names[0]);
    await page.click('#copy-figma-colours');
    await page.waitForSelector('#copy-figma-status >> text=Colours copied', { timeout: 5000 });
    if (SHOTS) {
      const shot = await page.evaluate(() => window.__copied[0]);
      fs.writeFileSync(path.join(SHOTS, 'figma-copy-bridge-dashboard.svg'), shot);
      await page.screenshot({ path: path.join(SHOTS, 'figma-bridge-copy-card.png') });
    }
    noProblems(page);
    await ctx.close();
  });

  const outside = log.filter((l) => l.status === 404);
  await test('no request escaped the /aegis-ui-engine/ mount or hit a missing file', () => {
    assert.deepStrictEqual(outside.map((l) => l.path), []);
  });

  await browser.close();
  server.close();
  console.log(`\nExternal hosts requested (answered locally): ${[...external].join(', ') || 'none'}`);
  console.log(`${failures ? failures + ' failed, ' : ''}${passes} browser checks passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(failures ? 1 : 0);
})();
