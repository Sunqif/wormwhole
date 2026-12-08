import * as THREE from 'three';
import { addRockStateAttributes, makeRockGeometry, rockMaterial } from '../../world/Asteroids';
import { PK, type Attractor, type ParticleLayer } from './ParticleLayer';

interface Chunk {
  mesh: number;
  index: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  scale: number;
  age: number;
  life: number;
  heat: number;
  trail: number;
}

const VARIANTS = 3;

/**
 * Rock fragments thrown out by hits and break-ups: tumbling, glowing molten when fresh, trailing
 * smoke and embers, shrinking away at the end of their life.
 */
export class Debris {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly material: THREE.MeshStandardMaterial;
  private readonly hot: THREE.InstancedBufferAttribute[] = [];
  private readonly chunks: Chunk[] = [];
  private readonly free: number[][] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  attractors: Attractor[] = [];

  constructor(perVariant = 220) {
    this.material = rockMaterial();
    for (let k = 0; k < VARIANTS; k++) {
      const g = makeRockGeometry(900 + k * 17, 2);
      const st = addRockStateAttributes(g, perVariant);
      this.hot.push(st.hot);
      // fresh fracture faces: bright-ish, sooty
      for (let i = 0; i < perVariant; i++) st.scorch.setX(i, 0.35);
      const im = new THREE.InstancedMesh(g, this.material, perVariant);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      this.m.makeScale(0, 0, 0);
      const c = new THREE.Color(0.3, 0.29, 0.27);
      for (let i = 0; i < perVariant; i++) {
        im.setMatrixAt(i, this.m);
        im.setColorAt(i, c);
      }
      im.count = 0;
      this.meshes.push(im);
      this.geos.push(g);
      this.group.add(im);
      this.free.push(Array.from({ length: perVariant }, (_, i) => perVariant - 1 - i));
    }
  }

  spawn(pos: THREE.Vector3, vel: THREE.Vector3, scale: number, heat: number, color: THREE.Color, life = 6 + Math.random() * 6): void {
    let mesh = (Math.random() * VARIANTS) | 0;
    let index = this.free[mesh].pop();
    if (index === undefined) {
      // recycle the oldest chunk
      const old = this.chunks.shift();
      if (!old) return;
      mesh = old.mesh;
      index = old.index;
    }
    this.meshes[mesh].setColorAt(index, color);
    this.meshes[mesh].instanceColor!.needsUpdate = true;
    this.chunks.push({
      mesh,
      index,
      pos: pos.clone(),
      vel: vel.clone(),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3)),
      axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      spin: 1 + Math.random() * 6,
      scale,
      age: 0,
      life,
      heat,
      trail: Math.random(),
    });
  }

  update(dt: number, glow: ParticleLayer, smoke: ParticleLayer): void {
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.age += dt;
      let dead = c.age >= c.life;
      for (const a of this.attractors) {
        const dx = a.pos.x - c.pos.x, dy = a.pos.y - c.pos.y, dz = a.pos.z - c.pos.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-3;
        if (d > a.radius) continue;
        const acc = (a.strength / (d + 15)) * dt;
        c.vel.x += (dx / d) * acc; c.vel.y += (dy / d) * acc; c.vel.z += (dz / d) * acc;
        if (d < 8) dead = true;
      }
      if (dead) {
        this.m.makeScale(0, 0, 0);
        this.meshes[c.mesh].setMatrixAt(c.index, this.m);
        this.hot[c.mesh].setW(c.index, 0);
        this.free[c.mesh].push(c.index);
        this.chunks.splice(i, 1);
        continue;
      }
      c.pos.addScaledVector(c.vel, dt);
      c.vel.multiplyScalar(Math.exp(-0.15 * dt));
      this.q.setFromAxisAngle(c.axis, c.spin * dt);
      c.quat.premultiply(this.q);
      c.heat *= Math.exp(-dt / 1.6);
      const shrink = Math.min(1, (c.life - c.age) / 1.2);
      this.s.setScalar(c.scale * shrink);
      this.m.compose(c.pos, c.quat, this.s);
      this.meshes[c.mesh].setMatrixAt(c.index, this.m);
      this.hot[c.mesh].setXYZW(c.index, 0, 0, 0, c.heat);
      // hot chunks trail smoke and drop embers
      c.trail += dt * (c.heat > 0.15 ? 14 : 3);
      if (c.trail >= 1 && c.age < c.life - 1) {
        c.trail -= 1;
        if (c.heat > 0.15) {
          glow.emit({ x: c.pos.x, y: c.pos.y, z: c.pos.z, vx: c.vel.x * 0.2, vy: c.vel.y * 0.2, vz: c.vel.z * 0.2, life: 0.5, size: c.scale * 1.6, size1: c.scale * 0.4, r: 2.6 * c.heat, g: 0.9 * c.heat, b: 0.2 * c.heat, kind: PK.Fire, drag: 1 });
        }
        if (c.scale > 0.35) {
          const k = 0.08 + c.heat * 0.06;
          smoke.emit({ x: c.pos.x, y: c.pos.y, z: c.pos.z, vx: c.vel.x * 0.1, vy: c.vel.y * 0.1, vz: c.vel.z * 0.1, life: 1.6 + Math.random(), size: c.scale * 1.2, size1: c.scale * 4, r: k, g: k * 0.95, b: k * 0.9, alpha: 0.55, kind: PK.Smoke, drag: 0.6 });
        }
      }
    }
    // draw only up to the highest slot in use
    const top = [0, 0, 0];
    for (const c of this.chunks) top[c.mesh] = Math.max(top[c.mesh], c.index + 1);
    this.meshes.forEach((im, k) => (im.count = top[k]));
    for (const im of this.meshes) im.instanceMatrix.needsUpdate = true;
    for (const h of this.hot) h.needsUpdate = true;
  }

  clear(): void {
    for (const c of this.chunks) {
      this.m.makeScale(0, 0, 0);
      this.meshes[c.mesh].setMatrixAt(c.index, this.m);
      this.free[c.mesh].push(c.index);
    }
    this.chunks.length = 0;
    for (const f of this.free) f.sort((a, b) => b - a);
    for (const im of this.meshes) {
      im.count = 0;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const im of this.meshes) im.dispose();
    this.material.dispose();
  }
}
