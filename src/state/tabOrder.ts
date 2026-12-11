/**
 * The order of the file tabs, as the user dragged them (doc ids). Display only: page numbers,
 * measurements and the PDF stay in opening order, so nothing stored has to be renumbered.
 * A project file (.apdf) is written in this order, so reopening it keeps the tabs as arranged.
 */
import { create } from 'zustand';
import { useViewer } from './store';
import { moveTab, orderDocs } from './docTabs';
import type { WorkspaceDoc } from '../core/types';

export const useTabOrder = create<{ order: string[] }>(() => ({ order: [] }));

export function moveTabTo(fromId: string, toId: string, after: boolean): void {
  const docs = useViewer.getState().docs;
  useTabOrder.setState({ order: moveTab(docs, useTabOrder.getState().order, fromId, toId, after) });
}

/** Moves a tab one place (keyboard: Ctrl+Shift+PageUp / PageDown on the tab). */
export function nudgeTab(id: string, step: -1 | 1): void {
  const ordered = orderedDocs();
  const i = ordered.findIndex((d) => d.id === id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= ordered.length) return;
  moveTabTo(id, ordered[j].id, step > 0);
}

export function orderedDocs(docs: readonly WorkspaceDoc[] = useViewer.getState().docs): WorkspaceDoc[] {
  return orderDocs(docs, useTabOrder.getState().order);
}

/** React: the open docs in tab order. */
export function useOrderedDocs(): WorkspaceDoc[] {
  const docs = useViewer((s) => s.docs);
  const order = useTabOrder((s) => s.order);
  return orderDocs(docs, order);
}

// Forget closed files.
useViewer.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  const ids = new Set(s.docs.map((d) => d.id));
  const order = useTabOrder.getState().order;
  if (order.some((id) => !ids.has(id))) useTabOrder.setState({ order: order.filter((id) => ids.has(id)) });
});
