/** Items table columns: widths the user drags at the header edges, kept per viewer (localStorage). */
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { ITEM_COLS, clampWidth, parseWidths, tableWidth, type ItemCol, type Widths } from '../../core/itemColumns';

const KEY = 'items-columns-v1';

function load(): Widths {
  try {
    return parseWidths(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

export interface Columns {
  widths: Widths;
  table: RefObject<HTMLTableElement | null>;
  /** Shows a width at once (no React render of the rows). */
  preview(col: ItemCol, px: number): void;
  /** Keeps a width; null = back to the default. */
  commit(col: ItemCol, px: number | null): void;
}

export function useItemColumns(): Columns {
  const [widths, setWidths] = useState<Widths>(load);
  const table = useRef<HTMLTableElement>(null);
  const preview = useCallback(
    (col: ItemCol, px: number) => {
      const t = table.current;
      const el = t?.querySelector<HTMLElement>(`col[data-col="${col}"]`);
      if (!t || !el) return;
      const w = clampWidth(col, px);
      el.style.width = `${w}px`;
      t.style.width = `max(100%, ${tableWidth({ ...widths, [col]: w })}px)`;
    },
    [widths],
  );
  const commit = useCallback((col: ItemCol, px: number | null) => {
    setWidths((cur) => {
      const next = { ...cur };
      if (px === null) delete next[col];
      else next[col] = clampWidth(col, px);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: kept until the app closes */
      }
      return next;
    });
  }, []);
  return { widths, table, preview, commit };
}

export function ColGroup({ widths }: { widths: Widths }) {
  return (
    <colgroup>
      {ITEM_COLS.map((c) => (
        <col key={c.id} data-col={c.id} style={{ width: widths[c.id] ?? c.width }} />
      ))}
      {/* the row's buttons: takes what is left */}
      <col />
    </colgroup>
  );
}

/** The grip at a header cell's far (left) edge. */
export function ResizeGrip({ col, label, columns }: { col: ItemCol; label: string; columns: Columns }) {
  const width = columns.widths[col] ?? ITEM_COLS.find((c) => c.id === col)!.width;
  const drag = useRef<{ x: number; w: number; now: number } | null>(null);
  const end = (keep: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.now === d.w) return;
    if (keep) columns.commit(col, d.now);
    else columns.preview(col, d.w);
  };
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`רוחב העמודה ${label}`}
      aria-valuenow={width}
      tabIndex={0}
      data-testid={`items-resize-${col}`}
      title="גרירה משנה את רוחב העמודה · לחיצה כפולה מחזירה לרוחב הרגיל"
      className="group absolute inset-y-0 -left-1 z-10 flex w-2.5 cursor-col-resize touch-none justify-center focus:outline-none"
      onPointerDown={(e: ReactPointerEvent<HTMLSpanElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: width, now: width };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.now = clampWidth(col, d.w + d.x - e.clientX); // right to left: dragging left widens
        columns.preview(col, d.now);
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onDoubleClick={() => columns.commit(col, null)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? 10 : e.key === 'ArrowRight' ? -10 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        columns.commit(col, width + step);
      }}
    >
      <span className="h-full w-px bg-slate-600 group-hover:w-0.5 group-hover:bg-sky-400 group-focus-visible:w-0.5 group-focus-visible:bg-sky-400 group-active:w-0.5 group-active:bg-sky-400" />
    </span>
  );
}
