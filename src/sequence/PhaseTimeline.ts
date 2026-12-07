/**
 * Pure (render-free) state machine for the six-act warp journey.
 * Kept free of Three.js so it can be unit tested in Node.
 */
export enum Phase {
  Cruise = 'CRUISE',
  Discovery = 'DISCOVERY',
  Charge = 'CHARGE',
  Opening = 'OPENING',
  Tunnel = 'TUNNEL',
  Arrival = 'ARRIVAL',
}

export const PHASE_ORDER: readonly Phase[] = [
  Phase.Cruise,
  Phase.Discovery,
  Phase.Charge,
  Phase.Opening,
  Phase.Tunnel,
  Phase.Arrival,
];

export interface PhaseLabel {
  letter: string;
  title: string;
  subtitle: string;
  /** Chinese title and subtitle. */
  zh: string;
  zhSub: string;
}

export const PHASE_LABELS: Record<Phase, PhaseLabel> = {
  [Phase.Cruise]: { letter: 'A', title: 'DEEP SPACE CRUISE', subtitle: 'Sublight cruise · sensors nominal', zh: '深空巡航', zhSub: '亚光速巡航 · 传感器正常' },
  [Phase.Discovery]: { letter: 'B', title: 'ANOMALY DISCOVERY', subtitle: 'Gravitational lensing detected ahead', zh: '发现异常', zhSub: '前方侦测到引力透镜' },
  [Phase.Charge]: { letter: 'C', title: 'WARP PREPARATION', subtitle: 'Charging Alcubierre coils', zh: '曲速准备', zhSub: '曲速线圈充能中' },
  [Phase.Opening]: { letter: 'D', title: 'THROAT OPENING', subtitle: 'Exotic matter injection · spacetime rupture', zh: '喉口开启', zhSub: '注入奇异物质 · 撕裂时空' },
  [Phase.Tunnel]: { letter: 'E', title: 'LIGHT-SPEED TRANSIT', subtitle: 'Superluminal · space compressed ahead', zh: '光速穿越', zhSub: '超光速航行 · 前方空间压缩' },
  [Phase.Arrival]: { letter: 'F', title: 'ARRIVAL', subtitle: 'New universe · recalibrating star charts', zh: '抵达', zhSub: '新的宇宙 · 星图校准中' },
};

export interface PhaseConfig {
  /** Seconds at warp-speed multiplier 1. `Infinity` = only ends via `complete()`. */
  duration: number;
  /** Phase may not end via `complete()` before this many seconds (scaled). */
  minDuration?: number;
}

export const DEFAULT_PHASE_CONFIG: Record<Phase, PhaseConfig> = {
  [Phase.Cruise]: { duration: 6 },
  [Phase.Discovery]: { duration: Infinity, minDuration: 4 },
  [Phase.Charge]: { duration: 6.5 },
  [Phase.Opening]: { duration: 4.5 },
  [Phase.Tunnel]: { duration: 9 },
  [Phase.Arrival]: { duration: 11 },
};

export interface TimelineEvent {
  type: 'enter' | 'exit' | 'finished';
  phase: Phase;
}

/**
 * Advances through phases. Time is scaled by `speed` (director "warp speed").
 * A phase ends when its scaled elapsed time reaches its duration, or when
 * `complete()` is called after its minimum duration.
 */
export class PhaseTimeline {
  private index = -1;
  private elapsed = 0;
  private completeRequested = false;
  speed = 1;
  readonly config: Record<Phase, PhaseConfig>;

  constructor(config: Partial<Record<Phase, PhaseConfig>> = {}) {
    this.config = { ...DEFAULT_PHASE_CONFIG, ...config };
  }

  get active(): boolean {
    return this.index >= 0 && this.index < PHASE_ORDER.length;
  }

  get phase(): Phase | null {
    return this.active ? PHASE_ORDER[this.index] : null;
  }

  /** Elapsed seconds in the current phase (scaled by speed). */
  get time(): number {
    return this.elapsed;
  }

  get duration(): number {
    const p = this.phase;
    return p ? this.config[p].duration : 0;
  }

  /** 0..1 progress through the current phase (0 for open-ended phases). */
  get progress(): number {
    const d = this.duration;
    return Number.isFinite(d) && d > 0 ? Math.min(1, this.elapsed / d) : 0;
  }

  /** Overall journey progress 0..1 (open-ended phases count as their min duration). */
  get journeyProgress(): number {
    if (!this.active) return this.index >= PHASE_ORDER.length ? 1 : 0;
    let total = 0;
    let done = 0;
    PHASE_ORDER.forEach((p, i) => {
      const c = this.config[p];
      const d = Number.isFinite(c.duration) ? c.duration : (c.minDuration ?? 1) * 2;
      total += d;
      if (i < this.index) done += d;
      else if (i === this.index) done += Math.min(d, this.elapsed);
    });
    return total > 0 ? done / total : 0;
  }

  /** Start at a given phase (default: Cruise). Returns the enter event. */
  start(from: Phase = Phase.Cruise): TimelineEvent[] {
    this.index = PHASE_ORDER.indexOf(from);
    this.elapsed = 0;
    this.completeRequested = false;
    return [{ type: 'enter', phase: from }];
  }

  stop(): void {
    this.index = -1;
    this.elapsed = 0;
    this.completeRequested = false;
  }

  /** Request the current phase to end as soon as its minimum duration has elapsed. */
  complete(): void {
    this.completeRequested = true;
  }

  update(dt: number): TimelineEvent[] {
    const events: TimelineEvent[] = [];
    if (!this.active) return events;
    this.elapsed += dt * this.speed;
    // Loop so that very large dt values can skip several short phases deterministically.
    for (let guard = 0; guard < PHASE_ORDER.length + 1 && this.active; guard++) {
      const p = PHASE_ORDER[this.index];
      const c = this.config[p];
      const min = c.minDuration ?? 0;
      const timeUp = this.elapsed >= c.duration;
      const completed = this.completeRequested && this.elapsed >= min;
      if (!timeUp && !completed) break;
      const carry = timeUp && Number.isFinite(c.duration) ? this.elapsed - c.duration : 0;
      events.push({ type: 'exit', phase: p });
      this.index++;
      this.elapsed = carry;
      this.completeRequested = false;
      if (this.active) {
        events.push({ type: 'enter', phase: PHASE_ORDER[this.index] });
      } else {
        events.push({ type: 'finished', phase: p });
      }
    }
    return events;
  }
}
