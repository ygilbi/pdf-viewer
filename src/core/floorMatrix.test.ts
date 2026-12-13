import { describe, expect, it } from 'vitest';
import type { AreaMeasurement, Point } from './types';
import { DEFAULT_CATEGORIES } from './measurementEngine';
import { buildItemTable } from './itemTable';
import { buildFloorMatrix } from './floorMatrix';

const P = (x: number, y: number): Point => ({ x, y });
const pts = (n: number) => Array.from({ length: n }, (_, i) => P(i, i));
const ms: AreaMeasurement[] = [
  { id: 'a', page: 1, kind: 'count', label: 'פריט 1', itemName: 'W1', points: pts(3), color: '#000', category: 'windows' },
  { id: 'b', page: 2, kind: 'count', label: 'פריט 1', itemName: 'W1', points: pts(2), color: '#000', category: 'windows' },
  { id: 'c', page: 3, kind: 'count', label: 'פריט 1', itemName: 'W1', points: pts(4), color: '#000', category: 'windows' },
  { id: 'd', page: 2, kind: 'count', label: 'פריט 2', itemName: 'D1', points: pts(1), color: '#000', category: 'doors' },
];
const names: Record<number, string> = { 1: 'קומת קרקע', 2: 'קומה א', 3: 'קומה א' };

describe('buildFloorMatrix (תכלול)', () => {
  it('counts each item per floor, merging pages with the same floor name, in display order', () => {
    const t = buildItemTable(ms, {}, DEFAULT_CATEGORIES);
    const m = buildFloorMatrix(t, (p) => names[p], [2, 3, 1]);
    expect(m.floors).toEqual(['קומה א', 'קומת קרקע']);
    const w1 = m.rows.find((r) => r.name === 'W1')!;
    expect(w1.perFloor).toEqual([6, 3]);
    expect(w1.total).toBe(9);
    expect(w1.unit).toBe('יח׳');
    const d1 = m.rows.find((r) => r.name === 'D1')!;
    expect(d1.perFloor).toEqual([1, null]);
    expect(d1.total).toBe(1);
  });

  it('defaults to page order and gives no total when nothing is measurable', () => {
    const area: AreaMeasurement = { id: 'x', page: 2, kind: 'area', label: 'חזית', asItem: true, points: [P(0, 0), P(10, 0), P(10, 10)], color: '#000', category: 'cladding' };
    const t = buildItemTable([area, ms[0]], {}, DEFAULT_CATEGORIES);
    const m = buildFloorMatrix(t, (p) => `עמ׳ ${p}`);
    expect(m.floors).toEqual(['עמ׳ 1', 'עמ׳ 2']);
    const r = m.rows.find((x) => x.unit === 'מ״ר')!;
    expect(r.perFloor).toEqual([null, null]);
    expect(r.total).toBeNull();
  });
});
