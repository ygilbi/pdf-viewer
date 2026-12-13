/**
 * "אודות ועדכונים" (top bar, web and desktop): which version runs, when it was built, and a
 * "בדוק עדכונים" button — like the About / Check for updates window of PDF programs.
 * Desktop: the program (installer) version and its update manager too.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { getDesktop } from '../desktop/bridge';
import { checkShellNow, installShellVersion, openAppSettings, useShellUpdates } from '../desktop/shellUpdates';
import { applyUpdate, checkForUpdatesNow, useUpdates, type UpdateStatus } from './updates';
import { readBuildInfo, type BuildInfo } from './VersionTag';

export const useAbout = create<{ open: boolean }>(() => ({ open: false }));
export const openAbout = () => useAbout.setState({ open: true });
const close = () => useAbout.setState({ open: false });

const STATUS_TEXT: Partial<Record<UpdateStatus, string>> = {
  checking: 'בודק עדכונים…',
  downloading: 'מוריד את הגרסה החדשה…',
  'up-to-date': '✓ הגרסה מעודכנת',
  ready: 'גרסה חדשה מוכנה',
  incompatible: 'לגרסה החדשה צריך להתקין מחדש את התוכנה',
  error: 'הבדיקה נכשלה (אין חיבור?) — נסה שוב',
};

export function AboutDialog() {
  const open = useAbout((s) => s.open);
  const status = useUpdates((s) => s.status);
  const downloadUrl = useUpdates((s) => s.downloadUrl);
  const shell = useShellUpdates((s) => s.state);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const [checked, setChecked] = useState(false);
  const desktop = getDesktop();

  useEffect(() => {
    if (!open) return;
    setChecked(false);
    let on = true;
    void readBuildInfo().then((b) => on && setBuild(b));
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => {
      on = false;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!open) return null;

  const check = async () => {
    setChecked(true);
    await Promise.all([checkForUpdatesNow(), desktop ? checkShellNow() : Promise.resolve()]);
    setBuild(await readBuildInfo());
  };
  const programVersion = shell?.current || desktop?.version || '';
  const latest = shell?.latest ?? null;
  const busy = status === 'checking' || status === 'downloading' || !!shell?.checking;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-labelledby="about-title" dir="rtl" data-testid="about-dialog" className="w-[min(26rem,100%)] space-y-4 rounded-xl border border-slate-600 bg-slate-800 p-5 text-slate-200 shadow-2xl">
        <div>
          <h2 id="about-title" className="text-lg font-bold text-white">
            Advanced PDF
          </h2>
          <p className="text-xs text-slate-400">מדידות, כמויות וטבלת פריטים משרטוטי PDF</p>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
          {desktop && (
            <>
              <dt className="text-slate-400">גרסת התוכנה</dt>
              <dd className="font-mono" dir="ltr" data-testid="about-program-version">
                {programVersion || '—'}
              </dd>
            </>
          )}
          <dt className="text-slate-400">{desktop ? 'גרסת התוכן' : 'גרסה'}</dt>
          <dd data-testid="about-build">
            <span className="font-mono" dir="ltr">
              {build?.id ?? (build ? 'פיתוח' : '…')}
            </span>
            {build?.when && <span className="ms-2 text-xs text-slate-400">({build.when})</span>}
          </dd>
        </dl>

        <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-900/60 p-3 text-sm" role="status" data-testid="about-status">
          {latest ? (
            <div className="space-y-2">
              <p className="font-semibold text-sky-200">גרסת תוכנה חדשה זמינה: {latest.version}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || !!shell?.download || !!shell?.installing} onClick={() => void installShellVersion(latest.version)} data-testid="about-install" className="rounded bg-sky-600 px-3 py-1 font-semibold text-slate-950 hover:bg-sky-500 disabled:opacity-50">
                  {shell?.download ? 'מוריד…' : shell?.installing ? 'מתקין…' : 'התקן עכשיו'}
                </button>
                <button type="button" onClick={() => (close(), openAppSettings())} className="rounded border border-slate-600 px-3 py-1 hover:bg-slate-700">
                  פרטים ומה חדש
                </button>
              </div>
            </div>
          ) : status === 'ready' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sky-200">{STATUS_TEXT.ready}</span>
              <button type="button" onClick={() => void applyUpdate()} data-testid="about-apply" className="rounded bg-sky-600 px-3 py-1 font-semibold text-slate-950 hover:bg-sky-500">
                עדכן עכשיו
              </button>
            </div>
          ) : status === 'incompatible' && downloadUrl ? (
            <p>
              {STATUS_TEXT.incompatible}.{' '}
              <a href={downloadUrl} target="_blank" rel="noreferrer" className="font-semibold text-sky-300 underline">
                הורד
              </a>
            </p>
          ) : checked || status === 'checking' || status === 'downloading' ? (
            <p className={status === 'error' ? 'text-red-300' : status === 'up-to-date' ? 'text-emerald-300' : ''}>{STATUS_TEXT[status] ?? 'בודק עדכונים…'}</p>
          ) : build?.current === false ? (
            <p className="text-sky-200">יש גרסה חדשה בשרת — לחץ "בדוק עדכונים".</p>
          ) : build?.current ? (
            <p className="text-emerald-300">✓ הגרסה מעודכנת</p>
          ) : (
            <p className="text-slate-400">העדכונים נבדקים אוטומטית; אפשר גם לבדוק עכשיו.</p>
          )}
        </div>

        <div className="flex flex-wrap justify-between gap-2">
          <button type="button" onClick={() => void check()} disabled={busy} data-testid="about-check" className="rounded bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-900 hover:bg-white disabled:opacity-50">
            {busy ? 'בודק…' : 'בדוק עדכונים'}
          </button>
          <button type="button" onClick={close} className="rounded border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-700">
            סגור
          </button>
        </div>
      </div>
    </div>
  );
}
