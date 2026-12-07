import * as THREE from 'three';

/** Shared camera-facing billboard vertex shader. */
export const BILLBOARD_VERT = /* glsl */ `
  uniform float uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    gl_Position = projectionMatrix * mv;
  }
`;

/** Billboard drawn at the far plane: always behind planets (nebulae, star glows). */
export const BILLBOARD_FAR_VERT = /* glsl */ `
  uniform float uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w * 0.999998;
  }
`;

/** A star: HDR core, corona glow and anamorphic flare streak. */
export class Sun {
  readonly group = new THREE.Group();
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly geo: THREE.PlaneGeometry;
  private readonly coreGeo: THREE.SphereGeometry;

  constructor(position: THREE.Vector3, radius: number, color: THREE.Color, intensity = 1) {
    this.group.position.copy(position);
    this.coreGeo = new THREE.SphereGeometry(radius, 48, 32);
    this.coreMat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(6 * intensity) });
    this.group.add(new THREE.Mesh(this.coreGeo, this.coreMat));

    this.geo = new THREE.PlaneGeometry(2, 2);
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSize: { value: radius * 14 },
        uColor: { value: color },
        uIntensity: { value: intensity },
        uTime: { value: 0 },
      },
      vertexShader: BILLBOARD_FAR_VERT,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uIntensity, uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float glow = exp(-r * 9.0) * 2.2 + exp(-r * 3.2) * 0.22;
          float spikes = (exp(-abs(p.y) * 260.0) * exp(-abs(p.x) * 5.0) + exp(-abs(p.x) * 260.0) * exp(-abs(p.y) * 5.0)) * 0.25;
          float v = (glow + spikes + 0.0 * a * uTime) * smoothstep(1.0, 0.6, r);
          gl_FragColor = vec4(uColor * v * uIntensity, 1.0);
        }
      `,
    });
    const glow = new THREE.Mesh(this.geo, this.glowMat);
    glow.frustumCulled = false;
    this.group.add(glow);
  }

  update(time: number): void {
    this.glowMat.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.geo.dispose();
    this.coreGeo.dispose();
    this.glowMat.dispose();
    this.coreMat.dispose();
  }
}
