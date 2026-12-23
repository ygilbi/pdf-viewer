/**
 * Count-marker selection (Shift+click on the drawing) and the copy / paste clipboard.
 * The clipboard lives in localStorage, so a copy made on the ground floor can be pasted into
 * floors A–E opened in the same window (tabs, or pages of one PDF) or opened later on their own.
 */
import { create } from 'zustand';
import { useViewer } from './store';
import { historyGroup } from './history';
import { newId } from '../core/measurementEngine';
import { buildClipItems, isCopyable, clipMarkerCount, deleteSelectionPlan, parseClip, planPaste, selectionCount, type MarkerClip, type MarkerSelection } from '../core/markerClipboard';

const STORAGE_KEY = 'pdf-viewer:marker-clipboard';

function loadClip(): MarkerClip | null {
  try {
    return parseClip(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveClip(c: MarkerClip): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    /* private mode / full: the clipboard still works in this tab */
  }
}

export type ClipDialog = 'copy' | 'paste' | null;

interface MarkerClipState {
  /** Selected markers on the current page (measurement id → point indices). */
  sel: MarkerSelection;
  /** Whole shapes (areas, lengths, notes…) picked on the current page (Shift + selection box). */
  whole: string[];
  clip: MarkerClip | null;
  dialog: ClipDialog;
  /** Short result line ("הועתקו…" / "הודבקו…"), cleared after a few seconds. */
  notice: string | null;
  toggleMarker(id: string, index: number): void;
  /** Adds / removes one whole shape (Shift/Ctrl+click). */
  toggleWhole(id: string): void;
  /** Adds a selection-box result to the selection. */
  addToSelection(markers: MarkerSelection, whole: string[]): void;
  clearSelection(): void;
  openDialog(d: ClipDialog): void;
  setNotice(text: string | null): void;
  /** Reloads the clipboard from storage (another tab / window may have copied). */
  refreshClip(): void;
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

export const useMarkerClip = create<MarkerClipState>((set) => ({
  sel: {},
  whole: [],
  clip: loadClip(),
  dialog: null,
  notice: null,
  toggleMarker: (id, index) =>
    set((s) => {
      const cur = s.sel[id] ?? [];
      const next = cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index];
      const sel = { ...s.sel };
      if (next.length) sel[id] = next;
      else delete sel[id];
      return { sel };
    }),
  toggleWhole: (id) => set((s) => ({ whole: s.whole.includes(id) ? s.whole.filter((w) => w !== id) : [...s.whole, id] })),
  addToSelection: (markers, whole) =>
    set((s) => {
      const sel = { ...s.sel };
      for (const [id, idx] of Object.entries(markers)) sel[id] = [...new Set([...(sel[id] ?? []), ...idx])];
      return { sel, whole: [...new Set([...s.whole, ...whole])] };
    }),
  clearSelection: () => set((s) => (Object.keys(s.sel).length || s.whole.length ? { sel: {}, whole: [] } : {})),
  openDialog: (dialog) => set({ dialog, ...(dialog === 'paste' ? { clip: loadClip() } : {}) }),
  setNotice: (notice) => {
    clearTimeout(noticeTimer);
    set({ notice });
    if (notice) noticeTimer = setTimeout(() => set({ notice: null }), 6000);
  },
  refreshClip: () => set({ clip: loadClip() }),
}));

/** Markers currently selected on the drawing (indices that still exist). */
export function selectedMarkerCount(): number {
  const v = useViewer.getState();
  const st = useMarkerClip.getState();
  const onPage = v.measurements.filter((m) => m.page === v.currentPage);
  return selectionCount(st.sel, onPage) + st.whole.filter((id) => onPage.some((m) => m.id === id)).length;
}

/** Deletes everything selected on the page on screen, as one undo step. Returns how many marks went. */
export function deleteSelected(): number {
  const v = useViewer.getState();
  const st = useMarkerClip.getState();
  const plan = deleteSelectionPlan(v.measurements, v.currentPage, st.sel, st.whole);
  if (!plan.count) return 0;
  st.clearSelection(); // first: the picked indices no longer fit once markers are gone
  if (v.selectedId) v.select(null);
  historyGroup(() => {
    for (const id of plan.remove) useViewer.getState().removeMeasurement(id);
    for (const [id, points] of Object.entries(plan.update)) useViewer.getState().updateMeasurement(id, { points });
  });
  st.setNotice(`${plan.count === 1 ? 'נמחק סימון אחד' : `נמחקו ${plan.count} סימונים`} · Ctrl+Z לביטול`);
  return plan.count;
}

/** Copies whole count groups (`itemIds`) and/or the selected markers of the current page. Returns the number of markers copied. */
export function copyMarkers(itemIds: string[], withSelection = true): number {
  const v = useViewer.getState();
  const st = useMarkerClip.getState();
  const items = buildClipItems(v.measurements, v.currentPage, withSelection ? [...itemIds, ...st.whole] : itemIds, withSelection ? st.sel : {});
  if (!items.length) return 0;
  const doc = v.docs.find((d) => v.currentPage > d.pageOffset && v.currentPage <= d.pageOffset + d.numPages);
  const clip: MarkerClip = { v: 1, items, from: { page: doc ? v.currentPage - doc.pageOffset : v.currentPage, docName: doc?.name }, at: Date.now() };
  saveClip(clip);
  const n = clipMarkerCount(clip);
  useMarkerClip.setState({ clip, dialog: null });
  st.setNotice(`הועתקו ${n} רכיבים. עבור לקומה אחרת ולחץ Ctrl+V (Ctrl+Shift+V לבחירת כמה עמודים).`);
  return n;
}

/**
 * Ctrl+C on the drawing: copies the Shift+click-picked markers, else the selected count item,
 * else opens the copy dialog (when the page has count items). Returns false when there is nothing to copy.
 */
export function quickCopyMarkers(): boolean {
  const v = useViewer.getState();
  if (selectedMarkerCount() > 0) return copyMarkers([]) > 0;
  const m = v.selectedId ? v.measurements.find((x) => x.id === v.selectedId && x.page === v.currentPage) : undefined;
  if (m && isCopyable(m)) return copyMarkers([m.id], false) > 0;
  if (!v.measurements.some((x) => x.page === v.currentPage && isCopyable(x))) return false;
  useMarkerClip.getState().openDialog('copy');
  return true;
}

/** Ctrl+V: pastes straight onto the page on screen (Ctrl+Shift+V picks several pages). */
export function pasteHere(): boolean {
  if (!useMarkerClip.getState().clip) return false;
  pasteMarkers([useViewer.getState().currentPage]);
  return true;
}

/** Pastes the clipboard "in place" onto each of `pages` (global page numbers), as one undo step. */
export function pasteMarkers(pages: number[]): { placed: number; skipped: number; pages: number } {
  const clip = useMarkerClip.getState().clip;
  const result = { placed: 0, skipped: 0, pages: 0 };
  if (!clip || !pages.length) return result;
  const here = useViewer.getState().currentPage;
  let pickedHere: { markers: MarkerSelection; whole: string[] } | null = null;
  historyGroup(() => {
    for (const page of pages) {
      const v = useViewer.getState();
      const plan = planPaste(clip.items, page, v.measurements, v.pageSizes[page - 1], newId);
      for (const m of plan.add) v.addMeasurement(m);
      for (const e of plan.extend) v.updateMeasurement(e.id, { points: e.points });
      if (page === here) pickedHere = plan.picked;
      result.placed += plan.placed;
      result.skipped += plan.skipped;
      if (plan.placed) result.pages++;
    }
  });
  const v = useViewer.getState();
  if (v.selectedId) v.select(null); // addMeasurement selects the new group; leave the drawing calm
  // What landed on the page on screen stays picked: drag it to fit a floor plan that is a bit off.
  const picked = pickedHere as { markers: MarkerSelection; whole: string[] } | null;
  if (picked) useMarkerClip.setState({ sel: picked.markers, whole: picked.whole });
  const skip = result.skipped ? ` · ${result.skipped} דולגו (כבר קיימים במקום או מחוץ לדף)` : '';
  const drag = picked && result.placed ? ' · נבחרו: גרור להזזה' : '';
  const where = result.pages === 1 ? 'בעמוד אחד' : `ב-${result.pages} עמודים`;
  useMarkerClip.getState().setNotice(result.placed ? `הודבקו ${result.placed} רכיבים ${where}${skip}${drag} · Ctrl+Z לביטול` : `לא הודבק דבר${skip}`);
  useMarkerClip.setState({ dialog: null });
  return result;
}

// Keep the selection to the page it was made on, and drop indices of removed markers.
let lastPage = useViewer.getState().currentPage;
useViewer.subscribe((s) => {
  const st = useMarkerClip.getState();
  if (s.currentPage !== lastPage) {
    lastPage = s.currentPage;
    st.clearSelection();
    return;
  }
  if (st.whole.some((id) => !s.measurements.some((m) => m.id === id))) useMarkerClip.setState({ whole: st.whole.filter((id) => s.measurements.some((m) => m.id === id)) });
  const ids = Object.keys(st.sel);
  if (!ids.length) return;
  let changed = false;
  const sel: MarkerSelection = {};
  for (const id of ids) {
    const m = s.measurements.find((x) => x.id === id);
    const keep = m ? st.sel[id].filter((i) => i < m.points.length) : [];
    if (keep.length !== st.sel[id].length) changed = true;
    if (keep.length) sel[id] = keep;
  }
  if (changed) useMarkerClip.setState({ sel });
});

// Another tab / window copied: pick it up.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) useMarkerClip.getState().refreshClip();
  });
}
