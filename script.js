(() => {
  'use strict';

  /* ---------- Settings ---------- */

  const TAP_LABEL = 'Tap to reveal';   // replaces "Loading..." when the bar is full
  const AUTO_REVEAL = false;   // true: blow away without a tap (browsers then block the music)
  const NAMES_AT = 3.1;        // video time (s) when the curtain is open and the names appear
  const CURTAIN_HOLD = 700;    // ms the closed curtain waits while the powder lifts
  const LOOP_FROM = 5.2;       // the dance repeats from here, so the curtain never closes again
  const LOOP_FADE = 1000;      // ms
  const MIN_LOAD = 2.6;        // s; the bar never fills faster than this
  const MAX_LOAD = 5;          // s; some phones refuse to buffer video before a tap
  const GRAIN_GAP = 2.2;       // css px between grains of powder
  const MAX_GRAINS = 90000;
  const GLITTERFALL_SPACE = 2900;   // hero: css px² of screen per falling flake; smaller = more glitter
  const LETTERFALL_SPACE = 7000;    // the same for the envelope section
  const REVEAL_TIME = 6.2;     // s from tap until every grain has gone

  const $ = (id) => document.getElementById(id);
  const film = $('film');
  const hold = $('hold');
  const music = $('music');
  const sound = $('sound');
  const preloader = $('preloader');
  const canvas = $('glitter');
  const cue = $('cue');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Artwork layout, in the 576 x 1024 frame of the design ---------- */

  const FRAME = [576, 1024];
  const PANEL = [48, 446, 480, 170];             // label and bar, with room for their glow
  const LABEL = { x: 297, y: 521, width: 224 };  // centre, baseline, width of "Loading..."
  const BAR = { x: 98.4, y: 559.6, w: 378.6, h: 20.2 };
  const FILL = { x: 102.2, y: 562.8, w: 371, h: 14.4 };
  const STAR = [295.6, 351.6];
  const STILL = { x0: 84, y0: 300, x1: 494, y1: 650, soft: 70 };   // rings, label and ornaments hold still

  // Glitter flows along these lines, traced from the artwork, in the order given.
  // spread: how far the moving glitter reaches; grains: bright ones added on top.
  const STREAMS = [
    { spread: 20, grains: 14, line: [[-1, 78], [48, 63], [100, 45], [141, 29], [166, 12], [181, -12]] },
    { spread: 24, grains: 34, line: [[-3, 311], [16, 270], [24, 225], [35, 182], [56, 150], [89, 123], [125, 103], [165, 86], [210, 62], [243, 36], [270, 3], [280, -14]] },
    { spread: 24, grains: 36, line: [[168, 1029], [206, 1005], [245, 988], [291, 975], [340, 964], [382, 943], [426, 928], [450, 894], [470, 861], [498, 829], [535, 803], [580, 780]] },
    { spread: 20, grains: 20, line: [[206, 1005], [250, 986], [300, 974], [350, 971], [400, 966], [456, 954], [517, 931], [580, 904]] },
  ];

  /* ---------- Shaders ---------- */

  // Shared by every program, so the picture and the powder agree on when the
  // wind reaches a given point and where it carries things.
  const COMMON = `
    precision highp float;
    uniform vec2 uRes;      // css px
    uniform float uDpr;
    uniform float uClock;   // seconds since load
    uniform float uBlow;    // seconds since tap, negative before it
    uniform vec2 uTap;      // css px
    uniform vec4 uFrame;    // artwork on screen: x, y, w, h
    uniform vec4 uPanel;    // label and bar on screen: x, y, w, h
    uniform sampler2D uTex;
    uniform sampler2D uFlow;   // rg: glitter direction, b: its strength, a: free to move

    const vec2 FRAME = vec2(576.0, 1024.0);
    const vec2 WIND = vec2(0.93, -0.367);

    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                 mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float span() { return length(uRes); }

    // The gust starts under the finger, runs faster downwind, and lifts the
    // picture in ragged patches rather than as a clean circle.
    float sheetRelease(vec2 p) {
      vec2 d = (p - uTap) / span();
      vec2 w = vec2(dot(p, WIND), dot(p, vec2(-WIND.y, WIND.x))) / span();
      float patch_ = noise(w * vec2(5.0, 11.0)) * 0.65 + noise(w * vec2(14.0, 30.0)) * 0.35;
      return max(0.0, 0.15 + length(d) * 2.3 - dot(d, WIND) * 0.9 + (patch_ - 0.5) * 1.15);
    }

    // The label and bar erode along the wind, first letter to last.
    float panelRelease(vec2 p) {
      vec2 q = (p - uPanel.xy) / uPanel.zw;
      return 0.05 + q.x * 0.95 - (q.y - 0.5) * 0.15 + (noise(p * 0.09) - 0.5) * 0.35;
    }

    // Cheap swirl: neighbours move together, like real eddies.
    vec2 swirl(vec2 q, float t) {
      return vec2(
        cos(q.y * 1.3 + t * 0.9) * sin(q.x * 0.7 - t * 0.5) + 0.5 * cos(q.y * 2.9 - q.x * 1.1 + t * 1.7),
        cos(q.x * 1.2 - t * 0.8) * sin(q.y * 0.8 + t * 0.6) + 0.5 * cos(q.x * 2.7 + q.y * 1.3 - t * 1.5));
    }

    // How far the wind has carried a grain t seconds after it came loose.
    // Each is dragged up to wind speed, heavier ones more slowly.
    vec2 blown(vec2 p, vec4 rnd, float t, float loose) {
      float S = span();
      float drag = 1.3 + rnd.x * 2.2;
      float carried = t - (1.0 - exp(-drag * t)) / drag;
      float gust = 0.55 + 0.75 * noise(p / S * 7.0 + 3.0) + 0.3 * rnd.z;
      vec2 travel = WIND * S * 0.46 * gust * carried;
      vec2 q = (p + travel * 0.7) / S;
      travel += swirl(q * 8.0, uBlow * 1.1) * S * 0.075 * loose;
      travel += swirl(q * 23.0 + rnd.xy * 1.5, uBlow * 2.0) * S * 0.024 * loose;
      travel.y += (rnd.w - 0.4) * S * 0.07 * t * t;   // some sink, some lift
      return travel;
    }

    vec4 place(vec2 p, float alpha) {
      vec2 c = p / uRes * 2.0 - 1.0;
      return alpha <= 0.002 ? vec4(2.0, 2.0, 0.0, 1.0) : vec4(c.x, -c.y, 0.0, 1.0);
    }

    // Slow drift of the whole backdrop, in design px, so nothing hangs still.
    vec2 sway(vec2 f, float t) {
      return 7.5 * vec2(
        sin(f.y * 0.011 + t * 0.85) + 0.6 * sin(f.x * 0.017 - t * 0.62 + 1.0),
        cos(f.x * 0.012 - t * 0.74) + 0.6 * sin(f.y * 0.015 + t * 0.56 + 2.0));
    }
    vec2 toFrame(vec2 p) { return (p - uFrame.xy) / uFrame.zw * FRAME; }
    vec4 flowAt(vec2 f) { return texture2D(uFlow, clamp(f / FRAME, 0.0, 1.0)); }
    vec3 look(vec2 f) { return texture2D(uTex, 1.0 - abs(1.0 - abs(f / FRAME))).rgb; }

    // Step back along the stream; two half steps follow the curve of a ribbon.
    vec2 upstream(vec2 f, float s) {
      vec4 a = flowAt(f);
      f -= (a.rg * 2.0 - 1.0) * a.b * s * 0.5;
      a = flowAt(f);
      return f - (a.rg * 2.0 - 1.0) * a.b * s * 0.5;
    }

    // The artwork at a point on screen and a moment in time. Glitter near a
    // stream travels along it: two copies slide forward in turn, each fading
    // out before it jumps back, which reads as one endless flow.
    // Screens wider than the design get a margin that sinks into the dark.
    vec3 art(vec2 p, float time) {
      vec2 f = toFrame(p);
      float over = max(0.0, max(-f.x, f.x - FRAME.x)) / FRAME.x;
      vec4 m = flowAt(f);
      f += sway(f, time) * m.a;
      vec3 col;
      if (m.b < 0.02) {
        col = look(f);
      } else {
        float a = fract(time / 2.4), b = fract(time / 2.4 + 0.5);
        float wa = 1.0 - abs(2.0 * a - 1.0), wb = 1.0 - wa;
        col = look(upstream(f, (a - 0.5) * 34.0)) * wa + look(upstream(f, (b - 0.5) * 34.0)) * wb;
        col *= mix(1.0, 1.0 / sqrt(wa * wa + wb * wb), m.b * 0.6);   // keeps sparks bright mid-fade
      }
      return mix(col, vec3(0.045, 0.004, 0.006), smoothstep(0.0, 0.05, over));
    }
  `;
  const QUAD_VS = COMMON + `
    attribute vec2 aPos;
    uniform vec4 uBox;
    varying vec2 vPx;
    varying vec2 vUv;
    void main() {
      vPx = uBox.xy + aPos * uBox.zw;
      vUv = aPos;
      gl_Position = place(vPx, 1.0);
    }
  `;

  const SHEET_FS = COMMON + `
    uniform vec3 uStar;   // x, y, artwork scale
    varying vec2 vPx;
    float ray(vec2 d, float a, float len) {
      vec2 n = vec2(cos(a), sin(a));
      return exp(-abs(dot(d, vec2(-n.y, n.x))) * 1.3 - abs(dot(d, n)) / len);
    }
    void main() {
      float cover = 1.0;
      if (uBlow >= 0.0) {
        float grain = hash(floor(vPx * 1.1)) * 0.24;
        cover = 1.0 - smoothstep(0.0, 0.10, uBlow - sheetRelease(vPx) - grain);
        if (cover <= 0.0) discard;
      }
      vec3 col = art(vPx, uClock);

      // The diamond glint on the rings flares now and then.
      vec2 d = (vPx - uStar.xy) / uStar.z;
      float pulse = pow(0.5 + 0.5 * sin(uClock * 1.9), 3.0);
      float star = exp(-length(d) * 0.16) * 0.45
                 + ray(d, 0.35, 15.0) + ray(d, 1.12, 19.0) + ray(d, 2.05, 17.0) + ray(d, 2.85, 13.0);
      col += vec3(1.0, 0.66, 0.34) * star * pulse * 0.55;
      gl_FragColor = vec4(col * cover, cover);
    }
  `;

  // Four rows stacked in one texture: bar outline, bar fill, first label, tap label.
  const PANEL_FS = COMMON + `
    uniform float uShow;    // crossfade to the tap label
    uniform float uEdge;    // right end of the fill, css px
    uniform float uScale;
    varying vec2 vPx;
    varying vec2 vUv;
    vec4 row(float n) { return texture2D(uTex, vec2(vUv.x, (n + clamp(vUv.y, 0.005, 0.995)) * 0.25)); }
    void main() {
      vec4 bar = row(0.0);
      vec4 fill = row(1.0) * (1.0 - smoothstep(uEdge - 16.0 * uScale, uEdge, vPx.x));
      float sheen = exp(-pow((fract(uClock * 0.42) * 1.6 - 0.3 - vUv.x) * 9.0, 2.0));
      fill.rgb *= 1.02 + 0.30 * sheen;
      // Only the glow around the tap label breathes; its letters stay bright.
      vec4 tap = row(3.0);
      tap *= mix(0.72 + 0.28 * sin(uClock * 2.3), 1.0, smoothstep(0.80, 0.97, tap.a));
      vec4 label = row(2.0) * (1.0 - uShow) + tap * uShow;
      vec4 c = bar + fill * (1.0 - bar.a);
      c = label + c * (1.0 - label.a);
      if (uBlow >= 0.0) {
        float r = panelRelease(vPx);
        c *= 1.0 - smoothstep(0.0, 0.10, uBlow - r - hash(floor(vPx * 1.5)) * 0.14);
      }
      gl_FragColor = c;
    }
  `;

  // The picture as powder: every grain keeps the colour of the spot it came from.
  const GRAIN_VS = COMMON + `
    attribute vec2 aPos;
    attribute vec4 aRnd;
    uniform float uGap;
    varying vec3 vCol;
    varying float vAlpha;
    varying float vSoft;
    void main() {
      float t = uBlow - sheetRelease(aPos) - aRnd.y * 0.16;
      float on = step(0.0, t);
      t = max(t, 0.0);
      float loose = 1.0 - exp(-1.6 * t);
      vec2 p = aPos + blown(aPos, aRnd, t, loose);

      // A few drift towards the viewer and go out of focus.
      float near = 1.0 / (1.0 - 0.62 * loose * pow(aRnd.z, 4.0));
      p = uRes * 0.5 + (p - uRes * 0.5) * mix(1.0, near, 0.6);
      vSoft = clamp((near - 1.2) * 0.9, 0.0, 1.0);

      // Most of the picture is nearly black, which would fly like soot. Loose
      // grains catch the light: ruby dust, with a gold glint on every third.
      vec3 col = art(aPos, uClock - t);   // as it looked when it came loose
      vec3 ruby = mix(vec3(0.24, 0.012, 0.012), vec3(0.72, 0.05, 0.035), aRnd.w * aRnd.w);
      float turn = 0.5 + 0.5 * sin(t * (6.0 + aRnd.x * 11.0) + aRnd.z * 6.28);
      float gold = step(0.66, aRnd.y) * pow(turn, 5.0);
      col = col * (1.0 + 0.5 * loose) + ruby * loose * (0.45 + 0.55 * turn)
          + vec3(1.0, 0.64, 0.27) * gold * loose * 1.1;
      vCol = col;

      float life = 1.9 + aRnd.w * 2.0;
      vAlpha = on * (1.0 - smoothstep(life * 0.4, life, t)) * mix(1.0, 0.45, vSoft);
      gl_PointSize = uGap * (1.05 + aRnd.z * 0.5) * mix(1.0, 0.7, loose) * near * uDpr;
      gl_Position = place(p, vAlpha);
    }
  `;

  // Finer gold dust from the label and the bar.
  const DUST_VS = COMMON + `
    attribute vec2 aPos;
    attribute vec4 aRnd;
    varying vec3 vCol;
    varying float vAlpha;
    varying float vSoft;
    void main() {
      float S = span();
      float t = uBlow - panelRelease(aPos) - aRnd.x * 0.14;
      float on = step(0.0, t) * step(0.0, uBlow);
      t = max(t, 0.0);

      // Lighter than the rest: it hangs, curls, then thins out.
      float drag = 1.0 + aRnd.y * 1.6;
      float carried = t - (1.0 - exp(-drag * t)) / drag;
      float loose = 1.0 - exp(-1.3 * t);
      vec2 travel = WIND * S * (0.20 + 0.26 * aRnd.z) * carried;
      vec2 q = (aPos + travel) / S;
      travel += swirl(q * 13.0, uBlow * 1.2) * S * 0.050 * loose;
      travel += swirl(q * 34.0 + aRnd.zw, uBlow * 1.6) * S * 0.017 * loose;
      travel += (aRnd.xw - 0.5) * S * 0.05 * loose * t;
      travel.y -= S * 0.022 * t * t;

      float life = 1.5 + aRnd.w * 1.9;
      float twinkle = 0.65 + 0.35 * sin(t * (7.0 + aRnd.z * 12.0) + aRnd.x * 6.28);
      vAlpha = on * (1.0 - smoothstep(life * 0.3, life, t)) * mix(1.0, twinkle, loose);
      vCol = mix(vec3(1.0, 0.80, 0.47), vec3(1.0, 0.52, 0.20), aRnd.y * (0.35 + 0.65 * loose));
      vSoft = 0.6;
      gl_PointSize = (0.8 + aRnd.z * 0.7) * mix(1.0, 1.35, loose) * uDpr;
      gl_Position = place(aPos + travel, vAlpha);
    }
  `;

  const GRAIN_FS = `
    precision mediump float;
    varying vec3 vCol;
    varying float vAlpha;
    varying float vSoft;
    void main() {
      float d = length(gl_PointCoord * 2.0 - 1.0);
      float k = (1.0 - smoothstep(mix(0.75, 0.05, vSoft), 1.0, d)) * vAlpha;
      if (k < 0.01) discard;
      gl_FragColor = vec4(vCol * k, k * 0.85);
    }
  `;

  // Live glitter over the painted one. aRnd.w tells the kinds apart:
  // 0 twinkles on a painted speck, above 0 is a mote rising at that speed,
  // below 0 is a grain riding a stream (moved by script.js) at that opacity.
  const SPARK_VS = COMMON + `
    attribute vec2 aPos;
    attribute vec4 aRnd;
    uniform float uScale;
    varying vec3 vCol;
    varying float vAlpha;
    void main() {
      float mote = step(0.001, aRnd.w), rider = step(aRnd.w, -0.001);
      vec2 p = aPos;
      vec2 f = toFrame(p);
      p -= (1.0 - mote) * sway(f, uClock) * flowAt(f).a * uScale;
      p.y = mix(p.y, mod(p.y - uClock * aRnd.w * 26.0 * uScale, uRes.y + 20.0) - 10.0, mote);
      p.x += mote * sin(uClock * (0.4 + aRnd.x * 0.7) + aRnd.y * 6.28) * 16.0 * uScale;

      float t = max(0.0, uBlow - sheetRelease(p) - aRnd.y * 0.16);
      float loose = 1.0 - exp(-1.6 * t);
      vec2 at = p + blown(p, vec4(aRnd.xyz, 0.3 + 0.4 * aRnd.y), t, loose);

      float wave = 0.5 + 0.5 * sin(uClock * (1.1 + aRnd.x * 2.6 + rider * 3.0) + aRnd.y * 6.28);
      vAlpha = mix(pow(wave, 4.0), 0.25 + 0.55 * wave, mote);
      vAlpha = mix(vAlpha, -aRnd.w * (0.35 + 0.65 * wave), rider) * (1.0 - smoothstep(0.8, 2.4, t));
      vCol = mix(vec3(1.0, 0.52, 0.18), vec3(1.0, 0.84, 0.56), aRnd.z);
      float size = mix(5.0 + 9.0 * aRnd.z * aRnd.z, 3.0 + 3.0 * aRnd.z, mote);
      size = mix(size, 3.5 + 8.0 * pow(aRnd.z, 6.0), rider);
      gl_PointSize = size * uScale * uDpr;
      gl_Position = place(at, vAlpha);
    }
  `;

  // Soft out-of-focus lights floating upwards.
  const BOKEH_VS = COMMON + `
    attribute vec2 aPos;
    attribute vec4 aRnd;
    uniform float uScale;
    varying vec3 vCol;
    varying float vAlpha;
    void main() {
      float size = (12.0 + 34.0 * aRnd.z * aRnd.z) * uScale;
      vec2 p = aPos;
      p.y = mod(p.y - uClock * (7.0 + 13.0 * aRnd.x) * uScale, uRes.y + 60.0) - 30.0;
      p.x += sin(uClock * (0.25 + aRnd.w * 0.3) + aRnd.y * 6.28) * 22.0 * uScale;
      float t = max(0.0, uBlow - sheetRelease(p));
      float loose = 1.0 - exp(-1.6 * t);
      vAlpha = (0.13 + 0.20 * (1.0 - aRnd.z)) * (0.6 + 0.4 * sin(uClock * (0.5 + aRnd.w) + aRnd.x * 6.28));
      vAlpha *= flowAt(toFrame(p)).a * (1.0 - smoothstep(0.3, 1.5, t));
      vCol = mix(vec3(1.0, 0.34, 0.12), vec3(1.0, 0.62, 0.26), aRnd.w);
      gl_PointSize = size * uDpr;
      gl_Position = place(p + blown(p, aRnd, t, loose), vAlpha);
    }
  `;

  const BOKEH_FS = `
    precision mediump float;
    varying vec3 vCol;
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord * 2.0 - 1.0);
      float k = (0.75 + 0.35 * d * d) * (1.0 - smoothstep(0.78, 1.0, d));
      gl_FragColor = vec4(vCol * k * vAlpha, 0.0);
    }
  `;
  const SPARK_FS = `
    precision mediump float;
    varying vec3 vCol;
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord * 2.0 - 1.0);
      float k = (exp(-d * d * 22.0) + 0.28 * exp(-d * 4.0)) * (1.0 - smoothstep(0.75, 1.0, d));
      gl_FragColor = vec4(vCol * k * vAlpha, 0.0);   // adds light, covers nothing
    }
  `;

  /* ---------- Renderer ---------- */

  function createGlitter(picture) {
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
    // Grains look up their colour in the vertex shader.
    if (!gl || gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 2) return null;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = (vs, fs) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'aPos');
      gl.bindAttribLocation(p, 1, 'aRnd');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const { name } = gl.getActiveUniform(p, i);
        u[name] = gl.getUniformLocation(p, name);
      }
      return { p, u };
    };
    const texture = (source) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !source.data);
      if (source.data) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.w, source.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    };

    const streams = STREAMS.map(traceStream);
    const flow = drawFlow(streams);
    let sheet, panel, grains, dust, sparks, bokeh, artTex;
    try {
      sheet = program(QUAD_VS, SHEET_FS);
      panel = program(QUAD_VS, PANEL_FS);
      grains = program(GRAIN_VS, GRAIN_FS);
      dust = program(DUST_VS, GRAIN_FS);
      sparks = program(SPARK_VS, SPARK_FS);
      bokeh = program(BOKEH_VS, BOKEH_FS);
      const flowTex = texture(flow);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, flowTex);
      gl.activeTexture(gl.TEXTURE0);
      artTex = texture(picture);
    } catch (err) {
      console.warn('Preloader effect disabled:', err);
      return null;
    }

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const grainBuf = gl.createBuffer();
    const dustBuf = gl.createBuffer();
    const sparkBuf = gl.createBuffer();
    const riderBuf = gl.createBuffer();
    const bokehBuf = gl.createBuffer();
    // Specks inside a stream move away, so only the others get a fixed twinkle.
    const specks = findSpecks(picture).filter(([x, y]) => flow.strength(x, y) < 0.15).slice(0, 40);

    let w = 0, h = 0, dpr = 1, gap = GRAIN_GAP, k = 1;
    let frameBox = [0, 0, 1, 1], panelBox = [0, 0, 1, 1];
    let panelTex = null, grainCount = 0, dustCount = 0, sparkCount = 0, bokehCount = 0;

    const fill = (buf, data) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      return data.length / 6;
    };
    const rnd = Math.random;

    // Bright grains riding the streams: most hug the line, some stray.
    const riders = [];
    streams.forEach((stream, i) => {
      for (let n = 0; n < STREAMS[i].grains; n++) {
        const stray = (rnd() + rnd() + rnd() - 1.5) / 1.5;
        riders.push({
          stream,
          at: rnd() * stream.length,
          speed: 28 + rnd() * 62,
          off: stray * (rnd() < 0.5 ? 6 : STREAMS[i].spread),
          wave: rnd() * 6.28,
        });
      }
    });
    const riderData = new Float32Array(riders.length * 6);
    riders.forEach((r, i) => { for (let n = 2; n < 5; n++) riderData[i * 6 + n] = rnd(); });
    gl.bindBuffer(gl.ARRAY_BUFFER, riderBuf);
    gl.bufferData(gl.ARRAY_BUFFER, riderData.byteLength, gl.DYNAMIC_DRAW);

    let ridersAt = 0;
    function moveRiders(clock) {
      const dt = clock - ridersAt;
      ridersAt = clock;
      riders.forEach((r, i) => {
        r.at = (r.at + r.speed * dt) % r.stream.length;
        const [x, y, tx, ty] = r.stream.point(r.at);
        const off = r.off + Math.sin(clock * 1.3 + r.wave) * 3;
        const ends = Math.min(1, r.at / 40, (r.stream.length - r.at) / 40);
        riderData[i * 6] = frameBox[0] + (x - ty * off) * k;
        riderData[i * 6 + 1] = frameBox[1] + (y + tx * off) * k;
        riderData[i * 6 + 5] = -Math.max(0.002, ends);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, riderBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, riderData);
    }

    function buildGrains() {
      gap = Math.max(GRAIN_GAP, Math.sqrt((w * h) / MAX_GRAINS));
      const cols = Math.ceil(w / gap) + 2;
      const count = cols * (Math.ceil(h / gap) + 2);
      const data = new Float32Array(count * 6);
      for (let i = 0, o = 0; i < count; i++) {
        data[o++] = ((i % cols) - 0.5 + (rnd() - 0.5) * 1.2) * gap;
        data[o++] = (Math.floor(i / cols) - 0.5 + (rnd() - 0.5) * 1.2) * gap;
        for (let n = 0; n < 4; n++) data[o++] = rnd();
      }
      grainCount = fill(grainBuf, data);
    }

    function buildSparks() {
      const out = [];
      for (const [x, y] of specks) out.push(frameBox[0] + x * k, frameBox[1] + y * k, rnd(), rnd(), rnd(), 0);
      const motes = Math.min(50, Math.round((w * h) / 14000));
      for (let i = 0; i < motes; i++) out.push(rnd() * w, rnd() * (h + 20), rnd(), rnd(), rnd(), 0.3 + rnd());
      sparkCount = fill(sparkBuf, out);

      const lights = [];
      const n = Math.min(14, Math.round((w * h) / 45000));
      for (let i = 0; i < n; i++) lights.push(rnd() * w, rnd() * (h + 60), rnd(), rnd(), rnd(), rnd());
      bokehCount = fill(bokehBuf, lights);
    }

    function buildPanel() {
      const s = k * dpr;
      const c = drawPanel(s);
      if (panelTex) gl.deleteTexture(panelTex);
      panelTex = texture(c);

      // One grain of dust for every inked half-pixel of the finished panel.
      const rowH = c.height / 4;
      const step = Math.max(1, Math.round(dpr * 0.6));
      const out = [];
      for (const row of [0, 1, 3]) {
        const px = c.getContext('2d').getImageData(0, row * rowH, c.width, rowH).data;
        for (let j = 0; j < rowH; j += step) {
          for (let i = 0; i < c.width; i += step) {
            if (px[(j * c.width + i) * 4 + 3] < 200) continue;
            out.push(panelBox[0] + (i + rnd() * step) / dpr, panelBox[1] + (j + rnd() * step) / dpr,
              rnd(), rnd(), rnd(), rnd());
          }
        }
      }
      dustCount = fill(dustBuf, out);
    }

    function resize() {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);

      // Fills a phone like object-fit: cover; on wider screens it stays a
      // centred portrait picture, the same shape as the hero stage.
      k = w >= 600 ? h / FRAME[1] : Math.max(w / FRAME[0], h / FRAME[1]);
      frameBox = [(w - FRAME[0] * k) / 2, (h - FRAME[1] * k) / 2, FRAME[0] * k, FRAME[1] * k];
      panelBox = [frameBox[0] + PANEL[0] * k, frameBox[1] + PANEL[1] * k, PANEL[2] * k, PANEL[3] * k];
      buildGrains();
      buildSparks();
      buildPanel();
    }

    function use(prog, tex, buf, stride, s) {
      gl.useProgram(prog.p);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const u = prog.u;
      gl.uniform1i(u.uTex, 0);
      gl.uniform1i(u.uFlow, 1);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uDpr, dpr);
      gl.uniform1f(u.uClock, calm ? 0 : s.clock);
      gl.uniform1f(u.uBlow, s.blow);
      gl.uniform2f(u.uTap, s.tap[0], s.tap[1]);
      gl.uniform4fv(u.uFrame, frameBox);
      gl.uniform4fv(u.uPanel, panelBox);
      gl.uniform1f(u.uScale, k);
      gl.uniform1f(u.uGap, gap);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      if (stride) {
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 8);
      } else {
        gl.disableVertexAttribArray(1);
      }
      return u;
    }

    function draw(s) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      let u = use(sheet, artTex, quadBuf, 0, s);
      gl.uniform4f(u.uBox, 0, 0, w, h);
      gl.uniform3f(u.uStar, frameBox[0] + STAR[0] * k, frameBox[1] + STAR[1] * k, k);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (s.blow >= 0) {
        use(grains, artTex, grainBuf, 24, s);
        gl.drawArrays(gl.POINTS, 0, grainCount);
      }

      use(bokeh, artTex, bokehBuf, 24, s);
      gl.drawArrays(gl.POINTS, 0, bokehCount);
      use(sparks, artTex, sparkBuf, 24, s);
      gl.drawArrays(gl.POINTS, 0, sparkCount);
      moveRiders(calm ? 0 : s.clock);
      use(sparks, artTex, riderBuf, 24, s);
      gl.drawArrays(gl.POINTS, 0, riders.length);

      u = use(panel, panelTex, quadBuf, 0, s);
      gl.uniform4fv(u.uBox, panelBox);
      gl.uniform1f(u.uShow, s.show);
      gl.uniform1f(u.uEdge, frameBox[0] + (FILL.x + (FILL.w + 34) * s.progress) * k);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (s.blow >= 0) {
        use(dust, artTex, dustBuf, 24, s);
        gl.drawArrays(gl.POINTS, 0, dustCount);
      }
    }

    const destroy = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
    const labelCentre = () => [frameBox[0] + (FRAME[0] / 2) * k, frameBox[1] + (LABEL.y - 14) * k];

    return { resize, draw, destroy, labelCentre, size: () => [w, h] };
  }

  // A smooth curve through the points of a stream, walkable by distance.
  function traceStream({ line, spread }) {
    const pts = [];
    const spline = (a, b, c, d, t) =>
      0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    for (let i = 0; i < line.length - 1; i++) {
      const [a, b, c, d] = [line[Math.max(0, i - 1)], line[i], line[i + 1], line[Math.min(line.length - 1, i + 2)]];
      for (let t = 0; t < 1; t += 0.1) pts.push([spline(a[0], b[0], c[0], d[0], t), spline(a[1], b[1], c[1], d[1], t)]);
    }
    pts.push(line[line.length - 1]);

    const segs = [];
    let length = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dy);
      segs.push({ x: pts[i][0], y: pts[i][1], tx: dx / l, ty: dy / l, from: length, l });
      length += l;
    }
    const point = (at) => {
      let lo = 0, hi = segs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (segs[mid].from <= at) lo = mid; else hi = mid - 1;
      }
      const s = segs[lo], d = at - s.from;
      return [s.x + s.tx * d, s.y + s.ty * d, s.tx, s.ty];
    };
    return { segs, length, point, spread };
  }

  // A small map telling the shader where glitter flows, how strongly, and
  // which part of the picture must hold still.
  function drawFlow(streams) {
    const w = 72, h = 128, cell = FRAME[0] / w;
    const data = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) * cell, y = (j + 0.5) * cell;
        let dx = 0, dy = 0, strength = 0;
        for (const { segs, spread } of streams) {
          let near = Infinity, best = segs[0];
          for (const s of segs) {
            const d = Math.hypot(s.x + s.tx * s.l * 0.5 - x, s.y + s.ty * s.l * 0.5 - y);
            if (d < near) { near = d; best = s; }
          }
          const pull = Math.exp(-((near / spread) ** 2));
          dx += best.tx * pull;
          dy += best.ty * pull;
          strength = Math.max(strength, pull);
        }
        const l = Math.hypot(dx, dy) || 1;
        const away = Math.hypot(
          Math.max(STILL.x0 - x, 0, x - STILL.x1), Math.max(STILL.y0 - y, 0, y - STILL.y1)) / STILL.soft;
        const free = Math.min(1, away) ** 2 * (3 - 2 * Math.min(1, away));
        const o = (j * w + i) * 4;
        data[o] = (dx / l * 0.5 + 0.5) * 255;
        data[o + 1] = (dy / l * 0.5 + 0.5) * 255;
        data[o + 2] = Math.min(1, strength * 1.3) * free * 255;
        data[o + 3] = free * 255;
      }
    }
    const strength = (x, y) =>
      data[(Math.min(h - 1, Math.floor(y / cell)) * w + Math.min(w - 1, Math.floor(x / cell))) * 4 + 2] / 255;
    return { data, w, h, strength };
  }

  // Bright pinpoints of the painted glitter, in design coordinates.
  function findSpecks(picture) {
    const [W, H] = FRAME;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(picture, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    const lum = (x, y) => px[(y * W + x) * 4] + px[(y * W + x) * 4 + 1] * 1.5;
    const found = [];
    for (let y = 3; y < H - 3; y++) {
      for (let x = 3; x < W - 3; x++) {
        const v = lum(x, y);
        if (v < 300 || (x > 86 && x < 490 && y > 310 && y < 650)) continue;   // skip the rings and ornaments
        let peak = true;
        for (let j = -3; peak && j <= 3; j++) {
          for (let i = -3; i <= 3; i++) if (lum(x + i, y + j) > v) { peak = false; break; }
        }
        if (peak) found.push([x, y]);
      }
    }
    return found.sort(() => Math.random() - 0.5);
  }

  // The live parts of the design, one per row: outline, fill, both labels.
  function drawPanel(s) {
    const c = document.createElement('canvas');
    const rowH = Math.ceil(PANEL[3] * s);
    c.width = Math.ceil(PANEL[2] * s);
    c.height = rowH * 4;
    const ctx = c.getContext('2d', { willReadFrequently: true });

    const row = (n, paint) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, n * rowH, c.width, rowH);
      ctx.clip();
      ctx.translate(0, n * rowH);
      ctx.scale(s, s);
      ctx.translate(-PANEL[0], -PANEL[1]);
      paint();
      ctx.restore();
    };
    const pill = ({ x, y, w, h }) => {
      const r = h / 2;
      ctx.beginPath();
      ctx.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5);
      ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
      ctx.closePath();
    };
    const glow = (color, blur) => {   // shadows ignore the canvas scale
      ctx.shadowColor = color;
      ctx.shadowBlur = blur * s;
    };
    const vertical = (y0, y1, ...colors) => {
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
      return g;
    };

    row(0, () => {
      pill(BAR);
      glow('rgba(255, 120, 30, 0.55)', 5);
      ctx.lineWidth = 2.3;
      ctx.strokeStyle = vertical(BAR.y, BAR.y + BAR.h, '#e9a75a', '#f6bd74', '#dd9445');
      ctx.stroke();
    });

    row(1, () => {
      pill(FILL);
      ctx.fillStyle = '#ffc45e';
      for (const blur of [9, 18, 26]) {
        glow('rgb(255, 96, 14)', blur);
        ctx.fill();
      }
      glow('transparent', 0);
      ctx.fillStyle = vertical(FILL.y, FILL.y + FILL.h, '#fff3c4', '#ffc953', '#ffbd45', '#ffedb4');
      ctx.fill();
      // Cloudy streaks of molten gold.
      ctx.clip();
      for (let i = 0; i < 70; i++) {
        const x = FILL.x + Math.random() * FILL.w, y = FILL.y + Math.random() * FILL.h;
        const r = 5 + Math.random() * 14;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        const tone = i % 2 ? '255, 246, 205' : '250, 164, 40';
        g.addColorStop(0, `rgba(${tone}, 0.35)`);
        g.addColorStop(1, `rgba(${tone}, 0)`);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1.8, 0.35);
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.restore();
      }
    });

    const family = getComputedStyle(cue).fontFamily;
    ctx.font = `100px ${family}`;
    const size = (LABEL.width / ctx.measureText('Loading...').width) * 100;
    const label = (text, x, colors, glows) => () => {
      ctx.font = `${size}px ${family}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = vertical(LABEL.y - 48, LABEL.y + 18, ...colors);
      for (const blur of glows) {
        glow('rgba(255, 84, 16, 0.85)', blur);
        ctx.fillText(text, x, LABEL.y);
      }
      glow('transparent', 0);
      ctx.fillText(text, x, LABEL.y);
    };
    row(2, label('Loading...', LABEL.x, ['#fcd08a', '#f3b765', '#e9a04a'], [20]));
    row(3, label(TAP_LABEL, FRAME[0] / 2 + 1, ['#ffe9bd', '#ffd28a', '#f8b55c'], [10, 22, 32]));
    return c;
  }

  /* ---------- Preloader ---------- */

  const state = { clock: 0, blow: -1, tap: [0, 0], show: 0, progress: 0 };
  let glitter = null;
  let ready = false;
  let revealed = false;
  let done = false;
  let last = 0;

  // How full the bar should be: what the video has buffered, but always
  // creeping a little, and never faster than MIN_LOAD.
  function loadTarget() {
    if (state.clock > MAX_LOAD) return 1;
    const got = film.readyState >= 4 ? 1
      : film.buffered.length && film.duration ? film.buffered.end(film.buffered.length - 1) / film.duration : 0;
    const creep = 0.6 * (1 - Math.exp(-state.clock / 2));
    return Math.min(Math.max(got, creep), state.clock / MIN_LOAD);
  }

  function frame(now) {
    if (done) return;
    // Clamped, so a stall while the video starts can't skip part of the gust.
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
    last = now;
    state.clock += dt;
    if (!ready) {
      state.progress = Math.max(state.progress,
        state.progress + (loadTarget() - state.progress) * (1 - Math.exp(-dt * 7)));
      if (state.progress > 0.985) onReady();
    } else {
      state.progress = Math.min(1, state.progress + dt * 0.1);
      if (!AUTO_REVEAL) state.show = Math.min(1, state.show + dt / 0.9);
    }
    if (state.blow >= 0) state.blow += dt;
    glitter.draw(state);
    if (state.blow > REVEAL_TIME) return finish();
    requestAnimationFrame(frame);
  }

  function finish() {
    done = true;
    glitter?.destroy();
    preloader.remove();
  }

  function onReady() {
    if (ready) return;
    ready = true;
    if (AUTO_REVEAL) {
      setTimeout(reveal, 500);
      return;
    }
    cue.textContent = TAP_LABEL;
    preloader.disabled = false;
  }

  function reveal(e) {
    if (revealed || !ready) return;
    revealed = true;
    preloader.classList.add('is-leaving');
    document.body.classList.remove('is-loading');
    startFilm();
    startGlitterfall($('glitterfall'), GLITTERFALL_SPACE);
    startGlitterfall($('letterfall'), LETTERFALL_SPACE);

    if (!glitter || calm) {
      preloader.classList.add('is-fading');
      setTimeout(finish, 950);
      return;
    }
    // Keyboard activation reports no pointer position; blow from the label.
    state.tap = e?.detail ? [e.clientX, e.clientY] : glitter.labelCentre();
    state.blow = 0;
  }

  /* ---------- Film ---------- */

  function startFilm() {
    film.muted = true;
    // The tap unlocks sound on phones, so the song starts here with the picture.
    startMusic();
    // Start the picture at once, then hold on the first frame until the powder has begun to lift.
    film.play().then(() => {
      if (calm) return;
      film.pause();
      film.currentTime = 0;
      setTimeout(playFilm, CURTAIN_HOLD);
    }, playFilm);
  }

  function playFilm() {
    film.muted = true;
    film.play().catch(() => document.body.classList.add('show-names'));
  }

  function startMusic() {
    music.muted = false;
    music.play().then(() => setMuted(false), () => setMuted(true));
  }

  function setMuted(muted) {
    music.muted = muted;
    sound.setAttribute('aria-pressed', String(muted));
    sound.setAttribute('aria-label', muted ? 'Play music' : 'Mute music');
    if (!muted && music.paused) music.play().catch(() => setMuted(true));
  }

  // Dissolve from a still of the last frame into the dance.
  function loopDance() {
    hold.width = film.videoWidth;
    hold.height = film.videoHeight;
    hold.getContext('2d').drawImage(film, 0, 0);
    hold.style.opacity = 1;
    film.addEventListener('seeked', () => {
      film.muted = true;
      film.play().catch(() => {});
      hold.animate([{ opacity: 1 }, { opacity: 0 }], { duration: LOOP_FADE, easing: 'ease-in-out' });
      hold.style.opacity = 0;
    }, { once: true });
    film.currentTime = LOOP_FROM;
  }

  film.addEventListener('timeupdate', () => {
    if (film.currentTime >= NAMES_AT) document.body.classList.add('show-names');
    if (!film.seeking && film.duration - film.currentTime < 0.3) loopDance();
  });
  film.addEventListener('ended', () => { if (!film.seeking) loopDance(); });
  sound.addEventListener('click', () => setMuted(!music.muted));

  /* ---------- Falling glitter ---------- */

  function startGlitterfall(fall, space) {
    if (calm) return;
    const ctx = fall.getContext('2d');
    const rnd = Math.random;
    let w = 0, h = 0, dpr = 1, flakes = [], time = 0, before = 0, seen = false;

    // A soft spark, drawn once and stamped for every flake.
    const spark = (rgb) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, `rgba(${rgb}, 1)`);
      g.addColorStop(0.12, `rgba(${rgb}, 0.75)`);
      g.addColorStop(0.35, `rgba(${rgb}, 0.16)`);
      g.addColorStop(1, `rgba(${rgb}, 0)`);
      x.fillStyle = g;
      x.fillRect(0, 0, 64, 64);
      return c;
    };
    const tints = [['#ffc766', spark('255, 142, 52')], ['#ff9f43', spark('255, 104, 28')], ['#ffe2a8', spark('255, 170, 84')]];

    const flake = () => {
      const near = rnd() ** 2;   // most are small and far away
      return {
        x: rnd() * w,
        y: rnd() * h,
        size: 1.4 + near * 2.2,
        speed: 24 + near * 38 + rnd() * 12,
        sway: 6 + rnd() * 16,
        turn: 1.4 + rnd() * 2.6,
        phase: rnd() * 6.28,
        tint: tints[Math.floor(rnd() * tints.length)],
      };
    };

    const fit = () => {
      w = fall.clientWidth;
      h = fall.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      fall.width = Math.round(w * dpr);
      fall.height = Math.round(h * dpr);
      const count = Math.min(130, Math.round((w * h) / space));
      flakes = Array.from({ length: count }, (_, i) => flakes[i] || flake());
    };

    const tick = (now) => {
      if (!seen) return;
      const dt = Math.min(0.05, before ? (now - before) / 1000 : 0);
      before = now;
      time += dt;
      const breeze = 7 * Math.sin(time * 0.31) + 5 * Math.sin(time * 0.83 + 1);
      const arrive = Math.min(1, time / 3);

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, fall.width, fall.height);
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.x += breeze * (f.size / 2) * dt;
        if (f.y > h) {
          f.y = -8;
          f.x = rnd() * w;
        }
        if (f.x < -20) f.x += w + 40;
        if (f.x > w + 20) f.x -= w + 40;

        // Tumbling: a flake flashes when its face turns to the light, and
        // thins to a sliver in between. It melts away near the floor.
        const spin = time * f.turn + f.phase;
        const face = Math.abs(Math.cos(spin));
        const flash = face ** 6;
        const alpha = arrive * Math.min(1, (h - f.y) / (h * 0.2));
        const x = f.x + Math.sin(time * 0.7 + f.phase) * f.sway;

        ctx.setTransform(dpr, 0, 0, dpr, x * dpr, f.y * dpr);
        const r = f.size * (2.6 + 3.4 * flash);
        ctx.globalAlpha = alpha * (0.22 + 0.78 * flash);
        ctx.drawImage(f.tint[1], -r, -r, r * 2, r * 2);
        ctx.rotate(spin * 0.5);
        ctx.globalAlpha = alpha * (0.35 + 0.65 * face);
        ctx.fillStyle = f.tint[0];
        ctx.fillRect(-f.size / 2, (-f.size / 2) * (0.25 + 0.75 * face), f.size, f.size * (0.25 + 0.75 * face));
      }
      requestAnimationFrame(tick);
    };

    fit();
    addEventListener('resize', fit);
    // Rests while its section is off screen.
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting === seen) return;
      seen = entry.isIntersecting;
      before = 0;
      if (seen) requestAnimationFrame(tick);
    }).observe(fall);
  }

  /* ---------- Letter rising from the envelope ---------- */

  // In units of the 576 x 1024 frame.
  const TUCKED = 694;   // how far below its final place the letter starts
  const CARD_HEIGHT = 1024;

  function startLetter() {
    const section = $('letter');
    const view = section.firstElementChild;
    const card = $('card');
    const ease = (from, to, p) => {
      const t = Math.min(1, Math.max(0, (p - from) / (to - from)));
      return t * t * (3 - 2 * t);
    };
    let shown = -1, before = 0, running = false;

    const target = () => {
      const { top, height } = section.getBoundingClientRect();
      return Math.min(1, Math.max(0, -top / (height - view.clientHeight)));
    };

    const pose = (p) => {
      const rise = ease(0.04, 0.88, p);
      card.style.transform = `translate3d(0, ${(1 - rise) * TUCKED / CARD_HEIGHT * 100}%, 0)`;
    };

    if (calm) {   // no movement: it simply stands in its final pose
      pose(1);
      return;
    }

    // Follows the scroll with a little weight, then stops until the next one.
    const tick = (now) => {
      const dt = Math.min(0.05, before ? (now - before) / 1000 : 0.016);
      before = now;
      const to = target();
      shown += (to - shown) * (1 - Math.exp(-dt * 9));
      if (Math.abs(to - shown) < 0.0004) shown = to;
      pose(shown);
      running = shown !== to;
      if (running) requestAnimationFrame(tick);
    };
    const wake = () => {
      if (running) return;
      running = true;
      before = 0;
      requestAnimationFrame(tick);
    };

    shown = target();
    pose(shown);
    addEventListener('scroll', wake, { passive: true });
    addEventListener('resize', wake);
  }

  /* ---------- Start ---------- */

  preloader.addEventListener('click', reveal);

  async function init() {
    if (film.readyState === 0) film.load();
    music.load();

    const picture = new Image();
    picture.src = window.PRELOADER_ART;
    try {
      await Promise.all([picture.decode(), document.fonts.load('80px "Great Vibes"', TAP_LABEL)]);
      glitter = createGlitter(picture);
    } catch (err) {
      console.warn('Preloader effect disabled:', err);
    }

    if (glitter) {
      glitter.resize();
      glitter.draw(state);
      preloader.classList.add('is-drawn');
      requestAnimationFrame(frame);
      addEventListener('resize', () => {
        if (revealed) return;
        const [w, h] = glitter.size();
        if (canvas.clientWidth !== w || canvas.clientHeight !== h) glitter.resize();
      });
      return;
    }

    preloader.classList.add('no-webgl');
    preloader.style.backgroundImage = `url(${window.PRELOADER_ART})`;
    if (film.readyState >= 3) return onReady();
    film.addEventListener('canplay', onReady, { once: true });
    setTimeout(onReady, MAX_LOAD * 1000);
  }

  /* ---------- Family blessings: a golden glance and sprinkles as the section comes into view ---------- */

  function startFamily() {
    const family = $('family');
    const frame = family && family.querySelector('.family__frame');
    const sprinkles = family && family.querySelector('.family__sprinkles');
    if (!family || !frame || !sprinkles) return;
    if (calm || !('IntersectionObserver' in window)) return;

    family.classList.add('is-armed');

    const ctx = sprinkles.getContext('2d');
    const rnd = Math.random;
    let flakes = [];
    let seen = false;
    let before = 0;
    let time = 0;
    let w = 0;
    let h = 0;
    let dpr = 1;

    const flake = () => ({
      x: rnd() * Math.max(w, 1),
      y: rnd() * Math.max(h, 1),
      size: 0.8 + rnd() * 1.7,
      speed: 10 + rnd() * 18,
      sway: 7 + rnd() * 12,
      phase: rnd() * Math.PI * 2,
      turn: 0.7 + rnd() * 1.5,
    });

    const fit = () => {
      w = frame.clientWidth;
      h = frame.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      sprinkles.width = Math.round(w * dpr);
      sprinkles.height = Math.round(h * dpr);
      const count = Math.min(48, Math.round((w * h) / 7800));
      flakes = Array.from({ length: count }, (_, i) => flakes[i] || flake());
    };

    const tick = (now) => {
      if (!seen) return;
      const dt = Math.min(0.05, before ? (now - before) / 1000 : 0);
      before = now;
      time += dt;
      const breeze = 6 * Math.sin(time * 0.37) + 3 * Math.sin(time * 0.9);
      const arrive = Math.min(1, time / 0.8);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.x += breeze * (f.size / 2) * dt;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = rnd() * w;
        }
        if (f.x < -8) f.x += w + 16;
        if (f.x > w + 8) f.x -= w + 16;

        const flash = Math.abs(Math.cos(time * f.turn + f.phase)) ** 5;
        const x = f.x + Math.sin(time * 0.8 + f.phase) * f.sway * 0.1;
        ctx.globalAlpha = arrive * (0.28 + 0.7 * flash);
        ctx.fillStyle = flash > 0.5 ? '#ffe7b0' : '#e2b15a';
        ctx.beginPath();
        ctx.arc(x, f.y, f.size * (0.75 + flash), 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    };

    fit();
    addEventListener('resize', fit);

    const watch = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) family.classList.add('is-inview');
      if (entry.isIntersecting === seen) return;
      seen = entry.isIntersecting;
      before = 0;
      if (seen) {
        fit();
        requestAnimationFrame(tick);
      }
    }, { threshold: 0.28 });
    watch.observe(family);
  }

  function startRsvp() {
    const form = $('rsvp-form');
    const note = $('rsvp-note');
    const send = form.querySelector('.rsvp__send');
    const guests = $('rsvp-guests');
    const pop = $('rsvp-pop');
    const popTitle = $('rsvp-pop-title');
    const popText = $('rsvp-pop-text');
    const popOk = $('rsvp-pop-ok');
    let popReturn = null;
    const say = (text, button) => {
      note.textContent = text;
      send.textContent = button;
    };
    const closePop = () => {
      if (pop.hidden) return;
      pop.hidden = true;
      pop.classList.remove('is-ok', 'is-fail');
      document.body.classList.remove('is-pop');
      if (popReturn && typeof popReturn.focus === 'function') popReturn.focus();
    };
    const showPop = (ok, title, text) => {
      popTitle.textContent = title;
      popText.textContent = text;
      pop.classList.toggle('is-ok', ok);
      pop.classList.toggle('is-fail', !ok);
      popReturn = send;
      pop.hidden = false;
      document.body.classList.add('is-pop');
      popOk.focus();
    };
    popOk.addEventListener('click', closePop);
    pop.addEventListener('click', (event) => {
      if (event.target === pop) closePop();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePop();
    });
    const saved = localStorage.getItem('cj-rsvp');
    if (saved) {
      try {
        const data = JSON.parse(saved);
        $('rsvp-name').value = data.name || '';
        $('rsvp-phone').value = data.phone || '';
        guests.value = data.guests || '';
        const choice = form.querySelector(`input[name="attend"][value="${data.attend}"]`);
        if (choice) choice.checked = true;
      } catch (err) { /* Ignore a damaged saved reply. */ }
    }

    const syncGuests = () => {
      const attending = form.attend.value === 'Yes';
      guests.disabled = form.attend.value === 'No';
      if (!attending && form.attend.value === 'No') guests.value = '0';
      if (attending && guests.value === '0') guests.value = '';
    };
    form.addEventListener('change', syncGuests);
    syncGuests();

    const sheetUrl = 'https://script.google.com/macros/s/AKfycbw2mGSynEKhEUX9_7dzBDg7aM5kZ_bgj5Gr8SOem318y--Jbpoef2pulskF6L7eBRDW/exec';
    const saveToSheet = async (reply) => {
      const response = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(reply)
      });
      const data = await response.json();
      if (!data || data.ok !== true) throw new Error('The sheet did not save this reply.');
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = $('rsvp-name').value.trim();
      const phone = $('rsvp-phone').value.trim();
      const attend = form.attend.value;
      const count = guests.value.trim();
      if (!name || !phone || !attend || (attend === 'Yes' && count === '')) {
        say('Please fill in every detail.', 'Fill all');
        showPop(false, 'Not sent', 'Please fill in every detail.');
        return;
      }
      const reply = { name, phone, attend, guests: attend === 'Yes' ? count : '0' };
      localStorage.setItem('cj-rsvp', JSON.stringify(reply));
      send.disabled = true;
      say('Sending your reply…', 'Sending');
      try {
        await saveToSheet(reply);
        say('Thank you. Your reply is saved.', 'Sent');
        showPop(true, 'Sent', 'Thank you. Your reply has been sent.');
        return;
      } catch (err) {
        /* Keep the older share or copy fallback if the sheet cannot be reached. */
      } finally {
        send.disabled = false;
      }
      const message = [
        'RSVP for Calvin Jude & Pooja Dileep',
        `Name(s): ${reply.name}`,
        `Contact Number: ${reply.phone}`,
        `Will you attend? ${reply.attend}`,
        `No. of Guests: ${reply.guests}`
      ].join('\n');
      try {
        if (navigator.share) {
          await navigator.share({ title: 'Wedding RSVP', text: message });
        } else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(message);
        }
      } catch (err) {
        /* The fail popup still tells the guest the reply did not go through. */
      }
      say('Your reply could not be sent. Please try again.', 'Try again');
      showPop(false, 'Not sent', 'Your reply could not be sent. Please try again.');
    });
  }

  function startViews() {
    if (calm || !('IntersectionObserver' in window)) return;
    const sections = ['calendar', 'events', 'verses', 'rsvp'].map((id) => $(id)).filter(Boolean);
    for (const section of sections) section.classList.add('is-armed');
    const watch = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) entry.target.classList.add('is-inview');
      }
    }, { threshold: 0.16 });
    for (const section of sections) watch.observe(section);
  }

  startLetter();
  startFamily();
  startRsvp();
  startViews();
  init();
})();
