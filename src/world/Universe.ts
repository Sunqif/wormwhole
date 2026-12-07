import * as THREE from 'three';
import { SkyDome } from './SkyDome';
import { Starfield } from './Starfield';
import { Planet, type PlanetOptions } from './Planet';
import { Sun } from './Sun';
import { Nebula } from './Nebula';
import { DustClouds } from './DustClouds';
import { Galaxy } from './Galaxy';
import { AsteroidField } from './Asteroids';

export type UniverseId = 'origin' | 'destination';

export interface UniverseDefinition {
  id: UniverseId;
  name: string;
  /** Chinese name. */
  nameZh: string;
  sector: string;
  seed: number;
  spawn: { position: THREE.Vector3; forward: THREE.Vector3 };
  wormhole: { position: THREE.Vector3; exitDirection: THREE.Vector3 };
  sky: {
    base: THREE.Color;
    nebulaA: THREE.Color;
    nebulaB: THREE.Color;
    band: THREE.Color;
    bandNormal: THREE.Vector3;
    core?: THREE.Vector3;
  };
  stars: { count: number; colorBias: number; brightness: number };
  nebula: { count: number; colors: THREE.Color[]; focus?: THREE.Vector3 };
  suns: { position: THREE.Vector3; radius: number; color: THREE.Color; intensity: number }[];
  planets: PlanetOptions[];
  galaxy?: { position: THREE.Vector3; rotation: THREE.Euler; radius: number; core: THREE.Color; arm: THREE.Color; dust: THREE.Color };
  asteroids: {
    count: number;
    center: THREE.Vector3;
    extent: THREE.Vector3;
    tint: THREE.Color;
    corridorRadius: number;
  };
  ambient: THREE.Color;
  dustColor: THREE.Color;
}

/**
 * One self-contained universe. Everything that is "far" lives in `bgScene`
 * (it is gravitationally lensed by the wormhole); near objects (asteroids)
 * live in `fgGroup` and are drawn on top, unlensed.
 */
export class Universe {
  readonly def: UniverseDefinition;
  readonly bgScene = new THREE.Scene();
  readonly fgGroup = new THREE.Group();
  readonly sunDirection = new THREE.Vector3();
  readonly sunColor = new THREE.Color();
  readonly cubeTarget: THREE.WebGLCubeRenderTarget;
  envMap: THREE.Texture | null = null;

  private readonly skyGroup = new THREE.Group();
  private readonly sky: SkyDome;
  private readonly stars: Starfield;
  private readonly nebula: Nebula;
  private readonly dustClouds: DustClouds;
  private readonly planets: Planet[] = [];
  private readonly suns: Sun[] = [];
  private readonly galaxy?: Galaxy;
  readonly asteroids: AsteroidField;
  private readonly cubeCamera: THREE.CubeCamera;
  private nebulaDensity = 1;

