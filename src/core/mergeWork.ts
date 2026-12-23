/**
 * Merging project files (.apdf) into the open work — the pure part.
 *
 * A file of a merged project whose PDF is the same as an open one is not opened again: the work on
 * it is joined to the open file's. Any other file is added as its own tab. Mark ids are UUIDs, so
 * the same id in both projects means the same mark (both started from one saved project):
 *  - only in one of them → kept;
 *  - in both and equal → once;
 *  - in both but changed → a conflict: ours or theirs (the user picks, one answer for all);
 *  - a count item with different markers → the markers of both (reported when each side has its own:
 *    a marker that was MOVED on one side is then counted twice).
 * Nobody's deletions are applied: a mark deleted on one side only comes back from the other.
 */
import { colorOfName } from './itemColor';
import { DEFAULT_CATEGORIES, KIND_LABEL_PREFIX, categoryKey, kindOf, newId, nextLabelNumber } from './measurementEngine';
import type { DocData } from './replacePlan';
import type { AreaMeasurement, Category, Point } from './types';

export type Prefer = 'mine' | 'theirs';

/** An open file: its work with LOCAL page numbers. */
export interface MergeBase {
  docId: string;
  data: DocData;
}

export interface MergeProjectDoc {
  name: string;
  /** Files with the same key have the same PDF bytes; an open file's key is its docId. */
  pdf: string;
  data: DocData;
}

export interface MergeProject {
  name: string;
  categories: readonly Category[];
  docs: readonly MergeProjectDoc[];
}

/** A mark (or scale / floor name) to mention to the user. */
export interface MergeNote {
  what: string;
  /** File in the merged result (see MergedDoc.key) and its local page. */
  key: string;
  page: number;
}

/** A file of the merged work. */
export interface MergedDoc {
  /** docId of the open file, or a key of its own for a file to add. */
  key: string;
  /** For a file to add: where its PDF is — [project, doc in it]. */
  from: [number, number] | null;
  data: DocData;
}

/** What happens to one file of a merged project. */
export interface MergeFileResult {
  project: number;
  doc: number;
  /** The merged file it went into. */
  key: string;
  isNew: boolean;
  added: number;
  same: number;
  /** Scales and floor names we did not have. */
  filled: number;
}

export interface MergePlan {
  docs: MergedDoc[];
  files: MergeFileResult[];
  categories: Category[];
  conflicts: MergeNote[];
  /** Count items where each side has markers the other lacks. */
  joinedCounts: MergeNote[];
  /** Links that came from a project: mark id → the target, as the project numbers its pages. */
  links: Map<string, { project: number; page: number }>;
}

const near = (n: number) => Math.round(n * 100) / 100;
const pointKey = (p: Point) => `${near(p.x)},${near(p.y)}`;

const autoLabel = (m: AreaMeasurement) => new RegExp(`^${KIND_LABEL_PREFIX[kindOf(m)]}\\s*\\d+$`).test(m.label.trim());

/** Content for comparing: keys sorted, without what a merge may change by itself. */
function content(m: AreaMeasurement, skip: readonly string[]): string {
  // An automatic label ("פריט 3") is only a number: an earlier merge may have changed it.
  const o = { ...m, label: autoLabel(m) ? '' : m.label } as unknown as Record<string, unknown>;
  return JSON.stringify(
    Object.keys(o)
      .filter((k) => !skip.includes(k) && o[k] !== undefined && o[k] !== '')
      .sort()
      .map((k) => [k, k === 'points' ? m.points.map(pointKey) : o[k]]),
  );
}
const SKIP = ['id', 'color', 'targetPage', 'temp'];

export const markName = (m: AreaMeasurement): string => m.itemName?.trim() || m.item?.code?.trim() || m.text?.trim().split('\n')[0].slice(0, 40) || m.label;

/** Their categories in our list: the same name is the same category; a clashing id gets a new one. */
export function mergeCategories(mine: readonly Category[], theirs: readonly Category[], used: ReadonlySet<string>): { categories: Category[]; map: Map<string, string> } {
  const categories = [...mine];
  const map = new Map<string, string>();
  const defaults = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
  for (const c of theirs) {
    const byName = categories.find((x) => x.name.trim() === c.name.trim());
    if (byName) map.set(c.id, byName.id);
    else if (used.has(c.id) || !defaults.has(c.id)) {
      // (an unused built-in category that we deleted stays deleted)
      const id = categories.some((x) => x.id === c.id) ? `cat_${newId()}` : c.id;
      categories.push({ ...c, id });
      map.set(c.id, id);
    }
  }
  return { categories, map };
}

