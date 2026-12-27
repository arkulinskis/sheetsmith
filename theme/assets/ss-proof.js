/* ss-proof.js: does the app calculate what Excel calculated, and how healthy is the workbook? (part of window.SS)
     SS.proof(bp)               every formula cell: the value stored in the file next to ours, and why they differ
     SS.proofPlaces(bp, st)     cells a person can put test values in
     SS.proofTry(bp, inputs)    the same workbook with other inputs: which results change ([{s, a, v}])
     SS.proofReturned(bp, bp2, inputs)   a test workbook that came back from Excel, against ours
     SS.healthView(bp, st)      what is broken today, links, what stays behind, risks, and how much work it is
   Nothing here runs Excel. "Stored" is what the program that saved the file wrote next to each formula. */
(function () {
  'use strict';
  var SS = window.SS;
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function isNum(v) { return typeof v === 'number'; }

  /* A calculator for the workbook as it was read, that takes the addresses of the file (tables lose their empty rows in
     the app, so a row can sit higher there). */
  function Calc(bp) {
    var wb = this.wb = new SE.WB(bp), self = this;
    this.bp = bp;
    if ((bp.vba || []).length) {
      try { wb.udf = new SE.vba.Machine(bp.vba, wb, { msgbox: function () { return 1; }, inputbox: function () { return ''; }, toast: function () {}, activate: function () {}, status: function () {} }).udf; }
      catch (e) { this.vbaProblem = String(e && e.message || e); }
    }
    this.tables = (bp.tables || []).map(function (t) {
      var ar = SE.parseArea(t.ref), cells = (bp.sheets.filter(function (s) { return s.name === t.sheet; })[0] || { cells: {} }).cells;
      if (!ar || !wb.tables[t.name]) return null;
      var first = ar.r1 + (t.header ? 1 : 0), last = ar.r2 - (t.totals ? 1 : 0), calc = t.columns.some(function (c) { return c.calc; }), at = {}, k = 0, n = wb.state.tables[t.name].rows.length;
      for (var r = first; r <= last; r++) {
        var any = calc || t.columns.some(function (c, j) { var x = cells[SE.addr(r, ar.c1 + j)]; return x && (x.v != null || x.f); });
        if (any) { if (k < n) at[r] = k; k++; }
      }
      return { t: t, name: t.name, sheet: t.sheet, r1: ar.r1, r2: ar.r2, c1: ar.c1, c2: ar.c2, first: first, last: last, at: at };
    }).filter(Boolean);
    this.find = function (s, r, c) { return self.tables.filter(function (x) { return x.sheet === s && r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2; })[0] || null; };
  }
  /* file address -> {r, c} in the app, with what is there; null when that row isn't in the app */
  Calc.prototype.place = function (s, a) {
    var p = SE.parseA1(a), x = this.find(s, p.r, p.c);
    if (!x) return { r: p.r, c: p.c, cells: this.wb.state.sheets[s].cells, a: a };
    var t = this.wb.tables[x.name], j = p.c - x.c1;
    if (p.r < x.first) return { r: t._hdr, c: p.c, tb: x.name, j: j, head: true };
    if (p.r > x.last) return { r: t._d1 + this.wb.state.tables[x.name].rows.length, c: p.c, tb: x.name, j: j, total: true };
    if (!(p.r in x.at)) return null;
    return { r: t._d1 + x.at[p.r], c: p.c, tb: x.name, j: j, row: this.wb.state.tables[x.name].rows[x.at[p.r]] };
  };
  Calc.prototype.value = function (s, a) { var p = this.place(s, a); return p ? this.wb.value(s, p.r, p.c) : undefined; };
  Calc.prototype.formula = function (s, a) { var p = this.place(s, a), x = p && this.wb.cellAt(s, p.r, p.c); return x && x.f || ''; };
  Calc.prototype.put = function (s, a, cell) {
    var p = this.place(s, a);
    if (!p || p.head || p.total) return false;
    if (p.row) p.row.c[p.j] = cell; else if (cell) p.cells[p.a] = cell; else delete p.cells[p.a];
    this.wb.invalidate();
    return true;
  };

  /* Every cell whose result the file stores: formulas, and cells of a calculated column that hold a typed value. */
  function formulaCells(bp) {
    var out = [], calcs = {};
    (bp.tables || []).forEach(function (t) {
      var ar = SE.parseArea(t.ref); if (!ar) return;
      t.columns.forEach(function (c, j) { if (c.calc) for (var r = ar.r1 + (t.header ? 1 : 0); r <= ar.r2 - (t.totals ? 1 : 0); r++) calcs[t.sheet + '!' + SE.addr(r, ar.c1 + j)] = c; });
    });
    bp.sheets.forEach(function (s) {
      Object.keys(s.cells || {}).forEach(function (a) {
        var x = s.cells[a], col = calcs[s.name + '!' + a];
        if (!x.f && !(col && x.v != null)) return;
        out.push({ s: s.name, a: a, f: x.f || '', typed: !x.f, col: col, has: x.v !== undefined || !!x.e, v: x.v === undefined ? '' : x.t === 'e' ? SE.errOf(x.v) : x.v, z: x.s != null && (bp.styles || [])[x.s] ? bp.styles[x.s].z : null });
      });
    });
    return out;
  }
  function plain(v) { return v == null ? '' : SE.isErr(v) ? v.code : v; }
  /* How two results compare: 'same' (identical), 'digits' (the same to Excel's 15 digits), or 'diff'. */
  function compare(stored, ours) {
    var a = plain(stored), b = plain(ours);
    if (a === b) return 'same';
    if (isNum(a) && isNum(b)) return (+a.toPrecision(15) === +b.toPrecision(15) || Math.abs(a - b) <= 1e-15 * Math.max(Math.abs(a), Math.abs(b)) * 4) ? 'digits' : 'diff';
    return 'diff';
  }
  function exact(v) { v = plain(v); return v === '' ? '(empty)' : v === true ? 'TRUE' : v === false ? 'FALSE' : String(v); }
  /* What people see: the number as the cell shows it when that tells the two apart, else every digit. */
  function show(v, z, other) {
    if (!isNum(v) || !z || z === 'General') return exact(v);
    var one = SE.formatValue(v, z), t = typeof one === 'string' ? one : one && one.text || String(v);
    if (isNum(other)) { var two = SE.formatValue(other, z); if ((typeof two === 'string' ? two : two && two.text) === t) return String(v); }
    return t;
  }
  var CLOCKY = /\b(TODAY|NOW)\s*\(/i, DICE = /\b(RAND|RANDBETWEEN|RANDARRAY)\s*\(/i;

  function clean(f) { return String(f || '').replace(/\s+/g, '').replace(/\$/g, '').toUpperCase(); }

  var proofs = typeof WeakMap === 'function' ? new WeakMap() : null;
  SS.proof = function (bp) {
    if (proofs && proofs.has(bp)) return proofs.get(bp);
    var p = makeProof(bp);
    if (proofs) proofs.set(bp, p);
    return p;
  };
  function makeProof(bp) {
    var file = bp.file || {}, saved = file.saved && !isNaN(new Date(file.saved)) ? new Date(file.saved).getTime() : 0;
    var before = SE.clock, list = formulaCells(bp), out = { total: list.length, same: 0, digits: [], diff: [], none: 0, left: 0, sheets: [], by: file.app || '', saved: file.saved || '', manual: !!file.manual, name: file.name || '', clocky: 0 };
    var bySheet = {};
    bp.sheets.forEach(function (s) { var x = bySheet[s.name] = { name: s.name, total: 0, same: 0, digits: 0, diff: 0, none: 0 }; out.sheets.push(x); });
    try {
      SE.clock = saved || null;
      var calc = new Calc(bp), bad = [];
      list.forEach(function (x) {
        var row = bySheet[x.s]; row.total++;
        if (CLOCKY.test(x.f)) out.clocky++;
        if (!x.has) { out.none++; row.none++; return; }
        x.ours = calc.value(x.s, x.a);
        if (x.ours === undefined) { out.left++; x.how = 'gone'; bad.push(x); row.diff++; return; }
        x.how = compare(x.v, x.ours);
        if (x.how === 'same') { out.same++; row.same++; return; }
        if (x.how === 'digits') { row.digits++; out.digits.push({ place: x.s + '!' + x.a, f: x.f, stored: exact(x.v), ours: exact(x.ours) }); return; }
        row.diff++; bad.push(x);
      });
      out.has = out.none < out.total;
      if (bad.length) why(bp, calc, list, bad, saved, file);
      out.diff = bad.map(function (x) { return { place: x.s + '!' + x.a, f: x.f || (x.col && x.col.calc) || '', stored: show(x.v, x.z, x.ours), ours: x.how === 'gone' ? '(row left out)' : show(x.ours, x.z, x.v), cause: x.cause, kind: x.kind }; });
      /* those that only follow from another one go last: the roots are what to look at */
      out.diff.sort(function (a, b) { return (a.kind === 'follows') - (b.kind === 'follows'); });
      out.causes = []; var seen = {};
      out.diff.forEach(function (d) { var k = d.kind; if (!seen[k]) out.causes.push(seen[k] = { kind: k, n: 0, label: LABEL[k] || k }); seen[k].n++; });
    } finally { SE.clock = before; }
    out.nsame = out.same; out.ndigits = out.digits.length; out.ndiff = out.diff.length;
    return out;
  }
  var LABEL = { gone: 'an empty row was left out', unread: 'a formula we can\'t read', missing: 'a function we don\'t have yet', link: 'reads another workbook', random: 'random numbers', follows: 'follows from another difference', typed: 'typed over a calculated column',
    own: 'its own formula in a calculated column', clock: 'depends on the date or time', cut: 'reads a part that was cut', hand: 'the workbook calculates by hand', udf: 'uses your own VBA function', near: 'the same to 10 digits or more', open: 'cause not found yet' };

  /* The cause of each difference. The test that matters: give the formula Excel's own stored values for everything it
     reads. If it then agrees, the difference comes from somewhere else in the list. */
  function why(bp, calc, list, bad, saved, file) {
    var udfs = {}, pin = new Calc(bp), cut = (bp.warnings || []).some(function (w) { return /^Only the first/.test(w); });
    SS.analysis(bp).vba.procs.forEach(function (p) { if (p.udf) udfs[p.name.toUpperCase()] = p.name; });
    /* (a table's own copy of its totals settings, so pinning them doesn't touch the project) */
    pin.wb.bp = Object.assign({}, bp);
    list.forEach(function (x) { if (x.has) { var p = pin.place(x.s, x.a); if (p && !p.total && !p.head) { var c = SE.isErr(x.v) ? { v: x.v.code, t: 'e' } : { v: x.v }; if (p.row) p.row.c[p.j] = c; else p.cells[p.a] = c; } } });
    pin.wb.invalidate();
    var other = new Calc(bp);
    bad.forEach(function (x, i) {
      var f = x.f || (x.col && x.col.calc) || '', chk = f ? SE.checkFormula(f) : { functions: [], unknown: [] };
      var no = (chk.unknown || []).filter(function (n) { return !udfs[n]; }), mine = (chk.functions || []).filter(function (n) { return udfs[n]; }).map(function (n) { return udfs[n]; });
      var say = function (k, t) { x.kind = k; x.cause = t; };
      if (x.how === 'gone') return say('gone', 'This table row has nothing but this formula in it, so the app leaves the row out.');
      if (/\[\d+\]|\[[^\[\]]+\.xls/i.test(f)) return say('link', 'It reads another workbook' + (file.links && file.links.length ? ' (' + file.links.slice(0, 3).join(', ') + ')' : '') + '. The app can\'t follow that link.');
      if (chk.error) return say('unread', 'We can\'t read this formula: ' + chk.error);
      if (no.length) return say('missing', 'It uses ' + no.join(' and ') + ', which Sheetsmith doesn\'t have yet.');
      if (x.typed) return say('typed', 'Somebody typed this value over the column\'s formula.');
      if (DICE.test(f)) return say('random', 'It draws random numbers, so it is different every time, in Excel too.');
      if (x.col && x.col.calc && clean(x.f) !== clean(x.col.calc) && !/[A-Z]{1,3}\d/i.test(x.col.calc)) {
        return say('own', 'In the workbook this cell has its own formula. The app uses the column\'s formula for every row: ' + x.col.calc);
      }
      if (i < 1500) {
        var p = pin.place(x.s, x.a), v;
        if (p && p.total) v = pin.value(x.s, x.a);
        else { pin.put(x.s, x.a, x.col ? null : { f: x.f }); v = pin.value(x.s, x.a); pin.put(x.s, x.a, SE.isErr(x.v) ? { v: x.v.code, t: 'e' } : { v: x.v }); }
        if (compare(x.v, v) !== 'diff') return say('follows', 'The formula itself agrees. It reads a cell that is different, higher up in this list.');
      }
      if (CLOCKY.test(f)) return say('clock', 'It reads today\'s date or the time. ' + (saved ? 'We calculated for the moment the file was saved, and Excel had calculated it a little earlier.' : 'The file doesn\'t say when it was saved, so we used now.'));
      if (isNum(x.v) && isNum(x.ours) && x.v && Math.abs(x.v - x.ours) < 1e-9 * Math.abs(x.v)) {
        for (var n = 15; n > 9 && +x.v.toPrecision(n) !== +x.ours.toPrecision(n);) n--;
        return say('near', 'The first ' + n + ' digits agree. Excel and Sheetsmith round differently on the way to the result.');
      }
      if (/#NAME\?/.test(String(plain(x.v))) && mine.length) return say('udf', 'The file was saved with its macros switched off, so Excel couldn\'t run ' + mine.join(' and ') + ' and stored an error. We run it from its VBA code.');
      if (cut) return say('cut', 'The workbook is bigger than Sheetsmith reads, and this formula may need a row or column that was left out.');
      var was = SE.clock;
      SE.clock = (was || Date.now()) - 86400000 * 1.5; other.wb.invalidate(); var a = other.value(x.s, x.a);
      SE.clock = (was || Date.now()) + 86400000 * 40; other.wb.invalidate(); var b = other.value(x.s, x.a);
      SE.clock = was; other.wb.invalidate();
      if (compare(a, b) !== 'same' || compare(a, x.ours) !== 'same') return say('clock', 'It depends on today\'s date or the time. ' + (saved ? 'We calculated for the moment the file was saved, in your time zone; the stored value can be older.' : 'The file doesn\'t say when it was saved, so we used now.'));
      if (file.manual) return say('hand', 'This workbook calculates only when somebody presses F9, so the stored value can be out of date.');
      if (mine.length) return say('udf', 'It uses your own function ' + mine.join(' and ') + ', which we run from its VBA code.');
      say('open', 'We don\'t know why yet. Both values are listed so you can judge, and nothing is hidden.');
    });
  }

  /* For the page: the counts, the causes, the first differences. */
  SS.proofView = function (p, all) {
    var cut = function (l) { return all ? l : l.slice(0, 25); };
    return { total: p.total, same: p.nsame, ndigits: p.ndigits, ndiff: p.ndiff, none: p.none, left: p.left, has: !!p.has, by: p.by, saved: p.saved, manual: p.manual, name: p.name, causes: p.causes || [], diff: cut(p.diff), digits: cut(p.digits) };
  };
  function csvCell(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v) && isNaN(Number(v))) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }
  SS.proofCsv = function (p) {
    var rows = [['Cell', 'Formula', 'Stored by Excel', 'Sheetsmith', 'Why']];
    p.diff.forEach(function (d) { rows.push([d.place, d.f, d.stored, d.ours, d.cause]); });
    p.digits.forEach(function (d) { rows.push([d.place, d.f, d.stored, d.ours, 'The same to 15 digits, all that Excel shows']); });
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv' }));
    a.href = url; a.download = SS.slug(p.name.replace(/\.\w+$/, '') || 'workbook') + '-differences.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  };

  /* ---------------------------------------------------------------- test values */
  function leftText(cells, p) { for (var c = p.c - 1; c >= Math.max(1, p.c - 3); c--) { var x = cells[SE.addr(p.r, c)]; if (x && typeof x.v === 'string' && !x.f) return x.v; } return ''; }
  /* Where a test value makes sense: the fields people fill in, numbers beside a label, and the first rows of the lists. */
  SS.proofPlaces = function (bp, st) {
    var out = [], seen = {}, style = function (x) { return x && x.s != null && (bp.styles || [])[x.s] ? bp.styles[x.s].z || '' : ''; };
    var add = function (s, a, label, x) {
      var k = s + '!' + a; if (seen[k] || out.length >= 220 || (x && x.f)) return; seen[k] = 1;
      var v = x ? x.v : null, z = style(x);
      out.push({ s: s, a: a, label: label, z: z, now: v == null ? '' : isNum(v) && z ? show(v, z) : exact(v), num: isNum(v), place: k });
    };
    var cellsOf = {}; bp.sheets.forEach(function (s) { cellsOf[s.name] = s.cells || {}; });
    SS.screens(bp, st).forEach(function (sc) {
      if (sc.form) (sc.form.items || []).forEach(function (it) { if (it.t === 'field' && it.kind === 'input' && it.ref) { var a = String(it.ref).split('!').pop().replace(/\$/g, ''); if (SE.parseA1(a)) add(sc.sheet, a, it.label, cellsOf[sc.sheet][a]); } });
    });
    var covered = function (s, p) { return (bp.tables || []).some(function (t) { var r = SE.parseArea(t.ref); return t.sheet === s && r && p.r >= r.r1 && p.r <= r.r2 && p.c >= r.c1 && p.c <= r.c2; }); };
    bp.sheets.forEach(function (s) {
      Object.keys(cellsOf[s.name]).forEach(function (a) { var x = cellsOf[s.name][a], p = SE.parseA1(a); if (isNum(x.v) && !x.f && !covered(s.name, p)) { var l = leftText(cellsOf[s.name], p); if (l) add(s.name, a, l, x); } });
    });
    (bp.tables || []).forEach(function (t) {
      var ar = SE.parseArea(t.ref), n = 0; if (!ar) return;
      for (var r = ar.r1 + (t.header ? 1 : 0); r <= ar.r2 - (t.totals ? 1 : 0) && n < 5; r++, n++) t.columns.forEach(function (c, j) { if (c.calc) return; var a = SE.addr(r, ar.c1 + j), x = cellsOf[t.sheet][a]; if (x && isNum(x.v)) add(t.sheet, a, t.name + ', row ' + (n + 1) + ', ' + c.name, x); });
    });
    return out;
  };
  /* What somebody typed, as a cell value. {v} or {error}. */
  SS.proofInput = function (text, z, num) {
    var v = SE.parseInput(String(text == null ? '' : text), z || '');
    if (v == null) return { error: 'Type a value first.' };
    if (typeof v === 'string' && v[0] === '=') return { error: 'Type a value here, not a formula.' };
    if (num && !isNum(v)) return { error: 'The workbook has a number there, so type a number' + (z && /[dmy]/i.test(z) ? ' or a date like 2027-01-31' : '') + '.' };
    if (typeof v === 'string' && v.length > 2000) return { error: 'That text is too long.' };
    return { v: v };
  };
  SS.proofTry = function (bp, inputs) {
    var a = new Calc(bp), b = new Calc(bp), out = [], n = 0;
    inputs.forEach(function (i) { var p = b.place(i.s, i.a), old = p && b.wb.cellAt(i.s, p.r, p.c) || {}; b.put(i.s, i.a, { v: i.v, s: old.s }); });
    formulaCells(bp).forEach(function (x) {
      if (x.typed) return;
      n++;
      var u = a.value(x.s, x.a), v = b.value(x.s, x.a);
      if (DICE.test(x.f) || compare(u, v) === 'same') return;
      var cells = bp.sheets.filter(function (s) { return s.name === x.s; })[0].cells, t = a.find(x.s, SE.parseA1(x.a).r, SE.parseA1(x.a).c);
      out.push({ place: x.s + '!' + x.a, label: t ? t.name + ', ' + t.t.columns[SE.parseA1(x.a).c - t.c1].name : leftText(cells, SE.parseA1(x.a)), f: x.f, before: show(u, x.z, v), after: show(v, x.z, u) });
    });
    var order = {}; bp.sheets.forEach(function (s, i) { order[s.name] = i; });
    out.forEach(function (x) { var k = x.place.lastIndexOf('!'), p = SE.parseA1(x.place.slice(k + 1)); x.k = order[x.place.slice(0, k)] * 1e9 + p.r * 1e4 + p.c; });
    out.sort(function (a, b) { return a.k - b.k; });
    return { changed: out.slice(0, 200), n: out.length, total: n };
  };
  /* The workbook that came back: is it the one we gave (same formulas, our test values), and did a program calculate it? */
  SS.proofReturned = function (bp, bp2, inputs) {
    var note = [], was = {}, now = {}, moved = 0, wrong = [];
    formulaCells(bp).forEach(function (x) { if (!x.typed) was[x.s + '!' + x.a] = clean(x.f); });
    formulaCells(bp2).forEach(function (x) { if (!x.typed) now[x.s + '!' + x.a] = clean(x.f); });
    Object.keys(was).forEach(function (k) { if (was[k] !== now[k]) moved++; });
    Object.keys(now).forEach(function (k) { if (!(k in was)) moved++; });
    if (!Object.keys(was).some(function (k) { return k in now; }) && Object.keys(was).length) return { ok: false, error: 'That is another workbook: none of its formulas are where yours are. Choose the test workbook you downloaded here.' };
    var cells = {}; bp2.sheets.forEach(function (s) { cells[s.name] = s.cells || {}; });
    inputs.forEach(function (i) { var x = (cells[i.s] || {})[i.a]; if (!x || compare(x.v == null ? '' : x.v, i.v) === 'diff') wrong.push(i.s + '!' + i.a); });
    var p = SS.proof(bp2);
    if (!p.has) return { ok: false, error: 'This file holds no calculated values yet. Open it in Excel, choose Enable Editing if Excel asks, save it, and bring it back.' };
    if (moved) note.push(plural(moved, 'formula') + (moved === 1 ? ' is' : ' are') + ' different from your workbook, so somebody changed the test file. The comparison uses the formulas of the file that came back.');
    if (wrong.length) note.push('The test value in ' + wrong.slice(0, 5).join(', ') + ' is not the one you set here. The comparison uses what the file holds.');
    if (p.none) note.push(plural(p.none, 'formula') + ' came back without a value.');
    return { ok: true, proof: p, notes: note };
  };
  /* The numbers of a proof for the shared report: no places, no values. */
  SS.proofCounts = function (p) { return { total: p.total, same: p.nsame, digits: p.ndigits, diff: p.ndiff, none: p.none, by: p.by, causes: (p.causes || []).map(function (c) { return { label: c.label, n: c.n }; }) }; };

  /* The landing page: one combination of the example quote. Excel's answers were stored beforehand (ss-proof-demo.json,
     made by tools/testing/make_proof_demo.py), ours are calculated here and now. */
  SS.proofAsk = function (demo, pickd) {
    var c = demo.calc || (demo.calc = new Calc(demo.bp)), key = [JSON.stringify(pickd[0]), JSON.stringify(pickd[1]), pickd[2], JSON.stringify(pickd[3])].join('|'), known = demo.answers[key];
    ['B4', 'B5', 'B6', 'B8'].forEach(function (a, i) { c.put('Quote', a, { v: pickd[i] }); });
    return { key: key, rows: demo.cells.map(function (a, i) {
      var ours = c.value('Quote', a), how = known ? compare(known[i], ours) : 'none', off = how === 'same' ? undefined : ours, cells = demo.bp.sheets.filter(function (s) { return s.name === 'Quote'; })[0].cells, st = cells[a].s != null ? demo.bp.styles[cells[a].s] : null, z = st && st.z;
      return { cell: a, label: leftText(cells, SE.parseA1(a)), f: '=' + cells[a].f, excel: known ? show(known[i], z, off) : '', ours: show(ours, z, off === undefined ? undefined : known && known[i]), how: how, full: known ? exact(known[i]) + ' / ' + exact(ours) : '' };
    }) };
  };

  SS.proofDemo = function () { return fetch(SS.assetUrl('ss-proof-demo.json')).then(function (r) { if (!r.ok) throw new Error('error ' + r.status); return r.json(); }); };
  SS.proofChoices = function (demo) {
    var m = function (v) { return { v: v, text: v + ' m' }; };
    return { when: demo.when + 'T12:00:00', excel: 'Microsoft Excel ' + parseInt(demo.excel, 10), widths: demo.widths.map(m), lengths: demo.lengths.map(m), floors: demo.floors.map(function (v) { return { v: v, text: v }; }),
      discounts: demo.discounts.map(function (v) { return { v: v, text: v ? v * 100 + '%' : 'None' }; }), start: { widths: 1, lengths: 1, floors: 0, discounts: 1 } };
  };

  /* ---------------------------------------------------------------- health */
  function places(list, max) { var a = list.slice(0, max || 4).join(', '); return a + (list.length > (max || 4) ? ' and ' + (list.length - (max || 4)) + ' more' : ''); }
  SS.healthView = function (bp, st) {
    var an = SS.analysis(bp), file = bp.file || {}, broken = [], links = [], behind = [], risks = [], W = bp.warnings || [];
    var add = function (g, lead, text, where, fix) { g.push({ lead: lead, text: text, where: where || '', fix: fix || '' }); };
    /* 1. broken today, whatever happens next */
    var own = an.vba.procs.filter(function (p) { return p.udf; }).map(function (p) { return p.name.toUpperCase(); }), mine = function (x) { return x.v === '#NAME?' && x.f && own.some(function (n) { return x.f.toUpperCase().indexOf(n + '(') >= 0; }); };  // saved with its macros off: not an error of the workbook
    var errs = {}, refs = [];
    bp.sheets.forEach(function (s) {
      Object.keys(s.cells || {}).forEach(function (a) {
        var x = s.cells[a];
        if (x.t === 'e' && !mine(x)) (errs[x.v] = errs[x.v] || []).push(s.name + '!' + a);
        if (x.f && /#REF!/.test(x.f)) refs.push(s.name + '!' + a);
      });
    });
    var MEAN = { '#DIV/0!': 'divides by zero or an empty cell', '#REF!': 'points at something that was deleted', '#NAME?': 'uses a name or function Excel doesn\'t know', '#VALUE!': 'calculates with text where a number is needed', '#N/A': 'looks something up that isn\'t there', '#NUM!': 'gives a number Excel can\'t hold', '#NULL!': 'joins two ranges that don\'t meet', '#SPILL!': 'has no room for its results', '#CALC!': 'gives an empty list' };
    Object.keys(errs).forEach(function (c) { add(broken, plural(errs[c].length, 'cell shows ', 'cells show ') + c, 'The formula ' + (MEAN[c] || 'fails') + '.', places(errs[c]), 'Fix it in Excel first, or the app will show the same error.'); });
    if (refs.length) add(broken, plural(refs.length, 'formula has', 'formulas have') + ' lost a reference', 'The formula itself says #REF!, because a sheet, row or column was deleted.', places(refs), 'Point them at the right cells again.');
    var dead = (bp.names || []).filter(function (n) { return /#REF!/.test(n.ref || ''); });
    if (dead.length) add(broken, plural(dead.length, 'named range points', 'named ranges point') + ' at nothing', 'What they named was deleted.', places(dead.map(function (n) { return n.name; })), 'Delete them in Formulas, Name Manager.');
    /* 2. links to other files */
    var ext = [];
    bp.sheets.forEach(function (s) { Object.keys(s.cells || {}).forEach(function (a) { if (s.cells[a].f && /\[\d+\]|\[[^\[\]]+\.xls/i.test(s.cells[a].f)) ext.push(s.name + '!' + a); }); });
    if ((file.links || []).length || ext.length || W.some(function (w) { return /links to other workbooks/.test(w); })) {
      add(links, (file.links || []).length ? 'Reads ' + places(file.links, 5) : 'Reads other workbooks', ext.length ? plural(ext.length, 'formula needs', 'formulas need') + ' it. The app can\'t open other files.' : 'No formula in a cell uses the link any more, so it may be left over.', places(ext), ext.length ? 'Copy that data onto a sheet of this workbook.' : 'Excel: Data, Edit Links, Break Link.');
    }
    /* 3. what doesn't come along */
    Object.keys(an.formulas.unknown).forEach(function (fn) { var u = an.formulas.unknown[fn]; add(behind, fn, plural(u.n, 'formula uses', 'formulas use') + ' a function we don\'t have yet. Those cells show #NAME? in the app.', u.where, 'Rewrite it with another function, or ask us to add it.'); });
    an.formulas.broken.filter(function (x) { return ext.indexOf(x.where) < 0; }).slice(0, 5).forEach(function (x) { add(behind, 'A formula we can\'t read', x.error, x.where); });
    an.vba.procs.filter(function (p) { return p.status === 'no'; }).forEach(function (p) { add(behind, 'Macro ' + p.name, 'It can\'t run in an app: ' + ((p.issues[0] || {}).text || 'it uses other programs or files'), p.module + ', line ' + ((p.issues[0] || {}).line || p.line)); });
    an.vba.procs.filter(function (p) { return p.status === 'partial'; }).forEach(function (p) { add(behind, 'Macro ' + p.name, 'It runs, but skips a part: ' + ((p.issues[0] || {}).text || ''), p.module + ', line ' + ((p.issues[0] || {}).line || p.line)); });
    W.forEach(function (w) { if (/ActiveX|UserForm|Pivot|Charts|left out|couldn't be read|Only the first/i.test(w)) add(behind, '', w); });
    /* 4. what can go wrong later */
    if (file.d1904) add(risks, 'Dates count from 1904', 'An old Mac setting. All dates come out 4 years and a day early in the app.', '', 'Switch it off in Excel\'s options before you convert.');
    if (file.manual) add(risks, 'Calculation is set to manual', 'Excel only recalculates when somebody presses F9, so values can be old. The app always calculates.', '', 'Formulas, Calculation Options, Automatic.');
    if (file.iterate) add(risks, 'Circular formulas are allowed', 'Excel repeats them until they settle. The app gives 0 where a formula needs its own result.');
    var typed = {}, mixed = [], vol = [], arr = [], hidden = bp.sheets.filter(function (s) { return s.state && s.state !== 'visible'; }), use = {};
    formulaCells(bp).forEach(function (x) { if (x.typed) { var t = (bp.tables || []).filter(function (y) { return y.columns.indexOf(x.col) >= 0; })[0]; var k = t.name + ' \u203a ' + x.col.name; (typed[k] = typed[k] || []).push(x.s + '!' + x.a); } if (/\b(INDIRECT|OFFSET)\s*\(/i.test(x.f)) vol.push(x.s + '!' + x.a); });
    Object.keys(typed).forEach(function (k) { add(risks, plural(typed[k].length, 'typed value') + ' in the calculated column ' + k, 'Somebody wrote over the formula there, so those rows no longer follow the others.', places(typed[k]), 'Check whether that was meant.'); });
    if (vol.length) add(risks, plural(vol.length, 'formula builds', 'formulas build') + ' its addresses as text', 'INDIRECT and OFFSET keep pointing at the old place when rows move.', places(vol), 'Point at the cells or the table directly.');
    bp.sheets.forEach(function (s) { Object.keys(s.cells || {}).forEach(function (a) { if (s.cells[a].ar) arr.push(s.name + '!' + a); }); });
    if (arr.length) add(risks, plural(arr.length, 'array formula fills', 'array formulas fill') + ' several cells', 'The app calculates the first cell. The others keep the values they had when the file was saved.', places(arr), 'Give each cell its own formula, or use a table.');
    (bp.tables || []).forEach(function (t) {
      var ar = SE.parseArea(t.ref), cells = (bp.sheets.filter(function (s) { return s.name === t.sheet; })[0] || {}).cells || {}; if (!ar) return;
      t.columns.forEach(function (c, j) {
        if (c.calc) return;
        var n = 0, txt = [];
        for (var r = ar.r1 + (t.header ? 1 : 0); r <= ar.r2 - (t.totals ? 1 : 0); r++) { var x = cells[SE.addr(r, ar.c1 + j)]; if (!x || x.f || x.v == null || x.v === '') continue; if (isNum(x.v)) n++; else if (typeof x.v === 'string' && /^\s*[-+]?[\d][\d\s.,]*%?\s*$/.test(x.v)) txt.push(t.sheet + '!' + SE.addr(r, ar.c1 + j)); }
        if (n > txt.length && txt.length) mixed.push({ k: t.name + ' \u203a ' + c.name, at: txt });
      });
    });
    mixed.forEach(function (m) { add(risks, plural(m.at.length, 'number is', 'numbers are') + ' stored as text in ' + m.k, 'Totals skip them, in Excel too.', places(m.at), 'Select them in Excel and choose Convert to Number.'); });
    if (hidden.length) {
      SS.structure(bp, st).links.forEach(function (l) { use[l.from] = 1; });
      add(risks, plural(hidden.length, 'hidden sheet'), hidden.some(function (s) { return use[s.name]; }) ? 'Other sheets calculate with ' + (hidden.length === 1 ? 'it' : 'them') + ', so check that the numbers there are still right.' : 'Nothing else reads ' + (hidden.length === 1 ? 'it' : 'them') + '.', places(hidden.map(function (s) { return s.name; })), 'Their data goes into the app\'s file, so clear what shouldn\'t travel.');
    }
    /* 5. how much work: a rule anybody can check */
    var no = an.vba.no, part = an.vba.partial, unk = Object.keys(an.formulas.unknown).length, why = [];
    if (no) why.push(plural(no, 'macro has', 'macros have') + ' to be replaced'); if (part) why.push(plural(part, 'macro needs', 'macros need') + ' a look'); if (unk) why.push(plural(unk, 'function is', 'functions are') + ' missing');
    if (ext.length) why.push('data from other workbooks has to move in'); if (broken.length) why.push('there are errors to fix first'); if (W.some(function (w) { return /ActiveX|UserForm|Pivot|Charts/i.test(w); })) why.push('forms, charts or pivot tables stay behind');
    if (W.some(function (w) { return /^Only the first/.test(w); })) why.push('the workbook is bigger than we read');
    var size = no > 2 || unk > 3 || ext.length > 20 || why.length >= 4 ? 'large' : why.length ? 'medium' : 'small';
    var effort = { size: size, label: { small: 'Ready to convert', medium: 'Some work first', large: 'A project' }[size], why: why.length ? why.join(', ').replace(/^./, function (c) { return c.toUpperCase(); }) + '.' : 'Nothing has to change before you use the app.' };
    var groups = [['broken', 'Broken today, in Excel too', broken], ['links', 'Links to other files', links], ['behind', 'What doesn\'t come along', behind], ['risks', 'What can go wrong later', risks]];
    return { effort: effort, groups: groups.map(function (g) { return { id: g[0], title: g[1], items: g[2].slice(0, 25), more: Math.max(0, g[2].length - 25), n: g[2].length }; }) };
  };
})();
