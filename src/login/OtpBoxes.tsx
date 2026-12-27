/**
 * The six code boxes of the e-mail step. They are drawn: on top of them lies ONE real, transparent field, so the
 * iOS / Android code suggestion, paste, Backspace and screen readers work as in any text field.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CODE_LENGTH } from '../auth/validate';
import { burst, flyDots, reducedMotion, rollIntoCheck, type Point } from './otpMotion';

export function OtpBoxes({
  inputRef,
  code,
  onCode,
  disabled,
  invalid,
  won,
  from,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  code: string;
  onCode(raw: string): void;
  disabled: boolean;
  invalid: boolean;
  /** The code was accepted: draw the ✓. */
  won: boolean;
  /** Where the dots start (the "send code" button); null = no flight. */
  from: Point | null;
}) {
  const row = useRef<HTMLDivElement>(null);
  const check = useRef<HTMLDivElement>(null);
  const land = useRef<(() => void) | null>(null);
  const boxes = () => [...(row.current?.querySelectorAll<HTMLElement>('.otp-box') ?? [])];
  const [allSelected, setAllSelected] = useState(false);
  // The digits before the last change: a removed digit fades out, several new ones (paste / autofill) come in a wave.
  const [shown, setShown] = useState({ code, prev: '' });
  if (shown.code !== code) setShown({ code, prev: shown.code });
  const kept = code.startsWith(shown.prev) ? shown.prev.length : 0;

  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !from || reducedMotion()) return;
    el.classList.add('is-flying'); // no focus ring around a box that is not drawn yet
    const stop = flyDots(from, boxes(), () => el.classList.remove('is-flying'));
    land.current = stop;
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the step opens
  }, []);

  // Typing before the dots have landed: show the boxes at once.
  useEffect(() => {
    if (code || disabled) land.current?.();
  }, [code, disabled]);

  useEffect(() => {
    if (!won || !row.current || !check.current || reducedMotion()) return;
    return rollIntoCheck(row.current, boxes(), check.current);
  }, [won]);

  return (
    <div ref={row} dir="ltr" className="otp-row" data-invalid={invalid || undefined} data-won={won || undefined} data-disabled={disabled || undefined} data-selected={(allSelected && !!code) || undefined}>
      <input
        ref={inputRef}
        id="otp"
        name="one-time-code"
        type="text"
        dir="ltr"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        enterKeyHint="done"
        maxLength={CODE_LENGTH * 3}
        value={code}
        disabled={disabled}
        onChange={(e) => onCode(e.target.value)}
        onPaste={(e) => {
          e.preventDefault();
          onCode(e.clipboardData.getData('text'));
        }}
        onSelect={(e) => {
          // The caret is not visible, so it always stays after the last digit; selecting the whole code still works.
          const el = e.currentTarget;
          const { selectionStart: a, selectionEnd: b, value } = el;
          setAllSelected(value.length > 0 && a === 0 && b === value.length);
          if (a === b && b !== value.length) el.setSelectionRange(value.length, value.length);
        }}
        aria-invalid={invalid || undefined}
        aria-describedby="code-help"
        data-testid="code-input"
        className="otp-input"
      />
      {Array.from({ length: CODE_LENGTH }, (_, i) => {
        const digit = code[i];
        const gone = !digit ? shown.prev[i] : undefined;
        return (
          <span key={i} aria-hidden="true" className="otp-box" data-filled={digit ? '' : undefined} style={{ animationDelay: `${1500 + i * 55}ms` }}>
            {digit && (
              <span key={`in-${digit}`} className="otp-digit" style={{ animationDelay: `${Math.max(0, i - kept) * 58}ms` }}>
                {digit}
              </span>
            )}
            {gone && (
              <span key={`out-${gone}`} className="otp-digit is-out">
                {gone}
              </span>
            )}
          </span>
        );
      })}
      <span aria-hidden="true" className="otp-ring" style={{ transform: `translateX(calc(${Math.min(code.length, CODE_LENGTH - 1)} * (100% + var(--otp-gap))))` }} />
      <div ref={check} aria-hidden="true" className="otp-check" data-testid="code-check">
        <i />
        <svg viewBox="0 0 98 98">
          <circle className="otp-check-ring" cx="49" cy="49" r="45" pathLength="100" transform="rotate(-90 49 49)" />
          <path className="otp-check-tick" d="M30 50.5 43.5 64 69 36.5" pathLength="100" />
        </svg>
      </div>
    </div>
  );
}

/** Confetti from the middle of the drawn ✓. */
export function celebrate(field: HTMLElement | null) {
  const r = field?.getBoundingClientRect();
  if (r && !reducedMotion()) burst({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
}