export function planMerge(base: readonly MergeBase[], mineCategories: readonly Category[], projects: readonly MergeProject[], prefer: Prefer): MergePlan {
  const docs: (MergedDoc & { pdf: string })[] = base.map((b) => ({ key: b.docId, pdf: b.docId, from: null, data: b.data }));
  const plan: MergePlan = { docs, files: [], categories: [...mineCategories], conflicts: [], joinedCounts: [], links: new Map() };
  /** Mark id → the merged file it is in. */
  const home = new Map<string, string>();
  const all: AreaMeasurement[] = [];
  for (const d of docs) for (const m of d.data.measurements) (home.set(m.id, d.key), all.push(m));
  const labels = new Set(all.map((m) => `${kindOf(m)}|${m.label}`));
  const nextNo = new Map<string, number>();

  /** Two different items both called "פריט 3" would be one line in the summaries: ours keeps the number. */
  const freeLabel = (m: AreaMeasurement): string => {
    const kind = kindOf(m);
    const prefix = KIND_LABEL_PREFIX[kind];
    if (!labels.has(`${kind}|${m.label}`) || !autoLabel(m)) return m.label;
    let n = nextNo.get(kind) ?? nextLabelNumber(all, kind);
    while (labels.has(`${kind}|${prefix} ${n}`)) n++;
    nextNo.set(kind, n + 1);
    return `${prefix} ${n}`;
  };

  projects.forEach((project, pi) => {
    const used = new Set(project.docs.flatMap((d) => d.data.measurements.map(categoryKey)).filter(Boolean));
    const cats = mergeCategories(plan.categories, project.categories, used);
    plan.categories = cats.categories;
    const taken = new Set<string>(); // the same PDF twice in one project stays two files
    project.docs.forEach((doc, di) => {
      let into = docs.find((d) => d.pdf === doc.pdf && !taken.has(d.key));
      const isNew = !into;
      if (!into) {
        into = { key: `new:${pi}:${di}`, pdf: doc.pdf, from: [pi, di], data: { measurements: [], calibrations: {} } };
        docs.push(into);
      }
      taken.add(into.key);
      const key = into.key;
      const result: MergeFileResult = { project: pi, doc: di, key, isNew, added: 0, same: 0, filled: 0 };
      const ms = [...into.data.measurements];
      const at = new Map(ms.map((m, i) => [m.id, i]));
      const contents = new Set(ms.map((m) => content(m, SKIP)));

      for (const raw of doc.data.measurements) {
        const m: AreaMeasurement = { ...raw };
        const target = m.targetPage;
        delete m.targetPage;
        const cat = cats.map.get(categoryKey(m));
        if (cat) m.category = cat;
        else delete m.category;
        const i = at.get(m.id);
        if (i !== undefined) {
          const ours = ms[i];
          const count = kindOf(ours) === 'count' && kindOf(m) === 'count' && ours.page === m.page;
          const skip = count ? [...SKIP, 'points'] : SKIP;
          const differs = content(ours, skip) !== content(m, skip);
          let next = ours;
          if (differs) {
            plan.conflicts.push({ what: markName(ours), key, page: ours.page });
            if (prefer === 'theirs') {
              next = m;
              if (target) plan.links.set(m.id, { project: pi, page: target });
            }
          }
          if (count) {
            const have = new Set(ours.points.map(pointKey));
            const theirs = new Set(m.points.map(pointKey));
            const extra = m.points.filter((p) => !have.has(pointKey(p)));
            if (extra.length || next !== ours) next = { ...next, points: [...ours.points, ...extra] };
            if (extra.length && ours.points.some((p) => !theirs.has(pointKey(p)))) plan.joinedCounts.push({ what: markName(next), key, page: ours.page });
          }
          if (next === ours) result.same++;
          else {
            ms[i] = next;
            if (!differs) result.added++;
          }
          continue;
        }
        if (contents.has(content(m, SKIP))) {
          result.same++; // the very same mark, made separately (e.g. pasted in place)
          continue;
        }
        if (home.has(m.id)) m.id = newId(); // the same mark on another version of the drawing
        m.label = freeLabel(m);
        m.color = colorOfName(all, m.itemName ?? '') ?? m.color;
        if (target) plan.links.set(m.id, { project: pi, page: target });
        ms.push(m);
        all.push(m);
        home.set(m.id, key);
        labels.add(`${kindOf(m)}|${m.label}`);
        result.added++;
      }

      const calibrations = { ...into.data.calibrations };
      for (const [k, c] of Object.entries(doc.data.calibrations)) {
        const p = Number(k);
        const ours = calibrations[p];
        const equal = ours && Math.abs(ours.pixelsPerMeter / c.pixelsPerMeter - 1) < 1e-6;
        if (ours && !equal) plan.conflicts.push({ what: 'כיול', key, page: p });
        if (!ours) result.filled++;
        if (!ours || (!equal && prefer === 'theirs')) calibrations[p] = c;
      }
      const pageNames = { ...into.data.pageNames };
      for (const [k, name] of Object.entries(doc.data.pageNames ?? {})) {
        const p = Number(k);
        const ours = pageNames[p];
        if (ours && ours !== name) plan.conflicts.push({ what: `שם הדף („${ours}” / „${name}”)`, key, page: p });
        if (!ours) result.filled++;
        if (!ours || prefer === 'theirs') pageNames[p] = name;
      }
      into.data = { measurements: ms, calibrations, ...(Object.keys(pageNames).length ? { pageNames } : {}) };
      plan.files.push(result);
    });
  });
  return plan;
}
