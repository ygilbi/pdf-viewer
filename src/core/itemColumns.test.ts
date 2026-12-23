import { describe, expect, it } from 'vitest';
import { ACTIONS_WIDTH, ITEM_COLS, clampWidth, parseWidths, tableWidth } from './itemColumns';

describe('items table columns', () => {
  it('keeps widths inside each column\'s limits', () => {
    expect(clampWidth('name', 5)).toBe(80);
    expect(clampWidth('name', 9999)).toBe(320);
    expect(clampWidth('extra', 233.6)).toBe(234);
  });
  it('reads saved widths and ignores broken ones', () => {
    expect(parseWidths('{"name":200,"extra":99999,"qty":"x","other":5}')).toEqual({ name: 200, extra: 800 });
    for (const bad of [null, '', 'nope', 'null', '[]']) expect(parseWidths(bad)).toEqual({});
  });
  it('the table is as wide as its columns', () => {
    const base = ITEM_COLS.reduce((a, c) => a + c.width, 0) + ACTIONS_WIDTH;
    expect(tableWidth({})).toBe(base);
    expect(tableWidth({ name: 230 })).toBe(base + 100);
  });
});
