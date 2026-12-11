import { useViewer } from '../../state/store';
import { useUi } from '../../state/uiStore';
import { displayLabel } from '../../core/measurementEngine';
import { SelectionItemName } from './SelectionItemName';

/**
 * "🗑 מחק …" for the selected element (edit mode): a measurement, markup, signature or the page's
 * calibration line. Phones have no Delete key, so without it nothing selected could be deleted there.
 * Undo (Ctrl+Z / ↶) brings it back.
 */
export function SelectionDeleteButton() {
  const editMode = useUi((s) => s.editMode);
  // Primitive selector (a fresh object per call would re-render forever under useSyncExternalStore).
  const label = useViewer((s) => {
    if (s.draft.length) return null;
    if (s.selectedCalibration != null && s.selectedCalibration === s.currentPage && s.calibrations[s.currentPage]) return 'קו הכיול';
    if (!s.selectedId || s.tool === 'count') return null; // count tool: the selected group is being marked ("סיום")
    const m = s.measurements.find((x) => x.id === s.selectedId && x.page === s.currentPage);
    return m ? displayLabel(m) || 'הפריט' : null;
  });
  const selId = useViewer((s) => (s.draft.length || s.tool === 'count' ? null : s.selectedId));
  if (!editMode || !label) return null;
  const isCal = label === 'קו הכיול';
  const del = () => {
    const s = useViewer.getState();
    if (isCal && s.selectedCalibration != null) s.removeCalibration(s.selectedCalibration);
    else if (s.selectedId) s.removeMeasurement(s.selectedId);
  };
  return (
    <div className="pointer-events-none flex flex-wrap justify-center gap-2" data-viewer-ui>
      {!isCal && selId && <SelectionItemName id={selId} />}
      <button
        type="button"
        dir="rtl"
        onClick={del}
        data-testid="selection-delete"
        title={`מחק את ${label} (Delete · Ctrl+Z לביטול)`}
        className="pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-black/40 ring-2 ring-white/80 transition hover:bg-red-500 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-400 active:scale-95"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        </svg>
        <span className="truncate">מחק {isCal ? 'קו כיול' : label}</span>
      </button>
    </div>
  );
}
