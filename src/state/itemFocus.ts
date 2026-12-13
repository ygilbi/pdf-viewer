/**
 * Drawing ↔ items table: double-clicking a mark on the drawing opens the items table and points at
 * its row; clicking a row shows its marks on the drawing (see ItemsPanel goTo).
 */
import { create } from 'zustand';
import { useUi } from './uiStore';
import { itemsTableAvailable } from './editMode';

interface ItemFocusState {
  /** Measurement whose row should be scrolled to and flashed; `at` makes repeats re-trigger. */
  id: string | null;
  at: number;
}

export const useItemFocus = create<ItemFocusState>(() => ({ id: null, at: 0 }));

/** Opens the items table (edit mode) and asks it to show the row holding measurement `id`. */
export function focusItemRow(id: string): void {
  const ui = useUi.getState();
  if (!itemsTableAvailable(ui)) return;
  if (!ui.measurementsOpen) ui.setDrawerOpen('measurements', true);
  useItemFocus.setState({ id, at: Date.now() });
}
