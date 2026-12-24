import { describe, expect, it } from 'vitest';
import { babyAgeOn } from './babyAge.js';

describe('babyAgeOn', () => {
  it.each([
    ['2026-06-01', { weeks: 0, days: 0 }],
    ['2026-06-07', { weeks: 0, days: 6 }],
    ['2026-06-08', { weeks: 1, days: 0 }],
    ['2026-07-09', { weeks: 5, days: 3 }],
  ])('counts whole weeks and left-over days on %s', (today, expected) => {
    expect(babyAgeOn('2026-06-01', today)).toEqual(expected);
  });

  it('has no age before the birth date', () => {
    expect(babyAgeOn('2026-06-01', '2026-05-31')).toBeNull();
  });
});
