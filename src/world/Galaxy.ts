import * as THREE from 'three';
import { rng } from '../utils/math';
import { NOISE_GLSL } from '../shaders/noise';

export interface GalaxyOptions {
  count: number;
  radius: number;
  arms: number;
  seed: number;
  coreColor: THREE.Color;
  armColor: THREE.Color;
  dustColor: THREE.Color;
}

/** A 3D particle spiral galaxy: bulge, logarithmic arms, HII knots. */
export class Galaxy {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly mat: THREE.ShaderMaterial;
  private readonly coreGeo = new THREE.PlaneGeometry(2, 2);
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly discGeo: THREE.PlaneGeometry;
  private readonly discMat: THREE.ShaderMaterial;

  constructor(opts: GalaxyOptions) {
    const r = rng(opts.seed);
    const n = opts.count;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const c = new THREE.Color();
    const R = opts.radius;
    for (let i = 0; i < n; i++) {
      const isBulge = r() < 0.22;
      let x: number, y: number, z: number;
      if (isBulge) {
        const rr = Math.pow(r(), 2.2) * R * 0.22;
        const th = r() * Math.PI * 2;
        const ph = Math.acos(r() * 2 - 1);
        x = rr * Math.sin(ph) * Math.cos(th);
        y = rr * Math.cos(ph) * 0.55;
        z = rr * Math.sin(ph) * Math.sin(th);
        c.copy(opts.coreColor).lerp(new THREE.Color(1, 0.95, 0.85), r() * 0.5);
        const b = 0.6 + r() * 0.8;
        c.multiplyScalar(b);
        size[i] = 1.5 + r() * 2.5;
      } else {
        const t = Math.pow(r(), 0.85);
        const rr = R * (0.08 + t * 0.92);
        const arm = Math.floor(r() * opts.arms);
        const twist = Math.log(rr / (R * 0.05)) * 2.15;
        const spread = (r() - 0.5 + (r() - 0.5)) * (0.55 - t * 0.25);
        const th = (arm / opts.arms) * Math.PI * 2 + twist + spread;
        const scatter = (r() - 0.5) * R * 0.06;
        x = Math.cos(th) * rr + scatter;
        z = Math.sin(th) * rr + (r() - 0.5) * R * 0.06;
        y = (r() - 0.5 + (r() - 0.5)) * R * 0.025 * (1.2 - t);
        const knot = r() < 0.05;
        if (knot) {
          c.setRGB(1.0, 0.45, 0.75).multiplyScalar(1.6);
          size[i] = 3 + r() * 4;
        } else if (r() < 0.3) {
          c.copy(opts.dustColor).multiplyScalar(0.5);
          size[i] = 2 + r() * 3;
        } else {
          c.copy(opts.armColor).lerp(opts.coreColor, (1 - t) * 0.6);
          c.multiplyScalar(0.5 + r() * 0.9);
          size[i] = 1.2 + r() * 2.2;
        }
      }
      pos.set([x, y, z], i * 3);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      uniforms: { uPixelRatio: { value: 1 }, uScale: { value: 1600 } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        uniform float uPixelRatio, uScale;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_Position.z = gl_Position.w * 0.999998;
          gl_PointSize = clamp(aSize * uScale / -mv.z, 0.8, 8.0) * uPixelRatio;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          gl_FragColor = vec4(vColor * exp(-d * 4.0) * 0.2, 1.0);
        }
      `,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);

    // Smooth integrated starlight of the disc: logarithmic arms, warm bulge, dust lanes on the
    // inner edge of each arm. The particles above only add resolved sparkle on top of it.
    this.discGeo = new THREE.PlaneGeometry(2 * R, 2 * R);
    this.discGeo.rotateX(Math.PI / 2);
    this.discMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uCore: { value: opts.coreColor },
        uArm: { value: opts.armColor },
        uArms: { value: opts.arms },
        uSeed: { value: opts.seed * 0.37 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position.z = gl_Position.w * 0.999998;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uCore, uArm;
        uniform float uArms, uSeed;
        varying vec2 vUv;
        ${NOISE_GLSL}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float rho = length(p);
          if (rho > 1.0) discard;
          float phi = atan(-p.y, p.x);
          float phase = phi - log(max(rho, 0.01) / 0.05) * 2.15;
          float n = fbm3(vec3(p * 7.0, uSeed));
          float arm = pow(0.5 + 0.5 * cos(uArms * phase + n * 0.8), 3.0);
          float disk = exp(-rho * 3.4);
          float bulge = exp(-rho * rho * 70.0);
          float armL = arm * (0.55 + 0.6 * n) * smoothstep(1.0, 0.25, rho) * smoothstep(0.04, 0.16, rho);
          // dark dust lane hugging the inner edge of each arm
          float lane = pow(0.5 + 0.5 * cos(uArms * phase + 0.9 + n * 0.6), 8.0) * smoothstep(0.08, 0.3, rho) * smoothstep(1.0, 0.45, rho);
          vec3 armCol = mix(uArm, uCore, exp(-rho * 4.5));
          vec3 col = uCore * bulge * 1.2 + armCol * (disk * 0.16 + armL * disk * 0.95);
          col *= 1.0 - lane * 0.65;
          gl_FragColor = vec4(col * 0.95 * smoothstep(1.0, 0.85, rho), 1.0);
        }
      `,
    });
    const disc = new THREE.Mesh(this.discGeo, this.discMat);
    disc.frustumCulled = false;
    disc.renderOrder = -1;
    this.points.add(disc);

    this.coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: R * 0.7 }, uColor: { value: opts.coreColor } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mv;
          gl_Position.z = gl_Position.w * 0.999998;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float g = exp(-r * 9.0) * 2.2 + exp(-r * 3.5) * 0.4;
          gl_FragColor = vec4(uColor * g * smoothstep(1.0, 0.6, r), 1.0);
        }
      `,
    });
    const core = new THREE.Mesh(this.coreGeo, this.coreMat);
    core.frustumCulled = false;
    this.group.add(core);
  }

  update(dt: number, pixelRatio: number): void {
    this.points.rotation.y += dt * 0.004;
    this.mat.uniforms.uPixelRatio.value = pixelRatio;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.coreGeo.dispose();
    this.coreMat.dispose();
    this.discGeo.dispose();
    this.discMat.dispose();
  }
}
