/**
 * A file's menu (⋯ / right-click on its tab, ⋯ on its header in the pages panel):
 * replace with an updated version, compare with / go back to the previous version.
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useViewer } from '../state/store';
import { compareWithPrevious, revertToPrevious, startReplace } from './replaceFlow';
import { getPrevious, type PreviousVersion } from './versions';

const useFileMenu = create<{ docId: string | null; x: number; y: number }>(() => ({ docId: null, x: 0, y: 0 }));

/** Opens the menu of `docId` at a screen point (e.g. under the ⋯ button, or at the cursor). */
export function openFileMenu(docId: string, x: number, y: number): void {
  useFileMenu.setState({ docId, x, y });
}
const close = () => useFileMenu.setState({ docId: null });

let replaceInput: HTMLInputElement | null = null;
/** Opens the file picker for the updated version of `docId` (then the matching dialog). */
export function pickReplacement(docId: string): void {
  if (!replaceInput) return;
  replaceInput.dataset.docId = docId;
  replaceInput.click();
}

/** The prominent "החלפת גרסה" button (pages panel file header). */
export function ReplaceVersionButton({ docId, name }: { docId: string; name: string }) {
  return (
    <button
      type="button"
      data-testid="replace-version-button"
      title={`החלפת ${name} בגרסה מעודכנת — הסימונים, המדידות ושמות הקומות נשארים`}
      onClick={(e) => {
        e.stopPropagation();
        pickReplacement(docId);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className="mt-1 flex w-full items-center justify-center gap-1 whitespace-nowrap rounded-md bg-amber-500 px-2 py-1 text-[11px] font-bold text-slate-950 shadow-sm ring-1 ring-amber-300/60 transition-colors hover:bg-amber-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200"
    >
      ⇄ החלפת גרסה
    </button>
  );
}

export function FileMenuButton({ docId, className = '' }: { docId: string; className?: string }) {
  return (
    <button
      type="button"
      aria-label="פעולות על הקובץ"
      title="פעולות על הקובץ (החלפה בגרסה מעודכנת…)"
      data-testid="file-menu-button"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        openFileMenu(docId, r.right, r.bottom + 4);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className={`shrink-0 rounded px-1 leading-none text-slate-400 hover:bg-slate-700 hover:text-white ${className}`}
    >
      ⋯
    </button>
  );
}

export function FileMenu() {
  const { docId, x, y } = useFileMenu();
  const doc = useViewer((s) => s.docs.find((d) => d.id === docId));
  const [prev, setPrev] = useState<PreviousVersion | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPrev(null);
    setMsg(null);
    if (!doc) return;
    let on = true;
    void getPrevious(doc.fingerprint).then((p) => on && setPrev(p ?? null));
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      on = false;
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [doc?.id, doc?.fingerprint]); // eslint-disable-line react-hooks/exhaustive-deps

  const item = 'block w-full rounded px-3 py-1.5 text-start text-sm hover:bg-slate-700 disabled:opacity-40';
  return (
    <>
      <input
        ref={(el) => {
          input.current = el;
          replaceInput = el;
        }}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        data-testid="replace-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const id = input.current?.dataset.docId;
          e.target.value = '';
          if (f && id) void startReplace(id, f);
        }}
      />
      {doc && (
        <div
          ref={box}
          role="menu"
          dir="rtl"
          data-testid="file-menu"
          className="fixed z-[80] w-64 rounded-lg border border-slate-600 bg-slate-800 p-1 text-slate-200 shadow-2xl"
          style={{ top: Math.min(y, window.innerHeight - 180), left: Math.max(8, Math.min(x - 256, window.innerWidth - 264)) }}
        >
          <div className="truncate px-3 py-1 text-[11px] text-slate-400" dir="auto">
            {doc.name}
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid="file-menu-replace"
            className={item}
            onClick={() => {
              close();
              pickReplacement(doc.id);
            }}
          >
            החלפה בגרסה מעודכנת…
            <span className="block text-[11px] text-slate-400">הסימונים, המדידות ושמות הקומות נשארים</span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="file-menu-compare"
            disabled={!prev}
            className={item}
            title={prev ? `השוואה ל־${prev.name}` : 'אין גרסה קודמת לקובץ הזה'}
            onClick={() => {
              close();
              void compareWithPrevious(doc.id);
            }}
          >
            השוואה לגרסה הקודמת
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="file-menu-revert"
            disabled={!prev}
            className={item}
            title={prev ? `חזרה ל־${prev.name} עם העבודה שהייתה עליו` : 'אין גרסה קודמת לקובץ הזה'}
            onClick={async () => {
              if (!prev || !window.confirm(`לחזור לגרסה הקודמת (${prev.name})?\nהגרסה הנוכחית תישמר כגרסה הקודמת, כך שאפשר לחזור אליה.`)) return;
              close();
              const ok = await revertToPrevious(doc.id);
              if (!ok) setMsg('החזרה נכשלה');
            }}
          >
            חזרה לגרסה הקודמת
          </button>
          {msg && <p className="px-3 py-1 text-xs text-red-300">{msg}</p>}
        </div>
      )}
    </>
  );
}
