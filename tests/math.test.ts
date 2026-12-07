import { describe, expect, it } from 'vitest';
import { clamp, damp, easeInOutCubic, lerp, rng, smoothstep } from '../src/utils/math';

describe('math helpers', () => {
  it('clamp / lerp / smoothstep', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 6);
  });

  it('easing is monotonic with fixed end points', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    let prev = -1;
    for (let t = 0; t <= 1; t += 0.05) {
      const v = easeInOutCubic(t);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('damp is frame-rate independent', () => {
    // two half-steps must equal one full step
    const full = damp(4, 1 / 30);
    const half = damp(4, 1 / 60);
    expect(1 - (1 - half) * (1 - half)).toBeCloseTo(full, 10);
  });

  it('rng is deterministic per seed and in [0, 1)', () => {
    const a = rng(42);
    const b = rng(42);
    const c = rng(43);
    const sa = Array.from({ length: 100 }, () => a());
    const sb = Array.from({ length: 100 }, () => b());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(Array.from({ length: 100 }, () => c()));
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
