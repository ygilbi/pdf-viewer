/**
 * "מיזוג פרויקטים": joins the work of other project files (.apdf) to the open one.
 * What is merged with what is decided in core/mergeWork.ts; here the files are read, the window's
 * state is kept, and the result is put in the workspace. The project files themselves are not
 * changed: after a merge "שמור" asks for a new name. The merge can be undone until the next edit.
 */
import { create } from 'zustand';
import { planMerge, type MergeBase, type MergePlan, type MergeProject, type Prefer } from '../core/mergeWork';
import { displayPages, keysOf, pageKey } from '../core/pageOrder';
import { sanitizePageNames } from '../core/pageNames';
import { getPdfClient } from '../core/pdfClient';
import { persistentMeasurements } from '../core/tempMeasurements';
import type { AreaMeasurement, WorkspaceDoc } from '../core/types';
import { unpackProject, type UnpackedProject } from '../project/projectFile';
import { isProjectFile } from '../project/projectKind';
import { useProject } from '../project/saveTarget';
import { docOf, openDoc } from '../replace/replaceFlow';
import { getPrevious, rememberPrevious } from '../replace/versions';
import { markEdited, onEdit } from '../state/history';
import { displayOrder, usePageOrder } from '../state/pageOrder';
import { detachDoc, fingerprintFile, trackDocument } from '../state/persistence';
import { useViewer } from '../state/store';
import { orderedDocs } from '../state/tabOrder';
import { extractDocData, toGlobalData } from '../state/workspace';

interface Source {
  name: string;
  project: UnpackedProject;
}

interface Undo {
  measurements: AreaMeasurement[];
  calibrations: ReturnType<typeof useViewer.getState>['calibrations'];
  categories: ReturnType<typeof useViewer.getState>['categories'];
  pageNames: Map<string, WorkspaceDoc['pageNames']>;
  added: string[];
  order: string[];
  target: Pick<ReturnType<typeof useProject.getState>, 'name' | 'target'>;
}

interface MergeState {
  phase: 'idle' | 'reading' | 'choose' | 'applying' | 'undoing';
  sources: Source[];
  /** Input of the planner, kept to plan again when the user changes `prefer`. */
  input: { base: MergeBase[]; projects: MergeProject[] } | null;
  prefer: Prefer;
  plan: MergePlan | null;
  error: string | null;
  message: string | null;
  undo: Undo | null;
}

const idle: MergeState = { phase: 'idle', sources: [], input: null, prefer: 'mine', plan: null, error: null, message: null, undo: null };
export const useMerge = create<MergeState>(() => ({ ...idle }));
const set = useMerge.setState;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

onEdit(() => {
  const s = useMerge.getState();
  if (s.phase === 'idle' && (s.undo || s.message)) set({ undo: null, message: null });
});