  constructor(def: UniverseDefinition) {
    this.def = def;
    const primary = def.suns[0];
    this.sunDirection.copy(primary.position).sub(def.wormhole.position).normalize();
    this.sunColor.copy(primary.color);

    this.sky = new SkyDome({ ...def.sky, seed: def.seed * 0.13 });
    this.stars = new Starfield({
      count: def.stars.count,
      seed: def.seed,
      bandNormal: def.sky.bandNormal,
      colorBias: def.stars.colorBias,
      brightness: def.stars.brightness,
    });
    this.skyGroup.add(this.sky.mesh, this.stars.far, this.stars.galaxies, this.stars.bright);
    this.bgScene.add(this.skyGroup, this.stars.mid);

    this.nebula = new Nebula({
      count: def.nebula.count,
      seed: def.seed + 11,
      colors: def.nebula.colors,
      minDist: 2600,
      maxDist: 7500,
      minSize: 1600,
      maxSize: 4200,
      focus: def.nebula.focus,
      focusSpread: 0.45,
    });
    this.bgScene.add(this.nebula.group);

    this.dustClouds = new DustClouds({
      count: 16,
      seed: def.seed + 23,
      bandNormal: def.sky.bandNormal,
      minDist: 5200,
      maxDist: 8200,
      minSize: 1100,
      maxSize: 2600,
      rim: def.sky.band,
    });
    this.bgScene.add(this.dustClouds.group);

    for (const s of def.suns) {
      const sun = new Sun(s.position, s.radius, s.color, s.intensity);
      this.suns.push(sun);
      this.bgScene.add(sun.group);
    }
    for (const p of def.planets) {
      const planet = new Planet({ ...p, fill: p.fill ?? def.ambient.clone().multiplyScalar(1.2) }, this.sunDirection, this.sunColor);
      this.planets.push(planet);
      this.bgScene.add(planet.group);
    }
    if (def.galaxy) {
      this.galaxy = new Galaxy({
        count: 70000,
        radius: def.galaxy.radius,
        arms: 3,
        seed: def.seed + 5,
        coreColor: def.galaxy.core,
        armColor: def.galaxy.arm,
        dustColor: def.galaxy.dust,
      });
      this.galaxy.group.position.copy(def.galaxy.position);
      this.galaxy.group.rotation.copy(def.galaxy.rotation);
      this.bgScene.add(this.galaxy.group);
    }

    this.asteroids = new AsteroidField({
      count: def.asteroids.count,
      seed: def.seed + 3,
      center: def.asteroids.center,
      extent: def.asteroids.extent,
      tint: def.asteroids.tint,
      minScale: 0.6,
      maxScale: 9,
      corridor: {
        from: def.spawn.position.clone().addScaledVector(def.spawn.forward, -400),
        to: def.wormhole.position,
        radius: def.asteroids.corridorRadius,
      },
    });
    this.fgGroup.add(this.asteroids.group);

    this.cubeTarget = new THREE.WebGLCubeRenderTarget(1024, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.cubeTarget.texture.userData.shared = true;
    this.cubeCamera = new THREE.CubeCamera(1, 60000, this.cubeTarget);
  }

  /** Render the far universe into a cube map (used for lensing fallback, the wormhole throat view and reflections). */
  capture(renderer: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator, at?: THREE.Vector3): void {
    const p = at ? at.clone() : this.def.wormhole.position.clone().lerp(this.def.spawn.position, 0.5);
    this.skyGroup.position.copy(p);
    this.stars.update(0, p, 1);
    this.cubeCamera.position.copy(p);
    this.cubeCamera.update(renderer, this.bgScene);
    if (this.envMap) this.envMap.dispose();
    this.envMap = pmrem.fromCubemap(this.cubeTarget.texture).texture;
  }

  /**
   * Light-speed transit view: solid bodies (planets, suns, the galaxy, asteroids) are hidden, so
   * only the deep sky (stars, nebulae, the band) is compressed and streams past, never a
   * flat, squashed planet disc.
   */
  setTransitView(on: boolean): void {
    for (const p of this.planets) p.group.visible = !on;
    for (const s of this.suns) s.group.visible = !on;
    if (this.galaxy) this.galaxy.group.visible = !on;
    this.fgGroup.visible = !on;
  }

  setNebulaDensity(d: number): void {
    this.nebulaDensity = d;
    this.sky.setDensity(d);
    this.nebula.setDensity(d);
  }

  get nebulaDensityValue(): number {
    return this.nebulaDensity;
  }

  update(dt: number, time: number, camera: THREE.Camera, pixelRatio: number, active: boolean): void {
    this.skyGroup.position.copy(camera.position);
    this.stars.update(time, camera.position, pixelRatio);
    this.nebula.update(time);
    for (const p of this.planets) p.update(dt, time);
    for (const s of this.suns) s.update(time);
    this.galaxy?.update(dt, pixelRatio);
    if (active) this.asteroids.update(dt);
  }

  dispose(): void {
    this.sky.dispose();
    this.stars.dispose();
    this.nebula.dispose();
    this.dustClouds.dispose();
    for (const p of this.planets) p.dispose();
    for (const s of this.suns) s.dispose();
    this.galaxy?.dispose();
    this.asteroids.dispose();
    this.cubeTarget.dispose();
    this.envMap?.dispose();
  }
}
