import * as THREE from 'three';

/** Particle look, chosen per particle in the fragment shader. */
export const enum PK {
  /** soft round glow: flashes, embers, engine glare */
  Glow = 0,
  /** billowing lit smoke / dust */
  Smoke = 1,
  /** velocity-stretched streak: sparks, tracers */
  Spark = 2,
  /** turbulent flame blob */
  Fire = 3,
  /** hard-edged dark disc (the singularity's shadow) */
  Void = 4,
  /** even-width glowing line segment (trails): pair with stretch 1, vel = the segment, drag -1 */
  Line = 5,
}

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  /** size at end of life (defaults to size) */
  size1?: number;
  /** start colour (HDR) */
  r: number;
  g: number;
  b: number;
  /** end colour (defaults to start) */
  r1?: number;
  g1?: number;
  b1?: number;
  alpha?: number;
  /** velocity damping per second; negative = the particle stays put (trail segments) */
  drag?: number;
  /** streak length per unit of speed (sparks) */
  stretch?: number;
  kind: PK;
  spin?: number;
  /** fraction of life spent fading in */
  fadeIn?: number;
}

/** A point that pulls particles in (the singularity). */
export interface Attractor {
  pos: THREE.Vector3;
  strength: number;
  radius: number;
}

const VERT = /* glsl */ `
  attribute vec3 iPos;
  attribute vec3 iVel;
  attribute vec4 iCol;
  attribute vec4 iMisc; // size, stretch, kind, rotation
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vKind;
  varying float vSeed;
  varying vec3 vLightV;
  uniform vec3 uSunDir;
  void main() {
    vUv = position.xy * 2.0;
    vCol = iCol;
    vKind = iMisc.z;
    vSeed = fract(iMisc.w * 0.1591549 + iPos.x * 0.013 + iPos.z * 0.007);
    vLightV = normalize(mat3(viewMatrix) * uSunDir);
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    float size = iMisc.x;
    vec2 corner = position.xy;
    vec2 off;
    if (iMisc.z > 4.5) {
      // line segment: a true 3D segment from tail to head, widened across its screen direction
      vec3 vv = mat3(modelViewMatrix) * iVel;
      vec3 tail = mv.xyz - vv;
      vec2 a = mv.xy / max(-mv.z, 0.01);
      vec2 b = tail.xy / max(-tail.z, 0.01);
      vec2 ax = a - b;
      float l = length(ax);
      ax = l > 1e-6 ? ax / l : vec2(1.0, 0.0);
      vec2 nx = vec2(ax.y, -ax.x); // (keeps the quad front-facing)
      mv.xyz = mix(tail, mv.xyz, corner.y + 0.5);
      // never thinner than ~2 px, so distant tracers still read as lines
      off = nx * corner.x * max(size, -mv.z * 0.005);
      vUv = vec2(corner.x * 2.0, 0.0);
    } else if (iMisc.y > 0.0) {
      // streak along the on-screen direction of motion, from the head back along the path
      vec3 vv = mat3(modelViewMatrix) * iVel;
      vec3 tail = mv.xyz - vv * iMisc.y;
      vec2 a = mv.xy / max(-mv.z, 0.01);
      vec2 b = tail.xy / max(-tail.z, 0.01);
      vec2 ax = a - b;
      float l = length(ax);
      ax = l > 1e-5 ? ax / l : vec2(1.0, 0.0);
      vec2 nx = vec2(ax.y, -ax.x); // (keeps the quad front-facing)
      float len = length(vv) * iMisc.y;
      off = nx * corner.x * size + vec3(ax, 0.0).xy * (corner.y - 0.5) * (len + size);
      vUv = vec2(corner.x * 2.0, corner.y * 2.0 + 0.0);
    } else {
      float c = cos(iMisc.w), s = sin(iMisc.w);
      off = mat2(c, s, -s, c) * corner * size;
    }
    mv.xy += off;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vCol;
  varying float vKind;
  varying float vSeed;
  varying vec3 vLightV;
  uniform float uTime;
  uniform float uPremul;
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fb(vec2 p) { return 0.5 * n2(p) + 0.25 * n2(p * 2.1 + 3.1) + 0.125 * n2(p * 4.3 + 7.7); }
  void main() {
    vec2 uv = vUv;
    float r2 = dot(uv, uv);
    vec3 col = vCol.rgb;
    float a = vCol.a;
    if (vKind < 0.5) {
      // glow: hot core with a long soft skirt
      float g = exp(-r2 * 5.0) + exp(-r2 * 28.0) * 1.5;
      a *= g * (1.0 - smoothstep(0.8, 1.0, r2));
    } else if (vKind < 1.5) {
      // smoke: noisy puff, lit from the sun on one side
      float n = fb(uv * 1.7 + vSeed * 37.0 + uTime * 0.05);
      float m = smoothstep(1.0, 0.25, r2 + (n - 0.5) * 0.9);
      vec3 nrm = normalize(vec3(uv * 0.9, sqrt(max(0.0, 1.0 - min(r2, 1.0)))));
      float lit = 0.35 + 0.85 * max(dot(nrm, vLightV), 0.0) + n * 0.2;
      col *= lit;
      a *= m;
    } else if (vKind < 2.5) {
      // spark streak: hot white core, coloured edge, tapering tail
      float across = abs(uv.x);
      float along = uv.y * 0.5 + 0.5; // 0 tail .. 1 head
      float g = exp(-across * across * 7.0);
      a *= g * smoothstep(0.0, 0.6, along) * smoothstep(1.02, 0.85, along);
      col = mix(col, vec3(max(col.r, max(col.g, col.b))), exp(-across * across * 40.0) * 0.6);
    } else if (vKind < 3.5) {
      // fire: turbulent blob, white-hot centre, ragged edge
      float n = fb(uv * 2.2 + vSeed * 19.0 + vec2(0.0, -uTime * 0.9));
      float m = smoothstep(1.0, 0.15, r2 + (n - 0.5) * 1.1);
      col *= 0.55 + 1.1 * n + exp(-r2 * 6.0) * 0.8;
      a *= m;
    } else if (vKind < 4.5) {
      // void: an inky disc with a soft rim
      a *= smoothstep(1.0, 0.55, r2);
      col = vec3(0.0);
    } else {
      // line: a soft, even-width glowing segment with a hot core
      float across = abs(uv.x);
      a *= exp(-across * across * 5.0);
      col += vec3(max(col.r, max(col.g, col.b))) * exp(-across * across * 60.0) * 0.5;
    }
    if (a < 0.002) discard;
    // additive layers send colour * alpha; the smoke layer is premultiplied over
    gl_FragColor = uPremul > 0.5 ? vec4(col * a, a) : vec4(col * a, 1.0);
  }
`;

