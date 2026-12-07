import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';

const TAIL_VERT = /* glsl */ `
  attribute vec2 aTS;          // t along the tail 0..1, s across -1..1
  uniform vec3 uHead, uAxis, uBend;
  uniform float uLength, uW0, uW1;
  varying vec2 vTS;
  varying float vView;
  void main() {
    float t = aTS.x;
    // the dust tail curves (grains lag behind the comet's orbit), the ion tail stays straight
    vec3 c = uHead + uAxis * (t * uLength) + uBend * (t * t * uLength);
    vec3 tang = normalize(uAxis + uBend * (2.0 * t));
    vec3 toCam = normalize(cameraPosition - c);
    vec3 side = normalize(cross(tang, toCam));
    float w = uW0 + (uW1 - uW0) * pow(t, 0.7);
    vec3 p = c + side * aTS.y * w;
    vTS = aTS;
    vView = abs(dot(tang, toCam));
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const TAIL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime, uIntensity, uStreaks, uSeed;
  varying vec2 vTS;
  varying float vView;
  ${NOISE_GLSL}
  void main() {
    float t = vTS.x;
    float s = vTS.y;
    float across = exp(-s * s * 3.2);
    float along = smoothstep(0.0, 0.04, t) * pow(1.0 - t, 1.6);
    // fine streamers (ion tail) or soft striae (dust tail), drifting outward
    float st = snoise(vec3(s * 7.0 * uStreaks + uSeed, t * 3.0 - uTime * 0.05, uSeed));
    float str = mix(0.75 + 0.25 * st, pow(0.5 + 0.5 * st, 2.0) * 1.6, uStreaks);
    float knots = 0.8 + 0.4 * snoise(vec3(t * 9.0 - uTime * 0.12, s * 2.0, uSeed + 4.0));
    float i = across * along * str * knots * uIntensity;
    // seen end-on a tail piles up; seen side-on it is thin
    i *= 0.7 + 0.6 * vView;
    gl_FragColor = vec4(uColor * i, 1.0);
  }
`;

export interface CometOptions {
  position: THREE.Vector3;
  /** Orbital velocity direction (for the dust tail's curvature). */
  velocity: THREE.Vector3;
  /** Position of the star it is heated by. */
  sun: THREE.Vector3;
  length: number;
  seed?: number;
}

/**
 * A comet near perihelion: a bright coma around a tiny nucleus, a straight blue ion tail pointing
 * exactly away from the star, and a broader, curved, yellow-white dust tail lagging along the orbit.
 */
export class Comet {
  readonly group = new THREE.Group();
  readonly position: THREE.Vector3;
  readonly tailDir = new THREE.Vector3();
  private readonly geo: THREE.BufferGeometry;
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly comaMat: THREE.ShaderMaterial;
  private readonly comaGeo = new THREE.PlaneGeometry(2, 2);

  constructor(opts: CometOptions) {
    this.position = opts.position.clone();
    const seed = opts.seed ?? 1;
    const anti = opts.position.clone().sub(opts.sun).normalize();
    this.tailDir.copy(anti);
    const vel = opts.velocity.clone().normalize();
    // dust lags behind the motion: bend the dust tail toward -velocity (perpendicular part)
    const lag = vel.clone().negate().addScaledVector(anti, vel.dot(anti)).normalize();

    const NT = 96;
    const NS = 9;
    const ts: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < NT; i++) for (let j = 0; j < NS; j++) ts.push(i / (NT - 1), (j / (NS - 1)) * 2 - 1);
    for (let i = 0; i < NT - 1; i++)
      for (let j = 0; j < NS - 1; j++) {
        const a = i * NS + j;
        idx.push(a, a + NS, a + 1, a + 1, a + NS, a + NS + 1);
      }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('aTS', new THREE.Float32BufferAttribute(ts, 2));
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(new Array(NT * NS * 3).fill(0), 3));
    this.geo.setIndex(idx);

    const tail = (axis: THREE.Vector3, bend: THREE.Vector3, length: number, w0: number, w1: number, color: THREE.Color, intensity: number, streaks: number) => {
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uHead: { value: this.position },
          uAxis: { value: axis },
          uBend: { value: bend },
          uLength: { value: length },
          uW0: { value: w0 },
          uW1: { value: w1 },
          uColor: { value: color },
          uTime: { value: 0 },
          uIntensity: { value: intensity },
          uStreaks: { value: streaks },
          uSeed: { value: seed * 3.7 + streaks },
        },
        vertexShader: TAIL_VERT,
        fragmentShader: TAIL_FRAG,
      });
      const mesh = new THREE.Mesh(this.geo, m);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.mats.push(m);
    };
    const L = opts.length;
    // dust tail: broad, curved, warm white
    tail(anti.clone(), lag.clone().multiplyScalar(0.32), L * 0.8, L * 0.015, L * 0.16, new THREE.Color(1.0, 0.9, 0.72), 1.1, 0);
    // ion tail: long, narrow, straight, blue (CO+ emission), with streamers
    tail(anti.clone(), new THREE.Vector3(), L, L * 0.008, L * 0.05, new THREE.Color(0.35, 0.6, 1.25), 1.4, 1);

    this.comaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: L * 0.08 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float g = exp(-r * 26.0) * 3.0 + exp(-r * 7.0) * 0.6 + exp(-r * 3.0) * 0.12;
          gl_FragColor = vec4(vec3(0.75, 0.95, 1.0) * g * smoothstep(1.0, 0.7, r), 1.0);
        }
      `,
    });
    const coma = new THREE.Mesh(this.comaGeo, this.comaMat);
    coma.position.copy(this.position);
    coma.frustumCulled = false;
    this.group.add(coma);
  }

  update(time: number): void {
    for (const m of this.mats) m.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.geo.dispose();
    for (const m of this.mats) m.dispose();
    this.comaGeo.dispose();
    this.comaMat.dispose();
  }
}
