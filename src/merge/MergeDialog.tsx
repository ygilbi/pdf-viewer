/** "מיזוג פרויקטים": what will be merged, what differs, and the result with "בטל". */
import { useEffect, useRef } from 'react';
import { IconX } from '../components/ui/icons';
import type { MergeNote } from '../core/mergeWork';
import { useViewer } from '../state/store';
import { applyMerge, cancelMerge, dismissMerge, setPrefer, startMerge, undoMerge, useMerge } from './mergeFlow';

let openPicker = () => {};
/** Opens the file picker. Call it straight from the click. */
export const pickMerge = (): void => openPicker();

const marks = (n: number) => (n === 1 ? 'סימון אחד' : `${n} סימונים`);
const SHOWN = 8;

function Notes({ notes, where }: { notes: MergeNote[]; where(n: MergeNote): string }) {
  return (
    <ul className="mt-1.5 list-disc space-y-0.5 ps-5 text-xs text-slate-300">
      {notes.slice(0, SHOWN).map((n, i) => (
        <li key={i}>
          <bdi className="font-semibold text-slate-100">{n.what}</bdi> <span className="text-slate-400">· {where(n)}</span>
        </li>
      ))}
      {notes.length > SHOWN && <li className="text-slate-400">ועוד {notes.length - SHOWN}</li>}
    </ul>
  );
}

