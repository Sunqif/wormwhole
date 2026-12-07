import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../utils/math';

/** Cheap deterministic 3D value noise for baking rock displacement on the CPU. */
function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const h = (i: number, j: number, k: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + seed * 19.19) * 43758.5453;
    return s - Math.floor(s);
  };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

/**
 * A rubble-pile asteroid: an elongated, lumpy body with real craters (bowl + raised rim) and
 * baked albedo variation in vertex colours (dark regolith, brighter ejecta on fresh rims).
 */
function makeRockGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const r = rng(seed * 7 + 1);
  // indexed, so the displaced surface gets smooth shared normals (no faceting)
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  const g = mergeVertices(ico);
  ico.dispose();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  // potato-shaped: elongated along x, flattened along y, by a varying amount per variant
  const stretch = new THREE.Vector3(1.1 + r() * 0.7, 0.62 + r() * 0.3, 0.8 + r() * 0.3);
  const craters: { c: THREE.Vector3; rad: number; depth: number }[] = [];
  const nc = 5 + Math.floor(r() * 6);
  for (let i = 0; i < nc; i++) {
    const c = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
    const rad = 0.12 + Math.pow(r(), 2.5) * 0.4;
    craters.push({ c, rad, depth: rad * (0.18 + r() * 0.12) });
  }
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.copy(v).normalize();
    let d = 0;
    let amp = 0.32;
    let f = 1.1;
    for (let o = 0; o < 5; o++) {
      d += (valueNoise3(n.x * f + 3.1, n.y * f, n.z * f, seed + o) - 0.5) * amp;
      amp *= 0.48;
      f *= 2.2;
    }
    let rim = 0;
    let floor = 0;
    for (const cr of craters) {
      const x = n.distanceTo(cr.c) / cr.rad;
      if (x < 1.5) {
        // bowl below the surface, raised rim around it
        const bowl = x < 1 ? -(0.5 + 0.5 * Math.cos(Math.PI * x)) * cr.depth : 0;
        const lip = Math.exp(-Math.pow((x - 1) * 3.2, 2)) * cr.depth * 0.3;
        d += bowl + lip;
        rim = Math.max(rim, Math.exp(-Math.pow((x - 1) * 5, 2)));
        floor = Math.max(floor, x < 1 ? 1 - x : 0);
      }
    }
    v.copy(n).multiplyScalar(1 + d).multiply(stretch);
    pos.setXYZ(i, v.x, v.y, v.z);
    // albedo: mottled dark regolith, darker crater floors, brighter fresh ejecta on rims
    const patch = valueNoise3(n.x * 2.3, n.y * 2.3, n.z * 2.3, seed + 31);
    const speck = valueNoise3(n.x * 11, n.y * 11, n.z * 11, seed + 37);
    const a = 0.78 + (patch - 0.5) * 0.5 + (speck - 0.5) * 0.18 - floor * 0.22 + rim * 0.22;
    const warm = (patch - 0.5) * 0.08;
    colors[i * 3] = a * (1 + warm);
    colors[i * 3 + 1] = a;
    colors[i * 3 + 2] = a * (1 - warm);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Fine regolith relief in the fragment shader: object-space fbm turned into a bump on the
 * surface normal (screen-space derivatives), plus matching darkening in the crevices, so even
 * a small rock is rough and pitted at any distance instead of smooth and plasticky.
 */
function rockMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.02, vertexColors: true, envMapIntensity: 0.35 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRockP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRockP;
        float rh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float rn(vec3 p) {
          vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(rh(i), rh(i + vec3(1,0,0)), f.x), mix(rh(i + vec3(0,1,0)), rh(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(rh(i + vec3(0,0,1)), rh(i + vec3(1,0,1)), f.x), mix(rh(i + vec3(0,1,1)), rh(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        float rockH(vec3 p) {
          float h = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { h += a * rn(p); p = p * 2.13 + 1.7; a *= 0.5; }
          return h;
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rH = rockH(vRockP * 7.0);
        {
          vec2 dH = vec2(dFdx(rH), dFdy(rH)) * 0.9;
          vec3 sx = dFdx(-vViewPosition);
          vec3 sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.6 + 0.6 * rockH(vRockP * 7.0);');
  };
  return m;
}

export interface AsteroidFieldOptions {
  count: number;
  seed: number;
  center: THREE.Vector3;
  /** Half extents of the field box. */
  extent: THREE.Vector3;
  /** Keep a clear corridor of this radius around this line (start->end). */
  corridor?: { from: THREE.Vector3; to: THREE.Vector3; radius: number };
  minScale: number;
  maxScale: number;
  tint: THREE.Color;
}

interface Rock {
  mesh: number;
  index: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  scale: number;
  drift: THREE.Vector3;
}

/** Instanced, tumbling rocky asteroids with baked displacement. */
export class AsteroidField {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly rocks: Rock[] = [];
  private readonly material: THREE.MeshStandardMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpS = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();

  constructor(opts: AsteroidFieldOptions) {
    const r = rng(opts.seed);
    this.material = rockMaterial();
    const variants = 5;
    const perVariant = Math.ceil(opts.count / variants);
    for (let k = 0; k < variants; k++) {
      const g = makeRockGeometry(opts.seed * 10 + k, 5);
      this.geos.push(g);
      const im = new THREE.InstancedMesh(g, this.material, perVariant);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      this.meshes.push(im);
      this.group.add(im);
    }
    const line = new THREE.Line3();
    const closest = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < perVariant * variants; i++) {
      const mesh = i % variants;
      const index = Math.floor(i / variants);
      const pos = new THREE.Vector3();
      for (let tries = 0; tries < 12; tries++) {
        pos.set(
          opts.center.x + (r() * 2 - 1) * opts.extent.x,
          opts.center.y + (r() * 2 - 1) * opts.extent.y,
          opts.center.z + (r() * 2 - 1) * opts.extent.z,
        );
        if (!opts.corridor) break;
        line.set(opts.corridor.from, opts.corridor.to);
        line.closestPointToPoint(pos, true, closest);
        if (closest.distanceTo(pos) > opts.corridor.radius) break;
      }
      // a few monoliths, a population of boulders, few small rocks (power-law sizes)
      const big = r() < 0.05;
      const scale = big ? opts.maxScale * (1.6 + r() * 2.6) : opts.minScale + Math.pow(r(), 2.2) * (opts.maxScale - opts.minScale);
      const rock: Rock = {
        mesh,
        index,
        pos,
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28)),
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: (r() - 0.5) * (big ? 0.05 : 0.5),
        scale,
        drift: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(big ? 0.5 : 3),
      };
      this.rocks.push(rock);
      // real asteroids are dark (albedo ~0.05-0.25): carbonaceous, stony and the odd metallic one
      const kind = r();
      const shade = kind < 0.6 ? 0.16 + r() * 0.08 : kind < 0.92 ? 0.26 + r() * 0.1 : 0.36 + r() * 0.08;
      col.copy(opts.tint).multiplyScalar(shade);
      if (kind >= 0.6 && kind < 0.92) col.multiply(this.tmpC.setRGB(1.06, 1.0, 0.92));
      this.meshes[mesh].setColorAt(index, col);
    }
    for (const m of this.meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.update(0);
  }

  update(dt: number): void {
    for (const rock of this.rocks) {
      this.tmpQ.setFromAxisAngle(rock.axis, rock.spin * dt);
      rock.quat.premultiply(this.tmpQ);
      rock.pos.addScaledVector(rock.drift, dt);
      this.tmpS.setScalar(rock.scale);
      this.tmpM.compose(rock.pos, rock.quat, this.tmpS);
      this.meshes[rock.mesh].setMatrixAt(rock.index, this.tmpM);
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  /** Nearest asteroid (approximate surface distance); writes its centre into `outPos`. */
  nearest(p: THREE.Vector3, outPos: THREE.Vector3): number {
    let best = Infinity;
    for (const rock of this.rocks) {
      const d = rock.pos.distanceTo(p) - rock.scale * 1.1;
      if (d < best) {
        best = d;
        outPos.copy(rock.pos);
      }
    }
    return best;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    this.material.dispose();
    for (const m of this.meshes) m.dispose();
  }
}
