/** "סיבוב עמודים": turns pages of the file on screen, in place, together with their marks. */
import { useEffect, useRef, useState } from 'react';
import { getPdfClient } from '../core/pdfClient';
import type { Turn } from '../core/rotatePage';
import { turnPages, undoEditPages, useEditPages } from '../replace/editPages';
import { useViewer } from '../state/store';

const BOX = 200;

/** The shown page, as it is now. */
function PagePreview({ page, width, height }: { page: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const k = BOX / Math.max(width, height, 1);
  useEffect(() => {
    let gone = false;
    const task = getPdfClient().render({ page, scale: k * 2, priority: 60 });
    task.promise.then(
      (r) => {
        const c = ref.current;
        if (!gone && c) {
          c.width = r.bitmap.width;
          c.height = r.bitmap.height;
          c.getContext('2d')?.drawImage(r.bitmap, 0, 0);
        }
        r.bitmap.close();
      },
      () => {},
    );
    return () => {
      gone = true;
      task.cancel();
    };
  }, [page, k]);
  return <canvas ref={ref} data-testid="rotate-preview" className="bg-white shadow" style={{ width: width * k, height: height * k }} />;
}

const TURNS: { turn: Turn; label: string; icon: string }[] = [
  { turn: 270, label: '90° שמאלה', icon: '↺' },
  { turn: 90, label: '90° ימינה', icon: '↻' },
  { turn: 180, label: '180°', icon: '⇅' },
];

export function RotateTool() {
  const docs = useViewer((s) => s.docs);
  const currentPage = useViewer((s) => s.currentPage);
  const measurements = useViewer((s) => s.measurements);
  const { busy, error, message, undo } = useEditPages();
  const [mode, setMode] = useState<'current' | 'all' | 'list'>('current');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const doc = docs.find((d) => currentPage > d.pageOffset && currentPage <= d.pageOffset + d.numPages);
  if (!doc) return <p className="text-sm text-slate-300">כדי לסובב עמודים פותחים קודם קובץ. לסיבוב בלי לפתוח אותו: "סידור עמודים".</p>;
  const local = currentPage - doc.pageOffset;
  const size = doc.pageSizes[local - 1];
  const hasTextEdits = measurements.some((m) => m.kind === 'textEdit' && m.page > doc.pageOffset && m.page <= doc.pageOffset + doc.numPages);

  const run = async (turn: Turn) => {
    setProblem(null);
    let pages = [local];
    if (mode === 'all') pages = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    if (mode === 'list') {
      const { parsePageList } = await import('./pdfOps');
      const p = parsePageList(text, doc.numPages);
      if (!p.ok) return setProblem(p.error);
      pages = p.pages;
    }
    await turnPages(doc.id, pages, turn);
  };
  const modes = [
    ['current', `העמוד המוצג (${local})`],
    ...(doc.numPages > 1 ? [['all', `כל ${doc.numPages} העמודים`], ['list', 'עמודים נבחרים']] : []),
  ] as [typeof mode, string][];

  return (
    <div className="space-y-3" data-testid="rotate-tool">
      <p className="truncate text-sm text-slate-300" title={doc.name}>
        {doc.name}
      </p>
      <div className="flex items-center justify-center rounded-md bg-slate-900" style={{ height: BOX + 24 }}>
        {size && <PagePreview key={doc.id} page={currentPage} width={size.width} height={size.height} />}
      </div>
      <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="אילו עמודים לסובב">
        {modes.map(([id, label]) => (
          <label key={id} className="flex items-center gap-1.5">
            <input type="radio" name="rotate-pages" checked={mode === id} onChange={() => setMode(id)} data-testid={`rotate-mode-${id}`} />
            {label}
          </label>
        ))}
      </div>
      {mode === 'list' && (
        <input
          type="text"
          dir="ltr"
          value={text}
          placeholder="1-3, 7"
          aria-label="עמודים לסיבוב"
          data-testid="rotate-pages"
          onChange={(e) => setText(e.target.value)}
          className="min-h-10 w-full rounded-md border border-slate-600 bg-slate-900 px-2 font-mono text-sm text-slate-100"
        />
      )}
      <div className="grid grid-cols-3 gap-2">
        {TURNS.map((t) => (
          <button
            key={t.turn}
            type="button"
            disabled={!!busy}
            data-testid={`rotate-${t.turn}`}
            onClick={() => void run(t.turn)}
            className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-sky-700 px-2 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
          >
            <span aria-hidden="true" className="text-lg">
              {t.icon}
            </span>
            {t.label}
          </button>
        ))}
      </div>
      <div role="status" data-testid="rotate-status" className="flex min-h-6 items-center gap-2 text-sm">
        {problem || error ? (
          <span className="text-red-400">{problem ?? error}</span>
        ) : (
          <span className="text-emerald-300">{busy === 'rotate' ? 'מסובב…' : busy === 'undo' ? 'מבטל…' : message}</span>
        )}
        {undo && !busy && (
          <button type="button" onClick={() => void undoEditPages()} data-testid="rotate-undo" className="rounded px-1.5 font-bold text-sky-300 underline hover:bg-slate-700">
            בטל
          </button>
        )}
      </div>
      {hasTextEdits && <p className="text-xs text-amber-300">בקובץ יש עריכות טקסט. טקסט ערוך נשאר ישר גם כשהשרטוט מסתובב, לכן כדאי לבדוק אותו אחרי הסיבוב.</p>}
    </div>
  );
}
