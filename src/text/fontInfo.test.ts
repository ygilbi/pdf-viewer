import { describe, expect, it } from 'vitest';
import { cssFontStack, parseFontName } from './fontInfo';

describe('parseFontName', () => {
  it('strips the subset prefix and vendor suffixes', () => {
    expect(parseFontName('ABCDEF+ArialMT')).toEqual({ family: 'Arial' });
    expect(parseFontName('BCDEEE+Arial-BoldMT')).toEqual({ family: 'Arial', bold: true });
    expect(parseFontName('TimesNewRomanPS-ItalicMT')).toEqual({ family: 'Times New Roman', italic: true, generic: 'serif' });
  });
  it('reads comma styles and Hebrew system fonts', () => {
    expect(parseFontName('David,Bold')).toEqual({ family: 'David', bold: true, generic: 'serif' });
    expect(parseFontName('Narkisim')).toEqual({ family: 'Narkisim', generic: 'serif' });
  });
  it('splits CamelCase names it does not know', () => {
    expect(parseFontName('XYZABC+SomeFancyFont-Regular').family).toBe('Some Fancy Font');
  });
  it('keeps the pdf.js generic guess when the name says nothing', () => {
    expect(parseFontName('g_d0_f3', 'serif')).toEqual({ family: '', generic: 'serif' });
    expect(parseFontName('', 'monospace')).toEqual({ family: '', generic: 'monospace' });
    expect(parseFontName(undefined)).toEqual({ family: '' });
  });
});

describe('cssFontStack', () => {
  it('quotes the family and ends with a generic fallback', () => {
    expect(cssFontStack('Times New Roman', 'serif')).toBe('"Times New Roman", "Times New Roman", "Liberation Serif", serif');
    expect(cssFontStack('Courier New')).toBe('"Courier New", "Courier New", "Liberation Mono", monospace');
    expect(cssFontStack('')).toBe('system-ui, "Segoe UI", Arial, sans-serif');
  });
});
