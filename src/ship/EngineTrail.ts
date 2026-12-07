import * as THREE from 'three';

/**
 * GPU-animated exhaust particle trail. Particles are written once into a ring
 * buffer (birth position, velocity, birth time) and integrated in the vertex
 * shader, so per-frame CPU cost is only the handful of newly emitted particles.
 */
export class EngineTrail {
  readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly capacity: number;
  private readonly start: Float32Array;
  private readonly vel: Float32Array;
  private readonly birth: Float32Array;
  private readonly seed: Float32Array;
  private cursor = 0;
  private emitAccum = 0;
  private dirtyFrom = -1;
  private dirtyCount = 0;

  constructor(capacity = 8000) {
    this.capacity = capacity;
    this.start = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.birth = new Float32Array(capacity).fill(-1000);
    this.seed = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) this.seed[i] = Math.random();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.start, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aVel', new THREE.BufferAttribute(this.vel, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aBirth', new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uLife: { value: 1.6 },
        uPixelRatio: { value: 1 },
        uColorA: { value: new THREE.Color(1.2, 2.2, 4.0) },
        uColorB: { value: new THREE.Color(0.1, 0.25, 1.0) },
        uIntensity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aVel;
        attribute float aBirth;
        attribute float aSeed;
        uniform float uTime, uLife, uPixelRatio;
        varying float vLife;
        varying float vSeed;
        varying float vNear;
        void main() {
          float age = uTime - aBirth;
          float life = age / (uLife * (0.6 + aSeed * 0.6));
          vLife = life;
          vSeed = aSeed;
          // drag: velocity decays exponentially
          float k = 1.8;
          vec3 p = position + aVel * (1.0 - exp(-k * age)) / k;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float size = mix(0.25, 1.6, clamp(life, 0.0, 1.0)) * (0.6 + aSeed * 0.8);
          // fade out particles that pass the camera so they never become screen-sized sprites
          vNear = smoothstep(3.0, 14.0, -mv.z);
          float px = size * uPixelRatio * 300.0 / max(-mv.z, 0.5);
          gl_PointSize = (life < 0.0 || life > 1.0 || vNear <= 0.0) ? 0.0 : min(px, 48.0 * uPixelRatio);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA, uColorB;
        uniform float uIntensity;
        varying float vLife;
        varying float vSeed;
        varying float vNear;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0 || vLife > 1.0 || vLife < 0.0) discard;
          float a = exp(-d * 3.5) * pow(1.0 - vLife, 2.2);
          vec3 c = mix(uColorA, uColorB, smoothstep(0.0, 0.45, vLife));
          gl_FragColor = vec4(c * a * 0.22 * uIntensity * vNear, 1.0);
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
  }

  /**
   * Emit particles from world-space nozzle positions.
   * @param rate particles per second per nozzle
   */
  emit(dt: number, time: number, nozzles: THREE.Vector3[], backward: THREE.Vector3, shipVel: THREE.Vector3, rate: number, ejectSpeed: number): void {
    this.emitAccum += rate * dt;
    const n = Math.floor(this.emitAccum);
    this.emitAccum -= n;
    if (n <= 0) return;
    const firstIndex = this.cursor;
    let written = 0;
    for (let i = 0; i < n; i++) {
      for (const nz of nozzles) {
        const idx = this.cursor;
        const f = i / n; // spread births across the frame so the stream is continuous
        const tBirth = time - dt * (1 - f);
        // position at birth, back-propagated along ship velocity for sub-frame accuracy
        this.start[idx * 3] = nz.x - shipVel.x * dt * (1 - f) + (Math.random() - 0.5) * 0.3;
        this.start[idx * 3 + 1] = nz.y - shipVel.y * dt * (1 - f) + (Math.random() - 0.5) * 0.3;
        this.start[idx * 3 + 2] = nz.z - shipVel.z * dt * (1 - f) + (Math.random() - 0.5) * 0.3;
        const s = ejectSpeed * (0.6 + Math.random() * 0.6);
        this.vel[idx * 3] = backward.x * s + shipVel.x * 0.15 + (Math.random() - 0.5) * 6;
        this.vel[idx * 3 + 1] = backward.y * s + shipVel.y * 0.15 + (Math.random() - 0.5) * 6;
        this.vel[idx * 3 + 2] = backward.z * s + shipVel.z * 0.15 + (Math.random() - 0.5) * 6;
        this.birth[idx] = tBirth;
        this.cursor = (this.cursor + 1) % this.capacity;
        written++;
      }
    }
    this.markDirty(firstIndex, written);
  }

  private markDirty(from: number, count: number): void {
    // Track a single contiguous dirty range per frame (ring buffer wrap uploads full buffer).
    if (this.dirtyFrom < 0) {
      this.dirtyFrom = from;
      this.dirtyCount = count;
    } else {
      this.dirtyCount += count;
    }
  }

  /** Clear all particles (used when the ship is teleported between universes). */
  clear(): void {
    this.birth.fill(-1000);
    this.dirtyFrom = 0;
    this.dirtyCount = this.capacity;
  }

  update(time: number, pixelRatio: number, intensity: number): void {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uPixelRatio.value = pixelRatio;
    this.material.uniforms.uIntensity.value = intensity;
    if (this.dirtyFrom >= 0) {
      const attrs = ['position', 'aVel', 'aBirth'] as const;
      const wraps = this.dirtyFrom + this.dirtyCount > this.capacity || this.dirtyCount >= this.capacity;
      for (const name of attrs) {
        const a = this.geometry.getAttribute(name) as THREE.BufferAttribute;
        a.clearUpdateRanges();
        if (!wraps) a.addUpdateRange(this.dirtyFrom * a.itemSize, this.dirtyCount * a.itemSize);
        a.needsUpdate = true;
      }
      this.dirtyFrom = -1;
      this.dirtyCount = 0;
    }
  }

  setColors(a: THREE.Color, b: THREE.Color): void {
    this.material.uniforms.uColorA.value.copy(a);
    this.material.uniforms.uColorB.value.copy(b);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
