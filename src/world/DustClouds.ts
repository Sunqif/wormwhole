import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';
import { rng } from '../utils/math';
import { BILLBOARD_FAR_VERT } from './Sun';

export interface DustCloudOptions {
  count: number;
  seed: number;
  /** Galactic plane normal: clouds are strung along the band, like the Milky Way's dark rifts. */
  bandNormal: THREE.Vector3;
  minDist: number;
  maxDist: number;
  minSize: number;
  maxSize: number;
  /** Faint rim colour where starlight catches the cloud edges. */
  rim: THREE.Color;
}

/**
 * Dark, absorbing dust clouds. Unlike the additive nebulae these are drawn
 * with normal alpha blending, so they really block the stars and glowing gas
 * behind them; silhouetted against the bright band they give the sky
 * foreground/background layering and a sense of depth.
 */
export class DustClouds {
  readonly group = new THREE.Group();
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly geo = new THREE.PlaneGeometry(2, 2);

  constructor(opts: DustCloudOptions) {
    const r = rng(opts.seed);
    const n = opts.bandNormal.clone().normalize();
    const ta = new THREE.Vector3(1, 0, 0);
    if (Math.abs(n.x) > 0.9) ta.set(0, 0, 1);
    const tb = new THREE.Vector3().crossVectors(n, ta).normalize();
    ta.crossVectors(tb, n).normalize();
    const dir = new THREE.Vector3();
    for (let i = 0; i < opts.count; i++) {
      const ang = r() * Math.PI * 2;
      dir.copy(ta).multiplyScalar(Math.cos(ang)).addScaledVector(tb, Math.sin(ang)).addScaledVector(n, (r() - 0.5) * 0.16).normalize();
      const dist = opts.minDist + r() * (opts.maxDist - opts.minDist);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        uniforms: {
          uSize: { value: opts.minSize + r() * (opts.maxSize - opts.minSize) },
          uSeed: { value: r() * 100 },
          uStretch: { value: 1.6 + r() * 1.6 },
          uAngle: { value: r() * Math.PI },
          uOpacity: { value: 0.3 + r() * 0.3 },
          uRim: { value: opts.rim },
        },
        vertexShader: BILLBOARD_FAR_VERT,
        fragmentShader: /* glsl */ `
          uniform float uSeed, uStretch, uAngle, uOpacity;
          uniform vec3 uRim;
          varying vec2 vUv;
          ${NOISE_GLSL}
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float cs = cos(uAngle), sn = sin(uAngle);
            vec2 q = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
            q.y *= uStretch;
            float r = length(q);
            if (r > 1.0 || length(p) > 1.0) discard;
            vec3 s = vec3(q * 1.6, uSeed);
            float n = fbm5(s + snoise(s * 1.3) * 0.5);
            float detail = fbm3(s * 3.1 + 5.0);
            float body = smoothstep(1.0, 0.25, r + n * 0.55);
            float dens = clamp(body * (0.5 + n * 0.9 + detail * 0.35), 0.0, 1.0);
            dens = smoothstep(0.15, 0.85, dens);
            // starlight scattering faintly off the thin outer edges
            float rim = smoothstep(0.05, 0.3, dens) * (1.0 - smoothstep(0.3, 0.7, dens));
            gl_FragColor = vec4(uRim * rim * 0.05, dens * uOpacity);
          }
        `,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.copy(dir).multiplyScalar(dist);
      mesh.frustumCulled = false;
      // after the sky, stars and emission nebulae; before planets and suns
      mesh.renderOrder = -450;
      this.mats.push(mat);
      this.group.add(mesh);
    }
  }

  dispose(): void {
    this.geo.dispose();
    for (const m of this.mats) m.dispose();
  }
}