export function MergeDialog() {
  const { phase, plan, sources, prefer } = useMerge();
  const docs = useViewer((s) => s.docs);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    openPicker = () => input.current?.click();
    return () => {
      openPicker = () => {};
    };
  }, []);
  const open = (phase === 'choose' || phase === 'applying') && !!plan;
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);

  const fileOf = (key: string) => {
    const d = plan?.docs.find((x) => x.key === key);
    return d?.from ? sources[d.from[0]].project.files[d.from[1]].name : (docs.find((x) => x.id === key)?.name ?? '');
  };
  const where = (n: MergeNote) => {
    const name = plan?.docs.find((x) => x.key === n.key)?.data.pageNames?.[n.page] ?? `עמ׳ ${n.page}`;
    return `${fileOf(n.key).replace(/\.pdf$/i, '')} · ${name}`;
  };
  const nothing = !!plan && plan.files.every((f) => !f.isNew && !f.added && !f.filled) && !plan.conflicts.length;
  const busy = phase === 'applying';
  const choice = (id: 'mine' | 'theirs', label: string) => (
    <label className="flex cursor-pointer items-center gap-2 py-0.5 text-sm">
      <input type="radio" name="merge-prefer" checked={prefer === id} disabled={busy} onChange={() => setPrefer(id)} data-testid={`merge-prefer-${id}`} className="accent-sky-500" />
      {label}
    </label>
  );

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".apdf"
        multiple
        className="hidden"
        data-testid="merge-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void startMerge(files);
        }}
      />
      <MergeToast />
      {open && plan && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 p-2 sm:p-4">
          <div
            ref={box}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="merge-title"
            dir="rtl"
            data-testid="merge-dialog"
            onKeyDown={(e) => {
              e.stopPropagation(); // the drawing's shortcuts stay quiet behind the window
              if (e.key === 'Escape' && !busy) cancelMerge();
            }}
            className="flex max-h-full w-[min(36rem,100%)] flex-col rounded-xl border border-slate-600 bg-slate-800 text-slate-200 shadow-2xl outline-none"
          >
            <div className="border-b border-slate-700 p-4">
              <h2 id="merge-title" className="text-base font-bold text-white">
                מיזוג לתוך העבודה הפתוחה
              </h2>
              <p className="mt-1 text-xs text-slate-400">קובצי הפרויקט המקוריים לא משתנים. בשמירה הבאה תתבקש לבחור שם לקובץ הממוזג.</p>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {sources.map((s, pi) => (
                <section key={pi}>
                  <h3 className="mb-1.5 text-sm font-semibold text-white">
                    <bdi>{s.name}</bdi>
                  </h3>
                  <ul className="divide-y divide-slate-700 rounded-md border border-slate-700">
                    {plan.files
                      .filter((f) => f.project === pi)
                      .map((f) => {
                        const name = s.project.files[f.doc].name;
                        const twin = f.isNew && docs.some((d) => d.name === name);
                        return (
                          <li key={f.doc} className="px-3 py-2 text-sm" data-testid="merge-file" data-new={f.isNew}>
                            <bdi className="block truncate font-medium text-slate-100">{name}</bdi>
                            <span className="text-xs text-slate-400">
                              {f.isNew
                                ? `ייפתח בלשונית חדשה, עם ${marks(f.added)}`
                                : `אותו שרטוט כמו בעבודה הפתוחה: ${f.added ? `יתווספו או יושלמו ${marks(f.added)}` : 'אין סימונים חדשים'}${f.filled ? ', יושלמו כיולים או שמות דפים' : ''}`}
                            </span>
                            {twin && <span className="mt-0.5 block text-xs text-amber-300">יש קובץ פתוח באותו שם, אבל השרטוט שונה. לכן הוא לא יאוחד איתו.</span>}
                          </li>
                        );
                      })}
                  </ul>
                </section>
              ))}
              {plan.conflicts.length > 0 && (
                <section className="rounded-md border border-amber-700/70 bg-amber-950/30 p-3" data-testid="merge-conflicts">
                  <h3 className="text-sm font-semibold text-amber-200">{plan.conflicts.length === 1 ? 'דבר אחד שונה' : `${plan.conflicts.length} דברים שונים`} בין הקבצים</h3>
                  <Notes notes={plan.conflicts} where={where} />
                  <div className="mt-2" role="radiogroup" aria-label="איזו גרסה להשאיר">
                    {choice('mine', 'להשאיר את מה שבעבודה הפתוחה')}
                    {choice('theirs', 'לקחת מהקובץ שמתמזג')}
                  </div>
                </section>
              )}
              {plan.joinedCounts.length > 0 && (
                <section className="rounded-md border border-amber-700/70 bg-amber-950/30 p-3" data-testid="merge-counts">
                  <h3 className="text-sm font-semibold text-amber-200">כדאי לבדוק את הכמויות של הפריטים האלה</h3>
                  <p className="mt-1 text-xs text-slate-300">בכל אחד מהקבצים סומנו עיגולים אחרים, והם יאוחדו. עיגול שהוזז באחד הקבצים ייספר פעמיים.</p>
                  <Notes notes={plan.joinedCounts} where={where} />
                </section>
              )}
              {!nothing && <p className="text-xs text-slate-400">סימון שנמחק רק באחד הקבצים יחזור אחרי המיזוג.</p>}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-700 p-3">
              {nothing && <span className="me-auto text-sm text-slate-300">אין מה למזג: הכול כבר נמצא בעבודה הפתוחה.</span>}
              <button type="button" onClick={cancelMerge} disabled={busy} data-testid="merge-cancel" className="h-9 rounded-md px-4 text-sm text-slate-300 hover:bg-slate-700 disabled:opacity-40">
                {nothing ? 'סגור' : 'ביטול'}
              </button>
              {!nothing && (
                <button
                  type="button"
                  data-testid="merge-apply"
                  disabled={busy}
                  onClick={() => void applyMerge()}
                  className="h-9 rounded-md bg-sky-600 px-5 text-sm font-bold text-slate-950 hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy ? 'ממזג…' : 'מזג'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MergeToast() {
  const { phase, message, error, undo } = useMerge();
  const text = phase === 'reading' ? 'קורא את קובצי הפרויקט…' : phase === 'undoing' ? 'מבטל את המיזוג…' : (error ?? message);
  if (!text) return null;
  return (
    <div
      role={error ? 'alert' : 'status'}
      dir="rtl"
      data-testid="merge-toast"
      style={{ bottom: 'calc(var(--bottom-slot-h, 0px) + 4rem)' }}
      className={
        'fixed left-1/2 z-[55] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-md border px-3 py-2 text-sm shadow-xl ' +
        (error ? 'border-red-800 bg-red-950/95 text-red-100' : 'border-slate-600 bg-slate-800/95 text-slate-100')
      }
    >
      <span className="min-w-0">{text}</span>
      {phase === 'idle' && undo && (
        <button type="button" onClick={() => void undoMerge()} data-testid="merge-undo" className="shrink-0 rounded px-2 py-0.5 font-semibold text-sky-300 hover:bg-slate-700">
          בטל מיזוג
        </button>
      )}
      {phase === 'idle' && (
        <button type="button" onClick={dismissMerge} aria-label="סגור הודעה" className="shrink-0 rounded p-0.5 opacity-80 hover:opacity-100">
          <IconX size={14} />
        </button>
      )}
    </div>
  );
}
