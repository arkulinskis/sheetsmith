/* New Dawn 3D stage: one small, safe wrapper around three.js r158 (same file in every app; source APP_MAKER/new-dawn/kit).
   ND.stage(el, { build(ctx) { ...; return { frame(t, dt), pick(object), resize(w, h), dispose() } }, fov, camera:[x,y,z], look:[x,y,z] })
   -> handle { redraw(), dispose(), ctx }. ctx = { THREE, scene, camera, renderer, el, color(token, fallback), still, small, pickables:[] }
   - The element's own HTML is the still version. It stays visible until the first frame, and for good without WebGL.
   - three.js loads only when the element comes near the screen. Drawing stops off screen, in hidden tabs, and when
     the element leaves the page (everything is disposed then).
   - Reduced motion or `still: true`: one frame, redrawn only on handle.redraw(), resize and picks.
   - Transparent canvas, never captures scrolling. The camera must not follow the scroll position.
   - Push meshes into ctx.pickables and return pick(object) for click/tap. Always give the same action as a real
     button or link in the page too: a canvas can't be reached by keyboard or screen reader. */
(function () {
  if (window.ND) return;
  var loading = null, here = document.currentScript && document.currentScript.src || '';
  function three() {
    if (window.THREE && window.THREE.WebGLRenderer) return Promise.resolve(window.THREE);
    if (!loading) loading = new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = here ? here.replace(/nd-stage\.js.*$/, 'nd-three.min.js?v=158') : '_/theme/nd-three.min.js?v=158';
      s.onload = function () { ok(window.THREE); };
      s.onerror = function () { loading = null; no(new Error('three.js did not load')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  function calm() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function stage(el, opt) {
    if (!el) return null;
    if (el.__nd) el.__nd.dispose();
    var h = { ctx: null }, dead = false, near = false, raf = 0, last = 0, api = {}, R, scene, cam, canvas, started = false;
    function size() {
      var w = Math.max(1, el.clientWidth), hh = Math.max(1, el.clientHeight);
      R.setSize(w, hh, false); cam.aspect = w / hh; cam.updateProjectionMatrix();
      if (api.resize) api.resize(w, hh);
      draw(performance.now());   // resizing empties the canvas: redraw at once, or it flashes blank
    }
    function moving() { return !opt.still && !calm(); }
    function draw(now) {
      if (dead || !R) return;
      var dt = Math.max(0, Math.min(0.05, last ? (now - last) / 1000 : 0.016)); last = now;
      if (api.frame) api.frame(now / 1000, dt);
      R.render(scene, cam);
      if (!el.classList.contains('nd-on')) el.classList.add('nd-on');
    }
    function loop(now) {
      raf = 0;
      if (dead) return;
      if (!el.isConnected) return h.dispose();
      if (!near || document.hidden || !moving()) return;
      draw(now); raf = requestAnimationFrame(loop);
    }
    function wake() { if (!dead && R && !raf) { last = 0; if (moving()) raf = requestAnimationFrame(loop); else draw(performance.now()); } }
    function start() {
      if (started || dead) return; started = true;
      three().then(function (T) {
        if (dead) return;
        canvas = document.createElement('canvas'); canvas.className = 'nd-canvas'; canvas.setAttribute('aria-hidden', 'true');
        var small = el.clientWidth < 600;
        R = new T.WebGLRenderer({ canvas: canvas, alpha: true, antialias: !small, powerPreference: 'low-power' });
        R.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2)); R.setClearColor(0x000000, 0);
        scene = new T.Scene(); cam = new T.PerspectiveCamera(opt.fov || 38, 1, 0.1, 200);
        cam.position.fromArray(opt.camera || [0, 2, 8]); cam.lookAt.apply(cam, opt.look || [0, 0, 0]);
        h.ctx = { THREE: T, scene: scene, camera: cam, renderer: R, el: el, still: !moving(), small: small, pickables: [],
          color: function (token, fallback) {
            // any CSS colour (var, oklch, color-mix) -> THREE.Color, through a 1px canvas
            var v = getComputedStyle(el).getPropertyValue(token).trim() || fallback || '#888', c = document.createElement('canvas').getContext('2d');
            c.canvas.width = c.canvas.height = 1; c.fillStyle = fallback || '#888'; c.fillStyle = v; c.fillRect(0, 0, 1, 1);
            var d = c.getImageData(0, 0, 1, 1).data; return new T.Color('rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')');
          } };
        api = opt.build(h.ctx) || {};
        el.appendChild(canvas); size();
        h.ro = new ResizeObserver(size); h.ro.observe(el);
        canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); el.classList.remove('nd-on'); h.dispose(); });
        if (api.pick) el.addEventListener('click', pick);
        wake();
      }).catch(function (e) { console.warn('ND.stage: still version kept (' + e.message + ')'); el.classList.remove('nd-on'); h.dispose(); });
    }
    function pick(e) {
      if (e.target.closest('a,button,input,select,textarea,label')) return;
      var b = canvas.getBoundingClientRect(), T = h.ctx.THREE, r = new T.Raycaster();
      r.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1), cam);
      var hit = r.intersectObjects(h.ctx.pickables, true)[0];
      if (hit) { api.pick(hit.object, hit); if (!moving()) draw(performance.now()); }
    }
    var io = new IntersectionObserver(function (es) {
      near = es[es.length - 1].isIntersecting; if (near) { start(); wake(); }
    }, { rootMargin: '200px' });
    io.observe(el);
    document.addEventListener('visibilitychange', wake);
    h.redraw = function () { if (R && !moving()) draw(performance.now()); };
    h.dispose = function () {
      if (dead) return; dead = true; cancelAnimationFrame(raf); io.disconnect(); if (h.ro) h.ro.disconnect();
      document.removeEventListener('visibilitychange', wake); el.removeEventListener('click', pick);
      try { if (api.dispose) api.dispose(); } catch (e) { console.warn(e); }
      if (scene) scene.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        [].concat(o.material || []).forEach(function (m) { for (var k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); });
      });
      if (R) { R.dispose(); if (R.forceContextLoss) R.forceContextLoss(); }
      if (canvas) canvas.remove();
      if (el.__nd === h) el.__nd = null;
    };
    el.__nd = h; el.classList.add('nd-stage');
    return h;
  }
  window.ND = { stage: stage, three: three, calm: calm };
})();
