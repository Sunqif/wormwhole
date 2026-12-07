import * as THREE from 'three';
import { clamp, damp, noise1 } from '../utils/math';
import type { Ship } from '../ship/Ship';

/**
 * Camera director. Every frame something (chase logic or a cinematic shot)
 * sets a *desired* position / look target / up / fov; the rig follows with
 * critically-damped smoothing, so cuts never happen and shots blend into
 * each other continuously. Shake is layered on top.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly desiredPos = new THREE.Vector3();
  readonly desiredLook = new THREE.Vector3();
  readonly desiredUp = new THREE.Vector3(0, 1, 0);
  desiredFov = 62;
  /** Follow stiffness (higher = tighter). */
  posLambda = 6;
  lookLambda = 10;
  fovLambda = 3;
  shake = 0;
  /** User camera distance multiplier (director + mouse wheel). */
  distance = 1;
  /** Free-look orbit offsets (radians). */
  orbitYaw = 0;
  orbitPitch = 0;
  baseFov = 62;

  private readonly look = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly basePos = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private time = 0;
  /** Set by snap(): the subject was just placed, so the next carry() must not move the camera again. */
  private skipCarry = false;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  /** Jump instantly to the desired state (used on reset/teleport). */
  snap(): void {
    this.basePos.copy(this.desiredPos);
    this.look.copy(this.desiredLook);
    this.up.copy(this.desiredUp);
    this.camera.fov = this.desiredFov;
    this.skipCarry = true;
    this.apply();
  }

  /** Rigidly transform the camera state (used when the ship is moved between universes). */
  transform(m: THREE.Matrix4, q: THREE.Quaternion): void {
    this.basePos.applyMatrix4(m);
    this.look.applyMatrix4(m);
    this.up.applyQuaternion(q);
    this.desiredPos.applyMatrix4(m);
    this.desiredLook.applyMatrix4(m);
    this.desiredUp.applyQuaternion(q);
    this.apply();
  }

  /** Move the camera along with a moving subject so smoothing only acts on framing, not on travel. */
  carry(delta: THREE.Vector3, k = 1, lookK = k): void {
    if (this.skipCarry) {
      this.skipCarry = false;
      return;
    }
    this.basePos.addScaledVector(delta, k);
    this.look.addScaledVector(delta, lookK);
  }

  /** Standard third-person chase framing. */
  chase(ship: Ship, opts: { back?: number; height?: number; lookAhead?: number; speedPull?: number } = {}): void {
    const back = (opts.back ?? 19) * this.distance;
    const height = (opts.height ?? 5.2) * Math.sqrt(this.distance);
    const q = ship.group.quaternion;
    // offset in ship space, rotated by free-look orbit
    this.tmp.set(0, height, back);
    this.tmpQ.setFromEuler(new THREE.Euler(this.orbitPitch, this.orbitYaw, 0, 'YXZ'));
    this.tmp.applyQuaternion(this.tmpQ).applyQuaternion(q);
    const speed = ship.velocity.length();
    // pull back slightly with speed for a sense of acceleration
    const pull = (opts.speedPull ?? 1) * Math.min(speed, 900) * 0.006;
    this.tmp2.copy(ship.forward).multiplyScalar(-pull);
    this.desiredPos.copy(ship.group.position).add(this.tmp).add(this.tmp2);
    const ahead = opts.lookAhead ?? 26;
    this.desiredLook.copy(ship.group.position).addScaledVector(ship.forward, ahead);
    this.tmp.set(0, 1, 0).applyQuaternion(q);
    this.desiredLook.addScaledVector(this.tmp, 2.2 * Math.sqrt(this.distance));
    this.desiredUp.copy(this.tmp);
    // widen with speed on a log scale, from a jet's cruise up to the warp drive
    this.desiredFov = this.baseFov + clamp(Math.log(1 + speed / 120) / Math.log(1 + 6400 / 120), 0, 1) * 26;
  }

  /** Orbit/side shot around a point. */
  orbit(center: THREE.Vector3, radius: number, yaw: number, pitch: number, lookAt?: THREE.Vector3): void {
    this.desiredPos.set(
      center.x + Math.cos(pitch) * Math.sin(yaw) * radius,
      center.y + Math.sin(pitch) * radius,
      center.z + Math.cos(pitch) * Math.cos(yaw) * radius,
    );
    this.desiredLook.copy(lookAt ?? center);
    this.desiredUp.set(0, 1, 0);
  }

  update(dt: number): void {
    this.time += dt;
    this.basePos.lerp(this.desiredPos, damp(this.posLambda, dt));
    this.look.lerp(this.desiredLook, damp(this.lookLambda, dt));
    this.up.lerp(this.desiredUp, damp(4, dt)).normalize();
    this.camera.fov += (this.desiredFov - this.camera.fov) * damp(this.fovLambda, dt);
    this.apply();
  }

  private apply(): void {
    const cam = this.camera;
    cam.position.copy(this.basePos);
    cam.up.copy(this.up);
    cam.lookAt(this.look);
    if (this.shake > 0.0001) {
      const t = this.time * 22;
      const s = this.shake;
      cam.position.x += noise1(t, 1) * s * 0.6;
      cam.position.y += noise1(t, 2) * s * 0.6;
      cam.position.z += noise1(t, 3) * s * 0.4;
      cam.rotateZ(noise1(t * 0.7, 4) * s * 0.02);
      cam.rotateX(noise1(t * 0.9, 5) * s * 0.012);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }
}
