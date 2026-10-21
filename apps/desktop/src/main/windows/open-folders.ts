/**
 * IDX-390: folders handed to the app by macOS (a folder dropped on the Dock icon, `open -a IDX ~/code/site`, "Open With"):
 * Electron's `open-file` event. It can fire before the app is up (a launch by dropping), so requests wait until the
 * windows are ready, then each folder becomes a project (an existing one is reused by the host) and opens through the one
 * open rule. A path that is not a folder is ignored (the Dock only offers folders, see `CFBundleDocumentTypes`).
 */
export interface OpenFoldersDeps {
  isFolder(path: string): Promise<boolean>;
  /** project.create on the host: the project for this folder (an existing one is returned as it is). */
  create(path: string): Promise<{ id: string } | null>;
  open(projectId: string): void;
  log(level: 'info' | 'warn', msg: string): void;
}

export function createFolderOpener(d: OpenFoldersDeps): { request(path: string): void; ready(): void } {
  const waiting: string[] = [];
  let up = false;
  const run = async (path: string): Promise<void> => {
    try {
      if (!(await d.isFolder(path))) { d.log('info', `open-file: ${path} is not a folder; ignored`); return; }
      const project = await d.create(path);
      if (!project) { d.log('warn', `open-file: the host would not add ${path}`); return; }
      d.open(project.id);
    } catch (err) {
      d.log('warn', `open-file: ${path} failed: ${String(err)}`);
    }
  };
  return {
    request(path) { if (up) void run(path); else waiting.push(path); },
    ready() { up = true; for (const p of waiting.splice(0)) void run(p); },
  };
}
