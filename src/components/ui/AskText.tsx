/**
 * "Type a text" window. Replaces window.prompt, which does nothing in the desktop app (Electron
 * has no prompt), so every place that asks for a text must use askText().
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';

interface Ask {
  title: string;
  value?: string;
  placeholder?: string;
  ok?: string;
  dir?: 'ltr' | 'rtl';
}
interface State {
  ask: (Ask & { done(text: string | null): void }) | null;
}

const useAsk = create<State>(() => ({ ask: null }));

/** Resolves with the trimmed text, or null when cancelled. */
export function askText(ask: Ask): Promise<string | null> {
  useAsk.getState().ask?.done(null);
  return new Promise((resolve) => {
    useAsk.setState({
      ask: {
        ...ask,
        done: (text) => {
          useAsk.setState({ ask: null });
          resolve(text);
        },
      },
    });
  });
}

export function AskTextDialog() {
  const ask = useAsk((s) => s.ask);
  return ask ? <Body key={ask.title} ask={ask} /> : null;
}

function Body({ ask }: { ask: NonNullable<State['ask']> }) {
  const [text, setText] = useState(ask.value ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    input.current?.focus();
    input.current?.select();
    return () => {
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);
  const value = text.trim();
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-text-title"
      dir="rtl"
      data-testid="ask-text"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) ask.done(null);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') ask.done(null);
      }}
    >
      <form
        className="w-full max-w-sm space-y-3 rounded-xl border border-slate-600 bg-slate-800 p-4 text-slate-100 shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) ask.done(value);
        }}
      >
        <label id="ask-text-title" htmlFor="ask-text-input" className="block text-sm font-semibold">
          {ask.title}
        </label>
        <input
          id="ask-text-input"
          ref={input}
          type="text"
          dir={ask.dir}
          value={text}
          placeholder={ask.placeholder}
          data-testid="ask-text-input"
          onChange={(e) => setText(e.target.value)}
          className="min-h-10 w-full rounded-md border border-slate-600 bg-slate-900 px-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <div className="flex gap-2">
          <button type="submit" disabled={!value} data-testid="ask-text-ok" className="min-h-9 rounded-md bg-sky-700 px-4 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-40">
            {ask.ok ?? 'אישור'}
          </button>
          <button type="button" onClick={() => ask.done(null)} data-testid="ask-text-cancel" className="min-h-9 rounded-md px-4 text-sm text-slate-300 hover:bg-slate-700">
            ביטול
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
