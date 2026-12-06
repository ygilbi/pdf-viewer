import { describe, expect, it } from 'vitest';
import { formatMb, installErrorText, noteLines, percent, toastVersion } from './shellUpdates';
import type { ShellUpdateState } from './bridge';

const rel = (version: string) => ({ version, notes: '', publishedAt: null, asset: { name: 'x.exe', size: 1 } });
const st = (extra: Partial<ShellUpdateState> = {}): ShellUpdateState => ({ current: '0.4.0', supported: true, ...extra });

describe('program update toast', () => {
  it('shows the newer version until the user closes it, never during the dialog or an install', () => {
    expect(toastVersion({ state: st({ latest: rel('0.5.0') }), dismissed: [], dialogOpen: false })).toBe('0.5.0');
    expect(toastVersion({ state: st({ latest: rel('0.5.0') }), dismissed: ['0.5.0'], dialogOpen: false })).toBeNull();
    expect(toastVersion({ state: st({ latest: rel('0.5.0') }), dismissed: [], dialogOpen: true })).toBeNull();
    expect(toastVersion({ state: st({ latest: rel('0.5.0'), installing: { version: '0.5.0' } }), dismissed: [], dialogOpen: false })).toBeNull();
    expect(toastVersion({ state: st({ latest: null }), dismissed: [], dialogOpen: false })).toBeNull();
    expect(toastVersion({ state: null, dismissed: [], dialogOpen: false })).toBeNull();
  });
});

describe('program update texts', () => {
  it('turns the release notes into lines', () => {
    expect(noteLines('- אחת\n\n* שתיים\nשלוש  ')).toEqual(['אחת', 'שתיים', 'שלוש']);
    expect(noteLines(null)).toEqual([]);
  });
  it('formats size and progress', () => {
    expect(formatMb(123797088)).toBe('118 MB');
    expect(percent(50, 200)).toBe(25);
    expect(percent(5, 0)).toBe(0);
    expect(percent(300, 200)).toBe(100);
  });
  it('explains install failures in Hebrew', () => {
    expect(installErrorText({ code: 'mac-translocated' })).toContain('Applications');
    expect(installErrorText({ error: 'the downloaded file does not match its SHA-256' })).toContain('בדיקת התקינות');
    expect(installErrorText({ error: 'boom' })).toContain('ההתקנה לא הצליחה');
  });
});
