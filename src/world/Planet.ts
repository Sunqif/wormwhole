import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';

export type PlanetKind = 'gas' | 'rocky' | 'ocean' | 'ice';

export interface PlanetOptions {
  kind: PlanetKind;
  radius: number;
  position: THREE.Vector3;
  colorA: THREE.Color;
  colorB: THREE.Color;
  colorC: THREE.Color;
  atmosphere?: THREE.Color;
  atmosphereStrength?: number;
  rings?: { inner: number; outer: number; color: THREE.Color; tilt: THREE.Euler };
  seed: number;
  rotationSpeed?: number;
  tilt?: number;
  /** Night-side fill light (sky ambient). */
  fill?: THREE.Color;
  /** Map labels. */
  name?: string;
  nameZh?: string;
}

/** Weapon impact scars kept per planet. */
const IMPACTS = 16;

const KIND_INDEX: Record<PlanetKind, number> = { gas: 0, rocky: 1, ocean: 2, ice: 3 };

/** Procedurally shaded planet with an atmospheric rim and optional ring system. */
export class Planet {
  readonly group = new THREE.Group();
  private readonly surfaceMat: THREE.ShaderMaterial;
  private readonly atmoMat?: THREE.ShaderMaterial;
  private readonly ringMat?: THREE.ShaderMaterial;
  private readonly body: THREE.Mesh;
  private readonly rotationSpeed: number;
  readonly radius: number;
  readonly name: string;
  readonly nameZh: string;
  private impactNext = 0;
  private time = 0;
  private readonly tmpV = new THREE.Vector3();
  private readonly disposables: { dispose(): void }[] = [];

