/**
 * Replacing a drawing file with the architect's updated version, keeping the work done on it.
 * Each OLD page either goes to a page of the new file (its marks, calibration and floor name move
 * there), stays as it is (the old page is appended to the new file), or is deleted with its marks.
 * Pure: page numbers here are LOCAL to the file (1..numPages).
 */
import type { AreaMeasurement, Calibration, PageSize } from './types';

export type OldPageFate =
  /** Goes to this page of the new file. */
  | { kind: 'to'; page: number }
  /** No page in the new file: keep the old page (drawing + marks + name) at the end. */
  | { kind: 'keep' }
  /** No page in the new file: delete it and its marks. */
  | { kind: 'delete' }
  /** No page in the new file and the user has not chosen yet. */
  | { kind: 'ask' };

export interface PagePairs {
  pairs: [number, number][];
  removed: number[];
}

/**
 * Starting choices: the same page numbers when the page counts match, else the content pairing
 * (version compare's matchPages); old pages without a counterpart wait for the user ('ask').
 */
export function defaultFates(oldCount: number, newCount: number, pairing?: PagePairs): OldPageFate[] {
  const out: OldPageFate[] = [];
  if (oldCount === newCount || !pairing) {
    for (let p = 1; p <= oldCount; p++) out.push(p <= newCount ? { kind: 'to', page: p } : { kind: 'ask' });
    return out;
  }
  const to = new Map(pairing.pairs.map(([o, n]) => [o, n]));
  for (let p = 1; p <= oldCount; p++) {
    const n = to.get(p);
    out.push(n ? { kind: 'to', page: n } : { kind: 'ask' });
  }
  return out;
}

export interface ReplacePlan {
  /** Old local page → final local page (null = deleted). */
  map: (number | null)[];
  /** Old pages appended after the new file's pages, in order. */
  keptOld: number[];
  /** Pages of the final file. */
  finalCount: number;
  /** New pages two old pages point at (must be fixed before replacing). */
  conflicts: number[];
  /** Old pages still waiting for a choice. */
  undecided: number[];
}

/** `fates[i]` is the fate of old page i + 1. */
export function planReplace(fates: readonly OldPageFate[], newCount: number): ReplacePlan {
  const keptOld: number[] = [];
  const map: (number | null)[] = [];
  const used = new Map<number, number>();
  const conflicts = new Set<number>();
  const undecided: number[] = [];
  fates.forEach((f, i) => {
    const old = i + 1;
    if (f.kind === 'to') {
      if (used.has(f.page)) conflicts.add(f.page);
      used.set(f.page, old);
      map.push(f.page);
    } else if (f.kind === 'keep') {
      keptOld.push(old);
      map.push(newCount + keptOld.length);
    } else {
      if (f.kind === 'ask') undecided.push(old);
      map.push(null);
    }
  });
  return { map, keptOld, finalCount: newCount + keptOld.length, conflicts: [...conflicts].sort((a, b) => a - b), undecided };
}

export interface DocData {
  measurements: AreaMeasurement[];
  calibrations: Record<number, Calibration>;
  pageNames?: Record<number, string>;
}

/** The file's work (LOCAL pages) moved onto the final file's pages; deleted pages lose theirs. */
export function remapDocData(data: DocData, plan: { readonly map: readonly (number | null)[] }): DocData {
  const to = (p: number) => plan.map[p - 1] ?? null;
  const measurements: AreaMeasurement[] = [];
  for (const m of data.measurements) {
    const p = to(m.page);
    if (p !== null) measurements.push({ ...m, page: p });
  }
  const calibrations: Record<number, Calibration> = {};
  for (const [k, c] of Object.entries(data.calibrations)) {
    const p = to(Number(k));
    if (p !== null) calibrations[p] = c;
  }
  let pageNames: Record<number, string> | undefined;
  for (const [k, name] of Object.entries(data.pageNames ?? {})) {
    const p = to(Number(k));
    if (p !== null && name) (pageNames ??= {})[p] = name;
  }
  return { measurements, calibrations, ...(pageNames ? { pageNames } : {}) };
}

/** Page order keys of the replaced file ("docId:local") moved to the new file's id and pages. */
export function remapOrderKeys(keys: readonly string[], oldId: string, newId: string, plan: { readonly map: readonly (number | null)[] }): string[] {
  const out: string[] = [];
  for (const k of keys) {
    const at = k.lastIndexOf(':');
    if (k.slice(0, at) !== oldId) {
      out.push(k);
      continue;
    }
    const p = plan.map[Number(k.slice(at + 1)) - 1];
    if (p != null) out.push(`${newId}:${p}`);
  }
  return out;
}

/** Old pages moving to a new page of a different size (marks may need aligning). */
export function sizeChanges(oldSizes: readonly PageSize[], newSizes: readonly PageSize[], fates: readonly OldPageFate[], tolerance = 0.5): number[] {
  const out: number[] = [];
  fates.forEach((f, i) => {
    if (f.kind !== 'to') return;
    const a = oldSizes[i];
    const b = newSizes[f.page - 1];
    if (a && b && (Math.abs(a.width - b.width) > tolerance || Math.abs(a.height - b.height) > tolerance)) out.push(i + 1);
  });
  return out;
}

/**
 * Inserting `added` pages into a file of `count` pages after its local page `after` (0 = before
 * the first): old local → new local, and the new pages' local numbers.
 */
export function insertPlan(count: number, after: number, added: number): { map: number[]; inserted: number[] } {
  const at = Math.max(0, Math.min(count, Math.floor(after)));
  const map = Array.from({ length: count }, (_, i) => (i + 1 <= at ? i + 1 : i + 1 + added));
  const inserted = Array.from({ length: added }, (_, i) => at + 1 + i);
  return { map, inserted };
}

/**
 * Page order keys after an insertion: the old file's keys move to the new file (see remapOrderKeys)
 * and, when a custom order exists, the new pages follow the page they were inserted after.
 */
export function insertOrderKeys(keys: readonly string[], oldId: string, newId: string, plan: { map: readonly number[]; inserted: readonly number[] }, afterNew: number): string[] {
  const out = remapOrderKeys(keys, oldId, newId, plan);
  if (!out.length) return out;
  const added = plan.inserted.map((p) => `${newId}:${p}`);
  const i = out.indexOf(`${newId}:${afterNew}`);
  if (i < 0) {
    // inserted before the file's first page: in front of its first listed page
    const first = out.findIndex((k) => k.startsWith(`${newId}:`));
    out.splice(first < 0 ? out.length : first, 0, ...added);
  } else out.splice(i + 1, 0, ...added);
  return out;
}

/** Deleting local page(s) `pages` of a file of `count` pages: old local → new local (null = deleted), and the kept pages. */
export function deletePlan(count: number, pages: number | readonly number[]): { map: (number | null)[]; kept: number[] } {
  const gone = new Set(typeof pages === 'number' ? [pages] : pages);
  let next = 0;
  const map = Array.from({ length: count }, (_, i) => (gone.has(i + 1) ? null : ++next));
  return { map, kept: map.flatMap((m, i) => (m === null ? [] : [i + 1])) };
}
