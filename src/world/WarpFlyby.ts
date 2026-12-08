import * as THREE from 'three';
import { addRockStateAttributes, makeRockGeometry, rockMaterial } from './Asteroids';

/**
 * What the warp drive flies through. At curvature speed the real system is crossed in moments, so
 * the drive streams a procedural "warp frame" past the ship: worlds that swell up and whip by on
 * either side, glowing gas banks you plough through, and streams of rubble that flash past the
 * hull. Everything lives in a frame that moves with the camera and scrolls backwards at the warp
 * scroll speed, so it reads as genuine parallax rather than screen-space streaks.
 *
 * Worlds and gas sit in the lensed background scene (so the warp bubble bends them), rubble in
 * the near-field scene.
 */

const BODY_VERT = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vView;
  void main() {
    vObj = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NOISE = /* glsl */ `
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n3(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
`;

const BODY_FRAG = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uColA, uColB, uColC, uAtmo;
  uniform float uKind, uSeed, uVis;
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vView;
  ${NOISE}
  void main() {
    vec3 p = normalize(vObj);
    vec3 q = p * 2.6 + uSeed;
    float f = fbm(q);
    vec3 col;
    if (uKind < 0.5) {
      // rocky: continents, ridges, dark maria
      float m = smoothstep(0.42, 0.62, f + 0.25 * fbm(q * 3.0));
      col = mix(uColA, uColB, m);
      col = mix(col, uColC, smoothstep(0.6, 0.8, fbm(q * 6.0)) * 0.5);
    } else if (uKind < 1.5) {
      // gas giant: turbulent bands
      float b = p.y * 7.0 + f * 2.6 + 0.6 * fbm(q * 4.0);
      col = mix(uColA, uColB, 0.5 + 0.5 * sin(b * 3.0));
      col = mix(col, uColC, smoothstep(0.55, 0.9, 0.5 + 0.5 * sin(b * 1.3 + 2.0)) * 0.6);
    } else {
      // ice: pale cracked shell
      float c = abs(fbm(q * 3.0) - 0.5);
      col = mix(uColA, uColB, f);
      col = mix(col, uColC, smoothstep(0.04, 0.0, c) * 0.8);
    }
    vec3 n = normalize(vN);
    float ndl = dot(n, uSun);
    float lit = smoothstep(-0.15, 0.6, ndl);
    float rim = pow(1.0 - max(dot(n, vView), 0.0), 3.0);
    vec3 c = col * (0.035 + 1.05 * lit) + uAtmo * rim * (0.25 + 1.4 * smoothstep(-0.3, 0.5, ndl));
    gl_FragColor = vec4(c, uVis);
  }
`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uColA, uColB;
  uniform float uVis, uSeed;
  varying vec2 vUv2;
  float hh(float x) { return fract(sin(x * 127.1 + uSeed) * 43758.5); }
  void main() {
    float r = vUv2.x;
    float bands = 0.5 + 0.5 * sin(r * 90.0 + uSeed) * sin(r * 37.0);
    float gaps = smoothstep(0.0, 0.03, abs(r - 0.55)) * smoothstep(0.0, 0.02, abs(r - 0.78));
    float edge = smoothstep(0.0, 0.08, r) * smoothstep(1.0, 0.85, r);
    float a = (0.25 + 0.6 * bands) * gaps * edge * 0.75 * uVis;
    gl_FragColor = vec4(mix(uColA, uColB, bands) * a, a);
  }
`;

const RING_VERT = /* glsl */ `
  varying vec2 vUv2;
  void main() {
    vUv2 = vec2((length(position.xy) - 1.4) / 1.2, 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform vec3 uColA, uColB;
  uniform float uSeed, uVis, uTime;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    vec2 c = vUv * 2.0 - 1.0;
    float r = length(c);
    vec3 q = vec3(c * 2.2, uSeed + uTime * 0.05);
    float f = fbm(q + fbm(q * 1.7) * 1.2);
    float body = smoothstep(1.0, 0.25, r + (f - 0.5) * 0.7);
    float wisp = smoothstep(0.45, 0.8, f) * body;
    vec3 col = mix(uColA, uColB, smoothstep(0.35, 0.75, f));
    float a = (body * body * 0.06 + wisp * 0.42) * uVis;
    gl_FragColor = vec4(col * a, 1.0);
  }
`;

interface Body {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.ShaderMaterial;
  rel: THREE.Vector3;
  radius: number;
  live: boolean;
  spin: THREE.Vector3;
}

interface Cloud {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  rel: THREE.Vector3;
  size: number;
  live: boolean;
}

interface Rubble {
  rel: THREE.Vector3;
  scale: number;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  live: boolean;
}

const PALETTES: [number, number[], number[], number[], number[]][] = [
  // kind, colA, colB, colC, atmosphere
  [0, [0.32, 0.22, 0.16], [0.62, 0.5, 0.38], [0.12, 0.1, 0.09], [0.9, 0.6, 0.4]],
  [0, [0.18, 0.24, 0.34], [0.5, 0.56, 0.5], [0.9, 0.92, 0.95], [0.4, 0.7, 1.2]],
  [1, [0.72, 0.52, 0.32], [0.94, 0.86, 0.7], [0.5, 0.24, 0.14], [1.0, 0.8, 0.55]],
  [1, [0.3, 0.42, 0.7], [0.72, 0.84, 0.95], [0.22, 0.26, 0.55], [0.5, 0.75, 1.4]],
  [1, [0.55, 0.3, 0.6], [0.85, 0.66, 0.9], [0.32, 0.12, 0.3], [1.0, 0.55, 1.2]],
  [2, [0.66, 0.78, 0.86], [0.92, 0.96, 1.0], [0.3, 0.5, 0.7], [0.6, 0.9, 1.3]],
  [0, [0.5, 0.16, 0.08], [0.85, 0.45, 0.2], [0.18, 0.06, 0.04], [1.4, 0.5, 0.25]],
];

const CLOUD_COLORS: [number[], number[]][] = [
  [[0.25, 0.1, 0.5], [0.4, 0.7, 1.2]],
  [[0.45, 0.12, 0.2], [1.2, 0.55, 0.35]],
  [[0.08, 0.3, 0.35], [0.4, 1.1, 0.95]],
  [[0.3, 0.12, 0.45], [1.0, 0.45, 1.0]],
];

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const FAR = 52000;
const RUBBLE_FAR = 5200;

export class WarpFlyby {
  /** worlds and gas banks: goes into the active universe's (lensed) background scene */
  readonly far = new THREE.Group();
  /** rubble streams: near-field scene */
  readonly near = new THREE.Group();
  /** 0..1 how strongly the warp frame is shown */
  level = 0;
  /** world units/s the warp frame streams past at */
  scroll = 0;

  private readonly bodies: Body[] = [];
  private readonly clouds: Cloud[] = [];
  private readonly rubble: Rubble[] = [];
  private readonly rubbleMesh: THREE.InstancedMesh;
  private readonly sphere = new THREE.IcosahedronGeometry(1, 5);
  private readonly ringGeo = new THREE.RingGeometry(1.4, 2.6, 128, 1);
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly rockGeo: THREE.BufferGeometry;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly sun = new THREE.Vector3(0.5, 0.3, 0.4).normalize();
  private bodyTimer = 0;
  private cloudTimer = 0;
  private rubbleTimer = 0;
  private time = 0;

  constructor() {
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: BODY_VERT,
        fragmentShader: BODY_FRAG,
        uniforms: {
          uSun: { value: this.sun },
          uColA: { value: new THREE.Color() },
          uColB: { value: new THREE.Color() },
          uColC: { value: new THREE.Color() },
          uAtmo: { value: new THREE.Color() },
          uKind: { value: 0 },
          uSeed: { value: i * 7.3 },
          uVis: { value: 1 },
        },
        transparent: true,
      });
      const mesh = new THREE.Mesh(this.sphere, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      const ringMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: { uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uVis: { value: 1 }, uSeed: { value: i * 3.1 } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(this.ringGeo, ringMat);
      ring.visible = false;
      ring.frustumCulled = false;
      mesh.add(ring);
      this.far.add(mesh);
      this.bodies.push({ mesh, mat, ring, ringMat, rel: new THREE.Vector3(), radius: 1, live: false, spin: new THREE.Vector3() });
    }
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERT,
        fragmentShader: CLOUD_FRAG,
        uniforms: { uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uSeed: { value: i * 5.7 }, uVis: { value: 0 }, uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(this.plane, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      this.far.add(mesh);
      this.clouds.push({ mesh, mat, rel: new THREE.Vector3(), size: 1, live: false });
    }
    const cap = 180;
    this.rockGeo = makeRockGeometry(91, 2);
    addRockStateAttributes(this.rockGeo, cap);
    this.rockMat = rockMaterial();
    this.rubbleMesh = new THREE.InstancedMesh(this.rockGeo, this.rockMat, cap);
    this.rubbleMesh.frustumCulled = false;
    for (let i = 0; i < cap; i++) {
      this.rubbleMesh.setColorAt(i, _c.setRGB(0.5, 0.46, 0.42));
      this.rubbleMesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
      this.rubble.push({ rel: new THREE.Vector3(), scale: 1, rot: new THREE.Euler(), spin: new THREE.Vector3(), live: false });
    }
    this.rubbleMesh.count = 0;
    this.near.add(this.rubbleMesh);
  }

  setSun(dir: THREE.Vector3): void {
    this.sun.copy(dir).normalize();
  }

  /** Make everything drawable for the shader warm-up. */
  warm(on: boolean): void {
    for (const b of this.bodies) {
      b.mesh.visible = on || b.live;
      b.ring.visible = on || (b.live && b.mat.uniforms.uKind.value === 1);
    }
    for (const c of this.clouds) c.mesh.visible = on || c.live;
    this.rubbleMesh.count = on ? this.rubble.length : this.liveRubble();
  }

  clear(): void {
    for (const b of this.bodies) {
      b.live = false;
      b.mesh.visible = false;
    }
    for (const c of this.clouds) {
      c.live = false;
      c.mesh.visible = false;
    }
    for (const r of this.rubble) r.live = false;
    this.rubbleMesh.count = 0;
    this.level = 0;
  }

  private liveRubble(): number {
    let n = 0;
    for (let i = 0; i < this.rubble.length; i++) if (this.rubble[i].live) n = i + 1;
    return n;
  }

  /** A point `dist` ahead, pushed out sideways by `off`, in the camera-relative frame. */
  private ahead(fwd: THREE.Vector3, dist: number, off: number, out: THREE.Vector3): THREE.Vector3 {
    const side = _a.crossVectors(fwd, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = _b.crossVectors(side, fwd);
    const ang = Math.random() * Math.PI * 2;
    return out.copy(fwd).multiplyScalar(dist).addScaledVector(side, Math.cos(ang) * off).addScaledVector(up, Math.sin(ang) * off * 0.75);
  }

  private spawnBody(fwd: THREE.Vector3, prewarm: number): void {
    const b = this.bodies.find((x) => !x.live);
    if (!b) return;
    const pal = PALETTES[Math.floor(Math.random() * PALETTES.length)];
    const kind = pal[0];
    const radius = kind === 1 ? rnd(1400, 3600) : rnd(500, 1500);
    const off = radius * rnd(1.5, 2.6) + rnd(600, 5000);
    this.ahead(fwd, FAR * (1 - prewarm) + radius, off, b.rel);
    b.radius = radius;
    b.live = true;
    const u = b.mat.uniforms;
    u.uKind.value = kind;
    u.uColA.value.fromArray(pal[1]);
    u.uColB.value.fromArray(pal[2]);
    u.uColC.value.fromArray(pal[3]);
    u.uAtmo.value.fromArray(pal[4]);
    u.uSeed.value = Math.random() * 50;
    b.mesh.scale.setScalar(radius);
    b.mesh.rotation.set(rnd(-0.5, 0.5), Math.random() * 6.28, rnd(-0.4, 0.4));
    b.spin.set(0, rnd(0.02, 0.08), 0);
    const ringed = kind === 1 && Math.random() < 0.7;
    b.ring.visible = ringed;
    b.ring.rotation.set(Math.PI / 2 + rnd(-0.5, 0.5), 0, rnd(-0.4, 0.4));
    b.ringMat.uniforms.uColA.value.fromArray(pal[1]);
    b.ringMat.uniforms.uColB.value.fromArray(pal[2]);
    b.mesh.visible = true;
  }

  private spawnCloud(fwd: THREE.Vector3, prewarm: number): void {
    const c = this.clouds.find((x) => !x.live);
    if (!c) return;
    const pair = CLOUD_COLORS[Math.floor(Math.random() * CLOUD_COLORS.length)];
    c.size = rnd(5000, 14000);
    // some banks sit right across the flight path: flying through them is the best part
    const off = Math.random() < 0.35 ? rnd(0, 1500) : rnd(2500, 12000);
    this.ahead(fwd, FAR * (1 - prewarm), off, c.rel);
    c.mat.uniforms.uColA.value.fromArray(pair[0]);
    c.mat.uniforms.uColB.value.fromArray(pair[1]);
    c.mat.uniforms.uSeed.value = Math.random() * 40;
    c.mesh.scale.setScalar(c.size);
    c.live = true;
    c.mesh.visible = true;
  }

  private spawnRubble(fwd: THREE.Vector3): void {
    // a clump of rocks off to one side of the path
    const centre = this.ahead(fwd, RUBBLE_FAR, rnd(90, 700), new THREE.Vector3());
    const n = Math.floor(rnd(6, 16));
    const tint = Math.random();
    for (let k = 0; k < n; k++) {
      const i = this.rubble.findIndex((x) => !x.live);
      if (i < 0) return;
      const r = this.rubble[i];
      r.rel.copy(centre).add(_v.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(rnd(20, 160)));
      // never through the ship's own path
      const lateral = _v.copy(r.rel).addScaledVector(fwd, -r.rel.dot(fwd));
      if (lateral.length() < 45) r.rel.addScaledVector(lateral.normalize(), 45);
      r.scale = Math.pow(Math.random(), 2.2) * 22 + 2;
      r.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      r.spin.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1));
      r.live = true;
      const g = 0.32 + tint * 0.25 + rnd(-0.05, 0.05);
      this.rubbleMesh.setColorAt(i, _c.setRGB(g * 1.05, g, g * 0.92));
    }
    if (this.rubbleMesh.instanceColor) this.rubbleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * `level` 0..1 is how far into the warp drive the ship is, `scroll` the speed (u/s) at which the
   * warp frame streams past. `cam` is the camera position the frame rides with.
   */
  update(dt: number, level: number, scroll: number, cam: THREE.Vector3, fwd: THREE.Vector3): void {
    this.time += dt;
    const was = this.level;
    this.level += (level - this.level) * (1 - Math.exp(-dt * (level > this.level ? 1.5 : 3)));
    if (this.level < 0.005 && was < 0.005) {
      if (this.bodies.some((b) => b.live) || this.clouds.some((c) => c.live) || this.rubbleMesh.count) this.clear();
      return;
    }
    this.scroll = scroll;
    const step = scroll * dt;
    const vis = this.level;
    // populate: on entering warp, pre-fill the volume so the first seconds aren't empty
    const entering = was < 0.05 && this.level >= 0.05;
    if (level > 0.3) {
      this.bodyTimer -= dt;
      this.cloudTimer -= dt;
      this.rubbleTimer -= dt;
      if (entering) {
        this.spawnBody(fwd, rnd(0.2, 0.5));
        for (let k = 0; k < 7; k++) this.spawnCloud(fwd, rnd(0.15, 0.9));
      }
      if (this.bodyTimer <= 0) {
        this.spawnBody(fwd, 0);
        this.bodyTimer = rnd(1.0, 2.2) * Math.min(3, 30000 / Math.max(scroll, 3000));
      }
      if (this.cloudTimer <= 0) {
        this.spawnCloud(fwd, 0);
        this.cloudTimer = rnd(0.25, 0.6) * Math.min(3, 30000 / Math.max(scroll, 3000));
      }
      if (this.rubbleTimer <= 0) {
        this.spawnRubble(fwd);
        this.rubbleTimer = rnd(0.12, 0.35);
      }
    }
    for (const b of this.bodies) {
      if (!b.live) continue;
      b.rel.addScaledVector(fwd, -step);
      const along = b.rel.dot(fwd);
      if (along < -b.radius * 3 - 4000 || b.rel.length() > FAR * 1.3) {
        b.live = false;
        b.mesh.visible = false;
        continue;
      }
      b.mesh.position.copy(cam).add(b.rel);
      b.mesh.rotation.y += b.spin.y * dt;
      // swell in out of the distance, fade with the drive
      b.mat.uniforms.uVis.value = vis * (1 - THREE.MathUtils.smoothstep(along, FAR * 0.75, FAR * 0.98));
      b.ringMat.uniforms.uVis.value = b.mat.uniforms.uVis.value;
    }
    for (const c of this.clouds) {
      if (!c.live) continue;
      c.rel.addScaledVector(fwd, -step);
      const along = c.rel.dot(fwd);
      if (along < -c.size || c.rel.length() > FAR * 1.3) {
        c.live = false;
        c.mesh.visible = false;
        continue;
      }
      c.mesh.position.copy(cam).add(c.rel);
      // face the camera; fade in from the distance and out as the camera passes through it
      _m.lookAt(c.mesh.position, cam, UP);
      _q.setFromRotationMatrix(_m);
      c.mesh.quaternion.copy(_q);
      const d = c.rel.length();
      const fadeIn = 1 - THREE.MathUtils.smoothstep(along, FAR * 0.7, FAR);
      const fadeOut = THREE.MathUtils.smoothstep(d, c.size * 0.08, c.size * 0.45);
      c.mat.uniforms.uVis.value = vis * fadeIn * fadeOut;
      c.mat.uniforms.uTime.value = this.time;
    }
    // rubble scrolls at a fraction of the frame speed: it's close, so it still flashes past
    const rstep = Math.min(step, 9000 * dt) * 0.5 + step * 0.06;
    let top = 0;
    for (let i = 0; i < this.rubble.length; i++) {
      const r = this.rubble[i];
      if (!r.live) continue;
      r.rel.addScaledVector(fwd, -rstep);
      if (r.rel.dot(fwd) < -400) {
        r.live = false;
        this.rubbleMesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }
      r.rot.x += r.spin.x * dt;
      r.rot.y += r.spin.y * dt;
      _q.setFromEuler(r.rot);
      const s = r.scale * Math.min(1, vis * 1.5);
      _m.compose(_v.copy(cam).add(r.rel), _q, _a.setScalar(s));
      this.rubbleMesh.setMatrixAt(i, _m);
      top = i + 1;
    }
    this.rubbleMesh.count = top;
    this.rubbleMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.sphere.dispose();
    this.ringGeo.dispose();
    this.plane.dispose();
    this.rockGeo.dispose();
    this.rockMat.dispose();
    for (const b of this.bodies) {
      b.mat.dispose();
      b.ringMat.dispose();
    }
    for (const c of this.clouds) c.mat.dispose();
  }
}
