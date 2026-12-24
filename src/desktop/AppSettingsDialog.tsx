/**
 * "הגדרות התוכנה" — desktop app only (top bar, "משתמש" group):
 *  - עדכונים: installed version, last check, "בדוק עכשיו"; a newer version with its Hebrew
 *    "מה חדש" and "התקן עכשיו" (asked every time — never installs by itself); download progress;
 *    "חזור לגרסה הקודמת" (with a confirmation step).
 *  - תוכנת PDF ראשית: a permanent "הגדר כתוכנת PDF ראשית" (Windows: the existing guided dialog;
 *    macOS: the Finder steps — no app may set itself as the default on either system).
 * Plus the launch toast "גרסה חדשה של התוכנה זמינה" (the check runs on every launch), at the top so it
 * never covers the empty screen's buttons or the bottom toasts. `AppSettingsLink`: the entry on the
 * empty screen, which has no top bar.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDesktop } from './bridge';
import {
  checkShellNow,
  closeAppSettings,
  dismissUpdateToast,
  formatMb,
  initShellUpdates,
  installShellVersion,
  noteLines,
  openAppSettings,
  percent,
  toastVersion,
  useShellUpdates,
} from './shellUpdates';
import { openDefaultAppDialog } from '../pwa/DefaultAppPrompt';
import { WINDOWS_DOWNLOAD_URL } from '../pwa/desktopDownload';
import { setUnit, useUnits } from '../state/units';
import { LEN_UNITS, UNIT_CHOICE_LABEL } from '../core/units';

const btn =
  'touch-hit min-h-9 rounded-md px-3 py-1.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50';
const primary = `${btn} bg-sky-700 text-slate-950 hover:bg-sky-600`;
const secondary = `${btn} border border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700`;

function when(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function day(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('he-IL') : '';
}

const V = ({ v }: { v: string }) => (
  <span dir="ltr" className="font-mono">
    v{v}
  </span>
);

/** Mount once (App): live state, the launch toast and the dialog. */
export function AppSettings() {
  const open = useShellUpdates((s) => s.dialogOpen);
  useEffect(() => initShellUpdates(), []);
  if (!getDesktop()) return null;
  return (
    <>
      <UpdateAvailableToast />
      {open && <AppSettingsDialog />}
    </>
  );
}

function UpdateAvailableToast() {
  const version = useShellUpdates(toastVersion);
  if (!version) return null;
  return (
    <div
      role="status"
      dir="rtl"
      data-testid="shell-update-toast"
      className="absolute top-16 left-1/2 z-[60] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-md border border-sky-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 shadow-xl"
    >
      <span>
        גרסה חדשה של התוכנה זמינה: <V v={version} />
      </span>
      <button type="button" data-testid="shell-update-toast-open" onClick={openAppSettings} className={primary}>
        פרטים והתקנה
      </button>
      <button
        type="button"
        onClick={() => dismissUpdateToast(version)}
        aria-label="סגור הודעה"
        className="touch-hit shrink-0 rounded px-1 text-slate-400 hover:text-slate-100"
      >
        ×
      </button>
    </div>
  );
}

function AppSettingsDialog() {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Focus stays in the dialog (Tab wraps), Escape closes, focus returns to the opener.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const focusables = () =>
      [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])') ?? [])].filter(
        (el) => el.offsetParent !== null,
      );
    requestAnimationFrame(() => (focusables()[0] ?? dialogRef.current)?.focus({ preventScroll: true }));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAppSettings();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const inside = dialogRef.current?.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
      dir="rtl"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeAppSettings();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
        data-testid="app-settings-dialog"
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-600 bg-slate-800 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-700 bg-slate-900 ps-4">
          <h2 id="app-settings-title" className="text-base font-semibold">
            הגדרות התוכנה
          </h2>
          <button
            type="button"
            onClick={closeAppSettings}
            aria-label="סגור"
            data-testid="app-settings-close"
            className="flex h-11 w-11 items-center justify-center text-lg text-slate-400 hover:bg-slate-700 hover:text-white"
          >
            ×
          </button>
        </div>
        <div className="space-y-5 overflow-y-auto px-4 py-4">
          <UnitsSection />
          <UpdatesSection />
          <DefaultAppSection />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** תצוגת מידות: mm / cm / m for lengths on the drawing and item sizes (also in the items table header). */
