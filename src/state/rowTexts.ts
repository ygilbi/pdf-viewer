/** Per-file page and note numbers for the measurement tables (CSV, Excel, clipboard). */
import { noteTitle } from '../core/noteNumbers';
import { pageNoText } from '../core/pageNames';
import type { RowTexts } from '../core/measurementEngine';
import { noteNumbers } from './noteNumbers';
import { useViewer } from './store';

export function rowTexts(): Required<RowTexts> {
  const docs = useViewer.getState().docs;
  const numbers = noteNumbers();
  return {
    page: (p) => pageNoText(docs, p),
    noteNo: (m) => numbers.get(m.id),
    noteLabel: (m) => noteTitle(m.label, numbers.get(m.id)),
  };
}
