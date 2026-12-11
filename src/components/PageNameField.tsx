import { useState } from 'react';
import { useViewer } from '../state/store';
import { MAX_PAGE_NAME, pageName } from '../core/pageNames';

/**
 * The current page's name ("קומת קרקע", "קומה א") — click to type it. Names are per page of each
 * file, saved with the file's data, and shown in the thumbnails, the items table and the paste dialog.
 */
export function PageNameField({ page, className = '', compact = false }: { page: number; className?: string; compact?: boolean }) {
  const name = useViewer((s) => pageName(s.docs, page));
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null) useViewer.getState().setPageName(page, text);
    setText(null);
  };
  if (text !== null)
    return (
      <input
        autoFocus
        dir="auto"
        value={text}
        maxLength={MAX_PAGE_NAME}
        aria-label="שם הדף"
        data-testid="page-name-input"
        placeholder="לדוגמה: קומה א"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setText(null);
        }}
        className={
          'rounded border border-sky-500 bg-slate-900 px-1.5 text-slate-100 focus:outline-none ' + (compact ? 'h-9 w-32 text-base' : 'h-6 w-32 text-xs') + ' ' + className
        }
      />
    );
  return (
    <button
      type="button"
      data-testid="page-name"
      onClick={() => setText(name)}
      title={name ? `שם הדף: ${name} (לחיצה לשינוי)` : 'תן שם לדף (למשל "קומה א") כדי לדעת אילו פריטים סומנו באיזו קומה'}
      className={
        'max-w-[9rem] truncate rounded border px-1.5 text-xs ' +
        (name ? 'border-slate-600 bg-slate-800 font-semibold text-amber-200 hover:border-sky-500' : 'border-dashed border-slate-600 text-slate-500 hover:border-sky-500 hover:text-slate-300') +
        (compact ? ' h-9' : ' h-6') +
        ' ' +
        className
      }
    >
      {name || '✎ שם לדף'}
    </button>
  );
}
