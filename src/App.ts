import * as THREE from 'three';
import { createStudioScene } from './ship/studioEnv';
import { Engine, type FrameInfo } from './core/Engine';
import { Input } from './core/Input';
import { CameraRig } from './core/CameraRig';
import { Universe } from './world/Universe';
import { ORIGIN, DESTINATION } from './world/definitions';
import { SpaceDust } from './world/SpaceDust';
import { Ship } from './ship/Ship';
import { FlightController, DriveTier, TIERS } from './ship/FlightController';
import { Wormhole } from './wormhole/Wormhole';
import { WarpStreaks } from './wormhole/WarpStreaks';
import { WarpFlyby } from './world/WarpFlyby';
import { Searchlight } from './ship/Searchlight';
import { PostFX } from './post/PostFX';
import { WarpSequence, lookQuat, APPROACH_DISTANCE, type SequenceHost } from './sequence/WarpSequence';
import { Phase, PHASE_LABELS } from './sequence/PhaseTimeline';
import { bi } from './ui/fonts';
import { AudioEngine } from './audio/AudioEngine';
import { HUD } from './ui/HUD';
import { FlightInstruments } from './ui/FlightInstruments';
import { VirtualCursor } from './ui/VirtualCursor';
import { WeaponSystem, WEAPONS } from './combat/WeaponSystem';
import { WeaponHUD } from './ui/WeaponHUD';
import { Director, loadSettings, DEFAULT_SETTINGS, type DirectorSettings } from './ui/Director';
import { StartScreen, PauseScreen } from './ui/Menus';
import { NavMap } from './ui/NavMap';
import { DRIVE_TIERS } from './ui/HUD';
import { clamp, damp, lerp, smoothstep } from './utils/math';

type AppState = 'loading' | 'menu' | 'playing' | 'paused';

const DISCOVERY_RANGE = 3000;
const DORMANT_RADIUS = 150;

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Application root: builds the world, owns the main loop and routes input,
 * the warp sequence, audio, HUD and director settings.
 */
export class App implements SequenceHost {
  private engine!: Engine;
  private input!: Input;
  private rig!: CameraRig;
  private post!: PostFX;
  private pmrem!: THREE.PMREMGenerator;
  private origin!: Universe;
  private destination!: Universe;
  private active!: Universe;
  private readonly fg = new THREE.Scene();
  private readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  private readonly hemi = new THREE.HemisphereLight(0x223344, 0x05070a, 0.6);
  private ship!: Ship;
  private flight = new FlightController();
  private wormhole!: Wormhole;
  private dust!: SpaceDust;
  private warpStreaks!: WarpStreaks;
  private flyby!: WarpFlyby;
  private searchlight!: Searchlight;
  private warpFactor = 0;
  private readonly bufSize = new THREE.Vector2();
  private sequence!: WarpSequence;
  private readonly audio = new AudioEngine();
  private hud!: HUD;
  private instruments!: FlightInstruments;
  private cursor!: VirtualCursor;
  private weapons!: WeaponSystem;
  private weaponHud!: WeaponHUD;
  private readonly combatSun = new THREE.Vector3(0, 1, 0);
  private readonly aimNdc = new THREE.Vector2();
  private director!: Director;
  private startScreen!: StartScreen;
  private pauseScreen!: PauseScreen;
  private navMap!: NavMap;
  /** Black-hole proximity warning cooldown. */
  private bhWarn = 0;
  private readonly radarRanges = [2500, 5000, 12000, 26000];
  private settings: DirectorSettings = loadSettings();

  private state: AppState = 'loading';
  private demo = false;
  private energy = 100;
  private discovered = false;
  private hudVisible = true;
  private wheelZoom = 1;
  private ignoreUnlock = false;
  private collisionCooldown = 0;
  private recaptureTimer = 0;
  private readonly prevVel = new THREE.Vector3();
  private gForce = 1;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly prevShipPos = new THREE.Vector3();
  /** Phase of the streaming sky (cycles). */
  private flowTime = 0;
  /** Light from the streaming space sweeping over the hull, nose to tail, during the transit. */
  private readonly sweepLights: THREE.PointLight[] = [];
  /** The concentrated light ahead at light speed, catching the nose and upper hull. */
  private readonly beamLight = new THREE.DirectionalLight(0xcfe0ff, 0);
  /** light bounced back off the system's worlds and dust: lifts the night side out of pure black */
  private readonly bounce = new THREE.DirectionalLight(0x8fa4c8, 0.5);
  /** a faint fill from the viewer's side (the photographer's fill card) so shapes always read */
  private readonly viewFill = new THREE.DirectionalLight(0xc8d6ff, 0.36);

  async init(container: HTMLElement): Promise<void> {
    this.startScreen = new StartScreen(document.body);
    const step = async (p: number, text: string) => {
      this.startScreen.setProgress(p, text);
      await nextFrame();
    };
    try {
      await step(0.05, bi('初始化渲染器', 'INITIALISING RENDERER'));
      this.engine = new Engine(container);
      if (!this.engine.renderer.capabilities.isWebGL2) throw new Error('WebGL 2 is required.');
      this.pmrem = new THREE.PMREMGenerator(this.engine.renderer);
      this.input = new Input(this.engine.canvas);
      this.rig = new CameraRig(this.engine.camera);

      await step(0.15, bi('生成起点宇宙', 'GENERATING ORIGIN UNIVERSE'));
      this.origin = new Universe(ORIGIN);
      await step(0.3, bi('生成目标宇宙', 'GENERATING DESTINATION UNIVERSE'));
      this.destination = new Universe(DESTINATION);
      await step(0.45, bi('采集星空探针', 'CAPTURING SKY PROBES'));
      this.origin.setNebulaDensity(this.settings.nebulaDensity);
      this.destination.setNebulaDensity(this.settings.nebulaDensity);
      this.origin.capture(this.engine.renderer, this.pmrem);
      this.destination.capture(this.engine.renderer, this.pmrem);

      await step(0.58, bi('组装飞船', 'ASSEMBLING SPACECRAFT'));
      this.ship = new Ship();
      this.searchlight = new Searchlight();
      {
        // under the chin, between the nose guns
        const gun = this.ship.group.getObjectByName('hardpoint:nose-gun-L');
        this.searchlight.mount(gun?.parent ?? this.ship.group, 0, -0.32, -5.45);
      }
      this.ship.setEngineColor(new THREE.Color(0.45, 0.75, 1.0));
      {
        const studio = createStudioScene();
        this.ship.setReflections(this.pmrem.fromScene(studio.scene, 0.02));
        studio.dispose();
      }
      this.wormhole = new Wormhole();
      this.dust = new SpaceDust();
      this.warpStreaks = new WarpStreaks();
      this.flyby = new WarpFlyby();
      this.fg.add(this.flyby.near);

      this.fg.add(this.hemi, this.sun, this.sun.target, this.ship.group, this.ship.exhaust.mesh, this.wormhole.group, this.dust.mesh, this.warpStreaks.mesh);
      this.fg.add(this.beamLight, this.beamLight.target, this.bounce, this.bounce.target, this.viewFill, this.viewFill.target);
      for (let i = 0; i < 3; i++) {
        const l = new THREE.PointLight(0xffffff, 0, 0, 2);
        this.sweepLights.push(l);
        this.fg.add(l);
      }

      this.combatSun.copy(this.origin.sunDirection);
      this.weapons = new WeaponSystem(this.ship, this.engine.camera, this.audio, this.origin, this.combatSun, (power) => {
        // the railgun kicks the ship back
        this.flight.speed *= 1 - 0.18 * power;
        this.ship.velocity.addScaledVector(this.ship.forward, -40 * power);
      });
      this.fg.add(this.weapons.group);

      await step(0.7, bi('校准引力透镜', 'CALIBRATING LENS'));
      this.post = new PostFX(this.engine.renderer, this.origin.bgScene, this.fg, this.engine.camera);
      this.engine.onResize((w, h, pr) => {
        this.post.setSize(w, h, pr);
        this.instruments?.resize();
      });
      this.sequence = new WarpSequence(this.ship, this.wormhole, this.rig, this);

      this.buildUI();
      this.activateUniverse(this.origin);
      this.applySettings();
      this.engine.resize();
      this.resetScene();

      await step(0.82, bi('编译着色器', 'COMPILING SHADERS'));
      await this.precompile();
      await step(1, bi('系统就绪', 'SYSTEMS ONLINE'));
      this.startScreen.ready();
      this.state = 'menu';
      this.engine.start((f) => this.frame(f));
      (window as unknown as { __wormhole: unknown }).__wormhole = this.debugApi();
    } catch (err) {
      console.error(err);
      this.startScreen.error(`Unable to start: ${(err as Error).message}. Please use an up-to-date Chrome or Edge with hardware acceleration enabled.`);
    }
  }

