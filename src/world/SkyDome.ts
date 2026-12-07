import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';

export interface SkyPalette {
  base: THREE.Color;
  nebulaA: THREE.Color;
  nebulaB: THREE.Color;
  band: THREE.Color;
  bandNormal: THREE.Vector3;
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
        uniform vec3 uBase, uNebA, uNebB, uBand, uBandNormal;
        uniform float uSeed, uDensity;
        varying vec3 vDir;
        ${NOISE_GLSL}
        void main() {
          vec3 d = normalize(vDir);
          vec3 sp = d * 1.6 + vec3(uSeed, uSeed * 0.37, -uSeed * 0.71);
          float n1 = fbm5(sp);
          float n2 = fbm3(d * 3.7 + vec3(-uSeed));
          float n3 = fbm3(d * 9.0 + vec3(uSeed * 2.0));

          float bandDist = dot(d, uBandNormal);
          float band = exp(-bandDist * bandDist * 18.0);
          float bandCore = exp(-bandDist * bandDist * 90.0);

          // Nebula clouds: ridged structure with soft edges.
          float neb = smoothstep(0.0, 0.75, n1 + 0.25 * n2) ;
          float ridge = 1.0 - abs(n2);
          ridge = pow(ridge, 6.0);
          vec3 nebCol = mix(uNebA, uNebB, clamp(n2 * 0.8 + 0.5, 0.0, 1.0));
          vec3 col = uBase;
          col += nebCol * (neb * 0.55 + ridge * neb * 0.6) * uDensity;

          // Galactic band with dark dust lanes.
          float dust = smoothstep(0.05, 0.55, n3 * 0.6 + n2 * 0.6);
          vec3 bandCol = uBand * (band * 0.35 + bandCore * 0.7) * (0.65 + 0.35 * n3);
          col += bandCol * (1.0 - dust * 0.85 * band);

          // Very faint unresolved star haze.
          col += vec3(0.6, 0.7, 1.0) * band * 0.015;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(9000, 64, 32), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  setDensity(d: number): void {
    this.material.uniforms.uDensity.value = d;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
