// The picture tube. Takes the text canvas as its input signal and runs it through
// three stages every frame:
//
//   1. persistence  phosphor keeps glowing for a moment after the beam moves on,
//                   so scrolled or cleared text leaves a fading ghost
//   2. bloom        a quarter-resolution blur for the glow around bright text
//   3. tube         curved glass, colour fringing, scanlines, shadow mask, grain,
//                   power on/off, glitches, and the burn into parchment for the bard

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const PERSIST = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uText;
uniform sampler2D uPrev;
uniform float uDecay;
out vec4 o;
void main() {
  vec3 now = texture(uText, vUv).rgb;
  // the small subtraction lets 8-bit values reach zero instead of sticking
  vec3 before = max(texture(uPrev, vUv).rgb * uDecay - 2.0 / 255.0, 0.0);
  o = vec4(max(now, before), 1.0);
}`;

const BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uStep;
out vec4 o;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 0.227;
  c += (texture(uSrc, vUv + uStep * 1.385).rgb + texture(uSrc, vUv - uStep * 1.385).rgb) * 0.316;
  c += (texture(uSrc, vUv + uStep * 3.231).rgb + texture(uSrc, vUv - uStep * 3.231).rgb) * 0.070;
  o = vec4(c, 1.0);
}`;

const TUBE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScreen;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform float uDpr;
uniform float uTime;
uniform float uPower;
uniform float uJolt;
uniform float uMelt;
uniform float uMode;
uniform float uCurve;
uniform float uMono;
uniform float uScan;
uniform float uMask;
uniform float uCalm;
uniform vec3 uPhosphor;
uniform vec3 uGlass;
uniform vec2 uPointer;
out vec4 o;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v / 0.96875;
}

// keep in step with warp() in gl.ts, which pointer hit-testing uses
vec2 warp(vec2 uv) {
  vec2 c = uv - 0.5;
  return c * (1.0 + uCurve * dot(c, c)) / (1.0 + uCurve * 0.25) + 0.5;
}

