/**
 * Project file (.apdf): the open PDFs plus everything done on them — measurements, count markers,
 * markup, calibrations, categories, page names — in one file to keep, send or reopen later
 * (on any device). A ZIP: `project.json` + `files/1.pdf`, `files/2.pdf`… in tab order.
 *
 * Opening one writes each file's data to the per-file store (IndexedDB, the same place the app
 * keeps data of a PDF between visits) and then opens the PDFs as usual, so restoring is the normal path.
 */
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
}

export interface ProjectManifest {
  format: typeof FORMAT;
  v: 1;
  savedAt: string;
  categories: Category[];
  docs: ProjectDoc[];
}


/** The manifest for `docs` (already in tab order), with LOCAL page numbers per file. */
export function buildManifest(
  docs: readonly WorkspaceDoc[],
  measurements: readonly AreaMeasurement[],
  calibrations: Readonly<Record<number, Calibration>>,
  categories: Category[],
  savedAt = new Date().toISOString(),
): ProjectManifest {
  const keep = persistentMeasurements([...measurements]);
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
  };
}

export async function packProject(manifest: ProjectManifest, pdfs: ArrayBuffer[]): Promise<Blob> {
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(manifest));
  manifest.docs.forEach((d, i) => zip.file(d.file, pdfs[i], { compression: 'STORE' })); // PDFs are compressed already
  return zip.generateAsync({ type: 'blob', mimeType: PROJECT_MIME, compression: 'DEFLATE' });
}

export interface UnpackedProject {
  manifest: ProjectManifest;
  files: File[];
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
  }
  if (!files.length) throw new Error('בקובץ הפרויקט אין קובצי PDF');
  return { manifest: { ...m, docs, categories: Array.isArray(m.categories) ? m.categories : [] }, files };
}

/** Page names of a project doc, validated against its page count (known once the PDF is open). */
export const projectPageNames = (d: ProjectDoc, numPages: number) => sanitizePageNames(d.pageNames, numPages);
