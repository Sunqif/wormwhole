import * as THREE from 'three';
import { el, setHtml } from './dom';
import { bi } from './fonts';
import type { MapBody } from '../world/Universe';

export interface NavState {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  bodies: MapBody[];
  universe: string;
  universeZh: string;
  sector: string;
  speed: number;
  /** Radar range in world units. */
  radarRange: number;
}

const ZH_FONT = '"Smiley Sans", "Rajdhani", sans-serif';
const MONO = '"Share Tech Mono", "Smiley Sans", monospace';

function fmtDist(d: number): string {
  if (d >= 10000) return `${(d / 1000).toFixed(1)}k`;
  if (d >= 1000) return `${(d / 1000).toFixed(2)}k`;
  return `${Math.round(d)}`;
}

/**
 * Navigation: a heading-up radar in the HUD and a full-screen top-down system map (M) with
 * every star, planet, the black hole, comets, the asteroid field and the wormhole, the
 * ship's track, distances and relative altitude. Wheel zooms, drag pans, double-click recentres.
 */
export class NavMap {
  readonly radar: HTMLCanvasElement;
  readonly overlay: HTMLElement;
  private readonly mapCanvas: HTMLCanvasElement;
  private readonly title: HTMLElement;
  private readonly info: HTMLElement;
  private readonly rctx: CanvasRenderingContext2D;
  private readonly mctx: CanvasRenderingContext2D;
  private readonly trail: THREE.Vector3[] = [];
  private trailTimer = 0;
  private open = false;
  private zoom = 1;
  private readonly pan = new THREE.Vector2();
  private follow = true;
  private drag: { x: number; y: number } | null = null;
  private time = 0;
  /** The universe the trail belongs to (cleared when it changes). */
  private trailUniverse = '';

