/* AegisUI — Studio controller
 * Owns state, binds the instrument panel, pushes tokens into the live preview,
 * and keeps the compiler and exporter outputs in sync.
 */
(function (Aegis) {
  'use strict';
  const { color: C, tokens: T, compiler: CC, zip: Z, preview: P } = Aegis;
  const K = window.AegisContract || null;          // shared/aegis-contract.js (canonical token contract)
  const VAULT = window.AegisPresets || null;       // presets/aegis-presets.js (12 preset registry)
  const vaultGet = (id) => { try { return VAULT ? VAULT.get(id) : null; } catch (e) { return null; } }; // get() throws on unknown ids
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const STORE_KEY = 'aegisui:v1';
  const PREFS_KEY = 'aegisui:prefs:v1';

  /* ───────────── Persistence (best effort) ───────────── */
  const store = {
    get(key) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage unavailable */ } }
  };

  /** Read saved Studio state; empty, blocked or corrupt storage falls back to defaults. */
  function loadSaved() {
    let raw;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return { status: 'unavailable' }; }
    if (raw === null || raw === '') return { status: 'empty' };
    try {
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
      return { status: 'ok', obj };
    } catch (e) {
      try { localStorage.removeItem(STORE_KEY); } catch (err) { /* ignore */ }
      return { status: 'corrupt' };
    }
  }
  const saved = loadSaved();
  let state = T.sanitizeState(saved.status === 'ok' ? saved.obj : T.DEFAULT_STATE);
  const PREF_DEFAULTS = { tab: 'preview', fmt: 'claude', target: 'vanilla', mode: 'strict', scales: false, legacy: false, exp: 'css', panelW: 380, previewMode: 'light', vp: 'desktop' };
  const prefs = sanitizePrefs(store.get(PREFS_KEY));
  function sanitizePrefs(p) {
    const o = Object.assign({}, PREF_DEFAULTS);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return o;
    const pick = (k, ok) => { if (ok(p[k])) o[k] = p[k]; };
    pick('tab', (v) => ['preview', 'compiler', 'export'].includes(v));
    pick('fmt', (v) => Object.prototype.hasOwnProperty.call(CC.FORMATS, v));
    pick('target', (v) => Object.prototype.hasOwnProperty.call(CC.TARGETS, v));
    pick('mode', (v) => v === 'strict' || v === 'pragmatic');
    pick('scales', (v) => typeof v === 'boolean');
    pick('legacy', (v) => typeof v === 'boolean');
    pick('exp', (v) => ['css', 'json', 'canonical', 'config'].includes(v));
    pick('panelW', (v) => Number.isFinite(v));
    pick('previewMode', (v) => v === 'light' || v === 'dark');
    pick('vp', (v) => ['desktop', 'tablet', 'mobile'].includes(v));
    return o;
  }
  let tk = null;
  const MINE = window.AegisMyPresets || null;
  const validPresetKey = (k) => !!(T.PRESETS[k] || (typeof k === 'string' && ((k.startsWith('vault:') && vaultGet(k.slice(6))) || (k.startsWith('mine:') && MINE && MINE.get(k.slice(5))))));
  let presetKey = saved.status === 'ok' ? (validPresetKey(saved.obj._preset) ? saved.obj._preset : 'custom') : 'aegis';

  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const saveState = debounce(() => store.set(STORE_KEY, Object.assign({}, state, { _preset: presetKey })), 250);
  const savePrefs = debounce(() => store.set(PREFS_KEY, prefs), 250);

  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  const setPath = (obj, path, val) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((o, k) => o[k], obj)[last] = val; };
  const escHTML = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const slug = (s) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design');
  const bytes = (s) => { const n = new Blob([s]).size; return n > 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`; };

  /* ───────────── Toasts ───────────── */
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  /* ───────────── Clipboard & downloads ───────────── */
  async function copyText(text, label, fallbackEl) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${label}`);
    } catch (e) {
      if (fallbackEl) {
        const range = document.createRange();
        range.selectNodeContents(fallbackEl);
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        toast(ok ? `Copied ${label}` : 'Text selected. Press Ctrl+C or ⌘C to copy.');
      } else {
        toast('Clipboard is blocked here. Select the text and copy it manually.');
      }
    }
  }
  // Inside a claude.ai artifact, files go through the viewer's `downloads` capability;
  // everywhere else (local file, any web host) a normal blob download is used.
  let dlCap = null;
  const dlReady = window.claude && typeof window.claude.use === 'function'
    ? window.claude.use('downloads').then((d) => { dlCap = d; }).catch(() => { dlCap = null; })
    : null;

  async function download(name, content, type = 'text/plain;charset=utf-8') {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    if (dlReady) {
      await dlReady;
      if (dlCap) {
        try {
          await dlCap.save({ filename: name, data: blob });
          toast(`Saved ${name}`);
        } catch (e) {
          const code = e && e.code;
          if (code === 'declined') return;
          if (code === 'rejected_extension') toast(`This viewer can't save ${name}. Use Copy, or download the .zip bundle.`);
          else if (code === 'rate_limited') toast('A save prompt is already open.');
          else toast('Saving files is unavailable here. Use Copy instead.');
        }
        return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`Downloading ${name}`);
  }

  /* ───────────── Select population ───────────── */
  function fillSelect(el, items, value) {
    el.innerHTML = items.map(([v, l]) => `<option value="${escHTML(v)}">${escHTML(l)}</option>`).join('');
    if (value != null) el.value = String(value);
  }
  function populate() {
    renderFontOptions();
    fillSelect($('#t-ratio'), T.RATIOS.map((r) => [r.value, r.label]));
    fillSelect($('#m-easing'), Object.entries(T.EASINGS).map(([k, e]) => [k, e.label]));
    fillSelect($('#cc-target'), Object.entries(CC.TARGETS).map(([k, t]) => [k, t.label]), prefs.target);
    $('#cc-mode').value = prefs.mode;
    $('#cc-scales').checked = !!prefs.scales;
    $('#dtcg-legacy').checked = !!prefs.legacy;
    renderPresetSelect();
  }
  function renderFontOptions() {
    const base = Object.entries(T.FONT_STACKS).map(([k, f]) => [k, f.label]);
    ['heading', 'body', 'mono'].forEach((role) => {
      const c = state.type.custom && state.type.custom[role];
      fillSelect($('#t-' + role), c ? [['custom', c.label]].concat(base) : base);
    });
  }
  /** Studio starters plus the 12 AegisUI presets (value "vault:<id>"). */
  function renderPresetSelect() {
    const opt = (v, l) => `<option value="${escHTML(v)}">${escHTML(l)}</option>`;
    let html = `<optgroup label="Studio starters">${Object.entries(T.PRESETS).map(([k, p]) => opt(k, p.label)).join('')}</optgroup>`;
    if (VAULT && K) html += `<optgroup label="AegisUI presets (${VAULT.list().length})">${VAULT.list().map((p) => opt('vault:' + p.id, p.name)).join('')}</optgroup>`;
    const mine = MINE ? MINE.list() : [];
    if (mine.length) html += `<optgroup label="My presets (${mine.length})">${mine.map((p) => opt('mine:' + p.id, p.name)).join('')}</optgroup>`;
    if (presetKey === 'custom') html += opt('custom', 'Custom (edited)');
    const el = $('#ds-preset');
    el.innerHTML = html;
    el.value = presetKey;
  }
  /** Apply one of the 12 AegisUI presets through the canonical adapter. */
  function applyVaultPreset(id, quiet) {
    const doc = K ? vaultGet(id) : null;
    if (!doc) return false;
    state = T.sanitizeState(K.toStudioState(doc));
    presetKey = 'vault:' + id;
    syncControls(); update(); playMotion();
    if (doc.meta && doc.meta.defaultMode) setPreviewMode(doc.meta.defaultMode);
    if (!quiet) toast(`Loaded preset: ${doc.meta.name}`);
    return true;
  }

  function applyMyPreset(id, quiet) {
    const p = MINE && MINE.get(id);
    if (!p) return false;
    state = T.sanitizeState(T.clone(p.state));
    presetKey = 'mine:' + id;
    renderPresetSelect(); syncControls(); update(); playMotion();
    if (!quiet) toast(`Loaded your preset: ${p.name}`);
    return true;
  }

  /* ───────────── Write state → controls ───────────── */
  function syncControls() {
    renderFontOptions();
    $$('[data-bind]').forEach((el) => {
      const v = getPath(state, el.dataset.bind);
      if (el.type === 'radio') el.checked = String(v) === el.value;
      else el.value = String(v);
      if (el.type === 'range') paintRange(el);
    });
    $$('[data-hex-for]').forEach((el) => { el.value = $('#' + el.dataset.hexFor).value; el.removeAttribute('aria-invalid'); });
    const prefix = $('#ds-prefix'); prefix.value = state.prefix; prefix.removeAttribute('aria-invalid');
    const curve = currentCurve();
    curve.forEach((n, i) => { $('#bz-' + i).value = (+n).toFixed(2); });
    renderPresetSelect();
  }
  function paintRange(el) {
    const pct = ((el.value - el.min) / (el.max - el.min)) * 100;
    el.style.setProperty('--fill', pct + '%');
    const out = $(`output[for="${el.id}"]`);
    if (out) out.textContent = el.value + (el.dataset.unit || '');
  }
  const currentCurve = () => (state.motion.easing !== 'custom' && T.EASINGS[state.motion.easing].curve ? T.EASINGS[state.motion.easing].curve : state.motion.curve);

  function markCustom() {
    if (presetKey !== 'custom') { presetKey = 'custom'; renderPresetSelect(); }
  }

  /* ───────────── Bind controls ───────────── */
  function bindControls() {
    $$('[data-bind]').forEach((el) => {
      const evt = el.type === 'radio' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        if (el.type === 'radio' && !el.checked) return;
        const numeric = el.type === 'range' || el.dataset.type === 'number';
        let v = numeric ? parseFloat(el.value) : el.value;
        if (el.dataset.bind === 'name') v = el.value.trim() || 'Untitled';
        setPath(state, el.dataset.bind, v);
        if (el.type === 'range') paintRange(el);
        if (el.type === 'color') { const hex = $(`[data-hex-for="${el.id}"]`); if (hex) { hex.value = el.value; hex.removeAttribute('aria-invalid'); } }
        if (el.dataset.bind === 'motion.easing' && T.EASINGS[v].curve) {
          state.motion.curve = T.EASINGS[v].curve.slice();
          state.motion.curve.forEach((n, i) => { $('#bz-' + i).value = n.toFixed(2); });
          playMotion();
        }
        if (el.dataset.bind !== 'name') markCustom();
        update();
      });
    });

    $$('[data-hex-for]').forEach((el) => {
      el.addEventListener('input', () => {
        const raw = el.value.trim();
        const v = raw.startsWith('#') ? raw : '#' + raw;
        if (/^#[0-9a-f]{6}$/i.test(v)) {
          el.removeAttribute('aria-invalid');
          const picker = $('#' + el.dataset.hexFor);
          picker.value = v.toLowerCase();
          setPath(state, picker.dataset.bind, v.toLowerCase());
          markCustom(); update();
        } else {
          el.setAttribute('aria-invalid', 'true');
        }
      });
      el.addEventListener('blur', () => { el.value = $('#' + el.dataset.hexFor).value; el.removeAttribute('aria-invalid'); });
    });

    const prefix = $('#ds-prefix');
    prefix.addEventListener('input', () => {
      const v = prefix.value.trim().toLowerCase();
      if (/^[a-z][a-z0-9-]{0,11}$/.test(v)) { prefix.removeAttribute('aria-invalid'); state.prefix = v; markCustom(); update(); }
      else prefix.setAttribute('aria-invalid', 'true');
    });
    prefix.addEventListener('blur', () => { prefix.value = state.prefix; prefix.removeAttribute('aria-invalid'); });

    for (let i = 0; i < 4; i++) {
      $('#bz-' + i).addEventListener('input', () => {
        const vals = [0, 1, 2, 3].map((j) => parseFloat($('#bz-' + j).value));
        if (vals.some((n) => !Number.isFinite(n))) return;
        state.motion.curve = vals.map((n, j) => (j % 2 === 0 ? C.clamp(n, 0, 1) : C.clamp(n, -1, 2)));
        state.motion.easing = 'custom';
        $('#m-easing').value = 'custom';
        markCustom(); update(); playMotionSoon();
      });
    }

    $('#ds-preset').addEventListener('change', (e) => {
      const key = e.target.value;
      if (key.startsWith('vault:')) { applyVaultPreset(key.slice(6)); return; }
      if (key.startsWith('mine:')) { applyMyPreset(key.slice(5)); return; }
      if (!T.PRESETS[key]) return;
      state = T.sanitizeState(T.clone(T.PRESETS[key].state));
      presetKey = key;
      syncControls(); update(); playMotion();
      toast(`Loaded preset: ${T.PRESETS[key].label}`);
    });

    $('#btn-reset').addEventListener('click', () => {
      state = T.sanitizeState(T.clone(T.DEFAULT_STATE));
      presetKey = 'aegis';
      syncControls(); update();
      toast('Reset to Aegis Default');
    });

    $('#import-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result);
          state = T.sanitizeState(data.state || data);
          presetKey = 'custom';
          syncControls(); update();
          toast(`Imported ${file.name}`);
        } catch (err) {
          toast('That file is not a valid aegis.config.json.');
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    $('#btn-play').addEventListener('click', () => playMotion(true));
  }

  /* ───────────── Live tokens → preview ───────────── */
  function applyLive() {
    const css = T.toCSS(tk, { prefix: 'ae', root: '.ae-preview', dark: '.ae-preview[data-mode="dark"]', media: false, header: false });
    $('#ae-live-tokens').textContent = css;
  }

  /* ───────────── Instrument read-outs ───────────── */
  function swatchText(hex) { return C.contrast(hex, '#ffffff') >= C.contrast(hex, '#111111') ? '#ffffff' : '#111111'; }
  function renderRamp(el, family, interactive) {
    const scale = tk.scales[family];
    el.innerHTML = C.STOPS.map((st) => {
      const hex = scale[st];
      if (!interactive) return `<li><span style="background:${hex}" title="${family}-${st} ${hex}"></span></li>`;
      const anchor = family === 'primary' && tk.anchor === st;
      return `<li><button type="button" style="background:${hex};color:${swatchText(hex)}" data-copy="var(--${state.prefix}-${family}-${st})" ${anchor ? 'data-anchor' : ''}
        aria-label="${family} ${st}, ${hex}${anchor ? ', your input color' : ''}. Copy token." title="${hex}${anchor ? ' · input anchor' : ''}"><span>${st}</span></button></li>`;
    }).join('');
  }

  function renderInstruments() {
    renderRamp($('#ramp-primary'), 'primary', true);
    renderRamp($('#ramp-neutral'), 'neutral', true);
    $('#ramp-status').innerHTML = ['success', 'warning', 'danger', 'info'].map((k) => `<ol class="ramp ramp--mini" aria-label="${k} scale" id="ramp-${k}"></ol>`).join('');
    ['success', 'warning', 'danger', 'info'].forEach((k) => renderRamp($('#ramp-' + k), k, false));
    $('#primary-meta').textContent = `${tk.anchor ? 'anchor ' + tk.anchor + ' · ' : ''}${C.oklchString(state.color.primary)}`;
    $('#color-notes').textContent = tk.notes.join(' ');

    const ty = tk.typography;
    $('#meta-type').textContent = `${ty.base}px × ${ty.ratio}`;
    const headStack = T.fontStack(ty.families.heading.stack), bodyStack = T.fontStack(ty.families.body.stack);
    $('#type-specimen').innerHTML = ty.sizes.slice().reverse().map((s) => {
      const isHead = s.step >= 2;
      const px = Math.min(s.px, 44);
      return `<li><span class="k">${s.name}</span><span class="k">${s.px}px</span><span class="s" style="font-family:${escHTML(isHead ? headStack : bodyStack)};font-size:${px}px;line-height:${s.lineHeight};font-weight:${isHead ? ty.weights.heading : 400};letter-spacing:${s.tracking}em">${isHead ? 'Quarterly revenue' : 'Invoices settle in 2 days'}</span></li>`;
    }).join('');

    $('#meta-space').textContent = `${state.space.grid}px grid`;
    $('#space-specimen').innerHTML = tk.space.filter((s) => s.px > 0).map((s) =>
      `<li><span>space-${s.name}</span><span class="bar" style="width:${s.px}px"></span><span>${s.px}px</span></li>`).join('');

    $('#meta-radius').textContent = `md ${state.radius.base}px`;
    $('#radius-specimen').innerHTML = tk.radius.map((r) =>
      `<li><span class="tile" style="border-radius:${r.px === 9999 ? '50%' : r.px + 'px'}"></span><span>${r.name}</span></li>`).join('');

    $('#meta-shadow').textContent = `${state.shadow.depth} / 5`;
    $('#shadow-specimen').innerHTML = tk.shadows.light.map((s) =>
      `<li><span class="tile" style="box-shadow:${T.shadowCss(s)}"></span><span>${s.name}</span></li>`).join('');

    const curve = currentCurve();
    $('#meta-motion').textContent = `${state.motion.duration}ms`;
    const [x1, y1, x2, y2] = curve;
    const P1 = [x1 * 100, (1 - y1) * 100], P2 = [x2 * 100, (1 - y2) * 100];
    $('#curve-path').setAttribute('d', `M0,100 C${P1[0]},${P1[1]} ${P2[0]},${P2[1]} 100,0`);
    $('#curve-h1').setAttribute('x2', P1[0]); $('#curve-h1').setAttribute('y2', P1[1]);
    $('#curve-h2').setAttribute('x2', P2[0]); $('#curve-h2').setAttribute('y2', P2[1]);
    $('#curve-k1').setAttribute('cx', P1[0]); $('#curve-k1').setAttribute('cy', P1[1]);
    $('#curve-k2').setAttribute('cx', P2[0]); $('#curve-k2').setAttribute('cy', P2[1]);
    $('#curve-label').textContent = `Easing curve ${T.bez(curve)}`;
    const d = tk.motion.durations;
    $('#motion-hint').textContent = `fast ${d[1].ms}ms · base ${d[2].ms}ms · slow ${d[3].ms}ms · slower ${d[4].ms}ms. Enter and exit curves are derived from this curve.`;

    // Audit table
    const lightRows = tk.audit.filter((r) => r.mode === 'light');
    const pass = tk.audit.filter((r) => r.pass).length;
    $('#meta-audit').textContent = `${pass}/${tk.audit.length} pass`;
    const cell = (r) => r ? `<td class="${r.pass ? 'pass' : 'fail'}"><span class="chip" style="background:${r.bgHex};box-shadow:inset 0 0 0 3px ${r.bgHex}, inset 0 0 0 5px ${r.fgHex}"></span>${r.ratio.toFixed(2)} <span aria-hidden="true">${r.pass ? '✓' : '✗'}</span><span class="sr-only">${r.pass ? 'pass' : 'fail'}</span></td>` : '<td>—</td>';
    $('#audit tbody').innerHTML = lightRows.map((r) => {
      const dark = tk.audit.find((x) => x.mode === 'dark' && x.label === r.label);
      return `<tr><th scope="row">${escHTML(r.label)}</th><td>${r.min}</td>${cell(r)}${cell(dark)}</tr>`;
    }).join('');
  }

  /* ───────────── Motion demo ───────────── */
  let ballForward = false;
  function playMotion(manual) {
    const ball = $('#motion-ball');
    if (!ball || !ball.animate) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce && !manual) return;
    const track = ball.parentElement;
    const dist = Math.max(0, track.clientWidth - ball.offsetWidth - 8);
    ballForward = !ballForward;
    const from = ballForward ? 0 : dist, to = ballForward ? dist : 0;
    ball.getAnimations().forEach((a) => a.cancel());
    ball.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], {
      duration: Math.max(state.motion.duration * 1.5, 120), easing: T.bez(currentCurve()), fill: 'forwards'
    });
  }
  const playMotionSoon = debounce(() => playMotion(), 300);

  /* ───────────── Compiler ───────────── */
  function compilerOpts() { return { target: prefs.target, strict: prefs.mode === 'strict', fullScales: prefs.scales }; }

  function highlight(text, kind) {
    let h = escHTML(text);
    if (kind === 'css') {
      h = h.replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="c">$1</span>')
        .replace(/^(\s*)(--[\w-]+)(?=:)/gm, '$1<span class="k">$2</span>');
    } else if (kind === 'json') {
      h = h.replace(/("(?:[^"\\]|\\.)*")(\s*:)/g, '<span class="k">$1</span>$2')
        .replace(/(:\s*)("(?:[^"\\]|\\.)*")/g, '$1<span class="s">$2</span>');
    } else {
      h = h.replace(/^(#{1,6} .*|&lt;\/?[a-z_]+(?: [^&]*)?&gt;)$/gm, '<span class="h">$1</span>')
        .replace(/^(&gt; .*)$/gm, '<span class="c">$1</span>');
    }
    return h;
  }
  function setCode(pre, text, kind) {
    pre.firstElementChild.innerHTML = highlight(text, kind);
  }

  let compiled = {};
  function renderCompilerTabs() {
    const wrap = $('#fmt-tabs');
    wrap.innerHTML = Object.entries(CC.FORMATS).map(([k, f]) =>
      `<button type="button" role="tab" class="fmt-tab" id="fmt-tab-${k}" data-fmt="${k}" aria-controls="fmt-panel" aria-selected="${k === prefs.fmt}" tabindex="${k === prefs.fmt ? 0 : -1}">
        <span class="fmt-tab__name">${escHTML(f.label)}</span><span class="fmt-tab__sub">${escHTML(f.tool)}</span></button>`).join('');
    const tabs = $$('.fmt-tab', wrap);
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => { prefs.fmt = t.dataset.fmt; savePrefs(); selectFmt(); });
      t.addEventListener('keydown', (e) => {
        const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        const n = tabs[(i + dir + tabs.length) % tabs.length];
        prefs.fmt = n.dataset.fmt; savePrefs(); selectFmt(); n.focus();
      });
    });
  }
  function selectFmt() {
    $$('.fmt-tab').forEach((t) => { const on = t.dataset.fmt === prefs.fmt; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    $('#fmt-panel').setAttribute('aria-labelledby', 'fmt-tab-' + prefs.fmt);
    renderCompiler();
  }
  function renderCompiler() {
    const opts = compilerOpts();
    compiled = {};
    Object.entries(CC.FORMATS).forEach(([k, f]) => { compiled[k] = f.build(tk, opts); });
    const f = CC.FORMATS[prefs.fmt];
    const text = compiled[prefs.fmt];
    $('#fmt-file').textContent = f.file;
    $('#fmt-hint').textContent = f.hint;
    $('#fmt-stats').innerHTML = `<span>${text.split('\n').length} lines</span><span>${bytes(text)}</span><span>≈${Math.round(text.length / 4).toLocaleString()} tokens</span>`;
    setCode($('#fmt-output'), text, 'md');
  }

  /* ───────────── Exporter ───────────── */
  const EXPORTS = {
    css: { file: 'variables.css', ext: 'css', desc: 'CSS custom properties · light, dark, reduced motion', kind: 'css', mime: 'text/css;charset=utf-8' },
    json: { file: 'tokens.json', ext: 'json', desc: 'W3C Design Tokens (DTCG 2025.10)', kind: 'json', mime: 'application/json' },
    canonical: { file: 'aegis-tokens.json', ext: 'json', desc: 'AegisUI token format · Figma plugin, Auditor, presets', kind: 'json', mime: 'application/json' },
    config: { file: 'aegis.config.json', ext: 'cfg', desc: 'Studio settings · import to keep editing', kind: 'json', mime: 'application/json' }
  };
  let exported = {};
  function configJSON() {
    return JSON.stringify({ $schema: 'aegisui/config@1', generator: 'AegisUI', savedAt: new Date().toISOString(), state }, null, 2) + '\n';
  }
  function readme() {
    const p = state.prefix;
    return `# ${state.name} Design System

Generated by **AegisUI** on ${new Date().toISOString().slice(0, 10)}.

## What's inside

| Path | Purpose |
| --- | --- |
| \`styles/variables.css\` | CSS custom properties (\`--${p}-*\`): OKLCH-derived palettes, semantic light/dark roles, type scale, ${state.space.grid}px spacing grid, radius, elevation, motion. |
| \`tokens/aegis-tokens.json\` | The canonical AegisUI token document (\`aegis-tokens\` v1, see \`presets/schema/aegis-tokens.schema.json\`). Import it with the AegisUI Token Sync Figma plugin or validate against it in the Auditor. |
| \`tokens/tokens.json\` | The same tokens in W3C Design Tokens (DTCG 2025.10) format for Style Dictionary, Tokens Studio, Figma variables and other tools. |
| \`CLAUDE.md\` | Context for Claude Code. Keep it at the repository root. |
| \`.cursorrules\` | Always-on rules for Cursor. Keep it at the repository root. |
| \`AGENTS.md\` | Instructions for Codex, Jules, Copilot agent and other AGENTS.md-aware tools. |
| \`SYSTEM_PROMPT.md\` | A portable system prompt for API calls, Claude Projects or custom GPTs. |
| \`aegis.config.json\` | Studio settings. Import it in AegisUI to keep editing this system. |

## Quick start

\`\`\`html
<link rel="stylesheet" href="styles/variables.css">
\`\`\`

\`\`\`css
.card {
  background: var(--${p}-color-surface);
  color: var(--${p}-color-text);
  border: 1px solid var(--${p}-color-border);
  border-radius: var(--${p}-radius-lg);
  padding: var(--${p}-space-5);
  box-shadow: var(--${p}-shadow-sm);
}
\`\`\`

## Theming

- Light is the default. Dark follows \`prefers-color-scheme\` automatically.
- Force a theme with \`<html data-theme="dark">\` or \`<html data-theme="light">\`.
- Under \`prefers-reduced-motion: reduce\`, every duration token collapses to 0.01ms.

## Accessibility

Every semantic text/background pair was computed against WCAG 2.2 AA (4.5:1 text, 3:1 UI components and focus indicators). The AI rule files list the verified pairings so assistants only use combinations that pass.

## Updating

Don't edit these files by hand. Import \`aegis.config.json\` into AegisUI, change the system, and export again.
`;
  }
  function bundleFiles() {
    const root = slug(state.name) + '-design-system/';
    return [
      { name: root + 'README.md', content: readme() },
      { name: root + 'styles/variables.css', content: exported.css },
      { name: root + 'tokens/tokens.json', content: exported.json },
      { name: root + 'tokens/aegis-tokens.json', content: exported.canonical },
      { name: root + 'tailwind.config.js', content: tailwindConfig() },
      ...figmaFiles().map((f) => ({ name: root + 'figma/' + f.name, content: f.content })),
      { name: root + 'CLAUDE.md', content: compiled.claude },
      { name: root + '.cursorrules', content: compiled.cursor },
      { name: root + 'AGENTS.md', content: compiled.agents },
      { name: root + 'SYSTEM_PROMPT.md', content: compiled.system },
      { name: root + 'aegis.config.json', content: exported.config }
    ];
  }
  /** tailwind.config.js that points every value at the CSS variables, so light/dark keep working. */
  function tailwindConfig() {
    const p = state.prefix;
    const v = (n) => `var(--${p}-${n})`;
    const colors = {};
    Object.keys(tk.scales).forEach((fam) => { colors[fam] = {}; Object.keys(tk.scales[fam]).forEach((st) => { colors[fam][st] = v(`${fam}-${st}`); }); });
    Object.keys(tk.semantic.light).forEach((k) => { colors[k] = v(`color-${k}`); });
    const fontSize = {};
    tk.typography.sizes.forEach((z) => { fontSize[z.name] = [v(`font-size-${z.name}`), { lineHeight: v(`line-height-${z.name}`), letterSpacing: v(`tracking-${z.name}`) }]; });
    const spacing = {}; tk.space.forEach((z) => { spacing[z.name] = v(`space-${z.name}`); });
    const borderRadius = {}; tk.radius.forEach((z) => { borderRadius[z.name] = v(`radius-${z.name}`); });
    const boxShadow = {}; tk.shadows.light.forEach((z) => { boxShadow[z.name] = v(`shadow-${z.name}`); });
    const theme = { extend: { colors, fontFamily: { heading: [v('font-heading')], body: [v('font-body')], mono: [v('font-mono')] }, fontSize, spacing, borderRadius, boxShadow } };
    return `/**\n * ${state.name} — Tailwind config generated by AegisUI.\n * Load styles/variables.css first. Every value points at a CSS variable,\n * so dark mode and theme switches keep working.\n */\n/** @type {import('tailwindcss').Config} */\nmodule.exports = {\n  darkMode: ['selector', '[data-theme="dark"]'],\n  theme: ${JSON.stringify(theme, null, 2).replace(/\n/g, '\n  ')}\n};\n`;
  }
  /** One W3C token file per mode, in the shape Figma's "Import variables" reads. */
  function figmaFiles() {
    const hex = (x) => (typeof x === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(x) ? x : null);
    const prim = {};
    Object.keys(tk.scales).forEach((fam) => { prim[fam] = {}; Object.keys(tk.scales[fam]).forEach((st) => { prim[fam][st] = { $type: 'color', $value: tk.scales[fam][st] }; }); });
    const dims = (arr, key) => { const g = {}; arr.forEach((z) => { const px = z[key]; if (Number.isFinite(px)) g[z.name] = { $type: 'dimension', $value: { value: px, unit: 'px' } }; }); return g; };
    const mode = (m) => {
      const sem = {};
      Object.keys(tk.semantic[m]).forEach((k) => {
        const t = tk.semantic[m][k];
        if (t.ref) { const [fam, st] = t.ref.split('.'); if (tk.scales[fam] && tk.scales[fam][st]) sem[k] = { $type: 'color', $value: `{primitive.${fam}.${st}}` }; }
        else if (hex(t.hex)) sem[k] = { $type: 'color', $value: t.hex };
      });
      return JSON.stringify({ primitive: prim, color: sem, space: dims(tk.space, 'px'), radius: dims(tk.radius.filter((r) => r.px !== 9999), 'px') }, null, 2) + '\n';
    };
    const how = `# Import into Figma\n\n1. Open your Figma file and the Variables panel (no selection, then "Open variables").\n2. Make a collection, then choose Import and pick Light.tokens.json.\n3. Add a mode named Dark and import Dark.tokens.json into it.\n\nThe colour aliases (for example color.primary -> primitive.primary.600) stay linked.\nPrefer layers? Use Download > Copy for Figma in AegisUI and paste.\n`;
    return [{ name: 'Light.tokens.json', content: mode('light') }, { name: 'Dark.tokens.json', content: mode('dark') }, { name: 'README.md', content: how }];
  }
  function aiFiles() {
    const root = slug(state.name) + '-ai-rules/';
    return [
      { name: root + 'CLAUDE.md', content: compiled.claude },
      { name: root + '.cursorrules', content: compiled.cursor },
      { name: root + 'AGENTS.md', content: compiled.agents },
      { name: root + 'SYSTEM_PROMPT.md', content: compiled.system }
    ];
  }
  function downloadOne(kind) {
    renderAll(true);
    const base = slug(state.name);
    if (kind === 'zip') return downloadZip();
    if (kind === 'css') return download('variables.css', exported.css, EXPORTS.css.mime);
    if (kind === 'json') return download('tokens.json', exported.json, EXPORTS.json.mime);
    if (kind === 'tailwind') return download('tailwind.config.js', tailwindConfig(), 'text/javascript;charset=utf-8');
    if (kind === 'ai') return download(base + '-ai-rules.zip', Z.createZip(aiFiles()));
    if (kind === 'figma') return download(base + '-figma-variables.zip', Z.createZip(figmaFiles().map((f) => ({ name: base + '-figma-variables/' + f.name, content: f.content }))));
    if (kind === 'copy-screen') return copyScreenForFigma();
    if (kind === 'copy-colours') {
      const rec = K && K.readBaseline ? K.readBaseline() : null;
      const svg = rec && rec.status === 'ok' && window.AegisFigmaCopy ? window.AegisFigmaCopy.colours(rec.record) : null;
      if (!svg) { toast('There are no colours to copy yet. Change any setting and try again.'); return; }
      return window.AegisFigmaCopy.copy(svg).then((r) => toast(r.ok ? 'Colours copied. In Figma, press Cmd+V or Ctrl+V.' : 'Your browser blocked the copy. Allow clipboard access and try again.'));
    }
  }
  const SCREEN_NAMES = { dashboard: 'Dashboard', table: 'Customers', kanban: 'Roadmap', auth: 'Sign in', settings: 'Settings' };
  const VP_WIDTH = { desktop: 1440, tablet: 834, mobile: 390 };
  function copyScreenForFigma() {
    const F = window.AegisFigmaCopy;
    if (!F) { toast('Copy for Figma is still loading. Try again in a second.'); return; }
    const pressed = document.querySelector('#screen-switch [aria-pressed="true"]');
    const screen = SCREEN_NAMES[pressed ? pressed.dataset.screen : 'dashboard'] || 'Screen';
    const vp = $('#frame-device').dataset.vp || 'desktop';
    const mode = prefs.previewMode === 'dark' ? 'Dark' : 'Light';
    let svg;
    try {
      svg = F.capturePreview($('#preview-root'), { width: VP_WIDTH[vp] || 1440, name: (state.name || 'AegisUI') + ' / ' + screen + ' · ' + mode + ' · ' + vp });
    } catch (e) {
      toast('Copy for Figma could not read this screen. Please send feedback so I can fix it.');
      return;
    }
    return F.copy(svg).then((r) => toast(r.ok
      ? screen + ' copied as layers. In Figma, press Cmd+V or Ctrl+V.'
      : 'Your browser blocked the copy. Allow clipboard access and try again.'));
  }

  /* ───────────── Menus (More, Download) ───────────── */
  function bindMenus() {
    const menus = Array.from(document.querySelectorAll('[data-menu]'));
    const closeAll = (except) => menus.forEach((m) => { if (m === except) return; const b = m.querySelector('[aria-expanded]'); const pop = m.querySelector('.menu__pop'); if (b && pop && !pop.hidden) { pop.hidden = true; b.setAttribute('aria-expanded', 'false'); } });
    const items = (pop) => Array.from(pop.querySelectorAll('.menu__item'));
    menus.forEach((m) => {
      const b = m.querySelector('[aria-expanded]'); const pop = m.querySelector('.menu__pop');
      b.addEventListener('click', () => {
        const open = pop.hidden; closeAll(m); pop.hidden = !open; b.setAttribute('aria-expanded', String(open));
        if (open) { const f = items(pop)[0]; if (f) f.focus(); }
      });
      pop.addEventListener('keydown', (e) => {
        const list = items(pop); const i = list.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); pop.hidden = true; b.setAttribute('aria-expanded', 'false'); b.focus(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
        else if ((e.key === 'Enter' || e.key === ' ') && document.activeElement.tagName === 'LABEL') { e.preventDefault(); document.activeElement.click(); }
      });
      pop.addEventListener('click', (e) => { if (e.target.closest('.menu__item')) { pop.hidden = true; b.setAttribute('aria-expanded', 'false'); } });
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('[data-menu]')) closeAll(null); });
    $('#dl-menu').addEventListener('click', (e) => { const it = e.target.closest('[data-dl]'); if (it) downloadOne(it.dataset.dl); });
    document.querySelectorAll('label.menu__item').forEach((l) => l.setAttribute('tabindex', '0'));
  }

  /* ───────────── My presets (save, rename, delete) ───────────── */
  function bindMyPresets() {
    const btn = $('#btn-save-preset');
    if (!btn || !MINE) { if (btn) btn.hidden = true; return; }
    const dlg = document.createElement('dialog');
    dlg.className = 'mp-dialog'; dlg.id = 'mp-dialog'; dlg.setAttribute('aria-labelledby', 'mp-title');
    dlg.innerHTML = `<form method="dialog" class="mp-form" id="mp-form">
      <h2 id="mp-title">Save as your preset</h2>
      <label for="mp-name">Preset name</label>
      <div class="mp-row"><input id="mp-name" maxlength="40" autocomplete="off" required><button type="submit" class="btn btn--accent btn--sm" id="mp-save">Save</button></div>
      <p class="mp-hint" id="mp-status" role="status" aria-live="polite">Saved in this browser. It shows under My presets.</p>
      <h3>My presets</h3>
      <ul class="mp-list" id="mp-list"></ul>
      <div class="mp-actions"><button type="button" class="btn btn--ghost btn--sm" id="mp-close">Done</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const list = $('#mp-list', dlg);
    const render = () => {
      const all = MINE.list();
      list.innerHTML = all.length ? all.map((p) => `<li data-id="${escHTML(p.id)}">
        <input aria-label="Rename ${escHTML(p.name)}" value="${escHTML(p.name)}" maxlength="40">
        <button type="button" class="btn btn--ghost btn--sm" data-act="load">Use</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="del" aria-label="Delete ${escHTML(p.name)}">Delete</button></li>`).join('')
        : '<li class="mp-empty">None yet. Name your current settings above and save.</li>';
    };
    btn.addEventListener('click', () => {
      const cur = presetKey.startsWith('mine:') && MINE.get(presetKey.slice(5));
      $('#mp-name', dlg).value = cur ? cur.name : (state.name && state.name !== 'Aegis' ? state.name : '');
      $('#mp-status', dlg).textContent = 'Saved in this browser. It shows under My presets.';
      render(); dlg.showModal(); $('#mp-name', dlg).focus();
    });
    $('#mp-form', dlg).addEventListener('submit', (e) => {
      e.preventDefault();
      const rec = MINE.save($('#mp-name', dlg).value, state);
      if (!rec) { $('#mp-status', dlg).textContent = 'Give it a name first, then save.'; return; }
      presetKey = 'mine:' + rec.id; renderPresetSelect(); saveState(); render();
      $('#mp-status', dlg).textContent = `Saved "${rec.name}".`;
    });
    list.addEventListener('change', (e) => { const li = e.target.closest('li[data-id]'); if (li && e.target.tagName === 'INPUT' && MINE.rename(li.dataset.id, e.target.value)) { renderPresetSelect(); $('#mp-status', dlg).textContent = 'Renamed.'; } });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return; const id = b.closest('li').dataset.id;
      if (b.dataset.act === 'load') { applyMyPreset(id); dlg.close(); return; }
      MINE.remove(id); if (presetKey === 'mine:' + id) presetKey = 'custom'; renderPresetSelect(); render(); $('#mp-status', dlg).textContent = 'Deleted.';
    });
    $('#mp-close', dlg).addEventListener('click', () => dlg.close());
  }

  function renderExports() {
    exported.css = T.toCSS(tk);
    exported.json = T.toDTCG(tk, { legacy: prefs.legacy });
    exported.config = configJSON();
    exported.canonical = K ? JSON.stringify(canonicalDoc(), null, 2) + '\n' : '// shared/aegis-contract.js did not load\n';
    $('#export-files').innerHTML = Object.entries(EXPORTS).map(([k, f]) =>
      `<li><button type="button" class="file-btn" data-exp="${k}" ${prefs.exp === k ? 'aria-current="true"' : ''}>
        <span class="file-btn__ext" aria-hidden="true">${f.ext}</span>
        <span><span class="file-btn__name">${f.file}</span><span class="file-btn__desc">${f.desc}</span></span>
        <span class="file-btn__size">${bytes(exported[k])}</span></button></li>`).join('');
    const files = bundleFiles();
    const root = slug(state.name) + '-design-system/';
    $('#bundle-meta').textContent = `${root.slice(0, -1)}.zip · ${files.length} files`;
    $('#bundle-list').innerHTML = files.map((f) => `<li><span>${escHTML(f.name.slice(root.length))}</span><span>${bytes(f.content)}</span></li>`).join('');
    const f = EXPORTS[prefs.exp];
    $('#exp-file').textContent = f.file;
    $('#exp-hint').textContent = f.desc;
    $('#exp-stats').innerHTML = `<span>${exported[prefs.exp].split('\n').length} lines</span><span>${bytes(exported[prefs.exp])}</span>`;
    $('#dtcg-legacy-wrap').hidden = prefs.exp !== 'json';
    setCode($('#exp-output'), exported[prefs.exp], f.kind);
  }
  function downloadZip() {
    renderAll(true);
    const blob = Z.createZip(bundleFiles());
    download(slug(state.name) + '-design-system.zip', blob);
  }

  /* ───────────── Orchestration ───────────── */
  let activeTab = prefs.tab;
  function renderAll(force) {
    if (force || activeTab === 'compiler') renderCompiler();
    if (force || activeTab === 'export') { if (!compiled.claude) renderCompiler(); renderExports(); }
  }
  const renderOutputsSoon = debounce(() => renderAll(false), 120);
  function update() {
    tk = T.build(state);
    applyLive();
    renderInstruments();
    renderOutputsSoon();
    saveState();
    saveBaseline();
  }

  /* ───────────── Workspace tabs ───────────── */
  function bindWorkspaceTabs() {
    const tabs = $$('.wtab');
    const select = (tab, focus) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        $('#' + t.getAttribute('aria-controls')).hidden = !on;
      });
      activeTab = tab.id.replace('tab-', '');
      prefs.tab = activeTab; savePrefs();
      renderAll(false);
      if (focus) tab.focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(t));
      t.addEventListener('keydown', (e) => {
        const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (dir) { e.preventDefault(); select(tabs[(i + dir + tabs.length) % tabs.length], true); }
        if (e.key === 'Home') { e.preventDefault(); select(tabs[0], true); }
        if (e.key === 'End') { e.preventDefault(); select(tabs[tabs.length - 1], true); }
      });
    });
    select($('#tab-' + (['preview', 'compiler', 'export'].includes(prefs.tab) ? prefs.tab : 'preview')));
  }

  function setPreviewMode(m) {
    $('#preview-root').dataset.mode = m;
    $('#mode-toggle').setAttribute('aria-checked', String(m === 'dark'));
    prefs.previewMode = m; savePrefs();
  }

  /* ───────────── Active token baseline (shared with the Auditor) ───────────── */
  let lastBaselineJSON = '';
  let baselineWarned = false;
  /** Studio's own --<prefix>-* variables (light mode) so the Auditor recognises both naming schemes. */
  function studioVars() {
    const css = T.toCSS(tk, { media: false, header: false });
    const block = css.slice(0, css.indexOf('}'));
    const out = {};
    block.replace(/^\s*(--[\w-]+):\s*([^;]+);/gm, (_, k, v) => { out[k] = v.trim(); return ''; });
    return out;
  }
  function canonicalDoc() { return K.fromStudio(tk, { defaultMode: state.source ? state.source.defaultMode : 'light' }); }
  const saveBaseline = debounce(() => {
    if (!K) return;
    const doc = canonicalDoc();
    const json = JSON.stringify(doc) + state.prefix;
    if (json === lastBaselineJSON) return;
    const res = K.writeBaseline(doc, { origin: 'studio', presetId: state.source ? state.source.presetId : null, prefix: state.prefix, extraVars: studioVars() });
    if (res.ok) { lastBaselineJSON = json; baselineWarned = false; }
    else if (!baselineWarned) { baselineWarned = true; toast(`The Auditor can't see these tokens: ${res.reason}`); }
  }, 300);

  /** Another tab changed Studio settings: adopt them without echoing a write back. */
  function bindCrossTab() {
    window.addEventListener('storage', (e) => {
      if (e.key !== STORE_KEY || e.newValue === null) return;
      let obj;
      try { obj = JSON.parse(e.newValue); } catch (err) { return; }
      if (!obj || typeof obj !== 'object') return;
      const next = T.sanitizeState(obj);
      if (JSON.stringify(next) === JSON.stringify(state)) return;
      state = next;
      presetKey = validPresetKey(obj._preset) ? obj._preset : 'custom';
      syncControls(); update();
      toast('Updated from another tab');
    });
  }

  /* ───────────── Preview toolbar ───────────── */
  function bindPreview(api) {
    const sw = $('#screen-switch');
    const reflect = (name) => $$('button', sw).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.screen === name)));
    api.onScreen(reflect);
    sw.addEventListener('click', (e) => { const b = e.target.closest('[data-screen]'); if (b) api.setScreen(b.dataset.screen); });

    const vp = $('#viewport-switch');
    const setVp = (v) => { $('#frame-device').dataset.vp = v; $$('button', vp).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vp === v))); prefs.vp = v; savePrefs(); };
    vp.addEventListener('click', (e) => { const b = e.target.closest('[data-vp]'); if (b) setVp(b.dataset.vp); });
    setVp(prefs.vp);

    $('#mode-toggle').addEventListener('click', () => setPreviewMode(prefs.previewMode === 'dark' ? 'light' : 'dark'));
    setPreviewMode(prefs.previewMode);
  }

  /* ───────────── Splitter ───────────── */
  function bindSplitter() {
    const sp = $('#splitter');
    const setW = (w) => {
      w = Math.round(C.clamp(w, 280, Math.min(640, window.innerWidth - 360)));
      document.documentElement.style.setProperty('--st-panel-w', w + 'px');
      sp.setAttribute('aria-valuenow', String(w));
      prefs.panelW = w; savePrefs();
    };
    setW(prefs.panelW);
    sp.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      sp.dataset.dragging = '';
      const move = (ev) => setW(ev.clientX);
      const up = () => { delete sp.dataset.dragging; sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', up);
    });
    sp.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 40 : 10;
      if (e.key === 'ArrowLeft') { e.preventDefault(); setW(prefs.panelW - step); }
      if (e.key === 'ArrowRight') { e.preventDefault(); setW(prefs.panelW + step); }
      if (e.key === 'Home') { e.preventDefault(); setW(280); }
      if (e.key === 'End') { e.preventDefault(); setW(640); }
    });
  }

  /* ───────────── Output actions ───────────── */
  function bindOutputs() {
    $('#cc-target').addEventListener('change', (e) => { prefs.target = e.target.value; savePrefs(); renderAll(true); });
    $('#cc-mode').addEventListener('change', (e) => { prefs.mode = e.target.value; savePrefs(); renderAll(true); });
    $('#cc-scales').addEventListener('change', (e) => { prefs.scales = e.target.checked; savePrefs(); renderAll(true); });
    $('#fmt-copy').addEventListener('click', () => copyText(compiled[prefs.fmt], CC.FORMATS[prefs.fmt].file, $('#fmt-output')));
    $('#fmt-download').addEventListener('click', () => download(CC.FORMATS[prefs.fmt].file, compiled[prefs.fmt], 'text/markdown;charset=utf-8'));

    $('#export-files').addEventListener('click', (e) => { const b = e.target.closest('[data-exp]'); if (!b) return; prefs.exp = b.dataset.exp; savePrefs(); renderExports(); });
    $('#dtcg-legacy').addEventListener('change', (e) => { prefs.legacy = e.target.checked; savePrefs(); renderExports(); });
    $('#exp-copy').addEventListener('click', () => copyText(exported[prefs.exp], EXPORTS[prefs.exp].file, $('#exp-output')));
    $('#exp-download').addEventListener('click', () => download(EXPORTS[prefs.exp].file, exported[prefs.exp], EXPORTS[prefs.exp].mime));
    $('#btn-zip').addEventListener('click', downloadZip);
    bindMenus();
    bindMyPresets();

    $('#controls').addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy]');
      if (b) copyText(b.dataset.copy, b.dataset.copy);
    });
  }

  /* ───────────── Boot ───────────── */
  function init() {
    populate();
    syncControls();
    const api = P.mount($('#preview-root'));
    bindControls();
    bindPreview(api);
    bindSplitter();
    bindOutputs();
    renderCompilerTabs();
    $('#fmt-panel').setAttribute('aria-labelledby', 'fmt-tab-' + prefs.fmt);
    update();
    bindCrossTab();
    if (saved.status === 'corrupt') toast('Saved Studio settings were unreadable, so the defaults were loaded.');
    // ?preset=<id> (e.g. from the Preset Vault's "Open in Studio") seeds the generator once.
    let qp = null;
    try { qp = new URLSearchParams(location.search).get('preset'); } catch (e) { qp = null; }
    let qm = null;
    try { qm = new URLSearchParams(location.search).get('mine'); } catch (e) { qm = null; }
    if (qm && /^[a-z0-9]{1,24}$/.test(qm)) {
      if (!applyMyPreset(qm)) toast('That saved preset is not in this browser.');
      try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* sandbox */ }
    }
    if (qp && /^[a-z0-9-]{1,40}$/.test(qp)) {
      if (!applyVaultPreset(qp)) toast(`Unknown preset "${qp}". Kept your current settings.`);
      try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* file:// or sandbox */ }
    }
    bindWorkspaceTabs();
    setTimeout(() => playMotion(), 400);
    Aegis.app = { get state() { return state; }, get tokens() { return tk; }, get presetKey() { return presetKey; }, renderAll, canonicalDoc: () => (K ? canonicalDoc() : null), applyVaultPreset };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.Aegis = window.Aegis || {});
