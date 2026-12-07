import * as THREE from 'three';
import { Phase, PhaseTimeline, type TimelineEvent } from './PhaseTimeline';
import type { Ship } from '../ship/Ship';
import type { Wormhole } from '../wormhole/Wormhole';
import type { CameraRig } from '../core/CameraRig';
import { clamp, damp, easeInCubic, easeInOutCubic, easeOutCubic, lerp, smoothstep } from '../utils/math';

/** Visual parameters the sequence drives each frame; App applies them to passes/materials. */
export interface FxState {
  lensStrength: number;
  lensSwirl: number;
  lensShock: number;
  lensThroat: number;
  tear: number;
  flash: number;
  fade: number;
  radialBlur: number;
  aberration: number;
  letterbox: number;
  warpTint: number;
  /** Loudness/energy of the light-speed transit (drives the audio layer). */
  transitIntensity: number;
  /** In the light-speed transit (phase E). */
  inTransit: boolean;
  /** Space compression: speed as a fraction of c for the relativistic aberration of the sky. */
  beta: number;
  /** 0..1 radial smear of the background along the compression flow. */
  smear: number;
  /** 0..1 continuous outward streaming of the compressed sky. */
  flow: number;
  /** Vortex twist of streaming space (radians per flow cycle). */
  twist: number;
  /** 0..1 spacetime ripples running outward from the vanishing point. */
  ripple: number;
  /** 0..1 rainbow dispersion of the streaming light. */
  spectral: number;
  /** 0..1 drive surge pulse: space lunges forward. */
  surge: number;
  /** 0..1 warp bubble: the curved, reflective shell of bent space the ship pushes ahead. */
  bubble: number;
  countdown: number | null;
}

export interface SequenceHost {
  /**
   * Universe swap as the ship crosses the throat: activate the other universe and place its
   * wormhole at the exit. The light-speed transit then runs through that universe's real space.
   */
  enterNextUniverse(): { wormholePos: THREE.Vector3; exitDir: THREE.Vector3; vistaDir: THREE.Vector3 };
  onPhaseEnter(phase: Phase): void;
  onSequenceFinished(): void;
  /**
   * Transit on/off: hide the wormhole and solid bodies, lens off (aberration only); `captureAt`
   * re-probes the sky there (on: deep sky only, off: with planets and suns again).
   */
  setTransitMode(on: boolean, captureAt?: THREE.Vector3): void;
  cue(name: 'countdown' | 'flashIn' | 'flashOut', value?: number): void;
}

export type SequenceMode = 'demo' | 'player';

export const APPROACH_DISTANCE = 1700;
const OPEN_RADIUS = 560;
/** Ship speed (units/s) when the transit hands over to the arrival deceleration. */
const HANDOVER_SPEED = 1530;
/** Cruise speed early in the transit: the light-speed look comes from aberration and streaks. */
const TRANSIT_SPEED = 420;
/** Seconds over which the transit speed ramps up to the handover speed. */
const TRANSIT_RAMP = 3.5;
const DORMANT_RADIUS = 150;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/** Orientation that looks from `from` toward `to` (ship nose = −Z). */
export function lookQuat(from: THREE.Vector3, to: THREE.Vector3, up: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _m.lookAt(from, to, up);
  return out.setFromRotationMatrix(_m);
}

/**
 * Orchestrates the six-act jump: ship motion, camera shots, wormhole and
 * post-processing parameters, all as continuous functions of phase time.
 */
export class WarpSequence {
  readonly timeline = new PhaseTimeline();
  readonly fx: FxState = WarpSequence.idleFx();
  mode: SequenceMode = 'player';
  /** Ship speed multiplier from the director panel. */
  shipSpeed = 1;

  private readonly ship: Ship;
  private readonly wormhole: Wormhole;
  private readonly rig: CameraRig;
  private readonly host: SequenceHost;

