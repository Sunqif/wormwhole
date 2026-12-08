import * as THREE from 'three';
import type { AudioEngine } from '../audio/AudioEngine';
import type { Ship } from '../ship/Ship';
import type { Rock, RockHit } from '../world/Asteroids';
import type { Planet } from '../world/Planet';
import type { Universe } from '../world/Universe';
import { DroneWing } from './Drones';
import { torpedoGeometry } from './Ordnance';
import { BeamMesh } from './fx/BeamMesh';
import { CombatFX } from './fx/CombatFX';
import { PK, type Attractor } from './fx/ParticleLayer';

export type WeaponId = 'cannon' | 'torpedo' | 'beam' | 'drones' | 'rail' | 'singularity';

export interface WeaponDef {
  id: WeaponId;
  zh: string;
  en: string;
  key: string;
}

export const WEAPONS: WeaponDef[] = [
  { id: 'cannon', zh: '高速机炮', en: 'AUTOCANNON', key: '5' },
  { id: 'torpedo', zh: '星际鱼雷', en: 'TORPEDO', key: '6' },
  { id: 'beam', zh: '高能光束', en: 'LANCE BEAM', key: '7' },
  { id: 'drones', zh: '战斗无人机', en: 'DRONES', key: '8' },
  { id: 'rail', zh: '电磁轨道炮', en: 'RAILGUN', key: '9' },
  { id: 'singularity', zh: '奇点炸弹', en: 'SINGULARITY', key: '0' },
];

export type TorpedoMode = 'salvo' | 'cluster' | 'volley';

/** What a weapon is aimed at / homing on. */
type Target =
  | { kind: 'rock'; rock: Rock }
  | { kind: 'planet'; planet: Planet; local: THREE.Vector3 };

export interface LockInfo {
  kind: 'rock' | 'planet';
  name: string;
  distance: number;
  /** screen position in CSS pixels */
  x: number;
  y: number;
  /** on-screen size in CSS pixels */
  size: number;
  /** 0..1 health of a rock */
  health: number;
}

export interface WeaponStatus {
  id: WeaponId;
  /** 0..1 meter (ammo, heat, charge or cooldown) */
  level: number;
  /** short readout */
  text: string;
  ready: boolean;
  warn: boolean;
}

interface Bullet {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** velocity of the shooter, for drawing the streak relative to the camera */
  base: THREE.Vector3;
  life: number;
  damage: number;
  drone: boolean;
  age: number;
}

interface Torpedo {
  slot: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  age: number;
  ignite: number;
  target: Target | null;
  aim: THREE.Vector3;
  offset: THREE.Vector3;
  carrier: boolean;
  sub: boolean;
  startDist: number;
  trail: number;
  /** drone-launched mini missile */
  mini: boolean;
  /** helix phase of the quantum trail */
  spin: number;
  /** last trail anchor (for continuous line segments) */
  last: THREE.Vector3;
  /** line-abreast offset that collapses onto the target as the volley closes */
  formation: THREE.Vector3 | null;
  /** last point of each helix strand (null until the strands start) */
  helix: [THREE.Vector3, THREE.Vector3] | null;
}

interface Orb {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  fuse: number;
}

interface Well {
  pos: THREE.Vector3;
  age: number;
  life: number;
  attractor: Attractor;
  planet: Planet | null;
}

interface Ion {
  a: THREE.Vector3;
  b: THREE.Vector3;
  age: number;
  power: number;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _u = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _c2 = new THREE.Color();
const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const TORPEDO_MAX = 24;
const MAX_TORPEDOES = 64;

/**
 * The ship's armament: six weapons, target lock, projectiles and their hits on rocks and
 * planets, and all the effects that sell the impact.
 */
export class WeaponSystem {
  readonly group = new THREE.Group();
  readonly fx: CombatFX;
  readonly drones = new DroneWing();
  selected = 0;
  torpedoMode: TorpedoMode = 'salvo';
  lock: LockInfo | null = null;
  /** set on a hit / a kill, for the HUD's hit marker */
  hitPulse = 0;
  killPulse = 0;
  /** point-mass lens for the singularity (xyz, strength) */
  readonly lens = new THREE.Vector4(0, 0, 0, 0);

  private universe: Universe;
  private readonly bullets: Bullet[] = [];
  private readonly torps: Torpedo[] = [];
  private readonly torpFree: number[] = [];
  private readonly torpHull: THREE.InstancedMesh;
  private readonly torpGlow: THREE.InstancedMesh;
  private readonly torpGeo: { hull: THREE.BufferGeometry; glow: THREE.BufferGeometry };
  private readonly torpMats: THREE.Material[];
  private readonly beam: BeamMesh;
  private readonly rail: BeamMesh;
  private readonly beamLight = new THREE.PointLight(0x9fd8ff, 0, 0, 2);
  private orbs: Orb[] = [];
  private wells: Well[] = [];
  private ions: Ion[] = [];

