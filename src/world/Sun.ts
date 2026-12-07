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
      vertexShader: BILLBOARD_VERT,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uIntensity, uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float glow = exp(-r * 7.0) * 2.5 + exp(-r * 2.6) * 0.35;
          float rays = pow(abs(sin(a * 6.0 + uTime * 0.05)), 40.0) * exp(-r * 4.0) * 0.6;
          float streak = exp(-abs(p.y) * 120.0) * exp(-abs(p.x) * 2.5) * 0.9;
          float v = (glow + rays + streak) * smoothstep(1.0, 0.7, r);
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
