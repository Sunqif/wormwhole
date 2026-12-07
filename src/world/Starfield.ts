import * as THREE from 'three';
import { rng, randomOnSphere } from '../utils/math';

/** Blackbody-ish star colours from cool red to hot blue. */
function starColor(t: number, out: THREE.Color): THREE.Color {
  const stops: [number, number, number][] = [
    [1.0, 0.55, 0.35],
    [1.0, 0.78, 0.55],
    [1.0, 0.95, 0.88],
    [0.85, 0.9, 1.0],
    [0.62, 0.74, 1.0],
  ];
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1];
  return out.setRGB(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
}

export interface StarfieldOptions {
  count: number;
  seed: number;
  /** Concentrate a fraction of stars towards this plane normal (galactic band). */
  bandNormal?: THREE.Vector3;
  bandFraction?: number;
  brightness?: number;
  /** Colour bias 0..1 (0 = warm, 1 = hot blue). */
  colorBias?: number;
}

/**
 * Two star layers:
 *  - far stars: on a sphere at "infinity", attached to the sky group (rotation only)
 *  - mid stars: in a box that wraps around the camera, so they slide past with parallax
 */
export class Starfield {
  readonly far: THREE.Points;
  readonly mid: THREE.Points;
  private readonly farMat: THREE.ShaderMaterial;
  private readonly midMat: THREE.ShaderMaterial;

  constructor(opts: StarfieldOptions) {
    const r = rng(opts.seed);
    const band = opts.bandNormal?.clone().normalize() ?? new THREE.Vector3(0, 1, 0);
    const bandFraction = opts.bandFraction ?? 0.45;
    const bias = opts.colorBias ?? 0.5;

    // ---------- far layer ----------
    const n = opts.count;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const phase = new Float32Array(n);
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    const tangentA = new THREE.Vector3(1, 0, 0);
    if (Math.abs(band.x) > 0.9) tangentA.set(0, 0, 1);
    const tangentB = new THREE.Vector3().crossVectors(band, tangentA).normalize();
    tangentA.crossVectors(tangentB, band).normalize();
    for (let i = 0; i < n; i++) {
      if (r() < bandFraction) {
        const ang = r() * Math.PI * 2;
        const spread = (r() + r() + r() - 1.5) * 0.18;
        v.copy(tangentA).multiplyScalar(Math.cos(ang)).addScaledVector(tangentB, Math.sin(ang)).addScaledVector(band, spread).normalize();
      } else {
        randomOnSphere(r, v);
      }
      v.multiplyScalar(8000);
      pos.set([v.x, v.y, v.z], i * 3);
      starColor(Math.pow(r(), 1.0 - (bias - 0.5)) , c);
      // magnitude distribution: many faint, few bright
      const mag = Math.pow(r(), 9.0);
      const faint = r();
      const bright = 0.12 + faint * faint * 0.5 + mag * 2.6;
      col.set([c.r * bright, c.g * bright, c.b * bright], i * 3);
      size[i] = 2.0 + mag * 4.0;
      phase[i] = r() * 100;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));

    this.farMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uBrightness: { value: opts.brightness ?? 1 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aPhase;
        uniform float uTime, uPixelRatio;
        varying vec3 vColor;
        varying float vBig;
        void main() {
          // no atmosphere in space: stars do not twinkle
          vColor = color;
          vBig = smoothstep(2.4, 5.0, aSize);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          // at infinity: behind every planet, moon and sun
          gl_Position.z = gl_Position.w * 0.999999;
          gl_PointSize = aSize * uPixelRatio;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBrightness;
        varying vec3 vColor;
        varying float vBig;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          // tight optical point-spread: a sharp core, with a faint halo only on the brightest stars
          float core = exp(-d * 16.0);
          float halo = exp(-d * 4.0) * 0.18 * vBig;
          gl_FragColor = vec4(vColor * (core + halo) * uBrightness, 1.0);
        }
      `,
      vertexColors: true,
    });
    this.far = new THREE.Points(g, this.farMat);
    this.far.frustumCulled = false;
    this.far.renderOrder = -900;

    // ---------- mid layer (wrapping parallax box) ----------
    const m = Math.floor(n * 0.22);
    const mpos = new Float32Array(m * 3);
    const mcol = new Float32Array(m * 3);
    const msize = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      mpos.set([(r() - 0.5) * 4000, (r() - 0.5) * 4000, (r() - 0.5) * 4000], i * 3);
      starColor(r(), c);
      const b = 0.15 + Math.pow(r(), 6) * 1.2;
      mcol.set([c.r * b, c.g * b, c.b * b], i * 3);
      msize[i] = 1.2 + r() * 2.2;
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mpos, 3));
    mg.setAttribute('color', new THREE.BufferAttribute(mcol, 3));
    mg.setAttribute('aSize', new THREE.BufferAttribute(msize, 1));
    this.midMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uBox: { value: 4000 },
        uPixelRatio: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        uniform vec3 uCam;
        uniform float uBox, uPixelRatio;
        varying vec3 vColor;
        varying float vFade;
        void main() {
          vec3 rel = mod(position - uCam + 0.5 * uBox, uBox) - 0.5 * uBox;
          vec3 wp = uCam + rel;
          float dist = length(rel);
          vFade = smoothstep(uBox * 0.5, uBox * 0.3, dist) * smoothstep(20.0, 120.0, dist);
          vColor = color * clamp(1400.0 / dist, 0.5, 1.6);
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_Position.z = gl_Position.w * 0.999999;
          gl_PointSize = 2.2 * uPixelRatio;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vFade;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          gl_FragColor = vec4(vColor * exp(-d * 14.0) * vFade, 1.0);
        }
      `,
    });
    this.mid = new THREE.Points(mg, this.midMat);
    this.mid.frustumCulled = false;
  }

  update(time: number, camPos: THREE.Vector3, pixelRatio: number): void {
    this.farMat.uniforms.uTime.value = time;
    this.farMat.uniforms.uPixelRatio.value = pixelRatio;
    this.midMat.uniforms.uCam.value.copy(camPos);
    this.midMat.uniforms.uPixelRatio.value = pixelRatio;
  }

  dispose(): void {
    this.far.geometry.dispose();
    this.mid.geometry.dispose();
    this.farMat.dispose();
    this.midMat.dispose();
  }
}
