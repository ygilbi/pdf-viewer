/**
 * User names for pages ("קומת קרקע", "קומה א") — kept per file by LOCAL page number on
 * WorkspaceDoc.pageNames, so they survive adding / removing other files of the workspace.
 */
import type { WorkspaceDoc } from './types';

export const MAX_PAGE_NAME = 40;

type Docs = readonly Pick<WorkspaceDoc, 'numPages' | 'pageOffset' | 'pageNames'>[];

function locate(docs: Docs, page: number) {
  const d = docs.find((x) => page > x.pageOffset && page <= x.pageOffset + x.numPages);
  return d ? { doc: d, local: page - d.pageOffset } : null;
}

/** The user's name of global page `page`, or '' when it has none. */
export function pageName(docs: Docs, page: number): string {
  const at = locate(docs, page);
  return (at && at.doc.pageNames?.[at.local]) || '';
}

/** Short label for a page: its name, else "עמ׳ n" (n = page in its file). */
export function pageLabel(docs: Docs, page: number): string {
  const at = locate(docs, page);
  if (!at) return `עמ׳ ${page}`;
  return at.doc.pageNames?.[at.local] || `עמ׳ ${at.local}`;
}

/** Cleans a typed name (trims, single spaces, length cap). */
export function cleanPageName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_PAGE_NAME);
}

/** New pageNames map with `local` renamed (blank removes it); undefined when empty. */
export function withPageName(names: Record<number, string> | undefined, local: number, name: string): Record<number, string> | undefined {
  const next = { ...(names ?? {}) };
  const clean = cleanPageName(name);
  if (clean) next[local] = clean;
  else delete next[local];
  return Object.keys(next).length ? next : undefined;
}

/** Validates stored names (from IndexedDB / a project file). */
export function sanitizePageNames(raw: unknown, numPages: number): Record<number, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<number, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const p = Number(k);
    if (!Number.isInteger(p) || p < 1 || p > numPages || typeof v !== 'string') continue;
    const c = cleanPageName(v);
    if (c) out[p] = c;
  }
  return Object.keys(out).length ? out : undefined;
}
