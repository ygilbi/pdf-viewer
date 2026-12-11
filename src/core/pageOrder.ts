/**
 * Display order of the pages in the "דפים" panel, as the user dragged them — also across files.
 * Display only: measurements, calibrations and page names stay on their global page numbers and
 * the PDFs are not changed. The PDF export copies the pages in this order.
 *
 * The order is kept as stable keys ("docId:localPage"), so closing a file (which shifts the global
 * page numbers of the files after it) does not scramble it.
 */
import type { WorkspaceDoc } from './types';

type DocLike = Pick<WorkspaceDoc, 'id' | 'pageOffset' | 'numPages'>;

export const pageKey = (docId: string, local: number) => `${docId}:${local}`;

/** Global pages in display order: `custom` keys that still exist, then the rest by file (in `docs` order). */
export function displayPages(docs: readonly DocLike[], custom: readonly string[]): number[] {
  const byKey = new Map<string, number>();
  for (const d of docs) for (let k = 1; k <= d.numPages; k++) byKey.set(pageKey(d.id, k), d.pageOffset + k);
  const out: number[] = [];
  const seen = new Set<number>();
  for (const key of custom) {
    const g = byKey.get(key);
    if (g !== undefined && !seen.has(g)) {
      out.push(g);
      seen.add(g);
    }
  }
  for (const d of docs) for (let k = 1; k <= d.numPages; k++) if (!seen.has(d.pageOffset + k)) out.push(d.pageOffset + k);
  return out;
}

/** Keys for a list of global pages. */
export function keysOf(docs: readonly DocLike[], pages: readonly number[]): string[] {
  const out: string[] = [];
  for (const g of pages) {
    const d = docs.find((x) => g > x.pageOffset && g <= x.pageOffset + x.numPages);
    if (d) out.push(pageKey(d.id, g - d.pageOffset));
  }
  return out;
}

/** `order` (global pages) with `from` moved next to `to` (before it, or after it when `after`). */
export function movePage(order: readonly number[], from: number, to: number, after: boolean): number[] {
  if (from === to || !order.includes(from) || !order.includes(to)) return [...order];
  const rest = order.filter((p) => p !== from);
  const i = rest.indexOf(to) + (after ? 1 : 0);
  return [...rest.slice(0, i), from, ...rest.slice(i)];
}

/** Sorts global pages by their place in `order` (pages missing from it go last, ascending). */
export function sortByOrder(pages: Iterable<number>, order: readonly number[]): number[] {
  const rank = new Map(order.map((p, i) => [p, i]));
  return [...new Set(pages)].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a - b);
}
