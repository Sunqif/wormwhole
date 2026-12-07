import * as THREE from 'three';

const BH_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Schwarzschild black hole, ray-traced per pixel. Distances are in Schwarzschild radii (rs = 1).
 * Photon paths obey the exact orbit equation for null geodesics written as a Newtonian-looking
 * force, a = -1.5 h^2 r / |r|^5 (h = |r x v|): this reproduces the photon sphere at 1.5 rs, the
 * shadow at ~2.6 rs and the lensed image of the far side of the disk arching over the hole.
 * The thin accretion disk (from the ISCO at 3 rs) has a Shakura–Sunyaev temperature profile,
 * relativistic Doppler beaming of its Keplerian orbit and gravitational redshift.
 */
const BH_FRAG = /* glsl */ `
  uniform vec3 uCenter;
  uniform float uRs, uBound, uDiskIn, uDiskOut, uTime, uDiskGain;
  uniform vec3 uN, uT, uB;
  uniform samplerCube tEnv;
  varying vec3 vWorld;

  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  // blackbody-ish ramp for a normalised temperature (1 = hottest inner disk)
  vec3 bb(float t) {
    t = clamp(t, 0.0, 1.6);
    vec3 c = vec3(1.0, 0.32, 0.06) * smoothstep(0.0, 0.35, t);
    c = mix(c, vec3(1.0, 0.72, 0.4), smoothstep(0.3, 0.7, t));
    c = mix(c, vec3(1.0, 0.95, 0.88), smoothstep(0.65, 1.0, t));
    c = mix(c, vec3(0.75, 0.85, 1.15), smoothstep(1.0, 1.5, t));
    return c;
  }

  vec4 disk(vec3 q, vec3 v) {
    float r = length(q);
    float x = uDiskIn / r;
    // Shakura–Sunyaev temperature profile, peaking just outside the ISCO
    float T = pow(x, 0.75) * pow(max(1.0 - sqrt(x), 0.0), 0.25) / 0.488;
    // Keplerian orbit (v = sqrt(M/r), M = rs/2) seen from the ray: Doppler factor
    vec3 dir = normalize(cross(uN, q));
    float beta = clamp(sqrt(0.5 / r), 0.0, 0.7);
    float cosA = dot(dir, -normalize(v));
    float g = sqrt(1.0 - beta * beta) / (1.0 - beta * cosA);
    // gravitational redshift
    g *= sqrt(max(1.0 - 1.0 / r, 0.02));
    // turbulent, differentially rotating gas
    float ang = atan(dot(q, uB), dot(q, uT));
    float omega = 0.9 * pow(r / uDiskIn, -1.5);
    float a = ang + uTime * omega;
    float lr = log(r);
    float n = n2(vec2(lr * 14.0, a * 3.0)) * 0.55 + n2(vec2(lr * 40.0, a * 9.0 + 3.0)) * 0.3 + n2(vec2(lr * 3.0, a * 1.0)) * 0.3;
    float edge = smoothstep(uDiskIn * 0.98, uDiskIn * 1.25, r) * (1.0 - smoothstep(uDiskOut * 0.55, uDiskOut, r));
    float dens = edge * (0.35 + 0.9 * n);
    vec3 col = bb(T * g) * pow(g, 3.0) * T * 2.6 * uDiskGain;
    float alpha = clamp(dens * (0.55 + 0.5 * T), 0.0, 0.97);
    return vec4(col * dens, alpha);
  }

  void main() {
    vec3 ro = (cameraPosition - uCenter) / uRs;
    vec3 rd = normalize(vWorld - cameraPosition);
    float b = dot(ro, rd);
    float c = dot(ro, ro) - uBound * uBound;
    float h = b * b - c;
    if (h < 0.0) discard;
    float t0 = max(-b - sqrt(h), 0.0);
    vec3 p = ro + rd * t0;
    vec3 v = rd;
    vec3 hv = cross(p, v);
    float h2 = dot(hv, hv);
    vec3 accC = vec3(0.0);
    float accA = 0.0;
    bool captured = false;
    for (int i = 0; i < 180; i++) {
      float r = length(p);
      if (r < 1.0) { captured = true; break; }
      if (r > uBound * 1.01 && dot(p, v) > 0.0) break;
      float dt = clamp(0.06 * r * r / (r + 2.0), 0.015, 1.6);
      vec3 acc = -1.5 * h2 * p / pow(r, 5.0);
      vec3 vn = v + acc * dt;
      vec3 pn = p + vn * dt;
      float s0 = dot(p, uN);
      float s1 = dot(pn, uN);
      if (s0 * s1 < 0.0) {
        vec3 q = mix(p, pn, s0 / (s0 - s1));
        float rq = length(q);
        if (rq > uDiskIn * 0.95 && rq < uDiskOut) {
          vec4 d = disk(q, vn);
          accC += (1.0 - accA) * d.rgb;
          accA += (1.0 - accA) * d.a;
          if (accA > 0.985) break;
        }
      }
      p = pn;
      v = normalize(vn);
    }
    // how far the light was bent: where it is barely bent, let the real background show through
    float bend = 1.0 - dot(rd, v);
    float w = captured ? 1.0 : smoothstep(0.0015, 0.02, bend);
    vec3 bg = captured ? vec3(0.0) : textureLod(tEnv, v, 0.0).rgb;
    // photon-ring glow hugging the shadow
    vec3 col = accC + (1.0 - accA) * w * bg;
    float alpha = accA + (1.0 - accA) * w;
    gl_FragColor = vec4(col, alpha);
  }
`;

