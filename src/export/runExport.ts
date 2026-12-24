/**
 * Export orchestration (main thread): collects the selection, original file
 * bytes and fonts, builds the file (PDF in a Web Worker with a main-thread
 * fallback; CSV inline) and saves it — via the File System Access save
 * picker when available and allowed, else a Blob download.
 */
import { noteNumbers } from '../state/noteNumbers';
import { rowTexts } from '../state/rowTexts';
import { FLOORS_COLUMN, filePageLabel, floorsText, pageName } from '../core/pageNames';
import regularFontUrl from './fonts/Alef-Regular.ttf?url';
import boldFontUrl from './fonts/Alef-Bold.ttf?url';
import logoUrl from './assets/gilboa-logo.png?url';
import logoMarkUrl from './assets/gilboa-mark.png?url';
import { useViewer } from '../state/store';
import { displayOrder } from '../state/pageOrder';
import { useUnits } from '../state/units';
import { sizeUnit } from '../core/units';
import { buildFloorMatrix } from '../core/floorMatrix';
import { downloadBlob } from '../components/ui/util';
import { buildExportCsv } from './csvExport';
import { docBytes, pageSizeMap, pageSpecs } from './sources';
import type { CsvOptions, ExportFormat, PdfBuildInput, PdfContentOptions, ProgressStage } from './types';
import { categoryKey, categoryName, kindOf, KIND_LABELS } from '../core/measurementEngine';
import { buildItemTable } from '../core/itemTable';
import { persistentMeasurements } from '../core/tempMeasurements';

const MIME: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export interface ExportRequest {
  format: ExportFormat;
  /** Global page numbers. */
  pages: number[];
  pdf: PdfContentOptions;
  csv: CsvOptions;
  /** File name (extension added when missing). */
  fileName: string;
  /** Ask where to save (showSaveFilePicker) when the browser supports it. */
  usePicker: boolean;
  /** false: only build the file and return it in `blob` (how = 'none'); the caller saves it (Save As). Default true. */
  deliver?: boolean;
}

export type ExportResult = { how: 'picker' | 'download' | 'none'; fileName: string; bytes: number; ms: number; blob: Blob };

export interface ExportHandle {
  promise: Promise<ExportResult>;
  cancel(): void;
}

export class ExportAbort extends Error {
  constructor() {
    super('הייצוא בוטל');
    this.name = 'AbortError';
  }
}

const STAGE_TEXT: Record<ProgressStage, string> = {
  load: 'טוען קבצים',
  pages: 'מעתיק דפים ומצייר מדידות',
  summary: 'יוצר טבלאות סיכום',
  save: 'שומר קובץ',
};
const STAGE_RANGE: Record<ProgressStage, [number, number]> = {
  load: [0.02, 0.12],
  pages: [0.12, 0.85],
  summary: [0.85, 0.9],
  save: [0.9, 1],
};

export type ProgressCb = (fraction: number, text: string) => void;

export const savePickerSupported = () =>
  typeof window !== 'undefined' && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';

/** Safe file name with the right extension. */
export function exportFileName(name: string, format: ExportFormat): string {
  const ext = `.${format}`;
  let base = (name || 'export').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim();
  base = base.replace(/\.(pdf|csv|xlsx)$/i, '');
  return (base || 'export') + ext;
}

let fontCache: Promise<{ regular: ArrayBuffer; bold: ArrayBuffer }> | null = null;
function loadFonts() {
  const get = (u: string) =>
    fetch(u).then((r) => {
      if (!r.ok) throw new Error(`טעינת הגופן נכשלה (${r.status})`);
      return r.arrayBuffer();
    });
  fontCache ??= Promise.all([get(regularFontUrl), get(boldFontUrl)]).then(([regular, bold]) => ({ regular, bold }));
  fontCache.catch(() => (fontCache = null));
  return fontCache;
}

/** The owner's logo for the notes report (the report is made without it when it cannot be read). */
async function loadLogo() {
  const get = (u: string): Promise<ArrayBuffer | undefined> =>
    fetch(u)
      .then((r) => (r.ok ? r.arrayBuffer() : undefined))
      .catch(() => undefined);
  const [full, mark] = await Promise.all([get(logoUrl), get(logoMarkUrl)]);
  return { full, mark };
}

