/**
 * "כלי PDF" — the page-level operations behind the tools window (merge, extract / split,
 * organize, compress). Pure pdf-lib, no UI: every function takes file bytes and returns new bytes,
 * the originals are never changed. Vector content is copied as is (no rasterising).
 */
import { PDFDocument, degrees } from 'pdf-lib';

export type Bytes = Uint8Array | ArrayBuffer;

const load = (b: Bytes) => PDFDocument.load(b, { ignoreEncryption: true, updateMetadata: false });

async function fresh(): Promise<PDFDocument> {
  const d = await PDFDocument.create();
  d.setProducer('Advanced PDF');
  d.setCreator('Advanced PDF');
  return d;
}

/** Number of pages of a PDF. */
export async function pageCount(bytes: Bytes): Promise<number> {
  return (await load(bytes)).getPageCount();
}

/** One input of a merge: a whole file, or only some of its pages (1-based, in that order). */
export interface MergeInput {
  bytes: Bytes;
  pages?: number[];
}

/** Merges the inputs into one PDF, in the given order. */
export async function mergePdfs(inputs: readonly MergeInput[]): Promise<Uint8Array> {
  if (!inputs.length) throw new Error('אין קבצים למיזוג');
  const out = await fresh();
  for (const input of inputs) {
    const src = await load(input.bytes);
    const idx = input.pages ? input.pages.map((p) => p - 1) : src.getPageIndices();
    for (const page of await out.copyPages(src, idx)) out.addPage(page);
  }
  return out.save({ useObjectStreams: true });
}

/** A new PDF with only these pages (1-based), in this order. */
export async function extractPages(bytes: Bytes, pages: readonly number[]): Promise<Uint8Array> {
  if (!pages.length) throw new Error('לא נבחרו עמודים');
  return mergePdfs([{ bytes, pages: [...pages] }]);
}

/** One PDF per group of pages (e.g. one per range, or one per page). */
export async function splitPdf(bytes: Bytes, groups: readonly (readonly number[])[]): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const g of groups) out.push(await extractPages(bytes, g));
  return out;
}

/** A page of the organized result: which source page (1-based) and how much extra rotation. */
export interface OrganizedPage {
  page: number;
  /** Extra clockwise rotation in degrees (0 / 90 / 180 / 270), added to the page's own rotation. */
  rotate: number;
}

/** Reorders, rotates and drops pages: the result has exactly `layout`, in that order. */
export async function organizePdf(bytes: Bytes, layout: readonly OrganizedPage[]): Promise<Uint8Array> {
  if (!layout.length) throw new Error('לא נשארו עמודים בקובץ');
  const src = await load(bytes);
  const out = await fresh();
  const copied = await out.copyPages(
    src,
    layout.map((l) => l.page - 1),
  );
  copied.forEach((page, i) => {
    const extra = ((layout[i].rotate % 360) + 360) % 360;
    if (extra) page.setRotation(degrees((page.getRotation().angle + extra) % 360));
    out.addPage(page);
  });
  return out.save({ useObjectStreams: true });
}

/** Turns the given pages (1-based) clockwise; everything else in the file stays as it is. */
export async function rotatePages(bytes: Bytes, pages: readonly number[], turn: number): Promise<Uint8Array> {
  const doc = await load(bytes);
  for (const n of new Set(pages)) {
    const page = doc.getPage(n - 1);
    page.setRotation(degrees((((page.getRotation().angle + turn) % 360) + 360) % 360));
  }
  return doc.save({ useObjectStreams: true });
}

/**
 * Lossless compression: rebuilds the file with only the objects its pages use and packs them into
 * compressed object streams. Drawings (vector) keep their full quality; scanned images are not
 * re-encoded, so a scan-heavy file may shrink little. `smaller` is false when nothing was gained
 * (the caller then keeps the original).
 */
export async function compressPdf(bytes: Bytes): Promise<{ bytes: Uint8Array; before: number; after: number; smaller: boolean }> {
  const before = bytes.byteLength;
  const src = await load(bytes);
  const out = await fresh();
  for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  const packed = await out.save({ useObjectStreams: true });
  return { bytes: packed, before, after: packed.byteLength, smaller: packed.byteLength < before };
}

/**
 * Parses "1-3, 5, 8-" style page lists (1-based) against a page count. Returns the pages in the
 * typed order (duplicates kept once), or an error text.
 */
export function parsePageList(text: string, count: number): { ok: true; pages: number[] } | { ok: false; error: string } {
  const pages: number[] = [];
  const seen = new Set<number>();
  const parts = text
    .split(/[,،;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return { ok: false, error: 'כתבו עמודים, למשל 1-3, 5' };
  for (const part of parts) {
    const m = /^(\d+)?\s*[-–]\s*(\d+)?$/.exec(part);
    let from: number;
    let to: number;
    if (m && (m[1] || m[2])) {
      from = m[1] ? Number(m[1]) : 1;
      to = m[2] ? Number(m[2]) : count;
    } else if (/^\d+$/.test(part)) {
      from = to = Number(part);
    } else {
      return { ok: false, error: `לא הבנתי את „${part}”` };
    }
    if (from < 1 || to < 1 || from > count || to > count) return { ok: false, error: `בקובץ יש ${count} עמודים` };
    const step = from <= to ? 1 : -1;
    for (let p = from; p !== to + step; p += step) {
      if (!seen.has(p)) {
        seen.add(p);
        pages.push(p);
      }
    }
  }
  return { ok: true, pages };
}

/** Splits page lists into groups: one group per comma-separated part ("1-3, 4-6" → two files). */
export function parseRanges(text: string, count: number): { ok: true; groups: number[][] } | { ok: false; error: string } {
  const groups: number[][] = [];
  for (const part of text.split(/[,،;]/).map((p) => p.trim()).filter(Boolean)) {
    const r = parsePageList(part, count);
    if (!r.ok) return r;
    groups.push(r.pages);
  }
  if (!groups.length) return { ok: false, error: 'כתבו טווחים, למשל 1-3, 4-6' };
  return { ok: true, groups };
}

/** "file.pdf" → "file-<suffix>.pdf" */
export function derivedName(name: string, suffix: string): string {
  const base = name.replace(/\.pdf$/i, '') || 'מסמך';
  return `${base}-${suffix}.pdf`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
