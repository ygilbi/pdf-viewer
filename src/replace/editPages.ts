/**
 * Pages panel: add pages of other PDFs to an open file, and delete pages of it. PDF tools: turn pages.
 *
 * Either way the file becomes a new PDF (new fingerprint) that takes the old one's place; marks,
 * calibrations, floor names, links and a custom page order move with their pages, and the kept
 * previous version (version replace) stays available. The last change can be undone from the panel
 * until something else is edited (the workspace undo history does not cover file changes).
 */
import { create } from 'zustand';
import { getPdfClient } from '../core/pdfClient';
import { linkRefs, type LinkRefs } from '../core/pageLinks';
import { turnDocData, type Turn } from '../core/rotatePage';
import { deletePlan, insertOrderKeys, insertPlan, remapDocData, remapOrderKeys, type DocData } from '../core/replacePlan';
import type { WorkspaceDoc } from '../core/types';
import { onEdit } from '../state/history';
import { usePageOrder } from '../state/pageOrder';
import { fingerprintFile } from '../state/persistence';
import { useViewer } from '../state/store';
import { extractPages, mergePdfs, pageCount, rotatePages } from '../tools/pdfOps';
import { docOf, installFile, openDoc, snapshotLocal } from './replaceFlow';
import { forgetPrevious, getPrevious, rememberPrevious } from './versions';

/** A picked PDF, opened only in the PDF client (for its page pictures) while its pages are chosen. */
export interface PageSource {
  file: File;
  doc: WorkspaceDoc;
  /** Chosen local pages, ascending. */
  pages: number[];
}

interface Undo {
  /** The changed file, as it is now. */
  docId: string;
  file: File;
  data: DocData;
  keys: string[];
  links: LinkRefs;
  /** Workspace page shown before the change, inside the file. */
  local: number;
  /** Local pages of the file now → before (null = did not exist). */
  back: (number | null)[];
}

interface EditPagesState {
  busy: '' | 'add' | 'delete' | 'rotate' | 'undo';
  error: string | null;
  message: string | null;
  undo: Undo | null;
  /** The "which pages" window. */
  pick: { docId: string; after: number; sources: PageSource[] } | null;
}

export const useEditPages = create<EditPagesState>(() => ({ busy: '', error: null, message: null, undo: null, pick: null }));
const set = useEditPages.setState;

// Undo restores the file and its work as they were: offered only while nothing else was edited since.
onEdit(() => {
  const s = useEditPages.getState();
  if (s.undo && !s.busy) set({ undo: null, message: null });
});

const fail = (e: unknown) => set({ busy: '', error: e instanceof Error ? e.message : String(e) });
const pagesText = (n: number) => (n === 1 ? 'עמוד אחד' : `${n} עמודים`);

/** Puts `file` in the place of `doc`; the kept previous version follows the file's new fingerprint. */
async function swap(
  doc: WorkspaceDoc,
  file: File,
  map: readonly (number | null)[],
  o: { data?: (before: DocData) => DocData; keys: (keys: readonly string[], newId: string) => string[]; links?: (newId: string) => LinkRefs; goTo: number },
): Promise<{ doc: WorkspaceDoc; before: DocData }> {
  const prev = await getPrevious(doc.fingerprint);
  const [fp, nd] = await Promise.all([fingerprintFile(file), openDoc(file)]);
  const before = snapshotLocal(docOf(doc.id) ?? doc);
  installFile(docOf(doc.id) ?? doc, nd, fp, file.name, o.data?.(before) ?? remapDocData(before, { map }), map, undefined, (k) => o.keys(k, nd.id), o.links?.(nd.id));
  const now = docOf(nd.id)!;
  useViewer.getState().setPage(now.pageOffset + Math.min(Math.max(1, o.goTo), now.numPages));
  if (prev && doc.fingerprint && doc.fingerprint !== fp) {
    const old = doc.fingerprint;
    await rememberPrevious(fp, file.name, new File([prev.pdf], prev.name, { type: 'application/pdf' }), prev.data)
      .then(() => forgetPrevious(old))
      .catch((e) => console.warn('[pages] moving the previous version failed', e));
  }
  return { doc: now, before };
}

