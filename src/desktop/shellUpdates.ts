/**
 * Program updates of the desktop app ("מנהל עדכונים"), renderer side.
 * The main process (desktop/shellUpdater.cjs) checks the update feed on every launch; this store
 * mirrors its state, drives the "הגדרות התוכנה" dialog and the "גרסה חדשה זמינה" toast, and asks
 * before every install (owner, 2026-12-06). Web / PWA and desktop builds before 0.4.0: inert.
 */
import { create } from 'zustand';
import { getDesktop, type ShellInstallResult, type ShellUpdateState } from './bridge';

export interface ShellUpdatesUi {
  /** Null until the main process answered (or forever on old installers / the web). */
  state: ShellUpdateState | null;
  /** The desktop app predates program updates (installed before 0.4.0). */
  legacy: boolean;
  dialogOpen: boolean;
  /** Versions whose launch toast the user closed (this run only: next launch asks again). */
  dismissed: string[];
  /** Short Hebrew result of the last action, shown in the dialog. */
  message: { kind: 'ok' | 'error'; text: string } | null;
}

export const useShellUpdates = create<ShellUpdatesUi>(() => ({
  state: null,
  legacy: false,
  dialogOpen: false,
  dismissed: [],
  message: null,
}));

let started = false;

/** Mount once (App): first state + live updates from the main process. */
export function initShellUpdates(): () => void {
  const d = getDesktop();
  if (!d || started) return () => {};
  if (!d.getShellUpdateState || !d.onShellUpdateState) {
    useShellUpdates.setState({ legacy: true });
    return () => {};
  }
  started = true;
  const off = d.onShellUpdateState((state) => useShellUpdates.setState({ state }));
  void d
    .getShellUpdateState()
    .then((state) => useShellUpdates.setState({ state }))
    .catch((err) => console.error('[desktop] program update state', err));
  return () => {
    off();
    started = false;
  };
}

export function openAppSettings(): void {
  useShellUpdates.setState({ dialogOpen: true, message: null });
}

export function closeAppSettings(): void {
  useShellUpdates.setState({ dialogOpen: false, message: null });
}

export function dismissUpdateToast(version: string): void {
  const s = useShellUpdates.getState();
  if (!s.dismissed.includes(version)) useShellUpdates.setState({ dismissed: [...s.dismissed, version] });
}

/** The launch toast: a newer version exists, nobody closed it, no dialog / install in progress. */
export function toastVersion(s: Pick<ShellUpdatesUi, 'state' | 'dismissed' | 'dialogOpen'>): string | null {
  const v = s.state?.latest?.version;
  if (!v || s.dialogOpen || s.state?.installing || s.dismissed.includes(v)) return null;
  return v;
}

export async function checkShellNow(): Promise<void> {
  const d = getDesktop();
  if (!d?.checkShellUpdate) return;
  useShellUpdates.setState({ message: null });
  try {
    const r = await d.checkShellUpdate();
    useShellUpdates.setState({ state: r.state });
    if (r.status === 'up-to-date') useShellUpdates.setState({ message: { kind: 'ok', text: 'התוכנה מעודכנת — זו הגרסה האחרונה.' } });
    else if (r.status === 'error') useShellUpdates.setState({ message: { kind: 'error', text: checkErrorText() } });
  } catch (err) {
    console.error('[desktop] program update check', err);
    useShellUpdates.setState({ message: { kind: 'error', text: checkErrorText() } });
  }
}

export async function installShellVersion(version: string): Promise<void> {
  const d = getDesktop();
  if (!d?.installShellUpdate) return;
  useShellUpdates.setState({ message: null });
  let r: ShellInstallResult;
  try {
    r = await d.installShellUpdate(version);
  } catch (err) {
    r = { status: 'error', error: String(err) };
  }
  if (r.status === 'error') useShellUpdates.setState({ message: { kind: 'error', text: installErrorText(r) } });
  // 'installing': the app quits in a moment; the main process already sent `installing`.
}

export function checkErrorText(): string {
  return 'לא ניתן לבדוק עדכונים כרגע. בדוק את החיבור לאינטרנט ונסה שוב.';
}

export function installErrorText(r: Pick<ShellInstallResult, 'code' | 'error'>): string {
  if (r.code === 'mac-translocated') return 'כדי לעדכן, גרור קודם את Advanced PDF לתיקיית „יישומים” (Applications) ופתח אותה משם.';
  if (r.code === 'mac-no-write') return 'אין הרשאה לעדכן את התוכנה בתיקייה שבה היא נמצאת. העבר אותה לתיקיית „יישומים” של המשתמש ונסה שוב.';
  if (/SHA-256|larger than expected|incomplete/i.test(r.error ?? '')) return 'הקובץ שהורד לא עבר את בדיקת התקינות, ולכן לא הותקן. נסה שוב.';
  if (/EACCES|EPERM|UNKNOWN|ENOENT/.test(r.error ?? '')) return 'Windows או האנטי-וירוס חסם את קובץ ההתקנה. התוכנה והעבודה שלך לא נפגעו. הורד את הגרסה מהאתר והתקן אותה ידנית.';
  return 'ההתקנה לא הצליחה. נסה שוב, או הורד את הגרסה מהאתר.';
}

/** "- a\n- b" → ["a", "b"] (plain lines kept as they are; empty lines dropped). */
export function noteLines(notes: string | null | undefined): string[] {
  return String(notes ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 30);
}

/** 123797088 → "118 MB". */
export function formatMb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export function percent(received: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.floor((received / total) * 100)));
}
