import { localPageNo } from '../core/pageNames';
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useViewer } from '../state/store';
import { getPdfClient } from '../core/pdfClient';
import type { PageSize, WorkspaceDoc } from '../core/types';
import { useFileQueue } from '../state/fileQueue';
import { IconFilePdf, IconPanel, IconX } from './ui/icons';
import { persistentMeasurements } from '../core/tempMeasurements';
import { useShallow } from 'zustand/react/shallow';
import { pageChanges, useCompare } from '../compare/compareStore';
import { goToPageKeepingView } from './viewer/commands';
import { FileMenuButton, ReplaceVersionButton } from '../replace/FileMenu';
import { deletePages, startAddPages, undoEditPages, useEditPages } from '../replace/editPages';
import { movePageTo, resetPageOrder, useDisplayOrder, usePageOrder } from '../state/pageOrder';

// ---------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------
const THUMB_MAX_W = 140;
const THUMB_MAX_H = 200;
const ITEM_PAD = 8; // vertical padding inside a slot (top)
const LABEL_H = 20; // page-number row under each thumb
const HEADER_H = 78; // per-file header: name row + "החלפת גרסה" row
const FOOTER_H = 64; // pending files + "add" button after the last file (base height)
const PENDING_ROW_H = 26;
const OVERSCAN_PX = 400;
/** A thumb must stay visible this long before its render is requested (fast-scroll filter). */
const REQUEST_DELAY_MS = 120;
const CACHE_LIMIT = 60;

// ---------------------------------------------------------------------------
// LRU cache of rendered thumbnails (module-level so it survives collapse).
// ---------------------------------------------------------------------------
/** Cached thumbs are small, already-downsampled canvases (cheap to keep ~60). */
type Thumbnail = OffscreenCanvas | HTMLCanvasElement;
/**
 * Keyed by `${docId}:${localPage}` — doc ids are unique per session, so adding
 * or removing another file (which renumbers global pages) never invalidates
 * or mixes up cached thumbnails.
 */
const cache = new Map<string, Thumbnail>();

function cacheGet(key: string): Thumbnail | undefined {
  const b = cache.get(key);
  if (b) {
    cache.delete(key);
    cache.set(key, b); // bump recency
  }
  return b;
}
function cachePut(key: string, bitmap: Thumbnail) {
  cache.delete(key);
  cache.set(key, bitmap);
  while (cache.size > CACHE_LIMIT) {
    const k = cache.keys().next().value as string;
    cache.delete(k);
  }
}

/**
 * Thumbnails are rendered SUPERSAMPLE× larger than displayed and then
 * box-filtered down. pdf.js strokes hairlines at ≥1 device px, so dense CAD
 * drawings rendered directly at ~0.1 scale come out solid black; rendering
 * bigger and averaging gives a faithful grey preview. Render time is dominated
 * by vector work, not pixel count, so this costs little.
 */
const SUPERSAMPLE = 4;
const MAX_RENDER_PX = 1400;

function makeCanvas(w: number, h: number): Thumbnail {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Downsample by repeated halving (good-quality box filter), then to exact size. */
function downsample(src: ImageBitmap, w: number, h: number): Thumbnail {
  let cur: CanvasImageSource = src;
  let cw = src.width;
  let ch = src.height;
  while (cw / 2 >= w && ch / 2 >= h) {
    const nw = Math.max(1, Math.round(cw / 2));
    const nh = Math.max(1, Math.round(ch / 2));
    const c = makeCanvas(nw, nh);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, nw, nh);
    cur = c;
    cw = nw;
    ch = nh;
  }
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, w, h);
  return out;
}

/** Dev-only counter used by e2e checks to verify lazy rendering. */
function countRender() {
  if (import.meta.env.DEV) {
    const w = window as unknown as { __thumbRenderCount?: number };
    w.__thumbRenderCount = (w.__thumbRenderCount ?? 0) + 1;
  }
}

function thumbSize(size: PageSize | undefined): { w: number; h: number } {
  if (!size || size.width <= 0 || size.height <= 0) return { w: THUMB_MAX_W, h: THUMB_MAX_W * 1.414 };
  let w = THUMB_MAX_W;
  let h = (size.height / size.width) * w;
  if (h > THUMB_MAX_H) {
    w = (THUMB_MAX_H / h) * w;
    h = THUMB_MAX_H;
  }
  return { w: Math.round(w), h: Math.round(h) };
}

