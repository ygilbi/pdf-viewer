/** Saving / opening project files (.apdf) in the app. See projectFile.ts for the format. */
import { useViewer } from '../state/store';
import { orderedDocs } from '../state/tabOrder';
import { docBytes } from '../export/sources';
import { downloadBlob } from '../components/ui/util';
import { fingerprintFile, readStoredRecord, writeStoredRecord } from '../state/persistence';
import { persistentMeasurements } from '../core/tempMeasurements';
import { PROJECT_EXT, PROJECT_MIME, buildManifest, packProject, unpackProject } from './projectFile';

type FileHandle = { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> };

export function projectFileName(name: string): string {
  const base = (name || 'פרויקט').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().replace(/\.(apdf|pdf|csv|xlsx)$/i, '');
  return (base || 'פרויקט') + PROJECT_EXT;
}

/**
 * Asks where to save (when `usePicker`), then writes the project. Call it straight from the click,
 * so the browser's save picker still has the user activation.
 */
export async function saveProject(name: string, usePicker: boolean, onProgress: (text: string) => void = () => {}): Promise<{ blob: Blob; fileName: string; how: 'picker' | 'download' }> {
  const fileName = projectFileName(name);
  const picker = (window as unknown as { showSaveFilePicker?(o: unknown): Promise<FileHandle> }).showSaveFilePicker;
  let handle: FileHandle | null = null;
  if (usePicker && typeof picker === 'function') {
    try {
      handle = await picker.call(window, { suggestedName: fileName, types: [{ description: 'פרויקט Advanced PDF', accept: { [PROJECT_MIME]: [PROJECT_EXT] } }] });
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') throw e;
      handle = null; // no picker here → download
    }
  }
  const s = useViewer.getState();
  const docs = orderedDocs(s.docs);
  onProgress('אוסף את הקבצים…');
  const pdfs = await Promise.all(docs.map((d) => docBytes(d.id)));
  onProgress('אורז…');
  const blob = await packProject(buildManifest(docs, s.measurements, s.calibrations, s.categories), pdfs);
  if (handle) {
    try {
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return { blob, fileName, how: 'picker' };
    } catch (e) {
      console.warn('[project] writing via the save picker failed, downloading instead', e);
    }
  }
  downloadBlob(blob, fileName);
  return { blob, fileName, how: 'download' };
}

/**
 * Opens a project file: stores each PDF's data, then opens the PDFs (in the saved tab order).
 * Data already kept on this device for the same PDF is replaced — after asking, when it differs.
 */
export async function openProject(file: File, addFiles: (files: File[]) => void): Promise<boolean> {
  const { manifest, files } = await unpackProject(file);
  const fps = await Promise.all(files.map((f) => fingerprintFile(f)));
  const differs: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const old = await readStoredRecord(fps[i]).catch(() => undefined);
    const oldMs = old ? persistentMeasurements(old.measurements ?? []) : [];
    if (oldMs.length && JSON.stringify(oldMs) !== JSON.stringify(manifest.docs[i].measurements)) differs.push(files[i].name);
  }
  if (
    differs.length &&
    !window.confirm(
      `במכשיר הזה כבר שמורה עבודה על ${differs.length === 1 ? `הקובץ "${differs[0]}"` : `${differs.length} מהקבצים (${differs.join(', ')})`}.\n` +
        'פתיחת הפרויקט תחליף אותה בתוכן שבפרויקט. להמשיך?',
    )
  )
    return false;
  try {
    for (let i = 0; i < files.length; i++) {
      const d = manifest.docs[i];
      await writeStoredRecord({
        fingerprint: fps[i],
        fileName: files[i].name,
        updatedAt: Date.now(),
        measurements: d.measurements,
        calibrations: d.calibrations,
        categories: manifest.categories,
        ...(d.pageNames ? { pageNames: d.pageNames } : {}),
      });
    }
  } catch (e) {
    console.warn('[project] storing the project data failed', e);
    throw new Error('לא ניתן לשמור את נתוני הפרויקט בדפדפן (ייתכן שהאחסון חסום או במצב גלישה פרטית)');
  }
  addFiles(files);
  return true;
}
