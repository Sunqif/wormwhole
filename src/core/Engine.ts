import * as THREE from 'three';

export interface FrameInfo {
  dt: number;
  time: number;
  fps: number;
}

/** Owns the WebGL renderer, the main camera, resizing and the frame loop. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  private readonly clock = new THREE.Timer();
  private running = false;
  private rafId = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fps = 60;
  private time = 0;
  private renderScale = 1;
  private readonly resizeHandlers: ((w: number, h: number, pr: number) => void)[] = [];
  private frameHandler: ((f: FrameInfo) => void) | null = null;
  private readonly onResizeBound = () => this.resize();

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.canvas = this.renderer.domElement;
    this.canvas.id = 'scene';
    container.appendChild(this.canvas);

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.5, 60000);
    window.addEventListener('resize', this.onResizeBound);
    this.resize();
  }

  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, 2) * this.renderScale;
  }

  /** Render resolution multiplier (0.5 – 1.25). */
  setRenderScale(s: number): void {
    this.renderScale = s;
    this.resize();
  }

  onResize(fn: (w: number, h: number, pr: number) => void): void {
    this.resizeHandlers.push(fn);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const fn of this.resizeHandlers) fn(w, h, this.pixelRatio);
  }

  start(onFrame: (f: FrameInfo) => void): void {
    this.frameHandler = onFrame;
    if (this.running) return;
    this.running = true;
    this.clock.reset();
    const loop = (ts: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      this.clock.update(ts);
      // Clamp dt so tab switches or hitches never explode the simulation.
      const dt = Math.min(this.clock.getDelta(), 1 / 20);
      this.time += dt;
      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsAccum >= 0.5) {
        this.fps = this.fpsFrames / this.fpsAccum;
        this.fpsAccum = 0;
        this.fpsFrames = 0;
      }
      this.frameHandler?.({ dt, time: this.time, fps: this.fps });
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.onResizeBound);
    this.renderer.dispose();
    this.canvas.remove();
  }
}
