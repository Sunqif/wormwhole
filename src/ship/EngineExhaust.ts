import * as THREE from 'three';

/**
 * Continuous plasma wake behind each nozzle. Every frame one sample per
 * nozzle (birth position + velocity) is pushed into a ring buffer; the CPU
 * integrates the few hundred samples and rebuilds a camera-facing ribbon per
 * nozzle, so the exhaust reads as one smooth, fading stream instead of dots.
 */
export class EngineExhaust {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly nozzles: number;
  private readonly samples: number;
  private readonly p0: Float32Array;
  private readonly vel: Float32Array;
  private readonly birth: Float32Array;
  private readonly pos: Float32Array;
  private readonly tan: Float32Array;
  private readonly age: Float32Array;
  private readonly width: Float32Array;
  private readonly radii: number[];
  private cursor = 0;
  private life = 0.8;
  private readonly tmp = new THREE.Vector3();

  constructor(nozzleRadii: number[], samples = 72) {
    this.nozzles = nozzleRadii.length;
    this.samples = samples;
    this.radii = nozzleRadii;
    const n = this.nozzles * samples;
    this.p0 = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.birth = new Float32Array(n).fill(-1e6);
    // two vertices (left/right) per sample
    this.pos = new Float32Array(n * 2 * 3);
    this.tan = new Float32Array(n * 2 * 3);
    this.age = new Float32Array(n * 2);
    this.width = new Float32Array(n * 2);
    const side = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      side[i * 2] = -1;
      side[i * 2 + 1] = 1;
    }
    const index: number[] = [];
    for (let z = 0; z < this.nozzles; z++) {
      for (let k = 0; k < samples - 1; k++) {
        const a = (z * samples + k) * 2;
        const b = a + 2;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aTan', new THREE.BufferAttribute(this.tan, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAge', new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aWidth', new THREE.BufferAttribute(this.width, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSide', new THREE.BufferAttribute(side, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uHot: { value: new THREE.Color(0.75, 0.9, 1.2) },
        uCool: { value: new THREE.Color(0.08, 0.22, 0.7) },
        uIntensity: { value: 1 },
        uPower: { value: 0.3 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aTan;
        attribute float aAge;
        attribute float aWidth;
        attribute float aSide;
        varying float vAge;
        varying float vSide;
        varying float vNear;
        void main() {
          vec4 mv = viewMatrix * vec4(position, 1.0);
          vec3 t = normalize(mat3(viewMatrix) * aTan + vec3(1e-5));
          vec3 toCam = normalize(-mv.xyz);
          vec3 s = cross(t, toCam);
          // looking straight down the stream: fall back to a stable perpendicular
          s = length(s) > 1e-3 ? normalize(s) : normalize(cross(t, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
          mv.xyz += s * aSide * aWidth;
          gl_Position = projectionMatrix * mv;
          vAge = aAge;
          vSide = aSide;
          vNear = smoothstep(6.0, 26.0, -mv.z);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uHot, uCool;
        uniform float uIntensity, uPower, uTime;
        varying float vAge;
        varying float vSide;
        varying float vNear;
        void main() {
          if (vAge >= 1.0) discard;
          float cross = exp(-vSide * vSide * 3.2);
          float core = exp(-vSide * vSide * 18.0) * exp(-vAge * 9.0);
          float fade = pow(1.0 - vAge, 3.0);
          float flicker = 0.9 + 0.1 * sin(vAge * 60.0 - uTime * 40.0);
          vec3 col = mix(uHot, uCool, smoothstep(0.0, 0.35, vAge));
          vec3 c = col * cross * fade * flicker * 0.4 + uHot * core * 0.45;
          gl_FragColor = vec4(c * uPower * uIntensity * vNear, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  /**
   * Push one sample per nozzle and rebuild the ribbons.
   * @param nozzles world-space nozzle positions (same order as the radii)
   * @param back    world-space exhaust direction
   * @param shipVel ship velocity (world)
   */
  update(time: number, nozzles: THREE.Vector3[], back: THREE.Vector3, shipVel: THREE.Vector3, throttle: number, warp: number, intensity: number): void {
    const speed = shipVel.length();
    const eject = 40 + throttle * 70;
    // keep the visible wake a sensible length at any speed
    this.life = Math.min(0.75, 24 / (speed * 0.85 + eject + 1)) * (1 - warp * 0.6);
    const S = this.samples;
    const c = this.cursor;
    for (let z = 0; z < this.nozzles; z++) {
      const i = z * S + c;
      const nz = nozzles[z];
      this.p0[i * 3] = nz.x;
      this.p0[i * 3 + 1] = nz.y;
      this.p0[i * 3 + 2] = nz.z;
      // exhaust leaves backward; it keeps a fraction of the ship's motion so it trails behind
      this.vel[i * 3] = back.x * eject + shipVel.x * 0.15;
      this.vel[i * 3 + 1] = back.y * eject + shipVel.y * 0.15;
      this.vel[i * 3 + 2] = back.z * eject + shipVel.z * 0.15;
      this.birth[i] = time;
    }
    this.cursor = (c + 1) % S;

    const drag = 1.6;
    // At warp the wake locks into a straight beam attached to the nozzles, so it never
    // swings with the ship's turns: steady, like a drive running flat out.
    const rw = Math.min(1, Math.max(0, (warp - 0.03) / 0.3));
    const rigid = rw * rw * (3 - 2 * rw);
    const beam = 9 + warp * 5;
    for (let z = 0; z < this.nozzles; z++) {
      const r = this.radii[z];
      const nz = nozzles[z];
      for (let k = 0; k < S; k++) {
        // k = 0 is the newest sample, pinned exactly to the nozzle
        const slot = z * S + ((c - k + S) % S);
        const a = Math.max(0, time - this.birth[slot]);
        const f = Math.min(1, a / Math.max(this.life, 1e-3));
        const e = (1 - Math.exp(-drag * a)) / drag;
        let x = this.p0[slot * 3] + this.vel[slot * 3] * e;
        let y = this.p0[slot * 3 + 1] + this.vel[slot * 3 + 1] * e;
        let w = this.p0[slot * 3 + 2] + this.vel[slot * 3 + 2] * e;
        // an expired sample has no meaningful world position (it lies far behind the ship):
        // it may only take part as a fully rigid beam point, never half-blended
        const rs = f >= 1 ? (rigid >= 0.5 ? 1 : 0) : rigid;
        if (rs > 0) {
          const l = (k / (S - 1)) * beam * (r / 0.68);
          x += (nz.x + back.x * l - x) * rs;
          y += (nz.y + back.y * l - y) * rs;
          w += (nz.z + back.z * l - w) * rs;
        }
        const v = (z * S + k) * 2;
        for (let s = 0; s < 2; s++) {
          this.pos[(v + s) * 3] = x;
          this.pos[(v + s) * 3 + 1] = y;
          this.pos[(v + s) * 3 + 2] = w;
          this.age[v + s] = f + (k / (S - 1) - f) * rs;
          this.width[v + s] = r * (0.55 + this.age[v + s] * (2.6 - rs * 1.9));
        }
      }
      // tangents from neighbouring samples
      for (let k = 0; k < S; k++) {
        const v = (z * S + k) * 2;
        const a = (z * S + Math.max(0, k - 1)) * 2;
        const b = (z * S + Math.min(S - 1, k + 1)) * 2;
        this.tmp.set(this.pos[b * 3] - this.pos[a * 3], this.pos[b * 3 + 1] - this.pos[a * 3 + 1], this.pos[b * 3 + 2] - this.pos[a * 3 + 2]);
        if (this.tmp.lengthSq() < 1e-8) this.tmp.copy(back);
        this.tmp.normalize();
        for (let s = 0; s < 2; s++) {
          this.tan[(v + s) * 3] = this.tmp.x;
          this.tan[(v + s) * 3 + 1] = this.tmp.y;
          this.tan[(v + s) * 3 + 2] = this.tmp.z;
        }
      }
    }
    for (const name of ['position', 'aTan', 'aAge', 'aWidth']) this.geometry.getAttribute(name).needsUpdate = true;
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uIntensity.value = intensity;
    this.material.uniforms.uPower.value = (0.15 + Math.min(1.5, throttle) * 0.4) * (1 - warp * 0.45);
  }

  /** Wipe the wake (used when the ship is teleported). */
  clear(): void {
    this.birth.fill(-1e6);
  }

  setColors(hot: THREE.Color, cool: THREE.Color): void {
    this.material.uniforms.uHot.value.copy(hot);
    this.material.uniforms.uCool.value.copy(cool);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
