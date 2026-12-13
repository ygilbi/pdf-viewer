/** Widths (px) of the open side drawers, published by Drawer so floating chrome can avoid them. */
import { create } from 'zustand';

export const useDrawerInsets = create<{ left: number; right: number }>(() => ({ left: 0, right: 0 }));
