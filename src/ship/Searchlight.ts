import * as THREE from 'three';

const CONE_VERT = /* glsl */ `
  varying float vAlong;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    // the cone geometry runs from y = 0 (lamp) to y = -1 (far end) in its own space
    vAlong = -position.y;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CONE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOn;
  varying float vAlong;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    // brightest near the lamp, fading out with distance; soft at the silhouette edges so it
    // reads as light in thin dust rather than a solid cone
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float body = pow(facing, 1.6);
    float fall = pow(1.0 - clamp(vAlong, 0.0, 1.0), 1.6) * smoothstep(0.02, 0.3, vAlong);
    float a = body * fall * 0.03 * uOn;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

/**
 * The ship's searchlight: a spot lamp under the nose that floods whatever is ahead (rocks, the
 * hull of a planet's moon, debris) with a crisp, slightly cool light, a faint beam in the dust
 * and a glint on the lens. Toggled with L.
 */
export class Searchlight {
  readonly light: THREE.SpotLight;
  readonly group = new THREE.Group();
  on = true;
  private level = 1;
  private readonly cone: THREE.Mesh;
  private readonly coneMat: THREE.ShaderMaterial;
  private readonly lens: THREE.Mesh;
  private readonly lensMat: THREE.MeshBasicMaterial;
  private readonly range = 900;

  constructor() {
    const angle = 0.36;
    this.light = new THREE.SpotLight(0xe8f0ff, 0, this.range, angle, 0.55, 1.1);
    this.light.position.set(0, 0, 0);
    this.light.target.position.set(0, 0, -100);
    this.group.add(this.light, this.light.target);

    // visible beam: an open cone pointing forward (-z) from the lamp
    const len = 260;
    const geo = new THREE.ConeGeometry(Math.tan(angle * 0.8) * len, len, 48, 1, true);
    geo.translate(0, -len / 2, 0); // apex at the lamp
    geo.rotateX(Math.PI / 2); // point it along -z
    this.coneMat = new THREE.ShaderMaterial({
      vertexShader: CONE_VERT.replace('vAlong = -position.y;', 'vAlong = position.z / -' + len.toFixed(1) + ';'),
      fragmentShader: CONE_FRAG,
      uniforms: { uColor: { value: new THREE.Color(0.75, 0.85, 1.0) }, uOn: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.cone = new THREE.Mesh(geo, this.coneMat);
    this.cone.frustumCulled = false;
    this.cone.renderOrder = 4;
    this.group.add(this.cone);

    this.lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 1.3, 1.5), toneMapped: false });
    this.lens = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), this.lensMat);
    this.lens.position.z = -0.02;
    this.lens.rotation.y = Math.PI; // face forward
    this.group.add(this.lens);
  }

  /** Mount under the nose of the hull node that carries the nose guns. */
  mount(parent: THREE.Object3D, x: number, y: number, z: number): void {
    parent.add(this.group);
    this.group.position.set(x, y, z);
  }

  toggle(): boolean {
    this.on = !this.on;
    return this.on;
  }

  /** `allowed` false while the drive takes over (jump sequence), where it would fight the look. */
  update(dt: number, allowed: boolean): void {
    const want = this.on && allowed ? 1 : 0;
    // a lamp: snaps on with a short warm-up flicker, fades off quickly
    this.level += (want - this.level) * (1 - Math.exp(-dt * (want > this.level ? 9 : 14)));
    const flick = want > 0 && this.level < 0.9 ? 0.75 + 0.25 * Math.sin(this.level * 60) : 1;
    const k = this.level * flick;
    // (decay 1.1 over hundreds of units: a strong lamp)
    this.light.intensity = 900 * k;
    this.coneMat.uniforms.uOn.value = k;
    this.lensMat.color.setRGB(0.15 + 1.1 * k, 0.15 + 1.2 * k, 0.18 + 1.4 * k);
    this.cone.visible = k > 0.01;
  }

  dispose(): void {
    this.cone.geometry.dispose();
    this.coneMat.dispose();
    this.lens.geometry.dispose();
    this.lensMat.dispose();
  }
}
