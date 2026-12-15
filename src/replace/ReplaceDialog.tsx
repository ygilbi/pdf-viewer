/**
 * The "החלפה בגרסה מעודכנת" window: each page of the current file (with its floor name and
 * number of marks) → the page of the architect's new file it goes to. Pages with no counterpart:
 * keep the old page as it is, or delete it with its marks (the user decides — nothing is chosen
 * for them).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { getPdfClient } from '../core/pdfClient';
import { pageLabel } from '../core/pageNames';
import { planReplace, sizeChanges, type OldPageFate } from '../core/replacePlan';
import { persistentMeasurements } from '../core/tempMeasurements';
import type { WorkspaceDoc } from '../core/types';
import { useViewer } from '../state/store';
import { applyReplace, cancelReplace, setFate, useReplace } from './replaceFlow';

const THUMB_W = 64;

/** Small picture of a global page (rendered once, low priority). */
function PageThumb({ page, size }: { page: number; size?: { width: number; height: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = size ? Math.round((THUMB_W * size.height) / size.width) : THUMB_W;
  useEffect(() => {
    if (!size) return;
    let cancelled = false;
    const t = getPdfClient().render({ page, scale: (THUMB_W * 2) / size.width, priority: 0 });
    t.promise.then(
      (res) => {
        const c = ref.current;
        if (!cancelled && c) {
          c.width = res.bitmap.width;
          c.height = res.bitmap.height;
          c.getContext('2d')?.drawImage(res.bitmap, 0, 0);
        }
        res.bitmap.close();
      },
      () => {},
    );
    return () => {
      cancelled = true;
      t.cancel();
    };
  }, [page, size]);
  return <canvas ref={ref} className="shrink-0 rounded border border-slate-600 bg-white" style={{ width: THUMB_W, height: Math.min(h, 90) }} aria-hidden="true" />;
}

const fateValue = (f: OldPageFate) => (f.kind === 'to' ? String(f.page) : f.kind);

export function ReplaceDialog() {
  const st = useReplace();
  const docs = useViewer((s) => s.docs);
  const measurements = useViewer((s) => s.measurements);
  const oldDoc = docs.find((d) => d.id === st.oldId);
  const newDoc = docs.find((d) => d.id === st.newId);
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => {
    const out = new Map<number, number>();
    if (!oldDoc) return out;
    for (const m of persistentMeasurements(measurements)) {
      const l = m.page - oldDoc.pageOffset;
      if (l >= 1 && l <= oldDoc.numPages) out.set(l, (out.get(l) ?? 0) + 1);
    }
    return out;
  }, [measurements, oldDoc]);

  if (st.phase === 'idle') return null;
  const plan = newDoc ? planReplace(st.fates, newDoc.numPages) : null;
  const resized = oldDoc && newDoc ? new Set(sizeChanges(oldDoc.pageSizes, newDoc.pageSizes, st.fates)) : new Set<number>();
  const unusedNew = newDoc && plan ? Array.from({ length: newDoc.numPages }, (_, i) => i + 1).filter((p) => !plan.map.includes(p)) : [];
  const ready = !!plan && !plan.conflicts.length && !plan.undecided.length && st.phase === 'choose';

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 p-2 sm:p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="replace-title" dir="rtl" data-testid="replace-dialog" className="flex max-h-full w-[min(44rem,100%)] flex-col rounded-xl border border-slate-600 bg-slate-800 text-slate-200 shadow-2xl">
        <div className="border-b border-slate-700 p-4">
          <h2 id="replace-title" className="text-base font-bold text-white">
            החלפה בגרסה מעודכנת
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            <span dir="auto">{oldDoc?.name}</span> ← <span dir="auto">{st.file?.name}</span>. שמות הקומות, הסימונים, המדידות והכיול עוברים לדפים החדשים — רק התוכניות מתחלפות.
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {st.phase === 'opening' || st.phase === 'matching' ? (
            <p className="flex items-center gap-2 p-4 text-sm" role="status" data-testid="replace-progress">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-sky-300/40 border-t-sky-300" aria-hidden="true" />
              {st.phase === 'opening' ? 'פותח את הקובץ החדש…' : `מתאים דפים לפי התוכן… ${st.progress.total ? `${st.progress.done}/${st.progress.total}` : ''}`}
            </p>
          ) : st.phase === 'error' ? (
            <p className="p-4 text-sm text-red-300" role="alert">
              {st.error}
            </p>
          ) : oldDoc && newDoc ? (
            <>
              <p className="mb-2 text-xs text-slate-400">
                קובץ נוכחי: {oldDoc.numPages} דפים · קובץ חדש: {newDoc.numPages} דפים{oldDoc.numPages === newDoc.numPages ? ' — כל דף עובר לדף באותו מספר.' : ' — ההתאמה נעשתה לפי תוכן הדפים; אפשר לשנות.'}
              </p>
              <table className="w-full border-collapse text-sm">
                <thead className="text-[11px] text-slate-400">
                  <tr>
                    <th className="p-1 text-start font-semibold">דף נוכחי</th>
                    <th className="p-1 text-start font-semibold">עובר אל</th>
                  </tr>
                </thead>
                <tbody>
                  {st.fates.map((f, i) => (
                    <FateRow
                      key={i}
                      oldDoc={oldDoc}
                      newDoc={newDoc}
                      local={i + 1}
                      fate={f}
                      marks={counts.get(i + 1) ?? 0}
                      conflict={f.kind === 'to' && !!plan?.conflicts.includes(f.page)}
                      resized={resized.has(i + 1)}
                    />
                  ))}
                </tbody>
              </table>
              {unusedNew.length > 0 && (
                <p className="mt-2 text-xs text-slate-400" data-testid="replace-new-pages">
                  דפים חדשים בקובץ ({unusedNew.join(', ')}) — ייכנסו בלי סימונים.
                </p>
              )}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-700 p-3">
          {plan && st.phase === 'choose' && (plan.undecided.length > 0 || plan.conflicts.length > 0) && (
            <span className="text-xs text-amber-300" data-testid="replace-blocked">
              {plan.undecided.length ? `בחר מה לעשות ב־${plan.undecided.length} דפים שאין להם דף בקובץ החדש.` : 'שני דפים מועברים לאותו דף חדש — תקן את ההתאמה.'}
            </span>
          )}
          <div className="flex-1" />
          <button type="button" onClick={() => void cancelReplace()} className="h-9 rounded-md px-4 text-sm text-slate-300 hover:bg-slate-700">
            ביטול
          </button>
          <button
            type="button"
            data-testid="replace-apply"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              await applyReplace();
              setBusy(false);
            }}
            className="h-9 rounded-md bg-sky-600 px-5 text-sm font-bold text-slate-950 hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {st.phase === 'applying' ? 'מחליף…' : 'החלף'}
          </button>
        </div>
      </div>
    </div>
  );
}