/**
 * Camera-facing particles drawn as one instanced quad batch. Particles are simulated on the CPU
 * (structure of arrays) and uploaded each frame; per-frame "immediate" quads (tracers, engine
 * glare) are appended after the live ones and cleared at the end of the frame.
 */
export class ParticleLayer {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly cap: number;
  private n = 0;
  private imm = 0;
  // simulation state
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly life: Float32Array;
  private readonly age: Float32Array;
  private readonly sz: Float32Array; // size0, size1
  private readonly c0: Float32Array; // r g b a
  private readonly c1: Float32Array; // r g b
  private readonly misc: Float32Array; // drag, stretch, kind, spin, rot, fadeIn
  // GPU attributes
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aVel: THREE.InstancedBufferAttribute;
  private readonly aCol: THREE.InstancedBufferAttribute;
  private readonly aMisc: THREE.InstancedBufferAttribute;
  attractors: Attractor[] = [];

  constructor(capacity: number, premultiplied: boolean, sunDir: THREE.Vector3) {
    this.cap = capacity;
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    const mk = (k: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * k), k);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk(3);
    this.aVel = mk(3);
    this.aCol = mk(4);
    this.aMisc = mk(4);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iVel', this.aVel);
    this.geo.setAttribute('iCol', this.aCol);
    this.geo.setAttribute('iMisc', this.aMisc);
    this.geo.instanceCount = 0;
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.sz = new Float32Array(capacity * 2);
    this.c0 = new Float32Array(capacity * 4);
    this.c1 = new Float32Array(capacity * 3);
    this.misc = new Float32Array(capacity * 6);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uPremul: { value: premultiplied ? 1 : 0 }, uSunDir: { value: sunDir } },
      transparent: true,
      depthWrite: false,
      blending: premultiplied ? THREE.CustomBlending : THREE.AdditiveBlending,
      blendSrc: THREE.OneFactor,
      blendDst: premultiplied ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = premultiplied ? 5 : 6;
  }

  get count(): number {
    return this.n;
  }

  emit(s: ParticleSpec): void {
    let i = this.n;
    if (i >= this.cap) {
      // full: recycle the oldest-looking slot (a random one, cheap and invisible in a crowd)
      i = (Math.random() * this.cap) | 0;
    } else this.n++;
    const i3 = i * 3, i4 = i * 4, i6 = i * 6;
    this.p[i3] = s.x; this.p[i3 + 1] = s.y; this.p[i3 + 2] = s.z;
    this.v[i3] = s.vx ?? 0; this.v[i3 + 1] = s.vy ?? 0; this.v[i3 + 2] = s.vz ?? 0;
    this.life[i] = s.life;
    this.age[i] = 0;
    this.sz[i * 2] = s.size;
    this.sz[i * 2 + 1] = s.size1 ?? s.size;
    this.c0[i4] = s.r; this.c0[i4 + 1] = s.g; this.c0[i4 + 2] = s.b; this.c0[i4 + 3] = s.alpha ?? 1;
    this.c1[i3] = s.r1 ?? s.r; this.c1[i3 + 1] = s.g1 ?? s.g; this.c1[i3 + 2] = s.b1 ?? s.b;
    this.misc[i6] = s.drag ?? 0;
    this.misc[i6 + 1] = s.stretch ?? 0;
    this.misc[i6 + 2] = s.kind;
    this.misc[i6 + 3] = s.spin ?? (Math.random() - 0.5) * 1.2;
    this.misc[i6 + 4] = Math.random() * 6.283;
    this.misc[i6 + 5] = s.fadeIn ?? 0.06;
  }

  /** A quad that lives for this frame only (tracers, engine glare, beams' flares). */
  draw(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, stretch: number, kind: PK, r: number, g: number, b: number, a = 1): void {
    const i = this.n + this.imm;
    if (i >= this.cap) return;
    this.imm++;
    const pa = this.aPos.array as Float32Array, va = this.aVel.array as Float32Array;
    const ca = this.aCol.array as Float32Array, ma = this.aMisc.array as Float32Array;
    pa[i * 3] = x; pa[i * 3 + 1] = y; pa[i * 3 + 2] = z;
    va[i * 3] = vx; va[i * 3 + 1] = vy; va[i * 3 + 2] = vz;
    ca[i * 4] = r; ca[i * 4 + 1] = g; ca[i * 4 + 2] = b; ca[i * 4 + 3] = a;
    ma[i * 4] = size; ma[i * 4 + 1] = stretch; ma[i * 4 + 2] = kind; ma[i * 4 + 3] = (x * 0.37 + z * 0.11) % 6.283;
  }

  /** Step the simulation and write the live particles into the GPU buffers. */
  update(dt: number, time: number): void {
    this.material.uniforms.uTime.value = time;
    const p = this.p, v = this.v, life = this.life, age = this.age, sz = this.sz, c0 = this.c0, c1 = this.c1, misc = this.misc;
    let n = this.n;
    const atts = this.attractors;
    for (let i = 0; i < n; i++) {
      age[i] += dt;
      if (age[i] >= life[i]) {
        // swap-remove
        n--;
        if (i !== n) this.copy(n, i);
        i--;
        continue;
      }
      const i3 = i * 3, i6 = i * 6;
      const drag = misc[i6];
      if (drag < 0) continue;
      if (drag > 0) {
        const k = Math.exp(-drag * dt);
        v[i3] *= k; v[i3 + 1] *= k; v[i3 + 2] *= k;
      }
      for (const at of atts) {
        const dx = at.pos.x - p[i3], dy = at.pos.y - p[i3 + 1], dz = at.pos.z - p[i3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > at.radius * at.radius) continue;
        const d = Math.sqrt(d2) + 1e-3;
        const acc = (at.strength / (d + 15)) * dt;
        v[i3] += (dx / d) * acc; v[i3 + 1] += (dy / d) * acc; v[i3 + 2] += (dz / d) * acc;
        if (d < 6) age[i] = life[i]; // swallowed
      }
      p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
      misc[i6 + 4] += misc[i6 + 3] * dt;
    }
    this.n = n;
    const pa = this.aPos.array as Float32Array, va = this.aVel.array as Float32Array;
    const ca = this.aCol.array as Float32Array, ma = this.aMisc.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3, i4 = i * 4, i6 = i * 6;
      const t = age[i] / life[i];
      const fi = misc[i6 + 5];
      const fade = Math.min(1, t / Math.max(fi, 1e-3)) * (1 - t) * (1 - t) * (1 + t);
      pa[i3] = p[i3]; pa[i3 + 1] = p[i3 + 1]; pa[i3 + 2] = p[i3 + 2];
      va[i3] = v[i3]; va[i3 + 1] = v[i3 + 1]; va[i3 + 2] = v[i3 + 2];
      ca[i4] = c0[i4] + (c1[i3] - c0[i4]) * t;
      ca[i4 + 1] = c0[i4 + 1] + (c1[i3 + 1] - c0[i4 + 1]) * t;
      ca[i4 + 2] = c0[i4 + 2] + (c1[i3 + 2] - c0[i4 + 2]) * t;
      ca[i4 + 3] = c0[i4 + 3] * fade;
      ma[i4] = sz[i * 2] + (sz[i * 2 + 1] - sz[i * 2]) * Math.sqrt(t);
      ma[i4 + 1] = misc[i6 + 1];
      ma[i4 + 2] = misc[i6 + 2];
      ma[i4 + 3] = misc[i6 + 4];
    }
  }

  /** Upload this frame's quads (live + immediate) and reset the immediate list. */
  flush(): void {
    const total = this.n + this.imm;
    this.geo.instanceCount = total;
    for (const a of [this.aPos, this.aVel, this.aCol, this.aMisc]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, total) * a.itemSize);
      a.needsUpdate = true;
    }
    this.imm = 0;
  }

  clear(): void {
    this.n = 0;
    this.imm = 0;
    this.geo.instanceCount = 0;
  }

  private copy(from: number, to: number): void {
    const f3 = from * 3, t3 = to * 3;
    this.p[t3] = this.p[f3]; this.p[t3 + 1] = this.p[f3 + 1]; this.p[t3 + 2] = this.p[f3 + 2];
    this.v[t3] = this.v[f3]; this.v[t3 + 1] = this.v[f3 + 1]; this.v[t3 + 2] = this.v[f3 + 2];
    this.c1[t3] = this.c1[f3]; this.c1[t3 + 1] = this.c1[f3 + 1]; this.c1[t3 + 2] = this.c1[f3 + 2];
    this.life[to] = this.life[from];
    this.age[to] = this.age[from];
    this.sz[to * 2] = this.sz[from * 2];
    this.sz[to * 2 + 1] = this.sz[from * 2 + 1];
    for (let k = 0; k < 4; k++) this.c0[to * 4 + k] = this.c0[from * 4 + k];
    for (let k = 0; k < 6; k++) this.misc[to * 6 + k] = this.misc[from * 6 + k];
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
  }
}
