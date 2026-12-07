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
  /** A handful of prominent stars with a soft halo and faint diffraction spikes. */
  readonly bright: THREE.Points;
  /** Tiny, faint background galaxies (deep-field detail that gives the sky its scale). */
  readonly galaxies: THREE.Points;
  private readonly farMat: THREE.ShaderMaterial;
  private readonly midMat: THREE.ShaderMaterial;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly galaxyMat: THREE.ShaderMaterial;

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
        // most band stars hug the plane tightly, a few spread into the wings
        const spread = (r() + r() + r() - 1.5) * (r() < 0.6 ? 0.07 : 0.2);
        v.copy(tangentA).multiplyScalar(Math.cos(ang)).addScaledVector(tangentB, Math.sin(ang)).addScaledVector(band, spread).normalize();
      } else {
        randomOnSphere(r, v);
      }
      v.multiplyScalar(8000);
      pos.set([v.x, v.y, v.z], i * 3);
      starColor(Math.pow(r(), 1.0 - (bias - 0.5)) , c);
      // magnitude distribution (steep power law): a sea of faint stars, some medium, very few bright
      const u = r();
      const bright = 0.06 + 0.12 * u * u + 0.5 * Math.pow(u, 12) + 1.6 * Math.pow(u, 40);
      col.set([c.r * bright, c.g * bright, c.b * bright], i * 3);
      size[i] = 1.4 + 1.4 * Math.pow(u, 6) + 2.6 * Math.pow(u, 40);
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
          vBig = smoothstep(2.6, 5.0, aSize);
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
          float core = exp(-d * 12.0);
          float halo = exp(-d * 4.0) * 0.12 * vBig;
          gl_FragColor = vec4(vColor * (core + halo) * uBrightness, 1.0);
        }
      `,
      vertexColors: true,
    });
    this.far = new THREE.Points(g, this.farMat);
    this.far.frustumCulled = false;
    this.far.renderOrder = -900;

    // ---------- bright stars ----------
    {
      const nb = 70;
      const bp = new Float32Array(nb * 3);
      const bc = new Float32Array(nb * 3);
      const bs = new Float32Array(nb);
      const ba = new Float32Array(nb);
      for (let i = 0; i < nb; i++) {
        randomOnSphere(r, v).multiplyScalar(7900);
        bp.set([v.x, v.y, v.z], i * 3);
        starColor(Math.pow(r(), 1.0 - (bias - 0.5)), c);
        const b = 0.5 + Math.pow(r(), 3) * 1.6;
        bc.set([c.r * b, c.g * b, c.b * b], i * 3);
        bs[i] = 14 + Math.pow(r(), 2) * 26;
        ba[i] = 0.25 + r() * 0.2;
      }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
      bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
      bg.setAttribute('aSize', new THREE.BufferAttribute(bs, 1));
      bg.setAttribute('aAngle', new THREE.BufferAttribute(ba, 1));
      this.brightMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexColors: true,
        uniforms: { uPixelRatio: { value: 1 }, uBrightness: { value: opts.brightness ?? 1 } },
        vertexShader: /* glsl */ `
          attribute float aSize;
          attribute float aAngle;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vAngle;
          void main() {
            vColor = color;
            vAngle = aAngle;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_Position.z = gl_Position.w * 0.999999;
            gl_PointSize = aSize * uPixelRatio;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uBrightness;
          varying vec3 vColor;
          varying float vAngle;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float d = length(p);
            if (d > 1.0) discard;
            float cs = cos(vAngle), sn = sin(vAngle);
            vec2 q = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
            // sharp core, soft optical halo, and thin, faint four-point diffraction spikes
            float core = exp(-d * d * 260.0) * 1.6;
            float halo = exp(-d * 9.0) * 0.16;
            float spikes = (exp(-abs(q.y) * 90.0) * pow(1.0 - abs(q.x), 3.0) + exp(-abs(q.x) * 90.0) * pow(1.0 - abs(q.y), 3.0)) * 0.22;
            float edge = 1.0 - smoothstep(0.75, 1.0, d);
            gl_FragColor = vec4(vColor * (core + (halo + spikes) * edge) * uBrightness, 1.0);
          }
        `,
      });
      this.bright = new THREE.Points(bg, this.brightMat);
      this.bright.frustumCulled = false;
      this.bright.renderOrder = -890;
    }

    // ---------- distant galaxies ----------
    {
      const ng = 160;
      const gp = new Float32Array(ng * 3);
      const gc = new Float32Array(ng * 3);
      const gs = new Float32Array(ng);
      const gsh = new Float32Array(ng * 2);
      for (let i = 0; i < ng; i++) {
        // away from the galactic plane, where dust does not hide the deep universe
        do randomOnSphere(r, v);
        while (Math.abs(v.dot(band)) < 0.22 && r() < 0.85);
        v.multiplyScalar(7800);
        gp.set([v.x, v.y, v.z], i * 3);
        c.setRGB(1.0, 0.86, 0.7).lerp(new THREE.Color(0.75, 0.82, 1.0), r());
        const b = 0.08 + Math.pow(r(), 3) * 0.22;
        gc.set([c.r * b, c.g * b, c.b * b], i * 3);
        gs[i] = 5 + Math.pow(r(), 3) * 14;
        // orientation, axis ratio (edge-on .. face-on)
        gsh.set([r() * Math.PI, 0.18 + r() * 0.8], i * 2);
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(gp, 3));
      gg.setAttribute('color', new THREE.BufferAttribute(gc, 3));
      gg.setAttribute('aSize', new THREE.BufferAttribute(gs, 1));
      gg.setAttribute('aShape', new THREE.BufferAttribute(gsh, 2));
      this.galaxyMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexColors: true,
        uniforms: { uPixelRatio: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute float aSize;
          attribute vec2 aShape;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying vec2 vShape;
          void main() {
            vColor = color;
            vShape = aShape;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_Position.z = gl_Position.w * 0.999999;
            gl_PointSize = aSize * uPixelRatio;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying vec2 vShape;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float cs = cos(vShape.x), sn = sin(vShape.x);
            vec2 q = vec2(cs * p.x - sn * p.y, (sn * p.x + cs * p.y) / vShape.y);
            float r2 = dot(q, q);
            if (r2 > 1.0) discard;
            // bright nucleus inside a soft elliptical disc
            float g = exp(-r2 * 7.0) * 0.6 + exp(-r2 * 60.0) * 0.9;
            gl_FragColor = vec4(vColor * g * (1.0 - r2), 1.0);
          }
        `,
      });
      this.galaxies = new THREE.Points(gg, this.galaxyMat);
      this.galaxies.frustumCulled = false;
      this.galaxies.renderOrder = -895;
    }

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
    this.brightMat.uniforms.uPixelRatio.value = pixelRatio;
    this.galaxyMat.uniforms.uPixelRatio.value = pixelRatio;
    this.midMat.uniforms.uCam.value.copy(camPos);
    this.midMat.uniforms.uPixelRatio.value = pixelRatio;
  }

  dispose(): void {
    this.far.geometry.dispose();
    this.mid.geometry.dispose();
    this.farMat.dispose();
    this.midMat.dispose();
    this.bright.geometry.dispose();
    this.galaxies.geometry.dispose();
    this.brightMat.dispose();
    this.galaxyMat.dispose();
  }
}
