/* AegisUI · My presets: Studio settings a member saved under their own name.
 * Kept in this browser (localStorage), up to 50. Used by the Studio's preset
 * menu and by the Preset Vault's "My presets" list. */
(function (root) {
  'use strict';
  var KEY = 'aegisui:mypresets:v1', MAX = 50;
  function read() {
    try { var a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a.filter(function (p) { return p && p.id && p.name && p.state; }) : []; }
    catch (e) { return []; }
  }
  function write(a) { try { localStorage.setItem(KEY, JSON.stringify(a.slice(0, MAX))); return true; } catch (e) { return false; } }
  function clean(name) { return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40); }
  function id() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  root.AegisMyPresets = {
    KEY: KEY,
    list: read,
    get: function (pid) { return read().filter(function (p) { return p.id === pid; })[0] || null; },
    save: function (name, state) {
      name = clean(name); if (!name) return null;
      var a = read(), same = a.filter(function (p) { return p.name.toLowerCase() === name.toLowerCase(); })[0];
      var rec = { id: same ? same.id : id(), name: name, savedAt: new Date().toISOString(), state: JSON.parse(JSON.stringify(state)) };
      a = a.filter(function (p) { return p.id !== rec.id; }); a.unshift(rec);
      return write(a) ? rec : null;
    },
    rename: function (pid, name) {
      name = clean(name); if (!name) return false;
      var a = read(); a.forEach(function (p) { if (p.id === pid) p.name = name; }); return write(a);
    },
    remove: function (pid) { return write(read().filter(function (p) { return p.id !== pid; })); }
  };
})(window);
