import { describe, expect, it } from 'vitest';
import { neighbourPage } from './commands';

describe('neighbourPage (next / previous in the pages panel order)', () => {
  it('follows the display order, not the page numbers', () => {
    const order = [3, 1, 2];
    expect(neighbourPage(3, 1, order)).toBe(1);
    expect(neighbourPage(1, 1, order)).toBe(2);
    expect(neighbourPage(1, -1, order)).toBe(3);
    expect(neighbourPage(3, -1, order)).toBeNull();
    expect(neighbourPage(2, 1, order)).toBeNull();
    expect(neighbourPage(9, 1, order)).toBeNull();
  });
});
