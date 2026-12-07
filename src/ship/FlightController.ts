import * as THREE from 'three';
import type { Input } from '../core/Input';
import type { Ship } from './Ship';
import { clamp, damp } from '../utils/math';

/** Drive tiers: jet, supersonic, super boost, warp (curvature) drive. */
export const enum DriveTier {
  Jet = 0,
  Supersonic = 1,
  Super = 2,
  Warp = 3,
}

export interface TierSpec {
  cruise: number;
  max: number;
  boost: number;
  /** seconds to reach max speed from rest */
  spool: number;
  turn: number;
  /** energy per second (negative = drain) */
  energy: number;
}

export const TIERS: TierSpec[] = [
  { cruise: 60, max: 260, boost: 2, spool: 2.6, turn: 1, energy: 6 },
  { cruise: 260, max: 720, boost: 1.6, spool: 2.8, turn: 0.9, energy: 3 },
  { cruise: 800, max: 1900, boost: 1.5, spool: 3.2, turn: 0.75, energy: -2.5 },
  { cruise: 2600, max: 6400, boost: 1.35, spool: 3.6, turn: 0.55, energy: -6 },
];

export interface FlightTuning {
  cruiseSpeed: number;
  maxSpeed: number;
  boostMultiplier: number;
  accel: number;
  strafeSpeed: number;
  turnRate: number;
}

/**
 * Arcade-style 6DOF free flight:
 *  W/S thrust & brake, A/D strafe (with banking), Q/E roll,
 *  mouse steers (pointer-lock deltas or cursor offset from centre), Shift boosts,
 *  1-4 select the drive tier (jet, supersonic, super boost, warp drive).
 */
export class FlightController {
  readonly tuning: FlightTuning = {
    cruiseSpeed: 60,
    maxSpeed: 260,
    boostMultiplier: 2.8,
    accel: 90,
    strafeSpeed: 60,
    turnRate: 1.5,
  };
  speedMultiplier = 1;
  speed = 60;
  /** Selected drive tier. */
  tier: DriveTier = DriveTier.Jet;
  /** Smoothed, continuous tier (0..3) for visuals and sound. */
  tierBlend = 0;
  boosting = false;
  /** Smoothed thrust command 0..1.5 shown as ENGINE POWER. */
  enginePower = 0.3;
  private strafe = 0;
  private yawRate = 0;
  private pitchRate = 0;
  private rollRate = 0;
  private readonly tmpQ = new THREE.Quaternion();
  private readonly axisX = new THREE.Vector3(1, 0, 0);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private readonly axisZ = new THREE.Vector3(0, 0, 1);
  private readonly right = new THREE.Vector3();

  reset(speed = 60): void {
    this.speed = speed;
    this.strafe = 0;
    this.yawRate = this.pitchRate = this.rollRate = 0;
    this.enginePower = 0.3;
    this.tier = DriveTier.Jet;
    this.tierBlend = 0;
  }

  get spec(): TierSpec {
    return TIERS[this.tier];
  }

  /** Match internal speed to the ship's current velocity (when handing control back from autopilot). */
  adoptVelocity(ship: Ship): void {
    const fwd = ship.getForward();
    this.speed = Math.max(0, ship.velocity.dot(fwd));
    this.strafe = 0;
  }

  update(dt: number, input: Input, ship: Ship, energy: number, md: { dx: number; dy: number }): void {
    const t = this.tuning;
    const spec = TIERS[this.tier];
    this.tierBlend += (this.tier - this.tierBlend) * damp(1.6, dt);
    const thrust = input.axis('KeyW', 'KeyS');
    const boostWanted = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    this.boosting = boostWanted && energy > 1 && thrust >= 0;
    const m = this.speedMultiplier;
    const maxSpeed = spec.max * m * (this.boosting ? spec.boost : 1);
    const accel = (spec.max / spec.spool) * m;

    if (thrust > 0) {
      this.speed += accel * (this.boosting ? 2 : 1) * dt;
    } else if (thrust < 0) {
      this.speed -= Math.max(accel, t.accel) * 1.4 * dt;
    } else {
      // drift toward the tier's cruise speed (slowly up, quicker down)
      const target = spec.cruise * m;
      this.speed += (target - this.speed) * damp(this.speed < target ? 0.5 : 0.8, dt);
    }
    if (this.speed > maxSpeed) this.speed += (maxSpeed - this.speed) * damp(1.4, dt);
    this.speed = clamp(this.speed, -40, TIERS[DriveTier.Warp].max * m * 1.5);

    const strafeTarget = input.axis('KeyD', 'KeyA') * t.strafeSpeed * Math.max(0.6, this.speedMultiplier);
    this.strafe += (strafeTarget - this.strafe) * damp(3, dt);

    // Steering
    let yawCmd = 0;
    let pitchCmd = 0;
    if (input.pointerLocked && !input.rightDown) {
      yawCmd = -md.dx * 0.06;
      pitchCmd = -md.dy * 0.06;
    } else if (input.mouse.inside && !input.rightDown) {
      const dz = 0.12;
      const mx = Math.abs(input.mouse.x) < dz ? 0 : (input.mouse.x - Math.sign(input.mouse.x) * dz) / (1 - dz);
      const my = Math.abs(input.mouse.y) < dz ? 0 : (input.mouse.y - Math.sign(input.mouse.y) * dz) / (1 - dz);
      yawCmd = -mx * 1.1;
      pitchCmd = my * 0.9;
    }
    yawCmd += input.axis('ArrowLeft', 'ArrowRight') * 0.9;
    pitchCmd += input.axis('ArrowUp', 'ArrowDown') * 0.8;
    yawCmd = clamp(yawCmd, -1.6, 1.6);
    pitchCmd = clamp(pitchCmd, -1.6, 1.6);
    const rollCmd = input.axis('KeyQ', 'KeyE');

    const resp = input.pointerLocked ? 14 : 5;
    const turn = t.turnRate * spec.turn;
    this.yawRate += (yawCmd * turn - this.yawRate) * damp(resp, dt);
    this.pitchRate += (pitchCmd * turn - this.pitchRate) * damp(resp, dt);
    this.rollRate += (rollCmd * 1.8 - this.rollRate) * damp(4, dt);

    const q = ship.group.quaternion;
    q.multiply(this.tmpQ.setFromAxisAngle(this.axisY, this.yawRate * dt));
    q.multiply(this.tmpQ.setFromAxisAngle(this.axisX, this.pitchRate * dt));
    q.multiply(this.tmpQ.setFromAxisAngle(this.axisZ, this.rollRate * dt));
    q.normalize();

    const fwd = ship.getForward();
    this.right.set(1, 0, 0).applyQuaternion(q);
    ship.velocity.copy(fwd).multiplyScalar(this.speed).addScaledVector(this.right, this.strafe);
    ship.group.position.addScaledVector(ship.velocity, dt);

    // Visual banking & throttle
    ship.bank = clamp(-this.yawRate * 0.55 / spec.turn - this.strafe / t.strafeSpeed * 0.45, -0.9, 0.9);
    ship.pitchLean = clamp(this.pitchRate * 0.12, -0.25, 0.25);
    const power = thrust > 0 ? (this.boosting ? 1.5 : 1) : thrust < 0 ? 0.08 : 0.35;
    this.enginePower += (power - this.enginePower) * damp(3, dt);
    ship.throttle = this.enginePower;
  }
}
