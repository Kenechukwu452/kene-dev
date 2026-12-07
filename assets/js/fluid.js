// Background fluid: a small real-time 2D turbulence simulation (stable fluids,
// after Stam 1999), drawn as a black-and-white vorticity map: lighter and darker
// eddies spin in opposite directions; calm fluid fades to the page background.
//
// Small vortices are stirred in continuously, so the flow is always turbulent.
// Every .card on the page is a no-slip solid body: scrolling drags the cards
// through the fluid and sheds swirling shear layers from their edges. Moving the
// cursor stirs the fluid too.
//
// Units are grid cells and 60 Hz frames. The grid is coarse (about 220 cells
// across) and is scaled up with high-quality resampling, so the cost stays small.
//
// Optional: data-speed on the canvas (0.05 to 1, default 1) slows the flow and its
// stirring by advancing the simulation by that fraction of real time, e.g.
// <canvas class="fluid" data-speed="0.4">.
(function () {
  "use strict";

  var canvas = document.querySelector(".fluid");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  var SPEED = Math.max(0.05, Math.min(1, parseFloat(canvas.getAttribute("data-speed")) || 1));
  var root = document.documentElement;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  var cards = Array.prototype.slice.call(document.querySelectorAll(".card"));

  // ---- Tuning ----
  var MAX_COLS = 220;         // grid resolution cap (cells across the screen)
  var ITER = 14;              // pressure-solver iterations per step
  var DAMP = 0.997;           // velocity decay per frame (stops energy piling up)
  var NU = 0.05;              // viscosity (smooths the smallest scales)
  var VORT = 0.06;            // vorticity confinement (keeps eddies crisp)
  var KICK_RATE = 0.15;       // new vortices stirred in per frame
  var KICK_MIN = 0.01;        // vortex strength range
  var KICK_MAX = 0.028;
  var R_MIN = 4;              // vortex radius range, cells
  var R_MAX = 12;
  var W0 = 0.014;             // vorticity shown at about half colour
  var VMAX = 2.5;             // cap on card speed, cells per frame
  var DRAG = [0.6, 0.3, 0.12];// no-slip drag 1, 2 and 3 cells from a card
  var STIR_R = 5;             // cursor stirring radius, cells

  // Black-and-white palettes: [position -1..1, grey level]. The middle is the
  // page background; eddies spinning one way are darker/brighter than the other.
  var PALETTES = {
    light: [[-1, 110], [-0.6, 158], [-0.25, 214], [0, 255], [0.25, 232], [0.6, 198], [1, 160]],
    dark: [[-1, 150], [-0.6, 104], [-0.25, 44], [0, 10], [0.25, 30], [0.6, 68], [1, 108]]
  };

  var N = 0, M = 0, CS = 8, W = 0;
  var u, v, u0, v0, p, dv, curl, solid, solidV, img, pix;
  var small = document.createElement("canvas");    // one pixel per grid cell
  var sctx = small.getContext("2d");
  var blur = "none";
  var LUT = new Uint32Array(256);
  var littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  var tops = [];
  var pointer = { x: 0, y: 0, px: 0, py: 0, moved: false, seen: false };
  var frame = 0, last = 0, quiet = 0;

  // ---- Colour map ----
  function buildLUT() {
    var dark = root.dataset.theme ? root.dataset.theme === "dark" : darkQuery.matches;
    var stops = dark ? PALETTES.dark : PALETTES.light;
    for (var n = 0; n < 256; n++) {
      var t = (n / 255) * 2 - 1, s = 1;
      while (s < stops.length - 1 && t > stops[s][0]) s++;
      var a = stops[s - 1], b = stops[s], f = (t - a[0]) / (b[0] - a[0]);
      var r = Math.round(a[1] + (b[1] - a[1]) * f), g = r, bl = r;
      LUT[n] = littleEndian
        ? ((255 << 24) | (bl << 16) | (g << 8) | r) >>> 0
        : ((r << 24) | (g << 16) | (bl << 8) | 255) >>> 0;
    }
  }

  // ---- Grid ----
  function setup() {
    W = window.innerWidth;
    var H = Math.max(window.innerHeight, root.clientHeight);
    CS = Math.max(6, Math.ceil(W / MAX_COLS));
    N = Math.ceil(W / CS) + 2;
    M = Math.ceil((H * 1.15) / CS) + 2;          // headroom for mobile toolbars
    var n = N * M;
    u = new Float32Array(n); v = new Float32Array(n);
    u0 = new Float32Array(n); v0 = new Float32Array(n);
    p = new Float32Array(n); dv = new Float32Array(n); curl = new Float32Array(n);
    solidV = new Float32Array(n); solid = new Uint8Array(n);
    // The grid is drawn on a small canvas, then scaled up onto the full-size one
    // with high-quality resampling and a blur of about half a cell, so no grid shows.
    small.width = N;
    small.height = M;
    canvas.width = N * CS;
    canvas.height = M * CS;
    canvas.style.width = N * CS + "px";
    canvas.style.height = M * CS + "px";
    blur = "blur(" + (CS * 0.55).toFixed(1) + "px)";
    img = sctx.createImageData(N, M);
    pix = new Uint32Array(img.data.buffer);
    tops = cards.map(function (c) { return c.getBoundingClientRect().top; });
    // Start already turbulent: a scatter of vortices, made incompressible.
    var count = Math.round((N * M) / 700);
    for (var i = 0; i < count; i++) randomKick(1.5);
    for (var it = 0; it < 4; it++) project();
    computeCurl();
    quiet = 0;
  }

  // Bilinear sample of field f at (x, y) in cell coordinates.
  function sample(f, x, y) {
    if (x < 0) x = 0; else if (x > N - 1.001) x = N - 1.001;
    if (y < 0) y = 0; else if (y > M - 1.001) y = M - 1.001;
    var i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = j * N + i;
    return (f[k] * (1 - fx) + f[k + 1] * fx) * (1 - fy) +
           (f[k + N] * (1 - fx) + f[k + N + 1] * fx) * fy;
  }

  // Zero-gradient (open) edges.
  function edges(f) {
    var i, j, last = (M - 1) * N;
    for (i = 0; i < N; i++) { f[i] = f[i + N]; f[last + i] = f[last - N + i]; }
    for (j = 0; j < M; j++) { var k = j * N; f[k] = f[k + 1]; f[k + N - 1] = f[k + N - 2]; }
  }

  // ---- Stirring ----
  // A Gaussian vortex: positive s spins one way, negative the other.
  function kick(ci, cj, s, r) {
    var R = Math.ceil(r * 2.5), r2 = r * r;
    var i0 = Math.max(1, Math.floor(ci - R)), i1 = Math.min(N - 2, Math.ceil(ci + R));
    var j0 = Math.max(1, Math.floor(cj - R)), j1 = Math.min(M - 2, Math.ceil(cj + R));
    for (var j = j0; j <= j1; j++) {
      for (var i = i0, k = j * N + i0; i <= i1; i++, k++) {
        if (solid[k]) continue;
        var dx = i - ci, dy = j - cj, e = s * Math.exp(-(dx * dx + dy * dy) / r2);
        u[k] -= dy * e;
        v[k] += dx * e;
      }
    }
  }
  function randomKick(scale) {
    var s = (KICK_MIN + Math.random() * (KICK_MAX - KICK_MIN)) * (scale || 1);
    kick(1 + Math.random() * (N - 2), 1 + Math.random() * (M - 2),
         Math.random() < 0.5 ? -s : s, R_MIN + Math.random() * (R_MAX - R_MIN));
  }

  function stir() {
    if (!pointer.moved) return false;
    pointer.moved = false;
    var dx = (pointer.x - pointer.px) / CS, dy = (pointer.y - pointer.py) / CS;
    pointer.px = pointer.x;
    pointer.py = pointer.y;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-3) return false;
    if (len > 3) { dx *= 3 / len; dy *= 3 / len; }
    var ci = pointer.x / CS, cj = pointer.y / CS, R2 = STIR_R * STIR_R;
    var i0 = Math.max(1, Math.floor(ci - 2 * STIR_R)), i1 = Math.min(N - 2, Math.ceil(ci + 2 * STIR_R));
    var j0 = Math.max(1, Math.floor(cj - 2 * STIR_R)), j1 = Math.min(M - 2, Math.ceil(cj + 2 * STIR_R));
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var k = j * N + i;
        if (solid[k]) continue;
        var ex = i + 0.5 - ci, ey = j + 0.5 - cj;
        var w = 0.35 * Math.exp(-(ex * ex + ey * ey) / R2);
        u[k] += dx * w;
        v[k] += dy * w;
      }
    }
    return true;
  }

  // ---- Solid bodies: every card, moving with the page ----
  function bodies(dt) {
    solid.fill(0);
    var moving = false;
    for (var c = 0; c < cards.length; c++) {
      var r = cards[c].getBoundingClientRect();
      var vy = frame < 20 ? 0 : (r.top - tops[c]) / CS / dt;   // ignore load-time layout shifts
      tops[c] = r.top;
      if (vy > VMAX) vy = VMAX; else if (vy < -VMAX) vy = -VMAX;
      if (vy !== 0) moving = true;
      if (r.bottom < 0 || r.top > M * CS) continue;
      var i0 = Math.max(1, Math.ceil(r.left / CS)), i1 = Math.min(N - 2, Math.floor(r.right / CS) - 1);
      var j0 = Math.max(1, Math.ceil(r.top / CS)), j1 = Math.min(M - 2, Math.floor(r.bottom / CS) - 1);
      for (var j = j0; j <= j1; j++) {
        var k = j * N + i0;
        for (var i = i0; i <= i1; i++, k++) { solid[k] = 1; solidV[k] = vy; }
      }
    }
    return moving;
  }

  // ---- Solver steps ----
  function computeCurl() {
    for (var j = 1; j < M - 1; j++) {
      for (var i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        curl[k] = 0.5 * ((v[k + 1] - v[k - 1]) - (u[k + N] - u[k - N]));
      }
    }
  }

  function confine(dt) {
    var eps = VORT * dt;
    for (var j = 2; j < M - 2; j++) {
      for (var i = 2, k = j * N + 2; i < N - 2; i++, k++) {
        if (solid[k]) continue;
        var gx = 0.5 * (Math.abs(curl[k + 1]) - Math.abs(curl[k - 1]));
        var gy = 0.5 * (Math.abs(curl[k + N]) - Math.abs(curl[k - N]));
        var c = (curl[k] * eps) / (Math.sqrt(gx * gx + gy * gy) + 1e-6);
        u[k] += gy * c;
        v[k] -= gx * c;
      }
    }
  }

  function advect(dt) {
    u0.set(u);
    v0.set(v);
    var damp = Math.pow(DAMP, dt);
    for (var j = 1; j < M - 1; j++) {
      for (var i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        if (solid[k]) { u[k] = 0; v[k] = solidV[k]; continue; }
        var x = i - u0[k] * dt, y = j - v0[k] * dt;
        u[k] = sample(u0, x, y) * damp;
        v[k] = sample(v0, x, y) * damp;
      }
    }
    edges(u);
    edges(v);
  }

  // No-slip walls: fluid next to a moving card is dragged along with it, so the
  // cards shed shear layers and eddies from their edges.
  function drag() {
    var d1 = DRAG[0], d2 = DRAG[1], d3 = DRAG[2];
    for (var j = 3; j < M - 3; j++) {
      for (var i = 3, k = j * N + 3; i < N - 3; i++, k++) {
        if (solid[k]) continue;
        var w = 0, vs = 0;
        if (solid[k - 1]) { w = d1; vs = solidV[k - 1]; }
        else if (solid[k + 1]) { w = d1; vs = solidV[k + 1]; }
        else if (solid[k - N]) { w = d1; vs = solidV[k - N]; }
        else if (solid[k + N]) { w = d1; vs = solidV[k + N]; }
        else if (solid[k - 2]) { w = d2; vs = solidV[k - 2]; }
        else if (solid[k + 2]) { w = d2; vs = solidV[k + 2]; }
        else if (solid[k - 2 * N]) { w = d2; vs = solidV[k - 2 * N]; }
        else if (solid[k + 2 * N]) { w = d2; vs = solidV[k + 2 * N]; }
        else if (solid[k - 3]) { w = d3; vs = solidV[k - 3]; }
        else if (solid[k + 3]) { w = d3; vs = solidV[k + 3]; }
        else if (solid[k - 3 * N]) { w = d3; vs = solidV[k - 3 * N]; }
        else if (solid[k + 3 * N]) { w = d3; vs = solidV[k + 3 * N]; }
        if (w) {
          u[k] -= u[k] * w;
          v[k] += (vs - v[k]) * w;
        }
      }
    }
  }

  // Make the flow incompressible; open edges (p = 0), solid walls (zero normal gradient).
  function project() {
    var i, j, k, it;
    for (j = 1; j < M - 1; j++) {
      for (i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        dv[k] = solid[k] ? 0 : 0.5 * (u[k + 1] - u[k - 1] + v[k + N] - v[k - N]);
      }
    }
    for (it = 0; it < ITER; it++) {
      for (j = 1; j < M - 1; j++) {
        for (i = 1, k = j * N + 1; i < N - 1; i++, k++) {
          if (solid[k]) continue;
          var s = 0, n = 0;
          if (!solid[k - 1]) { s += p[k - 1]; n++; }
          if (!solid[k + 1]) { s += p[k + 1]; n++; }
          if (!solid[k - N]) { s += p[k - N]; n++; }
          if (!solid[k + N]) { s += p[k + N]; n++; }
          if (n) p[k] = (s - dv[k]) / n;
        }
      }
    }
    for (j = 1; j < M - 1; j++) {
      for (i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        if (solid[k]) continue;
        var pc = p[k];
        var pl = solid[k - 1] ? pc : p[k - 1], pr = solid[k + 1] ? pc : p[k + 1];
        var pu = solid[k - N] ? pc : p[k - N], pd = solid[k + N] ? pc : p[k + N];
        u[k] -= 0.5 * (pr - pl);
        v[k] -= 0.5 * (pd - pu);
      }
    }
  }

  // Viscous diffusion, one explicit step (u0/v0 are free to use as scratch here).
  function diffuse(dt) {
    var a = Math.min(NU * dt, 0.24);
    u0.set(u);
    v0.set(v);
    for (var j = 1; j < M - 1; j++) {
      for (var i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        if (solid[k]) continue;
        u[k] += a * (u0[k - 1] + u0[k + 1] + u0[k - N] + u0[k + N] - 4 * u0[k]);
        v[k] += a * (v0[k - 1] + v0[k + 1] + v0[k - N] + v0[k + N] - 4 * v0[k]);
      }
    }
  }

  function step(dt) {
    confine(dt);
    var n = KICK_RATE * dt;
    while (n > 0) { if (Math.random() < Math.min(n, 1)) randomKick(); n -= 1; }
    advect(dt);
    diffuse(dt);
    drag();
    project();
    computeCurl();
  }

  // ---- Drawing: vorticity through the colour map; cards are left clear ----
  function render(holes) {
    var mid = LUT[128], inv = 1 / (16 * W0);
    pix.fill(mid);
    for (var j = 1; j < M - 1; j++) {
      for (var i = 1, k = j * N + 1; i < N - 1; i++, k++) {
        if (holes && solid[k]) { pix[k] = 0; continue; }
        // 3x3 smoothed vorticity (removes grid-scale speckle)
        var w = (4 * curl[k] + 2 * (curl[k - 1] + curl[k + 1] + curl[k - N] + curl[k + N]) +
                 curl[k - N - 1] + curl[k - N + 1] + curl[k + N - 1] + curl[k + N + 1]) * inv;
        var t = w / (1 + (w < 0 ? -w : w));        // soft clip to (-1, 1)
        pix[k] = LUT[(t * 127.5 + 127.5) | 0];
      }
    }
    sctx.putImageData(img, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = blur;                              // ignored where unsupported
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
    ctx.filter = "none";
  }

  // ---- Main loop: 60 steps a second while scrolling or stirring, 30 when calm ----
  function loop(t) {
    requestAnimationFrame(loop);
    if (!last) { last = t; return; }
    var elapsed = t - last;
    var interval = quiet > 30 ? 33 : 15;
    if (elapsed < interval) return;
    last = t;
    frame++;
    var dt = Math.min(elapsed / 16.67, 2.5);
    var moving = bodies(dt);
    var stirred = stir();
    quiet = moving || stirred ? 0 : quiet + 1;
    step(dt * SPEED);
    render(true);
  }

  // ---- Events ----
  window.addEventListener("pointermove", function (e) {
    if (!pointer.seen) { pointer.px = e.clientX; pointer.py = e.clientY; pointer.seen = true; }
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.moved = true;
  }, { passive: true });

  var resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var H = Math.max(window.innerHeight, root.clientHeight);
      if (window.innerWidth !== W || Math.ceil(H / CS) + 2 > M) {
        setup();
        if (reduceMotion) render(false);
      }
    }, 150);
  });

  function onTheme() {
    buildLUT();
    if (reduceMotion) render(false);
  }
  new MutationObserver(onTheme).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  if (darkQuery.addEventListener) darkQuery.addEventListener("change", onTheme);

  // ---- Start ----
  buildLUT();
  setup();
  if (reduceMotion) {
    render(false);                                  // a still snapshot, no animation
  } else {
    render(true);
    requestAnimationFrame(loop);
  }
})();