type FileHandle = { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> };

async function pickTarget(req: ExportRequest, fileName: string): Promise<FileHandle | null> {
  if (!req.usePicker || !savePickerSupported()) return null;
  const mime = MIME[req.format];
  try {
    return await (window as unknown as { showSaveFilePicker(o: unknown): Promise<FileHandle> }).showSaveFilePicker({
      suggestedName: fileName,
      types: [{ description: req.format === 'xlsx' ? 'Excel' : req.format.toUpperCase(), accept: { [mime]: [`.${req.format}`] } }],
    });
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') throw new ExportAbort(); // user closed the picker
    return null; // SecurityError (iframe / no activation) etc. → plain download
  }
}

function buildInWorker(input: PdfBuildInput, transfer: ArrayBuffer[], onStage: (s: ProgressStage, d: number, t: number) => void, signal: { cancelled: boolean; onCancel?: () => void }) {
  return new Promise<Uint8Array>((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module', name: 'pdf-export' });
    } catch (e) {
      reject(Object.assign(new Error('worker unavailable'), { workerUnavailable: true, cause: e }));
      return;
    }
    let started = false;
    signal.onCancel = () => {
      w.terminate();
      reject(new ExportAbort());
    };
    w.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      started = true;
      if (m.type === 'progress') onStage(m.stage, m.done, m.total);
      else if (m.type === 'done') {
        w.terminate();
        resolve(m.bytes as Uint8Array);
      } else if (m.type === 'error') {
        w.terminate();
        reject(new Error(m.message));
      }
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      w.terminate();
      // A worker that never ran (module workers unsupported, CSP) → main-thread fallback.
      reject(Object.assign(new Error(ev.message || 'export worker failed'), { workerUnavailable: !started }));
    };
    w.postMessage({ type: 'build', input }, transfer);
  });
}

