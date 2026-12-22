import { describe, expect, it } from 'vitest';
import { attachPrevious, buildManifest, isProjectFile, packProject, unpackProject } from './projectFile';
import type { AreaMeasurement, WorkspaceDoc } from '../core/types';

const docs: WorkspaceDoc[] = [
  { id: 'b', name: 'קומה א.pdf', numPages: 2, pageOffset: 1, pageSizes: [], pageNames: { 2: 'קומה א' } },
  { id: 'a', name: 'קרקע.pdf', numPages: 1, pageOffset: 0, pageSizes: [] },
];
const ms: AreaMeasurement[] = [
  { id: 'm1', page: 1, kind: 'count', label: 'פריט 1', color: '#000', itemName: 'W1', points: [{ x: 1, y: 2 }] },
  { id: 'm2', page: 3, kind: 'area', label: 'שטח 1', color: '#000', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] },
  { id: 't', page: 3, kind: 'count', label: 'בדיקה', color: '#000', points: [{ x: 1, y: 1 }], temp: true },
];
const cal = { pixelsPerMeter: 10, p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, meters: 1 };

describe('project file', () => {
  it('keeps tab order, local page numbers, page names and calibrations; drops view-mode checks', () => {
    const m = buildManifest(docs, ms, { 3: cal }, [], 'T');
    expect(m.docs.map((d) => [d.name, d.file])).toEqual([['קומה א.pdf', 'files/1.pdf'], ['קרקע.pdf', 'files/2.pdf']]);
    expect(m.docs[0].measurements.map((x) => [x.id, x.page])).toEqual([['m2', 2]]); // global 3 = local 2 of "קומה א"
    expect(m.docs[0].calibrations).toEqual({ 2: cal });
    expect(m.docs[0].pageNames).toEqual({ 2: 'קומה א' });
    expect(m.docs[1].measurements.map((x) => x.id)).toEqual(['m1']);
  });
  it('round-trips through the ZIP with the PDF bytes', async () => {
    const m = buildManifest(docs, ms, {}, [{ id: 'win', name: 'חלונות', color: '#00f' }], 'T');
    const pdf1 = new TextEncoder().encode('%PDF-1 first').buffer;
    const pdf2 = new TextEncoder().encode('%PDF-1 second').buffer;
    const blob = await packProject(m, [pdf1, pdf2]);
    const back = await unpackProject(await blob.arrayBuffer());
    expect(back.files.map((f) => f.name)).toEqual(['קומה א.pdf', 'קרקע.pdf']);
    expect(new TextDecoder().decode(await back.files[1].arrayBuffer())).toBe('%PDF-1 second');
    expect(back.manifest.docs[0].pageNames).toEqual({ 2: 'קומה א' });
    expect(back.manifest.categories[0].name).toBe('חלונות');
  });
  it('keeps the dragged page order as [file index, local page] and drops stale keys', async () => {
    const m = buildManifest(docs, [], {}, [], 'T', ['a:1', 'b:2', 'gone:1', 'b:9', 'b:1']);
    expect(m.pageOrder).toEqual([[1, 1], [0, 2], [0, 1]]);
    expect(buildManifest(docs, [], {}, [], 'T').pageOrder).toBeUndefined();
    const pdf = new TextEncoder().encode('%PDF-1').buffer;
    const back = await unpackProject(await (await packProject(m, [pdf, pdf])).arrayBuffer());
    expect(back.manifest.pageOrder).toEqual([[1, 1], [0, 2], [0, 1]]);
  });
  it('keeps a file\'s previous version (PDF + its work) and brings it back', async () => {
    const m = buildManifest(docs, ms, {}, [], 'T');
    const prevPdf = new TextEncoder().encode('%PDF-1 old plans').buffer;
    const extra = attachPrevious(m, [undefined, { name: 'קרקע ישן.pdf', pdf: prevPdf, measurements: [ms[0]], calibrations: { 1: cal }, pageNames: { 1: 'קרקע' } }]);
    expect(Object.keys(extra)).toEqual(['files/2.previous.pdf']);
    const pdf = new TextEncoder().encode('%PDF-1').buffer;
    const back = await unpackProject(await (await packProject(m, [pdf, pdf], extra)).arrayBuffer());
    expect(back.previous[0]).toBeUndefined();
    expect(back.previous[1]!.file.name).toBe('קרקע ישן.pdf');
    expect(new TextDecoder().decode(await back.previous[1]!.file.arrayBuffer())).toBe('%PDF-1 old plans');
    expect(back.previous[1]!.data.measurements.map((x) => x.id)).toEqual(['m1']);
    expect(back.previous[1]!.data.calibrations).toEqual({ 1: cal });
    expect(back.previous[1]!.data.pageNames).toEqual({ 1: 'קרקע' });
  });
  it('rejects files that are not projects', async () => {
    await expect(unpackProject(new TextEncoder().encode('not a zip').buffer)).rejects.toThrow('אינו קובץ פרויקט');
    expect(isProjectFile({ name: 'בניין.APDF' })).toBe(true);
    expect(isProjectFile({ name: 'x.pdf' })).toBe(false);
  });
});

describe('links in a project saved in tab order', () => {
  it('targets use the page numbers the files get when reopened', () => {
    const d = (id: string, numPages: number, pageOffset: number) => ({ id, name: `${id}.pdf`, numPages, pageOffset, pageSizes: [] });
    // workspace order: b (page 1), a (pages 2-4); tab order: a, b
    const ms = [
      { id: 'l1', page: 2, kind: 'link' as const, label: '', color: '#000', points: [], targetPage: 4 },
      { id: 'l2', page: 2, kind: 'link' as const, label: '', color: '#000', points: [], targetPage: 1 },
    ];
    const m = buildManifest([d('a', 3, 1), d('b', 1, 0)], ms, {}, [], 'T');
    expect(m.docs[0].measurements.map((x) => x.targetPage)).toEqual([3, 4]);
  });
});
