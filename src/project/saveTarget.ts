/**
 * Where "שמור" writes the project: the .apdf that was opened or last saved.
 *  - web: a FileSystemFileHandle (save picker, or a file launched into the installed app);
 *  - desktop app: a token the app shell gave for that file's path.
 * Files carry their target from wherever they were opened (setFileSaveTarget) until the project is
 * opened from them (App → useProject.setTarget).
 */
import { create } from 'zustand';

export type FileHandle = { name?: string; createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> };
export interface SaveTarget {
  handle?: FileHandle;
  token?: string;
}

const byFile = new WeakMap<File, SaveTarget>();
export const setFileSaveTarget = (f: File, t: SaveTarget): void => void byFile.set(f, t);
export const fileSaveTarget = (f: File): SaveTarget | undefined => byFile.get(f);

interface ProjectState {
  /** File name of the current project (".apdf"), null before the work was saved / opened as one. */
  name: string | null;
  target: SaveTarget | null;
}

export const useProject = create<ProjectState>(() => ({ name: null, target: null }));

export function setProjectTarget(name: string, target: SaveTarget | null): void {
  useProject.setState({ name, target: target && (target.handle || target.token) ? target : null });
}

export function clearProjectTarget(): void {
  useProject.setState({ name: null, target: null });
}
