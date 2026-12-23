import { describe, expect, it } from 'vitest';
import { NOTCH_ZOOM, wheelZoom } from './wheelZoom';

describe('wheelZoom', () => {
  it('one wheel notch is one small step, whatever the browser reports for it', () => {
    for (const dy of [48, 80, 100, 120]) {
      expect(wheelZoom(-dy)).toEqual({ factor: NOTCH_ZOOM, notch: true });
      expect(wheelZoom(dy).factor).toBeCloseTo(1 / NOTCH_ZOOM);
    }
  });
  it('several notches in one event add up, with a limit', () => {
    expect(wheelZoom(-200).factor).toBeCloseTo(NOTCH_ZOOM ** 2);
    expect(wheelZoom(-5000).factor).toBeCloseTo(NOTCH_ZOOM ** 3);
  });
  it('a trackpad pinch stays proportional', () => {
    expect(wheelZoom(-5)).toEqual({ factor: Math.exp(0.05), notch: false });
    expect(wheelZoom(0).factor).toBe(1);
  });
});
