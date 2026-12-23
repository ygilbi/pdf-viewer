import { describe, expect, it } from 'vitest';
import { buildClipItems, clipMarkerCount, deleteSelectionPlan, itemIdentity, parseClip, planPaste, selectInBox, moveSelection, hitsSelection, type MarkerClip } from './markerClipboard';
import type { AreaMeasurement } from './types';

const W1: AreaMeasurement = {
  id: 'g1', page: 1, kind: 'count', label: 'פריט 1', color: '#f00', category: 'win', itemName: 'W1',
  points: [{ x: 10, y: 10 }, { x: 20, y: 20 }, { x: 30, y: 30 }],
};
const D1: AreaMeasurement = { id: 'g2', page: 1, kind: 'count', label: 'פריט 2', color: '#0f0', category: 'door', itemName: 'D1', points: [{ x: 50, y: 50 }] };
const area: AreaMeasurement = { id: 'a', page: 1, kind: 'area', label: 'שטח', color: '#000', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] };
let n = 0;
const makeId = () => `new${++n}`;

describe('marker clipboard: copy', () => {
  it('copies whole items and single picked markers of the page only', () => {
    const items = buildClipItems([W1, D1, area, { ...W1, id: 'other', page: 2 }], 1, ['g2'], { g1: [2, 0, 0, 9] });
    expect(items).toHaveLength(2);
    expect(items[0].points).toEqual([{ x: 10, y: 10 }, { x: 30, y: 30 }]); // picked 0 and 2, sorted, invalid 9 dropped
    expect(items[0].props.itemName).toBe('W1');
    expect(items[1].points).toEqual(D1.points);
    expect((items[0].props as Partial<AreaMeasurement>).id).toBeUndefined();
  });
  it('copies whole shapes too, but never temp items, links or PDF text edits', () => {
    expect(buildClipItems([area], 1, ['a']).map((i) => i.props.kind)).toEqual(['area']);
    expect(buildClipItems([area], 1, [])).toEqual([]); // a shape is copied whole, only when chosen
    const link = { ...area, id: 'l', kind: 'link' } as AreaMeasurement;
    const edit = { ...area, id: 't', kind: 'textEdit' } as AreaMeasurement;
    expect(buildClipItems([{ ...W1, temp: true }, link, edit], 1, ['g1', 'l', 't'])).toEqual([]);
  });
});

describe('marker clipboard: paste in place', () => {
  const items = buildClipItems([W1, D1], 1, ['g1', 'g2']);
  it('creates new groups at the same coordinates on an empty page', () => {
    const plan = planPaste(items, 3, [], { width: 100, height: 100 }, makeId);
    expect(plan.placed).toBe(4);
    expect(plan.skipped).toBe(0);
    expect(plan.add.map((m) => [m.page, m.itemName, m.points.length])).toEqual([[3, 'W1', 3], [3, 'D1', 1]]);
    expect(plan.add[0].points).toEqual(W1.points);
    expect(plan.add[0].id).not.toBe('g1');
  });
  it('adds to the same item already on the page and skips markers already there', () => {
    const there: AreaMeasurement = { ...W1, id: 'p3', page: 3, label: 'פריט 7', points: [{ x: 20.3, y: 20 }, { x: 90, y: 90 }] };
    const plan = planPaste(items, 3, [there], { width: 100, height: 100 }, makeId);
    expect(plan.extend).toEqual([{ id: 'p3', points: [{ x: 20.3, y: 20 }, { x: 90, y: 90 }, { x: 10, y: 10 }, { x: 30, y: 30 }] }]);
    expect(plan.add.map((m) => m.itemName)).toEqual(['D1']);
    expect([plan.placed, plan.skipped]).toEqual([3, 1]);
  });
  it('a second paste onto the same page adds nothing', () => {
    const first = planPaste(items, 3, [], undefined, makeId);
    const again = planPaste(items, 3, first.add, undefined, makeId);
    expect([again.placed, again.skipped, again.add.length, again.extend.length]).toEqual([0, 4, 0, 0]);
  });
  it('drops markers that fall outside a smaller page', () => {
    const plan = planPaste(items, 3, [], { width: 25, height: 25 }, makeId);
    expect(plan.placed).toBe(2);
    expect(plan.skipped).toBe(2);
  });
  it('a different item name or category is a different item', () => {
    expect(itemIdentity(W1)).toBe(itemIdentity({ ...W1, itemName: '  w1 ' }));
    expect(itemIdentity(W1)).not.toBe(itemIdentity({ ...W1, category: 'door' }));
    expect(itemIdentity(W1)).not.toBe(itemIdentity({ ...W1, itemName: 'W2' }));
  });
});