// ---------------------------------------------------------------------------
// Single thumbnail
// ---------------------------------------------------------------------------
interface ThumbProps {
  /** Global page number (what render() / setPage take). */
  page: number;
  /** Page number inside its file (shown under the thumb). */
  localPage: number;
  cacheKey: string;
  top: number;
  w: number;
  h: number;
  pageWidth: number;
  ready: boolean;
  active: boolean;
  count: number;
  /** Version-compare changes on this page (null = page not part of a compare). */
  changes: number | null;
  calibrated: boolean;
  /** The page's user name ("קומה א"), '' when none. */
  name: string;
  onSelect(page: number, e: React.MouseEvent): void;
  /** Picked with Ctrl / Shift+click (to delete several pages together). */
  picked: boolean;
  /** Drag to reorder (display order). */
  dragging: boolean;
  dropMark: 'before' | 'after' | null;
  onDragStartPage(page: number): void;
  onDragOverPage(page: number, after: boolean): void;
  onDropPage(page: number, after: boolean): void;
  onDragEndPage(): void;
  /** False for the only page of a file (the file itself is closed from its header). */
  canDelete: boolean;
  confirming: boolean;
  /** Ask (true) / stop asking (false) whether to delete this page. */
  onAskDelete(page: number | null): void;
  onDelete(page: number): void;
}

