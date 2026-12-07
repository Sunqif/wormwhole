import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createHullTextures } from './hullTextures';

export interface ShipModelParts {
  root: THREE.Group;
  /** Animated turbine-disc shader materials at the engine exits. */
  turbines: THREE.ShaderMaterial[];
  /** Local positions of engine nozzle exits (ship space, pointing +Z). */
  nozzles: { position: THREE.Vector3; radius: number; main: boolean }[];
  navLights: { mesh: THREE.Mesh; phase: number; period: number; strobe: boolean }[];
  stripMaterial: THREE.MeshBasicMaterial;
  nozzleGlowMaterial: THREE.MeshBasicMaterial;
  disposables: { dispose(): void }[];
}

/** Lathe a profile (radius, axial) into a body that runs along -Z (nose) to +Z (tail). */
function lathe(profile: [number, number][], segments: number, sx = 1, sy = 1): THREE.BufferGeometry {
  // LatheGeometry expects the profile ordered bottom-to-top for outward-facing normals.
  const ordered = profile[0][1] > profile[profile.length - 1][1] ? [...profile].reverse() : profile;
  const pts = ordered.map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateX(-Math.PI / 2);
  g.scale(sx, sy, 1);
  return g;
}

function extrudeShape(points: [number, number][], depth: number, bevel: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
}

/**
 * Builds the procedural spacecraft: lathed fuselage, glass canopy, swept wings
 * with engine nacelles, canted twin fins, greebles, light strips and nav lights.
 * Length ≈ 14 units; nose toward -Z.
 */
