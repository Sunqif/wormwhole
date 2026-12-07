import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A mount point for a future weapon or module: an empty anchor in ship (or wing) space. */
export interface Hardpoint {
  name: string;
  /** Kind of mount, so later systems can decide what fits. */
  kind: 'gun' | 'pylon' | 'turret';
  anchor: THREE.Object3D;
}

/** Moving parts that reshape the ship between drive tiers. */
export interface ShipMorphRig {
  wings: { pivot: THREE.Object3D; side: 1 | -1 }[];
  canards: { pivot: THREE.Object3D; side: 1 | -1 }[];
  fins: { pivot: THREE.Object3D; side: 1 | -1 }[];
  /** Nozzle petals: hinge groups (rotation.x < 0 opens them). */
  petals: THREE.Object3D[];
  /** Slats along the spine that open in super boost. */
  vents: { pivot: THREE.Object3D; side: 1 | -1 }[];
}

export interface ShipModelParts {
  root: THREE.Group;
  /** Animated turbine-disc shader materials at the engine exits. */
  turbines: THREE.ShaderMaterial[];
  /** Local positions of engine nozzle exits (ship space, pointing +Z). */
  nozzles: { position: THREE.Vector3; radius: number; main: boolean }[];
  navLights: { mesh: THREE.Mesh; phase: number; period: number; strobe: boolean }[];
  stripMaterial: THREE.MeshBasicMaterial;
  nozzleGlowMaterial: THREE.MeshBasicMaterial;
  morph: ShipMorphRig;
  hardpoints: Hardpoint[];
  disposables: { dispose(): void }[];
}

/**
 * Lathe a profile given as [radius, z] (z toward the tail, nose at negative z) into a body of
 * revolution along the Z axis, optionally squashed into an elliptical cross-section.
 */
function lathe(profile: [number, number][], segments: number, sx = 1, sy = 1): THREE.BufferGeometry {
  // LatheGeometry revolves around +Y; after rotateX(-PI/2) its +Y becomes -Z.
  const pts = profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), -z));
  // ordered bottom-to-top (increasing y) for outward-facing normals
  if (pts[0].y > pts[pts.length - 1].y) pts.reverse();
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateX(-Math.PI / 2);
  g.scale(sx, sy, 1);
  g.computeVertexNormals();
  return g;
}

/** Extrude a planform outline [x, z] into a thin plate (thickness along Y, centred on y = 0). */
function plate(points: [number, number][], thickness: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  // shape in XY (+Y = -z), extruded along +Z: lay it flat so the extrusion runs along +Y
  g.rotateX(-Math.PI / 2);
  g.translate(0, -thickness / 2, 0);
  return g;
}

/** Catmull–Rom through evenly spaced samples, t in 0..1. */
function cr(v: number[], t: number): number {
  const n = v.length - 1;
  const x = Math.min(n - 1e-6, Math.max(0, t * n));
  const i = Math.floor(x);
  const f = x - i;
  const p0 = v[Math.max(0, i - 1)], p1 = v[i], p2 = v[i + 1], p3 = v[Math.min(n, i + 2)];
  return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
}

/** Flat-shaded copy of a geometry: every face gets its own normal (machined, faceted look). */
function facet(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const f = g.toNonIndexed();
  g.dispose();
  f.computeVertexNormals();
  return f;
}

/** One keyframe of a loft: station z, half-width, height above and depth below the centreline. */
interface LoftKey {
  z: number;
  w: number;
  t: number;
  b: number;
}

/** A half cross-section from top centre to bottom centre (x >= 0); crease[i] marks a hard edge. */
interface Section {
  p: [number, number][];
  crease: boolean[];
}

/**
 * Lofts a body through keyframed cross-sections (smoothly interpolated along the length), mirrored
 * left/right. Each run of the section between two creases is built as its own surface, so the
 * creases come out razor sharp while the surfaces between them (and the whole body lengthwise)
 * stay perfectly smooth: hard where it should be hard, curved where it should be curved.
 */