describe('marker clipboard: shapes and the selection box', () => {
  it('pastes a shape in place once, and counts it as one', () => {
    const items = buildClipItems([area, W1], 1, ['a', 'g1']);
    const first = planPaste(items, 2, [], undefined, makeId);
    expect(first.add.map((m) => m.kind)).toEqual(['area', 'count']);
    expect(first.add[0].points).toEqual(area.points);
    expect(first.placed).toBe(4); // 1 shape + 3 markers
    const again = planPaste(items, 2, first.add, undefined, makeId);
    expect([again.placed, again.skipped]).toEqual([0, 4]);
    expect(clipMarkerCount({ v: 1, items, from: { page: 1 }, at: 0 })).toBe(4);
  });
  it('the box picks markers inside it and shapes wholly inside it', () => {
    const r = selectInBox([W1, D1, area], 1, { x: 25, y: 60 }, { x: -1, y: -1 });
    expect(r.markers).toEqual({ g1: [0, 1] });
    expect(r.whole).toEqual(['a']);
    expect(selectInBox([area], 1, { x: 0.5, y: 0 }, { x: 2, y: 2 }).whole).toEqual([]); // partly outside
  });
});

describe('marker clipboard: storage', () => {
  it('round-trips and rejects junk', () => {
    const clip: MarkerClip = { v: 1, items: buildClipItems([W1], 1, ['g1']), from: { page: 1, docName: 'קרקע.pdf' }, at: 5 };
    expect(parseClip(JSON.stringify(clip))).toEqual(clip);
    expect(clipMarkerCount(clip)).toBe(3);
    expect(parseClip(null)).toBeNull();
    expect(parseClip('not json')).toBeNull();
    expect(parseClip(JSON.stringify({ v: 2, items: clip.items }))).toBeNull();
    expect(parseClip(JSON.stringify({ v: 1, items: [{ props: { label: 'x' }, points: [{ x: 'a', y: 1 }] }] }))).toBeNull();
  });
});

describe('paste leaves the pasted things picked; the picked set moves together', () => {
  it('picks new groups / shapes whole and only the markers added to an existing group', () => {
    const there: AreaMeasurement = { ...W1, id: 'old', page: 3, points: [{ x: 10, y: 10 }] };
    const items = buildClipItems([W1, D1, area], 1, ['g1', 'g2', 'a']);
    let k = 0;
    const plan = planPaste(items, 3, [there], undefined, () => `p${++k}`);
    // W1 joins the existing group: its 2 new markers (indices 1, 2) are picked, not the old one.
    expect(plan.picked.markers).toEqual({ old: [1, 2] });
    expect(plan.picked.whole.sort()).toEqual(plan.add.map((m) => m.id).sort());
    expect(plan.add.map((m) => m.kind).sort()).toEqual(['area', 'count']);
  });
  it('moveSelection shifts whole shapes (and their name circle) and only the picked markers', () => {
    const a2: AreaMeasurement = { ...area, labelAt: { x: 5, y: 5 } };
    const patch = moveSelection([W1, a2, D1], { g1: [0, 2] }, ['a'], 10, -1);
    expect(patch.g1.points).toEqual([{ x: 20, y: 9 }, { x: 20, y: 20 }, { x: 40, y: 29 }]);
    expect(patch.a.points[0]).toEqual({ x: 10, y: -1 });
    expect(patch.a.labelAt).toEqual({ x: 15, y: 4 });
    expect(patch.g2).toBeUndefined();
  });
  it('hitsSelection: near a picked marker or inside a picked shape box', () => {
    expect(hitsSelection([W1, area], { g1: [1] }, [], { x: 21, y: 21 }, 3)).toBe(true);
    expect(hitsSelection([W1, area], { g1: [1] }, [], { x: 10, y: 10 }, 3)).toBe(false); // marker 0 not picked
    expect(hitsSelection([W1, area], {}, ['a'], { x: 0.5, y: 0.5 }, 3)).toBe(true);
    expect(hitsSelection([W1, area], {}, ['a'], { x: 5, y: 5 }, 3)).toBe(false);
  });
});

describe('deleteSelectionPlan', () => {
  it('removes whole shapes, and only the picked markers of a count group', () => {
    const p = deleteSelectionPlan([W1, D1, area], 1, { g1: [0, 2], g2: [0] }, ['a']);
    expect(p).toEqual({ remove: ['g2', 'a'], update: { g1: [{ x: 20, y: 20 }] }, count: 4 });
  });
  it('ignores other pages and what is not selected', () => {
    expect(deleteSelectionPlan([W1, area], 2, { g1: [0] }, ['a'])).toEqual({ remove: [], update: {}, count: 0 });
    expect(deleteSelectionPlan([W1, area], 1, {}, [])).toEqual({ remove: [], update: {}, count: 0 });
  });
});
