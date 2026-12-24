import { describe, expect, it } from 'vitest';
import { noteTitle, numberNotes } from './noteNumbers';
import { filePageLabel, floorsText, localPageNo, nextPageInFile, pageNoText } from './pageNames';
import { buildMeasurementRows } from './measurementEngine';
import type { AreaMeasurement } from './types';

const docs = [
  { name: 'a.pdf', pageOffset: 0, numPages: 2, pageNames: { 2: 'קומה א' } },
  { name: 'b.pdf', pageOffset: 2, numPages: 3 },
];
const note = (id: string, page: number, label = 'הערה 9'): AreaMeasurement => ({ id, page, label, kind: 'note', color: '', points: [], text: id });
const pages = [1, 2, 3, 4, 5].map((globalPage) => ({ globalPage, docId: globalPage < 3 ? 'a' : 'b' }));

describe('per-file numbers', () => {
  it('starts note numbers over in every file, by page and then by creation', () => {
    const n = numberNotes({ pages, measurements: [note('b2', 4), note('a2', 2), note('b1', 3), note('a1', 1), note('b3', 4)] });
    expect(Object.fromEntries(n)).toEqual({ a1: 1, a2: 2, b1: 1, b2: 2, b3: 3 });
  });

  it('keeps per-file counting when pages of two files are interleaved', () => {
    const order = [pages[2], pages[0], pages[3], pages[1]];
    const n = numberNotes({ pages: order, measurements: [note('a1', 1), note('a2', 2), note('b1', 3), note('b2', 4)] });
    expect(Object.fromEntries(n)).toEqual({ b1: 1, a1: 1, b2: 2, a2: 2 });
  });

  it('replaces only automatic note labels', () => {
    expect(noteTitle('הערה 9', 2)).toBe('הערה 2');
    expect(noteTitle('הערה', 2)).toBe('הערה 2');
    expect(noteTitle('הערה 9', undefined)).toBe('הערה 9');
    expect(noteTitle('הערה לקבלן', 2)).toBe('הערה לקבלן');
  });

  it('counts pages from 1 in their file', () => {
    expect([1, 2, 3, 5].map((p) => localPageNo(docs, p))).toEqual([1, 2, 1, 3]);
    expect(pageNoText(docs, 4)).toBe('b.pdf · 2');
    expect(pageNoText(docs.slice(0, 1), 2)).toBe('2');
    expect(filePageLabel(docs, 3)).toBe('b.pdf · עמ׳ 1');
    expect(filePageLabel(docs, 2)).toBe('קומה א');
    expect(floorsText(docs, [{ page: 1, qty: 3 }, { page: 3, qty: 2 }])).toBe('a.pdf · עמ׳ 1: 3; b.pdf · עמ׳ 1: 2');
    expect(nextPageInFile(docs, 1)).toBe(2);
    expect(nextPageInFile(docs, 2)).toBe(2);
  });

  it('writes the given page and note texts in the table', () => {
    const rows = buildMeasurementRows([note('x', 4)], {}, [], { page: (p) => pageNoText(docs, p), noteNo: () => 7, noteLabel: (m) => noteTitle(m.label, 7) });
    expect(rows[rows.length - 1].slice(0, 6)).toEqual(['7', 'הערה', 'הערה 7', '', 'b.pdf · 2', 'x']);
  });
});