const Thumb = memo(function Thumb({
  page,
  localPage,
  cacheKey,
  top,
  w,
  h,
  pageWidth,
  ready,
  active,
  count,
  changes,
  calibrated,
  name,
  onSelect,
  picked,
  dragging,
  dropMark,
  onDragStartPage,
  onDragOverPage,
  onDropPage,
  onDragEndPage,
  canDelete,
  confirming,
  onAskDelete,
  onDelete,
}: ThumbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = (bmp: Thumbnail) => {
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      canvas.getContext('2d')?.drawImage(bmp, 0, 0);
      setDrawn(true);
    };
    const cached = cacheGet(cacheKey);
    if (cached) {
      draw(cached);
      return;
    }
    if (!ready) return;

    let cancelled = false;
    let task: { cancel(): void } | null = null;
    const timer = window.setTimeout(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const outW = Math.max(1, Math.round(w * dpr));
      const outH = Math.max(1, Math.round(h * dpr));
      const scale = Math.min(SUPERSAMPLE * outW, MAX_RENDER_PX) / pageWidth;
      countRender();
      const t = getPdfClient().render({ page, scale, priority: 0 });
      task = t;
      t.promise.then(
        (res) => {
          task = null;
          if (cancelled) {
            res.bitmap.close();
            return;
          }
          const thumb = downsample(res.bitmap, outW, outH);
          res.bitmap.close();
          cachePut(cacheKey, thumb);
          draw(thumb);
        },
        (err: unknown) => {
          task = null;
          if ((err as { name?: string })?.name !== 'AbortError' && !cancelled) {
            console.warn(`thumbnail ${page} failed`, err);
          }
        },
      );
    }, REQUEST_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
  }, [page, cacheKey, ready, w, h, pageWidth]);

  return (
    <div
      className={'absolute inset-x-0 flex flex-col items-center transition-opacity ' + (dragging ? 'opacity-40' : '')}
      style={{ top, paddingTop: ITEM_PAD }}
      data-testid="thumb"
      data-page={page}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-apdf-page', String(page));
        onDragStartPage(page);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-apdf-page')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const r = e.currentTarget.getBoundingClientRect();
        onDragOverPage(page, e.clientY > r.top + r.height / 2);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('application/x-apdf-page')) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onDropPage(page, e.clientY > r.top + r.height / 2);
      }}
      onDragEnd={onDragEndPage}
    >
      {dropMark && (
        <div
          data-testid="page-drop-indicator"
          className={'pointer-events-none absolute inset-x-3 h-1 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] ' + (dropMark === 'before' ? 'top-0' : '-bottom-1')}
        />
      )}
      <div className="group relative">
      <button
        type="button"
        onClick={(e) => onSelect(page, e)}
        aria-label={`דף ${localPage}`}
        aria-pressed={picked || undefined}
        aria-current={active ? 'page' : undefined}
        className={
          'relative block overflow-hidden rounded-sm bg-white transition-shadow focus:outline-none ' +
          (active
            ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-slate-800 shadow-lg shadow-sky-900/50'
            : 'ring-1 ring-slate-600 hover:ring-slate-400')
        }
        style={{ width: w, height: h }}
      >
        <canvas
          ref={canvasRef}
          data-thumb-page={page}
          data-state={drawn ? 'rendered' : 'pending'}
          className="block h-full w-full"
        />
        {picked && (
          <span data-testid="thumb-picked" className="absolute inset-0 z-10 flex items-center justify-center bg-sky-500/35 ring-4 ring-inset ring-sky-400">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-600 text-base font-bold text-slate-950 shadow">✓</span>
          </span>
        )}
        {!drawn && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-200">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
          </div>
        )}
        {changes != null && (
          <span
            data-testid="thumb-changes"
            className={
              'absolute start-1 top-1 min-w-[1.25rem] rounded-full px-1 text-center text-[10px] font-bold leading-5 text-white ' +
              (changes > 0 ? 'bg-pink-600 shadow-[0_0_8px_rgba(255,42,149,0.9)]' : 'bg-slate-500/80')
            }
            title={changes > 0 ? `${changes} שינויים בדף` : 'ללא שינויים'}
          >
            {changes > 0 ? changes : '✓'}
          </span>
        )}
        {count > 0 && (
          <span
            className="absolute end-1 top-1 min-w-[1.25rem] rounded-full bg-sky-700 px-1 text-center text-[10px] font-semibold leading-5 text-slate-950 shadow"
            title={`${count} מדידות בדף`}
          >
            {count}
          </span>
        )}
      </button>
      {canDelete && !confirming && (
        <button
          type="button"
          onClick={() => onAskDelete(page)}
          title="מחק את העמוד"
          aria-label={`מחק את דף ${localPage}`}
          data-testid="thumb-delete"
          className={
            'absolute bottom-1 end-1 flex h-6 w-6 items-center justify-center rounded bg-slate-900/85 text-slate-200 hover:bg-red-600 hover:text-white focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ' +
            (active ? 'opacity-100' : 'opacity-0')
          }
        >
          <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
          </svg>
        </button>
      )}
      {confirming && (
        <div data-testid="thumb-delete-confirm" className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-sm bg-slate-900/95 p-1 text-center text-[11px] leading-tight text-white">
          <span>
            למחוק את העמוד?
            {count > 0 && <span className="block text-amber-300">{count === 1 ? 'גם הסימון שעליו יימחק' : `גם ${count} הסימונים יימחקו`}</span>}
          </span>
          <span className="flex gap-1">
            <button type="button" autoFocus onClick={() => onDelete(page)} data-testid="thumb-delete-yes" className="rounded bg-red-600 px-2.5 py-1 font-bold hover:bg-red-500">
              מחק
            </button>
            <button type="button" onClick={() => onAskDelete(null)} className="rounded bg-slate-700 px-2 py-1 hover:bg-slate-600">
              ביטול
            </button>
          </span>
        </div>
      )}
      </div>
      <div
        className={
          'flex items-center gap-1 text-[11px] tabular-nums ' + (active ? 'font-semibold text-sky-300' : 'text-slate-400')
        }
        style={{ height: LABEL_H }}
      >
        {calibrated && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" title="דף מכויל" />}
        {localPage}
        {name ? (
          <span data-testid="thumb-page-name" className="max-w-[8rem] truncate font-sans text-amber-200" dir="auto" title={name}>
            · {name}
          </span>
        ) : null}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
interface SidebarProps {
  /** When given (drawer mode), the header button hides the drawer instead of collapsing in place. */
  onHide?: () => void;
  /** Extra header buttons (e.g. the drawer's pin toggle). */
  headerActions?: ReactNode;
}

const PlusIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/**
 * "+ הוסף עמודים" — picks PDFs from the computer and inserts their pages into the current file,
 * right after the current page (a new file opens from the "+" on the file tabs).
 */
function AddPagesButton({ onPick, testId, compact }: { onPick(): void; testId: string; compact?: boolean }) {
  const busy = useEditPages((s) => s.busy);
  const loading = useFileQueue((s) => s.items.some((i) => i.status !== 'error'));
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={!!busy || loading}
      data-testid={testId}
      title="הוספת עמודים מקובץ PDF במחשב אל הקובץ הנוכחי, אחרי הדף המוצג (ניתן לבחור כמה קבצים)"
      className={
        'flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-sky-600/80 bg-sky-950/40 font-semibold text-sky-200 ' +
        'transition-colors hover:border-sky-400 hover:bg-sky-900/50 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ' +
        (compact ? 'h-8 text-[11px]' : 'h-9 text-xs')
      }
    >
      <PlusIcon size={compact ? 14 : 16} />
      {busy === 'add' ? 'מוסיף עמודים…' : 'הוסף עמודים'}
    </button>
  );
}

