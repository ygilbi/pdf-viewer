/**
 * "Set Advanced PDF as the default PDF app" onboarding.
 *
 * - Installed app window (standalone / WCO) on Windows or macOS: the modal opens
 *   automatically on launch until the user picks "done" / "never", or until we
 *   have seen enough cold launches via a PDF to assume we are the default.
 *   "Remind me later" (and Esc / ×) postpones it by a day.
 * - A launch that came from opening a PDF never shows it (probably already default).
 * - Browser tab: after `appinstalled`, a toast says to open the installed app.
 * - `openDefaultAppDialog()` opens it on demand (no caller left since the top bar lost its entry).
 * - Windows desktop app (Electron, `window.pdfDesktop`): on EVERY start, unless the
 *   registry says Advanced PDF already is the default PDF app, a popup asks
 *   "להגדיר את Advanced PDF כתוכנה שפותחת קובצי PDF?" — הגדר / לא עכשיו. "הגדר" opens
 *   Advanced PDF's own page in Settings › Default apps with a 2-step guide that closes by
 *   itself once Windows reports the change (or on "סיימתי").
 * - Web / PWA: no automatic popup any more (owner's decision); the installed toast stays.
 *
 * No app can make itself the default programmatically; this only guides the user.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import {
  DESKTOP_PROMPT_PREF,
  WINDOWS_DEFAULT_APPS_URI,
  applyChoice,
  desktopStartupAction,
  detectOs,
  isStandalone,
  loadState,
  recordFileLaunch,
  makeDesktopRecord,
  saveState,
  type DesktopAnswer,
  type Os,
  type PromptChoice,
} from './defaultApp';
import { onFileLaunch } from './fileHandling';
import { useInstallPrompt } from './installPrompt';
import { getDesktop, type PdfDesktopApi } from '../desktop/bridge';
import { WINDOWS_DOWNLOAD_URL, showWindowsDownload } from './desktopDownload';

/** Grace period for launchQueue to deliver files before deciding to auto-prompt. */
const AUTO_PROMPT_DELAY_MS = 1200;
const TOAST_MS = 15_000;

interface DefaultAppUi {
  open: boolean;
  /** Opened automatically (vs. from the menu). */
  auto: boolean;
  installedToast: boolean;
}
const useDefaultAppUi = create<DefaultAppUi>(() => ({ open: false, auto: false, installedToast: false }));

export function openDefaultAppDialog(): void {
  useDefaultAppUi.setState({ open: true, auto: false });
}

/** OS of this device (stable for the session). */
export function currentOs(): Os {
  return typeof navigator === 'undefined' ? 'other' : detectOs(navigator as Parameters<typeof detectOs>[0]);
}

const BASE = import.meta.env.BASE_URL;