export function startExport(req: ExportRequest, onProgress: ProgressCb = () => {}): ExportHandle {
  const signal: { cancelled: boolean; onCancel?: () => void } = { cancelled: false };
  const t0 = performance.now();
  const fileName = exportFileName(req.fileName, req.format);
  // Ask for the target first: the picker needs the click's user activation.
  const targetP = pickTarget(req, fileName);

  const run = async (): Promise<ExportResult> => {
    const target = await targetP;
    const check = () => {
      if (signal.cancelled) throw new ExportAbort();
    };
    const s = useViewer.getState();
    // View-mode quick checks (temp) are never exported.
    const measurements = persistentMeasurements(s.measurements);
    const docs = s.docs;
    // item width / height in the exports follow the display unit (settings); ALOO / Gilboa stay in metres
    const su = sizeUnit(useUnits.getState().unit);
    // PDF: pages in the pages panel's display order (dragged there, or the tab order).
    const pages = pageSpecs(docs, req.pages, req.format === 'pdf' ? displayOrder() : undefined);
    if (!pages.length) throw new Error('לא נבחרו דפים לייצוא');
    let blob: Blob;
    if (req.format === 'csv') {
      onProgress(0.5, 'יוצר CSV');
      const csv = buildExportCsv(measurements, s.calibrations, s.categories, req.pages, req.csv, docs, su, rowTexts());
      blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    } else if (req.format === 'xlsx') {
      onProgress(0.2, 'טוען רכיב Excel');
      const { buildXlsx } = await import('./xlsxExport');
      check();
      onProgress(0.5, 'יוצר גיליון Excel');
      const pageSet = new Set(req.pages);
      const texts = rowTexts();
      const onPages = measurements.filter((m) => pageSet.has(m.page));
      const notes = onPages
        .filter((m) => (m.kind === 'note' || m.kind === 'text') && (m.text ?? '').trim())
        .map((m) => {
          const k = categoryKey(m);
          return [String(texts.noteNo(m) ?? ''), KIND_LABELS[kindOf(m)], texts.noteLabel(m), k ? categoryName(k, s.categories) : '', texts.page(m.page), (m.text ?? '').trim()];
        });
      const items = buildItemTable(onPages, s.calibrations, s.categories);
      const out = await buildXlsx({
        sizeUnit: su,
        items,
        floors: { header: FLOORS_COLUMN, text: (r) => floorsText(docs, r.byPage) },
        matrix: buildFloorMatrix(items, (p) => filePageLabel(docs, p), displayOrder()),
        notes,
        title: fileName.replace(/\.xlsx$/i, ''),
        dateText: new Date().toLocaleDateString('he-IL'),
        files: [...new Set(pages.map((p) => docs.find((d) => d.id === p.docId)?.name ?? p.docId))],
      });
      blob = new Blob([out as BlobPart], { type: MIME.xlsx });
    } else {
      onProgress(0.01, 'טוען גופנים וקבצים');
      const usedDocs = docs.filter((d) => pages.some((p) => p.docId === d.id));
      const [fonts, ...buffers] = await Promise.all([
        loadFonts(),
        ...(req.pdf.drawings ? usedDocs.map((d) => docBytes(d.id)) : []),
      ]);
      check();
      const bytes: Record<string, ArrayBuffer> = {};
      if (req.pdf.drawings) usedDocs.forEach((d, i) => (bytes[d.id] = buffers[i] as ArrayBuffer));
      const input: PdfBuildInput = {
        sizeUnit: su,
        docs: docs.map((d) => ({ id: d.id, name: d.name })),
        bytes,
        pages,
        pageSizes: pageSizeMap(s.pageSizes, pages),
        measurements,
        calibrations: s.calibrations,
        categories: s.categories,
        options: req.pdf,
        fonts,
        ...(req.pdf.notesReport ? { logo: await loadLogo() } : {}),
        title: fileName.replace(/\.pdf$/i, ''),
        dateText: new Date().toLocaleDateString('he-IL'),
        noteNumbers: Object.fromEntries(noteNumbers()),
        localPages: Object.fromEntries(docs.flatMap((d) => Array.from({ length: d.numPages }, (_, i) => [d.pageOffset + i + 1, i + 1]))),
        pageLabels: Object.fromEntries(
          pages.map((p) => {
            // Several files: "upper.pdf · עמ׳ 1". Note numbers start over in each file, so when the
            // report covers several files a named page ("קומה א") gets its file's name too.
            const name = pageName(docs, p.globalPage);
            const file = usedDocs.length > 1 ? docs.find((d) => d.id === p.docId)?.name : undefined;
            return [p.globalPage, name && file ? `${file} · ${name}` : filePageLabel(docs, p.globalPage)];
          }),
        ),
      };
      const onStage = (stage: ProgressStage, done: number, total: number) => {
        const [a, b] = STAGE_RANGE[stage];
        const frac = a + (b - a) * (total > 0 ? Math.min(1, done / total) : 0);
        const detail = stage === 'pages' ? ` (${Math.min(pages.length, Math.round(done))}/${pages.length})` : '';
        onProgress(frac, STAGE_TEXT[stage] + detail);
      };
      let out: Uint8Array;
      try {
        out = await buildInWorker(input, Object.values(bytes), onStage, signal);
      } catch (e) {
        if (!(e as { workerUnavailable?: boolean }).workerUnavailable) throw e;
        console.warn('[export] worker unavailable, building on the main thread', e);
        // The buffers were not transferred (worker never started) → still usable.
        const { buildExportPdf } = await import('./buildPdf');
        out = await buildExportPdf(input, onStage, () => signal.cancelled);
      }
      check();
      blob = new Blob([out as BlobPart], { type: 'application/pdf' });
    }
    check();
    let how: ExportResult['how'] = 'download';
    if (req.deliver === false) how = 'none';
    else if (target) {
      try {
        const wr = await target.createWritable();
        await wr.write(blob);
        await wr.close();
        how = 'picker';
      } catch (e) {
        console.warn('[export] writing via save picker failed, downloading instead', e);
        downloadBlob(blob, fileName);
      }
    } else downloadBlob(blob, fileName);
    const ms = Math.round(performance.now() - t0);
    console.info(`[export] ${req.format} ${pages.length} pages, ${blob.size} bytes in ${ms} ms`);
    onProgress(1, 'הסתיים');
    return { how, fileName, bytes: blob.size, ms, blob };
  };

  return {
    promise: run(),
    cancel: () => {
      if (signal.cancelled) return;
      signal.cancelled = true;
      signal.onCancel?.();
    },
  };
}
