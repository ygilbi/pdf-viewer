/**
 * Tiny imperative bridge between the viewer (which owns the view transform in
 * refs, outside React) and anything else that wants to drive it — e.g. the
 * toolbar's zoom buttons and zoom readout.
 *
 *   viewerCommands.fit()        fit the current page into the viewport (animated)
 *   viewerCommands.zoomIn()     zoom in  ×1.5 around the viewport centre (animated)
 *   viewerCommands.zoomOut()    zoom out ÷1.5 around the viewport centre (animated)
 *   viewerCommands.zoomTo(pct)  set zoom in percent (100 = 1 CSS px per PDF point)
 *   viewerCommands.getZoom()    current zoom in percent (100 = 1 CSS px per PDF point)
 *   viewerCommands.getZoomInfo() full info (raw scale, fit scale, limits)
 *
 *   subscribeZoom(cb)           cb(percent, info) on every zoom change (≤ once per
 *                               animation frame). Called once immediately with the
 *                               current value. Returns an unsubscribe function.
 *   useZoom()                   React hook over the same data.
 *
 * All calls are safe no-ops while no viewer is mounted.
 */
import { useSyncExternalStore } from 'react';
import { useViewer } from '../../state/store';
import { displayOrder } from '../../state/pageOrder';
import type { Rect } from '../../core/types';

export interface ViewerZoomInfo {
  /** Zoom in percent: 100 = 1 CSS px per PDF page unit (point). */
  percent: number;
  /** Raw zoom: CSS px per page unit. */
  scale: number;
  /** Raw zoom that fits the current page into the viewport. */
  fitScale: number;
  minScale: number;
  maxScale: number;
}

/** Implemented by the mounted ViewerCanvas. */
export interface ViewerImpl {
  fit(): void;
  zoomIn(): void;
  zoomOut(): void;
  /** Raw scale (CSS px per page unit), anchored at viewport centre. */
  zoomToScale(scale: number): void;
  /** Zoom/pan to a rect of the current page (page units). Optional: added for text search. */
  zoomToRect?(rect: Rect): void;
  /** Bring a rect of the current page into view without zooming in (items table → drawing). */
  revealRect?(rect: Rect): void;
  /** Client (window) coordinates → page units of the current page. */
  screenToPage?(clientX: number, clientY: number): { x: number; y: number } | null;
}

let impl: ViewerImpl | null = null;
let info: ViewerZoomInfo = { percent: 100, scale: 1, fitScale: 1, minScale: 0.25, maxScale: 64 };
const subscribers = new Set<(percent: number, info: ViewerZoomInfo) => void>();

export const viewerCommands = {
  fit: (): void => impl?.fit(),
  zoomIn: (): void => impl?.zoomIn(),
  zoomOut: (): void => impl?.zoomOut(),
  zoomTo: (percent: number): void => {
    if (Number.isFinite(percent) && percent > 0) impl?.zoomToScale(percent / 100);
  },
  getZoom: (): number => info.percent,
  getZoomInfo: (): ViewerZoomInfo => info,
};

export function subscribeZoom(cb: (percent: number, info: ViewerZoomInfo) => void): () => void {
  subscribers.add(cb);
  cb(info.percent, info);
  return () => {
    subscribers.delete(cb);
  };
}

export function useZoom(): ViewerZoomInfo {
  return useSyncExternalStore(
    (onChange) => subscribeZoom(() => onChange()),
    () => info,
  );
}

// ---- internal (used by ViewerCanvas only) ----------------------------------

export function registerViewer(next: ViewerImpl | null): void {
  impl = next;
}

export function emitZoom(scale: number, fitScale: number, minScale: number, maxScale: number): void {
  if (
    scale === info.scale &&
    fitScale === info.fitScale &&
    minScale === info.minScale &&
    maxScale === info.maxScale
  ) {
    return;
  }
  info = { percent: scale * 100, scale, fitScale, minScale, maxScale };
  for (const cb of subscribers) cb(info.percent, info);
}

// ---- keep the view across a page change (floor to floor) ------------------

