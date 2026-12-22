/**
 * Project file (.apdf): the open PDFs plus everything done on them — measurements, count markers,
 * markup, calibrations, categories, page names — in one file to keep, send or reopen later
 * (on any device). A ZIP: `project.json` + `files/1.pdf`, `files/2.pdf`… in tab order.
 *
 * Opening one writes each file's data to the per-file store (IndexedDB, the same place the app
 * keeps data of a PDF between visits) and then opens the PDFs as usual, so restoring is the normal path.
 */
import { applyRefs, linkRefs } from '../core/pageLinks';
import { withOffsets } from '../core/workspaceMap';
import JSZip from 'jszip';
import type { AreaMeasurement, Calibration, Category, WorkspaceDoc } from '../core/types';
import { extractDocData } from '../state/workspace';
import { persistentMeasurements } from '../core/tempMeasurements';
import { sanitizePageNames } from '../core/pageNames';

import { PROJECT_MIME } from './projectKind';

export { PROJECT_EXT, PROJECT_MIME, isProjectFile } from './projectKind';
const FORMAT = 'advanced-pdf-project';

export interface ProjectDoc {
  name: string;
  /** Path of the PDF inside the ZIP. */
  file: string;
  measurements: AreaMeasurement[];
  calibrations: Record<number, Calibration>;
  pageNames?: Record<number, string>;
  /** The file's previous version (before "החלפה בגרסה מעודכנת") and its work then, LOCAL pages. */
  previous?: ProjectPrevious;
}

export interface ProjectPrevious {
  name: string;
  file: string;
  measurements: AreaMeasurement[];
  calibrations: Record<number, Calibration>;
  pageNames?: Record<number, string>;
}

/** A previous version to put in the project, by index of the doc in the manifest. */
export interface PreviousForProject {
  name: string;
  pdf: Blob | ArrayBuffer;
  measurements: AreaMeasurement[];
  calibrations: Record<number, Calibration>;
  pageNames?: Record<number, string>;
}

/** Adds previous versions to the manifest; returns the extra ZIP entries for their PDFs. */
export function attachPrevious(manifest: ProjectManifest, previous: readonly (PreviousForProject | undefined)[]): Record<string, Blob | ArrayBuffer> {
  const extra: Record<string, Blob | ArrayBuffer> = {};
  manifest.docs.forEach((d, i) => {
    const p = previous[i];
    if (!p) return;
    const file = `files/${i + 1}.previous.pdf`;
    d.previous = {
      name: p.name,
      file,
      measurements: p.measurements,
      calibrations: p.calibrations,
      ...(p.pageNames && Object.keys(p.pageNames).length ? { pageNames: p.pageNames } : {}),
    };
    extra[file] = p.pdf;
  });
  return extra;
}

export interface ProjectManifest {
  format: typeof FORMAT;
  v: 1;
  savedAt: string;
  categories: Category[];
  docs: ProjectDoc[];
  /** Pages panel display order when the user dragged pages: [file index in docs, local page]. */
  pageOrder?: [number, number][];
}


/** The manifest for `docs` (already in tab order), with LOCAL page numbers per file. */
export function buildManifest(
  docs: readonly WorkspaceDoc[],
  measurements: readonly AreaMeasurement[],
  calibrations: Readonly<Record<number, Calibration>>,
  categories: Category[],
  savedAt = new Date().toISOString(),
  pageOrder: readonly string[] = [],
): ProjectManifest {
  // Files are saved in `docs` order (tab order) and get their global page numbers from it when
  // reopened, so link targets are saved in that numbering.
  const live = persistentMeasurements([...measurements]);
  const keep = applyRefs(withOffsets([...docs]), live, linkRefs(docs, live));
  return {
    format: FORMAT,
    v: 1,
    savedAt,
    categories,
    docs: docs.map((d, i) => {
      const data = extractDocData(d, keep, calibrations);
      return {
        name: d.name,
        file: `files/${i + 1}.pdf`,
        measurements: data.measurements,
        calibrations: data.calibrations,
        ...(d.pageNames && Object.keys(d.pageNames).length ? { pageNames: { ...d.pageNames } } : {}),
      };
    }),
    ...orderEntry(docs, pageOrder),
  };
}

/** Page order keys ("docId:local") as [file index, local page] (dropped when empty). */
function orderEntry(docs: readonly WorkspaceDoc[], keys: readonly string[]): { pageOrder?: [number, number][] } {
  const index = new Map(docs.map((d, i) => [d.id, i]));
  const out: [number, number][] = [];
  for (const k of keys) {
    const at = k.lastIndexOf(':');
    const i = index.get(k.slice(0, at));
    const local = Number(k.slice(at + 1));
    if (i !== undefined && Number.isInteger(local) && local >= 1 && local <= docs[i].numPages) out.push([i, local]);
  }
  return out.length ? { pageOrder: out } : {};
}

