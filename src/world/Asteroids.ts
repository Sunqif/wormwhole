import * as THREE from 'three';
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

function makeRockGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 4);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const stretch = new THREE.Vector3(1 + (seed % 3) * 0.25, 0.75 + (seed % 2) * 0.2, 0.9);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let d = 0;
    let amp = 0.35;
    let f = 1.4;
    for (let o = 0; o < 5; o++) {
      d += (valueNoise3(v.x * f, v.y * f, v.z * f, seed + o) - 0.5) * amp;
      amp *= 0.5;
      f *= 2.1;
    }
    // crater-ish dents
    const c = valueNoise3(v.x * 3, v.y * 3, v.z * 3, seed + 9);
    d -= Math.max(0, c - 0.72) * 0.9;
    v.multiplyScalar(1 + d).multiply(stretch);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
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

  constructor(opts: AsteroidFieldOptions) {
    const r = rng(opts.seed);
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.08,
      flatShading: false,
    });
    const variants = 4;
    const perVariant = Math.ceil(opts.count / variants);
    for (let k = 0; k < variants; k++) {
      const g = makeRockGeometry(opts.seed * 10 + k);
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
      const big = r() < 0.06;
      const scale = big ? opts.maxScale * (1.5 + r() * 2) : opts.minScale + Math.pow(r(), 2.5) * (opts.maxScale - opts.minScale);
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
      const shade = 0.35 + r() * 0.35;
      col.copy(opts.tint).multiplyScalar(shade);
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