  private readonly startPos = new THREE.Vector3();
  private readonly startQuat = new THREE.Quaternion();
  private startSpeed = 0;
  private readonly prevPos = new THREE.Vector3();
  private readonly exitDir = new THREE.Vector3(0, 0, -1);
  private readonly vistaDir = new THREE.Vector3(0, 0, -1);
  private readonly wormPos = new THREE.Vector3();
  private readonly transitStart = new THREE.Vector3();
  private readonly transitEnd = new THREE.Vector3();
  private speedNow = 0;
  private lastCountdown = -1;
  private openRadiusStart = DORMANT_RADIUS;
  private flashOutCued = false;

  constructor(ship: Ship, wormhole: Wormhole, rig: CameraRig, host: SequenceHost) {
    this.ship = ship;
    this.wormhole = wormhole;
    this.rig = rig;
    this.host = host;
  }

  static idleFx(): FxState {
    return {
      lensStrength: 1.55,
      lensSwirl: 0.15,
      lensShock: -1,
      lensThroat: 0.55,
      tear: 0,
      flash: 0,
      fade: 0,
      radialBlur: 0,
      aberration: 0.0007,
      letterbox: 0,
      warpTint: 0,
      transitIntensity: 1,
      inTransit: false,
      beta: 0,
      smear: 0,
      flow: 0,
      twist: 0,
      ripple: 0,
      spectral: 0,
      surge: 0,
      bubble: 0,
      countdown: null,
    };
  }

  get active(): boolean {
    return this.timeline.active;
  }

  get phase(): Phase | null {
    return this.timeline.phase;
  }

  /** Ship has been taken over by the autopilot/sequence (no player control). */
  get controlsLocked(): boolean {
    return this.active;
  }

  get currentSpeed(): number {
    return this.speedNow;
  }

  start(mode: SequenceMode): void {
    this.mode = mode;
    this.wormPos.copy(this.wormhole.group.position);
    let from = Phase.Cruise;
    if (mode === 'player') {
      const d = this.ship.group.position.distanceTo(this.wormPos);
      from = d > APPROACH_DISTANCE * 1.08 ? Phase.Discovery : Phase.Charge;
    }
    this.handleEvents(this.timeline.start(from));
  }

  stop(): void {
    this.timeline.stop();
    Object.assign(this.fx, WarpSequence.idleFx());
    this.host.setTransitMode(false);
  }

  private handleEvents(events: TimelineEvent[]): void {
    for (const e of events) {
      if (e.type === 'enter') this.enter(e.phase);
      else if (e.type === 'exit') this.exit(e.phase);
      else if (e.type === 'finished') this.finish();
    }
  }

  private captureStart(): void {
    this.startPos.copy(this.ship.group.position);
    this.startQuat.copy(this.ship.group.quaternion);
    this.startSpeed = this.ship.velocity.length();
    this.prevPos.copy(this.startPos);
    this.flashOutCued = false;
  }

  private enter(phase: Phase): void {
    this.captureStart();
    this.wormPos.copy(this.wormhole.group.position);
    switch (phase) {
      case Phase.Cruise:
        this.fx.letterbox = 1;
        break;
      case Phase.Opening:
        this.openRadiusStart = this.wormhole.radius;
        break;
      case Phase.Tunnel: {
        // Across the throat: from here on the ship flies through the destination's real space at
        // light speed, straight toward the exit point, with the whole vista ahead of it.
        const info = this.host.enterNextUniverse();
        this.wormPos.copy(info.wormholePos);
        this.exitDir.copy(info.exitDir).normalize();
        this.vistaDir.copy(info.vistaDir).normalize();
        const dur = this.timeline.duration;
        const dist = this.transitDistance(dur);
        this.transitEnd.copy(this.wormPos).addScaledVector(this.exitDir, OPEN_RADIUS * 0.55);
        this.transitStart.copy(this.transitEnd).addScaledVector(this.exitDir, -dist);
        lookQuat(this.transitStart, _v2.copy(this.transitStart).add(this.exitDir), _up, _q);
        this.ship.teleport(this.transitStart, _q);
        this.ship.group.updateMatrixWorld(true);
        this.ship.getForward(this.ship.forward);
        this.ship.bank = 0;
        this.ship.velocity.copy(this.exitDir).multiplyScalar(this.transitSpeed(0, dur));
        // probe the sky where the deceleration plays out, where the view is sharpest
        this.host.setTransitMode(true, _v.copy(this.transitEnd).addScaledVector(this.exitDir, 700));
        this.fx.inTransit = true;
        this.transitCamera();
        this.rig.snap();
        this.captureStart();
        this.flashOutCued = false;
        break;
      }
      case Phase.Arrival: {
        // Hand-over: same position, heading, speed and camera as the end of the transit. Dropping
        // out of light speed flashes white; under it the planets and suns come back.
        this.host.setTransitMode(false, _v.copy(this.transitEnd).addScaledVector(this.exitDir, 700));
        this.fx.inTransit = false;
        this.ship.group.position.copy(this.transitEnd);
        lookQuat(this.transitEnd, _v2.copy(this.transitEnd).add(this.exitDir), _up, _q);
        this.ship.group.quaternion.copy(_q);
        this.ship.velocity.copy(this.exitDir).multiplyScalar(this.handoverSpeed());
        this.ship.group.updateMatrixWorld(true);
        this.ship.getForward(this.ship.forward);
        this.wormhole.radius = OPEN_RADIUS;
        this.wormhole.openness = 1;
        this.wormhole.reveal = 1;
        this.captureStart();
        break;
      }
      default:
        break;
    }
    this.host.onPhaseEnter(phase);
  }

