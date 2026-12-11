import { describe, expect, it } from 'vitest';
import { cleanPageName, pageLabel, pageName, sanitizePageNames, withPageName } from './pageNames';

const docs: { numPages: number; pageOffset: number; pageNames?: Record<number, string> }[] = [
  { numPages: 1, pageOffset: 0, pageNames: { 1: 'קומת קרקע' } },
  { numPages: 3, pageOffset: 1, pageNames: { 2: 'קומה ב' } },
];

describe('page names', () => {
  it('finds a global page name through its file', () => {
    expect(pageName(docs, 1)).toBe('קומת קרקע');
    expect(pageName(docs, 3)).toBe('קומה ב'); // file 2, local page 2
    expect(pageName(docs, 2)).toBe('');
    expect(pageLabel(docs, 2)).toBe('עמ׳ 1'); // unnamed: page number inside its file
    expect(pageLabel(docs, 9)).toBe('עמ׳ 9');
  });
  it('cleans, renames and removes', () => {
    expect(cleanPageName('  קומה   א  ')).toBe('קומה א');
    expect(withPageName(undefined, 2, ' קומה א ')).toEqual({ 2: 'קומה א' });
    expect(withPageName({ 2: 'קומה א' }, 2, '  ')).toBeUndefined();
    expect(cleanPageName('x'.repeat(100))).toHaveLength(40);
  });
  it('drops bad stored values', () => {
    expect(sanitizePageNames({ 1: 'א', 5: 'outside', x: 'bad', 2: 7, 3: '  ' }, 3)).toEqual({ 1: 'א' });
    expect(sanitizePageNames(null, 3)).toBeUndefined();
  });
});

describe('floors text (exports)', () => {
  it('one floor: its name; several: name and quantity each', async () => {
    const { floorsText } = await import('./pageNames');
    expect(floorsText(docs, [{ page: 1, qty: 4 }])).toBe('קומת קרקע');
    expect(floorsText(docs, [{ page: 1, qty: 4 }, { page: 2, qty: 2.5 }, { page: 3, qty: null }])).toBe('קומת קרקע: 4; עמ׳ 1: 2.5; קומה ב: לא מכויל');
  });
});
