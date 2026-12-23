import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from './measurementEngine';
import { mergeCategories, planMerge, type MergeBase, type MergeProject } from './mergeWork';
import type { DocData } from './replacePlan';
import type { AreaMeasurement, Calibration } from './types';

const mark = (id: string, o: Partial<AreaMeasurement> = {}): AreaMeasurement => ({ id, page: 1, label: `L-${id}`, kind: 'area', color: '#111111', points: [{ x: id.charCodeAt(0), y: 1 }, { x: 5, y: 5 }, { x: 9, y: id.length }], ...o });
const count = (id: string, xs: number[], o: Partial<AreaMeasurement> = {}) => mark(id, { kind: 'count', points: xs.map((x) => ({ x, y: x })), ...o });
const cal = (ppm: number): Calibration => ({ pixelsPerMeter: ppm, p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, realMeters: 1 }) as unknown as Calibration;
const data = (measurements: AreaMeasurement[], o: Partial<DocData> = {}): DocData => ({ measurements, calibrations: {}, ...o });
const base = (d: DocData, docId = 'A'): MergeBase => ({ docId, data: d });
const project = (docs: [string, DocData][], categories = DEFAULT_CATEGORIES): MergeProject => ({ name: 'p', categories, docs: docs.map(([pdf, d]) => ({ name: `${pdf}.pdf`, pdf, data: d })) });
const plan = (b: MergeBase[], p: MergeProject[], prefer: 'mine' | 'theirs' = 'mine') => planMerge(b, DEFAULT_CATEGORIES, p, prefer);

