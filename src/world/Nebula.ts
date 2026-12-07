import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';
import { rng, randomOnSphere } from '../utils/math';
import { BILLBOARD_FAR_VERT } from './Sun';

export interface NebulaOptions {
  count: number;
  seed: number;
  colors: THREE.Color[];
  minDist: number;
  maxDist: number;
  minSize: number;
  maxSize: number;
  /** Bias cloud positions toward this direction (optional). */
  focus?: THREE.Vector3;
  focusSpread?: number;
}

/**
 * Large, soft volumetric cloud billboards at mid distance. Several overlapping
 * layers with parallax give the nebulae real depth compared to the sky dome.
 */
export class Nebula {
  readonly group = new THREE.Group();
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly meshes: THREE.Mesh[] = [];
  private readonly geo = new THREE.PlaneGeometry(2, 2);

  constructor(opts: NebulaOptions) {
    const r = rng(opts.seed);
    const dir = new THREE.Vector3();
    for (let i = 0; i < opts.count; i++) {
      randomOnSphere(r, dir);
      if (opts.focus) {
        dir.lerp(opts.focus, opts.focusSpread ?? 0.6).normalize();
      }
      const dist = opts.minDist + r() * (opts.maxDist - opts.minDist);
      const c1 = opts.colors[Math.floor(r() * opts.colors.length)];
      const c2 = opts.colors[Math.floor(r() * opts.colors.length)];
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uSize: { value: opts.minSize + r() * (opts.maxSize - opts.minSize) },
          uC1: { value: c1 },
          uC2: { value: c2 },
          uSeed: { value: r() * 100 },
          uOpacity: { value: 1 },
          uTime: { value: 0 },
        },
        vertexShader: BILLBOARD_FAR_VERT,
        fragmentShader: /* glsl */ `
          uniform vec3 uC1, uC2;
          uniform float uSeed, uOpacity, uTime;
          varying vec2 vUv;
          ${NOISE_GLSL}
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 1.0) discard;
            vec3 q = vec3(p * 1.4, uSeed + uTime * 0.004);
            float n = fbm3(q + snoise(q * 1.7) * 0.6) * 1.15;
            float n2 = fbm3(q * 3.1 + 7.0);
            float shape = smoothstep(1.0, 0.15, r + n * 0.45);
            float dens = clamp(n * 0.9 + 0.35, 0.0, 1.0) * shape;
            float filaments = smoothstep(0.15, 0.7, n2) * shape;
            vec3 col = mix(uC1, uC2, clamp(n2 + 0.5, 0.0, 1.0));
            vec3 outc = col * (dens * 0.13 + filaments * 0.06) * uOpacity;
            gl_FragColor = vec4(outc, 1.0);
          }
        `,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.copy(dir).multiplyScalar(dist);
      mesh.frustumCulled = false;
      mesh.renderOrder = -500;
      this.mats.push(mat);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /** density 0..2: controls how many clouds are visible and how bright. */
  setDensity(d: number): void {
    const visibleCount = Math.round(Math.min(1, d) * this.meshes.length);
    const boost = Math.max(0, d - 1);
    this.meshes.forEach((m, i) => {
      m.visible = i < visibleCount;
      this.mats[i].uniforms.uOpacity.value = 1 + boost * 0.9;
    });
  }

  update(time: number): void {
    for (const m of this.mats) m.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.geo.dispose();
    for (const m of this.mats) m.dispose();
  }
}
