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
export function makeRockGeometry(seed: number, detail: number): THREE.BufferGeometry {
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
 * Per instance, `aHot` (object-space hot spot direction, heat) makes the rock glow molten around
 * where it was hit, brightest in the cracks, and `aScorch` darkens it with soot.
 */
export function rockMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.02, vertexColors: true, envMapIntensity: 0.35 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockP;\nattribute vec4 aHot;\nattribute float aScorch;\nvarying vec4 vHot;\nvarying float vScorch;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRockP = position;\nvHot = aHot;\nvScorch = aScorch;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRockP;
        varying vec4 vHot;
        varying float vScorch;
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
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= 0.6 + 0.6 * rockH(vRockP * 7.0);
        diffuseColor.rgb *= 1.0 - min(vScorch, 1.0) * (0.55 + 0.3 * rockH(vRockP * 3.0 + 4.0));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vHot.w > 0.002) {
          float hl = length(vHot.xyz);
          float spread = 0.45 + 0.9 * min(vHot.w, 1.5);
          float focus = hl > 0.01 ? exp(-pow(distance(normalize(vRockP), vHot.xyz / hl) / spread, 2.0)) : 1.0;
          float hh = vHot.w * focus;
          // molten in the cracks first, then the whole face as it gets white hot
          float crack = 1.0 - smoothstep(0.36, 0.6, rH);
          crack *= crack;
          float glow = hh * (crack * 3.0 + smoothstep(0.9, 1.8, hh) * 0.45);
          vec3 lava = mix(vec3(0.75, 0.05, 0.0), vec3(1.9, 0.75, 0.2), clamp((hh * 0.7 - 0.1) * (0.4 + crack), 0.0, 1.0));
          totalEmissiveRadiance += lava * glow * 1.8;
        }`,
      );
  };
  m.customProgramCacheKey = () => 'rock-hot';
  return m;
}

/** Per-instance heat / soot attributes the rock material reads. */
export function addRockStateAttributes(g: THREE.BufferGeometry, count: number): { hot: THREE.InstancedBufferAttribute; scorch: THREE.InstancedBufferAttribute } {
  const hot = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const scorch = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  hot.setUsage(THREE.DynamicDrawUsage);
  scorch.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aHot', hot);
  g.setAttribute('aScorch', scorch);
  return { hot, scorch };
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

export interface Rock {
  id: number;
  mesh: number;
  index: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  scale: number;
  drift: THREE.Vector3;
  alive: boolean;
  hp: number;
  maxHp: number;
  /** molten glow 0..~2, decays */
  heat: number;
  /** object-space direction of the hot spot */
  hotDir: THREE.Vector3;
  /** soot 0..1, permanent */
  scorch: number;
  color: THREE.Color;
  /** part of the original field (restored on reset) */
  original: boolean;
}

export interface RockHit {
  rock: Rock;
  t: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/** What happened to a rock that was broken up, for the effects. */
export interface RockBreak {
  pos: THREE.Vector3;
  scale: number;
  color: THREE.Color;
  children: Rock[];
  velocity: THREE.Vector3;
}

interface RockSnapshot {
  rock: Rock;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  drift: THREE.Vector3;
  spin: number;
}

const VARIANTS = 5;
const hpFor = (scale: number) => 40 * Math.pow(scale, 1.5);

/** Instanced, tumbling rocky asteroids with baked displacement, that can be shot to pieces. */
export class AsteroidField {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  readonly rocks: Rock[] = [];
  private readonly material: THREE.MeshStandardMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  /** half extents of each variant's shape, for exact-ish ray hits */
  private readonly halfExt: THREE.Vector3[] = [];
  private readonly state: { hot: THREE.InstancedBufferAttribute; scorch: THREE.InstancedBufferAttribute }[] = [];
  private readonly free: number[][] = [];
  private readonly snapshot: RockSnapshot[] = [];
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpS = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQi = new THREE.Quaternion();
  private nextId = 0;
  private readonly baseCount: number[] = [];
  private stateDirty = true;

  constructor(opts: AsteroidFieldOptions) {
    const r = rng(opts.seed);
    this.material = rockMaterial();
    // lay the field out first, then size the instanced meshes to it
    const line = new THREE.Line3();
    const closest = new THREE.Vector3();
    type Spec = { pos: THREE.Vector3; scale: number; big: boolean; col: THREE.Color; mesh: number };
    const specs: Spec[] = [];
    const perMesh = new Array(VARIANTS * 2).fill(0);
    for (let i = 0; i < opts.count; i++) {
      const pos = new THREE.Vector3();
      // rocks gather in clumps (a few dense swarms inside the box), not an even scatter
      const clump = r() < 0.55;
      for (let tries = 0; tries < 12; tries++) {
        if (clump) {
          const c = Math.floor(r() * 7);
          const cr = rng(opts.seed * 31 + c);
          const cx = opts.center.x + (cr() * 2 - 1) * opts.extent.x * 0.8;
          const cy = opts.center.y + (cr() * 2 - 1) * opts.extent.y * 0.6;
          const cz = opts.center.z + (cr() * 2 - 1) * opts.extent.z * 0.8;
          const rad = 160 + cr() * 220;
          const u = Math.cbrt(r());
          const d = new THREE.Vector3(r() * 2 - 1, (r() * 2 - 1) * 0.6, r() * 2 - 1).normalize().multiplyScalar(rad * u);
          pos.set(cx, cy, cz).add(d);
        } else {
          pos.set(
            opts.center.x + (r() * 2 - 1) * opts.extent.x,
            opts.center.y + (r() * 2 - 1) * opts.extent.y,
            opts.center.z + (r() * 2 - 1) * opts.extent.z,
          );
        }
        if (!opts.corridor) break;
        line.set(opts.corridor.from, opts.corridor.to);
        line.closestPointToPoint(pos, true, closest);
        if (closest.distanceTo(pos) > opts.corridor.radius) break;
      }
      // a few monoliths, a population of boulders, many small rocks (power-law sizes)
      const big = r() < 0.04;
      const scale = big ? opts.maxScale * (1.6 + r() * 2.6) : opts.minScale + Math.pow(r(), 2.6) * (opts.maxScale - opts.minScale);
      // real asteroids are dark (albedo ~0.05-0.25): carbonaceous, stony, metallic, and the odd icy one
      const kind = r();
      let col: THREE.Color;
      if (kind < 0.55) col = opts.tint.clone().multiplyScalar(0.16 + r() * 0.08);
      else if (kind < 0.85) col = opts.tint.clone().multiplyScalar(0.26 + r() * 0.1).multiply(this.tmpC.setRGB(1.06, 1.0, 0.92));
      else if (kind < 0.94) col = new THREE.Color(0.42, 0.33, 0.27).multiplyScalar(0.8 + r() * 0.4);
      else col = new THREE.Color(0.62, 0.7, 0.78).multiplyScalar(0.8 + r() * 0.3);
      const mesh = this.meshFor(scale, Math.floor(r() * VARIANTS));
      perMesh[mesh]++;
      specs.push({ pos, scale, big, col, mesh });
    }
    for (let k = 0; k < VARIANTS * 2; k++) {
      // big rocks get the fine mesh, small ones a lighter one (they are never seen up close for long)
      const fine = k < VARIANTS;
      const g = makeRockGeometry(opts.seed * 10 + (k % VARIANTS) + (fine ? 0 : 50), fine ? 4 : 3);
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      this.halfExt.push(new THREE.Vector3().subVectors(bb.max, bb.min).multiplyScalar(0.5 * 0.93));
      // spare instances for the pieces broken-up rocks split into
      const base = perMesh[k];
      const cap = base + Math.ceil(base * 0.9) + 30;
      this.state.push(addRockStateAttributes(g, cap));
      this.geos.push(g);
      const im = new THREE.InstancedMesh(g, this.material, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      // only draw the slots in use (spares are taken from the bottom up)
      im.count = base;
      this.baseCount.push(base);
      this.meshes.push(im);
      this.group.add(im);
      const fl: number[] = [];
      for (let j = cap - 1; j >= base; j--) fl.push(j);
      this.free.push(fl);
      this.tmpM.makeScale(0, 0, 0);
      for (let j = base; j < cap; j++) im.setMatrixAt(j, this.tmpM);
    }
    const next = new Array(VARIANTS * 2).fill(0);
    for (const sp of specs) {
      const rock = this.makeRock(sp.mesh, next[sp.mesh]++, sp.pos, sp.scale, sp.col, true);
      rock.quat.setFromEuler(new THREE.Euler(r() * 6.28, r() * 6.28, r() * 6.28));
      rock.axis.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      rock.spin = (r() - 0.5) * (sp.big ? 0.05 : 0.5);
      rock.drift.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(sp.big ? 0.5 : 3);
      this.snapshot.push({ rock, pos: sp.pos.clone(), quat: rock.quat.clone(), drift: rock.drift.clone(), spin: rock.spin });
    }
    for (const m of this.meshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.update(0);
  }

  /** Fine meshes for rocks big enough to fill the screen, light ones for the rest. */
  private meshFor(scale: number, variant: number): number {
    return (scale >= 3.5 ? 0 : VARIANTS) + (variant % VARIANTS);
  }

  private makeRock(mesh: number, index: number, pos: THREE.Vector3, scale: number, color: THREE.Color, original: boolean): Rock {
    const hp = hpFor(scale);
    const rock: Rock = {
      id: this.nextId++,
      mesh,
      index,
      pos,
      quat: new THREE.Quaternion(),
      axis: new THREE.Vector3(0, 1, 0),
      spin: 0,
      scale,
      drift: new THREE.Vector3(),
      alive: true,
      hp,
      maxHp: hp,
      heat: 0,
      hotDir: new THREE.Vector3(),
      scorch: 0,
      color,
      original,
    };
    this.rocks.push(rock);
    this.meshes[mesh].setColorAt(index, color);
    return rock;
  }

  update(dt: number): void {
    const decay = Math.exp(-dt / 3.5);
    for (const rock of this.rocks) {
      if (!rock.alive) continue;
      this.tmpQ.setFromAxisAngle(rock.axis, rock.spin * dt);
      rock.quat.premultiply(this.tmpQ);
      rock.pos.addScaledVector(rock.drift, dt);
      this.tmpS.setScalar(rock.scale);
      this.tmpM.compose(rock.pos, rock.quat, this.tmpS);
      this.meshes[rock.mesh].setMatrixAt(rock.index, this.tmpM);
      if (rock.heat > 0.002) {
        rock.heat *= decay;
        if (rock.heat <= 0.002) rock.heat = 0;
        this.writeState(rock);
      }
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
    if (this.stateDirty) {
      for (const s of this.state) {
        s.hot.needsUpdate = true;
        s.scorch.needsUpdate = true;
      }
      this.stateDirty = false;
    }
  }

  private writeState(rock: Rock): void {
    const s = this.state[rock.mesh];
    s.hot.setXYZW(rock.index, rock.hotDir.x, rock.hotDir.y, rock.hotDir.z, rock.heat);
    s.scorch.setX(rock.index, rock.scorch);
    this.stateDirty = true;
  }

  /** Nearest asteroid (approximate surface distance); writes its centre into `outPos`. */
  nearest(p: THREE.Vector3, outPos: THREE.Vector3): number {
    let best = Infinity;
    for (const rock of this.rocks) {
      if (!rock.alive) continue;
      const d = rock.pos.distanceTo(p) - rock.scale * 1.1;
      if (d < best) {
        best = d;
        outPos.copy(rock.pos);
      }
    }
    return best;
  }

  /**
   * First rock hit by a ray (origin, unit dir) within maxT. Rocks are tested as their own
   * ellipsoid (the variant's extents, in the rock's tumbling frame), so hits land on the surface.
   * `pad` widens every rock (aim assist).
   */
  raycast(o: THREE.Vector3, d: THREE.Vector3, maxT: number, out: RockHit | null, pad = 0, skip?: Set<Rock>): RockHit | null {
    let best: Rock | null = null;
    let bestT = maxT;
    const lo = this.tmpV;
    const ld = this.tmpV2;
    for (const rock of this.rocks) {
      if (!rock.alive || (skip && skip.has(rock))) continue;
      const he = this.halfExt[rock.mesh];
      const br = Math.max(he.x, he.y, he.z) * rock.scale + pad;
      // bounding sphere first
      const ox = rock.pos.x - o.x, oy = rock.pos.y - o.y, oz = rock.pos.z - o.z;
      const tc = ox * d.x + oy * d.y + oz * d.z;
      if (tc < -br || tc - br > bestT) continue;
      const d2 = ox * ox + oy * oy + oz * oz - tc * tc;
      if (d2 > br * br) continue;
      // ellipsoid in the rock's frame
      this.tmpQi.copy(rock.quat).invert();
      lo.copy(o).sub(rock.pos).applyQuaternion(this.tmpQi);
      ld.copy(d).applyQuaternion(this.tmpQi);
      const sx = he.x * rock.scale + pad, sy = he.y * rock.scale + pad, sz = he.z * rock.scale + pad;
      const ax = lo.x / sx, ay = lo.y / sy, az = lo.z / sz;
      const bx = ld.x / sx, by = ld.y / sy, bz = ld.z / sz;
      const A = bx * bx + by * by + bz * bz;
      const B = ax * bx + ay * by + az * bz;
      const C = ax * ax + ay * ay + az * az - 1;
      const h = B * B - A * C;
      if (h < 0) continue;
      let t = (-B - Math.sqrt(h)) / A;
      if (t < 0) t = C < 0 ? 0 : (-B + Math.sqrt(h)) / A;
      if (t < 0 || t > bestT) continue;
      bestT = t;
      best = rock;
    }
    if (!best) return null;
    const res = out ?? { rock: best, t: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
    res.rock = best;
    res.t = bestT;
    res.point.copy(o).addScaledVector(d, bestT);
    // ellipsoid normal at the hit, back in world space
    const he = this.halfExt[best.mesh];
    this.tmpQi.copy(best.quat).invert();
    lo.copy(res.point).sub(best.pos).applyQuaternion(this.tmpQi);
    const sx = he.x * best.scale + pad, sy = he.y * best.scale + pad, sz = he.z * best.scale + pad;
    res.normal.set(lo.x / (sx * sx), lo.y / (sy * sy), lo.z / (sz * sz)).normalize().applyQuaternion(best.quat);
    return res;
  }

  /** Rocks whose surface is within `radius` of `p`. */
  within(p: THREE.Vector3, radius: number, out: Rock[]): Rock[] {
    out.length = 0;
    for (const rock of this.rocks) {
      if (!rock.alive) continue;
      if (rock.pos.distanceTo(p) - rock.scale < radius) out.push(rock);
    }
    return out;
  }

  /**
   * Deal damage at a point: heats the rock there, blackens it, knocks it about.
   * Returns the break-up if this finished it off.
   */
  damage(rock: Rock, amount: number, point: THREE.Vector3, push: THREE.Vector3, heat: number): RockBreak | null {
    if (!rock.alive) return null;
    rock.hp -= amount;
    // hot spot in the rock's own frame
    this.tmpQi.copy(rock.quat).invert();
    const local = this.tmpV.copy(point).sub(rock.pos).applyQuaternion(this.tmpQi);
    if (local.lengthSq() > 1e-6) {
      local.normalize();
      if (rock.heat < 0.05) rock.hotDir.copy(local);
      else rock.hotDir.lerp(local, 0.35).normalize();
    }
    rock.heat = Math.min(2, rock.heat + heat);
    rock.scorch = Math.min(1, rock.scorch + heat * 0.08 + amount / rock.maxHp * 0.3);
    // momentum: heavier rocks barely move
    const mass = rock.scale * rock.scale * rock.scale;
    rock.drift.addScaledVector(push, 1 / Math.max(1, mass * 0.02));
    const kick = push.length() / Math.max(1, mass * 0.05);
    if (kick > 0.01) {
      this.tmpV.crossVectors(push, this.tmpV2.copy(point).sub(rock.pos)).normalize();
      if (this.tmpV.lengthSq() > 0.5) {
        rock.axis.multiplyScalar(Math.abs(rock.spin)).addScaledVector(this.tmpV, Math.min(kick, 3)).normalize();
        rock.spin = Math.min(4, Math.abs(rock.spin) + Math.min(kick, 3));
      }
    }
    this.writeState(rock);
    if (rock.hp > 0) return null;
    return this.breakUp(rock, push);
  }

  /** Destroy a rock; big ones split into tumbling pieces that keep the molten glow. */
  breakUp(rock: Rock, push: THREE.Vector3, split = true): RockBreak {
    rock.alive = false;
    this.tmpM.makeScale(0, 0, 0);
    this.meshes[rock.mesh].setMatrixAt(rock.index, this.tmpM);
    this.state[rock.mesh].hot.setW(rock.index, 0);
    this.stateDirty = true;
    if (!rock.original) this.free[rock.mesh].push(rock.index);
    const res: RockBreak = { pos: rock.pos.clone(), scale: rock.scale, color: rock.color.clone(), children: [], velocity: rock.drift.clone() };
    if (split && rock.scale > 3.2) {
      const n = rock.scale > 12 ? 4 : rock.scale > 6 ? 3 : 2;
      const pushDir = this.tmpV2.copy(push);
      const pl = pushDir.length();
      if (pl > 1e-4) pushDir.multiplyScalar(1 / pl);
      for (let i = 0; i < n; i++) {
        const sc = rock.scale * (0.36 + Math.random() * 0.2);
        const mesh = this.meshFor(sc, rock.mesh + i + 1);
        const slot = this.free[mesh].pop();
        if (slot === undefined) continue;
        this.meshes[mesh].count = Math.max(this.meshes[mesh].count, slot + 1);
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        const child = this.makeRock(mesh, slot, rock.pos.clone().addScaledVector(dir, rock.scale * 0.45), sc, rock.color, false);
        child.quat.setFromEuler(new THREE.Euler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3));
        child.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        child.spin = 0.6 + Math.random() * 1.8;
        child.drift.copy(rock.drift).addScaledVector(dir, 6 + Math.random() * 14 + rock.scale * 0.8).addScaledVector(pushDir, Math.min(pl * 0.02, 25));
        child.heat = Math.min(1.6, rock.heat + 0.7);
        child.hotDir.copy(dir).multiplyScalar(-1);
        child.scorch = Math.min(1, rock.scorch + 0.3);
        this.meshes[mesh].instanceColor!.needsUpdate = true;
        this.writeState(child);
        res.children.push(child);
      }
    }
    // forget dead split pieces so the list doesn't grow without bound
    if (!rock.original) {
      const i = this.rocks.indexOf(rock);
      if (i >= 0) this.rocks.splice(i, 1);
    }
    return res;
  }

  /** Put the original field back as it was. */
  restore(): void {
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i];
      if (!r.original) {
        if (r.alive) {
          this.tmpM.makeScale(0, 0, 0);
          this.meshes[r.mesh].setMatrixAt(r.index, this.tmpM);
          this.state[r.mesh].hot.setW(r.index, 0);
          this.free[r.mesh].push(r.index);
        }
        this.rocks.splice(i, 1);
      }
    }
    for (const s of this.snapshot) {
      const r = s.rock;
      r.alive = true;
      r.pos.copy(s.pos);
      r.quat.copy(s.quat);
      r.drift.copy(s.drift);
      r.spin = s.spin;
      r.hp = r.maxHp;
      r.heat = 0;
      r.scorch = 0;
      this.writeState(r);
    }
    for (let k = 0; k < this.meshes.length; k++) {
      this.meshes[k].count = this.baseCount[k];
      this.free[k].sort((a, b) => b - a);
    }
    this.update(0);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    this.material.dispose();
    for (const m of this.meshes) m.dispose();
  }
}
