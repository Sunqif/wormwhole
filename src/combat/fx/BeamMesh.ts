import * as THREE from 'three';

const VERT = /* glsl */ `
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uWidth;
  varying vec2 vUv;
  varying float vAlong;
  void main() {
    float t = position.y + 0.5;
    vec3 ab = uB - uA;
    vec3 p = uA + ab * t;
    vec3 toCam = cameraPosition - p;
    vec3 side = cross(ab, toCam);
    float sl = length(side);
    side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
    // keep a little width at long range so the beam never thins to nothing
    float w = uWidth * (1.0 + length(toCam) * 0.0025);
    p += side * position.x * w;
    vUv = vec2(position.x * 2.0, t);
    vAlong = t * length(ab);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uGlow;
  uniform float uTime;
  uniform float uPower;
  uniform float uStyle; // 0 lance beam, 1 railgun flash
  varying vec2 vUv;
  varying float vAlong;
  float h(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
  float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h(i), h(i + 1.0), f); }
  void main() {
    float x = abs(vUv.x);
    float core = exp(-x * x * 140.0);
    float glow = exp(-x * x * 9.0) * 0.55 + exp(-x * 2.6) * 0.25;
    float pulse;
    if (uStyle < 0.5) {
      // energy packets racing out along the beam, with a writhing sheath
      float run = vAlong * 0.06 - uTime * 26.0;
      pulse = 0.65 + 0.35 * n1(run) + 0.25 * pow(n1(run * 0.31 + 3.0), 4.0);
      float sheath = 0.5 + 0.5 * sin(vAlong * 0.35 - uTime * 40.0 + vUv.x * 5.0);
      glow *= 0.8 + 0.4 * sheath;
    } else {
      pulse = 0.8 + 0.2 * n1(vAlong * 0.2 + uTime * 3.0);
    }
    // ease in at the muzzle
    float start = smoothstep(0.0, 0.012, vUv.y);
    vec3 col = (uCore * core * 1.6 + uGlow * glow) * pulse * uPower * start;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** A camera-facing energy ribbon between two points (the lance beam, the railgun's flash). */
export class BeamMesh {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geo = new THREE.PlaneGeometry(1, 1, 1, 1);

  constructor(core: THREE.Color, glow: THREE.Color, width: number, style: 0 | 1) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uA: { value: new THREE.Vector3() },
        uB: { value: new THREE.Vector3(0, 0, -1) },
        uWidth: { value: width },
        uCore: { value: core },
        uGlow: { value: glow },
        uTime: { value: 0 },
        uPower: { value: 0 },
        uStyle: { value: style },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  set(a: THREE.Vector3, b: THREE.Vector3, power: number, time: number, width?: number): void {
    const u = this.material.uniforms;
    u.uA.value.copy(a);
    u.uB.value.copy(b);
    u.uPower.value = power;
    u.uTime.value = time;
    if (width !== undefined) u.uWidth.value = width;
    this.mesh.visible = power > 0.003;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.material.dispose();
  }
}