/** A change of `doc` to `bytes`, with everything needed to undo it. */
async function change(
  doc: WorkspaceDoc,
  oldBytes: ArrayBuffer | Uint8Array,
  bytes: Uint8Array,
  map: readonly (number | null)[],
  o: { data?: (before: DocData) => DocData; keys: (keys: readonly string[], newId: string) => string[]; goTo: number; message: string },
): Promise<void> {
  const s = useViewer.getState();
  const inDoc = s.currentPage - doc.pageOffset;
  const saved = {
    file: new File([oldBytes as BlobPart], doc.name, { type: 'application/pdf' }),
    keys: [...usePageOrder.getState().keys],
    links: linkRefs(s.docs, s.measurements),
    local: inDoc >= 1 && inDoc <= doc.numPages ? inDoc : 1,
  };
  const r = await swap(doc, new File([bytes as BlobPart], doc.name, { type: 'application/pdf' }), map, o);
  const back: (number | null)[] = Array.from({ length: r.doc.numPages }, () => null);
  map.forEach((to, i) => to && (back[to - 1] = i + 1));
  const rename = (id: string) => (id === doc.id ? r.doc.id : id);
  set({
    busy: '',
    message: o.message,
    undo: {
      ...saved,
      docId: r.doc.id,
      data: r.before,
      back,
      // the old file's id is gone: its keys and links are kept under the current id
      keys: saved.keys.map((k) => `${rename(k.slice(0, k.lastIndexOf(':')))}${k.slice(k.lastIndexOf(':'))}`),
      links: new Map([...saved.links].map(([id, ref]) => [id, ref && { ...ref, docId: rename(ref.docId) }])),
    },
  });
}

/** Puts back the file as it was before the last added / deleted pages. */
export async function undoEditPages(): Promise<void> {
  const { undo, busy } = useEditPages.getState();
  const doc = undo && docOf(undo.docId);
  if (!undo || !doc || busy) return;
  set({ busy: 'undo', error: null });
  try {
    await swap(doc, undo.file, undo.back, {
      data: () => undo.data,
      keys: (_k, id) => undo.keys.map((k) => (k.startsWith(`${doc.id}:`) ? `${id}${k.slice(doc.id.length)}` : k)),
      links: (id) => new Map([...undo.links].map(([l, ref]) => [l, ref?.docId === doc.id ? { ...ref, docId: id } : ref])),
      goTo: undo.local,
    });
    set({ busy: '', undo: null, message: 'הפעולה בוטלה' });
  } catch (e) {
    fail(e);
  }
}

