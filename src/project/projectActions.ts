/** Saving / opening project files (.apdf) in the app. See projectFile.ts for the format. */
import { useViewer } from '../state/store';
import { orderedDocs } from '../state/tabOrder';
import { restorePageOrderOnOpen, usePageOrder } from '../state/pageOrder';
import { docBytes } from '../export/sources';
import { downloadBlob } from '../components/ui/util';
import { fingerprintFile, readStoredRecord, writeStoredRecord } from '../state/persistence';
import { persistentMeasurements } from '../core/tempMeasurements';
import { PROJECT_EXT, PROJECT_MIME, attachPrevious, buildManifest, packProject, unpackProject } from './projectFile';
import { getPrevious, rememberPrevious } from '../replace/versions';
import { getDesktop } from '../desktop/bridge';
import { getEditVersion, markEdited } from '../state/history';
import { useFileQueue } from '../state/fileQueue';
import { markSaved } from './dirty';
import { clearProjectTarget, fileSaveTarget, setProjectTarget, useProject, type FileHandle, type SaveTarget } from './saveTarget';

export function projectFileName(name: string): string {
  const base = (name || 'פרויקט').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().replace(/\.(apdf|pdf|csv|xlsx)$/i, '');
  return (base || 'פרויקט') + PROJECT_EXT;
}

const abort = () => Object.assign(new Error('השמירה בוטלה'), { name: 'AbortError' });

/**
 * Saves the project. 'save' writes over the project that was opened / last saved when there is
 * one (desktop: its path; browser: its file handle); otherwise — and always for 'saveAs' — it asks
 * where (desktop: the native dialog; browser: the save picker, else a download).
 * Call it straight from the click, so the browser's save picker still has the user activation.
 */
export async function saveProject(
  name: string,
  mode: 'save' | 'saveAs',
  onProgress: (text: string) => void = () => {},
  usePicker = true,
): Promise<{ blob: Blob; fileName: string; how: 'picker' | 'download' | 'desktop' }> {
  let fileName = projectFileName(name);
  const cur = useProject.getState();
  const desk = getDesktop();
  let token: string | undefined;
  let handle: FileHandle | null = null;
  if (mode === 'save' && cur.target) {
    token = cur.target.token;
    handle = cur.target.handle ?? null;
    if (cur.name) fileName = cur.name;
  }
  if (!token && !handle) {
    if (desk?.projectSaveChoose) {
      const r = await desk.projectSaveChoose(fileName);
      if (!r) throw abort();
      token = r.token;
      fileName = r.name;
    } else {
      const picker = (window as unknown as { showSaveFilePicker?(o: unknown): Promise<FileHandle> }).showSaveFilePicker;
      if (usePicker && typeof picker === 'function') {
        try {
          handle = await picker.call(window, { suggestedName: fileName, types: [{ description: 'פרויקט Advanced PDF', accept: { [PROJECT_MIME]: [PROJECT_EXT] } }] });
          if (handle?.name) fileName = handle.name;
        } catch (e) {
          if ((e as { name?: string })?.name === 'AbortError') throw e;
          handle = null; // no picker here → download
        }
      }
    }
  }
  const version = getEditVersion();
  const s = useViewer.getState();
  const docs = orderedDocs(s.docs);
  onProgress('אוסף את הקבצים…');
  const pdfs = await Promise.all(docs.map((d) => docBytes(d.id)));
  onProgress('אורז…');
  const manifest = buildManifest(docs, s.measurements, s.calibrations, s.categories, undefined, usePageOrder.getState().keys);
  // "החלפה בגרסה מעודכנת": the previous version of each file goes along, so compare / revert work after reopening.
  const prev = await Promise.all(docs.map((d) => getPrevious(d.fingerprint).catch(() => undefined)));
  const extra = attachPrevious(
    manifest,
    prev.map((p) => (p ? { name: p.name, pdf: p.pdf, ...p.data } : undefined)),
  );
  const blob = await packProject(manifest, pdfs, extra);
  const saved = (target: SaveTarget | null) => {
    setProjectTarget(fileName, target);
    // edits made while packing stay unsaved
    if (getEditVersion() === version) markSaved();
  };
  if (token && desk?.projectWrite) {
    await desk.projectWrite(token, await blob.arrayBuffer());
    saved({ token });
    return { blob, fileName, how: 'desktop' };
  }
  if (handle) {
    try {
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      saved({ handle });
      return { blob, fileName, how: 'picker' };
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError' || (e as { name?: string })?.name === 'NotAllowedError') throw abort();
      console.warn('[project] writing via the save picker failed, downloading instead', e);
    }
  }
  downloadBlob(blob, fileName);
  saved(null);
  return { blob, fileName, how: 'download' };
}

/**
 * Opens a project file: stores each PDF's data, then opens the PDFs (in the saved tab order).
 * Data already kept on this device for the same PDF is replaced — after asking, when it differs.
 */
export async function openProject(file: File, addFiles: (files: File[]) => void): Promise<boolean> {
  const { manifest, files, previous } = await unpackProject(file);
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
      const p = previous[i];
      if (p) await rememberPrevious(fps[i], files[i].name, p.file, p.data).catch((e) => console.warn('[project] keeping the previous version failed', e));
    }
  } catch (e) {
    console.warn('[project] storing the project data failed', e);
    throw new Error('לא ניתן לשמור את נתוני הפרויקט בדפדפן (ייתכן שהאחסון חסום או במצב גלישה פרטית)');
  }
  const v = useViewer.getState();
  const before = new Set(v.docs.map((d) => d.id));
  // Opened next to other work: the workspace is no longer any one project file.
  const joined = v.docs.length > 0 || v.loading || !!useProject.getState().name || useFileQueue.getState().items.some((i) => i.status !== 'error');
  addFiles(files);
  if (manifest.pageOrder) restorePageOrderOnOpen(before, files.map((f) => f.name), manifest.pageOrder);
  if (joined) {
    // "שמור" would write everything that is open over this file (or the one before it): ask for a name instead.
    clearProjectTarget();
    markEdited();
    return true;
  }
  // Desktop app: a project picked with the app's own "פתח קובץ" gets a token for its path too.
  let target = fileSaveTarget(file) ?? null;
  if (!target) {
    const token = await getDesktop()?.projectTokenForFile?.(file).catch(() => null);
    if (token) target = { token };
  }
  setProjectTarget(file.name, target);
  markSaved();
  return true;
}
