/* Sheetsmith engine, part 1: the workbook model, Excel formulas, number formats, validation and conditional formats.
   Runs in the Sheetsmith studio (analysis + preview) and inside every generated app. Plain ES5 + generators, no
   libraries. window.SE (or module.exports in Node for the tests).

   Model:  WB(blueprint, state)
     blueprint: what server_code/WorkbookReader.py read (sheets, styles, tables, names, vba ...)
     state:     the data that changes: {rev, sheets: {name: {cells: {A1: {v, f, s}}}}, tables: {name: {rows: [{id, c: [cell]}]}}}
     Tables are kept as rows (so people can add and delete rows safely from several devices); their header,
     calculated columns and totals row are "virtual" cells drawn from the table's definition.
   Changes go through wb.setCell / addRow / setRowCell / deleteRow / deleteRows / insertRows, which update the state and
   return ops ({t: 'cell'|'radd'|'rset'|'rdel'|'rowsdel'|'rowsins', ...}); runtime/server.py applies the same ops. */
(function (root) {
  'use strict';
  var SE = root.SE = root.SE || {};

  /* ------------------------------------------------------------------------------------------ references */
  function colIndex(s) { var n = 0; s = String(s).toUpperCase(); for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64); return n; }
  function colLetters(n) { var s = ''; while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }
  function addr(r, c) { return colLetters(c) + r; }
  function parseA1(a) { var m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(String(a).trim()); return m ? { r: +m[2], c: colIndex(m[1]) } : null; }
  function parseArea(t) {
    t = String(t).replace(/\$/g, '').trim();
    var p = t.split(':'), a, b;
    if (p.length === 1) { a = parseA1(p[0]); return a ? { r1: a.r, c1: a.c, r2: a.r, c2: a.c } : null; }
    if (/^[A-Za-z]{1,3}$/.test(p[0]) && /^[A-Za-z]{1,3}$/.test(p[1])) return { r1: 1, c1: colIndex(p[0]), r2: 1048576, c2: colIndex(p[1]) };
    if (/^\d+$/.test(p[0]) && /^\d+$/.test(p[1])) return { r1: +p[0], c1: 1, r2: +p[1], c2: 16384 };
    a = parseA1(p[0]); b = parseA1(p[1]);
    if (!a || !b) return null;
    return { r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) };
  }
  SE.colIndex = colIndex; SE.colLetters = colLetters; SE.addr = addr; SE.parseA1 = parseA1; SE.parseArea = parseArea;

  /* ------------------------------------------------------------------------------------------ values */
  function XErr(code) { this.code = code; }
  XErr.prototype.toString = function () { return this.code; };
  var ERR = { div0: new XErr('#DIV/0!'), na: new XErr('#N/A'), value: new XErr('#VALUE!'), ref: new XErr('#REF!'),
    name: new XErr('#NAME?'), num: new XErr('#NUM!'), nul: new XErr('#NULL!'), calc: new XErr('#CALC!') };
  function isErr(v) { return v instanceof XErr; }
  function errOf(code) { for (var k in ERR) if (ERR[k].code === code) return ERR[k]; return new XErr(code); }
  var LOCKED = new XErr('#LOCKED');
  SE.LOCKED = LOCKED; SE.XErr = XErr; SE.ERR = ERR; SE.isErr = isErr; SE.errOf = errOf;

  /* SE.clock: a time to calculate at instead of now (the studio's proof uses the moment the file was saved). */
  /* Dates are Excel serial numbers (1900 system, with Excel's 29 Feb 1900). */
  var EPOCH = Date.UTC(1899, 11, 30);
  function serialToParts(serial) {
    var days = Math.floor(serial), frac = serial - days;
    var secs = Math.round(frac * 86400);
    if (secs >= 86400) { days += 1; secs -= 86400; }
    if (days === 60) return { y: 1900, m: 2, d: 29, dow: 4, H: Math.floor(secs / 3600), M: Math.floor(secs / 60) % 60, S: secs % 60 };
    var dd = days < 60 ? days + 1 : days;
    var dt = new Date(EPOCH + dd * 86400000);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay(), H: Math.floor(secs / 3600), M: Math.floor(secs / 60) % 60, S: secs % 60 };
  }
  function dateToSerial(y, m, d) {
    var days = Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86400000);
    return days < 61 ? days - 1 : days;
  }
  function todaySerial() { var n = SE.clock ? new Date(SE.clock) : new Date(); return dateToSerial(n.getFullYear(), n.getMonth() + 1, n.getDate()); }
  function nowSerial() { var n = SE.clock ? new Date(SE.clock) : new Date(); return todaySerial() + (n.getHours() * 3600 + n.getMinutes() * 60 + n.getSeconds()) / 86400; }
  function isoToSerial(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || '').trim());
    if (!m) return null;
    var v = dateToSerial(+m[1], +m[2], +m[3]);
    if (m[4] != null) v += ((+m[4]) * 3600 + (+m[5]) * 60 + (+(m[6] || 0))) / 86400;
    return v;
  }
  function serialToIso(v, withTime) {
    var p = serialToParts(v), pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var s = p.y + '-' + pad(p.m) + '-' + pad(p.d);
    if (withTime) s += 'T' + pad(p.H) + ':' + pad(p.M);
    return s;
  }
  SE.serialToParts = serialToParts; SE.dateToSerial = dateToSerial; SE.todaySerial = todaySerial; SE.nowSerial = nowSerial;
  SE.isoToSerial = isoToSerial; SE.serialToIso = serialToIso;

  function generalNum(n) {
    if (!isFinite(n)) return '#NUM!';
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    var a = Math.abs(n);
    if (a !== 0 && (a < 1e-9 || a >= 1e15)) return n.toExponential(5).replace(/\.?0+e/, 'E').replace('E+', 'E+');
    var s = n.toPrecision(15);
    if (s.indexOf('e') >= 0) s = String(n);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  function toNum(v) {
    if (typeof v === 'number') return v;
    if (v == null || v === '') return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (isErr(v)) return v;
    if (v && v.__date != null) return v.__date;
    var s = String(v).trim(), pct = false;
    if (/%$/.test(s)) { pct = true; s = s.slice(0, -1); }
    s = s.replace(/^[$€£¥]\s?/, '').replace(/,(?=\d{3}(\D|$))/g, '');
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return pct ? parseFloat(s) / 100 : parseFloat(s);
    var d = isoToSerial(s);
    if (d != null) return d;
    return ERR.value;
  }
  function toStr(v) {
    if (v == null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'number') return generalNum(v);
    if (isErr(v)) return v.code;
    if (v && v.__date != null) return generalNum(v.__date);
    return String(v);
  }
  function toBool(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (v == null || v === '') return false;
    if (isErr(v)) return v;
    var s = String(v).toUpperCase();
    if (s === 'TRUE') return true;
    if (s === 'FALSE') return false;
    return ERR.value;
  }
  SE.toNum = toNum; SE.toStr = toStr; SE.toBool = toBool; SE.generalNum = generalNum;

  /* ------------------------------------------------------------------------------------------ number formats */
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  SE.MONTHS = MONTHS; SE.DAYS = DAYS;
  function splitSections(fmt) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < fmt.length; i++) {
      var ch = fmt[i];
      if (ch === '"') q = !q;
      if (ch === '\\' && !q) { cur += ch + (fmt[i + 1] || ''); i++; continue; }
      if (ch === ';' && !q) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out;
  }
  function stripCodes(sec) {
    var cur = null;
    sec = sec.replace(/\[\$([^\]-]*)(-[^\]]*)?\]/g, function (m, sym) { cur = sym; return sym ? '"' + sym + '"' : ''; });
    sec = sec.replace(/\[(Red|Black|Blue|Green|White|Yellow|Magenta|Cyan|Color\s*\d+)\]/gi, '').replace(/\[[<>=][^\]]*\]/g, '');
    return sec;
  }
  function isDateFmt(fmt) {
    if (!fmt || fmt === 'General') return false;
    var s = stripCodes(splitSections(fmt)[0]).replace(/"[^"]*"|\\.|_.|\*./g, '');
    if (/\[(h+|m+|s+)\]/i.test(s)) return true;
    return /[dy]/i.test(s) || /h/i.test(s) || (/s/i.test(s) && /m/i.test(s)) || /^m+$/i.test(s.replace(/[^a-z]/gi, ''));
  }
  function isTimeOnlyFmt(fmt) { var s = (fmt || '').replace(/"[^"]*"/g, ''); return isDateFmt(fmt) && !/[dy]/i.test(s) && /h/i.test(s); }
  SE.isDateFmt = isDateFmt; SE.isTimeOnlyFmt = isTimeOnlyFmt;
  function isPercentFmt(fmt) { return !!fmt && /%/.test(fmt.replace(/"[^"]*"/g, '')); }
  function currencyOf(fmt) {
    if (!fmt) return null;
    var m = /\[\$([^\]-]+)/.exec(fmt) || /"([$€£¥]|CHF|CAD|USD|EUR)"/.exec(fmt) || /([$€£¥])/.exec(fmt.replace(/"[^"]*"/g, function (q) { return /[$€£¥]/.test(q) ? q.replace(/"/g, '') : ''; }));
    return m ? m[1] : null;
  }
  SE.isPercentFmt = isPercentFmt; SE.currencyOf = currencyOf;

  function fmtDate(v, sec) {
    var p = serialToParts(v), out = '', i = 0, ampm = /AM\/PM|A\/P/i.test(sec), lastWasH = false;
    var pad = function (n, k) { n = String(n); while (n.length < k) n = '0' + n; return n; };
    var toks = [];
    while (i < sec.length) {
      var rest = sec.slice(i), m;
      if (rest[0] === '"') { var j = sec.indexOf('"', i + 1); if (j < 0) j = sec.length; toks.push(['lit', sec.slice(i + 1, j)]); i = j + 1; continue; }
      if (rest[0] === '\\') { toks.push(['lit', rest[1] || '']); i += 2; continue; }
      if (rest[0] === '_' || rest[0] === '*') { toks.push(['lit', rest[0] === '_' ? ' ' : '']); i += 2; continue; }
      if ((m = /^(AM\/PM|am\/pm|A\/P|a\/p)/.exec(rest))) { toks.push(['ampm', m[1]]); i += m[1].length; continue; }
      if ((m = /^\[(h+|m+|s+)\]/i.exec(rest))) { toks.push(['el', m[1].toLowerCase()]); i += m[0].length; continue; }
      if ((m = /^(y+|m+|d+|h+|s+)/i.exec(rest))) { toks.push(['t', m[1].toLowerCase()]); i += m[1].length; continue; }
      if ((m = /^\.0+/.exec(rest))) { toks.push(['frac', m[0].length - 1]); i += m[0].length; continue; }
      toks.push(['lit', rest[0]]); i++;
    }
    // m after h, or before s, means minutes
    for (var k = 0; k < toks.length; k++) {
      if (toks[k][0] !== 't' || toks[k][1][0] !== 'm') continue;
      var prev = null, next = null;
      for (var a = k - 1; a >= 0; a--) if (toks[a][0] === 't' || toks[a][0] === 'el') { prev = toks[a][1]; break; }
      for (var b = k + 1; b < toks.length; b++) if (toks[b][0] === 't' || toks[b][0] === 'el') { next = toks[b][1]; break; }
      if ((prev && prev[0] === 'h') || (next && next[0] === 's')) toks[k][0] = 'min';
    }
    toks.forEach(function (t) {
      var k = t[0], f = t[1];
      if (k === 'lit') out += f;
      else if (k === 'ampm') out += (p.H < 12 ? (f.length > 3 ? 'AM' : 'A') : (f.length > 3 ? 'PM' : 'P'));
      else if (k === 'el') { var tot = v * 24; out += f[0] === 'h' ? Math.floor(tot) : f[0] === 'm' ? Math.floor(tot * 60) : Math.floor(tot * 3600); }
      else if (k === 'min') out += f.length > 1 ? pad(p.M, 2) : p.M;
      else if (k === 'frac') out += '';
      else if (f[0] === 'y') out += f.length <= 2 ? pad(p.y % 100, 2) : p.y;
      else if (f[0] === 'm') out += f.length === 1 ? p.m : f.length === 2 ? pad(p.m, 2) : f.length === 3 ? MONTHS[p.m - 1].slice(0, 3) : f.length === 5 ? MONTHS[p.m - 1][0] : MONTHS[p.m - 1];
      else if (f[0] === 'd') out += f.length === 1 ? p.d : f.length === 2 ? pad(p.d, 2) : f.length === 3 ? DAYS[p.dow].slice(0, 3) : DAYS[p.dow];
      else if (f[0] === 'h') { var h = ampm ? ((p.H + 11) % 12) + 1 : p.H; out += f.length > 1 ? pad(h, 2) : h; }
      else if (f[0] === 's') out += f.length > 1 ? pad(p.S, 2) : p.S;
    });
    return out;
  }

  function fmtNumber(v, sec) {
    // literals and placeholders
    var pre = '', post = '', num = '', state = 0, i = 0, pctCount = 0, txt = '';
    while (i < sec.length) {
      var ch = sec[i];
      if (ch === '"') { var j = sec.indexOf('"', i + 1); if (j < 0) j = sec.length; txt = sec.slice(i + 1, j); i = j + 1; if (state === 0) pre += txt; else { post += txt; state = 2; } continue; }
      if (ch === '\\') { txt = sec[i + 1] || ''; i += 2; if (state === 0) pre += txt; else { post += txt; state = 2; } continue; }
      if (ch === '_') { i += 2; if (state === 0) pre += ' '; else { post += ' '; state = 2; } continue; }
      if (ch === '*') { i += 2; continue; }
      if (ch === '%') { pctCount++; if (state === 0) pre += '%'; else { post += '%'; state = 2; } i++; continue; }
      if (/[0#?.,]/.test(ch) && state !== 2) { num += ch; state = 1; i++; continue; }
      if ((ch === 'E' || ch === 'e') && state === 1 && /[+-]/.test(sec[i + 1] || '')) { num += sec.slice(i, i + 2); i += 2; while (/[0#]/.test(sec[i] || '')) num += sec[i++]; continue; }
      if (ch === '@') { i++; continue; }
      if (state === 0) pre += ch; else { post += ch; state = 2; }
      i++;
    }
    for (var k = 0; k < pctCount; k++) v *= 100;
    if (!num) return (pre + post).trim() || generalNum(v);
    if (/[eE][+-]/.test(num)) {
      var dec = (num.split('.')[1] || '').replace(/[eE].*/, '').length;
      return (pre + v.toExponential(dec).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2') + post).trim();
    }
    var m = /(,+)$/.exec(num);
    if (m) { v = v / Math.pow(1000, m[1].length); num = num.slice(0, -m[1].length); }
    var parts = num.split('.'), intPat = parts[0], decPat = parts[1] || '';
    var decimals = decPat.replace(/[^0#?]/g, '').length, minDec = decPat.replace(/[^0]/g, '').length;
    var group = intPat.indexOf(',') >= 0, minInt = intPat.replace(/[^0]/g, '').length;
    var s = Math.abs(v).toFixed(decimals);
    var ip = s.split('.')[0], dp = s.split('.')[1] || '';
    while (dp.length > minDec && dp[dp.length - 1] === '0') dp = dp.slice(0, -1);
    if (ip === '0' && minInt === 0) ip = '';
    while (ip.length < minInt) ip = '0' + ip;
    if (group) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var body = ip + (dp ? '.' + dp : (decPat && minDec ? '.' : ''));
    if (!body) body = '0';
    return ((v < 0 ? '-' : '') + pre + body + post).replace(/^-\s+/, '-').trim();
  }

  function formatValue(v, fmt) {
    if (v == null || v === '') return '';
    if (isErr(v)) return v.code;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (v && v.__date != null) v = v.__date;
    if (typeof v === 'string') {
      if (fmt && fmt.indexOf('@') >= 0) { var ts = splitSections(fmt); var t = ts.length >= 4 ? ts[3] : (ts.length === 1 ? ts[0] : null); if (t) return t.replace(/"([^"]*)"/g, '$1').replace('@', v).replace(/_./g, ' ').trim(); }
      return v;
    }
    if (typeof v !== 'number') return String(v);
    if (!fmt || fmt === 'General' || fmt === '@') return generalNum(v);
    var secs = splitSections(fmt), sec = secs[0], neg = false;
    if (v < 0 && secs.length >= 2 && secs[1] !== '') { sec = secs[1]; neg = true; }
    else if (v === 0 && secs.length >= 3 && secs[2] !== '') sec = secs[2];
    sec = stripCodes(sec);
    if (sec === 'General') return generalNum(v);
    try {
      if (isDateFmt(sec)) return v < 0 ? '#####' : fmtDate(v, sec);
      var out = fmtNumber(neg ? -v : v, sec);
      return out;
    } catch (e) { return generalNum(v); }
  }
  SE.formatValue = formatValue;

  /* ------------------------------------------------------------------------------------------ formula tokenizer + parser */
  function FormulaError(msg) { this.message = msg; }
  FormulaError.prototype = Object.create(Error.prototype);

  function matchBracket(src, i) {
    var depth = 0;
    for (var j = i; j < src.length; j++) {
      var ch = src[j];
      if (ch === "'") { j++; continue; }
      if (ch === '[') depth++;
      else if (ch === ']') { depth--; if (depth === 0) return j; }
    }
    throw new FormulaError('Unclosed [');
  }

  function tokenize(src) {
    var toks = [], i = 0, n = src.length, m;
    function prevOperand() { var p = toks[toks.length - 1]; return p && (/^(num|str|bool|err|ref|col|row|name|sref|array)$/.test(p.t) || p.v === ')'); }
    while (i < n) {
      var ch = src[i], rest = src.slice(i);
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '"') {
        var j = i + 1, s = '';
        while (j < n) { if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j += 2; continue; } break; } s += src[j++]; }
        if (j >= n) throw new FormulaError('Unclosed "');
        toks.push({ t: 'str', v: s }); i = j + 1; continue;
      }
      if (ch === '#') {
        m = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)/i.exec(rest);
        if (m) { toks.push({ t: 'err', v: m[0].toUpperCase() }); i += m[0].length; continue; }
        throw new FormulaError('Unexpected #');
      }
      if (ch === "'") {
        var k = i + 1, nm = '';
        while (k < n) { if (src[k] === "'") { if (src[k + 1] === "'") { nm += "'"; k += 2; continue; } break; } nm += src[k++]; }
        if (src[k + 1] !== '!') throw new FormulaError('Bad sheet name');
        toks.push({ t: 'sheet', v: nm }); i = k + 2; continue;
      }
      if (ch === '{') {
        var e = src.indexOf('}', i);
        if (e < 0) throw new FormulaError('Unclosed {');
        var body = src.slice(i + 1, e);
        var rows = body.split(';').map(function (r) {
          return r.split(',').map(function (x) {
            x = x.trim();
            if (/^".*"$/.test(x)) return x.slice(1, -1).replace(/""/g, '"');
            if (/^(TRUE|FALSE)$/i.test(x)) return /^TRUE$/i.test(x);
            if (/^#/.test(x)) return errOf(x.toUpperCase());
            var f = parseFloat(x); return isNaN(f) ? x : f;
          });
        });
        toks.push({ t: 'array', v: rows }); i = e + 1; continue;
      }
      if (ch === '[') { var be = matchBracket(src, i); toks.push({ t: 'sref', table: null, spec: src.slice(i + 1, be) }); i = be + 1; continue; }
      if (!prevOperand() && (m = /^\$?\d+:\$?\d+(?![\d.])/.exec(rest))) { toks.push({ t: 'row', v: m[0] }); i += m[0].length; continue; }
      if ((m = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(rest))) { toks.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      if ((m = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_(\[.!])/.exec(rest))) { toks.push({ t: 'col', v: m[0] }); i += m[0].length; continue; }
      if ((m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(\[.!])/.exec(rest))) {
        toks.push({ t: 'ref', ac: !!m[1], c: colIndex(m[2]), ar: !!m[3], r: +m[4] }); i += m[0].length; continue;
      }
      if ((m = /^[A-Za-z_\\À-￿][A-Za-z0-9_.\\À-￿]*/.exec(rest))) {
        var id = m[0], after = src[i + id.length];
        i += id.length;
        if (after === '!') { toks.push({ t: 'sheet', v: id }); i++; continue; }
        if (after === '(') { toks.push({ t: 'func', v: id.toUpperCase().replace(/^_XLFN\./, '').replace(/^_XLWS\./, '') }); continue; }
        if (after === '[') { var be2 = matchBracket(src, i); toks.push({ t: 'sref', table: id, spec: src.slice(i + 1, be2) }); i = be2 + 1; continue; }
        if (/^(TRUE|FALSE)$/i.test(id)) { toks.push({ t: 'bool', v: /^TRUE$/i.test(id) }); continue; }
        toks.push({ t: 'name', v: id }); continue;
      }
      if ((m = /^(<=|>=|<>)/.exec(rest))) { toks.push({ t: 'op', v: m[1] }); i += 2; continue; }
      if ('+-*/^&=<>%,():;'.indexOf(ch) >= 0) { toks.push({ t: 'op', v: ch }); i++; continue; }
      throw new FormulaError('Unexpected "' + ch + '"');
    }
    return toks;
  }

  function parseFormula(src) {
    var toks = tokenize(String(src).replace(/^=/, '')), pos = 0;
    function peek() { return toks[pos]; }
    function isOp(v) { var t = toks[pos]; return t && t.t === 'op' && t.v === v; }
    function next() { return toks[pos++]; }
    function expect(v) { if (!isOp(v)) throw new FormulaError('Expected ' + v); pos++; }
    function cmp() {
      var a = concat();
      while (peek() && peek().t === 'op' && /^(=|<>|<|>|<=|>=)$/.test(peek().v)) { var op = next().v; a = { t: 'bin', op: op, a: a, b: concat() }; }
      return a;
    }
    function concat() { var a = add(); while (isOp('&')) { next(); a = { t: 'bin', op: '&', a: a, b: add() }; } return a; }
    function add() { var a = mul(); while (isOp('+') || isOp('-')) { var op = next().v; a = { t: 'bin', op: op, a: a, b: mul() }; } return a; }
    function mul() { var a = pow(); while (isOp('*') || isOp('/')) { var op = next().v; a = { t: 'bin', op: op, a: a, b: pow() }; } return a; }
    function pow() { var a = pct(); while (isOp('^')) { next(); a = { t: 'bin', op: '^', a: a, b: pct() }; } return a; }
    function pct() { var a = unary(); while (isOp('%')) { next(); a = { t: 'pct', a: a }; } return a; }
    function unary() {
      if (isOp('-')) { next(); return { t: 'neg', a: unary() }; }
      if (isOp('+')) { next(); return unary(); }
      return range();
    }
    function range() {
      var a = primary();
      while (isOp(':')) { next(); var b = primary(); a = { t: 'area', a: a, b: b }; }
      return a;
    }
    function primary() {
      var t = next();
      if (!t) throw new FormulaError('Unexpected end of formula');
      if (t.t === 'num') return { t: 'num', v: t.v };
      if (t.t === 'str') return { t: 'str', v: t.v };
      if (t.t === 'bool') return { t: 'bool', v: t.v };
      if (t.t === 'err') return { t: 'err', v: t.v };
      if (t.t === 'array') return { t: 'array', v: t.v };
      if (t.t === 'ref') return { t: 'ref', r: t.r, c: t.c, ar: t.ar, ac: t.ac, sheet: null };
      if (t.t === 'col') { var cp = t.v.split(':'); return { t: 'cols', c1: colIndex(cp[0].replace('$', '')), c2: colIndex(cp[1].replace('$', '')), sheet: null }; }
      if (t.t === 'row') { var rp = t.v.replace(/\$/g, '').split(':'); return { t: 'rows', r1: +rp[0], r2: +rp[1], sheet: null }; }
      if (t.t === 'sref') return { t: 'sref', table: t.table, spec: parseSpec(t.spec) };
      if (t.t === 'name') return { t: 'name', v: t.v };
      if (t.t === 'sheet') {
        var inner = primary();
        if (inner.t === 'ref' || inner.t === 'cols' || inner.t === 'rows' || inner.t === 'name') { inner.sheet = t.v; return inner; }
        throw new FormulaError('Bad reference after sheet name');
      }
      if (t.t === 'func') {
        expect('(');
        var args = [];
        if (!isOp(')')) {
          for (;;) {
            if (isOp(',')) { args.push({ t: 'missing' }); next(); continue; }
            if (isOp(')')) { args.push({ t: 'missing' }); break; }
            args.push(cmp());
            if (isOp(',')) { next(); if (isOp(')')) { args.push({ t: 'missing' }); break; } continue; }
            break;
          }
        }
        expect(')');
        return { t: 'call', name: t.v, args: args };
      }
      if (t.t === 'op' && t.v === '(') { var e = cmp(); expect(')'); return { t: 'paren', a: e }; }
      throw new FormulaError('Unexpected "' + (t.v != null ? t.v : t.t) + '"');
    }
    var ast = cmp();
    if (pos < toks.length) throw new FormulaError('Unexpected "' + (toks[pos].v != null ? toks[pos].v : toks[pos].t) + '"');
    return ast;
  }

  /* Structured reference spec, e.g. "@Qty", "@[Unit price]", "[#This Row],[Qty]", "#All", "[Col1]:[Col2]", "" */
  function unq(s) { return s.replace(/'(.)/g, '$1').trim(); }
  function parseSpec(spec) {
    spec = spec.trim();
    var out = { area: 'data', c1: null, c2: null };
    if (spec === '') return out;
    if (spec[0] === '@') {
      out.area = 'row';
      var rest = spec.slice(1).trim();
      if (rest[0] === '[') rest = rest.slice(1, -1);
      if (rest) out.c1 = out.c2 = unq(rest);
      return out;
    }
    if (spec[0] !== '[') {
      if (spec[0] === '#') out.area = spec.slice(1).toLowerCase().replace(/\s+/g, '');
      else out.c1 = out.c2 = unq(spec);
      if (out.area === 'thisrow') out.area = 'row';
      return out;
    }
    // [..],[..] or [..]:[..]
    var parts = [], depth = 0, cur = '';
    for (var i = 0; i < spec.length; i++) {
      var ch = spec[i];
      if (ch === "'") { cur += ch + (spec[i + 1] || ''); i++; continue; }
      if (ch === '[') { depth++; if (depth === 1) { cur = ''; continue; } }
      if (ch === ']') { depth--; if (depth === 0) { parts.push(cur); continue; } }
      if (depth === 0) { if (ch === ':') parts.push(':'); continue; }
      cur += ch;
    }
    var cols = [];
    for (var p = 0; p < parts.length; p++) {
      var x = parts[p];
      if (x === ':') continue;
      if (x[0] === '#') {
        var a = x.slice(1).toLowerCase().replace(/\s+/g, '');
        out.area = a === 'thisrow' ? 'row' : a;
      } else cols.push(unq(x));
    }
    if (cols.length) { out.c1 = cols[0]; out.c2 = cols[cols.length - 1]; }
    return out;
  }
  SE.parseFormula = parseFormula; SE.tokenize = tokenize; SE.FormulaError = FormulaError;

  /* ------------------------------------------------------------------------------------------ ranges */
  function Rng(wb, sheet, r1, c1, r2, c2) { this.wb = wb; this.sheet = sheet; this.r1 = r1; this.c1 = c1; this.r2 = r2; this.c2 = c2; }
  Rng.prototype.rows = function () { return this.r2 - this.r1 + 1; };
  Rng.prototype.cols = function () { return this.c2 - this.c1 + 1; };
  Rng.prototype.get = function (i, j) { return this.wb.value(this.sheet, this.r1 + i, this.c1 + j); };
  /* Whole-column ranges are clipped to the rows that have data. */
  Rng.prototype.clip = function () {
    var maxR = this.wb.maxRow(this.sheet), maxC = this.wb.maxCol(this.sheet);
    return new Rng(this.wb, this.sheet, this.r1, this.c1, Math.min(this.r2, Math.max(maxR, this.r1)), Math.min(this.c2, Math.max(maxC, this.c1)));
  };
  Rng.prototype.each = function (fn) {
    var c = this.clip();
    for (var r = c.r1; r <= c.r2; r++) for (var k = c.c1; k <= c.c2; k++) fn(this.wb.value(this.sheet, r, k), r, k);
  };
  Rng.prototype.matrix = function () {
    var c = this.clip(), out = [];
    for (var r = c.r1; r <= c.r2; r++) { var row = []; for (var k = c.c1; k <= c.c2; k++) row.push(this.wb.value(this.sheet, r, k)); out.push(row); }
    return out;
  };
  Rng.prototype.address = function () { return addr(this.r1, this.c1) + (this.r1 === this.r2 && this.c1 === this.c2 ? '' : ':' + addr(this.r2, this.c2)); };
  SE.Rng = Rng;

  function isRng(v) { return v instanceof Rng; }
  function matrixOf(v) {
    if (isRng(v)) return v.matrix();
    if (Array.isArray(v)) return Array.isArray(v[0]) ? v : [v];
    return [[v]];
  }
  function flat(args, opts) {
    var out = [];
    args.forEach(function (a) {
      if (isRng(a)) a.each(function (v) { out.push(v); });
      else if (Array.isArray(a)) matrixOf(a).forEach(function (r) { r.forEach(function (v) { out.push(v); }); });
      else out.push(opts && opts.direct ? { direct: a } : a);
    });
    return out;
  }
  /* Numbers in ranges count; text and blanks in ranges are skipped. Direct arguments are converted. */
  function nums(args) {
    var out = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (isRng(a) || Array.isArray(a)) {
        var vals = flat([a]);
        for (var j = 0; j < vals.length; j++) { var v = vals[j]; if (isErr(v)) throw v; if (typeof v === 'number') out.push(v); }
      } else {
        if (a == null) continue;
        var n = toNum(a); if (isErr(n)) throw n; out.push(n);
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------------------------------ criteria (COUNTIF etc.) */
  function wildRe(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '~' && i + 1 < s.length) { out += s[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
      out += ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + out + '$', 'i');
  }
  function criteria(c) {
    if (isRng(c)) c = c.get(0, 0);
    if (typeof c === 'number' || typeof c === 'boolean') return function (v) { return v === c || (typeof c === 'number' && typeof v === 'string' && toNum(v) === c); };
    var s = toStr(c), m = /^(<=|>=|<>|=|<|>)?(.*)$/.exec(s), op = m[1] || '=', rhs = m[2];
    var n = rhs === '' ? null : toNum(rhs), isN = typeof n === 'number';
    var re = /[*?]/.test(rhs) ? wildRe(rhs) : null;
    return function (v) {
      if (isErr(v)) return false;
      if (op === '=' || op === '<>') {
        var eq;
        if (rhs === '') eq = v == null || v === '';
        else if (isN && typeof v === 'number') eq = v === n;
        else if (re) eq = typeof v === 'string' && re.test(v);
        else eq = v != null && toStr(v).toLowerCase() === rhs.toLowerCase();
        return op === '=' ? eq : !eq;
      }
      if (isN) { if (typeof v !== 'number') return false; return op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : v >= n; }
      if (typeof v !== 'string') return false;
      var a = v.toLowerCase(), b = rhs.toLowerCase();
      return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
    };
  }
  SE.criteria = criteria;

  /* Excel comparison: numbers < text < booleans; text ignores case; blank is 0 or "" */
  function compare(a, b) {
    if (a == null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;  // an empty cell is 0 or ""; an empty text is only ""
    if (b == null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
    var rank = function (v) { return typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2; };
    var ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (ra === 1) { a = a.toLowerCase(); b = b.toLowerCase(); }
    if (ra === 2) { a = a ? 1 : 0; b = b ? 1 : 0; }
    return a < b ? -1 : a > b ? 1 : 0;
  }
  SE.compare = compare;

  /* ------------------------------------------------------------------------------------------ functions */
  var FN = {};
  SE.FN = FN;
  function def(names, f, lazy) { names.split(' ').forEach(function (n) { FN[n] = f; if (lazy) f.lazy = true; }); }
  function argN(a, i, d) { return a.length > i && a[i] !== undefined && a[i] !== MISSING ? a[i] : d; }
  var MISSING = { missing: true };
  function num1(v) { if (isRng(v)) v = scalarOf(v); var n = toNum(v); if (isErr(n)) throw n; return n; }
  function str1(v) { if (isRng(v)) v = scalarOf(v); if (isErr(v)) throw v; return toStr(v); }
  function bool1(v) { if (isRng(v)) v = scalarOf(v); var b = toBool(v); if (isErr(b)) throw b; return b; }
  var CTX = null;  // the cell being calculated (for implicit intersection, ROW(), [@Col])
  function scalarOf(v) {
    if (!isRng(v)) { if (Array.isArray(v)) return matrixOf(v)[0][0]; return v; }
    if (v.r1 === v.r2 && v.c1 === v.c2) return v.get(0, 0);
    if (CTX && v.sheet === CTX.sheet) {
      if (v.c1 === v.c2 && CTX.row >= v.r1 && CTX.row <= v.r2) return v.wb.value(v.sheet, CTX.row, v.c1);
      if (v.r1 === v.r2 && CTX.col >= v.c1 && CTX.col <= v.c2) return v.wb.value(v.sheet, v.r1, CTX.col);
    }
    return ERR.value;
  }
  SE.scalarOf = scalarOf;
  function roundTo(n, d) { var f = Math.pow(10, d); var x = Math.abs(n) * f; x = Math.round(+(x.toFixed(9))); return (n < 0 ? -x : x) / f; }

  def('SUM', function (a) { return nums(a).reduce(function (s, x) { return s + x; }, 0); });
  def('PRODUCT', function (a) { return nums(a).reduce(function (s, x) { return s * x; }, 1); });
  def('AVERAGE', function (a) { var n = nums(a); if (!n.length) return ERR.div0; return n.reduce(function (s, x) { return s + x; }, 0) / n.length; });
  def('MIN', function (a) { var n = nums(a); return n.length ? Math.min.apply(null, n) : 0; });
  def('MAX', function (a) { var n = nums(a); return n.length ? Math.max.apply(null, n) : 0; });
  def('MEDIAN', function (a) { var n = nums(a).sort(function (x, y) { return x - y; }); if (!n.length) return ERR.num; var h = Math.floor(n.length / 2); return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2; });
  def('COUNT', function (a) { return flat(a).filter(function (v) { return typeof v === 'number'; }).length; });
  def('COUNTA', function (a) { return flat(a).filter(function (v) { return v != null && v !== ''; }).length; });
  def('COUNTBLANK', function (a) { return flat(a).filter(function (v) { return v == null || v === ''; }).length; });
  def('STDEV STDEV.S', function (a) { var n = nums(a); if (n.length < 2) return ERR.div0; var m = n.reduce(function (s, x) { return s + x; }, 0) / n.length; return Math.sqrt(n.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (n.length - 1)); });
  def('STDEVP STDEV.P', function (a) { var n = nums(a); if (!n.length) return ERR.div0; var m = n.reduce(function (s, x) { return s + x; }, 0) / n.length; return Math.sqrt(n.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / n.length); });
  def('LARGE', function (a) { var n = nums([a[0]]).sort(function (x, y) { return y - x; }), k = num1(a[1]); return k >= 1 && k <= n.length ? n[Math.ceil(k) - 1] : ERR.num; });
  def('SMALL', function (a) { var n = nums([a[0]]).sort(function (x, y) { return x - y; }), k = num1(a[1]); return k >= 1 && k <= n.length ? n[Math.ceil(k) - 1] : ERR.num; });
  def('RANK RANK.EQ', function (a) { var v = num1(a[0]), n = nums([a[1]]), asc = argN(a, 2, 0) && num1(a[2]); var r = 1; n.forEach(function (x) { if (asc ? x < v : x > v) r++; }); return n.indexOf(v) < 0 ? ERR.na : r; });
  def('ROUND', function (a) { return roundTo(num1(a[0]), num1(argN(a, 1, 0))); });
  def('ROUNDUP', function (a) { var n = num1(a[0]), f = Math.pow(10, num1(argN(a, 1, 0))); return (n < 0 ? -1 : 1) * Math.ceil(+(Math.abs(n) * f).toFixed(9)) / f; });
  def('ROUNDDOWN TRUNC', function (a) { var n = num1(a[0]), f = Math.pow(10, num1(argN(a, 1, 0))); return (n < 0 ? -1 : 1) * Math.floor(+(Math.abs(n) * f).toFixed(9)) / f; });
  def('MROUND', function (a) { var n = num1(a[0]), m = num1(a[1]); return m === 0 ? 0 : roundTo(n / m, 0) * m; });
  def('CEILING CEILING.MATH', function (a) { var n = num1(a[0]), s = num1(argN(a, 1, 1)); return s === 0 ? 0 : Math.ceil(n / s) * s; });
  def('FLOOR FLOOR.MATH', function (a) { var n = num1(a[0]), s = num1(argN(a, 1, 1)); return s === 0 ? 0 : Math.floor(n / s) * s; });
  def('INT', function (a) { return Math.floor(num1(a[0])); });
  def('ABS', function (a) { return Math.abs(num1(a[0])); });
  def('SIGN', function (a) { return Math.sign(num1(a[0])); });
  def('MOD', function (a) { var n = num1(a[0]), d = num1(a[1]); if (d === 0) return ERR.div0; var m = n % d; return m && (m < 0) !== (d < 0) ? m + d : m; });
  def('POWER', function (a) { return Math.pow(num1(a[0]), num1(a[1])); });
  def('SQRT', function (a) { var n = num1(a[0]); return n < 0 ? ERR.num : Math.sqrt(n); });
  def('EXP', function (a) { return Math.exp(num1(a[0])); });
  def('LN', function (a) { var n = num1(a[0]); return n <= 0 ? ERR.num : Math.log(n); });
  def('LOG', function (a) { var n = num1(a[0]), b = num1(argN(a, 1, 10)); return n <= 0 ? ERR.num : b === 10 ? Math.log10(n) : b === 2 ? Math.log2(n) : Math.log(n) / Math.log(b); });
  def('LOG10', function (a) { var n = num1(a[0]); return n <= 0 ? ERR.num : Math.log10(n); });
  def('PI', function () { return Math.PI; });
  def('RAND', function () { return Math.random(); });
  def('RANDBETWEEN', function (a) { var lo = Math.ceil(num1(a[0])), hi = Math.floor(num1(a[1])); return lo + Math.floor(Math.random() * (hi - lo + 1)); });
  def('SUMPRODUCT', function (a) {
    var ms = a.map(matrixOf), rows = ms[0].length, cols = ms[0][0].length, s = 0;
    for (var i = 0; i < rows; i++) for (var j = 0; j < cols; j++) {
      var p = 1;
      for (var k = 0; k < ms.length; k++) { var v = (ms[k][i] || [])[j]; if (isErr(v)) return v; p *= typeof v === 'number' ? v : 0; }  // TRUE and text count as 0 here, as in Excel
      s += p;
    }
    return s;
  });
  function ifsCore(a, start, rangeArg) {
    // pairs (range, criterion) from `start`; returns list of [i, j] positions that match all
    var pairs = [];
    for (var i = start; i + 1 < a.length; i += 2) pairs.push([matrixOf(a[i]), criteria(a[i + 1])]);
    var base = rangeArg != null ? matrixOf(rangeArg) : pairs[0][0], out = [];
    for (var r = 0; r < base.length; r++) for (var c = 0; c < base[r].length; c++) {
      if (pairs.every(function (p) { return p[0][r] && p[1](p[0][r][c]); })) out.push([r, c]);
    }
    return { base: base, hits: out };
  }
  def('COUNTIF', function (a) { var f = criteria(a[1]); return flat([a[0]]).filter(f).length; });
  def('COUNTIFS', function (a) { return ifsCore(a, 0).hits.length; });
  def('SUMIF', function (a) {
    var f = criteria(a[1]), test = matrixOf(a[0]), sum = matrixOf(argN(a, 2, a[0])), s = 0;
    for (var r = 0; r < test.length; r++) for (var c = 0; c < test[r].length; c++) if (f(test[r][c])) { var v = (sum[r] || [])[c]; if (typeof v === 'number') s += v; }
    return s;
  });
  def('SUMIFS', function (a) { var x = ifsCore(a, 1, a[0]); return x.hits.reduce(function (s, p) { var v = x.base[p[0]][p[1]]; return s + (typeof v === 'number' ? v : 0); }, 0); });
  def('AVERAGEIF', function (a) {
    var f = criteria(a[1]), test = matrixOf(a[0]), sum = matrixOf(argN(a, 2, a[0])), s = 0, n = 0;
    for (var r = 0; r < test.length; r++) for (var c = 0; c < test[r].length; c++) if (f(test[r][c])) { var v = (sum[r] || [])[c]; if (typeof v === 'number') { s += v; n++; } }
    return n ? s / n : ERR.div0;
  });
  def('AVERAGEIFS', function (a) { var x = ifsCore(a, 1, a[0]); var v = x.hits.map(function (p) { return x.base[p[0]][p[1]]; }).filter(function (q) { return typeof q === 'number'; }); return v.length ? v.reduce(function (s, q) { return s + q; }, 0) / v.length : ERR.div0; });
  def('MAXIFS', function (a) { var x = ifsCore(a, 1, a[0]); var v = x.hits.map(function (p) { return x.base[p[0]][p[1]]; }).filter(function (q) { return typeof q === 'number'; }); return v.length ? Math.max.apply(null, v) : 0; });
  def('MINIFS', function (a) { var x = ifsCore(a, 1, a[0]); var v = x.hits.map(function (p) { return x.base[p[0]][p[1]]; }).filter(function (q) { return typeof q === 'number'; }); return v.length ? Math.min.apply(null, v) : 0; });

  // logic (lazy: they get [node, ...] and evaluate what they need)
  def('IF', function (a, ev) {
    var c = scalarOf(ev(a[0])); if (isErr(c)) return c;
    var b = toBool(c); if (isErr(b)) return b;
    if (b) return a.length > 1 && a[1].t !== 'missing' ? ev(a[1]) : (a.length > 1 ? 0 : true);
    return a.length > 2 ? (a[2].t === 'missing' ? 0 : ev(a[2])) : false;
  }, true);
  def('IFERROR', function (a, ev) { var v; try { v = ev(a[0]); if (isRng(v)) v = scalarOf(v); } catch (e) { v = ERR.value; } return isErr(v) ? ev(a[1]) : v; }, true);
  def('IFNA', function (a, ev) { var v = ev(a[0]); if (isRng(v)) v = scalarOf(v); return isErr(v) && v.code === '#N/A' ? ev(a[1]) : v; }, true);
  def('IFS', function (a, ev) { for (var i = 0; i + 1 < a.length; i += 2) { var c = scalarOf(ev(a[i])); if (isErr(c)) return c; if (toBool(c) === true) return ev(a[i + 1]); } return ERR.na; }, true);
  def('SWITCH', function (a, ev) {
    var v = scalarOf(ev(a[0])), i = 1;
    for (; i + 1 < a.length; i += 2) { if (compare(v, scalarOf(ev(a[i]))) === 0) return ev(a[i + 1]); }
    return i < a.length ? ev(a[i]) : ERR.na;
  }, true);
  def('CHOOSE', function (a, ev) { var i = Math.floor(num1(ev(a[0]))); return i >= 1 && i < a.length ? ev(a[i]) : ERR.value; }, true);
  def('AND', function (a) { var vals = flat(a).filter(function (v) { return v != null && v !== ''; }); for (var i = 0; i < vals.length; i++) { var b = toBool(vals[i]); if (isErr(b)) { if (typeof vals[i] === 'string') continue; return b; } if (!b) return false; } return true; });
  def('OR', function (a) { var vals = flat(a); for (var i = 0; i < vals.length; i++) { if (vals[i] == null || vals[i] === '' ) continue; var b = toBool(vals[i]); if (isErr(b)) { if (typeof vals[i] === 'string') continue; return b; } if (b) return true; } return false; });
  def('XOR', function (a) { return flat(a).filter(function (v) { return toBool(v) === true; }).length % 2 === 1; });
  def('NOT', function (a) { return !bool1(a[0]); });
  def('TRUE', function () { return true; });
  def('FALSE', function () { return false; });
  def('NA', function () { return ERR.na; });
  def('ISBLANK', function (a) { var v = isRng(a[0]) ? a[0].get(0, 0) : a[0]; return v == null || v === ''; });
  def('ISNUMBER', function (a) { return typeof scalarOf(a[0]) === 'number'; });
  def('ISTEXT', function (a) { return typeof scalarOf(a[0]) === 'string' && scalarOf(a[0]) !== ''; });
  def('ISNONTEXT', function (a) { return typeof scalarOf(a[0]) !== 'string'; });
  def('ISLOGICAL', function (a) { return typeof scalarOf(a[0]) === 'boolean'; });
  def('ISERROR ISERR', function (a) { return isErr(scalarOf(a[0])); });
  def('ISNA', function (a) { var v = scalarOf(a[0]); return isErr(v) && v.code === '#N/A'; });
  def('ISEVEN', function (a) { return Math.floor(num1(a[0])) % 2 === 0; });
  def('ISODD', function (a) { return Math.abs(Math.floor(num1(a[0])) % 2) === 1; });
  def('N', function (a) { var v = scalarOf(a[0]); return typeof v === 'number' ? v : v === true ? 1 : 0; });

  // text
  def('LEN', function (a) { return str1(a[0]).length; });
  def('LEFT', function (a) { return str1(a[0]).slice(0, num1(argN(a, 1, 1))); });
  def('RIGHT', function (a) { var s = str1(a[0]), n = num1(argN(a, 1, 1)); return n <= 0 ? '' : s.slice(-n); });
  def('MID', function (a) { var s = str1(a[0]), st = num1(a[1]), n = num1(a[2]); if (st < 1) return ERR.value; return s.substr(st - 1, n); });
  def('UPPER', function (a) { return str1(a[0]).toUpperCase(); });
  def('LOWER', function (a) { return str1(a[0]).toLowerCase(); });
  def('PROPER', function (a) { return str1(a[0]).toLowerCase().replace(/(^|[^a-zÀ-￿])([a-zÀ-￿])/g, function (m, p, c) { return p + c.toUpperCase(); }); });
  def('TRIM', function (a) { return str1(a[0]).replace(/ +/g, ' ').trim(); });
  def('CLEAN', function (a) { return str1(a[0]).replace(/[\x00-\x1f]/g, ''); });
  def('CONCAT CONCATENATE', function (a) { return flat(a).map(function (v) { if (isErr(v)) throw v; return toStr(v); }).join(''); });
  def('TEXTJOIN', function (a) {
    var sep = str1(a[0]), skip = bool1(a[1]);
    var vals = flat(a.slice(2)).filter(function (v) { return !(skip && (v == null || v === '')); });
    return vals.map(function (v) { if (isErr(v)) throw v; return toStr(v); }).join(sep);
  });
  def('REPT', function (a) { var n = Math.floor(num1(a[1])); return n < 0 ? ERR.value : new Array(n + 1).join(str1(a[0])); });
  def('SUBSTITUTE', function (a) {
    var s = str1(a[0]), o = str1(a[1]), nw = str1(a[2]), inst = argN(a, 3, null);
    if (!o) return s;
    if (inst == null) return s.split(o).join(nw);
    var k = num1(inst), idx = -1;
    for (var i = 0; i < k; i++) { idx = s.indexOf(o, idx + 1); if (idx < 0) return s; }
    return s.slice(0, idx) + nw + s.slice(idx + o.length);
  });
  def('REPLACE', function (a) { var s = str1(a[0]), st = num1(a[1]), n = num1(a[2]); return s.slice(0, st - 1) + str1(a[3]) + s.slice(st - 1 + n); });
  def('FIND', function (a) { var f = str1(a[0]), s = str1(a[1]), st = num1(argN(a, 2, 1)); var i = s.indexOf(f, st - 1); return i < 0 ? ERR.value : i + 1; });
  def('SEARCH', function (a) {
    var f = str1(a[0]), s = str1(a[1]), st = num1(argN(a, 2, 1));
    var re = /[*?]/.test(f) ? new RegExp(wildRe(f).source.slice(1, -1), 'i') : null;
    if (re) { var m = re.exec(s.slice(st - 1)); return m ? m.index + st : ERR.value; }
    var i = s.toLowerCase().indexOf(f.toLowerCase(), st - 1); return i < 0 ? ERR.value : i + 1;
  });
  def('EXACT', function (a) { return str1(a[0]) === str1(a[1]); });
  def('VALUE', function (a) { var v = scalarOf(a[0]); if (typeof v === 'number') return v; var n = toNum(v); return n; });
  def('NUMBERVALUE', function (a) { var t = str1(a[0]).replace(/\s/g, ''), d = str1(argN(a, 1, '.'))[0], g = str1(argN(a, 2, ','))[0], per = /%*$/.exec(t)[0].length; t = t.slice(0, t.length - per).split(g).join('').replace(d, '.'); if (t === '') return 0; return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? +t / Math.pow(100, per) : ERR.value; });
  def('TEXT', function (a) { var v = scalarOf(a[0]); if (isErr(v)) return v; var f = str1(a[1]); if (typeof v === 'string') { var n = toNum(v); if (typeof n === 'number') v = n; } return formatValue(v, f); });
  def('FIXED', function (a) { var d = num1(argN(a, 1, 2)); return formatValue(num1(a[0]), d > 0 ? '#,##0.' + new Array(d + 1).join('0') : '#,##0'); });
  def('DOLLAR', function (a) { var d = num1(argN(a, 1, 2)); return formatValue(num1(a[0]), '$#,##0' + (d > 0 ? '.' + new Array(d + 1).join('0') : '')); });
  def('CHAR', function (a) { return String.fromCharCode(num1(a[0])); });
  def('CODE', function (a) { var s = str1(a[0]); return s ? s.charCodeAt(0) : ERR.value; });
  def('T', function (a) { var v = scalarOf(a[0]); return typeof v === 'string' ? v : ''; });
  def('TEXTBEFORE', function (a) { var s = str1(a[0]), d = str1(a[1]), i = s.indexOf(d); return i < 0 ? ERR.na : s.slice(0, i); });
  def('TEXTAFTER', function (a) { var s = str1(a[0]), d = str1(a[1]), i = s.indexOf(d); return i < 0 ? ERR.na : s.slice(i + d.length); });

  // dates
  def('TODAY', function () { return todaySerial(); });
  def('NOW', function () { return nowSerial(); });
  def('DATE', function (a) {
    var y = Math.floor(num1(a[0])), m = Math.floor(num1(a[1])), d = Math.floor(num1(a[2]));
    if (y < 1900) y += 1900;
    var dt = new Date(Date.UTC(y, m - 1, 1));
    return dateToSerial(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) + d - 1;
  });
  def('TIME', function (a) { return ((num1(a[0]) * 3600 + num1(a[1]) * 60 + num1(a[2])) / 86400) % 1; });
  def('YEAR', function (a) { return serialToParts(num1(a[0])).y; });
  def('MONTH', function (a) { return serialToParts(num1(a[0])).m; });
  def('DAY', function (a) { return serialToParts(num1(a[0])).d; });
  def('HOUR', function (a) { return serialToParts(num1(a[0])).H; });
  def('MINUTE', function (a) { return serialToParts(num1(a[0])).M; });
  def('SECOND', function (a) { return serialToParts(num1(a[0])).S; });
  def('WEEKDAY', function (a) {
    var dow = serialToParts(num1(a[0])).dow, t = num1(argN(a, 1, 1));
    if (t === 2) return dow === 0 ? 7 : dow; if (t === 3) return dow === 0 ? 6 : dow - 1; return dow + 1;
  });
  def('WEEKNUM', function (a) { var p = serialToParts(num1(a[0])); var jan1 = dateToSerial(p.y, 1, 1); var d1 = serialToParts(jan1).dow; return Math.floor((num1(a[0]) - jan1 + d1) / 7) + 1; });
  def('EDATE', function (a) { var p = serialToParts(num1(a[0])), m = p.m - 1 + Math.floor(num1(a[1])); var y = p.y + Math.floor(m / 12); m = ((m % 12) + 12) % 12; var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return dateToSerial(y, m + 1, Math.min(p.d, last)); });
  def('EOMONTH', function (a) { var p = serialToParts(num1(a[0])), m = p.m - 1 + Math.floor(num1(a[1])); var y = p.y + Math.floor(m / 12); m = ((m % 12) + 12) % 12; return dateToSerial(y, m + 2, 1) - 1; });
  def('DATEDIF', function (a) {
    var s = num1(a[0]), e = num1(a[1]), u = str1(a[2]).toUpperCase();
    if (s > e) return ERR.num;
    var ps = serialToParts(s), pe = serialToParts(e);
    var months = (pe.y - ps.y) * 12 + (pe.m - ps.m) - (pe.d < ps.d ? 1 : 0);
    if (u === 'D') return Math.floor(e) - Math.floor(s);
    if (u === 'M') return months;
    if (u === 'Y') return Math.floor(months / 12);
    if (u === 'YM') return months % 12;
    if (u === 'MD') return pe.d >= ps.d ? pe.d - ps.d : pe.d + new Date(Date.UTC(pe.y, pe.m - 1, 0)).getUTCDate() - ps.d;
    if (u === 'YD') { var t = dateToSerial(pe.y, ps.m, ps.d); if (t > e) t = dateToSerial(pe.y - 1, ps.m, ps.d); return Math.floor(e - t); }
    return ERR.num;
  });
  def('DAYS', function (a) { return Math.floor(num1(a[0])) - Math.floor(num1(a[1])); });
  def('NETWORKDAYS', function (a) {
    var s = Math.floor(num1(a[0])), e = Math.floor(num1(a[1])), sign = 1;
    if (s > e) { var t = s; s = e; e = t; sign = -1; }
    var hol = a.length > 2 ? nums([a[2]]).map(Math.floor) : [], n = 0;
    for (var d = s; d <= e; d++) { var w = serialToParts(d).dow; if (w !== 0 && w !== 6 && hol.indexOf(d) < 0) n++; }
    return n * sign;
  });
  def('WORKDAY', function (a) {
    var d = Math.floor(num1(a[0])), n = Math.floor(num1(a[1])), step = n < 0 ? -1 : 1, hol = a.length > 2 ? nums([a[2]]).map(Math.floor) : [];
    while (n !== 0) { d += step; var w = serialToParts(d).dow; if (w !== 0 && w !== 6 && hol.indexOf(d) < 0) n -= step; }
    return d;
  });
  def('DATEVALUE', function (a) { var v = toNum(str1(a[0])); return typeof v === 'number' ? Math.floor(v) : ERR.value; });
  function days360(s, e, eu) {
    var a = serialToParts(s), b = serialToParts(e), d1 = a.d, d2 = b.d, lastFeb = function (p) { return p.m === 2 && p.d === serialToParts(dateToSerial(p.y, 3, 0)).d; };
    if (eu) { d1 = Math.min(d1, 30); d2 = Math.min(d2, 30); }
    else { if (lastFeb(a)) { if (lastFeb(b)) d2 = 30; d1 = 30; } if (d2 === 31 && d1 >= 30) d2 = 30; if (d1 === 31) d1 = 30; }
    return (b.y - a.y) * 360 + (b.m - a.m) * 30 + d2 - d1;
  }
  def('DAYS360', function (a) {
    var s = Math.floor(num1(a[0])), e = Math.floor(num1(a[1])), eu = a.length > 2 && bool1(a[2]), x = serialToParts(s), y = serialToParts(e), d1 = x.d, d2 = y.d;
    if (eu) return days360(s, e, true);
    if (d1 === serialToParts(dateToSerial(x.y, x.m + 1, 0)).d) d1 = 30;
    if (d2 === serialToParts(dateToSerial(y.y, y.m + 1, 0)).d && d2 !== 30 && y.m !== 2) { if (d1 < 30) return (y.y - x.y) * 360 + (y.m + 1 - x.m) * 30 + 1 - d1; d2 = 30; }
    return (y.y - x.y) * 360 + (y.m - x.m) * 30 + d2 - d1;
  });
  def('YEARFRAC', function (a) {
    var s = Math.floor(num1(a[0])), e = Math.floor(num1(a[1])), b = num1(argN(a, 2, 0)); if (s > e) { var t = s; s = e; e = t; }
    if (b === 0 || b === 4) return days360(s, e, b === 4) / 360;
    if (b === 2) return (e - s) / 360;
    if (b === 3) return (e - s) / 365;
    if (b !== 1) return ERR.num;
    var x = serialToParts(s), y = serialToParts(e), leap = function (n) { return (n % 4 === 0 && n % 100 !== 0) || n % 400 === 0; }, len;
    if (y.y === x.y || (y.y === x.y + 1 && (x.m > y.m || (x.m === y.m && x.d >= y.d)))) {
      if (x.y === y.y) len = leap(x.y) ? 366 : 365;
      else len = (leap(x.y) && s <= dateToSerial(x.y, 2, 29)) || (leap(y.y) && e >= dateToSerial(y.y, 2, 29)) ? 366 : 365;
    } else len = (dateToSerial(y.y + 1, 1, 1) - dateToSerial(x.y, 1, 1)) / (y.y - x.y + 1);
    return (e - s) / len;
  });
  def('ISOWEEKNUM', function (a) { var n = Math.floor(num1(a[0])), w = (serialToParts(n).dow + 6) % 7, th = n - w + 3, y = serialToParts(th).y; return Math.floor((th - dateToSerial(y, 1, 1)) / 7) + 1; });
  def('TIMEVALUE', function (a) { var v = SE.parseInput(str1(a[0]), 'h:mm'); return typeof v === 'number' ? v % 1 : ERR.value; });

  // lookup
  function lookupIndex(v, list, mode) {
    // mode 0: exact (wildcards for text), 1: largest <= v (sorted asc), -1: smallest >= v (sorted desc)
    if (mode === 0) {
      var re = typeof v === 'string' && /[*?~]/.test(v) ? wildRe(v) : null;
      for (var i = 0; i < list.length; i++) {
        var x = list[i];
        if (re ? typeof x === 'string' && re.test(x) : (x != null && x !== '' && compare(x, v) === 0 && typeof x === typeof v) || (typeof x === 'string' && typeof v === 'string' && x.toLowerCase() === v.toLowerCase())) return i;
      }
      return -1;
    }
    var best = -1;
    for (var j = 0; j < list.length; j++) {
      var y = list[j];
      if (y == null || y === '' || typeof y !== typeof v) continue;
      var c = compare(y, v);
      if (mode === 1) { if (c <= 0) best = j; else break; } else { if (c >= 0) best = j; else break; }
    }
    return best;
  }
  def('VLOOKUP', function (a) {
    var v = scalarOf(a[0]); if (isErr(v)) return v;
    var m = matrixOf(a[1]), col = Math.floor(num1(a[2])), approx = a.length > 3 ? bool1(a[3]) : true;
    if (col < 1 || (m[0] && col > m[0].length)) return ERR.ref;
    var i = lookupIndex(v, m.map(function (r) { return r[0]; }), approx ? 1 : 0);
    return i < 0 ? ERR.na : m[i][col - 1];
  });
  def('HLOOKUP', function (a) {
    var v = scalarOf(a[0]); if (isErr(v)) return v;
    var m = matrixOf(a[1]), row = Math.floor(num1(a[2])), approx = a.length > 3 ? bool1(a[3]) : true;
    if (row < 1 || row > m.length) return ERR.ref;
    var i = lookupIndex(v, m[0], approx ? 1 : 0);
    return i < 0 ? ERR.na : m[row - 1][i];
  });
  def('MATCH', function (a) {
    var v = scalarOf(a[0]); if (isErr(v)) return v;
    if (isErr(a[1])) return a[1];
    var m = matrixOf(a[1]), list = m.length === 1 ? m[0] : m.map(function (r) { return r[0]; });
    var t = a.length > 2 ? num1(a[2]) : 1;
    var i = lookupIndex(v, list, t === 0 ? 0 : t > 0 ? 1 : -1);
    return i < 0 ? ERR.na : i + 1;
  });
  def('XMATCH', function (a) {
    var v = scalarOf(a[0]); var m = matrixOf(a[1]), list = m.length === 1 ? m[0] : m.map(function (r) { return r[0]; });
    var i = lookupIndex(v, list, 0); return i < 0 ? ERR.na : i + 1;
  });
  def('INDEX', function (a) {
    var src = a[0], r = Math.floor(num1(argN(a, 1, 0))), c = Math.floor(num1(argN(a, 2, 0)));
    if (isRng(src)) {
      var cl = src;
      if (cl.rows() === 1 && a.length === 2) { c = r; r = 1; }
      if (r === 0 && c === 0) return src;
      if (r === 0) return new Rng(src.wb, src.sheet, src.r1, src.c1 + c - 1, src.r2, src.c1 + c - 1);
      if (c === 0) { if (src.cols() === 1) return src.wb.value(src.sheet, src.r1 + r - 1, src.c1); return new Rng(src.wb, src.sheet, src.r1 + r - 1, src.c1, src.r1 + r - 1, src.c2); }
      if (r > src.rows() || c > src.cols()) return ERR.ref;
      return new Rng(src.wb, src.sheet, src.r1 + r - 1, src.c1 + c - 1, src.r1 + r - 1, src.c1 + c - 1);
    }
    var m = matrixOf(src);
    if (m.length === 1 && a.length === 2) return m[0][r - 1] !== undefined ? m[0][r - 1] : ERR.ref;
    var row = m[(r || 1) - 1]; if (!row) return ERR.ref;
    var x = row[(c || 1) - 1]; return x === undefined ? ERR.ref : x;
  });
  def('XLOOKUP', function (a) {
    var v = scalarOf(a[0]); if (isErr(v)) return v;
    var lm = matrixOf(a[1]), vertical = lm.length > 1 || (lm[0] && lm[0].length === 1);
    var list = vertical ? lm.map(function (r) { return r[0]; }) : lm[0];
    var mode = a.length > 4 && a[4] !== MISSING ? num1(a[4]) : 0, i = -1;
    if (mode === 0 || mode === 2) i = lookupIndex(v, list, 0);
    else {
      var best = -1;
      for (var k = 0; k < list.length; k++) {
        var c = compare(list[k], v);
        if (c === 0) { best = k; break; }
        if (mode === -1 && c < 0 && (best < 0 || compare(list[k], list[best]) > 0)) best = k;
        if (mode === 1 && c > 0 && (best < 0 || compare(list[k], list[best]) < 0)) best = k;
      }
      i = best;
    }
    if (a.length > 5 && a[5] !== MISSING && num1(a[5]) === -1) {
      for (var q = list.length - 1; q >= 0; q--) if (compare(list[q], v) === 0) { i = q; break; }
    }
    if (i < 0) return a.length > 3 && a[3] !== MISSING ? scalarOf(a[3]) : ERR.na;
    var rm = matrixOf(a[2]);
    if (isRng(a[2])) {
      var R = a[2];
      if (vertical) return R.cols() === 1 ? R.wb.value(R.sheet, R.r1 + i, R.c1) : new Rng(R.wb, R.sheet, R.r1 + i, R.c1, R.r1 + i, R.c2);
      return R.rows() === 1 ? R.wb.value(R.sheet, R.r1, R.c1 + i) : new Rng(R.wb, R.sheet, R.r1, R.c1 + i, R.r2, R.c1 + i);
    }
    return vertical ? (rm[i] || [])[0] : rm[0][i];
  });
  def('LOOKUP', function (a) {
    var v = scalarOf(a[0]), lm = matrixOf(a[1]);
    var vertical = lm.length >= (lm[0] || []).length, list = vertical ? lm.map(function (r) { return r[0]; }) : lm[0];
    var i = lookupIndex(v, list, 1); if (i < 0) return ERR.na;
    if (a.length > 2) { var rm = matrixOf(a[2]); return rm.length > 1 ? rm[i][0] : rm[0][i]; }
    return vertical ? lm[i][lm[i].length - 1] : lm[lm.length - 1][i];
  });
  def('ROW', function (a) { if (a.length && isRng(a[0])) return a[0].r1; return CTX ? CTX.row : 1; });
  def('COLUMN', function (a) { if (a.length && isRng(a[0])) return a[0].c1; return CTX ? CTX.col : 1; });
  def('ROWS', function (a) { return isRng(a[0]) ? a[0].clip().rows() : matrixOf(a[0]).length; });
  def('COLUMNS', function (a) { return isRng(a[0]) ? a[0].cols() : matrixOf(a[0])[0].length; });
  def('OFFSET', function (a) {
    var b = a[0]; if (!isRng(b)) return ERR.value;
    var r = num1(a[1]), c = num1(a[2]), h = a.length > 3 && a[3] !== MISSING ? num1(a[3]) : b.rows(), w = a.length > 4 && a[4] !== MISSING ? num1(a[4]) : b.cols();
    if (b.r1 + r < 1 || b.c1 + c < 1) return ERR.ref;
    return new Rng(b.wb, b.sheet, b.r1 + r, b.c1 + c, b.r1 + r + h - 1, b.c1 + c + w - 1);
  });
  def('INDIRECT', function (a) { var s = str1(a[0]); var r = CTX && CTX.wb ? CTX.wb.refFromText(s, CTX.sheet) : null; return r || ERR.ref; });
  def('ADDRESS', function (a) { var r = num1(a[0]), c = num1(a[1]), t = num1(argN(a, 2, 1)); var ac = t === 1 || t === 3 ? '$' : '', ar = t === 1 || t === 2 ? '$' : ''; return ac + colLetters(c) + ar + r; });
  def('UNIQUE', function (a) { var seen = {}, out = []; flat([a[0]]).forEach(function (v) { var k = typeof v + ':' + toStr(v).toLowerCase(); if (v != null && v !== '' && !seen[k]) { seen[k] = 1; out.push([v]); } }); return out.length ? out : ERR.calc; });
  def('FILTER', function (a) {
    var m = matrixOf(a[0]), inc = matrixOf(a[1]), out = [];
    for (var i = 0; i < m.length; i++) if (toBool((inc[i] || [])[0]) === true) out.push(m[i]);
    return out.length ? out : (a.length > 2 ? scalarOf(a[2]) : ERR.calc);
  });
  def('SORT', function (a) { var m = matrixOf(a[0]).slice(), ci = Math.floor(num1(argN(a, 1, 1))) - 1, ord = num1(argN(a, 2, 1)); m.sort(function (x, y) { return compare(x[ci], y[ci]) * ord; }); return m; });

  // finance
  /* (1 + r)^n - 1 without losing digits, the way the last places of a payment come out as in Excel */
  function grow(r, n) { return Math.expm1(n * Math.log1p(r)); }
  function pmtOf(r, n, pv, fv, t) { if (r === 0) return -(pv + fv) / n; var q = grow(r, n); return -r * (pv * (q + 1) + fv) / ((1 + r * t) * q); }
  function fvOf(r, n, pmt, pv, t) { if (r === 0) return -(pv + pmt * n); var q = grow(r, n); return -(pv * (q + 1) + pmt * (1 + r * t) * q / r); }
  function pvOf(r, n, pmt, fv, t) { if (r === 0) return -(fv + pmt * n); var q = grow(r, n); return -(fv + pmt * (1 + r * t) * q / r) / (q + 1); }
  def('PMT', function (a) { return pmtOf(num1(a[0]), num1(a[1]), num1(a[2]), num1(argN(a, 3, 0)), num1(argN(a, 4, 0))); });
  def('FV', function (a) { return fvOf(num1(a[0]), num1(a[1]), num1(a[2]), num1(argN(a, 3, 0)), num1(argN(a, 4, 0))); });
  def('PV', function (a) { return pvOf(num1(a[0]), num1(a[1]), num1(a[2]), num1(argN(a, 3, 0)), num1(argN(a, 4, 0))); });
  function ipmtOf(r, k, n, pv, fv, t) { if (t && k === 1) return 0; var p = pmtOf(r, n, pv, fv, t), i = fvOf(r, k - 1, p, pv, t) * r; return t ? i / (1 + r) : i; }
  def('IPMT', function (a) { var k = num1(a[1]), n = num1(a[2]); return k < 1 || k > n ? ERR.num : ipmtOf(num1(a[0]), k, n, num1(a[3]), num1(argN(a, 4, 0)), num1(argN(a, 5, 0))); });
  def('PPMT', function (a) { var r = num1(a[0]), k = num1(a[1]), n = num1(a[2]), pv = num1(a[3]), fv = num1(argN(a, 4, 0)), t = num1(argN(a, 5, 0)); return k < 1 || k > n ? ERR.num : pmtOf(r, n, pv, fv, t) - ipmtOf(r, k, n, pv, fv, t); });
  function cum(a, prin) { var r = num1(a[0]), n = num1(a[1]), pv = num1(a[2]), s = num1(a[3]), e = num1(a[4]), t = num1(a[5]), x = 0; if (r <= 0 || n <= 0 || pv <= 0 || s < 1 || e < s || e > n) return ERR.num; for (var k = s; k <= e; k++) { var i = ipmtOf(r, k, n, pv, 0, t); x += prin ? pmtOf(r, n, pv, 0, t) - i : i; } return x; }
  def('CUMIPMT', function (a) { return cum(a, false); });
  def('CUMPRINC', function (a) { return cum(a, true); });
  def('NPER', function (a) { var r = num1(a[0]), p = num1(a[1]), pv = num1(a[2]), fv = num1(argN(a, 3, 0)), t = num1(argN(a, 4, 0)); if (r === 0) return p === 0 ? ERR.num : -(pv + fv) / p; var z = p * (1 + r * t) / r, q = (z - fv) / (z + pv); return q > 0 ? Math.log(q) / Math.log1p(r) : ERR.num; });
  /* Where f crosses 0, near a first guess: Newton, then halving when that runs away. */
  function solve(f, guess) {
    var x = guess;
    for (var i = 0; i < 60; i++) { var y = f(x), h = 1e-7 * Math.max(1, Math.abs(x)), d = (f(x + h) - f(x - h)) / (2 * h), n = x - y / d; if (!isFinite(n) || n <= -1) break; if (Math.abs(n - x) < 1e-14 * Math.max(1, Math.abs(x))) return n; x = n; }
    if (isFinite(x) && x > -1 && Math.abs(f(x)) < 1e-7) return x;
    var prev = -0.9999, fp = f(prev);
    for (var g = -0.99; g < 10; g += g < 1 ? 0.01 : 0.1) { var fg = f(g); if (isFinite(fp) && isFinite(fg) && fp * fg <= 0) { var lo = prev, hi = g; for (var k = 0; k < 200; k++) { var mid = (lo + hi) / 2; if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid; } return (lo + hi) / 2; } prev = g; fp = fg; }
    return ERR.num;
  }
  def('RATE', function (a) { var n = num1(a[0]), p = num1(a[1]), pv = num1(a[2]), fv = num1(argN(a, 3, 0)), t = num1(argN(a, 4, 0)), v = solve(function (r) { return Math.abs(r) < 1e-12 ? pv + p * n + fv : -fvOf(r, n, p, pv, t) + fv; }, num1(argN(a, 5, 0.1))); return v; });
  def('IRR', function (a) { var v = nums([a[0]]); if (!v.some(function (x) { return x > 0; }) || !v.some(function (x) { return x < 0; })) return ERR.num; return solve(function (r) { return v.reduce(function (s, x, i) { return s + x / Math.pow(1 + r, i); }, 0); }, num1(argN(a, 1, 0.1))); });
  function dated(a, i) { var v = nums([a[i]]), d = nums([a[i + 1]]); return v.length === d.length && v.length ? { v: v, d: d } : null; }
  def('XNPV', function (a) { var r = num1(a[0]), x = dated(a, 1); return x ? x.v.reduce(function (s, v, i) { return s + v / Math.pow(1 + r, (x.d[i] - x.d[0]) / 365); }, 0) : ERR.num; });
  def('XIRR', function (a) { var x = dated(a, 0); if (!x || !x.v.some(function (v) { return v > 0; }) || !x.v.some(function (v) { return v < 0; })) return ERR.num; return solve(function (r) { return x.v.reduce(function (s, v, i) { return s + v / Math.pow(1 + r, (x.d[i] - x.d[0]) / 365); }, 0); }, num1(argN(a, 2, 0.1))); });
  def('SLN', function (a) { var n = num1(a[2]); return n === 0 ? ERR.div0 : (num1(a[0]) - num1(a[1])) / n; });
  def('EFFECT', function (a) { var r = num1(a[0]), n = Math.floor(num1(a[1])); return r <= 0 || n < 1 ? ERR.num : Math.pow(1 + r / n, n) - 1; });
  def('NOMINAL', function (a) { var r = num1(a[0]), n = Math.floor(num1(a[1])); return r <= 0 || n < 1 ? ERR.num : (Math.pow(r + 1, 1 / n) - 1) * n; });

  // statistics
  function avg(n) { return n.reduce(function (s, x) { return s + x; }, 0) / n.length; }
  function sq(n) { var m = avg(n); return n.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0); }
  function sorted(v) { return nums([v]).sort(function (x, y) { return x - y; }); }
  function pct(n, p) { if (!n.length || p < 0 || p > 1) return ERR.num; var k = (n.length - 1) * p, i = Math.floor(k); return i + 1 < n.length ? n[i] + (k - i) * (n[i + 1] - n[i]) : n[i]; }
  function pctx(n, p) { var k = p * (n.length + 1), i = Math.floor(k); if (p <= 0 || p >= 1 || i < 1 || k > n.length) return ERR.num; return i < n.length ? n[i - 1] + (k - i) * (n[i] - n[i - 1]) : n[i - 1]; }
  def('PERCENTILE PERCENTILE.INC', function (a) { return pct(sorted(a[0]), num1(a[1])); });
  def('PERCENTILE.EXC', function (a) { return pctx(sorted(a[0]), num1(a[1])); });
  def('QUARTILE QUARTILE.INC', function (a) { return pct(sorted(a[0]), Math.floor(num1(a[1])) / 4); });
  def('QUARTILE.EXC', function (a) { return pctx(sorted(a[0]), Math.floor(num1(a[1])) / 4); });
  def('PERCENTRANK PERCENTRANK.INC', function (a) {
    var n = sorted(a[0]), v = num1(a[1]), d = Math.pow(10, Math.floor(num1(argN(a, 2, 3)))), i = 0;
    if (!n.length || v < n[0] || v > n[n.length - 1]) return ERR.na; if (n.length === 1) return 1;
    while (n[i] < v) i++;
    var q = n[i] === v ? i : i - 1 + (v - n[i - 1]) / (n[i] - n[i - 1]);
    return Math.floor(+(q / (n.length - 1) * d).toFixed(9)) / d;
  });
  def('MODE MODE.SNGL', function (a) { var n = nums(a), c = {}, best = null; n.forEach(function (x) { c[x] = (c[x] || 0) + 1; }); n.forEach(function (x) { if (c[x] > 1 && (best === null || c[x] > c[best])) best = x; }); return best === null ? ERR.na : best; });
  def('VAR VAR.S', function (a) { var n = nums(a); return n.length < 2 ? ERR.div0 : sq(n) / (n.length - 1); });
  def('VARP VAR.P', function (a) { var n = nums(a); return n.length ? sq(n) / n.length : ERR.div0; });
  def('DEVSQ', function (a) { return sq(nums(a)); });
  def('AVEDEV', function (a) { var n = nums(a), m = avg(n); return n.length ? avg(n.map(function (x) { return Math.abs(x - m); })) : ERR.num; });
  def('GEOMEAN', function (a) { var n = nums(a); if (!n.length || n.some(function (x) { return x <= 0; })) return ERR.num; return Math.exp(avg(n.map(Math.log))); });
  def('HARMEAN', function (a) { var n = nums(a); if (!n.length || n.some(function (x) { return x <= 0; })) return ERR.num; return n.length / n.reduce(function (s, x) { return s + 1 / x; }, 0); });
  def('TRIMMEAN', function (a) { var n = sorted(a[0]), k = Math.floor(n.length * num1(a[1]) / 2); n = n.slice(k, n.length - k); return n.length ? avg(n) : ERR.num; });
  def('RANK.AVG', function (a) { var v = num1(a[0]), n = nums([a[1]]), asc = argN(a, 2, 0) && num1(a[2]), r = 1, same = 0; n.forEach(function (x) { if (x === v) same++; else if (asc ? x < v : x > v) r++; }); return same ? r + (same - 1) / 2 : ERR.na; });
  /* Two lists, position by position; pairs with a gap or text are left out. */
  function pairs(x, y) { var p = flat([x]), q = flat([y]), X = [], Y = []; if (p.length !== q.length) throw ERR.na; p.forEach(function (v, i) { if (isErr(v)) throw v; if (isErr(q[i])) throw q[i]; if (typeof v === 'number' && typeof q[i] === 'number') { X.push(v); Y.push(q[i]); } }); if (!X.length) throw ERR.div0; var mx = avg(X), my = avg(Y), o = { X: X, Y: Y, mx: mx, my: my, xy: 0, xx: 0, yy: 0 }; X.forEach(function (v, i) { o.xy += (v - mx) * (Y[i] - my); o.xx += (v - mx) * (v - mx); o.yy += (Y[i] - my) * (Y[i] - my); }); return o; }
  def('CORREL PEARSON', function (a) { var p = pairs(a[0], a[1]); return p.xx && p.yy ? p.xy / Math.sqrt(p.xx * p.yy) : ERR.div0; });
  def('RSQ', function (a) { var p = pairs(a[0], a[1]); return p.xx && p.yy ? p.xy * p.xy / (p.xx * p.yy) : ERR.div0; });
  def('SLOPE', function (a) { var p = pairs(a[1], a[0]); return p.xx ? p.xy / p.xx : ERR.div0; });
  def('INTERCEPT', function (a) { var p = pairs(a[1], a[0]); return p.xx ? p.my - p.xy / p.xx * p.mx : ERR.div0; });
  def('FORECAST FORECAST.LINEAR', function (a) { var x = num1(a[0]), p = pairs(a[2], a[1]); return p.xx ? p.my + p.xy / p.xx * (x - p.mx) : ERR.div0; });
  def('COVARIANCE.P COVAR', function (a) { var p = pairs(a[0], a[1]); return p.xy / p.X.length; });
  def('COVARIANCE.S', function (a) { var p = pairs(a[0], a[1]); return p.X.length < 2 ? ERR.div0 : p.xy / (p.X.length - 1); });
  /* The normal curve: erfc by its continued fraction and series (about 15 digits). */
  function phi(z) {
    if (z === 0) return 0.5; var x = Math.abs(z), t;
    if (x < 3) { var sum = x, term = x; for (var i = 1; i < 200; i++) { term *= x * x / (2 * i + 1); sum += term; if (term < sum * 1e-17) break; } t = 0.5 - sum * Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }
    else { var c = 0; for (var k = 160; k > 0; k--) c = k / (x + c); t = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI) / (x + c); }
    return z > 0 ? 1 - t : t;
  }
  function phiInv(p) { if (p <= 0 || p >= 1) return ERR.num; var lo = -40, hi = 40; for (var i = 0; i < 120; i++) { var m = (lo + hi) / 2; if (phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; }
  function bell(z) { return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI); }
  def('NORM.S.DIST', function (a) { var z = num1(a[0]); return bool1(a[1]) ? phi(z) : bell(z); });
  def('NORMSDIST', function (a) { return phi(num1(a[0])); });
  def('NORM.DIST NORMDIST', function (a) { var s = num1(a[2]), z = (num1(a[0]) - num1(a[1])) / s; return s <= 0 ? ERR.num : bool1(a[3]) ? phi(z) : bell(z) / s; });
  def('NORM.S.INV NORMSINV', function (a) { return phiInv(num1(a[0])); });
  def('NORM.INV NORMINV', function (a) { var s = num1(a[2]), z = phiInv(num1(a[0])); return s <= 0 || isErr(z) ? ERR.num : num1(a[1]) + s * z; });

  // more arithmetic
  function whole(v) { return Math.trunc(num1(v)); }
  function gcd(x, y) { while (y) { var t = x % y; x = y; y = t; } return x; }
  def('FACT', function (a) { var n = whole(a[0]); if (n < 0 || n > 170) return ERR.num; var f = 1; for (var i = 2; i <= n; i++) f *= i; return f; });
  function choose(n, k) { if (k < 0 || n < 0 || k > n) return ERR.num; k = Math.min(k, n - k); var c = 1; for (var i = 1; i <= k; i++) c = c * (n - k + i) / i; return Math.round(c) < 9e15 ? Math.round(c) : c; }
  def('COMBIN', function (a) { return choose(whole(a[0]), whole(a[1])); });
  def('PERMUT', function (a) { var n = whole(a[0]), k = whole(a[1]); if (n < 0 || k < 0 || k > n) return ERR.num; var p = 1; for (var i = 0; i < k; i++) p *= n - i; return p; });
  def('GCD', function (a) { var n = nums(a).map(Math.trunc); return n.some(function (x) { return x < 0; }) ? ERR.num : n.reduce(gcd, 0); });
  def('LCM', function (a) { var n = nums(a).map(Math.trunc); return n.some(function (x) { return x < 0; }) ? ERR.num : n.reduce(function (x, y) { return x && y ? x / gcd(x, y) * y : 0; }, 1); });
  def('QUOTIENT', function (a) { var d = num1(a[1]); return d === 0 ? ERR.div0 : Math.trunc(num1(a[0]) / d); });
  def('SUMSQ', function (a) { return nums(a).reduce(function (s, x) { return s + x * x; }, 0); });
  'SIN COS TAN ATAN SINH COSH TANH ASINH'.split(' ').forEach(function (n) { var f = Math[n.toLowerCase()]; def(n, function (a) { return f(num1(a[0])); }); });
  'ASIN ACOS ACOSH ATANH'.split(' ').forEach(function (n) { var f = Math[n.toLowerCase()]; def(n, function (a) { var v = f(num1(a[0])); return isFinite(v) ? v : ERR.num; }); });
  def('ATAN2', function (a) { var x = num1(a[0]), y = num1(a[1]); return x === 0 && y === 0 ? ERR.div0 : Math.atan2(y, x); });
  def('RADIANS', function (a) { return num1(a[0]) * Math.PI / 180; });
  def('DEGREES', function (a) { return num1(a[0]) * 180 / Math.PI; });
  def('EVEN', function (a) { var n = num1(a[0]), k = Math.ceil(Math.abs(n) / 2) * 2; return n < 0 ? -k : k; });
  def('ODD', function (a) { var n = num1(a[0]), k = Math.max(1, Math.ceil((Math.abs(n) - 1) / 2) * 2 + 1); return n < 0 ? -k : k; });
  def('ROMAN', function (a) { var n = whole(a[0]), o = ''; if (n < 0 || n > 3999 || (a.length > 1 && num1(a[1]) !== 0)) return ERR.value; [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].forEach(function (x) { while (n >= x[0]) { o += x[1]; n -= x[0]; } }); return o; });
  def('BASE', function (a) { var n = whole(a[0]), b = whole(a[1]), s; if (n < 0 || b < 2 || b > 36) return ERR.num; s = n.toString(b).toUpperCase(); var k = whole(argN(a, 2, 0)); while (s.length < k) s = '0' + s; return s; });
  def('DECIMAL', function (a) { var n = parseInt(str1(a[0]), whole(a[1])); return isNaN(n) ? ERR.num : n; });
  var BASES = { BIN: 2, OCT: 8, HEX: 16 };
  Object.keys(BASES).forEach(function (n) {
    var b = BASES[n], full = Math.pow(b, 10);
    def('DEC2' + n, function (a) { var v = whole(a[0]), k = whole(argN(a, 1, 0)); if (v < -full / 2 || v >= full / 2) return ERR.num; var s = (v < 0 ? v + full : v).toString(b).toUpperCase(); if (k && v >= 0) { if (s.length > k) return ERR.num; while (s.length < k) s = '0' + s; } return s; });
    def(n + '2DEC', function (a) { var s = str1(a[0]).trim(), v = s ? parseInt(s, b) : 0; if (s && (isNaN(v) || v.toString(b).toUpperCase() !== (s.toUpperCase().replace(/^0+(?=.)/, '')) || s.length > 10)) return ERR.num; return v >= full / 2 ? v - full : v; });
  });
  def('ERROR.TYPE', function (a) { var v = scalarOf(a[0]); var k = isErr(v) ? ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'].indexOf(v.code) : -1; return k < 0 ? ERR.na : k + 1; });
  def('TYPE', function (a) { if (many(a[0])) return 64; var v = scalarOf(a[0]); return isErr(v) ? 16 : typeof v === 'string' ? 2 : typeof v === 'boolean' ? 4 : 1; });
  def('UNICODE', function (a) { var s = str1(a[0]); return s ? s.codePointAt(0) : ERR.value; });
  def('UNICHAR', function (a) { var n = whole(a[0]); return n > 0 && n < 1114112 ? String.fromCodePoint(n) : ERR.value; });
  /* CONVERT: the units offices use. Another unit gives #N/A, like in Excel. */
  var UNITS = {}, units = function (kind, o) { Object.keys(o).forEach(function (k) { k.split(' ').forEach(function (u) { UNITS[u] = [kind, o[k]]; }); }); };
  units('m', { m: 1, km: 1000, cm: .01, mm: .001, mi: 1609.344, 'in': .0254, ft: .3048, yd: .9144, Nmi: 1852 });
  units('g', { g: 1, kg: 1000, mg: .001, lbm: 453.59237, ozm: 28.349523125, stone: 6350.29318, ton: 907184.74 });
  units('l', { 'l L lt': 1, 'ml': .001, 'cl': .01, 'dl': .1, tsp: .00492892159375, tbs: .01478676478125, oz: .0295735295625, cup: .2365882365, 'pt us_pt': .473176473, qt: .946352946, gal: 3.785411784, uk_pt: .56826125, uk_gal: 4.54609, 'm3 m^3': 1000, 'ft3 ft^3': 28.316846592 });
  units('s', { 'sec s': 1, 'mn min': 60, hr: 3600, 'day d': 86400, yr: 31557600 });
  units('a', { 'm2 m^2': 1, 'km2 km^2': 1e6, 'ft2 ft^2': .09290304, 'yd2 yd^2': .83612736, 'in2 in^2': .00064516, uk_acre: 4046.8564224, us_acre: 4046.87260987425, ha: 10000 });
  units('v', { 'm/s m/sec': 1, 'km/h kmh': 1 / 3.6, mph: .44704, kn: 1852 / 3600 });
  units('j', { 'J': 1, kJ: 1000, cal: 4.1868, kcal: 4186.8, 'Wh wh': 3600, kWh: 3.6e6, 'BTU btu': 1055.05585262 });
  units('p', { 'Pa p': 1, kPa: 1000, 'atm at': 101325, mmHg: 133.322, psi: 6894.75729316836 });
  units('w', { 'W w': 1, kW: 1000, 'HP h': 745.69987158227 });
  units('b', { bit: 1, byte: 8, kbyte: 8000, Mbyte: 8e6, kibyte: 8192, Mibyte: 8388608 });
  def('CONVERT', function (a) {
    var v = num1(a[0]), f = str1(a[1]), t = str1(a[2]), T = { C: 1, cel: 1, F: 2, fah: 2, K: 3, kel: 3 };
    if (T[f] && T[t]) { var c = T[f] === 1 ? v : T[f] === 2 ? (v - 32) / 1.8 : v - 273.15; return T[t] === 1 ? c : T[t] === 2 ? c * 1.8 + 32 : c + 273.15; }
    var x = UNITS[f], y = UNITS[t]; return !x || !y || x[0] !== y[0] ? ERR.na : v * x[1] / y[1];
  });
  def('NPV', function (a) { var r = num1(a[0]), vals = nums(a.slice(1)), s = 0; vals.forEach(function (v, i) { s += v / Math.pow(1 + r, i + 1); }); return s; });
  SE.FUNCTIONS = Object.keys(FN).sort();

  /* ------------------------------------------------------------------------------------------ evaluation */
  /* Lists inside a formula. Excel calculates row by row in the arguments of these functions, and everywhere in an array
     formula (Ctrl+Shift+Enter, or a newer Excel; the file says which: cell.arr). Anywhere else a range where one value is
     expected means the value on the same row or column. ctx.array says which of the two applies. */
  var ARRAY_FNS = {}, EACH = {};
  'SUMPRODUCT LOOKUP FILTER SORT UNIQUE AGGREGATE'.split(' ').forEach(function (n) { ARRAY_FNS[n] = 1; });
  ('ROUND ROUNDUP ROUNDDOWN TRUNC MROUND CEILING CEILING.MATH FLOOR FLOOR.MATH INT ABS SIGN MOD POWER SQRT EXP LN LOG LOG10 NOT ISBLANK ISNUMBER ISTEXT ISNONTEXT ISLOGICAL ISERROR ISERR ISNA ISEVEN ISODD ' +
    'LEN LEFT RIGHT MID UPPER LOWER PROPER TRIM CLEAN CONCATENATE REPT SUBSTITUTE REPLACE FIND SEARCH EXACT VALUE NUMBERVALUE TEXT FIXED DOLLAR CHAR CODE TEXTBEFORE TEXTAFTER DATE TIME YEAR MONTH DAY HOUR MINUTE SECOND WEEKDAY WEEKNUM DATEVALUE DAYS')
    .split(' ').forEach(function (n) { EACH[n] = function () { return true; }; });
  EACH.COUNTIF = EACH.SUMIF = EACH.AVERAGEIF = function (i) { return i === 1; };
  EACH.LARGE = EACH.SMALL = EACH.PERCENTILE = EACH.QUARTILE = EACH['PERCENTILE.INC'] = EACH['QUARTILE.INC'] = EACH.INDEX = function (i) { return i === 1; };
  EACH['RANK'] = EACH['RANK.EQ'] = function (i) { return i === 0; };
  EACH.COUNTIFS = function (i) { return i % 2 === 1; };
  EACH.SUMIFS = EACH.AVERAGEIFS = EACH.MAXIFS = EACH.MINIFS = function (i) { return i > 0 && i % 2 === 0; };
  EACH.VLOOKUP = EACH.HLOOKUP = EACH.MATCH = EACH.XMATCH = EACH.XLOOKUP = function (i) { return i === 0; };
  function many(v) { return Array.isArray(v) || (isRng(v) && (v.rows() !== 1 || v.cols() !== 1)); }
  /* f once per row and column of the lists among its arguments ({1,2,3} always is one); null when there are none */
  function eachOf(name, f, args, ctx) {
    var on = EACH[name], list = function (x, i) { return on(i) && (Array.isArray(x) || (ctx.array && many(x))); };
    if (!on || !args.some(list)) return null;
    var ms = args.map(function (x, i) { return list(x, i) ? matrixOf(x) : null; }), rows = 1, cols = 1, out = [];
    ms.forEach(function (m) { if (m) { rows = Math.max(rows, m.length); cols = Math.max(cols, (m[0] || []).length); } });
    for (var i = 0; i < rows; i++) { var row = []; for (var j = 0; j < cols; j++) row.push(one(i, j)); out.push(row); }
    return out;
    function one(i, j) {
      try { var v = f(args.map(function (x, k) { return ms[k] ? pick(ms[k], i, j) : x; }), ctx); return isRng(v) || Array.isArray(v) ? scalarOf(v) : v; }
      catch (e) { if (isErr(e)) return e; throw e; }
    }
  }
  function pick(m, i, j) { var row = m.length === 1 ? m[0] : m[i]; if (!row) return null; var v = row.length === 1 ? row[0] : row[j]; return v === undefined ? null : v; }
  function lift1(v, fn) { return Array.isArray(v) ? v.map(function (row) { return Array.isArray(row) ? row.map(fn) : fn(row); }) : fn(v); }
  /* Adding and subtracting as Excel does at the end of a formula: what is left of two nearly equal numbers is 0. */
  function snap(r, x, y) {
    if (typeof r !== 'number' || r === 0) return r;
    var m = Math.max(Math.abs(toNum(scalarOf(x))), Math.abs(toNum(scalarOf(y))));
    return m > 0 && Math.abs(r) < Math.pow(2, Math.floor(Math.log2(m)) - 49) ? 0 : r;
  }

  function evaluate(ast, ctx) {
    var wb = ctx.wb;
    function listed(v) { return ctx.array && many(v) ? matrixOf(v) : scalarOf(v); }
    function rngOf(node) {
      var sheet = node.sheet ? wb.sheetName(node.sheet) : ctx.sheet;
      if (sheet == null) throw ERR.ref;
      if (wb.locked[sheet]) wb._hit = true;
      if (node.t === 'ref') {
        var r = node.ar ? node.r : node.r + (ctx.dr || 0), c = node.ac ? node.c : node.c + (ctx.dc || 0);
        if (r < 1 || c < 1) throw ERR.ref;
        return new Rng(wb, sheet, r, c, r, c);
      }
      if (node.t === 'cols') return new Rng(wb, sheet, 1, node.c1, 1048576, node.c2);
      if (node.t === 'rows') return new Rng(wb, sheet, node.r1, 1, node.r2, 16384);
      return null;
    }
    /* IF, IFERROR and IFNA over a list: every value gets its own answer. undefined = no list here. */
    function lazyList(node) {
      var c = node.args[0] ? ev(node.args[0]) : null;
      if (!many(c)) return undefined;
      var m = matrixOf(c), yes = null, no = null, side = function (k) { var x = node.args[k]; if (!x || x.t === 'missing') return null; var v = ev(x); return many(v) ? { m: matrixOf(v) } : { v: scalarOf(v) }; };
      var of = function (x, i, j, none) { return x == null ? none : x.m ? pick(x.m, i, j) : x.v; };
      if (node.name === 'IF') { yes = side(1); no = side(2); }
      else yes = side(1);
      return m.map(function (row, i) { return row.map(function (v, j) {
        if (node.name !== 'IF') return isErr(v) && (node.name === 'IFERROR' || v.code === '#N/A') ? of(yes, i, j, 0) : v;
        if (isErr(v)) return v;
        var b = toBool(v); if (isErr(b)) return b;
        return b ? of(yes, i, j, 0) : of(no, i, j, node.args.length > 2 ? 0 : false);
      }); });
    }
    function ev(node) {
      switch (node.t) {
        case 'num': case 'str': case 'bool': return node.v;
        case 'err': return errOf(node.v);
        case 'missing': return MISSING;
        case 'array': return node.v;
        case 'paren': return ev(node.a);
        case 'ref': case 'cols': case 'rows': return rngOf(node);
        case 'name': {
          var nm = wb.nameRef(node.v, node.sheet || ctx.sheet);
          if (nm) return nm;
          var tb = wb.tableByName(node.v);
          if (tb) return wb.tableRange(tb, { area: 'data' }, ctx);
          throw ERR.name;
        }
        case 'sref': {
          var t = node.table ? wb.tableByName(node.table) : wb.tableAt(ctx.sheet, ctx.row, ctx.col);
          if (!t) throw ERR.ref;
          return wb.tableRange(t, node.spec, ctx);
        }
        case 'area': {
          var a = ev(node.a), b = ev(node.b);
          if (!isRng(a) || !isRng(b)) throw ERR.value;
          return new Rng(wb, a.sheet, Math.min(a.r1, b.r1), Math.min(a.c1, b.c1), Math.max(a.r2, b.r2), Math.max(a.c2, b.c2));
        }
        case 'neg': return lift1(listed(ev(node.a)), function (x) { var n = toNum(x); return isErr(n) ? n : -n; });
        case 'pct': return lift1(listed(ev(node.a)), function (x) { var p = toNum(x); return isErr(p) ? p : p / 100; });
        case 'bin': {
          var l = ev(node.a), rr = ev(node.b), res = binop(node.op, l, rr, ctx);
          return node === ast && (node.op === '-' || node.op === '+') ? snap(res, l, rr) : res;
        }
        case 'call': {
          var f = FN[node.name];
          if (!f) {
            if (wb.udf && wb.udf.has(node.name)) {
              var vals = node.args.map(function (x) { return ev(x); });
              return wb.udf.call(node.name, vals, ctx);
            }
            return ERR.name;
          }
          try {
            var listy = ctx.array;
            if (ctx.array && (node.name === 'IF' || node.name === 'IFERROR' || node.name === 'IFNA')) { var li = lazyList(node); if (li !== undefined) return li; }
            if (f.lazy) return f(node.args, ev, ctx);
            if (ARRAY_FNS[node.name]) ctx.array = true;
            var args;
            try { args = node.args.map(function (x) { return ev(x); }); } finally { ctx.array = listy; }
            if (ctx.array && node.name === 'ROW' && args.length && isRng(args[0]) && args[0].rows() > 1) { var from = args[0].r1, rs = []; for (var q = 0; q < Math.min(args[0].rows(), 100000); q++) rs.push([from + q]); return rs; }
            var out = eachOf(node.name, f, args, ctx);
            if (out == null) out = f(args, ctx);
            return out === undefined ? 0 : out;
          } catch (e) { if (isErr(e)) return e; throw e; }
        }
      }
      throw new FormulaError('Unknown node ' + node.t);
    }
    try { return ev(ast); } catch (e) { if (isErr(e)) return e; throw e; }
  }

  function arrMap(a, b, fn) {
    var ma = Array.isArray(a) ? matrixOf(a) : [[a]], mb = Array.isArray(b) ? matrixOf(b) : [[b]];
    var rows = Math.max(ma.length, mb.length), cols = Math.max((ma[0] || []).length, (mb[0] || []).length), out = [];
    for (var i = 0; i < rows; i++) { var row = []; for (var j = 0; j < cols; j++) row.push(fn(pick(ma, i, j), pick(mb, i, j))); out.push(row); }
    return out;
  }
  function binop(op, a, b, ctx) {
    var on = ctx && ctx.array;
    if (on && many(a) && isRng(a)) a = a.matrix();
    if (on && many(b) && isRng(b)) b = b.matrix();
    if (Array.isArray(a) || Array.isArray(b)) return arrMap(Array.isArray(a) ? a : scalarOf(a), Array.isArray(b) ? b : scalarOf(b), function (x, y) { return binop1(op, x, y); });
    return binop1(op, scalarOf(a), scalarOf(b));
  }
  function binop1(op, a, b) {
    if (isErr(a)) return a;
    if (isErr(b)) return b;
    if (op === '&') return toStr(a) + toStr(b);
    if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
      var c = compare(a, b);
      return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
    }
    var x = toNum(a), y = toNum(b);
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': return y === 0 ? ERR.div0 : x / y;
      case '^': { var r = Math.pow(x, y); return isFinite(r) ? r : ERR.num; }
    }
    return ERR.value;
  }
  SE.evaluate = evaluate;

  /* Which functions and names a formula uses (the studio's "will this work?" check). */
  SE.checkFormula = function (text) {
    var out = { ok: true, functions: [], unknown: [], error: null };
    try {
      var ast = parseFormula(text);
      (function walk(n) {
        if (!n || typeof n !== 'object') return;
        if (n.t === 'call') { if (out.functions.indexOf(n.name) < 0) out.functions.push(n.name); if (!FN[n.name] && out.unknown.indexOf(n.name) < 0) out.unknown.push(n.name); }
        ['a', 'b'].forEach(function (k) { if (n[k]) walk(n[k]); });
        (n.args || []).forEach(walk);
      })(ast);
    } catch (e) { out.ok = false; out.error = e.message || String(e); }
    if (out.unknown.length) out.ok = false;
    return out;
  };

  /* ------------------------------------------------------------------------------------------ the workbook */
  var uid = (function () { var n = 0; return function () { n++; return Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6) + n.toString(36); }; })();
  SE.uid = uid;

  function WB(bp, state) {
    this.bp = bp;
    this.state = state || SE.initialState(bp);
    this.udf = null;
    this._ast = {};
    this.listeners = [];
    this.index();
  }
  SE.WB = WB;

  /* The first state from the blueprint: table regions become rows; their header/calc/totals cells become virtual. */
  SE.initialState = function (bp) {
    var st = { rev: 0, sheets: {}, tables: {} };
    bp.sheets.forEach(function (s) {
      var cells = {};
      Object.keys(s.cells || {}).forEach(function (a) { cells[a] = s.cells[a]; });
      st.sheets[s.name] = { cells: cells };
    });
    (bp.tables || []).forEach(function (t) {
      var ar = parseArea(t.ref), sc = st.sheets[t.sheet] && st.sheets[t.sheet].cells;
      if (!ar || !sc) return;
      var first = ar.r1 + (t.header ? 1 : 0), last = ar.r2 - (t.totals ? 1 : 0), rows = [];
      for (var r = first; r <= last; r++) {
        var row = { id: uid(), c: [] }, any = false;
        t.columns.forEach(function (col, j) {
          var a = addr(r, ar.c1 + j), cell = sc[a];
          delete sc[a];
          if (col.calc) { row.c.push(cell && cell.v != null && !cell.f ? copyCell(cell) : cell && cell.s != null ? { s: cell.s } : null); return; }  // a value typed over the column's formula stays, as in Excel
          if (cell && (cell.v != null || cell.f)) any = true;
          row.c.push(cell ? copyCell(cell) : null);
        });
        if (any || t.columns.some(function (c) { return c.calc; })) rows.push(row);
      }
      // drop trailing empty rows (Excel keeps an empty row in new tables)
      while (rows.length && rows[rows.length - 1].c.every(function (c, j) { return !c || (c.v == null && !c.f) || t.columns[j].calc; })) rows.pop();
      for (var c = ar.c1; c <= ar.c2; c++) { if (t.header) delete sc[addr(ar.r1, c)]; if (t.totals) delete sc[addr(ar.r2, c)]; }
      st.tables[t.name] = { rows: rows };
    });
    return st;
  };
  function copyCell(c) { var o = {}; for (var k in c) o[k] = c[k]; return o; }

  WB.prototype.index = function () {
    var self = this;
    this.sheetsByName = {}; this.sheetsLower = {}; this.locked = {}; this.anyLocked = false;
    this.bp.sheets.forEach(function (s) { self.sheetsByName[s.name] = s; if (s.locked) self.locked[s.name] = self.anyLocked = true; self.sheetsLower[s.name.toLowerCase()] = s.name; });
    this.tables = {}; this.tablesLower = {};
    (this.bp.tables || []).forEach(function (t) {
      var ar = parseArea(t.ref);
      if (!ar || !self.sheetsByName[t.sheet]) return;
      t._r1 = ar.r1; t._c1 = ar.c1; t._c2 = ar.c1 + t.columns.length - 1;
      t._cols = {};
      t.columns.forEach(function (c, j) { t._cols[c.name.toLowerCase()] = j; });
      self.tables[t.name] = t; self.tablesLower[t.name.toLowerCase()] = t;
      if (!self.state.tables[t.name]) self.state.tables[t.name] = { rows: [] };
    });
    this.names = {};
    (this.bp.names || []).forEach(function (n) { self.names[(n.scope ? n.scope + '!' : '') + n.name.toLowerCase()] = n; });
    this.styles = this.bp.styles || [];
    this.invalidate();
  };
  WB.prototype.invalidate = function () {
    this.cache = {}; this.busy = {}; this._max = {};
    var self = this;
    this.byRowsSheet = {};
    Object.keys(this.tables).forEach(function (k) {
      var t = self.tables[k];
      var n = self.state.tables[t.name].rows.length;
      t._hdr = t.header ? t._r1 : t._r1 - 1;
      t._d1 = t._hdr + 1;
      t._d2 = t._hdr + n;
      t._tot = t.totals ? t._d2 + 1 : null;
      t._r2 = t.totals ? t._tot : Math.max(t._d2, t._hdr);
      (self.byRowsSheet[t.sheet] = self.byRowsSheet[t.sheet] || []).push(t);
    });
  };
  WB.prototype.onChange = function (fn) { this.listeners.push(fn); };
  WB.prototype.changed = function (ops) { this.invalidate(); this.listeners.forEach(function (f) { try { f(ops); } catch (e) { console.error(e); } }); };

  WB.prototype.sheetName = function (name) { return this.sheetsByName[name] ? name : this.sheetsLower[String(name).toLowerCase()] || null; };
  WB.prototype.sheet = function (name) { var n = this.sheetName(name); return n ? this.sheetsByName[n] : null; };
  WB.prototype.tableByName = function (name) { return this.tables[name] || this.tablesLower[String(name).toLowerCase()] || null; };
  WB.prototype.tableAt = function (sheet, r, c) {
    var list = this.byRowsSheet[sheet] || [];
    for (var i = 0; i < list.length; i++) { var t = list[i]; if (r >= t._r1 && r <= t._r2 && c >= t._c1 && c <= t._c2) return t; }
    return null;
  };
  WB.prototype.tablesOn = function (sheet) { return this.byRowsSheet[sheet] || []; };
  WB.prototype.rows = function (t) { return this.state.tables[t.name].rows; };
  WB.prototype.colIndex = function (t, name) { var j = t._cols[String(name).toLowerCase()]; return j == null ? -1 : j; };

  WB.prototype.nameRef = function (name, sheet) {
    var n = this.names[(sheet ? sheet + '!' : '') + String(name).toLowerCase()] || this.names[String(name).toLowerCase()];
    if (!n) return null;
    var key = 'name:' + n.name + ':' + (n.scope || '');
    if (!this._ast[key]) { try { this._ast[key] = parseFormula(n.ref); } catch (e) { return ERR.name; } }
    return evaluate(this._ast[key], { wb: this, sheet: n.scope || sheet, row: 1, col: 1 });
  };

  WB.prototype.tableRange = function (t, spec, ctx) {
    if (t.locked || this.locked[t.sheet]) this._hit = true;
    var c1 = t._c1, c2 = t._c2;
    if (spec.c1) { var j1 = this.colIndex(t, spec.c1), j2 = this.colIndex(t, spec.c2 || spec.c1); if (j1 < 0 || j2 < 0) throw ERR.ref; c1 = t._c1 + Math.min(j1, j2); c2 = t._c1 + Math.max(j1, j2); }
    var r1 = t._d1, r2 = Math.max(t._d2, t._d1 - 1);
    switch (spec.area) {
      case 'all': r1 = t._r1; r2 = t._r2; break;
      case 'headers': r1 = r2 = t._hdr; break;
      case 'totals': if (!t.totals) throw ERR.ref; r1 = r2 = t._tot; break;
      case 'row': {
        var row = ctx && ctx.sheet === t.sheet ? ctx.row : null;
        if (row == null || row < t._d1 || row > t._d2) throw ERR.value;
        r1 = r2 = row;
        if (c1 === c2) return this.value(t.sheet, row, c1);
        break;
      }
    }
    if (r2 < r1) return new EmptyRng(this, t.sheet, r1, c1, c2);
    return new Rng(this, t.sheet, r1, c1, r2, c2);
  };
  /* A table with no data rows: an empty range (SUM gives 0, COUNTA gives 0). */
  function EmptyRng(wb, sheet, r1, c1, c2) { Rng.call(this, wb, sheet, r1, c1, r1 - 1, c2); }
  EmptyRng.prototype = Object.create(Rng.prototype);
  EmptyRng.prototype.each = function () {};
  EmptyRng.prototype.matrix = function () { return []; };
  EmptyRng.prototype.clip = function () { return this; };
  EmptyRng.prototype.rows = function () { return 0; };

  /* The raw cell at (r, c): a real cell, a table cell, or a virtual one (table header, calculated column, totals). */
  WB.prototype.cellAt = function (sheet, r, c) {
    var t = this.tableAt(sheet, r, c);
    if (t) {
      var j = c - t._c1, col = t.columns[j];
      if (t.header && r === t._hdr) return { v: col.name, virtual: 'header', table: t, col: j };
      if (t.totals && r === t._tot) {
        if (col.totalsLabel) return { v: col.totalsLabel, virtual: 'totals', table: t, col: j };
        if (col.totalsFormula) return { f: col.totalsFormula, virtual: 'totals', table: t, col: j };
        if (col.totalsFn) return { f: totalsFormula(t, col), virtual: 'totals', table: t, col: j };
        return { virtual: 'totals', table: t, col: j };
      }
      var i = r - t._d1, row = this.state.tables[t.name].rows[i];
      if (!row) return null;
      var cell = row.c[j];
      if (col.calc && !(cell && (cell.v != null || cell.f))) return { f: col.calc, arr: col.arr, s: cell && cell.s, calc: true, dr: i, table: t, col: j, row: row };
      return cell ? { v: cell.v, f: cell.f, arr: cell.arr, s: cell.s, t: cell.t, table: t, col: j, row: row } : { table: t, col: j, row: row };
    }
    var sc = this.state.sheets[sheet];
    return sc ? sc.cells[addr(r, c)] || null : null;
  };
  var TOTALS = { sum: 'SUM', average: 'AVERAGE', count: 'COUNTA', countNums: 'COUNT', max: 'MAX', min: 'MIN', stdDev: 'STDEV', var: 'STDEV' };
  function totalsFormula(t, col) {
    return (TOTALS[col.totalsFn] || 'SUM') + '(' + t.name + '[' + col.name.replace(/([\[\]#'])/g, "'$1") + '])';
  }
  SE.TOTALS = TOTALS;
  var TOTAL_FNS = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP', 12: 'MEDIAN', 13: 'MODE', 14: 'LARGE', 15: 'SMALL', 16: 'PERCENTILE.INC', 17: 'QUARTILE.INC', 18: 'PERCENTILE.EXC', 19: 'QUARTILE.EXC' };
  def('SUBTOTAL', function (a) { var c = num1(a[0]); c = c > 100 ? c - 100 : c; return c >= 1 && c <= 11 && TOTAL_FNS[c] ? FN[TOTAL_FNS[c]](a.slice(1)) : ERR.value; });
  def('AGGREGATE', function (a) {
    var c = num1(a[0]), o = num1(a[1]), rest = a.slice(2); if (!TOTAL_FNS[c] || o < 0 || o > 7) return ERR.value;
    if (o === 2 || o === 3 || o === 6 || o === 7) rest = rest.map(function (x) { return isRng(x) || Array.isArray(x) ? matrixOf(x).map(function (row) { return row.map(function (v) { return isErr(v) ? null : v; }); }) : x; });
    return FN[TOTAL_FNS[c]](rest);
  });

  WB.prototype.styleOf = function (cell) { return cell && cell.s != null ? this.styles[cell.s] || {} : {}; };
  WB.prototype.fmtAt = function (sheet, r, c) {
    var cell = this.cellAt(sheet, r, c), st = this.styleOf(cell);
    if (st.z) return st.z;
    if (cell && cell.table) { var col = cell.table.columns[cell.col]; if (col.fmt) return col.fmt; }
    return cell && cell.z || null;
  };

  WB.prototype.ast = function (f) {
    var a = this._ast[f];
    if (a === undefined) { try { a = parseFormula(f); } catch (e) { a = null; } this._ast[f] = a; }
    return a;
  };
  /* The value at (r, c), calculating formulas as needed (cached until the next change). */
  /* A sheet this person has no access to (bp.sheets[].locked) has no values here. Whatever needs one is #LOCKED, also when
     an IFERROR would hide it: a wrong number is worse than none. _hit says that the calculation touched such a sheet. */
  WB.prototype.value = function (sheet, r, c) {
    if (this.locked[sheet]) { this._hit = true; return LOCKED; }
    var key = sheet + '!' + r + ',' + c;
    if (key in this.cache) { if (this.cache[key] === LOCKED) this._hit = true; return this.cache[key]; }
    var cell = this.cellAt(sheet, r, c);
    if (!cell) return null;
    if (!cell.f) return cell.t === 'e' && typeof cell.v === 'string' ? errOf(cell.v) : (cell.v === undefined || cell.v === '' ? null : cell.v);
    if (this.busy[key]) return 0;  // circular reference: Excel shows 0 too
    this.busy[key] = true;
    var ast = this.ast(cell.f), v, before = this._hit;
    this._hit = false;
    if (!ast) v = ERR.name;
    else {
      var prev = CTX;
      CTX = { wb: this, sheet: sheet, row: r, col: c, dr: cell.calc ? cell.dr : 0, dc: 0, array: !!cell.arr };
      try { v = evaluate(ast, CTX); } catch (e) { v = ERR.value; console.warn && console.warn('formula', sheet, addr(r, c), cell.f, e); }
      CTX = prev;
      if (isRng(v)) v = (v.r1 === v.r2 && v.c1 === v.c2) || cell.arr ? v.get(0, 0) : scalarOfAt(v, r, c);
      if (Array.isArray(v)) v = matrixOf(v)[0][0];
      if (v === MISSING || v === undefined) v = 0;
      if (v == null && cell.f) v = 0;
    }
    if (this._hit) v = LOCKED;
    this._hit = this._hit || before || false;
    delete this.busy[key];
    this.cache[key] = v;
    return v;
  };
  function scalarOfAt(v, r, c) { var prev = CTX; CTX = { sheet: v.sheet, row: r, col: c }; var x = scalarOf(v); CTX = prev; return x; }

  /* Evaluate a formula as if it were in (sheet, r, c), relative refs moved by (dr, dc): validation, conditional formats. */
  WB.prototype.evalAt = function (f, sheet, r, c, dr, dc) {
    var ast = this.ast(f);
    if (!ast) return ERR.name;
    var prev = CTX, before = this._hit;
    CTX = { wb: this, sheet: sheet, row: r, col: c, dr: dr || 0, dc: dc || 0 };
    var v;
    this._hit = false;
    try { v = evaluate(ast, CTX); if (this.anyLocked && isRng(v) && !this.locked[v.sheet]) v.each(function () {}); } catch (e) { v = ERR.value; }
    if (this._hit) v = LOCKED;
    this._hit = before;
    CTX = prev;
    return v;
  };
  WB.prototype.refFromText = function (text, sheet) {
    try {
      var ast = parseFormula(text);
      var v = evaluate(ast, { wb: this, sheet: sheet, row: 1, col: 1 });
      return isRng(v) ? v : null;
    } catch (e) { return null; }
  };

  WB.prototype.maxRow = function (sheet) {
    if (this._max[sheet]) return this._max[sheet][0];
    var mr = 0, mc = 0, cells = (this.state.sheets[sheet] || { cells: {} }).cells;
    for (var a in cells) { var p = parseA1(a); if (p) { if (p.r > mr) mr = p.r; if (p.c > mc) mc = p.c; } }
    (this.byRowsSheet[sheet] || []).forEach(function (t) { if (t._r2 > mr) mr = t._r2; if (t._c2 > mc) mc = t._c2; });
    this._max[sheet] = [mr, mc];
    return mr;
  };
  WB.prototype.maxCol = function (sheet) { this.maxRow(sheet); return this._max[sheet][1]; };
  /* Last non-empty row in column c at or above `from` (for End(xlUp)). */
  WB.prototype.lastRowIn = function (sheet, c, from) {
    for (var r = Math.min(from, this.maxRow(sheet)); r >= 1; r--) { var v = this.value(sheet, r, c); if (v != null && v !== '') return r; }
    return 0;
  };

  /* Recalculate everything once, top to bottom (keeps long running-total chains off the call stack). */
  WB.prototype.recalc = function () {
    this.invalidate();
    var self = this;
    this.bp.sheets.forEach(function (s) {
      var cells = self.state.sheets[s.name].cells, keys = Object.keys(cells).filter(function (a) { return cells[a].f; });
      keys.map(parseA1).sort(function (a, b) { return a.r - b.r || a.c - b.c; }).forEach(function (p) { self.value(s.name, p.r, p.c); });
      self.tablesOn(s.name).forEach(function (t) {
        for (var r = t._d1; r <= t._d2; r++) for (var c = t._c1; c <= t._c2; c++) self.value(s.name, r, c);
      });
    });
  };

  /* ------------------------------------------------------------------------------------------ changing the workbook */
  function cellFromInput(v) {
    if (v && typeof v === 'object' && ('f' in v || 'v' in v)) return v;
    if (typeof v === 'string' && v[0] === '=' && v.length > 1) return { f: v.slice(1) };
    return { v: v === '' ? null : v };
  }
  SE.cellFromInput = cellFromInput;

  /* What a change was made on top of, for the server to compare (macros too, not only typing). */
  function noteWas(op, cell) { if ('was' in op) return; op.was = {}; if (cell && cell.v != null) op.was.v = cell.v; if (cell && cell.f) op.was.f = cell.f; }

  /* Apply one op to a state (same rules as runtime/server.py). Returns true if something changed. */
  SE.applyOp = function (state, op, bp) {
    var tables = state.tables;
    switch (op.t) {
      case 'cell': {
        var sc = state.sheets[op.s]; if (!sc) return false;
        var cur = sc.cells[op.a] || {}, nc = {};
        noteWas(op, cur);
        if (cur.s != null) nc.s = cur.s;
        if (op.f) nc.f = op.f; else if (op.v != null && op.v !== '') nc.v = op.v;
        if (op.z) nc.z = op.z; else if (cur.z && !op.nz) nc.z = cur.z;
        if (nc.v == null && !nc.f && nc.s == null && !nc.z) delete sc.cells[op.a]; else sc.cells[op.a] = nc;
        return true;
      }
      case 'radd': {
        var tb = tables[op.tb]; if (!tb) return false;
        if (tb.rows.some(function (r) { return r.id === op.id; })) return false;
        var row = { id: op.id, c: (op.c || []).map(function (x) { return x ? copyCell(x) : null; }) };
        var at = op.after ? tb.rows.findIndex(function (r) { return r.id === op.after; }) : -1;
        if (op.pos >= 0) tb.rows.splice(Math.min(op.pos, tb.rows.length), 0, row); else if (op.at === 0) tb.rows.unshift(row); else if (at >= 0) tb.rows.splice(at + 1, 0, row); else tb.rows.push(row);
        return true;
      }
      case 'rset': {
        var t2 = tables[op.tb]; if (!t2) return false;
        var rw = t2.rows.find(function (r) { return r.id === op.id; }); if (!rw) return false;
        while (rw.c.length <= op.ci) rw.c.push(null);
        var old = rw.c[op.ci] || {}, cell = {};
        noteWas(op, old);
        if (old.s != null) cell.s = old.s;
        if (op.f) cell.f = op.f; else if (op.v != null && op.v !== '') cell.v = op.v;
        if (op.z) cell.z = op.z; else if (old.z && !op.nz) cell.z = old.z;
        rw.c[op.ci] = cell.v == null && !cell.f && cell.s == null && !cell.z ? null : cell;
        return true;
      }
      case 'rdel': {
        var t3 = tables[op.tb]; if (!t3) return false;
        var n0 = t3.rows.length, dead = t3.rows.find(function (r) { return r.id === op.id; });
        if (dead && !('was' in op)) op.was = dead.c.map(function (x) { var o = {}; if (x && x.v != null) o.v = x.v; if (x && x.f) o.f = x.f; return o; });
        t3.rows = t3.rows.filter(function (r) { return r.id !== op.id; });
        return t3.rows.length !== n0;
      }
      case 'rorder': {
        var t4 = tables[op.tb]; if (!t4) return false;
        var pos = {}; op.ids.forEach(function (id, i) { pos[id] = i; });
        t4.rows.sort(function (a, b) { return (pos[a.id] != null ? pos[a.id] : 1e9) - (pos[b.id] != null ? pos[b.id] : 1e9); });
        return true;
      }
      case 'rowsdel': case 'rowsins': {
        var s5 = state.sheets[op.s]; if (!s5) return false;
        var moved = {}, n = op.n || 1;
        Object.keys(s5.cells).forEach(function (a) {
          var p = parseA1(a); if (!p) return;
          if (op.t === 'rowsdel') {
            if (p.r >= op.r && p.r < op.r + n) return;
            moved[p.r >= op.r + n ? addr(p.r - n, p.c) : a] = s5.cells[a];
          } else moved[p.r >= op.r ? addr(p.r + n, p.c) : a] = s5.cells[a];
        });
        s5.cells = moved;
        return true;
      }
    }
    return false;
  };

  WB.prototype.apply = function (ops) {
    var self = this, changed = [];
    ops.forEach(function (op) { if (SE.applyOp(self.state, op, self.bp)) changed.push(op); });
    if (changed.length) this.changed(changed);
    return changed;
  };

  /* Set a cell the way typing into Excel does: inside a table it changes that row, right under a table it adds a row. */
  WB.prototype.setCell = function (sheet, r, c, input, fmt) {
    var cell = cellFromInput(input), t = this.tableAt(sheet, r, c), ops = [];
    if (t) {
      if (r === t._hdr || r === t._tot) return [];  // headers and totals come from the table definition
      var row = this.state.tables[t.name].rows[r - t._d1];
      if (!row) return [];
      ops.push({ t: 'rset', tb: t.name, id: row.id, ci: c - t._c1, v: cell.v, f: cell.f || null, z: fmt || undefined });
      return this.apply(ops);
    }
    var below = (this.byRowsSheet[sheet] || []).filter(function (x) { return !x.totals && r === x._d2 + 1 && c >= x._c1 && c <= x._c2; })[0];
    if (below && cell.v != null) {
      var cs = below.columns.map(function () { return null; });
      cs[c - below._c1] = cell;
      return this.apply([{ t: 'radd', tb: below.name, id: uid(), c: cs }]);
    }
    return this.apply([{ t: 'cell', s: sheet, a: addr(r, c), v: cell.v, f: cell.f || null, z: fmt || undefined }]);
  };
  WB.prototype.addRow = function (t, values, after) {
    var cs = t.columns.map(function (col, j) { var v = values ? values[j] : null; return v == null || v === '' ? null : cellFromInput(v); });
    var op = { t: 'radd', tb: t.name, id: uid(), c: cs };
    if (after) op.after = after;
    this.apply([op]);
    return op;
  };
  WB.prototype.setRowCell = function (t, id, j, input) { var cell = cellFromInput(input); return this.apply([{ t: 'rset', tb: t.name, id: id, ci: j, v: cell.v, f: cell.f || null }]); };
  WB.prototype.deleteRow = function (t, id) { return this.apply([{ t: 'rdel', tb: t.name, id: id }]); };
  WB.prototype.deleteRows = function (sheet, r, n) {
    var ops = [], self = this;
    var inTable = (this.byRowsSheet[sheet] || []).filter(function (x) { return r >= x._d1 && r <= x._d2; });
    if (inTable.length) {
      inTable.forEach(function (x) {
        var rows = self.state.tables[x.name].rows;
        for (var k = 0; k < (n || 1); k++) { var row = rows[r - x._d1 + k]; if (row) ops.push({ t: 'rdel', tb: x.name, id: row.id }); }
      });
      return this.apply(ops);
    }
    return this.apply([{ t: 'rowsdel', s: sheet, r: r, n: n || 1 }]);
  };
  WB.prototype.insertRows = function (sheet, r, n) {
    var inTable = (this.byRowsSheet[sheet] || []).filter(function (x) { return r >= x._d1 && r <= x._d2 + 1; });
    if (inTable.length) {
      var ops = [], self = this;
      inTable.forEach(function (x) {
        var rows = self.state.tables[x.name].rows, idx = r - x._d1;
        for (var k = 0; k < (n || 1); k++) {
          var op = { t: 'radd', tb: x.name, id: uid(), c: x.columns.map(function () { return null; }) };
          if (idx <= 0) op.at = 0; else op.after = rows[idx - 1].id;
          ops.push(op);
        }
      });
      return this.apply(ops);
    }
    return this.apply([{ t: 'rowsins', s: sheet, r: r, n: n || 1 }]);
  };

  /* ------------------------------------------------------------------------------------------ validation */
  function inSqref(sqref, r, c) {
    for (var i = 0; i < sqref.length; i++) {
      var a = parseArea(sqref[i]);
      if (a && r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2) return a;
    }
    return null;
  }
  SE.inSqref = inSqref;
  WB.prototype.validationAt = function (sheet, r, c) {
    var s = this.sheet(sheet); if (!s) return null;
    var list = s.validations || [];
    for (var i = 0; i < list.length; i++) {
      var hit = inSqref(list[i].sqref, r, c);
      if (hit) return { rule: list[i], origin: hit };
      // validation drawn for a table column applies to rows added later too
      var t = this.tableAt(sheet, r, c);
      if (t) {
        for (var q = 0; q < list[i].sqref.length; q++) {
          var a = parseArea(list[i].sqref[q]);
          if (a && c >= a.c1 && c <= a.c2 && a.r1 <= t._d1 && a.r1 >= t._r1 && r >= t._d1 && r <= t._d2) return { rule: list[i], origin: a };
        }
      }
    }
    return null;
  };
  /* Dropdown choices for a list rule ("a,b,c", a range, a name, a table column). */
  WB.prototype.listOptions = function (v, sheet, r, c) {
    var rule = v.rule, f = rule.f1 || '';
    if (/^".*"$/.test(f)) return f.slice(1, -1).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var val = this.evalAt(f, sheet, r, c, r - v.origin.r1, c - v.origin.c1), out = [], seen = {};
    var push = function (x) { if (x == null || x === '' || isErr(x)) return; var k = toStr(x); if (!seen[k]) { seen[k] = 1; out.push(x); } };
    if (val === LOCKED) { out.locked = true; return out; }  // the choices are on a sheet this person can't see
    if (isRng(val)) val.each(push);
    else if (Array.isArray(val)) matrixOf(val).forEach(function (row) { row.forEach(push); });
    else if (typeof val === 'string') val.split(',').forEach(function (x) { push(x.trim()); });
    return out;
  };
  /* Check a value against the rule for that cell: {ok, message, warn}. */
  WB.prototype.check = function (sheet, r, c, value) {
    var v = this.validationAt(sheet, r, c);
    if (!v) return { ok: true };
    var rule = v.rule, blank = value == null || value === '';
    var fail = function (msg) { return { ok: false, message: rule.error || msg, title: rule.errorTitle || 'Not allowed', warn: rule.errorStyle !== 'stop' }; };
    if (blank) return rule.allowBlank || rule.type === 'any' ? { ok: true } : fail('This field can\'t be left empty.');
    var self = this, dr = r - v.origin.r1, dc = c - v.origin.c1;
    var bound = function (f) { var x = self.evalAt(f, sheet, r, c, dr, dc); return toNum(scalarOf(x)); };
    switch (rule.type) {
      case 'list': {
        var opts = this.listOptions(v, sheet, r, c);
        if (opts.locked) return { ok: true };
        var ok = opts.some(function (o) { return toStr(o).toLowerCase() === toStr(value).toLowerCase(); });
        return ok ? { ok: true } : fail('Pick one of: ' + opts.slice(0, 12).map(toStr).join(', ') + (opts.length > 12 ? '…' : ''));
      }
      case 'whole': case 'decimal': case 'date': case 'time': case 'textLength': {
        var x = rule.type === 'textLength' ? toStr(value).length : toNum(value);
        if (isErr(x)) return fail(rule.type === 'date' ? 'Enter a date.' : 'Enter a number.');
        if (rule.type === 'whole' && Math.floor(x) !== x) return fail('Enter a whole number.');
        var a = bound(rule.f1), b = rule.f2 ? bound(rule.f2) : null, op = rule.op || 'between';
        if (isErr(a)) return { ok: true };
        var res = op === 'between' ? x >= a && x <= b : op === 'notBetween' ? x < a || x > b : op === 'equal' ? x === a : op === 'notEqual' ? x !== a :
          op === 'greaterThan' ? x > a : op === 'lessThan' ? x < a : op === 'greaterThanOrEqual' ? x >= a : op === 'lessThanOrEqual' ? x <= a : true;
        return res ? { ok: true } : fail(SE.describeRule(rule, this, sheet).replace(/^Must be/, 'It must be') + '.');
      }
      case 'custom': {
        // evaluate with the new value in place
        var res2 = this.withValue(sheet, r, c, value, function () { return self.evalAt(rule.f1, sheet, r, c, dr, dc); });
        return res2 === LOCKED || toBool(scalarOf(res2)) === true ? { ok: true } : fail('That value isn\'t allowed here.');
      }
    }
    return { ok: true };
  };
  WB.prototype.withValue = function (sheet, r, c, value, fn) {
    var key = sheet + '!' + r + ',' + c, saved = this.cache;
    this.cache = {}; this.cache[key] = value;
    try { return fn(); } finally { this.cache = saved; }
  };
  var OPS = { between: 'between', notBetween: 'not between', equal: 'equal to', notEqual: 'not equal to', greaterThan: 'more than', lessThan: 'less than',
    greaterThanOrEqual: 'at least', lessThanOrEqual: 'at most' };
  /* A rule in plain words, for the studio and for hints in the app. */
  SE.describeRule = function (rule, wb, sheet) {
    var show = function (f) {
      if (f == null || f === '') return '';
      if (/^-?\d+(\.\d+)?$/.test(f)) { var n = +f; return rule.type === 'date' ? formatValue(n, 'd mmm yyyy') : rule.type === 'time' ? formatValue(n, 'h:mm') : String(n); }
      return f.replace(/^"(.*)"$/, '$1');
    };
    var what = { whole: 'a whole number', decimal: 'a number', date: 'a date', time: 'a time', textLength: 'text with a length' }[rule.type];
    switch (rule.type) {
      case 'list': {
        var f = rule.f1 || '';
        if (/^".*"$/.test(f)) return 'Must be one of: ' + f.slice(1, -1).split(',').map(function (x) { return x.trim(); }).join(', ');
        return 'Must be one of the values in ' + f;
      }
      case 'whole': case 'decimal': case 'date': case 'time': case 'textLength': {
        var op = rule.op || 'between';
        if (op === 'between' || op === 'notBetween') return 'Must be ' + what + ' ' + OPS[op] + ' ' + show(rule.f1) + ' and ' + show(rule.f2);
        return 'Must be ' + what + ' ' + OPS[op] + ' ' + show(rule.f1);
      }
      case 'custom': return 'Must make this formula TRUE: =' + rule.f1;
    }
    return 'Any value';
  };

  /* ------------------------------------------------------------------------------------------ conditional formats */
  WB.prototype.cfAt = function (sheet, r, c) {
    var s = this.sheet(sheet); if (!s || !s.condFormats || !s.condFormats.length) return null;
    var hits = [], self = this, t = this.tableAt(sheet, r, c);
    s.condFormats.forEach(function (cf) {
      var origin = inSqref(cf.sqref, r, c);
      if (!origin && t) {  // formats drawn over a table's first rows follow the table as it grows
        cf.sqref.forEach(function (q) { var a = parseArea(q); if (!origin && a && c >= a.c1 && c <= a.c2 && a.r1 >= t._r1 && a.r1 <= t._d1 + 1 && r >= t._d1 && r <= t._d2) origin = a; });
      }
      if (!origin) return;
      cf.rules.forEach(function (rule) { hits.push({ rule: rule, origin: origin, cf: cf }); });
    });
    if (!hits.length) return null;
    hits.sort(function (a, b) { return a.rule.priority - b.rule.priority; });
    var style = {};
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i], rule = h.rule, dr = r - h.origin.r1, dc = c - h.origin.c1, match = false;
      var v = self.value(sheet, r, c);
      try {
        if (rule.type === 'expression') match = toBool(scalarOf(self.evalAt(rule.formulas[0], sheet, r, c, dr, dc))) === true;
        else if (rule.type === 'cellIs') {
          var a = scalarOf(self.evalAt(rule.formulas[0], sheet, r, c, dr, dc)), b = rule.formulas[1] != null ? scalarOf(self.evalAt(rule.formulas[1], sheet, r, c, dr, dc)) : null;
          var cmp = compare(v, a), op = rule.op;
          match = v != null && v !== '' && (op === 'between' ? cmp >= 0 && compare(v, b) <= 0 : op === 'notBetween' ? cmp < 0 || compare(v, b) > 0 : op === 'equal' ? cmp === 0 :
            op === 'notEqual' ? cmp !== 0 : op === 'greaterThan' ? cmp > 0 : op === 'lessThan' ? cmp < 0 : op === 'greaterThanOrEqual' ? cmp >= 0 : op === 'lessThanOrEqual' ? cmp <= 0 : false);
        } else if (rule.type === 'containsText') match = typeof v === 'string' && v.toLowerCase().indexOf((rule.text || '').toLowerCase()) >= 0;
        else if (rule.type === 'notContainsText') match = typeof v !== 'string' || v.toLowerCase().indexOf((rule.text || '').toLowerCase()) < 0;
        else if (rule.type === 'beginsWith') match = typeof v === 'string' && v.toLowerCase().indexOf((rule.text || '').toLowerCase()) === 0;
        else if (rule.type === 'endsWith') match = typeof v === 'string' && v.toLowerCase().slice(-(rule.text || '').length) === (rule.text || '').toLowerCase();
        else if (rule.type === 'containsBlanks') match = v == null || v === '';
        else if (rule.type === 'notContainsBlanks') match = !(v == null || v === '');
        else if (rule.type === 'containsErrors') match = isErr(v);
        else if (rule.type === 'duplicateValues' || rule.type === 'uniqueValues') {
          var count = 0;
          h.cf.sqref.forEach(function (q) { var ar = parseArea(q); if (!ar) return; new Rng(self, sheet, ar.r1, ar.c1, ar.r2, ar.c2).each(function (x) { if (x != null && x !== '' && compare(x, v) === 0) count++; }); });
          match = v != null && v !== '' && (rule.type === 'duplicateValues' ? count > 1 : count === 1);
        } else if (rule.type === 'colorScale' || rule.type === 'dataBar') {
          if (typeof v !== 'number') continue;
          var lo = Infinity, hi = -Infinity;
          var ar0 = t && h.origin.r2 < t._d2 ? { r1: t._d1, r2: t._d2, c1: h.origin.c1, c2: h.origin.c2 } : h.origin;
          new Rng(self, sheet, ar0.r1, ar0.c1, ar0.r2, ar0.c2).each(function (x) { if (typeof x === 'number') { lo = Math.min(lo, x); hi = Math.max(hi, x); } });
          var pos = hi > lo ? (v - lo) / (hi - lo) : 1;
          if (rule.type === 'dataBar') { style.bar = { pos: pos, color: (rule.colors || [])[0] || '#638EC6' }; }
          else if (!style.fill) style.fill = mix((rule.colors || [])[0] || '#F8696B', (rule.colors || [])[rule.colors && rule.colors.length > 2 ? 2 : 1] || '#63BE7B', pos, rule.colors && rule.colors.length > 2 ? rule.colors[1] : null);
          continue;
        }
      } catch (e) { match = false; }
      if (match) {
        for (var k in rule.style) if (style[k] == null) style[k] = rule.style[k];
        if (rule.stop) break;
      }
    }
    return Object.keys(style).length ? style : null;
  };
  function hexRgb(h) { h = (h || '#000000').replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function mix(a, b, t, mid) {
    if (mid) { if (t < 0.5) { b = mid; t = t * 2; } else { a = mid; t = (t - 0.5) * 2; } }
    var x = hexRgb(a), y = hexRgb(b);
    return '#' + x.map(function (v, i) { var c = Math.round(v + (y[i] - v) * t); return (c < 16 ? '0' : '') + c.toString(16); }).join('');
  }

  /* ------------------------------------------------------------------------------------------ typing values in */
  /* Text someone typed -> a cell value, using the column's format (dates, percents, money). */
  SE.parseInput = function (text, fmt) {
    if (text == null) return null;
    if (typeof text !== 'string') return text;
    var s = text.trim();
    if (s === '') return null;
    if (s[0] === '=' && s.length > 1) return s;
    if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
    if (fmt && isDateFmt(fmt)) {
      var iso = isoToSerial(s); if (iso != null) return iso;
      var m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/.exec(s);
      if (m) { var y = +m[3]; if (y < 100) y += 2000; return dateToSerial(y, +m[2], +m[1]); }
      var t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s);
      if (t) { var h = +t[1] % (t[4] ? 12 : 24) + (t[4] && /pm/i.test(t[4]) ? 12 : 0); return (h * 3600 + (+t[2]) * 60 + (+(t[3] || 0))) / 86400; }
    }
    var n = toNum(s);
    if (typeof n === 'number' && /^[-+$€£¥\d.,%\s]+(e[-+]?\d+)?$/i.test(s)) {
      if (fmt && isPercentFmt(fmt) && !/%$/.test(s) && Math.abs(n) > 1) return n / 100;
      return n;
    }
    return s;
  };

  /* ------------------------------------------------------------------------------------------ input guards */
  /* A guard: {id, tb, col, kind, min, max, list, mode: off | warn | stop}. The same rules as guard_problem in server.py,
     which has the last word: tools/testing/test_guards.py runs both on the same values. */
  function guardKey(v) { return typeof v === 'number' ? 'n' + (+v.toFixed(9)) : 't' + (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v)).trim().toLowerCase(); }
  function guardSay(v, date) { return date ? serialToIso(Math.floor(v)) : String(+(+v).toFixed(6)); }
  function guardWord(v) { var t = v === true ? 'True' : v === false ? 'False' : typeof v === 'number' ? guardSay(v) : String(v); return t.length <= 40 ? t : t.slice(0, 38) + '…'; }
  SE.guardKey = guardKey;
  SE.guardProblem = function (g, cell, others) {
    if (cell && cell.f) return '';
    var v = cell ? cell.v : null, k = g.kind, num = typeof v === 'number';
    if (v == null || (typeof v === 'string' && !v.trim())) return k === 'filled' ? 'This can\'t be left empty.' : '';
    if (k === 'date' || k === 'number' || k === 'whole') {
      if (!num) return 'This should be a ' + (k === 'date' ? 'date' : 'number') + ', not \u201c' + guardWord(v) + '\u201d.';
      if (k === 'whole' && v !== Math.trunc(v)) return 'This should be a whole number.';
      var lo = g.min, hi = g.max, d = k === 'date';
      if ((lo != null && v < lo) || (hi != null && v > hi)) return 'This should be ' + (lo != null && hi != null ? 'between ' + guardSay(lo, d) + ' and ' + guardSay(hi, d) : lo != null ? guardSay(lo, d) + ' or ' + (d ? 'later' : 'more') : guardSay(hi, d) + ' or ' + (d ? 'earlier' : 'less')) + '.';
    } else if (k === 'oneof') {
      var t = (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v)).trim().toLowerCase();
      if (!g.list.some(function (x) { return guardKey(x) === guardKey(v) || String(x).trim().toLowerCase() === t; })) return 'This should be one of: ' + g.list.slice(0, 12).join(', ') + '.';
    } else if (k === 'unique') {
      if (others && others[guardKey(v)]) return '\u201c' + guardWord(v) + '\u201d is already in this list.';
    } else if (k === 'length' && g.max != null && String(v).length > g.max) return 'This should be at most ' + g.max + ' characters.';
    return '';
  };
  /* What the guards say about changes that are already in wb.state: [{id, ci, tb, col, mode, message}]. */
  SE.guardCheck = function (wb, guards, ops) {
    var out = [], touched = {};
    ops.forEach(function (op) {
      var t = op.tb && wb.tableByName(op.tb); if (!t) return;
      var row = wb.rows(t).find(function (r) { return r.id === op.id; }); if (!row) return;
      if (op.t === 'radd') t.columns.forEach(function (c, j) { touched[t.name + '|' + op.id + '|' + j] = { t: t, row: row, j: j }; });
      else if (op.t === 'rset') { var k = t.name + '|' + op.id + '|' + op.ci; if (!touched[k]) touched[k] = { t: t, row: row, j: op.ci, was: op.was }; }
    });
    Object.keys(touched).forEach(function (k) {
      var x = touched[k], cell = x.row.c[x.j], col = x.t.columns[x.j].name;
      if (x.was && (x.was.f || null) === ((cell && cell.f) || null) && (x.was.f || (x.was.v == null ? '' : x.was.v) === (cell && cell.v != null ? cell.v : ''))) return;  // as it was
      guards.forEach(function (g) {
        if (g.mode !== 'warn' && g.mode !== 'stop' || g.tb !== x.t.name || g.col !== col) return;
        var others = null;
        if (g.kind === 'unique') { others = {}; wb.rows(x.t).forEach(function (r) { var c = r.c[x.j]; if (r !== x.row && c && c.v != null && c.v !== '') others[guardKey(c.v)] = 1; }); }
        var m = SE.guardProblem(g, cell, others);
        if (m) out.push({ tb: g.tb, id: x.row.id, ci: x.j, col: col, mode: g.mode, message: m });
      });
    });
    return out;
  };
  /* The rows a guard would complain about today. */
  SE.guardExceptions = function (wb, g) {
    var t = wb.tableByName(g.tb), j = t ? wb.colIndex(t, g.col) : -1, seen = {}, out = [];
    if (j < 0) return out;
    wb.rows(t).forEach(function (r, i) {
      var c = r.c[j], m = SE.guardProblem(g, c, seen);
      if (m) out.push({ id: r.id, r: t._d1 + i, v: c ? c.v : null, message: m });
      if (c && c.v != null && c.v !== '') seen[guardKey(c.v)] = 1;
    });
    return out;
  };
  function niceUp(n) { var p = Math.pow(10, Math.floor(Math.log(n) / Math.LN10)); return [1, 2, 5, 10].map(function (m) { return m * p; }).filter(function (x) { return x >= n; })[0]; }
  /* Guards the data itself suggests: what (almost) every row already keeps to. specs: the screen's columns (their types). */
  SE.suggestGuards = function (wb, t, specs) {
    var out = [], rows = wb.rows(t), n = rows.length;
    if (n < 8) return out;
    var push = function (g) { g.tb = t.name; g.mode = 'off'; g.bad = SE.guardExceptions(wb, g); if (g.bad.length <= Math.max(1, Math.floor(n * 0.1))) { g.id = 'g' + t.name + '-' + g.col.replace(/\W+/g, '') + '-' + g.kind; out.push(g); } };
    t.columns.forEach(function (c, j) {
      if (c.calc) return;
      var spec = (specs || []).filter(function (s) { return s.name === c.name; })[0] || {}, type = spec.type || '', cells = rows.map(function (r) { return r.c[j]; });
      if (cells.some(function (x) { return x && x.f; })) return;
      var vals = cells.map(function (x) { return x ? x.v : null; }).filter(function (v) { return v != null && v !== ''; }), nums = vals.filter(function (v) { return typeof v === 'number'; }).sort(function (a, b) { return a - b; });
      if (vals.length < 8) return;
      var most = nums.length >= vals.length * 0.9, rule = wb.validationAt(t.sheet, t._d1, t._c1 + j), idLike = /(#|\bno\.?|number|\bid|code|sku|ref)$/i.test(c.name);
      var keys = {}, distinct = 0; vals.forEach(function (v) { var k = guardKey(v); if (!keys[k]) { keys[k] = 0; distinct++; } keys[k]++; });
      if (most && /date/.test(type)) {
        var y = function (s) { return +serialToIso(Math.floor(s)).slice(0, 4); }, q = nums[Math.floor(nums.length * 0.05)], top = nums[Math.floor((nums.length - 1) * 0.95)];
        push({ col: c.name, kind: 'date', min: dateToSerial(y(q) - 1, 1, 1), max: dateToSerial(y(top) + 2, 12, 31) });
      } else if (most && !/time/.test(type)) {
        var g = { col: c.name, kind: nums.every(function (v) { return v === Math.trunc(v); }) && !/money|percent/.test(type) ? 'whole' : 'number' }, mid = nums[Math.floor(nums.length / 2)], neg = nums.filter(function (v) { return v < 0; }).length;
        if (neg <= n * 0.1) g.min = 0;
        var far = nums.filter(function (v) { return mid > 0 && v > mid * 20; }).length;
        if (!idLike && far && far <= n * 0.1) g.max = niceUp(nums[nums.length - 1 - far] * 2);
        push(g);
      } else if (!nums.length && distinct >= 2 && distinct <= 12 && distinct <= vals.length / 3 && !(rule && rule.rule.type === 'list' && !/^"/.test(rule.rule.f1 || ''))) {
        // choices that come from a list elsewhere in the workbook change with it, so those are left to the workbook's own rule
        var given = rule && rule.rule.type === 'list' ? wb.listOptions(rule, t.sheet, t._d1, t._c1 + j).map(toStr) : [], list = given.slice(), by = {};
        vals.forEach(function (v) { by[toStr(v)] = (by[toStr(v)] || 0) + 1; });
        if (!given.length) Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).forEach(function (v) { if (by[v] > 1) list.push(v); });
        if (list.length > 1) push({ col: c.name, kind: 'oneof', list: list });
      }
      if (idLike && distinct >= vals.length * 0.9) push({ col: c.name, kind: 'unique' });
      if (vals.length >= n * 0.95 && (idLike || j < 4 || spec.required)) push({ col: c.name, kind: 'filled' });
    });
    return out;
  };
  /* A guard in words. */
  SE.guardText = function (g) {
    var d = g.kind === 'date', say = function (v) { return guardSay(v, d); };
    if (g.kind === 'oneof') return 'One of: ' + g.list.join(', ');
    if (g.kind === 'unique') return 'Never the same twice';
    if (g.kind === 'filled') return 'Never empty';
    if (g.kind === 'length') return 'At most ' + g.max + ' characters';
    return (d ? 'A date' : g.kind === 'whole' ? 'A whole number' : 'A number') + (g.min != null && g.max != null ? ' between ' + say(g.min) + ' and ' + say(g.max) : g.min != null ? ', ' + say(g.min) + (d ? ' or later' : ' or more') : g.max != null ? ', ' + say(g.max) + (d ? ' or earlier' : ' or less') : '');
  };

  /* ------------------------------------------------------------------------------------------ health */
  /* Every formula cell with its value: fn(sheet, r, c, formula, value, table column or null). */
  SE.eachFormula = function (wb, fn) {
    wb.recalc();
    wb.bp.sheets.forEach(function (s) {
      if (s.locked) return;
      var cells = wb.state.sheets[s.name].cells;
      Object.keys(cells).forEach(function (a) { if (!cells[a].f) return; var p = parseA1(a); fn(s.name, p.r, p.c, cells[a].f, wb.value(s.name, p.r, p.c), null); });
      wb.tablesOn(s.name).forEach(function (t) {
        for (var r = t._d1; r <= t._r2; r++) for (var c = t._c1; c <= t._c2; c++) { var x = wb.cellAt(s.name, r, c); if (x && x.f) fn(s.name, r, c, x.f, wb.value(s.name, r, c), { t: t, j: c - t._c1, id: x.row && x.row.id }); }
      });
    });
  };
  /* Formulas that show an error now, one per place: {key: {sheet, a, col, row, code}}. A key follows its row, not its address. */
  SE.formulaErrors = function (wb) {
    var out = {};
    SE.eachFormula(wb, function (sheet, r, c, f, v, tc) {
      if (!isErr(v) || v === LOCKED) return;
      out[tc && tc.id ? tc.t.name + '|' + tc.id + '|' + tc.j : sheet + '!' + addr(r, c)] = { sheet: sheet, a: addr(r, c), code: v.code, f: f, table: tc && tc.t.name, col: tc && tc.t.columns[tc.j].name, row: tc && tc.id };
    });
    return out;
  };
  /* What stops working for someone who can't see these sheets: formulas and dropdowns on the sheets they do see. */
  SE.withoutSheets = function (bp, state, closed) {
    var no = {}, out = [];
    closed.forEach(function (n) { no[n] = 1; });
    var bp2 = Object.assign({}, bp, { sheets: bp.sheets.map(function (s) { return no[s.name] ? Object.assign({}, s, { locked: true }) : s; }), tables: (bp.tables || []).map(function (t) { return Object.assign({}, t); }) });
    var wb = new WB(bp2, state), seen = {};
    SE.eachFormula(wb, function (sheet, r, c, f, v, tc) {
      if (v !== LOCKED) return;
      var k = tc ? tc.t.name + ' \u203a ' + tc.t.columns[tc.j].name : sheet + '!' + addr(r, c);
      if (!seen[k]) { seen[k] = 1; out.push({ kind: 'formula', place: k, f: f }); }
    });
    bp2.sheets.forEach(function (s) {
      if (s.locked) return;
      (s.validations || []).forEach(function (v) {
        if (v.type !== 'list' || /^"/.test(v.f1 || '')) return;
        var a = parseArea(v.sqref[0]), o = a && wb.listOptions({ rule: v, origin: a }, s.name, a.r1, a.c1);
        if (o && o.locked) out.push({ kind: 'list', place: s.name + '!' + v.sqref[0], f: v.f1 });
      });
    });
    return out;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SE;
})(typeof window !== 'undefined' ? window : globalThis);
