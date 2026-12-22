/**
 * "החלפה בגרסה מעודכנת": the architect sent an updated PDF — swap the drawings, keep the work.
 *
 * 1. The new PDF is opened next to the old one (a temporary tab while the dialog is open).
 * 2. Pages are matched: same numbers when the counts match, else by content (version compare's
 *    page matching). The dialog lets the user change any match; old pages with no counterpart
 *    are deleted or kept as they are (the user decides).
 * 3. Applying moves the marks, calibrations and floor names onto the new pages, appends kept old
 *    pages to the new PDF, puts the new file in the old one's tab place and closes the old file.
 *    The previous version is kept (see versions.ts) for compare / going back.
 */
import { create } from 'zustand';
import { getPdfClient } from '../core/pdfClient';
import { defaultFates, insertOrderKeys, insertPlan, planReplace, remapDocData, remapOrderKeys, type DocData, type OldPageFate } from '../core/replacePlan';
import type { WorkspaceDoc } from '../core/types';
import { persistentMeasurements } from '../core/tempMeasurements';
import { useViewer } from '../state/store';
import { extractDocData, toGlobalData } from '../state/workspace';
import { detachDoc, fingerprintFile, trackDocument } from '../state/persistence';
import { usePageOrder } from '../state/pageOrder';
import { orderedDocs, useTabOrder } from '../state/tabOrder';
import { markEdited } from '../state/history';
import { pairPagesOf, runCompare } from '../compare/runCompare';
import { useCompare } from '../compare/compareStore';
import { sanitizePageNames } from '../core/pageNames';
import { mergePdfs, pageCount } from '../tools/pdfOps';
import { forgetPrevious, getPrevious, rememberPrevious } from './versions';

export interface ReplaceState {
  phase: 'idle' | 'opening' | 'matching' | 'choose' | 'applying' | 'error';
  /** Page shown when the replace started (back to it on cancel). */
  returnPage: number;
  oldId: string | null;
  /** The new PDF, opened as a temporary doc while choosing. */
  newId: string | null;
  file: File | null;
  fates: OldPageFate[];
  progress: { done: number; total: number };
  error: string | null;
}

const idle: ReplaceState = { phase: 'idle', returnPage: 1, oldId: null, newId: null, file: null, fates: [], progress: { done: 0, total: 0 }, error: null };
export const useReplace = create<ReplaceState>(() => ({ ...idle }));

let run = 0;

const docOf = (id: string | null): WorkspaceDoc | undefined => useViewer.getState().docs.find((d) => d.id === id);

async function closeTemp(id: string | null) {
  if (!id || !docOf(id)) return;
  useViewer.getState().removeDocument(id);
  await getPdfClient().removeDoc(id);
}

