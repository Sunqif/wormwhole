import * as THREE from 'three';
import { BILLBOARD_FAR_VERT } from './Sun';

/**
 * A neutron star seen as a pulsar: a tiny, blinding blue-white core, twin radiation beams fired
 * from its magnetic poles and swept round the sky as it spins (a lighthouse: whenever a beam
 * swings across the viewer the whole star flares), and a faint wind nebula ringing its equator.
 */
const BEAM_VERT = /* glsl */ `
  varying float vAlong;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vAlong = abs(position.y);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLen, uTime;
  varying float vAlong;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float t = vAlong / uLen;
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float core = pow(facing, 2.5);
    float fall = pow(1.0 - clamp(t, 0.0, 1.0), 1.6) * smoothstep(0.0, 0.01, t);
    // knots of plasma running out along the jet
    float knots = 0.7 + 0.3 * sin(t * 60.0 - uTime * 9.0);
    float a = core * fall * knots * 0.55;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uFlash, uTime;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float core = exp(-r * r * 260.0) * 6.0;
    float glow = exp(-r * 9.0) * (0.55 + 1.6 * uFlash);
    // diffraction spikes that blaze up with each pulse
    float spikes = (exp(-abs(p.x) * 160.0) + exp(-abs(p.y) * 160.0)) * exp(-r * 3.0) * (0.25 + 2.2 * uFlash);
    float shimmer = 0.92 + 0.08 * sin(uTime * 31.0);
    vec3 c = uColor * (glow + spikes) * shimmer + vec3(core);
    float a = smoothstep(1.0, 0.6, r);
    gl_FragColor = vec4(c * a, 1.0);
  }
`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime, uFlash;
  varying vec2 vUv;
  float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
  float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float wisps = n(vec2(a * 6.0, r * 14.0 - uTime * 0.4)) * 0.6 + n(vec2(a * 17.0, r * 30.0)) * 0.4;
    float band = exp(-pow((r - 0.55) / 0.18, 2.0)) + 0.5 * exp(-pow((r - 0.82) / 0.07, 2.0));
    float v = band * (0.35 + wisps) * smoothstep(1.0, 0.85, r) * smoothstep(0.12, 0.3, r);
    gl_FragColor = vec4(uColor * v * (0.22 + 0.25 * uFlash), 1.0);
  }
`;

const RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export interface PulsarOptions {
  position: THREE.Vector3;
  /** visual size of the star's glow */
  radius: number;
  color: THREE.Color;
  /** seconds per turn */
  period: number;
  /** spin axis */
  axis: THREE.Vector3;
  name: string;
  nameZh: string;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class Pulsar {
  readonly group = new THREE.Group();
  /** 0..1 how hard a beam is pointing at the viewer right now */
  flash = 0;
  private readonly spin = new THREE.Group();
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly haloMat: THREE.ShaderMaterial;
  private readonly ringMat: THREE.ShaderMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly beamDir = new THREE.Vector3();
  private angle = 0;

  constructor(readonly opts: PulsarOptions) {
    this.group.position.copy(opts.position);
    // spin axis along local +y
    this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), opts.axis.clone().normalize());
    this.group.add(this.spin);

    const len = opts.radius * 60;
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: { uColor: { value: opts.color.clone().multiplyScalar(1.6) }, uLen: { value: len }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    // the magnetic axis is tilted from the spin axis: the beams sweep out cones as it turns
    const tilt = new THREE.Group();
    tilt.rotation.z = 0.62;
    this.spin.add(tilt);
    for (const s of [1, -1]) {
      const g = new THREE.ConeGeometry(opts.radius * 1.6, len, 32, 1, true);
      g.translate(0, -len / 2, 0); // apex at the star, opening along -y
      if (s > 0) g.rotateX(Math.PI); // the other beam along +y
      this.geos.push(g);
      const m = new THREE.Mesh(g, this.beamMat);
      m.frustumCulled = false;
      tilt.add(m);
    }

    const plane = new THREE.PlaneGeometry(2, 2);
    this.geos.push(plane);
    this.haloMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_FAR_VERT,
      fragmentShader: HALO_FRAG,
      uniforms: { uSize: { value: opts.radius * 12 }, uColor: { value: opts.color }, uFlash: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Mesh(plane, this.haloMat);
    halo.frustumCulled = false;
    this.group.add(halo);

    const ringGeo = new THREE.PlaneGeometry(1, 1);
    ringGeo.rotateX(-Math.PI / 2);
    this.geos.push(ringGeo);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      uniforms: { uColor: { value: opts.color.clone().lerp(new THREE.Color(0.7, 0.4, 1.0), 0.45) }, uTime: { value: 0 }, uFlash: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, this.ringMat);
    ring.scale.setScalar(opts.radius * 26);
    ring.frustumCulled = false;
    this.group.add(ring);
  }

  update(dt: number, time: number, camera: THREE.Vector3): void {
    this.angle += (dt / this.opts.period) * Math.PI * 2;
    this.spin.rotation.y = this.angle;
    // lighthouse: how closely does either beam line up with the viewer?
    this.spin.updateMatrixWorld(true);
    _q.setFromRotationMatrix(this.spin.children[0].matrixWorld);
    this.beamDir.set(0, 1, 0).applyQuaternion(_q);
    _v.copy(camera).sub(this.group.position).normalize();
    const c = Math.abs(this.beamDir.dot(_v));
    this.flash = Math.pow(Math.max(0, (c - 0.82) / 0.18), 3);
    this.beamMat.uniforms.uTime.value = time;
    this.haloMat.uniforms.uTime.value = time;
    this.haloMat.uniforms.uFlash.value = this.flash;
    this.ringMat.uniforms.uTime.value = time;
    this.ringMat.uniforms.uFlash.value = this.flash;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    this.beamMat.dispose();
    this.haloMat.dispose();
    this.ringMat.dispose();
  }
}
