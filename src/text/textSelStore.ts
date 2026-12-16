import { create } from 'zustand';
import type { Rect } from '../core/types';

/** The hand tool's text selection on the current page (page units), and its text for Ctrl+C. */
interface TextSelState {
  page: number;
  rects: Rect[];
  text: string;
  set(page: number, rects: Rect[], text: string): void;
  clear(): void;
}

export const useTextSel = create<TextSelState>((set) => ({
  page: 0,
  rects: [],
  text: '',
  set: (page, rects, text) => set({ page, rects, text }),
  clear: () => set((s) => (s.rects.length || s.text ? { page: 0, rects: [], text: '' } : s)),
}));
