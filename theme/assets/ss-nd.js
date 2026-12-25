/* ss-nd.js: the workbook that folds up into its app (3D, on the landing page, the studio's Overview and shared reports).
     SSFold.mount(el, structure, {onPick(name), folded}) -> {fold(on), pick(name), set(structure), dispose()}
   structure = SS.structure(blueprint, settings): each sheet (names and counts, never cell values), its screen in the app,
   and which sheets feed which. Every sheet is one sheet of paper in three strips; folding it closes the strips, turns the
   packet round and slides it into the app's menu, where its other side is the menu entry. Tubes between the sheets are
   the formulas and dropdown lists that read another sheet. Drawn with ND.stage (nd-stage.js); the same actions exist as
   buttons in Components/SheetFold. */
(function () {
  'use strict';
  var W = 1.72, H = 1.26, MAX = 8, TW = 1.66, TH = 0.42;   // a sheet, how many are drawn, one entry in the app's menu
  function short(ctx, s, w) { s = String(s || ''); if (ctx.measureText(s).width <= w) return s; while (s.length > 1 && ctx.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  var SANS = '"IBM Plex Sans", system-ui, sans-serif', HEAD = '"Space Grotesk", ' + SANS;

  function mount(el, data, opts) {
    opts = opts || {};
    var S = data, ctx = null, api = null, goal = opts.folded ? 1 : 0, at = goal, sel = (S.sheets[0] || {}).name, sheets = [], links = [], app = {}, theme = '', wide = true, view = { w: 1, h: 1 }, mx = 0, my = 0;

    function pal() {
      var dark = getComputedStyle(el).colorScheme.indexOf('dark') >= 0 || document.documentElement.getAttribute('data-theme') === 'dark';
      var c = /^#[0-9a-f]{6}$/i.test(S.color || '') ? S.color : '#1d7a4f';
      return { dark: dark, app: c, paper: dark ? '#e9efe8' : '#ffffff', ink: '#17231c', soft: '#5d6a62', line: dark ? '#c3cec4' : '#d3dbd2', head: dark ? '#d3ddd3' : '#edf1eb',
        body: dark ? '#26352d' : '#22302a', screen: dark ? '#131e18' : '#fbfcfa', sink: dark ? '#e6efe9' : '#17231c', smuted: dark ? '#9fb0a6' : '#5d6a62', sline: dark ? '#2c3d34' : '#e1e7df', amber: '#f0a23a' };
    }
    function canvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    function lum(h) { var n = parseInt(h.slice(1), 16); return (.2126 * (n >> 16) + .7152 * (n >> 8 & 255) + .0722 * (n & 255)) / 255; }

    /* One texture per sheet: the paper (top 768 px) and, under it, the menu entry its other side becomes (256 px). */
    function drawSheet(sh, P, on) {
      var c = sh.canvas, g = c.getContext('2d'), d = sh.d, w = 1024, h = 750;
      g.fillStyle = P.paper; g.fillRect(0, 0, 1024, 1024);
      g.fillStyle = P.head; g.fillRect(0, 0, w, 46); g.fillRect(0, 0, 54, h);
      g.fillStyle = P.soft; g.font = '500 24px ' + SANS; g.textAlign = 'center';
      var n = Math.max(3, Math.min(5, d.cols.length || 4)), cw = (w - 54) / n;
      for (var i = 0; i < n; i++) g.fillText(String.fromCharCode(65 + i), 54 + cw * (i + .5), 32);
      g.strokeStyle = P.line; g.lineWidth = 2;
      var form = d.kind === 'form', y0 = 118, rh = 74;
      for (var r = 0; r < 8; r++) {
        var y = 46 + (r ? 72 + (r - 1) * rh : 0);
        g.fillStyle = P.soft; g.textAlign = 'center'; g.font = '500 24px ' + SANS; if (y < h - 80) g.fillText(String(r + 1), 27, y + 46);
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      g.textAlign = 'left';
      if (form) {   // labels and their results
        d.cols.slice(0, 7).forEach(function (l, k) {
          var y = 46 + (k ? 72 + (k - 1) * rh : 0); if (y > h - 130) return;
          g.fillStyle = P.ink; g.font = '500 32px ' + SANS; g.fillText(short(g, l, w * .52), 74, y + 48);
          g.fillStyle = k % 3 ? P.line : P.amber; rr(g, w * .66, y + 20, w * (k % 2 ? .2 : .28), 32, 8); g.fill();
        });
      } else {
        g.fillStyle = P.app; g.fillRect(54, 46, w - 54, 72);
        g.fillStyle = lum(P.app) > .6 ? P.ink : '#fff'; g.font = '600 32px ' + SANS;
        for (i = 0; i < n; i++) if (d.cols[i]) g.fillText(short(g, d.cols[i], cw - 26), 54 + cw * i + 14, 93);
        for (r = 0; r < 7; r++) for (i = 0; i < n; i++) {
          var x = 54 + cw * i, yy = y0 + r * rh; if (yy > h - 130) continue;
          if (r >= Math.max(3, Math.min(7, d.rows || 0)) && d.rows < 7) continue;
          var seed = (r * 37 + i * 53 + d.name.length * 11) % 10;
          g.fillStyle = i === n - 1 && seed > 6 ? P.amber : P.line; rr(g, x + 14, yy + 22, (cw - 40) * (.42 + seed * .055), 28, 8); g.fill();
        }
      }
      g.strokeStyle = P.line; for (i = 0; i <= n; i++) { g.beginPath(); g.moveTo(54 + cw * i, 0); g.lineTo(54 + cw * i, h); g.stroke(); }
      // the sheet's tab
      g.fillStyle = P.head; g.fillRect(0, h - 78, w, 100);
      g.fillStyle = on ? P.app : P.paper; g.fillRect(54, h - 78, Math.min(700, g.measureText('').width + 40 + (g.font = '700 40px ' + HEAD, g.measureText(d.name).width) + 40), 70);
      g.fillStyle = on && lum(P.app) <= .6 ? '#fff' : P.ink; g.font = '700 40px ' + HEAD; g.fillText(short(g, d.name, 620), 92, h - 30);
      // the other side: its entry in the app's menu
      g.fillStyle = on ? P.app : P.screen; g.fillRect(0, 768, 1024, 256);
      var ink = on ? (lum(P.app) > .6 ? P.ink : '#fff') : P.sink;
      g.globalAlpha = d.hidden ? .55 : 1;
      g.fillStyle = on ? ink : P.app; rr(g, 44, 830, 124, 124, 30); g.fill();
      g.strokeStyle = on ? P.app : (lum(P.app) > .6 ? P.ink : '#fff'); g.lineWidth = 11; g.beginPath();
      if (form) { g.moveTo(80, 920); g.lineTo(80, 890); g.moveTo(106, 920); g.lineTo(106, 862); g.moveTo(132, 920); g.lineTo(132, 878); }
      else { g.moveTo(76, 868); g.lineTo(136, 868); g.moveTo(76, 892); g.lineTo(136, 892); g.moveTo(76, 916); g.lineTo(116, 916); }
      g.stroke();
      g.fillStyle = ink; g.font = '700 78px ' + HEAD; g.fillText(short(g, d.screen || d.name, 790), 206, 890);
      g.globalAlpha *= .78; g.font = '500 50px ' + SANS; g.fillText(short(g, d.hidden ? 'Kept for the formulas' : d.kindLabel, 790), 206, 956); g.globalAlpha = 1;
      sh.tex.needsUpdate = true;
    }

    /* The app's own face: a header, room for the menu, and the screen of the chosen sheet. */
    function drawApp(P) {
      var c = app.canvas, g = c.getContext('2d'), d = S.sheets.filter(function (s) { return s.name === sel; })[0] || S.sheets[0] || { cols: [], buttons: [] }, w = c.width, h = c.height;
      g.fillStyle = P.screen; g.fillRect(0, 0, w, h);
      g.fillStyle = P.sline; g.fillRect(app.menu * w, 0, 3, h);
      g.fillStyle = P.app; rr(g, 34, 34, 72, 72, 18); g.fill();
      g.fillStyle = lum(P.app) > .6 ? P.ink : '#fff'; g.font = '700 36px ' + HEAD; g.textAlign = 'center'; g.fillText(String(S.title || 'A').trim().charAt(0).toUpperCase(), 70, 83); g.textAlign = 'left';
      g.fillStyle = P.sink; g.font = '700 34px ' + HEAD; g.fillText(short(g, S.title, app.menu * w - 145), 124, 82);
      var x = app.menu * w + 46, right = w - 44;
      g.font = '700 58px ' + HEAD; g.fillText(short(g, d.screen || d.name, right - x), x, 104);
      g.font = '500 30px ' + SANS; g.fillStyle = P.smuted; g.fillText(short(g, d.kind === 'table' ? d.rows + (d.rows === 1 ? ' row, ' : ' rows, ') + d.ncols + ' columns' : d.kind === 'form' ? d.ncols + ' fields' : 'the sheet as it is', right - x), x, 148);
      var y = 186, bx = x;
      (d.buttons || []).slice(0, 3).forEach(function (b) {
        g.font = '600 28px ' + SANS; var tw = Math.min(290, g.measureText(b).width) + 44; if (bx + tw > right) return;
        g.fillStyle = P.amber; rr(g, bx, y, tw, 56, 14); g.fill(); g.fillStyle = '#2a1a00'; g.fillText(short(g, b, 290), bx + 22, y + 38); bx += tw + 14;
      });
      if (bx > x) y += 84;
      if (d.kind === 'form') {
        d.cols.slice(0, 8).forEach(function (l, k) {
          var cw = (right - x - 24) / 2, xx = x + (k % 2) * (cw + 24), yy = y + Math.floor(k / 2) * 128; if (yy + 110 > h) return;
          g.fillStyle = P.dark ? '#1c2a23' : '#eef2ec'; rr(g, xx, yy, cw, 110, 16); g.fill();
          g.fillStyle = P.smuted; g.font = '500 28px ' + SANS; g.fillText(short(g, l, cw - 40), xx + 20, yy + 42);
          g.fillStyle = k === 0 ? P.app : P.dark ? '#3a4e43' : '#c9d4c9'; rr(g, xx + 20, yy + 62, cw * (.3 + (k * 17 % 30) / 100), 28, 8); g.fill();
        });
      } else {
        var cols = d.cols.slice(0, 4), cw2 = (right - x) / Math.max(1, cols.length);
        g.fillStyle = P.dark ? '#1c2a23' : '#eef2ec'; rr(g, x - 14, y, right - x + 28, 56, 12); g.fill();
        g.fillStyle = P.smuted; g.font = '600 26px ' + SANS; cols.forEach(function (l, k) { g.fillText(short(g, l, cw2 - 18), x + cw2 * k + 6, y + 37); });
        for (var r = 0; r < Math.min(8, Math.max(3, d.rows || 0)); r++) {
          var yy = y + 72 + r * 66; if (yy + 50 > h) break;
          cols.forEach(function (l, k) {
            var seed = (r * 37 + k * 53 + d.name.length * 11) % 10;
            if (k === cols.length - 1) { g.fillStyle = seed > 5 ? P.amber : P.app; g.globalAlpha = .85; rr(g, x + cw2 * k + 6, yy + 6, cw2 * .55, 36, 18); g.fill(); g.globalAlpha = 1; }
            else { g.fillStyle = P.dark ? '#3a4e43' : '#c9d4c9'; rr(g, x + cw2 * k + 6, yy + 10, (cw2 - 34) * (.45 + seed * .05), 28, 8); g.fill(); }
          });
          g.fillStyle = P.sline; g.fillRect(x - 14, yy + 56, right - x + 28, 2);
        }
      }
      app.tex.needsUpdate = true;
    }

    /* a strip: a thin slab whose front shows its third of the paper and whose back shows blank paper or the menu entry */
    function strip(T, k) {
      var g = new T.BoxGeometry(W, H / 3, .022), uv = g.attributes.uv, i, th = 750 / 1024 / 3;
      for (i = 0; i < 24; i++) {
        var f = Math.floor(i / 4), u = uv.getX(i), v = uv.getY(i);
        if (f === 4) uv.setXY(i, u, 1 - th * (k + 1) + v * th);                                 // front
        else if (f === 5 && k === 2) uv.setXY(i, u, v * 256 / 1024);                             // the menu entry
        else uv.setXY(i, .01 + u * .01, .982 + v * .006);                               // paper
      }
      g.clearGroups(); g.translate(0, -H / 6, 0);
      return g;
    }
    function build(C) {
      var T = C.THREE; ctx = C;
      C.scene.add(new T.HemisphereLight(0xffffff, 0xb9c4ba, 1.5));
      var key = new T.DirectionalLight(0xffffff, 2); key.position.set(-3, 5, 7); C.scene.add(key);
      var rim = new T.DirectionalLight(0xdfeee6, .9); rim.position.set(6, 2, 4); C.scene.add(rim);
      app.root = new T.Group(); C.scene.add(app.root);
      app.W = 4.7; app.H = 3.3; app.menu = (TW + .2) / app.W;
      var s = new T.Shape(), w = app.W / 2 + .1, h = app.H / 2 + .1, q = .22;
      s.moveTo(-w + q, -h); s.lineTo(w - q, -h); s.quadraticCurveTo(w, -h, w, -h + q); s.lineTo(w, h - q); s.quadraticCurveTo(w, h, w - q, h); s.lineTo(-w + q, h); s.quadraticCurveTo(-w, h, -w, h - q); s.lineTo(-w, -h + q); s.quadraticCurveTo(-w, -h, -w + q, -h);
      app.body = new T.Mesh(new T.ExtrudeGeometry(s, { depth: .1, bevelEnabled: true, bevelThickness: .035, bevelSize: .035, bevelSegments: 4, curveSegments: 10 }), new T.MeshStandardMaterial({ roughness: .42, metalness: .35 }));
      app.body.position.z = -.16; app.root.add(app.body);
      app.canvas = canvas(1536, Math.round(1536 * app.H / app.W)); app.tex = new T.CanvasTexture(app.canvas); app.tex.colorSpace = T.SRGBColorSpace; app.tex.anisotropy = 8;
      app.face = new T.Mesh(new T.PlaneGeometry(app.W, app.H), new T.MeshBasicMaterial({ map: app.tex, toneMapped: false })); app.face.position.z = -.012; app.root.add(app.face);
      app.shadow = blob(T, app.W * 1.25, app.H * 1.2, .3); app.shadow.position.set(.12, -.2, -.5); app.root.add(app.shadow);
      fill();
      el.addEventListener('pointermove', move);
      paint(true);
      if (!C.still && !C.small && at === 0 && opts.intro !== false) setTimeout(function () { if (goal === 0 && !el.ssTouched) { goal = 1; if (opts.onFold) opts.onFold(true); } }, 1900);
      api = { frame: frame, resize: resize, pick: function (o) { if (o.userData.name) { choose(o.userData.name, true); } }, dispose: function () { el.removeEventListener('pointermove', move); } };
      return api;
    }
    function blob(T, w, h, a) {
      var c = canvas(128, 128), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 8, 64, 64, 62); r.addColorStop(0, 'rgba(10,20,14,' + a + ')'); r.addColorStop(1, 'rgba(10,20,14,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
      var m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false })); m.renderOrder = -1; return m;
    }
    function drop(o) { o.traverse(function (x) { if (x.geometry) x.geometry.dispose(); if (x.material) { if (x.material.map) x.material.map.dispose(); x.material.dispose(); } }); o.parent.remove(o); }
    function fill() {   // the sheets and the links between them
      var T = ctx.THREE; sheets.forEach(function (s) { drop(s.root); }); links.forEach(function (l) { drop(l.tube); drop(l.dot); }); sheets = []; links = []; ctx.pickables.length = 0;
      S.sheets.slice(0, MAX).forEach(function (d, i) {
        var s = { d: d, i: i, root: new T.Group(), canvas: canvas(1024, 1024), on: null, lift: 0, s: [] };
        s.tex = new T.CanvasTexture(s.canvas); s.tex.colorSpace = T.SRGBColorSpace; s.tex.anisotropy = 8;
        s.mat = new T.MeshStandardMaterial({ map: s.tex, roughness: .88, metalness: 0 });
        var parent = s.root;
        for (var k = 0; k < 3; k++) {
          var hinge = new T.Group(), m = new T.Mesh(strip(T, k), s.mat); m.userData.name = d.name; hinge.add(m); hinge.position.y = k ? -H / 3 : H / 2; parent.add(hinge); parent = hinge; s.s.push(hinge); ctx.pickables.push(m);
        }
        s.shadow = blob(T, W * 1.35, H * 1.3, .26); s.shadow.position.set(.06, -.1, -.24); s.root.add(s.shadow);
        ctx.scene.add(s.root); sheets.push(s);
      });
      app.names = {}; sheets.forEach(function (s) { app.names[s.d.name] = s; });
      S.links.filter(function (l) { return app.names[l.from] && app.names[l.to]; }).slice(0, 7).forEach(function (l, i) {
        var mat = new T.MeshStandardMaterial({ color: '#f0a23a', roughness: .4, transparent: true }), x = { l: l, i: i, tube: new T.Mesh(new T.BufferGeometry(), mat), dot: new T.Mesh(new T.SphereGeometry(.052, 16, 12), mat.clone()), key: '' };
        ctx.scene.add(x.tube); ctx.scene.add(x.dot); links.push(x);
      });
    }
    function paint(force) {
      if (!ctx) return;
      var P = pal(), key = P.dark + P.app; if (key !== theme) { theme = key; force = true; }
      if (force) { app.body.material.color.set(P.body); drawApp(P); }
      sheets.forEach(function (s) { var on = s.d.name === sel; if (force || s.on !== on) { s.on = on; drawSheet(s, P, on); } });
    }
    function home(s) {   // where a sheet stands in the workbook
      var n = sheets.length, cols = n <= 3 ? n : Math.ceil(n / 2), row = n <= 3 ? 0 : Math.floor(s.i / cols), k = s.i % cols, inRow = n <= 3 ? n : row ? n - cols : cols;
      var span = wide ? 4.35 : 4.1, gap = Math.min(wide ? 2.05 : 1.95, cols > 1 ? (span - W) / (cols - 1) + (cols > 2 ? .1 : 0) : 0);
      var x = (k - (inRow - 1) / 2) * gap + (row && inRow < cols ? 0 : 0), y = n <= 3 ? 0 : row ? -.78 : .78;
      return { x: x * (wide ? 1.12 : 1) + (wide ? -2.7 : 0), y: y * (wide ? 1.14 : 1) + (wide ? 0 : 2.05), z: k * .16 + row * .12, ry: wide ? .2 : 0, rz: ((s.i * 7) % 5 - 2) * .008, k: wide ? 1.17 : 1.05 };
    }
    function slot(s) { var n = Math.max(sheets.length, 1), step = Math.min(TH + .05, (app.H - .72) / n), sc = Math.min(TW / W, (step - .04) / (H / 3)); return { x: app.root.position.x + (-app.W / 2 + .1 + TW / 2) * app.k, y: app.root.position.y + (app.H / 2 - .62 - step * (s.i + .5)) * app.k, sx: TW / W * app.k, sy: Math.min(sc, 1) * app.k }; }
    function ease(x) { x = Math.max(0, Math.min(1, x)); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
    function frame(t, dt) {
      var T = ctx.THREE; paint(false);
      if (ctx.still) at = goal; else at += Math.max(-dt / 2.6, Math.min(dt / 3.2, goal - at));
      var done = ease((at - .55) / .45);   // the finished app comes to the middle
      app.k = (wide ? .96 : .86) + (wide ? .2 : .1) * done; app.root.scale.setScalar(app.k);
      app.root.position.set(wide ? 2.78 * (1 - done) : 0, wide ? 0 : -1.72 + 1.5 * done, -.1); app.root.rotation.y = wide ? -.1 * (1 - ease(at)) : 0;
      var n = sheets.length;
      sheets.forEach(function (s) {
        var p = Math.max(0, Math.min(1, (at * (1 + (n - 1) * .22) - s.i * .22))), f = ease(p / .42), g = ease((p - .3) / .7), turn = ease((p - .36) / .46), h = home(s), q = slot(s);
        s.lift += ((s.d.name === sel && p < .05 ? 1 : 0) - s.lift) * Math.min(1, ctx.still ? 1 : dt * 8);
        var fl = ctx.still ? 0 : Math.sin(t * .7 + s.i * 1.7) * .018 * (1 - p);
        s.s[1].rotation.x = Math.PI * .985 * f; s.s[2].rotation.x = -Math.PI * .985 * f;
        s.s[1].position.z = -.026 * f; s.s[2].position.z = .026 * f;
        var cx = h.x + (q.x - h.x) * g, cy = h.y + fl + (q.y - h.y) * g, arc = Math.sin(Math.PI * g) * 1.05;
        // the packet's middle is a third below the paper's top edge
        var sx = h.k + (q.sx - h.k) * g, sy = h.k + (q.sy - h.k) * g;
        s.root.scale.set(sx, sy, 1 - .5 * g);
        s.root.position.set(cx, cy - f * (H / 2 - H / 6) * sy + (1 - g) * f * H / 6 * .4, h.z * (1 - g) + s.lift * .42 + arc + .02 * g);
        s.root.rotation.set(0, h.ry * (1 - g) + Math.PI * turn, h.rz * (1 - g));
        s.shadow.visible = p < .3; s.shadow.material.opacity = 1 - p / .3;
      });
      var P0 = new T.Vector3(), P1 = new T.Vector3();
      links.forEach(function (x) {
        var a = app.names[x.l.from], b = app.names[x.l.to], show = Math.max(0, 1 - at * 7), on = x.l.from === sel || x.l.to === sel;
        x.tube.visible = x.dot.visible = show > .01; if (show <= .01) return;
        var ha = home(a), hb = home(b), side = x.i % 2 ? -1 : 1, key = [ha.x, ha.y, hb.x, hb.y, wide].join();
        if (key !== x.key) {
          x.key = key; P0.set(ha.x + side * .3, ha.y + .28 * side, ha.z + .05); P1.set(hb.x - side * .3, hb.y - .22 * side, hb.z + .05);
          var mid = P0.clone().add(P1).multiplyScalar(.5); mid.z += .8 + x.i * .05; mid.y += side * .28;
          x.curve = new T.QuadraticBezierCurve3(P0.clone(), mid, P1.clone()); x.tube.geometry.dispose(); x.tube.geometry = new T.TubeGeometry(x.curve, 40, .009 + Math.min(.012, x.l.n * .001), 8);
        }
        x.tube.material.opacity = show * (on ? .95 : .28); x.dot.material.opacity = show * (on ? 1 : 0);
        x.dot.position.copy(x.curve.getPoint(ctx.still ? 1 : (t * .32 + x.i * .21) % 1));
      });
      ctx.camera.position.x += ((mx * .5 + (wide ? .15 : 0)) - ctx.camera.position.x) * (ctx.still ? 1 : .06);
      ctx.camera.position.y += ((my * .25 + .1) - ctx.camera.position.y) * (ctx.still ? 1 : .06);
      ctx.camera.lookAt(0, 0, 0);
    }
    function move(e) { if (e.pointerType === 'touch') return; var b = el.getBoundingClientRect(); mx = (e.clientX - b.left) / b.width - .5; my = .5 - (e.clientY - b.top) / b.height; }
    function resize(w, h) {
      view.w = w; view.h = h; wide = w / h > 1.15;
      var bw = wide ? 10.5 : 4.75, bh = wide ? 3.95 : 7.3, half = Math.tan(ctx.camera.fov * Math.PI / 360);
      ctx.camera.position.z = Math.max(bh / 2 / half, bw / 2 / half / (w / h)) + .35;
      paint(false);
    }
    function choose(name, tell) { if (!S.sheets.some(function (s) { return s.name === name; })) return; sel = name; el.ssTouched = true; paint(false); if (ctx) { drawApp(pal()); if (stage) stage.redraw(); } if (tell && opts.onPick) opts.onPick(name); }
    var stage = window.ND && window.ND.stage(el, { fov: 30, camera: [.15, .1, 9], look: [0, 0, 0], build: build });
    var seen = new MutationObserver(function () { if (stage && ctx) { paint(false); stage.redraw(); } });
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (ctx) { paint(true); if (stage) stage.redraw(); } });
    return {
      fold: function (on) { goal = on ? 1 : 0; el.ssTouched = true; if (ctx && ctx.still && stage) stage.redraw(); },
      pick: function (name) { choose(name, false); },
      set: function (d) { S = d; sel = (S.sheets[0] || {}).name; if (ctx) { fill(); theme = ''; paint(true); if (stage) stage.redraw(); } },
      dispose: function () { seen.disconnect(); if (stage) stage.dispose(); }
    };
  }
  window.SSFold = { mount: mount, MAX: MAX };
})();
