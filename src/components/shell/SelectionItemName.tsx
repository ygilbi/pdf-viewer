import { useEffect, useRef, useState } from 'react';
import { useViewer } from '../../state/store';
import { kindOf } from '../../core/measurementEngine';
import { adoptNameColor } from '../../state/itemColor';

const MAX_NAME = 60;

/**
 * "✎ שם פריט" for the selected area / length (edit mode): name a curtain wall or cladding area
 * ("CW-1", "חיפוי צפוני"). The name replaces "חזית N" on the drawing, becomes the row name in the
 * items table (same name on other floors = one merged row) and goes into every export.
 * Empty name = back to the automatic label.
 */
export function SelectionItemName({ id }: { id: string }) {
  const m = useViewer((s) => s.measurements.find((x) => x.id === id));
  const names = useViewer((s) => s.measurements);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  useEffect(() => setEditing(false), [id]);
  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);

  if (!m) return null;
  const kind = kindOf(m);
  if (kind !== 'area' && kind !== 'length') return null;
  const current = m.itemName?.trim() ?? '';

  const open = () => {
    cancelled.current = false;
    setText(current);
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    if (cancelled.current) return;
    const v = text.trim().slice(0, MAX_NAME);
    if (v === current) return;
    const s = useViewer.getState();
    // A named area is an item: make sure it is counted in the items table even if it was turned off.
    s.updateMeasurement(id, v ? { itemName: v, asItem: true } : { itemName: undefined });
    if (v) adoptNameColor([id]); // same name as another item → same colour
  };

  // Names already used for areas / lengths: pick one to merge with the same item on another floor.
  const known = [...new Set(names.filter((x) => x.id !== id && (kindOf(x) === 'area' || kindOf(x) === 'length')).map((x) => x.itemName?.trim()).filter((x): x is string => !!x))];
  const listId = `item-names-${id}`;

  if (editing) {
    return (
      <span className="pointer-events-auto flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 shadow-lg shadow-black/40 ring-2 ring-white/80" dir="rtl">
        <input
          ref={ref}
          data-testid="selection-item-name-input"
          aria-label="שם הפריט"
          placeholder="שם פריט (למשל CW-1)"
          maxLength={MAX_NAME}
          value={text}
          list={known.length ? listId : undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') ref.current?.blur();
            else if (e.key === 'Escape') {
              cancelled.current = true;
              ref.current?.blur();
            }
          }}
          onBlur={commit}
          className="w-44 rounded bg-slate-800 px-2 py-1 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400"
          dir="auto"
        />
        {known.length > 0 && (
          <datalist id={listId}>
            {known.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        )}
      </span>
    );
  }
  return (
    <button
      type="button"
      dir="rtl"
      onClick={open}
      data-testid="selection-item-name"
      title="שם פריט: יופיע על השרטוט במקום השם האוטומטי וייכנס לרשימת הפריטים ולייצוא"
      className="pointer-events-auto flex max-w-[45vw] items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-black/40 ring-2 ring-white/80 transition hover:bg-sky-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300 active:scale-95"
    >
      <span aria-hidden="true">✎</span>
      <span className="truncate">{current ? current : 'שם פריט'}</span>
    </button>
  );
}
