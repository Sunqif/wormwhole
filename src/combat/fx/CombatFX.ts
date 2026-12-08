import * as THREE from 'three';
import { Debris } from './Debris';
import { PK, ParticleLayer } from './ParticleLayer';
import { Shockwaves } from './Shockwaves';
import type { RockBreak } from '../../world/Asteroids';

interface FlashLight {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();
const _col = new THREE.Color();

/** Random unit vector, optionally biased into a cone around `axis` (spread 0..1, 1 = sphere). */
function dirIn(out: THREE.Vector3, axis: THREE.Vector3 | null, spread: number): THREE.Vector3 {
  out.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
  if (out.lengthSq() < 1e-4) out.set(0, 1, 0);
  out.normalize();
  if (axis) {
    out.multiplyScalar(spread).add(axis);
    if (out.lengthSq() < 1e-4) out.copy(axis);
    out.normalize();
  }
  return out;
}

/**
 * Every combat effect: glowing and smoky particles, shockwave rings, rock fragments and a small
 * pool of flash lights that light the ship and the rocks around an explosion. Also gathers the
 * screen reactions (shake, flash, chromatic kick) for the camera and post chain.
 */
export class CombatFX {
  readonly group = new THREE.Group();
  readonly glow: ParticleLayer;
  readonly smoke: ParticleLayer;
  readonly waves = new Shockwaves(24);
  readonly debris = new Debris();
  private readonly lights: FlashLight[] = [];
  private nextLight = 0;
  /** screen reactions, consumed by the app each frame */
  shake = 0;
  flash = 0;
  aberration = 0;
  readonly flashColor = new THREE.Color(1, 0.8, 0.6);
  /** camera position, for distance falloff of the screen reactions */
  readonly eye = new THREE.Vector3();