function UnitsSection() {
  const unit = useUnits((u) => u.unit);
  return (
    <section aria-labelledby="units-title" data-testid="app-units" className="space-y-2">
      <h3 id="units-title" className="text-sm font-semibold text-slate-300">
        תצוגת מידות
      </h3>
      <div role="radiogroup" aria-labelledby="units-title" className="grid gap-1">
        {LEN_UNITS.map((u) => (
          <label key={u} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-700/60">
            <input type="radio" name="len-unit" value={u} checked={unit === u} onChange={() => setUnit(u)} className="accent-sky-500" />
            {UNIT_CHOICE_LABEL[u]}
          </label>
        ))}
      </div>
      <p className="text-xs text-slate-400">אורכים בשרטוט ורוחב / גובה בטבלת הפריטים. הקבצים המיוצאים (Excel, ALOO) לא משתנים.</p>
    </section>
  );
}

function UpdatesSection() {
  const state = useShellUpdates((s) => s.state);
  const legacy = useShellUpdates((s) => s.legacy);
  const message = useShellUpdates((s) => s.message);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const desktopVersion = getDesktop()?.version ?? '';

  if (legacy || !state) {
    return (
      <section aria-labelledby="upd-title" data-testid="app-updates">
        <h3 id="upd-title" className="mb-2 text-sm font-semibold text-slate-300">
          עדכונים
        </h3>
        <p className="text-sm text-slate-300">
          הגרסה המותקנת: <V v={desktopVersion} />
        </p>
        {legacy && (
          <p className="mt-2 text-sm text-slate-300">
            מנהל העדכונים זמין מגרסה <V v="0.4.0" />. כדי לקבל אותו, התקן פעם אחת את הגרסה החדשה מהאתר. מאז העדכונים יגיעו מתוך התוכנה.
            <a href={WINDOWS_DOWNLOAD_URL} target="_blank" rel="noreferrer" className="ms-1 font-semibold text-sky-600 underline underline-offset-2">
              הורד את הגרסה החדשה
            </a>
          </p>
        )}
      </section>
    );
  }

  const latest = state.latest ?? null;
  const previous = state.previous ?? null;
  const dl = state.download ?? null;
  const installing = state.installing ?? null;
  const busy = !!dl || !!installing || !!state.checking;
  const devRun = state.packaged === false;

  return (
    <section aria-labelledby="upd-title" data-testid="app-updates" className="space-y-3">
      <h3 id="upd-title" className="text-sm font-semibold text-slate-300">
        עדכונים
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="space-y-0.5">
          <p>
            הגרסה המותקנת: <V v={state.current} />
          </p>
          <p className="text-xs text-slate-400" data-testid="app-updates-last-check">
            {state.checking ? 'בודק עדכונים…' : state.lastCheck ? `נבדק לאחרונה: ${when(state.lastCheck)}` : 'הבדיקה רצה בכל פתיחה של התוכנה'}
          </p>
        </div>
        <button type="button" data-testid="app-updates-check" disabled={busy || !state.supported} onClick={() => void checkShellNow()} className={secondary}>
          {state.checking ? 'בודק…' : 'בדוק עכשיו'}
        </button>
      </div>

      {installing ? (
        <p role="status" className="rounded-md border border-sky-700 bg-slate-900 p-3 text-sm" data-testid="app-updates-installing">
          מתקין את גרסה <V v={installing.version} />… התוכנה תיסגר ותיפתח מחדש בעוד רגע.
        </p>
      ) : dl ? (
        <div role="status" className="rounded-md border border-slate-600 bg-slate-900 p-3 text-sm" data-testid="app-updates-progress">
          <p>
            מוריד את גרסה <V v={dl.version} />… {percent(dl.received, dl.total)}%
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded bg-slate-700" aria-hidden="true">
            <div className="h-full bg-sky-700 transition-[width]" style={{ width: `${percent(dl.received, dl.total)}%` }} />
          </div>
        </div>
      ) : latest ? (
        <div className="rounded-md border border-sky-700 bg-slate-900 p-3" data-testid="app-updates-available">
          <p className="text-sm font-semibold">
            גרסה חדשה זמינה: <V v={latest.version} />
            {latest.publishedAt && <span className="ms-2 text-xs font-normal text-slate-400">{day(latest.publishedAt)}</span>}
          </p>
          {noteLines(latest.notes).length > 0 && (
            <>
              <p className="mt-2 text-xs font-semibold text-slate-400">מה חדש</p>
              <ul className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-slate-200" data-testid="app-updates-notes">
                {noteLines(latest.notes).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-2 text-xs text-slate-400">
            הורדה של {formatMb(latest.asset.size)}. בהתקנה התוכנה נסגרת, ההתקנה רצה ברקע בלי חלון, ואז התוכנה נפתחת לבד. זה יכול לקחת כדקה — אין צורך לפתוח אותה בינתיים.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" data-testid="app-updates-install" disabled={busy || devRun} onClick={() => void installShellVersion(latest.version)} className={primary}>
              התקן עכשיו
            </button>
            <button type="button" onClick={closeAppSettings} className={secondary}>
              לא עכשיו
            </button>
          </div>
        </div>
      ) : (
        state.lastCheck && !state.error && <p className="text-sm text-emerald-300">✓ התוכנה מעודכנת.</p>
      )}

      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${message.kind === 'error' ? 'text-red-300' : 'text-emerald-300'}`} data-testid="app-updates-message">
          {message.text}
        </p>
      )}

      {previous && !installing && !dl && (
        <div className="border-t border-slate-700 pt-3" data-testid="app-updates-rollback">
          {!confirmRollback ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-400">אם משהו לא עובד טוב מאז העדכון, אפשר לחזור לגרסה הקודמת.</p>
              <button type="button" data-testid="app-updates-rollback-start" disabled={busy || devRun} onClick={() => setConfirmRollback(true)} className={secondary}>
                חזור לגרסה <V v={previous.version} />
              </button>
            </div>
          ) : (
            <div role="alertdialog" aria-label="אישור חזרה לגרסה קודמת" className="rounded-md border border-orange-700 bg-slate-900 p-3 text-sm">
              <p>
                לחזור לגרסה <V v={previous.version} />? התוכנה תיסגר ותיפתח מחדש בגרסה הקודמת. בפתיחה הבאה התוכנה תציע שוב את הגרסה החדשה, ואפשר לסגור את ההודעה.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="app-updates-rollback-confirm"
                  onClick={() => {
                    setConfirmRollback(false);
                    void installShellVersion(previous.version);
                  }}
                  className={primary}
                >
                  כן, חזור לגרסה הקודמת
                </button>
                <button type="button" onClick={() => setConfirmRollback(false)} className={secondary}>
                  ביטול
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function DefaultAppSection() {
  const desktop = getDesktop();
  const mac = desktop?.platform === 'darwin';
  const [isDefault, setIsDefault] = useState<boolean | null>(null);

  useEffect(() => {
    if (!desktop || mac) return;
    let on = true;
    void desktop
      .isDefaultPdfApp()
      .catch(() => null)
      .then((d) => on && setIsDefault(d));
    return () => {
      on = false;
    };
  }, [desktop, mac]);

  return (
    <section aria-labelledby="def-title" data-testid="app-default-pdf" className="space-y-2 border-t border-slate-700 pt-4">
      <h3 id="def-title" className="text-sm font-semibold text-slate-300">
        תוכנת PDF ראשית
      </h3>
      {mac ? (
        <ol className="list-decimal space-y-0.5 ps-5 text-sm text-slate-200" data-testid="app-default-pdf-mac">
          <li>ב-Finder, לחץ לחיצה ימנית על קובץ PDF כלשהו ← „הצג מידע” (Get Info).</li>
          <li>תחת „פתח באמצעות” (Open with) בחר Advanced PDF.</li>
          <li>לחץ „שנה הכל…” (Change All) ← „המשך”.</li>
        </ol>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-300">
            {isDefault === true ? '✓ Advanced PDF היא תוכנת ה-PDF הראשית — קובצי PDF נפתחים כאן ומקבלים את הסמל שלה.' : 'כשהתוכנה מוגדרת כראשית, לחיצה כפולה על PDF פותחת אותו כאן וכל קובצי ה-PDF מקבלים את הסמל שלה.'}
          </p>
          <button
            type="button"
            data-testid="app-default-pdf-set"
            onClick={() => {
              closeAppSettings();
              openDefaultAppDialog();
            }}
            className={isDefault === true ? secondary : primary}
          >
            הגדר כתוכנת PDF ראשית
          </button>
        </div>
      )}
    </section>
  );
}

/** Small "הגדרות התוכנה" link for the empty screen (desktop app only). */
export function AppSettingsLink() {
  const waiting = useShellUpdates((s) => !!s.state?.latest);
  if (!getDesktop()) return null;
  return (
    <button
      type="button"
      data-testid="app-settings-link"
      onClick={openAppSettings}
      className="rounded px-1 underline-offset-2 hover:text-slate-300 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      הגדרות התוכנה{waiting ? ' · יש עדכון' : ''}
    </button>
  );
}