float roundBox(vec2 p, vec2 size, float r) {
  vec2 q = abs(p) - size + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 signal(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture(uScreen, uv).rgb;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 g = warp(vUv);                       // position on the glass
  vec2 gc = g - 0.5;
  float sd = roundBox(vec2(gc.x * aspect, gc.y), vec2(0.5 * aspect, 0.5), 0.03);
  float onGlass = smoothstep(0.0015, -0.0015, sd);
  float vig = pow(clamp(16.0 * g.x * g.y * (1.0 - g.x) * (1.0 - g.y), 0.0, 1.0), 0.22);

  // ---- power: a dot becomes a line becomes a picture ----
  float sx = max(smoothstep(0.0, 0.28, uPower), 0.004);
  float sy = max(smoothstep(0.22, 0.85, uPower), 0.004);
  vec2 p = vec2(gc.x / sx, gc.y / sy) + 0.5;
  float lit = step(abs(gc.x), 0.5 * sx) * step(abs(gc.y), 0.5 * sy);

  // ---- glitches ----
  float band = floor(p.y * uRes.y / (7.0 * uDpr));
  p.x += (hash(vec2(band, floor(uTime * 40.0))) - 0.5) * 0.09 * uJolt;
  float col = floor(p.x * 110.0);
  p.y += uMelt * uMelt * (0.25 + 1.6 * hash(vec2(col, 3.0))) * (0.3 + 0.7 * hash(vec2(col, 9.0)));

  // ---- sample the signal with a little colour fringing toward the edges ----
  vec2 fringe = gc * (0.0022 + 0.02 * uJolt);
  vec3 centre = signal(p);
  vec3 s = vec3(signal(p + fringe).r, centre.g, signal(p - fringe).b);
  vec3 bloom = texture(uBloom, clamp(p, 0.0, 1.0)).rgb;

  // ---- the tube ----
  // a one-colour tube has nothing to fringe, so it reads the beam at one point and stays sharp
  float sl = mix(max(s.r, max(s.g, s.b)), max(centre.r, max(centre.g, centre.b)), uMono);
  float bl = max(bloom.r, max(bloom.g, bloom.b));
  vec3 mono = uPhosphor * (sl * 1.08 + bl * 0.6) + vec3(sl * sl * 0.34);
  vec3 colour = s + bloom * 0.6;
  vec3 crt = mix(colour, mono, uMono);

  float lines = uRes.y / (3.0 * uDpr);
  float scan = 0.5 + 0.5 * cos(6.28318 * p.y * lines);
  crt *= 1.0 - uScan * (1.0 - scan) * (1.0 - 0.45 * sl);

  float tri = mod(gl_FragCoord.x, 3.0);
  vec3 mask = vec3(step(tri, 1.0), step(1.0, tri) * step(tri, 2.0), step(2.0, tri)) * 1.9 + 0.35;
  crt *= mix(vec3(1.0), mask, uMask);

  crt *= 1.0 + uCalm * (0.035 * sin((p.y * 1.3 + uTime * 0.31) * 6.28318) + 0.012 * sin(uTime * 113.0));
  crt += uGlass;
  crt += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * 0.04 * uCalm;
  crt += uPhosphor * pow(1.0 - uPower, 2.0) * 0.8;      // the flash as the tube warms up
  crt = mix(uGlass * 0.6, crt, lit);
  crt *= vig;
  // room light on the glass, drifting with the pointer or the tilt of the phone
  vec2 lamp = vec2(0.3, 0.82) - (uPointer - 0.5) * 0.25;
  crt += vec3(0.055, 0.06, 0.07) * smoothstep(0.75, 0.0, distance(g, lamp)) * (0.4 + 0.6 * uPower);

  // ---- parchment, for the bard: the picture burns away to paper ----
  vec2 pg = vec2(g.x * aspect, g.y);
  float n = fbm(pg * 3.2 + 4.0);
  float front = uMode * 1.3 - 0.15;
  float paperMask = 1.0 - smoothstep(front - 0.025, front, n);
  float burning = step(0.001, uMode) * step(uMode, 0.999);
  float ember = exp(-pow((n - front) / 0.03, 2.0)) * burning;

  vec3 paper = vec3(0.90, 0.81, 0.62);
  paper *= 0.86 + 0.18 * fbm(pg * 11.0);
  paper *= 0.95 + 0.07 * fbm(pg * 2.1 + 9.0);
  paper *= mix(0.7, 1.0, vig);
  float flick = 0.93 + uCalm * (0.04 * sin(uTime * 7.3) + 0.025 * sin(uTime * 12.7 + 1.3) + 0.02 * noise(vec2(uTime * 3.0, 1.0)));
  paper *= flick * (1.1 - 0.3 * distance(g, vec2(0.22, 0.85))) * vec3(1.0, 0.95, 0.86);

  vec3 inkSrc = signal(g) + texture(uBloom, g).rgb * 0.3;   // the blur reads as ink soaking in
  float ink = clamp(max(inkSrc.r, max(inkSrc.g, inkSrc.b)) * 1.1, 0.0, 1.0);
  float rubric = clamp((inkSrc.r - inkSrc.g) * 1.6, 0.0, 1.0);
  vec3 inkColour = mix(vec3(0.13, 0.09, 0.06), vec3(0.52, 0.08, 0.05), rubric);
  paper = mix(paper, inkColour, ink * (0.9 + 0.1 * fbm(pg * 40.0)));
  paper *= mix(0.25, 1.0, smoothstep(0.0, 0.09, front - n));   // charred just behind the flame

  vec3 picture = mix(crt, paper, paperMask) + ember * vec3(1.0, 0.42, 0.08) * 1.5;

  // ---- the bezel, catching a little light from the screen ----
  float d = max(sd, 0.0);
  vec3 spill = mix(mix(bloom, uPhosphor * bl, uMono), vec3(0.9, 0.7, 0.4) * 0.5, paperMask * step(0.5, uMode));
  vec3 bezel = vec3(0.016, 0.016, 0.019) + spill * exp(-d * 55.0) * 0.5 * uPower;
  bezel *= 1.0 - 0.6 * smoothstep(0.0, 0.006, d) * exp(-d * 200.0);

  o = vec4(mix(bezel, picture, onGlass), 1.0);
}`;

export type TubeState = {
  time: number;
  power: number;
  jolt: number;
  melt: number;
  mode: number;
  curve: number;
  mono: boolean;
  scan: number;
  mask: number;
  calm: number;
  phosphor: [number, number, number];
  glass: [number, number, number];
  pointer: [number, number];
  /** Fraction of phosphor brightness kept per second. */
  persistence: number;
};

/** The same barrel distortion as the shader: glass position for a screen position (both 0..1). */
export const warp = (u: number, v: number, curve: number): [number, number] => {
  const cx = u - 0.5;
  const cy = v - 0.5;
  const k = (1 + curve * (cx * cx + cy * cy)) / (1 + curve * 0.25);
  return [cx * k + 0.5, cy * k + 0.5];
};

type Target = { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number };

export class Tube {
  private gl: WebGL2RenderingContext;
  private programs: Record<'persist' | 'blur' | 'tube', WebGLProgram>;
  private uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private textTex: WebGLTexture;
  private persist: [Target, Target] | null = null;
  private blur: [Target, Target] | null = null;
  private flip = 0;
  private textDirty = true;
  private source: HTMLCanvasElement | null = null;

  static supported() {
    try {
      return Boolean(document.createElement('canvas').getContext('webgl2'));
    } catch {
      return false;
    }
  }

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2 unavailable');
    this.gl = gl;
    this.programs = {
      persist: this.link(PERSIST),
      blur: this.link(BLUR),
      tube: this.link(TUBE),
    };
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    for (const program of Object.values(this.programs)) {
      const loc = gl.getAttribLocation(program, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
    this.textTex = this.texture();
  }

  private link(fragment: string) {
    const { gl } = this;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('shader allocation failed');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`shader: ${gl.getShaderInfoLog(shader) ?? 'compile failed'}`);
      }
      return shader;
    };
    const program = gl.createProgram();
    if (!program) throw new Error('program allocation failed');
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`program: ${gl.getProgramInfoLog(program) ?? 'link failed'}`);
    }
    return program;
  }

  private texture() {
    const { gl } = this;
    const tex = gl.createTexture();
    if (!tex) throw new Error('texture allocation failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private target(w: number, h: number): Target {
    const { gl } = this;
    const tex = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('framebuffer allocation failed');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { fbo, tex, w, h };
  }

  private free(targets: [Target, Target] | null) {
    targets?.forEach((target) => {
      this.gl.deleteFramebuffer(target.fbo);
      this.gl.deleteTexture(target.tex);
    });
  }

  /** Match the drawing buffer to the text canvas. */
  resize(width: number, height: number) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.free(this.persist);
    this.free(this.blur);
    this.persist = [this.target(width, height), this.target(width, height)];
    const bw = Math.max(2, Math.round(width / 4));
    const bh = Math.max(2, Math.round(height / 4));
    this.blur = [this.target(bw, bh), this.target(bw, bh)];
    this.textDirty = true;
  }

  /** The text canvas changed; upload it before the next frame. */
  setSource(source: HTMLCanvasElement) {
    this.source = source;
    this.textDirty = true;
  }

  private use(program: WebGLProgram) {
    this.gl.useProgram(program);
    let map = this.uniforms.get(program);
    if (!map) {
      map = new Map();
      this.uniforms.set(program, map);
    }
    const locations = map;
    return (name: string) => {
      if (!locations.has(name)) locations.set(name, this.gl.getUniformLocation(program, name));
      return locations.get(name) ?? null;
    };
  }

  private bind(unit: number, tex: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, tex);
  }

  frame(state: TubeState, dt: number, dpr: number) {
    const { gl } = this;
    if (!this.persist || !this.blur || !this.source) return;

    if (this.textDirty) {
      this.bind(0, this.textTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.textDirty = false;
    }

    // 1. persistence
    const prev = this.persist[this.flip];
    const next = this.persist[1 - this.flip];
    this.flip = 1 - this.flip;
    let u = this.use(this.programs.persist);
    gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
    gl.viewport(0, 0, next.w, next.h);
    this.bind(0, this.textTex);
    this.bind(1, prev.tex);
    gl.uniform1i(u('uText'), 0);
    gl.uniform1i(u('uPrev'), 1);
    gl.uniform1f(u('uDecay'), state.persistence <= 0 ? 0 : Math.pow(state.persistence, dt));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. bloom
    const [blurA, blurB] = this.blur;
    u = this.use(this.programs.blur);
    gl.viewport(0, 0, blurA.w, blurA.h);
    gl.uniform1i(u('uSrc'), 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurA.fbo);
    this.bind(0, next.tex);
    gl.uniform2f(u('uStep'), 1 / blurA.w, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurB.fbo);
    this.bind(0, blurA.tex);
    gl.uniform2f(u('uStep'), 0, 1 / blurA.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. the tube
    u = this.use(this.programs.tube);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.bind(0, next.tex);
    this.bind(1, blurB.tex);
    gl.uniform1i(u('uScreen'), 0);
    gl.uniform1i(u('uBloom'), 1);
    gl.uniform2f(u('uRes'), this.canvas.width, this.canvas.height);
    gl.uniform1f(u('uDpr'), dpr);
    gl.uniform1f(u('uTime'), state.time % 3600);
    gl.uniform1f(u('uPower'), state.power);
    gl.uniform1f(u('uJolt'), state.jolt);
    gl.uniform1f(u('uMelt'), state.melt);
    gl.uniform1f(u('uMode'), state.mode);
    gl.uniform1f(u('uCurve'), state.curve);
    gl.uniform1f(u('uMono'), state.mono ? 1 : 0);
    gl.uniform1f(u('uScan'), state.scan);
    gl.uniform1f(u('uMask'), state.mask);
    gl.uniform1f(u('uCalm'), state.calm);
    gl.uniform3f(u('uPhosphor'), ...state.phosphor);
    gl.uniform3f(u('uGlass'), ...state.glass);
    gl.uniform2f(u('uPointer'), ...state.pointer);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.free(this.persist);
    this.free(this.blur);
    this.gl.deleteTexture(this.textTex);
    Object.values(this.programs).forEach((program) => this.gl.deleteProgram(program));
    // the context itself is left alone: React may remount onto the same canvas
  }
}
