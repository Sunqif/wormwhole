import * as THREE from 'three';

const RING_FRAG = /* glsl */ `
  uniform float uTime, uField, uSeed, uFlicker;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vFacing;
  void main() {
    float a = vUv.x * 6.2831853;
    // energy packets racing round the ring, two counter-rotating trains
    float p1 = pow(0.5 + 0.5 * sin(a * 3.0 - uTime * 5.0 + uSeed), 10.0);
    float p2 = pow(0.5 + 0.5 * sin(a * 5.0 + uTime * 3.2 + uSeed * 2.0), 16.0);
    float fine = 0.75 + 0.25 * sin(a * 48.0 - uTime * 20.0);
    float rim = 0.35 + 0.65 * pow(1.0 - vFacing, 1.5);
    float i = (0.28 * fine + 0.9 * p1 + 0.6 * p2) * rim;
    vec3 c = mix(uColor, vec3(1.0), 0.35 * p1);
    gl_FragColor = vec4(c * i * uField * uFlicker, 1.0);
  }
`;

const RING_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFacing;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 n = normalize(mat3(modelMatrix) * normal);
    vFacing = abs(dot(n, normalize(cameraPosition - wp.xyz)));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Curvature-drive field rings (after the Alcubierre–White "warp ring" concepts): thin energy
 * rings around the hull that shape the warp bubble, contracting space ahead and expanding it
 * behind. They condense out of nothing while the drive charges and burn steadily at warp.
 */
export class WarpRings {
  readonly group = new THREE.Group();
  private readonly rings: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; base: THREE.Vector3; spin: number }[] = [];
  private readonly geo = new THREE.TorusGeometry(1, 0.022, 8, 192);
  private readonly color = new THREE.Color(0.55, 0.8, 1.6);

  constructor() {
    // [z, rx, ry, spin]: a tight ring around the forward hull and a wide one encircling the
    // whole airframe, wings included (the two field rings of the warp-ship concept)
    const defs: [number, number, number, number][] = [
      [-2.2, 3.1, 2.05, 1],
      [3.4, 9.2, 3.5, -1],
    ];
    defs.forEach(([z, rx, ry, spin], i) => {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uField: { value: 0 },
          uSeed: { value: i * 1.7 },
          uFlicker: { value: 1 },
          uColor: { value: this.color },
        },
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.z = z;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, base: new THREE.Vector3(rx, ry, 1), spin });
    });
  }

  setColor(c: THREE.Color): void {
    this.color.copy(c).lerp(new THREE.Color(1, 1, 1), 0.2).multiplyScalar(1.6);
  }

  /** field 0..1: 0 = off, partial while charging (rings condense and flicker), 1 = steady warp. */
  update(time: number, field: number, charging: boolean): void {
    this.group.visible = field > 0.002;
    if (!this.group.visible) return;
    this.rings.forEach((r, i) => {
      // each ring forms in turn, front to back
      const f = Math.min(1, Math.max(0, field * 1.6 - i * 0.25));
      const ease = 1 - Math.pow(1 - f, 3);
      const s = 0.55 + 0.45 * ease;
      r.mesh.scale.set(r.base.x * s, r.base.y * s, 1);
      r.mesh.rotation.z = time * 0.6 * r.spin;
      const flick = charging ? 0.65 + 0.35 * Math.sin(time * (23 + i * 7)) * Math.sin(time * 9.0 + i) : 1;
      r.mat.uniforms.uTime.value = time;
      r.mat.uniforms.uField.value = ease * (i === 1 ? 0.75 : 1);
      r.mat.uniforms.uFlicker.value = flick;
    });
  }

  dispose(): void {
    this.geo.dispose();
    for (const r of this.rings) r.mat.dispose();
  }
}