describe('planMerge', () => {
  it('same drawing: new marks are added, equal ones stay once, nothing is a conflict', () => {
    const r = plan([base(data([mark('a'), mark('b')]))], [project([['A', data([mark('a'), mark('c')])]])]);
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].data.measurements.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(r.files[0]).toMatchObject({ isNew: false, added: 1, same: 1 });
    expect(r.conflicts).toEqual([]);
  });

  it('another drawing becomes its own file; the same mark there gets its own id', () => {
    const r = plan([base(data([mark('a')]))], [project([['other', data([mark('a', { page: 2 })])]])]);
    expect(r.docs.map((d) => d.from)).toEqual([null, [0, 0]]);
    const m = r.docs[1].data.measurements[0];
    expect(m.id).not.toBe('a');
    expect(m.page).toBe(2);
  });

  it('two projects with the same new drawing are joined into one new file', () => {
    const r = plan([base(data([]))], [project([['X', data([mark('a')])]]), project([['X', data([mark('a'), mark('b')])]])]);
    expect(r.docs).toHaveLength(2);
    expect(r.docs[1].data.measurements.map((m) => m.id)).toEqual(['a', 'b']);
    expect(r.files.map((f) => f.isNew)).toEqual([true, false]);
  });

  it('a mark changed on one side is a conflict, settled by the choice', () => {
    const b = [base(data([mark('a', { itemName: 'W1', extra: 'mine' })]))];
    const p = [project([['A', data([mark('a', { itemName: 'W1', extra: 'theirs' })])]])];
    const mine = plan(b, p);
    expect(mine.conflicts).toEqual([{ what: 'W1', key: 'A', page: 1 }]);
    expect(mine.docs[0].data.measurements[0].extra).toBe('mine');
    expect(plan(b, p, 'theirs').docs[0].data.measurements[0].extra).toBe('theirs');
  });

  it('count items keep the markers of both sides, whatever the choice; both-sided differences are reported', () => {
    const b = [base(data([count('w', [1, 2, 3])]))];
    const more = plan(b, [project([['A', data([count('w', [1, 2, 3, 4])])]])]);
    expect(more.docs[0].data.measurements[0].points.map((p) => p.x)).toEqual([1, 2, 3, 4]);
    expect(more.joinedCounts).toEqual([]);
    for (const prefer of ['mine', 'theirs'] as const) {
      const both = plan(b, [project([['A', data([count('w', [1, 2, 7], { itemName: 'N' })])]])], prefer);
      expect(both.docs[0].data.measurements[0].points.map((p) => p.x)).toEqual([1, 2, 3, 7]);
      expect(both.joinedCounts).toHaveLength(1);
      expect(both.docs[0].data.measurements[0].itemName).toBe(prefer === 'mine' ? undefined : 'N');
    }
  });

  it('merging the same project again changes nothing', () => {
    const p = project([['A', data([mark('a'), count('w', [1, 2], { label: 'פריט 1' }), count('v', [8])], { calibrations: { 1: cal(50) }, pageNames: { 1: 'קומה א' } })]]);
    const first = plan([base(data([count('z', [30], { label: 'פריט 1' })]))], [p]);
    const again = planMerge([base(first.docs[0].data)], first.categories, [p], 'theirs');
    expect(again.files[0]).toMatchObject({ added: 0, filled: 0, same: 3 });
    expect(again.conflicts).toEqual([]);
    expect(again.docs[0].data.measurements).toHaveLength(4);
  });

  it('different items with the same automatic number are renumbered; the same item name takes our colour', () => {
    const r = plan(
      [base(data([count('z', [30], { label: 'פריט 1' }), count('y', [31], { itemName: 'W1', color: '#aa0000' })]))],
      [project([['A', data([count('q', [5], { label: 'פריט 1' }), count('r', [6], { itemName: 'W1', color: '#00aa00' })])]])],
    );
    const [z, , q, w] = r.docs[0].data.measurements;
    expect(z.label).toBe('פריט 1');
    expect(q.label).not.toBe('פריט 1');
    expect(w.color).toBe('#aa0000');
  });

  it('scales and floor names: missing ones are filled, different ones are conflicts', () => {
    const b = [base(data([], { calibrations: { 1: cal(50) }, pageNames: { 1: 'קרקע' } }))];
    const p = [project([['A', data([], { calibrations: { 1: cal(60), 2: cal(70) }, pageNames: { 1: 'כניסה', 2: 'קומה א' } })]])];
    const mine = plan(b, p);
    expect(mine.conflicts).toHaveLength(2);
    expect(mine.files[0].filled).toBe(2);
    expect(mine.docs[0].data.calibrations[1].pixelsPerMeter).toBe(50);
    expect(mine.docs[0].data.pageNames).toEqual({ 1: 'קרקע', 2: 'קומה א' });
    const theirs = plan(b, p, 'theirs');
    expect(theirs.docs[0].data.calibrations[1].pixelsPerMeter).toBe(60);
    expect(theirs.docs[0].data.pageNames?.[1]).toBe('כניסה');
  });

  it('links of the added marks are listed with the project page they pointed to', () => {
    const r = plan([base(data([]))], [project([['A', data([mark('l', { kind: 'link', targetPage: 4 })])]])]);
    expect(r.links.get('l')).toEqual({ project: 0, page: 4 });
    expect(r.docs[0].data.measurements[0].targetPage).toBeUndefined();
  });

  it('does not change its input', () => {
    const b = [base(data([count('w', [1])]))];
    const p = [project([['A', data([count('w', [2]), mark('a')])]])];
    const before = JSON.stringify([b, p]);
    plan(b, p, 'theirs');
    expect(JSON.stringify([b, p])).toBe(before);
  });
});

describe('mergeCategories', () => {
  it('matches by name, renames a clashing id, leaves out unused built-in ones', () => {
    const mine = [{ id: 'x', name: 'תריסים', color: '#111111' }];
    const theirs = [{ id: 'y', name: 'תריסים', color: '#222222' }, { id: 'x', name: 'סורגים', color: '#333333' }, DEFAULT_CATEGORIES[0]];
    const r = mergeCategories(mine, theirs, new Set(['x', 'y']));
    expect(r.categories.map((c) => c.name)).toEqual(['תריסים', 'סורגים']);
    expect(r.map.get('y')).toBe('x');
    expect(r.map.get('x')).not.toBe('x');
  });
});