  private exit(_phase: Phase): void {
    void _phase;
  }

  private finish(): void {
    Object.assign(this.fx, WarpSequence.idleFx());
    this.host.setTransitMode(false);
    this.host.onSequenceFinished();
  }

  /** Steer the ship toward a target with a turn rate, at a target speed. */
  private autopilot(dt: number, target: THREE.Vector3, speed: number, turn: number, accel = 1.2): void {
    const s = this.ship;
    lookQuat(s.group.position, target, _v2.set(0, 1, 0).applyQuaternion(s.group.quaternion), _q);
    s.group.quaternion.slerp(_q, damp(turn, 0.016) * dt * 60);
    s.group.quaternion.normalize();
    this.speedNow += (speed - this.speedNow) * damp(accel, dt);
    s.getForward(s.forward);
    s.velocity.copy(s.forward).multiplyScalar(this.speedNow);
    s.group.position.addScaledVector(s.velocity, dt);
    // visual bank from turning
    const turnAmt = _v.copy(target).sub(s.group.position).normalize().dot(_v2.set(1, 0, 0).applyQuaternion(s.group.quaternion));
    s.bank = clamp(-turnAmt * 1.4, -0.7, 0.7);
    s.pitchLean = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    // Use the phase that was current during this frame for the frame's motion.
    this.handleEvents(this.timeline.update(dt));
    if (!this.active) return;
    const phase = this.timeline.phase!;
    const t = this.timeline.time;
    const p = this.timeline.progress;
    const fx = this.fx;
    const s = this.ship;
    const w = this.wormhole;
    const rig = this.rig;
    const toW = _v.copy(this.wormPos).sub(s.group.position);
    const dist = toW.length();
    fx.countdown = null;
    fx.beta = 0;
    fx.smear = 0;
    fx.flow = 0;
    fx.twist = 0;
    fx.ripple = 0;
    fx.spectral = 0;
    fx.surge = 0;
    fx.bubble = 0;
    s.charge = 0;
    s.warp = 0;
    rig.shake = 0;
    rig.baseFov = 62;
    rig.posLambda = 6;

    switch (phase) {
      case Phase.Cruise: {
        // A — cinematic intro: the ship cruises; camera glides from a front 3/4 view into the chase position.
        const target = _v2.copy(s.group.position).add(this.startQuatForward().multiplyScalar(500));
        target.x += Math.sin(t * 0.5) * 40;
        this.autopilot(dt, target, 150 * this.shipSpeed, 0.5);
        s.throttle = 0.55;
        w.reveal = 0.12;
        const blend = smoothstep(0.25, 0.95, p);
        rig.chase(s);
        const chasePos = _v2.copy(rig.desiredPos);
        const yaw = lerp(2.3, 0.6, easeInOutCubic(p));
        rig.orbit(s.group.position, 34, yaw + this.shipYaw(), 0.12 + 0.1 * (1 - p), s.group.position);
        rig.desiredPos.lerp(chasePos, blend);
        rig.desiredLook.copy(s.group.position).addScaledVector(s.forward, 30 * blend);
        rig.posLambda = 3;
        fx.letterbox = 1;
        break;
      }
      case Phase.Discovery: {
        // B — anomaly appears: autopilot approaches, wormhole reveals itself, lensing intensifies.
        const approachPoint = _v2.copy(this.wormPos).addScaledVector(toW.normalize(), -APPROACH_DISTANCE * 0.98);
        const remaining = s.group.position.distanceTo(approachPoint);
        const speed = clamp(remaining / 2.2, 120, 520) * this.shipSpeed;
        this.autopilot(dt, this.wormPos, speed, 1.1, 0.8);
        s.throttle = 0.5 + clamp(speed / 520, 0, 1) * 0.7;
        w.reveal = Math.max(w.reveal, smoothstep(0, 4.5, t));
        if (dist < APPROACH_DISTANCE) this.timeline.complete();
        rig.chase(s, { back: 21 });
        if (this.mode === 'demo') {
          // wide side shot that frames ship and wormhole together, then back to chase
          const k = smoothstep(0.2, 1.6, t) * (1 - smoothstep(4.5, 6.5, t));
          const side = _v2.set(1, 0, 0).applyQuaternion(s.group.quaternion);
          const shotPos = new THREE.Vector3().copy(s.group.position).addScaledVector(side, 46).addScaledVector(s.forward, -24).add(new THREE.Vector3(0, 12, 0));
          rig.desiredPos.lerp(shotPos, k);
          const look = new THREE.Vector3().copy(s.group.position).lerp(this.wormPos, 0.18);
          rig.desiredLook.lerp(look, k);
          rig.posLambda = 3.5;
        }
        fx.letterbox = this.mode === 'demo' ? 1 : 0.6;
        fx.lensSwirl = 0.15 + w.reveal * 0.1;
        break;
      }
      case Phase.Charge: {
        // C — decelerate, align, charge the drive. Countdown and growing shake.
        const decel = easeOutCubic(Math.min(1, t / 2.6));
        this.speedNow = lerp(this.startSpeed, 10 * this.shipSpeed, decel);
        lookQuat(s.group.position, this.wormPos, _v2.set(0, 1, 0), _q);
        s.group.quaternion.slerp(_q, damp(1.8, dt));
        s.getForward(s.forward);
        s.velocity.copy(s.forward).multiplyScalar(this.speedNow);
        s.group.position.addScaledVector(s.velocity, dt);
        s.bank *= 1 - damp(2, dt);
        const charge = easeInCubic(smoothstep(0.08, 0.95, p)) * 0.85 + smoothstep(0.6, 1, p) * 0.15;
        s.charge = charge;
        s.throttle = 0.25 + charge * 0.5;
        w.reveal = 1;
        w.openness = 0.12 * charge;
        rig.shake = 0.04 + charge * charge * 0.55;
        // orbiting shot: from rear-right quarter around to a front 3/4 view
        const a = lerp(0.65, 2.35, easeInOutCubic(p));
        const R = lerp(30, 24, p) * rig.distance;
        const off = _v2.set(Math.sin(a) * R, lerp(7, 4, p), Math.cos(a) * R).applyQuaternion(s.group.quaternion);
        rig.desiredPos.copy(s.group.position).add(off);
        rig.desiredLook.copy(s.group.position).lerp(this.wormPos, 0.004);
        rig.desiredUp.set(0, 1, 0).applyQuaternion(s.group.quaternion);
        rig.desiredFov = 58 - charge * 6;
        rig.posLambda = 3;
        fx.letterbox = 1;
        fx.lensSwirl = 0.25 + charge * 0.5;
        fx.lensStrength = 1.55 + charge * 0.25;
        fx.aberration = 0.0006 + charge * 0.0006;
        const remaining = this.timeline.duration - t;
        if (remaining <= 3.0) {
          const n = Math.ceil(remaining);
          fx.countdown = n;
          if (n !== this.lastCountdown) {
            this.lastCountdown = n;
            this.host.cue('countdown', n);
          }
        } else {
          this.lastCountdown = -1;
        }
        break;
      }
      case Phase.Opening: {
        // D — the throat tears open; shockwave; the ship launches into it.
        const dur = this.timeline.duration;
        const shockT = (t - 0.15) / 2.4;
        fx.lensShock = shockT >= 0 && shockT <= 1 ? shockT : -1;
        w.shock = fx.lensShock;
        const tear = smoothstep(0.1, 0.7, t) * (1 - smoothstep(dur - 1.2, dur, t) * 0.5);
        fx.tear = tear;
        w.tear = tear;
        w.radius = lerp(this.openRadiusStart, OPEN_RADIUS, easeOutCubic(clamp(t / 2.2, 0, 1)));
        w.openness = lerp(0.12, 1, smoothstep(0.0, 2.0, t));
        w.reveal = 1;
        // flash at rupture, then whiteout as we cross the throat
        const ruptureFlash = Math.exp(-Math.pow((t - 0.2) / 0.18, 2)) * 0.08;
        const endFlash = smoothstep(dur - 0.45, dur, t);
        fx.flash = Math.max(ruptureFlash, endFlash);
        if (t > dur - 0.45 && !this.flashOutCued) {
          this.flashOutCued = true;
          this.host.cue('flashIn');
        }
        // launch
        const hold = 0.9;
        const tau = clamp((t - hold) / (dur - hold), 0, 1);
        const f = Math.pow(tau, 2.6);
        _v2.copy(this.startPos).lerp(this.wormPos, f);
        const recoil = Math.sin(clamp(t / hold, 0, 1) * Math.PI) * 6;
        _v2.addScaledVector(_v.copy(this.wormPos).sub(this.startPos).normalize(), -recoil * (1 - tau));
        s.velocity.copy(_v2).sub(s.group.position).divideScalar(Math.max(dt, 1e-4));
        s.group.position.copy(_v2);
        lookQuat(s.group.position, this.wormPos, _v.set(0, 1, 0).applyQuaternion(s.group.quaternion), _q);
        if (s.group.position.distanceToSquared(this.wormPos) > 4) s.group.quaternion.slerp(_q, damp(4, dt));
        s.getForward(s.forward);
        this.speedNow = s.velocity.length();
        s.charge = 1 - tau * 0.6;
        s.warp = tau;
        s.throttle = t < hold ? 0.6 : 1.2;
        // camera: front 3/4 swings to a tight, low chase as the ship launches
        rig.chase(s, { back: 15, height: 3.2, lookAhead: 60, speedPull: 0.4 });
        const swing = smoothstep(0.2, 1.4, t);
        const front = _v.set(Math.sin(2.35) * 24, 4, Math.cos(2.35) * 24).applyQuaternion(s.group.quaternion).add(s.group.position);
        rig.desiredPos.lerp(front, 1 - swing);
        rig.posLambda = lerp(3, 14, swing);
        rig.desiredFov = lerp(56, 104, Math.pow(tau, 1.5));
        rig.fovLambda = 5;
        rig.shake = (0.12 + tear * 0.22) * (1 - smoothstep(0.15, 0.7, tau)) + 0.04;
        fx.radialBlur = Math.pow(tau, 2) * 0.3;
        fx.aberration = 0.0005 + tau * 0.0012;
        fx.lensSwirl = 0.75 + tau * 1.5;
        fx.lensStrength = 1.8 + tear * 0.4;
        fx.letterbox = 1;
        fx.warpTint = tau * 0.15;
        fx.beta = 0.32 * tau * tau;
        fx.smear = 0.4 * tau;
        break;
      }
      case Phase.Tunnel: {
        // E — light-speed transit through real space. The ship holds a dead-steady line and the
        // camera rides rigidly behind it; speed reads from the compressed sky and streaming stars.
        const dur = this.timeline.duration;
        const v = this.transitSpeed(t, dur);
        this.speedNow = this.handoverSpeed();
        s.velocity.copy(this.exitDir).multiplyScalar(v);
        s.group.position.addScaledVector(s.velocity, dt);
        lookQuat(s.group.position, _v2.copy(s.group.position).add(this.exitDir), _up, _q);
        s.group.quaternion.slerp(_q, damp(5, dt));
        s.getForward(s.forward);
        s.warp = 1;
        s.throttle = 1.0;
        s.bank *= 1 - damp(3, dt);
        s.pitchLean = 0;
        this.transitCamera();
        // Drive surges: every few seconds space lunges forward: the flow and compression jump,
        // the view widens and the hull shudders, then the drive settles back into its stride.
        const live = smoothstep(1.4, 1.8, t) * (1 - smoothstep(dur - 1.4, dur - 0.9, t));
        const surge = Math.pow(Math.max(0, Math.sin((t - 1.4) * 2.25)), 5) * live;
        fx.surge = surge;
        rig.desiredFov = 98 + 9 * surge;
        rig.fovLambda = 7;
        rig.shake = 0.03 + 0.14 * surge;
        if (t > dur - 0.5 && !this.flashOutCued) {
          this.flashOutCued = true;
          this.host.cue('flashOut');
        }
        // the white crossing frame from the throat fades out as space opens up around us; at
        // the end a second flash drops the ship out of light speed
        fx.flash = Math.max(1 - smoothstep(0, 0.9, t), smoothstep(dur - 0.45, dur, t) * 0.9);
        // keep the frame crisp: the sense of speed comes from the streaming sky, not from blur
        fx.radialBlur = 0.04 + 0.04 * surge;
        fx.aberration = 0.001 + 0.0012 * surge;
        fx.warpTint = 0.06;
        fx.transitIntensity = 0.6 + smoothstep(0, 1.2, t) * 0.35 + surge * 0.1;
        // Space is compressed ahead and streams past: the whole sky flows outward from the
        // light ahead, twisting slightly, with ripples of warped space running through it and
        // the starlight split into spectral streaks.
        const squeeze = smoothstep(0, dur, t);
        const on = smoothstep(0, 1.1, t);
        fx.beta = 0.4 + 0.08 * squeeze + 0.05 * surge;
        fx.smear = 0.42 + 0.08 * squeeze + 0.2 * surge;
        fx.flow = on * (0.9 + 0.35 * surge);
        fx.twist = 0.55 * on;
        fx.ripple = on * (0.5 + 0.35 * surge);
        fx.spectral = 0.7 * on;
        fx.bubble = smoothstep(0.3, 1.3, t) * (1.05 + 0.4 * surge);
        fx.letterbox = 1;
        break;
      }
      case Phase.Arrival: {
        // F — burst out into a new universe; decelerate; cinematic reveal of the vista.
        const dur = this.timeline.duration;
        // long, graceful deceleration out of light speed: the streaks slowly settle into stars
        this.speedNow = (80 + 1450 * Math.exp(-t * 0.62)) * Math.max(0.6, this.shipSpeed);
        lookQuat(s.group.position, _v2.copy(s.group.position).add(this.exitDir), _up, _q);
        s.group.quaternion.slerp(_q, damp(2, dt));
        s.getForward(s.forward);
        s.velocity.copy(s.forward).multiplyScalar(this.speedNow);
        s.group.position.addScaledVector(s.velocity, dt);
        s.bank *= 1 - damp(3, dt);
        s.pitchLean = 0;
        s.warp = Math.exp(-t * 0.62) * (1 - smoothstep(5.5, 8, t));
        s.throttle = 0.4 + s.warp;
        // space springs back open as the ship slows
        fx.beta = 0.48 * Math.pow(s.warp, 1.1);
        fx.smear = 0.65 * s.warp;
        // the streaming, twist and ripples of the transit die away as space settles
        // (gone before the planets sharpen up, or they would show the flow's cross-fade)
        const streaming = smoothstep(0.4, 0.95, s.warp);
        fx.flow = 0.9 * streaming;
        fx.twist = 0.55 * streaming;
        fx.ripple = 0.5 * streaming;
        fx.bubble = streaming;
        fx.spectral = 0.7 * s.warp;
        // exit wormhole collapses to a stable, dormant throat behind us
        const c = easeInOutCubic(clamp((t - 0.6) / 4.5, 0, 1));
        w.radius = lerp(OPEN_RADIUS, DORMANT_RADIUS, c);
        w.openness = lerp(1, 0.1, c);
        w.tear = Math.max(0, 0.6 - t * 0.4);
        w.shock = -1;
        fx.tear = w.tear;
        fx.flash = 0.9 * (1 - smoothstep(0, 0.7, t));
        fx.lensShock = t < 2.4 ? t / 2.4 : -1;
        fx.lensSwirl = lerp(1.2, 0.15, c);
        fx.radialBlur = 0.05 * Math.exp(-t * 0.7);
        fx.aberration = 0.0005 + 0.0008 * Math.exp(-t * 0.9);
        fx.warpTint = 0.1 * Math.exp(-t * 0.9);
        // camera: chase, then a sweeping reveal shot, then back to chase
        const settle = smoothstep(1.5, 4.5, t);
        rig.chase(s, { back: lerp(18, 17, settle), height: lerp(6.5, 4, settle), lookAhead: lerp(110, 26, settle) });
        const chasePos = rig.desiredPos.clone();
        const chaseLook = rig.desiredLook.clone();
        const k = smoothstep(3.6, 6.2, t) * (1 - smoothstep(dur - 2.2, dur - 0.2, t));
        const right = _v2.crossVectors(this.exitDir, _up).normalize();
        const revealPos = new THREE.Vector3()
          .copy(s.group.position)
          .addScaledVector(right, -38 - t * 3)
          .addScaledVector(_up, 14 + t * 1.5)
          .addScaledVector(this.exitDir, -30 + t * 2);
        const revealLook = new THREE.Vector3().copy(s.group.position).addScaledVector(this.vistaDir, 140);
        rig.desiredPos.copy(chasePos).lerp(revealPos, k);
        rig.desiredLook.copy(chaseLook).lerp(revealLook, k);
        rig.desiredUp.lerp(_up, k);
        rig.desiredFov = lerp(lerp(98, 62, easeInOutCubic(clamp(t / 4.2, 0, 1))), 55, k);
        rig.posLambda = lerp(16, 2.2, smoothstep(1.5, 4.5, t));
        rig.shake = 0.22 * Math.exp(-t * 1.8);
        fx.letterbox = 1 - smoothstep(dur - 1.5, dur, t);
        break;
      }
    }
    rig.lookLambda = phase === Phase.Tunnel ? 16 : 8;
    if (phase !== Phase.Opening && phase !== Phase.Tunnel) rig.fovLambda = 3;
  }

