import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useViewer } from '../../state/store';
import { useUi } from '../../state/uiStore';
import { copyMarkers, pasteMarkers, useMarkerClip } from '../../state/markerClipboardStore';
import { kindOf } from '../../core/measurementEngine';
import { clipMarkerCount, isCopyable, itemDisplayName, selectionCount } from '../../core/markerClipboard';

const KIND_NAME: Record<string, string> = {
  area: 'שטח',
  deduct: 'פתח',
  length: 'אורך',
  note: 'הערה',
  text: 'טקסט',
  arrow: 'חץ',
  cloud: 'ענן',
  rect: 'מלבן',
  ellipse: 'אליפסה',
  pen: 'שרטוט',
  highlight: 'מרקר',
  signature: 'חתימה',
};

/**
 * Copy / paste of count markers between floors (edit mode):
 * - "העתק סימונים" (Ctrl+C): pick whole count items of this page and/or the markers picked with Shift+click.
 * - "הדבק" (Ctrl+V): choose the target pages (any open file); markers land on the same spot.
 * The clipboard is kept in localStorage, so a floor opened later (alone) can still receive it.
 */
export function MarkerClipboardUi() {
  const editMode = useUi((s) => s.editMode);
  const dialog = useMarkerClip((s) => s.dialog);
  const notice = useMarkerClip((s) => s.notice);
  const sel = useMarkerClip((s) => s.sel);
  const whole = useMarkerClip((s) => s.whole);
  const clip = useMarkerClip((s) => s.clip);
  const page = useViewer((s) => s.currentPage);
  const measurements = useViewer((s) => s.measurements);
  const drawing = useViewer((s) => s.draft.length > 0 || s.tool === 'count');

  const pageItems = useMemo(() => measurements.filter((m) => m.page === page && isCopyable(m)), [measurements, page]);
  const picked = selectionCount(sel, pageItems) + whole.filter((id) => pageItems.some((m) => m.id === id)).length;

  if (!editMode) return null;
  const showCopy = pageItems.length > 0 && !drawing;
  const showPaste = !!clip && !drawing;

  return (
    <>
      {(showCopy || showPaste || notice) && (
        <div className="pointer-events-none flex flex-col items-center gap-1.5" data-viewer-ui dir="rtl">
          {notice && (
            <div role="status" data-testid="marker-clip-notice" className="max-w-[calc(100vw-2rem)] rounded-md bg-slate-900/95 px-3 py-1.5 text-center text-xs text-slate-100 shadow-lg ring-1 ring-slate-600">
              {notice}
            </div>
          )}
          {(showCopy || showPaste) && (
            <div className="pointer-events-auto flex gap-2">
              {showCopy && (
                <button
                  type="button"
                  data-testid="marker-copy"
                  onClick={() => useMarkerClip.getState().openDialog('copy')}
                  title="העתקה לקומות אחרות (Ctrl+C). Shift+גרירה = תיבת בחירה, Shift+לחיצה = סימון בודד."
                  className="rounded-md bg-sky-700 px-3 py-2 text-sm font-bold text-white shadow-lg shadow-black/40 ring-2 ring-white/70 hover:bg-sky-600 active:scale-95"
                >
                  ⧉ העתק{picked ? ` (${picked} נבחרו)` : ''}
                </button>
              )}
              {showPaste && (
                <button
                  type="button"
                  data-testid="marker-paste"
                  onClick={() => useMarkerClip.getState().openDialog('paste')}
                  title="הדבקה באותו מקום בעמודים שתבחר (Ctrl+V = לעמוד הזה, Ctrl+Shift+V = לבחירת עמודים)"
                  className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-bold text-white shadow-lg shadow-black/40 ring-2 ring-white/70 hover:bg-emerald-600 active:scale-95"
                >
                  📋 הדבק ({clipMarkerCount(clip!)})
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {dialog === 'copy' && <CopyDialog picked={picked} />}
      {dialog === 'paste' && clip && <PasteDialog />}
    </>
  );
}

function Shell({ title, testId, onClose, children }: { title: string; testId: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button[data-primary], input')?.focus();
  }, []);
  // Portaled to <body>: the bottom slot is its own stacking context, under the viewer.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-2 sm:p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        dir="rtl"
        data-testid={testId}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        className="flex max-h-[calc(100dvh-1rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-600/80 bg-slate-800 text-slate-200 shadow-2xl shadow-black/60"
      >
        <header className="border-b border-slate-700 px-5 py-3 text-base font-bold">{title}</header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const close = () => useMarkerClip.getState().openDialog(null);

function CopyDialog({ picked }: { picked: number }) {
  const page = useViewer((s) => s.currentPage);
  const measurements = useViewer((s) => s.measurements);
  const items = useMemo(() => measurements.filter((m) => m.page === page && isCopyable(m)), [measurements, page]);
  const selectedId = useViewer((s) => s.selectedId);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(picked ? [] : items.filter((m) => m.id === selectedId).map((m) => m.id)));
  const [withPicked, setWithPicked] = useState(picked > 0);
  const toggle = (id: string) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const total = items.filter((m) => chosen.has(m.id)).reduce((a, m) => a + (kindOf(m) === 'count' ? m.points.length : 1), 0) + (withPicked ? picked : 0);
  return (
    <Shell title="העתקה לקומות אחרות" testId="marker-copy-dialog" onClose={close}>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3 text-sm">
        <p className="mb-2 text-slate-400">בחר פריטים מהעמוד הזה. הם יודבקו באותו מקום בדיוק בקומות שתבחר.</p>
        {picked > 0 && (
          <label className="mb-2 flex items-center gap-2 rounded bg-sky-900/40 px-2 py-1.5">
            <input type="checkbox" checked={withPicked} onChange={(e) => setWithPicked(e.target.checked)} data-testid="copy-picked" />
            <span>{picked} רכיבים שבחרת על השרטוט (Shift+גרירה / Shift+לחיצה)</span>
          </label>
        )}
        <div className="mb-1 flex gap-3 text-xs">
          <button type="button" className="text-sky-300 hover:underline" onClick={() => setChosen(new Set(items.map((m) => m.id)))}>
            בחר הכל
          </button>
          <button type="button" className="text-sky-300 hover:underline" onClick={() => setChosen(new Set())}>
            נקה
          </button>
        </div>
        <ul className="space-y-1">
          {items.map((m) => (
            <li key={m.id}>
              <label className="flex items-center gap-2 rounded px-2 py-1 hover:bg-slate-700/60">
                <input type="checkbox" checked={chosen.has(m.id)} onChange={() => toggle(m.id)} data-testid="copy-item" />
                <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: m.color }} />
                <span className="min-w-0 flex-1 truncate">{itemDisplayName(m)}</span>
                <span className="text-slate-400">{kindOf(m) === 'count' ? `×${m.points.length}` : KIND_NAME[kindOf(m)] ?? ''}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-slate-700 px-5 py-3">
        <span className="text-xs text-slate-400">{total} רכיבים</span>
        <div className="flex gap-2">
          <button type="button" onClick={close} className="rounded-md px-3 py-1.5 text-sm hover:bg-slate-700">
            ביטול
          </button>
          <button
            type="button"
            data-primary
            data-testid="copy-confirm"
            disabled={total === 0}
            onClick={() => copyMarkers([...chosen], withPicked)}
            className="rounded-md bg-sky-600 px-4 py-1.5 text-sm font-bold text-white hover:bg-sky-500 disabled:opacity-40"
          >
            העתק
          </button>
        </div>
      </footer>
    </Shell>
  );
}

function PasteDialog() {
  const clip = useMarkerClip((s) => s.clip)!;
  const docs = useViewer((s) => s.docs);
  const current = useViewer((s) => s.currentPage);
  const [chosen, setChosen] = useState<Set<number>>(() => new Set([current]));
  const toggle = (p: number) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const from = clip.from.docName ? `${clip.from.docName}, עמ׳ ${clip.from.page}` : `עמ׳ ${clip.from.page}`;
  return (
    <Shell title="הדבקה לקומות" testId="marker-paste-dialog" onClose={close}>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3 text-sm">
        <p className="mb-2 text-slate-400">
          {clipMarkerCount(clip)} רכיבים מ־{from}. בחר עמודים: הם יודבקו באותו מקום. סימוני מספור מתווספים לפריט באותו שם אם כבר קיים בעמוד.
        </p>
        {docs.map((d) => (
          <fieldset key={d.id} className="mb-2">
            <legend className="mb-1 flex w-full items-center justify-between font-bold">
              <span className="truncate">{d.name}</span>
              {d.numPages > 1 && (
                <button
                  type="button"
                  className="text-xs font-normal text-sky-300 hover:underline"
                  onClick={() =>
                    setChosen((s) => {
                      const n = new Set(s);
                      const all = Array.from({ length: d.numPages }, (_, i) => d.pageOffset + i + 1);
                      const every = all.every((p) => n.has(p));
                      for (const p of all) {
                        if (every) n.delete(p);
                        else n.add(p);
                      }
                      return n;
                    })
                  }
                >
                  כל העמודים
                </button>
              )}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: d.numPages }, (_, i) => {
                const p = d.pageOffset + i + 1;
                return (
                  <label key={p} className={`flex items-center gap-1 rounded border px-2 py-1 ${chosen.has(p) ? 'border-emerald-500 bg-emerald-900/40' : 'border-slate-600'}`}>
                    <input type="checkbox" checked={chosen.has(p)} onChange={() => toggle(p)} data-testid="paste-page" data-page={p} />
                    <span>
                      {d.pageNames?.[i + 1] ? `${i + 1} · ${d.pageNames[i + 1]}` : `עמ׳ ${i + 1}`}
                      {p === current ? ' (נוכחי)' : ''}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-slate-700 px-5 py-3">
        <span className="text-xs text-slate-400">{chosen.size} עמודים</span>
        <div className="flex gap-2">
          <button type="button" onClick={close} className="rounded-md px-3 py-1.5 text-sm hover:bg-slate-700">
            ביטול
          </button>
          <button
            type="button"
            data-primary
            data-testid="paste-confirm"
            disabled={chosen.size === 0}
            onClick={() => pasteMarkers([...chosen].sort((a, b) => a - b))}
            className="rounded-md bg-emerald-600 px-4 py-1.5 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            הדבק
          </button>
        </div>
      </footer>
    </Shell>
  );
}