export async function packProject(manifest: ProjectManifest, pdfs: ArrayBuffer[], extra: Record<string, Blob | ArrayBuffer> = {}): Promise<Blob> {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(manifest));
  manifest.docs.forEach((d, i) => zip.file(d.file, pdfs[i], { compression: 'STORE' })); // PDFs are compressed already
  for (const [path, data] of Object.entries(extra)) zip.file(path, data, { compression: 'STORE' });
  return zip.generateAsync({ type: 'blob', mimeType: PROJECT_MIME, compression: 'DEFLATE' });
}

export interface UnpackedProject {
  manifest: ProjectManifest;
  files: File[];
  /** Previous version of each file (same index as `files`), when the project keeps one. */
  previous: ({ file: File; data: { measurements: AreaMeasurement[]; calibrations: Record<number, Calibration>; pageNames?: Record<number, string> } } | undefined)[];
}

/** Reads a project file; throws a Hebrew message when it isn't one. */
export async function unpackProject(data: Blob | ArrayBuffer): Promise<UnpackedProject> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('הקובץ אינו קובץ פרויקט תקין');
  }
  const raw = await zip.file('project.json')?.async('string');
  let m: ProjectManifest;
  try {
    m = JSON.parse(raw ?? '');
  } catch {
    throw new Error('קובץ הפרויקט פגום (חסר project.json)');
  }
  if (m?.format !== FORMAT || !Array.isArray(m.docs)) throw new Error('הקובץ אינו קובץ פרויקט של Advanced PDF');
  if (m.v !== 1) throw new Error('קובץ הפרויקט נשמר בגרסה חדשה יותר של התוכנה. עדכן את התוכנה ונסה שוב.');
  const files: File[] = [];
  const docs: ProjectDoc[] = [];
  const previous: UnpackedProject['previous'] = [];
  for (const d of m.docs) {
    const entry = typeof d?.file === 'string' ? zip.file(d.file) : null;
    if (!entry) continue;
    const bytes = await entry.async('arraybuffer');
    const name = /\.pdf$/i.test(String(d.name)) ? String(d.name) : `${String(d.name || 'file')}.pdf`;
    files.push(new File([bytes], name, { type: 'application/pdf' }));
    docs.push({
      name,
      file: d.file,
      measurements: Array.isArray(d.measurements) ? d.measurements : [],
      calibrations: d.calibrations && typeof d.calibrations === 'object' ? d.calibrations : {},
      ...(d.pageNames ? { pageNames: d.pageNames } : {}),
    });
    previous.push(await readPrevious(zip, d.previous));
  }
  if (!files.length) throw new Error('בקובץ הפרויקט אין קובצי PDF');
  // pageOrder indexes m.docs; re-index to the docs kept (entries of skipped files are dropped)
  const kept = new Map<number, number>();
  m.docs.forEach((d, i) => {
    const j = docs.findIndex((x) => x.file === d?.file);
    if (j >= 0) kept.set(i, j);
  });
  const pageOrder = Array.isArray(m.pageOrder)
    ? m.pageOrder
        .filter((e): e is [number, number] => Array.isArray(e) && kept.has(e[0]) && Number.isInteger(e[1]) && e[1] >= 1)
        .map(([i, p]): [number, number] => [kept.get(i)!, p])
    : [];
  const { pageOrder: _drop, ...rest } = m;
  return {
    manifest: { ...rest, docs, categories: Array.isArray(m.categories) ? m.categories : [], ...(pageOrder.length ? { pageOrder } : {}) },
    files,
    previous,
  };
}

async function readPrevious(zip: JSZip, p: ProjectPrevious | undefined): Promise<UnpackedProject['previous'][number]> {
  const entry = p && typeof p.file === 'string' ? zip.file(p.file) : null;
  if (!p || !entry) return undefined;
  const name = /\.pdf$/i.test(String(p.name)) ? String(p.name) : `${String(p.name || 'file')}.pdf`;
  return {
    file: new File([await entry.async('arraybuffer')], name, { type: 'application/pdf' }),
    data: {
      measurements: Array.isArray(p.measurements) ? p.measurements : [],
      calibrations: p.calibrations && typeof p.calibrations === 'object' ? p.calibrations : {},
      ...(p.pageNames ? { pageNames: sanitizePageNames(p.pageNames, Number.MAX_SAFE_INTEGER) } : {}),
    },
  };
}

/** Page names of a project doc, validated against its page count (known once the PDF is open). */
export const projectPageNames = (d: ProjectDoc, numPages: number) => sanitizePageNames(d.pageNames, numPages);
