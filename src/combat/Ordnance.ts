import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Strip uv/normal differences so pieces merge, then merge. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const clean = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    n.computeVertexNormals();
    return n;
  });
  const out = mergeGeometries(clean)!;
  for (const g of parts) g.dispose();
  for (const g of clean) g.dispose();
  return out;
}

/**
 * Star torpedo: a slim armoured body (nose +z... built along -z, nose forward) with a faceted
 * warhead, a waist collar and four swept fins. Returns the hull and the glowing band separately.
 */
export function torpedoGeometry(): { hull: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  // lathe profile from tail (y = 0) to nose tip (y = 3.2); lathe axis is y, rotated to -z below
  const prof = [
    [0.0, 0.0], [0.2, 0.0], [0.26, 0.12], [0.3, 0.5], [0.3, 1.7], [0.34, 1.8], [0.34, 2.05],
    [0.3, 2.15], [0.27, 2.6], [0.16, 3.0], [0.0, 3.25],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const body = new THREE.LatheGeometry(prof, 8);
  const parts: THREE.BufferGeometry[] = [body];
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.BufferGeometry();
    // a swept, thin fin
    const v = new Float32Array([
      0.28, 0.1, 0.02, 0.75, -0.15, 0.0, 0.28, 0.95, 0.02,
      0.28, 0.1, -0.02, 0.28, 0.95, -0.02, 0.75, -0.15, 0.0,
      0.28, 0.1, 0.02, 0.28, 0.1, -0.02, 0.75, -0.15, 0.0,
      0.28, 0.95, 0.02, 0.75, -0.15, 0.0, 0.28, 0.95, -0.02,
    ]);
    fin.setAttribute('position', new THREE.BufferAttribute(v, 3));
    fin.rotateY((i * Math.PI) / 2 + Math.PI / 4);
    parts.push(fin);
  }
  const hull = merge(parts);
  hull.rotateX(-Math.PI / 2); // y up -> nose along -z
  const band = new THREE.CylinderGeometry(0.345, 0.345, 0.12, 8, 1, true);
  band.translate(0, 1.93, 0);
  const seeker = new THREE.SphereGeometry(0.1, 8, 6);
  seeker.translate(0, 3.12, 0);
  const glow = merge([band, seeker]);
  glow.rotateX(-Math.PI / 2);
  return { hull, glow };
}

/**
 * Combat drone: a dart-shaped core with two forward-swept blades and a pair of engine pods;
 * nose along -z. Returns hull geometry and the glowing details (eye, engine rings, blade edges).
 */
export function droneGeometry(): { hull: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const core = new THREE.OctahedronGeometry(0.6, 0);
  core.scale(0.7, 0.42, 1.9);
  const spine = new THREE.BoxGeometry(0.16, 0.2, 2.2);
  spine.translate(0, 0.22, 0.2);
  const parts: THREE.BufferGeometry[] = [core, spine];
  const glows: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // blade: a thin swept wedge
    const blade = new THREE.BufferGeometry();
    const v = new Float32Array([
      0.3 * s, 0.03, 0.4, 2.3 * s, 0.0, -0.7, 0.4 * s, 0.03, -0.5,
      0.3 * s, -0.03, 0.4, 0.4 * s, -0.03, -0.5, 2.3 * s, 0.0, -0.7,
      0.3 * s, 0.03, 0.4, 0.3 * s, -0.03, 0.4, 2.3 * s, 0.0, -0.7,
      0.4 * s, 0.03, -0.5, 2.3 * s, 0.0, -0.7, 0.4 * s, -0.03, -0.5,
    ]);
    if (s < 0) {
      // keep the winding outward on the mirrored blade
      for (let i = 0; i < v.length; i += 9) {
        for (let k = 0; k < 3; k++) {
          const t = v[i + 3 + k];
          v[i + 3 + k] = v[i + 6 + k];
          v[i + 6 + k] = t;
        }
      }
    }
    blade.setAttribute('position', new THREE.BufferAttribute(v, 3));
    parts.push(blade);
    const pod = new THREE.CylinderGeometry(0.2, 0.24, 1.2, 8);
    pod.rotateX(Math.PI / 2);
    pod.translate(0.75 * s, -0.05, 0.75);
    parts.push(pod);
    const ring = new THREE.TorusGeometry(0.19, 0.045, 6, 12);
    ring.translate(0.75 * s, -0.05, 1.36);
    glows.push(ring);
    const edge = new THREE.BoxGeometry(1.9, 0.035, 0.05);
    edge.rotateY(-0.6 * s);
    edge.translate(1.32 * s, 0.0, -0.13);
    glows.push(edge);
  }
  const eye = new THREE.SphereGeometry(0.14, 8, 6);
  eye.scale(1.4, 0.7, 1);
  eye.translate(0, 0.12, -0.95);
  glows.push(eye);
  return { hull: merge(parts), glow: merge(glows) };
}
