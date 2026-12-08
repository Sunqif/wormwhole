/**
 * Fighter-style flight instruments drawn on a 2D canvas overlay with hairline
 * strokes at device resolution: heading tape, pitch ladder with roll, speed
 * and thrust arcs, flight-path marker and G readout.
 */
export interface InstrumentState {
  heading: number; // degrees 0..360
  pitch: number; // degrees
  roll: number; // radians
  speed: number;
  power: number; // 0..1.5
  g: number;
  warp: number; // 0..1
  alpha: number; // overall opacity
  locked: boolean; // autopilot engaged
  marker: boolean; // show the flight-path marker (hidden while the ship flies itself)
}

const MAIN = 'rgba(215, 235, 250, ';
const ACC = 'rgba(130, 215, 255, ';

export class FlightInstruments {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'instruments';
    parent.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  draw(s: InstrumentState): void {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    if (s.alpha <= 0.01) return;
    c.globalAlpha = s.alpha;
    c.lineWidth = 1;
    c.font = '11px "Share Tech Mono", "Smiley Sans", Consolas, monospace';
    c.textBaseline = 'middle';
    const cx = this.w / 2;
    const cy = this.h / 2;
    this.headingTape(c, cx, 62, s.heading);
    this.pitchLadder(c, cx, cy, s.pitch, s.roll);
    this.arcs(c, cx, cy, s);
    if (s.marker) this.fpm(c, cx, cy, s.locked);
    c.globalAlpha = 1;
  }

