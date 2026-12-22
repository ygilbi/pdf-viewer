import { describe, expect, it } from 'vitest';
import type { AreaMeasurement, Calibration } from './types';
import { defaultFates, insertOrderKeys, insertPlan, planReplace, remapDocData, remapOrderKeys, sizeChanges } from './replacePlan';

const m = (id: string, page: number): AreaMeasurement => ({ id, page, kind: 'count', label: id, color: '#000', points: [{ x: 1, y: 1 }] });
const cal: Calibration = { pixelsPerMeter: 10, p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, meters: 1 };

describe('replace a drawing file (keep the work)', () => {
  it('same page count: page n → page n', () => {
    expect(defaultFates(3, 3)).toEqual([1, 2, 3].map((page) => ({ kind: 'to', page })));
  });
  it('different counts: content pairing; unmatched old pages wait for a choice', () => {
    const f = defaultFates(3, 3 + 1, { pairs: [[1, 1], [2, 3], [3, 4]], removed: [] });
    expect(f).toEqual([{ kind: 'to', page: 1 }, { kind: 'to', page: 3 }, { kind: 'to', page: 4 }]);
    const g = defaultFates(3, 2, { pairs: [[1, 1], [3, 2]], removed: [2] });
    expect(g[1]).toEqual({ kind: 'ask' });
    expect(planReplace(g, 2).undecided).toEqual([2]);
  });
  it('moves marks, calibrations and floor names; deletes or keeps pages without a counterpart', () => {
    const plan = planReplace([{ kind: 'to', page: 2 }, { kind: 'keep' }, { kind: 'delete' }, { kind: 'to', page: 1 }], 2);
    expect(plan).toMatchObject({ map: [2, 3, null, 1], keptOld: [2], finalCount: 3, conflicts: [], undecided: [] });
    const out = remapDocData(
      {
        measurements: [m('a', 1), m('b', 2), m('c', 3), m('d', 4)],
        calibrations: { 1: cal, 3: cal },
        pageNames: { 1: 'קומת קרקע', 2: 'גג', 3: 'מרתף', 4: 'חזית' },
      },
      plan,
    );
    expect(out.measurements.map((x) => [x.id, x.page])).toEqual([['a', 2], ['b', 3], ['d', 1]]);
    expect(out.calibrations).toEqual({ 2: cal });
    expect(out.pageNames).toEqual({ 2: 'קומת קרקע', 3: 'גג', 1: 'חזית' });
  });
  it('flags two old pages on the same new page', () => {
    expect(planReplace([{ kind: 'to', page: 1 }, { kind: 'to', page: 1 }], 2).conflicts).toEqual([1]);
  });
  it('moves the page order keys of the replaced file only', () => {
    const plan = planReplace([{ kind: 'to', page: 2 }, { kind: 'delete' }], 2);
    expect(remapOrderKeys(['x:1', 'old:2', 'old:1', 'x:2'], 'old', 'new', plan)).toEqual(['x:1', 'new:2', 'x:2']);
  });
  it('lists pages whose sheet size changed', () => {
    const A = { width: 1000, height: 700 };
    const B = { width: 1200, height: 700 };
    expect(sizeChanges([A, A], [A, B], [{ kind: 'to', page: 1 }, { kind: 'to', page: 2 }])).toEqual([2]);
  });
});

describe('insert pages', () => {
  it('shifts the pages after the insertion point', () => {
    expect(insertPlan(4, 2, 3)).toEqual({ map: [1, 2, 6, 7], inserted: [3, 4, 5] });
    expect(insertPlan(2, 0, 1)).toEqual({ map: [2, 3], inserted: [1] });
    expect(insertPlan(2, 9, 1)).toEqual({ map: [1, 2], inserted: [3] });
  });
  it('keeps a custom page order, the new pages right after the chosen page', () => {
    const plan = insertPlan(3, 1, 2);
    expect(insertOrderKeys(['b:1', 'a:3', 'a:1', 'a:2'], 'a', 'n', plan, 1)).toEqual(['b:1', 'n:5', 'n:1', 'n:2', 'n:3', 'n:4']);
    expect(insertOrderKeys([], 'a', 'n', plan, 1)).toEqual([]);
  });
});
