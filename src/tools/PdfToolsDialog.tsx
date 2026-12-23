/**
 * "כלי PDF" window (top bar → כלי PDF, or the start screen): five page-level tools in the spirit of
 * online PDF toolkits, kept minimal — merge, extract / split, organize (reorder / rotate / delete),
 * compress. Works on the open files or on files picked from the computer; results are new files
 * (saved under a name the user picks, or opened in the app) and the originals are never changed.
 * Rotate alone acts on the open file in place, turning its marks with it.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { useViewer } from '../state/store';
import { useFileQueue } from '../state/fileQueue';
import { docBytes } from '../export/sources';
import { chooseTarget, writeTarget } from './saveFile';
import type { OrganizedPage } from './pdfOps';
import { RotateTool } from './RotateTool';

export type ToolId = 'rotate' | 'merge' | 'split' | 'organize' | 'compress';

export const usePdfTools = create<{ open: boolean; tool: ToolId | null }>(() => ({ open: false, tool: null }));
export const openPdfTools = (tool: ToolId | null = null) => usePdfTools.setState({ open: true, tool });
export const closePdfTools = () => usePdfTools.setState({ open: false, tool: null });

const TOOLS: { id: ToolId; title: string; hint: string; icon: ReactNode }[] = [
  { id: 'rotate', title: 'סיבוב עמודים', hint: 'בקובץ הפתוח, יחד עם הסימונים', icon: <Glyph d="M19 12a7 7 0 1 1-2.05-4.95M17 3v4.5h-4.5" /> },
  { id: 'merge', title: 'מיזוג', hint: 'כמה קבצים לקובץ אחד', icon: <Glyph d="M6 4h7l5 5v11H6zM13 4v5h5M9 14h6M12 11v6" /> },
  { id: 'split', title: 'פיצול וחילוץ', hint: 'עמודים נבחרים לקובץ חדש', icon: <Glyph d="M6 4h7l5 5v11H6zM13 4v5h5M6 14h12" /> },
  { id: 'organize', title: 'סידור עמודים', hint: 'סדר, סיבוב ומחיקה', icon: <Glyph d="M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v6H4zM16 15l2 2-2 2M13 17h5" /> },
  { id: 'compress', title: 'דחיסה', hint: 'הקטנת גודל הקובץ', icon: <Glyph d="M6 4h7l5 5v11H6zM13 4v5h5M12 11v7M9 15l3 3 3-3" /> },
];

function Glyph({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

// ---------------------------------------------------------------- sources

interface Source {
  key: string;
  name: string;
  load(): Promise<ArrayBuffer>;
}

let fileSeq = 0;
const fromFile = (f: File): Source => ({ key: `f${++fileSeq}`, name: f.name, load: () => f.arrayBuffer() });

function useOpenSources(): Source[] {
  const docs = useViewer((s) => s.docs);
  return useMemo(() => docs.map((d) => ({ key: `d:${d.id}`, name: d.name, load: () => docBytes(d.id) })), [docs]);
}

function pickFiles(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

// ---------------------------------------------------------------- result

interface Result {
  blob: Blob;
  name: string;
  kind: 'pdf' | 'zip';
  text: string;
}

const pdfBlob = (b: Uint8Array) => new Blob([b as BlobPart], { type: 'application/pdf' });

function ResultCard({ result, onDone }: { result: Result; onDone(): void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div role="status" className="space-y-3 rounded-md border border-sky-700 bg-slate-900 p-3 text-sm" data-testid="pdf-tools-result">
      <p>{result.text}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryBtn}
          data-testid="pdf-tools-save"
          onClick={() => {
            setErr(null);
            void chooseTarget(result.name, result.kind)
              .then(async (t) => {
                if (!t) return;
                await writeTarget(t, result.blob);
                setSaved(t.name);
              })
              .catch((e) => setErr(`השמירה נכשלה: ${e instanceof Error ? e.message : String(e)}`));
          }}
        >
          שמור…
        </button>
        {result.kind === 'pdf' && (
          <button
            type="button"
            className={secondaryBtn}
            data-testid="pdf-tools-open"
            onClick={() => {
              useFileQueue.getState().addFiles([new File([result.blob], result.name, { type: 'application/pdf' })]);
              onDone();
            }}
          >
            פתח בתוכנה
          </button>
        )}
      </div>
      {saved && <p className="text-xs text-slate-300">נשמר: <span dir="auto">{saved}</span></p>}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

const primaryBtn =
  'min-h-10 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryBtn =
  'min-h-10 rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50';
const iconBtn = 'flex h-8 w-8 items-center justify-center rounded text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-30';

/** Runs a tool action with a busy flag and an error line. */
function useRunner() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const run = async (fn: () => Promise<Result>) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, result, run, reset: () => setResult(null) };
}

