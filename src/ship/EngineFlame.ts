import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';

const FLAME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FLAME_FRAG = /* glsl */ `
  uniform float uTime, uThrottle, uCore, uSeed, uWarp, uDiamond;
  uniform vec3 uColor, uHot;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  ${NOISE_GLSL}
  void main() {
    float along = 1.0 - vUv.y;           // 0 at nozzle, 1 at tip
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float body = pow(facing, 1.6);
    float n = snoise(vec3(vUv.x * 6.0, along * 4.0 - uTime * 9.0, uSeed + uTime * 2.0)) * 0.5 + 0.5;
    float diamonds = 0.65 + 0.35 * sin(along * 38.0 - uTime * 30.0);
    float fade = pow(1.0 - along, 1.8 + max(0.0, 1.0 - uThrottle) * 1.5);
    // standing shock diamonds of a supersonic exhaust (nearly fixed to the nozzle)
    float md = pow(0.5 + 0.5 * sin(along * 24.0 - uTime * 1.5), 6.0) * (1.0 - along * 0.6);
    float shock = mix(1.0, 0.4 + 1.9 * md, uDiamond * mix(0.5, 1.0, uCore));
    float i = body * fade * (0.55 + 0.45 * n) * mix(1.0, diamonds, 0.35 * uCore * (1.0 - uDiamond)) * shock;
    vec3 col = mix(uColor, uHot, pow(fade, 3.0) * uCore + uWarp * 0.4);
    gl_FragColor = vec4(col * i * (0.2 + uThrottle * 0.55) * (1.0 - uWarp * 0.6), 1.0);
  }
`;

/** Layered additive exhaust plume (hot core + outer plume) with shock diamonds and flicker. */
export class EngineFlame {
  readonly group = new THREE.Group();
  private readonly core: THREE.Mesh;
  private readonly plume: THREE.Mesh;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly plumeMat: THREE.ShaderMaterial;
  private readonly geo: THREE.CylinderGeometry;
  private readonly glow: THREE.Mesh;
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly glowGeo = new THREE.PlaneGeometry(2, 2);
  private readonly baseLength: number;
  private readonly radius: number;

  constructor(radius: number, length: number, seed: number) {
    this.radius = radius;
    this.baseLength = length;
    // Unit cone: top (radius 1) at y=0, tip at y=-1, then rotate so it extends toward +Z.
    this.geo = new THREE.CylinderGeometry(1, 0.08, 1, 32, 24, true);
    this.geo.translate(0, -0.5, 0);
    this.geo.rotateX(-Math.PI / 2);

    const mk = (color: THREE.Color, hot: THREE.Color, core: number) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uThrottle: { value: 0.3 },
          uCore: { value: core },
          uSeed: { value: seed },
          uWarp: { value: 0 },
          uDiamond: { value: 0 },
          uColor: { value: color },
          uHot: { value: hot },
        },
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
      });
    this.coreMat = mk(new THREE.Color(0.5, 1.1, 2.4), new THREE.Color(1.6, 2.0, 2.8), 1);
    this.plumeMat = mk(new THREE.Color(0.08, 0.3, 1.4), new THREE.Color(0.4, 0.9, 2.2), 0);
    this.core = new THREE.Mesh(this.geo, this.coreMat);
    this.plume = new THREE.Mesh(this.geo, this.plumeMat);
    this.core.frustumCulled = this.plume.frustumCulled = false;
    this.group.add(this.plume, this.core);

    this.glowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: radius * 2.4 }, uIntensity: { value: 1 }, uColor: { value: new THREE.Color(0.45, 0.75, 1.3) } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uSize;
          mv.z += uSize * 0.5; // pull toward camera so the hull does not clip it
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float g = exp(-r * 5.0) * 1.4 + exp(-abs(p.y) * 40.0) * exp(-abs(p.x) * 3.0) * 0.5;
          gl_FragColor = vec4(uColor * g * uIntensity * smoothstep(1.0, 0.5, r), 1.0);
        }
      `,
    });
    this.glow = new THREE.Mesh(this.glowGeo, this.glowMat);
    this.glow.frustumCulled = false;
    this.group.add(this.glow);
    this.setState(0.3, 0, 0);
  }

  /**
   * throttle 0..1.5 (boost), charge 0..1, warp 0..1; lengthMul stretches the plume, diamonds
   * 0..1 shows shock diamonds, kill 0..1 snuffs the flame out (warp drive: no exhaust at all).
   */
  setState(throttle: number, charge: number, warp: number, lengthMul = 1, diamonds = 0, kill = 0): void {
    this.group.visible = kill < 0.985;
    const t = Math.max(0.05, throttle) * (1 - kill);
    const len = this.baseLength * Math.min(1.05, 0.3 + t * 0.95 - warp * 0.25) * lengthMul * (1 - kill * 0.7);
    const r = this.radius;
    this.core.scale.set(r * 0.42, r * 0.42, len * 0.55);
    this.plume.scale.set(r * (0.8 + charge * 0.3), r * (0.8 + charge * 0.3), len);
    for (const m of [this.coreMat, this.plumeMat]) {
      m.uniforms.uThrottle.value = Math.min(1.5, t + charge * 0.6);
      m.uniforms.uWarp.value = warp;
      m.uniforms.uDiamond.value = diamonds;
    }
    this.glowMat.uniforms.uIntensity.value = (0.08 + t * 0.14 + charge * 0.5) * (1 - warp * 0.6) * (1 - kill);
  }

  update(time: number): void {
    this.coreMat.uniforms.uTime.value = time;
    this.plumeMat.uniforms.uTime.value = time;
  }

  setColor(core: THREE.Color, plume: THREE.Color, glow?: THREE.Color): void {
    if (glow) this.glowMat.uniforms.uColor.value.copy(glow);
    this.coreMat.uniforms.uColor.value.copy(core);
    this.plumeMat.uniforms.uColor.value.copy(plume);
  }

  dispose(): void {
    this.geo.dispose();
    this.coreMat.dispose();
    this.plumeMat.dispose();
    this.glowGeo.dispose();
    this.glowMat.dispose();
  }
}
