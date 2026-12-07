import { describe, expect, it } from 'vitest';
import { TIERS } from '../src/ship/FlightController';

describe('drive tiers', () => {
  it('has four tiers that get strictly faster', () => {
    expect(TIERS).toHaveLength(4);
    for (let i = 1; i < TIERS.length; i++) {
      expect(TIERS[i].cruise).toBeGreaterThan(TIERS[i - 1].cruise);
      expect(TIERS[i].max).toBeGreaterThan(TIERS[i - 1].max);
    }
  });

  it('only the high tiers drain energy, and steering stiffens with speed', () => {
    expect(TIERS[0].energy).toBeGreaterThan(0);
    expect(TIERS[1].energy).toBeGreaterThan(0);
    expect(TIERS[2].energy).toBeLessThan(0);
    expect(TIERS[3].energy).toBeLessThan(TIERS[2].energy);
    for (let i = 1; i < TIERS.length; i++) expect(TIERS[i].turn).toBeLessThanOrEqual(TIERS[i - 1].turn);
  });
});