  constructor(parent: HTMLElement) {
    this.radar = el('canvas', { class: 'radar' });
    this.mapCanvas = el('canvas', { class: 'navmap-canvas' });
    this.title = el('div', { class: 'navmap-title' });
    this.info = el('div', { class: 'navmap-info' });
    const legend = el('div', {
      class: 'navmap-legend',
      html: [
        ['#ffd9a0', '恒星', 'STAR'],
        ['#9fb6d0', '行星', 'PLANET'],
        ['#ff9a4a', '黑洞', 'BLACK HOLE'],
        ['#9cc8ff', '彗星', 'COMET'],
        ['#7fe8ff', '虫洞', 'WORMHOLE'],
        ['#8a8f99', '小行星带', 'ASTEROIDS'],
      ]
        .map(([c, zh, en]) => `<span><i style="background:${c}"></i>${bi(zh, en)}</span>`)
        .join(''),
    });
    const help = el('div', { class: 'navmap-help', html: `<kbd>M</kbd>${bi('关闭', 'CLOSE')} <kbd>WHEEL</kbd>${bi('缩放', 'ZOOM')} <kbd>DRAG</kbd>${bi('平移', 'PAN')} <kbd>DBL</kbd>${bi('回到飞船', 'RECENTRE')}` });
    this.overlay = el('div', { class: 'navmap' }, [this.mapCanvas, el('div', { class: 'navmap-head' }, [this.title, this.info]), legend, help]);
    parent.append(this.radar, this.overlay);
    this.rctx = this.radar.getContext('2d')!;
    this.mctx = this.mapCanvas.getContext('2d')!;

    this.overlay.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = THREE.MathUtils.clamp(this.zoom * (e.deltaY > 0 ? 0.85 : 1.18), 0.25, 40);
    }, { passive: false });
    this.overlay.addEventListener('mousedown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', () => (this.drag = null));
    window.addEventListener('mousemove', (e) => {
      if (!this.drag || !this.open) return;
      this.pan.x += e.clientX - this.drag.x;
      this.pan.y += e.clientY - this.drag.y;
      this.drag = { x: e.clientX, y: e.clientY };
      this.follow = false;
    });
    this.overlay.addEventListener('dblclick', () => {
      this.pan.set(0, 0);
      this.follow = true;
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  toggle(force?: boolean): boolean {
    this.open = force ?? !this.open;
    this.overlay.classList.toggle('show', this.open);
    if (this.open) {
      this.pan.set(0, 0);
      this.follow = true;
    }
    return this.open;
  }

  setRadarVisible(v: boolean): void {
    this.radar.classList.toggle('hidden', !v);
  }

  /** Forget the track (teleports, universe changes). */
  clearTrail(): void {
    this.trail.length = 0;
  }

  update(dt: number, s: NavState): void {
    this.time += dt;
    if (this.trailUniverse !== s.universe) {
      this.trailUniverse = s.universe;
      this.trail.length = 0;
    }
    this.trailTimer -= dt;
    const last = this.trail[this.trail.length - 1];
    if (this.trailTimer <= 0 && (!last || last.distanceToSquared(s.position) > 400)) {
      this.trail.push(s.position.clone());
      if (this.trail.length > 600) this.trail.shift();
      this.trailTimer = 0.25;
    }
    this.drawRadar(s);
    if (this.open) this.drawMap(s);
  }

  private fitCanvas(c: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number } {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  // ------------------------------------------------------------------ radar
  private drawRadar(s: NavState): void {
    const ctx = this.rctx;
    const { w, h } = this.fitCanvas(this.radar, ctx);
    if (w === 0) return;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 14;
    const range = s.radarRange;
    const heading = Math.atan2(s.forward.x, -s.forward.z);
    const cos = Math.cos(-heading);
    const sin = Math.sin(-heading);
    const toRadar = (p: THREE.Vector3) => {
      const dx = p.x - s.position.x;
      const dz = p.z - s.position.z;
      // heading-up: rotate so the ship's forward points to the top
      const x = dx * cos - dz * sin;
      const z = dx * sin + dz * cos;
      return { x: (x / range) * R, y: (z / range) * R };
    };

    // disc
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(10, 30, 45, 0.55)');
    g.addColorStop(1, 'rgba(4, 12, 22, 0.35)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(143, 216, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(143, 216, 255, 0.12)';
    for (const f of [0.33, 0.66]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();
    // sweep
    const sweep = (this.time * 1.4) % (Math.PI * 2);
    const sg = ctx.createConicGradient ? ctx.createConicGradient(sweep - Math.PI / 2, cx, cy) : null;
    if (sg) {
      sg.addColorStop(0, 'rgba(143, 216, 255, 0.0)');
      sg.addColorStop(0.9, 'rgba(143, 216, 255, 0.0)');
      sg.addColorStop(1, 'rgba(143, 216, 255, 0.16)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    // trail
    if (this.trail.length > 1) {
      ctx.strokeStyle = 'rgba(143, 216, 255, 0.35)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      this.trail.forEach((p, i) => {
        const q = toRadar(p);
        if (i === 0) ctx.moveTo(cx + q.x, cy + q.y);
        else ctx.lineTo(cx + q.x, cy + q.y);
      });
      const q = toRadar(s.position);
      ctx.lineTo(cx + q.x, cy + q.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // bodies (important ones clamp to the rim as bearings)
    ctx.font = `10px ${ZH_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const b of s.bodies) {
      if (b.kind === 'asteroids') continue;
      const q = toRadar(b.position);
      const d = Math.hypot(q.x, q.y);
      const inside = d < R;
      const bx = inside ? cx + q.x : cx + (q.x / d) * (R - 2);
      const by = inside ? cy + q.y : cy + (q.y / d) * (R - 2);
      const r = Math.max(2, Math.min(R * 0.4, (b.radius / range) * R));
      ctx.globalAlpha = inside ? 1 : 0.75;
      ctx.fillStyle = b.color;
      if (b.kind === 'wormhole') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(3.5, r), 0, Math.PI * 2);
        ctx.stroke();
      } else if (b.kind === 'blackhole') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(3.5, r), 0, Math.PI * 2);
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(bx, by, inside ? r : 2, 0, Math.PI * 2);
        ctx.fill();
      }
      if (inside && (b.kind !== 'sun' || d > 12)) {
        ctx.fillStyle = 'rgba(220, 240, 255, 0.75)';
        ctx.fillText(b.nameZh, bx + Math.max(4, r) + 3, by);
      }
    }
    ctx.globalAlpha = 1;

    // ship
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 7);
    ctx.lineTo(cx + 5, cy + 5);
    ctx.lineTo(cx, cy + 2.5);
    ctx.lineTo(cx - 5, cy + 5);
    ctx.closePath();
    ctx.fill();
    // range label
    ctx.font = `10px ${MONO}`;
    ctx.fillStyle = 'rgba(143, 216, 255, 0.8)';
    ctx.textAlign = 'center';
    ctx.fillText(`${fmtDist(range)} KM`, cx, cy + R + 9);
    ctx.fillText('N', cx - Math.sin(heading) * (R + 7), cy - Math.cos(heading) * (R + 7) + 3);
  }

  // -------------------------------------------------------------------- map
  private drawMap(s: NavState): void {
    const ctx = this.mctx;
    const { w, h } = this.fitCanvas(this.mapCanvas, ctx);
    ctx.clearRect(0, 0, w, h);
    setHtml(this.title, `<div class="k">${bi('星图', 'SYSTEM MAP')}</div><div class="u">${bi(s.universeZh, s.universe)}</div><div class="s">${s.sector}</div>`);
    setHtml(
      this.info,
      `<span>${bi('坐标', 'POS')} <b>${Math.round(s.position.x)}, ${Math.round(s.position.y)}, ${Math.round(s.position.z)}</b></span><span>${bi('航速', 'SPEED')} <b>${Math.round(s.speed)}</b> KM/S</span>`,
    );

    // extent of the system
    let minX = s.position.x;
    let maxX = s.position.x;
    let minZ = s.position.z;
    let maxZ = s.position.z;
    for (const b of s.bodies) {
      if (b.kind === 'sun') continue;
      minX = Math.min(minX, b.position.x - b.radius);
      maxX = Math.max(maxX, b.position.x + b.radius);
      minZ = Math.min(minZ, b.position.z - b.radius);
      maxZ = Math.max(maxZ, b.position.z + b.radius);
    }
    const span = Math.max(maxX - minX, maxZ - minZ) * 1.15 + 2000;
    const scale = (Math.min(w, h) / span) * this.zoom;
    const centre = this.follow && this.zoom > 1.01 ? new THREE.Vector2(s.position.x, s.position.z) : new THREE.Vector2((minX + maxX) / 2, (minZ + maxZ) / 2);
    const ox = w / 2 + this.pan.x;
    const oy = h / 2 + this.pan.y;
    const P = (x: number, z: number) => ({ x: ox + (x - centre.x) * scale, y: oy + (z - centre.y) * scale });

    // grid with a 1-2-5 step
    const target = 90 / scale;
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    const step = [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= target) ?? pow * 10;
    const x0 = centre.x - (ox / scale);
    const x1 = centre.x + ((w - ox) / scale);
    const z0 = centre.y - (oy / scale);
    const z1 = centre.y + ((h - oy) / scale);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(143, 216, 255, 0.07)';
    ctx.beginPath();
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
      const p = P(x, 0);
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, h);
    }
    for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) {
      const p = P(0, z);
      ctx.moveTo(0, p.y);
      ctx.lineTo(w, p.y);
    }
    ctx.stroke();

    // scale bar
    ctx.strokeStyle = 'rgba(143, 216, 255, 0.8)';
    ctx.fillStyle = 'rgba(143, 216, 255, 0.85)';
    ctx.font = `11px ${MONO}`;
    ctx.textAlign = 'left';
    const sbx = 40;
    const sby = h - 46;
    ctx.beginPath();
    ctx.moveTo(sbx, sby - 4);
    ctx.lineTo(sbx, sby);
    ctx.lineTo(sbx + step * scale, sby);
    ctx.lineTo(sbx + step * scale, sby - 4);
    ctx.stroke();
    ctx.fillText(`${fmtDist(step)} KM`, sbx, sby - 10);

    // asteroid field
    for (const b of s.bodies) {
      if (b.kind !== 'asteroids' || !b.extra) continue;
      const a = P(b.position.x - b.extra.x, b.position.z - b.extra.z);
      const c = P(b.position.x + b.extra.x, b.position.z + b.extra.z);
      ctx.fillStyle = 'rgba(138, 143, 153, 0.08)';
      ctx.fillRect(a.x, a.y, c.x - a.x, c.y - a.y);
      ctx.setLineDash([3, 5]);
      ctx.strokeStyle = 'rgba(138, 143, 153, 0.5)';
      ctx.strokeRect(a.x, a.y, c.x - a.x, c.y - a.y);
      ctx.setLineDash([]);
      for (let i = 0; i < 60; i++) {
        const fx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
        const fz = (Math.sin(i * 78.233) * 12543.123) % 1;
        ctx.fillStyle = 'rgba(160, 165, 175, 0.4)';
        ctx.fillRect(a.x + Math.abs(fx) * (c.x - a.x), a.y + Math.abs(fz) * (c.y - a.y), 1.5, 1.5);
      }
    }

    // trail
    if (this.trail.length > 1) {
      ctx.strokeStyle = 'rgba(143, 216, 255, 0.55)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      this.trail.forEach((p, i) => {
        const q = P(p.x, p.z);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      const q = P(s.position.x, s.position.z);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // bodies
    for (const b of s.bodies) {
      if (b.kind === 'asteroids') continue;
      const p = P(b.position.x, b.position.z);
      const r = Math.max(b.kind === 'sun' ? 7 : 4, b.radius * scale);
      const offscreen = p.x < -20 || p.y < -20 || p.x > w + 20 || p.y > h + 20;
      if (offscreen) {
        // bearing marker on the frame edge
        const dx = p.x - w / 2;
        const dy = p.y - h / 2;
        const m = Math.min((w / 2 - 24) / Math.abs(dx || 1e-6), (h / 2 - 24) / Math.abs(dy || 1e-6));
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(w / 2 + dx * m, h / 2 + dy * m, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `11px ${ZH_FONT}`;
        ctx.fillText(b.nameZh, w / 2 + dx * m + 6, h / 2 + dy * m + 4);
        continue;
      }
      if (b.kind === 'sun') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);
        g.addColorStop(0, 'rgba(255, 240, 210, 1)');
        g.addColorStop(0.25, 'rgba(255, 210, 150, 0.5)');
        g.addColorStop(1, 'rgba(255, 190, 120, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.kind === 'planet') {
        const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
        g.addColorStop(0, b.color);
        g.addColorStop(1, 'rgba(10, 14, 22, 1)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(200, 225, 255, 0.35)';
        ctx.stroke();
      } else if (b.kind === 'blackhole') {
        const g = ctx.createRadialGradient(p.x, p.y, r * 0.2, p.x, p.y, r * 1.3);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(0.3, 'rgba(0,0,0,1)');
        g.addColorStop(0.45, 'rgba(255, 190, 120, 0.9)');
        g.addColorStop(0.7, 'rgba(255, 120, 50, 0.35)');
        g.addColorStop(1, 'rgba(255, 100, 40, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 1.3, 0, Math.PI * 2);
        ctx.fill();
        // danger zone
        ctx.strokeStyle = 'rgba(255, 90, 106, 0.5)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(r * 1.9, 10), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (b.kind === 'comet' && b.extra) {
        const t = P(b.position.x + b.extra.x, b.position.z + b.extra.z);
        const g = ctx.createLinearGradient(p.x, p.y, t.x, t.y);
        g.addColorStop(0, 'rgba(170, 210, 255, 0.85)');
        g.addColorStop(1, 'rgba(170, 210, 255, 0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.fillStyle = '#e8f4ff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.kind === 'wormhole') {
        const pulse = 1 + 0.15 * Math.sin(this.time * 3);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(6, r) * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(127, 232, 255, 0.3)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(6, r) * 2 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      // label: name, distance and relative altitude
      const dist = b.position.distanceTo(s.position);
      const dy = b.position.y - s.position.y;
      ctx.textAlign = 'left';
      ctx.font = `13px ${ZH_FONT}`;
      ctx.fillStyle = '#e6f3ff';
      const lx = p.x + Math.max(r, 6) + 8;
      ctx.fillText(b.nameZh, lx, p.y - 2);
      ctx.font = `10px ${MONO}`;
      ctx.fillStyle = 'rgba(160, 200, 230, 0.75)';
      ctx.fillText(`${b.name}  ${fmtDist(dist)} KM  ${dy >= 0 ? '▲' : '▼'}${fmtDist(Math.abs(dy))}`, lx, p.y + 12);
    }

    // ship
    const sp = P(s.position.x, s.position.z);
    const ang = Math.atan2(s.forward.x, -s.forward.z);
    ctx.save();
    ctx.translate(sp.x, sp.y);
    ctx.rotate(ang);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(143, 216, 255, 0.9)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.font = `12px ${ZH_FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText('你的位置 · YOU', sp.x + 12, sp.y - 10);
    // heading line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(sp.x, sp.y);
    ctx.lineTo(sp.x + Math.sin(ang) * 2000, sp.y - Math.cos(ang) * 2000);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