/** Result of the last added / deleted pages, with "בטל" until something else is edited. */
function EditPagesStatus() {
  const { busy, error, message, undo } = useEditPages();
  useEffect(() => {
    if (!error && (!message || undo)) return;
    const t = setTimeout(() => useEditPages.setState({ error: null, message: null }), error ? 8000 : 3500);
    return () => clearTimeout(t);
  }, [error, message, undo]);
  const text = busy === 'delete' ? 'מוחק…' : busy === 'rotate' ? 'מסובב…' : busy === 'undo' ? 'מבטל…' : (error ?? message);
  if (!text) return null;
  return (
    <div data-testid="edit-pages-status" role="status" className={'mt-1 flex items-center justify-center gap-2 text-[11px] ' + (error ? 'text-red-300' : 'text-emerald-300')}>
      <span>{text}</span>
      {undo && !busy && !error && (
        <button type="button" onClick={() => void undoEditPages()} data-testid="edit-pages-undo" className="rounded px-1.5 py-0.5 font-bold text-sky-300 underline hover:bg-slate-700">
          בטל
        </button>
      )}
    </div>
  );
}

/** Per-file header: name, page count, remove ✕ with an inline confirm. */
function FileHeader({
  doc,
  top,
  active,
  measured,
  confirming,
  onAskRemove,
  onCancel,
  onRemove,
  onSelect,
}: {
  doc: WorkspaceDoc;
  top: number;
  active: boolean;
  measured: number;
  confirming: boolean;
  onAskRemove(): void;
  onCancel(): void;
  onRemove(): void;
  onSelect(): void;
}) {
  return (
    <div
      className="absolute inset-x-1 flex items-end"
      style={{ top, height: HEADER_H }}
      data-testid="file-header"
      data-doc-id={doc.id}
    >
      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`הסרת ${doc.name}`}
          className="flex h-9 w-full items-center gap-1 rounded-md border border-red-800 bg-red-950/80 px-1.5 text-[11px] text-red-100"
        >
          <span className="min-w-0 flex-1 truncate" title={measured ? `${measured} מדידות יוסרו מהתצוגה (נשמרות לקובץ)` : undefined}>
            להסיר קובץ?
          </span>
          <button
            type="button"
            onClick={onRemove}
            data-testid="confirm-remove-file"
            className="rounded bg-red-700 px-1.5 py-0.5 font-semibold text-white hover:bg-red-600"
          >
            הסר
          </button>
          <button type="button" onClick={onCancel} className="rounded px-1.5 py-0.5 text-red-200 hover:bg-red-900">
            ביטול
          </button>
        </div>
      ) : (
        <div
          className={
            'w-full rounded-md border p-1.5 text-[11px] ' +
            (active ? 'border-sky-700/70 bg-sky-950/50 text-sky-100' : 'border-slate-700 bg-slate-900/60 text-slate-300')
          }
        >
          <div className="flex items-center gap-1">
          <IconFilePdf size={14} className="shrink-0 text-red-400" />
          <button
            type="button"
            onClick={onSelect}
            className="min-w-0 flex-1 truncate text-start font-semibold hover:text-white"
            title={`${doc.name} — ${doc.numPages} דפים`}
            dir="auto"
          >
            {doc.name}
          </button>
          <span className="shrink-0 tabular-nums text-slate-400">{doc.numPages}</span>
          <FileMenuButton docId={doc.id} className="px-1.5 py-0.5" />
          <button
            type="button"
            onClick={onAskRemove}
            aria-label={`הסר את ${doc.name}`}
            title="הסר קובץ"
            data-testid="remove-file"
            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-red-300"
          >
            <IconX size={12} />
          </button>
          </div>
          <ReplaceVersionButton docId={doc.id} name={doc.name} />
        </div>
      )}
    </div>
  );
}

