/* The app Sheetsmith builds from a workbook: screens for its tables, forms and sheets, its rules and macros.
   Needs window.SE (runtime/formula.js + runtime/vba.js) and <script id="ss-data"> {bp, app, seed, meta}.
   Modes: 'server' (runtime/server.py: shared by everyone on the network), 'local' (opened as a file: this browser
   only), 'preview' (inside the Sheetsmith studio: in memory). window.SS_MODE forces one. */
(function () {
  'use strict';
  var SE = window.SE;
  var DATA = JSON.parse(document.getElementById('ss-data').textContent);
  var BP = DATA.bp, APP = DATA.app || {}, META = DATA.meta || {};
  var MODE = window.SS_MODE || (location.protocol === 'file:' ? 'local' : 'server');
  var KEY = 'ss.' + (APP.appId || 'app');
  var SCREENS = (APP.screens || []).filter(function (s) { return !s.hidden; });
  var wb, machine, store, current = null, ui = {}, selection = null, people = 0, here = [], openRec = '', recHook = null, status = MODE, queueSize = 0;
  /* Who this is and what they may do (People and access; levels = null: everything), and what the app is set to. The server
     decides: this only keeps buttons away that wouldn't work. Levels: 0 no access, 1 look, 2 change after approval, 3 change, 4 approve too. */
  var ME = { on: false, name: '', owner: false, role: '', levels: null, closed: [] }, CONF = { guards: APP.guards || [], forms: {}, sig: '' }, waitN = 0, excelSay = '';
  function ro(sheet) { return !!(APP.readOnly || (ME.levels && !ME.owner && (ME.levels[sheet] || 0) < 2)); }
  function myName() { return ME.on ? ME.name : store_get('who', '') || ''; }
  function guardsOn() { return CONF.guards.filter(function (g) { return g.mode === 'warn' || g.mode === 'stop'; }); }

  /* ------------------------------------------------------------------------------------ helpers */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function store_get(k, d) { try { var v = localStorage.getItem(KEY + '.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function store_set(k, v) { try { localStorage.setItem(KEY + '.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  var ICONS = {
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
    grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.7c2.2.6 3.5 2.4 3.5 5.3"/>',
    box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
    check: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
    swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
    calc: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 11h2M14 11h2M8 15h2M14 15h2M8 19h2M14 19h2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    wallet: '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/>',
    down: '<path d="M12 4v12M6 10l6 6 6-6M4 20h16"/>', up: '<path d="m6 15 6-6 6 6"/>', dn: '<path d="m6 9 6 6 6-6"/>', more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>', stop: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>', moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
    back: '<path d="M4 9h10a6 6 0 0 1 0 12H8"/><path d="M8 4 3.5 9 8 14"/>', copies: '<rect x="4" y="8" width="13" height="13" rx="2"/><path d="M8 4.5h10a2.5 2.5 0 0 1 2.5 2.5v10"/>',
    paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>'
  };
  function icon(n, cls) { return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[n] || ICONS.table) + '</svg>'; }
  function toast(msg, kind) {
    var box = document.querySelector('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    var t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg; box.appendChild(t);
    setTimeout(function () { t.remove(); }, kind === 'bad' ? 7000 : 3200);
  }
  function modal(html, opts) {
    opts = opts || {};
    var w = document.createElement('div');
    w.className = 'modal-wrap';
    w.innerHTML = '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' + (opts.noClose ? '' : '<button class="btn ghost icon x" data-close aria-label="Close">' + icon('x') + '</button>') + html + '</div>';
    document.body.appendChild(w);
    var done = false;
    function close(v) { if (done) return; done = true; w.remove(); document.removeEventListener('keydown', key); if (opts.onclose) opts.onclose(v); }
    function key(e) { if (e.key === 'Escape' && !opts.noClose) close(); }
    document.addEventListener('keydown', key);
    w.addEventListener('mousedown', function (e) { if (e.target === w && !opts.noClose) close(); });
    w.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) close(); });
    setTimeout(function () { var f = w.querySelector('[autofocus], input:not([type=hidden]):not([readonly]), select, textarea, .btn.primary'); if (f) f.focus(); }, 30);
    return { el: w.querySelector('.modal'), close: close };
  }
  function busy(btn, p) { if (!btn) return p; btn.disabled = true; btn.classList.add('busy'); var d = function () { btn.disabled = false; btn.classList.remove('busy'); }; p.then(d, d); return p; }
  function singular(s) { s = String(s || ''); return /ies$/i.test(s) ? s.slice(0, -3) + 'y' : /sses$/i.test(s) ? s.slice(0, -2) : /s$/i.test(s) && !/ss$/i.test(s) ? s.slice(0, -1) : s; }
  function initials(s) { var p = String(s || '?').trim().split(/\s+/); return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase(); }
  function hash(s) { var h = 0; s = String(s); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  var TAGS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d', '#ea580c'];
  function tagStyle(text, cf) {
    if (cf && (cf.fill || cf.color)) return 'background:' + (cf.fill || 'var(--surface-2)') + ';color:' + (cf.color || 'inherit');
    var c = TAGS[hash(text) % TAGS.length];
    return 'background:color-mix(in srgb,' + c + ' 14%,transparent);color:color-mix(in srgb,' + c + ' 80%,var(--ink))';
  }
  function cfStyle(cf) {
    if (!cf) return '';
    var s = '';
    if (cf.fill) s += 'background:' + cf.fill + ';';
    if (cf.color) s += 'color:' + cf.color + ';';
    if (cf.bold) s += 'font-weight:700;';
    if (cf.strike) s += 'text-decoration:line-through;';
    return s;
  }
  function luminance(hex) { var h = hex.replace('#', ''); var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }

  /* ------------------------------------------------------------------------------------ values */
  var DEFAULT_FMT = { date: 'd mmm yyyy', datetime: 'd mmm yyyy h:mm', time: 'h:mm AM/PM', percent: '0%', money: '#,##0.00', number: 'General', integer: '0' };
  function fmtFor(col, cellFmt) { return cellFmt || (col && col.fmt) || (col && DEFAULT_FMT[col.type]) || null; }
  function show(v, fmt, type) {
    if (v == null || v === '') return '';
    if (SE.isErr(v)) return v === SE.LOCKED ? '(no access)' : v.code;
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (type === 'bool' && typeof v === 'number') return v ? 'Yes' : 'No';
    return SE.formatValue(v, fmt);
  }
  function isNumType(t) { return /^(number|integer|money|percent)$/.test(t); }
  function noteOf(macro) { return (APP.notes || {})[macro.split('.').pop().toLowerCase()] || ''; }
  function colSpecs(sc, t) {
    var by = {};
    (sc.columns || []).forEach(function (c) { by[c.name] = c; });
    return t.columns.map(function (c, j) { var s = by[c.name] || { name: c.name, label: c.name, type: c.calc ? 'formula' : 'text' }; return Object.assign({ j: j }, s, { fmt: s.fmt || c.fmt }); });
  }
  function colValidation(t, j) {
    var c = t._c1 + j, sheet = t.sheet;
    if (t._d2 >= t._d1) { var v = wb.validationAt(sheet, t._d1, c); if (v) return v; }
    var s = wb.sheet(sheet);
    for (var i = 0; i < (s.validations || []).length; i++) {
      var rule = s.validations[i];
      for (var q = 0; q < rule.sqref.length; q++) { var a = SE.parseArea(rule.sqref[q]); if (a && c >= a.c1 && c <= a.c2 && a.r1 >= t._r1 && a.r1 <= t._d1 + 1) return { rule: rule, origin: a }; }
    }
    return null;
  }
  function optionsFor(t, j, col, r) {
    var v = colValidation(t, j), c = t._c1 + j;
    if (v && v.rule.type === 'list') { var lo = wb.listOptions(v, t.sheet, r || Math.max(t._d1, v.origin.r1), c); return lo.locked ? null : lo.map(SE.toStr); }
    if (col.type === 'choice') {
      var seen = {}, out = [];
      wb.rows(t).forEach(function (row, i) { var x = wb.value(t.sheet, t._d1 + i, c); if (x != null && x !== '') { var k = SE.toStr(x); if (!seen[k.toLowerCase()]) { seen[k.toLowerCase()] = 1; out.push(k); } } });
      return out.sort();
    }
    return null;
  }

  /* ------------------------------------------------------------------------------------ stores */
  function MemoryStore() {}
  MemoryStore.prototype.load = function () { return Promise.resolve({ state: clone(DATA.seed) }); };
  MemoryStore.prototype.send = function () { return Promise.resolve(); };
  MemoryStore.prototype.reset = function () { return Promise.resolve(clone(DATA.seed)); };

  /* Which columns the data was saved with: a new download of the app can have them in another order. */
  function columnNames() { var o = {}; (BP.tables || []).forEach(function (t) { o[t.name] = t.columns.map(function (c) { return c.name; }); }); return o; }
  /* Data saved by an earlier download, fitted to this one: new sheets and tables are added, columns matched by name. */
  function adoptState(old, oldCols) {
    var seed = clone(DATA.seed), cols = columnNames();
    Object.keys(seed.sheets).forEach(function (n) { if (!old.sheets[n]) old.sheets[n] = seed.sheets[n]; });
    Object.keys(seed.tables).forEach(function (n) {
      if (!old.tables[n]) { old.tables[n] = seed.tables[n]; return; }
      var was = oldCols && oldCols[n];
      if (!was || JSON.stringify(was) === JSON.stringify(cols[n])) return;
      var at = cols[n].map(function (c) { return was.findIndex(function (w) { return w.toLowerCase() === c.toLowerCase(); }); });
      old.tables[n].rows.forEach(function (r) { r.c = at.map(function (i) { return i < 0 ? null : r.c[i] || null; }); });
    });
    return old;
  }
  function LocalStore() { this.timer = null; this.told = false; }
  LocalStore.prototype.load = function () {
    var saved = store_get('state', null);
    if (saved && saved.state && saved.state.sheets) return Promise.resolve({ state: saved.built === META.built ? saved.state : adoptState(saved.state, saved.cols) });
    return Promise.resolve({ state: clone(DATA.seed) });
  };
  LocalStore.prototype.save = function () {
    clearTimeout(this.timer); this.timer = null;
    var ok = store_set('state', { built: META.built, cols: columnNames(), state: wb.state });
    if (!ok && !this.told) toast('This browser couldn\'t save your change (its storage is full or switched off). Use Export to keep a copy.', 'bad');
    this.told = !ok;
    setStatus(ok ? 'local' : 'unsaved');
  };
  LocalStore.prototype.send = function () {
    var self = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.save(); }, 250);
    return Promise.resolve({});
  };
  LocalStore.prototype.start = function () {
    var self = this;
    window.addEventListener('pagehide', function () { if (self.timer) self.save(); });
    window.addEventListener('storage', function (e) {  // the app is open in another tab too: show what was saved there
      if (e.key !== KEY + '.state' || !e.newValue || self.timer) return;
      try { remote(JSON.parse(e.newValue).state); } catch (x) { console.warn(x); }
    });
  };
  LocalStore.prototype.reset = function () { clearTimeout(this.timer); this.timer = null; try { localStorage.removeItem(KEY + '.state'); } catch (e) {} return Promise.resolve(clone(DATA.seed)); };

  /* Changes travel in batches with an id, one after the other. A batch stays on this device (also when the page is
     closed) until the server has it, and the server takes each id once, so weak Wi-Fi never loses or doubles anything.
     A batch made on top of a value someone else changed is refused (conflicts) and waits for the person's choice. */
  function rnd() { return Math.random().toString(36).slice(2, 10); }
  function ServerStore() {
    this.rev = 0; this.epoch = ''; this.queue = []; this.parked = []; this.running = null; this.onRemote = null; this.noticeSeen = 0; this.adopted = []; this.told = false;
    var id = null; try { id = sessionStorage.getItem('ss.tab'); if (!id) { id = rnd() + rnd(); sessionStorage.setItem('ss.tab', id); } } catch (e) {}
    this.tab = id || rnd() + rnd();
  }
  ServerStore.prototype.api = function (path, body) {
    var opts = { headers: { 'Content-Type': 'application/json', 'X-Who': encodeURIComponent(store_get('who', '') || ''), 'X-Client': this.tab }, credentials: 'same-origin' };
    if (body !== undefined) { opts.method = 'POST'; opts.body = JSON.stringify(body); }
    return fetch(path, opts).then(function (r) {
      if (r.status === 401) { var e = new Error('pin'); e.pin = true; throw e; }
      if (r.ok) return r.json();
      return r.json().then(null, function () { return {}; }).then(function (d) { var x = new Error(d.error || 'Server said ' + r.status); x.status = r.status; x.owner = d.owner; throw x; });
    });
  };
  ServerStore.prototype.keep = function () {
    var all = this.parked.concat(this.queue).map(function (b) { return { id: b.id, ops: b.ops, parked: b.conflicts || b.guards ? 1 : 0, who: b.who, macro: b.macro, undo: b.undo, sure: b.sure }; }), k = 'queue.' + this.tab;
    queueSize = this.queue.length;
    if (!all.length) { try { localStorage.removeItem(KEY + '.' + k); this.adopted.forEach(function (x) { localStorage.removeItem(x); }); } catch (e) {} this.adopted = []; this.unsafe = false; return; }
    this.unsafe = !store_set(k, all);
  };
  ServerStore.prototype.load = function () {
    var self = this;
    return this.api('api/state').then(function (r) {
      self.take(r); self.noticeSeen = r.notice ? r.notice.rev : 0;
      // changes that were still waiting when this page (or another tab) was closed
      try {
        var mine = [], me = ME.on ? ME.name : '';
        for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(KEY + '.queue.') === 0) mine.push(k); }
        mine.forEach(function (x) {
          var all = JSON.parse(localStorage.getItem(x)) || [];
          if (all.some(function (b) { return b && b.who && b.who !== me; })) return;  // someone else's, on a shared device: they wait until that person signs in
          self.adopted.push(x);
          all.forEach(function (b) { if (b && b.id && b.ops && !self.queue.some(function (q) { return q.id === b.id; })) self.queue.push({ id: b.id, ops: b.ops, who: b.who, macro: b.macro, undo: b.undo, sure: b.sure }); });
        });
      } catch (e) { console.warn(e); }
      self.keep();
      return r;
    });
  };
  ServerStore.prototype.take = function (r) {
    this.rev = r.rev; this.epoch = r.epoch || this.epoch;
    if (r.here) { here = r.here.filter(function (p) { return p.id !== store.tab; }); people = r.here.length; }
    problem = r.problem || (r.problem === '' ? '' : problem);
    if (r.conf) setConf(r.conf);
    if (r.wait != null) { waitN = r.wait; excelSay = r.excel || ''; }
  };
  /* What this person may do and what the app is set to. When their access changed, the page is fetched again. */
  function setConf(c) {
    var me = JSON.stringify(c.me), first = !CONF.sig;
    if (!first && me !== JSON.stringify(ME)) { location.reload(); return; }
    ME = c.me; CONF = { guards: c.guards || [], forms: c.forms || {}, sig: c.sig };
    if (ME.on) host.user = ME.name;
  }
  ServerStore.prototype.start = function () {
    var self = this;
    var tick = function () { self.timer = setTimeout(function () { self.poll().then(tick, tick); }, document.hidden ? 12000 : 2500); };
    if (this.queue.length) { toast('Sending ' + plural(this.queue.length, 'change') + ' that ' + (this.queue.length === 1 ? 'was' : 'were') + ' still waiting on this device.'); this.flush(); }
    tick();
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { clearTimeout(self.timer); self.poll().then(tick, tick); } });
    window.addEventListener('beforeunload', function (e) { if (self.unsafe) { e.preventDefault(); e.returnValue = ''; } });  // only when the waiting changes couldn't be kept in this browser
  };
  ServerStore.prototype.poll = function () {
    var self = this;
    if (this.queue.length) return this.flush();
    var s = typeof current === 'string' ? pageName(current) : current ? current.label : '';
    return this.api('api/state?conf=' + CONF.sig + '&since=' + this.rev + '&epoch=' + encodeURIComponent(this.epoch) + '&s=' + encodeURIComponent(s) + '&r=' + encodeURIComponent(openRec)).then(function (r) {
      setStatus('server');
      var same = !r.epoch || r.epoch === self.epoch;
      if (same && r.rev < self.rev) return;  // an answer from before our own last save
      var news = r.state && (r.rev !== self.rev || !same);
      if (news && macros) { here = r.here || []; paintHere(); return; }  // a macro is running (or asking something): the news waits, so the macro doesn't lose its own changes
      self.take(r);
      if (news && self.onRemote) self.onRemote(r.state);
      if (r.notice && r.notice.rev > self.noticeSeen) { if (r.notice.who !== (myName() || 'Someone')) toast(r.notice.who + ' ' + r.notice.text + '.'); self.noticeSeen = r.notice.rev; }
      updateFoot(); paintHere(); if (recHook) recHook();
    }, function (e) { if (e.pin) location.reload(); here = []; setStatus('off'); });
  };
  function sheetOfOp(op) { var t = op.tb && wb.tableByName(op.tb); return t ? t.sheet : op.s; }
  /* Resolves to {} when the server has it, {offline: true} when it waits, {conflict: true} when the person has to choose
     (or the change waits for approval). opt: macro = its name, undo = the line of the history, sure = warnings were accepted. */
  ServerStore.prototype.send = function (ops, opt) {
    if (!ops || !ops.length || APP.readOnly) return Promise.resolve({});
    if (ME.levels && ops.every(function (op) { return ro(sheetOfOp(op)); })) return Promise.resolve({});  // trying values on a sheet they may only look at
    opt = opt || {};
    var self = this, b = { id: this.tab.slice(0, 8) + '-' + Date.now().toString(36) + '-' + rnd(), ops: clone(ops), who: ME.on ? ME.name : undefined, macro: opt.macro, undo: opt.undo, sure: opt.sure };
    this.queue.push(b); this.keep();
    if (this.unsafe && !this.told) { this.told = true; toast('This browser can\'t keep waiting changes. Leave the page open until it says Live.', 'bad'); }
    return new Promise(function (resolve) { b.done = resolve; self.flush(); });
  };
  ServerStore.prototype.flush = function () {
    var self = this;
    if (this.running) return this.running;
    if (!this.queue.length) return Promise.resolve();
    var over = function () { self.running = null; };
    this.running = this.step();
    this.running.then(over, over);
    return this.running;
  };
  ServerStore.prototype.step = function () {
    var self = this, b = this.queue[0];
    if (!b) return Promise.resolve();
    return this.api('api/ops', { base: this.rev, batch: b.id, ops: b.ops, macro: b.macro, undo: b.undo, sure: b.sure }).then(function (r) {
      self.queue.shift();
      self.rev = r.rev; self.epoch = r.epoch || self.epoch;
      setStatus('server');
      var clash = r.conflicts && r.conflicts.length;
      if (clash) { b.conflicts = r.conflicts; self.absorb(b); self.parked.push(b); }
      if (r.guards) { clash = true; b.guards = r.guards; self.follow(b); self.parked.push(b); }
      self.keep();
      if (r.state && self.onRemote) self.onRemote(r.state);
      (r.renumbered || []).forEach(function (x) { toast('Number ' + x.from + ' was just taken by someone else, so yours is ' + x.to + '.'); });
      if (r.pending) { toast('Sent for approval. It shows here for everyone once someone approves it.', 'good'); waitN++; }
      if (b.done) b.done(clash ? { conflict: true } : r.pending ? { conflict: true, pending: true } : {});
      if (clash) askConflicts();
      updateFoot();
      return self.step();
    }, function (e) {
      if (e.pin) { location.reload(); return; }
      if (e.status === 422 || e.status === 400 || e.status === 403) {  // it can never be saved: say so, and show what the server has
        self.queue.shift(); self.keep(); toast(e.message, 'bad');
        if (b.done) b.done({ conflict: true });
        self.rev = -1;
        return self.step();
      }
      setStatus(e.status === 507 ? 'full' : 'off');
      if (e.status === 507 && !self.fullTold) { self.fullTold = true; toast(e.message, 'bad'); }
      self.queue.forEach(function (q) { if (q.done) { q.done({ offline: true }); q.done = null; } });
      updateFoot();
    });
  };
  /* Later waiting changes to the same thing join the question, so it is asked once, with the newest answer. */
  ServerStore.prototype.absorb = function (b) {
    var gone = b.conflicts[0].kind === 'gone', keys = {};
    b.conflicts.forEach(function (c) { keys[gone ? c.tb + '|' + c.id : opKey(c)] = 1; });
    this.queue.forEach(function (q) {
      q.ops = q.ops.filter(function (op) {
        if (op.t !== 'rset' && op.t !== 'cell') return true;
        if (!keys[gone ? op.tb + '|' + op.id : opKey(op)]) return true;
        var mine = b.ops.filter(function (o) { return opKey(o) === opKey(op); })[0];
        if (mine) { mine.v = op.v; mine.f = op.f; mine.z = op.z; } else b.ops.push(op);
        return false;
      });
    });
    this.queue = this.queue.filter(function (q) { if (!q.ops.length && q.done) q.done({ conflict: true }); return q.ops.length; });
  };
  /* Later waiting changes to rows that weren't taken go with them. */
  ServerStore.prototype.follow = function (b) {
    var fresh = {};
    b.ops.forEach(function (o) { if (o.t === 'radd') fresh[o.tb + '|' + o.id] = 1; });
    this.queue.forEach(function (q) { q.ops = q.ops.filter(function (o) { if (!o.id || !fresh[o.tb + '|' + o.id]) return true; b.ops.push(o); return false; }); });
    this.queue = this.queue.filter(function (q) { if (!q.ops.length && q.done) q.done({ conflict: true }); return q.ops.length; });
  };
  ServerStore.prototype.reset = function () { return Promise.reject(new Error('Reset the data on the server computer: python server.py --reset')); };
  var problem = '';
  function opKey(o) { return o.tb ? o.tb + '|' + o.id + '|' + o.ci : o.s + '!' + o.a; }
  function plural(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }

  /* What is being edited, by row id (rows move when others add and delete), with the value the person saw. */
  function raw(c) { var o = {}; if (c && c.v != null) o.v = c.v; if (c && c.f) o.f = c.f; return o; }
  function targetOf(sheet, r, c) {
    var t = wb.tableAt(sheet, r, c), row = t && wb.rows(t)[r - t._d1];
    if (row) return { sheet: sheet, r: r, c: c, tb: t.name, id: row.id, ci: c - t._c1, was: raw(row.c[c - t._c1]) };
    return { sheet: sheet, r: r, c: c, was: raw((wb.state.sheets[sheet] || { cells: {} }).cells[SE.addr(r, c)]) };
  }
  function setTarget(tg, v) {
    var r = tg.r, ops;
    if (tg.tb) {
      var t = wb.tableByName(tg.tb), i = wb.rows(t).findIndex(function (x) { return x.id === tg.id; });
      if (i < 0) { var cell = SE.cellFromInput(v); return [{ t: 'rset', tb: tg.tb, id: tg.id, ci: tg.ci, v: cell.v, f: cell.f || null, was: tg.was }]; }  // deleted meanwhile: the server says by whom
      r = tg.r = t._d1 + i;
    }
    ops = wb.setCell(tg.sheet, r, tg.c, v);
    ops.forEach(function (op) { if (op.t === 'cell' || op.t === 'rset') op.was = tg.was; });
    return ops;
  }
  /* New data from the server or another tab, without taking away what the person is typing. */
  function remote(st) {
    wb.state = st; wb.index();
    if (store.queue) store.queue.forEach(function (b) { wb.apply(clone(b.ops)); });
    if (recHook) recHook();
    if (document.querySelector('.modal-wrap')) { renderNav(); return; }
    if (root.querySelector('table.sheet td input')) { renderNav(); return; }  // a cell is being typed in: drawn again when it's done
    var a = document.activeElement;
    if (a && a.closest && a.closest('[data-sheetform]') && current && current.kind === 'form') { refreshForm(root.querySelector('[data-view]'), current); return; }
    var q = a && a.matches && a.matches('[data-q]') ? a.selectionStart : null;
    renderScreen();
    if (q != null) { var n = root.querySelector('[data-q]'); if (n) { n.focus(); try { n.setSelectionRange(q, q); } catch (x) {} } }
  }

  /* ------------------------------------------------------------------------------------ two people, one value */
  function opPlace(op) {
    if (!op.tb) { var p = SE.parseA1(op.a); return { label: op.s + ' ' + op.a, fmt: wb.fmtAt(op.s, p.r, p.c), type: '' }; }
    var sc = SCREENS.filter(function (s) { return s.table === op.tb; })[0], t = wb.tableByName(op.tb), c = sc && t ? colSpecs(sc, t)[op.ci] : null;
    return { label: c ? c.label || c.name : op.tb, fmt: c && fmtFor(c, null), type: c ? c.type : '' };
  }
  function opShow(op, cell) { if (cell && cell.f) return '=' + cell.f; var p = opPlace(op), s = show(cell ? cell.v : null, p.fmt, p.type); return s === '' ? '(empty)' : s; }
  function rowName(tb, id) {
    var sc = SCREENS.filter(function (s) { return s.table === tb; })[0], t = wb.tableByName(tb); if (!sc || !t) return '';
    var i = wb.rows(t).findIndex(function (r) { return r.id === id; }), tc = colSpecs(sc, t).filter(function (c) { return c.name === sc.titleCol; })[0];
    return i >= 0 && tc ? show(wb.value(t.sheet, t._d1 + i, t._c1 + tc.j), fmtFor(tc, null), tc.type) : '';
  }
  var asking = false;
  function askConflicts() {
    var b = !asking && store.parked && store.parked[0];
    if (!b) return;
    asking = true;
    if (b.guards) { askGuards(b); return; }
    var finish = function (ops, fire) {
      store.parked.shift(); store.keep(); asking = false;
      ops = ops.filter(Boolean);
      if (ops.length) {
        wb.apply(clone(ops));
        store.send(ops, { macro: b.macro, undo: b.undo, sure: b.sure }).then(function (r) {
          if (r.conflict || !fire || b.undo) return;
          var bySheet = {};
          ops.forEach(function (op) {
            var p = op.t === 'cell' ? SE.parseA1(op.a) : null, sh = op.s, t = op.tb && wb.tableByName(op.tb);
            if (t && op.t === 'rset') { var i = wb.rows(t).findIndex(function (x) { return x.id === op.id; }); if (i >= 0) { p = { r: t._d1 + i, c: t._c1 + op.ci }; sh = t.sheet; } }
            if (p) (bySheet[sh] = bySheet[sh] || []).push(p);
          });
          return Object.keys(bySheet).reduce(function (ch, k) { return ch.then(function () { return fireChange(k, bySheet[k]); }); }, Promise.resolve());
        }).then(renderScreen);
        toast('Saved', 'good');
      }
      renderScreen(); askConflicts();
    };
    var gone = b.conflicts.filter(function (c) { return c.kind === 'gone'; })[0];
    var when = function (c) { return c.at ? ', ' + logWhen(c.at) : ''; };
    if (gone) {
      var mine = b.ops.filter(function (o) { return o.t === 'rset'; });
      var g = modal('<h2>' + esc((gone.who || 'Someone') + ' deleted this row while you were changing it') + '</h2><p>' + esc(gone.tb) + (gone.row ? ': <b>' + esc(gone.row) + '</b>' : '') + '<span class="muted">' + esc(when(gone)) + '</span></p>' +
        '<div class="mine-list"><b>What you typed</b>' + mine.map(function (o) { return '<div>' + esc(opPlace(o).label) + ': ' + esc(opShow(o, o)) + '</div>'; }).join('') + '</div>' +
        (gone.trash ? '' : '<p class="muted">The row can\'t be brought back from here. An older copy in Backups may still have it.</p>') +
        '<div class="foot"><button class="btn" data-leave>Leave it deleted</button>' + (gone.trash ? '<button class="btn primary" data-back>' + icon('back') + 'Bring it back with my change</button>' : '') + '</div>', { noClose: true });
      g.el.querySelector('[data-leave]').addEventListener('click', function () { g.close(); finish([]); });
      var bb = g.el.querySelector('[data-back]');
      if (bb) bb.addEventListener('click', function () {
        var put = function () { g.close(); finish(b.ops.map(function (o) { var n = clone(o); delete n.was; return n; }), true); };
        busy(bb, store.api('api/undelete', { id: gone.trash }).then(function (r) { store.rev = r.rev; remote(r.state); put(); }, function (e) {
          if (wb.rows(wb.tableByName(gone.tb)).some(function (r) { return r.id === gone.id; })) put(); else toast(e.status ? e.message : 'The server can\'t be reached right now. Try again in a moment.', 'bad');
        }));
      });
      return;
    }
    var hot = b.conflicts.filter(function (c) { return c.kind === 'edited'; });
    if (hot.length) {
      var h = modal('<h2 tabindex="-1" autofocus>' + esc((hot[0].who || 'Someone') + ' just changed ' + (hot.length === 1 ? 'a row' : hot.length + ' rows') + ' you are deleting') + '</h2><div class="mine-list">' +
        hot.slice(0, 8).map(function (c) { return '<div><b>' + esc(c.row) + '</b><br>' + esc(opPlace(c).label) + ' is now ' + esc(opShow(c, c.now)) + '<span class="muted">' + esc(when(c)) + '</span></div>'; }).join('') + (hot.length > 8 ? '<div>and ' + (hot.length - 8) + ' more</div>' : '') + '</div>' +
        '<p class="muted">' + (b.ops.length > hot.length ? 'This was one step with ' + plural(b.ops.length, 'change') + ', so it happens as a whole or not at all.' : 'Deleted rows can be brought back from Backups.') + '</p>' +
        '<div class="foot"><button class="btn" data-any>Delete anyway</button><button class="btn primary" data-keep>Keep ' + (hot.length === 1 ? 'the row' : 'the rows') + '</button></div>', { noClose: true });
      h.el.querySelector('[data-keep]').addEventListener('click', function () { h.close(); finish([]); toast('Nothing was deleted'); });
      h.el.querySelector('[data-any]').addEventListener('click', function () {
        h.close(); finish(b.ops.map(function (o) { var n = clone(o); if (n.t === 'rdel') delete n.was; return n; }));
      });
      return;
    }
    var cs = b.conflicts, picks = {}, others = b.ops.filter(function (o) { return o.t === 'rset' || o.t === 'cell'; }).filter(function (o) { return !cs.some(function (c) { return opKey(c) === opKey(o); }); });
    var who = cs[0].who || 'Someone', many = cs.some(function (c) { return c.tb !== cs[0].tb || c.id !== cs[0].id; }), name = cs[0].tb && !many ? rowName(cs[0].tb, cs[0].id) : '';
    var m = modal('<h2 tabindex="-1" autofocus>' + esc(who + ' changed this while you were working on it') + '</h2><p class="muted">Nothing is lost: both versions are here. Choose which one stays' + (name ? ' in <b>' + esc(name) + '</b>' : '') + '.</p>' +
      cs.map(function (c, k) {
        var o = b.ops[c.i] || b.ops.filter(function (x) { return opKey(x) === opKey(c); })[0];
        return '<fieldset class="clash"><legend>' + esc((many && c.tb ? (rowName(c.tb, c.id) || c.tb) + ': ' : '') + opPlace(c).label) + '</legend>' +
          '<label><input type="radio" name="k' + k + '" value="theirs"><span><small>' + esc((c.who || 'Someone') + when(c)) + '</small><b>' + esc(opShow(c, c.now)) + '</b></span></label>' +
          '<label><input type="radio" name="k' + k + '" value="mine"><span><small>' + (b.undo ? 'With the undo' : 'You, just now') + '</small><b>' + esc(opShow(c, o)) + '</b></span></label></fieldset>';
      }).join('') + (others.length ? '<p class="small muted">Saved with it: ' + esc(others.slice(0, 6).map(function (o) { return (o.tb && o.id !== cs[0].id ? rowName(o.tb, o.id) + ' ' : '') + opPlace(o).label + ' ' + opShow(o, o); }).join(', ') + (others.length > 6 ? ' and ' + (others.length - 6) + ' more' : '')) + '</p>' : '') +
      '<div class="foot">' + (cs.length > 1 ? '<button class="btn left" data-all="theirs">All of ' + esc(who) + '\'s</button><button class="btn" data-all="mine">All of mine</button>' : '') + '<button class="btn primary" data-done disabled>Save this choice</button></div>', { noClose: true, wide: cs.length > 1 });
    var done = m.el.querySelector('[data-done]');
    var check = function () { cs.forEach(function (c, k) { var x = m.el.querySelector('[name=k' + k + ']:checked'); picks[k] = x && x.value; }); done.disabled = cs.some(function (c, k) { return !picks[k]; }); };
    m.el.addEventListener('change', check);
    m.el.addEventListener('click', function (e) { var a = e.target.closest('[data-all]'); if (a) { m.el.querySelectorAll('[value=' + a.getAttribute('data-all') + ']').forEach(function (x) { x.checked = true; }); check(); } });
    done.addEventListener('click', function () {
      var ops = b.ops.map(function (o) {
        var k = cs.findIndex(function (c) { return opKey(c) === opKey(o); });
        if (k < 0) return o;
        if (picks[k] === 'theirs') return null;
        return Object.assign({}, o, { was: cs[k].now });
      });
      m.close(); finish(ops, true);
    });
  }

  /* Values an input guard doesn't want: everything of that step waits here until the person decides. */
  function askGuards(b) {
    var gs = b.guards, stop = gs.some(function (g) { return g.mode === 'stop'; }), bad = {}, fresh = {};
    b.ops.forEach(function (o) { if (o.t === 'radd') fresh[o.id] = 1; });
    gs.forEach(function (g) { if (g.mode === 'stop' || !stop) bad[fresh[g.id] ? g.tb + '|' + g.id : g.tb + '|' + g.id + '|' + g.ci] = 1; });
    var rest = b.ops.filter(function (o) { return !bad[o.tb + '|' + o.id] && !bad[o.tb + '|' + o.id + '|' + o.ci]; });
    var m = modal('<h2 tabindex="-1" autofocus>' + (stop ? 'Not saved: ' : 'Is this right? ') + plural(gs.length, 'value') + (gs.length === 1 ? ' doesn\'t' : ' don\'t') + ' fit</h2>' + (b.macro ? '<p class="muted">Written by the macro ' + esc(b.macro) + '.</p>' : '') + '<div class="mine-list">' +
      gs.slice(0, 12).map(function (g) { return '<div><b>' + esc(g.col) + '</b>: ' + esc(g.value || '(empty)') + ' <span class="muted">' + esc(g.row || '') + '</span><br>' + esc(g.message) + '</div>'; }).join('') + (gs.length > 12 ? '<div>and ' + (gs.length - 12) + ' more</div>' : '') + '</div>' +
      '<p class="muted">' + (b.ops.length > 1 ? 'This step had ' + plural(b.ops.length, 'change') + '. ' : '') + 'None of it is saved yet.</p>' +
      '<div class="foot"><button class="btn" data-drop>Don\'t save</button>' + (stop && rest.length && !b.macro ? '<button class="btn primary" data-rest>Save the rest</button>' : '') + (stop ? '' : '<button class="btn primary" data-sure>Save it anyway</button>') + '</div>', { noClose: true });
    var over = function (ops, sure) {
      m.close(); store.parked.shift(); store.keep(); asking = false;
      if (ops.length) { wb.apply(clone(ops)); store.send(ops, { macro: b.macro, sure: sure || b.sure }).then(function (r) { if (!r.conflict) toast('Saved', 'good'); renderScreen(); }); }
      renderScreen(); askConflicts();
    };
    m.el.addEventListener('click', function (e) {
      if (e.target.closest('[data-drop]')) over([]);
      if (e.target.closest('[data-rest]')) over(rest);
      if (e.target.closest('[data-sure]')) over(b.ops, true);
    });
  }

  /* ------------------------------------------------------------------------------------ who is here */
  function dotOf(p) { return '<span class="face" style="--c:' + TAGS[hash(p.name || p.id) % TAGS.length] + '" title="' + esc((p.name || 'Someone') + (p.s ? ' · ' + p.s : '')) + '">' + esc(initials(p.name || '?')) + '</span>'; }
  function paintHere() {
    if (!root) return;
    root.querySelectorAll('.onrow').forEach(function (x) { x.remove(); });
    here.forEach(function (p) {
      if (!p.r) return;
      root.querySelectorAll('[data-row="' + String(p.r).replace(/["\\]/g, '') + '"]').forEach(function (row) {
        var cell = row.querySelector('td, h3 span'); if (!cell) return;
        var s = document.createElement('span'); s.className = 'onrow'; s.innerHTML = dotOf(p); s.title = (p.name || 'Someone') + ' has this open'; cell.insertBefore(s, cell.firstChild);
      });
    });
  }
  function hereMenu() {
    modal('<h2>Here now</h2><div class="here-list"><div>' + dotOf({ id: 'me', name: myName() || 'You' }) + '<b>' + esc(myName() || 'You') + '</b><span class="muted">you</span></div>' +
      here.map(function (p) { return '<div>' + dotOf(p) + '<b>' + esc(p.name || 'Someone') + '</b><span class="muted">' + esc(p.s || '') + (p.r ? ', a record open' : '') + '</span></div>'; }).join('') + '</div>' +
      (here.length ? '' : '<p class="muted">Nobody else has the app open right now.</p>') + '<div class="foot">' + (ME.on ? '' : '<button class="btn" data-who data-close>Change my name</button>') + '<button class="btn primary" data-close>Close</button></div>');
  }

  function setStatus(s) { if (status !== s) { status = s; updateFoot(); } if (s === 'server' && store) store.fullTold = false; }

  /* ------------------------------------------------------------------------------------ macros host */
  var host = {
    user: '',
    msgbox: function (prompt, buttons, title) {
      renderScreen();
      return new Promise(function (resolve) {
        var kind = buttons % 8, iconBits = buttons & 0x70;
        var sets = { 0: [['OK', 1]], 1: [['Cancel', 2], ['OK', 1]], 2: [['Abort', 3], ['Retry', 4], ['Ignore', 5]], 3: [['Cancel', 2], ['No', 7], ['Yes', 6]], 4: [['No', 7], ['Yes', 6]], 5: [['Cancel', 2], ['Retry', 4]] }[kind] || [['OK', 1]];
        var ic = iconBits === 16 ? ['stop', 'bad'] : iconBits === 48 ? ['warn', 'warn'] : iconBits === 32 ? ['help', ''] : ['info', ''];
        var answered = false;
        var m = modal('<h2>' + esc(title || APP.title) + '</h2><div class="msg ' + ic[1] + '">' + icon(ic[0]) + '<div>' + esc(prompt) + '</div></div>' +
          '<div class="foot">' + sets.map(function (b, i) { return '<button class="btn' + (i === sets.length - 1 ? ' primary' : '') + '" data-v="' + b[1] + '">' + b[0] + '</button>'; }).join('') + '</div>',
          { noClose: kind !== 1 && kind !== 3 && kind !== 5 && kind !== 0, onclose: function () { if (!answered) resolve(kind === 4 ? 7 : kind === 0 ? 1 : 2); } });
        m.el.addEventListener('click', function (e) { var b = e.target.closest('[data-v]'); if (b) { answered = true; m.close(); resolve(+b.getAttribute('data-v')); } });
      });
    },
    inputbox: function (prompt, title, dflt) {
      renderScreen();
      return new Promise(function (resolve) {
        var answered = false;
        var m = modal('<h2>' + esc(title || APP.title) + '</h2><form data-ib><label class="field"><span>' + esc(prompt) + '</span><input type="text" name="v" value="' + esc(dflt || '') + '" autofocus></label>' +
          '<div class="foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">OK</button></div></form>',
          { onclose: function () { if (!answered) resolve(null); } });
        m.el.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); answered = true; var v = m.el.querySelector('[name=v]').value; m.close(); resolve(v); });
      });
    },
    toast: function (t) { toast(t); },
    log: function (t) { if (window.console) console.log('[macro] ' + t); },
    activeSheet: function () { return current && current.sheet; },
    selection: function () { return selection; }
  };

  function applyResult(res, quiet, name) {
    if (!res) return Promise.resolve();
    var p = res.ops && res.ops.length ? store.send(res.ops, { macro: name || 'a macro' }) : Promise.resolve();
    if (res.noAccess && quiet) { toast(res.error, 'bad'); renderScreen(); return p; }
    if (res.activate) { var sc = SCREENS.filter(function (s) { return s.sheet === res.activate; })[0]; if (sc && sc !== current) go(sc.id); }
    if (!res.ok && res.error) {
      modal('<h2>The macro stopped</h2><div class="msg bad">' + icon('stop') + '<div><b>' + esc(res.error) + '</b>' +
        (res.proc ? '<p class="muted small">In ' + esc(res.module + '.' + res.proc) + (res.line ? ', line ' + res.line : '') + '. Changes it made before stopping are kept.</p>' : '') + '</div></div>' +
        '<div class="foot"><button class="btn primary" data-close>OK</button></div>');
    } else if (!quiet && res.ok && (!res.ops || !res.ops.length) && !res.shownSomething) { /* nothing to say */ }
    renderScreen();
    return p;
  }
  var macros = 0;
  /* While a macro runs, other people's changes wait; what it wrote is compared by the server like any other change. */
  function during(run) {
    var snap = wb.anyLocked || (MODE !== 'server' && guardsOn().length) ? clone(wb.state) : null;
    macros++; wb._hit = false;
    var end = function () { macros--; }, p = run();
    p.then(end, end);
    if (!snap) return p;
    return p.then(function (res) {
      if (!res) return res;
      var stop = function (why) { wb.state = snap; wb.index(); return { ok: false, noAccess: true, ops: [], error: why }; };
      if (wb._hit) return stop('This macro needs a sheet you don\'t have access to, so it changed nothing.');
      var bad = MODE === 'server' ? [] : SE.guardCheck(wb, guardsOn(), res.ops || []).filter(function (g) { return g.mode === 'stop'; });
      return bad.length ? stop('An input guard stopped it, so nothing was changed. ' + bad[0].col + ': ' + bad[0].message) : res;
    });
  }
  /* The newest data first, so a macro doesn't work on what was true some seconds ago. Never waits long for a weak network. */
  function newest() {
    if (MODE !== 'server' || status === 'off' || !store.poll) return Promise.resolve();
    return Promise.race([store.poll(), new Promise(function (ok) { setTimeout(ok, 1500); })]);
  }
  function runMacro(name, label, btn) {
    var p = newest().then(function () { return during(function () { return machine.run(name, { sheet: current && current.sheet, caller: label || name }); }); }).then(function (res) { return applyResult(res, false, label || name); });
    return busy(btn, p);
  }
  function fire(event, sheet, rng) { return during(function () { return machine.fire(event, sheet, rng); }).then(function (r) { return applyResult(r, true, event); }); }
  /* After someone edits cells: the sheet's Worksheet_Change (once per cell), then Workbook_SheetChange. */
  function fireChange(sheet, cells) {
    if (APP.events === false || !machine) return Promise.resolve();
    var chain = Promise.resolve();
    cells.forEach(function (c) {
      chain = chain.then(function () { return fire('Worksheet_Change', sheet, { sheet: sheet, r1: c.r, c1: c.c, r2: c.r, c2: c.c }); })
        .then(function () { return fire('Workbook_SheetChange', sheet, { sheet: sheet, r1: c.r, c1: c.c, r2: c.r, c2: c.c }); });
    });
    return chain;
  }

  /* ------------------------------------------------------------------------------------ frame */
  var root;
  function mark() { return '<span class="mark">' + esc(initials(APP.title)) + '</span>'; }
  function navItems(active) {
    return SCREENS.map(function (s) {
      var n = s.kind === 'table' && wb.tableByName(s.table) ? wb.rows(wb.tableByName(s.table)).length : '';
      return '<a href="#' + encodeURIComponent(s.id) + '" class="' + (s === active ? 'on' : '') + '">' + icon(s.icon) + '<span>' + esc(s.label) + '</span>' + (n !== '' ? '<span class="count">' + n + '</span>' : '') + '</a>';
    }).join('') + (MODE === 'server' ? (waitN || active === 'waiting' ? navPage('waiting', 'check', active, waitN || '') : '') + navPage('activity', 'clock', active) + navPage('backups', 'copies', active) + navPage('tools', 'sliders', active, excelSay ? '!' : '') : '');
  }
  function navPage(id, ic, active, n) {
    return '<a href="#' + id + '" class="' + (active === id || (id === 'tools' && active !== 'waiting' && TOOLS[active]) ? 'on' : '') + '">' + icon(ic) + '<span>' + pageName(id) + '</span>' + (n ? '<span class="count tl-n">' + n + '</span>' : '') + '</a>';
  }
  function statusPill() {
    if (status === 'preview') return '<span class="pill preview"><span class="dot"></span>Preview</span>';
    if (status === 'local') return '<span class="pill"><span class="dot"></span>Saved in this browser</span>';
    if (status === 'unsaved') return '<span class="pill off"><span class="dot"></span>Not saved</span>';
    if (status === 'full') return '<span class="pill off"><span class="dot"></span>Server can\'t save: ' + plural(queueSize, 'change') + ' waiting</span>';
    if (status === 'off') return '<span class="pill off"><span class="dot"></span>Offline' + (queueSize ? ': ' + queueSize + ' change' + (queueSize > 1 ? 's' : '') + ' waiting' : '') + '</span>';
    return '<button class="pill live" data-here title="Who is using the app now"><span class="dot"></span>Live' + (here.length ? '<span class="faces">' + here.slice(0, 4).map(dotOf).join('') + '</span>' + (here.length > 4 ? '+' + (here.length - 4) : '') : '') + '</button>';
  }
  function foot() {
    return statusPill() +
      (allActions().length ? '<button class="linkbtn" data-macros>' + icon('bolt') + 'Macros</button>' : '') +
      '<button class="linkbtn" data-export>' + icon('down') + 'Export</button>' +
      '<button class="linkbtn" data-theme>' + icon('moon') + 'Light / dark</button>' +
      (MODE === 'server' ? '<button class="linkbtn" data-who>' + icon('user') + esc(myName() || 'Set your name') + '</button>' : '') +
      '<button class="linkbtn" data-about>' + icon('info') + 'About this app</button>';
  }
  function updateFoot() { var f = root && root.querySelector('.side-foot'); if (f) f.innerHTML = foot(); var p = root && root.querySelector('[data-toppill]'); if (p) p.innerHTML = statusPill(); }
  function frame() {
    var banner = MODE === 'local' ? '<div class="banner">' + icon('info') + '<span>Opened as a file, so changes are saved in this browser only. To share it on your network, run <b>server.py</b> (see README.txt).</span></div>' : '';
    root.innerHTML = banner + '<div class="app"><aside class="side"><div class="brand">' + mark() + '<div><b>' + esc(APP.title) + '</b><span>' + esc(APP.subtitle || 'Made from ' + ((BP.file && BP.file.name) || 'a workbook')) + '</span></div></div>' +
      '<nav class="nav"></nav><div class="side-foot"></div></aside>' +
      '<div class="main"><header class="top"><div class="brand">' + mark() + '<div><b>' + esc(APP.title) + '</b></div></div><span data-toppill></span></header>' +
      '<main class="wrap" data-view></main></div></div><nav class="tabs"></nav>';
    updateFoot();
  }
  function renderNav() {
    root.querySelector('.nav').innerHTML = navItems(current);
    var tabs = SCREENS.slice(0, SCREENS.length > 4 ? 3 : 4);
    root.querySelector('.tabs').innerHTML = tabs.map(function (s) { return '<a href="#' + encodeURIComponent(s.id) + '" class="' + (s === current ? 'on' : '') + '">' + icon(s.icon) + '<span>' + esc(s.label) + '</span></a>'; }).join('') +
      (SCREENS.length > 4 || allActions().length || MODE === 'server' ? '<button data-moremenu>' + icon('more') + '<span>More</span></button>' : '');
  }
  function allActions() {
    var acts = (APP.actions || []).slice(), seen = {};
    acts.forEach(function (a) { seen[a.macro.toLowerCase()] = 1; });
    (APP.extraMacros || []).forEach(function (n) { if (!seen[n.toLowerCase()]) acts.push({ macro: n, label: n.replace(/_/g, ' '), sheet: null }); });
    return acts.filter(function (a) { return !a.hidden && !(ME.levels && a.sheet && ro(a.sheet)); });
  }

  /* ------------------------------------------------------------------------------------ routing */
  function go(id) { location.hash = '#' + encodeURIComponent(id); }
  function route() {
    var h = decodeURIComponent((location.hash || '').slice(1));
    var prev = current;
    if ((PAGES[h] || TOOLS[h]) && MODE === 'server') current = h;
    else if (h.slice(0, 4) === 'add/' && SCREENS.some(function (s) { return s.id === h.slice(4) && s.kind === 'table'; })) current = 'add/' + h.slice(4);
    else current = SCREENS.filter(function (s) { return s.id === h; })[0] || SCREENS[0] || null;
    if (prev !== current) { selection = null; window.scrollTo(0, 0); var v0 = root.querySelector('[data-view]'); if (v0) { v0.innerHTML = ''; v0.ssPage = ''; v0.ssRefresh = v0.ssReloadLog = null; } }
    renderNav();
    renderScreen();
    if (prev !== current && current && current.sheet && machine) fire('Worksheet_Activate', current.sheet);
  }
  function renderScreen() {
    var view = root.querySelector('[data-view]');
    if (!view) return;
    var keep = view.querySelector('.tablewrap'), sx = keep ? keep.scrollLeft : 0, sy = keep ? keep.scrollTop : 0;
    if (!current) { view.innerHTML = '<div class="empty">' + icon('table') + '<h3>No screens</h3><p>This workbook has nothing to show yet.</p></div>'; return; }
    if (current === 'activity') { activity(view); return; }
    if (current === 'backups') { backups(view); return; }
    if (typeof current === 'string') {  // these pages hold forms: a change by someone else refreshes what they show, not what is being typed
      if (view.ssPage === current) { if (view.ssRefresh) view.ssRefresh(); return; }
      view.ssPage = current; view.ssRefresh = null;
      document.title = pageName(current) + ' · ' + APP.title;
      if (current.slice(0, 4) === 'add/') addPage(view, SCREENS.filter(function (s) { return s.id === current.slice(4); })[0]); else TOOLS[current](view);
      return;
    }
    var hit = wb._hit;  // drawing a screen while a macro asks something doesn't count as the macro reading a closed sheet
    document.title = current.label + ' · ' + APP.title;
    try {
      if (current.kind === 'table') tableScreen(view, current);
      else if (current.kind === 'form') formScreen(view, current);
      else gridScreen(view, current);
    } catch (e) {
      console.error(e);
      view.innerHTML = '<div class="empty">' + icon('warn') + '<h3>This screen couldn\'t be drawn</h3><p>' + esc(e.message) + '</p></div>';
    }
    var tw = view.querySelector('.tablewrap'); if (tw && keep) { tw.scrollLeft = sx; tw.scrollTop = sy; }
    wb._hit = hit;
    var nav = root.querySelector('.nav'); if (nav) nav.innerHTML = navItems(current);
    paintHere();
  }
  function macroButtons(sheet) {
    return allActions().filter(function (a) { return a.sheet === sheet; }).map(function (a) {
      return '<button class="btn macro" data-macro="' + esc(a.macro) + '" data-label="' + esc(a.label) + '" title="' + esc(noteOf(a.macro)) + '">' + icon('bolt') + esc(a.label) + '</button>';
    }).join('');
  }
  function head(sc, sub, extra) {
    return '<div class="head"><div class="grow"><h1>' + icon(sc.icon) + esc(sc.label) + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div><div class="actions">' + macroButtons(sc.sheet) + (extra || '') + '</div></div>';
  }

  /* ------------------------------------------------------------------------------------ table screens */
  var PART = 200;
  function tableScreen(view, sc) {
    var t = wb.tableByName(sc.table);
    if (!t) { view.innerHTML = head(sc) + '<div class="empty">' + icon('warn') + '<h3>Table not found</h3></div>'; return; }
    var st = ui[sc.id] = ui[sc.id] || { q: '', status: '', sort: null };
    var cols = colSpecs(sc, t), shown = cols.filter(function (c) { return !c.hidden; });
    var statusCol = cols.filter(function (c) { return c.name === sc.statusCol; })[0];
    var titleCol = cols.filter(function (c) { return c.name === sc.titleCol; })[0] || shown[0];
    var subCol = cols.filter(function (c) { return c.name === sc.subtitleCol; })[0];
    var rows = wb.rows(t).map(function (row, i) {
      var r = t._d1 + i;
      var vals = cols.map(function (c) { var v = wb.value(t.sheet, r, t._c1 + c.j); return { v: v, s: show(v, fmtFor(c, wb.fmtAt(t.sheet, r, t._c1 + c.j)), c.type) }; });
      return { id: row.id, r: r, vals: vals };
    });
    var counts = {};
    if (statusCol) rows.forEach(function (x) { var k = x.vals[statusCol.j].s || '(empty)'; counts[k] = (counts[k] || 0) + 1; });
    var q = st.q.trim().toLowerCase();
    var list = rows.filter(function (x) {
      if (st.status && statusCol && (x.vals[statusCol.j].s || '(empty)') !== st.status) return false;
      if (!q) return true;
      return x.vals.some(function (v) { return v.s.toLowerCase().indexOf(q) >= 0; });
    });
    if (st.sort) {
      var j = st.sort.j, dir = st.sort.dir;
      list.sort(function (a, b) { return SE.compare(a.vals[j].v, b.vals[j].v) * dir; });
    }
    // long lists are drawn in parts: 3,000 rows at once held the page up for over a second after every change
    st.max = st.max || PART;
    var total = rows.length, page = list.length <= st.max ? list : st.tail ? list.slice(-st.max) : list.slice(0, st.max);
    var addLabel = 'Add ' + singular(sc.label).toLowerCase();
    var html = head(sc, total + ' ' + (total === 1 ? 'row' : 'rows') + (list.length !== total ? ' · showing ' + list.length : ''), (ro(t.sheet) ? '' : '<button class="btn" data-paste title="Copy rows in Excel and paste them here">' + icon('paste') + 'Paste rows</button><button class="btn primary" data-new>' + icon('plus') + esc(addLabel) + '</button>'));
    html += '<div class="toolbar"><label class="search">' + icon('search') + '<input type="search" data-q placeholder="Search ' + esc(sc.label.toLowerCase()) + '" value="' + esc(st.q) + '" aria-label="Search"></label>';
    if (statusCol && Object.keys(counts).length > 1 && Object.keys(counts).length <= 12) {
      html += '<div class="chips"><button class="chip ' + (!st.status ? 'on' : '') + '" data-status="">All<b>' + total + '</b></button>' + Object.keys(counts).map(function (k) {
        return '<button class="chip ' + (st.status === k ? 'on' : '') + '" data-status="' + esc(k) + '">' + esc(k) + '<b>' + counts[k] + '</b></button>';
      }).join('') + '</div>';
    }
    html += '</div>';
    if (!total) {
      html += '<div class="card empty">' + icon(sc.icon) + '<h3>Nothing here yet</h3><p>Add the first ' + esc(singular(sc.label).toLowerCase()) + ' with the button above.</p></div>';
      view.innerHTML = html;
      return;
    }
    // desktop table
    html += '<div class="card tablewrap has-cards"><table class="data"><thead><tr>' + shown.map(function (c) {
      var on = st.sort && st.sort.j === c.j;
      return '<th data-sort="' + c.j + '" class="' + (isNumType(c.type) || (c.type === 'formula' && c.show === 'money') ? 'num' : '') + '">' + esc(c.label || c.name) + (on ? icon(st.sort.dir > 0 ? 'up' : 'dn') : '') + '</th>';
    }).join('') + '</tr></thead><tbody>';
    html += page.map(function (x) {
      return '<tr data-row="' + esc(x.id) + '" class="' + (selection && selection.id === x.id ? 'sel' : '') + '">' + shown.map(function (c) {
        var cell = x.vals[c.j], cf = wb.cfAt(t.sheet, x.r, t._c1 + c.j), num = typeof cell.v === 'number' && c.type !== 'bool';
        var content = esc(cell.s);
        if (c.name === sc.statusCol && cell.s) content = '<span class="tag" style="' + tagStyle(cell.s, cf) + '">' + esc(cell.s) + '</span>';
        else if (cf && cf.bar) content = '<span class="bar"><i style="width:' + Math.round(cf.bar.pos * 100) + '%;background:' + cf.bar.color + '"></i>' + content + '</span>';
        var style = c.name === sc.statusCol ? '' : cfStyle(cf);
        return '<td class="' + (num ? 'num' : '') + (c.type === 'formula' ? ' calc' : '') + '" style="' + style + '" title="' + esc(cell.s) + '">' + content + '</td>';
      }).join('') + '</tr>';
    }).join('');
    html += '</tbody>';
    if (t.totals) {
      html += '<tfoot><tr>' + shown.map(function (c) { var v = wb.value(t.sheet, t._tot, t._c1 + c.j); return '<td class="' + (typeof v === 'number' ? 'num' : '') + '">' + esc(show(v, fmtFor(c, wb.fmtAt(t.sheet, t._tot, t._c1 + c.j)), c.type === 'bool' ? 'number' : c.type)) + '</td>'; }).join('') + '</tr></tfoot>';
    }
    html += '</table></div>';
    // phone cards
    var keyCols = shown.filter(function (c) { return c !== titleCol && c !== subCol && c !== statusCol; }).slice(0, 3);
    html += '<div class="cards">' + page.map(function (x) {
      var cf = wb.cfAt(t.sheet, x.r, t._c1 + (statusCol || titleCol).j), stv = statusCol ? x.vals[statusCol.j].s : '';
      var rowcf = wb.cfAt(t.sheet, x.r, t._c1 + titleCol.j);
      return '<div class="rcard" data-row="' + esc(x.id) + '" style="border-left-color:' + ((rowcf && rowcf.fill) || (cf && cf.fill) || 'var(--line)') + '">' +
        '<h3><span>' + esc(x.vals[titleCol.j].s || '(no ' + (titleCol.label || titleCol.name).toLowerCase() + ')') + '</span>' + (stv ? '<span class="tag" style="' + tagStyle(stv, cf) + '">' + esc(stv) + '</span>' : '') + '</h3>' +
        (subCol && x.vals[subCol.j].s ? '<p>' + esc(x.vals[subCol.j].s) + '</p>' : '') +
        (keyCols.length ? '<dl>' + keyCols.map(function (c) { return '<div><dt>' + esc(c.label || c.name) + '</dt><dd>' + esc(x.vals[c.j].s || '–') + '</dd></div>'; }).join('') + '</dl>' : '') + '</div>';
    }).join('') + '</div>';
    if (page.length < list.length) {
      html += '<div class="morerows"><span>Showing the ' + (st.tail ? 'last ' : 'first ') + page.length.toLocaleString() + ' of ' + list.length.toLocaleString() + '. Search and totals use all of them.</span>' +
        '<button class="btn sm" data-part="more">Show ' + Math.min(500, list.length - page.length) + ' more</button><button class="btn sm" data-part="' + (st.tail ? 'first' : 'last') + '">' + (st.tail ? 'Go to the first rows' : 'Go to the last rows') + '</button></div>';
    }
    view.innerHTML = html;
  }

  function editorFor(c, value, opts, fmt) {
    var name = 'c' + c.j, req = c.required ? ' required' : '';
    var v = value;
    if (c.type === 'formula') return '<div class="calcval" data-calc="' + c.j + '">' + esc(show(v, fmt, c.show)) + '&nbsp;</div>';
    if (opts) {
      var cur = v == null ? '' : SE.toStr(v), has = opts.some(function (o) { return o === cur; });
      return '<select name="' + name + '"' + req + '><option value="">' + (c.required ? 'Choose…' : '(none)') + '</option>' + (cur && !has ? '<option selected>' + esc(cur) + '</option>' : '') +
        opts.map(function (o) { return '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select>';
    }
    switch (c.type) {
      case 'longtext': return '<textarea name="' + name + '"' + req + '>' + esc(v == null ? '' : SE.toStr(v)) + '</textarea>';
      case 'bool': return '<label class="toggle"><input type="checkbox" name="' + name + '"' + (v === true || v === 1 ? ' checked' : '') + '> Yes</label>';
      case 'date': return '<input type="date" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? SE.serialToIso(v) : '') + '">';
      case 'datetime': return '<input type="datetime-local" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? SE.serialToIso(v, true) : '') + '">';
      case 'time': { var tt = typeof v === 'number' ? SE.formatValue(v % 1, 'hh:mm') : ''; return '<input type="time" name="' + name + '"' + req + ' value="' + tt + '">'; }
      case 'money': { var cur2 = SE.currencyOf(fmt || ''); return '<div class="affix">' + (cur2 ? '<b>' + esc(cur2) + '</b>' : '') + '<input type="number" step="any" inputmode="decimal" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? +v.toFixed(6) : esc(v == null ? '' : v)) + '"' + (cur2 ? '' : ' style="padding-left:11px"') + '></div>'; }
      case 'percent': return '<div class="affix pct"><b>%</b><input type="number" step="any" inputmode="decimal" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? +(v * 100).toFixed(6) : '') + '"></div>';
      case 'integer': return '<input type="number" step="1" inputmode="numeric" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? v : esc(v == null ? '' : v)) + '">';
      case 'number': return '<input type="number" step="any" inputmode="decimal" name="' + name + '"' + req + ' value="' + (typeof v === 'number' ? +v.toFixed(9) : esc(v == null ? '' : v)) + '">';
      case 'email': return '<input type="email" name="' + name + '"' + req + ' value="' + esc(v == null ? '' : v) + '">';
      case 'phone': return '<input type="tel" name="' + name + '"' + req + ' value="' + esc(v == null ? '' : v) + '">';
      case 'url': return '<input type="url" name="' + name + '"' + req + ' value="' + esc(v == null ? '' : v) + '">';
    }
    return '<input type="text" name="' + name + '"' + req + ' value="' + esc(v == null ? '' : SE.toStr(v)) + '">';
  }
  function readEditor(form, c) {
    var el = form.querySelector('[name="c' + c.j + '"]');
    if (!el) return undefined;
    if (el.type === 'checkbox') return el.checked;
    var s = el.value;
    if (s === '') return null;
    switch (c.type) {
      case 'date': return SE.isoToSerial(s);
      case 'datetime': return SE.isoToSerial(s.replace('T', ' '));
      case 'time': { var p = s.split(':'); return ((+p[0]) * 3600 + (+p[1]) * 60) / 86400; }
      case 'percent': return parseFloat(s) / 100;
      case 'money': case 'number': case 'integer': { var n = parseFloat(s); return isNaN(n) ? s : n; }
    }
    if (el.tagName === 'SELECT') { var num = SE.toNum(s); return typeof num === 'number' && /^-?\d+(\.\d+)?$/.test(s) ? num : s; }
    return SE.parseInput(s, c.fmt);
  }
  function nextId(t, c) {
    if (c.type !== 'integer' || !/(#|\bno\.?|number|\bid|code)$/i.test(c.name)) return null;
    var vals = wb.rows(t).map(function (r, i) { return wb.value(t.sheet, t._d1 + i, t._c1 + c.j); }).filter(function (v) { return typeof v === 'number'; });
    if (!vals.length) return 1;
    return Math.max.apply(null, vals) + 1;
  }

  function openRecord(sc, rowId) {
    var t = wb.tableByName(sc.table), cols = colSpecs(sc, t).filter(function (c) { return !c.hidden || c.type === 'formula'; });
    var rows = wb.rows(t), idx = rowId ? rows.findIndex(function (r) { return r.id === rowId; }) : -1;
    if (rowId && idx < 0) { toast('That row was just deleted by someone else.', 'bad'); return; }
    var r = idx >= 0 ? t._d1 + idx : null, isNew = idx < 0, base = {}, start = {}, auto = {};
    var rowAt = function () { var i = wb.rows(t).findIndex(function (x) { return x.id === rowId; }); return i < 0 ? null : t._d1 + i; };  // rows move while this is open
    var titleCol = cols.filter(function (c) { return c.name === sc.titleCol; })[0] || cols[0];
    if (!isNew) selection = { sheet: t.sheet, r1: r, c1: t._c1, r2: r, c2: t._c2, id: rowId };
    var titleVal = isNew ? '' : show(wb.value(t.sheet, r, t._c1 + titleCol.j), null, titleCol.type);
    var fields = cols.map(function (c) {
      var v = isNew ? nextId(t, c) : wb.value(t.sheet, r, t._c1 + c.j);
      if (isNew && v != null) auto[c.j] = v;
      if (!isNew) base[c.j] = raw(rows[idx].c[c.j]);
      var dv = colValidation(t, c.j);
      var fmt = fmtFor(c, isNew ? null : wb.fmtAt(t.sheet, r, t._c1 + c.j));
      var opts = c.type !== 'formula' ? optionsFor(t, c.j, c, r) : null;
      var req = c.required || (dv && !dv.rule.allowBlank && dv.rule.type !== 'any');
      c.required = !!req;
      var hint = c.hint || (dv && dv.rule.prompt) || (dv && dv.rule.type !== 'list' && dv.rule.type !== 'custom' ? SE.describeRule(dv.rule) : '');
      var wide = c.type === 'longtext' || (c.type === 'text' && c === titleCol);
      return '<label class="field' + (wide ? ' wide' : '') + '" data-f="' + c.j + '"><span>' + esc(c.label || c.name) + (req ? '<em>*</em>' : '') + (c.type === 'formula' ? ' <span class="faint small">calculated</span>' : '') + '</span>' +
        editorFor(c, v, opts, fmt) + (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '<div class="err" hidden></div></label>';
    }).join('');
    var hist = !isNew && MODE === 'server' ? '<details class="hist" data-hist><summary>' + icon('clock') + 'History <span class="faint small">who changed what</span></summary><div class="hist-list"><p class="small muted">Loading…</p></div></details>' : '';
    var m = modal('<h2>' + esc(isNew ? 'New ' + singular(sc.label).toLowerCase() : titleVal || singular(sc.label)) + '</h2><div class="rec-here" aria-live="polite"></div><form data-rec novalidate><div class="fields2">' + fields + '</div>' + hist +
      '<div class="foot">' + (!isNew && !ro(t.sheet) ? '<button type="button" class="btn danger left" data-del>' + icon('trash') + 'Delete</button>' : '') +
      '<button type="button" class="btn" data-close>Cancel</button>' + (ro(t.sheet) ? '' : '<button class="btn primary">' + (isNew ? 'Add' : 'Save') + '</button>') + '</div></form>', { wide: true, onclose: function () { openRec = ''; recHook = null; renderScreen(); } });
    var form = m.el.querySelector('form'), hereEl = m.el.querySelector('.rec-here');
    var read = function (c) { return JSON.stringify(readEditor(form, c)); };
    cols.forEach(function (c) { start[c.j] = read(c); });
    if (!isNew) openRec = rowId;
    /* While this is open: who else has it open, and what they save. A field nobody touched here follows along; one
       that was typed in stays as typed, with a note (saving then asks which version to keep). */
    if (!isNew && MODE !== 'preview') recHook = function () {
      var rr = rowAt(), with_ = here.filter(function (p) { return p.r === rowId; });
      hereEl.innerHTML = rr == null ? '<p class="note bad">' + icon('warn') + 'Someone deleted this row just now. Save to bring it back with your changes.</p>' :
        with_.length ? '<p class="note">' + with_.map(dotOf).join('') + esc(with_.map(function (p) { return p.name || 'Someone'; }).join(', ')) + (with_.length > 1 ? ' have' : ' has') + ' this open too</p>' : '';
      if (rr == null) return;
      cols.forEach(function (c) {
        if (c.type === 'formula') return;
        var now = raw(wb.rows(t)[rr - t._d1].c[c.j]), f = form.querySelector('[data-f="' + c.j + '"]');
        if (!f || JSON.stringify(now) === JSON.stringify(base[c.j])) return;
        var note = f.querySelector('.moved') || f.appendChild(Object.assign(document.createElement('div'), { className: 'moved' })), val = wb.value(t.sheet, rr, t._c1 + c.j), fmt = fmtFor(c, wb.fmtAt(t.sheet, rr, t._c1 + c.j));
        if (read(c) !== start[c.j]) { note.textContent = 'Someone just changed this to ' + (show(val, fmt, c.type) || '(empty)') + '. Saving asks you which one to keep.'; return; }
        var ed = f.querySelector('.affix, .toggle, select, textarea, input'), tmp = document.createElement('div');
        tmp.innerHTML = editorFor(c, val, optionsFor(t, c.j, c, rr), fmt);
        var focused = ed.contains(document.activeElement); ed.replaceWith(tmp.firstChild);
        if (focused) { var fe = f.querySelector('input, select, textarea'); if (fe) fe.focus(); }
        base[c.j] = now; start[c.j] = read(c); note.textContent = 'Just changed by someone else';
      });
      preview();
    };
    var histEl = m.el.querySelector('[data-hist]');
    if (histEl) histEl.addEventListener('toggle', function () {
      if (!histEl.open || histEl.getAttribute('data-loaded')) return;
      histEl.setAttribute('data-loaded', '1');
      histEl.ssAgain = function () { histEl.removeAttribute('data-loaded'); histEl.open = false; histEl.open = true; };
      var list = histEl.querySelector('.hist-list');
      store.api('api/log?limit=60&tb=' + encodeURIComponent(t.name) + '&id=' + encodeURIComponent(rowId)).then(function (d) {
        var items = d.items || [];
        if (!items.length) { list.innerHTML = '<p class="small muted">No changes recorded for this ' + esc(singular(sc.label).toLowerCase()) + ' yet. Changes made from now on show here.</p>'; return; }
        var prefix = new RegExp('^(set|changed) ' + t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' › ');
        list.innerHTML = items.map(function (it) {
          var text = /^added a row to /.test(it.text) ? 'added this ' + singular(sc.label).toLowerCase() : it.text.replace(prefix, '');
          return logRow(it, text);
        }).join('');
      }, function () { list.innerHTML = '<p class="small muted">The history isn\'t available right now.</p>'; histEl.removeAttribute('data-loaded'); });
    });
    // live calculated fields
    var calcCols = cols.filter(function (c) { return c.type === 'formula'; });
    var preview = function () {
      if (!calcCols.length) return;
      var snap = clone(wb.state), rr = isNew ? null : rowAt();
      if (!isNew && rr == null) return;
      try {
        if (isNew) { wb.addRow(t, cols.map(function () { return null; })); rr = t._d1 + wb.rows(t).length - 1; }
        cols.forEach(function (c) { if (c.type === 'formula') return; var v = readEditor(form, c); if (v !== undefined) wb.setCell(t.sheet, rr, t._c1 + c.j, v); });
        calcCols.forEach(function (c) { var el = form.querySelector('[data-calc="' + c.j + '"]'); if (el) el.innerHTML = esc(show(wb.value(t.sheet, rr, t._c1 + c.j), fmtFor(c, wb.fmtAt(t.sheet, rr, t._c1 + c.j)), c.show)) + '&nbsp;'; });
      } catch (e) { console.warn(e); }
      wb.state = snap; wb.index();
    };
    var timer;
    form.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(preview, 120); });
    form.addEventListener('change', function () { clearTimeout(timer); preview(); });
    preview();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      form.querySelectorAll('.err').forEach(function (x) { x.hidden = true; }); form.querySelectorAll('.field.bad').forEach(function (x) { x.classList.remove('bad'); });
      var snap = clone(wb.state), ops = [], rr = isNew ? null : rowAt(), changed = [], gone = !isNew && rr == null;
      if (isNew) { ops.push(wb.addRow(t, cols.map(function () { return null; }))); rr = t._d1 + wb.rows(t).length - 1; }
      cols.forEach(function (c) {
        if (c.type === 'formula') return;
        var v = readEditor(form, c);
        if (v === undefined) return;
        if (!isNew && read(c) === start[c.j]) return;  // only what was changed here is sent, never what was just on the screen
        if (isNew && v == null) return;
        if (gone) { var gc = SE.cellFromInput(v); ops.push({ t: 'rset', tb: t.name, id: rowId, ci: c.j, v: gc.v, f: gc.f || null, was: base[c.j] }); return; }
        var made = wb.setCell(t.sheet, rr, t._c1 + c.j, v);
        made.forEach(function (op) { if (!isNew) op.was = base[c.j]; else if (auto[c.j] != null && auto[c.j] === v) op.seq = true; });
        ops = ops.concat(made);
        changed.push({ r: rr, c: t._c1 + c.j });
      });
      if (gone) {
        m.close();
        if (ops.length) store.send(ops); else toast('Someone deleted that row. You can bring it back in Backups.');
        return;
      }
      if (!isNew && !ops.length) { m.close(); return; }
      // check every field against the workbook's rules, now that the row has its new values
      var problems = [], warnings = [];
      cols.forEach(function (c) {
        if (c.type === 'formula') return;
        var v = wb.value(t.sheet, rr, t._c1 + c.j);
        var res = wb.check(t.sheet, rr, t._c1 + c.j, v);
        if (!res.ok) (res.warn ? warnings : problems).push([c, res]);
        else if (c.required && (v == null || v === '')) problems.push([c, { message: 'Please fill this in.' }]);
      });
      SE.guardCheck(wb, guardsOn(), ops).forEach(function (g) {
        var c = cols.filter(function (x) { return x.j === g.ci; })[0] || { j: g.ci, name: g.col };
        (g.mode === 'warn' ? warnings : problems).push([c, { message: g.message }]);
      });
      var finish = function () {
        var rowNow = wb.rows(t)[rr - t._d1];
        if (isNew && ui[sc.id]) ui[sc.id].tail = true;  // in a long list the new row is at the end: show that end
        var sent = store.send(ops, { sure: warnings.length > 0 });
        m.close();
        if (rowNow) selection = { sheet: t.sheet, r1: rr, c1: t._c1, r2: rr, c2: t._c2, id: rowNow.id };
        sent.then(function (r) {
          if (r && r.conflict) return;
          toast((isNew ? 'Added' : 'Saved') + (r && r.offline ? ' on this device. It goes to the server when it can be reached.' : ''), r && r.offline ? '' : 'good');
          var row = rowNow && wb.rows(t).findIndex(function (x) { return x.id === rowNow.id; });  // it may have moved while saving
          if (row == null || row < 0) return;
          return fireChange(t.sheet, changed.map(function (c) { return { r: t._d1 + row, c: c.c }; }));
        }).then(function () { renderScreen(); });
      };
      if (problems.length) {
        wb.state = snap; wb.index();
        problems.forEach(function (p) {
          var f = form.querySelector('[data-f="' + p[0].j + '"]');
          if (!f) toast((p[0].label || p[0].name) + ': ' + p[1].message, 'bad');
          if (f) { f.classList.add('bad'); var er = f.querySelector('.err'); er.textContent = p[1].message; er.hidden = false; }
        });
        var first = form.querySelector('.field.bad input, .field.bad select, .field.bad textarea'); if (first) first.focus();
        return;
      }
      if (warnings.length) {
        var keepSnap = clone(wb.state);
        wb.state = snap; wb.index();
        confirmBox(warnings.map(function (w) { return (w[0].label || w[0].name) + ': ' + w[1].message; }).join('\n'), 'Save anyway?').then(function (yes) {
          if (!yes) return;
          wb.state = keepSnap; wb.index(); finish();
        });
        return;
      }
      finish();
    });
    var del = m.el.querySelector('[data-del]');
    if (del) del.addEventListener('click', function () {
      confirmBox('Delete this ' + singular(sc.label).toLowerCase() + '? ' + (MODE === 'server' ? 'You can bring it back from Backups.' : 'This can\'t be undone.'), 'Delete', true).then(function (yes) {
        if (!yes) return;
        var ops = wb.deleteRow(t, rowId);
        store.send(ops);
        selection = null;
        m.close();
        toast('Deleted');
      });
    });
    if (recHook) { recHook(); if (store.poll) store.poll(); }
  }
  /* ------------------------------------------------------------------------------------ paste rows */
  /* Rows copied from Excel (tab-separated) or a CSV file's text: matched to the table's columns by their headings
     (or filled in order when there's no heading row), rows the table already has are skipped, then added in one go.
     The way to bring the stray copies of a workbook (emailed, "final_v3") into the one shared app. */
  function parseGrid(text) {
    text = String(text || '').replace(/\r\n?/g, '\n');
    var line1 = text.split('\n')[0] || '';
    var sep = line1.indexOf('\t') >= 0 ? '\t' : line1.split(';').length > line1.split(',').length ? ';' : ',';
    var rows = [], row = [], cell = '', quoted = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (quoted) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  function normName(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
  function plainVal(v) { return v && typeof v === 'object' && 'v' in v ? v.v : v; }
  function pasteValue(c, s) {
    s = String(s == null ? '' : s).trim();
    if (s === '') return null;
    if (c.type === 'bool') return /^(yes|y|true|1|x|✓|✔|oui|ja|jā|si|sí|да)$/i.test(s);
    if (c.type === 'percent' && !/%$/.test(s)) { var p = SE.toNum(s); if (typeof p === 'number') return Math.abs(p) > 1 ? p / 100 : p; }
    var v = SE.parseInput(s, c.fmt || DEFAULT_FMT[c.type] || null);
    return typeof v === 'string' && v[0] === '=' ? { v: v } : v;  // pasted text that starts with = stays text
  }
  function keyPart(v) {
    v = plainVal(v);
    if (v == null || v === '') return '';
    if (typeof v === 'number') return String(+v.toFixed(6));
    return SE.toStr(v).trim().toLowerCase();
  }
  function pasteRows(sc) {
    var t = wb.tableByName(sc.table);
    if (!t || ro(t.sheet)) return;
    var cols = colSpecs(sc, t).filter(function (c) { return c.type !== 'formula' && !(t.columns[c.j] || {}).calc; });
    var sample = cols.filter(function (c) { return !c.hidden; }).slice(0, 4).map(function (c) { return c.label || c.name; }).join('    ');
    var m = modal('<h2>Paste rows into ' + esc(sc.label) + '</h2>' +
      '<p class="muted">Copy rows in Excel (or in another copy of this workbook) with the heading row, then paste them here. Columns are matched by their headings.</p>' +
      '<label class="field"><span>Rows</span><textarea class="paste-box" data-pastebox rows="7" spellcheck="false" autocomplete="off" placeholder="' + esc(sample) + '"></textarea></label>' +
      '<div class="paste-sum" aria-live="polite"></div>' +
      '<label class="toggle" data-dupwrap hidden><input type="checkbox" data-dups> Add the rows I already have too</label>' +
      '<div class="foot"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-go disabled>' + icon('plus') + '<span>Add rows</span></button></div>', { wide: true });
    var box = m.el.querySelector('[data-pastebox]'), sum = m.el.querySelector('.paste-sum'), go = m.el.querySelector('[data-go]');
    var dups = m.el.querySelector('[data-dups]'), dupWrap = m.el.querySelector('[data-dupwrap]'), plan = null, timer;
    function count() { return plan ? plan.fresh.length + (dups.checked ? plan.dup.length : 0) : 0; }
    function label() {
      var n = count();
      go.querySelector('span').textContent = !plan ? 'Add rows' : n ? 'Add ' + n + ' ' + (n === 1 ? 'row' : 'rows') : 'Nothing new to add';
      go.disabled = !n;
    }
    function analyse() {
      var grid = parseGrid(box.value);
      if (!grid.length) { plan = null; sum.innerHTML = ''; dupWrap.hidden = true; label(); return; }
      var byName = {};
      cols.forEach(function (c) { byName[normName(c.name)] = c; if (c.label) byName[normName(c.label)] = c; });
      var heads = grid[0].map(function (h) { return byName[normName(h)] || null; });
      var hasHead = heads.some(Boolean), map, body, unused = [];
      if (hasHead) {
        map = heads; body = grid.slice(1);
        grid[0].forEach(function (h, i) { if (!heads[i] && h.trim()) unused.push(h.trim()); });
      } else {
        var vis = cols.filter(function (c) { return !c.hidden; });
        map = grid[0].map(function (x, i) { return vis[i] || null; }); body = grid;
      }
      var taken = {};
      map = map.map(function (c) { if (!c || taken[c.j]) return null; taken[c.j] = 1; return c; });
      var used = map.filter(Boolean), tooMany = body.length > 2000;
      body = body.slice(0, 2000);
      var keys = {};
      wb.rows(t).forEach(function (row, i) { keys[used.map(function (c) { return keyPart(wb.value(t.sheet, t._d1 + i, t._c1 + c.j)); }).join('\u0001')] = 1; });
      var fresh = [], dup = [];
      body.forEach(function (cells) {
        var values = t.columns.map(function () { return null; }), any = false;
        map.forEach(function (c, i) { if (!c) return; var v = pasteValue(c, cells[i]); if (v != null) any = true; values[c.j] = v; });
        if (!any) return;
        var k = used.map(function (c) { return keyPart(values[c.j]); }).join('\u0001');
        (keys[k] ? dup : fresh).push(values);
        keys[k] = 1;
      });
      var stops = guardsOn().filter(function (g) { return g.tb === t.name; }), refused = [], warned = 0, uni = {};
      var fits = function (values) {
        var why = '';
        stops.forEach(function (g) {
          var j = wb.colIndex(t, g.col), c = values[j] == null ? null : SE.cellFromInput(values[j]);
          if (g.kind === 'unique' && !uni[g.id]) { uni[g.id] = {}; wb.rows(t).forEach(function (r) { var x = r.c[j]; if (x && x.v != null) uni[g.id][SE.guardKey(x.v)] = 1; }); }
          var m = SE.guardProblem(g, c, uni[g.id]);
          if (g.kind === 'unique' && !m && c && c.v != null) uni[g.id][SE.guardKey(c.v)] = 1;
          if (m && g.mode === 'stop') why = why || g.col + ' ' + (c && c.v != null ? show(c.v, null) : '(empty)') + ': ' + m; else if (m) warned++;
        });
        if (why) refused.push(why);
        return !why;
      };
      if (stops.length) { fresh = fresh.filter(fits); dup = dup.filter(function (v) { return fits(v); }); }
      plan = { fresh: fresh, dup: dup, warned: warned };
      var html = '<p class="paste-count"><b>' + fresh.length + '</b> new ' + (fresh.length === 1 ? 'row' : 'rows') + (dup.length ? ' · <b>' + dup.length + '</b> already in the list (skipped)' : '') + '</p>';
      html += hasHead ? '<p class="small"><span class="muted">Matched:</span> ' + esc(used.map(function (c) { return c.label || c.name; }).join(', ')) + '</p>'
        : used.length ? '<p class="small muted">No heading row found, so the columns are filled in order: ' + esc(used.map(function (c) { return c.label || c.name; }).join(', ')) + '.</p>' : '';
      if (unused.length) html += '<p class="small muted">Not used (no column with that name): ' + esc(unused.slice(0, 8).join(', ')) + (unused.length > 8 ? '…' : '') + '</p>';
      if (refused.length) html += '<div class="mine-list"><b>' + plural(refused.length, 'row') + ' left out by the input guards</b>' + refused.slice(0, 6).map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('') + (refused.length > 6 ? '<div>and ' + (refused.length - 6) + ' more</div>' : '') + '</div>';
      if (warned) html += '<p class="small warn-text">' + plural(warned, 'value') + (warned === 1 ? ' looks' : ' look') + ' odd to an input guard. They are added as they are.</p>';
      if (tooMany) html += '<p class="small warn-text">Only the first 2000 rows are added at a time. Paste the rest afterwards.</p>';
      var show3 = fresh.slice(0, 3);
      if (show3.length && used.length) {
        html += '<div class="paste-prev" tabindex="0" role="region" aria-label="First rows"><table class="data"><thead><tr>' + used.map(function (c) { return '<th>' + esc(c.label || c.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          show3.map(function (vals) { return '<tr>' + used.map(function (c) { return '<td>' + esc(show(plainVal(vals[c.j]), fmtFor(c, null), c.type)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
          (fresh.length > 3 ? '<p class="small muted">…and ' + (fresh.length - 3) + ' more.</p>' : '');
      }
      sum.innerHTML = html;
      dupWrap.hidden = !dup.length;
      label();
    }
    box.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(analyse, 150); });
    dups.addEventListener('change', label);
    go.addEventListener('click', function () {
      clearTimeout(timer); analyse();
      if (!plan || !count()) return;
      var rows = plan.fresh.concat(dups.checked ? plan.dup : []), first = t._d1 + wb.rows(t).length, ops = [];
      rows.forEach(function (values) { ops.push(wb.addRow(t, values)); });
      var last = t._d1 + wb.rows(t).length - 1, rng = { sheet: t.sheet, r1: first, c1: t._c1, r2: last, c2: t._c2 };
      store.send(ops, { sure: true }).then(function (r) {
        if (r && r.conflict) return;
        if (APP.events === false || !machine) return;
        return fire('Worksheet_Change', t.sheet, rng).then(function () { return fire('Workbook_SheetChange', t.sheet, rng); });
      }).then(function () { renderScreen(); });
      m.close();
      renderScreen();
      toast('Added ' + rows.length + ' ' + (rows.length === 1 ? 'row' : 'rows') + ' to ' + sc.label, 'good');
    });
  }

  function confirmBox(text, ok, danger) {
    return new Promise(function (resolve) {
      var answered = false;
      var m = modal('<h2>' + esc(ok === 'Delete' ? 'Delete?' : 'Are you sure?') + '</h2><div class="msg warn">' + icon('warn') + '<div>' + esc(text) + '</div></div><div class="foot"><button class="btn" data-close>Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" data-ok>' + esc(ok || 'OK') + '</button></div>',
        { onclose: function () { if (!answered) resolve(false); } });
      m.el.querySelector('[data-ok]').addEventListener('click', function () { answered = true; m.close(); resolve(true); });
    });
  }

  /* ------------------------------------------------------------------------------------ form screens */
  function fieldType(sheet, r, c) {
    var v = wb.validationAt(sheet, r, c), val = wb.value(sheet, r, c), fmt = wb.fmtAt(sheet, r, c);
    if (v) {
      var t = v.rule.type;
      if (t === 'list') { var lo = wb.listOptions(v, sheet, r, c); return lo.locked ? { type: 'text' } : { type: 'text', opts: lo.map(SE.toStr), v: v }; }
      if (t === 'whole') return { type: 'integer', v: v };
      if (t === 'decimal') return { type: fmt && SE.isPercentFmt(fmt) ? 'percent' : fmt && SE.currencyOf(fmt) ? 'money' : 'number', v: v };
      if (t === 'date') return { type: 'date', v: v };
      if (t === 'time') return { type: 'time', v: v };
    }
    if (typeof val === 'boolean') return { type: 'bool' };
    if (fmt && SE.isDateFmt(fmt)) return { type: SE.isTimeOnlyFmt(fmt) ? 'time' : 'date' };
    if (fmt && SE.isPercentFmt(fmt)) return { type: 'percent' };
    if (fmt && SE.currencyOf(fmt)) return { type: 'money' };
    if (typeof val === 'number') return { type: 'number' };
    return { type: typeof val === 'string' && val.length > 60 ? 'longtext' : 'text', v: v };
  }
  function formScreen(view, sc) {
    var s = sc.sheet, items = (sc.form && sc.form.items) || [];
    var inputs = items.filter(function (i) { return i.t === 'field' && i.kind === 'input'; }), outputs = items.filter(function (i) { return i.t === 'field' && i.kind === 'output'; });
    var firstOut = items.findIndex(function (i) { return i.kind === 'output'; });
    var lastOut = outputs[outputs.length - 1];
    var render = function (it, k) {
      if (it.t === 'heading') return '<h3>' + esc(it.text) + '</h3>';
      var p = SE.parseA1(it.ref), val = wb.value(s, p.r, p.c), fmt = wb.fmtAt(s, p.r, p.c);
      if (it.kind === 'output') return null;
      var ft = fieldType(s, p.r, p.c), c = { j: k, type: ft.type, name: it.label, fmt: fmt, required: ft.v && !ft.v.rule.allowBlank };
      var hint = ft.v ? (ft.v.rule.prompt || (ft.v.rule.type !== 'list' && ft.v.rule.type !== 'custom' ? SE.describeRule(ft.v.rule) : '')) : '';
      return '<label class="field" data-ref="' + it.ref + '" data-k="' + k + '" data-type="' + ft.type + '"><span>' + esc(it.label) + '</span>' + editorFor(c, val, ft.opts, fmt) +
        (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '<div class="err" hidden></div></label>';
    };
    var outHtml = function (it) {
      var p = SE.parseA1(it.ref), val = wb.value(s, p.r, p.c), fmt = wb.fmtAt(s, p.r, p.c), cf = wb.cfAt(s, p.r, p.c);
      return '<div class="result' + (it === lastOut && /total|net|grand|balance|result|amount due|price/i.test(it.label) ? ' big' : '') + '" style="' + cfStyle(cf) + '"><span>' + esc(it.label) + '</span><b data-out="' + it.ref + '">' + esc(show(val, fmt)) + '</b></div>';
    };
    var html = head(sc, (sc.form && sc.form.title && sc.form.title !== sc.label ? esc(sc.form.title) : '') + (inputs.length && ME.levels && ro(s) ? ' You can try values here. They aren\'t saved.' : ''));
    if (!inputs.length) {
      html += '<div class="kpis">' + items.map(function (it) {
        if (it.t === 'heading') return '<div class="kpi-h">' + esc(it.text) + '</div>';
        var p = SE.parseA1(it.ref), val = wb.value(s, p.r, p.c), fmt = wb.fmtAt(s, p.r, p.c), cf = wb.cfAt(s, p.r, p.c);
        return '<div class="card kpi" style="' + cfStyle(cf) + '"><span>' + esc(it.label) + '</span><b data-out="' + it.ref + '">' + esc(show(val, fmt)) + '</b></div>';
      }).join('') + '</div>';
      view.innerHTML = html;
      return;
    }
    var left = items.filter(function (it, k) { return it.kind === 'input' || (it.t === 'heading' && (firstOut < 0 || k < firstOut)); });
    var right = items.filter(function (it, k) { return it.kind === 'output' || (it.t === 'heading' && firstOut >= 0 && k > firstOut); });
    html += '<div class="form-grid' + (outputs.length ? '' : ' one') + '"><div class="card fcard"><form data-sheetform novalidate>' + left.map(function (it) { return render(it, items.indexOf(it)); }).join('') + '</form></div>';
    if (outputs.length) {
      var resHtml = '';
      items.forEach(function (it, k) {
        if (it.kind === 'output') resHtml += outHtml(it);
        else if (it.t === 'heading' && firstOut >= 0 && k > firstOut) resHtml += '<div class="result-h">' + esc(it.text) + '</div>';
      });
      var firstHead = items.filter(function (it, k) { return it.t === 'heading' && k > firstOut; })[0];
      html += '<div class="card results">' + (firstHead ? '' : '<div class="result-h">Results</div>') + resHtml + '</div>';
    }
    html += '</div>';
    view.innerHTML = html;
    var form = view.querySelector('[data-sheetform]');
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    form.addEventListener('focusin', function (e) { var f = e.target.closest('[data-ref]'), p = f && SE.parseA1(f.getAttribute('data-ref')); if (p) f.ssWas = targetOf(s, p.r, p.c); });  // the value they start from
    form.addEventListener('change', function (e) {
      var f = e.target.closest('[data-ref]'); if (!f) return;
      var p = SE.parseA1(f.getAttribute('data-ref')), type = f.getAttribute('data-type');
      var v = readEditor(f, { j: +f.getAttribute('data-k'), type: type, fmt: wb.fmtAt(s, p.r, p.c) });
      var res = wb.check(s, p.r, p.c, v), er = f.querySelector('.err');
      f.classList.remove('bad'); er.hidden = true;
      var tg = f.ssWas && f.ssWas.r === p.r && f.ssWas.c === p.c ? f.ssWas : targetOf(s, p.r, p.c);
      var commit = function () {
        var ops = setTarget(tg, v);
        f.ssWas = targetOf(s, p.r, p.c);
        store.send(ops).then(function (r) { if (r && r.conflict) return; return fireChange(s, [{ r: p.r, c: p.c }]); }).then(function () { refreshForm(view, sc); });
        refreshForm(view, sc);
      };
      if (!res.ok && !res.warn) { f.classList.add('bad'); er.textContent = res.message; er.hidden = false; return; }
      if (!res.ok) { confirmBox(res.message, 'Use it anyway').then(function (y) { if (y) commit(); }); return; }
      commit();
    });
  }
  function refreshForm(view, sc) {
    if (current !== sc) return;
    view.querySelectorAll('[data-out]').forEach(function (el) { var p = SE.parseA1(el.getAttribute('data-out')); el.textContent = show(wb.value(sc.sheet, p.r, p.c), wb.fmtAt(sc.sheet, p.r, p.c)); });
    view.querySelectorAll('[data-ref]').forEach(function (f) {
      if (f.contains(document.activeElement)) return;
      var p = SE.parseA1(f.getAttribute('data-ref')), v = wb.value(sc.sheet, p.r, p.c), el = f.querySelector('input, select, textarea'), type = f.getAttribute('data-type');
      if (!el) return;
      if (el.type === 'checkbox') el.checked = v === true;
      else if (type === 'date') el.value = typeof v === 'number' ? SE.serialToIso(v) : '';
      else if (type === 'percent') el.value = typeof v === 'number' ? +(v * 100).toFixed(6) : '';
      else el.value = v == null ? '' : SE.toStr(v);
    });
  }

  /* ------------------------------------------------------------------------------------ grid screens */
  function gridScreen(view, sc) {
    var s = wb.sheet(sc.sheet), name = sc.sheet;
    var st = ui[sc.id] = ui[sc.id] || { rows: 150, sel: null };
    var maxR = Math.max(1, Math.min(wb.maxRow(name), st.rows)), maxC = Math.max(1, Math.min(wb.maxCol(name), 40));
    var covered = {}, spans = {};
    (s.merges || []).forEach(function (m) { var a = SE.parseArea(m); if (!a) return; spans[a.r1 + ',' + a.c1] = [a.r2 - a.r1 + 1, a.c2 - a.c1 + 1]; for (var r = a.r1; r <= a.r2; r++) for (var c = a.c1; c <= a.c2; c++) if (r !== a.r1 || c !== a.c1) covered[r + ',' + c] = 1; });
    var widths = s.colWidths || {};
    var html = head(sc, wb.maxRow(name) > maxR ? 'Showing the first ' + maxR + ' rows' : '');
    var sel = st.sel || { r: 1, c: 1 };
    html += '<div class="gridbar"><span class="addr" data-addr>' + SE.addr(sel.r, sel.c) + '</span><span class="fx" data-fx></span>' + (MODE === 'server' ? '<button class="btn sm" data-cellhist>' + icon('clock') + 'History</button>' : '') + '</div>';
    html += '<div class="card sheetwrap"><table class="sheet"><thead><tr><th class="rh"></th>';
    for (var c = 1; c <= maxC; c++) { var w = widths[SE.colLetters(c)]; html += '<th style="' + (w === 0 ? 'display:none' : 'min-width:' + Math.round((w || 8.43) * 7 + 5) + 'px') + '">' + SE.colLetters(c) + '</th>'; }
    html += '</tr></thead><tbody>';
    for (var r = 1; r <= maxR; r++) {
      html += '<tr><th class="rh">' + r + '</th>';
      for (var k = 1; k <= maxC; k++) {
        if (covered[r + ',' + k]) continue;
        var cell = wb.cellAt(name, r, k), v = wb.value(name, r, k), fmt = wb.fmtAt(name, r, k), stl = wb.styleOf(cell), cf = wb.cfAt(name, r, k);
        var span = spans[r + ',' + k], css = '';
        if (stl.b) css += 'font-weight:700;'; if (stl.i) css += 'font-style:italic;'; if (stl.color) css += 'color:' + stl.color + ';'; if (stl.fill) css += 'background:' + stl.fill + ';';
        if (stl.al) css += 'text-align:' + stl.al + ';'; if (stl.sz) css += 'font-size:' + Math.min(22, stl.sz * 1.2) + 'px;';
        if (widths[SE.colLetters(k)] === 0) css += 'display:none;';
        css += cfStyle(cf);
        html += '<td data-r="' + r + '" data-c="' + k + '" class="' + (typeof v === 'number' ? 'num' : '') + (cell && cell.f ? ' f' : '') + (stl.wrap ? ' wrap' : '') + (sel.r === r && sel.c === k ? ' sel' : '') + '"' +
          (span ? ' rowspan="' + span[0] + '" colspan="' + span[1] + '"' : '') + ' style="' + css + '">' + esc(show(v, fmt)) + '</td>';
      }
      html += '</tr>';
    }
    html += '</tbody></table></div>';
    if (wb.maxRow(name) > maxR) html += '<p><button class="btn sm" data-morerows>Show more rows</button></p>';
    view.innerHTML = html;
    showFx(view, sc);
  }
  function showFx(view, sc) {
    var st = ui[sc.id], sel = st.sel || { r: 1, c: 1 }, cell = wb.cellAt(sc.sheet, sel.r, sel.c);
    view.querySelector('[data-addr]').textContent = SE.addr(sel.r, sel.c);
    view.querySelector('[data-fx]').textContent = cell && cell.f ? '=' + cell.f : show(wb.value(sc.sheet, sel.r, sel.c), wb.fmtAt(sc.sheet, sel.r, sel.c));
  }
  function gridSelect(view, sc, r, c) {
    var st = ui[sc.id];
    st.sel = { r: Math.max(1, r), c: Math.max(1, c) };
    view.querySelectorAll('td.sel').forEach(function (x) { x.classList.remove('sel'); });
    var td = view.querySelector('td[data-r="' + st.sel.r + '"][data-c="' + st.sel.c + '"]');
    if (td) { td.classList.add('sel'); td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    selection = { sheet: sc.sheet, r1: st.sel.r, c1: st.sel.c, r2: st.sel.r, c2: st.sel.c };
    showFx(view, sc);
  }
  function gridEdit(view, sc, start) {
    if (ro(sc.sheet)) return;
    var st = ui[sc.id], sel = st.sel; if (!sel) return;
    var td = view.querySelector('td[data-r="' + sel.r + '"][data-c="' + sel.c + '"]'); if (!td) return;
    var cell = wb.cellAt(sc.sheet, sel.r, sel.c);
    if (cell && cell.virtual) { toast('Table headers and totals come from the table itself.'); return; }
    var cur = cell && cell.f ? '=' + cell.f : (function () { var v = wb.value(sc.sheet, sel.r, sel.c), f = wb.fmtAt(sc.sheet, sel.r, sel.c); return v == null ? '' : typeof v === 'number' && f && SE.isDateFmt(f) ? SE.serialToIso(v) : SE.toStr(v); })();
    td.innerHTML = '<input type="text" value="' + esc(start != null ? start : cur) + '">';
    var inp = td.querySelector('input'); inp.focus(); if (start == null) inp.select();
    var done = false, tg = targetOf(sc.sheet, sel.r, sel.c);
    var commit = function (save, move) {
      if (done) return; done = true;
      if (save && inp.value !== cur) {
        var f = wb.fmtAt(sc.sheet, sel.r, sel.c), v = SE.parseInput(inp.value, f);
        var res = wb.check(sc.sheet, sel.r, sel.c, v);
        if (!res.ok && !res.warn) { toast(res.message, 'bad'); renderScreen(); return; }
        var snap = clone(wb.state), ops = setTarget(tg, v), bad = SE.guardCheck(wb, guardsOn(), ops);
        if (bad.length && (bad.some(function (g) { return g.mode === 'stop'; }) || MODE !== 'server')) { wb.state = snap; wb.index(); toast('Not saved. ' + bad[0].col + ': ' + bad[0].message, 'bad'); renderScreen(); return; }
        store.send(ops).then(function (r) { if (r && r.conflict) return; return fireChange(sc.sheet, [{ r: tg.r, c: tg.c }]); }).then(function () { if (!root.querySelector('table.sheet td input')) renderScreen(); });
      }
      renderScreen();
      if (move) gridSelect(root.querySelector('[data-view]'), sc, sel.r + move[0], sel.c + move[1]);
    };
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(true, [1, 0]); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(true, [0, e.shiftKey ? -1 : 1]); }
      else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    });
    inp.addEventListener('blur', function () { commit(true); });
  }

  /* ------------------------------------------------------------------------------------ activity */
  function logWhen(at) { return new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function logRow(it, text) {
    var many = it.undo > 1 || /^macro:/.test(it.kind || '');
    return '<div class="row"><span class="who">' + esc(it.who || 'Someone') + '</span><span class="what">' + esc(text == null ? it.text : text) + (it.row ? ' <span class="muted small">' + esc(it.row) + '</span>' : '') + (it.undone ? ' <span class="tag">undone</span>' : '') +
      (many ? ' <button class="linkbtn tl-steps" data-steps="' + it.n + '" aria-expanded="false">Show each change</button>' : '') + '</span>' +
      (it.undo && !APP.readOnly ? '<button class="btn sm" data-undo="' + it.n + '" data-many="' + it.undo + '">' + icon('back') + (it.undo > 1 ? 'Undo all ' + it.undo : 'Undo') + '</button>'
        : it.back && !APP.readOnly ? '<button class="btn sm" data-undelete="' + it.back + '">' + icon('back') + 'Bring back</button>' : '') + '<span class="when">' + esc(logWhen(it.at)) + '</span></div>';
  }
  /* Everything a macro or a big paste did, opened under its line. */
  function stepsOf(btn) {
    var row = btn.closest('.row'), box = row.nextElementSibling;
    if (box && box.className === 'tl-each') { box.remove(); btn.setAttribute('aria-expanded', 'false'); btn.textContent = 'Show each change'; return; }
    busy(btn, store.api('api/log/step?n=' + btn.getAttribute('data-steps')).then(function (d) {
      row.insertAdjacentHTML('afterend', '<ul class="tl-each">' + d.items.map(function (x) { return '<li>' + (x.row ? '<b>' + esc(x.row) + '</b> ' : '') + esc(x.text) + '</li>'; }).join('') + (d.items.length >= 500 ? '<li class="muted">The first 500 are shown.</li>' : '') + '</ul>');
      btn.setAttribute('aria-expanded', 'true'); btn.textContent = 'Hide';
    }, sayNo));
  }
  function sayNo(e) { toast(e && e.status ? e.message : 'The server can\'t be reached, so nothing was changed.', 'bad'); }
  /* One line of the history back. If someone has changed the same thing since, both versions are shown first. */
  function undoStep(btn) {
    var n = +btn.getAttribute('data-undo'), many = +btn.getAttribute('data-many'), hist = btn.closest('[data-hist]');
    var run = function () {
      busy(btn, store.flush().then(function () { return store.api('api/undo', { n: n }); }).then(function (r) {
        store.rev = r.rev; store.epoch = r.epoch || store.epoch;
        remote(r.state);
        if (r.conflicts) { store.parked.push({ id: rnd() + rnd(), ops: r.ops, conflicts: r.conflicts, undo: n }); store.keep(); askConflicts(); return; }
        toast(r.pending ? 'The undo is sent for approval.' : 'Undone. It is in the history too, so it can be undone itself.', 'good');
        if (hist && hist.ssAgain) hist.ssAgain(); else if (current === 'activity') renderScreen();
      }, sayNo));
    };
    if (many > 1) confirmBox('Take back all ' + many + ' changes of this step, as one step?', 'Undo all ' + many).then(function (y) { if (y) run(); }); else run();
  }
  /* The history of one cell, or of the whole sheet it is on. */
  function cellHistory(sc) {
    var sel = (ui[sc.id] || {}).sel || { r: 1, c: 1 }, tg = targetOf(sc.sheet, sel.r, sel.c), a = SE.addr(sel.r, sel.c), whole = false;
    var m = modal('<h2 data-h></h2><div class="log tl-hist"><div class="empty">Loading…</div></div><div class="foot"><button class="btn" data-whole></button><button class="btn primary" data-close>Close</button></div>', { wide: true });
    var load = function () {
      m.el.querySelector('[data-h]').textContent = 'History of ' + (whole ? sc.label : tg.tb ? 'this row' : sc.label + ' ' + a);
      m.el.querySelector('[data-whole]').textContent = whole ? 'Only this ' + (tg.tb ? 'row' : 'cell') : 'The whole sheet';
      store.api('api/log?limit=100' + (whole ? '&sheet=' + encodeURIComponent(sc.sheet) : tg.tb ? '&tb=' + encodeURIComponent(tg.tb) + '&id=' + encodeURIComponent(tg.id) : '&sheet=' + encodeURIComponent(sc.sheet) + '&a=' + a)).then(function (d) {
        m.el.querySelector('.log').innerHTML = d.items.length ? d.items.map(function (it) { return logRow(it); }).join('') : '<div class="empty"><p>No changes recorded here yet.</p></div>';
      }, sayNo);
    };
    m.el.querySelector('[data-whole]').addEventListener('click', function () { whole = !whole; load(); });
    m.el.ssAgain = load; m.el.setAttribute('data-hist', '');
    load();
  }
  /* Who changed what, newest first: search the changes, pick one person, or download the whole log for Excel. */
  function activity(view) {
    document.title = 'Activity · ' + APP.title;
    if (view.querySelector('[data-logq]') && view.ssReloadLog) { view.ssReloadLog(); return; }  // a change came in: refresh the list, keep the search box (and its focus)
    var f = ui.activity = ui.activity || { q: '', who: '' };
    view.innerHTML = '<div class="head"><div class="grow"><h1>' + icon('clock') + 'Activity</h1><p>Every change, by everyone using this app: who, what it was before and after, and when.</p></div>' +
      '<div class="actions"><a class="btn" href="api/log.csv" download>' + icon('down') + 'Download (.csv)</a></div></div>' +
      '<div class="toolbar"><label class="search">' + icon('search') + '<input type="search" data-logq placeholder="Search changes (a name, a column, a value)" value="' + esc(f.q) + '" aria-label="Search changes"></label>' +
      '<label class="logwho"><select data-logwho aria-label="Person"><option value="">Everyone</option></select></label></div>' +
      '<div class="card log"><div class="empty">Loading…</div></div>';
    var box = view.querySelector('.log'), qIn = view.querySelector('[data-logq]'), whoIn = view.querySelector('[data-logwho]'), timer, ask = 0;
    function load() {
      var n = ++ask;
      var url = 'api/log?limit=300' + (f.q ? '&q=' + encodeURIComponent(f.q) : '') + (f.who ? '&who=' + encodeURIComponent(f.who) : '');
      store.api(url).then(function (d) {
        if (n !== ask || !view.isConnected) return;
        var people = d.people || [];
        if (f.who && people.indexOf(f.who) < 0) people.unshift(f.who);
        whoIn.innerHTML = '<option value="">Everyone</option>' + people.map(function (p) { return '<option' + (p === f.who ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('');
        var items = d.items || [];
        if (!items.length) {
          box.innerHTML = '<div class="empty">' + icon('clock') + (f.q || f.who ? '<h3>No changes match</h3><p>Try another word, or Everyone.</p>' : '<h3>No changes yet</h3><p>Changes people make show here, with their name.</p>') + '</div>';
          return;
        }
        box.innerHTML = items.map(function (it) { return logRow(it); }).join('') + (items.length >= 300 ? '<p class="small muted log-more">Showing the latest 300. Download the .csv for everything.</p>' : '');
      }, function () { if (n === ask) box.innerHTML = '<div class="empty">The activity log isn\'t available right now.</div>'; });
    }
    qIn.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { f.q = qIn.value.trim(); load(); }, 250); });
    whoIn.addEventListener('change', function () { f.who = whoIn.value; load(); });
    view.ssReloadLog = load;
    load();
  }

  /* ------------------------------------------------------------------------------------ backups */
  var KINDS = { day: 'How the day started', kept: 'Made by hand', 'before-restore': 'Just before a copy was put back', 'before-reset': 'Just before starting over', 'before-update': 'Just before a new version of the app' };
  function dayName(d) { return new Date(d + 'T12:00:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); }
  function backups(view) {
    document.title = 'Backups · ' + APP.title;
    if (view.querySelector('[data-copies]') && view.ssReload) { view.ssReload(); return; }
    view.innerHTML = '<div class="head"><div class="grow"><h1>' + icon('copies') + 'Backups</h1><p>The app keeps a copy of everything at the start of each day it is used. Look inside one, then put back all of it or just one table.</p></div>' +
      (APP.readOnly ? '' : '<div class="actions"><button class="btn" data-makecopy>' + icon('plus') + 'Make a copy now</button></div>') + '</div><div data-problem></div>' +
      '<div class="two"><section><h2>Copies</h2><div data-copies><p class="muted">Loading…</p></div><div data-second></div></section><section><h2>Deleted rows</h2><div data-deleted></div></section></div>';
    var load = view.ssReload = function () {
      store.api('api/backups').then(function (d) {
        if (!view.isConnected || current !== 'backups') return;
        view.querySelector('[data-problem]').innerHTML = d.problem ? '<p class="note bad">' + icon('warn') + esc(d.problem) + '</p>' : '';
        if (d.closed) {  // someone who isn't an owner: only their own tables' deleted rows
          view.querySelector('.head p').textContent = 'Rows that were deleted from the lists you can see. An owner of this app can also put back a whole day.';
          var ac = view.querySelector('.head .actions'); if (ac) ac.remove();
          var se = view.querySelector('[data-copies]'); if (se.closest('section')) se.closest('section').hidden = true;
        }
        view.querySelector('[data-copies]').innerHTML = d.items.map(function (x) {
          return '<div class="line"><div><b>' + esc(dayName(x.day)) + (x.at ? ', ' + esc(new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : '') + '</b><span>' + esc(KINDS[x.kind] || '') + '</span></div><button class="btn sm" data-look="' + esc(x.id) + '">Look inside</button></div>';
        }).join('') || '<p class="muted">No copies yet. The first one is made today.</p>';
        view.querySelector('[data-second]').innerHTML = !d.second ? '<details class="small second"><summary>All copies are on one computer. Keep a second one?</summary><p>If that computer\'s disk breaks, the copies go with it. On the computer that runs the app, make a text file called <b>second-copy.txt</b> next to server.py, with one line in it: a folder on another disk, a USB drive or a network folder, for example <b>E:\\Backups</b>. Then start the app again.</p></details>'
          : d.second.ok === false ? '<p class="note bad">' + icon('warn') + 'The second place for copies can\'t be reached. The copies on this list are fine. Check that its drive is connected; the app tries again every 10 minutes.</p>'
          : '<p class="small muted">' + (d.second.ok ? 'Every copy is also kept in a second place, last checked ' + esc(logWhen(d.second.at)) + '.' : 'Checking the second place for copies…') + '</p>';
        view.querySelector('[data-deleted]').innerHTML = d.deleted.map(function (x) {
          return '<div class="line"><div><b>' + esc(x.row || 'An empty row') + '</b><span>' + esc(x.tb + ' · ' + (x.who || 'Someone') + ', ' + logWhen(x.at)) + '</span></div>' + (ro((wb.tableByName(x.tb) || {}).sheet) ? '' : '<button class="btn sm" data-undelete="' + x.id + '">' + icon('back') + 'Bring back</button>') + '</div>';
        }).join('') || '<p class="muted">Nothing has been deleted. When a row is, it waits here.</p>';
      }, function (e) { if (e.pin) { location.reload(); return; } view.querySelector('[data-copies]').innerHTML = '<p class="muted">The server can\'t be reached right now.</p>'; });
    };
    load();
  }
  function undelete(btn) {
    busy(btn, store.api('api/undelete', { id: +btn.getAttribute('data-undelete') }).then(function (r) {
      store.rev = r.rev; remote(r.state); toast('It is back in ' + r.tb, 'good'); renderScreen();
    }, function (e) { toast(e.status ? e.message : 'The server can\'t be reached right now.', 'bad'); renderScreen(); }));
  }
  /* The owner code, when the app was made with one. Resolves to what was typed, or '' when they stop. */
  function askOwner(problem, title, ok) {
    return new Promise(function (resolve) {
      var typed = '', m = modal('<h2>' + (title || 'Only the owner can put a backup back') + '</h2><form data-own><label class="field"><span>Owner code</span><input type="password" inputmode="numeric" autocomplete="off" name="v" autofocus></label>' +
        (problem ? '<p class="note bad" role="alert">' + icon('warn') + esc(problem) + '</p>' : '<p class="small muted">It was chosen when this app was made. Whoever set the app up knows it.</p>') +
        '<div class="foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">' + (ok || 'Put it back') + '</button></div></form>', { onclose: function () { resolve(typed); } });
      m.el.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); typed = m.el.querySelector('[name=v]').value.trim(); if (typed) m.close(); });
    });
  }
  function copyDialog(id, title) {
    var m = modal('<h2>' + esc(title) + '</h2><div data-cmp><p class="muted">Comparing it with how things are now…</p></div>', { wide: true }), box = m.el.querySelector('[data-cmp]'), rev = 0;
    var say = function (p) {
      if (p.cells) return plural(p.cells, 'cell') + (p.cells === 1 ? ' changes' : ' change');
      var a = []; if (p.back) a.push(plural(p.back, 'row') + (p.back === 1 ? ' comes back' : ' come back')); if (p.gone) a.push(plural(p.gone, 'row') + (p.gone === 1 ? ' goes away' : ' go away')); if (p.changed) a.push(plural(p.changed, 'row') + (p.changed === 1 ? ' changes' : ' change'));
      return a.join(', ') || 'the same as now';
    };
    var draw = function () {
      store.api('api/backups/compare?id=' + encodeURIComponent(id)).then(function (d) {
        rev = d.rev;
        var diff = d.parts.filter(function (p) { return p.cells || p.back || p.gone || p.changed; }), same = d.parts.filter(function (p) { return diff.indexOf(p) < 0; });
        box.innerHTML = diff.length ? diff.map(function (p) {
          return '<div class="part"><label class="toggle"><input type="checkbox" checked data-part="' + esc(p.part) + '"' + (APP.readOnly ? ' disabled' : '') + '><b>' + esc(p.name) + '</b><span>' + esc(say(p)) + '</span></label><ul>' +
            p.lines.map(function (l) { return '<li class="' + l.kind + '"><b>' + esc(l.row) + '</b> ' + esc(l.text) + '</li>'; }).join('') + '</ul></div>';
        }).join('') + (same.length ? '<p class="small muted">The same as now: ' + esc(same.map(function (p) { return p.name; }).join(', ')) + '</p>' : '') +
          (APP.readOnly ? '' : '<p class="small muted">A copy of how things are now is made first, so this can be undone too. Everyone using the app sees the change.</p>') +
          '<div class="foot"><button class="btn" data-close>Leave things as they are</button>' + (APP.readOnly ? '' : '<button class="btn primary" data-put></button>') + '</div>'
          : '<p>This copy is the same as how things are now, so there is nothing to put back.</p><div class="foot"><button class="btn primary" data-close>Close</button></div>';
        var put = box.querySelector('[data-put]'); if (!put) return;
        var boxes = [].slice.call(box.querySelectorAll('[data-part]')), chosen = function () { return boxes.filter(function (b) { return b.checked; }); };
        var label = function () { var n = chosen().length; put.textContent = n === boxes.length ? 'Put all of this back' : n ? 'Put back ' + chosen().map(function (b) { return b.getAttribute('data-part').slice(2); }).join(', ') : 'Choose what to put back'; put.disabled = !n; };
        boxes.forEach(function (b) { b.addEventListener('change', label); }); label();
        var code = '', send = function () {
          var parts = chosen().map(function (b) { return b.getAttribute('data-part'); });
          busy(put, store.flush().then(function () { return store.api('api/backups/restore', { id: id, parts: parts.length === boxes.length ? 'all' : parts, rev: rev, owner: code }); }).then(function (r) {
            m.close(); store.rev = store.noticeSeen = r.rev; remote(r.state); toast('Done. The way it was before is kept as a copy too.', 'good'); if (current === 'backups') renderScreen();
          }, function (e) {
            if (e.owner) { askOwner(code ? e.message : '').then(function (c) { if (c) { code = c; send(); } }); return; }
            toast(e.status ? e.message : 'The server can\'t be reached, so nothing was changed.', 'bad'); if (e.status) draw();
          }));
        };
        put.addEventListener('click', function () { send(); });
      }, function (e) { box.innerHTML = '<p>' + esc(e.status ? e.message : 'The server can\'t be reached right now.') + '</p><div class="foot"><button class="btn primary" data-close>Close</button></div>'; });
    };
    draw();
  }

  /* ------------------------------------------------------------------------------------ tools */
  var PAGES = { activity: 'Activity', backups: 'Backups' };
  var NAMES = { tools: 'Tools', week: 'This week', forms: 'Phone forms', excel: 'Working in Excel', guards: 'Input guards', people: 'People and access', waiting: 'Waiting for approval' };
  function pageName(id) {
    if (id.slice(0, 4) === 'add/') { var sc = SCREENS.filter(function (s) { return s.id === id.slice(4); })[0]; return 'Add ' + singular(sc ? sc.label : '').toLowerCase(); }
    return PAGES[id] || NAMES[id] || '';
  }
  function pageHead(ic, title, text, actions, back) {
    return (back === false ? '' : '<a class="tl-back" href="#' + (back || 'tools') + '">' + icon('up') + esc(pageName(back || 'tools') || 'Back') + '</a>') +
      '<div class="head"><div class="grow"><h1>' + icon(ic) + esc(title) + '</h1><p>' + text + '</p></div>' + (actions ? '<div class="actions">' + actions + '</div>' : '') + '</div>';
  }
  function mayManage() { return !ME.on || ME.owner; }
  /* A call only the owner may make: asks for the owner code when the app has one, and keeps it while the page is open. */
  var ownerCode = '';
  function ownerCall(path, body) {
    return store.api(path, Object.assign({}, body, { owner: ownerCode || undefined })).then(null, function (e) {
      if (!e.owner) throw e;
      return askOwner(ownerCode ? e.message : '', 'Only the owner can change this', 'Go on').then(function (c) {
        if (!c) { var x = new Error('Nothing was changed.'); x.status = 1; throw x; }
        ownerCode = c;
        return ownerCall(path, body);
      });
    });
  }
  var TOOLS = {
    tools: function (view) {
      var rows = [['week', 'calendar', 'What changed, who did it, and which formulas started to fail. For a Monday morning.'],
        ['forms', 'edit', 'One big form per list, for adding rows from a phone while you stand next to the work.'],
        ['excel', 'grid', 'Take a copy, work in Excel and bring your changes back, or keep one Excel file in step with the app.'],
        mayManage() ? ['guards', 'check', 'Say what a column accepts, so a typing mistake is caught before it is saved.'] : null,
        mayManage() ? ['people', 'users', ME.on ? 'Who can sign in, and what they may see, change and approve.' : 'Give people their own sign-in, and choose per sheet who sees, changes and approves.'] : null].filter(Boolean);
      var draw = view.ssRefresh = function () {
        view.innerHTML = pageHead('sliders', 'Tools', 'For whoever looks after this app.', '', false) + '<nav class="tl-list" aria-label="Tools">' + rows.map(function (r) {
          return '<a href="#' + r[0] + '">' + icon(r[1]) + '<span><b>' + NAMES[r[0]] + '</b><small>' + r[2] + '</small>' + (r[0] === 'excel' && excelSay ? '<small class="warn-text">The Excel file needs a decision.</small>' : '') + '</span></a>';
        }).join('') + '</nav>';
      };
      draw();
    },

    /* ---- the week */
    week: function (view) {
      var iso = function (d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
      var monday = function (back) { var d = new Date(); d.setHours(12); d.setDate(d.getDate() - (d.getDay() + 6) % 7 - 7 * back); return d; };
      var st = ui.week = ui.week || { from: iso(monday(0)), to: iso(new Date()) }, text = '';
      view.innerHTML = pageHead('calendar', 'This week', 'What happened in the app, in one page to read, print or pass on. Nothing is sent by itself.',
        '<button class="btn" data-copytext>' + icon('copy') + 'Copy as text</button><button class="btn" data-print>' + icon('down') + 'Print</button><button class="btn" data-ics>' + icon('calendar') + 'Weekly reminder</button>') +
        '<form class="tl-days"><button type="button" class="chip" data-wk="0">This week</button><button type="button" class="chip" data-wk="1">Last week</button><label>From <input type="date" name="from" value="' + st.from + '"></label><label>to <input type="date" name="to" value="' + st.to + '"></label></form><div data-week aria-live="polite"></div>';
      var box = view.querySelector('[data-week]'), form = view.querySelector('form'), ask = 0;
      var nice = function (d) { return new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); };
      var load = function () {
        var n = ++ask;
        form.querySelectorAll('[data-wk]').forEach(function (b) { var m = monday(+b.getAttribute('data-wk')), e = new Date(m); e.setDate(e.getDate() + 6); b.classList.toggle('on', st.from === iso(m) && (st.to === iso(e) || (b.getAttribute('data-wk') === '0' && st.to === iso(new Date())))); });
        box.innerHTML = '<p class="muted">Loading…</p>';
        store.api('api/week?from=' + st.from + '&to=' + st.to).then(function (d) {
          return (d.copy ? store.api('api/week/then?day=' + d.copy) : Promise.resolve(null)).then(function (t) { if (n === ask && view.isConnected) draw(d, t && t.state); });
        }).then(null, function (e) { if (n === ask) box.innerHTML = '<p class="note bad">' + icon('warn') + esc(e.status ? e.message : 'The server can\'t be reached right now.') + '</p>'; });
      };
      var draw = function (d, then) {
        var now = SE.formulaErrors(wb), was = null, L = [], h = '';
        if (then) {
          var w2 = new SE.WB(Object.assign({}, BP, { tables: (BP.tables || []).map(function (t) { return Object.assign({}, t); }) }), then);
          if (machine) w2.udf = new SE.vba.Machine(BP.vba, w2, host).udf;
          was = SE.formulaErrors(w2);
        }
        var place = function (x) { var row = x.row && x.table ? rowName(x.table, x.row) : ''; return x.table && x.col ? x.table + ' › ' + x.col + (row ? ' (' + row + ')' : '') : x.sheet + ' ' + x.a; };
        var all = Object.keys(now), fresh = was ? all.filter(function (k) { return !was[k]; }) : [], fixed = was ? Object.keys(was).filter(function (k) { return !now[k]; }).length : 0, old = was ? all.length - fresh.length : all.length;
        var tables = Object.keys(d.tables), total = tables.reduce(function (n, k) { return n + d.tables[k][0] + d.tables[k][1] + d.tables[k][2]; }, 0);
        var sec = function (title, items) { if (!items.length) return; L.push('', title); items.forEach(function (x) { L.push('- ' + x); }); h += '<section><h2>' + esc(title) + '</h2><ul>' + items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></section>'; };
        var range = nice(st.from) + ' to ' + nice(st.to), sum = total ? plural(total, 'change') + ' by ' + plural(d.people.length, 'person').replace('persons', 'people') + '.' : 'Nobody changed anything.';
        L.push(APP.title + ': ' + range, sum);
        h = '<p class="tl-lead">' + esc(sum) + '</p><p class="muted">' + esc(range) + '</p>';
        var list = function (ks, src) { var by = {}; ks.forEach(function (k) { var x = src[k], c = x.table ? x.table + ' › ' + x.col : place(x); (by[c] = by[c] || []).push(x); }); return Object.keys(by).map(function (c) { var a = by[c]; return a.length === 1 ? place(a[0]) + ' shows ' + a[0].code : c + ': ' + a.length + ' rows show ' + a[0].code + ', for example ' + (rowName(a[0].table, a[0].row) || a[0].a); }); };
        sec('Formulas that started to fail', list(fresh, now));
        if (was && !fresh.length) sec('Formulas', ['No formula started to fail.' + (fixed ? ' ' + plural(fixed, 'formula') + ' that failed ' + (fixed === 1 ? 'works' : 'work') + ' again.' : '') + (old ? ' ' + plural(old, 'formula') + ' already failed before: ' + list(all, now).slice(0, 5).join('; ') + '.' : '')]);
        else if (!was && all.length) sec('Formulas that show an error now', list(all, now).concat(['There is no copy from the start of these days to compare with, so this list doesn\'t say since when.']));
        sec('What changed', tables.sort(function (a, b) { return d.tables[b][1] + d.tables[b][0] - d.tables[a][1] - d.tables[a][0]; }).map(function (k) { var n = d.tables[k]; return k.replace(/^sheet /, '') + ': ' + [n[0] ? n[0] + ' added' : '', n[1] ? n[1] + ' changed' : '', n[2] ? n[2] + ' deleted' : ''].filter(Boolean).join(', '); }));
        sec('Who', d.people.map(function (p) { return p.name + ': ' + plural(p.n, 'change') + ' on ' + plural(p.days, 'day') + ', last ' + logWhen(p.last); }));
        sec('Worth knowing', Object.keys(d.macros).map(function (k) { return 'The macro ' + k + ' ran ' + (d.macros[k] === 1 ? 'once' : d.macros[k] + ' times') + '.'; })
          .concat(d.undone ? [plural(d.undone, 'step') + (d.undone === 1 ? ' was' : ' were') + ' undone.'] : [], d.restores.concat(d.setup).map(function (r) { return r.who + ' ' + r.text + ' (' + logWhen(r.at) + ').'; }), waitN ? [plural(waitN, 'change') + (waitN === 1 ? ' is' : ' are') + ' waiting for approval.'] : []));
        var odd = guardsOn().map(function (g) { return [g, SE.guardExceptions(wb, g).length]; }).filter(function (x) { return x[1]; });
        sec('Older values that don\'t fit the input guards', odd.map(function (x) { return x[0].tb + ' › ' + x[0].col + ': ' + plural(x[1], 'row') + ' (' + SE.guardText(x[0]).toLowerCase() + ')'; }));
        text = L.join('\n');
        box.innerHTML = '<div class="tl-week">' + h + '</div>' + (ME.levels ? '<p class="small muted">Only the sheets you can see are in it.</p>' : '');
      };
      form.addEventListener('submit', function (e) { e.preventDefault(); });
      form.addEventListener('change', function () { var a = form.from.value, b = form.to.value; if (a && b && a <= b) { st.from = a; st.to = b; load(); } });
      form.addEventListener('click', function (e) { var b = e.target.closest('[data-wk]'); if (!b) return; var m = monday(+b.getAttribute('data-wk')), end = new Date(m); end.setDate(end.getDate() + 6); st.from = iso(m); st.to = iso(end < new Date() ? end : new Date()); form.from.value = st.from; form.to.value = st.to; load(); });
      view.querySelector('[data-print]').addEventListener('click', function () { window.print(); });
      view.querySelector('[data-copytext]').addEventListener('click', function () {
        var ok = function () { toast('Copied. Paste it in a message or an email.', 'good'); }, byHand = function () { modal('<h2>Copy this</h2><textarea class="paste-box" rows="14" readonly autofocus>' + esc(text) + '</textarea><div class="foot"><button class="btn primary" data-close>Close</button></div>', { wide: true }).el.querySelector('textarea').select(); };
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(ok, byHand); else byHand();  // on a local network without https the browser doesn't let a page copy
      });
      view.querySelector('[data-ics]').addEventListener('click', function () {
        var d = monday(-1), day = iso(d).replace(/-/g, ''), t = function (x) { return x.replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n'); };
        download('Weekly look at ' + APP.title + '.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sheetsmith//Week//EN', 'BEGIN:VEVENT', 'UID:' + (APP.appId || 'app') + '-week', 'DTSTAMP:' + iso(new Date()).replace(/-/g, '') + 'T000000Z', 'DTSTART:' + day + 'T090000', 'DTEND:' + day + 'T091500', 'RRULE:FREQ=WEEKLY;BYDAY=MO',
          'SUMMARY:' + t('Look at the week in ' + APP.title), 'DESCRIPTION:' + t('Open ' + location.origin + '/#week and choose Last week.'), 'URL:' + location.origin + '/#week', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'), 'text/calendar');
        toast('Open the file to put it in your calendar: every Monday at 9:00.');
      });
      load();
    },

    /* ---- forms for phones */
    forms: function (view) {
      var lists = SCREENS.filter(function (s) { return s.kind === 'table' && wb.tableByName(s.table) && !ro(s.sheet); });
      view.innerHTML = pageHead('edit', 'Phone forms', 'Open the address on a phone and put it on the home screen. A row typed without a connection waits on the phone and is sent once.') +
        (lists.length ? '' : '<p class="muted">There is no list here you can add to.</p>') + lists.map(function (sc) {
          var t = wb.tableByName(sc.table), f = CONF.forms[t.name] || {}, cols = colSpecs(sc, t).filter(function (c) { return c.type !== 'formula' && !c.hidden; }), url = location.origin + '/#add/' + encodeURIComponent(sc.id);
          return '<section class="tl-form" data-tb="' + esc(t.name) + '"><h2>' + esc(sc.label) + '</h2><p><a href="#add/' + encodeURIComponent(sc.id) + '">' + esc(url.replace('localhost', '<this computer>')) + '</a></p>' + (mayManage() && !APP.readOnly ? '<details><summary>Choose the fields</summary><table class="tl-cols"><thead><tr><th>Field</th><th>Ask for it</th><th>Keep it for the next row</th></tr></thead><tbody>' +
            cols.map(function (c) { return '<tr><td>' + esc(c.label || c.name) + '</td><td><input type="checkbox" data-show="' + esc(c.name) + '" aria-label="Ask for ' + esc(c.label || c.name) + '"' + (!f.cols || !f.cols.length || f.cols.indexOf(c.name) >= 0 ? ' checked' : '') + '></td><td><input type="checkbox" data-keep="' + esc(c.name) + '" aria-label="Keep ' + esc(c.label || c.name) + ' for the next row"' + ((f.keep || []).indexOf(c.name) >= 0 ? ' checked' : '') + '></td></tr>'; }).join('') +
            '</tbody></table><button class="btn" data-saveform>Save the fields</button></details>' : '') + '</section>';
        }).join('') + (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? '<p class="small muted">On a phone, use this computer\'s network address. It is under About this app.</p>' : '');
      view.onclick = function (e) {
        var b = e.target.closest('[data-saveform]'); if (!b || current !== 'forms') return;
        var forms = clone(CONF.forms), sec = b.closest('[data-tb]'), pick = function (k) { return [].slice.call(sec.querySelectorAll('[data-' + k + ']:checked')).map(function (x) { return x.getAttribute('data-' + k); }); };
        forms[sec.getAttribute('data-tb')] = { cols: pick('show'), keep: pick('keep') };
        busy(b, ownerCall('api/conf', { forms: forms }).then(function () { CONF.forms = forms; toast('Saved', 'good'); }, sayNo));
      };
    },

    /* ---- Excel */
    excel: function (view) {
      view.innerHTML = pageHead('grid', 'Working in Excel', 'For people who are quicker in Excel. Every change that comes from Excel is compared with what others did in the app, and nothing is written over without asking.') +
        '<div class="two"><section><h2>Take a copy and bring it back</h2><ol class="tl-steps-list"><li><a class="btn" href="api/export-work.xlsx" download>' + icon('down') + 'Download a copy to work on</a></li><li>Change it in Excel and save it. Leave the hidden Row id columns where they are.</li><li><label class="btn">' + icon('up') + 'Bring it back<input type="file" accept=".xlsx" data-bring hidden></label></li></ol><p class="small muted">You see what will change before anything does. New sheets, colours and the order of the rows stay in your file.</p></section>' +
        '<section data-link></section></div>';
      var box = view.querySelector('[data-link]'), shown = '';
      var draw = function (d) {
        var key = JSON.stringify(d); if (key === shown && box.innerHTML) return; shown = key;
        var on = d.on, say = { fresh: ['good', 'The file has everything up to ' + (d.wrote ? logWhen(d.wrote) : 'now') + '.'], open: ['', 'Someone has the file open in Excel. What they save comes in by itself. The app\'s own changes are written to the file once it is closed.'], decide: ['bad', 'Changes from Excel need a decision.'], unreadable: ['bad', d.why || 'The file can\'t be read.'],
          extras: ['bad', 'The file has something the app can\'t keep: ' + (d.extras || []).join(', ') + '. What people type in it still comes in, but the app doesn\'t write to it any more, or that would be lost.'], problem: ['bad', 'The file can\'t be written: ' + (d.why || '')], busy: ['', 'The file is in use at the moment. It is tried again every few seconds.'] }[d.say] || ['', 'Checking the file…'];
        box.innerHTML = '<h2>One Excel file that stays in step</h2>' + (!d.may ? '<p class="muted">Only an owner of this app can switch this on.</p>' : !on ?
          '<p>The app keeps an Excel file next to server.py. Whoever saves it in Excel sends their changes to the app, and it is brought up to date whenever nobody has it open.</p><p class="small muted">It isn\'t live cell by cell: Excel shows other people\'s changes when the file is opened again. The file holds every sheet, so whoever can open its folder can read it all. Charts and extra sheets don\'t belong in it.</p><button class="btn" data-x="start">Start</button>'
          : '<p class="tl-path">' + esc(d.path) + '</p><p class="note ' + (say[0] === 'bad' ? 'bad' : '') + '">' + icon(say[0] === 'bad' ? 'warn' : say[0] ? 'check' : 'info') + esc(say[1]) + '</p>' + (d.came ? '<p class="small muted">Last saved in Excel ' + esc(logWhen(d.came)) + (d.by ? ' by ' + esc(d.by) : '') + '.</p>' : '') +
            ((d.out || []).length ? '<p class="small muted">Look only, because another column is in the way of its row ids: ' + esc(d.out.join(', ')) + '.</p>' : '') + (d.ask ? '<div data-ask></div>' : '') +
            '<div class="actions">' + (d.say === 'extras' || d.say === 'unreadable' || d.ask ? '<button class="btn" data-x="fresh">Write a new file, keep this one beside it</button>' : '') + '<button class="btn" data-x="stop">Stop</button></div>');
        if (d.ask) offer(box.querySelector('[data-ask]'), d.ask, 'Bring the changes in', function (keep, btn) {
          busy(btn, store.api('api/excel', { do: 'decide', keep: keep }).then(function (r) { shown = ''; draw(r); store.poll(); if (r.say !== 'decide') toast('The changes from Excel are in.', 'good'); }, sayNo));
        });
      };
      var load = view.ssRefresh = function () { store.api('api/excel').then(function (d) { if (current === 'excel') draw(d); }, function () {}); };
      clearInterval(TOOLS.timer);
      TOOLS.timer = setInterval(function () { if (current !== 'excel') { clearInterval(TOOLS.timer); return; } if (!document.querySelector('.modal-wrap') && !(box.contains(document.activeElement) && document.activeElement.type === 'radio')) load(); }, 3000);
      view.onclick = function (e) {
        var b = e.target.closest('[data-x]'); if (!b || current !== 'excel') return;
        busy(b, ownerCall('api/excel', { do: b.getAttribute('data-x') }).then(function (d) { shown = ''; draw(d); }, sayNo));
      };
      view.querySelector('[data-bring]').addEventListener('change', function (e) {
        var file = e.target.files[0], input = e.target; if (!file) return;
        if (file.size > 14e6) { toast('This file is too big to bring back (over 14 MB).', 'bad'); return; }
        var rd = new FileReader();
        rd.onload = function () {
          input.value = '';
          store.flush().then(function () { return store.api('api/excel', { do: 'bring', file: String(rd.result).split(',')[1] || '' }); }).then(function (d) { bringBack(d, file.name); }, sayNo);
        };
        rd.readAsDataURL(file);
      });
      load();
    },

    /* ---- input guards */
    guards: function (view) {
      if (!mayManage()) { view.innerHTML = pageHead('check', 'Input guards', 'Only an owner of this app can change these.'); return; }
      var have = clone(CONF.guards), offers = [];
      SCREENS.forEach(function (sc) {
        var t = sc.kind === 'table' && wb.tableByName(sc.table); if (!t) return;
        SE.suggestGuards(wb, t, colSpecs(sc, t)).forEach(function (g) { if (!have.some(function (x) { return x.tb === g.tb && x.col === g.col && x.kind === g.kind; })) offers.push(g); });
      });
      var all = have.concat(offers), by = {};
      all.forEach(function (g, i) { (by[g.tb] = by[g.tb] || []).push(i); });
      view.innerHTML = pageHead('check', 'Input guards', 'Suggested from what is in your lists now. None of them does anything until you choose one. They count for typing, pasting, macros and Excel alike.', all.length ? '<button class="btn primary" data-savegu disabled>Save</button>' : '') +
        (all.length ? '' : '<p class="muted">There is nothing to suggest yet. A list needs at least 8 rows before a pattern shows.</p>') + Object.keys(by).map(function (tb) {
          return '<section class="tl-gu"><h2>' + esc(tb) + '</h2>' + by[tb].map(function (i) {
            var g = all[i], bad = SE.guardExceptions(wb, g), sc = SCREENS.filter(function (s) { return s.table === tb; })[0], t = wb.tableByName(tb), c = sc && t && colSpecs(sc, t)[wb.colIndex(t, g.col)];
            return '<div class="line"><div><b>' + esc(g.col) + '</b><span>' + esc(SE.guardText(g)) + '</span>' + (bad.length ? '<details class="small"><summary>' + plural(bad.length, 'row') + (bad.length === 1 ? ' doesn\'t' : ' don\'t') + ' fit today. ' + (bad.length === 1 ? 'It stays' : 'They stay') + ' as ' + (bad.length === 1 ? 'it is' : 'they are') + '</summary><ul>' + bad.slice(0, 20).map(function (x) { return '<li>' + esc(rowName(tb, x.id) || 'Row ' + x.r) + ': ' + esc(x.v == null || x.v === '' ? '(empty)' : show(x.v, c && typeof x.v === 'number' ? fmtFor(c, null) : null)) + '</li>'; }).join('') + (bad.length > 20 ? '<li>and ' + (bad.length - 20) + ' more</li>' : '') + '</ul></details>' : '') + '</div>' +
              '<select data-gu="' + i + '" aria-label="' + esc(tb + ', ' + g.col + ': ' + SE.guardText(g)) + '"><option value="off">Off</option><option value="warn"' + (g.mode === 'warn' ? ' selected' : '') + '>Warn</option><option value="stop"' + (g.mode === 'stop' ? ' selected' : '') + '>Refuse</option></select></div>';
          }).join('') + '</section>';
        }).join('') + (all.length ? '<p class="small muted">Warn: people are told and may save anyway. Refuse: it isn\'t saved. Cells with a formula aren\'t checked.</p>' : '');
      view.onchange = function (e) { if (e.target.matches('[data-gu]')) { all[+e.target.getAttribute('data-gu')].mode = e.target.value; view.querySelector('[data-savegu]').disabled = false; } };
      view.onclick = function (e) {
        var b = e.target.closest('[data-savegu]'); if (!b) return;
        var keep = all.filter(function (g) { return g.mode !== 'off'; }).map(function (g) { var x = clone(g); delete x.bad; return x; });
        busy(b, ownerCall('api/conf', { guards: keep }).then(function () { CONF.guards = keep; toast(keep.length ? plural(keep.length, 'guard') + ' on' : 'No guards on', 'good'); }, sayNo)).then(function () { b.disabled = true; });
      };
    },

    /* ---- people and access */
    people: function (view) {
      if (!mayManage()) { view.innerHTML = pageHead('users', 'People and access', 'Only an owner of this app can change these.'); return; }
      var LV = ['No access', 'Look', 'Change, after approval', 'Change', 'Change and approve'];
      var lead = 'Everybody signs in with a name and a code. The server checks every request, so what someone may not see never reaches their device.';
      var draw = function (d) {
        if (!d.on) {
          var can = d.here || d.code;
          view.innerHTML = pageHead('users', 'People and access', lead) + '<p>It is off: everyone who can open the app sees and changes everything.</p>' + (can ?
            '<form class="tl-start" data-start><h2>Switch it on</h2><p class="muted">You become the owner, who always sees and changes everything. Then you add the others.</p><label class="field"><span>Your name</span><input type="text" name="name" maxlength="40" required minlength="2" value="' + esc(store_get('who', '')) + '"></label><label class="field"><span>Your code (at least 4 characters)</span><input type="password" name="code" required minlength="4" autocomplete="new-password"></label><button class="btn primary">Switch it on</button><p class="small muted">If every owner loses their code: on the computer that runs the app, start it with <code>python server.py --roles-off</code>.</p></form>'
            : '<p class="note">' + icon('info') + 'Switch it on at the computer that runs the app: open this page there. That way nobody can shut the others out from a phone.</p>');
          var f = view.querySelector('[data-start]');
          if (f) f.addEventListener('submit', function (e) { e.preventDefault(); busy(f.querySelector('.btn'), store.flush().then(function () { return ownerCall('api/people', { do: 'start', name: f.name.value, code: f.code.value }); }).then(function () { location.reload(); }, sayNo)); });
          return;
        }
        var roleName = function (id) { return id === 'owner' ? 'Owner' : (d.roles.filter(function (r) { return r.id === id; })[0] || { name: 'Nothing' }).name; };
        view.innerHTML = pageHead('users', 'People and access', lead, '<button class="btn primary" data-p="">' + icon('plus') + 'Add a person</button>') +
          '<div class="two"><section><h2>People</h2>' + d.people.map(function (p) { return '<div class="line"><div><b>' + esc(p.name) + '</b><span>' + esc(roleName(p.role)) + (p.active ? '' : ', can\'t sign in') + '</span></div><button class="btn sm" data-p="' + p.id + '">Change</button></div>'; }).join('') + '</section>' +
          '<section><h2>What they may do</h2>' + d.roles.map(function (r) {
            var n = [0, 0, 0, 0, 0]; d.sheets.forEach(function (s) { n[r.sheets[s] || 0]++; });
            return '<div class="line"><div><b>' + esc(r.name) + '</b><span>' + n.map(function (x, i) { return x ? LV[i].toLowerCase() + ': ' + plural(x, 'sheet') : ''; }).filter(Boolean).reverse().join(' · ') + '</span></div><button class="btn sm" data-r="' + r.id + '">Change</button></div>';
          }).join('') + '<p><button class="btn sm" data-r="">' + icon('plus') + 'Another kind of access</button></p></section></div><p class="tl-off"><button class="linkbtn" data-stop>Switch People and access off</button></p>';
        view.onclick = function (e) {
          if (current !== 'people') return;
          var p = e.target.closest('[data-p]'), r = e.target.closest('[data-r]');
          if (p) person(d.people.filter(function (x) { return x.id === p.getAttribute('data-p'); })[0], d);
          else if (r) role(d.roles.filter(function (x) { return x.id === r.getAttribute('data-r'); })[0], d);
          else if (e.target.closest('[data-stop]')) confirmBox('Everyone who can open the app will see and change every sheet, without signing in. The people and their codes are kept for when you switch it on again.', 'Switch it off', true).then(function (y) { if (y) store.api('api/people', { do: 'stop' }).then(function () { location.reload(); }, sayNo); });
        };
      };
      var load = function () { return store.api('api/people').then(draw, function (e) { view.innerHTML = pageHead('users', 'People and access', esc(e.message)); }); };
      var person = function (p, d) {
        var m = modal('<h2>' + (p ? esc(p.name) : 'Add a person') + '</h2><form><label class="field"><span>Name</span><input type="text" name="name" maxlength="40" required minlength="2" value="' + esc(p ? p.name : '') + '" autocomplete="off"></label><label class="field"><span>May</span><select name="role">' + d.roles.concat([{ id: 'owner', name: 'Owner: everything, and this page' }]).map(function (r) { return '<option value="' + r.id + '"' + (p && p.role === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field"><span>' + (p ? 'New code (leave empty to keep the old one)' : 'Code (at least 4 characters)') + '</span><input type="text" name="code" autocomplete="off"' + (p ? '' : ' required minlength="4"') + '><div class="hint">Tell it to them yourself. It is kept scrambled, so nobody can look it up later.</div></label>' + (p ? '<label class="toggle"><input type="checkbox" name="active"' + (p.active ? ' checked' : '') + '> Can sign in</label>' : '') +
          '<div class="foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>'), f = m.el.querySelector('form');
        f.addEventListener('submit', function (e) { e.preventDefault(); busy(f.querySelector('.primary'), store.api('api/people', { do: 'person', person: { id: p && p.id, name: f.name.value, role: f.role.value, code: f.code.value, active: p ? f.active.checked : true } }).then(function () { m.close(); toast('Saved', 'good'); load(); }, sayNo)); });
      };
      var role = function (r, d) {
        var m = modal('<h2>' + (r ? esc(r.name) : 'Another kind of access') + '</h2><form><label class="field"><span>Name</span><input type="text" name="name" maxlength="40" required minlength="2" value="' + esc(r ? r.name : '') + '" placeholder="e.g. Counter"></label><table class="tl-cols"><tbody>' + d.sheets.map(function (s, i) {
          return '<tr><td>' + esc(s) + '</td><td><select data-s="' + i + '" aria-label="' + esc(s) + '">' + LV.map(function (l, k) { return '<option value="' + k + '"' + ((r ? r.sheets[s] || 0 : 1) === k ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select></td></tr>'; }).join('') + '</tbody></table><div data-warn aria-live="polite"></div>' +
          '<div class="foot">' + (r ? '<button type="button" class="btn danger left" data-drop>Delete</button>' : '') + '<button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>', { wide: true }), f = m.el.querySelector('form'), sheets = function () { var o = {}; f.querySelectorAll('[data-s]').forEach(function (x) { o[d.sheets[+x.getAttribute('data-s')]] = +x.value; }); return o; };
        /* What stops working for them: found by calculating the workbook without those sheets, and by reading the macros. */
        var warn = function () {
          var o = sheets(), closed = d.sheets.filter(function (s) { return !o[s]; }), look = d.sheets.filter(function (s) { return o[s] === 1; }), out = [];
          if (closed.length && closed.length < d.sheets.length) {
            out = SE.withoutSheets(BP, wb.state, closed).map(function (x) { return x.kind === 'list' ? 'The choices for ' + x.place + ' come from a closed sheet, so they can type anything there.' : x.place + ' needs a closed sheet, so they see (no access) there.'; });
          }
          allActions().forEach(function (a) { var uses = SE.vba && SE.vba.sheetsUsed ? SE.vba.sheetsUsed(BP.vba, a.macro, BP) : []; var no = uses.filter(function (s) { return closed.indexOf(s) >= 0; }), only = uses.filter(function (s) { return look.indexOf(s) >= 0; }); if (o[a.sheet] !== 0 && no.length) out.push('The macro ' + a.label + ' uses ' + no.join(' and ') + ', so it won\'t run for them.'); else if (only.length && o[a.sheet] > 1) out.push('The macro ' + a.label + ' uses ' + only.join(' and ') + ', which they may only look at. If it writes there, nothing of it is saved.'); });
          m.el.querySelector('[data-warn]').innerHTML = out.length ? '<div class="tl-warn"><b>What this means for the rest of the workbook</b><ul>' + out.slice(0, 12).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + (out.length > 12 ? '<li>and ' + (out.length - 12) + ' more places</li>' : '') + '</ul></div>' : '';
        };
        f.addEventListener('change', warn); if (r) warn();
        f.addEventListener('submit', function (e) { e.preventDefault(); busy(f.querySelector('.primary'), store.api('api/people', { do: 'role', role: { id: r && r.id, name: f.name.value, sheets: sheets() } }).then(function () { m.close(); toast('Saved', 'good'); load(); }, sayNo)); });
        var dr = m.el.querySelector('[data-drop]'); if (dr) dr.addEventListener('click', function () { busy(dr, store.api('api/people', { do: 'drop', id: r.id }).then(function () { m.close(); load(); }, sayNo)); });
      };
      view.innerHTML = pageHead('users', 'People and access', lead);
      load();
    },

    /* ---- approvals */
    waiting: function (view) {
      var load = view.ssRefresh = function () {
        store.api('api/waiting').then(function (d) {
          if (current !== 'waiting') return;
          var open = d.items.filter(function (x) { return x.status === 'waiting'; }), done = d.items.filter(function (x) { return x.status !== 'waiting'; }).slice(0, 30), word = { yes: 'Approved', no: 'Not approved', back: 'Taken back' };
          var body = function (x) { return '<div><b>' + esc(x.mine ? 'You' : x.who) + '</b><span>' + esc(logWhen(x.at)) + (x.label ? ' · ' + esc(x.label) : '') + '</span><ul>' + x.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + (x.more ? '<li>and ' + x.more + ' more</li>' : '') + '</ul></div>'; };
          view.innerHTML = pageHead('check', 'Waiting for approval', 'Nothing here counts yet. Once approved, it is saved under the name of whoever asked.', '', false) +
            (open.length ? open.map(function (x) { return '<div class="line tl-wait">' + body(x) + '<div class="actions">' + (x.may ? '<button class="btn" data-no="' + x.id + '">Don\'t approve</button><button class="btn primary" data-yes="' + x.id + '">Approve</button>' : '<button class="btn sm" data-take="' + x.id + '">Take it back</button>') + '</div></div>'; }).join('') : '<p class="muted">Nothing is waiting.</p>') +
            (done.length ? '<h2 class="tl-h">Decided</h2>' + done.map(function (x) { return '<div class="line tl-wait">' + body(x) + '<span class="muted">' + word[x.status] + (x.status === 'back' ? '' : ' by ' + esc(x.by)) + (x.note ? ': ' + esc(x.note) : '') + '</span></div>'; }).join('') : '');
        }, function () {});
      };
      view.onclick = function (e) {
        if (current !== 'waiting') return;
        var y = e.target.closest('[data-yes]'), n = e.target.closest('[data-no]'), t = e.target.closest('[data-take]');
        var send = function (id, body, b) {
          return busy(b, store.api('api/decide', Object.assign({ id: +id }, body)).then(function (r) {
            if (r.conflicts) {
              confirmBox('Someone changed this since it was asked: ' + r.conflicts.slice(0, 4).map(function (c) { return c.kind === 'gone' ? 'the row was deleted' : opPlace(c).label + ' is now ' + opShow(c, c.now); }).join(', ') + '. Approve it all the same?', 'Approve anyway').then(function (ok) { if (ok) send(id, { yes: true, force: true }, b); });
              return;
            }
            store.rev = r.rev; remote(r.state); waitN = Math.max(0, waitN - 1); renderNav(); load();
          }, sayNo));
        };
        if (y) send(y.getAttribute('data-yes'), { yes: true }, y);
        if (t) send(t.getAttribute('data-take'), { yes: false }, t);
        if (n) {
          var m = modal('<h2>Not approved</h2><form><label class="field"><span>Why? (they see this)</span><input type="text" name="note" maxlength="300"></label><div class="foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Don\'t approve</button></div></form>');
          m.el.querySelector('form').addEventListener('submit', function (ev) { ev.preventDefault(); m.close(); send(n.getAttribute('data-no'), { yes: false, note: m.el.querySelector('[name=note]').value }, n); });
        }
      };
      load();
    }
  };

  /* What came from Excel, with a choice for everything somebody else changed too. done(keep, button): keep = {number: 'app' | 'excel'} */
  function offer(el, d, label, done) {
    var n = d.adds + d.changes + d.deletes, picks = d.conflicts.filter(function (c) { return c.kind !== 'gone'; });
    el.innerHTML = '<p><b>' + (n ? [d.adds ? plural(d.adds, 'new row') : '', d.changes ? plural(d.changes, 'changed value') : '', d.deletes ? plural(d.deletes, 'deleted row') : ''].filter(Boolean).join(', ') : 'Nothing was changed in this file') + '</b></p>' +
      (d.lines.length ? '<details class="small"' + (d.lines.length <= 6 ? ' open' : '') + '><summary>Each change</summary><ul>' + d.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + (d.more ? '<li>and ' + d.more + ' more</li>' : '') + '</ul></details>' : '') +
      d.notes.map(function (x) { return '<p class="note">' + icon('info') + esc(x) + '</p>'; }).join('') +
      (d.guards.length ? '<div class="mine-list"><b>Left out by the input guards</b>' + d.guards.filter(function (g) { return g.mode === 'stop'; }).map(function (g) { return '<div>' + esc(g.col) + ' ' + esc(g.value) + ' <span class="muted">' + esc(g.row) + '</span>: ' + esc(g.message) + '</div>'; }).join('') + d.guards.filter(function (g) { return g.mode === 'warn'; }).map(function (g) { return '<div>Comes in, but look at it: ' + esc(g.col) + ' ' + esc(g.value) + ' <span class="muted">' + esc(g.row) + '</span>. ' + esc(g.message) + '</div>'; }).join('') + '</div>' : '') +
      d.conflicts.filter(function (c) { return c.kind === 'gone'; }).map(function (c) { return '<p class="note">' + icon('info') + esc((c.who || 'Someone') + ' deleted the row ' + (c.row || '') + ' in the meantime, so the change to it is left out. The row can be brought back from Backups.') + '</p>'; }).join('') +
      picks.map(function (c) { return '<fieldset class="clash"><legend>' + esc((c.row || rowName(c.tb, c.id) || c.tb || c.s) + ': ' + (c.kind === 'edited' ? 'delete the row?' : opPlace(c).label)) + '</legend><label><input type="radio" name="x' + c.i + '" value="app"><span><small>' + esc((c.who || 'Someone') + ' in the app' + (c.at ? ', ' + logWhen(c.at) : '')) + '</small><b>' + esc(c.kind === 'edited' ? 'Keep it: ' + opPlace(c).label + ' is now ' + c.say[1] : c.say[1]) + '</b></span></label><label><input type="radio" name="x' + c.i + '" value="excel"><span><small>In Excel</small><b>' + esc(c.say[0]) + '</b></span></label></fieldset>'; }).join('') +
      (picks.length > 1 ? '<p class="actions"><button class="btn sm" data-allx="app">All from the app</button><button class="btn sm" data-allx="excel">All from Excel</button></p>' : '') + (n ? '<p><button class="btn primary" data-bringit>' + esc(label) + '</button></p>' : label ? '<p><button class="btn" data-bringit>Fine</button></p>' : '');
    var go = el.querySelector('[data-bringit]'), check = function () { if (go) go.disabled = picks.some(function (c) { return !el.querySelector('[name=x' + c.i + ']:checked'); }); };
    el.addEventListener('change', check); check();
    el.addEventListener('click', function (e) {
      var a = e.target.closest('[data-allx]'); if (a) { el.querySelectorAll('[value=' + a.getAttribute('data-allx') + ']').forEach(function (x) { x.checked = true; }); check(); return; }
      if (go && e.target.closest('[data-bringit]')) { var keep = {}; d.conflicts.forEach(function (c) { var x = el.querySelector('[name=x' + c.i + ']:checked'); keep[c.i] = c.kind === 'gone' ? 'excel' : x.value; }); done(keep, go); }
    });
  }
  function bringBack(d, name) {
    var m = modal('<h2>' + esc(name) + '</h2>' + (d.again ? '<p class="note">' + icon('info') + 'Someone changed something in the meantime. Please look once more.</p>' : '') + '<div data-o></div>', { wide: true });
    offer(m.el.querySelector('[data-o]'), d, 'Bring the changes in', function (keep, btn) {
      if (!(d.adds + d.changes + d.deletes)) { m.close(); return; }
      busy(btn, store.api('api/excel', { do: 'take', key: d.key, keep: keep }).then(function (r) {
        m.close();
        if (r.again) { bringBack(r, name); return; }
        store.rev = r.rev; remote(r.state);
        toast(r.pending ? 'Sent for approval.' : plural(r.taken, 'change') + ' brought in' + (r.left ? ', ' + r.left + ' left out' : '') + '.', 'good');
      }, sayNo));
    });
  }

  /* ------------------------------------------------------------------------------------ the phone form */
  /* One list, one big form. What is typed stays on the phone until it is added, and an added row until the server has it. */
  function addPage(view, sc) {
    var t = wb.tableByName(sc.table), f = CONF.forms[t.name] || {}, all = colSpecs(sc, t), dkey = 'draft.' + sc.id;
    if (ro(t.sheet)) { view.innerHTML = pageHead(sc.icon, pageName(current), 'You can look at this list, but not add to it.', '', sc.id); return; }
    var cols = all.filter(function (c) { return c.type !== 'formula' && !c.hidden && (!f.cols || !f.cols.length || f.cols.indexOf(c.name) >= 0 || c.required); }), keepNames = f.keep || [], auto = {}, mine = ui['add.' + sc.id] = ui['add.' + sc.id] || [];
    var draft = store_get(dkey, null) || {};
    view.innerHTML = '<div class="tl-add"><a class="tl-back" href="#' + encodeURIComponent(sc.id) + '">' + icon('up') + esc(sc.label) + '</a><h1>' + esc(pageName(current)) + '</h1><div class="tl-added" aria-live="polite"></div><form novalidate></form></div>';
    var form = view.querySelector('form'), list = view.querySelector('.tl-added');
    var fill = function (start) {
      form.innerHTML = cols.map(function (c) {
        var v = nextId(t, c), dv = colValidation(t, c.j); auto[c.j] = v;
        c.required = !!(c.required || (dv && !dv.rule.allowBlank && dv.rule.type !== 'any'));
        var hint = c.hint || (dv && dv.rule.prompt) || (dv && dv.rule.type !== 'list' && dv.rule.type !== 'custom' ? SE.describeRule(dv.rule) : '');
        return '<label class="field" data-f="' + c.j + '"><span>' + esc(c.label || c.name) + (c.required ? '<em>*</em>' : '') + '</span>' + editorFor(c, v, optionsFor(t, c.j, c, null), fmtFor(c, null)) + (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '<div class="err" hidden></div></label>';
      }).join('') + '<button class="btn primary tl-big">' + icon('plus') + 'Add</button>';
      Object.keys(start).forEach(function (n) { var c = cols.filter(function (x) { return x.name === n; })[0], el = c && form.querySelector('[name="c' + c.j + '"]'); if (!el) return; if (el.type === 'checkbox') el.checked = start[n] === true; else { el.value = start[n]; if (el.value !== start[n]) el.value = ''; } });
    };
    var typed = function (only) { var o = {}; cols.forEach(function (c) { var el = form.querySelector('[name="c' + c.j + '"]'); if (!el || (only && only.indexOf(c.name) < 0)) return; var v = el.type === 'checkbox' ? el.checked : el.value; if (v !== '' && v !== false && !(auto[c.j] != null && String(auto[c.j]) === v)) o[c.name] = v; }); return o; };
    var paint = view.ssRefresh = function () {
      var q = (store.queue || []).reduce(function (n, b) { return n + b.ops.filter(function (o) { return o.t === 'radd' && o.tb === t.name; }).length; }, 0);
      list.innerHTML = (q ? '<p class="note">' + icon('wifi') + plural(q, 'row') + (q === 1 ? ' is' : ' are') + ' waiting on this phone. ' + (q === 1 ? 'It goes' : 'They go') + ' to the server once it can be reached. You can go on adding.</p>' : '') +
        mine.slice(-3).reverse().map(function (x) { return '<div class="line"><div><b>' + esc(x.name) + '</b><span>' + x.say + '</span></div></div>'; }).join('');
    };
    fill(draft); paint();
    form.addEventListener('input', function () { store_set(dkey, typed()); });
    form.addEventListener('change', function () { store_set(dkey, typed()); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('.tl-big'); if (btn.disabled) return;
      form.querySelectorAll('.field.bad').forEach(function (x) { x.classList.remove('bad'); x.querySelector('.err').hidden = true; });
      var snap = clone(wb.state), ops = [wb.addRow(t, t.columns.map(function () { return null; }))], id = ops[0].id, rr = t._d1 + wb.rows(t).length - 1, bad = [], odd = [], any = false;
      cols.forEach(function (c) { var v = readEditor(form, c); if (v == null || v === false) return; if (auto[c.j] !== v) any = true; var made = wb.setCell(t.sheet, rr, t._c1 + c.j, v); if (auto[c.j] != null && auto[c.j] === v) made.forEach(function (o) { o.seq = true; }); ops = ops.concat(made); });
      all.forEach(function (c) { if (cols.indexOf(c) >= 0) return; var v = nextId(t, c); if (v != null) wb.setCell(t.sheet, rr, t._c1 + c.j, v).forEach(function (o) { o.seq = true; ops.push(o); }); });  // a number column that isn't asked for still counts on
      cols.forEach(function (c) { var v = wb.value(t.sheet, rr, t._c1 + c.j), res = wb.check(t.sheet, rr, t._c1 + c.j, v); if (!res.ok) (res.warn ? odd : bad).push([c.j, res.message, c]); else if (c.required && (v == null || v === '')) bad.push([c.j, 'Please fill this in.', c]); });
      SE.guardCheck(wb, guardsOn(), ops).forEach(function (g) { (g.mode === 'warn' ? odd : bad).push([g.ci, g.message, { name: g.col }]); });
      var undo = function () { wb.state = snap; wb.index(); };
      if (!any) { undo(); toast('Fill something in first.'); return; }
      if (bad.length) {
        undo();
        bad.forEach(function (b) { var el = form.querySelector('[data-f="' + b[0] + '"]'); if (!el) { toast(b[2].name + ': ' + b[1], 'bad'); return; } el.classList.add('bad'); var er = el.querySelector('.err'); er.textContent = b[1]; er.hidden = false; });
        var first = form.querySelector('.field.bad input, .field.bad select, .field.bad textarea'); if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
        return;
      }
      var save = function () {
        var x = { name: rowName(t.name, id) || 'A row', say: 'Sending…' }, keep = typed(keepNames); mine.push(x);
        var sent = store.send(ops, { sure: odd.length > 0 });
        store_set(dkey, keep); fill(keep); paint(); window.scrollTo(0, 0);
        sent.then(function (r) {
          r = r || {};
          x.say = r.offline ? 'Waiting on this phone' : r.pending ? 'Sent for approval' : r.conflict ? 'Not added' : 'Added';
          if (r.offline || r.conflict) { paint(); return; }
          var i = wb.rows(t).findIndex(function (y) { return y.id === id; }); if (i < 0) { paint(); return; }
          return fireChange(t.sheet, cols.map(function (c) { return { r: t._d1 + i, c: t._c1 + c.j }; })).then(paint);
        });
      };
      if (odd.length) { undo(); var after = ops; confirmBox(odd.map(function (o) { return (o[2].label || o[2].name) + ': ' + o[1]; }).join('\n'), 'Add it anyway').then(function (y) { if (!y) return; wb.apply(clone(after)); save(); }); return; }
      save();
    });
  }

  /* ------------------------------------------------------------------------------------ menus */
  function exportMenu() {
    var tables = SCREENS.filter(function (s) { return s.kind === 'table'; });
    var m = modal('<h2>Export</h2><p class="muted">Download the data as it is right now.</p><div class="kpis" style="grid-template-columns:1fr">' +
      (MODE === 'server' ? '<a class="btn primary" href="api/export.xlsx" download>' + icon('down') + 'Excel workbook (.xlsx)</a>' : '') +
      tables.map(function (s) { return '<button class="btn" data-csv="' + esc(s.id) + '">' + icon('table') + esc(s.label) + ' (.csv)</button>'; }).join('') +
      (MODE !== 'server' ? '<button class="btn" data-json>' + icon('copy') + 'Everything (.json backup)</button>' : '') +
      (MODE !== 'server' ? '<button class="btn danger" data-reset>' + icon('trash') + 'Start over with the original data</button>' : '') + '</div>');
    m.el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-csv]');
      if (b) { var sc = SCREENS.filter(function (s) { return s.id === b.getAttribute('data-csv'); })[0]; download(sc.label + '.csv', csvOf(sc), 'text/csv'); }
      if (e.target.closest('[data-json]')) download(APP.title + ' backup.json', JSON.stringify(wb.state), 'application/json');
      if (e.target.closest('[data-reset]')) confirmBox('Throw away every change and go back to the data from the workbook?', 'Start over', true).then(function (y) {
        if (!y) return;
        store.reset().then(function (st) { wb.state = st; wb.index(); m.close(); route(); toast('Back to the original data'); });
      });
    });
  }
  function csvOf(sc) {
    var t = wb.tableByName(sc.table), cols = colSpecs(sc, t);
    var q = function (s) { s = String(s == null ? '' : s); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var lines = [cols.map(function (c) { return q(c.label || c.name); }).join(',')];
    wb.rows(t).forEach(function (row, i) {
      lines.push(cols.map(function (c) {
        var v = wb.value(t.sheet, t._d1 + i, t._c1 + c.j);
        if (typeof v === 'number' && /date|time/.test(c.type)) return q(SE.serialToIso(v, c.type !== 'date'));
        return q(SE.isErr(v) ? v.code : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v);
      }).join(','));
    });
    return '﻿' + lines.join('\r\n');
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name.replace(/[\\/:*?"<>|]/g, '-');
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function macrosMenu() {
    var acts = allActions();
    var m = modal('<h2>Macros</h2><p class="muted">The workbook\'s macros, running right here.</p><div class="kpis" style="grid-template-columns:1fr">' + acts.map(function (a) {
      var note = noteOf(a.macro);
      return '<div class="tl-macro"><button class="btn macro" data-macro="' + esc(a.macro) + '" data-label="' + esc(a.label) + '">' + icon('bolt') + esc(a.label) + '</button>' + (note ? '<p class="small">' + esc(note).replace(/\n/g, '<br>') + '</p>' : '') + '</div>';
    }).join('') + '</div>');
    m.el.addEventListener('click', function (e) { if (e.target.closest('[data-macro]')) m.close(); });
  }
  function moreMenu() {
    var m = modal('<h2>' + esc(APP.title) + '</h2><nav class="nav">' + navItems(current) + '</nav><div class="side-foot" style="border:0;margin-top:14px">' + foot() + '</div>');
    m.el.addEventListener('click', function (e) { if (e.target.closest('a,button.linkbtn,[data-macro],[data-here]')) setTimeout(m.close, 0); });
  }
  function askName(force) {
    if (MODE !== 'server') return Promise.resolve();
    if (ME.on) {
      if (force) {
        var me = modal('<h2>' + esc(ME.name) + '</h2><p class="muted">' + esc(ME.role) + '</p><div class="foot"><button class="btn" data-out>Sign out</button><button class="btn primary" data-close>Close</button></div>');
        me.el.querySelector('[data-out]').addEventListener('click', function (e) { busy(e.currentTarget, store.flush().then(function () { return store.api('api/logout', {}); }).then(function () { location.reload(); }, sayNo)); });
      }
      return Promise.resolve();
    }
    if (store_get('who', '') && !force) return Promise.resolve();
    return new Promise(function (resolve) {
      var m = modal('<h2>What\'s your name?</h2><p class="muted">It shows next to your changes in the Activity list, so others know who did what.</p><form><label class="field"><input type="text" name="n" maxlength="40" value="' + esc(store_get('who', '')) + '" autofocus placeholder="e.g. Sam"></label>' +
        '<div class="foot"><button type="button" class="btn ghost" data-close>Skip</button><button class="btn primary">Save</button></div></form>', { onclose: function () { resolve(); } });
      m.el.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); store_set('who', m.el.querySelector('[name=n]').value.trim()); host.user = store_get('who', ''); m.close(); updateFoot(); });
    });
  }
  function about() {
    var info = MODE === 'server' ? store.api('api/info') : Promise.resolve(null);
    info.then(function (d) {
      modal('<h2>' + esc(APP.title) + '</h2><p>Made with Sheetsmith from <b>' + esc((BP.file && BP.file.name) || 'a workbook') + '</b>' + (META.built ? ' on ' + esc(new Date(META.built).toLocaleDateString()) : '') + '.</p>' +
        (d && d.urls && d.urls.length ? '<p class="muted">Open it on any phone or computer on the same network:</p>' + d.urls.map(function (u) { return '<p><a class="btn" href="' + esc(u) + '">' + icon('wifi') + esc(u) + '</a></p>'; }).join('') : '') +
        '<p class="muted small">Data: ' + (MODE === 'server' ? 'kept on the computer running server.py (data/app.db), with a copy every day (see Backups).' : MODE === 'local' ? 'saved in this browser only.' : 'this is a preview: nothing is saved.') + '</p>' +
        '<div class="foot"><button class="btn primary" data-close>Close</button></div>');
    });
  }

  /* ------------------------------------------------------------------------------------ events */
  function wire() {
    document.addEventListener('click', function (e) {
      var el = e.target;
      var mac = el.closest('[data-macro]');
      if (mac) { e.preventDefault(); runMacro(mac.getAttribute('data-macro'), mac.getAttribute('data-label'), mac); return; }
      if (el.closest('[data-new]') && current && current.kind === 'table') { if (matchMedia('(max-width: 720px)').matches && MODE !== 'preview') go('add/' + current.id); else openRecord(current, null); return; }
      if (el.closest('[data-paste]') && current && current.kind === 'table') { pasteRows(current); return; }
      var row = el.closest('[data-row]');
      if (row && current && current.kind === 'table' && !el.closest('.modal')) { openRecord(current, row.getAttribute('data-row')); return; }
      var srt = el.closest('[data-sort]');
      if (srt && current) { var st = ui[current.id]; st.tail = false; var j = +srt.getAttribute('data-sort'); st.sort = st.sort && st.sort.j === j ? (st.sort.dir > 0 ? { j: j, dir: -1 } : null) : { j: j, dir: 1 }; renderScreen(); return; }
      var chip = el.closest('[data-status]');
      if (chip && current) { ui[current.id].status = chip.getAttribute('data-status'); renderScreen(); return; }
      if (el.closest('[data-export]')) { exportMenu(); return; }
      if (el.closest('[data-macros]')) { macrosMenu(); return; }
      if (el.closest('[data-moremenu]')) { moreMenu(); return; }
      if (el.closest('[data-who]')) { askName(true); return; }
      if (el.closest('[data-here]')) { hereMenu(); return; }
      var und = el.closest('[data-undelete]'); if (und) { undelete(und); return; }
      var un = el.closest('[data-undo]'); if (un) { undoStep(un); return; }
      var ste = el.closest('[data-steps]'); if (ste) { stepsOf(ste); return; }
      if (el.closest('[data-cellhist]') && current && current.kind === 'grid') { cellHistory(current); return; }
      var look = el.closest('[data-look]'); if (look) { copyDialog(look.getAttribute('data-look'), look.closest('.line').querySelector('b').textContent); return; }
      var mk = el.closest('[data-makecopy]');
      if (mk) { busy(mk, store.flush().then(function () { return store.api('api/backups/make', {}); }).then(function () { toast('Copy made', 'good'); renderScreen(); }, function (e) { toast(e.status ? e.message : 'The server can\'t be reached right now.', 'bad'); })); return; }
      if (el.closest('[data-about]')) { about(); return; }
      if (el.closest('[data-theme]')) {
        var t = document.documentElement.getAttribute('data-theme'), dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark'); store_set('theme', dark ? 'light' : 'dark'); return;
      }
      var part = el.closest('.morerows [data-part]');
      if (part && current) { var pu = ui[current.id], pk = part.getAttribute('data-part'); if (pk === 'more') pu.max += 500; else { pu.tail = pk === 'last'; pu.max = PART; window.scrollTo(0, 0); } renderScreen(); return; }
      if (el.closest('[data-morerows]') && current) { ui[current.id].rows += 300; renderScreen(); return; }
      var td = el.closest('table.sheet td[data-r]');
      if (td && current && current.kind === 'grid' && !td.querySelector('input')) gridSelect(root.querySelector('[data-view]'), current, +td.getAttribute('data-r'), +td.getAttribute('data-c'));
    });
    document.addEventListener('dblclick', function (e) { var td = e.target.closest('table.sheet td[data-r]'); if (td && current && current.kind === 'grid') gridEdit(root.querySelector('[data-view]'), current); });
    document.addEventListener('input', function (e) {
      if (e.target.matches('[data-q]') && current) {
        ui[current.id].q = e.target.value;
        var pos = e.target.selectionStart;
        renderScreen();
        var q = root.querySelector('[data-q]'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (x) {} }
      }
    });
    document.addEventListener('keydown', function (e) {
      if (document.querySelector('.modal-wrap')) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === '/' && root.querySelector('[data-q]')) { e.preventDefault(); root.querySelector('[data-q]').focus(); return; }
      if (current && current.kind === 'table' && e.key === 'n' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openRecord(current, null); return; }
      if (current && current.kind === 'grid') {
        var st = ui[current.id], sel = st.sel || { r: 1, c: 1 }, view = root.querySelector('[data-view]');
        var mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, e.shiftKey ? -1 : 1] }[e.key];
        if (mv) { e.preventDefault(); gridSelect(view, current, sel.r + mv[0], sel.c + mv[1]); return; }
        if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); gridEdit(view, current); return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); var c0 = wb.cellAt(current.sheet, sel.r, sel.c); if (c0 && !c0.virtual && !ro(current.sheet)) { store.send(setTarget(targetOf(current.sheet, sel.r, sel.c), null)); renderScreen(); } return; }
        if ((e.key || '').length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); gridEdit(view, current, e.key); }
      }
    });
    window.addEventListener('hashchange', route);
  }

  /* ------------------------------------------------------------------------------------ start */
  function pinScreen(err) {
    root.innerHTML = '<div class="card pinbox"><div class="brand" style="justify-content:center">' + mark() + '</div><h2>' + esc(APP.title) + '</h2><p class="muted">This app is protected with a PIN.</p>' +
      '<form data-pin><input type="password" inputmode="numeric" name="pin" autofocus autocomplete="current-password" aria-label="PIN">' + (err ? '<p class="small" style="color:var(--bad)">' + esc(err) + '</p>' : '') +
      '<button class="btn primary" style="width:100%">Open</button></form></div>';
    root.querySelector('[data-pin]').addEventListener('submit', function (e) {
      e.preventDefault();
      fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: root.querySelector('[name=pin]').value }), credentials: 'same-origin' })
        .then(function (r) { if (r.ok) location.reload(); else pinScreen(r.status === 429 ? 'Too many wrong PINs from this device. Wait 5 minutes and try again.' : 'That PIN isn\'t right.'); }, function () { pinScreen('Can\'t reach the server.'); });
    });
  }
  /* With People and access on: name and code, once per device. */
  function personScreen(err) {
    root.innerHTML = '<div class="card pinbox"><div class="brand" style="justify-content:center">' + mark() + '</div><h2>' + esc(APP.title) + '</h2>' +
      '<form data-pin class="tl-sign"><label class="field"><span>Your name</span><input type="text" name="name" autocomplete="username" value="' + esc(store_get('who', '')) + '" autofocus></label><label class="field"><span>Your code</span><input type="password" name="code" autocomplete="current-password"></label>' +
      (err ? '<p class="small warn-text" role="alert">' + esc(err) + '</p>' : '') + '<button class="btn primary" style="width:100%">Sign in</button><p class="small muted">No code yet, or lost it? Ask the owner of this app.</p></form></div>';
    var f = root.querySelector('[data-pin]');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = f.querySelector('[name=name]').value.trim();
      busy(f.querySelector('.btn'), fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, code: f.querySelector('[name=code]').value }), credentials: 'same-origin' }).then(function (r) {
        if (r.ok) { store_set('who', name); location.reload(); return; }
        return r.json().then(function (d) { store_set('who', name); personScreen(d.error); });
      }, function () { personScreen('Can\'t reach the server.'); }));
    });
  }
  function boot(state) {
    wb = new SE.WB(BP, state);
    machine = SE.vba && BP.vba && BP.vba.length && APP.macros !== false ? new SE.vba.Machine(BP.vba, wb, host) : null;
    if (machine) wb.udf = machine.udf;
    host.user = myName() || (MODE === 'server' ? '' : 'Me');
    frame();
    wire();
    route();
    if (store instanceof ServerStore) {
      store.onRemote = remote;
      if (store.queue.length) { store.queue.forEach(function (b) { wb.apply(clone(b.ops)); }); renderScreen(); }
    }
    if (store.start) store.start();
    if (machine) fire('Workbook_Open', null);
    askName(false);
    if (window.parent !== window) window.parent.postMessage({ ss: 'ready' }, '*');
  }
  function start() {
    if (DATA.gate) { if (DATA.gate === 'person') personScreen(); else pinScreen(); return; }
    store.load().then(function (r) { if (r.needPin) pinScreen(); else boot(r.state); }, function (e) {
      if (e.pin) { pinScreen(); return; }
      root.innerHTML = '<div class="card pinbox"><h2>Can\'t reach the app\'s server</h2><p class="muted">Is <b>server.py</b> still running on the computer that shares this app? Then reload this page.</p><button class="btn primary" onclick="location.reload()">Reload</button></div>';
    });
  }
  function init() {
    var color = /^#[0-9a-f]{6}$/i.test(APP.color || '') ? APP.color : '#1d7a4f';
    document.documentElement.style.setProperty('--brand', color);
    document.documentElement.style.setProperty('--brand-ink', luminance(color) > 0.62 ? '#14211b' : '#ffffff');
    var th = store_get('theme', null); if (th) document.documentElement.setAttribute('data-theme', th);
    if (window.SS_THEME) document.documentElement.setAttribute('data-theme', window.SS_THEME);
    var meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', color);
    root = document.getElementById('app');
    store = MODE === 'server' ? new ServerStore() : MODE === 'local' ? new LocalStore() : new MemoryStore();
    status = MODE === 'preview' ? 'preview' : MODE === 'local' ? 'local' : 'server';
    start();
  }
  window.SS_APP = { get wb() { return wb; }, get machine() { return machine; }, go: go, run: function (n) { return runMacro(n); }, mode: MODE, get store() { return store; }, get here() { return here; }, openRecord: function (id, rowId) { openRecord(SCREENS.filter(function (s) { return s.id === id; })[0], rowId); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