/** One source file: the open files plus "from the computer…". */
function SourceSelect({ value, onChange }: { value: Source | null; onChange(s: Source | null): void }) {
  const open = useOpenSources();
  const [extra, setExtra] = useState<Source[]>([]);
  const all = [...open, ...extra];
  useEffect(() => {
    if (!value && open.length) onChange(open[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.length]);
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-slate-400">קובץ</span>
      <select
        className="min-h-10 rounded-md border border-slate-600 bg-slate-900 px-2 text-slate-100"
        value={value?.key ?? ''}
        data-testid="pdf-tools-source"
        onChange={async (e) => {
          if (e.target.value === '__pick') {
            const [f] = await pickFiles(false);
            if (f) {
              const s = fromFile(f);
              setExtra((x) => [...x, s]);
              onChange(s);
            }
            return;
          }
          onChange(all.find((s) => s.key === e.target.value) ?? null);
        }}
      >
        {!value && <option value="">בחרו קובץ…</option>}
        {all.map((s) => (
          <option key={s.key} value={s.key}>
            {s.name}
          </option>
        ))}
        <option value="__pick">קובץ מהמחשב…</option>
      </select>
    </label>
  );
}

// ---------------------------------------------------------------- tools

function MergeTool({ onDone }: { onDone(): void }) {
  const open = useOpenSources();
  const [list, setList] = useState<Source[]>(open);
  const r = useRunner();
  const move = (i: number, d: number) =>
    setList((l) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const n = [...l];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  return (
    <div className="space-y-3">
      <ol className="space-y-1" data-testid="pdf-tools-merge-list">
        {list.map((s, i) => (
          <li key={s.key} className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm">
            <span className="w-5 shrink-0 text-center font-mono text-xs text-slate-500">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate" dir="auto">
              {s.name}
            </span>
            <button type="button" className={iconBtn} aria-label="הזז למעלה" disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button type="button" className={iconBtn} aria-label="הזז למטה" disabled={i === list.length - 1} onClick={() => move(i, 1)}>
              ↓
            </button>
            <button type="button" className={iconBtn} aria-label="הסר מהרשימה" onClick={() => setList((l) => l.filter((x) => x !== s))}>
              ×
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className={secondaryBtn}
        data-testid="pdf-tools-merge-add"
        onClick={async () => {
          const files = await pickFiles(true);
          if (files.length) setList((l) => [...l, ...files.map(fromFile)]);
        }}
      >
        + הוסף קבצים
      </button>
      <div>
        <button
          type="button"
          className={primaryBtn}
          disabled={list.length < 2 || r.busy}
          data-testid="pdf-tools-run"
          onClick={() =>
            r.run(async () => {
              const { mergePdfs, pageCount } = await import('./pdfOps');
              const inputs = await Promise.all(list.map(async (s) => ({ bytes: await s.load() })));
              const out = await mergePdfs(inputs);
              return { blob: pdfBlob(out), name: 'מיזוג.pdf', kind: 'pdf', text: `${list.length} קבצים מוזגו לקובץ אחד (${await pageCount(out)} עמודים).` };
            })
          }
        >
          {r.busy ? 'ממזג…' : 'מזג'}
        </button>
        {list.length < 2 && <span className="ms-3 text-xs text-slate-400">צריך לפחות שני קבצים</span>}
      </div>
      {r.error && <p className="text-sm text-red-400">{r.error}</p>}
      {r.result && <ResultCard result={r.result} onDone={onDone} />}
    </div>
  );
}

function SplitTool({ onDone }: { onDone(): void }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [mode, setMode] = useState<'extract' | 'ranges' | 'each'>('extract');
  const [text, setText] = useState('');
  const r = useRunner();
  useEffect(() => {
    let alive = true;
    setCount(null);
    if (src)
      void src
        .load()
        .then(async (b) => (await import('./pdfOps')).pageCount(b))
        .then((n) => alive && setCount(n))
        .catch(() => alive && setCount(0));
    return () => {
      alive = false;
    };
  }, [src]);
  return (
    <div className="space-y-3">
      <SourceSelect value={src} onChange={setSrc} />
      {count !== null && <p className="text-xs text-slate-400">{count} עמודים בקובץ</p>}
      <fieldset className="space-y-1 text-sm">
        <legend className="sr-only">סוג הפיצול</legend>
        {(
          [
            ['extract', 'חילוץ עמודים לקובץ אחד', 'למשל 1-3, 7'],
            ['ranges', 'פיצול לכמה קבצים לפי טווחים', 'קובץ לכל טווח, למשל 1-3, 4-6'],
            ['each', 'קובץ לכל עמוד', 'כל העמודים, בקובץ ZIP'],
          ] as const
        ).map(([id, label, hint]) => (
          <label key={id} className="flex items-start gap-2">
            <input type="radio" name="split-mode" className="mt-1 accent-sky-600" checked={mode === id} onChange={() => setMode(id)} />
            <span>
              {label}
              <span className="block text-[11px] text-slate-400">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode !== 'each' && (
        <label className="flex items-center gap-2 text-sm">
          <span className="shrink-0 text-slate-400">עמודים:</span>
          <input
            type="text"
            dir="ltr"
            value={text}
            placeholder={mode === 'extract' ? '1-3, 7' : '1-3, 4-6'}
            data-testid="pdf-tools-pages"
            onChange={(e) => setText(e.target.value)}
            className="min-h-10 flex-1 rounded-md border border-slate-600 bg-slate-900 px-2 font-mono text-slate-100"
          />
        </label>
      )}
      <button
        type="button"
        className={primaryBtn}
        disabled={!src || !count || r.busy}
        data-testid="pdf-tools-run"
        onClick={() =>
          r.run(async () => {
            const ops = await import('./pdfOps');
            const bytes = await src!.load();
            if (mode === 'extract') {
              const p = ops.parsePageList(text, count!);
              if (!p.ok) throw new Error(p.error);
              const out = await ops.extractPages(bytes, p.pages);
              return { blob: pdfBlob(out), name: ops.derivedName(src!.name, 'עמודים'), kind: 'pdf', text: p.pages.length === 1 ? 'עמוד אחד חולץ לקובץ חדש.' : `${p.pages.length} עמודים חולצו לקובץ חדש.` };
            }
            let groups: number[][];
            if (mode === 'each') groups = Array.from({ length: count! }, (_, i) => [i + 1]);
            else {
              const g = ops.parseRanges(text, count!);
              if (!g.ok) throw new Error(g.error);
              groups = g.groups;
            }
            const parts = await ops.splitPdf(bytes, groups);
            const { default: JSZip } = await import('jszip');
            const zip = new JSZip();
            const base = src!.name.replace(/\.pdf$/i, '');
            parts.forEach((b, i) => {
              const g = groups[i];
              const label = g.length === 1 ? `${g[0]}` : `${g[0]}-${g[g.length - 1]}`;
              zip.file(`${base}-${label}.pdf`, b);
            });
            const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
            return { blob, name: `${base}-פיצול.zip`, kind: 'zip', text: `${parts.length} קבצים, ארוזים בקובץ ZIP אחד.` };
          })
        }
      >
        {r.busy ? 'מעבד…' : mode === 'extract' ? 'חלץ' : 'פצל'}
      </button>
      {r.error && <p className="text-sm text-red-400">{r.error}</p>}
      {r.result && <ResultCard result={r.result} onDone={onDone} />}
    </div>
  );
}

/** Small page images for the organize grid (pdf.js, sequential, low resolution). */
function useThumbs(bytes: ArrayBuffer | null): { count: number; urls: (string | null)[] } {
  const [state, setState] = useState<{ count: number; urls: (string | null)[] }>({ count: 0, urls: [] });
  useEffect(() => {
    if (!bytes) return;
    let alive = true;
    let destroy: (() => void) | null = null;
    void (async () => {
      const [pdfjs, { default: workerUrl }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
      if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), verbosity: 0 });
      destroy = () => void task.destroy().catch(() => {});
      const doc = await task.promise;
      const n = doc.numPages;
      const urls: (string | null)[] = Array(n).fill(null);
      if (alive) setState({ count: n, urls: [...urls] });
      for (let i = 1; i <= n && alive; i++) {
        const page = await doc.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 160 / Math.max(vp1.width, vp1.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp, canvas } as Parameters<typeof page.render>[0]).promise;
        urls[i - 1] = canvas.toDataURL('image/jpeg', 0.7);
        page.cleanup();
        if (alive) setState({ count: n, urls: [...urls] });
      }
    })().catch(() => alive && setState((s) => s));
    return () => {
      alive = false;
      destroy?.();
    };
  }, [bytes]);
  return state;
}

function OrganizeTool({ onDone }: { onDone(): void }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [layout, setLayout] = useState<OrganizedPage[]>([]);
  const drag = useRef<number | null>(null);
  const thumbs = useThumbs(bytes);
  const r = useRunner();
  useEffect(() => {
    setBytes(null);
    setLayout([]);
    if (src) void src.load().then(setBytes);
  }, [src]);
  useEffect(() => {
    setLayout(Array.from({ length: thumbs.count }, (_, i) => ({ page: i + 1, rotate: 0 })));
  }, [thumbs.count]);
  const moveTo = (from: number, to: number) =>
    setLayout((l) => {
      if (to < 0 || to >= l.length || from === to) return l;
      const n = [...l];
      const [x] = n.splice(from, 1);
      n.splice(to, 0, x);
      return n;
    });
  const changed = layout.length !== thumbs.count || layout.some((l, i) => l.page !== i + 1 || l.rotate % 360 !== 0);
  return (
    <div className="space-y-3">
      <SourceSelect value={src} onChange={setSrc} />
      {src && !thumbs.count && <p className="text-xs text-slate-400">טוען עמודים…</p>}
      {layout.length > 0 && <p className="text-xs text-slate-400">גררו עמוד כדי להזיז אותו · ↻ סיבוב · × מחיקה</p>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2" data-testid="pdf-tools-pages-grid">
        {layout.map((l, i) => (
          <li
            key={`${l.page}`}
            draggable
            onDragStart={() => (drag.current = i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag.current !== null) moveTo(drag.current, i);
              drag.current = null;
            }}
            className="flex cursor-grab flex-col items-center gap-1 rounded-md border border-slate-700 bg-slate-900 p-1.5"
          >
            <div className="flex h-28 w-full items-center justify-center overflow-hidden">
              {thumbs.urls[l.page - 1] ? (
                <img src={thumbs.urls[l.page - 1]!} alt={`עמוד ${l.page}`} className="max-h-28 max-w-full bg-white shadow transition-transform" style={{ transform: `rotate(${l.rotate}deg)` }} draggable={false} />
              ) : (
                <span className="text-xs text-slate-500">…</span>
              )}
            </div>
            <div className="flex w-full items-center justify-between text-xs">
              <button type="button" className={iconBtn} aria-label={`הזז את עמוד ${l.page} אחורה`} disabled={i === 0} onClick={() => moveTo(i, i - 1)}>
                →
              </button>
              <span className="font-mono text-slate-400">{l.page}</span>
              <button type="button" className={iconBtn} aria-label={`הזז את עמוד ${l.page} קדימה`} disabled={i === layout.length - 1} onClick={() => moveTo(i, i + 1)}>
                ←
              </button>
            </div>
            <div className="flex gap-1">
              <button type="button" className={iconBtn} aria-label={`סובב את עמוד ${l.page}`} onClick={() => setLayout((x) => x.map((y, j) => (j === i ? { ...y, rotate: (y.rotate + 90) % 360 } : y)))}>
                ↻
              </button>
              <button type="button" className={iconBtn} aria-label={`מחק את עמוד ${l.page}`} disabled={layout.length === 1} onClick={() => setLayout((x) => x.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={primaryBtn}
        disabled={!bytes || !layout.length || !changed || r.busy}
        data-testid="pdf-tools-run"
        onClick={() =>
          r.run(async () => {
            const ops = await import('./pdfOps');
            const out = await ops.organizePdf(bytes!, layout);
            return { blob: pdfBlob(out), name: ops.derivedName(src!.name, 'מסודר'), kind: 'pdf', text: `הקובץ החדש: ${layout.length} עמודים.` };
          })
        }
      >
        {r.busy ? 'מעבד…' : 'צור קובץ מסודר'}
      </button>
      {r.error && <p className="text-sm text-red-400">{r.error}</p>}
      {r.result && <ResultCard result={r.result} onDone={onDone} />}
    </div>
  );
}

function CompressTool({ onDone }: { onDone(): void }) {
  const [src, setSrc] = useState<Source | null>(null);
  const r = useRunner();
  return (
    <div className="space-y-3">
      <SourceSelect value={src} onChange={setSrc} />
      <p className="text-xs text-slate-400">דחיסה בלי פגיעה באיכות: השרטוטים נשארים וקטוריים. בקבצים סרוקים החיסכון קטן יותר.</p>
      <button
        type="button"
        className={primaryBtn}
        disabled={!src || r.busy}
        data-testid="pdf-tools-run"
        onClick={() =>
          r.run(async () => {
            const ops = await import('./pdfOps');
            const c = await ops.compressPdf(await src!.load());
            if (!c.smaller) throw new Error(`הקובץ כבר דחוס (${ops.formatSize(c.before)}), אין מה להקטין.`);
            const pct = Math.round((1 - c.after / c.before) * 100);
            return { blob: pdfBlob(c.bytes), name: ops.derivedName(src!.name, 'דחוס'), kind: 'pdf', text: `${ops.formatSize(c.before)} ← ${ops.formatSize(c.after)} (קטן ב-${pct}%)` };
          })
        }
      >
        {r.busy ? 'דוחס…' : 'דחוס'}
      </button>
      {r.error && <p className="text-sm text-slate-300">{r.error}</p>}
      {r.result && <ResultCard result={r.result} onDone={onDone} />}
    </div>
  );
}

// ---------------------------------------------------------------- window

export function PdfToolsDialog() {
  const open = usePdfTools((s) => s.open);
  return open ? <PdfToolsBody /> : null;
}

function PdfToolsBody() {
  const tool = usePdfTools((s) => s.tool);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closePdfTools();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);
  const current = TOOLS.find((t) => t.id === tool) ?? null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
      dir="rtl"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closePdfTools();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-tools-title"
        data-testid="pdf-tools-dialog"
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-600 bg-slate-800 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between border-b border-slate-700 bg-slate-900 ps-4">
          <div className="flex items-center gap-2">
            {current && (
              <button type="button" className="text-sm text-slate-400 hover:text-white" onClick={() => usePdfTools.setState({ tool: null })} data-testid="pdf-tools-back">
                כלי PDF ‹
              </button>
            )}
            <h2 id="pdf-tools-title" className="text-base font-semibold">
              {current ? current.title : 'כלי PDF'}
            </h2>
          </div>
          <button type="button" onClick={closePdfTools} aria-label="סגור" data-testid="pdf-tools-close" className="flex h-11 w-11 items-center justify-center text-lg text-slate-400 hover:bg-slate-700 hover:text-white">
            ×
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-4">
          {!current ? (
            <ul className="grid grid-cols-2 gap-3" data-testid="pdf-tools-list">
              {TOOLS.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    data-testid={`pdf-tools-${t.id}`}
                    onClick={() => usePdfTools.setState({ tool: t.id })}
                    className="flex h-full w-full items-start gap-3 rounded-lg border border-slate-600 bg-slate-900 p-3 text-start hover:border-sky-600 hover:bg-slate-700/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <span className="text-sky-600">{t.icon}</span>
                    <span>
                      <span className="block text-sm font-semibold">{t.title}</span>
                      <span className="block text-xs text-slate-400">{t.hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : current.id === 'rotate' ? (
            <RotateTool />
          ) : current.id === 'merge' ? (
            <MergeTool onDone={closePdfTools} />
          ) : current.id === 'split' ? (
            <SplitTool onDone={closePdfTools} />
          ) : current.id === 'organize' ? (
            <OrganizeTool onDone={closePdfTools} />
          ) : (
            <CompressTool onDone={closePdfTools} />
          )}
          <p className="mt-4 text-[11px] text-slate-500">הקבצים מעובדים במחשב שלך ולא נשלחים לשום מקום. הקובץ המקורי לא משתנה.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