const sameBytes = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Reads the picked project files and compares them with the open work. */
export async function startMerge(picked: readonly File[]): Promise<void> {
  if (!picked.length || useMerge.getState().phase !== 'idle' || !useViewer.getState().docs.length) return;
  set({ ...idle, phase: 'reading' });
  try {
    const sources: Source[] = [];
    for (const f of picked) {
      if (!isProjectFile(f)) throw new Error(`הקובץ "${f.name}" אינו קובץ פרויקט (apdf)`);
      const project = await unpackProject(f).catch((e: unknown) => {
        throw new Error(`${f.name}: ${errText(e)}`);
      });
      sources.push({ name: f.name.replace(/\.apdf$/i, ''), project });
    }
    // Which PDFs are the same file, byte for byte (compared only when the sizes match).
    const sizes = new Set(sources.flatMap((s) => s.project.files.map((f) => f.size)));
    const known: { key: string; bytes: Uint8Array }[] = [];
    const docs = useViewer.getState().docs;
    for (const d of docs) {
      const bytes = new Uint8Array(await getPdfClient().getFileBytes(d.id));
      if (sizes.has(bytes.length)) known.push({ key: d.id, bytes });
    }
    const projects: MergeProject[] = [];
    for (const [pi, s] of sources.entries()) {
      const m = s.project.manifest;
      const out: MergeProject = { name: s.name, categories: m.categories, docs: [] };
      const mergeDocs: MergeProject['docs'][number][] = [];
      for (const [di, f] of s.project.files.entries()) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        let pdf = known.find((k) => sameBytes(k.bytes, bytes))?.key;
        if (!pdf) known.push({ key: (pdf = `pdf:${pi}:${di}`), bytes });
        const d = m.docs[di];
        mergeDocs.push({
          name: f.name,
          pdf,
          data: { measurements: persistentMeasurements(d.measurements), calibrations: d.calibrations, pageNames: sanitizePageNames(d.pageNames, Number.MAX_SAFE_INTEGER) },
        });
      }
      projects.push({ ...out, docs: mergeDocs });
    }
    const st = useViewer.getState();
    const live = persistentMeasurements(st.measurements);
    const base = st.docs.map((d) => ({
      docId: d.id,
      data: { ...extractDocData(d, live, st.calibrations), ...(d.pageNames ? { pageNames: { ...d.pageNames } } : {}) },
    }));
    const input = { base, projects };
    set({ phase: 'choose', sources, input, plan: planMerge(base, st.categories, projects, 'mine') });
  } catch (e) {
    set({ ...idle, error: `המיזוג נכשל: ${errText(e)}` });
  }
}

export function setPrefer(prefer: Prefer): void {
  const { input, phase } = useMerge.getState();
  if (!input || phase !== 'choose') return;
  set({ prefer, plan: planMerge(input.base, useViewer.getState().categories, input.projects, prefer) });
}

export const cancelMerge = (): void => set({ ...idle });
export const dismissMerge = (): void => set({ message: null, error: null, undo: null });

async function closeDocs(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    detachDoc(id);
    useViewer.getState().removeDocument(id);
    await getPdfClient().removeDoc(id);
  }
}

