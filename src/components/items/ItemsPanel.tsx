import { filePageLabel, pageName } from '../../core/pageNames';
import type { WorkspaceDoc } from '../../core/types';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useViewer } from '../../state/store';
import { buildItemTable, formatM2, formatQtySubtotal, isItem, itemSizeText, type ItemRow, type ItemSubtotal } from '../../core/itemTable';
import { KIND_LABELS, kindOf, takeoffOnly } from '../../core/measurementEngine';
import { MeasurementCategorySelect } from '../CategorySelect';
import { setItemColor } from '../../state/itemColor';
import { colorOfName } from '../../core/itemColor';
import { startNewCountItem } from '../shell/CountFinishButton';
import { openExportDialog } from '../../export/exportUi';
import type { AreaMeasurement } from '../../core/types';
import { persistentMeasurements } from '../../core/tempMeasurements';
import { historyGroup } from '../../state/history';
import { useMarkerClip } from '../../state/markerClipboardStore';
import { revealOnPage } from '../viewer/commands';
import { useItemFocus } from '../../state/itemFocus';
import { useUnits, setUnit } from '../../state/units';
import { BulkEditBar } from './BulkEditBar';
import { ColGroup, ResizeGrip, useItemColumns } from './columns';
import { ITEM_COLS, tableWidth } from '../../core/itemColumns';
import { nextSort, viewItemGroups, type ItemSort, type ItemSortKey } from '../../core/itemView';
import { LEN_UNITS, UNIT_SUFFIX, cmTextTo, sizeUnit, textToCm, type LenUnit } from '../../core/units';

type TextField = 'itemName' | 'system' | 'widthText' | 'heightText' | 'qtyText' | 'extra';

