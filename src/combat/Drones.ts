import * as THREE from 'three';
import { droneGeometry } from './Ordnance';
import { PK, type ParticleLayer } from './fx/ParticleLayer';

export type DroneState = 'docked' | 'launch' | 'escort' | 'attack' | 'return';

export interface Drone {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  state: DroneState;
  slot: THREE.Vector3;
  phase: number;
  cooldown: number;
  burst: number;
  missile: number;
}

/** A point to attack, kept current by the weapon system (rocks move). */
export interface DroneTarget {
  pos: THREE.Vector3;
  radius: number;
  alive: () => boolean;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();
const _t = new THREE.Vector3();

/**
 * Four combat drones. They drop from the ship's belly, hold formation around it, and when given
 * a target, peel off in pairs and make strafing runs around it, firing pulse bolts.
 */
export class DroneWing {
  readonly group = new THREE.Group();
  readonly drones: Drone[] = [];
  private readonly hullGeo: THREE.BufferGeometry;
  private readonly glowGeo: THREE.BufferGeometry;
  private readonly hullMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  target: DroneTarget | null = null;
  /** time out of the bay */
  sortieTime = 0;

  constructor() {
    const g = droneGeometry();
    this.hullGeo = g.hull;
    this.glowGeo = g.glow;
    this.hullMat = new THREE.MeshStandardMaterial({ color: 0xc9c4bc, metalness: 0.85, roughness: 0.3, envMapIntensity: 1.2 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 1.6, 3.2), toneMapped: false });
    const slots = [new THREE.Vector3(-9, 2.5, 4), new THREE.Vector3(9, 2.5, 4), new THREE.Vector3(-14, -1.5, 9), new THREE.Vector3(14, -1.5, 9)];
    for (let i = 0; i < 4; i++) {
      const grp = new THREE.Group();
      const hull = new THREE.Mesh(this.hullGeo, this.hullMat);
      const glow = new THREE.Mesh(this.glowGeo, this.glowMat);
      grp.add(hull, glow);
      grp.scale.setScalar(1.7);
      grp.visible = false;
      this.group.add(grp);
      this.drones.push({ group: grp, pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(), state: 'docked', slot: slots[i], phase: i * 1.7, cooldown: 0, burst: 0, missile: 1 + i * 0.7 });
    }
  }

  get deployed(): boolean {
    return this.drones.some((d) => d.state !== 'docked');
  }

  launch(shipPos: THREE.Vector3, shipQuat: THREE.Quaternion, shipVel: THREE.Vector3): void {
    for (const [i, d] of this.drones.entries()) {
      if (d.state !== 'docked') continue;
      d.state = 'launch';
      d.pos.set((i % 2 ? 1 : -1) * 0.9, -0.9, 1 + i * 0.4).applyQuaternion(shipQuat).add(shipPos);
      d.vel.copy(shipVel).add(_v.set((i % 2 ? 1 : -1) * 8, -14, 0).applyQuaternion(shipQuat));
      d.quat.copy(shipQuat);
      d.group.visible = true;
      d.phase = i * 1.7;
    }
    this.sortieTime = 0;
  }

  recall(): void {
    for (const d of this.drones) if (d.state !== 'docked') d.state = 'return';
    this.target = null;
  }

  dockAll(): void {
    for (const d of this.drones) {
      d.state = 'docked';
      d.group.visible = false;
    }
    this.target = null;
  }

