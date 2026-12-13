import { describe, expect, it } from 'vitest';
import { cmTextTo, drawingUnit, metersTo, sizeUnit, textToCm } from './units';

describe('display units', () => {
  it('auto keeps metres on the drawing and centimetres for sizes', () => {
    expect(drawingUnit('auto')).toBe('m');
    expect(sizeUnit('auto')).toBe('cm');
  });
  it('converts stored centimetre text both ways', () => {
    expect(cmTextTo('150', 'mm')).toBe('1500');
    expect(cmTextTo('150', 'm')).toBe('1.5');
    expect(cmTextTo('לפי מידה', 'm')).toBe('לפי מידה');
    expect(textToCm('1.5', 'm')).toBe('150');
    expect(textToCm('1500', 'mm')).toBe('150');
    expect(textToCm('2,4', 'm')).toBe('240');
    expect(textToCm(cmTextTo('137.5', 'm'), 'm')).toBe('137.5');
  });
  it('rounds metres per unit', () => {
    expect(metersTo(2.34567, 'mm')).toBe(2346);
    expect(metersTo(2.34567, 'cm')).toBe(234.6);
    expect(metersTo(2.34567, 'm')).toBe(2.35);
  });
});
