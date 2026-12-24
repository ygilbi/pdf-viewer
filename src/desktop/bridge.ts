/**
 * Bridge to the Windows desktop shell (Electron, desktop/preload.cjs).
 * In the browser / PWA `window.pdfDesktop` is undefined and every helper here is a no-op.
 */
import { setFileSaveTarget } from '../project/saveTarget';
import { useEffect, useRef } from 'react';

export interface DesktopOpenedFile {
  name: string;
  bytes: ArrayBuffer;
  /** .apdf opened from Explorer: token for "שמור" to write back to it (newer installers only). */
  saveToken?: string;
}

export interface PdfDesktopApi {
  readonly isDesktop: true;
  /** Desktop app version (desktop/package.json). */
  readonly version: string;
  readonly platform?: string;
  /** PDFs opened from Explorer / "Open with" / the command line. Returns unsubscribe. */
  onOpenFiles(cb: (files: DesktopOpenedFile[]) => void): () => void;
  /** Settings › Apps › Default apps › Advanced PDF (Windows 10/11). */
  openDefaultAppsSettings(): Promise<void>;
  /** The user's .pdf choice is Advanced PDF (true), another app (false), or unknown (null). */
  isDefaultPdfApp(): Promise<boolean | null>;
  /**
   * Persistent preferences in the desktop app's userData/prefs.json (survive cleared
   * site data). Allow-listed keys only (main.cjs PREF_KEYS); null when unset.
   * Optional: absent in desktop builds older than 0.2.0.
   */
  getPref?(key: DesktopPrefKey): Promise<unknown>;
  setPref?(key: DesktopPrefKey, value: unknown): Promise<void>;
  /**
   * Web-content updates (desktop/updater.cjs). Optional: absent before 0.3.0.
   * checkForUpdates downloads a new build right away when there is one.
   */
  checkForUpdates?(): Promise<DesktopUpdateResult>;
  /** Reloads the window onto the downloaded build. */
  applyUpdate?(): Promise<boolean>;
  getUpdateState?(): Promise<DesktopUpdateState>;
  /** A new build was downloaded and is ready (applyUpdate, or the next launch, uses it). Returns unsubscribe. */
  onUpdateReady?(cb: (state: DesktopUpdateState) => void): () => void;
  /**
   * "שמור בשם": native Save dialog (default folder = where the last PDF was opened from). Resolves
   * null when the user cancels; `token` authorises ONE saveAsWrite to the chosen path (the renderer
   * never sees or chooses a path itself). Optional: absent in installers built before this API (main.cjs / preload.cjs need a new installer) —
   * the web fallback (save picker / download) is used there.
   */
  saveAsChoose?(suggestedName: string): Promise<DesktopSaveTarget | null>;
  /** Writes the bytes to the path chosen with saveAsChoose. */
  saveAsWrite?(token: string, bytes: ArrayBuffer): Promise<void>;
  /** Project files: native "שמור בשם" (→ token for its path), write to a token, token of a picked file. Newer installers only. */
  projectSaveChoose?(suggestedName: string): Promise<DesktopSaveTarget | null>;
  projectWrite?(token: string, bytes: ArrayBuffer): Promise<void>;
  projectTokenForFile?(file: File): Promise<string | null>;
  /** Unsaved changes (the window's close prompt asks to save). */
  setDirty?(dirty: boolean): void;
  /** The close prompt chose "שמור": save, then closeNow(). Returns unsubscribe. */
  onSaveThenClose?(cb: () => void): () => void;
  closeNow?(): void;
  /** That save was cancelled or failed: stay open. Newer installers only. */
  closeCancelled?(): void;
  /** Opens an exported file (xlsx / csv / pdf) with its Windows program (written to a temp folder). Optional: newer installers only. */
  openWithSystem?(name: string, bytes: ArrayBuffer): Promise<void>;
  /**
   * Program (installer) updates — desktop/shellUpdater.cjs. Optional: absent before 0.4.0
   * (those installers need the new installer once, by hand).
   */
  getShellUpdateState?(): Promise<ShellUpdateState>;
  checkShellUpdate?(): Promise<ShellUpdateCheck>;
  /** Downloads + verifies that version's installer, runs it and quits the app (newer or rollback). */
  installShellUpdate?(version: string): Promise<ShellInstallResult>;
  onShellUpdateState?(cb: (state: ShellUpdateState) => void): () => void;
}

