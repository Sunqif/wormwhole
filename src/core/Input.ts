/**
 * Keyboard + mouse input with pointer lock support.
 * Exposes held keys, per-frame mouse deltas, the normalised mouse position
 * (for steering without pointer lock), wheel and one-shot key presses.
 */
export class Input {
  private readonly held = new Set<string>();
  private readonly pressedQueue: string[] = [];
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  /** Normalised mouse position, −1..1 in both axes (0 = screen centre). */
  readonly mouse = { x: 0, y: 0, inside: false };
  rightDown = false;
  leftDown = false;
  enabled = true;
  private readonly target: HTMLElement;
  private readonly listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [];

  constructor(target: HTMLElement) {
    this.target = target;
    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K | string, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([t, type, fn as EventListener, opts]);
    };
    on(window, 'keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (this.isTyping(ke)) return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ke.code)) ke.preventDefault();
      if (!ke.repeat) this.pressedQueue.push(ke.code);
      this.held.add(ke.code);
    });
    on(window, 'keyup', (e) => this.held.delete((e as KeyboardEvent).code));
    on(window, 'blur', () => {
      this.held.clear();
      this.leftDown = this.rightDown = false;
    });
    on(window, 'mousemove', (e) => {
      const me = e as MouseEvent;
      if (document.pointerLockElement === this.target || this.rightDown) {
        this.mouseDX += me.movementX;
        this.mouseDY += me.movementY;
      }
      this.mouse.x = (me.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = -((me.clientY / window.innerHeight) * 2 - 1);
      this.mouse.inside = true;
    });
    on(document, 'mouseleave', () => (this.mouse.inside = false));
    on(target, 'mousedown', (e) => {
      const me = e as MouseEvent;
      if (me.button === 2) this.rightDown = true;
      if (me.button === 0) this.leftDown = true;
    });
    on(window, 'mouseup', (e) => {
      const me = e as MouseEvent;
      if (me.button === 2) this.rightDown = false;
      if (me.button === 0) this.leftDown = false;
    });
    on(target, 'contextmenu', (e) => e.preventDefault());
    on(target, 'wheel', (e) => {
      this.wheel += Math.sign((e as WheelEvent).deltaY);
      e.preventDefault();
    }, { passive: false });
  }

  private isTyping(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') && (t as HTMLInputElement).type !== 'range';
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.target;
  }

  requestPointerLock(): void {
    if (this.pointerLocked) return;
    try {
      const r = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => undefined);
    } catch {
      /* pointer lock unavailable (e.g. iframe sandbox) — mouse-position steering still works */
    }
  }

  exitPointerLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  isDown(code: string): boolean {
    return this.enabled && this.held.has(code);
  }

  /** Axis helper: +1 if `pos` held, −1 if `neg` held. */
  axis(pos: string, neg: string): number {
    return (this.isDown(pos) ? 1 : 0) - (this.isDown(neg) ? 1 : 0);
  }

  /** Consume one-shot key presses since the last frame. */
  consumePresses(): string[] {
    const out = this.pressedQueue.splice(0);
    return out;
  }

  consumeMouseDelta(): { dx: number; dy: number } {
    const d = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = this.mouseDY = 0;
    return d;
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  dispose(): void {
    for (const [t, type, fn, opts] of this.listeners) t.removeEventListener(type, fn, opts);
    this.listeners.length = 0;
  }
}
