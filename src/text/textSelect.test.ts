import { describe, expect, it } from 'vitest';
import type { TextItem } from '../core/types';
import { boxParts, caretAt, partRects, partsText, rangeParts } from './textSelect';

/** Horizontal run: 10 page units per character, font size 10, baseline-box top at y. */
function run(str: string, x: number, y: number, rtl = false): TextItem {
  const w = str.length * 10;
  return { str, rect: { x, y, width: w, height: 10 }, q: [x, y + 10, w, 0, 0, -10], ...(rtl ? { rtl } : {}) };
}

const items = [run('Hello', 0, 0), run('world', 60, 0), run('Next', 0, 30)];

describe('caretAt', () => {
  it('finds the run and the caret under the point', () => {
    expect(caretAt(items, { x: 21, y: 5 })).toEqual({ i: 0, c: 2 });
    expect(caretAt(items, { x: 109, y: 5 })).toEqual({ i: 1, c: 5 });
  });
  it('is null on empty paper unless asked for the nearest run', () => {
    expect(caretAt(items, { x: 300, y: 300 })).toBeNull();
    expect(caretAt(items, { x: 300, y: 300 }, Infinity)?.i).toBe(1);
  });
  it('counts RTL runs from the right', () => {
    const he = [run('שלום', 0, 0, true)];
    expect(caretAt(he, { x: 1, y: 5 })).toEqual({ i: 0, c: 4 });
    expect(caretAt(he, { x: 39, y: 5 })).toEqual({ i: 0, c: 0 });
  });
});

describe('selection text', () => {
  it('selects across runs in content order, either drag direction', () => {
    const parts = rangeParts(items, { i: 0, c: 2 }, { i: 2, c: 2 });
    expect(partsText(items, parts)).toBe('llo world\nNe');
    expect(rangeParts(items, { i: 2, c: 2 }, { i: 0, c: 2 })).toEqual(parts);
    expect(partRects(items, parts)).toHaveLength(3);
  });
  it('box selection takes whole runs the box touches', () => {
    expect(partsText(items, boxParts(items, { x: 55, y: -5, width: 20, height: 40 }))).toBe('world');
    expect(partsText(items, boxParts(items, { x: -5, y: -5, width: 200, height: 50 }))).toBe('Hello world\nNext');
  });
});