export interface ShellRelease {
  version: string;
  /** Hebrew "what's new" lines ("- …"), may be empty. */
  notes: string;
  publishedAt: string | null;
  asset: { name: string; size: number };
}

export interface ShellUpdateState {
  /** Installed program version. */
  current: string;
  /** This OS has installers (Windows / macOS). */
  supported: boolean;
  /** Installed app (false when run from source). */
  packaged?: boolean;
  checking?: boolean;
  /** ms epoch of the last successful check, or null. */
  lastCheck?: number | null;
  error?: string | null;
  /** Newest release above `current`, or null. */
  latest?: ShellRelease | null;
  /** Newest release below `current` (the rollback target), or null. */
  previous?: ShellRelease | null;
  download?: { version: string; received: number; total: number } | null;
  /** The installer was started; the app is about to quit. */
  installing?: { version: string } | null;
}

export interface ShellUpdateCheck {
  status: 'available' | 'up-to-date' | 'error' | 'busy' | 'unsupported';
  error?: string;
  state: ShellUpdateState;
}

export interface ShellInstallResult {
  status: 'installing' | 'busy' | 'error' | 'ready' | 'cancelled';
  version?: string;
  /** mac-translocated: run from the Downloads/dmg — move to Applications first; mac-no-write: no permission. */
  code?: 'mac-translocated' | 'mac-no-write';
  error?: string;
}

export interface DesktopSaveTarget {
  token: string;
  /** File name (no folder) the user chose, with .pdf. */
  name: string;
}

export interface DesktopUpdateState {
  /** Build being served. */
  active: string | null;
  /** Downloaded build waiting for a reload / restart, or null. */
  pending: string | null;
  /** ms epoch of the last successful check, or null. */
  lastCheck: number | null;
}

export interface DesktopUpdateResult {
  status: 'up-to-date' | 'downloaded' | 'pending' | 'incompatible' | 'busy' | 'error';
  buildId?: string;
  /** status 'incompatible': page with the new installer. */
  downloadUrl?: string;
  error?: string;
}

/** Keys accepted by getPref / setPref (keep in sync with PREF_KEYS in desktop/main.cjs). */
export type DesktopPrefKey = 'defaultPdfPrompt';

declare global {
  interface Window {
    readonly pdfDesktop?: PdfDesktopApi;
  }
}

export function getDesktop(): PdfDesktopApi | null {
  if (typeof window === 'undefined') return null;
  const d = window.pdfDesktop;
  return d && d.isDesktop === true ? d : null;
}

export const isDesktopApp = (): boolean => getDesktop() !== null;

/** Wraps the bytes the desktop shell read from disk as File objects. */
export function toFiles(files: readonly DesktopOpenedFile[]): File[] {
  return files.map((f) => {
    const file = new File([f.bytes], f.name, { type: 'application/pdf' });
    if (f.saveToken) setFileSaveTarget(file, { token: f.saveToken });
    return file;
  });
}

/** Delivers PDFs opened through the desktop shell via `onFiles` (desktop counterpart of useFileLaunch). */
export function useDesktopFileOpen(onFiles: (files: File[]) => void | Promise<void>): void {
  const ref = useRef(onFiles);
  ref.current = onFiles;
  useEffect(() => {
    const d = getDesktop();
    if (!d) return;
    return d.onOpenFiles((files) => {
      if (!files.length) return;
      try {
        void ref.current(toFiles(files));
      } catch (err) {
        console.error('[desktop] failed to open files', err);
      }
    });
  }, []);
}
