/**
 * Note numbers: 1..n in EACH file, over all its pages in the given (display) order, then in the
 * order the notes were added. One source for the pins on screen, the bubble and every export.
 */
import { KIND_LABEL_PREFIX } from './measurementEngine';
import type { AreaMeasurement } from './types';

export interface NotePage {
  globalPage: number;
  docId: string;
  localPage?: number;
}

export function numberNotes(input: { pages: readonly NotePage[]; measurements: readonly AreaMeasurement[] }): Map<string, number> {
  const byPage = new Map<number, string[]>();
  for (const m of input.measurements) {
    if (m.kind !== 'note') continue;
    const list = byPage.get(m.page);
    if (list) list.push(m.id);
    else byPage.set(m.page, [m.id]);
  }
  const last = new Map<string, number>();
  const out = new Map<string, number>();
  for (const p of input.pages) {
    for (const id of byPage.get(p.globalPage) ?? []) {
      const n = (last.get(p.docId) ?? 0) + 1;
      last.set(p.docId, n);
      out.set(id, n);
    }
  }
  return out;
}

const AUTO_LABEL = new RegExp(`^${KIND_LABEL_PREFIX.note}(\\s*\\d+)?$`);

/** A note's title: "הערה 3" with its number in the file; a label the user typed is kept. */
export function noteTitle(label: string, no: number | undefined): string {
  return no !== undefined && AUTO_LABEL.test(label.trim()) ? `${KIND_LABEL_PREFIX.note} ${no}` : label;
}