export default function ThumbnailSidebar({ onHide, headerActions }: SidebarProps = {}) {
  const numPages = useViewer((s) => s.numPages);
  const pageSizes = useViewer((s) => s.pageSizes);
  const docs = useViewer((s) => s.docs);
  const currentPage = useViewer((s) => s.currentPage);
  const setPage = useViewer((s) => s.setPage);
  const cmp = useCompare(
    useShallow((s) => ({ status: s.status, oldId: s.oldId, newId: s.newId, regions: s.regions, notes: s.notes, filter: s.filter, pairOf: s.pairOf, diffed: s.diffed })),
  );
  const measurements = useViewer((s) => persistentMeasurements(s.measurements));
  const calibrations = useViewer((s) => s.calibrations);
  const queued = useFileQueue((s) => s.items);
  const [collapsed, setCollapsed] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** "docId:local" of the page being asked about. */
  const [confirmPage, setConfirmPage] = useState<string | null>(null);
  const keyOf = (page: number) => {
    const d = useViewer.getState().docs.find((x) => page > x.pageOffset && page <= x.pageOffset + x.numPages);
    return d ? { d, local: page - d.pageOffset } : null;
  };
  /** Pages picked with Ctrl / Shift+click: local pages of ONE file (deleting builds a new file per call). */
  const [picks, setPicks] = useState<{ docId: string; locals: number[] } | null>(null);
  const [confirmPicks, setConfirmPicks] = useState(false);
  /** The last page clicked here without Ctrl: the first Ctrl / Shift+click counts it in. */
  const anchor = useRef<number | null>(null);
  const clearPicks = useCallback(() => {
    anchor.current = null;
    setPicks(null);
    setConfirmPicks(false);
  }, []);
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const askDelete = useCallback((page: number | null) => {
    const k = page == null ? null : keyOf(page);
    const p = picksRef.current;
    if (k && p && p.docId === k.d.id && p.locals.length > 1 && p.locals.includes(k.local)) {
      setConfirmPicks(true); // the bin of a picked page: all the picked ones
      return;
    }
    setConfirmPage(k ? `${k.d.id}:${k.local}` : null);
  }, []);
  const confirmDelete = useCallback((page: number) => {
    setConfirmPage(null);
    const k = keyOf(page);
    if (k) void deletePages(k.d.id, [k.local]);
    clearPicks();
  }, [clearPicks]);
  const pickedDoc = picks ? docs.find((d) => d.id === picks.docId) : undefined;
  const pickCount = pickedDoc ? picks!.locals.length : 0;
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!pickCount) return;
    // Before the drawing's own shortcuts: with pages picked, Delete means the pages.
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input,textarea,select,[contenteditable=true],[role=dialog]')) return;
      if (e.code === 'Delete') setConfirmPicks(true);
      else if (e.key === 'Escape') clearPicks();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Working elsewhere (the drawing, a table) ends the picking, so Delete there never means pages.
    const onDown = (e: PointerEvent) => {
      if (!asideRef.current?.contains(e.target as Node)) clearPicks();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [pickCount, clearPicks]);
  const pick = useCallback(() => fileInput.current?.click(), []);

  // Defer thumbnail rendering so the main page gets the worker first (only
  // when a new workspace is opened — not when a file is added).
  const firstDocId = docs[0]?.id;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!firstDocId) return;
    let idle = 0;
    const timer = window.setTimeout(() => {
      if ('requestIdleCallback' in window) {
        idle = window.requestIdleCallback(() => setReady(true), { timeout: 1500 });
      } else {
        setReady(true);
      }
    }, 600);
    return () => {
      window.clearTimeout(timer);
      if (idle && 'cancelIdleCallback' in window) window.cancelIdleCallback(idle);
    };
  }, [firstDocId]);

  // Layout in display order (files in tab order, or as the pages were dragged): a file header
  // above each run of pages from one file, per-slot offsets, then the footer.
  const order = useDisplayOrder();
  const layout = useMemo(() => {
    const fallback: WorkspaceDoc = { id: 'doc', name: '', numPages, pageOffset: 0, pageSizes };
    const seq = docs.length ? order.filter((p) => p >= 1 && p <= numPages) : Array.from({ length: numPages }, (_, k) => k + 1);
    const inSeq = new Set(seq);
    for (let p = 1; p <= numPages; p++) if (!inSeq.has(p)) seq.push(p); // defensive: pages not covered by docs
    const n = seq.length;
    const sizes: { w: number; h: number }[] = [];
    const offsets = new Float64Array(n + 1);
    /** Per slot: owning doc + local page, and whether a file header sits right above it. */
    const owner: { doc: WorkspaceDoc; local: number; runStart: boolean }[] = [];
    const headers: { doc: WorkspaceDoc; top: number; key: string; first: number }[] = [];
    const slotOf = new Map<number, number>();
    let y = 0;
    let prev: WorkspaceDoc | null = null;
    seq.forEach((page, i) => {
      const doc = docs.find((d) => page > d.pageOffset && page <= d.pageOffset + d.numPages) ?? docs[docs.length - 1] ?? fallback;
      const runStart = docs.length > 0 && doc !== prev;
      if (runStart) {
        headers.push({ doc, top: y, key: `h:${doc.id}:${i}`, first: page });
        y += HEADER_H;
      }
      prev = doc;
      const s = thumbSize(pageSizes[page - 1]);
      sizes.push(s);
      owner.push({ doc, local: page - doc.pageOffset, runStart });
      slotOf.set(page, i);
      offsets[i] = y;
      y += ITEM_PAD + s.h + LABEL_H + 4;
    });
    offsets[n] = y;
    return { pages: seq, count: n, sizes, offsets, owner, headers, slotOf, footerTop: y + ITEM_PAD, total: y + ITEM_PAD };
  }, [numPages, pageSizes, docs, order]);
  const customOrder = usePageOrder((st) => st.keys.length > 0);

  // Drag a thumbnail onto another one to change the display order.
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<{ page: number; after: boolean } | null>(null);
  const onThumbDragOver = useCallback((page: number, after: boolean) => setDropAt((d) => (d && d.page === page && d.after === after ? d : { page, after })), []);
  const onThumbDrop = useCallback(
    (page: number, after: boolean) => {
      if (dragFrom != null && dragFrom !== page) movePageTo(dragFrom, page, after);
      setDragFrom(null);
      setDropAt(null);
    },
    [dragFrom],
  );
  const onThumbDragEnd = useCallback(() => {
    setDragFrom(null);
    setDropAt(null);
  }, []);

  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const x of measurements) m.set(x.page, (m.get(x.page) ?? 0) + 1);
    return m;
  }, [measurements]);

  // Scroll / viewport tracking.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(800);
  const raf = useRef(0);
  const onScroll = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      if (scrollRef.current) setScrollTop(scrollRef.current.scrollTop);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    setScrollTop(el.scrollTop);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed, numPages]);

  // Auto-scroll the current page into view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || numPages === 0) return;
    const i = layout.slotOf.get(currentPage) ?? currentPage - 1;
    // Include the file header when the page starts a run of its file.
    const top = layout.owner[i]?.runStart ? layout.offsets[i] - HEADER_H : layout.offsets[i];
    const bottom = layout.offsets[i + 1];
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - (el.clientHeight - (bottom - top)) / 2);
      setScrollTop(el.scrollTop);
    }
  }, [currentPage, layout, numPages, collapsed]);

  // Visible window (binary search on offsets).
  const range = useMemo(() => {
    if (layout.count === 0) return [0, -1] as const;
    const lo = Math.max(0, scrollTop - OVERSCAN_PX);
    const hi = scrollTop + viewportH + OVERSCAN_PX;
    const find = (y: number) => {
      let a = 0;
      let b = layout.count - 1;
      while (a < b) {
        const m = (a + b + 1) >> 1;
        if (layout.offsets[m] <= y) a = m;
        else b = m - 1;
      }
      return a;
    };
    return [find(lo), find(hi)] as const;
  }, [scrollTop, viewportH, layout]);

  const removeDoc = useFileQueue((s) => s.removeDoc);
  const input = (
    <input
      ref={fileInput}
      type="file"
      accept="application/pdf,.pdf"
      multiple
      className="hidden"
      data-testid="add-pages-input"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (!files.length) return;
        const st = useViewer.getState();
        const doc = st.docs.find((d) => st.currentPage > d.pageOffset && st.currentPage <= d.pageOffset + d.numPages);
        if (doc) void startAddPages(doc.id, st.currentPage - doc.pageOffset, files);
      }}
    />
  );

  if (numPages === 0) return null;

  if (collapsed) {
    return (
      <aside className="flex w-8 shrink-0 flex-col items-center border-e border-slate-700 bg-slate-800 py-2">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title="הצג תצוגה מקדימה של דפים"
          className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
        >
          <IconPanel />
        </button>
        <button
          type="button"
          onClick={pick}
          title="הוסף עמודים אחרי הדף המוצג"
          aria-label="הוסף עמודים"
          className="mt-2 rounded p-1 text-sky-300 hover:bg-slate-700 hover:text-white"
        >
          <PlusIcon />
        </button>
        {input}
        <div className="mt-3 text-[10px] text-slate-400 [writing-mode:vertical-rl]">
          דף {localPageNo(docs, currentPage)} / {docs.find((d) => currentPage > d.pageOffset && currentPage <= d.pageOffset + d.numPages)?.numPages ?? numPages}
        </div>
      </aside>
    );
  }

  const onThumbSelect = (page: number, e: React.MouseEvent) => {
    const k = keyOf(page);
    const range = e.shiftKey;
    if (!k || !(range || e.ctrlKey || e.metaKey)) {
      clearPicks();
      anchor.current = page;
      goToPageKeepingView(page, setPage, Infinity, useViewer.getState().currentPage);
      return;
    }
    const from = anchor.current != null ? keyOf(anchor.current) : null;
    let locals = picks && picks.docId === k.d.id ? picks.locals : from && from.d.id === k.d.id ? [from.local] : [];
    if (range && from && from.d.id === k.d.id) {
      // everything between the two, in the order shown
      const [a, b] = [layout.slotOf.get(anchor.current!)!, layout.slotOf.get(page)!].sort((x, y) => x - y);
      const between = layout.owner.slice(a, b + 1).filter((o) => o.doc.id === k.d.id).map((o) => o.local);
      locals = [...new Set([...locals, ...between])];
    } else {
      locals = locals.includes(k.local) && !(locals.length === 1 && !picks) ? locals.filter((l) => l !== k.local) : [...new Set([...locals, k.local])];
      anchor.current = page;
    }
    setConfirmPicks(false);
    setPicks(locals.length ? { docId: k.d.id, locals } : null);
  };
  const pickMarks = pickedDoc ? picks!.locals.reduce((n, l) => n + (counts.get(pickedDoc.pageOffset + l) ?? 0), 0) : 0;

  const cmpChanges = (docId: string, local: number): number | null => pageChanges(cmp, docId, local);
  const items = [];
  for (let i = range[0]; i <= range[1]; i++) {
    const page = layout.pages[i];
    const s = layout.sizes[i];
    const own = layout.owner[i];
    const cacheKey = `${own.doc.id}:${own.local}`;
    items.push(
      <Thumb
        key={cacheKey}
        page={page}
        localPage={own.local}
        cacheKey={cacheKey}
        top={layout.offsets[i]}
        w={s.w}
        h={s.h}
        pageWidth={pageSizes[page - 1]?.width || 612}
        ready={ready}
        active={page === currentPage}
        count={counts.get(page) ?? 0}
        changes={cmpChanges(own.doc.id, own.local)}
        calibrated={!!calibrations[page]}
        name={own.doc.pageNames?.[own.local] ?? ''}
        onSelect={onThumbSelect}
        picked={!!pickedDoc && own.doc.id === pickedDoc.id && picks!.locals.includes(own.local)}
        dragging={dragFrom === page}
        dropMark={dropAt && dropAt.page === page && dragFrom != null && dragFrom !== page ? (dropAt.after ? 'after' : 'before') : null}
        onDragStartPage={setDragFrom}
        onDragOverPage={onThumbDragOver}
        onDropPage={onThumbDrop}
        onDragEndPage={onThumbDragEnd}
        canDelete={own.doc.numPages > 1}
        confirming={confirmPage === cacheKey}
        onAskDelete={askDelete}
        onDelete={confirmDelete}
      />,
    );
  }
  // Headers are few (one per file): render all of them.
  for (const { doc, top, key, first } of layout.headers) {
    let measured = 0;
    for (let p = doc.pageOffset + 1; p <= doc.pageOffset + doc.numPages; p++) measured += counts.get(p) ?? 0;
    items.push(
      <FileHeader
        key={key}
        doc={doc}
        top={top}
        active={currentPage > doc.pageOffset && currentPage <= doc.pageOffset + doc.numPages}
        measured={measured}
        confirming={confirmId === doc.id}
        onAskRemove={() => setConfirmId(doc.id)}
        onCancel={() => setConfirmId(null)}
        onRemove={() => {
          setConfirmId(null);
          removeDoc(doc.id);
        }}
        onSelect={() => goToPageKeepingView(first, setPage, Infinity, useViewer.getState().currentPage)}
      />,
    );
  }
  const footerH = FOOTER_H + queued.length * PENDING_ROW_H;

  return (
    <aside ref={asideRef} className="flex w-[184px] shrink-0 flex-col border-e border-slate-700 bg-slate-800/80">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-slate-700 px-2 text-[11px] text-slate-400">
        <span>
          דפים ({numPages}){docs.length > 1 ? ` · ${docs.length} קבצים` : ''}
        </span>
        <div className="flex-1" />
        {customOrder && (
          <button
            type="button"
            onClick={resetPageOrder}
            data-testid="page-order-reset"
            title="החזר את הדפים לסדר המקורי של הקבצים"
            className="shrink-0 whitespace-nowrap rounded px-1 text-[10px] text-sky-300 hover:bg-slate-700 hover:text-white"
          >
            סדר מקורי
          </button>
        )}
        {headerActions}
        <button
          type="button"
          onClick={() => (onHide ? onHide() : setCollapsed(true))}
          title={onHide ? 'סגור (T)' : 'הסתר'}
          aria-label="סגור תצוגת דפים"
          className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
        >
          <IconPanel size={14} />
        </button>
      </div>
      <div className="shrink-0 border-b border-slate-700/70 p-1.5">
        <AddPagesButton onPick={pick} testId="add-pages-top" />
        <EditPagesStatus />
        {pickCount > 0 && (
          <div data-testid="picked-pages" className="mt-1 space-y-1 rounded-md bg-slate-900/70 p-1.5 text-center text-[11px] text-slate-100 ring-1 ring-slate-600">
            {pickCount >= pickedDoc!.numPages ? (
              <div className="text-amber-300">נבחרו כל עמודי הקובץ. כדי להסיר אותו, סגור את הקובץ ב-✕</div>
            ) : confirmPicks ? (
              <div>
                {pickCount === 1 ? 'למחוק את העמוד?' : `למחוק ${pickCount} עמודים?`}
                {pickMarks > 0 && <span className="block text-amber-300">{pickMarks === 1 ? 'גם סימון אחד יימחק' : `גם ${pickMarks} סימונים יימחקו`}</span>}
              </div>
            ) : (
              <div>{pickCount === 1 ? 'נבחר עמוד אחד' : `נבחרו ${pickCount} עמודים`}</div>
            )}
            <div className="flex justify-center gap-1">
              {pickCount < pickedDoc!.numPages && (
                <button
                  key={confirmPicks ? 'yes' : 'ask'}
                  type="button"
                  autoFocus={confirmPicks}
                  data-testid={confirmPicks ? 'picked-pages-yes' : 'picked-pages-delete'}
                  title="Delete"
                  onClick={() => {
                    if (!confirmPicks) return setConfirmPicks(true);
                    void deletePages(picks!.docId, picks!.locals);
                    clearPicks();
                  }}
                  className="rounded bg-red-600 px-2.5 py-1 font-bold text-white hover:bg-red-500"
                >
                  {confirmPicks ? 'כן, מחק' : 'מחק'}
                </button>
              )}
              <button type="button" onClick={clearPicks} title="Esc" data-testid="picked-pages-clear" className="rounded bg-slate-700 px-2 py-1 hover:bg-slate-600">
                ביטול
              </button>
            </div>
          </div>
        )}
      </div>
      {input}
      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="relative" style={{ height: layout.total + footerH }}>
          {items}
          <div className="absolute inset-x-1 flex flex-col gap-1 pt-1" style={{ top: layout.footerTop }}>
            {queued.map((q) => (
              <div
                key={q.key}
                data-testid="file-pending"
                data-status={q.status}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900/60 px-1.5 text-[11px] text-slate-400"
                style={{ height: PENDING_ROW_H - 4 }}
                title={q.error ?? q.name}
              >
                {q.status === 'error' ? (
                  <span className="shrink-0 font-bold text-red-400">!</span>
                ) : (
                  <span
                    className={
                      'h-3 w-3 shrink-0 rounded-full border-2 ' +
                      (q.status === 'loading' ? 'animate-spin border-slate-500 border-t-sky-400' : 'border-slate-600')
                    }
                  />
                )}
                <span className="min-w-0 flex-1 truncate" dir="auto">
                  {q.name}
                </span>
                <span className="shrink-0">{q.status === 'loading' ? 'טוען…' : q.status === 'error' ? 'נכשל' : 'ממתין'}</span>
              </div>
            ))}
            <AddPagesButton onPick={pick} testId="add-pages-bottom" compact />
          </div>
        </div>
      </div>
    </aside>
  );
}