export interface BlackHoleOptions {
  position: THREE.Vector3;
  /** Schwarzschild radius in world units. */
  rs: number;
  /** Orientation of the accretion disk (its normal is the rotated +Y axis). */
  tilt: THREE.Euler;
  diskInner?: number;
  diskOuter?: number;
}

/** A lensing black hole with an accretion disk (lives in the far, lensed scene). */
export class BlackHole {
  readonly group = new THREE.Group();
  readonly position: THREE.Vector3;
  readonly rs: number;
  readonly bound: number;
  private readonly mat: THREE.ShaderMaterial;
  private readonly geo: THREE.SphereGeometry;
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly glowGeo = new THREE.PlaneGeometry(2, 2);

  constructor(opts: BlackHoleOptions) {
    this.position = opts.position.clone();
    this.rs = opts.rs;
    this.bound = 26;
    const q = new THREE.Quaternion().setFromEuler(opts.tilt);
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const t = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const b = new THREE.Vector3().crossVectors(n, t);
    this.geo = new THREE.SphereGeometry(this.bound * this.rs, 48, 32);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uCenter: { value: this.position },
        uRs: { value: this.rs },
        uBound: { value: this.bound },
        uDiskIn: { value: opts.diskInner ?? 3 },
        uDiskOut: { value: opts.diskOuter ?? 13 },
        uDiskGain: { value: 1 },
        uTime: { value: 0 },
        uN: { value: n },
        uT: { value: t },
        uB: { value: b },
        tEnv: { value: null },
      },
      vertexShader: BH_VERT,
      fragmentShader: BH_FRAG,
    });
    const m = new THREE.Mesh(this.geo, this.mat);
    m.position.copy(this.position);
    m.frustumCulled = false;
    m.renderOrder = 5;
    this.group.add(m);

    // faint hot glow of the inner disk seen from afar (keeps it readable as a point at range)
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: this.rs * 40 } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float g = exp(-r * 7.0) * 0.12 + exp(-r * 2.5) * 0.03;
          gl_FragColor = vec4(vec3(1.0, 0.7, 0.45) * g, 1.0);
        }
      `,
    });
    const glow = new THREE.Mesh(this.glowGeo, this.glowMat);
    glow.position.copy(this.position);
    glow.frustumCulled = false;
    glow.renderOrder = 4;
    this.group.add(glow);
  }

  setEnvironment(cube: THREE.Texture): void {
    this.mat.uniforms.tEnv.value = cube;
  }

  update(time: number): void {
    this.mat.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.glowGeo.dispose();
    this.glowMat.dispose();
  }
}