  /** Compile every program up front so the first jump never hitches. */
  private async precompile(): Promise<void> {
    const r = this.engine.renderer;
    const cam = this.engine.camera;
    const hasAsync = typeof (r as unknown as { compileAsync?: unknown }).compileAsync === 'function';
    // Three.js skips invisible objects when compiling, and effects that only switch on mid-jump
    // (warp rings, the destination's bodies, transit-only parts) would then compile - and upload
    // their buffers - on the frame they first appear: the hitch when the drive starts charging.
    // Show everything for the warm-up, then restore.
    const hidden: THREE.Object3D[] = [];
    this.flyby.warm(true);
    for (const scene of [this.origin.bgScene, this.destination.bgScene, this.fg, this.destination.fgGroup, this.origin.fgGroup]) {
      scene.traverse((o) => {
        if (!o.visible) {
          hidden.push(o);
          o.visible = true;
        }
      });
    }
    for (const scene of [this.origin.bgScene, this.destination.bgScene, this.fg]) {
      if (hasAsync) await r.compileAsync(scene, cam);
      else r.compile(scene, cam);
    }
    // draw the other universe's near field once too (its asteroids live outside the fg scene)
    this.fg.add(this.destination.fgGroup);
    this.post.render(0);
    this.fg.remove(this.destination.fgGroup);
    // and the state on the far side of the jump (other environment map, other near field)
    this.activateUniverse(this.destination);
    this.post.render(0);
    this.activateUniverse(this.origin);
    // the sky probe re-taken mid-jump renders into a cube target (different program variants)
    this.setTransitMode(true);
    this.origin.capture(r, this.pmrem);
    this.destination.capture(r, this.pmrem);
    this.post.render(0);
    this.setTransitMode(false);
    for (const o of hidden) o.visible = false;
    this.flyby.warm(false);
    this.origin.capture(r, this.pmrem);
    this.destination.capture(r, this.pmrem);
    this.fg.environment = this.active.envMap;
    // Render one frame of each mode so post targets and lens shader are ready.
    this.post.render(0);
    // and the transit mode (lens off, relativistic aberration on)
    const L = this.post.scenePass.params;
    L.enabled = false;
    L.beta = 0.4;
    this.post.render(0);
    L.enabled = true;
    L.beta = 0;
  }

