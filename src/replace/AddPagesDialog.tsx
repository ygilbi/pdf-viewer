/** "הוסף עמודים": which pages of the picked PDFs to add (all are chosen to begin with). */
import { memo, useEffect, useRef, useState } from 'react';
import { getPdfClient } from '../core/pdfClient';
import { parsePageList } from '../tools/pdfOps';
import { applyAddPages, cancelAddPages, choosePages, useEditPages, type PageSource } from './editPages';

const BOX_W = 104;
const BOX_H = 92;

/** One page of a picked file; its picture is drawn once it is scrolled into view. */
const PageBox = memo(function PageBox({ source, local, on, onToggle }: { source: PageSource['doc']; local: number; on: boolean; onToggle(local: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = source.pageSizes[local - 1];
  useEffect(() => {
    const c = ref.current;
    if (!c || !size) return;
    let task: { cancel(): void } | null = null;
    let gone = false;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const t = getPdfClient().render({ page: source.pageOffset + local, scale: (BOX_W * 2) / size.width, priority: 0 });
      task = t;
      t.promise.then(
        (res) => {
          if (!gone) {
            c.width = res.bitmap.width;
            c.height = res.bitmap.height;
            c.getContext('2d')?.drawImage(res.bitmap, 0, 0);
          }
          res.bitmap.close();
        },
        () => {},
      );
    });
    io.observe(c);
    return () => {
      gone = true;
      io.disconnect();
      task?.cancel();
    };
  }, [source, local, size]);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={`עמוד ${local}`}
      data-testid="add-page-box"
      onClick={() => onToggle(local)}
      className={
        'relative flex flex-col items-center gap-1 rounded-md p-1.5 text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-white ' +
        (on ? 'bg-sky-900/60 text-white ring-2 ring-sky-400' : 'text-slate-400 ring-1 ring-slate-600 hover:ring-slate-400')
      }
    >
      <span className="flex items-center justify-center" style={{ width: BOX_W, height: BOX_H }}>
        <canvas ref={ref} className={'max-h-full max-w-full bg-white ' + (on ? '' : 'opacity-45')} />
      </span>
      {local}
      <span
        aria-hidden="true"
        className={'absolute end-1 top-1 flex h-5 w-5 items-center justify-center rounded border text-xs font-bold ' + (on ? 'border-sky-400 bg-sky-600 text-slate-950' : 'border-slate-400 bg-slate-800')}
      >
        {on ? '✓' : ''}
      </span>
    </button>
  );
});

function SourcePages({ source, index }: { source: PageSource; index: number }) {
  const [text, setText] = useState('');
  const n = source.doc.numPages;
  const parsed = text.trim() ? parsePageList(text, n) : null;
  const on = new Set(source.pages);
  const pagesRef = useRef(source.pages);
  pagesRef.current = source.pages;
  const toggle = useRef((l: number) => {
    setText('');
    const cur = pagesRef.current;
    choosePages(index, cur.includes(l) ? cur.filter((p) => p !== l) : [...cur, l]);
  }).current;
  const all = (yes: boolean) => {
    setText('');
    choosePages(index, yes ? Array.from({ length: n }, (_, i) => i + 1) : []);
  };
  const link = 'rounded px-2 py-1 text-xs text-sky-300 hover:bg-slate-700';
  return (
    <section className="mb-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold text-white" dir="auto">
          {source.file.name}
        </h3>
        <span className="text-xs text-slate-400">
          נבחרו {source.pages.length} מתוך {n}
        </span>
        <button type="button" className={link} onClick={() => all(true)}>
          בחר הכול
        </button>
        <button type="button" className={link} onClick={() => all(false)} data-testid="add-pages-none">
          נקה
        </button>
        <label className="flex items-center gap-1 text-xs text-slate-400">
          עמודים:
          <input
            value={text}
            dir="ltr"
            placeholder="1-3, 5"
            data-testid="add-pages-range"
            onChange={(e) => {
              setText(e.target.value);
              const r = parsePageList(e.target.value, n);
              if (r.ok) choosePages(index, r.pages);
            }}
            className="h-7 w-28 rounded border border-slate-600 bg-slate-900 px-2 text-xs text-slate-100"
          />
        </label>
        {parsed && !parsed.ok && <span className="text-xs text-amber-300">{parsed.error}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: n }, (_, i) => (
          <PageBox key={i} source={source.doc} local={i + 1} on={on.has(i + 1)} onToggle={toggle} />
        ))}
      </div>
    </section>
  );
}

export function AddPagesDialog() {
  const pick = useEditPages((s) => s.pick);
  const box = useRef<HTMLDivElement>(null);
  const total = pick?.sources.reduce((n, s) => n + s.doc.numPages, 0) ?? 0;
  const open = total > 1;
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  if (!pick || !open) return null;
  const count = pick.sources.reduce((n, s) => n + s.pages.length, 0);
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 p-2 sm:p-4">
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-pages-title"
        dir="rtl"
        data-testid="add-pages-dialog"
        onKeyDown={(e) => {
          e.stopPropagation(); // the drawing's shortcuts stay quiet behind the window
          if (e.key === 'Escape') void cancelAddPages();
        }}
        className="flex max-h-full w-[min(46rem,100%)] flex-col rounded-xl border border-slate-600 bg-slate-800 text-slate-200 shadow-2xl outline-none"
      >
        <div className="border-b border-slate-700 p-4">
          <h2 id="add-pages-title" className="text-base font-bold text-white">
            אילו עמודים להוסיף?
          </h2>
          <p className="mt-1 text-xs text-slate-400">{pick.after > 0 ? `העמודים ייכנסו אחרי דף ${pick.after}.` : 'העמודים ייכנסו בתחילת הקובץ.'}</p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {pick.sources.map((s, i) => (
            <SourcePages key={s.doc.id} source={s} index={i} />
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-700 p-3">
          <button type="button" onClick={() => void cancelAddPages()} data-testid="add-pages-cancel" className="h-9 rounded-md px-4 text-sm text-slate-300 hover:bg-slate-700">
            ביטול
          </button>
          <button
            type="button"
            data-testid="add-pages-apply"
            disabled={!count}
            onClick={() => void applyAddPages()}
            className="h-9 rounded-md bg-sky-600 px-5 text-sm font-bold text-slate-950 hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {count === 0 ? 'לא נבחרו עמודים' : count === 1 ? 'הוסף עמוד אחד' : `הוסף ${count} עמודים`}
          </button>
        </div>
      </div>
    </div>
  );
}
