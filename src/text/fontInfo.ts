/**
 * Font of a PDF text run, read from the PDF's own font names ("ABCDEF+Arial-BoldMT",
 * "TimesNewRomanPS-ItalicMT", "David,Bold"), so the text-edit tool can draw a replacement that
 * looks like the original. Pure: no DOM, no pdf.js.
 */

export type GenericFamily = 'serif' | 'sans-serif' | 'monospace';

export interface RunFont {
  /** CSS family name as typed by a user ("Arial", "Times New Roman"); '' = unknown. */
  family: string;
  bold?: boolean;
  italic?: boolean;
  generic?: GenericFamily;
}

/** Well-known PostScript names whose CamelCase split is wrong or that carry a vendor suffix. */
const KNOWN: Record<string, string> = {
  arialmt: 'Arial',
  arialnarrow: 'Arial Narrow',
  arialunicodems: 'Arial Unicode MS',
  timesnewromanpsmt: 'Times New Roman',
  timesnewromanps: 'Times New Roman',
  timesnewroman: 'Times New Roman',
  timesroman: 'Times New Roman',
  times: 'Times New Roman',
  helvetica: 'Arial',
  couriernewpsmt: 'Courier New',
  couriernew: 'Courier New',
  courier: 'Courier New',
  segoeui: 'Segoe UI',
  msgothic: 'MS Gothic',
  calibri: 'Calibri',
  cambria: 'Cambria',
  tahoma: 'Tahoma',
  verdana: 'Verdana',
  david: 'David',
  narkisim: 'Narkisim',
  miriam: 'Miriam',
  gisha: 'Gisha',
  frankruehl: 'FrankRuehl',
  levenim: 'Levenim MT',
  levenimmt: 'Levenim MT',
  romans: 'Arial', // AutoCAD SHX look-alikes exported as TrueType
  isocpeur: 'ISOCPEUR',
  isocp: 'ISOCPEUR',
};

const STYLE_RE = /(bold|black|heavy|semibold|demibold|italic|oblique|regular|roman|book|medium|light|narrow|condensed)/gi;

/** "TimesNewRoman" → "Times New Roman"; keeps runs of capitals together ("MSGothic" → "MS Gothic"). */
function splitCamel(s: string): string {
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Family / weight / slant from a PDF font name. `fallbackGeneric` is pdf.js's own guess
 * ('serif' / 'sans-serif' / 'monospace') from the font's flags.
 */
export function parseFontName(raw: string | undefined | null, fallbackGeneric?: string): RunFont {
  const generic: GenericFamily | undefined = fallbackGeneric === 'serif' || fallbackGeneric === 'monospace' || fallbackGeneric === 'sans-serif' ? fallbackGeneric : undefined;
  let name = String(raw ?? '').trim();
  // Subset prefix "ABCDEF+".
  name = name.replace(/^[A-Z]{6}\+/, '');
  // pdf.js internal names ("g_d0_f1") and empty names carry no family.
  if (!name || /^g_d\d+_f\d+$/.test(name)) return { family: '', ...(generic ? { generic } : {}) };
  const lower = name.toLowerCase();
  const bold = /bold|black|heavy|semibold|demibold/.test(lower) || undefined;
  const italic = /italic|oblique/.test(lower) || undefined;
  // Family = the part before the style separator ("-" or ","), minus style words and vendor tags.
  let fam = name.split(/[-,]/)[0];
  fam = fam.replace(STYLE_RE, '').replace(/(PSMT|PS|MT)$/, '');
  const key = fam.toLowerCase().replace(/[^a-z0-9]/g, '');
  const known = KNOWN[key] ?? KNOWN[name.split(/[-,]/)[0].toLowerCase().replace(/[^a-z0-9]/g, '')];
  const family = known ?? splitCamel(fam);
  let g: GenericFamily | undefined = generic;
  if (!g && /times|roman|serif|david|frank|narkis|cambria|georgia|garamond/i.test(family)) g = 'serif';
  if (!g && /courier|mono|consol/i.test(family)) g = 'monospace';
  return { family, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(g ? { generic: g } : {}) };
}

/** Fonts offered in the text-edit picker ('' = the original run's font). Hebrew-capable ones first. */
export const EDIT_FONTS: readonly string[] = [
  'Arial',
  'David',
  'Narkisim',
  'Miriam',
  'Tahoma',
  'Segoe UI',
  'Calibri',
  'Times New Roman',
  'Courier New',
  'Arial Narrow',
  'ISOCPEUR',
];

/**
 * CSS font-family stack for a family (quoted), falling back within the same kind of font
 * (serif / monospace / sans-serif) when the machine does not have it.
 */
export function cssFontStack(family: string | undefined, generic?: string): string {
  const fam = (family ?? '').replace(/"/g, '').trim();
  const g = generic === 'serif' || generic === 'monospace' || generic === 'sans-serif' ? generic : genericOfFamily(fam);
  const base = fam ? `"${fam}", ` : '';
  if (g === 'serif') return `${base}"Times New Roman", "Liberation Serif", serif`;
  if (g === 'monospace') return `${base}"Courier New", "Liberation Mono", monospace`;
  return `${base}system-ui, "Segoe UI", Arial, sans-serif`;
}

/** Generic family of a family name ('serif' for Times / David / Narkisim …, 'monospace' for Courier …). */
export function genericOfFamily(family: string | undefined): GenericFamily {
  const f = family ?? '';
  if (/times|roman|serif|david|frank|narkis|cambria|georgia|garamond/i.test(f)) return 'serif';
  if (/courier|mono|consol/i.test(f)) return 'monospace';
  return 'sans-serif';
}
