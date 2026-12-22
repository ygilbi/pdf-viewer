/**
 * Link markups keep their target as a GLOBAL page number. When files or pages move, the targets are
 * read as "file + local page" before the change and written back as global pages after it.
 */
import type { AreaMeasurement, WorkspaceDoc } from './types';

type DocPages = Pick<WorkspaceDoc, 'id' | 'numPages' | 'pageOffset'>;

export interface PageRef {
  docId: string;
  local: number;
}
/** Link id → its target (null = the target page no longer exists). */
export type LinkRefs = Map<string, PageRef | null>;

export function linkRefs(docs: readonly DocPages[], measurements: readonly AreaMeasurement[]): LinkRefs {
  const out: LinkRefs = new Map();
  for (const m of measurements) {
    const t = m.targetPage;
    if (!t) continue;
    const d = docs.find((x) => t > x.pageOffset && t <= x.pageOffset + x.numPages);
    if (d) out.set(m.id, { docId: d.id, local: t - d.pageOffset });
  }
  return out;
}

/** The refs after file `oldId` became `newId` with its pages moved by `map` (old local → new local, null = gone). */
export function moveRefs(refs: LinkRefs, oldId: string, newId: string, map: readonly (number | null)[]): LinkRefs {
  const out: LinkRefs = new Map();
  for (const [id, r] of refs) {
    if (r?.docId !== oldId) out.set(id, r);
    else {
      const local = map[r.local - 1] ?? null;
      out.set(id, local ? { docId: newId, local } : null);
    }
  }
  return out;
}

/** Measurements with their link targets written from `refs` (links missing from `refs` are left alone). */
export function applyRefs(docs: readonly DocPages[], measurements: readonly AreaMeasurement[], refs: LinkRefs): AreaMeasurement[] {
  return measurements.map((m) => {
    if (!refs.has(m.id)) return m;
    const r = refs.get(m.id);
    const d = r ? docs.find((x) => x.id === r.docId) : undefined;
    const targetPage = r && d ? d.pageOffset + r.local : undefined;
    return targetPage === m.targetPage ? m : { ...m, targetPage };
  });
}
