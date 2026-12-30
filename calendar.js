(() => {
  'use strict';

  /* The desk calendar. The scene is a picture with a bare page. Both months are
     printed here: February lies on that page, January is a sheet turned over the
     coils in the picture's own perspective.
     "Picture units" are pixels of the 682 x 1024 reference. */

  const TURN = [0.08, 0.64];   // part of the scroll in which the sheet turns
  const MARK = 0.68;           // scroll position at which the heart is drawn
  const PARTY_DELAY = 850;     // ms from the heart to the confetti

  const $ = (id) => document.getElementById(id);
  const section = $('calendar');
  const view = section.firstElementChild;
  const scene = $('calendar-scene');
  const canvas = $('calendar-3d');
  const february = $('calendar-february');
  const party = $('confetti');
  const tap = $('calendar-tap');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (t) => t * t * (3 - 2 * t);

  const HEART = Array.from({ length: 121 }, (_, i) => {
    const a = i / 120 * Math.PI * 2;
    return [16 * Math.sin(a) ** 3, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) - 2.4];
  });

  /* ---------- The printed pages ---------- */

  const SW = 800, SH = 948;    // the sheet as it is printed
  const COLUMNS = [128, 228, 327, 421, 516, 606, 695];
  const HOLES = [158, 194, 218, 261, 303, 345, 386, 428, 467, 504, 541];   // picture units

  // Month 0 or 1. Without paper only the ink is printed, for the page in the picture.
  function print(c, month, scale, paper) {
    c.width = Math.round(SW * scale);
    c.height = Math.round(SH * scale);
    const g = c.getContext('2d');
    g.scale(c.width / SW, c.height / SH);

    const INK = '#33100d', WINE = '#5c0a12', GOLD = '#a8662b';
    const text = (s, x, y, font, colour, spacing = 0) => {
      g.font = font;
      g.fillStyle = colour;
      if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
      g.fillText(s, x + spacing / 2, y);
    };
    const line = (path, colour, width) => {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.stroke(new Path2D(path));
    };
    g.textAlign = 'center';
    g.lineCap = g.lineJoin = 'round';

    if (paper) {
      g.drawImage(paper, 0, 0, SW, SH);
      g.fillStyle = '#4a1d0d';
      for (const x of HOLES) g.fillRect((x - 60) / 527 * SW - 11, 32, 22, 17);
    }

    // Double gold frame with turned-in corners.
    line('M27 112V880Q46 884 50 905Q70 908 78 922H722Q730 908 750 905Q754 884 773 880V112Q752 108 748 88', GOLD, 1.5);
    line('M34 118V873Q56 880 58 899Q76 902 84 915H716Q724 902 742 899Q744 880 766 873V118', GOLD, 1);
    line('M54 868Q74 878 68 912M68 912Q84 892 106 890M68 912Q92 898 112 908M746 868Q726 878 732 912M732 912Q716 892 694 890M732 912Q708 898 688 908', GOLD, 1.6);

    text(['January', 'February'][month], SW / 2, 232, '182px "Great Vibes"', WINE);
    line('M130 322C230 262 320 330 398 318C480 330 570 262 670 322', WINE, 2.4);
    g.save();
    g.translate(SW / 2, 298);
    g.scale(1.3, 1.3);
    g.beginPath();
    HEART.forEach((p) => g.lineTo(...p));
    g.closePath();
    g.lineWidth = 2;
    g.stroke();
    g.restore();

    text('2027', SW / 2, 376, '400 37px Cinzel', INK, 9);
    line('M112 364H318M482 364H688M112 392H716M112 432H716', GOLD, 1.2);
    ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].forEach((d, i) => text(d, COLUMNS[i], 419, '500 21px Cinzel', INK, 1));
    const first = new Date(2027, month, 1).getDay(), days = new Date(2027, month + 1, 0).getDate();
    const step = month ? 76 : 66;   // February has a row less; the heart sits on its last one
    for (let d = 1; d <= days; d++) {
      const i = first + d - 1;
      text(d, COLUMNS[i % 7], 482 + Math.floor(i / 7) * step, '600 37px "Crimson Text"', INK);
    }
    return c;
  }

  /* ---------- The camera ---------- */

  // The corners of the page in the picture give its place in space. FOCAL is the
  // one lens for which those corners belong to a true rectangle.
  const PAGE = [[56.5, 180], [585, 197], [676, 874.5], [136.5, 892]];
  const FOCAL = 5715, MID = [341, 512];
  const PLACE = (() => {
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = PAGE;
    const a = x1 - x2, b = y1 - y2, c = x3 - x2, d = y3 - y2, e = x0 - x1 + x2 - x3, f = y0 - y1 + y2 - y3;
    const den = a * d - c * b, g = (e * d - c * f) / den, h = (a * f - e * b) / den;
    const lift = (x, y, w) => [(x - MID[0] * w) / FOCAL, (y - MID[1] * w) / FOCAL, w];
    const across = lift(x1 - x0 + g * x1, y1 - y0 + g * y1, g);
    const down = lift(x3 - x0 + h * x3, y3 - y0 + h * y3, h);
    const long = Math.hypot(...down);
    const n = [across[1] * down[2] - across[2] * down[1], across[2] * down[0] - across[0] * down[2], across[0] * down[1] - across[1] * down[0]];
    const size = -Math.hypot(...n);
    // The same as a CSS matrix, from the printed sheet to picture units times s.
    const flat = (s) => `matrix3d(${[(x1 - x0 + g * x1) / SW * s, (y1 - y0 + g * y1) / SW * s, 0, g / SW,
      (x3 - x0 + h * x3) / SH * s, (y3 - y0 + h * y3) / SH * s, 0, h / SH, 0, 0, 1, 0, x0 * s, y0 * s, 0, 1].map((v) => v.toFixed(9)).join()})`;
    return { flat, origin: lift(x0, y0, 1), across, down, long, out: n.map((v) => v / size) };   // "out" points at the viewer
  })();

  const COLS = 16, ROWS = 52, STRIDE = 9;

  const VERTEX = `
    attribute vec3 aPos; attribute vec3 aNormal; attribute vec3 aUv;
    uniform vec2 uView, uAt; uniform float uScale;
    varying vec3 vUv; varying vec3 vNormal;
    void main() {
      vUv = aUv; vNormal = aNormal;
      vec2 at = uAt + (aPos.xy / aPos.z * ${FOCAL.toFixed(1)} + vec2(${MID[0].toFixed(1)}, ${MID[1].toFixed(1)})) * uScale;
      vec2 clip = vec2(at.x / uView.x * 2.0 - 1.0, 1.0 - at.y / uView.y * 2.0);
      gl_Position = vec4(clip, (aPos.z - 1.0) * 2.0, 1.0) * aPos.z;
    }`;

  const FRAGMENT = `
    precision highp float;
    uniform sampler2D uArt;
    uniform vec2 uView, uAt; uniform float uScale, uDpr, uShadow, uAlpha;
    varying vec3 vUv; varying vec3 vNormal;
    const vec3 LIGHT = vec3(-0.30, -0.52, -0.80);
    const vec3 FLAT = vec3(${PLACE.out.map((v) => v.toFixed(4)).join(', ')});
    void main() {
      if (uShadow > 0.0) {             // the lifted sheet darkens the page below
        gl_FragColor = vec4(0.10, 0.02, 0.01, 1.0) * uShadow * (0.45 + 0.55 * (1.0 - vUv.y));
        return;
      }
      vec2 pic = (vec2(gl_FragCoord.x / uDpr, uView.y - gl_FragCoord.y / uDpr) - uAt) / uScale;
      if (vUv.z < -0.004 && pic.y > 173.0 + (pic.x - 56.5) * 0.0322
          && pic.x > 52.0 - (pic.y - 185.0) * 0.081 && pic.x < 590.0 + (pic.y - 197.0) * 0.1343) discard;   // behind the calendar

      vec3 n = normalize(vNormal);
      vec3 art = texture2D(uArt, vUv.xy).rgb;
      if (n.z > 0.0) {                 // the blank back, with the print showing through
        art = mix(vec3(0.93, 0.76, 0.60), art, 0.13);
        n = -n;
      }
      float lit = 0.5 + 0.5 * dot(n, LIGHT) / dot(FLAT, LIGHT);
      art *= pow(vec3(clamp(lit, 0.6, 1.14)), vec3(0.6, 1.05, 1.35));
      art *= mix(vec3(1.0), vec3(0.42, 0.20, 0.16), smoothstep(0.0, 0.35, -vUv.z) * smoothstep(170.0, 270.0, pic.y));   // into the shade behind
      gl_FragColor = vec4(art, 1.0) * uAlpha;
    }`;

  function createSheet() {
    const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: true });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Calendar:', gl.getShaderInfoLog(s)); return null; }
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    const u = {};
    for (const n of ['View', 'At', 'Scale', 'Dpr', 'Shadow', 'Alpha']) u[n] = gl.getUniformLocation(program, 'u' + n);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const vertices = new Float32Array((COLS + 1) * (ROWS + 1) * STRIDE);
    const index = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const a = r * (COLS + 1) + c, b = a + COLS + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    ['aPos', 'aNormal', 'aUv'].forEach((n, i) => {
      const slot = gl.getAttribLocation(program, n);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, STRIDE * 4, i * 12);
    });
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());

    // Lifted by its lower edge, the sheet curls towards the viewer; once over the
    // coils its loose end trails behind. The right corner runs slightly ahead.
    const END = 5.9;
    const { origin, across, down, long, out } = PLACE;
    const bend = (t) => {
      for (let c = 0; c <= COLS; c++) {
        const s0 = c / COLS;
        const k = clamp(t + (s0 - 0.5) * 0.1 * Math.sin(Math.PI * t));
        const root = END * smooth(k) ** 1.3;
        const curl = k < 0.5 ? 2.15 * Math.sin(Math.PI * k * 2) : -1.25 * Math.sin(Math.PI * (k * 2 - 1));
        let y = 0, z = 0;
        for (let r = 0; r <= ROWS; r++) {
          const s = r / ROWS, a = root + curl * s ** 1.25, sin = Math.sin(a), cos = Math.cos(a);
          const i = (r * (COLS + 1) + c) * STRIDE;
          for (let j = 0; j < 3; j++) {
            vertices[i + j] = origin[j] + across[j] * s0 + down[j] * y + out[j] * long * z;
            vertices[i + 3 + j] = out[j] * cos - down[j] / long * sin;
          }
          vertices[i + 6] = s0;
          vertices[i + 7] = s;
          vertices[i + 8] = z;
          y += cos / ROWS;
          z += sin / ROWS;
        }
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    };

    return {
      paint(art) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
        for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      },
      render({ width, height, dpr, scale, left, top }, turned) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (turned >= 1) return;
        gl.uniform2f(u.View, width, height);
        gl.uniform2f(u.At, left, top);
        gl.uniform1f(u.Scale, scale);
        gl.uniform1f(u.Dpr, dpr);
        if (turned > 0) {
          gl.uniform1f(u.Shadow, 0.55 * Math.exp(-turned * 6.5));
          bend(0);
          gl.clear(gl.DEPTH_BUFFER_BIT);
        }
        gl.uniform1f(u.Shadow, 0);
        gl.uniform1f(u.Alpha, 1 - smooth(clamp((turned - 0.74) / 0.1)));
        bend(turned);
      },
    };
  }

  /* ---------- Celebration ---------- */

  const COLOURS = ['#f7cf7a', '#e0a04a', '#fff0d2', '#d3142b', '#8f0d1e', '#f2a0a8'];
  const bits = [];
  let raining = false, rained = 0;

  function celebrate() {
    if (calm) return;
    const w = party.clientWidth, h = party.clientHeight, R = Math.random;
    const force = Math.min(1.25, h / 760);
    const add = (x, y, vx, vy, delay) => bits.length < 420 && bits.push({
      x, y, vx, vy, delay, age: 0, life: 4.2 + R() * 2.2,
      kind: R() < 0.24 ? 'heart' : R() < 0.5 ? 'strip' : 'spark',
      size: 5 + R() * 6, colour: COLOURS[Math.floor(R() * COLOURS.length)],
      turn: R() * 7, spin: (R() - 0.5) * 7, flip: R() * 7, flap: 4 + R() * 7, sway: R() * 7,
    });
    for (let i = 0; i < 130; i++) {   // two poppers beside the calendar, one after the other
      const left = i % 2 === 0, a = (left ? -1.02 : -2.12) + (R() - 0.5) * 0.75, v = (640 + R() * 760) * force;
      add(left ? -6 : w + 6, h * 0.76, Math.cos(a) * v, Math.sin(a) * v, left ? 0 : 0.16);
    }
    for (let i = 0; i < 60; i++) add(R() * w, -12 - R() * 40, (R() - 0.5) * 40, 40 + R() * 60, 0.7 + R() * 2.4);
    if (!raining) {
      raining = true;
      requestAnimationFrame(rain);
    }
  }

  function rain(now) {
    const dt = clamp((now - rained) / 1000, 0.001, 0.033);
    rained = now;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = party.clientWidth, h = party.clientHeight;
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (party.width !== cw || party.height !== ch) { party.width = cw; party.height = ch; }
    const g = party.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);

    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      if ((b.delay -= dt) > 0) continue;
      b.age += dt;
      if (b.age > b.life || b.y > h + 20) { bits.splice(i, 1); continue; }
      const drag = Math.exp(-dt * 1.7);
      b.vx *= drag;
      b.vy = b.vy * drag + 330 * dt;      // paper soon settles into a slow fall
      b.x += (b.vx + Math.sin(b.age * 2.6 + b.sway) * 26) * dt;
      b.y += b.vy * dt;
      b.turn += b.spin * dt;
      b.flip += b.flap * dt;

      const c = Math.cos(b.turn) * dpr, s = Math.sin(b.turn) * dpr, f = Math.cos(b.flip);
      g.setTransform(c, s, -s * f, c * f, b.x * dpr, b.y * dpr);
      g.globalAlpha = clamp((b.life - b.age) / 0.8);
      g.fillStyle = b.colour;
      g.beginPath();
      if (b.kind === 'strip') g.rect(-b.size * 0.35, -b.size * 0.8, b.size * 0.7, b.size * 1.6);
      else if (b.kind === 'spark') g.arc(0, 0, b.size * 0.34, 0, 7);
      else for (let j = 0; j < 120; j += 6) g.lineTo(HEART[j][0] * b.size / 20, HEART[j][1] * b.size / 20);
      g.fill();
      if (f < 0 && b.kind !== 'spark') {   // the side turned away from the light
        g.globalAlpha *= 0.28;
        g.fillStyle = '#2a0004';
        g.fill();
      }
    }
    g.globalAlpha = 1;
    if (bits.length) requestAnimationFrame(rain);
    else {
      raining = false;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cw, ch);
    }
  }

  /* ---------- Scroll ---------- */

  function start(paper) {
    let sheet = calm ? null : createSheet();
    let size, shown = 0, before = 0, running = false, marked = false, timer = 0;

    const target = () => {
      const { top, height } = section.getBoundingClientRect();
      return clamp(-top / (height - view.clientHeight));
    };

    const layout = () => {
      const width = view.clientWidth, height = view.clientHeight, dpr = Math.min(2.5, devicePixelRatio || 1);
      const next = { width, height, dpr, scale: scene.offsetWidth / 682, left: scene.offsetLeft, top: scene.offsetTop };
      if (size && Object.keys(next).every((k) => next[k] === size[k])) return;
      size = next;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const sharp = clamp(size.scale * dpr * 0.8, 0.6, 2);
      print(february, 1, sharp);
      february.style.transform = PLACE.flat(size.scale);
      sheet?.paint(print(document.createElement('canvas'), 0, sharp, paper));
    };

    const render = () => {
      const turned = clamp((shown - TURN[0]) / (TURN[1] - TURN[0]));
      sheet?.render(size, turned);

      if (shown > MARK && !marked) {
        marked = true;
        section.classList.add('is-marked');
        timer = setTimeout(celebrate, PARTY_DELAY);
      } else if (marked && turned < 0.85) {   // back to January: ready to be marked again
        marked = false;
        section.classList.remove('is-marked');
        clearTimeout(timer);
      }
    };

    const tick = (now) => {
      const dt = Math.min(0.05, before ? (now - before) / 1000 : 0.016);
      before = now;
      const to = target();
      shown += (to - shown) * (1 - Math.exp(-dt * 9));
      if (Math.abs(to - shown) < 0.0004) shown = to;
      render();
      running = shown !== to;
      if (running) requestAnimationFrame(tick);
    };

    layout();
    if (calm) {   // no movement: February, already marked
      section.classList.add('is-marked');
      new ResizeObserver(layout).observe(view);
      return;
    }
    shown = target();
    render();
    addEventListener('scroll', () => {
      if (running || shown === target()) return;
      running = true;
      before = 0;
      requestAnimationFrame(tick);
    }, { passive: true });
    new ResizeObserver(() => { layout(); render(); }).observe(view);

    // A tap turns the sheet; on February it sets off the confetti again.
    tap.addEventListener('click', () => {
      if (marked) return celebrate();
      const room = section.offsetHeight - view.clientHeight;
      scrollTo({ top: section.getBoundingClientRect().top + scrollY + room * 0.85, behavior: 'smooth' });
    });

    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { sheet = createSheet(); size = null; layout(); render(); });
  }

  const paper = new Image();
  paper.src = window.CALENDAR_PAPER;
  Promise.all([paper.decode(), ...['64px "Great Vibes"', '500 20px Cinzel', '600 25px "Crimson Text"'].map((f) => document.fonts.load(f, 'January 28'))])
    .catch((err) => console.warn('Calendar:', err))
    .then(() => start(paper));
})();
