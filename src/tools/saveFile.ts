/**
 * Saving a tool's result under a name the user picks — the same three routes as "שמור בשם":
 * desktop app (native Save dialog), browsers with showSaveFilePicker, else a download.
 * `chooseTarget` must be called straight from the click (the picker needs the user activation);
 * the file is built afterwards and written with `writeTarget`.
 */
import { getDesktop } from '../desktop/bridge';
import { downloadBlob } from '../components/ui/util';

type FileHandle = { name?: string; createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> };
type PickerWindow = { showSaveFilePicker?(o: unknown): Promise<FileHandle> };

export type SaveTarget =
  | { kind: 'desktop'; token: string; name: string }
  | { kind: 'picker'; handle: FileHandle; name: string }
  | { kind: 'download'; name: string };

const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

/** Where to save; null when the user cancelled. */
export function chooseTarget(suggested: string, kind: 'pdf' | 'zip' = 'pdf'): Promise<SaveTarget | null> {
  const desktop = getDesktop();
  const picker = (window as unknown as PickerWindow).showSaveFilePicker;
  // The desktop Save dialog is PDF-only; a ZIP goes to the downloads folder there.
  if (kind === 'pdf' && desktop?.saveAsChoose && desktop.saveAsWrite) {
    return desktop.saveAsChoose(suggested).then((t) => (t ? { kind: 'desktop', token: t.token, name: t.name } : null));
  }
  if (typeof picker === 'function') {
    const types =
      kind === 'pdf'
        ? [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }]
        : [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }];
    return picker.call(window, { suggestedName: suggested, types }).then(
      (handle): SaveTarget => ({ kind: 'picker', handle, name: handle.name || suggested }),
      (e): SaveTarget | null => (isAbort(e) ? null : { kind: 'download', name: suggested }),
    );
  }
  return Promise.resolve({ kind: 'download', name: suggested });
}

export async function writeTarget(target: SaveTarget, blob: Blob): Promise<void> {
  if (target.kind === 'desktop') {
    await getDesktop()!.saveAsWrite!(target.token, await blob.arrayBuffer());
    return;
  }
  if (target.kind === 'picker') {
    try {
      const w = await target.handle.createWritable();
      await w.write(blob);
      await w.close();
      return;
    } catch {
      /* fall back to a download below */
    }
  }
  downloadBlob(blob, target.name);
}
