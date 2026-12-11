import { describe, expect, it } from 'vitest';
import { areaWithHolesD, outlineOutsideHoles } from './holes';

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h },
];

describe('openings cut holes in their area', () => {
  it('no openings: the whole closed outline', () => {
    const o = outlineOutsideHoles(rect(0, 0, 10, 10), []);
    expect(o).toHaveLength(1);
    expect(o[0]).toHaveLength(5);
  });
  it('an opening inside the area leaves the outline whole', () => {
    const o = outlineOutsideHoles(rect(0, 0, 10, 10), [rect(2, 2, 3, 3)]);
    expect(o).toHaveLength(1);
    const len = o[0].slice(1).reduce((s, p, i) => s + Math.hypot(p.x - o[0][i].x, p.y - o[0][i].y), 0);
    expect(len).toBeCloseTo(40, 6);
  });
  it('a door on the bottom edge removes that part of the outline (also when drawn a bit past it)', () => {
    for (const door of [rect(4, 7, 2, 3), rect(4, 7, 2, 4)]) {
      const o = outlineOutsideHoles(rect(0, 0, 10, 10), [door]);
      const len = o.reduce((s, pl) => s + pl.slice(1).reduce((a, p, i) => a + Math.hypot(p.x - pl[i].x, p.y - pl[i].y), 0), 0);
      expect(len).toBeCloseTo(38, 6); // 40 minus the 2 units under the door
      // nothing kept between x = 4 and x = 6 on the bottom edge
      for (const pl of o) for (let i = 1; i < pl.length; i++) {
        const m = { x: (pl[i].x + pl[i - 1].x) / 2, y: (pl[i].y + pl[i - 1].y) / 2 };
        expect(m.y === 10 && m.x > 4 && m.x < 6).toBe(false);
      }
    }
  });
  it('fill path winds the openings against the area', () => {
    const d = areaWithHolesD(rect(0, 0, 10, 10), [rect(2, 2, 3, 3)]);
    expect(d.match(/M/g)).toHaveLength(2);
    // area is clockwise on screen (y down) here → the hole is written reversed
    expect(d).toContain('M2 5L5 5L5 2L2 2Z');
  });
});
