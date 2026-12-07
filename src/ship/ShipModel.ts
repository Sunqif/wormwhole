import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createHullTextures } from './hullTextures';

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

/**
 * Builds the procedural spacecraft: a blended-wing interceptor with a long chined nose,
 * bubble canopy, side intakes, twin engines with articulated nozzle petals, variable-sweep
 * wings, all-moving canards and canted twin fins. Weapon hardpoints are reserved under the
 * wings, on the wingtips, at the nose and on the spine.
 * Length ≈ 14 units; nose toward -Z.
 */
export function buildShipModel(): ShipModelParts {
  const disposables: { dispose(): void }[] = [];
  const root = new THREE.Group();
  root.name = 'ShipModel';

  const { albedo, roughness } = createHullTextures(7);
  albedo.anisotropy = roughness.anisotropy = 8;
  const wingAlbedo = albedo.clone();
  wingAlbedo.repeat.set(0.14, 0.14);
  const wingRough = roughness.clone();
  wingRough.repeat.set(0.14, 0.14);
  disposables.push(albedo, roughness, wingAlbedo, wingRough);

  const hull = new THREE.MeshPhysicalMaterial({
    color: 0xd4d8de,
    map: albedo,
    roughnessMap: roughness,
    metalness: 0.55,
    roughness: 0.42,
    clearcoat: 0.6,
    clearcoatRoughness: 0.18,
    envMapIntensity: 1.35,
  });
  const wingMat = hull.clone();
  wingMat.map = wingAlbedo;
  wingMat.roughnessMap = wingRough;
  const dark = new THREE.MeshPhysicalMaterial({
    color: 0x22262d,
    metalness: 0.85,
    roughness: 0.36,
    clearcoat: 0.4,
    clearcoatRoughness: 0.25,
    envMapIntensity: 1.2,
  });
  const graphite = new THREE.MeshPhysicalMaterial({
    color: 0x3a4250,
    metalness: 0.75,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.4,
  });
  const livery = new THREE.MeshPhysicalMaterial({
    color: 0xc0471d,
    metalness: 0.35,
    roughness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.2,
  });
  const nozzleMetal = new THREE.MeshPhysicalMaterial({
    color: 0x6e6258,
    metalness: 1,
    roughness: 0.28,
    envMapIntensity: 1.4,
    side: THREE.DoubleSide,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0a0f16,
    metalness: 0.3,
    roughness: 0.03,
    clearcoat: 1,
    clearcoatRoughness: 0.01,
    emissive: new THREE.Color(0x06263a),
    emissiveIntensity: 0.7,
    envMapIntensity: 2.4,
    iridescence: 0.8,
    iridescenceIOR: 1.5,
    iridescenceThicknessRange: [200, 600],
  });
  const intakeDark = new THREE.MeshBasicMaterial({ color: 0x030405 });
  const stripMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 1.6) });
  const nozzleGlowMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 3.5, 6.0), side: THREE.DoubleSide });
  disposables.push(hull, wingMat, dark, graphite, livery, nozzleMetal, glass, intakeDark, stripMaterial, nozzleGlowMaterial);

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

  // ---------------------------------------------------------------- fuselage
  const SX = 1.12;
  const SY = 0.66;
  const fuselage: [number, number][] = [
    [0.0, -7.6], [0.07, -7.45], [0.22, -7.0], [0.42, -6.2], [0.62, -5.2], [0.82, -4.0], [0.98, -2.8], [1.1, -1.5],
    [1.18, -0.2], [1.2, 1.2], [1.16, 2.6], [1.06, 3.9], [0.92, 5.0], [0.78, 5.7], [0.62, 6.0], [0.0, 6.05],
  ];
  mesh(lathe(fuselage, 48, SX, SY), hull);
  // dark radome
  mesh(lathe([[0.0, -7.62], [0.07, -7.46], [0.22, -7.01], [0.37, -6.4], [0.0, -6.4]], 48, SX * 1.01, SY * 1.01), graphite);
  // livery bands behind the radome and around the waist
  mesh(lathe([[0.43, -6.15], [0.47, -5.95], [0.5, -5.75]], 48, SX * 1.012, SY * 1.012), livery);
  mesh(lathe([[1.205, 0.55], [1.212, 0.85], [1.205, 1.15]], 48, SX * 1.01, SY * 1.01), livery);
  // dorsal spine fairing running back from the canopy
  mesh(lathe([[0.0, -1.2], [0.25, -0.6], [0.42, 0.6], [0.46, 3.0], [0.38, 4.6], [0.0, 5.4]], 24, 1.0, 0.85), hull, root, [0, 0.62, 0]);
  // ventral keel
  mesh(lathe([[0.0, -3.0], [0.2, -2.2], [0.3, 0.0], [0.3, 3.2], [0.0, 4.6]], 20, 1.6, 0.7), dark, root, [0, -0.62, 0]);

  // chines / leading-edge root extensions blending the nose into the wings
  for (const side of [1, -1] as const) {
    const pts: [number, number][] = [[0.4, -6.4], [0.8, -4.6], [1.35, -2.6], [1.95, -0.6], [2.3, 0.6], [1.0, 0.8], [0.6, -2.0]];
    mesh(plate(pts.map(([x, z]) => [x * side, z] as [number, number]), 0.08, 0.03), hull, root, [0, -0.06, 0]);
  }

  // ---------------------------------------------------------------- canopy
  const canopy = new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
  canopy.scale(0.56, 0.52, 2.0);
  mesh(canopy, glass, root, [0, 0.42, -3.0]);
  const sill = new THREE.TorusGeometry(1, 0.045, 8, 72);
  sill.rotateX(Math.PI / 2);
  sill.scale(0.565, 1, 2.01);
  mesh(sill, graphite, root, [0, 0.43, -3.0]);
  for (const [z, s] of [[-3.75, 0.935], [-2.35, 0.955]] as const) {
    const hoop = new THREE.TorusGeometry(1, 0.035, 6, 40, Math.PI);
    hoop.scale(0.565 * s, 0.525 * s, 1);
    mesh(hoop, graphite, root, [0, 0.42, z]);
  }

  // ---------------------------------------------------------------- intakes
  for (const side of [1, -1] as const) {
    const duct = lathe([[0.36, -1.3], [0.48, -1.15], [0.55, -0.6], [0.58, 1.0], [0.55, 2.6], [0.4, 3.4]], 24, 0.85, 1.0);
    mesh(duct, hull, root, [1.12 * side, -0.24, 0]);
    const lip = new THREE.TorusGeometry(0.4, 0.06, 8, 28);
    lip.scale(0.85, 1, 1);
    mesh(lip, graphite, root, [1.12 * side, -0.24, -1.26]);
    const face = new THREE.CircleGeometry(0.4, 24);
    face.scale(0.85, 1, 1);
    face.rotateY(Math.PI);
    mesh(face, intakeDark, root, [1.12 * side, -0.24, -1.2]);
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
  const petalGeo = new THREE.BoxGeometry(0.29, 0.035, 0.8);
  petalGeo.translate(0, 0, 0.4);
  disposables.push(petalGeo);
  const EX = 0.78;
  const EY = -0.08;
  for (const side of [1, -1] as const) {
    // engine pod merging into the rear fuselage
    mesh(lathe([[0.0, 1.0], [0.4, 1.6], [0.6, 2.6], [0.64, 4.2], [0.62, 5.6], [0.58, 6.15]], 32), hull, root, [EX * side, EY, 0]);
    // afterburner can
    mesh(lathe([[0.6, 5.9], [0.62, 6.3], [0.6, 6.55], [0.52, 6.6]], 40), nozzleMetal, root, [EX * side, EY, 0]);
    // articulated nozzle petals
    const ring = pivot(root, EX * side, EY, 6.5);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const spoke = new THREE.Group();
      spoke.rotation.z = (i / n) * Math.PI * 2;
      ring.add(spoke);
      const hinge = pivot(spoke, 0, 0.55, 0);
      hinge.add(new THREE.Mesh(petalGeo, nozzleMetal));
      petals.push(hinge);
    }
    const disc = new THREE.Mesh(discGeo, makeTurbine(11));
    disc.position.set(EX * side, EY, 6.42);
    disc.scale.setScalar(0.5);
    root.add(disc);
    mesh(new THREE.CircleGeometry(0.5, 24), nozzleGlowMaterial, root, [EX * side, EY, 6.3]);
    nozzles.push({ position: new THREE.Vector3(EX * side, EY, 6.75), radius: 0.5, main: true });
  }
  // small auxiliary thrusters at the wing roots
  for (const side of [1, -1] as const) {
    mesh(lathe([[0.0, 3.2], [0.18, 3.6], [0.22, 5.0], [0.2, 5.5]], 20), dark, root, [2.05 * side, -0.12, 0]);
    const d = new THREE.Mesh(discGeo, makeTurbine(7));
    d.position.set(2.05 * side, -0.12, 5.48);
    d.scale.setScalar(0.18);
    root.add(d);
    nozzles.push({ position: new THREE.Vector3(2.05 * side, -0.12, 5.6), radius: 0.2, main: false });
  }

  // ---------------------------------------------------------------- wings (variable sweep)
  const wings: ShipMorphRig['wings'] = [];
  const navLights: ShipModelParts['navLights'] = [];
  const navGeo = new THREE.SphereGeometry(0.08, 10, 8);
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

  for (const side of [1, -1] as const) {
    const s = side;
    const wp = pivot(root, 1.55 * s, -0.1, 1.5);
    wings.push({ pivot: wp, side });
    const X = (pts: [number, number][]) => pts.map(([x, z]) => [x * s, z] as [number, number]);
    // planform relative to the pivot: x outward, z back
    mesh(plate(X([[0.0, -1.3], [1.6, -0.6], [4.6, 1.2], [5.55, 1.85], [5.75, 2.1], [5.75, 2.75], [4.6, 2.8], [2.4, 2.75], [0.0, 2.7]]), 0.13, 0.04), wingMat, wp);
    // trailing-edge flaperon
    mesh(plate(X([[0.6, 2.7], [4.4, 2.75], [4.4, 3.25], [0.6, 3.2]]), 0.08, 0.02), dark, wp);
    // livery chevron on the upper surface
    mesh(plate(X([[2.0, 0.05], [3.2, 0.8], [3.2, 1.15], [2.0, 0.4]]), 0.02, 0), livery, wp, [0, 0.09, 0]);
    // leading-edge light strip
    const a = new THREE.Vector3(1.6 * s, 0.03, -0.6);
    const b = new THREE.Vector3(5.5 * s, 0.03, 1.82);
    const sm = mesh(new THREE.BoxGeometry(0.04, 0.04, a.distanceTo(b)), stripMaterial, wp);
    sm.position.copy(a).lerp(b, 0.5);
    sm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
    // wingtip rail
    mesh(lathe([[0.0, 0.4], [0.1, 0.8], [0.12, 2.6], [0.08, 3.1], [0.0, 3.2]], 12), dark, wp, [5.78 * s, 0, 0]);
    hardpoint(`wingtip-${s > 0 ? 'R' : 'L'}`, 'pylon', wp, 5.78 * s, 0, 1.2);
    makeNav(wp, [5.8 * s, 0, 3.2], s > 0 ? new THREE.Color(0.2, 6, 0.6) : new THREE.Color(6, 0.3, 0.2), 0, 1.6, false);
    // under-wing pylons with hardpoints
    for (const [x, len] of [[2.0, 1.7], [3.6, 1.4]] as const) {
      mesh(new THREE.BoxGeometry(0.1, 0.32, len), dark, wp, [x * s, -0.23, 1.0]);
      mesh(new THREE.BoxGeometry(0.16, 0.06, len * 0.8), graphite, wp, [x * s, -0.4, 1.0]);
      hardpoint(`wing-${s > 0 ? 'R' : 'L'}-${x < 3 ? 'inner' : 'outer'}`, 'pylon', wp, x * s, -0.45, 1.0);
    }
    // wing fence
    mesh(new THREE.BoxGeometry(0.03, 0.14, 1.6), dark, wp, [3.0 * s, 0.1, 0.9]);
  }

  // ---------------------------------------------------------------- canards
  const canards: ShipMorphRig['canards'] = [];
  for (const side of [1, -1] as const) {
    const cp = pivot(root, 0.92 * side, 0.02, -3.9);
    canards.push({ pivot: cp, side });
    mesh(plate([[0.0, -0.4], [1.5, 0.35], [1.55, 0.7], [0.0, 0.7]].map(([x, z]) => [x * side, z] as [number, number]), 0.06, 0.02), wingMat, cp);
  }

  // ---------------------------------------------------------------- twin fins
  const fins: ShipMorphRig['fins'] = [];
  for (const side of [1, -1] as const) {
    const fp = pivot(root, 0.72 * side, 0.5, 3.0);
    fins.push({ pivot: fp, side });
    // fin outline in its own plane (x = height), then stood upright (x -> y)
    const g = plate([[0.0, -0.4], [2.1, 1.6], [2.25, 2.5], [1.6, 2.55], [0.0, 2.6]], 0.08, 0.025);
    g.rotateZ(Math.PI / 2);
    mesh(g, wingMat, fp);
    mesh(new THREE.BoxGeometry(0.05, 0.05, 0.9), stripMaterial, fp, [0, 2.2, 2.05]);
    makeNav(fp, [0, 2.3, 2.55], new THREE.Color(8, 8, 8), side > 0 ? 0.3 : 0.9, 1.2, true);
  }

  // ---------------------------------------------------------------- spine slats (open in super boost)
  const vents: ShipMorphRig['vents'] = [];
  for (let i = 0; i < 4; i++) {
    for (const side of [1, -1] as const) {
      const vp = pivot(root, 0.02 * side, 1.0, 2.1 + i * 0.6);
      const slat = new THREE.BoxGeometry(0.3, 0.03, 0.44);
      slat.translate(0.15 * side, 0, 0);
      mesh(slat, graphite, vp);
      vents.push({ pivot: vp, side });
    }
  }
  mesh(new THREE.BoxGeometry(0.5, 0.02, 2.4), nozzleGlowMaterial, root, [0, 0.97, 3.0]);

  // ---------------------------------------------------------------- weapon mounts (reserved)
  for (const side of [1, -1] as const) {
    const port = new THREE.CylinderGeometry(0.07, 0.07, 0.5, 12);
    port.rotateX(Math.PI / 2);
    mesh(port, dark, root, [0.62 * side, -0.16, -4.3]);
    const bore = new THREE.CircleGeometry(0.045, 12);
    bore.rotateY(Math.PI);
    mesh(bore, intakeDark, root, [0.62 * side, -0.16, -4.56]);
    hardpoint(`nose-gun-${side > 0 ? 'R' : 'L'}`, 'gun', root, 0.62 * side, -0.16, -4.6);
  }
  mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.08, 24), graphite, root, [0, 0.99, 0.5]);
  hardpoint('dorsal-turret', 'turret', root, 0, 1.04, 0.5);

  // ---------------------------------------------------------------- greebles (one draw call)
  const greebleGeos: THREE.BufferGeometry[] = [];
  const spots: [number, number, number, number, number, number][] = [
    [0.0, -0.76, 1.2, 0.5, 0.08, 1.4], [0.55, -0.66, 3.6, 0.22, 0.1, 0.8], [-0.55, -0.66, 3.6, 0.22, 0.1, 0.8],
    // RCS thruster blocks near the nose
    [0.5, 0.12, -5.2, 0.12, 0.12, 0.24], [-0.5, 0.12, -5.2, 0.12, 0.12, 0.24],
  ];
  for (const [x, y, z, w, h, d] of spots) {
    const b = new THREE.BoxGeometry(w, h, d);
    b.translate(x, y, z);
    greebleGeos.push(b);
  }
  const ant = new THREE.CylinderGeometry(0.012, 0.022, 0.9, 6);
  ant.applyMatrix4(new THREE.Matrix4().makeRotationX(-0.6).setPosition(0, 1.05, 4.6));
  greebleGeos.push(ant);
  const pitot = new THREE.CylinderGeometry(0.01, 0.02, 0.7, 6);
  pitot.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0, -7.9));
  greebleGeos.push(pitot);
  const merged = mergeGeometries(greebleGeos.map((g) => g.toNonIndexed()));
  for (const g of greebleGeos) g.dispose();
  mesh(merged, dark);

  // side light strips along the fuselage
  for (const side of [1, -1] as const) mesh(new THREE.BoxGeometry(0.035, 0.035, 4.2), stripMaterial, root, [1.3 * side, 0.2, 1.6]);
  makeNav(root, [0, -0.72, -3.2], new THREE.Color(8, 8, 8), 0.6, 1.2, true);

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
