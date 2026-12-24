/** Note numbers of the open files, in the pages panel's display order (see core/noteNumbers.ts). */
import { useMemo } from 'react';
import { numberNotes, type NotePage } from '../core/noteNumbers';
import { locatePage } from '../core/workspaceMap';
import { persistentMeasurements } from '../core/tempMeasurements';
import type { WorkspaceDoc } from '../core/types';
import { displayOrder, useDisplayOrder } from './pageOrder';
import { useViewer } from './store';

const notePages = (docs: readonly WorkspaceDoc[], order: readonly number[]): NotePage[] =>
  order.map((globalPage) => ({ globalPage, docId: locatePage(docs, globalPage)?.docId ?? '' }));

export function noteNumbers(): Map<string, number> {
  const s = useViewer.getState();
  return numberNotes({ pages: notePages(s.docs, displayOrder()), measurements: persistentMeasurements(s.measurements) });
}

export function useNoteNumbers(): Map<string, number> {
  const docs = useViewer((s) => s.docs);
  const measurements = useViewer((s) => s.measurements);
  const order = useDisplayOrder();
  return useMemo(() => numberNotes({ pages: notePages(docs, order), measurements: persistentMeasurements(measurements) }), [docs, order, measurements]);
}
