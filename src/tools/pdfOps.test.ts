import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { compressPdf, derivedName, extractPages, mergePdfs, organizePdf, pageCount, parsePageList, parseRanges, splitPdf } from './pdfOps';

/** A PDF whose page i (1-based) is (100 + i) points wide, so pages can be told apart after an operation. */
async function makePdf(n: number, tag = 0): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 1; i <= n; i++) d.addPage([100 * (tag + 1) + i, 200]);
  return d.save();
}

async function widths(bytes: Uint8Array): Promise<number[]> {
  const d = await PDFDocument.load(bytes);
  return d.getPages().map((p) => p.getWidth());
}

describe('pdfOps', () => {
  it('merges files in order, whole or by pages', async () => {
    const a = await makePdf(2, 0); // 101, 102
    const b = await makePdf(3, 1); // 201, 202, 203
    expect(await widths(await mergePdfs([{ bytes: a }, { bytes: b }]))).toEqual([101, 102, 201, 202, 203]);
    expect(await widths(await mergePdfs([{ bytes: b, pages: [3, 1] }, { bytes: a, pages: [2] }]))).toEqual([203, 201, 102]);
    await expect(mergePdfs([])).rejects.toThrow();
  });

  it('extracts and splits pages', async () => {
    const a = await makePdf(5);
    expect(await widths(await extractPages(a, [4, 2]))).toEqual([104, 102]);
    const parts = await splitPdf(a, [[1, 2], [3], [4, 5]]);
    expect(parts).toHaveLength(3);
    expect(await widths(parts[2])).toEqual([104, 105]);
    expect(await pageCount(parts[0])).toBe(2);
  });

  it('organizes: reorder, rotate, drop', async () => {
    const a = await makePdf(3);
    const out = await organizePdf(a, [
      { page: 3, rotate: 90 },
      { page: 1, rotate: 0 },
    ]);
    const d = await PDFDocument.load(out);
    expect(d.getPages().map((p) => p.getWidth())).toEqual([103, 101]);
    expect(d.getPage(0).getRotation().angle).toBe(90);
    expect(d.getPage(1).getRotation().angle).toBe(0);
    await expect(organizePdf(a, [])).rejects.toThrow();
  });

  it('compress keeps every page and reports sizes', async () => {
    const a = await makePdf(4);
    const r = await compressPdf(a);
    expect(r.before).toBe(a.byteLength);
    expect(r.after).toBe(r.bytes.byteLength);
    expect(r.smaller).toBe(r.after < r.before);
    expect(await pageCount(r.bytes)).toBe(4);
  });

  it('parses page lists and ranges', () => {
    expect(parsePageList('1-3, 5', 6)).toEqual({ ok: true, pages: [1, 2, 3, 5] });
    expect(parsePageList('4-', 6)).toEqual({ ok: true, pages: [4, 5, 6] });
    expect(parsePageList('3-1', 6)).toEqual({ ok: true, pages: [3, 2, 1] });
    expect(parsePageList('2, 2', 6)).toEqual({ ok: true, pages: [2] });
    expect(parsePageList('7', 6).ok).toBe(false);
    expect(parsePageList('abc', 6).ok).toBe(false);
    expect(parsePageList('', 6).ok).toBe(false);
    expect(parseRanges('1-2, 3, 4-', 5)).toEqual({ ok: true, groups: [[1, 2], [3], [4, 5]] });
    expect(derivedName('plan.PDF', 'עמודים')).toBe('plan-עמודים.pdf');
  });
});
