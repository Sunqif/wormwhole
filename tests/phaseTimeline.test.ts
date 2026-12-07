import { describe, expect, it } from 'vitest';
import { Phase, PHASE_ORDER, PhaseTimeline } from '../src/sequence/PhaseTimeline';

const types = (ev: { type: string; phase: Phase }[]) => ev.map((e) => `${e.type}:${e.phase}`);

describe('PhaseTimeline', () => {
  it('is inactive until started', () => {
    const tl = new PhaseTimeline();
    expect(tl.active).toBe(false);
    expect(tl.phase).toBeNull();
    expect(tl.update(10)).toEqual([]);
  });

  it('starts in cruise and advances on duration', () => {
    const tl = new PhaseTimeline();
    expect(types(tl.start())).toEqual(['enter:CRUISE']);
    expect(tl.update(5.9)).toEqual([]);
    expect(types(tl.update(0.2))).toEqual(['exit:CRUISE', 'enter:DISCOVERY']);
    expect(tl.phase).toBe(Phase.Discovery);
    // leftover time carries into the next phase
    expect(tl.time).toBeCloseTo(0.1, 5);
  });

  it('holds open-ended discovery until complete() after the minimum duration', () => {
    const tl = new PhaseTimeline();
    tl.start(Phase.Discovery);
    expect(tl.update(1000)).toEqual([]);
    expect(tl.phase).toBe(Phase.Discovery);

    const early = new PhaseTimeline();
    early.start(Phase.Discovery);
    early.complete();
    expect(early.update(1)).toEqual([]); // below minDuration (4 s)
    expect(types(early.update(3.5))).toEqual(['exit:DISCOVERY', 'enter:CHARGE']);
    expect(early.time).toBe(0); // open-ended phases do not carry time
  });

  it('scales time with the warp-speed multiplier', () => {
    const tl = new PhaseTimeline();
    tl.start(Phase.Charge);
    tl.speed = 2;
    expect(types(tl.update(3.3))).toEqual(['exit:CHARGE', 'enter:OPENING']);
  });

  it('runs the full journey in order and finishes', () => {
    const tl = new PhaseTimeline();
    const seen: string[] = types(tl.start());
    for (let i = 0; i < 2000 && tl.active; i++) {
      if (tl.phase === Phase.Discovery && tl.time > 5) tl.complete();
      seen.push(...types(tl.update(0.05)));
    }
    expect(tl.active).toBe(false);
    expect(tl.journeyProgress).toBe(1);
    const entered = seen.filter((s) => s.startsWith('enter:')).map((s) => s.slice(6));
    expect(entered).toEqual([...PHASE_ORDER]);
    expect(seen[seen.length - 1]).toBe('finished:ARRIVAL');
  });

  it('skips several short phases deterministically on a large step', () => {
    const tl = new PhaseTimeline();
    tl.start(Phase.Charge);
    // Charge 6.5 + Opening 4.5 = 11 → lands 1 s into the tunnel
    const ev = types(tl.update(12));
    expect(ev).toEqual(['exit:CHARGE', 'enter:OPENING', 'exit:OPENING', 'enter:TUNNEL']);
    expect(tl.phase).toBe(Phase.Tunnel);
    expect(tl.time).toBeCloseTo(1, 5);
  });

  it('reports bounded progress values', () => {
    const tl = new PhaseTimeline();
    tl.start(Phase.Tunnel);
    tl.update(4.5);
    expect(tl.progress).toBeCloseTo(0.5, 5);
    expect(tl.journeyProgress).toBeGreaterThan(0);
    expect(tl.journeyProgress).toBeLessThan(1);
    tl.stop();
    expect(tl.active).toBe(false);
    expect(tl.progress).toBe(0);
  });
});
