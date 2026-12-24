import { describe, expect, it } from 'vitest';
import { RAIL_BUTTON, RAIL_ICON, RAIL_MIN, railIcon, railSize } from './rail';

describe('rail', () => {
  it('shrinks the buttons to fit, within limits', () => {
    expect(railSize(1000, 14)).toBe(RAIL_BUTTON);
    expect(railSize(14 * 30 + 5, 14)).toBe(30);
    expect(railSize(100, 14)).toBe(RAIL_MIN);
    expect(railSize(500, 0)).toBe(RAIL_BUTTON);
    expect(railSize(Number.NaN, 14)).toBe(RAIL_BUTTON);
  });

  it('shrinks the icons less than the buttons', () => {
    expect(railIcon(RAIL_BUTTON)).toBe(RAIL_ICON);
    expect(railIcon(30)).toBe(16);
    expect(railIcon(RAIL_MIN)).toBe(15);
    for (let s = RAIL_MIN; s < RAIL_BUTTON; s++) expect(railIcon(s)).toBeLessThanOrEqual(railIcon(s + 1));
  });
});
