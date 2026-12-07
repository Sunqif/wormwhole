import * as THREE from 'three';
import { buildShipModel, type ShipModelParts } from './ShipModel';
import { EngineFlame } from './EngineFlame';
import { EngineExhaust } from './EngineExhaust';
import { WarpRings } from './WarpRings';
import { damp, smoothstep } from '../utils/math';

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
  /**
   * Drive tier, continuous 0..3: 0 jet (orange flame), 1 supersonic (blue flame, shock
   * diamonds), 2 super boost (the airframe reconfigures), 3 warp (no flame, curvature field).
   */
  drive = 0;
  warp = 0;
  bank = 0;
  pitchLean = 0;

  private readonly parts: ShipModelParts;
  private readonly flames: EngineFlame[] = [];
  private readonly rings = new WarpRings();
  private readonly light: THREE.PointLight;
  private readonly nozzleWorld: THREE.Vector3[] = [];
  private readonly tmp = new THREE.Vector3();
  private visualBank = 0;
  private visualPitch = 0;
  private readonly baseStrip = new THREE.Color();
  private readonly baseNozzle = new THREE.Color();
  private trailIntensity = 1;

  private envTarget?: THREE.WebGLRenderTarget;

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
    this.body.add(this.rings.group);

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

  get hardpoints() {
    return this.parts.hardpoints;
  }

  setEngineColor(c: THREE.Color): void {
    const core = c.clone().lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(2.2);
    const plume = c.clone().multiplyScalar(1.3);
    for (const f of this.flames) f.setColor(core, plume, c.clone().lerp(new THREE.Color(1, 1, 1), 0.3).multiplyScalar(1.3));
    this.exhaust.setColors(c.clone().lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(1.4), c.clone().multiplyScalar(0.35));
    this.rings.setColor(c);
    this.light.color.copy(c).lerp(new THREE.Color(1, 1, 1), 0.3);
    // hull light lines stay the ship's own cold blue, only faintly tinted by the drive
    this.baseStrip.set(0.3, 1.05, 2.1).lerp(c, 0.15);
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
    const dv = this.drive;
    const sup = smoothstep(1.2, 2.0, dv); // super-boost configuration
    const wd = smoothstep(2.15, 2.9, dv); // warp drive: flames out, field on
    this.applyDriveLook(dv, dt);
    this.applyMorph(sup, wd, dt, time);
    const lenMul = 1 + 0.35 * smoothstep(0.5, 1, dv) + 0.45 * sup;
    const diamonds = smoothstep(0.4, 1, dv) * (1 - 0.6 * sup);
    for (let i = 0; i < this.flames.length; i++) {
      this.flames[i].setState(thr, this.charge, this.warp, lenMul, diamonds, wd);
      this.flames[i].update(time);
      this.nozzleWorld[i].copy(this.parts.nozzles[i].position).applyMatrix4(this.body.matrixWorld);
    }

    // Emissive pulses
    const pulse = 1 + this.charge * (0.8 + 0.6 * Math.sin(time * 18)) + this.warp * 0.8;
    this.parts.stripMaterial.color.copy(this.baseStrip).multiplyScalar(pulse);
    this.parts.nozzleGlowMaterial.color.copy(this.baseNozzle).multiplyScalar((0.4 + thr * 0.7 + this.charge * 1.2) * (1 - this.warp * 0.55));
    this.light.intensity = (25 + thr * 60 * (1 + sup) + this.charge * 160 + this.warp * 30) * (1 - wd * 0.75) * 0.5;
    for (const t of this.parts.turbines) {
      t.uniforms.uTime.value = time;
      t.uniforms.uPower.value = Math.min(1.5, thr + this.charge * 0.8) * (1 - this.warp * 0.55) * (1 - wd * 0.8);
    }

    for (const nl of this.parts.navLights) {
      const t = ((time + nl.phase) % nl.period) / nl.period;
      const on = nl.strobe ? (t < 0.06 || (t > 0.12 && t < 0.16) ? 1 : 0.02) : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2));
      (nl.mesh.material as THREE.MeshBasicMaterial).color.copy(nl.mesh.userData.baseColor as THREE.Color).multiplyScalar(on);
    }

    // curvature rings: they condense while the jump drive charges, and burn steadily at warp
    const field = Math.max(this.charge * 0.85, this.warp, wd);
    this.rings.update(time, field, this.charge > 0.01 && this.warp < 0.5 && wd < 0.5);
    void pixelRatio;

    // Continuous plasma wake in world space
    const back = this.tmp.copy(this.forward).negate();
    this.exhaust.update(time, this.nozzleWorld, back, this.velocity, thr * (1 - wd), this.warp, this.trailIntensity * (1 - wd));
  }

  private lastDrive = -1;
  private readonly cA = new THREE.Color();

  /** Exhaust colour per tier: kerosene-orange jet, blue supersonic, violet-white super boost. */
  private applyDriveLook(dv: number, _dt: number): void {
    if (Math.abs(dv - this.lastDrive) < 0.002) return;
    this.lastDrive = dv;
    const stops = [new THREE.Color(1.0, 0.5, 0.16), new THREE.Color(0.3, 0.62, 1.25), new THREE.Color(0.62, 0.55, 1.35), new THREE.Color(0.55, 0.8, 1.3)];
    const i = Math.min(2, Math.floor(dv));
    const f = Math.min(1, Math.max(0, dv - i));
    this.cA.copy(stops[i]).lerp(stops[i + 1], f);
    this.setEngineColor(this.cA);
  }

  /** Reconfigure the airframe: wings sweep back, canards and fins fold, nozzle petals open. */
  private applyMorph(sup: number, wd: number, dt: number, time: number): void {
    const m = this.parts.morph;
    const k = damp(6, dt);
    const sweep = 0.04 + 0.42 * sup + 0.1 * wd;
    for (const w of m.wings) {
      w.pivot.rotation.y += (-w.side * sweep - w.pivot.rotation.y) * k;
      w.pivot.rotation.z += (w.side * (-0.035 - 0.05 * sup + 0.08 * wd) - w.pivot.rotation.z) * k;
    }
    for (const c of m.canards) c.pivot.rotation.y += (-c.side * (0.55 * sup + 0.2 * wd) - c.pivot.rotation.y) * k;
    for (const f of m.fins) f.pivot.rotation.z += (-f.side * (0.3 + 0.3 * sup - 0.15 * wd) - f.pivot.rotation.z) * k;
    // petals: converge at cruise, flare open for super boost, close fully for warp (no exhaust)
    const open = (0.06 - 0.36 * sup + 0.3 * wd) + Math.sin(time * 40) * 0.006 * sup;
    for (const p of m.petals) p.rotation.x += (open - p.rotation.x) * k;
    for (const v of m.vents) v.pivot.rotation.z += (v.side * 0.75 * sup * (1 - wd) - v.pivot.rotation.z) * k;
  }

  /**
   * Gives the hull its own soft studio reflections: polished metal reads as metal only when it has
   * something bright to reflect, and deep space alone is nearly black. The ship takes ownership of
   * the render target and frees it in dispose().
   */
  setReflections(target: THREE.WebGLRenderTarget): void {
    this.envTarget?.dispose();
    this.envTarget = target;
    for (const d of this.parts.disposables) {
      if (d instanceof THREE.MeshStandardMaterial) {
        d.envMap = target.texture;
        d.envMapIntensity *= 0.8;
        d.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    this.envTarget?.dispose();
    for (const d of this.parts.disposables) d.dispose();
    for (const f of this.flames) f.dispose();
    this.exhaust.dispose();
    this.rings.dispose();
    this.light.dispose();
  }
}
