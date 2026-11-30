import { create } from 'zustand';
import { useViewer } from './store';
import { kindOf } from '../core/measurementEngine';

/**
 * Counting flow (ספירה): the first tap of a new item places marker 1, then the item is MEASURED
 * once (two opposite corners / a drag over the window on the drawing) → its width × height go into
 * the items table; after that every tap marks another item of the same type, until Enter /
 * "סיום" / "+ פריט חדש". `measuringId` = the count group waiting for its measurement.
 *
 * The step starts for EVERY new item. On an uncalibrated page it cannot measure yet: the hint
 * offers "כייל עכשיו" (`calibrateFor`) — after the page is calibrated (manually or by applying a
 * detected scale) the count tool comes back with the same item in its measuring step.
 */
interface CountFlowState {
  measuringId: string | null;
  /** Count group to resume measuring once its page is calibrated. */
  resumeId: string | null;
  start(id: string): void;
  done(): void;
  /** Leave for the calibrate tool; come back to measure `id` when its page has a calibration. */
  calibrateFor(id: string): void;
}

export const useCountFlow = create<CountFlowState>((set) => ({
  measuringId: null,
  resumeId: null,
  start: (measuringId) => set({ measuringId, resumeId: null }),
  done: () => set({ measuringId: null }),
  calibrateFor: (id) => {
    set({ measuringId: null, resumeId: id });
    useViewer.getState().setTool('calibrate');
  },
}));

/**
 * Calibration done for the waiting item → back to the count tool, measuring it. Deferred a
 * microtask: the calibration prompt switches tools right after saving the calibration.
 * Leaving the calibrate tool without calibrating drops the resume.
 */
useViewer.subscribe((s, prev) => {
  const id = useCountFlow.getState().resumeId;
  if (!id) return;
  const g = s.measurements.find((x) => x.id === id);
  if (!g) return void useCountFlow.setState({ resumeId: null });
  if (s.calibrations[g.page] && !prev.calibrations[g.page]) {
    queueMicrotask(() => {
      if (useCountFlow.getState().resumeId !== id) return;
      const v = useViewer.getState();
      if (v.currentPage !== g.page) v.setPage(g.page);
      v.setTool('count');
      v.select(id);
      useCountFlow.getState().start(id);
    });
    return;
  }
  if (s.tool !== 'calibrate' && !s.calibrations[g.page]) useCountFlow.setState({ resumeId: null });
});

/** Leaving the count tool, or the group being deselected / deleted, ends the measuring step. */
useViewer.subscribe((s) => {
  const id = useCountFlow.getState().measuringId;
  if (!id) return;
  const m = s.measurements.find((x) => x.id === id);
  if (s.tool !== 'count' || s.selectedId !== id || !m || kindOf(m) !== 'count') useCountFlow.getState().done();
});
