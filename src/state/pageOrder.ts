/** The pages panel's display order (see core/pageOrder.ts). Also used by the PDF export. */
import { useMemo } from 'react';
import { create } from 'zustand';
import { orderDocs } from './docTabs';
import { useViewer } from './store';
import { markEdited } from './history';
import { orderedDocs, useTabOrder } from './tabOrder';
import { displayPages, keysOf, movePage } from '../core/pageOrder';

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
