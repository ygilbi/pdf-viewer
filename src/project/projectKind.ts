/** Kept apart from projectFile.ts so checking a file name doesn't load the ZIP library. */
export const PROJECT_EXT = '.apdf';
export const PROJECT_MIME = 'application/x-advanced-pdf-project';
export const isProjectFile = (f: { name: string; type?: string }) => /\.apdf$/i.test(f.name) || f.type === PROJECT_MIME;