  private headingTape(c: CanvasRenderingContext2D, cx: number, y: number, heading: number): void {
    const width = Math.min(560, this.w * 0.42);
    const pxPerDeg = width / 70;
    c.save();
    c.beginPath();
    c.rect(cx - width / 2, y - 24, width, 48);
    c.clip();
    c.textAlign = 'center';
    const start = Math.floor((heading - 40) / 5) * 5;
    for (let d = start; d <= heading + 40; d += 5) {
      const x = cx + (d - heading) * pxPerDeg;
      const edge = 1 - Math.min(1, Math.abs(x - cx) / (width / 2)) ** 3;
      const deg = ((d % 360) + 360) % 360;
      const major = deg % 15 === 0;
      c.strokeStyle = MAIN + (0.55 * edge).toFixed(3) + ')';
      c.beginPath();
      c.moveTo(x, y + 8);
      c.lineTo(x, y + (major ? 0 : 4));
      c.stroke();
      if (major) {
        const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg).padStart(3, '0');
        c.fillStyle = MAIN + (0.75 * edge).toFixed(3) + ')';
        c.fillText(label, x, y - 10);
      }
    }
    c.restore();
    // baseline and caret
    c.strokeStyle = MAIN + '0.25)';
    c.beginPath();
    c.moveTo(cx - width / 2, y + 8.5);
    c.lineTo(cx + width / 2, y + 8.5);
    c.stroke();
    c.fillStyle = ACC + '0.95)';
    c.beginPath();
    c.moveTo(cx, y + 12);
    c.lineTo(cx - 5, y + 19);
    c.lineTo(cx + 5, y + 19);
    c.closePath();
    c.fill();
    c.textAlign = 'center';
    c.fillStyle = ACC + '0.95)';
    c.fillText(`${String(Math.round(((heading % 360) + 360) % 360)).padStart(3, '0')}°`, cx, y + 30);
  }

  private pitchLadder(c: CanvasRenderingContext2D, cx: number, cy: number, pitch: number, roll: number): void {
    const R = Math.min(190, this.h * 0.24);
    const pxPerDeg = R / 22;
    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.clip();
    c.translate(cx, cy);
    c.rotate(-roll);
    c.textAlign = 'left';
    const base = Math.round(pitch / 10) * 10;
    for (let p = base - 30; p <= base + 30; p += 10) {
      if (p < -90 || p > 90) continue;
      const y = (pitch - p) * pxPerDeg;
      const fade = 1 - Math.min(1, Math.abs(y) / R) ** 2;
      const a = (p === 0 ? 0.6 : 0.38) * fade;
      c.strokeStyle = (p === 0 ? ACC : MAIN) + a.toFixed(3) + ')';
      c.fillStyle = MAIN + (a * 1.3).toFixed(3) + ')';
      const half = p === 0 ? 150 : 70;
      const gap = 34;
      c.setLineDash(p < 0 ? [5, 4] : []);
      c.beginPath();
      c.moveTo(-half, y);
      c.lineTo(-gap, y);
      c.moveTo(gap, y);
      c.lineTo(half, y);
      if (p !== 0) {
        const tick = p > 0 ? 6 : -6;
        c.moveTo(-half, y);
        c.lineTo(-half, y + tick);
        c.moveTo(half, y);
        c.lineTo(half, y + tick);
      }
      c.stroke();
      if (p !== 0) {
        c.fillText(String(Math.abs(p)), half + 6, y);
      }
    }
    c.setLineDash([]);
    c.restore();
  }

  private arcs(c: CanvasRenderingContext2D, cx: number, cy: number, s: InstrumentState): void {
    const R = Math.min(250, this.h * 0.31);
    // roll scale on top of the ladder
    c.strokeStyle = MAIN + '0.3)';
    c.beginPath();
    c.arc(cx, cy, R * 0.82, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6);
    c.stroke();
    for (const deg of [-30, -20, -10, 0, 10, 20, 30]) {
      const a = -Math.PI / 2 + (deg * Math.PI) / 180;
      const r1 = R * 0.82;
      const r2 = r1 - (deg % 30 === 0 ? 9 : 5);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      c.stroke();
    }
    const ra = -Math.PI / 2 - s.roll;
    c.fillStyle = ACC + '0.9)';
    c.beginPath();
    const rr = R * 0.82 + 3;
    c.moveTo(cx + Math.cos(ra) * rr, cy + Math.sin(ra) * rr);
    c.lineTo(cx + Math.cos(ra - 0.03) * (rr + 9), cy + Math.sin(ra - 0.03) * (rr + 9));
    c.lineTo(cx + Math.cos(ra + 0.03) * (rr + 9), cy + Math.sin(ra + 0.03) * (rr + 9));
    c.closePath();
    c.fill();

    // speed arc (left) and thrust arc (right)
    const drawArc = (side: -1 | 1, value01: number, label: string, big: string, sub: string) => {
      const a0 = side < 0 ? Math.PI * 0.78 : Math.PI * 0.22;
      const a1 = side < 0 ? Math.PI * 1.22 : -Math.PI * 0.22;
      c.strokeStyle = MAIN + '0.22)';
      c.beginPath();
      c.arc(cx, cy, R, Math.min(a0, a1), Math.max(a0, a1));
      c.stroke();
      const n = 22;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const a = a0 + (a1 - a0) * t;
        const major = i % 5 === 0;
        c.strokeStyle = (t <= value01 ? ACC : MAIN) + (t <= value01 ? '0.85)' : '0.3)');
        const r2 = R - (major ? 12 : 6);
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        c.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        c.stroke();
      }
      // value bracket
      const av = a0 + (a1 - a0) * Math.min(1, value01);
      const bx = cx + Math.cos(av) * (R + 14);
      const by = cy + Math.sin(av) * (R + 14);
      c.fillStyle = ACC + '0.95)';
      c.beginPath();
      c.moveTo(bx, by);
      c.lineTo(bx + side * 7, by - 4);
      c.lineTo(bx + side * 7, by + 4);
      c.closePath();
      c.fill();
      // readouts
      const tx = cx + side * (R + 34);
      c.textAlign = side < 0 ? 'right' : 'left';
      c.fillStyle = MAIN + '0.5)';
      c.font = '10px "Share Tech Mono", "Smiley Sans", Consolas, monospace';
      c.fillText(label, tx, cy - 26);
      c.fillStyle = 'rgba(255,255,255,0.95)';
      c.font = '600 24px "Rajdhani", "Smiley Sans", "Segoe UI", sans-serif';
      c.fillText(big, tx, cy);
      c.font = '10px "Share Tech Mono", "Smiley Sans", Consolas, monospace';
      c.fillStyle = ACC + '0.85)';
      c.fillText(sub, tx, cy + 22);
      // box around big number
      c.strokeStyle = MAIN + '0.35)';
      const bw = 78;
      const x0 = side < 0 ? tx - bw : tx - 8;
      c.strokeRect(x0 + (side < 0 ? 8 : 0), cy - 14, bw, 28);
      c.font = '11px "Share Tech Mono", "Smiley Sans", Consolas, monospace';
    };
    const spd = s.warp > 0.5 ? s.speed / 300 : s.speed;
    drawArc(-1, Math.min(1, s.speed / 1200), '速度 SPEED', s.warp > 0.5 ? spd.toFixed(1) : String(Math.round(spd)).padStart(4, '0'), s.warp > 0.5 ? '× c · WARP' : 'KM/S');
    drawArc(1, Math.min(1, s.power / 1.5), '推力 THRUST', `${(s.power * 100).toFixed(0)}%`, `${s.g >= 0 ? '+' : ''}${s.g.toFixed(1)} G`);
  }

  private fpm(c: CanvasRenderingContext2D, cx: number, cy: number, locked: boolean): void {
    c.strokeStyle = (locked ? ACC : MAIN) + '0.9)';
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(cx, cy, 6, 0, Math.PI * 2);
    c.moveTo(cx - 20, cy);
    c.lineTo(cx - 6, cy);
    c.moveTo(cx + 6, cy);
    c.lineTo(cx + 20, cy);
    c.moveTo(cx, cy - 6);
    c.lineTo(cx, cy - 12);
    c.stroke();
    c.lineWidth = 1;
    if (locked) {
      c.textAlign = 'center';
      c.fillStyle = ACC + '0.9)';
      c.fillText('AUTOPILOT · 自动驾驶', cx, cy + 34);
    }
  }
}