  constructor(sunDir: THREE.Vector3) {
    this.smoke = new ParticleLayer(5000, true, sunDir);
    this.glow = new ParticleLayer(14000, false, sunDir);
    this.group.add(this.debris.group, this.smoke.mesh, this.glow.mesh, this.waves.group);
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffaa66, 0, 0, 2);
      this.group.add(light);
      this.lights.push({ light, age: 1, life: 1, peak: 0 });
    }
  }

  /** How strongly something at `p` of size `s` is felt at the camera (1 = in your face). */
  private near(p: THREE.Vector3, s: number): number {
    const d = p.distanceTo(this.eye);
    return Math.min(1, (s * 6) / Math.max(d, 1));
  }

  kick(p: THREE.Vector3, size: number, shake: number, flash: number, color?: THREE.Color): void {
    const k = this.near(p, size);
    this.shake = Math.max(this.shake, shake * k);
    if (flash * k > this.flash) {
      this.flash = flash * k;
      if (color) this.flashColor.copy(color);
    }
    this.aberration = Math.max(this.aberration, 0.004 * k * shake);
  }

  light(p: THREE.Vector3, color: THREE.Color, size: number, life: number): void {
    const l = this.lights[this.nextLight];
    this.nextLight = (this.nextLight + 1) % this.lights.length;
    l.light.position.copy(p);
    l.light.color.copy(color);
    l.age = 0;
    l.life = life;
    l.peak = 5 * size * size;
  }

  // ------------------------------------------------------------------ building blocks

  sparks(p: THREE.Vector3, n: number, axis: THREE.Vector3 | null, spread: number, speed: number, color: THREE.Color, life = 0.5, base?: THREE.Vector3): void {
    for (let i = 0; i < n; i++) {
      dirIn(_v, axis, spread).multiplyScalar(speed * rnd(0.3, 1));
      if (base) _v.add(base);
      const k = rnd(0.6, 1.4);
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: _v.x, vy: _v.y, vz: _v.z, life: life * rnd(0.5, 1.2), size: rnd(0.18, 0.4) * Math.max(1, speed / 200), r: color.r * k, g: color.g * k, b: color.b * k, r1: color.r * 0.6, g1: color.g * 0.25, b1: 0, kind: PK.Spark, stretch: 0.045, drag: 1.2, fadeIn: 0.01 });
    }
  }

  puff(p: THREE.Vector3, n: number, size: number, speed: number, shade: number, life: number, axis: THREE.Vector3 | null = null, tint?: THREE.Color, base?: THREE.Vector3): void {
    const t = tint ?? _c.setRGB(1, 0.97, 0.93);
    for (let i = 0; i < n; i++) {
      dirIn(_v, axis, 0.9).multiplyScalar(speed * rnd(0.2, 1));
      if (base) _v.add(base);
      const k = shade * rnd(0.7, 1.2);
      this.smoke.emit({ x: p.x + _v.x * 0.05, y: p.y + _v.y * 0.05, z: p.z + _v.z * 0.05, vx: _v.x, vy: _v.y, vz: _v.z, life: life * rnd(0.6, 1.3), size: size * rnd(0.5, 1), size1: size * rnd(2, 3.5), r: k * t.r, g: k * t.g, b: k * t.b, alpha: rnd(0.45, 0.8), kind: PK.Smoke, drag: 0.9, fadeIn: 0.08 });
    }
  }

  fireball(p: THREE.Vector3, n: number, size: number, speed: number, life: number, base?: THREE.Vector3): void {
    for (let i = 0; i < n; i++) {
      dirIn(_v, null, 1).multiplyScalar(speed * Math.pow(Math.random(), 0.5));
      if (base) _v.add(base);
      const hot = rnd(0.8, 1.3);
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: _v.x, vy: _v.y, vz: _v.z, life: life * rnd(0.5, 1.2), size: size * rnd(0.3, 0.7), size1: size * rnd(1.1, 1.8), r: 3.4 * hot, g: 1.7 * hot, b: 0.6 * hot, r1: 0.7, g1: 0.1, b1: 0.01, kind: PK.Fire, drag: 2.2, fadeIn: 0.04 });
    }
  }

  embers(p: THREE.Vector3, n: number, speed: number, life: number, base?: THREE.Vector3): void {
    for (let i = 0; i < n; i++) {
      dirIn(_v, null, 1).multiplyScalar(speed * rnd(0.2, 1));
      if (base) _v.add(base);
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: _v.x, vy: _v.y, vz: _v.z, life: life * rnd(0.5, 1.4), size: rnd(0.15, 0.45), r: 3, g: 1.2, b: 0.25, r1: 0.8, g1: 0.1, b1: 0, kind: PK.Glow, drag: 0.4, fadeIn: 0.02 });
    }
  }

  glare(p: THREE.Vector3, size: number, color: THREE.Color, life: number, intensity = 1): void {
    this.glow.emit({ x: p.x, y: p.y, z: p.z, life, size, size1: size * 1.3, r: color.r * intensity, g: color.g * intensity, b: color.b * intensity, kind: PK.Glow, fadeIn: 0.01 });
  }

  chunks(p: THREE.Vector3, n: number, size: number, speed: number, heat: number, color: THREE.Color, axis: THREE.Vector3 | null = null, base?: THREE.Vector3): void {
    for (let i = 0; i < n; i++) {
      dirIn(_v, axis, 0.8).multiplyScalar(speed * rnd(0.3, 1));
      if (base) _v.add(base);
      _w.copy(p).addScaledVector(_v, 0.02);
      this.debris.spawn(_w, _v, size * rnd(0.35, 1), heat * rnd(0.5, 1.2), color);
    }
  }

  // ------------------------------------------------------------------ composed effects

  /** A round hitting rock: sparks off the face, a spit of dust and grit. */
  bulletHit(p: THREE.Vector3, n: THREE.Vector3, rockColor: THREE.Color | null, scale = 1, base?: THREE.Vector3): void {
    this.sparks(p, 10 * scale, n, 0.9, 140, _c.setRGB(3.2, 1.8, 0.7), 0.4, base);
    this.glare(p, 2.2 * scale, _c.setRGB(3, 1.8, 0.9), 0.07);
    if (rockColor) {
      this.puff(p, 2, 1.2 * scale, 14, 0.22, 1.4, n, rockColor.clone().multiplyScalar(2.2), base);
      if (Math.random() < 0.35 * scale) this.chunks(p, 1, 0.22 * scale, 30, 0.6, rockColor, n, base);
    }
  }

  /** A full explosion: flash, fireball, shockwave, sparks, embers, smoke, light, screen kick. */
  explosion(p: THREE.Vector3, size: number, opts: { color?: THREE.Color; normal?: THREE.Vector3 | null; base?: THREE.Vector3; smoke?: number; shake?: number } = {}): void {
    const base = opts.base;
    const col = _col.copy(opts.color ?? _c.setRGB(1, 0.62, 0.3));
    this.glare(p, size * 2.6, _c2.setRGB(col.r * 6, col.g * 6, col.b * 6), 0.16);
    this.glare(p, size * 3.5, _c.setRGB(col.r * 0.8, col.g * 0.8, col.b * 0.8), 0.4);
    this.fireball(p, Math.round(14 + size * 1.2), size * 0.9, size * 2.6, 1.1, base);
    this.sparks(p, Math.round(30 + size * 3), null, 1, size * 14, _c.setRGB(3.5, 2.2, 1.0), 1.0, base);
    this.embers(p, Math.round(12 + size * 1.5), size * 4, 3.5, base);
    this.puff(p, Math.round(6 + size * 0.5 * (opts.smoke ?? 1)), size * 0.9, size * 1.6, 0.18, 5, null, undefined, base);
    this.waves.spawn(p, size * 3.2, 0.8, _c.setRGB(col.r * 0.9, col.g * 0.8, col.b * 0.8), opts.normal ?? null);
    this.light(p, _c.setRGB(1, 0.6, 0.3), size * 3, 0.7 + size * 0.02);
    this.kick(p, size, opts.shake ?? Math.min(1.4, 0.2 + size * 0.04), Math.min(0.5, size * 0.012), _c.setRGB(1, 0.75, 0.5));
  }

  /** A rock finished off: it bursts, throwing glowing fragments and a cloud of its own dust. */
  rockBurst(b: RockBreak, push: THREE.Vector3, violent: number): void {
    const s = b.scale;
    const dust = b.color.clone().multiplyScalar(2.4);
    this.glare(b.pos, s * 1.8, _c.setRGB(2.6, 1.6, 0.8), 0.15);
    this.fireball(b.pos, Math.round(8 + s * 1.4 * violent), s * 0.9, s * 3.5 * violent, 0.9, b.velocity);
    this.sparks(b.pos, Math.round(30 + s * 6), null, 1, 90 + s * 12, _c.setRGB(3.4, 1.9, 0.7), 1.1, b.velocity);
    this.embers(b.pos, Math.round(16 + s * 3), 20 + s * 4, 4, b.velocity);
    this.puff(b.pos, Math.round(8 + s * 1.6), s * 1.1, 8 + s * 2.2, 0.3, 7, null, dust, b.velocity);
    const pushN = _w.copy(push);
    if (pushN.lengthSq() > 1e-6) pushN.normalize();
    this.chunks(b.pos, Math.round(10 + s * 3.5), Math.max(0.25, s * 0.16), 18 + s * 3.5, 1.2, b.color, pushN.lengthSq() > 0.5 ? pushN.clone() : null, b.velocity);
    this.waves.spawn(b.pos, s * 3.6, 0.9, _c.setRGB(0.9, 0.7, 0.5), null);
    this.light(b.pos, _c.setRGB(1, 0.62, 0.32), s * 4, 0.9);
    this.kick(b.pos, s, Math.min(1.5, 0.25 + s * 0.05), Math.min(0.45, s * 0.02), _c.setRGB(1, 0.8, 0.55));
  }

  /** Something big hit a planet: a fireball and a column of fire and smoke off the surface. */
  planetHit(p: THREE.Vector3, n: THREE.Vector3, size: number): void {
    const col = _c.setRGB(1, 0.6, 0.25);
    this.glare(p, size * 1.6, _c2.setRGB(5, 3.2, 1.6), 0.25);
    this.glare(p, size * 3, col, 0.7, 1.1);
    for (let i = 0; i < 18; i++) {
      dirIn(_v, n, 0.55).multiplyScalar(size * rnd(0.5, 2.2));
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: _v.x, vy: _v.y, vz: _v.z, life: rnd(2, 4.5), size: size * rnd(0.3, 0.6), size1: size * rnd(1.0, 1.8), r: 2.6, g: 1.1, b: 0.3, r1: 0.8, g1: 0.1, b1: 0.01, kind: PK.Fire, drag: 0.8 });
    }
    for (let i = 0; i < 14; i++) {
      dirIn(_v, n, 0.4).multiplyScalar(size * rnd(0.3, 1.2));
      this.smoke.emit({ x: p.x + n.x * size * 0.3, y: p.y + n.y * size * 0.3, z: p.z + n.z * size * 0.3, vx: _v.x, vy: _v.y, vz: _v.z, life: rnd(6, 10), size: size * 0.8, size1: size * 3.2, r: 0.12, g: 0.11, b: 0.1, alpha: 0.6, kind: PK.Smoke, drag: 0.3 });
    }
    this.sparks(p, 40, n, 0.7, size * 4, _c.setRGB(4, 2.2, 0.8), 2.5);
    this.waves.spawn(p.clone().addScaledVector(n, size * 0.05), size * 4.5, 2.4, _c.setRGB(1.1, 0.6, 0.3), n);
  }

  update(dt: number, time: number, camera: THREE.Camera): void {
    this.eye.copy(camera.position);
    this.glow.update(dt, time);
    this.smoke.update(dt, time);
    this.debris.update(dt, this.glow, this.smoke);
    this.waves.update(dt, camera);
    for (const l of this.lights) {
      l.age += dt;
      const t = l.age / l.life;
      l.light.intensity = t >= 1 ? 0 : l.peak * Math.pow(1 - t, 2.2) * (0.85 + 0.15 * Math.random());
    }
    // screen reactions decay
    this.flash *= Math.exp(-dt * 9);
    this.aberration *= Math.exp(-dt * 6);
    this.shake *= Math.exp(-dt * 5);
  }

  /** Upload this frame's particles; call once all immediate quads for the frame are drawn. */
  flush(): void {
    this.glow.flush();
    this.smoke.flush();
  }

  clear(): void {
    this.glow.clear();
    this.smoke.clear();
    this.debris.clear();
    this.waves.clear();
    for (const l of this.lights) {
      l.age = l.life;
      l.light.intensity = 0;
    }
    this.shake = this.flash = this.aberration = 0;
  }

  dispose(): void {
    this.glow.dispose();
    this.smoke.dispose();
    this.debris.dispose();
    this.waves.dispose();
  }
}