let keepView: number | null = null;

/**
 * The next page change keeps the zoom and the spot on the page (wheel / PageUp / PageDown / ← →
 * / prev-next buttons): on architectural sets the same corner of the next floor shows up.
 */
export function keepViewOnPageChange(toPage: number): void {
  keepView = toPage;
}

/** Called by ViewerCanvas when it shows `page`: was the change to it asked to keep the view? */
export function takeKeepView(page: number): boolean {
  const k = keepView === page;
  keepView = null;
  return k;
}

/** Go to `page` keeping the zoom and the spot (see keepViewOnPageChange). */
export function goToPageKeepingView(page: number, setPage: (n: number) => void, numPages: number, current: number): void {
  if (page < 1 || page > numPages || page === current) return;
  keepViewOnPageChange(page);
  setPage(page);
}

/** The page `step` places away from `current` in the pages panel's display order (null at an end). */
export function neighbourPage(current: number, step: 1 | -1, order: readonly number[] = displayOrder()): number | null {
  const i = order.indexOf(current);
  if (i < 0) return null;
  return order[i + step] ?? null;
}

/**
 * Next / previous page (wheel, PageUp / PageDown, arrows, the top bar buttons) in the display
 * order — the order the pages panel shows (dragged pages, file tabs) — keeping zoom and spot.
 */
export function stepPage(step: 1 | -1): void {
  const s = useViewer.getState();
  const to = neighbourPage(s.currentPage, step);
  if (to !== null) goToPageKeepingView(to, s.setPage, s.numPages, s.currentPage);
}

// ---- focus a rect (text search results) -----------------------------------

let pendingFocus: { page: number; rect: Rect } | null = null;

/** Zoom to `rect` on the current page now. */
export function zoomToRect(rect: Rect): void {
  impl?.zoomToRect?.(rect);
}

/** Remember a rect to zoom to once `page` has been laid out (used across a page change). */
export function setPendingFocus(page: number, rect: Rect): void {
  pendingFocus = { page, rect };
}

/** Called by ViewerCanvas after it fitted a newly shown page. */
export function takePendingFocus(page: number): Rect | null {
  if (!pendingFocus || pendingFocus.page !== page) return null;
  const r = pendingFocus.rect;
  pendingFocus = null;
  return r;
}

// ---- reveal items (items table → drawing) ---------------------------------

let pendingReveal: { page: number; rect: Rect } | null = null;

/**
 * Show `rect` of `page`: on the current page it pans (zooming out only if needed); on another page
 * the zoom and spot are kept across the change and then the rect is brought into view.
 */
export function revealOnPage(page: number, rect: Rect, current: number, setPage: (n: number) => void): void {
  if (page === current) {
    impl?.revealRect?.(rect);
    return;
  }
  pendingReveal = { page, rect };
  keepViewOnPageChange(page);
  setPage(page);
}

/** Called by ViewerCanvas after it laid out a newly shown page. */
export function takePendingReveal(page: number): Rect | null {
  if (!pendingReveal || pendingReveal.page !== page) return null;
  const r = pendingReveal.rect;
  pendingReveal = null;
  return r;
}

// ---- settled view (version compare layers render the other version sharp) -------

export interface SettledView {
  /** CSS px per page unit. */
  zoom: number;
  /** Visible part of the current page's space (page units; may extend beyond the page). */
  visible: Rect;
}

let settledView: SettledView | null = null;
const settledSubs = new Set<(v: SettledView) => void>();

/** Called by ViewerCanvas when the view stops moving. */
export function emitSettled(v: SettledView): void {
  settledView = v;
  for (const cb of settledSubs) cb(v);
}

/** cb(view) whenever the view settles (and now, with the last one). */
export function subscribeSettled(cb: (v: SettledView) => void): () => void {
  settledSubs.add(cb);
  if (settledView) cb(settledView);
  return () => {
    settledSubs.delete(cb);
  };
}

export function screenToPage(clientX: number, clientY: number): { x: number; y: number } | null {
  return impl?.screenToPage?.(clientX, clientY) ?? null;
}
