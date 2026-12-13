/** The pages panel's display order (see core/pageOrder.ts). Also used by the PDF export. */
import { useMemo } from 'react';
import { create } from 'zustand';
import { orderDocs } from './docTabs';
import { useViewer } from './store';
import { markEdited } from './history';
import { orderedDocs, useTabOrder } from './tabOrder';
import { displayPages, keysOf, movePage, pageKey } from '../core/pageOrder';

export const usePageOrder = create<{ keys: string[] }>(() => ({ keys: [] }));

/** Global pages in display order (files in tab order unless pages were dragged). */
export function displayOrder(): number[] {
  return displayPages(orderedDocs(), usePageOrder.getState().keys);
}

/** React: the display order. */
export function useDisplayOrder(): number[] {
  const docs = useViewer((s) => s.docs);
  const tabs = useTabOrder((s) => s.order);
  const keys = usePageOrder((s) => s.keys);
  return useMemo(() => displayPages(orderDocs(docs, tabs), keys), [docs, tabs, keys]);
}

/** Drag a page next to another one in the pages panel. */
export function movePageTo(from: number, to: number, after: boolean): void {
  const order = movePage(displayOrder(), from, to, after);
  usePageOrder.setState({ keys: keysOf(orderedDocs(), order) });
  markEdited();
}

/** Back to the files' own order. */
export function resetPageOrder(): void {
  if (usePageOrder.getState().keys.length) markEdited();
  usePageOrder.setState({ keys: [] });
}

/**
 * A project file's saved page order ([file index, local page]) once its files are open: the files
 * are matched by name among the docs that were not open before (`before`). Gives up after a minute.
 */
export function restorePageOrderOnOpen(before: ReadonlySet<string>, names: readonly string[], order: readonly [number, number][]): void {
  const apply = (docs: ReturnType<typeof useViewer.getState>['docs']): boolean => {
    const fresh = docs.filter((d) => !before.has(d.id));
    const used = new Set<string>();
    const ids: string[] = [];
    for (const n of names) {
      const d = fresh.find((x) => x.name === n && !used.has(x.id));
      if (!d) return false;
      used.add(d.id);
      ids.push(d.id);
    }
    usePageOrder.setState({ keys: order.filter(([i]) => i < ids.length).map(([i, p]) => pageKey(ids[i], p)) });
    return true;
  };
  if (apply(useViewer.getState().docs)) return;
  const stop = useViewer.subscribe((s, prev) => {
    if (s.docs !== prev.docs && apply(s.docs)) done();
  });
  const timer = setTimeout(() => stop(), 60_000);
  const done = () => {
    stop();
    clearTimeout(timer);
  };
}