  constructor(opts: PlanetOptions, sunDir: THREE.Vector3, sunColor: THREE.Color) {
    this.rotationSpeed = opts.rotationSpeed ?? 0.004;
    this.radius = opts.radius;
    this.name = opts.name ?? 'PLANET';
    this.nameZh = opts.nameZh ?? '行星';
    this.group.position.copy(opts.position);

    this.surfaceMat = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDir },
        uSunColor: { value: sunColor },
        uA: { value: opts.colorA },
        uB: { value: opts.colorB },
        uC: { value: opts.colorC },
        uAtmo: { value: opts.atmosphere ?? new THREE.Color(0.4, 0.6, 1) },
        uKind: { value: KIND_INDEX[opts.kind] },
        uSeed: { value: opts.seed },
        uTime: { value: 0 },
        uFill: { value: opts.fill ?? new THREE.Color(0.02, 0.02, 0.025) },
        uImp: { value: Array.from({ length: IMPACTS }, () => new THREE.Vector4(0, 1, 0, -1)) },
        uImpS: { value: Array.from({ length: IMPACTS }, () => new THREE.Vector2(0.05, 0)) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vObj;
        varying vec3 vNormalW;
        varying vec3 vPosW;
        void main() {
          vObj = normalize(position);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir, uSunColor, uA, uB, uC, uAtmo, uFill;
        uniform float uKind, uSeed, uTime;
        uniform vec4 uImp[${IMPACTS}];
        uniform vec2 uImpS[${IMPACTS}];
        varying vec3 vObj;
        varying vec3 vNormalW;
        varying vec3 vPosW;
        ${NOISE_GLSL}
        void main() {
          vec3 p = vObj;
          vec3 albedo;
          float spec = 0.0;
          float emissive = 0.0;
          if (uKind < 0.5) {
            // gas giant: turbulent latitude bands
            float warp = fbm3(p * 3.0 + vec3(uSeed)) * 0.35;
            float lat = p.y + warp * 0.12;
            float bands = sin(lat * 18.0 + fbm3(p * 5.0 + uSeed) * 1.2) * 0.5 + 0.5;
            float fine = sin(lat * 85.0 + warp * 4.0) * 0.5 + 0.5;
            // zonal streaks: noise stretched along longitude
            float streak = fbm5(vec3(p.x * 3.0, lat * 60.0, p.z * 3.0) + uSeed);
            albedo = mix(uA, uB, smoothstep(0.15, 0.85, bands));
            albedo = mix(albedo, uC, fine * 0.18 + smoothstep(0.1, 0.6, streak) * 0.2);
            albedo *= 0.92 + 0.16 * streak;
            // storm
            vec3 stormC = normalize(vec3(0.6, -0.3, 0.74));
            float st = smoothstep(0.18, 0.0, distance(p, stormC));
            albedo = mix(albedo, uC * 1.2, st * 0.8);
          } else if (uKind < 1.5) {
            float h = fbm5(p * 2.5 + vec3(uSeed));
            float maria = smoothstep(0.05, 0.35, fbm3(p * 1.3 + vec3(uSeed * 0.3)));
            // crater rims: ring-shaped bright edges around dark floors at two scales
            float c1 = fbm3(p * 7.0 - vec3(uSeed));
            float c2 = fbm3(p * 19.0 + vec3(uSeed));
            float floor1 = smoothstep(0.42, 0.5, c1);
            float rim1 = smoothstep(0.3, 0.42, c1) * (1.0 - floor1);
            float rim2 = smoothstep(0.35, 0.45, c2) * (1.0 - smoothstep(0.45, 0.55, c2));
            albedo = mix(uB, uA, smoothstep(-0.3, 0.45, h));
            albedo = mix(albedo, uC, maria * 0.55);
            albedo = mix(albedo, uC * 0.9, floor1 * 0.5);
            albedo += uB * (rim1 * 0.25 + rim2 * 0.15);
          } else if (uKind < 2.5) {
            float h = fbm5(p * 2.2 + vec3(uSeed));
            float land = smoothstep(0.02, 0.08, h);
            albedo = mix(uA, mix(uB, uC, smoothstep(0.1, 0.45, h)), land);
            spec = (1.0 - land) * 0.9;
            float clouds = smoothstep(0.1, 0.55, fbm5(p * 3.0 + vec3(uTime * 0.01, 0.0, uSeed * 1.3)));
            albedo = mix(albedo, vec3(0.95), clouds * 0.75);
            spec *= 1.0 - clouds;
            // night side city lights
            emissive = land * (1.0 - clouds) * smoothstep(0.45, 0.6, fbm3(p * 30.0)) * 0.6;
          } else {
            float bands = sin(p.y * 9.0 + fbm3(p * 4.0 + uSeed) * 1.5) * 0.5 + 0.5;
            albedo = mix(uA, uB, bands);
            albedo = mix(albedo, uC, smoothstep(0.3, 0.7, fbm3(p * 5.0)) * 0.4);
          }
          // weapon impacts: a permanent blackened crater with rays of ejecta, a molten core that
          // cools over a minute or so, and a ring of fire spreading out across the surface
          vec3 burn = vec3(0.0);
          for (int i = 0; i < ${IMPACTS}; i++) {
            vec4 I = uImp[i];
            if (I.w < 0.0) continue;
            float age = max(uTime - I.w, 0.0);
            float sz = uImpS[i].x;
            float st = uImpS[i].y;
            float d = acos(clamp(dot(p, I.xyz), -1.0, 1.0)) / sz;
            if (d > 5.0) continue;
            float nz = fbm3(p * (14.0 / sz * 0.05) + I.xyz * 9.0);
            float crater = smoothstep(1.15, 0.2, d + (nz - 0.5) * 0.5);
            float ejecta = smoothstep(4.0, 1.0, d) * smoothstep(0.35, 0.75, fbm3(p * 60.0 + I.xyz * 3.0)) * 0.6;
            albedo *= 1.0 - min(st, 1.0) * (crater * 0.8 + ejecta * 0.45);
            float cool = exp(-age / (10.0 + 30.0 * st));
            float core = smoothstep(0.9, 0.0, d + (nz - 0.5) * 0.6) * cool;
            float front = min(age * 0.35, 3.2);
            float ring = exp(-pow((d - front) * 2.2, 2.0)) * exp(-age / (6.0 + 20.0 * st)) * smoothstep(0.3, 0.7, nz + 0.25);
            float flick = 0.75 + 0.25 * sin(uTime * 9.0 + nz * 20.0);
            burn += (vec3(2.4, 0.95, 0.25) * core * (0.6 + 0.6 * nz) + vec3(2.0, 0.55, 0.08) * ring * flick) * st;
          }
          vec3 n = normalize(vNormalW);
          vec3 v = normalize(cameraPosition - vPosW);
          float ndl = dot(n, uSunDir);
          float ndv = max(dot(n, v), 0.0);
          // Lambert with a soft but narrow terminator (atmospheric penumbra)
          float diff = max(ndl, 0.0) * smoothstep(-0.06, 0.12, ndl);
          // limb darkening: strong on gas giants, mild on solid bodies
          float limb = mix(1.0, pow(ndv, uKind < 0.5 ? 0.45 : 0.18), 0.85);
          vec3 h = normalize(uSunDir + v);
          float sp = pow(max(dot(n, h), 0.0), 80.0) * spec;
          float fres = pow(1.0 - ndv, 4.0);
          vec3 col = albedo * diff * limb * uSunColor * 1.25 + sp * uSunColor * 0.8;
          // atmosphere: thin lit rim and a warm scattering band along the terminator
          col += uAtmo * fres * smoothstep(-0.2, 0.5, ndl) * 0.55;
          col += uAtmo * vec3(1.0, 0.75, 0.55) * exp(-abs(ndl) * 14.0) * 0.06 * step(1.5, uKind);
          col += vec3(1.0, 0.7, 0.35) * emissive * smoothstep(0.1, -0.2, ndl);
          // night side: faint fill from the surrounding nebulae / galaxy, brighter toward the limb
          col += albedo * uFill * (0.6 + 0.8 * (1.0 - ndv)) * (1.0 - diff);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const geo = new THREE.SphereGeometry(opts.radius, 96, 64);
    this.disposables.push(geo, this.surfaceMat);
    this.body = new THREE.Mesh(geo, this.surfaceMat);
    this.body.rotation.z = opts.tilt ?? 0.2;
    this.group.add(this.body);

    if (opts.atmosphere) {
      this.atmoMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        uniforms: {
          uSunDir: { value: sunDir },
          uColor: { value: opts.atmosphere },
          uStrength: { value: opts.atmosphereStrength ?? 1 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vN;
          varying vec3 vP;
          void main() {
            vN = normalize(mat3(modelMatrix) * normal);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vP = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uSunDir, uColor;
          uniform float uStrength;
          varying vec3 vN;
          varying vec3 vP;
          void main() {
            vec3 v = normalize(cameraPosition - vP);
            // Back faces: -dot(n, v) grows from 0 at the outer silhouette to ~0.33 at the planet limb.
            float k = pow(smoothstep(0.0, 0.34, -dot(vN, v)), 1.6);
            float lit = smoothstep(-0.35, 0.45, dot(vN, uSunDir));
            float a = k * lit * uStrength;
            gl_FragColor = vec4(uColor * a * 1.6, 1.0);
          }
        `,
      });
      const ag = new THREE.SphereGeometry(opts.radius * 1.06, 64, 48);
      this.disposables.push(ag, this.atmoMat);
      this.group.add(new THREE.Mesh(ag, this.atmoMat));
    }

    if (opts.rings) {
      const { inner, outer, color, tilt } = opts.rings;
      const rg = new THREE.RingGeometry(inner, outer, 256, 4);
      this.ringMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: { value: color },
          uInner: { value: inner },
          uOuter: { value: outer },
          uSunDir: { value: sunDir },
          uSunColor: { value: sunColor },
          uPlanetR: { value: opts.radius },
          uCenter: { value: this.group.position },
        },
        vertexShader: /* glsl */ `
          varying vec3 vLocal;
          varying vec3 vWorld;
          varying vec3 vNormal;
          void main() {
            vLocal = position;
            vNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor, uSunDir, uSunColor, uCenter;
          uniform float uInner, uOuter, uPlanetR;
          varying vec3 vLocal;
          varying vec3 vWorld;
          varying vec3 vNormal;
          float h(float x) { return fract(sin(x * 91.7) * 43758.5); }
          void main() {
            float r = length(vLocal.xy);
            float t = (r - uInner) / (uOuter - uInner);
            float bands = 0.0;
            for (int i = 1; i < 6; i++) {
              float f = float(i) * 37.0;
              bands += sin(t * f + h(float(i)) * 6.28) * (0.5 / float(i));
            }
            float density = smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.92, t);
            density *= 0.55 + 0.45 * bands;
            density *= 1.0 - smoothstep(0.58, 0.6, t) * smoothstep(0.66, 0.64, t) * 0.9; // Cassini-like gap
            // planet shadow on rings
            vec3 toP = vWorld - uCenter;
            float along = dot(toP, -uSunDir);
            vec3 perp = toP + uSunDir * along;
            float shadow = along > 0.0 ? mix(0.03, 1.0, smoothstep(uPlanetR * 0.97, uPlanetR * 1.03, length(perp))) : 1.0;
            // the face away from the sun is only lit by light filtering through the ring
            vec3 v = normalize(cameraPosition - vWorld);
            float ls = dot(vNormal, uSunDir), lv = dot(vNormal, v);
            float face = ls * lv > 0.0 ? 1.0 : 0.25 + 0.25 * (1.0 - density);
            float elev = 0.35 + 0.65 * sqrt(abs(ls));
            float fine = 0.85 + 0.15 * sin(t * 900.0 + h(floor(t * 160.0)) * 6.28);
            vec3 col = uColor * uSunColor * shadow * face * elev * (0.55 + 0.5 * bands) * fine;
            gl_FragColor = vec4(col, density * 0.8);
          }
        `,
      });
      this.disposables.push(rg, this.ringMat);
      const ring = new THREE.Mesh(rg, this.ringMat);
      ring.rotation.copy(tilt);
      this.group.add(ring);
    }
  }

  update(dt: number, time: number): void {
    this.body.rotation.y += this.rotationSpeed * dt;
    this.surfaceMat.uniforms.uTime.value = time;
    this.time = time;
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  /** Distance along a ray (unit dir) to the surface, or -1. */
  intersect(o: THREE.Vector3, d: THREE.Vector3, maxT: number): number {
    const oc = this.tmpV.copy(o).sub(this.group.position);
    const b = oc.dot(d);
    const c = oc.lengthSq() - this.radius * this.radius;
    const h = b * b - c;
    if (h < 0) return -1;
    const t = -b - Math.sqrt(h);
    return t >= 0 && t <= maxT ? t : -1;
  }

  /**
   * Scar the surface where it was hit: `size` is the crater radius in world units, `strength`
   * 0..1.5 sets how dark and how long it burns. Scars turn with the planet.
   */
  impact(point: THREE.Vector3, size: number, strength: number): void {
    this.body.updateMatrixWorld();
    const local = this.body.worldToLocal(this.tmpV.copy(point)).normalize();
    const i = this.impactNext;
    this.impactNext = (i + 1) % IMPACTS;
    (this.surfaceMat.uniforms.uImp.value as THREE.Vector4[])[i].set(local.x, local.y, local.z, this.time);
    (this.surfaceMat.uniforms.uImpS.value as THREE.Vector2[])[i].set(Math.max(0.004, size / this.radius), strength);
  }

  clearImpacts(): void {
    for (const v of this.surfaceMat.uniforms.uImp.value as THREE.Vector4[]) v.w = -1;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
