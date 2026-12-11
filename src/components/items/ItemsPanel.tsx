import { pageLabel, pageName } from '../../core/pageNames';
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
  const common = {
    value: isName && draft !== null ? draft : stored,
    dir,
    placeholder: custom ? '' : value || label,
    'aria-label': label,
    title: !custom && value ? `אוטומטי: ${value}` : label,
    'data-testid': `item-${field}`,
    onChange: (e: { target: { value: string } }) => {
      if (isName) {
        setDraft(e.target.value);
        return;
      }
      const v = e.target.value || undefined;
      const s = useViewer.getState();
      historyGroup(() => {
        for (const id of ids) {
          if (!isDim) {
            s.updateMeasurement(id, { [field]: v });
            continue;
          }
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
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.stopPropagation();
      if (!isName) return;
      if (e.key === 'Enter') e.currentTarget.blur();
      else if (e.key === 'Escape') {
        cancelled.current = true;
        e.currentTarget.blur();
      }
    },
    onFocus: isName ? () => (cancelled.current = false) : undefined,
    onBlur: isName
      ? () => {
          if (draft !== null && !cancelled.current) save(draft);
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
function goTo(r: ItemRow) {
  const s = useViewer.getState();
  const i = r.pages.indexOf(s.currentPage);
  const page = i >= 0 ? r.pages[(i + 1) % r.pages.length] : r.page;
  const id = r.ids.find((x) => s.measurements.find((m) => m.id === x)?.page === page) ?? r.id;
  if (s.currentPage !== page) s.setPage(page);
  s.select(id);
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
  if (!pages.some((p) => pageName(docs, p))) return `עמ׳ ${pagesText(pages)}`;
  return pages.map((p) => pageLabel(docs, p)).join(', ');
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
            <div key={b.page} className="truncate" dir="rtl">
              {pageLabel(docs, b.page)}: <span className="tabular-nums text-slate-300">{fmtQty(b.qty)}</span>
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

export default function ItemsPanel({ headerActions }: { onHide?: () => void; headerActions?: ReactNode }) {
  const measurements = useViewer((s) => persistentMeasurements(s.measurements));
  const calibrations = useViewer((s) => s.calibrations);
  const categories = useViewer((s) => s.categories);
  const wide = useWide();
  const table = useMemo(() => buildItemTable(measurements, calibrations, categories), [measurements, calibrations, categories]);
  const candidates = useMemo(
    () => takeoffOnly(measurements).filter((m: AreaMeasurement) => (kindOf(m) === 'area' || kindOf(m) === 'length') && !isItem(m)),
    [measurements],
  );
  const rowsCount = table.groups.reduce((a, g) => a + g.rows.length, 0);

  return (
    <section
      dir="rtl"
      data-testid="items-panel"
      className="flex min-h-0 w-[min(34rem,calc(100vw-3rem))] flex-col bg-slate-800/80 text-slate-200"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-700 px-2 py-1.5 text-[11px]">
        <span className="text-sm font-semibold text-slate-100">טבלת פריטים</span>
        <span className="text-slate-400">({rowsCount})</span>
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
                {m.label} · {KIND_LABELS[kindOf(m)]} · עמ׳ {m.page}
              </option>
            ))}
          </select>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => openExportDialog('pdf')}
          className="whitespace-nowrap rounded bg-sky-700 px-2 py-0.5 font-semibold text-slate-950 hover:bg-sky-600"
        >
          ייצוא
        </button>
        {headerActions}
      </div>

      <div className="items-scroll min-h-0 flex-1 overflow-auto overscroll-contain scroll-smooth" data-testid="items-scroll">
        {rowsCount === 0 ? (
          <div className="space-y-2 p-4 text-sm leading-relaxed text-slate-400">
            <p>אין עדיין פריטים.</p>
            <p>• פריטים נספרים (חלונות, דלתות…) נוצרים בכלי הספירה — "+ פריט חדש".</p>
            <p>• שטח או אורך שמודדים (למשל קיר מסך) נכנס לטבלה אוטומטית.</p>
          </div>
        ) : wide ? (
          <table className="w-full min-w-[54rem] border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-slate-900 text-[11px] text-slate-400">
              <tr>
                {['שם פריט', 'קטגוריה', 'מערכת', 'רוחב (ס״מ)', 'גובה (ס״מ)', 'מ״ר', 'כמות', 'מידע נוסף', ''].map((h, i) => (
                  <th key={i} className={`border-b border-slate-700 px-1.5 py-1 text-start font-semibold ${i === 0 ? 'sticky right-0 z-20 bg-slate-900 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.6)]' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            {table.groups.map((g) => (
              <tbody key={g.key} data-testid="items-group">
                {g.rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-700/60 align-top" data-testid="items-row">
                    <td className="sticky right-0 z-[5] w-[15%] bg-slate-800 p-1 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.6)]"><div className="flex items-start gap-1"><ColorSwatch ids={r.ids} color={r.color} /><Cell ids={r.ids} field="itemName" value={r.name} custom={r.custom.name} label="שם פריט" /></div></td>
                    <td className="w-[12%] p-1"><MeasurementCategorySelect id={r.id} ids={r.ids} value={r.categoryKey} /></td>
                    <td className="w-[12%] p-1"><Cell ids={r.ids} field="system" value={r.system} custom={!!r.system} label="מערכת" /></td>
                    <td className="w-[8%] p-1"><Cell ids={r.ids} field="widthText" value={r.width} custom={r.custom.width} label="רוחב" className="text-center" dir="ltr" /></td>
                    <td className="w-[8%] p-1"><Cell ids={r.ids} field="heightText" value={r.height} custom={r.custom.height} label="גובה" className="text-center" dir="ltr" /></td>
                    <td className="w-[8%] p-1 pt-2 text-center font-mono tabular-nums text-slate-300" data-testid="item-m2">{formatM2(r.m2) || '—'}</td>
                    <td className="w-[10%] p-1"><QtyCell r={r} className="text-center" /></td>
                    <td className="p-1"><Cell ids={r.ids} field="extra" value={r.extra} custom={r.custom.extra} label="מידע נוסף" multiline /></td>
                    <td className="w-px p-1"><RowActions r={r} /></td>
                  </tr>
                ))}
                <tr className="bg-slate-900/80 font-semibold text-sky-200" data-testid="items-subtotal">
                  <td className="sticky right-0 z-[5] bg-slate-900 px-2 py-1.5" colSpan={5}>
                    <span className="me-1.5 inline-block h-2.5 w-2.5 rounded-full border border-slate-500 align-middle" style={{ background: g.color ?? 'transparent' }} />
                    סה״כ {g.name}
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
            {table.groups.map((g) => (
              <div key={g.key} data-testid="items-group">
                {g.rows.map((r) => (
                  <div key={r.id} className="mb-2 space-y-1 rounded-lg border border-slate-700 bg-slate-900/40 p-2" data-testid="items-row">
                    <div className="flex items-center gap-1">
                      <ColorSwatch ids={r.ids} color={r.color} />
                      <Cell ids={r.ids} field="itemName" value={r.name} custom={r.custom.name} label="שם פריט" className="font-semibold" />
                      <RowActions r={r} />
                    </div>
                    <div className="grid grid-cols-2 gap-x-1 gap-y-1.5">
                      <Labeled text="קטגוריה"><MeasurementCategorySelect id={r.id} ids={r.ids} value={r.categoryKey} /></Labeled>
                      <Labeled text="מערכת"><Cell ids={r.ids} field="system" value={r.system} custom={!!r.system} label="מערכת" /></Labeled>
                      <Labeled text="רוחב (ס״מ)"><Cell ids={r.ids} field="widthText" value={r.width} custom={r.custom.width} label="רוחב (ס״מ)" dir="ltr" /></Labeled>
                      <Labeled text="גובה (ס״מ)"><Cell ids={r.ids} field="heightText" value={r.height} custom={r.custom.height} label="גובה (ס״מ)" dir="ltr" /></Labeled>
                      <Labeled text="כמות"><QtyCell r={r} /></Labeled>
                    </div>
                    {r.m2 ? (
                      <div className="px-1 text-[12px] text-slate-400" data-testid="item-m2">
                        שטח: <span className="font-mono tabular-nums text-slate-200">{formatM2(r.m2)} מ״ר</span>
                      </div>
                    ) : null}
                    <Cell ids={r.ids} field="extra" value={r.extra} custom={r.custom.extra} label="מידע נוסף" multiline />
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg bg-slate-900/80 px-2 py-1.5 text-xs font-semibold text-sky-200" data-testid="items-subtotal">
                  <span>
                    <span className="me-1.5 inline-block h-2.5 w-2.5 rounded-full border border-slate-500 align-middle" style={{ background: g.color ?? 'transparent' }} />
                    סה״כ {g.name}
                  </span>
                  <span className="font-mono tabular-nums" data-testid="subtotal-m2">{totals(g.subtotal)}</span>
                </div>
              </div>
            ))}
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
