import * as THREE from 'three';
import { buildShipModel, type ShipModelParts } from './ShipModel';
import { EngineFlame } from './EngineFlame';
import { EngineExhaust } from './EngineExhaust';
import { ChargeField } from './ChargeField';
import { damp } from '../utils/math';

/**
 * The player spacecraft: pose (group), visual model with banking, engine
 * plumes, continuous plasma wake, warp-charge field and engine light.
 * Motion is driven externally (FlightController / Autopilot / sequence).
 */
export class Ship {
  readonly group = new THREE.Group();
  /** Visual-only rotation offsets (bank/pitch wobble) live here. */
  readonly body = new THREE.Group();
  readonly exhaust: EngineExhaust;
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);

  throttle = 0.3;
  charge = 0;
  warp = 0;
  bank = 0;
  pitchLean = 0;

  private readonly parts: ShipModelParts;
  private readonly flames: EngineFlame[] = [];
  private readonly charger = new ChargeField();
  private readonly light: THREE.PointLight;
  private readonly nozzleWorld: THREE.Vector3[] = [];
  private readonly tmp = new THREE.Vector3();
  private visualBank = 0;
  private visualPitch = 0;
  private readonly baseStrip = new THREE.Color();
  private readonly baseNozzle = new THREE.Color();
  private trailIntensity = 1;

  constructor() {
    this.parts = buildShipModel();
    this.body.add(this.parts.root);
    this.group.add(this.body);
    this.group.name = 'Ship';
    this.baseStrip.copy(this.parts.stripMaterial.color);
    this.baseNozzle.copy(this.parts.nozzleGlowMaterial.color);
    this.exhaust = new EngineExhaust(this.parts.nozzles.map((n) => n.radius));

    for (const nz of this.parts.nozzles) {
      const f = new EngineFlame(nz.radius, nz.main ? 9 : 6.5, Math.random() * 10);
      f.group.position.copy(nz.position);
      this.body.add(f.group);
      this.flames.push(f);
      this.nozzleWorld.push(new THREE.Vector3());
    }
    this.body.add(this.charger.group);

    this.light = new THREE.PointLight(0x66aaff, 40, 40, 1.6);
    this.light.position.set(0, 0.5, 9);
    this.body.add(this.light);
  }

  get nozzleWorldPositions(): THREE.Vector3[] {
    return this.nozzleWorld;
  }

  /** World-space forward direction (nose). */
  getForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, 0, -1).applyQuaternion(this.group.quaternion);
  }

  getUp(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, 1, 0).applyQuaternion(this.group.quaternion);
  }

  /** Teleport: move instantly and wipe the trail so no streak connects old and new position. */
  teleport(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.group.position.copy(position);
    this.group.quaternion.copy(quaternion);
    this.exhaust.clear();
  }

  setEngineColor(c: THREE.Color): void {
    const core = c.clone().lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(2.2);
    const plume = c.clone().multiplyScalar(1.3);
    for (const f of this.flames) f.setColor(core, plume);
    this.exhaust.setColors(c.clone().lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(1.4), c.clone().multiplyScalar(0.35));
    this.charger.setColor(c);
    this.light.color.copy(c).lerp(new THREE.Color(1, 1, 1), 0.3);
    this.baseStrip.copy(c).multiplyScalar(0.7);
    for (const t of this.parts.turbines) t.uniforms.uColor.value.copy(c).lerp(new THREE.Color(1, 1, 1), 0.25).multiplyScalar(1.4);
    this.baseNozzle.copy(c).lerp(new THREE.Color(1, 1, 1), 0.3).multiplyScalar(1.5);
  }

  setTrailIntensity(v: number): void {
    this.trailIntensity = v;
  }

  update(dt: number, time: number, pixelRatio: number): void {
    // Smooth visual banking
    this.visualBank += (this.bank - this.visualBank) * damp(4, dt);
    this.visualPitch += (this.pitchLean - this.visualPitch) * damp(4, dt);
    // gentle idle float, frozen at warp so the ship holds a dead-steady line
    const calm = 1 - Math.min(1, this.warp * 1.5);
    const wobble = (Math.sin(time * 0.9) * 0.015 + Math.sin(time * 2.3) * 0.006) * calm;
    this.body.rotation.set(this.visualPitch + wobble * 0.5, 0, this.visualBank + wobble);
    // Engine rumble while charging only
    const rumble = this.charge * calm * 0.04 * (Math.random() - 0.5);
    this.body.position.set(rumble, rumble * 0.6, 0);

    this.group.updateMatrixWorld(true);
    this.getForward(this.forward);

    const thr = this.throttle;
    for (let i = 0; i < this.flames.length; i++) {
      this.flames[i].setState(thr, this.charge, this.warp);
      this.flames[i].update(time);
      this.nozzleWorld[i].copy(this.parts.nozzles[i].position).applyMatrix4(this.body.matrixWorld);
    }

    // Emissive pulses
    const pulse = 1 + this.charge * (0.8 + 0.6 * Math.sin(time * 18)) + this.warp * 0.8;
    this.parts.stripMaterial.color.copy(this.baseStrip).multiplyScalar(pulse);
    this.parts.nozzleGlowMaterial.color.copy(this.baseNozzle).multiplyScalar(0.4 + thr * 0.7 + this.charge * 1.2 + this.warp * 0.5);
    this.light.intensity = 25 + thr * 60 + this.charge * 160 + this.warp * 120;
    for (const t of this.parts.turbines) {
      t.uniforms.uTime.value = time;
      t.uniforms.uPower.value = Math.min(1.5, thr + this.charge * 0.8 + this.warp * 0.5);
    }

    for (const nl of this.parts.navLights) {
      const t = ((time + nl.phase) % nl.period) / nl.period;
      const on = nl.strobe ? (t < 0.06 || (t > 0.12 && t < 0.16) ? 1 : 0.02) : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2));
      (nl.mesh.material as THREE.MeshBasicMaterial).color.copy(nl.mesh.userData.baseColor as THREE.Color).multiplyScalar(on);
    }

    this.charger.update(time, this.charge, pixelRatio);

    // Continuous plasma wake in world space
    const back = this.tmp.copy(this.forward).negate();
    this.exhaust.update(time, this.nozzleWorld, back, this.velocity, thr, this.warp, this.trailIntensity);
  }

  dispose(): void {
    for (const d of this.parts.disposables) d.dispose();
    for (const f of this.flames) f.dispose();
    this.exhaust.dispose();
    this.charger.dispose();
    this.light.dispose();
  }
}
