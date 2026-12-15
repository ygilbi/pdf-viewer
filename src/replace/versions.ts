/**
 * The previous version of a replaced drawing file (only the last one), kept so the user can
 * compare with it or go back. Stored in its own IndexedDB database (the measurements database is
 * not touched), keyed by the fingerprint of the CURRENT file, with the old PDF and its work.
 * A project file (.apdf) carries it too (see project/projectFile.ts).
 */
import type { DocData } from '../core/replacePlan';

const DB_NAME = 'advanced-pdf-versions';
const STORE = 'previous';

export interface PreviousVersion {
  /** Fingerprint of the current (newer) file. */
  fingerprint: string;
  /** Name of the current file when the previous one was kept. */
  currentName: string;
  name: string;
  pdf: Blob;
  /** The previous file's work (LOCAL pages). */
  data: DocData;
  savedAt: number;
}

let dbp: Promise<IDBDatabase> | null = null;
const memory = new Map<string, PreviousVersion>();

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'fingerprint' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbp.catch(() => (dbp = null));
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = f(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function rememberPrevious(fingerprint: string, currentName: string, file: File, data: DocData): Promise<void> {
  const rec: PreviousVersion = { fingerprint, currentName, name: file.name, pdf: file, data, savedAt: Date.now() };
  memory.set(fingerprint, rec);
  await tx('readwrite', (s) => s.put(rec));
}

export async function getPrevious(fingerprint: string | undefined): Promise<PreviousVersion | undefined> {
  if (!fingerprint) return undefined;
  const m = memory.get(fingerprint);
  if (m) return m;
  try {
    const rec = await tx<PreviousVersion | undefined>('readonly', (s) => s.get(fingerprint));
    if (rec) memory.set(fingerprint, rec);
    return rec;
  } catch (e) {
    console.warn('[versions] lookup failed', e);
    return undefined;
  }
}

export async function forgetPrevious(fingerprint: string): Promise<void> {
  memory.delete(fingerprint);
  await tx('readwrite', (s) => s.delete(fingerprint)).catch(() => undefined);
}
