import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';

export interface SkyPalette {
  base: THREE.Color;
  nebulaA: THREE.Color;
  nebulaB: THREE.Color;
  band: THREE.Color;
  bandNormal: THREE.Vector3;
  /** Rough direction of the galactic core (projected onto the band). */
  core?: THREE.Vector3;
  seed: number;
}

/**
 * Procedural sky at infinity: layered fbm nebula, a galactic band with dust lanes.
 * The dome follows the camera so it always reads as infinitely far away.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;

  constructor(palette: SkyPalette) {
    this.material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uBase: { value: palette.base },
        uNebA: { value: palette.nebulaA },
        uNebB: { value: palette.nebulaB },
        uBand: { value: palette.band },
        uBandNormal: { value: palette.bandNormal.clone().normalize() },
        uCore: { value: SkyDome.coreDir(palette) },
        uSeed: { value: palette.seed },
        uDensity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uBase, uNebA, uNebB, uBand, uBandNormal, uCore;
        uniform float uSeed, uDensity;
        varying vec3 vDir;
        ${NOISE_GLSL}
        void main() {
          vec3 d = normalize(vDir);
          vec3 sd = vec3(uSeed, uSeed * 0.37, -uSeed * 0.71);
          float n1 = fbm5(d * 1.6 + sd);
          float n2 = fbm3(d * 3.7 - sd);

          // ---- galactic band: thin bright core, broad faint wings, gently warped ----
          float bd = dot(d, uBandNormal) + n2 * 0.05;
          float wing = exp(-bd * bd * 12.0);
          float core = exp(-bd * bd * 75.0);

          // star clouds: the band is made of countless unresolved stars, so it is granular
          float clouds = fbm3(d * 11.0 + sd * 2.0) * 0.6 + n1 * 0.5;
          float grain = snoise(d * 95.0 + sd) * 0.6 + snoise(d * 210.0 - sd) * 0.4;
          float starCloud = smoothstep(-0.35, 0.7, clouds) * (0.75 + 0.35 * grain);
          vec3 bandCol = mix(uBand * vec3(0.78, 0.9, 1.18), uBand * vec3(1.22, 1.02, 0.8), core);
          // the galactic bulge: a broad warm swelling of the band toward the core
          float bulge = exp(-(1.0 - dot(d, uCore)) * 7.0);
          float bulgeShape = exp(-bd * bd * 9.0) * bulge;
          vec3 col = bandCol * (wing * 0.3 + core * 0.75) * starCloud * (1.0 + bulge * 1.6);
          col += uBand * vec3(1.25, 1.0, 0.75) * bulgeShape * (0.22 + 0.2 * starCloud);

          // ---- dark dust lanes: filamentary absorption hugging the plane ----
          vec3 q = d * 3.4 + sd * 1.3 + vec3(n1, n2, n1) * 0.6;
          float clump = fbm3(q * 1.8);
          float ridge = pow(1.0 - abs(snoise(q)), 2.2);
          float lane = exp(-pow((bd - 0.015) * 8.0, 2.0));
          float dust = smoothstep(0.25, 0.85, ridge * 0.55 + clump * 0.6 + 0.25) * lane;
          dust = max(dust, smoothstep(0.35, 0.8, clump + n2 * 0.4) * wing * 0.45);
          col *= 1.0 - dust * 0.82;

          // ---- diffuse nebulosity: patchy, with deep black gaps between ----
          float neb = smoothstep(0.2, 0.85, n1 + 0.25 * n2);
          vec3 nebCol = mix(uNebA, uNebB, clamp(n2 * 0.8 + 0.5, 0.0, 1.0));
          col += nebCol * neb * neb * 0.5 * uDensity * (1.0 - dust * 0.6);

          // unresolved star haze, strongest along the band
          col += vec3(0.55, 0.62, 0.8) * (wing * 0.012 + 0.002) * (0.6 + 0.4 * grain);

          gl_FragColor = vec4(uBase + col, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(9000, 64, 32), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  static coreDir(p: SkyPalette): THREE.Vector3 {
    const n = p.bandNormal.clone().normalize();
    const c = (p.core ?? new THREE.Vector3(0.3, 0.1, -1)).clone().normalize();
    c.addScaledVector(n, -c.dot(n));
    return c.lengthSq() > 1e-6 ? c.normalize() : new THREE.Vector3(1, 0, 0);
  }

  setDensity(d: number): void {
    this.material.uniforms.uDensity.value = d;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
