/**
 * A crosshair that stands in for the mouse cursor while the pointer is locked for flying: the
 * browser hides the real cursor then, so this one follows the mouse movement, stays within a
 * ring around the centre and drifts back to it when the mouse rests.
 */
export class VirtualCursor {
  private readonly el: HTMLDivElement;
  private x = 0;
  private y = 0;
  private visible = false;
  private readonly onMove: (e: MouseEvent) => void;

  constructor(parent: HTMLElement, private readonly target: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'mouse-cross';
    parent.appendChild(this.el);
    this.onMove = (e) => {
      if (document.pointerLockElement !== this.target) return;
      this.x += e.movementX;
      this.y += e.movementY;
    };
    window.addEventListener('mousemove', this.onMove);
  }

  /** Offset of the cross from the screen centre, in CSS pixels. */
  get offset(): { x: number; y: number } {
    return { x: this.x, y: this.y };
  }

  update(dt: number, show: boolean): void {
    const locked = document.pointerLockElement === this.target;
    const on = show && locked;
    if (on !== this.visible) {
      this.visible = on;
      this.el.classList.toggle('show', on);
      if (!on) this.x = this.y = 0;
    }
    if (!on) return;
    const lim = Math.min(window.innerWidth, window.innerHeight) * 0.32;
    const r = Math.hypot(this.x, this.y);
    if (r > lim) {
      this.x *= lim / r;
      this.y *= lim / r;
    }
    const k = Math.exp(-dt * 2.2);
    this.x *= k;
    this.y *= k;
    this.el.style.transform = `translate(${this.x.toFixed(1)}px, ${this.y.toFixed(1)}px)`;
  }

  dispose(): void {
    window.removeEventListener('mousemove', this.onMove);
    this.el.remove();
  }
}
