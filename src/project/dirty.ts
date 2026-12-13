/**
 * Unsaved changes: user edits since the project was last saved (state/history editVersion).
 * The browser asks before leaving the page; the desktop app's window asks שמור / אל תשמור / ביטול.
 */
import { create } from 'zustand';
import { getEditVersion, onEdit } from '../state/history';
import { useViewer } from '../state/store';
import { getDesktop } from '../desktop/bridge';
import { clearProjectTarget } from './saveTarget';

let savedVersion = getEditVersion();
export const useDirty = create<{ dirty: boolean }>(() => ({ dirty: false }));

function update() {
  const dirty = useViewer.getState().docs.length > 0 && getEditVersion() !== savedVersion;
  if (dirty !== useDirty.getState().dirty) {
    useDirty.setState({ dirty });
    getDesktop()?.setDirty?.(dirty);
  }
}

/** The work as it is now is saved (after a save, or when a project was just opened). */
export function markSaved(): void {
  savedVersion = getEditVersion();
  update();
}

export const isDirty = (): boolean => useDirty.getState().dirty;

let started = false;
/** Once, at startup. */
export function initUnsavedGuard(): () => void {
  if (started) return () => {};
  started = true;
  const offEdit = onEdit(update);
  // All files closed: nothing left to save, and the next work is a new project.
  const offDocs = useViewer.subscribe((s, prev) => {
    if (s.docs.length === 0 && prev.docs.length > 0) {
      clearProjectTarget();
      markSaved();
    } else if (prev.docs.length === 0 && s.docs.length > 0) {
      // A new workspace (its reset of the data is not an edit): after the action's own bookkeeping.
      queueMicrotask(markSaved);
    }
  });
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    // The desktop app asks with its own dialog (main.cjs); a browser shows its standard question.
    if (!isDirty() || getDesktop()?.setDirty) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  return () => {
    offEdit();
    offDocs();
    window.removeEventListener('beforeunload', onBeforeUnload);
    started = false;
  };
}