/** Mount once (App). Runs the auto-prompt logic and renders the modal + install toast. */
export function DefaultAppPrompt() {
  const open = useDefaultAppUi((s) => s.open);
  const auto = useDefaultAppUi((s) => s.auto);
  const toast = useDefaultAppUi((s) => s.installedToast);

  useEffect(() => {
    const desktop = getDesktop();
    if (desktop) {
      if (desktop.platform !== undefined && desktop.platform !== 'win32') return;
      let cancelled = false;
      const timer = window.setTimeout(() => {
        void (async () => {
          const isDefault = await desktop.isDefaultPdfApp().catch(() => null);
          if (cancelled) return;
          if (desktopStartupAction(isDefault) === 'ask' && !useDefaultAppUi.getState().open) useDefaultAppUi.setState({ open: true, auto: true });
        })();
      }, AUTO_PROMPT_DELAY_MS);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const off = onFileLaunch(({ cold }) => {
      saveState(recordFileLaunch(loadState(), cold));
      // A PDF arrived while we were about to ask (or asking automatically): back off.
      if (useDefaultAppUi.getState().auto) useDefaultAppUi.setState({ open: false, auto: false });
    });
    const onInstalled = () => {
      if (!isStandalone(window)) useDefaultAppUi.setState({ installedToast: true });
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      off();
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => useDefaultAppUi.setState({ installedToast: false }), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  return (
    <>
      {open && (getDesktop() ? <DesktopDefaultDialog auto={auto} /> : <DefaultAppDialog />)}
      {toast && (
        <div
          role="status"
          data-testid="installed-toast"
          className="absolute bottom-6 left-1/2 z-[60] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-md border border-emerald-700 bg-emerald-950/95 px-3 py-2 text-sm text-emerald-100 shadow-xl"
        >
          <span aria-hidden="true">✓</span>
          <span className="flex-1">האפליקציה הותקנה — פתח אותה מתפריט התחל כדי להגדיר כברירת מחדל</span>
          <button
            type="button"
            onClick={() => useDefaultAppUi.setState({ installedToast: false })}
            aria-label="סגור הודעה"
            className="rounded px-1 text-emerald-300 hover:bg-emerald-900 hover:text-white"
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}

function choose(choice: PromptChoice) {
  saveState(applyChoice(loadState(), choice, Date.now()));
  useDefaultAppUi.setState({ open: false, auto: false });
}

function DefaultAppDialog() {
  const [os] = useState<Os>(currentOs);
  const [standalone] = useState(() => isStandalone(window));
  const [settingsOpened, setSettingsOpened] = useState(false);
  const primary = useRef<HTMLElement | null>(null);
  const setPrimary = (el: HTMLElement | null) => {
    primary.current = el;
  };

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    primary.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        choose('later');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.({ preventScroll: true });
    };
  }, []);

  const osLabel = os === 'mac' ? 'macOS' : os === 'windows' ? 'Windows' : 'מערכת ההפעלה';

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/95 p-4" dir="rtl">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="default-app-title"
        data-testid="default-app-dialog"
        data-os={os}
        className="flex max-h-[calc(100vh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-800 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start gap-3 border-b border-slate-700 px-5 py-4">
          <img src={`${BASE}icons/file-pdf-256.png`} alt="" width={44} height={44} className="h-11 w-11 shrink-0 object-contain" />
          <div className="min-w-0 flex-1">
            <h2 id="default-app-title" className="text-lg font-semibold">
              הגדר את Advanced PDF כתוכנת ברירת המחדל לקובצי PDF
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              לאחר ההגדרה, לחיצה כפולה על כל קובץ PDF תפתח אותו כאן, וקובצי ה‑PDF במחשב יוצגו עם הסמל הזה.{' '}
              {osLabel} לא מאפשרת לאף תוכנה להגדיר את עצמה כברירת מחדל — נדרש אישור שלך, פעם אחת, בהגדרות המערכת.
            </p>
          </div>
          <button
            type="button"
            onClick={() => choose('later')}
            aria-label="סגור"
            className="rounded p-1 text-lg leading-none text-slate-400 hover:bg-slate-700 hover:text-white"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
          {!standalone && <InstallFirst />}

          {os === 'windows' && (
            <>
              <div className="flex flex-col gap-2">
                <a
                  ref={setPrimary}
                  href={WINDOWS_DEFAULT_APPS_URI}
                  data-testid="open-default-apps"
                  onClick={() => setSettingsOpened(true)}
                  className="inline-flex w-max items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                >
                  פתח את הגדרות „אפליקציות ברירת מחדל”
                  <span aria-hidden="true">↗</span>
                </a>
                <p className="text-xs text-slate-400" data-testid="settings-hint">
                  {settingsOpened
                    ? 'אם הדפדפן שואל „לפתוח את הגדרות?” — אשר. השאר חלון זה פתוח ובצע את השלבים בחלון ההגדרות:'
                    : 'הדפדפן ישאל אם לפתוח את ההגדרות — אשר. אחר כך בצע שלושה שלבים:'}
                </p>
              </div>
              <ol className="grid gap-3 sm:grid-cols-3" data-testid="steps">
                <Step n={1} text={<>בתיבת החיפוש „הגדר ברירת מחדל עבור סוג קובץ” הקלד <b dir="ltr">.pdf</b></>}>
                  <MockSettings>
                    <div className="text-[9px] text-slate-500">Set a default for a file type</div>
                    <div className="mt-1 flex h-6 items-center border-b-2 border-sky-600 bg-white px-1.5 font-mono text-[11px] text-slate-800" dir="ltr">
                      .pdf<span className="ml-px inline-block h-3 w-px animate-pulse bg-slate-700" />
                    </div>
                  </MockSettings>
                </Step>
                <Step n={2} text={<>לחץ על התוכנה שמופיעה כעת (למשל Microsoft Edge)</>}>
                  <MockSettings>
                    <div className="text-[9px] text-slate-500" dir="ltr">.pdf</div>
                    <div className="mt-1 flex h-7 items-center gap-1.5 rounded bg-white px-1.5 text-[10px] text-slate-800 ring-2 ring-sky-500" dir="ltr">
                      <span className="h-3.5 w-3.5 rounded-sm bg-gradient-to-br from-sky-400 to-emerald-400" />
                      Microsoft Edge
                      <span className="ml-auto text-slate-400">›</span>
                    </div>
                  </MockSettings>
                </Step>
                <Step n={3} text={<>בחר <b>Advanced PDF</b> ולחץ „הגדר ברירת מחדל”</>}>
                  <MockSettings>
                    <div className="flex h-6 items-center gap-1.5 rounded bg-sky-50 px-1.5 text-[10px] font-semibold text-slate-800 ring-1 ring-sky-500" dir="ltr">
                      <img src={`${BASE}icons/icon-192.png`} alt="" className="h-3.5 w-3.5" />
                      Advanced PDF
                    </div>
                    <div className="mt-1.5 flex justify-end" dir="ltr">
                      <span className="rounded bg-sky-700 px-2 py-0.5 text-[9px] text-slate-950">Set default</span>
                    </div>
                  </MockSettings>
                </Step>
              </ol>
              <p className="text-xs text-slate-400">
                ב‑Windows 10: בעמוד „אפליקציות ברירת מחדל” לחץ „בחר אפליקציות ברירת מחדל לפי סוג קובץ” ← <span dir="ltr">.pdf</span> ← Advanced PDF.
              </p>
              {showWindowsDownload() && (
                <Alt>
                  <b>מעדיפים תוכנה רגילה?</b>{' '}
                  <a href={WINDOWS_DOWNLOAD_URL} data-testid="download-windows" className="font-semibold text-sky-300 underline hover:text-sky-200">
                    הורד גרסת Windows
                  </a>{' '}
                  — מתקין שמגדיר את סמל קובצי ה‑PDF ורושם את התוכנה ברשימת ברירות המחדל.
                </Alt>
              )}
              <Alt>
                <b>דרך נוספת:</b> לחיצה ימנית על קובץ PDF כלשהו ← <b>פתח באמצעות</b> ← <b>בחר אפליקציה אחרת</b> ← <b>Advanced PDF</b> ← <b>תמיד</b>.
              </Alt>
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100" data-testid="fix-icon">
                <b>קובצי ה‑PDF מופיעים בלי אייקון?</b> Chrome לא תמיד מעביר ל‑Windows את אייקון הקבצים.
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <a
                    href={`${BASE}tools/fix-pdf-icon.ps1`}
                    download="fix-pdf-icon.ps1"
                    className="rounded-md bg-amber-500 px-3 py-1.5 font-semibold text-slate-900 hover:bg-amber-400"
                  >
                    הורד כלי תיקון אייקון
                  </a>
                  <span className="text-xs text-amber-200/80">
                    בתיקיית ההורדות: לחיצה ימנית ← „פתח במסוף” ← הדבק:
                  </span>
                </div>
                <code dir="ltr" className="mt-2 block select-all rounded bg-slate-950/60 px-2 py-1 text-xs text-slate-200">
                  powershell -ExecutionPolicy Bypass -File .\fix-pdf-icon.ps1
                </code>
              </div>
            </>
          )}

          {os === 'mac' && (
            <>
              <ol className="grid gap-3 sm:grid-cols-3" data-testid="steps">
                <Step n={1} text={<>ב‑Finder: לחיצה ימנית (Control+לחיצה) על קובץ PDF ← <b>קבל מידע</b> (<span dir="ltr">⌘I</span>)</>}>
                  <MockMac>
                    <div className="rounded bg-white/90 px-1.5 py-0.5 text-[10px] text-slate-500" dir="ltr">Open</div>
                    <div className="mt-0.5 rounded bg-sky-700 px-1.5 py-0.5 text-[10px] text-slate-950" dir="ltr">Get Info</div>
                  </MockMac>
                </Step>
                <Step n={2} text={<>תחת <b>פתח באמצעות</b> בחר <b>Advanced PDF</b></>}>
                  <MockMac>
                    <div className="text-[9px] text-slate-500" dir="ltr">▾ Open with:</div>
                    <div className="mt-1 flex h-6 items-center gap-1.5 rounded bg-white px-1.5 text-[10px] text-slate-800 ring-2 ring-sky-500" dir="ltr">
                      <img src={`${BASE}icons/icon-192.png`} alt="" className="h-3.5 w-3.5" />
                      Advanced PDF
                      <span className="ml-auto text-slate-400">⌃</span>
                    </div>
                  </MockMac>
                </Step>
                <Step n={3} text={<>לחץ <b>שנה הכל…</b> ואשר <b>המשך</b></>}>
                  <MockMac>
                    <div className="flex justify-center" dir="ltr">
                      <span className="rounded bg-white px-2 py-0.5 text-[10px] text-slate-800 ring-2 ring-sky-500">Change All…</span>
                    </div>
                  </MockMac>
                </Step>
              </ol>
              <Alt>אחרי „שנה הכל” כל קובצי ה‑PDF ייפתחו ב‑Advanced PDF. (macOS לא מאפשרת לפתוח את חלון „קבל מידע” מתוך האפליקציה.)</Alt>
            </>
          )}

          {os === 'other' && (
            <Alt>
              במערכת זו: לחיצה ימנית על קובץ PDF ← <b>פתח באמצעות</b> ← <b>Advanced PDF</b>, ובחר להשתמש בה תמיד (אם האפשרות קיימת). פתיחת קבצים
              מהמערכת נתמכת ב‑Edge/Chrome במחשבי Windows, macOS, Linux ו‑ChromeOS.
            </Alt>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-700 bg-slate-900/40 px-5 py-3">
          <button
            type="button"
            ref={os === 'windows' ? undefined : setPrimary}
            onClick={() => choose('done')}
            data-testid="default-app-done"
            className={
              'rounded-md px-4 py-1.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ' +
              (settingsOpened || os !== 'windows' ? 'bg-emerald-600 text-white hover:bg-emerald-500' : 'border border-slate-600 text-slate-200 hover:bg-slate-700')
            }
          >
            כבר הגדרתי
          </button>
          <button
            type="button"
            onClick={() => choose('later')}
            data-testid="default-app-later"
            className="rounded-md border border-slate-600 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            הזכר לי מאוחר יותר
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => choose('never')}
            data-testid="default-app-never"
            className="rounded-md px-3 py-1.5 text-sm text-slate-400 hover:bg-slate-700 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            אל תשאל שוב
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Persist the one-time answer in the desktop shell (userData/prefs.json). */
function recordDesktopAnswer(desktop: PdfDesktopApi, answer: DesktopAnswer): void {
  if (!desktop.setPref) return;
  void desktop.setPref(DESKTOP_PROMPT_PREF, makeDesktopRecord(answer, Date.now())).catch((err) => console.error('[desktop] cannot save the answer', err));
}

type DesktopPhase = 'ask' | 'guide' | 'confirmed';

/**
 * Windows desktop app: the one-time question (auto, first launch) or the same
 * dialog from the menu. Compact, Windows-dialog-like; "כן, הגדר" opens Settings
 * and shows a 2-step guide that closes itself once Windows reports the change.
 */
function DesktopDefaultDialog({ auto }: { auto: boolean }) {
  const [desktop] = useState(getDesktop);
  const [phase, setPhase] = useState<DesktopPhase>('ask');
  const [alreadyDefault, setAlreadyDefault] = useState(false);
  const answered = useRef(false);
  const primary = useRef<HTMLButtonElement | null>(null);

  const close = () => useDefaultAppUi.setState({ open: false, auto: false });
  const answer = (a: DesktopAnswer) => {
    if (!desktop || answered.current) return;
    answered.current = true;
    recordDesktopAnswer(desktop, a);
  };
  const dismiss = () => {
    // Esc / × on the automatic question = "לא עכשיו" (asked again on the next start).
    if (auto && phase === 'ask') answer('no');
    close();
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    primary.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.({ preventScroll: true });
    };
  }, []);

  // Opened from the menu: say so when we already are the default.
  useEffect(() => {
    if (auto || !desktop) return;
    let stop = false;
    void desktop
      .isDefaultPdfApp()
      .catch(() => null)
      .then((d) => !stop && setAlreadyDefault(d === true));
    return () => {
      stop = true;
    };
  }, [auto, desktop]);

  // Only while the user is in Settings: watch for the change, then close by ourselves.
  useEffect(() => {
    if (phase !== 'guide' || !desktop) return;
    let stop = false;
    const check = () => {
      void desktop
        .isDefaultPdfApp()
        .catch(() => null)
        .then((d) => {
          if (!stop && d === true) setPhase('confirmed');
        });
    };
    const iv = window.setInterval(check, 2000);
    window.addEventListener('focus', check);
    return () => {
      stop = true;
      window.clearInterval(iv);
      window.removeEventListener('focus', check);
    };
  }, [phase, desktop]);

  useEffect(() => {
    if (phase !== 'confirmed') return;
    const t = window.setTimeout(close, 2500);
    return () => window.clearTimeout(t);
  }, [phase]);

  const openSettings = () => {
    if (!desktop) return;
    void desktop.openDefaultAppsSettings().catch((err) => console.error('[desktop] cannot open Settings', err));
  };

  const btn =
    'min-w-[6.5rem] rounded-md px-4 py-1.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300';

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" dir="rtl">
      <div
        role={phase === 'ask' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="default-app-title"
        aria-describedby="default-app-desc"
        data-testid="default-app-dialog"
        data-os="windows"
        data-desktop="true"
        data-phase={phase}
        className="w-full max-w-md overflow-hidden rounded-lg border border-slate-600 bg-slate-800 text-slate-100 shadow-2xl"
      >
        <div className="flex h-8 items-center justify-between border-b border-slate-700 bg-slate-900/60 ps-3 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <img src={`${BASE}icons/icon-192.png`} alt="" className="h-4 w-4" />
            Advanced PDF
          </span>
          <button
            type="button"
            onClick={dismiss}
            aria-label="סגור"
            data-testid="default-app-close"
            className="flex h-8 w-11 items-center justify-center text-base text-slate-400 hover:bg-red-600 hover:text-white"
          >
            ×
          </button>
        </div>

        {phase === 'ask' && (
          <>
            <div className="flex items-start gap-4 px-5 pb-4 pt-5">
              <img src={`${BASE}icons/icon-192.png`} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-lg" />
              <div className="min-w-0">
                <h2 id="default-app-title" className="text-base font-semibold leading-snug">
                  להגדיר את Advanced PDF כתוכנה שפותחת קובצי PDF?
                </h2>
                <p id="default-app-desc" className="mt-1.5 text-sm text-slate-400">
                  לחיצה כפולה על קובץ PDF תפתח אותו כאן. Windows מבקשת לאשר זאת פעם אחת בחלון ההגדרות.
                </p>
                {alreadyDefault && (
                  <p role="status" data-testid="default-app-already" className="mt-2 text-sm text-emerald-300">
                    ✓ Advanced PDF כבר מוגדרת כתוכנת ברירת המחדל לקובצי PDF.
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-700 bg-slate-900/40 px-5 py-3">
              <button
                type="button"
                ref={primary}
                data-testid="default-app-yes"
                onClick={() => {
                  answer('yes');
                  setPhase('guide');
                  openSettings();
                }}
                className={`${btn} bg-sky-700 text-slate-950 hover:bg-sky-600`}
              >
                הגדר
              </button>
              <button
                type="button"
                data-testid="default-app-no"
                onClick={() => {
                  answer('no');
                  close();
                }}
                className={`${btn} border border-slate-600 text-slate-200 hover:bg-slate-700`}
              >
                לא עכשיו
              </button>
            </div>
          </>
        )}

        {phase === 'guide' && (
          <>
            <div className="flex flex-col gap-3 px-5 pb-4 pt-5">
              <h2 id="default-app-title" className="text-base font-semibold">
                כמעט סיימנו — בחלון ההגדרות שנפתח:
              </h2>
              <ol className="grid grid-cols-2 gap-3" data-testid="steps">
                <Step n={1} text={<>בחר <b>Advanced PDF</b> עבור <b dir="ltr">.pdf</b></>}>
                  <MockSettings>
                    <div className="text-[9px] font-semibold text-slate-700" dir="ltr">.pdf</div>
                    <div className="mt-1 flex h-6 items-center gap-1.5 rounded bg-sky-50 px-1.5 text-[10px] font-semibold text-slate-800 ring-2 ring-sky-500" dir="ltr">
                      <img src={`${BASE}icons/icon-192.png`} alt="" className="h-3.5 w-3.5" />
                      Advanced PDF
                    </div>
                  </MockSettings>
                </Step>
                <Step n={2} text={<>לחץ <b>„הגדר ברירת מחדל”</b></>}>
                  <MockSettings>
                    <div className="flex h-6 items-center justify-end" dir="ltr">
                      <span className="rounded bg-sky-700 px-2 py-0.5 text-[9px] text-slate-950">Set default</span>
                    </div>
                  </MockSettings>
                </Step>
              </ol>
              <p id="default-app-desc" className="text-xs text-slate-400" data-testid="settings-hint">
                חלון זה ייסגר מעצמו כשההגדרה תיקלט. ההגדרות לא נפתחו?{' '}
                <button type="button" onClick={openSettings} className="text-sky-300 underline hover:text-sky-200">
                  פתח שוב
                </button>
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-700 bg-slate-900/40 px-5 py-3">
              <button type="button" data-testid="default-app-finished" onClick={close} className={`${btn} bg-sky-700 text-slate-950 hover:bg-sky-600`}>
                סיימתי
              </button>
            </div>
          </>
        )}

        {phase === 'confirmed' && (
          <div role="status" data-testid="default-app-confirmed" className="px-5 py-5 text-sm text-emerald-100">
            <h2 id="default-app-title" className="text-base font-semibold text-emerald-300">
              ✓ Advanced PDF היא עכשיו תוכנת ברירת המחדל לקובצי PDF
            </h2>
            <p id="default-app-desc" className="mt-1.5 text-slate-300">לחיצה כפולה על קובץ PDF תפתח אותו כאן.</p>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function InstallFirst() {
  const { canInstall, promptInstall } = useInstallPrompt();
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200" data-testid="install-first">
      <span className="flex-1">
        זו לשונית דפדפן. כדי ש‑Advanced PDF תופיע ברשימת התוכנות של המערכת, יש להתקין אותה קודם
        {canInstall ? '.' : ' (בתפריט הדפדפן ⋯ ← אפליקציות ← התקן), ולפתוח אותה מתפריט התחל.'}
      </span>
      {canInstall && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          className="rounded-md bg-sky-700 px-3 py-1 text-sm font-medium text-slate-950 hover:bg-sky-600"
        >
          התקן כאפליקציה
        </button>
      )}
    </div>
  );
}

function Step({ n, text, children }: { n: number; text: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-slate-700 bg-slate-900/50 p-2.5">
      <div className="flex items-start gap-2 text-sm">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-700 text-xs font-bold text-slate-950">{n}</span>
        <span className="min-w-0">{text}</span>
      </div>
      <div aria-hidden="true" className="mt-auto">
        {children}
      </div>
    </li>
  );
}

/** Tiny Windows 11 Settings look-alike, for the step illustrations. */
function MockSettings({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-slate-300 bg-slate-100 p-1.5 shadow-inner">
      <div className="mb-1 flex items-center gap-1" dir="ltr">
        <span className="text-[8px] font-semibold text-slate-600">Settings › Apps › Default apps</span>
      </div>
      {children}
    </div>
  );
}

function MockMac({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-slate-300 bg-slate-200 p-1.5 shadow-inner">
      <div className="mb-1 flex gap-0.5" dir="ltr">
        <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      </div>
      {children}
    </div>
  );
}

function Alt({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-slate-700 bg-slate-900/40 px-3 py-2 text-sm text-slate-300">{children}</p>;
}