export function buildShipModel(): ShipModelParts {
  const disposables: { dispose(): void }[] = [];
  const root = new THREE.Group();
  root.name = 'ShipModel';

  const { albedo, roughness } = createHullTextures(7);
  const wingAlbedo = albedo.clone();
  wingAlbedo.repeat.set(0.16, 0.16);
  const wingRough = roughness.clone();
  wingRough.repeat.set(0.16, 0.16);
  disposables.push(albedo, roughness, wingAlbedo, wingRough);

  const hull = new THREE.MeshPhysicalMaterial({
    color: 0x9ba3ad,
    map: albedo,
    roughnessMap: roughness,
    metalness: 0.82,
    roughness: 0.5,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.5,
    flatShading: true,
  });
  const wingMat = hull.clone();
  wingMat.map = wingAlbedo;
  wingMat.roughnessMap = wingRough;
  const dark = new THREE.MeshPhysicalMaterial({
    color: 0x1c2027,
    flatShading: true,
    metalness: 0.92,
    roughness: 0.38,
    clearcoat: 0.3,
    envMapIntensity: 1.2,
  });
  const accent = new THREE.MeshPhysicalMaterial({
    color: 0x3b4a5e,
    metalness: 0.7,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.4,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0b1522,
    metalness: 0.2,
    roughness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    emissive: new THREE.Color(0x0a3a55),
    emissiveIntensity: 0.6,
    envMapIntensity: 2.2,
    iridescence: 0.6,
    iridescenceIOR: 1.4,
  });
  const stripMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 1.6) });
  const nozzleGlowMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 3.5, 6.0), side: THREE.DoubleSide });
  disposables.push(hull, wingMat, dark, accent, glass, stripMaterial, nozzleGlowMaterial);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, pos?: THREE.Vector3, rot?: THREE.Euler): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.copy(pos);
    if (rot) m.rotation.copy(rot);
    m.castShadow = false;
    root.add(m);
    disposables.push(geo);
    return m;
  };

  // ---- Fuselage ----
  const fuselageProfile: [number, number][] = [
    [0.0, 7.4], [0.12, 7.2], [0.32, 6.7], [0.62, 5.7], [0.92, 4.3], [1.16, 2.6], [1.3, 0.8],
    [1.32, -0.8], [1.28, -2.6], [1.18, -4.2], [1.06, -5.4], [0.98, -5.9], [0.7, -6.1], [0.0, -6.15],
  ];
  add(lathe(fuselageProfile, 10, 1.15, 0.62), hull);
  // Dorsal spine
  add(lathe([[0, 3.5], [0.25, 2.8], [0.42, 0.5], [0.45, -3.6], [0.32, -5.2], [0, -5.5]], 6, 1.0, 0.9), dark, new THREE.Vector3(0, 0.62, 0));
  // Chin sensor pod
  add(lathe([[0, 6.0], [0.18, 5.6], [0.3, 4.6], [0.3, 3.2], [0.0, 3.0]], 20), dark, new THREE.Vector3(0, -0.52, 0));
  // Livery accent band
  add(lathe([[1.335, 0.1], [1.345, -0.4], [1.335, -0.9]], 10, 1.15, 0.62), accent);

  // ---- Canopy ----
  const canopyGeo = new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2);
  canopyGeo.scale(0.62, 0.5, 1.9);
  add(canopyGeo, glass, new THREE.Vector3(0, 0.5, -2.6));
  // Canopy sill
  const sill = new THREE.TorusGeometry(1, 0.05, 8, 64);
  sill.rotateX(Math.PI / 2);
  sill.scale(0.63, 1, 1.92);
  add(sill, dark, new THREE.Vector3(0, 0.5, -2.6));

  // ---- Wings ----
  const buildWing = (side: 1 | -1) => {
    const pts: [number, number][] = [
      [0.9, -1.2], [3.2, 1.0], [6.6, 3.4], [7.1, 3.6], [7.2, 4.6], [5.5, 4.7], [1.0, 4.6],
    ];
    const shapePts = pts.map(([x, z]) => [x * side, z] as [number, number]);
    const geo = extrudeShape(shapePts, 0.14, 0.05);
    geo.rotateX(Math.PI / 2);
    const m = add(geo, wingMat, new THREE.Vector3(0, -0.08, 0));
    m.rotation.z = side * -0.06; // slight anhedral
    // Leading-edge light strip
    const lePts = [new THREE.Vector3(1.05 * side, -0.04, -1.0), new THREE.Vector3(6.5 * side, -0.4, 3.35)];
    const len = lePts[0].distanceTo(lePts[1]);
    const strip = new THREE.BoxGeometry(0.05, 0.05, len);
    const sm = add(strip, stripMaterial);
    sm.position.copy(lePts[0]).lerp(lePts[1], 0.5).add(new THREE.Vector3(0, 0.06, 0));
    sm.lookAt(lePts[1].clone().add(new THREE.Vector3(0, 0.06, 0)));
    // Wingtip pylon / weapon pod
    const pod = lathe([[0, -2.2], [0.12, -1.8], [0.16, 0.6], [0.12, 1.2], [0, 1.3]], 12);
    add(pod, dark, new THREE.Vector3(7.0 * side, -0.48, 3.8));
  };
  buildWing(1);
  buildWing(-1);

  // ---- Turbine exit discs (animated radial blades around a white-hot core) ----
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
          gl_FragColor = vec4(c * v * (0.35 + uPower * 0.9), 1.0);
        }
      `,
    });
    turbines.push(m);
    disposables.push(m);
    return m;
  };
  const discGeo = new THREE.CircleGeometry(1, 48);
  disposables.push(discGeo);

  // ---- Engine nacelles ----
  const nozzles: ShipModelParts['nozzles'] = [];
  const nacelleProfile: [number, number][] = [
    [0.3, -1.0], [0.52, -1.25], [0.62, -1.6], [0.66, -2.6], [0.66, -4.8], [0.6, -5.6], [0.56, -5.75],
  ];
  const nacelleZ = 0.6;
  for (const side of [1, -1] as const) {
    const pos = new THREE.Vector3(2.35 * side, -0.12, nacelleZ);
    const g = lathe(nacelleProfile, 12);
    add(g, hull, pos);
    // Intake ring
    const intake = new THREE.TorusGeometry(0.42, 0.08, 10, 32);
    add(intake, dark, pos.clone().add(new THREE.Vector3(0, 0, 1.05)));
    // Exhaust bell
    const bell = lathe([[0.56, -5.7], [0.62, -6.1], [0.6, -6.5], [0.5, -6.55]], 32);
    bell.translate(0, 0, 0);
    add(bell, dark, pos);
    const gd = new THREE.Mesh(discGeo, makeTurbine(9));
    gd.position.copy(pos).add(new THREE.Vector3(0, 0, 6.25));
    gd.scale.setScalar(0.52);
    root.add(gd);
    nozzles.push({ position: pos.clone().add(new THREE.Vector3(0, 0, 6.45)), radius: 0.48, main: false });
    // Pylon joining nacelle to wing/body
    const pylon = new THREE.BoxGeometry(1.2, 0.12, 2.4);
    add(pylon, dark, new THREE.Vector3(1.55 * side, -0.05, 3.0));
    // Nacelle light strip
    const ns = new THREE.BoxGeometry(0.04, 0.04, 3.6);
    add(ns, stripMaterial, new THREE.Vector3((2.35 + 0.64) * side, -0.12, 3.4));
  }
  // Main engine housing at the tail
  const mainHousing = lathe([[0.95, -5.4], [1.05, -5.9], [1.02, -6.7], [0.86, -6.8]], 10, 1.15, 0.62);
  add(mainHousing, dark);
  const mainGlow = new THREE.Mesh(discGeo, makeTurbine(13));
  mainGlow.position.set(0, 0, 6.55);
  mainGlow.scale.set(0.92, 0.62, 1);
  root.add(mainGlow);
  // recessed glow behind the turbines keeps the nozzle interiors lit
  const backGlow = new THREE.CircleGeometry(0.7, 20);
  add(backGlow, nozzleGlowMaterial, new THREE.Vector3(0, 0, 6.35)).scale.set(1.2, 0.8, 1);
  nozzles.push({ position: new THREE.Vector3(0, 0, 6.75), radius: 0.68, main: true });

  // ---- Canted twin fins ----
  for (const side of [1, -1] as const) {
    const finPts: [number, number][] = [[0, 0], [2.6, 0], [3.4, 1.9], [2.6, 2.05], [0.9, 0.5]];
    const g = extrudeShape(finPts, 0.08, 0.03);
    g.translate(0, 0, -0.04);
    g.rotateY(-Math.PI / 2);
    const fin = add(g, wingMat, new THREE.Vector3(0.62 * side, 0.45, 2.4));
    fin.rotation.z = side * -0.38;
    const tipLight = new THREE.SphereGeometry(0.06, 8, 6);
    add(tipLight, stripMaterial, new THREE.Vector3(0.62 * side + side * 0.75, 2.25, 5.75));
  }

  // ---- Blade fins: forward canards and long swept stabiliser blades ----
  for (const side of [1, -1] as const) {
    const canard = extrudeShape([[0, 0], [1.9 * side, 1.1], [2.1 * side, 1.45], [0.2 * side, 1.2]].map(([x, z]) => [x, z] as [number, number]), 0.06, 0.02);
    canard.rotateX(Math.PI / 2);
    const cm = add(canard, dark, new THREE.Vector3(0.75 * side, 0.05, -4.4));
    cm.rotation.z = side * 0.12;
    const blade = extrudeShape([[0, 0], [3.2 * side, 3.6], [3.5 * side, 4.4], [0.4 * side, 1.4]].map(([x, z]) => [x, z] as [number, number]), 0.05, 0.02);
    blade.rotateX(Math.PI / 2);
    const bm = add(blade, wingMat, new THREE.Vector3(6.6 * side, -0.35, 3.2));
    bm.rotation.z = side * 0.55;
  }

  // ---- Greebles (merged for a single draw call) ----
  const greebleGeos: THREE.BufferGeometry[] = [];
  const gm = new THREE.Matrix4();
  const greebleSpots: [number, number, number, number, number, number][] = [
    [0.55, 0.62, 1.2, 0.3, 0.12, 0.9], [-0.55, 0.62, 1.2, 0.3, 0.12, 0.9], [0.0, 0.95, 2.4, 0.5, 0.15, 1.4],
    [0.75, 0.48, 3.6, 0.35, 0.1, 0.6], [-0.75, 0.48, 3.6, 0.35, 0.1, 0.6], [0.0, 0.9, -0.6, 0.25, 0.08, 0.5],
    [1.18, 0.05, 1.8, 0.12, 0.3, 1.6], [-1.18, 0.05, 1.8, 0.12, 0.3, 1.6], [0.0, -0.74, 2.6, 0.6, 0.1, 1.8],
    [0.45, -0.66, 4.0, 0.22, 0.12, 0.9], [-0.45, -0.66, 4.0, 0.22, 0.12, 0.9],
  ];
  for (const [x, y, z, w, h, d] of greebleSpots) {
    const b = new THREE.BoxGeometry(w, h, d);
    gm.makeTranslation(x, y, z);
    b.applyMatrix4(gm);
    greebleGeos.push(b);
  }
  // Antenna mast
  const ant = new THREE.CylinderGeometry(0.015, 0.025, 1.1, 6);
  ant.applyMatrix4(new THREE.Matrix4().makeRotationX(-0.5).setPosition(0, 1.25, 0.4));
  greebleGeos.push(ant);
  const merged = mergeGeometries(greebleGeos.map((g) => g.toNonIndexed()));
  for (const g of greebleGeos) g.dispose();
  add(merged, dark);

  // Side light strips along the fuselage
  for (const side of [1, -1] as const) {
    const s = new THREE.BoxGeometry(0.04, 0.04, 6.5);
    add(s, stripMaterial, new THREE.Vector3(1.38 * side, 0.12, 0.4)).rotation.y = side * 0.02;
  }

  // ---- Navigation lights ----
  const navLights: ShipModelParts['navLights'] = [];
  const navGeo = new THREE.SphereGeometry(0.09, 10, 8);
  disposables.push(navGeo);
  const makeNav = (pos: THREE.Vector3, color: THREE.Color, phase: number, period: number, strobe: boolean) => {
    const mat = new THREE.MeshBasicMaterial({ color });
    disposables.push(mat);
    const m = new THREE.Mesh(navGeo, mat);
    m.position.copy(pos);
    m.userData.baseColor = color.clone();
    root.add(m);
    navLights.push({ mesh: m, phase, period, strobe });
  };
  makeNav(new THREE.Vector3(7.15, -0.1, 4.2), new THREE.Color(0.2, 6, 0.6), 0, 1.6, false);
  makeNav(new THREE.Vector3(-7.15, -0.1, 4.2), new THREE.Color(6, 0.3, 0.2), 0, 1.6, false);
  makeNav(new THREE.Vector3(0, 0.95, 4.9), new THREE.Color(8, 8, 8), 0.3, 1.2, true);
  makeNav(new THREE.Vector3(0, -0.55, -5.0), new THREE.Color(8, 8, 8), 0.9, 1.2, true);

  return { root, turbines, nozzles, navLights, stripMaterial, nozzleGlowMaterial, disposables };
}
