import colors from 'tailwindcss/colors';

/**
 * Design direction "גרפיט וסרט מדידה" (QA-REPORT.md, approved 2026-11-30):
 * - slate → warm graphite (surfaces / text / borders), same lightness steps so contrast holds;
 * - sky   → measuring-tape yellow, the ONE accent (primary actions, active tool, selection) —
 *           always with dark text on it;
 * - amber → orange, so warnings are not mistaken for the accent;
 * - violet stays only for the ALOO brand; emerald / red only for success / delete.
 */
const graphite = {
  50: '#F6F5F2', 100: '#EDEAE3', 200: '#DEDAD2', 300: '#C9C5BC', 400: '#A9A59C', 500: '#7A7770',
  600: '#4F545B', 700: '#3A3F46', 800: '#22252A', 900: '#17191C', 950: '#0F1113',
};
const tape = {
  50: '#FFFBEB', 100: '#FFF5D1', 200: '#FFEBA8', 300: '#FFE07A', 400: '#FFD24D', 500: '#F7C531',
  600: '#F2B705', 700: '#E0A800', 800: '#7A5C00', 900: '#4A3800', 950: '#2B2100',
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { slate: graphite, sky: tape, amber: colors.orange },
      // Windows / panels 10px (controls use rounded-md = 6px) — not pill-shaped blocks everywhere.
      borderRadius: { xl: '10px', '2xl': '10px' },
      fontFamily: {
        sans: ['"IBM Plex Sans Hebrew"', 'system-ui', '"Segoe UI"', 'Arial', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
