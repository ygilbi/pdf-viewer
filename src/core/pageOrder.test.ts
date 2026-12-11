import { describe, expect, it } from 'vitest';
import { displayPages, keysOf, movePage, pageKey, sortByOrder } from './pageOrder';
import { pageSpecs } from '../export/sources';

const A = { id: 'A', pageOffset: 0, numPages: 2 };
const B = { id: 'B', pageOffset: 2, numPages: 3 };

describe('page display order (across files)', () => {
  it('defaults to the files in the given (tab) order', () => {
    expect(displayPages([A, B], [])).toEqual([1, 2, 3, 4, 5]);
    expect(displayPages([B, A], [])).toEqual([3, 4, 5, 1, 2]);
  });
  it('moves a page of one file between pages of another', () => {
    const o = movePage([1, 2, 3, 4, 5], 4, 1, true); // B:2 after A:1
    expect(o).toEqual([1, 4, 2, 3, 5]);
    expect(movePage(o, 5, 1, false)).toEqual([5, 1, 4, 2, 3]);
    expect(movePage(o, 9, 1, false)).toEqual(o); // unknown page: unchanged
  });
  it('is kept by stable keys: closing a file keeps the order of the rest', () => {
    const keys = keysOf([A, B], [4, 1, 5, 2, 3]);
    expect(keys).toEqual([pageKey('B', 2), pageKey('A', 1), pageKey('B', 3), pageKey('A', 2), pageKey('B', 1)]);
    // A closed → B's pages become 1..3
    const B2 = { ...B, pageOffset: 0 };
    expect(displayPages([B2], keys)).toEqual([2, 3, 1]);
    // a new file C appears after the arranged pages
    const C = { id: 'C', pageOffset: 3, numPages: 1 };
    expect(displayPages([B2, C], keys)).toEqual([2, 3, 1, 4]);
  });
  it('the PDF export copies the chosen pages in display order', () => {
    expect(sortByOrder([5, 1, 4], [1, 4, 2, 3, 5])).toEqual([1, 4, 5]);
    const docs = [
      { id: 'A', name: 'a.pdf', pageOffset: 0, numPages: 2, pageSizes: [] },
      { id: 'B', name: 'b.pdf', pageOffset: 2, numPages: 3, pageSizes: [] },
    ];
    expect(pageSpecs(docs, [1, 2, 4], [4, 1, 2, 3, 5]).map((p) => [p.docId, p.localPage])).toEqual([['B', 2], ['A', 1], ['A', 2]]);
    expect(pageSpecs(docs, [4, 1]).map((p) => p.globalPage)).toEqual([1, 4]); // no order: ascending, as before
  });
});
