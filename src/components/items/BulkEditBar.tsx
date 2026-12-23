/**
 * Bulk edit of several items: category, system and description at once (one undo step).
 * Shown when two or more rows are picked (Ctrl+click on rows), or when marks of two or more
 * items are selected on the drawing.
 */
import { useState } from 'react';
import { useViewer } from '../../state/store';
import { historyGroup } from '../../state/history';
import { promptNewCategory } from '../CategorySelect';
import { UNCATEGORIZED_LABEL } from '../../core/measurementEngine';
import type { ItemRow } from '../../core/itemTable';

const KEEP = '__keep__';
const NEW = '__new__';

export function BulkEditBar({ rows, fromDrawing, onClear }: { rows: ItemRow[]; fromDrawing: boolean; onClear(): void }) {
  const categories = useViewer((s) => s.categories);
  const [cat, setCat] = useState(KEEP);
  const [system, setSystem] = useState('');
  const [extra, setExtra] = useState('');
  const dirty = cat !== KEEP || system.trim() !== '' || extra.trim() !== '';
  const apply = async () => {
    const s = useViewer.getState();
    const ids = rows.flatMap((r) => r.ids);
    let category: string | null | undefined;
    if (cat === NEW) {
      const id = await promptNewCategory();
      if (!id) return;
      category = id;
    } else if (cat !== KEEP) category = cat || null;
    historyGroup(() => {
      for (const id of ids) {
        if (category !== undefined) s.setMeasurementCategory(id, category);
        const patch: { system?: string; extra?: string } = {};
        if (system.trim()) patch.system = system.trim();
        if (extra.trim()) patch.extra = extra.trim();
        if (Object.keys(patch).length) s.updateMeasurement(id, patch);
      }
    });
    setCat(KEEP);
    setSystem('');
    setExtra('');
  };
  const field = 'h-6 rounded border border-slate-600 bg-slate-900 px-1.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none';
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-sky-800 bg-sky-950/60 px-2 py-1.5 text-[11px] text-sky-100"
      data-testid="items-bulk"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && dirty) void apply();
        if (e.key === 'Escape') onClear();
      }}
    >
      <span className="font-semibold">
        {rows.length} פריטים נבחרו{fromDrawing ? ' (מהשרטוט)' : ''}
      </span>
      <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="קטגוריה לכל הנבחרים" data-testid="bulk-category" className={field}>
        <option value={KEEP}>קטגוריה: ללא שינוי</option>
        <option value="">{UNCATEGORIZED_LABEL}</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={NEW}>+ קטגוריה חדשה…</option>
      </select>
      <input value={system} onChange={(e) => setSystem(e.target.value)} placeholder="מערכת…" aria-label="מערכת לכל הנבחרים" data-testid="bulk-system" className={`${field} w-28`} />
      <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="תיאור…" aria-label="תיאור לכל הנבחרים" data-testid="bulk-extra" className={`${field} w-36`} />
      <button
        type="button"
        disabled={!dirty}
        onClick={() => void apply()}
        data-testid="bulk-apply"
        title="מחיל על כל הנבחרים (שדה ריק = ללא שינוי) · Ctrl+Z לביטול"
        className="h-6 rounded bg-sky-600 px-2 font-semibold text-slate-950 hover:bg-sky-500 disabled:opacity-40"
      >
        החל על {rows.length}
      </button>
      <button type="button" onClick={onClear} data-testid="bulk-clear" className="h-6 rounded px-1.5 text-sky-300 hover:bg-sky-900">
        נקה בחירה
      </button>
    </div>
  );
}