  /**
   * Fly the wing. `fire` is called when a drone's gun shoots, `launch` when it looses a missile.
   */
  update(dt: number, ship: { pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3 }, glow: ParticleLayer, fire: (from: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3) => void, launch: (from: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3) => void): void {
    if (!this.deployed) return;
    this.sortieTime += dt;
    if (this.target && !this.target.alive()) this.target = null;
    for (const [i, d] of this.drones.entries()) {
      if (d.state === 'docked') continue;
      d.phase += dt;
      const want = _v;
      let stiff = 3.2;
      let look: THREE.Vector3 | null = null;
      if (d.state === 'launch') {
        if (d.phase > i * 1.7 + 0.6) d.state = this.target ? 'attack' : 'escort';
      }
      if (d.state === 'attack' && !this.target) d.state = 'escort';
      if (d.state === 'escort' && this.target) d.state = 'attack';
      if (d.state === 'escort' || d.state === 'launch') {
        want.copy(d.slot).applyQuaternion(ship.quat).add(ship.pos);
        want.addScaledVector(_w.set(Math.sin(d.phase * 1.3), Math.cos(d.phase * 1.1), 0).applyQuaternion(ship.quat), 0.6);
        stiff = d.state === 'launch' ? 1.6 : 3.2;
      } else if (d.state === 'attack' && this.target) {
        // strafing loops around the target, pairs on opposite sides
        const R = this.target.radius + 26 + (i % 2) * 10;
        const a = d.phase * (0.9 + 0.15 * i) + (i * Math.PI) / 2;
        const tilt = (i - 1.5) * 0.5;
        want.set(Math.cos(a) * R, Math.sin(a * 0.7 + tilt) * R * 0.45, Math.sin(a) * R).add(this.target.pos);
        stiff = 2.2;
        look = this.target.pos;
      } else if (d.state === 'return') {
        want.set((i % 2 ? 1 : -1) * 0.9, -0.9, 1).applyQuaternion(ship.quat).add(ship.pos);
        stiff = 4;
        if (d.pos.distanceTo(want) < 3) {
          d.state = 'docked';
          d.group.visible = false;
          continue;
        }
      }
      // critically damped chase, carried along with the ship's own velocity
      const k = stiff;
      const refVel = d.state === 'attack' ? ZERO : ship.vel;
      _w.copy(want).sub(d.pos).multiplyScalar(k * k);
      _w.addScaledVector(d.vel, -2 * k).addScaledVector(refVel, 2 * k);
      d.vel.addScaledVector(_w, dt);
      d.pos.addScaledVector(d.vel, dt);
      // face the direction of travel, or the target while strafing
      const rel = _w.copy(d.vel).sub(refVel);
      const fwd = look ? _v.copy(look).sub(d.pos).normalize() : rel.lengthSq() > 4 ? rel.normalize() : _v.set(0, 0, -1).applyQuaternion(ship.quat);
      _m.lookAt(d.pos, _t.copy(d.pos).add(fwd), UP);
      _q.setFromRotationMatrix(_m);
      d.quat.slerp(_q, 1 - Math.exp(-dt * 6));
      d.group.position.copy(d.pos);
      d.group.quaternion.copy(d.quat);
      // engine glare
      const tail = _w.set(0, 0, 1.6).applyQuaternion(d.quat).add(d.pos);
      glow.draw(tail.x, tail.y, tail.z, 0, 0, 0, 2.4, 0, PK.Glow, 0.8, 1.9, 3.6, 0.9);
      // shoot in bursts when lined up
      if (d.state === 'attack' && this.target) {
        d.cooldown -= dt;
        d.missile -= dt;
        const to = _v.copy(this.target.pos).sub(d.pos);
        const dist = to.length();
        to.multiplyScalar(1 / Math.max(dist, 1e-3));
        const facing = _w.set(0, 0, -1).applyQuaternion(d.quat).dot(to);
        if (d.cooldown <= 0 && facing > 0.93 && dist < 900) {
          const nose = _w.set(0, 0, -1.4).applyQuaternion(d.quat).add(d.pos);
          fire(nose, to, d.vel);
          d.burst++;
          d.cooldown = d.burst % 6 === 0 ? 0.5 : 0.07;
        }
        // missiles from the belly rack, roughly every three seconds
        if (d.missile <= 0 && facing > 0.6 && dist > 40 && dist < 1200) {
          const rack = _w.set((d.burst % 2 ? 0.6 : -0.6), -0.5, 0).applyQuaternion(d.quat).add(d.pos);
          launch(rack.clone(), to.clone(), d.vel.clone());
          d.missile = 2.4 + Math.random() * 1.4;
        }
      }
    }
  }

  dispose(): void {
    this.hullGeo.dispose();
    this.glowGeo.dispose();
    this.hullMat.dispose();
    this.glowMat.dispose();
  }
}