  // weapon state
  private cannonCd = 0;
  private cannonSide = 0;
  private cannonSpin = 0;
  private torpedoAmmo = TORPEDO_MAX;
  private torpedoRegen = 0;
  private torpedoCd = 0;
  private pylon = 0;
  private beamCharge = 0;
  private beamHeat = 0;
  private beamOverheat = false;
  private beamOn = false;
  private beamScar = 0;
  private railCharge = 0;
  private railHold = 0;
  private railFlash = 0;
  private readonly railA = new THREE.Vector3();
  private readonly railB = new THREE.Vector3();
  private singCd = 0;
  private droneAnchor: THREE.Vector3 | null = null;
  private droneRock: Rock | null = null;
  private beamPulse = 0;
  private prevFire = false;
  private aimTarget: Target | null = null;
  private readonly aimPoint = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3();
  private readonly hit: RockHit = { rock: null as unknown as Rock, t: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
  private readonly near: Rock[] = [];
  private time = 0;

  constructor(
    private readonly ship: Ship,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly audio: AudioEngine,
    universe: Universe,
    sunDir: THREE.Vector3,
    private readonly onRecoil: (power: number) => void,
  ) {
    this.universe = universe;
    this.fx = new CombatFX(sunDir);
    this.torpGeo = torpedoGeometry();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x8d8a86, metalness: 0.9, roughness: 0.32, envMapIntensity: 1.2 });
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.3, 0.5), toneMapped: false });
    this.torpMats = [hullMat, glowMat];
    this.torpHull = new THREE.InstancedMesh(this.torpGeo.hull, hullMat, MAX_TORPEDOES);
    this.torpGlow = new THREE.InstancedMesh(this.torpGeo.glow, glowMat, MAX_TORPEDOES);
    for (const im of [this.torpHull, this.torpGlow]) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      _m.makeScale(0, 0, 0);
      for (let i = 0; i < MAX_TORPEDOES; i++) im.setMatrixAt(i, _m);
    }
    for (let i = MAX_TORPEDOES - 1; i >= 0; i--) this.torpFree.push(i);
    this.beam = new BeamMesh(new THREE.Color(2.6, 3.4, 4.0), new THREE.Color(0.55, 0.9, 2.4), 1.6, 0);
    this.rail = new BeamMesh(new THREE.Color(3.5, 3.6, 4.2), new THREE.Color(0.7, 0.8, 2.6), 1.2, 1);
    this.group.add(this.fx.group, this.torpHull, this.torpGlow, this.beam.mesh, this.rail.mesh, this.beamLight, this.drones.group);
  }

  get weapon(): WeaponDef {
    return WEAPONS[this.selected];
  }

  setUniverse(u: Universe): void {
    this.universe = u;
    this.reset();
  }

  select(i: number): boolean {
    if (i < 0 || i >= WEAPONS.length || i === this.selected) return false;
    this.selected = i;
    this.beamCharge = 0;
    this.railCharge = 0;
    return true;
  }

  cycle(dir = 1): void {
    this.select((this.selected + dir + WEAPONS.length) % WEAPONS.length);
  }

  /** The alternate function (G): torpedo mode, or recall the drones. Returns a label for the toast. */
  alt(): string | null {
    const id = this.weapon.id;
    if (id === 'torpedo') {
      this.torpedoMode = this.torpedoMode === 'salvo' ? 'cluster' : this.torpedoMode === 'cluster' ? 'volley' : 'salvo';
      return this.torpedoMode === 'salvo' ? '连续攻击 SALVO' : this.torpedoMode === 'cluster' ? '集束攻击 CLUSTER' : '并排齐射 VOLLEY ×6';
    }
    if (id === 'drones' && this.drones.deployed) {
      this.drones.recall();
      return '无人机返航 DRONES RECALLED';
    }
    return null;
  }

  reset(): void {
    this.bullets.length = 0;
    for (const t of this.torps) this.freeTorpedo(t);
    this.torps.length = 0;
    this.orbs.length = 0;
    this.wells.length = 0;
    this.ions.length = 0;
    this.fx.glow.attractors = this.fx.smoke.attractors = this.fx.debris.attractors = [];
    this.fx.clear();
    this.drones.dockAll();
    this.beam.hide();
    this.rail.hide();
    this.beamLight.intensity = 0;
    this.beamOn = false;
    this.lens.set(0, 0, 0, 0);
    this.lock = null;
    this.audio.weaponBeam(0);
    this.audio.weaponRailCharge(0);
  }

  /** Clear everything when the drive takes over (jump sequence) or the scene resets. */
  stand(): void {
    this.beamCharge = 0;
    this.railCharge = 0;
    if (this.beamOn) this.audio.weaponBeam(0);
    this.beamOn = false;
    this.beam.hide();
    this.beamLight.intensity = 0;
    this.audio.weaponRailCharge(0);
    if (this.drones.deployed) this.drones.recall();
  }

  // ------------------------------------------------------------------ status for the HUD

  status(): WeaponStatus[] {
    return WEAPONS.map((w) => {
      switch (w.id) {
        case 'cannon':
          return { id: w.id, level: 1, text: '∞', ready: true, warn: false };
        case 'torpedo':
          return { id: w.id, level: this.torpedoAmmo / TORPEDO_MAX, text: `${this.torpedoAmmo} · ${this.torpedoMode === 'salvo' ? '连续' : this.torpedoMode === 'cluster' ? '集束' : '齐射'}`, ready: this.torpedoAmmo > 0, warn: this.torpedoAmmo < 4 };
        case 'beam':
          return { id: w.id, level: 1 - this.beamHeat, text: this.beamOverheat ? '过热' : `${Math.round(this.beamHeat * 100)}°`, ready: !this.beamOverheat, warn: this.beamHeat > 0.75 };
        case 'drones':
          return { id: w.id, level: 1, text: this.drones.deployed ? (this.drones.target ? '攻击中' : '伴飞') : '待命 ×4', ready: true, warn: false };
        case 'rail':
          return { id: w.id, level: this.railCharge, text: this.railCharge > 0 ? `${Math.round(this.railCharge * 100)}%` : '就绪', ready: true, warn: false };
        case 'singularity':
          return { id: w.id, level: 1 - this.singCd / 9, text: this.singCd > 0 ? `${this.singCd.toFixed(1)}s` : '就绪', ready: this.singCd <= 0, warn: false };
      }
    });
  }

  // ------------------------------------------------------------------ main update

  update(dt: number, time: number, enabled: boolean, fire: boolean, aimNdc: THREE.Vector2, viewW: number, viewH: number): void {
    this.time = time;
    this.hitPulse = Math.max(0, this.hitPulse - dt * 4);
    this.killPulse = Math.max(0, this.killPulse - dt * 2);
    this.cannonCd -= dt;
    this.torpedoCd -= dt;
    this.singCd = Math.max(0, this.singCd - dt);
    this.torpedoRegen += dt;
    if (this.torpedoRegen > 2.5 && this.torpedoAmmo < TORPEDO_MAX) {
      this.torpedoRegen = 0;
      this.torpedoAmmo++;
    }
    if (dt > 0) this.updateAim(aimNdc, viewW, viewH, enabled);
    const pressed = fire && !this.prevFire;
    const released = !fire && this.prevFire;
    this.prevFire = fire;
    const trig = enabled && fire;

    if (dt > 0) {
      const id = this.weapon.id;
      // continuous weapons
      this.updateBeam(dt, enabled && id === 'beam' && fire);
      this.updateRail(dt, enabled && id === 'rail', fire, released);
      if (trig && id === 'cannon') this.fireCannon();
      if (enabled && id === 'torpedo') {
        if (this.torpedoMode === 'salvo' ? trig && this.torpedoCd <= 0 : pressed) this.fireTorpedo();
      }
      if (enabled && pressed && id === 'drones') this.deployDrones();
      if (enabled && pressed && id === 'singularity') this.fireSingularity();

      this.updateBullets(dt);
      this.updateTorpedoes(dt);
      this.updateOrbs(dt);
      this.updateWells(dt);
      this.updateIons(dt);
      const s = this.ship;
      this.drones.update(dt, { pos: s.group.position, quat: s.group.quaternion, vel: s.velocity }, this.fx.glow, (from, dir, vel) => this.droneShot(from, dir, vel), (from, dir, vel) => this.droneMissile(from, dir, vel));
      if (this.drones.deployed && !this.drones.target && this.droneAnchor) this.retargetDrones(this.droneAnchor);
      if (this.drones.target === null && this.drones.deployed && this.drones.sortieTime > 45) this.drones.recall();
    }
    this.fx.update(dt, time, this.camera);
    this.drawBullets();
    this.fx.flush();
  }

  // ------------------------------------------------------------------ aiming

  private updateAim(ndc: THREE.Vector2, w: number, h: number, enabled: boolean): void {
    const cam = this.camera;
    _ray.setFromCamera(ndc, cam);
    const o = _ray.ray.origin;
    const d = _ray.ray.direction;
    this.aimDir.copy(d);
    // skip anything between the camera and the ship
    const skipT = o.distanceTo(this.ship.group.position) * 0.9;
    const start = _u.copy(o).addScaledVector(d, skipT);
    let target: Target | null = null;
    let t = Infinity;
    const rocks = this.universe.asteroids;
    // exact hit first, then a forgiving cone (about 1.2 degrees) for the lock
    let hit = rocks.raycast(start, d, 5000, this.hit, 0);
    if (!hit) {
      for (const pad of [3, 8, 18]) {
        hit = rocks.raycast(start, d, pad * 260, this.hit, pad);
        if (hit) break;
      }
    }
    if (hit) {
      target = { kind: 'rock', rock: hit.rock };
      t = hit.t;
      this.aimPoint.copy(hit.rock.pos);
      if (hit.rock.pos.distanceTo(start) > 0) {
        // aim at the surface point under the cross when it's a direct hit
        const direct = rocks.raycast(start, d, 5000, null, 0);
        if (direct && direct.rock === hit.rock) this.aimPoint.copy(direct.point);
      }
    }
    for (const p of this.universe.planets) {
      const pt = p.intersect(start, d, 40000);
      if (pt >= 0 && pt < t) {
        t = pt;
        const point = _v.copy(start).addScaledVector(d, pt);
        p.group.updateMatrixWorld();
        const body = p.group.children[0];
        target = { kind: 'planet', planet: p, local: body.worldToLocal(point.clone()) };
        this.aimPoint.copy(point);
      }
    }
    if (!target) this.aimPoint.copy(start).addScaledVector(d, 1800);
    this.aimTarget = target;
    // HUD lock box
    if (!target || !enabled) {
      this.lock = null;
      return;
    }
    const tp = this.targetPoint(target, _w);
    const dist = tp.distanceTo(this.ship.group.position);
    const proj = _v.copy(tp).project(cam);
    if (proj.z > 1) {
      this.lock = null;
      return;
    }
    const radius = target.kind === 'rock' ? target.rock.scale * 1.4 : 0;
    const px = (radius / Math.max(1, tp.distanceTo(cam.position))) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * (h / 2);
    this.lock = {
      kind: target.kind,
      name: target.kind === 'rock' ? (target.rock.scale > 14 ? '巨型小行星 MONOLITH' : '小行星 ASTEROID') : `${target.planet.nameZh} ${target.planet.name}`,
      distance: dist,
      x: (proj.x * 0.5 + 0.5) * w,
      y: (-proj.y * 0.5 + 0.5) * h,
      size: target.kind === 'rock' ? Math.max(26, px * 2) : 40,
      health: target.kind === 'rock' ? Math.max(0, target.rock.hp / target.rock.maxHp) : 1,
    };
  }

  private targetPoint(t: Target, out: THREE.Vector3): THREE.Vector3 {
    if (t.kind === 'rock') return out.copy(t.rock.pos);
    const body = t.planet.group.children[0];
    body.updateMatrixWorld();
    return out.copy(t.local).applyMatrix4(body.matrixWorld);
  }

  private targetAlive(t: Target | null): boolean {
    return !!t && (t.kind === 'planet' || t.rock.alive);
  }

  private hardpoint(name: string, out: THREE.Vector3): THREE.Vector3 {
    const hp = this.ship.hardpoints.find((h) => h.name === name);
    if (!hp) return out.copy(this.ship.group.position);
    hp.anchor.updateWorldMatrix(true, false);
    return hp.anchor.getWorldPosition(out);
  }

  // ------------------------------------------------------------------ hits

  /**
   * Resolve a projectile segment (from, unit dir, length) against rocks and planets.
   * Returns the hit or null.
   */
  private trace(from: THREE.Vector3, dir: THREE.Vector3, len: number, pad = 0): { rock: Rock | null; planet: Planet | null; t: number; point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const r = this.universe.asteroids.raycast(from, dir, len, this.hit, pad);
    let best: { rock: Rock | null; planet: Planet | null; t: number; point: THREE.Vector3; normal: THREE.Vector3 } | null = r ? { rock: r.rock, planet: null, t: r.t, point: r.point.clone(), normal: r.normal.clone() } : null;
    for (const p of this.universe.planets) {
      const t = p.intersect(from, dir, best ? best.t : len);
      if (t >= 0) {
        const point = from.clone().addScaledVector(dir, t);
        best = { rock: null, planet: p, t, point, normal: point.clone().sub(p.position).normalize() };
      }
    }
    return best;
  }

  private rockDamage(rock: Rock, amount: number, point: THREE.Vector3, push: THREE.Vector3, heat: number, violent = 1): boolean {
    const b = this.universe.asteroids.damage(rock, amount, point, push, heat);
    this.hitPulse = 1;
    if (b) {
      this.fx.rockBurst(b, push, violent);
      this.killPulse = 1;
      this.audio.weaponExplosion(Math.min(1.5, 0.35 + b.scale * 0.06), this.distFactor(b.pos));
      return true;
    }
    return false;
  }

  /** Splash damage around a blast. */
  private splash(p: THREE.Vector3, radius: number, damage: number, force: number, heat: number, skip?: Rock): void {
    for (const rock of this.universe.asteroids.within(p, radius, this.near).slice()) {
      if (rock === skip || !rock.alive) continue;
      const d = Math.max(0, rock.pos.distanceTo(p) - rock.scale);
      const k = 1 - d / radius;
      const dir = _u.copy(rock.pos).sub(p);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize();
      const surf = _v.copy(rock.pos).addScaledVector(dir, -rock.scale * 0.8);
      this.rockDamage(rock, damage * k, surf, dir.clone().multiplyScalar(force * k), heat * k);
    }
  }

  private planetScale(p: THREE.Vector3, base: number): number {
    return Math.max(base, p.distanceTo(this.camera.position) * 0.009);
  }

  private distFactor(p: THREE.Vector3): number {
    return Math.min(1, 220 / Math.max(30, p.distanceTo(this.camera.position)));
  }

  // ------------------------------------------------------------------ autocannon

  private fireCannon(): void {
    if (this.cannonCd > 0) return;
    this.cannonCd += 1 / 22;
    if (this.cannonCd < -0.05) this.cannonCd = 0;
    this.cannonSide ^= 1;
    this.cannonSpin += 1;
    const muzzle = this.hardpoint(this.cannonSide ? 'nose-gun-R' : 'nose-gun-L', new THREE.Vector3());
    const dir = _v.copy(this.aimPoint).sub(muzzle).normalize();
    // keep the guns pointing roughly forward
    if (dir.dot(this.ship.forward) < 0.6) dir.copy(this.aimDir);
    dir.x += rnd(-1, 1) * 0.004;
    dir.y += rnd(-1, 1) * 0.004;
    dir.z += rnd(-1, 1) * 0.004;
    dir.normalize();
    const vel = dir.clone().multiplyScalar(1500).add(this.ship.velocity);
    this.bullets.push({ pos: muzzle.clone().addScaledVector(dir, 1.2), vel, base: this.ship.velocity.clone(), life: 2.4, damage: 9, drone: false, age: 0 });
    // muzzle: flash, cone of sparks, a wisp of propellant smoke
    const sv = this.ship.velocity;
    this.fx.glow.emit({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: sv.x, vy: sv.y, vz: sv.z, life: 0.05, size: 1.5, size1: 2.2, r: 3, g: 1.9, b: 0.8, kind: PK.Fire, fadeIn: 0.01 });
    this.fx.glow.emit({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: sv.x + dir.x * 60, vy: sv.y + dir.y * 60, vz: sv.z + dir.z * 60, life: 0.05, size: 0.5, r: 5, g: 3.5, b: 2, kind: PK.Spark, stretch: 0.05, fadeIn: 0.01 });
    for (let i = 0; i < 3; i++) {
      _w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(0.5).add(dir).normalize().multiplyScalar(rnd(60, 160));
      this.fx.glow.emit({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: sv.x + _w.x, vy: sv.y + _w.y, vz: sv.z + _w.z, life: rnd(0.08, 0.18), size: 0.07, r: 3.5, g: 2.2, b: 0.9, kind: PK.Spark, stretch: 0.03, fadeIn: 0.01 });
    }
    if (this.cannonSpin % 3 === 0) this.fx.smoke.emit({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: sv.x + dir.x * 8, vy: sv.y + dir.y * 8, vz: sv.z + dir.z * 8, life: 0.7, size: 0.6, size1: 2.2, r: 0.35, g: 0.34, b: 0.33, alpha: 0.35, kind: PK.Smoke, drag: 3 });
    this.fx.shake = Math.max(this.fx.shake, 0.09);
    this.audio.weaponCannon();
  }

  private droneShot(from: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3): void {
    const d = dir.clone();
    d.x += rnd(-1, 1) * 0.01;
    d.y += rnd(-1, 1) * 0.01;
    d.normalize();
    this.bullets.push({ pos: from.clone(), vel: d.multiplyScalar(1100).add(vel), base: vel.clone(), life: 1.4, damage: 7, drone: true, age: 0 });
    this.fx.glow.emit({ x: from.x, y: from.y, z: from.z, vx: vel.x, vy: vel.y, vz: vel.z, life: 0.06, size: 1.4, r: 0.8, g: 2.2, b: 4, kind: PK.Glow, fadeIn: 0.01 });
    if (Math.random() < 0.5) this.audio.weaponDrone(this.distFactor(from));
  }

  private updateBullets(dt: number): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      const step = b.vel.length() * dt;
      const dir = _v.copy(b.vel).normalize();
      const h = this.trace(b.pos, dir, step, b.drone ? 0.6 : 0.3);
      if (h) {
        if (h.rock) {
          const col = h.rock.color;
          this.fx.bulletHit(h.point, h.normal, col, b.drone ? 0.8 : 1, h.rock.drift);
          this.rockDamage(h.rock, b.damage, h.point, dir.clone().multiplyScalar(b.drone ? 4 : 7), 0.025);
          if (Math.random() < 0.25) this.audio.weaponHit(this.distFactor(h.point));
        } else if (h.planet) {
          const s = this.planetScale(h.point, 4);
          this.fx.glare(h.point, s * 1.5, _c.setRGB(3, 1.8, 0.8), 0.1);
          this.fx.sparks(h.point, 4, h.normal, 0.6, s * 10, _c.setRGB(3, 1.6, 0.5), 0.6);
        }
        this.fx.segment(b.pos, h.point, b.drone ? 0.09 : 0.12, b.drone ? _c.setRGB(0.7, 2, 4) : _c.setRGB(3.2, 1.7, 0.55), _c2.setRGB(0.8, 0.12, 0.02), 0.4, 0.9);
        this.bullets.splice(i, 1);
        continue;
      }
      _w.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.age += dt;
      // tracer: every step leaves a thin glowing line that lingers and cools
      {
        if (b.drone) this.fx.segment(_w, b.pos, 0.09, _c.setRGB(0.7, 2, 4), _c2.setRGB(0.05, 0.25, 0.9), 0.3, 0.8);
        else this.fx.segment(_w, b.pos, 0.22, _c.setRGB(3.2, 1.7, 0.55), _c2.setRGB(0.8, 0.12, 0.02), 0.5, 0.9);
      }
      if (b.life <= 0) this.bullets.splice(i, 1);
    }
  }

  private drawBullets(): void {
    const g = this.fx.glow;
    for (const b of this.bullets) {
      const rx = b.vel.x - b.base.x, ry = b.vel.y - b.base.y, rz = b.vel.z - b.base.z;
      if (b.drone) {
        g.draw(b.pos.x, b.pos.y, b.pos.z, rx, ry, rz, 0.32, 0.016, PK.Spark, 0.9, 2.6, 5);
        g.draw(b.pos.x, b.pos.y, b.pos.z, 0, 0, 0, 1.2, 0, PK.Glow, 0.2, 0.6, 1.4);
      } else {
        g.draw(b.pos.x, b.pos.y, b.pos.z, rx, ry, rz, 0.34, 0.014, PK.Spark, 5, 3, 1.2);
        g.draw(b.pos.x, b.pos.y, b.pos.z, 0, 0, 0, 1.3, 0, PK.Glow, 1.2, 0.6, 0.2);
      }
    }
  }

  // ------------------------------------------------------------------ torpedoes

  private fireTorpedo(): void {
    if (this.torpedoAmmo <= 0) {
      if (this.torpedoCd <= 0) {
        this.audio.beep(220, 0.1, 0.05);
        this.torpedoCd = 0.4;
      }
      return;
    }
    const cluster = this.torpedoMode === 'cluster';
    if (this.torpedoMode === 'volley') {
      this.fireVolley();
      return;
    }
    const cost = cluster ? 4 : 1;
    if (this.torpedoAmmo < cost) return;
    this.torpedoAmmo -= cost;
    this.torpedoCd = cluster ? 0.6 : 0.2;
    const names = ['wing-L-inner', 'wing-R-inner', 'wing-L-outer', 'wing-R-outer'];
    const name = names[this.pylon++ % names.length];
    const from = this.hardpoint(name, new THREE.Vector3());
    const side = name.includes('-L-') ? -1 : 1;
    const q = this.ship.group.quaternion;
    const vel = this.ship.velocity.clone().add(_v.set(side * 9, -16, -18).applyQuaternion(q));
    const target = this.aimTarget && this.targetAlive(this.aimTarget) ? this.aimTarget : null;
    this.spawnTorpedo(from, vel, q, target, this.aimPoint, cluster, false, 0.3);
    this.audio.weaponTorpedo();
    this.fx.puff(from, 3, 0.8, 6, 0.14, 1.2, _v.set(0, -1, 0).applyQuaternion(q), undefined, this.ship.velocity);
  }

  /** Six torpedoes at once, line abreast across the wingspan, converging on the target. */
  private fireVolley(): void {
    const n = Math.min(6, this.torpedoAmmo);
    if (n < 2) return;
    this.torpedoAmmo -= n;
    this.torpedoCd = 0.8;
    const q = this.ship.group.quaternion;
    const target = this.aimTarget && this.targetAlive(this.aimTarget) ? this.aimTarget : null;
    const names = ['wing-L-outer', 'wing-L-inner', 'wing-L-inner', 'wing-R-inner', 'wing-R-inner', 'wing-R-outer'];
    for (let k = 0; k < n; k++) {
      const x = (k - (n - 1) / 2) / ((n - 1) / 2); // -1..1 across the wing
      const from = this.hardpoint(names[k], new THREE.Vector3());
      from.add(_v.set(x * 0.6, -0.15, 0).applyQuaternion(q));
      const vel = this.ship.velocity.clone().add(_v.set(x * 14, -12, -22).applyQuaternion(q));
      const t = this.spawnTorpedo(from, vel, q, target, this.aimPoint, false, false, 0.22 + Math.abs(x) * 0.04);
      if (t) t.formation = new THREE.Vector3(x * 26, Math.abs(x) * 3 - 2, 0).applyQuaternion(q);
      this.fx.puff(from, 2, 0.6, 5, 0.12, 1, _v.set(0, -1, 0).applyQuaternion(q), undefined, this.ship.velocity);
    }
    this.audio.weaponTorpedo();
    this.audio.weaponSplit();
    this.fx.kick(this.ship.group.position, 4, 0.12, 0.02);
  }

  private spawnTorpedo(pos: THREE.Vector3, vel: THREE.Vector3, quat: THREE.Quaternion, target: Target | null, aim: THREE.Vector3, carrier: boolean, sub: boolean, ignite: number, mini = false): Torpedo | null {
    const slot = this.torpFree.pop();
    if (slot === undefined) return null;
    const t: Torpedo = {
      slot,
      pos: pos.clone(),
      vel: vel.clone(),
      quat: quat.clone(),
      age: 0,
      ignite,
      target,
      aim: aim.clone(),
      offset: new THREE.Vector3(),
      carrier,
      sub,
      startDist: Math.max(50, pos.distanceTo(target ? this.targetPoint(target, _w) : aim)),
      trail: 0,
      mini,
      spin: Math.random() * 6.28,
      last: pos.clone(),
      formation: null,
      helix: null,
    };
    this.torps.push(t);
    return t;
  }

  private freeTorpedo(t: Torpedo): void {
    _m.makeScale(0, 0, 0);
    this.torpHull.setMatrixAt(t.slot, _m);
    this.torpGlow.setMatrixAt(t.slot, _m);
    this.torpFree.push(t.slot);
  }

  private updateTorpedoes(dt: number): void {
    const shipSpeed = this.ship.velocity.length();
    for (let i = this.torps.length - 1; i >= 0; i--) {
      const t = this.torps[i];
      t.age += dt;
      const lit = t.age > t.ignite;
      if (t.target && !this.targetAlive(t.target)) t.target = null;
      const goal = t.target ? this.targetPoint(t.target, _w).add(t.offset) : _w.copy(t.aim).add(t.offset);
      if (t.formation) {
        // hold the line abreast, collapsing onto the target over the last stretch
        const k = THREE.MathUtils.clamp((goal.distanceTo(t.pos) - 40) / Math.max(120, t.startDist * 0.7), 0, 1);
        goal.addScaledVector(t.formation, k);
      }
      const toGoal = _u.copy(goal).sub(t.pos);
      const dist = toGoal.length();
      // cluster carrier: burst into submunitions on the approach
      if (t.carrier && lit && (dist < Math.max(160, t.startDist * 0.42) || t.age > 3.5)) {
        this.splitCarrier(t);
        this.freeTorpedo(t);
        this.torps.splice(i, 1);
        continue;
      }
      if (lit) {
        const speed = t.vel.length();
        const max = shipSpeed + (t.mini ? 900 : t.sub ? 1300 : 1100);
        const dir = _v.copy(t.vel).multiplyScalar(1 / Math.max(speed, 1e-3));
        if (dist > 1e-3) {
          toGoal.multiplyScalar(1 / dist);
          // turn toward the goal, faster when close
          const turn = (t.mini ? 5.5 : t.sub ? 4.5 : 3) * dt * (1 + 2 * Math.max(0, 1 - dist / 300));
          dir.lerp(toGoal, Math.min(1, turn)).normalize();
        }
        const ns = Math.min(max, speed + (t.mini ? 2200 : t.sub ? 2600 : 1900) * dt);
        t.vel.copy(dir).multiplyScalar(ns);
      }
      const step = t.vel.length() * dt;
      const dir = _v.copy(t.vel).normalize();
      // proximity fuse on the target rock, else contact
      let h = this.trace(t.pos, dir, step + 2, t.mini ? 0.8 : 1.2);
      if (!h && t.target && t.target.kind === 'rock' && t.pos.distanceTo(t.target.rock.pos) < t.target.rock.scale * 1.3 + 3) {
        h = { rock: t.target.rock, planet: null, t: 0, point: t.pos.clone(), normal: dir.clone().negate() };
      }
      if (h || t.age > 10) {
        const point = h ? h.point : t.pos;
        this.detonateTorpedo(t, point, h?.rock ?? null, h?.planet ?? null, h ? h.normal : null, dir);
        this.freeTorpedo(t);
        this.torps.splice(i, 1);
        continue;
      }
      t.pos.addScaledVector(t.vel, dt);
      // orientation follows velocity (relative to the ship while still drifting off the rail)
      const look = lit ? dir : _u.copy(t.vel).sub(this.ship.velocity).lengthSq() > 1 ? this.ship.forward : dir;
      _m.lookAt(t.pos, _u.copy(t.pos).add(look), UP);
      _q.setFromRotationMatrix(_m);
      t.quat.slerp(_q, lit ? 1 - Math.exp(-dt * 20) : 0.1);
      const sc = t.mini ? 0.45 : t.sub ? 0.7 : 1;
      _m.compose(t.pos, t.quat, _u.setScalar(sc));
      this.torpHull.setMatrixAt(t.slot, _m);
      this.torpGlow.setMatrixAt(t.slot, _m);
      // engine and trail
      const tail = _u.set(0, 0, 0.2).applyQuaternion(t.quat).multiplyScalar(sc).add(t.pos);
      if (lit && t.mini) this.missileTrail(t, tail, dt);
      else if (lit) this.quantumTrail(t, tail, sc);
      else {
        this.fx.glow.draw(tail.x, tail.y, tail.z, 0, 0, 0, 1.2, 0, PK.Glow, 0.6, 0.4, 0.3);
        if (t.age + dt > t.ignite) {
          this.fx.glare(tail, t.mini ? 1.2 : 2.2, t.mini ? _c.setRGB(2.4, 1.6, 1) : _c.setRGB(1.4, 2, 3), 0.1);
        }
        t.last.copy(tail);
      }
    }
    this.torpHull.instanceMatrix.needsUpdate = true;
    this.torpGlow.instanceMatrix.needsUpdate = true;
  }

  /**
   * The torpedo's quantum wake: a hot cyan filament, a soft violet sheath around it, and two
   * helical strands of light twisting along the path and slowly unravelling.
   */
  private quantumTrail(t: Torpedo, tail: THREE.Vector3, sc: number): void {
    const g = this.fx.glow;
    const flick = 0.85 + Math.random() * 0.3;
    g.draw(tail.x, tail.y, tail.z, 0, 0, 0, 5 * sc * flick, 0, PK.Glow, 0.9, 1.5, 3.2);
    g.draw(tail.x, tail.y, tail.z, 0, 0, 0, 1.5 * sc, 0, PK.Glow, 5, 6, 7);
    if (t.last.distanceToSquared(tail) > 1e-4) {
      this.fx.segment(t.last, tail, 0.3 * sc, _c.setRGB(3.2, 4.4, 6), _c2.setRGB(0.5, 0.15, 1.6), 0.9, 1);
      this.fx.segment(t.last, tail, 1.7 * sc, _c.setRGB(0.55, 0.3, 1.5), _c2.setRGB(0.12, 0.02, 0.35), 1.3, 0.4);
    }
    // basis around the flight direction
    const dir = _w.copy(t.vel).normalize();
    const ax = _tmpA.crossVectors(dir, UP);
    if (ax.lengthSq() < 1e-4) ax.set(1, 0, 0);
    ax.normalize();
    const ay = _tmpB.crossVectors(ax, dir);
    // the strands: continuous lines twisting round the path (one wavelength every ~26 units),
    // starting a moment after ignition so they don't burst in the camera's face
    const len = t.last.distanceTo(tail);
    const n = Math.min(10, Math.max(2, Math.round(len / 3.5)));
    const R = 0.9 * sc;
    const live = t.age > t.ignite + 0.12;
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      const px = t.last.x + (tail.x - t.last.x) * f, py = t.last.y + (tail.y - t.last.y) * f, pz = t.last.z + (tail.z - t.last.z) * f;
      const ph = t.spin + (len * f * Math.PI * 2) / 26;
      for (let s = 0; s < 2; s++) {
        const a = ph + s * Math.PI;
        const ca = Math.cos(a), sa = Math.sin(a);
        _tmpC.set(px + (ax.x * ca + ay.x * sa) * R, py + (ax.y * ca + ay.y * sa) * R, pz + (ax.z * ca + ay.z * sa) * R);
        if (live && t.helix) {
          const cyan = s === 0;
          this.fx.segment(t.helix[s], _tmpC, 0.16 * sc, cyan ? _c.setRGB(0.9, 2.8, 4.6) : _c.setRGB(2.8, 0.7, 4.2), _c2.setRGB(0.2, 0.05, 0.8), 0.85, 0.9);
        }
        if (!t.helix) t.helix = [new THREE.Vector3(), new THREE.Vector3()];
        t.helix[s].copy(_tmpC);
      }
      // stray quantum glints that blink in the wake
      if (live && Math.random() < 0.03) g.emit({ x: px + rnd(-1.5, 1.5) * sc, y: py + rnd(-1.5, 1.5) * sc, z: pz + rnd(-1.5, 1.5) * sc, vx: rnd(-3, 3), vy: rnd(-3, 3), vz: rnd(-3, 3), life: rnd(0.15, 0.35), size: rnd(0.25, 0.5) * sc, size1: 0, r: 4, g: 4.5, b: 6, kind: PK.Glow, fadeIn: 0.05 });
    }
    t.spin += (len * Math.PI * 2) / 26;
    if (Math.random() < 0.15) this.fx.smoke.emit({ x: tail.x, y: tail.y, z: tail.z, vx: rnd(-2, 2), vy: rnd(-2, 2), vz: rnd(-2, 2), life: rnd(1.2, 2), size: 0.8 * sc, size1: 3 * sc, r: 0.25, g: 0.25, b: 0.32, alpha: 0.18, kind: PK.Smoke, drag: 1.5 });
    t.last.copy(tail);
  }

  /** A drone missile's rocket plume: hot line, flame and a smoke ribbon. */
  private missileTrail(t: Torpedo, tail: THREE.Vector3, dt: number): void {
    const g = this.fx.glow;
    g.draw(tail.x, tail.y, tail.z, 0, 0, 0, 2.2 * (0.8 + Math.random() * 0.4), 0, PK.Glow, 2.6, 1.6, 0.8);
    g.draw(tail.x, tail.y, tail.z, 0, 0, 0, 0.7, 0, PK.Glow, 6, 5, 3.5);
    if (t.last.distanceToSquared(tail) > 1e-4) this.fx.segment(t.last, tail, 0.16, _c.setRGB(3.6, 2, 0.7), _c2.setRGB(0.7, 0.12, 0.02), 0.35, 1);
    t.trail += dt * 45;
    while (t.trail >= 1) {
      t.trail -= 1;
      const f = Math.random();
      const px = tail.x - t.vel.x * dt * f, py = tail.y - t.vel.y * dt * f, pz = tail.z - t.vel.z * dt * f;
      g.emit({ x: px, y: py, z: pz, vx: rnd(-2, 2), vy: rnd(-2, 2), vz: rnd(-2, 2), life: 0.16, size: 0.6, size1: 0.2, r: 3.6, g: 1.6, b: 0.5, r1: 1, g1: 0.2, b1: 0, kind: PK.Fire, fadeIn: 0.01 });
      if (Math.random() < 0.6) this.fx.smoke.emit({ x: px, y: py, z: pz, vx: rnd(-1.5, 1.5), vy: rnd(-1.5, 1.5), vz: rnd(-1.5, 1.5), life: rnd(1.2, 2.2), size: 0.5, size1: 2.6, r: 0.34, g: 0.33, b: 0.33, alpha: 0.3, kind: PK.Smoke, drag: 1.5 });
    }
    t.last.copy(tail);
  }

  /** A drone looses a mini missile at its target. */
  private droneMissile(from: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3): void {
    const target: Target | null = this.droneRock && this.droneRock.alive ? { kind: 'rock', rock: this.droneRock } : null;
    _m.lookAt(from, _w.copy(from).add(dir), UP);
    _q.setFromRotationMatrix(_m);
    const v = vel.clone().addScaledVector(dir, 60).add(_w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(20));
    const aim = _u.copy(from).addScaledVector(dir, 400);
    const t = this.spawnTorpedo(from, v, _q, target, aim, false, true, 0.12, true);
    if (t && target && target.kind === 'rock') t.offset.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(target.rock.scale * 0.4);
    this.fx.glare(from, 1.4, _c.setRGB(3, 2, 1.2), 0.08);
    this.fx.puff(from, 2, 0.4, 3, 0.1, 0.9, dir.clone().negate(), undefined, vel);
    this.audio.weaponDroneLaunch();
  }

  private splitCarrier(t: Torpedo): void {
    const n = 8;
    const dir = _v.copy(t.vel).normalize();
    const side = _u.crossVectors(dir, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, dir);
    const spread = t.target && t.target.kind === 'rock' ? Math.max(4, t.target.rock.scale * 0.9) : 30;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const out = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      const v = t.vel.clone().multiplyScalar(0.75).addScaledVector(out, rnd(90, 150));
      const before = this.torps.length;
      this.spawnTorpedo(t.pos, v, t.quat, t.target, t.aim, false, true, rnd(0.08, 0.3));
      if (this.torps.length > before) this.torps[this.torps.length - 1].offset.copy(out).multiplyScalar(spread * rnd(0.2, 1));
    }
    this.fx.glare(t.pos, 9, _c.setRGB(3, 2.4, 1.6), 0.12);
    this.fx.sparks(t.pos, 30, null, 1, 120, _c.setRGB(3, 2, 1), 0.5, t.vel);
    this.fx.waves.spawn(t.pos, 22, 0.35, _c.setRGB(1.6, 1.4, 1.2), dir.clone());
    this.audio.weaponSplit();
  }

  private detonateTorpedo(t: Torpedo, p: THREE.Vector3, rock: Rock | null, planet: Planet | null, normal: THREE.Vector3 | null, dir: THREE.Vector3): void {
    if (t.mini) {
      if (planet && normal) {
        const s = this.planetScale(p, 3);
        this.fx.planetHit(p, normal, s * 0.6);
        return;
      }
      this.fx.explosion(p, 5, { normal: null, base: rock ? rock.drift : undefined, smoke: 0.8, shake: 0.12 });
      if (rock) this.rockDamage(rock, 140, p, dir.clone().multiplyScalar(70), 0.5, 1.1);
      this.splash(p, 14, 60, 50, 0.4, rock ?? undefined);
      this.audio.weaponExplosion(0.4, this.distFactor(p));
      return;
    }
    const size = t.sub ? 8 : 15;
    if (planet && normal) {
      const s = this.planetScale(p, size * 0.8);
      planet.impact(p, Math.max(planet.radius * 0.012, s * 1.6), t.sub ? 0.7 : 1.1);
      this.fx.planetHit(p, normal, s);
      this.fx.kick(p, s, 0.2, 0.08);
      this.audio.weaponExplosion(0.7, this.distFactor(p));
      this.hitPulse = 1;
      return;
    }
    const base = rock ? rock.drift : undefined;
    this.fx.explosion(p, size, { normal: null, base, smoke: rock ? 1.4 : 0.6 });
    if (rock) {
      this.fx.chunks(p, t.sub ? 4 : 8, Math.max(0.3, rock.scale * 0.12), 25 + rock.scale * 2, 1.3, rock.color, normal, rock.drift);
      this.rockDamage(rock, t.sub ? 320 : 950, p, dir.clone().multiplyScalar(t.sub ? 160 : 380), t.sub ? 0.7 : 1.2, 1.3);
    }
    this.splash(p, t.sub ? 26 : 48, t.sub ? 160 : 480, t.sub ? 120 : 260, 0.6, rock ?? undefined);
    this.audio.weaponExplosion(t.sub ? 0.6 : 1.1, this.distFactor(p));
  }

  // ------------------------------------------------------------------ lance beam

  private updateBeam(dt: number, firing: boolean): void {
    // heat bookkeeping
    if (this.beamOverheat) {
      this.beamHeat = Math.max(0, this.beamHeat - dt * 0.3);
      if (this.beamHeat < 0.25) this.beamOverheat = false;
    }
    const can = firing && !this.beamOverheat;
    this.beamCharge = can ? Math.min(1, this.beamCharge + dt / 0.35) : Math.max(0, this.beamCharge - dt / 0.15);
    const muzzle = this.hardpoint('dorsal-turret', _u).clone().add(_v.set(0, 0.35, 0).applyQuaternion(this.ship.group.quaternion));
    const sv = this.ship.velocity;
    if (!can || this.beamCharge < 1) {
      if (this.beamOn) {
        this.audio.weaponBeam(0);
        this.beamOn = false;
      }
      if (!firing || this.beamOverheat) this.beamHeat = Math.max(0, this.beamHeat - dt * (this.beamOverheat ? 0 : 0.18));
      this.beam.set(muzzle, muzzle, 0, this.time);
      this.beamLight.intensity *= Math.exp(-dt * 20);
      if (this.beamCharge > 0.02 && can) {
        // charging: energy drawn into the emitter
        const c = this.beamCharge;
        this.fx.glow.draw(muzzle.x, muzzle.y, muzzle.z, 0, 0, 0, 1 + c * 4, 0, PK.Glow, 1 * c, 2 * c, 4 * c);
        for (let k = 0; k < 3; k++) {
          _w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(3, 6));
          this.fx.glow.emit({ x: muzzle.x + _w.x, y: muzzle.y + _w.y, z: muzzle.z + _w.z, vx: sv.x - _w.x * 7, vy: sv.y - _w.y * 7, vz: sv.z - _w.z * 7, life: 0.14, size: 0.08, r: 1.5, g: 3, b: 5, kind: PK.Spark, stretch: 0.03, fadeIn: 0.01 });
        }
        this.audio.weaponBeamCharge(c);
      }
      return;
    }
    if (!this.beamOn) {
      this.beamOn = true;
      this.fx.waves.spawn(muzzle, 8, 0.3, _c.setRGB(1.5, 2.4, 3.5), null);
    }
    this.beamHeat = Math.min(1, this.beamHeat + dt / 6.5);
    if (this.beamHeat >= 1) {
      this.beamOverheat = true;
      this.audio.alert();
    }
    // hitscan from the emitter to whatever is under the cross
    const dir = _v.copy(this.aimPoint).sub(muzzle).normalize();
    if (dir.dot(this.ship.forward) < 0.3) dir.copy(this.aimDir);
    const range = 14000;
    const h = this.trace(muzzle, dir, range, 0);
    const end = h ? h.point : _w.copy(muzzle).addScaledVector(dir, range);
    const flick = 0.85 + 0.15 * Math.sin(this.time * 90) + rnd(-0.05, 0.05);
    this.beam.set(muzzle, end, flick * (0.9 + this.beamCharge * 0.1), this.time, 1.6);
    this.audio.weaponBeam(1);
    this.fx.shake = Math.max(this.fx.shake, 0.12);
    // emitter flare
    this.fx.glow.draw(muzzle.x, muzzle.y, muzzle.z, 0, 0, 0, 5 * flick, 0, PK.Glow, 1.6, 2.8, 4.5);
    this.fx.glow.draw(muzzle.x, muzzle.y, muzzle.z, 0, 0, 0, 1.6, 0, PK.Glow, 6, 6, 6);
    this.beamSpiral(muzzle, end, dir, dt);
    if (!h) {
      this.beamLight.intensity *= Math.exp(-dt * 20);
      return;
    }
    const p = h.point;
    const n = h.normal;
    this.beamLight.position.copy(p).addScaledVector(n, 3);
    if (h.rock) {
      const r = h.rock;
      this.beamLight.intensity = 2500 * flick;
      // white-hot spot, molten spray, sparks raking off the surface, smoke boiling off
      this.fx.glow.draw(p.x, p.y, p.z, 0, 0, 0, 7 * flick, 0, PK.Glow, 3, 3.6, 4.4);
      this.fx.glow.draw(p.x, p.y, p.z, 0, 0, 0, 2.2, 0, PK.Glow, 8, 7, 6);
      this.fx.sparks(p, 6, n, 0.9, 120, _c.setRGB(3.6, 2.0, 0.8), 0.6, r.drift);
      this.fx.glow.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * 12 + r.drift.x, vy: n.y * 12 + r.drift.y, vz: n.z * 12 + r.drift.z, life: 0.5, size: 1.6, size1: 3.5, r: 4, g: 1.8, b: 0.5, r1: 1, g1: 0.15, b1: 0, kind: PK.Fire, drag: 2 });
      if (Math.random() < 0.5) this.fx.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * 10 + rnd(-3, 3) + r.drift.x, vy: n.y * 10 + rnd(-3, 3) + r.drift.y, vz: n.z * 10 + rnd(-3, 3) + r.drift.z, life: 3, size: 1.5, size1: 7, r: 0.16, g: 0.15, b: 0.14, alpha: 0.6, kind: PK.Smoke, drag: 0.8 });
      if (Math.random() < dt * 6) this.fx.chunks(p, 1, 0.25, 30, 1.5, r.color, n, r.drift);
      this.rockDamage(r, 560 * dt, p, dir.clone().multiplyScalar(30 * dt), 1.7 * dt, 1.2);
      // impact corona: pulses of plasma rolling out across the surface
      this.beamPulse -= dt;
      if (this.beamPulse <= 0) {
        this.beamPulse = 0.11;
        this.fx.plasmaRing(p, 18, 22 + r.scale * 0.8, 0.55, _c.setRGB(1.6, 2.6, 4.2), r.drift, n);
      }
    } else if (h.planet) {
      const s = this.planetScale(p, 10);
      this.beamLight.intensity = 0;
      this.fx.glow.draw(p.x, p.y, p.z, 0, 0, 0, s * 3 * flick, 0, PK.Glow, 3, 2.6, 2.4);
      this.beamScar -= dt;
      if (this.beamScar <= 0) {
        this.beamScar = 0.12;
        h.planet.impact(p, Math.max(h.planet.radius * 0.008, s * 0.5), 0.8);
        for (let k = 0; k < 3; k++) {
          _w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(0.5).add(n).normalize().multiplyScalar(s * rnd(0.6, 1.6));
          this.fx.glow.emit({ x: p.x, y: p.y, z: p.z, vx: _w.x, vy: _w.y, vz: _w.z, life: rnd(1, 2), size: s * 0.6, size1: s * 1.6, r: 4.5, g: 2, b: 0.6, r1: 0.8, g1: 0.1, b1: 0, kind: PK.Fire, drag: 0.6 });
        }
        this.fx.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * s, vy: n.y * s, vz: n.z * s, life: 7, size: s, size1: s * 4, r: 0.12, g: 0.11, b: 0.1, alpha: 0.5, kind: PK.Smoke, drag: 0.3 });
      }
      this.hitPulse = Math.max(this.hitPulse, 0.6);
    }
  }

  /** Energy coiling around the lance: beads on a double helix streaming out along it. */
  private beamSpiral(a: THREE.Vector3, b: THREE.Vector3, dir: THREE.Vector3, dt: number): void {
    const len = Math.min(a.distanceTo(b), 900);
    const ax = _tmpA.crossVectors(dir, UP);
    if (ax.lengthSq() < 1e-4) ax.set(1, 0, 0);
    ax.normalize();
    const ay = _tmpB.crossVectors(ax, dir);
    const sv = this.ship.velocity;
    const n = Math.round(Math.min(60, 900 * dt));
    for (let k = 0; k < n; k++) {
      // denser near the emitter where it's seen up close
      const s = len * Math.pow(Math.random(), 1.8);
      const R = 0.5 + s * 0.004;
      const ph = s * 0.12 - this.time * 26 + (k & 1) * Math.PI;
      const c = Math.cos(ph), si = Math.sin(ph);
      const ox = ax.x * c + ay.x * si, oy = ax.y * c + ay.y * si, oz = ax.z * c + ay.z * si;
      const hot = k & 1;
      this.fx.glow.emit({ x: a.x + dir.x * s + ox * R, y: a.y + dir.y * s + oy * R, z: a.z + dir.z * s + oz * R, vx: sv.x + dir.x * 260 + ox * 6, vy: sv.y + dir.y * 260 + oy * 6, vz: sv.z + dir.z * 260 + oz * 6, life: rnd(0.12, 0.24), size: 0.22 + s * 0.0016, size1: 0.05, r: hot ? 3.5 : 1, g: hot ? 3.8 : 2.4, b: hot ? 5 : 5, kind: PK.Spark, stretch: 0.012, fadeIn: 0.01 });
    }
  }

  // ------------------------------------------------------------------ railgun

  private updateRail(dt: number, active: boolean, fire: boolean, released: boolean): void {
    this.railFlash = Math.max(0, this.railFlash - dt / 0.35);
    this.rail.set(this.railA, this.railB, this.railFlash * this.railFlash * 1.6, this.time, 1.2 + (1 - this.railFlash) * 3);
    if (!active) {
      if (this.railCharge > 0) this.audio.weaponRailCharge(0);
      this.railCharge = 0;
      this.railHold = 0;
      return;
    }
    if (fire) {
      this.railCharge = Math.min(1, this.railCharge + dt / 1.1);
      this.audio.weaponRailCharge(this.railCharge);
      // arcs crawling along the rails toward the muzzle
      const q = this.ship.group.quaternion;
      const c = this.railCharge;
      for (let k = 0; k < 2 + c * 4; k++) {
        const z = rnd(-6.5, 1.5);
        const s = Math.random() < 0.5 ? -1 : 1;
        _w.set(s * rnd(0.3, 0.6), rnd(0.1, 0.5), z).applyQuaternion(q).add(this.ship.group.position);
        _u.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(30 + c * 60).add(this.ship.velocity);
        this.fx.glow.emit({ x: _w.x, y: _w.y, z: _w.z, vx: _u.x, vy: _u.y, vz: _u.z, life: 0.07, size: 0.05 + c * 0.05, r: 1.5, g: 2.6, b: 5, kind: PK.Spark, stretch: 0.04, fadeIn: 0.01 });
      }
      const nose = _w.set(0, -0.05, -7.6).applyQuaternion(q).add(this.ship.group.position);
      this.fx.glow.draw(nose.x, nose.y, nose.z, 0, 0, 0, 1 + c * 5, 0, PK.Glow, 1 * c, 1.8 * c, 4 * c);
      this.fx.shake = Math.max(this.fx.shake, c * 0.1);
      if (this.railCharge >= 1) this.railHold += dt;
      if (this.railHold > 0.25) this.fireRail(1);
    } else if (released && this.railCharge > 0.25) {
      this.fireRail(this.railCharge);
    } else {
      if (this.railCharge > 0) this.audio.weaponRailCharge(0);
      this.railCharge = 0;
      this.railHold = 0;
    }
  }

  private fireRail(power: number): void {
    this.railCharge = 0;
    this.railHold = 0;
    this.audio.weaponRailCharge(0);
    const q = this.ship.group.quaternion;
    const muzzle = _w.set(0, -0.05, -7.6).applyQuaternion(q).add(this.ship.group.position).clone();
    const dir = _v.copy(this.aimPoint).sub(muzzle).normalize();
    if (dir.dot(this.ship.forward) < 0.6) dir.copy(this.aimDir);
    const D = dir.clone();
    const range = 22000;
    // pierce through up to six rocks
    const skip = new Set<Rock>();
    let end = muzzle.clone().addScaledVector(D, range);
    for (let k = 0; k < 6; k++) {
      const r = this.universe.asteroids.raycast(muzzle, D, range, null, 0.5, skip);
      if (!r) break;
      skip.add(r.rock);
      const p = r.point.clone();
      // entry blast and an exit cone of molten spray out the far side
      this.fx.glare(p, r.rock.scale * 1.4 + 4, _c.setRGB(3, 3.2, 4), 0.15);
      this.fx.sparks(p, 40, r.normal, 0.8, 220, _c.setRGB(2.5, 3, 5), 0.7, r.rock.drift);
      const exit = r.rock.pos.clone().addScaledVector(D, r.rock.scale);
      this.fx.sparks(exit, 60, D, 0.35, 420, _c.setRGB(4, 2.4, 1.0), 0.9, r.rock.drift);
      this.fx.fireball(exit, 10, r.rock.scale * 0.6 + 2, 60, 0.7, r.rock.drift);
      this.fx.chunks(exit, 6, Math.max(0.3, r.rock.scale * 0.14), 90, 1.6, r.rock.color, D, r.rock.drift);
      this.rockDamage(r.rock, 3600 * power, p, D.clone().multiplyScalar(900 * power), 1.6 * power, 1.6);
    }
    for (const p of this.universe.planets) {
      const t = p.intersect(muzzle, D, range);
      if (t >= 0 && t < muzzle.distanceTo(end)) {
        end = muzzle.clone().addScaledVector(D, t);
        const n = end.clone().sub(p.position).normalize();
        const s = this.planetScale(end, 30);
        p.impact(end, Math.max(p.radius * 0.015, s * 0.7), 1.3 * power);
        this.fx.planetHit(end, n, s);
        this.audio.weaponExplosion(0.9, this.distFactor(end));
      }
    }
    this.railA.copy(muzzle);
    this.railB.copy(end);
    this.railFlash = 1;
    this.ions.push({ a: muzzle.clone(), b: end.clone(), age: 0, power });
    // muzzle shock rings along the line of fire, the ship kicked back
    for (let k = 0; k < 3; k++) this.fx.waves.spawn(muzzle.clone().addScaledVector(D, 6 + k * 14), 2.5 + k * 1.5, 0.3 + k * 0.08, _c.setRGB(1.0, 1.3, 2.2), D);
    this.fx.glare(muzzle, 7, _c.setRGB(2.4, 2.8, 4), 0.12);
    this.fx.light(muzzle.clone().addScaledVector(D, 12), _c.setRGB(0.6, 0.75, 1), 9, 0.3);
    this.fx.shake = Math.max(this.fx.shake, 1.1 * power);
    this.fx.flash = Math.max(this.fx.flash, 0.1 * power);
    this.fx.flashColor.setRGB(0.7, 0.85, 1);
    this.fx.aberration = Math.max(this.fx.aberration, 0.006 * power);
    this.onRecoil(power);
    this.audio.weaponRail(power);
  }

  private updateIons(dt: number): void {
    for (let i = this.ions.length - 1; i >= 0; i--) {
      const ion = this.ions[i];
      if (ion.age === 0) {
        // ionised channel: a twisting helix of light left hanging along the path
        const len = ion.a.distanceTo(ion.b);
        const dir = _v.copy(ion.b).sub(ion.a).normalize();
        const side = _u.crossVectors(dir, UP);
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
        side.normalize();
        const up = _w.crossVectors(side, dir);
        const n = Math.min(700, Math.floor(len / 2.5));
        const stepL = Math.min(len, 1800) / n;
        for (let k = 0; k < n; k++) {
          const d = k * stepL;
          const a = d * 0.35;
          const rad = 0.5 + d * 0.0015;
          const ox = Math.cos(a) * rad, oy = Math.sin(a) * rad;
          const x = ion.a.x + dir.x * d + side.x * ox + up.x * oy;
          const y = ion.a.y + dir.y * d + side.y * ox + up.y * oy;
          const z = ion.a.z + dir.z * d + side.z * ox + up.z * oy;
          const fade = 1 - d / 1900;
          this.fx.glow.emit({ x, y, z, vx: (side.x * ox + up.x * oy) * 1.5, vy: (side.y * ox + up.y * oy) * 1.5, vz: (side.z * ox + up.z * oy) * 1.5, life: rnd(1.0, 2.2) * fade + 0.3, size: 0.35 + d * 0.0012, size1: 0.9, r: 0.5 * ion.power, g: 0.9 * ion.power, b: 2.2 * ion.power, kind: PK.Glow, fadeIn: 0.01 });
          if (k % 6 === 0 && d < 400) this.fx.smoke.emit({ x, y, z, vx: rnd(-1, 1), vy: rnd(-1, 1), vz: rnd(-1, 1), life: 2.5, size: 0.8, size1: 3.5, r: 0.25, g: 0.27, b: 0.32, alpha: 0.25, kind: PK.Smoke, drag: 1 });
        }
      }
      ion.age += dt;
      if (ion.age > 0.1) this.ions.splice(i, 1);
    }
  }

  // ------------------------------------------------------------------ drones

  private deployDrones(): void {
    const s = this.ship;
    if (!this.drones.deployed) {
      this.drones.launch(s.group.position, s.group.quaternion, s.velocity);
      this.audio.weaponDroneLaunch();
    }
    const t = this.aimTarget;
    if (t && t.kind === 'rock') {
      const rock = t.rock;
      this.drones.target = { pos: rock.pos, radius: rock.scale, alive: () => rock.alive };
      this.droneAnchor = rock.pos;
      this.droneRock = rock;
      this.drones.sortieTime = 0;
      this.audio.beep(1320, 0.08, 0.05);
    }
  }

  /** When the drones' rock dies, send them at the next one nearby. */
  private retargetDrones(at: THREE.Vector3): void {
    if (!this.drones.deployed) return;
    let best: Rock | null = null;
    let bd = 700;
    for (const r of this.universe.asteroids.rocks) {
      if (!r.alive) continue;
      const d = r.pos.distanceTo(at);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    if (best) {
      const rock = best;
      this.drones.target = { pos: rock.pos, radius: rock.scale, alive: () => rock.alive };
      this.droneAnchor = rock.pos;
      this.droneRock = rock;
    } else {
      this.droneAnchor = null;
      this.droneRock = null;
    }
  }

  // ------------------------------------------------------------------ singularity

  private fireSingularity(): void {
    if (this.singCd > 0) {
      this.audio.beep(220, 0.1, 0.05);
      return;
    }
    this.singCd = 9;
    const muzzle = this.hardpoint('dorsal-turret', new THREE.Vector3()).add(_v.set(0, 1.2, -2).applyQuaternion(this.ship.group.quaternion));
    const dir = _v.copy(this.aimPoint).sub(muzzle).normalize();
    if (dir.dot(this.ship.forward) < 0.5) dir.copy(this.aimDir);
    const dist = muzzle.distanceTo(this.aimPoint);
    const speed = 700;
    this.orbs.push({ pos: muzzle, vel: dir.clone().multiplyScalar(speed).add(this.ship.velocity), age: 0, fuse: Math.min(2.6, Math.max(0.5, dist / speed)) });
    this.fx.waves.spawn(muzzle, 10, 0.4, _c.setRGB(1.6, 0.9, 2.6), null);
    this.audio.weaponSingularityLaunch();
  }

  private updateOrbs(dt: number): void {
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      o.age += dt;
      const step = o.vel.length() * dt;
      const dir = _v.copy(o.vel).normalize();
      const h = this.trace(o.pos, dir, step, 2);
      if (h || o.age >= o.fuse) {
        const p = h ? h.point.clone().addScaledVector(h.normal, h.planet ? 0 : 4) : o.pos.clone();
        this.openWell(p, h?.planet ?? null);
        this.orbs.splice(i, 1);
        continue;
      }
      o.pos.addScaledVector(o.vel, dt);
      const p = o.pos;
      const pulse = 0.8 + 0.2 * Math.sin(this.time * 30);
      this.fx.smoke.draw(p.x, p.y, p.z, 0, 0, 0, 1.6, 0, PK.Void, 0, 0, 0, 1);
      this.fx.glow.draw(p.x, p.y, p.z, 0, 0, 0, 5 * pulse, 0, PK.Glow, 1.4, 0.7, 2.8);
      this.fx.glow.emit({ x: p.x, y: p.y, z: p.z, vx: rnd(-6, 6), vy: rnd(-6, 6), vz: rnd(-6, 6), life: 0.6, size: 1.2, size1: 0.2, r: 1.2, g: 0.5, b: 2.4, kind: PK.Glow });
    }
  }

  private openWell(p: THREE.Vector3, planet: Planet | null): void {
    const attractor: Attractor = { pos: p.clone(), strength: 0, radius: 420 };
    this.wells.push({ pos: p.clone(), age: 0, life: 5.5, attractor, planet });
    this.fx.glow.attractors = this.fx.smoke.attractors = this.fx.debris.attractors = this.wells.map((w) => w.attractor);
    this.fx.glare(p, 30, _c.setRGB(2.5, 1.6, 4), 0.25);
    this.fx.waves.spawn(p, 60, 0.7, _c.setRGB(1.4, 0.8, 2.4), null);
    this.fx.kick(p, 20, 0.5, 0.12, _c.setRGB(0.8, 0.6, 1));
    if (planet) {
      const s = this.planetScale(p, 30);
      planet.impact(p, Math.max(planet.radius * 0.03, s), 1.5);
    }
    this.audio.weaponSingularity();
  }

  private updateWells(dt: number): void {
    let maxLens = 0;
    for (let i = this.wells.length - 1; i >= 0; i--) {
      const w = this.wells[i];
      w.age += dt;
      const t = w.age / w.life;
      // grow, hold, then collapse
      const grow = Math.min(1, w.age / 0.6);
      const collapse = t > 0.9 ? 1 + (t - 0.9) * 30 : 1;
      const strength = 9000 * grow * collapse;
      w.attractor.strength = strength;
      const p = w.pos;
      // rocks: dragged in, crushed at the core
      for (const rock of this.universe.asteroids.within(p, w.attractor.radius, this.near).slice()) {
        if (!rock.alive) continue;
        const to = _v.copy(p).sub(rock.pos);
        const d = to.length() + 1e-3;
        const mass = Math.max(1, Math.pow(rock.scale, 1.4) * 0.25);
        rock.drift.addScaledVector(to, ((strength / (d + 30)) * dt) / d / mass);
        rock.spin = Math.min(5, rock.spin + dt * 0.6);
        rock.heat = Math.min(1.5, rock.heat + dt * 0.25 * (1 - d / w.attractor.radius));
        if (d < 10 + rock.scale * 0.6) {
          const b = this.universe.asteroids.breakUp(rock, to.multiplyScalar(-0.1), false);
          this.fx.rockBurst(b, _w.set(0, 0, 0), 0.6);
          this.killPulse = 1;
          this.audio.weaponExplosion(0.6, this.distFactor(b.pos));
        }
      }
      // the hole itself: a black disc ringed with light, fed by a spiralling disc of matter
      const core = (6 + 6 * grow) * (t > 0.9 ? Math.max(0.05, 1 - (t - 0.9) * 10) : 1);
      this.fx.smoke.draw(p.x, p.y, p.z, 0, 0, 0, core, 0, PK.Void, 0, 0, 0, 1);
      const ring = 0.85 + 0.15 * Math.sin(this.time * 18);
      this.fx.glow.draw(p.x, p.y, p.z, 0, 0, 0, core * 2.4, 0, PK.Glow, 0.9 * ring, 0.55 * ring, 1.8 * ring);
      const camDir = _u.copy(this.camera.position).sub(p).normalize();
      const s1 = _w.crossVectors(camDir, UP).normalize();
      const s2 = new THREE.Vector3().crossVectors(s1, camDir);
      // matter disc tilted toward the camera
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = rnd(30, 110);
        const ex = Math.cos(a) * r, ey = Math.sin(a) * r * 0.35;
        const px = p.x + s1.x * ex + s2.x * ey, py = p.y + s1.y * ex + s2.y * ey, pz = p.z + s1.z * ex + s2.z * ey;
        const tv = Math.sqrt(strength / (r + 15)) * 0.9;
        const tx = (-Math.sin(a) * s1.x + Math.cos(a) * 0.35 * s2.x) * tv;
        const ty = (-Math.sin(a) * s1.y + Math.cos(a) * 0.35 * s2.y) * tv;
        const tz = (-Math.sin(a) * s1.z + Math.cos(a) * 0.35 * s2.z) * tv;
        const hot = 1 - r / 120;
        this.fx.glow.emit({ x: px, y: py, z: pz, vx: tx, vy: ty, vz: tz, life: 2.5, size: rnd(0.3, 0.9), r: 1.2 + hot * 2.5, g: 0.6 + hot * 1.5, b: 2.2 + hot, kind: PK.Spark, stretch: 0.04, fadeIn: 0.1 });
      }
      maxLens = Math.max(maxLens, grow * (t > 0.9 ? Math.max(0, 1 - (t - 0.9) * 10) : 1));
      this.lens.set(p.x, p.y, p.z, maxLens);
      if (w.age >= w.life) {
        // collapse: the hole evaporates in a flash and a shell of light
        this.fx.explosion(p, 26, { color: _c.setRGB(0.8, 0.6, 1.2), shake: 1.2, smoke: 0.4 });
        this.fx.waves.spawn(p, 340, 1.6, _c.setRGB(1.6, 1.2, 2.4), null);
        this.fx.flash = Math.max(this.fx.flash, 0.35 * this.distFactor(p) * 2);
        this.fx.flashColor.setRGB(0.85, 0.75, 1);
        this.splash(p, 120, 900, 500, 1);
        this.wells.splice(i, 1);
        this.fx.glow.attractors = this.fx.smoke.attractors = this.fx.debris.attractors = this.wells.map((x) => x.attractor);
        this.audio.weaponExplosion(1.5, this.distFactor(p));
      }
    }
    if (this.wells.length === 0) this.lens.w = 0;
  }

  dispose(): void {
    this.fx.dispose();
    this.drones.dispose();
    this.torpGeo.hull.dispose();
    this.torpGeo.glow.dispose();
    for (const m of this.torpMats) m.dispose();
    this.torpHull.dispose();
    this.torpGlow.dispose();
    this.beam.dispose();
    this.rail.dispose();
  }
}
