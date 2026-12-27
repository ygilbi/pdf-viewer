import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OtpBoxes } from './OtpBoxes';
import { SUCCESS_MS, flightDelay } from './otpMotion';

const html = (over: Partial<Parameters<typeof OtpBoxes>[0]> = {}) =>
  renderToStaticMarkup(<OtpBoxes inputRef={createRef<HTMLInputElement>()} code="" onCode={() => {}} disabled={false} invalid={false} won={false} from={null} {...over} />);

describe('OtpBoxes', () => {
  it('draws six boxes over ONE real field that phones can fill with the mailed code', () => {
    const h = html({ code: '123' });
    expect(h.match(/<input/g)).toHaveLength(1);
    expect(h).toContain('autoComplete="one-time-code"');
    expect(h).toContain('inputMode="numeric"');
    // longer than the code, so "123-456" or a whole sentence is not cut before it is cleaned
    expect(h).toContain('maxLength="18"');
    expect(h.match(/class="otp-box"/g)).toHaveLength(6);
    expect(h.match(/data-filled/g)).toHaveLength(3);
  });

  it('tells assistive technology about a wrong code, and hides the drawing from it', () => {
    expect(html({ invalid: true })).toContain('aria-invalid="true"');
    expect(html()).not.toContain('aria-invalid');
    expect(html().match(/aria-hidden="true" class="otp-box"/g)).toHaveLength(6);
  });
});

describe('otpMotion', () => {
  it('starts the wave at the right-hand box', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => flightDelay(i, 6))).toEqual([350, 280, 210, 140, 70, 0]);
  });
  it('holds a successful sign-in for less than two seconds', () => {
    expect(SUCCESS_MS).toBeLessThan(2000);
  });
});