function facetLoft(keys: LoftKey[], section: (w: number, t: number, b: number) => Section, rings: number, capTail: boolean): THREE.BufferGeometry {
  const Z = keys.map((k) => k.z);
  const W = keys.map((k) => k.w);
  const T = keys.map((k) => k.t);
  const B = keys.map((k) => k.b);
  const loops: THREE.Vector3[][] = [];
  let creases: boolean[] = [];
  for (let i = 0; i <= rings; i++) {
    const u = i / rings;
    const z = cr(Z, u);
    const s = section(Math.max(1e-3, cr(W, u)), Math.max(1e-3, cr(T, u)), Math.max(1e-3, cr(B, u)));
    const n = s.p.length;
    const loop: THREE.Vector3[] = [];
    const c: boolean[] = [];
    // right side top -> bottom, then left side bottom -> top (centreline points not repeated)
    for (let j = 0; j < n; j++) {
      loop.push(new THREE.Vector3(s.p[j][0], s.p[j][1], z));
      c.push(s.crease[j]);
    }
    for (let j = n - 2; j >= 1; j--) {
      loop.push(new THREE.Vector3(-s.p[j][0], s.p[j][1], z));
      c.push(s.crease[j]);
    }
    loops.push(loop);
    creases = c;
  }
  const L = creases.length;
  const starts: number[] = [];
  for (let j = 0; j < L; j++) if (creases[j]) starts.push(j);
  const runs: number[][] = [];
  if (starts.length === 0) {
    runs.push([...Array(L + 1).keys()].map((j) => j % L));
  } else {
    for (let k = 0; k < starts.length; k++) {
      const a = starts[k];
      const b = starts[(k + 1) % starts.length];
      const run = [a];
      let j = a;
      do {
        j = (j + 1) % L;
        run.push(j);
      } while (j !== b);
      runs.push(run);
    }
  }
  const parts: THREE.BufferGeometry[] = [];
  for (const run of runs) {
    const pos: number[] = [];
    const idx: number[] = [];
    const m = run.length;
    for (let i = 0; i <= rings; i++) for (const j of run) pos.push(loops[i][j].x, loops[i][j].y, loops[i][j].z);
    for (let i = 0; i < rings; i++) {
      for (let k = 0; k < m - 1; k++) {
        const a = i * m + k, b = a + 1, c = a + m, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  if (capTail) {
    const last = loops[rings];
    const cx = new THREE.Vector3();
    for (const p of last) cx.add(p);
    cx.divideScalar(last.length);
    const pos: number[] = [cx.x, cx.y, cx.z];
    for (const p of last) pos.push(p.x, p.y, p.z);
    const idx: number[] = [];
    for (let j = 0; j < L; j++) idx.push(0, 1 + ((j + 1) % L), 1 + j);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Sweeps a tapering superellipse cross-section along a smooth 3D curve: blades, ribs, rims.
 * size(u) gives [half-width along the side axis, half-height along the up axis]; exp < 2 makes
 * knife-edged lens sections, exp > 2 boxy ones.
 */
function sweep(pts: THREE.Vector3[], size: (u: number) => [number, number], up: THREE.Vector3, segs: number, radial: number, exp = 2, closed = false, hard = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  const rings = closed ? segs : segs + 1;
  const pos: number[] = [];
  const S = new THREE.Vector3();
  const U = new THREE.Vector3();
  const centers: THREE.Vector3[] = [];
  for (let i = 0; i < rings; i++) {
    const u = i / segs;
    const P = curve.getPointAt(u);
    const T = curve.getTangentAt(u);
    S.crossVectors(T, up);
    if (S.lengthSq() < 1e-8) S.set(1, 0, 0);
    S.normalize();
    U.crossVectors(S, T).normalize();
    const [w, h] = size(u);
    centers.push(P);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / exp) * Math.max(1e-4, w);
      const y = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / exp) * Math.max(1e-4, h);
      pos.push(P.x + S.x * x + U.x * y, P.y + S.y * x + U.y * y, P.z + S.z * x + U.z * y);
    }
  }
  // outward winding?
  const v = (k: number) => new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
  const mid = Math.floor(segs / 2);
  const A = v(mid * radial), B = v(mid * radial + 1), C = v(((mid + 1) % rings) * radial);
  const flip = B.clone().sub(A).cross(C.clone().sub(A)).dot(A.clone().sub(centers[mid])) < 0;
  const out: number[] = [];
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => {
    if (flip) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  };
  if (!hard) {
    out.push(...pos);
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % rings;
      for (let j = 0; j < radial; j++) {
        const j2 = (j + 1) % radial;
        quad(i * radial + j, i * radial + j2, i2 * radial + j, i2 * radial + j2);
      }
    }
  } else {
    // every face of the section gets its own vertices: razor edges along the length
    for (let j = 0; j < radial; j++) {
      const j2 = (j + 1) % radial;
      const base = out.length / 3;
      for (let i = 0; i < rings; i++) {
        const a = (i * radial + j) * 3;
        const b = (i * radial + j2) * 3;
        out.push(pos[a], pos[a + 1], pos[a + 2], pos[b], pos[b + 1], pos[b + 2]);
      }
      for (let i = 0; i < segs; i++) {
        const i2 = (i + 1) % rings;
        quad(base + i * 2, base + i * 2 + 1, base + i2 * 2, base + i2 * 2 + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Adds fine procedural surface detail to a hull material: 'etch' gives the white armour a subtle
 * hammered, micro-machined finish; 'weave' gives the dark structure a woven composite look with
 * faint blue light caught in its grooves. Fades out with distance so it never shimmers.
 */
function addDetail(mat: THREE.MeshPhysicalMaterial, kind: 'etch' | 'weave', amp: number): void {
  mat.customProgramCacheKey = () => `ship-detail-${kind}`;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDetP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDetP = position;');
    const fn =
      kind === 'etch'
        ? `float detailH(vec3 p) { return dn(p * 6.0) * 0.6 + dn(p * 17.0) * 0.4; }`
        : `float detailH(vec3 p) {
             float g = abs(sin(p.z * 72.0));
             return mix(g, dn(p * 8.0), 0.2);
           }`;
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vDetP;
        float dh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float dn(vec3 p) {
          vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(dh(i), dh(i + vec3(1,0,0)), f.x), mix(dh(i + vec3(0,1,0)), dh(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(dh(i + vec3(0,0,1)), dh(i + vec3(1,0,1)), f.x), mix(dh(i + vec3(0,1,1)), dh(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        ${fn}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float dFade = 1.0 - smoothstep(14.0, 48.0, length(vViewPosition));
        float dH = detailH(vDetP);
        diffuseColor.rgb *= mix(1.0, ${kind === 'etch' ? '0.97 + 0.06 * dH' : '0.72 + 0.4 * dH'}, dFade);`,
      )
      .replace(
        amp > 0 ? '#include <normal_fragment_maps>' : '#include <__none__>',
        `#include <normal_fragment_maps>
        {
          vec2 dHd = vec2(dFdx(dH), dFdy(dH)) * ${amp.toFixed(3)} * dFade;
          vec3 sx = dFdx(-vViewPosition);
          vec3 sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dHd.x * r1 + dHd.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`,
      );
    if (kind === 'weave') {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.01, 0.035, 0.08) * pow(1.0 - dH, 8.0) * dFade;`,
      );
    }
  };
}

/** Fuselage section: smooth crowned deck, hard shoulder, flat flank to a knife chine, bevelled belly. */
function hullSection(w: number, t: number, b: number): Section {
  const p: [number, number][] = [];
  const crease: boolean[] = [];
  for (let k = 0; k <= 5; k++) {
    const a = k / 5;
    p.push([0.58 * w * a, t * (1 - 0.26 * a * a)]);
    crease.push(k === 5);
  }
  p.push([0.8 * w, 0.4 * t], [w, 0.02 * t], [0.8 * w, -0.62 * b], [0.42 * w, -0.94 * b], [0, -b]);
  crease.push(false, true, true, false, false);
  return { p, crease };
}

/** Nacelle section: a crisply machined 12-sided armour can, slightly flattened. */
function podSection(w: number, t: number, b: number): Section {
  const p: [number, number][] = [];
  const crease: boolean[] = [];
  for (let k = 0; k <= 6; k++) {
    const a = Math.PI / 2 - (k / 6) * Math.PI;
    p.push([Math.cos(a) * w, Math.sin(a) * (a > 0 ? t : b)]);
    crease.push(true);
  }
  return { p, crease };
}

/** Raised dorsal spine: flat top, chamfered sides. */
function spineSection(w: number, t: number, b: number): Section {
  return {
    p: [[0, t], [0.7 * w, t], [w, 0.35 * t], [w, -b], [0, -b]],
    crease: [false, true, true, true, false],
  };
}

/**
 * Builds the procedural spacecraft: a knife-nosed lifting body with hard chines and a smooth
 * crowned deck, a flush teardrop canopy, two faceted engine nacelles plus a central main engine
 * (aerospike plugs, cooling ribs, articulated petals), layered armour wings with glowing edges,
 * wingtip weapon pods, canted fins on the nacelles and reserved weapon hardpoints.
 * Length ≈ 16 units; nose toward -Z.
 */
export function buildShipModel(): ShipModelParts {
  const disposables: { dispose(): void }[] = [];
  const root = new THREE.Group();
  root.name = 'ShipModel';

  // polished champagne titanium with a faint thin-film sheen
  const hull = new THREE.MeshPhysicalMaterial({
    color: 0xd2ccc3,
    metalness: 0.88,
    roughness: 0.32,
    clearcoat: 0.35,
    clearcoatRoughness: 0.22,
    iridescence: 0.3,
    iridescenceIOR: 1.35,
    iridescenceThicknessMinimum: 120,
    iridescenceThicknessMaximum: 420,
    envMapIntensity: 1.5,
  });
  const dark = new THREE.MeshPhysicalMaterial({
    color: 0x1d2128,
    metalness: 0.85,
    roughness: 0.4,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.1,
  });
  const graphite = new THREE.MeshPhysicalMaterial({
    color: 0x343b47,
    metalness: 0.75,
    roughness: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
  });
  const nozzleMetal = new THREE.MeshPhysicalMaterial({
    color: 0x7a6d62,
    metalness: 1,
    roughness: 0.3,
    envMapIntensity: 1.4,
    side: THREE.DoubleSide,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x080c12,
    metalness: 0.3,
    roughness: 0.03,
    clearcoat: 1,
    clearcoatRoughness: 0.01,
    emissive: new THREE.Color(0x0b3d6e),
    emissiveIntensity: 0.75,
    envMapIntensity: 2.4,
    iridescence: 0.8,
    iridescenceIOR: 1.5,
    iridescenceThicknessMinimum: 200,
    iridescenceThicknessMaximum: 600,
  });
  const intakeDark = new THREE.MeshBasicMaterial({ color: 0x030405 });
  const stripMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 1.6) });
  const nozzleGlowMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 3.5, 6.0), side: THREE.DoubleSide });
  const gold = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.55, 0.5) });
  const windowLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.0, 0.85) });
  disposables.push(hull, dark, graphite, nozzleMetal, glass, intakeDark, stripMaterial, nozzleGlowMaterial, gold, windowLight);
  addDetail(hull, 'etch', 0);
  addDetail(graphite, 'weave', 0.012);
  addDetail(dark, 'weave', 0.012);

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = root, pos?: [number, number, number]): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    parent.add(m);
    disposables.push(geo);
    return m;
  };
  const pivot = (parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const hardpoints: Hardpoint[] = [];
  const hardpoint = (name: string, kind: Hardpoint['kind'], parent: THREE.Object3D, x: number, y: number, z: number) => {
    const a = new THREE.Object3D();
    a.name = `hardpoint:${name}`;
    a.position.set(x, y, z);
    parent.add(a);
    hardpoints.push({ name, kind, anchor: a });
  };
  /** A glowing bar between two points (energy edge / conduit). */
  const bar = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const m = mesh(new THREE.BoxGeometry(r, r, a.distanceTo(b)), stripMaterial, parent);
    m.position.copy(a).lerp(b, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
    return m;
  };
  /** A glowing line along a curve. */
  const up = new THREE.Vector3(0, 1, 0);
  /** A swept blade or rib. */
  /** A swept blade with a faceted hexagonal section: crisp ridge and bevel highlights. */
  const blade = (parent: THREE.Object3D, pts: THREE.Vector3[], size: (u: number) => [number, number], mat: THREE.Material, axis = up, _exp = 1, segs = 64) =>
    mesh(sweep(pts, size, axis, segs, 6, 1, false, true), mat, parent);
  /** A long armour plate pointed at both ends, laid along a surface (axis = the surface normal). */
  const dagger = (parent: THREE.Object3D, pts: THREE.Vector3[], W: number, H: number, axis: THREE.Vector3, mat: THREE.Material = hull, a = 0.22, b = 0.3) =>
    mesh(
      sweep(pts, (u) => {
        const k = Math.min(1, u / a, (1 - u) / b);
        return [W * Math.max(0.02, k), H * Math.max(0.15, k)];
      }, axis, 56, 6, 1, false, true),
      mat,
      parent,
    );
  // instanced micro detail: lit windows and ribbing, collected then built once
  const windowMats: THREE.Matrix4[] = [];
  const ribMats: THREE.Matrix4[] = [];
  let rngState = 7;
  const rnd = () => ((rngState = (rngState * 16807) % 2147483647) / 2147483647);
  /** A row of small lit windows along a path, in irregular groups like a real hull. */
  const windowRow = (at: (z: number) => [THREE.Vector3, THREE.Vector3], z0: number, z1: number, step = 0.11) => {
    let z = z0;
    while (z < z1) {
      const run = 3 + Math.floor(rnd() * 6);
      for (let k = 0; k < run && z < z1; k++, z += step) {
        const [p, n] = at(z);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
        windowMats.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
      }
      z += step * (1 + Math.floor(rnd() * 3));
    }
  };
  /** Fine transverse ribs filling a recessed channel. */
  const ribRow = (at: (z: number) => [THREE.Vector3, THREE.Vector3], z0: number, z1: number, width: number, step = 0.09) => {
    for (let z = z0; z < z1; z += step) {
      const [p, n] = at(z);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      ribMats.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(width, 1, 1)));
    }
  };
  /** A glowing line that follows a curve and thins toward its end. */
  const glowLine = (parent: THREE.Object3D, pts: THREE.Vector3[], r: number, taper = 0) =>
    mesh(sweep(pts, (u) => [r * (1 - taper * u), r * (1 - taper * u)], up, 48, 6, 2), stripMaterial, parent);
  const seam = (pts: THREE.Vector3[], r: number, mat: THREE.Material = stripMaterial) => {
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, r, 5, false), mat);
  };

  // ---------------------------------------------------------------- fuselage
  const FUSE: LoftKey[] = [
    { z: -8.4, w: 0.0, t: 0.0, b: 0.0 },
    { z: -7.3, w: 0.3, t: 0.14, b: 0.1 },
    { z: -6.1, w: 0.58, t: 0.3, b: 0.2 },
    { z: -4.7, w: 0.84, t: 0.48, b: 0.3 },
    { z: -3.2, w: 1.02, t: 0.62, b: 0.38 },
    { z: -1.6, w: 1.12, t: 0.7, b: 0.44 },
    { z: 0.0, w: 1.16, t: 0.72, b: 0.48 },
    { z: 1.6, w: 1.18, t: 0.7, b: 0.5 },
    { z: 3.2, w: 1.18, t: 0.66, b: 0.5 },
    { z: 4.8, w: 1.12, t: 0.6, b: 0.48 },
    { z: 6.0, w: 1.02, t: 0.56, b: 0.46 },
    { z: 6.5, w: 0.98, t: 0.54, b: 0.45 },
  ];
  mesh(facetLoft(FUSE, hullSection, 110, true), hull);
  // a dark radome tip on the blade nose
  const tip = facetLoft(FUSE.slice(0, 3), hullSection, 24, false);
  tip.scale(1.012, 1.012, 1);
  mesh(tip, graphite, root, [0, 0, -0.004]);
  const fuseAt = (z: number) => {
    let i = 0;
    while (i < FUSE.length - 2 && z > FUSE[i + 1].z) i++;
    const f = Math.min(1, Math.max(0, (z - FUSE[i].z) / (FUSE[i + 1].z - FUSE[i].z)));
    const u = (i + f) / (FUSE.length - 1);
    return { w: cr(FUSE.map((k) => k.w), u), t: cr(FUSE.map((k) => k.t), u), b: cr(FUSE.map((k) => k.b), u) };
  };

  // knife chines carry glowing conduits along their whole length
  for (const side of [1, -1] as const) {
    const pts: THREE.Vector3[] = [];
    for (let z = -7.2; z <= 6.3; z += 0.3) {
      const h = fuseAt(z);
      pts.push(new THREE.Vector3(side * (h.w + 0.01), 0.02 * h.t, z));
    }
    seam(pts, 0.02, gold);
    // the lower bevel: a lit window row in a dark channel, then a long armour plate
    const bevel = (z: number, f: number, lift: number): [THREE.Vector3, THREE.Vector3] => {
      const h = fuseAt(z);
      const a = new THREE.Vector2(h.w, 0.02 * h.t);
      const b = new THREE.Vector2(0.8 * h.w, -0.62 * h.b);
      const n = new THREE.Vector3(side * (a.y - b.y), -(a.x - b.x), 0).normalize();
      const p = new THREE.Vector3(side * (a.x + (b.x - a.x) * f), a.y + (b.y - a.y) * f, z).addScaledVector(n, lift);
      return [p, n];
    };
    windowRow((z) => bevel(z, 0.22, 0.004), -5.6, 5.6);
    const lp: THREE.Vector3[] = [];
    for (let z = -7.2; z <= 6.2; z += 1.2) lp.push(bevel(z, 0.62, 0.03)[0]);
    dagger(root, lp, 0.13, 0.04, bevel(0, 0.62, 0)[1], hull, 0.3, 0.12);
    // the upper flank: two overlapping armour plates over a ribbed channel
    const flank = (z: number, f: number, lift: number): [THREE.Vector3, THREE.Vector3] => {
      const h = fuseAt(z);
      const a = new THREE.Vector2(0.58 * h.w, 0.74 * h.t);
      const b = new THREE.Vector2(h.w, 0.02 * h.t);
      const n = new THREE.Vector3(side * (a.y - b.y), -(a.x - b.x), 0).normalize();
      if (n.y < 0) n.negate();
      const p = new THREE.Vector3(side * (a.x + (b.x - a.x) * f), a.y + (b.y - a.y) * f, z).addScaledVector(n, lift);
      return [p, n];
    };
    ribRow((z) => flank(z, 0.5, 0.0), -4.0, 5.8, 0.3);
    windowRow((z) => flank(z, 0.78, 0.004), -4.4, 5.4, 0.1);
    const fa: THREE.Vector3[] = [];
    for (let z = -6.4; z <= -0.6; z += 0.97) fa.push(flank(z, 0.42, 0.035)[0]);
    dagger(root, fa, 0.17, 0.045, flank(-3, 0.42, 0)[1], hull, 0.35, 0.2);
    const fb: THREE.Vector3[] = [];
    for (let z = -2.4; z <= 5.8; z += 1.37) fb.push(flank(z, 0.32, 0.06)[0]);
    dagger(root, fb, 0.2, 0.05, flank(2, 0.32, 0)[1], hull, 0.25, 0.12);
  }

  // ---------------------------------------------------------------- canopy (smooth teardrop, flush in the deck)
  const canopy = lathe([[0.0, -5.4], [0.2, -5.0], [0.36, -4.3], [0.44, -3.4], [0.44, -2.5], [0.36, -1.8], [0.18, -1.3], [0.0, -1.1]], 48, 1, 0.62);
  mesh(canopy, glass, root, [0, fuseAt(-3.3).t - 0.06, 0]);
  // graphite frame skirt under the glass
  const frame = lathe([[0.0, -5.55], [0.26, -5.05], [0.48, -4.2], [0.53, -3.3], [0.52, -2.4], [0.42, -1.6], [0.2, -1.05], [0.0, -0.85]], 48, 1, 0.42);
  mesh(frame, graphite, root, [0, fuseAt(-3.3).t - 0.11, 0]);
  {
    // raised white rim around the canopy, with a thin line of light where it meets the glass
    const prof: [number, number][] = [[0.0, -5.62], [0.27, -5.1], [0.5, -4.2], [0.55, -3.3], [0.54, -2.4], [0.44, -1.6], [0.22, -1.02], [0.0, -0.8]];
    const rAt = (z: number) => {
      for (let i = 0; i < prof.length - 1; i++) {
        const [r0, z0] = prof[i];
        const [r1, z1] = prof[i + 1];
        if (z <= z1) return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
      }
      return 0;
    };
    const deckY = (x: number, z: number) => {
      const h = fuseAt(z);
      const a = Math.min(1, Math.abs(x) / (0.58 * h.w));
      return h.t * (1 - 0.26 * a * a);
    };
    const loop = (grow: number, lift: number) => {
      const pts: THREE.Vector3[] = [];
      const N = 22;
      for (let i = 0; i <= N; i++) {
        const z = -5.62 + (4.82 * i) / N;
        const x = rAt(z) + grow;
        pts.push(new THREE.Vector3(x, deckY(x, z) + lift, z));
      }
      for (let i = N - 1; i >= 1; i--) {
        const z = -5.62 + (4.82 * i) / N;
        const x = -(rAt(z) + grow);
        pts.push(new THREE.Vector3(x, deckY(x, z) + lift, z));
      }
      return pts;
    };
    mesh(sweep(loop(0.04, 0.0), () => [0.075, 0.06], up, 160, 10, 2.4, true), hull);
    mesh(sweep(loop(-0.03, 0.045), () => [0.014, 0.014], up, 160, 6, 2, true), stripMaterial);
  }

  // ---------------------------------------------------------------- dorsal spine (raised armour block behind the canopy)
  const SPINE: LoftKey[] = [
    { z: -1.0, w: 0.05, t: 0.02, b: 0.2 },
    { z: 0.2, w: 0.3, t: 0.14, b: 0.2 },
    { z: 2.0, w: 0.4, t: 0.2, b: 0.2 },
    { z: 4.0, w: 0.42, t: 0.2, b: 0.2 },
    { z: 5.6, w: 0.38, t: 0.16, b: 0.2 },
    { z: 6.4, w: 0.34, t: 0.12, b: 0.2 },
  ];
  mesh(facetLoft(SPINE, spineSection, 60, true), graphite, root, [0, 0.7, 0]);
  // sensor dome on the spine
  const dome = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(0.2, 0.11, 0.55);
  mesh(dome, glass, root, [0, 0.86, 0.9]);
  for (const side of [1, -1] as const) {
    bar(root, new THREE.Vector3(side * 0.31, 0.905, 1.0), new THREE.Vector3(side * 0.3, 0.905, 6.1), 0.03);
  }

  // ---------------------------------------------------------------- strakes joining hull and nacelles
  const NX = 2.35;
  const NY = -0.06;
  for (const side of [1, -1] as const) {
    const X = (pts: [number, number][]) => pts.map(([x, z]) => [x * side, z] as [number, number]);
    mesh(plate(X([[0.9, -4.2], [NX, -1.6], [NX, 6.0], [0.9, 6.3]]), 0.16, 0.04), hull, root, [0, 0.04, 0]);
    mesh(plate(X([[0.9, -4.0], [NX, -1.4], [NX, 6.2], [0.9, 6.4]]), 0.1, 0.02), dark, root, [0, -0.1, 0]);
    bar(root, new THREE.Vector3(side * 1.08, 0.04, -4.05), new THREE.Vector3(side * (NX - 0.35), 0.04, -1.85), 0.04);
    const stTop = 0.04 + 0.08 + 0.035;
    dagger(root, [new THREE.Vector3(side * 1.25, stTop + 0.03, -3.4), new THREE.Vector3(side * 1.6, stTop + 0.03, -1.2), new THREE.Vector3(side * 1.62, stTop + 0.03, 2.5), new THREE.Vector3(side * 1.55, stTop + 0.03, 5.8)], 0.18, 0.04, up, hull, 0.3, 0.1);
    ribRow((z) => [new THREE.Vector3(side * 1.95, stTop, z), up], -0.8, 5.9, 0.26);
  }

  // ---------------------------------------------------------------- engines
  const turbines: THREE.ShaderMaterial[] = [];
  const makeTurbine = (blades: number) => {
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uPower: { value: 0.5 }, uColor: { value: new THREE.Color(0.55, 0.85, 1.4) }, uBlades: { value: blades } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uPower, uBlades;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float a = atan(p.y, p.x);
          float blades = smoothstep(0.55, 1.0, sin(a * uBlades + uTime * (8.0 + uPower * 22.0) + r * 3.0) * 0.5 + 0.5);
          float ringOuter = exp(-pow((r - 0.86) * 18.0, 2.0));
          float ringInner = exp(-pow((r - 0.38) * 16.0, 2.0));
          float core = exp(-r * r * 26.0);
          float bladeZone = smoothstep(0.3, 0.42, r) * smoothstep(0.92, 0.75, r);
          float v = core * 3.2 + ringOuter * 1.3 + ringInner * 1.6 + blades * bladeZone * 0.9;
          vec3 c = mix(uColor, vec3(1.0), clamp(core * 1.5 + ringInner * 0.5, 0.0, 1.0));
          gl_FragColor = vec4(c * v * (0.15 + uPower * 0.9), 1.0);
        }
      `,
    });
    turbines.push(m);
    disposables.push(m);
    return m;
  };
  const discGeo = new THREE.CircleGeometry(1, 48);
  disposables.push(discGeo);
  const nozzles: ShipModelParts['nozzles'] = [];
  const petals: THREE.Object3D[] = [];

  /**
   * A full engine exit: faceted armoured shroud, cooling ribs, deep inner bell, hot throat ring,
   * turbine disc, articulated petals and a central aerospike plug.
   */
  const engine = (x: number, y: number, z0: number, R: number, petalCount: number) => {
    const g = pivot(root, x, y, 0);
    // outer shroud: machined 12-sided collar
    mesh(facet(lathe([[R * 0.98, z0 - 0.15], [R * 1.08, z0 + 0.15], [R * 1.12, z0 + 0.65], [R * 1.06, z0 + 0.8]], 12)), graphite, g);
    // cooling ribs around the collar
    const ribs: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = ((i + 0.5) / 12) * Math.PI * 2;
      const r = new THREE.BoxGeometry(0.05, 0.12, 0.75);
      r.translate(0, R * 1.14, z0 + 0.38);
      r.rotateZ(a);
      ribs.push(r);
    }
    const rib = mergeGeometries(ribs);
    for (const r of ribs) r.dispose();
    mesh(rib, dark, g);
    // inner bell
    mesh(lathe([[R * 1.02, z0 + 0.8], [R * 0.92, z0 + 0.55], [R * 0.72, z0 + 0.2], [R * 0.6, z0 - 0.1]], 40), nozzleMetal, g);
    // hot throat ring and turbine disc deep inside
    const ring = new THREE.RingGeometry(R * 0.42, R * 0.62, 40);
    mesh(ring, nozzleGlowMaterial, g, [0, 0, z0 - 0.08]);
    const disc = new THREE.Mesh(discGeo, makeTurbine(13));
    disc.position.set(0, 0, z0 - 0.04);
    disc.scale.setScalar(R * 0.62);
    g.add(disc);
    // aerospike plug
    mesh(facet(lathe([[R * 0.4, z0 - 0.1], [R * 0.42, z0 + 0.3], [R * 0.3, z0 + 0.8], [R * 0.12, z0 + 1.15], [0.0, z0 + 1.25]], 12)), nozzleMetal, g);
    // articulated petals at the rim
    const pg = new THREE.BoxGeometry(((R * Math.PI * 2) / petalCount) * 0.92, 0.04, R * 0.75);
    pg.translate(0, 0, R * 0.375);
    disposables.push(pg);
    const rim = pivot(g, 0, 0, z0 + 0.78);
    for (let i = 0; i < petalCount; i++) {
      const spoke = new THREE.Group();
      spoke.rotation.z = (i / petalCount) * Math.PI * 2;
      rim.add(spoke);
      const hinge = pivot(spoke, 0, R * 1.03, 0);
      hinge.add(new THREE.Mesh(pg, nozzleMetal));
      petals.push(hinge);
    }
    nozzles.push({ position: new THREE.Vector3(x, y, z0 + 1.0), radius: R * 0.85, main: true });
  };

  // twin nacelles: the muscle
  const POD: LoftKey[] = [
    { z: -2.6, w: 0.0, t: 0.0, b: 0.0 },
    { z: -1.9, w: 0.34, t: 0.3, b: 0.3 },
    { z: -0.8, w: 0.6, t: 0.54, b: 0.52 },
    { z: 0.8, w: 0.76, t: 0.7, b: 0.66 },
    { z: 2.6, w: 0.82, t: 0.76, b: 0.72 },
    { z: 4.4, w: 0.84, t: 0.78, b: 0.74 },
    { z: 5.8, w: 0.82, t: 0.76, b: 0.72 },
    { z: 6.4, w: 0.78, t: 0.72, b: 0.68 },
  ];
  for (const side of [1, -1] as const) {
    mesh(facetLoft(POD, podSection, 70, true), hull, root, [NX * side, NY, 0]);
    // graphite nose cone with a ring of light behind it
    const cap = facetLoft(POD.slice(0, 3), podSection, 20, false);
    cap.scale(1.015, 1.015, 1);
    mesh(cap, graphite, root, [NX * side, NY, -0.005]);
    const nr = new THREE.TorusGeometry(0.62, 0.022, 4, 12);
    nr.rotateZ(Math.PI / 12);
    mesh(nr, stripMaterial, root, [NX * side, NY, -0.75]);
    // graphite armour band and glowing power rings
    mesh(facet(lathe([[0.86, 3.3], [0.88, 3.4], [0.88, 4.3], [0.86, 4.4]], 12)), graphite, root, [NX * side, NY, 0]);
    for (const z of [3.55, 4.15]) {
      const t = new THREE.TorusGeometry(0.885, 0.018, 4, 12);
      t.rotateZ(Math.PI / 12);
      mesh(t, stripMaterial, root, [NX * side, NY, z]);
    }
    // armour plates on the upper-outer facets, lit windows and ribs in between
    const podAt = (z: number) => {
      let i = 0;
      while (i < POD.length - 2 && z > POD[i + 1].z) i++;
      const f = Math.min(1, Math.max(0, (z - POD[i].z) / (POD[i + 1].z - POD[i].z)));
      const u = (i + f) / (POD.length - 1);
      return { w: cr(POD.map((k) => k.w), u), t: cr(POD.map((k) => k.t), u) };
    };
    const facetPt = (z: number, deg: number, lift: number): [THREE.Vector3, THREE.Vector3] => {
      const h = podAt(z);
      const a = (deg * Math.PI) / 180;
      const n = new THREE.Vector3(side * Math.cos(a), Math.sin(a), 0);
      const r = Math.cos(Math.PI / 12);
      const p = new THREE.Vector3(NX * side + side * Math.cos(a) * h.w * r, NY + Math.sin(a) * (a > 0 ? h.t : h.w) * r, z).addScaledVector(n, lift);
      return [p, n];
    };
    const pa: THREE.Vector3[] = [];
    for (let z = -1.2; z <= 3.2; z += 1.1) pa.push(facetPt(z, 45, 0.03)[0]);
    dagger(root, pa, 0.17, 0.045, facetPt(1, 45, 0)[1], hull, 0.3, 0.25);
    const pb: THREE.Vector3[] = [];
    for (let z = 4.5; z <= 6.3; z += 0.6) pb.push(facetPt(z, 45, 0.03)[0]);
    dagger(root, pb, 0.17, 0.045, facetPt(5.4, 45, 0)[1], hull, 0.3, 0.05);
    const pc: THREE.Vector3[] = [];
    for (let z = -0.4; z <= 6.2; z += 1.1) pc.push(facetPt(z, -15, 0.03)[0]);
    dagger(root, pc, 0.16, 0.04, facetPt(3, -15, 0)[1], hull, 0.25, 0.06);
    windowRow((z) => facetPt(z, 15, 0.004), -0.6, 6.0, 0.1);
    ribRow((z) => facetPt(z, -45, 0.0), 0.2, 6.1, 0.28);
    // glowing crease along the top of the nacelle
    bar(root, new THREE.Vector3(NX * side, NY + 0.62, -0.6), new THREE.Vector3(NX * side, NY + 0.78, 3.2), 0.035);
    engine(NX * side, NY, 6.4, 0.78, 12);
  }
  // central main engine in the fuselage tail
  engine(0, 0.02, 6.45, 0.46, 10);
  // small vectoring thrusters at the chine corners
  for (const side of [1, -1] as const) {
    mesh(facet(lathe([[0.13, 6.3], [0.17, 6.45], [0.17, 6.75], [0.15, 6.8]], 8)), graphite, root, [0.82 * side, -0.24, 0]);
    const d = new THREE.Mesh(discGeo, makeTurbine(7));
    d.position.set(0.82 * side, -0.24, 6.5);
    d.scale.setScalar(0.13);
    root.add(d);
    nozzles.push({ position: new THREE.Vector3(0.82 * side, -0.24, 6.82), radius: 0.14, main: false });
  }

  // ---------------------------------------------------------------- nav lights
  const navLights: ShipModelParts['navLights'] = [];
  const navGeo = new THREE.SphereGeometry(0.07, 10, 8);
  disposables.push(navGeo);
  const makeNav = (parent: THREE.Object3D, pos: [number, number, number], color: THREE.Color, phase: number, period: number, strobe: boolean) => {
    const mat = new THREE.MeshBasicMaterial({ color });
    disposables.push(mat);
    const m = new THREE.Mesh(navGeo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.userData.baseColor = color.clone();
    parent.add(m);
    navLights.push({ mesh: m, phase, period, strobe });
  };

  // ---------------------------------------------------------------- wings (variable sweep, layered armour)
  const wings: ShipMorphRig['wings'] = [];
  for (const side of [1, -1] as const) {
    const s = side;
    const wp = pivot(root, (NX + 0.7) * s, NY - 0.05, 2.6);
    wings.push({ pivot: wp, side });
    const X = (pts: [number, number][]) => pts.map(([x, z]) => [x * s, z] as [number, number]);
    // top armour plate
    mesh(plate(X([[-0.4, -1.6], [0.6, -1.3], [3.9, 1.0], [4.35, 1.9], [4.1, 2.3], [2.6, 2.1], [0.6, 2.4], [-0.4, 2.4]]), 0.12, 0.04), hull, wp, [0, 0.05, 0]);
    // dark structural layer below, peeking out at the edges
    mesh(plate(X([[-0.4, -1.4], [0.7, -1.05], [4.2, 1.35], [4.45, 2.1], [4.2, 2.5], [0.5, 2.75], [-0.4, 2.75]]), 0.08, 0.02), dark, wp, [0, -0.08, 0]);
    // trailing-edge control surface (graphite)
    mesh(plate(X([[0.8, 2.45], [2.6, 2.15], [2.65, 2.55], [0.8, 2.85]]), 0.06, 0.015), graphite, wp, [0, 0.0, 0]);
    // glowing leading edge
    bar(wp, new THREE.Vector3(0.62 * s, 0.05, -1.36), new THREE.Vector3(3.95 * s, 0.05, 0.96), 0.045);
    // scythe blade sweeping back from the wingtip
    const sc = [
      new THREE.Vector3(3.55 * s, 0.03, 0.55),
      new THREE.Vector3(4.3 * s, 0.03, 1.6),
      new THREE.Vector3(4.8 * s, 0.01, 3.0),
      new THREE.Vector3(4.85 * s, 0.04, 4.3),
      new THREE.Vector3(4.5 * s, 0.1, 5.5),
    ];
    blade(wp, sc, (u) => [0.34 * Math.pow(1 - u, 0.75) + 0.003, 0.075 * (1 - u) + 0.003], hull);
    glowLine(wp, sc.slice(0, 4).map((p) => p.clone().add(new THREE.Vector3(0, 0.07, 0))), 0.016, 0.7);
    // forward lance: a slim graphite blade carrying the wingtip weapon mount
    const ln = [new THREE.Vector3(3.9 * s, 0, 1.1), new THREE.Vector3(4.35 * s, 0, -0.3), new THREE.Vector3(4.5 * s, 0, -2.0)];
    blade(wp, ln, (u) => [0.13 * (1 - u * 0.85), 0.1 * (1 - u * 0.85)], graphite, up, 2.2, 32);
    const lr = new THREE.TorusGeometry(0.13, 0.014, 4, 8);
    lr.rotateZ(Math.PI / 8);
    mesh(lr, stripMaterial, wp, [4.43 * s, 0, -1.2]);
    hardpoint(`wingtip-${s > 0 ? 'R' : 'L'}`, 'pylon', wp, 4.5 * s, 0, -2.05);
    makeNav(wp, [4.5 * s, 0.1, 5.45], s > 0 ? new THREE.Color(0.2, 6, 0.6) : new THREE.Color(6, 0.3, 0.2), 0, 1.6, false);
    // under-wing hardpoints
    for (const x of [1.4, 2.8]) {
      mesh(facet(new THREE.BoxGeometry(0.12, 0.14, 1.1)), dark, wp, [x * s, -0.17, 0.9 + x * 0.25]);
      hardpoint(`wing-${s > 0 ? 'R' : 'L'}-${x < 2 ? 'inner' : 'outer'}`, 'pylon', wp, x * s, -0.26, 0.9 + x * 0.25);
    }
  }

  // ---------------------------------------------------------------- canards
  const canards: ShipMorphRig['canards'] = [];
  for (const side of [1, -1] as const) {
    const h = fuseAt(-4.4);
    const cp = pivot(root, (h.w - 0.05) * side, 0.0, -4.4);
    canards.push({ pivot: cp, side });
    const fang = [new THREE.Vector3(-0.1 * side, 0, -0.5), new THREE.Vector3(0.55 * side, 0, -0.15), new THREE.Vector3(1.1 * side, -0.02, 0.45), new THREE.Vector3(1.4 * side, 0.0, 1.35)];
    blade(cp, fang, (u) => [0.24 * Math.pow(1 - u, 0.7) + 0.003, 0.05 * (1 - u) + 0.003], hull, up, 1.35, 40);
    glowLine(cp, fang.slice(0, 3).map((p) => p.clone().add(new THREE.Vector3(0, 0.045, 0))), 0.013, 0.6);
  }

  // ---------------------------------------------------------------- canted fins on the nacelles
  const fins: ShipMorphRig['fins'] = [];
  for (const side of [1, -1] as const) {
    const fp = pivot(root, NX * side, NY + 0.7, 3.6);
    fins.push({ pivot: fp, side });
    const dorsal = [
      new THREE.Vector3(0, -0.1, -1.1),
      new THREE.Vector3(0, 0.3, 0.2),
      new THREE.Vector3(0.04 * side, 0.92, 1.4),
      new THREE.Vector3(0.08 * side, 1.42, 2.6),
      new THREE.Vector3(0.04 * side, 1.58, 3.55),
    ];
    blade(fp, dorsal, (u) => [0.07 * (1 - u) + 0.003, 0.42 * Math.pow(1 - u, 0.8) + 0.003], hull, up, 1.35, 56);
    for (const o of [1, -1]) {
      glowLine(fp, dorsal.slice(0, 4).map((p, i) => p.clone().add(new THREE.Vector3(o * (0.066 - i * 0.012), 0.05, 0))), 0.012, 0.6);
    }
    makeNav(fp, [0.04 * side, 1.6, 3.55], new THREE.Color(8, 8, 8), side > 0 ? 0.3 : 0.9, 1.2, true);
    // ventral scythe under the nacelle (cants outward too: listed with the opposite side)
    const vp = pivot(root, NX * side, NY - 0.66, 3.0);
    fins.push({ pivot: vp, side: (-side) as 1 | -1 });
    const ventral = [
      new THREE.Vector3(0, 0.1, -0.9),
      new THREE.Vector3(0, -0.22, 0.5),
      new THREE.Vector3(0.04 * side, -0.68, 2.0),
      new THREE.Vector3(0.06 * side, -0.94, 3.3),
      new THREE.Vector3(0.03 * side, -0.96, 4.25),
    ];
    blade(vp, ventral, (u) => [0.06 * (1 - u) + 0.003, 0.32 * Math.pow(1 - u, 0.8) + 0.003], hull, up, 1.35, 48);
    glowLine(vp, ventral.slice(0, 4).map((p) => p.clone().add(new THREE.Vector3(0.062 * side, -0.04, 0))), 0.011, 0.6);
  }

  const vents: ShipMorphRig['vents'] = [];

  // ---------------------------------------------------------------- weapon mounts (reserved)
  for (const side of [1, -1] as const) {
    const h = fuseAt(-5.0);
    const port = new THREE.CylinderGeometry(0.06, 0.07, 1.0, 8);
    port.rotateX(Math.PI / 2);
    mesh(facet(port), dark, root, [(h.w - 0.12) * side, -0.08, -4.7]);
    const bore = new THREE.CircleGeometry(0.04, 8);
    bore.rotateY(Math.PI);
    mesh(bore, intakeDark, root, [(h.w - 0.12) * side, -0.08, -5.21]);
    hardpoint(`nose-gun-${side > 0 ? 'R' : 'L'}`, 'gun', root, (h.w - 0.12) * side, -0.08, -5.25);
  }
  mesh(facet(new THREE.CylinderGeometry(0.26, 0.3, 0.06, 8)), graphite, root, [0, 0.93, 2.6]);
  hardpoint('dorsal-turret', 'turret', root, 0, 0.97, 2.6);

  // ---------------------------------------------------------------- fine detail (one draw call)
  const det: THREE.BufferGeometry[] = [];
  // heat-sink slats on the deck shoulders near the tail
  for (const side of [1, -1]) {
    for (let k = 0; k < 6; k++) {
      const z = 4.3 + k * 0.28;
      const h = fuseAt(z);
      const b = new THREE.BoxGeometry(0.34, 0.03, 0.12);
      b.rotateZ(side * -0.5);
      b.translate(side * h.w * 0.68, h.t * 0.6 + 0.02, z);
      det.push(b);
    }
  }
  // sensor blisters under the nose
  for (const side of [1, -1]) {
    const b = new THREE.BoxGeometry(0.16, 0.05, 0.5);
    b.translate(side * 0.3, -fuseAt(-3.0).b - 0.01, -3.0);
    det.push(b);
  }
  const ant = new THREE.CylinderGeometry(0.012, 0.022, 0.8, 6);
  ant.applyMatrix4(new THREE.Matrix4().makeRotationX(-1.1).setPosition(0, 0.98, 5.2));
  det.push(ant);
  const merged = mergeGeometries(det.map((g) => g.toNonIndexed()));
  for (const g of det) g.dispose();
  merged.computeVertexNormals();
  mesh(merged, dark);

  makeNav(root, [0, -fuseAt(-2.0).b - 0.04, -2.0], new THREE.Color(8, 8, 8), 0.6, 1.2, true);

  const winGeo = new THREE.BoxGeometry(0.03, 0.012, 0.065);
  const wins = new THREE.InstancedMesh(winGeo, windowLight, windowMats.length);
  windowMats.forEach((m, i) => wins.setMatrixAt(i, m));
  root.add(wins);
  const ribGeo = new THREE.BoxGeometry(1, 0.03, 0.035);
  const ribs = new THREE.InstancedMesh(ribGeo, dark, ribMats.length);
  ribMats.forEach((m, i) => ribs.setMatrixAt(i, m));
  root.add(ribs);
  disposables.push(winGeo, ribGeo, { dispose: () => { wins.dispose(); ribs.dispose(); } });

  return {
    root,
    turbines,
    nozzles,
    navLights,
    stripMaterial,
    nozzleGlowMaterial,
    morph: { wings, canards, fins, petals, vents },
    hardpoints,
    disposables,
  };
}