function FateRow({ oldDoc, newDoc, local, fate, marks, conflict, resized }: { oldDoc: WorkspaceDoc; newDoc: WorkspaceDoc; local: number; fate: OldPageFate; marks: number; conflict: boolean; resized: boolean }) {
  const docs = useViewer((s) => s.docs);
  const label = pageLabel(docs, oldDoc.pageOffset + local);
  return (
    <tr className={`border-t border-slate-700/70 align-middle ${fate.kind === 'ask' ? 'bg-amber-950/30' : ''}`} data-testid="replace-row">
      <td className="p-1.5">
        <div className="flex items-center gap-2">
          <PageThumb page={oldDoc.pageOffset + local} size={oldDoc.pageSizes[local - 1]} />
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-100">{label}</div>
            <div className="text-[11px] text-slate-400">{marks === 1 ? 'סימון אחד' : marks ? `${marks} סימונים` : 'בלי סימונים'}</div>
          </div>
        </div>
      </td>
      <td className="p-1.5">
        <div className="flex items-center gap-2">
          {fate.kind === 'to' && <PageThumb page={newDoc.pageOffset + fate.page} size={newDoc.pageSizes[fate.page - 1]} />}
          <div className="min-w-0 space-y-1">
            <select
              value={fateValue(fate)}
              aria-label={`לאן עובר ${label}`}
              data-testid="replace-fate"
              onChange={(e) => {
                const v = e.target.value;
                setFate(local, v === 'keep' || v === 'delete' || v === 'ask' ? { kind: v } : { kind: 'to', page: Number(v) });
              }}
              className={`max-w-[15rem] rounded border bg-slate-900 px-1.5 py-1 text-xs text-slate-100 ${conflict ? 'border-red-500' : fate.kind === 'ask' ? 'border-amber-500' : 'border-slate-600'}`}
            >
              {fate.kind === 'ask' && <option value="ask">— אין דף מתאים: בחר —</option>}
              {Array.from({ length: newDoc.numPages }, (_, i) => (
                <option key={i} value={String(i + 1)}>
                  דף {i + 1} בקובץ החדש
                </option>
              ))}
              <option value="keep">השאר את הדף הישן כמו שהוא</option>
              <option value="delete">מחק את הדף{marks ? ` ${marks === 1 ? 'והסימון שעליו' : `ו־${marks} הסימונים`}` : ''}</option>
            </select>
            {conflict && <div className="text-[11px] text-red-300">דף אחר כבר עובר לדף הזה</div>}
            {resized && <div className="text-[11px] text-amber-300">גודל הגיליון השתנה — כדאי לבדוק את מיקום הסימונים והכיול</div>}
          </div>
        </div>
      </td>
    </tr>
  );
}
