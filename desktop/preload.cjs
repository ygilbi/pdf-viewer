/**
 * Preload (sandboxed, context-isolated): exposes `window.pdfDesktop` to the web app.
 * Contract: src/desktop/bridge.ts (PdfDesktopApi).
 */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** @type {Set<(files: {name: string, bytes: ArrayBuffer}[]) => void>} */
const listeners = new Set();
let readySent = false;
/** Files that arrived while nobody was subscribed (e.g. between React effect re-runs). */
let held = [];
/** @type {Set<(state: unknown) => void>} */
const updateListeners = new Set();
/** @type {Set<(state: unknown) => void>} */
const shellListeners = new Set();

ipcRenderer.on('pdf:shell-update-state', (_e, state) => {
  for (const cb of shellListeners) {
    try {
      cb(state);
    } catch (err) {
      console.error('[desktop] onShellUpdateState listener failed', err);
    }
  }
});

ipcRenderer.on('pdf:update-ready', (_e, state) => {
  for (const cb of updateListeners) {
    try {
      cb(state);
    } catch (err) {
      console.error('[desktop] onUpdateReady listener failed', err);
    }
  }
});

ipcRenderer.on('pdf:open-files', (_e, files) => {
  const list = (Array.isArray(files) ? files : []).map((f) => {
    const u8 = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes);
    return {
      name: String(f.name),
      bytes: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength),
      ...(typeof f.saveToken === 'string' ? { saveToken: f.saveToken } : {}),
    };
  });
  if (!list.length) return;
  if (!listeners.size) {
    held.push(...list);
    return;
  }
  for (const cb of listeners) {
    try {
      cb(list);
    } catch (err) {
      console.error('[desktop] onOpenFiles listener failed', err);
    }
  }
});

contextBridge.exposeInMainWorld('pdfDesktop', {
  isDesktop: true,
  version: String(ipcRenderer.sendSync('pdf:version') || ''),
  platform: process.platform,
  /** Subscribe to PDFs opened from Explorer / the command line. The first subscription releases queued files. Returns unsubscribe. */
  onOpenFiles(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    if (held.length) {
      const list = held;
      held = [];
      queueMicrotask(() => cb(list));
    }
    if (!readySent) {
      readySent = true;
      ipcRenderer.send('pdf:renderer-ready');
    }
    return () => {
      listeners.delete(cb);
    };
  },
  /** Project files (.apdf): native "שמור בשם" → {token, name} or null. */
  projectSaveChoose: (suggestedName) => ipcRenderer.invoke('pdf:project-save-choose', String(suggestedName || '')),
  /** Writes the project bytes to a token's path (the opened / last saved project). */
  projectWrite: (token, bytes) => ipcRenderer.invoke('pdf:project-write', String(token), bytes),
  /** Token for a .apdf the user picked in the app (its real path, via webUtils); null otherwise. */
  projectTokenForFile: (file) => {
    let p = '';
    try {
      p = webUtils.getPathForFile(file) || '';
    } catch {
      p = '';
    }
    return p ? ipcRenderer.invoke('pdf:project-register', p) : Promise.resolve(null);
  },
  /** Unsaved changes, for the close prompt. */
  setDirty: (dirty) => ipcRenderer.send('pdf:set-dirty', !!dirty),
  /** The close prompt chose "שמור": save, then call closeNow(). Returns unsubscribe. */
  onSaveThenClose(cb) {
    if (typeof cb !== 'function') return () => {};
    const h = () => cb();
    ipcRenderer.on('pdf:save-then-close', h);
    return () => ipcRenderer.removeListener('pdf:save-then-close', h);
  },
  closeNow: () => ipcRenderer.send('pdf:close-now'),
  /** The save asked for by onSaveThenClose was cancelled or failed: stay open. */
  closeCancelled: () => ipcRenderer.send('pdf:close-cancelled'),
  /** Writes an exported file (xlsx / csv / pdf) to a temp folder and opens it with its Windows program. */
  openWithSystem: (name, bytes) => ipcRenderer.invoke('pdf:open-with-system', String(name), bytes),
  /** Opens Settings › Apps › Default apps › Advanced PDF (Windows 10/11). */
  openDefaultAppsSettings: () => ipcRenderer.invoke('pdf:open-default-apps'),
  /** true / false from the user's .pdf UserChoice, null when unknown. */
  isDefaultPdfApp: () => ipcRenderer.invoke('pdf:is-default'),
  /** Persistent preference from userData/prefs.json (allow-listed keys only); null when unset. */
  getPref: (key) => ipcRenderer.invoke('pdf:get-pref', String(key)),
  /** Stores a JSON-serialisable preference in userData/prefs.json. */
  setPref: (key, value) => ipcRenderer.invoke('pdf:set-pref', String(key), value),
  /** Checks the site for a new web build now and downloads it ({status, buildId?, downloadUrl?}). */
  checkForUpdates: () => ipcRenderer.invoke('pdf:update-check'),
  /** Reloads the window onto the downloaded build (false when there is none). */
  applyUpdate: () => ipcRenderer.invoke('pdf:update-apply'),
  /** {active, pending, lastCheck} */
  getUpdateState: () => ipcRenderer.invoke('pdf:update-state'),
  /** "שמור בשם": native Save dialog → {token, name} or null (cancelled). */
  saveAsChoose: (suggestedName) => ipcRenderer.invoke('pdf:save-as-choose', String(suggestedName || '')),
  /** Writes the PDF bytes to the path chosen with saveAsChoose (one write per token). */
  saveAsWrite: (token, bytes) => ipcRenderer.invoke('pdf:save-as-write', String(token), bytes),
  /** Program (installer) updates, since 0.4.0: {current, latest, previous, checking, download, installing, error, ...}. */
  getShellUpdateState: () => ipcRenderer.invoke('pdf:shell-update-state'),
  /** Asks the update feed now. → {status: 'available' | 'up-to-date' | 'error' | ..., state}. */
  checkShellUpdate: () => ipcRenderer.invoke('pdf:shell-update-check'),
  /** Downloads + verifies that version's installer, starts it and quits (newer, or the rollback version). */
  installShellUpdate: (version) => ipcRenderer.invoke('pdf:shell-update-install', String(version)),
  /** Program update state changes (check, download progress, install). Returns unsubscribe. */
  onShellUpdateState(cb) {
    if (typeof cb !== 'function') return () => {};
    shellListeners.add(cb);
    return () => {
      shellListeners.delete(cb);
    };
  },
  /** Called when a new build was downloaded. Returns unsubscribe. */
  onUpdateReady(cb) {
    if (typeof cb !== 'function') return () => {};
    updateListeners.add(cb);
    return () => {
      updateListeners.delete(cb);
    };
  },
});
