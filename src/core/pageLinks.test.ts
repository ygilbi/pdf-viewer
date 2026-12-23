import { describe, expect, it } from 'vitest';
import { applyRefs, linkRefs, moveRefs } from './pageLinks';
import { deletePlan } from './replacePlan';
import type { AreaMeasurement } from './types';

const doc = (id: string, numPages: number, pageOffset: number) => ({ id, numPages, pageOffset });
const link = (id: string, page: number, targetPage?: number): AreaMeasurement => ({ id, page, kind: 'link', label: id, color: '#000', points: [], targetPage });

describe('link targets follow their pages', () => {
  it('after pages were inserted and the file moved behind another one', () => {
    const ms = [link('self', 1, 3), link('other', 4, 2), link('toOther', 1, 4)];
    const refs = moveRefs(linkRefs([doc('a', 3, 0), doc('b', 1, 3)], ms), 'a', 'n', [1, 2, 5]);
    const out = applyRefs([doc('b', 1, 0), doc('n', 5, 1)], ms, refs);
    expect(out.map((m) => m.targetPage)).toEqual([6, 3, 1]);
  });
  it('a deleted target leaves the link without one; unknown links are untouched', () => {
    const ms = [link('x', 1, 2), link('y', 1, 3)];
    const refs = moveRefs(linkRefs([doc('a', 3, 0)], ms), 'a', 'n', deletePlan(3, 2).map);
    expect(applyRefs([doc('n', 2, 0)], [...ms, link('z', 1, 9)], refs).map((m) => m.targetPage)).toEqual([undefined, 2, 9]);
  });
});

describe('deletePlan', () => {
  it('drops the page and closes the gap', () => {
    expect(deletePlan(4, 2)).toEqual({ map: [1, null, 2, 3], kept: [1, 3, 4] });
  });
  it('drops several pages at once, in any order', () => {
    expect(deletePlan(6, [5, 1, 2])).toEqual({ map: [null, null, 1, 2, null, 3], kept: [3, 4, 6] });
  });
});