/** Deletes LOCAL pages of a file, with their marks. At least one page must stay in the file. */
export async function deletePages(docId: string, locals: readonly number[]): Promise<boolean> {
  const doc = docOf(docId);
  if (!doc || useEditPages.getState().busy) return false;
  const gone = [...new Set(locals)].filter((l) => l >= 1 && l <= doc.numPages);
  if (!gone.length || gone.length >= doc.numPages) return false;
  set({ busy: 'delete', error: null, message: null, undo: null });
  try {
    const plan = deletePlan(doc.numPages, gone);
    const oldBytes = await getPdfClient().getFileBytes(doc.id);
    const bytes = await extractPages(oldBytes, plan.kept);
    const here = useViewer.getState().currentPage - doc.pageOffset;
    await change(doc, oldBytes, bytes, plan.map, {
      keys: (keys, id) => remapOrderKeys(keys, doc.id, id, plan),
      // stay on the page being viewed; when it was deleted, the page that took its place
      goTo: plan.map[here - 1] ?? plan.kept.filter((l) => l < (here >= 1 && here <= doc.numPages ? here : gone[0])).length + 1,
      message: gone.length === 1 ? 'העמוד נמחק' : `נמחקו ${pagesText(gone.length)}`,
    });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

/** Turns LOCAL pages of a file clockwise, with their marks and calibration. */
export async function turnPages(docId: string, locals: readonly number[], turn: Turn): Promise<boolean> {
  const doc = docOf(docId);
  if (!doc || useEditPages.getState().busy) return false;
  const pages = [...new Set(locals)].filter((l) => l >= 1 && l <= doc.numPages);
  if (!pages.length) return false;
  set({ busy: 'rotate', error: null, message: null, undo: null });
  try {
    const oldBytes = await getPdfClient().getFileBytes(doc.id);
    const bytes = await rotatePages(oldBytes, pages, turn);
    const map = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const here = useViewer.getState().currentPage - doc.pageOffset;
    await change(doc, oldBytes, bytes, map, {
      data: (before) => turnDocData(before, doc.pageSizes, pages, turn),
      keys: (keys, id) => remapOrderKeys(keys, doc.id, id, { map }),
      goTo: here >= 1 && here <= doc.numPages ? here : pages[0],
      message: pages.length === 1 ? 'העמוד סובב' : `סובבו ${pagesText(pages.length)}`,
    });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

/** Files were picked for "הוסף עמודים": one page in all → added right away, more → the user chooses. */
export async function startAddPages(docId: string, after: number, files: readonly File[]): Promise<void> {
  if (!docOf(docId) || !files.length || useEditPages.getState().busy) return;
  set({ busy: 'add', error: null, message: null, undo: null });
  const sources: PageSource[] = [];
  try {
    for (const file of files) {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error(`הקובץ "${file.name}" אינו קובץ PDF`);
      await pageCount(await file.arrayBuffer()).catch((e) => {
        console.warn('[pages] unreadable file', e);
        throw new Error(`לא ניתן לקרוא את הקובץ "${file.name}" (פגום או מוגן בסיסמה)`);
      });
      const doc = await getPdfClient().addFile(file);
      sources.push({ file, doc, pages: Array.from({ length: doc.numPages }, (_, i) => i + 1) });
    }
    set({ pick: { docId, after, sources } });
    if (sources.reduce((n, s) => n + s.doc.numPages, 0) === 1) await applyAddPages();
  } catch (e) {
    await closeSources(sources);
    fail(e);
  }
}

const closeSources = async (sources: readonly PageSource[]) => {
  for (const s of sources) await getPdfClient().removeDoc(s.doc.id);
};

export function choosePages(index: number, pages: readonly number[]): void {
  const { pick } = useEditPages.getState();
  if (!pick) return;
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  set({ pick: { ...pick, sources: pick.sources.map((s, i) => (i === index ? { ...s, pages: sorted } : s)) } });
}

export async function cancelAddPages(): Promise<void> {
  const { pick } = useEditPages.getState();
  set({ pick: null });
  await closeSources(pick?.sources ?? []);
  set({ busy: '' });
}

/** Inserts the chosen pages after the chosen page and goes to the first of them. */
export async function applyAddPages(): Promise<boolean> {
  const { pick } = useEditPages.getState();
  const doc = docOf(pick?.docId ?? null);
  const chosen = pick?.sources.filter((s) => s.pages.length) ?? [];
  if (!pick || !doc || !chosen.length) return false;
  set({ pick: null });
  try {
    await closeSources(pick.sources);
    const at = Math.max(0, Math.min(doc.numPages, pick.after));
    const count = chosen.reduce((n, s) => n + s.pages.length, 0);
    const plan = insertPlan(doc.numPages, at, count);
    const oldBytes = await getPdfClient().getFileBytes(doc.id);
    const added = await Promise.all(chosen.map(async (s) => ({ bytes: await s.file.arrayBuffer(), pages: s.pages })));
    const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
    const parts = [{ bytes: oldBytes, pages: range(1, at) }, ...added, { bytes: oldBytes, pages: range(at + 1, doc.numPages) }];
    const bytes = await mergePdfs(parts.filter((p) => p.pages.length));
    await change(doc, oldBytes, bytes, plan.map, {
      keys: (keys, id) => insertOrderKeys(keys, doc.id, id, plan, at),
      goTo: plan.inserted[0],
      message: count === 1 ? 'נוסף עמוד אחד' : `נוספו ${pagesText(count)}`,
    });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