  // ------------------------------------------------------------------ UI
  private buildUI(): void {
    const body = document.body;
    this.instruments = new FlightInstruments(body);
    this.cursor = new VirtualCursor(body, this.engine.canvas);
    this.hud = new HUD(body);
    this.weaponHud = new WeaponHUD(this.hud.root, WEAPONS);
    this.director = new Director(body, this.settings);
    this.pauseScreen = new PauseScreen(body);
    this.navMap = new NavMap(body);
    this.hud.setVisible(true);
    this.hud.setDrive(0);

    const startAudio = () => {
      this.audio.init().then(() => {
        this.audio.setVolume(Number(this.hud.volume.value));
      });
    };
    this.startScreen.btnFree.addEventListener('click', () => {
      startAudio();
      this.startScreen.hide();
      this.state = 'playing';
      this.hud.showTitle('A', PHASE_LABELS[Phase.Cruise].title, 'Free flight · locate the anomaly', 4, PHASE_LABELS[Phase.Cruise].zh, '自由飞行 · 寻找异常信号');
      this.input.requestPointerLock();
    });
    this.startScreen.btnDemo.addEventListener('click', () => {
      startAudio();
      this.startScreen.hide();
      this.state = 'playing';
      this.startDemo();
    });

    this.hud.btnDemo.addEventListener('click', () => this.toggleDemo());
    this.hud.btnDirector.addEventListener('click', () => this.toggleDirector());
    this.hud.btnMute.addEventListener('click', () => this.toggleMute());
    this.hud.btnHud.addEventListener('click', () => this.toggleHud());
    this.hud.btnMap.addEventListener('click', () => this.toggleMap());
    this.hud.volume.addEventListener('input', () => {
      this.audio.setVolume(Number(this.hud.volume.value));
      if (this.audio.isMuted) this.toggleMute();
    });
    for (const b of [this.hud.btnDemo, this.hud.btnDirector, this.hud.btnMute, this.hud.btnHud, this.hud.btnMap]) {
      b.addEventListener('click', () => {
        this.audio.uiClick();
        b.blur();
      });
    }

    this.pauseScreen.btnResume.addEventListener('click', () => this.setPaused(false));
    this.pauseScreen.btnDemo.addEventListener('click', () => {
      this.setPaused(false);
      this.startDemo();
    });
    this.pauseScreen.btnReset.addEventListener('click', () => {
      this.setPaused(false);
      this.resetScene();
    });
    this.pauseScreen.btnDirector.addEventListener('click', () => {
      this.setPaused(false, false);
      this.director.toggle(true);
      this.hud.setDirectorOpen(true);
    });

    this.director.onChange = (_s, key) => this.applySettings(key);
    this.director.onAction = (a) => {
      this.audio.uiClick();
      if (a === 'demo') this.startDemo();
      else if (a === 'warp') this.engageWarp();
      else if (a === 'reset') this.resetScene();
      else if (a === 'defaults') this.director.resetDefaults(DEFAULT_SETTINGS);
    };

    this.engine.canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.sequence.active && !this.demo) this.input.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      const locked = this.input.pointerLocked;
      document.body.classList.toggle('locked', locked);
      if (!locked && this.state === 'playing' && !this.ignoreUnlock && !this.demo) this.setPaused(true);
      this.ignoreUnlock = false;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.setPaused(true);
    });
  }

  private applySettings(key?: keyof DirectorSettings): void {
    const s = this.settings;
    if (!key || key === 'wormholeHue') {
      this.wormhole.setHue(s.wormholeHue);
      this.warpStreaks.setColor(this.wormhole.colorA);
    }
    if (!key || key === 'warpSpeed') this.sequence.timeline.speed = s.warpSpeed;
    if (!key || key === 'shipSpeed') {
      this.flight.speedMultiplier = s.shipSpeed;
      this.sequence.shipSpeed = s.shipSpeed;
    }
    if (!key || key === 'cameraDistance') this.rig.distance = s.cameraDistance * this.wheelZoom;
    if (!key || key === 'fxIntensity') {
      this.post.bloom.strength = 0.42 * s.fxIntensity;
      this.post.uniforms.uGrain.value = 0.018 * s.fxIntensity;
    }
    if (!key || key === 'nebulaDensity') {
      this.origin.setNebulaDensity(s.nebulaDensity);
      this.destination.setNebulaDensity(s.nebulaDensity);
      if (key) this.recaptureTimer = 0.4;
    }
    if (!key || key === 'renderScale') this.engine.setRenderScale(s.renderScale);
  }

  // ------------------------------------------------------------ universes
  private activateUniverse(u: Universe): void {
    if (this.active) this.fg.remove(this.active.fgGroup);
    this.active = u;
    this.fg.add(u.fgGroup);
    this.combatSun.copy(u.sunDirection);
    this.weapons?.setUniverse(u);
    this.fg.environment = u.envMap;
    this.post.scenePass.bgScene = u.bgScene;
    u.bgScene.add(this.flyby.far);
    this.flyby.setSun(u.sunDirection);
    const other = u === this.origin ? this.destination : this.origin;
    this.post.scenePass.setCubeMaps(u.cubeTarget.texture, other.cubeTarget.texture);
    this.sun.position.copy(u.sunDirection).multiplyScalar(1000);
    this.sun.color.copy(u.sunColor);
    this.hemi.color.copy(u.def.ambient).multiplyScalar(4);
    this.dust.material.uniforms.uColor.value.copy(u.def.dustColor);
    this.wormhole.group.position.copy(u.def.wormhole.position);
    const axis = u.def.id === 'origin' ? this.tmp.copy(u.def.wormhole.position).sub(u.def.spawn.position).normalize() : this.tmp.copy(u.def.wormhole.exitDirection).negate();
    this.wormhole.setAxis(axis);
  }

  // SequenceHost ---------------------------------------------------------
  enterNextUniverse(): { wormholePos: THREE.Vector3; exitDir: THREE.Vector3; vistaDir: THREE.Vector3 } {
    const target = this.active === this.origin ? this.destination : this.origin;
    this.activateUniverse(target);
    const W = target.def.wormhole.position.clone();
    let exitDir: THREE.Vector3;
    let vista: THREE.Vector3;
    if (target.def.id === 'destination') {
      exitDir = target.def.wormhole.exitDirection.clone();
      vista = (target.def.galaxy?.position ?? new THREE.Vector3(0, 0, -1)).clone().sub(W).normalize().lerp(exitDir, 0.35).normalize();
    } else {
      exitDir = target.def.spawn.position.clone().sub(W).normalize();
      vista = target.def.planets[0].position.clone().sub(W).normalize().lerp(exitDir, 0.3).normalize();
    }
    return { wormholePos: W, exitDir, vistaDir: vista };
  }

  onPhaseEnter(phase: Phase): void {
    const L = PHASE_LABELS[phase];
    const u = this.active.def;
    switch (phase) {
      case Phase.Cruise:
        this.hud.showTitle(L.letter, L.title, `${u.name} · ${u.sector}`, 4.5, L.zh, u.nameZh);
        break;
      case Phase.Discovery:
        this.hud.showTitle(L.letter, L.title, L.subtitle, 4, L.zh, L.zhSub);
        this.hud.showAlert(bi('侦测到引力异常', 'GRAVITATIONAL ANOMALY DETECTED'), 4);
        this.audio.alert();
        break;
      case Phase.Charge:
        this.hud.showTitle(L.letter, L.title, L.subtitle, 3.5, L.zh, L.zhSub);
        this.audio.startCharge();
        break;
      case Phase.Opening:
        this.hud.showTitle(L.letter, L.title, L.subtitle, 3, L.zh, L.zhSub);
        this.audio.wormholeOpen();
        this.energy = Math.max(0, this.energy - 60);
        break;
      case Phase.Tunnel:
        this.hud.showTitle(L.letter, L.title, L.subtitle, 3.5, L.zh, L.zhSub);
        this.audio.startTunnel();
        break;
      case Phase.Arrival:
        this.hud.showTitle(L.letter, `${this.active.def.name}`, `${L.title} · ${this.active.def.sector}`, 6, this.active.def.nameZh, L.zhSub);
        this.audio.arrival();
        this.discovered = true;
        break;
    }
  }

  onSequenceFinished(): void {
    const wasDemo = this.demo;
    this.demo = false;
    this.hud.setDemoActive(false);
    this.flight.adoptVelocity(this.ship);
    this.rig.posLambda = 6;
    this.hud.toast(wasDemo ? bi('演示结束 · 交还操控', 'DEMO COMPLETE · YOU HAVE CONTROL') : bi('跃迁完成 · 交还操控', 'JUMP COMPLETE · YOU HAVE CONTROL'), 3.5);
    // the sky probe was taken on the transit path: re-take it from the system's usual vantage point
    this.active.capture(this.engine.renderer, this.pmrem);
    this.fg.environment = this.active.envMap;
  }

  setTransitMode(on: boolean, captureAt?: THREE.Vector3): void {
    // no wormhole in open space during the transit: lens off, only the relativistic aberration
    this.wormhole.group.visible = !on;
    this.dust.mesh.visible = !on;
    // at light speed only the deep sky streams past: no planets squashed into flat discs
    this.origin.setTransitView(on);
    this.destination.setTransitView(on);
    if (captureAt) {
      // re-probe the sky from the transit path, so aberration can pull in light from beyond the
      // frame (from the cube map) without visible seams; hidden by the white flashes
      this.active.capture(this.engine.renderer, this.pmrem, captureAt);
      this.fg.environment = this.active.envMap;
    }
  }

  cue(name: 'countdown' | 'flashIn' | 'flashOut', value?: number): void {
    if (name === 'countdown' && value !== undefined) {
      this.hud.tickCountdown(value);
      this.audio.countdown(value);
    } else {
      this.audio.swell(0.5);
    }
  }

  // --------------------------------------------------------------- actions
  private selectWeapon(i: number): void {
    if (this.state !== 'playing') return;
    if (this.weapons.select(i)) {
      const w = WEAPONS[i];
      this.hud.toast(bi(w.zh, w.en), 1.2);
      this.audio.beep(990, 0.06, 0.05);
    }
  }

  /** Aim at the cross, fire, and feed the weapons' screen reactions to the camera. */
  private updateWeapons(dt: number, time: number): void {
    const enabled = this.state === 'playing' && !this.sequence.active && !this.demo;
    const w = window.innerWidth;
    const h = window.innerHeight;
    // aim point: the stand-in cross while the pointer is locked, else the real mouse
    if (this.input.pointerLocked) {
      const o = this.cursor.offset;
      this.aimNdc.set((o.x / w) * 2, (-o.y / h) * 2);
    } else if (this.input.mouse.inside) this.aimNdc.set(this.input.mouse.x, this.input.mouse.y);
    else this.aimNdc.set(0, 0);
    if (!enabled) this.weapons.stand();
    if (this.sequence.active && this.weapons.drones.deployed) this.weapons.drones.dockAll();
    this.engine.camera.updateMatrixWorld();
    const fire = enabled && this.input.leftDown && !this.input.rightDown;
    this.weapons.update(dt, time, enabled, fire, this.aimNdc, w, h);
    const fx = this.weapons.fx;
    if (fx.shake > 0.01) this.rig.shake = Math.max(this.rig.shake, fx.shake);
    const L = this.post.scenePass.params;
    L.singularity.copy(this.weapons.lens);
    this.weaponHud.update(
      enabled && this.hudVisible,
      this.weapons.selected,
      this.weapons.status(),
      this.weapons.lock,
      (this.aimNdc.x * 0.5 + 0.5) * w,
      (-this.aimNdc.y * 0.5 + 0.5) * h,
      this.weapons.hitPulse,
      this.weapons.killPulse,
    );
  }

  private resetScene(): void {
    this.sequence.stop();
    this.flyby?.clear();
    this.demo = false;
    this.hud?.setDemoActive(false);
    this.audio.resetLayers();
    if (this.active !== this.origin) this.activateUniverse(this.origin);
    const sp = ORIGIN.spawn;
    lookQuat(sp.position, this.tmp.copy(sp.position).add(sp.forward), new THREE.Vector3(0, 1, 0), this.ship.group.quaternion);
    this.ship.teleport(sp.position, this.ship.group.quaternion);
    this.ship.velocity.copy(sp.forward).multiplyScalar(60);
    this.ship.charge = this.ship.warp = 0;
    this.ship.bank = this.ship.pitchLean = 0;
    this.flight.reset(60);
    this.ship.drive = 0;
    this.navMap?.clearTrail();
    this.hud?.setDrive(0);
    this.wormhole.radius = DORMANT_RADIUS;
    this.wormhole.reveal = 0.12;
    this.wormhole.openness = 0;
    this.wormhole.tear = 0;
    this.wormhole.shock = -1;
    this.energy = 100;
    this.discovered = false;
    for (const u of [this.origin, this.destination]) {
      u.asteroids.restore();
      for (const p of u.planets) p.clearImpacts();
    }
    this.weapons?.reset();
    this.rig.orbitYaw = this.rig.orbitPitch = 0;
    this.ship.group.updateMatrixWorld(true);
    this.ship.getForward(this.ship.forward);
    this.rig.chase(this.ship);
    this.rig.snap();
    this.prevShipPos.copy(this.ship.group.position);
    if (this.state === 'playing') this.hud.toast(bi('场景已重置', 'SCENE RESET'), 1.8);
  }

  private startDemo(): void {
    this.resetScene();
    this.demo = true;
    this.hud.setDemoActive(true);
    this.ignoreUnlock = true;
    this.input.exitPointerLock();
    this.director.toggle(false);
    this.hud.setDirectorOpen(false);
    this.sequence.start('demo');
  }

  private toggleDemo(): void {
    if (this.state !== 'playing') return;
    if (this.demo) {
      this.resetScene();
      this.hud.toast(bi('演示已停止', 'DEMO STOPPED'), 1.8);
    } else this.startDemo();
  }

  private engageWarp(): void {
    if (this.state !== 'playing' || this.sequence.active) return;
    // the jump drive takes over from whatever drive was running
    this.flight.tier = DriveTier.Jet;
    this.flight.tierBlend = 0;
    this.navMap.toggle(false);
    this.hud.btnMap.classList.remove('active');
    this.sequence.start('player');
    this.hud.showAlert(bi('跃迁程序启动 · 自动驾驶接管', 'WARP SEQUENCE INITIATED'), 3, 'info');
  }

  private toggleDirector(): void {
    const open = this.director.toggle();
    this.hud.setDirectorOpen(open);
    if (open) {
      this.ignoreUnlock = true;
      this.input.exitPointerLock();
    }
  }

  private toggleMap(): void {
    if (this.state !== 'playing') return;
    const open = this.navMap.toggle();
    this.hud.btnMap.classList.toggle('active', open);
    if (open) {
      this.ignoreUnlock = true;
      this.input.exitPointerLock();
    } else if (!this.demo && !this.sequence.active) this.input.requestPointerLock();
  }

  /** Select a drive tier (free flight only). */
  private setTier(t: DriveTier): void {
    if (this.state !== 'playing' || this.sequence.active || this.demo) return;
    if (t === this.flight.tier) return;
    if (t === DriveTier.Warp && this.energy < 15) {
      this.hud.showAlert(bi('能量不足 · 无法启动曲率驱动', 'INSUFFICIENT ENERGY'), 2.2);
      this.audio.beep(220, 0.2);
      return;
    }
    const up = t > this.flight.tier;
    const morph = (t >= DriveTier.Super) !== (this.flight.tier >= DriveTier.Super);
    this.flight.tier = t;
    this.hud.setDrive(t);
    this.audio.driveShift(up, morph);
    const [zh, en] = DRIVE_TIERS[t];
    const notes = ['标准推进', '无声推进 · 蓝焰', '机体变形 · 推力增强', '火焰熄灭 · 空间曲率驱动'];
    this.hud.toast(bi(`${t + 1} 档 · ${zh} · ${notes[t]}`, `${en}`), 2.2);
  }

  private toggleMute(): void {
    const m = this.audio.toggleMute();
    this.hud.setMuted(m);
  }

  private toggleHud(): void {
    this.hudVisible = !this.hudVisible;
    this.hud.setVisible(this.hudVisible);
  }

  private setPaused(p: boolean, relock = true): void {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.state = p ? 'paused' : 'playing';
    this.pauseScreen.show(p);
    if (p) {
      this.audio.suspend();
    } else {
      this.audio.resume();
      if (relock && !this.demo && !this.sequence.active) this.input.requestPointerLock();
    }
  }

  // ------------------------------------------------------------ main loop
  private handleKeys(): void {
    for (const code of this.input.consumePresses()) {
      if (this.state === 'menu') continue;
      switch (code) {
        case 'Escape':
          if (this.navMap.isOpen) this.toggleMap();
          else if (this.director.isOpen) {
            this.director.toggle(false);
            this.hud.setDirectorOpen(false);
          } else this.setPaused(this.state === 'playing');
          break;
        case 'KeyP':
          this.setPaused(this.state === 'playing');
          break;
        case 'Space':
          if (this.state === 'playing') this.engageWarp();
          break;
        case 'KeyR':
          if (this.state === 'playing' || this.state === 'paused') {
            if (this.state === 'paused') this.setPaused(false);
            this.resetScene();
          }
          break;
        case 'KeyT':
          this.toggleDemo();
          break;
        case 'Tab':
          this.toggleDirector();
          break;
        case 'KeyM':
          this.toggleMap();
          break;
        case 'KeyV':
          this.toggleMute();
          break;
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
          this.setTier(Number(code.slice(5)) - 1);
          break;
        case 'KeyH':
          this.toggleHud();
          break;
        case 'Digit5':
        case 'Digit6':
        case 'Digit7':
        case 'Digit8':
        case 'Digit9':
        case 'Digit0':
          this.selectWeapon(code === 'Digit0' ? 5 : Number(code.slice(5)) - 5);
          break;
        case 'KeyF':
          this.selectWeapon((this.weapons.selected + 1) % WEAPONS.length);
          break;
        case 'KeyL': {
          const on = this.searchlight.toggle();
          this.hud.toast(on ? '探照灯 开 SEARCHLIGHT ON' : '探照灯 关 SEARCHLIGHT OFF', 1.2);
          this.audio.uiClick();
          break;
        }
        case 'KeyG': {
          const label = this.weapons.alt();
          if (label) {
            this.hud.toast(label, 1.4);
            this.audio.uiClick();
          }
          break;
        }
      }
    }
  }

  private frame(f: FrameInfo): void {
    this.handleKeys();
    const playing = this.state === 'playing';
    const dt = playing ? f.dt : this.state === 'menu' ? f.dt * 0.5 : 0;
    const time = f.time;

    const md = this.input.consumeMouseDelta();
    const wheel = this.input.consumeWheel();
    if (wheel !== 0 && playing) {
      this.wheelZoom = clamp(this.wheelZoom * (wheel > 0 ? 1.1 : 0.9), 0.6, 2.2);
      this.rig.distance = this.settings.cameraDistance * this.wheelZoom;
    }

    this.prevShipPos.copy(this.ship.group.position);

    if (this.state === 'menu') {
      this.menuFlyby(dt, time);
    } else if (dt > 0) {
      if (this.sequence.active) {
        this.sequence.update(dt);
      } else {
        this.flight.update(dt, this.input, this.ship, this.energy, this.input.rightDown ? { dx: 0, dy: 0 } : md);
        this.updateFreeFlight(dt);
      }
      // free look orbit
      if (this.input.rightDown && !this.sequence.active) {
        this.rig.orbitYaw = clamp(this.rig.orbitYaw - md.dx * 0.005, -Math.PI, Math.PI);
        this.rig.orbitPitch = clamp(this.rig.orbitPitch - md.dy * 0.004, -0.6, 0.9);
      } else {
        this.rig.orbitYaw += (0 - this.rig.orbitYaw) * damp(2.5, dt);
        this.rig.orbitPitch += (0 - this.rig.orbitPitch) * damp(2.5, dt);
      }
    }

    // Energy economy
    if (dt > 0 && !this.sequence.active) {
      const rate = this.flight.boosting ? -14 : TIERS[this.flight.tier].energy;
      this.energy = clamp(this.energy + rate * dt, 0, 100);
      if (this.energy <= 0.5 && this.flight.tier >= DriveTier.Super) {
        this.setTier(DriveTier.Supersonic);
        this.hud.showAlert(bi('能量耗尽 · 退出高阶推进', 'ENERGY DEPLETED'), 2.5);
      }
    } else if (this.sequence.phase === Phase.Charge) {
      this.energy = Math.max(this.energy, 30 + this.ship.charge * 70);
    }

    // Camera carries the ship's motion so damping only affects framing (stable at any speed).
    // On arrival the camera position trails a little so the ship visibly bursts ahead and the camera
    // catches up as it decelerates; the look target always keeps up so the view never turns back.
    if (dt > 0 && this.state !== 'menu') {
      this.tmp.copy(this.ship.group.position).sub(this.prevShipPos);
      const arriving = this.sequence.phase === Phase.Arrival;
      if (this.tmp.lengthSq() < 4e6) this.rig.carry(this.tmp, arriving ? 0.55 : 1, 1);
    }
    this.rig.update(dt);

    // Ship visuals: the jump sequence flies on the blue supersonic look, free flight on the selected tier
    this.ship.drive = this.sequence.active ? 1 : this.state === 'menu' ? 0 : this.flight.tierBlend;
    this.ship.update(dt, time, this.engine.pixelRatio);
    this.searchlight.update(dt, !this.sequence.active && this.state !== 'menu');
    this.updateSweepLights();
    this.updateWeapons(dt, time);

    // Wormhole + lens
    this.updateWormholeFx(dt, time);

    // World
    const pr = this.engine.pixelRatio;
    this.origin.update(dt, time, this.engine.camera, pr, this.active === this.origin);
    this.destination.update(dt, time, this.engine.camera, pr, this.active === this.destination);
    this.dust.update(this.engine.camera.position, this.ship.velocity);
    this.updateWarpStreaks(dt);

    if (this.recaptureTimer > 0 && (this.recaptureTimer -= f.dt) <= 0) {
      this.origin.capture(this.engine.renderer, this.pmrem);
      this.destination.capture(this.engine.renderer, this.pmrem);
      this.activateUniverse(this.active);
    }

    this.updatePost(time);
    this.updateAudio();
    this.updateHud(f);
    this.post.render(f.dt);
  }

  private menuFlyby(dt: number, time: number): void {
    // Slow cinematic orbit behind the title screen.
    const s = this.ship;
    s.velocity.copy(s.getForward(this.tmp)).multiplyScalar(40);
    s.group.position.addScaledVector(s.velocity, dt);
    s.throttle = 0.45;
    const a = time * 0.08;
    this.rig.orbit(s.group.position, 30, 2.2 + Math.sin(a) * 0.9, 0.12 + Math.sin(a * 0.7) * 0.08, this.tmp2.copy(s.group.position).addScaledVector(s.forward, 6));
    this.rig.posLambda = 2;
    this.tmp.copy(s.group.position).sub(this.prevShipPos);
    this.rig.carry(this.tmp, 1);
  }

  private updateFreeFlight(dt: number): void {
    const s = this.ship;
    const dist = s.group.position.distanceTo(this.wormhole.group.position);
    // Discovery: the anomaly reveals itself as you approach.
    if (!this.discovered && dist < DISCOVERY_RANGE) {
      this.discovered = true;
      this.onPhaseEnter(Phase.Discovery);
    }
    const targetReveal = this.discovered ? 1 : 0.12;
    this.wormhole.reveal += (targetReveal - this.wormhole.reveal) * damp(0.8, dt);
    this.wormhole.radius += (DORMANT_RADIUS - this.wormhole.radius) * damp(1, dt);
    this.wormhole.openness += (0 - this.wormhole.openness) * damp(1, dt);
    this.wormhole.tear = 0;
    this.wormhole.shock = -1;

    // Don't let the player fly into the throat without the drive: gentle repulsion.
    if (dist < this.wormhole.radius * 2.2) {
      const push = this.tmp.copy(s.group.position).sub(this.wormhole.group.position).normalize();
      s.group.position.addScaledVector(push, (this.wormhole.radius * 2.2 - dist) * damp(3, dt));
      if (this.collisionCooldown <= 0) {
        this.hud.showAlert(bi('喉口不稳定 · 按 SPACE 启动曲速', 'THROAT UNSTABLE'), 2.5);
        this.collisionCooldown = 3;
      }
    }

    // Black hole: gravity well, and a hard limit well outside the photon sphere
    this.bhWarn -= dt;
    const bh = this.active.blackHole;
    if (bh) {
      const toBh = this.tmp.copy(bh.position).sub(s.group.position);
      const dBh = toBh.length() / bh.rs;
      if (dBh < 14) {
        toBh.normalize();
        s.group.position.addScaledVector(toBh, Math.min(900, 260 * Math.pow(14 / dBh, 2)) * dt);
        this.rig.shake = Math.max(this.rig.shake, 0.25 * (1 - dBh / 14));
        if (this.bhWarn <= 0) {
          this.bhWarn = 4;
          this.hud.showAlert(bi('引力警告 · 正在接近事件视界', 'EVENT HORIZON PROXIMITY'), 3);
          this.audio.alert();
        }
        if (dBh < 5) {
          s.group.position.addScaledVector(toBh, -(5 - dBh) * bh.rs * damp(3, dt));
          this.flight.speed *= 0.9;
        }
      }
    }

    // Asteroid collisions (the warp bubble pushes rocks aside)
    this.collisionCooldown -= dt;
    const d = this.flight.tier === DriveTier.Warp ? Infinity : this.active.asteroids.nearest(s.group.position, this.tmp2);
    if (d < 3.5) {
      const n = this.tmp.copy(s.group.position).sub(this.tmp2).normalize();
      s.group.position.addScaledVector(n, 3.5 - d + 0.5);
      this.flight.speed *= 0.35;
      if (this.collisionCooldown <= 0) {
        this.collisionCooldown = 0.6;
        this.rig.shake = 1.2;
        this.audio.impact(1);
        this.hud.hit();
        this.hud.showAlert(bi('船体撞击', 'HULL IMPACT'), 1.6);
        this.energy = Math.max(0, this.energy - 8);
      }
    } else {
      this.rig.shake = Math.max(0, this.rig.shake - dt * 2.5);
    }
    this.rig.chase(s);
    this.rig.posLambda = 7;
    this.hud.showPrompt(this.discovered && this.state === 'playing');
  }

  /**
   * At light speed the space ahead is a source of light: bright streaks of it slide over the
   * hull from nose to tail, so the ship catches moving reflections and glints of the flow.
   */
  private updateSweepLights(): void {
    const fx = this.sequence.fx;
    const s = this.ship;
    // fill lights ride with the ship: bounce from opposite the sun, soft fill from the camera
    const cam = this.engine.camera.position;
    this.bounce.target.position.copy(s.group.position);
    this.bounce.position.copy(s.group.position).addScaledVector(this.active.sunDirection, -1000).addScaledVector(this.tmp.set(0, 1, 0), -300);
    this.viewFill.target.position.copy(s.group.position);
    this.viewFill.position.copy(cam).addScaledVector(this.tmp.set(0, 1, 0).applyQuaternion(this.engine.camera.quaternion), 20);
    const on = this.sequence.active ? smoothstep(0.2, 0.8, s.warp) * (fx.inTransit ? 1 : 0.6) * Math.min(1.3, this.settings.fxIntensity) : 0;
    const fwd = s.forward;
    const up = this.tmp2.set(0, 1, 0).applyQuaternion(s.group.quaternion);
    const side = this.tmp.crossVectors(fwd, up).normalize();
    this.beamLight.position.copy(s.group.position).addScaledVector(fwd, 100).addScaledVector(up, 45);
    this.beamLight.target.position.copy(s.group.position);
    this.beamLight.intensity = on * (0.35 + fx.surge * 0.3);
    const tints = [0x9fc4ff, 0xffffff, 0xffc89a];
    for (let i = 0; i < this.sweepLights.length; i++) {
      const l = this.sweepLights[i];
      // (always in the scene, only dimmed: a changing light count would recompile every shader)
      if (on <= 0.001) {
        l.intensity = 0;
        continue;
      }
      // each light rides the flow: from ahead of the nose, over the hull, away past the tail
      const ph = (this.flowTime * 0.8 + i / this.sweepLights.length) % 1;
      const a = i * 2.1 + Math.floor(this.flowTime * 0.8 + i / this.sweepLights.length) * 2.4;
      l.position
        .copy(s.group.position)
        .addScaledVector(fwd, 34 - ph * 68)
        .addScaledVector(side, Math.cos(a) * 5)
        .addScaledVector(up, 2.5 + Math.abs(Math.sin(a)) * 3);
      const bell = Math.pow(Math.sin(Math.PI * ph), 2);
      l.color.setHex(tints[i]);
      // (the hull is polished metal: modest lights give crisp moving glints instead of a white-out)
      l.intensity = on * bell * (22 + fx.surge * 26);
    }
  }

  /** Light-speed star streaks: driven by the ship's warp factor (and, faintly, by high cruise speed). */
  private updateWarpStreaks(dt: number): void {
    const seqWarp = this.sequence.active ? this.ship.warp : 0;
    const v = this.ship.velocity.length();
    const wd = this.sequence.active ? 0 : smoothstep(2.15, 2.9, this.flight.tierBlend);
    const cruise = this.sequence.active ? 0 : smoothstep(400, 2200, v) * 0.22 + wd * smoothstep(1200, 6000, v) * 0.5;
    const target = Math.max(seqWarp, cruise);
    this.warpFactor += (target - this.warpFactor) * damp(10, dt);
    const wf = this.warpFactor;
    const k = Math.min(1.4, this.settings.fxIntensity);
    // streaks stay visible down to low warp, where they shorten into slowly drifting stars
    const fx = this.sequence.fx;
    const vis = smoothstep(0.03, 0.6, wf) * k;
    // drive surges kick the streaks forward with the streaming sky
    const speed = (120 + Math.pow(wf, 1.6) * 7200) * (1 + fx.surge * 0.8);
    // the streaks spiral with the vortex of streaming space
    const twist = 0.08 * wf + fx.twist * 0.5;
    // at full warp thin the field out: the streaming sky itself carries the motion, the streaks
    // are only the nearest stars whipping past, not a wall of white dashes
    const density = lerp(1, fx.inTransit ? 0.45 : 0.75, smoothstep(0.6, 1, wf));
    // the warp frame: worlds, gas banks and rubble streaming past at curvature speed
    const flyOn = this.state === 'playing' || this.state === 'paused' ? wd : 0;
    this.flyby.update(dt, flyOn, 9000 + v * 6, this.engine.camera.position, this.ship.forward);
    this.engine.renderer.getDrawingBufferSize(this.bufSize);
    this.warpStreaks.update(dt, vis * lerp(1, 0.8, smoothstep(0.6, 1, wf)) * (1 + fx.surge * 0.4), speed, 0.04 + fx.surge * 0.02, twist, density, this.bufSize.x, this.bufSize.y, this.engine.pixelRatio);
    // the sky streams faster the harder the drive pushes
    this.flowTime += dt * (0.5 + fx.surge * 0.9) * (0.4 + 0.6 * smoothstep(0.1, 1, wf));
  }

  private updateWormholeFx(dt: number, time: number): void {
    const w = this.wormhole;
    w.update(dt, time, this.engine.pixelRatio);
    const fx = this.sequence.fx;
    const L = this.post.scenePass.params;
    const k = this.settings.fxIntensity;
    L.position.copy(w.group.position);
    L.radius = w.radius;
    const reveal = w.reveal;
    L.strength = lerp(0.9, fx.lensStrength, reveal) * (0.75 + 0.25 * k);
    if (this.sequence.phase === Phase.Arrival) {
      // just out of the throat the camera is still inside the lens: a point-mass lens is
      // meaningless there (it folds the sky into dark lobes), so it grows back in with distance
      const D = this.engine.camera.position.distanceTo(w.group.position);
      L.strength *= smoothstep(1.3, 3.6, D / Math.max(1, w.radius));
    }
    // the lens is off in open space during the transit and while the exit throat is still too close
    // to matter, so the smeared space compression carries on seamlessly from the transit
    const nearExit = this.sequence.phase === Phase.Arrival && this.sequence.fx.smear > 0.08;
    L.enabled = !fx.inTransit && !nearExit;
    L.swirl = (this.sequence.active ? fx.lensSwirl : 0.15 * reveal) * k;
    L.tear = fx.tear * Math.min(1.3, k);
    L.throat = clamp(reveal * (0.55 + 0.45 * w.openness), 0, 1);
    L.shock = fx.lensShock;
    L.dispersion = k;
    L.colorA.copy(w.colorA);
    L.colorB.copy(w.colorB);
    this.post.scenePass.setTime(time);
  }

  private updatePost(time: number): void {
    const u = this.post.uniforms;
    const fx = this.sequence.fx;
    const k = this.settings.fxIntensity;
    u.uTime.value = time;
    const phase = this.sequence.phase;
    const heavy = phase === Phase.Opening ? 0.45 : phase === Phase.Tunnel ? 0.3 : phase === Phase.Arrival ? 0.25 : 0;
    const bloomTarget = 0.42 * k * (1 - heavy);
    this.post.bloom.strength += (bloomTarget - this.post.bloom.strength) * 0.08;
    u.uAberration.value = fx.aberration * k;
    // free-flight warp: the streaming scenery blurs toward the vanishing point, edges fringe
    const wdPost = this.sequence.active || this.state === 'menu' ? 0 : smoothstep(2.15, 2.9, this.flight.tierBlend) * smoothstep(800, 3000, this.ship.velocity.length());
    u.uRadialBlur.value = Math.max(fx.radialBlur, wdPost * 0.3) * Math.min(1.4, k);
    u.uFlash.value = fx.flash;
    const cf = this.weapons.fx;
    if (cf.flash > fx.flash) {
      u.uFlash.value = cf.flash;
      u.uFlashColor.value.copy(cf.flashColor);
    } else u.uFlashColor.value.setRGB(1, 1, 1);
    u.uAberration.value += cf.aberration;
    u.uAberration.value += wdPost * 0.0025 * k;
    u.uFade.value = fx.fade;
    u.uWarpTint.value = fx.warpTint * k;
    // Space compression at light speed (relativistic aberration): the sky squeezes toward the
    // direction of travel as warp builds and springs back open while the ship slows down.
    const L = this.post.scenePass.params;
    const kb = Math.min(1.15, 0.5 + 0.5 * k);
    if (this.sequence.active) {
      L.beta = fx.beta * kb;
      L.smear = fx.smear;
    } else {
      // a hint of it at high speed in free flight; the warp drive squeezes the sky properly
      const wd = smoothstep(2.15, 2.9, this.flight.tierBlend);
      const v = this.ship.velocity.length();
      L.beta = Math.max(0.35 * this.warpFactor, wd * (0.24 + 0.26 * smoothstep(1500, 6000, v))) * kb;
      L.smear = wd * 0.3;
    }
    L.velDir.copy(this.ship.forward);
    const kf = Math.min(1.3, k);
    L.flow = fx.flow * kf;
    L.flowTime = this.flowTime;
    L.twist = fx.twist * kf;
    L.ripple = fx.ripple * kf;
    L.spectral = fx.spectral * kf;
    // the warp bubble sits around the nose: its front cap curves out ahead of the ship
    const wdFree = this.sequence.active || this.state === 'menu' ? 0 : smoothstep(2.15, 2.9, this.flight.tierBlend);
    L.bubble = Math.max(fx.bubble, wdFree * 0.4) * kf;
    // the Alcubierre bubble around the whole ship: contracting ahead, expanding behind
    L.drive = wdFree * kf;
    L.drivePos.copy(this.ship.group.position);
    L.driveSize.set(34, 15);
    // behind the tail the drive stretches space out: the wake of the curvature drive
    L.wake = Math.max(wdFree, fx.inTransit ? fx.bubble * 0.45 : 0) * kf;
    L.wakeLength = 70;
    L.wakePos.copy(this.ship.group.position).addScaledVector(this.ship.forward, -8);
    // a sheath of compressed space hugging the nose (tip 7.4 ahead of the centre) and running back
    // along the forward hull
    L.bubbleRadius = 10;
    L.bubblePos.copy(this.ship.group.position).addScaledVector(this.ship.forward, 8.4);
    // streaks give way where they cross it, so the bending shows in the sky behind
    this.tmp2.copy(this.ship.group.position).addScaledVector(this.ship.forward, 5);
    this.tmp.copy(this.tmp2).project(this.engine.camera);
    const dist = Math.max(1, this.engine.camera.position.distanceTo(this.tmp2));
    const ndcR = (5 / dist) * this.engine.camera.projectionMatrix.elements[5];
    this.warpStreaks.setClear(Math.min(1, Math.max(fx.bubble, wdFree)) * 0.8, this.tmp.x, this.tmp.y, ndcR);
    // a gentle lens-like swell around the vanishing point on top of it
    u.uWarpCurve.value = smoothstep(0.1, 1, this.warpFactor) * 0.18 * Math.min(1.3, k);
    u.uTintColor.value.copy(this.wormhole.colorA);
    const lb = this.demo || this.sequence.active ? Math.max(fx.letterbox, this.demo ? 1 : 0) : 0;
    u.uLetterbox.value += (lb - u.uLetterbox.value) * 0.06;
    // blur centre follows the wormhole when visible, otherwise screen centre
    this.tmp.copy(this.wormhole.group.position).project(this.engine.camera);
    const onScreen = this.tmp.z < 1 && Math.abs(this.tmp.x) < 1 && Math.abs(this.tmp.y) < 1 && !fx.inTransit;
    const target = onScreen ? this.tmp2.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5, 0) : this.tmp2.set(0.5, 0.5, 0);
    u.uBlurCenter.value.lerp(new THREE.Vector2(target.x, target.y), 0.1);
  }

  private updateAudio(): void {
    if (!this.audio.ready) return;
    const s = this.ship;
    const speed = this.sequence.active ? this.sequence.currentSpeed : s.velocity.length();
    this.audio.setEngine(s.throttle, speed, s.warp, s.drive);
    if (this.sequence.phase === Phase.Charge) this.audio.setCharge(s.charge);
    if (this.sequence.fx.inTransit) this.audio.setTunnel(this.sequence.fx.transitIntensity, clamp(this.sequence.timeline.progress, 0, 1));
  }

  private updateHud(f: FrameInfo): void {
    const s = this.ship;
    const cam = this.engine.camera;
    const seq = this.sequence;
    const fx = seq.fx;
    const speed = seq.active ? Math.max(seq.currentSpeed, s.velocity.length() * (fx.inTransit ? 1 : 0)) : s.velocity.length();
    const dist = Math.max(0, s.group.position.distanceTo(this.wormhole.group.position) - this.wormhole.radius);

    // G-force estimate from acceleration
    const dtv = Math.max(f.dt, 1e-3);
    const acc = this.tmp.copy(s.velocity).sub(this.prevVel).length() / dtv;
    this.prevVel.copy(s.velocity);
    this.gForce += (1 + Math.min(acc / 98, 9) - this.gForce) * damp(4, f.dt);

    // warp drive status
    let status = bi('待命', 'STANDBY');
    let charge = 0;
    let hot = false;
    switch (seq.phase) {
      case Phase.Cruise: status = bi('待命 · 巡航', 'STANDBY'); break;
      case Phase.Discovery: status = bi('航向锁定 · 接近中', 'APPROACH'); charge = 0.05; break;
      case Phase.Charge: status = bi(`充能 ${Math.round(s.charge * 100)}%`, 'CHARGING'); charge = s.charge; hot = s.charge > 0.7; break;
      case Phase.Opening: status = bi('引擎全开 · 突破中', 'BREACHING'); charge = 1; hot = true; break;
      case Phase.Tunnel: status = bi('光速穿越中', 'IN TRANSIT'); charge = 1; hot = true; break;
      case Phase.Arrival: status = bi('冷却中', 'COOLDOWN'); charge = Math.max(0, 1 - seq.timeline.progress); break;
      default:
        if (this.discovered) status = dist > APPROACH_DISTANCE ? bi('就绪 · 可自动驾驶', 'READY') : bi('就绪 · 进入跃迁范围', 'IN RANGE');
        else status = bi('待命 · 无目标', 'NO TARGET');
    }

    // project wormhole marker
    const p = this.tmp.copy(this.wormhole.group.position).applyMatrix4(cam.matrixWorldInverse);
    const behind = p.z > 0;
    const ndc = this.tmp2.copy(this.wormhole.group.position).project(cam);
    const w = window.innerWidth;
    const h = window.innerHeight;
    let sx = (ndc.x * 0.5 + 0.5) * w;
    let sy = (-ndc.y * 0.5 + 0.5) * h;
    const onScreen = !behind && Math.abs(ndc.x) < 0.92 && Math.abs(ndc.y) < 0.88;
    let angle = 0;
    if (!onScreen) {
      let dx = ndc.x;
      let dy = -ndc.y;
      if (behind) {
        dx = -dx;
        dy = -dy;
      }
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const m = Math.min((w / 2 - 60) / Math.abs(dx || 1e-6), (h / 2 - 60) / Math.abs(dy || 1e-6));
      sx = w / 2 + dx * m;
      sy = h / 2 + dy * m;
      angle = Math.atan2(dy, dx) + Math.PI / 2;
    }
    const camDist = Math.max(1, -p.z);
    const size = ((this.wormhole.radius * 2.6) / camDist / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) * (h / 2);
    const cinematic = this.demo || seq.active || this.state === 'menu';
    // no aiming cross while the ship flies itself
    document.body.classList.toggle('autopilot', this.demo || seq.active);

    this.hud.setDrive(seq.active ? 0 : this.flight.tier, seq.active || this.demo);
    const tierIdx = seq.active ? 0 : this.flight.tier;
    this.navMap.setRadarVisible(this.hudVisible && this.state !== 'menu' && !cinematic);
    this.navMap.update(f.dt, {
      position: s.group.position,
      forward: s.forward,
      bodies: this.mapBodies(),
      universe: this.active.def.name,
      universeZh: this.active.def.nameZh,
      sector: this.active.def.sector,
      speed,
      radarRange: this.radarRanges[tierIdx],
    });

    this.hud.update(f.dt, {
      fps: f.fps,
      speed,
      inWarp: fx.inTransit,
      enginePower: s.throttle,
      energy: this.energy,
      warpStatus: status,
      warpCharge: charge,
      warpHot: hot,
      coords: s.group.position,
      distance: dist,
      sector: this.active.def.sector,
      universe: bi(this.active.def.nameZh, this.active.def.name),
      phase: seq.phase,
      freePhase: this.discovered ? Phase.Discovery : Phase.Cruise,
      journey: seq.active ? seq.timeline.journeyProgress : 0,
      cinematic,
      target: { x: sx, y: sy, visible: this.wormhole.reveal > 0.3 || seq.active, onScreen, angle, size },
      boosting: this.flight.boosting,
    });

    // flight instruments
    const fwd = s.forward;
    const heading = (THREE.MathUtils.radToDeg(Math.atan2(fwd.x, -fwd.z)) + 360) % 360;
    const pitch = THREE.MathUtils.radToDeg(Math.asin(clamp(fwd.y, -1, 1)));
    const right = this.tmp.set(1, 0, 0).applyQuaternion(s.group.quaternion);
    const up = this.tmp2.set(0, 1, 0).applyQuaternion(s.group.quaternion);
    const roll = Math.atan2(right.y, up.y) + s.bank * 0.5;
    this.cursor.update(f.dt, this.state === 'playing' && !cinematic);
    this.instruments.draw({
      heading,
      pitch,
      roll,
      speed,
      power: s.throttle,
      g: this.gForce,
      warp: s.warp,
      alpha: !this.hudVisible || this.state === 'menu' ? 0 : cinematic ? 0.35 : 0.9,
      locked: seq.active,
      marker: !cinematic,
    });
  }

  private mapCache: { u: Universe; bodies: ReturnType<Universe['mapBodies']> } | null = null;
  private mapBodies() {
    if (!this.mapCache || this.mapCache.u !== this.active) this.mapCache = { u: this.active, bodies: this.active.mapBodies() };
    return this.mapCache.bodies;
  }

  private debugApi() {
    return {
      app: this,
      startDemo: () => this.startDemo(),
      engageWarp: () => this.engageWarp(),
      reset: () => this.resetScene(),
      play: () => {
        this.startScreen.hide();
        this.state = 'playing';
      },
      phase: () => this.sequence.phase,
      /** Advance the simulation by `seconds` in fixed steps (for automated tests). */
      advance: (seconds: number, step = 1 / 30) => {
        const n = Math.ceil(seconds / step);
        for (let i = 0; i < n; i++) {
          // step ship, carry and camera exactly as a real frame does
          this.prevShipPos.copy(this.ship.group.position);
          if (this.sequence.active) this.sequence.update(step);
          this.tmp.copy(this.ship.group.position).sub(this.prevShipPos);
          const arriving = this.sequence.phase === Phase.Arrival;
          if (this.tmp.lengthSq() < 4e6) this.rig.carry(this.tmp, arriving ? 0.55 : 1, 1);
          this.rig.update(step);
          this.updateWarpStreaks(step);
        }
        return this.sequence.phase;
      },
      info: () => this.engine.renderer.info,
      setTier: (t: number) => this.setTier(t),
      map: () => this.toggleMap(),
    };
  }

  dispose(): void {
    this.engine.stop();
    this.post.dispose();
    this.origin.dispose();
    this.destination.dispose();
    this.ship.dispose();
    this.cursor.dispose();
    this.weapons.dispose();
    this.wormhole.dispose();
    this.dust.dispose();
    this.flyby.dispose();
    this.searchlight.dispose();
    this.warpStreaks.dispose();
    this.pmrem.dispose();
    this.input.dispose();
    this.audio.dispose();
    this.engine.dispose();
  }
}
