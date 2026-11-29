#!/usr/bin/env node
/*
 * Records a real screen demo of AegisUI for the launch post.
 *   node tools/demo-video.cjs [outDir]
 * Serves the repo the way GitHub Pages will, drives it with Playwright
 * (typing, clicking, sliders) and saves demo.webm plus key-frame PNGs.
 * A drawn cursor and short captions are injected so the clicks read on video.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { start } = require('../tests/serve.cjs');

const OUT = path.resolve(process.argv[2] || 'demo-output');
const W = 1600, H = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OVERLAY = `(() => {
  if (window.__demoOverlay) return; window.__demoOverlay = true;
  const add = () => {
    const c = document.createElement('div');
    c.id = '__cursor';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11-7 1.2 4 7.3-2.6 1.4-4-7.4L4 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: 2147483647, pointerEvents: 'none', transition: 'transform .08s', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' });
    const cap = document.createElement('div');
    cap.id = '__caption';
    Object.assign(cap.style, { position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', zIndex: 2147483646, pointerEvents: 'none', background: 'rgba(17,17,24,.88)', color: '#fff', font: '600 22px/1.3 Inter, system-ui, sans-serif', padding: '12px 22px', borderRadius: '999px', opacity: '0', transition: 'opacity .25s', whiteSpace: 'nowrap', boxShadow: '0 8px 30px rgba(0,0,0,.3)' });
    document.body.append(c, cap);
    document.addEventListener('mousemove', (e) => { c.style.left = e.clientX - 3 + 'px'; c.style.top = e.clientY - 2 + 'px'; }, true);
    document.addEventListener('mousedown', (e) => {
      c.style.transform = 'scale(.82)';
      const r = document.createElement('div');
      Object.assign(r.style, { position: 'fixed', left: e.clientX - 18 + 'px', top: e.clientY - 18 + 'px', width: '36px', height: '36px', borderRadius: '50%', border: '3px solid #7c3aed', zIndex: 2147483646, pointerEvents: 'none', transition: 'transform .45s ease-out, opacity .45s', opacity: '1' });
      document.body.append(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.8)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 500);
    }, true);
    document.addEventListener('mouseup', () => { c.style.transform = ''; }, true);
    window.__caption = (t) => { cap.textContent = t || ''; cap.style.opacity = t ? '1' : '0'; };
  };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { server, base } = await start(0);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } });
  await ctx.addInitScript(OVERLAY);
  const page = await ctx.newPage();
  const fails = [];
  let mx = W / 2, my = H / 2;

  const caption = (t) => page.evaluate((x) => window.__caption && window.__caption(x), t).catch(() => {});
  const moveTo = async (sel) => {
    const el = page.locator(sel).first();
    await el.scrollIntoViewIfNeeded().catch(() => {});
    const b = await el.boundingBox();
    if (!b) throw new Error('no box for ' + sel);
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y, { steps: Math.max(12, Math.round(Math.hypot(x - mx, y - my) / 25)) });
    mx = x; my = y;
    await sleep(180);
  };
  const click = async (sel) => { await moveTo(sel); await page.mouse.down(); await sleep(70); await page.mouse.up(); await sleep(450); };
  const typeInto = async (sel, text) => { await click(sel); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(text, { delay: 110 }); await sleep(500); };
  const slide = async (sel, values) => { await moveTo(sel); for (const v of values) { await page.locator(sel).fill(String(v)); await sleep(260); } await sleep(400); };
  const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png') }).catch(() => {});
  const step = async (name, fn) => { try { await fn(); } catch (e) { fails.push(name + ': ' + e.message.split('\n')[0]); console.log('step failed', name, e.message.split('\n')[0]); } };

  await page.goto(base + 'index.html', { waitUntil: 'load' });
  await page.waitForSelector('#preview-root .ae-app');
  await page.mouse.move(mx, my);
  await sleep(800);

  await step('intro', async () => { await caption('AegisUI Studio: a design system from one brand colour'); await sleep(2200); });
  await step('name', async () => { await caption('Name the system'); await typeInto('#ds-name', 'Acme Pay'); });
  await step('colour', async () => { await caption('Pick the brand colour, every ramp follows'); await typeInto('#c-primary-hex', '#7c3aed'); await page.keyboard.press('Tab'); await sleep(900); });
  await shot('01-studio-brand');
  await step('radius', async () => { await caption('Tune radius and depth live'); await slide('#r-base', [6, 10, 14, 18]); await slide('#s-depth', [1, 2, 3]); });
  await step('screens', async () => { await caption('Preview it on sample product screens'); await click('#screen-switch [data-screen="table"]'); await sleep(900); await click('#screen-switch [data-screen="kanban"]'); await sleep(900); });
  await step('dark', async () => { await caption('Light and dark from the same tokens'); await click('#mode-toggle'); await sleep(1400); });
  await shot('02-studio-dark');
  await step('preset', async () => { await caption('Or start from 12 ready presets'); await moveTo('#ds-preset'); await page.selectOption('#ds-preset', 'vault:fintech-terminal'); await sleep(1600); });
  await shot('03-studio-preset');
  await step('export', async () => { await caption('Export CSS variables, design tokens and AI rule files'); await click('#tab-export'); await sleep(2200); });
  await shot('04-export');

  await step('auditor', async () => {
    await caption('Then audit any UI against your tokens');
    await click('nav.aegis-nav >> text=Auditor');
    await page.waitForSelector('#score-num');
    await page.mouse.move(mx, my);
    await sleep(900);
    const preset = page.locator('#presets button').nth(1);
    if (await preset.count()) { await click('#presets button >> nth=1'); }
    await click('#run-audit');
    await sleep(1800);
  });
  await shot('05-auditor');
  await step('refactor', async () => {
    await caption('One click refactors it to your design system');
    await click('#refactor-btn');
    await sleep(2600);
  });
  await shot('06-refactor');
  await step('vault', async () => {
    await page.keyboard.press('Escape'); await sleep(300);
    await caption('Free, runs in your browser, nothing to install');
    await click('nav.aegis-nav >> text=Preset Vault');
    await page.waitForSelector('#g-stage .g-frame');
    await page.mouse.move(mx, my);
    await sleep(2500);
  });
  await shot('07-vault');
  await caption('');
  await sleep(600);

  const video = page.video();
  await ctx.close();
  await browser.close();
  server.close();
  const src = await video.path();
  fs.renameSync(src, path.join(OUT, 'demo.webm'));
  fs.writeFileSync(path.join(OUT, 'steps.txt'), fails.length ? 'Failed steps:\n' + fails.join('\n') + '\n' : 'All steps ran.\n');
  console.log(fails.length ? 'Failed steps: ' + fails.join(' | ') : 'All steps ran.');
})().catch((e) => { console.error(e); process.exit(1); });