function useWide(): boolean {
  const q = '(min-width: 768px)';
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(q);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

/** Free-text cell: shows the user's text, or the automatic value as a grey hint. */
function Cell({
  ids,
  field,
  value,
  custom,
  label,
  className = '',
  multiline = false,
  dir,
}: {
  /** The row's measurements (one per page / floor): read from the first, edits go to all. */
  ids: string[];
  field: TextField;
  value: string;
  custom: boolean;
  label: string;
  className?: string;
  multiline?: boolean;
  dir?: 'ltr' | 'rtl';
}) {
  const isDim = field === 'widthText' || field === 'heightText';
  const m = ids[0];
  // Item name: edited as a draft and saved on Enter / leaving the field — saving on every key
  // would merge this row into "CW-1" while "CW-12" is still being typed.
  const isName = field === 'itemName';
  // Width / height in mm or m: typed as a draft (converted to the stored centimetres on Enter / leaving).
  const su = sizeUnit(useUnits((u) => u.unit));
  const convert = isDim && su !== 'cm';
  const drafted = isName || convert;
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const stored = useViewer((s) => {
    const x = s.measurements.find((y) => y.id === m);
    if (!x) return '';
    // Width / height also read an older single "גודל" value ("120×200").
    if (isDim) return itemSizeText(x)[field === 'widthText' ? 'w' : 'h'];
    return (x[field] as string | undefined) ?? '';
  });
  const save = (text: string) => {
    const v = text.trim() || undefined;
    if ((v ?? '') === stored.trim()) return;
    const s = useViewer.getState();
    historyGroup(() => {
      for (const id of ids) s.updateMeasurement(id, { itemName: v });
      // Same name as another item → same colour.
      const c = v ? colorOfName(useViewer.getState().measurements, v, ids) : undefined;
      if (c) for (const id of ids) s.updateMeasurement(id, { color: c });
    });
  };
  const writeDim = (v: string | undefined) => {
    const s = useViewer.getState();
    historyGroup(() => {
      for (const id of ids) {
        // Width / height: store both (moving an older "גודל" value into the two fields).
        const x = useViewer.getState().measurements.find((y) => y.id === id);
        const cur = x ? itemSizeText(x) : { w: '', h: '' };
        s.updateMeasurement(id, {
          widthText: field === 'widthText' ? v : cur.w || undefined,
          heightText: field === 'heightText' ? v : cur.h || undefined,
          sizeText: undefined,
        });
      }
    });
  };
  const shown = convert ? cmTextTo(stored, su) : stored;
  const auto = convert && value ? cmTextTo(value, su) : value;
  const common = {
    value: drafted && draft !== null ? draft : shown,
    dir,
    placeholder: custom ? '' : auto || label,
    'aria-label': label,
    title: !custom && auto ? `אוטומטי: ${auto}` : label,
    'data-testid': `item-${field}`,
    onChange: (e: { target: { value: string } }) => {
      if (drafted) {
        setDraft(e.target.value);
        return;
      }
      const v = e.target.value || undefined;
      if (isDim) {
        writeDim(v);
        return;
      }
      const s = useViewer.getState();
      historyGroup(() => {
        for (const id of ids) s.updateMeasurement(id, { [field]: v });
      });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.stopPropagation();
      if (!drafted) return;
      if (e.key === 'Enter') e.currentTarget.blur();
      else if (e.key === 'Escape') {
        cancelled.current = true;
        e.currentTarget.blur();
      }
    },
    onFocus: drafted ? () => (cancelled.current = false) : undefined,
    onBlur: drafted
      ? () => {
          if (draft !== null && !cancelled.current) {
            if (isName) save(draft);
            else if (draft.trim() !== shown.trim()) writeDim(draft.trim() ? textToCm(draft.trim(), su) : undefined);
          }
          setDraft(null);
        }
      : undefined,
    className:
      'w-full min-w-0 rounded border border-transparent bg-slate-900/60 px-1.5 py-1 text-[13px] text-slate-100 placeholder:text-slate-500 hover:border-slate-600 focus:border-sky-500 focus:outline-none ' +
      className,
  };
  return multiline ? <textarea rows={1} {...common} style={{ resize: 'vertical' }} /> : <input type="text" {...common} />;
}

/** The item's colour: click to pick another (applies to every item with the same name). */
function ColorSwatch({ ids, color }: { ids: string[]; color: string }) {
  return (
    <label
      className="relative mt-1 inline-block h-5 w-5 shrink-0 cursor-pointer rounded-full border-2 border-white/80 shadow ring-1 ring-black/40 transition hover:scale-110 focus-within:ring-2 focus-within:ring-sky-400"
      style={{ background: color }}
      title="צבע הפריט על השרטוט — לחץ לשינוי"
      data-testid="item-color"
    >
      <input
        type="color"
        aria-label="צבע הפריט"
        value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#1f77b4'}
        onChange={(e) => setItemColor(ids, e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
}

/** Small caption above a field (phone cards: a typed value hides the placeholder). */
function Labeled({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="px-1 pb-0.5 text-[10px] font-medium text-slate-400">{text}</div>
      {children}
    </div>
  );
}

/** "12 יח׳ · 45.20 מ״ר" for summary lines (quantity units, then the m² total). */
function totals(t: ItemSubtotal): string {
  const m2 = formatM2(t.m2);
  return [formatQtySubtotal(t), m2 && `${m2} מ״ר`].filter(Boolean).join(' · ') || '—';
}

/** Shows the item on the drawing; a row on several pages goes to the next of them on each click. */
/**
 * Items table → drawing: go to the row's page (the next one on each click when it spans several),
 * select its marks there and bring them into view — keeping the zoom unless they don't fit.
 */
function goTo(r: ItemRow) {
  const s = useViewer.getState();
  const i = r.pages.indexOf(s.currentPage);
  const page = i >= 0 && r.pages.length > 1 ? r.pages[(i + 1) % r.pages.length] : i >= 0 ? s.currentPage : r.page;
  const onPage = s.measurements.filter((m) => r.ids.includes(m.id) && m.page === page);
  const id = onPage[0]?.id ?? r.id;
  const clip = useMarkerClip.getState();
  clip.clearSelection();
  if (onPage.length > 1) clip.addToSelection({}, onPage.map((m) => m.id));
  const pts = onPage.flatMap((m) => m.points);
  if (pts.length) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    revealOnPage(page, { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, s.currentPage, s.setPage);
  } else if (s.currentPage !== page) s.setPage(page);
  useViewer.getState().select(id);
}

/** "1, 3–5" */
function pagesText(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i + 1 ? `${pages[i]}–${pages[j]}` : j === i + 1 ? `${pages[i]}, ${pages[j]}` : String(pages[i]));
    i = j;
  }
  return out.join(', ');
}

/** Where the item is: page names ("קומת קרקע, קומה א") when the pages are named, else "עמ׳ 1, 3–5". */
function placesText(docs: WorkspaceDoc[], pages: number[]): string {
  if (pages.some((p) => pageName(docs, p))) return pages.map((p) => filePageLabel(docs, p)).join(', ');
  return docs
    .map((d) => ({ d, own: pages.filter((p) => p > d.pageOffset && p <= d.pageOffset + d.numPages).map((p) => p - d.pageOffset) }))
    .filter((x) => x.own.length)
    .map((x) => `${docs.length > 1 ? `${x.d.name} · ` : ''}עמ׳ ${pagesText(x.own)}`)
    .join('; ');
}

const fmtQty = (q: number | null) => (q === null ? 'לא מכויל' : String(Math.round(q * 100) / 100));

/** Quantity cell: editable for one page; a total over several pages is read-only, with the per-floor split under it. */
function QtyCell({ r, className = '' }: { r: ItemRow; className?: string }) {
  const docs = useViewer((s) => s.docs);
  if (r.ids.length === 1) return <Cell ids={r.ids} field="qtyText" value={r.qtyText} custom={r.custom.qty} label="כמות" className={className} />;
  return (
    <div title={`סה״כ מ-${r.byPage.length} עמודים / קומות (${placesText(docs, r.pages)})`} className={'px-1.5 py-1 ' + className}>
      <div data-testid="item-qty-total" className="text-[13px] font-semibold tabular-nums text-slate-100">
        {r.qtyText}
      </div>
      {r.byPage.length > 1 && (
        <div data-testid="item-qty-by-page" className="mt-0.5 text-[10px] leading-4 text-slate-400">
          {r.byPage.map((b) => (
            <div key={b.page} className="break-words" dir="rtl">
              {filePageLabel(docs, b.page)}: <span className="tabular-nums text-slate-300">{fmtQty(b.qty)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RowActions({ r }: { r: ItemRow }) {
  const docs = useViewer((s) => s.docs);
  const places = placesText(docs, r.pages);
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={() => goTo(r)}
        title={r.pages.length > 1 ? `הצג בשרטוט — לחיצה עוברת לעמוד הבא (${places})` : `הצג בשרטוט (${places})`}
        data-testid="item-pages"
        className="max-w-[9rem] truncate rounded px-1.5 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
      >
        {places}
      </button>
      <button
        type="button"
        onClick={() => {
          if (r.ids.length > 1 && !window.confirm(`למחוק את ${r.name} מכל ${r.pages.length} העמודים (${places})?`)) return;
          historyGroup(() => r.ids.forEach((id) => useViewer.getState().removeMeasurement(id)));
        }}
        title={r.ids.length > 1 ? 'מחק את הפריט וסימוניו בכל העמודים (Ctrl+Z לביטול)' : 'מחק את הפריט והסימון שלו בשרטוט (Ctrl+Z לביטול)'}
        aria-label="מחק פריט"
        data-testid="item-delete"
        className="rounded px-1.5 py-1 text-slate-400 hover:bg-slate-700 hover:text-red-300"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        </svg>
      </button>
    </div>
  );
}

/**
 * Double-click on the drawing → scroll to that mark's row and flash it. Returns the flashed row id.
 */
function useFlashRow(rows: ItemRow[]): string | null {
  const at = useItemFocus((f) => f.at);
  const [flash, setFlash] = useState<string | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    const { id } = useItemFocus.getState();
    if (!id || Date.now() - at > 5000) return;
    useItemFocus.setState({ id: null });
    const rowId = rowsRef.current.find((r) => r.ids.includes(id))?.id;
    if (!rowId) return;
    setFlash(rowId);
    // the drawer may still be sliding in: wait a frame, then scroll the row into view
    requestAnimationFrame(() =>
      document.querySelector(`[data-row-id="${CSS.escape(rowId)}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }),
    );
  }, [at]);
  // the flash fades after a moment (its own effect, so re-running the one above can't cancel it)
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2200);
    return () => clearTimeout(t);
  }, [flash, at]);
  return flash;
}

/**
 * Click on a row's empty space (not a field / button) → show its marks on the drawing.
 * Ctrl/⌘+click picks the row for bulk edit instead.
 */
function rowClick(r: ItemRow, onPick: (id: string) => void) {
  return (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,select,button,label,a')) return;
    if (e.ctrlKey || e.metaKey) {
      onPick(r.id);
      return;
    }
    goTo(r);
  };
}

export default function ItemsPanel({ headerActions }: { onHide?: () => void; headerActions?: ReactNode }) {
  const measurements = useViewer((s) => persistentMeasurements(s.measurements));
  const calibrations = useViewer((s) => s.calibrations);
  const categories = useViewer((s) => s.categories);
  const wide = useWide();
  const table = useMemo(() => buildItemTable(measurements, calibrations, categories), [measurements, calibrations, categories]);
  const docs = useViewer((s) => s.docs);
  const candidates = useMemo(
    () => takeoffOnly(measurements).filter((m: AreaMeasurement) => (kindOf(m) === 'area' || kindOf(m) === 'length') && !isItem(m)),
    [measurements],
  );
  const rowsCount = table.groups.reduce((a, g) => a + g.rows.length, 0);
  const flashId = useFlashRow(table.groups.flatMap((g) => g.rows));
  const selectedId = useViewer((s) => s.selectedId);
  const unit = useUnits((u) => u.unit);
  const su = sizeUnit(unit);
  const columns = useItemColumns();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ItemSort | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const view = useMemo(() => viewItemGroups(table.groups, { query, sort, collapsed }), [table.groups, query, sort, collapsed]);
  const shownCount = view.reduce((a, g) => a + g.matches, 0);
  const toggleGroup = (key: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (!n.delete(key)) n.add(key);
      return n;
    });
  // a row picked on the drawing (double-click) is never hidden by the search or a collapsed category
  useEffect(() => {
    if (!flashId) return;
    const g = table.groups.find((x) => x.rows.some((r) => r.id === flashId));
    const visible = view.some((x) => x.shown.some((r) => r.id === flashId));
    if (!g || visible) return;
    setQuery('');
    setCollapsed((c) => {
      const n = new Set(c);
      n.delete(g.key);
      return n;
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.querySelector(`[data-row-id="${CSS.escape(flashId)}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashId]);
  // bulk edit: rows picked with Ctrl+click, else the items of the marks selected on the drawing
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const pick = (id: string) =>
    setPicked((c) => {
      const n = new Set(c);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const allRows = useMemo(() => table.groups.flatMap((g) => g.rows), [table.groups]);
  const clipSel = useMarkerClip((c) => c.sel);
  const clipWhole = useMarkerClip((c) => c.whole);
  const drawingRows = useMemo(() => {
    const ids = new Set([...clipWhole, ...Object.keys(clipSel)]);
    return ids.size ? allRows.filter((r) => r.ids.some((i) => ids.has(i))) : [];
  }, [allRows, clipSel, clipWhole]);
  const pickedRows = allRows.filter((r) => picked.has(r.id));
  const bulkRows = pickedRows.length ? pickedRows : drawingRows.length >= 2 ? drawingRows : [];
  const bulkIds = new Set(bulkRows.map((r) => r.id));
  const SORT_KEYS: (ItemSortKey | null)[] = ['name', null, 'system', 'width', 'height', 'm2', 'qty', 'extra', null];
  const sortMark = (k: ItemSortKey | null) => (k && sort?.key === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');

  return (
    <section
      dir="rtl"
      data-testid="items-panel"
      className="flex min-h-0 w-[min(34rem,calc(100vw-3rem))] flex-col bg-slate-800/80 text-slate-200"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-700 px-2 py-1.5 text-[11px]">
        <span className="text-sm font-semibold text-slate-100">טבלת פריטים</span>
        <span className="text-slate-400" data-testid="items-count">({query ? `${shownCount} מתוך ${rowsCount}` : rowsCount})</span>
        <button
          type="button"
          onClick={startNewCountItem}
          data-testid="items-new-count"
          className="whitespace-nowrap rounded border border-emerald-700/70 bg-emerald-900/30 px-1.5 py-0.5 font-semibold text-emerald-300 hover:bg-emerald-800/50 hover:text-white"
        >
          + פריט חדש
        </button>
        {candidates.length > 0 && (
          <select
            value=""
            data-testid="items-add-area"
            aria-label="הוסף שטח או אורך מדוד כפריט"
            onChange={(e) => e.target.value && useViewer.getState().updateMeasurement(e.target.value, { asItem: true })}
            className="max-w-[12rem] rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-[11px] text-slate-200"
          >
            <option value="">+ שטח / אורך כפריט…</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} · {KIND_LABELS[kindOf(m)]} · {filePageLabel(docs, m.page)}
              </option>
            ))}
          </select>
        )}
        <div className="flex-1" />
        {rowsCount > 0 && (
          <span className="relative">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setQuery(''))}
              placeholder="חיפוש פריט…"
              aria-label="חיפוש בטבלת הפריטים (שם, מערכת, תיאור, קטגוריה)"
              data-testid="items-search"
              className="w-[9.5rem] rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </span>
        )}
        <select
          value={unit}
          onChange={(e) => setUnit(e.target.value as LenUnit)}
          aria-label="יחידות מידה"
          title="יחידות להצגת מידות (גם בשרטוט)"
          data-testid="items-units"
          className="rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-[11px] text-slate-200"
        >
          {LEN_UNITS.map((u) => (
            <option key={u} value={u}>
              {u === 'auto' ? 'יחידות: ברירת מחדל' : `יחידות: ${UNIT_SUFFIX[u]}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => openExportDialog('pdf')}
          className="whitespace-nowrap rounded bg-sky-700 px-2 py-0.5 font-semibold text-slate-950 hover:bg-sky-600"
        >
          ייצוא
        </button>
        {headerActions}
      </div>

      {bulkRows.length > 0 && (
        <BulkEditBar
          rows={bulkRows}
          fromDrawing={!pickedRows.length}
          onClear={() => {
            setPicked(new Set());
            if (!pickedRows.length) useMarkerClip.getState().clearSelection();
          }}
        />
      )}
      <div className="items-scroll min-h-0 flex-1 overflow-auto overscroll-contain scroll-smooth" data-testid="items-scroll">
        {rowsCount === 0 ? (
          <div className="space-y-2 p-4 text-sm leading-relaxed text-slate-400">
            <p>אין עדיין פריטים.</p>
            <p>• פריטים נספרים (חלונות, דלתות…) נוצרים בכלי הספירה — "+ פריט חדש".</p>
            <p>• שטח או אורך שמודדים (למשל קיר מסך) נכנס לטבלה אוטומטית.</p>
          </div>
        ) : wide ? (
          <table ref={columns.table} className="table-fixed border-collapse text-[13px]" style={{ width: `max(100%, ${tableWidth(columns.widths)}px)` }}>
            <ColGroup widths={columns.widths} />
            <thead className="sticky top-0 z-10 bg-slate-900 text-[11px] text-slate-400">
              <tr>
                {['שם פריט', 'קטגוריה', 'מערכת', `רוחב (${UNIT_SUFFIX[su]})`, `גובה (${UNIT_SUFFIX[su]})`, 'מ״ר', 'כמות', 'תיאור', ''].map((h, i) => (
                  <th
                    key={i}
                    aria-sort={SORT_KEYS[i] && sort?.key === SORT_KEYS[i] ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                    className={`border-b border-slate-700 px-1.5 py-1 text-start font-semibold ${i === 0 ? 'sticky right-0 z-20 bg-slate-900 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.6)]' : 'relative'}`}
                  >
                    {SORT_KEYS[i] ? (
                      <button
                        type="button"
                        data-testid={`items-sort-${SORT_KEYS[i]}`}
                        title="מיון לפי העמודה (בתוך כל קטגוריה) · לחיצה נוספת הופכת / מבטלת"
                        onClick={() => setSort((cur) => nextSort(cur, SORT_KEYS[i]!))}
                        className={`rounded px-0.5 text-start hover:text-slate-100 ${sort?.key === SORT_KEYS[i] ? 'text-sky-300' : ''}`}
                      >
                        {h}
                        {sortMark(SORT_KEYS[i])}
                      </button>
                    ) : (
                      h
                    )}
                    {ITEM_COLS[i] && <ResizeGrip col={ITEM_COLS[i].id} label={h} columns={columns} />}
                  </th>
                ))}
              </tr>
            </thead>
            {view.map((g) => (
              <tbody key={g.key} data-testid="items-group">
                {g.shown.map((r) => (
                  <tr key={r.id} data-row-id={r.id} onClick={rowClick(r, pick)} title="לחיצה על השורה מציגה את הפריט בשרטוט · Ctrl+לחיצה בוחרת כמה פריטים לעריכה משותפת" className={`cursor-pointer border-b border-slate-700/60 align-top transition-colors duration-500 hover:bg-slate-700/30 ${flashId === r.id ? 'item-flash' : selectedId && r.ids.includes(selectedId) ? 'item-current' : ''} ${bulkIds.has(r.id) ? 'item-picked' : ''}`} data-testid="items-row">
                    <td className="sticky right-0 z-[5] bg-slate-800 p-1 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.6)]"><div className="flex items-start gap-1"><ColorSwatch ids={r.ids} color={r.color} /><Cell ids={r.ids} field="itemName" value={r.name} custom={r.custom.name} label="שם פריט" /></div></td>
                    <td className="p-1"><MeasurementCategorySelect id={r.id} ids={r.ids} value={r.categoryKey} fill /></td>
                    <td className="p-1"><Cell ids={r.ids} field="system" value={r.system} custom={!!r.system} label="מערכת" /></td>
                    <td className="p-1"><Cell ids={r.ids} field="widthText" value={r.width} custom={r.custom.width} label="רוחב" className="text-center" dir="ltr" /></td>
                    <td className="p-1"><Cell ids={r.ids} field="heightText" value={r.height} custom={r.custom.height} label="גובה" className="text-center" dir="ltr" /></td>
                    <td className="p-1 pt-2 text-center font-mono tabular-nums text-slate-300" data-testid="item-m2">{formatM2(r.m2) || '—'}</td>
                    <td className="p-1"><QtyCell r={r} className="text-center" /></td>
                    <td className="p-1"><Cell ids={r.ids} field="extra" value={r.extra} custom={r.custom.extra} label="תיאור" multiline /></td>
                    <td className="p-1"><RowActions r={r} /></td>
                  </tr>
                ))}
                <tr
                  className="cursor-pointer bg-slate-900/80 font-semibold text-sky-200 hover:bg-slate-900"
                  data-testid="items-subtotal"
                  onClick={() => toggleGroup(g.key)}
                  title={g.collapsed ? 'הצג את פריטי הקטגוריה' : 'קפל את הקטגוריה'}
                  aria-expanded={!g.collapsed}
                >
                  <td className="sticky right-0 z-[5] bg-slate-900 px-2 py-1.5" colSpan={5}>
                    <span className={`me-1 inline-block text-[10px] text-slate-400 transition-transform ${g.collapsed ? 'rotate-90' : ''}`} aria-hidden>▾</span>
                    <span className="me-1.5 inline-block h-2.5 w-2.5 rounded-full border border-slate-500 align-middle" style={{ background: g.color ?? 'transparent' }} />
                    סה״כ {g.name}
                    {g.collapsed && <span className="ms-1.5 font-normal text-slate-400">({g.matches} פריטים מקופלים)</span>}
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono tabular-nums" data-testid="subtotal-m2">{formatM2(g.subtotal.m2) || '—'}</td>
                  <td className="px-2 py-1.5 text-center font-mono tabular-nums">{formatQtySubtotal(g.subtotal) || '—'}</td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            ))}
          </table>
        ) : (
          <div className="space-y-3 p-2">
            {view.map((g) => (
              <div key={g.key} data-testid="items-group">
                {g.shown.map((r) => (
                  <div key={r.id} data-row-id={r.id} onClick={rowClick(r, pick)} className={`mb-2 cursor-pointer space-y-1 rounded-lg border border-slate-700 bg-slate-900/40 p-2 transition-colors duration-500 ${flashId === r.id ? 'item-flash' : selectedId && r.ids.includes(selectedId) ? 'item-current' : ''} ${bulkIds.has(r.id) ? 'item-picked' : ''}`} data-testid="items-row">
                    <div className="flex items-center gap-1">
                      <ColorSwatch ids={r.ids} color={r.color} />
                      <Cell ids={r.ids} field="itemName" value={r.name} custom={r.custom.name} label="שם פריט" className="font-semibold" />
                      <RowActions r={r} />
                    </div>
                    <div className="grid grid-cols-2 gap-x-1 gap-y-1.5">
                      <Labeled text="קטגוריה"><MeasurementCategorySelect id={r.id} ids={r.ids} value={r.categoryKey} /></Labeled>
                      <Labeled text="מערכת"><Cell ids={r.ids} field="system" value={r.system} custom={!!r.system} label="מערכת" /></Labeled>
                      <Labeled text={`רוחב (${UNIT_SUFFIX[su]})`}><Cell ids={r.ids} field="widthText" value={r.width} custom={r.custom.width} label={`רוחב (${UNIT_SUFFIX[su]})`} dir="ltr" /></Labeled>
                      <Labeled text={`גובה (${UNIT_SUFFIX[su]})`}><Cell ids={r.ids} field="heightText" value={r.height} custom={r.custom.height} label={`גובה (${UNIT_SUFFIX[su]})`} dir="ltr" /></Labeled>
                      <Labeled text="כמות"><QtyCell r={r} /></Labeled>
                    </div>
                    {r.m2 ? (
                      <div className="px-1 text-[12px] text-slate-400" data-testid="item-m2">
                        שטח: <span className="font-mono tabular-nums text-slate-200">{formatM2(r.m2)} מ״ר</span>
                      </div>
                    ) : null}
                    <Cell ids={r.ids} field="extra" value={r.extra} custom={r.custom.extra} label="תיאור" multiline />
                  </div>
                ))}
                <div
                  className="flex cursor-pointer items-center justify-between rounded-lg bg-slate-900/80 px-2 py-1.5 text-xs font-semibold text-sky-200"
                  data-testid="items-subtotal"
                  onClick={() => toggleGroup(g.key)}
                  aria-expanded={!g.collapsed}
                >
                  <span>
                    <span className={`me-1 inline-block text-[10px] text-slate-400 transition-transform ${g.collapsed ? 'rotate-90' : ''}`} aria-hidden>▾</span>
                    <span className="me-1.5 inline-block h-2.5 w-2.5 rounded-full border border-slate-500 align-middle" style={{ background: g.color ?? 'transparent' }} />
                    סה״כ {g.name}
                    {g.collapsed && <span className="ms-1.5 font-normal text-slate-400">({g.matches})</span>}
                  </span>
                  <span className="font-mono tabular-nums" data-testid="subtotal-m2">{totals(g.subtotal)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {rowsCount > 0 && view.length === 0 && (
          <div className="p-4 text-sm text-slate-400" data-testid="items-no-match">
            אין פריטים שמתאימים ל"{query}".{' '}
            <button type="button" className="text-sky-300 underline" onClick={() => setQuery('')}>
              נקה חיפוש
            </button>
          </div>
        )}
        {rowsCount > 0 && (
          <div className="sticky bottom-0 flex items-center justify-between border-t border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-bold text-white" data-testid="items-total">
            <span>סה״כ כללי</span>
            <span className="font-mono tabular-nums">{totals(table.total)}</span>
          </div>
        )}
        {table.uncalibrated > 0 && (
          <div className="p-2 text-[11px] text-amber-400">{table.uncalibrated} פריטים בדפים לא מכוילים — הכמות שלהם לא נספרת בסיכום.</div>
        )}
      </div>
    </section>
  );
}