  /** Chase framing shared by the transit and the start of the arrival, so the hand-over has no cut. */
  private transitCamera(): void {
    const rig = this.rig;
    // a little high, looking far ahead: the ship sits low in frame, under the compressed vista
    rig.chase(this.ship, { back: 18, height: 6.5, lookAhead: 110 });
    rig.desiredFov = 98;
    rig.posLambda = 16;
  }

  private handoverSpeed(): number {
    return HANDOVER_SPEED * Math.max(0.6, this.shipSpeed);
  }

  /** Real ship speed during the transit: steady, then ramping up to the arrival hand-over speed. */
  private transitSpeed(t: number, dur: number): number {
    const v1 = this.handoverSpeed();
    return TRANSIT_SPEED + (v1 - TRANSIT_SPEED) * smoothstep(dur - TRANSIT_RAMP, dur, t);
  }

  /** Distance covered by transitSpeed over the whole transit (∫ smoothstep over the ramp = ramp/2). */
  private transitDistance(dur: number): number {
    const ramp = Math.min(TRANSIT_RAMP, dur);
    return TRANSIT_SPEED * dur + (this.handoverSpeed() - TRANSIT_SPEED) * ramp * 0.5;
  }

  private startQuatForward(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, -1).applyQuaternion(this.startQuat);
  }

  private shipYaw(): number {
    const f = this.ship.forward;
    // world yaw of the point directly behind the ship (orbit yaw 0 = behind for a −Z heading)
    return Math.atan2(-f.x, -f.z);
  }
}