export async function applyMerge(): Promise<boolean> {
  const { phase, plan, sources } = useMerge.getState();
  if (phase !== 'choose' || !plan) return false;
  set({ phase: 'applying' });
  const s0 = useViewer.getState();
  const undo: Undo = {
    measurements: persistentMeasurements(s0.measurements),
    calibrations: s0.calibrations,
    categories: s0.categories,
    pageNames: new Map(s0.docs.map((d) => [d.id, d.pageNames])),
    added: [],
    order: [...usePageOrder.getState().keys],
    target: { name: useProject.getState().name, target: useProject.getState().target },
  };
  const page = s0.currentPage;
  const orderBefore = keysOf(orderedDocs(), displayOrder());
  try {
    // 1) The files that are not open yet (their pages come after the open ones: no page is renumbered).
    const idOf = new Map<string, string>(s0.docs.map((d) => [d.id, d.id]));
    const opened: { id: string; file: File; fp: string }[] = [];
    for (const d of plan.docs) {
      if (!d.from) continue;
      const file = sources[d.from[0]].project.files[d.from[1]];
      const fp = await fingerprintFile(file);
      const doc = await openDoc(file);
      undo.added.push(doc.id);
      idOf.set(d.key, doc.id);
      opened.push({ id: doc.id, file, fp });
    }
    // 2) Links: project page numbers → pages of the merged files.
    const placeOf = (project: number, target: number): number | undefined => {
      let first = 0;
      for (let i = 0; i < sources[project].project.files.length; i++) {
        const key = plan.files.find((f) => f.project === project && f.doc === i)?.key;
        const doc = docOf(idOf.get(key ?? '') ?? null);
        if (!doc) return undefined;
        if (target <= first + doc.numPages) return doc.pageOffset + target - first;
        first += doc.numPages;
      }
      return undefined;
    };
    // 3) The merged work, with ours in its old order and the new marks after it.
    const merged = new Map<string, AreaMeasurement>();
    const calibrations: Undo['calibrations'] = {};
    for (const d of plan.docs) {
      const doc = docOf(idOf.get(d.key) ?? null);
      if (!doc) throw new Error('הקובץ נסגר בינתיים');
      const g = toGlobalData(doc, d.data.measurements, d.data.calibrations);
      for (const m of g.measurements) {
        const link = plan.links.get(m.id);
        const targetPage = link ? placeOf(link.project, link.page) : m.targetPage;
        merged.set(m.id, targetPage ? { ...m, targetPage } : m);
      }
      Object.assign(calibrations, g.calibrations);
      useViewer.getState().updateDocument(doc.id, { pageNames: sanitizePageNames(d.data.pageNames, doc.numPages) });
    }
    const ours = undo.measurements.flatMap((m) => {
      const x = merged.get(m.id);
      merged.delete(m.id);
      return x ? [x] : [];
    });
    useViewer.setState({ measurements: [...ours, ...merged.values()], calibrations, categories: plan.categories, selectedId: null });
    for (const o of opened) {
      useViewer.getState().updateDocument(o.id, { fingerprint: o.fp });
      trackDocument(o.id, o.fp, o.file.name);
    }
    // 4) A page order the user dragged: ours first, then the project's order of its own new files.
    const added: string[] = [];
    let custom = undo.order.length > 0;
    sources.forEach((src, pi) => {
      const mine = plan.docs.filter((d) => d.from?.[0] === pi).map((d) => docOf(idOf.get(d.key)!)!);
      const saved = (src.project.manifest.pageOrder ?? []).flatMap(([i, p]) => {
        const d = plan.docs.find((x) => x.from?.[0] === pi && x.from[1] === i);
        return d ? [pageKey(idOf.get(d.key)!, p)] : [];
      });
      if (saved.length) custom = true;
      added.push(...keysOf(mine, displayPages(mine, saved)));
    });
    if (custom) usePageOrder.setState({ keys: [...orderBefore, ...added] });
    // 5) Kept previous versions (compare / go back) of files that have none here.
    for (const f of plan.files) {
      const prev = sources[f.project].project.previous[f.doc];
      const fp = docOf(idOf.get(f.key)!)?.fingerprint;
      if (prev && fp && !(await getPrevious(fp)))
        await rememberPrevious(fp, sources[f.project].project.files[f.doc].name, prev.file, prev.data).catch((e) => console.warn('[merge] keeping the previous version failed', e));
    }
    useViewer.getState().setPage(page);
    // "שמור" must not write the merged work over the project that was open.
    useProject.setState({ name: null, target: null });
    markEdited();
    const n = plan.files.reduce((a, f) => a + f.added, 0);
    const files = opened.length ? ` · ${opened.length === 1 ? 'נוסף קובץ אחד' : `נוספו ${opened.length} קבצים`}` : '';
    set({ ...idle, undo, message: `המיזוג הושלם: ${n === 1 ? 'נוסף סימון אחד' : `נוספו ${n} סימונים`}${files}` });
    return true;
  } catch (e) {
    await restore(undo).catch((x) => console.warn('[merge] rollback failed', x));
    set({ ...idle, error: `המיזוג נכשל: ${errText(e)}` });
    return false;
  }
}

async function restore(u: Undo): Promise<void> {
  await closeDocs(u.added.filter((id) => docOf(id)));
  useViewer.setState({ measurements: u.measurements, calibrations: u.calibrations, categories: u.categories, selectedId: null });
  for (const [id, pageNames] of u.pageNames) useViewer.getState().updateDocument(id, { pageNames });
  usePageOrder.setState({ keys: u.order });
  useProject.setState(u.target);
}

/** The work as it was before the merge. */
export async function undoMerge(): Promise<void> {
  const { undo, phase } = useMerge.getState();
  if (!undo || phase !== 'idle') return;
  set({ phase: 'undoing' });
  try {
    await restore(undo);
    markEdited();
    set({ ...idle, message: 'המיזוג בוטל' });
  } catch (e) {
    set({ ...idle, error: errText(e) });
  }
}
