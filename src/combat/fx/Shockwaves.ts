import * as THREE from 'three';

interface Wave {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  life: number;
  radius: number;
  facing: boolean;
}

const VERT = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform float uT;      // 0..1 through the wave's life
  uniform vec3 uColor;
  uniform float uSeed;
  varying vec2 vP;
  float h(float x) { return fract(sin(x * 91.7 + uSeed) * 43758.5); }
  void main() {
    float r = length(vP);
    float edge = 0.9 + 0.08 * uT;
    // the expanding front: a bright thin crest with a soft wake inside it, broken into streaks
    float ang = atan(vP.y, vP.x);
    float seg = floor((ang + 3.1416) / 6.2832 * 90.0);
    float streak = 0.6 + 0.4 * h(seg);
    float crest = exp(-pow((r - edge) / (0.012 + 0.035 * uT), 2.0));
    float wake = smoothstep(0.5, edge, r) * step(r, edge) * 0.05;
    float fade = (1.0 - uT) * (1.0 - uT);
    float a = (crest * streak + wake) * fade;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

/** Pool of expanding shockwave rings (additive, flat in a chosen plane or facing the camera). */
export class Shockwaves {
  readonly group = new THREE.Group();
  private readonly waves: Wave[] = [];
  private readonly geo = new THREE.RingGeometry(0.05, 1, 96, 1);
  private next = 0;

  constructor(count = 20) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uT: { value: 1 }, uColor: { value: new THREE.Color() }, uSeed: { value: i * 13.1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 7;
      this.group.add(mesh);
      this.waves.push({ mesh, mat, age: 0, life: 1, radius: 1, facing: false });
    }
  }

  /** Spawn a ring at `pos`; `normal` null = face the camera. */
  spawn(pos: THREE.Vector3, radius: number, life: number, color: THREE.Color, normal: THREE.Vector3 | null): void {
    const w = this.waves[this.next];
    this.next = (this.next + 1) % this.waves.length;
    w.mesh.position.copy(pos);
    w.age = 0;
    w.life = life;
    w.radius = radius;
    w.facing = !normal;
    if (normal) w.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    w.mat.uniforms.uColor.value.copy(color);
    w.mesh.visible = true;
    w.mesh.scale.setScalar(0.01);
  }

  update(dt: number, camera: THREE.Camera): void {
    for (const w of this.waves) {
      if (!w.mesh.visible) continue;
      w.age += dt;
      const t = w.age / w.life;
      if (t >= 1) {
        w.mesh.visible = false;
        continue;
      }
      // fast at first, easing out
      const s = w.radius * (1 - Math.pow(1 - t, 3));
      w.mesh.scale.setScalar(Math.max(0.01, s));
      w.mat.uniforms.uT.value = t;
      if (w.facing) w.mesh.quaternion.copy(camera.quaternion);
    }
  }

  clear(): void {
    for (const w of this.waves) w.mesh.visible = false;
  }

  /** Make every ring visible for the shader warm-up. */
  warm(on: boolean): void {
    for (const w of this.waves) w.mesh.visible = on;
  }

  dispose(): void {
    this.geo.dispose();
    for (const w of this.waves) w.mat.dispose();
  }
}