/** Opens `file` as the updated version of `oldId` and prepares the page matching. */
export async function startReplace(oldId: string, file: File): Promise<void> {
  const my = ++run;
  const alive = () => my === run;
  await closeTemp(useReplace.getState().newId);
  useReplace.setState({ ...idle, phase: 'opening', oldId, file, returnPage: useViewer.getState().currentPage });
  try {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error(`הקובץ "${file.name}" אינו קובץ PDF`);
    const doc = await getPdfClient().addFile(file);
    if (!alive()) return void getPdfClient().removeDoc(doc.id);
    if (!doc.numPages) throw new Error('המסמך אינו מכיל דפים');
    useViewer.getState().addDocument(doc);
    useReplace.setState({ newId: doc.id, phase: 'matching' });
    const o = docOf(oldId);
    const n = docOf(doc.id);
    if (!o || !n) throw new Error('הקובץ נסגר בינתיים');
    const pairing =
      o.numPages === n.numPages
        ? undefined
        : await pairPagesOf(o, n, alive, (done, total) => alive() && useReplace.setState({ progress: { done, total } }));
    if (!alive()) return;
    useReplace.setState({ phase: 'choose', fates: defaultFates(o.numPages, n.numPages, pairing) });
  } catch (e) {
    if (!alive() || (e as { name?: string })?.name === 'AbortError') return;
    useReplace.setState({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

export function setFate(oldLocal: number, fate: OldPageFate): void {
  const fates = [...useReplace.getState().fates];
  fates[oldLocal - 1] = fate;
  useReplace.setState({ fates });
}

export async function cancelReplace(): Promise<void> {
  run++;
  const { newId, returnPage } = useReplace.getState();
  useReplace.setState({ ...idle });
  await closeTemp(newId);
  // the temporary file was the last one: pages before it kept their numbers
  queueMicrotask(() => useViewer.getState().setPage(returnPage));
}

/** The doc's work with LOCAL pages (flushes its pending save first and stops saving it). */
function snapshotLocal(doc: WorkspaceDoc): DocData {
  detachDoc(doc.id);
  const s = useViewer.getState();
  const local = extractDocData(doc, persistentMeasurements(s.measurements), s.calibrations);
  return { ...local, ...(doc.pageNames ? { pageNames: { ...doc.pageNames } } : {}) };
}

/**
 * Puts `newDoc` in `oldDoc`'s place: its work (`data`, LOCAL pages of the new file), the old
 * file's tab place and page order (`map`: old local → new local), closes the old file and starts
 * saving the new one. The current page stays on the matching page.
 */
function installFile(
  oldDoc: WorkspaceDoc,
  newDoc: WorkspaceDoc,
  fp: string,
  name: string,
  data: DocData,
  map: readonly (number | null)[],
  fromPage?: number,
  orderKeys?: (keys: readonly string[]) => string[],
): void {
  const s = useViewer.getState();
  const here = fromPage ?? s.currentPage;
  const global = toGlobalData(newDoc, data.measurements, data.calibrations);
  const inOld = (p: number) => p > oldDoc.pageOffset && p <= oldDoc.pageOffset + oldDoc.numPages;
  const calibrations = Object.fromEntries(Object.entries(s.calibrations).filter(([k]) => !inOld(Number(k))));
  const oldLocalPage = inOld(here) ? here - oldDoc.pageOffset : null;
  useViewer.setState({
    measurements: [...s.measurements.filter((m) => !inOld(m.page)), ...global.measurements],
    calibrations: { ...calibrations, ...global.calibrations },
  });
  useViewer.getState().updateDocument(newDoc.id, { fingerprint: fp, pageNames: sanitizePageNames(data.pageNames, newDoc.numPages) });
  const tabIds = orderedDocs()
    .map((d) => (d.id === oldDoc.id ? newDoc.id : d.id))
    .filter((id, i, a) => a.indexOf(id) === i);
  const keys = usePageOrder.getState().keys;
  usePageOrder.setState({ keys: orderKeys ? orderKeys(keys) : remapOrderKeys(keys, oldDoc.id, newDoc.id, { map }) });
  useViewer.getState().removeDocument(oldDoc.id);
  void getPdfClient().removeDoc(oldDoc.id);
  useTabOrder.setState({ order: tabIds });
  trackDocument(newDoc.id, fp, name);
  markEdited();
  const nd = docOf(newDoc.id);
  if (nd) {
    const to = oldLocalPage ? map[oldLocalPage - 1] : null;
    useViewer.getState().setPage(nd.pageOffset + Math.min(to ?? 1, nd.numPages));
  }
}

/** Opens `file` as a doc of the workspace (not saved, not restored). */
async function openDoc(file: File): Promise<WorkspaceDoc> {
  const d = await getPdfClient().addFile(file);
  useViewer.getState().addDocument(d);
  return docOf(d.id)!;
}

/** "חזרה לגרסה הקודמת": the kept previous file and its work come back; the current one becomes the kept one. */
export async function revertToPrevious(docId: string): Promise<boolean> {
  const doc = docOf(docId);
  const rec = await getPrevious(doc?.fingerprint);
  if (!doc || !rec) return false;
  const prevFile = new File([rec.pdf], rec.name, { type: 'application/pdf' });
  const currentFile = new File([await getPdfClient().getFileBytes(doc.id)], doc.name, { type: 'application/pdf' });
  const [fp, prev] = await Promise.all([fingerprintFile(prevFile), openDoc(prevFile)]);
  const current = snapshotLocal(doc);
  const map = Array.from({ length: doc.numPages }, (_, i) => (i < prev.numPages ? i + 1 : null));
  installFile(doc, prev, fp, prevFile.name, rec.data, map);
  await forgetPrevious(doc.fingerprint!);
  await rememberPrevious(fp, prevFile.name, currentFile, current).catch((e) => console.warn('[replace] keeping the version failed', e));
  return true;
}

/** "השוואה לגרסה הקודמת": opens the kept previous file as a tab and runs the version compare. */
export async function compareWithPrevious(docId: string): Promise<boolean> {
  const doc = docOf(docId);
  const rec = await getPrevious(doc?.fingerprint);
  if (!doc || !rec) return false;
  const prev = await openDoc(new File([rec.pdf], rec.name, { type: 'application/pdf' }));
  useViewer.getState().updateDocument(prev.id, { name: `${rec.name.replace(/\.pdf$/i, '')} (גרסה קודמת).pdf` });
  useCompare.setState({ oldId: prev.id, newId: doc.id, dialogOpen: false });
  void runCompare(prev.id, doc.id);
  return true;
}

/** Applies the matching. Returns the id of the new file's doc. */
export async function applyReplace(): Promise<string | null> {
  const st = useReplace.getState();
  const oldDoc = docOf(st.oldId);
  let newDoc = docOf(st.newId);
  if (st.phase !== 'choose' || !oldDoc || !newDoc || !st.file) return null;
  const plan = planReplace(st.fates, newDoc.numPages);
  if (plan.conflicts.length || plan.undecided.length) return null;
  const my = ++run;
  useReplace.setState({ phase: 'applying' });
  try {
    const client = getPdfClient();
    const oldBytes = await client.getFileBytes(oldDoc.id);
    const oldFile = new File([oldBytes], oldDoc.name, { type: 'application/pdf' });
    // Old pages kept as they are: appended to the new PDF.
    let file = st.file;
    if (plan.keptOld.length) {
      const bytes = await mergePdfs([{ bytes: await file.arrayBuffer() }, { bytes: oldBytes, pages: plan.keptOld }]);
      file = new File([bytes as BlobPart], st.file.name, { type: 'application/pdf' });
      await closeTemp(newDoc.id);
      const d = await client.addFile(file);
      useViewer.getState().addDocument(d);
      newDoc = docOf(d.id)!;
    }
    const fp = await fingerprintFile(file);
    if (my !== run) return null;

    const previous = { file: oldFile, data: snapshotLocal(oldDoc) };
    installFile(oldDoc, newDoc, fp, file.name, remapDocData(previous.data, plan), plan.map, st.returnPage);
    void rememberPrevious(fp, file.name, previous.file, previous.data).catch((e) => console.warn('[replace] keeping the previous version failed', e));
    useReplace.setState({ ...idle });
    return newDoc.id;
  } catch (e) {
    if (my !== run) return null;
    useReplace.setState({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

// ---------------------------------------------------------------------------
// "הוסף עמודים": pages of other PDFs inserted into an open file
// ---------------------------------------------------------------------------

export const useInsertPages = create<{ busy: boolean; error: string | null; added: number }>(() => ({ busy: false, error: null, added: 0 }));

/**
 * Inserts all pages of `files` (PDFs, in the given order) into the file `docId` after its LOCAL
 * page `after` (0 = before the first). Marks, calibrations and floor names of the pages after the
 * insertion point move with them; a custom page order keeps the new pages right after that page.
 * The file's kept previous version (version replace) stays available. Goes to the first new page.
 */
export async function insertPages(docId: string, after: number, files: readonly File[]): Promise<boolean> {
  const doc = docOf(docId);
  if (!doc || !files.length || useInsertPages.getState().busy) return false;
  useInsertPages.setState({ busy: true, error: null, added: 0 });
  try {
    for (const f of files) if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') throw new Error(`הקובץ "${f.name}" אינו קובץ PDF`);
    const client = getPdfClient();
    const oldBytes = await client.getFileBytes(doc.id);
    const added = await Promise.all(
      files.map(async (f) => {
        const bytes = await f.arrayBuffer();
        await pageCount(bytes).catch((e) => {
          console.warn('[insert] unreadable file', e);
          throw new Error(`לא ניתן לקרוא את הקובץ "${f.name}" (פגום או מוגן בסיסמה)`);
        });
        return { bytes };
      }),
    );
    const at = Math.max(0, Math.min(doc.numPages, after));
    const head = Array.from({ length: at }, (_, i) => i + 1);
    const tail = Array.from({ length: doc.numPages - at }, (_, i) => at + i + 1);
    const bytes = await mergePdfs([...(head.length ? [{ bytes: oldBytes, pages: head }] : []), ...added, ...(tail.length ? [{ bytes: oldBytes, pages: tail }] : [])]);
    const file = new File([bytes as BlobPart], doc.name, { type: 'application/pdf' });
    const [fp, nd] = await Promise.all([fingerprintFile(file), openDoc(file)]);
    const count = nd.numPages - doc.numPages;
    if (count <= 0) {
      await closeTemp(nd.id);
      throw new Error('בקבצים שנבחרו אין דפים');
    }
    const plan = insertPlan(doc.numPages, at, count);
    const prev = await getPrevious(doc.fingerprint).catch(() => null);
    const data = snapshotLocal(doc);
    const afterNew = at > 0 ? plan.map[at - 1] : 0;
    installFile(doc, nd, fp, doc.name, remapDocData(data, plan), plan.map, undefined, (keys) => insertOrderKeys(keys, doc.id, nd.id, plan, afterNew));
    const moved = docOf(nd.id);
    if (moved) useViewer.getState().setPage(moved.pageOffset + plan.inserted[0]);
    // The kept previous version belongs to the file, whose fingerprint just changed.
    if (prev && doc.fingerprint) {
      void rememberPrevious(fp, prev.name, new File([prev.pdf], prev.name, { type: 'application/pdf' }), prev.data)
        .then(() => forgetPrevious(doc.fingerprint!))
        .catch((e) => console.warn('[insert] moving the previous version failed', e));
    }
    useInsertPages.setState({ busy: false, added: count });
    return true;
  } catch (e) {
    useInsertPages.setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
