/**
 * Content of the always-visible top bar (TopMenu) — pure, so the rules unit-test without React.
 * Order = the owner's order of groups. Items that only make sense while editing are hidden in the
 * clean view mode (not just disabled), so the view mode's bar stays short.
 */
import { itemsTableAvailable } from '../../state/editMode';

export type TopMenuItemId =
  | 'open'
  | 'saveAs'
  | 'saveCopy'
  | 'merge'
  | 'compare'
  | 'prevPage'
  | 'page'
  | 'nextPage'
  | 'zoomOut'
  | 'zoomLevel'
  | 'zoomIn'
  | 'fit'
  | 'search'
  | 'export'
  | 'pdfTools'
  | 'category'
  | 'thumbs'
  | 'items'
  | 'fullscreen'
  | 'appSettings'
  | 'about'
  | 'user'
  | 'logout';

export type TopMenuGroupId = 'file' | 'pages' | 'zoom' | 'search' | 'export' | 'category' | 'view' | 'user';

export interface TopMenuGroup {
  id: TopMenuGroupId;
  /** Hebrew group name (role="group" aria-label). */
  label: string;
  items: readonly TopMenuItemId[];
}

export const TOP_MENU_GROUPS: readonly TopMenuGroup[] = [
  { id: 'file', label: 'קובץ', items: ['open', 'saveAs', 'saveCopy', 'merge', 'compare'] },
  { id: 'pages', label: 'דפים', items: ['prevPage', 'page', 'nextPage'] },
  { id: 'zoom', label: 'זום', items: ['zoomOut', 'zoomLevel', 'zoomIn', 'fit'] },
  { id: 'search', label: 'חיפוש', items: ['search'] },
  { id: 'export', label: 'ייצוא', items: ['export', 'pdfTools'] },
  // Category of NEW measurements: no other control sets it, so it stays here — edit mode only.
  { id: 'category', label: 'קטגוריה', items: ['category'] },
  { id: 'view', label: 'תצוגה', items: ['thumbs', 'items', 'fullscreen', 'about'] },
  // appSettings: the desktop app's "הגדרות התוכנה" (update manager + default PDF app) — desktop app only.
  { id: 'user', label: 'משתמש', items: ['appSettings', 'user', 'logout'] },
];

export interface TopMenuContext {
  editMode: boolean;
  /** The Fullscreen API exists (not on iPhone Safari). */
  fullscreen: boolean;
  /** A signed-in user (the web build's auth gate); the desktop app / dev may have none. */
  signedIn: boolean;
  /** Running inside the desktop app (Electron); the web / PWA has no program settings. */
  desktop?: boolean;
}

/** Edit-mode-only entries: the items table panel and the category of new measurements. */
const EDIT_ONLY: ReadonlySet<TopMenuItemId> = new Set(['items', 'category']);

export function isTopMenuItemVisible(id: TopMenuItemId, ctx: TopMenuContext): boolean {
  // Same rule as the M key / the drawer (state/editMode): the items table is an edit-mode panel.
  if (EDIT_ONLY.has(id) && !itemsTableAvailable(ctx)) return false;
  if (id === 'fullscreen') return ctx.fullscreen;
  if (id === 'user' || id === 'logout') return ctx.signedIn;
  if (id === 'appSettings') return !!ctx.desktop;
  return true;
}

/** The groups with their visible items, empty groups dropped. */
export function visibleTopMenu(ctx: TopMenuContext): TopMenuGroup[] {
  return TOP_MENU_GROUPS.map((g) => ({ ...g, items: g.items.filter((id) => isTopMenuItemVisible(id, ctx)) })).filter((g) => g.items.length > 0);
}

/**
 * Phones: entries kept in a fixed spot at the bar's end, outside the sideways-scrolling row, so
 * they are never out of view (QA #1 — Export, and the items table in edit mode, sat off-screen).
 */
export function pinnedTopMenuItems(ctx: TopMenuContext & { compact: boolean }): TopMenuItemId[] {
  if (!ctx.compact) return [];
  return (['items', 'export'] as const).filter((id) => isTopMenuItemVisible(id, ctx));
}
